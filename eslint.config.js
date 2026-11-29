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
