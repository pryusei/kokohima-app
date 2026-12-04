import { PLATFORM_RETENTION, RETENTION } from "@kokohima/shared";
import { Bullets, Clause, External, LegalDocument, Mail, Numbered, SubClause } from "./LegalDocument";
import { PRIVACY_REVISION_CHANGES } from "./legal";

// プライバシー ポリシー（docs/specs/T-19-privacy-terms.md「6.」の文案のとおり。要点と14.は docs/specs/T-77-legal-revision.md「2.」）。
// 保存期間の数は packages/shared の RETENTION から出す（文に数を直書きしない。「9.」）

const R = RETENTION;
const P = PLATFORM_RETENTION;
/** ここ暇の枠は、始まりから「長さの上限＋猶予」日で消える（終わりからは「猶予」〜「長さの上限＋猶予」日） */
const availabilityDays = R.availabilityMaxLengthDays + R.availabilityGraceDays;

export function PrivacyPage() {
  return (
    <LegalDocument title="プライバシー ポリシー" changes={PRIVACY_REVISION_CHANGES}>
      <p>ここ暇 運営（以下「運営」）は、Web アプリ「ここ暇」（以下「このサービス」）で預かる個人情報を、次のとおり扱います。</p>

      {/* 本文の言い換えだけ。新しい約束は足さず、番号も付けない（docs/specs/T-77-legal-revision.md「2.」決めたこと3） */}
      <Clause title="要点">
        <Bullets>
          <li>カレンダーからは、空き／埋まりの時刻だけを受け取ります。予定のタイトル・場所・参加者は、取得も保存もしません（「2.」）。</li>
          <li>「見せない」にした友達には、暇がないときと同じに見えます。ブロック・通報は、相手に知らせません（「4.」）。</li>
          <li>広告を出さず、預かった情報を売らず、外のアクセス解析のツールは使いません（「3.」）。</li>
          <li>
            誘い・募集は、予定が終わってから{R.invitationsDays}日で消えます。退会すると、名前・友達・ここ暇などをすぐに消します（相手のために残るものは「8.」）。
          </li>
          <li>くわしくは下の本文のとおりで、本文が優先します。</li>
        </Bullets>
      </Clause>

      <Clause title="1. 運営者と連絡先">
        <Bullets>
          <li>運営者：ここ暇 運営</li>
          <li>
            連絡先：<Mail />
          </li>
          <li>運営者の氏名と住所は、個人情報保護法にもとづいて求められたときに、遅滞なくお知らせします。</li>
        </Bullets>
      </Clause>

      <Clause title="2. 預かる情報">
        <SubClause title="ログインで受け取るもの">
          <Bullets>
            <li>Google でログインした人：Google アカウントの識別子（Google がアカウントごとに発行する番号）と、Google で確認済みのメールアドレス</li>
            <li>LINE でログインした人：LINE の識別子（LINE がこのサービスに対して発行する番号）だけ。メールアドレスは受け取りません。</li>
            <li>Google・LINE のアカウントの名前・プロフィール写真・パスワードは受け取りません。LINE の友だちやトークも受け取りません。</li>
          </Bullets>
        </SubClause>
        <SubClause title="あなたが入力するもの">
          <Bullets>
            <li>表示名と、アイコンの画像（設定した人だけ。端末で小さく作り直してから受け取り、位置情報などの画像に付いた情報は保存しません。設定しなければ、表示名の1文字めを出します）</li>
            <li>ここ暇（誘っていい時間の範囲）、くり返し（カレンダーの予定で外れた日を含みます）、時間帯プリセット</li>
            <li>友達ごとの「見せる／見せない」の設定</li>
            <li>誘い・募集の内容（相手、日時、エリア、ひとこと、リンク）、返事、決まった予定</li>
            <li>行きたい（ひとこと、エリア、リンク）と、行きたいごとの見せない相手。置いた回数の記録（中身は持ちません）</li>
            <li>行きたいのお店をAIで探すときの、ひとことと入れたエリア（AIに渡してお店を探すためだけに使います。探すときに送った内容と候補は、このサービスには残しません）と、探した回数と結果の種類の記録（1日に探せる回数を数えるため。入力した言葉と候補は持ちません）。この記録には、ログインに使った Google・LINE の識別子から元に戻せない形で作った値も入れます（退会して同じアカウントで登録し直しても、1日に探せる回数を数え直さないため）</li>
            <li>アイコンを変えた回数の記録（1日に変えられる回数を数えるため。画像は持ちません）</li>
            <li>
              友達の関係と、発行した招待リンク・グループのリンク（グループの名前、入っている人、グループでできた友達の組、グループの中で友達を解除・ブロックした組（どちらがしたかは記録しません）。リンクの鍵は、元に戻せない形でだけ保存します）
            </li>
            <li>誘いのリンク（日時・エリア・ひとこと・リンク。リンクの鍵は、元に戻せない形でだけ保存します）</li>
            <li>ブロックした相手と、ブロックした時刻</li>
            <li>タイムゾーン（今は、すべての人が日本時間です）</li>
            <li>
              問い合わせの種類と内容。送るときに、ログインに使っているメールアドレス（LINE でログインした人にはありません）と、利用者を区別する番号を一緒に運営に届けます。
            </li>
            <li>通報の理由と、くわしく（書いたときだけ）、通報した相手。誘い・募集から通報したときは、その誘い・募集の日時・エリア・ひとこと・リンクも一緒に運営に届けます（メールアドレスは届けません）。</li>
          </Bullets>
        </SubClause>
        <SubClause title="カレンダーを連携した人から受け取るもの">
          <Bullets>
            <li>Google カレンダーの、空き／埋まりの時刻だけ。予定のタイトル・場所・参加者・説明は、取得も保存もしません。</li>
            <li>Google から受け取る許可（更新用のトークン）。暗号化して保存します。</li>
            <li>このサービスが前にあなたの Google カレンダーに作った「ここ暇」カレンダーの識別子（作った人だけ。今は新しく作りません）</li>
          </Bullets>
        </SubClause>
        <SubClause title="通知のためのもの">
          <Bullets>
            <li>お知らせ（アプリの中で読む通知）と、通知の設定（ロック画面に名前と日時を出すかを含みます）</li>
            <li>プッシュ通知の宛先（ブラウザが発行する URL）と、通知の中身を暗号化するための鍵（ブラウザが発行するもの）。どちらも暗号化して保存します。</li>
          </Bullets>
        </SubClause>
        <SubClause title="使うときに自動で生まれるもの">
          <Bullets>
            <li>ログインの記録：ログインした時刻と、最後に使った時刻</li>
            <li>
              新しい端末でのログインに気づくための、ブラウザ名と OS 名の要約（例：「Safari /
              iOS」）。新しい端末でのログインのお知らせと、その処理の記録に入ります。ブラウザが送る情報（User-Agent）の全文と IP
              アドレスは保存しません。
            </li>
            <li>IP アドレス：短い時間に同じ操作がくり返されていないかの判定に使います。このサービスのデータベースには保存しません。</li>
            <li>
              動作の記録（ログ）：障害や不正に気づくための記録です。利用者を区別する番号が入ることがありますが、メールアドレス・名前・ひとこと・トークン・カレンダーの認証情報は入れません。
            </li>
            <li>
              監査の記録：ログイン・ログアウト、カレンダーの連携と解除、「見せる／見せない」の変更、退会をした時刻と、その種類です。あとから確かめるためのもので、利用者を区別する番号（「見せる／見せない」では相手の番号も）が入ります。メールアドレス・名前・IP
              アドレス・ブラウザの情報・トークンは入れません。
            </li>
            <li>
              紹介のページと暇つぶしガチャを開いた回数（来た元の種類ごと・日ごとの数だけ。決めた種類にないサイトから来たときは、そのサイトのドメインも）と、登録した人の数（招待リンク・グループのリンク・誘いのリンクから来たかどうかで分けた、日ごとの数だけ）。ログインの画面を開いた回数と、ログインを始めた・終えた回数（紹介のページのどのリンクから来たか・ログインの方法・アプリ内ブラウザの種類・結果ごとの、日ごとの数だけ）。誰が開いたか・誰が登録したかが分かる情報は記録しません。
            </li>
            <li>処理の記録：通知など、あとで行う処理の記録です。誰がどの誘いに返事をしたかなどが入ります。</li>
            <li>
              二重の送信を防ぐための記録：同じ操作が2回届いたときに、1回目と同じ結果を返すための記録です。送った誘いなどの内容が入ります。
            </li>
          </Bullets>
        </SubClause>
      </Clause>

      <Clause title="3. 使う目的">
        <Numbered>
          <li>ログインと、本人の確認のため</li>
          <li>友達どうしで「ここ暇」を見せ合い、誘い・募集・返事をやりとりするため</li>
          <li>決まった予定を、あなたが選んだときに、Google カレンダーの追加の画面やカレンダーのファイル（.ics）で渡すため</li>
          <li>連携したカレンダーに予定が入ったとき、重なる「ここ暇」を自動で取り消し、空いている時間を候補として出すため</li>
          <li>
            誘い・予定・友達の追加などを、お知らせ・プッシュ通知・メールで知らせるため。新しい端末でのログインを、メールで知らせるため（メールアドレスがない人には、お知らせ一覧にだけ出します）
          </li>
          <li>誘い・募集に付けたリンクの、タイトルと画像のプレビューを作るため</li>
          <li>
            不正な利用を防ぎ、障害に気づいて直すため。ログインや設定の変更を、あとから確かめるため。問い合わせで知らせてもらった不具合を直すため。通報を受けて、危ない使い方や規約に反する使い方に対応するため
          </li>
          <li>この規約・ポリシーの大事な変更など、運営からの大事なお知らせを送り、問い合わせに答えるため</li>
          <li>問い合わせでもらったご意見をもとに、このサービスを良くするため</li>
          <li>どこから来た人が多いかを日ごとの数で知り、紹介のしかたを良くするため</li>
          <li>行きたいのひとことから、AIでお店を探してリンクとエリアを入れるため</li>
        </Numbered>
        <p>
          メールアドレスは、5.のお知らせのメール、8.の運営からの連絡と問い合わせへの返事（問い合わせのときは、返信先として運営の連絡用の
          Slack に届けます）、「12.」の求めでの本人の確認にだけ使います。
        </p>
        <p>このサービスは、広告を出しません。預かった情報を売りません。外のアクセス解析のツールは使いません。</p>
      </Clause>

      <Clause title="4. ほかの利用者に見えるもの">
        <Bullets>
          <li>友達になるのは、招待リンクを開いて「友達になる」を押したときと、グループのリンクでグループに入ったときと、誘いのリンクで返事をしたときだけです。友達でない人に、あなたの「ここ暇」は見えません。</li>
          <li>
            友達には、あなたの表示名とアイコンの画像と、「見せる」にした友達にだけ「ここ暇」（時刻の範囲と、「夜」「4限のあと」などの時間帯の名前）が見えます。「見せない」にした友達には、暇がないときと同じに見えます。
          </li>
          <li>誘いの相手には、送った内容（日時・エリア・ひとこと・リンク）と返事が見えます。</li>
          <li>
            行きたいは、見せない相手に選んだ人を除く友達全員（あとから友達になった人を含みます）に見えます。「ここ暇」の「見せる／見せない」とは別の設定です。外した友達には、置いていないときと同じに見えます。
          </li>
          <li>
            募集では、募集した人に見えるのは、応じた人の数だけです。応じた人の名前は、募集した人が「決める」まで、誰にも見せません。「決める」と、決まった予定の参加者どうしには、友達でなくても、おたがいの表示名が見えます（アイコンの画像は、友達どうしと、招待リンク・グループのリンク・誘いのリンクを開いた人と、同じグループに入っている人にだけ見えます）。
          </li>
          <li>招待リンクを開いた人には、リンクを発行した人の表示名とアイコンの画像が見えます。</li>
          <li>
            グループのリンクを開いた人には、ログインしていなくても、グループの名前と、グループを作った人とグループに入っている人（「このグループの人と友達になる」を選んだ人）の表示名とアイコンの画像が見えます。グループに入っている人には、グループの画面で、グループを作った人と、「このグループの人と友達になる」を選んで入っている人の表示名とアイコンの画像が見えます（友達でなくても見えます）。ここ暇と行きたいは、今までどおり友達にだけ見えます。グループを作った人には、入っている人全員と、抜けてから{R.ringLeftMembersDays}日までの人の表示名とアイコンの画像が見えます。
          </li>
          <li>
            グループに入ると、グループを作った人と、入るときに選んだ人と友達になります。選ばなかったこと・グループから抜けたこと・外したこと・グループの名前を変えたこと・グループをなくしたことは、相手に知らせません。グループを作った人が人をグループから外すと、そのグループでできたその人との友達もなくなります。グループの中で友達を解除・ブロックした相手とは、同じグループに入り直しても友達になりません。
          </li>
          <li>
            誘いのリンクを開いた人には、ログインしていなくても、送った人の表示名とアイコンの画像と日時が見えます。ログインすると、エリア・ひとこと・リンクも見えます。
          </li>
          <li>誘いのリンクで返事をすると、どの返事でも、送った人と友達になります。リンクは最初に返事した1人だけが使えます。開いたことは送った人に知らせません。</li>
          <li>
            決まった予定の「Googleカレンダーに追加」を押すと、ほかの参加者の表示名・日時・エリア・アプリと誘いのリンクを入れた Google
            カレンダーの追加の画面を開きます。保存するかは、その参加者が Google の画面で決めます。.ics
            のファイルにも同じ内容が入ります。保存した予定はその参加者の Google アカウントやカレンダーの中にあり、運営は消せません。
          </li>
          <li>退会すると、相手の履歴には「退会したユーザー」と出ます。</li>
          <li>
            ブロックや通報をしたことは、相手に知らせません。ブロックした相手には、友達を解除したときと同じに見えます。ブロックしている間は、どちらの招待リンク・グループのリンク・誘いのリンクからも友達になれません。ログインして開くと、使えないリンクと同じ表示になります（ログインせずに開くと、ほかの招待リンクと同じく、発行した人の表示名とアイコンの画像が見えます。グループのリンクをログインせずに開くと、グループの名前とグループの人の表示名とアイコンの画像が見えます。誘いのリンクをログインせずに開くと、送った人の表示名とアイコンの画像と日時が見えます）。
          </li>
        </Bullets>
      </Clause>

      <Clause title="5. 外部の事業者に任せること（委託）">
        <p>
          このサービスは、次の事業者に、必要な範囲で情報の取り扱いを任せています。外国の事業者に任せるときの扱いは「7.」のとおりです。
        </p>
        <SubClause title="Cloudflare, Inc.（米国）">
          <Bullets>
            <li>任せること：サーバー、データベース、ファイルの保管、処理の待ち行列、一時的な記録、ログ、ドメイン</li>
            <li>渡すもの：このサービスのすべての情報</li>
          </Bullets>
        </SubClause>
        <SubClause title="Google LLC（米国）">
          <Bullets>
            <li>任せること：ログインと、カレンダーの連携</li>
            <li>
              渡すもの：ログインの手続き。連携した人のカレンダーへの、空き／埋まりの問い合わせ。前に「ここ暇」カレンダーに書いた予定の、キャンセル・抜けたときの削除（予定を区別する番号だけ）
            </li>
          </Bullets>
        </SubClause>
        <SubClause title="LINEヤフー株式会社（日本）">
          <Bullets>
            <li>任せること：LINE でのログイン</li>
            <li>渡すもの：ログインの手続き（LINE から受け取ったログインの確認の結果を、LINE に問い合わせて確かめることを含みます）</li>
          </Bullets>
        </SubClause>
        <SubClause title="Resend（米国の事業者。メールは東京の拠点から送ります）">
          <Bullets>
            <li>任せること：メールの配信</li>
            <li>
              渡すもの：メールアドレス、件名、お知らせの種類の短い説明。新しい端末でのログインのときは、ブラウザ名と OS
              名の要約と、ログインの日時。誰から何が届いたかの中身は渡しません。
            </li>
          </Bullets>
        </SubClause>
        <SubClause title="Slack Technologies, LLC（米国）">
          <Bullets>
            <li>任せること：問い合わせと通報を運営者に届けて、保管すること</li>
            <li>渡すもの：問い合わせの種類・内容・受け付けた時刻・利用者を区別する番号・返信先のメールアドレス</li>
            <li>
              通報で渡すもの：理由・くわしく・受け付けた時刻・通報した人と通報された人を区別する番号・ブロックもしたか。誘い・募集から通報したときは、その誘い・募集の日時・エリア・ひとこと・リンク。メールアドレスと名前は渡しません。
            </li>
          </Bullets>
        </SubClause>
        <SubClause title="Anthropic, PBC（米国）">
          <Bullets>
            <li>任せること：AI（Claude）で、Web を検索して、行きたいのひとことに合うお店を探すこと</li>
            <li>渡すもの：「お店をつなぐ」で探すときの、行きたいのひとことと、入れたエリアだけ。見せる相手も渡しません。利用者を区別する番号・名前・メールアドレス・友達・ここ暇・カレンダーの情報は渡しません。</li>
          </Bullets>
        </SubClause>
        <SubClause title="ブラウザのプッシュ通知の事業者（Google・Apple・Mozilla・Microsoft）">
          <Bullets>
            <li>任せること：プッシュ通知の配信</li>
            <li>
              渡すもの：通知の宛先と、暗号化した通知の中身。中身は、あなたの端末だけが読めるように暗号化し、事業者は読めません。中身はお知らせの種類（例：「誘いが届きました」）で、ロック画面に名前と日時を出すと選んだときだけ、相手の表示名と予定の日時も入ります。ひとこと・エリア・リンクは入れません。
            </li>
          </Bullets>
        </SubClause>
        <SubClause title="監視のためのサービス">
          <Bullets>
            <li>
              障害の知らせ（Slack）には、件数と監視の名前と、起きた障害（エラー）の要約を送ります。要約に利用者の情報が入らないことを確かめてから送り、入るおそれがあるときは、要約の知らせは送らず、件数と監視の名前だけにします。
            </li>
            <li>外からの動作の確認（Better Stack）は、このサービスの URL を開くだけです。利用者の情報は渡しません。</li>
          </Bullets>
        </SubClause>
        <SubClause title="リンクのプレビューを作るとき">
          <Bullets>
            <li>
              誘い・募集にリンクを付けると、運営のサーバーがそのページを読みに行きます。相手のサイトからは運営のサーバーのアクセスに見え、あなたの
              IP アドレスや Cookie は渡しません。
            </li>
            <li>ページの住所を調べるのに、Cloudflare の DNS（cloudflare-dns.com）を使います。</li>
            <li>画像は運営のサーバーから配るので、友達の端末が相手のサイトにつながることはありません。</li>
          </Bullets>
        </SubClause>
      </Clause>

      <Clause title="6. 第三者への提供">
        <Bullets>
          <li>
            本人の同意なく、個人データを第三者に提供しません。ただし、法令にもとづく場合（裁判所や警察などから、法令にもとづく求めがあったときなど）と、次の委託の場合は除きます。
          </li>
          <li>
            「5.」のように、使う目的のために必要な範囲で取り扱いを任せること（委託）は、法律上、第三者への提供にあたらないため、本人の同意によらずに任せます。外国の事業者に任せるときは、「7.」のとおり、個人情報保護法の基準に適合する体制を整えている事業者にだけ任せます。
          </li>
        </Bullets>
      </Clause>

      <Clause title="7. 外国の事業者に任せるとき">
        <p>
          「5.」の事業者のうち、Cloudflare・Google・Resend・Slack・Anthropic・ブラウザのプッシュ通知の事業者は、外国の事業者です。運営は、個人情報保護法の基準に適合する体制（日本の法律の定めに沿った措置を続けてとるための体制）を整えている事業者にだけ、個人データの取り扱いを任せます。本人の同意によらずに任せるため、外国にある第三者に個人データを渡すときに本人の求めに応じて知らせることになっている事項を、求めを待たずにここに書きます。
        </p>
        <p>
          監視のための障害の知らせ（Slack）と外からの動作の確認（Better Stack）は、「5.」のとおり、利用者の情報を渡さない使い方にしているので、ここには含めません（問い合わせと通報を届ける Slack は含めます）。
        </p>
        <SubClause title="外国の名称">
          <Bullets>
            <li>米国：Cloudflare・Google・Resend・Slack・Anthropic・ブラウザのプッシュ通知の事業者</li>
            <li>
              Cloudflare での通信の処理：世界各地の拠点（データセンター）で処理します。どの国の拠点で処理されるかは、アクセスする場所などによって変わるため、前もって特定できません。
            </li>
            <li>
              Cloudflare での保管（データベース・ファイル・処理の待ち行列・一時的な記録・ログ）：保管する場所の国を指定していないため、Cloudflare が選びます。前もって特定できません。
            </li>
          </Bullets>
        </SubClause>
        <SubClause title="体制を整えていることの確かめ方">
          <p>運営は、次の契約・条件に、下の「事業者がとる措置」が定められていることを確かめます。</p>
          <Bullets>
            <li>Cloudflare：Cloudflare のデータ処理に関する契約（DPA）</li>
            <li>Google：Google が、ログインとカレンダーの連携で預かるデータの処理について定める条件</li>
            <li>Resend：Resend のデータ処理に関する契約（DPA）</li>
            <li>Slack：Slack のデータ処理に関する契約（DPA）</li>
            <li>Anthropic：Anthropic のデータ処理に関する契約（DPA）</li>
            <li>
              ブラウザのプッシュ通知の事業者：それぞれの事業者が、プッシュ通知の配信について定める条件。渡すのは、その事業者が発行した宛先と、事業者が読めないように暗号化した通知の中身だけです。
            </li>
          </Bullets>
        </SubClause>
        <SubClause title="事業者がとる措置">
          <Bullets>
            <li>
              確かめるのは、事業者が、任された目的の範囲でだけ情報を扱うこと、安全管理の措置をとること、従業者とほかの委託先を監督すること、漏えいなどがあれば運営に知らせること、ほかの人に渡さないこと、契約が終わったときに情報を消すか返すこと、などです。
            </li>
          </Bullets>
        </SubClause>
        <SubClause title="確かめ続けること">
          <Bullets>
            <li>
              運営は、年に1回と、事業者が契約・条件を変えたと知ったときに、事業者の措置と、それに影響するおそれのある外国の制度を確かめます。
            </li>
            <li>措置に支障が出たときは、必要な対応をとり、続けるのが難しいときは、その事業者に任せるのをやめます。</li>
            <li>措置の実施に支障が見つかったときは、そのことと、とった対応を、ここに書きます。</li>
          </Bullets>
        </SubClause>
        <SubClause title="外国の個人情報の保護の制度">
          <Bullets>
            <li>
              個人情報保護委員会の「外国における個人情報の保護に関する制度等の調査」によると、米国の概要は次のとおりです。
              <Bullets>
                <li>
                  国全体の、個人情報の保護についての包括的な法律はありません。連邦取引委員会（FTC）が、不公正・欺瞞的な行為を禁じる法律（連邦取引委員会法第5条）にもとづいて取り締まるほか、分野ごとの法律（医療・金融・子どもの情報など）と、州の法律があります。
                </li>
                <li>安全保障などのために、政府が事業者に情報の提供を求めることができる制度があります。</li>
              </Bullets>
            </li>
            <li>詳しくは、個人情報保護委員会の調査をご覧ください。</li>
          </Bullets>
        </SubClause>
        <SubClause title="もっと詳しく知りたいとき">
          <Bullets>
            <li>
              体制の整え方、事業者がとる措置、確かめる頻度と方法、外国の制度、支障の有無とその対応について、もっと詳しく知りたいときは、
              <Mail /> に求めてください（「12.」）。遅滞なくお知らせします。
            </li>
          </Bullets>
        </SubClause>
      </Clause>

      <Clause title="8. 保存する期間">
        <Bullets>
          <li>
            アカウント（メールアドレス・表示名・タイムゾーン・Google と LINE の識別子）、友達、設定、くり返し：退会したときに消します。
          </li>
          <li>
            ここ暇の枠：始まってから{availabilityDays}日で消します（枠は最長{R.availabilityMaxLengthDays}日なので、終わってから
            {R.availabilityGraceDays}〜{availabilityDays}日です）。
          </li>
          <li>くり返しの、予定で外れた日の記録：その日から{R.recurrenceExceptionDaysBefore + 1}日目に消します。</li>
          <li>行きたいと、その見せない相手：消したとき・退会したときに消します（期限はありません）。</li>
          <li>行きたいを置いた回数の記録（1日に置ける回数を数えるため）：置いてから{R.wishPostsDays}日で消します。</li>
          <li>
            行きたいをAIで探した回数の記録（1日に探せる回数を数えるため。ログインの識別子から作った値を含みます）：その日から
            {R.wishSuggestionAttemptsDaysBefore + 1}日目に消します。
          </li>
          <li>アイコンを変えた回数の記録（1日に変えられる回数を数えるため）：その日から{R.dailyCountsDaysBefore + 1}日目に消します。</li>
          <li>
            誘い・募集・決まった予定：予定の時間（「この時間なら」で代わりの時間があれば、遅い方）が終わってから
            {R.invitationsDays}日で消します。
          </li>
          <li>
            お知らせの日ごとの数（1日に送る通知の上限を数えるため）：その日から{R.notificationDailyCountsDaysBefore + 1}
            日目に消します。
          </li>
          <li>
            お知らせ：作ってから{R.notificationsDays}日で消します。新しい端末でのログインのお知らせに入る、ブラウザ名と OS
            名の要約も同じです。
          </li>
          <li>招待リンク：期限から{R.inviteLinksDays}日で消します。</li>
          <li>
            グループ：作った人がなくすか退会するまで残します。作った人のほかに誰も入っていないグループは、リンクの期限から{R.ringsDays}
            日で消します。グループから抜けた人の記録は、抜けてから{R.ringLeftMembersDays}日で消します。グループがなくなっても、グループでできた友達は残ります。グループから外された人の記録と、グループの中で友達を解除・ブロックした組の記録は、グループがなくなるまで残します（入り直しを防ぐため）。
          </li>
          <li>グループの作成と新しいリンクの記録：作ってから24時間で消します（作る回数を数えるためだけに使います）。</li>
          <li>
            誘いのリンク：返事が来た・無効にしたら、中身をすぐ消します。返事が来た・無効にした・期限が過ぎたリンクは、作ってから{R.linkInvitesHours}
            時間を過ぎたら記録ごと消します（返事を待つのは長くて{R.linkInviteMaxDays}日）。返事でできた誘いは、ほかの誘いと同じです。
          </li>
          <li>ブロック：ブロックをやめたとき、どちらかが退会したときに消します（期限はありません）。</li>
          <li>
            ログインの記録：使えなくなってから{R.deadSessionsDays}
            日で消します。新しい端末でのログインに気づくため、最初のログインの記録だけは退会まで残します。
          </li>
          <li>プッシュ通知の宛先と暗号化の鍵：ログアウトしたとき、届けられなくなったとき、ログインが切れたとき、退会したときに消します。</li>
          <li>カレンダーの許可：連携を解除したとき、Google 側で許可が取り消されたとき、退会したときに消します。</li>
          <li>
            カレンダーの連携の記録（連携したことと、その状態）と、「ここ暇」カレンダーの識別子：連携を解除しても残し、退会したときに消します（もう一度連携したときに、前に書いた予定をキャンセル・抜けたときに消せるようにするため）。
          </li>
          <li>
            カレンダーの空き／埋まりの記録：連携を解除したとき、{R.dormantAfterDays}日アプリを開かなかったとき、退会したときに消します。
          </li>
          <li>
            カレンダーの空き／埋まりの一時的な記録：{R.freeBusyCacheMinutes}分で消えます。連携を解除しても、最長{R.freeBusyCacheMinutes}
            分は残ります。
          </li>
          <li>リンクのプレビュー：使う誘い・募集・行きたいがなくなり、取ってから{R.linkPreviewsDays}日を過ぎたら消します。</li>
          <li>リンクのプレビューの画像：使うプレビューがなくなってから{R.linkPreviewImageGraceHours}時間で消します。</li>
          <li>
            アイコンの画像：変えた・外した・退会したときから{R.avatarImageGraceHours}時間で消します。すでに表示した端末には、最長2時間残ることがあります。
          </li>
          <li>
            処理の記録：処理してから{R.processedOutboxDays}日で消します。まだ送り始めていない通知の記録は、作ってから
            {R.staleNotificationOutboxDays}日で消します。うまく処理できなかった記録は{P.deadLetterQueueDays}日で消えます。
          </li>
          <li>二重の送信を防ぐための記録：{R.idempotencyKeysHours}時間で消します。</li>
          <li>紹介のページと暇つぶしガチャを開いた回数、ログインの画面を開いた回数とログインを始めた・終えた回数、登録した人の数（日ごとの数だけ）：その日から{R.landingCountsDays}日を過ぎたら消します。</li>
          <li>
            問い合わせ：運営に届けたら、このサービスのデータベースから内容を消します。うまく届かなかったものは、処理の記録として
            {R.processedOutboxDays}日で消えます。運営の連絡用の Slack に届いたものは、対応を終えたら消し、遅くとも Slack に届いてから
            {P.contactSlackDays}日で消えます。
          </li>
          <li>
            通報：問い合わせと同じです。運営に届けたら、このサービスのデータベースから内容を消し、うまく届かなかったものは
            {R.processedOutboxDays}日で消えます。Slack に届いたものは、対応を終えたら消し、遅くとも Slack に届いてから{P.contactSlackDays}
            日で消えます。
          </li>
          <li>監査の記録：起きてから{R.auditEventsDays}日で消します。途中で書き換えたり消したりはしません。</li>
          <li>ログ：{P.workersLogsDays}日で消えます。</li>
          <li>データベースの復元用の記録：消したあとも、最大{P.databaseRestoreDays}日は復元のための記録に残ります。</li>
          <li>外部の事業者（「5.」）が持つ記録（メールの送信の記録など）は、それぞれの事業者の定めによります。</li>
        </Bullets>
        <SubClause title="退会したとき">
          <Bullets>
            <li>
              退会すると、すぐに名前・メールアドレス・ログイン・友達・作ったグループと、入っているグループ・ブロック（あなたがした・あなたがされた）・ここ暇・行きたい・送った誘いのリンク・設定・あなたあてのお知らせ・プッシュ通知の宛先を消します。取り消しはできません。
            </li>
            <li>アイコンの画像は、退会してから{R.avatarImageGraceHours}時間で消します。</li>
            <li>
              AIで探した回数の記録は、退会したときにあなたとのつながりを切り、上の期間で消します（サービス全体の1日の回数と、同じアカウントで登録し直したときの1日の回数を数えるため、時刻・結果の種類と、ログインの識別子から元に戻せない形で作った値だけが残ります）。
            </li>
            <li>
              続けて、あなたが誘い・募集に書いたひとこと・エリア・リンクを消し、あなたの Google カレンダーの「ここ暇」カレンダーを消して、Google
              の許可を取り消します。この処理は退会のあとに自動で行い、うまくいかなかったときは、退会から
              {R.withdrawalCalendarRetryHours}時間までやり直します。それでも取り消せないときは許可の記録を消すので、Google
              側に許可が残ることがあります（Google アカウントの設定から外せます）。
            </li>
            <li>これからの決まった予定は、「やっぱり難しい」を押したのと同じになります。返事を待っている誘い・募集も終わります。</li>
            <li>
              監査の記録は、退会しても消さず、上の期間（起きてから{R.auditEventsDays}日）で消えます（乗っ取りなどを、あとから確かめられるようにするため）。
            </li>
            <li>
              次のものは、相手のために残り、上の期間で消えます。
              <Bullets>
                <li>
                  相手の履歴（誘い・募集・決まった予定の日時、相手、返事）。相手には「退会したユーザー」と出ます。予定の時間が終わってから
                  {R.invitationsDays}日で消えます。
                </li>
                <li>相手あてのお知らせ（あなたからだったことを含みます）。作ってから{R.notificationsDays}日で消えます。</li>
                <li>相手に関わる処理の記録。上の「処理の記録」の期間で消えます。</li>
                <li>カレンダーの空き／埋まりの一時的な記録。最長{R.freeBusyCacheMinutes}分で消えます。</li>
              </Bullets>
            </li>
            <li>
              まだ運営に届いていない問い合わせと通報は、届けずに消します。退会とほぼ同時（数秒のうち）に届いたものと、退会の前に届いたものは、上の「問い合わせ」「通報」の期間で消えます（運営が気づいたものは、その時点で消します）。あなたについての通報は、通報した人のものなので、あなたが退会しても上の期間で消えるまで残ります。
            </li>
            <li>利用者を区別する番号と、退会した時刻だけは残します（相手の履歴を「退会したユーザー」と出すため）。</li>
          </Bullets>
        </SubClause>
      </Clause>

      <Clause title="9. 安全のための取り組み">
        <Bullets>
          <li>
            組織：運営が、個人情報の扱いに責任を持ちます。漏えいやそのおそれがあれば、影響を調べ、法令に従って個人情報保護委員会への報告と、本人への通知を行います。
          </li>
          <li>人：運営に関わる人は、本番の情報を、必要な作業のときだけ扱います。</li>
          <li>物理：情報は Cloudflare のデータセンターにあります。運営は、自分でサーバーを持ちません。</li>
          <li>
            技術：
            <Bullets>
              <li>通信はすべて暗号化（HTTPS）します。</li>
              <li>カレンダーの許可とプッシュ通知の宛先・鍵は暗号化して、ログイン・招待リンク・グループのリンク・誘いのリンクの鍵は元に戻せない形で保存します。</li>
              <li>情報を読む処理では、友達の関係と「見せる／見せない」を必ず確かめます。</li>
              <li>ログに、個人情報やトークンを出しません。</li>
              <li>使っているソフトウェアを更新し続け、異常を監視します。</li>
            </Bullets>
          </li>
          <li>外国の環境：「7.」のとおりです。</li>
        </Bullets>
      </Clause>

      <Clause title="10. Cookie と、端末に置くもの">
        <Bullets>
          <li>
            使う Cookie は、次のものだけです。
            <Bullets>
              <li>ログインを続けるための Cookie（長くて30日）</li>
              <li>ログインの途中で使う Cookie（10分）</li>
              <li>カレンダーの連携の途中で使う Cookie（10分）</li>
              <li>
                招待リンク・グループのリンク・誘いのリンクを開いたあと、ログインをはさんでも続けるための Cookie（1時間）。登録した人の数を、招待リンク・グループのリンク・誘いのリンクから来たかどうかで分けて数えるときにも、この Cookie があるかだけを見ます（値は残しません）。
              </li>
            </Bullets>
          </li>
          <li>追跡・広告・アクセス解析の Cookie は使いません。ほかのサイトのスクリプトも読み込みません。</li>
          <li>ログイン中の鍵は、画面のメモリにだけ置き、ブラウザのストレージには保存しません。</li>
          <li>
            決まったときの演出を同じ予定で何度も出さないために、演出を見た予定の番号（新しいものから50件まで）を、ブラウザのストレージに置きます。予定の時間・名前・中身は置かず、運営には送りません。ログアウトと退会で消します。
          </li>
          <li>
            暇つぶしガチャで同じ結果が続けて出ないように、直近に出た結果の番号（5件まで）を、そのタブを閉じるまでブラウザのストレージに置きます。運営には送りません。
          </li>
          <li>
            暇つぶしガチャの図鑑のために、自分で引いた結果の番号を、ブラウザのストレージに置きます（ブラウザのデータを消すまで残ります）。運営には送りません。
          </li>
          <li>
            プッシュ通知のために、ブラウザに Service Worker
            を登録します。通知を許可したときは、ブラウザにプッシュ通知の購読を作ります。どちらも通知を届けるためだけに使い、追跡には使いません。
          </li>
        </Bullets>
      </Clause>

      <Clause title="11. Google から受け取った情報の扱い">
        <Bullets>
          <li>
            このサービスが Google API から受け取った情報の使い方と、ほかのアプリへの転送は、
            <External href="https://developers.google.com/terms/api-services-user-data-policy">
              Google API サービスのユーザーデータに関するポリシー
            </External>
            （限定使用の要件を含みます）に従います。
          </li>
          <li>
            カレンダーの情報は、「3.」の4のためだけに使います。前に「ここ暇」カレンダーへの書き込みを許可した人の許可は、そこに書いた予定をキャンセル・抜けたときに消すためと、退会したときに「ここ暇」カレンダーを消すためだけに使います。広告、情報の販売、汎用の
            AI のモデルの学習には使いません。
          </li>
          <li>運営の人がカレンダーの情報を読むのは、あなたの同意があるとき、セキュリティの調査、法令に従うときだけです。</li>
        </Bullets>
        {/* Google の審査をする人が読めるように（docs/specs/T-19-privacy-terms.md 決めたこと18、docs/specs/T-44-landing.md「7.」）。
            日本語の本文に書いていないことを書かない。本文を変えたら、ここも同じ PR で直す */}
        <SubClause title="In English" lang="en">
          <p>The Japanese text above is the authoritative version. This section summarizes how we handle Google user data.</p>
          <p>
            ここ暇 (Kokohima)&apos;s use and transfer to any other app of information received from Google APIs will adhere to the{" "}
            <External href="https://developers.google.com/terms/api-services-user-data-policy">Google API Services User Data Policy</External>,
            including the Limited Use requirements.
          </p>
          <Bullets>
            <li>
              Sign-in: we receive only your Google account ID and email address (scopes openid and email). We use your email address only
              for notification emails (sent via our email provider), for important notices from us and replies to your inquiries (when you
              contact us, it is delivered to our support Slack as the reply address), and to verify your identity when you make a request
              about your personal information.
            </li>
            <li>
              Google Calendar (only if you connect it): we read only free/busy times (the start and end of busy periods) on your primary
              calendar. We never read event titles, locations, descriptions or attendees.
            </li>
            <li>
              We do not write plans to your Google Calendar automatically. &quot;Googleカレンダーに追加&quot; (Add to Google Calendar)
              only opens Google Calendar&apos;s own add-event screen with the plan filled in, and you decide whether to save it there. If you
              connected before we stopped writing, we use the permission you gave for the &quot;ここ暇&quot; calendar the app created only
              to delete plans already written there when they are cancelled or you leave them, and to delete that calendar when you delete
              your account. We never read, create or change events in any other calendar.
            </li>
            <li>
              Calendar data (free/busy times and, for earlier connections, the permission for the &quot;ここ暇&quot; calendar) is used
              only to provide these calendar features. We do not use it for advertising, do not sell it, and do not use it to train generalized AI or
              machine learning models. Our staff read calendar data only with your consent, for security purposes, or to comply with the
              law.
            </li>
            <li>
              You can disconnect Google Calendar at any time in the app (設定 → カレンダー連携). When you disconnect, we delete the
              stored token and the stored free/busy data (a temporary cache expires within {R.freeBusyCacheMinutes} minutes). We keep
              only the record that you connected and the ID of the &quot;ここ暇&quot; calendar (if the app created one) until you delete
              your account, so that plans already written there can be deleted if you reconnect. The &quot;ここ暇&quot; calendar and the
              plans already written to it stay in your Google Calendar. You can also remove access in your Google Account.
            </li>
          </Bullets>
        </SubClause>
      </Clause>

      <Clause title="12. 開示・訂正・削除などの求め">
        <Bullets>
          <li>
            本人は、運営が持つあなたの個人情報について、利用目的の通知、開示（第三者に提供した記録を含みます）、訂正・追加・削除、利用の停止・消去、第三者への提供の停止、外国の事業者に任せることについての情報（「7.」）の提供を求められます。
          </li>
          <li>
            <Mail /> に、ログインに使っている Google
            のメールアドレスから送ってください。本人であることを確かめてから、遅滞なく答えます。手数料はかかりません。LINE
            でログインしている人は、登録のメールアドレスがないので、次のアプリの問い合わせから求めてください。
          </li>
          <li>
            ログインしているなら、アプリの「設定 → 問い合わせ」（種類「個人情報の開示・削除の請求」）からも求められます。答えは登録のメールアドレスにお送りします（LINE でログインしている人は、求めの内容に書いたメールアドレスにお送りします）。
          </li>
          <li>表示名・ここ暇・「見せる／見せない」・通知の設定は、アプリで変えられます。退会すれば、アプリからいつでも消せます。</li>
          <li>監査の記録は、退会しても、消去を求められても、起きてから{R.auditEventsDays}日は残し、そのあとに消えます。</li>
          <li>取り扱いへの苦情や問い合わせも、同じ連絡先で受け付けます。</li>
        </Bullets>
      </Clause>

      <Clause title="13. 子どもの利用">
        <Bullets>
          <li>このサービスは13歳以上の人が使えます。</li>
          <li>18歳未満の人は、保護者の同意を得てから使ってください。</li>
        </Bullets>
      </Clause>

      <Clause title="14. このポリシーの変更">
        <Bullets>
          <li>法令やサービスの変更に合わせて、このポリシーを変えることがあります。</li>
          <li>
            変えるときは、効力が生じる日の7日前までに、このページで知らせます。大事な変更（預かる情報・使う目的・任せる事業者が増える変更など）は、アプリの画面でも（メールアドレスを登録している人には、メールでも）お知らせします。
          </li>
          {/* 利用規約の第11条3と同じPRで外す（docs/specs/T-77-legal-revision.md 決めたこと4） */}
          <li>このサービスを一般に公開するまでは、利用規約の第11条3のとおりです。</li>
          <li>変えたときは、このページの制定日の下に改定日を書きます（2回めからは、改定日を書き換えます）。</li>
        </Bullets>
      </Clause>
    </LegalDocument>
  );
}
