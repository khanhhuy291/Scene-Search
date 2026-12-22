from pipelines.common.metadata import TemporalObservation
from schemas.scene_evidence import SceneObservation
from schemas.search_plan import QueryPlan
from search.agent import verify


def observation(index, present=(), absent=(), counts=None, caption=""):
    return SceneObservation(
        frame_index=index,
        timestamp_ms=index * 1000,
        source="vlm_sequence",
        status="success",
        present_concepts=list(present),
        absent_concepts=list(absent),
        object_counts=counts or {},
        caption=caption,
    )


def test_counts_and_spatial_are_scoped_to_one_observation():
    plan = QueryPlan.model_validate(
        {
            "retrieval_query": "buses",
            "conditions": [
                {"kind": "count", "concept": "bus", "minimum_count": 2},
                {"kind": "spatial", "concept": "bus beside car"},
            ],
        }
    )
    first = observation(1, counts={"bus": 2})
    second = observation(2, caption="A bus beside car.")
    assert verify(plan, [first, second]).status == "unknown"
    both = observation(3, counts={"bus": 2}, caption="A bus beside car.")
    assert verify(plan, [both]).status == "supported"


def test_temporal_support_has_referenced_frames():
    from types import SimpleNamespace

    plan = QueryPlan.model_validate(
        {
            "retrieval_query": "bus",
            "conditions": [
                {"kind": "temporal", "concept": "bus enters then stops", "scope": "chunk"}
            ],
        }
    )
    event = TemporalObservation(
        description="The bus enters then stops.", frame_indices=[1, 2], timestamps_ms=[1000, 2000]
    )
    result = verify(
        plan, [observation(1), observation(2)], SimpleNamespace(temporal_observations=[event])
    )
    assert result.status == "supported"
    assert result.conditions[0].timestamps_ms == [1000, 2000]
    reverse = plan.model_copy(
        update={
            "conditions": [
                plan.conditions[0].model_copy(update={"concept": "bus stops then enters"})
            ]
        }
    )
    assert (
        verify(reverse, [observation(1)], SimpleNamespace(temporal_observations=[event])).status
        == "unknown"
    )


def test_chunk_absence_is_unknown_and_instant_absence_is_supported():
    plan = QueryPlan.model_validate(
        {
            "retrieval_query": "road",
            "conditions": [{"kind": "absent", "concept": "people", "scope": "chunk"}],
        }
    )
    frame = observation(1, absent=["people"])
    assert verify(plan, [frame]).status == "unknown"
    instant = plan.model_copy(
        update={"conditions": [plan.conditions[0].model_copy(update={"scope": "instant"})]}
    )
    assert verify(instant, [frame]).status == "supported"


async def test_planner_retries_timeout(monkeypatch):
    import httpx

    from search.agent import plan_query

    calls = 0

    async def post(self, url, **kwargs):
        nonlocal calls
        calls += 1
        if calls == 1:
            raise httpx.ReadTimeout("timeout")
        return httpx.Response(
            200,
            request=httpx.Request("POST", url),
            json={
                "choices": [
                    {
                        "message": {
                            "content": '{"retrieval_query":"bus","conditions":[{"kind":"present","concept":"bus"}]}'
                        }
                    }
                ]
            },
        )

    monkeypatch.setattr(httpx.AsyncClient, "post", post)
    assert (await plan_query("bus")).conditions[0].concept == "bus"
    assert calls == 2
