// KPI「友達がいる新規」の判定（docs/specs/T-92-signup-src-first-friend.md 決めたこと5〜7。Issue #346 の C2）。純粋な関数だけ。
// 登録（users.created_at）から168時間（7日）の窓 [登録, +168時間) の中で、初めて友達ができた（users.first_friend_at）なら到達。
// 解除・ブロックのあとも到達のまま（first_friend_at は一度入れたら変えない）。人ごとに1回だけ数える。コホートは登録の日本時間の日付

export const KPI_WINDOW_MS = 168 * 60 * 60 * 1000;

/** 窓が閉じる時刻（この時刻ちょうどは窓の外） */
export const kpiWindowEnd = (createdAt: number) => createdAt + KPI_WINDOW_MS;

/** 到達したか：初めて友達ができた時刻が [登録, 登録 + 168時間) にある */
export const reachedFriendWithinWindow = (createdAt: number, firstFriendAt: number | null) =>
  firstFriendAt !== null && firstFriendAt >= createdAt && firstFriendAt < kpiWindowEnd(createdAt);

/** 窓が閉じたか（閉じる前の人は、到達していなくても「未到達」と決めない） */
export const windowClosed = (createdAt: number, now: number) => now >= kpiWindowEnd(createdAt);

/** 登録の日本時間の日付（コホートの日。YYYY-MM-DD） */
export const cohortDay = (createdAt: number) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Tokyo" }).format(new Date(createdAt));

export type KpiUser = { createdAt: number; firstFriendAt: number | null; signupSrc: string | null; withdrawn: boolean };
export type KpiRow = { day: string; src: string; signups: number; reached: number; pending: number };

/**
 * コホート（登録の日本時間の日付 × 来た元）ごとの数。退会した人は除く（決めたこと7）。
 * pending は窓がまだ閉じていない人の数（到達していればその時点で reached に入れる）。来た元が NULL は "unknown"
 */
export function cohortRows(users: readonly KpiUser[], now: number): KpiRow[] {
  const map = new Map<string, KpiRow>();
  for (const u of users) {
    if (u.withdrawn) continue;
    const day = cohortDay(u.createdAt);
    const src = u.signupSrc ?? "unknown";
    const key = `${day}\t${src}`;
    const row = map.get(key) ?? { day, src, signups: 0, reached: 0, pending: 0 };
    row.signups++;
    if (reachedFriendWithinWindow(u.createdAt, u.firstFriendAt)) row.reached++;
    else if (!windowClosed(u.createdAt, now)) row.pending++;
    map.set(key, row);
  }
  return [...map.values()].sort((a, b) => (a.day === b.day ? a.src.localeCompare(b.src) : a.day.localeCompare(b.day)));
}
