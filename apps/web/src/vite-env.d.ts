/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Sign in with Apple のボタンを出すか（"1" のときだけ。T-12） */
  readonly VITE_APPLE_LOGIN_ENABLED?: string;
  /** iOS のアプリ用のビルド（`--mode app`）で、API と外に渡す URL のオリジン（apps/web/.env.app。docs/specs/T-72-ios-app.md「2.」） */
  readonly VITE_API_ORIGIN?: string;
}

/** 問い合わせを公開の日によらずに開く（E2E=1 の vite だけ true。本番のビルドでは false。docs/specs/T-24-contact.md「振る舞い 11.」） */
declare const __CONTACT_FORCE_OPEN__: boolean;
/** ブロックと通報を始める日によらずに開く（E2E の画面だけ true。docs/specs/T-33-block-report.md「振る舞い 8.」） */
declare const __SAFETY_FORCE_OPEN__: boolean;
/** アプリのバージョン（git の短い SHA か、UTC のビルドの日時 YYYYMMDDHHmm。vite.config.ts。docs/specs/T-18-client-errors.md「3.」） */
declare const __APP_VERSION__: string;
