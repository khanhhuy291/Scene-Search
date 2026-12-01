"""Fixed model contract shared by inference, indexing and runtime metadata."""

SIGLIP_MODEL = "ViT-B-16-SigLIP"
SIGLIP_PRETRAINED = "webli"
SIGLIP_DIMENSION = 768
QWEN_DIMENSION = 2048
QWEN_VERSION = "qwen3-vl-embedding-2b-v1"


def remote_model_identity(settings, tower: str) -> dict:
    """Read loaded model metadata without issuing an inference request."""
    import httpx

    headers = {}
    if settings.qwen_embedding_api_key:
        headers["Authorization"] = f"Bearer {settings.qwen_embedding_api_key.get_secret_value()}"
    from pipelines.common.errors import RetryablePipelineError

    try:
        response = httpx.get(
            settings.qwen_embedding_url.rstrip("/") + "/model/status",
            headers=headers,
            timeout=settings.qwen_embedding_timeout,
        )
        response.raise_for_status()
    except httpx.TransportError as exc:
        raise RetryablePipelineError("Model metadata is unavailable", stage="preflight") from exc
    except httpx.HTTPStatusError as exc:
        if exc.response.status_code == 429 or exc.response.status_code >= 500:
            raise RetryablePipelineError(
                "Model metadata is unavailable", stage="preflight"
            ) from exc
        raise
    status = response.json()
    if status.get("state") not in {"ready", "busy"}:
        raise RetryablePipelineError(
            "Embedding models must be ready before ingestion", stage="preflight"
        )
    identity = status["models"][tower]
    expected = SIGLIP_DIMENSION if tower == "siglip" else QWEN_DIMENSION
    if identity["dimension"] != expected:
        raise ValueError(f"Unexpected {tower} model dimension")
    if tower == "siglip" and identity["model"] != SIGLIP_MODEL:
        raise ValueError("Unexpected SigLIP model")
    if tower == "siglip" and identity.get("pretrained") != SIGLIP_PRETRAINED:
        raise ValueError("Unexpected SigLIP weights")
    return identity
