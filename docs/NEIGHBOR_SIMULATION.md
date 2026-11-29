# ネイバー戦闘シミュレーション仕様書（Minecraft統合版アドオン）

## 1. アーキテクチャ方針（ハイブリッド設計）

計算負荷の抑制と原作ギミックの再現を両立するため、**エンティティJSON（バニラAI）**と**Script API**で責務を明確に分離します。

* **エンティティJSON (`entities/*.json`):** 物理サイズ、HP、移動速度、ノックバック耐性、経路探索、近接攻撃モーション。
* **Script API (`simulation/` & `triggers/BulletSystem.ts`):** ウェーブ進行管理、ゲート演出、**装甲値によるダメージ無効化判定**、敵専用砲撃・誘導弾の制御。

---

## 2. トリオン兵の基本仕様

| 識別子 | 名称 | 役割 | HP | 移動速度 | 装甲値（無効化閾値） | 固有ギミック |
| :--- | :--- | :--- | :---: | :---: | :---: | :--- |
| `wt:marmod` | モールモッド | 高速・近接 | 30 | 0.42 | 0 | `leap_at_target` による飛びかかり強襲 |
| `wt:rad` | ラッド | 小型偵察・攪乱 | 18 | 0.44 | 0 | 半径10m以内の接近対象から確率でトリオン攪乱（-12） |
| `wt:dog` | ドグ | 群れ・高速突撃 | 24 | 0.45 | 0 | 群れ連携（12m以内に2体以上）で移動速度バフ（Speed）を獲得 |
| `wt:idra` | アイドラ | 人型・連携射撃 | 65 | 0.32 | 4 | 複数連携（16m以内）で盾防御バフ＋集中誘導射撃 |
| `wt:bamster` | バムスター | 大型・砲撃 | 120 | 0.20 | 5 | 高ノックバック耐性(0.9)、爆発性直線砲撃 |
| `wt:ilgar` | イルガー | 大型・爆撃 | 160 | 0.24 | 8 | 爆撃砲撃＋HP 35%以下で3秒赤色テレグラフ自爆（半径8.5m・威力24） |
| `wt:bander` | バンダー | 大型・拡散砲撃 | 140 | 0.22 | 10 | 装甲値10・3方向拡散砲撃（A級防衛／大規模侵攻に登場） |
| `wt:rabit` | ラービット | 精鋭・高装甲 | 80 | 0.30 | 15 | 低威力弾（アステロイド単発等）を完全無効化 |

### 共通JSON設計ルール
* **`minecraft:type_family` の統一:** 全トリオン兵に `["trion_soldier", "neighbor", "monster"]` を付与し、Script APIや味方NPCからの一括検索・ターゲティングを可能にする。
* **バッグワーム連携:** `nearest_attackable_target` のフィルターに `"test": "has_tag", "operator": "!=", "value": "wt_stealth"` を組み込み、ステルス中のプレイヤーを索敵対象外とする。

---

## 3. シミュレーション管理 (`src/simulation/NeighborSimManager.ts`)

### ウェーブ構成（3段階難易度選択対応）
`LoadoutMenu` の「難易度選択」から以下の3モードを切り替えられます：
* **B級訓練 (`b_rank` / 既定):**
  * **Wave 1:** `wt:marmod` × 3
  * **Wave 2:** `wt:idra` × 2, `wt:bamster` × 1
  * **Wave 3:** `wt:bamster` × 1, `wt:ilgar` × 1, `wt:rabit` × 1
* **A級防衛 (`a_rank`):** 精鋭増援＆イルガー・ラービット複数編成
* **大規模侵攻 (`invasion`):** 高難度編成＋**Wave 3 に黒トリガー／遠征部隊ボス（ハイレイン・ヴィザ・エネドラ・ガトリン・ランバネインからランダム）が戦場へ乱入**

### コア実装
```typescript
import { world, Entity, Vector3 } from "@minecraft/server";
import { BulletSystem } from "../triggers/BulletSystem";

export type SimState = "idle" | "running" | "cleared" | "failed";

const ARMOR_THRESHOLD: Record<string, number> = {
  "wt:marmod": 0,
  "wt:bamster": 5,
  "wt:rabit": 15,
};

export class NeighborSimManager {
  private static state: SimState = "idle";
  private static currentWave = 0;
  private static activeEnemyIds = new Set<string>();
  private static spawnOrigin: Vector3 = { x: 0, y: 100, z: 30 };

  static start(origin: Vector3): void {
    this.spawnOrigin = origin;
    this.state = "running";
    this.currentWave = 1;
    this.activeEnemyIds.clear();

    world.sendMessage("§c[ALERT] §fゲート発生！ネイバー侵攻シミュレーション（Wave 1）を開始します。");
    this.spawnWave(1);
  }

  private static spawnWave(wave: number): void {
    const dim = world.getDimension("overworld");
    const composition =
      wave === 1
        ? ["wt:marmod", "wt:marmod", "wt:marmod"]
        : wave === 2
        ? ["wt:marmod", "wt:marmod", "wt:bamster"]
        : ["wt:bamster", "wt:rabit"];

    dim.spawnParticle("minecraft:portal_reverse_particle", this.spawnOrigin);
    dim.playSound("mob.endermen.portal", this.spawnOrigin);

    for (const typeId of composition) {
      const offsetPos = {
        x: this.spawnOrigin.x + (Math.random() - 0.5) * 6,
        y: this.spawnOrigin.y,
        z: this.spawnOrigin.z + (Math.random() - 0.5) * 6,
      };
      const enemy = dim.spawnEntity(typeId, offsetPos);
      this.activeEnemyIds.add(enemy.id);
    }
  }

  // 各攻撃モジュール（Kogetsu, BulletSystem, SniperSystem）のダメージ適用直前に呼び出す
  static canPenetrateArmor(target: Entity, rawDamage: number): boolean {
    const threshold = ARMOR_THRESHOLD[target.typeId] ?? 0;
    if (rawDamage < threshold) {
      target.dimension.playSound("random.anvil_land", target.location, { pitch: 1.8, volume: 0.6 });
      target.dimension.spawnParticle("minecraft:basic_smoke_particle", target.location);
      return false;
    }
    return true;
  }

  // main.ts の低頻度ループ（20ティック＝1秒ごと）から呼び出す
  static tick(): void {
    if (this.state !== "running") return;

    for (const id of Array.from(this.activeEnemyIds)) {
      const enemy = world.getEntity(id);
      if (!enemy || !enemy.isValid) {
        this.activeEnemyIds.delete(id);
        continue;
      }

      // バムスターの遠距離砲撃（25%確率／秒）
      if (enemy.typeId === "wt:bamster" && Math.random() < 0.25) {
        const players = enemy.dimension.getPlayers({ location: enemy.location, maxDistance: 35 });
        if (players.length > 0) {
          BulletSystem.spawnEnemyShot(enemy, players[0], "cannon");
        }
      }
    }

    if (this.activeEnemyIds.size === 0) {
      if (this.currentWave < 3) {
        this.currentWave++;
        world.sendMessage(`§e[SYSTEM] §fWave ${this.currentWave - 1} 殲滅完了。次のゲートが開きます...`);
        this.spawnWave(this.currentWave);
      } else {
        this.state = "cleared";
        world.sendMessage("§a[MISSION CLEAR] §f全ネイバーの撃破を確認しました！");
      }
    }
  }
}
```

---

## 4. 敵AI用仮想弾丸の拡張仕様 (`src/triggers/BulletSystem.ts`)

既存の仮想弾丸エンジンを拡張し、敵エンティティからの砲撃・誘導弾を同一ループで処理します。

### 追加フィールド (`VirtualBullet`)
* `isEnemyShot: boolean` — 敵弾識別フラグ（敵同士のフレンドリーファイア防止に使用）
* `explosionRadius?: number` — 着弾時の爆発半径（ブロック着弾時のみ地形破壊を有効化）

### 発射・着弾ルール
1. **自爆防止オフセット:** 発射起点は `attacker.location.y + 2.2`（砲口付近）とし、さらに進行方向へ `1.8` ブロック前進させた位置にスポーンする。
2. **味方貫通:** `isEnemyShot === true` の場合、エンティティ衝突判定は `Player` のみを対象とし、他のトリオン兵を貫通させる。
3. **シールド連携:** プレイヤー直撃時は `Shield.tryBlock()` を経由し、防御失敗時のみ `TrionManager.consume()` と `BailoutSystem.checkAndTrigger()` を実行する。
4. **視覚識別:** プレイヤー弾（緑・青系）と明確に分けるため、敵弾は赤・オレンジ系（`minecraft:lava_particle` 等）で描画する。

---

## 5. 運用・バランス調整・実装済み拡張仕様

* **予備動作（テレグラフ）:** 砲撃発射前に 15ティック（0.75秒）の溜め時間・警告音・赤熱粒子収束を挟み、プレイヤーがシールドやグラスホッパーで対処できる余地を確保しています。
* **大型Mobのスタック対策:** バムスター（幅2.6m）がターゲット追跡中に3秒以上移動停滞した場合、進行方向のブロックを小規模爆発（半径 `1.8`）で破砕するフォールバック処理を `NeighborSimManager` に組み込んでいます。
* **失敗条件の拡張:** 参加プレイヤー全員のベイルアウトに加え、端末メニューの「防衛拠点モード」から現在地を防衛目標に設定し、敵侵入（半径 `3.5m` 以内）で失敗となるルールに対応しています。
* **戦闘リザルト＆ランク評価システム (`BattleStatsTracker.ts` / `BattleRank.ts`):**
  * シミュレーション開始〜クリア／失敗までの経過時間・撃破数・消費トリオン量・ベイルアウト回数を自動集計し、難易度倍率（B級訓練 `1.0x` / A級防衛 `1.2x` / 大規模侵攻 `1.5x`）を反映したスコアと **S / A / B / C 評価ランク** をチャットへ通知します。
  * 直近5件の戦績およびミッション別自己ベストスコアはワールドの DynamicProperty (`wt:battle_history`) に永続化され、ボーダー設定端末の「戦闘リザルト履歴（ランク評価）」からいつでも確認できます。
* **起動UI・HUD・レーダー・カスタム3Dモデル:**
  * ボーダー設定端末（`wt:terminal` / `LoadoutMenu.ts`）に「ネイバー戦闘シミュレーション」メニュー（前方18m開始・防衛拠点モード・5秒後足元開門・強制停止）を搭載。
  * `Bagworm.ts` と `wt_stealth` タグを連動させ、ステルス中のプレイヤーはトリオン兵の索敵およびバムスター砲撃対象から除外されます。
  * `RadarSystem.ts` でトリオン兵を方位レーダーへ投影し、`HudManager.ts` の1行目に稼働中ウェーブと残敵数（`[WX/3:残敵]`）を表示します。
  * Resource Pack に3種それぞれの専用3Dジオメトリ・アニメーション・プロシージャル生成テクスチャ（`tools/generate_textures.mjs`）および敵弾用パーティクル（`wt:enemy_trion_trail`）を同梱しています。
