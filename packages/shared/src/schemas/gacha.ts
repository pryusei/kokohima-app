import * as z from "zod";

// 暇つぶしガチャの中身（docs/specs/T-84-gacha.md「データ」）。items.json の形と、表示の名前の1か所。
// 画面のガチャの JavaScript には Zod を入れない（軽くするため）。検証はビルド（apps/web/gacha/vitePlugin.ts）とテストで行い、
// 表示の名前はビルドが HTML に埋め込むデータに入れて渡す

/** 予算の区分。並びは金額の上限の小さい順（絞り込みは上限で絞る：「500円以内」は無料も含む） */
export const GACHA_BUDGETS = ["free", "u500", "u1000", "u3000"] as const;
export type GachaBudget = (typeof GACHA_BUDGETS)[number];

export const GACHA_PEOPLE = ["solo", "together"] as const;
export type GachaPeople = (typeof GACHA_PEOPLE)[number];

export const GACHA_PLACES = ["indoor", "outdoor"] as const;
export type GachaPlace = (typeof GACHA_PLACES)[number];

/** 予算の表記（表と同じ。金額の上限を書く）。区分が変わってもここだけを直す */
export const GACHA_BUDGET_LABELS: Readonly<Record<GachaBudget, string>> = {
  free: "無料",
  u500: "500円以内",
  u1000: "1,000円以内",
  u3000: "3,000円以内",
};

export const GACHA_PEOPLE_LABELS: Readonly<Record<GachaPeople, string>> = {
  solo: "1人",
  together: "誰かと",
};

export const GACHA_PLACE_LABELS: Readonly<Record<GachaPlace, string>> = {
  indoor: "屋内",
  outdoor: "屋外",
};

/** 文字数の上限（コードポイントで数える） */
export const GACHA_TITLE_MAX = 40;
export const GACHA_DESCRIPTION_MAX = 80;
export const GACHA_DURATION_MAX = 10;
export const GACHA_INVITE_MAX = 80;
/** 結果の番号の上限（URL の `^[1-9][0-9]{0,4}$` と同じ） */
export const GACHA_ID_MAX = 99999;

const text = (max: number) =>
  z
    .string()
    .min(1)
    .refine((v) => v === v.trim(), { message: "trim" })
    .refine((v) => Array.from(v).length <= max, { message: "too_long" })
    // 改行・制御文字を入れない（1行の文として、HTML と OGP の画像に入れる）
    .refine((v) => !/[\p{Cc}\p{Cs}]/u.test(v), { message: "control" });

export const gachaItemSchema = z
  .object({
    id: z.number().int().min(1).max(GACHA_ID_MAX),
    title: text(GACHA_TITLE_MAX),
    description: text(GACHA_DESCRIPTION_MAX),
    duration: text(GACHA_DURATION_MAX),
    budget: z.enum(GACHA_BUDGETS),
    people: z.enum(GACHA_PEOPLE),
    place: z.enum(GACHA_PLACES),
    invite: text(GACHA_INVITE_MAX).nullable(),
    rare: z.boolean(),
    /** 外した結果。抽選には出さないが、`/gacha/r/<id>` は「この結果は終わりました」を出す（配列から消さない） */
    retired: z.literal(true).optional(),
  })
  .strict()
  // 誘い文句は「誰かと」には必ずあり、「1人」にはない
  .refine((it) => (it.people === "together" ? it.invite !== null : it.invite === null), { message: "invite", path: ["invite"] });

export type GachaItem = z.infer<typeof gachaItemSchema>;

export const gachaItemsSchema = z
  .array(gachaItemSchema)
  .min(1)
  .superRefine((items, ctx) => {
    const seen = new Set<number>();
    for (const [i, it] of items.entries()) {
      if (seen.has(it.id)) ctx.addIssue({ code: "custom", message: `duplicate_id:${it.id}`, path: [i, "id"] });
      seen.add(it.id);
    }
    if (!items.some((it) => !it.retired)) ctx.addIssue({ code: "custom", message: "no_active_item" });
  });

/** 画面に埋め込む表示の名前（ビルドが HTML の JSON に入れる。画面は Zod を読まない） */
export const GACHA_LABELS = {
  budget: GACHA_BUDGET_LABELS,
  people: GACHA_PEOPLE_LABELS,
  place: GACHA_PLACE_LABELS,
} as const;
export type GachaLabels = typeof GACHA_LABELS;
