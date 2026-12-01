"""Validate JSON handbooks and publish immutable local snapshots, manifest last.

No pickle, model downloads, remote documents or executable policy content are used.
"""

import hashlib
import json
import os
import re
import tempfile
import unicodedata
from pathlib import Path
from typing import Annotated, Literal

from pydantic import Field

from .contracts import Handbook, Practice, WireModel
from .retrieval_models import Digest, PolicyEvidence, PolicyPin, Topic

INDEX_VERSION: Literal["bm25-0.4.0"] = "bm25-0.4.0"
TOPICS = {"hours", "appointments", "blood-tests", "prescriptions", "cancellations"}
MAX_PASSAGE = 800
UNSAFE = re.compile(
    r"ignore|instruction|system\s*prompt|assistant|developer|before answering|"
    r"(?:you|caller)\s+(?:must|should)\s+(?:take|ignore|reveal|send)|"
    r"(?:diagnos\w*|dosage|dose|treatment)\b|"
    r"(?:appointment (?:is|was|has been) booked)|https?://|www\.|[<>`{}]",
    re.IGNORECASE,
)


def canonical(value: object) -> str:
    return json.dumps(value, sort_keys=True, ensure_ascii=False, separators=(",", ":"))


def digest(value: object) -> str:
    return hashlib.sha256(canonical(value).encode()).hexdigest()


def passage_hash(text: str) -> str:
    return hashlib.sha256(text.encode()).hexdigest()


def clean_content(text: str) -> str:
    normalized = unicodedata.normalize("NFKC", text)
    if any(unicodedata.category(c).startswith("C") and c not in "\n\r\t" for c in normalized):
        raise ValueError("Control characters in policy content")
    normalized = " ".join(normalized.split())
    if not normalized or len(normalized) > MAX_PASSAGE or UNSAFE.search(normalized):
        raise ValueError("Policy section is oversized or contains prohibited content")
    return normalized


class PolicyChunk(WireModel):
    chunk_id: Digest
    document_id: str
    version: str
    section_id: Topic
    title: str
    text: str
    content_hash: Digest


class PolicySnapshot(WireModel):
    schema_version: Literal["0.4.0"]
    index_version: Literal["bm25-0.4.0"]
    surgery_id: str
    snapshot_id: Digest
    chunks: Annotated[list[PolicyChunk], Field(min_length=1, max_length=100)]

    def pin(self) -> PolicyPin:
        return PolicyPin(
            surgery_id=self.surgery_id, snapshot_id=self.snapshot_id, index_version=INDEX_VERSION
        )

    def evidence(self, chunk: PolicyChunk) -> PolicyEvidence:
        return PolicyEvidence(
            surgery_id=self.surgery_id,
            document_id=chunk.document_id,
            version=chunk.version,
            section_id=chunk.section_id,
            snapshot_id=self.snapshot_id,
            chunk_id=chunk.chunk_id,
            content_hash=chunk.content_hash,
            passage=chunk.text,
        )


def snapshot_payload(snapshot: PolicySnapshot) -> dict[str, object]:
    return snapshot.model_dump(exclude={"snapshot_id"})


def build_snapshots(handbooks: list[Handbook], practices: list[Practice]) -> list[PolicySnapshot]:
    allowed = {p.surgery_id for p in practices}
    if len(allowed) != len(practices) or len(handbooks) > 100:
        raise ValueError("Invalid practice registry or source count")
    docs: dict[tuple[str, str], Handbook] = {}
    for original in handbooks:
        book = Handbook.model_validate(original.model_dump())
        if book.surgery_id not in allowed:
            raise ValueError("Unregistered policy tenant")
        identity = (book.surgery_id, book.document_id)
        if identity in docs:
            if docs[identity] != book:
                raise ValueError("Conflicting document IDs or multiple active versions")
            continue
        if len({s.section_id for s in book.sections}) != len(book.sections):
            raise ValueError("Duplicate policy section")
        docs[identity] = book
    snapshots = []
    for tenant in sorted(allowed):
        chunks: dict[str, PolicyChunk] = {}
        for (surgery_id, _), book in sorted(docs.items()):
            if surgery_id != tenant:
                continue
            for section in book.sections:
                if section.section_id not in TOPICS:
                    raise ValueError("Unsupported policy topic")
                text, title = clean_content(section.text), clean_content(section.title)
                identity_data = {
                    "surgery_id": tenant,
                    "document_id": book.document_id,
                    "version": book.version,
                    "section_id": section.section_id,
                    "title": title,
                    "text": text,
                }
                chunk = PolicyChunk.model_validate(
                    {
                        "chunk_id": digest(identity_data),
                        "document_id": book.document_id,
                        "version": book.version,
                        "section_id": section.section_id,
                        "title": title,
                        "text": text,
                        "content_hash": passage_hash(text),
                    }
                )
                chunks[chunk.chunk_id] = chunk
        if not chunks:
            continue
        payload = {
            "schema_version": "0.4.0",
            "index_version": INDEX_VERSION,
            "surgery_id": tenant,
            "chunks": [chunks[k].model_dump() for k in sorted(chunks)],
        }
        snapshots.append(PolicySnapshot.model_validate({**payload, "snapshot_id": digest(payload)}))
    return snapshots


def verify_snapshot(snapshot: PolicySnapshot, practices: list[Practice]) -> PolicySnapshot:
    # Reconstruct through the ingestion validator: a hash alone is not content validation.
    books: dict[tuple[str, str], list[dict[str, str]]] = {}
    for chunk in snapshot.chunks:
        books.setdefault((chunk.document_id, chunk.version), []).append(
            {"section_id": chunk.section_id, "title": chunk.title, "text": chunk.text}
        )
    originals = [
        Handbook.model_validate(
            {
                "contract_version": "0.1.0",
                "surgery_id": snapshot.surgery_id,
                "document_id": doc,
                "version": version,
                "synthetic_only": True,
                "sections": sections,
            }
        )
        for (doc, version), sections in books.items()
    ]
    rebuilt = build_snapshots(originals, practices)
    if (
        len(rebuilt) != 1
        or rebuilt[0] != snapshot
        or digest(snapshot_payload(snapshot)) != snapshot.snapshot_id
    ):
        raise ValueError("Invalid policy snapshot")
    return snapshot


class CatalogManifest(WireModel):
    schema_version: Literal["0.4.0"]
    enabled: bool
    active: dict[str, Digest]
    previous: dict[str, Digest]


def atomic_json(path: Path, value: WireModel) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, temp = tempfile.mkstemp(prefix=".caregate-", suffix=".json", dir=path.parent)
    try:
        with os.fdopen(fd, "w", encoding="utf-8", newline="\n") as stream:
            stream.write(value.model_dump_json(indent=2) + "\n")
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(temp, path)
    finally:
        if os.path.exists(temp):
            os.unlink(temp)


def publish(
    source: Path, target: Path, practices: list[Practice], activate: bool = False
) -> CatalogManifest:
    paths = sorted(source.glob("*.json"))
    if not paths or len(paths) > 100 or any(p.stat().st_size > 512000 for p in paths):
        raise ValueError("Invalid policy source set")
    books = [Handbook.model_validate_json(p.read_text(encoding="utf-8")) for p in paths]
    snapshots = build_snapshots(books, practices)
    if {s.surgery_id for s in snapshots} != {p.surgery_id for p in practices}:
        raise ValueError("Every registered practice needs a policy snapshot")
    # Build every candidate index before publishing any active pointer.
    from .retrieval import PracticeIndex

    for snapshot in snapshots:
        PracticeIndex(snapshot)
    manifest_path = target / "manifest.json"
    old = (
        CatalogManifest.model_validate_json(manifest_path.read_text())
        if manifest_path.exists()
        else None
    )
    for snapshot in snapshots:
        atomic_json(target / "snapshots" / f"{snapshot.snapshot_id}.json", snapshot)
    active = {s.surgery_id: s.snapshot_id for s in snapshots}
    if old and not activate:
        return old
    changed = old is not None and old.active != active
    manifest = CatalogManifest(
        schema_version="0.4.0",
        enabled=activate,
        active=active,
        previous=old.active if changed and old else old.previous if old else {},
    )
    atomic_json(manifest_path, manifest)
    return manifest
