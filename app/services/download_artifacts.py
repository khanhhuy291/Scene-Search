"""Short-lived, owner-bound files shared by API processes on the same filesystem."""

import asyncio
import json
import re
import secrets
import shutil
import tempfile
import time
from contextlib import contextmanager
from pathlib import Path

from fastapi import HTTPException
from filelock import FileLock, Timeout
from loguru import logger

from core.config import get_settings

_IDENTIFIER = re.compile(r"[a-f0-9]{48}")


class BudgetFile:
    """Seekable output bounded by both artifact size and shared temporary disk usage."""

    def __init__(self, store, path: Path, limit: int):
        self.store, self.path, self.limit = store, path, limit
        self.file = path.open("w+b", buffering=0)

    def write(self, data):
        size = self.path.stat().st_size
        growth = max(0, self.file.tell() + len(data) - size)
        if size + growth > self.limit:
            raise HTTPException(413, "Export exceeds its size limit; reduce the selection")
        with self.store.disk_lock():
            self.store.check_budget(growth)
            return self.file.write(data)

    def __getattr__(self, name):
        return getattr(self.file, name)

    def __enter__(self):
        return self

    def __exit__(self, *_):
        self.file.close()


class ArtifactStore:
    def __init__(self, settings=None):
        self.settings = settings or get_settings().dataset
        self.root = (
            self.settings.export_temp_dir or Path(tempfile.gettempdir()) / "scenesearch-exports"
        )
        self.root.mkdir(parents=True, exist_ok=True, mode=0o700)

    def disk_lock(self):
        return FileLock(str(self.root / "budget.lock"), timeout=2)

    def check_budget(self, growth: int = 0):
        reservations = list(self.root.glob("*/*.reserve"))
        reserved = {}
        for path in reservations:
            entry = json.loads(path.read_text())
            reserved[path.parent / entry["filename"]] = entry["bytes"]
        used = sum(reserved.values())
        for path in self.root.glob("*/*"):
            try:
                if path.is_file() and path not in reserved and path.suffix != ".lock":
                    used += path.stat().st_size
            except FileNotFoundError:
                continue
        if (
            used + growth > self.settings.export_disk_bytes
            or growth > shutil.disk_usage(self.root).free
        ):
            raise HTTPException(
                507, "Export temporary storage is full; retry later or reduce the selection"
            )

    def create(self, owner: str):
        identifier = secrets.token_hex(24)
        with self.disk_lock():
            self.check_budget(4096)
            directory = self.root / identifier
            directory.mkdir(mode=0o700)
            lock = FileLock(str(directory / "lease.lock"))
            lock.acquire(timeout=0)
        try:
            self.save(
                directory,
                {
                    "owner": owner,
                    "ready": False,
                    "expires_at": time.time()
                    + self.settings.export_timeout_s
                    + self.settings.export_ttl_s,
                },
            )
        except BaseException:
            lock.release()
            self.discard(directory)
            raise
        return identifier, directory, lock

    def save(self, directory, metadata):
        path = directory / "state.json"
        temporary = directory / "state.new"
        payload = json.dumps(metadata).encode("utf-8")
        with self.disk_lock():
            self.check_budget(len(payload))
            temporary.write_bytes(payload)
            temporary.replace(path)

    def publish(self, directory, metadata):
        metadata.update(ready=True, expires_at=time.time() + self.settings.export_ttl_s)
        self.save(directory, metadata)
        return metadata["expires_at"]

    def acquire(self, identifier: str, owner: str):
        if not _IDENTIFIER.fullmatch(identifier):
            raise HTTPException(404, "Download unavailable")
        directory = self.root / identifier
        if not directory.is_dir() or directory.is_symlink():
            raise HTTPException(410, "Download expired; prepare it again")
        lock = FileLock(str(directory / "lease.lock"))
        try:
            lock.acquire(timeout=0)
        except Timeout as exc:
            raise HTTPException(
                409, "Download is already in progress; retry after it stops"
            ) from exc
        except OSError as exc:
            raise HTTPException(410, "Download unavailable; prepare it again") from exc
        try:
            metadata = json.loads((directory / "state.json").read_text())
            if metadata["owner"] != owner:
                raise HTTPException(403, "This download belongs to another account")
            if not metadata.get("ready") or metadata["expires_at"] <= time.time():
                raise HTTPException(410, "Download expired; prepare it again")
        except (OSError, ValueError, KeyError) as exc:
            lock.release()
            raise HTTPException(410, "Download unavailable; prepare it again") from exc
        except BaseException:
            lock.release()
            raise
        return directory, metadata, lock

    @contextmanager
    def reserve(self, path: Path):
        reservation = path.with_suffix(".reserve")
        payload = json.dumps({"filename": path.name, "bytes": self.settings.export_max_bytes})
        with self.disk_lock():
            self.check_budget(self.settings.export_max_bytes + len(payload.encode("utf-8")))
            reservation.write_text(payload)
        try:
            yield self.settings.export_max_bytes
        finally:
            with self.disk_lock():
                reservation.unlink(missing_ok=True)

    def discard(self, directory):
        with self.disk_lock():
            if directory.exists():
                shutil.rmtree(directory)

    def cleanup(self):
        with self.disk_lock():
            for directory in self.root.iterdir():
                if not directory.is_dir() or not _IDENTIFIER.fullmatch(directory.name):
                    continue
                lock = FileLock(str(directory / "lease.lock"))
                try:
                    lock.acquire(timeout=0)
                except Timeout:
                    continue
                expired = False
                try:
                    metadata = json.loads((directory / "state.json").read_text())
                    expired = not metadata.get("ready") or metadata["expires_at"] <= time.time()
                except (OSError, ValueError, KeyError):
                    expired = True
                finally:
                    if expired:
                        (directory / "state.json").unlink(missing_ok=True)
                    lock.release()
                if expired:
                    shutil.rmtree(directory)


async def cleanup_downloads():
    store = ArtifactStore()
    while True:
        try:
            await asyncio.to_thread(store.cleanup)
        except (OSError, Timeout, ValueError):
            logger.exception("Unable to clean expired downloads")
        await asyncio.sleep(min(30, store.settings.export_ttl_s))
