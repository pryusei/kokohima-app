import { z } from "zod/v4";

// 画面の CSP（script-src 'self'。docs/specs/T-12-release.md）では eval・new Function を許さない。
// Zod はオブジェクトのスキーマを作るときに new Function を試し、捕まえても CSP の違反が報告されるので、試さない設定にする（検証の結果は同じ）。
// 画面のビルドでは、`zod` の読み込みをすべてこのファイルに向ける（vite.config.ts の resolve.alias）。
// どの chunk でスキーマを作っても、作る前に必ずこの設定が済む（ESM は読み込んだ先を先に評価する）
z.config({ jitless: true });

// `zod` 本体（zod/index.js）と同じ形で書き出す
export * from "zod/v4";
export { z, z as default };
