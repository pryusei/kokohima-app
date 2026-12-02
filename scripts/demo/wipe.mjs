// 撮影用のローカルの D1 と今の回の見本を消す（docs/specs/T-88-demo-env.md 決めたこと6）。pnpm demo:api を止めてから回す。
// 消すのは .wrangler/state-demo（撮影用だけの置き場所）と .demo だけ。E2E の .wrangler/state・本番には触れない
import { rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
for (const path of [join(root, "apps", "api", ".wrangler", "state-demo"), join(root, ".demo")]) {
  rmSync(path, { recursive: true, force: true });
  console.log(`消しました：${path}`);
}
console.log("次に pnpm demo:api を起動し、pnpm demo:seed で見本を入れてください。");
