import * as z from "zod";
import type { AppDeps, Bindings } from "../../env";
import { logEvent } from "../../shared/log/log";
import {
  isMorningDigestLate,
  MORNING_DIGEST_COUNTER,
  MORNING_DIGEST_SENT,
  morningDigestCount,
  morningDigestDayOf,
  morningDigestPayloadOf,
  nightWindowOf,
} from "../domain/morning-digest";
import * as repo from "../infra/repository";
import { notificationStartAt, pushToAll } from "./delivery";

// 夜のあいだのお知らせを、朝に1通まとめて知らせる（docs/specs/T-105-morning-digest.md）。
// 毎分の定期処理が、日本時間の7時台に対象の人を outbox（MorningDigestDue）に積み、consumer が数え直して1通だけプッシュで送る。
// メールには切り替えない。ログには結果だけを出す（利用者の ID・件数・日付は出さない）

type Ctx = { env: Bindings; deps: AppDeps };

/** 1回に積む人の数（outbox の行を書く batch 1つ分） */
export const MORNING_DIGEST_BATCH = 100;
/** 1回の実行で繰り返す回数の上限（1分に最大1000人。残りは7時台の次の実行で積む） */
export const MORNING_DIGEST_MAX_ROUNDS = 10;

/**
 * 日本時間の7時台なら、その日のまとめをまだ積んでいない対象の人を outbox に積む。ほかの時間は何もしない。
 * `NOTIFICATION_START_AT` が未設定なら積まない（お知らせを作らず、まとめの型も流さないため）。積んだ人の数
 */
export async function queueMorningDigests(ctx: Ctx) {
  if (notificationStartAt(ctx.env) === null) return 0;
  const now = ctx.deps.now();
  const day = morningDigestDayOf(now);
  const window = day === null ? null : nightWindowOf(day);
  if (day === null || window === null) return 0;
  let queued = 0;
  for (let round = 0; round < MORNING_DIGEST_MAX_ROUNDS; round++) {
    const users = await repo.morningDigestCandidates(ctx.env.DB, {
      day,
      ...window,
      counter: MORNING_DIGEST_COUNTER,
      limit: MORNING_DIGEST_BATCH,
    });
    if (users.length === 0) break;
    queued += await repo.queueMorningDigests(ctx.env.DB, {
      day,
      counter: MORNING_DIGEST_COUNTER,
      rows: users.map((userId) => ({ userId, id: crypto.randomUUID() })),
      now,
    });
    if (users.length < MORNING_DIGEST_BATCH) break;
  }
  return queued;
}

const payloadSchema = z.object({ userId: z.string().min(1), day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) });

const utf8 = new TextEncoder();

/**
 * まとめを1人に届ける（consumer）。届いた時点で数え直す：その日の範囲の、夜で鳴らさなかった未読のお知らせのうち、
 * いま止めていない種別のもの。0件・遅れて届いた（日本時間の正午を過ぎた）ときは送らない。
 * 使える購読がなければ何もしない（メールに切り替えない）。1日の数（T-07 の上限）には数えない。
 * 送ったら、その日の送り終えた印を入れ、同じ人・同じ日のまとめがもう一度届いても送らない
 */
export async function deliverMorningDigest(ctx: Ctx, rawPayload: unknown) {
  const { userId, day } = payloadSchema.parse(rawPayload);
  const window = nightWindowOf(day);
  if (window === null || isMorningDigestLate(day, ctx.deps.now())) {
    logEvent("notification_morning_digest", { outcome: "late" });
    return;
  }
  // 送り終えていれば何もしない（同じ行が Queue でもう一度届いたとき。ふつうのお知らせの delivered_at と同じ）
  if (await repo.hasDailyMark(ctx.env.DB, userId, day, MORNING_DIGEST_SENT)) {
    logEvent("notification_morning_digest", { outcome: "duplicate" });
    return;
  }
  const [rows, prefs] = await Promise.all([
    repo.nightUnreadCounts(ctx.env.DB, userId, window.from, window.to),
    repo.getPreferences(ctx.env.DB, userId),
  ]);
  const count = morningDigestCount(rows, prefs);
  if (count === 0) {
    logEvent("notification_morning_digest", { outcome: "nothing" });
    return;
  }
  const plaintext = utf8.encode(morningDigestPayloadOf(day, count));
  const outcome = await pushToAll(ctx, userId, "morning_digest", plaintext);
  if (outcome === "sent") await repo.putDailyMark(ctx.env.DB, userId, day, MORNING_DIGEST_SENT);
  logEvent("notification_morning_digest", { outcome: outcome === "sent" ? "sent" : "no_push" });
}
