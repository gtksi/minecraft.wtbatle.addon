import { Dimension, Player, Vector3, system, world } from "@minecraft/server";
import { PARTICLE_IDS, TRIGGER_BALANCE } from "../config/constants";
import { BorderFx } from "../core/BorderFx";
import { TrionManager } from "../core/TrionManager";
import { VectorMath } from "../utils/VectorMath";

interface EscudoWall {
  ownerId: string;
  dimensionId: string;
  blocks: Vector3[];
  expiresAtTick: number;
}

const WALL_BLOCK_ID = "minecraft:cyan_stained_glass";
const MAX_PENDING_RESTORES = 32;

/**
 * エスクード（視線先への一時トリオン隔壁急造 ＆ 期限／試合終了時の自動原状回復）
 */
export class Escudo {
  private static readonly walls: EscudoWall[] = [];
  private static readonly pendingRestores: EscudoWall[] = [];
  private static readonly cooldowns = new Map<string, number>();

  static deploy(player: Player, currentTick = system.currentTick): boolean {
    const cfg = TRIGGER_BALANCE.ESCUDO;
    const readyAt = this.cooldowns.get(player.id) ?? 0;
    if (currentTick < readyAt) {
      return false;
    }

    const dim = player.dimension;
    const view = player.getViewDirection();
    const forwardXZ = VectorMath.normalize({ x: view.x, y: 0, z: view.z });
    const rightXZ: Vector3 = { x: -forwardXZ.z, y: 0, z: forwardXZ.x };
    const centerX = player.location.x + forwardXZ.x * cfg.distance;
    const centerZ = player.location.z + forwardXZ.z * cfg.distance;
    const baseY = Math.floor(player.location.y);

    const candidateCoords: Vector3[] = [];
    const seenKeys = new Set<string>();
    const halfW = Math.floor(cfg.width / 2);

    const entityFootprints: Vector3[] = [];
    try {
      const nearby = dim.getEntities({
        location: { x: centerX, y: baseY + 1, z: centerZ },
        maxDistance: Math.max(cfg.width, cfg.height) + 2,
        excludeTypes: ["minecraft:item", "minecraft:xp_orb", "minecraft:arrow"],
      });
      for (const e of nearby) {
        if (e.isValid) {
          entityFootprints.push({ ...e.location });
        }
      }
    } catch {
      // 無視
    }

    const overlapsEntity = (bx: number, by: number, bz: number): boolean => {
      for (const loc of entityFootprints) {
        if (
          Math.abs(loc.x - (bx + 0.5)) < 0.7 &&
          Math.abs(loc.z - (bz + 0.5)) < 0.7 &&
          by >= Math.floor(loc.y) &&
          by <= Math.floor(loc.y + 1.8)
        ) {
          return true;
        }
      }
      return false;
    };

    for (let w = -halfW; w <= halfW; w++) {
      const bx = Math.floor(centerX + rightXZ.x * w);
      const bz = Math.floor(centerZ + rightXZ.z * w);
      for (let h = 0; h < cfg.height; h++) {
        const by = baseY + h;
        const key = `${bx},${by},${bz}`;
        if (seenKeys.has(key)) continue;
        seenKeys.add(key);
        if (overlapsEntity(bx, by, bz)) continue;
        try {
          const blk = dim.getBlock({ x: bx, y: by, z: bz });
          if (blk && blk.isAir) {
            candidateCoords.push({ x: bx, y: by, z: bz });
          }
        } catch {
          // 未ロードチャンクは無視
        }
      }
    }

    if (candidateCoords.length === 0) {
      BorderFx.notifyOperator(
        player,
        "§7ESCUDO — 展開可能な空間がありません。",
        "warn",
        false
      );
      return false;
    }

    if (!TrionManager.trySpend(player, cfg.trionCost)) {
      BorderFx.notifyInsufficientTrion(player, "ESCUDO");
      return false;
    }

    this.cooldowns.set(player.id, currentTick + cfg.cooldownTicks);

    // 1人あたりの最大隔壁数を超える場合は古いものから原状回復
    let ownedCount = this.walls.filter((w) => w.ownerId === player.id).length;
    while (ownedCount >= cfg.maxWallsPerPlayer) {
      const oldestIdx = this.walls.findIndex((w) => w.ownerId === player.id);
      if (oldestIdx < 0) break;
      const [removed] = this.walls.splice(oldestIdx, 1);
      this.restoreWall(removed);
      ownedCount--;
    }

    const placed: Vector3[] = [];
    for (const pos of candidateCoords) {
      try {
        const blk = dim.getBlock(pos);
        if (blk && blk.isAir) {
          blk.setType(WALL_BLOCK_ID);
          placed.push(pos);
        }
      } catch {
        // 無視
      }
    }

    if (placed.length === 0) return false;

    this.walls.push({
      ownerId: player.id,
      dimensionId: dim.id,
      blocks: placed,
      expiresAtTick: currentTick + cfg.durationTicks,
    });

    try {
      dim.spawnParticle(PARTICLE_IDS.TRION_HEX, {
        x: centerX,
        y: baseY + 0.5,
        z: centerZ,
      });
      dim.playSound("dig.stone", { x: centerX, y: baseY, z: centerZ }, {
        pitch: 1.15,
        volume: 1.0,
      });
      dim.playSound("beacon.power", { x: centerX, y: baseY + 1, z: centerZ }, {
        pitch: 1.8,
        volume: 0.75,
      });
    } catch {
      // 無視
    }
    return true;
  }

  /**
   * 4Hz 呼び出し: 期限切れのトリオン隔壁および未ロードで保留された隔壁を原状回復する
   */
  static tick(currentTick = system.currentTick): void {
    const retryBatch = this.pendingRestores.splice(0, this.pendingRestores.length);
    for (const wall of retryBatch) {
      this.restoreWall(wall);
    }

    for (let i = this.walls.length - 1; i >= 0; i--) {
      if (currentTick >= this.walls[i].expiresAtTick) {
        const [expired] = this.walls.splice(i, 1);
        this.restoreWall(expired);
      }
    }
  }

  private static restoreWall(wall: EscudoWall): void {
    let dim: Dimension;
    try {
      dim = world.getDimension(wall.dimensionId);
    } catch {
      return;
    }

    const remaining: Vector3[] = [];
    for (const pos of wall.blocks) {
      try {
        const blk = dim.getBlock(pos);
        if (!blk) {
          remaining.push(pos);
          continue;
        }
        if (blk.typeId === WALL_BLOCK_ID) {
          blk.setType("minecraft:air");
        }
      } catch {
        remaining.push(pos);
      }
    }

    if (remaining.length > 0) {
      while (this.pendingRestores.length >= MAX_PENDING_RESTORES) {
        this.pendingRestores.shift();
      }
      this.pendingRestores.push({
        ownerId: wall.ownerId,
        dimensionId: wall.dimensionId,
        blocks: remaining,
        expiresAtTick: wall.expiresAtTick,
      });
    }

    if (wall.blocks.length > 0) {
      const center = wall.blocks[Math.floor(wall.blocks.length / 2)];
      try {
        dim.spawnParticle(PARTICLE_IDS.TRION_CUBE, {
          x: center.x + 0.5,
          y: center.y + 0.5,
          z: center.z + 0.5,
        });
      } catch {
        // 無視
      }
    }
  }

  static clearAll(dropPending = false): void {
    if (this.pendingRestores.length > 0) {
      const pending = this.pendingRestores.splice(0);
      for (const wall of pending) {
        this.restoreWall(wall);
      }
    }
    while (this.walls.length > 0) {
      const wall = this.walls.pop();
      if (wall) this.restoreWall(wall);
    }
    if (dropPending) {
      this.pendingRestores.length = 0;
    }
  }

  static resetPlayerState(player: Player): void {
    for (let i = this.walls.length - 1; i >= 0; i--) {
      if (this.walls[i].ownerId === player.id) {
        const [wall] = this.walls.splice(i, 1);
        this.restoreWall(wall);
      }
    }
  }

  static clearPlayer(playerId: string): void {
    this.cooldowns.delete(playerId);
    for (let i = this.walls.length - 1; i >= 0; i--) {
      if (this.walls[i].ownerId === playerId) {
        const [wall] = this.walls.splice(i, 1);
        this.restoreWall(wall);
      }
    }
  }
}
