"""Encode a silent, anonymized MP4 from the full source timeline."""

from __future__ import annotations

from contextlib import ExitStack
from fractions import Fraction
from time import perf_counter
from typing import TYPE_CHECKING

from ml.anonymize import apply_blur
from pipelines.ingestion.timeline import frame_timestamp_ms
from pipelines.ingestion.video_reader import apply_display_rotation, display_rotation_ccw

if TYPE_CHECKING:
    from pathlib import Path

    from core.config import VideoSettings
    from ml.anonymize import BlurRegionDetector

_TIME_BASE = Fraction(1, 1000)


def _preview_size(width: int, height: int, max_edge: int) -> tuple[int, int]:
    scale = min(1.0, max_edge / max(width, height))
    return max(2, int(width * scale) // 2 * 2), max(2, int(height * scale) // 2 * 2)


def write_anonymized_playback(
    source: Path,
    destination: Path,
    detector: BlurRegionDetector,
    settings: VideoSettings,
    *,
    on_progress=None,
) -> None:
    import av

    timestamps: list[int] = []
    with (
        av.open(str(source)) as incoming,
        av.open(str(destination), "w", options={"movflags": "+faststart"}) as output,
    ):
        video = incoming.streams.video[0]
        rate = video.average_rate or video.guessed_rate or Fraction(30, 1)
        stream = output.add_stream("libx264", rate=rate)
        stream.pix_fmt = "yuv420p"
        stream.time_base = _TIME_BASE
        stream.codec_context.time_base = _TIME_BASE
        stream.options = {"crf": str(settings.preview_crf), "preset": "veryfast"}

        # Non-overlapping wall-clock timers. Detection includes GPU synchronization
        # when boxes are copied to CPU; encode includes packet mux and final flush.
        metrics = dict.fromkeys(
            (
                "playback_decode_duration_ms",
                "playback_conversion_duration_ms",
                "playback_detection_duration_ms",
                "playback_blur_resize_duration_ms",
                "playback_encode_duration_ms",
                "playback_verification_duration_ms",
            ),
            0.0,
        )
        frames = iter(incoming.decode(video=0))
        exhausted = False
        index = 0
        size_configured = False
        while not exhausted:
            with ExitStack() as images_to_close:
                batch = []
                detect_batch = getattr(detector, "detect_batch", None)
                batch_size = getattr(detector, "batch_size", 1) if callable(detect_batch) else 1
                for _ in range(batch_size):
                    started = perf_counter()
                    try:
                        frame = next(frames)
                    except StopIteration:
                        exhausted = True
                        break
                    finally:
                        metrics["playback_decode_duration_ms"] += (perf_counter() - started) * 1000
                    started = perf_counter()
                    original = images_to_close.enter_context(frame.to_image())
                    image = images_to_close.enter_context(
                        apply_display_rotation(original, display_rotation_ccw(frame, video))
                    )
                    metrics["playback_conversion_duration_ms"] += (perf_counter() - started) * 1000
                    timestamp = frame_timestamp_ms(
                        frame.time,
                        index=index,
                        rate=float(rate),
                        previous_ms=timestamps[-1] if timestamps else None,
                    )
                    timestamps.append(timestamp)
                    batch.append((image, timestamp))
                    index += 1
                if not batch:
                    break
                started = perf_counter()
                images = [image for image, _ in batch]
                regions = (
                    detect_batch(images)
                    if callable(detect_batch)
                    else [detector.detect(image) for image in images]
                )
                metrics["playback_detection_duration_ms"] += (perf_counter() - started) * 1000
                if len(regions) != len(batch):
                    raise ValueError("Privacy inference returned incomplete playback batch")
                for (image, timestamp), frame_regions in zip(batch, regions, strict=True):
                    started = perf_counter()
                    with apply_blur(image, frame_regions) as redacted:
                        if not size_configured:
                            stream.width, stream.height = _preview_size(
                                *redacted.size, settings.preview_max_edge
                            )
                            size_configured = True
                        with redacted.resize((stream.width, stream.height)) as resized:
                            encoded = av.VideoFrame.from_image(resized)
                    metrics["playback_blur_resize_duration_ms"] += (perf_counter() - started) * 1000
                    encoded.pts = timestamp
                    encoded.time_base = _TIME_BASE
                    started = perf_counter()
                    output.mux(stream.encode(encoded))
                    metrics["playback_encode_duration_ms"] += (perf_counter() - started) * 1000
                if on_progress is not None:
                    on_progress(
                        "playback_anonymization",
                        **metrics,
                        playback_frames=index,
                        playback_position_ms=batch[-1][1],
                        privacy_device=getattr(detector, "device", "custom"),
                        privacy_device_reason=getattr(detector, "device_reason", "Custom detector"),
                        privacy_batch_size=getattr(detector, "batch_size", batch_size),
                        privacy_free_vram_mb=getattr(detector, "free_vram_mb", 0),
                        privacy_oom_fallbacks=getattr(detector, "fallbacks", 0),
                    )
        if not timestamps:
            raise ValueError("Source has no frames for anonymized playback")
        started = perf_counter()
        output.mux(stream.encode())
        output.close()  # Include MP4 trailer / faststart relocation in encode time.
        metrics["playback_encode_duration_ms"] += (perf_counter() - started) * 1000

    if on_progress is not None:
        on_progress("playback_verification", playback_frames=len(timestamps))
    started = perf_counter()
    with av.open(str(destination)) as playback:
        for index, (frame, timestamp) in enumerate(
            zip(playback.decode(video=0), timestamps, strict=True)
        ):
            if on_progress is not None:
                on_progress("playback_verification", playback_verified_frames=index + 1)
            if frame.time is None or abs(round(frame.time * 1000) - timestamp) > 1:
                raise ValueError("Anonymized playback timeline could not be verified")

    metrics["playback_verification_duration_ms"] = (perf_counter() - started) * 1000
    if on_progress is not None:
        on_progress("playback_verification", **metrics, playback_verified_frames=len(timestamps))
