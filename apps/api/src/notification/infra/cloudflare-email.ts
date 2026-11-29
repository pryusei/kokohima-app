import type { Bindings } from "../../env";
import { parseMailFrom } from "../domain/mail-from";
import { MailUnavailable, type MailSender } from "./mail-sender";

// メールの送信（Cloudflare Email Service の send_email バインディング。docs/specs/T-60-cloudflare-email.md「2.」）
// 宛先・件名・本文・messageId はログに出さない。冪等キーはない（まれな二重送信を受け入れる）

/** 一時的な失敗（送れていないことが確か、または送れたか分からない）。Queue の再試行に任せる */
const TRANSIENT = new Set(["E_RATE_LIMIT_EXCEEDED", "E_INTERNAL_SERVER_ERROR", "E_EMAIL_SENDING_NOT_READY"]);
/** 1日の枠。再試行しても同じ日は通らないので limited にする */
const DAILY_LIMIT = "E_DAILY_LIMIT_EXCEEDED";

const codeOf = (e: unknown) => {
  const code = typeof e === "object" && e !== null ? (e as { code?: unknown }).code : undefined;
  return typeof code === "string" && code !== "" ? code : null;
};

export function cloudflareMailSender(env: Bindings): MailSender {
  return {
    async send(input) {
      const from = parseMailFrom(env.MAIL_FROM);
      // 差出人の設定の誤り。送らずに一時的でない失敗にする（ログは呼び出し側が code で出す）
      if (from === null) return { outcome: "rejected", code: "invalid_from" };
      try {
        await env.EMAIL.send({ from, to: input.to, subject: input.mail.subject, text: input.mail.text, html: input.mail.html });
        return { outcome: "sent", code: "ok" };
      } catch (e) {
        const code = codeOf(e);
        if (code === null) {
          // 引数の形の誤りは再試行しても直らない。ほかの code のない例外（通信の途切れなど）は再試行する
          if (e instanceof TypeError) return { outcome: "rejected", code: "invalid_argument" };
          throw new MailUnavailable("unknown");
        }
        if (TRANSIENT.has(code)) throw new MailUnavailable(code);
        if (code === DAILY_LIMIT) return { outcome: "limited", code };
        return { outcome: "rejected", code };
      }
    },
  };
}
