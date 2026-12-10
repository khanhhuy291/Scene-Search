"""Privacy anonymization stage."""

from __future__ import annotations

from collections.abc import Iterable, Iterator
from itertools import islice

from loguru import logger

from ml.anonymize import AnonymizationResult, BlurRegionDetector, anonymize_frame, apply_blur
from pipelines.common.types import FrameRecord


def anonymize_frames(
    frames: Iterable[FrameRecord], detector: BlurRegionDetector, *, batch_size: int = 1
) -> Iterator[FrameRecord]:
    if batch_size < 1:
        raise ValueError("batch_size must be positive")
    source = iter(frames)
    batch = []
    delivered = 0
    try:
        while True:
            detect_batch = getattr(detector, "detect_batch", None)
            size = (
                min(batch_size, getattr(detector, "batch_size", 1)) if callable(detect_batch) else 1
            )
            batch = []
            delivered = 0
            for frame in islice(source, size):
                batch.append(frame)
            if not batch:
                return
            regions = None
            if len(batch) > 1:
                try:
                    regions = detect_batch([frame.image for frame in batch])
                    if len(regions) != len(batch):
                        raise ValueError("Privacy inference returned incomplete batch")
                except Exception as exc:
                    # Preserve per-frame failure isolation after a batch failure.
                    logger.warning("Sample privacy batch failed; retrying individually: {}", exc)
                    regions = None
            for index, frame in enumerate(batch):
                if regions is None:
                    result = anonymize_frame(frame.image, detector=detector)
                else:
                    try:
                        result = AnonymizationResult(
                            apply_blur(frame.image, regions[index]), len(regions[index])
                        )
                    except Exception as exc:
                        result = AnonymizationResult(frame.image, 0, blurred=False, error=str(exc))
                if result.blurred:
                    frame.display_image = result.image
                frame.privacy_status = "verified" if result.blurred else "failed"
                if result.error:
                    frame.metadata["privacy_error"] = result.error
                delivered += 1
                yield frame
    finally:
        for frame in batch[delivered:]:
            frame.close()
        if hasattr(source, "close"):
            source.close()


__all__ = ["anonymize_frames"]
