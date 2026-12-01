import { Entity, Player, Vector3, world } from "@minecraft/server";
import {
  ENTITY_PROPERTIES,
  MARKED_TAG,
  RADAR_CONFIG,
  STEALTH_TAG,
} from "../config/constants";
import { VectorMath } from "../utils/VectorMath";

export interface RadarReading {
  display: string;
  nearestDistance: number | null;
  detectedCount: number;
}

export interface RadarScanContext {
  allPlayers: ReadonlyArray<Player>;
  neighborsByDim: Map<string, ReadonlyArray<Entity>>;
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

/**
 * ボーダー規格の相対方位レーダー。
 * プレイヤーの視線方向を中央（+）として、周囲の非バッグワーム反応を可視化する。
 */
export class RadarSystem {
  private static readonly beaconProviders: RadarBeaconProvider[] = [];
  private static allyChecker: RadarAllyChecker | null = null;

  static registerBeaconProvider(provider: RadarBeaconProvider): void {
    this.beaconProviders.push(provider);
  }

  static registerAllyChecker(checker: RadarAllyChecker | null): void {
    this.allyChecker = checker;
  }

  static scan(observer: Player, ctx?: RadarScanContext): RadarReading {
    const viewDir = observer.getViewDirection();
    const forwardXZ = VectorMath.normalize({ x: viewDir.x, y: 0, z: viewDir.z });
    const rightXZ = { x: -forwardXZ.z, y: 0, z: forwardXZ.x };

    const slots = new Array<string>(RADAR_CONFIG.COMPASS_SLOTS).fill("§8.");
    const centerIndex = Math.floor(RADAR_CONFIG.COMPASS_SLOTS / 2);
    slots[centerIndex] = "§b+";

    let nearestDistance: number | null = null;
    let detectedCount = 0;
    const rangeSq = RADAR_CONFIG.RANGE_BLOCKS * RADAR_CONFIG.RANGE_BLOCKS;
    const dimId = observer.dimension.id;

    const allPlayers = ctx?.allPlayers ?? world.getAllPlayers();
    for (const target of allPlayers) {
      if (target.id === observer.id || !target.isValid) continue;
      if (target.dimension.id !== dimId) continue;

      const delta = VectorMath.sub(target.location, observer.location);
      const distSq = VectorMath.lengthSq(delta);
      if (distSq > rangeSq) continue;

      let stealth = ctx?.playerStealthCache?.get(target.id);
      if (!stealth) {
        let marked = false;
        let hidden = false;
        try {
          marked = target.hasTag(MARKED_TAG);
          if (!marked) {
            hidden =
              target.hasTag(STEALTH_TAG) ||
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

    // トリオン兵（ネイバー）のトリオン反応も戦術レーダーに投影（ディメンション単位で検索結果を共有）
    try {
      let neighbors = ctx?.neighborsByDim.get(dimId);
      if (!neighbors) {
        neighbors = observer.dimension.getEntities({
          families: ["neighbor"],
        });
        ctx?.neighborsByDim.set(dimId, neighbors);
      }
      for (const enemy of neighbors) {
        if (!enemy.isValid) continue;
        const delta = VectorMath.sub(enemy.location, observer.location);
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
      const delta = VectorMath.sub(beacon.location, observer.location);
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
