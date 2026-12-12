// 結びつけ Cookie の名前（docs/specs/T-124-login-binding.md 決めたこと1・2）。
// 試行ごとに名前を分け、複数タブ・二重タップ・別プロバイダの同時進行で互いを壊さない

/** 旧名（接頭辞なし）。デプロイ直後の移行のため、読むときだけ受け付ける（決めたこと3） */
export const LEGACY_BINDING_COOKIE = "kh_oauth";

/**
 * 試行ごとの名前（接頭辞なし）。hash は state（開始時）または完了コード（完了時）の
 * SHA-256 ハッシュ（base64url）で、名前には先頭24文字だけを入れる。名前から state・完了コードは復元できない
 */
export function bindingCookieName(hash: string) {
  return `${LEGACY_BINDING_COOKIE}_${hash.slice(0, 24)}`;
}
