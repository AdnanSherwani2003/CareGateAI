import { Body, Controller, Get, Param, Post, Req, UseGuards } from "@nestjs/common";
import type { Request } from "express";
import { VoiceService } from "./voice.service.js";
import { WorkflowService } from "../workflow/workflow.service.js";
import { ContractPipe } from "../validation.js";
import { AuthGuard } from "../security/auth.guard.js";
import { worker, type AuthRequest } from "../security/auth.service.js";
import type { VoiceCreate, VoiceProof, VoiceObservation } from "./types.js";

@Controller("api/voice")
export class VoiceController {
  constructor(private readonly voice: VoiceService) {}
  @Get("status") status() {
    return {
      enabled: this.voice.enabled(),
      synthetic_only: true,
      provider: "deepgram",
      worker_ready: null,
    };
  }
  @Post("sessions") create(
    @Req() req: Request,
    @Body(new ContractPipe("VoiceSessionCreate")) body: VoiceCreate,
  ) {
    return this.voice.create(body, req.ip ?? "local", req.get("origin"));
  }
  @Post("sessions/:id/token") refresh(
    @Param("id") id: string,
    @Body(new ContractPipe("VoiceSessionProof")) body: VoiceProof,
  ) {
    return this.voice.join(id, body.resume_token);
  }
  @Post("sessions/:id/end") end(
    @Param("id") id: string,
    @Body(new ContractPipe("VoiceSessionEnd")) body: VoiceProof & { event_id: string },
  ) {
    return this.voice.end(id, body.resume_token, body.event_id);
  }
}

@Controller("api/voice/worker")
@UseGuards(AuthGuard)
export class VoiceWorkerController {
  constructor(
    private readonly workflow: WorkflowService,
    private readonly voice: VoiceService,
  ) {}
  @Post(":id/claim") claim(
    @Req() req: AuthRequest,
    @Param("id") id: string,
    @Body(new ContractPipe("VoiceWorkerClaim")) body: { job_id: string },
  ) {
    return this.workflow.claimVoice(worker(req.actor), id, body.job_id);
  }
  @Post(":id/observations") observe(
    @Req() req: AuthRequest,
    @Param("id") id: string,
    @Body(new ContractPipe("VoiceObservation")) body: VoiceObservation,
  ) {
    return this.workflow.observeVoice(worker(req.actor), id, body);
  }
  @Post(":id/end") async end(
    @Req() req: AuthRequest,
    @Param("id") id: string,
    @Body(new ContractPipe("VoiceWorkerEnd")) body: { reason: string; event_id: string },
  ) {
    const actor = worker(req.actor);
    await this.workflow.voiceRecord(id, undefined, actor, true);
    const result = await this.workflow.finishVoice(actor, id, body.reason, body.event_id);
    await this.voice.removeRoom(id);
    return result;
  }
}
