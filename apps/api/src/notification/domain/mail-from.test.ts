import { describe, expect, it } from "vitest";
import { parseMailFrom } from "./mail-from";

// MAIL_FROM を Cloudflare の from に分ける（docs/specs/T-60-cloudflare-email.md「2.」）

describe("parseMailFrom", () => {
  it("表示名つきは { email, name } に分ける", () => {
    expect(parseMailFrom("ここ暇 <notify@kokohima.app>")).toEqual({ email: "notify@kokohima.app", name: "ここ暇" });
    expect(parseMailFrom("  ここ暇<notify@kokohima.app>  ")).toEqual({ email: "notify@kokohima.app", name: "ここ暇" });
  });

  it("アドレスだけの値は文字列のまま（name を空にして渡さない）", () => {
    expect(parseMailFrom("notify@kokohima.app")).toBe("notify@kokohima.app");
  });

  it("< > が欠けた値・表示名が空・空・未設定は null", () => {
    for (const v of [
      "ここ暇 <notify@kokohima.app",
      "ここ暇 notify@kokohima.app>",
      "ここ暇 notify@kokohima.app",
      "<notify@kokohima.app>",
      "ここ暇 <>",
      "ここ暇 <not-an-address>",
      "ここ暇 <a@b> <c@d>",
      "",
      "   ",
      undefined,
    ]) {
      expect(parseMailFrom(v), String(v)).toBeNull();
    }
  });
});
