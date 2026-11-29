import { join } from "node:path";
import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";

// API で console を直接使わない（ログは logEvent だけで出す）lint の設定を確かめる（docs/specs/T-64-log-allowlist.md「7.」「テスト計画」）

const root = join(import.meta.dirname, "../..");
const eslint = new ESLint({ cwd: root });

const API_FILE = "apps/api/src/jobs/dispatch.ts";
const LOGGER = "apps/api/src/shared/log/log.ts";
const TEST_FILE = "apps/api/src/jobs/dispatch.test.ts";

const severity = (rule: unknown) => (Array.isArray(rule) ? rule[0] : rule);

async function errorsOf(code: string, filePath = API_FILE) {
  const [result] = await eslint.lintText(code, { filePath: join(root, filePath) });
  return (result?.messages ?? []).filter((m) => m.severity === 2).map((m) => m.ruleId);
}

describe("lint の設定（console）", () => {
  it("apps/api/src のファイルでは no-restricted-globals（console）と no-restricted-properties（globalThis.console・self.console）が error", async () => {
    const config = await eslint.calculateConfigForFile(join(root, API_FILE));
    const globalsRule = config.rules["no-restricted-globals"];
    expect(severity(globalsRule)).toBe(2);
    expect(JSON.stringify(globalsRule)).toContain('"console"');
    const props = config.rules["no-restricted-properties"];
    expect(severity(props)).toBe(2);
    const restricted = (props as unknown[]).slice(1) as { object: string; property: string }[];
    expect(restricted.map((r) => `${r.object}.${r.property}`)).toEqual(expect.arrayContaining(["globalThis.console", "self.console"]));
  });

  it("ロガーとテストでは効かない", async () => {
    for (const file of [LOGGER, TEST_FILE]) {
      const config = await eslint.calculateConfigForFile(join(root, file));
      expect(config.rules["no-restricted-globals"], file).toBeUndefined();
      expect(config.rules["no-restricted-properties"], file).toBeUndefined();
    }
  });

  it.each([
    ["console.log(1);", "no-restricted-globals"],
    ["export const c = console;", "no-restricted-globals"],
    ["globalThis.console.log(1);", "no-restricted-properties"],
    ['globalThis["console"].log(1);', "no-restricted-properties"],
    ["self.console.log(1);", "no-restricted-properties"],
  ])("%s はエラーになる", async (code, rule) => {
    expect(await errorsOf(code)).toContain(rule);
  });

  it("ロガーとテストでは console を使える", async () => {
    expect(await errorsOf("console.log(1);", LOGGER)).not.toContain("no-restricted-globals");
    expect(await errorsOf("console.log(1);", TEST_FILE)).not.toContain("no-restricted-globals");
  });

  it("今の設定（zod の読み方・E2E 用のコード）は残っている", async () => {
    const config = await eslint.calculateConfigForFile(join(root, API_FILE));
    expect(severity(config.rules["no-restricted-syntax"])).toBe(2);
    expect(severity(config.rules["no-restricted-imports"])).toBe(2);
  });
});
