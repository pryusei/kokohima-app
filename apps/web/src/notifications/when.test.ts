import { describe, expect, it } from "vitest";
import { notificationWhen, receivedAtText, slotStartText } from "./when";

// お知らせの行の日時（docs/specs/T-115-wording.md「1.」）。今は 2026-12-05（土）12:00（東京）

const NOW = Date.parse("2026-12-05T03:00:00.000Z");
const ago = (ms: number) => new Date(NOW - ms).toISOString();
const MIN = 60 * 1000;
const HOUR = 60 * MIN;

describe("届いた時刻", () => {
  it("1分より前は「たった今」、1時間より前は「N分前」、1日より前は「N時間前」", () => {
    expect(receivedAtText(ago(30 * 1000), NOW)).toBe("たった今");
    expect(receivedAtText(ago(3 * MIN), NOW)).toBe("3分前");
    expect(receivedAtText(ago(59 * MIN + 59 * 1000), NOW)).toBe("59分前");
    expect(receivedAtText(ago(HOUR), NOW)).toBe("1時間前");
    expect(receivedAtText(ago(24 * HOUR - 1), NOW)).toBe("23時間前");
  });

  it("それより前は、前の日なら「昨日」、その前は日付。年が違えば年を付ける", () => {
    expect(receivedAtText(ago(24 * HOUR), NOW)).toBe("昨日");
    // 12/4（金）0:30（東京）
    expect(receivedAtText("2026-12-03T15:30:00.000Z", NOW)).toBe("昨日");
    // 12/3（木）23:59（東京）
    expect(receivedAtText("2026-12-03T14:59:00.000Z", NOW)).toBe("12/3（木）");
    expect(receivedAtText("2025-12-30T03:00:00.000Z", NOW)).toBe("2025/12/30（火）");
  });

  it("端末の時計がずれて先の時刻になっていても「たった今」", () => {
    expect(receivedAtText(new Date(NOW + 5 * MIN).toISOString(), NOW)).toBe("たった今");
  });
});

describe("予定の日付と1行", () => {
  it("予定の日付は開始の日付と時刻（東京）。あれば前に置いて「・」でつなぐ", () => {
    expect(slotStartText("2026-12-06T10:00:00.000Z")).toBe("12/6（日） 19:00〜");
    expect(notificationWhen({ startsAt: "2026-12-06T10:00:00.000Z", createdAt: ago(3 * MIN) }, NOW)).toBe("12/6（日） 19:00〜 ・ 3分前");
    expect(notificationWhen({ startsAt: null, createdAt: ago(24 * HOUR) }, NOW)).toBe("昨日");
  });
});
