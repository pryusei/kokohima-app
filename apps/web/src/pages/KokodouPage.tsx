import {
  directInviteSchema,
  linkInviteLookupResponseSchema,
  meResponseSchema,
  type LinkInviteLookupResponse,
  type MeResponse,
} from "@kokohima/shared";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { useLinkLookup } from "../account/linkLookup";
import { displayNameOf, meGateQuery } from "../account/me";
import { ApiError, apiFetch, apiSend } from "../api/client";
import { keys } from "../api/keys";
import { useAuth } from "../auth/AuthProvider";
import { LoginButtons } from "../auth/LoginButtons";
import { counterRange, CounterTimeFields, useCounterTime } from "../invitations/CounterTimeFields";
import { formatRange, KIND_LABELS, linkLabel } from "../invitations/format";
import { withOpenExternalBrowser } from "../line/line";
import { InAppBrowserNotice } from "../line/InAppBrowserNotice";
import { navigate, useLocation } from "../router";
import { AboutLink } from "./InvitePage";
import { Avatar } from "../ui/Avatar";
import { Badge } from "../ui/Badge";
import { Button, SendButton } from "../ui/Button";
import { useDocumentTitle } from "../ui/documentTitle";
import { Loading, Note } from "../ui/feedback";
import { Field, inputClass } from "../ui/form";
import { ResponseButtons } from "../ui/HeadCount";
import { LegalLinks } from "./LegalDocument";

// 誘いのリンクの受け口（docs/specs/T-37-invite-from-invitation.md「6.」）。/invite と同じく、ログインの振り分けと名前の画面より前に描く。
// ログインの前は送り手の名前・アイコン・「ここどう？」・日時・3つの返事だけ。エリア・ひとこと・リンクはログインのあとにだけ見せる

type Reply = "accept" | "decline" | "counter";
const REPLIES: { value: Reply; label: string }[] = [
  { value: "accept", label: "行く" },
  { value: "decline", label: "今回は難しい" },
  { value: "counter", label: "別の時間なら" },
];
const isReply = (v: string | null): v is Reply => v === "accept" || v === "decline" || v === "counter";

type State =
  | { kind: "loading" }
  | { kind: "ready"; invite: LinkInviteLookupResponse }
  | { kind: "unusable" }
  | { kind: "busy" }
  | { kind: "lookupNetwork" }
  /** responses が404：使えないリンクか、別のタブで開いたリンクと違う */
  | { kind: "respondFailed" }
  | { kind: "own" }
  /** responses で通信できなかった（返事できている可能性がある） */
  | { kind: "network" };

function Quiet({ children }: { children: ReactNode }) {
  // 使えない・断り・失敗は静かな灰色で出す（赤やエラー色を使わない）
  return (
    <p role="status" className="rounded-m bg-surface-sunken px-4 py-3">
      {children}
    </p>
  );
}

/** 送り手と日時（ログインの前とあと共通） */
function Heading({ invite }: { invite: LinkInviteLookupResponse }) {
  const name = displayNameOf(invite.inviter.displayName);
  return (
    <div className="flex flex-col items-center gap-3 text-center">
      <Avatar name={invite.inviter.displayName} src={invite.inviter.avatarUrl} size="l" />
      <p className="text-xl font-bold">{name}さんから</p>
      <Badge tone="pending">{KIND_LABELS.kokodou}</Badge>
      <p className="text-l font-bold tabular-nums">{formatRange(invite)}</p>
    </div>
  );
}

/** ログインの前：返事を押すとログインのボタンが出る。returnTo は返事の種類だけ（秘密ではない） */
function BeforeLogin({ token }: { token: string | null }) {
  const [reply, setReply] = useState<Reply | null>(null);
  return (
    <>
      <ResponseButtons>
        {REPLIES.map((r) => (
          <Button key={r.value} variant={r.value === "accept" ? "primary" : "secondary"} aria-pressed={reply === r.value} onClick={() => setReply(r.value)}>
            {r.label}
          </Button>
        ))}
      </ResponseButtons>
      {reply && (
        <div className="flex flex-col gap-3">
          {/* トークンがあるときだけ（ないと、開き直した先でリンクの Cookie がなく使えないリンクになる。T-28） */}
          {token && (
            <InAppBrowserNotice reopenHref={withOpenExternalBrowser(`/kokodou#${new URLSearchParams({ t: token })}`)} />
          )}
          <p className="text-ink-muted">返事をするにはログインしてください</p>
          <LoginButtons returnTo={`/kokodou?reply=${reply}`} />
          {/* 紹介のページを新しいタブで開く（docs/specs/T-67-first-time-copy.md「10.」。トークンは誘いのリンクの Cookie にある） */}
          <AboutLink />
        </div>
      )}
    </>
  );
}

/** ログインのあと：中身を見て、返事を確かめてから1回押す（T-02 決定事項8） */
function Confirm({
  invite,
  initialReply,
  onDone,
}: {
  invite: LinkInviteLookupResponse;
  initialReply: Reply | null;
  onDone: (next: State) => void;
}) {
  const queryClient = useQueryClient();
  const me = useQuery(meGateQuery());
  const [reply, setReply] = useState<Reply | null>(initialReply);
  const [counter, setCounter] = useCounterTime(invite);
  const [name, setName] = useState("");
  const [sending, setSending] = useState(false);
  const [nameFailed, setNameFailed] = useState(false);
  const [invalid, setInvalid] = useState(false);

  if (me.isPending) return <Loading />;
  if (me.isError) return <Quiet>通信できませんでした。通信状態を確認して、リンクをもう一度開いてください。</Quiet>;
  const needsName = me.data.displayName === null;
  const inviter = `${displayNameOf(invite.inviter.displayName)}さん`;
  const domain = invite.details?.url ? linkLabel(invite.details.url) : null;

  /** 名前の保存（あれば）→ responses を、1回押すだけで続けて行う */
  const send = async () => {
    if (!reply) return;
    setSending(true);
    setNameFailed(false);
    setInvalid(false);
    let saved: MeResponse | undefined;
    if (needsName) {
      try {
        saved = await apiSend("PATCH", "/api/v1/me", { displayName: name }, meResponseSchema);
      } catch {
        // 名前を保存できなければ responses を呼ばない
        setNameFailed(true);
        setSending(false);
        return;
      }
    }
    // 名前は保存されたまま（responses の結果によらない）。移る前にキャッシュに入れ、移った先で名前の画面を出さない
    if (saved) queryClient.setQueryData(keys.me(), saved);
    try {
      const body = reply === "counter" ? { linkInviteId: invite.linkInviteId, response: reply, ...counterRange(counter) } : { linkInviteId: invite.linkInviteId, response: reply };
      const res = await apiFetch("/api/v1/link-invites/responses", { method: "POST", body: JSON.stringify(body) });
      const created = directInviteSchema.parse(await res.json());
      // 新しい友達・誘い・予定・行きたいを読み直す
      for (const key of [keys.friends.all(), keys.invites.all(), keys.meetups.all(), keys.wishes.all()]) {
        void queryClient.invalidateQueries({ queryKey: key });
      }
      // 返事の結果がいちばん大事なので、友達になった直後の画面（/welcome）は出さずに誘いの詳細へ（決めたこと12）
      navigate(`/invites/${created.id}`, { replace: true });
    } catch (err) {
      if (err instanceof ApiError && err.status === 400) setInvalid(true);
      else if (err instanceof ApiError && err.status === 409) onDone({ kind: "own" });
      else if (err instanceof ApiError && err.status === 404) onDone({ kind: "respondFailed" });
      // 通信エラー：成功していることもあるので再送せず、誘いタブで確かめてもらう
      else onDone({ kind: "network" });
    } finally {
      setSending(false);
    }
  };

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        void send();
      }}
    >
      {invite.details && (invite.details.area || invite.details.message || domain) && (
        <dl className="flex flex-col gap-2 rounded-l bg-surface px-4 py-3 shadow-card">
          {invite.details.area && (
            <div>
              <dt className="text-xs font-bold text-ink-muted">エリア</dt>
              <dd>{invite.details.area}</dd>
            </div>
          )}
          {invite.details.message && (
            <div>
              <dt className="text-xs font-bold text-ink-muted">ひとこと</dt>
              <dd className="whitespace-pre-line">{invite.details.message}</dd>
            </div>
          )}
          {domain && (
            <div>
              <dt className="text-xs font-bold text-ink-muted">リンク</dt>
              <dd>{domain}</dd>
            </div>
          )}
        </dl>
      )}
      <ResponseButtons>
        {REPLIES.map((r) => (
          <Button key={r.value} variant={reply === r.value ? "primary" : "secondary"} aria-pressed={reply === r.value} onClick={() => setReply(r.value)}>
            {r.label}
          </Button>
        ))}
      </ResponseButtons>
      {reply === "counter" && (
        <div className="flex flex-col gap-3 rounded-l bg-lamp-soft p-4">
          <p className="font-bold">別の時間を返す</p>
          <CounterTimeFields value={counter} onChange={setCounter} />
        </div>
      )}
      <Note>返事をすると、{inviter}と友達になります。</Note>
      {needsName && (
        <Field label="あなたの表示名">
          <input className={inputClass} value={name} maxLength={20} onChange={(e) => setName(e.target.value)} />
        </Field>
      )}
      <SendButton type="submit" variant="primary" block pending={sending} disabled={reply === null || (needsName && name.trim() === "")}>
        返事する
      </SendButton>
      {nameFailed && (
        <p role="status" className="text-s text-ink-muted">
          保存できませんでした。1〜20文字で入力してください。
        </p>
      )}
      {invalid && (
        <p role="status" className="text-s text-ink-muted">
          返事できませんでした。これからの時間で、15分単位、30分以上24時間以内にしてください。
        </p>
      )}
    </form>
  );
}

export function KokodouPage() {
  // 題に送り手の名前を入れない（docs/specs/T-47-a11y.md「4.」決めたこと4）
  useDocumentTitle("誘い");
  const { status } = useAuth();
  const { search } = useLocation();
  const requested = new URLSearchParams(search).get("reply");
  const [state, setState] = useState<State>({ kind: "loading" });
  const { token } = useLinkLookup("/api/v1/link-invites/lookup", linkInviteLookupResponseSchema, (result) => {
    if (result.kind === "ready") setState({ kind: "ready", invite: result.data });
    else setState({ kind: result.kind === "network" ? "lookupNetwork" : result.kind });
  });

  const canLogIn = state.kind === "ready" && status !== "authenticated" && status !== "checking";

  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-6 px-6 py-12">
      <h1 className="font-bold text-ink-muted">ここ暇</h1>
      {state.kind === "loading" && <Loading />}
      {state.kind === "unusable" && <Quiet>このリンクは使えません。送った人に新しいリンクをもらってください。</Quiet>}
      {state.kind === "respondFailed" && <Quiet>返事できませんでした。リンクをもう一度開いてください。</Quiet>}
      {state.kind === "own" && <Quiet>これはあなたが送った誘いです。</Quiet>}
      {state.kind === "busy" && <Quiet>混み合っています。少し待ってから、もう一度開いてください。</Quiet>}
      {state.kind === "lookupNetwork" && <Quiet>通信できませんでした。通信状態を確認して、リンクをもう一度開いてください。</Quiet>}
      {state.kind === "network" && (
        <Quiet>
          通信できませんでした。返事できたか、<a className="text-link underline" href="/invites?tab=received">誘いタブ</a>で確かめてください。
        </Quiet>
      )}
      {state.kind === "ready" && (
        <>
          <Heading invite={state.invite} />
          {status === "authenticated" ? (
            <Confirm invite={state.invite} initialReply={isReply(requested) ? requested : null} onDone={setState} />
          ) : status === "checking" ? (
            <Loading />
          ) : (
            <BeforeLogin token={token} />
          )}
        </>
      )}
      {/* 同意の1行は、ログインのボタンを出せるとき（使えるリンクで、未ログイン）だけ。ほかはリンクだけ（T-19「4.」） */}
      {state.kind !== "loading" && <LegalLinks consent={canLogIn} />}
    </main>
  );
}
