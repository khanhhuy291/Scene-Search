"""Authenticated, publication-backed downloads and dataset exports."""

import asyncio
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from fastapi.responses import FileResponse, StreamingResponse
from minio.error import MinioException
from sqlalchemy.ext.asyncio import AsyncSession

from api.deps import get_db_session, require_download_user
from api.v1.media import _playback_bytes, _playback_range
from core.config import get_settings
from core.privacy import is_anonymized_playback, is_anonymized_thumbnail
from db.models.review import User
from infrastructure.minio import get_derived_storage
from schemas.datasets import DatasetExportRequest, ExportResult, MediaDownloadRequest
from services.datasets import prepare_export, prepare_media, verify_publications
from services.download_artifacts import ArtifactStore

router = APIRouter(prefix="/datasets", tags=["datasets"])
DownloadUser = Annotated[User, Depends(require_download_user)]


class _LeasedDownload(Response):
    def __init__(self, response, lease):
        super().__init__()
        self.response, self.lease = response, lease

    async def __call__(self, scope, receive, send):
        try:
            await self.response(scope, receive, send)
        finally:
            self.lease.release()


async def _prepare(request, operation):
    task = asyncio.create_task(operation)
    try:
        async with asyncio.timeout(get_settings().dataset.export_timeout_s):
            while not task.done():
                if await request.is_disconnected():
                    raise HTTPException(499, "Download preparation cancelled")
                await asyncio.wait({task}, timeout=0.1)
            return task.result()
    except TimeoutError as exc:
        raise HTTPException(504, "Export timed out; reduce the selection and retry") from exc
    finally:
        if not task.done():
            task.cancel()
        await asyncio.gather(task, return_exceptions=True)


@router.get("/export-limits")
async def export_limits(_: DownloadUser):
    settings = get_settings().dataset
    return {
        "max_items": settings.export_max_items,
        "max_bytes": settings.export_max_bytes,
        "encode_duration_s": settings.export_encode_duration_s,
    }


@router.post("/export", response_model=ExportResult)
async def export_dataset(
    payload: DatasetExportRequest,
    request: Request,
    user: DownloadUser,
    db: Annotated[AsyncSession, Depends(get_db_session)],
):
    try:
        identifier = UUID(payload.dataset_id)
    except ValueError:
        identifier = None
    if identifier is not None:
        from api.v1.saved_datasets import dataset_user
        from api.v1.saved_datasets import export_dataset as export_saved
        from schemas.saved_datasets import SavedExportOptions

        if not request.headers.get("authorization", "").lower().startswith("bearer "):
            raise HTTPException(403, "Saved dataset export requires bearer authentication")
        options = SavedExportOptions(
            **payload.model_dump(include={"format", "include_keyframes", "video_mode"})
        )
        return await export_saved(
            identifier, options, request, await dataset_user(request, user, db)
        )
    return await _prepare(request, prepare_export(payload, str(user.id)))


@router.post("/download", response_model=ExportResult)
async def prepare_download(payload: MediaDownloadRequest, request: Request, user: DownloadUser):
    return await _prepare(request, prepare_media(payload, str(user.id)))


@router.get("/download/{download_id}")
@router.head("/download/{download_id}")
async def download(download_id: str, request: Request, user: DownloadUser):
    directory, metadata, lease = ArtifactStore().acquire(download_id, str(user.id))
    try:
        await verify_publications(metadata["publications"])
        headers = {"Cache-Control": "no-store"}
        if "source_key" in metadata:
            key = metadata["source_key"]
            if not (is_anonymized_playback(key) or is_anonymized_thumbnail(key)):
                raise HTTPException(410, "Anonymized media is no longer available")
            storage = get_derived_storage()
            try:
                stat = await asyncio.to_thread(storage.client.stat_object, storage.bucket, key)
            except (MinioException, OSError) as exc:
                raise HTTPException(404, "Anonymized media is no longer available") from exc
            if stat.etag != metadata["etag"] or stat.size != metadata["size"]:
                raise HTTPException(410, "Media changed; prepare the download again")
            requested = _playback_range(request.headers.get("range", ""), stat.size)
            start, end = requested or (0, stat.size - 1)
            headers.update(
                {
                    "Accept-Ranges": "bytes",
                    "Content-Length": str(end - start + 1),
                    "Content-Disposition": f'attachment; filename="{metadata.get("download_name", metadata["filename"])}"',
                }
            )
            if requested:
                headers["Content-Range"] = f"bytes {start}-{end}/{stat.size}"
            response = StreamingResponse(
                _playback_bytes(storage, key, start, end - start + 1),
                media_type=metadata["media_type"],
                status_code=206 if requested else 200,
                headers=headers,
            )
        else:
            path = directory / metadata["filename"]
            if not path.is_file():
                raise HTTPException(410, "Download expired; prepare it again")
            response = FileResponse(
                path,
                filename=metadata.get("download_name", metadata["filename"]),
                media_type=metadata["media_type"],
                headers=headers,
            )
        if request.method == "HEAD":
            lease.release()
            return Response(headers={"Cache-Control": "no-store"})
        return _LeasedDownload(response, lease)
    except BaseException:
        lease.release()
        raise
