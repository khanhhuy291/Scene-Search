"""Deterministic synthetic current-schema points for infrastructure tests, not relevance evaluation."""

from __future__ import annotations

import hashlib
import math
import uuid
from collections.abc import Iterator, Sequence
from dataclasses import dataclass

from qdrant_client import models

from ml.model_identity import (
    QWEN_DIMENSION,
    QWEN_VERSION,
    SIGLIP_DIMENSION,
    SIGLIP_MODEL,
    SIGLIP_PRETRAINED,
)
from pipelines.ingestion.vector_index import RepresentationPoints, SceneVectorIndexer

SEED_NAMESPACE = uuid.UUID("2f8a1c3d-5b6e-4a7f-9c0d-8e1f2a3b4c5d")


def _rng_stream(*parts: object) -> Iterator[int]:
    """Endless deterministic byte stream keyed on the given parts.

    Re-hashing a counter rather than using ``random`` keeps this independent of
    global interpreter state, so seeding inside a test cannot be perturbed by
    anything else that happens to call ``random.seed``.
    """

    material = "|".join(str(p) for p in parts).encode("utf-8")
    counter = 0
    while True:
        digest = hashlib.sha256(material + counter.to_bytes(8, "big")).digest()
        yield from digest
        counter += 1


def _pick(stream: Iterator[int], options: Sequence[str]) -> str:
    return options[next(stream) % len(options)]


def deterministic_vector(*parts: object, dimension: int | None = None) -> list[float]:
    """A unit vector derived from the given parts.

    L2-normalised because the collection uses cosine distance and every real
    vector arrives normalised; an unnormalised seed vector would behave
    differently under quantisation and quietly invalidate any latency comparison.
    """

    size = dimension or SIGLIP_DIMENSION
    stream = _rng_stream("vector", *parts)
    # Map bytes to [-1, 1] so vectors spread over the sphere rather than
    # clustering in the positive orthant, which would make every pair similar.
    values = [(next(stream) / 127.5) - 1.0 for _ in range(size)]
    norm = math.sqrt(sum(v * v for v in values))
    if norm == 0.0:  # pragma: no cover - unreachable for sha256 output
        values[0], norm = 1.0, 1.0
    return [v / norm for v in values]


@dataclass(frozen=True)
class SeededVideo:
    video_id: str
    frame_ids: tuple[str, ...]
    segment_ids: tuple[str, ...]


def build_seed_points(*, videos=5, segments_per_video=4, frames_per_segment=5, dataset="seed"):
    if min(videos, segments_per_video, frames_per_segment) < 1:
        raise ValueError("videos, segments_per_video and frames_per_segment must all be >= 1")
    batches, seeded = [], []
    fingerprint = hashlib.sha256(b"synthetic-current-schema-v1").hexdigest()
    siglip_version = f"{SIGLIP_MODEL}/{SIGLIP_PRETRAINED}"
    for index in range(videos):
        video_id = str(uuid.uuid5(SEED_NAMESPACE, f"video:{index}"))
        run_id = str(uuid.uuid5(SEED_NAMESPACE, f"run:{index}"))
        semantic_id = str(uuid.uuid5(SEED_NAMESPACE, f"semantic:{index}"))
        playback = f"videos/{video_id}/playback-yolo-v1/{run_id}.mp4"
        chunks, frames = [], []
        for segment in range(segments_per_video):
            chunk_id = str(uuid.uuid5(SEED_NAMESPACE, f"chunk:{index}:{segment}"))
            ids = [
                str(uuid.uuid5(SEED_NAMESPACE, f"frame:{index}:{segment}:{i}"))
                for i in range(frames_per_segment)
            ]
            start = segment * frames_per_segment * 1000
            common = {
                "video_id": video_id,
                "dataset": dataset,
                "semantic_scene_id": semantic_id,
                "ingestion_run_id": run_id,
                "ingestion_fingerprint": fingerprint,
                "privacy_status": "verified",
                "video_key": playback,
                "playback_anonymized": True,
            }
            thumbnail = f"videos/{video_id}/keyframes/{ids[0]}/thumbnail-yolo-v1/{run_id}.jpg"
            chunks.append(
                models.PointStruct(
                    id=chunk_id,
                    vector={
                        "siglip": deterministic_vector(
                            chunk_id, "siglip", dimension=SIGLIP_DIMENSION
                        ),
                        "qwen": deterministic_vector(chunk_id, "qwen", dimension=QWEN_DIMENSION),
                    },
                    payload={
                        **common,
                        "chunk_id": chunk_id,
                        "scene_id": chunk_id,
                        "granularity": "segment",
                        "start_ms": start,
                        "end_ms": start + frames_per_segment * 1000,
                        "ts_start_s": start / 1000,
                        "ts_end_s": start / 1000 + frames_per_segment,
                        "keyframe_ids": ids,
                        "thumbnail_key": thumbnail,
                        "caption_embedding_status": "not_available",
                        "siglip_embedding_version": siglip_version,
                        "qwen_embedding_version": QWEN_VERSION,
                        "representative_frame_index": segment * frames_per_segment,
                        "representative_timestamp_ms": start,
                    },
                )
            )
            for offset, frame_id in enumerate(ids):
                timestamp = start + offset * 1000
                key = f"videos/{video_id}/keyframes/{frame_id}/thumbnail-yolo-v1/{run_id}.jpg"
                frames.append(
                    models.PointStruct(
                        id=frame_id,
                        vector={
                            "siglip": deterministic_vector(frame_id, dimension=SIGLIP_DIMENSION)
                        },
                        payload={
                            **common,
                            "keyframe_id": frame_id,
                            "granularity": "frame",
                            "frame_id": segment * frames_per_segment + offset,
                            "timestamp_ms": timestamp,
                            "ts_start_s": timestamp / 1000,
                            "ts_end_s": timestamp / 1000,
                            "chunk_ids": [chunk_id],
                            "thumbnail_key": key,
                            "model_version": siglip_version,
                        },
                    )
                )
        batches.append(
            RepresentationPoints(
                tuple(chunks),
                tuple(frames),
                run_id,
                fingerprint,
                {"siglip": SIGLIP_DIMENSION, "qwen": QWEN_DIMENSION, "caption": QWEN_DIMENSION},
            )
        )
        seeded.append(
            SeededVideo(
                video_id, tuple(str(p.id) for p in frames), tuple(str(p.id) for p in chunks)
            )
        )
    return batches, seeded


async def seed_qdrant(
    *, videos=5, segments_per_video=4, frames_per_segment=5, dataset="seed", client=None
):
    batches, seeded = build_seed_points(
        videos=videos,
        segments_per_video=segments_per_video,
        frames_per_segment=frames_per_segment,
        dataset=dataset,
    )
    indexer = SceneVectorIndexer(client=client)
    written = 0
    for video, batch in zip(seeded, batches, strict=True):
        written += await indexer.reindex_video(video.video_id, batch)
    return written, seeded
