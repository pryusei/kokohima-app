// ほかのコンテキスト向けの、友達とブロックの SQL の部品（docs/specs/T-37-invite-from-invitation.md「前提」）。
// 誘いのリンク（invitation）と輪のリンク（T-38）は、friendships・blocks に直接書かず、ここで作った文と条件を batch に入れる
export { friendshipEstablishStatements, noBlockBetween, type SqlGuard } from "../infra/sqlParts";
export { isBlockedEitherWay } from "../infra/repository";
