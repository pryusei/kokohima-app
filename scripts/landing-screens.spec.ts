import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  addAvailability,
  befriend,
  expect,
  loginAs,
  newPage,
  test,
  type E2EUser,
} from "../e2e/fixtures";

// 紹介のページの「実際の画面」の画像を撮る（docs/specs/T-78-landing-real-screens.md「3.」）。CI では回さない。
// 撮り直し：pnpm exec playwright test -c scripts/landing-screens.config.ts（E2E と同じく API と画面を起動する）
// 見本の利用者だけを使い、本番の利用者のデータは使わない

const OUT = join(import.meta.dirname, "../apps/web/public/landing");
// 下のタブの帯が切り出す範囲に入らないよう、縦を長めにする
const VIEW = { width: 390, height: 1000 };

function inDays(n: number) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Tokyo" }).format(
    new Date(Date.now() + n * 24 * 60 * 60 * 1000),
  );
}

test("紹介のページの「みんな」と「ここ暇」の画像", async ({ browser }) => {
  test.setTimeout(180_000);
  const user = async (key: string, displayName: string): Promise<E2EUser> => {
    const context = await browser.newContext({
      viewport: VIEW,
      deviceScaleFactor: 2,
      colorScheme: "dark",
    });
    await loginAs(context, key, displayName);
    return { context, page: await newPage(context), displayName };
  };
  const me = await user("yu", "ゆう");
  const friends = [
    await user("aya", "あや"),
    await user("kenta", "けんた"),
    await user("mio", "みお"),
  ];
  for (const f of friends) await befriend(me, f);

  await addAvailability(friends[0]!.page, inDays(2), "夜");
  await addAvailability(friends[1]!.page, inDays(3), "昼");
  await addAvailability(friends[2]!.page, inDays(2), "夕方");
  await addAvailability(friends[0]!.page, inDays(5), "夜");
  // 「みんな」は自分のここ暇と重なる暇を先に出すので、重なりを一番早い時間（みおの夕方）にし、時間の順に並べる
  await addAvailability(me.page, inDays(2), "夕方");
  await addAvailability(me.page, inDays(4), "昼");

  mkdirSync(OUT, { recursive: true });
  const shoot = async (
    path: string,
    name: string,
    ready: string,
    height: number,
  ) => {
    await me.page.goto(path);
    await me.page.waitForLoadState("networkidle");
    await expect(me.page.getByText(ready).first()).toBeVisible();
    const png = await me.page.screenshot({
      clip: { x: 0, y: 0, width: 390, height },
    });
    // WebP への変換は、空のページの canvas で行う（依存を足さない。画面の CSP にも触れない）
    const blank = await me.context.newPage();
    // scripts の tsconfig には DOM の型がないので、globalThis から読む（e2e と同じ）
    type Img = {
      src: string;
      width: number;
      height: number;
      decode(): Promise<void>;
    };
    type Canvas = {
      width: number;
      height: number;
      getContext(
        t: "2d",
      ): { drawImage(i: Img, x: number, y: number): void } | null;
      toDataURL(t: string, q: number): string;
    };
    type PageGlobal = {
      Image: new () => Img;
      document: { createElement(t: "canvas"): Canvas };
    };
    const dataUrl = await blank.evaluate(async (b64) => {
      const g = globalThis as unknown as PageGlobal;
      const img = new g.Image();
      img.src = `data:image/png;base64,${b64}`;
      await img.decode();
      const canvas = g.document.createElement("canvas");
      canvas.width = img.width;
      canvas.height = img.height;
      canvas.getContext("2d")?.drawImage(img, 0, 0);
      return canvas.toDataURL("image/webp", 0.78);
    }, png.toString("base64"));
    await blank.close();
    expect(dataUrl.startsWith("data:image/webp;base64,")).toBe(true);
    writeFileSync(
      join(OUT, name),
      Buffer.from(dataUrl.split(",")[1] ?? "", "base64"),
    );
  };
  await shoot("/", "minna.webp", "あや", 756);
  // ここ暇は週の帯と「くり返し」まで（下の行きたいの欄は、ほかのタスクで変わりやすいので写さない）
  await shoot("/availability", "week.webp", "行きたい", 490);
});
