import type { GachaBudget, GachaItem, GachaLabels, GachaPeople, GachaPlace } from "@kokohima/shared/gacha";

// 暇つぶしガチャの画面の純粋な部分：絞り込みのクエリ・抽選・結果の URL（docs/specs/T-84-gacha.md「振る舞い 1.」「2.」、セキュリティの要件3）。
// 画面の JavaScript には Zod を入れない（型だけを読む）。データはビルドが HTML に埋め込んだもの

export type { GachaItem };

/** ビルドが `<script type="application/json" id="gacha-data">` に入れるデータ（apps/web/gacha/render.ts の pageData と同じ形） */
export type GachaData = {
  items: GachaItem[];
  budgets: readonly GachaBudget[];
  people: readonly GachaPeople[];
  places: readonly GachaPlace[];
  labels: GachaLabels;
};

export type Filters = { budget: GachaBudget | null; people: GachaPeople | null; place: GachaPlace | null };
export const NO_FILTERS: Filters = { budget: null, people: null, place: null };
export const FILTER_KEYS = ["budget", "people", "place"] as const;
export type FilterKey = (typeof FILTER_KEYS)[number];

/** 条件に合うか。予算は上限で絞る（u500 は free も含む） */
export function matches(it: GachaItem, f: Filters, budgets: readonly GachaBudget[]): boolean {
  if (f.budget !== null && budgets.indexOf(it.budget) > budgets.indexOf(f.budget)) return false;
  if (f.people !== null && it.people !== f.people) return false;
  if (f.place !== null && it.place !== f.place) return false;
  return true;
}

/** 0 以上 n 未満の整数を同じ確率で（crypto.getRandomValues。偏りが出ないよう、端数の範囲は引き直す） */
export function cryptoRandomInt(n: number, crypto: Pick<Crypto, "getRandomValues"> = globalThis.crypto): number {
  if (!Number.isInteger(n) || n <= 0) throw new RangeError("n");
  const limit = Math.floor(0x1_0000_0000 / n) * n;
  const buf = new Uint32Array(1);
  for (;;) {
    crypto.getRandomValues(buf);
    const v = buf[0] ?? 0;
    if (v < limit) return v % n;
  }
}

/** 条件に合い、外した結果（retired）でないもの。件数の表示（T-86 決めたこと2）と抽選に使う */
export const candidates = (items: readonly GachaItem[], f: Filters, budgets: readonly GachaBudget[]): GachaItem[] =>
  items.filter((it) => !it.retired && matches(it, f, budgets));

/** 同じタブで出さない直近の件数（T-86 決めたこと4） */
export const RECENT_LIMIT = 5;

/**
 * 1件を選ぶ（T-86 決めたこと4）。条件に合うもの（candidates）から同じ確率で。
 * 候補が RECENT_LIMIT より多ければ直近に出た番号（recent）を除く。少なければ除かない。今の結果（currentId）は、ほかに候補があれば除く。
 * 当てはまるものがなければ null
 */
export function pickItem(
  items: readonly GachaItem[],
  f: Filters,
  recent: readonly number[],
  currentId: number | null,
  budgets: readonly GachaBudget[],
  random: (n: number) => number = cryptoRandomInt,
): GachaItem | null {
  const fits = candidates(items, f, budgets);
  const avoid = new Set(fits.length > RECENT_LIMIT ? recent : []);
  if (currentId !== null) avoid.add(currentId);
  const fresh = fits.filter((it) => !avoid.has(it.id));
  const notCurrent = fits.filter((it) => it.id !== currentId);
  const pool = fresh.length > 0 ? fresh : notCurrent.length > 0 ? notCurrent : fits;
  if (pool.length === 0) return null;
  return pool[random(pool.length)] ?? null;
}

/** 直近の記録に番号を足す（新しい順。同じ番号は前に寄せる。RECENT_LIMIT 件まで） */
export const pushRecent = (recent: readonly number[], id: number): number[] => [id, ...recent.filter((x) => x !== id)].slice(0, RECENT_LIMIT);

/** 直近の記録（タブのストレージの値）を読む。整数でデータにある番号だけ（壊れていれば空）。値は DOM に入れない */
export function parseRecent(raw: string | null, items: readonly GachaItem[]): number[] {
  if (raw === null) return [];
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(value)) return [];
  const known = new Set(items.map((it) => it.id));
  const ids: number[] = [];
  for (const v of value) if (typeof v === "number" && Number.isInteger(v) && known.has(v) && !ids.includes(v)) ids.push(v);
  return ids.slice(0, RECENT_LIMIT);
}

const RESULT_PATH = /^\/gacha\/r\/([^/]*)$/;
const ID = /^[1-9][0-9]{0,4}$/;

/** `/gacha/r/<id>` の番号。形に合い、データにあるものだけ（セキュリティの要件3）。ほかは null */
export function resultFromPath(pathname: string, items: readonly GachaItem[]): GachaItem | null {
  const seg = RESULT_PATH.exec(pathname)?.[1];
  if (seg === undefined || !ID.test(seg)) return null;
  const id = Number(seg);
  return items.find((it) => it.id === id) ?? null;
}

export const resultPath = (id: number) => `/gacha/r/${id}`;
