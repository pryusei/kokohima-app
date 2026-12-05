// ここ暇の Service Worker（docs/specs/T-07-notification.md「プッシュの購読と Service Worker」、
// docs/specs/T-35-notification-visibility.md「Service Worker」）
// 中身はサーバーが暗号化して送り、ブラウザが復号したもの（{ v, id, body }）。本文は種類に応じた文で、
// 本人が選んだときだけ相手の名前と日時が入る。中身がない（鍵のない古い購読）・読めないときは決まった文を出す。
// API を呼ばず、キャッシュもしない

const FALLBACK_BODY = "新しいお知らせがあります";
const MAX_BODY = 200;

function contentOf(event) {
  try {
    const data = event.data ? event.data.json() : null;
    if (data && data.v === 1 && typeof data.body === "string" && data.body.length > 0) {
      return {
        body: data.body.slice(0, MAX_BODY),
        // 同じお知らせの再送は1つにまとめ、別のお知らせは並べる
        tag: typeof data.id === "string" ? `kokohima-${data.id}` : "kokohima",
      };
    }
  } catch {
    // 読めない中身は決まった文にする
  }
  return { body: FALLBACK_BODY, tag: "kokohima" };
}

self.addEventListener("push", (event) => {
  const { body, tag } = contentOf(event);
  event.waitUntil(self.registration.showNotification("ここ暇", { body, tag }));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(self.clients.openWindow("/notifications"));
});

// ---- オフラインで開いたときの1枚（docs/specs/T-113-settings-gaps.md「2.」。T-25 決めたこと4・T-11 決定事項4の例外） ----
// キャッシュに置くのは、利用者の情報を含まない静的な1枚（/offline。apps/web/offline.html）と、その見た目（/offline.css）だけ。
// 画面を開く要求（ナビゲーション）が通信できずに失敗したときだけ、その1枚を返す。データ・API の応答はキャッシュせず、
// ほかの要求には手を出さない（respondWith を呼ばず、ブラウザがそのまま送る）。1枚の中身を変えたら OFFLINE_CACHE の版を上げる
// （先頭の「API を呼ばず、キャッシュもしない」は、知らせ（push・notificationclick）の処理のこと）

const OFFLINE_CACHE = "kokohima-offline-v1";
const OFFLINE_CACHE_PREFIX = "kokohima-offline-";
const OFFLINE_PAGE = "/offline";
const OFFLINE_CSS = "/offline.css";
const OFFLINE_URLS = [OFFLINE_PAGE, OFFLINE_CSS];

self.addEventListener("install", (event) => {
  // 入れられなくても Service Worker は入れる（プッシュの通知を止めない）。そのときはオフラインの1枚を出さないだけ
  event.waitUntil(
    caches
      .open(OFFLINE_CACHE)
      .then((cache) => cache.addAll(OFFLINE_URLS.map((url) => new Request(url, { cache: "reload" }))))
      .catch(() => undefined),
  );
});

self.addEventListener("activate", (event) => {
  // 前の版のオフラインの1枚を消す。ほかの名前のキャッシュには触らない
  event.waitUntil(
    caches
      .keys()
      .then((names) =>
        Promise.all(names.filter((n) => n.startsWith(OFFLINE_CACHE_PREFIX) && n !== OFFLINE_CACHE).map((n) => caches.delete(n))),
      )
      .catch(() => undefined),
  );
});

/** 通信する。通信できずに失敗したときだけ、キャッシュの1枚を返す（HTTP のエラーの応答はそのまま）。キャッシュにもなければ通信のエラーのまま */
function networkOrOffline(request, cached) {
  return fetch(request).catch(async () => (await caches.match(cached, { cacheName: OFFLINE_CACHE })) ?? Response.error());
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  let url;
  try {
    url = new URL(request.url);
  } catch {
    return;
  }
  if (url.origin !== self.location.origin) return;
  if (request.mode === "navigate") {
    // API の経路（ログインの開始・戻り先など）は画面ではないので手を出さない
    if (url.pathname.startsWith("/api/")) return;
    event.respondWith(networkOrOffline(request, OFFLINE_PAGE));
    return;
  }
  // オフラインの1枚が読む見た目だけ（ほかの要求には手を出さない）
  if (url.pathname === OFFLINE_CSS) event.respondWith(networkOrOffline(request, OFFLINE_CSS));
});
