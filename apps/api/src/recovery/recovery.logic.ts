import { randomUUID } from "node:crypto";
import type { Call, Prisma } from "../generated/prisma/client.js";

export const CONSENT_VERSION = "synthetic-recovery-consent-0.6.0";
export const RECOVERY_TEMPLATE =
  "Synthetic demo: Your exercise was interrupted. Reply YES to flag it for staff review or STOP to opt out. Nothing was sent outside this demo.";

// Called under the call row lock, in the same transaction as its final status and audit.
export async function recoveryOnDrop(
  tx: Prisma.TransactionClient,
  call: Call,
  audit: (event: string, payload: Record<string, unknown>) => Promise<void>,
) {
  if (await tx.recoveryMessage.findUnique({ where: { callId: call.id } })) return;
  const voice = await tx.voiceSession.findUnique({ where: { callId: call.id } });
  let skipped = call.escalationLocked
    ? "SAFETY_LOCKED"
    : call.status !== "DROPPED"
      ? "NOT_DROPPED"
      : !call.recoveryConsent || voice?.consentVersion !== CONSENT_VERSION
        ? "NO_CONSENT"
        : null;
  const pending = await tx.intakeRequest.findMany({
    where: { callId: call.id, surgeryId: call.surgeryId, status: { in: ["DRAFT", "CONFIRMED"] } },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  const usable = pending.find((row) => {
    const fields = row.fields as Record<string, unknown>;
    return (
      typeof fields.callback_id === "string" && /^DEMO-[A-Z0-9]{4,24}$/.test(fields.callback_id)
    );
  });
  if (!pending.length) skipped ??= "NO_INCOMPLETE_REQUEST";
  else if (!usable) skipped ??= "NO_DEMO_CONTACT";
  if (skipped || !usable) {
    await audit("RECOVERY_SKIPPED", { reason: skipped });
    return;
  }
  const row = await tx.recoveryMessage.create({
    data: {
      id: randomUUID(),
      surgeryId: call.surgeryId,
      callId: call.id,
      requestId: usable.id,
      callbackId: String((usable.fields as Record<string, unknown>).callback_id),
      consentVersion: CONSENT_VERSION,
      templateVersion: "synthetic-recovery-0.6.0",
      message: RECOVERY_TEMPLATE,
      status: "SIMULATED_SENT",
    },
  });
  await audit("RECOVERY_SIMULATED_SENT", {
    recovery_id: row.id,
    request_id: usable.id,
    consent_version: CONSENT_VERSION,
    template_version: row.templateVersion,
    real_delivery: false,
  });
}
