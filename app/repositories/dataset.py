"""Atomic owner-scoped persistence and content-version updates."""

from datetime import UTC, datetime
from uuid import UUID, uuid4

from fastapi import HTTPException
from sqlalchemy import delete, func, insert, select, update
from sqlalchemy.dialects.postgresql import insert as pg_insert

from db.models.dataset import Dataset, DatasetItem
from infrastructure.postgres import get_session_factory
from schemas.saved_datasets import DatasetListQuery


class DatasetRepository:
    def __init__(self, factory=None):
        self.factory = factory or get_session_factory()

    async def by_reference(self, owner: UUID, reference: str):
        async with self.factory() as session:
            return await session.scalar(
                select(Dataset).where(
                    Dataset.owner_id == owner, Dataset.client_reference == reference
                )
            )

    async def detail(self, owner: UUID, identifier: UUID):
        async with self.factory() as session:
            rows = (
                await session.execute(
                    select(Dataset, DatasetItem)
                    .outerjoin(DatasetItem, DatasetItem.dataset_id == Dataset.id)
                    .where(Dataset.id == identifier, Dataset.owner_id == owner)
                    .order_by(DatasetItem.position)
                )
            ).all()
            if not rows:
                raise HTTPException(404, "Dataset unavailable")
            return rows[0][0], [row[1] for row in rows if row[1] is not None]

    async def page(self, owner: UUID, options: DatasetListQuery):
        conditions = [Dataset.owner_id == owner]
        if options.q:
            queries = (
                func.jsonb_array_elements_text(Dataset.query_history)
                .table_valued("value")
                .render_derived(name="dataset_queries")
            )
            conditions.append(
                select(1)
                .select_from(queries)
                .where(queries.c.value.icontains(options.q, autoescape=True))
                .exists()
            )
        if options.saved_from:
            conditions.append(Dataset.saved_at >= options.saved_from)
        if options.saved_before:
            conditions.append(Dataset.saved_at < options.saved_before)
        counts = select(
            DatasetItem.dataset_id,
            func.count().label("item_count"),
            func.count(func.distinct(DatasetItem.video_id)).label("video_count"),
        ).where(DatasetItem.dataset_id.in_(select(Dataset.id).where(Dataset.owner_id == owner)))
        counts = counts.group_by(DatasetItem.dataset_id).subquery()
        item_count = func.coalesce(counts.c.item_count, 0)
        video_count = func.coalesce(counts.c.video_count, 0)
        sort_column = {
            "saved_desc": Dataset.saved_at.desc().nulls_last(),
            "saved_asc": Dataset.saved_at.asc().nulls_last(),
            "moments_desc": item_count.desc(),
            "moments_asc": item_count.asc(),
        }[options.sort]
        ordering = [sort_column]
        if options.sort.startswith("moments_"):
            ordering.append(Dataset.saved_at.desc().nulls_last())
        async with self.factory() as session:
            total = await session.scalar(
                select(func.count()).select_from(Dataset).where(*conditions)
            )
            rows = (
                await session.execute(
                    select(Dataset, item_count, video_count)
                    .outerjoin(counts, counts.c.dataset_id == Dataset.id)
                    .where(*conditions)
                    .order_by(
                        *ordering,
                        Dataset.created_at.desc(),
                        Dataset.id.desc(),
                    )
                    .offset((options.page - 1) * options.page_size)
                    .limit(options.page_size)
                )
            ).all()
            return rows, total

    async def create(self, owner, payload, content_hash, items, *, imported=False):
        now = datetime.now(UTC)
        identifier = uuid4()
        values = dict(
            id=identifier,
            owner_id=owner,
            client_reference=payload.client_reference,
            query_history=payload.query_history,
            model_version=payload.model_version,
            content_hash=content_hash,
            version=1,
            created_at=(payload.created_at or now) if imported else now,
            updated_at=now,
            saved_at=payload.saved_at if imported else now,
            imported_at=now if imported else None,
            last_export_at=payload.last_export_at if imported else None,
            last_exported_version=1 if imported and payload.status == "exported" else None,
        )
        async with self.factory() as session, session.begin():
            created = await session.scalar(
                pg_insert(Dataset)
                .values(**values)
                .on_conflict_do_nothing(index_elements=["owner_id", "client_reference"])
                .returning(Dataset.id)
            )
            if created is None:
                existing = await session.scalar(
                    select(Dataset).where(
                        Dataset.owner_id == owner,
                        Dataset.client_reference == payload.client_reference,
                    )
                )
                if existing.content_hash != content_hash:
                    raise HTTPException(
                        409, "This draft reference already has different saved content"
                    )
                return existing.id
            await session.execute(
                insert(DatasetItem), [dict(item, dataset_id=identifier) for item in items]
            )
        return identifier

    async def replace(self, owner, identifier, payload, content_hash, items):
        async with self.factory() as session, session.begin():
            current = await session.scalar(
                select(Dataset).where(Dataset.id == identifier, Dataset.owner_id == owner)
            )
            if current is None:
                raise HTTPException(404, "Dataset unavailable")
            if current.version != payload.version:
                raise HTTPException(
                    409,
                    "Dataset changed elsewhere. Your draft is preserved; load the latest version before saving.",
                )
            if current.content_hash == content_hash:
                # Lock even a no-op so a concurrent writer cannot invalidate the version check.
                matched = await session.scalar(
                    select(Dataset.id)
                    .where(
                        Dataset.id == identifier,
                        Dataset.owner_id == owner,
                        Dataset.version == payload.version,
                    )
                    .with_for_update()
                )
                if matched is None:
                    raise HTTPException(409, "Dataset changed elsewhere; your draft is preserved")
                return identifier
            matched = await session.scalar(
                update(Dataset)
                .where(
                    Dataset.id == identifier,
                    Dataset.owner_id == owner,
                    Dataset.version == payload.version,
                )
                .values(
                    query_history=payload.query_history,
                    model_version=payload.model_version,
                    content_hash=content_hash,
                    version=Dataset.version + 1,
                    saved_at=datetime.now(UTC),
                    updated_at=datetime.now(UTC),
                )
                .returning(Dataset.id)
            )
            if matched is None:
                raise HTTPException(409, "Dataset changed elsewhere; your draft is preserved")
            await session.execute(delete(DatasetItem).where(DatasetItem.dataset_id == identifier))
            await session.execute(
                insert(DatasetItem), [dict(item, dataset_id=identifier) for item in items]
            )
        return identifier

    async def remove(self, owner, identifier, version):
        async with self.factory() as session, session.begin():
            removed = await session.scalar(
                delete(Dataset)
                .where(
                    Dataset.id == identifier, Dataset.owner_id == owner, Dataset.version == version
                )
                .returning(Dataset.id)
            )
            if removed is not None:
                return
            existing = await session.scalar(
                select(Dataset.id).where(Dataset.id == identifier, Dataset.owner_id == owner)
            )
            if existing is None:
                raise HTTPException(404, "Dataset unavailable")
            raise HTTPException(409, "Dataset changed elsewhere; refresh the list before deleting")

    async def exported(self, owner, identifier, version):
        async with self.factory() as session, session.begin():
            await session.execute(
                update(Dataset)
                .where(
                    Dataset.id == identifier, Dataset.owner_id == owner, Dataset.version == version
                )
                .values(
                    last_export_at=datetime.now(UTC),
                    last_exported_version=version,
                    updated_at=Dataset.updated_at,
                )
            )
