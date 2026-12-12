import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { formatErrors, pickTarget, resolveRoot, summarize } from "./lint-edited.mjs";

// 編集の直後に ESLint のエラーを返すフック（docs/specs/T-126-agent-harness.md「テスト計画」）
// テスト用のプロジェクトは OS の一時領域に作る（リポジトリの `eslint .` に混ざらないように）

const repo = resolve(import.meta.dirname, "../..");
const script = join(repo, "scripts/agent-hooks/lint-edited.mjs");
// import のない設定（一時領域からは typescript-eslint などを解決できないため、JS の規則だけで確かめる）
const CONFIG = 'export default [{ files: ["**/*.js"], rules: { "prefer-const": "error", "no-unused-vars": "error" } }];\n';

let base: string;
let root: string;
let outside: string;
beforeEach(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), "lint-edited-")));
  root = join(base, "project");
  outside = join(base, "outside");
  mkdirSync(root);
  mkdirSync(outside);
  writeFileSync(join(root, "eslint.config.js"), CONFIG);
});
afterEach(() => rmSync(base, { recursive: true, force: true }));

const write = (path: string, text: string) => {
  writeFileSync(path, text);
  return path;
};
const run = (input: unknown, projectDir = root) =>
  spawnSync(process.execPath, [script], {
    input: typeof input === "string" ? input : JSON.stringify(input),
    encoding: "utf8",
    env: { ...process.env, CLAUDE_PROJECT_DIR: projectDir },
  });

describe("pickTarget", () => {
  it("プロジェクトの中の8種の拡張子のファイルを、実体の絶対パスで選ぶ", () => {
    for (const ext of ["ts", "tsx", "js", "jsx", "mjs", "cjs", "mts", "cts"]) {
      const file = write(join(root, `a.${ext}`), "");
      expect(pickTarget({ tool_input: { file_path: `a.${ext}` } }, root)).toBe(file);
      expect(pickTarget({ tool_input: { file_path: file } }, root)).toBe(file);
    }
    // 「..」で始まる名前でも、プロジェクトの中なら選ぶ
    const dots = write(join(root, "..a.ts"), "");
    expect(pickTarget({ tool_input: { file_path: dots } }, root)).toBe(dots);
  });

  it("8種でない拡張子・プロジェクトの外・ないファイル・入力の欠けは対象にしない", () => {
    for (const name of ["a.md", "a.css", "a.mjsx", "a.ctsx"]) write(join(root, name), "");
    for (const name of ["a.md", "a.css", "a.mjsx", "a.ctsx", "none.ts"]) {
      expect(pickTarget({ tool_input: { file_path: name } }, root)).toBeNull();
    }
    expect(pickTarget({ tool_input: { file_path: write(join(outside, "x.ts"), "") } }, root)).toBeNull();
    expect(pickTarget({ tool_input: { file_path: "../outside/x.ts" } }, root)).toBeNull();
    expect(pickTarget({ tool_input: {} }, root)).toBeNull();
    expect(pickTarget({}, root)).toBeNull();
    expect(pickTarget(null, root)).toBeNull();
  });

  it("リンクの先がプロジェクトの外なら対象にしない（ファイルのリンク・親ディレクトリのリンク）", () => {
    write(join(outside, "x.js"), "let a = 1;\nexport { a };\n");
    symlinkSync(join(outside, "x.js"), join(root, "in.js"));
    symlinkSync(outside, join(root, "linked"));
    expect(pickTarget({ tool_input: { file_path: "in.js" } }, root)).toBeNull();
    expect(pickTarget({ tool_input: { file_path: "linked/x.js" } }, root)).toBeNull();
  });

  it("ディレクトリは対象にしない（名前が .ts で終わっても）", () => {
    mkdirSync(join(root, "folder.ts"));
    expect(pickTarget({ tool_input: { file_path: "folder.ts" } }, root)).toBeNull();
  });
});

describe("summarize・formatErrors", () => {
  it("メッセージは1行目だけを、200文字までにする（ソースの本文を出さない）", () => {
    expect(summarize("要約\n  12 | const secret = 'x'\n     ^")).toBe("要約");
    expect(summarize("a".repeat(300))).toBe(`${"a".repeat(200)}…`);
  });

  it("エラーだけを「パス:行:列 メッセージ（規則）」にし、警告は落とす", () => {
    const lines = formatErrors(
      [
        {
          filePath: join(root, "src/a.ts"),
          messages: [
            { severity: 2, line: 3, column: 7, message: "'x' is unused", ruleId: "no-unused-vars" },
            { severity: 1, line: 4, column: 1, message: "警告" },
            { severity: 2, line: 1, column: 1, message: "Parsing error\nソースの行", ruleId: null },
          ],
        },
      ],
      root,
    );
    expect(lines).toEqual(["src/a.ts:3:7 'x' is unused（no-unused-vars）", "src/a.ts:1:1 Parsing error"]);
  });
});

describe("resolveRoot", () => {
  it("同じリポジトリの別の worktree に移っていれば、その worktree のルートにする。ほかは開始時のまま", () => {
    const g = (cwd: string, ...args: string[]) => execFileSync("git", ["-C", cwd, ...args], { stdio: "ignore" });
    g(root, "init", "-q");
    g(root, "-c", "user.email=t@example.com", "-c", "user.name=t", "-c", "commit.gpgsign=false", "commit", "-q", "--allow-empty", "-m", "init");
    const wt = join(base, "wt");
    g(root, "worktree", "add", "-q", wt);
    expect(realpathSync(resolveRoot({ cwd: wt }, root))).toBe(realpathSync(wt));
    expect(resolveRoot({ cwd: outside }, root)).toBe(root);
    expect(resolveRoot({}, root)).toBe(root);
  });
});

describe("フックとして動かす", () => {
  it("直せるものは直し、残ったエラーを終了コード2で返す", () => {
    const file = write(join(root, "sample.js"), "let fixed = 1;\nconst unused = 2;\nexport { fixed };\n");
    const r = run({ tool_name: "Edit", tool_input: { file_path: file } });
    expect(r.status).toBe(2);
    expect(r.stderr).toContain("sample.js:2:");
    expect(r.stderr).toContain("no-unused-vars");
    expect(readFileSync(file, "utf8")).toContain("const fixed = 1;");
  });

  it("エラーがなければ 0 で、何も出さない", () => {
    const file = write(join(root, "clean.js"), "export const ok = 1;\n");
    const r = run({ tool_input: { file_path: file } });
    expect(r.status).toBe(0);
    expect(r.stderr).toBe("");
  });

  it("リンクの先がプロジェクトの外なら、そのファイルを書き換えない", () => {
    const target = write(join(outside, "x.js"), "let a = 1;\nexport { a };\n");
    symlinkSync(target, join(root, "in.js"));
    expect(run({ tool_input: { file_path: join(root, "in.js") } }).status).toBe(0);
    expect(readFileSync(target, "utf8")).toContain("let a = 1;");
  });

  it("エラーが多くても、出力を最後まで出す", () => {
    const body = Array.from({ length: 3000 }, (_, i) => `const unused${i} = ${i};`).join("\n");
    const file = write(join(root, "many.js"), `${body}\n`);
    const r = run({ tool_input: { file_path: file } });
    expect(r.status).toBe(2);
    expect(r.stderr).toContain("many.js:3000:");
  });

  it("対象外のファイル・ないファイル・壊れた入力は 0 で通す", () => {
    expect(run({ tool_input: { file_path: write(join(root, "a.md"), "") } }).status).toBe(0);
    expect(run({ tool_input: { file_path: join(root, "none.js") } }).status).toBe(0);
    expect(run("not json").status).toBe(0);
  });
});

describe(".claude/settings.json", () => {
  it("Edit・Write の直後にこのフックを回す", () => {
    const settings = JSON.parse(readFileSync(join(repo, ".claude/settings.json"), "utf8")) as {
      hooks: { PostToolUse: { matcher: string; hooks: { type: string; command: string }[] }[] };
    };
    const post = settings.hooks.PostToolUse.find((h) => h.matcher === "Edit|Write");
    expect(post?.hooks.map((h) => h.command)).toEqual(['node "$CLAUDE_PROJECT_DIR/scripts/agent-hooks/lint-edited.mjs"']);
  });
});
