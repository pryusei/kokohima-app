import { test as base, expect, type Browser, type BrowserContext, type Locator, type Page } from "@playwright/test";

// 認証状態はテストの間で使い回さない。更新用トークンはページを開くたびに交換され、
// 同じトークンを別のテストが送ると再利用として系列ごと失効するため（docs/specs/T-01-auth.md）

/** テスト用ログインで、このコンテキスト専用の新しいセッションを作る */
export async function loginAs(context: BrowserContext, name: string, displayName?: string): Promise<string> {
  const user = `${name}-${crypto.randomUUID()}`;
  const res = await context.request.post("/__e2e__/login", { data: { user, displayName } });
  expect(res.status()).toBe(204);
  return user;
}

/** 相手を見分けるための一意な表示名 */
export const uniqueName = (prefix: string) => `${prefix}${crypto.randomUUID().slice(0, 6)}`;

type SheetRoot = { querySelectorAll(selector: string): Iterable<{ getAnimations(): readonly unknown[] }> };

/** シート（role="dialog"）がどれも動いていない（出入り・差し替えの動きの途中でない）か。ブラウザの中で動かす（root を省くと document） */
export const sheetsAtRest = (root?: SheetRoot) =>
  [...(root ?? (globalThis as unknown as { document: SheetRoot }).document).querySelectorAll('[role="dialog"]')].every(
    (el) => el.getAnimations().length === 0,
  );

/**
 * シートが見えている間は、操作と自動で待つ確かめの前に、シートの動き（docs/specs/T-56-motion.md「M-01」「M-03」）が終わるのを待つ。
 * WebKit では、入る動きの途中でも Playwright の「止まった」の確かめ（2回の描画で位置が同じ）が通ることがあり、
 * 押した（mousedown）あと離す（mouseup）までにシートが動くと、click が押したボタンに届かない（docs/specs/T-30-ci-review.md「5-2.」）。
 * noWaitAfter：待ったあとシートが消えるのは待たない（シートは開いたまま操作する）
 */
export async function waitForSheetMotion(page: Page) {
  await page.addLocatorHandler(
    page.getByRole("dialog").last(),
    async () => {
      await page.waitForFunction(sheetsAtRest, undefined);
    },
    { noWaitAfter: true },
  );
}

/** テストのページはこれで作る（シートの動きを待つ設定を付ける） */
export async function newPage(context: BrowserContext) {
  const page = await context.newPage();
  await waitForSheetMotion(page);
  return page;
}

/** 別のブラウザコンテキストで、表示名つきのユーザーとしてログインする */
export async function newUser(browser: Browser, prefix: string) {
  const context = await browser.newContext();
  const displayName = uniqueName(prefix);
  await loginAs(context, prefix.toLowerCase(), displayName);
  return { context, page: await newPage(context), displayName };
}

export type E2EUser = Awaited<ReturnType<typeof newUser>>;

/** 開いているシート（docs/specs/T-11-design.md「画面のつながり」）。後ろのタブと文言が重なるので、シートの中で探す */
export const sheet = (page: Page, name?: string | RegExp) => page.getByRole("dialog", name === undefined ? {} : { name });

/** 招待リンクの発行はシートで開く。開くと既定（3日・5人）で1本作る（docs/specs/T-65-review-small-fixes.md「4.」） */
export async function createInviteUrl(page: Page) {
  await page.goto("/friends");
  // 友達が0人のときは「友達にリンクを送る（LINEなど）」（docs/specs/T-96-friends-zero.md）
  await page.getByRole("button", { name: /^(?:招待リンクを作る|友達にリンクを送る（LINEなど）)$/ }).click();
  const dialog = sheet(page, "招待リンクを作る");
  const field = dialog.getByLabel("招待リンクのURL");
  await expect(field).toHaveValue(/\/invite#t=/);
  return field.inputValue();
}

export const friendList = (page: Page) => page.getByRole("list", { name: "友達一覧" });

const WEEKDAYS = ["日", "月", "火", "水", "木", "金", "土"];

/** 「YYYY-MM-DD」→ 画面の日付「11/25（水）」 */
export function dateLabel(date: string) {
  const [, m, d] = date.split("-").map(Number);
  return `${m}/${d}（${WEEKDAYS[new Date(`${date}T00:00:00Z`).getUTCDay()]}）`;
}

/**
 * ここ暇タブの週の帯のマス（docs/specs/T-55-availability-week-grid.md）。名前は「11/25（水） 夜 …」（時間帯の部分は行の今の名前。T-41）で始まり、
 * 続きに状態（ここ暇・くり返しのここ暇・カレンダーの空き）と押すと何が起きるかが入る
 */
export const availabilityCell = (page: Page, date: string, preset: string) =>
  page.getByRole("button", { name: new RegExp(`^${dateLabel(date)} ${preset} `) });

/** ここ暇タブの週の帯で、その日付と時間帯のマスを押して作る（今日から7日より先なら「次の7日」に進む） */
/** preset は行の今の名前（「夜」「4限のあと」など。T-41） */
export async function addAvailability(page: Page, date: string, preset = "夜") {
  await page.goto("/availability");
  const cell = availabilityCell(page, date, preset);
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Tokyo" }).format(new Date());
  if (Date.parse(date) - Date.parse(today) >= 7 * 24 * 60 * 60 * 1000) await page.getByRole("button", { name: "次の7日 ›" }).click();
  await expect(cell).toHaveAttribute("aria-pressed", "false");
  await expect(cell).toBeEnabled();
  await cell.click();
  // 作れたら下に「…をここ暇にしました」と「取り消す」が出る
  await expect(page.getByText(`${dateLabel(date)} ${preset}をここ暇にしました`)).toBeVisible();
  await expect(cell).toHaveAccessibleName(/ ここ暇 \d/);
}

/** inviter の招待リンクから invitee が友達になる */
export async function befriend(inviter: E2EUser, invitee: E2EUser) {
  const url = await createInviteUrl(inviter.page);
  await invitee.page.goto(url);
  await invitee.page.getByRole("button", { name: "友達になる" }).click();
  await expect(friendList(invitee.page).getByRole("link", { name: inviter.displayName, exact: true })).toBeVisible();
}

export const test = base.extend<{ loggedInPage: Page }>({
  /** 既定のページにも、シートの動きを待つ設定を付ける */
  page: async ({ page }, use) => {
    await waitForSheetMotion(page);
    await use(page);
  },
  /** ユーザーAとしてログイン済みのページ。名前の画面（docs/specs/T-31-display-name-first-step.md）を通らないよう表示名を付ける */
  loggedInPage: async ({ context, page }, use) => {
    await loginAs(context, "a", uniqueName("A"));
    await use(page);
  },
});

export { expect };

/**
 * 誘い・募集の作成の日付（docs/specs/T-66-invites-and-form.md「6.」）。「ほかの日」を押して日付の入力欄に入れる。
 * 明日なら「明日」のチップを押す（scope はシートなど）
 */
export async function fillDate(scope: Page | Locator, date: string) {
  const tomorrow = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Tokyo" }).format(new Date(Date.now() + 24 * 60 * 60 * 1000));
  if (date === tomorrow) {
    await scope.getByRole("button", { name: "明日", exact: true }).click();
    return;
  }
  await scope.getByRole("button", { name: "ほかの日", exact: true }).click();
  await scope.getByLabel("ほかの日の日付").fill(date);
}

/** 畳まれているエリア・ひとこと・リンクを開く（値が入って開いたときは何もしない） */
export async function openExtras(scope: Page | Locator) {
  const more = scope.getByRole("button", { name: "＋ 場所やひとことを足す" });
  if (await more.isVisible()) await more.click();
}

/** 誘いタブの「届いた」（届いた誘いと受け取った募集。docs/specs/T-66-invites-and-form.md「1.」）で、text を含むカード */
export function receivedCard(page: Page, text: string) {
  return page.getByRole("main").getByRole("link").filter({ hasText: text });
}
