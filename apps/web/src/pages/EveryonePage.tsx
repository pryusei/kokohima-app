import type { Friend, FriendAvailability, Ring } from "@kokohima/shared";
import { useQuery, useQueryClient, type UseQueryResult } from "@tanstack/react-query";
import { useEffect, useId, useState } from "react";
import { keys } from "../api/keys";
import { formatDate, formatSlot, isNow, localDateOf, relativeDay } from "../availability/format";
import { FreeNowCard } from "../availability/FreeNowCard";
import { everyoneQuery, isNotFound, isRateLimited, today } from "../availability/queries";
import { useNow } from "../availability/useNow";
import { initialRange } from "../invitations/format";
import { HomeTodo } from "../invitations/HomeTodo";
import { AvailabilityChip } from "../ui/AvailabilityChip";
import { Avatar } from "../ui/Avatar";
import { Button, ButtonLink, buttonClass } from "../ui/Button";
import { EmptyState, LoadError, Loading } from "../ui/feedback";
import { Link } from "../ui/Link";
import { TabScreen } from "../ui/Navigation";
import { everyFriendQuery } from "../account/friends";
import { InviteLinkSheet } from "../account/InviteLinkSheet";
import { displayNameOf } from "../account/me";
import { FriendWishes } from "../wish/FriendWishes";
import { ringFriendIds, ringListQuery, ringMembersQuery } from "../rings/queries";
import { navigate } from "../router";
import { liveInviteForSlot } from "../invitations/nextStep";
import { invitesQuery } from "../invitations/queries";
import { Chip } from "../ui/form";

// ホーム＝「みんな」（docs/specs/T-03-availability.md「画面」、キャンバス「4 みんな」）
// 「誰を誘う？」と、友達の有無で分けた空の状態は docs/specs/T-34-kokodou-entry.md
// 一番上の今ひまのボタンと、友達の行の「今」の印は docs/specs/T-40-ima-hima.md
// 見出しの下のグループのチップで、グループの友達のここ暇に絞る（?ring=<id>。docs/specs/T-68-ring-group.md「4.」）

/** 枠の時間を入れた誘いの作成へ（開始は次の15分の区切り以降、長さは24時間まで）。終わりかけの枠は null */
function inviteLink(item: FriendAvailability) {
  const range = initialRange(item, Date.now());
  if (!range) return null;
  const params = new URLSearchParams({ friend: item.friend.id, startsAt: range.startsAt, endsAt: range.endsAt });
  return `/invites/new?${params.toString()}`;
}

function InviteFromSlot({ item }: { item: FriendAvailability }) {
  // 送った誘いの一覧（誘いタブと同じキー。最初の50件）。読めるまでと読めないときは今のまま「この時間に誘う」
  const sent = useQuery(invitesQuery("sent"));
  const invited = sent.data ? liveInviteForSlot(item, sent.data.items) : null;
  if (invited) {
    // この友達にこの枠の時間でもう誘っている：押しても同じ時間は送れないので、その誘いの詳細へ（docs/specs/T-112-no-dead-ends.md「3.」）
    return (
      <Link to={`/invites/${invited.id}`} className={`${buttonClass("ghost", { size: "s" })} self-start no-underline`}>
        誘っています<span aria-hidden="true"> ›</span>
      </Link>
    );
  }
  const to = inviteLink(item);
  if (!to) return null;
  return (
    // 枠のある小さなボタン（docs/specs/T-62-ui-polish.md「U-08」）。size="s" は見た目ごと高さ44px（docs/specs/T-47-a11y.md「1.」決めたこと1）なので、当たり領域を疑似要素で広げない
    <Link to={to} className={`${buttonClass("secondary", { size: "s" })} self-start no-underline`}>
      この時間に誘う
    </Link>
  );
}

/**
 * 日付ごとに分ける。日付の帯の中は、自分と重なる枠を先に、そのあと重ならない枠（それぞれ開始時刻の順）
 * （docs/specs/T-66-invites-and-form.md「5.」）
 */
export function groupByDate(items: FriendAvailability[]) {
  const groups = new Map<string, FriendAvailability[]>();
  for (const item of items) {
    const date = localDateOf(item.startsAt);
    const list = groups.get(date) ?? [];
    list.push(item);
    groups.set(date, list);
  }
  const byStart = (a: FriendAvailability, b: FriendAvailability) => Date.parse(a.startsAt) - Date.parse(b.startsAt);
  return [...groups.entries()].map(
    ([date, list]) =>
      [date, [...list.filter((i) => i.overlapsMine).sort(byStart), ...list.filter((i) => !i.overlapsMine).sort(byStart)]] as const,
  );
}

/**
 * 「誰を誘う？」：友達全員の顔を横に並べ、押すとその友達を入れた誘いの作成を開く（T-34）。
 * 友達の一覧（T-02）の並びのまま、ここ暇の有無や見せる／見せないで並べ替えも印付けもしない
 */
function WhoToInvite({ friends }: { friends: Friend[] }) {
  const headingId = useId();
  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-2">
      <h2 id={headingId} className="text-l font-bold">
        誰を誘う？
      </h2>
      <ul className="-mx-4 flex gap-3 overflow-x-auto px-4 pt-1 pb-1 lg:-mx-6 lg:px-6">
        {friends.map((f) => {
          const name = displayNameOf(f.displayName);
          return (
            <li key={f.id} className="shrink-0">
              <Link
                to={`/invites/new?friend=${encodeURIComponent(f.id)}`}
                className="flex w-16 flex-col items-center gap-1 text-ink no-underline transition-transform duration-(--duration-press) ease-out active:scale-[.95]"
              >
                <Avatar name={f.displayName} src={f.avatarUrl} size="l" />
                {/* 名前は見えている文字を含める（「◯◯を誘う」。WCAG 2.5.3。docs/specs/T-47-a11y.md「4.」） */}
                <span className="w-full truncate text-center text-s">
                  {name}
                  <span className="sr-only">を誘う</span>
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** 「今」の印（今ひま。T-40）。見えている枠のうち、今を15分で切り上げた時刻までに始まり、まだ終わっていない枠にだけ付ける。
 * 時刻はこの部品の中で30秒ごとに取り直す（「みんな」全体を描き直さない） */
function NowMark({ slot }: { slot: FriendAvailability }) {
  const now = useNow();
  if (!isNow(slot, now)) return null;
  return (
    <span className="rounded-full bg-lamp px-1.5 text-xs font-bold text-on-lamp">
      今<span className="sr-only">ひま</span>
    </span>
  );
}

/**
 * 「暇な人いる？と募る」の場所（docs/specs/T-65-review-small-fixes.md「2.」）。募集の宛先は2人以上なので、
 * 友達が1人のときは代わりに「友達を招待する」。人数が分かる前（読み込み中）はどちらも出さない（あとで替わらないように）。
 * 友達の一覧を読めないときは募るボタン（募集の作成の画面で宛先を読み直せる）
 */
function GatherOrInvite({
  friends,
  failed,
  onInvite,
  ringId,
}: {
  friends: Friend[] | undefined;
  failed: boolean;
  onInvite: () => void;
  ringId: string | null;
}) {
  if (friends?.length === 1) {
    return (
      <Button variant="primary" block onClick={onInvite}>
        友達を招待する
      </Button>
    );
  }
  if (!friends && !failed) return null;
  return (
    // グループで絞っているときは、そのグループの友達を選んだ状態で開く（T-68「4.」）
    <ButtonLink to={ringId ? `/broadcasts/new?ring=${encodeURIComponent(ringId)}` : "/broadcasts/new"} variant="lamp" block>
      暇な人いる？と募る
    </ButtonLink>
  );
}

/** 日付の帯の中身。今日・明日は言葉を前に付け、日付は細字にする（docs/specs/T-62-ui-polish.md「U-15」） */
function DayLabel({ day, today }: { day: string; today: string }) {
  const word = relativeDay(day, today);
  if (!word) return formatDate(day);
  return (
    <>
      {word} <span className="font-normal text-ink-muted">{formatDate(day)}</span>
    </>
  );
}

/** グループのチップ。先頭は「みんな」（絞らない）。選んだグループは URL のクエリに持つ（ブラウザのストレージに置かない） */
function RingFilter({ rings, ringId }: { rings: Ring[]; ringId: string | null }) {
  const pick = (id: string | null) => navigate(id ? `/?ring=${encodeURIComponent(id)}` : "/", { replace: true });
  return (
    <div role="group" aria-label="グループで絞る" className="-mx-4 flex gap-2 overflow-x-auto px-4 py-0.5 lg:-mx-6 lg:px-6">
      <Chip selected={ringId === null} onClick={() => pick(null)}>
        みんな
      </Chip>
      {rings.map((r) => (
        <Chip key={r.id} selected={r.id === ringId} onClick={() => pick(r.id)}>
          {r.name}
        </Chip>
      ))}
    </div>
  );
}

export function EveryonePage({ search = "" }: { search?: string }) {
  const date = today();
  const queryClient = useQueryClient();
  const ringId = new URLSearchParams(search).get("ring");
  // 友達とここ暇は並列に読む（取得の連鎖を作らない。data-fetching スキル）
  const friends = useQuery(everyFriendQuery());
  const everyone = useQuery(everyoneQuery(date, ringId ?? undefined));
  const rings = useQuery(ringListQuery());
  const members = useQuery({ ...ringMembersQuery(ringId ?? ""), enabled: ringId !== null });
  const [inviting, setInviting] = useState(false);
  // グループが消えた・外された（404）：チップの列を読み直し、「みんな」に戻す（何も出さない）
  const gone = ringId !== null && (isNotFound(everyone.error) || isNotFound(members.error));
  useEffect(() => {
    if (!gone) return;
    void queryClient.invalidateQueries({ queryKey: keys.rings.all() });
    navigate("/", { replace: true });
  }, [gone, queryClient]);
  const ringFriends = ringId !== null && members.data ? new Set(ringFriendIds(members.data.items)) : null;
  // グループで絞っているときは、顔の列もグループの友達だけ（読み込むまでは出さない）
  const faces = friends.data && (ringId === null ? friends.data : ringFriends ? friends.data.filter((f) => ringFriends.has(f.id)) : null);

  // 招待リンクのシートは、友達の人数で中身が替わっても木の同じ位置に置く。
  // 0人で開いたまま友達が1人になったとき（LINE から戻って取り直したときなど）に、付け直して2本目を作らないように（T-65「4.」）
  return (
    <TabScreen title="みんな">
      {/* 届いている誘い・決めること・次の予定は一番上（docs/specs/T-99-home-todo.md）。自分あてのものなので、
          グループの絞り込みの外に置き、友達が0人のとき（最後の友達を解除したあとも、誘いと予定は残る）も出す */}
      <HomeTodo />
      {friends.data?.length === 0 ? (
        // 友達が0人：主のボタン「友達にリンクを送る（LINEなど）」と、その下の文字のリンク「ここどう？とリンクで誘う」だけを出す
        // （顔の列・募るボタン・ここ暇の一覧は出さない。docs/specs/T-93-first-step.md 決めたこと6・#348 R2）
        <EmptyState
          title="まずは1人だけ、暇を共有してみよう"
          description="まだ誰もいません。よく遊ぶ友達にリンクを送っておくと、暇が重なった時だけ静かにわかります。"
          action={
            <div className="flex flex-col items-center gap-1">
              <Button variant="primary" onClick={() => setInviting(true)}>
                友達にリンクを送る（LINEなど）
              </Button>
              <Link to="/invites/new?link=1" className="flex min-h-11 items-center text-s text-link underline">
                ここどう？とリンクで誘う
              </Link>
            </div>
          }
        />
      ) : (
        <EveryoneContent
          date={date}
          friends={friends}
          everyone={everyone}
          onInvite={() => setInviting(true)}
          ring={{ id: ringId, rings: rings.data?.items ?? [], faces, gone }}
        />
      )}
      {inviting && <InviteLinkSheet onClose={() => setInviting(false)} />}
    </TabScreen>
  );
}

/** 友達が1人以上（または人数が分かる前・読めないとき）の「みんな」の中身 */
function EveryoneContent({
  date,
  friends,
  everyone,
  onInvite,
  ring,
}: {
  date: string;
  friends: UseQueryResult<Friend[]>;
  everyone: UseQueryResult<FriendAvailability[], unknown>;
  onInvite: () => void;
  /** グループの絞り込み（T-68「4.」）。faces は顔の列に出す友達（グループの人を読むまでは null） */
  ring: { id: string | null; rings: Ring[]; faces: Friend[] | null | undefined; gone: boolean };
}) {
  return (
    <>
      {/* グループのチップは見出しのすぐ下（docs/specs/T-68-ring-group.md「4.」。届いていることの行があるときは、その下） */}
      {ring.rings.length > 0 && <RingFilter rings={ring.rings} ringId={ring.id} />}
      <FreeNowCard />
      {ring.faces && ring.faces.length > 0 && <WhoToInvite friends={ring.faces} />}
      {friends.isError && <LoadError text="友達を読み込めませんでした" retry={() => void friends.refetch()} />}
      <GatherOrInvite friends={friends.data} failed={friends.isError} onInvite={onInvite} ringId={ring.id} />
      {everyone.isPending && <Loading variant="chips" />}
      {everyone.isError && !isRateLimited(everyone.error) && !ring.gone && <LoadError retry={() => void everyone.refetch()} />}
      {/* 回数の上限（429。T-14）：前に読めた内容があれば出したまま。なければ静かに待ってもらう（取り直さない） */}
      {everyone.isError && isRateLimited(everyone.error) && !everyone.data && (
        <LoadError text="少し時間をおいて、もう一度開いてください" />
      )}
      {/* 友達はいるが、見えているここ暇がない：上の顔の列と募るボタンで誘える（T-34）。
          顔の列が出ていない（友達の一覧を読み込み中・読めない）ときは、顔を指す説明を出さない */}
      {everyone.data?.length === 0 && (
        <EmptyState
          title={ring.id ? "このグループの友達のここ暇はまだありません" : "まだ友達のここ暇はありません"}
          description={ring.faces && ring.faces.length > 0 ? "ここ暇がなくても、上の顔から「ここどう？」と誘えます" : undefined}
        />
      )}
      {everyone.data && everyone.data.length > 0 && (
        <section aria-label="みんなのここ暇" className="kh-fade flex flex-col gap-4">
          {groupByDate(everyone.data).map(([day, items]) => (
            <section key={day} className="flex flex-col">
              {/* 日付の帯は上に貼り付き、次の日の帯が来たら押し上げられる（docs/specs/T-56-motion.md「M-17」。重なりはシート・下のタブより下）。
                  スマホでは貼り付いたヘッダー（52px）の下に貼り付く（docs/specs/T-66-invites-and-form.md「9.」） */}
              <h2 className="sticky top-[52px] z-[1] -mx-4 bg-head px-4 py-1 font-bold tabular-nums lg:top-0 lg:mx-0 lg:rounded-m lg:px-3">
                <DayLabel day={day} today={date} />
              </h2>
              <ul className="flex flex-col">
                {items.map((item) => (
                  <li key={`${item.friend.id}|${item.startsAt}`} className="flex gap-2 border-b border-line py-3 last:border-b-0">
                    <Avatar name={item.friend.displayName} src={item.friend.avatarUrl} />
                    <div className="flex min-w-0 flex-1 flex-col items-start gap-1">
                      <span className="flex items-center gap-2">
                        <Link to={`/friends/${item.friend.id}`} className="inline-flex min-h-11 min-w-11 items-center font-bold text-ink no-underline">
                          {displayNameOf(item.friend.displayName)}
                        </Link>
                        <NowMark slot={item} />
                      </span>
                      <AvailabilityChip text={formatSlot(item)} overlaps={item.overlapsMine} lampKey={`${item.friend.id}|${item.startsAt}|${item.endsAt}`} />
                      <InviteFromSlot item={item} />
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </section>
      )}
      <FriendWishes />
    </>
  );
}
