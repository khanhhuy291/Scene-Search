"""Qdrant client lifecycle and scene-collection initialization."""

from __future__ import annotations

from typing import Any

from qdrant_client import AsyncQdrantClient

from core.config import get_settings

_client: AsyncQdrantClient | None = None


def get_qdrant_client() -> AsyncQdrantClient:
    """Create and return the process-wide asynchronous Qdrant client."""

    global _client
    if _client is None:
        settings = get_settings().qdrant
        api_key = settings.api_key.get_secret_value() if settings.api_key else None
        common: dict[str, Any] = {
            "api_key": api_key,
            "timeout": settings.timeout,
            "prefer_grpc": settings.prefer_grpc,
            "check_compatibility": False,
        }
        if settings.url:
            _client = AsyncQdrantClient(url=settings.url, **common)
        else:
            _client = AsyncQdrantClient(
                host=settings.host,
                port=settings.port,
                grpc_port=settings.grpc_port,
                https=settings.https,
                **common,
            )
    return _client


async def close_qdrant() -> None:
    """Close the shared Qdrant client."""

    global _client
    client, _client = _client, None
    if client is not None:
        await client.close()


__all__ = ["get_qdrant_client", "close_qdrant"]
