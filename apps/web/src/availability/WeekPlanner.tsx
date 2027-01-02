import {
  DEFAULT_PRESETS,
  myAvailabilitySchema,
  recurrenceRuleSchema,
  type MyAvailability,
  type PresetName,
  type Presets,
  type RecurrenceRuleDto,
} from "@kokohima/shared";
import type { ZodType } from "zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { lazy, memo, Suspense, useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { ApiError, apiSend } from "../api/client";
import { signatureOf, useIdempotencyKeys } from "../api/idempotency";
import { keys } from "../api/keys";
import { connectionsQuery, freeSlotsQuery } from "../calendar/queries";
import { useFocusNextRow } from "../ui/focus";
import { BottomSheet } from "../ui/BottomSheet";
import { Button, SendButton } from "../ui/Button";
import { LoadError, Note } from "../ui/feedback";
import { Link } from "../ui/Link";
import { useOnline } from "../ui/online";
import { useResultBand, type BandMessage } from "../ui/ResultBand";
import { MotionRow, useRowExits } from "../ui/RowMotion";
import { formatDate, localDateOf, PRESET_NAMES, rowLabel, WEEKDAYS } from "./format";
import { showShareImageEntry } from "./imageExport";
import { mineQuery, presetsQuery, rulesQuery, today as todayOf } from "./queries";
import { ruleErrorReason, weekdayOfDate } from "./recurrence";
import { RecurrenceSheet, ruleSummary } from "./RecurrenceSheet";
import { createErrorText, TimeRangeSheet } from "./TimeRangeSheet";
import {
  cellKey,
  cellLabel,
  cellName,
  cellOf,
  cellState,
  cellText,
  draftItem,
  freeCells,
  hasEnded,
  isPast,
  itemKey,
  itemsByCell,
  itemTime,
  restoreBody,
  WEEK_COUNT,
  weekDates,
  weekRangeText,
  type Cell,
  type CellState,
} from "./week";

// ここ暇タブの週の帯（docs/specs/T-55-availability-week-grid.md「画面」。協議のモックの案A）
// 7日×昼・夕方・夜のマス。押すとすぐ作る・取り消す・この日だけ外す（確認なし）。下に数秒「取り消す」を出す。
// カレンダーと連携していれば、空いているマスに青緑の点（T-06 の空きの候補。予定の中身は出さない）

type MyList = { items: MyAvailability[]; nextCursor: null };

/** 読む前の自分のここ暇（同じ参照を渡して、画像のシートの描き直しを増やさない） */
const NO_ITEMS: MyAvailability[] = [];

// 画像でシェアのシート（docs/specs/T-79-availability-image.md「1.」）。押したときに読む。読めなければシートの中に静かに知らせる
function ShareImageLoadFailed({ onClose }: { onClose: () => void }) {
  return (
    <BottomSheet title="画像でシェア" label="画像でシェア" onClose={onClose}>
      <LoadError retry={() => window.location.reload()} />
    </BottomSheet>
  );
}
const ShareImageSheet = lazy(() =>
  import("./ShareImageSheet").then(
    (m) => ({ default: m.ShareImageSheet }),
    () => ({ default: ShareImageLoadFailed }),
  ),
);

/** 1回の操作。undo は「取り消す」で戻す操作（戻す操作には、さらに「取り消す」を出さない） */
type Change =
  | { kind: "create"; cell: Cell }
  | { kind: "cancel"; cell: Cell; item: MyAvailability; undo?: boolean }
  | { kind: "except"; cell: Cell; item: MyAvailability }
  | { kind: "restore"; cell: Cell; item: MyAvailability }
  | { kind: "unexcept"; cell: Cell; item: MyAvailability };

/** 「毎週この時間にする」と、その「取り消す」。item はマスを押して作った手動の枠 */
type WeeklyChange =
  | { kind: "weekly"; cell: Cell; item: MyAvailability }
  | { kind: "unweekly"; cell: Cell; rule: RecurrenceRuleDto; item: MyAvailability; replaced: boolean };
/** replaced：手動の枠を消せた。restored：取り消しで作り直した手動の枠 */
type WeeklyResult = { rule: RecurrenceRuleDto; replaced: boolean; restored: MyAvailability | null };

const FAILED_TEXT = "変更できませんでした。もう一度お試しください。";

/** マスの操作の useMutation の目印。送っている操作が残っている間は、読み直さない */
const WEEK_CHANGE_KEY = ["availability", "week-change"] as const;

function useWeekChanges(date: string, presets: Presets, showToast: (m: BandMessage) => void) {
  const queryClient = useQueryClient();
  const mineKey = keys.availability.mine(date);
  // マスごと（送る内容ごと）のキー。続けて別のマスを押しても、5xx のあとの送り直しは同じキー（T-10）
  const idempotency = useIdempotencyKeys();
  const [pending, setPending] = useState<ReadonlySet<string>>(new Set());
  const [lastCreated, setLastCreated] = useState<string | null>(null);
  const mark = (cell: Cell, on: boolean) =>
    setPending((prev) => {
      const next = new Set(prev);
      if (on) next.add(cellKey(cell.date, cell.preset));
      else next.delete(cellKey(cell.date, cell.preset));
      return next;
    });

  const send = async <T,>(path: string, body: unknown, schema: ZodType<T>) => {
    const signature = signatureOf(path, body);
    try {
      const created = await apiSend("POST", path, body, schema, { idempotencyKey: idempotency.keyFor(signature) });
      idempotency.settle(signature, null);
      return created;
    } catch (error) {
      idempotency.settle(signature, error);
      throw error;
    }
  };
  const post = (body: unknown) => send("/api/v1/availabilities", body, myAvailabilitySchema);
  /** 送っている操作がこれだけのときに読み直す（ほかのマスの変更より前の一覧で、楽観的更新を上書きしないように） */
  const settled = (cell: Cell) => {
    mark(cell, false);
    if (queryClient.isMutating({ mutationKey: WEEK_CHANGE_KEY }) <= 1) void queryClient.invalidateQueries({ queryKey: keys.availability.all() });
  };

  const change = useMutation({
    mutationKey: WEEK_CHANGE_KEY,
    mutationFn: async (c: Change): Promise<MyAvailability | undefined> => {
      switch (c.kind) {
        case "create":
          return post({ date: c.cell.date, preset: c.cell.preset });
        case "restore":
          return post(restoreBody(c.item, presets));
        case "cancel":
          await apiSend("DELETE", `/api/v1/availabilities/${c.item.id}`, undefined);
          return undefined;
        case "except":
          await apiSend("POST", `/api/v1/recurrence-rules/${c.item.id}/exceptions`, { date: c.item.date });
          return undefined;
        case "unexcept":
          await apiSend("DELETE", `/api/v1/recurrence-rules/${c.item.id}/exceptions/${c.item.date}`, undefined);
          return undefined;
      }
    },
    // 楽観的更新（data-fetching スキル）：押したらすぐ変え、失敗したらその操作の分だけ戻す。
    // 一覧ごとのスナップショットに戻すと、続けて押したほかのマスの変更や、応答で置き換えた本物の枠まで巻き戻るため
    onMutate: async (c) => {
      mark(c.cell, true);
      await queryClient.cancelQueries({ queryKey: mineKey });
      const added = c.kind === "create" ? draftItem(presets, c.cell) : c.kind === "restore" || c.kind === "unexcept" ? c.item : null;
      const removed = c.kind === "cancel" || c.kind === "except" ? c.item : null;
      let index = -1;
      queryClient.setQueryData<MyList>(mineKey, (list) => {
        if (!list) return list;
        if (added) return { ...list, items: [...list.items, added] };
        if (!removed) return list;
        index = list.items.findIndex((i) => itemKey(i) === itemKey(removed));
        return { ...list, items: list.items.filter((i) => itemKey(i) !== itemKey(removed)) };
      });
      setLastCreated(c.kind === "create" ? cellKey(c.cell.date, c.cell.preset) : null);
      return { added, removed, index };
    },
    onError: (error, c, context) => {
      if (context) {
        queryClient.setQueryData<MyList>(mineKey, (list) => {
          if (!list) return list;
          if (context.added) {
            const key = itemKey(context.added);
            return { ...list, items: list.items.filter((i) => itemKey(i) !== key) };
          }
          const back = context.removed;
          if (!back || list.items.some((i) => itemKey(i) === itemKey(back))) return list;
          const items = [...list.items];
          items.splice(context.index < 0 ? items.length : Math.min(context.index, items.length), 0, back);
          return { ...list, items };
        });
      }
      showToast({ text: c.kind === "create" || c.kind === "restore" ? createErrorText(error) : FAILED_TEXT });
    },
    onSuccess: (result, c, context) => {
      // 仮の枠を、応答の本物（id つき）に置き換える。読み直しが終わる前に押されても、正しい id で送れるように
      if (result && context?.added) {
        const replaced = itemKey(context.added);
        queryClient.setQueryData<MyList>(mineKey, (list) => list && { ...list, items: list.items.map((i) => (itemKey(i) === replaced ? result : i)) });
      }
      const label = cellLabel(c.cell, presets);
      switch (c.kind) {
        case "create":
          if (result)
            showToast({
              text: `${label}をここ暇にしました`,
              undo: () => change.mutate({ kind: "cancel", cell: c.cell, item: result, undo: true }),
              // 押したマスと同じ曜日・時間帯で、毎週のくり返しにする（docs/specs/T-109-recurrence-multi-weekday.md「2.」）
              action: { label: "毎週この時間にする", run: () => weekly.mutate({ kind: "weekly", cell: c.cell, item: result }) },
            });
          return;
        case "cancel":
          if (c.undo) showToast({ text: "元に戻しました" });
          // 終わりが過ぎた枠は作り直せない（T-03 で400）ので、「取り消す」を出さない
          else if (hasEnded(c.item)) showToast({ text: `${label}のここ暇を取り消しました` });
          else showToast({ text: `${label}のここ暇を取り消しました`, undo: () => change.mutate({ kind: "restore", cell: c.cell, item: c.item }) });
          return;
        case "except":
          showToast({ text: `${label}だけ外しました（毎週はそのまま）`, undo: () => change.mutate({ kind: "unexcept", cell: c.cell, item: c.item }) });
          return;
        case "restore":
        case "unexcept":
          showToast({ text: "元に戻しました" });
          return;
      }
    },
    onSettled: (_data, _error, c) => settled(c.cell),
  });

  // 「毎週この時間にする」と、その「取り消す」（docs/specs/T-109-recurrence-multi-weekday.md「2.」）。
  // くり返しを作れたら、その日の手動の枠を消して、同じマスに2つ並べない。取り消すと、くり返しを消して手動の枠を作り直す
  const weekly = useMutation({
    mutationKey: WEEK_CHANGE_KEY,
    mutationFn: async (c: WeeklyChange): Promise<WeeklyResult> => {
      if (c.kind === "weekly") {
        const rule = await send("/api/v1/recurrence-rules", { weekday: weekdayOfDate(c.cell.date), preset: c.cell.preset }, recurrenceRuleSchema);
        if (!rule) throw new Error("no rule");
        // 手動の枠を消せなくても、くり返しは作れている（マスは読み直しで「2つ」になる。取り消すときは作り直さない）
        const replaced = await apiSend("DELETE", `/api/v1/availabilities/${c.item.id}`, undefined).then(
          () => true,
          () => false,
        );
        return { rule, replaced, restored: null };
      }
      await apiSend("DELETE", `/api/v1/recurrence-rules/${c.rule.id}`, undefined);
      // 終わりが過ぎた枠は作り直せない（T-03 で400）
      const restored = c.replaced && !hasEnded(c.item) ? (await post(restoreBody(c.item, presets))) ?? null : null;
      return { rule: c.rule, replaced: c.replaced, restored };
    },
    onMutate: (c) => mark(c.cell, true),
    onError: (error, c) => showToast({ text: c.kind === "weekly" ? `毎週にできませんでした。${ruleErrorReason(error)}` : FAILED_TEXT }),
    onSuccess: ({ rule, replaced, restored }, c) => {
      // 読み直しが終わる前にマスを押しても、正しい id で送れるように、一覧をすぐ直す
      queryClient.setQueryData<MyList>(mineKey, (list) => {
        if (!list) return list;
        if (c.kind === "weekly") {
          if (!replaced) return list;
          const key = itemKey(c.item);
          const repeated: MyAvailability = { ...c.item, source: "recurrence", id: rule.id, date: c.cell.date, label: rule.label, presetLabel: rule.presetLabel };
          return { ...list, items: list.items.map((i) => (itemKey(i) === key ? repeated : i)) };
        }
        const items = list.items.filter((i) => !(i.source === "recurrence" && i.id === rule.id));
        return { ...list, items: restored ? [...items, restored] : items };
      });
      if (c.kind === "unweekly") {
        showToast({ text: "元に戻しました" });
        return;
      }
      showToast({
        text: `毎週${WEEKDAYS[rule.weekday]}曜 ${rowLabel(presets, c.cell.preset)}をここ暇にしました`,
        undo: () => weekly.mutate({ kind: "unweekly", cell: c.cell, rule, item: c.item, replaced }),
      });
    },
    onSettled: (_data, _error, c) => settled(c.cell),
  });

  return { change, pending, lastCreated };
}

function Legend({ calendar }: { calendar: boolean }) {
  const swatch = "inline-block size-3 rounded-s border border-lamp-line bg-lamp-soft align-[-2px]";
  // 見た目の手がかり。読み上げでは各マスの名前に状態を入れているので、ここは読ませない
  return (
    <p aria-hidden="true" className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-ink-muted">
      <span className="flex items-center gap-1">
        <span className={swatch} />
        ここ暇
      </span>
      <span className="flex items-center gap-1">
        <span className={`${swatch} border-dashed`} />
        くり返し
      </span>
      {calendar && (
        <span className="flex items-center gap-1">
          <span className="inline-block size-1.5 rounded-full bg-meet" />
          カレンダーの空き
        </span>
      )}
    </p>
  );
}

const CELL_LOOK: Record<CellState["kind"], string> = {
  empty: "border-line bg-surface text-ink",
  past: "border-transparent bg-surface-sunken text-ink-disabled",
  one: "border-lamp-line bg-lamp-soft font-bold text-ink",
  many: "border-lamp-line bg-lamp-soft font-bold text-ink",
};

const CellButton = memo(function CellButton({
  cell,
  state,
  presets,
  busy,
  ready,
  pop,
  onPress,
}: {
  cell: Cell;
  state: CellState;
  presets: Presets;
  busy: boolean;
  ready: boolean;
  pop: boolean;
  onPress: (cell: Cell, state: CellState) => void;
}) {
  const online = useOnline();
  const recurring =
    (state.kind === "one" && state.item.source === "recurrence") || (state.kind === "many" && state.items.every((i) => i.source === "recurrence"));
  const on = state.kind === "one" || state.kind === "many";
  // 過ぎた空きのマスと、読み込み前・オフラインのマスは押せない。送っている間のマスは、フォーカスを失わないよう aria-disabled にする
  const disabled = state.kind === "past" || !ready || !online;
  return (
    <button
      type="button"
      aria-label={cellName(cell, state, presets)}
      aria-pressed={state.kind === "past" ? undefined : on}
      aria-disabled={busy || undefined}
      disabled={disabled}
      onClick={() => {
        if (!busy) onPress(cell, state);
      }}
      className={`relative grid h-12 w-full place-items-center rounded-m border text-xs tabular-nums ${CELL_LOOK[state.kind]} ${
        recurring ? "border-dashed" : ""
      } ${pop && on ? "motion-safe:animate-kh-pop" : ""}`}
    >
      <span aria-hidden="true">{cellText(cell, state, presets)}</span>
      {state.kind === "empty" && state.free && <span aria-hidden="true" className="absolute top-1.5 right-1.5 size-1.5 rounded-full bg-meet" />}
    </button>
  );
});

/** マスに2つ以上のここ暇があるとき、1つずつ選んで取り消す・外すシート */
function CellSheet({
  cell,
  items,
  presets,
  onChange,
  onClose,
}: {
  cell: Cell;
  items: MyAvailability[];
  presets: Presets;
  onChange: (c: Change, options?: { onError?: () => void }) => void;
  onClose: () => void;
}) {
  // 取り消した・外した行は閉じて消え、送れずに戻ったら元の場所に開いて戻る（docs/specs/T-56-motion.md「M-10」）
  const exits = useRowExits(items, itemKey);
  // 押した行が閉じてフォーカスが外れたら、次の行の同じボタン（なければシートの見出し）へ（docs/specs/T-47-a11y.md「5.」）
  const focusNextRow = useFocusNextRow();
  return (
    <BottomSheet title={cellLabel(cell, presets)} label={cellLabel(cell, presets)} onClose={onClose}>
      <ul aria-label="このマスのここ暇" className="rounded-l border border-line px-4">
        {exits.rows.map((row) => {
          const item = row.item;
          return (
            <MotionRow
              key={row.key}
              row={row}
              onHidden={exits.hidden}
              onAppeared={exits.appeared}
              inSheet
              className="flex items-center justify-between gap-2 border-b border-line py-3 group-last:border-b-0"
            >
              <span className="tabular-nums">
                {itemTime(item)}
                {item.source === "recurrence" && <span className="ml-2 text-xs text-ink-muted">くり返し</span>}
              </span>
              <SendButton
                variant="ghost"
                size="s"
                data-row-action="remove"
                onClick={(e) => {
                  focusNextRow(e.currentTarget);
                  exits.leave(row.key);
                  onChange(item.source === "manual" ? { kind: "cancel", cell, item } : { kind: "except", cell, item }, {
                    onError: () => exits.restore(row.key),
                  });
                }}
              >
                {item.source === "manual" ? "取り消す" : "この日だけ外す"}
              </SendButton>
            </MotionRow>
          );
        })}
      </ul>
    </BottomSheet>
  );
}

const WeekGrid = memo(function WeekGrid({
  dates,
  today,
  presets,
  cells,
  free,
  ready,
  pending,
  lastCreated,
  onPress,
}: {
  dates: string[];
  today: string;
  presets: Presets;
  cells: Map<string, MyAvailability[]>;
  free: Set<string>;
  ready: boolean;
  pending: ReadonlySet<string>;
  lastCreated: string | null;
  onPress: (cell: Cell, state: CellState) => void;
}) {
  // 時計は表の中だけで進める（1分ごとに画面全体を描き直さない）。マスの状態は、変わったときだけ作り直す
  const now = useNow();
  const rows = useMemo(
    () =>
      PRESET_NAMES.map((preset) =>
        dates.map((date) => {
          const cell: Cell = { date, preset };
          const key = cellKey(date, preset);
          return { key, cell, state: cellState(cells.get(key), free.has(key), isPast(presets, cell, now)) };
        }),
      ),
    [dates, cells, free, presets, now],
  );
  return (
    // マスの間は4px。表の外側の隙間を負の余白で打ち消して、左右の端を中身の幅にそろえる
    <table className="-mx-1 w-[calc(100%+0.5rem)] table-fixed border-separate border-spacing-1">
      <caption className="sr-only">ここ暇の週の帯。押すとここ暇になります</caption>
      <thead>
        <tr>
          <th scope="col" className="w-12">
            <span className="sr-only">時間帯</span>
          </th>
          {dates.map((date) => {
            const isToday = date === today;
            const day = Number(date.slice(8, 10));
            const weekday = WEEKDAYS[new Date(`${date}T00:00:00Z`).getUTCDay()];
            return (
              <th key={date} scope="col" className="pb-0.5 text-center text-xs font-normal text-ink-muted">
                <span className="sr-only">{isToday ? `今日 ${formatDate(date)}` : formatDate(date)}</span>
                <span aria-hidden="true" className="flex flex-col items-center leading-tight">
                  {isToday ? "今日" : weekday}
                  <span
                    className={`mt-0.5 grid h-6 min-w-6 place-items-center rounded-full px-1 text-m font-bold tabular-nums ${
                      isToday ? "bg-ink text-surface" : "text-ink"
                    }`}
                  >
                    {day}
                  </span>
                </span>
              </th>
            );
          })}
        </tr>
      </thead>
      <tbody>
        {PRESET_NAMES.map((preset: PresetName, row) => (
          <tr key={preset}>
            <th scope="row" className="text-left text-xs font-normal text-ink-muted">
              {/* 本人の今の名前。3文字以上（「4限のあと」「バイトのあと」）は小さくして2行に折り返し、見出しの幅を変えない（T-41） */}
              <span className={`block font-bold leading-tight text-ink ${rowLabel(presets, preset).length > 2 ? "text-xs" : "text-s"}`}>
                {rowLabel(presets, preset)}
              </span>
              {/* 名前の下に開始と終了の2行。それぞれ折り返さない（docs/specs/T-67-first-time-copy.md「2.」） */}
              <span aria-hidden="true" className="block whitespace-nowrap tabular-nums">
                {presets[preset].start}
              </span>
              <span aria-hidden="true" className="block whitespace-nowrap tabular-nums">
                〜{presets[preset].end}
              </span>
              <span className="sr-only">
                {presets[preset].start}〜{presets[preset].end}
              </span>
            </th>
            {rows[row]?.map(({ key, cell, state }) => (
              <td key={key} className="p-0">
                <CellButton
                  cell={cell}
                  state={state}
                  presets={presets}
                  busy={pending.has(key)}
                  ready={ready}
                  pop={lastCreated === key}
                  onPress={onPress}
                />
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
});

/** 1行のリンク（押すとシートを開く） */
function RowLink({ children, aside, onClick }: { children: ReactNode; aside: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex min-h-11 w-full items-center justify-between gap-2 rounded-l bg-surface px-4 py-2 text-left shadow-card"
    >
      <span className="min-w-0">{children}</span>
      <span className="shrink-0 text-s text-ink-muted">{aside} ›</span>
    </button>
  );
}

/** カレンダーの空き（T-06）。連携していて読めたときだけ点を出す。予定の中身は受け取らない */
function useCalendarFree(date: string) {
  const connections = useQuery(connectionsQuery());
  const status = connections.data?.google.status;
  const slots = useQuery({ ...freeSlotsQuery(date), enabled: status === "connected" });
  const reauth = status === "needs_reauth" || slots.data?.status === "needs_reauth";
  const unavailable = slots.data?.status === "unavailable";
  // 回数の上限（429。T-10）は、点を出さずに静かに待ってもらう（取り直さない。freeSlotsQuery の retry）
  const rateLimited = slots.error instanceof ApiError && slots.error.status === 429;
  const free = useMemo(() => freeCells(slots.data?.status === "ok" ? slots.data.items : []), [slots.data]);
  return {
    rateLimited,
    connected: status === "connected" && !reauth,
    free,
    reauth,
    unavailable,
  };
}

/** 今の時刻。1分ごとに進め、過ぎた時間帯のマスを押せなくする */
function useNow() {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

type Open = { kind: "time" } | { kind: "rule" } | { kind: "image" } | { kind: "cell"; cell: Cell } | null;

export function WeekPlanner() {
  // 日付は開いたときに決める（日をまたいで開いたままでも、読み込みのキーがずれないように）
  const [today] = useState(todayOf);
  const [week, setWeek] = useState(0);
  const [open, setOpen] = useState<Open>(null);
  // 結果の一文と「取り消す」は、アプリに1つの結果の帯に出す（シートを開いているときもシートの上。docs/specs/T-56-motion.md「M-09」）
  const showToast = useResultBand();
  // アプリ（WKWebView）でファイルの共有を使えなければ、画像でシェアを出さない（T-79「5.」）
  const [imageEntry] = useState(showShareImageEntry);

  // プリセットが読めるまではマスを押せない（時刻・過ぎた時間帯・どのマスに入るかが、プリセットで決まるため）
  const presetsResult = useQuery(presetsQuery());
  const presets = presetsResult.data ?? DEFAULT_PRESETS;
  const mine = useQuery(mineQuery(today));
  const rules = useQuery(rulesQuery());
  const calendar = useCalendarFree(today);
  const { change, pending, lastCreated } = useWeekChanges(today, presets, showToast);

  const dates = useMemo(() => weekDates(today, week), [today, week]);
  const mineItems = mine.data?.items;
  const cells = useMemo(() => itemsByCell(mineItems ?? [], presets, today), [mineItems, presets, today]);
  const ruleItems = rules.data?.items ?? [];
  const ready = mine.isSuccess && presetsResult.isSuccess;
  // 自分のここ暇が1つもない（今日から14日の中に枠もくり返しもない）ときだけ、押すと何が起きるかを1行出す（docs/specs/T-67-first-time-copy.md「2.」）
  const firstTime = mine.isSuccess && rules.isSuccess && (mineItems ?? []).length === 0 && ruleItems.length === 0;

  const { mutate } = change;
  const press = useCallback(
    (cell: Cell, state: CellState) => {
      if (state.kind === "empty") mutate({ kind: "create", cell });
      else if (state.kind === "one") mutate(state.item.source === "manual" ? { kind: "cancel", cell, item: state.item } : { kind: "except", cell, item: state.item });
      else if (state.kind === "many") setOpen({ kind: "cell", cell });
    },
    [mutate],
  );
  const openCell = open?.kind === "cell" ? open.cell : null;
  const openCellItems = openCell ? cells.get(cellKey(openCell.date, openCell.preset)) ?? [] : [];
  const cellSheetShown = openCell !== null && openCellItems.length > 0;
  // シートの枠を全部取り消したら閉じる（開いたままにすると、そのマスに枠が戻ったときに勝手に開き直る）。
  // 描画の中で状態を直す（React の「props の変化に合わせて状態を調整する」書き方。effect にすると1回余計に描く）
  if (openCell !== null && openCellItems.length === 0) setOpen(null);
  const loadFailed = mine.isError || presetsResult.isError;

  return (
    <section aria-labelledby="week-title" className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        <h2 id="week-title" className="text-m font-bold tabular-nums">
          <span className="sr-only">自分のここ暇</span> {weekRangeText(dates)}
        </h2>
        <div className="flex">
          {/* 端の週では aria-disabled（disabled にすると、押した直後にフォーカスが body に落ちる） */}
          <Button variant="ghost" className="min-w-11" aria-label="前の7日" aria-disabled={week === 0 || undefined} onClick={() => setWeek((w) => Math.max(0, w - 1))}>
            ‹
          </Button>
          <Button
            variant="ghost"
            aria-disabled={week === WEEK_COUNT - 1 || undefined}
            onClick={() => setWeek((w) => Math.min(WEEK_COUNT - 1, w + 1))}
          >
            次の7日 ›
          </Button>
        </div>
      </div>
      {loadFailed && (
        <LoadError
          retry={() => {
            if (mine.isError) void mine.refetch();
            if (presetsResult.isError) void presetsResult.refetch();
          }}
        />
      )}
      {firstTime && <p className="text-s text-ink-muted">空いている枠を押すと、見せている友達に『誘っていいよ』と出ます</p>}
      <WeekGrid
        dates={dates}
        today={today}
        presets={presets}
        cells={cells}
        free={calendar.free}
        ready={ready}
        pending={pending}
        lastCreated={lastCreated}
        onPress={press}
      />
      <div className="flex items-center justify-between gap-2">
        <Legend calendar={calendar.connected} />
        {imageEntry && (
          <Button variant="ghost" className="shrink-0" disabled={!ready} onClick={() => setOpen({ kind: "image" })}>
            画像でシェア
          </Button>
        )}
      </div>
      {calendar.reauth && (
        <Note>
          カレンダーの連携が切れています。
          <Link to="/settings/calendar" className="text-link underline">
            設定
          </Link>
          からもう一度連携すると、カレンダーの空きに点が付きます
        </Note>
      )}
      {calendar.unavailable && <Note>カレンダーを読み込めませんでした</Note>}
      {calendar.rateLimited && <Note>カレンダーの空きは、少し待ってからもう一度開くと出ます</Note>}
      <div className="mt-2 flex flex-col gap-2">
        <RowLink aside="開始・終了" onClick={() => setOpen({ kind: "time" })}>
          時間を決めてここ暇にする
        </RowLink>
        <RowLink aside={ruleItems.length > 0 ? `${ruleItems.length}つ` : "なし"} onClick={() => setOpen({ kind: "rule" })}>
          くり返し
          {ruleItems[0] && <span className="ml-3 font-bold">{ruleSummary(ruleItems[0])}</span>}
        </RowLink>
      </div>
      {open?.kind === "time" && (
        <TimeRangeSheet
          onClose={() => setOpen(null)}
          onCreated={(item) =>
            showToast({
              text: `${formatDate(localDateOf(item.startsAt))} ${itemTime(item)}を入れました`,
              undo: () => change.mutate({ kind: "cancel", cell: cellOf(item, presets, today), item, undo: true }),
            })
          }
        />
      )}
      {open?.kind === "rule" && <RecurrenceSheet onClose={() => setOpen(null)} />}
      {open?.kind === "image" && (
        <Suspense fallback={null}>
          <ShareImageSheet dates={dates} today={today} presets={presets} items={mineItems ?? NO_ITEMS} onClose={() => setOpen(null)} />
        </Suspense>
      )}
      {openCell && cellSheetShown && (
        <CellSheet
          cell={openCell}
          items={openCellItems}
          presets={presets}
          onChange={mutate}
          onClose={() => setOpen(null)}
        />
      )}
    </section>
  );
}

