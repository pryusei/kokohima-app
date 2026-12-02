import { withdrawalPurgeStatements as availabilityPurge } from "../../availability/application/availability";
import { withdrawalPurgeSharingStatements } from "../../availability/application/sharing";
import {
  purgeCalendarForWithdrawal,
  withdrawalPurgeStatements as calendarPurge,
} from "../../calendar/application/connections";
import type { AppDeps, Bindings, Viewer } from "../../env";
import { withdrawalPurgeLinkInviteStatements } from "../../invitation/application/linkInvites";
import { auditStatement } from "../../shared/audit";
import { cleanupInvitationsForWithdrawal } from "../../invitation/application/withdrawal";
import { withdrawalPurgeStatements as notificationPurge } from "../../notification/application/subscriptions";
import { withdrawalPurgeIdempotencyStatements } from "../../shared/idempotency";
import { withdrawalPurgeDailyCountsStatements } from "../../shared/dailyCounts";
import { withdrawalPurgeStatements as socialPurge } from "../../social/application/social";
import { withdrawalPurgeStatements as wishSuggestionPurge } from "../../wish/application/suggestions";
import { withdrawalPurgeStatements as wishPurge } from "../../wish/application/wishes";
import * as repo from "../infra/repository";
import { logEvent } from "../../shared/log/log";

// 退会（docs/specs/T-16-withdrawal.md）。2段に分ける：
// 入口を止める段（要求の中の1つの batch）と、後始末の段（outbox の UserWithdrew を consumer で処理）

type Ctx = { env: Bindings; deps: AppDeps };

/** 直前のログイン：セッションのログインから、これより長くたっていたら、ログインし直してもらう */
export const REAUTH_WINDOW_MS = 10 * 60 * 1000;
/** 後始末が終わっていなければ、毎分の掃除で呼び直す（退会からの時間と、1回に呼ぶ人数） */
export const WITHDRAWAL_RETRY_AFTER_MS = 60 * 60 * 1000;
export const WITHDRAWAL_RETRY_LIMIT = 5;
/** 毎分の掃除が同じ人を呼び直す間隔（これより前に呼び直した人だけを選ぶ） */
export const WITHDRAWAL_RETRY_INTERVAL_MS = 15 * 60 * 1000;

/** ログインし直しに使える方法。それ以外（E2E のテスト用ログインなど）は null で返し、画面はログインの画面へ移す */
const REAUTH_PROVIDERS = ["google", "apple", "line"] as const;
export type ReauthProvider = (typeof REAUTH_PROVIDERS)[number];

export type WithdrawResult =
  | { kind: "ok" }
  | { kind: "unauthenticated" }
  | { kind: "reauth_required"; provider: ReauthProvider | null };

/** 入口を止める段。閲覧者本人だけを退会させる */
export async function withdraw(ctx: Ctx, viewer: Viewer): Promise<WithdrawResult> {
  const now = ctx.deps.now();
  const db = repo.db(ctx.env.DB);
  const loginAt = await repo.activeSessionCreatedAt(db, viewer, now);
  if (loginAt === null) return { kind: "unauthenticated" };
  if (now - loginAt > REAUTH_WINDOW_MS) {
    // 同じ方法でログインし直してもらう（別の方法は別の利用者になる。F-01）
    const provider = await repo.identityProviderOf(ctx.env.DB, viewer.userId);
    return { kind: "reauth_required", provider: REAUTH_PROVIDERS.find((p) => p === provider) ?? null };
  }
  const d1 = ctx.env.DB;
  const userId = viewer.userId;
  await d1.batch([
    // 監査ログ（account_withdrawn。T-63）。抜け殻にする文の前に置き、まだ退会していないときだけ書く
    auditStatement(
      d1,
      { action: "account_withdrawn", actorId: userId, sessionId: viewer.sessionId, occurredAt: now },
      { sql: "EXISTS (SELECT 1 FROM users WHERE id = ? AND withdrawn_at IS NULL)", params: [userId] },
    ),
    // 最初に抜け殻にする（同時に進む要求は、ここから先 withdrawn_at の条件で止まる）
    ...repo.withdrawalStatements(d1, userId, now),
    ...socialPurge(d1, userId),
    // 送った誘いのリンク（T-37）：返事待ちのリンクも開くと使えないリンクになる
    ...withdrawalPurgeLinkInviteStatements(d1, userId),
    ...withdrawalPurgeSharingStatements(d1, userId),
    // 行きたい（T-22）：友達の行と同じ batch で消し、後始末を待たずに見えなくする
    ...wishPurge(d1, userId),
    // 行きたいのAI提案の回数の記録（T-29）：つながりを切る（全体の上限の数には残す）
    ...wishSuggestionPurge(d1, userId),
    ...availabilityPurge(d1, userId),
    ...notificationPurge(d1, userId),
    ...withdrawalPurgeIdempotencyStatements(d1, userId),
    // 1日の数（アイコンを変えた回数。T-48）
    ...withdrawalPurgeDailyCountsStatements(d1, userId),
    ...calendarPurge(d1, userId),
  ]);
  logEvent("user_withdrew");
  return { kind: "ok" };
}

/**
 * 後始末の段（consumer の UserWithdrew と、毎分の掃除から）。どの手順も冪等。失敗したら投げて再試行に任せる。
 * カレンダーが一時的な失敗で投げても、誘いの後始末（2〜5）は先に進めてから投げる（T-16 決定事項12）。
 * 退会していない人には何もしない
 */
export async function completeWithdrawal(ctx: Ctx, userId: string) {
  const withdrawnAt = await repo.withdrawnAtOf(ctx.env.DB, userId);
  if (withdrawnAt === null) return;
  let calendarError: unknown = null;
  try {
    await purgeCalendarForWithdrawal(ctx, userId, withdrawnAt);
  } catch (e) {
    calendarError = e;
  }
  await cleanupInvitationsForWithdrawal(ctx, userId);
  if (calendarError !== null) throw calendarError;
  await repo.markWithdrawalCompleted(ctx.env.DB, userId, ctx.deps.now());
}

/**
 * 毎分の掃除：退会から1時間を過ぎて終わっていない後始末を、1回に5人まで呼び直す。失敗は次の回に任せる。
 * 15分以内に呼び直した人は選ばず、呼び直した時刻の古い順に選ぶ（終わらない同じ人だけを呼び続けない。T-16 決定事項12）
 */
export async function retryIncompleteWithdrawals(ctx: Ctx) {
  const now = ctx.deps.now();
  const ids = await repo.incompleteWithdrawals(ctx.env.DB, {
    withdrawnBefore: now - WITHDRAWAL_RETRY_AFTER_MS,
    retriedBefore: now - WITHDRAWAL_RETRY_INTERVAL_MS,
    limit: WITHDRAWAL_RETRY_LIMIT,
  });
  await repo.markWithdrawalRetried(ctx.env.DB, ids, now);
  for (const id of ids) {
    try {
      await completeWithdrawal(ctx, id);
    } catch (e) {
      logEvent("withdrawal_retry_failed", { error: e instanceof Error ? e.name : "unknown" });
    }
  }
}
