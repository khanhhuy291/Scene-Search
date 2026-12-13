"""Read-only product help and optional query suggestions."""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, status
from loguru import logger

from api.deps import get_current_user_optional, require_engineer_or_admin
from core.tracer import record_request, update_trace
from db.models.review import User
from schemas.chat import ChatRequest, ChatResponse, SceneChatRequest, SceneChatResponse
from services.chat_agent import get_chat_agent
from services.scene_chat import review_scene

router = APIRouter(prefix="/chat", tags=["chat"])


@router.post("/scene", response_model=SceneChatResponse, summary="Analyze a published scene")
async def chat_about_scene(
    request: SceneChatRequest, _: User = Depends(require_engineer_or_admin)
) -> SceneChatResponse:
    try:
        result = await review_scene(request)
    except Exception as exc:
        logger.error("Scene review error: {}", type(exc).__name__)
        raise HTTPException(status_code=503, detail="Scene details are temporarily unavailable.") from exc
    if result is None:
        raise HTTPException(status_code=404, detail="This scene is unavailable. Choose a current search result.")
    return result


@router.post("", response_model=ChatResponse, summary="SceneSearch help assistant")
async def chat_with_agent(
    request: ChatRequest, user: User | None = Depends(get_current_user_optional)
) -> ChatResponse:
    """Ground answers in reviewed guidance and authorized read-only status."""
    with record_request(request.message, "chat", "help_assistant"):
        try:
            agent = get_chat_agent()
            response = await agent.chat(request, role=user.role if user else None)
            degraded = bool(
                response.fallback_reason
                or (response.runtime_status and response.runtime_status.unavailable)
            )
            update_trace(
                status="fallback_429"
                if response.fallback_reason == "rate_limit"
                else "degraded"
                if degraded
                else "ok",
                fallback_reason=response.fallback_reason,
                response_mode=response.response_mode,
            )
            return response
        except Exception as exc:
            logger.error("Help assistant error: {}", type(exc).__name__)
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="Trợ lý đang tạm thời không khả dụng. Bạn vui lòng thử lại.",
            ) from exc
