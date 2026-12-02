import {
  BlockVolume,
  Dimension,
  Player,
  Vector3,
  system,
  world,
} from "@minecraft/server";
import {
  DYNAMIC_PROPERTIES,
  STAGE_BUILDER_CONFIG,
  STAGE_ENVIRONMENTS,
  STAGE_PRESETS,
  type EnvironmentId,
  type StageCellSpec,
  type StagePresetDef,
  type StagePresetId,
} from "../config/constants";
import { BailoutSystem } from "../core/BailoutSystem";
import {
  computeArenaGateLocations,
  computeFillChunks,
  computePresetDropLocation,
  computeSkyHqLocation,
  isInsideStageBounds,
  pickRandomStageAndEnv,
  resolveInitialArenaBaseY,
} from "../utils/StageMath";
import { StageRepairManager } from "./StageRepairManager";

export {
  STAGE_ENVIRONMENTS,
  STAGE_PRESETS,
  type EnvironmentId,
  type StagePresetDef,
  type StagePresetId,
};

interface StageBuilderPersistedState {
  presetId: StagePresetId;
  envId: EnvironmentId;
  baseY: number;
  hasBuilt: boolean;
}

/**
 * 128×128 仮想戦闘アリーナ（4×4＝16区画プリセット4種・環境条件3種）の非同期ジェネレーター。
 * system.runJob + 32×16×32 分割 fillBlocks によりサーバーフリーズを防ぎつつ、完了後に修復スナップショットを更新する。
 */
export class StageBuilder {
  private static isBuilding = false;
  private static stateLoaded = false;
  private static cachedState: StageBuilderPersistedState = {
    presetId: "city_a",
    envId: "day",
    baseY: STAGE_BUILDER_CONFIG.DEFAULT_BASE_Y,
    hasBuilt: false,
  };
  private static readonly preBuildHandlers: Array<() => void> = [];

  static registerPreBuildHandler(handler: () => void): void {
    this.preBuildHandlers.push(handler);
  }

  static isBusy(): boolean {
    return this.isBuilding;
  }

  static hasBuiltArena(): boolean {
    return this.ensureStateLoaded().hasBuilt;
  }

  static getCurrentPresetId(): StagePresetId {
    return this.ensureStateLoaded().presetId;
  }

  static getCurrentEnvId(): EnvironmentId {
    return this.ensureStateLoaded().envId;
  }

  static getCurrentBaseY(): number {
    return this.ensureStateLoaded().baseY;
  }

  static resolveBaseYForPlayer(player?: Player): number {
    const state = this.ensureStateLoaded();
    if (state.hasBuilt) {
      return state.baseY;
    }
    return resolveInitialArenaBaseY(
      player?.isValid ? player.location.y : undefined,
      STAGE_BUILDER_CONFIG.DEFAULT_BASE_Y,
      STAGE_BUILDER_CONFIG.MIN_BASE_Y,
      STAGE_BUILDER_CONFIG.MAX_BASE_Y
    );
  }

  static getGateLocations(baseY: number = this.getCurrentBaseY()): Vector3[] {
    const preset = STAGE_PRESETS[this.getCurrentPresetId()];
    return computeArenaGateLocations(
      preset.gateCells,
      baseY,
      STAGE_BUILDER_CONFIG.HALF_SIZE,
      STAGE_BUILDER_CONFIG.SEG_SIZE
    );
  }

  static getArenaDropLocation(
    presetId: StagePresetId = this.getCurrentPresetId(),
    baseY: number = this.getCurrentBaseY()
  ): Vector3 {
    const preset = STAGE_PRESETS[presetId] ?? STAGE_PRESETS.city_a;
    return computePresetDropLocation(preset.dropOffset, baseY);
  }

  static getSkyHqLocation(baseY: number = this.getCurrentBaseY()): Vector3 {
    return computeSkyHqLocation(baseY, STAGE_BUILDER_CONFIG.HQ_SPAWN_OFFSET_Y);
  }

  static teleportToArena(player: Player): boolean {
    if (!player.isValid) return false;
    if (BailoutSystem.isBailingOut(player.id)) {
      player.sendMessage("§c[ERROR] §fベイルアウト処理中は戦場へ転送できません。");
      player.playSound("note.bass");
      return false;
    }
    if (this.isBuilding) {
      player.sendMessage(
        "§e[BUILDER] §fステージ生成が進行中です。完了後に降下してください。"
      );
      player.playSound("note.bass");
      return false;
    }
    if (!this.hasBuiltArena()) {
      player.sendMessage(
        "§e[BUILDER] §fアリーナがまだ生成されていません。先にステージを選択して生成してください。"
      );
      player.playSound("note.bass");
      return false;
    }

    const preset = STAGE_PRESETS[this.getCurrentPresetId()] ?? STAGE_PRESETS.city_a;
    const dropPos = this.getArenaDropLocation(preset.id);
    const overworld =
      player.dimension.id.replace(/^minecraft:/, "") === "overworld"
        ? player.dimension
        : world.getDimension("overworld");

    try {
      player.teleport(dropPos, { dimension: overworld });
      this.syncEnvironmentForPlayer(player);
      player.playSound("mob.endermen.portal", { pitch: 1.15, volume: 0.7 });
      player.sendMessage(
        `§b[DROP] §f戦場「${preset.label}」ドロップ地点 (${Math.round(dropPos.x)}, ${Math.round(dropPos.y)}, ${Math.round(dropPos.z)}) へ降下しました！\n§7推奨トリガー: §e${preset.recommendedTriggers}`
      );
      return true;
    } catch {
      player.sendMessage(
        "§c[ERROR] §fドロップ先のチャンクが未ロードのため転送できませんでした。"
      );
      player.playSound("note.bass");
      return false;
    }
  }

  static teleportToSkyHq(player: Player): boolean {
    if (!player.isValid) return false;
    if (BailoutSystem.isBailingOut(player.id)) {
      player.sendMessage("§c[ERROR] §fベイルアウト処理中は移動できません。");
      player.playSound("note.bass");
      return false;
    }
    if (this.isBuilding) {
      player.sendMessage(
        "§e[BUILDER] §fステージ生成が進行中です。完了後に移動してください。"
      );
      player.playSound("note.bass");
      return false;
    }
    if (!this.hasBuiltArena()) {
      player.sendMessage(
        "§e[BUILDER] §f上空HQはまだ生成されていません。先にステージを選択して生成してください。"
      );
      player.playSound("note.bass");
      return false;
    }

    const hqPos = this.getSkyHqLocation();
    const overworld =
      player.dimension.id.replace(/^minecraft:/, "") === "overworld"
        ? player.dimension
        : world.getDimension("overworld");

    try {
      player.teleport(hqPos, { dimension: overworld });
      player.playSound("mob.endermen.portal", { pitch: 0.9, volume: 0.65 });
      player.sendMessage(
        `§b[SKY HQ] §f上空司令室 (${hqPos.x}, ${hqPos.y}, ${hqPos.z}) へ帰投しました。`
      );
      return true;
    } catch {
      player.sendMessage(
        "§c[ERROR] §f上空HQのチャンクが未ロードのため移動できませんでした。"
      );
      player.playSound("note.bass");
      return false;
    }
  }

  static buildRandomArena(
    dimension: Dimension,
    baseY: number = this.getCurrentBaseY(),
    autoCapture: boolean = true
  ): { presetId: StagePresetId; envId: EnvironmentId } | null {
    const picked = pickRandomStageAndEnv(
      Object.keys(STAGE_PRESETS) as StagePresetId[],
      Object.keys(STAGE_ENVIRONMENTS) as EnvironmentId[],
      this.hasBuiltArena() ? this.getCurrentPresetId() : undefined,
      this.hasBuiltArena() ? this.getCurrentEnvId() : undefined
    );
    if (!picked) return null;

    const ok = this.buildArena(
      dimension,
      picked.presetId,
      picked.envId,
      baseY,
      autoCapture
    );
    return ok ? picked : null;
  }

  static buildArena(
    dimension: Dimension,
    presetId: StagePresetId = "city_a",
    envId: EnvironmentId = "day",
    baseY: number = this.getCurrentBaseY(),
    autoCapture: boolean = true
  ): boolean {
    if (this.isBuilding) {
      world.sendMessage(
        "§e[BUILDER] §f現在ステージを生成中です。完了までお待ちください。"
      );
      return false;
    }
    if (StageRepairManager.isBusy()) {
      world.sendMessage(
        "§e[BUILDER] §f現在ステージ修復中のため、新規生成を開始できません。"
      );
      return false;
    }

    const preset = STAGE_PRESETS[presetId] ?? STAGE_PRESETS.city_a;
    const clampedBaseY = Math.min(
      STAGE_BUILDER_CONFIG.MAX_BASE_Y,
      Math.max(STAGE_BUILDER_CONFIG.MIN_BASE_Y, Math.floor(baseY))
    );

    this.isBuilding = true;

    world.sendMessage(
      `§b[BUILDER] §f「${preset.label}」を生成開始（環境: ${STAGE_ENVIRONMENTS[envId].shortLabel}, 基準Y=${clampedBaseY}）...`
    );
    try {
      system.runJob(
        this.buildJob(dimension, preset, envId, clampedBaseY, autoCapture)
      );
    } catch (err) {
      this.isBuilding = false;
      throw err;
    }
    return true;
  }

  static applyEnvironment(
    dim: Dimension,
    envId: EnvironmentId,
    announce: boolean = true
  ): void {
    this.updateState({ envId });
    try {
      dim.runCommand(`fog @a remove ${STAGE_BUILDER_CONFIG.FOG_USER_ID}`);
    } catch {
      // 未登録時は無視
    }

    if (envId === "day") {
      try {
        dim.runCommand("time set day");
        dim.runCommand("weather clear");
      } catch {
        // コマンド失敗時は無視
      }
      if (announce) {
        world.sendMessage("§b[ENV] §f環境設定：§a昼・晴天（標準視界）");
      }
    } else if (envId === "night_blackout") {
      try {
        dim.runCommand("time set midnight");
        dim.runCommand("weather clear");
      } catch {
        // コマンド失敗時は無視
      }
      if (announce) {
        world.sendMessage(
          "§b[ENV] §f環境設定：§9夜間停電（遠距離視認性低下・レーダー重要度上昇）"
        );
      }
    } else if (envId === "fog_rain") {
      try {
        dim.runCommand("time set noon");
        dim.runCommand("weather rain");
        dim.runCommand(
          `fog @a push ${STAGE_BUILDER_CONFIG.FOG_ID} ${STAGE_BUILDER_CONFIG.FOG_USER_ID}`
        );
      } catch {
        // コマンド失敗時は無視
      }
      if (announce) {
        world.sendMessage(
          "§b[ENV] §f環境設定：§7豪雨・濃霧（視界制限・誘導／近接有利）"
        );
      }
    }
  }

  /**
   * 途中参加プレイヤー向けに現在のフォグ設定のみ無言で個別同期する
   */
  static syncEnvironmentForPlayer(player: Player): void {
    if (!player.isValid) return;
    const state = this.ensureStateLoaded();
    try {
      player.runCommand(`fog @s remove ${STAGE_BUILDER_CONFIG.FOG_USER_ID}`);
    } catch {
      // 無視
    }
    if (state.envId === "fog_rain") {
      try {
        player.runCommand(
          `fog @s push ${STAGE_BUILDER_CONFIG.FOG_ID} ${STAGE_BUILDER_CONFIG.FOG_USER_ID}`
        );
      } catch {
        // 無視
      }
    }
  }

  private static *buildJob(
    dim: Dimension,
    preset: StagePresetDef,
    envId: EnvironmentId,
    baseY: number,
    autoCapture: boolean
  ): Generator<void> {
    const half = STAGE_BUILDER_CONFIG.HALF_SIZE;
    const minX = -half;
    const maxX = half - 1; // 63
    const minZ = -half;
    const maxZ = half - 1; // 63

    try {
      for (const handler of this.preBuildHandlers) {
        try {
          handler();
        } catch {
          // 個別ハンドラ失敗は生成進行を止めない
        }
      }

      // 1. 先に上空HQ（Y = baseY + 48）を生成・同期し、アリーナ内プレイヤーを安全退避する
      const hqFloorY = baseY + STAGE_BUILDER_CONFIG.HQ_OFFSET_Y;
      yield* this.fillSafe(
        dim,
        { x: -10, y: hqFloorY, z: -10 },
        { x: 9, y: baseY + STAGE_BUILDER_CONFIG.CLEAR_HEIGHT, z: 9 },
        "minecraft:air"
      );
      yield* this.buildSkyHQ(dim, hqFloorY);

      const hqSpawnPos: Vector3 = {
        x: 0,
        y: baseY + STAGE_BUILDER_CONFIG.HQ_SPAWN_OFFSET_Y,
        z: 0,
      };
      BailoutSystem.setHqLocation(hqSpawnPos);
      this.evacuatePlayersToSkyHq(dim, minX, maxX, minZ, maxZ, baseY, hqFloorY, hqSpawnPos);

      // 2. 下層空間クリア ＆ 基礎地盤・路面舗装
      yield* this.fillSafe(
        dim,
        { x: minX, y: baseY + 1, z: minZ },
        { x: maxX, y: hqFloorY - 1, z: maxZ },
        "minecraft:air"
      );
      yield* this.fillSafe(
        dim,
        { x: minX, y: baseY - 1, z: minZ },
        { x: maxX, y: baseY - 1, z: maxZ },
        "minecraft:stone"
      );
      const baseFloor =
        preset.id === "riverbed" ? "minecraft:grass_block" : "minecraft:gray_concrete";
      yield* this.fillSafe(
        dim,
        { x: minX, y: baseY, z: minZ },
        { x: maxX, y: baseY, z: maxZ },
        baseFloor
      );

      // 3. 4x4 = 16区画の地形生成
      const gateCellKeys = new Set(
        preset.gateCells.map((g) => `${g.row}_${g.col}`)
      );
      for (let row = 0; row < 4; row++) {
        for (let col = 0; col < 4; col++) {
          const cell = preset.grid[row][col];
          const sx = minX + col * STAGE_BUILDER_CONFIG.SEG_SIZE;
          const sz = minZ + row * STAGE_BUILDER_CONFIG.SEG_SIZE;
          const isGateCell = gateCellKeys.has(`${row}_${col}`);

          yield* this.buildCell(dim, cell, sx, sz, baseY, isGateCell);
        }
      }

      // 4. 商業モール用の外周外壁
      if (preset.id === "mall") {
        yield* this.buildMallOuterShell(dim, minX, maxX, minZ, maxZ, baseY);
      }

      // 5. ゲート発生地点の目印（シーランタン台座＆頭上空間クリア）
      for (const gate of preset.gateCells) {
        const gx = minX + gate.col * STAGE_BUILDER_CONFIG.SEG_SIZE + 16;
        const gz = minZ + gate.row * STAGE_BUILDER_CONFIG.SEG_SIZE + 16;
        yield* this.fillSafe(
          dim,
          { x: gx - 2, y: baseY, z: gz - 2 },
          { x: gx + 1, y: baseY, z: gz + 1 },
          "minecraft:sea_lantern"
        );
        yield* this.fillSafe(
          dim,
          { x: gx - 2, y: baseY + 1, z: gz - 2 },
          { x: gx + 1, y: baseY + 4, z: gz + 1 },
          "minecraft:air"
        );
      }

      // 6. 外周警戒ライン（赤コンクリート）＆ 透明バリア壁
      yield* this.buildPerimeterBarrier(dim, minX, maxX, minZ, maxZ, baseY);

      // 7. 環境条件の適用 ＆ 状態確定
      this.applyEnvironment(dim, envId, true);
      this.updateState({
        presetId: preset.id,
        envId,
        baseY,
        hasBuilt: true,
      });

      this.isBuilding = false;
      world.sendMessage(
        `§a[BUILDER] §fステージ「${preset.label}」の生成が完了しました！（HQ: 0, ${hqSpawnPos.y}, 0）`
      );

      // 8. 自動修復用スナップショットの保存（baseY - 1 の川底等を含める）
      if (autoCapture) {
        StageRepairManager.captureStage(
          dim,
          { x: minX, y: baseY - 1, z: minZ },
          {
            x: maxX,
            y: baseY + STAGE_BUILDER_CONFIG.BARRIER_HEIGHT,
            z: maxZ,
          }
        );
      }
    } catch (err) {
      console.warn(`[StageBuilder] Build job failed: ${String(err)}`);
      world.sendMessage(
        "§c[BUILDER] §fステージ生成中にエラーが発生しました（対象チャンクが読み込まれているか確認してください）。"
      );
    } finally {
      this.isBuilding = false;
    }
  }

  private static evacuatePlayersToSkyHq(
    dim: Dimension,
    minX: number,
    maxX: number,
    minZ: number,
    maxZ: number,
    baseY: number,
    hqFloorY: number,
    hqSpawnPos: Vector3
  ): void {
    const dimSuffix = dim.id.replace(/^minecraft:/, "");
    const boxMin: Vector3 = { x: minX, y: baseY - 4, z: minZ };
    const boxMax: Vector3 = { x: maxX, y: hqFloorY - 1, z: maxZ };

    for (const player of world.getAllPlayers()) {
      if (!player.isValid || BailoutSystem.isBailingOut(player.id)) continue;
      if (player.dimension.id.replace(/^minecraft:/, "") !== dimSuffix) continue;
      if (
        !isInsideStageBounds(
          player.location,
          boxMin,
          boxMax,
          STAGE_BUILDER_CONFIG.EVACUATE_MARGIN
        )
      ) {
        continue;
      }

      try {
        player.teleport(hqSpawnPos, { dimension: dim });
        player.sendMessage(
          "§b[BUILDER] §fステージ生成のため、上空司令室（HQ）へ一時退避しました。"
        );
      } catch {
        // 未ロード時は無視
      }
    }
  }

  private static *buildCell(
    dim: Dimension,
    cell: StageCellSpec,
    sx: number,
    sz: number,
    baseY: number,
    isGateCell: boolean
  ): Generator<void> {
    switch (cell.type) {
      case "plaza":
        yield* this.buildPlazaCell(dim, sx, sz, baseY);
        break;
      case "building":
        yield* this.buildBuildingCell(
          dim,
          sx + 7,
          sz + 7,
          sx + 24,
          sz + 24,
          baseY,
          cell.height ?? 12
        );
        break;
      case "river":
        yield* this.fillSafe(
          dim,
          { x: sx, y: baseY - 1, z: sz },
          { x: sx + 31, y: baseY - 1, z: sz + 31 },
          "minecraft:gravel"
        );
        yield* this.fillSafe(
          dim,
          { x: sx, y: baseY, z: sz },
          { x: sx + 31, y: baseY, z: sz + 31 },
          "minecraft:water"
        );
        break;
      case "bridge":
        yield* this.buildBridgeCell(dim, sx, sz, baseY);
        break;
      case "embankment":
        yield* this.buildEmbankmentCell(dim, sx, sz, baseY);
        break;
      case "warehouse":
        yield* this.buildWarehouseCell(
          dim,
          sx,
          sz,
          baseY,
          cell.height ?? 10
        );
        break;
      case "container":
        yield* this.buildContainerCell(dim, sx, sz, baseY);
        break;
      case "pipeway":
        yield* this.buildPipewayCell(dim, sx, sz, baseY);
        break;
      case "mall_floor":
        yield* this.buildMallFloorCell(
          dim,
          sx,
          sz,
          baseY,
          false,
          false,
          isGateCell
        );
        break;
      case "atrium":
        yield* this.buildMallFloorCell(
          dim,
          sx,
          sz,
          baseY,
          true,
          false,
          isGateCell
        );
        break;
      case "mall_ramp":
        yield* this.buildMallRampCell(dim, sx, sz, baseY);
        break;
    }
  }

  private static *buildPlazaCell(
    dim: Dimension,
    sx: number,
    sz: number,
    baseY: number
  ): Generator<void> {
    yield* this.fillSafe(
      dim,
      { x: sx, y: baseY, z: sz },
      { x: sx + 31, y: baseY, z: sz + 31 },
      "minecraft:smooth_stone"
    );
    yield* this.fillSafe(
      dim,
      { x: sx + 12, y: baseY + 1, z: sz + 8 },
      { x: sx + 19, y: baseY + 2, z: sz + 8 },
      "minecraft:stone_bricks"
    );
    yield* this.fillSafe(
      dim,
      { x: sx + 12, y: baseY + 1, z: sz + 23 },
      { x: sx + 19, y: baseY + 2, z: sz + 23 },
      "minecraft:stone_bricks"
    );
  }

  private static *buildBuildingCell(
    dim: Dimension,
    x1: number,
    z1: number,
    x2: number,
    z2: number,
    baseY: number,
    height: number
  ): Generator<void> {
    const topY = baseY + height;
    yield* this.fillSafe(
      dim,
      { x: x1, y: baseY + 1, z: z1 },
      { x: x2, y: topY, z: z2 },
      "minecraft:white_concrete"
    );
    yield* this.fillSafe(
      dim,
      { x: x1 + 1, y: baseY + 1, z: z1 + 1 },
      { x: x2 - 1, y: topY - 1, z: z2 - 1 },
      "minecraft:air"
    );

    for (let wy = baseY + 3; wy <= topY - 2; wy += 4) {
      yield* this.fillSafe(
        dim,
        { x: x1 + 2, y: wy, z: z1 },
        { x: x2 - 2, y: wy, z: z1 },
        "minecraft:light_blue_stained_glass"
      );
      yield* this.fillSafe(
        dim,
        { x: x1 + 2, y: wy, z: z2 },
        { x: x2 - 2, y: wy, z: z2 },
        "minecraft:light_blue_stained_glass"
      );
      yield* this.fillSafe(
        dim,
        { x: x1, y: wy, z: z1 + 2 },
        { x: x1, y: wy, z: z2 - 2 },
        "minecraft:light_blue_stained_glass"
      );
      yield* this.fillSafe(
        dim,
        { x: x2, y: wy, z: z1 + 2 },
        { x: x2, y: wy, z: z2 - 2 },
        "minecraft:light_blue_stained_glass"
      );
    }

    yield* this.fillSafe(
      dim,
      { x: x1 + 1, y: topY, z: z1 + 1 },
      { x: x2 - 1, y: topY, z: z2 - 1 },
      "minecraft:light_gray_concrete"
    );
    yield* this.fillSafe(
      dim,
      { x: x1, y: topY + 1, z: z1 },
      { x: x2, y: topY + 1, z: z2 },
      "minecraft:stone_brick_slab"
    );
    yield* this.fillSafe(
      dim,
      { x: x1 + 1, y: topY + 1, z: z1 + 1 },
      { x: x2 - 1, y: topY + 1, z: z2 - 1 },
      "minecraft:air"
    );

    for (let step = 0; step < height; step++) {
      const stepX = x1 + step;
      const stepY = baseY + 1 + step;
      yield* this.fillSafe(
        dim,
        { x: stepX, y: stepY, z: z2 + 1 },
        { x: stepX, y: stepY, z: z2 + 2 },
        "minecraft:polished_andesite"
      );
    }
    yield* this.fillSafe(
      dim,
      { x: x1 + height - 1, y: topY + 1, z: z2 },
      { x: x1 + height, y: topY + 1, z: z2 },
      "minecraft:air"
    );
  }

  private static *buildBridgeCell(
    dim: Dimension,
    sx: number,
    sz: number,
    baseY: number
  ): Generator<void> {
    yield* this.fillSafe(
      dim,
      { x: sx, y: baseY - 1, z: sz },
      { x: sx + 31, y: baseY - 1, z: sz + 31 },
      "minecraft:gravel"
    );
    yield* this.fillSafe(
      dim,
      { x: sx, y: baseY, z: sz },
      { x: sx + 31, y: baseY, z: sz + 31 },
      "minecraft:water"
    );
    yield* this.fillSafe(
      dim,
      { x: sx + 11, y: baseY + 1, z: sz },
      { x: sx + 20, y: baseY + 1, z: sz + 31 },
      "minecraft:smooth_stone"
    );
    yield* this.fillSafe(
      dim,
      { x: sx + 11, y: baseY + 2, z: sz + 8 },
      { x: sx + 11, y: baseY + 3, z: sz + 11 },
      "minecraft:stone_bricks"
    );
    yield* this.fillSafe(
      dim,
      { x: sx + 20, y: baseY + 2, z: sz + 20 },
      { x: sx + 20, y: baseY + 3, z: sz + 23 },
      "minecraft:stone_bricks"
    );
  }

  private static *buildEmbankmentCell(
    dim: Dimension,
    sx: number,
    sz: number,
    baseY: number
  ): Generator<void> {
    yield* this.fillSafe(
      dim,
      { x: sx + 4, y: baseY + 1, z: sz + 4 },
      { x: sx + 27, y: baseY + 1, z: sz + 27 },
      "minecraft:grass_block"
    );
    yield* this.fillSafe(
      dim,
      { x: sx + 8, y: baseY + 2, z: sz + 8 },
      { x: sx + 23, y: baseY + 2, z: sz + 23 },
      "minecraft:smooth_stone"
    );
    yield* this.fillSafe(
      dim,
      { x: sx + 10, y: baseY + 3, z: sz + 15 },
      { x: sx + 21, y: baseY + 4, z: sz + 16 },
      "minecraft:cobblestone_wall"
    );
  }

  private static *buildWarehouseCell(
    dim: Dimension,
    sx: number,
    sz: number,
    baseY: number,
    height: number
  ): Generator<void> {
    const x1 = sx + 5;
    const z1 = sz + 5;
    const x2 = sx + 26;
    const z2 = sz + 26;
    const topY = baseY + height;
    yield* this.fillSafe(
      dim,
      { x: x1, y: baseY + 1, z: z1 },
      { x: x2, y: topY, z: z2 },
      "minecraft:light_gray_concrete"
    );
    yield* this.fillSafe(
      dim,
      { x: x1 + 1, y: baseY + 1, z: z1 + 1 },
      { x: x2 - 1, y: topY - 1, z: z2 - 1 },
      "minecraft:air"
    );
    yield* this.fillSafe(
      dim,
      { x: sx + 13, y: baseY + 1, z: z1 },
      { x: sx + 18, y: baseY + 5, z: z2 },
      "minecraft:air"
    );
    yield* this.fillSafe(
      dim,
      { x: x1, y: baseY + 1, z: sz + 13 },
      { x: x2, y: baseY + 5, z: sz + 18 },
      "minecraft:air"
    );
    for (let step = 0; step < height; step++) {
      yield* this.fillSafe(
        dim,
        { x: x1 + step, y: baseY + 1 + step, z: z2 + 1 },
        { x: x1 + step, y: baseY + 1 + step, z: z2 + 2 },
        "minecraft:polished_andesite"
      );
    }
  }

  private static *buildContainerCell(
    dim: Dimension,
    sx: number,
    sz: number,
    baseY: number
  ): Generator<void> {
    const boxes: [number, number, number, number, string][] = [
      [sx + 4, sz + 4, sx + 13, sz + 9, "minecraft:cyan_terracotta"],
      [sx + 18, sz + 4, sx + 27, sz + 9, "minecraft:orange_terracotta"],
      [sx + 4, sz + 16, sx + 9, sz + 27, "minecraft:blue_terracotta"],
      [sx + 16, sz + 18, sx + 27, sz + 24, "minecraft:red_terracotta"],
    ];
    for (const [x1, z1, x2, z2, block] of boxes) {
      yield* this.fillSafe(
        dim,
        { x: x1, y: baseY + 1, z: z1 },
        { x: x2, y: baseY + 4, z: z2 },
        block
      );
    }
  }

  private static *buildPipewayCell(
    dim: Dimension,
    sx: number,
    sz: number,
    baseY: number
  ): Generator<void> {
    const deckY = baseY + 7;
    yield* this.fillSafe(
      dim,
      { x: sx + 14, y: deckY, z: sz },
      { x: sx + 17, y: deckY, z: sz + 31 },
      "minecraft:iron_block"
    );
    yield* this.fillSafe(
      dim,
      { x: sx, y: deckY, z: sz + 14 },
      { x: sx + 31, y: deckY, z: sz + 17 },
      "minecraft:iron_block"
    );
    yield* this.fillSafe(
      dim,
      { x: sx + 14, y: baseY + 1, z: sz + 14 },
      { x: sx + 14, y: deckY - 1, z: sz + 14 },
      "minecraft:gray_concrete"
    );
    yield* this.fillSafe(
      dim,
      { x: sx + 17, y: baseY + 1, z: sz + 17 },
      { x: sx + 17, y: deckY - 1, z: sz + 17 },
      "minecraft:gray_concrete"
    );
    for (let step = 0; step < 7; step++) {
      yield* this.fillSafe(
        dim,
        { x: sx + 12, y: baseY + 1 + step, z: sz + 6 + step },
        { x: sx + 13, y: baseY + 1 + step, z: sz + 6 + step },
        "minecraft:polished_andesite"
      );
    }
  }

  private static *buildMallFloorCell(
    dim: Dimension,
    sx: number,
    sz: number,
    baseY: number,
    isAtrium: boolean,
    skipCovers: boolean,
    isGateCell: boolean
  ): Generator<void> {
    const floor2Y = baseY + STAGE_BUILDER_CONFIG.MALL_FLOOR2_OFFSET_Y;
    const roofY = baseY + STAGE_BUILDER_CONFIG.MALL_ROOF_OFFSET_Y;
    yield* this.fillSafe(
      dim,
      { x: sx, y: baseY, z: sz },
      { x: sx + 31, y: baseY, z: sz + 31 },
      "minecraft:quartz_block"
    );

    if (!isAtrium) {
      yield* this.fillSafe(
        dim,
        { x: sx, y: floor2Y, z: sz },
        { x: sx + 31, y: floor2Y, z: sz + 31 },
        "minecraft:smooth_stone"
      );
      for (const ox of [7, 23]) {
        for (const oz of [7, 23]) {
          yield* this.fillSafe(
            dim,
            { x: sx + ox, y: baseY + 1, z: sz + oz },
            { x: sx + ox + 1, y: roofY - 1, z: sz + oz + 1 },
            "minecraft:white_concrete"
          );
        }
      }
      if (!skipCovers) {
        if (!isGateCell) {
          yield* this.fillSafe(
            dim,
            { x: sx + 12, y: baseY + 1, z: sz + 15 },
            { x: sx + 19, y: baseY + 3, z: sz + 16 },
            "minecraft:light_gray_concrete"
          );
        }
        yield* this.fillSafe(
          dim,
          { x: sx + 12, y: floor2Y + 1, z: sz + 15 },
          { x: sx + 19, y: floor2Y + 3, z: sz + 16 },
          "minecraft:light_gray_concrete"
        );
      }
      yield* this.fillSafe(
        dim,
        { x: sx, y: roofY, z: sz },
        { x: sx + 31, y: roofY, z: sz + 31 },
        "minecraft:light_gray_concrete"
      );
    } else {
      yield* this.fillSafe(
        dim,
        { x: sx, y: floor2Y, z: sz },
        { x: sx + 31, y: floor2Y, z: sz + 31 },
        "minecraft:smooth_stone"
      );
      yield* this.fillSafe(
        dim,
        { x: sx + 4, y: floor2Y, z: sz + 4 },
        { x: sx + 27, y: floor2Y, z: sz + 27 },
        "minecraft:air"
      );
      yield* this.fillSafe(
        dim,
        { x: sx, y: roofY, z: sz },
        { x: sx + 31, y: roofY, z: sz + 31 },
        "minecraft:glass"
      );
    }
  }

  private static *buildMallRampCell(
    dim: Dimension,
    sx: number,
    sz: number,
    baseY: number
  ): Generator<void> {
    yield* this.buildMallFloorCell(dim, sx, sz, baseY, false, true, false);
    const roofY = baseY + STAGE_BUILDER_CONFIG.MALL_ROOF_OFFSET_Y;
    // スロープ昇降空間・2F開口部を一括クリア（z = sz + 18 以降の2F床は接続面として残す）
    yield* this.fillSafe(
      dim,
      { x: sx + 13, y: baseY + 1, z: sz + 10 },
      { x: sx + 18, y: roofY - 1, z: sz + 17 },
      "minecraft:air"
    );
    for (let step = 0; step < 7; step++) {
      yield* this.fillSafe(
        dim,
        { x: sx + 13, y: baseY + 1 + step, z: sz + 11 + step },
        { x: sx + 18, y: baseY + 1 + step, z: sz + 11 + step },
        "minecraft:polished_andesite"
      );
    }
  }

  private static *buildMallOuterShell(
    dim: Dimension,
    minX: number,
    maxX: number,
    minZ: number,
    maxZ: number,
    baseY: number
  ): Generator<void> {
    const roofY = baseY + STAGE_BUILDER_CONFIG.MALL_ROOF_OFFSET_Y;
    const edges: [Vector3, Vector3][] = [
      [
        { x: minX + 1, y: baseY + 1, z: minZ + 1 },
        { x: maxX - 1, y: roofY, z: minZ + 1 },
      ],
      [
        { x: minX + 1, y: baseY + 1, z: maxZ - 1 },
        { x: maxX - 1, y: roofY, z: maxZ - 1 },
      ],
      [
        { x: minX + 1, y: baseY + 1, z: minZ + 1 },
        { x: minX + 1, y: roofY, z: maxZ - 1 },
      ],
      [
        { x: maxX - 1, y: baseY + 1, z: minZ + 1 },
        { x: maxX - 1, y: roofY, z: maxZ - 1 },
      ],
    ];
    for (const [from, to] of edges) {
      yield* this.fillSafe(dim, from, to, "minecraft:white_concrete");
    }
  }

  private static *buildPerimeterBarrier(
    dim: Dimension,
    minX: number,
    maxX: number,
    minZ: number,
    maxZ: number,
    baseY: number
  ): Generator<void> {
    const edges: [Vector3, Vector3][] = [
      [{ x: minX, y: baseY, z: minZ }, { x: maxX, y: baseY, z: minZ }],
      [{ x: minX, y: baseY, z: maxZ }, { x: maxX, y: baseY, z: maxZ }],
      [{ x: minX, y: baseY, z: minZ }, { x: minX, y: baseY, z: maxZ }],
      [{ x: maxX, y: baseY, z: minZ }, { x: maxX, y: baseY, z: maxZ }],
    ];

    for (const [from, to] of edges) {
      yield* this.fillSafe(dim, from, to, "minecraft:red_concrete");
      yield* this.fillSafe(
        dim,
        { x: from.x, y: baseY + 1, z: from.z },
        {
          x: to.x,
          y: baseY + STAGE_BUILDER_CONFIG.BARRIER_HEIGHT,
          z: to.z,
        },
        "minecraft:barrier"
      );
    }
  }

  private static *buildSkyHQ(dim: Dimension, hqY: number): Generator<void> {
    yield* this.fillSafe(
      dim,
      { x: -8, y: hqY, z: -8 },
      { x: 7, y: hqY, z: 7 },
      "minecraft:glass"
    );
    yield* this.fillSafe(
      dim,
      { x: -8, y: hqY + 1, z: -8 },
      { x: 7, y: hqY + 3, z: 7 },
      "minecraft:light_blue_stained_glass"
    );
    yield* this.fillSafe(
      dim,
      { x: -7, y: hqY + 1, z: -7 },
      { x: 6, y: hqY + 3, z: 6 },
      "minecraft:air"
    );
    yield* this.fillSafe(
      dim,
      { x: -1, y: hqY, z: -1 },
      { x: 0, y: hqY, z: 0 },
      "minecraft:sea_lantern"
    );
  }

  private static *fillSafe(
    dim: Dimension,
    from: Vector3,
    to: Vector3,
    blockId: string
  ): Generator<void> {
    const chunks = computeFillChunks(
      from,
      to,
      STAGE_BUILDER_CONFIG.FILL_STEP_XZ,
      STAGE_BUILDER_CONFIG.FILL_STEP_Y
    );
    for (const chunk of chunks) {
      try {
        dim.fillBlocks(new BlockVolume(chunk.from, chunk.to), blockId, {
          ignoreChunkBoundErrors: true,
        });
      } catch (err) {
        console.warn(
          `[StageBuilder] fillBlocks warning (${blockId} at ${chunk.from.x},${chunk.from.y},${chunk.from.z}): ${String(err)}`
        );
      }
      yield;
    }
  }

  private static ensureStateLoaded(): StageBuilderPersistedState {
    if (this.stateLoaded) {
      return this.cachedState;
    }
    this.stateLoaded = true;
    try {
      const raw = world.getDynamicProperty(
        DYNAMIC_PROPERTIES.STAGE_BUILDER_STATE
      );
      if (typeof raw === "string") {
        const parsed = JSON.parse(raw) as Partial<StageBuilderPersistedState>;
        if (parsed.presetId && parsed.presetId in STAGE_PRESETS) {
          this.cachedState.presetId = parsed.presetId;
        }
        if (parsed.envId && parsed.envId in STAGE_ENVIRONMENTS) {
          this.cachedState.envId = parsed.envId;
        }
        if (
          typeof parsed.baseY === "number" &&
          Number.isFinite(parsed.baseY)
        ) {
          this.cachedState.baseY = Math.min(
            STAGE_BUILDER_CONFIG.MAX_BASE_Y,
            Math.max(STAGE_BUILDER_CONFIG.MIN_BASE_Y, Math.floor(parsed.baseY))
          );
        }
        if (typeof parsed.hasBuilt === "boolean") {
          this.cachedState.hasBuilt = parsed.hasBuilt;
        }
      }
    } catch {
      // デフォルト状態を維持
    }
    return this.cachedState;
  }

  private static updateState(
    patch: Partial<StageBuilderPersistedState>
  ): void {
    const current = this.ensureStateLoaded();
    this.cachedState = {
      ...current,
      ...patch,
    };
    try {
      world.setDynamicProperty(
        DYNAMIC_PROPERTIES.STAGE_BUILDER_STATE,
        JSON.stringify(this.cachedState)
      );
    } catch {
      // DynamicProperty 保存失敗時はメモリキャッシュのみ更新
    }
  }
}
