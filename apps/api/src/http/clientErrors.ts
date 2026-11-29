import { clientErrorReportSchema, type ClientErrorReport } from "@kokohima/shared";
import { Hono, type Context } from "hono";
import { createMiddleware } from "hono/factory";
import type { AppEnv } from "../env";
import { requireSameOrigin } from "../identity/middleware";
import { logEvent } from "../shared/log/log";
import { bodyLimit } from "./bodyLimit";
import { rateLimit, rateLimitedProblem } from "./rateLimit";
import { validationFailed } from "./validation";

// 画面のエラーの受け口（docs/specs/T-18-client-errors.md「API」）。ログに出すだけで、何も保存しない。
// 認証なしで受け、Authorization も読まない（ログに利用者を結びつけない）。処理の順番は固定：
// 同じオリジン → IP ごとの回数の上限 → 本文の上限 → Content-Type → 検証 → 全体の回数の上限 → ログ

/** 本文の上限（UTF-8 のバイト数） */
export const CLIENT_ERROR_MAX_BYTES = 1024;
/** client_error_dropped を出す間隔（1つの isolate の中で、この間に1行まで） */
export const CLIENT_ERROR_DROPPED_INTERVAL_MS = 60 * 1000;

/** isolate の中で、最後に client_error_dropped を出した時刻 */
let lastDroppedAt: number | null = null;

/** テストの間で isolate の中の状態を戻す */
export function resetClientErrorsState() {
  lastDroppedAt = null;
}

/** 判定できないときは、通さずに204で捨てる（落としても利用者に害がない。rate_limit_skipped は rateLimit が出す） */
const discard = (c: Context<AppEnv>) => c.body(null, 204);

const ipLimit = rateLimit({
  group: "client_errors",
  limiter: "RL_CLIENT_ERRORS_IP",
  by: "ip",
  quietWhenLimited: true,
  onUnavailable: discard,
});

const globalLimit = rateLimit({
  group: "client_errors",
  limiter: "RL_CLIENT_ERRORS_GLOBAL",
  by: "global",
  quietWhenLimited: true,
  onUnavailable: discard,
  onLimited: (c) => {
    // 本物の報告が落ちていることに運用者が気づけるように、60秒に1行まで
    const now = c.var.deps.now();
    if (lastDroppedAt === null || now - lastDroppedAt >= CLIENT_ERROR_DROPPED_INTERVAL_MS) {
      lastDroppedAt = now;
      logEvent("client_error_dropped");
    }
    return rateLimitedProblem(c);
  },
});

/** application/json（; charset=utf-8 などの引数は許す） */
const isJson = (value: string | undefined) => value?.split(";", 1)[0]?.trim().toLowerCase() === "application/json";

/** 検証を通った本文（要求ごと。全体の回数の上限の後ろで読む） */
const reports = new WeakMap<Context<AppEnv>, ClientErrorReport>();

/** 検証を通った本文を、全体の回数の上限の後ろに渡す（検証に落ちた要求は全体の枠を使わない） */
const validated = createMiddleware<AppEnv>(async (c, next) => {
  if (!isJson(c.req.header("Content-Type"))) return validationFailed(c, null);
  const body = clientErrorReportSchema.safeParse(await c.req.json().catch(() => undefined));
  if (!body.success) return validationFailed(c, body.error);
  reports.set(c, body.data);
  await next();
});

export function clientErrorRoutes() {
  const app = new Hono<AppEnv>();
  app.post(
    "/client-errors",
    requireSameOrigin,
    ipLimit,
    bodyLimit(CLIENT_ERROR_MAX_BYTES),
    validated,
    globalLimit,
    (c) => {
      const report = reports.get(c);
      if (!report) throw new Error("client error report is not validated");
      // 検証を通った4項目だけを出す（requestId・IP・User-Agent・利用者 ID は出さない）
      const { kind, name, route, appVersion } = report;
      logEvent("client_error", { kind, name, route, appVersion });
      return c.body(null, 204);
    },
  );
  return app;
}
