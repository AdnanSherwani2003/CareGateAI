import {
  ConflictException,
  ForbiddenException,
  HttpException,
  Injectable,
  OnModuleDestroy,
  OnModuleInit,
  ServiceUnavailableException,
} from "@nestjs/common";
import {
  AccessToken,
  AgentDispatchClient,
  RoomServiceClient,
  TrackSource,
} from "livekit-server-sdk";
import { randomUUID } from "node:crypto";
import { contractValidator } from "@caregate/contracts";
import { WorkflowService } from "../workflow/workflow.service.js";
import { DatabaseService } from "../database/database.service.js";
import type { WorkerPrincipal } from "../security/auth.service.js";
import type { VoiceCreate, VoiceLimits } from "./types.js";

export function voiceLimits(): VoiceLimits {
  const limits = {
    session_seconds: Number(process.env.CAREGATE_VOICE_MAX_SESSION_SECONDS ?? 600),
    max_turns: Number(process.env.CAREGATE_VOICE_MAX_TURNS ?? 100),
    processing_timeout_seconds: Number(process.env.CAREGATE_VOICE_PROCESSING_TIMEOUT_SECONDS ?? 30),
    silence_timeout_seconds: Number(process.env.CAREGATE_VOICE_SILENCE_TIMEOUT_SECONDS ?? 60),
    reconnect_grace_seconds: Number(process.env.CAREGATE_VOICE_RECONNECT_GRACE_SECONDS ?? 15),
  };
  if (!contractValidator("VoiceLimits")(limits)) throw new Error("Invalid synthetic voice limits");
  return limits;
}

@Injectable()
export class VoiceService implements OnModuleInit, OnModuleDestroy {
  private timer?: ReturnType<typeof setInterval>;
  private readonly pending = new Map<string, Promise<unknown>>();
  private admission: Promise<void> = Promise.resolve();
  private readonly attempts = new Map<string, { count: number; until: number }>();
  constructor(
    private readonly workflow: WorkflowService,
    private readonly database: DatabaseService,
  ) {}
  enabled() {
    return process.env.CAREGATE_VOICE_ENABLED === "true";
  }
  private clients() {
    if (!process.env.LIVEKIT_API_KEY || !process.env.LIVEKIT_API_SECRET)
      throw new ServiceUnavailableException("VOICE_NOT_CONFIGURED");
    const args = [
      process.env.LIVEKIT_API_URL ?? "http://127.0.0.1:7880",
      process.env.LIVEKIT_API_KEY,
      process.env.LIVEKIT_API_SECRET,
    ] as const;
    return { rooms: new RoomServiceClient(...args), dispatch: new AgentDispatchClient(...args) };
  }
  onModuleInit() {
    if (this.database.enabled && process.env.LIVEKIT_API_KEY && process.env.LIVEKIT_API_SECRET) {
      voiceLimits();
      this.timer = setInterval(() => {
        void this.expire().catch(() => {});
      }, 1000);
      this.timer.unref();
    }
  }
  onModuleDestroy() {
    clearInterval(this.timer);
  }
  private actor(surgeryId: string): WorkerPrincipal {
    return { kind: "worker", id: "00000000-0000-4000-8000-000000000005", surgeryId };
  }
  private async expire() {
    const rows = await this.database.db.voiceSession.findMany({
      where: { endedReason: null, expiresAt: { lte: new Date() } },
      take: 20,
    });
    for (const row of rows) {
      // Close transport before marking durable completion so a failed deletion is retried.
      await this.removeRoom(row.id);
      await this.workflow.finishVoice(
        this.actor(row.surgeryId),
        row.id,
        "SESSION_LIMIT",
        randomUUID(),
      );
    }
  }
  async removeRoom(id: string) {
    const { rooms } = this.clients();
    const exists = await rooms.listRooms([`caregate-${id}`]);
    if (exists.length) await rooms.deleteRoom(`caregate-${id}`);
  }
  async callerPresent(id: string) {
    const { rooms } = this.clients();
    if (!(await rooms.listRooms([`caregate-${id}`])).length) return false;
    return (await rooms.listParticipants(`caregate-${id}`)).some(
      (p) => p.identity === `caller-${id}`,
    );
  }
  async create(body: VoiceCreate, ip: string, origin?: string) {
    if (!this.enabled()) throw new ServiceUnavailableException("VOICE_NOT_CONFIGURED");
    this.clients();
    if (origin !== (process.env.PUBLIC_ORIGIN ?? "http://127.0.0.1:3000"))
      throw new ForbiddenException("ORIGIN_REJECTED");
    const now = Date.now();
    for (const [k, v] of this.attempts) if (v.until < now) this.attempts.delete(k);
    const attempt = this.attempts.get(ip) ?? { count: 0, until: now + 60000 };
    if (++attempt.count > 10 || this.attempts.size > 1000)
      throw new HttpException("VOICE_RATE_LIMIT", 429);
    this.attempts.set(ip, attempt);
    const existing = this.pending.get(body.session_id);
    if (existing) {
      await existing;
      return this.join(body.session_id, body.resume_token);
    }
    const work = this.admission.then(() => this.createRoom(body));
    this.admission = work.then(
      () => {},
      () => {},
    );
    this.pending.set(body.session_id, work);
    try {
      await work;
    } finally {
      this.pending.delete(body.session_id);
    }
    return this.join(body.session_id, body.resume_token);
  }
  private async createRoom(body: VoiceCreate) {
    const present = await this.database.db.voiceSession.findUnique({
      where: { id: body.session_id },
    });
    if (
      !present &&
      (await this.database.db.voiceSession.count({
        where: { endedReason: null, expiresAt: { gt: new Date() } },
      })) >= 3
    )
      throw new HttpException("VOICE_CAPACITY_LIMIT", 429);
    const row = await this.workflow.openVoice(body, voiceLimits());
    const { rooms, dispatch } = this.clients();
    const name = `caregate-${row.id}`;
    try {
      await rooms.createRoom({ name, maxParticipants: 2, emptyTimeout: 30, departureTimeout: 20 });
      if (!(await dispatch.listDispatch(name)).some((d) => d.agentName === "caregate-synthetic"))
        await dispatch.createDispatch(name, "caregate-synthetic", {
          metadata: JSON.stringify({ session_id: row.id, surgery_id: row.surgeryId }),
        });
    } catch {
      await this.workflow.finishVoice(
        this.actor(row.surgeryId),
        row.id,
        "STARTUP_FAILED",
        randomUUID(),
      );
      await this.removeRoom(row.id).catch(() => {});
      throw new ServiceUnavailableException("VOICE_TRANSPORT_UNAVAILABLE");
    }
  }
  async join(id: string, proof: string) {
    if (!this.enabled()) throw new ServiceUnavailableException("VOICE_NOT_CONFIGURED");
    this.clients();
    const row = await this.workflow.voiceRecord(id, proof);
    const ttl = Math.min(120, Math.floor((row.expiresAt.getTime() - Date.now()) / 1000));
    if (ttl < 1) throw new ConflictException("VOICE_SESSION_CLOSED");
    const token = new AccessToken(process.env.LIVEKIT_API_KEY, process.env.LIVEKIT_API_SECRET, {
      identity: `caller-${id}`,
      ttl,
    });
    token.addGrant({
      roomJoin: true,
      room: `caregate-${id}`,
      canPublish: true,
      canPublishSources: [TrackSource.MICROPHONE],
      canSubscribe: true,
      canPublishData: false,
      canUpdateOwnMetadata: false,
      roomAdmin: false,
      roomCreate: false,
      roomList: false,
      roomRecord: false,
    });
    return {
      contract_version: "0.5.0",
      session_id: id,
      call_id: row.callId,
      surgery_id: row.surgeryId,
      room_name: `caregate-${id}`,
      participant_identity: `caller-${id}`,
      server_url: process.env.LIVEKIT_URL ?? "ws://127.0.0.1:7880",
      room_token: await token.toJwt(),
      expires_at: row.expiresAt.toISOString(),
      token_expires_at: new Date(Date.now() + ttl * 1000).toISOString(),
      limits: row.limits,
    };
  }
  async end(id: string, proof: string, key: string) {
    const row = await this.workflow.voiceRecord(id, proof, undefined, true);
    // Delete the room even on repeated hangups, recovering a lost transport acknowledgement.
    const result = await this.workflow.finishVoice(
      this.actor(row.surgeryId),
      id,
      "CALLER_ENDED",
      key,
    );
    await this.removeRoom(id);
    return result;
  }
}
