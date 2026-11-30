// クエリキーの工場（data-fetching スキル）。画面ごとに文字列を直書きしない
export const keys = {
  me: () => ["me"] as const,
  friends: {
    all: () => ["friends"] as const,
    list: () => ["friends", "list"] as const,
    detail: (id: string) => ["friends", "detail", id] as const,
    /** 今も友達か（友達でなければ null。相手への操作のシート。T-33） */
    status: (id: string) => ["friends", "status", id] as const,
    /** 友達全員（募集の宛先を選ぶため、続きのページも読む） */
    everyone: () => ["friends", "everyone"] as const,
  },
  // ここ暇。自分の枠が変わると「みんな」の重なりの印も変わるので、まとめて無効にできるよう all の下に置く
  availability: {
    all: () => ["availability"] as const,
    mine: (from: string) => ["availability", "mine", from] as const,
    rules: () => ["availability", "rules"] as const,
    presets: () => ["availability", "presets"] as const,
    // グループで絞るときは ringId をキーの最後に足す（グループで絞らないときは "all"。docs/specs/T-68-ring-group.md「4.」）
    everyone: (from: string, ringId?: string) => ["availability", "everyone", from, ringId ?? "all"] as const,
    friend: (id: string, from: string) => ["availability", "friend", id, from] as const,
    /** カレンダーの空きの候補。自分の枠が変わると候補も変わるので availability の下に置く */
    calendarFree: (from: string) => ["availability", "calendar-free", from] as const,
  },
  calendar: {
    connections: () => ["calendar", "connections"] as const,
  },
  // 誘いと成立した予定。返答で両方が変わるので、まとめて無効にできるよう all を持つ
  invites: {
    all: () => ["invites"] as const,
    list: (box: "received" | "sent") => ["invites", "list", box] as const,
    detail: (id: string) => ["invites", "detail", id] as const,
  },
  // 募集。応じる・決めるで一覧と詳細が変わるので、まとめて無効にできるよう all を持つ
  broadcasts: {
    all: () => ["broadcasts"] as const,
    list: (box: "received" | "sent") => ["broadcasts", "list", box] as const,
    detail: (id: string) => ["broadcasts", "detail", id] as const,
  },
  meetups: {
    all: () => ["meetups"] as const,
    list: () => ["meetups", "list"] as const,
    detail: (id: string) => ["meetups", "detail", id] as const,
  },
  notifications: {
    all: () => ["notifications"] as const,
    list: () => ["notifications", "list"] as const,
    unread: () => ["notifications", "unread"] as const,
    preferences: () => ["notifications", "preferences"] as const,
  },
  // 行きたい（docs/specs/T-22-wishlist.md）。置く・消す・見せる相手の変更で一覧が変わるので、まとめて無効にできるよう all を持つ
  wishes: {
    all: () => ["wishes"] as const,
    mine: () => ["wishes", "mine"] as const,
    detail: (id: string) => ["wishes", "detail", id] as const,
    friends: () => ["wishes", "friends"] as const,
    friend: (id: string) => ["wishes", "friend", id] as const,
    /** 行きたいのAI提案の今日の残りの回数（T-29） */
    suggestionQuota: () => ["wishes", "suggestion-quota"] as const,
  },
  // ブロックした人（docs/specs/T-33-block-report.md）
  blocks: {
    list: () => ["blocks", "list"] as const,
  },
  inviteLinks: {
    list: () => ["invite-links", "list"] as const,
  },
  // 誘いのリンク（docs/specs/T-37-invite-from-invitation.md）。返事待ちのものだけ
  linkInvites: {
    list: () => ["link-invites", "list"] as const,
  },
  // グループ（docs/specs/T-38-ring-link.md・T-68-ring-group.md）。入る・外す・抜ける・止める・名前・なくすで一覧と人が変わるので、まとめて無効にできるよう all を持つ
  rings: {
    all: () => ["rings"] as const,
    list: () => ["rings", "list"] as const,
    detail: (id: string) => ["rings", "detail", id] as const,
    members: (id: string) => ["rings", "members", id] as const,
  },
};
