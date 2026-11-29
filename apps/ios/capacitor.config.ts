import type { CapacitorConfig } from "@capacitor/cli";

// iOS のアプリ（docs/specs/T-72-ios-app.md「振る舞い 1.」）。画面は apps/web のアプリ用のビルド（dist-app）を同梱する
const config: CapacitorConfig = {
  appId: "app.kokohima",
  appName: "ここ暇",
  webDir: "../web/dist-app",
  // URL に入る招待のトークンなどを端末のログに出さない
  loggingBehavior: "none",
  // server.url は使わない（kokohima.app を読み込むだけの形にしない。決めたこと2）。
  // allowNavigation は空のまま：WebView の中では同梱した画面以外を開かない
  server: {},
  ios: {
    // ノッチ・ホームバーの安全領域を WebView の外に出す（見え方は実機で確かめる）
    contentInset: "automatic",
    backgroundColor: "#f8f7f6",
  },
  plugins: {
    // fetch をネイティブに置き換えない（T-73 で CORS を前提にする）
    CapacitorHttp: { enabled: false },
  },
};

export default config;
