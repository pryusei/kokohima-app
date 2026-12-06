// KPI「友達がいる新規」のコホート集計を、本番の D1 に読み取りだけで流す（docs/runbooks/kpi-cohort.md、docs/specs/T-100-kpi-cohort-sql.md）。
// 使い方：pnpm --filter api kpi:cohort --from 2026-12-05 --to 2026-12-11 [--query cohort|zero|provider|all] [--now "YYYY-MM-DD HH:MM:SS"] [--print] [--local]
// --print は SQL を出すだけ（流さない）。--local は手元の D1（wrangler dev の保存先）に流す。既定は本番（--remote --env prod）。
// 流すのは SELECT だけ。値は scripts/lib/kpi-cohort.mjs で決めた形だけを通してから SQL に入れる（wrangler の --command は値を別に渡せないため）
import { spawnSync } from "node:child_process";
import { KPI_QUERIES, MEASUREMENT_START, parseKpiArgs, renderKpiSql, startsBeforeMeasurement } from "./lib/kpi-cohort.mjs";

const TITLES = {
  cohort: "1. 登録の日（日本時間）× 来た元：登録・7日以内に友達ができた人・窓が開いている人・率",
  zero: "2. 補助：友達が0人のまま7日たった人の割合（窓が閉じた人だけ）",
  provider: "3. 補助：登録の経路（最初に使ったログイン）ごと",
};

let opts;
try {
  opts = parseKpiArgs(process.argv.slice(2));
} catch (e) {
  console.error(e instanceof Error ? e.message : String(e));
  process.exit(2);
}

const names = opts.query === "all" ? Object.keys(KPI_QUERIES) : [opts.query];
console.log(`期間：${opts.from} 〜 ${opts.to}（日本時間。どちらもその日を含む）／今：${opts.now}／計測の開始日：${MEASUREMENT_START}`);
if (startsBeforeMeasurement(opts.from)) console.log(`注意：${MEASUREMENT_START} より前の登録は、来た元が分からないので unknown に入ります`);

for (const name of names) {
  let sql;
  try {
    sql = renderKpiSql(KPI_QUERIES[name], opts);
  } catch (e) {
    console.error(e instanceof Error ? e.message : String(e));
    process.exit(2);
  }
  console.log(`\n${TITLES[name]}`);
  if (opts.print) {
    console.log(sql);
    continue;
  }
  const target = opts.local ? ["--local"] : ["--remote", "--env", "prod"];
  const res = spawnSync("pnpm", ["exec", "wrangler", "d1", "execute", "DB", ...target, "--json", "--command", sql], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"],
  });
  if (res.status !== 0) {
    console.error(`wrangler が失敗しました（終了コード ${res.status}）`);
    process.exit(res.status ?? 1);
  }
  const out = JSON.parse(res.stdout);
  const result = Array.isArray(out) ? out[0] : out;
  const rows = result?.results ?? [];
  if (rows.length === 0) console.log("（該当なし）");
  else console.table(rows);
  // 読んだ行（rows_read）は本番の D1 だけが返す。期間の登録の数に近いことを確かめる（索引を使っているか）
  if (result?.meta?.rows_read !== undefined) console.log(`読んだ行：${result.meta.rows_read}／時間：${result.meta.duration}ms`);
}
