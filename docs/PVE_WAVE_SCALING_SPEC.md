# PvE動的難易度スケーリング・再出撃ルール仕様書（ソロ〜3人向け）

## 1. 設計方針

1〜3人協力プレイのPvE（ネイバー戦）において、処理負荷の爆発や難易度破綻を防ぎつつリプレイ性を高めるため、以下の3原則を `src/simulation/NeighborSimManager.ts` と純粋計算モジュール `src/utils/WaveScaling.ts`（定数 `PVE_SCALING_CONFIG`）に統合しています。

1. **3軸非線形スケーリング:** 参加人数に応じて大型・精鋭Mobを単純倍増させず、「雑魚湧き数（`marmod`/`rad`/`dog`）」「精鋭・大型の仮想HP倍率」「スキル回転率」の3軸へ負荷を分散する。
2. **トリオン収支の循環設計:** 高コストトリガー（アイビス・合成弾等）の長期戦運用を成立させるため、ウェーブ間部分回復（最大値の 50%）と全8種ネイバー撃破時チーム還元を組み合わせる。
3. **共有ストック＋再構築タイマー:** 協力プレイ時の早期離脱による待ち時間ストレスを解消しつつ、全滅リスクの緊張感を維持する。

---

## 2. 参加人数別スケーリングテーブル (`PVE_SCALING_CONFIG.PROFILES`)

| 参加人数 | 雑魚湧き数倍率<br>（`marmod` / `rad` / `dog`） | 精鋭・大型の仮想HP倍率<br>（`idra` / `bamster` / `ilgar` / `bander` / `rabit` / 乱入ボス） | 敵スキル回転率<br>（砲撃・爆撃頻度） | チーム再構築ストック<br>（共有残機） | 再出撃待機時間 |
| :---: | :---: | :---: | :---: | :---: | :---: |
| **1人（ソロ）** | `1.0倍` | `1.0倍` | `1.0倍`（標準） | `2` | `10秒` |
| **2人協力** | `1.4倍` | `1.4倍` | `1.2倍` | `3` | `15秒` |
| **3人協力** | `1.8倍` | `1.85倍` | `1.35倍` | `4` | `15秒` |

* ※ 4人以上参加時および 0 人時は `getScalingProfile()` により 1〜3 名の範囲へクランプされます。
* ※ 二重強化防止のため、雑魚枠（`SCALABLE_MOB_TYPES = [marmod, rad, dog]`）およびシミュレーション外で単独召喚されたボスには仮想 HP 倍率（`1 / enemyHpMult`）を掛けず、1.0 倍を維持します（`resolveEnemyHpMultiplier`）。

---

## 3. 全8種トリオン兵と5ウェーブ構成

既存の全トリガー（近接・対空・装甲破壊・面制圧）が順に機能するよう、3段階難易度（`b_rank` / `a_rank` / `invasion`）ごとに全5ウェーブ構成を定義しています。以下は標準難易度 `b_rank` のソロ基準編成です。

| Wave | 基本編成（`b_rank` ソロ基準） | 狙い・要求される戦術 |
| :---: | :--- | :--- |
| **Wave 1** | モールモッド × 4 | 基礎機動・群れ捌き（弧月・スコーピオン・スパイダー等） |
| **Wave 2** | モールモッド × 3 ＋ バムスター（装甲5） × 1 | 砲撃への防御・ヘイト管理（シールド・エスクード・ダミービーコン） |
| **Wave 3** | イルガー（装甲8・飛行型） × 2 ＋ モールモッド × 2 | 対空戦・空中迎撃（スナイパー・シューター・グラスホッパー） |
| **Wave 4** | ラービット（装甲15） × 1 ＋ バムスター × 1 ＋ モールモッド × 2 | 重装甲突破（アイビス・ギムレット・スタアメーカー＋近接装甲削り） |
| **Wave 5** | ラービット × 1 ＋ イルガー × 2 ＋ バムスター × 1 | 総力戦（`invasion` では黒トリガーボス乱入あり） |

* **A級防衛 (`a_rank`) / 大規模侵攻 (`invasion`)**: ラッド（`wt:rad` / トリオン攪乱）、ドグ（`wt:dog` / 群れ加速）、アイドラ（`wt:idra` / 装甲4・連携盾防御＋誘導弾）、バンダー（`wt:bander` / 装甲10・3方向拡散砲撃）も混成出現します。
* **イルガー固有ギミック（大破特攻）:** HPが `25%` 未満になると装甲が `8 → 0` へ低下（`CombatResolver.setArmorBroken`）し、移動速度上昇状態で最寄りプレイヤーへ自爆特攻を仕掛けます（5秒経過または `3.5m` 接近時に半径 `8.5m` / 威力 `24` の爆発）。

---

## 4. トリオン回復・インターバル仕様

1. **ウェーブクリア時の部分回復 (`WAVE_CLEAR_RECOVERY_RATIO = 0.5`):** 生存中かつ非離脱の参加隊員のトリオンを **最大値の50%** 回復（`TrionManager.recoverRatio`）。
2. **撃破時のチーム還元ボーナス (`KILL_TRION_REWARD`):** 敵撃破時、生存中の全参加隊員へ一定量のトリオンを還元（サポート役の枯渇防止）。
   * モールモッド (`wt:marmod`) / ラッド (`wt:rad`) / ドグ (`wt:dog`): `+10`
   * アイドラ (`wt:idra`): `+15`
   * バムスター (`wt:bamster`) / イルガー (`wt:ilgar`): `+25`
   * バンダー (`wt:bander`): `+30`
   * ラービット (`wt:rabit`): `+40`
3. **インターバル（開始前5秒・ウェーブ間15秒）と装備変更解禁:** `state === "interval"` 中は次ウェーブ予告とタイマー通知を流し、`LoadoutMenu.openMainMenu()` 上の装備編集・換装ロック（`NeighborSimManager.isLoadoutLockedForPlayer`）を解除します。

---

## 5. ベイルアウト後の再出撃・敗北ルール

* **トリオン再構築（リスポーン）:** `state === "running"` 中にベイルアウト（または致死HP到達の `entityDie` フォールバック）が発生すると共有ストックを `1` 消費し、待機時間（ソロ10秒／マルチ15秒）後に **トリオン75%** で戦線拠点（`battleCenter`）へ自動再転送します（`redeployPlayer`）。
  * 13 ticks のベイルアウト演出中に再出撃が発動した場合は `BailoutSystem.cancelBailoutTransfer` で遅延 HQ 転送を取り消します。
  * テレポート失敗・一時未有効時は `downedPlayers` に 2 秒リトライを再予約し、`bailedOutIds` 残留を防ぎます。
  * `interval` 中のベイルアウトはストックを消費せず、短時間の再転送待ち後に戦線へ復帰させます。
* **ウェーブ突破救済:** ストック切れで戦線離脱（`[OUT]` / `permanentOut`）していた隊員も、味方が現ウェーブを突破すれば **トリオン50%** で自動復帰します。
* **ミッション失敗条件 (`shouldFailOnWipe`):** 判定基準の人数には**現在接続中の参加人数（`participantIds.size`）**を使用します（開始後に片方が退出しても残存人数基準へ自動切替）。
  * **2〜3人協力 (`participantIds.size >= 2`):** 生存中の参加隊員が同時に `0名` になった瞬間に `MISSION FAILED`。
  * **ソロ (`participantIds.size === 1`):** 共有ストック `0`（再出撃待機なし）かつ生存 `0名` になった瞬間に `MISSION FAILED`。
  * **全員退出 (`participantIds.size <= 0`):** 即時シミュレーション終了。

---

## 6. 実装構成 (`src/utils/WaveScaling.ts` & `src/simulation/NeighborSimManager.ts`)

```typescript
// ステート定義（NeighborSimManager.ts）
export type SimState = "idle" | "interval" | "running" | "cleared" | "failed";

// 純粋計算モジュール（src/utils/WaveScaling.ts）
export function getScalingProfile(
  participantCount: number,
  profiles: Record<number, ScalingProfile>
): ScalingProfile;

export function expandWaveComposition(
  baseComposition: readonly string[],
  mobCountMult: number,
  scalableTypes: readonly string[]
): string[];

export function getKillTrionReward(
  entityTypeId: string,
  rewardTable: Record<string, number>,
  fallbackReward?: number
): number;

export function shouldFailOnWipe(
  aliveCount: number,
  downedCount: number,
  totalParticipants: number
): boolean;

export function resolveEnemyHpMultiplier(
  isSimRunning: boolean,
  isManagedBySim: boolean,
  entityTypeId: string,
  enemyHpMult: number,
  scalableMobTypes: readonly string[]
): number;
```

- 生存中の未ロードチャンク誤撃破を防ぐため、`NeighborSimManager.tick()` では `dim.isChunkLoaded(lastPos)` が `false` の敵を生存維持し、`failMission()` 直後は次ウェーブ／クリア判定へ進まず即リターンします。
- 各トリガーやバニラ近接攻撃の生存者チェックは `@minecraft/server` の `player.isValid` プロパティを参照します。

---

## 7. 既存モジュールへの接続ポイント（重要制約）

1. **`CombatResolver.ts`（計算順の厳守）:**
   `main.ts` から `CombatResolver.registerEnemyDamageMultiplierProvider((target) => NeighborSimManager.getDamageMultiplierForEnemy(target))` を登録し、**必ず `CombatMath.resolveCombatCalculation` の装甲貫通判定通過後**に最終ダメージへ適用します（貫通判定前に掛けると 3 人協力時にアイビスがラービット装甲 15 を貫通できなくなります）。
2. **`TrionManager.ts`:** `recover(player, amount)`、`recoverRatio(player, ratio)`、`setRatio(player, ratio)` により回復・再構築率を制御します。
3. **`LoadoutMenu.ts`:** 装備編集・換装ガードには `NeighborSimManager.isLoadoutLockedForPlayer(player.id)` を使用し、参戦中で `state === "running"` の生存隊員のみをロックします（`interval` 中・観戦中・`OUT` 中は変更可能）。
4. **`main.ts` / 各種イベント:** `entityDie` に `NeighborSimManager.onEnemyDefeated`（およびプレイヤー死亡時 `BailoutSystem.onPlayerLethalDeath`）、`BailoutSystem.registerResetHandler` に `NeighborSimManager.onPlayerBailout`、1Hz ループに `NeighborSimManager.tick()` を接続しています。
