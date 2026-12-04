import type { GachaItem } from "./model";

// 送る・シェアの文と URL（docs/specs/T-84-gacha.md「振る舞い 1.」の3・6・7）。URL は encodeURIComponent で組み立てる

/** 本番のオリジン。送る文・シェアの URL は、どこで開いても kokohima.app を指す */
export const GACHA_ORIGIN = "https://kokohima.app";

/** 本体への導線（同じオリジンの紹介のページ。本番では https://kokohima.app/?src=gacha） */
export const HOME_HREF = "/?src=gacha";

export const resultUrl = (id: number) => `${GACHA_ORIGIN}/gacha/r/${id}`;
export const friendUrl = (id: number) => `${resultUrl(id)}?src=friend`;

/** 友達に送る文の前置き（docs/specs/T-90-gacha-v3.md「8.」） */
export const SEND_PREFIX = "ガチャでこれ出たからやろう！";

/**
 * 友達に送る文：前置き・誘い文句・番号と見出し・その結果の URL（?src=friend）。誘い文句がない結果は null。
 * 受け取った人は URL からその結果を開き、「自分もガチャを回す」で回せる（T-86 決めたこと7）
 */
export function sendText(it: GachaItem): string | null {
  if (it.invite === null) return null;
  return `${SEND_PREFIX}\n${it.invite}\n暇つぶしガチャ No.${it.id}：${it.title}\n${friendUrl(it.id)}`;
}

/** LINE の共有の URL（T-28 の lineShareHref と同じ作り） */
export const lineShareHref = (text: string) => `https://line.me/R/share?text=${encodeURIComponent(text)}`;

/** シェアの文に足すもの（docs/specs/T-90-gacha-v3.md「5.」）：図鑑の進み具合と、今日の当たりを引いたか */
export type ShareExtras = { progress?: { owned: number; total: number }; daily?: boolean };

/** 「今日の当たりを引いた！」「図鑑 12/200」の部分（なければ空） */
export function extrasText({ progress, daily }: ShareExtras = {}): string {
  const parts = [daily ? "今日の当たりを引いた！" : "", progress ? `図鑑 ${progress.owned}/${progress.total}` : ""].filter(Boolean);
  return parts.length > 0 ? ` ${parts.join(" ")}` : "";
}

/** X に貼る文（URL は別に渡す） */
export const xText = (it: GachaItem, extras?: ShareExtras) =>
  `今日の暇つぶし No.${it.id}：${it.title}${it.rare ? "（レア）" : ""}${extrasText(extras)} #暇つぶしガチャ`;

export const xShareHref = (it: GachaItem, extras?: ShareExtras) =>
  `https://x.com/intent/post?text=${encodeURIComponent(xText(it, extras))}&url=${encodeURIComponent(resultUrl(it.id))}`;

/** 結果が出たあとに読み上げる文 */
export const liveText = (it: GachaItem) => `No.${it.id} ${it.title}${it.rare ? "（レア）" : ""}`;
