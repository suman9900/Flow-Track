"""Official per-second credit charts (e.g. Omni Flash 1.2 – 720p).

A chart has tiers of per-second prices. Omni Flash 1.2 at 720p:
    first 10 s  -> 3 credits/s
    11 s – 15 s -> 6 credits/s
so 13 s = (10 × 3) + (3 × 6) = 48 credits. Videos outside the chart's supported range
(3 s – 15 s) are not priced from the chart; they are flagged for review.
"""

import re
from dataclasses import dataclass
from decimal import Decimal
from typing import Any, Optional

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models.models import GenerationEvent, PriceChart
from app.services.pricing import parse_generation_profile

OMNI_FLASH_12_720P = {
    "model_name": "Omni Flash 1.2",
    "media_type": "video",
    "resolution": "720p",
    "tiers_json": [
        {"up_to_seconds": 10, "credits_per_second": 3},
        {"up_to_seconds": 15, "credits_per_second": 6},
    ],
    "min_seconds": Decimal("3"),
    "max_seconds": Decimal("15"),
    "is_default": True,
    "notes": "First 10 s at 3 credits/s, every second after 10 s at 6 credits/s. Max 15 s per generation.",
}

DEFAULT_PRICE_CHARTS = [OMNI_FLASH_12_720P]


def _fmt(value: Decimal) -> str:
    return str(int(value)) if value == value.to_integral_value() else str(value.normalize())


def _norm_model(name: str) -> str:
    return re.sub(r"[^a-z0-9.]", "", name.lower())


def chart_credits_for_duration(tiers: list[dict[str, Any]], seconds: Decimal) -> tuple[Decimal, str]:
    """Total credits for a duration and a human breakdown, e.g. ``(Decimal(48), "(10 × 3) + (3 × 6)")``."""
    total = Decimal("0")
    parts: list[str] = []
    previous_limit = Decimal("0")
    for tier in sorted(tiers, key=lambda t: Decimal(str(t["up_to_seconds"]))):
        limit = Decimal(str(tier["up_to_seconds"]))
        rate = Decimal(str(tier["credits_per_second"]))
        secs = min(seconds, limit) - previous_limit
        if secs > 0:
            total += secs * rate
            parts.append(f"{_fmt(secs)} × {_fmt(rate)}")
        previous_limit = limit
        if seconds <= limit:
            break
    breakdown = parts[0] if len(parts) == 1 else " + ".join(f"({p})" for p in parts)
    return total, breakdown


@dataclass
class ChartQuote:
    chart: PriceChart
    duration: Optional[Decimal]
    outputs: int
    cost: Optional[Decimal]  # None when the duration is unknown or outside the chart's range
    breakdown: str
    reason: Optional[str] = None  # why cost is None


def find_chart(
    db: Session,
    media_type: str,
    resolution: str,
    model_text: Optional[str],
) -> Optional[PriceChart]:
    charts = db.scalars(
        select(PriceChart).where(
            PriceChart.active.is_(True),
            PriceChart.media_type == media_type,
            PriceChart.resolution == resolution,
        )
    ).all()
    if not charts:
        return None
    if model_text:
        wanted = _norm_model(model_text)
        for chart in charts:
            name = _norm_model(chart.model_name)
            if name and (name in wanted or wanted in name):
                return chart
    # Flow's settings label usually omits the model name: use the default chart for this resolution.
    return next((c for c in charts if c.is_default), None)


def chart_quote_for_event(db: Session, event: GenerationEvent) -> Optional[ChartQuote]:
    """Chart price for a generation, based on its type, model, resolution, duration and outputs."""
    profile = parse_generation_profile(event.model, event.mode, event.event_type)
    if profile is None:
        return None
    resolution = profile.settings.get("resolution")
    if not resolution:
        return None
    chart = find_chart(db, profile.settings.get("type", "video"), resolution, profile.settings.get("model"))
    if chart is None:
        return None

    outputs = event.output_count if event.output_count and event.output_count > 0 else profile.outputs
    raw_duration = profile.settings.get("duration")
    if not raw_duration:
        return ChartQuote(chart, None, outputs, None, "", reason="duration not detected")

    duration = Decimal(raw_duration.rstrip("s"))
    min_s, max_s = Decimal(chart.min_seconds), Decimal(chart.max_seconds)
    if duration < min_s or duration > max_s:
        return ChartQuote(
            chart,
            duration,
            outputs,
            None,
            "",
            reason=f"{_fmt(duration)} s is outside {chart.model_name} {chart.resolution} range "
            f"({_fmt(min_s)}–{_fmt(max_s)} s)",
        )

    per_output, breakdown = chart_credits_for_duration(chart.tiers_json, duration)
    if outputs > 1:
        breakdown = f"[{breakdown}] × {outputs} outputs"
    return ChartQuote(chart, duration, outputs, per_output * outputs, breakdown)


def chart_preview_rows(chart: PriceChart) -> list[dict[str, str]]:
    """Whole-second rows (min..max) for displaying the chart like the official table."""
    rows: list[dict[str, str]] = []
    second = Decimal(chart.min_seconds).to_integral_value()
    while second <= Decimal(chart.max_seconds):
        total, breakdown = chart_credits_for_duration(chart.tiers_json, second)
        rows.append({"seconds": _fmt(second), "calculation": breakdown, "total": _fmt(total)})
        second += 1
    return rows


def ensure_default_price_charts(db: Session) -> None:
    """Seed the official charts once (admins can edit them afterwards)."""
    if db.scalar(select(PriceChart.id).limit(1)) is not None:
        return
    for spec in DEFAULT_PRICE_CHARTS:
        db.add(PriceChart(**spec))
