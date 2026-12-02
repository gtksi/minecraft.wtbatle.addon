import { Player, system } from "@minecraft/server";
import { PARTICLE_IDS, STEALTH_TAG, TRIGGER_BALANCE } from "../config/constants";
import { BorderFx } from "../core/BorderFx";
import { CombatResolver } from "../core/CombatResolver";
import { TrionManager } from "../core/TrionManager";

/**
 * カメレオン（光学迷彩サブトリガー：完全透明化＋ステルス探知回避・他トリガー併用時自動解除）
 */
export class Chameleon {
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
    const cfg = TRIGGER_BALANCE.CHAMELEON;
    const readyAt = this.cooldowns.get(player.id) ?? 0;
    if (currentTick < readyAt) {
      return false;
    }

    if (this.activePlayers.has(player.id)) {
      this.deactivate(player, true);
      this.cooldowns.set(player.id, currentTick + cfg.cooldownTicks);
      BorderFx.notifyOperator(
        player,
        "§7CHAMELEON OFF — 光学迷彩を解除しました（0.5秒間 奇襲ボーナス有効）。",
        "stealth"
      );
      return true;
    }

    if (!TrionManager.trySpend(player, cfg.activateCost)) {
      BorderFx.notifyInsufficientTrion(player, "CHAMELEON");
      return false;
    }

    onBeforeActivate?.();
    this.activePlayers.add(player.id);
    this.cooldowns.set(player.id, currentTick + cfg.cooldownTicks);

    try {
      player.addTag(STEALTH_TAG);
      player.addEffect("invisibility", 45, {
        amplifier: 0,
        showParticles: false,
      });
      player.dimension.spawnParticle(PARTICLE_IDS.TRION_HEX, {
        x: player.location.x,
        y: player.location.y + 1.1,
        z: player.location.z,
      });
      player.playSound("beacon.power", { pitch: 1.8, volume: 0.4 });
    } catch {
      // 無視
    }
    player.nameTag = "";

    BorderFx.notifyOperator(
      player,
      "§3CHAMELEON ACTIVE§7 — 光学迷彩展開。他トリガーを使用すると自動解除されます。",
      "stealth",
      false
    );
    return true;
  }

  /**
   * メイン武器・シールド・バッグワーム等の他トリガー使用時に光学迷彩を自動解除する
   */
  static cancelOnCombatAction(player: Player, grantAmbush = true): void {
    if (!this.activePlayers.has(player.id)) return;
    this.deactivate(player, grantAmbush);
    BorderFx.notifyOperator(
      player,
      "§7CHAMELEON OFF — 他トリガー起動により光学迷彩を解除（奇襲ボーナス付与）。",
      "stealth",
      false
    );
  }

  /**
   * 1Hz 呼び出し: 維持トリオン消費と透明化エフェクト延長
   */
  static tickDrain(player: Player): void {
    if (!this.activePlayers.has(player.id)) return;

    const ok = TrionManager.trySpend(player, TRIGGER_BALANCE.CHAMELEON.drainPerSecond);
    if (!ok) {
      this.deactivate(player);
      BorderFx.notifyOperator(
        player,
        "§cCHAMELEON LOST§7 — トリオン残量低下のため光学迷彩が解除されました。",
        "warn"
      );
      return;
    }

    try {
      player.addEffect("invisibility", 45, {
        amplifier: 0,
        showParticles: false,
      });
    } catch {
      // 無視
    }
  }

  static deactivate(
    player: Player,
    grantAmbush = false,
    keepStealthTag = false
  ): void {
    const wasActive = this.activePlayers.delete(player.id);
    if (!wasActive) return;
    if (grantAmbush) {
      CombatResolver.grantAmbushWindow(player);
    }
    try {
      if (!keepStealthTag) {
        player.removeTag(STEALTH_TAG);
      }
      player.removeEffect("invisibility");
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
