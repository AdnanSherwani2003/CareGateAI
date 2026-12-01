"""Actual VoiceCoordinator/API/MySQL workflows using controlled ASR/LLM/TTS, no cloud traffic."""

import argparse
import asyncio
import json
from pathlib import Path
from typing import Any
from uuid import uuid4

from caregate_agent.backend import BackendClient
from caregate_agent.contracts import PatientFields
from caregate_agent.dialogue import DialogueEngine
from caregate_agent.dialogue_models import DialogueAck, DialogueCommit
from caregate_agent.dialogue_store import BackendDialogueStore
from caregate_agent.patient_models import PatientProfile
from caregate_agent.patient_tools import BackendPatientTools
from caregate_agent.voice_models import VoiceLimits
from caregate_agent.voice_runtime import VoiceCoordinator


def proposal(act: str = "ADMIN", **updates: Any) -> dict[str, Any]:
    fields = updates.pop("fields", {})
    return {
        "act": act,
        "intents": [],
        "fields": PatientFields.model_validate(
            {"patient_name": None, "callback_id": None, "preferred_day": None, **fields}
        ).model_dump(),
        "clear_fields": [],
        "replace_active": False,
        "policy_topic": None,
        "demo_kind": None,
        "demo_choice": None,
        "history_choice": None,
        "tone": "warm",
        **updates,
    }


class ControlledPlanner:
    provider_id = "controlled-voice-db-not-hosted-inference"

    def __init__(self) -> None:
        self.next: dict[str, Any] = proposal()

    def propose(self, text: str) -> object:
        raise AssertionError("Scoped planner required")

    def propose_context(self, text: str, context: dict[str, Any]) -> object:
        assert context["patient_workflow_enabled"] is True
        assert context["practice"]["surgery_id"] == "clinic_001"
        return self.next


class ReplayClient(BackendClient):
    """Repeat the actual final HTTP commit to simulate a lost acknowledgement."""

    replays = 0

    def commit_dialogue(self, call_id: str, body: DialogueCommit, key: str) -> DialogueAck:
        ack = super().commit_dialogue(call_id, body, key)
        if body.submit_request_id:
            assert super().commit_dialogue(call_id, body, key) == ack
            self.replays += 1
        return ack


async def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--synthetic-only", action="store_true", required=True)
    parser.add_argument("--api-origin", required=True)
    parser.add_argument("--patient-file", type=Path, required=True)
    args = parser.parse_args()
    patient = PatientProfile.model_validate_json(args.patient_file.read_bytes())
    client = ReplayClient(args.api_origin, "caregate-worker-clinic_001-local-demo-only")
    results: list[dict[str, Any]] = []

    for intent in [
        "APPOINTMENT",
        "BLOOD_TEST",
        "REPEAT_PRESCRIPTION",
        "CANCELLATION",
        "UNKNOWN_PATIENT",
        "NEW_PATIENT",
    ]:
        store = BackendDialogueStore.start(client, "clinic_001")
        planner = ControlledPlanner()
        engine = DialogueEngine(store, planner, patient_tools=BackendPatientTools(client))
        spoken: list[str] = []
        packets: list[dict[str, object]] = []

        async def publish(value: dict[str, object], target: list = packets) -> None:
            target.append(value)

        async def speak(text: str, target: list[str] = spoken) -> None:
            target.append(text)

        async def finish(reason: str) -> None:
            pass

        async def observe(*values: Any) -> None:
            pass

        voice = VoiceCoordinator(engine, VoiceLimits(), publish, speak, finish, observe)

        async def say(
            text: str,
            plan: dict[str, Any] | None = None,
            chosen_planner: ControlledPlanner = planner,
            chosen_voice: VoiceCoordinator = voice,
            chosen_engine: DialogueEngine = engine,
            scenario: str = intent,
            output: list[str] = spoken,
        ) -> None:
            chosen_planner.next = plan or proposal()
            await chosen_voice.handle(str(uuid4()), text)
            assert not chosen_voice.closed, (scenario, output[-1] if output else "No speech")
            snapshot = chosen_engine.session.snapshot
            assert snapshot and snapshot.last_reply.action != "ERROR"

        service = "APPOINTMENT" if intent in {"UNKNOWN_PATIENT", "NEW_PATIENT"} else intent
        await say(
            {
                "APPOINTMENT": "I'd like to see someone",
                "BLOOD_TEST": "Arrange a blood draw",
                "REPEAT_PRESCRIPTION": "Can I renew my usual prescription?",
                "CANCELLATION": "Cancel my simulated appointment",
            }[service],
            proposal(intents=[service]),
        )
        assert engine.session.snapshot and engine.session.snapshot.state == "COLLECTING_NAME"
        if intent == "NEW_PATIENT":
            await say("Please generate a new fictional patient", proposal("CREATE_DEMO_PATIENT"))
            assert engine.session.snapshot.state == "AWAITING_PATIENT_CONSENT"
            await say("yes")
            assert (
                engine.session.snapshot.patient_context
                and engine.session.snapshot.patient_context.new_patient_consent
            )
        else:
            await say(patient.full_name, proposal(fields={"patient_name": patient.full_name}))
            assert engine.session.snapshot.state == "COLLECTING_DOB"
            dob = "1901-01-01" if intent == "UNKNOWN_PATIENT" else patient.date_of_birth
            await say(dob, proposal(fields={"date_of_birth": dob}))
            assert engine.session.snapshot.state == "COLLECTING_PATIENT_ID"
            # Test actual production speech normalization of a casually spoken demo ID.
            await say(
                patient.patient_id.replace("DEMO-", "demo "),
                proposal(fields={"patient_id": patient.patient_id}),
            )
        if intent == "UNKNOWN_PATIENT":
            assert "No history was retrieved" in spoken[-1] and "Medicine" not in spoken[-1]
            await say("yes")
            assert not engine.session.completed
        else:
            if service in {"APPOINTMENT", "BLOOD_TEST"}:
                await say("2030-05-20", proposal(fields={"preferred_date": "2030-05-20"}))
                assert engine.session.snapshot.state == "COLLECTING_TIME"
                await say("10:30", proposal(fields={"preferred_time": "10:30"}))
                await say("Actually 11:30", proposal(fields={"preferred_time": "11:30"}))
            elif service == "CANCELLATION":
                assert engine.session.snapshot.state == "CHOOSING_HISTORY"
                await say("The first pending one", proposal("SELECT_HISTORY", history_choice=1))
            elif engine.session.snapshot.state == "CHOOSING_HISTORY":
                await say("The first one", proposal("SELECT_HISTORY", history_choice=1))
            assert engine.session.snapshot.last_reply.action == "CONFIRM", (intent, spoken[-1])
            assert not engine.session.completed
            await say("That sounds fine", proposal("AFFIRM"))
            assert not engine.session.completed
            await say("yes")
            assert len(engine.session.completed) == 1
        saved = client.read_call(store.call_id)
        submitted = [r for r in saved.requests if r.status == "SUBMITTED"]
        assert len(submitted) == (0 if intent == "UNKNOWN_PATIENT" else 1)
        assert saved.dialogue_state and saved.dialogue_state.schema_version == "0.9.0"
        if intent == "REPEAT_PRESCRIPTION":
            assert any("Historical fictional prescription" in s for s in spoken)
        # Exact persisted final-turn replay must not duplicate database submissions.
        snapshot = engine.session.snapshot
        assert snapshot
        from caregate_agent.dialogue_models import DialogueTurn

        replay = engine.handle(
            DialogueTurn(
                turn_id=snapshot.last_turn_id, sequence=snapshot.last_sequence, transcript="yes"
            )
        )
        assert replay == snapshot.last_reply
        results.append(
            {
                "scenario": intent,
                "call_id": store.call_id,
                "request_ids": [r.request_id for r in submitted],
                "spoken_replies": len(spoken),
                "passed": True,
            }
        )
    print(
        json.dumps(
            {
                "passed": True,
                "actual_database": True,
                "voice_coordinator": True,
                "speech_and_model_providers": "controlled",
                "cloud_requests": 0,
                "confirmed_http_replays": client.replays,
                "scenarios": results,
                "clinical_validation": False,
            }
        )
    )


if __name__ == "__main__":
    asyncio.run(main())
