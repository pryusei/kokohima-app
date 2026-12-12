# 手順書：外に貼るリンクの `?src=`（登録の来た元）

外に貼るリンクに `?src=<値>` を付けると、そこから来て登録した人の `users.signup_src` に値が入る（仕様は docs/specs/T-92-signup-src-first-friend.md と docs/specs/T-125-signup-src-fix.md）。付いていないリンクから来て、先に記録した来た元もリンクの Cookie（招待・グループ・誘いのリンク）もない人は `unknown`（NULL）になり、あとから分ける方法はない。貼り替えは人の作業。

## 決まり
- 貼るのは紹介のページ（`https://kokohima.app/`）か暇つぶしガチャ（`https://kokohima.app/gacha`）の URL。どちらでも、`?src=` の値が来た元の Cookie（7日）に入る。
- 値は下の表の小文字のものだけ。大文字（`NeoApp`）・表にない値・空は記録されない（NULL）。
- 先に来た元が残る（ファーストタッチ）。7日のうちに別の `?src=` のリンクから来ても、最初の値のまま。
- 招待リンク・グループのリンク・誘いのリンクには `?src=` を付けない（先に記録した来た元・ログインの画面の有効な `src` がなく、リンクの Cookie がある人は `friend`。それもなければ未分類。T-125 決めたこと4・6）。
- 表にない場所に貼るときは、近い値を使う。掲載サイトで名前の値がないものは `listing`。名前で分けたい場所が増えたら、仕様書PR → 実装PRで値を足してから、この表に行を足す。

## 付与リスト

| 貼る場所 | URL |
| --- | --- |
| X（プロフィールのリンク・固定ポスト・各ポスト） | `https://kokohima.app/?src=x` |
| Instagram（プロフィールのリンク・ストーリーズのリンク） | `https://kokohima.app/?src=instagram` |
| TikTok（プロフィールのリンク） | `https://kokohima.app/?src=tiktok` |
| YouTube（概要欄・固定コメント・チャンネルのリンク） | `https://kokohima.app/?src=youtube` |
| Threads | `https://kokohima.app/?src=threads` |
| Facebook | `https://kokohima.app/?src=facebook` |
| LINE（公式アカウント・グループやオープンチャットへの投稿） | `https://kokohima.app/?src=line` |
| Product Hunt | `https://kokohima.app/?src=producthunt` |
| tsukutta（掲載ページのリンク） | `https://kokohima.app/?src=tsukutta` |
| NeoApp（掲載ページのリンク） | `https://kokohima.app/?src=neoapp` |
| Tamago（掲載ページのリンク） | `https://kokohima.app/?src=tamago` |
| 上のほかの掲載サイト・紹介サイト・プロモート用 URL | `https://kokohima.app/?src=listing` |
| SNS からガチャを直接見せるとき | `https://kokohima.app/gacha?src=<上の値>`（例：`?src=youtube`） |
| 暇つぶしガチャから紹介のページへ | `?src=gacha`（コードで付与済み。貼り替え不要） |
| 友達からの紹介 | 招待リンク・グループのリンク・誘いのリンクをそのまま（ほかに来た元がなければ `friend`） |

掲載サイトの4つ（`tsukutta`・`neoapp`・`tamago`・`listing`）と、ガチャの入口・`friend` は、T-125 の実装PRを本番にデプロイした日から記録される。それより前に付けても NULL になる。

## 貼り替えたあとに確かめる
1. 貼った URL を開き、開発者ツールの「Application → Cookies」で `__Host-kh_src` に値が入っていることを見る（Cookie は HttpOnly なので、画面の JavaScript からは見えない）。
2. 管理画面（`/admin`）の「登録の来た元」、または docs/runbooks/kpi-cohort.md の SQL で、次の登録から `unknown` 以外が入り始めたかを見る。
