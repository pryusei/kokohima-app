import type { Page } from "@playwright/test";
import { addAvailability, availabilityCell, befriend, expect, fillDate, friendList, newUser, receivedCard, sheet, test, type E2EUser } from "./fixtures";

// T-112 終わった誘い・空の一覧を行き止まりにしない（docs/specs/T-112-no-dead-ends.md「E2Eテスト」）
// 夜の枠が過去にならないよう、日付は明日（Asia/Tokyo）を使う

function tomorrow() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Tokyo" }).format(new Date(Date.now() + 24 * 60 * 60 * 1000));
}

/** 「みんな」の、その友達の枠の行 */
const slotRow = (page: Page, friend: E2EUser) => page.getByRole("region", { name: "みんなのここ暇" }).getByRole("listitem").filter({ hasText: friend.displayName });

async function openReceived(page: Page, from: E2EUser) {
  await page.goto("/invites?tab=received");
  await receivedCard(page, from.displayName).click();
}

test("Aが枠から誘うと「誘っています ›」で詳細を開ける。Bが「今回は難しい」→ Aの詳細に一文だけが出て、枠は「この時間に誘う」に戻る", async ({ browser }) => {
  const a = await newUser(browser, "A");
  const b = await newUser(browser, "B");
  await befriend(a, b);
  const date = tomorrow();
  await addAvailability(b.page, date, "夜");
  await expect(availabilityCell(b.page, date, "夜")).toHaveAccessibleName(/ ここ暇 19:00〜23:00/);

  await a.page.goto("/");
  await slotRow(a.page, b).getByRole("link", { name: "この時間に誘う" }).click();
  await a.page.getByRole("button", { name: "誘う", exact: true }).click();
  await expect(sheet(a.page).getByText("返事待ち")).toBeVisible();
  const inviteUrl = a.page.url();

  // 戻った「みんな」では、誘った枠は「誘っています ›」になり、押すとその誘いの詳細
  await a.page.goto("/");
  const invited = slotRow(a.page, b).getByRole("link", { name: "誘っています" });
  await expect(invited).toBeVisible();
  await expect(slotRow(a.page, b).getByRole("link", { name: "この時間に誘う" })).toHaveCount(0);
  await invited.click();
  await expect(a.page).toHaveURL(inviteUrl);
  await expect(sheet(a.page).getByText("返事待ち")).toBeVisible();

  await openReceived(b.page, a);
  // 送り終わるのを待つ（断りを送るのを少し待つ形になっても、そのまま通るように）
  const declined = b.page.waitForResponse((r) => r.request().method() === "POST" && r.url().endsWith("/responses"));
  await b.page.getByRole("button", { name: "今回は難しい" }).click();
  await expect(sheet(b.page).getByText("今回は難しいと返しました")).toBeVisible();
  expect((await declined).ok()).toBe(true);

  await a.page.goto(inviteUrl);
  await expect(sheet(a.page).getByText("今回は難しいみたい")).toBeVisible();
  await expect(sheet(a.page).getByText("誘ってくれてありがとう。また誘ってね")).toBeVisible();
  await expect(sheet(a.page).getByRole("link", { name: /^別の日で/ })).toHaveCount(0);

  await a.page.goto("/");
  await expect(slotRow(a.page, b).getByRole("link", { name: "この時間に誘う" })).toBeVisible();
  await expect(slotRow(a.page, b).getByRole("link", { name: "誘っています" })).toHaveCount(0);
});

test("成立した予定を「やっぱり難しい」にすると一文が出て、Aの誘いの詳細の「別の日でBさんを誘う」からBを入れた作成が開く", async ({ browser }) => {
  const a = await newUser(browser, "A");
  const b = await newUser(browser, "B");
  await befriend(a, b);

  await a.page.goto("/friends");
  await friendList(a.page).getByRole("link", { name: b.displayName }).click();
  await sheet(a.page).getByRole("link", { name: "誘う", exact: true }).click();
  await fillDate(a.page, tomorrow());
  await a.page.getByLabel("開始", { exact: true }).fill("10:00");
  await a.page.getByLabel("終了", { exact: true }).fill("12:00");
  await a.page.getByRole("button", { name: "誘う", exact: true }).click();
  await expect(a.page).toHaveURL(/\/invites\/[0-9a-f-]+$/);
  const inviteUrl = a.page.url();

  await openReceived(b.page, a);
  await b.page.getByRole("button", { name: "行く" }).click();
  await b.page.getByRole("link", { name: "決まった予定を見る" }).click();
  const cancelled = b.page.waitForResponse((r) => r.request().method() === "POST" && r.url().endsWith("/cancel"));
  await b.page.getByRole("button", { name: "やっぱり難しい" }).click();
  await expect(sheet(b.page).getByText("やっぱり難しくなりました")).toBeVisible();
  await expect(sheet(b.page).getByText("カレンダーに入れていたら、消してください")).toBeVisible();
  await expect(sheet(b.page).getByRole("button", { name: "カレンダーに追加" })).toHaveCount(0);
  expect((await cancelled).ok()).toBe(true);

  await a.page.goto(inviteUrl);
  await expect(sheet(a.page).getByText("やっぱり難しくなりました")).toBeVisible();
  await sheet(a.page).getByRole("link", { name: `別の日で${b.displayName}さんを誘う` }).click();
  await expect(a.page).toHaveURL(/\/invites\/new\?friend=[0-9a-f-]+$/);
  await expect(sheet(a.page, "誘う").getByRole("radio", { name: b.displayName, checked: true })).toBeVisible();
});

test("誘いタブの空の一覧から「みんなのここ暇を見る」で「みんな」へ", async ({ loggedInPage: page }) => {
  await page.goto("/invites?tab=received");
  await expect(page.getByText("まだ誘いは届いていません")).toBeVisible();
  await page.getByRole("link", { name: "みんなのここ暇を見る" }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole("heading", { name: "みんな", level: 1 })).toBeVisible();
});
