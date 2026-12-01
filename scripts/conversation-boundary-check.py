"""Actual Python/API/MySQL check with controlled proposals, without hosted inference."""

import argparse
import json
from typing import Any
from uuid import uuid4

from caregate_agent.assets import load_practices
from caregate_agent.backend import BackendClient
from caregate_agent.dialogue import DialogueEngine
from caregate_agent.dialogue_models import DialogueTurn
from caregate_agent.dialogue_store import BackendDialogueStore
from caregate_agent.paths import repository_root
from caregate_agent.retrieval import PolicyCatalog


class ControlledProvider:
    provider_id = "controlled-boundary-test-not-inference"

    def propose(self, text: str) -> object:
        raise AssertionError("Scoped context required")

    def propose_context(self, text: str, context: dict[str, Any]) -> object:
        acts = {
            "Hey, hi there": "GREETING",
            "I'd like to see someone": "ADMIN",
            "Generate fictional patients": "DEMO_DATA",
            "Use the second one": "SELECT_DEMO",
            "Thanks": "THANKS",
            "opening hours": "POLICY",
        }
        act = acts[text]
        assert context["practice"]["surgery_id"] == "clinic_001"
        return {
            "act": act,
            "intents": ["APPOINTMENT"] if act == "ADMIN" else [],
            "fields": {"patient_name": None, "callback_id": None, "preferred_day": None},
            "clear_fields": [],
            "replace_active": False,
            "policy_topic": "hours" if act == "POLICY" else None,
            "demo_kind": "patients" if act == "DEMO_DATA" else None,
            "demo_choice": 2 if act == "SELECT_DEMO" else None,
            "tone": "warm",
        }


parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--synthetic-only", action="store_true", required=True)
parser.add_argument("--api-origin", required=True)
args = parser.parse_args()
client = BackendClient(args.api_origin, "caregate-worker-clinic_001-local-demo-only")
store = BackendDialogueStore.start(client, "clinic_001")
catalog = PolicyCatalog(repository_root() / "knowledge-base/index", load_practices())
provider = ControlledProvider()
engine = DialogueEngine(store, provider, catalog=catalog)
for sequence, (text, action) in enumerate(
    [
        ("Hey, hi there", "ASK"),
        ("I'd like to see someone", "ASK"),
        ("Generate fictional patients", "ASK"),
        ("Use the second one", "CONFIRM"),
        ("Thanks", "CONFIRM"),
        ("yes", "RECORDED"),
        ("opening hours", "ANSWER"),
    ],
    1,
):
    # Exercise durable history rehydration between EVERY turn.
    engine = DialogueEngine(store, provider, catalog=catalog)
    turn = DialogueTurn(turn_id=str(uuid4()), sequence=sequence, transcript=text)
    reply = engine.handle(turn)
    assert reply.action == action and reply.durable
    assert reply.contract_version == "0.8.0"
    assert len(engine.session.completed) == (1 if sequence >= 6 else 0)
saved = client.read_call(store.call_id)
assert saved.dialogue_state and saved.dialogue_state.conversation
assert len(saved.dialogue_state.conversation.messages) == 8
assert len(saved.turns) == 7
assert engine.handle(turn) == reply
assert len(client.read_call(store.call_id).turns) == 7
print(
    json.dumps(
        {
            "passed": True,
            "actual_backend": True,
            "controlled_proposals": True,
            "hosted_llm_requests": 0,
            "turns": 7,
            "history_messages": 8,
            "submitted_synthetic_requests": 1,
            "contract_version": "0.8.0",
            "clinical_validation": False,
        }
    )
)
