import { describe, expect, it } from "vitest";
import { DAY_MS, HOUR_MS } from "./directInvite";
import {
  isPendingLinkInvite,
  linkInviteExpiresAt,
  linkInviteRetryAfterSeconds,
  revokeOutcome,
  statusAfterResponse,
} from "./linkInvite";

// 誘いのリンクの規則（docs/specs/T-37-invite-from-invitation.md「テスト計画」の domain）
const now = Date.parse("2026-10-10T00:00:00Z");

describe("LinkInvite", () => {
  it("期限は expiresIn・開始・作ってから7日のいちばん早いもの", () => {
    const soon = now + 5 * HOUR_MS;
    expect(linkInviteExpiresAt("1h", soon, now)).toBe(now + HOUR_MS);
    expect(linkInviteExpiresAt("24h", soon, now)).toBe(soon);
    expect(linkInviteExpiresAt("until_start", soon, now)).toBe(soon);
    const far = now + 20 * DAY_MS;
    expect(linkInviteExpiresAt("until_start", far, now)).toBe(now + 7 * DAY_MS);
    expect(linkInviteExpiresAt("24h", far, now)).toBe(now + DAY_MS);
  });

  it("使えるのは、返事が来ておらず、無効にされておらず、期限前のものだけ", () => {
    const base = { expiresAt: now + 1, revokedAt: null, claimedAt: null };
    expect(isPendingLinkInvite(base, now)).toBe(true);
    expect(isPendingLinkInvite({ ...base, claimedAt: now }, now)).toBe(false);
    expect(isPendingLinkInvite({ ...base, revokedAt: now }, now)).toBe(false);
    expect(isPendingLinkInvite({ ...base, expiresAt: now }, now)).toBe(false);
  });

  it("返事から誘いの状態を作る（T-04 の遷移と同じ）", () => {
    expect(statusAfterResponse("accept")).toBe("confirmed");
    expect(statusAfterResponse("decline")).toBe("declined");
    expect(statusAfterResponse("counter")).toBe("counter_proposed");
  });

  it("無効にできなかった理由：返事が来ていれば invalid_state、ほかは何度押しても同じ", () => {
    expect(revokeOutcome({ expiresAt: now, revokedAt: null, claimedAt: now })).toBe("invalid_state");
    expect(revokeOutcome({ expiresAt: now, revokedAt: now, claimedAt: null })).toBe("done");
    expect(revokeOutcome({ expiresAt: now - 1, revokedAt: null, claimedAt: null })).toBe("done");
  });

  it("Retry-After：24時間の20件はいちばん古い送信から24時間、同時5本はいちばん早い期限まで。両方なら長い方", () => {
    const sent = { sentFull: true, oldestSent: now - DAY_MS + 60_000, pendingFull: false, earliestPendingExpiry: null };
    expect(linkInviteRetryAfterSeconds(sent, now)).toBe(60);
    const pending = { sentFull: false, oldestSent: null, pendingFull: true, earliestPendingExpiry: now + HOUR_MS };
    expect(linkInviteRetryAfterSeconds(pending, now)).toBe(3600);
    expect(linkInviteRetryAfterSeconds({ ...sent, pendingFull: true, earliestPendingExpiry: now + HOUR_MS }, now)).toBe(3600);
    expect(
      linkInviteRetryAfterSeconds({ sentFull: false, oldestSent: null, pendingFull: false, earliestPendingExpiry: null }, now),
    ).toBe(1);
  });
});
