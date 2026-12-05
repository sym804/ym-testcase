import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./e2e",
  // capture-*.spec.ts 는 매뉴얼 그림을 덮어쓴다. 격리 환경(playwright.e2e-local.config.ts)에서만 돌린다
  testIgnore: ["**/capture-*.spec.ts"],
  timeout: 30000,
  retries: 1,
  workers: 1,
  use: {
    baseURL: "http://localhost:5173",
    headless: true,
    screenshot: "only-on-failure",
  },
  projects: [
    { name: "chromium", use: { browserName: "chromium" } },
  ],
  webServer: [
    {
      command: "cd ../backend && python -m uvicorn main:app --port 8008",
      port: 8008,
      timeout: 15000,
      reuseExistingServer: true,
    },
    {
      command: "npm run dev",
      port: 5173,
      timeout: 15000,
      reuseExistingServer: true,
    },
  ],
});
