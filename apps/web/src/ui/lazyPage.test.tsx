import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Suspense } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { resetClientErrorReporting } from "../errors/report";
import { ChunkLoadError, lazyPage } from "./lazyPage";

// docs/specs/T-49-perf-small-fixes.md「4.」、docs/specs/T-18-client-errors.md「決めたこと」5（chunk_load）

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  resetClientErrorReporting();
});

/** 受け口への送信を差し替える */
function reports(online = true) {
  resetClientErrorReporting();
  const fetchMock = vi.fn(() => Promise.resolve(new Response(null, { status: 204 })));
  vi.stubGlobal("fetch", fetchMock);
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(online);
  return () => fetchMock.mock.calls.map((c) => JSON.parse(String((c[1] as RequestInit).body)) as Record<string, unknown>);
}

function renderFailing(error: unknown) {
  const Page = lazyPage(
    () => Promise.reject(error),
    () => () => <h1>本文</h1>,
  );
  render(
    <Suspense fallback={<p>読み込み中</p>}>
      <Page />
    </Suspense>,
  );
}

describe("lazyPage", () => {
  it("読めたら、名前付きの export のページを出す", async () => {
    const Page = lazyPage(
      () => Promise.resolve({ Named: () => <h1>本文</h1> }),
      (m) => m.Named,
    );
    render(
      <Suspense fallback={<p>読み込み中</p>}>
        <Page />
      </Suspense>,
    );
    expect(await screen.findByRole("heading", { name: "本文" })).toBeVisible();
  });

  it("チャンクを読めなかったら、画面を落とさず静かに知らせる（エラーの色・alert を使わない）", async () => {
    const Page = lazyPage(
      () => Promise.reject(new TypeError("Failed to fetch dynamically imported module")),
      () => () => <h1>本文</h1>,
    );
    render(
      <Suspense fallback={<p>読み込み中</p>}>
        <Page />
      </Suspense>,
    );
    expect(await screen.findByRole("status")).toHaveTextContent("読み込めませんでした。通信状態を確認して、もう一度お試しください");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByRole("button", { name: "もう一度" })).toBeVisible();
    // この画面の操作は「もう一度」だけなので、押しやすい大きさ m（高さ44px）
    expect(screen.getByRole("button", { name: "もう一度" })).toHaveClass("min-h-11");
  });

  it("読めなかったら chunk_load を送り、name は読めなかったときの例外から決まる（TypeError で拒否したら TypeError）", async () => {
    window.history.replaceState(null, "", "/privacy");
    const sent = reports();
    renderFailing(new TypeError("Failed to fetch dynamically imported module: https://kokohima.app/assets/PrivacyPage-abc.js"));
    expect(await screen.findByRole("button", { name: "もう一度" })).toBeVisible();
    expect(sent()).toEqual([{ kind: "chunk_load", name: "TypeError", route: "/privacy", appVersion: __APP_VERSION__ }]);
    window.history.replaceState(null, "", "/");
  });

  it("オフラインの間は chunk_load を送らない（画面は今の ChunkLoadError のまま）", async () => {
    const sent = reports(false);
    renderFailing(new TypeError("Failed to fetch"));
    expect(await screen.findByRole("status")).toHaveTextContent("読み込めませんでした");
    expect(sent()).toEqual([]);
  });

  it("「もう一度」でページを読み直す", async () => {
    const reload = vi.fn();
    render(<ChunkLoadError reload={reload} />);
    await userEvent.click(screen.getByRole("button", { name: "もう一度" }));
    expect(reload).toHaveBeenCalledTimes(1);
  });
});
