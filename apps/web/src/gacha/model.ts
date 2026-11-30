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

const pickKnown = <T extends string>(value: string | null, known: readonly T[]): T | null =>
  value !== null && (known as readonly string[]).includes(value) ? (value as T) : null;

/** クエリから絞り込みを読む。決めた値の一覧にない値は「指定なし」（値そのものは使わない・描画しない） */
export function readFilters(search: string, data: Pick<GachaData, "budgets" | "people" | "places">): Filters {
  const q = new URLSearchParams(search);
  return {
    budget: pickKnown(q.get("budget"), data.budgets),
    people: pickKnown(q.get("people"), data.people),
    place: pickKnown(q.get("place"), data.places),
  };
}

/** 絞り込みのクエリ（`?budget=u1000&people=together&place=indoor`）。指定がなければ空 */
export function filterQuery(f: Filters): string {
  const q = new URLSearchParams();
  for (const k of FILTER_KEYS) {
    const v = f[k];
    if (v !== null) q.set(k, v);
  }
  const s = q.toString();
  return s ? `?${s}` : "";
}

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

/**
 * 1件を選ぶ。条件に合い、外した結果（retired）でなく、今の結果でないものから同じ確率で。
 * 当てはまるものがなければ null。当てはまるのが今の結果だけなら、今の結果のまま
 */
export function pickItem(
  items: readonly GachaItem[],
  f: Filters,
  currentId: number | null,
  budgets: readonly GachaBudget[],
  random: (n: number) => number = cryptoRandomInt,
): GachaItem | null {
  const fits = items.filter((it) => !it.retired && matches(it, f, budgets));
  const pool = fits.filter((it) => it.id !== currentId);
  if (pool.length === 0) return fits[0] ?? null;
  return pool[random(pool.length)] ?? null;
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

export const resultPath = (id: number, f: Filters) => `/gacha/r/${id}${filterQuery(f)}`;
