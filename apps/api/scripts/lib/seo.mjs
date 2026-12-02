// robots.txt・sitemap.xml・404 のページ（apps/web/dist）の検査（docs/specs/T-87-seo-basics.md 決めたこと1〜4）。
// check-web-dist.mjs はファイルを読んで渡すだけ。ファイルを読まない純粋な関数にして、単体テスト（apps/api/test/seo.test.ts）から呼ぶ

/**
 * @param {{ robots: string | null; sitemap: string | null; notfound: string | null; ids: number[] }} input
 *   それぞれ dist の robots.txt・sitemap.xml・notfound.html の中身（ないときは null）。ids は外した結果を除くガチャの番号
 * @returns {string[]}
 */
export function seoDistProblems({ robots, sitemap, notfound, ids }) {
  const problems = [];
  if (robots === null) problems.push("dist に robots.txt がありません（apps/web/seo/vitePlugin.ts を確かめてください）");
  else if (!robots.includes("Sitemap: https://kokohima.app/sitemap.xml")) problems.push("robots.txt に Sitemap の行がありません");
  if (sitemap === null) problems.push("dist に sitemap.xml がありません（apps/web/seo/vitePlugin.ts を確かめてください）");
  else {
    if (!sitemap.startsWith('<?xml version="1.0" encoding="UTF-8"?>')) problems.push("sitemap.xml が XML の宣言で始まりません");
    for (const path of ["/", "/gacha", "/privacy", "/terms", ...ids.map((id) => `/gacha/r/${id}`)]) {
      if (!sitemap.includes(`<loc>https://kokohima.app${path}</loc>`)) problems.push(`sitemap.xml に ${path} がありません`);
    }
  }
  if (notfound === null) problems.push("dist に notfound.html がありません（apps/web/vite.config.ts の入口を確かめてください）");
  else {
    if (/<script\b/i.test(notfound)) problems.push("notfound.html に script があります（404 のページは JavaScript なし）");
    if (!/<meta name="robots" content="noindex"/.test(notfound)) problems.push("notfound.html に noindex がありません");
    if (/<!--/.test(notfound)) problems.push("notfound.html に HTML のコメントがあります");
    if (/\sstyle\s*=|<style\b/i.test(notfound)) problems.push("notfound.html にインラインの style があります");
  }
  return problems;
}
