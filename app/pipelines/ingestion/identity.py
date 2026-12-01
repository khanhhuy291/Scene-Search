"""Canonical identity of models, preprocessing and representation settings."""

import hashlib
import json

from core.config import Settings
from core.ingestion import SEQUENCE_METADATA_PROMPT_VERSION
from core.privacy import PLAYBACK_VERSION, THUMBNAIL_VERSION
from pipelines.ingestion.metadata_extractor import VLM_METADATA_PROMPT


def ingestion_snapshot(settings: Settings, *, models: dict[str, dict]) -> dict:
    video_fields = {
        "sample_fps",
        "sampling_max_gap_sec",
        "semantic_context_window_s",
        "segment_gap_tolerance_s",
        "semantic_min_window_coverage",
        "semantic_smoothing_window_s",
        "semantic_threshold_floor",
        "semantic_mad_multiplier",
        "semantic_min_scene_duration_s",
        "semantic_merge_distance",
        "semantic_strong_boundary_distance",
        "retrieval_chunk_duration_s",
        "retrieval_chunk_stride_s",
        "keyframe_min_frames",
        "keyframe_max_frames",
        "keyframe_novelty_distance",
        "keyframe_quality_weight",
        "vlm_min_frames",
        "vlm_max_frames",
        "vlm_novelty_distance",
        "vlm_timeout_s",
        "vlm_max_tokens",
        "vlm_attempts_per_request",
        "preview_crf",
        "preview_max_edge",
    }
    return {
        "representation": "semantic-chunks-v2",
        "models": models,
        "video": settings.video.model_dump(mode="json", include=video_fields),
        "segmentation": {"threshold": "adaptive-mad", "merge": "semantic"},
        "pooling": {"siglip": "all_sampled_mean_l2", "qwen": "selected_mean_l2"},
        "privacy": {
            "weights_sha256": settings.ml.privacy_yolo_weights_sha256,
            "confidence": settings.ml.privacy_yolo_confidence,
            "image_size": settings.ml.privacy_yolo_image_size,
        },
        "vlm": {
            "enabled": bool(settings.llm.api_key and settings.llm.api_key.get_secret_value()),
            "model": settings.llm.model,
            "provider": str(settings.llm.base_url),
        },
        "prompt_version": SEQUENCE_METADATA_PROMPT_VERSION,
        "prompt_sha256": hashlib.sha256(VLM_METADATA_PROMPT.encode()).hexdigest(),
        "media": {
            "playback_version": PLAYBACK_VERSION,
            "thumbnail_version": THUMBNAIL_VERSION,
            "thumbnail_max_edge": settings.dataset.thumbnail_max_edge,
            "thumbnail_quality": settings.dataset.thumbnail_quality,
        },
    }


def ingestion_fingerprint(settings: Settings, *, models: dict[str, dict]) -> str:
    """Identify the representation contract; source deduplication uses videos.checksum."""
    return snapshot_fingerprint(ingestion_snapshot(settings, models=models))


def snapshot_fingerprint(snapshot: dict) -> str:
    return hashlib.sha256(
        json.dumps(snapshot, sort_keys=True, separators=(",", ":"), allow_nan=False).encode()
    ).hexdigest()
