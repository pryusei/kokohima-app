import type { GachaItem } from "./model";

// 送る・シェアの文と URL（docs/specs/T-84-gacha.md「振る舞い 1.」の3・6・7）。URL は encodeURIComponent で組み立てる

/** 本番のオリジン。送る文・シェアの URL は、どこで開いても kokohima.app を指す */
export const GACHA_ORIGIN = "https://kokohima.app";

/** 本体への導線（同じオリジンの紹介のページ。本番では https://kokohima.app/?src=gacha） */
export const HOME_HREF = "/?src=gacha";

export const resultUrl = (id: number) => `${GACHA_ORIGIN}/gacha/r/${id}`;
export const friendUrl = (id: number) => `${resultUrl(id)}?src=friend`;

/** 友達に送る文：誘い文句・番号と見出し・?src=friend の URL。誘い文句がない結果は null */
export function sendText(it: GachaItem): string | null {
  if (it.invite === null) return null;
  return `${it.invite}\n暇つぶしガチャ No.${it.id}：${it.title}\n${friendUrl(it.id)}`;
}

/** LINE の共有の URL（T-28 の lineShareHref と同じ作り） */
export const lineShareHref = (text: string) => `https://line.me/R/share?text=${encodeURIComponent(text)}`;

/** X に貼る文（URL は別に渡す） */
export const xText = (it: GachaItem) => `今日の暇つぶし No.${it.id}：${it.title}${it.rare ? "（レア）" : ""} #暇つぶしガチャ`;

export const xShareHref = (it: GachaItem) =>
  `https://x.com/intent/post?text=${encodeURIComponent(xText(it))}&url=${encodeURIComponent(resultUrl(it.id))}`;

/** 結果が出たあとに読み上げる文 */
export const liveText = (it: GachaItem) => `No.${it.id} ${it.title}${it.rare ? "（レア）" : ""}`;
