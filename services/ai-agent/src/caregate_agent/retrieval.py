"""Practice-filtered BM25 and extractive, evidence-checked synthetic policy answers."""

import re
from dataclasses import dataclass
from pathlib import Path
from time import perf_counter

from rank_bm25 import BM25Okapi

from .contracts import Practice
from .policy_index import (
    INDEX_VERSION,
    CatalogManifest,
    PolicySnapshot,
    clean_content,
    passage_hash,
    verify_snapshot,
)
from .retrieval_models import PolicyEvidence, PolicyPin, RetrievalTrace
from .safety import normalize

TOP_K = 3
MIN_COVERAGE = 1.0
MAX_CONTEXT = 1400
STOP = set(
    "what when how where do does is are can could would you your i we the a an to for of and "
    "please tell me about at in it this that some my our practice demo procedure procedures "
    "policy policies process explain get make may with on".split()
)
ALIASES = {
    "opening": "open",
    "opens": "open",
    "close": "open",
    "closes": "open",
    "closing": "open",
    "hours": "hour",
    "appointments": "appointment",
    "requests": "request",
    "requesting": "request",
    "book": "appointment",
    "booking": "appointment",
    "prescriptions": "prescription",
    "refill": "prescription",
    "tests": "test",
    "cancellation": "cancel",
    "cancellations": "cancel",
    "cancelling": "cancel",
}
PATTERNS = {
    "hours": r"\b(?:hours?|open\w*|clos\w*)\b",
    "appointments": r"\b(?:appointments?|book\w*)\b",
    "blood-tests": r"\bblood\s*tests?\b",
    "prescriptions": r"\b(?:prescription\w*|refill)\b",
    "cancellations": r"\bcancel\w*\b",
}


def tokens(text: str) -> list[str]:
    return [ALIASES.get(w, w) for w in re.findall(r"[a-z0-9]+", normalize(text)) if w not in STOP]


def query_topics(text: str) -> set[str]:
    text = normalize(text)
    found = {topic for topic, pattern in PATTERNS.items() if re.search(pattern, text)}
    if "blood-tests" in found or "cancellations" in found:
        # A blood-test appointment or cancellation procedure is one policy topic.
        without = re.sub(
            r"blood\s*test appointment|cancel\w* (?:my |an |the )?appointment", "", text
        )
        if not re.search(PATTERNS["appointments"], without):
            found.discard("appointments")
    return found


@dataclass(frozen=True)
class RetrievalResult:
    evidence: tuple[PolicyEvidence, ...]
    trace: RetrievalTrace


class PracticeIndex:
    def __init__(self, snapshot: PolicySnapshot) -> None:
        self.snapshot = snapshot.model_copy(deep=True)
        self.corpus = [tokens(c.title + " " + c.text) for c in self.snapshot.chunks]
        if any(not row for row in self.corpus):
            raise ValueError("Empty policy tokens")
        self.bm25 = BM25Okapi(self.corpus, k1=1.5, b=0.75)

    def ranked(self, query: str, topics: set[str], terms: set[str]) -> list[tuple[float, str, int]]:
        scores = self.bm25.get_scores(sorted(terms))
        candidates = [
            (float(scores[i]), c.chunk_id, i)
            for i, c in enumerate(self.snapshot.chunks)
            if c.section_id in topics and float(scores[i]) > 0
        ]
        return sorted(candidates, key=lambda c: (-c[0], c[1]))[:TOP_K]

    def search(self, query: str) -> RetrievalResult:
        start = perf_counter()
        topics, terms = query_topics(query), set(tokens(query))
        evidence: tuple[PolicyEvidence, ...] = ()
        outcome = "NO_SUPPORT"
        score, coverage, count = 0.0, 0.0, 0
        # A query must be fully supported, not merely mention a known topic.
        if topics and terms:
            conflicting = False
            for topic in sorted(topics):
                variants = {c.text for c in self.snapshot.chunks if c.section_id == topic}
                if len(variants) > 1:
                    conflicting = True
            ranked = self.ranked(query, topics, terms)
            count = len(ranked)
            score = max([c[0] for c in ranked], default=0.0)
            supported = set().union(*(set(self.corpus[i]) for _, _, i in ranked))
            coverage = len(terms & supported) / len(terms)
            selected = [self.snapshot.chunks[i] for _, _, i in ranked]
            # One equivalent passage per topic, with all requested topics represented.
            unique = {c.section_id: c for c in reversed(selected)}
            if conflicting:
                outcome = "CONFLICT"
            elif topics == set(unique) and coverage >= MIN_COVERAGE:
                chosen = [unique[t] for t in sorted(unique)]
                if sum(len(c.text) for c in chosen) <= MAX_CONTEXT:
                    evidence = tuple(self.snapshot.evidence(c) for c in chosen)
                    outcome = "ANSWER"
        trace = RetrievalTrace.model_validate(
            {
                "version": "0.4.0",
                "index_version": INDEX_VERSION,
                "snapshot_id": self.snapshot.snapshot_id,
                "outcome": outcome,
                "candidate_count": count,
                "top_score": score,
                "query_coverage": coverage,
                "elapsed_ms": round((perf_counter() - start) * 1000, 3),
            }
        )
        return RetrievalResult(evidence, trace)


class PolicyCatalog:
    def __init__(self, root: Path, practices: list[Practice]) -> None:
        self.root, self.practices = root, practices

    def _manifest(self) -> CatalogManifest:
        path = self.root / "manifest.json"
        if path.stat().st_size > 65536:
            raise ValueError("Oversized policy manifest")
        manifest = CatalogManifest.model_validate_json(path.read_text(encoding="utf-8"))
        allowed = {p.surgery_id for p in self.practices}
        if not set(manifest.active).issubset(allowed) or not set(manifest.previous).issubset(
            allowed
        ):
            raise ValueError("Invalid manifest tenants")
        return manifest

    def snapshot(self, pin: PolicyPin) -> PolicySnapshot:
        # Validated digest, not a caller-supplied path. Archives remain available for pinned calls.
        pin = PolicyPin.model_validate(pin.model_dump())
        path = self.root / "snapshots" / f"{pin.snapshot_id}.json"
        if path.stat().st_size > 512000:
            raise ValueError("Oversized policy snapshot")
        snapshot = PolicySnapshot.model_validate_json(path.read_text(encoding="utf-8"))
        if snapshot.pin() != pin:
            raise ValueError("Snapshot tenant/hash mismatch")
        return verify_snapshot(snapshot, self.practices)

    def pin(self, surgery_id: str) -> PolicyPin | None:
        manifest = self._manifest()
        if not manifest.enabled or surgery_id not in manifest.active:
            return None
        pin = PolicyPin(
            surgery_id=surgery_id,
            snapshot_id=manifest.active[surgery_id],
            index_version=INDEX_VERSION,
        )
        self.snapshot(pin)
        return pin

    def retrieve(self, surgery_id: str, pin: PolicyPin | None, query: str) -> RetrievalResult:
        start = perf_counter()
        outcome = "UNAVAILABLE"
        try:
            manifest = self._manifest()
            if not manifest.enabled:
                outcome = "DISABLED"
            elif pin and pin.surgery_id == surgery_id:
                return PracticeIndex(self.snapshot(pin)).search(query)
        except (OSError, ValueError):
            pass
        trace = RetrievalTrace.model_validate(
            {
                "version": "0.4.0",
                "index_version": INDEX_VERSION,
                "snapshot_id": pin.snapshot_id if pin else None,
                "outcome": outcome,
                "candidate_count": 0,
                "top_score": 0.0,
                "query_coverage": 0.0,
                "elapsed_ms": round((perf_counter() - start) * 1000, 3),
            }
        )
        return RetrievalResult((), trace)

    def validate_evidence(
        self, surgery_id: str, pin: PolicyPin, evidence: list[PolicyEvidence]
    ) -> None:
        if pin.surgery_id != surgery_id or not 1 <= len(evidence) <= TOP_K:
            raise ValueError("Invalid evidence context")
        snapshot = self.snapshot(pin)
        permitted = {c.chunk_id: snapshot.evidence(c) for c in snapshot.chunks}
        if len({e.chunk_id for e in evidence}) != len(evidence):
            raise ValueError("Duplicate evidence")
        for ref in evidence:
            if permitted.get(ref.chunk_id) != ref or ref.content_hash != passage_hash(ref.passage):
                raise ValueError("Unverified policy evidence")
            clean_content(ref.passage)
        if sum(len(e.passage) for e in evidence) > MAX_CONTEXT:
            raise ValueError("Oversized policy context")

    def rollback(self) -> CatalogManifest:
        from .policy_index import atomic_json

        manifest = self._manifest()
        if not manifest.previous:
            raise ValueError("No previous policy snapshot")
        for tenant, snapshot_id in manifest.previous.items():
            self.snapshot(
                PolicyPin(surgery_id=tenant, snapshot_id=snapshot_id, index_version=INDEX_VERSION)
            )
        updated = manifest.model_copy(
            update={"active": manifest.previous, "previous": manifest.active}
        )
        atomic_json(self.root / "manifest.json", updated)
        return updated
