// カレンダー連携のテスト用の偽の Google（本番のコードからは読み込まない）
// 受けたリクエストをすべて記録し、テストから「呼んでよい経路だけを呼んだか」を確かめられるようにする

type Busy = { start: string; end: string };
type StoredEvent = { calendarId: string; id: string; status: "confirmed" | "cancelled"; body: Record<string, unknown> };

export type GoogleRequest = { method: string; url: string; path: string; body: string };

export function createFakeGoogle() {
  const state = {
    /** 次の認可コードの交換が返すスコープ */
    grantedScopes: ["https://www.googleapis.com/auth/calendar.freebusy"],
    /** 失効させた更新用トークン（invalid_grant を返す） */
    revoked: new Set<string>(),
    refreshCounter: 0,
    busy: [] as Busy[],
    /** freeBusy の応答を差し替える（エラー付きの200など） */
    /** 応答を差し替える。Promise を返せば、応答の前に割り込みの処理を待てる */
    freeBusyOverride: null as null | (() => Response | Promise<Response>),
    calendars: new Map<string, { summary: string; timeZone: string }>(),
    events: new Map<string, StoredEvent>(),
    /** 次の応答を失敗させる経路（例："POST /calendars/x/events"）→ ステータス */
    failNext: new Map<string, number>(),
    /** failNext の本文の error.errors[].reason（既定は backendError。上限による403は rateLimitExceeded） */
    failReason: new Map<string, string>(),
    /** 次のリクエストで投げる経路（タイムアウト・通信できない） */
    throwNext: new Set<string>(),
    requests: [] as GoogleRequest[],
  };

  const json = (body: unknown, status = 200) => Response.json(body, { status });
  const eventKey = (calendarId: string, id: string) => `${calendarId}/${id}`;

  async function handle(url: URL, init: RequestInit | undefined): Promise<Response> {
    const method = (init?.method ?? "GET").toUpperCase();
    const body = typeof init?.body === "string" ? init.body : init?.body instanceof URLSearchParams ? init.body.toString() : "";
    const path = url.pathname;
    state.requests.push({ method, url: url.toString(), path, body });
    const failKey = `${method} ${path}`;
    if (state.throwNext.delete(failKey)) throw new DOMException("The operation timed out.", "TimeoutError");
    const failStatus = state.failNext.get(failKey);
    if (failStatus !== undefined) {
      state.failNext.delete(failKey);
      const reason = state.failReason.get(failKey) ?? "backendError";
      state.failReason.delete(failKey);
      return json({ error: { errors: [{ reason }] } }, failStatus);
    }

    if (url.host === "oauth2.googleapis.com" && path === "/token") {
      const form = new URLSearchParams(body);
      if (form.get("grant_type") === "authorization_code") {
        const n = ++state.refreshCounter;
        return json({
          access_token: `access-${n}`,
          refresh_token: `refresh-${n}`,
          scope: state.grantedScopes.join(" "),
          token_type: "Bearer",
        });
      }
      const refresh = form.get("refresh_token") ?? "";
      if (state.revoked.has(refresh)) return json({ error: "invalid_grant" }, 400);
      return json({ access_token: `access-for-${refresh}`, token_type: "Bearer" });
    }
    if (url.host === "oauth2.googleapis.com" && path === "/revoke") {
      const token = new URLSearchParams(body).get("token") ?? "";
      state.revoked.add(token);
      return new Response(null, { status: 200 });
    }

    if (url.host !== "www.googleapis.com" || !path.startsWith("/calendar/v3")) return json({}, 404);
    const sub = path.slice("/calendar/v3".length);

    if (sub === "/freeBusy" && method === "POST") {
      if (state.freeBusyOverride) return state.freeBusyOverride();
      const req = JSON.parse(body) as { timeMin: string; timeMax: string };
      const from = Date.parse(req.timeMin);
      const to = Date.parse(req.timeMax);
      const busy = state.busy.filter((b) => Date.parse(b.end) > from && Date.parse(b.start) < to);
      return json({ kind: "calendar#freeBusy", calendars: { primary: { busy } } });
    }
    const calMatch = /^\/calendars\/([^/]+)(\/events(?:\/([^/]+))?)?$/.exec(sub);
    if (!calMatch) return json({}, 404);
    const calendarId = decodeURIComponent(calMatch[1] ?? "");
    if (!calMatch[2]) {
      if (method === "DELETE") {
        if (!state.calendars.delete(calendarId)) return json({ error: { errors: [{ reason: "notFound" }] } }, 404);
        return new Response(null, { status: 204 });
      }
      return json({}, 404);
    }
    if (!state.calendars.has(calendarId)) return json({ error: { errors: [{ reason: "notFound" }] } }, 404);
    const eventId = calMatch[3] ? decodeURIComponent(calMatch[3]) : null;
    // アプリは予定を作らない・書き換えない（T-59）。前に作ったカレンダーの予定の削除だけを受ける
    if (method === "DELETE" && eventId) {
      const existing = state.events.get(eventKey(calendarId, eventId));
      if (!existing || existing.status === "cancelled") return json({}, 410);
      existing.status = "cancelled";
      return new Response(null, { status: 204 });
    }
    return json({}, 404);
  }

  return {
    state,
    /** この URL を偽の Google が受けるか（ログインのトークン交換は受けない） */
    handles(url: URL, init: RequestInit | undefined) {
      if (url.host === "www.googleapis.com" && url.pathname.startsWith("/calendar/v3")) return true;
      if (url.host === "oauth2.googleapis.com" && url.pathname === "/revoke") return true;
      if (url.host === "oauth2.googleapis.com" && url.pathname === "/token") {
        const form = new URLSearchParams(typeof init?.body === "string" ? init.body : String(init?.body ?? ""));
        return form.get("grant_type") === "refresh_token" || (form.get("redirect_uri") ?? "").includes("/calendar/");
      }
      return false;
    },
    handle,
    /**
     * 前に（T-59 より前に）アプリが作った「ここ暇」カレンダーと、そこに書いた予定を用意する。
     * 予定のIDは T-06 の決まり（kh ＋ UUID の16進）
     */
    seedLegacyCalendar(calendarId: string, meetupIds: string[]) {
      state.calendars.set(calendarId, { summary: "ここ暇", timeZone: "Asia/Tokyo" });
      for (const meetupId of meetupIds) {
        const id = `kh${meetupId.replace(/-/g, "")}`;
        state.events.set(eventKey(calendarId, id), { calendarId, id, status: "confirmed", body: { id } });
      }
    },
    /** 生きている（キャンセルされていない）予定 */
    liveEvents() {
      return [...state.events.values()].filter((e) => e.status === "confirmed");
    },
  };
}

export type FakeGoogle = ReturnType<typeof createFakeGoogle>;
