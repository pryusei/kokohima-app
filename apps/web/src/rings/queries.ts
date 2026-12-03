import { ringDetailSchema, ringMemberListSchema, ringPageSchema, type Ring, type RingMember } from "@kokohima/shared";
import { apiGet } from "../api/client";
import { isNotFound } from "../availability/queries";
import { keys } from "../api/keys";

// グループの取得（docs/specs/T-68-ring-group.md。data-fetching スキル：キーは keys.ts の工場から）

/**
 * 入っているグループ（入った日時の新しい順）。友達タブの節・「みんな」と募集のチップで使う。
 * グループは作った人がなくすまで残り、入れる数の上限もないので、続きがあれば最後まで読む（黙って切らない。T-68）
 */
export const ringListQuery = () => ({
  queryKey: keys.rings.list(),
  queryFn: async (): Promise<{ items: Ring[]; nextCursor: null }> => {
    const items: Ring[] = [];
    let cursor: string | null = null;
    do {
      const path: string = `/api/v1/rings?limit=50${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`;
      const page = await apiGet(path, ringPageSchema);
      items.push(...page.items);
      cursor = page.nextCursor;
    } while (cursor);
    return { items, nextCursor: null };
  },
});

/** 入っていない・消えたグループ（404）は取り直さない */
const retryUnlessNotFound = (count: number, error: unknown) => !isNotFound(error) && count < 3;

export const ringDetailQuery = (id: string) => ({
  queryKey: keys.rings.detail(id),
  retry: retryUnlessNotFound,
  queryFn: () => apiGet(`/api/v1/rings/${encodeURIComponent(id)}`, ringDetailSchema),
});

export const ringMembersQuery = (id: string) => ({
  queryKey: keys.rings.members(id),
  retry: retryUnlessNotFound,
  queryFn: () => apiGet(`/api/v1/rings/${encodeURIComponent(id)}/members`, ringMemberListSchema),
});

/** グループの友達（絞り込みと募集のチップに入れる人）の ID。API が friendId を入れた人だけ */
export const ringFriendIds = (members: RingMember[]) => members.flatMap((m) => (m.friendId ? [m.friendId] : []));
