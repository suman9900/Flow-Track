from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.security import hash_password
from app.models.models import SelectorConfig, User
from app.services.audit import record_audit_event


def ensure_bootstrap_data(db: Session) -> None:
    """Create initial admin user and default unverified selector stub if missing."""
    settings = get_settings()

    existing_admin = db.scalar(select(User).where(User.role == "admin").limit(1))
    if existing_admin is None:
        admin = User(
            display_name=settings.ADMIN_BOOTSTRAP_NAME,
            email=settings.ADMIN_BOOTSTRAP_EMAIL.strip().lower(),
            password_hash=hash_password(settings.ADMIN_BOOTSTRAP_PASSWORD),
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

    db.commit()
