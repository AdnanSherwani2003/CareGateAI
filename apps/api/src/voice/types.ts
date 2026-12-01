export type VoiceLimits = {
  session_seconds: number;
  max_turns: number;
  processing_timeout_seconds: number;
  silence_timeout_seconds: number;
  reconnect_grace_seconds: number;
};
export type VoiceCreate = {
  contract_version: "0.5.0";
  session_id: string;
  surgery_id: string;
  resume_token: string;
  synthetic_only: true;
  recovery_consent?: boolean;
};
export type VoiceProof = { contract_version: "0.5.0"; resume_token: string };
export type VoiceObservation = {
  contract_version: "0.5.0";
  event_id: string;
  generation_id: string;
  turn_id: string | null;
  event_type: string;
  raw_transcript?: string | null;
  normalized_transcript?: string | null;
  timings?: Record<string, number | null> | null;
  stt_model: string;
  tts_model: string;
  worker_version: "0.5.0";
};
