import { notificationPreferencesSchema, type NotificationPreferences } from "@kokohima/shared";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { apiSend } from "../api/client";
import { keys } from "../api/keys";

// 通知の設定の部分更新（docs/specs/T-07-notification.md「設定」、docs/specs/T-35-notification-visibility.md）。
// 楽観的に画面を変え、失敗したらその PATCH の項目だけを元に戻す（data-fetching スキル）。
// 設定の画面と、友達になった直後の画面で使う。onSaved は、続けて送った変更の最後の1つが保存できたときに1回だけ呼ぶ
// （通知の設定の画面の「保存しました」。docs/specs/T-81-settings-small-fixes.md「3.」）

export function useUpdatePreferences(onFailed?: () => void, onSaved?: () => void) {
  const queryClient = useQueryClient();
  const prefKey = keys.notifications.preferences();
  return useMutation({
    mutationKey: prefKey,
    // PATCH は押した順に1つずつ送る（#116）。この hook を使うどの部品の変更も同じ列に並ぶ。楽観的な表示（onMutate）はすぐ行う
    scope: { id: "notification-preferences" },
    mutationFn: (patch: Partial<NotificationPreferences>) =>
      apiSend("PATCH", "/api/v1/me/notification-preferences", patch, notificationPreferencesSchema),
    onMutate: async (patch) => {
      await queryClient.cancelQueries({ queryKey: prefKey });
      const previous = queryClient.getQueryData<NotificationPreferences>(prefKey);
      queryClient.setQueryData<NotificationPreferences>(prefKey, (p) => p && { ...p, ...patch });
      return { previous };
    },
    onSuccess: () => {
      // 成功の呼び出しの時点では、この変更もまだ送っている数に入っている。1なら、後ろに並んでいる変更はない
      if (queryClient.isMutating({ mutationKey: prefKey }) === 1) onSaved?.();
    },
    onError: (_err, patch, context) => {
      onFailed?.();
      const previous = context?.previous;
      if (!previous) return;
      // この PATCH の項目だけを戻す。ほかの項目の楽観的な変更は消さない。
      // あとに並んでいる PATCH が触る項目も戻さない（その表示のほうが新しい）。
      // 自分は context で除く（onMutate が実行ごとに新しく作るので、同じ patch のオブジェクトを使い回されても取り違えない）
      const later = new Set(
        queryClient
          .getMutationCache()
          .findAll({ mutationKey: prefKey, status: "pending" })
          .filter((m) => m.state.context !== context)
          .flatMap((m) => Object.keys((m.state.variables ?? {}) as object)),
      );
      const revert = Object.fromEntries(
        (Object.keys(patch) as (keyof NotificationPreferences)[])
          .filter((k) => !later.has(k))
          .map((k) => [k, previous[k]]),
      ) as Partial<NotificationPreferences>;
      queryClient.setQueryData<NotificationPreferences>(prefKey, (p) => p && { ...p, ...revert });
    },
    onSettled: () => {
      // 後ろに送る PATCH が残っていれば、取り直しで楽観的な表示を古い値に戻さない。最後の1つで取り直す
      if (queryClient.isMutating({ mutationKey: prefKey }) === 1) {
        return queryClient.invalidateQueries({ queryKey: prefKey });
      }
    },
  });
}
