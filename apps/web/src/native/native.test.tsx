import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LoginButtons } from "../auth/LoginButtons";
import { refreshAccessToken } from "../auth/refresh";
import { tokenStore } from "../auth/tokenStore";
import { IcsButton } from "../calendar/IcsButton";
import { redirectTo } from "../pages/CalendarSettingsPage";
import { goBack } from "../router";
import { json, mockFetch } from "../test/helpers";
import { lineShareHref, withOpenExternalBrowser } from "../line/line";
import { registerServiceWorker } from "../notifications/push";
import { pathFromAppUrl, startAppLinkListener } from "./appLinks";
import { externalTarget, interceptExternalLinkClick, openExternal } from "./openExternal";
import { isAppShell, publicOrigin } from "./shell";
import { startAppShell } from "./startAppShell";

// iOS のアプリの中の画面の違い（docs/specs/T-72-ios-app.md「3.」「4.」「5.」）。
// アプリかどうかは import.meta.env.MODE で決まるので、vi.stubEnv で "app" にして確かめる

const capacitor = vi.hoisted(() => ({
  openWith: vi.fn(async () => undefined),
  listenAppUrls: vi.fn<(onUrl: (url: string) => void) => Promise<void>>(async () => undefined),
}));
vi.mock("./capacitor", () => capacitor);

const asApp = () => vi.stubEnv("MODE", "app");

beforeEach(() => {
  tokenStore.clear();
  capacitor.openWith.mockClear();
  capacitor.listenAppUrls.mockReset();
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("アプリかどうか", () => {
  it("MODE が app のときだけアプリ。Web のオリジンは今のページ、アプリは公開のオリジン", () => {
    expect(isAppShell()).toBe(false);
    expect(publicOrigin()).toBe(window.location.origin);
    asApp();
    expect(isAppShell()).toBe(true);
    expect(publicOrigin()).toBe("https://kokohima.app");
  });

  it("アプリの LINE の共有も、招待リンク（公開のオリジンの URL）をそのまま入れる", () => {
    asApp();
    expect(withOpenExternalBrowser("https://kokohima.app/invite#t=abc")).toBe("https://kokohima.app/invite?openExternalBrowser=1#t=abc");
    expect(decodeURIComponent(lineShareHref("https://kokohima.app/ring#t=x"))).toContain("https://kokohima.app/ring?openExternalBrowser=1#t=x");
  });
});

describe("外のリンク（openExternal）", () => {
  it("line.me は Safari 経由（launcher）、ほかの https は Safari の画面（browser）", () => {
    expect(externalTarget("https://line.me/R/share?text=a")).toBe("launcher");
    expect(externalTarget("https://calendar.google.com/calendar/render?action=TEMPLATE")).toBe("browser");
    expect(externalTarget("https://kokohima.app/api/v1/meetups/x/ics?t=1")).toBe("browser");
  });

  it("https 以外・壊れた URL・line.me に似たホストは開かない／launcher にしない", () => {
    for (const url of ["http://example.com/", "javascript:alert(1)", "data:text/html,x", "/invite", "", "capacitor://localhost/"]) {
      expect(externalTarget(url), url).toBeNull();
    }
    expect(externalTarget("https://line.me.evil.example/R/share")).toBe("browser");
    expect(externalTarget("https://line.me:8443/R/share")).toBe("browser");
  });

  it("アプリでは Capacitor の openWith に渡し、https 以外は何も呼ばない", async () => {
    asApp();
    await openExternal("https://line.me/R/share?text=a");
    await openExternal("https://example.com/a");
    await openExternal("javascript:alert(1)");
    expect(capacitor.openWith.mock.calls).toEqual([
      ["launcher", "https://line.me/R/share?text=a"],
      ["browser", "https://example.com/a"],
    ]);
  });

  it("Web では何もしない（ブラウザに任せる）", async () => {
    await openExternal("https://example.com/a");
    expect(capacitor.openWith).not.toHaveBeenCalled();
  });

  it("target=_blank のリンクの押下は止めて渡す。ほかのリンクはそのまま", () => {
    const open = vi.fn();
    document.body.innerHTML =
      '<a id="ext" href="https://example.com/x" target="_blank"><span id="inner">外</span></a><a id="in" href="/settings">中</a>';
    const click = (id: string) => {
      const event = new MouseEvent("click", { bubbles: true, cancelable: true });
      document.addEventListener("click", (e) => interceptExternalLinkClick(e, open), { once: true });
      document.getElementById(id)?.dispatchEvent(event);
      return event;
    };
    expect(click("inner").defaultPrevented).toBe(true);
    expect(click("in").defaultPrevented).toBe(false);
    expect(open.mock.calls).toEqual([["https://example.com/x"]]);
    document.body.innerHTML = "";
  });
});

describe("Universal Links の受け取り", () => {
  it("公開のオリジンの URL は pathname + search + hash にする", () => {
    expect(pathFromAppUrl("https://kokohima.app/invite?openExternalBrowser=1#t=abc")).toBe("/invite?openExternalBrowser=1#t=abc");
    expect(pathFromAppUrl("https://kokohima.app/ring#t=x")).toBe("/ring#t=x");
    expect(pathFromAppUrl("https://kokohima.app/invites/1")).toBe("/invites/1");
    expect(pathFromAppUrl("https://kokohima.app/")).toBe("/");
  });

  it("オリジンが違う・/api/・/auth/・壊れた URL は捨てる", () => {
    for (const url of [
      "http://kokohima.app/invite",
      "https://kokohima.app.evil.example/invite",
      "https://evil.example/https://kokohima.app/",
      "https://kokohima.app:8443/invite",
      "https://kokohima.app/api/v1/me",
      "https://kokohima.app/auth/complete#code=x",
      "kokohima://invite",
      "not a url",
    ]) {
      expect(pathFromAppUrl(url), url).toBeNull();
    }
  });

  it("アプリでは届いた URL のうち受けるものだけを開く。Web では聞かない", async () => {
    const open = vi.fn();
    await startAppLinkListener(open);
    expect(capacitor.listenAppUrls).not.toHaveBeenCalled();

    asApp();
    capacitor.listenAppUrls.mockImplementation(async (onUrl: (url: string) => void) => {
      onUrl("https://kokohima.app/ring#t=x");
      onUrl("https://evil.example/ring");
      onUrl("https://kokohima.app/auth/complete#code=x");
    });
    await startAppLinkListener(open);
    expect(open.mock.calls).toEqual([["/ring#t=x"]]);
  });
});

describe("T-73・T-74 が入るまでのアプリ", () => {
  it("起動の更新（/auth/refresh）を送らず、ログインしていない扱い", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    asApp();
    expect(await refreshAccessToken()).toBe("unauthenticated");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("Service Worker を登録しない（Web では登録する）", () => {
    const register = vi.fn(async () => ({}));
    vi.stubGlobal("navigator", { ...navigator, serviceWorker: { register } });
    asApp();
    registerServiceWorker();
    expect(register).not.toHaveBeenCalled();
    vi.unstubAllEnvs();
    registerServiceWorker();
    expect(register).toHaveBeenCalledWith("/sw.js");
  });

  it("ログインのボタンの代わりに案内の一文。エラー色にしない", () => {
    asApp();
    render(<LoginButtons returnTo="/" />);
    expect(screen.getByRole("status")).toHaveTextContent("アプリでのログインは、次の更新で使えるようになります");
    expect(screen.queryAllByRole("link")).toEqual([]);
    expect(document.querySelector("[class*='danger'], [class*='error'], [class*='red']")).toBeNull();
  });

  it("Web では今までどおりログインのボタン", () => {
    render(<LoginButtons returnTo="/" />);
    expect(screen.getByRole("link", { name: "LINEではじめる" })).toHaveAttribute("href", "/api/v1/auth/line/start?returnTo=%2F");
    expect(screen.queryByRole("status")).toBeNull();
  });
});

describe("アプリの起動のときの登録（startAppShell）", () => {
  it("Web では何も登録しない", () => {
    const add = vi.spyOn(document, "addEventListener");
    startAppShell();
    expect(add).not.toHaveBeenCalledWith("click", expect.any(Function));
    expect(capacitor.listenAppUrls).not.toHaveBeenCalled();
    add.mockRestore();
  });

  it("アプリでは、外のリンクの押下を横取りし、届いた経路を外から開いた扱いで開く（閉じると fallback へ）", async () => {
    asApp();
    window.history.replaceState(null, "", "/");
    let deliver: (url: string) => void = () => undefined;
    capacitor.listenAppUrls.mockImplementation(async (onUrl: (url: string) => void) => {
      deliver = onUrl;
    });
    const add = vi.spyOn(document, "addEventListener");
    startAppShell();
    await waitFor(() => expect(capacitor.listenAppUrls).toHaveBeenCalled());

    const click = add.mock.calls.find(([type]) => type === "click")?.[1] as EventListener;
    document.body.innerHTML = '<a id="ext" href="https://example.com/x" target="_blank">外</a>';
    const event = new MouseEvent("click", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "target", { value: document.getElementById("ext") });
    click(event);
    expect(event.defaultPrevented).toBe(true);
    await waitFor(() => expect(capacitor.openWith).toHaveBeenCalledWith("browser", "https://example.com/x"));

    deliver("https://kokohima.app/invites/1");
    expect(window.location.pathname).toBe("/invites/1");
    expect((window.history.state as { inApp?: boolean } | null)?.inApp).toBeUndefined();
    goBack("/invites");
    expect(window.location.pathname).toBe("/invites");

    document.removeEventListener("click", click);
    add.mockRestore();
    document.body.innerHTML = "";
  });
});

describe(".ics（IcsButton）", () => {
  const MEETUP = "55555555-5555-4555-8555-555555555555";
  const renderIcs = () =>
    render(
      <QueryClientProvider client={new QueryClient()}>
        <IcsButton meetupId={MEETUP} label="端末のカレンダーに追加" className="" />
      </QueryClientProvider>,
    );
  const icsUrl = "https://kokohima.app/api/v1/ics/abc";

  it("アプリでは発行した URL を Safari の画面で開き、WebView の中で移らない", async () => {
    asApp();
    tokenStore.set("access-1", new Date(Date.now() + 600_000).toISOString());
    mockFetch({ [`/api/v1/meetups/${MEETUP}/ics-links`]: json({ url: icsUrl, expiresAt: new Date(Date.now() + 300_000).toISOString() }) });
    const go = vi.spyOn(redirectTo, "go").mockImplementation(() => undefined);
    renderIcs();
    await userEvent.click(screen.getByRole("button", { name: "端末のカレンダーに追加" }));
    await waitFor(() => expect(capacitor.openWith).toHaveBeenCalledWith("browser", icsUrl));
    expect(go).not.toHaveBeenCalled();
    go.mockRestore();
  });

  it("Web では今までどおり画面遷移する", async () => {
    tokenStore.set("access-1", new Date(Date.now() + 600_000).toISOString());
    mockFetch({ [`/api/v1/meetups/${MEETUP}/ics-links`]: json({ url: icsUrl, expiresAt: new Date(Date.now() + 300_000).toISOString() }) });
    const go = vi.spyOn(redirectTo, "go").mockImplementation(() => undefined);
    renderIcs();
    await userEvent.click(screen.getByRole("button", { name: "端末のカレンダーに追加" }));
    await waitFor(() => expect(go).toHaveBeenCalledWith(icsUrl));
    expect(capacitor.openWith).not.toHaveBeenCalled();
    go.mockRestore();
  });
});
