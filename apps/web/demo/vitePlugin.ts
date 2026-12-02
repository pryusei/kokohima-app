import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { Plugin } from "vite";
import { DEMO_LOGIN_PATH, demoLogin } from "./login";

// 撮影用のログインの入口を、画面の開発サーバーに足す（docs/specs/T-88-demo-env.md 決めたこと4）。
// vite.config.ts が、開発サーバー（serve）で DEMO=1 のときだけ読み込む。ビルドには入らない（apply: "serve"）
const CURRENT = fileURLToPath(new URL("../../../.demo/current.json", import.meta.url));

export function demoLoginPlugin(api: string): Plugin {
  return {
    name: "kokohima-demo-login",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const [path = "", query = ""] = (req.url ?? "").split("?");
        if (path !== DEMO_LOGIN_PATH || req.method !== "GET") return next();
        const result = await demoLogin(
          `?${query}`,
          () => (existsSync(CURRENT) ? readFileSync(CURRENT, "utf8") : null),
          (body) => fetch(`${api}/__e2e__/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
        ).catch(() => ({ status: 502 as const, body: "テスト用ログインに届きません。pnpm demo:api が動いているか確かめてください。" }));
        if (result.status === 302) {
          res.statusCode = 302;
          res.setHeader("Set-Cookie", result.setCookies);
          res.setHeader("Location", result.location);
          res.setHeader("Cache-Control", "no-store");
          res.end();
          return;
        }
        res.statusCode = result.status;
        res.setHeader("Content-Type", "text/plain; charset=utf-8");
        res.end(result.body);
      });
    },
  };
}
