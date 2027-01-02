# 手順書：KPI「友達がいる新規」のコホート集計（運用者）

登録した人が7日以内に友達とつながれたかを、登録の日（日本時間）と来た元（`?src=`）ごとに数える。仕様は docs/specs/T-100-kpi-cohort-sql.md、判定の定義は docs/specs/T-92-signup-src-first-friend.md 決めたこと6・7。

- **計測の開始日：2026-12-05**（T-92。来た元と初めて友達ができた時刻を残し始めた日。pryusei/kokohima-app#352）。これより前の登録は、来た元が `unknown` に入る。初めて友達ができた時刻は、マイグレーションのときに残っていた友達の行から埋めたので、それより前に解除・ブロックした友達は数えられない。
- 読むだけ（SELECT）。書き込み・削除はしない。D1 の制約（1文のバインド変数100個・30秒）に当たらないよう、登録の時刻の範囲と索引（`users_created_at`）で絞る。1回に集計できるのは366日まで。

## 数え方
| 項目 | 意味 |
| --- | --- |
| day | 登録の日本時間の日付（コホート） |
| src | 登録したときの来た元。分からない人は `unknown` |
| signups | 登録した人の数（退会した人を除く） |
| reached | 登録から168時間（7日）以内に、初めて友達ができた人の数。一度できれば、あとで解除・ブロックしても到達のまま。168時間ちょうどは入れない。「今」（`--now`）より後にできた友達は数えない |
| pending | まだ168時間たっていなくて、友達もまだの人の数（「未到達」とは決めない） |
| reach_rate | reached ÷ signups（%・小数1桁） |
| status | pending が1人でもいれば「暫定」（率はその時点の下限）、いなければ「確定」 |

## 流し方
手元の作業コピーで（本番の D1 を読むので、Cloudflare にログインしている必要がある。`pnpm --filter api exec wrangler login`）：

```bash
pnpm --filter api kpi:cohort --from 2026-12-05 --to 2026-12-11
```

- `--from`・`--to`：日本時間の日付（どちらもその日を含む）。
- `--query cohort|zero|provider`：1つだけ流す（既定は3つとも）。
- `--now "2026-12-20 00:00:00"`：「今」を UTC の日時で決める（既定は流した時刻）。過去の時点の数を作り直すときに使う。
- `--print`：SQL を出すだけで流さない。`--local`：手元の D1（`wrangler dev` の保存先）に流す。

出力の最後の「読んだ行」（`rows_read`）が、期間の登録の数に近いことを確かめる（全部の利用者を読んでいたら、索引が使われていない）。

## SQL
`--print` で出るものと同じ。`@FROM@`・`@TO@` は日本時間の日付、`@NOW@` は `now` か UTC の日時。値はスクリプトが形を確かめてから入れる（SQL に直接手で書くときも、この形だけにする）。

### 1. 主の表：登録の日 × 来た元
```sql
WITH p AS (
  SELECT (CAST(strftime('%s', '@FROM@') AS INTEGER) - 32400) * 1000 AS from_ms,
         (CAST(strftime('%s', '@TO@', '+1 day') AS INTEGER) - 32400) * 1000 AS to_ms,
         CAST(strftime('%s', '@NOW@') AS INTEGER) * 1000 AS now_ms
)
SELECT date(u.created_at / 1000, 'unixepoch', '+9 hours') AS day,
       COALESCE(u.signup_src, 'unknown') AS src,
       COUNT(*) AS signups,
       SUM((u.first_friend_at IS NOT NULL AND u.first_friend_at >= u.created_at AND u.first_friend_at < u.created_at + 604800000 AND u.first_friend_at < p.now_ms)) AS reached,
       SUM(NOT (u.first_friend_at IS NOT NULL AND u.first_friend_at >= u.created_at AND u.first_friend_at < u.created_at + 604800000 AND u.first_friend_at < p.now_ms) AND (p.now_ms < u.created_at + 604800000)) AS pending,
       ROUND(100.0 * SUM((u.first_friend_at IS NOT NULL AND u.first_friend_at >= u.created_at AND u.first_friend_at < u.created_at + 604800000 AND u.first_friend_at < p.now_ms)) / COUNT(*), 1) AS reach_rate,
       CASE WHEN SUM(NOT (u.first_friend_at IS NOT NULL AND u.first_friend_at >= u.created_at AND u.first_friend_at < u.created_at + 604800000 AND u.first_friend_at < p.now_ms) AND (p.now_ms < u.created_at + 604800000)) > 0 THEN '暫定' ELSE '確定' END AS status
FROM p CROSS JOIN users u
WHERE u.withdrawn_at IS NULL AND u.created_at >= p.from_ms AND u.created_at < p.to_ms
GROUP BY day, src
ORDER BY day, src;
```

### 2. 補助：友達が0人のまま7日たった人の割合
窓が閉じた人（登録から168時間たった人）だけを分母にする。来た元ごとと、全体（`ALL`）。

```sql
WITH p AS (
  SELECT (CAST(strftime('%s', '@FROM@') AS INTEGER) - 32400) * 1000 AS from_ms,
         (CAST(strftime('%s', '@TO@', '+1 day') AS INTEGER) - 32400) * 1000 AS to_ms,
         CAST(strftime('%s', '@NOW@') AS INTEGER) * 1000 AS now_ms
),
closed AS (
  SELECT COALESCE(u.signup_src, 'unknown') AS src, (u.first_friend_at IS NOT NULL AND u.first_friend_at >= u.created_at AND u.first_friend_at < u.created_at + 604800000 AND u.first_friend_at < p.now_ms) AS reached
  FROM p CROSS JOIN users u
WHERE u.withdrawn_at IS NULL AND u.created_at >= p.from_ms AND u.created_at < p.to_ms AND NOT (p.now_ms < u.created_at + 604800000)
),
by_src AS (SELECT src, COUNT(*) AS closed, SUM(NOT reached) AS zero_after_7d FROM closed GROUP BY src),
total AS (SELECT 'ALL' AS src, SUM(closed) AS closed, SUM(zero_after_7d) AS zero_after_7d FROM by_src)
SELECT src, closed, zero_after_7d, ROUND(100.0 * zero_after_7d / closed, 1) AS zero_rate
FROM (SELECT * FROM by_src UNION ALL SELECT * FROM total WHERE closed IS NOT NULL)
ORDER BY src = 'ALL', src;
```

### 3. 補助：登録の経路（最初に使ったログイン）ごと
経路は、その人のログインの記録のうち一番古いもの（`google`・`line`・`apple`）。

```sql
WITH p AS (
  SELECT (CAST(strftime('%s', '@FROM@') AS INTEGER) - 32400) * 1000 AS from_ms,
         (CAST(strftime('%s', '@TO@', '+1 day') AS INTEGER) - 32400) * 1000 AS to_ms,
         CAST(strftime('%s', '@NOW@') AS INTEGER) * 1000 AS now_ms
)
SELECT date(u.created_at / 1000, 'unixepoch', '+9 hours') AS day,
       COALESCE((SELECT i.provider FROM user_identities i WHERE i.user_id = u.id ORDER BY i.created_at, i.id LIMIT 1), 'unknown') AS provider,
       COUNT(*) AS signups,
       SUM((u.first_friend_at IS NOT NULL AND u.first_friend_at >= u.created_at AND u.first_friend_at < u.created_at + 604800000 AND u.first_friend_at < p.now_ms)) AS reached,
       SUM(NOT (u.first_friend_at IS NOT NULL AND u.first_friend_at >= u.created_at AND u.first_friend_at < u.created_at + 604800000 AND u.first_friend_at < p.now_ms) AND (p.now_ms < u.created_at + 604800000)) AS pending,
       ROUND(100.0 * SUM((u.first_friend_at IS NOT NULL AND u.first_friend_at >= u.created_at AND u.first_friend_at < u.created_at + 604800000 AND u.first_friend_at < p.now_ms)) / COUNT(*), 1) AS reach_rate,
       CASE WHEN SUM(NOT (u.first_friend_at IS NOT NULL AND u.first_friend_at >= u.created_at AND u.first_friend_at < u.created_at + 604800000 AND u.first_friend_at < p.now_ms) AND (p.now_ms < u.created_at + 604800000)) > 0 THEN '暫定' ELSE '確定' END AS status
FROM p CROSS JOIN users u
WHERE u.withdrawn_at IS NULL AND u.created_at >= p.from_ms AND u.created_at < p.to_ms
GROUP BY day, provider
ORDER BY day, provider;
```

### 4. 補助：招待の段（T-128。2027-01-02 から）
招待のリンクを作った数（`invite_created`）と、リンクの受け口を開いた数（`invite_view`）。種類は friend（招待リンク）・group（グループ）・kokodou（誘いのリンク）。`browser` が `line` なら LINE の中で開かれた。日本時間の日付で絞る。`kpi:cohort` には入っていないので、`pnpm --filter api exec wrangler d1 execute DB --remote --env prod --command "…"` で流す。

```sql
SELECT step, detail, browser, SUM(count) AS n FROM login_funnel_daily_counts
WHERE day BETWEEN '@FROM@' AND '@TO@' AND step IN ('invite_created', 'invite_view')
GROUP BY step, detail, browser ORDER BY step, detail, browser;
```

招待から登録した数は `signup_daily_counts` の `route = 'handoff'`、最初の友達は上の主の表の `reached`。ファネルは「招待を作った → 受け口を開いた → 招待から登録（handoff）→ 友達」の順に並べる。開いた数は開き直しも数えるので、人数ではなく回数として読む。

## 確かめ方（新しい登録1件を追う）
1. 紹介のページを `?src=instagram` などで開いて登録し、招待リンクで友達になる。
2. その日を `--from`・`--to` にして流し、その日・その来た元の行が signups 1・reached 1 になる（ほかの登録があればその分も足される）。
