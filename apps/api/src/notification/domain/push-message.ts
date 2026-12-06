import { notificationPathOf } from "@kokohima/shared";
import { localDay } from "./day";
import type { NotificationKind } from "./kinds";

// プッシュの本文（docs/specs/T-35-notification-visibility.md「プッシュの本文」）
// hidden（初期値）：種類だけ。detailed：相手の名前と開始の日時も。どちらでも、ひとこと・エリア・リンクは入れない。
// 断り・見送り・取り消し・抜けた（SILENT_KINDS）と新端末のログイン（メールだけ）はプッシュにしないので、文を持たない

export type LockScreen = "hidden" | "detailed";

/** 相手。表示名がなければ「名前未設定の友達」、退会した人は「退会したユーザー」（さんを付けない。T-16） */
export type PushActor = { displayName: string | null; withdrawn: boolean };

export type PushSource = {
  kind: NotificationKind;
  count: number | null;
  /** detailed のときだけ渡す。読めなければ null */
  actor: PushActor | null;
  /** detailed のときだけ渡す。誘い・募集・予定の開始（Unixミリ秒）。なければ null */
  startsAt: number | null;
  /** 送る時刻（Unixミリ秒）。会う前日・当日の知らせ（T-110）の「今日」「明日」を決める。ないときは日付で出す */
  now?: number;
};

const honorific = (a: PushActor) => (a.withdrawn ? "退会したユーザー" : `${a.displayName ?? "名前未設定の友達"}さん`);

/** 種類だけの文（hidden）と、名前つきの文（detailed）。名前つきの文がない種類は named を持たない */
const TEXT: Partial<Record<NotificationKind, { plain: string; named?: (name: string) => string }>> = {
  invite_received: { plain: "誘いが届きました", named: (n) => `${n}から誘いが届きました` },
  invite_countered: { plain: "別の時間の提案があります", named: (n) => `${n}から別の時間の提案があります` },
  broadcast_received: { plain: "募集が届きました", named: (n) => `${n}が募集しています` },
  broadcast_decided: { plain: "募集が決まりました！", named: (n) => `${n}の募集が決まりました！` },
  meetup_confirmed: { plain: "予定が決まりました！", named: (n) => `${n}と予定が決まりました！` },
  // 会う前日・当日の知らせ（T-110）。日時があるときは reminderBody の1行にする
  meetup_reminder: { plain: "予定が近づいています", named: (n) => `${n}との予定が近づいています` },
  friend_added: { plain: "友達が増えました", named: (n) => `${n}と友達になりました` },
  calendar_reauth: { plain: "カレンダーの連携が切れました" },
};

/** 開始の日時（例：「11月28日(金) 19:00〜」）。利用者のタイムゾーンで */
export function formatStart(startsAt: number, timezone: string): string {
  const parts = new Intl.DateTimeFormat("ja-JP", {
    timeZone: timezone,
    month: "numeric",
    day: "numeric",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(startsAt));
  const get = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value ?? "";
  return `${get("month")}月${get("day")}日(${get("weekday")}) ${get("hour")}:${get("minute")}〜`;
}

/** 日付（YYYY-MM-DD）の次の日 */
function nextDay(day: string): string {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y ?? 0, (m ?? 1) - 1, (d ?? 1) + 1)).toISOString().slice(0, 10);
}

/**
 * 会う前日・当日の知らせの開始（T-110）。送る日から見て今日・明日なら「今日 19:00〜」「明日 19:00〜」、
 * それ以外（遅れて届いた・タイムゾーンが違う）は「10月11日(日) 19:00〜」。利用者のタイムゾーンで
 */
export function reminderStart(startsAt: number, now: number, timezone: string): string {
  const day = localDay(startsAt, timezone);
  const today = localDay(now, timezone);
  const word = day === today ? "今日" : day === nextDay(today) ? "明日" : null;
  if (!word) return formatStart(startsAt, timezone);
  const time = new Intl.DateTimeFormat("ja-JP", { timeZone: timezone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(
    new Date(startsAt),
  );
  return `${word} ${time}〜`;
}

/** 会う前日・当日の知らせの1行（detailed で開始が読めたとき）。「明日 19:00〜 〇〇さんと予定があります」。相手が2人以上なら名前を出さない */
function reminderBody(source: PushSource & { startsAt: number }, timezone: string): string {
  const when = source.now === undefined ? formatStart(source.startsAt, timezone) : reminderStart(source.startsAt, source.now, timezone);
  return `${when} ${source.actor ? `${honorific(source.actor)}と` : ""}予定があります`;
}

/** ロック画面に出す本文。プッシュにしない種類は null */
export function pushBodyFor(source: PushSource, mode: LockScreen, timezone: string): string | null {
  if (source.kind === "availability_cancelled") {
    return `カレンダーの予定と重なったここ暇を${source.count ?? 1}件取り消しました`;
  }
  if (source.kind === "meetup_reminder" && mode === "detailed" && source.startsAt !== null) {
    return reminderBody({ ...source, startsAt: source.startsAt }, timezone);
  }
  const text = TEXT[source.kind];
  if (!text) return null;
  if (mode === "hidden") return text.plain;
  const head = text.named && source.actor ? text.named(honorific(source.actor)) : text.plain;
  return source.startsAt === null ? head : `${head}\n${formatStart(source.startsAt, timezone)}`;
}

/** 本文に日時を出す種類と、読む対象（T-35）。counter は「この時間なら」の代わりの時間 */
export const SLOT_OF: Partial<Record<NotificationKind, "direct_invite" | "counter" | "broadcast" | "meetup">> = {
  invite_received: "direct_invite",
  invite_countered: "counter",
  broadcast_received: "broadcast",
  broadcast_decided: "broadcast",
  meetup_confirmed: "meetup",
  meetup_reminder: "meetup",
};

/**
 * Service Worker に渡す中身（暗号化して送る）。v は形の版、id は同じお知らせの再送を1つにまとめる tag に使う。
 * path は押したときに開く画面（お知らせ一覧の行と同じ行き先。対象の ID だけを含む。docs/specs/T-104-push-open-target.md「1.」）
 */
export const pushPayloadOf = (n: { id: string; kind: NotificationKind; subjectId: string | null }, body: string) =>
  JSON.stringify({ v: 1, id: n.id, body, path: notificationPathOf(n) });
