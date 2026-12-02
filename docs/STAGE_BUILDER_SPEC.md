# ステージバリエーション＆環境切替仕様書（拡張版 StageBuilder）

## 1. アーキテクチャ方針

単一の128×128アリーナ（`X: -64..63, Z: -64..63` / `32×32` の4×4＝16区画）を使い回しつつ、戦術と有利ビルドが大きく変化する複数戦場を提供するため、`src/stage/StageBuilder.ts` を以下の設計で実装します。

1. **プリセット駆動アーキテクチャ（`STAGE_PRESETS`）:** 4×4の区画ごとに地形種別（`CellType`）と高さ、およびゲート（敵）湧き位置（`gateCells`）をデータ定義する。
2. **非同期ジョブ＋上限自動分割（`system.runJob` / `fillSafe`）:** `dimension.fillBlocks()` の上限（32,768ブロック）を `32×16×32`（16,384ブロック）以下へ自動分割して `yield` し、サーバーフリーズを防止する。
3. **修復基盤・ウェーブ制御との一気通貫:** 生成完了直後に `StageRepairManager.captureStage()` を自動実行してスナップショットを更新し、`NeighborSimManager` へは `getGateLocations()` でプリセット固有の敵スポーン座標を提供する。さらに `buildRandomArena()`・`getArenaDropLocation()`・`getSkyHqLocation()` により全12通りのランダム戦場生成と天空HQ⇔戦場ワープに対応する。

---

## 2. 4種類のステージプリセット仕様

全プリセット共通の建築レギュレーションとして、**①最小通路幅 `5m` 以上、②水深 `1m` 以下、③屋内天井高 `6m` 以上、④全高所への階段・スロープ動線確保**を遵守し、大型トリオン兵（バムスター：幅2.6m・高さ2.4m）のスタックを防止します。

| プリセットID | ステージ名 | 地形構造・建築規格 | ドロップ地点 (`dropOffset`) | 推奨トリガー（`recommendedTriggers`） |
| :--- | :--- | :--- | :--- | :--- |
| **`city_a`** | **市街地A（標準）** | 中央64×64（2×2区画）防衛広場＋周囲12区画のビル（高さ `8/12/16m`）。幅 `2m` の通常ブロック外階段付き | `(0, +1, 0)` 中央広場 | 弧月・ハウンド・スコーピオン・シールド（全距離均衡） |
| **`riverbed`** | **河川敷（開豁地）** | 中央2行を横断する浅瀬の川（**水深 `1m`**）＋幅 `10m` の橋2本＋両岸の低層建物・土手（高さ `2m`）。対岸にゲート配置 | `(16, +1, 48)` 南東岸広場 | イーグレット・アイビス・エスクード・バッグワーム（遠距離＆遮蔽） |
| **`industrial`** | **工業地帯（立体遮蔽）** | 四方に**幅 `6m` × 高さ `5m` の搬入口**を持つ大倉庫＋間隔 `6m` のコンテナ迷路（高さ `4m`）＋高さ `7m` の高架パイプ | `(-16, +1, -16)` 北西中庭 | バイパー・メテオラ・スパイダー・グラスホッパー（立体遮蔽＆誘導） |
| **`mall`** | **商業モール（屋内多層）** | 全体を覆う2層屋内施設（各階**天井高 `7m`**・通路幅 `8m` 以上）。中央4区画はガラス天井の吹き抜け、東西に幅 `6m` の連絡スロープ棟 | `(-16, +1, -16)` 吹抜1F | スコーピオン・カメレオン・トマホーク・レイガスト（近〜中距離乱戦） |

---

## 3. 3種類の環境条件（`applyEnvironment`）

地形プリセットと独立して切り替え可能（4地形 × 3環境 ＝ 計12通りの戦術環境）。

| 環境ID | 環境名 | 適用処理（コマンド） | PvE戦術への影響 |
| :--- | :--- | :--- | :--- |
| **`day`** | **昼・晴天** | `time set day`, `weather clear` | 標準視界（110m+）。スナイパーと対空（対イルガー）が安定 |
| **`night_blackout`** | **夜間停電** | `time set midnight`, `weather clear` | 遠距離視認性が低下。**レーダー・スタアメーカー（位置マーキング）**の価値が上昇 |
| **`fog_rain`** | **豪雨・濃霧** | `time set noon`, `weather rain`, `fog @a push minecraft:fog_crimson_forest wt_env_fog` | 視界が約25〜30mに制限され、**ハウンド（誘導）・バイパー・近接戦**へメタがシフト |

---

## 4. 初期設計リファレンス（現行本番実装は [StageBuilder.ts](../behavior_packs/wt_addon/src/stage/StageBuilder.ts)・[constants.ts](../behavior_packs/wt_addon/src/config/constants.ts) を参照）

```typescript
import { world, system, Dimension, Vector3, BlockVolume } from "@minecraft/server";
import { StageRepairManager } from "./StageRepairManager";

export type StagePresetId = "city_a" | "riverbed" | "industrial" | "mall";
export type EnvironmentId = "day" | "night_blackout" | "fog_rain";

type CellType =
  | "plaza"          // 広場・低遮蔽物
  | "building"       // 通常ビル（外階段付き）
  | "river"          // 浅瀬の川（水深1m）
  | "bridge"         // 河川を跨ぐ橋（幅10m）
  | "embankment"     // 土手高台＋遮蔽壁
  | "warehouse"      // 大倉庫（内部戦闘可・大型搬入口付き）
  | "container"      // コンテナ群（間隔6mの遮蔽迷路）
  | "pipeway"        // 高架パイプ・渡り廊下
  | "mall_floor"     // 商業モール2層フロア（天井高7m）
  | "mall_ramp"      // 商業モール1F-2F連絡スロープ棟
  | "atrium";        // 商業モール中央吹き抜け（ガラス天井）

interface CellSpec {
  type: CellType;
  height?: number;
}

export interface StagePreset {
  id: StagePresetId;
  label: string;
  description: string;
  grid: CellSpec[][]; // 4x4 (row: Z方向 0..3, col: X方向 0..3)
  gateCells: { row: number; col: number }[];
}

const HALF_SIZE = 64;     // 全体 128x128 (-64 ~ 63)
const SEG_SIZE = 32;      // 32x32 の 4x4 区画
const CLEAR_HEIGHT = 56;  // 上空HQを含めたクリア高さ
const BARRIER_HEIGHT = 38;
const HQ_OFFSET_Y = 48;

export const STAGE_PRESETS: Record<StagePresetId, StagePreset> = {
  city_a: {
    id: "city_a",
    label: "市街地A（標準）",
    description: "中央広場と周囲12棟のビル群。全トリガーが均衡する基準マップ。",
    gateCells: [{ row: 1, col: 1 }, { row: 2, col: 2 }],
    grid: [
      [{ type: "building", height: 16 }, { type: "building", height: 8 },  { type: "building", height: 12 }, { type: "building", height: 16 }],
      [{ type: "building", height: 12 }, { type: "plaza" },                { type: "plaza" },                { type: "building", height: 8 }],
      [{ type: "building", height: 8 },  { type: "plaza" },                { type: "plaza" },                { type: "building", height: 12 }],
      [{ type: "building", height: 16 }, { type: "building", height: 12 }, { type: "building", height: 8 },  { type: "building", height: 16 }],
    ],
  },
  riverbed: {
    id: "riverbed",
    label: "河川敷（開豁地）",
    description: "中央の浅瀬と2本の橋を挟んだ長距離戦マップ。スナイパー・エスクードが活躍。",
    gateCells: [{ row: 0, col: 1 }, { row: 0, col: 3 }],
    grid: [
      [{ type: "building", height: 8 },  { type: "embankment" }, { type: "building", height: 8 },  { type: "building", height: 12 }],
      [{ type: "river" },                { type: "bridge" },     { type: "river" },                { type: "bridge" }],
      [{ type: "river" },                { type: "bridge" },     { type: "river" },                { type: "bridge" }],
      [{ type: "embankment" },           { type: "building", height: 8 },  { type: "plaza" },      { type: "building", height: 8 }],
    ],
  },
  industrial: {
    id: "industrial",
    label: "工業地帯（立体遮蔽）",
    description: "大倉庫・コンテナ群・高架パイプが並ぶ立体戦マップ。バイパー・メテオラ・スパイダー向け。",
    gateCells: [{ row: 0, col: 1 }, { row: 3, col: 2 }],
    grid: [
      [{ type: "warehouse", height: 10 }, { type: "container" }, { type: "pipeway" },   { type: "warehouse", height: 10 }],
      [{ type: "container" },             { type: "plaza" },     { type: "container" }, { type: "pipeway" }],
      [{ type: "pipeway" },               { type: "container" }, { type: "plaza" },     { type: "container" }],
      [{ type: "warehouse", height: 10 }, { type: "pipeway" },   { type: "container" }, { type: "warehouse", height: 10 }],
    ],
  },
  mall: {
    id: "mall",
    label: "商業モール（屋内多層）",
    description: "天井高7mの2層屋内複合施設。吹き抜けとスロープを巡る近・中距離乱戦マップ。",
    gateCells: [{ row: 0, col: 1 }, { row: 3, col: 2 }],
    grid: [
      [{ type: "mall_floor" }, { type: "mall_floor" }, { type: "mall_floor" }, { type: "mall_floor" }],
      [{ type: "mall_floor" }, { type: "atrium" },     { type: "atrium" },     { type: "mall_ramp" }],
      [{ type: "mall_ramp" },  { type: "atrium" },     { type: "atrium" },     { type: "mall_floor" }],
      [{ type: "mall_floor" }, { type: "mall_floor" }, { type: "mall_floor" }, { type: "mall_floor" }],
    ],
  },
};

export class StageBuilder {
  private static isBuilding = false;
  private static currentPreset: StagePresetId = "city_a";
  private static currentEnv: EnvironmentId = "day";
  private static currentBaseY = -60;

  static buildArena(
    dimension: Dimension,
    presetId: StagePresetId = "city_a",
    envId: EnvironmentId = "day",
    baseY: number = -60,
    autoCapture: boolean = true
  ): void {
    if (this.isBuilding) {
      world.sendMessage("§e[BUILDER] §f現在ステージを生成中です。完了までお待ちください。");
      return;
    }

    const preset = STAGE_PRESETS[presetId] ?? STAGE_PRESETS.city_a;
    this.isBuilding = true;
    this.currentPreset = preset.id;
    this.currentEnv = envId;
    this.currentBaseY = baseY;

    world.sendMessage(`§b[BUILDER] §f「${preset.label}」を生成開始（環境: ${envId}, 基準Y=${baseY}）...`);
    system.runJob(this.buildJob(dimension, preset, envId, baseY, autoCapture));
  }

  static applyEnvironment(dim: Dimension, envId: EnvironmentId): void {
    this.currentEnv = envId;
    dim.runCommand("fog @a remove wt_env_fog");

    if (envId === "day") {
      dim.runCommand("time set day");
      dim.runCommand("weather clear");
      world.sendMessage("§b[ENV] §f環境設定：§a昼・晴天（標準視界）");
    } else if (envId === "night_blackout") {
      dim.runCommand("time set midnight");
      dim.runCommand("weather clear");
      world.sendMessage("§b[ENV] §f環境設定：§9夜間停電（遠距離視認性低下・レーダー重要度上昇）");
    } else if (envId === "fog_rain") {
      dim.runCommand("time set noon");
      dim.runCommand("weather rain");
      dim.runCommand("fog @a push minecraft:fog_crimson_forest wt_env_fog");
      world.sendMessage("§b[ENV] §f環境設定：§7豪雨・濃霧（視界制限・誘導／近接有利）");
    }
  }

  static getGateLocations(baseY: number = this.currentBaseY): Vector3[] {
    const preset = STAGE_PRESETS[this.currentPreset];
    return preset.gateCells.map(({ row, col }) => ({
      x: -HALF_SIZE + col * SEG_SIZE + 16,
      y: baseY + 1,
      z: -HALF_SIZE + row * SEG_SIZE + 16,
    }));
  }

  static getCurrentPresetId(): StagePresetId {
    return this.currentPreset;
  }

  static getCurrentEnvId(): EnvironmentId {
    return this.currentEnv;
  }

  private static *buildJob(
    dim: Dimension,
    preset: StagePreset,
    envId: EnvironmentId,
    baseY: number,
    autoCapture: boolean
  ): Generator<void> {
    const minX = -HALF_SIZE;
    const maxX = HALF_SIZE - 1; // 63
    const minZ = -HALF_SIZE;
    const maxZ = HALF_SIZE - 1; // 63

    // 1. 空間クリア ＆ 基礎地盤・路面舗装
    yield* this.fillSafe(dim, { x: minX, y: baseY + 1, z: minZ }, { x: maxX, y: baseY + CLEAR_HEIGHT, z: maxZ }, "minecraft:air");
    yield* this.fillSafe(dim, { x: minX, y: baseY - 1, z: minZ }, { x: maxX, y: baseY - 1, z: maxZ }, "minecraft:stone");
    const baseFloor = preset.id === "riverbed" ? "minecraft:grass_block" : "minecraft:gray_concrete";
    yield* this.fillSafe(dim, { x: minX, y: baseY, z: minZ }, { x: maxX, y: baseY, z: maxZ }, baseFloor);

    // 2. 4x4 = 16区画の地形生成
    for (let row = 0; row < 4; row++) {
      for (let col = 0; col < 4; col++) {
        const cell = preset.grid[row][col];
        const sx = minX + col * SEG_SIZE;
        const sz = minZ + row * SEG_SIZE;

        yield* this.buildCell(dim, cell, sx, sz, baseY);
      }
    }

    // 3. 商業モール用の外周外壁
    if (preset.id === "mall") {
      yield* this.buildMallOuterShell(dim, minX, maxX, minZ, maxZ, baseY);
    }

    // 4. ゲート発生地点の目印（シーランタン台座）
    for (const gate of preset.gateCells) {
      const gx = minX + gate.col * SEG_SIZE + 16;
      const gz = minZ + gate.row * SEG_SIZE + 16;
      yield* this.fillSafe(dim, { x: gx - 2, y: baseY, z: gz - 2 }, { x: gx + 1, y: baseY, z: gz + 1 }, "minecraft:sea_lantern");
    }

    // 5. 外周警戒ライン（赤コンクリート）＆ 透明バリア壁
    yield* this.buildPerimeterBarrier(dim, minX, maxX, minZ, maxZ, baseY);

    // 6. 上空HQ（司令室：Y = baseY + 48）
    yield* this.buildSkyHQ(dim, baseY + HQ_OFFSET_Y);

    // 7. 環境条件の適用
    this.applyEnvironment(dim, envId);

    this.isBuilding = false;
    world.sendMessage(`§a[BUILDER] §fステージ「${preset.label}」の生成が完了しました！`);

    // 8. 自動修復用スナップショットの保存（baseY - 1 の川底等を含める）
    if (autoCapture) {
      StageRepairManager.captureStage(
        dim,
        { x: minX, y: baseY - 1, z: minZ },
        { x: maxX, y: baseY + BARRIER_HEIGHT, z: maxZ }
      );
    }
  }

  private static *buildCell(dim: Dimension, cell: CellSpec, sx: number, sz: number, baseY: number): Generator<void> {
    switch (cell.type) {
      case "plaza":
        yield* this.buildPlazaCell(dim, sx, sz, baseY);
        break;
      case "building":
        yield* this.buildBuildingCell(dim, sx + 7, sz + 7, sx + 24, sz + 24, baseY, cell.height ?? 12);
        break;
      case "river":
        yield* this.fillSafe(dim, { x: sx, y: baseY - 1, z: sz }, { x: sx + 31, y: baseY - 1, z: sz + 31 }, "minecraft:gravel");
        yield* this.fillSafe(dim, { x: sx, y: baseY, z: sz }, { x: sx + 31, y: baseY, z: sz + 31 }, "minecraft:water");
        break;
      case "bridge":
        yield* this.buildBridgeCell(dim, sx, sz, baseY);
        break;
      case "embankment":
        yield* this.buildEmbankmentCell(dim, sx, sz, baseY);
        break;
      case "warehouse":
        yield* this.buildWarehouseCell(dim, sx, sz, baseY, cell.height ?? 10);
        break;
      case "container":
        yield* this.buildContainerCell(dim, sx, sz, baseY);
        break;
      case "pipeway":
        yield* this.buildPipewayCell(dim, sx, sz, baseY);
        break;
      case "mall_floor":
        yield* this.buildMallFloorCell(dim, sx, sz, baseY, false);
        break;
      case "atrium":
        yield* this.buildMallFloorCell(dim, sx, sz, baseY, true);
        break;
      case "mall_ramp":
        yield* this.buildMallRampCell(dim, sx, sz, baseY);
        break;
    }
  }

  private static *buildPlazaCell(dim: Dimension, sx: number, sz: number, baseY: number): Generator<void> {
    yield* this.fillSafe(dim, { x: sx, y: baseY, z: sz }, { x: sx + 31, y: baseY, z: sz + 31 }, "minecraft:smooth_stone");
    yield* this.fillSafe(dim, { x: sx + 12, y: baseY + 1, z: sz + 8 },  { x: sx + 19, y: baseY + 2, z: sz + 8 },  "minecraft:stone_bricks");
    yield* this.fillSafe(dim, { x: sx + 12, y: baseY + 1, z: sz + 23 }, { x: sx + 19, y: baseY + 2, z: sz + 23 }, "minecraft:stone_bricks");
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
    yield* this.fillSafe(dim, { x: x1, y: baseY + 1, z: z1 }, { x: x2, y: topY, z: z2 }, "minecraft:white_concrete");
    yield* this.fillSafe(dim, { x: x1 + 1, y: baseY + 1, z: z1 + 1 }, { x: x2 - 1, y: topY - 1, z: z2 - 1 }, "minecraft:air");

    for (let wy = baseY + 3; wy <= topY - 2; wy += 4) {
      yield* this.fillSafe(dim, { x: x1 + 2, y: wy, z: z1 }, { x: x2 - 2, y: wy, z: z1 }, "minecraft:light_blue_stained_glass");
      yield* this.fillSafe(dim, { x: x1 + 2, y: wy, z: z2 }, { x: x2 - 2, y: wy, z: z2 }, "minecraft:light_blue_stained_glass");
      yield* this.fillSafe(dim, { x: x1, y: wy, z: z1 + 2 }, { x: x1, y: wy, z: z2 - 2 }, "minecraft:light_blue_stained_glass");
      yield* this.fillSafe(dim, { x: x2, y: wy, z: z1 + 2 }, { x: x2, y: wy, z: z2 - 2 }, "minecraft:light_blue_stained_glass");
    }

    yield* this.fillSafe(dim, { x: x1 + 1, y: topY, z: z1 + 1 }, { x: x2 - 1, y: topY, z: z2 - 1 }, "minecraft:light_gray_concrete");
    yield* this.fillSafe(dim, { x: x1, y: topY + 1, z: z1 }, { x: x2, y: topY + 1, z: z2 }, "minecraft:stone_brick_slab");
    yield* this.fillSafe(dim, { x: x1 + 1, y: topY + 1, z: z1 + 1 }, { x: x2 - 1, y: topY + 1, z: z2 - 1 }, "minecraft:air");

    for (let step = 0; step < height; step++) {
      const sx = x1 + step;
      const sy = baseY + 1 + step;
      yield* this.fillSafe(dim, { x: sx, y: sy, z: z2 + 1 }, { x: sx, y: sy, z: z2 + 2 }, "minecraft:polished_andesite");
    }
    yield* this.fillSafe(dim, { x: x1 + height - 1, y: topY + 1, z: z2 }, { x: x1 + height, y: topY + 1, z: z2 }, "minecraft:air");
  }

  private static *buildBridgeCell(dim: Dimension, sx: number, sz: number, baseY: number): Generator<void> {
    yield* this.fillSafe(dim, { x: sx, y: baseY - 1, z: sz }, { x: sx + 31, y: baseY - 1, z: sz + 31 }, "minecraft:gravel");
    yield* this.fillSafe(dim, { x: sx, y: baseY, z: sz }, { x: sx + 31, y: baseY, z: sz + 31 }, "minecraft:water");
    yield* this.fillSafe(dim, { x: sx + 11, y: baseY + 1, z: sz }, { x: sx + 20, y: baseY + 1, z: sz + 31 }, "minecraft:smooth_stone");
    yield* this.fillSafe(dim, { x: sx + 11, y: baseY + 2, z: sz + 8 },  { x: sx + 11, y: baseY + 3, z: sz + 11 }, "minecraft:stone_bricks");
    yield* this.fillSafe(dim, { x: sx + 20, y: baseY + 2, z: sz + 20 }, { x: sx + 20, y: baseY + 3, z: sz + 23 }, "minecraft:stone_bricks");
  }

  private static *buildEmbankmentCell(dim: Dimension, sx: number, sz: number, baseY: number): Generator<void> {
    yield* this.fillSafe(dim, { x: sx + 4, y: baseY + 1, z: sz + 4 }, { x: sx + 27, y: baseY + 1, z: sz + 27 }, "minecraft:grass_block");
    yield* this.fillSafe(dim, { x: sx + 8, y: baseY + 2, z: sz + 8 }, { x: sx + 23, y: baseY + 2, z: sz + 23 }, "minecraft:smooth_stone");
    yield* this.fillSafe(dim, { x: sx + 10, y: baseY + 3, z: sz + 15 }, { x: sx + 21, y: baseY + 4, z: sz + 16 }, "minecraft:cobblestone_wall");
  }

  private static *buildWarehouseCell(dim: Dimension, sx: number, sz: number, baseY: number, height: number): Generator<void> {
    const x1 = sx + 5, z1 = sz + 5, x2 = sx + 26, z2 = sz + 26;
    const topY = baseY + height;
    yield* this.fillSafe(dim, { x: x1, y: baseY + 1, z: z1 }, { x: x2, y: topY, z: z2 }, "minecraft:light_gray_concrete");
    yield* this.fillSafe(dim, { x: x1 + 1, y: baseY + 1, z: z1 + 1 }, { x: x2 - 1, y: topY - 1, z: z2 - 1 }, "minecraft:air");
    yield* this.fillSafe(dim, { x: sx + 13, y: baseY + 1, z: z1 }, { x: sx + 18, y: baseY + 5, z: z2 }, "minecraft:air");
    yield* this.fillSafe(dim, { x: x1, y: baseY + 1, z: sz + 13 }, { x: x2, y: baseY + 5, z: sz + 18 }, "minecraft:air");
    for (let step = 0; step < height; step++) {
      yield* this.fillSafe(dim, { x: x1 + step, y: baseY + 1 + step, z: z2 + 1 }, { x: x1 + step, y: baseY + 1 + step, z: z2 + 2 }, "minecraft:polished_andesite");
    }
  }

  private static *buildContainerCell(dim: Dimension, sx: number, sz: number, baseY: number): Generator<void> {
    const boxes: [number, number, number, number, string][] = [
      [sx + 4,  sz + 4,  sx + 13, sz + 9,  "minecraft:cyan_terracotta"],
      [sx + 18, sz + 4,  sx + 27, sz + 9,  "minecraft:orange_terracotta"],
      [sx + 4,  sz + 16, sx + 9,  sz + 27, "minecraft:blue_terracotta"],
      [sx + 16, sz + 18, sx + 27, sz + 24, "minecraft:red_terracotta"],
    ];
    for (const [x1, z1, x2, z2, block] of boxes) {
      yield* this.fillSafe(dim, { x: x1, y: baseY + 1, z: z1 }, { x: x2, y: baseY + 4, z: z2 }, block);
    }
  }

  private static *buildPipewayCell(dim: Dimension, sx: number, sz: number, baseY: number): Generator<void> {
    const deckY = baseY + 7;
    yield* this.fillSafe(dim, { x: sx + 14, y: deckY, z: sz },      { x: sx + 17, y: deckY, z: sz + 31 }, "minecraft:iron_block");
    yield* this.fillSafe(dim, { x: sx,      y: deckY, z: sz + 14 }, { x: sx + 31, y: deckY, z: sz + 17 }, "minecraft:iron_block");
    yield* this.fillSafe(dim, { x: sx + 14, y: baseY + 1, z: sz + 14 }, { x: sx + 14, y: deckY - 1, z: sz + 14 }, "minecraft:gray_concrete");
    yield* this.fillSafe(dim, { x: sx + 17, y: baseY + 1, z: sz + 17 }, { x: sx + 17, y: deckY - 1, z: sz + 17 }, "minecraft:gray_concrete");
    for (let step = 0; step < 7; step++) {
      yield* this.fillSafe(dim, { x: sx + 12, y: baseY + 1 + step, z: sz + 6 + step }, { x: sx + 13, y: baseY + 1 + step, z: sz + 6 + step }, "minecraft:polished_andesite");
    }
  }

  private static *buildMallFloorCell(dim: Dimension, sx: number, sz: number, baseY: number, isAtrium: boolean): Generator<void> {
    const floor2Y = baseY + 7;
    const roofY = baseY + 14;
    yield* this.fillSafe(dim, { x: sx, y: baseY, z: sz }, { x: sx + 31, y: baseY, z: sz + 31 }, "minecraft:quartz_block");

    if (!isAtrium) {
      yield* this.fillSafe(dim, { x: sx, y: floor2Y, z: sz }, { x: sx + 31, y: floor2Y, z: sz + 31 }, "minecraft:smooth_stone");
      for (const ox of [7, 23]) {
        for (const oz of [7, 23]) {
          yield* this.fillSafe(dim, { x: sx + ox, y: baseY + 1, z: sz + oz }, { x: sx + ox + 1, y: roofY - 1, z: sz + oz + 1 }, "minecraft:white_concrete");
        }
      }
      yield* this.fillSafe(dim, { x: sx + 12, y: baseY + 1, z: sz + 15 }, { x: sx + 19, y: baseY + 3, z: sz + 16 }, "minecraft:light_gray_concrete");
      yield* this.fillSafe(dim, { x: sx + 12, y: floor2Y + 1, z: sz + 15 }, { x: sx + 19, y: floor2Y + 3, z: sz + 16 }, "minecraft:light_gray_concrete");
      yield* this.fillSafe(dim, { x: sx, y: roofY, z: sz }, { x: sx + 31, y: roofY, z: sz + 31 }, "minecraft:light_gray_concrete");
    } else {
      yield* this.fillSafe(dim, { x: sx, y: floor2Y, z: sz }, { x: sx + 31, y: floor2Y, z: sz + 31 }, "minecraft:smooth_stone");
      yield* this.fillSafe(dim, { x: sx + 4, y: floor2Y, z: sz + 4 }, { x: sx + 27, y: floor2Y, z: sz + 27 }, "minecraft:air");
      yield* this.fillSafe(dim, { x: sx, y: roofY, z: sz }, { x: sx + 31, y: roofY, z: sz + 31 }, "minecraft:glass");
    }
  }

  private static *buildMallRampCell(dim: Dimension, sx: number, sz: number, baseY: number): Generator<void> {
    yield* this.buildMallFloorCell(dim, sx, sz, baseY, false);
    const floor2Y = baseY + 7;
    yield* this.fillSafe(dim, { x: sx + 13, y: floor2Y, z: sz + 10 }, { x: sx + 18, y: floor2Y, z: sz + 22 }, "minecraft:air");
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
    const roofY = baseY + 14;
    const edges: [Vector3, Vector3][] = [
      [{ x: minX + 1, y: baseY + 1, z: minZ + 1 }, { x: maxX - 1, y: roofY, z: minZ + 1 }],
      [{ x: minX + 1, y: baseY + 1, z: maxZ - 1 }, { x: maxX - 1, y: roofY, z: maxZ - 1 }],
      [{ x: minX + 1, y: baseY + 1, z: minZ + 1 }, { x: minX + 1, y: roofY, z: maxZ - 1 }],
      [{ x: maxX - 1, y: baseY + 1, z: minZ + 1 }, { x: maxX - 1, y: roofY, z: maxZ - 1 }],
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
        { x: to.x, y: baseY + BARRIER_HEIGHT, z: to.z },
        "minecraft:barrier"
      );
    }
  }

  private static *buildSkyHQ(dim: Dimension, hqY: number): Generator<void> {
    yield* this.fillSafe(dim, { x: -8, y: hqY, z: -8 }, { x: 7, y: hqY, z: 7 }, "minecraft:glass");
    yield* this.fillSafe(dim, { x: -8, y: hqY + 1, z: -8 }, { x: 7, y: hqY + 3, z: 7 }, "minecraft:light_blue_stained_glass");
    yield* this.fillSafe(dim, { x: -7, y: hqY + 1, z: -7 }, { x: 6, y: hqY + 3, z: 6 }, "minecraft:air");
    yield* this.fillSafe(dim, { x: -1, y: hqY, z: -1 }, { x: 0, y: hqY, z: 0 }, "minecraft:sea_lantern");
  }

  private static *fillSafe(dim: Dimension, from: Vector3, to: Vector3, blockId: string): Generator<void> {
    const minX = Math.min(from.x, to.x);
    const maxX = Math.max(from.x, to.x);
    const minY = Math.min(from.y, to.y);
    const maxY = Math.max(from.y, to.y);
    const minZ = Math.min(from.z, to.z);
    const maxZ = Math.max(from.z, to.z);

    const STEP_XZ = 32;
    const STEP_Y = 16;

    for (let x = minX; x <= maxX; x += STEP_XZ) {
      for (let y = minY; y <= maxY; y += STEP_Y) {
        for (let z = minZ; z <= maxZ; z += STEP_XZ) {
          const endX = Math.min(x + STEP_XZ - 1, maxX);
          const endY = Math.min(y + STEP_Y - 1, maxY);
          const endZ = Math.min(z + STEP_XZ - 1, maxZ);

          dim.fillBlocks(
            new BlockVolume({ x, y, z }, { x: endX, y: endY, z: endZ }),
            blockId,
            { ignoreChunkBoundErrors: true }
          );
          yield;
        }
      }
    }
  }
}
```

---

## 5. `main.ts` 配線と運用・連携制約

※ 現行の本番実装は [StageBuilder.ts](../behavior_packs/wt_addon/src/stage/StageBuilder.ts)・[StageMath.ts](../behavior_packs/wt_addon/src/utils/StageMath.ts)・[constants.ts](../behavior_packs/wt_addon/src/config/constants.ts)（`STAGE_BUILDER_CONFIG` / `STAGE_PRESETS` / `STAGE_ENVIRONMENTS`）に分離・集約されています。

### コマンド配線例
```mcfunction
# ステージと環境を指定して一括生成＋修復スナップショット保存
/scriptevent wt:build_arena riverbed fog_rain -60

# 環境のみを即時切り替え
/scriptevent wt:set_env night_blackout
```

### 既存モジュールとの連携上の注意
1. **状態永続化 (`DYNAMIC_PROPERTIES.STAGE_BUILDER_STATE`):** 選択中プリセット・環境・基準Y・生成済みフラグを World 動的プロパティへ保存し、`/reload` や再起動後も設定を維持する。
2. **スナップショット範囲 (`baseY - 1` の包含):** 河川敷（`riverbed`）の川底（`gravel`）を含めて正確に復元するため、`captureStage()` の最小Y座標には必ず `baseY - 1` を渡す。
3. **商業モール時のイルガー高度補正:** `StageBuilder.getCurrentPresetId() === "mall"` の場合、天井（`baseY + STAGE_BUILDER_CONFIG.MALL_ROOF_OFFSET_Y` = `baseY + 14`）への引っかかりを防ぐため、`NeighborSimManager` 側でイルガーのスポーンY座標を `baseY + STAGE_BUILDER_CONFIG.MALL_ILGAR_SPAWN_OFFSET_Y`（`baseY + 4`）に抑える。
4. **途中参加プレイヤーのフォグ同期:** `world.afterEvents.playerSpawn`（`initialSpawn === true`）で `StageBuilder.syncEnvironmentForPlayer(player)` を呼び出し、個人単位で濃霧フォグの同期漏れを防ぐ。
5. **ランダム生成・天空HQ⇔戦場ワープ:** `StageBuilder.buildRandomArena()` で現在と異なる組み合わせを4マップ×3環境（全12通り）から抽出し、`teleportToArena(player)` / `teleportToSkyHq(player)` で推奨前線ポイントおよび上空48mの司令室間を安全に往復できる（ベイルアウト中・生成中はロック）。
