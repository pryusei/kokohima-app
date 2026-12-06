import { createdRingSchema, renewedRingLinkSchema, RING_DEFAULTS } from "@kokohima/shared";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { ApiError, apiSend } from "../api/client";
import { keys } from "../api/keys";
import { lineShareHref } from "../line/line";
import { shareLink } from "../line/ShareLinkActions";
import { BottomSheet } from "../ui/BottomSheet";
import { Button, buttonClass, SendButton } from "../ui/Button";
import { Note } from "../ui/feedback";
import { Chip, ChipRow, Field, inputClass } from "../ui/form";

// グループのリンクのシート（docs/specs/T-38-ring-link.md「振る舞い 8.」、docs/specs/T-68-ring-group.md「振る舞い 2.」）。URL を持たないシート（T-11）。
// 友達タブの「グループのリンクを作る」から開くと、名前と期限を決めてグループを作る。
// グループの画面の「新しいリンクを作る」から開くと（renew）、名前の欄なしで期限だけを選び、前のリンクは使えなくなる。
// 作ったら名前・期限の欄と「リンクを作る」を隠し、「共有する」を主のボタンにする

/**
 * 「共有する」「LINEで送る」の本文の文（名前・グループの名前は入れない）。
 * 招待リンクの文（INVITE_SHARE_LEAD）を、LINE グループなどに貼る言い回しにしたもの（docs/specs/T-94-invite-share-preview.md 決めたこと5）
 */
export const RING_SHARE_LEAD = "暇な時間だけ見せ合えるアプリでグループ作った。予定の中身は見えないよ。ここから入れる↓";

type Renew = { id: string; name: string; linkActive: boolean };

export function RingLinkSheet({ onClose, renew }: { onClose: () => void; renew?: Renew }) {
  const queryClient = useQueryClient();
  const [name, setName] = useState("");
  const [expiresInDays, setExpiresInDays] = useState<1 | 3 | 7>(RING_DEFAULTS.expiresInDays);
  const [created, setCreated] = useState<{ name: string; url: string; expiresInDays: 1 | 3 | 7 } | null>(null);

  const create = useMutation({
    mutationFn: async () => {
      if (renew) {
        const link = await apiSend("POST", `/api/v1/rings/${renew.id}/link`, { expiresInDays }, renewedRingLinkSchema);
        return link ? { name: renew.name, url: link.url, expiresInDays } : null;
      }
      const ring = await apiSend("POST", "/api/v1/rings", { name, expiresInDays }, createdRingSchema);
      return ring ? { name: ring.name, url: ring.url, expiresInDays } : null;
    },
    onSuccess: (result) => {
      setCreated(result);
      void queryClient.invalidateQueries({ queryKey: keys.rings.all() });
    },
  });
  const rateLimited = create.error instanceof ApiError && create.error.status === 429;
  const title = renew ? "新しいリンクを作る" : "グループのリンクを作る";

  const copy = async (url: string) => {
    await navigator.clipboard?.writeText(url).catch(() => undefined);
  };

  return (
    <BottomSheet title={title} label={title} onClose={onClose}>
      {created ? (
        <div className="flex flex-col gap-2">
          <p className="font-bold">{created.name}</p>
          <input aria-label="グループのリンクのURL" readOnly className={`${inputClass} text-s`} value={created.url} />
          <Button variant="primary" block onClick={() => void shareLink(created.url, RING_SHARE_LEAD)}>
            共有する
          </Button>
          <Button block onClick={() => void copy(created.url)}>
            コピー
          </Button>
          {/* LINEのAPIは呼ばず、共有のURLを開くだけ。外のブラウザで開くよう openExternalBrowser=1 を付ける（T-28） */}
          <a className={buttonClass("secondary", { block: true })} href={lineShareHref(created.url, RING_SHARE_LEAD)} target="_blank" rel="noopener noreferrer">
            LINEで送る
          </a>
          {/* 使える期間と、閉じても作り直せること（docs/specs/T-94-invite-share-preview.md 決めたこと8） */}
          <Note>{created.expiresInDays}日間使えます。あとでグループの画面から作り直せます。</Note>
        </div>
      ) : (
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            create.mutate();
          }}
        >
          {renew ? (
            <p className="font-bold">{renew.name}</p>
          ) : (
            <Field label="グループの名前">
              <input className={inputClass} value={name} maxLength={20} placeholder="地元の5人" onChange={(e) => setName(e.target.value)} />
            </Field>
          )}
          <ChipRow label="使える期間">
            {([1, 3, 7] as const).map((d) => (
              <Chip key={d} selected={expiresInDays === d} onClick={() => setExpiresInDays(d)}>
                {d}日
              </Chip>
            ))}
          </ChipRow>
          <Note>リンクを持つ人に、グループの名前と、入っている人の名前とアイコンが見えます。</Note>
          {renew?.linkActive && <Note>前のリンクは使えなくなります。入っている人はそのままです。</Note>}
          <SendButton type="submit" variant="primary" block disabled={!renew && name.trim() === ""} pending={create.isPending}>
            リンクを作る
          </SendButton>
          {create.isError && (
            <p role="status" className="text-s text-ink-muted">
              {rateLimited ? "たくさん作ったので、少し時間をおいてください。" : "作れませんでした。時間をおいてもう一度お試しください。"}
            </p>
          )}
        </form>
      )}
    </BottomSheet>
  );
}
