# T-63 仕様書：監査ログ（30日・追記専用）

- 状態：実装済み（実装PR。仕様書PR pryusei/kokohima-app#249。実装PR pryusei/kokohima-app#265。マージ前なので、台帳 docs/tasks/REGISTRY.md では「作業中」）
- タスク票：docs/tasks/T-63-audit-log.md
- 関係する要件：要求定義書「想定する脅威（STRIDE）」の否認（監査ログを30日保持。追記専用）、「悪用対策と運用」の監査ログ（ログイン、カレンダー連携、公開設定の変更を30日間保持）、F-17（退会）。issue pryusei/kokohima-app#41。T-01 決定事項6・T-02・T-03・T-06 のスコープ外で先送りしたもの

## 概要
- 「ログインしていない」「連携していない」「見せないにしていない」と言われたとき、または漏えいやそのおそれがあったときに、あとから確かめられる記録を残す。今は、状態の行（`sessions`・`calendar_connections`・`sharing_policies`）が最新の状態だけを持ち、退会で消える。変わった経過は Workers Logs（7日）と outbox（処理から7日）にしか残らず、要求定義書の30日に足りない。
- D1 に表 `audit_events` を1つ足す。中身は ID と、決まった値（種類・ログインの方法・見せる／見せない）だけにする。メールアドレス・名前・IP アドレス・ブラウザの情報・トークンは入れない。
- 記録は、状態を変える文と同じ batch で書く（変わったときだけ1行）。アプリからは足すだけで、変えも読みもしない。消すのは30日の掃除だけ。データベースのトリガーでも、変更と30日より新しい行の削除を止める。
- 読む API と画面は作らない。運営が `wrangler d1 execute` で読む。

## 決めたこと
1. **記録するもの**：ログイン（セッションを作った）、ログアウト（1台・全端末）、更新用トークンの再利用を見つけての失効、カレンダーの連携・解除、公開設定（見せる／見せない）の変更、退会。
   - 選択肢：（a）要求定義書の3つ（ログイン・カレンダー連携・公開設定）だけ（b）（a）にログアウト・再利用の失効・退会を足す（c）（b）にブロック・ブロックの解除・通報も足す
   - **（b）に決めた**。ログインの否認（「私ではない」）を調べるには、いつそのセッションが終わったか（本人のログアウトか、盗まれたトークンの再利用か）と、退会したのが本人のセッションかが要る。ブロックと通報は入れない（ブロックは `blocks` の行そのものが今の状態の記録で、通報は運営の Slack に90日残る。相手の ID を増やして残すことになるため）。
2. **置き場所**：D1 の表 `audit_events`。
   - 選択肢：（a）D1 の表（b）Workers Logs に出して Logpush で R2 に送る
   - **（a）に決めた**。Workers Logs は7日で足りない。Logpush は、ログ全体（ほかのイベントも）を外に出し続ける仕組みを足すことになり、「それより長く残す仕組みは作らない」（T-13）と逆になる。D1 なら、状態の変更と同じ batch で書けて（片方だけ残ることがない）、今の毎分の掃除で消せ、退会や追記専用の決まりも SQL とテストで確かめられる。
3. **退会したとき**：記録は利用者の ID のまま30日残し、ID を置き換えない。
   - 選択肢：（a）退会で消す（b）ID のまま30日残す（c）退会で ID を本人と結びつかない値に置き換える
   - **（b）に決めた**。退会すると利用者の行は ID だけの抜け殻になり、メールアドレス・名前・Google と LINE の識別子は消える（T-16）。残る ID は、D1 の中ではもう人と結びつかない。（a）は否認の対策にならない（乗っ取って退会させた場合に、何も追えない）。（c）は書き換えの経路（UPDATE）を作ることになり、追記専用の担保が弱くなるうえ、退会の前のログインと退会を結びつけて調べられなくなる。F-17 とは、プライバシー ポリシーに「退会しても30日残す」と書くことで合わせる（「7.」の8.と12.）。開示の求めでは本人が操作した行だけを答える（「6.」）。
4. **見る人**：運営（開発者本人）だけが、Cloudflare のアカウントから `wrangler d1 execute ... --remote` の SELECT で読む。読む API・運営の画面は作らない。
   - 読むのは、漏えいやそのおそれの調査、本人からの問い合わせ（「ログインした覚えがない」など）、開示の求め（プライバシー ポリシー 12.）のときだけ。手順は実装PRで docs/runbooks/monitoring.md に足す（「6.」）。
5. **追記専用の担保**：アプリのコードには、表への INSERT（1つの関数）と30日の掃除の DELETE（1つの関数）だけを置き、ソースを読むテストで確かめる。加えて、データベースのトリガーで、UPDATE と、29日より新しい行の DELETE を止める（手での操作の誤りも止める）。
   - トリガーを30日でなく29日にするのは、掃除（アプリの時計）とトリガー（データベースの時計）の時刻のずれで、掃除の文が止まらないようにするため。
   - トリガーは、本番で `wrangler d1 execute` から外さない（手順書に書く。「6.」）。マイグレーションを当てたあとに、`sqlite_master` に2つのトリガーがあることを単体テストで確かめる。
6. **追記専用を確かめるテストでのソースの読み方**：Vite の `import.meta.glob(["../**/*.ts", "!../**/*.test.ts"], { query: "?raw", import: "default", eager: true })` で読む（確認事項1の（a））。
   - 選択肢：（a）`import.meta.glob` の `?raw`（b）`apps/api/vitest.config.ts` で `node:fs` から読み、`define` で渡す（`__WEB_INDEX_CSS__`・`__WAF_TF__` と同じ形）
   - **（a）に決めた**。（b）を推奨した理由（Workers のランタイムで動くかを確かめていない）がなくなったため。apps/api では、すでに `.ts` のソースを `?raw` で読むテストがあり（`contact/contact.test.ts`）、`import.meta.glob` の `?raw` も Workers のランタイムのテストで動くことを、この実装PRのテストと T-64 の実装PR（#263）で確かめた。（b）は、ディレクトリをたどって全ファイルを1つの値にする処理を設定に足すことになる。型は `apps/api/test/raw.d.ts` に `ImportMeta.glob` を足す（T-64 と同じ宣言）。

## API
変更なし。読む API も書く API も足さない（記録は、今ある API の中で、状態を変える文と同じ batch に足す）。

## データ
マイグレーション `apps/api/migrations/0022_audit_events.sql`（実装PRのときの次の空いている番号）：

```sql
CREATE TABLE audit_events (
  id TEXT PRIMARY KEY,                -- UUID
  occurred_at INTEGER NOT NULL,       -- ミリ秒（UTC）
  action TEXT NOT NULL CHECK (action IN (
    'session_started', 'sessions_revoked', 'calendar_connected', 'calendar_disconnected',
    'sharing_changed', 'account_withdrawn'
  )),
  actor_id TEXT NOT NULL,             -- 操作した利用者の ID。users への外部キーは付けない（CASCADE で消えないように）
  session_id TEXT,                    -- 操作したセッションの ID（ないときは NULL）
  subject_id TEXT,                    -- 公開設定の相手の利用者の ID（sharing_changed だけ）
  provider TEXT CHECK (provider IN ('google', 'apple', 'line', 'e2e')),
  reason TEXT CHECK (reason IN ('logout', 'logout_all', 'reuse')),
  visible INTEGER CHECK (visible IN (0, 1))
);
CREATE INDEX audit_events_occurred_at ON audit_events (occurred_at);
CREATE INDEX audit_events_actor ON audit_events (actor_id, occurred_at);

CREATE TRIGGER audit_events_no_update BEFORE UPDATE ON audit_events
BEGIN SELECT RAISE(ABORT, 'audit_events is append-only'); END;

CREATE TRIGGER audit_events_no_early_delete BEFORE DELETE ON audit_events
WHEN OLD.occurred_at >= (CAST(strftime('%s', 'now') AS INTEGER) - 29 * 86400) * 1000
BEGIN SELECT RAISE(ABORT, 'audit_events is append-only'); END;
```

- 自由な文の列は持たない。値はすべて CHECK で決まった値に絞る。
- 列ごとに入る値：

| action | session_id | subject_id | provider | reason | visible |
| --- | --- | --- | --- | --- | --- |
| `session_started` | 作ったセッション | NULL | ログインの方法 | NULL | NULL |
| `sessions_revoked` | 失効させたセッション（`logout_all` は要求したセッション） | NULL | NULL | `logout`・`logout_all`・`reuse` | NULL |
| `calendar_connected` | NULL（Google から戻る受け口にはセッションがない） | NULL | `google` | NULL | NULL |
| `calendar_disconnected` | 要求したセッション | NULL | `google` | NULL | NULL |
| `sharing_changed` | 要求したセッション | 相手 | NULL | NULL | 変えたあとの値 |
| `account_withdrawn` | 要求したセッション | NULL | NULL | NULL | NULL |

- 大きさ：1行は索引を含めて約200バイト。利用者1万人が1日5件ずつでも、30日で150万行・約300MB で、D1 の上限（1つのデータベースで10GB）に対して小さい（T-12 データの増加）。

## 振る舞い

### 1. 書き方
- 文を作る関数を `apps/api/src/shared/audit.ts` に1つ置く：`auditStatement(d1, event, condition)`。`INSERT INTO audit_events (...) SELECT ... WHERE <condition>` の D1 の文を返す。`event` は `AuditEvent`（起きた時刻 `occurredAt` を含む）、`condition` は `{ sql, params }`（`sql` は名前のない `?` だけを使う固定の断片。`?` の数が `params` と合わなければ文を作らずに例外を投げる）。各コンテキストは、状態を変える文と同じ `d1.batch` に入れる（T-16 の `withdrawalPurgeSharingStatements` と同じ形）。
- 記録の文は、変更の文の前に置き、変更の文の WHERE を `EXISTS` で書く（例：ログアウトは `EXISTS (SELECT 1 FROM sessions WHERE id = ? AND revoked_at IS NULL)`、退会は `withdrawn_at IS NULL`、解除は `status != 'disconnected'`）。`session_started` だけは、セッションの INSERT のあとに置く。`revokeSession`・`revokeAllSessions` は `d1.batch` に書き直す。`condition` は固定の SQL の断片と bind の値だけで組み立てる（`changes()` には頼らない）。
- 今 1つの文だけを実行している `setSharing`（`sharing_policies` の INSERT）も、記録の文と合わせて `d1.batch` にする。
- 値の型は `packages/shared` に置かない（API の中だけで使う）。`apps/api/src/shared/audit.ts` に `AuditEvent` の型（判別共用体）を置く。
- 記録を書けなかったときに、元の操作だけが成功することはない（同じ batch なので、まとめて失敗する）。記録のためにエラーの形・応答を変えない。
- ログ（`console.*`）に記録の中身を出さない。

### 2. 記録するところ
| action | 場所 | 条件 |
| --- | --- | --- |
| `session_started` | identity の `createSessionRows`（`apps/api/src/identity/infra/repository.ts`）。通常のログイン・LINE・E2E 用のログインのどれも | セッションの INSERT のあとに置き、`EXISTS (SELECT 1 FROM sessions WHERE id = ?sessionId)`（退会した人にはセッションを作らないので、記録も残らない） |
| `sessions_revoked`（`logout`） | identity の `logout` → `revokeSession`（`d1.batch` に書き直す） | UPDATE の前に置き、`EXISTS (SELECT 1 FROM sessions WHERE id = ?sessionId AND revoked_at IS NULL)`（この要求で失効させるときだけ） |
| `sessions_revoked`（`logout_all`） | identity の `logoutAll` → `revokeAllSessions`（`d1.batch` に書き直す） | UPDATE の前に置き、`EXISTS (SELECT 1 FROM sessions WHERE user_id = ?userId AND revoked_at IS NULL)`（失効させる行が1つ以上あるとき）。1行だけ書く（セッションごとには書かない） |
| `sessions_revoked`（`reuse`） | identity の `refresh` の再利用の検知 → `revokeSession` | `logout` と同じ |
| `calendar_connected` | calendar の `saveConnection`（`apps/api/src/calendar/infra/repository.ts`。連携し直しも） | INSERT の前に置き、`EXISTS (SELECT 1 FROM users WHERE id = ?userId AND withdrawn_at IS NULL)`（退会した人には書かない。今の INSERT の条件と同じ） |
| `calendar_disconnected` | calendar の `disconnect`（利用者の解除） | UPDATE の前に置き、`EXISTS (SELECT 1 FROM calendar_connections WHERE user_id = ?userId AND provider = ?provider AND status != 'disconnected')` |
| `sharing_changed` | availability の `setSharing`（`apps/api/src/availability/application/sharing.ts`。`d1.batch` にする） | INSERT の前に置き、今の書き込みと同じ条件 `NOT EXISTS (SELECT 1 FROM users WHERE id IN (?ownerId, ?targetId) AND withdrawn_at IS NOT NULL)`（どちらも退会していない）。値が同じでも、要求ごとに1行 |
| `account_withdrawn` | identity の退会の入口を止める段の batch（T-16） | `withdrawn_at` を書く UPDATE の前に置き、`EXISTS (SELECT 1 FROM users WHERE id = ?userId AND withdrawn_at IS NULL)` |

- 記録しないもの：更新用トークンの交換（多すぎるうえ、ログインの記録で足りる）、ログインの失敗、休眠の判定と戻し（T-17）、Google 側の許可の取り消し（`needs_reauth`）、友達の解除・ブロック・退会で消える「見せる」の行（T-17「7.」。利用者の操作は解除・ブロック・退会のほう）、ブロック・通報（決めたこと1）。
- `setSharing`・`revokeSession` などに `sessionId` を渡すため、呼び出し元（ルート）から閲覧者のセッション ID を渡す（今の `Viewer` に入っている）。`social` の `updateFriend`・calendar の `disconnectGoogle` は `Viewer` を受け、`setSharing(d1, { userId, sessionId }, targetId, visible, now)`・`disconnect(d1, { userId, sessionId }, provider, now)` に渡す。`revokeSession(db, { id, userId }, reason, now)` は失効させるセッションの行（ログアウトと再利用の検知では、Cookie の更新用トークンから見つけたセッション）を受け、`revokeAllSessions(db, viewer, now)` は閲覧者を受ける。`createSessionRows` はログインの方法（`provider`）を受ける。

### 3. 追記専用
- アプリのコード（`apps/api/src` のテスト以外）で `audit_events` を書くのは、`apps/api/src/shared/audit.ts` の INSERT 1つ（`auditStatement`）と、掃除の DELETE 1つ（`deleteExpiredAuditEvents`）だけ。表の名前 `audit_events` は、ほかのファイルには書かない（掃除の step の名前 `cleanup_audit_events` は数えない）。UPDATE・ほかの DELETE・`REPLACE`・`ON CONFLICT`・SELECT は置かない。Drizzle の表の定義も作らない（`db.update(...)` の経路を作らない）。
- トリガー（「データ」）：UPDATE はいつも止める。DELETE は、データベースの今の時刻から29日より新しい行を止める。トリガーは、本番で `wrangler d1 execute` から外さない（手順書に書く。「6.」）。マイグレーションを当てたあとに、`sqlite_master` に2つのトリガーがあることを単体テストで確かめる。
- 運営が手で消す必要があるとき（取り違えて入った値など）も、30日の掃除を待つ。

### 4. 30日の掃除
- 毎分の掃除（`apps/api/src/jobs/dispatch.ts` の `cleanupExpired`）に、`runCappedStep("cleanup_audit_events", CLEANUP_BATCH, ...)` を足す（T-17「9.」。`cleanup_capped` を出し、T-13 のモニター `cleanup_capped_minutely` の並びに足す）。T-64（ログの許可リスト。#251・#263）の定期処理の step の定数 `CRON_STEPS`（`apps/api/src/jobs/cronSteps.ts`）にも `cleanup_audit_events` を足す（#263 が先にマージされたので、この実装PRで足した）。
  ```sql
  DELETE FROM audit_events WHERE id IN (
    SELECT id FROM audit_events WHERE occurred_at < ?cutoff ORDER BY occurred_at LIMIT 1000
  )
  ```
  `?cutoff` は今から30日前（ちょうど30日の行は残る）。消す関数 `deleteExpiredAuditEvents(d1, occurredBefore, limit)` と期間の定数 `AUDIT_EVENTS_RETENTION_MS` も `apps/api/src/shared/audit.ts` に置く（「3.」）。
- 期間は `packages/shared/src/retention.ts` の `RETENTION.auditEventsDays`（30）に置く。トリガーの29日は、`auditEventsDays - 1` と一致することをテストで確かめる（マイグレーションの文を読む）。
- T-17「1. 保持期間の一覧」に1行足す：「監査ログ（`audit_events`）｜起きてから30日（退会しても消さない）｜T-63」。

### 5. 退会したとき
- 入口を止める段・後始末の段（T-16）で、`audit_events` には触らない（足すのは `account_withdrawn` の1行だけ）。利用者の ID のまま、起きてから30日で掃除で消える（決めたこと3）。
- T-16「入口を止める段」の消す一覧に「監査ログは消さない（T-63）」と書き足す。

### 6. 読み方（運営）
- 実装PRで docs/runbooks/monitoring.md に節「監査ログの読み方」を足す。中身：
  - 見られる人は「5. ログを見られる人」の表と同じ（開発者本人。Cloudflare のアカウントに2段階認証）。表の D1 の行に、監査ログを含むことを書く。
  - 読むのは SELECT だけ。`audit_events` のトリガーを `wrangler d1 execute` で外さない（`DROP TRIGGER` を実行しない。決めたこと5）。例：ある利用者の30日の記録 `SELECT occurred_at, action, session_id, provider, reason, visible, subject_id FROM audit_events WHERE actor_id = ? ORDER BY occurred_at`。
  - 本人からの問い合わせ・開示の求めでは、本人の利用者 ID は `user_identities` から確かめる（退会した人は ID を辿れないので、答えられないことを伝える）。答えに相手（`subject_id`）の ID は出さず、「見せない／見せるにした時刻」だけを伝える。
  - 答えるのは `actor_id` が本人の行だけにする。`subject_id` が本人の行（ほかの人が本人を見せる／見せないにした記録）は、本人から求められても開示しない（ほかの人の権利利益を害するおそれがあるため。個人情報保護法33条2項1号）。
  - 読んだ結果を Slack・issue に貼らない。

### 7. プライバシー ポリシーの本文（`/privacy`）
- T-19 決めたこと17のとおり、予告（7日前）を付けずに改定する。本文は実装PRで直し、改定日はその実装PRをマージしてデプロイする日（`legal.ts` の改定日。実装PRでは2026年11月29日にした。デプロイの日がずれたら、デプロイの前に `legal.ts` の日付だけを直す）。保存の期間の数は `RETENTION.auditEventsDays` から出す（T-19「9.」）。利用規約は変えない。
- T-19「9.」の「次のタスクが入るときは」の一覧の監査ログ（#41）に「T-63。本文の2.・3.・8.・12.・退会を直した」と書き足す。
- 直す文（文案）：

| 節 | 今 | 直したあと |
| --- | --- | --- |
| 2.「使うときに自動で生まれるもの」（「動作の記録（ログ）」の次に足す） | （なし） | 監査の記録：ログイン・ログアウト、カレンダーの連携と解除、「見せる／見せない」の変更、退会をした時刻と、その種類です。あとから確かめるためのもので、利用者を区別する番号（「見せる／見せない」では相手の番号も）が入ります。メールアドレス・名前・IP アドレス・ブラウザの情報・トークンは入れません。 |
| 3. の7. | 不正な利用を防ぎ、障害に気づいて直すため。問い合わせで知らせてもらった不具合を直すため。通報を受けて、危ない使い方や規約に反する使い方に対応するため | 不正な利用を防ぎ、障害に気づいて直すため。ログインや設定の変更を、あとから確かめるため。問い合わせで知らせてもらった不具合を直すため。通報を受けて、危ない使い方や規約に反する使い方に対応するため |
| 8.（「ログ：7日で消えます。」の前に足す） | （なし） | 監査の記録：起きてから30日で消します。途中で書き換えたり消したりはしません。 |
| 8.「退会したとき」の「次のものは、相手のために残り」の前に足す | （なし） | 監査の記録は、退会しても消さず、上の期間（起きてから30日）で消えます（乗っ取りなどを、あとから確かめられるようにするため）。 |
| 12.（「退会すれば、アプリからいつでも消せます。」の次） | （なし） | 監査の記録は、退会しても、消去を求められても、起きてから30日は残し、そのあとに消えます。 |

- 11.（Google のユーザーデータの扱い）と英語の段落は変えない（カレンダーの中身は記録しない。連携と解除の時刻だけ）。
- 紹介のページ（`apps/web/landing.html`）は保存の期間を書いていないので変えない。

## 認可と秘匿
- 閲覧者IDの使い方：記録の `actor_id` は、閲覧者（アクセストークンの利用者）か、Cookie の更新用トークンから見つけたセッションの利用者。経路・本文の ID は使わない。`subject_id` は、今の `setSharing` が受ける相手の ID（友達であることは今の API で確かめている）。
- 他人のデータに届かないことの保証：読む API がない。アプリのコードに `audit_events` の SELECT がないことを、ソースを読むテストで確かめる。
- 区別させない応答：応答・エラー・時間を変えない（記録は同じ batch の文が1つ増えるだけ）。相手は、自分が「見せない」にされたことを記録から知る手段を持たない。開示の求めでも、答えるのは `actor_id` が本人の行だけで、`subject_id` が本人の行は開示しない（「6.」）。
- 個人情報：ID と決まった値だけ。ログに出さない。

## テスト計画

### 単体テスト（実装PRで必須）
- [x] 正常系：ログイン（Google・LINE・E2E 用）で `session_started` が1行（`provider`・`session_id`）。ログアウト・全端末ログアウト・再利用の検知で `sessions_revoked`（`reason`）。カレンダーの連携・連携し直し・解除で `calendar_connected`・`calendar_disconnected`。見せる／見せないの変更で `sharing_changed`（`subject_id`・`visible`）。退会で `account_withdrawn`
- [x] 変わらなかったときは書かない：失効済みのセッションのログアウト、連携していないときの解除、退会した人のログイン（セッションができない）・連携の callback・公開設定
- [x] 同じ batch：変更の文が失敗したら記録も残らない（記録の文を失敗させたら、変更も残らない）
- [x] 中身：どの行にもメールアドレス・名前・トークンのハッシュ・ブラウザの要約が入らない（列が決まった値だけであること。CHECK に外れる値は INSERT できない）
- [x] 追記専用（ソースを読むテスト）：`apps/api/src` のテスト以外のすべての `.ts` を読み（読み方は確認事項1）、`audit_events` を含む SQL が `shared/audit.ts` の INSERT 1つと掃除の DELETE 1つだけ（UPDATE・SELECT・REPLACE・ON CONFLICT・ほかの DELETE がない）こと。Drizzle の表の定義がないこと
- [x] トリガー：マイグレーションを当てたあと、`sqlite_master` に `audit_events_no_update`・`audit_events_no_early_delete` の2つがある。UPDATE は止まる。29日より新しい行の DELETE は止まる。30日を過ぎた行は掃除で消える。トリガーはデータベースの時計で判定するので、「止まる」テストの行は、テストの時計（`2026-10-10` に固定）ではなく `Date.now()` を基準に作る
- [x] 境界値・期限：ちょうど30日の行は残り、30日を過ぎた行は消える。1回に1000行まで消し、上限に届いたら `cleanup_capped`（`step: "cleanup_audit_events"`）
- [x] 数：`RETENTION.auditEventsDays` が30で、マイグレーションのトリガーの日数が `auditEventsDays - 1`（`retention-constants.test.ts`）。`packages/shared/src/retention.test.ts` の `RETENTION` 全体を比べるテストに `auditEventsDays: 30` を足す
- [x] 退会：退会の両方の段のあとも、本人の記録が残る（`actor_id` は同じ ID）
- [x] 他人のIDでは取得・更新できない：読む API がないこと（上のソースを読むテストで、SELECT がない）。公開設定は今のテストのとおり、友達でない相手には書けない（記録も残らない）
- [x] プライバシー ポリシー：本文の2.・3.・8.・12.・退会に監査の記録が出て、期間は `RETENTION.auditEventsDays` から出る（`legal.test.tsx`）

### E2Eテスト（対象にする利用者の流れ）
- 対象なし。画面も応答も変わらず、記録は API の外から見えないため。単体テストで確かめる。

## スコープ外
- 読む API・運営の画面・記録の書き出し（CSV など）。
- ブロック・通報・友達の追加と解除・表示名の変更・行きたいなどの記録（決めたこと1）。
- ログインの失敗、更新用トークンの交換、休眠、Google 側の許可の取り消しの記録。
- D1 の復元（Time Travel）に残る記録の扱い（#89。消したあとも最大30日は復元の記録に残ることは、今の本文の8.のとおり）。
- 記録の改ざんの検知（ハッシュの鎖など）。運営は Cloudflare のアカウントでトリガーを外せる立場にあるが、本番で外さないことを手順書に書き、トリガーがあることを単体テストで確かめることで足りるとする（決めたこと5）。

## 確認事項（合意前に解消する）
1. （解消。決めたこと6）追記専用のソースを読むテスト（「テスト計画」）で、`apps/api/src` のファイルをどう読むか。
   - 選択肢：（a）`import.meta.glob(..., { query: "?raw", eager: true })`（apps/web のテストでは使っているが、apps/api ではまだ使っていない。Workers のランタイムのテストで動くかは確かめていない）（b）`apps/api/vitest.config.ts` で `node:fs` から読み、`define` で渡す（今の `__WEB_INDEX_CSS__`・`__WAF_TF__` と同じ形。Workers には fs がないため）
   - 推奨（b）だったが、実装PRで（a）が Workers のランタイムで動くことを確かめ、（a）にした（決めたこと6）。

## 実装PRで書き換える仕様書と文書
- docs/requirements.md：F-17（退会）に「監査ログは消さず、起きてから30日で消える（docs/specs/T-63-audit-log.md）」を足す。「悪用対策と運用」の監査ログの行に、ログアウト・再利用の失効・退会を足し、この仕様書への参照を付ける。
- 各仕様書のスコープ外の「監査ログ（#41）」を、この仕様書への参照に直す：docs/specs/T-01-auth.md（スコープ外と決定事項6）・T-02-friends.md・T-03-availability.md・T-06-calendar.md・T-13-monitoring.md・T-16-withdrawal.md・T-17-retention.md。
- docs/specs/T-16-withdrawal.md：「入口を止める段」の消す一覧に「監査ログは消さない（T-63）」（「5.」）。
- docs/specs/T-17-retention.md：「1. 保持期間の一覧」に監査ログの行（「4.」）。「9.」の毎分の step の名前と `cleanup_capped_minutely` の並びに `cleanup_audit_events`。
- docs/specs/T-19-privacy-terms.md：「9.」の「次のタスクが入るときは」の監査ログ（#41）（「7.」）。
- 監視の手順書 docs/runbooks/monitoring.md：`cleanup_capped_minutely` の step の並びに `cleanup_audit_events`。節「監査ログの読み方」（「6.」）。docs/specs/T-13-monitoring.md「4.」の `cleanup_capped` の毎分の step の並び、docs/specs/T-12-data-growth.md の `step` の一覧にも足す。
- T-64（ログの許可リスト。#251）の `CRON_STEPS`：`cleanup_audit_events` を足す。T-64 の実装が先に入っていなければ、T-64 の実装PRで足す（「4.」）。
- `packages/shared/src/retention.test.ts`：`RETENTION` 全体を比べているので、`auditEventsDays: 30` を足す。

## 変更履歴
| 日付 | 変更内容 | 理由 |
| --- | --- | --- |
| 2026-11-28 | 下書きを作った | issue #41 |
| 2026-11-28 | 開示の求めで答える行、記録の文の置き方、トリガーの扱い、プライバシー ポリシーの12.、実装PRで書き換える文書を足した。決めたこと1〜3を決めた | 仕様書PR #249 のレビュー |
| 2026-11-29 | 実装した。確認事項1を（a）`import.meta.glob` の `?raw` に決めた（決めたこと6）。関数の引数（`auditStatement` の条件、`revokeSession`・`setSharing`・`disconnect` に渡す閲覧者）、掃除の関数の置き場所、`CRON_STEPS` を T-64 とあとからマージする方で足すこと、改定日を書いた | 実装PR |
