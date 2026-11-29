import { App } from "@capacitor/app";
import { AppLauncher } from "@capacitor/app-launcher";
import { Browser } from "@capacitor/browser";
import type { ExternalTarget } from "./openExternal";

// Capacitor のプラグインを呼ぶのはこのファイルだけ（docs/specs/T-72-ios-app.md「振る舞い 1.」）。
// `import.meta.env.MODE === "app"` の分岐の中から動的に読み込むので、Web の本番のビルドには入らない

export async function openWith(target: ExternalTarget, url: string): Promise<void> {
  if (target === "launcher") await AppLauncher.openUrl({ url });
  else await Browser.open({ url });
}

/** 起動のときの URL を1回と、起動中に届いた URL を渡す。起動のときの URL が appUrlOpen でも届いたら、1回目だけ捨てる */
export async function listenAppUrls(onUrl: (url: string) => void): Promise<void> {
  let launchUrl: string | null = null;
  await App.addListener("appUrlOpen", (event) => {
    if (launchUrl !== null && event.url === launchUrl) {
      launchUrl = null;
      return;
    }
    onUrl(event.url);
  });
  const launch = await App.getLaunchUrl();
  if (launch?.url) {
    launchUrl = launch.url;
    onUrl(launch.url);
  }
}
