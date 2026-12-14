import hmac
import math
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.api.deps import get_admin_for_password_change
from app.core.config import get_settings
from app.core.security import (
    burn_password_check,
    create_access_token,
    hash_password,
    is_known_default_password,
    utc_now,
    validate_password_strength,
    verify_password,
)
from app.db.session import get_db
from app.models.models import User
from app.schemas.schemas import (
    ChangePasswordRequest,
    LoginRequest,
    LoginResponse,
    ResetPasswordRequest,
    SetupRequest,
    SetupStatusResponse,
    SignupRequest,
    UserSummary,
)
from app.services.audit import record_audit_event
from app.services.auth_codes import RESET, SIGNUP, find_usable_code

router = APIRouter(prefix="/auth", tags=["auth"])


def _as_utc(dt: datetime) -> datetime:
    return dt.replace(tzinfo=timezone.utc) if dt.tzinfo is None else dt.astimezone(timezone.utc)


def _admin_exists(db: Session) -> bool:
    return (db.scalar(select(func.count(User.id)).where(User.role == "admin")) or 0) > 0


def _session_response(
    user: User, *, must_change_password: bool = False, remember_me: bool = False
) -> LoginResponse:
    lifetime = get_settings().REMEMBER_ME_DAYS * 24 * 60 if remember_me else None
    token = create_access_token(
        subject=str(user.id),
        role=user.role,
        expires_minutes=lifetime,
        token_version=user.token_version,
        must_change_password=must_change_password,
    )
    return LoginResponse(
        access_token=token,
        user=UserSummary.model_validate(user),
        must_change_password=must_change_password,
    )


def _password_problems_to_http(problems: list[str]) -> HTTPException:
    return HTTPException(
        status_code=422,
        detail=" ".join(problems),
    )


@router.get("/setup-status", response_model=SetupStatusResponse)
def setup_status(db: Session = Depends(get_db)) -> SetupStatusResponse:
    """Tells the sign-in page whether to show "Create admin account" (no admin exists yet)."""
    required = not _admin_exists(db)
    return SetupStatusResponse(
        setup_required=required,
        setup_token_required=required and bool(get_settings().ADMIN_SETUP_TOKEN),
    )


@router.post("/setup", response_model=LoginResponse, status_code=status.HTTP_201_CREATED)
def create_first_admin(payload: SetupRequest, db: Session = Depends(get_db)) -> LoginResponse:
    """Create the first admin with credentials chosen by that person. Works exactly once."""
    settings = get_settings()
    if _admin_exists(db):
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Setup is already complete. Sign in instead.")

    if settings.ADMIN_SETUP_TOKEN and not hmac.compare_digest(
        (payload.setup_token or "").encode("utf-8"), settings.ADMIN_SETUP_TOKEN.encode("utf-8")
    ):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Invalid setup token")

    email = payload.email.strip().lower()
    if db.scalar(select(User.id).where(User.email == email)) is not None:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Email already registered")

    problems = validate_password_strength(payload.password, email=email)
    if problems:
        raise _password_problems_to_http(problems)

    admin = User(
        display_name=payload.display_name.strip(),
        email=email,
        password_hash=hash_password(payload.password),
        role="admin",
        active=True,
        password_changed_at=utc_now(),
    )
    db.add(admin)
    db.flush()
    record_audit_event(
        db,
        action="admin_created_via_setup",
        entity_type="user",
        entity_id=admin.id,
        actor_user_id=admin.id,
        metadata={"email": admin.email},
    )
    db.commit()
    db.refresh(admin)
    return _session_response(admin)


@router.post("/login", response_model=LoginResponse)
def login(payload: LoginRequest, db: Session = Depends(get_db)) -> LoginResponse:
    settings = get_settings()
    email = payload.email.strip().lower()
    user = db.scalar(select(User).where(User.email == email))
    now = utc_now()

    if user is not None and user.locked_until is not None and _as_utc(user.locked_until) > now:
        remaining = max(1, math.ceil((_as_utc(user.locked_until) - now).total_seconds() / 60))
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail=f"Too many failed sign-in attempts. Try again in {remaining} minute{'s' if remaining != 1 else ''}.",
        )

    if user is None or not user.password_hash:
        burn_password_check(payload.password)  # same cost as a real check: do not reveal which emails exist
        valid = False
    else:
        valid = verify_password(payload.password, user.password_hash)

    if not valid:
        if user is not None:
            user.failed_login_attempts += 1
            if user.failed_login_attempts >= settings.MAX_LOGIN_ATTEMPTS:
                user.locked_until = now + timedelta(minutes=settings.LOGIN_LOCKOUT_MINUTES)
                user.failed_login_attempts = 0
                record_audit_event(
                    db,
                    action="admin_login_locked",
                    entity_type="user",
                    entity_id=user.id,
                    metadata={"minutes": settings.LOGIN_LOCKOUT_MINUTES},
                )
            db.commit()
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid email or password")

    assert user is not None
    if not user.active or user.role != "admin":
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Admin access required")

    user.failed_login_attempts = 0
    user.locked_until = None
    must_change = is_known_default_password(payload.password)
    record_audit_event(
        db,
        action="admin_login",
        entity_type="user",
        entity_id=user.id,
        actor_user_id=user.id,
        metadata={"must_change_password": must_change} if must_change else None,
    )
    db.commit()
    return _session_response(user, must_change_password=must_change, remember_me=payload.remember_me and not must_change)


@router.post("/signup", response_model=LoginResponse, status_code=status.HTTP_201_CREATED)
def signup_with_invite(payload: SignupRequest, db: Session = Depends(get_db)) -> LoginResponse:
    """Create an additional admin account. Requires a one-time invite code made by a signed-in admin."""
    if not _admin_exists(db):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="No admin exists yet. Create the first admin account instead.",
        )
    invite = find_usable_code(db, payload.invite_code, SIGNUP)
    if invite is None:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Invalid or expired invite code")

    email = payload.email.strip().lower()
    if db.scalar(select(User.id).where(User.email == email)) is not None:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Email already registered")
    problems = validate_password_strength(payload.password, email=email)
    if problems:
        raise _password_problems_to_http(problems)

    admin = User(
        display_name=payload.display_name.strip(),
        email=email,
        password_hash=hash_password(payload.password),
        role="admin",
        active=True,
        password_changed_at=utc_now(),
    )
    db.add(admin)
    db.flush()
    invite.used_at = utc_now()
    invite.used_by_user_id = admin.id
    record_audit_event(
        db,
        action="admin_signed_up_with_invite",
        entity_type="user",
        entity_id=admin.id,
        actor_user_id=admin.id,
        metadata={"email": admin.email, "invited_by": str(invite.created_by) if invite.created_by else None},
    )
    db.commit()
    db.refresh(admin)
    return _session_response(admin)


@router.post("/reset-password", response_model=LoginResponse)
def reset_password_with_code(payload: ResetPasswordRequest, db: Session = Depends(get_db)) -> LoginResponse:
    """Choose a new password using a one-time reset code generated by another admin (or the server console)."""
    invalid = HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid or expired reset code")
    email = payload.email.strip().lower()
    code = find_usable_code(db, payload.reset_code, RESET)
    user = db.scalar(select(User).where(User.email == email))
    if code is None or user is None or code.target_user_id != user.id:
        raise invalid
    if not user.active or user.role != "admin":
        raise invalid

    problems = validate_password_strength(payload.new_password, email=email)
    if problems:
        raise _password_problems_to_http(problems)

    user.password_hash = hash_password(payload.new_password)
    user.password_changed_at = utc_now()
    user.token_version += 1  # every older session is signed out
    user.failed_login_attempts = 0
    user.locked_until = None
    code.used_at = utc_now()
    code.used_by_user_id = user.id
    record_audit_event(
        db,
        action="admin_password_reset_with_code",
        entity_type="user",
        entity_id=user.id,
        actor_user_id=user.id,
    )
    db.commit()
    db.refresh(user)
    return _session_response(user)


@router.post("/change-password", response_model=LoginResponse)
def change_password(
    payload: ChangePasswordRequest,
    admin: User = Depends(get_admin_for_password_change),
    db: Session = Depends(get_db),
) -> LoginResponse:
    # 400 (not 401) so a mistyped current password is not mistaken for an expired session.
    if not admin.password_hash or not verify_password(payload.current_password, admin.password_hash):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Current password is incorrect")
    if payload.new_password == payload.current_password:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Choose a password different from the current one")

    problems = validate_password_strength(payload.new_password, email=admin.email)
    if problems:
        raise _password_problems_to_http(problems)

    admin.password_hash = hash_password(payload.new_password)
    admin.password_changed_at = utc_now()
    admin.token_version += 1  # signs out every other session
    admin.failed_login_attempts = 0
    admin.locked_until = None
    record_audit_event(
        db,
        action="admin_password_changed",
        entity_type="user",
        entity_id=admin.id,
        actor_user_id=admin.id,
    )
    db.commit()
    db.refresh(admin)
    return _session_response(admin)


@router.get("/me", response_model=UserSummary)
def get_me(admin: User = Depends(get_admin_for_password_change)) -> UserSummary:
    return UserSummary.model_validate(admin)
