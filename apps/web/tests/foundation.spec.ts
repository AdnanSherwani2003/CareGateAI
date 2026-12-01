import { expect, test } from "@playwright/test";

test("discloses scope and checks the actual API", async ({ page }, testInfo) => {
  await page.goto("/");
  await expect(page.getByRole("note")).toContainText("Synthetic data only");
  await page.getByRole("button", { name: "Check services" }).click();
  await expect(page.getByRole("status").filter({ hasText: "API ready" })).toHaveText(
    "API ready · Mock mode · Contract v0.1.0",
  );
  await expect(page.getByRole("button", { name: /call|book|send/i })).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath("foundation.png"), fullPage: true });
});

test("API outage has a visible retryable error", async ({ page }) => {
  await page.route("**/api/foundation", (route) => route.fulfill({ status: 503, body: "{}" }));
  await page.goto("/");
  await page.getByRole("button", { name: "Check services" }).click();
  await expect(page.getByRole("status").filter({ hasText: "API unavailable" })).toContainText(
    "API unavailable",
  );
  await expect(page.getByRole("button", { name: "Check services" })).toBeEnabled();
});

test("a successful HTTP response with incompatible metadata is not readiness", async ({ page }) => {
  await page.route("**/api/foundation", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ mode: "cloud", contract_version: "9.0.0" }),
    }),
  );
  await page.goto("/");
  await page.getByRole("button", { name: "Check services" }).click();
  await expect(page.getByRole("status").filter({ hasText: "API unavailable" })).toContainText(
    "API unavailable",
  );
});
