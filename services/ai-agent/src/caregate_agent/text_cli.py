"""Synthetic-only text runner. Hosted conversation requires explicit --llm opt-in."""

from __future__ import annotations

import argparse
import json
import os
from pathlib import Path
from uuid import uuid4

from .assets import load_practices
from .backend import BackendClient, BackendError
from .conversation import runtime_provider
from .dialogue import DialogueEngine
from .dialogue_models import DialogueTurn
from .dialogue_store import BackendDialogueStore, MemoryDialogueStore
from .hybrid import runtime_catalog
from .paths import repository_root
from .patient_tools import BackendPatientTools
from .templates import render
from .voice_config import load_local_env


def chat(args: argparse.Namespace) -> None:
    if not args.synthetic_only:
        raise SystemExit("Text exercises require --synthetic-only. Do not enter real patient data.")
    if args.resume and not args.backend:
        raise SystemExit("--resume requires --backend")
    if args.llm:
        load_local_env(repository_root() / ".env")
        if os.environ.get("CAREGATE_LLM_ENABLED") != "true":
            raise ValueError("--llm requires an explicitly enabled conversational provider")
    catalog = runtime_catalog(args.policy_index, load_practices())
    if args.backend:
        token = os.environ.get("CAREGATE_WORKER_TOKEN", "")
        if not token:
            raise SystemExit(
                "Set CAREGATE_WORKER_TOKEN to a practice-scoped demo worker credential."
            )
        client = BackendClient(args.api_origin, token)
        store = (
            BackendDialogueStore(client, args.resume)
            if args.resume
            else BackendDialogueStore.start(client, args.surgery)
        )
        if args.resume:
            store.claim()
        engine = DialogueEngine(
            store,
            provider=runtime_provider() if args.llm else None,
            catalog=catalog,
            patient_tools=BackendPatientTools(client) if args.llm else None,
        )
    else:
        engine = DialogueEngine(
            MemoryDialogueStore(args.surgery),
            provider=runtime_provider() if args.llm else None,
            catalog=catalog,
        )
    print("SYNTHETIC ONLY — engineering exercise; no clinical assessment, voice or booking.")
    print(f"Call: {engine.session.call.call_id}; durable: {engine.store.durable}")
    if engine.session.snapshot:
        print(engine.session.snapshot.last_reply.response_text)
    else:
        print(render("welcome"))
    if engine.session.call.status == "ENDED":
        return
    lines = args.script.read_text(encoding="utf-8").splitlines() if args.script else None
    scripted = iter(lines) if lines is not None else None
    while engine.session.sequence < 100:
        try:
            text = next(scripted) if scripted is not None else input("You> ")
        except (EOFError, StopIteration, KeyboardInterrupt):
            print("\nExercise closed; unconfirmed requests remain drafts.")
            return
        turn = DialogueTurn(
            turn_id=str(uuid4()), sequence=engine.session.sequence + 1, transcript=text
        )
        reply = engine.handle(turn)
        print(
            json.dumps(reply.model_dump(), ensure_ascii=False) if args.json else reply.response_text
        )
        if not args.json:
            for ref in reply.evidence:
                print(
                    f"Source: {ref.document_id}@{ref.version}#{ref.section_id} "
                    f"[{ref.chunk_id[:12]}]"
                )
        if reply.state in {"ERROR", "ESCALATED", "HANDOFF", "COMPLETE"}:
            return
    print("Synthetic turn limit reached. Start a new exercise.")


def add_chat_parser(sub: argparse._SubParsersAction[argparse.ArgumentParser]) -> None:
    parser = sub.add_parser("chat", help="Interactive or scripted synthetic administrative text")
    parser.add_argument("--synthetic-only", action="store_true")
    parser.add_argument(
        "--surgery", choices=["clinic_001", "clinic_002", "clinic_003"], default="clinic_001"
    )
    parser.add_argument("--backend", action="store_true", help="Persist through local NestJS/MySQL")
    parser.add_argument("--api-origin", default="http://127.0.0.1:3001")
    parser.add_argument("--resume", help="Existing synthetic call UUID; claims a new generation")
    parser.add_argument("--script", type=Path, help="UTF-8 file containing one transcript per line")
    parser.add_argument("--json", action="store_true", help="Print replies including version trace")
    parser.add_argument(
        "--llm",
        action="store_true",
        help="Explicitly use the configured conversational provider; may consume allowance",
    )
    parser.add_argument(
        "--policy-index", type=Path, default=repository_root() / "knowledge-base/index"
    )


def run_chat(args: argparse.Namespace) -> None:
    try:
        chat(args)
    except (BackendError, ValueError) as error:
        # BackendError is deliberately sanitized. Do not dump credentials or transcripts.
        raise SystemExit(str(error)) from None
