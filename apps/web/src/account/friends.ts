import { friendPageSchema, type Friend } from "@kokohima/shared";
import { apiGet } from "../api/client";
import { keys } from "../api/keys";

// 友達全員（友達タブの友達一覧、「みんな」の顔の列、募集の宛先、行きたいの見せない相手。続きのページも読む。docs/specs/T-102-friends-all.md）

export const everyFriendQuery = () => ({
  queryKey: keys.friends.everyone(),
  queryFn: async () => {
    const items: Friend[] = [];
    let cursor: string | null = null;
    do {
      const path: string = `/api/v1/friends?limit=50${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`;
      const page = await apiGet(path, friendPageSchema);
      items.push(...page.items);
      cursor = page.nextCursor;
    } while (cursor);
    return items;
  },
});
