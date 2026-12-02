// E2E用の秘密情報（.dev.vars.e2e）を、なければその場で生成する。コミットしない（docs/specs/T-01-auth.md）
import { webcrypto } from "node:crypto";
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// 引数で書き出し先の名前を変えられる（本番と同じ形の E2E の .dev.vars.assets。T-12）。並んで起動するサーバーが同じファイルを取り合わないように
const path = join(dirname(fileURLToPath(import.meta.url)), "..", process.argv[2] ?? ".dev.vars.e2e");
if (!existsSync(path)) {
  const key = Buffer.from(webcrypto.getRandomValues(new Uint8Array(32))).toString("base64url");
  const calendarKey = Buffer.from(webcrypto.getRandomValues(new Uint8Array(32))).toString("base64url");
  writeFileSync(
    path,
    [
      `JWT_SIGNING_KEYS='{"e2e-1":"${key}"}'`,
      `CALENDAR_TOKEN_KEYS='{"e2e-1":"${calendarKey}"}'`,
      "GOOGLE_CLIENT_SECRET=e2e-unused",
      "APPLE_PRIVATE_KEY=e2e-unused",
      "",
    ].join("\n"),
    { mode: 0o600 },
  );
}
// T-06 より前に作ったファイルには、カレンダーの鍵を足す
if (!readFileSync(path, "utf8").includes("CALENDAR_TOKEN_KEYS=")) {
  const calendarKey = Buffer.from(webcrypto.getRandomValues(new Uint8Array(32))).toString("base64url");
  appendFileSync(path, `CALENDAR_TOKEN_KEYS='{"e2e-1":"${calendarKey}"}'\n`);
}
// T-07 より前に作ったファイルには、通知の鍵を足す（VAPID の鍵の組、購読の暗号化の鍵、偽の Resend 用の値）
if (!readFileSync(path, "utf8").includes("VAPID_PRIVATE_KEY=")) {
  const { generateKeyPairSync } = await import("node:crypto");
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const jwk = publicKey.export({ format: "jwk" });
  const publicRaw = Buffer.concat([
    Buffer.from([4]),
    Buffer.from(jwk.x, "base64url"),
    Buffer.from(jwk.y, "base64url"),
  ]).toString("base64url");
  const pem = privateKey.export({ type: "pkcs8", format: "pem" }).trim().replace(/\n/g, "\\n");
  const notificationKey = Buffer.from(webcrypto.getRandomValues(new Uint8Array(32))).toString("base64url");
  appendFileSync(
    path,
    [
      `VAPID_PRIVATE_KEY="${pem}"`,
      `VAPID_PUBLIC_KEY=${publicRaw}`,
      `NOTIFICATION_KEYS='{"e2e-1":"${notificationKey}"}'`,
      "RESEND_API_KEY=e2e-unused",
      "",
    ].join("\n"),
  );
}
// T-24 より前に作ったファイルには、偽の Slack の webhook を足す（E2E のエントリが slack.e2e.invalid だけを許す）
if (!readFileSync(path, "utf8").includes("CONTACT_SLACK_WEBHOOK_URL=")) {
  appendFileSync(path, "CONTACT_SLACK_WEBHOOK_URL=https://slack.e2e.invalid/services/e2e\n");
}
// T-27 より前に作ったファイルには、アイコンの画像の URL の署名の鍵を足す
if (!readFileSync(path, "utf8").includes("AVATAR_URL_KEY=")) {
  const avatarKey = Buffer.from(webcrypto.getRandomValues(new Uint8Array(32))).toString("base64url");
  appendFileSync(path, `AVATAR_URL_KEY=${avatarKey}\n`);
}
// T-29 より前に作ったファイルには、偽の Claude API のキーを足す（E2E のエントリが api.anthropic.com を偽物に向ける）
if (!readFileSync(path, "utf8").includes("ANTHROPIC_API_KEY=")) {
  appendFileSync(path, "ANTHROPIC_API_KEY=e2e-unused\n");
}
// T-32 より前に作ったファイルには、偽の LINE ログインのチャネル ID とシークレットを足す（E2E のエントリが line.e2e.invalid に向ける）
if (!readFileSync(path, "utf8").includes("LINE_CHANNEL_ID=")) {
  appendFileSync(path, "LINE_CHANNEL_ID=1000000000\nLINE_CHANNEL_SECRET=e2e-unused\n");
}
// T-48 より前に作ったファイルには、行きたいのAI提案の1人の上限を数える鍵を足す（ないと AI 提案が 503 になる）
if (!readFileSync(path, "utf8").includes("LIMIT_KEY=")) {
  const limitKey = Buffer.from(webcrypto.getRandomValues(new Uint8Array(32))).toString("base64url");
  appendFileSync(path, `LIMIT_KEY=${limitKey}\n`);
}
