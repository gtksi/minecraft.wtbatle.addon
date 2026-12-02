import { Dimension, Direction, Entity, Player, Vector3, world } from "@minecraft/server";
import {
  NEIGHBOR_CONFIG,
  PARTICLE_IDS,
  TRIGGER_BALANCE,
  UTILITY_ENTITY_IDS,
} from "../config/constants";
import { BailoutSystem } from "../core/BailoutSystem";
import { BorderFx } from "../core/BorderFx";
import { CombatResolver } from "../core/CombatResolver";
import { TrionManager } from "../core/TrionManager";
import {
  buildSpiderQueryClusters,
  distancePointToSegmentSq,
} from "../utils/SpiderMath";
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
        const b = hit.block.location;
        let offsetX = 0.5;
        let offsetY = 1.05;
        let offsetZ = 0.5;
        switch (hit.face) {
          case Direction.Down:
            offsetY = -0.35;
            break;
          case Direction.North:
            offsetY = 0.5;
            offsetZ = -0.25;
            break;
          case Direction.South:
            offsetY = 0.5;
            offsetZ = 1.25;
            break;
          case Direction.West:
            offsetY = 0.5;
            offsetX = -0.25;
            break;
          case Direction.East:
            offsetY = 0.5;
            offsetX = 1.25;
            break;
          case Direction.Up:
          default:
            break;
        }
        anchorPos = {
          x: b.x + offsetX,
          y: b.y + offsetY,
          z: b.z + offsetZ,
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

      const anchorPositions: Vector3[] = [];
      for (let i = 0; i < group.length; i++) {
        const a = group[i].position;
        anchorPositions.push(a);
        try {
          dim.spawnParticle(PARTICLE_IDS.TRION_CUBE, a);
        } catch {
          // 無視
        }

        if (i > 0) {
          const prev = group[i - 1].position;
          const dist = VectorMath.distance(prev, a);
          if (dist <= cfg.maxWireDistance) {
            for (const ratio of [0.25, 0.5, 0.75]) {
              const pt = VectorMath.lerp(prev, a, ratio);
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
      const clusters = buildSpiderQueryClusters(
        anchorPositions,
        cfg.maxWireDistance,
        cfg.triggerRadius,
        cfg.maxClusterRadius
      );
      if (clusters.length === 0) continue;

      const triggerRadiusSq = cfg.triggerRadius * cfg.triggerRadius;
      const snared = new Set<string>();
      for (const cluster of clusters) {
        let nearby: Entity[] = [];
        try {
          nearby = dim.getEntities({
            location: cluster.center,
            maxDistance: cluster.queryRadius,
            excludeTypes: [
              "minecraft:item",
              "minecraft:xp_orb",
              "minecraft:arrow",
              UTILITY_ENTITY_IDS.DECOY_TARGET,
            ],
          });
        } catch {
          continue;
        }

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
          const entityHeight = NEIGHBOR_CONFIG.ENTITY_HEIGHT[target.typeId] ?? 1.8;
          let hitWire = false;
          for (const [segA, segB] of cluster.segments) {
            const midY = (segA.y + segB.y) * 0.5;
            const checkPoint = {
              x: targetLoc.x,
              y: Math.max(targetLoc.y, Math.min(targetLoc.y + entityHeight, midY)),
              z: targetLoc.z,
            };
            if (distancePointToSegmentSq(checkPoint, segA, segB) <= triggerRadiusSq) {
              hitWire = true;
              break;
            }
          }
          if (!hitWire) {
            for (const pt of cluster.points) {
              const checkPoint = {
                x: targetLoc.x,
                y: Math.max(targetLoc.y, Math.min(targetLoc.y + entityHeight, pt.y)),
                z: targetLoc.z,
              };
              if (VectorMath.lengthSq(VectorMath.sub(checkPoint, pt)) <= triggerRadiusSq) {
                hitWire = true;
                break;
              }
            }
          }
          if (!hitWire) continue;

          snared.add(target.id);
          try {
            if (target instanceof Player) {
              CombatResolver.applySlowness(
                target,
                "spider",
                cfg.slownessAmplifier,
                cfg.slownessTicks,
                true
              );
            } else {
              target.addEffect("slowness", cfg.slownessTicks, {
                amplifier: cfg.slownessAmplifier,
                showParticles: true,
              });
            }
          } catch {
            // 無視
          }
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
