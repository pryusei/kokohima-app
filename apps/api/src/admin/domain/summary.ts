import { jstDateTime, percent } from "./period";

// 管理画面の数をまとめる（docs/specs/T-118-admin-dashboard.md「振る舞い」）。純粋な関数だけ。
// D1 から読んだ行（infra/queries.ts）を、画面の表の形にする。数は足し合わせるだけで、推定や補正はしない

export type UserTotals = { total: number; active: number; withdrawn: number; withFriends: number; everFriend: number };
export type DayCount = { day: string; n: number };
export type LandingRow = { day: string; page: string; views: number };
export type SourceRow = { source: string; views: number };
export type HostRow = { host: string; views: number };
export type FunnelRow = { day: string; step: string; provider: string; detail: string; browser: string; count: number };
export type SignupCountRow = { day: string; route: string; signups: number };
export type SrcRow = { src: string; n: number };
export type RecentUser = { createdAt: number; displayName: string | null; friends: number; signupSrc: string | null; withdrawn: number };

export type DashboardRows = {
  totals: UserTotals;
  windows: number[];
  landing: LandingRow[];
  sources: SourceRow[];
  hosts: HostRow[];
  funnel: FunnelRow[];
  signupCounts: SignupCountRow[];
  usersByDay: DayCount[];
  srcInPeriod: SrcRow[];
  srcAllTime: SrcRow[];
  recent: RecentUser[];
};


export type DailyRow = {
  day: string;
  landing: number;
  gacha: number;
  loginView: number;
  authStart: number;
  okNew: number;
  okExisting: number;
  fail: number;
  signupOther: number;
  signupHandoff: number;
  signups: number;
  /** 利用者の表で、その日（日本時間）に作られた人の数（退会した人を含む） */
  usersCreated: number;
  /** 登録の数（signup_daily_counts の全経路）÷ 紹介のページを開いた数 */
  conversion: number | null;
};

export type ProviderRow = { provider: string; authStart: number; okNew: number; okExisting: number; fail: number; failRate: number | null };
export type BrowserRow = { browser: string; loginView: number; authStart: number; ok: number; fail: number };
export type Share = { key: string; n: number; share: number | null };

export type Dashboard = {
  totals: UserTotals;
  windows: { label: string; n: number }[];
  daily: DailyRow[];
  dailyTotal: DailyRow;
  sources: Share[];
  hosts: HostRow[];
  providers: ProviderRow[];
  providerTotal: ProviderRow;
  loginFrom: Share[];
  failDetails: { provider: string; detail: string; n: number }[];
  browsers: BrowserRow[];
  srcInPeriod: Share[];
  srcAllTime: Share[];
  recent: { createdAt: string; displayName: string | null; friends: number; signupSrc: string | null; withdrawn: boolean }[];
};

const emptyDay = (day: string): DailyRow => ({
  day,
  landing: 0,
  gacha: 0,
  loginView: 0,
  authStart: 0,
  okNew: 0,
  okExisting: 0,
  fail: 0,
  signupOther: 0,
  signupHandoff: 0,
  signups: 0,
  usersCreated: 0,
  conversion: null,
});

const SUMMED: readonly (keyof DailyRow)[] = [
  "landing",
  "gacha",
  "loginView",
  "authStart",
  "okNew",
  "okExisting",
  "fail",
  "signupOther",
  "signupHandoff",
  "signups",
  "usersCreated",
];

/** 合計と割合（割合は合計に対する %） */
function shares(entries: Iterable<[string, number]>): Share[] {
  const list = [...entries];
  const total = list.reduce((a, [, n]) => a + n, 0);
  return list.map(([key, n]) => ({ key, n, share: percent(n, total) })).sort((a, b) => b.n - a.n || a.key.localeCompare(b.key));
}

function add(map: Map<string, number>, key: string, n: number) {
  map.set(key, (map.get(key) ?? 0) + n);
}

const providerRow = (provider: string): ProviderRow => ({ provider, authStart: 0, okNew: 0, okExisting: 0, fail: 0, failRate: null });
const withFailRate = (r: ProviderRow): ProviderRow => ({ ...r, failRate: percent(r.fail, r.okNew + r.okExisting + r.fail) });

/** 読んだ行を、画面の表の形にする。days は期間の日付（古い順。periodDays） */
export function summarize(rows: DashboardRows, days: readonly string[], windowLabels: readonly string[]): Dashboard {
  const byDay = new Map(days.map((d) => [d, emptyDay(d)]));
  const at = (day: string) => byDay.get(day);

  for (const r of rows.landing) {
    const d = at(r.day);
    if (!d) continue;
    if (r.page === "landing") d.landing += r.views;
    else if (r.page === "gacha") d.gacha += r.views;
  }

  const providers = new Map<string, ProviderRow>();
  const loginFrom = new Map<string, number>();
  const failDetails = new Map<string, number>();
  const browsers = new Map<string, BrowserRow>();
  for (const r of rows.funnel) {
    const d = at(r.day);
    if (!d) continue;
    const b = browsers.get(r.browser) ?? { browser: r.browser, loginView: 0, authStart: 0, ok: 0, fail: 0 };
    browsers.set(r.browser, b);
    if (r.step === "login_view") {
      d.loginView += r.count;
      b.loginView += r.count;
      add(loginFrom, r.detail, r.count);
      continue;
    }
    const p = providers.get(r.provider) ?? providerRow(r.provider);
    providers.set(r.provider, p);
    if (r.step === "auth_start") {
      d.authStart += r.count;
      p.authStart += r.count;
      b.authStart += r.count;
    } else if (r.step === "callback_ok") {
      if (r.detail === "new") {
        d.okNew += r.count;
        p.okNew += r.count;
      } else {
        d.okExisting += r.count;
        p.okExisting += r.count;
      }
      b.ok += r.count;
    } else if (r.step === "callback_fail") {
      d.fail += r.count;
      p.fail += r.count;
      b.fail += r.count;
      add(failDetails, `${r.provider}\t${r.detail}`, r.count);
    }
  }

  for (const r of rows.signupCounts) {
    const d = at(r.day);
    if (!d) continue;
    if (r.route === "handoff") d.signupHandoff += r.signups;
    else d.signupOther += r.signups;
    d.signups += r.signups;
  }
  for (const r of rows.usersByDay) {
    const d = at(r.day);
    if (d) d.usersCreated += r.n;
  }

  const daily = [...byDay.values()].map((d) => ({ ...d, conversion: percent(d.signups, d.landing) }));
  const total = emptyDay("合計");
  for (const d of daily) for (const k of SUMMED) (total[k] as number) += d[k] as number;
  total.conversion = percent(total.signups, total.landing);

  const providerList = [...providers.values()].map(withFailRate).sort((a, b) => a.provider.localeCompare(b.provider));
  const providerTotal = providerRow("合計");
  for (const p of providerList) {
    providerTotal.authStart += p.authStart;
    providerTotal.okNew += p.okNew;
    providerTotal.okExisting += p.okExisting;
    providerTotal.fail += p.fail;
  }

  return {
    totals: rows.totals,
    windows: rows.windows.map((n, i) => ({ label: windowLabels[i] ?? "", n })),
    daily,
    dailyTotal: total,
    sources: shares(rows.sources.map((r) => [r.source, r.views])),
    hosts: rows.hosts,
    providers: providerList,
    providerTotal: withFailRate(providerTotal),
    loginFrom: shares(loginFrom),
    failDetails: [...failDetails]
      .map(([key, n]) => {
        const [provider = "", detail = ""] = key.split("\t");
        return { provider, detail, n };
      })
      .sort((a, b) => b.n - a.n || a.provider.localeCompare(b.provider) || a.detail.localeCompare(b.detail)),
    browsers: [...browsers.values()].sort((a, b) => b.loginView + b.authStart - (a.loginView + a.authStart) || a.browser.localeCompare(b.browser)),
    srcInPeriod: shares(rows.srcInPeriod.map((r) => [r.src, r.n])),
    srcAllTime: shares(rows.srcAllTime.map((r) => [r.src, r.n])),
    recent: rows.recent.map((u) => ({
      createdAt: jstDateTime(u.createdAt),
      displayName: u.displayName,
      friends: u.friends,
      signupSrc: u.signupSrc,
      withdrawn: u.withdrawn === 1,
    })),
  };
}
