import { Component, type ReactNode } from "react";
import { LoadError } from "../ui/feedback";
import { reportRenderError } from "./report";

// 描画の例外を捕まえる（docs/specs/T-18-client-errors.md「2.」「5.」）。main.tsx で StrictMode の内側、QueryClientProvider の外側に置く。
// 壊れたら、アプリの代わりに静かな画面と「読み込み直す」を出す。ルーター・TanStack Query・ログイン状態に頼らずに描く。
// 例外の内容（メッセージ・名前）は画面に出さない。赤やエラー色は使わない

/** 壊れたときの画面。形はチャンクを読めなかったときの画面（ui/lazyPage.tsx の ChunkLoadError）と同じ */
export function BrokenScreen({ reload = () => window.location.reload() }: { reload?: () => void }) {
  return (
    <main className="mx-auto max-w-md p-6">
      <LoadError text="うまく表示できませんでした" retry={reload} retrySize="m" retryLabel="読み込み直す" />
    </main>
  );
}

type Props = { children: ReactNode; reload?: () => void };

export class ErrorBoundary extends Component<Props, { broken: boolean }> {
  override state = { broken: false };

  static getDerivedStateFromError() {
    return { broken: true };
  }

  override componentDidCatch(error: unknown) {
    reportRenderError(error);
  }

  override render() {
    if (this.state.broken) return <BrokenScreen reload={this.props.reload} />;
    return this.props.children;
  }
}
