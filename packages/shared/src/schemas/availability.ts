import * as z from "zod";
import { publicProfileSchema } from "./social";

// ここ暇（docs/specs/T-03-availability.md「API」）

/** 何行めの時間帯か（1・2・3行め）。値の名前は API の互換のため昼・夕方・夜のまま（docs/specs/T-41-student-presets.md「スキーマ」） */
export const presetNameSchema = z.enum(["day", "evening", "night"]);
export type PresetName = z.infer<typeof presetNameSchema>;

/** 時間帯の名前。決まった一覧から選ぶ（自由な文字は入らない。docs/specs/T-41-student-presets.md「決めたこと2」） */
export const presetLabelSchema = z.enum([
  "day",
  "evening",
  "night",
  "lunch_break",
  "after_3rd_period",
  "after_4th_period",
  "after_5th_period",
  "after_school",
  "after_club",
  "after_part_time_job",
]);
export type PresetLabel = z.infer<typeof presetLabelSchema>;

/** 出力の label：名前が昼・夕方・夜ならその値、ほかは null */
export const legacyLabelOf = (label: PresetLabel | null): PresetName | null =>
  label === "day" || label === "evening" || label === "night" ? label : null;

/** "HH:MM"（15分単位）。終了には "24:00" も使える */
export const hhmmSchema = z.string().regex(/^(?:[01]\d|2[0-3]):(?:00|15|30|45)$|^24:00$/);

export const presetRangeSchema = z.object({ start: hhmmSchema, end: hhmmSchema, label: presetLabelSchema });
export const presetsSchema = z.object({
  day: presetRangeSchema,
  evening: presetRangeSchema,
  night: presetRangeSchema,
});
export type Presets = z.infer<typeof presetsSchema>;

/** PUT /me/presets の入力。外も各行も余計な項目は400。label を省いた行は保存してある名前のまま（T-03 の「丸ごと置き換える」の例外） */
const presetRangeInputSchema = z
  .object({ start: hhmmSchema, end: hhmmSchema, label: presetLabelSchema.optional() })
  .strict();
export const presetsInputSchema = z
  .object({ day: presetRangeInputSchema, evening: presetRangeInputSchema, night: presetRangeInputSchema })
  .strict();
export type PresetsInput = z.infer<typeof presetsInputSchema>;

export const DEFAULT_PRESETS: Presets = {
  day: { start: "11:00", end: "15:00", label: "day" },
  evening: { start: "16:00", end: "19:00", label: "evening" },
  night: { start: "19:00", end: "23:00", label: "night" },
};

const localDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const createAvailabilityRequestSchema = z.union([
  z.object({ date: localDateSchema, preset: presetNameSchema }).strict(),
  z.object({ startsAt: z.iso.datetime(), endsAt: z.iso.datetime() }).strict(),
  // 今ひま（docs/specs/T-40-ima-hima.md）：今を15分で切り上げた時刻から3時間。startsAt は「元に戻す」のときだけ送る
  z.object({ freeNow: z.literal(true), startsAt: z.iso.datetime().optional() }).strict(),
]);
export type CreateAvailabilityRequest = z.infer<typeof createAvailabilityRequestSchema>;

export const slotSchema = z.object({
  startsAt: z.iso.datetime(),
  endsAt: z.iso.datetime(),
  /** 名前が昼・夕方・夜のときだけその値、ほかは null（デプロイの前から開いている画面のため。T-41） */
  label: presetNameSchema.nullable(),
  /** 作ったときのその行の名前。知らない値は null として読む（T-41） */
  presetLabel: presetLabelSchema.nullable().catch(null),
});
export type SlotDto = z.infer<typeof slotSchema>;

/** 自分の一覧の項目。一意なキーは (source, id, date) */
export const myAvailabilitySchema = slotSchema.extend({
  source: z.enum(["manual", "recurrence"]),
  id: z.uuid(),
  date: localDateSchema.nullable(),
  /** 今ひまで作った枠か（本人の一覧だけに出す。友達の枠には返さない。T-40） */
  freeNow: z.boolean().default(false),
});
export type MyAvailability = z.infer<typeof myAvailabilitySchema>;

export const friendAvailabilitySchema = slotSchema.extend({
  friend: publicProfileSchema,
  overlapsMine: z.boolean(),
});
export type FriendAvailability = z.infer<typeof friendAvailabilitySchema>;

export const createRecurrenceRuleRequestSchema = z.union([
  z.object({ weekday: z.number().int().min(0).max(6), preset: presetNameSchema }).strict(),
  z.object({ weekday: z.number().int().min(0).max(6), start: hhmmSchema, end: hhmmSchema }).strict(),
]);
export type CreateRecurrenceRuleRequest = z.infer<typeof createRecurrenceRuleRequestSchema>;

export const recurrenceRuleSchema = z.object({
  id: z.uuid(),
  weekday: z.number().int(),
  start: hhmmSchema,
  end: hhmmSchema,
  label: presetNameSchema.nullable(),
  presetLabel: presetLabelSchema.nullable().catch(null),
  timezone: z.string(),
  exceptions: z.array(localDateSchema),
  createdAt: z.iso.datetime(),
});
export type RecurrenceRuleDto = z.infer<typeof recurrenceRuleSchema>;

export const recurrenceExceptionRequestSchema = z.object({ date: localDateSchema });

/** 範囲に指定できる日時の下限・上限（現地の日付と前後1日が4桁の年に収まるように。T-03「入力」） */
export const RANGE_MIN_ISO = "1970-01-01T00:00:00Z";
export const RANGE_MAX_ISO = "9999-01-01T00:00:00Z";
const rangeBound = z.iso
  .datetime()
  .refine((v) => Date.parse(v) >= Date.parse(RANGE_MIN_ISO) && Date.parse(v) <= Date.parse(RANGE_MAX_ISO), {
    message: "out_of_range",
  });

export const rangeQuerySchema = z
  .object({ from: rangeBound, to: rangeBound, cursor: z.string().max(256).optional() })
  .refine((q) => Date.parse(q.from) < Date.parse(q.to), { message: "from_must_be_before_to" });

/** 「みんな」をグループで絞る（任意。docs/specs/T-68-ring-group.md「API」） */
export const ringFilterQuerySchema = z.object({ ringId: z.uuid().optional() });

export const myAvailabilityListSchema = z.object({ items: z.array(myAvailabilitySchema), nextCursor: z.null() });
export const friendAvailabilityPageSchema = z.object({
  items: z.array(friendAvailabilitySchema),
  nextCursor: z.string().nullable(),
});
export const slotListSchema = z.object({ items: z.array(slotSchema), nextCursor: z.null() });
export const recurrenceRuleListSchema = z.object({ items: z.array(recurrenceRuleSchema), nextCursor: z.null() });
