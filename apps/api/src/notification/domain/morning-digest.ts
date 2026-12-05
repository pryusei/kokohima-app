import { CATEGORY_OF, JST_OFFSET_MS, QUIET_HOURS, type Category, type NotificationKind } from "./kinds";

// 夜のあいだのお知らせを、朝に1通まとめて知らせる（docs/specs/T-105-morning-digest.md）。
// 夜（日本時間の22時〜7時）に鳴らさなかったお知らせ（outcome = 'night'）のうち、朝の時点で未読のものを数え、
// 7時台に1通だけ「夜のあいだに、お知らせが{n}件あります」を送る。名前・日時・ひとことは出さない

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

/** まとめを積む時間：日本時間の7時台（夜の時間が終わる時刻から1時間）。この間の毎分の定期処理で、まだ積んでいない人を積む */
export const MORNING_DIGEST_HOUR = QUIET_HOURS.until;
/** 日本時間のこの時刻を過ぎたら、遅れて届いたまとめは送らない（夜に「夜のあいだに」を鳴らさない） */
export const MORNING_DIGEST_LATEST_HOUR = 12;

/** 1日の数の行（notification_daily_counts）の channel。その日のまとめを積んだ印（1人1日1行） */
export const MORNING_DIGEST_COUNTER = "morning_digest";
/** 1日の数の行の channel。その日のまとめを送り終えた印（1人1日1行）。Queue の重複の配信・再試行で二重に送らない */
export const MORNING_DIGEST_SENT = "morning_digest_sent";

const pad = (n: number) => String(n).padStart(2, "0");

/** 日本時間の日付（YYYY-MM-DD）と時。日本時間に夏時間はないので、UTC に9時間を足して決める */
function jst(now: number) {
  const d = new Date(now + JST_OFFSET_MS);
  return { day: `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`, hour: d.getUTCHours() };
}

/** いまがまとめを積む時間（日本時間の7時台）なら、その日の日付。ほかの時間は null */
export function morningDigestDayOf(now: number): string | null {
  const t = jst(now);
  return t.hour === MORNING_DIGEST_HOUR ? t.day : null;
}

const DAY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

/** 日本時間のその日の h 時（Unixミリ秒）。形の違う日付は null */
function jstHourOf(day: string, hour: number): number | null {
  const m = DAY_PATTERN.exec(day);
  if (!m) return null;
  const at = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), hour) - JST_OFFSET_MS;
  // 2026-02-31 のような日付は、Date.UTC が次の月に繰り上げるので断る
  return jst(at).day === day ? at : null;
}

/**
 * その日の朝のまとめで数える範囲：お知らせの行を作った時刻（inserted_at）が、前の日の7時から当日の7時まで（日本時間。from を含み to を含まない）。
 * 夜で鳴らさなかったお知らせは、7時より前に行を作り7時より前に鳴らさないと決めたものなので、前の朝より後・今朝より前に入る
 */
export function nightWindowOf(day: string): { from: number; to: number } | null {
  const to = jstHourOf(day, MORNING_DIGEST_HOUR);
  return to === null ? null : { from: to - DAY_MS, to };
}

/** 遅れて届いたまとめか（その日の日本時間の正午を過ぎた）。形の違う日付も遅れとして扱う（送らない） */
export function isMorningDigestLate(day: string, now: number): boolean {
  const latest = jstHourOf(day, MORNING_DIGEST_LATEST_HOUR);
  return latest === null || now >= latest;
}

/**
 * 数える件数。種類ごとの未読の数のうち、いま止めていない種別のものだけを足す（行がない人は全部オン。T-07）。
 * 夜のあとで種別を止めた人には、その種別の分を知らせない
 */
export function morningDigestCount(
  rows: readonly { kind: NotificationKind; n: number }[],
  prefs: Partial<Record<Category, number>> | null,
): number {
  let total = 0;
  for (const r of rows) {
    const category = CATEGORY_OF[r.kind];
    if (category === null || prefs?.[category] === 0) continue;
    total += r.n;
  }
  return total;
}

/** ロック画面に出す本文。見え方の設定（T-35）によらず、件数だけ */
export const morningDigestBody = (count: number) => `夜のあいだに、お知らせが${count}件あります`;

/**
 * Service Worker に渡す中身（T-35 と同じ形 `{ v: 1, id, body }`。暗号化して送る）。
 * id は `digest-<日付>`：同じ日のまとめの再送を端末で1つにまとめる tag に使う。行き先は持たない（押すとお知らせ一覧）
 */
export const morningDigestPayloadOf = (day: string, count: number) =>
  JSON.stringify({ v: 1, id: `digest-${day}`, body: morningDigestBody(count) });
