"""Validate VLM captions and evidence against the supplied frame sequence."""

from __future__ import annotations

import asyncio
import base64
import io
import json
import time
from collections import deque
from collections.abc import Sequence
from typing import Any

import httpx
from loguru import logger
from PIL import Image
from pydantic import ValidationError

from core.config import Settings, get_settings
from core.ingestion import SEQUENCE_METADATA_PROMPT_VERSION
from pipelines.common.context import drain_pipeline_tasks, run_pipeline_thread
from pipelines.common.metadata import VLMSequenceResponse, VLMSequenceResult, unknown_metadata
from pipelines.common.types import FrameRecord, SceneRecord
from pipelines.ingestion.scene_metadata import aggregate_observations, observation_from_data

VLM_METADATA_PROMPT = """Analyze the supplied chronological, privacy-processed dashcam images.
Return one JSON object containing a caption for the chunk, observations for EACH
supplied frame, and temporal_observations. Copy frame_index and absolute timestamp_ms
exactly from the input. Describe only what the supplied images support.
Keep objects, attributes, and concept evidence scoped to their individual frames.
Use singular object class names, e.g. car, truck, bus, person, motorcycle, bicycle.
Only put explicitly observed positive counts in object_counts; use null or omit
the count when unknown. Do not infer counts from traffic density or object presence.
Every observation MUST contain a nested metadata object with a non-empty caption.
Every metadata object MUST contain scene with ALL eight required attributes:
scene_type, road_type, weather, time_of_day, lighting, road_surface, visibility,
traffic_density. Assess these from each image, not just in the caption.
Use the schema enums. When visible, nighttime means time_of_day=night; a residential
street means scene_type=residential. Use unknown only for attributes that cannot
be determined from the image. Darkness alone does not establish the weather.
The caption and structured attributes must agree about clearly visible facts.
metadata.traffic maps object class names to density strings, for example
{"car": "medium", "person": "low"}; never use booleans or density names as keys.
Single-frame shape (copy actual frame references; assess attributes from the image,
do not copy example facts or unknown values):
{"caption":"A residential street at night.","observations":[{"frame_index":0,"timestamp_ms":0,
"metadata":{"caption":"A residential street at night.","scene":{"scene_type":"residential",
"road_type":"residential","weather":"unknown","time_of_day":"night",
"lighting":"artificial","road_surface":"unknown","visibility":"unknown",
"traffic_density":"unknown"},"traffic":{}},"objects":[],"object_counts":{}}],
"temporal_observations":[]}
Uncertain concepts belong in unknown_concepts, not absent_concepts. Not seeing an
object in selected frames does not prove absence throughout the chunk.
Use unknown/null for uncertain attributes. Never combine an object in one image
with an attribute of another object in another image.
Temporal descriptions are VLM inferences, NOT tracking evidence. Each must cite at
least two supplied frame_indices with their exact timestamps_ms in chronological
order. With only one image return no temporal_observations. Do not fabricate tracks,
speeds, trajectories, or observations between the supplied timestamps.
Return ONLY valid JSON matching this schema, without markdown:
""" + json.dumps(VLMSequenceResponse.model_json_schema(), sort_keys=True)


def _parse_json_dict(text: str) -> dict[str, Any] | None:
    """Accept provider JSON wrapped in markdown or surrounding text."""
    if not text:
        return None
    cleaned = text.strip()
    try:
        data = json.loads(cleaned)
        if isinstance(data, dict):
            return data
    except Exception:
        pass

    if "```" in cleaned:
        for block in cleaned.split("```"):
            candidate = block.strip()
            if candidate.startswith("json"):
                candidate = candidate[4:].strip()
            try:
                data = json.loads(candidate)
                if isinstance(data, dict):
                    return data
            except Exception:
                pass

    start_idx = cleaned.find("{")
    while start_idx != -1:
        depth = 0
        for i in range(start_idx, len(cleaned)):
            if cleaned[i] == "{":
                depth += 1
            elif cleaned[i] == "}":
                depth -= 1
                if depth == 0:
                    try:
                        data = json.loads(cleaned[start_idx : i + 1])
                        if isinstance(data, dict):
                            return data
                    except Exception:
                        pass
                    break
        start_idx = cleaned.find("{", start_idx + 1)

    return None


def _image_to_data_url(image: Image.Image, max_edge: int = 480) -> str:
    with image.convert("RGB") as img, io.BytesIO() as buf:
        img.thumbnail((max_edge, max_edge), Image.Resampling.BILINEAR)
        img.save(buf, format="JPEG", quality=80, optimize=True)
        b64 = base64.b64encode(buf.getvalue()).decode("ascii")
    return f"data:image/jpeg;base64,{b64}"


def _fallback_metadata(
    objects: list[str], time_sec: float, *, status: str = "failed", reason: str = "vlm_unavailable"
) -> dict[str, Any]:
    return unknown_metadata(
        objects, status=status, reason=reason, timestamp_ms=round(time_sec * 1000)
    )


def _sequence_metadata(
    context: dict[str, Any],
    result: VLMSequenceResult | None,
    *,
    status: str = "failed",
    reason: str = "vlm_unavailable",
    model: str | None = None,
) -> dict[str, Any]:
    references = dict(context["references"])
    returned = (
        {observation.frame_index: observation for observation in result.observations}
        if result
        else {}
    )
    if any(
        references.get(index) != observation.timestamp_ms for index, observation in returned.items()
    ):
        raise ValueError("VLM returned an observation outside the supplied frame references")
    observations = []
    for frame_index, timestamp_ms in context["references"]:
        observation = returned.get(frame_index)
        data = (
            observation.model_dump(exclude={"frame_index", "timestamp_ms"})
            if observation
            else _fallback_metadata(
                [],
                timestamp_ms / 1000,
                status=status,
                reason="observation_missing" if result else reason,
            )
        )
        if observation is not None:
            data["enrichment"] = {
                "status": "success",
                "source": "vlm_sequence",
                "model": model,
                "timestamp_ms": timestamp_ms,
                "prompt_version": SEQUENCE_METADATA_PROMPT_VERSION,
            }
        observations.append(observation_from_data(frame_index, timestamp_ms, data))
    representative_index, representative_ms = context["representative"]
    complete = all(observation.status == "success" for observation in observations)
    return aggregate_observations(
        observations,
        sampled_count=context["sampled_count"],
        representative_frame_index=representative_index,
        representative_timestamp_ms=representative_ms,
        sequence_caption=result.caption if result and complete else None,
        temporal_observations=result.temporal_observations if result else None,
    )


def _sequence_payload(
    scene: SceneRecord, selected: list[FrameRecord], settings: Settings
) -> dict[str, Any]:
    content: list[dict[str, Any]] = [
        {
            "type": "text",
            "text": json.dumps(
                {
                    "video_id": scene.video_id,
                    "start_ms": scene.start_ms,
                    "end_ms": scene.end_ms,
                    "interval": "instant"
                    if scene.start_ms == scene.end_ms
                    else "[start_ms, end_ms)",
                    "prompt_version": SEQUENCE_METADATA_PROMPT_VERSION,
                },
                sort_keys=True,
            ),
        }
    ]
    for frame in selected:
        if frame.display_image is None:
            raise ValueError("VLM request requires a privacy derivative")
        content.append(
            {
                "type": "text",
                "text": json.dumps(
                    {
                        "frame_index": frame.frame_index,
                        "timestamp_ms": frame.timestamp_ms,
                        "offset_ms": frame.timestamp_ms - scene.start_ms,
                    },
                    sort_keys=True,
                ),
            }
        )
        content.append(
            {"type": "image_url", "image_url": {"url": _image_to_data_url(frame.display_image)}}
        )
    return {
        "model": settings.llm.model,
        "messages": [
            {"role": "system", "content": VLM_METADATA_PROMPT},
            {"role": "user", "content": content},
        ],
        "temperature": 0.1,
        "max_tokens": settings.video.vlm_max_tokens,
        "response_format": {
            "type": "json_schema",
            "json_schema": {
                "name": "scene_sequence",
                "schema": VLMSequenceResponse.model_json_schema(),
            },
        },
        # Nemotron 3.5 Super VL can spend its token budget on reasoning and
        # return null `message.content` unless thinking is explicitly disabled.
        "chat_template_kwargs": {"enable_thinking": False},
    }


def _schema_not_supported(response: httpx.Response) -> bool:
    """Only fall back on an explicit rejection of structured output support."""
    if response.status_code not in (400, 422):
        return False
    detail = response.text.lower()
    return any(name in detail for name in ("response_format", "json_schema")) and any(
        marker in detail
        for marker in (
            "not supported",
            "unsupported",
            "not support",
            "unknown parameter",
            "unrecognized",
        )
    )


def _repair_payload(payload: dict[str, Any], text: str | None, error: ValueError) -> None:
    if isinstance(error, ValidationError):
        errors = error.errors(include_url=False, include_context=False, include_input=False)
        detail = json.dumps(errors[:12])
    else:
        detail = str(error)[:2000]
    # Replace the previous repair exchange instead of growing the history each attempt.
    payload["messages"] = payload["messages"][:2] + [
        {"role": "assistant", "content": (text or "")[:24000] or "No JSON returned."},
        {
            "role": "user",
            "content": "Your previous output failed validation: "
            + detail
            + "\nReturn the complete corrected JSON matching the schema. Use the original images "
            "and exact frame references. Do not invent evidence to satisfy validation. "
            "Keep captions concise and omit optional unknown fields.",
        },
    ]


def _validated_selection(scene: SceneRecord, settings: Settings) -> list[FrameRecord]:
    selected = scene.vlm_candidates or [scene.representative_frame or scene.keyframes[0]]
    if len(selected) > settings.video.vlm_max_frames or len(
        {f.frame_index for f in selected}
    ) != len(selected):
        raise ValueError("Invalid VLM candidate selection")
    selected = sorted(selected, key=lambda frame: (frame.timestamp_ms, frame.frame_index))
    if any(right.timestamp_ms <= left.timestamp_ms for left, right in zip(selected, selected[1:])):
        raise ValueError("VLM candidates must have strictly increasing timestamps")
    if scene.representative_frame is not None and not any(
        frame.frame_index == scene.representative_frame.frame_index
        and frame.timestamp_ms == scene.representative_frame.timestamp_ms
        for frame in selected
    ):
        raise ValueError("VLM selection must include the representative reference")
    instant = len(selected) == 1 and scene.start_ms == scene.end_ms == selected[0].timestamp_ms
    if not instant and any(
        not scene.start_ms <= frame.timestamp_ms < scene.end_ms for frame in selected
    ):
        raise ValueError("VLM candidate timestamp is outside the chunk")
    return selected


def prepare_scene_vlm_request(
    scene: SceneRecord, settings: Settings, *, configured: bool = True
) -> tuple[dict[str, Any] | None, dict[str, Any]]:
    selected = _validated_selection(scene, settings)
    representative = scene.representative_frame or selected[0]
    context = {
        "scene_id": scene.scene_id,
        "references": tuple((f.frame_index, f.timestamp_ms) for f in selected),
        "representative": (representative.frame_index, representative.timestamp_ms),
        "sampled_count": scene.metadata.get("sampled_frame_count"),
        "status": "failed",
        "reason": "privacy_not_verified",
    }
    if any(f.privacy_status != "verified" or f.display_image is None for f in selected):
        return None, context
    if not configured or settings.llm.api_key is None:
        context.update(status="not_configured", reason="api_key_missing")
        return None, context
    return _sequence_payload(scene, selected, settings), context


async def request_scene_vlm_metadata(
    payload: dict[str, Any] | None,
    context: dict[str, Any],
    *,
    client: httpx.AsyncClient | None,
    settings: Settings,
    schema_unsupported: set[tuple[str, str]],
    schema_supported: set[tuple[str, str]],
    progress=None,
    event_only: bool = False,
) -> dict[str, Any]:
    """The caller bounds admission; this coroutine never reads frame pixels."""
    started = time.perf_counter()
    request_count = 0
    if payload is None or client is None:
        return {
            "data": _sequence_metadata(
                context, None, status=context["status"], reason=context["reason"]
            ),
            "request_count": 0,
            "duration_ms": 0.0,
        }
    api_key = settings.llm.api_key
    url = f"{str(settings.llm.base_url).rstrip('/')}/chat/completions"
    provider = (url, settings.llm.model)
    failure_reason = "vlm_unavailable"
    for attempt in range(settings.video.vlm_attempts_per_request):
        if progress is not None and hasattr(progress, "observe"):
            progress.observe(
                "vlm",
                message="Requesting captions and metadata",
                vlm_attempt=attempt + 1,
                vlm_max_attempts=settings.video.vlm_attempts_per_request,
                vlm_timeout_s=settings.video.vlm_timeout_s,
                vlm_model=settings.llm.model,
                vlm_selected_frames=len(context["references"]),
                chunk_id=context["scene_id"],
                **({"transition": False} if event_only else {}),
            )
        text = None
        if provider in schema_unsupported:
            payload.pop("response_format", None)
        try:
            request_count += 1
            response = await client.post(
                url,
                headers={
                    "Authorization": f"Bearer {api_key.get_secret_value()}",
                    "Content-Type": "application/json",
                },
                json=payload,
            )
            if "response_format" in payload and _schema_not_supported(response):
                schema_unsupported.add(provider)
                payload.pop("response_format")
                failure_reason = "structured_output_unsupported"
                logger.warning(
                    "VLM provider rejected JSON schema for model {}; using prompt validation",
                    settings.llm.model,
                )
                continue
            response.raise_for_status()
            schema_supported.add(provider)
            failure_reason = "invalid_response"
            choices = response.json().get("choices") or []
            text = (choices[0].get("message") or {}).get("content") if choices else None
            if text is not None and not isinstance(text, str):
                text = None
            if choices and choices[0].get("finish_reason") == "length":
                failure_reason = "output_truncated"
                raise ValueError("VLM output hit max_tokens; return a more concise complete JSON")
            failure_reason = "invalid_json"
            parsed = _parse_json_dict(text or "")
            if parsed is None:
                raise ValueError("VLM returned no JSON sequence response")
            failure_reason = "schema_validation_failed"
            result = VLMSequenceResponse.model_validate(parsed)
            failure_reason = "evidence_validation_failed"
            data = _sequence_metadata(context, result, model=settings.llm.model)
            return {
                "data": data,
                "request_count": request_count,
                "duration_ms": (time.perf_counter() - started) * 1000,
            }
        except Exception as exc:
            retryable = True
            delay = 0.5
            if isinstance(exc, httpx.HTTPStatusError):
                code = exc.response.status_code
                failure_reason = "rate_limited" if code == 429 else "http_error"
                retryable = code in (408, 429) or code >= 500
                delay = 1 + attempt
            elif isinstance(exc, httpx.TimeoutException):
                failure_reason = "timeout"
            elif isinstance(exc, httpx.RequestError):
                failure_reason = "connection_error"
            elif isinstance(exc, ValueError):
                _repair_payload(payload, text, exc)
            else:
                failure_reason = "invalid_response"
            logger.warning(
                "VLM sequence failed for chunk {} (attempt {}, reason {}): {}",
                context["scene_id"],
                attempt + 1,
                failure_reason,
                type(exc).__name__,
            )
            if progress is not None and hasattr(progress, "observe"):
                progress.observe(
                    "vlm",
                    message="VLM request failed",
                    vlm_attempt=attempt + 1,
                    vlm_reason=failure_reason,
                    chunk_id=context["scene_id"],
                    **({"transition": False} if event_only else {}),
                    will_retry=retryable and attempt + 1 < settings.video.vlm_attempts_per_request,
                )
            if not retryable:
                break
            if attempt + 1 < settings.video.vlm_attempts_per_request:
                await asyncio.sleep(delay)
    data = _sequence_metadata(context, None, reason=failure_reason)
    data["enrichment"]["reason"] = failure_reason
    return {
        "data": data,
        "request_count": request_count,
        "duration_ms": (time.perf_counter() - started) * 1000,
    }


async def extract_scene_vlm_metadata(
    scenes: Sequence[SceneRecord],
    *,
    settings: Settings | None = None,
    schema_unsupported: set[tuple[str, str]] | None = None,
    client: httpx.AsyncClient | None = None,
    progress=None,
) -> None:
    """Analyze each chunk as one timestamped image sequence with scoped evidence."""
    settings = settings or get_settings()
    video = settings.video
    llm = settings.llm
    # Invalid batches must fail before any external request, as before.
    for scene in scenes:
        _validated_selection(scene, settings)
    schema_unsupported = schema_unsupported if schema_unsupported is not None else set()
    schema_supported: set[tuple[str, str]] = set()
    provider = (f"{str(llm.base_url).rstrip('/')}/chat/completions", llm.model)

    async def analyze(client):
        pending = deque()

        async def finalize():
            scene, task = pending[0]
            result = await asyncio.shield(task)
            scene.metadata.update(
                vlm_data=result["data"], vlm_request_count=result["request_count"]
            )
            pending.popleft()

        try:
            for scene in scenes:
                limit = (
                    video.vlm_concurrency
                    if provider in schema_supported or provider in schema_unsupported
                    else 1
                )
                if len(pending) >= limit:
                    await finalize()
                payload, context = await run_pipeline_thread(
                    prepare_scene_vlm_request,
                    scene,
                    settings,
                    configured=client is not None,
                    cancel_tasks=[task for _, task in pending],
                )
                task = asyncio.create_task(
                    request_scene_vlm_metadata(
                        payload,
                        context,
                        client=client,
                        settings=settings,
                        schema_unsupported=schema_unsupported,
                        schema_supported=schema_supported,
                        progress=progress,
                    ),
                    name=f"vlm:{scene.scene_id}",
                )
                pending.append((scene, task))
                del payload, context
            while pending:
                await finalize()
        except BaseException:
            for _, task in pending:
                task.cancel()
            await drain_pipeline_tasks([task for _, task in pending])
            raise

    if client is not None:
        await analyze(client)
    elif llm.api_key and llm.api_key.get_secret_value():
        async with httpx.AsyncClient(timeout=video.vlm_timeout_s) as owned_client:
            await analyze(owned_client)
    else:
        await analyze(None)


__all__ = ["extract_scene_vlm_metadata", "prepare_scene_vlm_request", "request_scene_vlm_metadata"]
