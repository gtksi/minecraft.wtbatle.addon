# ステージ自動修復システム仕様書（StageRepairManager）

## 1. アーキテクチャ方針

バムスターの砲撃やイルガーの自爆等で破壊された市街地ステージを、TPS低下（ラグスパイク）を起こさず原状回復するため、以下の3原則を `src/stage/StageRepairManager.ts` に実装します。

1. **区画分割スナップショット:** ステージ範囲を `32×64×32` ブロック以下のセグメントへ自動分割し、`world.structureManager`（`StructureSaveMode.World`）へ永続保存する。
2. **差分破損追跡（Dirty Tracking）:** 戦闘中に爆発・ブロック破壊が発生した区画IDのみを記録し、試合後は破損区画だけをピンポイント復元する。
3. **非同期・段階復元:** 試合終了後にプレイヤーを本部へ退避させ、残留エンティティを掃除したうえで、`4 ticks (0.2秒)` ごとに1区画ずつ復元する。

---

## 2. 処理ライフサイクルと定数

| パラメータ / 項目 | 設定値・仕様 | 設計意図 |
| :--- | :--- | :--- |
| **分割サイズ** | `32 × 64 × 32` ブロック | `structureManager` のサイズ上限回避と1回あたりの配置負荷軽減 |
| **保存モード** | `StructureSaveMode.World` | ワールドデータ内への永続化（再起動後も復元可能） |
| **保存対象** | `includeBlocks: true`, `includeEntities: false` | ドロップアイテムやMobをスナップショットに焼き込まない |
| **配置間隔** | `4 ticks (0.2秒)` / 区画 | サーバーのフレームスパイクおよびチャンク再描画遅延の防止 |
| **メタデータ保存先** | `world` Dynamic Property (`wt:stage_repair_meta`) | ステージ範囲・区画IDリストの永続管理 |

---

## 3. 実装設計 (`src/stage/StageRepairManager.ts`)

```typescript
import {
  world,
  system,
  Dimension,
  Vector3,
  StructureSaveMode,
} from "@minecraft/server";
import { HQ_LOCATION } from "../config/constants";

const STAGE_META_KEY = "wt:stage_repair_meta";
const SEG_SIZE_XZ = 32;
const SEG_SIZE_Y = 64;
const PLACE_INTERVAL_TICKS = 4; // 0.2秒ごとに1区画を復元（スパイク防止）

interface SegmentInfo {
  id: string;        // 名前空間付き一意ID（例: "wt_stage:seg_0_0_0"）
  origin: Vector3;   // 区画の最小座標（place時の基準点）
  max: Vector3;      // 区画の最大座標
}

interface StageMeta {
  dimensionId: string;
  min: Vector3;
  max: Vector3;
  segments: SegmentInfo[];
}

export class StageRepairManager {
  private static isRepairing = false;
  private static dirtySegmentIds = new Set<string>();

  /**
   * 1. 事前準備：ステージ全体を分割してワールドへ永続保存する（初期構築・改築時に実行）
   */
  static captureStage(dimension: Dimension, cornerA: Vector3, cornerB: Vector3): void {
    const min: Vector3 = {
      x: Math.floor(Math.min(cornerA.x, cornerB.x)),
      y: Math.floor(Math.min(cornerA.y, cornerB.y)),
      z: Math.floor(Math.min(cornerA.z, cornerB.z)),
    };
    const max: Vector3 = {
      x: Math.floor(Math.max(cornerA.x, cornerB.x)),
      y: Math.floor(Math.max(cornerA.y, cornerB.y)),
      z: Math.floor(Math.max(cornerA.z, cornerB.z)),
    };

    // 既存スナップショットの削除（上書きエラー防止）
    const oldMeta = this.loadMeta();
    if (oldMeta) {
      for (const seg of oldMeta.segments) {
        world.structureManager.delete(seg.id);
      }
    }

    const segments: SegmentInfo[] = [];
    let ix = 0;
    for (let x = min.x; x <= max.x; x += SEG_SIZE_XZ, ix++) {
      let iy = 0;
      for (let y = min.y; y <= max.y; y += SEG_SIZE_Y, iy++) {
        let iz = 0;
        for (let z = min.z; z <= max.z; z += SEG_SIZE_XZ, iz++) {
          const segOrigin: Vector3 = { x, y, z };
          const segMax: Vector3 = {
            x: Math.min(x + SEG_SIZE_XZ - 1, max.x),
            y: Math.min(y + SEG_SIZE_Y - 1, max.y),
            z: Math.min(z + SEG_SIZE_XZ - 1, max.z),
          };
          const id = `wt_stage:seg_${ix}_${iy}_${iz}`;  world.structureManager.createFromWorld(id, dimension, segOrigin, segMax, { saveMode: StructureSaveMode.World, includeBlocks: true, includeEntities: false, });  segments.push({ id, origin: segOrigin, max: segMax }); } } }  const meta: StageMeta = { dimensionId: dimension.id, min, max, segments, }; world.setDynamicProperty(STAGE_META_KEY, JSON.stringify(meta)); this.dirtySegmentIds.clear();  world.sendMessage(`§a[STAGE] §fステージのスナップショットを保存しました（全 ${segments.length} 区画）。`);
  }

  /**
   * 2. 戦闘中の破損記録：爆発やブロック破壊が起きた座標の区画をマークする
   */
  static markDirtyAt(location: Vector3, radius: number = 4): void {
    const meta = this.loadMeta();
    if (!meta) return;

    for (const seg of meta.segments) {
      const intersects =
        location.x + radius >= seg.origin.x &&
        location.x - radius <= seg.max.x &&
        location.y + radius >= seg.origin.y &&
        location.y - radius <= seg.max.y &&
        location.z + radius >= seg.origin.z &&
        location.z - radius <= seg.max.z;

      if (intersects) {
        this.dirtySegmentIds.add(seg.id);
      }
    }
  }

  /**
   * 3. 非同期・分割復元（forceAll = true で全区画、false で破損区画のみ復元）
   */
  static repairStage(forceAll: boolean = false, onComplete?: () => void): void {
    if (this.isRepairing) {
      world.sendMessage("§e[STAGE] §f現在ステージ修復を実行中です。");
      return;
    }

    const meta = this.loadMeta();
    if (!meta) {
      world.sendMessage("§c[STAGE] §fスナップショットが未登録です。先に captureStage を実行してください。");
      return;
    }

    const targets = forceAll
      ? meta.segments
      : meta.segments.filter((s) => this.dirtySegmentIds.has(s.id));

    if (targets.length === 0) {
      world.sendMessage("§b[STAGE] §f修復が必要な破損区画はありません。");
      onComplete?.();
      return;
    }

    this.isRepairing = true;
    const dim = world.getDimension(meta.dimensionId);

    // 3-1. プレイヤーの安全退避（復元ブロックへの埋まり窒息防止）
    for (const player of world.getAllPlayers()) {
      player.teleport(HQ_LOCATION);
    }

    // 3-2. ステージ内の残留ドロップアイテム・残存トリオン兵・デコイを一括掃除
    this.cleanupStageEntities(dim, meta);

    // 3-3. 4ティックごとに1区画ずつ非同期復元
    let index = 0;
    const total = targets.length;
    const runId = system.runInterval(() => {
      if (index >= total) {
        system.clearRun(runId);
        this.dirtySegmentIds.clear();
        this.isRepairing = false;
        world.sendMessage(`§a[STAGE] §fステージ修復完了（${total} 区画を原状回復）。`); onComplete?.(); return; }  const seg = targets[index]; world.structureManager.place(seg.id, dim, seg.origin, { includeBlocks: true, includeEntities: false, });  index++; const pct = Math.floor((index / total) * 100); for (const p of world.getAllPlayers()) { p.onScreenDisplay.setActionBar(`§b[STAGE] ステージ修復中... ${index}/${total} (${pct}%)`);
      }
    }, PLACE_INTERVAL_TICKS);
  }

  private static cleanupStageEntities(dim: Dimension, meta: StageMeta): void {
    const center: Vector3 = {
      x: (meta.min.x + meta.max.x) / 2,
      y: (meta.min.y + meta.max.y) / 2,
      z: (meta.min.z + meta.max.z) / 2,
    };
    const maxRadius =
      Math.hypot(meta.max.x - meta.min.x, meta.max.z - meta.min.z) / 2 + 16;

    for (const item of dim.getEntities({ type: "minecraft:item", location: center, maxDistance: maxRadius })) {
      item.remove();
    }
    for (const family of ["trion_soldier", "wt_decoy"]) {
      for (const mob of dim.getEntities({ families: [family], location: center, maxDistance: maxRadius })) {
        mob.remove();
      }
    }
  }

  private static loadMeta(): StageMeta | null {
    const raw = world.getDynamicProperty(STAGE_META_KEY);
    if (typeof raw !== "string") return null;
    try {
      return JSON.parse(raw) as StageMeta;
    } catch {
      return null;
    }
  }

  static isBusy(): boolean {
    return this.isRepairing;
  }
}
```

---

## 4. 既存モジュールへの接続ポイント

1. **破壊イベントの自動フック (`main.ts` / `BulletSystem.ts`):**
   `world.afterEvents.explosion`（または `beforeEvents.explosion`）を購読し、爆発発生座標に対して `StageRepairManager.markDirtyAt(loc, radius)` を呼び出す。
2. **エスクードとの実行順序（競合防止）:**
   試合終了時は、必ず **①エスクードの全タイマーをキャンセル・クリア → ②`StageRepairManager.repairStage(false)` を実行** の順で処理し、修復中のブロック上書き競合を防ぐ。
3. **`WaveDirector` との連携:**
   ミッションクリア／失敗時の終了処理から `StageRepairManager.repairStage(false)` を実行し、`StageRepairManager.isBusy() === true` の間は次回のシミュレーション開始をブロックする。
4. **管理者コマンド (`/scriptevent`):**
   `wt:capture_stage`（スナップショット登録）および `wt:repair_stage`（`forceAll = true` による強制全区画復元）を `main.ts` に配線する。

---

## 5. 運用上の重要制約

* **未ロードチャンク対策 (`tickingarea`):**
  プレイヤー全員を遠方の本部へ退避させるとステージ側のチャンクがアンロードされ、復元遅延やアイテム掃除漏れが発生する。ステージ範囲へ `/tickingarea add <min> <max> wt_arena` を設定するか、本部をステージのシミュレーション距離内（上空等）に配置すること。
