import { createdRingSchema, RING_DEFAULTS, type CreatedRing } from "@kokohima/shared";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { ApiError, apiSend } from "../api/client";
import { keys } from "../api/keys";
import { lineShareHref } from "../line/line";
import { BottomSheet } from "../ui/BottomSheet";
import { Button, buttonClass, SendButton } from "../ui/Button";
import { Note } from "../ui/feedback";
import { Chip, ChipRow, Field, inputClass } from "../ui/form";

// 輪のリンクのシート（docs/specs/T-38-ring-link.md「振る舞い 8.」）。URL を持たないシート（T-11）。友達タブの「輪のリンクを作る」から開く。
// 作ったら名前・期限の欄と「リンクを作る」を隠し、「共有する」を主のボタンにする

/** 「LINEで送る」の本文の文（名前・輪の名前は入れない） */
export const RING_SHARE_LEAD = "ここ暇の輪に入ってね";

export function RingLinkSheet({ onClose }: { onClose: () => void }) {
  const queryClient = useQueryClient();
  const [name, setName] = useState("");
  const [expiresInDays, setExpiresInDays] = useState<1 | 3 | 7>(RING_DEFAULTS.expiresInDays);
  const [created, setCreated] = useState<CreatedRing | null>(null);

  const create = useMutation({
    mutationFn: () => apiSend("POST", "/api/v1/rings", { name, expiresInDays }, createdRingSchema),
    onSuccess: (ring) => {
      setCreated(ring ?? null);
      void queryClient.invalidateQueries({ queryKey: keys.rings.list() });
    },
  });
  const rateLimited = create.error instanceof ApiError && create.error.status === 429;

  const share = async (url: string) => {
    if (navigator.share) await navigator.share({ url }).catch(() => undefined);
    else await navigator.clipboard?.writeText(url).catch(() => undefined);
  };
  const [copied, setCopied] = useState(false);
  const copy = async (url: string) => {
    await navigator.clipboard?.writeText(url).then(
      () => setCopied(true),
      () => undefined,
    );
  };

  return (
    <BottomSheet title="輪のリンクを作る" label="輪のリンクを作る" onClose={onClose}>
      {created ? (
        <div className="flex flex-col gap-2">
          <p className="font-bold">{created.name}</p>
          <input aria-label="輪のリンクのURL" readOnly className={`${inputClass} text-s`} value={created.url} />
          <Button variant="primary" block onClick={() => void share(created.url)}>
            共有する
          </Button>
          <Button block onClick={() => void copy(created.url)}>
            {copied ? "コピーしました" : "コピー"}
          </Button>
          {/* LINEのAPIは呼ばず、共有のURLを開くだけ。外のブラウザで開くよう openExternalBrowser=1 を付ける（T-28） */}
          <a className={buttonClass("secondary", { block: true })} href={lineShareHref(created.url, RING_SHARE_LEAD)} target="_blank" rel="noopener noreferrer">
            LINEで送る
          </a>
          <Note>このURLはこの画面でしか表示できません。今のうちに輪の人に送ってください。</Note>
        </div>
      ) : (
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            create.mutate();
          }}
        >
          <Field label="輪の名前">
            <input className={inputClass} value={name} maxLength={20} placeholder="地元の5人" onChange={(e) => setName(e.target.value)} />
          </Field>
          <ChipRow label="使える期間">
            {([1, 3, 7] as const).map((d) => (
              <Chip key={d} selected={expiresInDays === d} onClick={() => setExpiresInDays(d)}>
                {d}日
              </Chip>
            ))}
          </ChipRow>
          <Note>リンクを持つ人に、輪の名前と、入っている人の名前とアイコンが見えます。</Note>
          <SendButton type="submit" variant="primary" block disabled={name.trim() === ""} pending={create.isPending}>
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
