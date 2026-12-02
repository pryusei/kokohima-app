// iOS のアプリだけのコード（Capacitor）の目印（docs/specs/T-72-ios-app.md「振る舞い 7.」）。
// アプリ用のビルド（apps/web/dist-app）にだけ入り、Web の本番のビルド（apps/web/dist）にあれば check-web-dist.mjs が止める
export const APP_SHELL_PATTERNS = [/@capacitor/, /Capacitor/];

/** ファイルの中身に、アプリだけのコードの目印があれば、その目印を返す */
export const appShellMarkers = (text) => APP_SHELL_PATTERNS.filter((re) => re.test(text));
