export declare const MEASUREMENT_START: string;
export declare const MAX_RANGE_DAYS: number;
export declare const WINDOW_MS: number;
export declare const COHORT_SQL: string;
export declare const ZERO_FRIEND_SQL: string;
export declare const PROVIDER_SQL: string;
export declare const KPI_QUERIES: { cohort: string; zero: string; provider: string };
export type KpiQueryName = keyof typeof KPI_QUERIES;
export declare function renderKpiSql(template: string, params: { from: string; to: string; now?: string }): string;
export declare function startsBeforeMeasurement(from: string): boolean;
export declare function parseKpiArgs(argv: readonly string[]): {
  from: string;
  to: string;
  query: "all" | KpiQueryName;
  now: string;
  print: boolean;
  local: boolean;
};
