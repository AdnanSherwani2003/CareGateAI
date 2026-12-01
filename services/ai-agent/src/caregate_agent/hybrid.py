"""Practice-first RRF ranking. Semantic similarity cannot weaken lexical evidence guards."""

import os
import threading
from functools import lru_cache
from pathlib import Path
from typing import Protocol

import numpy as np
from numpy.typing import NDArray

from .contracts import Practice
from .paths import repository_root
from .policy_index import PolicySnapshot
from .retrieval import TOP_K, PolicyCatalog, PracticeIndex, RetrievalResult
from .retrieval_models import PolicyPin, RetrievalTrace


class Encoder(Protocol):
    model_id: str

    def encode(self, texts: list[str]) -> NDArray[np.float64]: ...


def reciprocal_rank_fusion(rankings: list[list[str]], k: int = 60) -> list[tuple[str, float]]:
    if k < 1:
        raise ValueError("Invalid RRF constant")
    scores: dict[str, float] = {}
    for ranking in rankings:
        if len(ranking) != len(set(ranking)):
            raise ValueError("Duplicate rank identity")
        for rank, identity in enumerate(ranking, 1):
            scores[identity] = scores.get(identity, 0) + 1 / (k + rank)
    return sorted(scores.items(), key=lambda row: (-row[1], row[0]))


class HybridPracticeIndex(PracticeIndex):
    def __init__(self, snapshot: PolicySnapshot, encoder: Encoder) -> None:
        super().__init__(snapshot)
        self.encoder = encoder
        self.vectors = encoder.encode([c.title + " " + c.text for c in self.snapshot.chunks])
        if (
            self.vectors.shape != (len(self.snapshot.chunks), 384)
            or not np.isfinite(self.vectors).all()
        ):
            raise ValueError("Invalid document vectors")
        self.semantic: list[float] = []
        self.lock = threading.Lock()

    def ranked(self, query: str, topics: set[str], terms: set[str]) -> list[tuple[float, str, int]]:
        sparse = super().ranked(query, topics, terms)
        vector = self.encoder.encode([query])
        if vector.shape != (1, 384) or not np.isfinite(vector).all():
            raise ValueError("Invalid query embedding")
        self.semantic = np.clip(self.vectors @ vector[0], -1, 1).tolist()
        # Only this verified practice snapshot was encoded; topic/support constraints remain exact.
        dense = sorted(
            [
                i
                for i, c in enumerate(self.snapshot.chunks)
                if c.section_id in topics and self.semantic[i] > 0
            ],
            key=lambda i: (-self.semantic[i], self.snapshot.chunks[i].chunk_id),
        )[:TOP_K]
        fused = reciprocal_rank_fusion(
            [[row[1] for row in sparse], [self.snapshot.chunks[i].chunk_id for i in dense]]
        )[:TOP_K]
        indices = {c.chunk_id: i for i, c in enumerate(self.snapshot.chunks)}
        return [(score, identity, indices[identity]) for identity, score in fused]

    def search(self, query: str) -> RetrievalResult:
        with self.lock:
            self.semantic = []
            result = super().search(query)
            # top_score is now the RRF score; its interpretation is explicit in ranking metadata.
            trace = RetrievalTrace.model_validate(
                {
                    **result.trace.model_dump(),
                    "ranking": "hybrid-rrf",
                    "embedding_model": self.encoder.model_id,
                    "semantic_score": max(self.semantic) if self.semantic else None,
                    "rrf_score": result.trace.top_score,
                }
            )
            return RetrievalResult(result.evidence, trace)


class HybridCatalog(PolicyCatalog):
    def __init__(self, root: Path, practices: list[Practice], encoder: Encoder) -> None:
        super().__init__(root, practices)
        self.encoder = encoder
        self.indexes: dict[tuple[str, str], HybridPracticeIndex] = {}

    def retrieve(self, surgery_id: str, pin: PolicyPin | None, query: str) -> RetrievalResult:
        try:
            if self._manifest().enabled and pin and pin.surgery_id == surgery_id:
                snapshot = self.snapshot(pin)
                key = (surgery_id, snapshot.snapshot_id)
                if key not in self.indexes:
                    self.indexes[key] = HybridPracticeIndex(snapshot, self.encoder)
                return self.indexes[key].search(query)
        except Exception:
            pass  # A missing/broken optional ranker retains the independently validated BM25 path.
        return super().retrieve(surgery_id, pin, query)


@lru_cache(maxsize=1)
def local_encoder() -> Encoder:
    from .embeddings import MiniLMEncoder

    return MiniLMEncoder(repository_root() / ".cache/models/minilm")


def runtime_catalog(root: Path, practices: list[Practice]) -> PolicyCatalog:
    if os.environ.get("CAREGATE_RETRIEVAL_MODE", "bm25") == "hybrid":
        try:
            return HybridCatalog(root, practices, local_encoder())
        except Exception:
            pass
    return PolicyCatalog(root, practices)
