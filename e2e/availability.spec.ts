import type { Page } from "@playwright/test";
import { addAvailability, availabilityCell, befriend, expect, friendList, newUser, sheet, test } from "./fixtures";

// T-03 ここ暇（docs/specs/T-03-availability.md「E2Eテスト」）
// 夜の枠が過去にならないよう、日付は明日（Asia/Tokyo）を使う

const WEEKDAYS = ["日", "月", "火", "水", "木", "金", "土"];

function tokyoDate(offsetDays: number) {
  const date = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Tokyo" }).format(
    new Date(Date.now() + offsetDays * 24 * 60 * 60 * 1000),
  );
  const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
  const [, m, d] = date.split("-").map(Number);
  return { date, weekday, label: `${m}/${d}（${WEEKDAYS[weekday]}）` };
}

async function addNight(page: Page, date: string) {
  await addAvailability(page, date, "夜");
  await expect(availabilityCell(page, date, "夜")).toHaveAccessibleName(/ ここ暇 19:00〜23:00/);
}

/** 「みんな」のここ暇の一覧（上の「誰を誘う？」の顔の列とは分けて探す。T-34） */
const everyoneSlots = (page: Page) => page.getByRole("region", { name: "みんなのここ暇" });

async function openFriendDetail(page: Page, displayName: string) {
  await page.goto("/friends");
  await friendList(page).getByRole("link", { name: displayName }).click();
  await expect(sheet(page).getByRole("heading", { name: displayName })).toBeVisible();
}

test("Aが「夜」でここ暇を作ると、友達Bの「みんな」に表示名と「夜 19:00〜23:00」が出る", async ({ browser }) => {
  const a = await newUser(browser, "A");
  const b = await newUser(browser, "B");
  await befriend(a, b);
  const tomorrow = tokyoDate(1);
  await addNight(a.page, tomorrow.date);

  await b.page.goto("/");
  const day = b.page.getByRole("heading", { name: tomorrow.label }).locator("..");
  const item = day.getByRole("listitem").filter({ hasText: a.displayName });
  await expect(item).toContainText("夜 19:00〜23:00");
});

test("AがBに「見せない」にすると、Bの「みんな」と友達の詳細から消え、ここ暇のない友達Cと同じ表示になる", async ({ browser }) => {
  const a = await newUser(browser, "A");
  const b = await newUser(browser, "B");
  const c = await newUser(browser, "C");
  await befriend(a, b);
  await befriend(c, b);
  const tomorrow = tokyoDate(1);
  await addNight(a.page, tomorrow.date);

  await b.page.goto("/");
  await expect(everyoneSlots(b.page).getByRole("link", { name: a.displayName })).toBeVisible();
  await openFriendDetail(b.page, a.displayName);
  await expect(b.page.getByRole("list", { name: "友達のここ暇" })).toContainText("夜 19:00〜23:00");

  await a.page.goto("/friends");
  const row = friendList(a.page).getByRole("listitem").filter({ hasText: b.displayName });
  const saved = a.page.waitForResponse((r) => r.request().method() === "PATCH" && r.url().includes("/api/v1/friends/"));
  await row.getByRole("switch").click();
  expect((await saved).status()).toBe(200);
  await expect(row.getByRole("switch")).not.toBeChecked();

  await b.page.goto("/");
  await expect(b.page.getByText("まだ友達のここ暇はありません")).toBeVisible();
  await expect(everyoneSlots(b.page).getByRole("link", { name: a.displayName })).toHaveCount(0);
  // 「誰を誘う？」の顔の列には、見せない相手 A も、ここ暇がない C も、同じ形で出る（T-34）
  const faces = b.page.getByRole("region", { name: "誰を誘う？" });
  await expect(faces.getByRole("link", { name: new RegExp(`^${a.displayName}\\s?を誘う$`) })).toBeVisible();
  await expect(faces.getByRole("link", { name: new RegExp(`^${c.displayName}\\s?を誘う$`) })).toBeVisible();

  for (const friend of [a, c]) {
    await openFriendDetail(b.page, friend.displayName);
    await expect(sheet(b.page).getByText("見えているここ暇はありません")).toBeVisible();
    await expect(b.page.getByRole("list", { name: "友達のここ暇" }).getByRole("listitem")).toHaveCount(0);
  }
});

test("マスを押すとすぐここ暇になり、下の「取り消す」で消える。ここ暇のマスを押すと取り消せる（T-55）", async ({ loggedInPage: page }) => {
  const tomorrow = tokyoDate(1);
  const cell = availabilityCell(page, tomorrow.date, "夜");
  await addAvailability(page, tomorrow.date, "夜");
  await page.getByRole("status").filter({ hasText: `${tomorrow.label} 夜をここ暇にしました` }).getByRole("button", { name: "取り消す" }).click();
  await expect(cell).toHaveAttribute("aria-pressed", "false");
  await page.reload();
  await expect(cell).toHaveAccessibleName(/押すとここ暇にする$/);

  await addAvailability(page, tomorrow.date, "夜");
  await cell.click();
  await expect(page.getByText(`${tomorrow.label} 夜のここ暇を取り消しました`)).toBeVisible();
  await expect(cell).toHaveAttribute("aria-pressed", "false");
  await page.reload();
  await expect(cell).toHaveAccessibleName(/押すとここ暇にする$/);
});

test("曜日を2つ選んで1回でくり返しを作ると、両方の曜日が週の帯に点線で出て、押すとその日だけ外れる", async ({ loggedInPage: page }) => {
  const tomorrow = tokyoDate(1);
  const dayAfter = tokyoDate(2);
  const nextWeek = tokyoDate(8);
  await page.goto("/availability");
  // くり返しは1行のリンクからシートで開く（docs/specs/T-55-availability-week-grid.md）。曜日はいくつでも選べる（docs/specs/T-109-recurrence-multi-weekday.md）
  await page.getByRole("button", { name: /^くり返し/ }).click();
  await sheet(page, "くり返し").getByRole("button", { name: "＋ くり返しを追加する" }).click();
  const dialog = sheet(page, "くり返しを追加");
  const weekdays = dialog.getByRole("group", { name: "曜日（いくつでも）" });
  await weekdays.getByRole("button", { name: WEEKDAYS[tomorrow.weekday], exact: true }).click();
  await weekdays.getByRole("button", { name: WEEKDAYS[dayAfter.weekday], exact: true }).click();
  await dialog.getByLabel("時間帯", { exact: true }).selectOption("night");
  await dialog.getByRole("button", { name: /^毎週 .+の夜をここ暇にする$/ }).click();
  const list = sheet(page, "くり返し").getByRole("list", { name: "くり返し" });
  await expect(list).toContainText(`毎週${WEEKDAYS[tomorrow.weekday]}曜 夜 19:00〜23:00`);
  await expect(list).toContainText(`毎週${WEEKDAYS[dayAfter.weekday]}曜 夜 19:00〜23:00`);
  await page.keyboard.press("Escape");
  await expect(sheet(page)).toHaveCount(0);

  await expect(availabilityCell(page, dayAfter.date, "夜")).toHaveAccessibleName(/ くり返しのここ暇 19:00〜23:00。押すとこの日だけ外す$/);
  const first = availabilityCell(page, tomorrow.date, "夜");
  await expect(first).toHaveAccessibleName(/ くり返しのここ暇 19:00〜23:00。押すとこの日だけ外す$/);
  await first.click();
  await expect(page.getByText(`${tomorrow.label} 夜だけ外しました（毎週はそのまま）`)).toBeVisible();
  await expect(first).toHaveAttribute("aria-pressed", "false");
  await page.reload();
  await expect(first).toHaveAccessibleName(/押すとここ暇にする$/);
  await page.getByRole("button", { name: "次の7日 ›" }).click();
  await expect(availabilityCell(page, nextWeek.date, "夜")).toHaveAccessibleName(/ くり返しのここ暇 19:00〜23:00/);
  await page.getByRole("button", { name: /^くり返し/ }).click();
  await expect(sheet(page, "くり返し").getByText(`${tomorrow.label}は外しています`)).toBeVisible();
});

test("マスを押したあとの「毎週この時間にする」で、その曜日・時間帯がくり返しになり、次の7日にも出る", async ({ loggedInPage: page }) => {
  const tomorrow = tokyoDate(1);
  const nextWeek = tokyoDate(8);
  await addAvailability(page, tomorrow.date, "夕方");
  const band = page.getByTestId("result-band");
  await expect(band).toContainText(`${tomorrow.label} 夕方をここ暇にしました`);
  await band.getByRole("button", { name: "毎週この時間にする" }).click();
  await expect(band).toContainText(`毎週${WEEKDAYS[tomorrow.weekday]}曜 夕方をここ暇にしました`);
  // その日の手動の枠はくり返しに置き換わる（同じマスに2つ並べない）
  await expect(availabilityCell(page, tomorrow.date, "夕方")).toHaveAccessibleName(/ くり返しのここ暇 16:00〜19:00。押すとこの日だけ外す$/);
  await page.getByRole("button", { name: "次の7日 ›" }).click();
  await expect(availabilityCell(page, nextWeek.date, "夕方")).toHaveAccessibleName(/ くり返しのここ暇 16:00〜19:00/);
});

// T-41 学生向けの時間帯プリセット（docs/specs/T-41-student-presets.md「E2Eテスト」）
test("Aが時間帯プリセットで「大学」を押して保存すると、週の帯に「4限のあと」が出て、そのマスを押すと友達Bの「みんな」に「4限のあと 16:15〜19:00」が出る", async ({ browser }) => {
  const a = await newUser(browser, "A");
  const b = await newUser(browser, "B");
  await befriend(a, b);

  await a.page.goto("/settings/presets");
  await expect(a.page.getByRole("heading", { name: "時間帯プリセット", level: 1 })).toBeVisible();
  await a.page.getByRole("button", { name: "大学" }).click();
  await expect(a.page.getByRole("combobox", { name: "2つめの時間帯の名前" })).toHaveValue("after_4th_period");
  const saved = a.page.waitForResponse((r) => r.request().method() === "PUT" && r.url().includes("/api/v1/me/presets"));
  await a.page.getByRole("button", { name: "時間帯を保存" }).click();
  expect((await saved).status()).toBe(200);
  await expect(a.page.getByRole("button", { name: "保存しました" })).toBeVisible();

  const tomorrow = tokyoDate(1);
  await a.page.goto("/availability");
  await expect(a.page.getByRole("rowheader", { name: /^4限のあと/ })).toBeVisible();
  await addAvailability(a.page, tomorrow.date, "4限のあと");
  await expect(availabilityCell(a.page, tomorrow.date, "4限のあと")).toHaveAccessibleName(/ ここ暇 16:15〜19:00/);

  await b.page.goto("/");
  const day = b.page.getByRole("heading", { name: tomorrow.label }).locator("..");
  const item = day.getByRole("listitem").filter({ hasText: a.displayName });
  await expect(item).toContainText("4限のあと 16:15〜19:00");
});

test("ここ暇を入れて「画像でシェア」→「横長（X）」→「画像を保存」で、1200×630 の PNG が保存される（T-79）", async ({ loggedInPage: page }) => {
  const tomorrow = tokyoDate(1);
  await addNight(page, tomorrow.date);

  await page.getByRole("button", { name: "画像でシェア" }).click();
  const dialog = sheet(page, "画像でシェア");
  await expect(dialog.getByRole("img", { name: /^画像の見本。.+ のここ暇 1つ$/ })).toBeVisible();
  await dialog.getByRole("button", { name: "横長（X）" }).click();
  // Chromium の Playwright ではファイルの共有を使えないので、保存のボタンだけ
  await expect(dialog.getByRole("button", { name: "共有する" })).toHaveCount(0);
  const save = dialog.getByRole("button", { name: "画像を保存" });
  await expect(save).not.toHaveAttribute("aria-disabled");
  const [download] = await Promise.all([page.waitForEvent("download"), save.click()]);
  expect(download.suggestedFilename()).toBe(`kokohima-${tokyoDate(0).date}.png`);

  // PNG の頭（署名8バイト＋IHDR）から大きさを読む
  const chunks: Buffer[] = [];
  for await (const chunk of await download.createReadStream()) chunks.push(chunk as Buffer);
  const png = Buffer.concat(chunks);
  expect(png.subarray(1, 4).toString("ascii")).toBe("PNG");
  expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1200, 630]);
});

// T-111 自分のここ暇が0件のときの「みんな」の1行（docs/specs/T-111-zero-availability-nudge.md「E2Eテスト」）
const zeroNudge = (page: Page) => page.getByRole("region", { name: "今週のここ暇" });
/** 自分のここ暇の一覧を読み終わるのを待つ（1行が出ないことを確かめる前に） */
const mineLoaded = (page: Page) => page.waitForResponse((r) => r.url().includes("/api/v1/availabilities?") && r.ok());

test("新しい人の「みんな」に、今週のここ暇が0件の1行が出て、閉じると消え、開き直しても出ない（T-111）", async ({ loggedInPage: page }) => {
  await page.goto("/");
  await expect(zeroNudge(page).getByText("今週のあなたのここ暇は0件")).toBeVisible();
  await zeroNudge(page).getByRole("button", { name: "ここ暇の案内を閉じる" }).click();
  await expect(zeroNudge(page)).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "みんな", level: 1 })).toBeFocused();

  // 開き直しても出ない（閉じた時刻はこの端末に残る）
  const loaded = mineLoaded(page);
  await page.reload();
  await loaded;
  await expect(page.getByText("まずは1人だけ、暇を共有してみよう")).toBeVisible();
  await expect(zeroNudge(page)).toHaveCount(0);
});

test("「入れる」でここ暇タブが開き、ここ暇を入れて「みんな」に戻ると1行は出ない（T-111）", async ({ loggedInPage: page }) => {
  const tomorrow = tokyoDate(1);
  await page.goto("/");
  await zeroNudge(page).getByRole("link", { name: "ここ暇を入れる" }).click();
  await expect(page.getByRole("heading", { name: "ここ暇", level: 1 })).toBeVisible();
  await expect(page).toHaveURL(/\/availability$/);
  const cell = availabilityCell(page, tomorrow.date, "夜");
  await expect(cell).toBeEnabled();
  await cell.click();
  await expect(page.getByText(`${tomorrow.label} 夜をここ暇にしました`)).toBeVisible();

  const loaded = mineLoaded(page);
  await page.goto("/");
  await loaded;
  await expect(page.getByText("まずは1人だけ、暇を共有してみよう")).toBeVisible();
  await expect(zeroNudge(page)).toHaveCount(0);
});
