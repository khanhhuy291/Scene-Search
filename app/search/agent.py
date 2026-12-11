"""Plan a search, retrieve published chunks, and verify a shared observed instant."""

import json
from collections.abc import Awaitable, Callable
from typing import TypedDict

import httpx
from langgraph.graph import END, START, StateGraph

from core.config import get_settings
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
        "Use unresolved with the original condition text for counts, spatial or temporal "
        "relations, actions, disjunctions, and duration-wide claims. Preserve every qualifier. "
        "For example: two buses -> present bus AND unresolved 'two buses'. "
        "Do not invent constraints. Use a concise visual retrieval query."
    )
    try:
        async with httpx.AsyncClient(timeout=max(settings.timeout, 60.0)) as client:
            response = await client.post(
                settings.base_url.rstrip("/") + "/chat/completions",
                headers=headers,
                json={
                    "model": settings.model,
                    "temperature": 0,
                    "response_format": {"type": "json_object"},
                    "messages": [
                        {"role": "system", "content": prompt},
                        {"role": "user", "content": query},
                    ],
                },
            )
            response.raise_for_status()
            return QueryPlan.model_validate_json(
                response.json()["choices"][0]["message"]["content"]
            )
    except (httpx.HTTPError, ValueError, KeyError, IndexError, TypeError) as exc:
        raise PlannerUnavailable(
            "Agent query planner is unavailable or returned an invalid plan"
        ) from exc


def verify(plan: QueryPlan, observations: list[SceneObservation]) -> ChunkEvidence:
    def verdict(observation):
        checks = []
        for condition in plan.conditions:
            status = "unknown"
            if observation and condition.kind != "unresolved":
                positive = condition.concept in observation.present_concepts
                negative = condition.concept in observation.absent_concepts
                if positive or negative:
                    status = (
                        "supported" if positive == (condition.kind == "present") else "contradicted"
                    )
            checks.append(ConditionEvidence(condition=condition, status=status))
        states = {check.status for check in checks}
        return ChunkEvidence(
            status="contradicted"
            if "contradicted" in states
            else "unknown"
            if "unknown" in states
            else "supported",
            timestamp_ms=observation.timestamp_ms if observation else None,
            frame_index=observation.frame_index if observation else None,
            conditions=checks,
        )

    # The verdict describes the best sampled instant. Incomplete coverage keeps
    # a chunk eligible as unknown if all successful observations contradict it.
    candidates = []
    incomplete = False
    for observation in observations:
        if observation.status == "success":
            candidates.append(verdict(observation))
        else:
            incomplete = True
    if not candidates or incomplete:
        candidates.append(verdict(None))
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
