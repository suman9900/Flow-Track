import uuid
from datetime import datetime, timedelta, timezone
from typing import Optional

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.security import generate_auth_code, hash_secret_token, normalize_auth_code, utc_now
from app.models.models import AuthCode

SIGNUP = "signup"
RESET = "reset"
_PREFIX = {SIGNUP: "INV", RESET: "RST"}


def _aware(dt: datetime) -> datetime:
    return dt.replace(tzinfo=timezone.utc) if dt.tzinfo is None else dt.astimezone(timezone.utc)


def create_auth_code(
    db: Session,
    *,
    purpose: str,
    ttl: timedelta,
    created_by: Optional[uuid.UUID] = None,
    target_user_id: Optional[uuid.UUID] = None,
) -> tuple[AuthCode, str]:
    """Create a one-time code. Only its hash is stored, so the raw value is returned exactly once."""
    while True:
        raw = generate_auth_code(_PREFIX[purpose])
        code_hash = hash_secret_token(normalize_auth_code(raw))
        if db.scalar(select(AuthCode.id).where(AuthCode.code_hash == code_hash)) is None:
            break
    row = AuthCode(
        purpose=purpose,
        code_hash=code_hash,
        created_by=created_by,
        target_user_id=target_user_id,
        expires_at=utc_now() + ttl,
    )
    db.add(row)
    db.flush()
    return row, raw


def find_usable_code(db: Session, raw_code: str, purpose: str) -> Optional[AuthCode]:
    """The code row if it exists for this purpose and is neither used nor expired, otherwise None."""
    if not raw_code or not raw_code.strip():
        return None
    row = db.scalar(
        select(AuthCode).where(
            AuthCode.code_hash == hash_secret_token(normalize_auth_code(raw_code)),
            AuthCode.purpose == purpose,
        )
    )
    if row is None or row.used_at is not None or _aware(row.expires_at) <= utc_now():
        return None
    return row


def code_status(row: AuthCode) -> str:
    if row.used_at is not None:
        return "used"
    if _aware(row.expires_at) <= utc_now():
        return "expired"
    return "active"
