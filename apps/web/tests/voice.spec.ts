import { expect, test } from "@playwright/test";

test("voice proxy forwards the configured public origin and rejects foreign origins/worker paths", async ({
  request,
}) => {
  const invalid = {
    contract_version: "0.5.0",
    session_id: "00000000-0000-4000-8000-000000000005",
    surgery_id: "clinic_001",
    resume_token: "P".repeat(43),
    synthetic_only: false,
  };
  const allowed = await request.post("/api/voice/sessions", {
    headers: { Origin: "http://127.0.0.1:3000" },
    data: invalid,
  });
  expect(allowed.status()).toBe(400); // Contract validation reached the API, before any room/provider call.
  const denied = await request.post("/api/voice/sessions", {
    headers: { Origin: "https://foreign.test" },
    data: invalid,
  });
  expect(denied.status()).toBe(403);
  const worker = await request.post(
    "/api/voice/worker/00000000-0000-4000-8000-000000000005/claim",
    { data: {} },
  );
  expect(worker.status()).toBe(404);
});

test("voice requires synthetic consent and keeps practice selection explicit", async ({ page }) => {
  await page.route("**/api/voice/status", (route) =>
    route.fulfill({ contentType: "application/json", body: JSON.stringify({ enabled: true }) }),
  );
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Start voice demo" })).toBeDisabled();
  await expect(page.getByLabel("Fictional practice", { exact: true })).toHaveValue("clinic_001");
  await page.getByRole("checkbox").check();
  await expect(page.getByRole("button", { name: "Start voice demo" })).toBeEnabled();
});

test("microphone denial is visible and retryable without creating a session", async ({ page }) => {
  await page.route("**/api/voice/status", (route) =>
    route.fulfill({ contentType: "application/json", body: JSON.stringify({ enabled: true }) }),
  );
  await page.addInitScript(() => {
    Object.defineProperty(navigator.mediaDevices, "getUserMedia", {
      value: async () => {
        throw new DOMException("Denied", "NotAllowedError");
      },
    });
  });
  let creates = 0;
  await page.route("**/api/voice/sessions", (route) => {
    creates++;
    return route.fulfill({ status: 503, body: "{}" });
  });
  await page.goto("/");
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Start voice demo" }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "Microphone access denied" }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Start voice demo" })).toBeEnabled();
  expect(creates).toBe(0);
});

test("disabled speech cannot start a microphone or paid provider", async ({ page }) => {
  await page.route("**/api/voice/status", (route) =>
    route.fulfill({ contentType: "application/json", body: JSON.stringify({ enabled: false }) }),
  );
  await page.goto("/");
  await page.getByRole("checkbox").check();
  await expect(page.getByRole("button", { name: "Start voice demo" })).toBeDisabled();
  await expect(page.getByRole("status").filter({ hasText: "Voice is disabled" })).toBeVisible();
});
