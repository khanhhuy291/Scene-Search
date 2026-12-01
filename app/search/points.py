"""Qdrant point payloads and filter construction.

Payloads are denormalized from Postgres so that metadata filters are evaluated
*inside* Qdrant. This is not a micro-optimization: filtering after the ANN search
returns whatever survives from a fixed candidate set, so a narrow filter would
yield very few results. Prefiltering instead prunes the HNSW traversal, and a
narrower filter makes the search both faster and more complete.
"""

from __future__ import annotations

from typing import Any, Literal

Granularity = Literal["frame", "segment"]


def build_filter(
    *,
    dataset: list[str] | None = None,
    split: list[str] | None = None,
    video_ids: list[str] | None = None,
    weather: list[str] | None = None,
    timeofday: list[str] | None = None,
    scene: list[str] | None = None,
    objects_any: list[str] | None = None,
    objects_all: list[str] | None = None,
    behaviors: list[str] | None = None,
    granularity: Granularity | None = None,
    model_version: str | None = None,
    time_range_s: tuple[float, float] | None = None,
) -> Any | None:
    """Build a Qdrant filter, or ``None`` when nothing is constrained.

    ``objects_any`` becomes one match-any condition; ``objects_all`` becomes one
    condition per class, since Qdrant's keyword match on an array is
    "contains any" and conjunction has to be expressed as separate musts.
    """

    from qdrant_client.http import models

    must: list[Any] = []
    must_not: list[Any] = []

    def any_of(key: str, values: list[str] | None) -> None:
        if values:
            must.append(models.FieldCondition(key=key, match=models.MatchAny(any=list(values))))

    any_of("dataset", dataset)
    any_of("split", split)
    any_of("video_id", video_ids)
    any_of("weather", weather)
    any_of("timeofday", timeofday)
    any_of("scene", scene)
    any_of("objects", objects_any)
    any_of("behaviors", behaviors)

    for class_name in objects_all or []:
        must.append(models.FieldCondition(key="objects", match=models.MatchValue(value=class_name)))

    if granularity == "segment":
        must.append(
            models.FieldCondition(key="granularity", match=models.MatchValue(value="segment"))
        )
    elif granularity == "frame":
        must_not.append(
            models.FieldCondition(key="granularity", match=models.MatchValue(value="segment"))
        )
    if model_version:
        must.append(
            models.FieldCondition(key="model_version", match=models.MatchValue(value=model_version))
        )
    if time_range_s:
        start, end = time_range_s
        if start > end:
            raise ValueError(f"time_range_s start {start} is after end {end}")
        # Overlap, not containment: a segment spanning the requested window
        # should match even if it starts before or ends after it.
        must.append(models.FieldCondition(key="ts_end_s", range=models.Range(gte=start)))
        must.append(models.FieldCondition(key="ts_start_s", range=models.Range(lte=end)))

    if must or must_not:
        return models.Filter(must=must or None, must_not=must_not or None)
    return None


__all__ = [
    "Granularity",
    "build_filter",
]
