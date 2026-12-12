import { createdInviteLinkSchema, INVITE_DEFAULTS, type CreatedInviteLink } from "@kokohima/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useId, useRef, useState } from "react";
import { apiSend } from "../api/client";
import { keys } from "../api/keys";
import { localDateOf } from "../availability/format";
import { mineQuery } from "../availability/queries";
import { inviteShareLead, nextInviteLeadChange } from "../line/inviteLead";
import { ShareLinkActions } from "../line/ShareLinkActions";
import { NotifyFriendJoin } from "../notifications/NotifyFriendJoin";
import { BottomSheet } from "../ui/BottomSheet";
import { Button, SendButton } from "../ui/Button";
import { useFocusAfterAction } from "../ui/focus";
import { Chip, ChipRow, Field, inputClass } from "../ui/form";

// 招待リンクの発行のシート（docs/specs/T-02-friends.md、T-28「LINEで送る」、T-65「4.」）。
// 友達タブの「招待リンクを作る」と、「みんな」の「友達を招待する」（友達が0人：T-34、1人：T-65「2.」）から開く。
// 開いたら既定（3日・5人）で1本作り、すぐ「共有する」「LINEで送る」を押せる。期間と人数は「設定を変える」にたたむ。
// 表示名が未設定の人は名前の画面（T-31 の NameGate）で止まるので、ここでは名前を聞かない
// 送る文の先頭には、自分の直近のここ暇の日時を入れ、シートにもそのまま見せる（docs/specs/T-123-invite-zero-friend.md 決めたこと1・2）

type Days = 1 | 3 | 7;
type Settings = { expiresInDays: Days; maxUses: number };
/** 作れたリンクと、作るときに送った設定（応答に期間は入らないので、送った値を一緒に持つ） */
type Current = { link: CreatedInviteLink; settings: Settings };

const DEFAULTS: Settings = { expiresInDays: INVITE_DEFAULTS.expiresInDays, maxUses: INVITE_DEFAULTS.maxUses };

const createLink = (settings: Settings) => apiSend("POST", "/api/v1/invite-links", settings, createdInviteLinkSchema);

/**
 * 送る文（docs/specs/T-123-invite-zero-friend.md 決めたこと1）。シートに見せる文と「共有する」「LINEで送る」で同じものを使う。
 * 自分のここ暇（今日から14日分）は今ひま・自分のここ暇と同じキーで読む。
 * 取得が成功して読み直しの途中でないときだけ枠を使い、読み込み中・読み直しの途中・失敗は固定の文だけ（ボタンは止めない）。
 * 「今」か・終わったか・今日／明日・7日の範囲は今の時刻で決め、次の境界（枠の開始・終了、日付の変わり目）と、
 * 画面が見えるようになったときに決め直す。日付が変わると読む範囲（キー）も新しい今日になる
 */
function useInviteShareLead() {
  const [now, setNow] = useState(Date.now);
  const mine = useQuery(mineQuery(localDateOf(now)));
  const slots = mine.isSuccess && mine.fetchStatus === "idle" ? mine.data.items : undefined;
  const next = nextInviteLeadChange(slots, now);

  useEffect(() => {
    const timer = window.setTimeout(() => setNow(Date.now()), Math.max(0, next - Date.now()));
    return () => window.clearTimeout(timer);
  }, [now, next]);

  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === "visible") setNow(Date.now());
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, []);

  return inviteShareLead(slots, now);
}

/**
 * onCreated：作れたリンクの ID を受け取る。友達タブは markCreatedRow を渡し、「有効な招待リンク」の行を一度だけ光らせる（M-10）。
 * みんなタブからは渡さない（その画面に行がないので、印が残って、あとで友達タブを開いたときに光らないように）
 */
export function InviteLinkSheet({ onClose, onCreated }: { onClose: () => void; onCreated?: (id: string) => void }) {
  const queryClient = useQueryClient();
  // 招待トークンの入った URL は、このシートのメモリにだけ持つ（閉じたら捨てる。localStorage などに置かない）
  const [current, setCurrent] = useState<Current | null>(null);
  const [editing, setEditing] = useState(false);
  const [sent, setSent] = useState(false);
  const [draft, setDraft] = useState<Settings>(DEFAULTS);
  const settingsId = useId();
  // 「もう一度作る」「この設定で作り直す」は作れると消えるので、フォーカスを「共有する」へ移す（docs/specs/T-47-a11y.md「5.」の表）
  const shareButton = useRef<HTMLButtonElement>(null);
  const focusAfter = useFocusAfterAction(() => shareButton.current);
  const lead = useInviteShareLead();

  const refreshList = () => void queryClient.invalidateQueries({ queryKey: keys.inviteLinks.list() });
  const remember = (link: CreatedInviteLink | undefined, settings: Settings) => {
    if (!link) return;
    setCurrent({ link, settings });
    // 友達タブの「有効な招待リンク」に、シートを閉じたあと開いて一度だけ光る（docs/specs/T-56-motion.md「M-10」）
    onCreated?.(link.id);
    refreshList();
  };

  // 開いたときの1本（既定の設定）。失敗しても自動では取り直さない（回数の上限を使うため）
  const first = useMutation({
    mutationFn: () => createLink(DEFAULTS),
    onSuccess: (link) => remember(link, DEFAULTS),
  });

  // 前のリンクの無効化。作り直しで新しいリンクが作れたあとにだけ呼ぶ
  const revoke = useMutation({
    mutationFn: (id: string) => apiSend("POST", `/api/v1/invite-links/${id}/revoke`, undefined),
    onSettled: refreshList,
  });

  // 作り直し：先に選んだ設定で作り、作れたら前のリンクを無効にする（作れなければ前のリンクをそのまま使える。T-65 決めたこと14）
  const remake = useMutation({
    mutationFn: (settings: Settings) => createLink(settings),
    onMutate: () => revoke.reset(),
    onSuccess: (link, settings) => {
      const previous = current?.link.id;
      remember(link, settings);
      setEditing(false);
      if (link && previous) revoke.mutate(previous);
    },
  });

  // シートを開く操作1回につき1本だけ作る（描き直し・StrictMode の2回の実行で2本作らない）
  const started = useRef(false);
  const { mutate: createFirst } = first;
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    createFirst();
  }, [createFirst]);

  const toggleSettings = () => {
    // 開くときは、今のリンクを作るときに送った値から始める
    if (!editing && current) setDraft(current.settings);
    setEditing((v) => !v);
  };

  return (
    <BottomSheet title="招待リンクを作る" label="招待リンクを作る" onClose={onClose}>
      {current ? (
        <div className="flex flex-col gap-2">
          <p className="font-bold">
            {current.settings.expiresInDays}日間・{current.settings.maxUses}人まで使えます
          </p>
          <input aria-label="招待リンクのURL" readOnly className={`${inputClass} text-s`} value={current.link.url} />
          {/* 使える期間・人数は上の1行。閉じても作り直せることを伝える（docs/specs/T-94-invite-share-preview.md 決めたこと7） */}
          {/* 相手に何が届くかを見てから送れるように、送る文をそのまま見せる（T-123 決めたこと2） */}
          <div className="flex flex-col gap-1 rounded-l bg-surface-sunken px-4 py-3">
            <p className="text-s text-ink-muted">送る文</p>
            <p className="text-s">{lead}</p>
          </div>
          <ShareLinkActions
            url={current.link.url}
            lead={lead}
            note="あとで作り直せます。"
            shareRef={shareButton}
            onSent={() => setSent(true)}
          />
          {/* 送ったあとに、友達が来たらお知らせを受け取るかを聞く（docs/specs/T-97-notify-inviter.md） */}
          {sent && <NotifyFriendJoin />}
          {revoke.isError && (
            <p role="status" className="text-s text-ink-muted">
              前のリンクは「有効な招待リンク」に残っています。
            </p>
          )}
        </div>
      ) : first.isError ? (
        <div className="flex flex-col gap-2">
          <p role="status" className="text-s text-ink-muted">
            作れませんでした。時間をおいてもう一度お試しください。
          </p>
          <SendButton
            variant="secondary"
            pending={first.isPending}
            onClick={(e) => {
              focusAfter(e.currentTarget);
              first.mutate();
            }}
          >
            もう一度作る
          </SendButton>
        </div>
      ) : (
        <div role="status" aria-label="招待リンクを作っています" className="kh-skeleton flex flex-col gap-2">
          <span className="h-5 w-1/2 rounded-s bg-surface-sunken" />
          <span className="h-11 rounded-m bg-surface-sunken" />
          <span className="h-11 rounded-m bg-surface-sunken" />
          <span className="h-11 rounded-m bg-surface-sunken" />
        </div>
      )}
      {current && (
        <div className="flex flex-col gap-3 border-t border-line pt-4">
          <Button variant="ghost" aria-expanded={editing} aria-controls={settingsId} className="self-start" onClick={toggleSettings}>
            設定を変える
          </Button>
          {editing && (
            <div id={settingsId} className="flex flex-col gap-3">
              <ChipRow label="使える期間">
                {([1, 3, 7] as const).map((d) => (
                  <Chip key={d} selected={draft.expiresInDays === d} onClick={() => setDraft((s) => ({ ...s, expiresInDays: d }))}>
                    {d}日
                  </Chip>
                ))}
              </ChipRow>
              <Field label="使える人数">
                <select
                  className={inputClass}
                  value={draft.maxUses}
                  onChange={(e) => setDraft((s) => ({ ...s, maxUses: Number(e.target.value) }))}
                >
                  {Array.from({ length: 10 }, (_, i) => i + 1).map((n) => (
                    <option key={n} value={n}>
                      {n}人
                    </option>
                  ))}
                </select>
              </Field>
              <SendButton
                variant="secondary"
                block
                pending={remake.isPending}
                onClick={(e) => {
                  focusAfter(e.currentTarget);
                  remake.mutate(draft);
                }}
              >
                この設定で作り直す
              </SendButton>
              {remake.isError && (
                <p role="status" className="text-s text-ink-muted">
                  作り直せませんでした。時間をおいてもう一度お試しください。
                </p>
              )}
            </div>
          )}
        </div>
      )}
    </BottomSheet>
  );
}
