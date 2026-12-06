import { describe, expect, it } from "vitest";
import { callbackOkDetail, FUNNEL_BROWSERS, funnelBrowser, LOGIN_FROM_VALUES, loginFrom } from "./loginFunnel";

// ログインの画面の from とアプリ内ブラウザの種類（docs/specs/T-85-signup-funnel.md 決めたこと2・3、「テスト計画」。youtube は docs/specs/T-101-youtube-inapp.md）

const login = (query = "") => new URL(`https://kokohima.app/login${query}`);

describe("from の読み方", () => {
  it.each(["lp_header", "lp_hero", "lp_end"])("?from=%s はそのまま", (from) => {
    expect(loginFrom(login(`?from=${from}`))).toBe(from);
  });

  it("付いていない・決めた値にない・大文字・空・長い値は other。1つめの値だけを見る", () => {
    for (const q of ["", "?from=", "?from=LP_HERO", "?from=tiktok", "?from=lp_hero%20", `?from=${"x".repeat(300)}`, "?error=login_failed", "?src=lp_hero"]) {
      expect(loginFrom(login(q)), q).toBe("other");
    }
    expect(loginFrom(login("?from=unknown&from=lp_hero"))).toBe("other");
    expect(loginFrom(login("?from=lp_end&from=unknown"))).toBe("lp_end");
    expect(loginFrom(login("?error=login_failed&from=lp_header"))).toBe("lp_header");
  });

  it("列に入る値は決めた4つだけ", () => {
    expect(LOGIN_FROM_VALUES).toEqual(["lp_header", "lp_hero", "lp_end", "other"]);
  });
});

describe("アプリ内ブラウザの種類", () => {
  it.each([
    ["Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Safari Line/13.16.0", "line"],
    ["Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Twitter for iPhone/10.0", "x"],
    [
      "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 309.0.0.0 (iPhone14,5; iOS 17_0; ja_JP)",
      "instagram",
    ],
    [
      "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 musical_ly_32.5.0 BytedanceWebview/d8a21c6",
      "tiktok",
    ],
    ["Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 [FBAN/FBIOS;FBAV/440.0.0]", "facebook"],
    [
      "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 com.google.ios.youtube/19.45.4 (iPhone14,5; U; CPU iOS 17_0 like Mac OS X; ja_JP)",
      "youtube",
    ],
    ["Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1", "normal"],
    ["Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36", "normal"],
  ])("%s は %s", (ua, browser) => {
    expect(funnelBrowser(ua)).toBe(browser);
  });

  it("User-Agent がないときは normal。列に入る値は決めた7つだけ（youtube は T-101）", () => {
    expect(funnelBrowser(null)).toBe("normal");
    expect(funnelBrowser(undefined)).toBe("normal");
    expect(FUNNEL_BROWSERS).toEqual(["line", "x", "instagram", "tiktok", "facebook", "youtube", "normal"]);
  });
});

describe("callback_ok の中身", () => {
  it("利用者を作ったら new、既存なら existing", () => {
    expect(callbackOkDetail(true)).toBe("new");
    expect(callbackOkDetail(false)).toBe("existing");
  });
});
