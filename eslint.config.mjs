import nextPlugin from "@next/eslint-plugin-next";
import tseslint from "typescript-eslint";

export default [
  {
    ignores: [
      "**/dist/**",
      "**/generated/**",
      "**/.next/**",
      "**/node_modules/**",
      ".cache/**",
      "tmp/**",
      "**/.venv/**",
      "**/next-env.d.ts",
      "playwright-report/**",
      "test-results/**",
    ],
  },
  ...tseslint.configs.recommended.map((config) => ({
    ...config,
    files: ["apps/**/*.{ts,tsx}", "packages/**/*.ts", "playwright.config.ts"],
  })),
  {
    files: ["apps/web/**/*.{ts,tsx}"],
    plugins: { "@next/next": nextPlugin },
    rules: {
      ...nextPlugin.configs.recommended.rules,
      ...nextPlugin.configs["core-web-vitals"].rules,
    },
    settings: { next: { rootDir: "apps/web" } },
  },
  { files: ["apps/api/**/*.ts"], rules: { "@typescript-eslint/consistent-type-imports": "off" } },
];
