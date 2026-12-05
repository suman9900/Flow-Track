import uuid
from datetime import datetime
from decimal import Decimal
from typing import Any, Literal, Optional

from pydantic import BaseModel, Field

from app.schemas.schemas import ORMModel

EventStatus = Literal["initiated", "pending", "completed", "failed", "cancelled", "unknown"]
ConfidenceLevel = Literal["high", "medium", "low"]
EventSource = Literal["ui_observation", "simulated"]
RefundStatus = Literal["none", "pending", "confirmed", "denied"]


class EventSubmitRequest(BaseModel):
    client_event_id: Optional[str] = Field(default=None, max_length=64)
    idempotency_key: str = Field(min_length=4, max_length=128)
    tab_session_id: Optional[str] = Field(default=None, max_length=64)
    platform: str = Field(default="google_flow", max_length=40)
    event_type: str = Field(min_length=1, max_length=64)
    model: Optional[str] = Field(default=None, max_length=100)
    mode: Optional[str] = Field(default=None, max_length=100)
    project_tag: Optional[str] = Field(default=None, max_length=80)
    settings_json: Optional[dict[str, Any]] = None
    ui_quote_credits: Optional[Decimal] = Field(default=None, ge=0)
    status: EventStatus = "initiated"
    output_count: Optional[int] = Field(default=None, ge=0, le=100)
    detected_at: datetime
    completed_at: Optional[datetime] = None
    detection_confidence: ConfidenceLevel = "medium"
    source: EventSource = "ui_observation"
    selector_version: Optional[str] = Field(default=None, max_length=40)


class EventBatchRequest(BaseModel):
    events: list[EventSubmitRequest] = Field(min_length=1, max_length=200)


class EventSubmitResponse(BaseModel):
    event_id: uuid.UUID
    idempotency_key: str
    deduplicated: bool
    status: str
    estimated_net_credits: Optional[Decimal] = None
    needs_rate_review: bool


class EventBatchResponse(BaseModel):
    accepted: int
    deduplicated: int
    results: list[EventSubmitResponse]


class CreditEstimateOut(ORMModel):
    rate_id: Optional[uuid.UUID] = None
    gross_estimate: Optional[Decimal] = None
    refund_status: str
    refund_estimate: Decimal
    net_estimate: Optional[Decimal] = None
    needs_rate_review: bool
    manual_override_reason: Optional[str] = None
    calculation_version: str
    calculated_at: datetime


class AdminEventItem(ORMModel):
    id: uuid.UUID
    idempotency_key: str
    user_id: uuid.UUID
    user_display_name: str
    device_id: uuid.UUID
    device_name: str
    platform: str
    event_type: str
    model: Optional[str] = None
    mode: Optional[str] = None
    project_tag: Optional[str] = None
    settings_json: Optional[dict[str, Any]] = None
    ui_quote_credits: Optional[Decimal] = None
    status: str
    output_count: Optional[int] = None
    detected_at: datetime
    completed_at: Optional[datetime] = None
    detection_confidence: str
    source: str
    selector_version: Optional[str] = None
    concurrent_window: bool
    estimate: Optional[CreditEstimateOut] = None


class AdminEventCorrectionRequest(BaseModel):
    status: Optional[EventStatus] = None
    output_count: Optional[int] = Field(default=None, ge=0, le=100)
    refund_status: Optional[RefundStatus] = None
    refund_estimate: Optional[Decimal] = Field(default=None, ge=0)
    manual_net_estimate: Optional[Decimal] = Field(default=None, ge=0)
    reason: str = Field(min_length=3, max_length=500)


# --- Credit Rates ---
class CreditRateCreateRequest(BaseModel):
    product: str = Field(default="google_flow", max_length=60)
    model: str = Field(min_length=1, max_length=100)
    mode: Optional[str] = Field(default=None, max_length=100)
    settings_match_json: Optional[dict[str, Any]] = None
    priority: int = 0
    credits_per_output: Decimal = Field(ge=0)
    effective_from: datetime
    effective_to: Optional[datetime] = None
    evidence_url: Optional[str] = Field(default=None, max_length=500)
    verified_at: Optional[datetime] = None
    confidence: Literal["verified", "observed", "provisional"] = "observed"


class CreditRateUpdateRequest(BaseModel):
    effective_to: Optional[datetime] = None
    credits_per_output: Optional[Decimal] = Field(default=None, ge=0)
    confidence: Optional[Literal["verified", "observed", "provisional"]] = None
    evidence_url: Optional[str] = Field(default=None, max_length=500)


class CreditRateOut(ORMModel):
    id: uuid.UUID
    product: str
    model: str
    mode: Optional[str] = None
    settings_match_json: Optional[dict[str, Any]] = None
    priority: int
    credits_per_output: Decimal
    effective_from: datetime
    effective_to: Optional[datetime] = None
    evidence_url: Optional[str] = None
    verified_at: Optional[datetime] = None
    confidence: str
    created_at: datetime


# --- Balance Snapshots & Reconciliation ---
class BalanceSnapshotCreateRequest(BaseModel):
    account_label: str = Field(default="Google account not detected", max_length=120)
    observed_at: Optional[datetime] = None
    balance: Decimal = Field(ge=0)
    source: Literal["manual_admin", "official_google_one", "ui_observed", "csv_import"] = "manual_admin"
    evidence_note: Optional[str] = Field(default=None, max_length=1000)


class BalanceSnapshotOut(ORMModel):
    id: uuid.UUID
    account_label: str
    observed_at: datetime
    balance: Decimal
    source: str
    evidence_note: Optional[str] = None
    created_by: Optional[uuid.UUID] = None
    device_id: Optional[uuid.UUID] = None
    created_at: datetime


class ReconciliationCreateRequest(BaseModel):
    start_snapshot_id: uuid.UUID
    end_snapshot_id: uuid.UUID
    notes: Optional[str] = Field(default=None, max_length=1000)


class ProRataUserShare(BaseModel):
    user_id: uuid.UUID
    display_name: str
    estimated_credits: Decimal
    share_ratio: Decimal
    derived_pro_rata_actual: Decimal


class ReconciliationOut(ORMModel):
    id: uuid.UUID
    start_snapshot_id: uuid.UUID
    end_snapshot_id: uuid.UUID
    actual_delta: Decimal
    estimated_delta: Decimal
    variance: Decimal
    status: str
    notes: Optional[str] = None
    created_at: datetime
    pro_rata_shares: list[ProRataUserShare] = []


# --- Dashboard Summary ---
class UserUsageSummary(BaseModel):
    user_id: uuid.UUID
    display_name: str
    active: bool
    event_count: int
    completed_count: int
    estimated_credits: Decimal
    daily_credit_budget: Optional[Decimal] = None
    monthly_credit_budget: Optional[Decimal] = None


class TagUsageSummary(BaseModel):
    project_tag: str
    event_count: int
    estimated_credits: Decimal


class DailyUsagePoint(BaseModel):
    date: str
    event_count: int
    estimated_credits: Decimal


class DashboardSummaryResponse(BaseModel):
    team_estimated_credits: Decimal
    total_events: int
    unpriced_events_count: int
    pending_refunds_count: int
    low_confidence_count: int
    latest_balance_snapshot: Optional[BalanceSnapshotOut] = None
    users: list[UserUsageSummary]
    project_tags: list[TagUsageSummary]
    daily_series: list[DailyUsagePoint]
