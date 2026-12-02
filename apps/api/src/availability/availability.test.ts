import { env } from "cloudflare:workers";
import {
  friendAvailabilityPageSchema,
  friendSchema,
  myAvailabilityListSchema,
  presetsSchema,
  recurrenceRuleListSchema,
  slotListSchema,
} from "@kokohima/shared";
import { beforeEach, describe, expect, it } from "vitest";
import { createHarness } from "../../test/identity-harness";
import { makeUsers, type User } from "../../test/users";
import { DAY_MS } from "./domain/zonedTime";

// 時計は 2026-10-10T00:00:00Z（土曜、東京は 09:00）
let h: Awaited<ReturnType<typeof createHarness>>;
let u: ReturnType<typeof makeUsers>;

beforeEach(async () => {
  h = await createHarness();
  u = makeUsers(h);
});

const iso = (ms: number) => new Date(ms).toISOString();
const range = (fromMs: number, days: number) => `from=${iso(fromMs)}&to=${iso(fromMs + days * DAY_MS)}`;

async function addPreset(owner: User, date: string, preset: "day" | "evening" | "night") {
  return u.call("POST", "/api/v1/availabilities", { token: owner.token, body: { date, preset } });
}

async function addRange(owner: User, startsAt: string, endsAt: string) {
  return u.call("POST", "/api/v1/availabilities", { token: owner.token, body: { startsAt, endsAt } });
}

async function mine(owner: User, days = 14) {
  const res = await u.call("GET", `/api/v1/availabilities?${range(h.clock.now, days)}`, { token: owner.token });
  return myAvailabilityListSchema.parse(await res.json()).items;
}

async function everyone(viewer: User, days = 14, cursor?: string) {
  const q = `${range(h.clock.now, days)}${cursor ? `&cursor=${cursor}` : ""}`;
  const res = await u.call("GET", `/api/v1/friend-availabilities?${q}`, { token: viewer.token });
  expect(res.status).toBe(200);
  return friendAvailabilityPageSchema.parse(await res.json());
}

async function friendSlots(viewer: User, friendId: string, days = 14) {
  return u.call("GET", `/api/v1/friends/${friendId}/availabilities?${range(h.clock.now, days)}`, { token: viewer.token });
}

async function hide(owner: User, from: User) {
  const res = await u.call("PATCH", `/api/v1/friends/${from.id}`, {
    token: owner.token,
    body: { sharesMyAvailability: false },
  });
  expect(res.status).toBe(200);
}

describe("時間帯プリセット", () => {
  it("初期値を返し、3つまとめて置き換えられる。不正な値は400", async () => {
    const a = await u.user();
    const initial = presetsSchema.parse(await (await u.call("GET", "/api/v1/me/presets", { token: a.token })).json());
    expect(initial).toEqual({
      day: { start: "11:00", end: "15:00", label: "day" },
      evening: { start: "16:00", end: "19:00", label: "evening" },
      night: { start: "19:00", end: "23:00", label: "night" },
    });
    const next = { ...initial, night: { start: "20:00", end: "24:00", label: "night" as const } };
    const put = await u.call("PUT", "/api/v1/me/presets", { token: a.token, body: next });
    expect(presetsSchema.parse(await put.json())).toEqual(next);
    for (const night of [
      { start: "20:10", end: "23:00" }, // 15分単位でない
      { start: "22:00", end: "22:15" }, // 30分未満
      { start: "23:00", end: "22:00" }, // 日をまたぐ
    ]) {
      expect(
        (await u.call("PUT", "/api/v1/me/presets", { token: a.token, body: { ...initial, night: { ...night, label: "night" } } }))
          .status,
      ).toBe(400);
    }
  });

  it("変更しても、すでにある枠とルールの時刻は変わらない", async () => {
    const a = await u.user();
    await addPreset(a, "2026-10-10", "night");
    await u.call("POST", "/api/v1/recurrence-rules", { token: a.token, body: { weekday: 0, preset: "night" } });
    await u.call("PUT", "/api/v1/me/presets", {
      token: a.token,
      body: {
        day: { start: "11:00", end: "15:00" },
        evening: { start: "16:00", end: "19:00" },
        night: { start: "21:00", end: "24:00" },
      },
    });
    const items = await mine(a, 3);
    expect(items.map((i) => [i.startsAt, i.endsAt])).toEqual([
      ["2026-10-10T10:00:00.000Z", "2026-10-10T14:00:00.000Z"],
      ["2026-10-11T10:00:00.000Z", "2026-10-11T14:00:00.000Z"],
    ]);
    const rules = recurrenceRuleListSchema.parse(
      await (await u.call("GET", "/api/v1/recurrence-rules", { token: a.token })).json(),
    );
    expect(rules.items[0]).toMatchObject({ start: "19:00", end: "23:00", label: "night" });
  });
});

describe("ここ暇の追加・一覧・取り消し", () => {
  it("プリセット指定は閲覧者のプリセットの時刻で作り、label を付ける", async () => {
    const a = await u.user();
    const res = await addPreset(a, "2026-10-10", "night");
    expect(res.status).toBe(201);
    expect(await res.json()).toMatchObject({
      startsAt: "2026-10-10T10:00:00.000Z",
      endsAt: "2026-10-10T14:00:00.000Z",
      label: "night",
      source: "manual",
      date: null,
    });
  });

  it("プリセット指定は夏時間の切り替え日にも規則どおり（America/New_York）", async () => {
    const a = await u.user();
    await env.DB.prepare("UPDATE users SET timezone = 'America/New_York' WHERE id = ?").bind(a.id).run();
    await u.call("PUT", "/api/v1/me/presets", {
      token: a.token,
      body: {
        day: { start: "01:00", end: "04:00" },
        evening: { start: "16:00", end: "19:00" },
        night: { start: "19:00", end: "23:00" },
      },
    });
    h.clock.now = Date.parse("2026-10-30T00:00:00Z");
    await u.advance(0, a);
    const res = await addPreset(a, "2026-11-01", "day");
    expect(await res.json()).toMatchObject({ startsAt: "2026-11-01T05:00:00.000Z", endsAt: "2026-11-01T09:00:00.000Z" });
  });

  it("プリセット指定で、変換後に終了が開始以前になる日は400（New York の 2026-03-08 2:30〜3:00）", async () => {
    const a = await u.user();
    await env.DB.prepare("UPDATE users SET timezone = 'America/New_York' WHERE id = ?").bind(a.id).run();
    h.clock.now = Date.parse("2026-03-01T00:00:00Z");
    await u.advance(0, a);
    await u.call("PUT", "/api/v1/me/presets", {
      token: a.token,
      body: {
        day: { start: "02:30", end: "03:00" },
        evening: { start: "16:00", end: "19:00" },
        night: { start: "19:00", end: "23:00" },
      },
    });
    expect((await addPreset(a, "2026-03-08", "day")).status).toBe(400);
    expect((await addPreset(a, "2026-03-15", "day")).status).toBe(201);
  });

  it("開始〜終了指定。過去・60日より先・15分単位でない・30分未満・24時間超は400", async () => {
    const a = await u.user();
    expect((await addRange(a, "2026-10-10T10:00:00Z", "2026-10-10T12:00:00Z")).status).toBe(201);
    // 開始は過去でもよい（今から暇）
    expect((await addRange(a, "2026-10-09T23:00:00Z", "2026-10-10T01:00:00Z")).status).toBe(201);
    for (const [s, e] of [
      ["2026-10-09T10:00:00Z", "2026-10-09T12:00:00Z"],
      ["2026-12-15T10:00:00Z", "2026-12-15T12:00:00Z"],
      ["2026-10-11T10:10:00Z", "2026-10-11T12:00:00Z"],
      ["2026-10-11T10:00:00Z", "2026-10-11T10:15:00Z"],
      ["2026-10-11T10:00:00Z", "2026-10-12T10:15:00Z"],
    ]) {
      expect((await addRange(a, s as string, e as string)).status).toBe(400);
    }
  });

  it("自分の手動の枠と重なれば409。くり返しとは重なってもよい", async () => {
    const a = await u.user();
    await addPreset(a, "2026-10-10", "night");
    expect((await addRange(a, "2026-10-10T13:00:00Z", "2026-10-10T15:00:00Z")).status).toBe(409);
    expect((await addRange(a, "2026-10-10T14:00:00Z", "2026-10-10T15:00:00Z")).status).toBe(201); // 接するだけ
    await u.call("POST", "/api/v1/recurrence-rules", { token: a.token, body: { weekday: 0, preset: "night" } });
    expect((await addPreset(a, "2026-10-11", "night")).status).toBe(201);
  });

  it("終了した手動の枠とは重なってもよい（今から暇）", async () => {
    const a = await u.user();
    expect((await addRange(a, "2026-10-10T00:00:00Z", "2026-10-10T01:00:00Z")).status).toBe(201);
    h.clock.now = Date.parse("2026-10-10T01:30:00Z");
    await u.advance(0, a);
    expect(await mine(a, 1)).toHaveLength(0);
    expect((await addRange(a, "2026-10-10T00:30:00Z", "2026-10-10T03:00:00Z")).status).toBe(201);
    // 終了していない枠との重なりは、これまでどおり409
    expect((await addRange(a, "2026-10-10T02:00:00Z", "2026-10-10T04:00:00Z")).status).toBe(409);
  });

  it("同じ枠を同時に2回送っても1つしかできない", async () => {
    const a = await u.user();
    const results = await Promise.all([addPreset(a, "2026-10-10", "night"), addPreset(a, "2026-10-10", "night")]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(await mine(a, 2)).toHaveLength(1);
  });

  it("未来の手動の枠は100個まで（同時に送っても超えない）", async () => {
    const a = await u.user();
    const base = Date.parse("2026-10-10T01:00:00Z");
    for (let i = 0; i < 98; i++) {
      const s = base + i * 3 * 60 * 60 * 1000;
      expect((await addRange(a, iso(s), iso(s + 60 * 60 * 1000))).status).toBe(201);
    }
    const s = base + 98 * 3 * 60 * 60 * 1000;
    const results = await Promise.all(
      [0, 1, 2].map((j) => addRange(a, iso(s + j * 3 * 60 * 60 * 1000), iso(s + j * 3 * 60 * 60 * 1000 + 3600000))),
    );
    expect(results.filter((r) => r.status === 201)).toHaveLength(2);
    expect(results.filter((r) => r.status === 409)).toHaveLength(1);
    const rows = await env.DB.prepare("SELECT COUNT(*) AS n FROM availabilities WHERE user_id = ?").bind(a.id).first<{ n: number }>();
    expect(rows?.n).toBe(100);
  });

  it("自分の一覧：手動とくり返しの展開を開始日時の順で返し、過去の枠を含まない。範囲の検証", async () => {
    const a = await u.user();
    await addPreset(a, "2026-10-11", "day");
    await addRange(a, "2026-10-09T10:00:00Z", "2026-10-09T23:00:00Z"); // 400（過去）なので無視される
    await u.call("POST", "/api/v1/recurrence-rules", { token: a.token, body: { weekday: 6, preset: "night" } });
    const items = await mine(a, 8);
    expect(items.map((i) => [i.source, i.date, i.label])).toEqual([
      ["recurrence", "2026-10-10", "night"],
      ["manual", null, "day"],
      ["recurrence", "2026-10-17", "night"],
    ]);
    const bad = `from=${iso(h.clock.now)}&to=${iso(h.clock.now + 32 * DAY_MS)}`;
    expect((await u.call("GET", `/api/v1/availabilities?${bad}`, { token: a.token })).status).toBe(400);
    const reversed = `from=${iso(h.clock.now + DAY_MS)}&to=${iso(h.clock.now)}`;
    expect((await u.call("GET", `/api/v1/availabilities?${reversed}`, { token: a.token })).status).toBe(400);
  });

  it("取り消し：自分の枠は204、他人の枠・存在しないIDは同じ404", async () => {
    const a = await u.user();
    const b = await u.user();
    const created = (await (await addPreset(a, "2026-10-10", "night")).json()) as { id: string };
    expect((await u.call("DELETE", `/api/v1/availabilities/${created.id}`, { token: b.token })).status).toBe(404);
    expect(await mine(a, 2)).toHaveLength(1);
    expect((await u.call("DELETE", `/api/v1/availabilities/${created.id}`, { token: a.token })).status).toBe(204);
    expect((await u.call("DELETE", `/api/v1/availabilities/${crypto.randomUUID()}`, { token: a.token })).status).toBe(404);
  });
});

describe("くり返し", () => {
  it("追加・一覧・削除。同じ曜日で重なれば409、20個で409", async () => {
    const a = await u.user();
    const create = (body: unknown) => u.call("POST", "/api/v1/recurrence-rules", { token: a.token, body });
    expect((await create({ weekday: 6, preset: "night" })).status).toBe(201);
    expect((await create({ weekday: 6, start: "22:00", end: "24:00" })).status).toBe(409);
    expect((await create({ weekday: 6, start: "23:00", end: "24:00" })).status).toBe(201); // 接するだけ
    expect((await create({ weekday: 1, start: "10:10", end: "11:00" })).status).toBe(400);
    for (let i = 0; i < 18; i++) {
      const start = `${String(i).padStart(2, "0")}:00`;
      const end = `${String(i).padStart(2, "0")}:30`;
      expect((await create({ weekday: 3, start, end })).status).toBe(201);
    }
    expect((await create({ weekday: 4, start: "10:00", end: "11:00" })).status).toBe(409);
    const list = recurrenceRuleListSchema.parse(await (await u.call("GET", "/api/v1/recurrence-rules", { token: a.token })).json());
    expect(list.items).toHaveLength(20);
    const first = list.items[0];
    expect((await u.call("DELETE", `/api/v1/recurrence-rules/${first?.id}`, { token: a.token })).status).toBe(204);
  });

  it("例外で外す・戻す（冪等）。曜日違い・過去・60日より先は400。一覧に今日以降の例外が出る。ルールを消すと例外も消える", async () => {
    const a = await u.user();
    const rule = (await (
      await u.call("POST", "/api/v1/recurrence-rules", { token: a.token, body: { weekday: 6, preset: "night" } })
    ).json()) as { id: string };
    const skip = (date: string) =>
      u.call("POST", `/api/v1/recurrence-rules/${rule.id}/exceptions`, { token: a.token, body: { date } });
    expect((await skip("2026-10-17")).status).toBe(204);
    expect((await skip("2026-10-17")).status).toBe(204);
    expect((await skip("2026-10-18")).status).toBe(400); // 日曜
    expect((await skip("2026-10-03")).status).toBe(400); // 過去
    expect((await skip("2026-12-19")).status).toBe(400); // 60日より先
    expect((await mine(a, 15)).map((i) => i.date)).toEqual(["2026-10-10", "2026-10-24"]);
    const list = recurrenceRuleListSchema.parse(await (await u.call("GET", "/api/v1/recurrence-rules", { token: a.token })).json());
    expect(list.items[0]?.exceptions).toEqual(["2026-10-17"]);
    const restore = () => u.call("DELETE", `/api/v1/recurrence-rules/${rule.id}/exceptions/2026-10-17`, { token: a.token });
    expect((await restore()).status).toBe(204);
    expect((await restore()).status).toBe(204);
    expect((await mine(a, 15)).map((i) => i.date)).toEqual(["2026-10-10", "2026-10-17", "2026-10-24"]);
    await skip("2026-10-17");
    await u.call("DELETE", `/api/v1/recurrence-rules/${rule.id}`, { token: a.token });
    const left = await env.DB.prepare("SELECT * FROM recurrence_exceptions WHERE rule_id = ?").bind(rule.id).all();
    expect(left.results).toHaveLength(0);
  });

  it("他人のルールは削除・例外の操作ができず、同じ404", async () => {
    const a = await u.user();
    const b = await u.user();
    const rule = (await (
      await u.call("POST", "/api/v1/recurrence-rules", { token: a.token, body: { weekday: 6, preset: "night" } })
    ).json()) as { id: string };
    expect((await u.call("DELETE", `/api/v1/recurrence-rules/${rule.id}`, { token: b.token })).status).toBe(404);
    expect(
      (await u.call("POST", `/api/v1/recurrence-rules/${rule.id}/exceptions`, { token: b.token, body: { date: "2026-10-17" } }))
        .status,
    ).toBe(404);
    expect(
      (await u.call("DELETE", `/api/v1/recurrence-rules/${rule.id}/exceptions/2026-10-17`, { token: b.token })).status,
    ).toBe(404);
    expect(await mine(a, 14)).toHaveLength(2);
  });

  it("範囲が上限（9999-01-01T00:00:00Z）を超えると、ルールがあっても3つの一覧とも400（500にしない）", async () => {
    const a = await u.user();
    const b = await u.user();
    await u.befriend(a, b);
    await u.call("POST", "/api/v1/recurrence-rules", { token: a.token, body: { weekday: 6, preset: "night" } });
    await u.call("POST", "/api/v1/recurrence-rules", { token: b.token, body: { weekday: 6, preset: "night" } });
    const q = "from=9999-12-25T00:00:00Z&to=9999-12-31T23:00:00Z";
    for (const [path, token] of [
      [`/api/v1/availabilities?${q}`, a.token],
      [`/api/v1/friend-availabilities?${q}`, a.token],
      [`/api/v1/friends/${b.id}/availabilities?${q}`, a.token],
    ] as const) {
      const res = await u.call("GET", path, { token });
      expect(res.status).toBe(400);
      expect(((await res.json()) as { code: string }).code).toBe("validation_failed");
    }
    const ok = await u.call("GET", "/api/v1/availabilities?from=9998-12-25T00:00:00Z&to=9999-01-01T00:00:00Z", {
      token: a.token,
    });
    expect(ok.status).toBe(200);
  });

  it("例外の追加と同時にルールが消えても、外部キー違反の500にせず404", async () => {
    const a = await u.user();
    const rule = (await (
      await u.call("POST", "/api/v1/recurrence-rules", { token: a.token, body: { weekday: 6, preset: "night" } })
    ).json()) as { id: string };
    // ルールの確認のあと、INSERT の直前に削除が確定した状態を再現する
    const db = h.bindings.DB;
    const racing = new Proxy(db, {
      get(target, prop) {
        const value = Reflect.get(target, prop, target) as unknown;
        if (prop !== "prepare") return typeof value === "function" ? value.bind(target) : value;
        return (sql: string) => {
          const stmt = target.prepare(sql);
          if (!sql.includes("INTO recurrence_exceptions")) return stmt;
          return {
            bind: (...args: unknown[]) => ({
              run: async () => {
                await target.prepare("DELETE FROM recurrence_rules WHERE id = ?1").bind(rule.id).run();
                return stmt.bind(...args).run();
              },
            }),
          };
        };
      },
    });
    h.bindings.DB = racing;
    try {
      const res = await u.call("POST", `/api/v1/recurrence-rules/${rule.id}/exceptions`, {
        token: a.token,
        body: { date: "2026-10-17" },
      });
      expect(res.status).toBe(404);
    } finally {
      h.bindings.DB = db;
    }
    const left = await env.DB.prepare("SELECT * FROM recurrence_exceptions WHERE rule_id = ?").bind(rule.id).all();
    expect(left.results).toHaveLength(0);
  });
});

describe("みんな", () => {
  it("友達の手動の枠とくり返しの展開が出る。範囲と重なる枠は切り詰めずに出る", async () => {
    const a = await u.user("あき");
    const b = await u.user("びー");
    await u.befriend(a, b);
    await addPreset(a, "2026-10-12", "day");
    await u.call("POST", "/api/v1/recurrence-rules", { token: a.token, body: { weekday: 6, preset: "night" } });
    const page = await everyone(b, 8);
    expect(page.items.map((i) => [i.friend.displayName, i.startsAt, i.label])).toEqual([
      ["あき", "2026-10-10T10:00:00.000Z", "night"],
      ["あき", "2026-10-12T02:00:00.000Z", "day"],
      ["あき", "2026-10-17T10:00:00.000Z", "night"],
    ]);
    // 範囲 [11:00Z, 12:00Z) は 10:00〜14:00Z の枠と重なる。切り詰めない
    const q = `from=2026-10-10T11:00:00.000Z&to=2026-10-10T12:00:00.000Z`;
    const narrow = friendAvailabilityPageSchema.parse(
      await (await u.call("GET", `/api/v1/friend-availabilities?${q}`, { token: b.token })).json(),
    );
    expect(narrow.items.map((i) => [i.startsAt, i.endsAt])).toEqual([["2026-10-10T10:00:00.000Z", "2026-10-10T14:00:00.000Z"]]);
    const after = `from=2026-10-10T14:00:00.000Z&to=2026-10-10T15:00:00.000Z`;
    const none = friendAvailabilityPageSchema.parse(
      await (await u.call("GET", `/api/v1/friend-availabilities?${after}`, { token: b.token })).json(),
    );
    expect(none.items).toHaveLength(0);
    expect((await u.call("GET", `/api/v1/friend-availabilities?${range(h.clock.now, 15)}`, { token: b.token })).status).toBe(400);
    for (const q of [`from=${iso(h.clock.now)}&to=${iso(h.clock.now)}`, `from=${iso(h.clock.now + DAY_MS)}&to=${iso(h.clock.now)}`]) {
      expect((await u.call("GET", `/api/v1/friend-availabilities?${q}`, { token: b.token })).status).toBe(400);
    }
  });

  it("見せない相手・ここ暇がない相手・友達でない人・片方向の行しかない相手は、どれも結果に出ない", async () => {
    const viewer = await u.user();
    const [hidden, empty, stranger, oneWay, shown] = [await u.user(), await u.user(), await u.user(), await u.user(), await u.user()];
    for (const f of [hidden, empty, oneWay, shown]) await u.befriend(f, viewer);
    for (const f of [hidden, stranger, oneWay, shown]) await addPreset(f, "2026-10-11", "night");
    await hide(hidden, viewer);
    await env.DB.prepare("DELETE FROM friendships WHERE user_id = ? AND friend_id = ?").bind(oneWay.id, viewer.id).run();
    const page = await everyone(viewer, 7);
    expect(page.items.map((i) => i.friend.id)).toEqual([shown.id]);
  });

  it("友達の枠に、ID・作成日時・手動かくり返しかを含めない", async () => {
    const a = await u.user();
    const b = await u.user();
    await u.befriend(a, b);
    await addPreset(a, "2026-10-11", "night");
    const [item] = (await everyone(b, 7)).items;
    expect(Object.keys(item ?? {}).sort()).toEqual(["endsAt", "friend", "label", "overlapsMine", "presetLabel", "startsAt"]);
    expect(Object.keys(item?.friend ?? {}).sort()).toEqual(["avatarUrl", "displayName", "id"]);
  });

  it("同じ友達の重なる枠はまとまり、自分の枠（手動・くり返し）と重なれば overlapsMine", async () => {
    const a = await u.user();
    const b = await u.user();
    await u.befriend(a, b);
    await addPreset(a, "2026-10-11", "night"); // 10:00〜14:00Z
    await u.call("POST", "/api/v1/recurrence-rules", { token: a.token, body: { weekday: 0, start: "22:00", end: "24:00" } }); // 13:00〜15:00Z
    await u.call("POST", "/api/v1/recurrence-rules", { token: b.token, body: { weekday: 0, start: "23:30", end: "24:00" } });
    await addPreset(a, "2026-10-12", "day");
    const items = (await everyone(b, 7)).items;
    expect(items.map((i) => [i.startsAt, i.endsAt, i.label, i.overlapsMine])).toEqual([
      ["2026-10-11T10:00:00.000Z", "2026-10-11T15:00:00.000Z", null, true],
      ["2026-10-12T02:00:00.000Z", "2026-10-12T06:00:00.000Z", "day", false],
    ]);
  });

  it("500件を超えると nextCursor で続きを取れ、境目で分かれたり重複したりしない", async () => {
    const viewer = await u.user();
    const friends: User[] = [];
    for (let i = 0; i < 6; i++) {
      const f = await u.user(`f${i}`);
      await u.befriend(f, viewer);
      friends.push(f);
    }
    // 6人×100枠 = 600件（同じ友達の枠は重ならない）
    const statements = friends.flatMap((f) =>
      Array.from({ length: 100 }, (_, j) => {
        const s = h.clock.now + j * 3 * 60 * 60 * 1000 + 15 * 60 * 1000;
        return env.DB.prepare(
          "INSERT INTO availabilities (id, user_id, starts_at, ends_at, label, created_at) VALUES (?, ?, ?, ?, NULL, ?)",
        ).bind(crypto.randomUUID(), f.id, s, s + 60 * 60 * 1000, h.clock.now);
      }),
    );
    await env.DB.batch(statements);
    const p1 = await everyone(viewer, 14);
    expect(p1.items).toHaveLength(500);
    expect(p1.nextCursor).not.toBeNull();
    const p2 = await everyone(viewer, 14, p1.nextCursor ?? undefined);
    expect(p2.items).toHaveLength(100);
    expect(p2.nextCursor).toBeNull();
    const keys = [...p1.items, ...p2.items].map((i) => `${i.friend.id}|${i.startsAt}`);
    expect(new Set(keys).size).toBe(600);
    expect((await u.call("GET", `/api/v1/friend-availabilities?${range(h.clock.now, 7)}&cursor=broken`, { token: viewer.token })).status).toBe(400);
  });

  it("処理量の目安：友達100人が上限いっぱい（手動100個＋ルール20個）でも時間内に返る", async () => {
    const viewer = await u.user();
    const now = h.clock.now;
    const ids = Array.from({ length: 100 }, () => crypto.randomUUID());
    const statements: D1PreparedStatement[] = [];
    for (const id of ids) {
      statements.push(
        env.DB.prepare("INSERT INTO users (id, display_name, created_at, updated_at) VALUES (?, 'x', ?, ?)").bind(id, now, now),
        env.DB.prepare("INSERT INTO friendships (user_id, friend_id, created_at) VALUES (?, ?, ?)").bind(viewer.id, id, now),
        env.DB.prepare("INSERT INTO friendships (user_id, friend_id, created_at) VALUES (?, ?, ?)").bind(id, viewer.id, now),
      );
      for (let j = 0; j < 100; j++) {
        const s = now + j * 12 * 60 * 60 * 1000;
        statements.push(
          env.DB.prepare(
            "INSERT INTO availabilities (id, user_id, starts_at, ends_at, label, created_at) VALUES (?, ?, ?, ?, NULL, ?)",
          ).bind(crypto.randomUUID(), id, s, s + 60 * 60 * 1000, now),
        );
      }
      for (let w = 0; w < 20; w++) {
        statements.push(
          env.DB.prepare(
            "INSERT INTO recurrence_rules (id, user_id, weekday, start_minute, end_minute, label, timezone, created_at) VALUES (?, ?, ?, ?, ?, NULL, 'Asia/Tokyo', ?)",
          ).bind(crypto.randomUUID(), id, w % 7, (w % 3) * 360, (w % 3) * 360 + 60, now),
        );
      }
    }
    for (let i = 0; i < statements.length; i += 500) await env.DB.batch(statements.slice(i, i + 500));
    const started = performance.now();
    const page = await everyone(viewer, 14);
    const elapsed = performance.now() - started;
    expect(page.items.length).toBeGreaterThan(0);
    expect(elapsed).toBeLessThan(5000);
  });
});

describe("友達の詳細", () => {
  it("友達でない・片方向なら404。見せない相手はここ暇がない相手と同じ空の一覧", async () => {
    const viewer = await u.user();
    const [hidden, empty, stranger, oneWay] = [await u.user(), await u.user(), await u.user(), await u.user()];
    for (const f of [hidden, empty, oneWay]) await u.befriend(f, viewer);
    await addPreset(hidden, "2026-10-11", "night");
    await hide(hidden, viewer);
    await env.DB.prepare("DELETE FROM friendships WHERE user_id = ? AND friend_id = ?").bind(oneWay.id, viewer.id).run();

    const hiddenRes = await friendSlots(viewer, hidden.id);
    const emptyRes = await friendSlots(viewer, empty.id);
    expect(hiddenRes.status).toBe(200);
    expect(await hiddenRes.text()).toBe(await emptyRes.text());
    expect((await friendSlots(viewer, stranger.id)).status).toBe(404);
    expect((await friendSlots(viewer, oneWay.id)).status).toBe(404);
    expect((await friendSlots(viewer, crypto.randomUUID())).status).toBe(404);
  });

  it("見えている枠を返す（slotSchema だけ）", async () => {
    const a = await u.user();
    const b = await u.user();
    await u.befriend(a, b);
    await addPreset(a, "2026-10-11", "night");
    const list = slotListSchema.parse(await (await friendSlots(b, a.id)).json());
    expect(list.items).toEqual([
      { startsAt: "2026-10-11T10:00:00.000Z", endsAt: "2026-10-11T14:00:00.000Z", label: "night", presetLabel: "night" },
    ]);
  });

  it("GET /friends/{friendId}：友達なら表示名と公開設定、友達でない・片方向なら404", async () => {
    const a = await u.user("あき");
    const b = await u.user();
    const c = await u.user();
    await u.befriend(a, b);
    const res = await u.call("GET", `/api/v1/friends/${a.id}`, { token: b.token });
    expect(friendSchema.parse(await res.json())).toMatchObject({ id: a.id, displayName: "あき", sharesMyAvailability: true });
    expect((await u.call("GET", `/api/v1/friends/${c.id}`, { token: b.token })).status).toBe(404);
    await env.DB.prepare("DELETE FROM friendships WHERE user_id = ? AND friend_id = ?").bind(a.id, b.id).run();
    expect((await u.call("GET", `/api/v1/friends/${a.id}`, { token: b.token })).status).toBe(404);
  });
});

describe("ルートの振り分けと他人のID", () => {
  it("/friend-availabilities はみんな、/friends/{id} は social、/friends/{id}/availabilities は友達の詳細に届く", async () => {
    const a = await u.user();
    const b = await u.user();
    await u.befriend(a, b);
    expect((await u.call("GET", `/api/v1/friend-availabilities?${range(h.clock.now, 7)}`, { token: b.token })).status).toBe(200);
    expect(friendSchema.safeParse(await (await u.call("GET", `/api/v1/friends/${a.id}`, { token: b.token })).json()).success).toBe(true);
    expect(slotListSchema.safeParse(await (await friendSlots(b, a.id)).json()).success).toBe(true);
  });

  it("BがAに見せていない枠は、Aのどの一覧にも出ない", async () => {
    const a = await u.user();
    const b = await u.user();
    await u.befriend(a, b);
    await addPreset(b, "2026-10-11", "night");
    await u.call("POST", "/api/v1/recurrence-rules", { token: b.token, body: { weekday: 1, preset: "day" } });
    await hide(b, a);
    expect((await everyone(a, 14)).items).toHaveLength(0);
    expect(slotListSchema.parse(await (await friendSlots(a, b.id)).json()).items).toHaveLength(0);
    expect(await mine(a, 14)).toHaveLength(0);
  });

  it("他人のルール・外した日・プリセットは自分の一覧に出ず、変更も及ばない", async () => {
    const a = await u.user();
    const b = await u.user();
    await u.befriend(a, b);
    const rule = (await (
      await u.call("POST", "/api/v1/recurrence-rules", { token: b.token, body: { weekday: 6, preset: "night" } })
    ).json()) as { id: string };
    await u.call("POST", `/api/v1/recurrence-rules/${rule.id}/exceptions`, { token: b.token, body: { date: "2026-10-17" } });
    const rulesA = recurrenceRuleListSchema.parse(await (await u.call("GET", "/api/v1/recurrence-rules", { token: a.token })).json());
    expect(rulesA.items).toHaveLength(0);

    await u.call("PUT", "/api/v1/me/presets", {
      token: b.token,
      body: {
        day: { start: "10:00", end: "12:00" },
        evening: { start: "16:00", end: "19:00" },
        night: { start: "20:00", end: "24:00" },
      },
    });
    const presetsA = presetsSchema.parse(await (await u.call("GET", "/api/v1/me/presets", { token: a.token })).json());
    expect(presetsA.night).toEqual({ start: "19:00", end: "23:00", label: "night" });
    expect(presetsA.day).toEqual({ start: "11:00", end: "15:00", label: "day" });
  });

  it("認証がなければ401", async () => {
    expect((await u.call("GET", `/api/v1/friend-availabilities?${range(h.clock.now, 7)}`)).status).toBe(401);
    expect((await u.call("POST", "/api/v1/availabilities", { body: { date: "2026-10-10", preset: "night" } })).status).toBe(401);
    expect((await u.call("GET", "/api/v1/me/presets")).status).toBe(401);
  });
});

describe("今ひま（docs/specs/T-40-ima-hima.md）", () => {
  const MIN = 60 * 1000;
  const freeNow = (owner: User, body: Record<string, unknown> = {}) =>
    u.call("POST", "/api/v1/availabilities", { token: owner.token, body: { freeNow: true, ...body } });

  it("今を15分で切り上げた時刻から3時間の枠を作る。label は null、本人の一覧では freeNow", async () => {
    const a = await u.user();
    await u.advance(20 * MIN, a); // 09:20（東京）
    const res = await freeNow(a);
    expect(res.status).toBe(201);
    expect(await res.json()).toMatchObject({
      startsAt: "2026-10-10T00:30:00.000Z",
      endsAt: "2026-10-10T03:30:00.000Z",
      label: null,
      source: "manual",
      date: null,
      freeNow: true,
    });
    const items = await mine(a, 1);
    expect(items.map((i) => [i.startsAt, i.freeNow])).toEqual([["2026-10-10T00:30:00.000Z", true]]);
    const row = await env.DB.prepare("SELECT label FROM availabilities WHERE user_id = ?").bind(a.id).first<{ label: string }>();
    expect(row?.label).toBe("free_now");
  });

  it("ちょうど15分の区切りならその時刻から。ほかの作り方の枠は freeNow が false", async () => {
    const a = await u.user();
    expect(await (await freeNow(a)).json()).toMatchObject({
      startsAt: "2026-10-10T00:00:00.000Z",
      endsAt: "2026-10-10T03:00:00.000Z",
    });
    expect(await (await addPreset(a, "2026-10-10", "night")).json()).toMatchObject({ freeNow: false });
    await u.call("POST", "/api/v1/recurrence-rules", { token: a.token, body: { weekday: 0, preset: "night" } });
    const items = await mine(a, 2);
    expect(items.map((i) => [i.source, i.freeNow])).toEqual([
      ["manual", true],
      ["manual", false],
      ["recurrence", false],
    ]);
  });

  it("日付をまたいでも3時間のまま（22:10 に押すと 22:15〜翌 1:15）", async () => {
    const a = await u.user();
    h.clock.now = Date.parse("2026-10-10T13:10:00Z"); // 東京 22:10
    await u.advance(0, a);
    expect(await (await freeNow(a)).json()).toMatchObject({
      startsAt: "2026-10-10T13:15:00.000Z", // 22:15
      endsAt: "2026-10-10T16:15:00.000Z", // 翌 1:15
    });
  });

  it("元に戻す：開始を渡すと同じ時刻で作り直す。先の時刻・区切りでない・終わった時刻は400", async () => {
    const a = await u.user();
    const b = await u.user();
    await u.advance(20 * MIN, a, b);
    const created = (await (await freeNow(a)).json()) as { id: string; startsAt: string; endsAt: string };
    expect((await u.call("DELETE", `/api/v1/availabilities/${created.id}`, { token: a.token })).status).toBe(204);
    await u.advance(3 * MIN, a, b);
    const restored = await freeNow(a, { startsAt: created.startsAt });
    expect(restored.status).toBe(201);
    expect(await restored.json()).toMatchObject({ startsAt: created.startsAt, endsAt: created.endsAt, freeNow: true });

    for (const startsAt of [
      "2026-10-10T00:45:00Z", // 今（09:23）を切り上げた 09:30 より先
      "2026-10-10T00:10:00Z", // 15分の区切りでない
      "2026-10-09T21:15:00Z", // 終わりが今以前（06:15〜09:15）
    ]) {
      expect((await freeNow(b, { startsAt })).status).toBe(400);
    }
    expect(await mine(b, 1)).toHaveLength(0);
  });

  it("自分の終わっていない手動の枠と重なれば409（2回押しても1つ）", async () => {
    const a = await u.user();
    const results = await Promise.all([freeNow(a), freeNow(a)]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(await mine(a, 1)).toHaveLength(1);
  });

  it("友達には、見せている相手にだけ、ほかの枠と同じ形（時刻と label: null）で出る。freeNow も作り方も返さない", async () => {
    const a = await u.user();
    const b = await u.user();
    const c = await u.user();
    await u.befriend(a, b);
    await u.befriend(a, c);
    await hide(a, c);
    expect((await freeNow(a)).status).toBe(201);
    const page = await everyone(b, 1);
    expect(page.items).toHaveLength(1);
    expect(Object.keys(page.items[0] ?? {}).sort()).toEqual(["endsAt", "friend", "label", "overlapsMine", "presetLabel", "startsAt"]);
    expect(page.items[0]).toMatchObject({
      startsAt: "2026-10-10T00:00:00.000Z",
      endsAt: "2026-10-10T03:00:00.000Z",
      label: null,
      presetLabel: null,
    });
    const detail = await (await friendSlots(b, a.id, 1)).json();
    expect(detail).toEqual({
      items: [{ startsAt: "2026-10-10T00:00:00.000Z", endsAt: "2026-10-10T03:00:00.000Z", label: null, presetLabel: null }],
      nextCursor: null,
    });
    // 見せない相手には、ここ暇がない相手と同じく何も出ない
    expect((await everyone(c, 1)).items).toHaveLength(0);
    expect(slotListSchema.parse(await (await friendSlots(c, a.id, 1)).json()).items).toHaveLength(0);
  });

  it("他人のIDでは作れず、取り消せない（本文で他人を指すと400、他人の今ひまの取り消しは存在しないIDと同じ404）", async () => {
    const a = await u.user();
    const b = await u.user();
    await u.befriend(a, b);
    expect((await freeNow(b, { userId: a.id })).status).toBe(400);
    expect((await freeNow(b, { ownerId: a.id })).status).toBe(400);
    expect(await mine(a, 1)).toHaveLength(0);
    const created = (await (await freeNow(a)).json()) as { id: string };
    expect((await u.call("DELETE", `/api/v1/availabilities/${created.id}`, { token: b.token })).status).toBe(404);
    expect((await u.call("DELETE", `/api/v1/availabilities/${crypto.randomUUID()}`, { token: b.token })).status).toBe(404);
    expect(await mine(a, 1)).toHaveLength(1);
    // b の今ひまは b の一覧にだけ出る
    expect((await freeNow(b)).status).toBe(201);
    expect((await mine(a, 1)).map((i) => i.id)).toEqual([created.id]);
  });

  it("freeNow は true だけ。認証がなければ401", async () => {
    const a = await u.user();
    expect((await u.call("POST", "/api/v1/availabilities", { token: a.token, body: { freeNow: false } })).status).toBe(400);
    expect((await u.call("POST", "/api/v1/availabilities", { body: { freeNow: true } })).status).toBe(401);
  });
});

describe("学生の時間帯（docs/specs/T-41-student-presets.md）", () => {
  const UNIVERSITY = {
    day: { start: "12:00", end: "13:00", label: "lunch_break" },
    evening: { start: "16:15", end: "19:00", label: "after_4th_period" },
    night: { start: "19:00", end: "23:00", label: "night" },
  };
  const putPresets = (owner: User, body: unknown) => u.call("PUT", "/api/v1/me/presets", { token: owner.token, body });
  const getPresets = async (owner: User) =>
    presetsSchema.parse(await (await u.call("GET", "/api/v1/me/presets", { token: owner.token })).json());

  it("名前と時刻を保存して返す", async () => {
    const a = await u.user();
    const res = await putPresets(a, UNIVERSITY);
    expect(res.status).toBe(200);
    expect(presetsSchema.parse(await res.json())).toEqual(UNIVERSITY);
    expect(await getPresets(a)).toEqual(UNIVERSITY);
  });

  it("マイグレーションの前からある行（名前の列を書かずに入れた行）は「昼・夕方・夜」になる", async () => {
    const a = await u.user();
    await env.DB.prepare(
      `INSERT INTO presets (user_id, day_start, day_end, evening_start, evening_end, night_start, night_end, updated_at)
       VALUES (?, 600, 840, 960, 1140, 1200, 1440, 0)`,
    )
      .bind(a.id)
      .run();
    expect(await getPresets(a)).toEqual({
      day: { start: "10:00", end: "14:00", label: "day" },
      evening: { start: "16:00", end: "19:00", label: "evening" },
      night: { start: "20:00", end: "24:00", label: "night" },
    });
  });

  it("知らない名前・2つの行で同じ名前・余計な項目（外と各行）は400で、保存は変わらない", async () => {
    const a = await u.user();
    await putPresets(a, UNIVERSITY);
    for (const body of [
      { ...UNIVERSITY, night: { ...UNIVERSITY.night, label: "after_6th_period" } },
      { ...UNIVERSITY, night: { ...UNIVERSITY.night, label: "4限のあと" } },
      { ...UNIVERSITY, night: { ...UNIVERSITY.night, label: "after_4th_period" } },
      { ...UNIVERSITY, group: "university" },
      { ...UNIVERSITY, userId: crypto.randomUUID() },
      { ...UNIVERSITY, evening: { ...UNIVERSITY.evening, school: "university" } },
      // 省いた行の保存してある名前（lunch_break）と重なる
      { day: { start: "12:00", end: "13:00" }, evening: { start: "16:00", end: "19:00", label: "lunch_break" }, night: UNIVERSITY.night },
    ]) {
      const res = await putPresets(a, body);
      expect(res.status).toBe(400);
      expect(((await res.json()) as { code: string }).code).toBe("validation_failed");
    }
    expect(await getPresets(a)).toEqual(UNIVERSITY);
  });

  it("label を省いた行は保存してある名前のまま。今の時刻の検証はそのまま", async () => {
    const a = await u.user();
    await putPresets(a, UNIVERSITY);
    const res = await putPresets(a, {
      day: { start: "11:30", end: "13:00" },
      evening: { start: "16:15", end: "19:00" },
      night: { start: "19:00", end: "23:00", label: "after_part_time_job" },
    });
    expect(res.status).toBe(200);
    expect(await getPresets(a)).toEqual({
      day: { start: "11:30", end: "13:00", label: "lunch_break" },
      evening: { start: "16:15", end: "19:00", label: "after_4th_period" },
      night: { start: "19:00", end: "23:00", label: "after_part_time_job" },
    });
    expect((await putPresets(a, { ...UNIVERSITY, day: { start: "12:10", end: "13:00", label: "lunch_break" } })).status).toBe(400);
  });

  it("ここ暇とくり返しは、その行の今の時刻と名前で作る。名前を変えても、すでにある枠とルールは変わらない", async () => {
    const a = await u.user();
    await putPresets(a, { ...UNIVERSITY, day: { start: "11:00", end: "15:00", label: "day" } });
    // 1行めは昼のまま、2行めは4限のあと
    const created = await addPreset(a, "2026-10-12", "evening");
    expect(created.status).toBe(201);
    expect(await created.json()).toMatchObject({
      startsAt: "2026-10-12T07:15:00.000Z",
      endsAt: "2026-10-12T10:00:00.000Z",
      label: null,
      presetLabel: "after_4th_period",
    });
    expect(await (await addPreset(a, "2026-10-12", "day")).json()).toMatchObject({ label: "day", presetLabel: "day" });
    const rule = await u.call("POST", "/api/v1/recurrence-rules", { token: a.token, body: { weekday: 5, preset: "evening" } });
    expect(await rule.json()).toMatchObject({ start: "16:15", end: "19:00", label: null, presetLabel: "after_4th_period" });

    // 名前と時刻を変えても、すでにある枠とルールは作ったときのまま
    await putPresets(a, {
      day: { start: "11:00", end: "15:00", label: "day" },
      evening: { start: "15:30", end: "18:00", label: "after_school" },
      night: { start: "18:30", end: "20:30", label: "after_club" },
    });
    const items = await mine(a, 7);
    expect(items.map((i) => [i.source, i.startsAt, i.label, i.presetLabel])).toEqual([
      ["manual", "2026-10-12T02:00:00.000Z", "day", "day"],
      ["manual", "2026-10-12T07:15:00.000Z", null, "after_4th_period"],
      ["recurrence", "2026-10-16T07:15:00.000Z", null, "after_4th_period"],
    ]);
    const rules = recurrenceRuleListSchema.parse(await (await u.call("GET", "/api/v1/recurrence-rules", { token: a.token })).json());
    expect(rules.items[0]).toMatchObject({ start: "16:15", end: "19:00", label: null, presetLabel: "after_4th_period" });
  });

  it("友達の枠（みんな・友達の詳細）に学生の名前の presetLabel が出て、label は null。まとめた枠の名前が違えば null", async () => {
    const a = await u.user();
    const b = await u.user();
    await u.befriend(a, b);
    await putPresets(a, UNIVERSITY);
    await addPreset(a, "2026-10-11", "evening"); // 4限のあと 07:15〜10:00Z
    await addPreset(a, "2026-10-11", "night"); // 夜 10:00〜14:00Z（接するのでまとまる）
    await addPreset(a, "2026-10-12", "evening");
    const items = (await everyone(b, 7)).items;
    expect(items.map((i) => [i.startsAt, i.endsAt, i.label, i.presetLabel])).toEqual([
      ["2026-10-11T07:15:00.000Z", "2026-10-11T14:00:00.000Z", null, null],
      ["2026-10-12T07:15:00.000Z", "2026-10-12T10:00:00.000Z", null, "after_4th_period"],
    ]);
    const detail = slotListSchema.parse(await (await friendSlots(b, a.id)).json());
    expect(detail.items.at(-1)).toEqual({
      startsAt: "2026-10-12T07:15:00.000Z",
      endsAt: "2026-10-12T10:00:00.000Z",
      label: null,
      presetLabel: "after_4th_period",
    });
  });

  it("他人のIDでは取得・更新できない。見せていない学生の名前の枠は、Aのどの一覧にも出ない", async () => {
    const a = await u.user();
    const b = await u.user();
    await u.befriend(a, b);
    await putPresets(b, UNIVERSITY);
    // Aのトークンの PUT はAの行だけを変え、Bを指す項目は400
    expect((await putPresets(a, { ...UNIVERSITY, userId: b.id })).status).toBe(400);
    const own = await putPresets(a, {
      day: { start: "15:30", end: "18:00", label: "after_school" },
      evening: { start: "18:30", end: "20:30", label: "after_club" },
      night: { start: "21:00", end: "23:30", label: "after_part_time_job" },
    });
    expect(own.status).toBe(200);
    expect(await getPresets(b)).toEqual(UNIVERSITY);
    expect((await getPresets(a)).day.label).toBe("after_school");

    await addPreset(b, "2026-10-11", "evening");
    await u.call("POST", "/api/v1/recurrence-rules", { token: b.token, body: { weekday: 1, preset: "day" } });
    await hide(b, a);
    expect((await everyone(a, 14)).items).toHaveLength(0);
    expect(slotListSchema.parse(await (await friendSlots(a, b.id)).json()).items).toHaveLength(0);
    expect(await mine(a, 14)).toHaveLength(0);
    // 見せない相手は、ここ暇がない相手と同じ応答
    const c = await u.user();
    await u.befriend(c, a);
    expect(await (await friendSlots(a, b.id)).text()).toBe(await (await friendSlots(a, c.id)).text());
  });
});
