# 手順書：D1 のバックアップと復元（Time Travel）

本番の D1（`kokohima-prod`）を、誤ったマイグレーションや誤った削除の前の時点に戻すための手順書（pryusei/kokohima-app#132）。

- コマンドはすべて人が、人の端末で実行する（infra/README.md「デプロイ」。Claude は実行しない）。
- 戻すと、その時点より後の書き込みがすべて消える。消したくない書き込みがあるときは、戻す前に「4. 戻すかどうかを決める」で確かめる。
- D1 のバックアップの方針（どこまで戻せるようにするか）は pryusei/kokohima-app#89 で扱う（T-16・T-17 のスコープ外）。この手順書は、今の Time Travel で戻す手順だけを書く。
- 「未確認」と書いた所は、Cloudflare の公式の文書（下の「参考」）かリポジトリのコードから読んだだけで、本番で試していない。最初に使う前に、人が確かめて、この印を外す PR を出す。

## 1. 使うとき

- 誤ったマイグレーションを本番に流した（表や列を消した、データを書き換えた、など）。
- `wrangler d1 execute` などで、手で誤った `UPDATE`・`DELETE` を流した（`WHERE` の付け忘れなど）。
- コードの不具合で、多くの行が誤って書き換わった・消えた。

使わないとき：

- Worker のコードだけの不具合（D1 は壊れていない）。`wrangler rollback --env prod` で Worker を戻すだけにする（infra/README.md）。
- 少ない行の誤り。戻すと関係のない人の書き込みまで消えるので、手で直す SQL を書くほうを先に考える。

## 2. Time Travel について（公式の文書で確かめたこと）

- D1 は Time Travel が常に有効で、設定は要らない。費用はかからない。
- 戻せる期間：Workers の有料プランで30日、無料プランで7日。このアプリは有料プラン（docs/specs/T-12-release.md「人が行う作業」1）なので30日。プライバシー ポリシーの「最大30日」（T-19、`PLATFORM_RETENTION.databaseRestoreDays`）と同じ。
  - **未確認**：本番のアカウントが有料プランであること、`kokohima-prod` で30日前の時点の情報を取れること（`time-travel info --timestamp=<30日前近く>` を実行して確かめる。docs/specs/T-19-privacy-terms.md の確認事項 (b) 6）。
- 戻す単位は1分。時点は「ブックマーク」（文字列）か、時刻（Unix 秒か RFC3339）で指定する。同じ時刻からは同じブックマークになる。
- 戻すのは、その場での上書き。実行中の問い合わせは取り消され、エラーになる。
- 戻したあとも、それより前の・後のブックマークは消えない。戻した結果には、戻す直前のブックマークが表示され、そこへもう一度戻せば取り消せる。
- 戻す回数の上限：1つのデータベースで10分に10回。
- 使えるのは、新しい保存の仕組みのデータベース（`wrangler d1 info` の `version` が `production`）だけ。
  - **未確認**：`kokohima-prod` が `version: production` であること（「3.」の手順1で確かめる）。
- 戻るのは D1 だけ。R2（アイコンの画像・リンクのプレビューの画像）、KV（キャッシュ）、Queues、Google カレンダー、送ったメール・プッシュ・Slack は戻らない。

## 3. 危ないマイグレーションの前に（ブックマークを控える）

`pnpm --filter api db:migrate:prod` の直前に毎回行う。表や列を消す・作り直すマイグレーション、データを書き換えるマイグレーションでは必ず行う。

1. 初回だけ：Time Travel が使えることを確かめる。

   ```bash
   pnpm --filter api exec wrangler d1 info kokohima-prod --env prod
   ```

   出力の `version` が `production` であること。

2. 今のブックマークと時刻を控える。

   ```bash
   date -u +%s
   pnpm --filter api exec wrangler d1 time-travel info kokohima-prod --env prod
   ```

   - 出力の「The current bookmark is '…'」のブックマークと、`date` の Unix 秒を、手元のメモに残す（issue・PR に書いてもよい。ブックマークと時刻は秘密ではない）。
   - ブックマークは、書き込みがなくても Cloudflare の内部の都合で進むことがある。進んでもデータが変わったとは限らない。

3. マイグレーションを流す（`pnpm --filter api db:migrate:prod`）。そのあと、いつものデプロイ（`deploy:prod`）と確かめ（T-12「人が行う作業」9）を行う。

- 控えを忘れても、時刻で戻せる。マイグレーションを流した時刻は `d1_migrations` の表で分かる（**未確認**：wrangler が作る `d1_migrations` の `applied_at` の形（UTC の日時の文字列の見込み）。`SELECT id, name, applied_at FROM d1_migrations ORDER BY id DESC LIMIT 5` で見る）。
- `wrangler d1 export` で SQL のファイルに書き出す方法もあるが、実行中は D1 へのほかの要求が止まり、手元に全員の個人情報のファイルが残る。Time Travel で足りるので、ふだんは使わない。

## 4. 戻すかどうかを決める

1. 何が壊れたか、いつからかを決める（マイグレーションの時刻、誤った SQL の時刻）。戻す時点 `T` は、壊れる直前（控えたブックマーク、またはその1分前の時刻）。
2. `T` から今までに失うものを数える（「6. 戻すと失うもの」）。今の D1 で次を見る（`<T_ms>` は `T` の Unix 秒 × 1000。アプリは時刻をミリ秒で持つ）。

   ```bash
   pnpm --filter api exec wrangler d1 execute kokohima-prod --remote --env prod --command "SELECT (SELECT COUNT(*) FROM outbox WHERE created_at >= <T_ms>) AS events, (SELECT COUNT(*) FROM users WHERE withdrawn_at >= <T_ms>) AS withdrawals, (SELECT COUNT(*) FROM blocks WHERE created_at >= <T_ms>) AS blocks, (SELECT COUNT(*) FROM sharing_policies WHERE visible = 0 AND updated_at >= <T_ms>) AS hidden, (SELECT COUNT(*) FROM calendar_connections WHERE status = 'disconnected' AND updated_at >= <T_ms>) AS disconnected"
   ```

   - 壊れたマイグレーションが表を消していて、この SQL が失敗するときは、数えられる表だけで見る。
   - `T` が7日より前のときは、処理から7日を過ぎた outbox の行が消えている（`OUTBOX_RETENTION_MS`）ので、`events` は実際に戻る数より少なく出る。
3. 失うものが多いか、`withdrawals`・`blocks`・`hidden`・`disconnected` のどれかが1以上のときは、戻す代わりに直す SQL や、直すマイグレーションで済まないかを先に考える。
4. `T` より後に退会・ブロック・見せない設定・連携の解除をした人がいる時点へは戻さない。直す SQL か、直すマイグレーションで対応する（退会をやり直す運用のコマンドは、別のタスクで仕様書から作る）。
5. 戻すと決めたら「5.」へ。

## 5. 戻す

順番どおりに、続けて行う（途中で止まると、通知が二重に届いたり、届かなかったりする）。

1. **Worker を戻す**（マイグレーションのあとにデプロイしていたときだけ）：戻した D1 の形に合わない新しいコードが動かないよう、先にマイグレーションの前の版に戻す。デプロイの前なら戻さない（今動いている正しい版より1つ前に戻ってしまう）。

   ```bash
   pnpm --filter api exec wrangler deployments list --env prod
   pnpm --filter api exec wrangler rollback <マイグレーションの前の版の ID> --env prod
   ```

2. **Queue の配達を止める**：consumer に、戻す前の出来事のメッセージが届かないようにする。毎分の処理が outbox から Queue へ流すのは止まらない（止まったまま Queue にたまる）。

   ```bash
   pnpm --filter api exec wrangler queues pause-delivery kokohima-prod-outbox
   ```

3. **戻す前の記録を取る**（今の D1 から。結果は手元のメモにだけ残し、issue・PR・Slack に貼らない。ID だけで個人情報は入らないが、外に出す理由がない）。
   - `T` より後に Queue へ流した outbox の行（戻すと「未処理」に戻り、もう一度送られてしまう行）：

     ```bash
     pnpm --filter api exec wrangler d1 execute kokohima-prod --remote --env prod --json --command "SELECT id FROM outbox WHERE processed_at >= <T_ms> AND created_at < <T_ms>"
     ```

   - `T` より後に、「4.」手順2の `withdrawals`・`blocks`・`hidden`・`disconnected` がどれも0であることを、同じ SQL でもう一度確かめる（1つでも1以上なら戻さない。「4.」手順4）。

4. **戻す**。時刻 `<R_s>`（`date -u +%s`）を控えてから実行する。確認に `y` で答える。

   ```bash
   date -u +%s
   pnpm --filter api exec wrangler d1 time-travel restore kokohima-prod --env prod --bookmark=<控えたブックマーク>
   ```

   - ブックマークがなければ `--timestamp=<T の Unix 秒>` を使う。
   - 出力の「To undo this operation, you can restore to the previous bookmark: …」のブックマークを必ず控える（戻したことを取り消すときに使う）。

5. **二重に送らないようにする**：手順3の1つめの ID を、処理済みに戻す（`<ids>` は ID を `'a','b'` のように並べたもの。多ければ分けて流す）。

   ```bash
   pnpm --filter api exec wrangler d1 execute kokohima-prod --remote --env prod --command "UPDATE outbox SET processed_at = CAST(strftime('%s','now') AS INTEGER) * 1000 WHERE processed_at IS NULL AND id IN (<ids>)"
   ```

6. **止めていた Queue を空にする**：手順2から5の間にたまったメッセージは、戻す前の出来事か、手順5の前に流し直された重複なので消す。

   ```bash
   pnpm --filter api exec wrangler queues purge kokohima-prod-outbox
   date -u +%s
   ```

   - `purge` が終わったらすぐ `date -u +%s` を控え、`<P_ms>` ＝ その秒 × 1000 とする（手順7で、このあとに毎分の処理が流した行まで未処理に戻さないため）。

7. **戻したあとの出来事を流し直す**：手順4のあと（`<R_ms>` ＝ `<R_s>` × 1000）に利用者が操作して作られた outbox の行は、手順6で消えたので、未処理に戻す。

   ```bash
   pnpm --filter api exec wrangler d1 execute kokohima-prod --remote --env prod --command "UPDATE outbox SET processed_at = NULL WHERE created_at >= <R_ms> AND processed_at < <P_ms>"
   ```

8. **配達を戻す**。

   ```bash
   pnpm --filter api exec wrangler queues resume-delivery kokohima-prod-outbox
   ```

- **未確認**：`pause-delivery`・`purge`・`resume-delivery` を本番の Queue で試していない（コマンドは Queues の wrangler の公式の文書で確かめた）。`purge` で消えるのは本体の Queue だけで、退避キュー（`kokohima-prod-outbox-dlq`）は残る見込み。
- **未確認**：consumer が、D1 にもう行がない誘い・予定のメッセージを受けたときの振る舞い。手順6で消すので届かない見込みだが、退避キューから流し直すときは、行があるかを先に確かめる（docs/runbooks/monitoring.md「3.」）。
- **未確認**：`T` が7日より前のときは、処理から7日を過ぎた outbox の行が消えていて、「4.」で数えた数より多く戻る。
- 15分ごとのカレンダーの確認（`calendar_sync`）のメッセージも手順6で消えるが、次の割り当てで確かめ直される（monitoring.md「3.」）。

## 6. 戻すと失うもの

**D1 から消える（`T` より後の書き込みすべて）**

- 新しい利用者・ログイン（セッション）。その時間にログインした人は、ログインし直しになる。
- 誘い・募集・返事・成立した予定・取り消し、友達・招待リンク、ここ暇・くり返し・公開設定、行きたい、お知らせ、通知の設定、カレンダーの連携・解除、ブロック、アイコンの変更。
- 問い合わせ・通報の outbox の行（`T` より後に送られたもの）。Slack に届いていれば、内容は `#kokohima-contact` に残る。

**外に出たものは戻らない**

- 送ったメール（Resend）・プッシュ・問い合わせと通報の Slack。取り消せない。
- Google カレンダー：`T` より後に書いた予定・消した予定は、Google 側ではそのまま。D1 は書いたことを知らないので、残った予定は利用者が手で消す。`T` より後に解除・退会で revoke したトークンは、D1 には戻るが Google では使えないので、カレンダーの確認でつなぎ直しのお知らせになる見込み（**未確認**）。
- R2：`T` より後に掃除で消したアイコンの画像・リンクのプレビューの画像は戻らない。D1 が参照していれば、アイコンは404になり表示名の1文字めに戻る（docs/runbooks/avatar.md）。
- KV のキャッシュ（5分）は、時間で入れ替わる。

**消したはずのデータが戻る**

- 退会（T-16）：`T` より後に退会した人は、退会する前の状態に戻る（名前・メール・友達・セッションなど）。扱いは「4.」のとおり。
- ブロック・見せない設定：`T` より後にした人は、する前に戻る。相手にまた暇や誘いが見える。退会と同じに扱う（「4.」）。
- カレンダーの連携の解除：`T` より後に解除した人は、更新用トークンが D1 に戻る。プライバシー ポリシーと合わないので、退会と同じに扱う（「4.」）。
- 保持期間の掃除（T-17）：`T` より後に掃除で消した行（30日を過ぎた誘い・募集・お知らせ、処理から7日を過ぎた outbox など）が戻る。消す条件は時刻で決まるので、毎分・15分ごとの掃除が自動で消し直す。戻した直後は1回の上限いっぱいまで消すので、`cleanup_capped_minutely`・`cleanup_capped_15min` が一時的に鳴ってよい（docs/runbooks/monitoring.md）。
- 問い合わせ・通報の outbox の payload（届けたときに消す中身。T-24・T-33）：`T` より後に届けた行は、中身が戻る。手順5で処理済みにした行は、処理から7日の掃除で行ごと消える。

## 7. 戻したあとに確かめる

1. マイグレーションの状態：

   ```bash
   pnpm --filter api exec wrangler d1 migrations list DB --remote --env prod
   ```

   誤ったマイグレーションが未適用になっていること。

2. 行の数（戻す前に壊れていた表と、主な表）：

   ```bash
   pnpm --filter api exec wrangler d1 execute kokohima-prod --remote --env prod --command "SELECT (SELECT COUNT(*) FROM users) AS users, (SELECT COUNT(*) FROM friendships) AS friendships, (SELECT COUNT(*) FROM direct_invites) AS invites, (SELECT COUNT(*) FROM outbox WHERE processed_at IS NULL) AS unprocessed"
   ```

   - 壊れる前の数と比べる（控えていれば）。`unprocessed` が数分で0近くに戻ること。
3. `https://kokohima.app/api/v1/health/ready` が200（`health_degraded` が出ていない）。
4. 自分のアカウントで、ログイン・友達の一覧・誘いを1つ送って取り消す、までが動く。
5. 1時間ほど、`job_dead_lettered`・`cron_step_failed`・Workers Issues の通知がないことを見る（docs/runbooks/monitoring.md）。退避キューに入ったものは monitoring.md「3.」でやり直す。
6. 直したマイグレーションを PR で出す。誤ったマイグレーションの番号のファイルは、本番では未適用に戻っているので、直してから流し直す前に、「3.」でブックマークを控える。

戻したことを取り消すときは、「5.」手順4で控えた「previous bookmark」へ、同じ `time-travel restore` で戻す（手順2〜8を同じように行う）。

## 8. 知らせる

- 最初のリリースは友達だけなので、利用者には直接知らせる：消えた時間（`T` から戻した時刻まで）と、その間の操作（誘い・返事・ここ暇・友達になったこと）をやり直してほしいこと、Google カレンダーに残った予定があれば消してほしいこと。
- 障害のときの告知の方法は、まだ決めていない（pryusei/kokohima-app#91）。決まったら、この節を直す。
- 何が起きて、どこまで戻したかを issue に残す（時刻とブックマークだけ。利用者の ID・名前は書かない）。

## 9. チェックリスト

マイグレーションの前

- [ ] `wrangler d1 info` で `version: production`（初回だけ）
- [ ] `date -u +%s` と `time-travel info` のブックマークを控えた
- [ ] `db:migrate:prod`

戻すとき

- [ ] 戻す時点 `T` を決め、失うもの（outbox の数・退会・ブロック・見せない設定・連携の解除）を数えた
- [ ] 退会・ブロック・見せない設定・連携の解除の数がどれも0（1つでも1以上なら戻さない）
- [ ] Worker を戻した（マイグレーションのあとにデプロイしていたときだけ）
- [ ] `queues pause-delivery`
- [ ] `T` より後に流した outbox の ID を控え、`T` より後の上の4つの数がどれも0であることを確かめた
- [ ] `date -u +%s` を控えてから `time-travel restore`、出力の「previous bookmark」を控えた
- [ ] 控えた outbox の ID を処理済みにした
- [ ] `queues purge`、終わった時刻 `<P_ms>` を控えた
- [ ] 戻したあとに作られた outbox の行を未処理に戻した
- [ ] `queues resume-delivery`
- [ ] マイグレーションの状態・行の数・`health/ready`・自分のアカウントでの操作を確かめた
- [ ] 1時間、監視の通知を見た
- [ ] 利用者に知らせ、issue に時刻とブックマークを残した
- [ ] 直したマイグレーションの PR を出した

## 参考

- Cloudflare D1 Time Travel：https://developers.cloudflare.com/d1/reference/time-travel/
- D1 の上限（戻せる期間・回数）：https://developers.cloudflare.com/d1/platform/limits/
- D1 の wrangler のコマンド：https://developers.cloudflare.com/d1/wrangler-commands/
- Queues の wrangler のコマンド：https://developers.cloudflare.com/queues/reference/wrangler-commands/
