import base from "../playwright.config";

// 暇つぶしガチャの OGP の画像を作るときだけ使う（docs/specs/T-84-gacha.md「振る舞い 4.」）。CI の E2E には入れない。
// ページは setContent で作るので、API と画面は起動しない。Chromium の場所を変えるときは GACHA_OG_CHROMIUM に実行ファイルのパスを入れる
const executablePath = process.env.GACHA_OG_CHROMIUM;

export default {
  ...base,
  testDir: ".",
  testMatch: /gacha-og\.spec\.ts/,
  webServer: undefined,
  projects: [{ name: "og", use: { browserName: "chromium" as const, ...(executablePath ? { launchOptions: { executablePath } } : {}) } }],
};
