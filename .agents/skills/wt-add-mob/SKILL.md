---
name: wt-add-mob
description: >-
  Step-by-step checklist for adding or upgrading a Trion Soldier (Neighbor mob) or Humanoid
  Neighbor (Black Trigger boss) across Behavior Pack entities, Resource Pack 3D geometry/animations,
  procedural textures, simulation/FSM controllers, and documentation in minecraft.wtbatle.addon.
---

# Adding or Extending a Neighbor Mob / Boss (`wt-add-mob`)

トリオン兵（雑魚〜精鋭モブ）や人型ネイバー（黒トリガー使いボス）を追加・改修する際の標準手順です。

## 実装チェックリスト

### 1. 定数・ステータス定義 (`behavior_packs/wt_addon/src/config/constants.ts`)
- トリオン兵なら `NEIGHBOR_IDS`、黒トリガーボスなら `BOSS_IDS` に `"wt:<mob>"` を追加する。
- `NEIGHBOR_CONFIG.ARMOR_THRESHOLD` に装甲閾値（例: 小型=0、重装甲=5〜8、精鋭=15）を設定する。
- `NEIGHBOR_CONFIG.ENTITY_HEIGHT` に照準・ホーミング中心補正用の高さを登録する。
- 固有攻撃パラメータ（射程、予備動作 `telegraphTicks`、弾速、ダメージ、クールダウン等）を `NEIGHBOR_CONFIG` または `BOSS_CONFIG` に定義する。

### 2. BP エンティティ定義 (`behavior_packs/wt_addon/entities/<mob>.json`)
既存の `marmod.json` / `rabit.json` / `hyrein.json` をベースに作成し、以下の**必須フィルタ**を必ず含める：
- `minecraft:type_family`: `neighbor` ファミリーを必ず含める（同士討ち防止・レーダー探知用）。
- **バッグワーム（ステルス）除外**: `minecraft:behavior.nearest_attackable_target` の player フィルタに `"test": "has_tag", "subject": "other", "operator": "!=", "value": "wt_stealth"` を必ず入れる。
- **味方誤射・内輪揉め防止**: `minecraft:behavior.hurt_by_target` に `"test": "is_family", "subject": "other", "operator": "!=", "value": "neighbor"` を設定する。

### 3. 3Dモデル・アニメーション・テクスチャ・翻訳 (`resource_packs/wt_addon/`)
1. `tools/generate_textures.mjs` にエンティティテクスチャ `textures/entity/wt_<mob>.png`（ボスの場合は UI アイコン `textures/ui/wt_ui_boss_<mob>.png` も）を追加し、`node tools/generate_textures.mjs` を実行する。
2. `models/entity/wt_<mob>.geo.json` に `geometry.wt.<mob>` を作成する（ボーン名はアニメーションと一致させる）。
3. `animations/wt_trion_soldiers.animation.json`（または `wt_bosses.animation.json`）に歩行・待機等の `animation.wt.<mob>.move` を追加する。
4. `entity/<mob>.entity.json` を作成し、`textures`, `geometry`, `animations`, `render_controllers` (`controller.render.wt_trion_soldier`), `spawn_egg` を設定する。
5. `texts/ja_JP.lang` と `texts/en_US.lang` の両方に以下を追加する：
   - `entity.wt:<mob>.name=...`
   - `item.spawn_egg.entity.wt:<mob>.name=...`

### 4. シミュレーション / ボス FSM への組み込み
- **トリオン兵の場合 (`src/simulation/NeighborSimManager.ts`)**:
  - ウェーブ編成（または高難度・カスタムウェーブ）へのスポーン組み込み
  - 特殊行動（砲撃・自爆突撃・デバフ等）がある場合は `NeighborSimManager.tick` や `BulletSystem` に実装し、必ずスクリプト側ターゲット選定でも `STEALTH_TAG`（`wt_stealth`）保有者を除外する
  - スタック対策（`stuckTracker`）および撃破時のトリオン飛散演出との整合を確認する
- **黒トリガーボスの場合 (`src/simulation/BossController.ts` & `src/ui/LoadoutMenu.ts`)**:
  - `BossType` ユニオン型、`getBossDisplayName`、`ensureRegistered`（スポーンエッグ / `/summon` 対応）に追加
  - HP 100% → 60% (P2) → 30% (P3) のフェーズ遷移と、**マルチプレイ遅延を考慮した予備動作テレグラフ（最低 20 ticks = 1.0秒）** を実装
  - `LoadoutMenu.ts` のシミュレーション画面から召喚ボタンを選択できるように追加

### 5. 検証とドキュメント更新
1. `npm run verify` を実行して JSON・ジオメトリ・アニメ・テクスチャ・翻訳のリンク切れが 0 件であることを確認する。
2. トリオン兵なら `docs/NEIGHBOR_SIMULATION.md`、ボスなら `docs/BOSS_SPEC.md`、および `docs/ARCHITECTURE.md` / `README.md` を更新する。
