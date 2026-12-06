import {
  createdLinkInviteSchema,
  DEFAULT_PRESETS,
  directInviteSchema,
  isValidInviteRange,
  type CreatedLinkInvite,
  type ExpiresIn,
  type Friend,
  type PresetName,
  type Presets,
  type Wish,
} from "@kokohima/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useId, useRef, useState } from "react";
import { apiSend } from "../api/client";
import { signatureOf, useIdempotencyKey } from "../api/idempotency";
import { keys } from "../api/keys";
import { formatDate, formatSlot, formatTime, localDateOf, PRESET_NAMES, relativeDay, rowLabel } from "../availability/format";
import { friendSlotsQuery, presetsQuery, today } from "../availability/queries";
import { useNow } from "../availability/useNow";
import { EXPIRES, linkInviteErrorText, rangeOf, sendErrorText } from "../invitations/form";
import { DatePicker, FriendPicker, initialPresetRange } from "../invitations/formParts";
import { formatRange, initialRange, isPresetSelected, KIND_LABELS, nextQuarter } from "../invitations/format";
import { ShareLinkActions } from "../line/ShareLinkActions";
import { swapSheet, useLocation } from "../router";
import { SheetScreen, useSheetLeaving } from "../ui/BottomSheet";
import { Badge } from "../ui/Badge";
import { SubmitButton, useSubmitState } from "../ui/SubmitButton";
import { Chip, inputClass, labelClass, textareaShortClass } from "../ui/form";
import { everyFriendQuery } from "../account/friends";
import { displayNameOf, meQuery } from "../account/me";
import { Loading, Note } from "../ui/feedback";
import { useFocusAfterAction } from "../ui/focus";
import { wishQuery } from "../wish/queries";

// 誘いの作成（docs/specs/T-04-direct-invite.md「画面」、キャンバス「10 誘いの作成」）。送る前のリンクのプレビューは出さない（T-08 決定事項1）
// 後ろに「みんな」を出したシートで開く（docs/specs/T-11-design.md「画面のつながり」）

const MINUTE_MS = 60 * 1000;
/** 「相手」の「まだ使っていない人（リンクで送る）」の値（docs/specs/T-37-invite-from-invitation.md「5.」）。友達の ID（UUID）とは重ならない */
const LINK_RECIPIENT = "link";
/**
 * 誘いのリンクの「共有する」「LINEで送る」の本文の文（名前・日時・ひとことは入れない。docs/specs/T-37-invite-from-invitation.md 決めたこと13）。
 * 招待リンクの文（T-94）にはそろえない（日時を決めた1回の誘いなので。docs/specs/T-94-invite-share-preview.md 決めたこと6）
 */
const LINK_INVITE_SHARE_LEAD = "ここどう？";
/** 共有のボタンの下の1行（docs/specs/T-94-invite-share-preview.md 決めたこと8） */
const LINK_INVITE_SHARE_NOTE = "返事の期限まで、最初に返事した1人が使えます。";

type Initial = { friendId: string; date: string; start: string; end: string; area: string; message: string; url: string };

/**
 * 初期値。?wish=<id> の行きたいが読めたら、ひとこと・エリア・リンクを入れる（docs/specs/T-22-wishlist.md「誘い・募集の作成画面に入れる」）。
 * 友達の行きたいなら宛先は持ち主（?friend より優先）、自分の行きたいなら ?friend のまま。
 * 時刻が URL から来ていないときは、次の時間帯プリセット（docs/specs/T-66-invites-and-form.md「6.」）。プリセットを読めなければ今の初めの値
 */
export function initialFields(search: string, wish: Wish | null, myId: string | null, presets: Presets | null, now = Date.now()): Initial {
  const params = new URLSearchParams(search);
  const startsAt = Date.parse(params.get("startsAt") ?? "");
  const endsAt = Date.parse(params.get("endsAt") ?? "");
  const friendsWish = wish !== null && myId !== null && wish.owner.id !== myId;
  const fromUrl = !Number.isNaN(startsAt);
  const start = fromUrl ? startsAt : nextQuarter(now + 60 * MINUTE_MS);
  const end = !Number.isNaN(endsAt) ? endsAt : start + 2 * 60 * MINUTE_MS;
  const preset = !fromUrl && presets ? initialPresetRange(presets, localDateOf(now), now) : null;
  return {
    // ?link=1 は「まだ使っていない人（リンクで送る）」を選んだ状態で開く（友達が0人の「みんな」から。T-37）
    friendId: friendsWish ? wish.owner.id : params.get("link") === "1" ? LINK_RECIPIENT : (params.get("friend") ?? ""),
    date: preset ? preset.date : localDateOf(start),
    start: preset ? preset.start : formatTime(start),
    end: preset ? preset.end : formatTime(end),
    area: wish?.area ?? "",
    message: wish?.message ?? "",
    url: wish?.url ?? "",
  };
}

function KindPreview({ friendId, date, startsAt, endsAt }: { friendId: string; date: string; startsAt: number; endsAt: number }) {
  // 画面の表示は見えている枠から。送った結果はサーバーの kind を正とする
  const slots = useQuery({ ...friendSlotsQuery(friendId, date), enabled: friendId !== "" });
  if (!slots.data) return null;
  const overlaps = slots.data.items.some(
    (s) => Math.min(Date.parse(s.endsAt), endsAt) - Math.max(Date.parse(s.startsAt), startsAt) >= MINUTE_MS,
  );
  return (
    <p className="flex items-center gap-2">
      <Badge tone={overlaps ? "lamp" : "pending"}>{KIND_LABELS[overlaps ? "asobo" : "kokodou"]}</Badge>
      <span className="text-s text-ink-muted">
        {overlaps ? "相手のここ暇と重なっています" : "相手のここ暇とは重なっていません"}
      </span>
    </p>
  );
}

type Fill = { date: string; start: string; end: string };

/**
 * 「{名前}のここ暇」：相手の見えている枠（今日から14日）をチップで並べ、押すとその日付と時間を入れる
 * （docs/specs/T-107-invite-partner-slots.md「1.」）。時間は「この時間に誘う」と同じに丸め（initialRange）、終わりかけの枠は出さない。
 * 枠がない・読み込み中・読めないときは何も出さない（見せない相手と暇がない相手を区別させない）
 */
function PartnerSlots({ friend, value, onPick }: { friend: Friend; value: Fill; onPick: (fill: Fill) => void }) {
  const labelId = useId();
  const hintId = useId();
  const todayDate = today();
  const slots = useQuery(friendSlotsQuery(friend.id, todayDate));
  const now = useNow();
  const chips = (slots.data?.items ?? []).flatMap((slot) => {
    const range = initialRange(slot, now);
    if (!range) return [];
    const date = localDateOf(slot.startsAt);
    const fill = { date: localDateOf(range.startsAt), start: formatTime(range.startsAt), end: formatTime(range.endsAt) };
    return [{ key: slot.startsAt, text: `${relativeDay(date, todayDate) ?? formatDate(date)} ${formatSlot(slot)}`, fill }];
  });
  if (chips.length === 0) return null;
  return (
    <div className="flex flex-col gap-1">
      <span className="text-xs text-ink-muted">
        <span id={labelId} className="font-bold">
          {displayNameOf(friend.displayName)}のここ暇
        </span>
        <span id={hintId}>（押すとその時間が入ります）</span>
      </span>
      <div role="group" aria-labelledby={labelId} aria-describedby={hintId} className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1">
        {chips.map((c) => (
          <Chip
            key={c.key}
            selected={c.fill.date === value.date && c.fill.start === value.start && c.fill.end === value.end}
            onClick={() => onPick(c.fill)}
          >
            {c.text}
          </Chip>
        ))}
      </div>
    </div>
  );
}

function InviteForm({ initial }: { initial: Initial }) {
  const queryClient = useQueryClient();
  const sheetLeaving = useSheetLeaving();
  const [friendId, setFriendId] = useState(initial.friendId);
  const [date, setDate] = useState(initial.date);
  const [start, setStart] = useState(initial.start);
  const [end, setEnd] = useState(initial.end);
  const [area, setArea] = useState(initial.area);
  const [message, setMessage] = useState(initial.message);
  const [url, setUrl] = useState(initial.url);
  const [expiresIn, setExpiresIn] = useState<ExpiresIn>("until_start");
  // エリア・ひとこと・リンクは畳む。値が入って開いたときは開いた状態で始め、開いたあとは閉じない
  const [extrasOpen, setExtrasOpen] = useState(initial.area !== "" || initial.message !== "" || initial.url !== "");
  // 友達全員を読む（行きたいの持ち主や ?friend の相手が1ページ目にいなくても、「相手」に名前が出るように）
  const friends = useQuery(everyFriendQuery());
  const presets = useQuery(presetsQuery());
  const range = rangeOf(date, start, end);
  const validRange =
    !Number.isNaN(range.startsAt) &&
    isValidInviteRange(new Date(range.startsAt).toISOString(), new Date(range.endsAt).toISOString());

  const isLink = friendId === LINK_RECIPIENT;
  // 「{名前}のここ暇」を出す相手（友達の一覧にいる人だけ。リンクで送るときは出さない）
  const partner = isLink ? undefined : friends.data?.find((f) => f.id === friendId);
  // 作った誘いのリンク（shareUrl はこの画面のメモリにだけ持つ。作ったときの応答でだけ返る）
  const [createdLink, setCreatedLink] = useState<CreatedLinkInvite | null>(null);
  // リンクを作ると「誘う」のフォームが消えるので、フォーカスを「共有する」へ移す（docs/specs/T-47-a11y.md「5.」の表）
  const shareButton = useRef<HTMLButtonElement>(null);
  const focusAfter = useFocusAfterAction(() => shareButton.current);
  const createLink = useMutation({
    mutationFn: () =>
      apiSend(
        "POST",
        "/api/v1/link-invites",
        {
          startsAt: new Date(range.startsAt).toISOString(),
          endsAt: new Date(range.endsAt).toISOString(),
          area: area.trim() === "" ? null : area,
          message: message.trim() === "" ? null : message,
          url: url.trim() === "" ? null : url.trim(),
          expiresIn,
        },
        createdLinkInviteSchema,
      ),
    onSuccess: (link) => {
      void queryClient.invalidateQueries({ queryKey: keys.linkInvites.list() });
      if (link) setCreatedLink(link);
    },
  });

  const idempotency = useIdempotencyKey();
  const send = useMutation({
    mutationFn: () => {
      const body = {
        recipientId: friendId,
        startsAt: new Date(range.startsAt).toISOString(),
        endsAt: new Date(range.endsAt).toISOString(),
        area: area.trim() === "" ? null : area,
        message: message.trim() === "" ? null : message,
        url: url.trim() === "" ? null : url.trim(),
        expiresIn,
      };
      const path = "/api/v1/direct-invites";
      return apiSend("POST", path, body, directInviteSchema, { idempotencyKey: idempotency.keyFor(signatureOf(path, body)) });
    },
    onSettled: (_data, error) => idempotency.settle(error),
    onSuccess: async (invite) => {
      await queryClient.invalidateQueries({ queryKey: keys.invites.all() });
      // 「✓ 送りました」を短く見せてから詳細へ置き換える（docs/specs/T-56-motion.md「M-03」）。
      // 送信中か「✓ 送りました」のあいだにシートを閉じていたら（Esc など。閉じる出る動きの途中を含む）、戻った先の画面を詳細で置き換えない
      if (invite) {
        submit.succeed(() => {
          if (!sheetLeaving() && window.location.pathname === "/invites/new") swapSheet(`/invites/${invite.id}`);
        });
      }
    },
  });
  const submit = useSubmitState(send.isPending || createLink.isPending);

  const applyPreset = (name: PresetName) => {
    const p = presets.data?.[name];
    if (!p) return;
    setStart(p.start);
    setEnd(p.end === "24:00" ? "00:00" : p.end);
  };

  if (createdLink) {
    // 送ったあと：同じシートの中で「共有する」「LINEで送る」（T-28。本文は「ここどう？」とリンクだけ）
    return (
      <div className="flex flex-col gap-3">
        <p role="status" className="font-bold">
          「ここどう？」のリンクを作りました
        </p>
        <p className="tabular-nums text-ink-muted">{formatRange(createdLink)}</p>
        <ShareLinkActions url={createdLink.shareUrl} lead={LINK_INVITE_SHARE_LEAD} note={LINK_INVITE_SHARE_NOTE} shareRef={shareButton} />
      </div>
    );
  }

  return (
      <form
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (submit.state !== "ready") return;
          if (isLink) {
            // 送ったときにフォーカスのあった、フォームの中の要素（なければフォーム）から移す
            const form = e.currentTarget;
            const active = document.activeElement;
            focusAfter(active instanceof HTMLElement && form.contains(active) ? active : form);
            createLink.mutate();
          } else send.mutate();
        }}
      >
        {/* 相手は顔の列。最後に「まだ使っていない人（リンクで送る）」（T-37。docs/specs/T-66-invites-and-form.md「6.」） */}
        <FriendPicker
          friends={friends.data ?? []}
          value={friendId}
          onChange={setFriendId}
          extra={{ value: LINK_RECIPIENT, label: "リンクで送る", name: "まだ使っていない人（リンクで送る）" }}
        />
        {isLink && <Note>最初に返事した1人と友達になります。</Note>}
        {partner && (
          <PartnerSlots
            friend={partner}
            value={{ date, start, end }}
            onPick={(fill) => {
              setDate(fill.date);
              setStart(fill.start);
              setEnd(fill.end);
            }}
          />
        )}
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
        {/* リンクで送るときは相手のここ暇がないので、いつも「ここどう？」 */}
        {isLink && (
          <p>
            <Badge tone="pending">{KIND_LABELS.kokodou}</Badge>
          </p>
        )}
        {!isLink && friendId !== "" && validRange && (
          <KindPreview friendId={friendId} date={date} startsAt={range.startsAt} endsAt={range.endsAt} />
        )}
        {extrasOpen ? (
          <>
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
          </>
        ) : (
          <button type="button" className="min-h-11 self-start font-bold text-ink" onClick={() => setExtrasOpen(true)}>
            ＋ 場所やひとことを足す
          </button>
        )}
        <label className={labelClass}>
          返事の期限
          <select className={inputClass} value={expiresIn} onChange={(e) => setExpiresIn(e.target.value as ExpiresIn)}>
            {EXPIRES.map((o) => (
              <option key={o.value} value={o.value}>
                {isLink && o.value === "until_start" ? `${o.label}（最長7日）` : o.label}
              </option>
            ))}
          </select>
        </label>
        <SubmitButton state={submit.state} sending="送っています…" done="送りました" disabled={friendId === "" || !validRange}>
          誘う
        </SubmitButton>
        {!isLink && send.isError && (
          <p role="status" className="text-s text-ink-muted">
            {sendErrorText(send.error)}
          </p>
        )}
        {isLink && createLink.isError && (
          <p role="status" className="text-s text-ink-muted">
            {linkInviteErrorText(createLink.error)}
          </p>
        )}
      </form>
  );
}

export function InviteNewPage() {
  const { search } = useLocation();
  const wishId = new URLSearchParams(search).get("wish");
  // 行きたいは読めなかったら（404・通信の失敗）空で開き、エラーは出さない（消された・外されたと区別させない）
  const wish = useQuery({ ...wishQuery(wishId ?? ""), enabled: wishId !== null });
  const me = useQuery({ ...meQuery(), enabled: wish.isSuccess });
  // 開始の初めの値に使う（読めなければ今の初めの値。docs/specs/T-66-invites-and-form.md「6.」）
  const presets = useQuery(presetsQuery());
  const ready = (wishId === null || wish.isError || (wish.isSuccess && !me.isPending)) && !presets.isPending;
  // 自分の ID が読めなければ、持ち主を決められないので、読めなかったのと同じに空で開く
  const usableWish = wish.isSuccess && me.isSuccess ? wish.data : null;
  // 初期値は、そろったときに1回だけ作る
  const [initial, setInitial] = useState<Initial | null>(null);
  if (ready && initial === null) {
    setInitial(initialFields(search, usableWish, me.data?.id ?? null, presets.data ?? null));
  }
  return (
    <SheetScreen docTitle="誘う" title="誘う" label="誘う" parent="/">
      {initial ? <InviteForm initial={initial} /> : <Loading />}
    </SheetScreen>
  );
}
