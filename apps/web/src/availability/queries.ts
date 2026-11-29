import {
  friendAvailabilityPageSchema,
  myAvailabilityListSchema,
  presetsSchema,
  recurrenceRuleListSchema,
  slotListSchema,
  type FriendAvailability,
} from "@kokohima/shared";
import { ApiError, apiGet } from "../api/client";
import { keys } from "../api/keys";
import { localDateOf, rangeFrom } from "./format";

// ここ暇の取得（data-fetching スキル：キーは keys.ts の工場から）

export const today = () => localDateOf(Date.now());

const query = (range: { from: string; to: string }) =>
  `from=${encodeURIComponent(range.from)}&to=${encodeURIComponent(range.to)}`;

/** 回数の上限（429）に当たった失敗 */
export const isRateLimited = (error: unknown) => error instanceof ApiError && error.status === 429;

/** 見つからない（404）。グループで絞ったときの、入っていない・消えたグループ（docs/specs/T-68-ring-group.md「4.」） */
export const isNotFound = (error: unknown) => error instanceof ApiError && error.status === 404;

/** 見える範囲の日数。「みんな」・友達の詳細・自分のここ暇でそろえる（API の最長も14日。docs/specs/T-65-review-small-fixes.md「6.」） */
export const VIEW_DAYS = 14;

/** 「みんな」：今日から14日分。続きがあれば最後まで読む（黙って切らない） */
export const everyoneQuery = (date: string, ringId?: string) => ({
  queryKey: keys.availability.everyone(date, ringId),
  // 回数の上限（429。T-14）のあとは取り直さない（取り直すとさらに上限を使う）。
  // グループに入っていない（404。T-68）も取り直さない（画面が「みんな」に戻す）
  retry: (count: number, error: unknown) => !isRateLimited(error) && !isNotFound(error) && count < 3,
  queryFn: async () => {
    // グループで絞る（docs/specs/T-68-ring-group.md「4.」）。入っていないグループは404
    const base = `${query(rangeFrom(date, VIEW_DAYS))}${ringId ? `&ringId=${encodeURIComponent(ringId)}` : ""}`;
    const items: FriendAvailability[] = [];
    let cursor: string | null = null;
    do {
      const path: string = `/api/v1/friend-availabilities?${base}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`;
      const page = await apiGet(path, friendAvailabilityPageSchema);
      items.push(...page.items);
      cursor = page.nextCursor;
    } while (cursor);
    return items;
  },
});

export const mineQuery = (date: string) => ({
  queryKey: keys.availability.mine(date),
  queryFn: () => apiGet(`/api/v1/availabilities?${query(rangeFrom(date, VIEW_DAYS))}`, myAvailabilityListSchema),
});

export const rulesQuery = () => ({
  queryKey: keys.availability.rules(),
  queryFn: () => apiGet("/api/v1/recurrence-rules", recurrenceRuleListSchema),
});

export const presetsQuery = () => ({
  queryKey: keys.availability.presets(),
  queryFn: () => apiGet("/api/v1/me/presets", presetsSchema),
});

export const friendSlotsQuery = (friendId: string, date: string) => ({
  queryKey: keys.availability.friend(friendId, date),
  queryFn: () =>
    apiGet(`/api/v1/friends/${encodeURIComponent(friendId)}/availabilities?${query(rangeFrom(date, VIEW_DAYS))}`, slotListSchema),
});
