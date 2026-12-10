"""Lazy SigLIP and Qwen encoders for ingestion and search."""

from __future__ import annotations

import threading
import time
from collections.abc import Sequence
from typing import TYPE_CHECKING, Any, Protocol

from loguru import logger

from core.config import MLSettings, get_settings
from ml.device import resolve_device, resolve_dtype
from ml.model_identity import (
    SIGLIP_DIMENSION,
    SIGLIP_MODEL,
    SIGLIP_PRETRAINED,
    embedding_http_client,
    remote_model_identity,
)
from ml.qwen_encoder import get_qwen_embedding_client
from ml.vectors import normalize_vectors

if TYPE_CHECKING:  # pragma: no cover - typing only
    from PIL.Image import Image

Vector = list[float]


class EncoderError(RuntimeError):
    """Raised when the encoder cannot be loaded or run."""


class Encoder(Protocol):
    """The surface the pipeline depends on.

    Defined as a Protocol so ingestion, segmentation and search can be tested
    with a deterministic stub instead of downloading a model.
    """

    @property
    def dimension(self) -> int: ...

    @property
    def model_version(self) -> str: ...

    @property
    def identity(self) -> dict: ...

    def encode_images(self, images: Sequence[Image]) -> list[Vector]: ...

    def encode_texts(self, texts: Sequence[str]) -> list[Vector]: ...


class SigLIPEncoder:
    """open_clip SigLIP wrapper producing L2-normalized vectors."""

    def __init__(
        self,
        settings: MLSettings | None = None,
    ) -> None:
        self.settings = settings or get_settings().ml
        self.model_name = SIGLIP_MODEL
        self.pretrained = SIGLIP_PRETRAINED
        self._model: Any = None
        self._preprocess: Any = None
        self._tokenizer: Any = None
        self._device: str | None = None
        self._dtype: Any = None
        self._lock = threading.Lock()

    def load(self) -> None:
        """Load weights and the tokenizer. Idempotent and thread-safe."""

        if self._model is not None:
            return
        with self._lock:
            if self._model is not None:
                return
            try:
                import open_clip
                import torch  # noqa: F401
            except ImportError as exc:
                raise EncoderError(
                    "open_clip and torch are required. Install the ML extra: make install-ml"
                ) from exc

            device = resolve_device()
            dtype = resolve_dtype(device)
            logger.info(
                "Loading {name}/{pretrained} on {device}",
                name=self.model_name,
                pretrained=self.pretrained,
                device=device,
            )
            model, _, preprocess = open_clip.create_model_and_transforms(
                self.model_name, pretrained=self.pretrained
            )
            try:
                # Validate optional tokenizer dependencies before accepting ingestion.
                tokenizer = open_clip.get_tokenizer(self.model_name)
            except ImportError as exc:
                raise EncoderError(
                    f"{self.model_name} needs a HuggingFace tokenizer, which "
                    "requires transformers and sentencepiece. Install the ML extra: "
                    "make install-ml"
                ) from exc

            if open_clip.get_model_config(self.model_name)["embed_dim"] != SIGLIP_DIMENSION:
                raise EncoderError("SigLIP checkpoint dimension does not match its fixed contract")
            self._model = model.to(device=device, dtype=dtype).eval()
            self._preprocess = preprocess
            self._tokenizer = tokenizer
            self._device = device
            self._dtype = dtype
            logger.info("SigLIP loaded: device={} dtype={}", device, dtype)

    def unload(self) -> None:
        self._model = self._preprocess = self._tokenizer = None

    @property
    def model_version(self) -> str:
        return f"{self.model_name}/{self.pretrained}"

    @property
    def device(self) -> str:
        if self.settings.qwen_embedding_url and self._model is None:
            return "remote"
        self.load()
        assert self._device is not None
        return self._device

    @property
    def dimension(self) -> int:
        return SIGLIP_DIMENSION

    @property
    def identity(self) -> dict:
        if self.settings.qwen_embedding_url and self._model is None:
            return {
                **remote_model_identity(self.settings, "siglip"),
                "image_transport": "jpeg-quality-90",
            }
        self.load()
        return {
            "model": SIGLIP_MODEL,
            "pretrained": SIGLIP_PRETRAINED,
            "version": self.model_version,
            "dimension": self.dimension,
            "dtype": str(self._dtype).removeprefix("torch."),
            "image_transport": "pil-rgb",
        }

    def _normalize(self, features: Any) -> list[Vector]:
        try:
            return normalize_vectors(features.float().cpu().tolist(), dimension=self.dimension)
        except ValueError as exc:
            raise EncoderError(str(exc)) from exc

    def _encode_remote(
        self,
        *,
        images: Sequence[Image] | None = None,
        texts: Sequence[str] | None = None,
    ) -> list[Vector]:
        import base64
        import io

        import httpx

        url = self.settings.qwen_embedding_url
        if not url:
            raise EncoderError("qwen_embedding_url is not configured")

        headers: dict[str, str] = {}
        if self.settings.qwen_embedding_api_key:
            headers["Authorization"] = (
                f"Bearer {self.settings.qwen_embedding_api_key.get_secret_value()}"
            )

        batch_size = self.settings.siglip_http_batch_size or min(self.settings.batch_size, 32)
        vectors: list[Vector] = []

        try:
            client = embedding_http_client(self.settings.qwen_embedding_timeout)

            def _post_with_retry(payload: dict[str, Any]) -> dict[str, Any]:
                retries = 4
                delay = 1.0
                for attempt in range(retries):
                    try:
                        resp = client.post(
                            f"{url.rstrip('/')}/embeddings", json=payload, headers=headers
                        )
                        if resp.status_code == 503 and attempt < retries - 1:
                            time.sleep(delay)
                            delay = min(delay * 1.5, 4.0)
                            continue
                        resp.raise_for_status()
                        return resp.json()
                    except httpx.ConnectError:
                        if attempt < retries - 1:
                            time.sleep(delay)
                            delay = min(delay * 1.5, 4.0)
                            continue
                        raise

            if texts:
                for start in range(0, len(texts), batch_size):
                    chunk = texts[start : start + batch_size]
                    payload = {
                        "model": "siglip",
                        "mode": "text",
                        "texts": list(chunk),
                    }
                    data = _post_with_retry(payload)
                    vectors.extend(data.get("embeddings", []))
            elif images:
                for start in range(0, len(images), batch_size):
                    chunk = images[start : start + batch_size]
                    encoded_images: list[str] = []
                    for img in chunk:
                        buf = io.BytesIO()
                        img.save(buf, format="JPEG", quality=90)
                        encoded_images.append(base64.b64encode(buf.getvalue()).decode("utf-8"))
                    payload = {
                        "model": "siglip",
                        "mode": "image",
                        "images": encoded_images,
                    }
                    data = _post_with_retry(payload)
                    vectors.extend(data.get("embeddings", []))
            return normalize_vectors(
                vectors, dimension=self.dimension, count=len(texts or images or [])
            )
        except httpx.HTTPStatusError as exc:
            raise EncoderError(
                f"Remote SigLIP embedding HTTP {exc.response.status_code}: {exc.response.text}"
            ) from exc
        except Exception as exc:
            raise EncoderError(f"Remote SigLIP embedding request failed: {exc}") from exc

    def encode_images(self, images: Sequence[Image]) -> list[Vector]:
        """Embed images in configured batches, returning normalized vectors."""

        if not images:
            return []
        if self.settings.qwen_embedding_url and self._model is None:
            return self._encode_remote(images=images)

        self.load()
        import torch

        vectors: list[Vector] = []
        batch_size = self.settings.siglip_inference_batch_size or self.settings.batch_size
        preprocess_ms = inference_ms = 0.0
        batches = 0
        with torch.inference_mode():
            for start in range(0, len(images), batch_size):
                chunk = images[start : start + batch_size]
                started = time.perf_counter()
                tensor = torch.stack([self._preprocess(image) for image in chunk])
                preprocess_ms += (time.perf_counter() - started) * 1000
                started = time.perf_counter()
                tensor = tensor.to(device=self._device, dtype=self._dtype)
                vectors.extend(self._normalize(self._model.encode_image(tensor)))
                inference_ms += (time.perf_counter() - started) * 1000
                batches += 1
        logger.bind(model="siglip", device=self._device, dtype=str(self._dtype)).debug(
            "Image embedding: count={} batch_limit={} batches={} preprocess_ms={:.2f} "
            "inference_transfer_ms={:.2f}",
            len(images),
            batch_size,
            batches,
            preprocess_ms,
            inference_ms,
        )
        return vectors

    def encode_texts(self, texts: Sequence[str]) -> list[Vector]:
        """Embed query strings into the same space as the image tower."""

        if not texts:
            return []
        if self.settings.qwen_embedding_url and self._model is None:
            return self._encode_remote(texts=texts)

        self.load()
        import torch

        with torch.inference_mode():
            batch_size = self.settings.siglip_inference_batch_size or len(texts)
            vectors = []
            for start in range(0, len(texts), batch_size):
                tokens = self._tokenizer(list(texts[start : start + batch_size])).to(self._device)
                vectors.extend(self._normalize(self._model.encode_text(tokens)))
            return vectors


_siglip_encoder: Encoder | None = None
# Serialize construction of the process-wide SigLIP encoder.
_encoder_lock = threading.RLock()


def get_qwen_encoder() -> Encoder:
    return get_qwen_embedding_client()


def get_siglip_encoder() -> Encoder:
    global _siglip_encoder
    if _siglip_encoder is None:
        with _encoder_lock:
            if _siglip_encoder is None:
                _siglip_encoder = SigLIPEncoder()
    return _siglip_encoder


def reset_encoder() -> None:
    """Reset the cached SigLIP encoder for tests."""

    global _siglip_encoder
    _siglip_encoder = None


__all__ = [
    "Encoder",
    "EncoderError",
    "SigLIPEncoder",
    "Vector",
    "get_qwen_encoder",
    "get_siglip_encoder",
    "reset_encoder",
]
