from fastapi import APIRouter, Depends, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.deps import get_current_device
from app.core.security import utc_now
from app.db.session import get_db
from app.models.models import BalanceSnapshot, Device, GenerationEvent
from app.schemas.accounting import (
    BalanceSnapshotCreateRequest,
    BalanceSnapshotOut,
    EventBatchRequest,
    EventBatchResponse,
    EventSubmitRequest,
    EventSubmitResponse,
)
from app.services.accounting import (
    as_utc,
    calculate_or_update_estimate,
    detect_concurrent_window,
)

router = APIRouter(tags=["events"])


def _upsert_device_event(
    db: Session,
    device: Device,
    payload: EventSubmitRequest,
) -> EventSubmitResponse:
    existing = db.scalar(
        select(GenerationEvent).where(GenerationEvent.idempotency_key == payload.idempotency_key)
    )

    if existing is not None:
        # Idempotent: only advance lifecycle state if the same device reports a newer terminal/progress state.
        dedup = True
        if existing.device_id == device.id and payload.status != existing.status:
            existing.status = payload.status
            if payload.output_count is not None:
                existing.output_count = payload.output_count
            if payload.completed_at is not None:
                existing.completed_at = as_utc(payload.completed_at)
            if payload.detection_confidence:
                existing.detection_confidence = payload.detection_confidence
            est = calculate_or_update_estimate(db, existing)
            db.flush()
            return EventSubmitResponse(
                event_id=existing.id,
                idempotency_key=existing.idempotency_key,
                deduplicated=True,
                status=existing.status,
                estimated_net_credits=est.net_estimate,
                needs_rate_review=est.needs_rate_review,
            )

        est = calculate_or_update_estimate(db, existing)
        return EventSubmitResponse(
            event_id=existing.id,
            idempotency_key=existing.idempotency_key,
            deduplicated=dedup,
            status=existing.status,
            estimated_net_credits=est.net_estimate,
            needs_rate_review=est.needs_rate_review,
        )

    event = GenerationEvent(
        idempotency_key=payload.idempotency_key,
        client_event_id=payload.client_event_id,
        tab_session_id=payload.tab_session_id,
        user_id=device.user_id,
        device_id=device.id,
        platform=payload.platform,
        event_type=payload.event_type,
        model=payload.model,
        mode=payload.mode,
        project_tag=payload.project_tag.strip() if payload.project_tag else None,
        settings_json=payload.settings_json,
        ui_quote_credits=payload.ui_quote_credits,
        status=payload.status,
        output_count=payload.output_count,
        detected_at=as_utc(payload.detected_at),
        completed_at=as_utc(payload.completed_at) if payload.completed_at else None,
        detection_confidence=payload.detection_confidence,
        source=payload.source,
        selector_version=payload.selector_version,
        concurrent_window=False,
    )
    event.concurrent_window = detect_concurrent_window(db, event)
    db.add(event)
    db.flush()

    device.last_seen_at = utc_now()
    est = calculate_or_update_estimate(db, event)
    db.flush()

    return EventSubmitResponse(
        event_id=event.id,
        idempotency_key=event.idempotency_key,
        deduplicated=False,
        status=event.status,
        estimated_net_credits=est.net_estimate,
        needs_rate_review=est.needs_rate_review,
    )


@router.post("/events", response_model=EventSubmitResponse, status_code=status.HTTP_201_CREATED)
def submit_event(
    payload: EventSubmitRequest,
    device: Device = Depends(get_current_device),
    db: Session = Depends(get_db),
) -> EventSubmitResponse:
    result = _upsert_device_event(db, device, payload)
    db.commit()
    return result


@router.post("/events/batch", response_model=EventBatchResponse)
def submit_events_batch(
    payload: EventBatchRequest,
    device: Device = Depends(get_current_device),
    db: Session = Depends(get_db),
) -> EventBatchResponse:
    results = [_upsert_device_event(db, device, item) for item in payload.events]
    db.commit()
    dedup_count = sum(1 for r in results if r.deduplicated)
    return EventBatchResponse(
        accepted=len(results) - dedup_count,
        deduplicated=dedup_count,
        results=results,
    )


@router.post("/device/balance-snapshots", response_model=BalanceSnapshotOut, status_code=status.HTTP_201_CREATED)
def submit_device_ui_balance_snapshot(
    payload: BalanceSnapshotCreateRequest,
    device: Device = Depends(get_current_device),
    db: Session = Depends(get_db),
) -> BalanceSnapshotOut:
    """Record a passive UI-observed shared-account balance snapshot from a paired device."""
    snapshot = BalanceSnapshot(
        account_label=payload.account_label,
        observed_at=as_utc(payload.observed_at) if payload.observed_at else utc_now(),
        balance=payload.balance,
        source="ui_observed",
        evidence_note=payload.evidence_note,
        device_id=device.id,
        created_by=device.user_id,
    )
    db.add(snapshot)
    db.commit()
    db.refresh(snapshot)
    return BalanceSnapshotOut.model_validate(snapshot)
