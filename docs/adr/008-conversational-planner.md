# ADR-008: semantic planning around authoritative administrative tools

Status: implemented and locally activated on 30 November 2026. The user configured their OpenAI API key/model; the separately approved hosted text check passed 14/14 turns with 13 requests. No new speech test was run.

The deterministic intent parser classified ordinary greetings/audio checks as unsupported requests. The user requested an LLM-powered synthetic receptionist with conversational context and fictional demo examples, while preserving safety and transactional confirmation. They selected an OpenAI-compatible hosted API and then OpenAI for setup.

Add one bounded Chat Completions adapter using the existing Python standard library, one typed conversational proposal/memory contract, and one local fictional example tool. The dialogue engine interprets validated acts and uses its existing retrieval/intake/persistence paths. The model has no direct database, communication or tool-execution authority and cannot author spoken facts. Keep deterministic safety before inference and complete read-backs before explicit yes. Retain the rule provider for explicit offline use.

Persist at most eight messages plus policy-topic/demo-list context in dialogue 0.8 JSON, scoped by practice and call. Preserve old wire versions and require no database migration. Topic context may be added to a policy follow-up but cannot replace or strip the original question; lexical support, exact citations and snapshot integrity remain mandatory.

Fictional patients can populate drafts on selection; doctor/slot examples remain read-only illustrations. Broader scheduling, free-form model-written clinical/policy speech and new outbound communications are outside this change. Hosted transport errors cause a controlled clarification rather than an unsupported-request handoff or fabricated success.

Regression tests use controlled proposals plus actual HTTP/API/MySQL boundaries. Hosted-model understanding needs a separate opted-in text smoke; speech tests require a separately approved audio allowance. Model/account availability and clinical approval remain external gates.
