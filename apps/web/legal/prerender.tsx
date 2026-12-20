import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createElement, type ComponentType } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { PrivacyPage } from "../src/pages/PrivacyPage";
import { TermsPage } from "../src/pages/TermsPage";
import { legalPageHtml, PRIVACY_PAGE, TERMS_PAGE, type LegalPage } from "./render";

// プライバシー ポリシーと利用規約の静的HTMLをビルドで出す入口（docs/specs/T-122-legal-static-pages.md 決めたこと1〜3）。
// apps/web の build の最後に、Vite の SSR ビルド（dist-ssr/prerender.js）として Node で実行する。
// 本文は原文コンポーネントをそのまま描画する。文言をここに複製しない

const dist = join(dirname(fileURLToPath(import.meta.url)), "..", "dist");
const template = readFileSync(join(dist, "index.html"), "utf8");

const pages: { page: LegalPage; component: ComponentType }[] = [
  { page: PRIVACY_PAGE, component: PrivacyPage },
  { page: TERMS_PAGE, component: TermsPage },
];

for (const { page, component } of pages) {
  const bodyHtml = renderToStaticMarkup(createElement(component));
  writeFileSync(join(dist, page.fileName), legalPageHtml(template, page, bodyHtml));
  console.log(`${page.fileName} を出しました（本文 ${bodyHtml.length} 文字）`);
}

// 原文コンポーネントが読み込むモジュール（src/auth/refresh.ts の BroadcastChannel など）が Node のイベントループを
// 生かしたままにし、終わらないビルドになるため、書き出したら明示的に終える
process.exit(0);
