# 128×128 テスト市街地自動生成仕様書（StageBuilder）

## 1. アーキテクチャ方針

本アドオンの戦闘規格（スナイパー射程・バムスターの当たり判定・`StageRepairManager` の分割区画）に完全に適合した白箱（グレイボックス）市街地をコマンド1発で構築するため、以下の設計を採用します。

1. **非同期ジョブ実行 (`system.runJob`):** ES6ジェネレータ関数を用いてティック予算内で段階的にブロックを配置し、サーバーフリーズ（Watchdog強制終了）を防止する。
2. **上限自動分割 (`fillSafe`):** `dimension.fillBlocks()` の1回あたり上限（32,768ブロック）を回避するため、内部で `32×16×32`（16,384ブロック）以下へ自動分割して `yield` する。
3. **修復基盤との一気通貫:** 市街地生成の完了直後に `StageRepairManager.captureStage()` を自動実行し、即座に破壊・自動修復テストへ移行できる状態を作る。

---

## 2. ステージ座標・レイアウト規格

| 項目 | 規格値・座標範囲 | 設計根拠（本アドオン仕様との整合） |
| :--- | :--- | :--- |
| **全体範囲** | `X: -64..63`, `Z: -64..63`（128×128） | `StageRepairManager` の `32×32` 分割でちょうど `4×4 = 16` 区画。スナイパー射程（84〜110m）を活かせる広さ |
| **大通り・道幅** | ビル間 `12m`（外階段を含め有効 `10m` 以上） | バムスター（幅 `2.6m`）のスタックを完全に防止 |
| **中央防衛広場** | `X: -16..15`, `Z: -16..15`（32×32） | ゲート発生台座（中央シーランタン）＋4方向に高さ `2m` の戦術遮蔽物を配置 |
| **周囲ビル群** | 周囲12区画（各 `18×18`、高さ `8m / 12m / 16m`） | 中空構造＋4mごとのガラス窓帯＋屋上胸壁。高低差によるグラスホッパー・バイパー・対空戦を成立させる |
| **屋上動線** | 各ビル南側面に幅 `2m` の直線外階段 | 通常ブロック（`polished_andesite`）段差で構成。全ビルドが屋上へ到達でき、幅2.6mのバムスターは登れない |
| **上空HQ（司令室）** | `X: -8..7`, `Z: -8..7`, `Y = baseY + 48` | ガラス床の司令室。試合後の退避時もステージ側のチャンクアンロードを防ぐ |
| **外周境界** | 外周ライン（赤コンクリート）＋バリア壁（高さ `38m`） | グラスホッパーやノックバックによる場外落下・脱走を防止 |

---

## 3. 実装設計 (`src/stage/StageBuilder.ts`)

```typescript
import { world, system, Dimension, Vector3, BlockVolume } from "@minecraft/server";
import { StageRepairManager } from "./StageRepairManager";

const HALF_SIZE = 64;     // 全体 128x128 (-64 ~ 63)
const SEG_SIZE = 32;      // 32x32 の 4x4 区画
const CLEAR_HEIGHT = 56;  // 上空HQを含めたクリア高さ
const BARRIER_HEIGHT = 38;
const HQ_OFFSET_Y = 48;

// 4x4区画ごとのビル高さ定義（0 = 中央広場エリアとして建築スキップ）
const DISTRICT_HEIGHTS: number[][] = [
  [16,  8, 12, 16],
  [12,  0,  0,  8],
  [ 8,  0,  0, 12],
  [16, 12,  8, 16],
];

export class StageBuilder {
  private static isBuilding = false;

  /**
   * 128x128のテスト用市街地を非同期ジョブで一括生成する
   * @param dimension 対象ディメンション
   * @param baseY 道路の基準Y座標（スーパーフラット標準は -60）
   * @param autoCapture 生成完了後に StageRepairManager へ自動保存するか
   */
  static buildArena(dimension: Dimension, baseY: number = -60, autoCapture: boolean = true): void {
    if (this.isBuilding) {
      world.sendMessage("§e[BUILDER] §f現在ステージを生成中です。");
      return;
    }

    this.isBuilding = true;
    world.sendMessage(`§b[BUILDER] §f128×128 テスト市街地の生成を開始します（基準Y=${baseY}）...`);

    system.runJob(this.buildJob(dimension, baseY, autoCapture));
  }

  private static *buildJob(dim: Dimension, baseY: number, autoCapture: boolean): Generator<void> {
    const minX = -HALF_SIZE;
    const maxX = HALF_SIZE - 1; // 63
    const minZ = -HALF_SIZE;
    const maxZ = HALF_SIZE - 1; // 63

    // 1. 空間クリア（空気）＆ 基礎路面（灰色コンクリート）
    yield* this.fillSafe(dim, { x: minX, y: baseY + 1, z: minZ }, { x: maxX, y: baseY + CLEAR_HEIGHT, z: maxZ }, "minecraft:air");
    yield* this.fillSafe(dim, { x: minX, y: baseY, z: minZ }, { x: maxX, y: baseY, z: maxZ }, "minecraft:gray_concrete");

    // 2. 十字の大通りセンターライン
    yield* this.fillSafe(dim, { x: -1, y: baseY, z: minZ + 2 }, { x: 0, y: baseY, z: maxZ - 2 }, "minecraft:light_gray_concrete");
    yield* this.fillSafe(dim, { x: minX + 2, y: baseY, z: -1 }, { x: maxX - 2, y: baseY, z: 0 }, "minecraft:light_gray_concrete");

    // 3. 中央防衛広場（32x32：X=-16..15, Z=-16..15）
    yield* this.buildCentralPlaza(dim, baseY);

    // 4. 周囲12区画のビル群（中空・窓・屋上手すり・外階段）
    for (let gx = 0; gx < 4; gx++) {
      for (let gz = 0; gz < 4; gz++) {
        const height = DISTRICT_HEIGHTS[gz][gx];
        if (height <= 0) continue;

        const segMinX = minX + gx * SEG_SIZE;
        const segMinZ = minZ + gz * SEG_SIZE;
        const bx1 = segMinX + 7;
        const bz1 = segMinZ + 7;
        const bx2 = bx1 + 17;
        const bz2 = bz1 + 17;

        yield* this.buildBuilding(dim, bx1, bz1, bx2, bz2, baseY, height);
      }
    }

    // 5. 外周の警戒ライン（赤コンクリート）＆ 透明バリア壁
    yield* this.buildPerimeterBarrier(dim, minX, maxX, minZ, maxZ, baseY);

    // 6. 上空HQ（司令室：Y = baseY + 48）
    yield* this.buildSkyHQ(dim, baseY + HQ_OFFSET_Y);

    this.isBuilding = false;
    world.sendMessage("§a[BUILDER] §f128×128 市街地ステージの生成が完了しました！");
    world.sendMessage(`§7[INFO] 推奨HQ座標: (0, ${baseY + HQ_OFFSET_Y + 1}, 0)`);

    // 7. 生成直後に自動修復用スナップショットを登録
    if (autoCapture) {
      StageRepairManager.captureStage(
        dim,
        { x: minX, y: baseY, z: minZ },
        { x: maxX, y: baseY + BARRIER_HEIGHT, z: maxZ }
      );
    }
  }

  private static *buildCentralPlaza(dim: Dimension, baseY: number): Generator<void> {
    yield* this.fillSafe(dim, { x: -16, y: baseY, z: -16 }, { x: 15, y: baseY, z: 15 }, "minecraft:smooth_stone");
    yield* this.fillSafe(dim, { x: -2, y: baseY, z: -2 }, { x: 1, y: baseY, z: 1 }, "minecraft:sea_lantern");

    const covers: [Vector3, Vector3][] = [
      [{ x: -4, y: baseY + 1, z: -10 }, { x: 3, y: baseY + 2, z: -10 }],
      [{ x: -4, y: baseY + 1, z:  9 }, { x: 3, y: baseY + 2, z:  9 }],
      [{ x: -10, y: baseY + 1, z: -4 }, { x: -10, y: baseY + 2, z: 3 }],
      [{ x:  9, y: baseY + 1, z: -4 }, { x:  9, y: baseY + 2, z: 3 }],
    ];
    for (const [from, to] of covers) {
      yield* this.fillSafe(dim, from, to, "minecraft:stone_bricks");
    }
  }

  private static *buildBuilding(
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

    // 南側壁面（z2 + 1）に幅2ブロックの直線外階段を生成
    for (let step = 0; step < height; step++) {
      const sx = x1 + step;
      const sy = baseY + 1 + step;
      yield* this.fillSafe(dim, { x: sx, y: sy, z: z2 + 1 }, { x: sx, y: sy, z: z2 + 2 }, "minecraft:polished_andesite");
    }
    yield* this.fillSafe(dim, { x: x1 + height - 1, y: topY + 1, z: z2 }, { x: x1 + height, y: topY + 1, z: z2 }, "minecraft:air");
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

## 4. `main.ts` への配線と初回セットアップ手順

### コマンド購読 (`src/main.ts`)
```typescript
system.afterEvents.scriptEventReceive.subscribe((event) => {
  const dim = world.getDimension("overworld");

  if (event.id === "wt:build_arena") {
    const baseY = event.message ? parseInt(event.message, 10) : -60;
    StageBuilder.buildArena(dim, isNaN(baseY) ? -60 : baseY, true);
  }
  if (event.id === "wt:capture_stage") {
    const baseY = event.message ? parseInt(event.message, 10) : -60;
    StageRepairManager.captureStage(dim, { x: -64, y: baseY, z: -64 }, { x: 63, y: baseY + 38, z: 63 });
  }
  if (event.id === "wt:repair_stage") {
    StageRepairManager.repairStage(event.message === "all");
  }
});
```

### 初回ワールド構築コマンド
1. 自然湧き・時間・天候を固定し、ステージ範囲を常時読み込みに登録する：
   ```mcfunction
   /gamerule doMobSpawning false
   /gamerule doDaylightCycle false
   /gamerule doWeatherCycle false
   /time set day
   /tickingarea add -64 -60 -64 63 0 63 wt_arena
   ```
2. 市街地生成＋修復用スナップショット保存を一括実行する：
   ```mcfunction
   /scriptevent wt:build_arena -60
   ```
3. `src/config/constants.ts` の `HQ_LOCATION` を生成された上空司令室（`{ x: 0, y: -11, z: 0 }`）へ同期する。

---

## 5. 運用・カスタマイズ指針

* **白箱から本番マップへの移行:** 生成後に手作業でビルの装飾（給水塔・看板・公園化等）を加えた場合は、`/scriptevent wt:capture_stage -60` を再実行して修復スナップショットを上書き更新する。
* **軽量ブロックの維持:** ストラクチャー復元時のスパイクを防ぐため、手作業で装飾を加える際もチェスト・額縁・看板・ドア等のブロックエンティティの大量配置は避けること。
