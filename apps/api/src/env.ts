import type { JWTVerifyGetKey } from "jose";
import type { MailSender } from "./notification/infra/mail-sender";
import type { OutboxType } from "./shared/outbox/types";

// Workers のバインディングと設定値（docs/specs/T-01-auth.md「設定値」）
export type Bindings = {
  DB: D1Database;
  APP_ORIGIN: string;
  GOOGLE_CLIENT_ID: string;
  GOOGLE_CLIENT_SECRET: string;
  APPLE_CLIENT_ID: string;
  APPLE_TEAM_ID: string;
  APPLE_KEY_ID: string;
  APPLE_PRIVATE_KEY: string;
  JWT_SIGNING_KEYS: string;
  JWT_CURRENT_KID: string;
  /** カレンダーの更新用トークンの暗号化の鍵（kid → 32バイトのbase64 の JSON。secret） */
  CALENDAR_TOKEN_KEYS: string;
  CALENDAR_TOKEN_CURRENT_KID: string;
  /** outbox と定期の確認のメッセージ（docs/specs/T-06-calendar.md「outbox を Queues に流す」） */
  JOBS: Queue<JobMessage>;
  /** メール配信（Resend）の API キー（secret） */
  RESEND_API_KEY: string;
  /** メール配信（Cloudflare Email Service）の send_email バインディング（docs/specs/T-60-cloudflare-email.md「3.」） */
  EMAIL: SendEmail;
  /** メールをどちらで送るか。"cloudflare" なら Cloudflare、それ以外（空・未設定を含む）なら Resend（T-60「1.」） */
  MAIL_PROVIDER?: string;
  /** VAPID の秘密鍵（P-256、PKCS#8 の PEM。secret）と公開鍵（base64url、非圧縮の点） */
  VAPID_PRIVATE_KEY: string;
  VAPID_PUBLIC_KEY: string;
  VAPID_SUBJECT: string;
  /** プッシュの購読の endpoint の暗号化の鍵（kid → 32バイトのbase64 の JSON。secret） */
  NOTIFICATION_KEYS: string;
  NOTIFICATION_CURRENT_KID: string;
  MAIL_FROM: string;
  /** T-07 を有効にした時刻（Unixミリ秒の文字列）。これより前の通知だけの型の outbox の行は送らない */
  NOTIFICATION_START_AT: string;
  /** サービス全体の1日のメール数の上限（文字列の整数） */
  MAIL_DAILY_LIMIT: string;
  /** 外部の結果のキャッシュ（docs/specs/T-10-idempotency-cache-ratelimit.md） */
  CACHE?: KVNamespace;
  /** おおよその回数の上限（Rate Limiting）。認証なしの経路は IP、認証のある経路は利用者 ID をキーにする */
  RL_PUBLIC?: RateLimit;
  RL_USER?: RateLimit;
  /** 画面のエラーの受け口の、IP ごとと全体の回数の上限（docs/specs/T-18-client-errors.md「API」） */
  RL_CLIENT_ERRORS_IP?: RateLimit;
  RL_CLIENT_ERRORS_GLOBAL?: RateLimit;
  /** リンクのプレビューの画像（R2。docs/specs/T-08-link-preview.md） */
  OGP_IMAGES: R2Bucket;
  /** アイコンの画像（R2。docs/specs/T-27-avatar-upload.md） */
  AVATARS: R2Bucket;
  /** アイコンの画像の URL の署名の鍵（32バイトの base64url。secret。T-27「署名」） */
  AVATAR_URL_KEY: string;
  /** アプリ自身の登録ドメイン（カンマ区切りの小文字のホスト名）。このドメインとそのサブドメインは取りに行かない */
  LINK_PREVIEW_OWN_DOMAINS: string;
  /**
   * LINE ログインのチャネル ID とチャネルシークレット（どちらも secret。docs/specs/T-32-line-login.md「設定値」）。
   * 両方が入っているときだけ LINE ログインを動かす
   */
  LINE_CHANNEL_ID?: string;
  LINE_CHANNEL_SECRET?: string;
  /** Sign in with Apple を動かすか（"1" のときだけ。docs/specs/T-12-release.md） */
  APPLE_LOGIN_ENABLED?: string;
  /** 画面（apps/web のビルド）の静的アセット。prod と、ローカル専用の assets の環境にだけある（docs/specs/T-12-release.md「振り分け」） */
  ASSETS?: Fetcher;
  /** 問い合わせを届ける Slack の Incoming Webhook の URL（secret。docs/specs/T-24-contact.md「8.」）。ないと consumer は送らずに失敗する */
  CONTACT_SLACK_WEBHOOK_URL?: string;
  /** 行きたいのAI提案の Claude API のキー（secret。docs/specs/T-29-wish-suggestion.md「設定値」）。ないと機能を止める */
  ANTHROPIC_API_KEY?: string;
  /**
   * 行きたいのAI提案の1人の上限を数える鍵（32バイトの base64url。secret。docs/specs/T-48-prelaunch-holes.md「振る舞い 1.」）。
   * ログインの身元を HMAC にして数える。ないと機能を止める
   */
  LIMIT_KEY?: string;
  /** モデルの ID（既定 claude-sonnet-5-5。T-76）と回数の上限（既定 5・10・100）。省略できる */
  WISH_SUGGEST_MODEL?: string;
  WISH_SUGGEST_USER_DAILY_LIMIT?: string;
  WISH_SUGGEST_USER_DAILY_ATTEMPTS?: string;
  WISH_SUGGEST_GLOBAL_DAILY_LIMIT?: string;
  /**
   * 管理画面（docs/specs/T-118-admin-dashboard.md 決めたこと3）。Cloudflare Access のチームのドメイン（`<チーム名>.cloudflareaccess.com`）、
   * Access のアプリの AUD タグ、見てよいメールアドレス（カンマ区切り）。どれも wrangler secret。1つでも欠けると管理画面は 404
   */
  ACCESS_TEAM_DOMAIN?: string;
  ACCESS_AUD?: string;
  ADMIN_EMAILS?: string;
  E2E_MODE?: string;
};

export type RateLimiterName = "RL_PUBLIC" | "RL_USER" | "RL_CLIENT_ERRORS_IP" | "RL_CLIENT_ERRORS_GLOBAL";

/** 回数の上限の判定の結果。unavailable は判定できなかった（バインディングがない・例外。T-18） */
export type RateLimitOutcome = "allowed" | "limited" | "unavailable";

export type JobMessage =
  /** createdAt は outbox の行を作った時刻（T-07 の「古い outbox の行」の線引きに使う） */
  | { kind: "outbox"; id: string; type: OutboxType; payload: string; createdAt?: number }
  | { kind: "calendar_sync"; userId: string; provider: "google" }
  | { kind: "notification_deliver"; notificationId: string };

export type Viewer = { userId: string; sessionId: string };

export type AppEnv = {
  Bindings: Bindings;
  Variables: { requestId: string; viewer: Viewer; deps: AppDeps };
};

/** テストで差し替える外部への依存 */
export type AppDeps = {
  fetch: typeof fetch;
  jwks: { google: JWTVerifyGetKey; apple: JWTVerifyGetKey };
  /** Cloudflare Access の JWT の鍵の取り方（JWKS の URL から。T-118）。テストだけ手元の鍵に差し替える */
  accessJwks: (certsUrl: string) => JWTVerifyGetKey;
  now: () => number;
  google: { endpoints: GoogleEndpoints };
  /** LINE ログインの各エンドポイント。E2E では偽の経路に向ける（docs/specs/T-32-line-login.md「E2E用の偽の LINE」） */
  line: { endpoints: LineEndpoints };
  notification: {
    /** メール配信（Resend）の送信先 */
    resendUrl: string;
    /** メールを送る口の差し替え（テストと E2E の偽の口だけ。本番は持たず、MAIL_PROVIDER で選ぶ。T-60「1.」） */
    mailSender?: MailSender;
    /** プッシュの endpoint として追加で許可するホスト（E2E の偽のホストだけ。本番は空） */
    extraPushHosts: readonly string[];
    /**
     * 夜（日本時間の22時〜7時）にプッシュを鳴らさないか（T-35）。本番は true。
     * E2E だけ false にする（CI がいつ走っても、プッシュの流れを確かめられるように）
     */
    quietHours: boolean;
  };
  /** 回数の上限の判定（T-10）。E2E では上限を実質なしにする。判定できないときの扱いは rateLimit のミドルウェアが決める（T-18） */
  rateLimit: (env: Bindings, limiter: RateLimiterName, key: string) => Promise<RateLimitOutcome>;
  /** KV のキャッシュを使うか（E2E では使わない） */
  cacheEnabled: boolean;
  linkPreview: {
    /** 名前解決（DNS over HTTPS）。E2E だけ偽物に差し替える */
    resolve: (deps: AppDeps, host: string) => Promise<ResolveResult>;
    /** 取りに行ってよい URL の判定で追加で許すホスト（E2E の偽のサイトだけ。本番は空） */
    extraHosts: readonly string[];
    /** タイムアウト（ミリ秒）。1回の取得（本文を読み終えるまで）・ページか画像の全体・名前解決の1回。テストでだけ短くする */
    timeouts: { fetchMs: number; totalMs: number; dnsMs: number };
  };
  /**
   * 問い合わせの webhook の許す宛先（T-24「振る舞い 3.」）。既定は hooks.slack.com の /services/。
   * 差し替えるのは E2E のエントリ（src/e2e/entry.ts）だけ（環境変数では切り替えない）
   */
  contactWebhookTarget: ContactWebhookTarget;
  /** 問い合わせの公開の日（Unix ミリ秒。null は未定）。既定は packages/shared の contactStartAt()。E2E のエントリだけが 0 にする */
  contactStartAt: number | null;
  /** ブロックと通報を始める日（Unix ミリ秒。null は未定。T-33「振る舞い 8.」）。既定は packages/shared の safetyStartAt()。E2E のエントリだけが 0 にする */
  safetyStartAt: number | null;
  /** 行きたいのAI提案（T-29）。全体の時間の上限（ミリ秒）。テストでだけ短くする */
  wishSuggest: { timeoutMs: number };
};

export type ContactWebhookTarget = { hostname: string; pathPrefix: string };

/** 名前解決の結果。addresses は A・AAAA の data。not_found は NXDOMAIN、error は SERVFAIL・タイムアウトなど */
export type ResolveResult =
  | { kind: "ok"; addresses: string[] }
  | { kind: "not_found" }
  | { kind: "error" };

/** Google の各エンドポイント。E2E では偽の経路に向ける（docs/specs/T-06-calendar.md「E2E用の偽のGoogle」） */
export type GoogleEndpoints = {
  /** 利用者のブラウザが画面遷移する認可の画面 */
  authorize: string;
  token: string;
  revoke: string;
  /** Calendar API の基点（末尾の / なし） */
  calendar: string;
};

export const GOOGLE_ENDPOINTS: GoogleEndpoints = {
  authorize: "https://accounts.google.com/o/oauth2/v2/auth",
  token: "https://oauth2.googleapis.com/token",
  revoke: "https://oauth2.googleapis.com/revoke",
  calendar: "https://www.googleapis.com/calendar/v3",
};

/** LINE ログイン（v2.1）の各エンドポイント（docs/specs/T-32-line-login.md） */
export type LineEndpoints = {
  /** 利用者のブラウザが画面遷移する認可の画面 */
  authorize: string;
  token: string;
  /** IDトークンの検証 */
  verify: string;
};

export const LINE_ENDPOINTS: LineEndpoints = {
  authorize: "https://access.line.me/oauth2/v2.1/authorize",
  token: "https://api.line.me/oauth2/v2.1/token",
  verify: "https://api.line.me/oauth2/v2.1/verify",
};
