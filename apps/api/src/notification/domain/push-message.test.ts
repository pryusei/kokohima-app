import { notificationPathOf } from "@kokohima/shared";
import { describe, expect, it } from "vitest";
import { isQuietHours, SILENT_KINDS, type NotificationKind } from "./kinds";
import { formatStart, pushBodyFor, pushPayloadOf } from "./push-message";

// プッシュの本文と夜の時間（docs/specs/T-35-notification-visibility.md）

const START = Date.parse("2026-11-28T10:00:00Z"); // 東京で 11月28日(土) 19:00
const named: { displayName: string | null; withdrawn: boolean } = { displayName: "ゆい", withdrawn: false };
const body = (kind: NotificationKind, mode: "hidden" | "detailed", extra: { actor?: typeof named | null; startsAt?: number | null; count?: number } = {}) =>
  pushBodyFor({ kind, count: extra.count ?? null, actor: extra.actor ?? null, startsAt: extra.startsAt ?? null }, mode, "Asia/Tokyo");

describe("プッシュの本文", () => {
  it("出さない：種類だけ。名前と日時を渡されても入れない", () => {
    const expected: Partial<Record<NotificationKind, string>> = {
      invite_received: "誘いが届きました",
      invite_countered: "別の時間の提案があります",
      broadcast_received: "募集が届きました",
      broadcast_decided: "募集が決まりました！",
      meetup_confirmed: "予定が決まりました！",
      friend_added: "友達が増えました",
      calendar_reauth: "カレンダーの連携が切れました",
    };
    for (const [kind, text] of Object.entries(expected)) {
      expect(body(kind as NotificationKind, "hidden", { actor: named, startsAt: START })).toBe(text);
    }
    expect(body("availability_cancelled", "hidden", { count: 2 })).toBe("カレンダーの予定と重なったここ暇を2件取り消しました");
  });

  it("出す：相手の名前と開始の日時。退会した人・名前のない人・読めない相手", () => {
    expect(body("invite_received", "detailed", { actor: named, startsAt: START })).toBe("ゆいさんから誘いが届きました\n11月28日(土) 19:00〜");
    expect(body("broadcast_received", "detailed", { actor: named, startsAt: START })).toBe("ゆいさんが募集しています\n11月28日(土) 19:00〜");
    expect(body("meetup_confirmed", "detailed", { actor: { displayName: null, withdrawn: false } })).toBe("名前未設定の友達さんと予定が決まりました！");
    expect(body("broadcast_decided", "detailed", { actor: { displayName: null, withdrawn: true }, startsAt: START })).toBe(
      "退会したユーザーの募集が決まりました！\n11月28日(土) 19:00〜",
    );
    expect(body("friend_added", "detailed", { actor: null })).toBe("友達が増えました");
    expect(body("calendar_reauth", "detailed", { actor: named })).toBe("カレンダーの連携が切れました");
  });

  it("鳴らさない種類と新端末のログインは、プッシュの文を持たない", () => {
    for (const kind of [...SILENT_KINDS, "new_login" as const]) {
      expect(body(kind, "hidden")).toBeNull();
      expect(body(kind, "detailed", { actor: named, startsAt: START })).toBeNull();
    }
    expect([...SILENT_KINDS].sort()).toEqual(["invite_declined", "invite_skipped", "meetup_cancelled", "meetup_left"]);
  });

  it("日時は受け取り手のタイムゾーンで、0時台も2桁", () => {
    expect(formatStart(Date.parse("2026-11-28T15:05:00Z"), "Asia/Tokyo")).toBe("11月29日(日) 00:05〜");
    expect(formatStart(START, "America/Los_Angeles")).toBe("11月28日(土) 02:00〜");
  });

  it("Service Worker に渡す中身は v・id・body・path だけ。path はお知らせ一覧の行と同じ行き先（T-104）", () => {
    const subjectId = "0190c3a4-5b6c-4d7e-8f90-a1b2c3d4e5f6";
    expect(JSON.parse(pushPayloadOf({ id: "n-1", kind: "invite_received", subjectId }, "誘いが届きました"))).toEqual({
      v: 1,
      id: "n-1",
      body: "誘いが届きました",
      path: `/invites/${subjectId}`,
    });
    // 種類ごとの行き先は、一覧の行（packages/shared の notificationPathOf）と同じ
    const kinds: NotificationKind[] = [
      "invite_received",
      "invite_countered",
      "broadcast_received",
      "broadcast_decided",
      "meetup_confirmed",
      "friend_added",
      "availability_cancelled",
      "calendar_reauth",
    ];
    for (const kind of kinds) {
      for (const id of [subjectId, null]) {
        const payload = JSON.parse(pushPayloadOf({ id: "n-2", kind, subjectId: id }, "本文")) as { path: string };
        expect(payload.path).toBe(notificationPathOf({ kind, subjectId: id }));
      }
    }
  });
});

describe("夜の時間（日本時間の22時〜7時）", () => {
  it("境目：21:59 は鳴らす、22:00〜6:59 は鳴らさない、7:00 からは鳴らす", () => {
    const at = (iso: string) => isQuietHours(Date.parse(iso));
    expect(at("2026-11-24T12:59:59Z")).toBe(false);
    expect(at("2026-11-24T13:00:00Z")).toBe(true);
    expect(at("2026-11-24T15:00:00Z")).toBe(true);
    expect(at("2026-11-24T21:59:59Z")).toBe(true);
    expect(at("2026-11-24T22:00:00Z")).toBe(false);
    expect(at("2026-11-24T03:00:00Z")).toBe(false);
  });
});

describe("会う前日・当日の知らせ（T-110）", () => {
  const now = Date.parse("2026-11-27T11:00:00Z"); // 東京で 11月27日(金) 20:00
  const reminder = (mode: "hidden" | "detailed", extra: { actor?: typeof named | null; startsAt?: number | null; now?: number } = {}) =>
    pushBodyFor(
      { kind: "meetup_reminder", count: null, actor: extra.actor ?? null, startsAt: extra.startsAt ?? null, now: extra.now },
      mode,
      "Asia/Tokyo",
    );

  it("出さない：名前も日時も入れない", () => {
    expect(reminder("hidden", { actor: named, startsAt: START, now })).toBe("予定が近づいています");
  });

  it("出す：「明日 19:00〜 ゆいさんと予定があります」。当日なら「今日」", () => {
    expect(reminder("detailed", { actor: named, startsAt: START, now })).toBe("明日 19:00〜 ゆいさんと予定があります");
    expect(reminder("detailed", { actor: named, startsAt: START, now: Date.parse("2026-11-28T00:00:00Z") })).toBe(
      "今日 19:00〜 ゆいさんと予定があります",
    );
    expect(reminder("detailed", { actor: { displayName: null, withdrawn: true }, startsAt: START, now })).toBe(
      "明日 19:00〜 退会したユーザーと予定があります",
    );
  });

  it("相手が2人以上（相手なし）なら名前を出さない。今日・明日でなければ日付、開始が読めなければ種類だけ", () => {
    expect(reminder("detailed", { startsAt: START, now })).toBe("明日 19:00〜 予定があります");
    expect(reminder("detailed", { actor: named, startsAt: START, now: Date.parse("2026-11-25T11:00:00Z") })).toBe(
      "11月28日(土) 19:00〜 ゆいさんと予定があります",
    );
    expect(reminder("detailed", { actor: named, startsAt: START })).toBe("11月28日(土) 19:00〜 ゆいさんと予定があります");
    expect(reminder("detailed", { actor: named })).toBe("ゆいさんとの予定が近づいています");
    expect(reminder("detailed")).toBe("予定が近づいています");
  });

  it("「今日」「明日」は受け取り手のタイムゾーンで決める", () => {
    // 東京で 11月28日(土) 19:00 は、ロンドンで 11月28日 10:00。送る時刻はロンドンで 11月27日 11:00
    expect(pushBodyFor({ kind: "meetup_reminder", count: null, actor: null, startsAt: START, now }, "detailed", "Europe/London")).toBe(
      "明日 10:00〜 予定があります",
    );
    // 月をまたぐ「明日」
    const endOfMonth = Date.parse("2026-11-30T11:00:00Z"); // 東京で 11月30日 20:00
    expect(reminder("detailed", { startsAt: Date.parse("2026-12-01T03:00:00Z"), now: endOfMonth })).toBe("明日 12:00〜 予定があります");
  });
});
