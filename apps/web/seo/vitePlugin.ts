import type { Plugin } from "vite";
import { GACHA_ITEMS } from "../../../packages/shared/src/gacha/index";
import { robotsTxt, sitemapXml } from "./files";

// robots.txt と sitemap.xml をビルドで出す Vite のプラグイン（docs/specs/T-87-seo-basics.md 決めたこと1・2）。
// ガチャの番号は items.json から作る（中身を差し替えても手で直さない）。iOS のアプリ用のビルドには入れない（vite.config.ts）
export function seoFilesPlugin(): Plugin {
  return {
    name: "kokohima-seo-files",
    apply: "build",
    generateBundle() {
      this.emitFile({ type: "asset", fileName: "robots.txt", source: robotsTxt() });
      this.emitFile({ type: "asset", fileName: "sitemap.xml", source: sitemapXml(GACHA_ITEMS) });
    },
  };
}
