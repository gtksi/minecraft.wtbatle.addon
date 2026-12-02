import type { Player } from "@minecraft/server";
import { PlayerConfig } from "../config/PlayerConfig";
import { BorderFx } from "../core/BorderFx";
import { VIPER_PRESETS, getViperPreset, type ViperBezierPreset } from "./ViperPresets";

interface WheelTrackState {
  lastSlot: number;
  wasSneakingWithViper: boolean;
}

/**
 * バイパー軌道切替マネージャ（ホイール切替 / 順次切替の両対応）
 */
export class ViperSelector {
  private static readonly wheelStates = new Map<string, WheelTrackState>();

  static getCurrentPreset(player: Player): ViperBezierPreset {
    const cfg = PlayerConfig.load(player);
    return getViperPreset(cfg.viperPresetIndex);
  }

  static cycle(player: Player, step = 1): ViperBezierPreset {
    const cfg = PlayerConfig.load(player);
    const len = VIPER_PRESETS.length;
    const nextIndex = (((cfg.viperPresetIndex + step) % len) + len) % len;
    PlayerConfig.update(player, { viperPresetIndex: nextIndex });

    const preset = getViperPreset(nextIndex);
    try {
      player.playSound("chime.amethyst_block", { pitch: 1.9, volume: 0.55 });
      player.playSound("random.click", { pitch: 1.85, volume: 0.45 });
    } catch {
      // 無視
    }
    return preset;
  }

  static selectIndex(player: Player, index: number): ViperBezierPreset {
    const len = VIPER_PRESETS.length;
    const safeIndex = ((Math.floor(index) % len) + len) % len;
    PlayerConfig.update(player, { viperPresetIndex: safeIndex });
    return getViperPreset(safeIndex);
  }

  /**
   * 毎ティック呼び出し（controlMode === "wheel" 時）:
   * スニーク中にホットバーをホイール回転すると、スロットを戻しつつ軌道を切替する。
   */
  static tick(player: Player, isHoldingViper: boolean): void {
    const currentSlot = player.selectedSlotIndex;
    const state = this.wheelStates.get(player.id);

    if (!state) {
      this.wheelStates.set(player.id, {
        lastSlot: currentSlot,
        wasSneakingWithViper: isHoldingViper && player.isSneaking,
      });
      return;
    }

    if (state.wasSneakingWithViper && player.isSneaking && currentSlot !== state.lastSlot) {
      let delta = currentSlot - state.lastSlot;
      if (delta > 4) delta -= 9;
      if (delta < -4) delta += 9;

      const step = delta > 0 ? 1 : -1;
      const preset = this.cycle(player, step);

      player.selectedSlotIndex = state.lastSlot;
      BorderFx.notifyOperator(
        player,
        `§aVIPER TRAJECTORY §8> §f${preset.name}`,
        "info",
        false
      );
      return;
    }

    state.lastSlot = currentSlot;
    state.wasSneakingWithViper = isHoldingViper && player.isSneaking;
  }

  static resetSneakTrack(playerId: string): void {
    const state = this.wheelStates.get(playerId);
    if (state && state.wasSneakingWithViper) {
      state.wasSneakingWithViper = false;
    }
  }

  static clearPlayer(playerId: string): void {
    this.wheelStates.delete(playerId);
  }
}
