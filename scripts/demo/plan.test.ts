import { describe, expect, it } from "vitest";
import { DEMO_AVAILABILITY, DEMO_INVITES, DEMO_PEOPLE, DEMO_ROLES, FRIEND_ROLES, demoKey, demoRun, jstDate } from "./plan";

// 撮影用の見本の中身（docs/specs/T-88-demo-env.md「テスト計画」）

describe("見本の人", () => {
  it("主人公と友達4人。最初の友達はレン（動画の固定のキャラクター）", () => {
    expect(DEMO_PEOPLE).toEqual({ me: "ゆう", ren: "レン", sakura: "さくら", mio: "みお", sota: "そうた" });
    expect(FRIEND_ROLES).toEqual(["ren", "sakura", "mio", "sota"]);
  });

  it("テスト用ログインの鍵は回ごとの印つきで、テスト用ログインの形（^[a-z0-9-]{1,64}$）に合う", () => {
    for (const role of DEMO_ROLES) expect(demoKey(role, "mx4mhzn1")).toMatch(/^[a-z0-9-]{1,64}$/);
    expect(demoKey("ren", "abc")).toBe("demo-abc-ren");
    expect(demoKey("ren", "abc")).not.toBe(demoKey("ren", "abd"));
    for (const bad of ["", "ABC", "a-b", "a".repeat(21), "../x"]) expect(() => demoKey("me", bad), bad).toThrow();
  });

  it("今の回の見本（.demo/current.json）に、全員の鍵と表示名が入る", () => {
    const run = demoRun("abc", new Date("2026-12-01T03:00:00Z"));
    expect(run.runId).toBe("abc");
    expect(run.seededAt).toBe("2026-12-01T03:00:00.000Z");
    expect(run.people.ren).toEqual({ key: "demo-abc-ren", displayName: "レン" });
    expect(Object.keys(run.people)).toEqual(DEMO_ROLES);
  });
});

describe("見本の日付（決めたこと3）", () => {
  it("日本時間の今日から相対で作る（日付の変わり目・月末・年末）", () => {
    // 日本時間 2026-12-01 23:30（UTC 14:30）
    expect(jstDate(new Date("2026-12-01T14:30:00Z"), 0)).toBe("2026-12-01");
    expect(jstDate(new Date("2026-12-01T14:30:00Z"), 1)).toBe("2026-12-02");
    // UTC ではまだ前の日でも、日本時間では次の日
    expect(jstDate(new Date("2026-11-30T15:30:00Z"), 0)).toBe("2026-12-01");
    expect(jstDate(new Date("2026-11-28T00:00:00Z"), 3)).toBe("2026-12-01");
    expect(jstDate(new Date("2026-12-28T00:00:00Z"), 6)).toBe("2027-01-03");
  });

  it("ここ暇は d1〜d6 だけ（過ぎた時間帯がある今日は使わない）。友達の暇は複数の日に光る", () => {
    for (const a of DEMO_AVAILABILITY) {
      expect(a.day).toBeGreaterThanOrEqual(1);
      expect(a.day).toBeLessThanOrEqual(6);
    }
    const friendSlots = DEMO_AVAILABILITY.filter((a) => a.role !== "me");
    expect(friendSlots).toHaveLength(8);
    expect(new Set(friendSlots.map((a) => a.day)).size).toBeGreaterThanOrEqual(5);
    expect(DEMO_AVAILABILITY.filter((a) => a.role === "me")).toEqual([{ role: "me", day: 4, preset: "夜" }]);
    expect(DEMO_AVAILABILITY.filter((a) => a.role === "ren").map((a) => [a.day, a.preset])).toEqual([[1, "夜"], [3, "夕方"], [5, "昼"]]);
  });

  it("誘いの見本は相手の暇の枠から作る。レンへの誘いは入れない（撮影で作る）", () => {
    for (const inv of DEMO_INVITES) {
      expect(DEMO_AVAILABILITY.some((a) => a.role === inv.to && a.day === inv.day && a.preset === inv.preset), JSON.stringify(inv)).toBe(true);
      expect(inv.to).not.toBe("ren");
    }
    expect(DEMO_INVITES.filter((i) => i.accept)).toEqual([{ from: "me", to: "mio", day: 1, preset: "夕方", accept: true }]);
    expect(DEMO_INVITES.filter((i) => !i.accept)).toEqual([{ from: "sakura", to: "me", day: 4, preset: "夜", accept: false }]);
  });
});
