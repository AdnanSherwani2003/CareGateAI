# ADR-007: measured synthetic release evidence and manual data operations

Status: implemented engineering decision; user choices recorded 30 November 2026.

The final project milestone needs evidence that distinguishes scripted mocks, real local algorithms, real persistence and actual-provider audio. Its labels and clinical thresholds have not received independent sign-off.

Use a versioned 50-case developer-labelled set with strict composition, isolated temporary policy publication and full failure reporting. Exercise the production recovery function at an offline I/O boundary and use the existing real MySQL suite for atomicity/authorization. Run BM25 without provider access; explicitly opt into the pinned cached ONNX model for a separate report. No API contract is changed for evaluation-only data.

The user authorized 12 actual speech cases and a maximum 300 seconds of input PCM using their existing allowance, and confirmed physical microphone/speaker operation. A persistent reservation ledger and one-run lock prevent automatic retries. Missing measurements stay null; p50/p95 use nearest-rank turn samples. Worker audio readiness is distinct from user-audible latency. Failed/abandoned cases consume reservations and remain visible. Two audio exceptions therefore remain open rather than triggering unapproved reruns.

The user selected manual backup/reset and verified isolated restoration with no automatic retention deletion. Generated SQL and policy files are checksummed privately; restore runs in a separate temporary MySQL project with no exposed ports/shared volume. Reset uses separate maintenance credentials and requires deliberate confirmation, matching restore evidence and stopped services; the existing demo is not reset as part of implementation.

Provide a checksum-verified source archive because this workspace has no Git repository. Exclude credentials, model/cache/dependency binaries, audio and operational data. CI performs offline checks and dependency audits; charged provider tests are never automatic. Clinical/public release, reviewed benchmarks, maintainer ownership, licensing and Git publishing remain explicit later decisions.
