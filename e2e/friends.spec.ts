import { createInviteUrl, expect, friendList, loginAs, newPage, newUser, sheet, test, uniqueName } from "./fixtures";

// T-02 友達と招待リンク（docs/specs/T-02-friends.md「E2Eテスト」）
// 相手を見分けるため、テスト用ユーザーに一意な表示名を付ける

test("友達が0人なら「みんな」は「友達にリンクを送る（LINEなど）」と「ここどう？とリンクで誘う」だけで、主のボタンで招待リンクの発行のシートが開く", async ({ browser }) => {
  // docs/specs/T-34-kokodou-entry.md「E2Eテスト」・T-93 決めたこと6（#348 R2）。招待リンクを作れるよう、表示名つきのユーザーにする
  const { page } = await newUser(browser, "A");
  await page.goto("/");
  await expect(page.getByText("まずは1人だけ、暇を共有してみよう")).toBeVisible();
  await expect(page.getByRole("link", { name: "暇な人いる？と募る" })).toHaveCount(0);
  await expect(page.getByRole("region", { name: "誰を誘う？" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "ここどう？とリンクで誘う" })).toHaveAttribute("href", "/invites/new?link=1");
  await page.getByRole("button", { name: "友達にリンクを送る（LINEなど）" }).click();
  // 開くと既定で1本作り、すぐ送れる（docs/specs/T-65-review-small-fixes.md「4.」）
  const dialog = sheet(page, "招待リンクを作る");
  await expect(dialog.getByLabel("招待リンクのURL")).toHaveValue(/\/invite#t=/);
  await expect(dialog.getByText("3日間・5人まで使えます")).toBeVisible();
  // 閉じても作り直せることを伝える（docs/specs/T-94-invite-share-preview.md 決めたこと7）
  await expect(dialog.getByText("あとで作り直せます。")).toBeVisible();
});

// T-65 招待リンクを1タップで送る・友達が1人の「みんな」（docs/specs/T-65-review-small-fixes.md「E2Eテスト」）
test("「設定を変える」で1人にして作り直したリンクで友達になれる。前のリンクは使えなくなる", async ({ browser }) => {
  const a = await newUser(browser, "A");
  const b = await newUser(browser, "B");
  const c = await newUser(browser, "C");
  const first = await createInviteUrl(a.page);
  const dialog = sheet(a.page, "招待リンクを作る");
  await dialog.getByRole("button", { name: "設定を変える" }).click();
  await dialog.getByLabel("使える人数").selectOption("1");
  await dialog.getByRole("button", { name: "この設定で作り直す" }).click();
  await expect(dialog.getByText("3日間・1人まで使えます")).toBeVisible();
  const field = dialog.getByLabel("招待リンクのURL");
  await expect(field).not.toHaveValue(first);
  const remade = await field.inputValue();
  expect(remade).toMatch(/\/invite#t=/);

  await b.page.goto(remade);
  await b.page.getByRole("button", { name: "友達になる" }).click();
  await expect(friendList(b.page).getByRole("link", { name: a.displayName, exact: true })).toBeVisible();

  await c.page.goto(first);
  await expect(c.page.getByText(/このリンクは使えません/)).toBeVisible();
});

test("友達が1人の「みんな」は「暇な人いる？と募る」の代わりに「友達を招待する」。2人目と友達になると募るボタンに替わる", async ({ browser }) => {
  const a = await newUser(browser, "A");
  const b = await newUser(browser, "B");
  const c = await newUser(browser, "C");
  const url = await createInviteUrl(a.page);
  await b.page.goto(url);
  await b.page.getByRole("button", { name: "友達になる" }).click();
  await expect(friendList(b.page).getByRole("link", { name: a.displayName, exact: true })).toBeVisible();

  await a.page.goto("/");
  await expect(a.page.getByRole("region", { name: "誰を誘う？" }).getByRole("link", { name: new RegExp(`^${b.displayName}\\s?を誘う$`) })).toBeVisible();
  await expect(a.page.getByRole("link", { name: "暇な人いる？と募る" })).toHaveCount(0);
  await a.page.getByRole("button", { name: "友達を招待する" }).click();
  const dialog = sheet(a.page, "招待リンクを作る");
  const field = dialog.getByLabel("招待リンクのURL");
  await expect(field).toHaveValue(/\/invite#t=/);
  const second = await field.inputValue();

  await c.page.goto(second);
  await c.page.getByRole("button", { name: "友達になる" }).click();
  await expect(friendList(c.page).getByRole("link", { name: a.displayName, exact: true })).toBeVisible();

  await a.page.goto("/");
  await expect(a.page.getByRole("link", { name: "暇な人いる？と募る" })).toBeVisible();
  await expect(a.page.getByRole("button", { name: "友達を招待する" })).toHaveCount(0);
});

test("リンクを開いて「友達になる」と、双方の友達一覧に相手が出る", async ({ browser }) => {
  const a = await newUser(browser, "A");
  const b = await newUser(browser, "B");
  const url = await createInviteUrl(a.page);

  await b.page.goto(url);
  await expect(b.page.getByText(a.displayName)).toBeVisible();
  await b.page.getByRole("button", { name: "友達になる" }).click();
  await expect(b.page).toHaveURL(/\/friends$/);
  await expect(friendList(b.page).getByRole("link", { name: a.displayName, exact: true })).toBeVisible();

  await a.page.reload();
  await expect(friendList(a.page).getByRole("link", { name: b.displayName, exact: true })).toBeVisible();
});

// T-80 ゲストページ（docs/specs/T-80-guest-preview.md「E2Eテスト」）：ログインの前に中身と見本を見せ、「私もひま」を押してからログインを求める
// 未ログインの主ボタンは「私もひま」（docs/specs/T-123-invite-zero-friend.md 決めたこと4）
test("未ログインでリンクを開くと、発行者の名前と見本が出て、「私もひま」を押すとログインを求められる。ログイン後に /invite を開くと友達になれる", async ({ browser }) => {
  const a = await newUser(browser, "A");
  const url = await createInviteUrl(a.page);

  const context = await browser.newContext();
  const page = await newPage(context);
  await page.goto(url);
  await expect(page.getByText(a.displayName)).toBeVisible();
  await expect(page.getByRole("region", { name: "ここ暇の見本" })).toBeVisible();
  await expect(page.getByRole("link", { name: /でログイン$/ })).toHaveCount(0);
  // URLからトークンが消えている
  expect(new URL(page.url()).hash).toBe("");
  await expect(page.getByRole("button", { name: "友達になる" })).toHaveCount(0);
  await page.getByRole("button", { name: "私もひま" }).click();
  await expect(page.getByText("友達になるには、ログインしてください。")).toBeVisible();
  await expect(page.getByRole("link", { name: "Googleでログイン" })).toBeVisible();

  // 同じブラウザでログインする（招待Cookieが残っている）。押した反応は持ち越さないので、まだ友達ではない
  const c = uniqueName("C");
  await loginAs(context, "c", c);
  await page.goto("/invite");
  await expect(page.getByText(a.displayName)).toBeVisible();
  await expect(page.getByRole("button", { name: "友達になる" })).toBeVisible();
  await expect(page.getByRole("region", { name: "ここ暇の見本" })).toHaveCount(0);
  await a.page.goto("/friends");
  await expect(a.page.getByText("まだ友達はいません")).toBeVisible();

  await page.getByRole("button", { name: "友達になる" }).click();
  await expect(friendList(page).getByRole("link", { name: a.displayName, exact: true })).toBeVisible();
  await a.page.reload();
  await expect(friendList(a.page).getByRole("link", { name: c, exact: true })).toBeVisible();
});

// T-31 表示名を最初のログインで必須にし、友達になった直後の1画面を出す（docs/specs/T-31-display-name-first-step.md「E2Eテスト」）
test("名前のないユーザーが招待を開くと、名前を入れて「これで友達になる」→ 直後の画面でここ暇を1つ出す → 友達一覧に発行者が出る", async ({ browser }) => {
  const a = await newUser(browser, "A");
  const url = await createInviteUrl(a.page);

  const context = await browser.newContext();
  const page = await newPage(context);
  await page.goto(url);
  await expect(page.getByText(a.displayName)).toBeVisible();
  // 表示名のないテスト用ユーザーでログインする（招待Cookieが残っている）
  await loginAs(context, "n");
  await page.goto("/invite");
  await expect(page.getByText(a.displayName)).toBeVisible();
  await expect(page.getByRole("button", { name: "友達になる", exact: true })).toHaveCount(0);
  const name = uniqueName("N");
  await page.getByLabel("あなたの表示名").fill(name);
  await page.getByRole("button", { name: "これで友達になる" }).click();

  await expect(page).toHaveURL(/\/welcome$/);
  await expect(page.getByRole("heading", { name: "友達になりました" })).toBeVisible();
  // 今日のプリセットがすべて終わっていれば明日になる。押せる最初のチップを押す
  await page.getByRole("button", { name: /^(昼|夕方|夜) ?\d/, disabled: false }).first().click();
  await expect(page.getByText("出しました")).toBeVisible();
  await page.getByRole("button", { name: "友達の一覧へ" }).click();
  await expect(page).toHaveURL(/\/friends$/);
  await expect(friendList(page).getByRole("link", { name: a.displayName, exact: true })).toBeVisible();

  // 発行者の友達一覧には、入れた名前が出る（「名前未設定の友達」にならない）
  await a.page.keyboard.press("Escape");
  await a.page.reload();
  await expect(friendList(a.page).getByRole("link", { name: name, exact: true })).toBeVisible();
  await context.close();
});

// T-93 最初の一歩（docs/specs/T-93-first-step.md「E2Eテスト」。ここ暇を出したらシートが開くのは T-129）
test("名前のないユーザーでアプリを開くと名前の画面が出て、決めると最初の一歩。ここ暇を1つ出し、招待リンクを作り、「みんな」へ進める", async ({ browser }) => {
  const context = await browser.newContext();
  const page = await newPage(context);
  await loginAs(context, "n");
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "表示名を決めてください" })).toBeVisible();
  const name = uniqueName("N");
  await page.getByLabel("表示名").fill(name);
  await page.getByRole("button", { name: "これで始める" }).click();
  await expect(page.getByRole("heading", { name: `${name}さん、ようこそ`, level: 1 })).toBeVisible();
  await expect(page).toHaveURL(/\/start$/);
  await expect(page.getByRole("heading", { name: "お知らせを受け取る" })).toHaveCount(0);

  // ここ暇を1つ出す（終わっていない最初の時間帯）
  const one = page.getByRole("region", { name: /のここ暇を1つ出す$/ });
  const chip = one.getByRole("button", { disabled: false }).first();
  const [, start, end] = /(\d{2}:\d{2})〜(\d{2}:\d{2})/.exec((await chip.textContent()) ?? "") ?? [];
  await chip.click();
  await expect(page.getByText("出しました")).toBeVisible();

  // ここ暇を出せたら、発行のシートがそのまま開いて1本作る（docs/specs/T-129-start-invite-sheet.md 決めたこと1）
  const dialog = sheet(page, "招待リンクを作る");
  await expect(dialog.getByLabel("招待リンクのURL")).toHaveValue(/\/invite#t=/);
  // 出したばかりのここ暇の時間が、送る文と「LINEで送る」の本文の先頭に入る（docs/specs/T-123-invite-zero-friend.md「振る舞い」）
  const fixed = "暇な時間だけ見せ合えるアプリ入れてみた。予定の中身は見えないよ。ここから友達になれる↓";
  const timed = new RegExp(`^(?:今${end}までひま。|(?:今日|明日)${start}〜${end}、ひま。)${fixed}$`);
  const sent = dialog.getByText(/ひま。暇な時間だけ見せ合えるアプリ入れてみた/);
  await expect(sent).toHaveText(timed);
  const href = (await dialog.getByRole("link", { name: "LINEで送る" }).getAttribute("href")) ?? "";
  const [lineLead] = decodeURIComponent(href.slice("https://line.me/R/share?text=".length)).split("\n");
  expect(lineLead).toBe(await sent.textContent());
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  // 閉じたあとは自動で開き直さず、ボタンで開き直せる
  await page.getByRole("button", { name: "友達にリンクを送る（LINEなど）" }).click();
  await expect(dialog.getByLabel("招待リンクのURL")).toHaveValue(/\/invite#t=/);
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);

  await page.getByRole("button", { name: "「みんな」へ" }).click();
  await expect(page.getByRole("heading", { name: "みんな" })).toBeVisible();
  await expect(page.getByText("まずは1人だけ、暇を共有してみよう")).toBeVisible();
  await context.close();
});

test("無効化したリンクを開くと「このリンクは使えません」が表示される", async ({ browser }) => {
  const a = await newUser(browser, "A");
  const b = await newUser(browser, "B");
  const url = await createInviteUrl(a.page);
  // 作ったリンクは友達タブの「有効な招待リンク」から無効にする
  await a.page.keyboard.press("Escape");
  await a.page.getByRole("button", { name: "無効にする" }).click();
  await expect(a.page.getByRole("button", { name: "無効にする" })).toHaveCount(0);

  await b.page.goto(url);
  await expect(b.page.getByText(/このリンクは使えません/)).toBeVisible();
  await expect(b.page.getByRole("button", { name: "友達になる" })).toHaveCount(0);
});

test("友達を解除すると、双方の一覧から消える", async ({ browser }) => {
  const a = await newUser(browser, "A");
  const b = await newUser(browser, "B");
  const url = await createInviteUrl(a.page);
  await b.page.goto(url);
  await b.page.getByRole("button", { name: "友達になる" }).click();
  await expect(friendList(b.page).getByRole("link", { name: a.displayName, exact: true })).toBeVisible();

  // 解除は友達の詳細（シート）の「…」から。確認は1回だけ（T-33）
  await a.page.goto("/friends");
  await friendList(a.page).getByRole("link", { name: b.displayName }).click();
  await a.page.getByRole("button", { name: `${b.displayName}さんへの操作` }).click();
  await a.page.getByRole("button", { name: "友達を解除" }).click();
  await a.page.getByRole("button", { name: `${b.displayName}さんとの友達を解除する` }).click();
  // 解除が終わるまでは、メニューの「戻る」（メニューに戻るだけ）が同じ名前で出ている。終わった知らせを待ってから押す
  const done = a.page.getByRole("status").filter({ hasText: "友達を解除しました。" });
  await expect(done).toBeVisible();
  await done.getByRole("button", { name: "戻る" }).click();
  await expect(a.page).toHaveURL(/\/friends$/);
  await expect(a.page.getByText("まだ友達はいません")).toBeVisible();

  await b.page.reload();
  await expect(b.page.getByText("まだ友達はいません")).toBeVisible();
});

// T-28 LINEで送る（docs/specs/T-28-line-share.md「E2Eテスト」）
// T-123（docs/specs/T-123-invite-zero-friend.md「E2Eテスト」）：ここ暇を出していなければ、シートの「送る文」も本文の1行目も固定の文
test("招待リンクの「LINEで送る」は、openExternalBrowser 付きの招待リンクを本文に持つ（LINEは開かない）。シートに同じ送る文が出る", async ({ browser }) => {
  const a = await newUser(browser, "A");
  const url = await createInviteUrl(a.page);
  const lead1 = "暇な時間だけ見せ合えるアプリ入れてみた。予定の中身は見えないよ。ここから友達になれる↓";
  const dialog = sheet(a.page, "招待リンクを作る");
  await expect(dialog.getByText("送る文")).toBeVisible();
  await expect(dialog.getByText(lead1, { exact: true })).toBeVisible();

  const href = (await a.page.getByRole("link", { name: "LINEで送る" }).getAttribute("href")) ?? "";
  const prefix = "https://line.me/R/share?text=";
  expect(href.startsWith(prefix)).toBe(true);
  const [lead, shared] = decodeURIComponent(href.slice(prefix.length)).split("\n");
  // 本文の固定の文（docs/specs/T-94-invite-share-preview.md 決めたこと4）
  expect(lead).toBe(lead1);
  const expected = new URL(url);
  expected.searchParams.set("openExternalBrowser", "1");
  expect(shared).toBe(expected.toString());
});

test("LINEのアプリ内ブラウザで招待リンクを開くと、発行者の名前と「ブラウザで開き直す」が出る", async ({ browser }) => {
  const a = await newUser(browser, "A");
  const url = await createInviteUrl(a.page);
  const token = new URLSearchParams(new URL(url).hash.slice(1)).get("t");

  const context = await browser.newContext({
    userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Safari Line/15.2.0",
  });
  const page = await newPage(context);
  await page.goto(url);
  await expect(page.getByText(a.displayName)).toBeVisible();
  // 帯とログインのボタンは「私もひま」を押してから出る（T-80「2.」・T-123 決めたこと4）
  await page.getByRole("button", { name: "私もひま" }).click();
  await expect(page.getByRole("link", { name: "ブラウザで開き直す" })).toHaveAttribute(
    "href",
    `/invite?openExternalBrowser=1#t=${token}`,
  );
  // LINE の中でもそのままログインできる「LINEでログイン」を最初に出す（T-32）
  await expect(page.getByRole("link", { name: /でログイン$/ }).first()).toHaveText("LINEでログイン");
  // URLからはトークンが消えている
  expect(new URL(page.url()).hash).toBe("");
  await context.close();
});
