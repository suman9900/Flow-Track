import hashlib
import hmac
import secrets
from datetime import datetime, timedelta, timezone
from typing import Any, Optional

import jwt
from pwdlib import PasswordHash

from app.core.config import get_settings

password_hasher = PasswordHash.recommended()


def utc_now() -> datetime:
    return datetime.now(timezone.utc)


def hash_password(password: str) -> str:
    return password_hasher.hash(password)


def verify_password(plain_password: str, password_hash: str) -> bool:
    return password_hasher.verify(plain_password, password_hash)


def hash_secret_token(raw_token: str) -> str:
    """Hash device tokens and one-time pairing codes using SHA-256."""
    return hashlib.sha256(raw_token.encode("utf-8")).hexdigest()


def verify_secret_token(raw_token: str, expected_hash: str) -> bool:
    return hmac.compare_digest(hash_secret_token(raw_token), expected_hash)


def generate_device_token() -> str:
    return f"flt_dev_{secrets.token_urlsafe(36)}"


def generate_pairing_code() -> str:
    """Human-readable high-entropy pairing code (e.g. FLT-ABCD-EFGH-IJKL)."""
    alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
    groups = ["".join(secrets.choice(alphabet) for _ in range(4)) for _ in range(3)]
    return f"FLT-{'-'.join(groups)}"


def normalize_pairing_code(code: str) -> str:
    return code.strip().upper()


def create_access_token(subject: str, role: str, expires_minutes: Optional[int] = None) -> str:
    settings = get_settings()
    expire_delta = timedelta(minutes=expires_minutes or settings.ACCESS_TOKEN_EXPIRE_MINUTES)
    now = utc_now()
    payload: dict[str, Any] = {
        "sub": subject,
        "role": role,
        "iat": int(now.timestamp()),
        "exp": int((now + expire_delta).timestamp()),
        "type": "admin_access",
    }
    return jwt.encode(payload, settings.SECRET_KEY, algorithm="HS256")


def decode_access_token(token: str) -> dict[str, Any]:
    settings = get_settings()
    return jwt.decode(token, settings.SECRET_KEY, algorithms=["HS256"])
