import { expect, test, type Page } from "@playwright/test";

// 本番と同じ形で画面を開く（docs/specs/T-12-release.md「E2Eテスト」）。wrangler dev --env assets（本番と同じエントリと静的アセット）に向ける。
// ログインはしない（テスト用ログインの経路を本番のエントリに入れないため）

/** CSP の違反を、securitypolicyviolation のイベントとコンソールの両方で数える */
async function watchViolations(page: Page) {
  const messages: string[] = [];
  page.on("console", (m) => {
    if (/Content Security Policy|Refused to/i.test(m.text())) messages.push(m.text());
  });
  // E2E の tsconfig は DOM の型を読まないので、ページの中の値は最小の型で扱う
  type PageGlobal = {
    __cspViolations: string[];
    document: { addEventListener: (type: string, f: (e: { violatedDirective: string; blockedURI: string }) => void) => void };
  };
  await page.addInitScript(() => {
    const g = globalThis as unknown as PageGlobal;
    g.__cspViolations = [];
    g.document.addEventListener("securitypolicyviolation", (e) => {
      g.__cspViolations.push(`${e.violatedDirective} ${e.blockedURI}`);
    });
  });
  return async () => [...messages, ...(await page.evaluate(() => (globalThis as unknown as PageGlobal).__cspViolations))];
}

// /invite は未ログインでも InvitePage を描画する（トークンがないので「使えません」）。/privacy・/terms は本文。ほかは未ログインなのでログインの画面
const pages: { path: string; rendered: (page: Page) => ReturnType<Page["getByRole"]> }[] = [
  // 未ログインの / は、JavaScript なしの紹介のページ（docs/specs/T-44-landing.md）
  { path: "/", rendered: (page) => page.getByRole("heading", { name: "ここ暇", level: 1 }) },
  { path: "/login", rendered: (page) => page.getByRole("link", { name: "Googleでログイン" }) },
  { path: "/invites/00000000-0000-4000-8000-000000000000", rendered: (page) => page.getByRole("link", { name: "Googleでログイン" }) },
  { path: "/invite", rendered: (page) => page.getByRole("status").filter({ hasText: "このリンクは使えません" }) },
  // プライバシー ポリシーと利用規約はログインしなくても出る（docs/specs/T-19-privacy-terms.md）
  { path: "/privacy", rendered: (page) => page.getByRole("heading", { name: "プライバシー ポリシー", level: 1 }) },
  { path: "/terms", rendered: (page) => page.getByRole("heading", { name: "利用規約", level: 1 }) },
];

for (const { path, rendered } of pages) {
  test(`本番と同じ形で ${path} を開くと、画面が出て、CSP の違反がなく、ヘッダーが付く`, async ({ page }) => {
    const violations = await watchViolations(page);
    const res = await page.goto(path);
    expect(res?.status()).toBe(200);
    const headers = res?.headers() ?? {};
    expect(headers["content-security-policy"]).toContain("script-src 'self'");
    expect(headers["content-security-policy"]).toContain("frame-ancestors 'none'");
    expect(headers["x-content-type-options"]).toBe("nosniff");
    expect(headers["strict-transport-security"]).toContain("max-age=");
    expect(headers["cache-control"]).toBe("no-cache");
    // 画面が描画される
    await expect(rendered(page)).toBeVisible();
    // 本番のビルドには Apple のボタンがない
    await expect(page.getByRole("link", { name: "Appleでログイン" })).toHaveCount(0);
    await page.waitForLoadState("networkidle");
    expect(await violations()).toEqual([]);
  });
}

test("本番と同じ形では、ハッシュ付きの /assets/ は1年の immutable、/sw.js は no-cache（docs/specs/T-49-perf-small-fixes.md）", async ({ page, request }) => {
  const assets: { url: string; cacheControl: string | undefined }[] = [];
  page.on("response", (r) => {
    if (new URL(r.url()).pathname.startsWith("/assets/")) assets.push({ url: r.url(), cacheControl: r.headers()["cache-control"] });
  });
  // /privacy は遅延読み込みのチャンクも読む
  await page.goto("/privacy");
  await expect(page.getByRole("heading", { name: "プライバシー ポリシー", level: 1 })).toBeVisible();
  await page.waitForLoadState("networkidle");
  expect(assets.length).toBeGreaterThan(0);
  for (const a of assets) expect(a.cacheControl, a.url).toBe("public, max-age=31536000, immutable");
  expect((await request.get("/sw.js")).headers()["cache-control"]).toBe("no-cache");
});

// オフラインで開いたときの1枚（docs/specs/T-113-settings-gaps.md「2.」）。Service Worker はビルドした画面で、最初に開いたときに入る
test("本番と同じ形で、Service Worker が入ったあとにオフラインで画面を開くと、オフラインの1枚が CSP の違反なく出る。つながってから開き直すと画面に戻る", async ({ page, context }) => {
  const violations = await watchViolations(page);
  await page.goto("/login");
  await expect(page.getByRole("link", { name: "Googleでログイン" })).toBeVisible();
  // Service Worker が入り（install でオフラインの1枚をキャッシュし終え）、動き出すまで待つ
  type PageGlobal = { navigator: { serviceWorker: { ready: Promise<unknown> } } };
  await page.evaluate(async () => {
    await (globalThis as unknown as PageGlobal).navigator.serviceWorker.ready;
  });
  await context.setOffline(true);
  await page.goto("/invites");
  await expect(page.getByRole("heading", { name: "オフラインです。つながると開けます", level: 1 })).toBeVisible();
  // 見た目のファイル（/offline.css）もキャッシュから読めている（枠のついた44pxのリンク）
  const again = page.getByRole("link", { name: "もう一度開く" });
  await expect(again).toHaveCSS("min-height", "44px");
  expect(await violations()).toEqual([]);
  await context.setOffline(false);
  await again.click();
  await expect(page).toHaveURL(/\/login/);
  await expect(page.getByRole("link", { name: "Googleでログイン" })).toBeVisible();
});

test("本番と同じ形では、画面の側の POST は405で、テスト用ログインの経路はない", async ({ request }) => {
  const post = await request.post("/__e2e__/login", { data: {} });
  expect(post.status()).toBe(405);
  const api = await request.get("/api/v1/health");
  expect(api.status()).toBe(200);
  expect(api.headers()["content-security-policy"]).toBe("default-src 'none'; frame-ancestors 'none'");
});

// 紹介のページ（docs/specs/T-44-landing.md「テスト計画」）。Google の審査のホームページ
test.describe("JavaScript を切って / を開く", () => {
  test.use({ javaScriptEnabled: false });

  test("見出し・1週間の4つの場面・ログインとポリシーと規約へのリンクが読める（docs/specs/T-61-landing-lamps.md「1.」）", async ({ page }) => {
    const res = await page.goto("/");
    expect(res?.status()).toBe(200);
    await expect(page).toHaveTitle("ここ暇");
    await expect(page.getByRole("heading", { name: "ここ暇", level: 1 })).toBeVisible();
    await expect(page.getByText("友達の灯りが見えたら、")).toBeVisible();
    for (const name of [/金曜の夜、\s*空いてる。/, /「あそぼ」が、\s*届く。/, /断るのも、\s*ボタンひとつ。/, /決まったら、\s*予定に。/]) {
      await expect(page.getByRole("region", { name })).toBeVisible();
    }
    await expect(page.getByText("読むのは空き／埋まりだけです。")).toBeVisible();
    await expect(page.getByText("3つの約束")).toHaveCount(0);
    // どこから来たかの from（docs/specs/T-85-signup-funnel.md 決めたこと2）
    for (const [name, from] of [
      ["ログイン", "lp_header"],
      ["はじめる", "lp_hero"],
      ["灯りをつけにいく", "lp_end"],
    ]) {
      await expect(page.getByRole("link", { name, exact: true })).toHaveAttribute("href", `/login?from=${from}`);
    }
    await expect(page.getByRole("link", { name: "プライバシー ポリシー" })).toHaveAttribute("href", "/privacy");
    await expect(page.getByRole("link", { name: "利用規約" })).toHaveAttribute("href", "/terms");
    await expect(page.getByRole("link", { name: "ops@kokohima.app" })).toHaveAttribute("href", "mailto:ops@kokohima.app");
  });
});

// 実際の画面とさわれる見本（docs/specs/T-78-landing-real-screens.md「テスト計画」）。JavaScript なしで灯る
test.describe("JavaScript を切って、紹介のページのさわれる見本と画像", () => {
  test.use({ javaScriptEnabled: false });

  test("マスを押すと灯り（チェックが入り）、もう一度押すと消える。実際の画面の画像が読み込める", async ({ page }) => {
    await page.goto("/");
    const grid = page.getByRole("group", { name: "見本の週の帯" });
    const cell = grid.getByRole("checkbox", { name: "水 夕方" });
    await expect(cell).not.toBeChecked();
    await cell.click();
    await expect(cell).toBeChecked();
    await cell.click();
    await expect(cell).not.toBeChecked();
    await expect(grid.getByRole("checkbox", { name: "金 夜" })).toBeChecked();
    for (const src of ["/landing/minna.webp", "/landing/week.webp"]) {
      const res = await page.request.get(src);
      expect(res.status()).toBe(200);
      expect(res.headers()["content-type"]).toContain("image/webp");
    }
  });
});

// 幅ごとの並び（docs/specs/T-61-landing-lamps.md「3.」）：どの幅でも横にスクロールせず、縦書きの見出しが建物・吹き出し・説明の文と重ならない。
// 1024px は PC の並びのいちばん狭い幅（場面の列が狭く、見出しが説明の文に寄る）
for (const width of [360, 1024, 1440]) {
  test(`幅 ${width}px で、紹介のページが横にはみ出さず、見出しがほかと重ならない`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "ここ暇", level: 1 })).toBeVisible();
    // e2e の tsconfig には DOM の型がないので、globalThis から読む（desktop.spec.ts と同じ）
    type Rect = { left: number; right: number; top: number; bottom: number };
    type PageGlobal = {
      document: {
        documentElement: { scrollWidth: number };
        querySelector(s: string): { getBoundingClientRect(): Rect } | null;
        createRange(): { selectNodeContents(n: unknown): void; getBoundingClientRect(): Rect };
      };
      innerWidth: number;
    };
    const boxes = await page.evaluate(() => {
      const g = globalThis as unknown as PageGlobal;
      const box = (s: string) => g.document.querySelector(s)?.getBoundingClientRect() ?? null;
      // 説明の文は、要素の箱ではなく文字の範囲で測る（箱は列の幅いっぱいに広がるため）
      const range = g.document.createRange();
      range.selectNodeContents(g.document.querySelector(".lp-lead"));
      const textBox = (s: string) => {
        const r = g.document.createRange();
        r.selectNodeContents(g.document.querySelector(s));
        return r.getBoundingClientRect();
      };
      return {
        fits: g.document.documentElement.scrollWidth <= g.innerWidth,
        innerWidth: g.innerWidth,
        copy: box(".lp-copy"),
        others: {
          building: box(".lp-building"),
          tag1: box(".lp-tag-1"),
          tag2: box(".lp-tag-2"),
          lead: range.getBoundingClientRect(),
          // 何のアプリか・誰のためか（docs/specs/T-119-lp-who-what.md 決めたこと6）。説明の文と同じく文字の範囲で測る
          what: textBox(".lp-what"),
          who: textBox(".lp-who"),
        },
      };
    });
    expect(boxes.fits).toBe(true);
    const copy = boxes.copy;
    expect(copy).not.toBeNull();
    if (!copy) return;
    const overlaps = (a: Rect, b: Rect) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
    for (const [name, other] of Object.entries(boxes.others)) {
      expect(other, name).not.toBeNull();
      if (other) expect(overlaps(copy, other), `見出しと ${name}`).toBe(false);
    }
    // 吹き出しが画面の中に収まる
    for (const tag of [boxes.others.tag1, boxes.others.tag2]) if (tag) expect(tag.right).toBeLessThanOrEqual(boxes.innerWidth);
  });
}

// 登録の来た元の Cookie（docs/specs/T-92-signup-src-first-friend.md 決めたこと2。Issue #346）。紹介のページは JavaScript なしのまま
test("紹介のページを ?src=instagram で開くと、来た元の Cookie（7日。T-125 決めたこと2）が置かれる。知らない値なら置かない", async ({ request }) => {
  const res = await request.get("/?src=instagram");
  expect(res.status()).toBe(200);
  const cookies = res.headersArray().filter((h) => h.name.toLowerCase() === "set-cookie").map((h) => h.value);
  expect(cookies).toContain("__Host-kh_src=instagram; Path=/; Max-Age=604800; HttpOnly; Secure; SameSite=Lax");
  const other = await request.get("/?src=evil");
  expect(other.headersArray().filter((h) => h.name.toLowerCase() === "set-cookie" && h.value.startsWith("__Host-kh_src="))).toEqual([]);
});

// アプリ内ブラウザから外のブラウザで開き直しても来た元が残るよう、ログインのリンクと画面の URL に載せる（T-92 決めたこと2の4。Issue #409）
test.describe("来た元をログインの画面の URL に載せる（JavaScript なし）", () => {
  test.use({ javaScriptEnabled: false });

  test("紹介のページを ?src=youtube で開くと、ログインのリンクに src=youtube が付き、ほかのリンクは変わらない", async ({ page }) => {
    await page.goto("/?src=youtube");
    const login = page.locator('a[href^="/login"]');
    expect(await login.count()).toBeGreaterThan(0);
    for (const href of await login.evaluateAll((as) => as.map((a) => a.getAttribute("href")))) expect(href).toMatch(/[?&]src=youtube(&|$)/);
    await expect(page.locator('a[href="/gacha"]').first()).toBeVisible();
  });

  test("src のない紹介のページでは、ログインのリンクに src を付けない", async ({ page }) => {
    await page.goto("/");
    for (const href of await page.locator('a[href^="/login"]').evaluateAll((as) => as.map((a) => a.getAttribute("href")))) {
      expect(href).not.toContain("src=");
    }
  });
});

test("ログインの画面を ?src=youtube で開くと（外のブラウザで開き直したとき）、来た元の Cookie が置かれる", async ({ request }) => {
  const res = await request.get("/login?from=lp_hero&src=youtube&openExternalBrowser=1");
  expect(res.status()).toBe(200);
  const cookies = res.headersArray().filter((h) => h.name.toLowerCase() === "set-cookie").map((h) => h.value);
  expect(cookies).toContain("__Host-kh_src=youtube; Path=/; Max-Age=604800; HttpOnly; Secure; SameSite=Lax");
});

// 暇つぶしガチャも来た元の入口（docs/specs/T-125-signup-src-fix.md 決めたこと3。Issue #430）
test("暇つぶしガチャを ?src=youtube で開くと来た元の Cookie（7日）が置かれ、src がなければ置かれない", async ({ request }) => {
  const res = await request.get("/gacha?src=youtube");
  expect(res.status()).toBe(200);
  const cookies = res.headersArray().filter((h) => h.name.toLowerCase() === "set-cookie").map((h) => h.value);
  expect(cookies).toContain("__Host-kh_src=youtube; Path=/; Max-Age=604800; HttpOnly; Secure; SameSite=Lax");
  const plain = await request.get("/gacha");
  expect(plain.status()).toBe(200);
  expect(plain.headersArray().filter((h) => h.name.toLowerCase() === "set-cookie" && h.value.startsWith("__Host-kh_src="))).toEqual([]);
});

// 最初の1画面の安心根拠（docs/specs/T-91-lp-reassurance.md「テスト計画」。Issue #349）
test.describe("紹介のページの最初の1画面（スマホ・JavaScript なし）", () => {
  test.use({ viewport: { width: 375, height: 667 }, javaScriptEnabled: false });

  test("375×667 で、安心の3つと「はじめる」とボタンの下の一言が最初の1画面に見える", async ({ page }) => {
    await page.goto("/");
    for (const name of ["無料", "アプリ不要", "予定の中身は非公開"]) {
      const item = page.locator(".lp-assure li", { hasText: name }).first();
      await expect(item).toBeVisible();
      expect(((await item.boundingBox())?.y ?? 9999) + ((await item.boundingBox())?.height ?? 0)).toBeLessThanOrEqual(667);
    }
    for (const target of [page.getByRole("link", { name: "はじめる", exact: true }), page.locator(".lp-note")]) {
      await expect(target).toBeVisible();
      const box = await target.boundingBox();
      expect((box?.y ?? 9999) + (box?.height ?? 0)).toBeLessThanOrEqual(667);
    }
  });
});

// 何のアプリか・誰のためか（docs/specs/T-119-lp-who-what.md「テスト計画」。Issue #418）。スマホと PC の最初の1画面に入る
test.describe("紹介のページの最初の1画面に、何のアプリか・誰のためか・見本のリンク（JavaScript なし）", () => {
  test.use({ javaScriptEnabled: false });

  for (const { width, height } of [
    { width: 375, height: 667 },
    { width: 1440, height: 900 },
  ]) {
    test(`${width}×${height} で、何のアプリか・誰のためか・注記・見本のリンクが最初の1画面に見える`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await page.goto("/");
      for (const target of [
        page.getByText("友達の「空いてる時間」だけが見えて、そのまま誘えるアプリ。"),
        page.getByText("サークル・クラス・バイト仲間で、空きコマや放課後に誘い合う人へ"),
        page.getByText("ブラウザのまま10秒。はじめたら友達に招待リンクを送るだけ"),
        page.getByRole("link", { name: "ログインなしで見本をさわる" }),
        page.getByRole("link", { name: "はじめる", exact: true }),
      ]) {
        await expect(target).toBeVisible();
        const box = await target.boundingBox();
        expect((box?.y ?? 9999) + (box?.height ?? 0)).toBeLessThanOrEqual(height);
      }
    });
  }

  test("「ログインなしで見本をさわる」を押すと、ログインせずに同じページの「さわってみる」に移る", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 667 });
    await page.goto("/");
    await page.getByRole("link", { name: "ログインなしで見本をさわる" }).click();
    await expect(page).toHaveURL(/\/#try$/);
    await expect(page.getByRole("heading", { name: "さわってみる" })).toBeInViewport();
    const cell = page.getByRole("group", { name: "見本の週の帯" }).getByRole("checkbox", { name: "水 夕方" });
    await cell.click();
    await expect(cell).toBeChecked();
  });
});

test("JavaScript ありでも / は紹介のページで、「はじめる」からログインの画面に進む", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "ここ暇", level: 1 })).toBeVisible();
  await page.getByRole("link", { name: "はじめる", exact: true }).click();
  await expect(page).toHaveURL(/\/login\?from=lp_hero$/);
  await expect(page.getByRole("link", { name: "Googleでログイン" })).toBeVisible();
});

test("ログインの Cookie があると / は SPA で、Cookie が無効ならログインの画面に移る", async ({ page }) => {
  // 値は偽物（テスト用ログインの経路は本番のエントリにないため）。届くことだけで SPA を返すことを確かめる。
  // http://localhost には __Host- の Cookie を置けないので、要求のヘッダーで送る
  await page.setExtraHTTPHeaders({ Cookie: "__Host-kh_rt=not-a-real-token" });
  const res = await page.goto("/");
  expect(res?.status()).toBe(200);
  expect(res?.headers()["vary"]).toContain("Cookie");
  expect(await res?.text()).toContain('<div id="root">');
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByRole("link", { name: "Googleでログイン" })).toBeVisible();
});

test("紹介のページからホーム画面に追加しても、start_url の / が開く（manifest は SPA と同じ）", async ({ page, request }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "ここ暇", level: 1 })).toBeVisible();
  const href = await page.locator('link[rel="manifest"]').getAttribute("href");
  expect(href).toBe("/manifest.webmanifest");
  const manifest = await (await request.get(href as string)).json();
  expect(manifest).toMatchObject({ start_url: "/", scope: "/", id: "/" });
});

// 検索とリンクの見え方の土台（docs/specs/T-87-seo-basics.md「テスト計画」の E2E）。本番と同じ形
test.describe("robots.txt・sitemap.xml・404・OGP", () => {
  test("robots.txt は text/plain、sitemap.xml は XML でガチャの結果を含む", async ({ request }) => {
    const robots = await request.get("/robots.txt");
    expect(robots.status()).toBe(200);
    expect(robots.headers()["content-type"]).toContain("text/plain");
    expect(await robots.text()).toContain("Sitemap: https://kokohima.app/sitemap.xml");
    const sitemap = await request.get("/sitemap.xml");
    expect(sitemap.status()).toBe(200);
    expect(sitemap.headers()["content-type"]).toMatch(/^(application|text)\/xml/);
    const xml = await sitemap.text();
    for (const loc of ["https://kokohima.app/", "https://kokohima.app/gacha", "https://kokohima.app/gacha/r/1", "https://kokohima.app/privacy"]) {
      expect(xml).toContain(`<loc>${loc}</loc>`);
    }
  });

  test("ないパスは 404 で案内のページ（トップへのリンク）が出て、CSP の違反がない。/wp-login.php も 404", async ({ page, request }) => {
    const violations = await watchViolations(page);
    const res = await page.goto("/definitely-not-a-page-xyz");
    expect(res?.status()).toBe(404);
    await expect(page.getByRole("heading", { name: "ページが見つかりません", level: 1 })).toBeVisible();
    await expect(page.getByRole("link", { name: "ここ暇のトップへ" })).toHaveAttribute("href", "/");
    await page.waitForLoadState("networkidle");
    expect(await violations()).toEqual([]);
    expect((await request.get("/wp-login.php")).status()).toBe(404);
  });

  test("SPA の経路（/privacy・/login・/invites/abc）を直接開くと 200 で画面が出る", async ({ page, request }) => {
    for (const path of ["/privacy", "/login", "/invites/abc", "/settings/account"]) {
      expect((await request.get(path)).status(), path).toBe(200);
    }
    const res = await page.goto("/privacy");
    expect(res?.status()).toBe(200);
    await expect(page.getByRole("heading", { name: "プライバシー ポリシー", level: 1 })).toBeVisible();
    await page.reload();
    await expect(page.getByRole("heading", { name: "プライバシー ポリシー", level: 1 })).toBeVisible();
  });

  test("/（ログインなし）の静的な HTML に OGP・twitter:card・canonical があり、og:image が取れる", async ({ request }) => {
    const html = await (await request.get("/")).text();
    expect(html).toContain('<meta property="og:title" content="ここ暇" />');
    expect(html).toContain('<meta property="og:image" content="https://kokohima.app/landing/og.jpg" />');
    expect(html).toContain('<meta property="og:url" content="https://kokohima.app/" />');
    expect(html).toContain('<meta name="twitter:card" content="summary_large_image" />');
    expect(html).toContain('<link rel="canonical" href="https://kokohima.app/" />');
    const image = await request.get("/landing/og.jpg");
    expect(image.status()).toBe(200);
    expect(image.headers()["content-type"]).toBe("image/jpeg");
  });

  // リンクの受け口を貼ったときのカード（docs/specs/T-94-invite-share-preview.md「テスト計画」の E2E）
  test("リンクの受け口（/invite・/group・/ring・/kokodou）の HTML に固定の OGP があり、og:image が取れる。ほかの SPA の経路にはない", async ({ request }) => {
    for (const path of ["/invite?openExternalBrowser=1", "/group", "/ring", "/kokodou"]) {
      const res = await request.get(path);
      expect(res.status(), path).toBe(200);
      const html = await res.text();
      const title = path === "/kokodou" ? "友達から、ここ暇の誘いが届いています" : "友達から、ここ暇の招待が届いています";
      expect(html, path).toContain(`<meta property="og:title" content="${title}" />`);
      expect(html, path).toContain('<meta property="og:description" content="予定は見せずに、暇な時間だけ友達と共有。無料・アプリ不要" />');
      expect(html, path).toContain('<meta name="description" content="予定は見せずに、暇な時間だけ友達と共有。無料・アプリ不要" />');
      expect(html, path).toContain('<meta property="og:image" content="https://kokohima.app/landing/invite-og.jpg" />');
      expect(html, path).toContain('<meta name="twitter:card" content="summary_large_image" />');
    }
    for (const path of ["/login", "/privacy"]) expect(await (await request.get(path)).text(), path).not.toContain("og:title");
    const image = await request.get("/landing/invite-og.jpg");
    expect(image.status()).toBe(200);
    expect(image.headers()["content-type"]).toBe("image/jpeg");
  });

  test("OGP を足した /invite を開いても、招待の画面が出て CSP の違反がない", async ({ page }) => {
    const violations = await watchViolations(page);
    const res = await page.goto("/invite");
    expect(res?.status()).toBe(200);
    await expect(page.locator("#root")).not.toBeEmpty();
    await page.waitForLoadState("networkidle");
    expect(await violations()).toEqual([]);
  });
});

// 暇つぶしガチャ（docs/specs/T-84-gacha.md・docs/specs/T-86-gacha-spin.md「テスト計画」の E2E）。ログインなし・本番と同じ形
test.describe("暇つぶしガチャ", () => {
  const card = (page: Page) => page.locator("#gacha-card");
  const reel = (page: Page) => page.locator("#gacha-strip > *");
  const resultId = (page: Page) => Number(/\/gacha\/r\/(\d+)$/.exec(new URL(page.url()).pathname)?.[1] ?? 0);
  const conditions = (page: Page) => page.getByRole("group", { name: "条件" });
  const chip = (page: Page, row: number, name: string) => conditions(page).locator(".g-frow").nth(row).getByRole("button", { name, exact: true });

  test("/gacha を開いても結果は出ない。条件を選んで回すと条件に合う結果が出て URL が /gacha/r/<id>。再読み込みで同じ結果。CSP の違反がない", async ({ page }) => {
    const violations = await watchViolations(page);
    const res = await page.goto("/gacha");
    expect(res?.status()).toBe(200);
    expect(res?.headers()["content-security-policy"]).toContain("script-src 'self'");
    expect(res?.headers()["cache-control"]).toBe("no-cache");
    expect(res?.headers()["set-cookie"]).toBeUndefined();
    await expect(page.getByRole("heading", { name: "暇つぶしガチャ", level: 1 })).toBeVisible();
    const spin = page.getByRole("button", { name: "ガチャを回す" });
    await expect(spin).toBeVisible();
    await expect(page.getByText(/^条件に合うネタ \d+件から1つ$/)).toBeVisible();
    await expect(card(page).locator(".g-no")).toHaveCount(0);
    expect(new URL(page.url()).pathname).toBe("/gacha");
    // 条件：屋内・1人
    await chip(page, 2, "屋内").click();
    await chip(page, 1, "1人").click();
    await spin.click();
    await expect(page).toHaveURL(/\/gacha\/r\/\d+$/, { timeout: 2000 });
    const first = resultId(page);
    await expect(card(page).locator(".g-no")).toHaveText(`No.${first}`);
    await expect(reel(page)).toHaveCount(0, { timeout: 1500 });
    // 演出が終わると読み上げる（ドンの途中の押下はスキップになるので、終わってから次を押す）
    await expect(page.locator("#gacha-live")).toHaveText(new RegExp(`^No\\.${first} `), { timeout: 1500 });
    await expect(card(page).locator(".g-tags")).toContainText("1人");
    await expect(card(page).locator(".g-tags")).toContainText("屋内");
    const title = await card(page).getByRole("heading", { level: 2 }).textContent();
    // もう一回引く（短い演出）
    await page.getByRole("button", { name: "もう一回引く" }).click();
    await expect(page).not.toHaveURL(new RegExp(`/gacha/r/${first}$`), { timeout: 1000 });
    await expect(reel(page)).toHaveCount(0, { timeout: 1000 });
    const second = resultId(page);
    await expect(card(page).locator(".g-no")).toHaveText(`No.${second}`);
    await expect(card(page).locator(".g-tags")).toContainText("屋内");
    // 再読み込みで同じ結果と「自分もガチャを回す」
    await page.reload();
    await expect(card(page).locator(".g-no")).toHaveText(`No.${second}`);
    await expect(page.getByRole("link", { name: "自分もガチャを回す" })).toBeVisible();
    expect(title).not.toBe("");
    await page.waitForLoadState("networkidle");
    expect(await violations()).toEqual([]);
  });

  test.describe("スマートフォンの幅", () => {
    test.use({ viewport: { width: 375, height: 667 } });

    test("375×667 で「ガチャを回す」と件数が最初の1画面に入る", async ({ page }) => {
      await page.goto("/gacha");
      for (const target of [page.getByRole("button", { name: "ガチャを回す" }), page.getByText(/^条件に合うネタ \d+件から1つ$/)]) {
        const box = await target.boundingBox();
        expect(box).not.toBeNull();
        expect((box?.y ?? 0) + (box?.height ?? 0)).toBeLessThanOrEqual(667);
      }
    });
  });

  test("演出の途中で画面を押すと、すぐ結果が出る（その押下で次を引かない）", async ({ page }) => {
    await page.goto("/gacha");
    await page.getByRole("button", { name: "ガチャを回す" }).click();
    await expect(reel(page).first()).toBeAttached();
    await page.getByRole("heading", { name: "暇つぶしガチャ", level: 1 }).click();
    // 回す（600ms）より前に止まる
    await expect(reel(page)).toHaveCount(0, { timeout: 400 });
    await expect(page).toHaveURL(/\/gacha\/r\/\d+$/);
    const id = resultId(page);
    await expect(card(page).locator(".g-no")).toHaveText(`No.${id}`);
    // 読み上げも同じ結果（飛ばしても結果は変わらない）
    await expect(page.locator("#gacha-live")).toHaveText(new RegExp(`^No\\.${id} `));
    expect(resultId(page)).toBe(id);
  });

  test("/gacha/r/37 を開くとすぐ結果と「自分もガチャを回す」。押すと /gacha（結果は出ない）", async ({ page }) => {
    await page.goto("/gacha/r/37");
    await expect(card(page).locator(".g-no")).toHaveText("No.37");
    await expect(page.getByText("暇つぶしガチャでこれが出ました")).toBeVisible();
    await expect(page.getByRole("button", { name: "ガチャを回す" })).toBeHidden();
    await page.getByRole("link", { name: "自分もガチャを回す" }).click();
    await expect(page).toHaveURL(/\/gacha$/);
    await expect(page.getByRole("button", { name: "ガチャを回す" })).toBeVisible();
    await expect(card(page).locator(".g-no")).toHaveCount(0);
  });

  test("紹介のページ（/、ログインなし）にガチャへのリンクがあり、押すとガチャが開く（T-84 決めたこと11）", async ({ page }) => {
    const violations = await watchViolations(page);
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "ここ暇", level: 1 })).toBeVisible();
    const link = page.getByRole("link", { name: "ログインなしで遊ぶ：暇つぶしガチャ" });
    await expect(link).toHaveAttribute("href", "/gacha");
    await link.click();
    await expect(page).toHaveURL(/\/gacha$/);
    await expect(page.getByRole("heading", { name: "暇つぶしガチャ", level: 1 })).toBeVisible();
    await expect(page.getByRole("button", { name: "ガチャを回す" })).toBeVisible();
    await page.waitForLoadState("networkidle");
    expect(await violations()).toEqual([]);
  });

  test("「暇が合う日を見つける」で /?src=gacha の紹介のページに移る（はじめの画面にもある）", async ({ page }) => {
    await page.goto("/gacha");
    await page.getByRole("link", { name: "暇が合う日を見つける" }).click();
    await expect(page).toHaveURL(/\/\?src=gacha$/);
    await expect(page.getByRole("heading", { name: "ここ暇", level: 1 })).toBeVisible();
  });

  test("/gacha/r/1 の HTML（JavaScript なし）に結果の見出しと og:image。ない番号は /gacha へ。/api/v1/health は今のまま", async ({ request }) => {
    const res = await request.get("/gacha/r/1");
    expect(res.status()).toBe(200);
    const html = await res.text();
    expect(html).toContain('<h2 class="g-h">近所のベンチソムリエになる</h2>');
    expect(html).toContain('<meta property="og:image" content="https://kokohima.app/gacha/og/1.jpg" />');
    expect(html).toContain("<title>No.1 近所のベンチソムリエになる | 暇つぶしガチャ</title>");
    const image = await request.get("/gacha/og/1.jpg");
    expect(image.status()).toBe(200);
    expect(image.headers()["content-type"]).toBe("image/jpeg");
    for (const path of ["/gacha/r/999", "/gacha/r/0", "/gacha/r/abc"]) {
      const missing = await request.get(path, { maxRedirects: 0 });
      expect(missing.status(), path).toBe(302);
      expect(missing.headers()["location"], path).toBe("/gacha");
    }
    const api = await request.get("/api/v1/health");
    expect(api.status()).toBe(200);
    expect(api.headers()["content-security-policy"]).toBe("default-src 'none'; frame-ancestors 'none'");
  });

  test.describe("動きを減らす設定", () => {
    test.use({ reducedMotion: "reduce" });

    test("回すと、すぐ結果が出る（リールを回さない）", async ({ page }) => {
      await page.goto("/gacha");
      await page.getByRole("button", { name: "ガチャを回す" }).click();
      await expect(page).toHaveURL(/\/gacha\/r\/\d+$/, { timeout: 300 });
      await expect(card(page).locator(".g-no")).toHaveText(`No.${resultId(page)}`, { timeout: 300 });
      await expect(reel(page)).toHaveCount(0);
    });
  });

  test.describe("JavaScript を切って開く（ガチャ）", () => {
    test.use({ javaScriptEnabled: false });

    test("結果のカード・本体へのリンク・「自分もガチャを回す」が読める（回すボタン・条件は出ない）", async ({ page }) => {
      await page.goto("/gacha/r/12");
      await expect(card(page).getByRole("heading", { name: "通知オフで1時間消える" })).toBeVisible();
      await expect(card(page).getByText("レア", { exact: true })).toBeVisible();
      await expect(page.getByRole("link", { name: "暇が合う日を見つける" })).toHaveAttribute("href", "/?src=gacha");
      await expect(page.getByRole("link", { name: "自分もガチャを回す" })).toHaveAttribute("href", "/gacha");
      await expect(page.getByRole("button", { name: "ガチャを回す" })).toBeHidden();
      await expect(conditions(page)).toBeHidden();
    });
  });
});
