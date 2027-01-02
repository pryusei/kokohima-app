import { describe, expect, it } from "vitest";
import { clientErrorReportSchema } from "./clientError";

// 画面のエラーの報告の入力（docs/specs/T-18-client-errors.md「API」）

const ok = { kind: "render", name: "TypeError", route: "/invites/:id", appVersion: "a1b2c3d" };
const valid = (body: unknown) => clientErrorReportSchema.safeParse(body).success;

describe("clientErrorReportSchema", () => {
  it("決めた値の一覧から選んだ4項目を受け取る", () => {
    expect(clientErrorReportSchema.parse(ok)).toEqual(ok);
    expect(valid({ ...ok, appVersion: "202611291530" })).toBe(true);
    expect(valid({ ...ok, appVersion: "0123456789ab" })).toBe(true);
  });

  it("知らない項目（message・stack・userId）は受けない", () => {
    for (const extra of ["message", "stack", "userId"]) expect(valid({ ...ok, [extra]: "x" }), extra).toBe(false);
  });

  it("一覧にない kind・name・route と、形の違う appVersion は受けない", () => {
    expect(valid({ ...ok, kind: "fatal" })).toBe(false);
    expect(valid({ ...ok, name: "MyError" })).toBe(false);
    expect(valid({ ...ok, route: "/invites/6f1c1f9e-6c2a-4c55-9b7e-2d1f0b0c4a11" })).toBe(false);
    expect(valid({ ...ok, route: "/install" })).toBe(false);
    for (const v of ["a1b2c3", "A1B2C3D", "a1b2c3d4e5f6a", "2026112915301", "dev", ""]) {
      expect(valid({ ...ok, appVersion: v }), v).toBe(false);
    }
  });

  it("項目が欠けると受けない", () => {
    for (const key of Object.keys(ok)) {
      expect(valid(Object.fromEntries(Object.entries(ok).filter(([k]) => k !== key))), key).toBe(false);
    }
  });
});
