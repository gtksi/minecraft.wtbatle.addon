---
name: wt-dev-loop
description: >-
  Runs the continuous autonomous development loop (/goal) for World Trigger Battle Addon:
  triaging docs/BACKLOG.md, implementing triggers/mobs/features/bugfixes/gameplay improvements,
  verifying with npm run verify, updating docs, and creating atomic git commits per iteration.
  Activate whenever the user asks to run a development loop, work through the backlog, or
  continuously improve the addon.
---

# World Trigger Addon — Continuous Development Loop (`wt-dev-loop`)

`/goal` 等でトリガー追加・モブ追加・機能拡張・バグ修正・ゲーム性改善を連続ループ実行する際の標準ランブックです。

## 1サイクル（1イテレーション）の標準手順

指定された件数（またはゴール達成条件）に到達するまで、以下の **Step 1〜6** を1タスクずつ順番に繰り返します。複数タスクを一度に混ぜて実装せず、**必ず1タスクずつ完結・検証・コミット**してください。

### Step 1: 現状把握とタスク選定（Triage）
1. `git status -s` と `git log -n 5 --oneline` を確認し、作業ツリーがクリーンであることを確認する。
2. [docs/BACKLOG.md](../../../docs/BACKLOG.md) を読み込み、`TODO` の中から優先度（Priority）が最も高い1件を選定し、ステータスを `IN_PROGRESS` に更新する。
   - **バックログ補充ルール**: もし `TODO` が枯渇している場合、または「バグ洗い出し・ゲーム性改善も含めてループして」と指示されている場合は、コードベース（`src/triggers/`, `src/simulation/`, `src/core/`）を監査して具体的な改善タスクや潜在バグを `docs/BACKLOG.md` に追記してから着手する。

### Step 2: 設計と専門スキルの読み込み（Plan）
タスクの種類に応じて対応するスキルと設計書を読む：
- **新規トリガー追加・既存トリガー拡張**: [wt-add-trigger](../wt-add-trigger/SKILL.md) ＋ [docs/PLAYER_MANUAL.md](../../../docs/PLAYER_MANUAL.md)
- **新規トリオン兵・黒トリガーボス追加／AI改善**: [wt-add-mob](../wt-add-mob/SKILL.md) ＋ [docs/NEIGHBOR_SIMULATION.md](../../../docs/NEIGHBOR_SIMULATION.md) / [docs/BOSS_SPEC.md](../../../docs/BOSS_SPEC.md)
- **バグ修正・ゲーム性／UI改善**: [docs/ARCHITECTURE.md](../../../docs/ARCHITECTURE.md) と該当層のソースコードを確認し、他トリガー・ベイルアウト・マルチプレイ負荷への副作用がないか確認する。

### Step 3: 実装とアセット生成（Implement）
1. 定数・バランス値を `behavior_packs/wt_addon/src/config/constants.ts` に追加・調整する。
2. TypeScript ロジックおよび BP / RP の JSON・`.lang` ファイルを実装する。
3. 新規テクスチャが必要な場合は `tools/generate_textures.mjs` を編集し、`node tools/generate_textures.mjs` を実行して PNG を生成する。
4. 純粋な計算ロジックやバランス不変条件を追加した場合は `tools/unit_test.mjs` にテストケースを追記する。

### Step 4: 自動検証ゲート（Verify）
必ず以下のコマンドを実行する：
```powershell
npm run verify
```
- `tsc --noEmit`、`esbuild` バンドル、`tools/validate.mjs`（全JSON構文・manifest同期・BP/RP識別子・テクスチャ存在・日英翻訳キー・レイヤー境界・`clearPlayer` 実装検査）、`tools/unit_test.mjs` がすべてパスするまで自己修正を繰り返す。
- ユーザーが実機検証中でローカルデプロイも求めている場合のみ `npm run deploy` と `npm run validate:log`（ContentLog エラー検査）を追加実行する。

### Step 5: ドキュメント・バックログ同期（Docs）
1. 変更内容に応じて `docs/ARCHITECTURE.md`, `docs/PLAYER_MANUAL.md`, `docs/NEIGHBOR_SIMULATION.md`, `docs/BOSS_SPEC.md`, `README.md` の記述を最新状態に保つ（古い仕様記述を放置しない）。
2. `docs/BACKLOG.md` の該当タスクを `DONE` セクションへ移動（またはチェック完了）し、変更要約を記録する。新しく発見した改善案や派生タスクがあれば `TODO` に追記する。

### Step 6: アトミックコミットと次周回への遷移（Commit & Loop）
1. `git status` と `git diff --stat` で意図しないファイルが含まれていないか確認する。
2. 1タスク単位でコミットを作成する（例: `git add -A` → `git commit -m "feat: スコーピオン（近接軽量トリガー・ブレード変形）を実装"`）。
3. ゴール条件（指定ループ回数または対象バックログ完了）に達していなければ、そのまま **Step 1** に戻って次のタスクを開始する。会話コンテキストが長大になった場合は区切りの良いコミット後に進捗を報告し、必要に応じて `/compact` の利用を案内する。
