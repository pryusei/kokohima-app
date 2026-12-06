import { describe, expect, it } from "vitest";
import { inAppBrowserOf } from "./inAppBrowser";

// docs/specs/T-82-landing-3sec.md「テスト計画」：実在に近い UA の例で、それぞれの値

const UA = {
  lineIos:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Safari Line/15.2.0",
  lineAndroid:
    "Mozilla/5.0 (Linux; Android 14; Pixel 8 Build/AP2A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.0.0 Mobile Safari/537.36 Line/15.2.1/IAB",
  xIos: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Twitter for iPhone/10.70",
  xAndroid:
    "Mozilla/5.0 (Linux; Android 14; Pixel 8 Build/AP2A.240805.005; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.6778.39 Mobile Safari/537.36 TwitterAndroid",
  instagramIos:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 357.0.0.25.101 (iPhone15,2; iOS 18_1; ja_JP; ja; scale=3.00; 1179x2556; 658426434) NW/3",
  instagramAndroid:
    "Mozilla/5.0 (Linux; Android 14; SM-S918B Build/UP1A.231005.007; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.6778.39 Mobile Safari/537.36 Instagram 357.0.0.25.101 Android (34/14; 480dpi; 1080x2340; samsung; SM-S918B; dm3q; qcom; ja_JP; 658426434)",
  // Facebook の目印が混じった Instagram の UA（判定の順番を確かめる）
  instagramWithFb:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 [FBAN/FBIOS;FBAV/470.0.0.40.97;FBBV/618484123;FBDV/iPhone15,2;FBMD/iPhone;FBSN/iOS;FBSV/17.5;FBSS/3;FBCR/;FBID/phone;FBLC/ja_JP;FBOP/80] Instagram 339.0.3.12.91 (iPhone15,2; iOS 17_5; ja_JP; ja; scale=3.00; 1179x2556; 619461904)",
  tiktokIos:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 musical_ly_37.5.0 JsSdk/2.0 NetType/WIFI Channel/App Store ByteLocale/ja Region/JP ByteFullLocale/ja-JP isDarkMode/0 WKWebView/1 RevealType/Dialog BytedanceWebview/d8a21c6",
  tiktokAndroid:
    "Mozilla/5.0 (Linux; Android 14; Pixel 8 Build/AP2A.240805.005; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.6778.39 Mobile Safari/537.36 trill_370502 JsSdk/1.0 NetType/WIFI Channel/googleplay AppName/trill app_version/37.5.2 ByteLocale/ja ByteFullLocale/ja Region/JP AppId/1180 Spark/1.6.3.6 AppVersion/37.5.2 BytedanceWebview/d8a21c6",
  // 古い版の iOS の TikTok は「musical_ly」だけ
  tiktokIosOld:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 16_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 musical_ly_30.8.0 JsSdk/2.0 NetType/WIFI Channel/App Store ByteLocale/ja Region/JP",
  facebookIos:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 [FBAN/FBIOS;FBAV/490.0.0.38.109;FBBV/668484123;FBDV/iPhone15,2;FBMD/iPhone;FBSN/iOS;FBSV/18.1;FBSS/3;FBID/phone;FBLC/ja_JP;FBOP/5;FBRV/670012345]",
  facebookAndroid:
    "Mozilla/5.0 (Linux; Android 14; SM-S918B Build/UP1A.231005.007; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.6778.39 Mobile Safari/537.36 [FB_IAB/FB4A;FBAV/490.0.0.48.81;]",
  // YouTube（T-101 決めたこと2）。iOS のアプリ自身の通信の UA（UA の一覧のサイトにある実例）
  youtubeIosApp: "com.google.ios.youtube/14.43.5 (iPhone10,4; U; CPU iOS 13_2 like Mac OS X; en_GB)",
  // iOS の WKWebView の UA の後ろに、アプリの目印が付いた形（アプリ内ブラウザの UA の実例は未確認。T-101 確認事項2）
  youtubeIosInApp:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 com.google.ios.youtube/19.45.4 (iPhone15,2; U; CPU iOS 18_1 like Mac OS X; ja_JP)",
  // Android の YouTube は Chrome の Custom Tabs で開く。UA はふつうの Chrome と同じ
  youtubeAndroidCustomTabs:
    "Mozilla/5.0 (Linux; Android 14; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
  // Google アプリ（GSA）の中のブラウザ。YouTube とは別のアプリなので見分けない
  googleAppIos:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) GSA/343.0.695551749 Mobile/15E148 Safari/604.1",
  safari:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1",
  chrome:
    "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
  chromeIos:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1",
  edge: "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36 EdgA/131.0.0.0",
  firefox: "Mozilla/5.0 (Android 14; Mobile; rv:133.0) Gecko/133.0 Firefox/133.0",
  firefoxIos:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) FxiOS/133.0 Mobile/15E148 Safari/605.1.15",
};

describe("inAppBrowserOf", () => {
  it.each([
    ["lineIos", "line"],
    ["lineAndroid", "line"],
    ["xIos", "x"],
    ["xAndroid", "x"],
    ["instagramIos", "instagram"],
    ["instagramAndroid", "instagram"],
    ["instagramWithFb", "instagram"],
    ["tiktokIos", "tiktok"],
    ["tiktokAndroid", "tiktok"],
    ["tiktokIosOld", "tiktok"],
    ["facebookIos", "facebook"],
    ["facebookAndroid", "facebook"],
    ["youtubeIosApp", "youtube"],
    ["youtubeIosInApp", "youtube"],
  ] as const)("%s は %s", (key, expected) => {
    expect(inAppBrowserOf(UA[key])).toBe(expected);
  });

  it.each(["safari", "chrome", "chromeIos", "edge", "firefox", "firefoxIos", "youtubeAndroidCustomTabs", "googleAppIos"] as const)("ふつうのブラウザ（%s）は null", (key) => {
    expect(inAppBrowserOf(UA[key])).toBeNull();
  });

  it("UA がない・空なら null", () => {
    expect(inAppBrowserOf(null)).toBeNull();
    expect(inAppBrowserOf(undefined)).toBeNull();
    expect(inAppBrowserOf("")).toBeNull();
  });

  it("YouTube の目印は「com.google.ios.youtube」だけ。「YouTube」の文字や Android の YouTube の名前では見分けない（T-101）", () => {
    expect(inAppBrowserOf("Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) YouTube/19.45.4")).toBeNull();
    expect(inAppBrowserOf("com.google.android.youtube/19.45.38 (Linux; U; Android 14; ja_JP) gzip")).toBeNull();
  });

  it("LINE の目印は前に空白のある「 Line/」だけ（T-28 と同じ）", () => {
    expect(inAppBrowserOf("Mozilla/5.0 Line")).toBeNull();
    expect(inAppBrowserOf("Mozilla/5.0 line/15.0")).toBeNull();
  });
});
