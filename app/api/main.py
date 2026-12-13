"""SceneSearch FastAPI application entry point."""

from __future__ import annotations

import asyncio
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from loguru import logger
from sqlalchemy import text

from api.v1 import api_router
from core.config import get_settings
from core.logging import configure_logging
from infrastructure.minio import get_derived_storage, get_minio_storage, get_raw_storage
from infrastructure.postgres import close_postgres, get_engine
from infrastructure.qdrant import close_qdrant
from infrastructure.redis import check_redis_connection, close_redis


async def _check_postgres() -> None:
    engine = get_engine()
    async with engine.begin() as connection:
        await connection.execute(text("SELECT 1"))
        from pathlib import Path

        from alembic.config import Config
        from alembic.script import ScriptDirectory

        config = Config(str(Path(__file__).resolve().parents[1] / "alembic.ini"))
        config.set_main_option(
            "script_location", str(Path(__file__).resolve().parents[1] / "db/migrations")
        )
        head = ScriptDirectory.from_config(config).get_current_head()
        revision = await connection.scalar(text("SELECT version_num FROM alembic_version"))
        if revision != head:
            raise RuntimeError("Database migration required before startup")


async def _check_minio() -> None:
    # All three buckets, not just the default one. The raw/derived split is the
    # privacy mechanism (ADR-0003), so ingestion must never reach a state where
    # it has an original to store and nowhere separate to put it.
    stores = (get_minio_storage(), get_raw_storage(), get_derived_storage())

    def ensure_all_buckets() -> None:
        for storage in stores:
            storage.ensure_bucket()

    # The MinIO SDK is synchronous. Keep all three quick startup checks in one
    # worker-thread handoff instead of consuming a separate pool job per bucket.
    await asyncio.to_thread(ensure_all_buckets)


async def _initialize_infrastructure() -> None:
    try:
        await _check_postgres()
    except Exception as exc:
        logger.warning("Postgres check skipped/failed: {}", exc)
    try:
        await check_redis_connection()
    except Exception as exc:
        logger.warning("Redis check skipped/failed: {}", exc)
    try:
        from pipelines.ingestion.vector_index import SceneVectorIndexer

        await SceneVectorIndexer().initialize()
    except Exception as exc:
        logger.warning("Qdrant check skipped/failed: {}", exc)
    try:
        await _check_minio()
    except Exception as exc:
        logger.warning("Storage bucket check skipped/failed: {}", exc)


async def _warm_search() -> None:
    """Check query-model metadata before the first search.

    Runs in the background and does not submit inference requests.
    """

    try:
        settings = get_settings()
        from ml.encoder import get_qwen_encoder, get_siglip_encoder
        from search.engine import MODE_VECTORS

        towers = {
            "siglip" if name == "siglip" else "qwen" for name in MODE_VECTORS[settings.search.mode]
        }
        for tower in sorted(towers):
            encoder = get_siglip_encoder() if tower == "siglip" else get_qwen_encoder()
            try:
                await asyncio.to_thread(lambda: encoder.identity)
            except Exception as exc:
                logger.warning("{} model metadata unavailable: {}", tower, exc)

        logger.info("Search model metadata checked")
    except asyncio.CancelledError:
        raise
    except Exception:
        logger.exception("Search model metadata check failed")


@asynccontextmanager
async def lifespan(_: FastAPI) -> AsyncIterator[None]:
    settings = get_settings()
    configure_logging(settings.app.log_level, json_logs=settings.app.env != "development")
    logger.info(
        "Starting {name} in {environment} mode",
        name=settings.app.name,
        environment=settings.app.env,
    )

    warmup: asyncio.Task[None] | None = None
    from services.download_artifacts import cleanup_downloads

    download_cleanup = asyncio.create_task(cleanup_downloads())
    try:
        try:
            await _initialize_infrastructure()
            logger.info("Infrastructure readiness checks complete")
        except Exception as exc:
            logger.warning("Infrastructure readiness checks encountered warnings: {}", exc)

        warmup = asyncio.create_task(_warm_search())

        yield
    finally:
        download_cleanup.cancel()
        await asyncio.gather(download_cleanup, return_exceptions=True)
        if warmup is not None and not warmup.done():
            warmup.cancel()
        results = await asyncio.gather(
            close_qdrant(),
            close_redis(),
            close_postgres(),
            return_exceptions=True,
        )
        for result in results:
            if isinstance(result, BaseException):
                logger.error("Infrastructure shutdown failed: {error}", error=result)
        logger.info("Application shutdown complete")


settings = get_settings()
app = FastAPI(
    title=settings.app.name,
    description="Multimodal scene indexing and semantic search API",
    version="0.1.0",
    lifespan=lifespan,
)
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.app.cors_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)
app.include_router(api_router, prefix="/api/v1")


@app.get("/health", tags=["system"])
async def health() -> dict[str, str]:
    return {"status": "ok", "environment": settings.app.env}


__all__ = ["app", "lifespan"]
