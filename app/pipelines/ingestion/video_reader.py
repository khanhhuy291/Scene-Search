"""Acquire a raw MinIO object into bounded temporary local storage."""

from __future__ import annotations

import asyncio
import hashlib
from collections.abc import Iterable, Iterator
from pathlib import Path
from typing import Any

from loguru import logger
from PIL import Image

from infrastructure.minio import MinIOStorage
from pipelines.common.context import PipelineContext
from pipelines.common.errors import (
    RetryableVideoAcquireError,
    VideoAcquireError,
    VideoDecodeError,
    VideoValidationError,
)
from pipelines.common.types import DecodedFrameRecord, FrameRecord
from pipelines.ingestion.timeline import DecodeTimeline, VideoProbe, frame_timestamp_ms


def _snap_rotation_degrees(value: float) -> int:
    """Normalize to {0, 90, 180, 270} for stable PIL transpose behavior."""
    degrees = int(round(float(value))) % 360
    return int(round(degrees / 90.0) * 90) % 360


def display_rotation_ccw(frame: Any, stream: Any) -> int:
    """Return counter-clockwise degrees needed so decoded pixels match display.

    Prefers PyAV ``VideoFrame.rotation`` (DISPLAYMATRIX, already CCW). Falls back
    to the legacy ``rotate`` stream tag, which FFmpeg/Android store as clockwise.
    """
    frame_rotation = getattr(frame, "rotation", None)
    if frame_rotation:
        try:
            snapped = _snap_rotation_degrees(frame_rotation)
            if snapped:
                return snapped
        except (TypeError, ValueError):
            pass

    metadata = getattr(stream, "metadata", None) or {}
    rotate_tag = metadata.get("rotate")
    if rotate_tag is None:
        return 0
    try:
        clockwise = _snap_rotation_degrees(float(rotate_tag))
    except (TypeError, ValueError):
        return 0
    return 0 if clockwise == 0 else (360 - clockwise) % 360


def apply_display_rotation(image: Image.Image, degrees_ccw: int) -> Image.Image:
    """Bake display orientation into pixel buffers used for derived assets."""
    snapped = _snap_rotation_degrees(degrees_ccw)
    if snapped == 0:
        return image
    rotated = image.rotate(snapped, expand=True)
    if rotated is not image:
        image.close()
    return rotated


async def acquire_video(ctx: PipelineContext, raw_storage: MinIOStorage) -> Path:
    key = ctx.raw_minio_key.strip() if ctx.raw_minio_key else ""
    if not key:
        raise VideoAcquireError("Video has no raw MinIO object key", stage="acquire")
    destination = ctx.open_temp_dir() / f"input{Path(key).suffix.lower() or '.mp4'}"

    def download() -> None:
        raw_storage.download_file(key, destination)
        if not destination.is_file() or destination.stat().st_size == 0:
            raise OSError("Raw video object is empty")
        if not ctx.source_checksum or len(ctx.source_checksum) != 64:
            raise VideoAcquireError("Video requires a SHA-256 source checksum", stage="acquire")
        with destination.open("rb") as source:
            checksum = hashlib.file_digest(source, "sha256").hexdigest()
        if checksum != ctx.source_checksum:
            raise VideoAcquireError("Raw video content changed after upload", stage="acquire")

    try:
        await asyncio.to_thread(download)
    except VideoAcquireError:
        raise
    except Exception as exc:
        raise RetryableVideoAcquireError("Unable to download raw video", stage="acquire") from exc
    return destination


def validate_video(path: Path, *, max_duration_s: float, max_pixels: int) -> VideoProbe:
    """Probe the acquired media before expensive decoding or inference."""
    try:
        import av
    except ImportError as exc:
        raise VideoValidationError("PyAV is not installed", stage="validate") from exc
    try:
        with av.open(str(path)) as container:
            if not container.streams.video:
                raise VideoValidationError("Media has no video stream", stage="validate")
            stream = container.streams.video[0]
            width, height = int(stream.width or 0), int(stream.height or 0)
            if width <= 0 or height <= 0:
                raise VideoValidationError("Media has invalid dimensions", stage="validate")
            if width * height > max_pixels:
                raise VideoValidationError(
                    f"Video resolution {width}x{height} exceeds the configured pixel limit",
                    stage="validate",
                )
            duration_s = None
            if stream.duration is not None and stream.time_base is not None:
                duration_s = float(stream.duration * stream.time_base)
            elif container.duration is not None:
                duration_s = float(container.duration) / 1_000_000
            if duration_s is not None and duration_s > max_duration_s:
                raise VideoValidationError(
                    f"Video duration {duration_s:.2f}s exceeds the {max_duration_s:.2f}s limit",
                    stage="validate",
                )
            start_ms = (
                round(float(stream.start_time * stream.time_base) * 1000)
                if stream.start_time is not None and stream.time_base is not None
                else 0
            )
            return VideoProbe(
                end_ms=max(0, start_ms) + round(duration_s * 1000)
                if duration_s is not None
                else None,
            )
    except VideoValidationError:
        raise
    except Exception as exc:
        raise VideoValidationError("Unable to validate video", stage="validate") from exc


def decode_video(
    path: Path, *, timeline: DecodeTimeline | None = None, materialize: bool = True
) -> Iterator[FrameRecord | DecodedFrameRecord]:
    """Decode sequentially, optionally deferring RGB conversion until after sampling."""
    try:
        import av
    except ImportError as exc:
        raise VideoDecodeError("PyAV is not installed", stage="decode") from exc
    try:
        with av.open(str(path)) as container:
            if not container.streams.video:
                raise VideoDecodeError("Media has no video stream", stage="decode")
            stream = container.streams.video[0]
            fallback_fps = float(stream.average_rate or stream.guessed_rate or 1)
            previous_ms: int | None = None
            for index, frame in enumerate(container.decode(video=0)):
                timestamp_ms = frame_timestamp_ms(
                    frame.time, index=index, rate=fallback_fps, previous_ms=previous_ms
                )
                if frame.time is not None and timestamp_ms != round(frame.time * 1000):
                    logger.warning("Repaired source timestamp on frame {index}", index=index)
                previous_ms = timestamp_ms
                if timeline is not None:
                    duration = getattr(frame, "duration", None)
                    measured = duration is not None and duration > 0 and frame.time_base is not None
                    interval_ms = (
                        max(1, round(float(duration * frame.time_base) * 1000))
                        if measured
                        else max(1, round(1000 / fallback_fps))
                    )
                    timeline.end_ms = timestamp_ms + interval_ms
                    timeline.duration_source = "decoded_frame" if measured else "estimated_rate"
                if not materialize:
                    yield DecodedFrameRecord(
                        timestamp_ms,
                        index,
                        frame,
                        display_rotation_ccw(frame, stream),
                        covers_end_ms=timestamp_ms,
                    )
                    continue
                image = frame.to_image().convert("RGB")
                image = apply_display_rotation(image, display_rotation_ccw(frame, stream))
                yield FrameRecord(
                    timestamp_ms=timestamp_ms,
                    frame_index=index,
                    image=image,
                    covers_end_ms=timestamp_ms,
                )
    except VideoDecodeError:
        raise
    except Exception as exc:
        raise VideoDecodeError("Unable to decode video", stage="decode") from exc


def materialize_frames(frames: Iterable[DecodedFrameRecord]) -> Iterator[FrameRecord]:
    source = iter(frames)
    try:
        for frame in source:
            image = None
            try:
                with frame.decoded_frame.to_image() as original:
                    image = original.convert("RGB")
                image = apply_display_rotation(image, frame.rotation_ccw)
                record = FrameRecord(
                    timestamp_ms=frame.timestamp_ms,
                    frame_index=frame.frame_index,
                    image=image,
                    metadata=frame.metadata,
                    covers_end_ms=frame.covers_end_ms,
                )
            except Exception as exc:
                if image is not None:
                    image.close()
                raise VideoDecodeError("Unable to materialize video frame", stage="decode") from exc
            finally:
                frame.close()
            yield record
    finally:
        if hasattr(source, "close"):
            source.close()


__all__ = [
    "acquire_video",
    "apply_display_rotation",
    "decode_video",
    "materialize_frames",
    "display_rotation_ccw",
    "validate_video",
]
