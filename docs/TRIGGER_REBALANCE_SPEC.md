# トリガー数値リバランス仕様書（PvE最適化案）

## 1. リバランス方針と目標レンジ

ソロ〜3人協力のPvE（ネイバー戦）環境において、特定ビルドの一強（アステロイド・ギムレット）とスナイパー系の極端な効率不足を解消するため、以下の数値設計基準を適用します。

1. **トリオン効率（DPT）の収束:** 通常攻撃技を `0.32〜0.60`、重装甲特化技を `0.40〜0.50` の健全なレンジへ収める。
2. **重装甲突破の棲み分け:** ギムレットとアイビスのDPS格差（現行6.0倍）を是正し、アイビスの「一撃必殺・超長射程」とギムレットの「中距離貫通バースト」を両立させる。
3. **単体特化と範囲攻撃（AoE）の序列維持:** 旋空弧月・メテオラ等の範囲技は複数巻き込みで真価を発揮させるため、単体DPSは意図的に単体特化技より低く保つ。

* **算出前提:** 複数弾は単体への全弾命中（無敵時間による減衰なし）、爆発系は直撃ダメージのみを基準値とする。
* **指標定義:** $\text{DPS} = \text{総威力} \div \text{CD(秒)}$、$\text{DPT} = \text{総威力} \div \text{トリオン消費}$。

---

## 2. リバランス対象トリガー比較表（現行 → 最適化案）

| トリガー名 | パラメータ変更（現行 → 最適化案） | DPS変化 | DPT変化 | 調整の意図 |
| :--- | :--- | :---: | :---: | :--- |
| **アステロイド** | 威力 `6 → 4`（3発合計 `18 → 12`） | `30.00 → 20.00` | `0.900 → 0.600` | 依然トップクラスの連射効率を維持しつつ異常値を解消 |
| **ギムレット** | 発射数 `3 → 2`、威力 `17 → 16`（合計 `32`）<br>消費 `58 → 70`、CD `1.7s (34t) → 2.0s (40t)` | `30.00 → 16.00` | `0.879 → 0.457` | 装甲15単発貫通を維持しつつ、アイビスとの6倍格差を是正 |
| **アイビス** | 威力 `20 → 36`、消費 `110 → 85`<br>CD `4.0s (80t) → 3.2s (64t)` | `5.00 → 11.25` | `0.182 → 0.424` | ラービット（HP80）を2〜3発で沈める重装甲キラーへ復権 |
| **イーグレット** | 威力 `11 → 16`、消費 `55 → 45`<br>CD `2.0s (40t) → 1.8s (36t)` | `5.50 → 8.89` | `0.200 → 0.356` | イルガー（装甲8）を確実に迎撃できる中核スナイパーへ強化 |
| **ライトニング** | 消費 `28 → 22`（威力7・CD 0.7sは据え置き） | `10.00`（維持） | `0.250 → 0.318` | 秒間消費を `40.0 → 31.4` へ緩和し、高機動連射の継戦力を確保 |
| **ハウンド** | 威力 `5 → 6`（2発合計 `12`）、消費 `30 → 26` | `10.00 → 12.00` | `0.333 → 0.462` | 誘導の確実性を活かしつつ、バイパーとの火力差を適正範囲に縮小 |
| **トマホーク** | 直撃 `14 → 11`、爆風 `10 → 8`（3発合計 `33`） | `22.11 → 17.37` | `0.646 → 0.508` | 対集団の爆発力を維持しつつ、単体DPSの過度な突出を抑制 |

---

## 3. 全16攻撃技 調整後スペック＆効率一覧

太字は今回リバランスを適用した項目です。

| カテゴリ | トリガー / 技名 | 消費 | CD (ticks) | 総威力（単発×数） | 調整後DPS | 調整後DPT | 主な役割 |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :--- |
| **アタッカー** | 旋空弧月 | 45 | 1.5s (30t) | 10 | 6.67 | 0.222 | 広範囲AoE＋装甲貫通補正・削り |
| | ブレード斬撃 | 18 | 0.5s (10t) | 7 | 14.00 | 0.389 | 高機動・近接単体DPS |
| | モールクロー | 30 | 1.2s (24t) | 11 | 9.17 | 0.367 | 奇襲・突き上げ＋装甲貫通補正 |
| | スラスター突進 | 35 | 1.3s (26t) | 12 | 9.23 | 0.343 | 突進・強ノックバック＋装甲貫通 |
| **シューター** | **アステロイド** | 20 | 0.6s (12t) | **12 (4×3)** | **20.00** | **0.600** | 対無装甲・高回転の主力連射弾 |
| | **ハウンド** | **26** | 1.0s (20t) | **12 (6×2)** | **12.00** | **0.462** | 高機動・飛行目標への安定誘導 |
| | バイパー | 35 | 0.9s (18t) | 18 (6×3) | 20.00 | 0.514 | 遮蔽物越しの高火力・技術枠 |
| | メテオラ（直撃） | 40 | 1.2s (24t) | 16 (8×2) | 13.33 | 0.400 | 半径4m爆風（7）による群れ制圧 |
| **合成弾** | **トマホーク（直撃）** | 65 | 1.9s (38t) | **33 (11×3)** | **17.37** | **0.508** | 変化軌道＋半径4.5m爆風（8） |
| | サラマンダー（直撃） | 60 | 1.8s (36t) | 26 (13×2) | 14.44 | 0.433 | 誘導＋半径4.0m爆風（9） |
| | **ギムレット** | **70** | **2.0s (40t)** | **32 (16×2)** | **16.00** | **0.457** | 装甲15単発貫通・中距離徹甲弾 |
| **スナイパー** | **ライトニング** | **22** | 0.7s (14t) | 7 | 10.00 | **0.318** | 最長射程110m・無減速の機動狙撃 |
| | **イーグレット** | **45** | **1.8s (36t)** | **16** | **8.89** | **0.356** | バランス型・対イルガー主力 |
| | **アイビス** | **85** | **3.2s (64t)** | **36** | **11.25** | **0.424** | 装甲15単発貫通・対重装甲決戦兵器 |
| **サブ攻撃** | スタアメーカー | 18 | 0.8s (16t) | 3 | 3.75 | 0.167 | 弱点露出（装甲-5・被ダメ1.25倍） |
| | レッドバレット | 30 | 1.2s (24t) | 2 | 1.67 | 0.067 | 装甲貫通CC（Slowness III・妨害） |

---

## 4. 定数一元化の推奨実装 (`src/config/TriggerStats.ts`)

テストプレイ後の微調整を1ファイルで完結させるため、各トリガーの数値パラメータを定数テーブルへ集約します。

```typescript
export interface TriggerAttackStat {
  trionCost: number;
  cooldownTicks: number;
  damage: number;
  bulletCount?: number;
  splashDamage?: number;
  armorPen?: number;
  armorShred?: number;
}

export const TRIGGER_STATS: Record<string, TriggerAttackStat> = {
  // アタッカー
  kogetsu_senku:    { trionCost: 45, cooldownTicks: 30, damage: 10, armorPen: 6, armorShred: 2 },
  scorpion_blade:   { trionCost: 18, cooldownTicks: 10, damage: 7 },
  scorpion_mole:    { trionCost: 30, cooldownTicks: 24, damage: 11, armorPen: 5, armorShred: 2 },
  raygust_thruster: { trionCost: 35, cooldownTicks: 26, damage: 12, armorPen: 5, armorShred: 2 },

  // シューター
  asteroid:         { trionCost: 20, cooldownTicks: 12, damage: 4, bulletCount: 3 },
  hound:            { trionCost: 26, cooldownTicks: 20, damage: 6, bulletCount: 2 },
  viper:            { trionCost: 35, cooldownTicks: 18, damage: 6, bulletCount: 3 },
  meteora:          { trionCost: 40, cooldownTicks: 24, damage: 8, bulletCount: 2, splashDamage: 7 },

  // 合成弾
  tomahawk:         { trionCost: 65, cooldownTicks: 38, damage: 11, bulletCount: 3, splashDamage: 8 },
  salamander:       { trionCost: 60, cooldownTicks: 36, damage: 13, bulletCount: 2, splashDamage: 9 },
  gimlet:           { trionCost: 70, cooldownTicks: 40, damage: 16, bulletCount: 2 },

  // スナイパー
  lightning:        { trionCost: 22, cooldownTicks: 14, damage: 7 },
  egret:            { trionCost: 45, cooldownTicks: 36, damage: 16 },
  ibis:             { trionCost: 85, cooldownTicks: 64, damage: 36 },

  // サブ攻撃
  starmaker:        { trionCost: 18, cooldownTicks: 16, damage: 3 },
  lead_bullet:      { trionCost: 30, cooldownTicks: 24, damage: 2 },
};
```

---

## 5. 実機検証上の前提・注意点

1. **バニラ無敵時間（i-frames：0.5秒）の確認:**
   本テーブルの複数弾（アステロイド・バイパー・ギムレット等）は全弾ヒットを前提としている。`BulletSystem` がバニラ標準の `applyDamage()` をそのまま連続呼び出ししている場合、2発目以降が無敵時間で弾かれるため、**実機で多段ヒットが通っているかを最優先で確認すること**（弾かれる場合はアステロイド等の単発威力を据え置くか、多段ヒット処理を導入する）。
   - **実装確認済み:** `BulletSystem.ts` および `CombatResolver.ts` は `EntityDamageCause.override` と `markScriptDamagePass()` により対 Mob の 10 tick 無敵消失を回避する構成で実装済み。
2. **人数スケーリングとの計算順序:**
   `WaveDirector` による人数別仮想HP倍率（`1 / enemyHpMult`）は、`CombatResolver` 内で**必ず装甲貫通判定を通過した後の最終ダメージ**へ適用すること。
   - **実装確認済み:** `CombatResolver.ts` / `utils/CombatMath.ts` の `resolveCombatCalculation()` にて、装甲貫通判定・弱点露出計算の後に `enemyDamageMultiplier`（`NeighborSimManager.getDamageMultiplierForEnemy`）を乗算済み（単体テスト検証済み）。
3. **単一情報源 (`TriggerStats.ts`) の接続:**
   `behavior_packs/wt_addon/src/config/TriggerStats.ts` を新設し、`constants.ts` の `TRIGGER_BALANCE` へ直接連携済み（効率計算ユーティリティ `utils/TriggerMetrics.ts` と単体テスト suite 17・18 で整合性を常時検証）。