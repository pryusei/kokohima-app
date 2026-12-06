import { inAppBrowserOf, type InAppBrowser } from "@kokohima/shared";
import { LineBrowserNotice } from "./LineBrowserNotice";

// アプリ内ブラウザ向けの案内の帯（docs/specs/T-82-landing-3sec.md「振る舞い 4.」、YouTube は docs/specs/T-101-youtube-inapp.md）。
// LINE のときは T-28 の帯のまま（開き直しのリンクあり）。X・Instagram・TikTok・Facebook・YouTube には開き直しのリンクがないので、メニューの案内だけ。
// ふつうのブラウザでは何も出さない。静かな案内なので、赤やエラー色・警告の印を使わない。
// 帯の文は仮（T-82 確認事項1・T-101 確認事項1。ログインが通るかは実機で確かめてから直す）

const APP_NAMES: Record<Exclude<InAppBrowser, "line" | "youtube">, string> = {
  x: "X",
  instagram: "Instagram",
  tiktok: "TikTok",
  facebook: "Facebook",
};

const sectionClass = "flex flex-col gap-3 rounded-m bg-surface-sunken px-4 py-3";

/** reopenHref は LINE の中で開き直す先（`openExternalBrowser=1` つき）。LINE 以外では使わない */
export function InAppBrowserNotice({ reopenHref }: { reopenHref: string }) {
  const app = inAppBrowserOf(navigator.userAgent);
  if (app === null) return null;
  if (app === "line") return <LineBrowserNotice reopenHref={reopenHref} />;
  if (app === "youtube") {
    // YouTube（iOS）のアプリ内ブラウザは、メニューが右上の︙（T-101 決めたこと3）
    return (
      <section aria-label="ブラウザで開き直す" className={sectionClass}>
        <p>YouTubeの中で開いています。Googleでログインできないときは、右上の︙から［ブラウザで開く］を選んでください。</p>
      </section>
    );
  }
  return (
    <section aria-label="ブラウザで開き直す" className={sectionClass}>
      <p>{APP_NAMES[app]}の中で開いています。Googleでログインするときは、ブラウザで開き直してください。</p>
      <p className="text-s text-ink-muted">右上（または右下）のメニューから［ブラウザで開く］を選んでください。</p>
    </section>
  );
}
