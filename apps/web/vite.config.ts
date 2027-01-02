import tailwindcss from "@tailwindcss/vite";
import basicSsl from "@vitejs/plugin-basic-ssl";
import react from "@vitejs/plugin-react";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { loadEnv, type Plugin } from "vite";
import { defineConfig } from "vitest/config";
import { PAGE_CSP } from "../api/src/http/securityHeaders";
import { demoLoginPlugin } from "./demo/vitePlugin";
import { gachaExcludePlugin, gachaPagesPlugin } from "./gacha/vitePlugin";
import { seoFilesPlugin } from "./seo/vitePlugin";
import { appCsp } from "./src/native/appCsp";

// HTTPS で出すとき（iphone の E2E）は、Origin を https://localhost:5174 にした別の API（:8789）へ中継する（docs/specs/T-21-webkit-e2e.md）
const https = process.env.E2E_HTTPS === "1";
const api = https ? "http://localhost:8789" : "http://localhost:8787";

/**
 * 画面のエラーに付けるアプリのバージョン（docs/specs/T-18-client-errors.md「3.」）。
 * git の短い SHA。取れなければ UTC のビルドの日時 YYYYMMDDHHmm
 */
function appVersion(): string {
  try {
    const sha = execFileSync("git", ["rev-parse", "--short", "HEAD"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    if (/^[0-9a-f]{7,12}$/.test(sha)) return sha;
  } catch {
    // git がない・リポジトリでない
  }
  return new Date().toISOString().replace(/\D/g, "").slice(0, 12);
}

/** オフラインの1枚の CSS の出力の名前（apps/web/public/sw.js の OFFLINE_URLS と同じ） */
export const OFFLINE_CSS_NAME = "offline.css";

/** iOS のアプリ用のビルドだけ、index.html に CSP の meta を入れる（docs/specs/T-72-ios-app.md「2.」） */
function appCspMeta(apiOrigin: string): Plugin {
  return {
    name: "kokohima-app-csp",
    transformIndexHtml: () => [
      { tag: "meta", attrs: { "http-equiv": "Content-Security-Policy", content: appCsp(PAGE_CSP, apiOrigin) }, injectTo: "head-prepend" },
    ],
  };
}

export default defineConfig(({ mode, command, isSsrBuild }) => {
  // iOS のアプリ用のビルド（`vite build --mode app`。docs/specs/T-72-ios-app.md「2.」）
  const app = mode === "app";
  const apiOrigin = app ? loadEnv(mode, fileURLToPath(new URL(".", import.meta.url)), "VITE_").VITE_API_ORIGIN : undefined;
  if (app && !apiOrigin) throw new Error("VITE_API_ORIGIN is required for --mode app (apps/web/.env.app)");
  return {
  // E2E_HTTPS=1 のときだけ、自己署名の証明書の HTTPS で出す。WebKit は http://localhost では
  // __Host- の Secure の Cookie を保存しないので、iphone（WebKit）の E2E はこちらで回す（docs/specs/T-21-webkit-e2e.md）
  // 暇つぶしガチャの結果のページ（docs/specs/T-84-gacha.md「振る舞い 3.」）。iOS のアプリには入れない
  // プライバシー ポリシーと利用規約のプリレンダリング（docs/specs/T-122-legal-static-pages.md 決めたこと3）は
  // SSR ビルドで legal/prerender.tsx だけを作る。画面用のプラグイン（ガチャのページ生成など）は入れない
  plugins: isSsrBuild ? [react()] : [
    react(),
    tailwindcss(),
    ...(https ? [basicSsl()] : []),
    ...(apiOrigin ? [appCspMeta(apiOrigin)] : []),
    ...(app ? [gachaExcludePlugin()] : [gachaPagesPlugin()]),
    // robots.txt・sitemap.xml（docs/specs/T-87-seo-basics.md）。iOS のアプリには入れない
    ...(app ? [] : [seoFilesPlugin()]),
    // 撮影用のログインの入口（docs/specs/T-88-demo-env.md 決めたこと4）。pnpm demo:web（開発サーバーで DEMO=1）のときだけ
    ...(command === "serve" && process.env.DEMO === "1" ? [demoLoginPlugin(api)] : []),
  ],
  // `zod` の読み込みを、CSP のための設定（jitless）を済ませるファイルに向ける（docs/specs/T-12-release.md「セキュリティのヘッダー」）。
  // zodConfig.ts 自身は `zod/v4` を読むので、ここには当たらない
  resolve: {
    alias: [{ find: /^zod$/, replacement: fileURLToPath(new URL("./src/zodConfig.ts", import.meta.url)) }],
  },
  // 問い合わせの公開の日（docs/specs/T-24-contact.md「振る舞い 11.」）。E2E の画面だけは開いた扱い。本番のビルドと Vitest では false
  // ブロックと通報を始める日（docs/specs/T-33-block-report.md「振る舞い 8.」）も同じ
  define: {
    __CONTACT_FORCE_OPEN__: JSON.stringify(process.env.E2E === "1"),
    __SAFETY_FORCE_OPEN__: JSON.stringify(process.env.E2E === "1"),
    // 画面のエラーに付けるアプリのバージョン（T-18）。Vitest も同じ値になる
    __APP_VERSION__: JSON.stringify(appVersion()),
  },
  // 入口は SPA（index.html）と、JavaScript なしの紹介のページ（landing.html。docs/specs/T-44-landing.md「5.」）と、
  // 暇つぶしガチャ（gacha.html。docs/specs/T-84-gacha.md 決めたこと1）。iOS のアプリには紹介のページとガチャを入れない
  build: {
    // プリレンダリングの入口（SSR ビルド）には public の中身を写さない（docs/specs/T-122-legal-static-pages.md 決めたこと3）
    copyPublicDir: !isSsrBuild,
    rollupOptions: {
      input: {
        index: fileURLToPath(new URL("./index.html", import.meta.url)),
        ...(app
          ? {}
          : {
              landing: fileURLToPath(new URL("./landing.html", import.meta.url)),
              gacha: fileURLToPath(new URL("./gacha.html", import.meta.url)),
              // 404 のページ（docs/specs/T-87-seo-basics.md 決めたこと4）。iOS のアプリには入れない
              notfound: fileURLToPath(new URL("./notfound.html", import.meta.url)),
              // オフラインで開いたときの1枚（docs/specs/T-113-settings-gaps.md「2.」）。iOS のアプリは Service Worker を使わないので入れない
              offline: fileURLToPath(new URL("./offline.html", import.meta.url)),
            }),
      },
      output: {
        // オフラインの1枚の CSS だけ、名前を固定して /offline.css に出す（Service Worker が名前でキャッシュするため。T-113「2.」）。
        // ほかは vite の既定（assets/[name]-[hash][extname]）のまま
        assetFileNames: (asset) => (asset.names.includes(OFFLINE_CSS_NAME) ? OFFLINE_CSS_NAME : "assets/[name]-[hash][extname]"),
      },
    },
  },
  server: {
    port: 5173,
    strictPort: true,
    // API（wrangler dev）へ同一オリジンとして中継する。E2E=1 のときだけテスト用ログインの経路も中継する
    proxy: {
      "/api": api,
      ...(process.env.E2E === "1" ? { "/__e2e__": api } : {}),
    },
  },
  test: {
    name: "web",
    environment: "jsdom",
    setupFiles: ["./src/test/setup.ts"],
  },
  };
});
