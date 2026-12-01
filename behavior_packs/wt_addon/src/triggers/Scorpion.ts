import { Entity, EntityDamageCause, Player, Vector3, system } from "@minecraft/server";
import {
  NEIGHBOR_CONFIG,
  PARTICLE_IDS,
  TRIGGER_BALANCE,
  UTILITY_ENTITY_IDS,
} from "../config/constants";
import { BorderFx } from "../core/BorderFx";
import { CombatResolver } from "../core/CombatResolver";
import { TrionManager } from "../core/TrionManager";
import { RankWarManager } from "../simulation/RankWarManager";
import { VectorMath } from "../utils/VectorMath";

/**
 * スコーピオン（軽量近接トリガー・高速ブレード斬撃 ＆ 地上伸長奇襲「モールクロー」）
 */
export class Scorpion {
  private static readonly cooldowns = new Map<string, number>();

  static use(player: Player, currentTick = system.currentTick): boolean {
    if (player.isSneaking) {
      return this.executeMoleClaw(player, currentTick);
    }
    return this.executeBladeSlash(player, currentTick);
  }

  /**
   * 通常使用：軽量トリオン消費による前方踏み込み＋高速ブレード連撃
   */
  private static executeBladeSlash(player: Player, currentTick: number): boolean {
    const cfg = TRIGGER_BALANCE.SCORPION;
    const readyAt = this.cooldowns.get(player.id) ?? 0;
    if (currentTick < readyAt) {
      return false;
    }

    if (!TrionManager.trySpend(player, cfg.slashCost)) {
      BorderFx.notifyInsufficientTrion(player, "SCORPION");
      return false;
    }

    this.cooldowns.set(player.id, currentTick + cfg.slashCooldownTicks);

    const origin = player.getHeadLocation();
    const basis = VectorMath.buildBasis(player.getViewDirection());
    const dim = player.dimension;
    const horizForward = VectorMath.normalize({
      x: basis.forward.x,
      y: 0,
      z: basis.forward.z,
    });

    try {
      player.applyKnockback(
        {
          x: horizForward.x * cfg.slashDashStrength,
          z: horizForward.z * cfg.slashDashStrength,
        },
        0.08
      );
      dim.playSound("trident.throw", origin, { pitch: 2.0, volume: 0.75 });
      dim.playSound("mob.player.attack.sweep", origin, { pitch: 1.45, volume: 0.9 });
    } catch {
      // 無視
    }

    const candidates = dim
      .getEntities({
        location: origin,
        maxDistance: cfg.slashRange + cfg.slashHitRadius + 2.0,
        excludeTypes: [
          "minecraft:item",
          "minecraft:xp_orb",
          UTILITY_ENTITY_IDS.DECOY_TARGET,
        ],
      })
      .filter((e) => e.id !== player.id && e.isValid);

    const hitEntityIds = new Set<string>();
    const hitRadiusSq = cfg.slashHitRadius * cfg.slashHitRadius;
    const steps = 7;

    for (let s = 1; s <= steps; s++) {
      const dist = (cfg.slashRange * s) / steps;
      const samplePos = VectorMath.add(origin, VectorMath.scale(basis.forward, dist));

      try {
        const block = dim.getBlock(samplePos);
        if (block && !block.isAir && !block.isLiquid) {
          dim.spawnParticle(PARTICLE_IDS.TRION_TRAIL, samplePos);
          break;
        }
      } catch {
        break;
      }

      if (s % 2 === 1) {
        try {
          dim.spawnParticle(
            s === steps ? PARTICLE_IDS.SENKU_SLASH : PARTICLE_IDS.TRION_TRAIL,
            samplePos
          );
        } catch {
          // 無視
        }
      }

      this.hitCandidatesAtPoint(
        player,
        candidates,
        hitEntityIds,
        samplePos,
        hitRadiusSq,
        cfg.slashDamage,
        { x: basis.forward.x * 0.55, z: basis.forward.z * 0.55 },
        0.2,
        false
      );
    }

    return true;
  }

  /**
   * スニーク使用：地面を這って伸びる変形刃「モールクロー」による足元奇襲
   */
  private static executeMoleClaw(player: Player, currentTick: number): boolean {
    const cfg = TRIGGER_BALANCE.SCORPION;
    const readyAt = this.cooldowns.get(player.id) ?? 0;
    if (currentTick < readyAt) {
      return false;
    }

    if (!TrionManager.trySpend(player, cfg.moleClawCost)) {
      BorderFx.notifyInsufficientTrion(player, "SCORPION (MOLE CLAW)");
      return false;
    }

    this.cooldowns.set(player.id, currentTick + cfg.moleClawCooldownTicks);

    const dim = player.dimension;
    const feetOrigin: Vector3 = {
      x: player.location.x,
      y: player.location.y + 0.25,
      z: player.location.z,
    };
    const view = player.getViewDirection();
    const forwardXZ = VectorMath.normalize({ x: view.x, y: 0, z: view.z });

    try {
      dim.playSound("chime.amethyst_block", feetOrigin, { pitch: 1.9, volume: 0.85 });
      dim.playSound("dig.stone", feetOrigin, { pitch: 1.35, volume: 0.8 });
    } catch {
      // 無視
    }
    BorderFx.shakeCamera(player, 0.14, 0.1);

    const candidates = dim
      .getEntities({
        location: feetOrigin,
        maxDistance: cfg.moleClawRange + cfg.moleClawHitRadius + 2.5,
        excludeTypes: [
          "minecraft:item",
          "minecraft:xp_orb",
          UTILITY_ENTITY_IDS.DECOY_TARGET,
        ],
      })
      .filter((e) => e.id !== player.id && e.isValid);

    const hitEntityIds = new Set<string>();
    const hitRadiusSq = cfg.moleClawHitRadius * cfg.moleClawHitRadius;
    const steps = 10;

    for (let s = 1; s <= steps; s++) {
      const dist = (cfg.moleClawRange * s) / steps;
      const samplePos: Vector3 = {
        x: feetOrigin.x + forwardXZ.x * dist,
        y: feetOrigin.y,
        z: feetOrigin.z + forwardXZ.z * dist,
      };

      try {
        dim.spawnParticle(PARTICLE_IDS.TRION_TRAIL, samplePos);
        if (s === steps || s % 3 === 0) {
          dim.spawnParticle(PARTICLE_IDS.TRION_CUBE, {
            x: samplePos.x,
            y: samplePos.y + 0.3,
            z: samplePos.z,
          });
        }
      } catch {
        break;
      }

      const hit = this.hitCandidatesAtPoint(
        player,
        candidates,
        hitEntityIds,
        samplePos,
        hitRadiusSq,
        cfg.moleClawDamage,
        { x: forwardXZ.x * 0.4, z: forwardXZ.z * 0.4 },
        0.55,
        true,
        cfg.moleClawArmorPen,
        cfg.moleClawArmorShred
      );
      if (hit) {
        // 足元からトリオン刃が突き上げる演出
        for (let h = 0.2; h <= 2.2; h += 0.65) {
          try {
            dim.spawnParticle(PARTICLE_IDS.SENKU_SLASH, {
              x: samplePos.x,
              y: samplePos.y + h,
              z: samplePos.z,
            });
          } catch {
            break;
          }
        }
      }
    }

    return true;
  }

  private static hitCandidatesAtPoint(
    player: Player,
    candidates: Entity[],
    hitEntityIds: Set<string>,
    samplePos: Vector3,
    hitRadiusSq: number,
    damage: number,
    knockbackXZ: { x: number; z: number },
    knockbackY: number,
    heavyHitFx: boolean,
    armorPen = 0,
    armorShred = 0
  ): boolean {
    let anyHit = false;
    const dim = player.dimension;

    for (const target of candidates) {
      if (
        hitEntityIds.has(target.id) ||
        !target.isValid ||
        RankWarManager.isPvpBlocked(player.id, target)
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

      hitEntityIds.add(target.id);
      anyHit = true;

      const result = CombatResolver.resolveDamage({
        attacker: player,
        target,
        rawDamage: damage,
        armorPen,
        armorShred,
        cause: EntityDamageCause.entityAttack,
      });
      if (!result.applied) {
        continue;
      }

      try {
        target.applyKnockback(knockbackXZ, knockbackY);
        BorderFx.playTrionHit(
          dim,
          { x: loc.x, y: loc.y + 1.0, z: loc.z },
          player,
          heavyHitFx
        );
      } catch {
        // 無視
      }
    }

    return anyHit;
  }

  static clearPlayer(playerId: string): void {
    this.cooldowns.delete(playerId);
  }
}
