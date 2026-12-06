// KPI「友達がいる新規」のコホート集計の SQL（docs/specs/T-100-kpi-cohort-sql.md、手順は docs/runbooks/kpi-cohort.md）。
// 文字列だけを扱う純粋な関数（node:fs・child_process を使わない）。実行は scripts/kpi-cohort.mjs、テストは apps/api/test/kpiCohort.test.ts。
// 判定の定義は analytics/domain/friendKpi.ts（T-92 決めたこと6・7）と同じ：窓は [登録, 登録 + 168時間)、コホートは登録の日本時間の日付、退会した人は除く。
// D1 の制約（1文のバインド変数100個・30秒）に当たらないよう、バインド変数は使わず、登録の時刻の範囲（索引 users_created_at）で絞る。
// 日本時間への変換はグループ化の側だけに置く

/** 計測の開始日（日本時間）。T-92（来た元と初めて友達ができた時刻を残す。pryusei/kokohima-app#352）を本番に入れた日。これより前の登録は来た元が分からない */
export const MEASUREMENT_START = "2026-12-05";

/** 1回に集計できる日数の上限（D1 の30秒に余裕を持たせる） */
export const MAX_RANGE_DAYS = 366;

/** 7日（168時間）のミリ秒。friendKpi.ts の KPI_WINDOW_MS と同じ */
export const WINDOW_MS = 604800000;

// 集計の期間と「今」。@FROM@・@TO@ は日本時間の日付（どちらもその日を含む）、@NOW@ は UTC の日時か now
const PARAMS = `WITH p AS (
  SELECT (CAST(strftime('%s', '@FROM@') AS INTEGER) - 32400) * 1000 AS from_ms,
         (CAST(strftime('%s', '@TO@', '+1 day') AS INTEGER) - 32400) * 1000 AS to_ms,
         CAST(strftime('%s', '@NOW@') AS INTEGER) * 1000 AS now_ms
)`;

// 人ごとの判定（friendKpi.ts の reachedFriendWithinWindow・windowClosed と同じ）。
// 「今」より後にできた友達は数えない（--now で過去の時点の数を作り直すとき、その時点で分かっていたことだけにする）
const REACHED = `(u.first_friend_at IS NOT NULL AND u.first_friend_at >= u.created_at AND u.first_friend_at < u.created_at + ${WINDOW_MS} AND u.first_friend_at < p.now_ms)`;
const OPEN = `(p.now_ms < u.created_at + ${WINDOW_MS})`;
// 期間の中の、退会していない人。p を外側に置き（CROSS JOIN）、登録の時刻の範囲で索引を使う
const COHORT_FROM = `FROM p CROSS JOIN users u
WHERE u.withdrawn_at IS NULL AND u.created_at >= p.from_ms AND u.created_at < p.to_ms`;

/**
 * 1. 主の表：登録の日（日本時間）× 来た元ごとの、登録の数・7日以内に友達ができた数・窓がまだ閉じていない数・率。
 * 率は 到達 ÷ 登録（人数ベース）。窓が閉じていない人がいる行は「暫定」（率はその時点の下限）、いなければ「確定」
 */
export const COHORT_SQL = `${PARAMS}
SELECT date(u.created_at / 1000, 'unixepoch', '+9 hours') AS day,
       COALESCE(u.signup_src, 'unknown') AS src,
       COUNT(*) AS signups,
       SUM(${REACHED}) AS reached,
       SUM(NOT ${REACHED} AND ${OPEN}) AS pending,
       ROUND(100.0 * SUM(${REACHED}) / COUNT(*), 1) AS reach_rate,
       CASE WHEN SUM(NOT ${REACHED} AND ${OPEN}) > 0 THEN '暫定' ELSE '確定' END AS status
${COHORT_FROM}
GROUP BY day, src
ORDER BY day, src;`;

/**
 * 2. 補助：友達が0人のまま7日たった人の割合（来た元ごとと、全体）。窓が閉じた人だけを分母にする（閉じていない人は入れない）
 */
export const ZERO_FRIEND_SQL = `${PARAMS},
closed AS (
  SELECT COALESCE(u.signup_src, 'unknown') AS src, ${REACHED} AS reached
  ${COHORT_FROM} AND NOT ${OPEN}
),
by_src AS (SELECT src, COUNT(*) AS closed, SUM(NOT reached) AS zero_after_7d FROM closed GROUP BY src),
total AS (SELECT 'ALL' AS src, SUM(closed) AS closed, SUM(zero_after_7d) AS zero_after_7d FROM by_src)
SELECT src, closed, zero_after_7d, ROUND(100.0 * zero_after_7d / closed, 1) AS zero_rate
FROM (SELECT * FROM by_src UNION ALL SELECT * FROM total WHERE closed IS NOT NULL)
ORDER BY src = 'ALL', src;`;

/**
 * 3. 補助：登録の経路（最初に使ったログイン。google・line・apple）ごとの、主の表と同じ数。
 * 経路は、その人のログインの記録のうち一番古いもの（あとから足したログインでは変わらない）
 */
export const PROVIDER_SQL = `${PARAMS}
SELECT date(u.created_at / 1000, 'unixepoch', '+9 hours') AS day,
       COALESCE((SELECT i.provider FROM user_identities i WHERE i.user_id = u.id ORDER BY i.created_at, i.id LIMIT 1), 'unknown') AS provider,
       COUNT(*) AS signups,
       SUM(${REACHED}) AS reached,
       SUM(NOT ${REACHED} AND ${OPEN}) AS pending,
       ROUND(100.0 * SUM(${REACHED}) / COUNT(*), 1) AS reach_rate,
       CASE WHEN SUM(NOT ${REACHED} AND ${OPEN}) > 0 THEN '暫定' ELSE '確定' END AS status
${COHORT_FROM}
GROUP BY day, provider
ORDER BY day, provider;`;

/** 集計の名前と SQL。CLI の --query と手順書の見出しに使う */
export const KPI_QUERIES = { cohort: COHORT_SQL, zero: ZERO_FRIEND_SQL, provider: PROVIDER_SQL };

const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DATETIME = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2})$/;

/** 暦の上にある日付か（2026-02-30 などを弾く）。UTC の日付として数える */
function dayNumber(text) {
  const m = DATE.exec(text);
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const t = Date.UTC(y, mo - 1, d);
  const back = new Date(t);
  if (back.getUTCFullYear() !== y || back.getUTCMonth() !== mo - 1 || back.getUTCDate() !== d) return null;
  return t / 86400000;
}

/**
 * 期間と「今」を確かめて、SQL の @FROM@・@TO@・@NOW@ を置き換える。値は決めた形だけを通す（SQL に文字を差し込ませない）。
 * from・to は日本時間の日付（YYYY-MM-DD。どちらもその日を含む）。now は "now" か UTC の "YYYY-MM-DD HH:MM:SS"
 */
export function renderKpiSql(template, { from, to, now = "now" }) {
  const a = dayNumber(String(from));
  const b = dayNumber(String(to));
  if (a === null) throw new Error(`--from は YYYY-MM-DD の日付にしてください：${from}`);
  if (b === null) throw new Error(`--to は YYYY-MM-DD の日付にしてください：${to}`);
  if (b < a) throw new Error("--to は --from と同じ日か、それより後にしてください");
  if (b - a + 1 > MAX_RANGE_DAYS) throw new Error(`1回に集計できるのは ${MAX_RANGE_DAYS} 日までです`);
  const n = String(now);
  if (n !== "now" && (!DATETIME.test(n) || dayNumber(n.slice(0, 10)) === null)) {
    throw new Error(`--now は now か UTC の YYYY-MM-DD HH:MM:SS にしてください：${now}`);
  }
  return template.replaceAll("@FROM@", from).replaceAll("@TO@", to).replaceAll("@NOW@", n);
}

/** 期間の始まりが計測の開始日より前か（前の登録は来た元が NULL＝unknown に入る） */
export const startsBeforeMeasurement = (from) => String(from) < MEASUREMENT_START;

/**
 * CLI の引数を読む。--from・--to は必須。--query は cohort・zero・provider・all（既定 all）。
 * --now・--print（実行せずに SQL を出す）・--local（手元の D1）
 */
export function parseKpiArgs(argv) {
  const opts = { query: "all", now: "now", print: false, local: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--print") opts.print = true;
    else if (a === "--local") opts.local = true;
    else if (a === "--from" || a === "--to" || a === "--query" || a === "--now") {
      const v = argv[++i];
      if (v === undefined) throw new Error(`${a} の値がありません`);
      opts[a.slice(2)] = v;
    } else throw new Error(`知らない引数です：${a}`);
  }
  if (!opts.from || !opts.to) throw new Error("--from と --to を指定してください（日本時間の日付。例：--from 2026-12-05 --to 2026-12-11）");
  if (opts.query !== "all" && !(opts.query in KPI_QUERIES)) throw new Error(`--query は all・${Object.keys(KPI_QUERIES).join("・")} のどれかです`);
  return opts;
}
