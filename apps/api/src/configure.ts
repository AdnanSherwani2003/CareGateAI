import type { INestApplication } from "@nestjs/common";
import { SafeErrorsFilter } from "./errors.filter.js";
import type { NestExpressApplication } from "@nestjs/platform-express";
import express from "express";

export function configureBodyParsing(app: NestExpressApplication) {
  // Bounded dialogue history plus verified registry data can exceed the default 16 KB.
  app.use(/^\/api\/calls\/[^/]+\/dialogue$/, express.json({ limit: "64kb" }));
  app.useBodyParser("json", {
    limit: "16kb",
    type: ["application/json", "application/webhook+json"],
  });
}

export function configureApplication(app: INestApplication) {
  app.useGlobalFilters(new SafeErrorsFilter());
  app.use(
    (_req: unknown, res: { setHeader(name: string, value: string): void }, next: () => void) => {
      res.setHeader("Cache-Control", "no-store");
      res.setHeader("X-Content-Type-Options", "nosniff");
      next();
    },
  );
}
