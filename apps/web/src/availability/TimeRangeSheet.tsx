import { myAvailabilitySchema, type MyAvailability } from "@kokohima/shared";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { ApiError, apiSend, isIdempotencyConflict } from "../api/client";
import { signatureOf, useIdempotencyKey } from "../api/idempotency";
import { keys } from "../api/keys";
import { BottomSheet } from "../ui/BottomSheet";
import { SubmitButton, useSubmitState } from "../ui/SubmitButton";
import { Note } from "../ui/feedback";
import { Field, inputClass } from "../ui/form";
import { addDays, formatDate, localInstant } from "./format";
import { today, VIEW_DAYS } from "./queries";

// 「時間を決めてここ暇にする」のシート（docs/specs/T-55-availability-week-grid.md「振る舞い 4.」。T-03 の開始・終了の指定。文言は T-67「9.」）
// 昼・夕方・夜は週の帯で押す。ここでは日付・開始・終了を決めて作る。
// 選べる日付は、週の帯と自分のここ暇の一覧が見せる範囲（今日から14日）にそろえる。見えない日に入れると、確かめることも取り消すこともできないため（docs/specs/T-98-time-range-14days.md）

export function createErrorText(error: unknown) {
  if (isIdempotencyConflict(error)) return "作れませんでした。もう一度お試しください。";
  if (error instanceof ApiError && error.status === 409) {
    return "作れませんでした。自分のほかのここ暇と重なっているか、作れる数の上限です。";
  }
  if (error instanceof ApiError && error.status === 400) {
    return "作れませんでした。過去・14日より先・15分単位でない・30分未満の時間は選べません。";
  }
  return "作れませんでした。通信状態を確認して、もう一度お試しください。";
}

/** 成功したら閉じ、作った枠を onCreated に渡す（週の帯の「取り消す」に使う） */
export function TimeRangeSheet({ onClose, onCreated }: { onClose: () => void; onCreated: (item: MyAvailability) => void }) {
  const queryClient = useQueryClient();
  const first = today();
  const last = addDays(first, VIEW_DAYS - 1);
  const [date, setDate] = useState(first);
  const [start, setStart] = useState("19:00");
  const [end, setEnd] = useState("23:00");

  const [dismiss, setDismiss] = useState(false);
  const idempotency = useIdempotencyKey();
  const create = useMutation({
    mutationFn: (body: { startsAt: string; endsAt: string }) => {
      const path = "/api/v1/availabilities";
      return apiSend("POST", path, body, myAvailabilitySchema, { idempotencyKey: idempotency.keyFor(signatureOf(path, body)) });
    },
    onSettled: (_data, error) => idempotency.settle(error),
    onSuccess: (item) => {
      void queryClient.invalidateQueries({ queryKey: keys.availability.all() });
      if (item) onCreated(item);
      // 「✓ ここ暇にしました」を短く見せてから、出る動きで閉じる（docs/specs/T-56-motion.md「M-03」）
      submit.succeed(() => setDismiss(true));
    },
  });
  const submit = useSubmitState(create.isPending);

  const send = () => {
    const startsAt = localInstant(date, start);
    // 終了が開始以前なら翌日の時刻（例：22:00〜02:00）
    let endsAt = localInstant(date, end);
    if (endsAt <= startsAt) endsAt = localInstant(addDays(date, 1), end);
    create.mutate({ startsAt: new Date(startsAt).toISOString(), endsAt: new Date(endsAt).toISOString() });
  };

  return (
    <BottomSheet title="時間を決めてここ暇にする" label="時間を決めてここ暇にする" onClose={onClose} dismiss={dismiss}>
      <form
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (submit.state === "ready") send();
        }}
      >
        <Field label="日付">
          <input
            type="date"
            className={inputClass}
            value={date}
            min={first}
            max={last}
            onChange={(e) => setDate(e.target.value)}
          />
        </Field>
        <div className="flex items-end gap-2">
          <Field label="開始">
            <input type="time" step={900} className={inputClass} value={start} onChange={(e) => setStart(e.target.value)} />
          </Field>
          <span className="pb-2.5">〜</span>
          <Field label="終了">
            <input type="time" step={900} className={inputClass} value={end} onChange={(e) => setEnd(e.target.value)} />
          </Field>
        </div>
        <Note>終了が開始より前なら、翌日の時刻になります（22:00〜翌02:00）。{formatDate(last)}まで（今日から14日）入れられます。</Note>
        <SubmitButton state={submit.state} variant="lamp" sending="ここ暇にしています…" done="ここ暇にしました" disabled={date === "" || date < first || date > last}>
          ここ暇にする
        </SubmitButton>
      </form>
      {create.isError && (
        <p role="status" className="text-s text-ink-muted">
          {createErrorText(create.error)}
        </p>
      )}
    </BottomSheet>
  );
}
