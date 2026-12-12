// Claude Code の PostToolUse フック（Edit・Write の直後。.claude/settings.json）。docs/specs/T-126-agent-harness.md
// 編集したファイルだけに ESLint（--fix）をかけ、直せずに残ったエラーを、終了コード2と標準エラーで返す（エージェントにそのまま見える）。
// 対象外のファイル・ESLint が無視するファイル・フックの入力が読めないときは、何もせずに 0 で終える
import { execFileSync } from "node:child_process";
import { readFileSync, realpathSync, statSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

/** lint するファイルの拡張子（仕様の8種） */
export const LINT_TARGET = /\.(?:js|jsx|ts|tsx|mjs|cjs|mts|cts)$/;

/** 出す1件のメッセージの長さの上限。ESLint のメッセージにはソースの行が含まれることがあるので、1行目だけを短く出す */
const MAX_MESSAGE = 200;

const isInside = (root, file) => {
  const rel = path.relative(root, file);
  return rel !== "" && rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
};

const realOrNull = (p) => {
  try {
    return realpathSync(p);
  } catch {
    return null;
  }
};

/**
 * フックの入力から、lint するファイルの絶対パス（シンボリックリンクを解決した実体）を選ぶ。対象外なら null。
 * プロジェクトの外（リンクの先が外のものを含む）・通常のファイルでないもの・拡張子が8種でないものは対象外
 */
export function pickTarget(input, projectDir) {
  const file = input?.tool_input?.file_path;
  if (typeof file !== "string" || file === "") return null;
  const abs = path.resolve(projectDir, file);
  if (!isInside(projectDir, abs) || !LINT_TARGET.test(abs)) return null;
  const root = realOrNull(projectDir);
  const real = realOrNull(abs);
  if (!root || !real || !isInside(root, real) || !LINT_TARGET.test(real)) return null;
  try {
    if (!statSync(real).isFile()) return null;
  } catch {
    return null;
  }
  return real;
}

/** メッセージの1行目だけを、長さを切って返す（ソースの本文を出さない） */
export function summarize(message) {
  const first = String(message).split(/\r?\n/, 1)[0] ?? "";
  return first.length > MAX_MESSAGE ? `${first.slice(0, MAX_MESSAGE)}…` : first;
}

/** 残ったエラー（severity 2）だけを「パス:行:列 メッセージの1行目（規則）」の行にする。警告は返さない */
export function formatErrors(results, projectDir) {
  const lines = [];
  for (const result of results) {
    for (const m of result.messages) {
      if (m.severity !== 2) continue;
      const rule = m.ruleId ? `（${m.ruleId}）` : "";
      lines.push(`${path.relative(projectDir, result.filePath)}:${m.line ?? 0}:${m.column ?? 0} ${summarize(m.message)}${rule}`);
    }
  }
  return lines;
}

const git = (cwd, args) => execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();

/**
 * lint の基準にするルート。セッションの途中で同じリポジトリの別の worktree に移ったとき（入力の cwd がそこを指す）は、その worktree のルート。
 * 別のリポジトリ・git でない場所なら、開始時のプロジェクトのまま
 */
export function resolveRoot(input, projectDir) {
  const cwd = input?.cwd;
  if (typeof cwd !== "string" || cwd === "") return projectDir;
  try {
    const common = (dir) => path.resolve(dir, git(dir, ["rev-parse", "--git-common-dir"]));
    if (realOrNull(common(cwd)) !== realOrNull(common(projectDir))) return projectDir;
    return git(cwd, ["rev-parse", "--show-toplevel"]);
  } catch {
    return projectDir;
  }
}

async function main() {
  const projectDir = process.env.CLAUDE_PROJECT_DIR || process.cwd();
  let input;
  try {
    input = JSON.parse(readFileSync(0, "utf8"));
  } catch {
    return 0;
  }
  const root = resolveRoot(input, projectDir);
  const target = pickTarget(input, root);
  if (!target) return 0;
  const { ESLint } = await import("eslint");
  const realRoot = realpathSync(root);
  const eslint = new ESLint({ cwd: realRoot, fix: true });
  if (await eslint.isPathIgnored(target)) return 0;
  const results = await eslint.lintFiles([target]);
  await ESLint.outputFixes(results);
  const errors = formatErrors(results, realRoot);
  if (errors.length === 0) return 0;
  process.stderr.write(`ESLint のエラーが残っています。直してから先へ進んでください：\n${errors.join("\n")}\n`);
  return 2;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  // process.exit() で切ると、パイプへの書き込みの途中で出力が欠けるので、exitCode を入れて自然に終える
  main().then(
    (code) => {
      process.exitCode = code;
    },
    (error) => {
      // ESLint 自体が動かないとき（設定の誤りなど）は編集を責めない。理由の1行目だけ出して続ける（終了コード1は止めない）
      process.stderr.write(`lint-edited：ESLint を実行できませんでした：${summarize(error instanceof Error ? error.message : error)}\n`);
      process.exitCode = 1;
    },
  );
}
