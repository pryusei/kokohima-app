// ほかのコンテキスト向けの、友達とブロックの SQL の部品（docs/specs/T-37-invite-from-invitation.md「前提」）。
// 誘いのリンク（invitation）は friendships・blocks に直接書かず、ここから渡す部品（T-38 が social/infra/repository.ts に作ったもの）を batch に入れる
export { friendshipEstablishStatements, isBlockedEitherWay, noBlockBetween } from "../infra/repository";
