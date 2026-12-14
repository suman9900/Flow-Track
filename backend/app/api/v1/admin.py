import base64
import json
import uuid
from datetime import datetime, timedelta, timezone
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import func, select
from sqlalchemy.orm import Session, joinedload

from app.api.deps import get_current_admin
from app.core.config import get_settings
from app.core.security import (
    generate_pairing_code,
    hash_password,
    hash_secret_token,
    utc_now,
    validate_password_strength,
)
from app.db.session import get_db
from app.models.models import AuditLog, AuthCode, Device, GenerationEvent, PairingCode, User
from app.schemas.schemas import (
    AuditLogItem,
    DeviceAdminItem,
    DeviceAdminUpdateRequest,
    InviteCreateResponse,
    InviteItem,
    PairingCodeCreateRequest,
    PairingCodeCreateResponse,
    PairingCodeItem,
    ResetCodeResponse,
    UserCreateRequest,
    UserDetail,
    UserUpdateRequest,
)
from app.services.audit import record_audit_event
from app.services.auth_codes import RESET, SIGNUP, code_status, create_auth_code

router = APIRouter(prefix="/admin", tags=["admin"])


def _as_utc(dt: datetime) -> datetime:
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


@router.get("/users", response_model=list[UserDetail])
def list_users(
    include_inactive: bool = Query(default=True),
    _admin: User = Depends(get_current_admin),
    db: Session = Depends(get_db),
) -> list[UserDetail]:
    stmt = select(User).order_by(User.created_at.asc())
    if not include_inactive:
        stmt = stmt.where(User.active.is_(True))
    users = db.scalars(stmt).all()

    device_counts = dict(
        db.execute(
            select(Device.user_id, func.count(Device.id)).where(Device.status == "active").group_by(Device.user_id)
        ).all()
    )

    return [
        UserDetail(
            id=u.id,
            display_name=u.display_name,
            email=u.email,
            role=u.role,
            active=u.active,
            daily_credit_budget=u.daily_credit_budget,
            monthly_credit_budget=u.monthly_credit_budget,
            created_at=u.created_at,
            device_count=device_counts.get(u.id, 0),
        )
        for u in users
    ]


@router.post("/users", response_model=UserDetail, status_code=status.HTTP_201_CREATED)
def create_user(
    payload: UserCreateRequest,
    admin: User = Depends(get_current_admin),
    db: Session = Depends(get_db),
) -> UserDetail:
    normalized_email = payload.email.strip().lower() if payload.email else None
    if normalized_email:
        existing = db.scalar(select(User).where(User.email == normalized_email))
        if existing is not None:
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Email already registered")

    if payload.role == "admin" and (not normalized_email or not payload.password):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Admin users require both email and password",
        )
    if payload.password:
        problems = validate_password_strength(payload.password, email=normalized_email)
        if problems:
            raise HTTPException(status_code=422, detail=" ".join(problems))

    user = User(
        display_name=payload.display_name.strip(),
        email=normalized_email,
        password_hash=hash_password(payload.password) if payload.password else None,
        role=payload.role,
        active=True,
        daily_credit_budget=payload.daily_credit_budget,
        monthly_credit_budget=payload.monthly_credit_budget,
    )
    db.add(user)
    db.flush()

    record_audit_event(
        db,
        action="user_created",
        entity_type="user",
        entity_id=user.id,
        actor_user_id=admin.id,
        metadata={"display_name": user.display_name, "role": user.role},
    )
    db.commit()
    db.refresh(user)

    return UserDetail(
        id=user.id,
        display_name=user.display_name,
        email=user.email,
        role=user.role,
        active=user.active,
        daily_credit_budget=user.daily_credit_budget,
        monthly_credit_budget=user.monthly_credit_budget,
        created_at=user.created_at,
        device_count=0,
    )


@router.patch("/users/{user_id}", response_model=UserDetail)
def update_user(
    user_id: uuid.UUID,
    payload: UserUpdateRequest,
    admin: User = Depends(get_current_admin),
    db: Session = Depends(get_db),
) -> UserDetail:
    user = db.get(User, user_id)
    if user is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found")

    if user.id == admin.id and payload.active is False:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Cannot deactivate your own account")

    changes: dict[str, object] = {}
    if payload.display_name is not None:
        user.display_name = payload.display_name.strip()
        changes["display_name"] = user.display_name
    if payload.email is not None:
        normalized_email = payload.email.strip().lower()
        existing = db.scalar(select(User).where(User.email == normalized_email, User.id != user.id))
        if existing is not None:
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Email already registered")
        user.email = normalized_email
        changes["email"] = normalized_email
    if payload.active is not None:
        user.active = payload.active
        changes["active"] = payload.active
    if payload.role is not None:
        if payload.role == "admin" and not user.password_hash:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="This user has no password, so they cannot become an admin. Create a separate admin account instead.",
            )
        user.role = payload.role
        changes["role"] = payload.role
    if payload.daily_credit_budget is not None:
        user.daily_credit_budget = payload.daily_credit_budget
        changes["daily_credit_budget"] = str(payload.daily_credit_budget)
    if payload.monthly_credit_budget is not None:
        user.monthly_credit_budget = payload.monthly_credit_budget
        changes["monthly_credit_budget"] = str(payload.monthly_credit_budget)

    record_audit_event(
        db,
        action="user_updated",
        entity_type="user",
        entity_id=user.id,
        actor_user_id=admin.id,
        metadata=changes,
    )
    db.commit()
    db.refresh(user)

    device_count = (
        db.scalar(select(func.count(Device.id)).where(Device.user_id == user.id, Device.status == "active")) or 0
    )

    return UserDetail(
        id=user.id,
        display_name=user.display_name,
        email=user.email,
        role=user.role,
        active=user.active,
        daily_credit_budget=user.daily_credit_budget,
        monthly_credit_budget=user.monthly_credit_budget,
        created_at=user.created_at,
        device_count=device_count,
    )


@router.post("/invites", response_model=InviteCreateResponse, status_code=status.HTTP_201_CREATED)
def create_admin_invite(
    admin: User = Depends(get_current_admin),
    db: Session = Depends(get_db),
) -> InviteCreateResponse:
    """One-time code that lets one person create their own admin account on the sign-up form."""
    settings = get_settings()
    row, raw = create_auth_code(
        db, purpose=SIGNUP, ttl=timedelta(hours=settings.INVITE_EXPIRE_HOURS), created_by=admin.id
    )
    record_audit_event(
        db,
        action="admin_invite_created",
        entity_type="auth_code",
        entity_id=row.id,
        actor_user_id=admin.id,
        metadata={"expires_at": row.expires_at.isoformat()},
    )
    db.commit()
    return InviteCreateResponse(id=row.id, code=raw, expires_at=row.expires_at)


@router.get("/invites", response_model=list[InviteItem])
def list_admin_invites(
    _admin: User = Depends(get_current_admin),
    db: Session = Depends(get_db),
) -> list[InviteItem]:
    rows = db.scalars(
        select(AuthCode).where(AuthCode.purpose == SIGNUP).order_by(AuthCode.created_at.desc()).limit(50)
    ).all()
    users = {u.id: u for u in db.scalars(select(User)).all()}
    return [
        InviteItem(
            id=r.id,
            status=code_status(r),
            created_at=r.created_at,
            expires_at=r.expires_at,
            used_at=r.used_at,
            used_by_email=users[r.used_by_user_id].email if r.used_by_user_id in users else None,
        )
        for r in rows
    ]


@router.delete("/invites/{invite_id}", status_code=status.HTTP_204_NO_CONTENT)
def revoke_admin_invite(
    invite_id: uuid.UUID,
    admin: User = Depends(get_current_admin),
    db: Session = Depends(get_db),
) -> None:
    row = db.get(AuthCode, invite_id)
    if row is None or row.purpose != SIGNUP:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Invite not found")
    if row.used_at is not None:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="This invite was already used")
    row.expires_at = utc_now()
    record_audit_event(
        db,
        action="admin_invite_revoked",
        entity_type="auth_code",
        entity_id=row.id,
        actor_user_id=admin.id,
    )
    db.commit()


@router.post("/users/{user_id}/reset-code", response_model=ResetCodeResponse, status_code=status.HTTP_201_CREATED)
def create_admin_reset_code(
    user_id: uuid.UUID,
    admin: User = Depends(get_current_admin),
    db: Session = Depends(get_db),
) -> ResetCodeResponse:
    """One-time code another admin can use on "Forgot password" (there is no email service)."""
    target = db.get(User, user_id)
    if target is None or target.role != "admin" or not target.email:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Admin not found")
    if target.id == admin.id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Use \"Change password\" for your own account.",
        )
    settings = get_settings()
    row, raw = create_auth_code(
        db,
        purpose=RESET,
        ttl=timedelta(minutes=settings.RESET_CODE_EXPIRE_MINUTES),
        created_by=admin.id,
        target_user_id=target.id,
    )
    record_audit_event(
        db,
        action="admin_reset_code_created",
        entity_type="user",
        entity_id=target.id,
        actor_user_id=admin.id,
        metadata={"expires_at": row.expires_at.isoformat()},
    )
    db.commit()
    return ResetCodeResponse(code=raw, expires_at=row.expires_at, target_email=target.email)


@router.post("/pairing-codes", response_model=PairingCodeCreateResponse, status_code=status.HTTP_201_CREATED)
def create_pairing_code(
    payload: PairingCodeCreateRequest,
    admin: User = Depends(get_current_admin),
    db: Session = Depends(get_db),
) -> PairingCodeCreateResponse:
    settings = get_settings()
    target_user = db.get(User, payload.target_user_id)
    if target_user is None or not target_user.active:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Active target user not found")

    while True:
        raw_code = generate_pairing_code()
        code_hash = hash_secret_token(raw_code)
        existing = db.scalar(select(PairingCode.id).where(PairingCode.code_hash == code_hash))
        if existing is None:
            break

    expire_minutes = payload.expires_in_minutes or settings.PAIRING_CODE_EXPIRE_MINUTES
    expires_at = utc_now() + timedelta(minutes=expire_minutes)

    pairing = PairingCode(
        code_hash=code_hash,
        target_user_id=target_user.id,
        suggested_device_name=payload.suggested_device_name.strip() if payload.suggested_device_name else None,
        expires_at=expires_at,
        created_by=admin.id,
    )
    db.add(pairing)
    db.flush()

    bundle_payload = json.dumps(
        {
            "api_url": settings.PUBLIC_API_URL.rstrip("/"),
            "pairing_code": raw_code,
            "suggested_device_name": pairing.suggested_device_name,
        },
        separators=(",", ":"),
    ).encode("utf-8")
    pairing_bundle = base64.urlsafe_b64encode(bundle_payload).decode("ascii")

    record_audit_event(
        db,
        action="pairing_code_created",
        entity_type="pairing_code",
        entity_id=pairing.id,
        actor_user_id=admin.id,
        metadata={"target_user_id": str(target_user.id), "expires_at": expires_at.isoformat()},
    )
    db.commit()

    return PairingCodeCreateResponse(
        id=pairing.id,
        target_user_id=target_user.id,
        target_user_name=target_user.display_name,
        pairing_code=raw_code,
        pairing_bundle=pairing_bundle,
        suggested_device_name=pairing.suggested_device_name,
        expires_at=expires_at,
    )


@router.get("/pairing-codes", response_model=list[PairingCodeItem])
def list_pairing_codes(
    _admin: User = Depends(get_current_admin),
    db: Session = Depends(get_db),
) -> list[PairingCodeItem]:
    now = utc_now()
    codes = db.scalars(select(PairingCode).order_by(PairingCode.created_at.desc()).limit(100)).all()
    items: list[PairingCodeItem] = []
    for c in codes:
        if c.used_at is not None:
            code_status = "used"
        elif _as_utc(c.expires_at) <= now:
            code_status = "expired"
        else:
            code_status = "active"
        items.append(
            PairingCodeItem(
                id=c.id,
                target_user_id=c.target_user_id,
                suggested_device_name=c.suggested_device_name,
                expires_at=c.expires_at,
                used_at=c.used_at,
                used_by_device_id=c.used_by_device_id,
                created_at=c.created_at,
                status=code_status,
            )
        )
    return items


@router.get("/devices", response_model=list[DeviceAdminItem])
def list_devices(
    user_id: Optional[uuid.UUID] = Query(default=None),
    _admin: User = Depends(get_current_admin),
    db: Session = Depends(get_db),
) -> list[DeviceAdminItem]:
    now = utc_now()
    online_cutoff = now - timedelta(minutes=5)
    stmt = select(Device).options(joinedload(Device.user)).order_by(Device.paired_at.desc())
    if user_id is not None:
        stmt = stmt.where(Device.user_id == user_id)
    devices = db.scalars(stmt).all()

    return [
        DeviceAdminItem(
            id=d.id,
            device_uuid=d.device_uuid,
            user_id=d.user_id,
            user_display_name=d.user.display_name if d.user else "Unknown",
            device_name=d.device_name,
            status=d.status,
            paired_at=d.paired_at,
            last_seen_at=d.last_seen_at,
            extension_version=d.extension_version,
            detector_health_json=d.detector_health_json,
            is_online=bool(d.status == "active" and d.last_seen_at and _as_utc(d.last_seen_at) >= online_cutoff),
        )
        for d in devices
    ]


@router.patch("/devices/{device_id}", response_model=DeviceAdminItem)
def update_device(
    device_id: uuid.UUID,
    payload: DeviceAdminUpdateRequest,
    admin: User = Depends(get_current_admin),
    db: Session = Depends(get_db),
) -> DeviceAdminItem:
    device = db.scalar(select(Device).options(joinedload(Device.user)).where(Device.id == device_id))
    if device is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Device not found")

    changes: dict[str, object] = {}
    if payload.device_name is not None:
        device.device_name = payload.device_name.strip()
        changes["device_name"] = device.device_name

    if payload.user_id is not None and payload.user_id != device.user_id:
        new_user = db.get(User, payload.user_id)
        if new_user is None or not new_user.active:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Target user not found or inactive")
        changes["previous_user_id"] = str(device.user_id)
        changes["new_user_id"] = str(new_user.id)
        device.user_id = new_user.id

    if payload.status is not None and payload.status != device.status:
        changes["previous_status"] = device.status
        changes["new_status"] = payload.status
        device.status = payload.status
        if payload.status == "revoked":
            # Invalidate the current token hash immediately on revocation.
            device.token_hash = hash_secret_token(f"revoked:{device.id}:{utc_now().isoformat()}")

    if payload.reason:
        changes["reason"] = payload.reason

    action = "device_reassigned" if "new_user_id" in changes else "device_updated"
    if changes.get("new_status") == "revoked":
        action = "device_revoked"

    record_audit_event(
        db,
        action=action,
        entity_type="device",
        entity_id=device.id,
        actor_user_id=admin.id,
        metadata=changes,
    )
    db.commit()
    db.refresh(device)

    now = utc_now()
    online_cutoff = now - timedelta(minutes=5)
    assigned_user = db.get(User, device.user_id)
    return DeviceAdminItem(
        id=device.id,
        device_uuid=device.device_uuid,
        user_id=device.user_id,
        user_display_name=assigned_user.display_name if assigned_user else "Unknown",
        device_name=device.device_name,
        status=device.status,
        paired_at=device.paired_at,
        last_seen_at=device.last_seen_at,
        extension_version=device.extension_version,
        detector_health_json=device.detector_health_json,
        is_online=bool(device.status == "active" and device.last_seen_at and _as_utc(device.last_seen_at) >= online_cutoff),
    )


@router.get("/audit-log", response_model=list[AuditLogItem])
def list_audit_log(
    limit: int = Query(default=100, ge=1, le=500),
    action: Optional[str] = Query(default=None),
    _admin: User = Depends(get_current_admin),
    db: Session = Depends(get_db),
) -> list[AuditLogItem]:
    stmt = select(AuditLog).order_by(AuditLog.created_at.desc()).limit(limit)
    if action:
        stmt = stmt.where(AuditLog.action == action)
    entries = db.scalars(stmt).all()
    return [AuditLogItem.model_validate(e) for e in entries]


@router.delete("/users/{user_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_user(
    user_id: uuid.UUID,
    admin: User = Depends(get_current_admin),
    db: Session = Depends(get_db),
) -> None:
    user = db.get(User, user_id)
    if user is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found")
    if user.id == admin.id:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Cannot delete your own admin account")
    if user.role == "admin":
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Admin accounts cannot be deleted")

    device_count = db.scalar(select(func.count(Device.id)).where(Device.user_id == user.id)) or 0
    if device_count:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Cannot delete this user because paired devices or accounting history exist. Deactivate the user instead.",
        )

    event_count = db.scalar(select(func.count(GenerationEvent.id)).where(GenerationEvent.user_id == user.id)) or 0
    if event_count:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Cannot delete this user because accounting history exists. Deactivate the user instead.",
        )

    pairing_codes = db.scalars(select(PairingCode).where(PairingCode.target_user_id == user.id)).all()
    for pairing in pairing_codes:
        db.delete(pairing)

    record_audit_event(
        db,
        action="user_deleted",
        entity_type="user",
        entity_id=str(user.id),
        actor_user_id=admin.id,
        metadata={"display_name": user.display_name},
    )
    db.delete(user)
    db.commit()
