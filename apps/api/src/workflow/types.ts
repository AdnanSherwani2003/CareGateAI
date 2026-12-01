export type RevisionCommand = {
  contract_version: "0.2.0";
  expected_revision: number;
  generation_id: string;
};
export type DraftFields = {
  patient_name: string | null;
  callback_id: string | null;
  preferred_day: string | null;
  date_of_birth?: string | null;
  patient_id?: string | null;
  preferred_date?: string | null;
  preferred_time?: string | null;
  reason?: string | null;
  additional_info?: string | null;
  prescription_id?: string | null;
  appointment_id?: string | null;
};
export type DraftIntake = {
  request_id: string;
  intent: "APPOINTMENT" | "BLOOD_TEST" | "REPEAT_PRESCRIPTION" | "CANCELLATION";
  fields: DraftFields;
};
export type Checkpoint = RevisionCommand & {
  status: "ACTIVE" | "DROPPED" | "ENDED";
  escalation_locked: boolean;
  recovery_consent: boolean;
  requests: DraftIntake[];
};
export type CreateCall = {
  contract_version: "0.2.0";
  surgery_id: string;
  call_id: string;
  generation_id: string;
  synthetic_only: true;
};
export type CallEvent = {
  contract_version: "0.2.0";
  generation_id: string;
  event_id: string;
  event_type: "TURN_RECEIVED" | "GENERATION_CANCELLED";
  sequence: number;
  transcript: string | null;
};

export type DialogueSnapshot = {
  schema_version: "0.3.0" | "0.4.0" | "0.8.0" | "0.9.0";
  patient_context?: import("./patients.logic.js").PatientContext | null;
  conversation?: {
    surgery_id: string;
    call_id: string;
    messages: { role: "user" | "assistant"; content: string }[];
    policy_topic: string | null;
    demo_kind: "patients" | "doctors" | "slots" | null;
  } | null;
  policy_pin?: { surgery_id: string; snapshot_id: string; index_version: string } | null;
  state: string;
  queue: string[];
  active_request_id: string | null;
  completed_ids: string[];
  shared_fields: DraftFields;
  handoff_requested: boolean;
  last_turn_id: string;
  last_sequence: number;
  input_hash: string;
  last_reply: {
    contract_version: "0.3.0" | "0.4.0" | "0.8.0" | "0.9.0";
    call_id: string;
    turn_id: string;
    sequence: number;
    state: string;
    action: string;
    template_id: string;
    response_text: string;
    durable: boolean;
    evidence?: {
      surgery_id: string;
      document_id: string;
      version: string;
      section_id: string;
      snapshot_id: string;
      chunk_id: string;
      content_hash: string;
      passage: string;
    }[];
    retrieval?: {
      version: string;
      index_version: string;
      snapshot_id: string | null;
      outcome: string;
      candidate_count: number;
      top_score: number;
      query_coverage: number;
      elapsed_ms: number;
    } | null;
    trace: {
      safety_version: string;
      prompt_version: string;
      validator_version: string;
      provider_id: string;
      provider_called: boolean;
      safety_route: string;
      rule_ids: string[];
    };
  };
};
export type DialogueCommit = {
  contract_version: "0.3.0" | "0.4.0" | "0.8.0" | "0.9.0";
  expected_revision: number;
  generation_id: string;
  turn: {
    turn_id: string;
    sequence: number;
    transcript: string;
    language?: string;
    stt_ok?: boolean;
  };
  requests: DraftIntake[];
  submit_request_id: string | null;
  caller_confirmed: boolean;
  status: "ACTIVE" | "ENDED";
  escalation_locked: boolean;
  dialogue_state: DialogueSnapshot;
};
