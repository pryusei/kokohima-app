import base from "../playwright.config";

// リンクの受け口のカードの絵を作るときだけ使う（docs/specs/T-94-invite-share-preview.md 決めたこと2）。CI の E2E には入れない。
// ページは setContent で作るので、API と画面は起動しない。Chromium の場所を変えるときは GACHA_OG_CHROMIUM に実行ファイルのパスを入れる（ガチャと同じ）
const executablePath = process.env.GACHA_OG_CHROMIUM;

export default {
  ...base,
  testDir: ".",
  testMatch: /invite-og\.spec\.ts/,
  webServer: undefined,
  projects: [{ name: "og", use: { browserName: "chromium" as const, ...(executablePath ? { launchOptions: { executablePath } } : {}) } }],
};
