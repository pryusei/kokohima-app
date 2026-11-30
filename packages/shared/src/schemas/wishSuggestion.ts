import * as z from "zod";
import { areaSchema, freeText, linkUrlSchema, messageSchema } from "./invitation";

// 行きたいのAI提案（「お店をつなぐ」。docs/specs/T-76-wish-connect-place.md「API」。T-29 の作り直し）

/** 候補の数の上限 */
export const SUGGEST_MAX_CANDIDATES = 3;
/** 店・場所の名前の文字数の上限 */
export const SUGGEST_PLACE_NAME_MAX = 40;
/** ジャンル（「カフェ」など）の文字数の上限（1行） */
export const SUGGEST_KIND_MAX = 12;

const required = <T extends z.ZodType<string | null>>(schema: T) =>
  schema.refine((v) => v !== null, { message: "required" });

/** 本人が書いたひとこと（置くときと同じ検査）と、入れていればエリア */
export const createWishSuggestionRequestSchema = z
  .object({
    message: required(messageSchema),
    area: areaSchema.optional().transform((v) => v ?? null),
  })
  .strict();
export type CreateWishSuggestionRequest = z.input<typeof createWishSuggestionRequestSchema>;

/** 1つの候補。API の検査（domain）を通ったものだけが画面に届く */
export const wishSuggestionCandidateSchema = z.object({
  placeName: required(freeText(SUGGEST_PLACE_NAME_MAX, 0)),
  url: linkUrlSchema.refine((v) => v !== null, { message: "required" }),
  /** ジャンル（12文字まで、1行）。なければ null */
  kind: freeText(SUGGEST_KIND_MAX, 0),
  /** 店の地域名か最寄り駅（30文字まで）。なければ null（置くシートのエリアが空のときだけ入れる） */
  area: areaSchema,
});
export type WishSuggestionCandidate = { placeName: string; url: string; kind: string | null; area: string | null };

/** ストリームのイベント（`event:` の名前と `data:` の JSON） */
export const wishSuggestionProgressSchema = z.object({ stage: z.enum(["searching", "choosing"]) });
export const wishSuggestionResultSchema = z.object({
  candidates: z.array(wishSuggestionCandidateSchema).max(SUGGEST_MAX_CANDIDATES),
});
export type WishSuggestionProgress = z.infer<typeof wishSuggestionProgressSchema>;
export type WishSuggestionResult = { candidates: WishSuggestionCandidate[] };

/** 今日あと何回探せるか（探せる回数と試せる回数の残りの小さい方）。limit が0なら機能を出さない */
export const wishSuggestionQuotaSchema = z.object({
  remaining: z.number().int().min(0),
  limit: z.number().int().min(0),
});
export type WishSuggestionQuota = z.infer<typeof wishSuggestionQuotaSchema>;
