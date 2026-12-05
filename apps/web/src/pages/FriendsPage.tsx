import { friendPageSchema, inviteLinkPageSchema, type Friend, type InviteLink } from "@kokohima/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef, useState, type RefObject } from "react";
import { apiGet, apiSend } from "../api/client";
import { keys } from "../api/keys";
import { InviteLinkSheet } from "../account/InviteLinkSheet";
import { RingLinkSheet } from "../account/RingLinkSheet";
import { ringListQuery } from "../rings/queries";
import { formatDate, localDateOf } from "../availability/format";
import { displayNameOf } from "../account/me";
import { Avatar } from "../ui/Avatar";
import { Badge } from "../ui/Badge";
import { Button, buttonClass, SendButton } from "../ui/Button";
import { EmptyState, LoadError, Loading, Note } from "../ui/feedback";
import { useFocusAfterAction } from "../ui/focus";
import { Link } from "../ui/Link";
import { Section, TabIcon, TabScreen } from "../ui/Navigation";
import { markCreatedRow, MotionRow, useRowExits } from "../ui/RowMotion";
import { Switch } from "../ui/Switch";

// 友達タブ（docs/specs/T-02-friends.md「画面」、キャンバス「7 友達」「17 招待リンクの発行」）。グループのリンクと節「グループ」（docs/specs/T-38-ring-link.md・T-68-ring-group.md）

type FriendPage = { items: Friend[]; nextCursor: string | null };


function FriendRow({ friend }: { friend: Friend }) {
  const queryClient = useQueryClient();
  const [failed, setFailed] = useState(false);

  // 「自分の暇を見せる」は楽観的更新（data-fetching スキル）
  const toggle = useMutation({
    mutationFn: (sharesMyAvailability: boolean) =>
      apiSend("PATCH", `/api/v1/friends/${friend.id}`, { sharesMyAvailability }),
    onMutate: async (sharesMyAvailability) => {
      setFailed(false);
      await queryClient.cancelQueries({ queryKey: keys.friends.list() });
      const previous = queryClient.getQueryData<FriendPage>(keys.friends.list());
      queryClient.setQueryData<FriendPage>(keys.friends.list(), (page) =>
        page && {
          ...page,
          items: page.items.map((f) => (f.id === friend.id ? { ...f, sharesMyAvailability } : f)),
        },
      );
      return { previous };
    },
    onError: (_err, _vars, context) => {
      if (context?.previous) queryClient.setQueryData(keys.friends.list(), context.previous);
      setFailed(true);
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: keys.friends.list() }),
  });

  const name = displayNameOf(friend.displayName);
  return (
    // 押している間は地を沈める（docs/specs/T-56-motion.md「M-11」）。一覧の左右の余白まで沈むよう、行を余白の分だけ広げる
    // 1人1行（アイコン・名前・スイッチ）。スイッチの説明は一覧の上に1回だけ出し、読み上げの名前に相手の名前を入れる（docs/specs/T-62-ui-polish.md「U-13」）
    <li className="-mx-4 flex flex-col gap-1 border-b border-line px-4 py-1 last:border-b-0 transition-[background-color] duration-(--duration-press) active:bg-surface-sunken lg:hover:bg-surface-sunken">
      <div className="flex items-center gap-2">
        <Avatar name={friend.displayName} src={friend.avatarUrl} />
        <Link to={`/friends/${friend.id}`} className="min-h-11 min-w-0 flex-1 truncate py-2.5 font-bold text-ink no-underline">
          {name}
        </Link>
        <Switch checked={friend.sharesMyAvailability} onChange={(v) => toggle.mutate(v)}>
          <span className="sr-only">{name}に自分の暇を見せる</span>
        </Switch>
      </div>
      {failed && (
        <p role="status" className="text-s text-ink-muted">
          保存できませんでした。もう一度お試しください。
        </p>
      )}
    </li>
  );
}

const NO_LINKS: InviteLink[] = [];
const linkKey = (link: InviteLink) => link.id;

/** friendsHeading：「友達一覧」の見出し（最後の1件を無効にしたときのフォーカスの移し先） */
function ActiveInviteLinks({ friendsHeading }: { friendsHeading: RefObject<HTMLHeadingElement | null> }) {
  const queryClient = useQueryClient();
  const links = useQuery({
    queryKey: keys.inviteLinks.list(),
    queryFn: () => apiGet("/api/v1/invite-links", inviteLinkPageSchema),
  });
  // 無効にした行は閉じて消え、失敗したら元の場所に開いて戻る。発行した行は開いて一度だけ光る（docs/specs/T-56-motion.md「M-10」）
  const exits = useRowExits(links.data?.items ?? NO_LINKS, linkKey);
  const { leave, restore } = exits;
  const revoke = useMutation({
    mutationFn: (id: string) => apiSend("POST", `/api/v1/invite-links/${id}/revoke`, undefined),
    onMutate: (id) => leave(id),
    onError: (_error, id) => restore(id),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: keys.inviteLinks.list() }),
  });
  // 「無効にする」を押した行が閉じてフォーカスが外れたら、節の見出しへ移す。残る行がなければ「友達一覧」の見出しへ（docs/specs/T-47-a11y.md「5.」）。
  // 押したときに1回だけ予約する（そのあとの読み直しではフォーカスを動かさない）
  const linksHeading = useRef<HTMLHeadingElement>(null);
  const remaining = exits.rows.filter((r) => !r.leaving).length;
  const focusAfterRevoke = useFocusAfterAction(() => (remaining > 0 ? linksHeading.current : friendsHeading.current));
  if (!links.data || exits.rows.length === 0) return null;
  return (
    <Section title="有効な招待リンク" aside={`${links.data.items.length}件`} headingRef={linksHeading}>
      <ul className="rounded-l bg-surface px-4 shadow-card">
        {exits.rows.map((row) => (
          <MotionRow
            key={row.key}
            row={row}
            onHidden={exits.hidden}
            onAppeared={exits.appeared}
            className="flex items-center justify-between gap-2 border-b border-line py-3 group-last:border-b-0"
          >
            {/* 残りの人数を先に、期限はほかの画面と同じ「12/2（水）」で書く（docs/specs/T-62-ui-polish.md「U-05」「U-17」） */}
            <span className="flex min-w-0 flex-col tabular-nums">
              <span>あと{row.item.maxUses - row.item.uses}人使える</span>
              <span className="text-s text-ink-muted">{formatDate(localDateOf(row.item.expiresAt))}まで</span>
            </span>
            <SendButton variant="ghost" size="s" className="whitespace-nowrap" onClick={(e) => {
                focusAfterRevoke(e.currentTarget);
                revoke.mutate(row.item.id);
              }}
            >
              無効にする
            </SendButton>
          </MotionRow>
        ))}
      </ul>
    </Section>
  );
}

/** 節「グループ」：入っているグループがあるときだけ（docs/specs/T-38-ring-link.md「振る舞い 8.」）。押すとグループの画面 */
function MyRings() {
  const rings = useQuery(ringListQuery());
  if (!rings.data || rings.data.items.length === 0) return null;
  return (
    <Section title="グループ">
      <ul aria-label="グループ" className="rounded-l bg-surface px-4 shadow-card">
        {rings.data.items.map((ring) => (
          <li key={ring.id} className="border-b border-line last:border-b-0">
            <Link to={`/rings/${ring.id}`} className="flex min-h-11 items-center justify-between gap-2 py-2 text-ink no-underline">
              <span className="min-w-0 flex-1 truncate">{ring.name}</span>
              {ring.isOwner && <Badge tone="quiet">作ったグループ</Badge>}
              <span aria-hidden="true">›</span>
            </Link>
          </li>
        ))}
      </ul>
    </Section>
  );
}

export function FriendsPage() {
  const friends = useQuery({ queryKey: keys.friends.list(), queryFn: () => apiGet("/api/v1/friends", friendPageSchema) });
  const [issuing, setIssuing] = useState(false);
  const friendsHeading = useRef<HTMLHeadingElement>(null);
  const [ringing, setRinging] = useState(false);
  // 人数が分かって0人のときだけ。読み込み中・読めないときは今のまま（2つのボタン）
  const zero = friends.data?.items.length === 0;

  return (
    <TabScreen title="友達">
      {/* 友達が0人：主のボタンは1つ（「みんな」の0人の画面とそろえる）。グループは下の文字のボタン（docs/specs/T-96-friends-zero.md 決めたこと1）。
          人数が分かる前と後で同じ要素のまま見た目と文言だけを替える（読み込み中に押したボタンが差し替わって押した操作が消えないように） */}
      <Button variant="primary" block onClick={() => setIssuing(true)}>
        {zero ? "友達にリンクを送る（LINEなど）" : "招待リンクを作る"}
      </Button>
      <button
        type="button"
        className={zero ? "flex min-h-11 items-center self-center text-s text-link underline" : buttonClass("secondary", { block: true })}
        onClick={() => setRinging(true)}
      >
        グループのリンクを作る
      </button>
      <Section title="友達一覧" aside={friends.data ? `${friends.data.items.length}人` : undefined} headingRef={friendsHeading}>
        {friends.isPending && <Loading variant="list" />}
        {friends.isError && <LoadError retry={() => void friends.refetch()} />}
        {friends.data?.items.length === 0 && (
          <EmptyState title="まだ友達はいません" description="よく遊ぶ友達にリンクを送っておくと、暇が重なった時だけ静かにわかります。" icon={<TabIcon tab="/friends" size={56} />} />
        )}
        {friends.data && friends.data.items.length > 0 && (
          <>
            <Note>右のスイッチで、自分の暇を見せるかを選べます。切り替えても、相手には通知されません。</Note>
            <ul aria-label="友達一覧" className="kh-fade rounded-l bg-surface px-4 shadow-card">
              {friends.data.items.map((f) => (
                <FriendRow key={f.id} friend={f} />
              ))}
            </ul>
          </>
        )}
      </Section>
      <MyRings />
      <ActiveInviteLinks friendsHeading={friendsHeading} />
      {issuing && <InviteLinkSheet onClose={() => setIssuing(false)} onCreated={markCreatedRow} />}
      {ringing && <RingLinkSheet onClose={() => setRinging(false)} />}
    </TabScreen>
  );
}
