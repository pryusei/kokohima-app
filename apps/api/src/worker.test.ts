import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Hono } from "hono";
import type { AppDeps, AppEnv, Bindings } from "./env";
import { API_CSP, COMMON_HEADERS, IMMUTABLE_ASSET_CACHE, PAGE_CSP } from "./http/securityHeaders";
import { createWorker, routeRequest } from "./worker";

// 振り分けとセキュリティのヘッダー（docs/specs/T-12-release.md「振り分け」「セキュリティのヘッダー」）

const ctx = { waitUntil: () => undefined, passThroughOnException: () => undefined, props: {} } as unknown as ExecutionContext;

/** API のアプリの偽物。届いたパスを記録し、経路ごとに決めた応答を返す */
function fakeApp() {
  const seen: string[] = [];
  const app = new Hono<AppEnv>();
  app.get("/api/v1/health", (c) => c.json({ status: "ok" }));
  app.get("/api/v1/own-headers", (c) => {
    c.header("Content-Security-Policy", "default-src 'none'; sandbox");
    c.header("Cache-Control", "public, max-age=86400, immutable");
    c.header("Referrer-Policy", "same-origin");
    return c.body("x");
  });
  app.get("/api/v1/redirect", (c) => c.redirect("/login", 303));
  app.all("*", (c) => c.json({ code: "not_found" }, 404));
  return {
    seen,
    fetch: (req: Request, e: Bindings, x: ExecutionContext) => {
      seen.push(new URL(req.url).pathname);
      return app.fetch(req, e, x);
    },
  };
}

/** 静的アセットの偽物。ヘッダーを変えられない応答（Response.redirect）や、弱いヘッダー付きの応答を返す */
function fakeAssets() {
  const seen: { method: string; path: string }[] = [];
  const assets = {
    fetch: async (input: RequestInfo) => {
      const req = new Request(input);
      const path = new URL(req.url).pathname;
      seen.push({ method: req.method, path });
      if (path === "/moved") return Response.redirect("https://kokohima.app/", 307);
      if (path === "/icon.svg") return new Response("<svg/>", { headers: { "Content-Type": "image/svg+xml" } });
      // 静的アセットの既定（再検証させる値）。Worker が immutable に上書きする
      if (path === "/assets/app.js" && req.headers.get("If-None-Match"))
        return new Response(null, { status: 304, headers: { ETag: '"b"', "Content-Type": "text/javascript" } });
      if (path === "/assets/bare.js" && req.headers.get("If-None-Match")) return new Response(null, { status: 304, headers: { ETag: '"c"' } });
      if (path === "/assets/app.js")
        return new Response("1", { headers: { "Content-Type": "text/javascript", "Cache-Control": "public, max-age=0, must-revalidate" } });
      if (path === "/assets/style.css")
        return new Response("a{}", { headers: { "Content-Type": "text/css", "Cache-Control": "public, max-age=0, must-revalidate" } });
      if (path === "/assets/moved.js") return Response.redirect("https://kokohima.app/", 307);
      if (path === "/sw.js")
        return new Response("self", { headers: { "Content-Type": "text/javascript", "Cache-Control": "public, max-age=3600" } });
      if (req.headers.get("If-None-Match") && (path === "/" || path === "/landing")) return new Response(null, { status: 304, headers: { ETag: '"a"' } });
      // 紹介のページ（docs/specs/T-44-landing.md）。もとの Vary を付けて返す（Worker が Cookie を足しても残ることを確かめる）
      if (path === "/landing")
        return new Response("<!doctype html><h1>ここ暇</h1>", {
          headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "public, max-age=600", Vary: "Accept-Encoding" },
        });
      // 暇つぶしガチャ（静的なファイル。番号は Worker が先に確かめる）
      if (path === "/gacha" || path.startsWith("/gacha/r/"))
        return new Response(req.method === "HEAD" ? null : "<!doctype html><h1>暇つぶしガチャ</h1>", { headers: { "Content-Type": "text/html; charset=utf-8" } });
      // プライバシー ポリシーと利用規約の静的HTML（docs/specs/T-122-legal-static-pages.md）
      if (path === "/privacy" || path === "/terms")
        return new Response(req.method === "HEAD" ? null : `<!doctype html><article>${path} の本文</article>`, {
          headers: { "Content-Type": "text/html; charset=utf-8" },
        });
      // 404 のページ（docs/specs/T-87-seo-basics.md 決めたこと4）
      if (path === "/notfound")
        return new Response(req.method === "HEAD" ? null : "<!doctype html><h1>ページが見つかりません</h1>", {
          headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "public, max-age=600" },
        });
      // SPA の入口（Worker が SPA の経路を / に置き換えて取る）
      if (path === "/")
        return new Response("<!doctype html><div id=root></div>", {
          headers: {
            "Content-Type": "text/html; charset=utf-8",
            "Cache-Control": "public, max-age=600",
            "Content-Security-Policy": "default-src *",
            "X-Frame-Options": "ALLOWALL",
          },
        });
      // not_found_handling: none（ないファイルは 404。T-87 決めたこと3）
      return new Response(null, { status: 404 });
    },
  };
  return { seen, assets: assets as unknown as Fetcher };
}

/** 静的アセットに渡った要求（パス・クエリ・メソッド・Cookie）を記録する偽物。`/` の振り分けを確かめる */
function recordingAssets() {
  const seen: { method: string; path: string; search: string; cookie: string | null }[] = [];
  const inner = fakeAssets();
  const assets = {
    fetch: async (input: RequestInfo) => {
      const req = new Request(input);
      const url = new URL(req.url);
      seen.push({ method: req.method, path: url.pathname, search: url.search, cookie: req.headers.get("Cookie") });
      return inner.assets.fetch(req);
    },
  };
  return { seen, assets: assets as unknown as Fetcher };
}

function setup(withAssets = true) {
  const app = fakeApp();
  const a = fakeAssets();
  const bindings = { ...env, ...(withAssets ? { ASSETS: a.assets } : { ASSETS: undefined }) } as Bindings;
  const call = (path: string, init: RequestInit = {}) =>
    routeRequest(app, new Request(`https://kokohima.app${path}`, init), bindings, ctx);
  return { app, assets: a, call };
}

const expectCommon = (res: Response) => {
  for (const [k, v] of Object.entries(COMMON_HEADERS)) expect(res.headers.get(k), k).toBe(v);
};

describe("振り分け", () => {
  it("/api/ は API のアプリ、それ以外の GET・HEAD は静的アセット", async () => {
    const { app, assets, call } = setup();
    expect((await call("/api/v1/health")).status).toBe(200);
    expect(app.seen).toEqual(["/api/v1/health"]);
    // `/` は Cookie の有無で分ける（下の「/ の振り分け」）
    for (const path of ["/invites/abc", "/login"]) {
      const res = await call(path);
      expect(res.status).toBe(200);
      expect(await res.text()).toContain("<div id=root>");
    }
    const head = await call("/invites/abc", { method: "HEAD" });
    expect(head.status).toBe(200);
    expectCommon(head);
    expect(head.headers.get("Content-Security-Policy")).toBe(PAGE_CSP);
    expect(assets.seen.map((s) => s.method)).toContain("HEAD");
    expect(app.seen).toEqual(["/api/v1/health"]);
  });

  it("/privacy・/terms は静的HTMLをそのまま返し、SPA の入口（/）を取りに行かない（T-122）", async () => {
    const { app, assets, call } = setup();
    for (const path of ["/privacy", "/terms"]) {
      const res = await call(path);
      expect(res.status, path).toBe(200);
      expect(await res.text()).toContain(`${path} の本文`);
      expect(res.headers.get("Content-Security-Policy"), path).toBe(PAGE_CSP);
    }
    expect(assets.seen.map((s) => s.path)).toEqual(["/privacy", "/terms"]);
    expect(app.seen).toEqual([]);
  });

  it("/api（末尾のスラッシュなし）・/apix・//api/・/%61pi/・/API/ は画面の側に回る", async () => {
    const { app, assets, call } = setup();
    for (const path of ["/api", "/apix", "//api/v1/me", "/%61pi/v1/me", "/API/v1/me"]) {
      const res = await call(path);
      expect(res.headers.get("Content-Security-Policy"), path).toBe(PAGE_CSP);
    }
    expect(app.seen).toEqual([]);
    // どれも SPA の経路でもファイルでもないので、静的アセットを見たあと 404 のページを取る（T-87）
    expect(assets.seen.map((s) => s.path)).toEqual(["/api", "/notfound", "/apix", "/notfound", "//api/v1/me", "/notfound", "/%61pi/v1/me", "/notfound", "/API/v1/me", "/notfound"]);
  });

  it("画面の側の GET・HEAD 以外は405と Allow（/__e2e__ も）", async () => {
    const { app, assets, call } = setup();
    for (const [method, path] of [
      ["POST", "/"],
      ["OPTIONS", "/"],
      ["PUT", "/invites/x"],
      ["DELETE", "/login"],
      ["POST", "/__e2e__/login"],
    ] as const) {
      const res = await call(path, { method });
      expect(res.status, `${method} ${path}`).toBe(405);
      expect(res.headers.get("Allow")).toBe("GET, HEAD");
      expectCommon(res);
      expect(res.headers.get("Content-Security-Policy")).toBe(PAGE_CSP);
    }
    expect(app.seen).toEqual([]);
    expect(assets.seen).toEqual([]);
  });

  it("/api/ の下で API が404を返しても、画面の index.html に置き換えない", async () => {
    const { call } = setup();
    const res = await call("/api/v1/nope");
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ code: "not_found" });
    expect(res.headers.get("Content-Security-Policy")).toBe(API_CSP);
  });

  it("ASSETS がない環境（ローカル・E2E）では、どのパスも API のアプリが受ける", async () => {
    const { app, call } = setup(false);
    expect((await call("/login")).status).toBe(404);
    expect((await call("/__e2e__/login", { method: "POST" })).status).toBe(404);
    expect(app.seen).toEqual(["/login", "/__e2e__/login"]);
  });
});

describe("セキュリティのヘッダー", () => {
  it("画面の応答（HTML）：共通のヘッダーと画面用の CSP で、静的アセットの弱い値を上書きし、no-cache", async () => {
    const { call } = setup();
    const res = await call("/invites/abc");
    expectCommon(res);
    expect(res.headers.get("Content-Security-Policy")).toBe(PAGE_CSP);
    expect(res.headers.get("X-Frame-Options")).toBe("DENY");
    expect(res.headers.get("Cache-Control")).toBe("no-cache");
    expect(PAGE_CSP).toContain("script-src 'self'");
    expect(PAGE_CSP).not.toContain("unsafe-inline");
    expect(PAGE_CSP).toContain("frame-ancestors 'none'");
  });

  it("SVG・304・ヘッダーを変えられない応答にも、画面用の CSP と共通のヘッダー", async () => {
    const { call } = setup();
    const svg = await call("/icon.svg");
    expect(svg.headers.get("Content-Security-Policy")).toBe(PAGE_CSP);
    expectCommon(svg);
    const notModified = await call("/invites/abc", { headers: { "If-None-Match": '"a"' } });
    expect(notModified.status).toBe(304);
    expect(notModified.headers.get("Content-Security-Policy")).toBe(PAGE_CSP);
    // Content-Type のない304でも、SPA の経路は HTML とみなして no-cache
    expect(notModified.headers.get("Cache-Control")).toBe("no-cache");
    const moved = await call("/moved");
    expect(moved.status).toBe(307);
    expect(moved.headers.get("Content-Security-Policy")).toBe(PAGE_CSP);
    expectCommon(moved);
  });

  it("Cache-Control は /sw.js と HTML だけ no-cache。ほかの画面のファイル・405・リダイレクトは触らない", async () => {
    const { call } = setup();
    expect((await call("/", { method: "POST" })).headers.get("Cache-Control")).toBeNull();
    expect((await call("/moved")).headers.get("Cache-Control")).toBeNull();
    expect((await call("/sw.js")).headers.get("Cache-Control")).toBe("no-cache");
  });

  it("/assets/ の下の200と Content-Type のある304は1年の immutable。Content-Type のない304・HTML（見つからない資産の SPA の入口）・405・リダイレクト・ほかのパスは除く", async () => {
    const { call } = setup();
    expect((await call("/assets/app.js")).headers.get("Cache-Control")).toBe(IMMUTABLE_ASSET_CACHE);
    expect(IMMUTABLE_ASSET_CACHE).toBe("public, max-age=31536000, immutable");
    expect((await call("/assets/style.css")).headers.get("Cache-Control")).toBe(IMMUTABLE_ASSET_CACHE);
    const notModified = await call("/assets/app.js", { headers: { "If-None-Match": '"b"' } });
    expect(notModified.status).toBe(304);
    expect(notModified.headers.get("Cache-Control")).toBe(IMMUTABLE_ASSET_CACHE);
    // 見つからない資産は 404 のページ（T-87）。HTML なので no-cache のまま（長く持たせない）。条件付きでも 304 にしない
    const missing = await call("/assets/missing-abc.js");
    expect(missing.status).toBe(404);
    expect(missing.headers.get("Cache-Control")).toBe("no-cache");
    const bare = await call("/assets/missing-abc.js", { headers: { "If-None-Match": '"a"' } });
    expect(bare.status).toBe(404);
    expect(bare.headers.get("Cache-Control")).toBe("no-cache");
    const bareAsset = await call("/assets/bare.js", { headers: { "If-None-Match": '"c"' } });
    expect(bareAsset.status).toBe(304);
    expect(bareAsset.headers.get("Cache-Control")).toBeNull();
    expect((await call("/assets/app.js", { method: "POST" })).headers.get("Cache-Control")).toBeNull();
    expect((await call("/assets/moved.js")).headers.get("Cache-Control")).toBeNull();
    // 先頭が /assets/ でないもの（ハッシュの付かない public のファイル）は既定のまま
    expect((await call("/icon.svg")).headers.get("Cache-Control")).toBeNull();
    expect((await call("/%61ssets/app.js")).headers.get("Cache-Control")).toBe("no-cache");
  });

  it("API の応答：共通のヘッダーと default-src 'none' の CSP。経路が付けたヘッダーは上書きしない", async () => {
    const { call } = setup();
    const health = await call("/api/v1/health");
    expectCommon(health);
    expect(health.headers.get("Content-Security-Policy")).toBe(API_CSP);
    const own = await call("/api/v1/own-headers");
    expect(own.headers.get("Content-Security-Policy")).toBe("default-src 'none'; sandbox");
    expect(own.headers.get("Cache-Control")).toBe("public, max-age=86400, immutable");
    expect(own.headers.get("Referrer-Policy")).toBe("same-origin");
    const redirect = await call("/api/v1/redirect");
    expect(redirect.status).toBe(303);
    expect(redirect.headers.get("Location")).toBe("/login");
    expectCommon(redirect);
  });

  it("本番の Worker（createWorker）の fetch：API の応答にヘッダーが付く", async () => {
    const { handler } = createWorker();
    const res = await handler.fetch(new Request("https://kokohima.app/api/v1/health"), { ...env } as Bindings, ctx);
    expect(res.status).toBe(200);
    expectCommon(res);
    expect(res.headers.get("Content-Security-Policy")).toBe(API_CSP);
  });
});

// 紹介のページ（docs/specs/T-44-landing.md「1.」）。`/` だけを、ログインの Cookie の有無で紹介のページと SPA に分ける
describe("/ の振り分け（紹介のページ）", () => {
  function home() {
    const app = fakeApp();
    const a = recordingAssets();
    const bindings = { ...env, ASSETS: a.assets } as Bindings;
    const call = (path: string, init: RequestInit = {}) =>
      routeRequest(app, new Request(`https://kokohima.app${path}`, init), bindings, ctx);
    return { app, assets: a, call };
  }

  it("Cookie がない GET・HEAD の / は、/landing を静的アセットから取って返す", async () => {
    const { app, assets, call } = home();
    const res = await call("/");
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("<h1>ここ暇</h1>");
    const head = await call("/", { method: "HEAD" });
    expect(head.status).toBe(200);
    expect(assets.seen.map((s) => [s.method, s.path])).toEqual([
      ["GET", "/landing"],
      ["HEAD", "/landing"],
    ]);
    expect(app.seen).toEqual([]);
  });

  it("値のある __Host-kh_rt の Cookie があると、もとの / の要求をそのまま渡す（SPA の index.html）", async () => {
    const { assets, call } = home();
    for (const cookie of ["__Host-kh_rt=x", "a=1; __Host-kh_rt=abc.def; b=2", " __Host-kh_rt = x "]) {
      const res = await call("/", { headers: { Cookie: cookie } });
      expect(await res.text(), cookie).toContain("<div id=root>");
    }
    expect(assets.seen.map((s) => s.path)).toEqual(["/", "/", "/"]);
    // Cookie はそのまま渡る（値を読み替えない）
    expect(assets.seen[0]?.cookie).toBe("__Host-kh_rt=x");
  });

  it("ほかの Cookie・接頭辞のない kh_rt・値が空の __Host-kh_rt は、Cookie がないのと同じ", async () => {
    const { assets, call } = home();
    for (const cookie of ["__Host-kh_oauth=x", "kh_rt=x", "__Host-kh_rt=", "__Host-kh_rt", "x__Host-kh_rt=1", "__Host-kh_rtx=1"]) {
      const res = await call("/", { headers: { Cookie: cookie } });
      expect(await res.text(), cookie).toContain("<h1>ここ暇</h1>");
    }
    expect(new Set(assets.seen.map((s) => s.path))).toEqual(new Set(["/landing"]));
  });

  it("クエリつきの / も同じ（クエリは残す）", async () => {
    const { assets, call } = home();
    await call("/?src=x");
    await call("/?openExternalBrowser=1", { headers: { Cookie: "__Host-kh_rt=x" } });
    expect(assets.seen.map((s) => [s.path, s.search])).toEqual([
      ["/landing", "?src=x"],
      ["/", "?openExternalBrowser=1"],
    ]);
  });

  it("/ 以外（/login・/invite・/invites/abc・/privacy・/landing）は、Cookie によらず今までどおり", async () => {
    const { assets, call } = home();
    const paths = ["/login", "/invite", "/invites/abc", "/privacy", "/landing"];
    for (const path of paths) {
      await call(path);
      await call(path, { headers: { Cookie: "__Host-kh_rt=x" } });
    }
    // SPA の経路は / を取る（index.html。T-87）。/privacy（静的HTML。T-122）と /landing は静的なファイルのまま
    expect(assets.seen.map((s) => s.path)).toEqual(
      paths.flatMap((p) => (p === "/landing" || p === "/privacy" ? [p, p] : ["/", "/"])),
    );
    const other = await call("/login");
    expect(other.headers.get("Vary")).toBeNull();
  });

  it("/ の応答は、Cookie の有無どちらでも Vary: Cookie・画面の CSP・共通のヘッダー・no-cache を持つ", async () => {
    const { call } = home();
    for (const init of [{}, { headers: { Cookie: "__Host-kh_rt=x" } }]) {
      const res = await call("/", init);
      expect(res.headers.get("Vary")).toContain("Cookie");
      expect(res.headers.get("Content-Security-Policy")).toBe(PAGE_CSP);
      expectCommon(res);
      expect(res.headers.get("Cache-Control")).toBe("no-cache");
    }
  });

  it("静的アセットが Vary: Accept-Encoding を返しても、Cookie を足して両方が残る", async () => {
    const { call } = home();
    const res = await call("/");
    const vary = (res.headers.get("Vary") ?? "").split(",").map((v) => v.trim());
    expect(vary).toEqual(expect.arrayContaining(["Accept-Encoding", "Cookie"]));
  });

  it("POST / は今までどおり405で、静的アセットを呼ばない", async () => {
    const { assets, call } = home();
    const res = await call("/", { method: "POST", headers: { Cookie: "__Host-kh_rt=x" } });
    expect(res.status).toBe(405);
    expect(assets.seen).toEqual([]);
  });

  it("ASSETS がない環境では、/ は今までどおり API のアプリが受ける", async () => {
    const { app, call } = setup(false);
    expect((await call("/")).status).toBe(404);
    expect((await call("/", { headers: { Cookie: "__Host-kh_rt=x" } })).status).toBe(404);
    expect(app.seen).toEqual(["/", "/"]);
  });
});

// 紹介のページを開いた数（docs/specs/T-83-landing-source-count.md「振る舞い 1.」「3.」）
describe("/ の紹介のページを開いた数", () => {
  const SAFARI =
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";
  /** 2026-12-01 09:00（日本時間） */
  const NOW = Date.parse("2026-12-01T00:00:00Z");

  function counting(db: D1Database = env.DB, landingStatus = 200, rateLimit: AppDeps["rateLimit"] = async () => "allowed") {
    const app = fakeApp();
    const a = recordingAssets();
    const assets = {
      fetch: async (input: RequestInfo) => {
        const res = await a.assets.fetch(input);
        return new URL(new Request(input).url).pathname === "/landing" && landingStatus !== 200
          ? new Response(null, { status: landingStatus })
          : res;
      },
    } as unknown as Fetcher;
    const bindings = { ...env, DB: db, ASSETS: assets } as Bindings;
    const pending: Promise<unknown>[] = [];
    const waitCtx = { ...ctx, waitUntil: (p: Promise<unknown>) => void pending.push(p) } as unknown as ExecutionContext;
    const call = (path: string, init: RequestInit = {}) =>
      routeRequest(
        app,
        new Request(`https://kokohima.app${path}`, { ...init, headers: { "User-Agent": SAFARI, ...init.headers } }),
        bindings,
        waitCtx,
        { now: () => NOW, rateLimit },
      );
    return { call, pending, settle: () => Promise.all(pending) };
  }

  const rows = async () =>
    (await env.DB.prepare("SELECT day, page, source, host, views FROM landing_daily_counts ORDER BY source").all()).results;

  beforeEach(async () => {
    await env.DB.prepare("DELETE FROM landing_daily_counts").run();
  });

  it("Cookie なしの GET / で page='landing' の行が1つ増える（waitUntil に渡る）。同じ日・同じ来た元は1行で数が増える", async () => {
    const c = counting();
    const res = await c.call("/?src=tiktok");
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("<h1>ここ暇</h1>");
    expect(c.pending).toHaveLength(1);
    await c.call("/", { headers: { Referer: "https://vm.tiktok.com/abc" } });
    await c.call("/", { headers: { Referer: "https://www.google.co.jp/" } });
    await c.settle();
    expect(await rows()).toEqual([
      { day: "2026-12-01", page: "landing", source: "search", host: "", views: 1 },
      { day: "2026-12-01", page: "landing", source: "tiktok", host: "", views: 2 },
    ]);
  });

  it("Cookie ありの /・HEAD /・/privacy・/landing・POST /・紹介のページが 200 でないときは増えない", async () => {
    const c = counting();
    await c.call("/", { headers: { Cookie: "__Host-kh_rt=x" } });
    await c.call("/", { method: "HEAD" });
    await c.call("/privacy");
    await c.call("/landing");
    await c.call("/", { method: "POST" });
    const notModified = await c.call("/", { headers: { "If-None-Match": '"a"' } });
    expect(notModified.status).toBe(304);
    const missing = counting(env.DB, 404);
    expect((await missing.call("/")).status).toBe(404);
    await Promise.all([c.settle(), missing.settle()]);
    expect(c.pending).toHaveLength(0);
    expect(missing.pending).toHaveLength(0);
    expect(await rows()).toEqual([]);
  });

  it("ガチャ（/gacha と番号の正しい /gacha/r/<番号>）は、ログインの Cookie があっても page='gacha' で数える。ない番号（/gacha へのリダイレクト）は数えない（T-83 決めたこと9・T-86 決めたこと8）", async () => {
    const c = counting();
    expect((await c.call("/gacha?src=friend")).status).toBe(200);
    expect((await c.call("/gacha/r/37", { headers: { Cookie: "__Host-kh_rt=x", Referer: "https://x.com/home" } })).status).toBe(200);
    expect((await c.call("/gacha/r/999")).status).toBe(302);
    expect((await c.call("/gacha/r/abc")).status).toBe(302);
    await c.call("/gacha/r/37", { method: "HEAD" });
    await c.settle();
    expect(await rows()).toEqual([
      { day: "2026-12-01", page: "gacha", source: "friend", host: "", views: 1 },
      { day: "2026-12-01", page: "gacha", source: "x", host: "", views: 1 },
    ]);
  });

  it("ない /gacha/xyz・/gachax（404。T-87）、/gacha/（この偽物では 404。本番は静的アセットが /gacha へ 307）と、/gacha・/gacha/r/<番号> の HEAD は数えない", async () => {
    const c = counting();
    for (const path of ["/gacha/xyz", "/gacha/", "/gachax"]) expect((await c.call(path)).status, path).toBe(404);
    expect((await c.call("/gacha", { method: "HEAD" })).status).toBe(200);
    expect((await c.call("/gacha/r/37", { method: "HEAD" })).status).toBe(200);
    await c.settle();
    expect(c.pending).toHaveLength(0);
    expect(await rows()).toEqual([]);
  });

  it("数える前に、RL_PUBLIC の page_views:<IP> で同じ IP の数え過ぎを抑える。超えても返事は同じ", async () => {
    const calls: [string, string][] = [];
    let remaining = 1;
    const c = counting(env.DB, 200, async (_env, limiter, key) => {
      calls.push([limiter, key]);
      return remaining-- > 0 ? "allowed" : "limited";
    });
    const first = await c.call("/gacha", { headers: { "CF-Connecting-IP": "198.51.100.4" } });
    const second = await c.call("/gacha", { headers: { "CF-Connecting-IP": "198.51.100.4" } });
    await c.settle();
    expect(second.status).toBe(first.status);
    expect(await second.text()).toBe(await first.text());
    expect(calls).toEqual([
      ["RL_PUBLIC", "page_views:ip4:198.51.100.4"],
      ["RL_PUBLIC", "page_views:ip4:198.51.100.4"],
    ]);
    expect((await rows()).map((r) => r.views)).toEqual([1]);
  });

  it("上限を判定できない（unavailable）ときは、ほかの経路と同じく通して数える（T-18）", async () => {
    const c = counting(env.DB, 200, async () => "unavailable");
    expect((await c.call("/gacha", { headers: { "CF-Connecting-IP": "198.51.100.5" } })).status).toBe(200);
    await c.settle();
    expect((await rows()).map((r) => r.views)).toEqual([1]);
  });

  it("ボットは数えない", async () => {
    const c = counting();
    await c.call("/", { headers: { "User-Agent": "Slackbot-LinkExpanding 1.0" } });
    await c.settle();
    expect(await rows()).toEqual([]);
  });

  it("D1 が失敗しても紹介のページは 200 で同じ本文とヘッダーで返り、landing_count_failed が出る", async () => {
    const lines: string[] = [];
    const spy = vi.spyOn(console, "log").mockImplementation((line: unknown) => void lines.push(String(line)));
    try {
      const broken = {
        prepare: () => {
          throw new TypeError("D1 down");
        },
      } as unknown as D1Database;
      const ok = await counting().call("/");
      const c = counting(broken);
      const res = await c.call("/");
      await c.settle();
      expect(res.status).toBe(200);
      expect(await res.text()).toBe(await ok.text());
      expect([...res.headers.entries()]).toEqual([...ok.headers.entries()]);
      expect(lines.map((l) => JSON.parse(l))).toEqual([{ event: "landing_count_failed", name: "TypeError" }]);
    } finally {
      spy.mockRestore();
    }
  });
});

// ログインの画面を開いた数（docs/specs/T-85-signup-funnel.md「振る舞い 1.」）
describe("/login のログインの画面を開いた数（login_view）", () => {
  const SAFARI =
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";
  const LINE_UA =
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Safari Line/13.16.0";
  const TIKTOK_UA =
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 musical_ly_32.5.0 BytedanceWebview/d8a21c6";
  /** 2026-12-01 09:00（日本時間） */
  const NOW = Date.parse("2026-12-01T00:00:00Z");

  function counting(db: D1Database = env.DB, rateLimit: AppDeps["rateLimit"] = async () => "allowed") {
    const app = fakeApp();
    const a = recordingAssets();
    const bindings = { ...env, DB: db, ASSETS: a.assets } as Bindings;
    const pending: Promise<unknown>[] = [];
    const waitCtx = { ...ctx, waitUntil: (p: Promise<unknown>) => void pending.push(p) } as unknown as ExecutionContext;
    const call = (path: string, init: RequestInit = {}) =>
      routeRequest(
        app,
        new Request(`https://kokohima.app${path}`, { ...init, headers: { "User-Agent": SAFARI, ...init.headers } }),
        bindings,
        waitCtx,
        { now: () => NOW, rateLimit },
      );
    return { call, pending, seen: a.seen, settle: () => Promise.all(pending) };
  }

  const rows = async () =>
    (
      await env.DB.prepare(
        "SELECT day, step, provider, detail, browser, count FROM login_funnel_daily_counts ORDER BY detail, browser",
      ).all()
    ).results;

  beforeEach(async () => {
    await env.DB.prepare("DELETE FROM login_funnel_daily_counts").run();
  });

  it("GET /login の 200 で login_view が from・アプリ内ブラウザの種類ごとに1つ増える（waitUntil に渡る）。ログインの Cookie によらない", async () => {
    const c = counting();
    const res = await c.call("/login?from=lp_hero");
    expect(res.status).toBe(200);
    expect(c.pending).toHaveLength(1);
    // 静的アセットには、パスを / にした要求（クエリはそのまま）を渡す（SPA の入口。T-87）
    expect(c.seen.at(-1)).toMatchObject({ path: "/", search: "?from=lp_hero" });
    await c.call("/login?from=lp_hero");
    await c.call("/login?from=lp_header", { headers: { "User-Agent": LINE_UA } });
    await c.call("/login?from=lp_end", { headers: { "User-Agent": TIKTOK_UA, Cookie: "__Host-kh_rt=x" } });
    await c.call("/login");
    await c.call("/login?from=tiktok");
    await c.settle();
    expect(await rows()).toEqual([
      { day: "2026-12-01", step: "login_view", provider: "", detail: "lp_end", browser: "tiktok", count: 1 },
      { day: "2026-12-01", step: "login_view", provider: "", detail: "lp_header", browser: "line", count: 1 },
      { day: "2026-12-01", step: "login_view", provider: "", detail: "lp_hero", browser: "normal", count: 2 },
      { day: "2026-12-01", step: "login_view", provider: "", detail: "other", browser: "normal", count: 2 },
    ]);
  });

  it("HEAD・304・ボット・ログインの失敗で戻った /login?error=・/login 以外（/login/・/loginx・/auth/complete）は増えない", async () => {
    const c = counting();
    expect((await c.call("/login", { method: "HEAD" })).status).toBe(200);
    expect((await c.call("/login", { headers: { "If-None-Match": '"a"' } })).status).toBe(304);
    await c.call("/login", { headers: { "User-Agent": "Slackbot-LinkExpanding 1.0" } });
    await c.call("/login", { headers: { "User-Agent": "" } });
    for (const path of ["/login/", "/loginx", "/auth/complete", "/login?error=login_failed"]) await c.call(path);
    await c.settle();
    expect(c.pending).toHaveLength(0);
    expect(await rows()).toEqual([]);
  });

  it("数える前に、RL_PUBLIC の page_views:<IP> で同じ IP の数え過ぎを抑える。超えても返事は同じ", async () => {
    const calls: [string, string][] = [];
    let remaining = 1;
    const c = counting(env.DB, async (_env, limiter, key) => {
      calls.push([limiter, key]);
      return remaining-- > 0 ? "allowed" : "limited";
    });
    const first = await c.call("/login", { headers: { "CF-Connecting-IP": "198.51.100.4" } });
    const second = await c.call("/login", { headers: { "CF-Connecting-IP": "198.51.100.4" } });
    await c.settle();
    expect(second.status).toBe(first.status);
    expect(await second.text()).toBe(await first.text());
    expect(calls).toEqual([
      ["RL_PUBLIC", "page_views:ip4:198.51.100.4"],
      ["RL_PUBLIC", "page_views:ip4:198.51.100.4"],
    ]);
    expect((await rows()).map((r) => r.count)).toEqual([1]);
  });

  it("D1 が失敗してもログインの画面は 200 で同じ本文とヘッダーで返り、funnel_count_failed（name だけ）が出る", async () => {
    const lines: string[] = [];
    const spy = vi.spyOn(console, "log").mockImplementation((line: unknown) => void lines.push(String(line)));
    try {
      const broken = {
        prepare: () => {
          throw new TypeError("D1 down 198.51.100.4");
        },
      } as unknown as D1Database;
      const fine = counting();
      const ok = await fine.call("/login?from=lp_hero");
      await fine.settle();
      const c = counting(broken);
      const res = await c.call("/login?from=lp_hero");
      await c.settle();
      expect(res.status).toBe(200);
      expect(await res.text()).toBe(await ok.text());
      expect([...res.headers.entries()]).toEqual([...ok.headers.entries()]);
      expect(lines.map((l) => JSON.parse(l))).toEqual([{ event: "funnel_count_failed", name: "TypeError" }]);
    } finally {
      spy.mockRestore();
    }
  });

  it("表には User-Agent・IP・クエリの値を残さない", async () => {
    const c = counting();
    await c.call("/login?from=lp_hero&returnTo=%2Fsecret", { headers: { "User-Agent": LINE_UA, "CF-Connecting-IP": "198.51.100.4" } });
    await c.settle();
    const dump = JSON.stringify(await rows());
    for (const s of ["Line/13", "198.51.100", "secret", "Mozilla"]) expect(dump).not.toContain(s);
  });
});

describe("apple-app-site-association（docs/specs/T-72-ios-app.md「API」）", () => {
  const PATH = "/.well-known/apple-app-site-association";
  function setupWith(teamId: string, withAssets = true) {
    const app = fakeApp();
    const a = fakeAssets();
    const bindings = { ...env, APPLE_TEAM_ID: teamId, ASSETS: withAssets ? a.assets : undefined } as Bindings;
    const call = (path: string, init: RequestInit = {}) =>
      routeRequest(app, new Request(`https://kokohima.app${path}`, init), bindings, ctx);
    return { app, assets: a, call };
  }

  it("Team ID の形なら200の JSON。appIDs は <TEAM>.app.kokohima、/api/・/auth/ などを除いてほかを開く", async () => {
    const { call } = setupWith("ABCDE12345");
    const res = await call(PATH);
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("application/json");
    expect(res.headers.get("Cache-Control")).toBe("public, max-age=3600");
    expect(await res.json()).toEqual({
      applinks: {
        details: [
          {
            appIDs: ["ABCDE12345.app.kokohima"],
            components: [
              { "/": "/api/*", exclude: true },
              { "/": "/auth/*", exclude: true },
              { "/": "/landing*", exclude: true },
              { "/": "/gacha", exclude: true },
              { "/": "/gacha/*", exclude: true },
              { "/": "/privacy", exclude: true },
              { "/": "/terms", exclude: true },
              { "/": "/.well-known/*", exclude: true },
              { "/": "*" },
            ],
          },
        ],
      },
    });
  });

  it("共通のセキュリティのヘッダーと API の CSP。リダイレクトしない", async () => {
    const res = await setupWith("ABCDE12345").call(PATH);
    expectCommon(res);
    expect(res.headers.get("Content-Security-Policy")).toBe(API_CSP);
    expect(res.headers.get("Location")).toBeNull();
  });

  it("HEAD は本文なしの200", async () => {
    const res = await setupWith("ABCDE12345").call(PATH, { method: "HEAD" });
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("");
  });

  it("Team ID が空・e2e-unused・小文字・11文字・9文字なら、本文のない404", async () => {
    for (const teamId of ["", "e2e-unused", "abcde12345", "ABCDE123456", "ABCDE1234"]) {
      const res = await setupWith(teamId).call(PATH);
      expect(res.status, teamId).toBe(404);
      expect(await res.text(), teamId).toBe("");
      expectCommon(res);
    }
  });

  it("GET・HEAD 以外は405と Allow", async () => {
    for (const method of ["POST", "PUT", "DELETE"]) {
      const res = await setupWith("ABCDE12345").call(PATH, { method });
      expect(res.status, method).toBe(405);
      expect(res.headers.get("Allow")).toBe("GET, HEAD");
    }
  });

  it("ASSETS があってもなくても、静的アセット・API のアプリより先に返す", async () => {
    for (const withAssets of [true, false]) {
      const { app, assets, call } = setupWith("ABCDE12345", withAssets);
      expect((await call(PATH)).status).toBe(200);
      expect(app.seen).toEqual([]);
      expect(assets.seen).toEqual([]);
    }
  });

  it("ほかの .well-known のパス・末尾のスラッシュつきは今までどおり画面の側（静的アセット。なければ 404。T-87）", async () => {
    const { assets, call } = setupWith("ABCDE12345");
    expect((await call("/.well-known/apple-app-site-association/")).status).toBe(404);
    expect((await call("/.well-known/assetlinks.json")).status).toBe(404);
    expect(assets.seen.map((s) => s.path)).toEqual(["/.well-known/apple-app-site-association/", "/notfound", "/.well-known/assetlinks.json", "/notfound"]);
  });
});

// リンクの受け口を開いた数（docs/specs/T-128-invite-funnel.md「振る舞い 1.」）
describe("リンクの受け口を開いた数（invite_view）", () => {
  const SAFARI =
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";
  const LINE_UA =
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Safari Line/13.16.0";
  /** 2026-12-01 09:00（日本時間） */
  const NOW = Date.parse("2026-12-01T00:00:00Z");

  function counting(db: D1Database = env.DB, rateLimit: AppDeps["rateLimit"] = async () => "allowed") {
    const a = recordingAssets();
    const bindings = { ...env, DB: db, ASSETS: a.assets } as Bindings;
    const pending: Promise<unknown>[] = [];
    const waitCtx = { ...ctx, waitUntil: (p: Promise<unknown>) => void pending.push(p) } as unknown as ExecutionContext;
    const call = (path: string, init: RequestInit = {}) =>
      routeRequest(
        fakeApp(),
        new Request(`https://kokohima.app${path}`, { ...init, headers: { "User-Agent": SAFARI, ...init.headers } }),
        bindings,
        waitCtx,
        { now: () => NOW, rateLimit },
      );
    return { call, pending, settle: () => Promise.all(pending) };
  }

  const rows = async () =>
    (
      await env.DB.prepare(
        "SELECT day, step, provider, detail, browser, count FROM login_funnel_daily_counts ORDER BY detail, browser",
      ).all()
    ).results;

  beforeEach(async () => {
    await env.DB.prepare("DELETE FROM login_funnel_daily_counts").run();
  });

  it("/invite・/group・/ring・/kokodou の GET の 200 で、種類・アプリ内ブラウザの種類ごとに1つ増える（/ring はグループ）", async () => {
    const c = counting();
    for (const path of ["/invite", "/invite", "/group", "/ring", "/kokodou"]) expect((await c.call(path)).status).toBe(200);
    await c.call("/invite", { headers: { "User-Agent": LINE_UA, Cookie: "__Host-kh_rt=x" } });
    await c.settle();
    expect(await rows()).toEqual([
      { day: "2026-12-01", step: "invite_view", provider: "", detail: "friend", browser: "line", count: 1 },
      { day: "2026-12-01", step: "invite_view", provider: "", detail: "friend", browser: "normal", count: 2 },
      { day: "2026-12-01", step: "invite_view", provider: "", detail: "group", browser: "normal", count: 2 },
      { day: "2026-12-01", step: "invite_view", provider: "", detail: "kokodou", browser: "normal", count: 1 },
    ]);
  });

  it("HEAD・304・ボット（リンクのカードを取りに来る要求）・受け口でない SPA の経路は増えない", async () => {
    const c = counting();
    expect((await c.call("/invite", { method: "HEAD" })).status).toBe(200);
    expect((await c.call("/invite", { headers: { "If-None-Match": '"a"' } })).status).toBe(304);
    await c.call("/invite", { headers: { "User-Agent": "facebookexternalhit/1.1" } });
    await c.call("/group", { headers: { "User-Agent": "Twitterbot/1.0" } });
    await c.call("/kokodou", { headers: { "User-Agent": "" } });
    for (const path of ["/invites", "/friends", "/start", "/rings/abc"]) await c.call(path);
    await c.settle();
    expect(c.pending).toHaveLength(0);
    expect(await rows()).toEqual([]);
  });

  it("RL_PUBLIC の page_views:<IP> を超えたら数えない。返事は同じ", async () => {
    let remaining = 1;
    const c = counting(env.DB, async () => (remaining-- > 0 ? "allowed" : "limited"));
    const first = await c.call("/invite", { headers: { "CF-Connecting-IP": "198.51.100.4" } });
    const second = await c.call("/invite", { headers: { "CF-Connecting-IP": "198.51.100.4" } });
    await c.settle();
    expect(second.status).toBe(first.status);
    expect(await second.text()).toBe(await first.text());
    expect(await rows()).toEqual([{ day: "2026-12-01", step: "invite_view", provider: "", detail: "friend", browser: "normal", count: 1 }]);
  });

  it("D1 が失敗しても受け口の画面は 200 で同じ本文（リンクのカード）で返る", async () => {
    const failing = {
      prepare: () => {
        throw new TypeError("D1 down");
      },
    } as unknown as D1Database;
    const ok = await counting().call("/invite");
    const c = counting(failing);
    const res = await c.call("/invite");
    await c.settle();
    expect(res.status).toBe(200);
    expect(await res.text()).toBe(await ok.text());
  });
});
