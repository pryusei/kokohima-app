import { periodDays, SIGNUP_WINDOWS, type AdminPeriod } from "../domain/period";
import { summarize, type Dashboard } from "../domain/summary";
import { readDashboardRows } from "../infra/queries";

// 管理画面の数を読む（docs/specs/T-118-admin-dashboard.md「振る舞い」）。読むだけ

/** 直近の登録の一覧に出す人数 */
export const RECENT_LIMIT = 30;
/** 「ほかのサイト」の内訳に出すドメインの数 */
export const HOST_LIMIT = 20;

export async function loadDashboard(db: D1Database, now: number, period: AdminPeriod): Promise<Dashboard & { days: string[] }> {
  const days = periodDays(now, period);
  const from = days[0] ?? "";
  const to = days[days.length - 1] ?? "";
  const rows = await readDashboardRows(db, {
    from,
    to,
    // 期間の初日の日本時間 0 時
    fromMs: Date.parse(`${from}T00:00:00+09:00`),
    windowStarts: SIGNUP_WINDOWS.map((w) => now - w.ms),
    recentLimit: RECENT_LIMIT,
    hostLimit: HOST_LIMIT,
  });
  return { ...summarize(rows, days, SIGNUP_WINDOWS.map((w) => w.label)), days };
}
