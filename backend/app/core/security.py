import hashlib
import hmac
import re
import secrets
from datetime import datetime, timedelta, timezone
from functools import lru_cache
from typing import Any, Optional

import jwt
from pwdlib import PasswordHash

from app.core.config import get_settings

password_hasher = PasswordHash.recommended()

MIN_PASSWORD_LENGTH = 12
MAX_PASSWORD_LENGTH = 128
# Passwords that shipped as documented defaults or are universally guessed. Compared case-insensitively.
KNOWN_DEFAULT_PASSWORDS = frozenset(
    {"changemenow123!", "changeme123!", "admin123456", "password1234", "administrator1"}
)


def utc_now() -> datetime:
    return datetime.now(timezone.utc)


def hash_password(password: str) -> str:
    return password_hasher.hash(password)


def verify_password(plain_password: str, password_hash: str) -> bool:
    return password_hasher.verify(plain_password, password_hash)


@lru_cache
def _dummy_password_hash() -> str:
    return password_hasher.hash(secrets.token_urlsafe(16))


def burn_password_check(plain_password: str) -> None:
    """Spend the same time as a real password check so unknown emails cannot be told apart by timing."""
    password_hasher.verify(plain_password, _dummy_password_hash())


def is_known_default_password(password: str) -> bool:
    return password.strip().lower() in KNOWN_DEFAULT_PASSWORDS


def validate_password_strength(password: str, *, email: Optional[str] = None) -> list[str]:
    """Return human-readable problems with a new password (empty list means it is acceptable)."""
    problems: list[str] = []
    if len(password) < MIN_PASSWORD_LENGTH:
        problems.append(f"Use at least {MIN_PASSWORD_LENGTH} characters.")
    if len(password) > MAX_PASSWORD_LENGTH:
        problems.append(f"Use at most {MAX_PASSWORD_LENGTH} characters.")
    if not re.search(r"[A-Za-z]", password):
        problems.append("Include at least one letter.")
    if not re.search(r"\d", password):
        problems.append("Include at least one number.")
    if is_known_default_password(password):
        problems.append("This is a well-known default password. Choose your own.")
    if len(set(password)) < 5:
        problems.append("Avoid repeating the same few characters.")
    if email:
        local_part = email.split("@", 1)[0].strip().lower()
        if len(local_part) >= 4 and local_part in password.lower():
            problems.append("Do not include your email name in the password.")
    return problems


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


def generate_auth_code(prefix: str) -> str:
    """One-time invite / reset code such as INV-ABCD-EFGH-JKLM (about 60 bits of randomness)."""
    alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
    groups = ["".join(secrets.choice(alphabet) for _ in range(4)) for _ in range(3)]
    return f"{prefix}-{'-'.join(groups)}"


def normalize_auth_code(code: str) -> str:
    return code.strip().upper().replace(" ", "")


def create_access_token(
    subject: str,
    role: str,
    expires_minutes: Optional[int] = None,
    *,
    token_version: int = 0,
    must_change_password: bool = False,
) -> str:
    settings = get_settings()
    expire_delta = timedelta(minutes=expires_minutes or settings.ACCESS_TOKEN_EXPIRE_MINUTES)
    now = utc_now()
    payload: dict[str, Any] = {
        "sub": subject,
        "role": role,
        "iat": int(now.timestamp()),
        "exp": int((now + expire_delta).timestamp()),
        "type": "admin_access",
        # Bumped whenever the password changes, which instantly invalidates every older token.
        "ver": token_version,
        # Set when the admin signed in with a known default password: only the change-password call works.
        "must_change": must_change_password,
    }
    return jwt.encode(payload, settings.SECRET_KEY, algorithm="HS256")


def decode_access_token(token: str) -> dict[str, Any]:
    settings = get_settings()
    return jwt.decode(token, settings.SECRET_KEY, algorithms=["HS256"])
