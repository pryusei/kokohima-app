import { addDays, formatDate, formatTime, localDateOf } from "../availability/format";

// お知らせの行の日時（docs/specs/T-115-wording.md「1.」）。予定の日付と、届いた時刻（今からどれだけ前か）を1行にする。
// 時刻は閲覧者のタイムゾーン（availability/format と同じ。今は全員 Asia/Tokyo）

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

/** 届いた時刻：「たった今」「3分前」「5時間前」「昨日」「12/4（水）」（年が違えば「2025/12/4（木）」） */
export function receivedAtText(createdAt: string, now: number): string {
  const at = Date.parse(createdAt);
  const ago = Math.max(0, now - at);
  if (ago < MINUTE_MS) return "たった今";
  if (ago < HOUR_MS) return `${Math.floor(ago / MINUTE_MS)}分前`;
  if (ago < DAY_MS) return `${Math.floor(ago / HOUR_MS)}時間前`;
  const date = localDateOf(at);
  const today = localDateOf(now);
  if (date === addDays(today, -1)) return "昨日";
  const day = formatDate(date);
  return date.slice(0, 4) === today.slice(0, 4) ? day : `${date.slice(0, 4)}/${day}`;
}

/** 予定の日付：「12/6（日） 19:00〜」 */
export const slotStartText = (startsAt: string) => `${formatDate(localDateOf(startsAt))} ${formatTime(startsAt)}〜`;

/** 行の日時の1行。予定の日付があれば前に置き、「・」でつなぐ */
export function notificationWhen(n: { startsAt: string | null; createdAt: string }, now: number): string {
  const received = receivedAtText(n.createdAt, now);
  return n.startsAt ? `${slotStartText(n.startsAt)} ・ ${received}` : received;
}
