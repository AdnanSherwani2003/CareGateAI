import {
  Body,
  Controller,
  Get,
  Headers,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from "@nestjs/common";
import { ContractPipe } from "../validation.js";
import { AuthGuard } from "../security/auth.guard.js";
import { staff, worker, type AuthRequest } from "../security/auth.service.js";
import { WorkflowService } from "./workflow.service.js";
import type {
  CallEvent,
  Checkpoint,
  CreateCall,
  RevisionCommand,
  DialogueCommit,
} from "./types.js";
import type { PatientLookup } from "./patients.logic.js";

@Controller("api/calls")
@UseGuards(AuthGuard)
export class CallsController {
  constructor(private readonly workflow: WorkflowService) {}
  @Post(":id/patient-lookup")
  patientLookup(
    @Req() req: AuthRequest,
    @Param("id") id: string,
    @Headers("idempotency-key") key: string,
    @Body(new ContractPipe("PatientLookup")) body: PatientLookup,
  ) {
    return this.workflow.patientLookup(worker(req.actor), id, key, body);
  }
  @Post(":id/dialogue")
  dialogue(
    @Req() req: AuthRequest,
    @Param("id") id: string,
    @Headers("idempotency-key") key: string,
    @Body(new ContractPipe("DialogueCommit")) body: DialogueCommit,
  ) {
    return this.workflow.dialogue(worker(req.actor), id, key, body);
  }
  @Post()
  create(
    @Req() req: AuthRequest,
    @Headers("idempotency-key") key: string,
    @Body(new ContractPipe("CallCreate")) body: CreateCall,
  ) {
    return this.workflow.create(worker(req.actor), key, body);
  }
  @Get()
  list(@Req() req: AuthRequest, @Query() query: Record<string, unknown>) {
    return this.workflow.list(staff(req.actor), "calls", query);
  }
  @Get(":id")
  detail(@Req() req: AuthRequest, @Param("id") id: string) {
    return this.workflow.detail(req.actor!, id);
  }
  @Get(":id/events")
  events(
    @Req() req: AuthRequest,
    @Param("id") id: string,
    @Query() query: Record<string, unknown>,
  ) {
    return this.workflow.events(req.actor!, id, query);
  }
  @Put(":id/checkpoint")
  checkpoint(
    @Req() req: AuthRequest,
    @Param("id") id: string,
    @Headers("idempotency-key") key: string,
    @Body(new ContractPipe("CheckpointRequest")) body: Checkpoint,
  ) {
    return this.workflow.checkpoint(worker(req.actor), id, key, body);
  }
  @Post(":id/claim")
  claim(
    @Req() req: AuthRequest,
    @Param("id") id: string,
    @Headers("idempotency-key") key: string,
    @Body(new ContractPipe("ClaimRequest"))
    body: { expected_revision: number; new_generation_id: string },
  ) {
    return this.workflow.claim(worker(req.actor), id, key, body);
  }
  @Post(":id/events")
  event(
    @Req() req: AuthRequest,
    @Param("id") id: string,
    @Headers("idempotency-key") key: string,
    @Body(new ContractPipe("CallEventRequest")) body: CallEvent,
  ) {
    return this.workflow.event(worker(req.actor), id, key, body);
  }
}

@Controller("api/intake-requests")
@UseGuards(AuthGuard)
export class IntakeController {
  constructor(private readonly workflow: WorkflowService) {}
  @Get()
  list(@Req() req: AuthRequest, @Query() query: Record<string, unknown>) {
    return this.workflow.list(staff(req.actor), "requests", query);
  }
  @Post(":id/confirm")
  confirm(
    @Req() req: AuthRequest,
    @Param("id") id: string,
    @Headers("idempotency-key") key: string,
    @Body(new ContractPipe("ConfirmRequest")) body: RevisionCommand,
  ) {
    return this.workflow.confirm(worker(req.actor), id, key, body);
  }
  @Post()
  submit(
    @Req() req: AuthRequest,
    @Headers("idempotency-key") key: string,
    @Body(new ContractPipe("SubmitRequest")) body: RevisionCommand & { request_id: string },
  ) {
    return this.workflow.submit(worker(req.actor), body.request_id, key, body);
  }
  @Patch(":id")
  review(
    @Req() req: AuthRequest,
    @Param("id") id: string,
    @Headers("idempotency-key") key: string,
    @Body(new ContractPipe("ReviewRequest")) body: RevisionCommand,
  ) {
    return this.workflow.review(staff(req.actor), id, key, body);
  }
}

@Controller("api/patients")
@UseGuards(AuthGuard)
export class PatientsController {
  constructor(private readonly workflow: WorkflowService) {}
  @Get()
  list(@Req() req: AuthRequest, @Query() query: Record<string, unknown>) {
    return this.workflow.patientList(staff(req.actor), query);
  }
}

@Controller("api/safety-events")
@UseGuards(AuthGuard)
export class SafetyController {
  constructor(private readonly workflow: WorkflowService) {}
  @Get()
  list(@Req() req: AuthRequest, @Query() query: Record<string, unknown>) {
    return this.workflow.list(staff(req.actor), "safety", query);
  }
}
