import { RETENTION } from "@kokohima/shared";
import { clientKeyOf } from "../../http/rateLimit";
import type { RateLimitGroup } from "../../http/rateLimitGroups";
import { logEvent } from "../../shared/log/log";
import { countsCutoffDay, isBot, jstDay, landingSource, type Page, type SignupRoute } from "../domain/landingSource";
import { funnelBrowser, type FunnelRow } from "../domain/loginFunnel";
import { addFunnelStep, addLandingView, addSignup, deleteCountsBefore } from "../infra/repository";

// 紹介のページ・暇つぶしガチャを開いた数と、登録した数（docs/specs/T-83-landing-source-count.md「振る舞い」）。
// 誰が開いたか・誰が登録したかは残さない。数えるのに失敗しても、ページの返事とログインは変えない

const errorName = (e: unknown) => (e instanceof Error ? e.name : "unknown");

/** 回数の上限のまとまりの名前（キーは `page_views:<IP>`） */
const PAGE_VIEWS_GROUP = "page_views" satisfies RateLimitGroup;

/** 数えるのに使うもの。rateLimit はキーを受け、上限の中なら true（呼ぶ側が RL_PUBLIC につなぐ） */
export type CountDeps = { db: D1Database; now: () => number; rateLimit: (key: string) => Promise<boolean> };

/**
 * ページを返したときに、来た元の種類ごと・日ごとの数を1つ増やす（「振る舞い 1.〜3.」）。
 * 呼ぶ側は、返事の状態が 200 のときだけ呼ぶ。GET だけを数え、ボット（決めたこと7）は数えない。
 * ログインの Cookie は見ない（紹介のページは呼ぶ側が Cookie のないときだけ呼ぶ。ガチャは Cookie によらない。決めたこと9）。
 * 足すのは ctx.waitUntil で、返事のあと（決めたこと8）。失敗は landing_count_failed。
 * 同じ IP からの数え過ぎは、足す前に既存の回数の上限（`page_views:<IP>`。RL_PUBLIC）で抑え、超えたら足さない。
 * IP は判定のキーにだけ使い、残さない。IP が読めないときは上限をかけない（http/rateLimit.ts と同じ）
 */
export function countPageView(
  page: Page,
  request: Request,
  deps: CountDeps,
  ctx: Pick<ExecutionContext, "waitUntil">,
): void {
  if (request.method !== "GET") return;
  if (isBot(request.headers.get("User-Agent"))) return;
  const { source, host } = landingSource(new URL(request.url), request.headers.get("Referer"));
  const day = jstDay(deps.now());
  ctx.waitUntil(
    (async () => {
      if (!(await withinPageViewsLimit(request, deps))) return;
      await addLandingView(deps.db, { day, page, source, host });
    })().catch((e: unknown) => {
      logEvent("landing_count_failed", { name: errorName(e) });
    }),
  );
}

/** 同じ IP の数え過ぎを `page_views:<IP>` の上限で抑える。IP が読めないときは上限をかけない（http/rateLimit.ts と同じ） */
async function withinPageViewsLimit(request: Request, deps: CountDeps): Promise<boolean> {
  const ip = request.headers.get("CF-Connecting-IP");
  const client = ip ? clientKeyOf(ip) : null;
  return client === null || deps.rateLimit(`${PAGE_VIEWS_GROUP}:${client}`);
}

/**
 * ログインの画面の表示・ログインの開始・戻ってきた結果を、日ごと・アプリ内ブラウザの種類ごとに1つ増やす（docs/specs/T-85-signup-funnel.md「振る舞い 1.〜3.」）。
 * 呼ぶ側は、数える段に当たったときだけ呼ぶ（login_view は GET の 200、auth_start は回数の上限を通り止めた方法でないとき）。
 * ボット（T-83 決めたこと7と同じ判定）は数えない。足すのは ctx.waitUntil で返事のあと（決めたこと4）。失敗は funnel_count_failed。
 * 同じ IP の数え過ぎを `page_views:<IP>` の上限で抑えるのはログイン画面の表示だけ。認証開始・コールバック結果は
 * ページ閲覧の上限に巻き込まれて落ちないよう抑えない（T-127 決めたこと4。認証開始には別の上限がある）。
 * 招待の段（docs/specs/T-128-invite-funnel.md）も同じ表に足す。受け口の画面の表示（invite_view）は画面の表示と同じく上限で抑え、
 * 招待のリンクを作った（invite_created）は作る経路の上限があるので抑えない。
 * User-Agent は種類を決めるのにだけ使い、残さない
 */
export function countFunnelStep(
  row: FunnelRow,
  request: Request,
  deps: CountDeps,
  ctx: Pick<ExecutionContext, "waitUntil">,
): void {
  const userAgent = request.headers.get("User-Agent");
  if (isBot(userAgent)) return;
  const day = jstDay(deps.now());
  const browser = funnelBrowser(userAgent);
  ctx.waitUntil(
    (async () => {
      if ((row.step === "login_view" || row.step === "invite_view") && !(await withinPageViewsLimit(request, deps))) return;
      await addFunnelStep(deps.db, { day, browser, ...row });
    })().catch((e: unknown) => {
      logEvent("funnel_count_failed", { name: errorName(e) });
    }),
  );
}

/** 新しい利用者を作ったときに、(日, 経路) の登録した数を1つ増やす（「振る舞い 4.」）。失敗してもログインは止めない（signup_count_failed） */
export async function countSignup(d1: D1Database, route: SignupRoute, now: number): Promise<void> {
  try {
    await addSignup(d1, jstDay(now), route);
  } catch (e) {
    logEvent("signup_count_failed", { name: errorName(e) });
  }
}

/** 日本時間で400日より前の日の行を、日ごとの数の表（T-83 の2つと T-85 の login_funnel_daily_counts）から消す（「振る舞い 5.」） */
export async function cleanupLandingCounts(d1: D1Database, now: number) {
  await deleteCountsBefore(d1, countsCutoffDay(now, RETENTION.landingCountsDays));
}
