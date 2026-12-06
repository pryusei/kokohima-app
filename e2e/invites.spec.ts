import type { Page } from "@playwright/test";
import { addAvailability, availabilityCell, befriend, expect, friendList, newUser, sheet, test, type E2EUser, fillDate, openExtras, receivedCard } from "./fixtures";

// T-04 個別の誘い（docs/specs/T-04-direct-invite.md「E2Eテスト」）
// 夜の枠が過去にならないよう、日付は明日（Asia/Tokyo）を使う

function tomorrow() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Tokyo" }).format(new Date(Date.now() + 24 * 60 * 60 * 1000));
}

async function addNight(page: Page, date: string) {
  await addAvailability(page, date, "夜");
  await expect(availabilityCell(page, date, "夜")).toHaveAccessibleName(/ ここ暇 19:00〜23:00/);
}

/** 受信した誘いのうち、相手の名前のものを開く */
async function openReceived(page: Page, from: E2EUser) {
  await page.goto("/invites?tab=received");
  await receivedCard(page, from.displayName).click();
}

async function sendFromFriendDetail(page: Page, to: E2EUser) {
  await page.goto("/friends");
  await friendList(page).getByRole("link", { name: to.displayName }).click();
  await sheet(page).getByRole("link", { name: "誘う", exact: true }).click();
  await expect(page.getByRole("radiogroup", { name: "相手" }).getByRole("radio", { checked: true })).toHaveCount(1);
  await fillDate(page, tomorrow());
  await page.getByLabel("開始", { exact: true }).fill("10:00");
  await page.getByLabel("終了", { exact: true }).fill("12:00");
  await expect(sheet(page).getByText("ここどう？", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "誘う", exact: true }).click();
  await expect(page).toHaveURL(/\/invites\/[0-9a-f-]+$/);
}

async function meetupsOf(page: Page) {
  await page.goto("/invites?tab=meetups");
  return page.getByRole("list", { name: "決まった予定" });
}

test("Aが「みんな」の「誰を誘う？」から、ここ暇のないBの顔を押すと、Bを入れた誘いの作成が「ここどう？」で開き、送れる", async ({ browser }) => {
  // docs/specs/T-34-kokodou-entry.md「E2Eテスト」
  const a = await newUser(browser, "A");
  const b = await newUser(browser, "B");
  await befriend(a, b);

  await a.page.goto("/");
  await expect(a.page.getByText("まだ友達のここ暇はありません")).toBeVisible();
  // 友達が1人なので、募るボタンの場所に「友達を招待する」（docs/specs/T-65-review-small-fixes.md「2.」）
  await expect(a.page.getByRole("button", { name: "友達を招待する" })).toBeVisible();
  await expect(a.page.getByRole("link", { name: "暇な人いる？と募る" })).toHaveCount(0);
  await a.page.getByRole("region", { name: "誰を誘う？" }).getByRole("link", { name: new RegExp(`^${b.displayName}\\s?を誘う$`) }).click();
  const create = sheet(a.page, "誘う");
  await expect(create.getByRole("radio", { name: b.displayName, checked: true })).toBeVisible();
  await expect(create.getByText("ここどう？", { exact: true })).toBeVisible();
  await fillDate(create, tomorrow());
  await create.getByLabel("開始", { exact: true }).fill("10:00");
  await create.getByLabel("終了", { exact: true }).fill("12:00");
  await create.getByRole("button", { name: "誘う", exact: true }).click();
  await expect(sheet(a.page).getByText("返事待ち")).toBeVisible();

  await openReceived(b.page, a);
  await expect(sheet(b.page).getByText("ここどう？", { exact: true })).toBeVisible();
});

test("AがBの見えている枠から誘う（あそぼ）→ Bが「行く」→ 双方の「決まった」に予定が出る", { tag: "@iphone" }, async ({ browser }) => {
  const a = await newUser(browser, "A");
  const b = await newUser(browser, "B");
  await befriend(a, b);
  await addNight(b.page, tomorrow());

  await a.page.goto("/");
  await a.page.getByRole("listitem").filter({ hasText: b.displayName }).getByRole("link", { name: "この時間に誘う" }).click();
  await expect(sheet(a.page).getByText("あそぼ", { exact: true })).toBeVisible();
  await openExtras(a.page);
  await a.page.getByLabel("ひとこと（任意）").fill("ごはんどう？");
  await a.page.getByRole("button", { name: "誘う", exact: true }).click();
  // 作成のシートが詳細に差し替わる（シートは1つだけ。docs/specs/T-56-motion.md「M-03」）
  await expect(sheet(a.page).getByText("返事待ち")).toBeVisible();
  await expect(sheet(a.page)).toHaveCount(1);

  await openReceived(b.page, a);
  await expect(sheet(b.page).getByText("あそぼ", { exact: true })).toBeVisible();
  await expect(sheet(b.page).getByText("ごはんどう？")).toBeVisible();
  // 受け取った誘いは返事を急かさない（docs/specs/T-65-review-small-fixes.md「1.」）
  await expect(sheet(b.page).getByText("届いています", { exact: true })).toBeVisible();
  await b.page.getByRole("button", { name: "行く" }).click();
  await expect(sheet(b.page).getByText("決まった", { exact: true })).toBeVisible();
  // 「決まった予定を見る」は meet の塗りのボタンで、そこから予定を開ける（M-04）
  await sheet(b.page).getByRole("link", { name: "決まった予定を見る" }).click();
  await expect(b.page).toHaveURL(/\/meetups\/[0-9a-f-]+$/);
  await expect(sheet(b.page, "決まった予定")).toBeVisible();
  // 予定をLINEで送る（docs/specs/T-116-meetup-share-line.md）。LINE は開かず、本文が日時だけで URL と名前を含まないことを見る
  const line = sheet(b.page, "決まった予定").getByRole("link", { name: "予定をLINEで送る" });
  await expect(line).toBeVisible();
  const text = decodeURIComponent(((await line.getAttribute("href")) ?? "").replace("https://line.me/R/share?text=", ""));
  expect(text).toMatch(/^\d+\/\d+（.） \d\d:\d\d〜\d\d:\d\d 決まった！どこ集合にする？$/);
  expect(text).not.toContain(a.displayName);

  await expect((await meetupsOf(a.page)).getByText(b.displayName)).toBeVisible();
  await expect((await meetupsOf(b.page)).getByText(a.displayName)).toBeVisible();
});

test("誘われたBは「みんな」の一番上の行と下のタブの点で気づき、そこから返事できる。成立するとAの「みんな」に次の予定が出る", async ({ browser }) => {
  // docs/specs/T-99-home-todo.md「E2Eテスト」
  const a = await newUser(browser, "A");
  const b = await newUser(browser, "B");
  await befriend(a, b);
  await sendFromFriendDetail(a.page, b);

  await b.page.goto("/");
  const tabs = b.page.getByRole("navigation", { name: "タブ" });
  await expect(tabs.getByRole("link", { name: "誘い（届いています）" })).toBeVisible();
  const todo = b.page.getByRole("list", { name: "届いていること" });
  await todo.getByRole("link", { name: new RegExp(`${a.displayName}さんから誘いが届いています`) }).click();
  await expect(b.page).toHaveURL(/\/invites\/[0-9a-f-]+$/);
  await expect(sheet(b.page).getByText("ここどう？", { exact: true })).toBeVisible();
  await b.page.getByRole("button", { name: "行く" }).click();
  await expect(sheet(b.page).getByText("決まった", { exact: true })).toBeVisible();

  await a.page.goto("/");
  const next = a.page.getByRole("list", { name: "届いていること" }).getByRole("link", { name: /次の予定/ });
  await expect(next).toContainText(`明日 10:00〜 ${b.displayName}さん`);
  await expect(a.page.getByRole("navigation", { name: "タブ" }).getByRole("link", { name: "誘い", exact: true })).toBeVisible();
  await next.click();
  await expect(a.page).toHaveURL(/\/meetups\/[0-9a-f-]+$/);
});

test("Aが「誰を誘う？」の顔から開いた誘うフォームで、Bのここ暇のチップを押すと日時が入って「あそぼ」になり、Bに届く", async ({ browser }) => {
  // docs/specs/T-107-invite-partner-slots.md「E2Eテスト」
  const a = await newUser(browser, "A");
  const b = await newUser(browser, "B");
  await befriend(a, b);
  await addNight(b.page, tomorrow());

  await a.page.goto("/");
  await a.page.getByRole("region", { name: "誰を誘う？" }).getByRole("link", { name: new RegExp(`^${b.displayName}\\s?を誘う$`) }).click();
  const create = sheet(a.page, "誘う");
  await expect(create.getByRole("radio", { name: b.displayName, checked: true })).toBeVisible();
  const slots = create.getByRole("group", { name: `${b.displayName}のここ暇` });
  await slots.getByRole("button", { name: "明日 夜 19:00〜23:00" }).click();
  await expect(create.getByRole("button", { name: "明日", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(create.getByLabel("開始", { exact: true })).toHaveValue("19:00");
  await expect(create.getByLabel("終了", { exact: true })).toHaveValue("23:00");
  await expect(create.getByText("あそぼ", { exact: true })).toBeVisible();
  await create.getByRole("button", { name: "誘う", exact: true }).click();
  await expect(sheet(a.page).getByText("返事待ち")).toBeVisible();

  await openReceived(b.page, a);
  await expect(sheet(b.page).getByText("あそぼ", { exact: true })).toBeVisible();
  await expect(sheet(b.page).getByText(/^\d+\/\d+（.） 19:00〜23:00$/)).toBeVisible();
});

test("AがCに、ここ暇がない時間で誘う（ここどう？）→ Cが「別の時間なら」→ Aが「決める」→ 双方に成立", async ({ browser }) => {
  const a = await newUser(browser, "A");
  const c = await newUser(browser, "C");
  await befriend(a, c);
  await sendFromFriendDetail(a.page, c);

  await openReceived(c.page, a);
  await expect(sheet(c.page).getByText("ここどう？", { exact: true })).toBeVisible();
  await c.page.getByRole("button", { name: "別の時間なら" }).click();
  await c.page.getByLabel("開始", { exact: true }).fill("13:00");
  await c.page.getByLabel("終了", { exact: true }).fill("15:00");
  await c.page.getByRole("button", { name: "この時間で返す" }).click();
  await expect(sheet(c.page).getByText("別の時間を返しました")).toBeVisible();

  await a.page.reload();
  await expect(sheet(a.page).getByText("別の時間が届いています", { exact: true })).toBeVisible();
  await expect(sheet(a.page).getByText(/^\d+\/\d+（.） 13:00〜15:00$/)).toBeVisible();
  await expect(sheet(a.page).getByText("最初の時間 10:00〜12:00")).toBeVisible();

  // 送信の一覧のカード（T-46）：スマホの幅で崩れず、Tab で着いたカードにフォーカスの輪が出る
  await a.page.goto("/invites?tab=sent");
  const card = a.page.getByRole("list", { name: "送信した誘い" }).getByRole("link").filter({ hasText: c.displayName });
  const badge = card.getByText("別の時間が届いています", { exact: true });
  const name = card.getByText(`${c.displayName}さんへ`);
  await expect(badge).toBeVisible();
  await expect(card.getByText("最初の時間 10:00〜12:00")).toBeVisible();
  const [cardBox, badgeBox, nameBox] = await Promise.all([card.boundingBox(), badge.boundingBox(), name.boundingBox()]);
  expect(badgeBox!.x + badgeBox!.width).toBeLessThanOrEqual(cardBox!.x + cardBox!.width);
  expect(nameBox!.width).toBeGreaterThan(40);
  await a.page.getByRole("link", { name: "決まった", exact: true }).focus();
  await a.page.keyboard.press("Tab");
  await expect(card).toBeFocused();
  await expect(card).toHaveCSS("outline-style", "solid");
  await expect(card).toHaveCSS("outline-width", "2px");

  await card.click();
  await a.page.getByRole("button", { name: "13:00〜で決める" }).click();
  await expect(sheet(a.page).getByText("決まった", { exact: true })).toBeVisible();

  await expect((await meetupsOf(a.page)).getByText(/13:00〜15:00/)).toBeVisible();
  await expect((await meetupsOf(c.page)).getByText(a.displayName)).toBeVisible();
});

test("AがBに誘う → Bが「今回は難しい」→ Aの送信の一覧に「今回は難しいみたい」と静かに出る", async ({ browser }) => {
  const a = await newUser(browser, "A");
  const b = await newUser(browser, "B");
  await befriend(a, b);
  await sendFromFriendDetail(a.page, b);

  await openReceived(b.page, a);
  // 「今回は難しい」は帯に「取り消す」を5秒出してから送る（docs/specs/T-106-undo-decline.md）
  const declined = b.page.waitForResponse((r) => r.request().method() === "POST" && r.url().endsWith("/responses"));
  await b.page.getByRole("button", { name: "今回は難しい" }).click();
  await expect(sheet(b.page).getByText("今回は難しいと返しました")).toBeVisible();
  await expect(b.page.getByTestId("result-band")).toContainText("今回は難しいにしました");
  expect((await declined).ok()).toBe(true);

  await a.page.goto("/invites?tab=sent");
  const item = a.page.getByRole("list", { name: "送信した誘い" }).getByRole("listitem").filter({ hasText: b.displayName });
  await expect(item.getByText("今回は難しいみたい")).toBeVisible();
});

test("成立した予定で「やっぱり難しい」→ 双方の「成立」から消え、誘いの詳細に「やっぱり難しくなりました」", async ({ browser }) => {
  const a = await newUser(browser, "A");
  const b = await newUser(browser, "B");
  await befriend(a, b);
  await sendFromFriendDetail(a.page, b);
  const inviteUrl = a.page.url();
  await openReceived(b.page, a);
  await b.page.getByRole("button", { name: "行く" }).click();
  await b.page.getByRole("link", { name: "決まった予定を見る" }).click();
  // 送るのは帯の5秒のあと（docs/specs/T-106-undo-decline.md）
  const cancelled = b.page.waitForResponse((r) => r.request().method() === "POST" && r.url().endsWith("/cancel"));
  await b.page.getByRole("button", { name: "やっぱり難しい" }).click();
  await expect(sheet(b.page).getByText("やっぱり難しくなりました")).toBeVisible();
  expect((await cancelled).ok()).toBe(true);

  for (const page of [a.page, b.page]) {
    await page.goto("/invites?tab=meetups");
    await expect(page.getByText("これからの決まった予定はありません")).toBeVisible();
  }
  await a.page.goto(inviteUrl);
  await expect(sheet(a.page).getByText("やっぱり難しくなりました")).toBeVisible();
});

test("成立した予定で「やっぱり難しい」→ 帯の「取り消す」→ 何も送らず、予定は双方に残る（T-106）", async ({ browser }) => {
  // docs/specs/T-106-undo-decline.md「E2Eテスト」
  const a = await newUser(browser, "A");
  const b = await newUser(browser, "B");
  await befriend(a, b);
  await sendFromFriendDetail(a.page, b);
  await openReceived(b.page, a);
  await b.page.getByRole("button", { name: "行く" }).click();
  await b.page.getByRole("link", { name: "決まった予定を見る" }).click();
  const cancels: string[] = [];
  b.page.on("request", (r) => {
    if (r.method() === "POST" && r.url().endsWith("/cancel")) cancels.push(r.url());
  });

  await b.page.getByRole("button", { name: "やっぱり難しい" }).click();
  await expect(sheet(b.page).getByText("やっぱり難しくなりました")).toBeVisible();
  const band = b.page.getByTestId("result-band");
  await expect(band).toContainText("やっぱり難しいにしました");
  await band.getByRole("button", { name: "取り消す" }).click();
  await expect(band).toContainText("元に戻しました");
  await expect(sheet(b.page).getByText("決まった", { exact: true })).toBeVisible();
  await expect(sheet(b.page).getByRole("button", { name: "やっぱり難しい" })).toBeVisible();

  // 画面を離れても（離れたら待たずに送る決まり）送らない。予定は双方に残る
  await b.page.goto("/invites?tab=meetups");
  await expect(b.page.getByRole("list", { name: "決まった予定" }).getByRole("listitem")).toHaveCount(1);
  await meetupsOf(a.page);
  await expect(a.page.getByRole("list", { name: "決まった予定" }).getByRole("listitem")).toHaveCount(1);
  expect(cancels).toHaveLength(0);
});

test("成立の演出（T-43）：Bが「行く」で流れ、再読み込みでは流さない。Aは最初に開いた1回だけで、動きを減らす設定では止まった一枚絵", async ({ browser }) => {
  // docs/specs/T-43-meet-moment.md「E2Eテスト」
  const a = await newUser(browser, "A");
  const b = await newUser(browser, "B");
  await befriend(a, b);
  await sendFromFriendDetail(a.page, b);
  const inviteUrl = a.page.url();

  await openReceived(b.page, a);
  await b.page.getByRole("button", { name: "行く" }).click();
  const moment = sheet(b.page).getByRole("region", { name: "決まった！" });
  await expect(moment).toBeVisible();
  await expect(moment.getByText(`${a.displayName}と会える`)).toBeVisible();
  // 演出の中に「カレンダーに追加」（docs/specs/T-59-choose-calendar-add.md）
  await expect(moment.getByRole("button", { name: "カレンダーに追加", exact: true })).toBeVisible();
  await expect(moment.getByTestId("meet-dot")).toHaveCount(2);
  await b.page.reload();
  await expect(sheet(b.page).getByText("決まった", { exact: true })).toBeVisible();
  await expect(sheet(b.page).getByText(/^\d+\/\d+（.） 10:00〜12:00$/)).toBeVisible();
  await expect(sheet(b.page).getByRole("region", { name: "決まった！" })).toHaveCount(0);

  // 誘った側：動きを減らす設定では動かさず、重なった青緑（meet）の丸だけを出す
  await a.page.emulateMedia({ reducedMotion: "reduce" });
  await a.page.goto(inviteUrl);
  const still = sheet(a.page).getByRole("region", { name: "決まった！" });
  await expect(still).toBeVisible();
  const dot = still.getByTestId("meet-dot").first();
  await expect(dot).toHaveCSS("animation-name", "none");
  await expect(dot).toHaveCSS("background-color", "rgb(15, 127, 133)");
  await a.page.reload();
  await expect(sheet(a.page).getByText("決まった", { exact: true })).toBeVisible();
  await expect(sheet(a.page).getByRole("region", { name: "決まった！" })).toHaveCount(0);
});
