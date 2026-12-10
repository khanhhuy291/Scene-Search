"""Internal SigLIP and Qwen embedding service on the configured device."""

from __future__ import annotations

import asyncio
import base64
import binascii
import gc
import io
import threading
import time
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from typing import Literal

from fastapi import FastAPI, Header, HTTPException, status
from loguru import logger
from PIL import Image, UnidentifiedImageError
from pydantic import BaseModel, Field, model_validator

from core.config import get_settings
from core.logging import configure_logging
from ml.qwen_encoder import get_qwen_embedding_client

MAX_IMAGE_BYTES = 10 * 1024 * 1024
MAX_BATCH_SIZE = 128
_inference_lock = threading.Lock()
_state_lock = threading.Lock()
_state = "unloaded"
_last_error: str | None = None
_active_requests = 0


class ModelNotReadyError(RuntimeError):
    """Raised when inference is requested before the model is loaded."""


class ModelBusyError(RuntimeError):
    """Raised when unloading would interrupt an active operation."""


class EmbeddingRequest(BaseModel):
    model: Literal["qwen", "siglip"] = "qwen"
    mode: Literal["text", "image"]
    texts: list[str] = Field(default_factory=list, max_length=MAX_BATCH_SIZE)
    images: list[str] = Field(default_factory=list, max_length=MAX_BATCH_SIZE)

    @model_validator(mode="after")
    def validate_inputs(self) -> EmbeddingRequest:
        if self.mode == "text" and (not self.texts or self.images):
            raise ValueError("text mode requires texts and does not accept images")
        if self.mode == "image" and (not self.images or self.texts):
            raise ValueError("image mode requires images and does not accept texts")
        if any(not text.strip() for text in self.texts):
            raise ValueError("texts must not contain empty values")
        return self


class EmbeddingResponse(BaseModel):
    embeddings: list[list[float]]
    model: str
    dimension: int


class ModelStatusResponse(BaseModel):
    state: Literal["unloaded", "loading", "ready", "busy", "unloading", "error"]
    model: str
    dimension: int
    error: str | None = None
    models: dict[str, dict] | None = None
    gpu_memory_allocated_mb: float | None = None
    gpu_memory_reserved_mb: float | None = None


def _authorize(authorization: str | None, x_api_key: str | None) -> None:
    configured = get_settings().ml.qwen_embedding_api_key
    if configured is None:
        return
    expected = configured.get_secret_value()
    bearer = authorization.removeprefix("Bearer ") if authorization else None
    if bearer != expected and x_api_key != expected:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid API key")


def _decode_images(values: list[str]) -> list[Image.Image]:
    decoded: list[Image.Image] = []
    try:
        for value in values:
            raw = base64.b64decode(value, validate=True)
            if len(raw) > MAX_IMAGE_BYTES:
                raise HTTPException(status_code=413, detail="An image exceeds the 10 MB limit")
            with Image.open(io.BytesIO(raw)) as image:
                image.load()
                decoded.append(image.convert("RGB"))
        return decoded
    except (binascii.Error, UnidentifiedImageError, OSError, ValueError) as exc:
        for image in decoded:
            image.close()
        raise HTTPException(status_code=422, detail="Invalid base64 image") from exc


def _set_state(value: str, error: str | None = None) -> None:
    global _state, _last_error
    with _state_lock:
        _state = value
        _last_error = error


def _begin_inference(timeout: float = 60.0) -> None:
    global _state, _active_requests
    deadline = time.monotonic() + timeout
    while True:
        with _state_lock:
            if _state in {"ready", "busy"}:
                _active_requests += 1
                _state = "busy"
                return
            if _state != "loading":
                raise ModelNotReadyError(f"Qwen embedding model is {_state}; load it first")
        if time.monotonic() >= deadline:
            raise ModelNotReadyError("Qwen embedding model loading timed out; try again shortly")
        time.sleep(0.5)


def _end_inference() -> None:
    global _state, _active_requests
    with _state_lock:
        _active_requests = max(0, _active_requests - 1)
        if _active_requests == 0 and _state == "busy":
            _state = "ready"


def _fatal_cuda_error(exc: Exception) -> bool:
    message = str(exc).lower()
    return any(
        marker in message
        for marker in (
            "unspecified launch failure",
            "illegal memory access",
            "device-side assert",
            "cuda_error_launch_failed",
            "cuda error: device is lost",
        )
    )


def _model_status() -> ModelStatusResponse:
    with _state_lock:
        state, error = _state, _last_error
    allocated = reserved = None
    # Merely asking for status while unloaded must not initialize a CUDA
    # context, otherwise the admin page itself would retain GPU memory.
    if state in {"loading", "ready", "busy", "unloading"}:
        try:
            import torch

            if torch.cuda.is_available():
                allocated = round(torch.cuda.memory_allocated() / 1024**2, 1)
                reserved = round(torch.cuda.memory_reserved() / 1024**2, 1)
        except ImportError:
            pass
    settings = get_settings().ml
    models = None
    if state in {"ready", "busy"}:
        from ml.encoder import get_siglip_encoder

        models = {
            "qwen": get_qwen_embedding_client().identity,
            "siglip": get_siglip_encoder().identity,
        }
    return ModelStatusResponse(
        state=state,
        model=settings.qwen_model_name,
        dimension=2048,
        error=error,
        models=models,
        gpu_memory_allocated_mb=allocated,
        gpu_memory_reserved_mb=reserved,
    )


def _load_model() -> ModelStatusResponse:
    with _state_lock:
        current, error = _state, _last_error
    if (
        current == "error"
        and error
        and ("CUDA context failed" in error or _fatal_cuda_error(RuntimeError(error)))
    ):
        raise ModelNotReadyError("CUDA context failed; restart the embedding-api container")
    if current in {"ready", "busy"}:
        return _model_status()
    if current in {"loading", "unloading"}:
        raise ModelBusyError(f"Model is currently {current}")

    _set_state("loading")
    try:
        if get_settings().ml.device == "cuda":
            import torch

            if not torch.cuda.is_available():
                raise RuntimeError(
                    "CUDA was requested but cannot initialize. Recover the host NVIDIA driver "
                    "and restart embedding-api; CPU fallback is disabled for this GPU service."
                )
        with _inference_lock:
            get_qwen_embedding_client().load()
            from ml.encoder import get_siglip_encoder

            get_siglip_encoder().load()
        _set_state("ready")
    except Exception as exc:
        _set_state("error", str(exc))
        raise
    return _model_status()


def _unload_model() -> ModelStatusResponse:
    with _state_lock:
        current, active = _state, _active_requests
    if current == "unloaded":
        return _model_status()
    if active or current in {"loading", "busy", "unloading"}:
        raise ModelBusyError(f"Model is currently {current}")

    _set_state("unloading")
    try:
        with _inference_lock:
            get_qwen_embedding_client().unload()
            from ml.encoder import get_siglip_encoder

            get_siglip_encoder().unload()
            gc.collect()
            try:
                import torch

                if torch.cuda.is_available():
                    torch.cuda.empty_cache()
                    torch.cuda.ipc_collect()
            except ImportError:
                pass
        _set_state("unloaded")
    except Exception as exc:
        _set_state("error", str(exc))
        raise
    return _model_status()


def _encode(request: EmbeddingRequest) -> list[list[float]]:
    started = time.perf_counter()
    images = _decode_images(request.images)
    decoded_at = time.perf_counter()
    begun = False
    locked_at = None
    try:
        _begin_inference()
        begun = True
        # Serializing inference prevents concurrent API and worker requests from
        # doubling peak activations on smaller GPUs.
        with _inference_lock:
            locked_at = time.perf_counter()
            if request.model == "siglip":
                from ml.encoder import get_siglip_encoder

                siglip = get_siglip_encoder()
                if request.mode == "text":
                    return siglip.encode_texts(request.texts)
                return siglip.encode_images(images)

            client = get_qwen_embedding_client()
            if request.mode == "text":
                return client.encode_texts(request.texts)
            return client.encode_images(images)
    except Exception as exc:
        if _fatal_cuda_error(exc):
            _set_state(
                "error", "CUDA context failed; restart the embedding-api container: " + str(exc)
            )
        raise
    finally:
        encoded_at = time.perf_counter()
        for image in images:
            image.close()
        if begun:
            _end_inference()
        logger.bind(model=request.model, mode=request.mode).debug(
            "Embedding request: count={count} decode_ms={decode:.2f} "
            "wait_ms={wait:.2f} encode_ms={encode:.2f}",
            count=len(request.images or request.texts),
            decode=(decoded_at - started) * 1000,
            wait=((locked_at or encoded_at) - decoded_at) * 1000,
            encode=(encoded_at - locked_at) * 1000 if locked_at is not None else 0,
        )


@asynccontextmanager
async def lifespan(_: FastAPI) -> AsyncIterator[None]:
    settings = get_settings().app
    configure_logging(settings.log_level, json_logs=settings.env != "development")
    logger.info("Qwen & SigLIP embedding service ready; auto-loading model in background...")
    asyncio.create_task(asyncio.to_thread(_load_model))
    yield
    try:
        await asyncio.to_thread(_unload_model)
    except ModelBusyError:
        # Uvicorn normally drains requests before lifespan shutdown. If it is
        # force-stopped mid-inference, process exit releases CUDA memory anyway.
        logger.warning("Embedding service stopped while the model was busy")


app = FastAPI(title="Qwen & SigLIP Embedding Service", lifespan=lifespan)


@app.get("/health")
async def health() -> dict[str, str]:
    with _state_lock:
        if _state == "error":
            raise HTTPException(status_code=503, detail=_last_error or "Embedding model failed")
    return {"status": "ok"}


@app.get("/model/status", response_model=ModelStatusResponse)
async def model_status(
    authorization: str | None = Header(default=None),
    x_api_key: str | None = Header(default=None),
) -> ModelStatusResponse:
    _authorize(authorization, x_api_key)
    return await asyncio.to_thread(_model_status)


@app.post("/model/load", response_model=ModelStatusResponse)
async def load_model(
    authorization: str | None = Header(default=None),
    x_api_key: str | None = Header(default=None),
) -> ModelStatusResponse:
    _authorize(authorization, x_api_key)
    try:
        return await asyncio.to_thread(_load_model)
    except ModelBusyError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except Exception as exc:
        logger.exception("Unable to load Qwen embedding model")
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@app.post("/model/unload", response_model=ModelStatusResponse)
async def unload_model(
    authorization: str | None = Header(default=None),
    x_api_key: str | None = Header(default=None),
) -> ModelStatusResponse:
    _authorize(authorization, x_api_key)
    try:
        return await asyncio.to_thread(_unload_model)
    except ModelBusyError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except Exception as exc:
        logger.exception("Unable to unload Qwen embedding model")
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@app.post("/embeddings", response_model=EmbeddingResponse)
async def embeddings(
    request: EmbeddingRequest,
    authorization: str | None = Header(default=None),
    x_api_key: str | None = Header(default=None),
) -> EmbeddingResponse:
    _authorize(authorization, x_api_key)
    try:
        vectors = await asyncio.to_thread(_encode, request)
    except ModelNotReadyError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        logger.exception("Embedding inference failed")
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    dimension = len(vectors[0]) if vectors else (768 if request.model == "siglip" else 2048)
    model_name = (
        "ViT-B-16-SigLIP" if request.model == "siglip" else get_settings().ml.qwen_model_name
    )
    return EmbeddingResponse(
        embeddings=vectors,
        model=model_name,
        dimension=dimension,
    )
