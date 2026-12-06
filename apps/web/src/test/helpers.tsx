import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, vi } from "vitest";
import { App } from "../App";
import { AuthProvider } from "../auth/AuthProvider";
import { DEFERRED_SEND_MS } from "../ui/ResultBand";

export type Route = (req: { url: string; init: RequestInit }) => Response | Promise<Response>;

/** パスごとに応答を決める fetch のモック。呼ばれたリクエストを記録する */
export function mockFetch(routes: Record<string, Route | Route[]>) {
  const calls: { url: string; init: RequestInit }[] = [];
  const counters = new Map<string, number>();
  const fn = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = typeof input === "string" ? input : input.toString();
    calls.push({ url, init });
    const path = url.split("?")[0] ?? url;
    const route = routes[path];
    if (!route) throw new Error(`unexpected fetch ${url}`);
    if (Array.isArray(route)) {
      const n = counters.get(path) ?? 0;
      counters.set(path, n + 1);
      const r = route[Math.min(n, route.length - 1)];
      if (!r) throw new Error("no route");
      return r({ url, init });
    }
    return route({ url, init });
  });
  vi.stubGlobal("fetch", fn);
  return { fn, calls };
}

export const json = (body: unknown, status = 200) => () =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

/**
 * 一覧の読み取り（GET）には空のページを返し、それ以外（作成など）だけを route で順に返す。
 * 下のタブの点が、作成と同じパスの一覧（direct-invites?box=… など）を読むため（docs/specs/T-99-home-todo.md）
 */
export function writesOnly(route: Route | Route[]): Route {
  const list = Array.isArray(route) ? route : [route];
  let n = 0;
  return (req) => {
    if ((req.init.method ?? "GET") === "GET") return json({ items: [], nextCursor: null })();
    const r = list[Math.min(n++, list.length - 1)];
    if (!r) throw new Error("no route");
    return r(req);
  };
}

export const tokenBody = (accessToken = "access-1") => ({
  accessToken,
  expiresAt: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
});

/** client を渡さなければ、読み直しなし（retry: false）の QueryClient を使う */
export function renderApp(client = new QueryClient({ defaultOptions: { queries: { retry: false } } })) {
  return render(
    <QueryClientProvider client={client}>
      <AuthProvider skipInitialRefresh={window.location.pathname === "/auth/complete"}>
        <App />
      </AuthProvider>
    </QueryClientProvider>,
  );
}

/**
 * ログインの確認中（と表示名の確認中）の殻（docs/specs/T-56-motion.md「M-05」）が、いつもの画面に替わるのを待つ。
 * 殻にも同じ名前の見出しと下のタブがあるので、見出しを探す前にこれを待つ
 */
export async function waitForShellGone() {
  await waitFor(() => expect(document.querySelector('nav[aria-label="タブ"][inert]')).toBeNull());
}

/**
 * 5秒待ってから送る断り（docs/specs/T-106-undo-decline.md）を試すとき：setTimeout も偽にし（時刻は at）、実時間でも少しずつ進める。
 * 返す userEvent を使う
 */
export function fakeTimersAt(at: string) {
  vi.useRealTimers();
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.setSystemTime(new Date(at));
  return userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
}

/** 結果の帯の「取り消す」を押さずに5秒たたせる（待っていた断りを送らせる）。fakeTimersAt のあとで使う */
export const passDeferredSend = () => act(() => vi.advanceTimersByTimeAsync(DEFERRED_SEND_MS));
