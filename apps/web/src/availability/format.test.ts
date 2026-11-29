import { describe, expect, it } from "vitest";
import { isNightTime } from "./format";

// 夜中の判定（docs/specs/T-65-review-small-fixes.md「3.」）。東京（UTC+9）の 0:00〜5:59 が夜中
describe("isNightTime", () => {
  const at = (iso: string) => Date.parse(iso);

  it("23:59 は夜中でない、0:00 は夜中", () => {
    expect(isNightTime(at("2026-10-10T14:59:59Z"))).toBe(false); // 東京 23:59:59
    expect(isNightTime(at("2026-10-10T15:00:00Z"))).toBe(true); // 東京 0:00
  });

  it("5:59 は夜中、6:00 は夜中でない", () => {
    expect(isNightTime(at("2026-10-10T20:59:59Z"))).toBe(true); // 東京 5:59:59
    expect(isNightTime(at("2026-10-10T21:00:00Z"))).toBe(false); // 東京 6:00
  });

  it("昼（15:20）は夜中でない", () => {
    expect(isNightTime(at("2026-10-10T06:20:00Z"))).toBe(false);
  });
});
