import type { Broadcast, DirectInvite } from "@kokohima/shared";
import { useQuery } from "@tanstack/react-query";
import {
  broadcastStatusText,
  broadcastStatusTone,
  formatRange,
  inviteTimes,
  KIND_LABELS,
  statusText,
  statusTone,
} from "../invitations/format";
import { broadcastsQuery, invitesQuery, meetupsQuery } from "../invitations/queries";
import { ButtonLink } from "../ui/Button";
import { EmptyState, FadeIn, LoadError, Loading } from "../ui/feedback";
import { BroadcastCard, InviteCard } from "../ui/InviteCard";
import { Link } from "../ui/Link";
import { Section, TabScreen } from "../ui/Navigation";
import { honorificOf, meQuery, nameOfProfile } from "../account/me";

// 誘いタブ（docs/specs/T-04-direct-invite.md・T-05-broadcast.md「画面」、キャンバス「6 誘い」）：受信・送信・募集・成立

const TABS = [
  { id: "received", label: "受信" },
  { id: "sent", label: "送信" },
  { id: "broadcasts", label: "募集" },
  { id: "meetups", label: "決まった" },
] as const;
type Tab = (typeof TABS)[number]["id"];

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
  if (invites.data.items.length === 0) return <EmptyState title="まだ誘っていません" />;
  return (
    <FadeIn>
      <ul aria-label="送信した誘い" className="flex flex-col gap-4">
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
 * 「受信」の2つの節（docs/specs/T-66-invites-and-form.md「1.」）。上は返事を待っているもの（返事の期限の早い順）、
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

/** 受信：届いた誘いと受け取った募集を1つにまとめる。2つは並列に読む（取得の連鎖を作らない） */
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
  if (loaded && waiting.length === 0 && rest.length === 0) return <EmptyState title="まだ誘いは届いていません" />;
  return (
    <FadeIn className="flex flex-col gap-6">
      {invites.isError && <LoadError retry={() => void invites.refetch()} />}
      {broadcasts.isError && <LoadError retry={() => void broadcasts.refetch()} />}
      <ReceivedSection title="届いています" items={waiting} />
      <ReceivedSection title="これまで" items={rest} />
    </FadeIn>
  );
}

/** 自分の募集（「募集」の切り替え。受け取った募集は「受信」にある。docs/specs/T-66-invites-and-form.md「1.」「4.」） */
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
  if (meetups.data.items.length === 0) return <EmptyState title="これからの決まった予定はありません" />;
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
              when={formatRange(m)}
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
 * 切り替えの灯りの点（docs/specs/T-66-invites-and-form.md「2.」）。数は出さない（急かさない）。
 * 受信：届いた誘いが pending のとき。送信：送った誘いに別の時間が返っている（counter_proposed）とき。受け取った募集には付けない。
 * 読むのは誘いの一覧の最初のページ（今と同じキー）。値は点に添える読み上げの文
 */
function useTabDots(): Partial<Record<Tab, string>> {
  const received = useQuery(invitesQuery("received"));
  const sent = useQuery(invitesQuery("sent"));
  return {
    received: received.data?.items.some((i) => i.status === "pending") ? "（届いています）" : undefined,
    sent: sent.data?.items.some((i) => i.status === "counter_proposed") ? "（別の時間が返っています）" : undefined,
  };
}

/** search は ?tab= を含む URL の検索部分。シートの後ろに出すときは、開いたときの値を App が渡す */
export function InvitesPage({ search }: { search: string }) {
  const requested = new URLSearchParams(search).get("tab");
  const tab: Tab = TABS.some((t) => t.id === requested) ? (requested as Tab) : "received";
  const index = TABS.findIndex((t) => t.id === tab);
  const dots = useTabDots();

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
            className={`relative rounded-s py-1.5 text-center font-bold no-underline ${tab === t.id ? "text-ink" : "text-ink-muted"}`}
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
