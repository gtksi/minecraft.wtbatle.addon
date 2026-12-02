# minecraft.wtbatle.addon

ワールドトリガー再現アドオン（Minecraft 統合版 / Bedrock Edition）。

- 全体設計書: [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md)
- ネイバー戦闘シミュレーション仕様書: [docs/NEIGHBOR_SIMULATION.md](./docs/NEIGHBOR_SIMULATION.md)
- PvEバランス調整仕様書: [docs/PVE_BALANCE_SPEC.md](./docs/PVE_BALANCE_SPEC.md)
- トリガー数値リバランス仕様書（PvE最適化）: [docs/TRIGGER_REBALANCE_SPEC.md](./docs/TRIGGER_REBALANCE_SPEC.md)
- PvE動的スケーリング・再出撃仕様書: [docs/PVE_WAVE_SCALING_SPEC.md](./docs/PVE_WAVE_SCALING_SPEC.md)
- 人型ネイバー（黒トリガー使い）ボス戦仕様書: [docs/BOSS_SPEC.md](./docs/BOSS_SPEC.md)
- ステージ自動修復システム仕様書（StageRepairManager）: [docs/STAGE_REPAIR_SPEC.md](./docs/STAGE_REPAIR_SPEC.md)
- ステージバリエーション＆環境切替仕様書（StageBuilder）: [docs/STAGE_BUILDER_SPEC.md](./docs/STAGE_BUILDER_SPEC.md)
- ボーダー設定端末 戦場・環境選択UI仕様書: [docs/LOADOUT_MENU_STAGE_SPEC.md](./docs/LOADOUT_MENU_STAGE_SPEC.md)
- アドオン導入・ワールド作成手順書（ホスト向け）: [docs/SETUP_GUIDE.md](./docs/SETUP_GUIDE.md)
- 参加プレイヤー向けマニュアル: [docs/PLAYER_MANUAL.md](./docs/PLAYER_MANUAL.md)
- 開発者向けビルド・デプロイ・デバッグ手順書: [docs/DEPLOY.md](./docs/DEPLOY.md)
- 開発バックログ（自律ループ管理台帳）: [docs/BACKLOG.md](./docs/BACKLOG.md)

## 主な実装機能

- **Border トリガー体系**: 弧月（旋空）・スコーピオン（モールクロー）・レイガスト（スラスター）・アステロイド・バイパー（弾道プリセット切替）・ハウンド・メテオラ・合成弾（ギムレット / トマホーク / サラマンダー）・ライトニング・イーグレット・アイビス・シールド / エスクード / グラスホッパー / バッグワーム / カメレオン / スパイダー / スタアメーカー / ダミービーコン / 鉛弾
- **PvE ネイバー戦闘＆黒トリガーボス**: 5ウェーブ動的スケーリング（1〜3人共有再構築ストック＆防衛拠点モード）・5体黒トリガーボス（ハイレイン / ヴィザ / エネドラ / ガトリン / ランバネイン）単独戦＆全5体ボスラッシュ
- **B級ランク戦＆ステージ基盤**: バトルロイヤル / RED vs BLUE チーム戦（撃破点＋生存点 / 5pt先取）・128×128 アリーナ自動生成（4マップ×3環境・全12通りランダム生成・天空HQ⇔戦場ワープ）＋ 32×64×32 区画自動修復（`StageRepairManager`）

## 開発環境コマンド

| コマンド | 内容 |
| --- | --- |
| `node tools/generate_textures.mjs` | アイテム・HUD・パーティクル・トリオン兵8種・ボス5種のカスタムテクスチャを生成 |
| `npm run typecheck` | TypeScript の型チェック (`tsc --noEmit`) |
| `npm run validate` | BP/RP 全JSON構文・manifest同期・識別子・テクスチャ・翻訳キー・レイヤー境界の一括検証 |
| `npm run validate:log` | 上記検証に加え、ローカル Minecraft の最新 `ContentLog` からエラーを検出 |
| `npm test` | ベクトル・曲線演算・バランス不変条件の単体テストを実行 |
| `npm run verify` | `build` + `validate` + `test` を一括実行（自律ループ開発の標準検証ゲート） |
| `npm run build` | 型チェック + `esbuild` で `behavior_packs/wt_addon/scripts/main.js` (+ `.map`) を生成 |
| `npm run build:prod` | 型チェック + 本番向けビルド（ソースマップ除外） |
| `npm run deploy` | ビルド後、パッチバージョンを自動インクリメントしてローカル Minecraft Bedrock へデプロイ |
| `npm run deploy:preview` | Minecraft Preview 側へ自動バージョンインクリメント＆デプロイ |
| `npm run dev` | ファイル変更を監視し、自動ビルド＆自動デプロイ |
| `npm run dev:preview` | Minecraft Preview 向け自動ビルド＆自動デプロイ |
| `npm run package` | 型チェック + 本番ビルド + 自動バージョンインクリメント + `dist/wt_addon_v<version>.mcaddon` を生成 |
| `npm run clean` | ビルド成果物 (`scripts/`, `dist/`) を削除 |

## ローカルデプロイ先の指定

`deploy` / `dev` は Windows の Minecraft Bedrock（GDK 1.21.120+ / 26.x および旧 UWP）の `com.mojang` フォルダを自動検出します。
別の場所（Bedrock Dedicated Server など）へデプロイしたい場合は、以下のいずれかで指定できます。

1. `.env.example` を `.env` にコピーして `MINECRAFT_COM_MOJANG_DIR` を設定
2. コマンド引数で直接指定:
   ```powershell
   node tools/build.mjs --check --deploy --target "C:\path\to\com.mojang"
   ```

## デバッグ手順（VS Code + Minecraft Bedrock）

1. VS Code 拡張機能 **Minecraft Bedrock Edition Debugger** (`mojang-studios.minecraft-debugger`) をインストール
2. `npm run deploy`（または `npm run dev` で常駐監視）を実行
3. Minecraft 側でワールドを作成／編集し、以下を有効化:
   - ビヘイビアパック: **World Trigger Battle Addon** を追加
   - クリエイター向け設定: **コンテンツログ GUI / ファイル**（エラー確認用）
4. ソースコード（`behavior_packs/wt_addon/src/*.ts`）にブレークポイントを設定し、VS Code の実行とデバッグから **Debug with Minecraft (Listen :19144)** を開始
5. Minecraft のチャット欄で以下を実行してデバッガを接続:
   ```text
   /script debugger connect localhost 19144
   ```
6. コードを修正したら、再デプロイ後に Minecraft チャット欄で `/reload` を実行

## `.mcaddon` パッケージ出力

```powershell
npm run package
```

`dist/wt_addon_v<version>.mcaddon` が生成されます。Windows 上でダブルクリックすると Minecraft Bedrock に直接インポートできます（Behavior Pack と Resource Pack の両方が自動同梱されます）。
