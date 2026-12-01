import Ajv2020 from "ajv/dist/2020";
import type { ValidateFunction } from "ajv";
import { readFileSync } from "node:fs";
import { join } from "node:path";

export const CONTRACT_VERSION = "0.1.0";

// Generated JSON Schema is the wire authority. Keep validation non-coercing in both languages.
const ajv = new Ajv2020({
  allErrors: true,
  strict: true,
  coerceTypes: false,
  removeAdditional: false,
});
const allowedSchemas = new Set([
  "TurnRequest",
  "TurnResponse",
  "Practice",
  "MockScenario",
  "Handbook",
  "StaffLogin",
  "CallCreate",
  "CheckpointRequest",
  "DraftIntake",
  "ConfirmRequest",
  "SubmitRequest",
  "ReviewRequest",
  "ClaimRequest",
  "CallEventRequest",
  "CallState",
  "ConfirmAck",
  "SubmitAck",
  "DialogueTurn",
  "IntentProposal",
  "DialogueReply",
  "DialogueSnapshot",
  "DialogueCommit",
  "DialogueAck",
  "CallDetail",
  "PolicyPin",
  "PolicyEvidence",
  "RetrievalTrace",
  "RecoveryReply",
  "EvaluationRecord",
  "CatalogManifest",
  "PolicySnapshot",
  "VoiceLimits",
  "VoiceSessionCreate",
  "VoiceSessionProof",
  "VoiceSessionEnd",
  "VoiceWorkerEnd",
  "VoiceJoin",
  "VoiceContext",
  "VoiceObservation",
  "VoiceWorkerClaim",
  "VoiceAck",
  "PatientLookup",
  "PatientLookupAck",
  "PatientProfile",
]);

export function contractValidator(name: string): ValidateFunction {
  if (!allowedSchemas.has(name)) throw new Error("Unknown contract schema");
  const schema = JSON.parse(readFileSync(join(__dirname, "../schemas", `${name}.json`), "utf8"));
  return ajv.compile(schema);
}
