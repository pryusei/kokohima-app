// 手順書（docs/runbooks/monitoring.md「1-3.」）の cleanup_capped の2つのモニターの行から、step の名前を読む（テスト専用。docs/specs/T-71-cleanup-monitor-lists.md「振る舞い 3.」「4.」）
// Workers には fs がないので、中身は vitest.config.ts の define で渡す

declare const __MONITORING_RUNBOOK__: string;

/** 手順書の中身 */
export const MONITORING_RUNBOOK: string = __MONITORING_RUNBOOK__;

export const CLEANUP_CAPPED_MONITORS = ["cleanup_capped_minutely", "cleanup_capped_15min"] as const;
export type CleanupCappedMonitor = (typeof CLEANUP_CAPPED_MONITORS)[number];

/**
 * 手順書の `| \`<モニターの名前>\` |` で始まる行から、`"step":"<名前>"` の名前を集める。
 * 行が見つからない（2行以上ある）とき、名前が1つもないときは投げる（読めないまま通らないように）
 */
export function cappedMonitorSteps(runbook: string, monitor: CleanupCappedMonitor): string[] {
  const head = `| \`${monitor}\` |`;
  const rows = runbook.split("\n").filter((line) => line.startsWith(head));
  if (rows.length !== 1) throw new Error(`手順書に ${monitor} の行が1つだけあるはずが、${rows.length} 行あった`);
  const steps = [...rows[0]!.matchAll(/"step":"([a-z0-9_]+)"/g)].map((m) => m[1]!);
  if (steps.length === 0) throw new Error(`手順書の ${monitor} の行に "step":"<名前>" がない`);
  return steps;
}
