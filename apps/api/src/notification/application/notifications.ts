import type { NotificationDto, NotificationPreferences } from "@kokohima/shared";
import type { AppDeps, Bindings } from "../../env";
import { getHistoryProfiles } from "../../identity/application/auth";
import { slotStartsOf } from "../../invitation/application/calendarFacing";
import type { Cursor } from "../../shared/cursor";
import { listSlotOf } from "../domain/list-slot";
import * as repo from "../infra/repository";

// お知らせ一覧・既読・設定（docs/specs/T-07-notification.md「API」）。閲覧者自身の行だけを読み書きする

type Ctx = { env: Bindings; deps: AppDeps };

const iso = (ms: number) => new Date(ms).toISOString();
export const UNREAD_CAP = 99;

export async function listNotifications(ctx: Ctx, viewerId: string, limit: number, cursor: Cursor | null) {
  const rows = await repo.listNotifications(ctx.env.DB, viewerId, limit, cursor);
  const page = rows.slice(0, limit);
  // 相手は、閲覧者あてのお知らせに記録された ID だけ。読めなければ null。退会した人は withdrawn: true のプロフィール（T-16）
  const actorIds = [...new Set(page.flatMap((r) => (r.actor_id ? [r.actor_id] : [])))];
  // 予定の日付（T-115）。閲覧者あてのお知らせに記録された対象の開始だけを読む。読めなければ null
  const slots = page.flatMap((r) => {
    const slot = listSlotOf(r.kind, r.subject_id);
    return slot ? [slot] : [];
  });
  const [profiles, starts] = await Promise.all([getHistoryProfiles(ctx, viewerId, actorIds), slotStartsOf(ctx, slots)]);
  const startOf = (r: (typeof page)[number]) => {
    const slot = listSlotOf(r.kind, r.subject_id);
    const s = slot ? starts.get(`${slot.type}:${slot.id}`) : undefined;
    return s === undefined ? null : iso(s);
  };
  const items: NotificationDto[] = page.map((r) => ({
    id: r.id,
    kind: r.kind,
    actor: r.actor_id ? (profiles.get(r.actor_id) ?? null) : null,
    subjectId: r.subject_id,
    count: r.count,
    device: r.device,
    startsAt: startOf(r),
    createdAt: iso(r.created_at),
    readAt: r.read_at === null ? null : iso(r.read_at),
  }));
  const last = page.at(-1);
  return { items, nextCursor: rows.length > limit && last ? { k: last.inserted_at, id: last.id } : null };
}

export const unreadCount = (ctx: Ctx, viewerId: string) => repo.countUnread(ctx.env.DB, viewerId, UNREAD_CAP);

/** upTo が閲覧者のお知らせでなければ false */
export const markRead = (ctx: Ctx, viewerId: string, upTo: string) =>
  repo.markReadUpTo(ctx.env.DB, viewerId, upTo, ctx.deps.now());

/** 行がないときの設定：すべてオン、ロック画面は種類だけ（T-35 の初期値） */
const DEFAULTS: NotificationPreferences = {
  invites: true,
  broadcasts: true,
  meetups: true,
  friends: true,
  calendar: true,
  lockScreen: "hidden",
};

const toPreferences = (row: repo.PreferenceRow): NotificationPreferences => ({
  invites: row.invites === 1,
  broadcasts: row.broadcasts === 1,
  meetups: row.meetups === 1,
  friends: row.friends === 1,
  calendar: row.calendar === 1,
  // 知らない値は、出さない側に倒す
  lockScreen: row.lock_screen === "detailed" ? "detailed" : "hidden",
});

export async function getPreferences(ctx: Ctx, viewerId: string): Promise<NotificationPreferences> {
  const row = await repo.getPreferences(ctx.env.DB, viewerId);
  return row ? toPreferences(row) : DEFAULTS;
}

/** パッチにある項目だけを1つの文で書き、書いた後の行を返す（読んでから全部を書き直さない。#116） */
export async function patchPreferences(ctx: Ctx, viewerId: string, patch: Partial<NotificationPreferences>) {
  const row = await repo.patchPreferences(ctx.env.DB, viewerId, patch, ctx.deps.now());
  // 退会した人の行は書かない。従来どおり、今の設定にパッチを重ねた形を返す
  return row ? toPreferences(row) : { ...(await getPreferences(ctx, viewerId)), ...patch };
}
