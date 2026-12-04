// @vitest-environment node
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";

// 画面のコードに innerHTML・insertAdjacentHTML・document.write・eval がない（docs/specs/T-84-gacha.md「セキュリティの要件3」「テスト計画」）。
// sessionStorage（直近に出た番号。docs/specs/T-86-gacha-spin.md 決めたこと4）と localStorage（図鑑。docs/specs/T-90-gacha-v3.md）は、入口の main.ts だけで使える
// ESLint の設定で止め、その設定が効くことと、今のコードに使っていないことを確かめる

const root = join(import.meta.dirname, "../../../..");
const eslint = new ESLint({ cwd: root });
const FILE = join(root, "apps/web/src/gacha/app.ts");
const MAIN = join(root, "apps/web/src/gacha/main.ts");

async function errorsOf(code: string, filePath = FILE) {
  const [result] = await eslint.lintText(code, { filePath });
  return (result?.messages ?? []).filter((m) => m.severity === 2).map((m) => m.ruleId);
}

describe("lint の設定（ガチャの画面）", () => {
  it.each([
    ["document.body.innerHTML = '<b>x</b>';", "no-restricted-properties"],
    ["export const h = document.body.outerHTML;", "no-restricted-properties"],
    ["document.body.insertAdjacentHTML('beforeend', '<b>x</b>');", "no-restricted-properties"],
    ["document.body['innerHTML'] = 'x';", "no-restricted-properties"],
    ["document.write('<b>x</b>');", "no-restricted-properties"],
    ["document.writeln('x');", "no-restricted-properties"],
    ["export const c = document.cookie;", "no-restricted-properties"],
    ["eval('1');", "no-eval"],
    ["setTimeout('alert(1)', 1);", "no-implied-eval"],
    ["export const f = new Function('return 1');", "no-new-func"],
    ["localStorage.setItem('a', '1');", "no-restricted-globals"],
    ["sessionStorage.setItem('a', '1');", "no-restricted-globals"],
    ["window.localStorage.setItem('a', '1');", "no-restricted-properties"],
    ["void fetch('/api/v1/me');", "no-restricted-globals"],
    // 別名でも止まる
    ["const doc = document;\ndoc.write('<b>x</b>');", "no-restricted-properties"],
    ["export const c = (d: Document) => d.cookie;", "no-restricted-properties"],
    ["const win = window;\nwin.localStorage.setItem('a', '1');", "no-restricted-properties"],
    ["const win = window;\nvoid win.fetch('/api/v1/me');", "no-restricted-properties"],
    ["void globalThis.fetch('/api/v1/me');", "no-restricted-properties"],
    ["export const s = globalThis.localStorage;", "no-restricted-properties"],
    ["const win = window;\nwin.eval('1');", "no-restricted-properties"],
    ["export const s = self.sessionStorage;", "no-restricted-properties"],
  ])("%s はエラーになる", async (code, rule) => {
    expect(await errorsOf(code)).toContain(rule);
  });

  it("main.ts だけは sessionStorage・localStorage を使える。indexedDB・fetch・innerHTML は main.ts でも止まる", async () => {
    expect(await errorsOf("export const s = () => window.sessionStorage;\n", MAIN)).toEqual([]);
    expect(await errorsOf("export const s = () => window.localStorage;\n", MAIN)).toEqual([]);
    expect(await errorsOf("export const s = () => window.sessionStorage;\n")).toContain("no-restricted-properties");
    expect(await errorsOf("export const s = () => window.localStorage;\n")).toContain("no-restricted-properties");
    expect(await errorsOf("export const s = () => window.indexedDB;\n", MAIN)).toContain("no-restricted-properties");
    expect(await errorsOf("void fetch('/api/v1/me');\n", MAIN)).toContain("no-restricted-globals");
    expect(await errorsOf("document.body.innerHTML = 'x';\n", MAIN)).toContain("no-restricted-properties");
  });

  it("textContent と要素の組み立ては通る", async () => {
    expect(await errorsOf("const p = document.createElement('p');\np.textContent = 'x';\ndocument.body.append(p);\n")).toEqual([]);
  });

  it("ガチャの画面のコード（テストを除く）は lint を通り、禁止の名前を含まない", async () => {
    const files = readdirSync(import.meta.dirname).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"));
    expect(files.length).toBeGreaterThan(5);
    const results = await eslint.lintFiles(files.map((f) => join(import.meta.dirname, f)));
    expect(results.flatMap((r) => r.messages.filter((m) => m.severity === 2).map((m) => `${r.filePath}: ${m.ruleId}`))).toEqual([]);
    for (const f of files) {
      const code = readFileSync(join(import.meta.dirname, f), "utf8");
      expect(code, f).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML|createContextualFragment|\.write(?:ln)?\(|\.cookie\b|\beval\b|indexedDB|\bfetch\b|XMLHttpRequest/);
      if (f !== "main.ts") expect(code, f).not.toMatch(/sessionStorage|localStorage/);
    }
  }, 60_000);
});
