import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

// migrations/0001_identity.sql（と 0016_avatar.sql）と一致させる
export const users = sqliteTable("users", {
  id: text("id").primaryKey(),
  displayName: text("display_name"),
  /** アイコンの画像（R2 の avatars/v1/<avatar_id>。T-27）。NULL ならなし */
  avatarId: text("avatar_id"),
  email: text("email"),
  timezone: text("timezone").notNull().default("Asia/Tokyo"),
  createdAt: integer("created_at").notNull(),
  updatedAt: integer("updated_at").notNull(),
  /** 退会した時刻（T-16）。NULL なら利用中 */
  withdrawnAt: integer("withdrawn_at"),
  withdrawalCompletedAt: integer("withdrawal_completed_at"),
  /** 毎分の掃除が後始末を最後に呼び直した時刻（T-16 決定事項12）。NULL なら呼び直していない */
  withdrawalRetriedAt: integer("withdrawal_retried_at"),
  /** 登録したときの来た元（SRC_SOURCES の値だけ。NULL は未分類。0029。docs/specs/T-92-signup-src-first-friend.md） */
  signupSrc: text("signup_src"),
  /** 初めて友達ができた時刻（ミリ秒。NULL はまだ。一度入れたら変えない。0029） */
  firstFriendAt: integer("first_friend_at"),
});

export const userIdentities = sqliteTable("user_identities", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull(),
  provider: text("provider").notNull(),
  subject: text("subject").notNull(),
  createdAt: integer("created_at").notNull(),
});

export const sessions = sqliteTable("sessions", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull(),
  createdAt: integer("created_at").notNull(),
  lastUsedAt: integer("last_used_at").notNull(),
  expiresAt: integer("expires_at").notNull(),
  revokedAt: integer("revoked_at"),
});

export const refreshTokens = sqliteTable("refresh_tokens", {
  id: text("id").primaryKey(),
  sessionId: text("session_id").notNull(),
  tokenHash: text("token_hash").notNull(),
  createdAt: integer("created_at").notNull(),
  expiresAt: integer("expires_at").notNull(),
  usedAt: integer("used_at"),
  replacedBy: text("replaced_by"),
  rescuedAt: integer("rescued_at"),
});

export const oauthTransactions = sqliteTable("oauth_transactions", {
  stateHash: text("state_hash").primaryKey(),
  provider: text("provider").notNull(),
  nonce: text("nonce").notNull(),
  codeVerifier: text("code_verifier").notNull(),
  bindingHash: text("binding_hash").notNull(),
  returnTo: text("return_to").notNull(),
  expiresAt: integer("expires_at").notNull(),
  /** ログインを始めたときの来た元（Cookie から。SRC_SOURCES の値だけ。0029） */
  signupSrc: text("signup_src"),
});

export const loginCodes = sqliteTable("login_codes", {
  codeHash: text("code_hash").primaryKey(),
  userId: text("user_id").notNull(),
  provider: text("provider").notNull(),
  bindingHash: text("binding_hash").notNull(),
  returnTo: text("return_to").notNull(),
  expiresAt: integer("expires_at").notNull(),
});
