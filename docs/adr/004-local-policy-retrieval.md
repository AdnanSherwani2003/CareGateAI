# ADR-004: practice-scoped extractive BM25

Status: accepted for the synthetic demo; reviewed/revised 0.1.1 sources activated with user approval (D-05). Date: 29 November 2026.

Use rank-bm25 0.2.2 with locked NumPy and no model/vector service. The [upstream library](https://github.com/dorianbrown/rank_bm25) leaves preprocessing to the caller; this application owns normalization, tenant selection and evidence validation.

Ingest strict JSON handbooks and use one bounded whole section per chunk. Load a practice-specific corpus before scoring. Return exact cited passages, requiring positive scores, complete requested-topic coverage and complete informative-token coverage. These deliberately conservative settings are validated against the initial 20 developer fixtures and additional negatives; broader D-05/D-06 calibration remains open.

Persist snapshot pins, passages, hashes and metrics with each applicable turn. The worker validates source membership; NestJS independently validates tenant, pin immutability, text/evidence consistency and transactional state. New worker writes use dialogue 0.4.0 while 0.3.0 snapshots remain readable.

Validate/build all candidates before atomic manifest activation. Retain archives for pinned calls and rollback. Publication is a single-operator local workflow; staff activation UI, hybrid retrieval and deployment-owned storage remain later work. The catalog was initially disabled pending content review. Following the review and 0.1.1 revisions, the user authorized synthetic-demo activation on 29 November 2026; isolated tests cannot change the interactive setting. Clinical approval remains unresolved independently.
