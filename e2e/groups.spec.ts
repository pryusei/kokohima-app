import type { Page } from "@playwright/test";
import { addAvailability, befriend, expect, fillDate, newUser, receivedCard, sheet, test, uniqueName, type E2EUser } from "./fixtures";

// T-68 グループ（docs/specs/T-68-ring-group.md「E2Eテスト」）。WebKit（@iphone）では回さない
// 夜の時間が過去にならないよう、日付は明日（Asia/Tokyo）を使う

function tomorrow() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Tokyo" }).format(new Date(Date.now() + 24 * 60 * 60 * 1000));
}

/** 友達タブからグループを作り、リンクを返す */
async function createGroup(page: Page, name: string) {
  await page.goto("/friends");
  await page.getByRole("button", { name: "グループのリンクを作る" }).click();
  const dialog = sheet(page, "グループのリンクを作る");
  await dialog.getByLabel("グループの名前").fill(name);
  await dialog.getByRole("button", { name: "リンクを作る" }).click();
  return dialog.getByLabel("グループのリンクのURL").inputValue();
}

/** グループのリンクを開いて、全員を選んだまま入る */
async function joinGroup(user: E2EUser, url: string) {
  await user.page.goto(url);
  await user.page.getByRole("button", { name: "グループに入る" }).click();
  await expect(user.page).toHaveURL(/\/friends$/);
}

async function openGroup(page: Page, name: string) {
  await page.goto("/friends");
  await page.getByRole("list", { name: "グループ" }).getByRole("link", { name: new RegExp(name) }).click();
  await expect(page.getByRole("heading", { name })).toBeVisible();
}

test("グループの画面の「このグループで募る」から、グループの友達を選んだ状態で募集を送り、相手に届く", async ({ browser }) => {
  const name = uniqueName("グループ");
  const a = await newUser(browser, "A");
  const b = await newUser(browser, "B");
  const c = await newUser(browser, "C");
  const outside = await newUser(browser, "D");
  await befriend(a, outside);
  const url = await createGroup(a.page, name);
  await joinGroup(b, url);
  await joinGroup(c, url);

  await openGroup(a.page, name);
  await a.page.getByRole("link", { name: "このグループで募る" }).click();
  // 宛先は1行に畳まれている。「変える」で一覧を開く（docs/specs/T-115-wording.md「4.」）
  await expect(a.page.getByText("2人", { exact: true })).toBeVisible();
  await a.page.getByRole("button", { name: "宛先を変える" }).click();
  const recipients = a.page.getByRole("list", { name: "宛先" });
  await expect(recipients.getByRole("checkbox", { name: b.displayName })).toBeChecked();
  await expect(recipients.getByRole("checkbox", { name: c.displayName })).toBeChecked();
  await expect(recipients.getByRole("checkbox", { name: outside.displayName })).not.toBeChecked();
  await fillDate(a.page, tomorrow());
  await a.page.getByLabel("開始", { exact: true }).fill("10:00");
  await a.page.getByLabel("終了", { exact: true }).fill("12:00");
  await a.page.getByRole("button", { name: "募集する" }).click();
  await expect(a.page).toHaveURL(/\/broadcasts\/[0-9a-f-]+$/);

  // 受け取った募集は誘いタブの「届いた」にある（docs/specs/T-66-invites-and-form.md「1.」）
  await b.page.goto("/invites");
  await expect(receivedCard(b.page, `${a.displayName}さんの募集`)).toBeVisible();
  await outside.page.goto("/invites");
  await expect(outside.page.getByRole("heading", { name: "誘い", level: 1 })).toBeVisible();
  await expect(receivedCard(outside.page, `${a.displayName}さんの募集`)).toHaveCount(0);
});

test("「みんな」でグループのチップを押すと、グループの友達のここ暇だけが並ぶ", async ({ browser }) => {
  const name = uniqueName("グループ");
  const a = await newUser(browser, "A");
  const b = await newUser(browser, "B");
  const outside = await newUser(browser, "D");
  await befriend(a, outside);
  const url = await createGroup(a.page, name);
  await joinGroup(b, url);
  const date = tomorrow();
  await addAvailability(b.page, date);
  await addAvailability(outside.page, date);

  await a.page.goto("/");
  const slots = a.page.getByRole("region", { name: "みんなのここ暇" });
  await expect(slots.getByRole("link", { name: b.displayName })).toBeVisible();
  await expect(slots.getByRole("link", { name: outside.displayName })).toBeVisible();
  await a.page.getByRole("group", { name: "グループで絞る" }).getByRole("button", { name }).click();
  await expect(a.page).toHaveURL(/\/\?ring=[0-9a-f-]+$/);
  await expect(slots.getByRole("link", { name: b.displayName })).toBeVisible();
  await expect(slots.getByRole("link", { name: outside.displayName })).toHaveCount(0);
  await a.page.getByRole("group", { name: "グループで絞る" }).getByRole("button", { name: "みんな" }).click();
  await expect(slots.getByRole("link", { name: outside.displayName })).toBeVisible();
});

test("作った人が新しいリンクを作ると、前のリンクは「このリンクは使えません」になり、新しいリンクで入れる", async ({ browser }) => {
  const name = uniqueName("グループ");
  const a = await newUser(browser, "A");
  const b = await newUser(browser, "B");
  const oldUrl = await createGroup(a.page, name);

  await openGroup(a.page, name);
  await a.page.getByRole("button", { name: "新しいリンクを作る" }).click();
  const dialog = sheet(a.page, "新しいリンクを作る");
  await expect(dialog.getByText("前のリンクは使えなくなります。入っている人はそのままです。")).toBeVisible();
  await dialog.getByRole("button", { name: "リンクを作る" }).click();
  const newUrl = await dialog.getByLabel("グループのリンクのURL").inputValue();
  expect(newUrl).toMatch(/\/group#t=/);
  expect(newUrl).not.toBe(oldUrl);

  await b.page.goto(oldUrl);
  await expect(b.page.getByText("このリンクは使えません。作った人に新しいリンクをもらってください。")).toBeVisible();
  // 同じ /group のままフラグメントだけ変えると読み込み直さないので、いったんほかの画面に移る（LINE から開くときは読み込み直す）
  await b.page.goto("/friends");
  await joinGroup(b, newUrl);
  await openGroup(b.page, name);
  await expect(b.page.getByText(`${a.displayName}さんのグループ`)).toBeVisible();
});
