# World Trigger Battle Addon (`minecraft.wtbatle.addon`) — Agent Rules

このリポジトリは Minecraft 統合版（Bedrock Edition）向け「ワールドトリガー再現アドオン」です。機能追加・バグ修正・ゲーム性改善（特に `/goal` による連続自律ループ開発）を行う際は、以下の規約を厳守してください。

## 1. アーキテクチャ・依存関係ルール（6層一方向構造）

`behavior_packs/wt_addon/src/` は上位から下位への一方向依存を維持します（詳細は `docs/ARCHITECTURE.md` 参照）。

1. **最上位オーケストレーター (`main.ts`)**: イベント購読と単一統合ループ（20Hz / 4Hz / 1Hz 間引き実行）のみを集約する。新しい `system.runInterval` を各モジュールで乱立させないこと。
2. **UI・入力層 (`ui/`, `input/`)**: `main.ts` からのみ呼び出される。下位層から `ui/`・`input/`・`main.ts` を import してはならない。
3. **機能・シミュレーション層 (`triggers/`, `simulation/`)**: トリガー固有ロジック、ネイバー侵攻ウェーブ制御、黒トリガーボス FSM を実装する。
4. **コア層 (`core/`)**: トリオン管理、ベイルアウト、レーダー、HUD、共通演出（`BorderFx`）を担う。
5. **基盤層 (`config/`, `utils/`)**: 他層に一切依存しない純粋な定数・設定永続化・ベクトル/曲線計算のみを置く。

## 2. 実装上の必須不変条件（Invariants）

- **定数の一元管理**: アイテムID・エンティティID・パーティクルID・トリオン消費量・クールダウン・威力・射程・装甲閾値はハードコードせず、必ず `behavior_packs/wt_addon/src/config/constants.ts` に定義する。
- **メモリリーク防止とベイルアウト初期化**:
  - プレイヤー単位の `Map` / `Set` を持つクラスは必ず `clearPlayer(playerId: string)` を実装し、`TriggerManager.clearPlayer` または `main.ts` の `playerLeave` から呼び出す。
  - 継続状態（シールド・バッグワーム・ズーム・設置パッド・拘束状態など）はベイルアウト時に必ず解除されるよう `TriggerManager.resetCombatState` / `BailoutSystem.registerResetHandler` に登録する。
- **バッグワーム（ステルス）互換性**: 新規ネイバー・ボスを追加する際は、BP エンティティの索敵フィルタおよびスクリプト索敵の両方で `wt_stealth` タグ保有プレイヤーを除外する。
- **トリオン兵の装甲閾値連携**: スクリプトから直接ダメージを与える新トリガーは、`NeighborSimManager.canPenetrateArmor` / `markScriptDamagePass` と連携させ、装甲閾値（ラービット等）の仕様を壊さないこと。
- **マルチプレイ配慮とUI視認性**:
  - ボス等の高威力範囲スキルには必ず事前テレグラフ（原則 20 ticks = 1.0秒以上）を設ける。
  - `@minecraft/server-ui` のフォームでは、明るいボタン・タイトル背景には暗色（`§0`, `§1`, `§2`, `§4`, `§8`）、暗い本文・ヘッダー背景には明色（`§f`, `§b`, `§a`, `§e`, `§7`）を使う。
- **プロシージャルテクスチャ生成**: アイコン・エンティティ・パーティクル・UIの PNG 追加時は外部画像ライブラリを導入せず、`tools/generate_textures.mjs` に描画関数を追加して `node tools/generate_textures.mjs` で生成する。

## 3. 自律ループ開発（`/goal`）の運用プロトコル

- タスク選定・進行管理の単一情報源として `docs/BACKLOG.md` を使用する。連続ループ実行時はスキル `wt-dev-loop`（`.agents/skills/wt-dev-loop/SKILL.md`）を読み込んで手順に従うこと。
- トリガー追加時は `wt-add-trigger`、モブ・ボス追加時は `wt-add-mob` スキルを必ず参照する。
- **検証ゲート**: 各タスクの完了前に必ず `npm run verify`（型チェック + esbuild + BP/RP 整合性検証 + 単体テスト）を実行し、エラー 0 件を確認する。
- **ドキュメント同期**: 仕様・操作方法・構成が変わった場合は `README.md` および `docs/` 配下の該当仕様書（`ARCHITECTURE.md`, `PLAYER_MANUAL.md`, `NEIGHBOR_SIMULATION.md`, `BOSS_SPEC.md`）を同じサイクル内で更新する。
- **1イテレーション＝1コミット**: 1つの機能追加・バグ修正・改善が完了して `npm run verify` に通ったら、`docs/BACKLOG.md` を更新した上で Conventional Commits 形式（`feat: ...`, `fix: ...`, `refactor: ...`, `docs: ...`）で小さくコミットしてから次のタスクへ進む（※ユーザー指示がない限り `git push` は行わない）。
