import { rmSync } from "node:fs";
import { join, resolve } from "node:path";
import type { Plugin } from "vite";
import { GACHA_ID_PATTERN, GACHA_ITEMS, gachaItemsSchema, type GachaItem } from "../../../packages/shared/src/gacha/index";
import { renderGachaPage, resultPath } from "./render";

// 暇つぶしガチャの結果のページを作る Vite のプラグイン（docs/specs/T-84-gacha.md「振る舞い 3.」）。
// - ビルド：できた gacha.html をひな形にして、gacha.html（/gacha。はじめの画面で結果を出さない。T-86）・gacha/r/<id>.html（結果ごと）を出す。
//   ない番号は Worker が /gacha へリダイレクトするので、404 のページは作らない（T-86 決めたこと8）。中身は gachaItemsSchema で確かめ、合わなければビルドを止める
// - 開発（vite dev）：/gacha/r/<id> も gacha.html で開き、差し込み口をその URL の形（はじめの画面か結果）で埋める

/** 中身を確かめて返す。合わなければ Error（ビルドを止める） */
export function checkedItems(items: readonly unknown[] = GACHA_ITEMS): GachaItem[] {
  const parsed = gachaItemsSchema.safeParse(items);
  if (!parsed.success) {
    throw new Error(`暇つぶしガチャの中身（packages/shared/src/gacha/items.json）がスキーマに合いません：${JSON.stringify(parsed.error.issues.slice(0, 5))}`);
  }
  return parsed.data;
}

/** ビルドで出すファイルの一覧（ファイル名 → HTML）。gacha.html 自身も /gacha の形に置き換える */
export function gachaPages(template: string, items: GachaItem[]): Map<string, string> {
  const pages = new Map<string, string>();
  pages.set("gacha.html", renderGachaPage(template, { kind: "draw" }, items));
  for (const item of items) pages.set(`${resultPath(item.id).slice(1)}.html`, renderGachaPage(template, { kind: "result", item }, items));
  return pages;
}

/** iOS のアプリ用のビルド（--mode app）から、public から写したガチャの OGP の画像（gacha/）を外す。アプリにガチャは入れない */
export function gachaExcludePlugin(): Plugin {
  let outDir = "";
  return {
    name: "kokohima-gacha-exclude",
    apply: "build",
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir);
    },
    closeBundle() {
      rmSync(join(outDir, "gacha"), { recursive: true, force: true });
    },
  };
}

export function gachaPagesPlugin(): Plugin {
  const items = checkedItems();
  return {
    name: "kokohima-gacha-pages",
    enforce: "post",
    configureServer(server) {
      server.middlewares.use((req, _res, next) => {
        const [path = "", query] = (req.url ?? "").split("?");
        const m = /^\/gacha\/r\/([^/]+)$/.exec(path);
        if (m?.[1] && GACHA_ID_PATTERN.test(m[1])) req.url = `/gacha.html${query ? `?${query}` : ""}`;
        next();
      });
    },
    transformIndexHtml: {
      order: "post",
      handler(html, ctx) {
        // ビルドでは generateBundle で、ページごとに埋める
        if (!ctx.server || !ctx.filename.endsWith("gacha.html")) return html;
        // 開発でも、/gacha/r/<id> は結果のページの形にする（本番のビルドと同じ。T-86 決めたこと7）
        const m = /^\/gacha\/r\/([^/?]+)/.exec(ctx.originalUrl ?? "");
        const item = m?.[1] && GACHA_ID_PATTERN.test(m[1]) ? items.find((it) => it.id === Number(m[1])) : undefined;
        return renderGachaPage(html, item ? { kind: "result", item } : { kind: "draw" }, items);
      },
    },
    generateBundle(_options, bundle) {
      const asset = bundle["gacha.html"];
      if (!asset || asset.type !== "asset") throw new Error("ビルドに gacha.html がありません（vite.config.ts の入口を確かめてください）");
      const template = typeof asset.source === "string" ? asset.source : new TextDecoder().decode(asset.source);
      for (const [fileName, html] of gachaPages(template, items)) {
        if (fileName === "gacha.html") asset.source = html;
        else this.emitFile({ type: "asset", fileName, source: html });
      }
    },
  };
}
