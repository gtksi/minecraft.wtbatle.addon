# ワールドトリガー再現アドオン（Minecraft統合版）全体設計書

## 1. ディレクトリ構成（一方向依存アーキテクチャ）

循環参照を防ぎ、保守性とテスト容易性を確保するため、上位層から下位層への一方向依存となる階層構造（`main.ts` → `ui/`, `input/` → `simulation/`, `triggers/`, `stage/` → `core/` → `config/`, `utils/`、`triggers/ → simulation/`・`stage/ → simulation|triggers/` 禁止）を採用します。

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
│   ├── gatlin.json               # 遠征部隊ボス: ガトリン（バシリッサ / HP420）
│   ├── ranbanein.json            # アフトクラトルボス: ランバネイン（ケリードーン / HP400）
│   └── decoy_target.json         # ユーティリティ: ダミービーコンPvEデコイ（wt:decoy_target）
├── items/                        # 各カスタムアイテムJSON (wt:kogetsu, wt:viper, wt:terminal 等)
└── src/                          # TypeScript ソースコード（※ビルド後 scripts/main.js へ出力）
    ├── main.ts                   # 【最上位】イベント登録・統合ループの司令塔
    ├── config/                   # 【基盤層】定数・設定永続化（他層に依存しない）
    │   ├── TriggerStats.ts       #   全16攻撃技パラメータ一元テーブル（コスト・CD・威力・弾数・貫通）
    │   ├── constants.ts          #   トリオン初期値、HQ座標、TriggerStats連動定数、PvE補正・スケーリング定数
    │   └── PlayerConfig.ts       #   操作モード・ロードアウトのJSON保存/読込（キャッシュ付）
    ├── utils/                    # 【基盤層】純粋な計算ユーティリティ
    │   ├── VectorMath.ts         #   ベクトル加算・内積・外積・3次ベジェ曲線
    │   ├── CombatMath.ts         #   装甲貫通・弱点露出・奇襲・装甲削りの純粋計算
    │   ├── TriggerMetrics.ts     #   トリガーDPS・DPT・総威力・装甲貫通ランク／図鑑行の純粋算出
    │   ├── WaveScaling.ts        #   1〜3人3軸スケーリング・雑魚湧き展開・全滅敗北判定の純粋計算
    │   ├── BattleRank.ts         #   戦闘リザルト・隊員評価ランク（S/A/B/C）算出
    │   ├── RankWarRules.ts       #   B級ランク戦（個人／チーム）スコア・勝敗順位集計
    │   ├── CompositeBullet.ts    #   合成弾（トマホーク／サラマンダー／ギムレット）構成判定
    │   ├── BossRush.ts           #   ボスHP割合算出・ボスラッシュ遷移・HUD表示文字列整形
    │   ├── SpiderMath.ts         #   スパイダーの長距離アンカー分離・検索クラスター分割
    │   └── StageMath.ts          #   仮想ステージ 32×64×32 区画分割・Dirty交差・32×16×32 fill分割・ランダム組合せ・座標計算
    ├── core/                     # 【コア層】ゲームの基本ルール・共通UI
    │   ├── TrionManager.ts       #   トリオン値の管理・消費・部分回復／再構築比率設定
    │   ├── CombatResolver.ts     #   全トリガー共通のダメージ解決・装甲破壊・仮想HP倍率統合パイプライン
    │   ├── BailoutSystem.ts      #   緊急脱出の判定・実行・状態一括リセット
    │   ├── BattleStatsTracker.ts #   防衛戦・ボス戦の戦績集計＆履歴管理
    │   ├── BorderFx.ts           #   電子音・オペレーター通知・換装/ヒット演出
    │   ├── RadarSystem.ts        #   相対方位レーダー計算（プレイヤー＋ネイバー探知）
    │   └── HudManager.ts         #   アクションバー（2行UI＋ウェーブ状況）の一元描画
    ├── simulation/               # 【シミュレーション層】ネイバー侵攻・ボス戦・ランク戦制御
    │   ├── NeighborSimManager.ts #   全5ウェーブ管理・3軸動的スケーリング・15秒インターバル・共有ストック再出撃
    │   ├── BossController.ts     #   黒トリガーボスFSM（3フェーズ・1.0秒テレグラフ・キューブ救出）
    │   └── RankWarManager.ts     #   対人・マルチプレイ向けB級ランク戦（個人／チーム戦）進行管理
    ├── stage/                    # 【ステージ管理層】仮想戦闘空間生成・環境制御・スナップショット・段階修復
    │   ├── StageBuilder.ts       #   128×128 4×4区画プリセット4種×3環境・全12通りランダム生成・天空HQ⇔戦場ワープ・World状態永続化
    │   └── StageRepairManager.ts #   32×64×32区画保存・Dirty追跡・HQ退避・4tick段階復元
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
    │   ├── DummyBeacon.ts        #   ダミービーコン（偽装レーダー反応設置・RadarProvider連携）
    │   └── SniperSystem.ts       #   ライトニング・イーグレット・アイビス（ズーム・ヒットスキャン・装甲判定）
    ├── input/                    # 【入力層】デバイス差を吸収する入力ハンドラ
    │   └── ChargeInputHandler.ts #   短押し発射／長押し切替（スマホ対応）
    └── ui/                       # 【UI層】試合前カスタマイズ・シミュレーション起動画面
        └── LoadoutMenu.ts        #   ActionFormData / ModalFormData（端末メニュー）

resource_packs/wt_addon/
├── manifest.json                 # RP マニフェスト（BP依存連動・自動同梱）
├── entity/                       # player（シールド/バッグワーム描画連動含む）/ トリオン兵8種 / 人型ボス5種 クライアント定義
├── models/entity/                # 装備3Dモデル ＋ トリオン兵8種・人型ボス5種ジオメトリ
├── attachables/                  # 3D近接・狙撃武器アタッチブル（シールド/バッグワームは player.entity.json + render_controllers で切替）
├── animations/                   # wt_trion_soldiers.animation.json / wt_bosses.animation.json
├── render_controllers/           # 装備＆ネイバー・ボス共通レンダーコントローラ
├── particles/                    # トリオン弾道・シールド破砕・敵砲撃（enemy_trion_trail）
├── ui/                           # JSON UI フレーム (`hud_screen.json` 等)
├── texts/                        # 翻訳定義 (`ja_JP.lang` / `en_US.lang`)
├── font/                         # ボーダーHUD用フォント設定
└── textures/                     # tools/generate_textures.mjs で生成される各種テクスチャ
```

---

## 2. `src/main.ts`（統合オーケストレーター）

イベント購読および3段階の実行頻度（20Hz / 4Hz / 1Hz）による単一ループを集約します（※完全な実装は [src/main.ts](../behavior_packs/wt_addon/src/main.ts) を参照）。

- **イベント購読**:
  - `worldLoad` / `playerSpawn` / `playerLeave`: `/reload` 後の残存状態リセット（`camera.clear()`・残留エフェクト清掃含む）、リスポーン時の `BorderFx.clearPlayer`・`CombatResolver.clearAllSlowness`、永続プロパティ・HUD・フォグ環境同期（`StageBuilder.syncEnvironmentForPlayer`）、離脱時クリーンアップ（`cubePrisonWarnTicks`, `wheelHeldItemCache`, `LoadoutMenu.cancelPendingGateStart`, `BorderFx`, `ChargeInputHandler`, `TriggerManager`, `CombatResolver`, `BossController`, `NeighborSimManager`, `RankWarManager`）。
  - `entitySpawn`: スポーンエッグ・`/summon` 経由の人型ボスの自動登録（`BossController.ensureRegistered`）。
  - `entityDie`: プレイヤー死亡時は `RankWarManager.recordDamage` 連携のうえ `BailoutSystem.onPlayerLethalDeath` でベイルアウト同等リセット＆ストック／撃破点処理、非プレイヤー時は `NeighborSimManager.onEnemyDefeated`・`BossController.onEntityDie`・`CombatResolver.cleanupEntity` を実行。
  - `CombatResolver.registerPlayerDamageHandler`: 対プレイヤーのスクリプト攻撃（アイビス・ギムレット・鉛弾等）のバニラ HP 即死をバイパスし、`Shield.tryBlock` → `Raygust` → `TrionManager.consume` → `BailoutSystem.checkAndTrigger` のトリオン体統一パイプラインで解決。
  - `explosion` / `playerBreakBlock`: `StageRepairManager.markDirtyBlocks` / `markDirtyAt` による破壊区画の差分 Dirty 記録。
  - `scriptEventReceive`: `wt:build_arena` / `wt:set_env` / `wt:capture_stage` / `wt:repair_stage` 管理者コマンドの受付。
  - `itemUse`: 端末UI・キューブ拘束中のトリガー起動制限・スナイパー3種（`LIGHTNING` / `EGRET` / `IBIS`）・バイパー（ホイール切替時）および `TriggerManager.handleItemUse`。
  - `entityHurt`: トリオン兵の実効装甲無効化判定（`CombatResolver` 連携）、カメレオン奇襲ボーナス追撃（PvE/PvP共通）、ランク戦チーム戦 FF 防止（味方誤殴打時の迷彩保護）、カメレオン近接攻撃解除、グラスホッパー落下保護フェイルセーフ、正面シールド防御（爆発方向隔離）・トリオン消費・緊急脱出判定。
- **統合ループ**:
  - **20Hz（毎ティック）**: `BulletSystem.tick(players)`（80発上限・クラスター分割空間検索キャッシュ）、`Grasshopper.tick()`、`StageRepairManager.tick(tick, players)`（修復中のみ 4 ticks ごとに1区画復元）、`ViperSelector.tick()`（ホイール切替時・スロット変化キャッシュ）。
  - **4Hz（`tick % 5 === 0`）**: 共有 `RadarScanContext`（`CombatResolver.isTargetMarked`・低頻度ネイバー空間キャッシュ）を用いた `SniperSystem.tickZoom` / `TriggerManager.tickPlayer` / `HudManager.update`、`Escudo.tick`、`Starmaker.tick`、`Spider.tick`、`DummyBeacon.tick`、`BossController.tick`。
  - **1Hz（`tick % 20 === 0`）**: プレイヤーループ内で `HudManager.update` より先に `Bagworm.tickDrain`・`Chameleon.tickDrain`・`TrionManager.tickLeak`・`BailoutSystem.checkAndTrigger`・`TrionManager.flushDirty` を実行し、末尾で `NeighborSimManager.tick`・`RankWarManager.tick` を駆動。

---

## 3. 実装・運用上の重要ポイント

1. **単一ループ＋剰余分岐（`tick % 5 === 0` / `tick % 20 === 0`）**
   `world.getAllPlayers()` の呼び出しを共有しつつ、「弾丸着弾 → トリオン消費 → ベイルアウト判定 → HUD更新」の実行順序を決定論的に保証します。
2. **`PlayerConfig.load()` のインメモリキャッシュ化**
   毎ティック `JSON.parse` を走らせないよう、`PlayerConfig` 内部に `Map<string, PlayerConfigData>` を保持し、読み込みはキャッシュから返し、`save()` 時のみ両方更新します。
3. **ベイルアウト時の一括リセットと一方向依存（`registerResetHandler`）**
   `core/BailoutSystem.ts` は上位層を直接 import せず、`main.ts` から `BailoutSystem.registerResetHandler(...)` 経由で `BorderFx.clearPlayer()`・`ChargeInputHandler.clearPlayer()`・`Bagworm.deactivate()`・`Chameleon.deactivate()`・`TriggerManager.resetCombatState()`・`BossController.releaseCubePrison()`・`NeighborSimManager.onPlayerBailout()`・`RankWarManager.onPlayerBailout()` を一括実行します。また致死死亡時は `onPlayerLethalDeath` から `cancelBailoutTransfer(player)` でフリーカメラ・視覚効果を確実に解除します。
4. **ネイバー戦闘シミュレーション＆人型ボス戦のハイブリッド設計**
   詳細は [NEIGHBOR_SIMULATION.md](./NEIGHBOR_SIMULATION.md) および [BOSS_SPEC.md](./BOSS_SPEC.md) を参照してください。基本AI・移動・ボスHPバー表示はエンティティJSON側で処理し、プレイヤーループ外の 4Hz で `BossController.tick()`、1Hz で `NeighborSimManager.tick()` を駆動します。
5. **`HudManager` / モード相互排他 / 循環参照防止のプロバイダ登録**
   `CombatResolver.registerPlayerDamageHandler` によるスクリプト攻撃・バニラ被弾・爆発での対プレイヤー軽減（レイガスト40%軽減均一化）・鈍足デバフ優先度（キューブ拘束 > 鉛弾 > スパイダー > スナイパーズーム）一元解決および `CombatResolver.registerEnemyInterruptHandler` によるレッドバレット中断注入に加え、`BorderFx.registerFovPreserveChecker`・`CombatResolver.registerPvpBlockChecker`・`CombatResolver.registerEnemyDamageMultiplierProvider` を用いて下位層からの上位逆依存（`triggers/ → simulation/` 等）を排除しています。さらに `HudManager`（Scope/StatusTag/Overlay）・`RadarSystem`（Beacon/Stealth/Ally/NeighborPresence）・`StageBuilder`（`registerPreBuildHandler`）・`StageRepairManager`（`registerPreRepairHandler`/`registerRepairBlockChecker`）・各モード `registerPreStartHandler` も `main.ts` で一括配線し、`tools/validate.mjs` の層境界チェックで強制検証します。

