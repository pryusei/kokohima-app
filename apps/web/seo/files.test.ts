import { describe, expect, it } from "vitest";
import { GACHA_ITEMS, type GachaItem } from "../../../packages/shared/src/gacha/index";
import { escapeXml, robotsTxt, sitemapPaths, sitemapXml } from "./files";

// robots.txt と sitemap.xml の中身（docs/specs/T-87-seo-basics.md 決めたこと1・2、「テスト計画」）

describe("robots.txt", () => {
  it("公開ページを許し、/api/ だけを止め、Sitemap の場所を書く。リンクの受け口は止めない", () => {
    expect(robotsTxt()).toBe("User-agent: *\nAllow: /\nDisallow: /api/\n\nSitemap: https://kokohima.app/sitemap.xml\n");
    for (const p of ["/invite", "/ring", "/kokodou", "/gacha"]) expect(robotsTxt()).not.toContain(`Disallow: ${p}`);
  });
});

describe("sitemap.xml", () => {
  it("公開ページと、外した結果を除くガチャの結果のページ。ログインが要る画面・リンクの受け口は入れない", () => {
    const items = [GACHA_ITEMS[0], { ...(GACHA_ITEMS[1] as GachaItem), retired: true as const }, GACHA_ITEMS[2]] as GachaItem[];
    const paths = sitemapPaths(items);
    expect(paths).toEqual(["/", "/gacha", "/privacy", "/terms", `/gacha/r/${items[0]?.id}`, `/gacha/r/${items[2]?.id}`]);
    for (const p of ["/login", "/invite", "/ring", "/kokodou", "/settings", "/invites", "/friends"]) expect(paths).not.toContain(p);
  });

  it("今のデータでは、すべての結果（外したものを除く）が入る", () => {
    const active = GACHA_ITEMS.filter((it) => !it.retired);
    expect(sitemapPaths(GACHA_ITEMS)).toHaveLength(4 + active.length);
  });

  it("sitemaps.org の urlset で、loc は絶対 URL。DOMParser で XML として読める", () => {
    const xml = sitemapXml(GACHA_ITEMS);
    expect(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">')).toBe(true);
    const doc = new DOMParser().parseFromString(xml, "application/xml");
    expect(doc.getElementsByTagName("parsererror")).toHaveLength(0);
    const locs = [...doc.getElementsByTagName("loc")].map((e) => e.textContent);
    expect(locs[0]).toBe("https://kokohima.app/");
    expect(locs).toContain("https://kokohima.app/gacha/r/1");
    for (const loc of locs) expect(loc).toMatch(/^https:\/\/kokohima\.app\//);
  });

  it("XML の文字を逃がす", () => {
    expect(escapeXml(`a&b<c>"d'`)).toBe("a&amp;b&lt;c&gt;&quot;d&apos;");
  });
});
