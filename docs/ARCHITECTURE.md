# ワールドトリガー再現アドオン（Minecraft統合版）全体設計書

## 1. ディレクトリ構成（一方向依存アーキテクチャ）

循環参照を防ぎ、保守性とテスト容易性を確保するため、上位層から下位層への一方向依存となる6層構造を採用します。

```text
behavior_packs/wt_addon/
├── manifest.json                 # @minecraft/server, @minecraft/server-ui の依存定義
├── entities/
│   ├── player.json               # Entity Properties (wt:is_shield_active, wt:is_bagworm_active)
│   ├── marmod.json               # トリオン兵: モールモッド (高速近接・飛びかかり強襲)
│   ├── rad.json                  # トリオン兵: ラッド (小型隠密・接近トリオン攪乱)
│   ├── dog.json                  # トリオン兵: ドグ (群れ高速突撃・群れ加速バフ)
│   ├── idra.json                 # トリオン兵: アイドラ (人型連携・集中誘導射撃＆盾防御)
│   ├── bamster.json              # トリオン兵: バムスター (大型・高耐性・爆発砲撃)
│   ├── ilgar.json                # トリオン兵: イルガー (大型爆撃・低HP自爆モード)
│   ├── bander.json               # トリオン兵: バンダー (重装砲撃・3方向拡散砲撃)
│   ├── rabit.json                # トリオン兵: ラービット (精鋭・高装甲閾値15)
│   ├── hyrein.json               # 黒トリガーボス: ハイレイン（アレクトール / HP400）
│   ├── viza.json                 # 黒トリガーボス: ヴィザ（オルガノン / HP400）
│   ├── enedora.json              # 黒トリガーボス: エネドラ（ボルボロス / HP380）
│   └── gatlin.json               # 遠征部隊ボス: ガトリン（バシリッサ / HP420）
│   └── ranbanein.json            # アフトクラトルボス: ランバネイン（ケリードーン / HP400）
├── items/                        # 各カスタムアイテムJSON (wt:kogetsu, wt:viper, wt:terminal 等)
└── src/                          # TypeScript ソースコード（※ビルド後 scripts/main.js へ出力）
    ├── main.ts                   # 【最上位】イベント登録・統合ループの司令塔
    ├── config/                   # 【基盤層】定数・設定永続化（他層に依存しない）
    │   ├── constants.ts          #   トリオン初期値、HQ座標、トリオン兵装甲/砲撃定数
    │   └── PlayerConfig.ts       #   操作モード・ロードアウトのJSON保存/読込（キャッシュ付）
    ├── utils/                    # 【基盤層】純粋な計算ユーティリティ
    │   ├── VectorMath.ts         #   ベクトル加算・内積・外積・3次ベジェ曲線
    │   ├── BattleRank.ts         #   戦闘リザルト・隊員評価ランク（S/A/B/C）算出
    │   ├── RankWarRules.ts       #   B級ランク戦（個人／チーム）スコア・勝敗順位集計
    │   └── CompositeBullet.ts    #   合成弾（トマホーク／サラマンダー／ギムレット）構成判定
    ├── core/                     # 【コア層】ゲームの基本ルール・共通UI
    │   ├── TrionManager.ts       #   トリオン値の管理・消費
    │   ├── BailoutSystem.ts      #   緊急脱出の判定・実行・状態一括リセット
    │   ├── BattleStatsTracker.ts #   防衛戦・ボス戦の戦績集計＆履歴管理
    │   ├── BorderFx.ts           #   電子音・オペレーター通知・換装/ヒット演出
    │   ├── RadarSystem.ts        #   相対方位レーダー計算（プレイヤー＋ネイバー探知）
    │   └── HudManager.ts         #   アクションバー（2行UI＋ウェーブ状況）の一元描画
    ├── simulation/               # 【シミュレーション層】ネイバー侵攻・ボス戦・ランク戦制御
    │   ├── NeighborSimManager.ts #   全3ウェーブ管理・ゲート演出・装甲判定・スタック対策
    │   ├── BossController.ts     #   黒トリガーボスFSM（3フェーズ・1.0秒テレグラフ・キューブ救出）
    │   └── RankWarManager.ts     #   対人・マルチプレイ向けB級ランク戦（個人／チーム戦）進行管理
    ├── triggers/                 # 【機能層】各トリガーの固有ロジック
    │   ├── TriggerManager.ts     #   メイン/サブ状態管理・ディスパッチ
    │   ├── Kogetsu.ts            #   旋空弧月（空間サンプリング・装甲判定連携）
    │   ├── Scorpion.ts           #   スコーピオン（高速踏み込み斬撃・モールクロー）
    │   ├── Raygust.ts            #   レイガスト（スラスター突進・盾形態防御）
    │   ├── Shield.ts             #   内積による正面防御判定（敵仮想弾丸対応）
    │   ├── Escudo.ts             #   エスクード（一時隆起トリオン隔壁・自動原状回復）
    │   ├── BulletSystem.ts       #   仮想弾丸エンジン（アステロイド/ハウンド/バイパー/メテオラ＋敵砲撃）
    │   ├── ViperPresets.ts       #   バイパーのローカル座標プリセット定義
    │   ├── ViperSelector.ts      #   バイパー軌道切替（ホイール／順次切替）
    │   ├── Grasshopper.ts        #   自己跳躍・設置型パッド
    │   ├── Bagworm.ts            #   ステルス・wt_stealthタグ連携・ネームタグ制御・維持消費
    │   ├── Chameleon.ts          #   光学迷彩（完全透明化・他トリガー併用時自動解除）
    │   ├── Starmaker.ts          #   マーキング弾オプション（wt_markedタグ・ステルス看破）
    │   ├── Spider.ts             #   スパイダー（ワイヤー陣地構築・接触移動低下）
    │   └── SniperSystem.ts       #   ライトニング・イーグレット・アイビス（ズーム・ヒットスキャン・装甲判定）
    ├── input/                    # 【入力層】デバイス差を吸収する入力ハンドラ
    │   └── ChargeInputHandler.ts #   短押し発射／長押し切替（スマホ対応）
    └── ui/                       # 【UI層】試合前カスタマイズ・シミュレーション起動画面
        └── LoadoutMenu.ts        #   ActionFormData / ModalFormData（端末メニュー）

resource_packs/wt_addon/
├── entity/                       # player / トリオン兵3種 / 黒トリガーボス2種 クライアント定義
├── models/entity/                # 装備3Dモデル ＋ トリオン兵3種・黒トリガーボス2種ジオメトリ
├── animations/                   # wt_trion_soldiers.animation.json / wt_bosses.animation.json
├── render_controllers/           # 装備＆ネイバー・ボス共通レンダーコントローラ
├── particles/                    # トリオン弾道・シールド破砕・敵砲撃（enemy_trion_trail）
└── textures/                     # tools/generate_textures.mjs で生成される各種テクスチャ
```

---

## 2. `src/main.ts`（統合オーケストレーター）

イベント購読および3段階の実行頻度（20Hz / 4Hz / 1Hz）による単一ループを集約します。

```typescript
import { world, system, Player } from "@minecraft/server";
import { PlayerConfig } from "./config/PlayerConfig";
import { TrionManager } from "./core/TrionManager";
import { BailoutSystem } from "./core/BailoutSystem";
import { HudManager } from "./core/HudManager";
import { TriggerManager } from "./triggers/TriggerManager";
import { BulletSystem } from "./triggers/BulletSystem";
import { ViperSelector } from "./triggers/ViperSelector";
import { Grasshopper } from "./triggers/Grasshopper";
import { Bagworm } from "./triggers/Bagworm";
import { SniperSystem } from "./triggers/SniperSystem";
import { Shield } from "./triggers/Shield";
import { ChargeInputHandler } from "./input/ChargeInputHandler";
import { LoadoutMenu } from "./ui/LoadoutMenu";

// 1. 入力ハンドラ等の初期化
ChargeInputHandler.init();

// 2. プレイヤー参加・退出イベント
world.afterEvents.playerSpawn.subscribe((event) => {
  TrionManager.initPlayer(event.player);
});

world.afterEvents.playerLeave.subscribe((event) => {
  // 退出時のメモリリーク防止（各Map/SetからプレイヤーIDを削除）
  TriggerManager.clearPlayer(event.playerId);
});

// 3. アイテム使用イベント（設定端末・通常トリガー発動）
world.afterEvents.itemUse.subscribe((event) => {
  const player = event.source;
  const itemId = event.itemStack.typeId;

  // ボーダー設定端末ならUIを開く
  if (itemId === "wt:terminal") {
    LoadoutMenu.openMainMenu(player);
    return;
  }

  // スナイパー射撃
  if (itemId === "wt:egret") {
    SniperSystem.fire(player, "egret");
    return;
  }
  if (itemId === "wt:ibis") {
    SniperSystem.fire(player, "ibis");
    return;
  }

  // バイパー（ホイール切替モード時のみ即時発射。長押しモード時はChargeInputHandlerが処理）
  if (itemId === "wt:viper") {
    const cfg = PlayerConfig.load(player);
    if (cfg.controlMode === "wheel") {
      BulletSystem.spawnViper(player);
    }
    return;
  }

  // その他のメイン・サブトリガー（弧月・シールド・グラスホッパー・バッグワーム等）
  TriggerManager.handleItemUse(player, system.currentTick);
});

// 4. 被弾イベント（シールド防御 → トリオン消費 → ベイルアウト判定）
world.afterEvents.entityHurt.subscribe((event) => {
  if (!(event.hurtEntity instanceof Player)) return;
  const defender = event.hurtEntity;
  const attacker = event.damageSource.damagingEntity;

  // シールド防御判定
  const blocked = Shield.tryBlock(defender, attacker, event.damage);
  if (!blocked) {
    TrionManager.consume(defender, event.damage * 5);
  }

  // 緊急脱出チェック
  BailoutSystem.checkAndTrigger(defender);
});

// 5. 統合メインループ（単一の1ティックループ内で周波数別に間引き実行）
system.runInterval(() => {
  const tick = system.currentTick;

  // --- 【毎ティック (20Hz)】物理演算・当たり判定 ---
  BulletSystem.tick();
  Grasshopper.tick();

  const players = world.getAllPlayers();

  for (const player of players) {
    const heldItem = player.getComponent("minecraft:equippable")?.getEquipment("Mainhand");
    const itemId = heldItem?.typeId ?? "";

    // ホイール切替モード時のスロット監視（毎ティック）
    if (PlayerConfig.load(player).controlMode === "wheel") {
      ViperSelector.tick(player, itemId === "wt:viper");
    }

    // --- 【中頻度 (4Hz / 0.25秒ごと)】UI更新・ズーム維持 ---
    if (tick % 5 === 0) {
      const isHoldingSniper = itemId === "wt:egret" || itemId === "wt:ibis";
      SniperSystem.tickZoom(player, isHoldingSniper);
      HudManager.update(player, itemId === "wt:viper");
    }

    // --- 【低頻度 (1Hz / 1秒ごと)】持続消費・トリオン漏出 ---
    if (tick % 20 === 0) {
      Bagworm.tickDrain(player);
      BailoutSystem.checkAndTrigger(player);
    }
  }
}, 1);
```

---

## 3. 実装・運用上の重要ポイント

1. **単一ループ＋剰余分岐（`tick % 5 === 0`）**
   `world.getAllPlayers()` の呼び出しを1回に抑えつつ、「弾丸着弾 → トリオン消費 → ベイルアウト判定 → HUD更新」の実行順序を決定論的に保証します。
2. **`PlayerConfig.load()` のインメモリキャッシュ化**
   毎ティック `JSON.parse` を走らせないよう、`PlayerConfig` 内部に `Map<string, PlayerConfigData>` を保持し、読み込みはキャッシュから返し、`save()` 時のみ両方更新します。
3. **ベイルアウト時の一括リセットとシミュレーション連携**
   `BailoutSystem.executeBailout()` 内で `Bagworm.deactivate()`（`wt_stealth` タグ解除含む）・`TriggerManager.resetCombatState()`・`NeighborSimManager.onPlayerBailout()` を必ず呼び出し、描画残存バグの防止と全隊員ベイルアウト時のシミュレーション失敗判定を同期します。
4. **ネイバー戦闘シミュレーション＆黒トリガーボス戦のハイブリッド設計**
   詳細は [NEIGHBOR_SIMULATION.md](./NEIGHBOR_SIMULATION.md) および [BOSS_SPEC.md](./BOSS_SPEC.md) を参照してください。基本AI・移動・ボスHPバー表示はエンティティJSON側で処理し、プレイヤーループ外の 4Hz（`tick % 5 === 0`）で `BossController.tick()`、1Hz（`tick % 20 === 0`）で `NeighborSimManager.tick()` を駆動します。
5. **`HudManager` のプロバイダ登録による厳密な単方向依存**
   `core/HudManager.ts` は `triggers/`・`simulation/` を直接 import せず、`main.ts` から `registerScopeProvider` / `registerStatusTagProvider` / `registerOverlayProvider` で各種ステータスを注入します（`tools/validate.mjs` の `core` 層依存チェックで強制検証）。

