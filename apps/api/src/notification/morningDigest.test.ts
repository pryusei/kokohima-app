import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createHarness } from "../../test/identity-harness";
import { fullScans, queryPlan, recordingD1 } from "../../test/query-plan";
import { makeUsers, type User } from "../../test/users";
import { decryptWebPush, newBrowserKeys, type BrowserKeys } from "../../test/webpush-decrypt";
import { handleJob } from "../jobs/consumer";
import { PERSONAL_OUTBOX_TYPES } from "../identity/infra/repository";
import { CRON_OUTBOX, runScheduled } from "../worker";
import type { OutboxType } from "../shared/outbox/types";
import { deliverMorningDigest, MORNING_DIGEST_BATCH, queueMorningDigests } from "./application/morningDigest";
import { MORNING_DIGEST_COUNTER } from "./domain/morning-digest";
import { ENCRYPTED_LENGTH } from "./infra/webpush-encryption";
import * as repo from "./infra/repository";

// T-105 夜のあいだのお知らせを、朝に1通まとめて知らせる（docs/specs/T-105-morning-digest.md「テスト計画」）。
// 時計は 2026-10-10T00:00:00Z（東京は 10月10日 9:00）。夜は 10/10 13:00Z（22:00）〜 10/10 22:00Z（10月11日 7:00）

let h: Awaited<ReturnType<typeof createHarness>>;
let u: ReturnType<typeof makeUsers>;
let logs: string[];

beforeEach(async () => {
  h = await createHarness();
  u = makeUsers(h);
  // このファイルの中ではストレージが共有されるので、前のテストの夜のお知らせが次のテストのまとめに入らないようにする
  await env.DB.batch([
    env.DB.prepare("DELETE FROM notification_daily_counts WHERE user_id = ''"),
    env.DB.prepare("DELETE FROM notifications WHERE outcome = 'night'"),
  ]);
  logs = [];
  for (const level of ["log", "warn", "error"] as const) {
    vi.spyOn(console, level).mockImplementation((line: unknown) => {
      logs.push(String(line));
    });
  }
});

afterEach(() => {
  vi.restoreAllMocks();
});

const DAY = "2026-10-11";
/** 東京 10月10日 14:00（昼） */
const NOON = "2026-10-10T05:00:00Z";
/** 東京 10月10日 23:00・10月11日 5:00（夜） */
const NIGHT = ["2026-10-10T14:00:00Z", "2026-10-10T20:00:00Z", "2026-10-10T21:00:00Z"] as const;
/** 東京 10月11日 7:00 */
const MORNING = "2026-10-10T22:00:00Z";

async function person(name: string) {
  const who = await u.user(name);
  await env.DB.prepare("UPDATE users SET email = ?2 WHERE id = ?1").bind(who.id, `${who.id}@mail.test`).run();
  return who;
}
const mailsTo = (who: User) => h.delivery.state.mails.filter((m) => m.to.includes(`${who.id}@mail.test`));

/** 誘いの outbox の行を、時計を at にして流し、お知らせを届ける */
async function flushAt(at: string, idPart: string) {
  h.clock.now = Date.parse(at);
  const { results } = await env.DB.prepare(
    "SELECT id, type, payload FROM outbox WHERE payload LIKE ?1 AND processed_at IS NULL ORDER BY created_at, rowid",
  )
    .bind(`%${idPart}%`)
    .all<{ id: string; type: OutboxType; payload: string }>();
  for (const r of results) {
    await handleJob(h.ctx, { kind: "outbox", id: r.id, type: r.type, payload: r.payload });
    await env.DB.prepare("UPDATE outbox SET processed_at = ?2 WHERE id = ?1").bind(r.id, h.clock.now).run();
  }
  while (h.jobs.length > 0) {
    const job = h.jobs.shift();
    if (job?.kind === "notification_deliver") await handleJob(h.ctx, job);
  }
}

async function friends(...names: string[]) {
  const a = await person("あき");
  const others = [];
  for (const name of names) {
    const who = await person(name);
    await u.befriend(a, who);
    await flushAt(new Date(h.clock.now).toISOString(), a.id);
    others.push(who);
  }
  h.delivery.state.mails.length = 0;
  h.delivery.state.pushes.length = 0;
  return { a, others };
}

const endpointFor = () => `https://fcm.googleapis.com/fcm/send/${crypto.randomUUID()}`;
async function subscribe(who: User) {
  const keys = await newBrowserKeys();
  const endpoint = endpointFor();
  const res = await u.call("POST", "/api/v1/push/subscriptions", { token: who.token, body: { endpoint, keys: keys.json } });
  expect(res.status).toBe(204);
  return { endpoint, keys };
}

let slot = 0;
/** 誘いを今の時計で作る（アクセストークンの期限を越えないように）。届けるのは flushAt で */
async function invite(from: User, to: User) {
  slot += 1;
  const startsAt = new Date(Date.parse("2026-10-12T00:00:00Z") + slot * 2 * 60 * 60 * 1000).toISOString();
  const endsAt = new Date(Date.parse(startsAt) + 60 * 60 * 1000).toISOString();
  const res = await u.call("POST", "/api/v1/direct-invites", {
    token: from.token,
    body: { recipientId: to.id, startsAt, endsAt, message: "ひみつのひとこと", area: "しぶや" },
  });
  expect(res.status).toBe(201);
  return ((await res.json()) as { id: string }).id;
}

/**
 * 誘いを全部いまの時計で作ってから（アクセストークンの期限を越えないように）、それぞれ時計を at にして届ける。
 * 届けたお知らせ（ID と結果）を同じ順で返す
 */
async function invitesAt(list: [from: User, to: User, at: string][]) {
  const ids = [];
  for (const [from, to] of list) ids.push(await invite(from, to));
  const rows = [];
  for (const [i, [, to, at]] of list.entries()) {
    await flushAt(at, ids[i]!);
    const row = await env.DB.prepare("SELECT id, outcome FROM notifications WHERE user_id = ?1 AND subject_id = ?2")
      .bind(to.id, ids[i])
      .first<{ id: string; outcome: string }>();
    rows.push(row!);
  }
  return rows;
}

/** 毎分の定期処理を at に回し、Queue に流れた朝のまとめを consumer で処理する */
async function cronAt(at: string) {
  h.clock.now = Date.parse(at);
  h.jobs.length = 0;
  await runScheduled(CRON_OUTBOX, h.bindings, h.deps);
  for (const job of h.jobs.splice(0)) {
    if (job.kind === "outbox" && job.type === "MorningDigestDue") await handleJob(h.ctx, job, 1);
  }
}

async function pushesTo(endpoint: string, keys: BrowserKeys) {
  const pushes = h.delivery.state.pushes.filter((p) => p.url === endpoint);
  return Promise.all(
    pushes.map(async (p) => {
      expect(p.body?.byteLength).toBe(ENCRYPTED_LENGTH);
      return JSON.parse(await decryptWebPush(p.body as Uint8Array, keys)) as Record<string, unknown>;
    }),
  );
}

const digestRowsOf = async (who: User) =>
  (
    await env.DB.prepare(
      "SELECT payload FROM outbox WHERE type = 'MorningDigestDue' AND json_extract(payload, '$.userId') = ?1",
    )
      .bind(who.id)
      .all<{ payload: string }>()
  ).results.map((r) => JSON.parse(r.payload) as Record<string, unknown>);

const digestLogs = () =>
  logs.flatMap((l) => {
    try {
      const o = JSON.parse(l) as { event?: string };
      return o.event === "notification_morning_digest" ? [o] : [];
    } catch {
      return [];
    }
  });

describe("朝のまとめ", () => {
  it("夜に鳴らさなかった未読があれば、7時に1通だけ件数を送る。昼のお知らせは数えない。名前・日時・ひとことは出さない", async () => {
    const { a, others } = await friends("べに");
    const b = others[0]!;
    const { endpoint, keys } = await subscribe(b);
    const rows = await invitesAt([
      [a, b, NOON],
      [a, b, NIGHT[0]],
      [a, b, NIGHT[1]],
    ]);
    expect(rows.map((r) => r.outcome)).toEqual(["sent", "night", "night"]);
    expect(await pushesTo(endpoint, keys)).toHaveLength(1);

    await cronAt(MORNING);
    const pushes = await pushesTo(endpoint, keys);
    expect(pushes).toHaveLength(2);
    expect(pushes[1]).toEqual({ v: 1, id: `digest-${DAY}`, body: "夜のあいだに、お知らせが2件あります" });
    expect(JSON.stringify(pushes[1])).not.toMatch(/あき|ひみつ|しぶや|10月/);
    // メールには切り替えない
    expect(mailsTo(b)).toHaveLength(0);
    expect(await digestRowsOf(b)).toEqual([{ userId: b.id, day: DAY }]);
  });

  it("2回目以降の7時台の実行・次の日の実行では、二重に送らない", async () => {
    const { a, others } = await friends("べに");
    const b = others[0]!;
    const { endpoint, keys } = await subscribe(b);
    await invitesAt([[a, b, NIGHT[0]]]);
    await cronAt(MORNING);
    await cronAt("2026-10-10T22:01:00Z");
    await cronAt("2026-10-10T22:59:00Z");
    expect(await pushesTo(endpoint, keys)).toHaveLength(1);
    expect(await digestRowsOf(b)).toHaveLength(1);
    // 次の日の朝：前の夜の分はもう数えない（新しい夜のお知らせがない）
    await cronAt("2026-10-11T22:00:00Z");
    expect(await pushesTo(endpoint, keys)).toHaveLength(1);
  });

  it("7時より前と8時からは積まない（7時台だけ）", async () => {
    const { a, others } = await friends("べに");
    const b = others[0]!;
    const { endpoint, keys } = await subscribe(b);
    await invitesAt([[a, b, NIGHT[0]]]);
    await cronAt("2026-10-10T21:59:00Z");
    await cronAt("2026-10-10T23:00:00Z");
    expect(await pushesTo(endpoint, keys)).toHaveLength(0);
    expect(await digestRowsOf(b)).toHaveLength(0);
  });

  it("朝までに読んだ分は数えない。全部読んでいれば送らない", async () => {
    const { a, others } = await friends("べに", "しの");
    const [b, c] = [others[0]!, others[1]!];
    const sb = await subscribe(b);
    const sc = await subscribe(c);
    const [b1, , , c1] = await invitesAt([
      [a, b, NIGHT[0]],
      [a, b, NIGHT[1]],
      [a, b, NIGHT[2]],
      [a, c, NIGHT[0]],
    ]);
    // b は夜の最初の1件まで、c は全部を読んだ
    await repo.markReadUpTo(env.DB, b.id, b1!.id, Date.parse(NIGHT[2]));
    await repo.markReadUpTo(env.DB, c.id, c1!.id, Date.parse(NIGHT[2]));

    await cronAt(MORNING);
    expect((await pushesTo(sb.endpoint, sb.keys)).map((p) => p.body)).toEqual(["夜のあいだに、お知らせが2件あります"]);
    expect(await pushesTo(sc.endpoint, sc.keys)).toHaveLength(0);
    expect(await digestRowsOf(c)).toHaveLength(0);
  });

  it("他人のお知らせを数えない（人ごとに、その人の未読だけを数え、その人の鍵で暗号化する）", async () => {
    const { a, others } = await friends("べに", "しの");
    const [b, c] = [others[0]!, others[1]!];
    const sb = await subscribe(b);
    const sc = await subscribe(c);
    await invitesAt([[a, b, NIGHT[0]], ...NIGHT.map((at): [User, User, string] => [a, c, at])]);

    await cronAt(MORNING);
    expect((await pushesTo(sb.endpoint, sb.keys)).map((p) => p.body)).toEqual(["夜のあいだに、お知らせが1件あります"]);
    expect((await pushesTo(sc.endpoint, sc.keys)).map((p) => p.body)).toEqual(["夜のあいだに、お知らせが3件あります"]);
    // b の端末あてのまとめは、c の鍵では読めない
    const toB = h.delivery.state.pushes.find((p) => p.url === sb.endpoint)!;
    await expect(decryptWebPush(toB.body as Uint8Array, sc.keys)).rejects.toThrow();
  });

  it("前の夜（前の日の7時より前）に作ったお知らせは数えない", async () => {
    const { a, others } = await friends("べに");
    const b = others[0]!;
    const { endpoint, keys } = await subscribe(b);
    // 東京 10月10日 0:00（10日の朝のまとめの分）と、10日 23:00（11日の朝のまとめの分）
    const rows = await invitesAt([
      [a, b, "2026-10-09T15:00:00Z"],
      [a, b, NIGHT[0]],
    ]);
    expect(rows.map((r) => r.outcome)).toEqual(["night", "night"]);
    await cronAt(MORNING);
    expect((await pushesTo(endpoint, keys)).map((p) => p.body)).toEqual(["夜のあいだに、お知らせが1件あります"]);
  });

  it("プッシュの購読がない人には送らず、メールにも切り替えない", async () => {
    const { a, others } = await friends("べに");
    const b = others[0]!;
    await subscribe(b);
    await invitesAt([[a, b, NIGHT[0]]]);
    await env.DB.prepare("DELETE FROM push_subscriptions WHERE user_id = ?1").bind(b.id).run();
    await cronAt(MORNING);
    expect(await digestRowsOf(b)).toHaveLength(0);
    expect(h.delivery.state.pushes).toHaveLength(0);
    expect(mailsTo(b)).toHaveLength(0);
  });

  it("夜のあとで通知の設定でその種別を切った人には送らない", async () => {
    const { a, others } = await friends("べに");
    const b = others[0]!;
    const { endpoint, keys } = await subscribe(b);
    await invitesAt([[a, b, NIGHT[0]]]);
    await repo.patchPreferences(env.DB, b.id, { invites: false }, Date.parse(NIGHT[1]));
    await cronAt(MORNING);
    expect(await pushesTo(endpoint, keys)).toHaveLength(0);
    expect(mailsTo(b)).toHaveLength(0);
    expect(digestLogs()).toEqual([{ event: "notification_morning_digest", outcome: "nothing" }]);
  });

  it("同じまとめが Queue でもう一度届いても、送り終えていれば送らない（送り終えた印。Codex のレビュー #401）", async () => {
    const { a, others } = await friends("べに");
    const b = others[0]!;
    const { endpoint, keys } = await subscribe(b);
    await invitesAt([[a, b, NIGHT[0]]]);
    h.clock.now = Date.parse(MORNING);
    await deliverMorningDigest(h.ctx, { userId: b.id, day: DAY });
    await deliverMorningDigest(h.ctx, { userId: b.id, day: DAY });
    expect(await pushesTo(endpoint, keys)).toHaveLength(1);
    const marks = await env.DB.prepare("SELECT channel FROM notification_daily_counts WHERE user_id = ?1 AND day = ?2 ORDER BY channel")
      .bind(b.id, DAY)
      .all<{ channel: string }>();
    expect(marks.results.map((r) => r.channel)).toContain("morning_digest_sent");
    expect(digestLogs().map((l) => (l as { outcome?: string }).outcome)).toEqual(["sent", "duplicate"]);
  });

  it("遅れて届いたまとめ（日本時間の正午から）は送らない", async () => {
    const { a, others } = await friends("べに");
    const b = others[0]!;
    const { endpoint, keys } = await subscribe(b);
    await invitesAt([[a, b, NIGHT[0]]]);
    h.clock.now = Date.parse("2026-10-11T03:00:00Z");
    await deliverMorningDigest(h.ctx, { userId: b.id, day: DAY });
    expect(await pushesTo(endpoint, keys)).toHaveLength(0);
    h.clock.now = Date.parse("2026-10-11T02:59:59Z");
    await deliverMorningDigest(h.ctx, { userId: b.id, day: DAY });
    expect(await pushesTo(endpoint, keys)).toHaveLength(1);
    expect(digestLogs().map((l) => (l as { outcome?: string }).outcome)).toEqual(["late", "sent"]);
  });

  it("ログには結果だけを出し、利用者の ID・宛先・件数・日付・本文を出さない（T-64 の許可リスト）", async () => {
    const { a, others } = await friends("べに");
    const b = others[0]!;
    const { endpoint } = await subscribe(b);
    await invitesAt([[a, b, NIGHT[0]]]);
    logs.length = 0;
    await cronAt(MORNING);
    expect(digestLogs()).toEqual([{ event: "notification_morning_digest", outcome: "sent" }]);
    const all = logs.join("\n");
    for (const secret of [b.id, a.id, endpoint, DAY, "夜のあいだに", "べに"]) expect(all).not.toContain(secret);
    expect(all).not.toContain("rejectedFields");
  });

  it("退会で消す outbox の型に入っている", () => {
    expect(PERSONAL_OUTBOX_TYPES).toContain("MorningDigestDue");
  });
});

describe("まとめを積む（定期処理）", () => {
  // ほかのテストのお知らせと混ざらないよう、10月21日の朝（東京）を使う
  const SEED_NIGHT = Date.parse("2026-10-20T15:00:00Z");
  const SEED_MORNING = Date.parse("2026-10-20T22:00:00Z");

  /** 購読と夜のお知らせのある利用者を n 人、SQL で入れる */
  async function seedNightUsers(n: number) {
    const ids = Array.from({ length: n }, () => crypto.randomUUID());
    const far = SEED_MORNING + 365 * 24 * 60 * 60 * 1000;
    for (let i = 0; i < n; i += 50) {
      await env.DB.batch(
        ids.slice(i, i + 50).flatMap((id) => {
          const session = crypto.randomUUID();
          return [
            env.DB.prepare("INSERT INTO users (id, created_at, updated_at) VALUES (?1, 0, 0)").bind(id),
            env.DB.prepare("INSERT INTO sessions (id, user_id, created_at, last_used_at, expires_at) VALUES (?1, ?2, 0, 0, ?3)").bind(
              session,
              id,
              far,
            ),
            env.DB.prepare(
              `INSERT INTO push_subscriptions (id, user_id, session_id, endpoint_hash, endpoint_enc, created_at)
               VALUES (?1, ?2, ?3, ?4, 'x', 0)`,
            ).bind(crypto.randomUUID(), id, session, crypto.randomUUID()),
            // 1人に2件（同じ人を2回積まない）
            ...[0, 1].map((k) =>
              env.DB.prepare(
                `INSERT INTO notifications (id, user_id, kind, event_id, created_at, inserted_at, channel, outcome, delivered_at)
                 VALUES (?1, ?2, 'invite_received', ?3, ?4, ?4, 'none', 'night', ?4)`,
              ).bind(crypto.randomUUID(), id, crypto.randomUUID(), SEED_NIGHT + k),
            ),
          ];
        }),
      );
    }
    return ids;
  }

  const queuedFor = async (ids: string[]) =>
    (
      await env.DB.prepare(
        `SELECT json_extract(payload, '$.userId') AS userId FROM outbox
         WHERE type = 'MorningDigestDue' AND json_extract(payload, '$.userId') IN (SELECT value FROM json_each(?1))`,
      )
        .bind(JSON.stringify(ids))
        .all<{ userId: string }>()
    ).results.map((r) => r.userId);

  it("100人を超えても1回の実行で積み（1つの文に人数ぶんの変数を使わない）、1人1日1行。もう一度回しても積まない", async () => {
    const ids = await seedNightUsers(MORNING_DIGEST_BATCH + 50);
    h.clock.now = SEED_MORNING;
    expect(await queueMorningDigests(h.ctx)).toBe(MORNING_DIGEST_BATCH + 50);
    const queued = await queuedFor(ids);
    expect(queued).toHaveLength(ids.length);
    expect(new Set(queued).size).toBe(ids.length);
    const marks = await env.DB.prepare(
      "SELECT COUNT(*) AS n FROM notification_daily_counts WHERE day = '2026-10-21' AND channel = ?1 AND user_id IN (SELECT value FROM json_each(?2))",
    )
      .bind(MORNING_DIGEST_COUNTER, JSON.stringify(ids))
      .first<{ n: number }>();
    expect(marks?.n).toBe(ids.length);
    h.clock.now = SEED_MORNING + 60 * 1000;
    expect(await queueMorningDigests(h.ctx)).toBe(0);
    expect(await queuedFor(ids)).toHaveLength(ids.length);
  });

  it("同じ人を2つの実行が同時に積んでも、outbox の行は1つ（印のある人には書かない）", async () => {
    const [id] = await seedNightUsers(1);
    const rows = (n: number) => Array.from({ length: n }, () => ({ userId: id!, id: crypto.randomUUID() }));
    const day = "2026-10-21";
    const q = { day, counter: MORNING_DIGEST_COUNTER, now: SEED_MORNING };
    expect(await repo.queueMorningDigests(env.DB, { ...q, rows: rows(1) })).toBe(1);
    expect(await repo.queueMorningDigests(env.DB, { ...q, rows: rows(1) })).toBe(0);
    expect(await queuedFor([id!])).toHaveLength(1);
  });

  it("対象を読んだあとで退会した人には、outbox の行も印も書かない（T-16）", async () => {
    const [id] = await seedNightUsers(1);
    await env.DB.prepare("UPDATE users SET withdrawn_at = ?2 WHERE id = ?1").bind(id, SEED_MORNING).run();
    const day = "2026-10-21";
    const q = { day, counter: MORNING_DIGEST_COUNTER, now: SEED_MORNING };
    expect(await repo.queueMorningDigests(env.DB, { ...q, rows: [{ userId: id!, id: crypto.randomUUID() }] })).toBe(0);
    expect(await queuedFor([id!])).toHaveLength(0);
    const mark = await env.DB.prepare("SELECT COUNT(*) AS n FROM notification_daily_counts WHERE user_id = ?1 AND day = ?2 AND channel = ?3")
      .bind(id, day, MORNING_DIGEST_COUNTER)
      .first<{ n: number }>();
    expect(mark?.n).toBe(0);
  });

  it("NOTIFICATION_START_AT が未設定なら積まない", async () => {
    const ids = await seedNightUsers(1);
    h.clock.now = SEED_MORNING;
    expect(await queueMorningDigests({ env: { ...h.bindings, NOTIFICATION_START_AT: "" }, deps: h.deps })).toBe(0);
    expect(await queuedFor(ids)).toHaveLength(0);
  });

  it("インデックスを使う（EXPLAIN QUERY PLAN。表全体を読まない）", async () => {
    const { db, recorded } = recordingD1(env.DB);
    const w = { day: "2026-10-21", from: SEED_MORNING - 24 * 60 * 60 * 1000, to: SEED_MORNING };
    await repo.morningDigestCandidates(db, { ...w, counter: MORNING_DIGEST_COUNTER, limit: 10 });
    await repo.nightUnreadCounts(db, crypto.randomUUID(), w.from, w.to);
    await repo.queueMorningDigests(db, {
      day: w.day,
      counter: MORNING_DIGEST_COUNTER,
      rows: [{ userId: crypto.randomUUID(), id: crypto.randomUUID() }],
      now: SEED_MORNING,
    });
    expect(recorded.length).toBe(4);
    for (const entry of recorded) expect({ sql: entry.sql, scans: fullScans(await queryPlan(env.DB, entry)) }).toEqual({ sql: entry.sql, scans: [] });
    const candidates = (await queryPlan(env.DB, recorded[0]!)).join("\n");
    expect(candidates).toMatch(/notifications_inserted \(inserted_at>\? AND inserted_at<\?\)/);
    expect((await queryPlan(env.DB, recorded[1]!)).join("\n")).toMatch(/notifications_user_inserted/);
  });
});
