import uuid
from datetime import datetime
from decimal import Decimal
from typing import Any, Optional

from sqlalchemy import (
    JSON,
    Boolean,
    ForeignKey,
    Index,
    Integer,
    Numeric,
    String,
    Text,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.security import utc_now
from app.db.base import Base, UTCDateTime, UUIDColumn, new_uuid


class User(Base):
    __tablename__ = "users"

    id: Mapped[uuid.UUID] = mapped_column(UUIDColumn, primary_key=True, default=new_uuid)
    display_name: Mapped[str] = mapped_column(String(120), nullable=False)
    email: Mapped[Optional[str]] = mapped_column(String(255), unique=True, nullable=True, index=True)
    password_hash: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)
    role: Mapped[str] = mapped_column(String(20), nullable=False, default="member")  # admin | member
    active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    daily_credit_budget: Mapped[Optional[Decimal]] = mapped_column(Numeric(12, 4), nullable=True)
    monthly_credit_budget: Mapped[Optional[Decimal]] = mapped_column(Numeric(12, 4), nullable=True)
    # Sign-in security (admins): failed-attempt lockout and session revocation.
    failed_login_attempts: Mapped[int] = mapped_column(Integer, nullable=False, default=0, server_default="0")
    locked_until: Mapped[Optional[datetime]] = mapped_column(UTCDateTime, nullable=True)
    token_version: Mapped[int] = mapped_column(Integer, nullable=False, default=0, server_default="0")
    password_changed_at: Mapped[Optional[datetime]] = mapped_column(UTCDateTime, nullable=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, nullable=False, default=utc_now)
    updated_at: Mapped[datetime] = mapped_column(
        UTCDateTime, nullable=False, default=utc_now, onupdate=utc_now
    )

    devices: Mapped[list["Device"]] = relationship("Device", back_populates="user")


class Device(Base):
    __tablename__ = "devices"

    id: Mapped[uuid.UUID] = mapped_column(UUIDColumn, primary_key=True, default=new_uuid)
    device_uuid: Mapped[str] = mapped_column(String(64), unique=True, nullable=False, index=True)
    user_id: Mapped[uuid.UUID] = mapped_column(UUIDColumn, ForeignKey("users.id"), nullable=False, index=True)
    device_name: Mapped[str] = mapped_column(String(120), nullable=False)
    token_hash: Mapped[str] = mapped_column(String(128), unique=True, nullable=False, index=True)
    status: Mapped[str] = mapped_column(String(20), nullable=False, default="active")  # active | disabled | revoked
    paired_at: Mapped[datetime] = mapped_column(UTCDateTime, nullable=False, default=utc_now)
    last_seen_at: Mapped[Optional[datetime]] = mapped_column(UTCDateTime, nullable=True, index=True)
    extension_version: Mapped[Optional[str]] = mapped_column(String(40), nullable=True)
    detector_health_json: Mapped[Optional[dict[str, Any]]] = mapped_column(JSON, nullable=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, nullable=False, default=utc_now)
    updated_at: Mapped[datetime] = mapped_column(
        UTCDateTime, nullable=False, default=utc_now, onupdate=utc_now
    )

    user: Mapped["User"] = relationship("User", back_populates="devices")


class PairingCode(Base):
    __tablename__ = "pairing_codes"

    id: Mapped[uuid.UUID] = mapped_column(UUIDColumn, primary_key=True, default=new_uuid)
    code_hash: Mapped[str] = mapped_column(String(128), unique=True, nullable=False, index=True)
    target_user_id: Mapped[uuid.UUID] = mapped_column(UUIDColumn, ForeignKey("users.id"), nullable=False, index=True)
    suggested_device_name: Mapped[Optional[str]] = mapped_column(String(120), nullable=True)
    expires_at: Mapped[datetime] = mapped_column(UTCDateTime, nullable=False)
    used_at: Mapped[Optional[datetime]] = mapped_column(UTCDateTime, nullable=True)
    used_by_device_id: Mapped[Optional[uuid.UUID]] = mapped_column(UUIDColumn, ForeignKey("devices.id"), nullable=True)
    created_by: Mapped[Optional[uuid.UUID]] = mapped_column(UUIDColumn, ForeignKey("users.id"), nullable=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, nullable=False, default=utc_now)


class GenerationEvent(Base):
    __tablename__ = "generation_events"
    __table_args__ = (
        Index("ix_generation_events_user_detected", "user_id", "detected_at"),
        Index("ix_generation_events_device_detected", "device_id", "detected_at"),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUIDColumn, primary_key=True, default=new_uuid)
    idempotency_key: Mapped[str] = mapped_column(String(128), unique=True, nullable=False, index=True)
    client_event_id: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    tab_session_id: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    user_id: Mapped[uuid.UUID] = mapped_column(UUIDColumn, ForeignKey("users.id"), nullable=False, index=True)
    device_id: Mapped[uuid.UUID] = mapped_column(UUIDColumn, ForeignKey("devices.id"), nullable=False, index=True)
    platform: Mapped[str] = mapped_column(String(40), nullable=False, default="google_flow")
    event_type: Mapped[str] = mapped_column(String(64), nullable=False)
    model: Mapped[Optional[str]] = mapped_column(String(100), nullable=True)
    mode: Mapped[Optional[str]] = mapped_column(String(100), nullable=True)
    project_tag: Mapped[Optional[str]] = mapped_column(String(80), nullable=True, index=True)
    settings_json: Mapped[Optional[dict[str, Any]]] = mapped_column(JSON, nullable=True)
    ui_quote_credits: Mapped[Optional[Decimal]] = mapped_column(Numeric(12, 4), nullable=True)
    status: Mapped[str] = mapped_column(
        String(20), nullable=False, default="initiated", index=True
    )  # initiated | pending | completed | failed | cancelled | unknown
    output_count: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    detected_at: Mapped[datetime] = mapped_column(UTCDateTime, nullable=False, index=True)
    completed_at: Mapped[Optional[datetime]] = mapped_column(UTCDateTime, nullable=True)
    detection_confidence: Mapped[str] = mapped_column(String(20), nullable=False, default="medium")
    source: Mapped[str] = mapped_column(String(40), nullable=False, default="ui_observation")
    selector_version: Mapped[Optional[str]] = mapped_column(String(40), nullable=True)
    concurrent_window: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    # Per-generation credits observed from the shared-account balance drop (balance_before - balance_after).
    observed_credits: Mapped[Optional[Decimal]] = mapped_column(Numeric(12, 4), nullable=True)
    observed_credits_method: Mapped[Optional[str]] = mapped_column(
        String(30), nullable=True
    )  # balance_delta | balance_delta_matched | balance_delta_fifo
    balance_before: Mapped[Optional[Decimal]] = mapped_column(Numeric(12, 4), nullable=True)
    balance_after: Mapped[Optional[Decimal]] = mapped_column(Numeric(12, 4), nullable=True)
    observed_snapshot_id: Mapped[Optional[uuid.UUID]] = mapped_column(
        UUIDColumn, ForeignKey("balance_snapshots.id"), nullable=True
    )
    # Normalised settings profile (type · model · resolution · duration · aspect) used for learned prices.
    price_profile_key: Mapped[Optional[str]] = mapped_column(String(160), nullable=True, index=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, nullable=False, default=utc_now)
    updated_at: Mapped[datetime] = mapped_column(
        UTCDateTime, nullable=False, default=utc_now, onupdate=utc_now
    )


class CreditRate(Base):
    __tablename__ = "credit_rates"

    id: Mapped[uuid.UUID] = mapped_column(UUIDColumn, primary_key=True, default=new_uuid)
    product: Mapped[str] = mapped_column(String(60), nullable=False, default="google_flow")
    model: Mapped[str] = mapped_column(String(100), nullable=False, index=True)
    mode: Mapped[Optional[str]] = mapped_column(String(100), nullable=True)
    settings_match_json: Mapped[Optional[dict[str, Any]]] = mapped_column(JSON, nullable=True)
    priority: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    credits_per_output: Mapped[Decimal] = mapped_column(Numeric(12, 4), nullable=False)
    effective_from: Mapped[datetime] = mapped_column(UTCDateTime, nullable=False)
    effective_to: Mapped[Optional[datetime]] = mapped_column(UTCDateTime, nullable=True)
    evidence_url: Mapped[Optional[str]] = mapped_column(String(500), nullable=True)
    verified_at: Mapped[Optional[datetime]] = mapped_column(UTCDateTime, nullable=True)
    confidence: Mapped[str] = mapped_column(String(20), nullable=False, default="provisional")
    created_by: Mapped[Optional[uuid.UUID]] = mapped_column(UUIDColumn, ForeignKey("users.id"), nullable=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, nullable=False, default=utc_now)


class CreditEstimate(Base):
    __tablename__ = "credit_estimates"

    id: Mapped[uuid.UUID] = mapped_column(UUIDColumn, primary_key=True, default=new_uuid)
    event_id: Mapped[uuid.UUID] = mapped_column(
        UUIDColumn, ForeignKey("generation_events.id"), unique=True, nullable=False
    )
    rate_id: Mapped[Optional[uuid.UUID]] = mapped_column(UUIDColumn, ForeignKey("credit_rates.id"), nullable=True)
    gross_estimate: Mapped[Optional[Decimal]] = mapped_column(Numeric(12, 4), nullable=True)
    refund_status: Mapped[str] = mapped_column(String(20), nullable=False, default="none")
    refund_estimate: Mapped[Decimal] = mapped_column(Numeric(12, 4), nullable=False, default=Decimal("0"))
    net_estimate: Mapped[Optional[Decimal]] = mapped_column(Numeric(12, 4), nullable=True)
    needs_rate_review: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    manual_override_reason: Mapped[Optional[str]] = mapped_column(String(500), nullable=True)
    calculation_version: Mapped[str] = mapped_column(String(32), nullable=False, default="v1")
    calculated_at: Mapped[datetime] = mapped_column(UTCDateTime, nullable=False, default=utc_now)


class BalanceSnapshot(Base):
    __tablename__ = "balance_snapshots"

    id: Mapped[uuid.UUID] = mapped_column(UUIDColumn, primary_key=True, default=new_uuid)
    account_label: Mapped[str] = mapped_column(String(120), nullable=False, default="Google account not detected")
    observed_at: Mapped[datetime] = mapped_column(UTCDateTime, nullable=False, index=True)
    balance: Mapped[Decimal] = mapped_column(Numeric(12, 4), nullable=False)
    source: Mapped[str] = mapped_column(String(40), nullable=False, default="manual_admin")
    evidence_note: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    created_by: Mapped[Optional[uuid.UUID]] = mapped_column(UUIDColumn, ForeignKey("users.id"), nullable=True)
    device_id: Mapped[Optional[uuid.UUID]] = mapped_column(UUIDColumn, ForeignKey("devices.id"), nullable=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, nullable=False, default=utc_now)


class ReconciliationRun(Base):
    __tablename__ = "reconciliation_runs"

    id: Mapped[uuid.UUID] = mapped_column(UUIDColumn, primary_key=True, default=new_uuid)
    start_snapshot_id: Mapped[uuid.UUID] = mapped_column(
        UUIDColumn, ForeignKey("balance_snapshots.id"), nullable=False
    )
    end_snapshot_id: Mapped[uuid.UUID] = mapped_column(
        UUIDColumn, ForeignKey("balance_snapshots.id"), nullable=False
    )
    actual_delta: Mapped[Decimal] = mapped_column(Numeric(12, 4), nullable=False)
    estimated_delta: Mapped[Decimal] = mapped_column(Numeric(12, 4), nullable=False)
    variance: Mapped[Decimal] = mapped_column(Numeric(12, 4), nullable=False)
    status: Mapped[str] = mapped_column(String(30), nullable=False, default="open")
    notes: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    created_by: Mapped[Optional[uuid.UUID]] = mapped_column(UUIDColumn, ForeignKey("users.id"), nullable=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, nullable=False, default=utc_now)


class AuditLog(Base):
    __tablename__ = "audit_log"

    id: Mapped[uuid.UUID] = mapped_column(UUIDColumn, primary_key=True, default=new_uuid)
    actor_user_id: Mapped[Optional[uuid.UUID]] = mapped_column(UUIDColumn, ForeignKey("users.id"), nullable=True)
    actor_device_id: Mapped[Optional[uuid.UUID]] = mapped_column(UUIDColumn, ForeignKey("devices.id"), nullable=True)
    action: Mapped[str] = mapped_column(String(100), nullable=False, index=True)
    entity_type: Mapped[str] = mapped_column(String(60), nullable=False)
    entity_id: Mapped[str] = mapped_column(String(64), nullable=False)
    metadata_json: Mapped[Optional[dict[str, Any]]] = mapped_column(JSON, nullable=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, nullable=False, default=utc_now, index=True)


class SelectorConfig(Base):
    __tablename__ = "selector_configs"

    id: Mapped[uuid.UUID] = mapped_column(UUIDColumn, primary_key=True, default=new_uuid)
    version: Mapped[str] = mapped_column(String(40), unique=True, nullable=False)
    allowed_origins_json: Mapped[list[str]] = mapped_column(JSON, nullable=False)
    selectors_json: Mapped[dict[str, Any]] = mapped_column(JSON, nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    notes: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    created_by: Mapped[Optional[uuid.UUID]] = mapped_column(UUIDColumn, ForeignKey("users.id"), nullable=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, nullable=False, default=utc_now)


class LearnedPrice(Base):
    """Credits-per-output learned for one generation settings profile (e.g. Video · 720p · 5s · 16:9)."""

    __tablename__ = "learned_prices"

    id: Mapped[uuid.UUID] = mapped_column(UUIDColumn, primary_key=True, default=new_uuid)
    profile_key: Mapped[str] = mapped_column(String(160), unique=True, nullable=False, index=True)
    display_label: Mapped[str] = mapped_column(String(160), nullable=False)
    settings_json: Mapped[Optional[dict[str, Any]]] = mapped_column(JSON, nullable=True)
    credits_per_output: Mapped[Decimal] = mapped_column(Numeric(12, 4), nullable=False)
    sample_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    source: Mapped[str] = mapped_column(String(20), nullable=False, default="observed")  # observed | admin
    last_observed_at: Mapped[Optional[datetime]] = mapped_column(UTCDateTime, nullable=True)
    last_event_id: Mapped[Optional[uuid.UUID]] = mapped_column(
        UUIDColumn, ForeignKey("generation_events.id"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, nullable=False, default=utc_now)
    updated_at: Mapped[datetime] = mapped_column(
        UTCDateTime, nullable=False, default=utc_now, onupdate=utc_now
    )


class PriceChart(Base):
    """Official per-second credit chart for one model + resolution, e.g. Omni Flash 1.2 at 720p.

    tiers_json example (3 credits/s for the first 10 s, then 6 credits/s up to 15 s):
        [{"up_to_seconds": 10, "credits_per_second": 3}, {"up_to_seconds": 15, "credits_per_second": 6}]
    """

    __tablename__ = "price_charts"
    __table_args__ = (Index("ux_price_charts_model_res_type", "model_name", "resolution", "media_type", unique=True),)

    id: Mapped[uuid.UUID] = mapped_column(UUIDColumn, primary_key=True, default=new_uuid)
    model_name: Mapped[str] = mapped_column(String(100), nullable=False)
    media_type: Mapped[str] = mapped_column(String(20), nullable=False, default="video")
    resolution: Mapped[str] = mapped_column(String(20), nullable=False)
    tiers_json: Mapped[list[dict[str, Any]]] = mapped_column(JSON, nullable=False)
    min_seconds: Mapped[Decimal] = mapped_column(Numeric(8, 2), nullable=False)
    max_seconds: Mapped[Decimal] = mapped_column(Numeric(8, 2), nullable=False)
    # Used when Flow's settings label does not show a model name.
    is_default: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    notes: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, nullable=False, default=utc_now)
    updated_at: Mapped[datetime] = mapped_column(
        UTCDateTime, nullable=False, default=utc_now, onupdate=utc_now
    )


class AuthCode(Base):
    """One-time code for admin sign-in flows: an invite to create an admin account, or a password reset."""

    __tablename__ = "auth_codes"

    id: Mapped[uuid.UUID] = mapped_column(UUIDColumn, primary_key=True, default=new_uuid)
    purpose: Mapped[str] = mapped_column(String(20), nullable=False, index=True)  # signup | reset
    code_hash: Mapped[str] = mapped_column(String(128), unique=True, nullable=False, index=True)
    target_user_id: Mapped[Optional[uuid.UUID]] = mapped_column(UUIDColumn, ForeignKey("users.id"), nullable=True)
    created_by: Mapped[Optional[uuid.UUID]] = mapped_column(UUIDColumn, ForeignKey("users.id"), nullable=True)
    expires_at: Mapped[datetime] = mapped_column(UTCDateTime, nullable=False)
    used_at: Mapped[Optional[datetime]] = mapped_column(UTCDateTime, nullable=True)
    used_by_user_id: Mapped[Optional[uuid.UUID]] = mapped_column(UUIDColumn, ForeignKey("users.id"), nullable=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, nullable=False, default=utc_now)
