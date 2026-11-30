import type { Page, SignupRoute, SourceAndHost } from "../domain/landingSource";

// 日ごとの数の D1 アクセス（docs/specs/T-83-landing-source-count.md「データ」「振る舞い 3.」「4.」「5.」）。
// 足すのは ON CONFLICT で1つ増やすだけ。利用者に結び付く値は書かない

/** (日, ページ, 来た元, ホスト) の開いた数を1つ増やす */
export async function addLandingView(d1: D1Database, row: { day: string; page: Page } & SourceAndHost) {
  await d1
    .prepare(
      `INSERT INTO landing_daily_counts (day, page, source, host, views) VALUES (?1, ?2, ?3, ?4, 1)
       ON CONFLICT (day, page, source, host) DO UPDATE SET views = views + 1`,
    )
    .bind(row.day, row.page, row.source, row.host)
    .run();
}

/** (日, 経路) の登録した数を1つ増やす */
export async function addSignup(d1: D1Database, day: string, route: SignupRoute) {
  await d1
    .prepare(
      `INSERT INTO signup_daily_counts (day, route, signups) VALUES (?1, ?2, 1)
       ON CONFLICT (day, route) DO UPDATE SET signups = signups + 1`,
    )
    .bind(day, route)
    .run();
}

/** 2つの表から、day が beforeDay より前の行を消す */
export async function deleteCountsBefore(d1: D1Database, beforeDay: string) {
  await d1.batch([
    d1.prepare("DELETE FROM landing_daily_counts WHERE day < ?1").bind(beforeDay),
    d1.prepare("DELETE FROM signup_daily_counts WHERE day < ?1").bind(beforeDay),
  ]);
}
