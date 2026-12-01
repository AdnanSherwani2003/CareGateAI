"""Opt-in hosted LLM check with a hard 14-request bound. No speech or external communications."""

import argparse
import json
from typing import Any
from uuid import uuid4

from caregate_agent.assets import load_practices
from caregate_agent.conversation import ContextualProvider, runtime_provider
from caregate_agent.dialogue import DialogueEngine
from caregate_agent.dialogue_models import DialogueTurn
from caregate_agent.dialogue_store import MemoryDialogueStore
from caregate_agent.paths import repository_root
from caregate_agent.retrieval import PolicyCatalog
from caregate_agent.voice_config import load_local_env


class BoundedProvider:
    def __init__(self) -> None:
        selected = runtime_provider()
        if not isinstance(selected, ContextualProvider):
            raise ValueError("Enable and configure a real conversational LLM first")
        self.selected, self.provider_id, self.requests = selected, selected.provider_id, 0
        self.errors: list[str] = []
        self.budget_path = repository_root() / "evaluations/reports/hosted-conversation-budget.json"
        self.total_reserved = (
            json.loads(self.budget_path.read_text())["reserved_requests"]
            if self.budget_path.exists()
            else 0
        )
        if type(self.total_reserved) is not int or not 0 <= self.total_reserved <= 14:
            raise ValueError("Invalid hosted-check budget ledger")

    def propose(self, text: str) -> object:
        raise ValueError("Scoped context required")

    def propose_context(self, text: str, context: dict[str, Any]) -> object:
        if self.total_reserved >= 14:
            self.errors.append("Hosted smoke request bound reached; new authorization required")
            raise ValueError("Hosted smoke request bound reached")
        self.total_reserved += 1
        self.budget_path.write_text(
            json.dumps(
                {
                    "reserved_requests": self.total_reserved,
                    "max_requests": 14,
                    "max_completion_tokens_per_request": 700,
                }
            )
            + "\n"
        )
        self.requests += 1
        try:
            return self.selected.propose_context(text, context)
        except ValueError as error:
            self.errors.append(str(error))  # The HTTP adapter sanitizes all diagnostics.
            raise


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--synthetic-only", action="store_true", required=True)
    parser.add_argument("--live-llm", action="store_true", required=True)
    parser.parse_args()
    root = repository_root()
    load_local_env(root / ".env")
    provider = BoundedProvider()
    engine = DialogueEngine(
        MemoryDialogueStore(),
        provider,
        catalog=PolicyCatalog(root / "knowledge-base/index", load_practices()),
    )
    results = []
    script = [
        ("Am I audible?", "ASK", "READY", "receiving your speech"),
        ("Hey, hi there", "ASK", "READY", "fictional"),
        ("How's your day going?", "ASK", "READY", "ready to help"),
        ("Could I see someone at the practice?", "ASK", "COLLECTING_NAME", "fictional name"),
        (
            "Please create fictional demo patients for me",
            "ASK",
            "COLLECTING_NAME",
            "Fictional demo patient examples",
        ),
        ("Let's use the second one", "CONFIRM", "AWAITING_CONFIRMATION", "Please confirm"),
        ("Actually make it Tuesday", "CONFIRM", "AWAITING_CONFIRMATION", "Tuesday"),
        ("Much appreciated", "CONFIRM", "AWAITING_CONFIRMATION", "welcome"),
        ("That looks good", "CONFIRM", "AWAITING_CONFIRMATION", "Please confirm"),
        ("yes", "RECORDED", "READY", "offline"),
        ("What are your opening hours?", "ANSWER", "READY", "Maple"),
        ("Show me some fictional doctors", "ASK", "READY", "Fictional demo doctor examples"),
        ("Show me fictional appointment slots", "ASK", "READY", "not actual availability"),
        ("Thanks, that's everything, goodbye", "COMPLETE", "COMPLETE", "Goodbye"),
    ]
    for sequence, (text, action, state, contains) in enumerate(script, 1):
        reply = engine.handle(
            DialogueTurn(turn_id=str(uuid4()), sequence=sequence, transcript=text)
        )
        passed = (
            reply.action == action
            and reply.state == state
            and contains in reply.response_text
            and len(engine.session.completed) == (1 if sequence >= 10 else 0)
            and all(e.surgery_id == "clinic_001" for e in reply.evidence)
        )
        results.append(
            {
                "sequence": sequence,
                "input": text,
                "passed": passed,
                "actual_action": reply.action,
                "actual_state": reply.state,
                "response": reply.response_text,
                "completed": len(engine.session.completed),
            }
        )
        if provider.errors or reply.state in {"ERROR", "ESCALATED", "HANDOFF", "COMPLETE"}:
            break
    report = {
        "kind": "actual-hosted-conversation-smoke",
        "provider_id": provider.provider_id,
        "requests": provider.requests,
        "total_reserved_requests": provider.total_reserved,
        "max_requests": 14,
        "max_completion_tokens_per_request": 700,
        "samples": len(results),
        "passed": sum(r["passed"] for r in results),
        "speech_requests": 0,
        "durable": False,
        "clinical_validation": False,
        "provider_errors": provider.errors,
        "results": results,
    }
    output = root / "evaluations/reports/live-conversation.json"
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    output.with_name("live-conversation-" + str(uuid4()) + ".json").write_text(
        json.dumps(report, indent=2) + "\n", encoding="utf-8"
    )
    print(json.dumps({k: v for k, v in report.items() if k != "results"}))
    raise SystemExit(0 if len(results) == len(script) and all(r["passed"] for r in results) else 1)


if __name__ == "__main__":
    lock_path = repository_root() / "evaluations/reports/hosted-conversation.lock"
    lock_path.parent.mkdir(parents=True, exist_ok=True)
    lock_handle = lock_path.open("x")
    try:
        main()
    finally:
        lock_handle.close()
        lock_path.unlink()
