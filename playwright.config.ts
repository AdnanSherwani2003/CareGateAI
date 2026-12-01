import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./apps/web/tests",
  use: { baseURL: "http://127.0.0.1:3000", trace: "retain-on-failure" },
  webServer: [
    {
      command: "pnpm dev:api",
      url: "http://127.0.0.1:3001/health/live",
      reuseExistingServer: !process.env.CI,
    },
    {
      command: "pnpm dev:web",
      url: "http://127.0.0.1:3000",
      reuseExistingServer: !process.env.CI,
      timeout: 120000,
    },
  ],
});
