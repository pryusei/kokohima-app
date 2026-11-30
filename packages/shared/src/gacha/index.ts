import type { GachaItem } from "../schemas/gacha";
import items from "./items.json";

// 暇つぶしガチャの中身と、結果の番号の確かめ（docs/specs/T-84-gacha.md「データ」「振る舞い 5.」）。
// 画面のビルド（apps/web/gacha/vitePlugin.ts）と Worker（apps/api/src/http/gacha.ts）の両方から読む。
// 中身の検証（gachaItemsSchema）はビルドとテストで行う

export * from "../schemas/gacha";

/** items.json（表 items.source.md から scripts/gacha-import.mjs で作る） */
export const GACHA_ITEMS: readonly GachaItem[] = items as GachaItem[];

/** 結果の番号の形（URL の `/gacha/r/<id>`）。0 で始まらない5桁までの数字だけ */
export const GACHA_ID_PATTERN = /^[1-9][0-9]{0,4}$/;

const IDS: ReadonlySet<number> = new Set(GACHA_ITEMS.map((it) => it.id));

/** URL の番号の部分（デコードしない文字列）が、形に合い、データにある番号か。外した結果（retired）もページがあるので true */
export function isGachaId(segment: string, ids: ReadonlySet<number> = IDS): boolean {
  return GACHA_ID_PATTERN.test(segment) && ids.has(Number(segment));
}
