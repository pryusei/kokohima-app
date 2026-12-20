import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { Hono } from "hono";
import type { AppEnv, Bindings } from "../src/env";
import { COMMON_HEADERS, PAGE_CSP } from "../src/http/securityHeaders";
import { NOT_FOUND_PAGE_PATH, routeRequest } from "../src/worker";
import { isOwnOrigin as gachaOwnOrigin } from "../scripts/lib/gacha.mjs";
import { isOwnOrigin, landingProblems } from "../scripts/lib/landing.mjs";
import { seoDistProblems } from "../scripts/lib/seo.mjs";

// ソフト404をやめる振り分けと、ビルドの検査（docs/specs/T-87-seo-basics.md「テスト計画」）

const ctx = { waitUntil: () => undefined, passThroughOnException: () => undefined, props: {} } as unknown as ExecutionContext;

/** not_found_handling: none の静的アセットの偽物（あるファイルだけ返し、ほかは 404） */
function setup() {
  const apiSeen: string[] = [];
  const api = new Hono<AppEnv>();
  api.all("*", (c) => c.json({ code: "not_found" }, 404));
  const app = {
    fetch: (req: Request, e: Bindings, x: ExecutionContext) => {
      apiSeen.push(new URL(req.url).pathname);
      return api.fetch(req, e, x);
    },
  };
  const seen: { method: string; path: string; search: string; conditional: boolean }[] = [];
  const files: Record<string, [string, string]> = {
    "/": ["text/html; charset=utf-8", "<!doctype html><div id=root></div>"],
    [NOT_FOUND_PAGE_PATH]: ["text/html; charset=utf-8", "<!doctype html><h1>ページが見つかりません</h1>"],
    "/robots.txt": ["text/plain; charset=utf-8", "User-agent: *"],
    "/sitemap.xml": ["application/xml", "<?xml"],
    "/icon.svg": ["image/svg+xml", "<svg/>"],
    // プライバシー ポリシーと利用規約の静的HTML（docs/specs/T-122-legal-static-pages.md）
    "/privacy": ["text/html; charset=utf-8", "<!doctype html><article>プライバシー ポリシーの本文</article>"],
    "/terms": ["text/html; charset=utf-8", "<!doctype html><article>利用規約の本文</article>"],
  };
  const assets = {
    fetch: async (input: RequestInfo) => {
      const req = new Request(input);
      const url = new URL(req.url);
      seen.push({ method: req.method, path: url.pathname, search: url.search, conditional: req.headers.has("If-None-Match") });
      const file = files[url.pathname];
      if (!file) return new Response(null, { status: 404 });
      if (req.headers.has("If-None-Match")) return new Response(null, { status: 304, headers: { ETag: '"a"' } });
      return new Response(req.method === "HEAD" ? null : file[1], { headers: { "Content-Type": file[0], ETag: '"a"' } });
    },
  } as unknown as Fetcher;
  const bindings = { ...env, ASSETS: assets } as Bindings;
  const call = (path: string, init: RequestInit = {}) => routeRequest(app, new Request(`https://kokohima.app${path}`, init), bindings, ctx);
  return { call, seen, apiSeen };
}

const expectPage404 = async (res: Response, path: string) => {
  expect(res.status, path).toBe(404);
  for (const [k, v] of Object.entries(COMMON_HEADERS)) expect(res.headers.get(k), `${path} ${k}`).toBe(v);
  expect(res.headers.get("Content-Security-Policy"), path).toBe(PAGE_CSP);
  expect(res.headers.get("Cache-Control"), path).toBe("no-cache");
  expect(res.headers.get("Content-Type"), path).toContain("text/html");
  expect(res.headers.get("Set-Cookie"), path).toBeNull();
};

describe("ソフト404をやめる（決めたこと3・4）", () => {
  it.each([
    "/definitely-not-a-page-xyz",
    "/wp-login.php",
    "/wp-admin/",
    "/gacha/xyz",
    "/invites/a/b",
    "/settingsx",
    "/settings/a/b",
    "/x%3Cscript%3Ealert(1)%3C/script%3E",
    "/.env",
    "/assets/missing.js",
  ])("%s は 404 と 404 のページ（パスを本文に入れない）", async (path) => {
    const { call, seen, apiSeen } = setup();
    const res = await call(`${path}?q=%3Cb%3E`);
    await expectPage404(res, path);
    const body = await res.text();
    expect(body).toContain("ページが見つかりません");
    for (const s of ["script", "alert", "<b>", "%3Cb", "q="]) expect(body).not.toContain(s);
    expect(seen.at(-1)).toEqual({ method: "GET", path: NOT_FOUND_PAGE_PATH, search: "", conditional: false });
    expect(apiSeen).toEqual([]);
  });

  it("HEAD は本文なしの 404。条件付きの要求でも 304 にしない。/notfound を直接開いても 404", async () => {
    const { call } = setup();
    const head = await call("/nope", { method: "HEAD" });
    await expectPage404(head, "HEAD /nope");
    expect(await head.text()).toBe("");
    const conditional = await call("/nope", { headers: { "If-None-Match": '"a"' } });
    await expectPage404(conditional, "conditional");
    expect(await conditional.text()).toContain("ページが見つかりません");
    const direct = await call(NOT_FOUND_PAGE_PATH);
    await expectPage404(direct, NOT_FOUND_PAGE_PATH);
  });

  it.each([
    "/availability",
    "/invites",
    "/friends",
    "/login",
    "/auth/complete",
    "/invite",
    "/kokodou",
    "/ring",
    "/welcome",
    "/notifications",
    "/settings",
    "/settings/account",
    "/settings/help",
    "/invites/new",
    "/broadcasts/new",
    "/invites/abc",
    "/broadcasts/abc",
    "/meetups/abc",
    "/friends/abc",
    "/rings/abc",
  ])("SPA の経路 %s は 200 の index.html（パスを / にして取る。クエリはそのまま）", async (path) => {
    const { call, seen } = setup();
    const res = await call(`${path}?x=1`);
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("<div id=root>");
    expect(res.headers.get("Content-Security-Policy")).toBe(PAGE_CSP);
    expect(seen).toEqual([{ method: "GET", path: "/", search: "?x=1", conditional: false }]);
  });

  it.each(["/privacy", "/terms"])("%s は静的HTMLをそのまま返す（SPA の入口を取りに行かない。T-122）", async (path) => {
    const { call, seen } = setup();
    const res = await call(`${path}?x=1`);
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("の本文");
    expect(res.headers.get("Content-Security-Policy")).toBe(PAGE_CSP);
    expect(seen).toEqual([{ method: "GET", path, search: "?x=1", conditional: false }]);
  });

  it("静的なファイル（robots.txt・sitemap.xml・アイコン）はそのまま", async () => {
    const { call } = setup();
    const robots = await call("/robots.txt");
    expect(robots.status).toBe(200);
    expect(robots.headers.get("Content-Type")).toBe("text/plain; charset=utf-8");
    const sitemap = await call("/sitemap.xml");
    expect(sitemap.headers.get("Content-Type")).toBe("application/xml");
    expect((await call("/icon.svg")).status).toBe(200);
  });
});

describe("ビルドの検査（check-web-dist.mjs）", () => {
  const sitemap = (paths: string[]) =>
    `<?xml version="1.0" encoding="UTF-8"?>\n<urlset>${paths.map((p) => `<url><loc>https://kokohima.app${p}</loc></url>`).join("")}</urlset>`;
  const ok = () => ({
    robots: "User-agent: *\nAllow: /\nDisallow: /api/\n\nSitemap: https://kokohima.app/sitemap.xml\n",
    sitemap: sitemap(["/", "/gacha", "/privacy", "/terms", "/gacha/r/1", "/gacha/r/2"]),
    notfound: '<!doctype html><head><meta name="robots" content="noindex" /></head><h1>ページが見つかりません</h1>',
    ids: [1, 2],
  });

  it("正しいビルドは通る", () => {
    expect(seoDistProblems(ok())).toEqual([]);
  });

  it("ファイルがない・Sitemap の行がない・番号が足りない・404 のページに script や noindex がないと止まる", () => {
    expect(seoDistProblems({ ...ok(), robots: null })).toEqual([expect.stringContaining("robots.txt がありません")]);
    expect(seoDistProblems({ ...ok(), robots: "User-agent: *" })).toEqual([expect.stringContaining("Sitemap")]);
    expect(seoDistProblems({ ...ok(), sitemap: null })).toEqual([expect.stringContaining("sitemap.xml がありません")]);
    expect(seoDistProblems({ ...ok(), ids: [1, 2, 3] })).toEqual([expect.stringContaining("/gacha/r/3")]);
    expect(seoDistProblems({ ...ok(), notfound: null })).toEqual([expect.stringContaining("notfound.html がありません")]);
    expect(seoDistProblems({ ...ok(), notfound: `${ok().notfound}<script src="/a.js"></script>` })).toEqual([expect.stringContaining("script")]);
    expect(seoDistProblems({ ...ok(), notfound: "<h1>x</h1>" })).toEqual([expect.stringContaining("noindex")]);
  });

  it("本番のオリジン（canonical）は外のオリジンとみない。似た名前のホストは外", () => {
    for (const f of [isOwnOrigin, gachaOwnOrigin]) {
      expect(f("https://kokohima.app/")).toBe(true);
      expect(f("https://kokohima.app/gacha/r/1")).toBe(true);
      for (const u of ["https://kokohima.app.example/", "https://kokohima.apps/", "http://kokohima.app/", "//kokohima.app/", "https://evil.example/"]) expect(f(u), u).toBe(false);
    }
  });

  it("紹介のページの canonical は通り、外のオリジンの href は今までどおり止まる", () => {
    const base =
      '<!doctype html><html><head><title>ここ暇</title><link rel="canonical" href="https://kokohima.app/" /></head><body><h1>ここ暇</h1><a href="/privacy">p</a><a href="/terms">t</a><a href="/login">l</a>';
    expect(landingProblems(`${base}</body></html>`)).toEqual([]);
    expect(landingProblems(`${base}<a href="https://kokohima.app.example/">x</a></body></html>`)).toEqual([expect.stringContaining("外のオリジン")]);
  });
});
