import { RETENTION } from "@kokohima/shared";
import { logEvent } from "../../shared/log/log";
import { countsCutoffDay, isBot, jstDay, landingSource, type Page, type SignupRoute } from "../domain/landingSource";
import { addLandingView, addSignup, deleteCountsBefore } from "../infra/repository";

// 紹介のページ・暇つぶしガチャを開いた数と、登録した数（docs/specs/T-83-landing-source-count.md「振る舞い」）。
// 誰が開いたか・誰が登録したかは残さない。数えるのに失敗しても、ページの返事とログインは変えない

const errorName = (e: unknown) => (e instanceof Error ? e.name : "unknown");

/**
 * ページを返したときに、来た元の種類ごと・日ごとの数を1つ増やす（「振る舞い 1.〜3.」）。
 * 呼ぶ側は、返事の状態が 200 のときだけ呼ぶ。GET だけを数え、ボット（決めたこと7）は数えない。
 * ログインの Cookie は見ない（紹介のページは呼ぶ側が Cookie のないときだけ呼ぶ。ガチャは Cookie によらない。決めたこと9）。
 * 足すのは ctx.waitUntil で、返事のあと（決めたこと8）。失敗は landing_count_failed
 */
export function countPageView(
  page: Page,
  request: Request,
  deps: { db: D1Database; now: () => number },
  ctx: Pick<ExecutionContext, "waitUntil">,
): void {
  if (request.method !== "GET") return;
  if (isBot(request.headers.get("User-Agent"))) return;
  const { source, host } = landingSource(new URL(request.url), request.headers.get("Referer"));
  const day = jstDay(deps.now());
  ctx.waitUntil(
    addLandingView(deps.db, { day, page, source, host }).catch((e: unknown) => {
      logEvent("landing_count_failed", { name: errorName(e) });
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

/** 日本時間で400日より前の日の行を、2つの表から消す（「振る舞い 5.」） */
export async function cleanupLandingCounts(d1: D1Database, now: number) {
  await deleteCountsBefore(d1, countsCutoffDay(now, RETENTION.landingCountsDays));
}
