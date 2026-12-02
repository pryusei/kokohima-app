// 暇つぶしガチャのビルド（apps/web/dist/gacha.html・gacha/r/<id>.html）の検査（docs/specs/T-84-gacha.md「振る舞い 3.」、セキュリティの要件3・4）。
// ない番号は Worker が /gacha へ移すので、404 のページは作らない（docs/specs/T-86-gacha-spin.md 決めたこと8。残っていたら止める）
// check-web-dist.mjs はファイルを読んで渡すだけ。ファイルを読まない純粋な関数にして、単体テスト（apps/api/test/gacha.test.ts）から呼ぶ

/** ガチャの JavaScript（データを除く）の gzip の上限（「振る舞い 2b.」の重さ） */
export const GACHA_JS_GZIP_LIMIT = 20 * 1024;

/** HTML の、ガチャの JavaScript の URL（module の script と modulepreload）。同じオリジンの /assets/ のものだけ */
export function gachaScriptUrls(html) {
  const urls = [];
  for (const m of html.matchAll(/<script\b[^>]*\bsrc="(\/assets\/[^"]+\.js)"/gi)) urls.push(m[1]);
  for (const m of html.matchAll(/<link\b[^>]*rel="modulepreload"[^>]*href="(\/assets\/[^"]+\.js)"/gi)) urls.push(m[1]);
  return urls;
}

/** 1ページの問題（script・style・コメント・外のオリジン） */
function pageProblems(name, html) {
  const problems = [];
  for (const m of html.matchAll(/<script\b([^>]*)>/gi)) {
    const attrs = m[1] ?? "";
    const src = /\bsrc\s*=\s*["']?([^"'\s>]*)/i.exec(attrs)?.[1];
    if (src === undefined) {
      // データの JSON（実行されない）だけ。インラインの script は CSP で止まるので置かない
      if (!/\btype\s*=\s*["']application\/json["']/i.test(attrs)) problems.push(`${name} にインラインの script があります`);
    } else if (!/^\/(?!\/)/.test(src)) {
      problems.push(`${name} に外のオリジンの script があります（${src}）`);
    }
  }
  if (/<style\b/i.test(html)) problems.push(`${name} にインラインの style 要素があります`);
  if (/\sstyle\s*=/i.test(html)) problems.push(`${name} に style 属性があります`);
  if (/<!--/.test(html)) problems.push(`${name} に HTML のコメント（差し込み口の残り）があります`);
  // 外のオリジンのものを読まない・指さない（OGP の meta の content は除く。シェアの URL は画面の JavaScript が組み立てる）
  // 本番のオリジン（https://kokohima.app/）は外ではない（canonical。docs/specs/T-87-seo-basics.md 決めたこと5）
  for (const m of html.matchAll(/\b(src|href|srcset|action)\s*=\s*["']?\s*((?:https?:)?\/\/[^"'\s>]*)/gi)) {
    if (isOwnOrigin(m[2])) continue;
    problems.push(`${name} に外のオリジンを指す ${m[1]} があります（${m[2]}）`);
  }
  return problems;
}

/**
 * ガチャのビルドの問題の一覧。なければ空。
 * @param {{ pages: Map<string, string>; ids: number[]; jsGzipBytes: number | null }} input
 *   pages：dist からの相対のパス（gacha.html・gacha/r/<id>.html）→ HTML。ids：items.json の番号。
 *   jsGzipBytes：gacha.html が読む JavaScript の gzip の合計（読めなければ null）
 * @returns {string[]}
 */
export function gachaDistProblems({ pages, ids, jsGzipBytes }) {
  const problems = [];
  if (!pages.has("gacha.html")) problems.push("dist に gacha.html がありません（apps/web/vite.config.ts の入口とガチャのプラグインを確かめてください）");
  if (pages.has("gacha/404.html")) problems.push("dist に gacha/404.html があります（ない番号は Worker が /gacha へ移す。T-86 決めたこと8）");
  const expected = new Set(ids.map((id) => `gacha/r/${id}.html`));
  for (const name of expected) if (!pages.has(name)) problems.push(`dist に ${name} がありません`);
  for (const name of pages.keys()) {
    if (name.startsWith("gacha/r/") && !expected.has(name)) problems.push(`dist にデータにない結果のページ ${name} があります`);
  }
  for (const [name, html] of pages) {
    problems.push(...pageProblems(name, html));
  }
  const draw = pages.get("gacha.html");
  if (draw !== undefined && !/<script\b[^>]*type="application\/json"[^>]*id="gacha-data"/.test(draw)) {
    problems.push("gacha.html にデータ（gacha-data）がありません");
  }
  if (jsGzipBytes === null) problems.push("gacha.html が読む JavaScript が見つかりません");
  else if (jsGzipBytes > GACHA_JS_GZIP_LIMIT) {
    problems.push(`ガチャの JavaScript が gzip で ${jsGzipBytes} バイトあります（${GACHA_JS_GZIP_LIMIT} バイトまで）`);
  }
  return problems;
}

/** 本番のオリジンの URL か（`https://kokohima.app/` で始まる。`https://kokohima.app.example/` などは外） */
export function isOwnOrigin(url) {
  return url === "https://kokohima.app" || url.startsWith("https://kokohima.app/");
}
