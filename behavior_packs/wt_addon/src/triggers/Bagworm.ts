import { Player, system } from "@minecraft/server";
import {
  ENTITY_PROPERTIES,
  PARTICLE_IDS,
  STEALTH_TAG,
  TRIGGER_BALANCE,
} from "../config/constants";
import { BorderFx } from "../core/BorderFx";
import { TrionManager } from "../core/TrionManager";

/**
 * バッグワーム（レーダー遮断・ネームタグ非表示・3Dステルス迷彩マント・1Hz維持消費）
 */
export class Bagworm {
  private static readonly activePlayers = new Set<string>();
  private static readonly cooldowns = new Map<string, number>();

  static isActive(player: Player): boolean {
    return this.activePlayers.has(player.id);
  }

  static toggle(
    player: Player,
    currentTick = system.currentTick,
    onBeforeActivate?: () => void
  ): boolean {
    const cfg = TRIGGER_BALANCE.BAGWORM;
    const readyAt = this.cooldowns.get(player.id) ?? 0;
    if (currentTick < readyAt) {
      return false;
    }

    if (this.activePlayers.has(player.id)) {
      this.deactivate(player);
      this.cooldowns.set(player.id, currentTick + cfg.cooldownTicks);
      BorderFx.notifyOperator(
        player,
        "§7BAGWORM OFF — レーダーステルスを解除しました。",
        "stealth"
      );
      return true;
    }

    if (!TrionManager.trySpend(player, cfg.activateCost)) {
      BorderFx.notifyInsufficientTrion(player, "BAGWORM");
      return false;
    }

    onBeforeActivate?.();
    this.activePlayers.add(player.id);
    this.cooldowns.set(player.id, currentTick + cfg.cooldownTicks);

    try {
      player.addTag(STEALTH_TAG);
      player.setProperty(ENTITY_PROPERTIES.IS_BAGWORM_ACTIVE, true);
    } catch {
      // 未反映ワールドへのフォールバック
    }

    player.nameTag = "";

    try {
      player.dimension.spawnParticle(PARTICLE_IDS.TRION_HEX, {
        x: player.location.x,
        y: player.location.y + 1.1,
        z: player.location.z,
      });
      player.dimension.playSound("armor.equip_leather", player.location, {
        pitch: 1.15,
        volume: 0.75,
      });
      player.playSound("beacon.power", { pitch: 1.35, volume: 0.4 });
    } catch {
      // 無視
    }

    BorderFx.notifyOperator(
      player,
      "§bBAGWORM ACTIVE§7 — レーダー非探知・識別タグ秘匿モードに移行。",
      "stealth",
      false
    );
    return true;
  }

  /**
   * 低頻度 (1Hz) 呼び出し: バッグワーム維持トリオン消費
   */
  static tickDrain(player: Player): void {
    if (!this.activePlayers.has(player.id)) return;

    const ok = TrionManager.trySpend(player, TRIGGER_BALANCE.BAGWORM.drainPerSecond);
    if (!ok) {
      this.deactivate(player);
      BorderFx.notifyOperator(
        player,
        "§cBAGWORM LOST§7 — トリオン残量低下のため自動解除されました。",
        "warn"
      );
    }
  }

  static deactivate(player: Player, keepStealthTag = false): void {
    this.activePlayers.delete(player.id);
    try {
      if (!keepStealthTag) {
        player.removeTag(STEALTH_TAG);
      }
      player.setProperty(ENTITY_PROPERTIES.IS_BAGWORM_ACTIVE, false);
    } catch {
      // 無視
    }
    if (!keepStealthTag) {
      player.nameTag = player.name;
    }
  }

  static clearPlayer(playerId: string): void {
    this.activePlayers.delete(playerId);
    this.cooldowns.delete(playerId);
  }
}
