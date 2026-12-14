"""Generation price profiles.

Flow's settings button text (captured as ``GenerationEvent.model``) describes what the
generation is, e.g. ``"Video · 720p · 5s crop_16_9 x1"``. Generations with the same
settings cost the same number of credits, so we normalise that text into a *price profile*
key (type, model, resolution, duration, aspect ratio, ...) and learn a credits-per-output
price for each profile from unambiguous balance drops.
"""

import re
from dataclasses import dataclass, field
from typing import Optional

_SEGMENT_SPLIT = re.compile(r"\s*[·•|,]\s*")
_OUTPUTS = re.compile(r"^[x×](\d{1,3})$", re.IGNORECASE)
_RESOLUTION = re.compile(r"^(\d{3,4}p|[48]k)$", re.IGNORECASE)
_DURATION = re.compile(r"^(\d+(?:\.\d+)?)\s*(?:s|sec|secs|seconds)$", re.IGNORECASE)
_ASPECT = re.compile(r"^(?:crop_|ar_)?(\d{1,2})[_:x](\d{1,2})$", re.IGNORECASE)
_PUNCTUATION_ONLY = re.compile(r"^[\W_]+$")
_MEDIA_TYPES = {"video", "image", "audio"}


@dataclass
class GenerationProfile:
    key: str
    label: str
    outputs: int = 1
    settings: dict[str, str] = field(default_factory=dict)


def parse_generation_profile(
    model_label: Optional[str],
    mode: Optional[str] = None,
    event_type: Optional[str] = None,
) -> Optional[GenerationProfile]:
    """Normalise a Flow settings label into a stable price-profile key.

    The output multiplier (``x2``) is excluded from the key because prices are learned
    per output; everything else (model name, resolution, duration, aspect, ...) is kept.
    """
    if not model_label or not model_label.strip():
        return None

    tokens: list[str] = []
    for segment in _SEGMENT_SPLIT.split(model_label.strip()):
        tokens.extend(t for t in segment.split() if t)

    outputs = 1
    settings: dict[str, str] = {}
    key_tokens: list[str] = []
    model_words: list[str] = []

    for raw in tokens:
        tok = raw.strip().lower()
        if not tok or _PUNCTUATION_ONLY.match(tok):
            continue
        if m := _OUTPUTS.match(tok):
            outputs = max(1, int(m.group(1)))
            continue
        if _RESOLUTION.match(tok):
            settings["resolution"] = tok
            key_tokens.append(tok)
            continue
        if m := _DURATION.match(tok):
            duration = f"{m.group(1)}s"
            settings["duration"] = duration
            key_tokens.append(duration)
            continue
        if m := _ASPECT.match(tok):
            aspect = f"{m.group(1)}:{m.group(2)}"
            settings["aspect_ratio"] = aspect
            key_tokens.append(aspect)
            continue
        if tok in _MEDIA_TYPES:
            settings["type"] = tok
            key_tokens.append(tok)
            continue
        model_words.append(tok)
        key_tokens.append(tok)

    if "type" not in settings and event_type:
        media = event_type.split("_", 1)[0].lower()
        if media in _MEDIA_TYPES:
            settings["type"] = media
            key_tokens.insert(0, media)

    if model_words:
        settings["model"] = " ".join(model_words)
    if mode and mode.strip():
        settings["mode"] = mode.strip().lower()
        key_tokens.append(f"mode={settings['mode']}")

    if not key_tokens:
        return None

    settings["outputs"] = str(outputs)
    key = " · ".join(key_tokens)[:160]
    label = " · ".join(t.capitalize() if t in _MEDIA_TYPES else t for t in key_tokens)[:160]
    return GenerationProfile(key=key, label=label, outputs=outputs, settings=settings)
