"""Owner-scoped dataset persistence; media processing remains in the export service."""

from types import SimpleNamespace
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from fastapi.routing import APIRoute
from sqlalchemy.ext.asyncio import AsyncSession

from api.deps import get_db_session, require_download_user
from db.models.review import User
from repositories.dataset import DatasetRepository
from schemas.datasets import ExportResult
from schemas.saved_datasets import (
    DatasetCreate,
    DatasetDetail,
    DatasetImport,
    DatasetPage,
    DatasetUpdate,
    SavedExportOptions,
)
from services import saved_datasets
from services.datasets import prepare_export


class BoundedDatasetRoute(APIRoute):
    def get_route_handler(self):
        handler = super().get_route_handler()

        async def bounded(request: Request):
            if request.method in {"POST", "PUT"}:
                size, chunks = 0, []
                async for chunk in request.stream():
                    size += len(chunk)
                    if size > 512 * 1024:
                        raise HTTPException(413, "Dataset request exceeds 512 KiB")
                    chunks.append(chunk)
                request._body = b"".join(chunks)
            return await handler(request)

        return bounded


router = APIRouter(prefix="/datasets", tags=["datasets"], route_class=BoundedDatasetRoute)


async def dataset_user(
    request: Request,
    user: Annotated[User, Depends(require_download_user)],
    session: Annotated[AsyncSession, Depends(get_db_session)],
):
    if request.method in {"POST", "PUT", "DELETE"} and not request.headers.get(
        "authorization", ""
    ).lower().startswith("bearer "):
        raise HTTPException(403, "Dataset writes require bearer authentication")
    account = SimpleNamespace(id=user.id, role=user.role)
    await session.rollback()
    return account


DatasetUser = Annotated[User, Depends(dataset_user)]


def require_editor(user):
    if user.role != "engineer":
        raise HTTPException(403, "Only engineers may modify saved datasets")


@router.post("", response_model=DatasetDetail)
async def create_dataset(payload: DatasetCreate, user: DatasetUser):
    require_editor(user)
    return await saved_datasets.save(user.id, payload)


@router.get("", response_model=DatasetPage)
async def list_datasets(
    user: DatasetUser,
    page: Annotated[int, Query(ge=1)] = 1,
    page_size: Annotated[int, Query(ge=1, le=100)] = 10,
):
    rows, total = await DatasetRepository().page(user.id, page, page_size)
    return dict(
        items=[saved_datasets.summary(*row) for row in rows],
        total=total,
        page=page,
        page_size=page_size,
    )


@router.post("/import", response_model=DatasetDetail)
async def import_dataset(payload: DatasetImport, user: DatasetUser):
    require_editor(user)
    if payload.legacy_owner_id != user.id:
        raise HTTPException(403, "Legacy dataset does not belong to this account")
    return await saved_datasets.save(user.id, payload, imported=True)


@router.get("/{dataset_id}", response_model=DatasetDetail)
async def get_dataset(dataset_id: UUID, user: DatasetUser):
    return await saved_datasets.detail(user.id, dataset_id)


@router.delete("/{dataset_id}", status_code=204)
async def delete_dataset(dataset_id: UUID, version: Annotated[int, Query(ge=1)], user: DatasetUser):
    require_editor(user)
    await DatasetRepository().remove(user.id, dataset_id, version)
    return Response(status_code=204)


@router.put("/{dataset_id}", response_model=DatasetDetail)
async def update_dataset(dataset_id: UUID, payload: DatasetUpdate, user: DatasetUser):
    require_editor(user)
    return await saved_datasets.save(user.id, payload, dataset_id)


@router.post("/{dataset_id}/export", response_model=ExportResult)
async def export_dataset(
    dataset_id: UUID, options: SavedExportOptions, request: Request, user: DatasetUser
):
    from api.v1.datasets import _prepare

    payload, version, expected = await saved_datasets.export_snapshot(user.id, dataset_id, options)
    result = await _prepare(request, prepare_export(payload, str(user.id), expected=expected))
    if result.status == "completed":
        await DatasetRepository().exported(user.id, dataset_id, version)
    return result
