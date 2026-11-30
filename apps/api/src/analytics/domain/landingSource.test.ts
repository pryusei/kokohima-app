import { describe, expect, it } from "vitest";
import {
  countsCutoffDay,
  isBot,
  jstDay,
  LANDING_SOURCES,
  landingSource,
  normalizeHost,
  signupRoute,
  SRC_SOURCES,
} from "./landingSource";

// 来た元の決め方・ボットの判定・日本時間の日付（docs/specs/T-83-landing-source-count.md「テスト計画」）

const page = (query = "") => new URL(`https://kokohima.app/${query}`);
const from = (referer: string | null, query = "") => landingSource(page(query), referer);

describe("来た元の関数", () => {
  it.each([
    ["https://www.tiktok.com/@kokohima", "tiktok"],
    ["https://tiktok.com/", "tiktok"],
    ["https://vm.tiktok.com/ZSabc/", "tiktok"],
    ["https://vt.tiktok.com/x", "tiktok"],
    ["https://instagram.com/", "instagram"],
    ["https://www.instagram.com/p/abc", "instagram"],
    ["https://l.instagram.com/?u=https%3A%2F%2Fkokohima.app", "instagram"],
    ["https://t.co/abc", "x"],
    ["https://x.com/kokohima", "x"],
    ["https://twitter.com/", "x"],
    ["https://line.me/R/", "line"],
    ["https://liff.line.me/123", "line"],
    ["https://facebook.com/", "facebook"],
    ["https://l.facebook.com/l.php?u=x", "facebook"],
    ["https://m.facebook.com/", "facebook"],
    ["https://www.facebook.com/", "facebook"],
    ["https://threads.net/@a", "threads"],
    ["https://www.threads.com/@a", "threads"],
    ["https://www.youtube.com/watch?v=1", "youtube"],
    ["https://youtu.be/1", "youtube"],
    ["https://m.youtube.com/", "youtube"],
    ["https://www.producthunt.com/posts/kokohima", "producthunt"],
    ["https://producthunt.com/", "producthunt"],
    ["https://api.producthunt.com/", "producthunt"],
    ["https://www.google.co.jp/", "search"],
    ["https://www.google.com/search?q=%E3%81%93%E3%81%93%E6%9A%87", "search"],
    ["https://news.google.com/", "search"],
    ["https://search.yahoo.co.jp/search?p=x", "search"],
    ["https://www.bing.com/search?q=x", "search"],
    ["https://kokohima.app/privacy", "internal"],
    ["https://www.kokohima.app/", "internal"],
  ] as const)("%s は %s（host は空）", (referer, source) => {
    expect(from(referer)).toEqual({ source, host: "" });
  });

  it("知らないホストは other で、host に形を直したドメインだけを残す（パス・クエリは残さない）", () => {
    expect(from("https://www.Example.COM/some/path?utm_source=x#frag")).toEqual({ source: "other", host: "example.com" });
    expect(from("https://news.ycombinator.com/item?id=1")).toEqual({ source: "other", host: "news.ycombinator.com" });
    expect(from("http://my-site.jp:8080/a")).toEqual({ source: "other", host: "my-site.jp" });
    // 似ているが違うホスト
    expect(from("https://nottiktok.com/")).toEqual({ source: "other", host: "nottiktok.com" });
    expect(from("https://tiktok.com.evil.example/")).toEqual({ source: "other", host: "tiktok.com.evil.example" });
    expect(from("https://kokohima.app.example/")).toEqual({ source: "other", host: "kokohima.app.example" });
    expect(from("https://staging.kokohima.app/")).toEqual({ source: "other", host: "staging.kokohima.app" });
  });

  it("other で形に合わないホスト（100文字を超える・英数字と . - 以外）は host を空にする", () => {
    const long = `${"a".repeat(97)}.jp`;
    expect(long).toHaveLength(100);
    expect(from(`https://${long}/`)).toEqual({ source: "other", host: long });
    expect(from(`https://a${long}/`)).toEqual({ source: "other", host: "" });
    expect(from("https://[::1]/")).toEqual({ source: "other", host: "" });
    expect(from("https://a_b.example/")).toEqual({ source: "other", host: "" });
  });

  it("国際化ドメインは punycode の形で残す", () => {
    expect(from("https://例え.jp/")).toEqual({ source: "other", host: "xn--r8jz45g.jp" });
  });

  it("Referer がない・空・壊れている・http(s) でないときは none", () => {
    expect(from(null)).toEqual({ source: "none", host: "" });
    expect(from("")).toEqual({ source: "none", host: "" });
    expect(from("not a url")).toEqual({ source: "none", host: "" });
    expect(from("https://")).toEqual({ source: "none", host: "" });
    expect(from("android-app://com.zhiliaoapp.musically/")).toEqual({ source: "none", host: "" });
    expect(from("about:blank")).toEqual({ source: "none", host: "" });
  });

  it("src の種類が Referer より先。gacha・friend・producthunt もそのまま", () => {
    for (const src of SRC_SOURCES) {
      expect(from("https://www.google.com/", `?src=${src}`)).toEqual({ source: src, host: "" });
    }
    expect(from(null, "?src=gacha")).toEqual({ source: "gacha", host: "" });
    expect(from(null, "?src=friend")).toEqual({ source: "friend", host: "" });
    expect(from("https://example.com/", "?src=producthunt")).toEqual({ source: "producthunt", host: "" });
  });

  it("種類にない src（大文字・search・other・none・空・長い値）は無視して Referer を見る。1つめの値だけを見る", () => {
    for (const src of ["TikTok", "search", "internal", "other", "none", "", "x".repeat(300), "tiktok%20"]) {
      expect(from("https://t.co/a", `?src=${src}`), src).toEqual({ source: "x", host: "" });
    }
    expect(from(null, "?src=unknown")).toEqual({ source: "none", host: "" });
    expect(from(null, "?src=unknown&src=tiktok")).toEqual({ source: "none", host: "" });
    expect(from(null, "?src=line&src=unknown")).toEqual({ source: "line", host: "" });
  });

  it("列に入る値は決めた種類だけ", () => {
    expect(LANDING_SOURCES).toEqual([
      "tiktok",
      "instagram",
      "x",
      "line",
      "facebook",
      "threads",
      "youtube",
      "producthunt",
      "gacha",
      "friend",
      "search",
      "internal",
      "other",
      "none",
    ]);
  });

  it("normalizeHost：小文字・先頭の www. を除く・形に合わなければ空", () => {
    expect(normalizeHost("WWW.Example.Com")).toBe("example.com");
    expect(normalizeHost("www.")).toBe("");
    expect(normalizeHost("")).toBe("");
    expect(normalizeHost("a b.com")).toBe("");
    expect(normalizeHost("sub.www.example.com")).toBe("sub.www.example.com");
  });
});

describe("ボットの判定", () => {
  it.each([
    "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)",
    "Mozilla/5.0 (compatible; bingbot/2.0)",
    "Slackbot-LinkExpanding 1.0 (+https://api.slack.com/robots)",
    "Mozilla/5.0 (compatible; Discordbot/2.0; +https://discordapp.com)",
    "TelegramBot (like TwitterBot)",
    "Twitterbot/1.0",
    "facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)",
    "WhatsApp/2.23.20.0",
    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/120.0.0.0 Safari/537.36",
    "SomeCrawler/1.0",
    "my-spider",
    "",
    "   ",
  ])("%s は数えない", (ua) => {
    expect(isBot(ua)).toBe(true);
  });

  it("User-Agent がないときも数えない", () => {
    expect(isBot(null)).toBe(true);
    expect(isBot(undefined)).toBe(true);
  });

  it.each([
    // LINE のアプリ内ブラウザ
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Safari Line/13.16.0",
    // Safari
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1",
    // Chrome
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
    // TikTok のアプリ内ブラウザ
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 musical_ly_32.5.0 BytedanceWebview/d8a21c6",
  ])("%s は数える", (ua) => {
    expect(isBot(ua)).toBe(false);
  });
});

describe("日本時間の日付", () => {
  it("日本時間の0時（UTC の15時）の前後で日が分かれる", () => {
    expect(jstDay(Date.parse("2026-11-30T14:59:59.999Z"))).toBe("2026-11-30");
    expect(jstDay(Date.parse("2026-11-30T15:00:00.000Z"))).toBe("2026-12-01");
    expect(jstDay(Date.parse("2026-12-31T15:00:00.000Z"))).toBe("2027-01-01");
  });

  it("掃除の境目は、日本時間で days 日前の日付", () => {
    const now = Date.parse("2026-12-01T00:00:00+09:00");
    expect(countsCutoffDay(now, 400)).toBe("2025-10-27");
    expect(countsCutoffDay(now, 0)).toBe("2026-12-01");
  });
});

describe("登録した数の経路", () => {
  it("招待・輪の Cookie があれば handoff、なければ other", () => {
    expect(signupRoute(true)).toBe("handoff");
    expect(signupRoute(false)).toBe("other");
  });
});
