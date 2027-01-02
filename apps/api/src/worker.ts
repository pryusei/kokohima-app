import { isSpaPath } from "@kokohima/shared";
import { countFunnelStep, countPageView, type CountDeps } from "./analytics/application/counts";
import { inviteViewKind, loginFrom } from "./analytics/domain/loginFunnel";
import {
  loginHrefWithSignupSrc,
  signupSrcFromCookieHeader,
  signupSrcFromReferer,
  signupSrcFromUrl,
  signupSrcSetCookie,
  type SignupSrc,
} from "./analytics/domain/signupSrc";
import { adminResponse } from "./admin/http/handler";
import { isAdminPath } from "./admin/domain/access";
import { accessJwks, createApp, defaultDeps } from "./app";
import { DORMANCY_BATCH, markDormantConnections, wakeDormantConnections } from "./calendar/application/dormancy";
import { assignSyncs } from "./calendar/application/sync";
import type { AppDeps, Bindings, JobMessage } from "./env";
import { APPLE_APP_SITE_ASSOCIATION_PATH, appleAppSiteAssociation } from "./http/appleAppSiteAssociation";
import { fetchGachaResult, GACHA_TOP_PATH, isGachaResultPath } from "./http/gacha";
import { isApiPath, withApiHeaders, withPageHeaders } from "./http/securityHeaders";
import { withSharePreview } from "./http/sharePreview";
import { REFRESH_COOKIE_NAME } from "./identity/cookies";
import { queueMeetupReminders } from "./invitation/application/meetupReminders";
import { handleBatch } from "./jobs/consumer";
import { cleanupExpired, dispatchOutbox, recordCronRun, runCappedStep, runStep } from "./jobs/dispatch";
import { queueMorningDigests } from "./notification/application/morningDigest";
import {
  cleanupDeadSessionSubscriptions,
  PUSH_SUBSCRIPTION_CLEANUP_BATCH,
} from "./notification/application/subscriptions";

// Worker の入口（fetch・scheduled・queue）。本番とE2Eで共有する。E2E用の経路はここに足さない

export const CRON_OUTBOX = "* * * * *";
export const CRON_CALENDAR_SYNC = "*/15 * * * *";

/** 各処理は独立させ、1つが失敗しても後の処理は走る。失敗は cron_step_failed のログに出す（docs/specs/T-12-data-growth.md） */
export async function runScheduled(cron: string, env: Bindings, deps: AppDeps) {
  const ctx = { env, deps };
  if (cron === CRON_CALENDAR_SYNC) {
    // 休眠にした行を同じ実行で割り当てないよう、割り当ての前に（docs/specs/T-17-retention.md「8.」「9.」）
    await runCappedStep("mark_dormant_connections", DORMANCY_BATCH, () => markDormantConnections(ctx));
    await runCappedStep("wake_dormant_connections", DORMANCY_BATCH, () => wakeDormantConnections(ctx));
    await runCappedStep("cleanup_push_subscriptions", PUSH_SUBSCRIPTION_CLEANUP_BATCH, () =>
      cleanupDeadSessionSubscriptions(ctx),
    );
    await runStep("assign_syncs", () => assignSyncs(ctx));
    // 途中の処理が失敗していても、定期処理が動いたことは記録する（停止は /api/v1/health/ready で外から見る。T-13）
    await runStep("heartbeat", () => recordCronRun(env.DB, "calendar_sync", deps.now()));
    return;
  }
  // 日本時間の7時台だけ、夜のあいだのお知らせのまとめを outbox に積む。同じ実行で流すよう、outbox を流す前に（docs/specs/T-105-morning-digest.md）
  await runStep("queue_morning_digests", () => queueMorningDigests(ctx));
  await runStep("dispatch_outbox", () => dispatchOutbox(ctx));
  // 会う前日・当日の知らせを outbox に積む。積んだ行は次の実行（1分後）で流す（docs/specs/T-110-meetup-reminder.md）
  await runStep("queue_meetup_reminders", () => queueMeetupReminders(ctx));
  await cleanupExpired(ctx);
  await runStep("heartbeat", () => recordCronRun(env.DB, "minutely", deps.now()));
}

/** 紹介のページ（apps/web/landing.html）。`html_handling` の既定で `/landing.html` は `/landing` へリダイレクトされるので、`/landing` で取る */
export const LANDING_PATH = "/landing";

/** 要求に、値が空でない更新用トークンの Cookie があるか。値は確かめない（D1 を読まない。docs/specs/T-44-landing.md「1.」） */
export function hasRefreshCookie(request: Request): boolean {
  const header = request.headers.get("Cookie");
  if (!header) return false;
  return header.split(";").some((part) => {
    const eq = part.indexOf("=");
    return eq > 0 && part.slice(0, eq).trim() === REFRESH_COOKIE_NAME && part.slice(eq + 1).trim() !== "";
  });
}

/**
 * `/` の応答：ログインの Cookie があれば SPA（index.html）、なければ紹介のページ。どちらにも Vary: Cookie を足す（もとの Vary は残す）。
 * 紹介のページを 200 で返したときだけ、来た元ごと・日ごとの数を返事のあとで1つ増やす（docs/specs/T-83-landing-source-count.md「振る舞い 1.」）
 */
async function fetchHome(
  request: Request,
  assets: Fetcher,
  count: CountDeps,
  ctx: ExecutionContext,
): Promise<Response> {
  const landing = !hasRefreshCookie(request);
  // 引き継ぐ来た元があるときは、アセットを条件なしで取る（304 だと、リンクの書き換えも Cookie を置くこともできない。決めたこと2の4）
  const carried = landing ? signupSrcToCarry(request) : null;
  let target = request;
  if (landing) {
    const url = new URL(request.url);
    url.pathname = LANDING_PATH;
    target = new Request(url, carried ? unconditional(request) : request);
  }
  const res = withPageHeaders("/", await assets.fetch(target));
  res.headers.append("Vary", "Cookie");
  if (landing && res.status === 200) {
    countPageView("landing", request, count, ctx);
    // 登録の来た元を、ログインをはさんでも失わないよう、短い Cookie に載せる（決めた種類の `?src=` だけ。
    // すでに来た元の Cookie があれば上書きしない＝ファーストタッチ。docs/specs/T-92-signup-src-first-friend.md 決めたこと2）
    setSignupSrcCookie(request, res);
    // アプリ内ブラウザから外のブラウザで開き直しても来た元が残るよう、ログインのリンクにも載せる（決めたこと2の4。Issue #409）
    if (carried) return withSignupSrcOnLoginLinks(res, carried);
  }
  return res;
}

/**
 * 引き継ぐ来た元：決めた種類の来た元の Cookie があればその値（ファーストタッチ）、なければ決めた種類の `?src=`、
 * それもなければ Referer のホストから決めた種類（T-127 決めたこと2）。どれもなければ null
 */
function signupSrcToCarry(request: Request): SignupSrc | null {
  return (
    signupSrcFromCookieHeader(request.headers.get("Cookie")) ??
    signupSrcFromUrl(new URL(request.url)) ??
    signupSrcFromReferer(request.headers.get("Referer"))
  );
}

/** 来た元の Cookie を新しく置くか（置く来た元があり、決めた種類の来た元の Cookie がまだない） */
function needsSignupSrcCookie(request: Request): boolean {
  return signupSrcFromCookieHeader(request.headers.get("Cookie")) === null && signupSrcToCarry(request) !== null;
}

/** 条件付きの見出し（If-None-Match・If-Modified-Since）を外した要求。アセットが 304 を返さず、いつも本文を返すように */
function unconditional(request: Request): Request {
  const headers = new Headers(request.headers);
  headers.delete("If-None-Match");
  headers.delete("If-Modified-Since");
  return new Request(request, { headers });
}

/** 来た元の Cookie を置く（置く来た元があり、決めた種類の Cookie がまだないときだけ。上書きしない） */
function setSignupSrcCookie(request: Request, res: Response): void {
  const src = needsSignupSrcCookie(request) ? signupSrcToCarry(request) : null;
  if (src) res.headers.append("Set-Cookie", signupSrcSetCookie(src));
}

/** 紹介のページの `/login` へのリンクに `src=<来た元>` を足す（紹介のページは JavaScript なしのまま。T-44） */
function withSignupSrcOnLoginLinks(res: Response, src: SignupSrc): Response {
  if (!(res.headers.get("Content-Type") ?? "").includes("text/html")) return res;
  // 書き換えた本文は元のアセットと違うので、元の ETag・Last-Modified を使わない（次の再検証で書き換える前の本文を使わせない）
  res.headers.delete("ETag");
  res.headers.delete("Last-Modified");
  return new HTMLRewriter()
    .on('a[href^="/login"]', {
      element(el) {
        const href = el.getAttribute("href");
        if (href !== null) el.setAttribute("href", loginHrefWithSignupSrc(href, src));
      },
    })
    .transform(res);
}

/**
 * 入口（ログインの画面 `/login?src=…`・暇つぶしガチャ `/gacha?src=…`・`/gacha/r/<番号>?src=…`）でも来た元の Cookie を置く（ログインしていない人の GET の 200 だけ）。
 * ログインの画面：アプリ内ブラウザから外のブラウザで開き直したときは、紹介のページで置いた Cookie がないので、URL の来た元から置き直す（決めたこと2の4。Issue #409）。
 * ガチャ：ガチャから紹介のページ（`/?src=gacha`）に進んでも、ファーストタッチで最初の来た元を残す（docs/specs/T-125-signup-src-fix.md 決めたこと3）
 */
function withEntrySignupSrc(res: Response, request: Request): Response {
  if (res.status === 200 && entryNeedsSignupSrcCookie(request)) setSignupSrcCookie(request, res);
  return res;
}

/** 入口で来た元の Cookie を置く要求か（ログインしていない人の GET で、置く来た元があり、まだ置いていない） */
const entryNeedsSignupSrcCookie = (request: Request) =>
  request.method === "GET" && !hasRefreshCookie(request) && needsSignupSrcCookie(request);

/** 来た元の Cookie を置くときは、アセットを条件なしで取る（304 だと Cookie を置けない。T-92 決めたこと2の4） */
const entryAssetRequest = (request: Request) => (entryNeedsSignupSrcCookie(request) ? unconditional(request) : request);

/** ガチャのページを 200 で返したときだけ、page='gacha' で数える（ない番号のリダイレクトは数えない。T-83 決めたこと9・T-86 決めたこと8） */
function countGacha(res: Response, request: Request, count: CountDeps, ctx: ExecutionContext): Response {
  if (res.status === 200) countPageView("gacha", request, count, ctx);
  return res;
}

/** 404 のページ（apps/web/notfound.html。`html_handling` の既定で `/notfound` で取る。docs/specs/T-87-seo-basics.md 決めたこと4） */
export const NOT_FOUND_PAGE_PATH = "/notfound";

/** プライバシー ポリシーと利用規約（apps/web/legal/prerender.tsx が出す静的HTML。docs/specs/T-122-legal-static-pages.md 決めたこと5）。
 * JS なしでも本文が読めるよう、SPA の入口ではなく静的アセットをそのまま返す */
export const LEGAL_PAGE_PATHS = ["/privacy", "/terms"] as const;

/**
 * 404 と「ページが見つかりません」のページ（docs/specs/T-87-seo-basics.md 決めたこと3・4）。本文は固定で、要求のパス・クエリを入れない。
 * 条件付きの要求にしない（304 にせず、いつも 404 の本文）。HEAD は本文なし。数えない
 */
async function notFound(request: Request, assets: Fetcher): Promise<Response> {
  const url = new URL(request.url);
  url.pathname = NOT_FOUND_PAGE_PATH;
  url.search = "";
  const page = await assets.fetch(new Request(url, { method: request.method }));
  return new Response(request.method === "HEAD" ? null : page.body, {
    status: 404,
    headers: { "Content-Type": page.headers.get("Content-Type") ?? "text/html; charset=utf-8" },
  });
}

/** SPA の経路は、パスを `/` に置き換えて index.html を取る（静的アセットは、ないファイルを index.html で埋めない。T-87 決めたこと3） */
function spaRequest(request: Request): Request {
  const url = new URL(request.url);
  url.pathname = "/";
  return new Request(url, request);
}

/** ログインの画面（SPA の /login） */
const LOGIN_PATH = "/login";

/**
 * ログインの画面を GET の 200 で返したときだけ、login_view を `from` ごとに1つ増やす（docs/specs/T-85-signup-funnel.md「振る舞い 1.」）。
 * HEAD・304 は数えない。ログイン済みかどうかは見ない
 */
function countLoginView(res: Response, request: Request, count: CountDeps, ctx: ExecutionContext): Response {
  // ログインに失敗して戻ってきた画面（?error=）は、ログインの画面を開いた数に入れない（T-85「振る舞い 1.」）
  if (request.method === "GET" && res.status === 200 && !new URL(request.url).searchParams.has("error")) {
    countFunnelStep({ step: "login_view", provider: "", detail: loginFrom(new URL(request.url)) }, request, count, ctx);
  }
  return res;
}

/**
 * リンクの受け口（/invite・/group・/ring・/kokodou）を GET の 200 で返したときだけ、invite_view を種類ごとに1つ増やす
 * （docs/specs/T-128-invite-funnel.md「振る舞い 1.」）。リンクの鍵（#のあと）は届かないので、どのリンクか・ログイン済みかは見ない
 */
function countInviteView(res: Response, request: Request, pathname: string, count: CountDeps, ctx: ExecutionContext): Response {
  const kind = inviteViewKind(pathname);
  if (kind && request.method === "GET" && res.status === 200) {
    countFunnelStep({ step: "invite_view", provider: "", detail: kind }, request, count, ctx);
  }
  return res;
}

/**
 * 要求の振り分け（docs/specs/T-12-release.md「振り分け」）。`/api/` は API、それ以外は画面の静的アセット（ASSETS があるとき）。
 * ASSETS がない環境（ローカル・E2E・単体テスト）は、今までどおりすべて API のアプリが受ける。どの応答にもセキュリティのヘッダーを付ける。
 * `/` だけは、ログインの Cookie の有無で紹介のページと SPA に分ける（docs/specs/T-44-landing.md「1.」）。deps は数えるときの時計と回数の上限（T-83）
 */
export async function routeRequest(
  app: { fetch: (req: Request, env: Bindings, ctx: ExecutionContext) => Response | Promise<Response> },
  request: Request,
  env: Bindings,
  ctx: ExecutionContext,
  deps: Pick<AppDeps, "now" | "rateLimit"> & Partial<Pick<AppDeps, "accessJwks">> = defaultDeps(),
): Promise<Response> {
  const { pathname } = new URL(request.url);
  // 管理画面（docs/specs/T-118-admin-dashboard.md）。Access の JWT とメールアドレスが通ったときだけ返し、
  // 通らなければ下の振り分けに進む（ないパスと同じ 404 になる）。ASSETS の有無によらない
  if (isAdminPath(pathname)) {
    const admin = await adminResponse(request, env, { now: deps.now, accessJwks: deps.accessJwks ?? accessJwks });
    if (admin) return admin;
  }
  // iOS のアプリの Universal Links（docs/specs/T-72-ios-app.md「API」）。ASSETS の有無によらず、静的アセットより先に返す
  if (pathname === APPLE_APP_SITE_ASSOCIATION_PATH) return appleAppSiteAssociation(request.method, env.APPLE_TEAM_ID);
  if (isApiPath(pathname) || !env.ASSETS) return withApiHeaders(await app.fetch(request, env, ctx));
  if (request.method !== "GET" && request.method !== "HEAD") {
    return withPageHeaders(pathname, new Response(null, { status: 405, headers: { Allow: "GET, HEAD" } }));
  }
  const count: CountDeps = {
    db: env.DB,
    now: deps.now,
    // 判定できない（unavailable）ときは数える側に倒す（http/rateLimit.ts の既定と同じ。T-18）
    rateLimit: async (key) => (await deps.rateLimit(env, "RL_PUBLIC", key)) !== "limited",
  };
  if (pathname === "/") return fetchHome(request, env.ASSETS, count, ctx);
  // 暇つぶしガチャの結果のページ：データにある番号だけ。ほかは /gacha へリダイレクト（docs/specs/T-84-gacha.md「振る舞い 5.」・T-86 決めたこと8）
  // 返したページ（/gacha と番号の正しい /gacha/r/<番号>）は、ログインの Cookie によらず数える（docs/specs/T-83-landing-source-count.md 決めたこと9）
  // ガチャも来た元の入口（?src= の Cookie を置く。docs/specs/T-125-signup-src-fix.md 決めたこと3）
  if (isGachaResultPath(pathname)) {
    const page = withPageHeaders(pathname, await fetchGachaResult(entryAssetRequest(request), env.ASSETS));
    return countGacha(withEntrySignupSrc(page, request), request, count, ctx);
  }
  if (pathname === GACHA_TOP_PATH) {
    const page = withPageHeaders(pathname, await env.ASSETS.fetch(entryAssetRequest(request)));
    return countGacha(withEntrySignupSrc(page, request), request, count, ctx);
  }
  if ((LEGAL_PAGE_PATHS as readonly string[]).includes(pathname))
    return withPageHeaders(pathname, await env.ASSETS.fetch(request));
  if (pathname === LOGIN_PATH) {
    const page = withEntrySignupSrc(withPageHeaders(pathname, await env.ASSETS.fetch(spaRequest(entryAssetRequest(request)))), request);
    return countLoginView(page, request, count, ctx);
  }
  // SPA の経路は index.html。ほかは静的なファイルか、なければ 404 のページ（ソフト404にしない。docs/specs/T-87-seo-basics.md 決めたこと3）
  // リンクの受け口（/invite・/group・/ring・/kokodou）は、貼ったときのカード（OGP）を足す（docs/specs/T-94-invite-share-preview.md 決めたこと1）
  if (isSpaPath(pathname)) {
    const page = withPageHeaders(pathname, withSharePreview(pathname, await env.ASSETS.fetch(spaRequest(request))));
    return countInviteView(page, request, pathname, count, ctx);
  }
  if (pathname === NOT_FOUND_PAGE_PATH) return withPageHeaders(pathname, await notFound(request, env.ASSETS));
  const res = await env.ASSETS.fetch(request);
  if (res.status === 404) return withPageHeaders(pathname, await notFound(request, env.ASSETS));
  return withPageHeaders(pathname, res);
}

export function createWorker(overrides: Partial<AppDeps> = {}) {
  const deps: AppDeps = { ...defaultDeps(), ...overrides };
  const app = createApp(deps);
  return {
    app,
    deps,
    handler: {
      fetch: (request, env, ctx) => routeRequest(app, request, env, ctx, deps),
      scheduled: async (event, env, ctx) => {
        ctx.waitUntil(runScheduled(event.cron, env, deps));
      },
      queue: async (batch, env) => {
        await handleBatch({ env, deps }, batch);
      },
    } satisfies ExportedHandler<Bindings, JobMessage>,
  };
}
