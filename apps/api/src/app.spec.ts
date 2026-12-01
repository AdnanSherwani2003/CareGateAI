import "reflect-metadata";
import type { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { AppModule, requireMockMode } from "./app.module.js";

describe("foundation HTTP application", () => {
  let app: INestApplication;
  let base: string;
  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = module.createNestApplication();
    await app.listen(0, "127.0.0.1");
    base = await app.getUrl();
  });
  afterAll(async () => {
    await app.close();
  });

  test("readiness states exactly what was checked", async () => {
    const response = await fetch(`${base}/health/ready`);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      scope: "foundation",
      database: "not-configured",
    });
  });
  test("does not claim unimplemented capabilities", async () => {
    const response = await fetch(`${base}/api/foundation`);
    expect(await response.json()).toMatchObject({
      synthetic_only: true,
      capabilities: { live_voice: false, persistence: false, booking: false },
    });
  });
  test("business writes require authentication", async () => {
    const response = await fetch(`${base}/api/intake-requests`, { method: "POST" });
    expect(response.status).toBe(401);
  });
  test("cloud mode cannot silently consume credentials", () => {
    expect(() => requireMockMode("cloud")).toThrow("mock only");
  });
});
