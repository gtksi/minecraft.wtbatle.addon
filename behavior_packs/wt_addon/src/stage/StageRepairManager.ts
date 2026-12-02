import {
  Dimension,
  Player,
  StructureSaveMode,
  Vector3,
  world,
} from "@minecraft/server";
import {
  DYNAMIC_PROPERTIES,
  STAGE_REPAIR_CONFIG,
} from "../config/constants";
import { BailoutSystem } from "../core/BailoutSystem";
import {
  SegmentInfo,
  buildStageSegments,
  computeBlocksBounds,
  findIntersectingSegmentIds,
  isInsideStageBounds,
} from "../utils/StageMath";

export interface StageMeta {
  dimensionId: string;
  min: Vector3;
  max: Vector3;
  segments: SegmentInfo[];
}

export interface StageStatus {
  hasSnapshot: boolean;
  isRepairing: boolean;
  segmentCount: number;
  dirtyCount: number;
  progressIndex: number;
  progressTotal: number;
  bounds: { min: Vector3; max: Vector3; dimensionId: string } | null;
}

export interface CaptureResult {
  ok: boolean;
  segmentCount: number;
  failedCount: number;
  min: Vector3;
  max: Vector3;
}

function normalizeDimensionId(dimId: string): string {
  return dimId.replace(/^minecraft:/, "");
}

function isSameDimension(a: string, b: string): boolean {
  return normalizeDimensionId(a) === normalizeDimensionId(b);
}

/**
 * 仮想戦闘空間（市街地ステージ）の区画分割スナップショット管理・破損追跡・段階的自動修復システム。
 * 6層ルールに従い、定期ティックは main.ts の単一統合ループから tick() で駆動する。
 */
export class StageRepairManager {
  private static metaLoaded = false;
  private static cachedMeta: StageMeta | null = null;
  private static readonly dirtySegmentIds = new Set<string>();

  private static isRepairing = false;
  private static repairQueue: SegmentInfo[] = [];
  private static repairIndex = 0;
  private static repairFailedCount = 0;
  private static repairDimensionId = "overworld";
  private static lastPlaceTick = -999;
  private static onRepairComplete: (() => void) | undefined;
  private static readonly preRepairHandlers: Array<() => void> = [];
  private static readonly repairBlockCheckers: Array<() => string | null> = [];

  static registerPreRepairHandler(handler: () => void): void {
    this.preRepairHandlers.push(handler);
  }

  static registerRepairBlockChecker(checker: () => string | null): void {
    this.repairBlockCheckers.push(checker);
  }

  static hasSnapshot(): boolean {
    return this.getMeta() !== null;
  }

  static isBusy(): boolean {
    return this.isRepairing;
  }

  static getDirtyCount(): number {
    return this.dirtySegmentIds.size;
  }

  static getStatus(): StageStatus {
    const meta = this.getMeta();
    return {
      hasSnapshot: meta !== null,
      isRepairing: this.isRepairing,
      segmentCount: meta ? meta.segments.length : 0,
      dirtyCount: this.dirtySegmentIds.size,
      progressIndex: this.repairIndex,
      progressTotal: this.repairQueue.length,
      bounds: meta
        ? {
            min: { ...meta.min },
            max: { ...meta.max },
            dimensionId: meta.dimensionId,
          }
        : null,
    };
  }

  /**
   * ステージ範囲を 32×64×32 区画へ自動分割し、StructureSaveMode.World で永続保存する
   */
  static captureStage(
    dimension: Dimension,
    cornerA: Vector3,
    cornerB: Vector3
  ): CaptureResult {
    const built = buildStageSegments(
      cornerA,
      cornerB,
      STAGE_REPAIR_CONFIG.SEG_SIZE_XZ,
      STAGE_REPAIR_CONFIG.SEG_SIZE_Y,
      STAGE_REPAIR_CONFIG.STRUCTURE_PREFIX
    );

    if (this.isRepairing) {
      world.sendMessage(
        "§e[STAGE] §f現在ステージ修復を実行中のため、新規スナップショット保存はできません。"
      );
      return {
        ok: false,
        segmentCount: 0,
        failedCount: built.segments.length,
        min: built.min,
        max: built.max,
      };
    }

    // 既存スナップショットの削除（上書きエラー防止）
    const oldMeta = this.getMeta();
    if (oldMeta) {
      for (const seg of oldMeta.segments) {
        try {
          world.structureManager.delete(seg.id);
        } catch {
          // 未存在時は無視
        }
      }
    }

    const savedSegments: SegmentInfo[] = [];
    let failedCount = 0;

    for (const seg of built.segments) {
      try {
        world.structureManager.delete(seg.id);
      } catch {
        // 未存在時は無視
      }

      try {
        world.structureManager.createFromWorld(
          seg.id,
          dimension,
          seg.origin,
          seg.max,
          {
            saveMode: StructureSaveMode.World,
            includeBlocks: true,
            includeEntities: false,
          }
        );
        savedSegments.push(seg);
      } catch (err) {
        failedCount++;
        console.warn(
          `[StageRepairManager] Failed to capture segment ${seg.id}: ${String(err)}`
        );
      }
    }

    if (savedSegments.length === 0) {
      this.cachedMeta = null;
      this.dirtySegmentIds.clear();
      try {
        world.setDynamicProperty(DYNAMIC_PROPERTIES.STAGE_REPAIR_META, undefined);
      } catch {
        // 無視
      }
      world.sendMessage(
        "§c[STAGE] §fスナップショット保存に失敗しました（対象範囲のチャンクが読み込まれているか確認してください）。"
      );
      return {
        ok: false,
        segmentCount: 0,
        failedCount,
        min: built.min,
        max: built.max,
      };
    }

    const meta: StageMeta = {
      dimensionId: dimension.id,
      min: built.min,
      max: built.max,
      segments: savedSegments,
    };
    this.cachedMeta = meta;
    this.metaLoaded = true;
    world.setDynamicProperty(
      DYNAMIC_PROPERTIES.STAGE_REPAIR_META,
      JSON.stringify(meta)
    );
    this.dirtySegmentIds.clear();

    const warnNote =
      failedCount > 0
        ? ` §e(未ロード等により ${failedCount} 区画スキップ)`
        : "";
    world.sendMessage(
      `§a[STAGE] §fステージのスナップショットを保存しました（全 ${savedSegments.length} 区画 / (${built.min.x},${built.min.y},${built.min.z})〜(${built.max.x},${built.max.y},${built.max.z})）${warnNote}`
    );

    return {
      ok: true,
      segmentCount: savedSegments.length,
      failedCount,
      min: built.min,
      max: built.max,
    };
  }

  /**
   * 爆発・ブロック破壊の単一座標と半径から交差区画を Dirty 記録する
   */
  static markDirtyAt(
    location: Vector3,
    radius: number = STAGE_REPAIR_CONFIG.DEFAULT_DIRTY_RADIUS,
    dimensionId?: string
  ): void {
    const meta = this.getMeta();
    if (!meta) return;
    if (dimensionId && !isSameDimension(dimensionId, meta.dimensionId)) return;

    const r = Math.max(0, radius);
    const boxMin: Vector3 = {
      x: Math.floor(location.x - r),
      y: Math.floor(location.y - r),
      z: Math.floor(location.z - r),
    };
    const boxMax: Vector3 = {
      x: Math.floor(location.x + r),
      y: Math.floor(location.y + r),
      z: Math.floor(location.z + r),
    };
    const hits = findIntersectingSegmentIds(meta.segments, boxMin, boxMax);
    for (const id of hits) {
      this.dirtySegmentIds.add(id);
    }
  }

  /**
   * ExplosionAfterEvent.getImpactedBlocks() などのブロック集合から Dirty 区画を一括記録する
   */
  static markDirtyBlocks(
    dimensionId: string,
    blocks: ReadonlyArray<Vector3>
  ): void {
    if (blocks.length === 0) return;
    const meta = this.getMeta();
    if (!meta || !isSameDimension(dimensionId, meta.dimensionId)) return;

    const bounds = computeBlocksBounds(blocks);
    if (!bounds) return;

    const hits = findIntersectingSegmentIds(
      meta.segments,
      bounds.min,
      bounds.max
    );
    for (const id of hits) {
      this.dirtySegmentIds.add(id);
    }
  }

  /**
   * 試合・シミュレーション終了時の自動修復。スナップショット未登録のワールドでは無言でスキップする。
   */
  static repairAfterMatch(onComplete?: () => void): boolean {
    if (!this.hasSnapshot()) {
      onComplete?.();
      return false;
    }
    if (this.isRepairing) {
      return false;
    }
    return this.repairStage(false, onComplete, true);
  }

  /**
   * 段階修復を開始する（forceAll=true で全区画、false で Dirty 区画のみ）
   */
  static repairStage(
    forceAll = false,
    onComplete?: () => void,
    quietIfClean = false
  ): boolean {
    if (this.isRepairing) {
      world.sendMessage("§e[STAGE] §f現在ステージ修復を実行中です。");
      return false;
    }

    for (const checker of this.repairBlockCheckers) {
      try {
        const blockedReason = checker();
        if (blockedReason) {
          if (!quietIfClean) {
            world.sendMessage(blockedReason);
          }
          return false;
        }
      } catch {
        // 個別チェッカーエラーは無視
      }
    }

    const meta = this.getMeta();
    if (!meta) {
      world.sendMessage(
        "§c[STAGE] §fスナップショットが未登録です。先に §e/scriptevent wt:capture_stage§f または端末のHQツールから登録してください。"
      );
      return false;
    }

    for (const handler of this.preRepairHandlers) {
      try {
        handler();
      } catch {
        // 個別ハンドラ失敗は修復進行を止めない
      }
    }

    const targets = forceAll
      ? [...meta.segments]
      : meta.segments.filter((s) => this.dirtySegmentIds.has(s.id));

    let dim: Dimension;
    try {
      dim = world.getDimension(meta.dimensionId);
    } catch {
      world.sendMessage(
        `§c[STAGE] §f修復対象ディメンション (${meta.dimensionId}) を取得できません。`
      );
      return false;
    }

    if (targets.length === 0) {
      this.cleanupStageEntities(dim, meta);
      if (!quietIfClean) {
        world.sendMessage("§b[STAGE] §f修復が必要な破損区画はありません。");
      }
      onComplete?.();
      return false;
    }

    // 1. ステージ内プレイヤーの本部退避（復元ブロックへの埋まり窒息防止）
    this.evacuatePlayersToHq(meta);

    // 2. 残留アイテム・残存トリオン兵・ボス・デコイの一括掃除
    this.cleanupStageEntities(dim, meta);

    // 3. main.ts 20Hz統合ループ内の 4tick 間引き配置を予約
    this.isRepairing = true;
    this.repairQueue = targets;
    this.repairIndex = 0;
    this.repairFailedCount = 0;
    this.repairDimensionId = meta.dimensionId;
    this.lastPlaceTick = -STAGE_REPAIR_CONFIG.PLACE_INTERVAL_TICKS;
    this.onRepairComplete = onComplete;

    world.sendMessage(
      `§b[STAGE] §f${forceAll ? "全区画の強制" : "破損区画の自動"}修復を開始します（対象: §e${targets.length}§f/${meta.segments.length} 区画）...`
    );
    return true;
  }

  /**
   * 20Hz統合ループから毎ティック呼ばれる（修復中のみ 4 ticks ごとに 1 区画配置）
   */
  static tick(currentTick: number, cachedPlayers?: ReadonlyArray<Player>): void {
    if (!this.isRepairing) return;
    if (
      currentTick - this.lastPlaceTick <
      STAGE_REPAIR_CONFIG.PLACE_INTERVAL_TICKS
    ) {
      return;
    }
    this.lastPlaceTick = currentTick;

    if (this.repairIndex >= this.repairQueue.length) {
      this.finishRepair();
      return;
    }

    let dim: Dimension;
    try {
      dim = world.getDimension(this.repairDimensionId);
    } catch {
      this.finishRepair();
      return;
    }

    const seg = this.repairQueue[this.repairIndex];
    this.repairIndex++;

    try {
      world.structureManager.place(seg.id, dim, seg.origin, {
        includeBlocks: true,
        includeEntities: false,
      });
      this.dirtySegmentIds.delete(seg.id);
    } catch (err) {
      this.repairFailedCount++;
      console.warn(
        `[StageRepairManager] Failed to place segment ${seg.id}: ${String(err)}`
      );
    }

    const total = this.repairQueue.length;
    const pct = total > 0 ? Math.floor((this.repairIndex / total) * 100) : 100;
    for (const p of cachedPlayers ?? world.getAllPlayers()) {
      if (!p.isValid) continue;
      try {
        p.onScreenDisplay.setActionBar(
          `§b[STAGE] ステージ修復中... ${this.repairIndex}/${total} (${pct}%)`
        );
      } catch {
        // 無視
      }
    }

    if (this.repairIndex >= this.repairQueue.length) {
      this.finishRepair();
    }
  }

  private static finishRepair(): void {
    const total = this.repairQueue.length;
    const failed = this.repairFailedCount;
    const succeeded = Math.max(0, total - failed);
    const cb = this.onRepairComplete;
    this.isRepairing = false;
    this.repairQueue = [];
    this.repairIndex = 0;
    this.repairFailedCount = 0;
    this.onRepairComplete = undefined;

    if (failed > 0) {
      world.sendMessage(
        `§e[STAGE] §fステージ修復終了（${succeeded}/${total} 区画を復元、§c失敗 ${failed} 区画§f — 未ロードチャンクを確認してください）。`
      );
    } else {
      world.sendMessage(
        `§a[STAGE] §fステージ修復完了（${total} 区画を原状回復）。`
      );
    }
    cb?.();
  }

  private static evacuatePlayersToHq(meta: StageMeta): void {
    const hq = BailoutSystem.getHqLocation();
    let overworld: Dimension | undefined;
    try {
      overworld = world.getDimension("overworld");
    } catch {
      overworld = undefined;
    }

    for (const player of world.getAllPlayers()) {
      if (!player.isValid || BailoutSystem.isBailingOut(player.id)) continue;
      if (!isSameDimension(player.dimension.id, meta.dimensionId)) continue;
      if (
        !isInsideStageBounds(
          player.location,
          meta.min,
          meta.max,
          STAGE_REPAIR_CONFIG.EVACUATE_MARGIN
        )
      ) {
        continue;
      }

      try {
        player.teleport(
          { x: hq.x, y: hq.y + 0.2, z: hq.z },
          overworld ? { dimension: overworld } : undefined
        );
      } catch {
        // 無視
      }
    }
  }

  private static cleanupStageEntities(dim: Dimension, meta: StageMeta): void {
    const center: Vector3 = {
      x: (meta.min.x + meta.max.x) / 2,
      y: (meta.min.y + meta.max.y) / 2,
      z: (meta.min.z + meta.max.z) / 2,
    };
    const maxRadius =
      Math.hypot(meta.max.x - meta.min.x, meta.max.z - meta.min.z) / 2 +
      STAGE_REPAIR_CONFIG.CLEANUP_PADDING;

    try {
      for (const item of dim.getEntities({
        type: "minecraft:item",
        location: center,
        maxDistance: maxRadius,
      })) {
        try {
          item.remove();
        } catch {
          // 無視
        }
      }
    } catch {
      // 未ロード時は無視
    }

    for (const family of ["trion_soldier", "neighbor", "wt_decoy"]) {
      try {
        for (const mob of dim.getEntities({
          families: [family],
          location: center,
          maxDistance: maxRadius,
        })) {
          try {
            mob.remove();
          } catch {
            // 無視
          }
        }
      } catch {
        // 未ロード時は無視
      }
    }
  }

  private static getMeta(): StageMeta | null {
    if (this.metaLoaded) {
      return this.cachedMeta;
    }
    this.metaLoaded = true;
    const raw = world.getDynamicProperty(DYNAMIC_PROPERTIES.STAGE_REPAIR_META);
    if (typeof raw !== "string") {
      this.cachedMeta = null;
      return null;
    }
    try {
      const parsed = JSON.parse(raw) as StageMeta;
      if (
        parsed &&
        typeof parsed.dimensionId === "string" &&
        parsed.min &&
        parsed.max &&
        Array.isArray(parsed.segments)
      ) {
        this.cachedMeta = parsed;
      } else {
        this.cachedMeta = null;
      }
    } catch {
      this.cachedMeta = null;
    }
    return this.cachedMeta;
  }
}
