import { describe, expect, it } from "vitest";
import { APP_SHELL_PATTERNS, appShellMarkers } from "../scripts/lib/app-shell.mjs";
import { appCsp } from "../../web/src/native/appCsp";
import { PAGE_CSP } from "../src/http/securityHeaders";

// iOS のアプリ用のビルドと Web の本番のビルドを分ける検査（docs/specs/T-72-ios-app.md「2.」「振る舞い 7.」）

describe("Web の本番のビルドに Capacitor が入っていないことの検査", () => {
  it("Capacitor のプラグインの読み込み・名前があれば見つかる", () => {
    expect(appShellMarkers('import{Browser}from"@capacitor/browser"')).toEqual([APP_SHELL_PATTERNS[0]]);
    expect(appShellMarkers("window.Capacitor.isNativePlatform()")).toEqual([APP_SHELL_PATTERNS[1]]);
  });

  it("アプリの案内の一文や、ほかのコードでは見つからない", () => {
    expect(appShellMarkers("アプリでのログインは、次の更新で使えるようになります")).toEqual([]);
    expect(appShellMarkers('const MODE="production"')).toEqual([]);
  });
});

describe("アプリ用のビルドの CSP（index.html の meta）", () => {
  const csp = appCsp(PAGE_CSP, "https://kokohima.app");
  const directives = (value: string) => value.split(";").map((d) => d.trim());

  it("Worker の画面の CSP と同じで、connect-src と img-src に公開のオリジンを足す", () => {
    const page = directives(PAGE_CSP).filter((d) => !d.startsWith("frame-ancestors"));
    expect(directives(csp)).toEqual(
      page.map((d) => (d.startsWith("connect-src ") || d.startsWith("img-src ") ? `${d} https://kokohima.app` : d)),
    );
    expect(directives(csp)).toContain("connect-src 'self' https://kokohima.app");
    expect(directives(csp)).toContain("img-src 'self' data: https://kokohima.app");
  });

  it("meta では効かない frame-ancestors を入れない。script・style はインラインを許さないまま", () => {
    expect(csp).not.toContain("frame-ancestors");
    expect(directives(csp)).toContain("script-src 'self'");
    expect(directives(csp)).toContain("style-src 'self'");
  });
});
