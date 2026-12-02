import type { Interval } from "./busy";

// カレンダーのプロバイダの共通インターフェース（NF-06）。Google の実装は infra/google、Apple CalDAV は T-09 で足す
// 外部の形式（Google の JSON、iCalendar）はここに持ち込まず、「埋まり」「書き込む予定」に変換して渡す

/** 一時的な失敗（再試行してよい）。中身は持たない */
export class ProviderUnavailable extends Error {
  constructor(readonly reason: string) {
    super(reason);
  }
}

/** 利用者が許可を取り消した（invalid_grant）。もう一度の連携が要る */
export class ReauthRequired extends Error {
  constructor() {
    super("reauth_required");
  }
}

export type GrantedTokens = { refreshToken: string; accessToken: string; scopes: string[] };

export interface CalendarProvider {
  /** 認可の画面の URL */
  authorizeUrl(params: { state: string; codeChallenge: string; redirectUri: string }): string;
  /** 認可コードをトークンに交換する */
  exchangeCode(params: { code: string; codeVerifier: string; redirectUri: string }): Promise<GrantedTokens>;
  /** 更新用トークンでアクセストークンを取る */
  accessToken(refreshToken: string): Promise<string>;
  /** メインのカレンダーの [from, to) の埋まり */
  busy(accessToken: string, from: number, to: number): Promise<Interval[]>;
  /** カレンダーを消す（もうない・上限によらない403も成功）。一時的な失敗は ProviderUnavailable */
  deleteCalendar(accessToken: string, calendarId: string): Promise<void>;
  /** 消す（もうなければ成功）。カレンダーが使えなければ "calendar_missing" */
  deleteEvent(accessToken: string, calendarId: string, eventId: string): Promise<"ok" | "calendar_missing">;
  /**
   * 失効させる（投げない）。失効した・もう失効していた（400）なら "ok"、一時的な失敗（5xx・429・タイムアウト・届かない）なら "unavailable"。
   * 結果を見るのは退会の後始末だけ（T-16 決定事項12）。解除などは結果を見ない
   */
  revoke(token: string): Promise<"ok" | "unavailable">;
}

/** 予定のIDから決まる、プロバイダの予定のID（base32hex の 0-9a-v に収まる） */
export function externalEventId(meetupId: string): string {
  return `kh${meetupId.replace(/-/g, "").toLowerCase()}`;
}
