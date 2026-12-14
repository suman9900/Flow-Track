import uuid
from datetime import datetime
from decimal import Decimal
from typing import Any, Literal, Optional

from pydantic import BaseModel, ConfigDict, Field


class ORMModel(BaseModel):
    model_config = ConfigDict(from_attributes=True)


# --- Auth ---
class LoginRequest(BaseModel):
    email: str = Field(min_length=3, max_length=255)
    password: str = Field(min_length=1, max_length=256)
    # True keeps the session for REMEMBER_ME_DAYS instead of the normal short session.
    remember_me: bool = False


class UserSummary(ORMModel):
    id: uuid.UUID
    display_name: str
    email: Optional[str] = None
    role: str
    active: bool
    daily_credit_budget: Optional[Decimal] = None
    monthly_credit_budget: Optional[Decimal] = None
    created_at: datetime


class LoginResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    user: UserSummary
    # True when the admin signed in with a known default password and must choose their own.
    must_change_password: bool = False


class SetupStatusResponse(BaseModel):
    setup_required: bool
    setup_token_required: bool = False


class SetupRequest(BaseModel):
    display_name: str = Field(min_length=1, max_length=120)
    email: str = Field(min_length=3, max_length=255, pattern=r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
    password: str = Field(min_length=1, max_length=256)
    setup_token: Optional[str] = Field(default=None, max_length=256)


class SignupRequest(BaseModel):
    display_name: str = Field(min_length=1, max_length=120)
    email: str = Field(min_length=3, max_length=255, pattern=r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
    password: str = Field(min_length=1, max_length=256)
    invite_code: str = Field(min_length=1, max_length=64)


class ResetPasswordRequest(BaseModel):
    email: str = Field(min_length=3, max_length=255)
    reset_code: str = Field(min_length=1, max_length=64)
    new_password: str = Field(min_length=1, max_length=256)


class InviteCreateResponse(BaseModel):
    id: uuid.UUID
    code: str
    expires_at: datetime


class InviteItem(BaseModel):
    id: uuid.UUID
    status: str  # active | used | expired
    created_at: datetime
    expires_at: datetime
    used_at: Optional[datetime] = None
    used_by_email: Optional[str] = None


class ResetCodeResponse(BaseModel):
    code: str
    expires_at: datetime
    target_email: str


class ChangePasswordRequest(BaseModel):
    current_password: str = Field(min_length=1, max_length=256)
    new_password: str = Field(min_length=1, max_length=256)


# --- Users (Admin) ---
class UserCreateRequest(BaseModel):
    display_name: str = Field(min_length=1, max_length=120)
    email: Optional[str] = Field(default=None, max_length=255)
    password: Optional[str] = Field(default=None, min_length=8, max_length=256)
    role: Literal["admin", "member"] = "member"
    daily_credit_budget: Optional[Decimal] = Field(default=None, ge=0)
    monthly_credit_budget: Optional[Decimal] = Field(default=None, ge=0)


class UserUpdateRequest(BaseModel):
    display_name: Optional[str] = Field(default=None, min_length=1, max_length=120)
    email: Optional[str] = Field(default=None, max_length=255)
    active: Optional[bool] = None
    role: Optional[Literal["admin", "member"]] = None
    daily_credit_budget: Optional[Decimal] = Field(default=None, ge=0)
    monthly_credit_budget: Optional[Decimal] = Field(default=None, ge=0)


class UserDetail(UserSummary):
    device_count: int = 0


# --- Pairing ---
class PairingCodeCreateRequest(BaseModel):
    target_user_id: uuid.UUID
    suggested_device_name: Optional[str] = Field(default=None, max_length=120)
    expires_in_minutes: Optional[int] = Field(default=None, ge=1, le=10080)


class PairingCodeCreateResponse(BaseModel):
    id: uuid.UUID
    target_user_id: uuid.UUID
    target_user_name: str
    pairing_code: str
    pairing_bundle: str
    suggested_device_name: Optional[str] = None
    expires_at: datetime


class PairingCodeItem(ORMModel):
    id: uuid.UUID
    target_user_id: uuid.UUID
    suggested_device_name: Optional[str] = None
    expires_at: datetime
    used_at: Optional[datetime] = None
    used_by_device_id: Optional[uuid.UUID] = None
    created_at: datetime
    status: str


class DevicePairRequest(BaseModel):
    device_uuid: str = Field(min_length=8, max_length=64)
    pairing_code: str = Field(min_length=6, max_length=64)
    device_name: Optional[str] = Field(default=None, min_length=1, max_length=120)
    extension_version: Optional[str] = Field(default=None, max_length=40)


class AssignedUserBrief(ORMModel):
    id: uuid.UUID
    display_name: str
    daily_credit_budget: Optional[Decimal] = None
    monthly_credit_budget: Optional[Decimal] = None


class DevicePairResponse(BaseModel):
    device_id: uuid.UUID
    device_uuid: str
    device_name: str
    device_token: str
    paired_at: datetime
    assigned_user: AssignedUserBrief
    allowed_origins: list[str]


# --- Devices ---
class DeviceHeartbeatRequest(BaseModel):
    extension_version: Optional[str] = Field(default=None, max_length=40)
    detector_health: Optional[dict[str, Any]] = None


class DeviceHeartbeatResponse(BaseModel):
    status: str
    server_time: datetime
    assigned_user: AssignedUserBrief
    active_teammates_count: int
    selector_version: Optional[str] = None


class DeviceMeResponse(BaseModel):
    device_id: uuid.UUID
    device_uuid: str
    device_name: str
    status: str
    paired_at: datetime
    last_seen_at: Optional[datetime] = None
    extension_version: Optional[str] = None
    assigned_user: AssignedUserBrief
    selector_version: Optional[str] = None


class DeviceAdminItem(ORMModel):
    id: uuid.UUID
    device_uuid: str
    user_id: uuid.UUID
    user_display_name: str
    device_name: str
    status: str
    paired_at: datetime
    last_seen_at: Optional[datetime] = None
    extension_version: Optional[str] = None
    detector_health_json: Optional[dict[str, Any]] = None
    is_online: bool


class DeviceAdminUpdateRequest(BaseModel):
    device_name: Optional[str] = Field(default=None, min_length=1, max_length=120)
    status: Optional[Literal["active", "disabled", "revoked"]] = None
    user_id: Optional[uuid.UUID] = None
    reason: Optional[str] = Field(default=None, max_length=500)


# --- Extension Config ---
class ExtensionConfigResponse(BaseModel):
    version: str
    allowed_origins: list[str]
    selectors: dict[str, Any]
    notes: Optional[str] = None


# --- Audit Log ---
class AuditLogItem(ORMModel):
    id: uuid.UUID
    actor_user_id: Optional[uuid.UUID] = None
    actor_device_id: Optional[uuid.UUID] = None
    action: str
    entity_type: str
    entity_id: str
    metadata_json: Optional[dict[str, Any]] = None
    created_at: datetime
