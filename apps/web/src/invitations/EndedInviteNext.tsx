import type { DirectInvite } from "@kokohima/shared";
import { useQuery } from "@tanstack/react-query";
import { everyFriendQuery } from "../account/friends";
import { honorificOf } from "../account/me";
import { ButtonLink } from "../ui/Button";
import { Note } from "../ui/feedback";
import { endedNextStep } from "./nextStep";

/**
 * 送った誘いが終わったあとの次の一歩（docs/specs/T-112-no-dead-ends.md「1.」）。
 * 一文と、期限切れ・見送り・やっぱり難しいに「別の日で◯◯を誘う」（相手を入れた誘いの作成）。
 * 「別の日で誘う」は今も友達の相手にだけ出す（友達の一覧を読めるまでと、読めないときは出さない）。どれも静かな見た目（赤やエラー色を使わない）
 */
export function EndedInviteNext({ invite }: { invite: DirectInvite }) {
  const step = endedNextStep(invite);
  const friends = useQuery({ ...everyFriendQuery(), enabled: step?.inviteAgain === true && !invite.counterpart.withdrawn });
  if (!step) return null;
  const stillFriend = friends.data?.some((f) => f.id === invite.counterpart.id) === true;
  return (
    <>
      {step.line && <Note>{step.line}</Note>}
      {step.inviteAgain && stillFriend && (
        <ButtonLink to={`/invites/new?friend=${encodeURIComponent(invite.counterpart.id)}`} variant="secondary" block>
          別の日で{honorificOf(invite.counterpart)}を誘う
        </ButtonLink>
      )}
    </>
  );
}
