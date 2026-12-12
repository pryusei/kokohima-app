import type { PresetLabel, PresetName, Presets } from "@kokohima/shared";

// ここ暇の表示（docs/specs/T-03-availability.md「画面」）
// 表示は閲覧者のタイムゾーンで行う。タイムゾーンの変更はスコープ外で、全員 Asia/Tokyo（夏時間なし）
// TODO(タイムゾーンの変更): サーバーは users.timezone で計算する。変更を入れるときは、閲覧者のタイムゾーンを
// API から受け取り、+09:00 の固定（localInstant・startOfLocalDay）を夏時間に対応した変換に作り直す

export const TIME_ZONE = "Asia/Tokyo";
const OFFSET = "+09:00";
const DAY_MS = 24 * 60 * 60 * 1000;

/** 時間帯の名前の画面の言葉（docs/specs/T-41-student-presets.md「決めたこと2」。並びは選択肢の順） */
export const PRESET_LABELS: Record<PresetLabel, string> = {
  day: "昼",
  evening: "夕方",
  night: "夜",
  lunch_break: "昼休み",
  after_3rd_period: "3限のあと",
  after_4th_period: "4限のあと",
  after_5th_period: "5限のあと",
  after_school: "放課後",
  after_club: "部活のあと",
  after_part_time_job: "バイトのあと",
};
/** 3つの時間帯（1・2・3行め） */
export const PRESET_NAMES: PresetName[] = ["day", "evening", "night"];

/** その行の今の名前（「4限のあと」） */
export const rowLabel = (presets: Presets, row: PresetName) => PRESET_LABELS[presets[row].label];

/** 枠の名前。presetLabel を読み、ない（古い応答）ときは label */
export const slotLabelOf = (slot: { label: PresetName | null; presetLabel?: PresetLabel | null }): PresetLabel | null =>
  slot.presetLabel ?? slot.label;
export const WEEKDAYS = ["日", "月", "火", "水", "木", "金", "土"];

const dateFormat = new Intl.DateTimeFormat("en-CA", {
  timeZone: TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});
const timeFormat = new Intl.DateTimeFormat("en-GB", {
  timeZone: TIME_ZONE,
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

/** 瞬間 → 現地の日付（YYYY-MM-DD） */
export const localDateOf = (instant: number | string) => dateFormat.format(new Date(instant));

/** 現地の日付の 0:00 の瞬間 */
export const startOfLocalDay = (date: string) => Date.parse(`${date}T00:00:00${OFFSET}`);

/** 現地の日付＋時刻（HH:MM）の瞬間 */
export const localInstant = (date: string, hhmm: string) => Date.parse(`${date}T${hhmm}:00${OFFSET}`);

export function addDays(date: string, days: number) {
  return localDateOf(startOfLocalDay(date) + days * DAY_MS + DAY_MS / 2);
}

/** 今日から days 日分の範囲（UTCのISO） */
export function rangeFrom(today: string, days: number) {
  return { from: new Date(startOfLocalDay(today)).toISOString(), to: new Date(startOfLocalDay(addDays(today, days))).toISOString() };
}

/** 「10/10（土）」 */
export function formatDate(date: string) {
  const [, m, d] = date.split("-").map(Number);
  const weekday = WEEKDAYS[new Date(`${date}T00:00:00Z`).getUTCDay()];
  return `${m}/${d}（${weekday}）`;
}

/** 今日・明日なら「今日」「明日」、それより先は null（「みんな」の日付の帯。docs/specs/T-62-ui-polish.md「U-15」） */
export function relativeDay(date: string, today: string): "今日" | "明日" | null {
  if (date === today) return "今日";
  if (date === addDays(today, 1)) return "明日";
  return null;
}

/** 瞬間 → 現地の時刻（HH:MM） */
export const formatTime = (instant: string | number) => timeFormat.format(new Date(instant));

/** 枠の終わりの時刻。終了が翌日の 0:00 なら 24:00、それ以外で日をまたぐなら日付を添える（formatSlot と招待文で共通） */
export function formatSlotEnd(startsAt: string, endsAt: string) {
  const startDate = localDateOf(startsAt);
  const endDate = localDateOf(endsAt);
  const end = formatTime(endsAt);
  if (endDate === startDate) return end;
  return end === "00:00" && endDate === addDays(startDate, 1) ? "24:00" : `${formatDate(endDate)} ${end}`;
}

/** 「4限のあと 16:15〜19:00」。名前がなければ時刻だけ。終了が翌日の 0:00 なら 24:00、それ以外で日をまたぐなら日付を添える */
export function formatSlot(slot: { startsAt: string; endsAt: string; label?: PresetName | null; presetLabel?: PresetLabel | null }) {
  const time = `${formatTime(slot.startsAt)}〜${formatSlotEnd(slot.startsAt, slot.endsAt)}`;
  const label = slotLabelOf({ label: slot.label ?? null, presetLabel: slot.presetLabel });
  return label ? `${PRESET_LABELS[label]} ${time}` : time;
}

/** 時刻の入力の "00:00" を終了に使うときは 24:00 とみなす */
export const asEnd = (hhmm: string) => (hhmm === "00:00" ? "24:00" : hhmm);

// ---- 今ひま（docs/specs/T-40-ima-hima.md） ----

const QUARTER_MS = 15 * 60 * 1000;
export const FREE_NOW_LENGTH_MS = 3 * 60 * 60 * 1000;

/** 15分の区切りに切り上げる（ちょうど区切りならそのまま）。サーバーの freeNowSlot と同じ規則 */
export const ceilQuarter = (ms: number) => Math.ceil(ms / QUARTER_MS) * QUARTER_MS;

/** 今押したときの今ひまの枠（表示の目安。時刻を決めるのはサーバー） */
export function freeNowRange(now: number) {
  const startsAt = ceilQuarter(now);
  return { startsAt, endsAt: startsAt + FREE_NOW_LENGTH_MS };
}

/** 終わりの時刻。基準（ボタンの目安では開始、灯っている間は今）と日付が違えば「翌」を付ける（22:15〜翌01:15。0:00 を過ぎたら「〜01:15」） */
export function formatUntil(base: number | string, endsAt: number | string) {
  const next = localDateOf(endsAt) !== localDateOf(base);
  return `${next ? "翌" : ""}${formatTime(endsAt)}`;
}

/** 夜中の時刻の終わり（この時刻から押す前の今ひまのボタンを出す。docs/specs/T-65-review-small-fixes.md「3.」） */
const NIGHT_END_HOUR = 6;

/** 夜中（TIME_ZONE の 0:00〜5:59）か。表示の時刻と同じく端末の時計で決める */
export const isNightTime = (now: number) => Number(formatTime(now).slice(0, 2)) < NIGHT_END_HOUR;

/** 「今」の印：今ひまを今押したときの開始（今を15分で切り上げた時刻）までに始まり、まだ終わっていない枠 */
export const isNow = (slot: { startsAt: string; endsAt: string }, now: number) =>
  Date.parse(slot.startsAt) <= ceilQuarter(now) && Date.parse(slot.endsAt) > now;
