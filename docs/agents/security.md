# セキュリティ（例外なし。旧 CLAUDE.md「セキュリティ」）

- IMPORTANT: データ取得は必ず閲覧者IDを引数に取り、友達関係と公開設定の条件をSQLに組み込む。新しいAPIには「他人のIDでは取得できない」テストを必ず書く
- 「見せない相手」と「暇がない相手」、募集の応答者の有無を、レスポンスの形・項目・エラーで区別できないようにする
- アクセストークンはメモリのみ。localStorage・sessionStorageに保存しない
- 秘密情報は `wrangler secret` だけで扱う。`.dev.vars` はコミットしない。例外：CI から Apple に送る鍵（App Store Connect の API キー）は GitHub の Environment `ios-release` だけに置く（docs/specs/T-72-ios-app.md 決めたこと12）
- ログとエラーメッセージに、個人情報・トークン・カレンダーの認証情報を出さない
- API のログは `apps/api/src/shared/log/` の `logEvent` だけで出す。出す項目は許可リスト（docs/specs/T-64-log-allowlist.md）に足す
- 予定の中身（タイトル・場所・参加者）は取得も保存もしない。空き／埋まりのみ
- コードベース全体の監査は `security-audit` スキルで行う（各PRの差分は `security-reviewer` サブエージェント）。出力先は `.security-audit/`（コミットしない）を指定し、まずは `quick` のプロファイルで回す。確定した指摘はタスク票にして、仕様書PR → 実装PRの流れで直す

