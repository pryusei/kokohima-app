import { RETENTION, RETENTION_UNIT_MS } from "@kokohima/shared";

// 1日の数（daily_counts。docs/specs/T-48-prelaunch-holes.md「データ」「振る舞い 3.」）。day は UTC の日付（YYYY-MM-DD）

/** 数えるものの種類。key が利用者 ID のものは、退会で本人の行を消す */
export const DAILY_COUNT_SCOPES = ["avatar_upload"] as const;
export type DailyCountScope = (typeof DAILY_COUNT_SCOPES)[number];

export const utcDay = (now: number) => new Date(now).toISOString().slice(0, 10);

/** 次の UTC の0時までの秒数（Retry-After。1以上） */
export const secondsUntilNextUtcDay = (now: number) => {
  const next = Date.parse(`${utcDay(now)}T00:00:00.000Z`) + RETENTION_UNIT_MS.day;
  return Math.max(1, Math.ceil((next - now) / 1000));
};

/** その日の数を1つ増やす。上限に達していれば増やさず false（同時に来ても上限を超えない1つの文） */
export async function claimDailyCount(d1: D1Database, scope: DailyCountScope, key: string, now: number, limit: number) {
  const r = await d1
    .prepare(
      `INSERT INTO daily_counts (scope, key, day, count) SELECT ?1, ?2, ?3, 1 WHERE ?4 > 0
       ON CONFLICT (scope, key, day) DO UPDATE SET count = count + 1 WHERE count < ?4`,
    )
    .bind(scope, key, utcDay(now), limit)
    .run();
  return r.meta.changes === 1;
}

/** 掃除（T-17）：UTC の今日の3日前の日付より前の行を消す（上限つき）。消した数 */
export async function deleteOldDailyCounts(d1: D1Database, now: number, limit: number) {
  const before = utcDay(now - RETENTION.dailyCountsDaysBefore * RETENTION_UNIT_MS.day);
  const r = await d1
    .prepare(
      `DELETE FROM daily_counts WHERE rowid IN (SELECT rowid FROM daily_counts WHERE day < ?1 LIMIT ?2)`,
    )
    .bind(before, limit)
    .run();
  return r.meta.changes;
}

/** 退会（T-16）：本人の行を消す文 */
export const withdrawalPurgeDailyCountsStatements = (d1: D1Database, userId: string): D1PreparedStatement[] =>
  DAILY_COUNT_SCOPES.map((scope) => d1.prepare("DELETE FROM daily_counts WHERE scope = ?1 AND key = ?2").bind(scope, userId));
