import { describe, expect, it } from "vitest";
import { inviteShareLead, nextInviteLeadChange } from "./inviteLead";
import { INVITE_SHARE_LEAD } from "./line";

// docs/specs/T-123-invite-zero-friend.md 決めたこと1・テスト計画

// 2026-10-10（土）09:00（日本時間）
const NOW = Date.parse("2026-10-10T09:00:00+09:00");
const slot = (startsAt: string, endsAt: string) => ({
  startsAt: new Date(startsAt).toISOString(),
  endsAt: new Date(endsAt).toISOString(),
});

describe("inviteShareLead", () => {
  it("これからの枠は「明日19:00〜23:00、ひま。」＋固定の文", () => {
    expect(inviteShareLead([slot("2026-10-11T19:00:00+09:00", "2026-10-11T23:00:00+09:00")], NOW)).toBe(
      `明日19:00〜23:00、ひま。${INVITE_SHARE_LEAD}`,
    );
  });

  it("今日の枠は「今日」、明後日より先は「M/D（曜）」", () => {
    expect(inviteShareLead([slot("2026-10-10T18:00:00+09:00", "2026-10-10T21:00:00+09:00")], NOW)).toBe(
      `今日18:00〜21:00、ひま。${INVITE_SHARE_LEAD}`,
    );
    expect(inviteShareLead([slot("2026-10-13T12:00:00+09:00", "2026-10-13T13:00:00+09:00")], NOW)).toBe(
      `10/13（火）12:00〜13:00、ひま。${INVITE_SHARE_LEAD}`,
    );
  });

  it("今まさに暇な枠は「今23:00までひま。」", () => {
    expect(inviteShareLead([slot("2026-10-10T08:00:00+09:00", "2026-10-10T23:00:00+09:00")], NOW)).toBe(
      `今23:00までひま。${INVITE_SHARE_LEAD}`,
    );
  });

  it("終わりが翌日0:00の枠は「24:00」と書く", () => {
    expect(inviteShareLead([slot("2026-10-11T19:00:00+09:00", "2026-10-12T00:00:00+09:00")], NOW)).toBe(
      `明日19:00〜24:00、ひま。${INVITE_SHARE_LEAD}`,
    );
    expect(inviteShareLead([slot("2026-10-10T08:00:00+09:00", "2026-10-11T00:00:00+09:00")], NOW)).toBe(
      `今24:00までひま。${INVITE_SHARE_LEAD}`,
    );
  });

  it("複数あれば最も早い1つだけ", () => {
    expect(
      inviteShareLead(
        [
          slot("2026-10-12T19:00:00+09:00", "2026-10-12T23:00:00+09:00"),
          slot("2026-10-11T12:00:00+09:00", "2026-10-11T15:00:00+09:00"),
          slot("2026-10-11T19:00:00+09:00", "2026-10-11T23:00:00+09:00"),
        ],
        NOW,
      ),
    ).toBe(`明日12:00〜15:00、ひま。${INVITE_SHARE_LEAD}`);
  });

  it("7日より先・終わった枠・空・読めていないときは固定の文だけ", () => {
    // 今日から7日（10/10〜10/16）の外
    expect(inviteShareLead([slot("2026-10-17T19:00:00+09:00", "2026-10-17T23:00:00+09:00")], NOW)).toBe(INVITE_SHARE_LEAD);
    // 7日目（10/16）は入れる
    expect(inviteShareLead([slot("2026-10-16T19:00:00+09:00", "2026-10-16T23:00:00+09:00")], NOW)).toBe(
      `10/16（金）19:00〜23:00、ひま。${INVITE_SHARE_LEAD}`,
    );
    // 終わった枠（ちょうど今終わった枠も入れない）
    expect(inviteShareLead([slot("2026-10-10T06:00:00+09:00", "2026-10-10T09:00:00+09:00")], NOW)).toBe(INVITE_SHARE_LEAD);
    expect(inviteShareLead([], NOW)).toBe(INVITE_SHARE_LEAD);
    expect(inviteShareLead(undefined, NOW)).toBe(INVITE_SHARE_LEAD);
  });
});

describe("nextInviteLeadChange", () => {
  it("今より後の枠の開始・終了で最も早い時刻", () => {
    const slots = [
      slot("2026-10-10T08:00:00+09:00", "2026-10-10T09:30:00+09:00"),
      slot("2026-10-10T12:00:00+09:00", "2026-10-10T15:00:00+09:00"),
    ];
    expect(nextInviteLeadChange(slots, NOW)).toBe(Date.parse("2026-10-10T09:30:00+09:00"));
    expect(nextInviteLeadChange(slots, Date.parse("2026-10-10T09:30:00+09:00"))).toBe(Date.parse("2026-10-10T12:00:00+09:00"));
  });

  it("その日に替わる枠がなければ、次の日付の変わり目（日本時間の 0:00）", () => {
    expect(nextInviteLeadChange([], NOW)).toBe(Date.parse("2026-10-11T00:00:00+09:00"));
    expect(nextInviteLeadChange(undefined, NOW)).toBe(Date.parse("2026-10-11T00:00:00+09:00"));
    expect(nextInviteLeadChange([slot("2026-10-12T19:00:00+09:00", "2026-10-12T23:00:00+09:00")], NOW)).toBe(
      Date.parse("2026-10-11T00:00:00+09:00"),
    );
  });
});
