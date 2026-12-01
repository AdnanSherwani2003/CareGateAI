import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  HttpException,
} from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { DatabaseService } from "../database/database.service.js";
import {
  Prisma,
  type Call,
  type IntakeRequest,
  type AuditEvent,
} from "../generated/prisma/client.js";
import {
  type Principal,
  type WorkerPrincipal,
  type StaffPrincipal,
  tenantScope,
} from "../security/auth.service.js";
import { tokenHash } from "../security/crypto.js";
import { uuid } from "../validation.js";
import { contractValidator } from "@caregate/contracts";
import type { VoiceCreate, VoiceLimits, VoiceObservation } from "../voice/types.js";
import { CONSENT_VERSION, recoveryOnDrop } from "../recovery/recovery.logic.js";
import {
  lookupPatient,
  profileView,
  newPatientCode,
  savePatientRequest,
  validatePatientDetails,
  type PatientLookup,
} from "./patients.logic.js";
import type {
  CallEvent,
  Checkpoint,
  CreateCall,
  RevisionCommand,
  DialogueCommit,
  DialogueSnapshot,
  DraftFields,
} from "./types.js";

export function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value !== null && typeof value === "object")
    return `{${Object.entries(value)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`)
      .join(",")}}`;
  return JSON.stringify(value);
}
const json = (value: unknown): Prisma.InputJsonObject =>
  JSON.parse(JSON.stringify(value)) as Prisma.InputJsonObject;
type Tx = Prisma.TransactionClient;

@Injectable()
export class WorkflowService {
  private readonly validateDraft = contractValidator("DraftIntake");
  constructor(private readonly database: DatabaseService) {}

  async openVoice(body: VoiceCreate, limits: VoiceLimits) {
    const actor: WorkerPrincipal = {
      kind: "worker",
      id: "00000000-0000-4000-8000-000000000005",
      surgeryId: body.surgery_id,
    };
    await this.mutate(actor, body.surgery_id, body.session_id, "voice-create", body, async (tx) => {
      if (!(await tx.surgery.findUnique({ where: { id: body.surgery_id } })))
        throw new BadRequestException("UNKNOWN_PRACTICE");
      const call = await tx.call.create({
        data: {
          id: body.session_id,
          surgeryId: body.surgery_id,
          generationId: randomUUID(),
          recoveryConsent: body.recovery_consent === true,
        },
      });
      await tx.voiceSession.create({
        data: {
          id: body.session_id,
          surgeryId: body.surgery_id,
          callId: call.id,
          proofHash: tokenHash(body.resume_token),
          limits: json(limits),
          consentVersion: body.recovery_consent === true ? CONSENT_VERSION : null,
          expiresAt: new Date(Date.now() + limits.session_seconds * 1000),
        },
      });
      await this.audit(tx, actor, call, "VOICE_SESSION_CREATED", {
        synthetic_only: true,
        limits,
        recovery_consent: body.recovery_consent === true,
        consent_version: body.recovery_consent ? CONSENT_VERSION : null,
      });
      return { session_id: body.session_id };
    });
    return this.voiceRecord(body.session_id, body.resume_token);
  }

  async voiceRecord(id: string, proof?: string, actor?: WorkerPrincipal, allowEnded = false) {
    uuid(id);
    const row = await this.database.db.voiceSession.findUnique({
      where: { id },
      include: { call: true },
    });
    if (
      !row ||
      (actor ? row.surgeryId !== actor.surgeryId : tokenHash(proof ?? "") !== row.proofHash)
    )
      throw new NotFoundException("VOICE_SESSION_NOT_FOUND");
    if (
      !allowEnded &&
      (row.endedReason || row.expiresAt.getTime() <= Date.now() || row.call.status !== "ACTIVE")
    )
      throw new ConflictException("VOICE_SESSION_CLOSED");
    return row;
  }

  async claimVoice(actor: WorkerPrincipal, id: string, jobId: string) {
    await this.database.db.$transaction(async (tx) => {
      const call = await this.lockCall(tx, actor.surgeryId, id);
      this.active(call);
      const row = await tx.voiceSession.findUnique({ where: { id } });
      if (!row || row.endedReason || row.expiresAt.getTime() <= Date.now())
        throw new ConflictException("VOICE_SESSION_CLOSED");
      if (row.workerJobId && row.workerJobId !== jobId)
        throw new ConflictException("VOICE_WORKER_ALREADY_CLAIMED");
      await tx.voiceSession.update({ where: { id }, data: { workerJobId: jobId } });
    });
    const row = await this.voiceRecord(id, undefined, actor);
    return {
      contract_version: "0.5.0",
      session_id: id,
      room_name: `caregate-${id}`,
      participant_identity: `caller-${id}`,
      expires_at: row.expiresAt.toISOString(),
      limits: row.limits,
      call: this.snapshot(row.call),
    };
  }

  async observeVoice(actor: WorkerPrincipal, id: string, body: VoiceObservation) {
    return this.mutate(
      actor,
      actor.surgeryId,
      body.event_id,
      `voice-observe:${id}`,
      body,
      async (tx) => {
        const call = await this.lockCall(tx, actor.surgeryId, id);
        if (call.generationId !== body.generation_id)
          throw new ConflictException("STALE_GENERATION");
        const row = await tx.voiceSession.findUnique({ where: { id } });
        if (!row || row.endedReason || row.expiresAt.getTime() <= Date.now())
          throw new ConflictException("VOICE_SESSION_CLOSED");
        await this.audit(tx, actor, call, `VOICE_${body.event_type}`, body, body.event_id);
        return { session_id: id, recorded: true };
      },
    );
  }

  async finishVoice(actor: WorkerPrincipal, id: string, reason: string, key: string) {
    return this.mutate(actor, actor.surgeryId, key, `voice-end:${id}`, { reason }, async (tx) => {
      const call = await this.lockCall(tx, actor.surgeryId, id);
      const row = await tx.voiceSession.findUnique({ where: { id } });
      if (!row) throw new NotFoundException("VOICE_SESSION_NOT_FOUND");
      if (!row.endedReason) {
        await tx.voiceSession.update({ where: { id }, data: { endedReason: reason } });
        const updated = await tx.call.update({
          where: { id },
          data: {
            status:
              call.status === "ENDED" ? "ENDED" : reason === "DISCONNECTED" ? "DROPPED" : "ENDED",
            revision: { increment: 1 },
          },
        });
        await this.audit(tx, actor, call, "VOICE_SESSION_ENDED", { reason });
        if (reason === "DISCONNECTED")
          await recoveryOnDrop(tx, updated, (event, payload) =>
            this.audit(tx, actor, updated, event, payload),
          );
      }
      return { session_id: id, recorded: true };
    });
  }

  private async mutate(
    actor: Principal,
    surgeryId: string,
    key: string,
    operation: string,
    payload: unknown,
    work: (tx: Tx) => Promise<Record<string, unknown>>,
  ) {
    uuid(key);
    const hash = tokenHash(canonical({ actor_id: actor.id, operation, payload }));
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        return await this.database.db.$transaction(
          async (tx) => {
            const receipt = await tx.operationReceipt.findUnique({
              where: { surgeryId_key: { surgeryId, key } },
            });
            if (receipt) {
              if (receipt.requestHash !== hash)
                throw new ConflictException("IDEMPOTENCY_KEY_REUSED");
              return receipt.response;
            }
            // Reserve the key in the same transaction as the business operation and its audit.
            await tx.operationReceipt.create({
              data: { surgeryId, key, requestHash: hash, response: {} },
            });
            const result = await work(tx);
            await tx.operationReceipt.update({
              where: { surgeryId_key: { surgeryId, key } },
              data: { response: json(result) },
            });
            return json(result);
          },
          {
            isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
            maxWait: 5000,
            timeout: 10000,
          },
        );
      } catch (error) {
        const code = error instanceof Prisma.PrismaClientKnownRequestError ? error.code : undefined;
        if (code !== "P2002" && code !== "P2034") throw error;
        if (attempt === 2) throw new ConflictException("WRITE_CONFLICT");
        await new Promise((resolve) => setTimeout(resolve, 20 * (attempt + 1)));
      }
    }
    throw new ConflictException("WRITE_CONFLICT");
  }

  private async lockCall(tx: Tx, surgeryId: string, id: string) {
    uuid(id);
    const rows = await tx.$queryRaw<
      { id: string }[]
    >`SELECT id FROM calls WHERE surgery_id = ${surgeryId} AND id = ${id} FOR UPDATE`;
    if (rows.length !== 1) throw new NotFoundException("CALL_NOT_FOUND");
    return tx.call.findUniqueOrThrow({ where: { id } });
  }
  private revision(
    call: Call,
    command: Pick<RevisionCommand, "expected_revision" | "generation_id">,
  ) {
    if (call.revision !== command.expected_revision) throw new ConflictException("STALE_REVISION");
    if (call.generationId !== command.generation_id)
      throw new ConflictException("STALE_GENERATION");
  }
  private active(call: Call) {
    if (call.status !== "ACTIVE" || call.escalationLocked)
      throw new ConflictException("CALL_NOT_ROUTINE_ACTIVE");
  }
  private snapshot(call: Call) {
    return {
      call_id: call.id,
      surgery_id: call.surgeryId,
      revision: call.revision,
      generation_id: call.generationId,
      status: call.status,
      escalation_locked: call.escalationLocked,
      recovery_consent: call.recoveryConsent,
    };
  }
  private intakeView(row: IntakeRequest) {
    return {
      request_id: row.id,
      surgery_id: row.surgeryId,
      call_id: row.callId,
      intent: row.intent,
      fields: row.fields,
      status: row.status,
      confirmed_at: row.confirmedAt,
      submitted_at: row.submittedAt,
      reviewed_at: row.reviewedAt,
      created_at: row.createdAt,
      updated_at: row.updatedAt,
    };
  }
  private eventView(row: AuditEvent) {
    return {
      event_id: row.id,
      surgery_id: row.surgeryId,
      call_id: row.callId,
      sequence: row.sequence,
      actor_id: row.actorId,
      actor_type: row.actorType,
      event_type: row.eventType,
      payload: row.payload,
      created_at: row.createdAt,
    };
  }
  private async audit(
    tx: Tx,
    actor: Principal,
    call: Call,
    eventType: string,
    payload: unknown,
    id: string = randomUUID(),
  ) {
    const previous = await tx.auditEvent.findFirst({
      where: { surgeryId: call.surgeryId, callId: call.id },
      orderBy: { sequence: "desc" },
    });
    await tx.auditEvent.create({
      data: {
        id,
        surgeryId: call.surgeryId,
        callId: call.id,
        sequence: (previous?.sequence ?? 0) + 1,
        actorId: actor.id,
        actorType: actor.kind,
        eventType,
        payload: json(payload),
      },
    });
  }

  async create(actor: WorkerPrincipal, key: string, body: CreateCall) {
    if (body.surgery_id !== actor.surgeryId) throw new ForbiddenException("TENANT_REJECTED");
    return this.mutate(actor, actor.surgeryId, key, "create-call", body, async (tx) => {
      const call = await tx.call.create({
        data: { id: body.call_id, surgeryId: actor.surgeryId, generationId: body.generation_id },
      });
      await this.audit(tx, actor, call, "CALL_CREATED", {
        contract_version: body.contract_version,
      });
      return this.snapshot(call);
    });
  }

  async patientLookup(actor: WorkerPrincipal, id: string, key: string, body: PatientLookup) {
    return this.mutate(actor, actor.surgeryId, key, `patient-lookup:${id}`, body, async (tx) => {
      const call = await this.lockCall(tx, actor.surgeryId, id);
      this.revision(call, body);
      this.active(call);
      const failures = await tx.auditEvent.count({
        where: { callId: id, surgeryId: actor.surgeryId, eventType: "PATIENT_LOOKUP_FAILED" },
      });
      if (failures >= 5) throw new HttpException("PATIENT_LOOKUP_LIMIT", 429);
      const patient = await lookupPatient(tx, actor.surgeryId, body);
      await this.audit(tx, actor, call, patient ? "PATIENT_MATCHED" : "PATIENT_LOOKUP_FAILED", {
        synthetic_only: true,
      });
      return {
        call_id: id,
        surgery_id: actor.surgeryId,
        generation_id: call.generationId,
        lookup_id: key,
        patient,
      };
    });
  }

  async patientList(actor: StaffPrincipal, query: Record<string, unknown>) {
    if (Object.keys(query).some((k) => !["surgery_id", "page", "limit"].includes(k)))
      throw new BadRequestException("INVALID_QUERY");
    const ids = tenantScope(actor);
    if (query.surgery_id !== undefined && !ids.includes(String(query.surgery_id)))
      throw new ForbiddenException("TENANT_REJECTED");
    const { page, limit, args } = this.pagination(query);
    const rows = await this.database.db.demoPatient.findMany({
      ...args,
      where: {
        surgeryId: { in: query.surgery_id ? [String(query.surgery_id)] : ids },
        syntheticOnly: true,
      },
    });
    const items = await this.database.db.$transaction(async (tx) =>
      Promise.all(rows.slice(0, limit).map((r) => profileView(tx, r.surgeryId, r.id))),
    );
    return { items, page, limit, has_more: rows.length > limit, synthetic_only: true };
  }

  async dialogue(actor: WorkerPrincipal, id: string, key: string, body: DialogueCommit) {
    return this.mutate(actor, actor.surgeryId, key, `dialogue:${id}`, body, async (tx) => {
      const call = await this.lockCall(tx, actor.surgeryId, id);
      this.revision(call, body);
      this.active(call);
      const next = body.dialogue_state;
      const reply = next.last_reply;
      if (call.dialogueState && !contractValidator("DialogueSnapshot")(call.dialogueState))
        throw new ConflictException("INVALID_STORED_DIALOGUE");
      const previous = call.dialogueState as DialogueSnapshot | null;
      if (previous?.schema_version === "0.9.0" && next.schema_version !== "0.9.0")
        throw new BadRequestException("PATIENT_WORKFLOW_DOWNGRADE_REJECTED");
      if (
        ["0.8.0", "0.9.0"].includes(next.schema_version) !== Boolean(next.conversation) ||
        (next.conversation &&
          (next.conversation.surgery_id !== actor.surgeryId || next.conversation.call_id !== id))
      )
        throw new BadRequestException("INVALID_CONVERSATION_SCOPE");
      if ((next.schema_version === "0.9.0") !== Boolean(next.patient_context))
        throw new BadRequestException("INVALID_PATIENT_CONTEXT");
      if (next.patient_context) {
        const patientContext = next.patient_context;
        if (patientContext.lookup) {
          const receipt = await tx.operationReceipt.findUnique({
            where: {
              surgeryId_key: { surgeryId: actor.surgeryId, key: patientContext.lookup.lookup_id },
            },
          });
          if (
            !receipt ||
            canonical(receipt.response) !== canonical(patientContext.lookup) ||
            patientContext.lookup.call_id !== id ||
            patientContext.lookup.generation_id !== call.generationId ||
            patientContext.lookup.surgery_id !== actor.surgeryId
          )
            throw new BadRequestException("UNVERIFIED_PATIENT_CONTEXT");
        }
        if (patientContext.new_patient_consent && !previous?.patient_context?.new_patient_consent) {
          const consentYes = ["yes", "yes please", "confirm", "that's correct", "correct"].includes(
            body.turn.transcript.trim().toLowerCase(),
          );
          if (!consentYes || previous?.state !== "AWAITING_PATIENT_CONSENT")
            throw new BadRequestException("NEW_PATIENT_CONSENT_REQUIRED");
        }
        if (
          patientContext.generated_patient &&
          (!patientContext.new_patient_consent ||
            patientContext.generated_patient.patient_id !== newPatientCode(actor.surgeryId, id))
        )
          throw new BadRequestException("INVALID_GENERATED_PATIENT");
      }
      const pin = next.policy_pin ?? null;
      const evidence = reply.evidence ?? [];
      const retrieval = reply.retrieval ?? null;
      if (
        body.contract_version !== next.schema_version ||
        reply.contract_version !== body.contract_version
      )
        throw new BadRequestException("DIALOGUE_VERSION_MISMATCH");
      if (
        body.contract_version === "0.3.0" &&
        (pin || evidence.length || retrieval || reply.action === "ANSWER")
      )
        throw new BadRequestException("RETRIEVAL_VERSION_REQUIRED");
      if (pin && pin.surgery_id !== actor.surgeryId)
        throw new BadRequestException("POLICY_TENANT_REJECTED");
      if (previous?.policy_pin && canonical(previous.policy_pin) !== canonical(pin))
        throw new ConflictException("POLICY_SNAPSHOT_PINNED");
      if (retrieval && retrieval.snapshot_id !== (pin?.snapshot_id ?? null))
        throw new BadRequestException("POLICY_SNAPSHOT_MISMATCH");
      if (
        evidence.some(
          (e) =>
            e.surgery_id !== actor.surgeryId ||
            e.snapshot_id !== pin?.snapshot_id ||
            tokenHash(e.passage) !== e.content_hash,
        ) ||
        new Set(evidence.map((e) => e.chunk_id)).size !== evidence.length
      )
        throw new BadRequestException("INVALID_POLICY_EVIDENCE");
      if (reply.action === "ANSWER") {
        if (
          !pin ||
          !evidence.length ||
          retrieval?.outcome !== "ANSWER" ||
          reply.template_id !== "policy_answer" ||
          reply.response_text !==
            `Synthetic demo policy: ${evidence.map((e) => e.passage).join(" ")}` ||
          body.submit_request_id ||
          body.caller_confirmed ||
          body.requests.some((r) => !previous?.queue.includes(r.request_id))
        )
          throw new BadRequestException("SUPPORTED_POLICY_ANSWER_REQUIRED");
      } else if (evidence.length || retrieval?.outcome === "ANSWER") {
        throw new BadRequestException("UNEXPECTED_POLICY_EVIDENCE");
      }
      if (retrieval && reply.trace.safety_route !== "ROUTINE")
        throw new BadRequestException("SAFETY_MUST_BYPASS_RETRIEVAL");
      const latestTurn = await tx.conversationTurn.findFirst({
        where: { callId: id, surgeryId: actor.surgeryId },
        orderBy: { sequence: "desc" },
      });
      const expectedSequence =
        Math.max(previous?.last_sequence ?? 0, latestTurn?.sequence ?? 0) + 1;
      const fingerprint = tokenHash(
        canonical({
          language: body.turn.language ?? "en",
          stt_ok: body.turn.stt_ok ?? true,
          transcript: body.turn.transcript,
        }),
      );
      if (
        body.turn.sequence !== expectedSequence ||
        next.last_sequence !== body.turn.sequence ||
        next.last_turn_id !== body.turn.turn_id ||
        next.input_hash !== fingerprint ||
        reply.call_id !== id ||
        reply.turn_id !== body.turn.turn_id ||
        reply.sequence !== body.turn.sequence ||
        reply.state !== next.state ||
        !reply.durable
      )
        throw new BadRequestException("INVALID_DIALOGUE_CORRELATION");
      const terminal = ["ESCALATED", "HANDOFF", "COMPLETE"].includes(next.state);
      const requiredAction: Record<string, string[]> = {
        READY: ["ASK", "RECORDED", "ANSWER"],
        COLLECTING_NAME: ["ASK", "RECORDED"],
        COLLECTING_CALLBACK: ["ASK", "RECORDED"],
        COLLECTING_DOB: ["ASK", "RECORDED"],
        COLLECTING_PATIENT_ID: ["ASK", "RECORDED"],
        COLLECTING_DATE: ["ASK", "RECORDED"],
        COLLECTING_TIME: ["ASK", "RECORDED"],
        CHOOSING_HISTORY: ["ASK", "RECORDED"],
        AWAITING_PATIENT_CONSENT: ["ASK"],
        CORRECTING: ["ASK", "ANSWER"],
        AWAITING_CONFIRMATION: ["CONFIRM", "RECORDED"],
        OFFERING_HANDOFF: ["OFFER_HANDOFF"],
        HANDOFF: ["HANDOFF"],
        COMPLETE: ["COMPLETE"],
        ESCALATED: ["STOP"],
      };
      if (!requiredAction[next.state]?.includes(reply.action))
        throw new BadRequestException("INVALID_DIALOGUE_ACTION");
      if (
        next.state === "AWAITING_CONFIRMATION" &&
        ![
          "confirm",
          "recorded_next",
          ...(next.schema_version === "0.9.0" ? ["patient_confirm"] : []),
        ].includes(reply.template_id)
      )
        throw new BadRequestException("INVALID_CONFIRMATION_PROMPT");
      const stopping = ["EMERGENCY", "URGENT", "UNCERTAIN"].includes(reply.trace.safety_route);
      if (stopping !== (next.state === "ESCALATED"))
        throw new BadRequestException("INVALID_SAFETY_ROUTE");
      if (
        next.state === "ERROR" ||
        terminal !== (body.status === "ENDED") ||
        body.escalation_locked !== (next.state === "ESCALATED")
      )
        throw new BadRequestException("INVALID_DIALOGUE_LIFECYCLE");
      if (next.active_request_id !== (terminal ? null : (next.queue[0] ?? null)))
        throw new BadRequestException("INVALID_ACTIVE_REQUEST");
      const yes = ["yes", "yes please", "confirm", "that's correct", "correct"].includes(
        body.turn.transcript
          .normalize("NFKC")
          .replaceAll("’", "'")
          .trim()
          .replace(/\s+/g, " ")
          .toLowerCase(),
      );
      if (
        next.handoff_requested &&
        !(next.state === "HANDOFF" && previous?.state === "OFFERING_HANDOFF" && yes)
      )
        throw new BadRequestException("HANDOFF_CONSENT_REQUIRED");
      if (next.state === "HANDOFF" && !next.handoff_requested)
        throw new BadRequestException("HANDOFF_CONSENT_REQUIRED");
      if (
        (body.submit_request_id !== null) !== body.caller_confirmed ||
        (reply.action === "RECORDED") !== (body.submit_request_id !== null)
      )
        throw new BadRequestException("INVALID_SUBMISSION_ACTION");
      if (
        body.escalation_locked &&
        (body.requests.length ||
          body.submit_request_id ||
          reply.action !== "STOP" ||
          reply.trace.provider_called)
      )
        throw new BadRequestException("ESCALATION_MUST_BYPASS_ROUTINE_WORK");
      let selected: IntakeRequest | null = null;
      if (body.submit_request_id) {
        selected = await tx.intakeRequest.findFirst({
          where: { id: body.submit_request_id, callId: id, surgeryId: actor.surgeryId },
        });
        const supplied = body.requests.find((r) => r.request_id === body.submit_request_id);
        if (
          !yes ||
          previous?.state !== "AWAITING_CONFIRMATION" ||
          ![
            "confirm",
            "recorded_next",
            ...(previous.schema_version === "0.9.0" ? ["patient_confirm"] : []),
          ].includes(previous.last_reply.template_id) ||
          previous.active_request_id !== body.submit_request_id ||
          !selected ||
          !supplied ||
          !["DRAFT", "CONFIRMED"].includes(selected.status) ||
          canonical(selected.fields) !== canonical(supplied.fields) ||
          selected.intent !== supplied.intent ||
          !this.validateDraft(supplied) ||
          !supplied.fields.patient_name ||
          !supplied.fields.callback_id
        )
          throw new ConflictException("FRESH_CONFIRMATION_REQUIRED");
      }
      if (new Set(body.requests.map((r) => r.request_id)).size !== body.requests.length)
        throw new BadRequestException("DUPLICATE_REQUEST_ID");
      for (const draft of body.requests) {
        const existing = await tx.intakeRequest.findUnique({ where: { id: draft.request_id } });
        if (existing && (existing.callId !== id || existing.surgeryId !== actor.surgeryId))
          throw new ConflictException("REQUEST_ID_UNAVAILABLE");
        const same =
          existing &&
          existing.intent === draft.intent &&
          canonical(existing.fields) === canonical(draft.fields);
        if (reply.action === "ANSWER" && !same)
          throw new BadRequestException("POLICY_ANSWER_CANNOT_CHANGE_INTAKE");
        if (existing && ["SUBMITTED", "REVIEWED"].includes(existing.status) && !same)
          throw new ConflictException("SUBMITTED_REQUEST_IMMUTABLE");
        if (!existing)
          await tx.intakeRequest.create({
            data: {
              id: draft.request_id,
              surgeryId: actor.surgeryId,
              callId: id,
              intent: draft.intent,
              fields: json(draft.fields),
            },
          });
        else if (!same)
          await tx.intakeRequest.update({
            where: { id: existing.id },
            data: {
              intent: draft.intent,
              fields: json(draft.fields),
              status: "DRAFT",
              confirmedAt: null,
            },
          });
      }
      if (selected) {
        if (next.patient_context) {
          validatePatientDetails(
            selected.fields as DraftFields,
            selected.intent,
            next.patient_context,
          );
          await savePatientRequest(tx, actor.surgeryId, id, selected, next.patient_context);
        }
        await tx.intakeRequest.update({
          where: { id: selected.id },
          data: { status: "SUBMITTED", confirmedAt: new Date(), submittedAt: new Date() },
        });
        await this.audit(tx, actor, call, "REQUEST_CONFIRMED", {
          request_id: selected.id,
          revision: call.revision + 1,
          turn_id: body.turn.turn_id,
        });
        await this.audit(tx, actor, call, "REQUEST_SUBMITTED", {
          request_id: selected.id,
          revision: call.revision + 1,
          turn_id: body.turn.turn_id,
        });
      }
      const records = await tx.intakeRequest.findMany({
        where: { callId: id, surgeryId: actor.surgeryId },
      });
      if (next.state === "AWAITING_CONFIRMATION") {
        const active = records.find((r) => r.id === next.active_request_id);
        const fields = active?.fields as Record<string, unknown> | undefined;
        if (!fields?.patient_name || !fields.callback_id)
          throw new BadRequestException("REQUIRED_FIELDS_MISSING");
        if (next.patient_context && active)
          validatePatientDetails(active.fields as DraftFields, active.intent, next.patient_context);
      }
      const pending = records
        .filter((r) => ["DRAFT", "CONFIRMED"].includes(r.status))
        .map((r) => r.id)
        .sort();
      const completed = records
        .filter((r) => ["SUBMITTED", "REVIEWED"].includes(r.status))
        .map((r) => r.id)
        .sort();
      if (
        records.length > 8 ||
        new Set(next.queue).size !== next.queue.length ||
        new Set(next.completed_ids).size !== next.completed_ids.length ||
        canonical([...next.queue].sort()) !== canonical(pending) ||
        canonical([...next.completed_ids].sort()) !== canonical(completed)
      )
        throw new BadRequestException("INVALID_DIALOGUE_QUEUE");
      await tx.conversationTurn.create({
        data: {
          id: body.turn.turn_id,
          surgeryId: actor.surgeryId,
          callId: id,
          sequence: body.turn.sequence,
          generationId: body.generation_id,
          transcript: body.turn.transcript,
          reply: json(reply),
        },
      });
      const updated = await tx.call.update({
        where: { id },
        data: {
          revision: { increment: 1 },
          status: body.status,
          escalationLocked: body.escalation_locked,
          recoveryConsent: body.escalation_locked ? false : call.recoveryConsent,
          dialogueState: json(next),
        },
      });
      await this.audit(
        tx,
        actor,
        updated,
        body.escalation_locked
          ? "SAFETY_ESCALATED"
          : next.handoff_requested
            ? "HANDOFF_REQUESTED"
            : "DIALOGUE_SAVED",
        {
          turn_id: body.turn.turn_id,
          state: next.state,
          revision: updated.revision,
          trace: reply.trace,
          policy_pin: pin,
          evidence,
          retrieval,
        },
      );
      return { ...this.snapshot(updated), dialogue_state: next };
    });
  }

  async checkpoint(actor: WorkerPrincipal, id: string, key: string, body: Checkpoint) {
    return this.mutate(actor, actor.surgeryId, key, `checkpoint:${id}`, body, async (tx) => {
      const call = await this.lockCall(tx, actor.surgeryId, id);
      if (call.dialogueState) throw new ConflictException("DIALOGUE_ENDPOINT_REQUIRED");
      this.revision(call, body);
      if (call.status === "ENDED" || call.escalationLocked)
        throw new ConflictException("CALL_ENDED");
      if (call.status === "DROPPED" && body.status === "ACTIVE")
        throw new ConflictException("CLAIM_REQUIRED");
      if (
        body.escalation_locked &&
        (body.status !== "ENDED" || body.recovery_consent || body.requests.length)
      )
        throw new BadRequestException("ESCALATION_MUST_END_ROUTINE_WORK");
      const ids = body.requests.map((r) => r.request_id);
      if (new Set(ids).size !== ids.length) throw new BadRequestException("DUPLICATE_REQUEST_ID");
      for (const draft of body.requests) {
        const existing = await tx.intakeRequest.findUnique({ where: { id: draft.request_id } });
        if (existing && (existing.surgeryId !== actor.surgeryId || existing.callId !== id))
          throw new ConflictException("REQUEST_ID_UNAVAILABLE");
        const same =
          existing &&
          existing.intent === draft.intent &&
          canonical(existing.fields) === canonical(draft.fields);
        if (existing && ["SUBMITTED", "REVIEWED"].includes(existing.status) && !same)
          throw new ConflictException("SUBMITTED_REQUEST_IMMUTABLE");
        if (!existing) {
          await tx.intakeRequest.create({
            data: {
              id: draft.request_id,
              surgeryId: actor.surgeryId,
              callId: id,
              intent: draft.intent,
              fields: json(draft.fields),
            },
          });
        } else if (!same) {
          await tx.intakeRequest.update({
            where: { id: existing.id },
            data: {
              intent: draft.intent,
              fields: json(draft.fields),
              status: "DRAFT",
              confirmedAt: null,
            },
          });
        }
      }
      if ((await tx.intakeRequest.count({ where: { callId: id, surgeryId: actor.surgeryId } })) > 8)
        throw new BadRequestException("REQUEST_LIMIT");
      const updated = await tx.call.update({
        where: { id },
        data: {
          revision: { increment: 1 },
          status: body.status,
          escalationLocked: body.escalation_locked,
          recoveryConsent: body.recovery_consent,
        },
      });
      await this.audit(
        tx,
        actor,
        updated,
        body.escalation_locked ? "SAFETY_ESCALATED" : "CHECKPOINT_SAVED",
        { revision: updated.revision, request_ids: ids, recovery_consent: updated.recoveryConsent },
      );
      return this.snapshot(updated);
    });
  }

  async claim(
    actor: WorkerPrincipal,
    id: string,
    key: string,
    body: { expected_revision: number; new_generation_id: string },
  ) {
    return this.mutate(actor, actor.surgeryId, key, `claim:${id}`, body, async (tx) => {
      const call = await this.lockCall(tx, actor.surgeryId, id);
      if (
        call.revision !== body.expected_revision ||
        call.status === "ENDED" ||
        call.escalationLocked ||
        call.generationId === body.new_generation_id
      )
        throw new ConflictException("CLAIM_REJECTED");
      const updated = await tx.call.update({
        where: { id },
        data: {
          generationId: body.new_generation_id,
          revision: { increment: 1 },
          status: "ACTIVE",
        },
      });
      await this.audit(tx, actor, updated, "GENERATION_CLAIMED", {
        revision: updated.revision,
        generation_id: updated.generationId,
      });
      return this.snapshot(updated);
    });
  }

  async event(actor: WorkerPrincipal, id: string, key: string, body: CallEvent) {
    return this.mutate(actor, actor.surgeryId, key, `event:${id}`, body, async (tx) => {
      const call = await this.lockCall(tx, actor.surgeryId, id);
      if (call.dialogueState && body.event_type === "TURN_RECEIVED")
        throw new ConflictException("DIALOGUE_ENDPOINT_REQUIRED");
      this.active(call);
      if (call.generationId !== body.generation_id) throw new ConflictException("STALE_GENERATION");
      if (body.event_type === "TURN_RECEIVED") {
        if (!body.transcript) throw new BadRequestException("TRANSCRIPT_REQUIRED");
        await tx.conversationTurn.create({
          data: {
            id: body.event_id,
            surgeryId: actor.surgeryId,
            callId: id,
            generationId: body.generation_id,
            sequence: body.sequence,
            transcript: body.transcript,
          },
        });
      } else if (body.transcript !== null) throw new BadRequestException("UNEXPECTED_TRANSCRIPT");
      await this.audit(
        tx,
        actor,
        call,
        body.event_type,
        {
          sequence: body.sequence,
          generation_id: body.generation_id,
          contract_version: body.contract_version,
        },
        body.event_id,
      );
      return { event_id: body.event_id, call_id: id, recorded: true };
    });
  }

  private async request(actor: Principal, id: string) {
    uuid(id);
    const result = await this.database.db.intakeRequest.findFirst({
      where: { id, surgeryId: { in: tenantScope(actor) } },
    });
    if (!result) throw new NotFoundException("REQUEST_NOT_FOUND");
    return result;
  }

  async recoveryReply(
    actor: StaffPrincipal,
    id: string,
    body: {
      event_id: string;
      expected_revision: number;
      generation_id: string;
      reply: "YES" | "STOP" | "UNKNOWN";
    },
  ) {
    uuid(id);
    const found = await this.database.db.recoveryMessage.findFirst({
      where: { id, surgeryId: { in: tenantScope(actor) } },
    });
    if (!found) throw new NotFoundException("RECOVERY_NOT_FOUND");
    return this.mutate(
      actor,
      found.surgeryId,
      body.event_id,
      `recovery-reply:${id}`,
      body,
      async (tx) => {
        const call = await this.lockCall(tx, found.surgeryId, found.callId);
        this.revision(call, body);
        const row = await tx.recoveryMessage.findUniqueOrThrow({ where: { id } });
        if (row.status === "OPTED_OUT" && body.reply !== "STOP")
          throw new ConflictException("RECOVERY_OPTED_OUT");
        const status = body.reply === "STOP" ? "OPTED_OUT" : "NEEDS_REVIEW";
        if (row.status === status && row.lastReply === body.reply)
          return { ...this.snapshot(call), recovery_id: id, status };
        await tx.recoveryMessage.update({ where: { id }, data: { status, lastReply: body.reply } });
        const updated = await tx.call.update({
          where: { id: call.id },
          data: {
            revision: { increment: 1 },
            ...(body.reply === "STOP" ? { recoveryConsent: false } : {}),
          },
        });
        await this.audit(
          tx,
          actor,
          updated,
          body.reply === "STOP"
            ? "RECOVERY_OPTED_OUT"
            : body.reply === "YES"
              ? "RECOVERY_REVIEW_REQUESTED"
              : "RECOVERY_REPLY_UNKNOWN",
          {
            recovery_id: id,
            reply: body.reply,
            real_delivery: false,
            automatically_resumed: false,
          },
        );
        return { ...this.snapshot(updated), recovery_id: id, status };
      },
    );
  }

  async recordEvaluation(
    actor: WorkerPrincipal,
    body: {
      run_id: string;
      surgery_id: string;
      fixture_version: string;
      runner_version: string;
      model_id: string;
      samples: number;
      passed: number;
    },
  ) {
    if (actor.surgeryId !== body.surgery_id) throw new ForbiddenException("TENANT_REJECTED");
    if (body.passed > body.samples) throw new BadRequestException("INVALID_EVALUATION_COUNTS");
    return this.mutate(
      actor,
      actor.surgeryId,
      body.run_id,
      "evaluation-record",
      body,
      async (tx) => {
        await tx.evaluationRun.create({
          data: {
            id: body.run_id,
            surgeryId: actor.surgeryId,
            fixtureVersion: body.fixture_version,
            runnerVersion: body.runner_version,
            modelId: body.model_id,
            samples: body.samples,
            passed: body.passed,
          },
        });
        return { run_id: body.run_id, surgery_id: actor.surgeryId, recorded: true };
      },
    );
  }
  async confirm(actor: WorkerPrincipal, id: string, key: string, body: RevisionCommand) {
    const request = await this.request(actor, id);
    return this.mutate(actor, actor.surgeryId, key, `confirm:${id}`, body, async (tx) => {
      const call = await this.lockCall(tx, actor.surgeryId, request.callId);
      if (call.dialogueState) throw new ConflictException("DIALOGUE_ENDPOINT_REQUIRED");
      this.revision(call, body);
      this.active(call);
      const draft = await tx.intakeRequest.findUniqueOrThrow({ where: { id } });
      if (draft.status !== "DRAFT") throw new ConflictException("REQUEST_NOT_DRAFT");
      if (!this.validateDraft({ request_id: draft.id, intent: draft.intent, fields: draft.fields }))
        throw new BadRequestException("INVALID_STORED_DRAFT");
      const fields = draft.fields as Record<string, unknown>;
      if (!fields.patient_name || !fields.callback_id)
        throw new BadRequestException("REQUIRED_FIELDS_MISSING");
      await tx.intakeRequest.update({
        where: { id },
        data: { status: "CONFIRMED", confirmedAt: new Date() },
      });
      const updated = await tx.call.update({
        where: { id: call.id },
        data: { revision: { increment: 1 } },
      });
      await this.audit(tx, actor, updated, "REQUEST_CONFIRMED", {
        request_id: id,
        revision: updated.revision,
      });
      return { ...this.snapshot(updated), request_id: id, request_status: "CONFIRMED" };
    });
  }
  async submit(actor: WorkerPrincipal, id: string, key: string, body: RevisionCommand) {
    const request = await this.request(actor, id);
    return this.mutate(actor, actor.surgeryId, key, `submit:${id}`, body, async (tx) => {
      const call = await this.lockCall(tx, actor.surgeryId, request.callId);
      if (call.dialogueState) throw new ConflictException("DIALOGUE_ENDPOINT_REQUIRED");
      this.revision(call, body);
      this.active(call);
      const draft = await tx.intakeRequest.findUniqueOrThrow({ where: { id } });
      if (draft.status !== "CONFIRMED" || !draft.confirmedAt)
        throw new ConflictException("CONFIRMATION_REQUIRED");
      await tx.intakeRequest.update({
        where: { id },
        data: { status: "SUBMITTED", submittedAt: new Date() },
      });
      const updated = await tx.call.update({
        where: { id: call.id },
        data: { revision: { increment: 1 } },
      });
      await this.audit(tx, actor, updated, "REQUEST_SUBMITTED", {
        request_id: id,
        revision: updated.revision,
      });
      return {
        ...this.snapshot(updated),
        request_id: id,
        request_status: "SUBMITTED",
        booked: false,
      };
    });
  }
  async review(actor: StaffPrincipal, id: string, key: string, body: RevisionCommand) {
    const request = await this.request(actor, id);
    return this.mutate(actor, request.surgeryId, key, `review:${id}`, body, async (tx) => {
      const call = await this.lockCall(tx, request.surgeryId, request.callId);
      this.revision(call, body);
      const current = await tx.intakeRequest.findUniqueOrThrow({ where: { id } });
      if (current.status !== "SUBMITTED") throw new ConflictException("REQUEST_NOT_SUBMITTED");
      await tx.intakeRequest.update({
        where: { id },
        data: { status: "REVIEWED", reviewedAt: new Date() },
      });
      const updated = await tx.call.update({
        where: { id: call.id },
        data: { revision: { increment: 1 } },
      });
      await this.audit(tx, actor, updated, "REQUEST_REVIEWED", {
        request_id: id,
        revision: updated.revision,
      });
      return { ...this.snapshot(updated), request_id: id, request_status: "REVIEWED" };
    });
  }

  async detail(actor: Principal, id: string) {
    uuid(id);
    const call = await this.database.db.call.findFirst({
      where: { id, surgeryId: { in: tenantScope(actor) } },
      include: {
        requests: { orderBy: [{ createdAt: "asc" }, { id: "asc" }] },
        turns: { orderBy: { sequence: "asc" } },
      },
    });
    if (!call) throw new NotFoundException("CALL_NOT_FOUND");
    return {
      ...this.snapshot(call),
      dialogue_state: call.dialogueState,
      requests: call.requests.map((r) => this.intakeView(r)),
      turns: call.turns.map((t) => ({
        turn_id: t.id,
        sequence: t.sequence,
        generation_id: t.generationId,
        transcript: t.transcript,
        reply: t.reply,
        created_at: t.createdAt,
      })),
    };
  }
  async events(actor: Principal, id: string, query: Record<string, unknown>) {
    await this.detail(actor, id);
    if (Object.keys(query).some((k) => !["page", "limit"].includes(k)))
      throw new BadRequestException("INVALID_QUERY");
    const { page, limit, args } = this.pagination(query);
    const rows = await this.database.db.auditEvent.findMany({
      ...args,
      orderBy: { sequence: "asc" },
      where: { callId: id, surgeryId: { in: tenantScope(actor) } },
    });
    return {
      items: rows.slice(0, limit).map((r) => this.eventView(r)),
      page,
      limit,
      has_more: rows.length > limit,
    };
  }
  private pagination(query: Record<string, unknown>) {
    const page = String(query.page ?? "1"),
      limit = String(query.limit ?? "20");
    if (!/^[1-9][0-9]{0,3}$/.test(page) || !/^[1-9][0-9]?$/.test(limit) || Number(limit) > 50)
      throw new BadRequestException("INVALID_PAGINATION");
    return {
      page: Number(page),
      limit: Number(limit),
      args: {
        skip: (Number(page) - 1) * Number(limit),
        take: Number(limit) + 1,
        orderBy: [{ createdAt: "desc" as const }, { id: "desc" as const }],
      },
    };
  }
  async list(
    actor: StaffPrincipal,
    resource: "calls" | "requests" | "safety",
    query: Record<string, unknown>,
  ) {
    if (Object.keys(query).some((k) => !["surgery_id", "page", "limit"].includes(k)))
      throw new BadRequestException("INVALID_QUERY");
    const ids = tenantScope(actor);
    if (
      query.surgery_id !== undefined &&
      (typeof query.surgery_id !== "string" || !ids.includes(query.surgery_id))
    )
      throw new ForbiddenException("TENANT_REJECTED");
    const { page, limit, args } = this.pagination(query);
    const surgeryId = { in: query.surgery_id ? [String(query.surgery_id)] : ids };
    let items: Record<string, unknown>[];
    if (resource === "calls")
      items = (await this.database.db.call.findMany({ ...args, where: { surgeryId } })).map(
        (r) => ({ ...this.snapshot(r), created_at: r.createdAt }),
      );
    else if (resource === "requests")
      items = (
        await this.database.db.intakeRequest.findMany({ ...args, where: { surgeryId } })
      ).map((r) => this.intakeView(r));
    else
      items = (
        await this.database.db.auditEvent.findMany({
          ...args,
          where: { surgeryId, eventType: "SAFETY_ESCALATED" },
        })
      ).map((r) => this.eventView(r));
    return { items: items.slice(0, limit), page, limit, has_more: items.length > limit };
  }
}
