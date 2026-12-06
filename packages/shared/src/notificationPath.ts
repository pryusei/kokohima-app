import type { NotificationKind } from "./schemas/notification";

// お知らせの行き先（docs/specs/T-07-notification.md「お知らせ一覧」、docs/specs/T-104-push-open-target.md「1.」）。
// お知らせ一覧の行のリンクと、プッシュの中身の `path`（押したときに開く画面）は、どちらもこの関数で決める。
// パスに入れるのは対象の ID だけ。名前・ひとこと・端末の名前などは入れない

/** 行き先がないとき・読めないときに開く画面（今までのプッシュの行き先） */
export const NOTIFICATIONS_PATH = "/notifications";

export function notificationPathOf(n: { kind: NotificationKind; subjectId: string | null }): string {
  const id = n.subjectId ? encodeURIComponent(n.subjectId) : null;
  switch (n.kind) {
    case "invite_received":
    case "invite_declined":
    case "invite_countered":
    case "invite_skipped":
      return id ? `/invites/${id}` : "/invites";
    case "broadcast_received":
    case "broadcast_decided":
      return id ? `/broadcasts/${id}` : "/invites";
    case "meetup_confirmed":
    case "meetup_cancelled":
    case "meetup_left":
    case "meetup_reminder":
      return id ? `/meetups/${id}` : "/invites";
    case "friend_added":
      return id ? `/friends/${id}` : "/friends";
    case "availability_cancelled":
      return "/availability";
    case "calendar_reauth":
      return "/settings/calendar";
    case "new_login":
      // 設定のアカウント（ログアウト・全端末ログアウト）。?from=new_login で、移った先に理由と心当たりがないときの操作を出す。
      // 端末の名前は URL に載せない（docs/specs/T-11-design.md「画面のつながり」）
      return "/settings/account?from=new_login";
  }
}

/**
 * プッシュから開いてよい行き先の形（T-104「2.」）。`notificationPathOf` が返す形と、お知らせ一覧だけ。
 * Service Worker（apps/web/public/sw.js の TARGETS）は import できないので同じ表を持ち、
 * apps/web/src/pages/notifications.test.tsx で両方が同じ答えを返すことを確かめる。ID は UUID の文字だけ
 */
const NOTIFICATION_PATHS: readonly RegExp[] = [
  /^\/notifications$/,
  /^\/(invites|friends|availability)$/,
  /^\/settings\/calendar$/,
  /^\/settings\/account\?from=new_login$/,
  /^\/(invites|broadcasts|meetups|friends)\/[0-9A-Za-z-]{1,64}$/,
];

export const isNotificationPath = (path: unknown): path is string =>
  typeof path === "string" && NOTIFICATION_PATHS.some((re) => re.test(path));
