# docs

- `requirements.md`：要求定義書（サービス全体の仕様の正）
- `specs/`：タスクごとの仕様書。仕様書PRとして先に追加する
- `tasks/`：タスク票（1タスク1ファイル）。タスクIDは `tasks/REGISTRY.md`（台帳）で取る
- `decisions/`：技術や設計の大きな判断の決定記録（ADR）
- `roadmap.md`：今後の流れと実装順
- `design/`：画面一覧、Claude Design用プロンプト、モック
- `agents/`：AI エージェントの詳細ルール（CLAUDE.md・AGENTS.md から案内する）と、作業開始時の確認手順（`agents/handoff.md`）
- `progress/`：タスクごとの進捗ファイル（作業ブランチにコミットし、タスクの最後の PR で消す。仕様書PRに含めてよい）
- `runbooks/`：運用の手順書（監視とアラート、退避キューの調べ方、D1 の復元（`runbooks/d1-restore.md`）など）

## 1タスクの流れ
1. 仕様書PR（`spec/T-xx-...`）：`docs/specs/` に仕様書を追加するだけ → レビュー → マージ
2. 実装PR（`feat/T-xx-...`）：仕様書どおりに実装＋単体テスト（必須）＋必要なE2Eテスト。仕様の変更があれば仕様書も同じPRで修正 → レビュー → マージ
