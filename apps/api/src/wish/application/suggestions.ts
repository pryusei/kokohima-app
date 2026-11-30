import { RETENTION, RETENTION_UNIT_MS, type WishSuggestionCandidate } from "@kokohima/shared";
import type { AppDeps, Bindings } from "../../env";
import { getLoginSubject, getUserTimezone } from "../../identity/application/auth";
import { hmacTag } from "../../shared/crypto";
import {
  admission,
  localDayBounds,
  readSuggestConfig,
  remaining,
  retryAfterSeconds,
  reviewCandidates,
  utcDayStart,
} from "../domain/suggestion";
import { searchCandidates } from "../infra/claude";
import * as repo from "../infra/suggestionRepository";
import { logEvent } from "../../shared/log/log";

// 行きたいのAI提案（回数は docs/specs/T-29-wish-suggestion.md、中身は docs/specs/T-76-wish-connect-place.md）。本人がその場で待つ読み取りなので、API から Claude を直接呼ぶ（決めたこと5）

type Ctx = { env: Bindings; deps: AppDeps };

async function bounds(ctx: Ctx, viewerId: string) {
  const now = ctx.deps.now();
  const day = localDayBounds(now, await getUserTimezone(ctx.env, viewerId));
  return { b: { now, localStart: day.start, utcStart: utcDayStart(now) }, nextDay: day.end };
}

type Subject = { kind: "ok"; key: string } | { kind: "no_key" } | { kind: "no_identity" };

/**
 * 1人の上限を数える鍵（docs/specs/T-48-prelaunch-holes.md「振る舞い 1.」）。
 * HMAC-SHA256(LIMIT_KEY, provider:sub)。ログインの身元から作るので、退会してログインし直しても同じ値になる。
 * LIMIT_KEY がない・形が違うときは no_key（機能を止める）。値も鍵もログに出さない
 */
async function subjectOf(ctx: Ctx, viewerId: string): Promise<Subject> {
  const limitKey = ctx.env.LIMIT_KEY?.trim() ?? "";
  if (limitKey === "") return { kind: "no_key" };
  const login = await getLoginSubject(ctx.env, viewerId);
  if (login === null) return { kind: "no_identity" };
  try {
    return { kind: "ok", key: await hmacTag(limitKey, login, 32) };
  } catch {
    return { kind: "no_key" };
  }
}

/** 今日あと何回探せるか。設定（AI の鍵・LIMIT_KEY）がなければ limit 0（画面は「お店をつなぐ」を出さない） */
export async function quota(ctx: Ctx, viewerId: string) {
  const config = readSuggestConfig(ctx.env);
  if (!config) return { remaining: 0, limit: 0 };
  const subject = await subjectOf(ctx, viewerId);
  if (subject.kind === "no_key") return { remaining: 0, limit: 0 };
  // 身元がない（退会した）ときは、探せない人として0
  if (subject.kind === "no_identity") return { remaining: 0, limit: config.userDailyLimit };
  const { b } = await bounds(ctx, viewerId);
  const counts = await repo.countAttempts(ctx.env.DB, subject.key, b);
  return { remaining: remaining(counts, config), limit: config.userDailyLimit };
}

export type Emit = {
  progress: (stage: "searching" | "choosing") => Promise<void>;
  result: (candidates: WishSuggestionCandidate[]) => Promise<void>;
};

export type Started =
  | { kind: "unavailable" }
  | { kind: "in_flight" }
  | { kind: "rate_limited"; retryAfterSeconds: number }
  /** run：clientSignal は画面が閉じた・通信が切れたとき。全体の時間の上限はこの中でかける */
  | { kind: "ok"; run: (emit: Emit, clientSignal: AbortSignal) => Promise<void> };

type Input = { message: string; area: string | null };

/** 回数を数える行を足す。足せたら、Claude を呼んで結果を送る関数を返す（ストリームを開いてから呼ぶ） */
export async function startSuggestion(ctx: Ctx, viewerId: string, input: Input): Promise<Started> {
  const config = readSuggestConfig(ctx.env);
  if (!config) {
    logEvent("wish_suggest_config_invalid");
    return { kind: "unavailable" };
  }
  const subject = await subjectOf(ctx, viewerId);
  if (subject.kind === "no_key") {
    logEvent("wish_suggest_config_invalid");
    return { kind: "unavailable" };
  }
  const d1 = ctx.env.DB;
  const { b, nextDay } = await bounds(ctx, viewerId);
  // 身元がない（退会した）ときは、上限と同じ扱い
  if (subject.kind === "no_identity") return { kind: "rate_limited", retryAfterSeconds: retryAfterSeconds(b.now, nextDay) };
  const id = crypto.randomUUID();
  if (!(await repo.insertAttempt(d1, id, viewerId, subject.key, b, config))) {
    const why = admission(await repo.countAttempts(d1, subject.key, b), config);
    if (why.kind === "in_flight") return { kind: "in_flight" };
    if (why.kind === "global_limited") {
      logEvent("wish_suggest_global_limit");
      return { kind: "unavailable" };
    }
    // ok（同時に消えた・退会した）も、上限と同じ扱いにする
    return { kind: "rate_limited", retryAfterSeconds: retryAfterSeconds(b.now, nextDay) };
  }

  return {
    kind: "ok",
    run: async (emit, clientSignal) => {
      const startedAt = ctx.deps.now();
      const signal = AbortSignal.any([clientSignal, AbortSignal.timeout(ctx.deps.wishSuggest.timeoutMs)]);
      const result = await searchCandidates({
        apiKey: config.apiKey,
        model: config.model,
        fetch: ctx.deps.fetch,
        signal,
        message: input.message,
        area: input.area,
        onProgress: (stage) => void emit.progress(stage).catch(() => undefined),
      });
      const review = result.kind === "ok" ? reviewCandidates(result.output, result.searchUrls) : null;
      const candidates = review?.accepted ?? [];
      const outcome = result.kind === "failed" ? "failed" : candidates.length > 0 ? "found" : "empty";
      await repo.finishAttempt(d1, id, outcome, ctx.deps.now());
      // ログは結果の種類と数だけ。入力の言葉・候補・URL・応答の本文は出さない
      logEvent("wish_suggest_call", {
        outcome,
        reason: result.kind === "failed" ? result.reason : null,
        status: result.kind === "failed" ? result.status : null,
        stopReason: result.kind === "failed" ? result.stopReason : null,
        model: config.model,
        inputTokens: result.usage?.inputTokens ?? null,
        outputTokens: result.usage?.outputTokens ?? null,
        cacheReadTokens: result.usage?.cacheReadTokens ?? null,
        cacheWriteTokens: result.usage?.cacheWriteTokens ?? null,
        searches: result.usage?.searches ?? null,
        candidates: candidates.length,
        // 捨てた候補の数（理由ごと。URL・文は出さない）
        dropped: review?.dropped ?? null,
        fallback: result.usage?.fallbackUsed ? "used" : "none",
        ms: ctx.deps.now() - startedAt,
      });
      // 時間切れは0件の result で閉じる。画面が閉じたときは送らない
      if (!clientSignal.aborted) await emit.result(candidates);
    },
  };
}

/** 掃除（T-17）：UTC で3日前の日付より前の行を消す */
export const deleteOldAttempts = (d1: D1Database, now: number, limit: number) =>
  repo.deleteAttemptsBefore(
    d1,
    utcDayStart(now) - RETENTION.wishSuggestionAttemptsDaysBefore * RETENTION_UNIT_MS.day,
    limit,
  );

export const withdrawalPurgeStatements = (d1: D1Database, userId: string) => repo.withdrawalPurgeStatements(d1, userId);
