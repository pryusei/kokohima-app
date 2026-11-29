import type { AppDeps, Bindings } from "../../env";
import type { Mail } from "../domain/mail";
import { cloudflareMailSender } from "./cloudflare-email";
import { resendMailSender } from "./resend";

// メールを送る口（docs/specs/T-60-cloudflare-email.md「1.」）。application はこの口だけを呼び、どちらで送るかを知らない

/**
 * sent：送れた。rejected：一時的でない失敗（宛先が不正、設定の誤りなど）。
 * limited：Cloudflare の1日の枠に当たった（Resend の実装は返さない）。一時的な失敗は MailUnavailable を投げる。
 * code はログに出す短い記号（Resend は状態コードの文字列、Cloudflare は E_...・invalid_argument・invalid_from）
 */
export type MailSendResult = { outcome: "sent" | "rejected" | "limited"; code: string };

export type MailSendInput = { to: string; mail: Mail; idempotencyKey: string };

export type MailSender = { send(input: MailSendInput): Promise<MailSendResult> };

/** 一時的な失敗（Queue の再試行に任せる） */
export class MailUnavailable extends Error {
  constructor(readonly code: string) {
    super("mail_unavailable");
  }
}

/**
 * どちらで送るかを選ぶ。テストと E2E は deps.notification.mailSender で偽の口を渡せる。
 * MAIL_PROVIDER が "cloudflare" なら Cloudflare、それ以外（空・未設定を含む）なら Resend
 */
export function mailSenderFor(env: Bindings, deps: AppDeps): MailSender {
  if (deps.notification.mailSender) return deps.notification.mailSender;
  return env.MAIL_PROVIDER === "cloudflare" ? cloudflareMailSender(env) : resendMailSender(env, deps);
}
