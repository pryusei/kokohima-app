import type { Broadcast, DirectInvite } from "@kokohima/shared";
import { useQuery } from "@tanstack/react-query";
import { broadcastsQuery, invitesQuery } from "./queries";

// 返事や決めることを待っているもの（docs/specs/T-99-home-todo.md）。
// 誘いタブの切り替えの点（T-66「2.」）・下のタブの点・「みんな」の上の行が、同じキーの一覧から同じ条件で読む

/** 届いた誘いで、返事を待っているもの */
export const isAwaitingReply = (i: DirectInvite) => i.direction === "received" && i.status === "pending";

/** 送った誘いに別の時間が返っていて、決めるのが自分のもの */
export const isCountered = (i: DirectInvite) => i.direction === "sent" && i.status === "counter_proposed";

/** 自分の募集で、受付中に応じた人がいるもの（応じた人の数は募集した本人にだけ届く） */
export const hasResponders = (b: Broadcast) => b.direction === "sent" && b.status === "open" && (b.responseCount ?? 0) > 0;

const someOf =
  <T>(test: (item: T) => boolean) =>
  (page: { items: T[] }) =>
    page.items.some(test);

/**
 * 誘いタブに点を付けるか（切り替えごと）。読み上げに添える文を返す。数は出さない（急かさない。T-66 決めたこと2）。
 * 読めないあいだ・読めなかったときは付けない
 */
export function useInviteDots() {
  const received = useQuery({ ...invitesQuery("received"), select: someOf(isAwaitingReply) });
  const sent = useQuery({ ...invitesQuery("sent"), select: someOf(isCountered) });
  const broadcasts = useQuery({ ...broadcastsQuery("sent"), select: someOf(hasResponders) });
  return {
    received: received.data ? "（届いています）" : undefined,
    sent: sent.data ? "（別の時間が返っています）" : undefined,
    broadcasts: broadcasts.data ? "（応じた人がいます）" : undefined,
  };
}

/** 下のタブ「誘い」に点を付けるか（切り替えのどれかに点があるとき） */
export function useInvitesTabDot() {
  const dots = useInviteDots();
  return Boolean(dots.received ?? dots.sent ?? dots.broadcasts);
}
