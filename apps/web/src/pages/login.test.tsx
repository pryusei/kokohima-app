import { screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { tokenStore } from "../auth/tokenStore";
import { json, mockFetch, renderApp } from "../test/helpers";

// ログインの画面の文言（利用者と決めた：カレンダーについての1行は出さない）

beforeEach(() => {
  tokenStore.clear();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("ログインの画面", () => {
  it("Google のログインのボタンを出し、カレンダーについての1行は出さない", async () => {
    window.history.replaceState(null, "", "/login");
    mockFetch({ "/api/v1/auth/refresh": json({}, 401) });
    renderApp();
    expect(await screen.findByRole("link", { name: "Googleでログイン" })).toBeVisible();
    expect(screen.queryByText(/連携するまで読みません/)).toBeNull();
    // LINE以外では、開き直す帯を出さない（T-28）
    expect(screen.queryByRole("link", { name: "ブラウザで開き直す" })).toBeNull();
  });

  // ログインの画面の ?src= をログインの開始に載せる（docs/specs/T-125-signup-src-fix.md 決めたこと5。Issue #430）
  it("?src= があれば、ログインのボタンの開始の URL に src を足す（returnTo も残す）", async () => {
    window.history.replaceState(null, "", "/login?from=lp_hero&returnTo=%2Ffriends&src=tsukutta");
    mockFetch({ "/api/v1/auth/refresh": json({}, 401) });
    renderApp();
    expect(await screen.findByRole("link", { name: "Googleでログイン" })).toHaveAttribute(
      "href",
      "/api/v1/auth/google/start?returnTo=%2Ffriends&src=tsukutta",
    );
    expect(screen.getByRole("link", { name: "LINEでログイン" })).toHaveAttribute("href", "/api/v1/auth/line/start?returnTo=%2Ffriends&src=tsukutta");
  });

  it("?src= がない・形が合わない（大文字・記号・33文字以上・空）ときは、開始の URL を変えない", async () => {
    for (const src of [null, "NeoApp", "a&b=c", "a".repeat(33), ""]) {
      const search = src === null ? "" : `?${new URLSearchParams({ src })}`;
      window.history.replaceState(null, "", `/login${search}`);
      mockFetch({ "/api/v1/auth/refresh": json({}, 401) });
      const { unmount } = renderApp();
      expect(await screen.findByRole("link", { name: "Googleでログイン" }), String(src)).toHaveAttribute("href", "/api/v1/auth/google/start?returnTo=%2F");
      unmount();
    }
  });

  it("LINEのアプリ内ブラウザでは、今のURLに openExternalBrowser=1 を足した「ブラウザで開き直す」を出す（T-28）", async () => {
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue(
      "Mozilla/5.0 (Linux; Android 14; wv) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36 Line/15.2.1/IAB",
    );
    window.history.replaceState(null, "", "/login?returnTo=%2Ffriends");
    mockFetch({ "/api/v1/auth/refresh": json({}, 401) });
    renderApp();
    expect(await screen.findByRole("link", { name: "ブラウザで開き直す" })).toHaveAttribute(
      "href",
      "/login?returnTo=%2Ffriends&openExternalBrowser=1",
    );
    expect(screen.getByRole("link", { name: "Googleでログイン" })).toBeVisible();
  });

  // T-82「4.」：X・Instagram・TikTok・Facebook のアプリ内ブラウザにも帯を出す。開き直しのリンクはない
  describe("LINE 以外のアプリ内ブラウザ（T-82）", () => {
    const UAS = {
      TikTok:
        "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 musical_ly_37.5.0 JsSdk/2.0 NetType/WIFI BytedanceWebview/d8a21c6",
      X: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Twitter for iPhone/10.70",
      Instagram:
        "Mozilla/5.0 (Linux; Android 14; SM-S918B Build/UP1A.231005.007; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.6778.39 Mobile Safari/537.36 Instagram 357.0.0.25.101 Android (34/14; 480dpi; 1080x2340; samsung; SM-S918B; dm3q; qcom; ja_JP; 658426434)",
      Facebook:
        "Mozilla/5.0 (Linux; Android 14; SM-S918B Build/UP1A.231005.007; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.6778.39 Mobile Safari/537.36 [FB_IAB/FB4A;FBAV/490.0.0.48.81;]",
    };

    it.each(Object.entries(UAS))("%s の中では、その名前の帯を出し、開き直しのボタンは出さない。ログインのボタンは LINE が先", async (name, ua) => {
      vi.spyOn(navigator, "userAgent", "get").mockReturnValue(ua);
      window.history.replaceState(null, "", "/login");
      mockFetch({ "/api/v1/auth/refresh": json({}, 401) });
      renderApp();
      const notice = await screen.findByRole("region", { name: "ブラウザで開き直す" });
      expect(notice).toHaveTextContent(`${name}の中で開いています。Googleでログインするときは、ブラウザで開き直してください。`);
      expect(notice).toHaveTextContent("右上（または右下）のメニューから［ブラウザで開く］を選んでください。");
      expect(notice).not.toHaveTextContent("LINE");
      expect(screen.queryByRole("link", { name: "ブラウザで開き直す" })).toBeNull();
      // 帯と中の文に、赤やエラー色を使わない
      for (const el of [notice, ...notice.querySelectorAll("*")]) expect(el.className).not.toMatch(/red|rose|danger|error|warn/);
      expect(notice.className).toContain("bg-surface-sunken");
      const logins = screen.getAllByRole("link", { name: /でログイン/ });
      expect(logins[0]).toHaveAccessibleName("LINEでログイン");
    });

    // T-101：YouTube（iOS）のアプリ内ブラウザは、メニューが右上の︙。帯は1文だけ
    it("YouTube の中では、ログインのボタンの上に YouTube の帯を出し、開き直しのボタンは出さない。ログインのボタンは LINE が先（T-101）", async () => {
      vi.spyOn(navigator, "userAgent", "get").mockReturnValue(
        "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 com.google.ios.youtube/19.45.4 (iPhone15,2; U; CPU iOS 18_1 like Mac OS X; ja_JP)",
      );
      window.history.replaceState(null, "", "/login");
      mockFetch({ "/api/v1/auth/refresh": json({}, 401) });
      renderApp();
      const notice = await screen.findByRole("region", { name: "ブラウザで開き直す" });
      expect(notice).toHaveTextContent(
        /^YouTubeの中で開いています。Googleでログインできないときは、右上の︙から［ブラウザで開く］を選んでください。$/,
      );
      expect(screen.queryByRole("link", { name: "ブラウザで開き直す" })).toBeNull();
      for (const el of [notice, ...notice.querySelectorAll("*")]) expect(el.className).not.toMatch(/red|rose|danger|error|warn/);
      expect(notice.className).toContain("bg-surface-sunken");
      const logins = screen.getAllByRole("link", { name: /でログイン/ });
      expect(logins[0]).toHaveAccessibleName("LINEでログイン");
      // 帯はログインのボタンより上
      expect(notice.compareDocumentPosition(logins[0]!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    it("Android の YouTube（Chrome の Custom Tabs。UA はふつうの Chrome）では帯を出さない（T-101）", async () => {
      vi.spyOn(navigator, "userAgent", "get").mockReturnValue(
        "Mozilla/5.0 (Linux; Android 14; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
      );
      window.history.replaceState(null, "", "/login");
      mockFetch({ "/api/v1/auth/refresh": json({}, 401) });
      renderApp();
      expect(await screen.findByRole("link", { name: "Googleでログイン" })).toBeVisible();
      expect(screen.queryByRole("region", { name: "ブラウザで開き直す" })).toBeNull();
    });

    it("LINE の中では、今の LINE の帯のまま", async () => {
      vi.spyOn(navigator, "userAgent", "get").mockReturnValue(
        "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Safari Line/15.2.0",
      );
      window.history.replaceState(null, "", "/login");
      mockFetch({ "/api/v1/auth/refresh": json({}, 401) });
      renderApp();
      const notice = await screen.findByRole("region", { name: "ブラウザで開き直す" });
      expect(notice).toHaveTextContent("LINEの中で開いています。「LINEでログイン」なら、このまま続けられます。");
      expect(screen.getByRole("link", { name: "ブラウザで開き直す" })).toHaveAttribute("href", "/login?openExternalBrowser=1");
    });

    it("Safari では帯を出さない", async () => {
      vi.spyOn(navigator, "userAgent", "get").mockReturnValue(
        "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1",
      );
      window.history.replaceState(null, "", "/login");
      mockFetch({ "/api/v1/auth/refresh": json({}, 401) });
      renderApp();
      expect(await screen.findByRole("link", { name: "Googleでログイン" })).toBeVisible();
      expect(screen.queryByRole("region", { name: "ブラウザで開き直す" })).toBeNull();
      expect(screen.queryByText(/の中で開いています/)).toBeNull();
    });
  });

  // T-124 決めたこと6・7：失敗時はプロバイダと returnTo を保ち、LINE は再試行として開始する
  it("LINE の失敗では案内を出し、LINE ボタンの行き先に retry=1 と returnTo が付く", async () => {
    window.history.replaceState(null, "", "/login?error=login_failed&provider=line&returnTo=%2Ffriends&retry=1");
    mockFetch({ "/api/v1/auth/refresh": json({}, 401) });
    renderApp();
    expect(await screen.findByText(/LINEアプリに切り替わって戻れなかったのかもしれません/)).toBeVisible();
    expect(screen.getByRole("link", { name: "LINEでログイン" })).toHaveAttribute(
      "href",
      "/api/v1/auth/line/start?returnTo=%2Ffriends&retry=1",
    );
    expect(screen.getByRole("link", { name: "Googleでログイン" })).toHaveAttribute(
      "href",
      "/api/v1/auth/google/start?returnTo=%2Ffriends",
    );
  });

  // T-124 の retry と T-125 の src を併用できる（docs/specs/T-125-signup-src-fix.md 決めたこと5）
  it("LINE の失敗の画面に ?src= があれば、LINE ボタンの行き先に retry=1 と src の両方が付く", async () => {
    window.history.replaceState(null, "", "/login?error=login_failed&provider=line&returnTo=%2Ffriends&src=neoapp");
    mockFetch({ "/api/v1/auth/refresh": json({}, 401) });
    renderApp();
    expect(await screen.findByRole("link", { name: "LINEでログイン" })).toHaveAttribute(
      "href",
      "/api/v1/auth/line/start?returnTo=%2Ffriends&retry=1&src=neoapp",
    );
    expect(screen.getByRole("link", { name: "Googleでログイン" })).toHaveAttribute("href", "/api/v1/auth/google/start?returnTo=%2Ffriends&src=neoapp");
  });

  it("provider がない・知らない値の失敗では、案内も retry も付けない", async () => {
    window.history.replaceState(null, "", "/login?error=login_failed&provider=unknown");
    mockFetch({ "/api/v1/auth/refresh": json({}, 401) });
    renderApp();
    expect(await screen.findByText(/ログインできませんでした/)).toBeVisible();
    expect(screen.queryByText(/LINEアプリに切り替わって/)).toBeNull();
    expect(screen.getByRole("link", { name: "LINEでログイン" })).toHaveAttribute(
      "href",
      "/api/v1/auth/line/start?returnTo=%2F",
    );
  });
});
