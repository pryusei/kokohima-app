import { ringMemberListSchema, ringPageSchema, RING_MAX_MEMBERS, type Ring, type RingMember } from "@kokohima/shared";
import type { z } from "zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { apiGet, apiSend } from "../api/client";
import { keys } from "../api/keys";
import { displayNameOf } from "../account/me";
import { formatDate, localDateOf } from "../availability/format";
import { goBack } from "../router";
import { Avatar } from "../ui/Avatar";
import { Button, SendButton } from "../ui/Button";
import { EmptyState, LoadError, Loading, Note } from "../ui/feedback";
import { SubScreen } from "../ui/Navigation";
import { useResultBand } from "../ui/ResultBand";

// 輪の画面（docs/specs/T-38-ring-link.md「振る舞い 8.」「9.」）。友達タブの節「輪」から開く。
// 作った人：期限・入っている人（抜けた人も区別せずに出す）・外す・リンクを止める。入った人：作った人の名前と「輪から抜ける」

const PAGE = 50;
/** 1つの輪を探すために読む一覧のページの数の上限 */
const MAX_PAGES = 10;

/** 閲覧者が入っている輪の一覧から、この輪を探す（1件を取る経路はない。T-38「例外」） */
async function findRing(id: string): Promise<Ring | null> {
  let cursor: string | null = null;
  for (let i = 0; i < MAX_PAGES; i++) {
    const page: z.infer<typeof ringPageSchema> = await apiGet(`/api/v1/rings?limit=${PAGE}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`, ringPageSchema);
    const found = page.items.find((r) => r.id === id);
    if (found) return found;
    cursor = page.nextCursor;
    if (!cursor) return null;
  }
  return null;
}

const quietText = (text: string) => (
  <p role="status" className="text-s text-ink-muted">
    {text}
  </p>
);

function MemberRow({
  ringId,
  member,
  onRemoved,
  onFailed,
}: {
  ringId: string;
  member: RingMember;
  onRemoved: () => void;
  onFailed: () => void;
}) {
  const queryClient = useQueryClient();
  const [confirming, setConfirming] = useState(false);
  const name = displayNameOf(member.displayName);
  const remove = useMutation({
    mutationFn: () => apiSend("POST", `/api/v1/rings/${ringId}/members/${member.ref}/remove`, undefined),
    onSuccess: () => {
      setConfirming(false);
      onRemoved();
    },
    onError: onFailed,
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: keys.rings.members(ringId) });
      // 輪でできた友達がなくなるので、友達の一覧も読み直す
      void queryClient.invalidateQueries({ queryKey: keys.friends.all() });
    },
  });
  return (
    <li className="flex flex-col gap-2 border-b border-line py-3 last:border-b-0">
      <div className="flex items-center gap-3">
        <Avatar name={member.displayName} src={member.avatarUrl} />
        <span className="min-w-0 flex-1 truncate">{name}</span>
        {member.isOwner ? (
          <span className="text-s text-ink-muted">作った人</span>
        ) : (
          !confirming && (
            <Button variant="ghost" size="s" onClick={() => setConfirming(true)} aria-label={`${name}を外す`}>
              外す
            </Button>
          )
        )}
      </div>
      {confirming && (
        <div className="flex flex-col gap-2">
          <Note>
            {name}さんを輪から外しますか。この輪でできた{name}さんとの友達もなくなります。誰にも知らせません。
          </Note>
          <SendButton block onClick={() => remove.mutate()} pending={remove.isPending}>
            外す
          </SendButton>
          <Button variant="ghost" block onClick={() => setConfirming(false)}>
            やめる
          </Button>
        </div>
      )}
    </li>
  );
}

function OwnerView({ ring, now }: { ring: Ring; now: number }) {
  const queryClient = useQueryClient();
  const members = useQuery({
    queryKey: keys.rings.members(ring.id),
    queryFn: () => apiGet(`/api/v1/rings/${ring.id}/members`, ringMemberListSchema),
  });
  const [result, setResult] = useState<null | "removed" | "revoked" | "failed">(null);
  const [confirmingRevoke, setConfirmingRevoke] = useState(false);
  const full = (members.data?.items.length ?? 0) >= RING_MAX_MEMBERS;
  const open = ring.revokedAt === null && Date.parse(ring.expiresAt) > now && !full;
  // 外した直後のリンクの状態（外すと席が空くので、外す前の「使えるか」を覚える）
  const [openWhenRemoved, setOpenWhenRemoved] = useState(false);

  const revoke = useMutation({
    mutationFn: () => apiSend("POST", `/api/v1/rings/${ring.id}/revoke`, undefined),
    onSuccess: () => {
      setConfirmingRevoke(false);
      setResult("revoked");
    },
    onError: () => setResult("failed"),
    onSettled: () => queryClient.invalidateQueries({ queryKey: keys.rings.all() }),
  });

  return (
    <>
      <p>{open ? `${formatDate(localDateOf(ring.expiresAt))}まで入れます` : "もう入れません"}</p>
      {members.isPending && <Loading variant="list" />}
      {members.isError && <LoadError retry={() => void members.refetch()} />}
      {members.data && (
        <ul aria-label="輪の人" className="kh-fade rounded-l bg-surface px-4 shadow-card">
          {members.data.items.map((m) => (
            <MemberRow
              key={m.ref}
              ringId={ring.id}
              member={m}
              onRemoved={() => {
                setOpenWhenRemoved(ring.revokedAt === null && Date.parse(ring.expiresAt) > Date.now());
                setResult("removed");
              }}
              onFailed={() => setResult("failed")}
            />
          ))}
        </ul>
      )}
      {result === "removed" && (
        <div className="flex flex-col gap-2">
          {quietText("外しました。")}
          {openWhenRemoved && ring.revokedAt === null && (
            <>
              <Note>リンクを持っている人は、ログインせずに開くと輪の人の名前とアイコンを見られます。</Note>
              <SendButton block onClick={() => revoke.mutate()} pending={revoke.isPending}>
                リンクも止める
              </SendButton>
            </>
          )}
        </div>
      )}
      {result === "revoked" && quietText("止めました。")}
      {result === "failed" && quietText("できませんでした。もう一度お試しください。")}
      {ring.revokedAt === null && (
        <div className="flex flex-col gap-2 border-t border-line pt-4">
          {confirmingRevoke ? (
            <>
              <Note>もう誰もこのリンクで入れなくなります。</Note>
              <SendButton block onClick={() => revoke.mutate()} pending={revoke.isPending}>
                止める
              </SendButton>
              <Button variant="ghost" block onClick={() => setConfirmingRevoke(false)}>
                やめる
              </Button>
            </>
          ) : (
            <Button variant="ghost" block onClick={() => setConfirmingRevoke(true)}>
              リンクを止める
            </Button>
          )}
        </div>
      )}
    </>
  );
}

function MemberView({ ring }: { ring: Ring }) {
  const queryClient = useQueryClient();
  const showBand = useResultBand();
  const [confirming, setConfirming] = useState(false);
  const leave = useMutation({
    mutationFn: () => apiSend("POST", `/api/v1/rings/${ring.id}/leave`, undefined),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: keys.rings.all() });
      showBand({ text: "抜けました。" });
      goBack("/friends");
    },
  });
  return (
    <>
      <p>{displayNameOf(ring.ownerName)}さんの輪</p>
      <div className="flex flex-col gap-2 border-t border-line pt-4">
        {confirming ? (
          <>
            <Note>抜けても友達はそのままです。このあと入る人とは友達になりません。誰にも知らせません。輪が消えるまで、作った人の一覧には残ります。</Note>
            <SendButton block onClick={() => leave.mutate()} pending={leave.isPending}>
              抜ける
            </SendButton>
            <Button variant="ghost" block onClick={() => setConfirming(false)}>
              やめる
            </Button>
          </>
        ) : (
          <Button variant="ghost" block onClick={() => setConfirming(true)}>
            輪から抜ける
          </Button>
        )}
        {leave.isError && quietText("できませんでした。もう一度お試しください。")}
      </div>
    </>
  );
}

export function RingDetailPage({ ringId }: { ringId: string }) {
  const ring = useQuery({ queryKey: keys.rings.detail(ringId), queryFn: () => findRing(ringId) });
  // 描くたびに時計を読まない（期限の表示は開いたときの時刻で決める）
  const [now] = useState(() => Date.now());
  return (
    <SubScreen title={ring.data?.name ?? "輪"} back="/friends">
      {ring.isPending && <Loading />}
      {ring.isError && <LoadError retry={() => void ring.refetch()} />}
      {ring.isSuccess && ring.data === null && <EmptyState title="この輪は見つかりません" />}
      {ring.data && (ring.data.isOwner ? <OwnerView ring={ring.data} now={now} /> : <MemberView ring={ring.data} />)}
    </SubScreen>
  );
}
