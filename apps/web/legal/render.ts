// プライバシー ポリシーと利用規約の静的HTMLの組み立て（docs/specs/T-122-legal-static-pages.md 決めたこと2・4）。
// ファイルを読み書きしない純粋な関数。ビルドのプリレンダリング（prerender.tsx）から呼び、単体テスト（render.test.ts）で確かめる。
// 本文は原文コンポーネント（src/pages/PrivacyPage.tsx・TermsPage.tsx）を描画したものを受け取る。ここに文言を書かない

import { LEGAL_HEAD_ATTR } from "../src/legalHead";

/** 本番のオリジン（canonical は絶対URL。apps/web/seo/files.ts と同じ） */
const SITE_ORIGIN = "https://kokohima.app";

export type LegalPage = {
  /** dist に出すファイル名 */
  fileName: string;
  /** 公開するパス（canonical に使う） */
  path: string;
  /** 画面の題と同じ title */
  title: string;
  /** meta description */
  description: string;
};

export const PRIVACY_PAGE: LegalPage = {
  fileName: "privacy.html",
  path: "/privacy",
  title: "プライバシー ポリシー｜ここ暇",
  description: "ここ暇（kokohima.app）のプライバシー ポリシー。預かる個人情報と、その扱いを書いています。",
};

export const TERMS_PAGE: LegalPage = {
  fileName: "terms.html",
  path: "/terms",
  title: "利用規約｜ここ暇",
  description: "ここ暇（kokohima.app）の利用規約。このサービスを使うときの決まりを書いています。",
};

/** HTML の属性・テキストとして逃がす */
const escapeHtml = (s: string) =>
  s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c] ?? c);

/**
 * ビルド済みの index.html をひな形にして、#root の中にプリレンダリングした本文を入れた静的HTMLを作る。
 * JS が動く環境では今までどおり SPA が描画し直し、JS なし・クローラではこの本文がそのまま読める（決めたこと2）。
 * 差し込み口（#root・title・</head>）がなければ Error（ビルドを止める）
 */
export function legalPageHtml(template: string, page: LegalPage, bodyHtml: string): string {
  if (!template.includes('<div id="root"></div>')) {
    throw new Error("index.html に #root（<div id=\"root\"></div>）がありません（apps/web/index.html を確かめてください）");
  }
  if (!/<title>[^<]*<\/title>/.test(template)) {
    throw new Error("index.html に <title> がありません（apps/web/index.html を確かめてください）");
  }
  if (!template.includes("</head>")) {
    throw new Error("index.html に </head> がありません（apps/web/index.html を確かめてください）");
  }
  const head = [
    // SPA でほかの経路に移ったら取り除けるよう、目印にページのパスを付ける（決めたこと8。src/legalHead.ts）
    `<meta name="description" content="${escapeHtml(page.description)}" ${LEGAL_HEAD_ATTR}="${page.path}" />`,
    `<link rel="canonical" href="${SITE_ORIGIN}${page.path}" ${LEGAL_HEAD_ATTR}="${page.path}" />`,
  ].join("\n    ");
  return template
    .replace(/<title>[^<]*<\/title>/, `<title>${escapeHtml(page.title)}</title>`)
    .replace("</head>", `  ${head}\n  </head>`)
    .replace('<div id="root"></div>', `<div id="root">${bodyHtml}</div>`);
}
