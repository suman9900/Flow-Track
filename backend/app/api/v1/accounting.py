import csv
import io
import uuid
from collections import defaultdict
from datetime import datetime, timedelta
from decimal import Decimal, ROUND_HALF_UP
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query, status
from fastapi.responses import StreamingResponse
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.deps import get_current_admin
from app.core.security import utc_now
from app.db.session import get_db
from app.models.models import (
    BalanceSnapshot,
    CreditEstimate,
    CreditRate,
    Device,
    GenerationEvent,
    LearnedPrice,
    PriceChart,
    ReconciliationRun,
    User,
)
from app.schemas.accounting import (
    AdminEventCorrectionRequest,
    AdminEventItem,
    BalanceSnapshotCreateRequest,
    BalanceSnapshotOut,
    CreditEstimateOut,
    CreditRateCreateRequest,
    CreditRateOut,
    CreditRateUpdateRequest,
    DailyUsagePoint,
    DashboardSummaryResponse,
    LearnedPriceOut,
    LearnedPriceUpdateRequest,
    PriceChartCreateRequest,
    PriceChartOut,
    PriceChartPreviewRow,
    PriceChartUpdateRequest,
    ProRataUserShare,
    ReconciliationCreateRequest,
    ReconciliationOut,
    TagUsageSummary,
    UserDailyTrackPoint,
    UserTrackRecord,
    UserUsageSummary,
)
from app.services.accounting import (
    CALCULATION_VERSION,
    _event_outputs,
    as_utc,
    calculate_or_update_estimate,
    recalculate_unpriced_events,
    refresh_profile_estimates,
)
from app.services.audit import record_audit_event
from app.services.price_charts import chart_preview_rows, chart_quote_for_event

router = APIRouter(prefix="/admin", tags=["admin-accounting"])


def _build_admin_event_items(
    db: Session,
    events: list[GenerationEvent],
) -> list[AdminEventItem]:
    if not events:
        return []

    user_map = {u.id: u for u in db.scalars(select(User)).all()}
    device_map = {d.id: d for d in db.scalars(select(Device)).all()}
    event_ids = [e.id for e in events]
    est_map = {
        est.event_id: est
        for est in db.scalars(select(CreditEstimate).where(CreditEstimate.event_id.in_(event_ids))).all()
    }

    items: list[AdminEventItem] = []
    for ev in events:
        u = user_map.get(ev.user_id)
        d = device_map.get(ev.device_id)
        est = est_map.get(ev.id)
        quote = chart_quote_for_event(db, ev)
        items.append(
            AdminEventItem(
                id=ev.id,
                idempotency_key=ev.idempotency_key,
                user_id=ev.user_id,
                user_display_name=u.display_name if u else "Unknown",
                device_id=ev.device_id,
                device_name=d.device_name if d else "Unknown",
                platform=ev.platform,
                event_type=ev.event_type,
                model=ev.model,
                mode=ev.mode,
                project_tag=ev.project_tag,
                settings_json=ev.settings_json,
                ui_quote_credits=ev.ui_quote_credits,
                status=ev.status,
                output_count=ev.output_count,
                detected_at=ev.detected_at,
                completed_at=ev.completed_at,
                detection_confidence=ev.detection_confidence,
                source=ev.source,
                selector_version=ev.selector_version,
                concurrent_window=ev.concurrent_window,
                observed_credits=ev.observed_credits,
                observed_credits_method=ev.observed_credits_method,
                balance_before=ev.balance_before,
                balance_after=ev.balance_after,
                price_profile_key=ev.price_profile_key,
                credit_breakdown=quote.breakdown if quote and quote.cost is not None else None,
                chart_issue=quote.reason if quote else None,
                estimate=CreditEstimateOut.model_validate(est) if est else None,
            )
        )
    return items


@router.get("/summary", response_model=DashboardSummaryResponse)
def get_dashboard_summary(
    start_at: Optional[datetime] = Query(default=None),
    end_at: Optional[datetime] = Query(default=None),
    _admin: User = Depends(get_current_admin),
    db: Session = Depends(get_db),
) -> DashboardSummaryResponse:
    stmt = select(GenerationEvent)
    if start_at is not None:
        stmt = stmt.where(GenerationEvent.detected_at >= as_utc(start_at))
    if end_at is not None:
        stmt = stmt.where(GenerationEvent.detected_at <= as_utc(end_at))

    events = db.scalars(stmt).all()
    users = db.scalars(select(User).order_by(User.created_at.asc())).all()
    event_ids = [e.id for e in events]
    est_map = (
        {
            est.event_id: est
            for est in db.scalars(select(CreditEstimate).where(CreditEstimate.event_id.in_(event_ids))).all()
        }
        if event_ids
        else {}
    )

    user_stats: dict[uuid.UUID, dict] = {
        u.id: {"events": 0, "completed": 0, "credits": Decimal("0")}
        for u in users
    }
    tag_stats: dict[str, dict] = defaultdict(lambda: {"events": 0, "credits": Decimal("0")})
    daily_stats: dict[str, dict] = defaultdict(lambda: {"events": 0, "credits": Decimal("0")})

    team_total = Decimal("0")
    unpriced_count = 0
    pending_refunds = 0
    low_conf = 0

    for ev in events:
        est = est_map.get(ev.id)
        net = Decimal(est.net_estimate) if (est and est.net_estimate is not None) else Decimal("0")
        if est is None or est.needs_rate_review:
            unpriced_count += 1
        if est and est.refund_status == "pending":
            pending_refunds += 1
        if ev.detection_confidence == "low" or ev.status == "unknown":
            low_conf += 1

        team_total += net
        if ev.user_id in user_stats:
            user_stats[ev.user_id]["events"] += 1
            if ev.status == "completed":
                user_stats[ev.user_id]["completed"] += 1
            user_stats[ev.user_id]["credits"] += net

        if ev.project_tag:
            tag_stats[ev.project_tag]["events"] += 1
            tag_stats[ev.project_tag]["credits"] += net

        day_key = as_utc(ev.detected_at).date().isoformat()
        daily_stats[day_key]["events"] += 1
        daily_stats[day_key]["credits"] += net

    latest_snapshot = db.scalar(
        select(BalanceSnapshot).order_by(BalanceSnapshot.observed_at.desc()).limit(1)
    )

    return DashboardSummaryResponse(
        team_estimated_credits=team_total,
        total_events=len(events),
        unpriced_events_count=unpriced_count,
        pending_refunds_count=pending_refunds,
        low_confidence_count=low_conf,
        latest_balance_snapshot=(
            BalanceSnapshotOut.model_validate(latest_snapshot) if latest_snapshot else None
        ),
        users=[
            UserUsageSummary(
                user_id=u.id,
                display_name=u.display_name,
                active=u.active,
                event_count=user_stats[u.id]["events"],
                completed_count=user_stats[u.id]["completed"],
                estimated_credits=user_stats[u.id]["credits"],
                daily_credit_budget=u.daily_credit_budget,
                monthly_credit_budget=u.monthly_credit_budget,
            )
            for u in users
        ],
        project_tags=[
            TagUsageSummary(
                project_tag=tag,
                event_count=vals["events"],
                estimated_credits=vals["credits"],
            )
            for tag, vals in sorted(tag_stats.items(), key=lambda x: x[1]["credits"], reverse=True)
        ],
        daily_series=[
            DailyUsagePoint(
                date=day,
                event_count=vals["events"],
                estimated_credits=vals["credits"],
            )
            for day, vals in sorted(daily_stats.items())
        ],
    )


def _is_video_event(event: GenerationEvent) -> bool:
    if event.event_type and "video" in event.event_type.lower():
        return True
    if event.model and event.model.strip().lower().startswith("video"):
        return True
    return False


@router.get("/user-track-record", response_model=list[UserTrackRecord])
def get_user_track_record(
    user_id: Optional[uuid.UUID] = Query(default=None),
    start_at: Optional[datetime] = Query(default=None),
    end_at: Optional[datetime] = Query(default=None),
    tz_offset_minutes: int = Query(default=330, ge=-720, le=840),
    _admin: User = Depends(get_current_admin),
    db: Session = Depends(get_db),
) -> list[UserTrackRecord]:
    """Per-user generation track record: videos generated, failed generations, and credits used per day."""
    user_stmt = select(User).order_by(User.created_at.asc())
    if user_id is not None:
        user_stmt = user_stmt.where(User.id == user_id)
    users = db.scalars(user_stmt).all()

    event_stmt = select(GenerationEvent)
    if user_id is not None:
        event_stmt = event_stmt.where(GenerationEvent.user_id == user_id)
    if start_at is not None:
        event_stmt = event_stmt.where(GenerationEvent.detected_at >= as_utc(start_at))
    if end_at is not None:
        event_stmt = event_stmt.where(GenerationEvent.detected_at <= as_utc(end_at))
    events = db.scalars(event_stmt).all()

    event_ids = [e.id for e in events]
    est_map = (
        {
            est.event_id: est
            for est in db.scalars(select(CreditEstimate).where(CreditEstimate.event_id.in_(event_ids))).all()
        }
        if event_ids
        else {}
    )

    tz_delta = timedelta(minutes=tz_offset_minutes)

    def _empty_bucket() -> dict:
        return {
            "total": 0,
            "videos": 0,
            "completed": 0,
            "failed": 0,
            "credits": Decimal("0"),
        }

    per_user_daily: dict[uuid.UUID, dict[str, dict]] = {u.id: {} for u in users}
    per_user_totals: dict[uuid.UUID, dict] = {u.id: _empty_bucket() for u in users}

    for ev in events:
        if ev.user_id not in per_user_totals:
            continue
        est = est_map.get(ev.id)
        credits = Decimal(est.net_estimate) if (est and est.net_estimate is not None) else Decimal("0")
        day_key = (as_utc(ev.detected_at) + tz_delta).date().isoformat()
        is_failed = ev.status == "failed"
        is_completed = ev.status == "completed"
        video_outputs = int(_event_outputs(ev)) if (_is_video_event(ev) and ev.status not in ("failed", "cancelled")) else 0

        day_bucket = per_user_daily[ev.user_id].setdefault(day_key, _empty_bucket())
        for bucket in (per_user_totals[ev.user_id], day_bucket):
            bucket["total"] += 1
            bucket["videos"] += video_outputs
            if is_completed:
                bucket["completed"] += 1
            if is_failed:
                bucket["failed"] += 1
            bucket["credits"] += credits

    records: list[UserTrackRecord] = []
    for u in users:
        totals = per_user_totals[u.id]
        daily_map = per_user_daily[u.id]
        active_days = len(daily_map)
        avg_per_day = (
            (totals["credits"] / Decimal(active_days)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
            if active_days > 0
            else Decimal("0")
        )
        daily_points = [
            UserDailyTrackPoint(
                date=day,
                total_generations=vals["total"],
                videos_generated=vals["videos"],
                completed_count=vals["completed"],
                failed_count=vals["failed"],
                credits_used=vals["credits"],
            )
            for day, vals in sorted(daily_map.items(), reverse=True)
        ]
        records.append(
            UserTrackRecord(
                user_id=u.id,
                display_name=u.display_name,
                active=u.active,
                daily_credit_budget=u.daily_credit_budget,
                total_generations=totals["total"],
                videos_generated=totals["videos"],
                completed_count=totals["completed"],
                failed_count=totals["failed"],
                total_credits_used=totals["credits"],
                active_days=active_days,
                avg_credits_per_day=avg_per_day,
                daily=daily_points,
            )
        )
    return records


@router.get("/events", response_model=list[AdminEventItem])
def list_admin_events(
    user_id: Optional[uuid.UUID] = Query(default=None),
    device_id: Optional[uuid.UUID] = Query(default=None),
    event_status: Optional[str] = Query(default=None, alias="status"),
    needs_rate_review: Optional[bool] = Query(default=None),
    project_tag: Optional[str] = Query(default=None),
    start_at: Optional[datetime] = Query(default=None),
    end_at: Optional[datetime] = Query(default=None),
    limit: int = Query(default=200, ge=1, le=1000),
    _admin: User = Depends(get_current_admin),
    db: Session = Depends(get_db),
) -> list[AdminEventItem]:
    stmt = select(GenerationEvent).order_by(GenerationEvent.detected_at.desc())
    if user_id is not None:
        stmt = stmt.where(GenerationEvent.user_id == user_id)
    if device_id is not None:
        stmt = stmt.where(GenerationEvent.device_id == device_id)
    if event_status is not None:
        stmt = stmt.where(GenerationEvent.status == event_status)
    if project_tag is not None:
        stmt = stmt.where(GenerationEvent.project_tag == project_tag)
    if start_at is not None:
        stmt = stmt.where(GenerationEvent.detected_at >= as_utc(start_at))
    if end_at is not None:
        stmt = stmt.where(GenerationEvent.detected_at <= as_utc(end_at))
    if needs_rate_review is not None:
        stmt = stmt.join(CreditEstimate, CreditEstimate.event_id == GenerationEvent.id).where(
            CreditEstimate.needs_rate_review.is_(needs_rate_review)
        )

    events = db.scalars(stmt.limit(limit)).all()
    return _build_admin_event_items(db, events)


@router.patch("/events/{event_id}", response_model=AdminEventItem)
def correct_event(
    event_id: uuid.UUID,
    payload: AdminEventCorrectionRequest,
    admin: User = Depends(get_current_admin),
    db: Session = Depends(get_db),
) -> AdminEventItem:
    event = db.get(GenerationEvent, event_id)
    if event is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Event not found")

    if payload.status is not None:
        event.status = payload.status
    if payload.output_count is not None:
        event.output_count = payload.output_count

    est = db.scalar(select(CreditEstimate).where(CreditEstimate.event_id == event.id))
    if est is None:
        est = calculate_or_update_estimate(db, event)

    if payload.refund_status is not None:
        est.refund_status = payload.refund_status
    elif payload.status in ("failed", "cancelled") and est.refund_status == "none":
        est.refund_status = "pending"
    if payload.refund_estimate is not None:
        est.refund_estimate = payload.refund_estimate
        if est.gross_estimate is not None:
            est.net_estimate = max(Decimal("0"), Decimal(est.gross_estimate) - Decimal(payload.refund_estimate))
    if payload.manual_net_estimate is not None:
        est.net_estimate = payload.manual_net_estimate
        est.needs_rate_review = False
        est.manual_override_reason = payload.reason
        est.calculation_version = CALCULATION_VERSION
    elif payload.refund_status == "confirmed" and payload.refund_estimate is None and est.gross_estimate is not None:
        est.refund_estimate = Decimal(est.gross_estimate)
        est.net_estimate = Decimal("0")

    est.calculated_at = utc_now()

    record_audit_event(
        db,
        action="event_corrected",
        entity_type="generation_event",
        entity_id=event.id,
        actor_user_id=admin.id,
        metadata={
            "reason": payload.reason,
            "status": event.status,
            "output_count": event.output_count,
            "net_estimate": str(est.net_estimate) if est.net_estimate is not None else None,
        },
    )
    db.commit()
    return _build_admin_event_items(db, [event])[0]


@router.get("/rates", response_model=list[CreditRateOut])
def list_rates(
    _admin: User = Depends(get_current_admin),
    db: Session = Depends(get_db),
) -> list[CreditRateOut]:
    rates = db.scalars(select(CreditRate).order_by(CreditRate.created_at.desc())).all()
    return [CreditRateOut.model_validate(r) for r in rates]


@router.post("/rates", response_model=CreditRateOut, status_code=status.HTTP_201_CREATED)
def create_rate(
    payload: CreditRateCreateRequest,
    admin: User = Depends(get_current_admin),
    db: Session = Depends(get_db),
) -> CreditRateOut:
    rate = CreditRate(
        product=payload.product.strip(),
        model=payload.model.strip(),
        mode=payload.mode.strip() if payload.mode else None,
        settings_match_json=payload.settings_match_json,
        priority=payload.priority,
        credits_per_output=payload.credits_per_output,
        effective_from=as_utc(payload.effective_from),
        effective_to=as_utc(payload.effective_to) if payload.effective_to else None,
        evidence_url=payload.evidence_url,
        verified_at=as_utc(payload.verified_at) if payload.verified_at else None,
        confidence=payload.confidence,
        created_by=admin.id,
    )
    db.add(rate)
    db.flush()

    record_audit_event(
        db,
        action="credit_rate_created",
        entity_type="credit_rate",
        entity_id=rate.id,
        actor_user_id=admin.id,
        metadata={"model": rate.model, "mode": rate.mode, "credits_per_output": str(rate.credits_per_output)},
    )
    db.commit()
    db.refresh(rate)
    return CreditRateOut.model_validate(rate)


@router.patch("/rates/{rate_id}", response_model=CreditRateOut)
def update_rate(
    rate_id: uuid.UUID,
    payload: CreditRateUpdateRequest,
    admin: User = Depends(get_current_admin),
    db: Session = Depends(get_db),
) -> CreditRateOut:
    rate = db.get(CreditRate, rate_id)
    if rate is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Rate not found")

    if payload.effective_to is not None:
        rate.effective_to = as_utc(payload.effective_to)
    if payload.credits_per_output is not None:
        rate.credits_per_output = payload.credits_per_output
    if payload.confidence is not None:
        rate.confidence = payload.confidence
    if payload.evidence_url is not None:
        rate.evidence_url = payload.evidence_url

    record_audit_event(
        db,
        action="credit_rate_updated",
        entity_type="credit_rate",
        entity_id=rate.id,
        actor_user_id=admin.id,
    )
    db.commit()
    db.refresh(rate)
    return CreditRateOut.model_validate(rate)


@router.post("/events/recalculate")
def recalculate_events(
    admin: User = Depends(get_current_admin),
    db: Session = Depends(get_db),
) -> dict[str, int]:
    recalculated = recalculate_unpriced_events(db)
    record_audit_event(
        db,
        action="events_recalculated",
        entity_type="credit_estimate",
        entity_id="batch",
        actor_user_id=admin.id,
        metadata={"recalculated_count": recalculated},
    )
    db.commit()
    return {"recalculated": recalculated}


def _price_chart_out(chart: PriceChart) -> PriceChartOut:
    out = PriceChartOut.model_validate(chart)
    out.preview = [PriceChartPreviewRow(**row) for row in chart_preview_rows(chart)]
    return out


def _reprice_all_unoverridden_events(db: Session) -> int:
    events = db.scalars(select(GenerationEvent).order_by(GenerationEvent.detected_at.desc()).limit(5000)).all()
    for ev in events:
        calculate_or_update_estimate(db, ev)
    return len(events)


def _validate_chart(tiers: list[dict], min_seconds: Decimal, max_seconds: Decimal) -> None:
    if min_seconds > max_seconds:
        raise HTTPException(status_code=422, detail="min_seconds must be <= max_seconds")
    if max(Decimal(str(t["up_to_seconds"])) for t in tiers) < max_seconds:
        raise HTTPException(status_code=422, detail="Tiers must cover durations up to max_seconds")


@router.get("/price-charts", response_model=list[PriceChartOut])
def list_price_charts(
    _admin: User = Depends(get_current_admin),
    db: Session = Depends(get_db),
) -> list[PriceChartOut]:
    charts = db.scalars(select(PriceChart).order_by(PriceChart.model_name, PriceChart.resolution)).all()
    return [_price_chart_out(c) for c in charts]


@router.post("/price-charts", response_model=PriceChartOut, status_code=status.HTTP_201_CREATED)
def create_price_chart(
    payload: PriceChartCreateRequest,
    admin: User = Depends(get_current_admin),
    db: Session = Depends(get_db),
) -> PriceChartOut:
    tiers = [{"up_to_seconds": float(t.up_to_seconds), "credits_per_second": float(t.credits_per_second)} for t in payload.tiers]
    _validate_chart(tiers, payload.min_seconds, payload.max_seconds)
    resolution = payload.resolution.strip().lower()
    existing = db.scalar(
        select(PriceChart).where(
            PriceChart.model_name == payload.model_name.strip(),
            PriceChart.resolution == resolution,
            PriceChart.media_type == payload.media_type,
        )
    )
    if existing is not None:
        raise HTTPException(status_code=409, detail="A chart for this model/resolution already exists")
    if payload.is_default:
        for other in db.scalars(
            select(PriceChart).where(PriceChart.resolution == resolution, PriceChart.media_type == payload.media_type)
        ).all():
            other.is_default = False

    chart = PriceChart(
        model_name=payload.model_name.strip(),
        media_type=payload.media_type,
        resolution=resolution,
        tiers_json=tiers,
        min_seconds=payload.min_seconds,
        max_seconds=payload.max_seconds,
        is_default=payload.is_default,
        notes=payload.notes,
    )
    db.add(chart)
    db.flush()
    record_audit_event(
        db,
        action="price_chart_created",
        entity_type="price_chart",
        entity_id=chart.id,
        actor_user_id=admin.id,
        metadata={"model": chart.model_name, "resolution": chart.resolution, "tiers": tiers},
    )
    _reprice_all_unoverridden_events(db)
    db.commit()
    db.refresh(chart)
    return _price_chart_out(chart)


@router.patch("/price-charts/{chart_id}", response_model=PriceChartOut)
def update_price_chart(
    chart_id: uuid.UUID,
    payload: PriceChartUpdateRequest,
    admin: User = Depends(get_current_admin),
    db: Session = Depends(get_db),
) -> PriceChartOut:
    chart = db.get(PriceChart, chart_id)
    if chart is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Price chart not found")

    before = {
        "tiers": chart.tiers_json,
        "min_seconds": str(chart.min_seconds),
        "max_seconds": str(chart.max_seconds),
        "is_default": chart.is_default,
        "active": chart.active,
    }
    tiers = (
        [{"up_to_seconds": float(t.up_to_seconds), "credits_per_second": float(t.credits_per_second)} for t in payload.tiers]
        if payload.tiers is not None
        else chart.tiers_json
    )
    min_s = payload.min_seconds if payload.min_seconds is not None else Decimal(chart.min_seconds)
    max_s = payload.max_seconds if payload.max_seconds is not None else Decimal(chart.max_seconds)
    _validate_chart(tiers, min_s, max_s)

    chart.tiers_json = tiers
    chart.min_seconds = min_s
    chart.max_seconds = max_s
    if payload.active is not None:
        chart.active = payload.active
    if payload.notes is not None:
        chart.notes = payload.notes
    if payload.is_default is not None:
        if payload.is_default:
            for other in db.scalars(
                select(PriceChart).where(
                    PriceChart.resolution == chart.resolution,
                    PriceChart.media_type == chart.media_type,
                    PriceChart.id != chart.id,
                )
            ).all():
                other.is_default = False
        chart.is_default = payload.is_default

    record_audit_event(
        db,
        action="price_chart_updated",
        entity_type="price_chart",
        entity_id=chart.id,
        actor_user_id=admin.id,
        metadata={"before": before, "reason": payload.reason},
    )
    db.flush()
    _reprice_all_unoverridden_events(db)
    db.commit()
    db.refresh(chart)
    return _price_chart_out(chart)


@router.get("/learned-prices", response_model=list[LearnedPriceOut])
def list_learned_prices(
    _admin: User = Depends(get_current_admin),
    db: Session = Depends(get_db),
) -> list[LearnedPriceOut]:
    prices = db.scalars(select(LearnedPrice).order_by(LearnedPrice.display_label.asc())).all()
    return [LearnedPriceOut.model_validate(p) for p in prices]


@router.patch("/learned-prices/{price_id}", response_model=LearnedPriceOut)
def update_learned_price(
    price_id: uuid.UUID,
    payload: LearnedPriceUpdateRequest,
    admin: User = Depends(get_current_admin),
    db: Session = Depends(get_db),
) -> LearnedPriceOut:
    price = db.get(LearnedPrice, price_id)
    if price is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Learned price not found")

    previous = price.credits_per_output
    price.credits_per_output = payload.credits_per_output
    price.source = "admin"  # admin-set prices are not overwritten by later observations
    record_audit_event(
        db,
        action="learned_price_set_by_admin",
        entity_type="learned_price",
        entity_id=price.id,
        actor_user_id=admin.id,
        metadata={
            "profile": price.profile_key,
            "previous": str(previous),
            "new": str(payload.credits_per_output),
            "reason": payload.reason,
        },
    )
    db.flush()
    refresh_profile_estimates(db, price.profile_key)
    db.commit()
    db.refresh(price)
    return LearnedPriceOut.model_validate(price)


@router.get("/balance-snapshots", response_model=list[BalanceSnapshotOut])
def list_balance_snapshots(
    _admin: User = Depends(get_current_admin),
    db: Session = Depends(get_db),
) -> list[BalanceSnapshotOut]:
    snaps = db.scalars(select(BalanceSnapshot).order_by(BalanceSnapshot.observed_at.desc()).limit(100)).all()
    return [BalanceSnapshotOut.model_validate(s) for s in snaps]


@router.post("/balance-snapshots", response_model=BalanceSnapshotOut, status_code=status.HTTP_201_CREATED)
def create_balance_snapshot(
    payload: BalanceSnapshotCreateRequest,
    admin: User = Depends(get_current_admin),
    db: Session = Depends(get_db),
) -> BalanceSnapshotOut:
    snap = BalanceSnapshot(
        account_label=payload.account_label,
        observed_at=as_utc(payload.observed_at) if payload.observed_at else utc_now(),
        balance=payload.balance,
        source=payload.source,
        evidence_note=payload.evidence_note,
        created_by=admin.id,
    )
    db.add(snap)
    db.flush()

    record_audit_event(
        db,
        action="balance_snapshot_created",
        entity_type="balance_snapshot",
        entity_id=snap.id,
        actor_user_id=admin.id,
        metadata={"balance": str(snap.balance), "source": snap.source},
    )
    db.commit()
    db.refresh(snap)
    return BalanceSnapshotOut.model_validate(snap)


def _compute_pro_rata(
    db: Session,
    start_at: datetime,
    end_at: datetime,
    actual_delta: Decimal,
) -> tuple[Decimal, list[ProRataUserShare]]:
    events = db.scalars(
        select(GenerationEvent).where(
            GenerationEvent.detected_at >= as_utc(start_at),
            GenerationEvent.detected_at <= as_utc(end_at),
        )
    ).all()
    if not events:
        return Decimal("0"), []

    event_ids = [e.id for e in events]
    est_map = {
        est.event_id: est
        for est in db.scalars(select(CreditEstimate).where(CreditEstimate.event_id.in_(event_ids))).all()
    }
    user_map = {u.id: u.display_name for u in db.scalars(select(User)).all()}

    per_user: dict[uuid.UUID, Decimal] = defaultdict(lambda: Decimal("0"))
    estimated_total = Decimal("0")
    for ev in events:
        est = est_map.get(ev.id)
        if est and est.net_estimate is not None:
            amt = Decimal(est.net_estimate)
            per_user[ev.user_id] += amt
            estimated_total += amt

    shares: list[ProRataUserShare] = []
    if estimated_total > 0:
        for uid, est_amt in sorted(per_user.items(), key=lambda x: x[1], reverse=True):
            ratio = (est_amt / estimated_total).quantize(Decimal("0.0001"), rounding=ROUND_HALF_UP)
            derived = (actual_delta * (est_amt / estimated_total)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
            shares.append(
                ProRataUserShare(
                    user_id=uid,
                    display_name=user_map.get(uid, "Unknown"),
                    estimated_credits=est_amt,
                    share_ratio=ratio,
                    derived_pro_rata_actual=derived,
                )
            )
    return estimated_total, shares


@router.post("/reconciliation", response_model=ReconciliationOut, status_code=status.HTTP_201_CREATED)
def create_reconciliation_run(
    payload: ReconciliationCreateRequest,
    admin: User = Depends(get_current_admin),
    db: Session = Depends(get_db),
) -> ReconciliationOut:
    start_snap = db.get(BalanceSnapshot, payload.start_snapshot_id)
    end_snap = db.get(BalanceSnapshot, payload.end_snapshot_id)
    if start_snap is None or end_snap is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Snapshot not found")
    if as_utc(end_snap.observed_at) <= as_utc(start_snap.observed_at):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="end_snapshot must be strictly after start_snapshot",
        )

    actual_delta = Decimal(start_snap.balance) - Decimal(end_snap.balance)
    estimated_delta, shares = _compute_pro_rata(
        db,
        start_snap.observed_at,
        end_snap.observed_at,
        actual_delta,
    )
    variance = actual_delta - estimated_delta
    run_status = "matched" if variance == Decimal("0") else "variance_review"

    run = ReconciliationRun(
        start_snapshot_id=start_snap.id,
        end_snapshot_id=end_snap.id,
        actual_delta=actual_delta,
        estimated_delta=estimated_delta,
        variance=variance,
        status=run_status,
        notes=payload.notes,
        created_by=admin.id,
    )
    db.add(run)
    db.flush()

    record_audit_event(
        db,
        action="reconciliation_created",
        entity_type="reconciliation_run",
        entity_id=run.id,
        actor_user_id=admin.id,
        metadata={
            "actual_delta": str(actual_delta),
            "estimated_delta": str(estimated_delta),
            "variance": str(variance),
        },
    )
    db.commit()
    db.refresh(run)

    return ReconciliationOut(
        id=run.id,
        start_snapshot_id=run.start_snapshot_id,
        end_snapshot_id=run.end_snapshot_id,
        actual_delta=run.actual_delta,
        estimated_delta=run.estimated_delta,
        variance=run.variance,
        status=run.status,
        notes=run.notes,
        created_at=run.created_at,
        pro_rata_shares=shares,
    )


@router.get("/reconciliation", response_model=list[ReconciliationOut])
def list_reconciliation_runs(
    _admin: User = Depends(get_current_admin),
    db: Session = Depends(get_db),
) -> list[ReconciliationOut]:
    runs = db.scalars(select(ReconciliationRun).order_by(ReconciliationRun.created_at.desc()).limit(50)).all()
    results: list[ReconciliationOut] = []
    for r in runs:
        start_snap = db.get(BalanceSnapshot, r.start_snapshot_id)
        end_snap = db.get(BalanceSnapshot, r.end_snapshot_id)
        shares: list[ProRataUserShare] = []
        if start_snap and end_snap:
            _, shares = _compute_pro_rata(db, start_snap.observed_at, end_snap.observed_at, Decimal(r.actual_delta))
        results.append(
            ReconciliationOut(
                id=r.id,
                start_snapshot_id=r.start_snapshot_id,
                end_snapshot_id=r.end_snapshot_id,
                actual_delta=r.actual_delta,
                estimated_delta=r.estimated_delta,
                variance=r.variance,
                status=r.status,
                notes=r.notes,
                created_at=r.created_at,
                pro_rata_shares=shares,
            )
        )
    return results


@router.get("/reports/export")
def export_events_csv(
    user_id: Optional[uuid.UUID] = Query(default=None),
    start_at: Optional[datetime] = Query(default=None),
    end_at: Optional[datetime] = Query(default=None),
    _admin: User = Depends(get_current_admin),
    db: Session = Depends(get_db),
) -> StreamingResponse:
    stmt = select(GenerationEvent).order_by(GenerationEvent.detected_at.desc())
    if user_id is not None:
        stmt = stmt.where(GenerationEvent.user_id == user_id)
    if start_at is not None:
        stmt = stmt.where(GenerationEvent.detected_at >= as_utc(start_at))
    if end_at is not None:
        stmt = stmt.where(GenerationEvent.detected_at <= as_utc(end_at))

    items = _build_admin_event_items(db, db.scalars(stmt).all())

    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(
        [
            "event_id",
            "detected_at",
            "user",
            "device",
            "model",
            "mode",
            "project_tag",
            "status",
            "output_count",
            "estimated_net_credits",
            "credit_breakdown",
            "observed_credits",
            "observed_credits_method",
            "balance_before",
            "balance_after",
            "needs_rate_review",
            "confidence",
            "source",
            "concurrent_window",
        ]
    )
    for item in items:
        writer.writerow(
            [
                str(item.id),
                item.detected_at.isoformat(),
                item.user_display_name,
                item.device_name,
                item.model or "",
                item.mode or "",
                item.project_tag or "",
                item.status,
                item.output_count if item.output_count is not None else "",
                str(item.estimate.net_estimate) if item.estimate and item.estimate.net_estimate is not None else "",
                item.credit_breakdown or item.chart_issue or "",
                str(item.observed_credits) if item.observed_credits is not None else "",
                item.observed_credits_method or "",
                str(item.balance_before) if item.balance_before is not None else "",
                str(item.balance_after) if item.balance_after is not None else "",
                str(item.estimate.needs_rate_review) if item.estimate else "True",
                item.detection_confidence,
                item.source,
                str(item.concurrent_window),
            ]
        )

    buf.seek(0)
    return StreamingResponse(
        iter([buf.getvalue()]),
        media_type="text/csv",
        headers={"Content-Disposition": "attachment; filename=flow_credit_report.csv"},
    )
