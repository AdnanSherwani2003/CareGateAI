import { Controller, Get, Module } from "@nestjs/common";
import { CONTRACT_VERSION } from "@caregate/contracts";
import { BackendModule } from "./backend.module.js";
import { DatabaseService } from "./database/database.service.js";
import { readFileSync } from "node:fs";

export function requireMockMode(mode = process.env.CAREGATE_MODE ?? "mock"): void {
  if (mode !== "mock") throw new Error("CareGate supports CAREGATE_MODE=mock only");
}

@Controller()
class FoundationController {
  constructor(private readonly database: DatabaseService) {}
  @Get("api/openapi.json")
  openapi() {
    return JSON.parse(
      readFileSync(new URL("../../../docs/openapi.json", import.meta.url), "utf8"),
    ) as unknown;
  }
  @Get("health/live")
  live() {
    return { status: "ok", service: "caregate-api" };
  }

  @Get("health/ready")
  async ready() {
    await this.database.check();
    return {
      status: "ok",
      mode: "mock",
      scope: this.database.enabled ? "backend" : "foundation",
      database: this.database.enabled ? "connected" : "not-configured",
    };
  }

  @Get("api/foundation")
  async foundation() {
    await this.database.check();
    return {
      contract_version: CONTRACT_VERSION,
      backend_contract_version: "0.2.0",
      dialogue_contract_version: "0.4.0",
      retrieval_version: "bm25-0.4.0",
      phase: 6,
      mode: "mock",
      synthetic_only: true,
      capabilities: {
        live_voice: process.env.CAREGATE_VOICE_ENABLED === "true",
        persistence: this.database.enabled,
        real_sms: false,
        booking: false,
        text_dialogue: true,
        clinical_safety_validated: false,
        local_policy_retrieval: true,
        staff_console: true,
        simulated_recovery: true,
      },
    };
  }
}

@Module({ imports: [BackendModule], controllers: [FoundationController] })
export class AppModule {}
