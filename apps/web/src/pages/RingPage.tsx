import { joinRingResponseSchema, meResponseSchema, ringLookupResponseSchema, type MeResponse, type RingLookupResponse } from "@kokohima/shared";
import { useQuery, useQueryClient, type UseQueryResult } from "@tanstack/react-query";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { displayNameOf, meGateQuery } from "../account/me";
import { ApiError, apiFetch, apiSend } from "../api/client";
import { keys } from "../api/keys";
import { useAuth } from "../auth/AuthProvider";
import { LoginButtons } from "../auth/LoginButtons";
import { tokenStore } from "../auth/tokenStore";
import { isLineInAppBrowser, withOpenExternalBrowser } from "../line/line";
import { LineBrowserNotice } from "../line/LineBrowserNotice";
import { navigate } from "../router";
import { Avatar } from "../ui/Avatar";
import { SendButton } from "../ui/Button";
import { Loading, Note } from "../ui/feedback";
import { Field, inputClass } from "../ui/form";
import { Link } from "../ui/Link";
import { Switch } from "../ui/Switch";
import { readAndClearInviteToken } from "./InvitePage";
import { LegalLinks } from "./LegalDocument";

// グループのリンクの受け口（docs/specs/T-38-ring-link.md「振る舞い 10.」。画面の言葉は「グループ」。T-68 決めたこと2）。/group と、前に作った /ring で開く。/invite と同じく、ログインの振り分けと名前の画面より前に描画する。
// トークンはURLのフラグメントから読んだらすぐ消し、ブラウザのストレージには置かない（サーバーがグループのCookieで持ち越す）

type State =
  | { kind: "loading" }
  | { kind: "ready"; ring: RingLookupResponse }
  | { kind: "unusable" }
  /** join が404 */
  | { kind: "joinFailed" }
  /** lookup で通信できなかった */
  | { kind: "lookupNetwork" }
  /** lookup が回数の上限（429） */
  | { kind: "busy" }
  /** join で通信できなかった（入れている可能性がある） */
  | { kind: "network" };

const quiet = (children: ReactNode) => (
  <p role="status" className="rounded-m bg-surface-sunken px-4 py-3">
    {children}
  </p>
);

/** グループの人の行（アイコン・名前）。checkbox を渡すとチェックつき */
function PersonRow({
  name,
  avatarUrl,
  aside,
  checkbox,
}: {
  name: string | null;
  avatarUrl: string | null;
  aside?: string;
  checkbox?: { checked: boolean; onChange: (checked: boolean) => void };
}) {
  const label = displayNameOf(name);
  const body = (
    <>
      <Avatar name={name} src={avatarUrl} />
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {aside && <span className="text-s text-ink-muted">{aside}</span>}
    </>
  );
  return (
    <li className="border-b border-line last:border-b-0">
      {checkbox ? (
        <label className="flex min-h-11 items-center gap-3 py-2">
          <input
            type="checkbox"
            className="size-5 accent-action"
            checked={checkbox.checked}
            onChange={(e) => checkbox.onChange(e.target.checked)}
          />
          {body}
        </label>
      ) : (
        <div className="flex min-h-11 items-center gap-3 py-2">{body}</div>
      )}
    </li>
  );
}

export function RingPage() {
  const { status } = useAuth();
  const [state, setState] = useState<State>({ kind: "loading" });
  const [sending, setSending] = useState(false);
  // LINEのアプリ内ブラウザから開き直すために、読んだトークンを画面のメモリにだけ持つ（ストレージに置かない）
  const [token, setToken] = useState<string | null>(null);
  const started = useRef(false);
  const read = useRef<{ token: string | null } | null>(null);
  // スイッチとチェックは、ログインから戻ったら既定に戻る（覚えておかない）
  const [connect, setConnect] = useState(true);
  const [unchecked, setUnchecked] = useState<ReadonlySet<string>>(() => new Set());

  // トークンは開いてすぐ URL から消す（ログインの確かめを待たない）
  useEffect(() => {
    if (read.current) return;
    read.current = { token: readAndClearInviteToken() };
    setToken(read.current.token);
  }, []);

  // lookup はログインの確かめが終わってから。ログインしていればアクセストークンを付ける（T-33 と同じ）
  useEffect(() => {
    if (started.current || status === "checking" || !read.current) return;
    started.current = true;
    const token = read.current.token;
    const access = status === "authenticated" ? tokenStore.get() : null;
    void (async () => {
      try {
        const res = await fetch("/api/v1/rings/lookup", {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json", ...(access ? { Authorization: `Bearer ${access}` } : {}) },
          body: JSON.stringify(token ? { token } : {}),
        });
        if (res.status === 429) {
          setState({ kind: "busy" });
          return;
        }
        const parsed = ringLookupResponseSchema.safeParse(res.ok ? await res.json() : null);
        setState(parsed.success ? { kind: "ready", ring: parsed.data } : { kind: "unusable" });
      } catch {
        setState({ kind: "lookupNetwork" });
      }
    })();
  }, [status]);

  const queryClient = useQueryClient();
  const me = useQuery({ ...meGateQuery(), enabled: status === "authenticated" && state.kind === "ready" });
  const [name, setName] = useState("");
  const [nameFailed, setNameFailed] = useState(false);

  /** 名前の保存（あれば）→ join を、1回押すだけで続けて行う */
  const join = async (ring: RingLookupResponse, displayName?: string) => {
    setSending(true);
    setNameFailed(false);
    let saved: MeResponse | undefined;
    if (displayName !== undefined) {
      try {
        saved = await apiSend("PATCH", "/api/v1/me", { displayName }, meResponseSchema);
      } catch {
        // 名前を保存できなければ join を呼ばない
        setNameFailed(true);
        setSending(false);
        return;
      }
    }
    // グループの人がまだいなくても、スイッチがオンなら、あとから入る人の一覧に出る
    const memberRefs = connect ? ring.members.filter((m) => !unchecked.has(m.ref)).map((m) => m.ref) : [];
    try {
      const res = await apiFetch("/api/v1/rings/join", {
        method: "POST",
        body: JSON.stringify({ ringId: ring.ringId, connectWithMembers: connect, memberRefs }),
      });
      joinRingResponseSchema.parse(await res.json());
      void queryClient.invalidateQueries({ queryKey: keys.friends.all() });
      void queryClient.invalidateQueries({ queryKey: keys.wishes.all() });
      void queryClient.invalidateQueries({ queryKey: keys.rings.all() });
      if (saved) queryClient.setQueryData(keys.me(), saved);
      // 名前を決めて入った人には、直後の1画面を出す（T-31）
      navigate(saved ? "/welcome" : "/friends", { replace: true });
    } catch (err) {
      if (saved) queryClient.setQueryData(keys.me(), saved);
      if (err instanceof ApiError && err.status !== 0) setState({ kind: "joinFailed" });
      // 通信エラー：成功していることもあるので再送せず、友達タブで確かめてもらう
      else setState({ kind: "network" });
    } finally {
      setSending(false);
    }
  };

  const canLogIn = state.kind === "ready" && status !== "authenticated" && status !== "checking";

  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-6 px-6 py-12">
      <p className="font-bold text-ink-muted">ここ暇</p>
      {state.kind === "loading" && <Loading />}
      {state.kind === "unusable" && quiet("このリンクは使えません。作った人に新しいリンクをもらってください。")}
      {state.kind === "joinFailed" && quiet("入れませんでした。リンクをもう一度開いてください。")}
      {state.kind === "busy" && quiet("混み合っています。少し待ってから、もう一度開いてください。")}
      {state.kind === "lookupNetwork" && quiet("通信できませんでした。通信状態を確認して、リンクをもう一度開いてください。")}
      {state.kind === "network" &&
        quiet(
          <>
            通信できませんでした。グループに入れているか、<a className="text-action underline" href="/friends">友達タブ</a>で確かめてください。
          </>,
        )}
      {state.kind === "ready" && (
        <RingContent
          ring={state.ring}
          status={status}
          connect={connect}
          setConnect={setConnect}
          unchecked={unchecked}
          setUnchecked={setUnchecked}
          sending={sending}
          token={token}
          me={me}
          name={name}
          setName={setName}
          nameFailed={nameFailed}
          join={join}
        />
      )}
      {/* lookup が終わってから出す。同意の1行は、ログインのボタンを出しているときだけ（T-19「4.」） */}
      {state.kind !== "loading" && <LegalLinks consent={canLogIn} />}
    </main>
  );
}

function RingContent({
  ring,
  status,
  connect,
  setConnect,
  unchecked,
  setUnchecked,
  sending,
  token,
  me,
  name,
  setName,
  nameFailed,
  join,
}: {
  ring: RingLookupResponse;
  status: ReturnType<typeof useAuth>["status"];
  connect: boolean;
  setConnect: (v: boolean) => void;
  unchecked: ReadonlySet<string>;
  setUnchecked: (update: (s: ReadonlySet<string>) => ReadonlySet<string>) => void;
  sending: boolean;
  token: string | null;
  me: UseQueryResult<MeResponse>;
  name: string;
  setName: (v: string) => void;
  nameFailed: boolean;
  join: (ring: RingLookupResponse, displayName?: string) => Promise<void>;
}) {
  const ownerName = displayNameOf(ring.owner.displayName);
  const toggle = (ref: string, checked: boolean) =>
    setUnchecked((s) => {
      const next = new Set(s);
      if (checked) next.delete(ref);
      else next.add(ref);
      return next;
    });
  const hasMembers = ring.members.length > 0;

  return (
    <>
      <div className="flex flex-col gap-1">
        <h1 className="text-xl font-bold">{ring.name}</h1>
        <p className="text-ink-muted">{ownerName}さんのグループ</p>
      </div>
      <ul aria-label="作った人" className="rounded-l bg-surface px-4 shadow-card">
        <PersonRow name={ring.owner.displayName} avatarUrl={ring.owner.avatarUrl} aside="作った人" />
      </ul>
      {ring.alreadyMember ? (
        <p role="status" className="rounded-m bg-surface-sunken px-4 py-3">
          もうこのグループに入っています。<Link to={`/rings/${ring.ringId}`}>グループの画面へ</Link>
        </p>
      ) : (
        <>
          <div className="flex flex-col gap-2">
            <Switch
              checked={connect}
              onChange={setConnect}
              description="オンで入ると、このリンクを開いた人に、あなたの名前とアイコンが見えます。"
            >
              このグループの人と友達になる
            </Switch>
            {!connect ? (
              <Note>{ownerName}さんとだけ友達になります。</Note>
            ) : !hasMembers ? (
              <Note>まだグループの人はいません。このあと入る人がチェックを付けたまま入ると、その人と友達になります。</Note>
            ) : (
              <ul aria-label="グループの人" className="rounded-l bg-surface px-4 shadow-card">
                  {ring.members.map((m) => (
                    <PersonRow
                      key={m.ref}
                      name={m.displayName}
                      avatarUrl={m.avatarUrl}
                      checkbox={{ checked: !unchecked.has(m.ref), onChange: (v) => toggle(m.ref, v) }}
                    />
                  ))}
              </ul>
            )}
          </div>
          <Note>友達になった人には、あなたのここ暇が見えます。あとで友達ごとに見せないにできます。</Note>
          {status === "authenticated" ? (
            me.isPending ? (
              <Loading />
            ) : me.isError ? (
              <p role="status" className="rounded-m bg-surface-sunken px-4 py-3">
                通信できませんでした。通信状態を確認して、リンクをもう一度開いてください。
              </p>
            ) : me.data.displayName === null ? (
              <form
                className="flex flex-col gap-3"
                onSubmit={(e) => {
                  e.preventDefault();
                  void join(ring, name);
                }}
              >
                <Field label="あなたの表示名">
                  <input className={inputClass} value={name} maxLength={20} onChange={(e) => setName(e.target.value)} />
                </Field>
                <SendButton type="submit" variant="primary" block disabled={name.trim() === ""} pending={sending}>
                  これでグループに入る
                </SendButton>
                {nameFailed && (
                  <p role="status" className="text-s text-ink-muted">
                    保存できませんでした。1〜20文字で入力してください。
                  </p>
                )}
              </form>
            ) : (
              <SendButton variant="primary" block pending={sending} onClick={() => void join(ring)}>
                グループに入る
              </SendButton>
            )
          ) : status === "checking" ? (
            <Loading />
          ) : (
            <>
              {token && isLineInAppBrowser() && (
                <LineBrowserNotice reopenHref={withOpenExternalBrowser(`/group#${new URLSearchParams({ t: token })}`)} />
              )}
              <p className="text-ink-muted">グループに入るには、ログインしてください。</p>
              <LoginButtons returnTo="/group" />
            </>
          )}
        </>
      )}
    </>
  );
}
