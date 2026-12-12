// プライバシー ポリシーと利用規約の静的HTML（apps/web/dist）の検査（docs/specs/T-122-legal-static-pages.md 決めたこと7）。
// check-web-dist.mjs はファイルを読んで渡すだけ。ファイルを読まない純粋な関数にして、単体テスト（apps/api/test/legalDist.test.ts）から呼ぶ

const PAGES = [
  { key: "privacy", fileName: "privacy.html", title: "プライバシー ポリシー｜ここ暇", canonical: "https://kokohima.app/privacy", marker: "預かる情報" },
  { key: "terms", fileName: "terms.html", title: "利用規約｜ここ暇", canonical: "https://kokohima.app/terms", marker: "第1条" },
];

/**
 * @param {{ privacy: string | null; terms: string | null }} input
 *   それぞれ dist の privacy.html・terms.html の中身（ないときは null）
 * @returns {string[]}
 */
export function legalDistProblems(input) {
  const problems = [];
  for (const page of PAGES) {
    const html = input[page.key];
    if (html === null) {
      problems.push(`dist に ${page.fileName} がありません（apps/web/legal/prerender.tsx を確かめてください）`);
      continue;
    }
    // JS なしで本文が読めること（Google の確認システムが読むのはこのHTML。T-122）
    if (!html.includes(page.marker)) problems.push(`${page.fileName} に本文の目印「${page.marker}」がありません`);
    if (!html.includes("制定日：")) problems.push(`${page.fileName} に制定日の行がありません`);
    if (!html.includes(`<title>${page.title}</title>`)) problems.push(`${page.fileName} の title が「${page.title}」ではありません`);
    if (!html.includes(`<link rel="canonical" href="${page.canonical}" />`))
      problems.push(`${page.fileName} に canonical（${page.canonical}）がありません`);
    if (!/<meta name="description" content="[^"]+"/.test(html)) problems.push(`${page.fileName} に meta description がありません`);
    if (/<div id="root"><\/div>/.test(html)) problems.push(`${page.fileName} の #root が空です（プリレンダリングできていません）`);
  }
  return problems;
}
