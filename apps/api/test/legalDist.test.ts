import { describe, expect, it } from "vitest";
import { legalDistProblems } from "../scripts/lib/legal.mjs";

// プライバシー ポリシーと利用規約の静的HTMLの検査（docs/specs/T-122-legal-static-pages.md 決めたこと7）

const page = (title: string, canonical: string, marker: string) =>
  [
    "<!doctype html>",
    '<html lang="ja">',
    "  <head>",
    `    <title>${title}</title>`,
    '    <meta name="description" content="説明" />',
    `    <link rel="canonical" href="${canonical}" data-legal-head="${new URL(canonical).pathname}" />`,
    "  </head>",
    `  <body><div id="root"><article><p>制定日：2026年11月23日</p><h2>${marker}</h2></article></div></body>`,
    "</html>",
  ].join("\n");

const ok = {
  privacy: page("プライバシー ポリシー｜ここ暇", "https://kokohima.app/privacy", "2. 預かる情報"),
  terms: page("利用規約｜ここ暇", "https://kokohima.app/terms", "第1条（同意）"),
};

describe("legalDistProblems", () => {
  it("本文・制定日・title・canonical・description がそろっていれば問題なし", () => {
    expect(legalDistProblems(ok)).toEqual([]);
  });

  it("ファイルがなければ問題として出す", () => {
    expect(legalDistProblems({ privacy: null, terms: null })).toEqual([
      "dist に privacy.html がありません（apps/web/legal/prerender.tsx を確かめてください）",
      "dist に terms.html がありません（apps/web/legal/prerender.tsx を確かめてください）",
    ]);
  });

  it("SPAシェルのまま（#root が空・本文なし）は問題として出す", () => {
    const shell = '<!doctype html><html><head><title>ここ暇</title></head><body><div id="root"></div></body></html>';
    const problems = legalDistProblems({ privacy: shell, terms: ok.terms });
    expect(problems).toContain("privacy.html に本文の目印「預かる情報」がありません");
    expect(problems).toContain("privacy.html に制定日の行がありません");
    expect(problems).toContain("privacy.html の #root が空です（プリレンダリングできていません）");
  });

  it("canonical がない・別のページを指すときは問題として出す", () => {
    const missing = ok.privacy.replace(/ *<link rel="canonical"[^>]*>\n/, "");
    expect(legalDistProblems({ privacy: missing, terms: ok.terms })).toEqual([
      "privacy.html に canonical（https://kokohima.app/privacy）がありません",
    ]);
    const other = ok.terms.replace("https://kokohima.app/terms", "https://kokohima.app/privacy");
    expect(legalDistProblems({ privacy: ok.privacy, terms: other })).toEqual([
      "terms.html に canonical（https://kokohima.app/terms）がありません",
    ]);
  });
});
