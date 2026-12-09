"""User metadata filters for the current chunk collection."""

import pytest

from search.points import build_filter


def test_no_constraints_produce_no_filter() -> None:
    # A filter with an empty must clause is not the same as no filter, and
    # passing one would needlessly constrain the search.
    assert build_filter() is None


def test_single_constraint_produces_one_condition() -> None:
    qdrant_filter = build_filter(weather=["rainy"])
    assert qdrant_filter is not None
    assert len(qdrant_filter.must) == 1


def test_objects_all_becomes_one_condition_per_class() -> None:
    """Conjunction over an array field needs separate must entries.

    Qdrant's keyword match on an array is "contains any", so expressing
    "contains car AND contains person" as a single MatchAny would quietly widen
    the query into an OR.
    """

    qdrant_filter = build_filter(objects_all=["car", "person"])
    assert qdrant_filter is not None
    assert len(qdrant_filter.must) == 2


def test_objects_any_becomes_a_single_condition() -> None:
    qdrant_filter = build_filter(objects_any=["car", "person"])
    assert qdrant_filter is not None
    assert len(qdrant_filter.must) == 1


def test_time_range_matches_overlap_not_containment() -> None:
    """A segment straddling the window must still match.

    Requiring containment would drop exactly the results a time filter is meant
    to find: spans that begin before the window and end inside it.
    """

    qdrant_filter = build_filter(time_range_s=(5.0, 10.0))
    assert qdrant_filter is not None
    keys = {condition.key for condition in qdrant_filter.must}
    assert keys == {"ts_end_s", "ts_start_s"}
    by_key = {c.key: c for c in qdrant_filter.must}
    assert by_key["ts_end_s"].range.gte == 5.0
    assert by_key["ts_start_s"].range.lte == 10.0


def test_inverted_time_range_is_rejected() -> None:
    with pytest.raises(ValueError, match="after end"):
        build_filter(time_range_s=(10.0, 5.0))
