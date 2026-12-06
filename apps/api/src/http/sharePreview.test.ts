import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import type { Bindings } from "../env";
import { routeRequest } from "../worker";
import { PAGE_CSP } from "./securityHeaders";
import { SHARE_PREVIEW_DESCRIPTION, SHARE_PREVIEW_IMAGE, sharePreviewMeta, withSharePreview } from "./sharePreview";

// リンクの受け口に足す固定の OGP（docs/specs/T-94-invite-share-preview.md「テスト計画」）

const ctx = { waitUntil: () => undefined, passThroughOnException: () => undefined, props: {} } as unknown as ExecutionContext;

const INDEX_HTML = '<!doctype html><html lang="ja"><head><meta charset="UTF-8" /><title>ここ暇</title></head><body><div id="root"></div></body></html>';

/** 静的アセットの偽物。`/` は SPA の index.html（ETag と Content-Length 付き）。If-None-Match があれば 304 */
function setup() {
  const seen: string[] = [];
  const assets = {
    fetch: async (input: RequestInfo) => {
      const req = new Request(input);
      const path = new URL(req.url).pathname;
      seen.push(path);
      if (path !== "/") return new Response(null, { status: 404 });
      if (req.headers.get("If-None-Match")) return new Response(null, { status: 304, headers: { ETag: '"a"' } });
      const body = req.method === "HEAD" ? null : INDEX_HTML;
      return new Response(body, {
        headers: { "Content-Type": "text/html; charset=utf-8", ETag: '"a"', "Content-Length": String(new TextEncoder().encode(INDEX_HTML).length) },
      });
    },
  } as unknown as Fetcher;
  const app = { fetch: () => new Response("api") };
  const bindings = { ...env, ASSETS: assets } as Bindings;
  const call = (path: string, init: RequestInit = {}) => routeRequest(app, new Request(`https://kokohima.app${path}`, init), bindings, ctx);
  return { seen, call };
}

const parse = (html: string) => {
  const metas = [...html.matchAll(/<meta (name|property)="([^"]+)" content="([^"]*)" \/>/g)];
  return Object.fromEntries(metas.map((m) => [m[2] ?? "", m[3] ?? ""]));
};

describe("リンクの受け口の OGP（docs/specs/T-94-invite-share-preview.md 決めたこと1〜3）", () => {
  it.each(["/invite", "/group", "/ring"])("%s：招待の題・説明・絵・twitter:card が <head> に入る", async (path) => {
    const { call } = setup();
    const res = await call(`${path}?openExternalBrowser=1`);
    expect(res.status).toBe(200);
    const html = await res.text();
    const head = html.slice(0, html.indexOf("</head>"));
    expect(parse(head)).toEqual({
      description: SHARE_PREVIEW_DESCRIPTION,
      "og:type": "website",
      "og:site_name": "ここ暇",
      "og:locale": "ja_JP",
      "og:title": "友達から、ここ暇の招待が届いています",
      "og:description": "予定は見せずに、暇な時間だけ友達と共有。無料・アプリ不要",
      "og:image": "https://kokohima.app/landing/invite-og.jpg",
      "og:image:width": "1200",
      "og:image:height": "630",
      "twitter:card": "summary_large_image",
    });
    // SPA の中身（root）と、もとの head はそのまま
    expect(html).toContain('<div id="root"></div>');
    expect(head).toContain("<title>ここ暇</title>");
    // 画面の CSP・no-cache は今までどおり。書き換えたので Content-Length と ETag は持たない
    expect(res.headers.get("Content-Security-Policy")).toBe(PAGE_CSP);
    expect(res.headers.get("Cache-Control")).toBe("no-cache");
    expect(res.headers.get("Content-Length")).toBeNull();
    expect(res.headers.get("ETag")).toBeNull();
  });

  it("/kokodou（誘いのリンク）は題だけ「誘い」", async () => {
    const { call } = setup();
    const meta = parse(await (await call("/kokodou")).text());
    expect(meta["og:title"]).toBe("友達から、ここ暇の誘いが届いています");
    expect(meta["og:description"]).toBe(SHARE_PREVIEW_DESCRIPTION);
    expect(meta["og:image"]).toBe(SHARE_PREVIEW_IMAGE);
  });

  it("要求のクエリ・ヘッダー・Cookie は HTML に入らない（中身はいつも同じ）", async () => {
    const { call } = setup();
    const plain = await (await call("/invite")).text();
    const noisy = await (
      await call('/invite?name=%3Cscript%3Eあや&t=secret"x', { headers: { Cookie: "__Host-kh_rt=tok-123", Referer: "https://evil.example/" } })
    ).text();
    expect(noisy).toBe(plain);
    for (const s of ["あや", "secret", "<script", "tok-123", "evil.example"]) expect(noisy).not.toContain(s);
  });

  it("ほかの SPA の経路（/login・/invites/abc・/friends・/invite/x）と、ログインした / には足さない", async () => {
    const { call } = setup();
    for (const path of ["/login", "/invites/abc", "/friends", "/settings/account"]) {
      expect(await (await call(path)).text(), path).toBe(INDEX_HTML);
    }
    expect(await (await call("/", { headers: { Cookie: "__Host-kh_rt=x" } })).text()).toBe(INDEX_HTML);
    // /invite/x・/INVITE は受け口でない（SPA の経路でもないので 404）
    for (const path of ["/invite/x", "/INVITE", "/invitex"]) expect((await call(path)).status, path).toBe(404);
  });

  it("HEAD は本文なしの 200、304 はそのまま", async () => {
    const { call } = setup();
    const head = await call("/invite", { method: "HEAD" });
    expect(head.status).toBe(200);
    expect(await head.text()).toBe("");
    const notModified = await call("/invite", { headers: { "If-None-Match": '"a"' } });
    expect(notModified.status).toBe(304);
  });
});

describe("withSharePreview・sharePreviewMeta", () => {
  it("HTML でない応答・200 でない応答・受け口でないパスは触らない", async () => {
    const json = new Response("{}", { headers: { "Content-Type": "application/json" } });
    expect(withSharePreview("/invite", json)).toBe(json);
    const missing = new Response("<html><head></head></html>", { status: 404, headers: { "Content-Type": "text/html" } });
    expect(withSharePreview("/invite", missing)).toBe(missing);
    const other = new Response("<html><head></head></html>", { headers: { "Content-Type": "text/html" } });
    expect(withSharePreview("/login", other)).toBe(other);
  });

  it("値は属性として逃がす", () => {
    expect(sharePreviewMeta('a"<b>&')).toContain('content="a&quot;&lt;b&gt;&amp;"');
  });
});
