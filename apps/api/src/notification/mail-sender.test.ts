import { env } from "cloudflare:workers";
import wranglerConfig from "../../wrangler.jsonc?raw";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createHarness } from "../../test/identity-harness";
import { stripJsonc } from "../../test/jsonc";
import { makeUsers, type User } from "../../test/users";
import { handleJob } from "../jobs/consumer";
import type { Bindings } from "../env";
import type { OutboxType } from "../shared/outbox/types";
import { deliver } from "./application/delivery";
import { parseMailFrom } from "./domain/mail-from";
import { mailSenderFor, MailUnavailable, type MailSender } from "./infra/mail-sender";

// メールを送る口と Cloudflare Email Service の実装（docs/specs/T-60-cloudflare-email.md「1.」「2.」「3.」「4.」）。
// 時計は 2026-10-10T00:00:00Z（土曜、東京は 09:00）

let h: Awaited<ReturnType<typeof createHarness>>;
let u: ReturnType<typeof makeUsers>;
let email: ReturnType<typeof fakeEmail>;

/** 偽の send_email バインディング。next に入れた例外を1回ずつ投げる */
function fakeEmail() {
  const calls: EmailMessageBuilder[] = [];
  const sent: EmailMessageBuilder[] = [];
  const next: unknown[] = [];
  let delayMs = 0;
  const binding = {
    send: async (m: EmailMessageBuilder) => {
      calls.push(m);
      if (delayMs > 0) await new Promise((r) => setTimeout(r, delayMs));
      if (next.length > 0) throw next.shift();
      sent.push(m);
      return { messageId: `m-${calls.length}` };
    },
  } as unknown as SendEmail;
  return {
    calls,
    sent,
    next,
    binding,
    setDelay: (ms: number) => {
      delayMs = ms;
    },
  };
}
const coded = (code: string) => Object.assign(new Error(`${code}: failed`), { code });

beforeEach(async () => {
  h = await createHarness();
  u = makeUsers(h);
  email = fakeEmail();
  Object.assign(h.bindings, { MAIL_PROVIDER: "cloudflare", EMAIL: email.binding } satisfies Partial<Bindings>);
  await env.DB.prepare("DELETE FROM notification_daily_counts WHERE user_id = ''").run();
});

const MIN = 60 * 1000;
const DAY = 24 * 60 * MIN;
const T = (s: string, day = "11") => `2026-10-${day}T${s}:00.000Z`;

const mailOf = (who: User) => `${who.id}@mail.test`;
async function person(name: string) {
  const who = await u.user(name);
  await env.DB.prepare("UPDATE users SET email = ?2 WHERE id = ?1").bind(who.id, mailOf(who)).run();
  return who;
}
const setCount = (userId: string, channel: string, count: number) =>
  env.DB.prepare(
    `INSERT INTO notification_daily_counts (user_id, day, channel, count) VALUES (?1, '2026-10-10', ?2, ?3)
     ON CONFLICT (user_id, day, channel) DO UPDATE SET count = ?3`,
  )
    .bind(userId, channel, count)
    .run();
const countOf = async (userId: string, channel: string) =>
  (
    await env.DB.prepare("SELECT count FROM notification_daily_counts WHERE user_id = ?1 AND day = '2026-10-10' AND channel = ?2")
      .bind(userId, channel)
      .first<{ count: number }>()
  )?.count ?? 0;

/** 関係する ID を含む未処理のイベントを consumer に渡す。届けるメッセージは Queue（h.jobs）に残す */
async function dispatch(idPart: string, types?: string[]) {
  h.clock.now += 1;
  const { results } = await env.DB.prepare(
    "SELECT id, type, payload FROM outbox WHERE payload LIKE ?1 AND processed_at IS NULL ORDER BY created_at, rowid",
  )
    .bind(`%${idPart}%`)
    .all<{ id: string; type: OutboxType; payload: string }>();
  for (const r of results) {
    if (types && !types.includes(r.type)) continue;
    await handleJob(h.ctx, { kind: "outbox", id: r.id, type: r.type, payload: r.payload });
    await env.DB.prepare("UPDATE outbox SET processed_at = ?2 WHERE id = ?1").bind(r.id, h.clock.now).run();
  }
}
async function drain() {
  while (h.jobs.length > 0) {
    const job = h.jobs.shift();
    if (job?.kind === "notification_deliver") await handleJob(h.ctx, job);
  }
}
async function flush(idPart: string, types?: string[]) {
  await dispatch(idPart, types);
  await drain();
}

const rowsOf = async (who: User) =>
  (
    await env.DB.prepare("SELECT * FROM notifications WHERE user_id = ?1 ORDER BY inserted_at, id").bind(who.id).all<{
      id: string;
      kind: string;
      channel: string | null;
      outcome: string | null;
      delivered_at: number | null;
    }>()
  ).results;

async function invite(from: User, to: User, startsAt = T("02:00"), endsAt = T("03:00")) {
  const res = await u.call("POST", "/api/v1/direct-invites", {
    token: from.token,
    body: { recipientId: to.id, startsAt, endsAt, message: "ひみつのひとこと" },
  });
  expect(res.status).toBe(201);
  return ((await res.json()) as { id: string }).id;
}

async function pair() {
  const a = await person("あき");
  const b = await person("べに");
  await u.befriend(a, b);
  await flush(a.id, ["FriendshipEstablished"]);
  email.calls.length = 0;
  email.sent.length = 0;
  await env.DB.prepare("DELETE FROM notification_daily_counts WHERE user_id IN (?1, ?2)").bind(a.id, b.id).run();
  return { a, b };
}

/** b に2つめのセッションを足して、新しい端末でのログインのお知らせを届ける */
async function newLogin(b: User) {
  const sessionId = `second-session-${b.id}-${crypto.randomUUID()}`;
  await env.DB.prepare("INSERT INTO sessions (id, user_id, created_at, last_used_at, expires_at) VALUES (?1, ?2, ?3, ?3, ?4)")
    .bind(sessionId, b.id, h.clock.now + 1, h.clock.now + DAY)
    .run();
  await handleJob(h.ctx, {
    kind: "outbox",
    id: crypto.randomUUID(),
    type: "SessionStarted",
    payload: JSON.stringify({
      userId: b.id,
      sessionId,
      provider: "google",
      deviceSummary: "Chrome / macOS",
      occurredAt: new Date(h.clock.now).toISOString(),
    }),
  });
  await drain();
}

const logLines = (log: { mock: { calls: unknown[][] } }) => log.mock.calls.flat().map(String).join("\n");

describe("wrangler の設定（T-60「3.」）", () => {
  type SendEmailBinding = { name: string; allowed_sender_addresses?: string[]; remote?: boolean };
  type Env = { vars?: Record<string, string>; send_email?: SendEmailBinding[] };
  const config = JSON.parse(stripJsonc(wranglerConfig)) as Env & { env: Record<string, Env> };
  const all: [string, Env][] = [["(トップレベル)", config], ...Object.entries(config.env)];

  it("すべての環境（既定・e2e・assets・staging・prod）に send_email の EMAIL がある", () => {
    expect(Object.keys(config.env).sort()).toEqual(["assets", "e2e", "prod", "staging"]);
    for (const [name, e] of all) {
      expect(
        e.send_email?.map((b) => b.name),
        name,
      ).toEqual(["EMAIL"]);
      // ローカル・e2e・assets は wrangler dev のまねで送らない
      expect(e.send_email?.[0]?.remote, name).toBeUndefined();
    }
  });

  it("prod の allowed_sender_addresses は notify@kokohima.app だけで、prod の MAIL_FROM のアドレスと同じ", () => {
    const prod = config.env.prod;
    expect(prod?.send_email?.[0]?.allowed_sender_addresses).toEqual(["notify@kokohima.app"]);
    const from = parseMailFrom(prod?.vars?.MAIL_FROM);
    expect(typeof from === "object" && from !== null ? from.email : from).toBe("notify@kokohima.app");
  });

  it("各環境の MAIL_PROVIDER は \"resend\"（実装PR①）", () => {
    for (const [name, e] of all) expect(e.vars?.MAIL_PROVIDER, name).toBe("resend");
  });
});

describe("口の選び方（mailSenderFor）", () => {
  const mail = { subject: "件名", text: "本文", html: "<p>本文</p>" };
  const via = async (provider: string | undefined) => {
    const before = { cf: email.sent.length, resend: h.delivery.state.mails.length };
    const bindings: Bindings = { ...h.bindings, MAIL_PROVIDER: provider };
    await mailSenderFor(bindings, h.deps).send({ to: "x@mail.test", mail, idempotencyKey: "k" });
    if (email.sent.length > before.cf) return "cloudflare";
    if (h.delivery.state.mails.length > before.resend) return "resend";
    return "none";
  };

  it("\"cloudflare\" だけ Cloudflare、\"resend\"・空・未設定は Resend（実装PR①）", async () => {
    expect(await via("cloudflare")).toBe("cloudflare");
    expect(await via("resend")).toBe("resend");
    expect(await via("")).toBe("resend");
    expect(await via(undefined)).toBe("resend");
  });

  it("deps.notification.mailSender があれば、MAIL_PROVIDER によらずそれを使う（テストと E2E の偽の口）", async () => {
    const fake: MailSender = { send: async () => ({ outcome: "sent", code: "fake" }) };
    const deps = { ...h.deps, notification: { ...h.deps.notification, mailSender: fake } };
    for (const p of ["cloudflare", "resend", undefined]) expect(mailSenderFor({ ...h.bindings, MAIL_PROVIDER: p }, deps)).toBe(fake);
  });
});

describe("Cloudflare で送る", () => {
  it("from は { email, name }、宛先は受け取り手本人のアドレス1つ、件名・text・html は mailFor のまま。ほかの項目は付けない", async () => {
    const { a, b } = await pair();
    await flush(await invite(a, b));
    expect(email.sent).toHaveLength(1);
    const [m] = email.sent;
    expect(m?.from).toEqual({ email: "notify@kokohima.test", name: "ここ暇" });
    expect(m?.to).toBe(mailOf(b));
    expect(m?.subject).toBe("ここ暇：新しいお知らせがあります");
    expect(m?.text).toContain("誘いが届きました");
    expect(m?.html).toContain("<!DOCTYPE html>");
    expect(Object.keys(m ?? {}).sort()).toEqual(["from", "html", "subject", "text", "to"]);
    // 相手の名前・ひとことを入れない。送り手（a）のアドレスには送らない
    expect(JSON.stringify(m)).not.toMatch(/あき|ひみつ/);
    expect(JSON.stringify(email.calls)).not.toContain(mailOf(a));
    expect((await rowsOf(b)).at(-1)).toMatchObject({ kind: "invite_received", channel: "email", outcome: "sent" });
    // Resend には送らない
    expect(h.delivery.state.mails).toHaveLength(0);
  });

  it("MAIL_PROVIDER が \"resend\" なら Resend で送り、EMAIL を呼ばない", async () => {
    h.bindings.MAIL_PROVIDER = "resend";
    const { a, b } = await pair();
    h.delivery.state.mails.length = 0;
    await flush(await invite(a, b));
    expect(email.calls).toHaveLength(0);
    expect(h.delivery.state.mails.map((m) => m.to)).toEqual([[mailOf(b)]]);
    expect((await rowsOf(b)).at(-1)).toMatchObject({ channel: "email", outcome: "sent" });
  });

  it("MAIL_FROM がアドレスだけなら、文字列の from で渡す", async () => {
    h.bindings.MAIL_FROM = "notify@kokohima.test";
    const { a, b } = await pair();
    await flush(await invite(a, b));
    expect(email.sent[0]?.from).toBe("notify@kokohima.test");
  });

  it("MAIL_FROM が分けられない値なら、send を呼ばずに failed にし、invalid_from をログに出す", async () => {
    const log = vi.spyOn(console, "log");
    const { a, b } = await pair();
    for (const [i, from] of ["ここ暇 <notify@kokohima.test", ""].entries()) {
      h.bindings.MAIL_FROM = from;
      await flush(await invite(a, b, T(`0${i + 2}:00`, "12"), T(`0${i + 2}:30`, "12")));
      expect((await rowsOf(b)).at(-1)).toMatchObject({ channel: "email", outcome: "failed" });
    }
    expect(email.calls).toHaveLength(0);
    expect(logLines(log)).toContain('"event":"notification_mail_rejected","kind":"invite_received","code":"invalid_from"');
    log.mockRestore();
  });
});

describe("失敗の分け方", () => {
  it("E_RATE_LIMIT_EXCEEDED・E_INTERNAL_SERVER_ERROR・E_EMAIL_SENDING_NOT_READY・code のない例外は再試行する。再試行で送れたら sent で1通", async () => {
    const { a, b } = await pair();
    let n = 2;
    for (const failure of [
      coded("E_RATE_LIMIT_EXCEEDED"),
      coded("E_INTERNAL_SERVER_ERROR"),
      coded("E_EMAIL_SENDING_NOT_READY"),
      new Error("network connection lost"),
    ]) {
      email.next.push(failure);
      await dispatch(await invite(a, b, T(`0${n}:00`, "12"), T(`0${n++}:30`, "12")));
      const [job] = h.jobs.splice(0);
      if (job?.kind !== "notification_deliver") throw new Error("no deliver job");
      await expect(handleJob(h.ctx, job)).rejects.toBeInstanceOf(MailUnavailable);
      const row = (await rowsOf(b)).at(-1);
      expect(row).toMatchObject({ delivered_at: null });
      // Queue の再試行
      const sentBefore = email.sent.length;
      await handleJob(h.ctx, job);
      expect(email.sent.length - sentBefore).toBe(1);
      expect((await rowsOf(b)).at(-1)).toMatchObject({ id: row?.id, channel: "email", outcome: "sent" });
    }
  });

  it("code のない TypeError（引数の形の誤り）は failed（invalid_argument）で、再試行しない", async () => {
    const log = vi.spyOn(console, "log");
    const { a, b } = await pair();
    email.next.push(new TypeError("Cannot read properties of undefined"));
    await flush(await invite(a, b));
    expect((await rowsOf(b)).at(-1)).toMatchObject({ channel: "email", outcome: "failed" });
    expect(email.calls).toHaveLength(1);
    expect(logLines(log)).toContain('"event":"notification_mail_rejected","kind":"invite_received","code":"invalid_argument"');
    log.mockRestore();
  });

  it("E_DAILY_LIMIT_EXCEEDED は limited。notification_mail_provider_limit を種類だけで出し、日ごとの数は戻さない。新しい端末でのログインも limited", async () => {
    const log = vi.spyOn(console, "log");
    const { a, b } = await pair();
    const globalBefore = await countOf("", "email");
    email.next.push(coded("E_DAILY_LIMIT_EXCEEDED"));
    await flush(await invite(a, b));
    expect((await rowsOf(b)).at(-1)).toMatchObject({ kind: "invite_received", channel: "email", outcome: "limited" });
    expect(await countOf(b.id, "email")).toBe(1);
    expect(await countOf("", "email")).toBe(globalBefore + 1);

    email.next.push(coded("E_DAILY_LIMIT_EXCEEDED"));
    await newLogin(b);
    expect((await rowsOf(b)).find((r) => r.kind === "new_login")).toMatchObject({ channel: "email", outcome: "limited" });
    expect(email.sent).toHaveLength(0);

    const lines = log.mock.calls.flat().map(String).filter((l) => l.includes('"event":"notification_mail_provider_limit"'));
    expect(lines.map((l) => JSON.parse(l) as unknown)).toEqual([
      { event: "notification_mail_provider_limit", kind: "invite_received" },
      { event: "notification_mail_provider_limit", kind: "new_login" },
    ]);
    expect(logLines(log)).not.toContain("notification_mail_rejected");
    log.mockRestore();
  });

  it("E_RECIPIENT_SUPPRESSED・E_SENDER_NOT_VERIFIED は failed。ログに code が出て、宛先・件名は出ない", async () => {
    const log = vi.spyOn(console, "log");
    const { a, b } = await pair();
    let n = 2;
    for (const code of ["E_RECIPIENT_SUPPRESSED", "E_SENDER_NOT_VERIFIED"]) {
      email.next.push(coded(code));
      await flush(await invite(a, b, T(`0${n}:00`, "12"), T(`0${n++}:30`, "12")));
      expect((await rowsOf(b)).at(-1)).toMatchObject({ channel: "email", outcome: "failed" });
      expect(logLines(log)).toContain(`"event":"notification_mail_rejected","kind":"invite_received","code":"${code}"`);
    }
    expect(email.calls).toHaveLength(2);
    const lines = logLines(log);
    expect(lines).not.toContain(mailOf(b));
    expect(lines).not.toContain("ここ暇：");
    expect(lines).not.toContain("notify@");
    log.mockRestore();
  });
});

describe("二重に送らないこと（T-60「2.」）", () => {
  it("届け終えたお知らせを2回目に受けても send を呼ばない", async () => {
    const { a, b } = await pair();
    await dispatch(await invite(a, b));
    const [job] = h.jobs.splice(0);
    if (job?.kind !== "notification_deliver") throw new Error("no deliver job");
    await handleJob(h.ctx, job);
    await handleJob(h.ctx, job);
    expect(email.calls).toHaveLength(1);
  });

  it("同じお知らせの deliver を並行して2回呼んだとき、send は2回まで呼ばれてよい。行は1つで sent、日ごとの数は1つだけ増え、エラーにならない", async () => {
    const { a, b } = await pair();
    await dispatch(await invite(a, b));
    const [job] = h.jobs.splice(0);
    if (job?.kind !== "notification_deliver") throw new Error("no deliver job");
    const userBefore = await countOf(b.id, "email");
    const globalBefore = await countOf("", "email");
    email.setDelay(20);
    await expect(Promise.all([deliver(h.ctx, job.notificationId), deliver(h.ctx, job.notificationId)])).resolves.toBeDefined();
    expect(email.calls.length).toBeGreaterThanOrEqual(1);
    expect(email.calls.length).toBeLessThanOrEqual(2);
    expect((await rowsOf(b)).filter((r) => r.kind === "invite_received")).toEqual([
      expect.objectContaining({ channel: "email", outcome: "sent" }),
    ]);
    // 1人の1日の数も、サービス全体の1日の数も、お知らせ1件につき1つだけ増える
    expect(await countOf(b.id, "email")).toBe(userBefore + 1);
    expect(await countOf("", "email")).toBe(globalBefore + 1);
  });
});

describe("上限（T-60「4.」。T-07 決定事項8 のまま）", () => {
  it("1人の1日の上限（10件）に達していれば、Cloudflare に送らずに limited", async () => {
    const { a, b } = await pair();
    await setCount(b.id, "email", 10);
    await flush(await invite(a, b));
    expect((await rowsOf(b)).at(-1)).toMatchObject({ channel: "email", outcome: "limited" });
    expect(email.calls).toHaveLength(0);
  });

  it("サービス全体の1日のメール数を超えたら送らない。新しい端末でのログインだけは Cloudflare で送る", async () => {
    const { a, b } = await pair();
    await setCount("", "email", 90);
    await flush(await invite(a, b));
    expect((await rowsOf(b)).at(-1)).toMatchObject({ channel: "email", outcome: "limited" });
    expect(email.calls).toHaveLength(0);
    await newLogin(b);
    expect(email.sent.map((m) => m.subject)).toEqual(["ここ暇：新しい端末でログインがありました"]);
    expect(email.sent[0]?.to).toBe(mailOf(b));
  });
});
