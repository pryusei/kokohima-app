import { DEFAULT_PRESETS, recurrenceRuleSchema, type PresetName, type RecurrenceRuleDto } from "@kokohima/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { apiSend } from "../api/client";
import { signatureOf, useIdempotencyKeys } from "../api/idempotency";
import { keys } from "../api/keys";
import { useFocusNextRow } from "../ui/focus";
import { BottomSheet } from "../ui/BottomSheet";
import { Button, SendButton } from "../ui/Button";
import { LoadError, Loading, Note } from "../ui/feedback";
import { markCreatedRow, MotionRow, useRowExits } from "../ui/RowMotion";
import { Chip, Field, inputClass } from "../ui/form";
import { asEnd, formatDate, PRESET_LABELS, PRESET_NAMES, rowLabel, slotLabelOf, WEEKDAYS } from "./format";
import { presetsQuery, rulesQuery } from "./queries";
import { createRules, hasGroup, outcomeText, toggleGroup, toggleWeekday, WEEK_ORDER, WEEKDAY_GROUP, weekdaysText, WEEKEND_GROUP } from "./recurrence";

// 「くり返し」のシート（docs/specs/T-55-availability-week-grid.md「振る舞い 4.」。中身は T-03 のくり返し）
// 一覧・削除・外した日を戻す と、追加のフォームを1つのシートの中で切り替える（シートを重ねない）
// 追加は曜日をいくつでも選び、1回の送信で曜日の数だけルールを作る（docs/specs/T-109-recurrence-multi-weekday.md）

/** 「毎週金曜 4限のあと 16:15〜19:00」。名前は作ったときのその行の名前（T-41） */
export function ruleText(rule: RecurrenceRuleDto) {
  const time = `${rule.start}〜${rule.end}`;
  const label = slotLabelOf(rule);
  return `毎週${WEEKDAYS[rule.weekday]}曜 ${label ? `${PRESET_LABELS[label]} ${time}` : time}`;
}

/** 1行のリンクに出す短い要約（「毎週金 4限のあと」「毎週土 19:00〜」） */
export function ruleSummary(rule: RecurrenceRuleDto) {
  const label = slotLabelOf(rule);
  return `毎週${WEEKDAYS[rule.weekday]} ${label ? PRESET_LABELS[label] : `${rule.start}〜`}`;
}

/** 曜日のチップの行（読み上げでは「曜日（いくつでも）」のまとまり） */
function WeekdayChips({ selected, onChange }: { selected: number[]; onChange: (next: number[]) => void }) {
  return (
    <div role="group" aria-labelledby="recurrence-weekdays" className="flex flex-col gap-1">
      <span id="recurrence-weekdays" className="text-xs font-bold text-ink-muted">
        曜日（いくつでも）
      </span>
      <div className="grid grid-cols-7 gap-1">
        {WEEK_ORDER.map((w) => (
          <Chip key={w} fill selected={selected.includes(w)} onClick={() => onChange(toggleWeekday(selected, w))}>
            {WEEKDAYS[w]}
          </Chip>
        ))}
      </div>
      <div className="flex gap-2">
        <Chip selected={hasGroup(selected, WEEKDAY_GROUP)} onClick={() => onChange(toggleGroup(selected, WEEKDAY_GROUP))}>
          平日
        </Chip>
        <Chip selected={hasGroup(selected, WEEKEND_GROUP)} onClick={() => onChange(toggleGroup(selected, WEEKEND_GROUP))}>
          土日
        </Chip>
      </div>
    </div>
  );
}

function AddRecurrenceForm({ onDone }: { onDone: () => void }) {
  const queryClient = useQueryClient();
  // 選択肢は本人の今の各行の名前
  const presets = useQuery(presetsQuery()).data ?? DEFAULT_PRESETS;
  // 曜日はいくつでも選べる（月曜からの並び）。最初は何も選ばない（docs/specs/T-109-recurrence-multi-weekday.md「1.」）
  const [weekdays, setWeekdays] = useState<number[]>([]);
  const [mode, setMode] = useState<PresetName | "custom">("night");
  const [start, setStart] = useState("19:00");
  const [end, setEnd] = useState("23:00");

  // 曜日（送る内容）ごとのキー。通信できなかった・5xx のあとに押し直すと、その曜日は同じキー（T-10）
  const ruleIdempotency = useIdempotencyKeys();
  const create = useMutation({
    mutationFn: () =>
      createRules(weekdays, async (weekday) => {
        const path = "/api/v1/recurrence-rules";
        const body = mode === "custom" ? { weekday, start, end: asEnd(end) } : { weekday, preset: mode };
        const signature = signatureOf(path, body);
        try {
          const rule = await apiSend("POST", path, body, recurrenceRuleSchema, { idempotencyKey: ruleIdempotency.keyFor(signature) });
          ruleIdempotency.settle(signature, null);
          return rule;
        } catch (error) {
          ruleIdempotency.settle(signature, error);
          throw error;
        }
      }),
    onSuccess: (outcome) => {
      // 一覧に戻ったときに、増えた行を開いて一度だけ光らせる（docs/specs/T-56-motion.md「M-10」）
      for (const { rule } of outcome.made) if (rule) markCreatedRow(rule.id);
      if (outcome.made.length > 0) void queryClient.invalidateQueries({ queryKey: keys.availability.all() });
      if (outcome.failed.length === 0) {
        onDone();
        return;
      }
      // 作れた曜日は選ぶのをやめ、作れなかった曜日を選んだまま残す（押し直すと、残りだけを送る）
      const made = new Set(outcome.made.map((m) => m.weekday));
      setWeekdays((current) => current.filter((w) => !made.has(w)));
    },
  });
  const outcome = create.data;
  const time = mode === "custom" ? `${start}〜${end}` : rowLabel(presets, mode);

  return (
    <>
      <Note>毎週の決まった暇な時間。特定の日だけ外すこともできます。</Note>
      <form
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (weekdays.length > 0) create.mutate();
        }}
      >
        <WeekdayChips selected={weekdays} onChange={setWeekdays} />
        <Field label="時間帯">
          <select aria-label="時間帯" className={inputClass} value={mode} onChange={(e) => setMode(e.target.value as PresetName | "custom")}>
            {PRESET_NAMES.map((p) => (
              <option key={p} value={p}>
                {rowLabel(presets, p)}
              </option>
            ))}
            <option value="custom">時刻を指定</option>
          </select>
        </Field>
        {mode === "custom" && (
          <div className="flex items-end gap-2">
            <Field label="開始">
              <input type="time" step={900} className={inputClass} value={start} onChange={(e) => setStart(e.target.value)} />
            </Field>
            <span className="pb-2.5">〜</span>
            <Field label="終了">
              <input type="time" step={900} className={inputClass} value={end} onChange={(e) => setEnd(e.target.value)} />
            </Field>
          </div>
        )}
        <SendButton type="submit" variant="primary" block disabled={weekdays.length === 0} pending={create.isPending}>
          {weekdays.length > 0 ? `毎週 ${weekdaysText(weekdays)}の${time}をここ暇にする` : "曜日を選んでください"}
        </SendButton>
      </form>
      <Button variant="ghost" block onClick={onDone}>
        一覧に戻る
      </Button>
      {outcome && outcome.failed.length > 0 && (
        <p role="status" className="text-s text-ink-muted">
          {outcomeText(outcome)}
        </p>
      )}
    </>
  );
}

const NO_RULES: RecurrenceRuleDto[] = [];
const ruleKey = (rule: RecurrenceRuleDto) => rule.id;

function RuleList({ onAdd }: { onAdd: () => void }) {
  const queryClient = useQueryClient();
  const rules = useQuery(rulesQuery());
  const invalidate = () => queryClient.invalidateQueries({ queryKey: keys.availability.all() });
  // 削除した行は閉じて消え、失敗したら元の場所に開いて戻る（docs/specs/T-56-motion.md「M-10」）
  const exits = useRowExits(rules.data?.items ?? NO_RULES, ruleKey);
  const { leave, restore: restoreRow } = exits;
  const remove = useMutation({
    mutationFn: (id: string) => apiSend("DELETE", `/api/v1/recurrence-rules/${id}`, undefined),
    onMutate: (id) => leave(id),
    onError: (_error, id) => restoreRow(id),
    onSuccess: invalidate,
  });
  const restore = useMutation({
    mutationFn: ({ id, date }: { id: string; date: string }) =>
      apiSend("DELETE", `/api/v1/recurrence-rules/${id}/exceptions/${date}`, undefined),
    onSuccess: invalidate,
  });
  const failed = remove.isError || restore.isError;
  // 「削除」「戻す」の行が消えてフォーカスが外れたら、次の行の同じボタン（なければシートの見出し）へ（docs/specs/T-47-a11y.md「5.」）
  const focusNextRow = useFocusNextRow();

  return (
    <>
      {rules.isPending && <Loading />}
      {rules.isError && <LoadError retry={() => void rules.refetch()} />}
      {rules.data?.items.length === 0 && <Note>まだくり返しはありません。毎週の決まった暇な時間を入れておけます。</Note>}
      {exits.rows.length > 0 && (
        <ul aria-label="くり返し" className="rounded-l border border-line px-4">
          {exits.rows.map((row) => (
            <MotionRow
              key={row.key}
              row={row}
              onHidden={exits.hidden}
              onAppeared={exits.appeared}
              inSheet
              className="flex flex-col gap-1 border-b border-line py-3 group-last:border-b-0"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="tabular-nums">{ruleText(row.item)}</span>
                <SendButton
                  variant="ghost"
                  size="s"
                  data-row-action="remove"
                  onClick={(e) => {
                    focusNextRow(e.currentTarget);
                    remove.mutate(row.item.id);
                  }}
                >
                  削除
                </SendButton>
              </div>
              {row.item.exceptions.map((date) => (
                <div key={date} className="flex items-center justify-between gap-2 text-s text-ink-muted">
                  <span>{formatDate(date)}は外しています</span>
                  <SendButton
                    variant="ghost"
                    size="s"
                    data-row-action="restore"
                    onClick={(e) => {
                      focusNextRow(e.currentTarget);
                      restore.mutate({ id: row.item.id, date });
                    }}
                  >
                    戻す
                  </SendButton>
                </div>
              ))}
            </MotionRow>
          ))}
        </ul>
      )}
      {failed && (
        <p role="status" className="text-s text-ink-muted">
          変更できませんでした。もう一度お試しください。
        </p>
      )}
      <Button block onClick={onAdd}>
        ＋ くり返しを追加する
      </Button>
    </>
  );
}

export function RecurrenceSheet({ onClose }: { onClose: () => void }) {
  const [adding, setAdding] = useState(false);
  return (
    <BottomSheet title={adding ? "くり返しを追加" : "くり返し"} label={adding ? "くり返しを追加" : "くり返し"} onClose={onClose}>
      {adding ? <AddRecurrenceForm onDone={() => setAdding(false)} /> : <RuleList onAdd={() => setAdding(true)} />}
    </BottomSheet>
  );
}
