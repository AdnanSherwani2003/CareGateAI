"""Exercise the actual Python engine -> NestJS -> MySQL path with fictional inputs only."""

import argparse
import json
import os
from uuid import uuid4

from caregate_agent.backend import BackendClient
from caregate_agent.dialogue import DialogueEngine
from caregate_agent.dialogue_models import DialogueReply, DialogueTurn
from caregate_agent.dialogue_store import BackendDialogueStore


def say(engine: DialogueEngine, text: str) -> DialogueReply:
    reply = engine.handle(
        DialogueTurn(turn_id=str(uuid4()), sequence=engine.session.sequence + 1, transcript=text)
    )
    assert reply.action != "ERROR", reply.response_text
    assert reply.durable
    return reply


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--api-origin", default="http://127.0.0.1:3001")
    args = parser.parse_args()
    client = BackendClient(
        args.api_origin,
        os.environ.get("CAREGATE_WORKER_TOKEN", "caregate-worker-clinic_001-local-demo-only"),
    )
    store = BackendDialogueStore.start(client, "clinic_001")
    engine = DialogueEngine(store)
    assert say(engine, "appointment and repeat prescription").state == "COLLECTING_NAME"
    assert say(engine, "Demo Alex").state == "COLLECTING_CALLBACK"
    assert say(engine, "DEMO-LOCAL001").action == "CONFIRM"
    assert say(engine, "Tuesday").action == "CONFIRM"
    assert say(engine, "yes").action == "RECORDED"
    assert len(engine.session.completed) == 1
    first = engine.session.completed[0]
    # A replacement worker claims a new generation and resumes the second request.
    replacement = BackendDialogueStore(client, store.call_id)
    replacement.claim()
    engine = DialogueEngine(replacement)
    assert engine.session.snapshot is not None
    assert engine.session.snapshot.state == "AWAITING_CONFIRMATION"
    assert say(engine, "Change name to Demo Jamie").action == "CONFIRM"
    assert engine.session.drafts[first].fields.patient_name == "Demo Alex"
    confirm = DialogueTurn(
        turn_id=str(uuid4()), sequence=engine.session.sequence + 1, transcript="yes"
    )
    reply = engine.handle(confirm)
    assert reply.action == "RECORDED" and reply.durable
    revision = engine.session.call.revision
    assert DialogueEngine(replacement).handle(confirm) == reply
    assert client.read_call(store.call_id).revision == revision
    assert say(engine, "bye").state == "COMPLETE"
    saved = client.read_call(store.call_id)
    assert len(saved.requests) == 2
    assert all(r.status == "SUBMITTED" for r in saved.requests)
    assert saved.status == "ENDED"

    stop_store = BackendDialogueStore.start(client, "clinic_001")
    stop = DialogueEngine(stop_store)
    say(stop, "appointment for Demo Safety, DEMO-STOP001")
    stopped = say(stop, "I have chest pain")
    assert stopped.action == "STOP" and not stopped.trace.provider_called
    stop = DialogueEngine(stop_store)
    assert say(stop, "yes").action == "STOP"
    stopped_call = client.read_call(stop_store.call_id)
    assert stopped_call.escalation_locked
    assert all(r.status == "DRAFT" for r in stopped_call.requests)

    handoff_store = BackendDialogueStore.start(client, "clinic_001")
    handoff = DialogueEngine(handoff_store)
    assert say(handoff, "opening hours").action == "OFFER_HANDOFF"
    assert not handoff.session.drafts
    assert say(handoff, "yes").action == "HANDOFF"
    assert handoff.session.snapshot is not None
    assert handoff.session.snapshot.handoff_requested
    print(
        json.dumps(
            {
                "kind": "synthetic-dialogue-backend-integration",
                "passed": True,
                "routine_call": store.call_id,
                "stop_call": stop_store.call_id,
                "handoff_call": handoff_store.call_id,
                "submitted_requests": 2,
                "restart_and_duplicate_checked": True,
                "clinical_validation": False,
            }
        )
    )


if __name__ == "__main__":
    main()
