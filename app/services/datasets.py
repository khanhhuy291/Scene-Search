"""Prepare truthful manifests and bounded packages from active anonymized publications."""

import asyncio
import json
import math
import re
import zipfile
from datetime import UTC, datetime
from pathlib import Path

from fastapi import HTTPException
from minio.error import MinioException

from core.config import DatasetSettings, get_settings
from infrastructure.minio import get_derived_storage
from repositories.scene_graph import active_publications
from schemas.datasets import DatasetExportRequest, ExportResult, ExportSummary
from search.publication import download_selections
from services.download_artifacts import ArtifactStore, BudgetFile
from services.media_downloads import extract_clip, run_media_job

_heavy_job = asyncio.Semaphore(get_settings().dataset.export_concurrency)
_COPY_CHUNK = 1024 * 1024


def _copy_object(key, output):
    storage = get_derived_storage()
    response = storage.client.get_object(storage.bucket, key)
    try:
        copied = 0
        while chunk := response.read(_COPY_CHUNK):
            output.write(chunk)
            copied += len(chunk)
        expected = response.headers.get("Content-Length")
        if not copied or expected is not None and copied != int(expected):
            raise OSError("Anonymized media is empty or incomplete")
    finally:
        response.close()
        response.release_conn()


def _manifest(request, records, summary, status, issues):
    header = {
        "type": "provenance",
        "schema_version": "2.0",
        "dataset_id": request.dataset_id,
        "title": request.title,
        "exported_at": datetime.now(UTC).isoformat(),
        "status": status,
        "options": {
            "format": request.format,
            "include_keyframes": request.include_keyframes,
            "video_mode": request.video_mode,
        },
        "summary": summary.model_dump(),
        "issues": issues,
    }
    return (
        "\n".join(
            json.dumps(line, ensure_ascii=False, allow_nan=False) for line in [header, *records]
        )
        + "\n"
    )


def _record(item, selection):
    record = {
        "type": "item",
        "selection_id": str(item.point_id),
        "selection_query": item.query,
        "status": "missing",
        "media": {},
        "missing": [],
    }
    if selection is not None:
        record.update(
            {
                "entity_type": selection["entity_type"],
                "video_id": selection["video_id"],
                "chunk_id": selection["id"] if selection["entity_type"] == "chunk" else None,
                "keyframe_id": selection["keyframe_id"],
                "semantic_scene_id": selection["semantic_scene_id"],
                "ts_start_s": selection.get("ts_start_s"),
                "ts_end_s": selection.get("ts_end_s"),
                "representative_timestamp_s": selection["timestamp_ms"] / 1000,
                "representative_frame_index": selection["frame_index"],
                "caption": selection["caption"],
                "caption_source": selection["caption_source"],
                "scene_type": selection["scene_type"],
                "weather": selection["weather"],
                "time_of_day": selection["time_of_day"],
                "objects": selection["objects"],
            }
        )
    return record


def _build_files(request_data, selections, directory, settings_data, crf, single_clip=False):
    request = DatasetExportRequest.model_validate(request_data)
    store = ArtifactStore(DatasetSettings.model_validate(settings_data))
    directory = Path(directory)
    summary = ExportSummary(requested_items=len(request.items))
    unique = {str(item.point_id): item for item in request.items}
    summary.duplicate_items = len(request.items) - len(unique)
    summary.requested_items = len(unique)
    records, issues, successful = [], [], {}
    publications = {}
    encoded_seconds = [0.0]
    clips = {}

    def charge_encode(duration):
        encoded_seconds[0] += duration

    filename = (
        "artifact.mp4"
        if single_clip
        else "artifact.zip"
        if request.format == "zip"
        else "artifact.jsonl"
    )
    archive_file = BudgetFile(store, directory / filename, store.settings.export_max_bytes)
    archive = (
        zipfile.ZipFile(archive_file, "w", compression=zipfile.ZIP_STORED)
        if request.format == "zip" and not single_clip
        else None
    )

    def missing(record, kind, reason):
        record["missing"].append(kind)
        issues.append({"point_id": record["selection_id"], "content": kind, "reason": reason})

    def add_object(key, relative):
        if relative in successful:
            return successful[relative]
        staging = directory / "asset.tmp"
        try:
            with BudgetFile(store, staging, store.settings.export_max_bytes) as target:
                _copy_object(key, target)
        except (MinioException, OSError):
            successful[relative] = False
            staging.unlink(missing_ok=True)
            return False
        try:
            with (
                staging.open("rb") as source,
                archive.open(relative, "w", force_zip64=True) as target,
            ):
                while chunk := source.read(_COPY_CHUNK):
                    target.write(chunk)
            successful[relative] = True
        finally:
            staging.unlink(missing_ok=True)
        return successful[relative]

    try:
        ordered = sorted(
            unique.values(),
            key=lambda item: (
                selections.get(str(item.point_id), {}).get("video_id", ""),
                str(item.point_id),
            ),
        )
        current_video = None
        source_path = directory / "source.mp4"
        for item in ordered:
            selection = selections.get(str(item.point_id))
            record = _record(item, selection)
            records.append(record)
            if selection is None:
                missing(record, "item", "Selection is no longer in an active publication")
                summary.missing_items += 1
                continue
            publications[selection["video_id"]] = selection["run_id"]
            wanted = 0
            if request.format == "zip":
                if request.include_keyframes:
                    wanted += 1
                    relative = f"keyframes/{selection['keyframe_id']}.jpg"
                    if selection["thumbnail_key"] and add_object(
                        selection["thumbnail_key"], relative
                    ):
                        record["media"]["keyframe"] = relative
                    else:
                        missing(record, "keyframe", "Anonymized keyframe is unavailable")
                if request.video_mode == "full":
                    wanted += 1
                    relative = f"videos/{selection['video_id']}.mp4"
                    if add_object(selection["video_key"], relative):
                        record["media"]["full"] = relative
                    else:
                        missing(record, "full", "Anonymized full video is unavailable")
                elif request.video_mode == "clips":
                    wanted += 1
                    start, end = selection.get("ts_start_s"), selection.get("ts_end_s")
                    clip_path = directory / "clip.mp4"
                    relative = f"clips/{selection['id']}.mp4"
                    if (
                        selection["entity_type"] != "chunk"
                        or start is None
                        or end is None
                        or not all(math.isfinite(v) for v in (start, end))
                        or not 0 <= start < end
                    ):
                        missing(record, "clip", "Selection has no valid chunk interval")
                    else:
                        clip_identity = (selection["video_id"], selection["run_id"], start, end)
                        if clip_identity in clips:
                            record["media"]["clip"] = clips[clip_identity]
                            record["status"] = (
                                "completed" if len(record["media"]) == wanted else "partial"
                            )
                            if record["status"] == "completed":
                                summary.completed_items += 1
                            else:
                                summary.partial_items += 1
                            continue
                        try:
                            if current_video != selection["video_id"]:
                                source_path.unlink(missing_ok=True)
                                with BudgetFile(
                                    store, source_path, store.settings.export_disk_bytes
                                ) as target:
                                    _copy_object(selection["video_key"], target)
                                current_video = selection["video_id"]
                            with store.reserve(clip_path) as limit:
                                extract_clip(
                                    source_path,
                                    clip_path,
                                    start,
                                    end,
                                    limit,
                                    store.settings.export_encode_threads,
                                    crf,
                                    store.settings.export_encode_duration_s - encoded_seconds[0],
                                    on_encode=charge_encode,
                                )
                            if single_clip:
                                archive_file.close()
                                (directory / filename).unlink(missing_ok=True)
                                clip_path.replace(directory / filename)
                            else:
                                archive.write(clip_path, relative)
                            record["media"]["clip"] = relative
                            successful[relative] = True
                            clips[clip_identity] = relative
                        except (MinioException, OSError, ValueError):
                            missing(
                                record,
                                "clip",
                                "Unable to extract a verified clip from the anonymized video",
                            )
                        finally:
                            clip_path.unlink(missing_ok=True)
            count = len(record["media"])
            if not wanted or count == wanted:
                record["status"] = "completed"
                summary.completed_items += 1
            elif count:
                record["status"] = "partial"
                summary.partial_items += 1
            else:
                summary.missing_items += 1
        source_path.unlink(missing_ok=True)
        summary.media_files = sum(successful.values())
        media_requested = request.format == "zip" and (
            request.include_keyframes or request.video_mode != "none"
        )
        if summary.completed_items == summary.requested_items:
            status = "completed"
        elif media_requested and not summary.media_files or not selections:
            status = "failed"
        else:
            status = "partial"
        manifest = _manifest(request, records, summary, status, issues).encode("utf-8")
        if archive:
            archive.writestr("manifest.jsonl", manifest)
        elif not single_clip:
            archive_file.write(manifest)
        return {
            "status": status,
            "summary": summary.model_dump(),
            "issues": issues,
            "publications": publications,
            "filename": filename,
        }
    finally:
        if archive:
            archive.close()
        archive_file.close()


async def verify_publications(publications):
    try:
        current = await active_publications(set(publications))
    except Exception as exc:
        raise HTTPException(503, "Unable to verify media publication") from exc
    if current != publications:
        raise HTTPException(410, "Publication changed; select the current results and retry")


async def prepare_export(request, owner, *, single_clip=False, expected=None):
    settings = get_settings().dataset
    if len(request.items) > settings.export_max_items:
        raise HTTPException(422, f"Select at most {settings.export_max_items} items")
    if _heavy_job.locked():
        raise HTTPException(
            429, "Another export is being prepared; retry later", headers={"Retry-After": "5"}
        )
    async with _heavy_job:
        store = ArtifactStore(settings)
        identifier, directory, lock = store.create(owner)
        keep = False
        try:
            try:
                selections = await download_selections(
                    {str(item.point_id) for item in request.items}
                )
            except Exception as exc:
                raise HTTPException(503, "Unable to resolve the active selections") from exc
            if expected is not None:
                selections = {
                    key: value
                    for key, value in selections.items()
                    if key in expected
                    and expected[key]["publication_id"] is not None
                    and expected[key]["publication_id"] == value["run_id"]
                    and expected[key]["entity_type"] == value["entity_type"]
                    and expected[key]["video_id"] == value["video_id"]
                }
            result = await run_media_job(
                _build_files,
                request.model_dump(mode="json"),
                selections,
                str(directory),
                settings.model_dump(mode="json"),
                get_settings().video.preview_crf,
                single_clip,
            )
            await verify_publications(result["publications"])
            public_result = ExportResult(
                **{key: result[key] for key in ("status", "summary", "issues")}
            )
            if public_result.status == "failed":
                return public_result
            media_type = (
                "video/mp4"
                if single_clip
                else "application/zip"
                if request.format == "zip"
                else "application/x-ndjson"
            )
            name = (
                f"clip-{request.items[0].point_id}"
                if single_clip
                else re.sub(r"[^a-zA-Z0-9_-]", "_", request.dataset_id)
            )
            expires_at = store.publish(
                directory,
                {
                    "owner": owner,
                    "filename": result["filename"],
                    "download_name": name + Path(result["filename"]).suffix,
                    "media_type": media_type,
                    "publications": result["publications"],
                },
            )
            keep = True
            public_result.download_id, public_result.expires_at = identifier, expires_at
            return public_result
        finally:
            lock.release()
            if not keep:
                store.discard(directory)


async def prepare_media(request, owner):
    if request.kind == "clip":
        return await prepare_export(
            DatasetExportRequest(
                dataset_id="clip",
                include_keyframes=False,
                video_mode="clips",
                items=[{"point_id": request.point_id}],
            ),
            owner,
            single_clip=True,
        )
    try:
        selections = await download_selections({str(request.point_id)})
    except Exception as exc:
        raise HTTPException(503, "Unable to resolve the active selection") from exc
    selection = selections.get(str(request.point_id))
    key = (
        selection.get("video_key" if request.kind == "full" else "thumbnail_key")
        if selection
        else None
    )
    if not key:
        raise HTTPException(404, "Requested anonymized media is unavailable")
    store = ArtifactStore()
    identifier, directory, lock = store.create(owner)
    ready = False
    try:
        storage = get_derived_storage()
        try:
            stat = await asyncio.to_thread(storage.client.stat_object, storage.bucket, key)
        except (MinioException, OSError) as exc:
            raise HTTPException(404, "Requested anonymized media is unavailable") from exc
        if not stat.size:
            raise HTTPException(404, "Requested anonymized media is empty")
        extension, media_type = (
            ("mp4", "video/mp4") if request.kind == "full" else ("jpg", "image/jpeg")
        )
        expires_at = store.publish(
            directory,
            {
                "owner": owner,
                "source_key": key,
                "size": stat.size,
                "etag": stat.etag,
                "filename": f"{request.point_id}.{extension}",
                "download_name": f"{request.kind}-{selection['video_id'] if request.kind == 'full' else selection['keyframe_id']}.{extension}",
                "media_type": media_type,
                "publications": {selection["video_id"]: selection["run_id"]},
            },
        )
        ready = True
        return ExportResult(
            status="completed",
            summary=ExportSummary(
                requested_items=1,
                completed_items=1,
                media_files=1,
            ),
            download_id=identifier,
            expires_at=expires_at,
        )
    finally:
        lock.release()
        if not ready:
            store.discard(directory)
