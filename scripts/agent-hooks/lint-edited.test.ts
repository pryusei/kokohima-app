import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { formatErrors, pickTarget } from "./lint-edited.mjs";

// 編集の直後に ESLint のエラーを返すフック（docs/specs/T-126-agent-harness.md「テスト計画」）

const root = resolve(import.meta.dirname, "../..");
const script = join(root, "scripts/agent-hooks/lint-edited.mjs");

describe("pickTarget", () => {
  it("プロジェクトの中の JS・TS のファイルを絶対パスで選ぶ", () => {
    expect(pickTarget({ tool_input: { file_path: "apps/web/src/a.tsx" } }, root)).toBe(join(root, "apps/web/src/a.tsx"));
    expect(pickTarget({ tool_input: { file_path: join(root, "scripts/x.mjs") } }, root)).toBe(join(root, "scripts/x.mjs"));
    for (const ext of ["ts", "tsx", "js", "jsx", "mjs", "cjs", "mts", "cts"]) {
      expect(pickTarget({ tool_input: { file_path: `a.${ext}` } }, root)).not.toBeNull();
    }
  });

  it("JS・TS でないファイル・プロジェクトの外・入力の欠けは対象にしない", () => {
    expect(pickTarget({ tool_input: { file_path: "docs/agents/ui.md" } }, root)).toBeNull();
    expect(pickTarget({ tool_input: { file_path: "apps/web/src/index.css" } }, root)).toBeNull();
    expect(pickTarget({ tool_input: { file_path: "/etc/x.ts" } }, root)).toBeNull();
    expect(pickTarget({ tool_input: { file_path: "../other/x.ts" } }, root)).toBeNull();
    expect(pickTarget({ tool_input: {} }, root)).toBeNull();
    expect(pickTarget({}, root)).toBeNull();
    expect(pickTarget(null, root)).toBeNull();
  });
});

describe("formatErrors", () => {
  it("エラーだけを「パス:行:列 メッセージ（規則）」にし、警告は落とす", () => {
    const lines = formatErrors(
      [
        {
          filePath: join(root, "apps/api/src/a.ts"),
          messages: [
            { severity: 2, line: 3, column: 7, message: "'x' is unused", ruleId: "no-unused-vars" },
            { severity: 1, line: 4, column: 1, message: "警告" },
            { severity: 2, line: 1, column: 1, message: "Parsing error", ruleId: null },
          ],
        },
      ],
      root,
    );
    expect(lines).toEqual(["apps/api/src/a.ts:3:7 'x' is unused（no-unused-vars）", "apps/api/src/a.ts:1:1 Parsing error"]);
  });
});

describe("フックとして動かす", () => {
  let dir: string | undefined;
  afterEach(() => {
    if (dir) rmSync(dir, { recursive: true, force: true });
    dir = undefined;
  });

  const run = (input: string) =>
    spawnSync(process.execPath, [script], { input, encoding: "utf8", env: { ...process.env, CLAUDE_PROJECT_DIR: root } });

  it("直せるものは直し、残ったエラーを終了コード2で返す", () => {
    dir = mkdtempSync(join(root, "scripts/agent-hooks/.tmp-"));
    const file = join(dir, "sample.ts");
    writeFileSync(file, "let fixed = 1;\nconst unused = 2;\nexport { fixed };\n");
    const r = run(JSON.stringify({ tool_name: "Edit", tool_input: { file_path: file } }));
    expect(r.status).toBe(2);
    expect(r.stderr).toContain("no-unused-vars");
    expect(r.stderr).toContain("sample.ts:2:");
    // prefer-const は --fix で直る
    expect(readFileSync(file, "utf8")).toContain("const fixed = 1;");
  });

  it("エラーがなければ 0 で、何も出さない", () => {
    dir = mkdtempSync(join(root, "scripts/agent-hooks/.tmp-"));
    const file = join(dir, "clean.ts");
    writeFileSync(file, "export const ok = 1;\n");
    const r = run(JSON.stringify({ tool_input: { file_path: file } }));
    expect(r.status).toBe(0);
    expect(r.stderr).toBe("");
  });

  it("対象外のファイル・ないファイル・壊れた入力は 0 で通す", () => {
    expect(run(JSON.stringify({ tool_input: { file_path: join(root, "CLAUDE.md") } })).status).toBe(0);
    expect(run(JSON.stringify({ tool_input: { file_path: join(root, "no-such-file.ts") } })).status).toBe(0);
    expect(run("not json").status).toBe(0);
  });
});

describe(".claude/settings.json", () => {
  it("Edit・Write の直後にこのフックを回す", () => {
    const settings = JSON.parse(readFileSync(join(root, ".claude/settings.json"), "utf8")) as {
      hooks: { PostToolUse: { matcher: string; hooks: { type: string; command: string }[] }[] };
    };
    const post = settings.hooks.PostToolUse.find((h) => h.matcher === "Edit|Write");
    expect(post?.hooks.map((h) => h.command)).toEqual(['node "$CLAUDE_PROJECT_DIR/scripts/agent-hooks/lint-edited.mjs"']);
  });
});
