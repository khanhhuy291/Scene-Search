"""Configurable streaming frame sampler."""

from __future__ import annotations

from collections.abc import Iterable, Iterator
from typing import TypeVar

from pipelines.common.types import DecodedFrameRecord, FrameRecord
from pipelines.ingestion.timeline import DecodeTimeline

SampleFrame = TypeVar("SampleFrame", FrameRecord, DecodedFrameRecord)


def sample_frames(
    frames: Iterable[SampleFrame],
    *,
    fps: float = 1.0,
    max_gap_sec: float = 2.0,
    video_end_ms: int | None = None,
    timeline: DecodeTimeline | None = None,
) -> Iterator[SampleFrame]:
    if fps <= 0 or max_gap_sec <= 0:
        raise ValueError("fps and max_gap_sec must be positive")
    interval_ms = max(1, round(1000 / fps))
    max_gap_ms = round(max_gap_sec * 1000)

    def sample():
        pending: SampleFrame | None = None
        source = iter(frames)
        try:
            next_timestamp = 0
            last_emitted: int | None = None
            sequence = 0
            for frame in source:
                forced = (
                    last_emitted is not None and frame.timestamp_ms - last_emitted >= max_gap_ms
                )
                if frame.timestamp_ms < next_timestamp and not forced:
                    frame.close()
                    continue
                frame.metadata["sample_sequence"] = sequence
                sequence += 1
                if pending is not None:
                    pending.covers_end_ms = min(
                        pending.timestamp_ms + interval_ms, frame.timestamp_ms
                    )
                    if video_end_ms is not None:
                        pending.covers_end_ms = min(pending.covers_end_ms, video_end_ms)
                    emitted = pending
                    pending = frame
                    yield emitted
                pending = frame
                last_emitted = frame.timestamp_ms
                next_timestamp = frame.timestamp_ms + interval_ms
            if pending is not None:
                end_ms = video_end_ms
                if end_ms is None and timeline is not None:
                    end_ms = timeline.end_ms
                pending.covers_end_ms = min(
                    pending.timestamp_ms + interval_ms,
                    end_ms if end_ms is not None else pending.timestamp_ms + interval_ms,
                )
                if pending.covers_end_ms > pending.timestamp_ms:
                    pending.metadata["duration_source"] = (
                        "probe"
                        if video_end_ms is not None
                        else timeline.duration_source
                        if timeline is not None
                        else "estimated_sample_interval"
                    )
                    emitted = pending
                    pending = None
                    yield emitted
                else:
                    pending.close()
                    pending = None
        finally:
            if pending is not None:
                pending.close()
            if hasattr(source, "close"):
                source.close()

    return sample()


__all__ = ["sample_frames"]
