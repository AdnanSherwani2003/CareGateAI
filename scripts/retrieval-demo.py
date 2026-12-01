"""Exercise isolated synthetic policy retrieval through the actual NestJS/MySQL API."""

import argparse
import json
import os
from pathlib import Path
from tempfile import TemporaryDirectory
from uuid import uuid4

from caregate_agent.assets import load_practices
from caregate_agent.backend import BackendClient
from caregate_agent.dialogue import DialogueEngine
from caregate_agent.dialogue_models import DialogueReply, DialogueTurn
from caregate_agent.dialogue_store import BackendDialogueStore
from caregate_agent.paths import repository_root
from caregate_agent.policy_index import publish
from caregate_agent.retrieval import PolicyCatalog


def say(engine: DialogueEngine, text: str) -> DialogueReply:
    reply = engine.handle(
        DialogueTurn(turn_id=str(uuid4()), sequence=engine.session.sequence + 1, transcript=text)
    )
    assert reply.action != "ERROR", reply.response_text
    return reply


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--api-origin", default="http://127.0.0.1:3001")
    args = parser.parse_args()
    repo = repository_root()
    practices = load_practices()
    results = []
    with TemporaryDirectory(prefix="caregate-rag-demo-") as directory:
        index = Path(directory)
        publish(repo / "knowledge-base/handbooks", index, practices, activate=True)
        catalog = PolicyCatalog(index, practices)
        for practice in practices:
            tenant = practice.surgery_id
            # These are public local demo credentials, never real account keys.
            token = os.environ.get(
                f"CAREGATE_WORKER_{tenant.upper()}",
                f"caregate-worker-{tenant}-local-demo-only",
            )
            client = BackendClient(args.api_origin, token)
            store = BackendDialogueStore.start(client, tenant)
            engine = DialogueEngine(store, catalog=catalog)
            reply = say(engine, "What are your opening hours?")
            assert reply.action == "ANSWER" and reply.durable
            assert all(e.surgery_id == tenant for e in reply.evidence)
            assert not engine.session.drafts
            assert engine.session.snapshot is not None
            assert engine.session.snapshot.policy_pin == engine.policy_pin
            assert client.read_call(store.call_id).dialogue_state == engine.session.snapshot
            store.claim()
            resumed = DialogueEngine(store, catalog=catalog)
            repeated = say(resumed, "What are your opening hours?")
            assert repeated.evidence == reply.evidence
            assert say(resumed, "What are the fees for a blood test?").action == "OFFER_HANDOFF"
            assert say(resumed, "no").state == "READY"
            say(resumed, "appointment for Demo Alex, DEMO-LOCAL001")
            assert say(resumed, "opening hours").action == "ANSWER"
            assert say(resumed, "yes").action == "CONFIRM"
            assert not resumed.session.completed
            assert say(resumed, "yes").action == "RECORDED"
            assert say(resumed, "bye").state == "COMPLETE"
            saved = client.read_call(store.call_id)
            assert len(saved.requests) == 1 and saved.requests[0].status == "SUBMITTED"
            results.append(
                {
                    "surgery_id": tenant,
                    "call_id": store.call_id,
                    "evidence": [e.model_dump() for e in reply.evidence],
                }
            )
    print(
        json.dumps(
            {
                "kind": "synthetic-policy-http-integration",
                "passed": True,
                "practices": len(results),
                "restart_checked": True,
                "clinical_validation": False,
                "results": results,
            }
        )
    )


if __name__ == "__main__":
    main()
