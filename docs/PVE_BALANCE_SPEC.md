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
| **スタアメーカー** | マーキング中（12秒）の敵に**装甲値 `-5` ＆ 被ダメージ `1.25倍`**の弱点露出デバフを付与 | ラービットの実効装甲が `15 → 10` に低下。イーグレット(16→20)や旋空弧月(10)が通り、サポート役として確立 |
| **ダミービーコン** | 設置地点に軽量エンティティ `wt:decoy_target` を生成し、周囲 `16m` のトリオン兵のターゲットを強制吸引 | ソロ時の囲まれ回避、2〜3人プレイでの「引き付け → メテオラ／アイビス一掃」の起点 |
| **カメレオン** | 透明化解除から `10 ticks (0.5秒)` 以内の初撃に**奇襲ボーナス（威力 `1.4倍` ＋ 装甲貫通 `+5`）**を付与 | スコーピオンや弧月と組み合わせた「高火力アサシン・一撃離脱ビルド」が成立 |
| **レッドバレット** | 既存の装甲＆シールド貫通・鈍足（Slowness III）に加え、命中時に**敵の予備動作（砲撃チャージ等）を中断** | ラービットや黒トリガーボスの大技を止める「妨害（インタラプト）役」として機能 |

---

## 3. 装甲貫通・デバフ統合パイプライン (`src/core/CombatResolver.ts` & `src/utils/CombatMath.ts`)

全トリガーのダメージ適用処理を一元管理する共通モジュールです。基礎装甲値・デバフ数値はすべて `src/config/constants.ts`（`NEIGHBOR_CONFIG.ARMOR_THRESHOLD` / `COMBAT_CONFIG`）に一元定義され、純粋計算ロジックは `src/utils/CombatMath.ts` で単体テストされています。

```typescript
// 基礎装甲閾値（constants.ts: NEIGHBOR_CONFIG.ARMOR_THRESHOLD）
// marmod: 0, rad: 0, dog: 0, idra: 4, bamster: 5, ilgar: 8 (大破時 0), bander: 10, rabit: 15

export interface AttackContext {
  attacker?: Entity;
  target: Entity;
  rawDamage: number;
  armorPen?: number;        // 装甲貫通補正（例：旋空弧月 +6, モールクロー +5, スラスター +5）
  armorShred?: number;      // 命中時の装甲削り量（近接3技: 2、弾かれ時は半減1）
  ignoreArmor?: boolean;    // レッドバレット等の完全貫通フラグ
  cause?: EntityDamageCause;
  now?: number;
  beforeApplyToPlayer?: (target: Player) => void;
  onApplyFailedToPlayer?: (target: Player) => void;
}
```

### 実装パイプライン概要（完全版は [CombatResolver.ts](../behavior_packs/wt_addon/src/core/CombatResolver.ts) を参照）
1. **奇襲＆弱点＆敵HP倍率計算 (`resolveCombatCalculation`):**
   - カメレオン奇襲ウィンドウ（解除後 `10 ticks`）保有時は威力 `1.4倍`・装甲貫通 `+5` を付与。
   - スタアメーカー効果中（`12秒` / `240 ticks`）は実効装甲 `-5` ＆ 被ダメージ `1.25倍` を適用。
   - 実効装甲 `effectiveArmor = max(0, baseArmor - starmakerReduction - activeShred)` と貫通力 `rawDamage + armorPen` を比較。
   - 貫通通過後の最終ダメージに対し、`registerEnemyDamageMultiplierProvider((target) => ...)` 経由の仮想 HP 倍率（`NeighborSimManager.getDamageMultiplierForEnemy(target)`）を乗算。
2. **装甲削りの継続蓄積:** `armorShred > 0` の近接3技は、貫通時はそのまま、弾かれた場合も `ceil(armorShred / 2)` を最大 `6`（8秒持続）まで蓄積させます。
3. **PvE/PvP 誤射遮断 ＆ 対プレイヤー統一処理:**
   - 全トリガーは `CombatResolver.isPvpBlocked(attackerId, target)` を参照し、B級ランク戦同部隊・PvE 協力戦参加隊員同士・ボス戦中の PvP を一括遮断します。
   - 対プレイヤー攻撃は `registerPlayerDamageHandler`（`main.ts` 登録）を経由してバニラ HP 一撃死をバイパスし、`Shield.tryBlock` → `Raygust` 軽減 → `TrionManager.consume` → `BailoutSystem.checkAndTrigger` のトリオン体ルールで解決します。
   - 対 Mob 攻撃は `markScriptDamagePass` と `EntityDamageCause.override` を用いて、バニラ 10 ticks 無敵時間による多段バースト弾・集中砲火の消失を防ぎます。

---

## 4. ダミービーコンのPvEデコイ化仕様

バニラAI（`nearest_attackable_target`）はエンティティのみを捕捉対象とするため、ダミービーコン設置時に専用エンティティをスポーンさせ、トリオン兵側のターゲット優先度でプレイヤーより上位に設定します。

### ① デコイ専用エンティティ (`entities/decoy_target.json`)
スクリプトのタイマー消失やチャンクアンロード時の残留を防ぐため、JSON側にも12秒後の自壊タイマー（フェイルセーフ）を併設します。

```json
{
  "format_version": "1.21.50",
  "minecraft:entity": {
    "description": {
      "identifier": "wt:decoy_target",
      "is_spawnable": false,
      "is_summonable": true,
      "is_experimental": false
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
          {
            "any_of": [
              { "test": "has_tag", "subject": "other", "operator": "!=", "value": "wt_stealth" },
              { "test": "has_tag", "subject": "other", "operator": "==", "value": "wt_marked" }
            ]
          }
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
  * アイビス（36）・ギムレット（16）・イーグレット（16）：デバフなしで単発貫通（特にアイビスはソロ HP80 を 3発＝スタアメーカー併用なら 2発で撃破可能）。
  * スタアメーカー単体（`-5`）：実効装甲 `10`。旋空弧月（10）・モールクロー（11）・イーグレット（16→被ダメ`1.25倍`で20）が通るが、アステロイド（4）はまだ弾かれる。
  * スタアメーカー（`-5`）＋近接装甲削り最大（`-6`）：実効装甲 `4`。アステロイド（4）の全弾が通り、2〜3人連携で一気に撃破可能。
* **メモリリーク対策:** エンティティ死亡イベント（`world.afterEvents.entityDie`）で `CombatResolver.cleanupEntity(event.deadEntity.id)` を呼び出し、デバフMapから不要なエントリを確実に解放する。
