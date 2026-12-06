import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import RUNBOOK from "../../../docs/runbooks/kpi-cohort.md?raw";
import {
  COHORT_SQL,
  KPI_QUERIES,
  MAX_RANGE_DAYS,
  MEASUREMENT_START,
  parseKpiArgs,
  PROVIDER_SQL,
  renderKpiSql,
  startsBeforeMeasurement,
  WINDOW_MS,
  ZERO_FRIEND_SQL,
} from "../scripts/lib/kpi-cohort.mjs";
import { cohortRows, KPI_WINDOW_MS, type KpiUser } from "../src/analytics/domain/friendKpi";
import { createHarness } from "./identity-harness";
import { fullScans } from "./query-plan";
import { makeUsers } from "./users";

// KPI「友達がいる新規」のコホート集計の SQL（docs/specs/T-100-kpi-cohort-sql.md「テスト計画」。Issue #347）。
// 手順書の SQL を本物の D1（マイグレーション済み）に流し、判定の関数（friendKpi.ts）と同じ数になることを確かめる

const H = 60 * 60 * 1000;
const D = 24 * H;
/** 日本時間の日付と時刻 → ミリ秒 */
const jst = (s: string) => Date.parse(`${s}+09:00`);

type Row = { id: string; createdAt: number; firstFriendAt?: number | null; src?: string | null; withdrawn?: boolean; providers?: string[] };

async function insert(rows: Row[]) {
  const stmts: D1PreparedStatement[] = [];
  for (const r of rows) {
    stmts.push(
      env.DB.prepare("INSERT INTO users (id, created_at, updated_at, signup_src, first_friend_at, withdrawn_at) VALUES (?, ?, ?, ?, ?, ?)").bind(
        r.id,
        r.createdAt,
        r.createdAt,
        r.src ?? null,
        r.firstFriendAt ?? null,
        r.withdrawn ? r.createdAt + H : null,
      ),
    );
    (r.providers ?? ["google"]).forEach((p, i) =>
      stmts.push(
        env.DB.prepare("INSERT INTO user_identities (id, user_id, provider, subject, created_at) VALUES (?, ?, ?, ?, ?)").bind(
          `${r.id}-${p}`,
          r.id,
          p,
          `${r.id}-sub-${p}`,
          r.createdAt + i * H,
        ),
      ),
    );
  }
  await env.DB.batch(stmts);
}

/** now は UTC の "YYYY-MM-DD HH:MM:SS" にして渡す */
const utc = (ms: number) => new Date(ms).toISOString().slice(0, 19).replace("T", " ");

async function run<T>(template: string, from: string, to: string, now: number) {
  return (await env.DB.prepare(renderKpiSql(template, { from, to, now: utc(now) })).all<T>()).results;
}

type CohortRow = { day: string; src: string; signups: number; reached: number; pending: number; reach_rate: number; status: string };

beforeEach(async () => {
  await env.DB.exec("DELETE FROM users");
});

describe("主の表：登録の日 × 来た元（R3）", () => {
  // 日本時間 2026-12-05 23:30 に登録した人と、日付をまたいだ 00:10 に登録した人
  const late = jst("2026-12-05T23:30:00");
  const early = jst("2026-12-06T00:10:00");

  it("判定の関数（friendKpi.ts の cohortRows）と同じ数になる：日本時間の日付・168時間の境目・pending・未分類・退会を除く", async () => {
    const rows: Row[] = [
      { id: "u1", createdAt: late, src: "instagram", firstFriendAt: late + H },
      { id: "u2", createdAt: late + 1, src: "instagram", firstFriendAt: late + 1 + KPI_WINDOW_MS - 1 },
      { id: "u3", createdAt: late + 2, src: "instagram", firstFriendAt: late + 2 + KPI_WINDOW_MS },
      { id: "u4", createdAt: late + 3, src: null },
      { id: "u5", createdAt: late + 4, src: "instagram", firstFriendAt: late + H, withdrawn: true },
      { id: "u6", createdAt: early, src: "tiktok" },
      { id: "u7", createdAt: early + 1, src: "tiktok", firstFriendAt: early + 2 * D },
    ];
    await insert(rows);
    const users: KpiUser[] = rows.map((r) => ({ createdAt: r.createdAt, firstFriendAt: r.firstFriendAt ?? null, signupSrc: r.src ?? null, withdrawn: r.withdrawn ?? false }));
    // 12/5 の人の窓は閉じ、12/6 の人の窓はまだ開いている「今」
    for (const now of [late + KPI_WINDOW_MS + 10, early + 3 * D, early + KPI_WINDOW_MS + 10]) {
      const got = await run<CohortRow>(COHORT_SQL, "2026-12-05", "2026-12-06", now);
      // 時刻は秒で渡すので、判定の関数にも秒に丸めた「今」を渡す。「今」より後にできた友達は、その時点ではまだ分からない
      const at = Math.floor(now / 1000) * 1000;
      const known = users.map((x) => ({ ...x, firstFriendAt: x.firstFriendAt !== null && x.firstFriendAt < at ? x.firstFriendAt : null }));
      const want = cohortRows(known, at);
      expect(got.map(({ day, src, signups, reached, pending }) => ({ day, src, signups, reached, pending }))).toEqual(want);
    }
  });

  it("率は 到達 ÷ 登録（小数1桁の%）。窓が閉じていない人がいる行は「暫定」、いなければ「確定」", async () => {
    await insert([
      { id: "u1", createdAt: late, src: "instagram", firstFriendAt: late + H },
      { id: "u2", createdAt: late + 1, src: "instagram" },
      { id: "u3", createdAt: late + 2, src: "instagram" },
      { id: "u6", createdAt: early, src: "tiktok" },
    ]);
    // 「今」は秒の単位で渡すので、窓が閉じてから10秒あとにする
    const now = late + KPI_WINDOW_MS + 10_000;
    expect(await run<CohortRow>(COHORT_SQL, "2026-12-05", "2026-12-06", now)).toEqual([
      { day: "2026-12-05", src: "instagram", signups: 3, reached: 1, pending: 0, reach_rate: 33.3, status: "確定" },
      { day: "2026-12-06", src: "tiktok", signups: 1, reached: 0, pending: 1, reach_rate: 0, status: "暫定" },
    ]);
  });

  it("--now で過去の時点を決めると、その時点より後にできた友達は数えない（その時点では窓が開いている人）", async () => {
    await insert([{ id: "u1", createdAt: late, src: "instagram", firstFriendAt: late + 2 * D }]);
    expect(await run<CohortRow>(COHORT_SQL, "2026-12-05", "2026-12-05", late + D)).toMatchObject([{ signups: 1, reached: 0, pending: 1, status: "暫定" }]);
    expect(await run<CohortRow>(COHORT_SQL, "2026-12-05", "2026-12-05", late + 3 * D)).toMatchObject([{ signups: 1, reached: 1, pending: 0, status: "確定" }]);
    expect(await run(PROVIDER_SQL, "2026-12-05", "2026-12-05", late + D)).toMatchObject([{ reached: 0, pending: 1 }]);
  });

  it("期間は日本時間の日付で、--from の日の 00:00 から --to の日の 24:00 の直前まで（どちらもその日を含む）", async () => {
    await insert([
      { id: "before", createdAt: jst("2026-12-04T23:59:59.999"), src: "x" },
      { id: "first", createdAt: jst("2026-12-05T00:00:00"), src: "x" },
      { id: "last", createdAt: jst("2026-12-06T23:59:59.999"), src: "x" },
      { id: "after", createdAt: jst("2026-12-07T00:00:00"), src: "x" },
    ]);
    const got = await run<CohortRow>(COHORT_SQL, "2026-12-05", "2026-12-06", jst("2026-12-20T00:00:00"));
    expect(got.map((r) => [r.day, r.signups])).toEqual([
      ["2026-12-05", 1],
      ["2026-12-06", 1],
    ]);
  });

  it("登録の時刻の範囲で索引（users_created_at）を使い、利用者の表を全部は読まない", async () => {
    const sql = renderKpiSql(COHORT_SQL, { from: "2026-12-05", to: "2026-12-11", now: "2026-12-20 00:00:00" });
    const plan = (await env.DB.prepare(`EXPLAIN QUERY PLAN ${sql}`).all<{ detail: string }>()).results.map((r) => r.detail);
    expect(plan.some((d) => /users_created_at/.test(d))).toBe(true);
    expect(fullScans(plan).filter((d) => /SCAN u\b|SCAN users\b/.test(d))).toEqual([]);
  });
});

describe("登録した人が友達とつながるまで（#347 の完了条件）", () => {
  it("来た元のある新しい人が招待リンクで友達になると、その日のコホートに「1人」到達と出る", async () => {
    const h = await createHarness();
    const u = makeUsers(h);
    const a = await u.user("A");
    const b = await u.user("B");
    // 来た元がログインで入ることは T-92 のテスト（identity/signupSrc.test.ts）で確かめている。ここではその結果の行を作る
    await env.DB.prepare("UPDATE users SET signup_src = 'instagram' WHERE id = ?").bind(b.id).run();
    await u.befriend(a, b);
    // ハーネスの時計は 2026-10-10T00:00Z（日本時間 10/10 09:00）
    const got = await run<CohortRow>(COHORT_SQL, "2026-10-10", "2026-10-10", h.clock.now + H);
    expect(got.find((r) => r.src === "instagram")).toMatchObject({ day: "2026-10-10", signups: 1, reached: 1, pending: 0, reach_rate: 100, status: "確定" });
    expect(got.find((r) => r.src === "unknown")).toMatchObject({ signups: 1, reached: 1 });
  });
});

describe("補助：友達が0人のまま7日たった人の割合", () => {
  it("窓が閉じた人だけを分母にし、来た元ごとと全体（ALL）を出す。退会した人と窓が開いている人は入れない", async () => {
    const base = jst("2026-12-01T12:00:00");
    await insert([
      { id: "a1", createdAt: base, src: "instagram", firstFriendAt: base + H },
      { id: "a2", createdAt: base + 1, src: "instagram" },
      { id: "a3", createdAt: base + 2, src: "instagram", firstFriendAt: base + 2 + WINDOW_MS },
      { id: "b1", createdAt: base + 3, src: null },
      { id: "w1", createdAt: base + 4, src: "instagram", withdrawn: true },
      { id: "open", createdAt: base + 5 * D, src: "tiktok" },
    ]);
    const got = await run(ZERO_FRIEND_SQL, "2026-12-01", "2026-12-10", base + WINDOW_MS + H);
    expect(got).toEqual([
      { src: "instagram", closed: 3, zero_after_7d: 2, zero_rate: 66.7 },
      { src: "unknown", closed: 1, zero_after_7d: 1, zero_rate: 100 },
      { src: "ALL", closed: 4, zero_after_7d: 3, zero_rate: 75 },
    ]);
  });

  it("窓が閉じた人がいなければ、何も出さない（ALL の行も出さない）", async () => {
    const base = jst("2026-12-01T12:00:00");
    await insert([{ id: "open", createdAt: base, src: "tiktok" }]);
    expect(await run(ZERO_FRIEND_SQL, "2026-12-01", "2026-12-01", base + H)).toEqual([]);
  });
});

describe("補助：登録の経路（最初に使ったログイン）ごと", () => {
  it("経路はその人の一番古いログインの記録（あとから足したログインでは変わらない）", async () => {
    const base = jst("2026-12-02T10:00:00");
    await insert([
      { id: "g1", createdAt: base, providers: ["google"], firstFriendAt: base + H },
      { id: "l1", createdAt: base + 1, providers: ["line", "google"] },
      { id: "l2", createdAt: base + 2, providers: ["line"], firstFriendAt: base + 3 * D },
    ]);
    const got = await run(PROVIDER_SQL, "2026-12-02", "2026-12-02", base + WINDOW_MS + H);
    expect(got).toEqual([
      { day: "2026-12-02", provider: "google", signups: 1, reached: 1, pending: 0, reach_rate: 100, status: "確定" },
      { day: "2026-12-02", provider: "line", signups: 2, reached: 1, pending: 0, reach_rate: 50, status: "確定" },
    ]);
  });
});

describe("期間と「今」の確かめ（SQL に文字を差し込ませない）", () => {
  it("日付は YYYY-MM-DD の暦の日だけ。--to は --from 以降、366日まで。今は now か UTC の日時", () => {
    const ok = renderKpiSql(COHORT_SQL, { from: "2026-12-05", to: "2026-12-11" });
    expect(ok).toContain("strftime('%s', '2026-12-05')");
    expect(ok).toContain("strftime('%s', '2026-12-11', '+1 day')");
    expect(ok).toContain("strftime('%s', 'now')");
    expect(ok).not.toMatch(/@FROM@|@TO@|@NOW@/);
    const bad = [
      { from: "2026-12-5", to: "2026-12-11" },
      { from: "2026-02-30", to: "2026-03-01" },
      { from: "2026-12-05'); DROP TABLE users; --", to: "2026-12-11" },
      { from: "2026-12-11", to: "2026-12-05" },
      { from: "2026-12-05", to: "2026-12-11", now: "yesterday" },
      { from: "2026-12-05", to: "2026-12-11", now: "2026-12-11 00:00:00'); --" },
    ];
    for (const p of bad) expect(() => renderKpiSql(COHORT_SQL, p), JSON.stringify(p)).toThrow();
    expect(() => renderKpiSql(COHORT_SQL, { from: "2026-01-01", to: "2027-01-01" })).not.toThrow();
    expect(MAX_RANGE_DAYS).toBe(366);
    expect(() => renderKpiSql(COHORT_SQL, { from: "2026-01-01", to: "2027-01-02" })).toThrow();
  });

  it("CLI の引数：--from・--to は必須。--query・--now・--print・--local。知らない引数は止める", () => {
    expect(parseKpiArgs(["--from", "2026-12-05", "--to", "2026-12-11"])).toEqual({ from: "2026-12-05", to: "2026-12-11", query: "all", now: "now", print: false, local: false });
    expect(parseKpiArgs(["--from", "a", "--to", "b", "--query", "zero", "--print", "--local", "--now", "2026-12-20 00:00:00"])).toMatchObject({ query: "zero", print: true, local: true, now: "2026-12-20 00:00:00" });
    expect(() => parseKpiArgs(["--from", "2026-12-05"])).toThrow();
    expect(() => parseKpiArgs(["--from", "2026-12-05", "--to", "2026-12-11", "--query", "users"])).toThrow();
    expect(() => parseKpiArgs(["--from", "2026-12-05", "--to", "2026-12-11", "--remote"])).toThrow();
    expect(() => parseKpiArgs(["--from"])).toThrow();
  });

  it("計測の開始日より前から数えると分かる（その前の登録は来た元が unknown に入る）", () => {
    expect(MEASUREMENT_START).toBe("2026-12-05");
    expect(startsBeforeMeasurement("2026-12-04")).toBe(true);
    expect(startsBeforeMeasurement("2026-12-05")).toBe(false);
  });

  it("7日の長さは判定の関数と同じ", () => {
    expect(WINDOW_MS).toBe(KPI_WINDOW_MS);
  });
});

describe("手順書（docs/runbooks/kpi-cohort.md）", () => {
  it("3つの SQL を、このファイルと同じ文で載せている（手順書の SQL がテスト済みのものと食い違わない）", () => {
    for (const [name, sql] of Object.entries(KPI_QUERIES)) expect(RUNBOOK, name).toContain(sql);
    expect(RUNBOOK).toContain(MEASUREMENT_START);
  });
});
