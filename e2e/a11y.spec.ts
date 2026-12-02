import AxeBuilder from "@axe-core/playwright";
import type { BrowserContext, Page } from "@playwright/test";
import { addAvailability, befriend, expect, friendList, newUser, sheet, test } from "./fixtures";

// T-47 アクセシビリティ（docs/specs/T-47-a11y.md「7.」）：主な8画面で、ライトとダークの axe の違反が0件、
// 押せる部品が44px以上、画面の題が表のとおり。mobile（Chromium・幅390px）だけで回す（WebKit の印は付けない）

const TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

/** outbox を処理して、お知らせを届ける（notifications.spec.ts と同じ E2E の経路） */
async function deliver(context: BrowserContext) {
  const refreshed = await context.request.post("/api/v1/auth/refresh", { headers: { Origin: "http://localhost:5173" } });
  expect(refreshed.status()).toBe(200);
  const { accessToken } = (await refreshed.json()) as { accessToken: string };
  const res = await context.request.post("/__e2e__/outbox/drain", { headers: { Authorization: `Bearer ${accessToken}` } });
  expect(res.ok()).toBe(true);
}

function tomorrow() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Tokyo" }).format(new Date(Date.now() + 24 * 60 * 60 * 1000));
}

/** axe の違反が0件。重さで分けない。除くのは LINE のログインのボタンの color-contrast だけ（LINE の決まりの色。T-32「6.」） */
async function expectNoAxeViolations(page: Page, screen: string) {
  const results = await new AxeBuilder({ page }).withTags(TAGS).analyze();
  const violations = results.violations
    .map((v) => ({
      ...v,
      nodes: v.id === "color-contrast" ? v.nodes.filter((n) => !n.html.includes('data-provider="line-login"')) : v.nodes,
    }))
    .filter((v) => v.nodes.length > 0)
    .map((v) => `${v.id}（${v.impact}）: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`);
  expect.soft(violations, `${screen} の axe の違反`).toEqual([]);
}

/**
 * 見えている押せる部品（button・a[href]・input・select・textarea・スイッチを含む label）が、高さ・幅とも44px以上。
 * 文の中のリンク（段落や項目の文の一部の a）は除く（WCAG 2.5.8 の例外）。シートが開いていれば、シートの中だけを見る
 */
async function expectTargets44(page: Page, screen: string) {
  // evaluateAll の中はブラウザで動く（このファイルの型は Node だけなので、DOM の型の名前を書かない）
  const small = await page.locator('button, a[href], input, select, textarea, [role="switch"]').evaluateAll((els) => {
    const doc = els[0]?.ownerDocument;
    if (!doc) return [];
    const dialogs = doc.querySelectorAll('[role="dialog"]');
    const dialog = dialogs.length > 0 ? dialogs[dialogs.length - 1] : null;
    const TEXT_NODE = 3;
    const inSentence = (a: (typeof els)[number]) => {
      const parent = a.parentElement;
      if (!parent || !(parent.matches("p") || parent.matches("li"))) return false;
      return [...parent.childNodes].some((n) => n !== a && n.nodeType === TEXT_NODE && (n.textContent ?? "").trim() !== "");
    };
    const targets = new Set<(typeof els)[number]>();
    for (const el of els) {
      if (dialog && !dialog.contains(el)) continue;
      if (el.closest('[inert], [aria-hidden="true"]')) continue;
      if (el.matches("a") && inSentence(el)) continue;
      // スイッチ（見えないチェックボックス）は、それを含む label が押せる範囲
      targets.add(el.matches('[role="switch"]') ? (el.closest("label") ?? el) : el);
    }
    const out: string[] = [];
    for (const el of targets) {
      const r = el.getBoundingClientRect();
      const style = doc.defaultView!.getComputedStyle(el);
      // 見えないもの（sr-only の1pxなど）は除く
      if (r.width <= 1 || r.height <= 1 || style.visibility === "hidden" || style.display === "none") continue;
      // ここ暇の週の帯のマス（表の中のボタン）は、7列が幅375pxの画面に収まらないので、幅は24px以上（WCAG 2.5.8）、高さは44px以上（docs/specs/T-47-a11y.md「1.」）
      const minWidth = el.closest("td") ? 24 : 44;
      if (r.width < minWidth - 0.5 || r.height < 44 - 0.5) {
        const name = (el.getAttribute("aria-label") ?? el.textContent ?? "").trim().slice(0, 30);
        out.push(`${el.tagName.toLowerCase()}「${name}」 ${Math.round(r.width)}×${Math.round(r.height)}`);
      }
    }
    return out;
  });
  expect.soft(small, `${screen} の44pxに届かない部品`).toEqual([]);
}

async function check(page: Page, screen: string, title: string) {
  await expect.soft(page).toHaveTitle(title);
  await expectTargets44(page, screen);
  await expectNoAxeViolations(page, screen);
}

for (const colorScheme of ["light", "dark"] as const) {
  test(`主な8画面で、axe の違反が0件・押せる部品が44px以上・画面の題が表のとおり（${colorScheme}）`, async ({ browser }) => {
    test.slow();
    // 1. ログイン（未ログイン）
    const anon = await browser.newContext();
    const login = await anon.newPage();
    await login.emulateMedia({ colorScheme, reducedMotion: "reduce" });
    await login.goto("/login");
    await expect(login.getByRole("link", { name: "LINEでログイン" })).toBeVisible();
    await check(login, "ログイン", "ログイン｜ここ暇");
    await anon.close();

    // A と B は友達。B はあしたにここ暇を置き、A を誘う（A のお知らせに未読が付く）
    const a = await newUser(browser, "A");
    const b = await newUser(browser, "B");
    await befriend(a, b);
    for (const u of [a, b]) await u.page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
    await addAvailability(b.page, tomorrow());
    await b.page.goto("/friends");
    await friendList(b.page).getByRole("link", { name: a.displayName }).click();
    await sheet(b.page).getByRole("link", { name: "誘う", exact: true }).click();
    const create = sheet(b.page, "誘う");
    await create.getByLabel("日付").fill(tomorrow());
    await create.getByLabel("開始", { exact: true }).fill("10:00");
    await create.getByLabel("終了", { exact: true }).fill("12:00");
    await create.getByRole("button", { name: "誘う", exact: true }).click();
    await expect(sheet(b.page).getByText("返事待ち")).toBeVisible();

    const page = a.page;
    // 2. みんな（友達と空きあり）
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "みんな", level: 1 })).toBeVisible();
    await expect(page.getByText(b.displayName).first()).toBeVisible();
    await check(page, "みんな", "みんな｜ここ暇");

    // 3. ここ暇
    await page.goto("/availability");
    await expect(page.getByRole("heading", { name: "ここ暇", level: 1 })).toBeVisible();
    await check(page, "ここ暇", "自分のここ暇｜ここ暇");

    // 4. 誘い（受信の誘いあり）
    await page.goto("/invites");
    const received = page.getByRole("list", { name: "受信した誘い" }).getByRole("link").filter({ hasText: b.displayName });
    await expect(received).toBeVisible();
    await check(page, "誘い", "誘い｜ここ暇");

    // 5. 誘いの詳細のシート
    await received.click();
    const detail = sheet(page, `${b.displayName}さんからの誘い`);
    await expect(detail.getByRole("button", { name: "行く" })).toBeVisible();
    await check(page, "誘いの詳細", "誘い｜ここ暇");
    await detail.getByRole("button", { name: "閉じる" }).click();
    await expect(sheet(page)).toHaveCount(0);

    // 6. 友達
    await page.goto("/friends");
    await expect(friendList(page).getByRole("link", { name: b.displayName })).toBeVisible();
    await check(page, "友達", "友達｜ここ暇");

    // 7. お知らせ（未読あり）
    await deliver(a.context);
    await page.goto("/notifications");
    await expect(page.getByRole("link", { name: /^未読：/ }).first()).toBeVisible();
    await check(page, "お知らせ", "お知らせ｜ここ暇");

    // 8. 設定
    await page.goto("/settings");
    await expect(page.getByRole("heading", { name: "設定", level: 1 })).toBeVisible();
    await check(page, "設定", "設定｜ここ暇");
  });
}
