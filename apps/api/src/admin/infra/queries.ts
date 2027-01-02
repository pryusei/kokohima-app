// 管理画面の読み取り（docs/specs/T-118-admin-dashboard.md「データ」）。読むだけ（SELECT）で、書き込み・削除はしない。
// 読む表：users・friendships と、日ごとの数の3つの表（landing_daily_counts・login_funnel_daily_counts・signup_daily_counts）。
// login_funnel_daily_counts は T-85 の4つの段だけ読む（招待の段は読まない。docs/specs/T-128-invite-funnel.md 決めたこと4）
import type { DashboardRows, DayCount, FunnelRow, HostRow, LandingRow, RecentUser, SignupCountRow, SourceRow, SrcRow, UserTotals } from "../domain/summary";

/** 利用者の行の日本時間の日付（created_at はミリ秒） */
const JST_DAY_OF_CREATED = "strftime('%Y-%m-%d', u.created_at / 1000 + 32400, 'unixepoch')";

/** 利用中の友達の数（解除・ブロックで行は消える。退会した友達は数えない） */
const ACTIVE_FRIENDS_OF_U = `(SELECT COUNT(*) FROM friendships f JOIN users v ON v.id = f.friend_id AND v.withdrawn_at IS NULL WHERE f.user_id = u.id)`;

/** 期間 [from, to]（日本時間の日付）と、新規登録の窓の始まり（ミリ秒）で、まとめて読む（1回の batch） */
export async function readDashboardRows(
  db: D1Database,
  q: { from: string; to: string; fromMs: number; windowStarts: readonly number[]; recentLimit: number; hostLimit: number },
): Promise<DashboardRows> {
  const stmts = [
    db.prepare(
      `SELECT COUNT(*) AS total,
         COALESCE(SUM(CASE WHEN u.withdrawn_at IS NULL THEN 1 ELSE 0 END), 0) AS active,
         COALESCE(SUM(CASE WHEN u.withdrawn_at IS NOT NULL THEN 1 ELSE 0 END), 0) AS withdrawn,
         COALESCE(SUM(CASE WHEN u.withdrawn_at IS NULL AND ${ACTIVE_FRIENDS_OF_U} > 0 THEN 1 ELSE 0 END), 0) AS withFriends,
         COALESCE(SUM(CASE WHEN u.withdrawn_at IS NULL AND u.first_friend_at IS NOT NULL THEN 1 ELSE 0 END), 0) AS everFriend
       FROM users u`,
    ),
    ...q.windowStarts.map((start) => db.prepare("SELECT COUNT(*) AS n FROM users WHERE created_at >= ?1").bind(start)),
    db
      .prepare("SELECT day, page, SUM(views) AS views FROM landing_daily_counts WHERE day BETWEEN ?1 AND ?2 GROUP BY day, page")
      .bind(q.from, q.to),
    db
      .prepare(
        `SELECT source, SUM(views) AS views FROM landing_daily_counts
         WHERE day BETWEEN ?1 AND ?2 AND page = 'landing' GROUP BY source ORDER BY views DESC, source`,
      )
      .bind(q.from, q.to),
    db
      .prepare(
        `SELECT host, SUM(views) AS views FROM landing_daily_counts
         WHERE day BETWEEN ?1 AND ?2 AND page = 'landing' AND source = 'other' GROUP BY host ORDER BY views DESC, host LIMIT ?3`,
      )
      .bind(q.from, q.to, q.hostLimit),
    db
      .prepare(
        `SELECT day, step, provider, detail, browser, SUM(count) AS count FROM login_funnel_daily_counts
         WHERE day BETWEEN ?1 AND ?2 AND step IN ('login_view', 'auth_start', 'callback_ok', 'callback_fail')
         GROUP BY day, step, provider, detail, browser`,
      )
      .bind(q.from, q.to),
    db
      .prepare("SELECT day, route, SUM(signups) AS signups FROM signup_daily_counts WHERE day BETWEEN ?1 AND ?2 GROUP BY day, route")
      .bind(q.from, q.to),
    db
      .prepare(`SELECT ${JST_DAY_OF_CREATED} AS day, COUNT(*) AS n FROM users u WHERE u.created_at >= ?1 GROUP BY day`)
      .bind(q.fromMs),
    db
      .prepare(
        `SELECT COALESCE(u.signup_src, 'unknown') AS src, COUNT(*) AS n FROM users u WHERE u.created_at >= ?1
         GROUP BY src ORDER BY n DESC, src`,
      )
      .bind(q.fromMs),
    db.prepare(`SELECT COALESCE(u.signup_src, 'unknown') AS src, COUNT(*) AS n FROM users u GROUP BY src ORDER BY n DESC, src`),
    db
      .prepare(
        `SELECT u.created_at AS createdAt, u.display_name AS displayName, ${ACTIVE_FRIENDS_OF_U} AS friends,
           u.signup_src AS signupSrc, CASE WHEN u.withdrawn_at IS NULL THEN 0 ELSE 1 END AS withdrawn
         FROM users u ORDER BY u.created_at DESC, u.id LIMIT ?1`,
      )
      .bind(q.recentLimit),
  ];
  const results = await db.batch<Record<string, unknown>>(stmts);
  const rows = <T>(i: number) => (results[i]?.results ?? []) as T[];
  const w = q.windowStarts.length;
  return {
    totals: rows<UserTotals>(0)[0] ?? { total: 0, active: 0, withdrawn: 0, withFriends: 0, everFriend: 0 },
    windows: q.windowStarts.map((_, i) => rows<{ n: number }>(1 + i)[0]?.n ?? 0),
    landing: rows<LandingRow>(1 + w),
    sources: rows<SourceRow>(2 + w),
    hosts: rows<HostRow>(3 + w),
    funnel: rows<FunnelRow>(4 + w),
    signupCounts: rows<SignupCountRow>(5 + w),
    usersByDay: rows<DayCount>(6 + w),
    srcInPeriod: rows<SrcRow>(7 + w),
    srcAllTime: rows<SrcRow>(8 + w),
    recent: rows<RecentUser>(9 + w),
  };
}
