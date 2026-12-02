import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Browser } from "@playwright/test";
import { addAvailability, befriend, expect, newPage, sheet, test, type E2EUser } from "../../e2e/fixtures";
import { DEMO_AVAILABILITY, DEMO_INVITES, DEMO_ROLES, FRIEND_ROLES, demoRun, jstDate, type DemoRole, type DemoRun } from "./plan";

// 撮影用の見本を入れる（@seed）・レンが返事をする（@reply）。docs/specs/T-88-demo-env.md 決めたこと2〜6。
// ローカルの撮影用の環境（pnpm demo:api・pnpm demo:web）にだけ向ける。本番の環境・データには触れない。
// 画面の操作は E2E と同じ部品（e2e/fixtures.ts）で行う

/** 今の回の見本の人。画面の開発サーバーの撮影用のログイン（apps/web/demo）もこれを読む */
export const CURRENT = join(import.meta.dirname, "../../.demo/current.json");

/** 撮影用の環境が動いているか（動いていなければ、何を起動するかを出して止める。データを書かない） */
async function requireServers(baseURL: string) {
  const hint = "撮影用の環境を先に起動してください：別々の端末で `pnpm demo:api` と `pnpm demo:web`（docs/demo.md）";
  const health = await fetch(`${baseURL}/api/v1/health`).catch(() => null);
  if (!health?.ok) throw new Error(`API（:8787）か画面（:5173）に届きません。${hint}`);
  // テスト用ログインの経路が中継されているか（E2E=1 の画面と --env e2e の API のときだけ）
  const probe = await fetch(`${baseURL}/__e2e__/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" }).catch(() => null);
  if (probe?.status !== 400) throw new Error(`テスト用ログインに届きません（本番の環境・ふつうの pnpm dev には向けられません）。${hint}`);
}

async function personOf(browser: Browser, run: DemoRun, role: DemoRole): Promise<E2EUser> {
  const context = await browser.newContext({ colorScheme: "dark", viewport: { width: 390, height: 844 } });
  const { key, displayName } = run.people[role];
  const res = await context.request.post("/__e2e__/login", { data: { user: key, displayName } });
  expect(res.status(), `${displayName} のログイン`).toBe(204);
  return { context, page: await newPage(context), displayName };
}

const label = (preset: string) => ({ 昼: "昼", 夕方: "夕方", 夜: "夜" })[preset];

test("@seed 撮影用の見本を入れる", async ({ browser, baseURL }) => {
  await requireServers(baseURL ?? "http://localhost:5173");
  const now = new Date();
  const run = demoRun(now.getTime().toString(36), now);
  const people = {} as Record<DemoRole, E2EUser>;
  for (const role of DEMO_ROLES) people[role] = await personOf(browser, run, role);

  // 友達になる（主人公の招待リンクから）
  for (const role of FRIEND_ROLES) await befriend(people.me, people[role]);

  // ここ暇
  for (const a of DEMO_AVAILABILITY) await addAvailability(people[a.role].page, jstDate(now, a.day), a.preset);

  // 誘い（相手の暇の「この時間に誘う」から）と返事
  for (const inv of DEMO_INVITES) {
    const from = people[inv.from];
    const to = people[inv.to];
    await from.page.goto("/");
    const slot = from.page
      .getByRole("listitem")
      .filter({ hasText: to.displayName })
      .filter({ hasText: label(inv.preset) ?? "" })
      .first();
    await slot.getByRole("link", { name: "この時間に誘う" }).click();
    await from.page.getByRole("button", { name: "誘う", exact: true }).click();
    await expect(sheet(from.page).getByText("返事待ち")).toBeVisible();
    if (inv.accept) {
      await to.page.goto("/invites?tab=received");
      await to.page.getByRole("list", { name: "受信した誘い" }).getByRole("link").filter({ hasText: from.displayName }).first().click();
      await to.page.getByRole("button", { name: "行く" }).click();
      await expect(sheet(to.page).getByText("決まった", { exact: true })).toBeVisible();
    }
  }

  mkdirSync(dirname(CURRENT), { recursive: true });
  writeFileSync(CURRENT, `${JSON.stringify(run, null, 2)}\n`);
  for (const role of DEMO_ROLES) await people[role].context.close();
  console.log(
    [
      "",
      `撮影用の見本を入れました（${run.runId}。今日は ${jstDate(now, 0)}）。`,
      "主人公でログイン：http://localhost:5173/__demo__/login?as=me",
      "レンでログイン（シークレットのウィンドウで）：http://localhost:5173/__demo__/login?as=ren",
      "撮れる場面は docs/demo.md を見てください。",
    ].join("\n"),
  );
});

test("@reply レンが、主人公から届いた一番新しい誘いに「行く」で返事する", async ({ browser, baseURL }) => {
  await requireServers(baseURL ?? "http://localhost:5173");
  const run = JSON.parse(readFileSync(CURRENT, "utf8")) as DemoRun;
  const ren = await personOf(browser, run, "ren");
  await ren.page.goto("/invites?tab=received");
  const list = ren.page.getByRole("list", { name: "受信した誘い" });
  await list.getByRole("link").filter({ hasText: run.people.me.displayName }).first().click();
  await ren.page.getByRole("button", { name: "行く" }).click();
  await expect(sheet(ren.page).getByText("決まった", { exact: true })).toBeVisible();
  await ren.context.close();
  console.log("レンが「行く」で返事しました。主人公の画面を再読み込みすると「決まった」が出ます。");
});
