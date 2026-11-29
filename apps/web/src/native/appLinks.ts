// Universal Links で受け取った URL を、アプリの中の経路にする（docs/specs/T-72-ios-app.md「振る舞い 5.」）。
// 受け取った URL（招待のトークンを含む）はログ・エラーの収集に出さない

const APP_LINK_ORIGIN = "https://kokohima.app";

/** オリジンが完全に一致し、/api/・/auth/ でないときだけ、pathname + search + hash を返す */
export function pathFromAppUrl(url: string): string | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (u.origin !== APP_LINK_ORIGIN) return null;
  if (u.pathname.startsWith("/api/") || u.pathname.startsWith("/auth/")) return null;
  return `${u.pathname}${u.search}${u.hash}`;
}

/** 起動のときの URL と、起動中に届いた URL を開く（アプリの中だけ。Web では何もしない） */
export async function startAppLinkListener(open: (path: string) => void): Promise<void> {
  if (import.meta.env.MODE !== "app") return;
  const { listenAppUrls } = await import("./capacitor");
  await listenAppUrls((url) => {
    const path = pathFromAppUrl(url);
    if (path) open(path);
  });
}
