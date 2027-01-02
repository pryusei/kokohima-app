import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { Hono } from "hono";
import type { AppEnv, Bindings } from "../src/env";
import { routeRequest } from "../src/worker";

// 紹介のページの応答で来た元の Cookie を置く（docs/specs/T-92-signup-src-first-friend.md 決めたこと2。Issue #346 の C1・C3）。
// 紹介のページは JavaScript なしのまま。引き継ぎは Worker の応答だけで行う

// 紹介のページ（apps/web/landing.html）のリンクの形をまねたもの
const LANDING_HTML =
  '<!doctype html><h1>ここ暇</h1><a href="/login?from=lp_header">ログイン</a><a href="/login?from=lp_hero">はじめる</a>' +
  '<a href="/gacha">ガチャ</a><a href="/privacy">プライバシー ポリシー</a>';

const ctx = { waitUntil: () => undefined, passThroughOnException: () => undefined, props: {} } as unknown as ExecutionContext;

/** 静的アセットの ETag（本物のアセットと同じく、If-None-Match が合えば 304 を返す） */
const ASSET_ETAG = '"asset-v1"';

function setup() {
  const api = new Hono<AppEnv>();
  api.all("*", (c) => c.json({ code: "not_found" }, 404));
  const app = { fetch: (req: Request, e: Bindings, x: ExecutionContext) => api.fetch(req, e, x) };
  /** アセットに届いた要求の If-None-Match（届いた順） */
  const conditional: (string | null)[] = [];
  const page = (body: string) =>
    new Response(body, { headers: { "Content-Type": "text/html; charset=utf-8", ETag: ASSET_ETAG, "Last-Modified": "Fri, 05 Dec 2026 00:00:00 GMT" } });
  const assets = {
    fetch: async (input: RequestInfo) => {
      const req = new Request(input);
      const path = new URL(req.url).pathname;
      conditional.push(req.headers.get("If-None-Match"));
      const known = path === "/landing" || path === "/" || path === "/gacha" || path.startsWith("/gacha/r/");
      if (known && req.headers.get("If-None-Match") === ASSET_ETAG) return new Response(null, { status: 304, headers: { ETag: ASSET_ETAG } });
      if (path === "/landing") return page(LANDING_HTML);
      if (known) return page("<!doctype html><div id=root></div>");
      return new Response(null, { status: 404 });
    },
  } as unknown as Fetcher;
  const bindings = { ...env, ASSETS: assets } as Bindings;
  const call = (path: string, headers: Record<string, string> = {}, method = "GET") =>
    routeRequest(app, new Request(`https://kokohima.app${path}`, { method, headers: { "User-Agent": "Mozilla/5.0 Safari", ...headers } }), bindings, ctx, {
      now: () => Date.parse("2026-12-05T03:00:00Z"),
      rateLimit: async () => "allowed",
    });
  return Object.assign(call, { conditional });
}

/** 本文の a の href を順に */
const hrefs = async (res: Response) => [...(await res.text()).matchAll(/href="([^"]*)"/g)].map((m) => m[1]);

const srcCookie = (res: Response) => res.headers.getSetCookie().find((c) => c.startsWith("__Host-kh_src=")) ?? null;

describe("紹介のページで来た元の Cookie を置く", () => {
  it("決めた種類の ?src= なら、短い Cookie（__Host-・HttpOnly・Secure・SameSite=Lax・1時間）を置く", async () => {
    const call = setup();
    const res = await call("/?src=instagram");
    expect(res.status).toBe(200);
    expect(srcCookie(res)).toBe("__Host-kh_src=instagram; Path=/; Max-Age=604800; HttpOnly; Secure; SameSite=Lax");
  });

  it("未指定・知らない値で、Referer も決めた種類でなければ置かない", async () => {
    const call = setup();
    for (const path of ["/", "/?src=evil", "/?src="]) {
      expect(srcCookie(await call(path)), path).toBeNull();
      expect(srcCookie(await call(path, { Referer: "https://www.google.com/" })), path).toBeNull();
    }
  });

  it("?src= がなくても Referer が決めた種類なら、その種類の Cookie を置いてログインリンクにも載せる（T-127 決めたこと2）", async () => {
    const call = setup();
    const res = await call("/", { Referer: "https://t.co/abc" });
    expect(srcCookie(res)).toBe("__Host-kh_src=x; Path=/; Max-Age=604800; HttpOnly; Secure; SameSite=Lax");
    expect((await hrefs(res))[0]).toBe("/login?from=lp_header&src=x");
    // ?src= があれば Referer より優先する（営業リプライの x_reply）
    expect(srcCookie(await call("/?src=x_reply", { Referer: "https://t.co/abc" }))).toMatch(/^__Host-kh_src=x_reply;/);
    // 大文字・utm_source も読む（決めたこと3）
    expect(srcCookie(await call("/?src=Instagram"))).toMatch(/^__Host-kh_src=instagram;/);
    expect(srcCookie(await call("/?utm_source=x_reply"))).toMatch(/^__Host-kh_src=x_reply;/);
  });

  it("すでに来た元の Cookie があれば上書きしない（ファーストタッチ）", async () => {
    const call = setup();
    expect(srcCookie(await call("/?src=x", { Cookie: "__Host-kh_src=tiktok" }))).toBeNull();
    // 壊れた値なら置き直す
    expect(srcCookie(await call("/?src=x", { Cookie: "__Host-kh_src=evil" }))).toMatch(/^__Host-kh_src=x;/);
  });

  it("ログインしている人（SPA）と、入口でない経路（招待・グループ・誘いのリンクの受け口など）には置かない", async () => {
    const call = setup();
    expect(srcCookie(await call("/?src=line", { Cookie: "__Host-kh_rt=token" }))).toBeNull();
    // リンクの受け口には新しく Cookie を置かない（friend はログインの開始でリンクの Cookie から決める。T-125 決めたこと4）
    for (const path of ["/invite?src=line", "/group?src=line", "/ring?src=line", "/kokodou?src=line", "/friends?src=line"]) {
      expect(srcCookie(await call(path)), path).toBeNull();
    }
  });
});

describe("アプリ内ブラウザから外のブラウザで開き直しても来た元を残す（Issue #409）", () => {
  it("紹介のページのログインのリンクに src を載せる。ほかのリンクは変えない", async () => {
    const call = setup();
    expect(await hrefs(await call("/?src=youtube"))).toEqual([
      "/login?from=lp_header&src=youtube",
      "/login?from=lp_hero&src=youtube",
      "/gacha",
      "/privacy",
    ]);
  });

  it("来た元の Cookie があれば、URL の src ではなく Cookie の値を載せる（ファーストタッチ）。URL に src がなくても載せる", async () => {
    const call = setup();
    expect((await hrefs(await call("/?src=x", { Cookie: "__Host-kh_src=tiktok" })))[0]).toBe("/login?from=lp_header&src=tiktok");
    expect((await hrefs(await call("/", { Cookie: "__Host-kh_src=line" })))[1]).toBe("/login?from=lp_hero&src=line");
  });

  it("来た元がない・知らない値なら、リンクを変えない（推測で埋めない）", async () => {
    const call = setup();
    for (const path of ["/", "/?src=evil", "/?src="]) {
      expect((await hrefs(await call(path)))[0], path).toBe("/login?from=lp_header");
    }
  });

  it("ログインの画面を ?src= で開くと、来た元の Cookie を置く（外のブラウザで開き直したとき）", async () => {
    const call = setup();
    const res = await call("/login?from=lp_hero&src=youtube&openExternalBrowser=1");
    expect(res.status).toBe(200);
    expect(srcCookie(res)).toBe("__Host-kh_src=youtube; Path=/; Max-Age=604800; HttpOnly; Secure; SameSite=Lax");
  });

  it("ログインの画面：未指定・知らない値・すでに Cookie がある・ログインしている・HEAD では置かない", async () => {
    const call = setup();
    expect(srcCookie(await call("/login?from=lp_hero"))).toBeNull();
    expect(srcCookie(await call("/login?src=evil"))).toBeNull();
    expect(srcCookie(await call("/login?src=x", { Cookie: "__Host-kh_src=tiktok" }))).toBeNull();
    expect(srcCookie(await call("/login?src=x", { Cookie: "__Host-kh_rt=token" }))).toBeNull();
    expect(srcCookie(await call("/login?src=x", {}, "HEAD"))).toBeNull();
  });
});

describe("ブラウザの再検証（If-None-Match）でも来た元を引き継ぐ（Issue #409 のレビュー）", () => {
  const revalidate = { "If-None-Match": ASSET_ETAG, "If-Modified-Since": "Fri, 05 Dec 2026 00:00:00 GMT" };

  it("紹介のページ：?src= があれば、条件なしでアセットを取り、Cookie を置いてリンクを書き換えた 200 を返す。書き換えた本文に元の ETag・Last-Modified を付けない", async () => {
    const call = setup();
    const res = await call("/?src=youtube", revalidate);
    expect(res.status).toBe(200);
    expect(call.conditional).toEqual([null]);
    expect(srcCookie(res)).toMatch(/^__Host-kh_src=youtube;/);
    expect((await hrefs(res))[0]).toBe("/login?from=lp_header&src=youtube");
    expect(res.headers.get("ETag")).toBeNull();
    expect(res.headers.get("Last-Modified")).toBeNull();
  });

  it("紹介のページ：Cookie の来た元だけ（URL に src なし・Cookie の時間内）でも、再検証で書き換え前の本文を使わせない", async () => {
    const call = setup();
    const res = await call("/", { ...revalidate, Cookie: "__Host-kh_src=tiktok" });
    expect(res.status).toBe(200);
    expect(call.conditional).toEqual([null]);
    expect(srcCookie(res)).toBeNull();
    expect((await hrefs(res))[1]).toBe("/login?from=lp_hero&src=tiktok");
    expect(res.headers.get("ETag")).toBeNull();
  });

  it("紹介のページ：引き継ぐ来た元がなければ、今のとおり再検証を通す（304）", async () => {
    const call = setup();
    for (const path of ["/", "/?src=evil"]) {
      const res = await call(path, revalidate);
      expect(res.status, path).toBe(304);
      expect(srcCookie(res), path).toBeNull();
    }
    expect(call.conditional).toEqual([ASSET_ETAG, ASSET_ETAG]);
  });

  it("ログインの画面：Cookie が切れたあとに /login?src= を再検証しても、条件なしで取り、Cookie を置き直す", async () => {
    const call = setup();
    const res = await call("/login?from=lp_hero&src=youtube", revalidate);
    expect(res.status).toBe(200);
    expect(call.conditional).toEqual([null]);
    expect(srcCookie(res)).toBe("__Host-kh_src=youtube; Path=/; Max-Age=604800; HttpOnly; Secure; SameSite=Lax");
  });

  it("ログインの画面：Cookie を置かない要求（Cookie がまだある・src なし・ログインしている）は、今のとおり再検証を通す（304）", async () => {
    const call = setup();
    const cases: [string, Record<string, string>][] = [
      ["/login?src=youtube", { Cookie: "__Host-kh_src=youtube" }],
      ["/login?from=lp_hero", {}],
      ["/login?src=youtube", { Cookie: "__Host-kh_rt=token" }],
    ];
    for (const [path, headers] of cases) {
      const res = await call(path, { ...revalidate, ...headers });
      expect(res.status, path).toBe(304);
      expect(srcCookie(res), path).toBeNull();
    }
    expect(call.conditional).toEqual([ASSET_ETAG, ASSET_ETAG, ASSET_ETAG]);
  });
});

// 暇つぶしガチャも来た元の入口にする（docs/specs/T-125-signup-src-fix.md 決めたこと3。Issue #430）
describe("暇つぶしガチャで来た元の Cookie を置く（T-125）", () => {
  const revalidate = { "If-None-Match": ASSET_ETAG, "If-Modified-Since": "Fri, 05 Dec 2026 00:00:00 GMT" };

  it("/gacha?src=youtube・/gacha/r/<正しい番号>?src=x で、紹介のページと同じ Cookie（7日）を置く", async () => {
    const call = setup();
    const top = await call("/gacha?src=youtube");
    expect(top.status).toBe(200);
    expect(srcCookie(top)).toBe("__Host-kh_src=youtube; Path=/; Max-Age=604800; HttpOnly; Secure; SameSite=Lax");
    const result = await call("/gacha/r/1?src=x");
    expect(result.status).toBe(200);
    expect(srcCookie(result)).toBe("__Host-kh_src=x; Path=/; Max-Age=604800; HttpOnly; Secure; SameSite=Lax");
    // 掲載サイトの値も（決めたこと1）
    expect(srcCookie(await call("/gacha?src=tsukutta"))).toMatch(/^__Host-kh_src=tsukutta;/);
  });

  it("ガチャから紹介のページ（/?src=gacha）に進んでも、最初の来た元を上書きしない（ファーストタッチ）", async () => {
    const call = setup();
    const res = await call("/?src=gacha", { Cookie: "__Host-kh_src=youtube" });
    expect(srcCookie(res)).toBeNull();
    expect((await hrefs(res))[0]).toBe("/login?from=lp_header&src=youtube");
  });

  it("未指定・知らない値・すでにある・ログインしている・HEAD・ない番号（302）では置かない", async () => {
    const call = setup();
    expect(srcCookie(await call("/gacha"))).toBeNull();
    expect(srcCookie(await call("/gacha?src=evil"))).toBeNull();
    expect(srcCookie(await call("/gacha?src=NeoApp"))).toMatch(/^__Host-kh_src=neoapp;/);
    expect(srcCookie(await call("/gacha?src=x", { Cookie: "__Host-kh_src=tiktok" }))).toBeNull();
    expect(srcCookie(await call("/gacha?src=x", { Cookie: "__Host-kh_rt=token" }))).toBeNull();
    expect(srcCookie(await call("/gacha?src=x", {}, "HEAD"))).toBeNull();
    const missing = await call("/gacha/r/0?src=x");
    expect(missing.status).toBe(302);
    expect(srcCookie(missing)).toBeNull();
  });

  it("再検証：Cookie を置く要求は条件なしで取って 200、置かない要求は今のとおり 304", async () => {
    const call = setup();
    const res = await call("/gacha?src=youtube", revalidate);
    expect(res.status).toBe(200);
    expect(srcCookie(res)).toMatch(/^__Host-kh_src=youtube;/);
    const result = await call("/gacha/r/1?src=youtube", revalidate);
    expect(result.status).toBe(200);
    expect(srcCookie(result)).toMatch(/^__Host-kh_src=youtube;/);
    expect(call.conditional).toEqual([null, null]);
    for (const [path, headers] of [
      ["/gacha", {}],
      ["/gacha?src=youtube", { Cookie: "__Host-kh_src=x" }],
    ] as [string, Record<string, string>][]) {
      const kept = await call(path, { ...revalidate, ...headers });
      expect(kept.status, path).toBe(304);
      expect(srcCookie(kept), path).toBeNull();
    }
    expect(call.conditional).toEqual([null, null, ASSET_ETAG, ASSET_ETAG]);
  });
});
