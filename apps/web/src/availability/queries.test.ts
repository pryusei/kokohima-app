import { afterEach, describe, expect, it, vi } from "vitest";
import { tokenStore } from "../auth/tokenStore";
import { json, mockFetch, tokenBody } from "../test/helpers";
import { everyoneQuery, friendSlotsQuery } from "./queries";

// 「みんな」と友達の詳細の範囲をそろえる（docs/specs/T-65-review-small-fixes.md「6.」）

afterEach(() => {
  tokenStore.clear();
  vi.unstubAllGlobals();
});

const rangeOf = (url: string) => {
  const params = new URL(url, "https://app.test").searchParams;
  return { from: params.get("from"), to: params.get("to") };
};

describe("見える範囲", () => {
  it("「みんな」の取得は今日から14日（友達の詳細と同じ）", async () => {
    const t = tokenBody();
    tokenStore.set(t.accessToken, t.expiresAt);
    const { calls } = mockFetch({
      "/api/v1/friend-availabilities": json({ items: [], nextCursor: null }),
      "/api/v1/friends/f1/availabilities": json({ items: [] }),
    });
    await everyoneQuery("2026-10-10").queryFn();
    await friendSlotsQuery("f1", "2026-10-10").queryFn().catch(() => undefined);
    const everyone = rangeOf(calls.find((c) => c.url.startsWith("/api/v1/friend-availabilities"))!.url);
    expect(everyone).toEqual({ from: "2026-10-09T15:00:00.000Z", to: "2026-10-23T15:00:00.000Z" });
    const friend = rangeOf(calls.find((c) => c.url.startsWith("/api/v1/friends/f1/"))!.url);
    expect(friend).toEqual(everyone);
  });
});
