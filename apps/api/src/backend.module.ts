import { Module } from "@nestjs/common";
import { DatabaseService } from "./database/database.service.js";
import { AuthController } from "./security/auth.controller.js";
import { AuthService } from "./security/auth.service.js";
import { AuthGuard } from "./security/auth.guard.js";
import {
  CallsController,
  IntakeController,
  SafetyController,
  PatientsController,
} from "./workflow/workflow.controller.js";
import { WorkflowService } from "./workflow/workflow.service.js";
import { VoiceService } from "./voice/voice.service.js";
import { VoiceController, VoiceWorkerController } from "./voice/voice.controller.js";
import { ConsoleService } from "./console/console.service.js";
import { ConsoleController } from "./console/console.controller.js";
import { RecoveryService } from "./recovery/recovery.service.js";
import { RecoveryController, WebhookController } from "./recovery/recovery.controller.js";

@Module({
  providers: [
    DatabaseService,
    AuthService,
    AuthGuard,
    WorkflowService,
    VoiceService,
    ConsoleService,
    RecoveryService,
  ],
  controllers: [
    AuthController,
    CallsController,
    IntakeController,
    SafetyController,
    PatientsController,
    VoiceController,
    VoiceWorkerController,
    ConsoleController,
    RecoveryController,
    WebhookController,
  ],
  exports: [DatabaseService],
})
export class BackendModule {}
