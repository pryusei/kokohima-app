import { env } from "cloudflare:workers";
import type { Context } from "hono";
import type { AppEnv } from "../env";
import { getNotificationAddress } from "../identity/application/auth";
import { handleJob } from "../jobs/consumer";
import type { MailSender } from "../notification/infra/mail-sender";
import { sha256 } from "../shared/crypto";

// E2E用の偽のメール配信・偽のプッシュのサービス（docs/specs/T-07-notification.md「E2E用の偽のメール・プッシュ」）
// src/e2e/entry.ts からだけ読み込む。送った中身は、このファイルだけが作る表に残す（本番のマイグレーションには入れない）

/** 使わない（メールは送る口の手前で e2eMailSender に差し替える）。Resend を外す実装PR④で消す（docs/specs/T-60-cloudflare-email.md「8.」） */
const FAKE_MAIL_HOST = "resend.e2e.invalid";
export const E2E_PUSH_HOST = "push.e2e.invalid";

async function ensureTables() {
  await env.DB.batch([
    // 主キーを持たない（前の形の e2e_sent_mails とは別の表。T-60「1.」）
    env.DB.prepare("CREATE TABLE IF NOT EXISTS e2e_mails (recipient TEXT NOT NULL, subject TEXT NOT NULL, body TEXT NOT NULL)"),
    env.DB.prepare("CREATE TABLE IF NOT EXISTS e2e_sent_pushes (endpoint_hash TEXT NOT NULL, body_length INTEGER NOT NULL)"),
  ]);
}

/**
 * E2E用の偽のメールを送る口（docs/specs/T-60-cloudflare-email.md「1.」）。Resend か Cloudflare かによらず、送る口の手前で差し替える。
 * 呼ばれるたびに1行を書き、冪等キーでまとめない（二重送信を隠さない。プッシュと同じ）
 */
export const e2eMailSender: MailSender = {
  async send(input) {
    await ensureTables();
    await env.DB.prepare("INSERT INTO e2e_mails (recipient, subject, body) VALUES (?1, ?2, ?3)")
      .bind(input.to, input.mail.subject, input.mail.text)
      .run();
    return { outcome: "sent", code: "e2e" };
  },
};

export const E2E_NOTIFICATION_DEPS = {
  resendUrl: `https://${FAKE_MAIL_HOST}/emails`,
  mailSender: e2eMailSender,
  extraPushHosts: [E2E_PUSH_HOST],
  // CI がいつ走っても、プッシュの流れを確かめられるように、夜に鳴らさない決まりを外す（T-35。単体テストで確かめる）
  quietHours: false,
} as const;

/** 偽の宛先への fetch を受ける。ほかの宛先なら null */
export async function e2eNotificationFetch(url: URL, init: RequestInit | undefined): Promise<Response | null> {
  if (url.host === E2E_PUSH_HOST) {
    await ensureTables();
    const bodyLength = init?.body instanceof Uint8Array ? init.body.byteLength : init?.body == null ? 0 : String(init.body).length;
    await env.DB.prepare("INSERT INTO e2e_sent_pushes (endpoint_hash, body_length) VALUES (?1, ?2)")
      .bind(await sha256(url.toString()), bodyLength)
      .run();
    return new Response(null, { status: 201 });
  }
  return null;
}

/**
 * 閲覧者宛ての、まだ届けていないお知らせを、Queue を通さずにすぐ届ける（outbox の drain のあとに呼ぶ）。
 * 並んで走るほかのテストのお知らせには触れない
 */
export async function e2eDeliverPending(c: Context<AppEnv>) {
  const { results } = await c.env.DB.prepare(
    "SELECT id FROM notifications WHERE user_id = ?1 AND delivered_at IS NULL ORDER BY inserted_at, id LIMIT 200",
  )
    .bind(c.var.viewer.userId)
    .all<{ id: string }>();
  for (const r of results) {
    await handleJob({ env: c.env, deps: c.var.deps }, { kind: "notification_deliver", notificationId: r.id });
  }
  return results.length;
}

/** 閲覧者に送ったメールと、閲覧者の購読に送ったプッシュ */
export async function e2eNotificationsSent(c: Context<AppEnv>) {
  await ensureTables();
  const userId = c.var.viewer.userId;
  const address = await getNotificationAddress(c.env, userId);
  const mails = address
    ? (await c.env.DB.prepare("SELECT subject, body FROM e2e_mails WHERE recipient = ?1").bind(address).all<{ subject: string; body: string }>())
        .results
    : [];
  const pushes = (
    await c.env.DB.prepare(
      `SELECT p.body_length AS bodyLength FROM e2e_sent_pushes p
       WHERE p.endpoint_hash IN (SELECT endpoint_hash FROM push_subscriptions WHERE user_id = ?1)`,
    )
      .bind(userId)
      .all<{ bodyLength: number }>()
  ).results;
  return c.json({ mails, pushes });
}
