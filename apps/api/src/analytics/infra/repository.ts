import type { Page, SignupRoute, SourceAndHost } from "../domain/landingSource";
import type { FunnelBrowser, FunnelRow } from "../domain/loginFunnel";

// 日ごとの数の D1 アクセス（docs/specs/T-83-landing-source-count.md「データ」「振る舞い 3.」「4.」「5.」）。
// 足すのは ON CONFLICT で1つ増やすだけ。利用者に結び付く値は書かない

/** 日・ページごとに、ドメインを残す other の行の数の上限。超えた新しいドメインは host='' の行に寄せて数える（「振る舞い 3.」） */
export const OTHER_HOSTS_PER_DAY_PAGE = 100;

/**
 * (日, ページ, 来た元, ホスト) の開いた数を1つ増やす。ホストの行がまだなく、その日・そのページのドメインの行が上限に達していれば、
 * host='' の行に足す（1つの文で決める）
 */
export async function addLandingView(d1: D1Database, row: { day: string; page: Page } & SourceAndHost) {
  await d1
    .prepare(
      `INSERT INTO landing_daily_counts (day, page, source, host, views)
       SELECT ?1, ?2, ?3,
         CASE WHEN ?4 = ''
           OR EXISTS (SELECT 1 FROM landing_daily_counts WHERE day = ?1 AND page = ?2 AND source = ?3 AND host = ?4)
           OR (SELECT COUNT(*) FROM landing_daily_counts WHERE day = ?1 AND page = ?2 AND source = 'other' AND host <> '') < ?5
         THEN ?4 ELSE '' END,
         1
       WHERE true
       ON CONFLICT (day, page, source, host) DO UPDATE SET views = views + 1`,
    )
    .bind(row.day, row.page, row.source, row.host, OTHER_HOSTS_PER_DAY_PAGE)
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

/** (日, 段, ログインの方法, 中身, ブラウザ) の数を1つ増やす（docs/specs/T-85-signup-funnel.md「データ」） */
export async function addFunnelStep(d1: D1Database, row: { day: string; browser: FunnelBrowser } & FunnelRow) {
  await d1
    .prepare(
      `INSERT INTO login_funnel_daily_counts (day, step, provider, detail, browser, count) VALUES (?1, ?2, ?3, ?4, ?5, 1)
       ON CONFLICT (day, step, provider, detail, browser) DO UPDATE SET count = count + 1`,
    )
    .bind(row.day, row.step, row.provider, row.detail, row.browser)
    .run();
}

/** 日ごとの数の表（T-83 の2つと T-85 の1つ）から、day が beforeDay より前の行を消す */
export async function deleteCountsBefore(d1: D1Database, beforeDay: string) {
  await d1.batch([
    d1.prepare("DELETE FROM landing_daily_counts WHERE day < ?1").bind(beforeDay),
    d1.prepare("DELETE FROM signup_daily_counts WHERE day < ?1").bind(beforeDay),
    d1.prepare("DELETE FROM login_funnel_daily_counts WHERE day < ?1").bind(beforeDay),
  ]);
}
