import type { SignupRoute } from "../../analytics/domain/landingSource";
import { parseSignupSrc, type SignupSrc } from "../../analytics/domain/signupSrc";
import { wakeConnectionsStatement } from "../../calendar/application/dormancy";
import type { AppDeps, Bindings, Viewer } from "../../env";
import { randomToken, sha256, timingSafeEqual } from "../../shared/crypto";
import { deviceSummary } from "../domain/deviceSummary";
import { type Provider, verifiedEmail } from "../domain/idTokenClaims";
import {
  decideRacedRefresh,
  decideRefresh,
  nextTokenExpiry,
  RACED_CHAIN_LIMIT,
  type RefreshDecision,
  SESSION_TTL_MS,
} from "../domain/refresh";
import { sanitizeReturnTo } from "../domain/returnTo";
import { issueAccessToken } from "../infra/accessToken";
import { avatarUrlFor } from "./avatar";
import { authorizeUrl, exchangeCode, LoginFailed, type OidcProviderName } from "../infra/oidc";
import { bindingCookieName } from "../domain/bindingCookie";
import { deleteSubscriptionsOf, deleteSubscriptionsOfSession } from "../../notification/application/subscriptions";
import * as repo from "../infra/repository";
import { logEvent } from "../../shared/log/log";
import type { LoginFailureReason } from "../../shared/log/events";

// 認証のユースケース（docs/specs/T-01-auth.md「振る舞い」）

export const OAUTH_TX_TTL_MS = 10 * 60 * 1000;
export const LOGIN_CODE_TTL_MS = 60 * 1000;

type Ctx = { env: Bindings; deps: AppDeps };

/**
 * その方法のログインを使えるか。Apple は APPLE_LOGIN_ENABLED が "1" のときだけ（それ以外は止める。T-12）。
 * LINE はチャネル ID とチャネルシークレット（secret）の両方が入っているときだけ（T-32「設定値」）
 */
export function providerEnabled(env: Bindings, provider: OidcProviderName): boolean {
  if (provider === "apple") return env.APPLE_LOGIN_ENABLED === "1";
  if (provider === "line") return !!env.LINE_CHANNEL_ID && !!env.LINE_CHANNEL_SECRET;
  return true;
}

export type IssuedSession = {
  refreshToken: string;
  refreshExpiresAt: number;
  accessToken: string;
  expiresAt: string;
};

/** 止めたログインの方法なら null（何も書かない） */
export async function startLogin(
  ctx: Ctx,
  provider: OidcProviderName,
  returnTo: string | undefined,
  /** 来た元（Cookie・ログインの画面の src・リンクの Cookie から。決めた種類だけ。T-92 決めたこと2・docs/specs/T-125-signup-src-fix.md 決めたこと6） */
  signupSrc: SignupSrc | null = null,
  /** LINE の自動ログインを止めるか（docs/specs/T-124-login-binding.md 決めたこと5。判定は呼び出し側） */
  opts: { disableAutoLogin?: boolean } = {},
) {
  if (!providerEnabled(ctx.env, provider)) return null;
  const now = ctx.deps.now();
  const state = randomToken();
  const nonce = randomToken();
  const codeVerifier = randomToken();
  const binding = randomToken();
  const stateHash = await sha256(state);
  await repo.saveOauthTransaction(repo.db(ctx.env.DB), {
    stateHash,
    provider,
    nonce,
    codeVerifier,
    bindingHash: await sha256(binding),
    returnTo: sanitizeReturnTo(returnTo, ctx.env.APP_ORIGIN),
    expiresAt: now + OAUTH_TX_TTL_MS,
    signupSrc,
  });
  const redirectUrl = await authorizeUrl(ctx.env, ctx.deps, provider, {
    state,
    nonce,
    codeVerifier,
    disableAutoLogin: opts.disableAutoLogin,
  });
  // 結びつけ Cookie は試行ごとの名前で出す（決めたこと1。複数タブ・二重タップで互いを壊さない）
  return { redirectUrl, binding, bindingCookieName: bindingCookieName(stateHash) };
}

/**
 * ログインの戻りの結果。ok は完了コードと、利用者を新しく作ったか。failed は失敗の理由（ログ login_failed と同じ値）。
 * disabled は止めたログインの方法（何もしない・ログも出さない）。呼び出し側は失敗の理由を応答で区別させない
 * （理由は数える（docs/specs/T-85-signup-funnel.md「振る舞い 3.」）のとログにだけ使う）
 */
export type CallbackResult =
  | {
      kind: "ok";
      loginCode: string;
      created: boolean;
      /** 完了用の結びつけ Cookie の名前と値（決めたこと2。呼び出し側が設定する） */
      binding: string;
      bindingCookieName: string;
    }
  | { kind: "failed"; reason: LoginFailureReason | "unexpected"; returnTo?: string }
  | { kind: "disabled" };

/**
 * 成功すれば完了コードを返す。失敗の理由は呼び出し側に区別させない（ログには種類だけを出す）。
 * signupRoute は、新しい利用者を作ったときの登録した数の経路（招待・輪の Cookie の有無。docs/specs/T-83-landing-source-count.md「振る舞い 4.」）
 */
export async function handleCallback(
  ctx: Ctx,
  provider: OidcProviderName,
  params: { code?: string; state?: string; error?: string },
  bindingCookie: string | undefined,
  signupRoute: SignupRoute,
): Promise<CallbackResult> {
  if (!providerEnabled(ctx.env, provider)) return { kind: "disabled" };
  // 失敗しても行き先に戻れるよう、トランザクションが読めたら returnTo を返す（決めたこと6）
  let returnTo: string | undefined;
  try {
    const now = ctx.deps.now();
    const db = repo.db(ctx.env.DB);
    if (params.code && params.code.length > 2048) throw new LoginFailed("params_too_long");
    if (params.state && params.state.length > 128) throw new LoginFailed("params_too_long");
    const stateHash = params.state ? await sha256(params.state) : null;
    // まず消費せずに読む（決めたこと4。結びつけ照合を通ってから消費する）
    const tx = stateHash ? await repo.findOauthTransaction(db, stateHash, now) : null;
    const bindingOk =
      !!tx &&
      tx.provider === provider &&
      !!bindingCookie &&
      timingSafeEqual(await sha256(bindingCookie), tx.bindingHash);
    if (tx && tx.provider === provider) returnTo = tx.returnTo;
    if (params.error) {
      // プロバイダ側の取消など。照合を通った場合だけ消費する（決めたこと4）
      if (bindingOk && stateHash) await repo.takeOauthTransaction(db, stateHash, now);
      throw new LoginFailed("provider_error");
    }
    if (!params.code || !params.state || !stateHash) throw new LoginFailed("missing_params");
    if (!tx || tx.provider !== provider) throw new LoginFailed("state_invalid");
    if (!bindingOk) throw new LoginFailed("binding_mismatch");
    const taken = await repo.takeOauthTransaction(db, stateHash, now);
    if (!taken) throw new LoginFailed("state_invalid");

    const claims = await exchangeCode(ctx.env, ctx.deps, provider, {
      code: params.code,
      codeVerifier: taken.codeVerifier,
      nonce: taken.nonce,
    });
    const { userId, created } = await repo.findOrCreateUser(
      db,
      provider,
      claims.sub,
      verifiedEmail(provider, claims),
      ctx.deps.now(),
      signupRoute,
      // ログインを始めたときの来た元を、作ったときだけ利用者に移す（既存の利用者には上書きしない。決めたこと3）
      parseSignupSrc(taken.signupSrc),
    );

    const loginCode = randomToken();
    const codeHash = await sha256(loginCode);
    const saved = await repo.saveLoginCode(db, {
      codeHash,
      userId,
      provider,
      bindingHash: taken.bindingHash,
      returnTo: taken.returnTo,
      expiresAt: ctx.deps.now() + LOGIN_CODE_TTL_MS,
    });
    // 退会した人（T-16）には完了コードを作らない
    if (!saved) throw new LoginFailed("withdrawn");
    return {
      kind: "ok",
      loginCode,
      created,
      binding: bindingCookie as string,
      bindingCookieName: bindingCookieName(codeHash),
    };
  } catch (err) {
    const reason = err instanceof LoginFailed ? err.reason : "unexpected";
    logEvent("login_failed", { provider, reason });
    return { kind: "failed", reason, returnTo };
  }
}

/** 完了コードと結びつけCookieを照合してセッションを作る。失敗は null（理由を区別しない） */
export async function completeLogin(
  ctx: Ctx,
  code: string,
  bindingCookie: string | undefined,
  userAgent: string | undefined,
): Promise<(IssuedSession & { returnTo: string }) | null> {
  const now = ctx.deps.now();
  const db = repo.db(ctx.env.DB);
  const codeHash = await sha256(code);
  // まず消費せずに読み、結びつけ照合を通ってから消費する（docs/specs/T-124-login-binding.md 決めたこと4）
  const found = await repo.findLoginCode(db, codeHash, now);
  if (!found) return null;
  if (!bindingCookie || !timingSafeEqual(await sha256(bindingCookie), found.bindingHash)) return null;
  const row = await repo.takeLoginCode(db, codeHash, now);
  if (!row) return null;
  const issued = await createSession(ctx, row.userId, row.provider as Provider, userAgent);
  if (!issued) return null;
  return { ...issued, returnTo: sanitizeReturnTo(row.returnTo, ctx.env.APP_ORIGIN) };
}

/** 新しいセッション（更新用トークンの系列）を作る。通常のログインとE2E用のログインで共有する。退会した人（T-16）なら null */
export async function createSession(
  ctx: Ctx,
  userId: string,
  provider: Provider,
  userAgent: string | undefined,
): Promise<IssuedSession | null> {
  const now = ctx.deps.now();
  const sessionId = crypto.randomUUID();
  const sessionExpiresAt = now + SESSION_TTL_MS;
  const refreshToken = randomToken();
  const refreshExpiresAt = nextTokenExpiry(now, sessionExpiresAt);
  const created = await repo.createSessionRows(repo.db(ctx.env.DB), {
    sessionId,
    userId,
    tokenHash: await sha256(refreshToken),
    tokenExpiresAt: refreshExpiresAt,
    sessionExpiresAt,
    provider,
    event: {
      userId,
      sessionId,
      provider,
      deviceSummary: deviceSummary(userAgent),
      occurredAt: new Date(now).toISOString(),
    },
    now,
    // 休眠中の連携を戻す（docs/specs/T-17-retention.md「8.」）
    afterSession: [wakeConnectionsStatement(ctx.env.DB, userId, sessionId, now)],
  });
  if (!created) return null;
  const access = await issueAccessToken(ctx.env, { userId, sessionId }, now);
  return { refreshToken, refreshExpiresAt, ...access };
}

export type RefreshResult = { kind: "ok"; session: IssuedSession } | { kind: "unauthenticated" };

export async function refresh(ctx: Ctx, cookieToken: string | undefined): Promise<RefreshResult> {
  if (!cookieToken || cookieToken.length > 128) return { kind: "unauthenticated" };
  const now = ctx.deps.now();
  const db = repo.db(ctx.env.DB);
  const tokenHash = await sha256(cookieToken);

  const revokeAsReuse = async (session: { id: string; userId: string }): Promise<RefreshResult> => {
    const sessionId = session.id;
    // 監査ログ（T-63）に「再利用による失効」を1行残す
    await repo.revokeSession(db, session, "reuse", now);
    // 盗んだ側のブラウザに、お知らせの合図を届け続けない（docs/specs/T-07-notification.md）
    await deleteSubscriptionsOfSession(ctx, sessionId);
    logEvent("refresh_token_reuse", { sessionId });
    return { kind: "unauthenticated" };
  };

  // 同時に使われて交換に負けた場合は、最新の状態で判定し直す（救済できることがある）。
  // やり直しは系列をたどる本数まで（N 個が同時に来ると、最後の要求は N-1 回負けうる）
  let first: RefreshDecision["kind"] | undefined;
  let lastSession: { id: string; userId: string } | undefined;
  for (let attempt = 0; attempt < 1 + RACED_CHAIN_LIMIT; attempt++) {
    const found = await repo.findRefreshToken(db, tokenHash);
    if (!found) return { kind: "unauthenticated" };
    const { token, session } = found;
    const successor =
      token.usedAt !== null && token.replacedBy ? await repo.findRefreshTokenById(db, token.replacedBy) : null;

    const decision = decideRefresh(token, session, successor, now);
    first ??= decision.kind;
    lastSession = session;
    if (decision.kind === "reject") return { kind: "unauthenticated" };

    let usedTokenId: string;
    if (decision.kind === "reuse") {
      if (attempt === 0) return revokeAsReuse(session);
      // 交換に負けたやり直し：同じ未使用のトークンで3つ以上が同時に来ると、提示されたトークンもその次も使用済みになる。
      // 最初の判定が rotate で印がなければ、失効させず系列の先の未使用のトークンを救済する（issue #115）
      const chain = await loadChain(db, session.id, successor);
      const raced = decideRacedRefresh({ first, presented: token, chain, session, now });
      if (raced.kind === "reuse") return revokeAsReuse(session);
      const target = raced.kind === "rescue" ? chain[raced.index] : undefined;
      if (!target) return { kind: "unauthenticated" };
      usedTokenId = target.id;
    } else {
      // rotate：このトークンを交換する。rescue：前回の応答が届かなかったとみなし、次のトークンを交換する
      usedTokenId = decision.kind === "rescue" && successor ? successor.id : token.id;
    }

    const refreshToken = randomToken();
    const refreshExpiresAt = nextTokenExpiry(now, session.expiresAt);
    const rotated = await repo.tryRotate(db, {
      usedTokenId,
      sessionId: session.id,
      tokenHash: await sha256(refreshToken),
      expiresAt: refreshExpiresAt,
      now,
      // 交換に負けたやり直し（attempt > 0）での救済は、同時に使われたことを確認済みなので印を付けない。
      // 付けると、交換に勝った側の応答のトークンが「提示されたら再利用」になってしまう
      rescue: decision.kind === "rescue" && attempt === 0,
    });
    if (rotated) {
      const access = await issueAccessToken(ctx.env, { userId: session.userId, sessionId: session.id }, now);
      return { kind: "ok", session: { refreshToken, refreshExpiresAt, ...access } };
    }
  }
  // やり直しを使い切った：最初が rotate なら、6つ以上が同時に来た（たどる上限を超えた）ので再利用として失効させる
  if (first === "rotate" && lastSession) return revokeAsReuse(lastSession);
  return { kind: "unauthenticated" };
}

/** 交換に負けたやり直し用：次のトークンから replaced_by を、使用済みの間だけ同じセッションの中でたどる（最大 RACED_CHAIN_LIMIT 本） */
async function loadChain(
  db: repo.Db,
  sessionId: string,
  successor: Awaited<ReturnType<typeof repo.findRefreshTokenById>>,
) {
  const chain: NonNullable<typeof successor>[] = [];
  let cur = successor;
  while (cur && cur.sessionId === sessionId && chain.length < RACED_CHAIN_LIMIT) {
    chain.push(cur);
    if (cur.usedAt === null || !cur.replacedBy) break;
    cur = await repo.findRefreshTokenById(db, cur.replacedBy);
  }
  return chain;
}

/** Cookieのトークンが属するセッションを失効させる。トークンがない・無効でも何もしない */
export async function logout(ctx: Ctx, cookieToken: string | undefined) {
  if (!cookieToken || cookieToken.length > 128) return;
  const db = repo.db(ctx.env.DB);
  const found = await repo.findRefreshToken(db, await sha256(cookieToken));
  if (found) {
    await repo.revokeSession(db, found.session, "logout", ctx.deps.now());
    await deleteSubscriptionsOfSession(ctx, found.session.id);
  }
}

export async function logoutAll(ctx: Ctx, viewer: Viewer) {
  await repo.revokeAllSessions(repo.db(ctx.env.DB), viewer, ctx.deps.now());
  await deleteSubscriptionsOf(ctx, viewer.userId);
}

export async function getMe(ctx: Ctx, viewerId: string) {
  return meWithAvatarUrl(ctx, await repo.findMe(repo.db(ctx.env.DB), viewerId));
}

/** 自分のプロフィール（`meResponseSchema`）。アイコンは署名つき URL にする（T-27）。メールは届くかだけ（T-103） */
async function meWithAvatarUrl(
  ctx: Ctx,
  row: { id: string; displayName: string | null; avatarId: string | null; receivesEmail: boolean } | null,
) {
  if (!row) return null;
  return { id: row.id, displayName: row.displayName, avatarUrl: await avatarUrlFor(ctx, row.avatarId), receivesEmail: row.receivesEmail };
}

export async function isSessionActive(ctx: Ctx, viewer: Viewer) {
  return repo.isSessionActive(repo.db(ctx.env.DB), viewer, ctx.deps.now());
}

export async function updateDisplayName(ctx: Ctx, viewerId: string, displayName: string) {
  const db = repo.db(ctx.env.DB);
  await repo.updateDisplayName(db, viewerId, displayName, ctx.deps.now());
  return meWithAvatarUrl(ctx, await repo.findMe(db, viewerId));
}

/**
 * 他のコンテキスト向け：公開プロフィール（ID・表示名・アイコン）。
 * 閲覧者で絞ったSQLの結果のID（友達一覧の相手など）だけを渡すこと。パスやbodyのIDをそのまま渡してはいけない（docs/specs/T-02-friends.md「前提」）。
 * アイコン（`avatarUrl`）は、閲覧者自身と閲覧者の友達のときだけ入る。それ以外は画像があっても null（docs/specs/T-27-avatar-upload.md）
 */
export async function getPublicProfiles(ctx: Ctx, viewerId: string, userIds: string[]) {
  const rows = await getHistoryProfiles(ctx, viewerId, userIds);
  // 友達に関わる応答では、退会した人を区別させない（`withdrawn` を出さない。T-16）
  return new Map([...rows].map(([id, r]) => [id, { id: r.id, displayName: r.displayName, avatarUrl: r.avatarUrl }]));
}

/**
 * 履歴の相手向け（誘い・募集・予定・お知らせ・.ics）：公開プロフィールに `withdrawn` を足したもの（T-16）。
 * 渡してよい ID とアイコンの条件は getPublicProfiles と同じ
 */
export async function getHistoryProfiles(ctx: Ctx, viewerId: string, userIds: string[]) {
  return withAvatarUrls(ctx, await repo.findPublicProfiles(ctx.env.DB, { userId: viewerId }, userIds));
}

/** 名前だけが要る処理向け（カレンダーに書く予定のタイトルなど）。アイコンの URL は作らない */
export async function getHistoryNames(ctx: Ctx, viewerId: string, userIds: string[]) {
  const rows = await repo.findPublicProfiles(ctx.env.DB, { userId: viewerId }, userIds);
  return new Map([...rows].map(([id, r]) => [id, { displayName: r.displayName, withdrawn: r.withdrawn }] as const));
}

/**
 * 招待の受け口向け（T-02）：招待リンクを確かめたあとの発行者の公開プロフィール。誘いのリンクの送り手（T-37 決めたこと6）にも使う。
 * 有効なリンクを示した人には、友達でなくても発行者のアイコンを見せる（T-27 決めたこと2）。リンクを確かめる前に呼ばない
 */
export async function getInviterProfile(ctx: Ctx, ownerId: string) {
  const rows = await withAvatarUrls(ctx, await repo.findPublicProfiles(ctx.env.DB, "inviter", [ownerId]));
  const r = rows.get(ownerId);
  return r ? { id: r.id, displayName: r.displayName, avatarUrl: r.avatarUrl } : null;
}

/**
 * 輪のリンク向け（T-38）：輪のリンクで見せる輪の人（作った人を含む）と、作った人が見る輪の人の公開プロフィール。
 * 友達でなくてもアイコンを見せる（T-27・T-38 決めたこと7）。渡すのは、トークンのハッシュか作った人の条件で SQL から引いた輪の人の ID だけ
 */
export async function getRingMemberProfiles(ctx: Ctx, userIds: string[]) {
  const rows = await withAvatarUrls(ctx, await repo.findPublicProfiles(ctx.env.DB, "inviter", userIds));
  return new Map([...rows].map(([id, r]) => [id, { id: r.id, displayName: r.displayName, avatarUrl: r.avatarUrl }] as const));
}

async function withAvatarUrls(ctx: Ctx, rows: Map<string, repo.PublicProfileRow>) {
  const entries = await Promise.all(
    [...rows].map(async ([id, r]) => [id, { id: r.id, displayName: r.displayName, avatarUrl: await avatarUrlFor(ctx, r.avatarId), withdrawn: r.withdrawn }] as const),
  );
  return new Map(entries);
}

/** 他のコンテキスト向け：閲覧者自身のタイムゾーン（IANA）。行がなければ初期値 */
export async function getUserTimezone(env: Bindings, userId: string) {
  return (await repo.findTimezone(repo.db(env.DB), userId)) ?? "Asia/Tokyo";
}

/**
 * 行きたいのAI提案向け：ログインの身元（作成の古い1つ）の「provider:sub」。なければ null。
 * 呼び出し側は、これを秘密の鍵で HMAC にしてから保存する（そのまま保存しない・ログに出さない。T-48「振る舞い 1.」）
 */
export async function getLoginSubject(env: Bindings, userId: string): Promise<string | null> {
  const row = await repo.oldestIdentityOf(env.DB, userId);
  return row ? `${row.provider}:${row.subject}` : null;
}

/** 通知向け：メールの宛先。なければ null */
export async function getNotificationAddress(env: Bindings, userId: string) {
  return repo.findEmail(repo.db(env.DB), userId);
}

/**
 * 他のコンテキスト向け：その利用者が退会していないことを、呼び出し側の1つの文の中で確かめる SQL の部品
 * （`EXISTS (SELECT 1 FROM users WHERE id = <param> AND withdrawn_at IS NULL)`）。param はバインドの名前（`?1` など）だけを渡す。
 * 同じ文で確かめないと、退会と同時の書き込みで行ができる（docs/specs/T-16-withdrawal.md「退会した人を扱わない処理」、T-24）
 */
export function activeUserExistsSql(param: string): string {
  if (!/^\?\d+$/.test(param)) throw new Error("activeUserExistsSql expects a bind parameter such as ?1");
  return `EXISTS (SELECT 1 FROM users WHERE id = ${param} AND withdrawn_at IS NULL)`;
}

/** 問い合わせ向け（T-24）：退会していないかと、返信先のメールアドレス。行がなければ退会と同じ扱い */
export async function getContactSender(env: Bindings, userId: string): Promise<{ active: boolean; email: string | null }> {
  return (await repo.findContactSender(repo.db(env.DB), userId)) ?? { active: false, email: null };
}

/** 通知向け：このセッションより前に作られたセッションがあるか（新しい端末でのログインの判定） */
export async function hasEarlierSession(env: Bindings, userId: string, sessionId: string) {
  return repo.hasEarlierSession(repo.db(env.DB), userId, sessionId);
}

/** 通知向け：渡したセッションのうち、有効なもの */
export async function activeSessionIds(env: Bindings, sessionIds: string[], now: number) {
  return repo.activeSessionIds(repo.db(env.DB), sessionIds, now);
}
