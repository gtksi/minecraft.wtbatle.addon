# ボーダー設定端末 戦場・環境選択UI拡張仕様書（LoadoutMenu.ts）

## 1. アーキテクチャ方針

ゲーム内の「ボーダー設定端末（`wt:terminal`）」からコマンド入力なしでステージ切り替え・ランダム抽選・戦場⇔上空HQワープ・環境変更・手動修復を実行できるようにするため、`@minecraft/server-ui` の `ActionFormData` を用いた以下の設計を `src/ui/LoadoutMenu.ts` へ統合しています。

1. **データ駆動型ボタン生成:** `Object.values(STAGE_PRESETS)` および `Object.values(STAGE_ENVIRONMENTS)` をループして選択肢を動的生成し、プリセット追加時にUIコードのインデックス修正を不要にする。
2. **2段階の階層メニュー構成:** 「戦場選択（＋全12通りランダム生成・即時環境変更・戦場降下／Sky HQ移動・手動修復ショートカット）」→「環境条件選択＆実行確定」の2ステップで誤操作を防ぐ。
3. **稼働状態ガード（`canModifyArena`）:** PvE防衛戦・黒トリガーボス戦・B級ランク戦の進行中や、ステージ生成・修復の稼働中は地形書き換えをブロックし、試合破壊やジョブ多重起動を防止する。

---

## 2. メニュー画面遷移と安全ガード仕様

| 画面メソッド | 表示内容・選択肢 | ガード条件・遷移先 |
| :--- | :--- | :--- |
| **`openMainMenu`**<br>（端末トップ） | 現在の戦場プリセット名と環境短縮ラベルを表示する「◆ 戦場・環境設定（ステージ切替）」ボタン（専用アイコン `textures/ui/wt_ui_stage`）を統合 | 戦闘中でも現在設定および推奨戦術の閲覧までは許可 |
| **`openStageMenu`**<br>（ステップ1） | ヘッダーに現在ステージ・環境・`recommendedTriggers`・基準Y/HQ座標を表示し、以下を配置：<br>① `STAGE_PRESETS` 4種（現在適用中に `◆ [現在]` 表示）<br>② `ランダム戦場×環境（全12通り）`（連続重複を回避）<br>③ `環境条件のみ即時変更`<br>④ `戦場ドロップ地点へ降下`（推奨トリガー通知付き）<br>⑤ `上空司令室（Sky HQ）へ移動`<br>⑥ `ステージ手動修復（破損区画）` | ①→ `openEnvMenu(..., true)`<br>②→ `canModifyArena` 通過後に `StageBuilder.buildRandomArena()`<br>③→ `openEnvMenu(..., false)`（`canModifyArena` 通過後に `applyEnvironment`）<br>④→ `canWarpStage` 通過後に `StageBuilder.teleportToArena(player)`<br>⑤→ `canWarpStage` 通過後に `StageBuilder.teleportToSkyHq(player)`<br>⑥→ `canModifyArena` 通過後に `StageRepairManager.repairStage(false)` |
| **`openEnvMenu`**<br>（ステップ2） | 選択ステージの説明文・**推奨トリガー（`recommendedTriggers`）**＋環境条件3種（`STAGE_ENVIRONMENTS`: `day` / `night_blackout` / `fog_rain`、専用アイコン `textures/ui/wt_ui_env_*`） | `canModifyArena` 通過後に、`rebuildArena === true` は `StageBuilder.buildArena(...)`（自動スナップショット保存付き）、`false` は `StageBuilder.applyEnvironment(...)` を実行 |

---

## 3. `StageBuilder.ts` 連携 API

`LoadoutMenu.ts` は [StageBuilder.ts](../behavior_packs/wt_addon/src/stage/StageBuilder.ts) および [constants.ts](../behavior_packs/wt_addon/src/config/constants.ts)（`STAGE_PRESETS` / `STAGE_ENVIRONMENTS`）の以下の公開メソッド・状態を参照します。

- `StageBuilder.isBusy()` / `StageBuilder.hasBuiltArena()` / `StageBuilder.getCurrentPresetId()` / `StageBuilder.getCurrentEnvId()` / `StageBuilder.getCurrentBaseY()`
- `StageBuilder.resolveBaseYForPlayer(player)`（未生成時はプレイヤー高度基準、スーパーフラット等は `-60` 固定、生成済みなら記憶済み `baseY` を維持）
- `StageBuilder.buildArena(...)` / `StageBuilder.buildRandomArena(...)` / `StageBuilder.applyEnvironment(...)`
- `StageBuilder.teleportToArena(player)` / `StageBuilder.teleportToSkyHq(player)`

---

## 4. 安全ガードと実装規約（`src/ui/LoadoutMenu.ts`）

実コードは [LoadoutMenu.ts](../behavior_packs/wt_addon/src/ui/LoadoutMenu.ts) を単一情報源とします。

1. **セッション競合・多重起動ガード（`canModifyArena` / `canWarpStage` / `isAnySessionRunning`）:**
   - `NeighborSimManager.isActive()`・`BossController.isBossRushActive()`・`BossController.getActiveBossSummaries().length > 0`・`RankWarManager.isActive()` のいずれかが稼働中はステージ生成・環境変更・手動修復・戦場/Sky HQワープを拒否する（`canWarpStage` はさらにキューブ拘束中も拒否）。
   - `StageBuilder.isBusy()` または `StageRepairManager.isBusy()` が `true` の間も生成・環境変更・ワープ・修復の多重実行をブロックする（`StageRepairManager.repairStage` も `registerRepairBlockChecker` 経由で `StageBuilder.isBusy()` 中を拒否）。
2. **UI コントラスト配色規則:**
   - 明るい灰色ボタン・タイトル背景には暗色コード（`§0`, `§1`, `§2`, `§4`, `§5`, `§8`）のみを使用し、暗いヘッダー・本文ラベル背景には明色コード（`§f`, `§b`, `§a`, `§e`, `§7`）を使用する。
3. **ディメンション安全解決:**
   - UI 実行プレイヤーが別ディメンションにいても必ず Overworld に対して `buildArena` / `buildRandomArena` / `applyEnvironment` / ワープを実行する。

---

## 5. 実装上の整合ポイント

- **基準Y座標の自動解決と記憶（`DYNAMIC_PROPERTIES.STAGE_BUILDER_STATE`）:**
  `StageBuilder.resolveBaseYForPlayer(player)` が初回生成時のワールド地形高度（またはスーパーフラット既定値 `-60`）から基準Yを決定・保存し、その `baseY + 48`（床）／`baseY + 49`（スポーン）へ上空司令室（Sky HQ）を生成する。以降の再生成・ランダム生成・ワープでは保存された `baseY` が一貫して使用される。
- **プリセット固有ドロップ座標（`dropOffset`）:**
  `riverbed`（南東岸広場 `(16, +1, 48)`）のように中央が河川であるマップでも水没せず前線を見渡せる安全座標を `STAGE_PRESETS[id].dropOffset` で管理し、`teleportToArena` 時に直接着地させる。
