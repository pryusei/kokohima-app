import { expect, test } from "./fixtures";

test("ログイン済みでアプリを開くとホーム（みんな）になり、再読み込みしても続く", { tag: "@iphone" }, async ({ loggedInPage: page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "みんな" })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("heading", { name: "みんな" })).toBeVisible();
});

test("ログイン中、localStorage・sessionStorage にアクセストークンがない", { tag: "@iphone" }, async ({ loggedInPage: page }) => {
  const tokens: string[] = [];
  page.on("response", async (res) => {
    if (res.url().endsWith("/api/v1/auth/refresh") && res.ok()) {
      tokens.push(((await res.json()) as { accessToken: string }).accessToken);
    }
  });
  // 応答の中身を読み終える前に見出しが出ることがあるので、更新の応答を待ってから確かめる
  const refreshed = page.waitForResponse((res) => res.url().endsWith("/api/v1/auth/refresh") && res.ok());
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "みんな" })).toBeVisible();
  tokens.push(((await (await refreshed).json()) as { accessToken: string }).accessToken);
  expect(tokens.length).toBeGreaterThan(0);
  const stored = await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }));
  for (const token of tokens) expect(stored).not.toContain(token);
});

test("ヘッダーの自分のアイコン → 設定 → アカウントからログアウトするとログイン画面になり、再読み込みしてもログアウトのまま", async ({
  loggedInPage: page,
}) => {
  // 設定はスマホの幅ではヘッダーの自分のアイコンから開く（docs/specs/T-62-ui-polish.md「U-13」）
  await page.goto("/");
  await page.getByRole("banner").getByRole("link", { name: "設定" }).click();
  await page.getByRole("link", { name: /^アカウント/ }).click();
  await expect(page.getByRole("heading", { name: "アカウント", level: 1 })).toBeVisible();
  await page.getByRole("button", { name: "ログアウト", exact: true }).click();
  await expect(page.getByRole("link", { name: "Googleでログイン" })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("link", { name: "Googleでログイン" })).toBeVisible();
});

test("アカウントの「すべての端末からログアウト」は確認のシートを挟み、「やめる」では何もしない。確かめるとログイン画面になり、再読み込みしてもログアウトのまま（docs/specs/T-113-settings-gaps.md「4.」）", async ({
  loggedInPage: page,
}) => {
  await page.goto("/settings/account");
  await expect(page.getByRole("heading", { name: "アカウント", level: 1 })).toBeVisible();
  const confirm = page.getByRole("dialog", { name: "すべての端末からログアウトの確認" });
  await page.getByRole("button", { name: "すべての端末からログアウト" }).click();
  await expect(confirm.getByText("作った招待リンク・グループのリンクと、返事待ちの誘いのリンクも使えなくなります。友達はそのままです。")).toBeVisible();
  await confirm.getByRole("button", { name: "やめる" }).click();
  await expect(confirm).toBeHidden();
  // やめたので、ログインは続いている
  await page.reload();
  await expect(page.getByRole("heading", { name: "アカウント", level: 1 })).toBeVisible();
  await page.getByRole("button", { name: "すべての端末からログアウト" }).click();
  await confirm.getByRole("button", { name: "すべての端末からログアウト" }).click();
  await expect(page.getByRole("link", { name: "Googleでログイン" })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("link", { name: "Googleでログイン" })).toBeVisible();
});

test("未ログインで / を開くとログイン画面になる", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("link", { name: "Googleでログイン" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Appleでログイン" })).toBeVisible();
  await expect(page).toHaveURL(/\/login$/);
});

// LINE ログイン（docs/specs/T-32-line-login.md「E2Eテスト」）。LINE は偽物（E2E のエントリの /__e2e__/line/authorize）
test("ログイン画面の最初のボタンは「LINEでログイン」。押すと名前の画面になり、決めると「みんな」が開き、再読み込みしても続く", async ({ page }) => {
  await page.goto("/login");
  const buttons = page.getByRole("link", { name: /でログイン$/ });
  await expect(buttons.first()).toHaveText("LINEでログイン");
  await expect(buttons.nth(1)).toHaveText("Googleでログイン");
  // 描かれた色が LINE の決まり（地 #06C755、文字は白）になっている（クラスが重なって副ボタンの白に負けない）
  await expect(buttons.first()).toHaveCSS("background-color", "rgb(6, 199, 85)");
  await expect(buttons.first()).toHaveCSS("color", "rgb(255, 255, 255)");
  // LINE の認可画面へ、state・nonce・PKCE（S256）・scope=openid つきで移る
  const authorize = page.waitForRequest((req) => req.url().includes("/__e2e__/line/authorize"));
  await buttons.first().click();
  const url = new URL((await authorize).url());
  expect(url.searchParams.get("scope")).toBe("openid");
  expect(url.searchParams.get("code_challenge_method")).toBe("S256");
  expect(url.searchParams.get("state")).toBeTruthy();
  expect(url.searchParams.get("nonce")).toBeTruthy();
  // メールアドレスも名前も受け取らないので、名前の画面（T-31）で決める
  await expect(page.getByRole("heading", { name: "表示名を決めてください" })).toBeVisible();
  await page.getByLabel("表示名").fill(`L${crypto.randomUUID().slice(0, 6)}`);
  await page.getByRole("button", { name: "これで始める" }).click();
  // 名前を決めた直後は最初の一歩（docs/specs/T-93-first-step.md）。「みんな」へ進み、読み直してもログインしたまま
  await expect(page.getByRole("heading", { name: /さん、ようこそ$/, level: 1 })).toBeVisible();
  await page.getByRole("button", { name: "「みんな」へ" }).click();
  await expect(page.getByRole("heading", { name: "みんな" })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("heading", { name: "みんな" })).toBeVisible();
});

for (const name of ["プライバシー ポリシー", "利用規約"]) {
  test(`未ログインで、ログイン画面から「${name}」を開き、「戻る」でログイン画面に戻る`, async ({ page }) => {
    // docs/specs/T-19-privacy-terms.md「E2Eテスト」
    await page.goto("/login");
    await expect(page.getByText("続けると利用規約とプライバシー ポリシーに同意したことになります")).toBeVisible();
    await page.getByRole("link", { name, exact: true }).click();
    await expect(page.getByRole("heading", { name, level: 1 })).toBeVisible();
    await expect(page).toHaveTitle(`${name}｜ここ暇`);
    await page.getByRole("button", { name: "戻る" }).click();
    await expect(page.getByRole("link", { name: "Googleでログイン" })).toBeVisible();
    await expect(page).toHaveURL(/\/login$/);
    // 前の画面（ログイン）の題に戻る（docs/specs/T-47-a11y.md「4.」）
    await expect(page).toHaveTitle("ログイン｜ここ暇");
  });
}
