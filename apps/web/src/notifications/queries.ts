import { notificationPageSchema, notificationPreferencesSchema, unreadCountSchema } from "@kokohima/shared";
import { apiGet } from "../api/client";
import { keys } from "../api/keys";

// お知らせの取得（docs/specs/T-07-notification.md「API」。data-fetching スキル：キーは keys.ts の工場から）

/** 一覧は20件ずつ。続きは「もっと見る」で、カーソルを付けて読む（docs/specs/T-115-wording.md「1.」） */
export const notificationsQuery = () => ({
  queryKey: keys.notifications.list(),
  initialPageParam: null as string | null,
  queryFn: ({ pageParam }: { pageParam: string | null }) =>
    apiGet(`/api/v1/notifications${pageParam ? `?cursor=${encodeURIComponent(pageParam)}` : ""}`, notificationPageSchema),
  getNextPageParam: (last: { nextCursor: string | null }) => last.nextCursor,
});

export const unreadCountQuery = () => ({
  queryKey: keys.notifications.unread(),
  queryFn: () => apiGet("/api/v1/notifications/unread-count", unreadCountSchema),
});

export const preferencesQuery = () => ({
  queryKey: keys.notifications.preferences(),
  queryFn: () => apiGet("/api/v1/me/notification-preferences", notificationPreferencesSchema),
});
