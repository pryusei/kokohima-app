import base from "../playwright.config";

// 紹介のページの画像を撮るときだけ使う（docs/specs/T-78-landing-real-screens.md「3.」）。CI の E2E には入れない
export default {
  ...base,
  testDir: ".",
  testMatch: /landing-screens\.spec\.ts/,
  projects: [{ name: "screens", use: { browserName: "chromium" as const } }],
};
