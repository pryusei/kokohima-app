import { ADMIN_PATH } from "../domain/access";
import { ADMIN_PERIODS, type AdminPeriod } from "../domain/period";
import type { Dashboard, DailyRow, Share } from "../domain/summary";

// 管理画面の HTML（docs/specs/T-118-admin-dashboard.md「画面」）。読むだけの表で、スクリプトは使わない。
// 利用者が入れた文字（表示名）と、D1 の値はすべてエスケープしてから入れる

const ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
export const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ESCAPES[c] ?? c);

const num = (n: number) => n.toLocaleString("en-US");
const pct = (p: number | null) => (p === null ? "—" : `${p.toFixed(1)}%`);
const cell = (s: string | number, cls = "") => `<td${cls ? ` class="${cls}"` : ""}>${typeof s === "number" ? num(s) : escapeHtml(s)}</td>`;
const head = (labels: readonly string[]) => `<thead><tr>${labels.map((l) => `<th scope="col">${escapeHtml(l)}</th>`).join("")}</tr></thead>`;

function table(caption: string, labels: readonly string[], body: string[], foot?: string) {
  const rows = body.length > 0 ? body.join("") : `<tr><td colspan="${labels.length}" class="empty">まだありません</td></tr>`;
  return `<table><caption>${escapeHtml(caption)}</caption>${head(labels)}<tbody>${rows}</tbody>${foot ? `<tfoot>${foot}</tfoot>` : ""}</table>`;
}

const shareRows = (list: readonly Share[]) => list.map((s) => `<tr>${cell(s.key)}${cell(s.n, "n")}${cell(pct(s.share), "n")}</tr>`);

const DAILY_LABELS = [
  "日付",
  "LP閲覧",
  "ガチャ閲覧",
  "ログイン画面",
  "認証開始",
  "成功（新規）",
  "成功（既存）",
  "失敗",
  "登録（LP等）",
  "登録（招待）",
  "登録 計",
  "転換率（登録÷LP閲覧）",
  "利用者の表の新規",
] as const;

const dailyCells = (d: DailyRow) =>
  [
    cell(d.day),
    cell(d.landing, "n"),
    cell(d.gacha, "n"),
    cell(d.loginView, "n"),
    cell(d.authStart, "n"),
    cell(d.okNew, "n"),
    cell(d.okExisting, "n"),
    cell(d.fail, "n"),
    cell(d.signupOther, "n"),
    cell(d.signupHandoff, "n"),
    cell(d.signups, "n"),
    cell(pct(d.conversion), "n"),
    cell(d.usersCreated, "n"),
  ].join("");

const STYLE = `
body{margin:0;background:#f8f7f6;color:#23221e;font:14px/1.6 system-ui,-apple-system,"Hiragino Sans","Noto Sans JP",sans-serif}
main{max-width:1200px;margin:0 auto;padding:24px 16px 48px}
h1{font-size:22px;margin:0 0 4px}h2{font-size:17px;margin:32px 0 8px;border-bottom:1px solid #d6d3d0;padding-bottom:4px}
p.note{color:#6c6961;margin:4px 0}
.cards{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:8px;margin:0;padding:0;list-style:none}
.cards li{background:#fff;border:1px solid #d6d3d0;border-radius:8px;padding:8px 12px}
.cards b{display:block;font-size:22px}
.wrap{overflow-x:auto}
table{border-collapse:collapse;background:#fff;margin:8px 0 16px;min-width:320px}
caption{text-align:left;font-weight:bold;padding:4px 0}
th,td{border:1px solid #d6d3d0;padding:4px 8px;white-space:nowrap}
th{background:#edebe8;font-weight:bold}
td.n{text-align:right;font-variant-numeric:tabular-nums}
td.empty{color:#6c6961}
tfoot td{font-weight:bold;background:#f2f1f0}
form{margin:8px 0}
`;

export function renderDashboard(d: Dashboard & { days: string[] }, period: AdminPeriod, nowLabel: string, nonce: string): string {
  const options = ADMIN_PERIODS.map((p) => `<option value="${p}"${p === period ? " selected" : ""}>${p}日</option>`).join("");
  const range = `${d.days[0] ?? ""} 〜 ${d.days[d.days.length - 1] ?? ""}`;
  const t = d.totals;
  const cards = [
    ["総ユーザー", t.total],
    ["有効", t.active],
    ["退会", t.withdrawn],
    ["友達あり（今）", t.withFriends],
    ["一度でも友達ができた", t.everFriend],
    ...d.windows.map((w) => [`新規（直近${w.label}）`, w.n] as const),
  ]
    .map(([label, n]) => `<li>${escapeHtml(String(label))}<b>${num(Number(n))}</b></li>`)
    .join("");

  const daily = table(
    `日別（${range}。日本時間）`,
    DAILY_LABELS,
    [...d.daily].reverse().map((r) => `<tr>${dailyCells(r)}</tr>`),
    `<tr>${dailyCells(d.dailyTotal)}</tr>`,
  );

  const p = d.providerTotal;
  const providers = table(
    "ログインの方法ごと（期間の合計）",
    ["方法", "認証開始", "成功（新規）", "成功（既存）", "失敗", "失敗率（失敗÷戻ってきた数）"],
    d.providers.map(
      (r) => `<tr>${cell(r.provider)}${cell(r.authStart, "n")}${cell(r.okNew, "n")}${cell(r.okExisting, "n")}${cell(r.fail, "n")}${cell(pct(r.failRate), "n")}</tr>`,
    ),
    `<tr>${cell(p.provider)}${cell(p.authStart, "n")}${cell(p.okNew, "n")}${cell(p.okExisting, "n")}${cell(p.fail, "n")}${cell(pct(p.failRate), "n")}</tr>`,
  );

  const recent = table(
    "直近の登録（新しい順）",
    ["登録（日本時間）", "表示名", "友達", "来た元（signup_src）", "状態"],
    d.recent.map(
      (u) =>
        `<tr>${cell(u.createdAt)}${cell(u.withdrawn ? "（退会）" : (u.displayName ?? "（未設定）"))}${cell(u.friends, "n")}${cell(u.signupSrc ?? "unknown")}${cell(u.withdrawn ? "退会" : "利用中")}</tr>`,
    ),
  );

  return `<!doctype html>
<html lang="ja">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow">
<title>管理 | ここ暇</title>
<style nonce="${nonce}">${STYLE}</style>
</head>
<body>
<main>
<h1>ここ暇 管理（読み取り専用）</h1>
<p class="note">${escapeHtml(nowLabel)} 時点（日本時間）。本番の D1 をそのまま読んだ数です。</p>
<form method="get" action="${ADMIN_PATH}"><label>期間 <select name="days">${options}</select></label> <button type="submit">表示</button></form>

<h2>利用者</h2>
<ul class="cards">${cards}</ul>
<p class="note">「友達あり（今）」は、有効な人のうち、今いる友達（退会した人を除く）が1人以上の人。「一度でも友達ができた」は first_friend_at がある有効な人（2026-12-05 から記録）。新規は退会した人も含む。</p>

<h2>LPファネル（日別）</h2>
<div class="wrap">${daily}</div>
<p class="note">LP閲覧・ガチャ閲覧は landing_daily_counts、ログイン画面〜失敗は login_funnel_daily_counts、登録は signup_daily_counts（LP等＝other、招待＝handoff）。「利用者の表の新規」は users の作成日（突き合わせ用）。ボットと同じ IP の数え過ぎは数えていない。</p>

<h2>流入元（LP閲覧。期間の合計）</h2>
<div class="wrap">${table("来た元（source）", ["来た元", "閲覧", "割合"], shareRows(d.sources))}
${table("「other」のドメイン（上位）", ["ドメイン", "閲覧"], d.hosts.map((h) => `<tr>${cell(h.host || "（上限を超えた分）")}${cell(h.views, "n")}</tr>`))}</div>

<h2>ログインファネル（期間の合計）</h2>
<div class="wrap">${providers}
${table("ログイン画面の来た元（from）", ["from", "表示", "割合"], shareRows(d.loginFrom))}
${table("失敗の理由（callback_fail の detail）", ["方法", "理由", "件数"], d.failDetails.map((f) => `<tr>${cell(f.provider)}${cell(f.detail)}${cell(f.n, "n")}</tr>`))}
${table(
  "ブラウザごと",
  ["ブラウザ", "ログイン画面", "認証開始", "成功", "失敗"],
  d.browsers.map((b) => `<tr>${cell(b.browser)}${cell(b.loginView, "n")}${cell(b.authStart, "n")}${cell(b.ok, "n")}${cell(b.fail, "n")}</tr>`),
)}</div>

<h2>登録の来た元（signup_src）</h2>
<div class="wrap">${table(`期間（${range}）に登録した人`, ["signup_src", "人数", "割合"], shareRows(d.srcInPeriod))}
${table("全期間", ["signup_src", "人数", "割合"], shareRows(d.srcAllTime))}</div>
<p class="note">signup_src は 2026-12-05 から記録（それより前の人は unknown）。退会した人も含む。</p>

<h2>直近の登録</h2>
<div class="wrap">${recent}</div>
</main>
</body>
</html>`;
}
