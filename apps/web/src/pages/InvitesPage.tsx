import type { Broadcast, DirectInvite, LinkInvite } from "@kokohima/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef } from "react";
import { apiSend } from "../api/client";
import { keys } from "../api/keys";
import { today } from "../availability/queries";
import {
  broadcastDeadlineText,
  broadcastStatusText,
  broadcastStatusTone,
  formatRange,
  inviteTimes,
  KIND_LABELS,
  meetupWhen,
  statusText,
  statusTone,
} from "../invitations/format";
import { broadcastsQuery, invitesQuery, linkInvitesQuery, meetupsQuery } from "../invitations/queries";
import { useInviteDots } from "../invitations/todo";
import { Badge } from "../ui/Badge";
import { ButtonLink, SendButton } from "../ui/Button";
import { EmptyState, FadeIn, LoadError, Loading } from "../ui/feedback";
import { screenHeading, useFocusAfterAction } from "../ui/focus";
import { BroadcastCard, InviteCard } from "../ui/InviteCard";
import { Link } from "../ui/Link";
import { Section, TabIcon, TabScreen } from "../ui/Navigation";
import { MotionRow, useRowExits } from "../ui/RowMotion";
import { honorificOf, meQuery, nameOfProfile } from "../account/me";

// 誘いタブ（docs/specs/T-04-direct-invite.md・T-05-broadcast.md「画面」、キャンバス「6 誘い」）：届いた・送った・募集・決まった
// 切り替えの名前は見出し「届いています」と同じ言い方にそろえる（docs/specs/T-115-wording.md「3.」。URL の ?tab= は今のまま）

const TABS = [
  { id: "received", label: "届いた" },
  { id: "sent", label: "送った" },
  { id: "broadcasts", label: "募集" },
  { id: "meetups", label: "決まった" },
] as const;
type Tab = (typeof TABS)[number]["id"];

const NO_LINK_INVITES: LinkInvite[] = [];
const linkInviteKey = (l: LinkInvite) => l.id;

/** 空の一覧の次の一歩（docs/specs/T-112-no-dead-ends.md「2.」）。今の「みんな」へ移るだけ */
const toEveryone = (
  <Link to="/" className="flex min-h-11 items-center text-s text-link underline">
    みんなのここ暇を見る<span aria-hidden="true"> ›</span>
  </Link>
);

/**
 * 送信の一番上の「リンクで送った誘い」（docs/specs/T-37-invite-from-invitation.md「5.」）。返事待ちのリンクがあるときだけ。
 * 開いたかどうかは出さない。「リンクを無効にする」は確認なしで、押したら静かに消える（失敗したら元の場所に戻る。M-10）
 */
function LinkInviteList() {
  const queryClient = useQueryClient();
  const links = useQuery(linkInvitesQuery());
  const exits = useRowExits(links.data?.items ?? NO_LINK_INVITES, linkInviteKey);
  const { leave, restore } = exits;
  const revoke = useMutation({
    mutationFn: (id: string) => apiSend("POST", `/api/v1/link-invites/${encodeURIComponent(id)}/revoke`, undefined),
    onMutate: (id) => leave(id),
    onError: (_error, id) => restore(id),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: keys.linkInvites.list() }),
  });
  // 「リンクを無効にする」を押した行が閉じてフォーカスが外れたら、節の見出しへ移す。残る行がなければ画面の見出し「誘い」へ（docs/specs/T-47-a11y.md「5.」）。
  // 押したときに1回だけ予約する（そのあとの読み直しではフォーカスを動かさない）
  const heading = useRef<HTMLHeadingElement>(null);
  const remaining = exits.rows.filter((r) => !r.leaving).length;
  const focusAfterRevoke = useFocusAfterAction(() => (remaining > 0 ? heading.current : screenHeading()));
  if (!links.data || exits.rows.length === 0) return null;
  return (
    <Section title="リンクで送った誘い" headingRef={heading}>
      <ul aria-label="リンクで送った誘い" className="rounded-l bg-surface px-4 shadow-card">
        {exits.rows.map((row) => (
          <MotionRow
            key={row.key}
            row={row}
            onHidden={exits.hidden}
            onAppeared={exits.appeared}
            className="flex items-center justify-between gap-2 border-b border-line py-3 group-last:border-b-0"
          >
            <span className="flex min-w-0 flex-col items-start gap-1">
              <span className="tabular-nums">{formatRange(row.item)}</span>
              <Badge tone="pending">返事待ち</Badge>
            </span>
            <SendButton
              variant="ghost"
              size="s"
              onClick={(e) => {
                focusAfterRevoke(e.currentTarget);
                revoke.mutate(row.item.id);
              }}
            >
              リンクを無効にする
            </SendButton>
          </MotionRow>
        ))}
      </ul>
    </Section>
  );
}

function InviteItem({ invite }: { invite: DirectInvite }) {
  const box = invite.direction;
  const name = nameOfProfile(invite.counterpart);
  const times = inviteTimes(invite);
  return (
    <InviteCard
      to={`/invites/${invite.id}`}
      avatarName={invite.counterpart.displayName}
      avatarUrl={invite.counterpart.avatarUrl}
      title={box === "sent" ? `${honorificOf(invite.counterpart)}へ` : name}
      subtitle={KIND_LABELS[invite.kind]}
      when={times.when}
      whenNote={times.original}
      note={invite.message}
      status={statusText(invite)}
      tone={statusTone(invite.status)}
    />
  );
}

/** 受け取った募集のカード */
function ReceivedBroadcastItem({ b }: { b: Broadcast }) {
  return (
    <BroadcastCard
      to={`/broadcasts/${b.id}`}
      avatarName={b.owner.displayName}
      avatarUrl={b.owner.avatarUrl}
      title={`${honorificOf(b.owner)}の募集`}
      subtitle="暇な人いる？"
      when={formatRange(b)}
      whenNote={broadcastDeadlineText(b)}
      note={b.message}
      status={broadcastStatusText(b)}
      tone={broadcastStatusTone(b)}
    />
  );
}

/** 送信の一覧（今のまま） */
function SentInviteList() {
  const invites = useQuery(invitesQuery("sent"));
  if (invites.isPending) return <Loading />;
  if (invites.isError) return <LoadError retry={() => void invites.refetch()} />;
  if (invites.data.items.length === 0) return <EmptyState title="まだ誘っていません" icon={<TabIcon tab="/invites" size={56} />} action={toEveryone} />;
  return (
    <FadeIn>
      <ul aria-label="送った誘い" className="flex flex-col gap-4">
        {invites.data.items.map((invite) => (
          <li key={invite.id}>
            <InviteItem invite={invite} />
          </li>
        ))}
      </ul>
    </FadeIn>
  );
}

export type ReceivedItem = { kind: "invite"; item: DirectInvite } | { kind: "broadcast"; item: Broadcast };

/** 返事を待っているもの：届いた誘い（pending）と、受け取った募集で自分が応じていない open のもの */
const isWaiting = (r: ReceivedItem) => (r.kind === "invite" ? r.item.status === "pending" : r.item.status === "open" && r.item.respondedByMe !== true);

/**
 * 「届いた」の2つの節（docs/specs/T-66-invites-and-form.md「1.」）。上は返事を待っているもの（返事の期限の早い順）、
 * 下はそれ以外（作られた日時の新しい順）。受け取った募集は閲覧者ごとの状態（open／closed）と respondedByMe だけで分ける（T-05 不変条件）
 */
export function splitReceived(invites: DirectInvite[], broadcasts: Broadcast[]) {
  const all: ReceivedItem[] = [
    ...invites.map((item) => ({ kind: "invite" as const, item })),
    ...broadcasts.map((item) => ({ kind: "broadcast" as const, item })),
  ];
  const waiting = all.filter(isWaiting).sort((a, b) => Date.parse(a.item.expiresAt) - Date.parse(b.item.expiresAt));
  const rest = all.filter((r) => !isWaiting(r)).sort((a, b) => Date.parse(b.item.createdAt) - Date.parse(a.item.createdAt));
  return { waiting, rest };
}

function ReceivedSection({ title, items }: { title: string; items: ReceivedItem[] }) {
  if (items.length === 0) return null;
  return (
    <Section title={title}>
      <ul aria-label={title} className="flex flex-col gap-4">
        {items.map((r) => (
          <li key={`${r.kind}-${r.item.id}`}>{r.kind === "invite" ? <InviteItem invite={r.item} /> : <ReceivedBroadcastItem b={r.item} />}</li>
        ))}
      </ul>
    </Section>
  );
}

/** 届いた：届いた誘いと受け取った募集を1つにまとめる。2つは並列に読む（取得の連鎖を作らない） */
function ReceivedList() {
  const invites = useQuery(invitesQuery("received"));
  const broadcasts = useQuery(broadcastsQuery("received"));
  if (invites.isPending || broadcasts.isPending) {
    // 片方が読めなかったら、もう片方を待たずに出す
    if (!invites.isError && !broadcasts.isError) return <Loading />;
  }
  if (invites.isError && broadcasts.isError) return <LoadError retry={() => void Promise.all([invites.refetch(), broadcasts.refetch()])} />;
  const { waiting, rest } = splitReceived(invites.data?.items ?? [], broadcasts.data?.items ?? []);
  const loaded = invites.isSuccess && broadcasts.isSuccess;
  if (loaded && waiting.length === 0 && rest.length === 0) return <EmptyState title="まだ誘いは届いていません" icon={<TabIcon tab="/invites" size={56} />} action={toEveryone} />;
  return (
    <FadeIn className="flex flex-col gap-6">
      {invites.isError && <LoadError retry={() => void invites.refetch()} />}
      {broadcasts.isError && <LoadError retry={() => void broadcasts.refetch()} />}
      <ReceivedSection title="届いています" items={waiting} />
      <ReceivedSection title="これまで" items={rest} />
    </FadeIn>
  );
}

/** 自分の募集（「募集」の切り替え。受け取った募集は「届いた」にある。docs/specs/T-66-invites-and-form.md「1.」「4.」） */
function OwnBroadcastList() {
  const broadcasts = useQuery(broadcastsQuery("sent"));
  // 自分のアイコン（ヘッダーと同じキャッシュ。読めないあいだは Avatar の今の振る舞い）
  const me = useQuery({ ...meQuery(), retry: false, retryOnMount: false, refetchOnMount: false });
  const label = "自分の募集";
  return (
    <Section title={label}>
      {broadcasts.isPending && <Loading />}
      {broadcasts.isError && <LoadError retry={() => void broadcasts.refetch()} />}
      {broadcasts.data?.items.length === 0 && <p className="text-ink-muted">まだありません</p>}
      {/* 読み込みのあと最初に描く一覧はフェードで入る（M-06。外の Broadcasts の FadeIn は切り替えの中身で、読み込みより先に描く） */}
      {broadcasts.data && (
        <ul aria-label={label} className="kh-fade flex flex-col gap-4">
          {broadcasts.data.items.map((b) => (
            <li key={b.id}>
              <BroadcastCard
                to={`/broadcasts/${b.id}`}
                avatarName={me.data?.displayName ?? null}
                avatarUrl={me.data?.avatarUrl ?? null}
                title="暇な人いる？"
                subtitle="自分の募集"
                when={formatRange(b)}
                whenNote={broadcastDeadlineText(b)}
                note={b.message}
                status={broadcastStatusText(b)}
                tone={broadcastStatusTone(b)}
              />
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

function Broadcasts() {
  return (
    <FadeIn className="flex flex-col gap-6">
      <ButtonLink to="/broadcasts/new" variant="lamp" block>
        暇な人いる？と募る
      </ButtonLink>
      <OwnBroadcastList />
    </FadeIn>
  );
}

function MeetupList() {
  const meetups = useQuery(meetupsQuery());
  if (meetups.isPending) return <Loading />;
  if (meetups.isError) return <LoadError retry={() => void meetups.refetch()} />;
  if (meetups.data.items.length === 0) return <EmptyState title="これからの決まった予定はありません" icon={<TabIcon tab="/invites" size={56} />} action={toEveryone} />;
  // 「今日」「明日」は一覧を出した時刻の日付で決める（T-110）
  const day = today();
  return (
    <FadeIn>
      <ul aria-label="決まった予定" className="flex flex-col gap-4">
        {meetups.data.items.map((m) => (
          <li key={m.id}>
            <InviteCard
              to={`/meetups/${m.id}`}
              avatarName={m.participants[0]?.displayName ?? null}
              avatarUrl={m.participants[0]?.avatarUrl ?? null}
              title={m.participants.map(nameOfProfile).join("・")}
              subtitle="予定"
              when={meetupWhen(m, day)}
              note={m.message}
              status="決まった"
              tone="meet"
            />
          </li>
        ))}
      </ul>
    </FadeIn>
  );
}

/**
 * 切り替えの灯りの点（docs/specs/T-66-invites-and-form.md「2.」、T-99-home-todo.md）。数は出さない（急かさない）。
 * 受信：届いた誘いが pending。送信：送った誘いに別の時間が返っている（counter_proposed）。募集：自分の募集に応じた人がいる。
 * 受け取った募集には付けない。値は点に添える読み上げの文（invitations/todo.ts の useInviteDots）
 */
/** search は ?tab= を含む URL の検索部分。シートの後ろに出すときは、開いたときの値を App が渡す */
export function InvitesPage({ search }: { search: string }) {
  const requested = new URLSearchParams(search).get("tab");
  const tab: Tab = TABS.some((t) => t.id === requested) ? (requested as Tab) : "received";
  const index = TABS.findIndex((t) => t.id === tab);
  const dots: Partial<Record<Tab, string>> = useInviteDots();

  return (
    <TabScreen title="誘い">
      <nav aria-label="誘いの一覧" className="relative grid grid-cols-4 gap-1 rounded-m bg-surface-sunken p-1">
        {/* 白い板は1枚で、今の項目の下へ滑る（docs/specs/T-56-motion.md「M-08」）。幅は項目と同じ（4分の1から隙間を引いたもの）、
            1つ動くごとに自分の幅と隙間（0.25rem）の分ずれる。最初の描画では動かない（transition だけ） */}
        <span
          aria-hidden="true"
          data-testid="segment-plate"
          className="absolute inset-y-1 left-1 w-[calc((100%-1.25rem)/4)] rounded-s bg-surface shadow-card transition-transform duration-(--duration-base) ease-out"
          style={{ transform: `translateX(calc(${index} * (100% + 0.25rem)))` }}
        />
        {TABS.map((t) => (
          <Link
            key={t.id}
            to={`/invites?tab=${t.id}`}
            current={tab === t.id}
            className={`relative flex min-h-11 items-center justify-center rounded-s text-center font-bold no-underline ${tab === t.id ? "text-ink" : "text-ink-muted"}`}
          >
            {t.label}
            {dots[t.id] && (
              <>
                <span aria-hidden="true" data-testid={`dot-${t.id}`} className="absolute top-1.5 right-[22%] size-2 rounded-full bg-lamp" />
                <span className="sr-only">{dots[t.id]}</span>
              </>
            )}
          </Link>
        ))}
      </nav>
      {/* 中身は切り替えるたびに作り直し、フェードで入る（FadeIn） */}
      {tab === "sent" && <LinkInviteList key="link-invites" />}
      {tab === "meetups" ? (
        <MeetupList key={tab} />
      ) : tab === "broadcasts" ? (
        <Broadcasts key={tab} />
      ) : tab === "sent" ? (
        <SentInviteList key={tab} />
      ) : (
        <ReceivedList key={tab} />
      )}
    </TabScreen>
  );
}
