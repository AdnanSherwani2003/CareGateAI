/** Offline I/O-boundary evaluation of the production recovery function, not a policy copy. */
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { recoveryOnDrop, CONSENT_VERSION } from "../apps/api/dist/recovery/recovery.logic.js";

const fixtureBytes = readFileSync("evaluations/fixtures/release-v0.7.json");
const fixture = JSON.parse(fixtureBytes);
const results = [];
for (const test of fixture.cases.filter((row) => row.category === "recovery")) {
  const messages = [];
  const events = [];
  const call = {
    id: "offline-call",
    surgeryId: test.surgery_id,
    status: "DROPPED",
    recoveryConsent: true,
    escalationLocked: false,
    ...test.call,
  };
  const tx = {
    recoveryMessage: {
      findUnique: async ({ where }) => {
        assert.equal(where.callId, call.id);
        return messages[0] ?? null;
      },
      create: async ({ data }) => {
        assert.equal(data.surgeryId, call.surgeryId);
        assert.equal(data.callId, call.id);
        const row = { ...data };
        messages.push(row);
        return row;
      },
    },
    voiceSession: {
      findUnique: async ({ where }) => {
        assert.equal(where.callId, call.id);
        return { consentVersion: CONSENT_VERSION };
      },
    },
    intakeRequest: {
      findMany: async ({ where }) => {
        assert.deepEqual(where, {
          callId: call.id,
          surgeryId: call.surgeryId,
          status: { in: ["DRAFT", "CONFIRMED"] },
        });
        return test.requests;
      },
    },
  };
  let error = null;
  try {
    const audit = async (event, payload) => events.push({ event, payload });
    await recoveryOnDrop(tx, call, audit);
    if (test.replay) await recoveryOnDrop(tx, call, audit);
    assert.equal(messages.length, test.expected_messages);
    if (test.skip_reason) {
      assert.equal(events.length, 1);
      assert.equal(events[0].event, "RECOVERY_SKIPPED");
      assert.equal(events[0].payload.reason, test.skip_reason);
    } else {
      assert.equal(events.length, 1);
      assert.equal(events[0].event, "RECOVERY_SIMULATED_SENT");
      assert.equal(events[0].payload.real_delivery, false);
      assert.equal(messages[0].status, "SIMULATED_SENT");
      assert.equal(messages[0].callbackId, "DEMO-RELEASE01");
    }
  } catch (failure) {
    error = failure.message;
  }
  results.push({ id: test.id, passed: error === null, error, messages: messages.length });
}
mkdirSync("evaluations/reports", { recursive: true });
writeFileSync(
  "evaluations/reports/recovery-offline.json",
  JSON.stringify(
    {
      fixture_version: fixture.version,
      fixture_sha256: createHash("sha256").update(fixtureBytes).digest("hex"),
      results,
    },
    null,
    2,
  ) + "\n",
);
console.log(
  JSON.stringify({
    recovery_cases: results.length,
    passed: results.filter((r) => r.passed).length,
  }),
);
if (results.some((row) => !row.passed)) process.exitCode = 1;
