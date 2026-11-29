import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { E2E_NOTIFICATION_DEPS, e2eMailSender } from "./notifications";

// E2E用の偽のメールを送る口（docs/specs/T-60-cloudflare-email.md「1.」）

describe("e2eMailSender", () => {
  it("E2E のエントリは送る口の手前で偽の口に差し替える", () => {
    expect(E2E_NOTIFICATION_DEPS.mailSender).toBe(e2eMailSender);
  });

  it("呼ばれるたびに主キーのない e2e_mails に1行を書き、同じ冪等キーでもまとめない", async () => {
    const to = `${crypto.randomUUID()}@mail.test`;
    const input = { to, mail: { subject: "件名", text: "本文", html: "<p>本文</p>" }, idempotencyKey: "same-key" };
    expect(await e2eMailSender.send(input)).toEqual({ outcome: "sent", code: "e2e" });
    await e2eMailSender.send(input);
    const { results } = await env.DB.prepare("SELECT subject, body FROM e2e_mails WHERE recipient = ?1").bind(to).all();
    expect(results).toEqual([
      { subject: "件名", body: "本文" },
      { subject: "件名", body: "本文" },
    ]);
  });
});
