import * as z from "zod";
import { pageSchema } from "./pagination";
import { historyProfileSchema } from "./social";

// 個別の誘いと成立した予定（docs/specs/T-04-direct-invite.md「API」）
// 現在時刻によらない規則（15分単位・長さ・文字数・URLの形）だけをここで検証する。未来・60日以内・期限は API の domain

const MINUTE_MS = 60 * 1000;
export const INVITE_QUARTER_MS = 15 * MINUTE_MS;
export const INVITE_MIN_LENGTH_MS = 30 * MINUTE_MS;
export const INVITE_MAX_LENGTH_MS = 24 * 60 * MINUTE_MS;
export const AREA_MAX = 30;
export const MESSAGE_MAX = 100;
export const MESSAGE_MAX_NEWLINES = 5;
export const URL_MAX = 2048;

// T-02 の表示名と同じく、見た目を偽装できる文字は拒否する（ひとことの改行だけは別に許す）
const INVISIBLE_OR_CONTROL = /[\p{Cc}\p{Cf}\p{Co}\p{Cs}\p{Zl}\p{Zp}]/u;
const codePoints = (v: string) => Array.from(v).length;

/** 空なら null。前後の空白を除き、NFC にそろえる（行きたいのAI提案の入力でも使う。T-29） */
export function freeText(max: number, newlines: number) {
  return z
    .string()
    .max(max * 8)
    .nullish()
    .transform((v) => {
      if (v == null) return null;
      const text = v.replace(/\r\n/g, "\n").normalize("NFC").trim();
      return text === "" ? null : text;
    })
    .refine((v) => v === null || codePoints(v) <= max, { message: "too_long" })
    .refine((v) => v === null || (v.match(/\n/g)?.length ?? 0) <= newlines, { message: "too_many_newlines" })
    .refine((v) => v === null || !INVISIBLE_OR_CONTROL.test(v.replace(/\n/g, "")), { message: "invalid_characters" });
}

export const areaSchema = freeText(AREA_MAX, 0);
export const messageSchema = freeText(MESSAGE_MAX, MESSAGE_MAX_NEWLINES);

// shared は DOM の型を読まないので、Workers とブラウザの両方にある WHATWG URL を最小の型で使う
type ParsedUrl = { protocol: string; username: string; password: string; hostname: string; href: string };
const UrlCtor = (globalThis as unknown as { URL: new (input: string) => ParsedUrl }).URL;

/** リンクの表示用のドメイン。国際化ドメインは punycode（xn--…）になり、見た目による偽装を防ぐ。解釈できなければ null */
export function linkHostname(url: string): string | null {
  try {
    return new UrlCtor(url).hostname;
  } catch {
    return null;
  }
}

/**
 * http・https だけ。認証情報（user:pass@）を含む URL、制御文字・書式文字・空白を含む値は不可。
 * URL の解析は前後の制御文字やタブを黙って取り除くので、生の値を先に検査し、保存するのは正規化した href にする
 */
export const linkUrlSchema = z
  .string()
  .max(URL_MAX)
  .nullish()
  .transform((v, ctx) => {
    if (v == null) return null;
    let url: ParsedUrl;
    try {
      url = new UrlCtor(v);
    } catch {
      url = { protocol: "", username: "", password: "", hostname: "", href: "" };
    }
    const ok =
      !INVISIBLE_OR_CONTROL.test(v) &&
      !/\s/u.test(v) &&
      (url.protocol === "http:" || url.protocol === "https:") &&
      url.username === "" &&
      url.password === "" &&
      url.href.length <= URL_MAX;
    if (!ok) {
      ctx.addIssue({ code: "custom", message: "invalid_url" });
      return z.NEVER;
    }
    return url.href;
  });

/**
 * リンクのプレビュー（docs/specs/T-08-link-preview.md「API」）。リンクがなければ null。
 * pending・failed のときは項目がすべて null（理由は返さない）。imageUrl は相対のパス
 */
export const linkPreviewSchema = z.object({
  status: z.enum(["pending", "ok", "failed"]),
  title: z.string().nullable(),
  description: z.string().nullable(),
  siteName: z.string().nullable(),
  imageUrl: z.string().nullable(),
});
export type LinkPreview = z.infer<typeof linkPreviewSchema>;

/** 15分単位、長さ30分以上24時間以下 */
export function isValidInviteRange(startsAt: string, endsAt: string) {
  const start = Date.parse(startsAt);
  const end = Date.parse(endsAt);
  const length = end - start;
  return (
    start % INVITE_QUARTER_MS === 0 &&
    end % INVITE_QUARTER_MS === 0 &&
    length >= INVITE_MIN_LENGTH_MS &&
    length <= INVITE_MAX_LENGTH_MS
  );
}

const rangeShape = { startsAt: z.iso.datetime(), endsAt: z.iso.datetime() };
const validRange = (v: { startsAt: string; endsAt: string }) => isValidInviteRange(v.startsAt, v.endsAt);
const rangeIssue = { message: "invalid_range", path: ["startsAt"] };

export const inviteKindSchema = z.enum(["asobo", "kokodou"]);
export type InviteKind = z.infer<typeof inviteKindSchema>;

export const expiresInSchema = z.enum(["1h", "3h", "24h", "until_start"]);
export type ExpiresIn = z.infer<typeof expiresInSchema>;

export const createDirectInviteRequestSchema = z
  .object({
    recipientId: z.uuid(),
    ...rangeShape,
    area: areaSchema,
    message: messageSchema,
    url: linkUrlSchema,
    expiresIn: expiresInSchema.default("until_start"),
  })
  .strict()
  .refine(validRange, rangeIssue);
export type CreateDirectInviteRequest = z.infer<typeof createDirectInviteRequestSchema>;

export const respondDirectInviteRequestSchema = z.discriminatedUnion("response", [
  z.object({ response: z.literal("accept") }).strict(),
  z.object({ response: z.literal("decline") }).strict(),
  z
    .object({ response: z.literal("counter"), ...rangeShape })
    .strict()
    .refine(validRange, rangeIssue),
]);
export type RespondDirectInviteRequest = z.infer<typeof respondDirectInviteRequestSchema>;

export const decideDirectInviteRequestSchema = z.object({ decision: z.enum(["accept", "skip"]) }).strict();
export type DecideDirectInviteRequest = z.infer<typeof decideDirectInviteRequestSchema>;

export const inviteBoxSchema = z.enum(["received", "sent"]);

export const directInviteStatusSchema = z.enum([
  "pending",
  "counter_proposed",
  "confirmed",
  "declined",
  "skipped",
  "expired",
  "cancelled",
]);
export type DirectInviteStatus = z.infer<typeof directInviteStatusSchema>;

export const directInviteSchema = z.object({
  id: z.uuid(),
  kind: inviteKindSchema,
  direction: inviteBoxSchema,
  counterpart: historyProfileSchema,
  status: directInviteStatusSchema,
  startsAt: z.iso.datetime(),
  endsAt: z.iso.datetime(),
  area: z.string().nullable(),
  message: z.string().nullable(),
  url: z.string().nullable(),
  linkPreview: linkPreviewSchema.nullable(),
  expiresAt: z.iso.datetime(),
  counterProposal: z.object({ startsAt: z.iso.datetime(), endsAt: z.iso.datetime() }).nullable(),
  meetupId: z.uuid().nullable(),
  createdAt: z.iso.datetime(),
});
export type DirectInvite = z.infer<typeof directInviteSchema>;
export const directInvitePageSchema = pageSchema(directInviteSchema);

export const meetupSchema = z.object({
  id: z.uuid(),
  startsAt: z.iso.datetime(),
  endsAt: z.iso.datetime(),
  status: z.enum(["confirmed", "cancelled"]),
  participants: z.array(historyProfileSchema),
  area: z.string().nullable(),
  message: z.string().nullable(),
  url: z.string().nullable(),
  linkPreview: linkPreviewSchema.nullable(),
  directInviteId: z.uuid().nullable(),
  broadcastId: z.uuid().nullable(),
  createdAt: z.iso.datetime(),
});
export type Meetup = z.infer<typeof meetupSchema>;
export const meetupPageSchema = pageSchema(meetupSchema);

// 募集（docs/specs/T-05-broadcast.md「API」）
export const BROADCAST_MIN_RECIPIENTS = 2;
export const BROADCAST_MAX_RECIPIENTS = 100;

export const createBroadcastRequestSchema = z
  .object({
    recipientIds: z
      .array(z.uuid())
      .min(BROADCAST_MIN_RECIPIENTS)
      .max(BROADCAST_MAX_RECIPIENTS)
      .refine((ids) => new Set(ids).size === ids.length, { message: "duplicate" }),
    ...rangeShape,
    area: areaSchema,
    message: messageSchema,
    url: linkUrlSchema,
    expiresIn: expiresInSchema.default("until_start"),
  })
  .strict()
  .refine(validRange, rangeIssue);
export type CreateBroadcastRequest = z.infer<typeof createBroadcastRequestSchema>;

/** 閲覧者から見た状態。closed は宛先の人に、決まったか期限切れかを区別させずに出す */
export const broadcastStatusSchema = z.enum(["open", "expired", "decided", "closed"]);
export type BroadcastStatus = z.infer<typeof broadcastStatusSchema>;

export const broadcastSchema = z.object({
  id: z.uuid(),
  direction: inviteBoxSchema,
  owner: historyProfileSchema,
  status: broadcastStatusSchema,
  startsAt: z.iso.datetime(),
  endsAt: z.iso.datetime(),
  area: z.string().nullable(),
  message: z.string().nullable(),
  url: z.string().nullable(),
  linkPreview: linkPreviewSchema.nullable(),
  expiresAt: z.iso.datetime(),
  createdAt: z.iso.datetime(),
  recipients: z.array(historyProfileSchema).nullable(),
  responseCount: z.number().int().nullable(),
  respondedByMe: z.boolean().nullable(),
  meetupId: z.uuid().nullable(),
});
export type Broadcast = z.infer<typeof broadcastSchema>;
export const broadcastPageSchema = pageSchema(broadcastSchema);

// 誘いのリンク（docs/specs/T-37-invite-from-invitation.md「API」）。まだ友達でない1人への「ここどう？」

/** 作成：誘いの作成（T-04）から宛先を除いたもの。規則は T-04 と同じ */
export const createLinkInviteRequestSchema = z
  .object({
    ...rangeShape,
    area: areaSchema,
    message: messageSchema,
    url: linkUrlSchema,
    expiresIn: expiresInSchema.default("until_start"),
  })
  .strict()
  .refine(validRange, rangeIssue);
export type CreateLinkInviteRequest = z.infer<typeof createLinkInviteRequestSchema>;

/** 送り手の一覧の1件（返事待ちだけを返すので状態の項目は持たない。URL は含まない） */
export const linkInviteSchema = z.object({
  id: z.uuid(),
  startsAt: z.iso.datetime(),
  endsAt: z.iso.datetime(),
  area: z.string().nullable(),
  message: z.string().nullable(),
  url: z.string().nullable(),
  expiresAt: z.iso.datetime(),
  createdAt: z.iso.datetime(),
});
export type LinkInvite = z.infer<typeof linkInviteSchema>;
export const linkInvitePageSchema = pageSchema(linkInviteSchema);

/** 作成の応答。shareUrl（トークンを含む）は、作ったときの応答でだけ返す */
export const createdLinkInviteSchema = linkInviteSchema.extend({ shareUrl: z.string() });
export type CreatedLinkInvite = z.infer<typeof createdLinkInviteSchema>;

/** 開く。token を省くと Cookie のトークン */
export const linkInviteLookupRequestSchema = z.object({ token: z.string().min(1).max(2048).optional() }).strict();

/** 開いたときに見せるもの。送り手の ID・期限・作成日時・ここ暇は返さない。details はログインしているときだけ中身 */
export const linkInviteLookupResponseSchema = z.object({
  linkInviteId: z.uuid(),
  inviter: z.object({ displayName: z.string().nullable(), avatarUrl: z.string().nullable() }),
  startsAt: z.iso.datetime(),
  endsAt: z.iso.datetime(),
  details: z.object({ area: z.string().nullable(), message: z.string().nullable(), url: z.string().nullable() }).nullable(),
});
export type LinkInviteLookupResponse = z.infer<typeof linkInviteLookupResponseSchema>;

/** 返事。linkInviteId と、T-04 の返事と同じ response（断りの理由の欄はない） */
const linkInviteId = { linkInviteId: z.uuid() };
export const respondLinkInviteRequestSchema = z.discriminatedUnion("response", [
  z.object({ ...linkInviteId, response: z.literal("accept") }).strict(),
  z.object({ ...linkInviteId, response: z.literal("decline") }).strict(),
  z
    .object({ ...linkInviteId, response: z.literal("counter"), ...rangeShape })
    .strict()
    .refine(validRange, rangeIssue),
]);
export type RespondLinkInviteRequest = z.infer<typeof respondLinkInviteRequestSchema>;
