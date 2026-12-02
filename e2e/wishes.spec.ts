import { befriend, expect, newUser, sheet, test } from "./fixtures";

// T-22 行きたいリスト（docs/specs/T-22-wishlist.md「E2Eテスト」）。置くシートのお店の欄は T-76

function tomorrow() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Tokyo" }).format(new Date(Date.now() + 24 * 60 * 60 * 1000));
}

test("Aが行きたいを置く（Cを外す）→ Bの「みんな」に出てCには出ない → Bが「ここで誘う」→ 宛先がAで、ひとこととリンク入りの誘いを送れる", async ({
  browser,
}) => {
  const a = await newUser(browser, "A");
  const b = await newUser(browser, "B");
  const c = await newUser(browser, "C");
  await befriend(a, b);
  await befriend(a, c);
  const message = `ラーメン行きたい ${crypto.randomUUID().slice(0, 4)}`;

  await a.page.goto("/availability");
  await a.page.getByRole("button", { name: "＋ 行きたいを置く" }).click();
  const add = sheet(a.page, "行きたいを置く");
  await add.getByLabel("ひとこと").fill(message);
  // お店の欄（T-76）。AIで探さずに URL を貼る
  await add.getByRole("button", { name: "URLを貼る" }).click();
  await add.getByLabel("リンク（任意）").fill("https://ramen.example.com/shop");
  await add.getByRole("button", { name: "外す人を選ぶ" }).click();
  await add.getByRole("checkbox", { name: c.displayName }).uncheck();
  await add.getByRole("button", { name: "置く", exact: true }).click();
  await expect(a.page.getByRole("list", { name: "自分の行きたい" }).getByText(message)).toBeVisible();

  // 外された C の「みんな」には出ない（友達の行きたいの応答を受け取ってから確かめる）
  const loaded = c.page.waitForResponse((r) => r.url().includes("/api/v1/friend-wishes") && r.ok());
  await c.page.goto("/");
  await loaded;
  await expect(c.page.getByRole("list", { name: "友達の行きたい" })).toHaveCount(0);
  await expect(c.page.getByText(message)).toHaveCount(0);

  await b.page.goto("/");
  const friendWishes = b.page.getByRole("list", { name: "友達の行きたい" });
  await expect(friendWishes.getByText(message)).toBeVisible();
  await friendWishes.getByRole("link", { name: "ここで誘う" }).click();

  await expect(b.page.getByLabel("ひとこと（任意）")).toHaveValue(message);
  await expect(b.page.getByLabel("リンク（任意）")).toHaveValue("https://ramen.example.com/shop");
  await expect(b.page.getByLabel("相手")).toHaveValue(/.+/);
  await expect(b.page.getByLabel("相手").locator("option:checked")).toHaveText(a.displayName);
  await b.page.getByLabel("日付").fill(tomorrow());
  await b.page.getByLabel("開始", { exact: true }).fill("12:00");
  await b.page.getByLabel("終了", { exact: true }).fill("14:00");
  await b.page.getByRole("button", { name: "誘う", exact: true }).click();
  await expect(b.page).toHaveURL(/\/invites\/[0-9a-f-]+$/);
  await expect(sheet(b.page).getByText(message)).toBeVisible();
});

// T-76 行きたいの「お店をつなぐ」（docs/specs/T-76-wish-connect-place.md「E2Eテスト」）。Claude は偽の実装（apps/api/src/e2e/claude.ts）
test("置くシートでひとことから「探す」→ お店が出る（検索の結果にない URL のお店は出ない）→ 選ぶとリンクとエリアが入る →「置く」", async ({
  browser,
}) => {
  const a = await newUser(browser, "A");
  const message = `渋谷でつけ麺行きたい ${crypto.randomUUID().slice(0, 4)}`;
  await a.page.goto("/availability");
  await expect(a.page.getByRole("button", { name: "AIでお店を探す" })).toHaveCount(0);
  await a.page.getByRole("button", { name: "＋ 行きたいを置く" }).click();
  const add = sheet(a.page, "行きたいを置く");
  await add.getByLabel("ひとこと").fill(message);
  await add.getByRole("button", { name: "探す", exact: true }).click();

  const list = add.getByRole("list", { name: "どのお店？" });
  await expect(list.getByRole("button", { name: /をつなぐ/ })).toHaveCount(3);
  await expect(list.getByText("幻の店")).toHaveCount(0);
  // ドメインは名前ではなく説明として読む（T-47「4.」）
  await expect(list.getByRole("button", { name: "らーめん灯をつなぐ（ラーメン）" })).toHaveAccessibleDescription(/ogp\.e2e\.invalid/);
  await list.getByRole("button", { name: "E2E のお店をつなぐ（つけ麺・渋谷駅）" }).click();

  await expect(add.getByRole("link", { name: "E2E のお店" })).toHaveAttribute("href", "https://ogp.e2e.invalid/page");
  // エリアが空だったので、お店の最寄り駅が入る。ひとことは変わらない
  await expect(add.getByLabel("エリア（任意）")).toHaveValue("渋谷駅");
  await expect(add.getByLabel("ひとこと")).toHaveValue(message);
  await add.getByRole("button", { name: "置く", exact: true }).click();
  const card = a.page.getByRole("list", { name: "自分の行きたい" }).getByRole("listitem").filter({ hasText: message });
  await expect(card).toBeVisible();
  await expect(card.getByText("エリア：渋谷駅")).toBeVisible();
  await expect(card.getByRole("link", { name: /ogp\.e2e\.invalid/ })).toBeVisible();
});

test("見つからないひとことで探すと、静かな「お店が見つかりませんでした」が出て、ひとことだけで置ける", async ({ browser }) => {
  const a = await newUser(browser, "A");
  const message = `__empty__ ${crypto.randomUUID().slice(0, 4)}`;
  await a.page.goto("/availability");
  await a.page.getByRole("button", { name: "＋ 行きたいを置く" }).click();
  const add = sheet(a.page, "行きたいを置く");
  await add.getByLabel("ひとこと").fill(message);
  await add.getByRole("button", { name: "探す", exact: true }).click();
  await expect(add.getByText("お店が見つかりませんでした")).toBeVisible();
  await expect(add.getByText("探せる回数には数えません")).toBeVisible();
  await add.getByRole("button", { name: "置く", exact: true }).click();
  await expect(a.page.getByRole("list", { name: "自分の行きたい" }).getByText(message)).toBeVisible();
});
