from datetime import datetime, timedelta, timezone
from decimal import Decimal
from typing import Any, Optional

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.security import utc_now
from app.models.models import CreditEstimate, CreditRate, GenerationEvent

CALCULATION_VERSION = "v1"


def as_utc(dt: datetime) -> datetime:
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def _settings_match(rate_match: Optional[dict[str, Any]], event_settings: Optional[dict[str, Any]]) -> tuple[bool, int]:
    """Return (matches, specificity_score) for settings_match_json against event settings."""
    if not rate_match:
        return True, 0
    if not event_settings:
        return False, 0
    for k, expected in rate_match.items():
        if k not in event_settings:
            return False, 0
        if str(event_settings[k]).strip().lower() != str(expected).strip().lower():
            return False, 0
    return True, len(rate_match)


def find_matching_rate(db: Session, event: GenerationEvent) -> Optional[CreditRate]:
    """Find the single highest-specificity active CreditRate at event.detected_at."""
    if not event.model:
        return None

    event_time = as_utc(event.detected_at)
    candidates = db.scalars(
        select(CreditRate).where(CreditRate.product == event.platform)
    ).all()

    scored: list[tuple[tuple[int, int, int, float], CreditRate]] = []
    event_model = event.model.strip().lower()
    event_mode = event.mode.strip().lower() if event.mode else None

    for rate in candidates:
        if rate.model.strip().lower() != event_model:
            continue

        eff_from = as_utc(rate.effective_from)
        eff_to = as_utc(rate.effective_to) if rate.effective_to else None
        if eff_from > event_time:
            continue
        if eff_to is not None and eff_to <= event_time:
            continue

        mode_score = 0
        if rate.mode is not None:
            if event_mode is None or rate.mode.strip().lower() != event_mode:
                continue
            mode_score = 1

        matched, settings_score = _settings_match(rate.settings_match_json, event.settings_json)
        if not matched:
            continue

        rank_key = (mode_score, settings_score, rate.priority, eff_from.timestamp())
        scored.append((rank_key, rate))

    if not scored:
        return None

    scored.sort(key=lambda item: item[0], reverse=True)
    return scored[0][1]


def calculate_or_update_estimate(db: Session, event: GenerationEvent) -> CreditEstimate:
    """Compute or refresh CreditEstimate for an event without fabricating unknown rates."""
    now = utc_now()
    existing = db.scalar(select(CreditEstimate).where(CreditEstimate.event_id == event.id))

    # Preserve manual admin overrides unless explicitly recalculated by admin override endpoint.
    if existing is not None and existing.manual_override_reason:
        return existing

    rate = find_matching_rate(db, event)
    billable_outputs = Decimal(event.output_count if event.output_count is not None else 1)
    calc_version = CALCULATION_VERSION

    if rate is not None:
        rate_id = rate.id
        needs_review = False
        gross = Decimal(rate.credits_per_output) * billable_outputs
        refund_status = "pending" if event.status in ("failed", "cancelled") else "none"
        refund_est = Decimal("0")
        net = gross
    elif event.ui_quote_credits is not None:
        # Use Flow's own pre-submit <flow-credit-cost-label> quote when no override rate exists.
        rate_id = None
        needs_review = False
        calc_version = f"{CALCULATION_VERSION}-ui-quote"
        gross = Decimal(event.ui_quote_credits)
        refund_status = "pending" if event.status in ("failed", "cancelled") else "none"
        refund_est = Decimal("0")
        net = gross
    else:
        rate_id = None
        needs_review = True
        gross = None
        refund_status = "pending" if event.status in ("failed", "cancelled") else "none"
        refund_est = Decimal("0")
        net = None

    if existing is None:
        est = CreditEstimate(
            event_id=event.id,
            rate_id=rate_id,
            gross_estimate=gross,
            refund_status=refund_status,
            refund_estimate=refund_est,
            net_estimate=net,
            needs_rate_review=needs_review,
            calculation_version=calc_version,
            calculated_at=now,
        )
        db.add(est)
        return est

    existing.rate_id = rate_id
    existing.gross_estimate = gross
    existing.refund_status = refund_status
    existing.refund_estimate = refund_est
    existing.net_estimate = net
    existing.needs_rate_review = needs_review
    existing.calculation_version = calc_version
    existing.calculated_at = now
    return existing


def detect_concurrent_window(db: Session, event: GenerationEvent, window_minutes: int = 2) -> bool:
    """Flag if another user had a generation event within +/- window_minutes."""
    detected = as_utc(event.detected_at)
    start = detected - timedelta(minutes=window_minutes)
    end = detected + timedelta(minutes=window_minutes)
    other = db.scalar(
        select(GenerationEvent.id).where(
            GenerationEvent.user_id != event.user_id,
            GenerationEvent.detected_at >= start,
            GenerationEvent.detected_at <= end,
        ).limit(1)
    )
    return other is not None


def recalculate_unpriced_events(db: Session) -> int:
    """Re-evaluate all events flagged needs_rate_review=True."""
    estimates = db.scalars(
        select(CreditEstimate).where(CreditEstimate.needs_rate_review.is_(True))
    ).all()
    updated_count = 0
    for est in estimates:
        event = db.get(GenerationEvent, est.event_id)
        if event is None:
            continue
        refreshed = calculate_or_update_estimate(db, event)
        if not refreshed.needs_rate_review:
            updated_count += 1
    return updated_count
