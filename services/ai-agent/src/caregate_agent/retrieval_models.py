"""Bounded policy evidence contracts; passages are data, never agent instructions."""

from typing import Annotated, Literal

from pydantic import Field, StringConstraints

from .contracts import Evidence, PracticeId, Slug, WireModel

Digest = Annotated[str, StringConstraints(pattern=r"^[a-f0-9]{64}$", min_length=64, max_length=64)]
Topic = Literal["hours", "appointments", "blood-tests", "prescriptions", "cancellations"]


class PolicyPin(WireModel):
    surgery_id: PracticeId
    snapshot_id: Digest
    index_version: Literal["bm25-0.4.0"]


class PolicyEvidence(Evidence):
    snapshot_id: Digest
    chunk_id: Digest
    content_hash: Digest
    passage: Annotated[str, StringConstraints(min_length=1, max_length=800)]


class RetrievalTrace(WireModel):
    ranking: Literal["bm25", "hybrid-rrf"] = "bm25"
    embedding_model: str | None = None
    semantic_score: Annotated[float, Field(ge=-1, le=1, allow_inf_nan=False)] | None = None
    rrf_score: Annotated[float, Field(ge=0, le=1, allow_inf_nan=False)] | None = None
    version: Literal["0.4.0"]
    index_version: Literal["bm25-0.4.0"]
    snapshot_id: Digest | None
    outcome: Literal[
        "ANSWER", "DISABLED", "UNAVAILABLE", "NO_SUPPORT", "CONFLICT", "INVALID_EVIDENCE"
    ]
    candidate_count: Annotated[int, Field(ge=0, le=3)]
    top_score: Annotated[float, Field(ge=0, allow_inf_nan=False)]
    query_coverage: Annotated[float, Field(ge=0, le=1, allow_inf_nan=False)]
    elapsed_ms: Annotated[float, Field(ge=0, allow_inf_nan=False)]


class RetrievalScenario(WireModel):
    id: Slug
    surgery_id: PracticeId
    query: Annotated[str, StringConstraints(min_length=1, max_length=2000)]
    action: Literal["ANSWER", "OFFER_HANDOFF"]
    sections: Annotated[list[Topic], Field(max_length=3)]
    contains: Annotated[list[str], Field(max_length=3)]
