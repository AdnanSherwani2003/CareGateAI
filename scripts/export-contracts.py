"""Run with: uv run --project services/ai-agent python scripts/export-contracts.py [--check]."""

import argparse
import json

from caregate_agent.console_models import EvaluationRecord, RecoveryReply
from caregate_agent.contracts import (
    CallCreate,
    CallEventRequest,
    CallState,
    CheckpointRequest,
    ClaimRequest,
    ConfirmAck,
    ConfirmRequest,
    DraftIntake,
    Handbook,
    MockScenario,
    Practice,
    ReviewRequest,
    StaffLogin,
    SubmitAck,
    SubmitRequest,
    TurnRequest,
    TurnResponse,
)
from caregate_agent.dialogue_models import (
    CallDetail,
    DialogueAck,
    DialogueCommit,
    DialogueReply,
    DialogueSnapshot,
    DialogueTurn,
    IntentProposal,
)
from caregate_agent.paths import repository_root
from caregate_agent.patient_models import PatientLookup, PatientLookupAck, PatientProfile
from caregate_agent.policy_index import CatalogManifest, PolicySnapshot
from caregate_agent.retrieval_models import PolicyEvidence, PolicyPin, RetrievalTrace
from caregate_agent.voice_models import (
    VoiceAck,
    VoiceContext,
    VoiceJoin,
    VoiceLimits,
    VoiceObservation,
    VoiceSessionCreate,
    VoiceSessionEnd,
    VoiceSessionProof,
    VoiceWorkerClaim,
    VoiceWorkerEnd,
)

parser = argparse.ArgumentParser()
parser.add_argument("--check", action="store_true")
args = parser.parse_args()
target = repository_root() / "packages/contracts/schemas"
target.mkdir(parents=True, exist_ok=True)
for model in (
    TurnRequest,
    TurnResponse,
    Practice,
    MockScenario,
    Handbook,
    StaffLogin,
    CallCreate,
    CheckpointRequest,
    DraftIntake,
    ConfirmRequest,
    SubmitRequest,
    ReviewRequest,
    ClaimRequest,
    CallEventRequest,
    CallState,
    ConfirmAck,
    SubmitAck,
    DialogueTurn,
    IntentProposal,
    DialogueReply,
    DialogueSnapshot,
    DialogueCommit,
    DialogueAck,
    CallDetail,
    PolicyPin,
    PolicyEvidence,
    RetrievalTrace,
    RecoveryReply,
    EvaluationRecord,
    CatalogManifest,
    PolicySnapshot,
    VoiceLimits,
    VoiceSessionCreate,
    VoiceSessionProof,
    VoiceSessionEnd,
    VoiceWorkerEnd,
    VoiceJoin,
    VoiceContext,
    VoiceObservation,
    VoiceWorkerClaim,
    VoiceAck,
    PatientLookup,
    PatientLookupAck,
    PatientProfile,
):
    content = json.dumps(model.model_json_schema(), indent=2, sort_keys=True) + "\n"
    path = target / f"{model.__name__}.json"
    if args.check:
        if not path.is_file() or path.read_text(encoding="utf-8") != content:
            raise SystemExit(f"Stale generated contract: {path.name}")
    else:
        path.write_text(content, encoding="utf-8")
print("Canonical schemas are current." if args.check else "Exported canonical schemas.")
