import type { WishSuggestionCandidate } from "@kokohima/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useId, useRef, useState, type Ref } from "react";
import { ApiError } from "../api/client";
import { keys } from "../api/keys";
import { linkLabel } from "../invitations/format";
import { Button } from "../ui/Button";
import { Note } from "../ui/feedback";
import { sheetHeading, useFocusAfterAction } from "../ui/focus";
import { Field, inputClass } from "../ui/form";
import { streamWishSuggestion, suggestionQuotaQuery, type Stage } from "./suggest";

// 置くシートの「お店」の欄（docs/specs/T-76-wish-connect-place.md「画面」）。
// 本人のひとこと（と、入れていればエリア）からAIがお店を探し、選ぶとリンクとエリアを入れる。ひとことは変えない。
// 候補はこの欄のメモリにだけ持つ。シートが消えたら・「やめる」・「置く」でストリームを止める

export const NOT_FOUND_TITLE = "お店が見つかりませんでした";
export const LIMIT_TEXT = "今日はもう探せません。明日またお試しください";
export const PRIVACY_NOTE = "探すと、ひとことと入れたエリアだけをAIに渡します";
/** 残りの回数を出すのは、この回数以下のとき（決めたこと5） */
export const SHOW_REMAINING_AT = 2;

const STAGE_TEXT: Record<Stage, string> = {
  waiting: "お店を探しています",
  searching: "Webで探しています",
  choosing: "お店を選んでいます",
};

type Candidate = WishSuggestionCandidate;
type Phase =
  | { kind: "idle" }
  /** startedAt：探し始めた時刻（「置く」を押した時刻と比べる） */
  | { kind: "searching"; stage: Stage; startedAt: number }
  | { kind: "choosing"; candidates: Candidate[] }
  | { kind: "connected"; candidates: Candidate[]; picked: Candidate }
  | { kind: "notFound" }
  | { kind: "limited" };

/** 「ジャンル・エリア」（ない項目は出さない） */
const metaOf = (c: Candidate) => [c.kind, c.area].filter((v): v is string => v !== null).join("・");

function UrlField({ url, onUrl, ref }: { url: string; onUrl: (url: string) => void; ref?: Ref<HTMLInputElement> }) {
  return (
    <Field label="リンク（任意）">
      <input ref={ref} type="url" className={inputClass} value={url} onChange={(e) => onUrl(e.target.value)} />
    </Field>
  );
}

/**
 * 候補の1行のボタン。読み上げの名前は「〇〇をつなぐ（ジャンル・エリア）」で、見えている店名・ジャンル・エリアを含む。
 * 名前に入らないドメインは、説明（aria-describedby）としてだけ読む（見えている文字を名前に含める。docs/specs/T-47-a11y.md「4.」）。
 * 名前を中身から作ると、ブラウザが行の境と見えない文字の前後に空白を入れて「〇〇 をつなぐ （ … ）」になるので、aria-label で渡す
 */
function CandidateButton({
  candidate: c,
  onPick,
  ref,
}: {
  candidate: Candidate;
  onPick: (button: HTMLButtonElement) => void;
  ref?: Ref<HTMLButtonElement>;
}) {
  const hostId = useId();
  const meta = metaOf(c);
  return (
    <button
      ref={ref}
      type="button"
      aria-label={`${c.placeName}をつなぐ${meta ? `（${meta}）` : ""}`}
      aria-describedby={hostId}
      className="flex min-h-11 min-w-0 flex-1 flex-col px-3 py-2 text-left"
      onClick={(e) => onPick(e.currentTarget)}
    >
      <span className="line-clamp-2 font-bold text-ink">{c.placeName}</span>
      {meta && <span className="text-s text-ink-muted">{meta}</span>}
      <span id={hostId} aria-hidden="true" className="text-s text-ink-muted">
        {linkLabel(c.url)}
      </span>
    </button>
  );
}

function CandidateList({
  candidates,
  firstRef,
  onPick,
  onNone,
}: {
  candidates: Candidate[];
  /** 一覧が出たときのフォーカスの先（docs/specs/T-47-a11y.md「5.」の表） */
  firstRef: Ref<HTMLButtonElement>;
  onPick: (c: Candidate, button: HTMLButtonElement) => void;
  onNone: (button: HTMLButtonElement) => void;
}) {
  return (
    <div className="flex flex-col gap-2">
      <h3 className="text-s font-bold">どのお店？</h3>
      {/* 押すとその場でつなぐので、矢印で選ぶだけで確定するラジオではなくボタンの一覧にする */}
      <ul aria-label="どのお店？" className="flex flex-col rounded-l border border-line">
        {candidates.map((c, i) => (
          <li key={c.url} className="flex items-center gap-2 border-b border-line pr-3 last:border-b-0">
            <CandidateButton ref={i === 0 ? firstRef : undefined} candidate={c} onPick={(button) => onPick(c, button)} />
            {/* 押せる範囲は幅も44px（docs/specs/T-47-a11y.md「1.」）。文字のリンクの色は text-link（同「2.」） */}
            <a
              href={c.url}
              target="_blank"
              rel="noopener noreferrer nofollow"
              className="flex min-h-11 min-w-11 shrink-0 items-center justify-center text-s text-link underline"
              aria-label={`${c.placeName}のページを開く`}
            >
              開く
            </a>
          </li>
        ))}
        <li>
          <button type="button" className="min-h-11 w-full px-3 py-2 text-left text-s text-ink-muted" onClick={(e) => onNone(e.currentTarget)}>
            どれでもない
          </button>
        </li>
      </ul>
      <Note>AIがWebで探しました。リンク先で確かめてください。</Note>
    </div>
  );
}

export function ConnectPlace({
  message,
  area,
  url,
  onUrl,
  onArea,
  stopAt,
}: {
  message: string;
  area: string;
  url: string;
  onUrl: (url: string) => void;
  onArea: (area: string) => void;
  /** 「置く」を押した時刻（押すたびに変わる。0 は押していない）。変わったら探すのを止める */
  stopAt: number;
}) {
  const queryClient = useQueryClient();
  const quota = useQuery(suggestionQuotaQuery());
  const [current, setPhase] = useState<Phase>({ kind: "idle" });
  // 「置く」で止めた回は、置くのに失敗してシートが残っても、探している表示を残さない（「やめる」と同じくはじめの枠）
  const phase: Phase = current.kind === "searching" && stopAt >= current.startedAt ? { kind: "idle" } : current;
  const [pasting, setPasting] = useState(false);
  const controller = useRef<AbortController | null>(null);
  /** 候補から入れたエリア。本人が書き換えていなければ、選び直したときに入れ直す */
  const autoArea = useRef<string | null>(null);

  // 押したボタンが消えたら、いま出ている枠のおもな部品へ移す（docs/specs/T-47-a11y.md「5.」の表）
  const searchButton = useRef<HTMLButtonElement>(null);
  const cancelButton = useRef<HTMLButtonElement>(null);
  const firstCandidate = useRef<HTMLButtonElement>(null);
  const pickedLink = useRef<HTMLAnchorElement>(null);
  const retryButton = useRef<HTMLButtonElement>(null);
  const urlInput = useRef<HTMLInputElement>(null);
  const pasteButton = useRef<HTMLButtonElement>(null);
  const focusAfter = useFocusAfterAction(() => {
    const enabled = (b: HTMLButtonElement | null) => (b && !b.disabled ? b : null);
    return (
      cancelButton.current ??
      firstCandidate.current ??
      pickedLink.current ??
      enabled(retryButton.current) ??
      enabled(searchButton.current) ??
      urlInput.current ??
      pasteButton.current ??
      sheetHeading()
    );
  });
  /** 探し終えて「やめる」が消えるとき、「やめる」にフォーカスがあれば、消える前に予約する */
  const keepFocusFromCancel = () => {
    const cancelling = cancelButton.current;
    if (cancelling && document.activeElement === cancelling) focusAfter(cancelling);
  };

  // シートが消えたら・「置く」を押したら、ストリームを止める（サーバーも Claude の呼び出しを止める）
  useEffect(() => () => controller.current?.abort(), []);
  // 押している間（isPending）で見ると、すぐに失敗したときに一度も描かれず止められないので、押した時刻で見る
  useEffect(() => {
    if (stopAt !== 0) controller.current?.abort();
  }, [stopAt]);

  const search = useMutation({
    mutationFn: (body: { message: string; area: string | null }) => {
      controller.current?.abort();
      const c = new AbortController();
      controller.current = c;
      return streamWishSuggestion(body, {
        signal: c.signal,
        onStage: (stage) => setPhase((p) => (p.kind === "searching" && controller.current === c ? { ...p, stage } : p)),
      }).then((candidates) => ({ candidates, run: c }));
    },
    onMutate: () => setPhase({ kind: "searching", stage: "waiting", startedAt: Date.now() }),
    onSuccess: ({ candidates, run }) => {
      // 「やめる」で止めた回の結果は捨てる
      if (run.signal.aborted) return;
      keepFocusFromCancel();
      setPhase(candidates.length > 0 ? { kind: "choosing", candidates } : { kind: "notFound" });
    },
    onError: (error) => {
      // 止めた回（前の回を含む）の失敗は捨てる。今の回の表示を上書きしない
      if (controller.current?.signal.aborted || (error instanceof DOMException && error.name === "AbortError")) return;
      keepFocusFromCancel();
      setPhase(error instanceof ApiError && error.status === 429 ? { kind: "limited" } : { kind: "notFound" });
    },
    onSettled: () => void queryClient.invalidateQueries({ queryKey: keys.wishes.suggestionQuota() }),
  });

  // 設定がない（limit 0）・読めないときは、今のリンクの入力欄だけ
  if (!quota.data || quota.data.limit === 0) {
    if (quota.isPending) return null;
    return <UrlField url={url} onUrl={onUrl} />;
  }

  const remaining = quota.data.remaining;
  const limited = phase.kind === "limited" || remaining === 0;

  const pick = (candidates: Candidate[], c: Candidate, button: HTMLButtonElement) => {
    focusAfter(button);
    onUrl(c.url);
    const keep = area.trim() !== "" && area !== autoArea.current;
    if (!keep) {
      onArea(c.area ?? "");
      autoArea.current = c.area;
    }
    setPhase({ kind: "connected", candidates, picked: c });
  };
  const cancel = (button: HTMLButtonElement) => {
    focusAfter(button);
    controller.current?.abort();
    setPhase({ kind: "idle" });
  };
  const start = (button: HTMLButtonElement) => {
    focusAfter(button);
    // 新しく探すときは、前の回の候補から入れたエリアを「本人が入れたもの」として扱う（上書きしない）
    autoArea.current = null;
    search.mutate({ message: message.trim(), area: area.trim() === "" ? null : area.trim() });
  };

  return (
    <div className="flex flex-col gap-2">
      <span className="text-xs font-bold text-ink-muted">お店</span>

      {/* 429 で止まったときも、残りが0回のときと同じく、押せない「探す」の枠を残す */}
      {(phase.kind === "idle" || phase.kind === "limited") && (
        <div className="flex items-center gap-3 rounded-l bg-surface-sunken px-3 py-2">
          <div className="flex min-w-0 flex-1 flex-col">
            <span className="font-bold">お店をつなぐ</span>
            <span className="text-xs text-ink-muted">ひとことからお店を探して、リンクとエリアを入れます</span>
          </div>
          <Button
            ref={searchButton}
            size="s"
            className="shrink-0"
            disabled={message.trim() === "" || limited}
            onClick={(e) => start(e.currentTarget)}
          >
            探す
          </Button>
        </div>
      )}

      {phase.kind === "searching" && (
        <div role="status" className="flex items-center gap-3 rounded-l bg-surface-sunken px-3 py-2">
          <span aria-hidden="true" className="flex gap-1">
            {[0, 1, 2].map((i) => (
              <span
                key={i}
                className="size-1.5 animate-pulse rounded-full bg-ink-muted motion-reduce:animate-none"
                style={{ animationDelay: `${i * 200}ms` }}
              />
            ))}
          </span>
          <span className="min-w-0 flex-1 font-bold">{STAGE_TEXT[phase.stage]}</span>
          <Button ref={cancelButton} variant="ghost" size="s" className="shrink-0" onClick={(e) => cancel(e.currentTarget)}>
            やめる
          </Button>
        </div>
      )}

      {phase.kind === "choosing" && (
        <CandidateList
          candidates={phase.candidates}
          firstRef={firstCandidate}
          onPick={(c, button) => pick(phase.candidates, c, button)}
          onNone={(button) => {
            focusAfter(button);
            // 選び直したあとの「どれでもない」は、前に選んだお店のリンクも外す
            if (phase.candidates.some((c) => c.url === url)) onUrl("");
            autoArea.current = null;
            setPhase({ kind: "idle" });
          }}
        />
      )}

      {phase.kind === "connected" && (
        <div className="flex flex-col gap-2">
          {/* 緑青（meet）は成立だけの色なので使わない（T-11、T-62「U-12」） */}
          <div className="flex flex-col rounded-l border border-line-strong px-3 py-2">
            {/* 押せる範囲は44px（docs/specs/T-47-a11y.md「1.」の友達の名前のリンクと同じ） */}
            <a
              ref={pickedLink}
              href={phase.picked.url}
              target="_blank"
              rel="noopener noreferrer nofollow"
              className="inline-flex min-h-11 min-w-11 items-center self-start font-bold text-ink no-underline"
            >
              {phase.picked.placeName}
            </a>
            <span className="text-s text-ink-muted">{linkLabel(phase.picked.url)}</span>
          </div>
          <div className="flex gap-2">
            <Button
              variant="ghost"
              size="s"
              onClick={(e) => {
                focusAfter(e.currentTarget);
                setPhase({ kind: "choosing", candidates: phase.candidates });
              }}
            >
              選び直す
            </Button>
            <Button
              variant="ghost"
              size="s"
              onClick={(e) => {
                focusAfter(e.currentTarget);
                onUrl("");
                autoArea.current = null;
                setPhase({ kind: "idle" });
              }}
            >
              外す
            </Button>
          </div>
        </div>
      )}

      {phase.kind === "notFound" && (
        <div role="status" className="flex flex-col gap-2 rounded-l bg-quiet-bg px-3 py-3 text-quiet-ink">
          <p className="font-bold">{NOT_FOUND_TITLE}</p>
          <p className="text-s">ひとことにお店の名前や駅を入れると見つかりやすくなります</p>
          <p className="text-s">探せる回数には数えません</p>
          <Button
            ref={retryButton}
            size="s"
            className="self-start"
            disabled={message.trim() === "" || limited}
            onClick={(e) => start(e.currentTarget)}
          >
            もう一度探す
          </Button>
        </div>
      )}

      {limited ? (
        <p role="status" className="text-s text-ink-muted">
          {LIMIT_TEXT}
        </p>
      ) : (
        remaining <= SHOW_REMAINING_AT && <p className="text-s text-ink-muted">今日はあと{remaining}回探せます</p>
      )}

      {phase.kind !== "connected" &&
        phase.kind !== "choosing" &&
        phase.kind !== "searching" &&
        (pasting || limited || url !== "" ? (
          <UrlField ref={urlInput} url={url} onUrl={onUrl} />
        ) : (
          <button
            ref={pasteButton}
            type="button"
            className="min-h-11 self-start text-s text-ink underline"
            onClick={(e) => {
              focusAfter(e.currentTarget, () => urlInput.current);
              setPasting(true);
            }}
          >
            URLを貼る
          </button>
        ))}

      <Note>{PRIVACY_NOTE}</Note>
    </div>
  );
}
