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

## 3. エンティティJSONの必須要件 (`entities/hyrein.json`, `entities/viza.json`)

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

`main.ts` の中頻度ループ（`tick % 5 === 0`）から `BossController.tick()` を呼び出して運用します。

```typescript
import { world, system, Entity, Player, EntityComponentTypes, EntityHealthComponent } from "@minecraft/server";
import { BulletSystem } from "../triggers/BulletSystem";
import { TrionManager } from "../core/TrionManager";
import { BailoutSystem } from "../core/BailoutSystem";

export type BossType = "wt:hyrein" | "wt:viza";
type BossPhase = 1 | 2 | 3;

interface BossState {
  entityId: string;
  type: BossType;
  phase: BossPhase;
  nextSkillTick: number;
  isCasting: boolean; // 予備動作中（多重発動防止）
}

export class BossController {
  private static bosses = new Map<string, BossState>();

  static register(entity: Entity, type: BossType): void {
    this.bosses.set(entity.id, {
      entityId: entity.id,
      type,
      phase: 1,
      nextSkillTick: system.currentTick + 40,
      isCasting: false,
    });
    const name = type === "wt:hyrein" ? "ハイレイン（アレクトール）" : "ヴィザ（オルガノン）";
    world.sendMessage(`§5[BLACK TRIGGER] §f黒トリガー反応を検知：§c${name}`);
  }

  // main.ts の中頻度ループ（5ティック＝0.25秒ごと、プレイヤーループ外）から呼び出す
  static tick(): void {
    const now = system.currentTick;
    this.tickCubePrisons(now);

    for (const [id, state] of Array.from(this.bosses.entries())) {
      const boss = world.getEntity(id);
      if (!boss || !boss.isValid) {
        this.bosses.delete(id);
        continue;
      }

      this.checkPhaseTransition(boss, state);

      if (!state.isCasting && now >= state.nextSkillTick) {
        const players = boss.dimension.getPlayers({ location: boss.location, maxDistance: 45 });
        if (players.length > 0) {
          this.executePhaseSkill(boss, state, players[0]);
        }
      }
    }
  }

  private static checkPhaseTransition(boss: Entity, state: BossState): void {
    const health = boss.getComponent(EntityComponentTypes.Health) as EntityHealthComponent | undefined;
    if (!health) return;

    const ratio = health.currentValue / health.effectiveMax;
    let nextPhase: BossPhase = state.phase;

    if (ratio <= 0.3 && state.phase < 3) nextPhase = 3;
    else if (ratio <= 0.6 && state.phase < 2) nextPhase = 2;

    if (nextPhase !== state.phase) {
      state.phase = nextPhase;
      boss.dimension.spawnParticle("minecraft:totem_particle", boss.location);
      boss.dimension.playSound("mob.wither.spawn", boss.location, { volume: 1.5 });
      world.sendMessage(`§5[ALERT] §f黒トリガーの出力が上昇！（Phase ${nextPhase}）`);
    }
  }

  private static executePhaseSkill(boss: Entity, state: BossState, target: Player): void {
    state.isCasting = true;

    if (state.type === "wt:hyrein") {
      const shotCount = state.phase === 1 ? 3 : state.phase === 2 ? 5 : 8;
      this.castWithTelegraph(boss, state, 20, "mob.guardian.attack", () => {
        for (let i = 0; i < shotCount; i++) {
          BulletSystem.spawnEnemyShot(boss, target, "homing", { skipTelegraph: true });
        }
        if (state.phase >= 2 && Math.random() < 0.4) {
          this.applyCubePrison(target);
        }
      });
      state.nextSkillTick = system.currentTick + 20 + (state.phase === 3 ? 60 : 90);
    } else {
      this.castWithTelegraph(boss, state, 20, "item.trident.return", () => {
        if (state.phase >= 2) {
          const safeBehind = this.findSafeBehindTeleport(boss.dimension, target);
          if (safeBehind) boss.teleport(safeBehind);
        }
        this.executeOrganonRing(boss, 5.5, 22);
        if (state.phase === 3) {
          system.runTimeout(() => {
            if (boss.isValid) this.executeOrganonRing(boss, 9.0, 28);
          }, 10);
        }
      });
      state.nextSkillTick = system.currentTick + 20 + (state.phase === 3 ? 55 : 80);
    }
  }

  // 共通：予備動作（テレグラフ：20ティック＝1.0秒）を挟んでからスキルを実行
  private static castWithTelegraph(
    boss: Entity,
    state: BossState,
    delayTicks: number,
    warnSound: string,
    action: () => void
  ): void {
    boss.dimension.playSound(warnSound, boss.location, { volume: 2.0 });
    boss.dimension.spawnParticle("minecraft:dragon_breath_trail", {
      x: boss.location.x,
      y: boss.location.y + 1.5,
      z: boss.location.z,
    });

    system.runTimeout(() => {
      state.isCasting = false;
      if (boss.isValid) action();
    }, delayTicks);
  }

  // ハイレイン固有：キューブ化（3秒間の移動不能＋トリオン消費）
  private static applyCubePrison(target: Player): void {
    target.addEffect("slowness", 60, { amplifier: 10, showParticles: false });
    target.sendMessage("§5[WARNING] §fアレクトールによるキューブ化を検知！移動不能！");
    target.dimension.spawnParticle("minecraft:endrod", target.location);
    TrionManager.consume(target, 15);
    BailoutSystem.checkAndTrigger(target);
  }

  // ヴィザ固有：オルガノン（円周上の空間サンプリング斬撃）
  private static executeOrganonRing(boss: Entity, radius: number, damage: number): void {
    const center = boss.location;
    for (let i = 0; i < 16; i++) {
      const rad = (i / 16) * Math.PI * 2;
      boss.dimension.spawnParticle("minecraft:critical_hit_emitter", {
        x: center.x + Math.cos(rad) * radius,
        y: center.y + 1.0,
        z: center.z + Math.sin(rad) * radius,
      });
    }
    boss.dimension.playSound("mob.enderdragon.flap", center, { pitch: 1.4 });

    const victims = boss.dimension.getPlayers({ location: center, maxDistance: radius });
    for (const v of victims) {
      TrionManager.consume(v, damage);
      BailoutSystem.checkAndTrigger(v);
    }
  }
}
```

---

## 5. 実装済み拡張・ゲームデザイン仕様

* **テレグラフ時間（20 tick = 1.0秒）:** マルチプレイ時の通信遅延を考慮し、両ボスのスキル発動前テレグラフを **20ティック（1.0秒）** に設定しています（`BOSS_CONFIG.TELEGRAPH_TICKS`）。
* **オルガノンのシールド防御連携:** ヴィザのリング斬撃（`executeOrganonRing`）は `Shield.tryBlock`（ボス中心方向の正面判定・耐久負荷倍率 `1.25x`）と連携しており、ボス方向を向いてシールド展開していれば直撃を軽減可能です。
* **ヴィザの背後テレポート安全補正:** プレイヤーが壁を背にしていた場合の壁埋まり・奈落落下を防ぐため、`背後3m → 背後2m → 左右2.5m → プレイヤー至近` の順で足元ブロックと2ブロック空間を確認してテレポート先を補正します。
* **マルチプレイ向けキューブ救出ギミック:** ハイレインの「キューブ化」で拘束された味方プレイヤーに対し、他のプレイヤーが **半径 2.6m 以内へ近づいてスニーク** すると、`slowness` を即時解除し破砕演出＋通知を行います。また拘束発生時やボスの大技予備動作時には、周囲の隊員へ **相対方位（前方/後方/左方/右方）と距離付きのオペレーター警報** を自動送信します。
* **戦闘リザルト集計＆ランク評価:** ボス戦開始から撃破完了までのタイム・消費トリオン・ベイルアウト回数を `BattleStatsTracker` で集計し、終了時に S/A/B/C のボーダー隊員評価ランクをチャット表示＆履歴保存します。
* **端末UI起動・自動登録・専用3Dモデル:**
  * ボーダー設定端末（`wt:terminal`）の「ネイバー戦闘シミュレーション」メニューに **「ボス戦：ハイレイン（アレクトール）」「ボス戦：ヴィザ（オルガノン）」** の単独開始ボタンを追加（スポーンエッグ／`/summon` 経由の出現も `entitySpawn` で自動登録）。
  * Resource Pack に両ボス専用のカスタム3Dジオメトリ（`wt_hyrein.geo.json` / `wt_viza.geo.json`）、アニメーション（`wt_bosses.animation.json` — 浮遊アレクトールキューブ・回転オルガノンリング刃）、プロシージャル生成テクスチャを同梱しています。
