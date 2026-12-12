import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { Hono } from "hono";
import { GACHA_ITEMS } from "@kokohima/shared/gacha";
import type { AppEnv, Bindings } from "../src/env";
import { API_CSP, COMMON_HEADERS, PAGE_CSP } from "../src/http/securityHeaders";
import { isGachaResultPath } from "../src/http/gacha";
import { routeRequest } from "../src/worker";
import { GACHA_JS_GZIP_LIMIT, gachaDistProblems, gachaScriptUrls } from "../scripts/lib/gacha.mjs";

// 暇つぶしガチャの振り分け（docs/specs/T-84-gacha.md「振る舞い 5.」、docs/specs/T-86-gacha-spin.md 決めたこと8、セキュリティの要件3・5、「テスト計画」の Worker と経路の干渉）

const ctx = { waitUntil: () => undefined, passThroughOnException: () => undefined, props: {} } as unknown as ExecutionContext;

function setup() {
  const apiSeen: string[] = [];
  const api = new Hono<AppEnv>();
  api.get("/api/v1/health", (c) => c.json({ status: "ok" }));
  api.all("*", (c) => c.json({ code: "not_found" }, 404));
  const app = {
    fetch: (req: Request, e: Bindings, x: ExecutionContext) => {
      apiSeen.push(new URL(req.url).pathname);
      return api.fetch(req, e, x);
    },
  };
  const assetsSeen: { method: string; path: string; search: string; conditional: boolean }[] = [];
  const assets = {
    fetch: async (input: RequestInfo) => {
      const req = new Request(input);
      const url = new URL(req.url);
      assetsSeen.push({ method: req.method, path: url.pathname, search: url.search, conditional: req.headers.has("If-None-Match") });
      if (req.headers.has("If-None-Match")) return new Response(null, { status: 304, headers: { ETag: '"a"' } });
      const html = (body: string) =>
        new Response(req.method === "HEAD" ? null : body, {
          headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "public, max-age=600", ETag: '"x"' },
        });
      if (url.pathname.startsWith("/gacha/r/")) return html(`<!doctype html><h2>結果 ${url.pathname}</h2>`);
      if (url.pathname === "/gacha") return html("<!doctype html><h1>暇つぶしガチャ</h1>");
      if (url.pathname === "/landing") return html("<!doctype html><h1>ここ暇</h1>");
      if (url.pathname === "/notfound") return html("<!doctype html><h1>ページが見つかりません</h1>");
      if (url.pathname === "/") return html("<!doctype html><div id=root></div>");
      // not_found_handling: none（docs/specs/T-87-seo-basics.md 決めたこと3）
      return new Response(null, { status: 404 });
    },
  } as unknown as Fetcher;
  const bindings = { ...env, ASSETS: assets } as Bindings;
  const call = (path: string, init: RequestInit = {}) => routeRequest(app, new Request(`https://kokohima.app${path}`, init), bindings, ctx);
  return { call, apiSeen, assetsSeen };
}

const expectPageHeaders = (res: Response) => {
  for (const [k, v] of Object.entries(COMMON_HEADERS)) expect(res.headers.get(k), k).toBe(v);
  expect(res.headers.get("Content-Security-Policy")).toBe(PAGE_CSP);
  expect(res.headers.get("Cache-Control")).toBe("no-cache");
  expect(res.headers.get("Set-Cookie")).toBeNull();
};

describe("/gacha/r/<id> の振り分け", () => {
  // `?src=` が決めた種類なら来た元の Cookie だけは置く（docs/specs/T-125-signup-src-fix.md 決めたこと3。test/signupSrcCookie.test.ts）
  it("データにある番号は静的アセットに渡す（クエリはそのまま）。セキュリティのヘッダーが付き、src がなければ Set-Cookie を返さない", async () => {
    const { call, assetsSeen } = setup();
    for (const id of [1, 37, 100]) {
      const res = await call(`/gacha/r/${id}?ref=share`);
      expect(res.status).toBe(200);
      expect(await res.text()).toContain(`結果 /gacha/r/${id}`);
      expectPageHeaders(res);
    }
    expect(assetsSeen.map((s) => s.path + s.search)).toEqual(["/gacha/r/1?ref=share", "/gacha/r/37?ref=share", "/gacha/r/100?ref=share"]);
    expect(GACHA_ITEMS.some((it) => it.id === 100)).toBe(true);
  });

  it.each(["0", "-1", "abc", "201", "99999", "999999", "1.5", "037", "1e1", "37/", "37.html", "%33%37", "%3Cscript%3E", "<script>", "", "37/x"])(
    "/gacha/r/%s は /gacha へ 302（Location は固定。SPA・静的アセット・API に渡さない）",
    async (seg) => {
      const { call, assetsSeen, apiSeen } = setup();
      const res = await call(`/gacha/r/${seg}`);
      expect(res.status).toBe(302);
      expect(res.headers.get("Location")).toBe("/gacha");
      expect(await res.text()).toBe("");
      for (const [k, v] of Object.entries(COMMON_HEADERS)) expect(res.headers.get(k), k).toBe(v);
      expect(res.headers.get("Set-Cookie")).toBeNull();
      expect(assetsSeen).toEqual([]);
      expect(apiSeen).toEqual([]);
    },
  );

  it("/gacha/r（末尾のスラッシュなし）・HEAD・クエリ付き・条件付きの要求も /gacha へ 302（クエリを渡さない）。POST は今までどおり 405", async () => {
    const { call, assetsSeen } = setup();
    for (const [path, init] of [
      ["/gacha/r", {}],
      ["/gacha/r/999", { method: "HEAD" }],
      ["/gacha/r/999?x=%3Cscript%3E", { headers: { "If-None-Match": '"a"', Cookie: "__Host-kh_rt=x" } }],
    ] as [string, RequestInit][]) {
      const res = await call(path, init);
      expect(res.status, path).toBe(302);
      expect(res.headers.get("Location"), path).toBe("/gacha");
    }
    expect(assetsSeen).toEqual([]);
    const post = await call("/gacha/r/1", { method: "POST" });
    expect(post.status).toBe(405);
  });
});

describe("経路の干渉（セキュリティの要件5）", () => {
  it("ガチャの経路は /gacha と /gacha/ で始まるものだけ。/gachax のような似た名前はガチャにならない", () => {
    expect(isGachaResultPath("/gacha/r/1")).toBe(true);
    expect(isGachaResultPath("/gacha/r")).toBe(true);
    for (const p of ["/gacha", "/gachax", "/gachax/r/1", "/gacha/rx/1", "/x/gacha/r/1", "/GACHA/r/1", "/%67acha/r/1", "/api/gacha/r/1"]) {
      expect(isGachaResultPath(p), p).toBe(false);
    }
  });

  it("/gacha はそのまま静的アセット（gacha.html）。/gachax はガチャでも SPA でもないので 404（T-87）", async () => {
    const { call, assetsSeen } = setup();
    expect(await (await call("/gacha?budget=free")).text()).toContain("暇つぶしガチャ");
    const other = await call("/gachax/r/999");
    expect(other.status).toBe(404);
    expect(await other.text()).toContain("ページが見つかりません");
    expect(assetsSeen.map((s) => s.path)).toEqual(["/gacha", "/gachax/r/999", "/notfound"]);
  });

  it.each(["//gacha/r/x", "/gacha//r/x", "/gacha/r/%2e%2e/", "/gacha/r/%2e%2e/api/v1/health", "//api/v1/health"])(
    "%s はガチャのリダイレクトか 404 で、/api には届かない",
    async (path) => {
      const { call, apiSeen } = setup();
      const res = await call(path);
      expect([302, 404]).toContain(res.status);
      const body = await res.text();
      if (res.status === 302) expect(res.headers.get("Location")).toBe("/gacha");
      else expect(body).toContain("ページが見つかりません");
      expect(res.headers.get("Content-Security-Policy")).toBe(PAGE_CSP);
      expect(apiSeen).toEqual([]);
    },
  );

  it("/api/...・/login・/auth/...・/invite・/settings・/ の振り分けは変わらない", async () => {
    const { call, apiSeen, assetsSeen } = setup();
    const health = await call("/api/v1/health");
    expect(health.status).toBe(200);
    expect(health.headers.get("Content-Security-Policy")).toBe(API_CSP);
    expect((await call("/api/v1/gacha/r/1")).status).toBe(404);
    expect(apiSeen).toEqual(["/api/v1/health", "/api/v1/gacha/r/1"]);
    for (const path of ["/login", "/auth/complete", "/invite", "/settings", "/invites/abc"]) {
      const res = await call(path);
      expect(res.status, path).toBe(200);
      expect(await res.text(), path).toContain("<div id=root>");
    }
    expect(await (await call("/")).text()).toContain("<h1>ここ暇</h1>");
    // SPA の経路は / を取る（index.html。docs/specs/T-87-seo-basics.md 決めたこと3）
    expect(assetsSeen.map((s) => s.path)).toEqual(["/", "/", "/", "/", "/", "/landing"]);
  });
});

describe("ガチャのビルドの検査（check-web-dist.mjs）", () => {
  const head = `<link rel="modulepreload" crossorigin href="/assets/p.js"><script type="module" crossorigin src="/assets/gacha-a.js"></script>`;
  const page = (extra = "") =>
    `<!doctype html><html><head>${head}</head><body><h2>x</h2><script type="application/json" id="gacha-data">{}</script>${extra}</body></html>`;
  const ok = () => {
    const pages = new Map<string, string>([
      ["gacha.html", page()],
      ["gacha/r/1.html", page()],
      ["gacha/r/2.html", page()],
    ]);
    return { pages, ids: [1, 2], jsGzipBytes: 6000 };
  };

  it("正しいビルドは通る。JavaScript の URL を読む", () => {
    expect(gachaDistProblems(ok())).toEqual([]);
    expect(gachaScriptUrls(page())).toEqual(["/assets/gacha-a.js", "/assets/p.js"]);
  });

  it("結果のページが足りない・余る・gacha.html がない・404 のページが残っていると止まる", () => {
    const missing = ok();
    missing.pages.delete("gacha/r/2.html");
    expect(gachaDistProblems(missing)).toEqual([expect.stringContaining("gacha/r/2.html がありません")]);
    const extra = ok();
    extra.pages.set("gacha/r/3.html", page());
    expect(gachaDistProblems(extra)).toEqual([expect.stringContaining("データにない結果のページ")]);
    const none = ok();
    none.pages.delete("gacha.html");
    expect(gachaDistProblems(none)).toEqual([expect.stringContaining("gacha.html がありません")]);
    const stale = ok();
    stale.pages.set("gacha/404.html", "<!doctype html><h2>この結果はありません</h2>");
    expect(gachaDistProblems(stale)).toEqual([expect.stringContaining("gacha/404.html があります")]);
  });

  it("インラインの script・外のオリジンの script・style・コメント・外を指す href で止まる", () => {
    const cases: [string, string, RegExp][] = [
      ["gacha/r/1.html", page("<script>alert(1)</script>"), /インラインの script/],
      ["gacha/r/1.html", page('<script src="https://ads.example/x.js"></script>'), /外のオリジンの script/],
      ["gacha/r/1.html", page('<script src="//ads.example/x.js"></script>'), /外のオリジンの script/],
      ["gacha.html", page("<style>a{}</style>"), /style 要素/],
      ["gacha.html", page('<p style="color:red">x</p>'), /style 属性/],
      ["gacha.html", page("<!--gacha:card-->"), /コメント/],
      ["gacha.html", page('<a href="https://ads.example/">x</a>'), /外のオリジンを指す href/],
    ];
    for (const [name, html, message] of cases) {
      const input = ok();
      input.pages.set(name, html);
      expect(gachaDistProblems(input), `${name} ${html}`).toEqual(expect.arrayContaining([expect.stringMatching(message)]));
    }
  });

  it("JavaScript が gzip で 20KB を超える・見つからないと止まる", () => {
    expect(GACHA_JS_GZIP_LIMIT).toBe(20 * 1024);
    expect(gachaDistProblems({ ...ok(), jsGzipBytes: 20 * 1024 + 1 })).toEqual([expect.stringContaining("gzip")]);
    expect(gachaDistProblems({ ...ok(), jsGzipBytes: null })).toEqual([expect.stringContaining("見つかりません")]);
  });
});
