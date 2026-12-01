import {
  BadRequestException,
  ConflictException,
  Injectable,
  OnModuleDestroy,
  OnModuleInit,
  UnauthorizedException,
} from "@nestjs/common";
import { WebhookReceiver } from "livekit-server-sdk";
import { randomUUID } from "node:crypto";
import { DatabaseService } from "../database/database.service.js";
import { WorkflowService } from "../workflow/workflow.service.js";
import { VoiceService } from "../voice/voice.service.js";
import { tokenHash } from "../security/crypto.js";
import type { VoiceLimits } from "../voice/types.js";

@Injectable()
export class RecoveryService implements OnModuleInit, OnModuleDestroy {
  private timer?: ReturnType<typeof setInterval>;
  private reconciling = false;
  constructor(
    private readonly database: DatabaseService,
    private readonly workflow: WorkflowService,
    private readonly voice: VoiceService,
  ) {}
  onModuleInit() {
    if (this.database.enabled && process.env.LIVEKIT_API_KEY && process.env.LIVEKIT_API_SECRET) {
      this.timer = setInterval(() => {
        void this.reconcile().catch(() => {});
      }, 1000);
      this.timer.unref();
    }
  }
  onModuleDestroy() {
    clearInterval(this.timer);
  }
  async webhook(raw: Buffer | undefined, authorization: string | undefined) {
    if (
      !raw ||
      raw.length > 16384 ||
      !process.env.LIVEKIT_API_KEY ||
      !process.env.LIVEKIT_API_SECRET
    )
      throw new UnauthorizedException("WEBHOOK_REJECTED");
    let event;
    try {
      event = await new WebhookReceiver(
        process.env.LIVEKIT_API_KEY,
        process.env.LIVEKIT_API_SECRET,
      ).receive(raw.toString("utf8"), authorization);
    } catch {
      throw new UnauthorizedException("WEBHOOK_REJECTED");
    }
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(event.id))
      throw new BadRequestException("INVALID_WEBHOOK_ID");
    const id = /^caregate-([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})$/.exec(
      event.room?.name ?? "",
    )?.[1];
    if (!id) return { recorded: false };
    const row = await this.database.db.voiceSession.findUnique({ where: { id } });
    if (!row) return { recorded: false };
    const hash = tokenHash(raw.toString("utf8"));
    return this.database.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM calls WHERE id = ${row.callId} AND surgery_id = ${row.surgeryId} FOR UPDATE`;
      const receipt = await tx.webhookReceipt.findUnique({ where: { id: event.id } });
      if (receipt) {
        if (receipt.payloadHash !== hash) throw new ConflictException("WEBHOOK_ID_REUSED");
        return { recorded: true };
      }
      await tx.webhookReceipt.create({ data: { id: event.id, payloadHash: hash } });
      const current = await tx.voiceSession.findUniqueOrThrow({ where: { id } });
      if (current.endedReason) return { recorded: true };
      const caller = event.participant?.identity === `caller-${id}`;
      if (
        event.event === "room_finished" ||
        (caller && ["participant_left", "participant_connection_aborted"].includes(event.event))
      ) {
        // Use receipt time for conservative grace. Provider presence is authoritative at expiry,
        // so replayed/out-of-order leave/join events cannot create a false recovery.
        if (!current.disconnectedAt)
          await tx.voiceSession.update({ where: { id }, data: { disconnectedAt: new Date() } });
      }
      return { recorded: true };
    });
  }
  async reconcile() {
    if (this.reconciling) return;
    this.reconciling = true;
    try {
      const rows = await this.database.db.voiceSession.findMany({
        where: { endedReason: null, disconnectedAt: { not: null } },
        take: 20,
      });
      for (const row of rows) {
        const grace = (row.limits as unknown as VoiceLimits).reconnect_grace_seconds;
        if (Date.now() - row.disconnectedAt!.getTime() < grace * 1000) continue;
        if (await this.voice.callerPresent(row.id)) {
          await this.database.db.voiceSession.update({
            where: { id: row.id },
            data: { disconnectedAt: null },
          });
          continue;
        }
        await this.workflow.finishVoice(
          { kind: "worker", id: "00000000-0000-4000-8000-000000000005", surgeryId: row.surgeryId },
          row.id,
          "DISCONNECTED",
          randomUUID(),
        );
        await this.voice.removeRoom(row.id);
      }
    } finally {
      this.reconciling = false;
    }
  }
}
