import { expect, friendList, loginAs, newUser, sheet, test, uniqueName, type E2EUser } from "./fixtures";
import type { Page } from "@playwright/test";

// T-38 グループのリンク（docs/specs/T-38-ring-link.md「E2Eテスト」。画面の言葉と /group は T-68）。WebKit（@iphone）では回さない
// 相手を見分けるため、テスト用ユーザーに一意な表示名を付ける

async function createRingUrl(page: Page, name: string) {
  await page.goto("/friends");
  await page.getByRole("button", { name: "グループのリンクを作る" }).click();
  const dialog = sheet(page, "グループのリンクを作る");
  await dialog.getByLabel("グループの名前").fill(name);
  await dialog.getByRole("button", { name: "リンクを作る" }).click();
  const url = await dialog.getByLabel("グループのリンクのURL").inputValue();
  expect(url).toMatch(/\/group#t=/);
  return url;
}

/** グループのリンクを開いて、uncheck の人のチェックを外して入る */
async function joinRing(user: E2EUser, url: string, uncheck: string[] = []) {
  await user.page.goto(url);
  await expect(user.page.getByRole("button", { name: "グループに入る" })).toBeVisible();
  for (const name of uncheck) await user.page.getByRole("list", { name: "グループの人" }).getByRole("checkbox", { name: new RegExp(name) }).uncheck();
  await user.page.getByRole("button", { name: "グループに入る" }).click();
  await expect(user.page).toHaveURL(/\/friends$/);
}

async function expectFriends(user: E2EUser, present: E2EUser[], absent: E2EUser[] = []) {
  await user.page.goto("/friends");
  const list = friendList(user.page);
  for (const p of present) await expect(list.getByRole("link", { name: p.displayName, exact: true })).toBeVisible();
  for (const p of absent) await expect(list.getByRole("link", { name: p.displayName, exact: true })).toHaveCount(0);
}

test("グループのリンクで入った人どうしが友達になり、チェックを外した人・外された人とは友達でなくなり、止めると誰も入れない", async ({ browser }) => {
  const ringName = uniqueName("グループ");
  const a = await newUser(browser, "A");
  const b = await newUser(browser, "B");
  const c = await newUser(browser, "C");
  const d = await newUser(browser, "D");
  const url = await createRingUrl(a.page, ringName);

  // B が入る（まだグループの人がいなくても、スイッチとその下の1行が出る。オンのまま入る）
  await b.page.goto(url);
  await expect(b.page.getByRole("heading", { name: ringName })).toBeVisible();
  await expect(b.page.getByRole("switch", { name: /このグループの人と友達になる/ })).toBeChecked();
  await expect(b.page.getByText("オンで入ると、このリンクを開いた人に、あなたの名前とアイコンが見えます。")).toBeVisible();
  await b.page.getByRole("button", { name: "グループに入る" }).click();
  await expect(b.page).toHaveURL(/\/friends$/);

  // C が開くと A と B が並び、すべてチェックのまま入る
  await c.page.goto(url);
  await expect(c.page.getByRole("list", { name: "作った人" }).getByText(a.displayName)).toBeVisible();
  await expect(c.page.getByRole("list", { name: "グループの人" }).getByRole("checkbox", { name: new RegExp(b.displayName) })).toBeChecked();
  await c.page.getByRole("button", { name: "グループに入る" }).click();
  await expect(c.page).toHaveURL(/\/friends$/);

  await expectFriends(a, [b, c]);
  await expectFriends(b, [a, c]);
  await expectFriends(c, [a, b]);

  // D が B のチェックを外して入る
  await joinRing(d, url, [b.displayName]);
  await expectFriends(d, [a, c], [b]);
  await expectFriends(b, [a, c], [d]);

  // ログインしていない E が開くと、グループの名前と A・B・C の名前が出て、ログインを求められる
  const eContext = await browser.newContext();
  const ePage = await eContext.newPage();
  await ePage.goto(url);
  await expect(ePage.getByRole("heading", { name: ringName })).toBeVisible();
  await expect(ePage.getByRole("list", { name: "作った人" }).getByText(a.displayName)).toBeVisible();
  for (const p of [b, c, d]) await expect(ePage.getByRole("list", { name: "グループの人" }).getByText(p.displayName)).toBeVisible();
  await expect(ePage.getByRole("link", { name: "Googleではじめる" })).toBeVisible();
  expect(new URL(ePage.url()).hash).toBe("");
  // テスト用ログインをして /group を開くと、Cookie が残っていて入れる
  const eName = uniqueName("E");
  await loginAs(eContext, "e", eName);
  await ePage.goto("/group");
  await ePage.getByRole("button", { name: "グループに入る" }).click();
  await expect(friendList(ePage).getByRole("link", { name: a.displayName, exact: true })).toBeVisible();
  await eContext.close();

  // A がグループの画面で D を外す
  await a.page.goto("/friends");
  await a.page.getByRole("list", { name: "グループ" }).getByRole("link", { name: new RegExp(ringName) }).click();
  const members = a.page.getByRole("list", { name: "グループの人" });
  await members.getByRole("button", { name: `${d.displayName}を外す` }).click();
  await members.getByRole("button", { name: "外す", exact: true }).click();
  await expect(a.page.getByText("外しました。")).toBeVisible();
  await expect(members.getByText(d.displayName)).toHaveCount(0);
  await expectFriends(d, [], [a, c]);
  await expectFriends(c, [a, b], [d]);
  // D が同じリンクを開くと使えない
  await d.page.goto(url);
  await expect(d.page.getByText("このリンクは使えません。作った人に新しいリンクをもらってください。")).toBeVisible();

  // A がリンクを止める → F が開くと使えない
  await a.page.goto("/friends");
  await a.page.getByRole("list", { name: "グループ" }).getByRole("link", { name: new RegExp(ringName) }).click();
  await a.page.getByRole("button", { name: "リンクを止める" }).click();
  await a.page.getByRole("button", { name: "止める", exact: true }).click();
  await expect(a.page.getByText("止めました。")).toBeVisible();
  const f = await newUser(browser, "F");
  await f.page.goto(url);
  await expect(f.page.getByText("このリンクは使えません。作った人に新しいリンクをもらってください。")).toBeVisible();
});

test("LINE の中のブラウザでグループのリンクを開くと「ブラウザで開き直す」が出る（トークンはフラグメントのまま）", async ({ browser }) => {
  const a = await newUser(browser, "A");
  const url = await createRingUrl(a.page, uniqueName("グループ"));
  const token = new URLSearchParams(new URL(url).hash.slice(1)).get("t");
  const context = await browser.newContext({
    userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Safari Line/15.2.0",
  });
  const page = await context.newPage();
  await page.goto(url);
  await expect(page.getByRole("list", { name: "作った人" }).getByText(a.displayName)).toBeVisible();
  await expect(page.getByRole("link", { name: "ブラウザで開き直す" })).toHaveAttribute("href", `/group?openExternalBrowser=1#t=${token}`);
  expect(new URL(page.url()).hash).toBe("");
  await context.close();
});

// T-89 グループに入り直しても、グループの中で解除した相手とは友達にならない（docs/specs/T-89-ring-rejoin-session.md「E2Eテスト」）
test("グループの中で友達を解除された人が、グループから抜けて同じリンクで入り直しても、解除した相手は一覧に出ず友達にならない", async ({ browser }) => {
  const ringName = uniqueName("グループ");
  const a = await newUser(browser, "A");
  const b = await newUser(browser, "B");
  const c = await newUser(browser, "C");
  const url = await createRingUrl(a.page, ringName);
  await joinRing(b, url);
  await joinRing(c, url);
  await expectFriends(c, [a, b]);

  // C が B を解除する（友達の詳細の「…」から）
  await friendList(c.page).getByRole("link", { name: b.displayName, exact: true }).click();
  await c.page.getByRole("button", { name: `${b.displayName}さんへの操作` }).click();
  await c.page.getByRole("button", { name: "友達を解除" }).click();
  await c.page.getByRole("button", { name: `${b.displayName}さんとの友達を解除する` }).click();
  await expect(c.page.getByRole("status").filter({ hasText: "友達を解除しました。" })).toBeVisible();

  // B がグループの画面で抜ける
  await b.page.goto("/friends");
  await b.page.getByRole("list", { name: "グループ" }).getByRole("link", { name: new RegExp(ringName) }).click();
  await b.page.getByRole("button", { name: "グループから抜ける" }).click();
  await b.page.getByRole("button", { name: "抜ける", exact: true }).click();
  await expect(b.page).toHaveURL(/\/friends$/);

  // B が同じリンクを開くと、作った人は出て、C は出ない
  await b.page.goto(url);
  await expect(b.page.getByRole("list", { name: "作った人" }).getByText(a.displayName)).toBeVisible();
  await expect(b.page.getByRole("button", { name: "グループに入る" })).toBeVisible();
  await expect(b.page.getByText(c.displayName)).toHaveCount(0);
  await b.page.getByRole("button", { name: "グループに入る" }).click();
  await expect(b.page).toHaveURL(/\/friends$/);

  await expectFriends(b, [a], [c]);
  await expectFriends(c, [a], [b]);
});
