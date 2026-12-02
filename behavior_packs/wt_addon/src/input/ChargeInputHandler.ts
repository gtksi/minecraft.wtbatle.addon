import { system, world } from "@minecraft/server";
import { INPUT_CONFIG, ITEM_IDS } from "../config/constants";
import { PlayerConfig } from "../config/PlayerConfig";
import { BailoutSystem } from "../core/BailoutSystem";
import { BorderFx } from "../core/BorderFx";
import { BossController } from "../simulation/BossController";
import { BulletSystem } from "../triggers/BulletSystem";
import { TriggerManager } from "../triggers/TriggerManager";
import { ViperSelector } from "../triggers/ViperSelector";

/**
 * デバイス差を吸収する入力ハンドラ（スマホ・タッチ・PC対応）
 * controlMode === "charge" 時のバイパー操作:
 * - 短押し（< 0.4秒）: 現在のプリセット軌道でバイパー発射
 * - 長押し（>= 0.4秒）: 次の軌道プリセットへ順次切替
 */
export class ChargeInputHandler {
  private static initialized = false;
  private static readonly pressStartTicks = new Map<string, number>();

  static init(): void {
    if (this.initialized) return;
    this.initialized = true;

    world.afterEvents.itemStartUse.subscribe((event) => {
      if (event.itemStack.typeId !== ITEM_IDS.VIPER) return;
      const player = event.source;
      if (BailoutSystem.isBailingOut(player.id)) return;
      if (BossController.isCubePrisoned(player.id)) return;
      if (PlayerConfig.load(player).controlMode !== "charge") return;

      this.pressStartTicks.set(player.id, system.currentTick);
    });

    world.afterEvents.itemStopUse.subscribe((event) => {
      const player = event.source;
      const startTick = this.pressStartTicks.get(player.id);
      if (startTick === undefined) return;
      this.pressStartTicks.delete(player.id);

      if (BailoutSystem.isBailingOut(player.id)) {
        return;
      }
      if (BossController.isCubePrisoned(player.id)) {
        return;
      }

      if (event.itemStack && event.itemStack.typeId !== ITEM_IDS.VIPER) {
        return;
      }
      if (PlayerConfig.load(player).controlMode !== "charge") {
        return;
      }

      const heldTicks = system.currentTick - startTick;
      if (heldTicks >= INPUT_CONFIG.LONG_PRESS_TICKS) {
        const nextPreset = ViperSelector.cycle(player, 1);
        BorderFx.notifyOperator(
          player,
          `§aVIPER TRAJECTORY §8> §f${nextPreset.name}`,
          "info",
          false
        );
      } else {
        TriggerManager.runWithChameleonGuard(player, () =>
          BulletSystem.spawnViper(player)
        );
      }
    });
  }

  static clearPlayer(playerId: string): void {
    this.pressStartTicks.delete(playerId);
  }
}
