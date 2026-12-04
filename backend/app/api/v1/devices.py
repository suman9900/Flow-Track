from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.api.deps import get_current_device
from app.core.config import get_settings
from app.core.security import (
    generate_device_token,
    hash_secret_token,
    normalize_pairing_code,
    utc_now,
)
from app.db.session import get_db
from app.models.models import Device, PairingCode, SelectorConfig, User
from app.schemas.schemas import (
    AssignedUserBrief,
    DeviceHeartbeatRequest,
    DeviceHeartbeatResponse,
    DeviceMeResponse,
    DevicePairRequest,
    DevicePairResponse,
    ExtensionConfigResponse,
)
from app.services.audit import record_audit_event

router = APIRouter(tags=["devices"])


def _as_utc(dt: datetime) -> datetime:
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


@router.post("/devices/pair", response_model=DevicePairResponse)
def pair_device(payload: DevicePairRequest, db: Session = Depends(get_db)) -> DevicePairResponse:
    settings = get_settings()
    now = utc_now()
    code_hash = hash_secret_token(normalize_pairing_code(payload.pairing_code))

    pairing = db.scalar(select(PairingCode).where(PairingCode.code_hash == code_hash))
    if pairing is None:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid pairing code")
    if pairing.used_at is not None:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Pairing code already used")
    if _as_utc(pairing.expires_at) <= now:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Pairing code has expired")

    target_user = db.get(User, pairing.target_user_id)
    if target_user is None or not target_user.active:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Target user is unavailable")

    raw_device_token = generate_device_token()
    token_hash = hash_secret_token(raw_device_token)
    resolved_name = (
        (payload.device_name or "").strip()
        or (pairing.suggested_device_name or "").strip()
        or f"{target_user.display_name} Chrome ({payload.device_uuid[:8]})"
    )

    existing_device = db.scalar(select(Device).where(Device.device_uuid == payload.device_uuid))
    if existing_device is not None:
        previous_user_id = existing_device.user_id
        existing_device.user_id = target_user.id
        existing_device.device_name = resolved_name
        existing_device.token_hash = token_hash
        existing_device.status = "active"
        existing_device.paired_at = now
        existing_device.last_seen_at = now
        if payload.extension_version:
            existing_device.extension_version = payload.extension_version
        device = existing_device
        audit_action = "device_repaired"
        audit_meta = {"previous_user_id": str(previous_user_id), "new_user_id": str(target_user.id)}
    else:
        device = Device(
            device_uuid=payload.device_uuid,
            user_id=target_user.id,
            device_name=resolved_name,
            token_hash=token_hash,
            status="active",
            paired_at=now,
            last_seen_at=now,
            extension_version=payload.extension_version,
        )
        db.add(device)
        db.flush()
        audit_action = "device_paired"
        audit_meta = {"user_id": str(target_user.id), "device_uuid": device.device_uuid}

    pairing.used_at = now
    pairing.used_by_device_id = device.id

    record_audit_event(
        db,
        action=audit_action,
        entity_type="device",
        entity_id=device.id,
        actor_device_id=device.id,
        metadata=audit_meta,
    )
    db.commit()
    db.refresh(device)

    return DevicePairResponse(
        device_id=device.id,
        device_uuid=device.device_uuid,
        device_name=device.device_name,
        device_token=raw_device_token,
        paired_at=device.paired_at,
        assigned_user=AssignedUserBrief.model_validate(target_user),
        allowed_origins=settings.allowed_flow_origin_list,
    )


@router.post("/devices/heartbeat", response_model=DeviceHeartbeatResponse)
def device_heartbeat(
    payload: DeviceHeartbeatRequest,
    device: Device = Depends(get_current_device),
    db: Session = Depends(get_db),
) -> DeviceHeartbeatResponse:
    now = utc_now()
    device.last_seen_at = now
    if payload.extension_version:
        device.extension_version = payload.extension_version
    if payload.detector_health is not None:
        device.detector_health_json = payload.detector_health
    db.commit()

    active_cutoff = now - timedelta(minutes=5)
    active_teammates_count = (
        db.scalar(
            select(func.count(Device.id)).where(
                Device.status == "active",
                Device.user_id != device.user_id,
                Device.last_seen_at.is_not(None),
                Device.last_seen_at >= active_cutoff,
            )
        )
        or 0
    )

    selector_cfg = db.scalar(select(SelectorConfig).where(SelectorConfig.is_active.is_(True)).limit(1))

    return DeviceHeartbeatResponse(
        status="ok",
        server_time=now,
        assigned_user=AssignedUserBrief.model_validate(device.user),
        active_teammates_count=active_teammates_count,
        selector_version=selector_cfg.version if selector_cfg else None,
    )


@router.get("/device/me", response_model=DeviceMeResponse)
def get_device_me(
    device: Device = Depends(get_current_device),
    db: Session = Depends(get_db),
) -> DeviceMeResponse:
    selector_cfg = db.scalar(select(SelectorConfig).where(SelectorConfig.is_active.is_(True)).limit(1))
    return DeviceMeResponse(
        device_id=device.id,
        device_uuid=device.device_uuid,
        device_name=device.device_name,
        status=device.status,
        paired_at=device.paired_at,
        last_seen_at=device.last_seen_at,
        extension_version=device.extension_version,
        assigned_user=AssignedUserBrief.model_validate(device.user),
        selector_version=selector_cfg.version if selector_cfg else None,
    )


@router.get("/extension/config", response_model=ExtensionConfigResponse)
def get_extension_config(
    _device: Device = Depends(get_current_device),
    db: Session = Depends(get_db),
) -> ExtensionConfigResponse:
    settings = get_settings()
    selector_cfg = db.scalar(select(SelectorConfig).where(SelectorConfig.is_active.is_(True)).limit(1))
    if selector_cfg is None:
        return ExtensionConfigResponse(
            version="v0-default",
            allowed_origins=settings.allowed_flow_origin_list,
            selectors={"status": "unverified_stub", "probes": {}},
            notes="No selector config seeded.",
        )

    return ExtensionConfigResponse(
        version=selector_cfg.version,
        allowed_origins=selector_cfg.allowed_origins_json,
        selectors=selector_cfg.selectors_json,
        notes=selector_cfg.notes,
    )
