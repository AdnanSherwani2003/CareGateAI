import { Body, Controller, Param, Post, RawBodyRequest, Req, UseGuards } from "@nestjs/common";
import type { Request } from "express";
import { RecoveryService } from "./recovery.service.js";
import { WorkflowService } from "../workflow/workflow.service.js";
import { AuthGuard } from "../security/auth.guard.js";
import { staff, type AuthRequest } from "../security/auth.service.js";
import { ContractPipe } from "../validation.js";

@Controller("api/webhooks/livekit")
export class WebhookController {
  constructor(private readonly recovery: RecoveryService) {}
  @Post() receive(@Req() request: RawBodyRequest<Request>) {
    return this.recovery.webhook(request.rawBody, request.get("authorization"));
  }
}

@Controller("api/sms")
@UseGuards(AuthGuard)
export class RecoveryController {
  constructor(private readonly workflow: WorkflowService) {}
  @Post(":id/reply") reply(
    @Req() request: AuthRequest,
    @Param("id") id: string,
    @Body(new ContractPipe("RecoveryReply"))
    body: {
      event_id: string;
      expected_revision: number;
      generation_id: string;
      reply: "YES" | "STOP" | "UNKNOWN";
    },
  ) {
    return this.workflow.recoveryReply(staff(request.actor), id, body);
  }
}
