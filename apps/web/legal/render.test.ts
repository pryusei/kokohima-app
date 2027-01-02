import { describe, expect, it } from "vitest";
import { legalPageHtml, PRIVACY_PAGE, TERMS_PAGE } from "./render";

// プライバシー ポリシーと利用規約の静的HTMLの組み立て（docs/specs/T-122-legal-static-pages.md「テスト計画」）

const TEMPLATE = [
  "<!doctype html>",
  '<html lang="ja">',
  "  <head>",
  '    <meta charset="UTF-8" />',
  "    <title>ここ暇</title>",
  '    <script type="module" crossorigin src="/assets/index-abc.js"></script>',
  '    <link rel="stylesheet" crossorigin href="/assets/index-abc.css">',
  "  </head>",
  "  <body>",
  '    <div id="root"></div>',
  "  </body>",
  "</html>",
  "",
].join("\n");

describe("legalPageHtml", () => {
  it("#root の中に本文を入れ、JS の読み込みはそのまま残す", () => {
    const html = legalPageHtml(TEMPLATE, PRIVACY_PAGE, "<article><h1>プライバシー ポリシー</h1></article>");
    expect(html).toContain('<div id="root"><article><h1>プライバシー ポリシー</h1></article></div>');
    expect(html).toContain('<script type="module" crossorigin src="/assets/index-abc.js"></script>');
  });

  it("title・meta description・canonical を入れる", () => {
    const privacy = legalPageHtml(TEMPLATE, PRIVACY_PAGE, "<article/>");
    expect(privacy).toContain("<title>プライバシー ポリシー｜ここ暇</title>");
    expect(privacy).toContain('<meta name="description" content="ここ暇（kokohima.app）のプライバシー ポリシー。');
    expect(privacy).toContain('<link rel="canonical" href="https://kokohima.app/privacy" data-legal-head="/privacy" />');
    expect(privacy).toMatch(/<meta name="description" content="[^"]+" data-legal-head="\/privacy" \/>/);
    const terms = legalPageHtml(TEMPLATE, TERMS_PAGE, "<article/>");
    expect(terms).toContain("<title>利用規約｜ここ暇</title>");
    expect(terms).toContain('<link rel="canonical" href="https://kokohima.app/terms" data-legal-head="/terms" />');
  });

  it("差し込み口がないテンプレートでは止まる", () => {
    expect(() => legalPageHtml(TEMPLATE.replace('<div id="root"></div>', ""), PRIVACY_PAGE, "<article/>")).toThrow(
      /#root/,
    );
    expect(() => legalPageHtml(TEMPLATE.replace(/<title>[^<]*<\/title>/, ""), PRIVACY_PAGE, "<article/>")).toThrow(
      /<title>/,
    );
    expect(() => legalPageHtml(TEMPLATE.replace("</head>", ""), PRIVACY_PAGE, "<article/>")).toThrow(/<\/head>/);
  });
});
