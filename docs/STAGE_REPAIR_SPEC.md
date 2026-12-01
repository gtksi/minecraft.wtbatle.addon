# ステージ自動修復システム仕様書（StageRepairManager）

## 1. アーキテクチャ方針

バムスターの砲撃・スタック突破爆発やランバネインの爆発砲撃等で破壊された市街地ステージを、TPS低下（ラグスパイク）を起こさず原状回復するため、以下の3原則を `behavior_packs/wt_addon/src/stage/StageRepairManager.ts`（および純粋計算 `src/utils/StageMath.ts`）に実装します。

1. **区画分割スナップショット:** ステージ範囲を `32×64×32` ブロック以下のセグメントへ自動分割し、`world.structureManager`（`StructureSaveMode.World`）へ永続保存する。
2. **差分破損追跡（Dirty Tracking）:** 戦闘中に爆発・ブロック破壊が発生した区画IDのみを記録し、試合後は破損区画だけをピンポイント復元する。
3. **非同期・段階復元:** `Escudo.clearAll(true)` で隔壁と再撤収予約を先行解除した上で、ステージ内プレイヤーを `BailoutSystem.getHqLocation()` へ退避させ、残留エンティティ（アイテム・トリオン兵・ボス・デコイ）を掃除し、`main.ts` 統合ループ内の `4 ticks (0.2秒)` 間引きで1区画ずつ復元する。

---

## 2. 処理ライフサイクルと定数（`config/constants.ts`）

| パラメータ / 項目 | 設定値・仕様 | 設計意図 |
| :--- | :--- | :--- |
| **分割サイズ** | `32 × 64 × 32` ブロック (`SEG_SIZE_XZ=32`, `SEG_SIZE_Y=64`) | `structureManager` のサイズ上限回避と1回あたりの配置負荷軽減 |
| **保存モード** | `StructureSaveMode.World` | ワールドデータ内への永続化（再起動後も復元可能） |
| **保存対象** | `includeBlocks: true`, `includeEntities: false` | ドロップアイテムやMobをスナップショットに焼き込まない |
| **配置間隔** | `4 ticks (0.2秒)` / 区画 (`PLACE_INTERVAL_TICKS=4`) | `main.ts` 単一統合ループから間引き実行しスパイクを防止 |
| **メタデータ保存先** | `world` Dynamic Property (`wt:stage_repair_meta`) | ステージ範囲・区画IDリストの永続管理（メモリキャッシュ併用） |

---

## 3. 主要モジュールと API 構成

### 3.1 純粋区画計算 (`src/utils/StageMath.ts`)
- `normalizeBounds(cornerA, cornerB)`: 対角2点を床丸めし `min <= max` へ正規化。
- `buildStageSegments(cornerA, cornerB, segSizeXZ, segSizeY, idPrefix)`: `32×64×32` 以下へ分割し `wt_stage:seg_${ix}_${iy}_${iz}` 配列を生成。
- `computeBlocksBounds(blocks)` / `findIntersectingSegmentIds(segments, boxMin, boxMax)`: AABB 交差で Dirty 対象区画IDを抽出。
- `parseCaptureCommandArgs(message, fallbackOrigin, defaultRadius, belowY, aboveY)`: 6座標（`~` 相対表記対応）・単一半径数値・空文字（デフォルト半径 48m）を解析。

### 3.2 修復マネージャ (`src/stage/StageRepairManager.ts`)
- `captureStage(dimension, cornerA, cornerB)`: 既存 `wt_stage:seg_*` 構造体を削除後、`createFromWorld(..., { saveMode: StructureSaveMode.World, includeBlocks: true, includeEntities: false })` で分割保存し、`DYNAMIC_PROPERTIES.STAGE_REPAIR_META` とメモリキャッシュを更新する。
- `markDirtyAt(location, radius, dimensionId?)` / `markDirtyBlocks(dimensionId, blocks)`: 破損座標／影響ブロック群と交差する区画IDを `dirtySegmentIds` へ登録する（`"minecraft:"` 接頭辞差異を吸収して同ディメンション判定）。
- `repairStage(forceAll, onComplete?, quietIfClean?)` / `repairAfterMatch(onComplete?)`:
  - `repairAfterMatch()` はスナップショット未登録のワールドでは警告を出さず無言スキップする。
  - 登録済み時は `preRepairHandlers`（`Escudo.clearAll(true)`）→ ステージ領域内（+8m マージン）のプレイヤーを `BailoutSystem.getHqLocation()`（Overworld）へ安全退避 → 範囲内の `minecraft:item` / `trion_soldier` / `neighbor` / `wt_decoy` を掃除 → 修復キューをセットする。
- `tick(currentTick)`: `main.ts` の 20Hz 統合ループから毎ティック呼ばれ、修復中のみ `PLACE_INTERVAL_TICKS (4)` ごとに1区画ずつ `world.structureManager.place` で復元し、進捗（`%`）をアクションバーおよびグローバル HUD タグ `[REPAIR i/N]` で通知する。
- `isBusy()` / `hasSnapshot()` / `getStatus()`: 修復中ロック・UI 状態表示用アクセサ。

---

## 4. 既存モジュールへの接続ポイント

1. **破壊イベント・爆発位置の自動フック (`main.ts` / `BulletSystem.ts` / `NeighborSimManager.ts`):**
   - `main.ts` で `world.afterEvents.explosion`（`event.getImpactedBlocks()` 経由で `StageRepairManager.markDirtyBlocks`）および `world.afterEvents.playerBreakBlock`（`StageRepairManager.markDirtyAt(..., 0)`）を購読する。
   - さらに `BulletSystem.ts` の敵爆発砲撃および `NeighborSimManager.ts` のバムスター壁破壊爆発 (`createExplosion`) 直後にも `StageRepairManager.markDirtyAt` を呼び出す。
2. **エスクードとの実行順序（競合防止）:**
   - `Escudo.clearAll(dropPending = false)` に `dropPending` 引数を追加し、`dropPending === true` のときは未ロード等で残った `pendingRestores` キューも破棄して 4Hz 再撤収によるブロック上書きを防ぐ。
   - `main.ts` から `StageRepairManager.registerPreRepairHandler(() => { Escudo.clearAll(true); })` を登録し、すべての修復開始前に **①エスクード全撤収・再撤収予約破棄 → ②ステージ復元開始** の順を保証する。
3. **シミュレーション・ボス戦・ランク戦との連携:**
   - `NeighborSimManager`（`MISSION CLEAR` / `failMission` / `stop`）・`RankWarManager`（`finishMatch` / `stop`）・`BossController`（単独ボス撃破 / `clearAll(..., true)`）の各終了経路から `StageRepairManager.repairAfterMatch()` を起動する（モード切替の `preStartHandlers` 相互停止時は `triggerRepair = false` を渡して二重起動を防止）。
   - `StageRepairManager.isBusy() === true` の間は `NeighborSimManager.start`・`RankWarManager.start`・`BossController.spawnBossInFrontOfPlayer` の新規開始をブロックする。
4. **管理者コマンド (`/scriptevent`) ＆ ボーダー設定端末 UI:**
   - `main.ts` の `system.afterEvents.scriptEventReceive` で以下を受け付ける。
     - `/scriptevent wt:capture_stage <x1> <y1> <z1> <x2> <y2> <z2>`（またはプレイヤー実行で `/scriptevent wt:capture_stage [radius]`、`~` 相対座標も可）
     - `/scriptevent wt:repair_stage`（全区画強制復元、`dirty` 指定時は Dirty 区画のみ復元）
   - `LoadoutMenu.ts` の **「BORDER HQ・緊急脱出ツール」** にも「現在地周辺（半径48m）をステージ登録」「破損区画のみ修復」「全区画強制修復」のワンタップボタンを備える。

---

## 5. 運用上の重要制約

* **未ロードチャンク対策 (`tickingarea`):**
  プレイヤー全員を遠方の本部へ退避させるとステージ側のチャンクがアンロードされ、復元遅延やアイテム掃除漏れが発生する場合があります。広域ステージでは `/tickingarea add <min> <max> wt_arena` を設定するか、本部（HQ）をステージのシミュレーション距離内に配置してください。
