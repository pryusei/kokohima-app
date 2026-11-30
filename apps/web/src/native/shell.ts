// iOS のアプリ（Capacitor）の中で動いているか（docs/specs/T-72-ios-app.md 決めたこと8）。
// アプリ用のビルド（`vite build --mode app`）だけで true。Web の本番のビルドでは false で、Capacitor のコードは入らない。
// Capacitor を読み込む所では、この関数ではなく `import.meta.env.MODE === "app"` をその場に書く（ビルドで分岐ごと落とすため）

export const isAppShell = (): boolean => import.meta.env.MODE === "app";

/** iOS のアプリの通知（APNs）が入るまで（T-74）の案内（docs/specs/T-72-ios-app.md「3.」） */
export const APP_PUSH_PENDING = "アプリの通知は、次の更新で使えるようになります。メールでは届きます";

/** iOS のアプリの公開のオリジン（.env.app の VITE_API_ORIGIN） */
const APP_PUBLIC_ORIGIN = "https://kokohima.app";

/**
 * 外に渡す URL（Google カレンダーの追加・LINE の共有）を作るときのオリジン。
 * Web は今のページのオリジン。アプリの WebView は capacitor://localhost なので、公開のオリジンを使う（「3.」）
 */
export function publicOrigin(): string {
  if (!isAppShell()) return window.location.origin;
  return import.meta.env.VITE_API_ORIGIN || APP_PUBLIC_ORIGIN;
}
