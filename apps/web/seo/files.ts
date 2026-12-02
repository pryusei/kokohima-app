// robots.txt と sitemap.xml の中身（docs/specs/T-87-seo-basics.md 決めたこと1・2）。ファイルを読み書きしない純粋な関数。
// ビルドの Vite のプラグイン（vitePlugin.ts）から呼び、単体テスト（files.test.ts）で確かめる

import type { GachaItem } from "../../../packages/shared/src/gacha/index";

/** 本番のオリジン（sitemap の URL は絶対 URL） */
export const SITE_ORIGIN = "https://kokohima.app";

/** sitemap に入れる、ガチャ以外の公開ページ（ログインが要る画面・リンクの受け口は入れない） */
export const PUBLIC_PATHS = ["/", "/gacha", "/privacy", "/terms"] as const;

export function robotsTxt(): string {
  return ["User-agent: *", "Allow: /", "Disallow: /api/", "", `Sitemap: ${SITE_ORIGIN}/sitemap.xml`, ""].join("\n");
}

/** XML の文字として逃がす */
export const escapeXml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[c] ?? c);

/** sitemap に入れるパス：公開ページと、外した結果（retired）を除くガチャの結果のページ */
export function sitemapPaths(items: readonly GachaItem[]): string[] {
  return [...PUBLIC_PATHS, ...items.filter((it) => !it.retired).map((it) => `/gacha/r/${it.id}`)];
}

export function sitemapXml(items: readonly GachaItem[]): string {
  const urls = sitemapPaths(items).map((p) => `  <url><loc>${escapeXml(`${SITE_ORIGIN}${p}`)}</loc></url>`);
  return ['<?xml version="1.0" encoding="UTF-8"?>', '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">', ...urls, "</urlset>", ""].join("\n");
}
