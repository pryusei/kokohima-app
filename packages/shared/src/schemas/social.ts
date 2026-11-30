import * as z from "zod";
import { displayNameSchema } from "./identity";
import { pageSchema } from "./pagination";

// 友達と招待リンク（docs/specs/T-02-friends.md「API」）

/** 他人の公開プロフィール。ID・表示名・アイコンだけ */
export const publicProfileSchema = z.object({
  id: z.uuid(),
  displayName: z.string().nullable(),
  avatarUrl: z.string().nullable(),
});
export type PublicProfile = z.infer<typeof publicProfileSchema>;

/**
 * 履歴の相手（誘い・募集・予定・お知らせ）の公開プロフィール。退会した人（docs/specs/T-16-withdrawal.md）は
 * `withdrawn: true` で、名前とアイコンは null。友達に関わる応答（友達の一覧・ここ暇）では使わない
 */
export const historyProfileSchema = publicProfileSchema.extend({ withdrawn: z.boolean() });
export type HistoryProfile = z.infer<typeof historyProfileSchema>;

export const INVITE_EXPIRES_IN_DAYS = [1, 3, 7] as const;
export const INVITE_DEFAULTS = { expiresInDays: 3, maxUses: 5 } as const;

export const createInviteLinkRequestSchema = z.object({
  expiresInDays: z.union([z.literal(1), z.literal(3), z.literal(7)]).default(INVITE_DEFAULTS.expiresInDays),
  maxUses: z.number().int().min(1).max(10).default(INVITE_DEFAULTS.maxUses),
});
export type CreateInviteLinkRequest = z.input<typeof createInviteLinkRequestSchema>;

export const inviteLinkSchema = z.object({
  id: z.uuid(),
  expiresAt: z.iso.datetime(),
  maxUses: z.number().int(),
  uses: z.number().int(),
  createdAt: z.iso.datetime(),
});
export type InviteLink = z.infer<typeof inviteLinkSchema>;

export const createdInviteLinkSchema = inviteLinkSchema.extend({ url: z.url() });
export type CreatedInviteLink = z.infer<typeof createdInviteLinkSchema>;

export const inviteLinkPageSchema = pageSchema(inviteLinkSchema);

// 長さの上限はゆるくし、長すぎるトークンは使えないリンクと同じ404にする（400で区別しない）。
// token 以外の項目（ユーザー ID・linkId など）は400（輪・誘いのリンクの lookup とそろえる。docs/specs/T-80-guest-preview.md「API」）
export const inviteLookupRequestSchema = z.strictObject({ token: z.string().min(1).max(2048).optional() });

export const inviteLookupResponseSchema = z.object({
  linkId: z.uuid(),
  inviter: z.object({ displayName: z.string().nullable(), avatarUrl: z.string().nullable() }),
});
export type InviteLookupResponse = z.infer<typeof inviteLookupResponseSchema>;

export const acceptInviteRequestSchema = z.object({ linkId: z.uuid() });

export const acceptInviteResponseSchema = z.object({
  friend: publicProfileSchema,
  alreadyFriends: z.boolean(),
});
export type AcceptInviteResponse = z.infer<typeof acceptInviteResponseSchema>;

export const friendSchema = publicProfileSchema.extend({
  sharesMyAvailability: z.boolean(),
  friendsSince: z.iso.datetime(),
});
export type Friend = z.infer<typeof friendSchema>;

export const friendPageSchema = pageSchema(friendSchema);

export const updateFriendRequestSchema = z.object({ sharesMyAvailability: z.boolean() });

// 輪のリンク（docs/specs/T-38-ring-link.md「API」）。どれも strict（余分な項目は400）

/**
 * グループの人数の上限（作った人を含む。T-38 決めたこと8）。将来の有料プランで上げる候補なので、
 * API・画面・テストはこの1つの定数を読む（docs/specs/T-68-ring-group.md 決めたこと6）
 */
export const RING_MAX_MEMBERS = 10;
export const RING_DEFAULTS = { expiresInDays: 3 } as const;

export const createRingRequestSchema = z.strictObject({
  // 輪の名前は表示名と同じ規則（NFC・前後の空白を除く・1〜20文字・見えない文字は不可）
  name: displayNameSchema,
  expiresInDays: z.union([z.literal(1), z.literal(3), z.literal(7)]).default(RING_DEFAULTS.expiresInDays),
});
export type CreateRingRequest = z.input<typeof createRingRequestSchema>;

export const createdRingSchema = z.strictObject({
  id: z.uuid(),
  name: z.string(),
  url: z.url(),
  expiresAt: z.iso.datetime(),
  createdAt: z.iso.datetime(),
});
export type CreatedRing = z.infer<typeof createdRingSchema>;

/**
 * 閲覧者が入っている輪。ownerName は作った人の表示名（輪の画面で出す）。
 * revokedAt は作った人にだけ入る（ほかの人にはいつも null。止めたことを知らせない。決めたこと17）
 */
export const ringSchema = z.strictObject({
  id: z.uuid(),
  name: z.string(),
  isOwner: z.boolean(),
  ownerName: z.string().nullable(),
  expiresAt: z.iso.datetime(),
  revokedAt: z.iso.datetime().nullable(),
  joinedAt: z.iso.datetime(),
});
export type Ring = z.infer<typeof ringSchema>;
export const ringPageSchema = pageSchema(ringSchema);

/**
 * グループの人（docs/specs/T-68-ring-group.md「出力」）。入っている人が読む。閲覧者自身の行は出さない。
 * 作った人には抜けた人も、入っている人と項目で区別せずに出す（T-38 決めたこと18）。
 * friendId・sharesMyAvailability は、絞り込みと募集のチップに入れる人（今も入っていて閲覧者の友達）だけに入る。
 * joinedAt は作った人にだけ入る
 */
export const ringMemberSchema = z.strictObject({
  ref: z.uuid(),
  displayName: z.string().nullable(),
  avatarUrl: z.string().nullable(),
  isOwner: z.boolean(),
  joinedAt: z.iso.datetime().nullable(),
  friendId: z.uuid().nullable(),
  sharesMyAvailability: z.boolean().nullable(),
});
export type RingMember = z.infer<typeof ringMemberSchema>;
/** 10人までなのでページングしない。一覧の形にそろえて nextCursor はいつも null */
export const ringMemberListSchema = z.strictObject({ items: z.array(ringMemberSchema), nextCursor: z.null() });

/** グループの1件（docs/specs/T-68-ring-group.md「出力」）。link は作った人にだけ入り、ほかの人には null */
export const ringDetailSchema = z.strictObject({
  id: z.uuid(),
  name: z.string(),
  isOwner: z.boolean(),
  owner: z.strictObject({ displayName: z.string().nullable(), avatarUrl: z.string().nullable() }),
  link: z.strictObject({ expiresAt: z.iso.datetime(), active: z.boolean() }).nullable(),
});
export type RingDetail = z.infer<typeof ringDetailSchema>;

/** グループの名前を変える（作った人。規則は作るときと同じ） */
export const updateRingRequestSchema = z.strictObject({ name: displayNameSchema });
export type UpdateRingRequest = z.infer<typeof updateRingRequestSchema>;

/** 新しいリンクを作る（作った人。前のリンクは使えなくなる） */
export const renewRingLinkRequestSchema = z.strictObject({
  expiresInDays: z.union([z.literal(1), z.literal(3), z.literal(7)]).default(RING_DEFAULTS.expiresInDays),
});
export type RenewRingLinkRequest = z.input<typeof renewRingLinkRequestSchema>;

export const renewedRingLinkSchema = z.strictObject({ url: z.url(), expiresAt: z.iso.datetime() });
export type RenewedRingLink = z.infer<typeof renewedRingLinkSchema>;

// 長すぎるトークンは使えないリンクと同じ404にする（400で区別しない）
export const ringLookupRequestSchema = z.strictObject({ token: z.string().min(1).max(2048).optional() });

export const ringLookupResponseSchema = z.strictObject({
  ringId: z.uuid(),
  name: z.string(),
  owner: z.strictObject({ displayName: z.string().nullable(), avatarUrl: z.string().nullable() }),
  members: z.array(
    z.strictObject({ ref: z.uuid(), displayName: z.string().nullable(), avatarUrl: z.string().nullable() }),
  ),
  alreadyMember: z.boolean(),
});
export type RingLookupResponse = z.infer<typeof ringLookupResponseSchema>;

export const joinRingRequestSchema = z
  .strictObject({
    ringId: z.uuid(),
    connectWithMembers: z.boolean(),
    memberRefs: z.array(z.uuid()).max(RING_MAX_MEMBERS - 1),
  })
  .refine((v) => new Set(v.memberRefs).size === v.memberRefs.length, { message: "duplicate_refs", path: ["memberRefs"] })
  .refine((v) => v.connectWithMembers || v.memberRefs.length === 0, { message: "refs_without_connect", path: ["memberRefs"] });
export type JoinRingRequest = z.infer<typeof joinRingRequestSchema>;

export const joinRingResponseSchema = z.strictObject({
  ring: z.strictObject({ id: z.uuid(), name: z.string() }),
  newFriends: z.array(publicProfileSchema),
  alreadyMember: z.boolean(),
});
export type JoinRingResponse = z.infer<typeof joinRingResponseSchema>;
