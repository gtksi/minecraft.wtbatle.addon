import { EntityDamageCause, Player, system } from "@minecraft/server";
import {
  NEIGHBOR_CONFIG,
  PARTICLE_IDS,
  TRIGGER_BALANCE,
} from "../config/constants";
import { BorderFx } from "../core/BorderFx";
import { TrionManager } from "../core/TrionManager";
import { NeighborSimManager } from "../simulation/NeighborSimManager";
import { RankWarManager } from "../simulation/RankWarManager";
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
        excludeTypes: ["minecraft:item", "minecraft:xp_orb"],
      })
      .filter((e) => e.id !== player.id && e.isValid);

    const halfRad = (cfg.arcHalfAngleDeg * Math.PI) / 180;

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

        try {
          const block = dim.getBlock(samplePos);
          if (block && !block.isAir && !block.isLiquid) {
            dim.spawnParticle(PARTICLE_IDS.TRION_TRAIL, samplePos);
            break;
          }
        } catch {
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
          if (
            hitEntityIds.has(target.id) ||
            !target.isValid ||
            RankWarManager.isSameTeam(player.id, target.id)
          ) {
            continue;
          }

          const loc = target.location;
          const entityHeight = NEIGHBOR_CONFIG.ENTITY_HEIGHT[target.typeId] ?? 1.8;
          const clampedY = Math.max(
            loc.y,
            Math.min(loc.y + entityHeight, samplePos.y)
          );
          const distSq = VectorMath.lengthSq(
            VectorMath.sub(samplePos, {
              x: loc.x,
              y: clampedY,
              z: loc.z,
            })
          );
          if (distSq > hitRadiusSq) continue;

          hitEntityIds.add(target.id);

          if (!NeighborSimManager.canPenetrateArmor(target, cfg.damage)) {
            continue;
          }

          try {
            NeighborSimManager.markScriptDamagePass(target.id);
            target.applyDamage(cfg.damage, {
              cause: EntityDamageCause.entityAttack,
              damagingEntity: player,
            });
            target.applyKnockback(
              { x: rayDir.x * 0.9, z: rayDir.z * 0.9 },
              0.35
            );
            BorderFx.playTrionHit(
              dim,
              { x: loc.x, y: loc.y + 1.05, z: loc.z },
              player,
              true
            );
          } catch (err) {
            NeighborSimManager.consumeScriptDamagePass(target.id);
            console.warn(`[Kogetsu] applyDamage failed on ${target.typeId}: ${String(err)}`);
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
