import { describe, expect, it, vi } from "vitest";
import { ApiError } from "../api/client";
import {
  createRules,
  hasGroup,
  outcomeText,
  ruleErrorReason,
  sortWeekdays,
  toggleGroup,
  toggleWeekday,
  WEEKDAY_GROUP,
  weekdayOfDate,
  weekdaysText,
  WEEKEND_GROUP,
} from "./recurrence";

// くり返しを曜日をまとめて入れる（docs/specs/T-109-recurrence-multi-weekday.md「1.」）。0 が日曜

describe("曜日の選び方", () => {
  it("1つの曜日のチップは、押すたびに足す・外す。並びは月曜から", () => {
    expect(toggleWeekday([], 3)).toEqual([3]);
    expect(toggleWeekday([3], 0)).toEqual([3, 0]);
    expect(toggleWeekday([3, 0], 1)).toEqual([1, 3, 0]);
    expect(toggleWeekday([1, 3, 0], 3)).toEqual([1, 0]);
  });

  it("「平日」：全部選んでいなければ月〜金を足し（土日はそのまま）、全部選んでいれば月〜金を外す", () => {
    expect(toggleGroup([], WEEKDAY_GROUP)).toEqual([1, 2, 3, 4, 5]);
    expect(toggleGroup([2, 6], WEEKDAY_GROUP)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(toggleGroup([1, 2, 3, 4, 5, 6], WEEKDAY_GROUP)).toEqual([6]);
    expect(hasGroup([1, 2, 3, 4, 5], WEEKDAY_GROUP)).toBe(true);
    expect(hasGroup([1, 2, 3, 4], WEEKDAY_GROUP)).toBe(false);
  });

  it("「土日」も同じ。「平日」と「土日」で毎日になる", () => {
    expect(toggleGroup([], WEEKEND_GROUP)).toEqual([6, 0]);
    expect(toggleGroup(toggleGroup([], WEEKDAY_GROUP), WEEKEND_GROUP)).toEqual([1, 2, 3, 4, 5, 6, 0]);
    expect(toggleGroup([6, 0, 1], WEEKEND_GROUP)).toEqual([1]);
    expect(hasGroup([6], WEEKEND_GROUP)).toBe(false);
  });

  it("曜日の書き方：3つ以上続けば「〜」、ほかは「・」", () => {
    expect(weekdaysText([1, 2, 3, 4, 5])).toBe("月〜金");
    expect(weekdaysText([6, 0])).toBe("土・日");
    expect(weekdaysText([5, 1, 3])).toBe("月・水・金");
    expect(weekdaysText([1, 2, 3, 6])).toBe("月〜水・土");
    expect(weekdaysText([0, 1, 2, 3, 4, 5, 6])).toBe("月〜日");
    expect(weekdaysText([0])).toBe("日");
    expect(sortWeekdays([0, 6, 1, 1])).toEqual([1, 6, 0]);
  });

  it("日付の曜日", () => {
    expect(weekdayOfDate("2026-10-11")).toBe(0);
    expect(weekdayOfDate("2026-10-14")).toBe(3);
  });
});

describe("送り方（月曜から順に1つずつ）", () => {
  it("選んだ曜日を月曜から1つずつ送り、前の応答を待ってから次を送る", async () => {
    const order: number[] = [];
    let inFlight = 0;
    const send = vi.fn(async (weekday: number) => {
      inFlight++;
      expect(inFlight).toBe(1);
      order.push(weekday);
      await Promise.resolve();
      inFlight--;
      return `rule-${weekday}`;
    });
    const outcome = await createRules([0, 6, 3], send);
    expect(order).toEqual([3, 6, 0]);
    expect(outcome).toEqual({
      made: [
        { weekday: 3, rule: "rule-3" },
        { weekday: 6, rule: "rule-6" },
        { weekday: 0, rule: "rule-0" },
      ],
      failed: [],
      error: null,
    });
  });

  it("409（重なり・上限）はその曜日だけ作れず、次の曜日を送る", async () => {
    const conflict = new ApiError(409, "invalid_state");
    const send = vi.fn(async (weekday: number) => {
      if (weekday === 2 || weekday === 4) throw conflict;
      return weekday;
    });
    const outcome = await createRules([1, 2, 3, 4, 5], send);
    expect(send).toHaveBeenCalledTimes(5);
    expect(outcome.made.map((m) => m.weekday)).toEqual([1, 3, 5]);
    expect(outcome.failed).toEqual([2, 4]);
    expect(outcome.error).toBe(conflict);
    expect(outcomeText(outcome)).toBe("月・水・金は毎週ここ暇にしました。火・木は作れませんでした。同じ曜日のくり返しと重なっているか、作れる数（20個）の上限です。");
  });

  it("5xx・通信できない・400・同じキーの送信中は、そこで止めて残りを送らない", async () => {
    for (const error of [new ApiError(503), new ApiError(0), new ApiError(400, "validation_failed"), new ApiError(409, "request_in_progress")]) {
      const send = vi.fn(async (weekday: number) => {
        if (weekday === 2) throw error;
        return weekday;
      });
      const outcome = await createRules([1, 2, 3, 4, 5], send);
      expect(send).toHaveBeenCalledTimes(2);
      expect(outcome.made.map((m) => m.weekday)).toEqual([1]);
      expect(outcome.failed).toEqual([2, 3, 4, 5]);
      expect(outcome.error).toBe(error);
    }
  });

  it("1つも作れなければ、今の文言（作れませんでした。＋理由）", async () => {
    const outcome = await createRules([6], async () => {
      throw new ApiError(409, "invalid_state");
    });
    expect(outcomeText(outcome)).toBe("作れませんでした。同じ曜日のくり返しと重なっているか、作れる数（20個）の上限です。");
  });

  it("理由の文言", () => {
    expect(ruleErrorReason(new ApiError(409, "idempotency_key_mismatch"))).toBe("もう一度お試しください。");
    expect(ruleErrorReason(new ApiError(400))).toBe("15分単位で、30分以上、日をまたがない時間を選んでください。");
    expect(ruleErrorReason(new ApiError(503))).toBe("通信状態を確認して、もう一度お試しください。");
    expect(ruleErrorReason(new TypeError("offline"))).toBe("通信状態を確認して、もう一度お試しください。");
  });
});
