# apps/ios

ここ暇の iOS のアプリ（Capacitor。docs/specs/T-72-ios-app.md）。画面は `apps/web` のアプリ用のビルド（`dist-app`）を同梱する。

- ビルド：`pnpm --filter ios build`（`apps/web` を `--mode app` でビルドして、Xcode のプロジェクトに写す）
- TestFlight への送信：GitHub Actions の `ios` を `main` から手動で起動する（Environment `ios-release`）
- 対応する iOS は 17.4 以上、iPhone の縦向きだけ。Bundle ID は `app.kokohima`

アイコンと起動の画面の画像は、`apps/web/public/icon.svg` と同じ絵から作ってコミットしている（ImageMagick）：

```bash
convert -size 1024x1024 xc:"#fcd34d" -fill white -draw "circle 512,512 752,512" -alpha off -depth 8 PNG24:ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png
for f in splash-2732x2732.png splash-2732x2732-1.png splash-2732x2732-2.png; do convert -size 2732x2732 xc:"#f8f7f6" -alpha off -depth 8 PNG24:ios/App/App/Assets.xcassets/Splash.imageset/$f; done
```
