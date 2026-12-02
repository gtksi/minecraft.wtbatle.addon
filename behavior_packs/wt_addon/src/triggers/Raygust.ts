import { EntityDamageCause, Player, system } from "@minecraft/server";
import {
  ITEM_IDS,
  NEIGHBOR_CONFIG,
  PARTICLE_IDS,
  TRIGGER_BALANCE,
  UTILITY_ENTITY_IDS,
} from "../config/constants";
import { BorderFx } from "../core/BorderFx";
import { CombatResolver } from "../core/CombatResolver";
import { TrionManager } from "../core/TrionManager";
import { VectorMath } from "../utils/VectorMath";

/**
 * レイガスト（攻防一体型アタッカートリガー：スラスター突進 ＆ 盾形態ガード）
 */
export class Raygust {
  private static readonly cooldowns = new Map<string, number>();
  private static readonly guardUntilTick = new Map<string, number>();

  static use(player: Player, currentTick = system.currentTick): boolean {
    if (player.isSneaking) {
      return this.activateShieldMode(player, currentTick);
    }
    return this.executeThruster(player, currentTick);
  }

  /**
   * 通常使用：スラスター噴射による前方高速突進＆吹き飛ばし斬撃
   */
  private static executeThruster(player: Player, currentTick: number): boolean {
    const cfg = TRIGGER_BALANCE.RAYGUST;
    const readyAt = this.cooldowns.get(player.id) ?? 0;
    if (currentTick < readyAt) {
      return false;
    }

    if (!TrionManager.trySpend(player, cfg.thrusterCost)) {
      BorderFx.notifyInsufficientTrion(player, "RAYGUST (THRUSTER)");
      return false;
    }

    this.cooldowns.set(player.id, currentTick + cfg.thrusterCooldownTicks);
    this.guardUntilTick.delete(player.id);

    const origin = player.getHeadLocation();
    const basis = VectorMath.buildBasis(player.getViewDirection());
    const dim = player.dimension;
    const forwardXZ = VectorMath.normalize({
      x: basis.forward.x,
      y: 0,
      z: basis.forward.z,
    });

    try {
      player.applyKnockback(
        {
          x: forwardXZ.x * cfg.thrusterDashStrength,
          z: forwardXZ.z * cfg.thrusterDashStrength,
        },
        0.18
      );
      dim.playSound("mob.enderdragon.flap", origin, { pitch: 1.5, volume: 0.9 });
      dim.playSound("beacon.power", origin, { pitch: 1.7, volume: 0.7 });
    } catch {
      // 無視
    }
    BorderFx.shakeCamera(player, 0.22, 0.14);

    const candidates = dim
      .getEntities({
        location: origin,
        maxDistance: cfg.thrusterRange + cfg.thrusterHitRadius + 2.5,
        excludeTypes: [
          "minecraft:item",
          "minecraft:xp_orb",
          UTILITY_ENTITY_IDS.DECOY_TARGET,
        ],
      })
      .filter((e) => e.id !== player.id && e.isValid);

    const hitIds = new Set<string>();
    const hitRadiusSq = cfg.thrusterHitRadius * cfg.thrusterHitRadius;
    const steps = 6;

    for (let s = 1; s <= steps; s++) {
      const dist = (cfg.thrusterRange * s) / steps;
      const samplePos = VectorMath.add(origin, VectorMath.scale(basis.forward, dist));

      try {
        const block = dim.getBlock(samplePos);
        if (block && !block.isAir && !block.isLiquid) {
          break;
        }
        dim.spawnParticle(
          s % 2 === 0 ? PARTICLE_IDS.TRION_CUBE : PARTICLE_IDS.TRION_TRAIL,
          samplePos
        );
      } catch {
        break;
      }

      for (const target of candidates) {
        if (
          hitIds.has(target.id) ||
          !target.isValid ||
          CombatResolver.isPvpBlocked(player.id, target)
        ) {
          continue;
        }

        const loc = target.location;
        const entityHeight = NEIGHBOR_CONFIG.ENTITY_HEIGHT[target.typeId] ?? 1.8;
        const clampedY = Math.max(loc.y, Math.min(loc.y + entityHeight, samplePos.y));
        const distSq = VectorMath.lengthSq(
          VectorMath.sub(samplePos, { x: loc.x, y: clampedY, z: loc.z })
        );
        if (distSq > hitRadiusSq) continue;

        hitIds.add(target.id);
        const result = CombatResolver.resolveDamage({
          attacker: player,
          target,
          rawDamage: cfg.thrusterDamage,
          armorPen: cfg.thrusterArmorPen,
          armorShred: cfg.thrusterArmorShred,
          cause: EntityDamageCause.override,
          now: currentTick,
        });
        if (!result.applied) {
          continue;
        }

        try {
          target.applyKnockback(
            { x: forwardXZ.x * 1.4, z: forwardXZ.z * 1.4 },
            0.42
          );
          BorderFx.playTrionHit(
            dim,
            { x: loc.x, y: loc.y + 1.05, z: loc.z },
            player,
            true
          );
        } catch {
          // 無視
        }
      }
    }

    return true;
  }

  /**
   * スニーク使用：シールドモード展開（耐性付与＋六角形トリオン障壁）
   */
  private static activateShieldMode(player: Player, currentTick: number): boolean {
    const cfg = TRIGGER_BALANCE.RAYGUST;
    const readyAt = this.cooldowns.get(player.id) ?? 0;
    if (currentTick < readyAt) {
      return false;
    }

    if (!TrionManager.trySpend(player, cfg.guardCost)) {
      BorderFx.notifyInsufficientTrion(player, "RAYGUST (GUARD)");
      return false;
    }

    this.cooldowns.set(player.id, currentTick + cfg.guardCooldownTicks);
    this.guardUntilTick.set(player.id, currentTick + cfg.guardDurationTicks);

    try {
      const head = player.getHeadLocation();
      const basis = VectorMath.buildBasis(player.getViewDirection());
      const shieldCenter = VectorMath.add(head, VectorMath.scale(basis.forward, 1.35));
      player.dimension.spawnParticle(PARTICLE_IDS.TRION_HEX, shieldCenter);
      player.dimension.playSound("chime.amethyst_block", player.location, {
        pitch: 1.55,
        volume: 0.85,
      });
    } catch {
      // 無視
    }

    BorderFx.notifyOperator(
      player,
      "§bRAYGUST SHIELD MODE§7 — 変形障壁を展開しました（3.0秒間 被ダメ40%軽減）。",
      "info",
      false
    );
    return true;
  }

  static isGuardActive(playerId: string, currentTick = system.currentTick): boolean {
    const until = this.guardUntilTick.get(playerId);
    return until !== undefined && currentTick < until;
  }

  static tickPlayer(
    player: Player,
    heldItemId: string,
    currentTick: number
  ): void {
    const until = this.guardUntilTick.get(player.id);
    if (until === undefined) return;
    if (currentTick >= until) {
      this.guardUntilTick.delete(player.id);
      return;
    }
    if (heldItemId !== ITEM_IDS.RAYGUST) {
      this.guardUntilTick.delete(player.id);
      try {
        player.removeEffect("resistance");
      } catch {
        // 無視
      }
      BorderFx.notifyOperator(
        player,
        "§7RAYGUST SHIELD OFF — 他トリガーへ持ち替えたため盾形態を解除しました。",
        "info",
        false
      );
    }
  }

  static resetPlayerState(player: Player): void {
    this.guardUntilTick.delete(player.id);
    try {
      player.removeEffect("resistance");
    } catch {
      // 無視
    }
  }

  static clearPlayer(playerId: string): void {
    this.cooldowns.delete(playerId);
    this.guardUntilTick.delete(playerId);
  }
}
