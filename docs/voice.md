# Phase 5: synthetic browser voice

Browser microphone -> local LiveKit -> Python Agents -> Deepgram STT -> validated dialogue/tools and handbook retrieval -> acknowledged NestJS/MySQL transaction -> validated reply -> Deepgram TTS -> browser audio. The optional configured conversational LLM supplies semantic proposals. With that mode enabled, dialogue 0.9 uses the [persistent synthetic patient registry](patient-registry.md); the no-LLM fallback retains the original minimal intake.

## Run locally

1. Configure root `.env`: `DEEPGRAM_API_KEY`, `CAREGATE_DEEPGRAM_FREE_CREDITS_CONFIRMED=true` after checking credits, and `CAREGATE_VOICE_ENABLED=true` for intentional speech use. Disable Deepgram auto-load to avoid automatic purchases. Never commit this file.
2. From the repository root:

   ```powershell
   docker compose --profile infrastructure up -d --build --wait
   $env:UV_CACHE_DIR = 'D:\caregate-voice-agent\.cache\uv'
   uv sync --frozen --extra voice --extra semantic --project services/ai-agent
   services/ai-agent/.venv/Scripts/python.exe -B -m caregate_agent.voice_worker start
   ```

3. Keep the worker terminal running. Open <http://127.0.0.1:3000>, select a fictional practice, consent to fictional data and Deepgram processing, then allow microphone access. Headphones reduce echo.
4. Ask about opening hours, or use a displayed identity from `/staff` → **Fictional patients** for a conversational request. Supply its name, DOB and patient ID when asked, plus date/time for an appointment or blood test. Explicitly confirm the full read-back with `yes`. Unrecognized speech must be repeated; the worker does not invent existing histories.
5. Use **End session**. Closing the tab attempts best-effort hangup; disconnect/expiry checks reconcile a lost notification. Stop the worker with Ctrl+C. To disable new sessions, set `CAREGATE_VOICE_ENABLED=false` and recreate the API container. The policy catalog stays enabled independently.

The worker runs natively on Windows. The base `agent` container remains the no-provider health/text image. No voice-worker Docker image or LiveKit Cloud account is required. Native API processes need explicit database and LiveKit/voice settings; unlike the worker, they do not automatically load root `.env`.

## Guarantees and limits

- Version 0.5 control schemas come from Pydantic. A client-generated 32-byte resume proof is stored only as SHA-256. It authorizes token refresh/hangup for that session and stays in browser memory; page reload starts a new session.
- Tokens last at most 120 seconds: exactly one room, an opaque caller identity, microphone publishing, subscription and no data/admin/recording grants. Expiry controls admission; separate deadlines end established sessions.
- The API owns room creation and trusted dispatch. A database claim rejects a second worker job. Practice worker authentication and existing generation/revision checks protect dialogue writes.
- Original final ASR and normalized engine text are separate audit fields. Interim text is display-only. Packet sequence numbers suppress duplicate/out-of-order browser updates. Empty finals never invoke the engine.
- Conservative punctuation/case/spelled-ID repair follows the raw safety check. Each request needs fresh confirmation. There are no real bookings, clinical assessments, staff notifications, SMS or guaranteed responses.
- Barge-in stops playback and fences obsolete replies. A caller-confirmed transaction already submitted remains durable. Turns serialize behind in-flight persistence. Processing timeout closes the voice session; routine writes after closure are rejected.
- Validated configurable defaults: 600-second sessions, 100 turns, 30-second processing, 60-second silence and 15-second reconnect grace. Endpointing is provisionally 0.7–1.5 seconds and VAD interruption detection uses 0.3 seconds of speech. These are engineering settings, not latency guarantees.
- Local admission permits at most three active sessions, with ten creation attempts/minute per API peer. Capacity checks are per-process: run one API instance. Distributed/public abuse controls are deferred.
- Provider/persistence errors close without inventing success. API expiry sweeps reconcile expired sessions. Implementation 6 adds a consent-based local recovery inbox; it flags staff review without automatically resuming an ended session. Start a new voice session for another conversation.
- Application audio recording is off (`record=False`). Audio still goes to Deepgram; this does not assert a provider retention policy. Speech requests opt out of model improvement. Use fictional information only.

## Measurements and verification

`VOICE_TURN_RESULT` records SDK transcription delay when available and planning duration including validation, retrieval and persistence. Retrieval retains its own `elapsed_ms`. `VOICE_METRICS` records first synthesized-frame latency and `first_audio_ready_ms`: SDK end of speech to first frame available at the worker. This is **not** sound reaching a user's speakers. Missing measurements stay null. Human-audible latency, percentile/sample targets, accent coverage and clinical performance remain D-06 work.

Offline tests need no keys or credits. An explicitly opted-in real-provider smoke check is available:

```powershell
services/ai-agent/.venv/Scripts/python.exe -B scripts/live-voice-smoke.py --live-speech --synthetic-only --audio tmp/voice-hours.wav
```

Supply a 16 kHz mono PCM16 WAV of a fictional opening-hours question. The check verifies partial/final transcription, cited answer, non-silent return audio, a persisted turn and hangup. Reports under `evaluations/reports` are ignored. This is connectivity evidence, not a benchmark or clinical evaluation.

## Manual acceptance

- Allow/deny microphone permission and retry after denial.
- Hear a cited opening-hours answer for the selected practice; check intentional hours differences.
- Complete each of four fictional requests; no submission before explicit read-back confirmation.
- Interrupt a reply: stop old audio, process the next turn, preserve confirmed fields.
- Test mute/unmute, autoplay restrictions, hangup, brief disconnect, silence and session limits.
- Use a synthetic stop phrase and verify routine intake ends with non-clinical wording.
- Check credit consumption in Deepgram. The application does not enforce the provider's balance.

Public hosting, stronger deployed LiveKit credentials/TLS, clinical approval, retention/backup objectives, human audio benchmarks and recovery remain separate decisions. Services remain on loopback for this demo.

## Phase 7 update

The user confirmed physical microphone capture and speaker/headphone reply playback on 30 November 2026. The approved 12-case controlled generated-audio run passed 10 cases, retaining one client-evidence gap and one segmented-injection/timing failure. Worker-ready timing p50/p95 was 1.83s/2.76s (12 available turn samples), not a human-audible measurement. Manual backup/isolated restore/reset is now implemented, and Phase 6 simulated recovery is available. See [release-readiness.md](release-readiness.md) for exact evidence and remaining gates; no further charged retries are automatic.
