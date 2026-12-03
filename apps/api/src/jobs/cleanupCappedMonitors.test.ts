import { describe, expect, it } from "vitest";
import { cappedMonitorSteps, MONITORING_RUNBOOK } from "../../test/monitoring-runbook";

// runCappedStep で動く段と、手順書の cleanup_capped の2つのモニターの並びを突き合わせる
// （docs/specs/T-71-cleanup-monitor-lists.md「振る舞い 3.」、docs/runbooks/monitoring.md「1-3.」）

/** apps/api/src のテスト以外のソース。キーは apps/api/src からのパス（"jobs/dispatch.ts"・"worker.ts"） */
const sources = Object.fromEntries(
  Object.entries(
    import.meta.glob<string>(["../**/*.ts", "!../**/*.test.ts"], { query: "?raw", import: "default", eager: true }),
  ).map(([key, src]) => [key.startsWith("./") ? `jobs/${key.slice(2)}` : key.replace(/^\.\.\//, ""), src]),
);

/** `opener` のあとの最初の `{` から、対応する `}` までの範囲（見つからなければ null） */
function blockRange(src: string, opener: string): [number, number] | null {
  const at = src.indexOf(opener);
  if (at < 0) return null;
  const open = src.indexOf("{", at + opener.length - 1);
  if (open < 0) return null;
  let depth = 0;
  for (let i = open; i < src.length; i++) {
    if (src[i] === "{") depth++;
    else if (src[i] === "}" && --depth === 0) return [open, i];
  }
  return null;
}

/** 毎分の段は jobs/dispatch.ts の cleanupExpired、15分ごとの段は worker.ts の CRON_CALENDAR_SYNC の分岐 */
const PLACES = {
  minutely: { file: "jobs/dispatch.ts", opener: "export async function cleanupExpired(" },
  every15min: { file: "worker.ts", opener: "if (cron === CRON_CALENDAR_SYNC) {" },
} as const;

type CappedSteps = { minutely: string[]; every15min: string[]; stray: string[] };

/**
 * `runCappedStep("<名前>"` の名前を、呼び出している場所で分ける。
 * どちらの場所でもない呼び出しは stray に入れる（どちらのモニターに入れるかを決めないまま足させない）
 */
function collectCappedSteps(files: Record<string, string>): CappedSteps {
  const out: CappedSteps = { minutely: [], every15min: [], stray: [] };
  for (const [path, src] of Object.entries(files)) {
    const ranges = (Object.keys(PLACES) as (keyof typeof PLACES)[]).flatMap((kind) => {
      const place = PLACES[kind];
      const range = path === place.file ? blockRange(src, place.opener) : null;
      return range ? [{ kind, range }] : [];
    });
    for (const m of src.matchAll(/runCappedStep\(\s*"([a-z0-9_]+)"/g)) {
      const hit = ranges.find(({ range: [from, to] }) => m.index > from && m.index < to);
      if (hit) out[hit.kind].push(m[1]!);
      else out.stray.push(`${path}: ${m[1]!}`);
    }
  }
  return out;
}

/** 足りない名前と余る名前（失敗のメッセージに出す） */
function diff(code: string[], runbook: string[]) {
  return {
    missingInRunbook: code.filter((s) => !runbook.includes(s)),
    notInCode: runbook.filter((s) => !code.includes(s)),
  };
}

describe("runCappedStep の段と、手順書の cleanup_capped のモニター", () => {
  const code = collectCappedSteps(sources);
  const minutely = cappedMonitorSteps(MONITORING_RUNBOOK, "cleanup_capped_minutely");
  const every15min = cappedMonitorSteps(MONITORING_RUNBOOK, "cleanup_capped_15min");

  it("ソースを読めていて、両方の場所に段がある", () => {
    expect(Object.keys(sources)).toEqual(expect.arrayContaining(["jobs/dispatch.ts", "worker.ts"]));
    expect(Object.keys(sources).some((p) => p.endsWith(".test.ts"))).toBe(false);
    expect(code.minutely.length).toBeGreaterThan(0);
    expect(code.every15min.length).toBeGreaterThan(0);
  });

  it("cleanupExpired と CRON_CALENDAR_SYNC の分岐のほかに、runCappedStep の呼び出しがない", () => {
    expect(code.stray).toEqual([]);
  });

  it("毎分の段と cleanup_capped_minutely の並びが同じ集まり", () => {
    expect(diff(code.minutely, minutely)).toEqual({ missingInRunbook: [], notInCode: [] });
  });

  it("15分ごとの段と cleanup_capped_15min の並びが同じ集まり", () => {
    expect(diff(code.every15min, every15min)).toEqual({ missingInRunbook: [], notInCode: [] });
  });

  it("2つのモニターの並びに同じ名前がなく、1つの並びの中にも重なりがない", () => {
    expect(minutely.filter((s) => every15min.includes(s))).toEqual([]);
    expect(new Set(minutely).size).toBe(minutely.length);
    expect(new Set(every15min).size).toBe(every15min.length);
  });
});

describe("読み取りの関数（作った文字列で確かめる）", () => {
  const dispatch = `
export async function runCappedStep(step: CronStep, limit: number, fn: () => Promise<number>) {}
export async function cleanupExpired(ctx: Ctx) {
  await runStep("cleanup_outbox", () => x());
  await runCappedStep("cleanup_a", 1, () => {
    return x();
  });
  await runCappedStep(
    "cleanup_b", 1, () => x());
}
export async function other() {
  await runCappedStep("cleanup_c", 1, () => x());
}`;
  const worker = `
export async function runScheduled(cron: string) {
  if (cron === CRON_CALENDAR_SYNC) {
    await runCappedStep("mark_x", 1, () => x());
    return;
  }
  await runCappedStep("cleanup_d", 1, () => x());
}`;

  it("場所で分け、どちらでもない呼び出しは外に出す。関数の定義は当たらない", () => {
    expect(collectCappedSteps({ "jobs/dispatch.ts": dispatch, "worker.ts": worker, "wish/x.ts": 'runCappedStep("cleanup_e", 1, f)' })).toEqual({
      minutely: ["cleanup_a", "cleanup_b"],
      every15min: ["mark_x"],
      stray: ["jobs/dispatch.ts: cleanup_c", "worker.ts: cleanup_d", "wish/x.ts: cleanup_e"],
    });
  });

  it("手順書の並びにない段は、足りない名前として出る", () => {
    expect(diff(["cleanup_a", "cleanup_b"], ["cleanup_a", "cleanup_z"])).toEqual({
      missingInRunbook: ["cleanup_b"],
      notInCode: ["cleanup_z"],
    });
  });

  const row = (name: string, body: string) => `| \`${name}\` | ${body} | 1時間に30件以上 |`;

  it("手順書の行から step の名前を集める", () => {
    const doc = [
      "| `cleanup_capped_minutely`・`cleanup_capped_15min` | 説明 | 対応 |",
      row("cleanup_capped_minutely", '`"event":"cleanup_capped"` かつ `"step":"cleanup_a"`／`"step":"cleanup_b"`'),
      row("cleanup_capped_15min", '`"event":"cleanup_capped"` かつ `"step":"mark_x"`'),
    ].join("\n");
    expect(cappedMonitorSteps(doc, "cleanup_capped_minutely")).toEqual(["cleanup_a", "cleanup_b"]);
    expect(cappedMonitorSteps(doc, "cleanup_capped_15min")).toEqual(["mark_x"]);
  });

  it("行が見つからない・2行ある・名前が1つもないときは投げる", () => {
    const one = row("cleanup_capped_minutely", '`"event":"cleanup_capped"` かつ `"step":"cleanup_a"`');
    expect(() => cappedMonitorSteps(one, "cleanup_capped_15min")).toThrow();
    expect(() => cappedMonitorSteps(`${one}\n${one}`, "cleanup_capped_minutely")).toThrow();
    expect(() => cappedMonitorSteps(row("cleanup_capped_minutely", '`"event":"cleanup_capped"`'), "cleanup_capped_minutely")).toThrow();
  });
});
