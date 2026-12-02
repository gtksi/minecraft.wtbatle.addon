# 人型ネイバー（黒トリガー使い）ボス戦追加仕様書

## 1. アーキテクチャ方針

人型ネイバーに高度な自律AIを組むのではなく、**「HP残量（100% → 60% → 30%）をトリガーとする有限状態機械（FSM）＋予備動作（テレグラフ）付きスキル・スケジューラ」**としてScript APIで制御します。

* **エンティティJSON (`entities/*.json`):** 基礎移動、視線追従、高HP（300〜500）、および `minecraft:boss` コンポーネントによる画面上部のボスHPバー表示を担当。
* **Script API (`src/simulation/BossController.ts`):** フェーズ移行判定、警告演出（テレグラフ）、黒トリガー固有スキル（誘導弾幕・キューブ化・リング斬撃・瞬間移動）の実行を担当。

---

## 2. フェーズ設計マトリクス

| ボス（黒トリガー） | 識別子 | Phase 1 (100%〜61%) | Phase 2 (60%〜31%) | Phase 3 (30%〜0%) |
| :--- | :--- | :--- | :--- | :--- |
| **ハイレイン**<br>（アレクトール） | `wt:hyrein` | 遠距離維持＋誘導弾（`enemy_homing`）3連射 | 誘導弾5連射＋**キューブ化拘束**（移動不能＋トリオン削り）の解禁 | 誘導弾8連射（全方位弾幕）＋クールダウン短縮 |
| **ヴィザ**<br>（オルガノン） | `wt:viza` | 高速接近＋周囲へのリング状斬撃（半径5.5m） | プレイヤー背後への瞬間移動＋リング斬撃 | **多重リング展開**（内周5.5m → 0.5秒後に外周9.0mの2段斬撃） |
| **エネドラ**<br>（ボルボロス） | `wt:enedora` | 足元地中ひび割れテレグラフ＋ボルボロス突き上げ（半径4.5m） | **気体化ダミー転移**＋地中突き上げ | 2連続地中突き上げ＋クールダウン短縮 |
| **ガトリン**<br>（バシリッサ） | `wt:gatlin` | 20tickテレグラフ＋バシリッサ直線重砲ビーム（射程24m・威力22・シールド消費1.3倍） | 重砲ビーム＋**近距離衝撃叩きつけ**（半径6.5m・威力18） | **3方向重砲掃射**（±0.26 rad）＋衝撃波＋CD短縮 |
| **ランバネイン**<br>（ケリードーン） | `wt:ranbanein` | 20tickテレグラフ＋跳躍＆ケリードーン扇状爆発砲撃（3連射） | 跳躍＋爆発砲撃5連射 | **跳躍＋爆発砲撃7連射**＋クールダウン短縮 |

---

## 3. エンティティJSONの必須要件 (`entities/hyrein.json`, `viza.json`, `enedora.json`, `gatlin.json`, `ranbanein.json`)

既存のトリオン兵JSONをベースに、以下のボス専用コンポーネントを追加します。

```json
"minecraft:health": {
  "value": 400,
  "max": 400
},
"minecraft:boss": {
  "should_darken_sky": false,
  "hud_range": 55,
  "name": "ハイレイン（アレクトール）"
}
```

---

## 4. ボス制御システム実装 (`src/simulation/BossController.ts`)

`main.ts` の中頻度ループ（`tick % 5 === 0`）から `BossController.tick()` を呼び出し、`entityDie` イベントから `BossController.onEntityDie()` を連携して運用します（全定数は `BOSS_CONFIG` に定義）。

```typescript
// 主要型・制御概要（完全版は src/simulation/BossController.ts を参照）
export type BossType = "wt:hyrein" | "wt:viza" | "wt:enedora" | "wt:gatlin" | "wt:ranbanein";
export type BossPhase = 1 | 2 | 3;

// tick(): 4Hz でアクティブボス・キューブ拘束を巡回
//   - 未ロードチャンク（!dim.isChunkLoaded(lastLocation)）時は生存維持し、実死亡時のみ撃破確定
//   - HP割合（<=60% で Phase 2、<=30% で Phase 3）に応じて移行演出＆スキル解禁
//   - getDetectablePlayers()（wt_stealth除外・wt_marked看破）でターゲット選定
// applyBossSkillDamage():
//   - BailoutSystem.isBailingOut(defender.id) はスキップ
//   - Shield.tryBlock(defender, boss, damage, origin, false, shieldCostMultiplier) を経由
//   - 防御失敗時は Raygust 盾形態 0.6x 軽減後、damage * TRION_CONFIG.DAMAGE_TO_TRION_MULTIPLIER (5x) のトリオンを消費
```

### 全5ボスの固有スキル構成
1. **ハイレイン（`wt:hyrein` / HP 400）**: `enemy_homing` 誘導弾連射（P1: 3連 / P2: 5連 / P3: 8連）＋ Phase 2 以降確率で `applyCubePrison`（60 ticks 移動不能・トリオン `-15`・味方スニーク `2.6m` で即時救出）。
2. **ヴィザ（`wt:viza` / HP 400）**: Phase 2 以降安全背後転移（`findSafeBehindTeleport`）＋ オルガノン円周斬撃（内周 `5.5m` / 威力 `22` / 対シールド `1.25x`、Phase 3 は 10 ticks 後に外周 `9.0m` / 威力 `28` の 2 段展開）。各被弾は `applyBossSkillDamage` 経由で `Shield.tryBlock` と 5 倍トリオン消費（`damage * 5`）＋ `BailoutSystem.checkAndTrigger` を実行。
3. **エネドラ（`wt:enedora` / HP 380）**: 地中ひび割れテレグラフ後のボルボロス突き上げ（半径 `4.5m` / 威力 `20`、Phase 3 は 2 連続）、Phase 2 以降は気体化ダミー分身＋転移を使用。
4. **ガトリン（`wt:gatlin` / HP 420）**: バシリッサ直線重砲ビーム（射程 `24m` / 威力 `22` / 対シールド `1.3x`、Phase 3 は ±`0.26 rad` の 3 方向掃射）＋ Phase 2 以降は近距離衝撃叩きつけ（半径 `6.5m` / 威力 `18`）。
5. **ランバネイン（`wt:ranbanein` / HP 400）**: 空中跳躍後、ケリードーン爆発砲撃（破壊あり・Phase 1: 3連 / Phase 2: 5連 / Phase 3: 7連）を扇状に発射。

---

## 5. 実装済み拡張・ゲームデザイン仕様

* **テレグラフ時間（20 tick = 1.0秒）:** マルチプレイ時の通信遅延を考慮し、全5ボスのスキル発動前テレグラフを **20ティック（1.0秒）** に設定しています（`BOSS_CONFIG.TELEGRAPH_TICKS`）。遅延コールバックでは同ディメンション・射程内・非ステルスを再検証します。
* **オルガノンのシールド防御連携:** ヴィザのリング斬撃（`executeOrganonRing`）は `Shield.tryBlock`（ボス中心方向の正面判定・耐久負荷倍率 `1.25x`）と連携しており、ボス方向を向いてシールド展開していれば直撃を軽減可能です。
* **ヴィザの背後テレポート安全補正:** プレイヤーが壁を背にしていた場合の壁埋まり・奈落落下を防ぐため、`背後3m → 背後2m → 左右2.5m → プレイヤー至近` の順で足元ブロックと2ブロック空間を確認してテレポート先を補正します。
* **マルチプレイ向けキューブ救出ギミック:** ハイレインの「キューブ化」で拘束された味方プレイヤーに対し、他のプレイヤーが **半径 2.6m 以内へ近づいてスニーク** すると、`slowness` を即時解除し破砕演出＋通知を行います。また拘束発生時やボスの大技予備動作時には、周囲の隊員へ **相対方位（前方/後方/左方/右方）と距離付きのオペレーター警報** を自動送信します。
* **戦闘リザルト集計＆ランク評価:** ボス戦開始から撃破完了までのタイム・消費トリオン・ベイルアウト回数を `BattleStatsTracker` で集計し、終了時に S/A/B/C のボーダー隊員評価ランクをチャット表示＆履歴保存します。
* **端末UI起動・自動登録・専用3Dモデル・ボスラッシュ:**
  * ボーダー設定端末（`wt:terminal`）の「ネイバー戦闘シミュレーション」メニューに **全5ボス（ハイレイン / ヴィザ / エネドラ / ガトリン / ランバネイン）** の単独開始ボタンに加え、5体を連続討伐する **「黒トリガー・ボスラッシュ（全5体連戦）」** ボタンを搭載（撃破毎に5秒インターバル＋生存者トリオン `50%` 回復、スコア倍率 `1.6x`）。スポーンエッグ／`/summon` 経由の出現も `entitySpawn` で自動登録されます。
  * 交戦中は HUD 1行目にボス短縮名・残HP割合・フェーズ（例: `[ハイレイン 64% P2]` / `[RUSH 2/5 エネドラ 82% P1]`）が表示されます。
  * Resource Pack に各ボス専用のカスタム3Dジオメトリ（`wt_hyrein.geo.json` / `wt_viza.geo.json` / `wt_enedora.geo.json` / `wt_gatlin.geo.json` / `wt_ranbanein.geo.json`）、アニメーション（`wt_bosses.animation.json`）、プロシージャル生成テクスチャを同梱しています。
