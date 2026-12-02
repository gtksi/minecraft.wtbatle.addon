import { Dimension, Player, Vector3, system, world } from "@minecraft/server";
import {
  PARTICLE_IDS,
  TRIGGER_BALANCE,
  UTILITY_ENTITY_IDS,
} from "../config/constants";
import { BorderFx } from "../core/BorderFx";
import { TrionManager } from "../core/TrionManager";
import { VectorMath } from "../utils/VectorMath";

interface JumpPad {
  ownerId: string;
  dimensionId: string;
  position: Vector3;
  launchDirXZ: Vector3;
  expiresAtTick: number;
  lastTriggeredTick: number;
}

interface FallProtectState {
  launchedAtTick: number;
  expiresAtTick: number;
  slowFallApplied: boolean;
  landedAtTick?: number;
}

/**
 * グラスホッパー（水平投影される立体エメラルド反発プレート演出 & 高速機動）
 */
export class Grasshopper {
  private static readonly pads: JumpPad[] = [];
  private static readonly cooldowns = new Map<string, number>();
  private static readonly fallProtects = new Map<string, FallProtectState>();

  static use(player: Player, currentTick = system.currentTick): boolean {
    const cfg = TRIGGER_BALANCE.GRASSHOPPER;
    const readyAt = this.cooldowns.get(player.id) ?? 0;
    if (currentTick < readyAt) {
      return false;
    }

    if (player.isSneaking) {
      return this.placePad(player, currentTick);
    }
    return this.selfJump(player, currentTick);
  }

  private static selfJump(player: Player, currentTick: number): boolean {
    const cfg = TRIGGER_BALANCE.GRASSHOPPER;
    if (!TrionManager.trySpend(player, cfg.selfJumpCost)) {
      BorderFx.notifyInsufficientTrion(player, "GRASSHOPPER");
      return false;
    }

    this.cooldowns.set(player.id, currentTick + cfg.cooldownTicks);

    // 連続ホッパー時に前回の低速落下を解除して上昇のキレを維持する
    this.activateFallProtection(player, currentTick);

    const view = player.getViewDirection();
    const horiz = VectorMath.normalize({ x: view.x, y: 0, z: view.z });
    const vertical = Math.max(0.75, cfg.verticalBoost + Math.max(0, view.y) * 0.65);

    player.applyKnockback(
      { x: horiz.x * cfg.horizontalBoost, z: horiz.z * cfg.horizontalBoost },
      vertical
    );

    // 2段重ねの反発パッドホログラムを足元に瞬間投影
    this.spawnPadPlate(player.dimension, player.location, true);
    try {
      player.dimension.playSound("beacon.power", player.location, {
        pitch: 2.0,
        volume: 0.75,
      });
      player.dimension.playSound("trident.riptide_2", player.location, {
        pitch: 1.9,
        volume: 0.65,
      });
    } catch {
      // 無視
    }

    return true;
  }

  private static placePad(player: Player, currentTick: number): boolean {
    const cfg = TRIGGER_BALANCE.GRASSHOPPER;
    if (!TrionManager.trySpend(player, cfg.padPlaceCost)) {
      BorderFx.notifyInsufficientTrion(player, "GRASSHOPPER (PAD)");
      return false;
    }

    this.cooldowns.set(player.id, currentTick + cfg.cooldownTicks);

    let ownedCount = this.pads.filter((p) => p.ownerId === player.id).length;
    while (ownedCount >= cfg.maxPadsPerPlayer) {
      const oldestIdx = this.pads.findIndex((p) => p.ownerId === player.id);
      if (oldestIdx < 0) break;
      this.pads.splice(oldestIdx, 1);
      ownedCount--;
    }

    const view = player.getViewDirection();
    const horiz = VectorMath.normalize({ x: view.x, y: 0, z: view.z });
    const padPos: Vector3 = {
      x: player.location.x + horiz.x * 1.8,
      y: player.location.y + 0.14,
      z: player.location.z + horiz.z * 1.8,
    };

    this.pads.push({
      ownerId: player.id,
      dimensionId: player.dimension.id,
      position: padPos,
      launchDirXZ: horiz,
      expiresAtTick: currentTick + cfg.padDurationTicks,
      lastTriggeredTick: currentTick,
    });

    this.spawnPadPlate(player.dimension, padPos, false);
    try {
      player.dimension.playSound("chime.amethyst_block", padPos, {
        pitch: 1.9,
        volume: 0.8,
      });
    } catch {
      // 無視
    }
    return true;
  }

  /**
   * 毎ティック (20Hz) 更新: 設置型パッドの水平プレート描画・踏み判定 ＆ 下降時低速落下制御
   */
  static tick(): void {
    const now = system.currentTick;
    if (this.fallProtects.size > 0) {
      this.tickFallProtection(now);
    }
    if (this.pads.length === 0) return;

    const cfg = TRIGGER_BALANCE.GRASSHOPPER;
    const dimCache = new Map<string, Dimension>();

    for (let i = this.pads.length - 1; i >= 0; i--) {
      const pad = this.pads[i];
      if (now >= pad.expiresAtTick) {
        this.pads.splice(i, 1);
        continue;
      }

      let dim = dimCache.get(pad.dimensionId);
      if (!dim) {
        try {
          dim = world.getDimension(pad.dimensionId);
          dimCache.set(pad.dimensionId, dim);
        } catch {
          this.pads.splice(i, 1);
          continue;
        }
      }

      if (now % 4 === 0) {
        this.spawnPadPlate(dim, pad.position, false);
      }

      // 空間エンティティ検索を10Hzへ間引き、20Hz負荷を半減（最大遅延50ms）
      if (now % 2 !== 0 || now - pad.lastTriggeredTick < 6) {
        continue;
      }

      const entities = dim.getEntities({
        location: pad.position,
        maxDistance: cfg.padTriggerRadius,
        excludeTypes: [
          "minecraft:item",
          "minecraft:xp_orb",
          UTILITY_ENTITY_IDS.DECOY_TARGET,
        ],
      });

      if (entities.length > 0) {
        pad.lastTriggeredTick = now;
        for (const entity of entities) {
          try {
            if (entity instanceof Player) {
              this.activateFallProtection(entity, now);
            }
            entity.applyKnockback(
              {
                x: pad.launchDirXZ.x * cfg.horizontalBoost,
                z: pad.launchDirXZ.z * cfg.horizontalBoost,
              },
              cfg.verticalBoost * 1.1
            );
          } catch {
            // 無視
          }
        }
        this.spawnPadPlate(dim, pad.position, true);
        try {
          dim.playSound("beacon.power", pad.position, {
            pitch: 2.0,
            volume: 0.8,
          });
          dim.playSound("trident.riptide_2", pad.position, {
            pitch: 1.95,
            volume: 0.7,
          });
        } catch {
          // 無視
        }
        this.pads.splice(i, 1);
      }
    }
  }

  private static spawnPadPlate(
    dim: Dimension,
    center: Vector3,
    doubleLayer: boolean
  ): void {
    try {
      dim.spawnParticle(PARTICLE_IDS.GRASSHOPPER_PAD, {
        x: center.x,
        y: center.y + 0.08,
        z: center.z,
      });
      if (doubleLayer) {
        dim.spawnParticle(PARTICLE_IDS.GRASSHOPPER_PAD, {
          x: center.x,
          y: center.y + 0.28,
          z: center.z,
        });
        for (let k = 0; k < 4; k++) {
          const theta = (k * Math.PI) / 2 + Math.PI / 4;
          dim.spawnParticle(PARTICLE_IDS.TRION_TRAIL, {
            x: center.x + Math.cos(theta) * 0.65,
            y: center.y + 0.18,
            z: center.z + Math.sin(theta) * 0.65,
          });
        }
      }
    } catch {
      // 未ロードチャンク等は無視
    }
  }

  static isFallProtected(playerId: string, currentTick = system.currentTick): boolean {
    const state = this.fallProtects.get(playerId);
    if (!state) return false;
    return currentTick < state.expiresAtTick;
  }

  private static activateFallProtection(player: Player, currentTick: number): void {
    const cfg = TRIGGER_BALANCE.GRASSHOPPER;
    const prev = this.fallProtects.get(player.id);
    if (prev?.slowFallApplied) {
      try {
        player.removeEffect("slow_falling");
      } catch {
        // 無視
      }
    }
    this.fallProtects.set(player.id, {
      launchedAtTick: currentTick,
      expiresAtTick: currentTick + cfg.fallProtectMaxTicks,
      slowFallApplied: false,
    });
  }

  private static tickFallProtection(now: number): void {
    const cfg = TRIGGER_BALANCE.GRASSHOPPER;
    for (const [playerId, state] of this.fallProtects.entries()) {
      const entity = world.getEntity(playerId);
      if (!(entity instanceof Player) || !entity.isValid) {
        this.fallProtects.delete(playerId);
        continue;
      }

      const elapsed = now - state.launchedAtTick;
      const landed =
        elapsed >= cfg.fallProtectGraceTicks &&
        (entity.isOnGround || entity.isInWater || entity.isFlying);

      if (landed) {
        if (state.slowFallApplied) {
          try {
            entity.removeEffect("slow_falling");
          } catch {
            // 無視
          }
          state.slowFallApplied = false;
        }
        if (state.landedAtTick === undefined) {
          state.landedAtTick = now;
        }
        // 着地同ティックの entityHurt(fall) 判定より先に消えないよう 2 ticks 猶予を持たせる
        if (now - state.landedAtTick >= 2) {
          this.fallProtects.delete(playerId);
        }
        continue;
      }

      if (state.landedAtTick !== undefined) {
        state.landedAtTick = undefined;
      }

      if (now >= state.expiresAtTick) {
        let stillFalling = false;
        if (elapsed < 300) {
          try {
            stillFalling = entity.getVelocity().y <= cfg.slowFallTriggerVelY;
          } catch {
            stillFalling = false;
          }
        }
        if (stillFalling) {
          state.expiresAtTick = now + 20;
        } else {
          if (state.slowFallApplied) {
            try {
              entity.removeEffect("slow_falling");
            } catch {
              // 無視
            }
          }
          this.fallProtects.delete(playerId);
          continue;
        }
      }

      try {
        const vel = entity.getVelocity();
        if (vel.y <= cfg.slowFallTriggerVelY) {
          if (!state.slowFallApplied || now % 4 === 0) {
            entity.addEffect("slow_falling", cfg.slowFallRefreshTicks, {
              amplifier: 0,
              showParticles: false,
            });
            state.slowFallApplied = true;
          }
        } else if (vel.y > 0.1 && state.slowFallApplied) {
          entity.removeEffect("slow_falling");
          state.slowFallApplied = false;
        }
      } catch {
        // 無視
      }
    }
  }

  static clearPadsForPlayer(playerId: string): void {
    for (let i = this.pads.length - 1; i >= 0; i--) {
      if (this.pads[i].ownerId === playerId) {
        this.pads.splice(i, 1);
      }
    }
  }

  static resetPlayerState(player: Player): void {
    this.clearPadsForPlayer(player.id);
    const state = this.fallProtects.get(player.id);
    if (state?.slowFallApplied) {
      try {
        player.removeEffect("slow_falling");
      } catch {
        // 無視
      }
    }
    this.fallProtects.delete(player.id);
  }

  static clearPlayer(playerId: string): void {
    this.clearPadsForPlayer(playerId);
    this.cooldowns.delete(playerId);
    this.fallProtects.delete(playerId);
  }

  static clearAll(): void {
    this.pads.length = 0;
    this.cooldowns.clear();
    for (const [playerId, state] of this.fallProtects.entries()) {
      if (!state.slowFallApplied) continue;
      try {
        const entity = world.getEntity(playerId);
        if (entity instanceof Player && entity.isValid) {
          entity.removeEffect("slow_falling");
        }
      } catch {
        // 無視
      }
    }
    this.fallProtects.clear();
  }
}
