"""Fail-closed verification gate, separate from anonymization."""

from __future__ import annotations

from collections.abc import Iterable, Iterator

from pipelines.common.types import FrameRecord


def verified_frames(frames: Iterable[FrameRecord]) -> Iterator[FrameRecord]:
    """Publish only frames for which the anonymization pass completed."""
    source = iter(frames)
    try:
        for frame in source:
            if frame.privacy_status != "verified":
                frame.close()
                continue
            yield frame
    finally:
        if hasattr(source, "close"):
            source.close()


__all__ = ["verified_frames"]
