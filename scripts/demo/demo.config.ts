import { defineConfig } from "@playwright/test";

// 撮影用の見本を入れる・返事をする（docs/specs/T-88-demo-env.md）。pnpm demo:seed・pnpm demo:reply から使う。CI の E2E には入れない。
// サーバーは起動しない（pnpm demo:api と pnpm demo:web で起動したものに向ける。E2E の .wrangler/state と混ざらないように）
export default defineConfig({
  testDir: ".",
  testMatch: /demo\.spec\.ts/,
  workers: 1,
  retries: 0,
  reporter: "list",
  timeout: 300_000,
  use: { baseURL: "http://localhost:5173", browserName: "chromium", trace: "off" },
});
