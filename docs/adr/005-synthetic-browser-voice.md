# ADR-005: explicit LiveKit and Deepgram synthetic voice

Status: accepted for the local synthetic demo, 29 November 2026.

The user selected self-hosted LiveKit with Deepgram speech and confirmed configurable D-03 defaults. A local key and explicit free-credit confirmation were checked without displaying secrets. Deepgram authentication returned HTTP 200 before speech testing.

Use LiveKit Agents 1.9.0, Deepgram/Silero plugins 1.9.0, LiveKit API 1.2.3 and RTC 1.2.1, matching the Agents dependency constraints. Server SDK 2.20.1 and browser client 2.25.0 are pinned. Speech uses Nova-3 (en-US) and Aura-2 Andromeda (English); bundled Silero VAD runs locally. The deterministic administrative engine remains authoritative; no paid language model is needed.

Persist proof hashes, expiry, limits, end reasons and one worker-job claim in MySQL. Speech observations use separate append-only audit events. Preserve existing dialogue hashes, citations, policy pinning, tenant checks and numerical score tolerance. Policy catalog activation is unchanged.

Use trusted explicit dispatch, short-lived scoped browser tokens and existing practice worker credentials. Separate partial ASR display from final validated/persisted turns. Interrupt playback and discard obsolete output without deleting caller-confirmed durable work. Never synthesize unvalidated partial replies.

Example configuration keeps voice off. Worker startup requires enablement, a key and explicit free-credit confirmation. Real speech consumes credits; CI and offline tests must not call providers. No paid purchases, external hosting or patient-facing use are authorized by this milestone.

API/web and LiveKit run in Docker; the speech worker runs natively. A production voice container, distributed admission, seamless worker replacement and human-audible latency evaluation are deferred. Missing measurements remain null.
