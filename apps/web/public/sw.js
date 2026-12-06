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
/** 窓がこの知らせを受け取れるか（アプリの画面か）を聞く。返事は渡した MessagePort に来る（T-104「2.」） */
const PING_MESSAGE = "kokohima:ping";
/** 返事を待つ時間。押してから窓を前に出す・開くまでの許しの時間（Firefox は1秒）に収める */
const ANSWER_TIMEOUT_MS = 300;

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

/** 窓が知らせを受け取れる（アプリの画面で、聞いている）なら true。紹介のページ・ガチャ・古い画面は答えないので false */
function answers(client) {
  return new Promise((resolve) => {
    let channel;
    try {
      channel = new MessageChannel();
    } catch {
      resolve(false);
      return;
    }
    const finish = (ok) => {
      clearTimeout(timer);
      channel.port1.close();
      resolve(ok);
    };
    const timer = setTimeout(() => finish(false), ANSWER_TIMEOUT_MS);
    channel.port1.onmessage = () => finish(true);
    try {
      client.postMessage({ type: PING_MESSAGE }, [channel.port2]);
    } catch {
      finish(false);
    }
  });
}

/**
 * 同じ origin の開いている窓のうち、知らせを受け取れると答えた窓があれば前に出し、その窓の中で行き先へ移ってもらう
 * （再読み込みしない。T-104「2.」）。前に出ている窓を先に、次にブラウザが最近使った順で選ぶ。
 * 答える窓がない・前に出せないときは、行き先を新しい窓で開く
 */
async function openTarget(path) {
  const windows = (await self.clients.matchAll({ type: "window", includeUncontrolled: true })).filter((c) => {
    try {
      return new URL(c.url).origin === self.location.origin;
    } catch {
      return false;
    }
  });
  const ordered = [...windows.filter((c) => c.focused), ...windows.filter((c) => !c.focused)];
  const ok = await Promise.all(ordered.map(answers));
  const client = ordered.find((_, i) => ok[i]);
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
