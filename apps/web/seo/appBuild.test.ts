// @vitest-environment node
import { describe, expect, it } from "vitest";
import type { PluginOption, UserConfig } from "vite";
import defineWebConfig from "../vite.config";

// robots.txt・sitemap.xml・404 のページは、iOS のアプリ用のビルド（--mode app）に入れない（docs/specs/T-87-seo-basics.md 決めたこと1・4）

type ConfigFn = (env: { mode: string; command: "build"; isSsrBuild: boolean; isPreview: boolean }) => UserConfig;
const configOf = (mode: string) => (defineWebConfig as unknown as ConfigFn)({ mode, command: "build", isSsrBuild: false, isPreview: false });

const pluginNames = (plugins: PluginOption[] | undefined): string[] =>
  (plugins ?? []).flat(Infinity as 1).flatMap((p) => (p && typeof p === "object" && "name" in p ? [String(p.name)] : []));

const inputs = (config: UserConfig) => Object.keys((config.build?.rollupOptions?.input ?? {}) as Record<string, string>);

describe("iOS のアプリ用のビルド", () => {
  it("Web のビルドには robots.txt・sitemap.xml のプラグインと 404 のページの入口がある", () => {
    const web = configOf("production");
    expect(pluginNames(web.plugins)).toContain("kokohima-seo-files");
    expect(inputs(web)).toEqual(expect.arrayContaining(["index", "landing", "gacha", "notfound"]));
  });

  it("--mode app には入らない（入口は index だけ）", () => {
    const app = configOf("app");
    expect(pluginNames(app.plugins)).not.toContain("kokohima-seo-files");
    expect(inputs(app)).toEqual(["index"]);
  });
});
