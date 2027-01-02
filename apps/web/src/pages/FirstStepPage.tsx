import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { InviteLinkSheet } from "../account/InviteLinkSheet";
import { meGateQuery } from "../account/me";
import { navigate } from "../router";
import { Button } from "../ui/Button";
import { Note } from "../ui/feedback";
import { Section } from "../ui/Navigation";
import { useDocumentTitle } from "../ui/documentTitle";
import { OneAvailability } from "./WelcomePage";

// 名前を決めた直後の最初の一歩（docs/specs/T-93-first-step.md）
// 「ここ暇を1つ出す」と「友達にリンクを送る」だけ。どちらも飛ばせる。お知らせの許可はここでは聞かない（決めたこと5）
// 先に出したここ暇の時間が招待の送る文に入るので、この順のまま（docs/specs/T-123-invite-zero-friend.md 決めたこと3）
// ここ暇を出せたら、その時間入りの送るシートを1回だけ自動で開く（docs/specs/T-129-start-invite-sheet.md 決めたこと1）

export function FirstStepPage() {
  useDocumentTitle("はじめに");
  const me = useQuery(meGateQuery());
  const [inviting, setInviting] = useState(false);
  const [autoOpened, setAutoOpened] = useState(false);
  const openAfterAvailability = () => {
    if (autoOpened) return;
    setAutoOpened(true);
    setInviting(true);
  };
  const name = me.data?.displayName;
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-6 px-6 py-12">
      <p className="font-bold text-ink-muted">ここ暇</p>
      <h1 className="text-xl font-bold">{name ? `${name}さん、ようこそ` : "ようこそ"}</h1>
      <Note>まず1人だけ。ここ暇を1つ選ぶと、その時間入りの文で友達に送れます。どちらも、あとでできます。</Note>
      <OneAvailability onCreated={openAfterAvailability} />
      <Section title="よく遊ぶ友達に送る">
        <Note>出したここ暇の時間が、送る文に自動で入ります。友達がリンクから入ると、おたがいのここ暇が「みんな」に並びます。</Note>
        <Button variant="primary" block onClick={() => setInviting(true)}>
          友達にリンクを送る（LINEなど）
        </Button>
      </Section>
      <Button block onClick={() => navigate("/", { replace: true })}>
        「みんな」へ
      </Button>
      {inviting && <InviteLinkSheet onClose={() => setInviting(false)} />}
    </main>
  );
}
