import type { AppDeps, Bindings } from "../../env";
import { notificationStartAt } from "../../notification/application/delivery";
import { logEvent } from "../../shared/log/log";
import { reminderDecision, remindableStartsBefore } from "../domain/meetupReminder";
import * as repo from "../infra/repository";

// 会う前日・当日の知らせ（docs/specs/T-110-meetup-reminder.md）。
// 毎分の定期処理が、知らせる時刻を過ぎたこれからの予定を読み、抜けていない参加者ごとに outbox（MeetupReminderDue）を積む。
// お知らせを作って届けるのは notification（T-07 と同じ経路。止めた種別・夜・ロック画面の見え方・1日の上限に従う）

type Ctx = { env: Bindings; deps: AppDeps };

/** 1回に読む予定の数 */
export const MEETUP_REMINDER_BATCH = 100;
/** 1回の実行で繰り返す回数の上限（1分に最大1000件の予定。残りは次の実行で積む） */
export const MEETUP_REMINDER_MAX_ROUNDS = 10;

/**
 * 知らせる時刻を過ぎた予定を積む。`NOTIFICATION_START_AT` が未設定なら何もしない（印も入れない。お知らせを作らないため）。
 * 積んだ outbox の行の数
 */
export async function queueMeetupReminders(ctx: Ctx) {
  if (notificationStartAt(ctx.env) === null) return 0;
  const now = ctx.deps.now();
  const before = remindableStartsBefore(now);
  let queued = 0;
  let skipped = 0;
  for (let round = 0; round < MEETUP_REMINDER_MAX_ROUNDS; round++) {
    const meetups = await repo.meetupsToRemind(ctx.env.DB, now, before, MEETUP_REMINDER_BATCH);
    if (meetups.length === 0) break;
    const send: string[] = [];
    const handled: string[] = [];
    for (const m of meetups) {
      const decision = reminderDecision({ startsAt: m.starts_at, createdAt: m.created_at }, now);
      // before より前に始まる予定は、どれも知らせる時刻を過ぎている（wait は来ない）
      if (decision === "wait") continue;
      handled.push(m.id);
      if (decision === "send") send.push(m.id);
      else skipped++;
    }
    const participants = await repo.activeParticipantsOf(ctx.env.DB, send);
    queued += await repo.queueMeetupReminders(ctx.env.DB, {
      rows: participants.map((p) => ({ id: crypto.randomUUID(), meetupId: p.meetup_id, userId: p.user_id })),
      handled,
      now,
    });
    if (meetups.length < MEETUP_REMINDER_BATCH || handled.length === 0) break;
  }
  if (queued > 0 || skipped > 0) logEvent("meetup_reminders_queued", { queued, skipped });
  return queued;
}
