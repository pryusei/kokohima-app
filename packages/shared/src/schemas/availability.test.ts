import { describe, expect, it } from "vitest";
import * as z from "zod";
import {
  friendAvailabilitySchema,
  legacyLabelOf,
  myAvailabilitySchema,
  presetNameSchema,
  presetsInputSchema,
  rangeQuerySchema,
  recurrenceRuleSchema,
  slotSchema,
} from "./availability";
import { publicProfileSchema } from "./social";

describe("rangeQuerySchema", () => {
  it("from < to の範囲を受け付ける", () => {
    expect(rangeQuerySchema.safeParse({ from: "2026-10-10T00:00:00Z", to: "2026-10-24T00:00:00Z" }).success).toBe(true);
  });

  it("下限・上限ちょうどは受け付ける", () => {
    expect(rangeQuerySchema.safeParse({ from: "1970-01-01T00:00:00Z", to: "1970-01-15T00:00:00Z" }).success).toBe(true);
    expect(rangeQuerySchema.safeParse({ from: "9998-12-01T00:00:00Z", to: "9999-01-01T00:00:00Z" }).success).toBe(true);
  });

  it("下限より前・上限より後の日時は不正（現地の日付と前後1日が4桁の年に収まるように）", () => {
    for (const q of [
      { from: "9999-12-25T00:00:00Z", to: "9999-12-31T23:00:00Z" },
      { from: "9998-12-31T00:00:00Z", to: "9999-01-01T00:15:00Z" },
      { from: "0000-01-01T00:00:00Z", to: "0000-01-08T00:00:00Z" },
      { from: "1969-12-31T23:45:00Z", to: "1970-01-02T00:00:00Z" },
    ]) {
      expect(rangeQuerySchema.safeParse(q).success).toBe(false);
    }
  });
});

// 学生の時間帯（docs/specs/T-41-student-presets.md「スキーマ」）
describe("presetLabel", () => {
  const slot = { startsAt: "2026-11-25T07:15:00Z", endsAt: "2026-11-25T10:00:00Z", label: null };

  it("知らない値・項目がないときは null として読む（.catch(null)）", () => {
    expect(slotSchema.parse({ ...slot, presetLabel: "after_6th_period" }).presetLabel).toBeNull();
    expect(slotSchema.parse(slot).presetLabel).toBeNull();
    expect(slotSchema.parse({ ...slot, presetLabel: "after_4th_period" }).presetLabel).toBe("after_4th_period");
  });

  it("出力の label は昼・夕方・夜のときだけその値", () => {
    expect(legacyLabelOf("evening")).toBe("evening");
    expect(legacyLabelOf("after_4th_period")).toBeNull();
    expect(legacyLabelOf(null)).toBeNull();
  });

  // デプロイの前から開いている画面（presetLabel を知らない今のスキーマ）が、学生の名前の枠を含む応答を読める
  it("今の（presetLabel を知らない）スキーマでも、新しい応答を読める", () => {
    const oldSlot = z.object({ startsAt: z.iso.datetime(), endsAt: z.iso.datetime(), label: presetNameSchema.nullable() });
    const oldMine = oldSlot.extend({
      source: z.enum(["manual", "recurrence"]),
      id: z.uuid(),
      date: z.string().nullable(),
      freeNow: z.boolean().default(false),
    });
    const oldFriend = oldSlot.extend({ friend: publicProfileSchema, overlapsMine: z.boolean() });
    const oldRule = z.object({
      id: z.uuid(),
      weekday: z.number().int(),
      start: z.string(),
      end: z.string(),
      label: presetNameSchema.nullable(),
      timezone: z.string(),
      exceptions: z.array(z.string()),
      createdAt: z.iso.datetime(),
    });
    const id = "6f1c1b7e-2a4b-4c39-9d0e-6a8f2f1e4c11";
    const friend = { id, displayName: "あき", avatarUrl: null };
    const newSlot = { ...slot, presetLabel: "after_4th_period" };
    const newMine = { ...newSlot, source: "manual", id, date: null, freeNow: false };
    const newFriend = { ...newSlot, friend, overlapsMine: false };
    const newRule = {
      id,
      weekday: 3,
      start: "16:15",
      end: "19:00",
      label: null,
      presetLabel: "after_4th_period",
      timezone: "Asia/Tokyo",
      exceptions: [],
      createdAt: "2026-11-25T00:00:00Z",
    };
    expect(oldSlot.safeParse(newSlot).success).toBe(true);
    expect(oldMine.safeParse(newMine).success).toBe(true);
    expect(oldFriend.safeParse(newFriend).success).toBe(true);
    expect(oldRule.safeParse(newRule).success).toBe(true);
    // 新しいスキーマでは名前を読める
    expect(myAvailabilitySchema.parse(newMine).presetLabel).toBe("after_4th_period");
    expect(friendAvailabilitySchema.parse(newFriend).presetLabel).toBe("after_4th_period");
    expect(recurrenceRuleSchema.parse(newRule).presetLabel).toBe("after_4th_period");
  });
});

describe("presetsInputSchema", () => {
  const row = { start: "16:15", end: "19:00", label: "after_4th_period" };
  const body = { day: { start: "12:00", end: "13:00", label: "lunch_break" }, evening: row, night: { start: "19:00", end: "23:00" } };

  it("各行の label は省ける", () => {
    expect(presetsInputSchema.safeParse(body).success).toBe(true);
  });

  it("知らない名前・余計な項目（外と各行）は不正", () => {
    expect(presetsInputSchema.safeParse({ ...body, evening: { ...row, label: "after_6th_period" } }).success).toBe(false);
    expect(presetsInputSchema.safeParse({ ...body, evening: { ...row, label: "4限のあと" } }).success).toBe(false);
    expect(presetsInputSchema.safeParse({ ...body, group: "university" }).success).toBe(false);
    expect(presetsInputSchema.safeParse({ ...body, evening: { ...row, school: "university" } }).success).toBe(false);
  });
});
