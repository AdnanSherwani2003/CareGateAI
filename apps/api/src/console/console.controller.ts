import { Body, Controller, Get, Post, Query, Req, UseGuards } from "@nestjs/common";
import { AuthGuard } from "../security/auth.guard.js";
import { staff, worker, type AuthRequest } from "../security/auth.service.js";
import { ConsoleService } from "./console.service.js";
import { WorkflowService } from "../workflow/workflow.service.js";
import { ContractPipe } from "../validation.js";

@Controller("api/console")
@UseGuards(AuthGuard)
export class ConsoleController {
  constructor(
    private readonly console: ConsoleService,
    private readonly workflow: WorkflowService,
  ) {}
  @Get("overview") overview(@Req() req: AuthRequest, @Query() q: Record<string, unknown>) {
    return this.console.overview(staff(req.actor), q);
  }
  @Get("policies") policies(@Req() req: AuthRequest, @Query() q: Record<string, unknown>) {
    return this.console.policies(staff(req.actor), q);
  }
  @Get("recovery") recovery(@Req() req: AuthRequest, @Query() q: Record<string, unknown>) {
    return this.console.list(staff(req.actor), "recovery", q);
  }
  @Get("evaluations") evaluations(@Req() req: AuthRequest, @Query() q: Record<string, unknown>) {
    return this.console.list(staff(req.actor), "evaluations", q);
  }
  @Post("evaluations") record(
    @Req() req: AuthRequest,
    @Body(new ContractPipe("EvaluationRecord"))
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
    return this.workflow.recordEvaluation(worker(req.actor), body);
  }
}
