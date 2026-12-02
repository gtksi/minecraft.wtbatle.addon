import { type Player, Vector3, system, world } from "@minecraft/server";
import {
  ENTITY_PROPERTIES,
  RADAR_CONFIG,
  STEALTH_TAG,
} from "../config/constants";
import { CombatResolver } from "./CombatResolver";
import { VectorMath } from "../utils/VectorMath";

export interface RadarReading {
  display: string;
  nearestDistance: number | null;
  detectedCount: number;
}

export interface RadarScanContext {
  allPlayers: ReadonlyArray<Player>;
  neighborsByDim: Map<string, ReadonlyArray<Vector3>>;
  playerLocations?: Map<string, Vector3>;
  playerStealthCache?: Map<string, { marked: boolean; hidden: boolean }>;
  beaconsByDim?: Map<string, ReadonlyArray<RadarBeaconEntry>>;
}

export interface RadarBeaconEntry {
  ownerId: string;
  location: Vector3;
}

export type RadarBeaconProvider = (
  dimensionId: string
) => ReadonlyArray<RadarBeaconEntry>;

export type RadarAllyChecker = (observer: Player, target: Player) => boolean;
export type RadarStealthChecker = (target: Player) => boolean;
export type RadarNeighborPresenceChecker = () => boolean;

interface DimNeighborCacheEntry {
  expiresAtTick: number;
  center: Vector3;
  radius: number;
  coords: ReadonlyArray<Vector3>;
}

/**
 * ボーダー規格の相対方位レーダー。
 * プレイヤーの視線方向を中央（+）として、周囲の非バッグワーム反応を可視化する。
 */
export class RadarSystem {
  private static readonly beaconProviders: RadarBeaconProvider[] = [];
  private static readonly dimNeighborCache = new Map<string, DimNeighborCacheEntry>();
  private static allyChecker: RadarAllyChecker | null = null;
  private static stealthChecker: RadarStealthChecker | null = null;
  private static neighborPresenceChecker: RadarNeighborPresenceChecker | null = null;

  static registerBeaconProvider(provider: RadarBeaconProvider): void {
    this.beaconProviders.push(provider);
  }

  static registerAllyChecker(checker: RadarAllyChecker | null): void {
    this.allyChecker = checker;
  }

  static registerStealthChecker(checker: RadarStealthChecker | null): void {
    this.stealthChecker = checker;
  }

  static registerNeighborPresenceChecker(
    checker: RadarNeighborPresenceChecker | null
  ): void {
    this.neighborPresenceChecker = checker;
  }

  private static getPlayerLoc(player: Player, ctx?: RadarScanContext): Vector3 {
    const cached = ctx?.playerLocations?.get(player.id);
    if (cached) return cached;
    const loc = { ...player.location };
    ctx?.playerLocations?.set(player.id, loc);
    return loc;
  }

  static scan(observer: Player, ctx?: RadarScanContext): RadarReading {
    const viewDir = observer.getViewDirection();
    const forwardXZ = VectorMath.normalize({ x: viewDir.x, y: 0, z: viewDir.z });
    const rightXZ = { x: -forwardXZ.z, y: 0, z: forwardXZ.x };
    const obsLoc = this.getPlayerLoc(observer, ctx);

    const slots = new Array<string>(RADAR_CONFIG.COMPASS_SLOTS).fill("§8.");
    const centerIndex = Math.floor(RADAR_CONFIG.COMPASS_SLOTS / 2);
    slots[centerIndex] = "§b+";

    let nearestDistance: number | null = null;
    let detectedCount = 0;
    const rangeSq = RADAR_CONFIG.RANGE_BLOCKS * RADAR_CONFIG.RANGE_BLOCKS;
    const dimId = observer.dimension.id;

    const allPlayers = ctx?.allPlayers ?? world.getAllPlayers();
    const sameDimPlayerLocs: Vector3[] = [obsLoc];
    for (const target of allPlayers) {
      if (target.id === observer.id || !target.isValid) continue;
      if (target.dimension.id !== dimId) continue;

      const targetLoc = this.getPlayerLoc(target, ctx);
      sameDimPlayerLocs.push(targetLoc);

      const delta = VectorMath.sub(targetLoc, obsLoc);
      const distSq = VectorMath.lengthSq(delta);
      if (distSq > rangeSq) continue;

      let stealth = ctx?.playerStealthCache?.get(target.id);
      if (!stealth) {
        let marked = false;
        let hidden = false;
        try {
          marked = CombatResolver.isTargetMarked(target.id);
          if (!marked) {
            hidden = this.stealthChecker
              ? this.stealthChecker(target)
              : target.hasTag(STEALTH_TAG) ||
                target.getProperty(ENTITY_PROPERTIES.IS_BAGWORM_ACTIVE) === true;
          }
        } catch {
          // 未定義時は通常探知
        }
        stealth = { marked, hidden };
        ctx?.playerStealthCache?.set(target.id, stealth);
      }

      if (!stealth.marked && stealth.hidden) {
        continue;
      }

      const dist = Math.sqrt(distSq);
      detectedCount++;
      if (nearestDistance === null || dist < nearestDistance) {
        nearestDistance = dist;
      }

      const dirXZ = VectorMath.normalize({ x: delta.x, y: 0, z: delta.z });
      const forwardDot = VectorMath.dot(forwardXZ, dirXZ);
      const rightDot = VectorMath.dot(rightXZ, dirXZ);

      const angle = Math.atan2(rightDot, forwardDot);
      const normalized = (angle / Math.PI) * centerIndex;
      const slotIndex = Math.max(
        0,
        Math.min(RADAR_CONFIG.COMPASS_SLOTS - 1, Math.round(centerIndex + normalized))
      );

      const isAlly = this.allyChecker ? this.allyChecker(observer, target) : false;
      const marker = stealth.marked
        ? "§d*"
        : isAlly
          ? "§a*"
          : dist <= RADAR_CONFIG.CLOSE_WARNING_BLOCKS
            ? "§c!"
            : "§e*";
      if (!isAlly || slots[slotIndex] !== "§c!") {
        slots[slotIndex] = marker;
      }
    }

    // トリオン兵（ネイバー）のトリオン反応も戦術レーダーに投影（低頻度TTL＆距離制限＆座標スナップショット共有）
    try {
      const nowTick = system.currentTick;
      let neighborCoords = ctx?.neighborsByDim.get(dimId);
      if (!neighborCoords) {
        const cachedDim = this.dimNeighborCache.get(dimId);
        if (
          cachedDim &&
          nowTick < cachedDim.expiresAtTick &&
          VectorMath.distance(obsLoc, cachedDim.center) + RADAR_CONFIG.RANGE_BLOCKS <=
            cachedDim.radius + 8
        ) {
          neighborCoords = cachedDim.coords;
          ctx?.neighborsByDim.set(dimId, neighborCoords);
        }
      }

      if (!neighborCoords) {
        let queryCenter = obsLoc;
        let queryRadius = RADAR_CONFIG.RANGE_BLOCKS;
        let canShareAcrossDim = Boolean(ctx);

        if (ctx && sameDimPlayerLocs.length > 1) {
          let minX = sameDimPlayerLocs[0].x;
          let maxX = minX;
          let minY = sameDimPlayerLocs[0].y;
          let maxY = minY;
          let minZ = sameDimPlayerLocs[0].z;
          let maxZ = minZ;
          for (let i = 1; i < sameDimPlayerLocs.length; i++) {
            const p = sameDimPlayerLocs[i];
            if (p.x < minX) minX = p.x;
            if (p.x > maxX) maxX = p.x;
            if (p.y < minY) minY = p.y;
            if (p.y > maxY) maxY = p.y;
            if (p.z < minZ) minZ = p.z;
            if (p.z > maxZ) maxZ = p.z;
          }
          const center: Vector3 = {
            x: (minX + maxX) * 0.5,
            y: (minY + maxY) * 0.5,
            z: (minZ + maxZ) * 0.5,
          };
          let maxSpreadSq = 0;
          for (const p of sameDimPlayerLocs) {
            const dSq = VectorMath.lengthSq(VectorMath.sub(p, center));
            if (dSq > maxSpreadSq) maxSpreadSq = dSq;
          }
          const spreadRadius = Math.sqrt(maxSpreadSq);
          if (spreadRadius <= RADAR_CONFIG.RANGE_BLOCKS * 1.5) {
            queryCenter = center;
            queryRadius = spreadRadius + RADAR_CONFIG.RANGE_BLOCKS;
          } else {
            canShareAcrossDim = false;
          }
        }

        const entities = observer.dimension.getEntities({
          families: ["neighbor"],
          location: queryCenter,
          maxDistance: queryRadius,
        });
        const snapshots: Vector3[] = [];
        for (const e of entities) {
          if (e.isValid) {
            snapshots.push({ ...e.location });
          }
        }
        neighborCoords = snapshots;
        if (canShareAcrossDim) {
          ctx?.neighborsByDim.set(dimId, neighborCoords);
          const hasActiveThreat = this.neighborPresenceChecker
            ? this.neighborPresenceChecker()
            : true;
          const ttlTicks = hasActiveThreat ? 10 : 20;
          this.dimNeighborCache.set(dimId, {
            expiresAtTick: nowTick + ttlTicks,
            center: queryCenter,
            radius: queryRadius,
            coords: neighborCoords,
          });
        }
      }

      for (const enemyLoc of neighborCoords) {
        const delta = VectorMath.sub(enemyLoc, obsLoc);
        const distSq = VectorMath.lengthSq(delta);
        if (distSq > rangeSq) continue;

        const dist = Math.sqrt(distSq);
        detectedCount++;
        if (nearestDistance === null || dist < nearestDistance) {
          nearestDistance = dist;
        }

        const dirXZ = VectorMath.normalize({ x: delta.x, y: 0, z: delta.z });
        const forwardDot = VectorMath.dot(forwardXZ, dirXZ);
        const rightDot = VectorMath.dot(rightXZ, dirXZ);

        const angle = Math.atan2(rightDot, forwardDot);
        const normalized = (angle / Math.PI) * centerIndex;
        const slotIndex = Math.max(
          0,
          Math.min(RADAR_CONFIG.COMPASS_SLOTS - 1, Math.round(centerIndex + normalized))
        );

        const marker = dist <= RADAR_CONFIG.CLOSE_WARNING_BLOCKS ? "§c!" : "§6^";
        if (slots[slotIndex] !== "§c!") {
          slots[slotIndex] = marker;
        }
      }
    } catch {
      // チャンク未読込時はスキップ
    }

    // ダミービーコン（偽装レーダー反応：設置者本人以外のレーダーに敵プレイヤー同様に投影）
    let beacons = ctx?.beaconsByDim?.get(dimId);
    if (!beacons) {
      const collected: RadarBeaconEntry[] = [];
      for (const provider of this.beaconProviders) {
        try {
          for (const entry of provider(dimId)) {
            collected.push(entry);
          }
        } catch {
          // 個別プロバイダ失敗は無視
        }
      }
      beacons = collected;
      ctx?.beaconsByDim?.set(dimId, beacons);
    }

    for (const beacon of beacons) {
      if (beacon.ownerId === observer.id) continue;
      const delta = VectorMath.sub(beacon.location, obsLoc);
      const distSq = VectorMath.lengthSq(delta);
      if (distSq > rangeSq) continue;

      const dist = Math.sqrt(distSq);
      detectedCount++;
      if (nearestDistance === null || dist < nearestDistance) {
        nearestDistance = dist;
      }

      const dirXZ = VectorMath.normalize({ x: delta.x, y: 0, z: delta.z });
      const angle = Math.atan2(
        VectorMath.dot(rightXZ, dirXZ),
        VectorMath.dot(forwardXZ, dirXZ)
      );
      const slotIndex = Math.max(
        0,
        Math.min(
          RADAR_CONFIG.COMPASS_SLOTS - 1,
          Math.round(centerIndex + (angle / Math.PI) * centerIndex)
        )
      );
      const marker = dist <= RADAR_CONFIG.CLOSE_WARNING_BLOCKS ? "§c!" : "§e*";
      if (slots[slotIndex] !== "§c!") {
        slots[slotIndex] = marker;
      }
    }

    const distText =
      nearestDistance !== null
        ? nearestDistance <= RADAR_CONFIG.CLOSE_WARNING_BLOCKS
          ? ` §c${Math.round(nearestDistance)}m`
          : ` §f${Math.round(nearestDistance)}m`
        : " §8--m";

    return {
      display: `§7RDR §8[${slots.join("")}§8]${distText}`,
      nearestDistance,
      detectedCount,
    };
  }
}
