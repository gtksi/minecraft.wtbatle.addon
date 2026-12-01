# PvE動的難易度スケーリング・再出撃ルール仕様書（ソロ〜3人向け）

## 1. 設計方針

1〜3人協力プレイのPvE（ネイバー戦）において、処理負荷の爆発や難易度破綻を防ぎつつリプレイ性を高めるため、以下の3原則を `src/simulation/WaveDirector.ts` に統合します。

1. **3軸非線形スケーリング:** 参加人数に応じて大型・精鋭Mobを単純倍増させず、「雑魚湧き数」「精鋭・大型の仮想HP倍率」「スキル回転率」の3軸へ負荷を分散する。
2. **トリオン収支の循環設計:** 高コストトリガー（アイビス・合成弾等）の長期戦運用を成立させるため、ウェーブ間部分回復と撃破時チーム還元を組み合わせる。
3. **共有ストック＋再構築タイマー:** 協力プレイ時の早期離脱による待ち時間ストレスを解消しつつ、全滅リスクの緊張感を維持する。

---

## 2. 参加人数別スケーリングテーブル

| 参加人数 | 雑魚湧き数倍率<br>（モールモッド） | 精鋭・大型の仮想HP倍率<br>（バムスター／イルガー／ラービット） | 敵スキル回転率<br>（砲撃・爆撃頻度） | チーム再構築ストック<br>（共有残機） | 再出撃待機時間 |
| :---: | :---: | :---: | :---: | :---: | :---: |
| **1人（ソロ）** | `1.0倍` | `1.0倍` | `1.0倍`（標準） | `2` | `10秒` |
| **2人協力** | `1.4倍` | `1.4倍` | `1.2倍` | `3` | `15秒` |
| **3人協力** | `1.8倍` | `1.85倍` | `1.35倍` | `4` | `15秒` |

---

## 3. 4種トリオン兵と5ウェーブ構成

既存の全19種トリガー（近接・対空・装甲破壊・面制圧）が順に機能するよう、段階的に敵構成を解禁します。

| Wave | 基本編成（ソロ基準） | 狙い・要求される戦術 |
| :---: | :--- | :--- |
| **Wave 1** | モールモッド × 4 | 基礎機動・群れ捌き（弧月・スコーピオン・スパイダー等） |
| **Wave 2** | モールモッド × 3 ＋ バムスター（装甲5） × 1 | 砲撃への防御・ヘイト管理（シールド・エスクード・ダミービーコン） |
| **Wave 3** | イルガー（装甲8・飛行型） × 2 ＋ モールモッド × 2 | 対空戦・空中迎撃（スナイパー・シューター・グラスホッパー） |
| **Wave 4** | ラービット（装甲15） × 1 ＋ バムスター × 1 ＋ モールモッド × 2 | 重装甲突破（アイビス・ギムレット・スタアメーカー＋近接装甲削り） |
| **Wave 5** | ラービット × 1 ＋ イルガー × 2 ＋ バムスター × 1 | 総力戦（または黒トリガーボス戦へ移行） |

* **イルガー固有ギミック（大破特攻）:** HPが `25%` 未満になると装甲が `8 → 0` へ低下し、移動速度上昇状態で最寄りプレイヤーへ自爆特攻を仕掛ける（5秒後または接近時に大爆発）。空中で撃ち落とす優先目標として機能させる。

---

## 4. トリオン回復・インターバル仕様

1. **ウェーブクリア時の部分回復:** 生存中の全プレイヤーのトリオンを **最大値の50%** 回復（全回復にしないことで温存の戦略性を維持）。
2. **撃破時のチーム還元ボーナス:** 敵撃破時、戦闘中の全生存プレイヤーへ一定量のトリオンを還元（サポート役の枯渇防止）。
   * モールモッド: `+10` / バムスター・イルガー: `+25` / ラービット: `+40`
3. **インターバル（15秒）と装備変更解禁:** ウェーブ間に15秒のインターバルと次ウェーブの敵予告を挿入。インターバル中のみ `wt:terminal` からのロードアウト変更を許可する。

---

## 5. ベイルアウト後の再出撃・敗北ルール

* **トリオン再構築（リスポーン）:** ベイルアウト時に共有ストックを `1` 消費して本部へ転送。待機時間（ソロ10秒／マルチ15秒）経過後、**トリオン75%** の状態で戦線へ自動再転送。
* **ウェーブ突破救済:** ストック切れで戦線離脱していたプレイヤーも、残った味方がウェーブをクリアすれば **トリオン50%** で自動復帰。
* **ミッション失敗条件:**
  * **2〜3人協力:** 生存プレイヤーが同時に `0名` になった瞬間に失敗（誰か1人が15秒間耐えれば復帰可能）。
  * **ソロ:** ストック `0` の状態でベイルアウトした瞬間に失敗（ストックがある間は10秒後に自動復帰）。

---

## 6. 実装設計 (`src/simulation/WaveDirector.ts`)

Script APIではスポーン済みエンティティの最大HP直接変更が困難なため、仮想HP倍率は `CombatResolver` 側で最終ダメージへ逆数（`1 / enemyHpMult`）を掛ける方式で実現します。

```typescript
import { world, Player, Entity, Vector3 } from "@minecraft/server";
import { TrionManager } from "../core/TrionManager";
import { PROP_KEYS } from "../config/constants";

interface ScalingProfile {
  mobCountMult: number;
  enemyHpMult: number;      // CombatResolver 側で damage / enemyHpMult として適用
  skillRateMult: number;
  initialStock: number;
  respawnSec: number;
}

const SCALING_TABLE: Record<number, ScalingProfile> = {
  1: { mobCountMult: 1.0, enemyHpMult: 1.0,  skillRateMult: 1.0,  initialStock: 2, respawnSec: 10 },
  2: { mobCountMult: 1.4, enemyHpMult: 1.4,  skillRateMult: 1.2,  initialStock: 3, respawnSec: 15 },
  3: { mobCountMult: 1.8, enemyHpMult: 1.85, skillRateMult: 1.35, initialStock: 4, respawnSec: 15 },
};

const KILL_TRION_REWARD: Record<string, number> = {
  "wt:marmod": 10,
  "wt:bamster": 25,
  "wt:ilgar": 25,
  "wt:rabit": 40,
};

interface RespawnEntry {
  playerId: string;
  remainingSec: number;
}

export type WaveState = "idle" | "interval" | "fighting";

export class WaveDirector {
  private static state: WaveState = "idle";
  private static currentWave = 0;
  private static intervalSec = 0;
  private static teamStock = 0;
  private static profile: ScalingProfile = SCALING_TABLE[1];

  private static activeEnemies = new Set<string>();
  private static downedPlayers = new Map<string, RespawnEntry>();
  private static permanentOut = new Set<string>();
  private static battleCenter: Vector3 = { x: 0, y: 100, z: 0 };

  static startSimulation(participants: Player[], center: Vector3): void {
    const count = Math.min(3, Math.max(1, participants.length));
    this.profile = SCALING_TABLE[count];
    this.teamStock = this.profile.initialStock;
    this.battleCenter = center;
    this.currentWave = 1;
    this.downedPlayers.clear();
    this.permanentOut.clear();
    this.activeEnemies.clear();

    world.sendMessage(
      `§b[SYSTEM] §fPvEシミュレーション開始（${count}名編成 / 残機ストック: ${this.teamStock}）`
    );
    this.beginInterval(5);
  }

  static getState(): WaveState {
    return this.state;
  }

  static getSkillRateMultiplier(): number {
    return this.state === "fighting" ? this.profile.skillRateMult : 1.0;
  }

  // CombatResolver の「装甲貫通判定後」の最終ダメージへ掛け合わせる倍率
  static getDamageMultiplierForEnemy(): number {
    return this.state === "fighting" ? 1 / this.profile.enemyHpMult : 1.0;
  }

  // world.afterEvents.entityDie から呼び出す
  static onEnemyDefeated(deadEntity: Entity): void {
    if (!this.activeEnemies.has(deadEntity.id)) return;
    this.activeEnemies.delete(deadEntity.id);

    const reward = KILL_TRION_REWARD[deadEntity.typeId] ?? 10;
    for (const p of world.getAllPlayers()) {
      if (p.getDynamicProperty(PROP_KEYS.IS_COMBAT_BODY)) {
        TrionManager.recover(p, reward);
      }
    }
  }

  // BailoutSystem.executeBailout から呼び出す
  static onPlayerBailout(player: Player): void {
    if (this.state !== "fighting") return;

    if (this.teamStock > 0) {
      this.teamStock--;
      this.downedPlayers.set(player.id, {
        playerId: player.id,
        remainingSec: this.profile.respawnSec,
      });
      world.sendMessage(
        `§e[REBUILD] §f${player.name} がベイルアウト！残りストック: §c${this.teamStock} §7（${this.profile.respawnSec}秒後に再出撃）`
      );
    } else {
      this.permanentOut.add(player.id);
      world.sendMessage(
        `§c[CRITICAL] §f${player.name} が戦線離脱（ストック切れ・ウェーブ突破まで復帰不可）`
      );
    }

    this.checkTotalWipe();
  }

  // main.ts の低頻度ループ（20ティック＝1秒ごと）から呼び出す
  static tick1Sec(): void {
    if (this.state === "idle") return;

    if (this.state === "interval") {
      this.intervalSec--;
      if (this.intervalSec <= 0) {
        this.spawnCurrentWave();
      } else if (this.intervalSec === 10 || this.intervalSec <= 3) {
        world.sendMessage(`§e[WAVE ${this.currentWave}] §fゲート発生まであと ${this.intervalSec}秒...`);
      }
      return;
    }

    for (const [id, entry] of this.downedPlayers.entries()) {
      entry.remainingSec--;
      if (entry.remainingSec <= 0) {
        this.downedPlayers.delete(id);
        this.redeployPlayer(id, 0.75);
      }
    }

    if (this.activeEnemies.size === 0) {
      this.onWaveCleared();
    }
  }

  private static onWaveCleared(): void {
    if (this.currentWave >= 5) {
      this.state = "idle";
      world.sendMessage("§a§l[MISSION CLEAR] §f全5ウェーブのネイバー撃退に成功しました！");
      return;
    }

    for (const p of world.getAllPlayers()) {
      if (this.permanentOut.has(p.id)) {
        this.permanentOut.delete(p.id);
        this.redeployPlayer(p.id, 0.5);
      } else if (p.getDynamicProperty(PROP_KEYS.IS_COMBAT_BODY)) {
        TrionManager.recoverRatio(p, 0.5);
      }
    }

    this.currentWave++;
    this.beginInterval(15);
  }

  private static beginInterval(sec: number): void {
    this.state = "interval";
    this.intervalSec = sec;
    const hint =
      this.currentWave === 3
        ? "§c【予告】飛行型イルガー（装甲8）接近！対空・貫通装備を推奨"
        : this.currentWave === 4
        ? "§c【予告】重装甲ラービット（装甲15）接近！高貫通・デバフ連携を推奨"
        : `§bWave ${this.currentWave} に備えて態勢を整えてください`;
    world.sendMessage(`§e[INTERVAL ${sec}s] ${hint}`);
  }

  private static redeployPlayer(playerId: string, trionRatio: number): void {
    const player = world.getEntity(playerId) as Player | undefined;
    if (!player || !player.isValid()) return;

    player.setDynamicProperty(PROP_KEYS.IS_COMBAT_BODY, true);
    TrionManager.setRatio(player, trionRatio);
    player.teleport(this.battleCenter);
    player.playSound("beacon.activate");
    player.sendMessage("§b[REDEPLOY] §fトリオン再構築完了。戦線へ復帰しました！");
  }

  private static checkTotalWipe(): void {
    const aliveCount = world
      .getAllPlayers()
      .filter((p) => p.getDynamicProperty(PROP_KEYS.IS_COMBAT_BODY)).length;

    if (aliveCount === 0 && (this.downedPlayers.size === 0 || world.getAllPlayers().length >= 2)) {
      this.state = "idle";
      this.downedPlayers.clear();
      world.sendMessage("§c§l[MISSION FAILED] §f全隊員の戦線離脱により防衛に失敗しました。");
    }
  }

  private static spawnCurrentWave(): void {
    this.state = "fighting";
    // ※ここで this.profile.mobCountMult を用いてモールモッド数を調整し、
    //   各トリオン兵をスポーンして this.activeEnemies にID登録する
    world.sendMessage(`§c[ALERT] §fWave ${this.currentWave} 開始！`);
  }
}
```

---

## 7. 既存モジュールへの接続ポイント（重要制約）

1. **`CombatResolver.ts`（計算順の厳守）:**
   `WaveDirector.getDamageMultiplierForEnemy()` は**必ず装甲貫通判定を通過した後の最終ダメージ**に適用すること（貫通判定前に掛けると3人時にアイビスがラービット装甲15を貫通できなくなる）。
   ```typescript
   const scaledDamage = Math.max(1, Math.round(damage * WaveDirector.getDamageMultiplierForEnemy()));
   ```
2. **`TrionManager.ts`:** `recover(player, amount)`、`recoverRatio(player, ratio)`、`setRatio(player, ratio)` の3メソッドを追加する。
3. **`LoadoutMenu.ts`:** 戦闘体ガード条件を `IS_COMBAT_BODY && WaveDirector.getState() !== "interval"` に緩和し、15秒間のインターバル中のみ装備組み替えを許可する。
4. **`main.ts` / 各種イベント:** `entityDie` に `onEnemyDefeated`、`BailoutSystem` に `onPlayerBailout`、20ティックループに `tick1Sec` を接続する。
