import { Dimension, Player, Vector3, world } from "@minecraft/server";
import { PARTICLE_IDS, TRIGGER_BALANCE } from "../config/constants";
import { BorderFx } from "../core/BorderFx";
import { TrionManager } from "../core/TrionManager";

export interface ActiveBeacon {
  ownerId: string;
  dimensionId: string;
  location: Vector3;
  expiresAtTick: number;
}

/**
 * オプショントリガー「ダミービーコン（wt:dummy_beacon）」偽装レーダー囮システム
 * 最大2基の偽装トリオン発信機を設置し、相手隊員の戦術レーダーへ虚偽のプレイヤー反応を投影する。
 */
export class DummyBeacon {
  private static readonly beacons: ActiveBeacon[] = [];
  private static readonly cooldowns = new Map<string, number>();

  static deploy(player: Player, currentTick: number): boolean {
    const cfg = TRIGGER_BALANCE.DUMMY_BEACON;
    const readyAt = this.cooldowns.get(player.id) ?? 0;
    if (currentTick < readyAt) return false;

    if (!TrionManager.trySpend(player, cfg.trionCost)) {
      BorderFx.notifyInsufficientTrion(player, "DUMMY BEACON");
      return false;
    }
    this.cooldowns.set(player.id, currentTick + cfg.cooldownTicks);

    const head = player.getHeadLocation();
    const viewDir = player.getViewDirection();
    let spot: Vector3 = {
      x: player.location.x + viewDir.x * cfg.deployDistance,
      y: player.location.y + 0.5,
      z: player.location.z + viewDir.z * cfg.deployDistance,
    };
    try {
      const hit = player.dimension.getBlockFromRay(head, viewDir, {
        maxDistance: cfg.deployDistance,
        includePassableBlocks: false,
      });
      if (hit) {
        spot = {
          x: hit.block.location.x + 0.5,
          y: hit.block.location.y + 1.0,
          z: hit.block.location.z + 0.5,
        };
      }
    } catch {
      // デフォルト座標を使用
    }

    const ownedIndices: number[] = [];
    for (let i = 0; i < this.beacons.length; i++) {
      if (this.beacons[i].ownerId === player.id) {
        ownedIndices.push(i);
      }
    }
    while (ownedIndices.length >= cfg.maxBeaconsPerPlayer) {
      const dropIdx = ownedIndices.shift()!;
      this.beacons.splice(dropIdx, 1);
      for (let j = 0; j < ownedIndices.length; j++) {
        ownedIndices[j]--;
      }
    }

    this.beacons.push({
      ownerId: player.id,
      dimensionId: player.dimension.id,
      location: spot,
      expiresAtTick: currentTick + cfg.durationTicks,
    });

    try {
      player.dimension.spawnParticle(PARTICLE_IDS.TRION_HEX, spot);
      player.dimension.playSound("note.bell", spot, { pitch: 1.6, volume: 0.7 });
    } catch {
      // 無視
    }
    BorderFx.notifyOperator(
      player,
      "§eDUMMY BEACON§7 — 偽装レーダー反応を設置しました（12秒間）。",
      "info",
      false
    );
    return true;
  }

  /**
   * 4Hz 呼び出し: 期限管理および設置点パルス描画
   */
  static tick(currentTick: number): void {
    for (let i = this.beacons.length - 1; i >= 0; i--) {
      if (currentTick >= this.beacons[i].expiresAtTick) {
        this.beacons.splice(i, 1);
      }
    }
    if (this.beacons.length === 0) return;

    const dimCache = new Map<string, Dimension>();
    for (const b of this.beacons) {
      let dim = dimCache.get(b.dimensionId);
      if (!dim) {
        try {
          dim = world.getDimension(b.dimensionId);
          dimCache.set(b.dimensionId, dim);
        } catch {
          continue;
        }
      }
      try {
        dim.spawnParticle(PARTICLE_IDS.TRION_CUBE, b.location);
      } catch {
        // 無視
      }
    }
  }

  static getActiveBeacons(
    dimensionId: string
  ): ReadonlyArray<{ ownerId: string; location: Vector3 }> {
    return this.beacons.filter((b) => b.dimensionId === dimensionId);
  }

  static resetPlayerState(player: Player): void {
    this.clearPlayer(player.id);
  }

  static clearPlayer(playerId: string): void {
    this.cooldowns.delete(playerId);
    for (let i = this.beacons.length - 1; i >= 0; i--) {
      if (this.beacons[i].ownerId === playerId) {
        this.beacons.splice(i, 1);
      }
    }
  }

  static clearAll(): void {
    this.beacons.length = 0;
    this.cooldowns.clear();
  }
}
