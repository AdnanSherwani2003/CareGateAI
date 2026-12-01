import {
  Injectable,
  OnModuleDestroy,
  OnModuleInit,
  ServiceUnavailableException,
} from "@nestjs/common";
import { createClient } from "./client.js";
import type { PrismaClient } from "../generated/prisma/client.js";

@Injectable()
export class DatabaseService implements OnModuleInit, OnModuleDestroy {
  readonly enabled = Boolean(process.env.DATABASE_URL);
  private client?: PrismaClient;

  async onModuleInit() {
    if (process.env.DATABASE_URL) {
      if (new URL(process.env.DATABASE_URL).username !== "caregate_app")
        throw new Error("The API requires the restricted caregate_app account");
      this.client = createClient(process.env.DATABASE_URL);
      await this.client.$connect();
    }
  }
  get db(): PrismaClient {
    if (!this.client) throw new ServiceUnavailableException("DATABASE_NOT_CONFIGURED");
    return this.client;
  }
  async check() {
    if (this.enabled) await this.db.$queryRaw`SELECT 1`;
  }
  async onModuleDestroy() {
    await this.client?.$disconnect();
  }
}
