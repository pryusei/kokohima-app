// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import type { UserConfig, PluginOption } from "vite";
import defineWebConfig from "../vite.config";
import { demoLogin, parseRun } from "./login";

// 撮影用のログインの入口（docs/specs/T-88-demo-env.md 決めたこと4、「テスト計画」）

const run = JSON.stringify({
  runId: "abc",
  people: Object.fromEntries(
    [["me", "ゆう"], ["ren", "レン"], ["sakura", "さくら"], ["mio", "みお"], ["sota", "そうた"]].map(([r, n]) => [r, { key: `demo-abc-${r}`, displayName: n }]),
  ),
});
const ok = () =>
  new Response(null, { status: 204, headers: [["Set-Cookie", "__Host-kh_rt=x; Path=/; Secure; HttpOnly; SameSite=Lax"]] });

describe("撮影用のログインの入口", () => {
  it("決めた役なら、今の回の鍵と表示名でテスト用ログインを呼び、Cookie をそのまま渡して / へ", async () => {
    const login = vi.fn(async () => ok());
    const res = await demoLogin("?as=ren", () => run, login);
    expect(login).toHaveBeenCalledWith({ user: "demo-abc-ren", displayName: "レン" });
    expect(res).toEqual({ status: 302, location: "/", setCookies: ["__Host-kh_rt=x; Path=/; Secure; HttpOnly; SameSite=Lax"] });
  });

  it.each(["", "?as=", "?as=admin", "?as=%3Cscript%3E", "?as=ME", "?as=me2"])("as が決めた値でない（%s）なら 400 で、値を本文に入れずログインしない", async (search) => {
    const login = vi.fn(async () => ok());
    const res = await demoLogin(search, () => run, login);
    expect(res.status).toBe(400);
    expect("body" in res && res.body).not.toMatch(/script|admin|ME|me2/);
    expect(login).not.toHaveBeenCalled();
  });

  it("見本がまだない・壊れているなら 400（demo:seed を案内）", async () => {
    for (const text of [null, "", "{", "{}", JSON.stringify({ people: { me: { key: 1 } } })]) {
      const res = await demoLogin("?as=me", () => text, async () => ok());
      expect(res, String(text)).toEqual({ status: 400, body: expect.stringContaining("pnpm demo:seed") });
    }
    expect(parseRun(run)?.people.mio.displayName).toBe("みお");
  });

  it("テスト用ログインが 204 でなければ 502（本番の環境・ふつうの API には向かない）", async () => {
    const res = await demoLogin("?as=me", () => run, async () => new Response(null, { status: 404 }));
    expect(res.status).toBe(502);
  });
});

type ConfigFn = (env: { mode: string; command: "build" | "serve"; isSsrBuild: boolean; isPreview: boolean }) => UserConfig;
const names = (plugins: PluginOption[] | undefined): string[] =>
  (plugins ?? []).flat(Infinity as 1).flatMap((p) => (p && typeof p === "object" && "name" in p ? [String(p.name)] : []));

describe("撮影用のログインの入口が入るのは pnpm demo:web だけ", () => {
  const configOf = (command: "build" | "serve", mode: string) =>
    (defineWebConfig as unknown as ConfigFn)({ mode, command, isSsrBuild: false, isPreview: false });

  it("開発サーバーで DEMO=1 のときだけ入る。ビルド（本番・iOS）と、ふつうの開発サーバーには入らない", () => {
    vi.stubEnv("DEMO", "1");
    try {
      expect(names(configOf("serve", "development").plugins)).toContain("kokohima-demo-login");
      expect(names(configOf("build", "production").plugins)).not.toContain("kokohima-demo-login");
      expect(names(configOf("build", "app").plugins)).not.toContain("kokohima-demo-login");
    } finally {
      vi.unstubAllEnvs();
    }
    expect(names(configOf("serve", "development").plugins)).not.toContain("kokohima-demo-login");
  });
});
