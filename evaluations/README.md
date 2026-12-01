# Evaluation foundation

`fixtures/mock-scenarios.json` contains 12 deterministic scripts. Three ask the identical opening-hours question at different practices. Others exercise contract examples for administrative procedures, unavailable policy, an injection-shaped string, a literal escalation marker, and multiple intents.

These are seed examples for the agreed 50-scenario suite, not the completed suite. The multiple-intent example does not implement a queue. The escalation marker does not classify symptoms. The injection example does not prove general injection resistance.

Phase 3 adds a separate working text state machine, tested in `services/ai-agent/tests/test_dialogue.py`, and `fixtures/synthetic-safety-v0.3.json`: 28 versioned engineering rule cases. Tests exercise multi-turn queueing/corrections, terminal locks, no-provider stop paths, strict proposals, output gating and restart/error recovery. They do not establish clinical sensitivity, general injection resistance, speech accuracy or independent AI quality. The 50-scenario release evaluation is still pending. `scripts/dialogue-demo.py` exercises the real Python → backend → MySQL path and is included in the isolated backend suite.

`caregate-agent evaluate` checks the exact-match mock pipeline and emits an explicitly labelled contract smoke report. Cross-language validators also read the same malformed turn fixtures. Future AI evaluation must score an independent labelled set against actual model outputs, include audio, and record failures and denominators.

Phase 4 adds `fixtures/retrieval-v0.4.json`: 20 labelled extractive cases (15 supported, five unsupported). Run `caregate-agent evaluate-retrieval --synthetic-only` for expected/actual actions, cited evidence, scores, coverage, timings, denominators and leakage count. It uses a temporary fixture catalog and cannot enable the interactive catalog. Additional conflict, tamper, tenancy, publication and restart cases run in pytest. This is not the independent final 50-case release evaluation.
