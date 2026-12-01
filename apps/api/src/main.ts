import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import { AppModule, requireMockMode } from "./app.module.js";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { configureApplication, configureBodyParsing } from "./configure.js";

async function bootstrap(): Promise<void> {
  requireMockMode();
  const port = Number(process.env.API_PORT ?? "3001");
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Invalid API_PORT");
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { rawBody: true });
  configureBodyParsing(app);
  configureApplication(app);
  app.enableShutdownHooks();
  // Loopback by default. Containers opt in to their private network interface.
  await app.listen(port, process.env.API_HOST ?? "127.0.0.1");
}

void bootstrap().catch(() => {
  console.error("CareGate API startup failed; check mode and port configuration.");
  process.exitCode = 1;
});
