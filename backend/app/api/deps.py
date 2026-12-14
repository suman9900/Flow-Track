import uuid
from typing import Optional

import jwt
from fastapi import Depends, Header, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.security import decode_access_token, hash_secret_token
from app.db.session import get_db
from app.models.models import Device, User

bearer_scheme = HTTPBearer(auto_error=False)

PASSWORD_CHANGE_REQUIRED = "Password change required"


def _load_admin(credentials: Optional[HTTPAuthorizationCredentials], db: Session) -> tuple[User, dict]:
    if credentials is None or not credentials.credentials:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Authentication required")

    try:
        payload = decode_access_token(credentials.credentials)
        if payload.get("type") != "admin_access":
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid token type")
        user_id = uuid.UUID(str(payload["sub"]))
    except (jwt.PyJWTError, ValueError, KeyError) as exc:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid or expired token") from exc

    user = db.get(User, user_id)
    if user is None or not user.active or user.role != "admin":
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Admin access required")
    # A password change bumps token_version, which signs out every session that was opened before it.
    if int(payload.get("ver", 0)) != user.token_version:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Session is no longer valid. Sign in again.")
    return user, payload


def get_current_admin(
    credentials: Optional[HTTPAuthorizationCredentials] = Depends(bearer_scheme),
    db: Session = Depends(get_db),
) -> User:
    user, payload = _load_admin(credentials, db)
    if payload.get("must_change"):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=PASSWORD_CHANGE_REQUIRED)
    return user


def get_admin_for_password_change(
    credentials: Optional[HTTPAuthorizationCredentials] = Depends(bearer_scheme),
    db: Session = Depends(get_db),
) -> User:
    """Like get_current_admin, but also accepts the restricted token issued after a default-password sign-in."""
    user, _payload = _load_admin(credentials, db)
    return user


def get_current_device(
    credentials: Optional[HTTPAuthorizationCredentials] = Depends(bearer_scheme),
    x_device_token: Optional[str] = Header(default=None, alias="X-Device-Token"),
    db: Session = Depends(get_db),
) -> Device:
    raw_token = credentials.credentials if credentials and credentials.credentials else x_device_token
    if not raw_token:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Device token required")

    token_hash = hash_secret_token(raw_token)
    device = db.scalar(select(Device).where(Device.token_hash == token_hash))
    if device is None:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid device token")
    if device.status != "active":
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=f"Device is {device.status}")
    if device.user is None or not device.user.active:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Assigned user is inactive")

    return device
