# ボーダー設定端末 戦場・環境選択UI拡張仕様書（LoadoutMenu.ts）

## 1. アーキテクチャ方針

ゲーム内の「ボーダー設定端末（`wt:terminal`）」からコマンド入力なしでステージ切り替え・環境変更・手動修復を実行できるようにするため、`@minecraft/server-ui` の `ActionFormData` を用いた以下の設計を `src/ui/LoadoutMenu.ts` へ統合します。

1. **データ駆動型ボタン生成:** `Object.values(STAGE_PRESETS)` をループして選択肢を動的生成し、プリセット追加時にUIコードのインデックス修正を不要にする。
2. **2段階の階層メニュー構成:** 「戦場選択（＋即時環境変更・手動修復ショートカット）」→「環境条件選択＆実行確定」の2ステップで誤操作を防ぐ。
3. **稼働状態ガード（`canModifyArena`）:** PvEミッション進行中・ステージ生成中・ステージ修復中の地形書き換えをブロックし、試合破壊やジョブ多重起動を防止する。

---

## 2. メニュー画面遷移と安全ガード仕様

| 画面メソッド | 表示内容・選択肢 | ガード条件・遷移先 |
| :--- | :--- | :--- |
| **`openMainMenu`**<br>（端末トップ） | 既存の「トリガー装備編成」「システム設定」に加え、現在の戦場・環境を表示する「戦場・環境設定」ボタンを追加 | 戦闘中でも現在設定の閲覧および階層遷移までは許可 |
| **`openStageMenu`**<br>（ステップ1） | ① `STAGE_PRESETS` 4種（現在適用中プリセットに `[現在]` 表示）<br>② 環境条件のみ即時変更（ショートカット）<br>③ ステージ手動修復（ショートカット） | ①選択時は `openEnvMenu(..., true)` へ遷移<br>②選択時は `openEnvMenu(..., false)` へ遷移<br>③選択時は `canModifyArena` 通過後に `repairStage(false)` 実行 |
| **`openEnvMenu`**<br>（ステップ2） | 選択ステージの説明文＋環境条件3種（「昼・晴天」「夜間停電」「豪雨・濃霧」） | `rebuildArena === true` の場合は `canModifyArena` 通過後に `StageBuilder.buildArena()`（自動スナップショット保存付き）を実行 |

---

## 3. 前提となる `StageBuilder.ts` への追記

`LoadoutMenu.ts` から生成ジョブの稼働状態を参照できるよう、`src/stage/StageBuilder.ts` に以下のゲッターを追加します。

```typescript
static isBusy(): boolean {
  return this.isBuilding;
}
```

---

## 4. `LoadoutMenu.ts` 実装コード (`src/ui/LoadoutMenu.ts`)

```typescript
import { Player, world } from "@minecraft/server";
import { ActionFormData } from "@minecraft/server-ui";
import {
  StageBuilder,
  STAGE_PRESETS,
  StagePresetId,
  EnvironmentId,
} from "../stage/StageBuilder";
import { StageRepairManager } from "../stage/StageRepairManager";
import { WaveDirector } from "../simulation/WaveDirector";
import { HQ_LOCATION } from "../config/constants";

// 上空HQのY座標（baseY + 49）からアリーナの基準Yを逆算（スーパーフラット標準は -60）
const ARENA_BASE_Y = HQ_LOCATION.y - 49;

const ENV_OPTIONS: { id: EnvironmentId; label: string; sub: string; icon: string }[] = [
  {
    id: "day",
    label: "昼・晴天（標準視界）",
    sub: "遠距離狙撃・対空戦が安定する基本環境",
    icon: "textures/items/clock_item",
  },
  {
    id: "night_blackout",
    label: "夜間停電（暗所戦）",
    sub: "遠距離視認性が低下。レーダー・スタアメーカーが有効",
    icon: "textures/items/ender_eye",
  },
  {
    id: "fog_rain",
    label: "豪雨・濃霧（視界制限）",
    sub: "視界約25〜30m。誘導弾・バイパー・近接戦が有利",
    icon: "textures/items/water_bucket",
  },
];

const PRESET_ICONS: Record<StagePresetId, string> = {
  city_a: "textures/blocks/concrete_white",
  riverbed: "textures/blocks/water_placeholder",
  industrial: "textures/blocks/iron_block",
  mall: "textures/blocks/quartz_block_side",
};

export class LoadoutMenu {
  /**
   * ボーダー設定端末トップメニュー（戦場・環境設定ボタン統合版）
   */
  static async openMainMenu(player: Player): Promise<void> {
    const currentPreset = STAGE_PRESETS[StageBuilder.getCurrentPresetId()];
    const currentEnv = ENV_OPTIONS.find((e) => e.id === StageBuilder.getCurrentEnvId());

    const form = new ActionFormData()
      .title("§l§bBORDER TRIGGER TERMINAL")
      .body(
        `§7隊員: §f${player.name}\n` + `§7現在の戦場: §e${currentPreset.label} §7/ §b${currentEnv?.label ?? "昼・晴天"}` ) .button("§lトリガー装備編成\n§r§8メイン・サブのロードアウト変更", "textures/items/iron_sword") .button("§lシステム・操作設定\n§r§8バイパー軌道切替方式・HUD設定", "textures/items/comparator") .button("§l戦場・環境設定（ステージ切替）\n§r§8マップ4種・天候時間帯・ステージ修復", "textures/blocks/grass_side_carried");  const res = await form.show(player); if (res.canceled \vert{}\vert{} res.selection === undefined) return;  switch (res.selection) { case 0: // 既存の装備編成メニュー呼び出し // await this.openTriggerSelectMenu(player); break; case 1: // 既存のシステム設定メニュー呼び出し // await this.openSystemConfigMenu(player); break; case 2: await this.openStageMenu(player); break; } }  /** * ステップ1：ステージプリセット選択 ＆ 環境変更・手動修復ショートカット */ static async openStageMenu(player: Player): Promise<void> { const presets = Object.values(STAGE_PRESETS); const currentPreset = STAGE_PRESETS[StageBuilder.getCurrentPresetId()]; const currentEnv = ENV_OPTIONS.find((e) => e.id === StageBuilder.getCurrentEnvId());  const form = new ActionFormData() .title("§l§b戦場・環境設定") .body( `§7現在のステージ: §e${currentPreset.label}\n` +
        `§7現在の環境条件: §b${currentEnv?.label ?? "昼・晴天"}\n\n` + `§f新しく生成するステージを選択するか、現在の戦場の環境・修復を操作してください。` );  // 1. STAGE_PRESETS（4種）をデータ駆動で動的追加 for (const preset of presets) { const isCurrent = preset.id === currentPreset.id ? " §a[現在]" : ""; form.button( `§l${preset.label}${isCurrent}\n§r§8${preset.description}`,
        PRESET_ICONS[preset.id]
      );
    }

    // 2. 運用ショートカット（地形を再生成せずに環境変更／ステージ修復）
    form.button("§l§b環境条件のみ即時変更\n§r§8地形を維持したまま昼・夜・濃霧を切替", "textures/items/compass_item");
    form.button("§l§aステージ手動修復\n§r§8破損区画をスナップショットから原状回復", "textures/items/emerald");
    form.button("§8« 端末トップへ戻る");

    const res = await form.show(player);
    if (res.canceled || res.selection === undefined) return;

    // ステージプリセット選択時（index 0 ~ presets.length - 1）
    if (res.selection < presets.length) {
      const selected = presets[res.selection];
      await this.openEnvMenu(player, selected.id, true);
      return;
    }

    // ショートカット分岐
    const shortcutIdx = res.selection - presets.length;
    if (shortcutIdx === 0) {
      await this.openEnvMenu(player, currentPreset.id, false);
    } else if (shortcutIdx === 1) {
      if (!this.canModifyArena(player)) return;
      StageRepairManager.repairStage(false);
    } else {
      await this.openMainMenu(player);
    }
  }

  /**
   * ステップ2：環境条件の選択（rebuildArena = true なら地形生成＋スナップショット更新まで一括実行）
   */
  static async openEnvMenu(
    player: Player,
    presetId: StagePresetId,
    rebuildArena: boolean
  ): Promise<void> {
    const preset = STAGE_PRESETS[presetId];
    const actionLabel = rebuildArena ? "アリーナ生成＆環境適用" : "環境条件のみ適用";

    const form = new ActionFormData()
      .title(`§l§b環境選択（${preset.label}）`) .body( `§e【選択ステージ】${preset.label}\n` +
        `§7${preset.description}\n\n` + `§f適用する環境条件を選択してください（実行内容: §b${actionLabel}§f）：`
      );

    for (const env of ENV_OPTIONS) {
      form.button(`§l${env.label}\n§r§8${env.sub}`, env.icon);
    }
    form.button("§8« ステージ選択へ戻る");

    const res = await form.show(player);
    if (res.canceled || res.selection === undefined) return;

    if (res.selection >= ENV_OPTIONS.length) {
      await this.openStageMenu(player);
      return;
    }

    const selectedEnv = ENV_OPTIONS[res.selection];
    const dim = world.getDimension("overworld");

    if (rebuildArena) {
      if (!this.canModifyArena(player)) return;
      // 地形生成完了後、自動的に StageRepairManager.captureStage() が走る
      StageBuilder.buildArena(dim, preset.id, selectedEnv.id, ARENA_BASE_Y, true);
    } else {
      StageBuilder.applyEnvironment(dim, selectedEnv.id);
    }
  }

  /**
   * 戦闘中・生成中・修復中の誤操作による試合破壊を防ぐ安全ガード
   */
  private static canModifyArena(player: Player): boolean {
    if (WaveDirector.getState() !== "idle") {
      player.sendMessage("§c[ERROR] §fPvEミッション進行中はステージの生成・修復を実行できません。");
      player.playSound("note.bass");
      return false;
    }
    if (StageBuilder.isBusy() || StageRepairManager.isBusy()) {
      player.sendMessage("§e[BUSY] §f現在ステージの生成または修復処理が進行中です。完了までお待ちください。");
      player.playSound("note.bass");
      return false;
    }
    return true;
  }
}
```

---

## 5. 実装上の整合ポイント

* **基準Y座標の自動同期（`ARENA_BASE_Y = HQ_LOCATION.y - 49`）:**
  `StageBuilder.buildSkyHQ()` が `baseY + 48` に司令室床を生成し、`HQ_LOCATION` をその1ブロック上（`baseY + 49`）に配置する規格を利用し、端末UI側から基準Y座標を逆算しています。別ワールドへの移植時も `HQ_LOCATION` のみを変更すればアリーナ生成高度が自動的に追従します。
  