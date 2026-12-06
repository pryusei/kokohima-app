// @vitest-environment node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { UserConfig } from "vite";
import { describe, expect, it, vi } from "vitest";
import defineWebConfig, { OFFLINE_CSS_NAME } from "../../vite.config";

// オフラインで開いたときの1枚（docs/specs/T-113-settings-gaps.md「2.」）。Service Worker（public/sw.js）の install・activate・fetch と、
// 1枚の HTML・CSS・ビルドの入口を確かめる。push・notificationclick は src/pages/notifications.test.tsx

const read = (p: string) => readFileSync(resolve(import.meta.dirname, "../..", p), "utf8");
const swSource = read("public/sw.js");
const ORIGIN = "https://kokohima.app";
const CACHE = "kokohima-offline-v1";

type Listener = (event: unknown) => void;
type Req = { url: string; method: string; mode: string };

/** Service Worker のキャッシュの API のまね。stored は名前で引ける中身 */
function fakeCaches({ stored = {}, names = [CACHE], addAllFails = false }: { stored?: Record<string, Response>; names?: string[]; addAllFails?: boolean } = {}) {
  const cache = {
    addAll: vi.fn<(requests: unknown[]) => Promise<void>>(async () => {
      if (addAllFails) throw new TypeError("Failed to fetch");
    }),
    put: vi.fn(async () => undefined),
    add: vi.fn(async () => undefined),
  };
  return {
    cache,
    open: vi.fn<(name: string) => Promise<typeof cache>>(async () => cache),
    keys: vi.fn(async () => names),
    delete: vi.fn<(name: string) => Promise<boolean>>(async () => true),
    match: vi.fn<(url: string, options?: { cacheName?: string }) => Promise<Response | undefined>>(async (url) => stored[url]),
  };
}

/** Request はパスを解決しないまね（Service Worker の中では、相対のパスは Service Worker の場所で解決される） */
class FakeRequest {
  constructor(
    readonly url: string,
    readonly init: { cache?: string } = {},
  ) {}
}

function load({ caches = fakeCaches(), network = vi.fn<(req: unknown) => Promise<Response>>() } = {}) {
  const listeners = new Map<string, Listener>();
  const self = {
    addEventListener: (type: string, fn: Listener) => listeners.set(type, fn),
    location: new URL(`${ORIGIN}/sw.js`),
    registration: { showNotification: vi.fn() },
    clients: { openWindow: vi.fn(), matchAll: vi.fn(async () => []) },
  };
  new Function("self", "caches", "fetch", "Request", "Response", swSource)(self, caches, network, FakeRequest, Response);
  return { listeners, caches, network };
}

/** fetch のイベントを送る。respondWith に渡したもの（呼ばれなければ undefined） */
function dispatchFetch(listeners: Map<string, Listener>, request: Req) {
  const respondWith = vi.fn<(r: Promise<Response>) => void>();
  listeners.get("fetch")?.({ request, respondWith });
  expect(respondWith.mock.calls.length).toBeLessThanOrEqual(1);
  return respondWith.mock.calls[0]?.[0];
}

const navigate = (path: string, origin = ORIGIN): Req => ({ url: `${origin}${path}`, method: "GET", mode: "navigate" });
const subresource = (path: string, mode = "cors"): Req => ({ url: `${ORIGIN}${path}`, method: "GET", mode });
const offlinePage = () => new Response("<h1>オフラインです。つながると開けます</h1>", { headers: { "Content-Type": "text/html" } });
const offline = () => Promise.reject(new TypeError("Failed to fetch"));

describe("install・activate", () => {
  it("install：オフラインの1枚（/offline）とその見た目（/offline.css）の2つだけを、HTTP のキャッシュを通さずに入れる", async () => {
    const { listeners, caches } = load();
    const waitUntil = vi.fn<(p: Promise<unknown>) => void>();
    listeners.get("install")?.({ waitUntil });
    await waitUntil.mock.calls[0]?.[0];
    expect(caches.open).toHaveBeenCalledExactlyOnceWith(CACHE);
    const requests = caches.cache.addAll.mock.calls[0]?.[0] as FakeRequest[];
    expect(requests.map((r) => r.url)).toEqual(["/offline", `/${OFFLINE_CSS_NAME}`]);
    expect(requests.every((r) => r.init.cache === "reload")).toBe(true);
    expect(caches.cache.put).not.toHaveBeenCalled();
    expect(caches.cache.add).not.toHaveBeenCalled();
  });

  it("install：入れられなくても失敗にしない（プッシュの通知を止めない）", async () => {
    const { listeners } = load({ caches: fakeCaches({ addAllFails: true }) });
    const waitUntil = vi.fn<(p: Promise<unknown>) => void>();
    listeners.get("install")?.({ waitUntil });
    await expect(waitUntil.mock.calls[0]?.[0]).resolves.toBeUndefined();
  });

  it("activate：前の版のオフラインの1枚だけを消し、ほかの名前のキャッシュには触らない", async () => {
    const caches = fakeCaches({ names: ["kokohima-offline-v0", CACHE, "someone-else"] });
    const { listeners } = load({ caches });
    const waitUntil = vi.fn<(p: Promise<unknown>) => void>();
    listeners.get("activate")?.({ waitUntil });
    await waitUntil.mock.calls[0]?.[0];
    expect(caches.delete.mock.calls.map((c) => c[0])).toEqual(["kokohima-offline-v0"]);
  });
});

describe("fetch", () => {
  it("画面を開く要求：つながれば通信の応答をそのまま返し、キャッシュに入れない・引かない", async () => {
    const caches = fakeCaches({ stored: { "/offline": offlinePage() } });
    const page = new Response("<div id=root></div>", { status: 200 });
    const network = vi.fn(async () => page);
    const { listeners } = load({ caches, network });
    const request = navigate("/invites/abc");
    await expect(dispatchFetch(listeners, request)).resolves.toBe(page);
    expect(network).toHaveBeenCalledExactlyOnceWith(request);
    expect(caches.match).not.toHaveBeenCalled();
    expect(caches.open).not.toHaveBeenCalled();
    expect(caches.cache.put).not.toHaveBeenCalled();
  });

  it("画面を開く要求：HTTP のエラー（500・404）はそのまま返し、オフラインの1枚にしない", async () => {
    for (const status of [500, 404]) {
      const caches = fakeCaches({ stored: { "/offline": offlinePage() } });
      const res = new Response("x", { status });
      const { listeners } = load({ caches, network: vi.fn(async () => res) });
      await expect(dispatchFetch(listeners, navigate("/"))).resolves.toBe(res);
      expect(caches.match).not.toHaveBeenCalled();
    }
  });

  it("画面を開く要求：通信できずに失敗したときだけ、キャッシュの1枚を返す（ホーム画面のアイコンから開いたとき）", async () => {
    const cached = offlinePage();
    const caches = fakeCaches({ stored: { "/offline": cached } });
    const { listeners } = load({ caches, network: vi.fn(offline) });
    await expect(dispatchFetch(listeners, navigate("/"))).resolves.toBe(cached);
    expect(caches.match).toHaveBeenCalledExactlyOnceWith("/offline", { cacheName: CACHE });
  });

  it("画面を開く要求：キャッシュにもなければ、通信のエラーのまま（今までのブラウザの画面）", async () => {
    const { listeners } = load({ caches: fakeCaches(), network: vi.fn(offline) });
    const res = await dispatchFetch(listeners, navigate("/"));
    expect(res?.type).toBe("error");
  });

  it("API には手を出さない：API の要求・API の経路を開く要求は、respondWith を呼ばずブラウザに任せる（キャッシュしない）", () => {
    const caches = fakeCaches();
    const network = vi.fn(offline);
    const { listeners } = load({ caches, network });
    for (const request of [
      subresource("/api/v1/friends"),
      subresource("/api/v1/auth/refresh"),
      { ...subresource("/api/v1/invites"), method: "POST" },
      navigate("/api/v1/auth/google/start?returnTo=%2F"),
      navigate("/api/v1/auth/google/callback?code=x&state=y"),
    ]) {
      expect(dispatchFetch(listeners, request), request.url).toBeUndefined();
    }
    expect(network).not.toHaveBeenCalled();
    expect(caches.match).not.toHaveBeenCalled();
    expect(caches.cache.put).not.toHaveBeenCalled();
  });

  it("ほかの要求にも手を出さない：画面の資産・画像・ほかの origin・GET でない画面の要求", () => {
    const network = vi.fn(offline);
    const { listeners } = load({ network });
    for (const request of [
      subresource("/assets/index-abc.js", "cors"),
      subresource("/assets/index-abc.css", "no-cors"),
      subresource("/icon-192.png", "no-cors"),
      subresource("/manifest.webmanifest"),
      subresource("/offline", "cors"),
      navigate("/", "https://evil.example"),
      { ...navigate("/settings"), method: "POST" },
    ]) {
      expect(dispatchFetch(listeners, request), `${request.method} ${request.url}`).toBeUndefined();
    }
    expect(network).not.toHaveBeenCalled();
  });

  it("オフラインの1枚の見た目（/offline.css）：つながれば通信の応答、通信できなければキャッシュ", async () => {
    const css = new Response(".off-body{}", { headers: { "Content-Type": "text/css" } });
    const caches = fakeCaches({ stored: { [`/${OFFLINE_CSS_NAME}`]: css } });
    const online = new Response(".fresh{}");
    let { listeners } = load({ caches, network: vi.fn(async () => online) });
    await expect(dispatchFetch(listeners, subresource(`/${OFFLINE_CSS_NAME}`, "no-cors"))).resolves.toBe(online);
    ({ listeners } = load({ caches, network: vi.fn(offline) }));
    await expect(dispatchFetch(listeners, subresource(`/${OFFLINE_CSS_NAME}`, "no-cors"))).resolves.toBe(css);
  });
});

describe("オフラインの1枚（apps/web/offline.html・src/offline.css）", () => {
  const html = read("offline.html");
  const css = read("src/offline.css");

  it("文言は「オフラインです。つながると開けます」と、今の URL を開き直すリンク", () => {
    expect(html).toContain('<h1 class="off-title">オフラインです。つながると開けます</h1>');
    expect(html).toContain('<a class="off-btn" href="">もう一度開く</a>');
    expect(html).toContain('<meta name="robots" content="noindex" />');
  });

  it("CSP（script-src 'self'・style-src 'self'）に合う：スクリプト・インラインの style を置かず、見た目は同じ origin の CSS だけ", () => {
    expect(html).not.toMatch(/<script\b/i);
    expect(html).not.toMatch(/<style\b/i);
    expect(html).not.toMatch(/\sstyle\s*=/i);
    expect(html).not.toMatch(/<img\b|https?:\/\//i);
    expect(html).toContain('<link rel="stylesheet" href="/src/offline.css" />');
  });

  it("色はトークンだけ（index.css を読み、色の値を直書きしない。赤やエラー色を使わない）", () => {
    expect(css).toContain('@import "./index.css"');
    expect(css.match(/#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/g) ?? []).toEqual([]);
    expect(css).not.toMatch(/error|danger|red/i);
  });
});

describe("ビルドの入口", () => {
  type ConfigFn = (env: { mode: string; command: "build"; isSsrBuild: boolean; isPreview: boolean }) => UserConfig;
  const configOf = (mode: string) => (defineWebConfig as unknown as ConfigFn)({ mode, command: "build", isSsrBuild: false, isPreview: false });
  const inputs = (config: UserConfig) => Object.keys((config.build?.rollupOptions?.input ?? {}) as Record<string, string>);
  type Output = { assetFileNames: (asset: { names: string[] }) => string };

  it("Web のビルドにはオフラインの1枚の入口があり、iOS のアプリ用のビルド（--mode app）には入れない", () => {
    expect(inputs(configOf("production"))).toContain("offline");
    expect(inputs(configOf("app"))).not.toContain("offline");
  });

  it("オフラインの1枚の CSS だけ名前を固定して /offline.css に出す（Service Worker が入れる名前と同じ）。ほかは今までどおりハッシュ付き", () => {
    const output = configOf("production").build?.rollupOptions?.output as Output;
    expect(output.assetFileNames({ names: [OFFLINE_CSS_NAME] })).toBe(OFFLINE_CSS_NAME);
    expect(output.assetFileNames({ names: ["index.css"] })).toBe("assets/[name]-[hash][extname]");
    expect(output.assetFileNames({ names: ["notfound.css"] })).toBe("assets/[name]-[hash][extname]");
    expect(swSource).toContain(`const OFFLINE_CSS = "/${OFFLINE_CSS_NAME}";`);
  });
});
