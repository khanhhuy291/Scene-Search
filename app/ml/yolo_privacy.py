"""YOLO face and plate detection for derivative images."""

from __future__ import annotations

import logging
import math
from functools import lru_cache
from pathlib import Path
from typing import TYPE_CHECKING

from ml.anonymize import BlurRegion

if TYPE_CHECKING:
    from PIL.Image import Image

_REASONS = {"face": "face", "license_plate": "plate"}
_REGION_PADDING = 0.20
logger = logging.getLogger(__name__)


class YOLOPrivacyDetector:
    def __init__(
        self,
        weights: Path,
        *,
        confidence: float,
        image_size: int,
        device: str = "auto",
        batch_size: int = 2,
        min_free_vram_mb: int = 1536,
    ) -> None:
        if not weights.is_file():
            raise ValueError("ML_PRIVACY_YOLO_WEIGHTS must point to a local checkpoint")

        from ultralytics import YOLO

        self._model = YOLO(str(weights), task="detect")
        self._labels = {
            index: name.strip().lower().replace("-", "_").replace(" ", "_")
            for index, name in self._model.names.items()
        }
        if not _REASONS.keys() <= set(self._labels.values()):
            raise ValueError("Privacy checkpoint must detect face and license_plate")
        self._confidence = confidence
        self._image_size = image_size
        self.device = "cpu"
        self.free_vram_mb = 0
        self.fallbacks = 0
        self._runtime_reported = False
        self.device_reason = "CPU requested"
        if device != "cpu":
            import torch

            self.device_reason = "CUDA unavailable"
            try:
                if torch.cuda.is_available():
                    self.free_vram_mb = torch.cuda.mem_get_info()[0] // (1024 * 1024)
                    self.device_reason = "Insufficient free VRAM"
                    if self.free_vram_mb >= min_free_vram_mb:
                        self.device = "cuda:0"
                        self.device_reason = "CUDA available with sufficient free VRAM"
            except RuntimeError:
                self.device_reason = "CUDA initialization failed"
                logger.warning("Privacy CUDA initialization failed; using CPU", exc_info=True)
            if device == "cuda" and self.device == "cpu":
                raise ValueError("Privacy CUDA unavailable or insufficient free VRAM")
        self.batch_size = batch_size if self.device.startswith("cuda") else 1
        logger.info(
            "Privacy detector requested=%s device=%s batch=%s free_vram_mb=%s reason=%s",
            device,
            self.device,
            self.batch_size,
            self.free_vram_mb,
            self.device_reason,
        )

    def detect(self, image: Image) -> list[BlurRegion]:
        return self.detect_batch([image])[0]

    def detect_batch(self, images: list[Image]) -> list[list[BlurRegion]]:
        """Preserve order and fail closed on incomplete/invalid model output."""
        if not images:
            return []
        try:
            results = self._model.predict(
                images,
                conf=self._confidence,
                imgsz=self._image_size,
                verbose=False,
                device=self.device,
            )
        except RuntimeError as exc:
            if not self.device.startswith("cuda") or "out of memory" not in str(exc).lower():
                raise
            import torch

            self.fallbacks += 1
            if len(images) > 1:
                self.batch_size = 1
                torch.cuda.empty_cache()
                logger.warning("Privacy CUDA OOM; retrying every image with batch=1")
                return [self.detect_batch([image])[0] for image in images]
            self._model.to("cpu")
            self.device = "cpu"
            self.device_reason = "CUDA out of memory at batch=1"
            self._runtime_reported = False
            self.batch_size = 1
            torch.cuda.empty_cache()
            logger.warning("Privacy CUDA OOM at batch=1; retrying on CPU")
            return self.detect_batch(images)
        if len(results) != len(images):
            raise ValueError("Privacy inference returned incomplete batch")
        if not self._runtime_reported:
            predictor = getattr(self._model, "predictor", None)
            logger.info(
                "Privacy inference device=%s fp16=%s",
                getattr(predictor, "device", self.device),
                getattr(getattr(predictor, "model", None), "fp16", None),
            )
            self._runtime_reported = True
        return [self._regions(result, image) for result, image in zip(results, images, strict=True)]

    def _regions(self, result, image: Image) -> list[BlurRegion]:
        if result.boxes is None:
            raise ValueError("Privacy inference did not return detection boxes")

        regions = []
        for box, class_id in zip(
            result.boxes.xyxy.tolist(), result.boxes.cls.tolist(), strict=True
        ):
            reason = _REASONS.get(self._labels[int(class_id)])
            if reason is None:
                continue
            x1, y1, x2, y2 = box
            if not all(math.isfinite(value) for value in box) or x2 <= x1 or y2 <= y1:
                raise ValueError("Privacy inference returned an invalid bounding box")
            dx = (x2 - x1) * _REGION_PADDING / 2
            dy = (y2 - y1) * _REGION_PADDING / 2
            region = BlurRegion(x1 - dx, y1 - dy, x2 + dx, y2 + dy, reason)
            region = region.clamped(*image.size)
            if region.width <= 0 or region.height <= 0:
                raise ValueError("Privacy bounding box falls outside the image")
            regions.append(
                BlurRegion(
                    math.floor(region.x1),
                    math.floor(region.y1),
                    math.ceil(region.x2),
                    math.ceil(region.y2),
                    reason,
                )
            )
        return regions


@lru_cache(maxsize=1)
def get_yolo_privacy_detector(
    weights: Path,
    confidence: float,
    image_size: int,
    device: str = "auto",
    batch_size: int = 2,
    min_free_vram_mb: int = 1536,
) -> YOLOPrivacyDetector:
    return YOLOPrivacyDetector(
        weights,
        confidence=confidence,
        image_size=image_size,
        device=device,
        batch_size=batch_size,
        min_free_vram_mb=min_free_vram_mb,
    )
