"""Bounded clip extraction from existing anonymized H.264 playback."""

import asyncio
import math
import multiprocessing
import os
import threading
import time
from contextlib import contextmanager
from fractions import Fraction
from pathlib import Path

from fastapi import HTTPException
from loguru import logger


def video_bounds(path: Path) -> tuple[float, float]:
    import av

    with av.open(str(path)) as incoming:
        if not incoming.streams.video:
            raise ValueError("Derived video has no video stream")
        stream = incoming.streams.video[0]
        if stream.codec_context.name != "h264" or stream.duration is None:
            raise ValueError("Derived video has no supported, reliable timeline")
        start = float((stream.start_time or 0) * stream.time_base)
        end = start + float(stream.duration * stream.time_base)
        if not math.isfinite(end) or end <= start:
            raise ValueError("Derived video has no supported, reliable timeline")
        return start, end


class _LimitedFile:
    def __init__(self, file, limit):
        self.file, self.limit = file, limit

    def write(self, data):
        if self.file.tell() + len(data) > self.limit:
            raise ValueError("Clip exceeds the output size limit")
        return self.file.write(data)

    def __getattr__(self, name):
        return getattr(self.file, name)


@contextmanager
def _limited_output(destination, limit):
    with Path(destination).open("w+b", buffering=0) as file:
        yield _LimitedFile(file, limit)


def _verify_clip(path, source, start, end, threads):
    import av

    with av.open(str(source)) as incoming:
        stream = incoming.streams.video[0]
        stream.codec_context.thread_count = threads
        incoming.seek(max(0, int(start / stream.time_base)), stream=stream, backward=True)
        expected = []
        for frame in incoming.decode(video=0):
            if frame.time is None:
                raise ValueError("Derived frame has no timestamp")
            if frame.time >= end:
                break
            if frame.time >= start:
                expected.append(round((frame.time - start) * 1_000_000))
    with av.open(str(path)) as output:
        video = output.streams.video[0]
        video.codec_context.thread_count = threads
        actual = [
            round(frame.time * 1_000_000)
            for frame in output.decode(video=0)
            if frame.time is not None
        ]
        if not actual or actual != expected:
            raise ValueError("Clip frame selection failed verification")
        stop = float(((video.start_time or 0) + video.duration) * video.time_base)
        if abs(stop - (end - start)) > 0.002:
            raise ValueError("Clip duration failed verification")


def _remux(source, destination, start, end, limit, threads):
    import av

    with av.open(str(source)) as incoming:
        stream = incoming.streams.video[0]
        boundaries = set()
        for packet in incoming.demux(stream):
            if packet.is_keyframe and packet.pts is not None:
                boundaries.add(round(float(packet.pts * packet.time_base) * 1_000_000))
        _, duration_end = video_bounds(source)
        boundaries.add(round(duration_end * 1_000_000))
        if incoming.streams.audio or any(
            round(value * 1_000_000) not in boundaries for value in (start, end)
        ):
            return False
    with _limited_output(destination, limit) as limited:
        with av.open(str(source)) as incoming, av.open(limited, "w", format="mp4") as output:
            source_stream = incoming.streams.video[0]
            target = output.add_stream_from_template(source_stream)
            for packet in incoming.demux(source_stream):
                if packet.pts is None or packet.dts is None:
                    continue
                timestamp = float(packet.pts * packet.time_base)
                if not start <= timestamp < end:
                    continue
                offset = round(start / packet.time_base)
                packet.pts -= offset
                packet.dts -= offset
                packet.stream = target
                output.mux(packet)
        _verify_clip(destination, source, start, end, threads)
        return True


def _encode(source, destination, start, end, limit, threads, crf):
    import av

    with _limited_output(destination, limit) as limited:
        with av.open(str(source)) as incoming, av.open(limited, "w", format="mp4") as output:
            video = incoming.streams.video[0]
            if incoming.streams.audio:
                raise ValueError("Derived audio is not supported by this clip extractor")
            rate = video.average_rate or video.guessed_rate or Fraction(30, 1)
            target = output.add_stream("libx264", rate=rate)
            target.width, target.height = video.width, video.height
            target.pix_fmt = "yuv420p"
            target.time_base = target.codec_context.time_base = Fraction(1, 1_000_000)
            target.codec_context.thread_count = threads
            target.options = {"crf": str(crf), "preset": "veryfast"}
            video.codec_context.thread_count = threads
            incoming.seek(max(0, int(start / video.time_base)), stream=video, backward=True)
            durations = {}

            def mux(packets):
                for packet in packets:
                    packet.duration = durations.pop(packet.pts)
                    output.mux(packet)

            def encode(frame, timestamp, stop):
                pts = round((timestamp - start) * 1_000_000)
                durations[pts] = max(1, round((stop - timestamp) * 1_000_000))
                converted = frame.reformat(format="yuv420p")
                converted.pts, converted.time_base = pts, target.codec_context.time_base
                mux(target.encode(converted))

            previous, timestamp = None, None
            for frame in incoming.decode(video=0):
                if frame.time is None:
                    raise ValueError("Derived frame has no timestamp")
                current = frame.time
                if previous is not None:
                    encode(previous, timestamp, min(current, end))
                    previous = None
                if current >= end:
                    break
                if current >= start:
                    previous, timestamp = frame, current
            if previous is not None:
                encode(previous, timestamp, end)
            mux(target.encode())
        _verify_clip(destination, source, start, end, threads)


def extract_clip(
    source, destination, start, end, limit, threads, crf, encode_remaining, on_encode=None
):
    first, last = video_bounds(source)
    if (
        not all(math.isfinite(value) for value in (start, end))
        or not 0 <= start < end <= last
        or end <= first
    ):
        raise ValueError("Clip interval is outside the derived video timeline")
    import av

    try:
        if _remux(source, destination, start, end, limit, threads):
            return 0.0
    except (ValueError, av.error.FFmpegError):
        destination.unlink(missing_ok=True)
    if end - start > encode_remaining:
        raise HTTPException(413, "Clip encoding budget exceeded; reduce the selection")
    if on_encode is not None:
        on_encode(end - start)
    try:
        _encode(source, destination, start, end, limit, threads, crf)
    except av.error.FFmpegError as exc:
        raise ValueError("Unable to encode the derived clip") from exc
    return end - start


def _job_worker(pipe, function, arguments, timeout):
    stopped = threading.Event()
    parent = multiprocessing.parent_process()
    deadline = time.monotonic() + timeout

    def watch():
        while not stopped.wait(0.25):
            if time.monotonic() >= deadline or parent is not None and not parent.is_alive():
                os._exit(124)

    threading.Thread(target=watch, daemon=True).start()
    try:
        pipe.send({"result": function(*arguments)})
    except HTTPException as exc:
        pipe.send({"status": exc.status_code, "error": exc.detail})
    except Exception as exc:
        logger.error("Media preparation failed ({})", type(exc).__name__)
        pipe.send({"status": 503, "error": "Unable to prepare the requested media; retry later"})
    finally:
        stopped.set()
        pipe.close()


async def run_media_job(function, *arguments):
    from core.config import get_settings

    context = multiprocessing.get_context("spawn")
    receive, send = context.Pipe(duplex=False)
    process = context.Process(
        target=_job_worker,
        args=(
            send,
            function,
            arguments,
            get_settings().dataset.export_timeout_s,
        ),
    )
    process.start()
    send.close()
    try:
        while process.is_alive() or receive.poll():
            if receive.poll():
                try:
                    message = receive.recv()
                except EOFError:
                    break
                if "result" in message:
                    return message["result"]
                raise HTTPException(message["status"], message["error"])
            await asyncio.sleep(0.05)
        raise HTTPException(503, "Media preparation stopped unexpectedly")
    finally:
        if process.is_alive():
            process.terminate()
        await asyncio.to_thread(process.join, 2)
        if process.is_alive():
            process.kill()
            await asyncio.to_thread(process.join)
        receive.close()
