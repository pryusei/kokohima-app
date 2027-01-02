import type { Context } from "hono";
import type { AppEnv } from "../../env";
import { countFunnelStep, type CountDeps } from "../application/counts";
import type { FunnelRow } from "../domain/loginFunnel";

/**
 * API の経路から、段を返事のあとで1つ数える（docs/specs/T-85-signup-funnel.md「振る舞い 2.」「3.」、docs/specs/T-128-invite-funnel.md「振る舞い 2.」）。
 * 返事の形は変えない。ExecutionContext がない呼び出し（単体テストの一部）では数えない
 */
export function countStep(c: Context<AppEnv>, row: FunnelRow) {
  let executionCtx: Pick<ExecutionContext, "waitUntil">;
  try {
    executionCtx = c.executionCtx;
  } catch {
    return;
  }
  const deps: CountDeps = {
    db: c.env.DB,
    now: c.var.deps.now,
    rateLimit: (key) => c.var.deps.rateLimit(c.env, "RL_PUBLIC", key),
  };
  countFunnelStep(row, c.req.raw, deps, executionCtx);
}
