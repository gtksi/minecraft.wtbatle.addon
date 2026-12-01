import { EntityDamageCause, Player, system } from "@minecraft/server";
import {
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
 * 旋空弧月（三日月斬撃波パーティクル・高周波トリオン刃演出）
 */
export class Kogetsu {
  private static readonly cooldowns = new Map<string, number>();

  static executeSenku(player: Player, currentTick = system.currentTick): boolean {
    const cfg = TRIGGER_BALANCE.KOGETSU_SENKU;
    const readyAt = this.cooldowns.get(player.id) ?? 0;
    if (currentTick < readyAt) {
      return false;
    }

    if (!TrionManager.trySpend(player, cfg.trionCost)) {
      BorderFx.notifyInsufficientTrion(player, "KOGETSU (SENKU)");
      return false;
    }

    this.cooldowns.set(player.id, currentTick + cfg.cooldownTicks);

    const origin = player.getHeadLocation();
    const basis = VectorMath.buildBasis(player.getViewDirection());
    const dim = player.dimension;
    const hitEntityIds = new Set<string>();
    const hitRadiusSq = cfg.hitRadius * cfg.hitRadius;

    // 候補エンティティを1回の空間クエリで事前収集し、扇状サンプリング内の反復クエリ負荷を削減
    const candidates = dim
      .getEntities({
        location: origin,
        maxDistance: cfg.range + cfg.hitRadius + 3.0,
        excludeTypes: [
          "minecraft:item",
          "minecraft:xp_orb",
          UTILITY_ENTITY_IDS.DECOY_TARGET,
        ],
      })
      .filter((e) => e.id !== player.id && e.isValid && !CombatResolver.isPvpBlocked(player.id, e))
      .map((entity) => {
        const loc = entity.location;
        return {
          entity,
          id: entity.id,
          x: loc.x,
          y: loc.y,
          z: loc.z,
          height: NEIGHBOR_CONFIG.ENTITY_HEIGHT[entity.typeId] ?? 1.8,
        };
      });

    const halfRad = (cfg.arcHalfAngleDeg * Math.PI) / 180;
    const blockSolidCache = new Map<string, boolean>();

    try {
      dim.playSound("trident.throw", origin, { pitch: 1.85, volume: 0.95 });
      dim.playSound("chime.amethyst_block", origin, { pitch: 1.75, volume: 0.85 });
    } catch {
      // 無視
    }
    BorderFx.shakeCamera(player, 0.18, 0.12);

    const arcSamples: number = cfg.arcSamples;
    for (let a = 0; a < arcSamples; a++) {
      const ratioA = arcSamples === 1 ? 0 : (a / (arcSamples - 1)) * 2 - 1;
      const angle = ratioA * halfRad;
      const cosA = Math.cos(angle);
      const sinA = Math.sin(angle);

      const rayDir = VectorMath.normalize({
        x: basis.forward.x * cosA + basis.right.x * sinA,
        y: basis.forward.y * cosA + basis.right.y * sinA,
        z: basis.forward.z * cosA + basis.right.z * sinA,
      });

      for (let s = 1; s <= cfg.sampleSteps; s++) {
        const dist = (cfg.range * s) / cfg.sampleSteps;
        const samplePos = VectorMath.add(origin, VectorMath.scale(rayDir, dist));

        const bx = Math.floor(samplePos.x);
        const by = Math.floor(samplePos.y);
        const bz = Math.floor(samplePos.z);
        const bKey = `${bx},${by},${bz}`;
        let isSolid = blockSolidCache.get(bKey);
        if (isSolid === undefined) {
          try {
            const block = dim.getBlock(samplePos);
            isSolid = Boolean(block && !block.isAir && !block.isLiquid);
            blockSolidCache.set(bKey, isSolid);
          } catch {
            break;
          }
        }
        if (isSolid) {
          try {
            dim.spawnParticle(PARTICLE_IDS.TRION_TRAIL, samplePos);
          } catch {
            // 無視
          }
          break;
        }

        // 外縁弧に三日月斬撃波、内側に鋭いトリオン軌跡を描画
        try {
          if (s === cfg.sampleSteps || s === cfg.sampleSteps - 2) {
            dim.spawnParticle(PARTICLE_IDS.SENKU_SLASH, samplePos);
          } else if (s % 2 === 0) {
            dim.spawnParticle(PARTICLE_IDS.TRION_TRAIL, samplePos);
          }
        } catch {
          // 無視
        }

        for (const target of candidates) {
          if (hitEntityIds.has(target.id)) {
            continue;
          }

          const clampedY = Math.max(
            target.y,
            Math.min(target.y + target.height, samplePos.y)
          );
          const dx = samplePos.x - target.x;
          const dy = samplePos.y - clampedY;
          const dz = samplePos.z - target.z;
          const distSq = dx * dx + dy * dy + dz * dz;
          if (distSq > hitRadiusSq) continue;

          hitEntityIds.add(target.id);
          if (!target.entity.isValid) continue;

          const result = CombatResolver.resolveDamage({
            attacker: player,
            target: target.entity,
            rawDamage: cfg.damage,
            armorPen: cfg.armorPen,
            armorShred: cfg.armorShred,
            cause: EntityDamageCause.override,
            now: currentTick,
          });
          if (!result.applied) {
            continue;
          }

          try {
            target.entity.applyKnockback(
              { x: rayDir.x * 0.9, z: rayDir.z * 0.9 },
              0.35
            );
            BorderFx.playTrionHit(
              dim,
              { x: target.x, y: target.y + 1.05, z: target.z },
              player,
              true
            );
          } catch {
            // 無視
          }
        }
      }
    }

    return true;
  }

  static clearPlayer(playerId: string): void {
    this.cooldowns.delete(playerId);
  }
}
