// Claude Code の PostToolUse フック（Edit・Write の直後。.claude/settings.json）。docs/specs/T-126-agent-harness.md
// 編集したファイルだけに ESLint（--fix）をかけ、直せずに残ったエラーを、終了コード2と標準エラーで返す（エージェントにそのまま見える）。
// 対象外のファイル・ESLint が無視するファイル・フックの入力が読めないときは、何もせずに 0 で終える
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

/** lint するファイルの拡張子（ESLint の設定が見る JS・TS） */
export const LINT_TARGET = /\.[cm]?[jt]sx?$/;

/**
 * フックの入力から、lint するファイルの絶対パスを選ぶ。対象外なら null。
 * プロジェクトの外のファイル・拡張子が JS・TS でないものは対象外
 */
export function pickTarget(input, projectDir) {
  const file = input?.tool_input?.file_path;
  if (typeof file !== "string" || file === "") return null;
  const abs = path.resolve(projectDir, file);
  const rel = path.relative(projectDir, abs);
  if (rel === "" || rel.startsWith("..") || path.isAbsolute(rel)) return null;
  return LINT_TARGET.test(abs) ? abs : null;
}

/** 残ったエラー（severity 2）だけを「パス:行:列 メッセージ（規則）」の行にする。警告は返さない */
export function formatErrors(results, projectDir) {
  const lines = [];
  for (const result of results) {
    for (const m of result.messages) {
      if (m.severity !== 2) continue;
      const rule = m.ruleId ? `（${m.ruleId}）` : "";
      lines.push(`${path.relative(projectDir, result.filePath)}:${m.line ?? 0}:${m.column ?? 0} ${m.message}${rule}`);
    }
  }
  return lines;
}

async function main() {
  const projectDir = process.env.CLAUDE_PROJECT_DIR || process.cwd();
  let input;
  try {
    input = JSON.parse(readFileSync(0, "utf8"));
  } catch {
    return 0;
  }
  const target = pickTarget(input, projectDir);
  if (!target || !existsSync(target)) return 0;
  const { ESLint } = await import("eslint");
  const eslint = new ESLint({ cwd: projectDir, fix: true });
  if (await eslint.isPathIgnored(target)) return 0;
  const results = await eslint.lintFiles([target]);
  await ESLint.outputFixes(results);
  const errors = formatErrors(results, projectDir);
  if (errors.length === 0) return 0;
  process.stderr.write(`ESLint のエラーが残っています。直してから先へ進んでください：\n${errors.join("\n")}\n`);
  return 2;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main().then(
    (code) => process.exit(code),
    (error) => {
      // ESLint 自体が動かないとき（設定の誤りなど）は編集を責めない。理由だけ出して続ける（終了コード1は止めない）
      process.stderr.write(`lint-edited：ESLint を実行できませんでした：${error instanceof Error ? error.message : String(error)}\n`);
      process.exit(1);
    },
  );
}
