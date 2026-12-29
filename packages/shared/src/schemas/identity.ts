import * as z from "zod";

// 認証（identity）のリクエストとレスポンス。docs/specs/T-01-auth.md の「API」に対応する

/** ログインの開始に載せる来た元の形（小文字の英字・数字・`_`、32文字まで。`x_reply` のため `_` を許す。docs/specs/T-127-signup-src-referrer.md 決めたこと1）。画面とサーバーで共有する */
export const SIGNUP_SRC_PARAM_PATTERN = /^[a-z0-9_]{1,32}$/;

export const authStartQuerySchema = z.object({
  // 形の検証はサーバーの sanitizeReturnTo で行い、満たさなければ "/" に置き換える
  // 項目ごとに独立して扱う：片方が不正でも、もう片方は生かす（不正な値はその項目だけ無いものとする）
  returnTo: z.string().max(2048).optional().catch(undefined),
  // 失敗後の再試行（T-124 決めたこと5）。"1" のときだけ LINE の自動ログインを無効にする。知らない値は無視する
  retry: z.string().max(8).optional().catch(undefined),
  // ログインの画面の `?src=`（来た元。docs/specs/T-125-signup-src-fix.md 決めたこと5）。決めた種類かはサーバーが確かめる。
  // 形が合わなければこの項目だけ捨てる
  src: z.string().regex(SIGNUP_SRC_PARAM_PATTERN).optional().catch(undefined),
});
export type AuthStartQuery = z.infer<typeof authStartQuerySchema>;

export const authCompleteRequestSchema = z.object({
  code: z.string().min(1).max(128),
});
export type AuthCompleteRequest = z.infer<typeof authCompleteRequestSchema>;

export const accessTokenResponseSchema = z.object({
  accessToken: z.string(),
  expiresAt: z.iso.datetime(),
});

export const authCompleteResponseSchema = accessTokenResponseSchema.extend({
  returnTo: z.string(),
});
export type AuthCompleteResponse = z.infer<typeof authCompleteResponseSchema>;

export const refreshResponseSchema = accessTokenResponseSchema;
export type RefreshResponse = z.infer<typeof refreshResponseSchema>;

export const meResponseSchema = z.object({
  id: z.uuid(),
  displayName: z.string().nullable(),
  avatarUrl: z.string().nullable(),
  /**
   * 誘いなどの知らせがメールで届くか（メールアドレスを持っているか。docs/specs/T-103-notify-reach-notice.md「1.」）。
   * アドレスそのものは返さない。サーバーはいつも入れる。項目のない応答（古い版の API）は true（届く）として読み、案内を出さない側に倒す
   */
  receivesEmail: z.boolean().default(true),
});
export type MeResponse = z.infer<typeof meResponseSchema>;

// 表示名（docs/specs/T-02-friends.md「表示名」）。受け口で発行者を確かめる手がかりなので、見た目を偽装できる文字は拒否する
// NFC で正規化して前後の空白を除き、コードポイントで1〜20文字。
// 制御文字（C0・C1）、書式文字（書字方向の上書き、幅のない文字など）、私用領域、孤立サロゲート、行・段落の区切りは不可
const INVISIBLE_OR_CONTROL = /[\p{Cc}\p{Cf}\p{Co}\p{Cs}\p{Zl}\p{Zp}]/u;
export const displayNameSchema = z
  .string()
  .max(200)
  .transform((v) => v.normalize("NFC").trim())
  .refine((v) => {
    const length = Array.from(v).length;
    return length >= 1 && length <= 20;
  }, { message: "length" })
  .refine((v) => !INVISIBLE_OR_CONTROL.test(v), { message: "invalid_characters" });

export const updateMeRequestSchema = z.object({ displayName: displayNameSchema });
export type UpdateMeRequest = z.infer<typeof updateMeRequestSchema>;

/** 退会（docs/specs/T-16-withdrawal.md）。誤操作で退会しないための目印 */
export const withdrawRequestSchema = z.object({ confirm: z.literal("withdraw") }).strict();
export type WithdrawRequest = z.infer<typeof withdrawRequestSchema>;
