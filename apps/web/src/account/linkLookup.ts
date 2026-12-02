import { useEffect, useRef, useState } from "react";
import type { ZodType } from "zod";
import { useAuth } from "../auth/AuthProvider";
import { tokenStore } from "../auth/tokenStore";
import { readAndClearInviteToken } from "../pages/InvitePage";

// 誘いのリンクの受け口の lookup（docs/specs/T-37-invite-from-invitation.md「6.」）。招待リンク（InvitePage）・輪のリンク（RingPage）と同じ手順。
// トークンは URL のフラグメントから読んだらすぐ消し（T-38 も使う readAndClearInviteToken）、ブラウザのストレージには置かない（サーバーがリンクの Cookie で持ち越す）

export type LookupResult<T> =
  | { kind: "ready"; data: T }
  /** 404：使えないリンク（理由は区別しない） */
  | { kind: "unusable" }
  /** 429：回数の上限（T-10） */
  | { kind: "busy" }
  /** 通信できなかった */
  | { kind: "network" };

/**
 * 開いてすぐトークンを URL から消し、ログインの確かめが終わってから lookup を1回だけ送る。
 * ログインしていればアクセストークンを付ける（送り手・発行者との間にブロックがあれば、使えないリンクと同じ404。T-33）。
 * token は、LINE のアプリ内ブラウザから開き直すために画面のメモリにだけ持つ（ストレージに置かない。T-28）
 */
export function useLinkLookup<T>(path: string, schema: ZodType<T>, onResult: (result: LookupResult<T>) => void) {
  const { status } = useAuth();
  const [token, setToken] = useState<string | null>(null);
  const started = useRef(false);
  const read = useRef<{ token: string | null } | null>(null);
  const handler = useRef(onResult);
  useEffect(() => {
    handler.current = onResult;
  });

  // トークンは開いてすぐ URL から消す（ログインの確かめを待たない）
  useEffect(() => {
    if (read.current) return;
    read.current = { token: readAndClearInviteToken() };
    setToken(read.current.token);
  }, []);

  useEffect(() => {
    if (started.current || status === "checking" || !read.current) return;
    started.current = true;
    const body = read.current.token ? { token: read.current.token } : {};
    const access = status === "authenticated" ? tokenStore.get() : null;
    void (async () => {
      try {
        const res = await fetch(path, {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json", ...(access ? { Authorization: `Bearer ${access}` } : {}) },
          body: JSON.stringify(body),
        });
        if (res.status === 429) {
          handler.current({ kind: "busy" });
          return;
        }
        const parsed = schema.safeParse(res.ok ? await res.json() : null);
        handler.current(parsed.success ? { kind: "ready", data: parsed.data } : { kind: "unusable" });
      } catch {
        handler.current({ kind: "network" });
      }
    })();
  }, [status, path, schema]);

  return { token };
}
