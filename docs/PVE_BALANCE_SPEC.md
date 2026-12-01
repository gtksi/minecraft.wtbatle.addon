# PvE向けバランス調整・サブトリガー拡張仕様書

## 1. 設計方針

ソロ〜3人協力のPvE（ネイバー戦）環境で全19種＋合成弾3種をすべて機能させるため、以下の2原則を導入します。

1. **「基礎威力」と「装甲貫通・装甲削り」の分離 (`CombatResolver.ts`):**
   基礎威力を引き上げずに近接技へ貫通補正と累積デバフを与えることで、無装甲の雑魚戦バランスや重装甲特化トリガー（アイビス・ギムレット）の優位性を崩さずに、全ビルドでラービット（装甲15）を突破可能にする。
2. **PvP寄りサブトリガーへの明確なPvEロール付与:**
   レーダーを持たないAI相手でも腐らないよう、「ヘイト吸引（デコイ）」「弱点露出（装甲低下）」「奇襲火力」「大技妨害」の役割を割り当てる。

---

## 2. トリガー別 PvE拡張マトリクス

| 対象トリガー | 追加・調整仕様（PvEロール） | 狙い・シナジー |
| :--- | :--- | :--- |
| **旋空弧月**<br>**モールクロー**<br>**スラスター突進** | **装甲貫通補正（`+5`〜`+6`）**を付与。<br>ヒット時に**装甲削り（`-2` / 最大 `-6`・8秒持続）**を蓄積（弾かれた場合も半減で蓄積） | 近接リスクに見合う装甲突破力を確保。連続斬撃で装甲を剥がせば通常攻撃や味方の射撃も通る |
| **スタアメーカー** | マーキング中（12秒）の敵に**装甲値 `-5` ＆ 被ダメージ `1.25倍`**の弱点露出デバフを付与 | ラービットの実効装甲が `15 → 10` に低下。イーグレット(11)や旋空弧月(10)が通り、サポート役として確立 |
| **ダミービーコン** | 設置地点に軽量エンティティ `wt:decoy_target` を生成し、周囲 `16m` のトリオン兵のターゲットを強制吸引 | ソロ時の囲まれ回避、2〜3人プレイでの「引き付け → メテオラ／アイビス一掃」の起点 |
| **カメレオン** | 透明化解除から `10 ticks (0.5秒)` 以内の初撃に**奇襲ボーナス（威力 `1.4倍` ＋ 装甲貫通 `+5`）**を付与 | スコーピオンや弧月と組み合わせた「高火力アサシン・一撃離脱ビルド」が成立 |
| **レッドバレット** | 既存の装甲＆シールド貫通・鈍足（Slowness III）に加え、命中時に**敵の予備動作（砲撃チャージ等）を中断** | ラービットや黒トリガーボスの大技を止める「妨害（インタラプト）役」として機能 |

---

## 3. 装甲貫通・デバフ統合パイプライン (`src/core/CombatResolver.ts`)

全トリガーのダメージ適用処理を一元管理する共通モジュールです。

```typescript
import { system, Entity, Player, EntityDamageCause } from "@minecraft/server";
import { TrionManager } from "./TrionManager";
import { BailoutSystem } from "./BailoutSystem";

// 基礎装甲テーブル
const BASE_ARMOR: Record<string, number> = {
  "wt:marmod": 0,
  "wt:bamster": 5,
  "wt:ilgar": 8,
  "wt:rabit": 15,
};

export interface AttackContext {
  attacker: Entity;
  target: Entity;
  rawDamage: number;
  armorPen?: number;        // 装甲貫通補正（例：旋空弧月 +6, モールクロー +5）
  armorShred?: number;      // 命中時の装甲削り量（例：近接技 2）
  ignoreArmor?: boolean;    // レッドバレット等の完全貫通フラグ
  cause?: EntityDamageCause;
}

interface EnemyDebuffState {
  starmakerUntilTick: number;
  shredAmount: number;
  shredUntilTick: number;
}

export class CombatResolver {
  private static debuffs = new Map<string, EnemyDebuffState>();
  // カメレオン解除直後の奇襲ボーナス有効期限（playerId -> 有効ティック）
  private static ambushWindow = new Map<string, number>();

  // スタアメーカー命中時に呼び出す
  static applyStarmaker(target: Entity, durationTicks: number = 240): void {
    const state = this.getOrCreateDebuff(target.id);
    state.starmakerUntilTick = system.currentTick + durationTicks;
  }

  // カメレオン解除直前に呼び出す（解除から10ティック以内の初撃に奇襲補正）
  static grantAmbushWindow(player: Player): void {
    this.ambushWindow.set(player.id, system.currentTick + 10);
  }

  // 全トリガー共通のダメージ解決エントリポイント
  static resolveDamage(ctx: AttackContext): boolean {
    const now = system.currentTick;
    let damage = ctx.rawDamage;
    let armorPen = ctx.armorPen ?? 0;

    // 1. カメレオン奇襲ボーナスの消費チェック
    if (ctx.attacker instanceof Player) {
      const ambushUntil = this.ambushWindow.get(ctx.attacker.id) ?? 0;
      if (now <= ambushUntil) {
        damage = Math.round(damage * 1.4);
        armorPen += 5;
        this.ambushWindow.delete(ctx.attacker.id);
        ctx.attacker.playSound("random.levelup", { pitch: 1.8, volume: 0.7 });
      }
    }

    // 2. ターゲットの実効装甲値と弱点倍率を算出
    const baseArmor = BASE_ARMOR[ctx.target.typeId] ?? 0;
    const debuff = this.debuffs.get(ctx.target.id);

    const isMarked = debuff !== undefined && now <= debuff.starmakerUntilTick;
    const activeShred = debuff !== undefined && now <= debuff.shredUntilTick ? debuff.shredAmount : 0;

    const effectiveArmor = Math.max(0, baseArmor - (isMarked ? 5 : 0) - activeShred);
    if (isMarked) {
      damage = Math.round(damage * 1.25);
    }

    // 3. 装甲貫通判定（貫通力 = 基礎威力 + 貫通補正）
    const penetrationPower = ctx.rawDamage + armorPen;
    const penetrated = ctx.ignoreArmor || penetrationPower >= effectiveArmor;

    // 装甲削りは弾かれた場合でも近接技なら半減で蓄積させ、ソロでの詰みを防ぐ
    if (ctx.armorShred && ctx.armorShred > 0) {
      this.addArmorShred(ctx.target.id, penetrated ? ctx.armorShred : Math.ceil(ctx.armorShred / 2));
    }

    if (!penetrated) {
      ctx.target.dimension.playSound("random.anvil_land", ctx.target.location, { pitch: 1.8, volume: 0.6 });
      ctx.target.dimension.spawnParticle("minecraft:basic_smoke_particle", ctx.target.location);
      return false;
    }

    // 4. ダメージ適用
    if (ctx.target instanceof Player) {
      TrionManager.consume(ctx.target, damage);
      BailoutSystem.checkAndTrigger(ctx.target);
    } else {
      ctx.target.applyDamage(damage, {
        cause: ctx.cause ?? EntityDamageCause.entityAttack,
        damagingEntity: ctx.attacker,
      });
    }
    return true;
  }

  private static addArmorShred(entityId: string, amount: number): void {
    const state = this.getOrCreateDebuff(entityId);
    const now = system.currentTick;
    const current = now <= state.shredUntilTick ? state.shredAmount : 0;
    state.shredAmount = Math.min(6, current + amount); // 最大 -6 まで装甲破壊
    state.shredUntilTick = now + 160; // 8秒間維持
  }

  private static getOrCreateDebuff(entityId: string): EnemyDebuffState {
    let state = this.debuffs.get(entityId);
    if (!state) {
      state = { starmakerUntilTick: 0, shredAmount: 0, shredUntilTick: 0 };
      this.debuffs.set(entityId, state);
    }
    return state;
  }

  static cleanupEntity(entityId: string): void {
    this.debuffs.delete(entityId);
  }
}
```

---

## 4. ダミービーコンのPvEデコイ化仕様

バニラAI（`nearest_attackable_target`）はエンティティのみを捕捉対象とするため、ダミービーコン設置時に専用エンティティをスポーンさせ、トリオン兵側のターゲット優先度でプレイヤーより上位に設定します。

### ① デコイ専用エンティティ (`entities/decoy_target.json`)
スクリプトのタイマー消失やチャンクアンロード時の残留を防ぐため、JSON側にも12秒後の自壊タイマー（フェイルセーフ）を併設します。

```json
{
  "format_version": "1.21.0",
  "minecraft:entity": {
    "description": {
      "identifier": "wt:decoy_target",
      "is_spawnable": false,
      "is_summonable": true
    },
    "components": {
      "minecraft:type_family": { "family": ["wt_decoy"] },
      "minecraft:collision_box": { "width": 0.6, "height": 1.2 },
      "minecraft:health": { "value": 40, "max": 40 },
      "minecraft:knockback_resistance": { "value": 1.0 },
      "minecraft:physics": { "has_gravity": false, "has_collision": false },
      "minecraft:timer": {
        "time": 12.0,
        "looping": false,
        "time_down_event": { "event": "wt:despawn" }
      }
    },
    "component_groups": {
      "wt:despawning": {
        "minecraft:instant_despawn": {}
      }
    },
    "events": {
      "wt:despawn": {
        "add": { "component_groups": ["wt:despawning"] }
      }
    }
  }
}
```

### ② トリオン兵JSONへのターゲット優先度追記 (`entities/marmod.json` 等)
`entity_types` 配列の先頭に `wt_decoy` を配置します。

```json
"minecraft:behavior.nearest_attackable_target": {
  "priority": 1,
  "within_radius": 40,
  "reselect_targets": true,
  "entity_types": [
    {
      "filters": { "test": "is_family", "subject": "other", "value": "wt_decoy" },
      "max_dist": 16
    },
    {
      "filters": {
        "all_of": [
          { "test": "is_family", "subject": "other", "value": "player" },
          { "test": "has_tag", "operator": "!=", "value": "wt_stealth" }
        ]
      },
      "max_dist": 40
    }
  ]
}
```

---

## 5. バランス検証と運用上のポイント

* **対ラービット（装甲15）の数値シナジー:**
  * アイビス（20）・ギムレット（17）：デバフなしで単発貫通（単独突破の優位性を維持）。
  * スタアメーカー単体（`-5`）：実効装甲 `10`。イーグレット（11）・旋空弧月（10）が通るが、アステロイド（6）はまだ弾かれる。
  * スタアメーカー（`-5`）＋近接装甲削り最大（`-6`）：実効装甲 `4`。アステロイド（6）の全弾が通り、2〜3人連携で一気に撃破可能。
* **メモリリーク対策:** エンティティ死亡イベント（`world.afterEvents.entityDie`）で `CombatResolver.cleanupEntity(event.deadEntity.id)` を呼び出し、デバフMapから不要なエントリを確実に解放する。
