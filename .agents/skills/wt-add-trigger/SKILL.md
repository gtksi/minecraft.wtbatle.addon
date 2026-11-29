---
name: wt-add-trigger
description: >-
  Step-by-step checklist for adding a new Border Trigger (Attacker, Shooter, Gunner, Sniper,
  Defense, or Option trigger) or extending an existing trigger across Behavior Pack, Resource Pack,
  procedural textures, UI loadout menu, and documentation in minecraft.wtbatle.addon.
---

# Adding or Extending a Trigger (`wt-add-trigger`)

新規トリガーを追加する際は、BP/RP の参照切れやメモリリークを防ぐため以下の手順を順番に実施してください。

## 実装チェックリスト

### 1. 定数・カタログ定義 (`behavior_packs/wt_addon/src/config/constants.ts`)
- `ITEM_IDS` に `"wt:<id>"` を追加する。
- `TRIGGER_BALANCE` にトリオン消費量（`trionCost` 等）、`cooldownTicks`、威力、射程等のパラメータを定義する（ラービット装甲閾値 `15` やバムスター `5` との役割分担を意識すること）。
- 必要に応じて `PARTICLE_IDS` や `ENTITY_PROPERTIES` を追加する。
- 編成メニューで選択可能にする場合、`TRIGGER_CATALOG` にエントリ（`id`, `label`, `code`, `category`, `slot: "main" | "sub"`, `icon: "textures/items/wt_<id>"`）を追加する。

### 2. BP アイテム定義 (`behavior_packs/wt_addon/items/<id>.json`)
- 既存の `items/kogetsu.json` や `items/asteroid.json` に倣い、`format_version: "1.21.50"` で作成する。
- `"identifier": "wt:<id>"`、`"minecraft:icon": "wt_<id>"`、`"minecraft:display_name": { "value": "item.wt:<id>.name" }`、`"minecraft:max_stack_size": 1` を設定する。

### 3. テクスチャ生成と RP 登録
1. `tools/generate_textures.mjs` に `wt_<id>.png`（16x16 アイコン、および必要なら 3D attachable 用 `textures/entity/wt_<id>_3d.png` やパーティクル画像）の生成処理を追加し、`node tools/generate_textures.mjs` を実行する。
2. `resource_packs/wt_addon/textures/item_texture.json` の `texture_data` に `"wt_<id>": { "textures": "textures/items/wt_<id>" }` を追加する。
3. `resource_packs/wt_addon/texts/ja_JP.lang` と `en_US.lang` の両方に `item.wt:<id>.name=...` を追加する。
4. **3D武器モデルを持たせる場合（任意）**:
   - `resource_packs/wt_addon/models/entity/wt_<id>.geo.json` (`geometry.wt.<id>`)
   - `resource_packs/wt_addon/attachables/<id>.attachable.json`
5. **プレイヤー装着エフェクトを持たせる場合（シールド・バッグワーム・カメレオン等）**:
   - `behavior_packs/wt_addon/entities/player.json` の `description.properties` に `wt:is_<id>_active` を追加
   - `resource_packs/wt_addon/entity/player.entity.json` と `render_controllers/` を連携

### 4. トリガーロジック実装 (`behavior_packs/wt_addon/src/triggers/`)
- 新規クラス（または `BulletSystem.ts` / `SniperSystem.ts` への統合）を作成する。
- **必須連携ポイント**:
  - トリオン消費: `TrionManager.consume(player, cost)` で不足時は不発メッセージを出す。
  - ネイバー装甲判定: `applyDamage` でスクリプトダメージを与える場合、装甲閾値を判定した上で貫通時は `NeighborSimManager.markScriptDamagePass(target.id)` を呼んでからダメージを適用する（既存の `Kogetsu.ts` / `BulletSystem.ts` / `SniperSystem.ts` の実装パターンに合わせる）。
  - シールド防御連携: 対人戦を考慮し、ターゲットが `Player` の場合は `Shield.tryBlock` との整合を確認する。
  - 状態クリーンアップ: `clearPlayer(playerId: string)`（退出時）と、継続状態がある場合は `deactivate(player)` / `resetPlayerState(player)`（ベイルアウト時）を必ず実装する。

### 5. オーケストレーター・UI への接続
- `TriggerManager.ts`:
  - `handleItemUse` にディスパッチを追加
  - 定期処理が必要なら `tickPlayer`（4Hz）または `main.ts` の 20Hz / 1Hz ループに接続
  - `resetCombatState` と `clearPlayer` にクリーンアップ呼び出しを追加
- モード切替等の HUD 表示がある場合は `main.ts` の `HudManager.registerOverlayProvider` に登録する。
- 長押し切替等の特殊入力を使う場合は `input/ChargeInputHandler.ts` を確認・拡張する。
- `TRIGGER_CATALOG` に追加していれば `ui/LoadoutMenu.ts` の MAIN / SUB 編成ドロップダウンには自動反映される（専用プリセット画面が必要な場合のみ `LoadoutMenu.ts` にメニューを追加）。

### 6. 検証とドキュメント更新
1. `npm run verify` を実行し、BP/RP 参照・翻訳キー・型チェック・単体テストがすべて通ることを確認する。
2. `docs/PLAYER_MANUAL.md`（トリガー一覧・操作方法・消費トリオン）と `docs/ARCHITECTURE.md`（ディレクトリ構成図）を更新する。
