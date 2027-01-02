// 会う前日・当日の知らせの時刻（docs/specs/T-110-meetup-reminder.md「振る舞い 1.」）。
// 夜の予定（日本時間の17時から）は当日の9時、朝・昼の予定（0時〜17時前）は前の日の20時に知らせる。
// どちらも夜（22時〜7時。T-35）の外。日本時間に夏時間はないので、UTC に9時間を足して決める

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const JST_OFFSET_MS = 9 * HOUR_MS;

/** 夜の予定とみなす開始の時（日本時間）。これより前に始まる予定は、前の日の夜に知らせる */
export const EVENING_FROM_HOUR = 17;
/** 夜の予定を知らせる時（当日の日本時間） */
export const SAME_DAY_HOUR = 9;
/** 朝・昼の予定を知らせる時（前の日の日本時間） */
export const DAY_BEFORE_HOUR = 20;

/** 日本時間のその日の0時（Unixミリ秒）と、時 */
function jst(at: number) {
  const local = at + JST_OFFSET_MS;
  const midnight = Math.floor(local / DAY_MS) * DAY_MS - JST_OFFSET_MS;
  return { midnight, hour: Math.floor((at - midnight) / HOUR_MS) };
}

/** 予定の開始から、知らせる時刻を決める */
export function reminderDueAt(startsAt: number): number {
  const { midnight, hour } = jst(startsAt);
  return hour >= EVENING_FROM_HOUR ? midnight + SAME_DAY_HOUR * HOUR_MS : midnight - (24 - DAY_BEFORE_HOUR) * HOUR_MS;
}

/**
 * いま知らせる時刻を過ぎている予定の、開始の上限（この時刻より前に始まる予定だけが対象。含まない）。
 * 知らせる時刻は開始が遅いほど遅い（前の日の20時 → 当日の9時 → 当日の20時 → …）ので、対象は開始の早い順の先頭にまとまる
 */
export function remindableStartsBefore(now: number): number {
  const { midnight, hour } = jst(now);
  if (hour < SAME_DAY_HOUR) return midnight + EVENING_FROM_HOUR * HOUR_MS;
  if (hour < DAY_BEFORE_HOUR) return midnight + DAY_MS;
  return midnight + DAY_MS + EVENING_FROM_HOUR * HOUR_MS;
}

/**
 * 1つの予定をいま知らせるか。
 * - wait：まだ知らせる時刻の前
 * - send：知らせる時刻を過ぎ、まだ始まっていない。知らせる時刻より前に決まった予定
 * - skip：知らせる時刻を過ぎてから決まった予定（決まった知らせが届いたばかりなので、重ねて知らせない）か、もう始まった予定
 */
export function reminderDecision(meetup: { startsAt: number; createdAt: number }, now: number): "wait" | "send" | "skip" {
  const due = reminderDueAt(meetup.startsAt);
  if (now < due) return "wait";
  if (meetup.startsAt <= now || meetup.createdAt >= due) return "skip";
  return "send";
}
