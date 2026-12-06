import type { Page } from "@playwright/test";
import { befriend, expect, newUser, sheet, test, type E2EUser, fillDate, openExtras, receivedCard } from "./fixtures";

// T-05 募集（docs/specs/T-05-broadcast.md「E2Eテスト」）
// 夜の時間が過去にならないよう、日付は明日（Asia/Tokyo）を使う

function tomorrow() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Tokyo" }).format(new Date(Date.now() + 24 * 60 * 60 * 1000));
}

/** 明日の「12/6（日）」（締め切りの日付の書き方。docs/specs/T-108-broadcast-deadline.md） */
function tomorrowLabel() {
  const [, m, d] = tomorrow().split("-").map(Number);
  const weekday = new Intl.DateTimeFormat("ja-JP", { timeZone: "Asia/Tokyo", weekday: "short" }).format(new Date(Date.now() + 24 * 60 * 60 * 1000));
  return `${m}/${d}（${weekday}）`;
}

/** A が友達全員（初期値）に募集する。作った募集の詳細を開いたまま、その ID を返す */
async function createBroadcast(owner: E2EUser, opts: { expiresIn?: string; area?: string } = {}) {
  await owner.page.goto("/broadcasts/new");
  // 宛先は「全員（n人）」の1行に畳まれている（docs/specs/T-115-wording.md「4.」）
  await expect(owner.page.getByText(/^全員（\d+人）$/)).toBeVisible();
  await fillDate(owner.page, tomorrow());
  await owner.page.getByLabel("開始", { exact: true }).fill("10:00");
  await owner.page.getByLabel("終了", { exact: true }).fill("12:00");
  if (opts.area) {
    await openExtras(owner.page);
    await owner.page.getByLabel("エリア（任意）").fill(opts.area);
  }
  if (opts.expiresIn) await owner.page.getByLabel("返事の期限").selectOption(opts.expiresIn);
  await owner.page.getByRole("button", { name: "募集する" }).click();
  await expect(owner.page).toHaveURL(/\/broadcasts\/[0-9a-f-]+$/);
  return owner.page.url().split("/").at(-1) ?? "";
}

async function openReceived(page: Page, owner: E2EUser) {
  // 受け取った募集は「届いた」にある（docs/specs/T-66-invites-and-form.md「1.」）
  await page.goto("/invites");
  await receivedCard(page, `${owner.displayName}さんの募集`).click();
  await expect(sheet(page).getByText(`募集した人：${owner.displayName}`)).toBeVisible();
}

/** E2E 環境だけの経路で、募集者の募集の期限を過ぎた状態にする（決定事項5） */
async function expireBroadcast(owner: E2EUser, id: string) {
  const refreshed = await owner.context.request.post("/api/v1/auth/refresh", { headers: { Origin: "http://localhost:5173" } });
  expect(refreshed.status()).toBe(200);
  const { accessToken } = (await refreshed.json()) as { accessToken: string };
  const res = await owner.context.request.post(`/__e2e__/broadcasts/${id}/expire`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  expect(res.status()).toBe(204);
}

async function meetupsOf(page: Page) {
  await page.goto("/invites?tab=meetups");
}

test("AがB・C・Dに募集 → BとCが応じる → Aには人数だけ → 決める → A・B・Cに予定、Dは募集中のまま", { tag: "@iphone" }, async ({ browser }) => {
  // 4人分の利用者を作って友達にし、画面を20回近く開き直す長い流れ。WebKit（iphone のプロジェクト）では
  // 30秒の既定の制限に届くので、このテストだけ制限時間を3倍にする（待ち方の問題ではなく流れの長さのため）
  test.slow();
  const a = await newUser(browser, "A");
  const [b, c, d] = [await newUser(browser, "B"), await newUser(browser, "C"), await newUser(browser, "D")];
  for (const f of [b, c, d]) await befriend(a, f);
  const id = await createBroadcast(a);
  // 締め切り（T-108）：返事の期限の初期値は開始まで。募集した人にも宛先の人にも出す
  await expect(sheet(a.page).getByText(`決めるなら ${tomorrowLabel()} 10:00 まで`)).toBeVisible();

  for (const f of [b, c]) {
    await openReceived(f.page, a);
    await expect(sheet(f.page).getByText(`募集は ${tomorrowLabel()} 10:00 まで`)).toBeVisible();
    await f.page.getByRole("button", { name: "応じる" }).click();
    await expect(sheet(f.page).getByText("応じました")).toBeVisible();
  }

  await a.page.goto(`/broadcasts/${id}`);
  await expect(sheet(a.page).getByText("2人が応じています")).toBeVisible();
  await expect(a.page.getByText(b.displayName)).toHaveCount(0);
  await expect(a.page.getByText(c.displayName)).toHaveCount(0);
  await a.page.getByRole("button", { name: "決める" }).click();
  // 成立の演出（T-43）：自分と2人の丸が重なる
  const moment = sheet(a.page).getByRole("region", { name: "決まった！" });
  await expect(moment).toBeVisible();
  await expect(moment.getByTestId("meet-dot")).toHaveCount(3);
  await a.page.getByRole("link", { name: "決まった予定を見る" }).click();
  // 募集のシートにも同じ名前が出るので、決まった予定のシートに替わってから名前を確かめる
  await expect(sheet(a.page).getByRole("heading", { name: "決まった予定" })).toBeVisible();
  await expect(sheet(a.page).getByText(b.displayName)).toBeVisible();
  await expect(sheet(a.page).getByText(c.displayName)).toBeVisible();

  await openReceived(b.page, a);
  await expect(sheet(b.page).getByText("決まった", { exact: true })).toBeVisible();
  await b.page.getByRole("link", { name: "決まった予定を見る" }).click();
  await expect(sheet(b.page).getByRole("heading", { name: "決まった予定" })).toBeVisible();
  await expect(sheet(b.page).getByText(a.displayName)).toBeVisible();
  await expect(sheet(b.page).getByText(c.displayName)).toBeVisible();

  await openReceived(c.page, a);
  await c.page.getByRole("link", { name: "決まった予定を見る" }).click();
  await expect(sheet(c.page).getByRole("heading", { name: "決まった予定" })).toBeVisible();
  await expect(sheet(c.page).getByText(a.displayName)).toBeVisible();
  await expect(sheet(c.page).getByText(b.displayName)).toBeVisible();

  // A・B・C の「成立」に予定が出る
  for (const p of [a.page, b.page, c.page]) {
    await meetupsOf(p);
    await expect(p.getByRole("list", { name: "決まった予定" }).getByRole("listitem")).toHaveCount(1);
  }

  await openReceived(d.page, a);
  await expect(sheet(d.page).getByText("募集中")).toBeVisible();
  await expect(d.page.getByRole("button", { name: "応じる" })).toBeVisible();
});

test("誰も応じないまま期限が過ぎる → Aには「期限が過ぎました」と再募集、B・Cには「締め切りました」", async ({ browser }) => {
  const a = await newUser(browser, "A");
  const [b, c] = [await newUser(browser, "B"), await newUser(browser, "C")];
  for (const f of [b, c]) await befriend(a, f);
  const id = await createBroadcast(a, { expiresIn: "1h", area: "渋谷" });
  await expireBroadcast(a, id);

  await a.page.goto(`/broadcasts/${id}`);
  await expect(sheet(a.page).getByText("期限が過ぎました")).toBeVisible();
  // 締め切った後は締め切りの日時を出さない（T-108）
  await expect(sheet(a.page).getByText(/決めるなら/)).toHaveCount(0);
  await a.page.getByRole("link", { name: "もう一度募集する" }).click();
  // 宛先は1行に畳まれている（docs/specs/T-115-wording.md「4.」）
  await a.page.getByRole("button", { name: "宛先を変える" }).click();
  await expect(a.page.getByRole("checkbox", { name: b.displayName, exact: true })).toBeChecked();
  await expect(a.page.getByRole("checkbox", { name: c.displayName, exact: true })).toBeChecked();
  await expect(a.page.getByLabel("エリア（任意）")).toHaveValue("渋谷");

  for (const f of [b, c]) {
    await openReceived(f.page, a);
    await expect(sheet(f.page).getByText("締め切りました")).toBeVisible();
  }
});

test("3人の予定でBが「やっぱり難しい」→ Bの「成立」から消え、AとCには残る", async ({ browser }) => {
  const a = await newUser(browser, "A");
  const [b, c] = [await newUser(browser, "B"), await newUser(browser, "C")];
  for (const f of [b, c]) await befriend(a, f);
  const id = await createBroadcast(a);
  for (const f of [b, c]) {
    await openReceived(f.page, a);
    await f.page.getByRole("button", { name: "応じる" }).click();
    await expect(sheet(f.page).getByText("応じました")).toBeVisible();
  }
  await a.page.goto(`/broadcasts/${id}`);
  await a.page.getByRole("button", { name: "決める" }).click();
  await expect(a.page.getByRole("link", { name: "決まった予定を見る" })).toBeVisible();

  await openReceived(b.page, a);
  await b.page.getByRole("link", { name: "決まった予定を見る" }).click();
  // 送るのは帯の5秒のあと（docs/specs/T-106-undo-decline.md）
  const left = b.page.waitForResponse((r) => r.request().method() === "POST" && r.url().endsWith("/cancel"));
  await b.page.getByRole("button", { name: "やっぱり難しい" }).click();
  await expect(sheet(b.page).getByText("やっぱり難しくなりました")).toBeVisible();
  expect((await left).ok()).toBe(true);

  await meetupsOf(b.page);
  await expect(b.page.getByText("これからの決まった予定はありません")).toBeVisible();
  for (const p of [a.page, c.page]) {
    await meetupsOf(p);
    await expect(p.getByRole("list", { name: "決まった予定" }).getByRole("listitem")).toHaveCount(1);
  }
});
