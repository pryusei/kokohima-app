import { createdInviteLinkSchema, INVITE_DEFAULTS, type CreatedInviteLink } from "@kokohima/shared";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useId, useRef, useState } from "react";
import { apiSend } from "../api/client";
import { keys } from "../api/keys";
import { lineShareHref } from "../line/line";
import { BottomSheet } from "../ui/BottomSheet";
import { Button, buttonClass, SendButton } from "../ui/Button";
import { Note } from "../ui/feedback";
import { useFocusAfterAction } from "../ui/focus";
import { Chip, ChipRow, Field, inputClass } from "../ui/form";

// 招待リンクの発行のシート（docs/specs/T-02-friends.md、T-28「LINEで送る」、T-65「4.」）。
// 友達タブの「招待リンクを作る」と、「みんな」の「友達を招待する」（友達が0人：T-34、1人：T-65「2.」）から開く。
// 開いたら既定（3日・5人）で1本作り、すぐ「共有する」「LINEで送る」を押せる。期間と人数は「設定を変える」にたたむ。
// 表示名が未設定の人は名前の画面（T-31 の NameGate）で止まるので、ここでは名前を聞かない

type Days = 1 | 3 | 7;
type Settings = { expiresInDays: Days; maxUses: number };
/** 作れたリンクと、作るときに送った設定（応答に期間は入らないので、送った値を一緒に持つ） */
type Current = { link: CreatedInviteLink; settings: Settings };

const DEFAULTS: Settings = { expiresInDays: INVITE_DEFAULTS.expiresInDays, maxUses: INVITE_DEFAULTS.maxUses };

const createLink = (settings: Settings) => apiSend("POST", "/api/v1/invite-links", settings, createdInviteLinkSchema);

/**
 * onCreated：作れたリンクの ID を受け取る。友達タブは markCreatedRow を渡し、「有効な招待リンク」の行を一度だけ光らせる（M-10）。
 * みんなタブからは渡さない（その画面に行がないので、印が残って、あとで友達タブを開いたときに光らないように）
 */
export function InviteLinkSheet({ onClose, onCreated }: { onClose: () => void; onCreated?: (id: string) => void }) {
  const queryClient = useQueryClient();
  // 招待トークンの入った URL は、このシートのメモリにだけ持つ（閉じたら捨てる。localStorage などに置かない）
  const [current, setCurrent] = useState<Current | null>(null);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<Settings>(DEFAULTS);
  const settingsId = useId();
  // 「もう一度作る」「この設定で作り直す」は作れると消えるので、フォーカスを「共有する」へ移す（docs/specs/T-47-a11y.md「5.」の表）
  const shareButton = useRef<HTMLButtonElement>(null);
  const focusAfter = useFocusAfterAction(() => shareButton.current);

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

  const share = async (url: string) => {
    if (navigator.share) await navigator.share({ url }).catch(() => undefined);
    else await navigator.clipboard?.writeText(url).catch(() => undefined);
  };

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
          <Button ref={shareButton} variant="primary" onClick={() => void share(current.link.url)}>
            共有する
          </Button>
          {/* LINEのAPIは呼ばず、共有のURLを開くだけ。外のブラウザで開くよう openExternalBrowser=1 を付ける（T-28） */}
          <a className={buttonClass("secondary")} href={lineShareHref(current.link.url)} target="_blank" rel="noopener noreferrer">
            LINEで送る
          </a>
          <Note>このURLはこの画面でしか表示できません。今のうちに友達に送ってください。</Note>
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
