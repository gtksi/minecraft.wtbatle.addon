import { Dimension, Entity, Player, Vector3, world } from "@minecraft/server";
import { PARTICLE_IDS, TRIGGER_BALANCE } from "../config/constants";
import { BailoutSystem } from "../core/BailoutSystem";
import { BorderFx } from "../core/BorderFx";
import { CombatResolver } from "../core/CombatResolver";
import { TrionManager } from "../core/TrionManager";
import { VectorMath } from "../utils/VectorMath";

interface WireAnchor {
  ownerId: string;
  dimensionId: string;
  position: Vector3;
  expiresAtTick: number;
}

/**
 * オプショントリガー「スパイダー（wt:spider）」ワイヤー陣地構築システム
 * 最大4点のトリオンワイヤーアンカーを展開し、隣接アンカー間に張られたワイヤー接触で移動速度低下を付与する。
 */
export class Spider {
  private static readonly anchors: WireAnchor[] = [];
  private static readonly cooldowns = new Map<string, number>();

  static deploy(player: Player, currentTick: number): boolean {
    const cfg = TRIGGER_BALANCE.SPIDER;
    const readyAt = this.cooldowns.get(player.id) ?? 0;
    if (currentTick < readyAt) return false;

    if (!TrionManager.trySpend(player, cfg.trionCost)) {
      BorderFx.notifyInsufficientTrion(player, "SPIDER");
      return false;
    }
    this.cooldowns.set(player.id, currentTick + cfg.cooldownTicks);

    const head = player.getHeadLocation();
    const viewDir = player.getViewDirection();
    let anchorPos: Vector3 = {
      x: player.location.x + viewDir.x * 3.0,
      y: player.location.y + 0.5,
      z: player.location.z + viewDir.z * 3.0,
    };
    try {
      const hit = player.dimension.getBlockFromRay(head, viewDir, {
        maxDistance: cfg.deployRange,
        includePassableBlocks: false,
      });
      if (hit) {
        anchorPos = {
          x: hit.block.location.x + 0.5,
          y: hit.block.location.y + 1.0,
          z: hit.block.location.z + 0.5,
        };
      }
    } catch {
      // デフォルト座標を使用
    }

    const ownedIndices: number[] = [];
    for (let i = 0; i < this.anchors.length; i++) {
      if (this.anchors[i].ownerId === player.id) {
        ownedIndices.push(i);
      }
    }
    while (ownedIndices.length >= cfg.maxAnchorsPerPlayer) {
      const dropIdx = ownedIndices.shift()!;
      this.anchors.splice(dropIdx, 1);
      for (let j = 0; j < ownedIndices.length; j++) {
        ownedIndices[j]--;
      }
    }

    this.anchors.push({
      ownerId: player.id,
      dimensionId: player.dimension.id,
      position: anchorPos,
      expiresAtTick: currentTick + cfg.durationTicks,
    });

    try {
      player.dimension.spawnParticle(PARTICLE_IDS.TRION_HEX, anchorPos);
      player.dimension.playSound("chime.amethyst_block", anchorPos, {
        pitch: 1.75,
        volume: 0.75,
      });
    } catch {
      // 無視
    }

    return true;
  }

  /**
   * 4Hz 呼び出し: ワイヤー描画・接触拘束（Slowness）判定・期限管理
   */
  static tick(currentTick: number): void {
    for (let i = this.anchors.length - 1; i >= 0; i--) {
      if (currentTick >= this.anchors[i].expiresAtTick) {
        this.anchors.splice(i, 1);
      }
    }
    if (this.anchors.length === 0) return;

    const cfg = TRIGGER_BALANCE.SPIDER;
    const dimCache = new Map<string, Dimension>();
    const grouped = new Map<string, WireAnchor[]>();

    for (const anchor of this.anchors) {
      const key = `${anchor.ownerId}:${anchor.dimensionId}`;
      const list = grouped.get(key) ?? [];
      list.push(anchor);
      grouped.set(key, list);
    }

    for (const group of grouped.values()) {
      const dimId = group[0].dimensionId;
      let dim = dimCache.get(dimId);
      if (!dim) {
        try {
          dim = world.getDimension(dimId);
          dimCache.set(dimId, dim);
        } catch {
          continue;
        }
      }

      const checkPoints: Vector3[] = [];
      for (let i = 0; i < group.length; i++) {
        const a = group[i].position;
        checkPoints.push(a);
        try {
          dim.spawnParticle(PARTICLE_IDS.TRION_CUBE, a);
        } catch {
          // 無視
        }

        if (i > 0) {
          const prev = group[i - 1].position;
          const dist = VectorMath.distance(prev, a);
          if (dist <= 16) {
            for (const ratio of [0.25, 0.5, 0.75]) {
              const pt = VectorMath.lerp(prev, a, ratio);
              checkPoints.push(pt);
              try {
                dim.spawnParticle(PARTICLE_IDS.TRION_TRAIL, pt);
              } catch {
                // 無視
              }
            }
          }
        }
      }

      const ownerId = group[0].ownerId;
      if (checkPoints.length === 0) continue;

      let minX = checkPoints[0].x;
      let maxX = minX;
      let minY = checkPoints[0].y;
      let maxY = minY;
      let minZ = checkPoints[0].z;
      let maxZ = minZ;
      for (let i = 1; i < checkPoints.length; i++) {
        const pt = checkPoints[i];
        if (pt.x < minX) minX = pt.x;
        if (pt.x > maxX) maxX = pt.x;
        if (pt.y < minY) minY = pt.y;
        if (pt.y > maxY) maxY = pt.y;
        if (pt.z < minZ) minZ = pt.z;
        if (pt.z > maxZ) maxZ = pt.z;
      }

      const groupCenter: Vector3 = {
        x: (minX + maxX) * 0.5,
        y: (minY + maxY) * 0.5,
        z: (minZ + maxZ) * 0.5,
      };
      let maxDistSqFromCenter = 0;
      for (const pt of checkPoints) {
        const dSq = VectorMath.lengthSq(VectorMath.sub(pt, groupCenter));
        if (dSq > maxDistSqFromCenter) maxDistSqFromCenter = dSq;
      }
      const groupRadius =
        Math.sqrt(maxDistSqFromCenter) + cfg.triggerRadius + 1.0;

      let nearby: Entity[] = [];
      try {
        nearby = dim.getEntities({
          location: groupCenter,
          maxDistance: groupRadius,
          excludeTypes: ["minecraft:item", "minecraft:xp_orb", "minecraft:arrow"],
        });
      } catch {
        continue;
      }

      const triggerRadiusSq = cfg.triggerRadius * cfg.triggerRadius;
      const snared = new Set<string>();
      for (const target of nearby) {
        if (
          !target.isValid ||
          target.id === ownerId ||
          snared.has(target.id) ||
          (target instanceof Player && BailoutSystem.isBailingOut(target.id)) ||
          CombatResolver.isPvpBlocked(ownerId, target)
        ) {
          continue;
        }
        const targetLoc = target.location;
        let hitWire = false;
        for (const pt of checkPoints) {
          if (VectorMath.lengthSq(VectorMath.sub(targetLoc, pt)) <= triggerRadiusSq) {
            hitWire = true;
            break;
          }
        }
        if (!hitWire) continue;

        snared.add(target.id);
        try {
          target.addEffect("slowness", cfg.slownessTicks, {
            amplifier: cfg.slownessAmplifier,
            showParticles: true,
          });
          if (target instanceof Player) {
            CombatResolver.markExternalSlowness(target.id, cfg.slownessTicks);
          }
        } catch {
          // 無視
        }
      }
    }
  }

  static resetPlayerState(player: Player): void {
    this.clearPlayer(player.id);
  }

  static clearPlayer(playerId: string): void {
    this.cooldowns.delete(playerId);
    for (let i = this.anchors.length - 1; i >= 0; i--) {
      if (this.anchors[i].ownerId === playerId) {
        this.anchors.splice(i, 1);
      }
    }
  }

  static clearAll(): void {
    this.anchors.length = 0;
    this.cooldowns.clear();
  }
}
