import { BROADCAST_MIN_RECIPIENTS, RING_MAX_MEMBERS, ringDetailSchema, type RingDetail, type RingMember } from "@kokohima/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { ApiError, apiSend } from "../api/client";
import { keys } from "../api/keys";
import { displayNameOf } from "../account/me";
import { RingLinkSheet } from "../account/RingLinkSheet";
import { formatDate, localDateOf } from "../availability/format";
import { ringDetailQuery, ringFriendIds, ringMembersQuery } from "../rings/queries";
import { navigate } from "../router";
import { Avatar } from "../ui/Avatar";
import { Badge } from "../ui/Badge";
import { Button, ButtonLink, SendButton } from "../ui/Button";
import { EmptyState, LoadError, Loading, Note } from "../ui/feedback";
import { Field, inputClass } from "../ui/form";
import { Link } from "../ui/Link";
import { Section, SubScreen } from "../ui/Navigation";
import { useResultBand } from "../ui/ResultBand";
import { SaveButton, useSaveState } from "../ui/SaveButton";
import { Switch } from "../ui/Switch";

// グループの画面（docs/specs/T-68-ring-group.md「振る舞い 1.」「2.」。T-38「振る舞い 8.」「9.」を改めた）。友達タブの節「グループ」から開く。
// 入っている人：グループの人の一覧（友達の行からだけ詳細と「見せる」のスイッチ）、このグループで募る、このグループのここ暇を見る、抜ける。
// 作った人：加えて、名前を変える、リンク（止める・新しいリンクを作る）、人を外す、グループをなくす

const quietText = (text: string) => (
  <p role="status" className="text-s text-ink-muted">
    {text}
  </p>
);

const FAILED = "できませんでした。もう一度お試しください。";

type MemberPage = { items: RingMember[]; nextCursor: null };

/** 友達の行の「見せる」のスイッチ（今の友達タブと同じ PATCH。楽観的更新。切り替えても相手に通知しない） */
function ShareSwitch({ ringId, member, friendId }: { ringId: string; member: RingMember; friendId: string }) {
  const queryClient = useQueryClient();
  const [failed, setFailed] = useState(false);
  const name = displayNameOf(member.displayName);
  const toggle = useMutation({
    mutationFn: (sharesMyAvailability: boolean) => apiSend("PATCH", `/api/v1/friends/${friendId}`, { sharesMyAvailability }),
    onMutate: async (sharesMyAvailability) => {
      setFailed(false);
      await queryClient.cancelQueries({ queryKey: keys.rings.members(ringId) });
      const previous = queryClient.getQueryData<MemberPage>(keys.rings.members(ringId));
      queryClient.setQueryData<MemberPage>(keys.rings.members(ringId), (page) =>
        page && { ...page, items: page.items.map((m) => (m.ref === member.ref ? { ...m, sharesMyAvailability } : m)) },
      );
      return { previous };
    },
    onError: (_err, _vars, context) => {
      if (context?.previous) queryClient.setQueryData(keys.rings.members(ringId), context.previous);
      setFailed(true);
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: keys.rings.members(ringId) });
      void queryClient.invalidateQueries({ queryKey: keys.friends.all() });
    },
  });
  return (
    <>
      <Switch checked={member.sharesMyAvailability === true} onChange={(v) => toggle.mutate(v)}>
        <span className="sr-only">{name}に自分の暇を見せる</span>
      </Switch>
      {failed && <span className="sr-only">保存できませんでした。もう一度お試しください。</span>}
    </>
  );
}

function MemberRow({
  ringId,
  member,
  canRemove,
  onRemoved,
  onFailed,
}: {
  ringId: string;
  member: RingMember;
  canRemove: boolean;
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
      // 外すと席が空き、10人で止まっていたリンクがまた使えるようになるので、リンクの状態も読み直す
      // （「リンクも止める」を出すかは、読み直したリンクの状態で決める）
      void queryClient.invalidateQueries({ queryKey: keys.rings.detail(ringId) });
      // グループでできた友達がなくなるので、友達の一覧も読み直す
      void queryClient.invalidateQueries({ queryKey: keys.friends.all() });
    },
  });
  return (
    <li className="flex flex-col gap-2 border-b border-line py-3 last:border-b-0">
      <div className="flex items-center gap-3">
        <Avatar name={member.displayName} src={member.avatarUrl} />
        {/* 友達の行からだけ詳細へ進める。友達でない人は名前とアイコンだけ（「友達でない」の印は出さない） */}
        {member.friendId ? (
          <Link to={`/friends/${member.friendId}`} className="min-h-11 min-w-0 flex-1 truncate py-2.5 font-bold text-ink no-underline">
            {name}
          </Link>
        ) : (
          <span className="min-w-0 flex-1 truncate font-bold">{name}</span>
        )}
        {member.isOwner && <Badge tone="quiet">作った人</Badge>}
        {member.friendId && <ShareSwitch ringId={ringId} member={member} friendId={member.friendId} />}
        {canRemove && !member.isOwner && !confirming && (
          <Button variant="ghost" size="s" onClick={() => setConfirming(true)} aria-label={`${name}を外す`}>
            外す
          </Button>
        )}
      </div>
      {confirming && (
        <div className="flex flex-col gap-2">
          <Note>
            {name}さんをグループから外しますか。このグループでできた{name}さんとの友達もなくなります。誰にも知らせません。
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

/** 名前（作った人は「名前を変える」でその場の欄にする） */
function RingName({ ring }: { ring: RingDetail }) {
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(ring.name);
  const rename = useMutation({
    mutationFn: () => apiSend("PATCH", `/api/v1/rings/${ring.id}`, { name }, ringDetailSchema),
    onSuccess: (updated) => {
      if (updated) queryClient.setQueryData(keys.rings.detail(ring.id), updated);
      void queryClient.invalidateQueries({ queryKey: keys.rings.list() });
      // 保存できたことはボタンそのもので伝える（T-54）
      save.markSaved();
    },
  });
  const save = useSaveState({ changed: name.trim() !== "" && name.trim() !== ring.name, pending: rename.isPending });
  if (editing) {
    return (
      <form
        className="flex flex-col gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          rename.mutate();
        }}
      >
        <Field label="グループの名前">
          <input className={inputClass} value={name} maxLength={20} onChange={(e) => setName(e.target.value)} />
        </Field>
        <div className="flex gap-2">
          <SaveButton state={save.state}>保存する</SaveButton>
          <Button variant="ghost" onClick={() => setEditing(false)}>
            {save.state === "saved" || save.state === "unchanged" ? "閉じる" : "やめる"}
          </Button>
        </div>
        {rename.isError && quietText(FAILED)}
      </form>
    );
  }
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-start gap-2">
        <p className="min-w-0 flex-1 text-s text-ink-muted">{`${displayNameOf(ring.owner.displayName)}さんのグループ`}</p>
        {ring.isOwner && (
          <Button
            variant="ghost"
            size="s"
            onClick={() => {
              setName(ring.name);
              setEditing(true);
            }}
          >
            名前を変える
          </Button>
        )}
      </div>
    </div>
  );
}

/** 節「グループのリンク」（作った人だけ） */
function LinkSection({ ring, memberCount }: { ring: RingDetail; memberCount: number | null }) {
  const queryClient = useQueryClient();
  const [confirmingRevoke, setConfirmingRevoke] = useState(false);
  const [renewing, setRenewing] = useState(false);
  const [result, setResult] = useState<null | "revoked" | "failed">(null);
  const link = ring.link;
  const revoke = useMutation({
    mutationFn: () => apiSend("POST", `/api/v1/rings/${ring.id}/revoke`, undefined),
    onSuccess: () => {
      setConfirmingRevoke(false);
      setResult("revoked");
    },
    onError: () => setResult("failed"),
    onSettled: () => queryClient.invalidateQueries({ queryKey: keys.rings.all() }),
  });
  if (!link) return null;
  return (
    <Section title="グループのリンク">
      <div className="flex flex-col gap-2 rounded-l bg-surface p-4 shadow-card">
        <p className="tabular-nums">
          {link.active
            ? `${formatDate(localDateOf(link.expiresAt))}まで入れます`
            : // 作った人の一覧（自分を除く）と自分で10人
              memberCount !== null && memberCount + 1 >= RING_MAX_MEMBERS
              ? `${RING_MAX_MEMBERS}人になったので、もう入れません`
              : "今はこのリンクで入れません"}
        </p>
        {!link.active && <Note>入っている人は、そのままグループに残ります。</Note>}
        {link.active &&
          (confirmingRevoke ? (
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
          ))}
        <Button block onClick={() => setRenewing(true)}>
          新しいリンクを作る
        </Button>
        {result === "revoked" && quietText("止めました。")}
        {result === "failed" && quietText(FAILED)}
      </div>
      {renewing && (
        <RingLinkSheet
          renew={{ id: ring.id, name: ring.name, linkActive: link.active }}
          onClose={() => {
            setRenewing(false);
            void queryClient.invalidateQueries({ queryKey: keys.rings.detail(ring.id) });
          }}
        />
      )}
    </Section>
  );
}

/** グループをなくす（作った人。確認1回。誰にも知らせない） */
function DeleteRing({ ring }: { ring: RingDetail }) {
  const queryClient = useQueryClient();
  const showBand = useResultBand();
  const [confirming, setConfirming] = useState(false);
  const remove = useMutation({
    mutationFn: () => apiSend("DELETE", `/api/v1/rings/${ring.id}`, undefined),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: keys.rings.all() });
      showBand({ text: "グループをなくしました。" });
      navigate("/friends", { replace: true });
    },
  });
  return (
    <div className="flex flex-col gap-2 border-t border-line pt-4">
      {confirming ? (
        <>
          <Note>{ring.name}をなくしますか。このグループでできた友達はそのままです。誰にも知らせません。</Note>
          <SendButton block onClick={() => remove.mutate()} pending={remove.isPending}>
            なくす
          </SendButton>
          <Button variant="ghost" block onClick={() => setConfirming(false)}>
            やめる
          </Button>
        </>
      ) : (
        <Button block onClick={() => setConfirming(true)}>
          グループをなくす
        </Button>
      )}
      {remove.isError && quietText(FAILED)}
    </div>
  );
}

/** グループから抜ける（作った人でない人） */
function LeaveRing({ ring }: { ring: RingDetail }) {
  const queryClient = useQueryClient();
  const showBand = useResultBand();
  const [confirming, setConfirming] = useState(false);
  const leave = useMutation({
    mutationFn: () => apiSend("POST", `/api/v1/rings/${ring.id}/leave`, undefined),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: keys.rings.all() });
      showBand({ text: "抜けました。" });
      navigate("/friends", { replace: true });
    },
  });
  return (
    <div className="flex flex-col gap-2 border-t border-line pt-4">
      {confirming ? (
        <>
          <Note>抜けても友達はそのままです。このあと入る人とは友達になりません。誰にも知らせません。30日のあいだ、作った人の一覧に残ります。</Note>
          <SendButton block onClick={() => leave.mutate()} pending={leave.isPending}>
            抜ける
          </SendButton>
          <Button variant="ghost" block onClick={() => setConfirming(false)}>
            やめる
          </Button>
        </>
      ) : (
        <Button variant="ghost" block onClick={() => setConfirming(true)}>
          グループから抜ける
        </Button>
      )}
      {leave.isError && quietText(FAILED)}
    </div>
  );
}

/** 外した直後、リンクが使えるときの「リンクも止める」（T-38「振る舞い 8.」） */
function RevokeAlso({ ringId }: { ringId: string }) {
  const queryClient = useQueryClient();
  const revoke = useMutation({
    mutationFn: () => apiSend("POST", `/api/v1/rings/${ringId}/revoke`, undefined),
    onSettled: () => queryClient.invalidateQueries({ queryKey: keys.rings.all() }),
  });
  if (revoke.isSuccess) return quietText("止めました。");
  return (
    <>
      <Note>リンクを持っている人は、ログインせずに開くとグループの人の名前とアイコンを見られます。</Note>
      <SendButton block onClick={() => revoke.mutate()} pending={revoke.isPending}>
        リンクも止める
      </SendButton>
      {revoke.isError && quietText(FAILED)}
    </>
  );
}

function RingBody({ ring }: { ring: RingDetail }) {
  const members = useQuery(ringMembersQuery(ring.id));
  const [result, setResult] = useState<null | "removed" | "failed">(null);
  const friendCount = members.data ? ringFriendIds(members.data.items).length : 0;
  const query = `ring=${encodeURIComponent(ring.id)}`;
  return (
    <>
      <RingName ring={ring} />
      <div className="flex flex-col gap-2">
        {friendCount >= BROADCAST_MIN_RECIPIENTS && (
          <ButtonLink to={`/broadcasts/new?${query}`} variant="lamp" block>
            このグループで募る
          </ButtonLink>
        )}
        <Link to={`/?${query}`} className="inline-flex min-h-11 items-center self-center text-s font-bold">
          このグループのここ暇を見る
        </Link>
      </div>
      {ring.isOwner && <LinkSection ring={ring} memberCount={members.data ? members.data.items.length : null} />}
      <Section title="グループの人">
        <Note>友達でない人には、名前とアイコンだけが見えます。ここ暇は友達にだけ見えます。右のスイッチで、自分の暇を見せるかを選べます。</Note>
        {members.isPending && <Loading variant="list" />}
        {members.isError && <LoadError retry={() => void members.refetch()} />}
        {members.data && members.data.items.length === 0 && <EmptyState title="まだ誰も入っていません" />}
        {members.data && members.data.items.length > 0 && (
          <ul aria-label="グループの人" className="kh-fade rounded-l bg-surface px-4 shadow-card">
            {members.data.items.map((m) => (
              <MemberRow
                key={m.ref}
                ringId={ring.id}
                member={m}
                canRemove={ring.isOwner}
                onRemoved={() => setResult("removed")}
                onFailed={() => setResult("failed")}
              />
            ))}
          </ul>
        )}
        {result === "removed" && (
          <div className="flex flex-col gap-1">
            {quietText("外しました。")}
            {ring.link?.active && <RevokeAlso ringId={ring.id} />}
          </div>
        )}
        {result === "failed" && quietText(FAILED)}
      </Section>
      {ring.isOwner ? <DeleteRing ring={ring} /> : <LeaveRing ring={ring} />}
    </>
  );
}

export function RingDetailPage({ ringId }: { ringId: string }) {
  const ring = useQuery(ringDetailQuery(ringId));
  const notFound = ring.error instanceof ApiError && ring.error.status === 404;
  return (
    <SubScreen title={ring.data?.name ?? "グループ"} docTitle="グループ" back="/friends">
      {ring.isPending && <Loading />}
      {ring.isError && !notFound && <LoadError retry={() => void ring.refetch()} />}
      {notFound && <EmptyState title="このグループは見つかりません" />}
      {ring.data && <RingBody ring={ring.data} />}
    </SubScreen>
  );
}
