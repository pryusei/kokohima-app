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

function setup() {
  const api = new Hono<AppEnv>();
  api.all("*", (c) => c.json({ code: "not_found" }, 404));
  const app = { fetch: (req: Request, e: Bindings, x: ExecutionContext) => api.fetch(req, e, x) };
  const assets = {
    fetch: async (input: RequestInfo) => {
      const path = new URL(new Request(input).url).pathname;
      if (path === "/landing") return new Response(LANDING_HTML, { headers: { "Content-Type": "text/html; charset=utf-8" } });
      if (path === "/" || path === "/gacha") return new Response("<!doctype html><div id=root></div>", { headers: { "Content-Type": "text/html; charset=utf-8" } });
      return new Response(null, { status: 404 });
    },
  } as unknown as Fetcher;
  const bindings = { ...env, ASSETS: assets } as Bindings;
  return (path: string, headers: Record<string, string> = {}, method = "GET") =>
    routeRequest(app, new Request(`https://kokohima.app${path}`, { method, headers: { "User-Agent": "Mozilla/5.0 Safari", ...headers } }), bindings, ctx, {
      now: () => Date.parse("2026-12-05T03:00:00Z"),
      rateLimit: async () => true,
    });
}

/** 本文の a の href を順に */
const hrefs = async (res: Response) => [...(await res.text()).matchAll(/href="([^"]*)"/g)].map((m) => m[1]);

const srcCookie = (res: Response) => res.headers.getSetCookie().find((c) => c.startsWith("__Host-kh_src=")) ?? null;

describe("紹介のページで来た元の Cookie を置く", () => {
  it("決めた種類の ?src= なら、短い Cookie（__Host-・HttpOnly・Secure・SameSite=Lax・1時間）を置く", async () => {
    const call = setup();
    const res = await call("/?src=instagram");
    expect(res.status).toBe(200);
    expect(srcCookie(res)).toBe("__Host-kh_src=instagram; Path=/; Max-Age=3600; HttpOnly; Secure; SameSite=Lax");
  });

  it("未指定・知らない値には置かない（Referer は使わない）", async () => {
    const call = setup();
    for (const path of ["/", "/?src=evil", "/?src=", "/?src=Instagram"]) {
      expect(srcCookie(await call(path, { Referer: "https://www.instagram.com/" })), path).toBeNull();
    }
  });

  it("すでに来た元の Cookie があれば上書きしない（ファーストタッチ）", async () => {
    const call = setup();
    expect(srcCookie(await call("/?src=x", { Cookie: "__Host-kh_src=tiktok" }))).toBeNull();
    // 壊れた値なら置き直す
    expect(srcCookie(await call("/?src=x", { Cookie: "__Host-kh_src=evil" }))).toMatch(/^__Host-kh_src=x;/);
  });

  it("ログインしている人（SPA）と、紹介のページでない経路には置かない", async () => {
    const call = setup();
    expect(srcCookie(await call("/?src=line", { Cookie: "__Host-kh_rt=token" }))).toBeNull();
    expect(srcCookie(await call("/gacha?src=gacha"))).toBeNull();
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
    expect(srcCookie(res)).toBe("__Host-kh_src=youtube; Path=/; Max-Age=3600; HttpOnly; Secure; SameSite=Lax");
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
