// アプリ内ブラウザの見分け（docs/specs/T-82-landing-3sec.md 決めたこと4・「振る舞い 4.」。YouTube は docs/specs/T-101-youtube-inapp.md）。
// 画面の帯（T-28 の LINE の帯を広げたもの）と、T-85 の Worker のファネル計測で使う。純粋な関数で、ブラウザにも Worker にも依存しない。
// T-25 の「UA で判定しない」の例外（T-28 決めたこと3）。外れても帯が出ない・余計に出るだけで害が小さい

export type InAppBrowser = "line" | "x" | "instagram" | "tiktok" | "facebook" | "youtube";

/**
 * UA から、どのアプリの中のブラウザかを返す。どれでもなければ null。
 * 順番に意味がある：Instagram の UA に Facebook の目印（FBAN・FBAV）が入ることがあるので、Instagram を Facebook より先に見る
 */
export function inAppBrowserOf(userAgent: string | null | undefined): InAppBrowser | null {
  if (!userAgent) return null;
  // LINE は前に空白のある「 Line/」（大文字小文字を区別。T-28）
  if (/ Line\//.test(userAgent)) return "line";
  // TikTok は iOS・Android とも「BytedanceWebview」。古い版の iOS は「musical_ly」だけのことがある
  if (/BytedanceWebview|musical_ly/.test(userAgent)) return "tiktok";
  if (/Instagram/.test(userAgent)) return "instagram";
  if (/FBAN|FBAV/.test(userAgent)) return "facebook";
  // X は iOS が「Twitter for iPhone」、Android が「TwitterAndroid」
  if (/Twitter/.test(userAgent)) return "x";
  // YouTube は iOS のアプリの目印「com.google.ios.youtube」だけ（T-101 決めたこと2。アプリ内ブラウザの UA に入るかは実機で未確認）。
  // Android の YouTube は Chrome の Custom Tabs で開き、UA がふつうの Chrome と同じなので見分けない
  if (/com\.google\.ios\.youtube/.test(userAgent)) return "youtube";
  return null;
}
