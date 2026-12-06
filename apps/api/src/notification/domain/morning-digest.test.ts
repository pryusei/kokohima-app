import { describe, expect, it } from "vitest";
import {
  isMorningDigestLate,
  morningDigestBody,
  morningDigestCount,
  morningDigestDayOf,
  morningDigestPayloadOf,
  nightWindowOf,
} from "./morning-digest";

// 朝のまとめの時刻と数え方（docs/specs/T-105-morning-digest.md「振る舞い」）

describe("まとめを積む時間（日本時間の7時台）", () => {
  it.each([
    ["2026-10-10T21:59:59.999Z", null],
    ["2026-10-10T22:00:00.000Z", "2026-10-11"],
    ["2026-10-10T22:59:59.999Z", "2026-10-11"],
    ["2026-10-10T23:00:00.000Z", null],
    ["2026-10-11T03:00:00.000Z", null],
    // 年をまたぐ日付（東京の1月1日 7:00）
    ["2026-12-31T22:30:00.000Z", "2027-01-01"],
  ])("%s → %s", (at, day) => {
    expect(morningDigestDayOf(Date.parse(at))).toBe(day);
  });
});

describe("数える範囲（前の日の7時から当日の7時まで）", () => {
  it("from を含み to を含まない24時間", () => {
    expect(nightWindowOf("2026-10-11")).toEqual({
      from: Date.parse("2026-10-09T22:00:00Z"),
      to: Date.parse("2026-10-10T22:00:00Z"),
    });
  });

  it("形の違う日付・ない日付は null", () => {
    for (const day of ["2026-02-31", "2026-13-01", "2026-1-01", "x", ""]) expect(nightWindowOf(day)).toBeNull();
  });
});

describe("遅れて届いたまとめ", () => {
  it("日本時間の正午（03:00Z）からは遅れ。形の違う日付も遅れ", () => {
    expect(isMorningDigestLate("2026-10-11", Date.parse("2026-10-11T02:59:59.999Z"))).toBe(false);
    expect(isMorningDigestLate("2026-10-11", Date.parse("2026-10-11T03:00:00Z"))).toBe(true);
    expect(isMorningDigestLate("2026-02-31", 0)).toBe(true);
  });
});

describe("件数", () => {
  const rows = [
    { kind: "invite_received" as const, n: 2 },
    { kind: "broadcast_received" as const, n: 1 },
    { kind: "friend_added" as const, n: 3 },
  ];

  it("設定の行がなければ全部数える", () => {
    expect(morningDigestCount(rows, null)).toBe(6);
  });

  it("止めた種別の分は数えない", () => {
    expect(morningDigestCount(rows, { invites: 0, broadcasts: 1, friends: 1 })).toBe(4);
    expect(morningDigestCount(rows, { invites: 0, broadcasts: 0, friends: 0 })).toBe(0);
  });

  it("種別のない種類（新しい端末でのログイン）は数えない", () => {
    expect(morningDigestCount([{ kind: "new_login", n: 1 }], null)).toBe(0);
  });
});

describe("中身", () => {
  it("件数だけの文。形は { v: 1, id, body }、id は日付ごと", () => {
    expect(morningDigestBody(2)).toBe("夜のあいだに、お知らせが2件あります");
    expect(JSON.parse(morningDigestPayloadOf("2026-10-11", 2))).toEqual({
      v: 1,
      id: "digest-2026-10-11",
      body: "夜のあいだに、お知らせが2件あります",
    });
  });
});
