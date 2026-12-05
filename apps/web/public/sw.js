// ここ暇の Service Worker（docs/specs/T-07-notification.md「プッシュの購読と Service Worker」、
// docs/specs/T-35-notification-visibility.md「Service Worker」、docs/specs/T-104-push-open-target.md）
// 中身はサーバーが暗号化して送り、ブラウザが復号したもの（{ v, id, body, path }）。本文は種類に応じた文で、
// 本人が選んだときだけ相手の名前と日時が入る。path は押したときに開く画面（お知らせ一覧の行と同じ。対象の ID だけ）。
// 中身がない（鍵のない古い購読）・読めないときは決まった文を出し、押すとお知らせ一覧を開く。
// API を呼ばず、キャッシュもしない

const FALLBACK_BODY = "新しいお知らせがあります";
const MAX_BODY = 200;
const NOTIFICATIONS_PATH = "/notifications";
/** 開いている窓に、この画面へ移るよう頼む知らせ（apps/web/src/notifications/pushOpen.ts が受け取る） */
const OPEN_MESSAGE = "kokohima:open";

// 開いてよい行き先の形（packages/shared/src/notificationPath.ts の NOTIFICATION_PATHS と同じ。
// import できないので同じ表を持ち、apps/web/src/pages/notifications.test.tsx で答えが同じことを確かめる）
const TARGETS = [
  /^\/notifications$/,
  /^\/(invites|friends|availability)$/,
  /^\/settings\/calendar$/,
  /^\/settings\/account\?from=new_login$/,
  /^\/(invites|broadcasts|meetups|friends)\/[0-9A-Za-z-]{1,64}$/,
];

/** 決めた形のパスならそのまま、ほか（ない・ほかの origin・決めていない画面）はお知らせ一覧 */
function targetOf(path) {
  return typeof path === "string" && TARGETS.some((re) => re.test(path)) ? path : NOTIFICATIONS_PATH;
}

function contentOf(event) {
  try {
    const data = event.data ? event.data.json() : null;
    if (data && data.v === 1 && typeof data.body === "string" && data.body.length > 0) {
      return {
        body: data.body.slice(0, MAX_BODY),
        // 同じお知らせの再送は1つにまとめ、別のお知らせは並べる
        tag: typeof data.id === "string" ? `kokohima-${data.id}` : "kokohima",
        path: targetOf(data.path),
      };
    }
  } catch {
    // 読めない中身は決まった文にする
  }
  return { body: FALLBACK_BODY, tag: "kokohima", path: NOTIFICATIONS_PATH };
}

self.addEventListener("push", (event) => {
  const { body, tag, path } = contentOf(event);
  event.waitUntil(self.registration.showNotification("ここ暇", { body, tag, data: { path } }));
});

/**
 * 同じ origin の開いている窓があれば前に出し、その窓の中で行き先へ移ってもらう（再読み込みしない。T-104「2.」）。
 * 前に出せない・窓がないときは、行き先を新しい窓で開く
 */
async function openTarget(path) {
  const windows = (await self.clients.matchAll({ type: "window", includeUncontrolled: true })).filter((c) => {
    try {
      return new URL(c.url).origin === self.location.origin;
    } catch {
      return false;
    }
  });
  const client = windows.find((c) => c.focused) ?? windows[0];
  if (client) {
    try {
      const focused = await client.focus();
      (focused ?? client).postMessage({ type: OPEN_MESSAGE, path });
      return;
    } catch {
      // 前に出せなければ、新しい窓で開く
    }
  }
  await self.clients.openWindow(path);
}

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const data = event.notification.data;
  event.waitUntil(openTarget(targetOf(data && typeof data === "object" ? data.path : null)));
});
