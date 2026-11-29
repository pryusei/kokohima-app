// アプリの中の外のリンク（docs/specs/T-72-ios-app.md「振る舞い 4.」）。WebView の中では開かない。
// LINE の共有は Safari 経由で LINE のアプリへ、そのほかの https はアプリの中の Safari の画面（SFSafariViewController）で開く

export type ExternalTarget = "launcher" | "browser";

/** どう開くか。https 以外（http・javascript・data・相対など）は開かない（null） */
export function externalTarget(url: string): ExternalTarget | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (u.protocol !== "https:") return null;
  return u.origin === "https://line.me" ? "launcher" : "browser";
}

/** アプリの中だけで使う。Web では何もしない（ブラウザに任せる） */
export async function openExternal(url: string): Promise<void> {
  if (import.meta.env.MODE !== "app") return;
  const target = externalTarget(url);
  if (!target) return;
  const { openWith } = await import("./capacitor");
  await openWith(target, url);
}

/**
 * `target="_blank"` のリンクを押したときに、WebView の中で開かず openExternal に渡す（アプリの中だけ登録する）。
 * 修飾キーの判定はしない（iPhone にない）
 */
export function interceptExternalLinkClick(event: MouseEvent, open: (url: string) => unknown = openExternal): void {
  if (event.defaultPrevented || !(event.target instanceof Element)) return;
  const anchor = event.target.closest("a[target='_blank']");
  if (!(anchor instanceof HTMLAnchorElement) || !anchor.href) return;
  event.preventDefault();
  void open(anchor.href);
}
