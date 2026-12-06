import { describe, expect, it } from "vitest";
import { isNotificationPath, notificationPathOf } from "./notificationPath";
import { notificationKindSchema } from "./schemas/notification";

// お知らせの行き先（docs/specs/T-104-push-open-target.md「テスト計画」）

const ID = "0190c3a4-5b6c-4d7e-8f90-a1b2c3d4e5f6";

describe("お知らせの行き先", () => {
  it("種類ごとの行き先（お知らせ一覧の行とプッシュで同じ）", () => {
    const expected = {
      invite_received: `/invites/${ID}`,
      invite_declined: `/invites/${ID}`,
      invite_countered: `/invites/${ID}`,
      invite_skipped: `/invites/${ID}`,
      broadcast_received: `/broadcasts/${ID}`,
      broadcast_decided: `/broadcasts/${ID}`,
      meetup_confirmed: `/meetups/${ID}`,
      meetup_cancelled: `/meetups/${ID}`,
      meetup_left: `/meetups/${ID}`,
      meetup_reminder: `/meetups/${ID}`,
      friend_added: `/friends/${ID}`,
      availability_cancelled: "/availability",
      calendar_reauth: "/settings/calendar",
      new_login: "/settings/account?from=new_login",
    };
    for (const kind of notificationKindSchema.options) {
      expect(notificationPathOf({ kind, subjectId: ID })).toBe(expected[kind]);
    }
  });

  it("対象の ID がなければ、その種類の一覧", () => {
    expect(notificationPathOf({ kind: "invite_received", subjectId: null })).toBe("/invites");
    expect(notificationPathOf({ kind: "broadcast_decided", subjectId: null })).toBe("/invites");
    expect(notificationPathOf({ kind: "meetup_confirmed", subjectId: null })).toBe("/invites");
    expect(notificationPathOf({ kind: "friend_added", subjectId: null })).toBe("/friends");
  });

  it("どの種類の行き先も、プッシュから開いてよい形", () => {
    for (const kind of notificationKindSchema.options) {
      for (const subjectId of [ID, null]) {
        expect(isNotificationPath(notificationPathOf({ kind, subjectId }))).toBe(true);
      }
    }
    expect(isNotificationPath("/notifications")).toBe(true);
  });

  it("決めた形のパス以外は開かない（ほかの origin・スキーム・決めていない画面・形の違う ID）", () => {
    for (const path of [
      undefined,
      null,
      1,
      "",
      "https://evil.example/invites/x",
      "//evil.example/invites/x",
      "javascript:alert(1)",
      "/\\evil.example",
      "invites/abc",
      "/settings/account",
      "/settings/account?from=new_login&x=1",
      "/settings",
      "/invites/",
      "/invites/a/b",
      "/invites/..%2f..",
      "/invites/a?x=1",
      "/invites/a#x",
      `/invites/${"a".repeat(65)}`,
      "/rings/abc",
      "/notifications/",
      "/notifications?x=1",
    ]) {
      expect(isNotificationPath(path)).toBe(false);
    }
  });
});
