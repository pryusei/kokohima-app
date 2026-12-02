import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { gachaItemsSchema } from "../packages/shared/src/schemas/gacha";
import { OG_SIZE, ogPageHtml, readTokens } from "./gacha-og-page";

// 暇つぶしガチャの OGP の画像を作る（docs/specs/T-84-gacha.md「振る舞い 4.」）。CI では回さない（人が回してコミットする）。
//   pnpm exec playwright test -c scripts/gacha-og.config.ts
// 1200×630 の JPEG（品質 85）を apps/web/public/gacha/og/<id>.jpg と default.jpg に書く。中身を差し替えたら回し直す

const OUT = join(import.meta.dirname, "../apps/web/public/gacha/og");
// items.json は JSON の import（属性なし）を Playwright が読めないので、ファイルとして読んでスキーマで確かめる
const items = gachaItemsSchema.parse(JSON.parse(readFileSync(join(import.meta.dirname, "../packages/shared/src/gacha/items.json"), "utf8")));
const tokens = readTokens(readFileSync(join(import.meta.dirname, "../apps/web/src/index.css"), "utf8"));

test("暇つぶしガチャの OGP の画像", async ({ browser }) => {
  test.setTimeout(300_000);
  mkdirSync(OUT, { recursive: true });
  const context = await browser.newContext({ viewport: OG_SIZE, deviceScaleFactor: 1 });
  const page = await context.newPage();
  // 外のものを読まない（書体も端末のものだけ）
  await page.route("**/*", (route) => route.abort());
  for (const item of ["default" as const, ...items]) {
    await page.setContent(ogPageHtml(item, tokens), { waitUntil: "load" });
    await page.evaluate(() => (globalThis as unknown as { document: { fonts: { ready: Promise<unknown> } } }).document.fonts.ready);
    const jpeg = await page.screenshot({ type: "jpeg", quality: 85, clip: { x: 0, y: 0, ...OG_SIZE } });
    expect(jpeg.length).toBeGreaterThan(1000);
    writeFileSync(join(OUT, `${item === "default" ? "default" : item.id}.jpg`), jpeg);
  }
  await context.close();
});
