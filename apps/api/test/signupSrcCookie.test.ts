import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { Hono } from "hono";
import type { AppEnv, Bindings } from "../src/env";
import { routeRequest } from "../src/worker";

// 紹介のページの応答で来た元の Cookie を置く（docs/specs/T-92-signup-src-first-friend.md 決めたこと2。Issue #346 の C1・C3）。
// 紹介のページは JavaScript なしのまま。引き継ぎは Worker の応答だけで行う

const ctx = { waitUntil: () => undefined, passThroughOnException: () => undefined, props: {} } as unknown as ExecutionContext;

function setup() {
  const api = new Hono<AppEnv>();
  api.all("*", (c) => c.json({ code: "not_found" }, 404));
  const app = { fetch: (req: Request, e: Bindings, x: ExecutionContext) => api.fetch(req, e, x) };
  const assets = {
    fetch: async (input: RequestInfo) => {
      const path = new URL(new Request(input).url).pathname;
      if (path === "/landing") return new Response("<!doctype html><h1>ここ暇</h1>", { headers: { "Content-Type": "text/html; charset=utf-8" } });
      if (path === "/" || path === "/gacha") return new Response("<!doctype html><div id=root></div>", { headers: { "Content-Type": "text/html; charset=utf-8" } });
      return new Response(null, { status: 404 });
    },
  } as unknown as Fetcher;
  const bindings = { ...env, ASSETS: assets } as Bindings;
  return (path: string, headers: Record<string, string> = {}) =>
    routeRequest(app, new Request(`https://kokohima.app${path}`, { headers: { "User-Agent": "Mozilla/5.0 Safari", ...headers } }), bindings, ctx, {
      now: () => Date.parse("2026-12-05T03:00:00Z"),
      rateLimit: async () => "allowed",
    });
}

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
