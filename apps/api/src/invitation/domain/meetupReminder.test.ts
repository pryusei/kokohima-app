import { describe, expect, it } from "vitest";
import { reminderDecision, reminderDueAt, remindableStartsBefore } from "./meetupReminder";

// 会う前日・当日の知らせの時刻（docs/specs/T-110-meetup-reminder.md「振る舞い 1.」）。時刻はどれも日本時間で書き、UTC に直して渡す

/** 日本時間の「2026-10-11 19:00」→ Unixミリ秒 */
const jst = (s: string) => Date.parse(`${s.replace(" ", "T")}:00+09:00`);
const MINUTE = 60 * 1000;

describe("知らせる時刻", () => {
  it.each([
    // 夜の予定（17時から）は当日の9時
    ["2026-10-11 17:00", "2026-10-11 09:00"],
    ["2026-10-11 19:00", "2026-10-11 09:00"],
    ["2026-10-11 23:59", "2026-10-11 09:00"],
    // 朝・昼の予定（0時〜16:59）は前の日の20時
    ["2026-10-11 16:59", "2026-10-10 20:00"],
    ["2026-10-11 12:00", "2026-10-10 20:00"],
    ["2026-10-11 09:00", "2026-10-10 20:00"],
    ["2026-10-11 00:00", "2026-10-10 20:00"],
    // 月・年をまたぐ
    ["2026-11-01 10:00", "2026-10-31 20:00"],
    ["2027-01-01 00:30", "2026-12-31 20:00"],
  ])("開始 %s → %s", (start, due) => {
    expect(reminderDueAt(jst(start))).toBe(jst(due));
  });

  it("知らせる時刻はいつも夜（22時〜7時）の外", () => {
    for (let t = jst("2026-10-11 00:00"); t < jst("2026-10-13 00:00"); t += 15 * MINUTE) {
      const hour = new Date(reminderDueAt(t) + 9 * 60 * MINUTE).getUTCHours();
      expect([9, 20]).toContain(hour);
    }
  });
});

describe("いま知らせる予定の開始の上限", () => {
  it.each([
    ["2026-10-11 00:00", "2026-10-11 17:00"],
    ["2026-10-11 08:59", "2026-10-11 17:00"],
    ["2026-10-11 09:00", "2026-10-12 00:00"],
    ["2026-10-11 19:59", "2026-10-12 00:00"],
    ["2026-10-11 20:00", "2026-10-12 17:00"],
    ["2026-10-11 23:59", "2026-10-12 17:00"],
  ])("いま %s → %s より前に始まる予定", (now, before) => {
    expect(remindableStartsBefore(jst(now))).toBe(jst(before));
  });

  it("上限より前に始まる予定はどれも知らせる時刻を過ぎていて、上限からの予定はまだ（15分ごとに2日分を確かめる）", () => {
    for (let now = jst("2026-10-11 00:00"); now < jst("2026-10-13 00:00"); now += 15 * MINUTE) {
      const before = remindableStartsBefore(now);
      for (let start = now + MINUTE; start < now + 2 * 24 * 60 * MINUTE; start += 15 * MINUTE) {
        expect({ now, start, due: reminderDueAt(start) <= now }).toEqual({ now, start, due: start < before });
      }
    }
  });
});

describe("いま知らせるか", () => {
  const start = jst("2026-10-11 19:00");
  const due = jst("2026-10-11 09:00");
  const before = due - 24 * 60 * MINUTE;

  it("知らせる時刻の前は待つ。ちょうどから送る", () => {
    expect(reminderDecision({ startsAt: start, createdAt: before }, due - 1)).toBe("wait");
    expect(reminderDecision({ startsAt: start, createdAt: before }, due)).toBe("send");
    // 遅れても、始まる前なら送る
    expect(reminderDecision({ startsAt: start, createdAt: before }, start - 1)).toBe("send");
  });

  it("知らせる時刻からあとに決まった予定と、もう始まった予定は送らない", () => {
    expect(reminderDecision({ startsAt: start, createdAt: due - 1 }, due)).toBe("send");
    expect(reminderDecision({ startsAt: start, createdAt: due }, due)).toBe("skip");
    expect(reminderDecision({ startsAt: start, createdAt: due + MINUTE }, due + 2 * MINUTE)).toBe("skip");
    expect(reminderDecision({ startsAt: start, createdAt: before }, start)).toBe("skip");
  });
});
