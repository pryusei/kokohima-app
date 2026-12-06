import { calendarAuthorizationSchema, type CalendarConnectionStatus } from "@kokohima/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { apiSend } from "../api/client";
import { keys } from "../api/keys";
import { connectionsQuery } from "../calendar/queries";
import { Badge, type Tone } from "../ui/Badge";
import { SendButton } from "../ui/Button";
import { LoadError, Loading, Note } from "../ui/feedback";
import { Section, SubScreen } from "../ui/Navigation";
import { useResultBand } from "../ui/ResultBand";

// 設定のカレンダー連携（docs/specs/T-06-calendar.md「画面」、キャンバス「20 カレンダー連携」）。失敗は赤を使わず静かに出す

const STATUS_TEXT: Record<CalendarConnectionStatus, string> = {
  none: "連携していません",
  connected: "連携中",
  needs_reauth: "もう一度連携してください",
};

const STATUS_TONE: Record<CalendarConnectionStatus, Tone> = { none: "quiet", connected: "meet", needs_reauth: "lamp" };

const RESULT_TEXT: Record<string, string> = {
  connected: "連携しました",
  failed: "連携できませんでした。もう一度お試しください",
};

/** 外部の認可画面へ移る（テストで差し替える） */
export const redirectTo = { go: (url: string) => window.location.assign(url) };

export function CalendarSettingsPage({ search }: { search: string }) {
  const queryClient = useQueryClient();
  const connections = useQuery(connectionsQuery());
  const [failed, setFailed] = useState<"connect" | "disconnect" | null>(null);
  const result = new URLSearchParams(search).get("calendar");
  const status = connections.data?.google.status;
  // 連携の結果（?calendar=）は結果の帯に出す（docs/specs/T-56-motion.md「M-09」）。同じ結果は1回だけ
  const showBand = useResultBand();
  const shownResult = useRef<string | null>(null);
  useEffect(() => {
    const text = result ? RESULT_TEXT[result] : undefined;
    if (!text || shownResult.current === result) return;
    shownResult.current = result;
    showBand({ text });
  }, [result, showBand]);

  const connect = useMutation({
    mutationFn: () => apiSend("POST", "/api/v1/calendar/google/authorizations", undefined, calendarAuthorizationSchema),
    onMutate: () => setFailed(null),
    onSuccess: (data) => {
      if (data) redirectTo.go(data.authorizeUrl);
    },
    onError: () => setFailed("connect"),
  });

  const disconnect = useMutation({
    mutationFn: () => apiSend("DELETE", "/api/v1/calendar/connections/google", undefined),
    onMutate: () => setFailed(null),
    onError: () => setFailed("disconnect"),
    onSettled: async () => {
      await queryClient.invalidateQueries({ queryKey: keys.calendar.connections() });
      await queryClient.invalidateQueries({ queryKey: keys.availability.all() });
    },
  });

  return (
    <SubScreen title="カレンダー連携" back="/settings">
      {/* 連携の中身（docs/specs/T-81-settings-small-fixes.md「4.」）。プライバシー ポリシーの「2.」「3.」「11.」と同じ事実だけを書く */}
      <Section title="連携すると">
        <ul className="flex list-disc flex-col gap-2 rounded-l bg-surface p-4 pl-8 shadow-card">
          <li>
            <span className="font-bold">読むもの：</span>
            Googleカレンダーのメインのカレンダーの、空き／埋まりの時刻だけ。予定のタイトル・場所・参加者・説明は読みません。
          </li>
          <li>
            <span className="font-bold">使うこと：</span>
            予定が入った時間の「ここ暇」を自動で取り消し、カレンダーの空きを週の帯の点で知らせます。取り消した「ここ暇」への返事待ちの誘いは「今回は難しい」になります（理由は相手に伝えません）。
          </li>
          <li>
            <span className="font-bold">友達に見えるもの：</span>
            今までどおり「ここ暇」だけです。予定があることや予定の中身は、友達に見えません。
          </li>
          <li>
            <span className="font-bold">やめたとき：</span>
            「連携をやめる」で、受け取った許可と空き／埋まりの記録を消します。決まった予定は、予定の画面から自分でカレンダーに追加できます。
          </li>
        </ul>
      </Section>
      <Section title="Googleカレンダー">
        {/* 読み込み中・読めないときは、空の枠ではなく、ほかの画面と同じ骨組みと「もう一度」（docs/specs/T-113-settings-gaps.md「3.」） */}
        {connections.isPending && <Loading />}
        {connections.isError && !connections.data && <LoadError retry={() => void connections.refetch()} />}
        {status && (
          <div className="flex flex-col gap-3 rounded-l bg-surface p-4 shadow-card">
            <span className="self-start">
              <Badge tone={STATUS_TONE[status]}>{STATUS_TEXT[status]}</Badge>
            </span>
            {status !== "connected" && (
              <SendButton variant="primary" block onClick={() => connect.mutate()}>
                Googleカレンダーと連携
              </SendButton>
            )}
            {status !== "none" && (
              <SendButton block onClick={() => disconnect.mutate()}>
                連携をやめる
              </SendButton>
            )}
            {failed && (
              <p role="status" className="text-s text-ink-muted">
                {failed === "connect" ? "連携を始められませんでした。" : "連携をやめられませんでした。"}
                もう一度お試しください
              </p>
            )}
          </div>
        )}
      </Section>
      <Section title="Appleカレンダー">
        <Note>Appleカレンダーとの連携は準備中です。決まった予定は、予定の画面の「カレンダーに追加」から入れられます</Note>
      </Section>
    </SubScreen>
  );
}
