import {
  BROADCAST_MAX_RECIPIENTS,
  BROADCAST_MIN_RECIPIENTS,
  broadcastSchema,
  DEFAULT_PRESETS,
  isValidInviteRange,
  type Broadcast,
  type ExpiresIn,
  type Friend,
  type PresetName,
  type Presets,
  type Wish,
} from "@kokohima/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { ApiError, apiSend, isIdempotencyConflict } from "../api/client";
import { signatureOf, useIdempotencyKey } from "../api/idempotency";
import { keys } from "../api/keys";
import { formatTime, localDateOf, PRESET_NAMES, rowLabel } from "../availability/format";
import { presetsQuery, today } from "../availability/queries";
import { SheetScreen, useSheetLeaving } from "../ui/BottomSheet";
import { SubmitButton, useSubmitState } from "../ui/SubmitButton";
import { LoadError, Loading, Note } from "../ui/feedback";
import { Chip, inputClass, labelClass, textareaShortClass } from "../ui/form";
import { EXPIRES, rangeOf, sendErrorText } from "../invitations/form";
import { DatePicker, initialPresetRange } from "../invitations/formParts";
import { isPresetSelected, nextQuarter } from "../invitations/format";
import { broadcastQuery } from "../invitations/queries";
import { swapSheet, useLocation } from "../router";
import { everyFriendQuery } from "../account/friends";
import { displayNameOf, meQuery } from "../account/me";
import { wishQuery } from "../wish/queries";

// 募集の作成（docs/specs/T-05-broadcast.md「画面」、キャンバス「11 募集の作成」）。後ろに「みんな」を出したシートで開く。「もう一度募集する」は ?from=<募集のID> で開く

const MINUTE_MS = 60 * 1000;

type Initial = {
  recipientIds: string[];
  date: string;
  start: string;
  end: string;
  area: string;
  message: string;
  url: string;
};

/**
 * 初期値。宛先は全員（100人まで）か、再募集なら元の宛先のうち今も友達の人。時間は過ぎていれば空。
 * 自分の行きたい（?wish）なら、ひとこと・エリア・リンクを入れる（docs/specs/T-22-wishlist.md。友達の行きたいは入れない）
 */
function initialOf(friends: Friend[], from: Broadcast | null, wish: Wish | null, now: number, presets: Presets | null): Initial {
  const friendIds = friends.map((f) => f.id);
  const recipientIds = from
    ? (from.recipients ?? []).map((r) => r.id).filter((id) => friendIds.includes(id))
    : friendIds.slice(0, BROADCAST_MAX_RECIPIENTS);
  const start = from ? Date.parse(from.startsAt) : nextQuarter(now + 60 * MINUTE_MS);
  const end = from ? Date.parse(from.endsAt) : start + 2 * 60 * MINUTE_MS;
  const past = start <= now;
  // 再募集でなければ、次の時間帯プリセット（docs/specs/T-66-invites-and-form.md「6.」）。読めなければ今の初めの値
  const preset = !from && presets ? initialPresetRange(presets, localDateOf(now), now) : null;
  if (preset) return { recipientIds, ...preset, area: wish?.area ?? "", message: wish?.message ?? "", url: wish?.url ?? "" };
  return {
    recipientIds,
    date: past ? "" : localDateOf(start),
    start: past ? "" : formatTime(start),
    end: past ? "" : formatTime(end),
    area: from?.area ?? wish?.area ?? "",
    message: from?.message ?? wish?.message ?? "",
    url: from?.url ?? wish?.url ?? "",
  };
}

function createErrorText(error: unknown) {
  if (isIdempotencyConflict(error)) return "送信できませんでした。もう一度お試しください";
  if (error instanceof ApiError && error.status === 409) return "送れませんでした。もう一度お試しください";
  if (error instanceof ApiError && error.status === 404) return "送れない友達が含まれていました。宛先を選び直してください";
  return sendErrorText(error);
}

function BroadcastForm({ friends, initial }: { friends: Friend[]; initial: Initial }) {
  const queryClient = useQueryClient();
  const sheetLeaving = useSheetLeaving();
  const [recipientIds, setRecipientIds] = useState(initial.recipientIds);
  const [date, setDate] = useState(initial.date);
  const [start, setStart] = useState(initial.start);
  const [end, setEnd] = useState(initial.end);
  const [area, setArea] = useState(initial.area);
  const [message, setMessage] = useState(initial.message);
  const [url, setUrl] = useState(initial.url);
  const [expiresIn, setExpiresIn] = useState<ExpiresIn>("until_start");
  const presets = useQuery(presetsQuery());
  const range = date && start && end ? rangeOf(date, start, end) : null;
  const validRange =
    range !== null &&
    !Number.isNaN(range.startsAt) &&
    isValidInviteRange(new Date(range.startsAt).toISOString(), new Date(range.endsAt).toISOString());
  const enoughRecipients =
    recipientIds.length >= BROADCAST_MIN_RECIPIENTS && recipientIds.length <= BROADCAST_MAX_RECIPIENTS;

  const idempotency = useIdempotencyKey();
  const send = useMutation({
    mutationFn: () => {
      const body = {
        recipientIds,
        startsAt: new Date(range?.startsAt ?? 0).toISOString(),
        endsAt: new Date(range?.endsAt ?? 0).toISOString(),
        area: area.trim() === "" ? null : area,
        message: message.trim() === "" ? null : message,
        url: url.trim() === "" ? null : url.trim(),
        expiresIn,
      };
      const path = "/api/v1/broadcasts";
      return apiSend("POST", path, body, broadcastSchema, { idempotencyKey: idempotency.keyFor(signatureOf(path, body)) });
    },
    onSettled: (_data, error) => idempotency.settle(error),
    onSuccess: async (created) => {
      await queryClient.invalidateQueries({ queryKey: keys.broadcasts.all() });
      // 「✓ 募りました」を短く見せてから詳細へ置き換える（docs/specs/T-56-motion.md「M-03」）。
      // 送信中か「✓ 募りました」のあいだにシートを閉じていたら（Esc など。閉じる出る動きの途中を含む）、戻った先の画面を詳細で置き換えない
      if (created) {
        submit.succeed(() => {
          if (!sheetLeaving() && window.location.pathname === "/broadcasts/new") swapSheet(`/broadcasts/${created.id}`);
        });
      }
    },
  });
  const submit = useSubmitState(send.isPending);

  const toggle = (id: string, checked: boolean) =>
    setRecipientIds((ids) => (checked ? [...ids, id] : ids.filter((x) => x !== id)));
  const applyPreset = (name: PresetName) => {
    const p = presets.data?.[name];
    if (!p) return;
    setStart(p.start);
    setEnd(p.end === "24:00" ? "00:00" : p.end);
  };

  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (submit.state === "ready") send.mutate();
      }}
    >
      <fieldset className="flex flex-col gap-1">
        <legend className="text-xs font-bold text-ink-muted">宛先（{recipientIds.length}人）</legend>
        {friends.length > BROADCAST_MAX_RECIPIENTS && (
          <p className="text-s text-ink-muted">一度に送れるのは100人までです</p>
        )}
        <ul aria-label="宛先" className="flex max-h-56 flex-col overflow-y-auto rounded-l border border-line px-3">
          {friends.map((f) => (
            <li key={f.id}>
              <label className="flex min-h-11 items-center gap-2 border-b border-line last:border-b-0">
                <input
                  className="size-5 accent-action"
                  type="checkbox"
                  checked={recipientIds.includes(f.id)}
                  onChange={(e) => toggle(f.id, e.target.checked)}
                />
                {displayNameOf(f.displayName)}
              </label>
            </li>
          ))}
        </ul>
        {!enoughRecipients && <p className="text-s text-ink-muted">2人以上を選んでください（1人なら個別に誘えます）</p>}
      </fieldset>
      <DatePicker today={today()} value={date} onChange={setDate} />
      <div className="flex flex-wrap gap-2">
        {/* 今の時刻がプリセットと同じなら、そのチップを選ばれた見た目にする（docs/specs/T-65-review-small-fixes.md「5.」） */}
        {PRESET_NAMES.map((name) => (
          <Chip key={name} selected={isPresetSelected(presets.data?.[name], start, end)} onClick={() => applyPreset(name)}>
            {rowLabel(presets.data ?? DEFAULT_PRESETS, name)}
          </Chip>
        ))}
      </div>
      <div className="flex gap-2">
        <label className={labelClass}>
          開始
          <input className={inputClass} type="time" step={900} value={start} onChange={(e) => setStart(e.target.value)} />
        </label>
        <label className={labelClass}>
          終了
          <input className={inputClass} type="time" step={900} value={end} onChange={(e) => setEnd(e.target.value)} />
        </label>
      </div>
      <label className={labelClass}>
        エリア（任意）
        <input className={inputClass} value={area} onChange={(e) => setArea(e.target.value)} />
      </label>
      <label className={labelClass}>
        ひとこと（任意）
        <textarea className={textareaShortClass} value={message} onChange={(e) => setMessage(e.target.value)} />
      </label>
      <label className={labelClass}>
        リンク（任意）
        <input type="url" className={inputClass} value={url} onChange={(e) => setUrl(e.target.value)} />
      </label>
      <label className={labelClass}>
        返事の期限
        <select className={inputClass} value={expiresIn} onChange={(e) => setExpiresIn(e.target.value as ExpiresIn)}>
          {EXPIRES.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      </label>
      <Note>応じた人は、あなたにも人数だけが表示されます。「決める」と、参加する人どうしに名前が開示されます。</Note>
      <SubmitButton state={submit.state} variant="lamp" sending="募っています…" done="募りました" disabled={!enoughRecipients || !validRange}>
        募集する
      </SubmitButton>
      {send.isError && (
        <p role="status" className="text-s text-ink-muted">
          {createErrorText(send.error)}
        </p>
      )}
    </form>
  );
}

export function BroadcastNewPage() {
  const { search } = useLocation();
  const params = new URLSearchParams(search);
  const fromId = params.get("from");
  // 再募集（?from）があれば ?wish は使わない
  const wishId = fromId === null ? params.get("wish") : null;
  const friends = useQuery(everyFriendQuery());
  const from = useQuery({ ...broadcastQuery(fromId ?? ""), enabled: fromId !== null });
  // 行きたいは読めなかったら空で開き、エラーは出さない。自分のものかは応答の owner.id で決める
  const wish = useQuery({ ...wishQuery(wishId ?? ""), enabled: wishId !== null });
  const me = useQuery({ ...meQuery(), enabled: wish.isSuccess });
  // 時刻は開いたときに1回だけ読む（描画のたびに時計を読まない）
  const [openedAt] = useState(() => Date.now());
  const wishReady = wishId === null || wish.isError || (wish.isSuccess && !me.isPending);
  const ownWish = wish.data && me.data && wish.data.owner.id === me.data.id ? wish.data : null;
  // 開始の初めの値に使う（読めなければ今の初めの値。docs/specs/T-66-invites-and-form.md「6.」）
  const presets = useQuery(presetsQuery());
  const ready = friends.data && (fromId === null || from.data || from.isError) && wishReady && !presets.isPending;

  return (
    <SheetScreen docTitle="暇な人いる？と募る" title="暇な人いる？と募る" label="暇な人いる？と募る" parent="/">
      {friends.isPending && <Loading />}
      {friends.isError && <LoadError retry={() => void friends.refetch()} />}
      {ready && friends.data && (
        <BroadcastForm friends={friends.data} initial={initialOf(friends.data, from.data ?? null, ownWish, openedAt, presets.data ?? null)} />
      )}
    </SheetScreen>
  );
}
