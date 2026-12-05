import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LoadError } from "../ui/feedback";
import { ErrorBoundary } from "./ErrorBoundary";
import { resetClientErrorReporting, startErrorReporting } from "./report";

// 壊れたときの画面（docs/specs/T-18-client-errors.md「5.」「テスト計画」）

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  resetClientErrorReporting();
  fetchMock = vi.fn(() => Promise.resolve(new Response(null, { status: 204 })));
  vi.stubGlobal("fetch", fetchMock);
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
  // React が開発の版で出す console.error を黙らせる
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const SECRET = "あきらさんの誘い token-abc";
function Broken(): never {
  throw new TypeError(SECRET);
}

describe("ErrorBoundary", () => {
  it("描画の例外で「うまく表示できませんでした」と「読み込み直す」を出し、例外のメッセージを出さない。赤の色を使わない", () => {
    const { container } = render(
      <ErrorBoundary>
        <Broken />
      </ErrorBoundary>,
    );
    expect(screen.getByRole("main")).toBeVisible();
    expect(screen.getByRole("status")).toHaveTextContent("うまく表示できませんでした");
    expect(screen.getByRole("button", { name: "読み込み直す" })).toHaveClass("min-h-11");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(container.textContent).not.toContain(SECRET);
    expect(container.textContent).not.toContain("TypeError");
    expect(container.innerHTML).not.toMatch(/red|danger|error|rose/);
  });

  it("「読み込み直す」を押すと読み込み直す", async () => {
    const reload = vi.fn();
    render(
      <ErrorBoundary reload={reload}>
        <Broken />
      </ErrorBoundary>,
    );
    await userEvent.click(screen.getByRole("button", { name: "読み込み直す" }));
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("描画の例外は render として1回だけ送り、window の error で重ねて送らない", () => {
    vi.useFakeTimers();
    startErrorReporting(window);
    render(
      <ErrorBoundary>
        <Broken />
      </ErrorBoundary>,
    );
    vi.runAllTimers();
    const bodies = fetchMock.mock.calls.map((c) => JSON.parse(String((c[1] as RequestInit).body)) as Record<string, unknown>);
    expect(bodies).toEqual([{ kind: "render", name: "TypeError", route: "/", appVersion: __APP_VERSION__ }]);
    expect(String(fetchMock.mock.calls[0]?.[1]?.body)).not.toContain(SECRET);
  });

  it("壊れていなければ、そのまま中身を出す", () => {
    render(
      <ErrorBoundary>
        <p>ふつうの画面</p>
      </ErrorBoundary>,
    );
    expect(screen.getByText("ふつうの画面")).toBeVisible();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("LoadError のボタンの文言", () => {
  it("文言を渡さないときは今までどおり「もう一度」", () => {
    render(<LoadError retry={() => undefined} />);
    expect(screen.getByRole("button", { name: "もう一度" })).toBeVisible();
  });
});
