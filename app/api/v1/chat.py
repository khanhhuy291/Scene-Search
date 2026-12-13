"""Read-only product help and optional query suggestions."""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, status
from loguru import logger

from api.deps import get_current_user_optional
from core.tracer import record_request, update_trace
from db.models.review import User
from schemas.chat import ChatRequest, ChatResponse
from services.chat_agent import get_chat_agent

router = APIRouter(prefix="/chat", tags=["chat"])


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
