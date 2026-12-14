from datetime import datetime, timedelta, timezone
from decimal import Decimal
from itertools import combinations
from typing import Any, Optional

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.security import utc_now
from app.models.models import BalanceSnapshot, CreditEstimate, CreditRate, GenerationEvent, LearnedPrice
from app.services.audit import record_audit_event
from app.services.price_charts import chart_quote_for_event
from app.services.pricing import parse_generation_profile

CALCULATION_VERSION = "v1"

# Balance-drop attribution tuning.
ATTRIBUTION_LOOKBACK = timedelta(minutes=30)  # how far back a drop may be matched to a generation
ATTRIBUTION_CLOCK_SKEW = timedelta(minutes=2)  # tolerance between device clock and server clock
NON_BILLABLE_STATUSES = ("failed", "cancelled")
MAX_CONCURRENT_CANDIDATES = 12  # cap for the subset search over concurrent generations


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
    chart_quote = chart_quote_for_event(db, event)

    if chart_quote is not None and chart_quote.cost is not None:
        # Official credit chart for this model/resolution/duration (e.g. Omni Flash 1.2 – 720p).
        rate_id = None
        needs_review = False
        calc_version = f"{CALCULATION_VERSION}-chart"
        gross = chart_quote.cost
        refund_status = "pending" if event.status in NON_BILLABLE_STATUSES else "none"
        refund_est = Decimal("0")
        net = gross
    elif event.observed_credits is not None:
        # Actual credits deducted from the shared balance for this generation (balance before - after).
        rate_id = rate.id if rate is not None else None
        needs_review = False
        calc_version = f"{CALCULATION_VERSION}-observed"
        gross = Decimal(event.observed_credits)
        refund_status = "pending" if event.status in NON_BILLABLE_STATUSES else "none"
        refund_est = Decimal("0")
        net = gross
    elif rate is not None:
        rate_id = rate.id
        needs_review = False
        gross = Decimal(rate.credits_per_output) * billable_outputs
        refund_status = "pending" if event.status in ("failed", "cancelled") else "none"
        refund_est = Decimal("0")
        net = gross
    elif (learned_cost := learned_cost_for_event(db, event)) is not None:
        # Price learned for this exact settings profile (type · model · resolution · duration · aspect).
        rate_id = None
        needs_review = False
        calc_version = f"{CALCULATION_VERSION}-learned"
        gross = learned_cost
        refund_status = "pending" if event.status in NON_BILLABLE_STATUSES else "none"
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

    if chart_quote is not None and chart_quote.cost is None:
        # Chart exists for this model/resolution but the duration is unknown or outside its range
        # (e.g. Omni Flash 1.2 only supports 3–15 s): never price silently, ask an admin to review.
        needs_review = True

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




def ensure_price_profile(event: GenerationEvent) -> None:
    """Derive the settings price profile (and parsed settings) from the event's Flow settings label."""
    profile = parse_generation_profile(event.model, event.mode, event.event_type)
    event.price_profile_key = profile.key if profile else None
    if profile and not event.settings_json:
        event.settings_json = dict(profile.settings)


def _event_outputs(event: GenerationEvent) -> Decimal:
    if event.output_count is not None and event.output_count > 0:
        return Decimal(event.output_count)
    profile = parse_generation_profile(event.model, event.mode, event.event_type)
    return Decimal(profile.outputs if profile else 1)


def learned_cost_for_event(db: Session, event: GenerationEvent) -> Optional[Decimal]:
    """Credits this generation should cost according to the learned price of its settings profile."""
    key = event.price_profile_key
    if not key:
        profile = parse_generation_profile(event.model, event.mode, event.event_type)
        key = profile.key if profile else None
    if not key:
        return None
    learned = db.scalar(select(LearnedPrice).where(LearnedPrice.profile_key == key))
    if learned is None:
        return None
    return Decimal(learned.credits_per_output) * _event_outputs(event)


def learn_profile_price(db: Session, event: GenerationEvent, total_credits: Decimal) -> Optional[LearnedPrice]:
    """Record what one generation of this settings profile actually cost (from an unambiguous balance drop)."""
    profile = parse_generation_profile(event.model, event.mode, event.event_type)
    if profile is None or total_credits <= 0:
        return None
    chart_quote = chart_quote_for_event(db, event)
    if chart_quote is not None and chart_quote.cost is not None:
        return None  # already priced by an official chart; nothing to learn

    per_output = (Decimal(total_credits) / _event_outputs(event)).quantize(Decimal("0.0001"))
    now = utc_now()
    learned = db.scalar(select(LearnedPrice).where(LearnedPrice.profile_key == profile.key))

    if learned is None:
        learned = LearnedPrice(
            profile_key=profile.key,
            display_label=profile.label,
            settings_json={k: v for k, v in profile.settings.items() if k != "outputs"},
            credits_per_output=per_output,
            sample_count=1,
            source="observed",
            last_observed_at=now,
            last_event_id=event.id,
        )
        db.add(learned)
        db.flush()
        record_audit_event(
            db,
            action="learned_price_created",
            entity_type="learned_price",
            entity_id=learned.id,
            metadata={"profile": profile.key, "credits_per_output": str(per_output), "event_id": str(event.id)},
        )
    else:
        previous = Decimal(learned.credits_per_output)
        if learned.source != "admin" and previous != per_output:
            # Flow changed its price (or the previous sample was wrong): newest unambiguous observation wins.
            learned.credits_per_output = per_output
            record_audit_event(
                db,
                action="learned_price_changed",
                entity_type="learned_price",
                entity_id=learned.id,
                metadata={
                    "profile": profile.key,
                    "previous": str(previous),
                    "new": str(per_output),
                    "event_id": str(event.id),
                },
            )
        learned.sample_count += 1
        learned.last_observed_at = now
        learned.last_event_id = event.id

    refresh_profile_estimates(db, profile.key)
    return learned


def refresh_profile_estimates(db: Session, profile_key: str) -> int:
    """Re-price generations of a profile that are still waiting for a balance confirmation."""
    events = db.scalars(
        select(GenerationEvent)
        .where(
            GenerationEvent.price_profile_key == profile_key,
            GenerationEvent.observed_credits.is_(None),
        )
        .order_by(GenerationEvent.detected_at.desc())
        .limit(500)
    ).all()
    for ev in events:
        calculate_or_update_estimate(db, ev)
    return len(events)


def _expected_event_cost(db: Session, event: GenerationEvent) -> Optional[Decimal]:
    """Expected cost used to split one balance drop across concurrent generations."""
    chart_quote = chart_quote_for_event(db, event)
    if chart_quote is not None and chart_quote.cost is not None:
        return chart_quote.cost
    rate = find_matching_rate(db, event)
    if rate is not None:
        return Decimal(rate.credits_per_output) * _event_outputs(event)
    learned = learned_cost_for_event(db, event)
    if learned is not None:
        return learned
    if event.ui_quote_credits is not None:
        return Decimal(event.ui_quote_credits)
    return None


def _find_matching_subset(costs: list[Optional[Decimal]], target: Decimal) -> Optional[tuple[int, ...]]:
    """Smallest (then earliest) set of priced candidates whose expected costs add up exactly to ``target``."""
    priced = [i for i, c in enumerate(costs) if c is not None and c > 0]
    for size in range(1, len(priced) + 1):
        for combo in combinations(priced, size):
            if sum((costs[i] for i in combo), Decimal("0")) == target:
                return combo
    return None


def _assign_observed(
    event: GenerationEvent,
    credits: Decimal,
    method: str,
    balance_before: Decimal,
    snapshot: BalanceSnapshot,
) -> None:
    event.observed_credits = credits
    event.observed_credits_method = method
    event.balance_before = balance_before
    event.balance_after = balance_before - credits
    event.observed_snapshot_id = snapshot.id


def _confirm_charged(event: GenerationEvent, observed_at: datetime) -> None:
    """A balance drop proves Flow processed (charged) this generation.

    The extension cannot see Flow's result cards, so without this every generation stays
    ``initiated`` and is finally downgraded to ``unknown`` / low confidence after 10 minutes.
    """
    if event.status in ("initiated", "pending", "unknown"):
        event.status = "completed"
        event.completed_at = event.completed_at or observed_at
    if event.detection_confidence == "low":
        event.detection_confidence = "medium"


def attribute_balance_drop(db: Session, snapshot: BalanceSnapshot) -> list[GenerationEvent]:
    """Attribute a shared-account balance drop to the generation event(s) that caused it.

    Candidates are generations (any device/user on the shared account) from the lookback window
    that have not been settled by an earlier drop. Each generation's cost comes from the learned
    price of its settings profile (type · model · resolution · duration · aspect):

    - one candidate                  -> it gets the whole drop (``balance_delta``) and the drop
                                        teaches/updates the price of its settings profile
    - several candidates (concurrent) -> the set of generations whose profile prices add up to the
                                        drop is charged those prices (``learned_match``)
    - all but one priced              -> priced ones get their price, the unpriced one gets the
                                        remainder (``learned_remainder``) and its price is learned
    - otherwise                       -> nobody is guessed at; candidates are flagged for admin
                                        review (``needs_review``) and settled so the error can't
                                        cascade into later drops

    Returns the generations that received observed credits.
    """
    observed_at = as_utc(snapshot.observed_at)
    previous = db.scalar(
        select(BalanceSnapshot)
        .where(
            BalanceSnapshot.account_label == snapshot.account_label,
            BalanceSnapshot.id != snapshot.id,
            BalanceSnapshot.observed_at <= snapshot.observed_at,
        )
        .order_by(BalanceSnapshot.observed_at.desc(), BalanceSnapshot.created_at.desc())
        .limit(1)
    )
    if previous is None:
        return []

    balance_before = Decimal(previous.balance)
    delta = balance_before - Decimal(snapshot.balance)
    if delta <= 0:
        return []  # unchanged, top-up, or refund

    candidates = list(
        db.scalars(
            select(GenerationEvent)
            .where(
                GenerationEvent.observed_snapshot_id.is_(None),
                GenerationEvent.status.not_in(NON_BILLABLE_STATUSES),
                GenerationEvent.detected_at >= observed_at - ATTRIBUTION_LOOKBACK,
                GenerationEvent.detected_at <= observed_at + ATTRIBUTION_CLOCK_SKEW,
            )
            .order_by(GenerationEvent.detected_at.asc())
            .limit(MAX_CONCURRENT_CANDIDATES)
        ).all()
    )
    if not candidates:
        return []

    assigned: list[GenerationEvent] = []

    if len(candidates) == 1:
        only = candidates[0]
        _assign_observed(only, delta, "balance_delta", balance_before, snapshot)
        assigned.append(only)
        learn_profile_price(db, only, delta)
    else:
        costs = [_expected_event_cost(db, ev) for ev in candidates]
        subset = _find_matching_subset(costs, delta)
        unpriced = [i for i, c in enumerate(costs) if c is None]
        priced_total = sum((c for c in costs if c is not None), Decimal("0"))

        if subset is not None:
            before = balance_before
            for i in subset:
                _assign_observed(candidates[i], costs[i], "learned_match", before, snapshot)
                before -= costs[i]
                assigned.append(candidates[i])
        elif len(unpriced) == 1 and delta - priced_total > 0:
            before = balance_before
            for i, ev in enumerate(candidates):
                if costs[i] is None:
                    continue
                _assign_observed(ev, costs[i], "learned_match", before, snapshot)
                before -= costs[i]
                assigned.append(ev)
            newcomer = candidates[unpriced[0]]
            remainder = delta - priced_total
            _assign_observed(newcomer, remainder, "learned_remainder", before, snapshot)
            assigned.append(newcomer)
            learn_profile_price(db, newcomer, remainder)
        else:
            for ev in candidates:
                ev.observed_credits_method = "needs_review"
                ev.observed_snapshot_id = snapshot.id
                ev.balance_before = balance_before
                ev.balance_after = Decimal(snapshot.balance)
                calculate_or_update_estimate(db, ev)
            record_audit_event(
                db,
                action="concurrent_balance_drop_needs_review",
                entity_type="balance_snapshot",
                entity_id=snapshot.id,
                metadata={
                    "delta": str(delta),
                    "event_ids": [str(ev.id) for ev in candidates],
                },
            )

    for ev in assigned:
        _confirm_charged(ev, observed_at)
        calculate_or_update_estimate(db, ev)
    return assigned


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
