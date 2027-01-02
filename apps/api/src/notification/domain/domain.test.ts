import { describe, expect, it } from "vitest";
import { localDay } from "./day";
import { pushEndpointOrigin } from "./endpoint";
import { listSlotOf } from "./list-slot";
import { draftsFor } from "./events";
import {
  ACTOR_EMAIL_DAILY_LIMIT,
  CATEGORY_OF,
  countsTowardActorLimit,
  globalEmailLimitFor,
  limitsFor,
  parseMailDailyLimit,
  parseNotificationStartAt,
  type NotificationKind,
} from "./kinds";
import { mailFor } from "./mail";

// 通知のドメイン（docs/specs/T-07-notification.md「お知らせの作り方」「入力」「メールの中身」）

const at = "2026-10-10T00:00:00.000Z";

describe("イベント → お知らせ", () => {
  it("誘い：受け取り手は userId、相手は actorId", () => {
    for (const [type, kind] of [
      ["DirectInviteSent", "invite_received"],
      ["DirectInviteDeclined", "invite_declined"],
      ["DirectInviteCounterProposed", "invite_countered"],
      ["DirectInviteSkipped", "invite_skipped"],
    ] as const) {
      expect(draftsFor(type, { userId: "u1", inviteId: "i1", actorId: "u2", occurredAt: at })).toEqual([
        { userId: "u1", kind, actorId: "u2", subjectId: "i1", count: null, device: null },
      ]);
    }
  });

  it("募集：宛先ごとに届く。決まったことは募集者を除く参加者に届く", () => {
    expect(draftsFor("BroadcastSent", { userId: "u1", broadcastId: "b1", actorId: "o" })).toEqual([
      { userId: "u1", kind: "broadcast_received", actorId: "o", subjectId: "b1", count: null, device: null },
    ]);
    const decided = draftsFor(
      "BroadcastDecided",
      { meetupId: "m1", broadcastId: "b1", participantIds: ["o", "u1", "u2"] },
      { broadcastOwner: "o" },
    );
    expect(decided.map((d) => d.userId)).toEqual(["u1", "u2"]);
    expect(decided.every((d) => d.kind === "broadcast_decided" && d.actorId === "o" && d.subjectId === "b1")).toBe(true);
  });

  it("成立：募集の予定（inviteId が null）では作らない。直接の誘いは成立させた人を除く", () => {
    expect(draftsFor("MeetupConfirmed", { meetupId: "m1", inviteId: null, broadcastId: "b1", participantIds: ["a", "b"] })).toEqual([]);
    expect(draftsFor("MeetupConfirmed", { meetupId: "m1", broadcastId: "b1", participantIds: ["a", "b"] })).toEqual([]);
    const drafts = draftsFor("MeetupConfirmed", { meetupId: "m1", inviteId: "i1", participantIds: ["a", "b"] }, { inviteActor: "b" });
    expect(drafts).toEqual([{ userId: "a", kind: "meetup_confirmed", actorId: "b", subjectId: "m1", count: null, device: null }]);
  });

  it("キャンセルは押した人を除く。抜けたことは残った人に届き、相手の名前を持たない", () => {
    const cancelled = draftsFor("MeetupCancelled", { meetupId: "m1", actorId: "a", participantIds: ["a", "b", "c"] });
    expect(cancelled.map((d) => d.userId)).toEqual(["b", "c"]);
    expect(cancelled.every((d) => d.actorId === null)).toBe(true);
    const left = draftsFor("MeetupLeft", { meetupId: "m1", actorId: "x", participantIds: ["a", "b"] });
    expect(left.map((d) => [d.userId, d.actorId])).toEqual([
      ["a", null],
      ["b", null],
    ]);
  });

  it("友達・自動取り消し・連携の失効", () => {
    expect(draftsFor("FriendshipEstablished", { userId: "a", friendId: "b" })[0]).toMatchObject({
      userId: "a",
      kind: "friend_added",
      actorId: "b",
      subjectId: "b",
    });
    expect(
      draftsFor("AvailabilityCancelledByCalendar", { userId: "a", ranges: [{}, {}, {}] })[0],
    ).toMatchObject({ kind: "availability_cancelled", count: 3, actorId: null });
    expect(draftsFor("CalendarReauthRequired", { userId: "a", provider: "google" })[0]?.kind).toBe("calendar_reauth");
  });

  it("新端末のログイン：前のセッションがあるときだけ。端末の要約を持つ", () => {
    const payload = { userId: "a", sessionId: "s2", deviceSummary: "Safari / iOS" };
    expect(draftsFor("SessionStarted", payload, { hasEarlierSession: false })).toEqual([]);
    expect(draftsFor("SessionStarted", payload, { hasEarlierSession: true })[0]).toMatchObject({
      kind: "new_login",
      device: "Safari / iOS",
      // セッションの ID はお知らせに持たない
      subjectId: null,
    });
  });

  it("お知らせにしない型は空", () => {
    expect(draftsFor("CalendarConnected", { userId: "a" })).toEqual([]);
    expect(draftsFor("SomethingElse", { userId: "a" })).toEqual([]);
  });
});

describe("種別と上限", () => {
  it("新端末のログインは種別を持たない（止められない）", () => {
    expect(CATEGORY_OF.new_login).toBeNull();
  });

  it("1日の上限の組：誘い・募集・友達はプッシュ30・メール10、予定・カレンダーは各30、新端末のログインはメール5（決定事項8）", () => {
    for (const kind of ["invite_received", "broadcast_received", "friend_added"] as const) {
      expect(limitsFor(kind)).toEqual({
        tier: "normal",
        push: { counter: "push", limit: 30 },
        email: { counter: "email", limit: 10 },
      });
    }
    for (const kind of ["meetup_cancelled", "meetup_confirmed", "availability_cancelled", "calendar_reauth"] as const) {
      expect(limitsFor(kind)).toEqual({
        tier: "priority",
        push: { counter: "push_priority", limit: 30 },
        email: { counter: "email_priority", limit: 30 },
      });
    }
    expect(limitsFor("new_login")).toEqual({ tier: "login", push: null, email: { counter: "email_login", limit: 5 } });
  });

  it("きっかけの人ごとに数えるのは、誘いと募集を受け取った知らせだけ（返事・友達・募集が決まった・予定・カレンダー・新端末のログインは数えない）。1日10通（T-48「2.」）", () => {
    expect(ACTOR_EMAIL_DAILY_LIMIT).toBe(10);
    const counted = (Object.keys(CATEGORY_OF) as NotificationKind[]).filter(countsTowardActorLimit).sort();
    expect(counted).toEqual(["broadcast_received", "invite_received"]);
    for (const kind of ["invite_declined", "invite_countered", "invite_skipped", "friend_added", "broadcast_decided", "meetup_confirmed", "meetup_cancelled", "availability_cancelled", "calendar_reauth", "new_login"] as const) {
      expect(countsTowardActorLimit(kind), kind).toBe(false);
    }
  });

  it("全体のメール数：誘い・募集・友達は上限の20通手前まで、予定・カレンダーは上限まで、新端末のログインは上限なし", () => {
    expect(globalEmailLimitFor("normal", 90)).toBe(70);
    expect(globalEmailLimitFor("priority", 90)).toBe(90);
    expect(globalEmailLimitFor("login", 90)).toBeNull();
    expect(globalEmailLimitFor("normal", 10)).toBe(0);
  });

  it("設定値：MAIL_DAILY_LIMIT は正の整数でなければ90。NOTIFICATION_START_AT は正の整数でなければ未設定（null）", () => {
    expect(parseMailDailyLimit("120")).toBe(120);
    for (const raw of [undefined, "", "0", "-1", "abc", "1.5"]) expect(parseMailDailyLimit(raw)).toBe(90);
    expect(parseNotificationStartAt("1767225600000")).toBe(1767225600000);
    for (const raw of [undefined, "", " ", "0", "-5", "abc", "1.5"]) expect(parseNotificationStartAt(raw)).toBeNull();
  });

  it("日付は利用者のタイムゾーンで区切る", () => {
    expect(localDay(Date.parse("2026-10-10T14:59:00Z"), "Asia/Tokyo")).toBe("2026-10-10");
    expect(localDay(Date.parse("2026-10-10T15:00:00Z"), "Asia/Tokyo")).toBe("2026-10-11");
  });
});

describe("プッシュの endpoint", () => {
  it("知られたプッシュのサービスだけを受け付け、オリジンを返す", () => {
    expect(pushEndpointOrigin("https://fcm.googleapis.com/fcm/send/abc")).toBe("https://fcm.googleapis.com");
    expect(pushEndpointOrigin("https://updates.push.services.mozilla.com/wpush/v2/x")).toBe(
      "https://updates.push.services.mozilla.com",
    );
    expect(pushEndpointOrigin("https://web.push.apple.com/Qabc")).toBe("https://web.push.apple.com");
    expect(pushEndpointOrigin("https://api.push.apple.com/3/device/x")).toBe("https://api.push.apple.com");
    expect(pushEndpointOrigin("https://db5.notify.windows.com/w/?token=x")).toBe("https://db5.notify.windows.com");
    expect(pushEndpointOrigin("https://FCM.googleapis.com/fcm/send/abc")).toBe("https://fcm.googleapis.com");
  });

  it.each([
    "http://fcm.googleapis.com/fcm/send/abc",
    "https://example.com/push",
    "https://evil-push.apple.com.attacker.test/x",
    "https://push.apple.com.evil.test/x",
    "https://evilpush.apple.com/x",
    "https://push.apple.com/x",
    "https://notify.windows.com/x",
    "https://127.0.0.1/x",
    "https://[::1]/x",
    "https://fcm.googleapis.com:8443/x",
    "https://user:pass@fcm.googleapis.com/x",
    "https://user@fcm.googleapis.com/x",
    "not a url",
    "",
    `https://fcm.googleapis.com/${"a".repeat(2048)}`,
  ])("受け付けない：%s", (endpoint) => {
    expect(pushEndpointOrigin(endpoint)).toBeNull();
  });

  it("追加のホスト（E2E 用）は、渡したときだけ受け付ける", () => {
    expect(pushEndpointOrigin("https://push.e2e.invalid/x")).toBeNull();
    expect(pushEndpointOrigin("https://push.e2e.invalid/x", ["push.e2e.invalid"])).toBe("https://push.e2e.invalid");
  });
});

describe("メールの文面", () => {
  const app = { origin: "https://app.test", timezone: "Asia/Tokyo" };

  it("お知らせのメールは種類の説明とアプリのトップだけ。ログイン用のリンクを入れない", () => {
    const mail = mailFor({ kind: "invite_received", device: null, createdAt: 0 }, app);
    expect(mail.subject).toBe("ここ暇：新しいお知らせがあります");
    expect(mail.text).toContain("誘いが届きました");
    expect(mail.text).toContain("https://app.test");
    expect(mail.text).not.toMatch(/https:\/\/app\.test\/\S/);
    expect(mail.text).toContain("通知はアプリの設定で止められます");
  });

  it("断り・キャンセルは静かな文言で、理由を書かない", () => {
    expect(mailFor({ kind: "invite_declined", device: null, createdAt: 0 }, app).text).toContain("誘いに返事がありました");
    expect(mailFor({ kind: "meetup_cancelled", device: null, createdAt: 0 }, app).text).toContain("予定がなくなりました");
  });

  it("新端末のログインは、端末の要約とログインの日時（利用者のタイムゾーン）", () => {
    const mail = mailFor({ kind: "new_login", device: "Chrome / Windows", createdAt: Date.parse("2026-10-10T00:00:00Z") }, app);
    expect(mail.subject).toBe("ここ暇：新しい端末でログインがありました");
    expect(mail.text).toContain("Chrome / Windows");
    expect(mail.text).toContain("2026/10/10 9:00");
    expect(mail.text).toContain("すべての端末からログアウト");
  });
});

describe("一覧の予定の日付の対象（docs/specs/T-115-wording.md「1.」）", () => {
  it("誘い・募集・予定の種類だけ。別の時間と見送りは代わりの時間。対象がなければ null", () => {
    expect(listSlotOf("invite_received", "i")).toEqual({ type: "direct_invite", id: "i" });
    expect(listSlotOf("invite_declined", "i")).toEqual({ type: "direct_invite", id: "i" });
    expect(listSlotOf("invite_countered", "i")).toEqual({ type: "counter", id: "i" });
    expect(listSlotOf("invite_skipped", "i")).toEqual({ type: "counter", id: "i" });
    expect(listSlotOf("broadcast_received", "b")).toEqual({ type: "broadcast", id: "b" });
    expect(listSlotOf("broadcast_decided", "b")).toEqual({ type: "broadcast", id: "b" });
    for (const kind of ["meetup_confirmed", "meetup_cancelled", "meetup_left", "meetup_reminder"] as const) {
      expect(listSlotOf(kind, "m")).toEqual({ type: "meetup", id: "m" });
    }
    for (const kind of ["friend_added", "availability_cancelled", "calendar_reauth", "new_login"] as const) {
      expect(listSlotOf(kind, "x")).toBeNull();
    }
    expect(listSlotOf("invite_received", null)).toBeNull();
  });
});
