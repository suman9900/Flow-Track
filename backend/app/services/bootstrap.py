import logging

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.security import hash_password, validate_password_strength
from app.models.models import SelectorConfig, User
from app.services.audit import record_audit_event
from app.services.price_charts import ensure_default_price_charts

logger = logging.getLogger(__name__)


def _bootstrap_admin_from_environment(db: Session) -> None:
    """Create the first admin from ADMIN_BOOTSTRAP_* variables, for unattended installs only.

    Nothing is created when the variables are empty (the normal case): the first admin then creates
    their own account on the sign-in page. A weak or placeholder password is refused.
    """
    settings = get_settings()
    email = settings.ADMIN_BOOTSTRAP_EMAIL.strip().lower()
    password = settings.ADMIN_BOOTSTRAP_PASSWORD
    if not email or not password:
        return

    if db.scalar(select(User).where(User.role == "admin").limit(1)) is not None:
        return

    problems = validate_password_strength(password)
    if problems:
        logger.warning(
            "ADMIN_BOOTSTRAP_PASSWORD was rejected (%s) - no admin was created. "
            "Remove the variable and create the admin on the sign-in page instead.",
            " ".join(problems),
        )
        return

    admin = User(
        display_name=settings.ADMIN_BOOTSTRAP_NAME,
        email=email,
        password_hash=hash_password(password),
        role="admin",
        active=True,
    )
    db.add(admin)
    db.flush()
    record_audit_event(
        db,
        action="admin_bootstrapped",
        entity_type="user",
        entity_id=admin.id,
        actor_user_id=admin.id,
        metadata={"email": admin.email},
    )


def ensure_bootstrap_data(db: Session) -> None:
    """Seed the optional environment admin and the default selector config / price charts."""
    settings = get_settings()
    _bootstrap_admin_from_environment(db)

    existing_selector = db.scalar(select(SelectorConfig).where(SelectorConfig.is_active.is_(True)).limit(1))
    if existing_selector is None:
        stub = SelectorConfig(
            version="v1-flow-2026-12",
            allowed_origins_json=settings.allowed_flow_origin_list,
            selectors_json={
                "status": "active",
                "note": "Verified live Flow DOM probes (generateButton, modelLabel, creditQuoteBadge, balanceBadge).",
                "probes": {
                    "generateButton": 'flow-generate-icon-button button[aria-label="Start generation"], button.generate-icon-button',
                    "modelLabel": 'button[aria-label="Settings trigger"], button.settings-trigger-button',
                    "creditQuoteBadge": "flow-credit-cost-label",
                    "balanceBadge": 'flow-account-panel .credits-count, [aria-label="Credits display"] .credits-count',
                },
            },
            is_active=True,
            notes="Verified against flow.google.com DOM.",
        )
        db.add(stub)

    ensure_default_price_charts(db)

    db.commit()
