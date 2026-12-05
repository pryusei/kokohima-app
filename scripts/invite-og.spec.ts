import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { INVITE_OG_SIZE, inviteOgPageHtml, readTokens } from "./invite-og-page";

// リンクの受け口のカードの絵を作る（docs/specs/T-94-invite-share-preview.md 決めたこと2）。CI では回さない（人が回してコミットする）。
//   pnpm exec playwright test -c scripts/invite-og.config.ts
// 1200×630 の JPEG（品質 85）を apps/web/public/landing/invite-og.jpg に書く。絵を変えたら回し直す

const OUT = join(import.meta.dirname, "../apps/web/public/landing/invite-og.jpg");
const tokens = readTokens(readFileSync(join(import.meta.dirname, "../apps/web/src/index.css"), "utf8"));

test("リンクの受け口のカードの絵", async ({ browser }) => {
  const context = await browser.newContext({ viewport: INVITE_OG_SIZE, deviceScaleFactor: 1 });
  const page = await context.newPage();
  // 外のものを読まない（書体も端末のものだけ）
  await page.route("**/*", (route) => route.abort());
  await page.setContent(inviteOgPageHtml(tokens), { waitUntil: "load" });
  await page.evaluate(() => (globalThis as unknown as { document: { fonts: { ready: Promise<unknown> } } }).document.fonts.ready);
  const jpeg = await page.screenshot({ type: "jpeg", quality: 85, clip: { x: 0, y: 0, ...INVITE_OG_SIZE } });
  expect(jpeg.length).toBeGreaterThan(1000);
  writeFileSync(OUT, jpeg);
  await context.close();
});
