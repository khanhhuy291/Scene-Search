"""Plan a search, retrieve published chunks, and verify a shared observed instant."""

import json
from collections.abc import Awaitable, Callable
from typing import TypedDict

import httpx
from langgraph.graph import END, START, StateGraph
from loguru import logger

from core.config import get_settings
from schemas.scene_evidence import SceneEvidence, SceneObservation
from core.tracer import trace_span, trace_stage
from schemas.scene_evidence import SceneObservation
from schemas.search_plan import ChunkEvidence, ConditionEvidence, QueryPlan
from search.engine import ChunkCandidates, PlannerUnavailable
from search.query import concept_names


@trace_stage("Plan search query", "llm")
async def plan_query(query: str) -> QueryPlan:
    settings = get_settings().llm
    headers = {}
    if settings.api_key:
        headers["Authorization"] = f"Bearer {settings.api_key.get_secret_value()}"
    prompt = (
        "Convert the user's scene description into a retrieval_query and ALL its mandatory "
        "conditions. Return only a JSON object, following this schema: "
        + json.dumps(QueryPlan.model_json_schema())
        + ". Use present/absent only for concepts observable together at one instant. "
        "Canonical concept names: " + ", ".join(concept_names()) + ". "
        "Use count with canonical object concept and minimum_count only for an explicit minimum number. "
        "Use spatial with a concise English phrase describing a spatial relation at one instant. "
        "Use temporal with a concise English phrase describing the complete ordered events and scope chunk. "
        "Use absent with scope instant only for absence at an instant, and scope chunk for throughout. "
        "Use unresolved for unsupported qualifiers, exact counts, disjunctions and ambiguity. "
        "Do not require every event entity present at one instant when the query describes a sequence. "
        "Preserve every qualifier. "
        "Do not invent constraints. Use a concise visual retrieval query."
    )
    try:
        async with httpx.AsyncClient(timeout=max(settings.timeout, 60.0)) as client:
            payload = {
                "model": settings.model,
                "temperature": 0,
                "response_format": {"type": "json_object"},
                "messages": [
                    {"role": "system", "content": prompt},
                    {"role": "user", "content": query},
                ],
            }
            for attempt in range(2):
                try:
                    response = await client.post(
                        settings.base_url.rstrip("/") + "/chat/completions",
                        headers=headers,
                        json=payload,
                    )
                    break
                except httpx.TimeoutException:
                    if attempt:
                        raise
                    logger.warning("Search planner timed out; retrying once")
            response.raise_for_status()
            return QueryPlan.model_validate_json(
                response.json()["choices"][0]["message"]["content"]
            )
    except (httpx.HTTPError, ValueError, KeyError, IndexError, TypeError) as exc:
        if isinstance(exc, httpx.HTTPStatusError):
            logger.warning("Search planner provider returned HTTP {}", exc.response.status_code)
        else:
            logger.warning("Search planner failed: {}", type(exc).__name__)
        raise PlannerUnavailable(
            "Agent query planner is unavailable or returned an invalid plan"
        ) from exc


def verify(
    plan: QueryPlan, observations: list[SceneObservation], scene: SceneEvidence | None = None
) -> ChunkEvidence:
    """Evaluate instant conditions together and retain temporal evidence separately."""
    import re

    def phrase_matches(phrase: str, text: str) -> bool:
        # A full phrase match is intentionally conservative for free-text VLM evidence.
        def normalize(value):
            return re.sub(r"[^\w]+", " ", value.casefold()).strip()

        phrase, text = normalize(phrase), normalize(text)
        return bool(phrase and re.search(r"(?<!\w)" + re.escape(phrase) + r"(?!\w)", text))

    def evaluate(condition, observation):
        if condition.scope == "chunk" and condition.kind != "temporal":
            return ConditionEvidence(condition=condition, status="unknown")
        if condition.kind == "temporal":
            for event in scene.temporal_observations if scene else []:
                if phrase_matches(condition.concept, event.description):
                    return ConditionEvidence(
                        condition=condition,
                        status="supported",
                        frame_indices=event.frame_indices,
                        timestamps_ms=event.timestamps_ms,
                        evidence_text=event.description,
                    )
            return ConditionEvidence(condition=condition, status="unknown")
        if not observation or observation.status != "success":
            return ConditionEvidence(condition=condition, status="unknown")
        status = "unknown"
        if condition.kind in ("present", "absent"):
            positive = condition.concept in observation.present_concepts
            negative = condition.concept in observation.absent_concepts
            if positive or negative:
                status = (
                    "supported" if positive == (condition.kind == "present") else "contradicted"
                )
        elif condition.kind == "count" and condition.minimum_count is not None:
            count = observation.object_counts.get(condition.concept)
            if count is not None and count >= condition.minimum_count:
                status = "supported"
        elif condition.kind == "spatial" and phrase_matches(condition.concept, observation.caption):
            status = "supported"
        return ConditionEvidence(
            condition=condition,
            status=status,
            frame_indices=[observation.frame_index] if status != "unknown" else [],
            timestamps_ms=[observation.timestamp_ms] if status != "unknown" else [],
            evidence_text=observation.caption
            if status == "supported" and condition.kind == "spatial"
            else None,
        )

    candidates = []
    for observation in [o for o in observations if o.status == "success"] + [None]:
        checks = [evaluate(condition, observation) for condition in plan.conditions]
        states = {check.status for check in checks}
        status = (
            "contradicted"
            if "contradicted" in states
            else "unknown"
            if "unknown" in states
            else "supported"
        )
        candidates.append(
            ChunkEvidence(
                status=status,
                timestamp_ms=observation.timestamp_ms if observation else None,
                frame_index=observation.frame_index if observation else None,
                conditions=checks,
            )
        )
    priority = {"supported": 2, "unknown": 1, "contradicted": 0}
    return max(
        candidates,
        key=lambda v: (
            priority[v.status],
            sum(check.status == "supported" for check in v.conditions),
        ),
    )


class AgentState(TypedDict, total=False):
    query: str
    plan: QueryPlan
    chunks: ChunkCandidates
    evidence: dict[str, ChunkEvidence]


async def run_agent(query: str, retrieve: Callable[[str], Awaitable[ChunkCandidates]]):
    async def plan_node(state: AgentState):
        return {"plan": await plan_query(state["query"])}

    async def retrieve_node(state: AgentState):
        return {"chunks": await retrieve(state["plan"].retrieval_query)}

    def verify_node(state: AgentState):
        evidence = {}
        for key, frame in state["chunks"].frames.items():
            observations = frame.evidence.observations if frame.evidence else []
            evidence[key] = verify(state["plan"], observations, frame.evidence)
        return {"evidence": evidence}
        with trace_span("Verify scene evidence", "ranking"):
            evidence = {}
            for key, frame in state["chunks"].frames.items():
                observations = frame.evidence.observations if frame.evidence else []
                evidence[key] = verify(state["plan"], observations)
            return {"evidence": evidence}

    graph = StateGraph(AgentState)
    graph.add_node("planner", plan_node)
    graph.add_node("retrieve", retrieve_node)
    graph.add_node("verify", verify_node)
    graph.add_edge(START, "planner")
    graph.add_edge("planner", "retrieve")
    graph.add_edge("retrieve", "verify")
    graph.add_edge("verify", END)
    result = await graph.compile().ainvoke({"query": query})
    return result["plan"], result["chunks"], result["evidence"]
