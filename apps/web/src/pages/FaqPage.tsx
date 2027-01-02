import { isContactOpenNow } from "../contact/open";
import { Note } from "../ui/feedback";
import { Link } from "../ui/Link";
import { SubScreen } from "../ui/Navigation";

// よくある質問（docs/specs/T-114-faq.md）。設定のトップの「このアプリについて」から開く静的な1ページ。API を呼ばない。
// 答えは、画面の注記・利用規約・プライバシー ポリシーの文をそのまま使うか、根拠の事実の範囲で言い換える（根拠の表は仕様書「2.」）。
// 文ごとの根拠は faq.test.tsx の表にある。根拠の文が変わったら、ここも同じに直す

type Faq = { q: string; a: readonly string[]; link?: { to: string; label: string } };

export const FAQS: readonly Faq[] = [
  {
    q: "「見せない」にすると、相手に分かる？",
    a: ["切り替えても、相手には通知されません。", "「見せない」にした友達には、暇がないときと同じに見えます。"],
  },
  {
    q: "「今回は難しい」と返すと、理由は伝わる？",
    a: [
      "「今回は難しい」は相手に伝わりますが、理由は伝えません。",
      "断りの知らせは鳴らさず、相手のお知らせ一覧にだけ残ります。募集に応じなかったことは、相手に知らせません。",
    ],
  },
  {
    q: "グループから抜けると、知られる？",
    a: [
      "誰にも知らせません。",
      "抜けても友達はそのままです。このあと入る人とは友達になりません。30日のあいだ、作った人の一覧に残ります。",
    ],
  },
  {
    q: "ここ暇は、誰に見える？",
    a: [
      "「見せる」にした友達にだけ見えます。初めて友達になったときは「見せる」です。",
      "友達でない人には、同じグループに入っていても見えません。見せるかは、友達タブの一覧のスイッチで、友達ごとに選べます。",
    ],
  },
  {
    q: "カレンダーの予定の中身は、見られる？",
    a: [
      "カレンダーからは、空き／埋まりの時刻だけを受け取ります。予定のタイトル・場所・参加者は、取得も保存もしません。",
      "予定があることや予定の中身は、友達に見えません。",
    ],
  },
  {
    q: "知らせが届かないときは？",
    a: [
      "「お知らせの設定」で、受け取るお知らせと、この端末のプッシュ通知を確かめてください。",
      "断り・見送り・取り消しは鳴らさず、お知らせ一覧にだけ残します。夜22時〜朝7時は、プッシュ通知を鳴らさず、お知らせ一覧にだけ残します。",
    ],
    link: { to: "/settings/notifications", label: "お知らせの設定へ" },
  },
  {
    q: "退会すると、どうなる？",
    a: [
      "名前・友達・ここ暇などをすぐに消します。退会は取り消せません。",
      "友達の誘い・募集・予定の履歴には「退会したユーザー」と残ります。これからの決まった予定は「やっぱり難しい」になり、相手に知らせます。",
      "退会は、設定の「アカウント」からできます。",
    ],
  },
];

export function FaqPage() {
  return (
    <SubScreen title="よくある質問" back="/settings">
      <ul className="rounded-l bg-surface px-4 shadow-card">
        {FAQS.map(({ q, a, link }) => (
          <li key={q} className="flex flex-col gap-1 border-b border-line py-4 last:border-b-0">
            <h2 className="font-bold">{q}</h2>
            {a.map((line) => (
              <p key={line}>{line}</p>
            ))}
            {link && (
              <Link to={link.to} className="text-s text-link underline">
                {link.label}
              </Link>
            )}
          </li>
        ))}
      </ul>
      {/* 問い合わせ（T-24）は公開の日から出す */}
      {isContactOpenNow() && (
        <Note>
          ここにないことは、
          <Link to="/settings/contact" className="text-link underline">
            問い合わせ
          </Link>
          から運営に送れます。
        </Note>
      )}
    </SubScreen>
  );
}
