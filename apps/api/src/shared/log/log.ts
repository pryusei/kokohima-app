import {
  APP_VERSION_PATTERN,
  ERROR_NAME_PATTERN,
  LABEL_PATTERN,
  LOG_EVENTS,
  UUID_PATTERN,
  type EventSpec,
  type FieldSpec,
  type LevelSpec,
  type LogEventName,
  type LogFields,
  type LogLevel,
} from "./events";

// API のログを出す、ただ1つの関数（docs/specs/T-64-log-allowlist.md「1.」「2.」）。
// apps/api/src で console を使ってよいのは、このファイルだけ（eslint.config.js の no-restricted-globals）。
// 許可リスト（events.ts）にない event・項目・型の合わない値は落とす。例外は投げない（ログのせいで処理を止めない）

const UNKNOWN_EVENT_LINE = JSON.stringify({ event: "log_event_unknown" });
const FAILED_LINE = JSON.stringify({ event: "log_failed" });

/** 落とす印 */
const REJECT = Symbol("reject");

const isCount = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;

/** 値を型で確かめる。合えば出す値、合わなければ REJECT */
function check(spec: FieldSpec, value: unknown): unknown {
  if (value === null) return spec.nullable ? null : REJECT;
  switch (spec.type) {
    case "uuid":
      return typeof value === "string" && UUID_PATTERN.test(value) ? value : REJECT;
    case "enum":
      return typeof value === "string" && spec.values.includes(value) ? value : REJECT;
    case "count":
      return isCount(value) ? value : REJECT;
    case "httpStatus":
      // 0 は送る前に断ったとき（notification/infra/push.ts の宛先の検証）
      return typeof value === "number" && Number.isInteger(value) && (value === 0 || (value >= 100 && value <= 599))
        ? value
        : REJECT;
    case "errorName":
      // 合わない名前は落とさずに unknown にする（今の `e instanceof Error ? e.name : "unknown"` と同じ）
      return typeof value === "string" && ERROR_NAME_PATTERN.test(value) ? value : "unknown";
    case "label":
      return typeof value === "string" && LABEL_PATTERN.test(value) ? value : REJECT;
    case "appVersion":
      return typeof value === "string" && APP_VERSION_PATTERN.test(value) ? value : REJECT;
    case "enumCounts": {
      if (typeof value !== "object" || Array.isArray(value)) return REJECT;
      const out: Record<string, number> = {};
      for (const [k, v] of Object.entries(value)) {
        if (!spec.keys.includes(k) || !isCount(v)) return REJECT;
        out[k] = v;
      }
      return out;
    }
  }
}

function levelOf(level: LevelSpec, out: Record<string, unknown>): LogLevel {
  if (typeof level === "string") return level;
  const v = out[level.byField];
  return (typeof v === "string" && Object.hasOwn(level.values, v) ? level.values[v] : undefined) ?? level.otherwise;
}

/** 1行の JSON と重さを作る。event を先頭に、許可リストの順で並べ、落とした数を rejectedFields で末尾に足す */
function format(event: string, fields: unknown): { level: LogLevel; line: string } {
  if (typeof event !== "string" || !Object.hasOwn(LOG_EVENTS, event)) return { level: "warn", line: UNKNOWN_EVENT_LINE };
  const spec: EventSpec = LOG_EVENTS[event as LogEventName];
  const input = (typeof fields === "object" && fields !== null ? fields : {}) as Record<string, unknown>;
  const out: Record<string, unknown> = { event };
  let rejected = 0;
  for (const key of Object.keys(input)) {
    if (!Object.hasOwn(spec.fields, key) && input[key] !== undefined) rejected++;
  }
  for (const [key, fieldSpec] of Object.entries(spec.fields)) {
    if (!Object.hasOwn(input, key)) continue;
    const value = input[key];
    if (value === undefined) continue;
    const checked = check(fieldSpec, value);
    if (checked === REJECT) rejected++;
    else out[key] = checked;
  }
  if (rejected > 0) out.rejectedFields = rejected;
  return { level: levelOf(spec.level, out), line: JSON.stringify(out) };
}

/** 項目がない・すべて省ける event は、第2引数を省ける */
type FieldsArg<E extends LogEventName> = object extends LogFields<E> ? [fields?: LogFields<E>] : [fields: LogFields<E>];

/**
 * ログを1行出す。`logEvent("login_failed", { provider, reason })`。
 * 重さは event ごとに許可リストで決まる（呼ぶ側では選ばない）
 */
export function logEvent<E extends LogEventName>(event: E, ...[fields]: FieldsArg<E>): void {
  let level: LogLevel;
  let line: string;
  try {
    ({ level, line } = format(event, fields));
  } catch {
    // 読むと例外を投げる値など。event の名前も項目も出さない
    level = "warn";
    line = FAILED_LINE;
  }
  try {
    console[level](line);
  } catch {
    // ログを出せなくても処理は止めない
  }
}
