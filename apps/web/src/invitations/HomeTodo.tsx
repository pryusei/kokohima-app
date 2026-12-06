import type { Broadcast, DirectInvite, Meetup } from "@kokohima/shared";
import { useQuery } from "@tanstack/react-query";
import { honorificOf } from "../account/me";
import { formatDate, formatTime, localDateOf, relativeDay } from "../availability/format";
import { today } from "../availability/queries";
import { Link } from "../ui/Link";
import { formatRange } from "./format";
import { broadcastsQuery, invitesQuery, meetupsQuery } from "./queries";
import { hasResponders, isAwaitingReply, isCountered } from "./todo";

// 「みんな」の一番上に、返事や決めることを待っているものと次の予定を出す（docs/specs/T-99-home-todo.md）。
// あるときだけ、1種類につき1行。読み込み中・読めないときは何も出さない（場所を取らない）

type Row = { key: string; to: string; title: string; detail?: string; action: boolean };

/** 「明日 19:00〜 あおいさん・ばんりさん」。3人目からは「ほか〇人」 */
function meetupDetail(m: Meetup, day: string) {
  const date = localDateOf(m.startsAt);
  const names = m.participants.slice(0, 2).map(honorificOf).join("・");
  const more = m.participants.length > 2 ? ` ほか${m.participants.length - 2}人` : "";
  return `${relativeDay(date, day) ?? formatDate(date)} ${formatTime(m.startsAt)}〜 ${names}${more}`;
}

// 一覧から要るものだけを選ぶ（描くたびに作り直さないよう外に置く）
const selectWaiting = (p: { items: DirectInvite[] }) => p.items.filter(isAwaitingReply);
const selectCountered = (p: { items: DirectInvite[] }) => p.items.filter(isCountered);
const selectResponded = (p: { items: Broadcast[] }) => p.items.filter(hasResponders);
// 一覧は「これからの成立した予定」を開始の早い順に返す（T-04）。最初の1件が次の予定
const selectNext = (p: { items: Meetup[] }) => p.items.find((m) => m.status === "confirmed") ?? null;

export function HomeTodo() {
  const received = useQuery({ ...invitesQuery("received"), select: selectWaiting });
  const sent = useQuery({ ...invitesQuery("sent"), select: selectCountered });
  const own = useQuery({ ...broadcastsQuery("sent"), select: selectResponded });
  const meetups = useQuery({ ...meetupsQuery(), select: selectNext });

  const rows: Row[] = [];
  const waiting = received.data ?? [];
  const [firstWaiting] = waiting;
  if (firstWaiting) {
    rows.push(
      waiting.length === 1
        ? {
            key: "received",
            to: `/invites/${firstWaiting.id}`,
            title: `${honorificOf(firstWaiting.counterpart)}から誘いが届いています`,
            detail: formatRange(firstWaiting),
            action: true,
          }
        : { key: "received", to: "/invites?tab=received", title: `誘いが${waiting.length}件届いています`, action: true },
    );
  }
  const countered = sent.data ?? [];
  const [firstCountered] = countered;
  if (firstCountered) {
    rows.push(
      countered.length === 1
        ? {
            key: "sent",
            to: `/invites/${firstCountered.id}`,
            title: `${honorificOf(firstCountered.counterpart)}から別の時間が届いています`,
            detail: firstCountered.counterProposal ? formatRange(firstCountered.counterProposal) : undefined,
            action: true,
          }
        : { key: "sent", to: "/invites?tab=sent", title: `別の時間が${countered.length}件届いています`, action: true },
    );
  }
  const responded = own.data ?? [];
  const [firstResponded] = responded;
  if (firstResponded) {
    rows.push(
      responded.length === 1
        ? {
            key: "broadcasts",
            to: `/broadcasts/${firstResponded.id}`,
            title: `募集に${firstResponded.responseCount ?? 0}人が応じています`,
            detail: formatRange(firstResponded),
            action: true,
          }
        : { key: "broadcasts", to: "/invites?tab=broadcasts", title: `募集${responded.length}件に応じた人がいます`, action: true },
    );
  }
  const next = meetups.data;
  if (next) rows.push({ key: "meetup", to: `/meetups/${next.id}`, title: "次の予定", detail: meetupDetail(next, today()), action: false });

  if (rows.length === 0) return null;
  return (
    <ul aria-label="届いていること" className="kh-fade flex flex-col rounded-l bg-surface px-4 shadow-card">
      {rows.map((r) => (
        <li key={r.key} className="border-b border-line last:border-b-0">
          <Link to={r.to} className="flex min-h-11 items-center gap-3 py-3 text-ink no-underline">
            {/* 返事や決めることを待っているものに灯りの点（数は出さない）。次の予定は点なし */}
            <span aria-hidden="true" className={`size-2 shrink-0 rounded-full ${r.action ? "bg-lamp" : "bg-transparent"}`} />
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="font-bold">{r.title}</span>
              {r.detail && <span className="text-s text-ink-muted tabular-nums">{r.detail}</span>}
            </span>
            <span aria-hidden="true" className="text-ink-muted">
              ›
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
