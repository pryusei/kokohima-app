import js from "@eslint/js";
import jsxA11y from "eslint-plugin-jsx-a11y";
import reactHooks from "eslint-plugin-react-hooks";
import globals from "globals";
import tseslint from "typescript-eslint";

// zod は名前空間で読む（`import { z }` は使わない言語のファイルまで Worker と画面に入る。docs/specs/T-49-perf-small-fixes.md「1.」）
// （no-restricted-imports の importNames は `import * as z` も止めてしまうので、構文で `{ z }` だけを止める）
const ZOD_NAMED_Z = {
  selector: "ImportDeclaration[source.value='zod'] > ImportSpecifier[imported.name='z']",
  message: 'zod は `import * as z from "zod"` で読む（使わない言語のファイルを木の剪定で落とすため）',
};

const CONSOLE_MESSAGE = "API のログは shared/log/log.ts の logEvent で出す（出す項目は shared/log/events.ts の許可リストに足す。docs/specs/T-64-log-allowlist.md）";

export default tseslint.config(
  {
    ignores: [
      "**/node_modules/**",
      "**/dist/**",
      // iOS のアプリ用の画面のビルドと、それを写した Xcode のプロジェクトの中（docs/specs/T-72-ios-app.md）
      "**/dist-app/**",
      // プライバシー ポリシーと利用規約のプリレンダリングの入口のビルド（docs/specs/T-122-legal-static-pages.md）
      "**/dist-ssr/**",
      "apps/ios/ios/**",
      "**/.wrangler/**",
      "**/worker-configuration.d.ts",
      "playwright-report/**",
      "test-results/**",
      "infra/**",
      // ビルドの出力をまねた fixture（docs/specs/T-19-privacy-terms.md「5.」）
      "apps/api/test/fixtures/**",
      // 外部から取り込んだスキル（.claude/skills/THIRD_PARTY.md）。取り込んだファイルは編集しないので lint しない
      ".claude/skills/security-audit/**",
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ["**/*.{ts,tsx}"],
    rules: { "no-restricted-syntax": ["error", ZOD_NAMED_Z] },
  },
  {
    files: ["apps/web/**/*.{ts,tsx}"],
    languageOptions: { globals: globals.browser },
    plugins: { "react-hooks": reactHooks },
    rules: reactHooks.configs.recommended.rules,
  },
  {
    // アクセシビリティの lint（docs/specs/T-47-a11y.md「6.」決めたこと6）。誤検知は規則の設定で合わせ、
    // それでも合わない行だけ、その行に理由つきの eslint-disable-next-line を書く（ファイル全体・規則全体では止めない）
    files: ["apps/web/**/*.{ts,tsx}"],
    ...jsxA11y.flatConfigs.recommended,
  },
  {
    // 暇つぶしガチャの画面（docs/specs/T-84-gacha.md「セキュリティの要件3」）。描画は textContent と要素の組み立てだけ。
    // HTML を文字列から作る API・eval を止める。Cookie・localStorage・fetch も使わない（「認可と秘匿」）。
    // sessionStorage（直近に出た番号。docs/specs/T-86-gacha-spin.md 決めたこと4）は入口の main.ts だけで読み、画面には関数で渡す
    files: ["apps/web/src/gacha/**/*.ts"],
    // テストは Cookie・ストレージを読んで「使っていない」ことを確かめるので除く
    ignores: ["**/*.test.ts", "apps/web/src/gacha/main.ts"],
    rules: gachaRules({ allowSessionStorage: false }),
  },
  {
    files: ["apps/web/src/gacha/main.ts"],
    rules: gachaRules({ allowSessionStorage: true }),
  },
  {
    // Service Worker（docs/specs/T-07-notification.md）
    files: ["apps/web/public/sw.js"],
    languageOptions: { globals: globals.serviceworker },
  },
  {
    // E2E用の経路（テスト用ログインなど）が本番のコードから読み込まれないようにする
    files: ["apps/api/src/**/*.ts"],
    ignores: ["apps/api/src/e2e/**"],
    rules: {
      "no-restricted-imports": [
        "error",
        { patterns: [{ group: ["**/e2e", "**/e2e/**"], message: "E2E用のコードは src/e2e/entry.ts からだけ読み込む" }] },
      ],
    },
  },
  {
    // API のログは shared/log/log.ts の logEvent だけで出す（許可リストを通す。docs/specs/T-64-log-allowlist.md「7.」）。
    // no-console は `console.x()` の形しか見ないので、`console` という名前そのものと、globalThis・self の上の console を止める
    files: ["apps/api/src/**/*.ts"],
    ignores: ["apps/api/src/shared/log/log.ts", "**/*.test.ts"],
    rules: {
      "no-restricted-globals": ["error", { name: "console", message: CONSOLE_MESSAGE }],
      "no-restricted-properties": [
        "error",
        { object: "globalThis", property: "console", message: CONSOLE_MESSAGE },
        { object: "self", property: "console", message: CONSOLE_MESSAGE },
      ],
    },
  },
  {
    files: ["*.{js,ts}", "**/scripts/**/*.{js,mjs}", "e2e/**/*.ts", "**/vitest.config.ts", "**/vite.config.ts"],
    languageOptions: { globals: globals.node },
  },
);

/** 暇つぶしガチャの画面の禁止（docs/specs/T-84-gacha.md「セキュリティの要件3」「認可と秘匿」、docs/specs/T-86-gacha-spin.md） */
function gachaRules({ allowSessionStorage }) {
  // main.ts だけ、直近の番号（sessionStorage。T-86）と図鑑（localStorage。T-90）を読める
  const storage = [...(allowSessionStorage ? [] : ["localStorage", "sessionStorage"]), "indexedDB", "fetch", "XMLHttpRequest", "eval"];
  return {
    "no-eval": "error",
    "no-implied-eval": "error",
    "no-new-func": "error",
    "no-restricted-properties": [
      "error",
      ...["innerHTML", "outerHTML", "insertAdjacentHTML", "createContextualFragment", "srcdoc"].map((property) => ({
        property,
        message: "ガチャの画面は textContent と要素の組み立てだけで描く（docs/specs/T-84-gacha.md セキュリティの要件3）",
      })),
      // 別名（`const d = document; d.write()`・`win.localStorage`・`globalThis.fetch`）でも止まるよう、object を付けずに名前だけで止める
      ...["write", "writeln", "cookie"].map((property) => ({
        property,
        message: "ガチャの画面は document.write・Cookie を使わない（docs/specs/T-84-gacha.md）",
      })),
      ...storage.map((property) => ({
        property,
        message: "ガチャの画面は eval・ストレージ・fetch を使わない（sessionStorage・localStorage は main.ts だけ。docs/specs/T-84-gacha.md「認可と秘匿」・T-86）",
      })),
    ],
    "no-restricted-globals": [
      "error",
      ...storage.map((name) => ({
        name,
        message: "ガチャの画面は eval・ストレージ・fetch を使わない（sessionStorage・localStorage は main.ts だけ。docs/specs/T-84-gacha.md・T-86）",
      })),
    ],
  };
}
