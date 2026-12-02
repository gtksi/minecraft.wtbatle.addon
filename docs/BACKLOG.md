# 開発バックログ（自律ループ管理台帳）

このファイルは `/goal` 等による連続自律開発ループ（`wt-dev-loop` スキル）の **Single Source of Truth（単一情報源）** です。

## ループ運用ルール
1. **1サイクル＝1タスク**: 着手時に1件だけ `[TODO]` → `[IN_PROGRESS]` に変更し、`npm run verify` パス・関連ドキュメント更新・`git commit` 完了後に `DONE` セクションへ移動する。
2. **優先度順**: 原則として `P1`（バグ修正・基盤改善・中核トリガー/モブ）→ `P2`（戦術幅拡張・ゲーム性改善）→ `P3`（やり込み・演出強化）の順に着手する。
3. **自律補充**: ループ中に新たなバグ・バランス課題・派生アイデアを発見した場合は、適切な優先度で `TODO` リストへ追記する。

---

## 進行中（IN_PROGRESS）

（現在進行中のタスクはありません）

---

## 未着手タスク（TODO）

### バグ修正・パフォーマンス・設計整合性
- [ ] **[TODO][P1][BUG] 単独ボス/Sim/RankWar/StageBuilder/StageRepair の排他制御・端末ワープ/環境/maxTrionロック・ボスラッシュ戦績上書き修正**
  - `main.ts` `preStartHandler`・`BossController.spawnBossInFrontOfPlayer`・`LoadoutMenu`（強制停止・`openStageMenu` 環境/Sky HQ/戦場ワープ・`openControlSettings` `maxTrion`・`pendingGateTimeoutId`・`!player.isValid`/ベイルアウト確認）・`StageBuilder.teleportToSkyHq`/`buildArena` 完了時永続化・`StageRepairManager.repairStage` 排他ガード・`BossController.register` ボスラッシュラベル上書き防止を修正。
- [ ] **[TODO][P1][BUG] カメレオン→バッグワーム切替ステルス破壊・鈍足デバフ優先度一元化・レイガスト二重軽減・敵砲撃シールドキュー汚染修正**
  - `Bagworm`/`Chameleon` 相互解除と `STEALTH_TAG`/`nameTag` 保護、`CombatResolver` での鈍足優先度（キューブ > 鉛弾 > スパイダー > ズーム）一元管理、`Raygust` 盾形態のバニラ耐性二重軽減解消、`Shield.tryBlock` 明示引数時のキュー非消費＆敵砲撃爆風判定の個別化を実装。
- [ ] **[TODO][P2][BUG] 戦闘ロジック不整合一括修正（バイパー長押し迷彩・PvP近接倍率・遅延弾キャンセル・メテオラ直撃漏れ・弾CD・スラスター壁貫通・スパイダー判定）**
  - `ChargeInputHandler` の `runWithChameleonGuard` 統一、`main.ts` PvP近接の奇襲/スタアメーカー適用＆味方誤爆迷彩保護、`BulletSystem` 遅延発射キャンセル・奇襲フラグ保持・鉛弾対人統合・`detonateMeteora` 直撃保証・`trySpend` 後CD＆合成弾CD共有・空間クエリ分割、`Raygust` ブロック遮断、`Spider` 線分判定＆`hit.face` 設置補正を実装。
- [ ] **[TODO][P2][BUG] シミュレーション/修復エッジケース修正（RankWar 5pt離脱判定・Simインターバル離脱敗北・イルガー5秒自爆ズレ・スナップショット全失敗時メタ残留）**
  - `RankWarManager.clearPlayer` の `findTargetScoreWinner` 追加、`NeighborSimManager.clearPlayer` の `interval` 除外＆イルガー初回減算スキップ、`StageRepairManager.captureStage` 全失敗時のメタ初期化＆失敗件数通知を実装。
- [ ] **[TODO][P2][PERF] 4Hzレーダー/敵索敵のインメモリ化・クラスタキャッシュ化および20Hzループ細部最適化**
  - `RadarSystem.ts` / `BulletSystem.isTargetTrackable` の `CombatResolver.isTargetMarked`・インメモリステルス統一＆`isBailingOut` 追加、レーダーネイバー低頻度/空間キャッシュ化、`main.ts` 1Hz処理順是正（消費→HUD）＆`Equippable` 最適化、`StageRepairManager.tick` の `players` 共有を実装。
- [ ] **[TODO][P2][ARCH] `simulation/` ⇔ `triggers/` 相互循環依存の解消と `validate.mjs` レイヤー境界検証強化**
  - `BulletSystem` / `SniperSystem` から `simulation/` への直接参照を `core/` 層のコールバック注入（`main.ts` 配線）へ置き換え、`tools/validate.mjs` に `triggers/ → simulation/` 禁止検査を追加する。
- [ ] **[TODO][P3][POLISH] スタアメーカー初撃ダメージ修正・レイガスト突進時盾解除・RankWar同点/クランプ表示・終了後状態クリーンアップ・暗背景`§8`→`§7`**
  - `BulletSystem` スタアメーカーの `markTarget` 後置、`Raygust.executeThruster` 時の盾解除、`RankWarManager` DRAW/クランプ秒数表記、`NeighborSimManager` 終了時 Set クリア＆`BossController.clearPlayer` 全員離脱時ボスラッシュ停止、暗背景 `§8`→`§7` 修正を実装。

### ドキュメント同期（TODO）
- [ ] **[TODO][P3][DOCS] トリガー図鑑文言・NEIGHBOR_SIMULATION・STAGE_BUILDER_SPEC・PLAYER_MANUAL・PVE_BALANCE_SPEC・ARCHITECTURE 細部同期**
  - `LoadoutMenu.ts` 図鑑3箇所（メテオラ/鉛弾/ギムレット）、`NEIGHBOR_SIMULATION.md`（バンダー拡散角 `0.22`）、`STAGE_BUILDER_SPEC.md`（バムスター高 `2.4m`・`city_a` `64×64`・旧コード注記）、`PLAYER_MANUAL.md`（シールド超過仕様）、`PVE_BALANCE_SPEC.md`（JSON例）、`ARCHITECTURE.md`（登録ハンドラ・層構成）を実コードと同期する。

### トリガー追加（機能拡張）
（進行中／未着手のトリガー追加タスクはありません）

### モブ・ボス追加（ネイバー拡張）
（未着手のモブ追加タスクはありません）

### ゲーム性・UI・シミュレーション改善
（未着手の改善タスクはありません）

---

## 完了済み履歴（DONE）

- [x] **[DONE]** ベイルアウト中致死死亡/reload時のフリーカメラ残留（`BailoutSystem.onPlayerLethalDeath`・`main.ts` `sanitizePlayerTransientState`）・一時エフェクト復帰漏れ（`slowness`/`resistance`/`slow_falling`＆`Chameleon`考慮ネームタグ）・ベイルアウト/リスポーン時 `BorderFx.clearPlayer` 停止漏れを修正（2026-12-03）

- [x] **[DONE]** ボーダー端末「トリガー戦術データ図鑑（DPS / DPT / 装甲貫通）」UI（`LoadoutMenu.openTriggerCodexMenu`・`TriggerMetrics` 装甲貫通バッジ/図鑑行フォーマッター・`TRIGGER_STATS` 連携・単体テスト20・`PLAYER_MANUAL.md`/`ARCHITECTURE.md` 同期）を実装（2026-12-03）

- [x] **[DONE]** `BulletSystem.tick` / `SniperSystem.measureSightline` の20Hz/4Hzステルス判定を `CombatResolver.isTargetMarked`・`Bagworm.isActive`・`Chameleon.isActive` のメモリ参照へ最適化、`Starmaker.tick` 自然期限切れ/無効化時の `CombatResolver.clearStarmaker` 同期、`StageBuilder.buildArena` の `runJob` 失敗保護、および `main.ts`（`worldLoad` フォグ再同期・`wt:build_arena`/`wt:set_env` Overworld安全解決・`wt:capture_stage`/`wt:repair_stage` セッション排他ガード）を実装（2026-12-03）

- [x] **[DONE]** `STAGE_BUILDER_SPEC.md`・`LOADOUT_MENU_STAGE_SPEC.md`・`PLAYER_MANUAL.md`・`ARCHITECTURE.md`・`README.md` を現行 `StageBuilder` / `StageMath` / `LoadoutMenu`（4マップ×3環境・全12通りランダム生成・推奨トリガー・ドロップ地点/Sky HQワープ・`NeighborSimManager` 連携・状態永続化）に完全同期（2026-12-02）

- [x] **[DONE]** `STAGE_PRESETS` の推奨トリガー・専用ドロップ座標（`dropOffset`）、`StageMath.ts` / `StageBuilder.ts` の全12通りランダム生成（`buildRandomArena`）＆天空HQ⇔戦場安全ワープ（`teleportToArena` / `teleportToSkyHq`）、`LoadoutMenu` ステージ設定UI強化および単体テスト19拡充を実装（2026-12-02）

- [x] **[DONE]** デコイのジャンプパッド消費/天井埋まり・イルガー中断無限ループ・レイガスト耐性持越し・グラスホッパー段差掠り猶予消失・エスクード重なり窒息・敵砲撃爆心地シールド判定・ヴィザ/エネドラP3追撃タイムアウト追跡の細部修正を完了（2026-12-02）

- [x] **[DONE]** `StageBuilder`（4種アリーナ自動生成＆3種環境設定：`city_a` / `riverbed` / `industrial` / `mall` × `day` / `night_blackout` / `fog_rain`、マルチゲート連携、モール高高度イルガー対応、`wt:build_arena` / `wt:set_env`、`LoadoutMenu` 2段階ステージ選択UI、専用UIアイコン、単体テスト19）を実装＆統合（2026-12-02）

- [x] **[DONE]** `TRIGGER_REBALANCE_SPEC.md` のリバランス結果および構成を `PLAYER_MANUAL.md` / `PVE_BALANCE_SPEC.md` / `ARCHITECTURE.md` / `TRIGGER_REBALANCE_SPEC.md` / `README.md` に同期（[TRIGGER_REBALANCE_SPEC.md](./TRIGGER_REBALANCE_SPEC.md) 3/3）（2026-12-02）

- [x] **[DONE]** PvE最適化7トリガー（アステロイド・ハウンド・トマホーク・ギムレット・ライトニング・イーグレット・アイビス）の数値リバランスを `TriggerStats.ts` へ適用し、DPS/DPTパリティ・重装甲貫通・範囲序列の単体テスト18を追加＆検証完了（[TRIGGER_REBALANCE_SPEC.md](./TRIGGER_REBALANCE_SPEC.md) 2/3）（2026-12-02）

- [x] **[DONE]** `src/config/TriggerStats.ts`（全16攻撃技パラメータ一元テーブル）と `src/utils/TriggerMetrics.ts`（DPS/DPT/総威力純粋計算）を導入し、`constants.ts` (`TRIGGER_BALANCE`) を単一情報源へリファクタ＆単体テスト17を追加（[TRIGGER_REBALANCE_SPEC.md](./TRIGGER_REBALANCE_SPEC.md) 1/3）（2026-12-02）

- [x] **[DONE]** B級ランク戦のライブ戦況HUD強化（`[RW XXs R:X v B:Y /5]` / `[RW XXs R:X(残) v B:Y(残)]` / `[RW XXs ALIVE:X/Y TOP:Z]`）および HQ 再出撃対応の「5pt先取ポイント制チーム戦」（`utils/RankWarRules.ts`・`RankWarManager`・`LoadoutMenu`・単体テスト・`PLAYER_MANUAL.md` 同期）を実装（2026-12-02）

- [x] **[DONE]** `RadarSystem.scan` の距離制限＆座標スナップショット化、`HudManager` の `Bagworm.isActive` メモリ判定化、`main.ts` 非スニーク時 `Equippable` スキップ＆`handleItemUse` 引数渡し、`SpiderMath` 空間クラスター分割＆`wt:decoy_target` 除外、`BossController` ガトリンP3候補キャッシュ＆非交戦時1Hz間引き、および `NeighborSimManager` のプレイヤーキャッシュ＆$O(P)$ 最寄り探索化（＋単体テスト・`ARCHITECTURE.md` 同期）を実装（2026-12-02）

- [x] **[DONE]** `PLAYER_MANUAL.md`（プリセット6種・12セグメントHUD例・ハウンド対カメレオン/スタアメーカー仕様・足元ゲート10秒待機・イルガー歩行AI・対バンダー狙撃）・`NEIGHBOR_SIMULATION.md`（`"subject": "other"`・`ENEMY_HOMING` 12tick値・バンダー両翼0tick）・`ARCHITECTURE.md`（`worldLoad`/`entitySpawn`/`DummyBeacon.tick`/`TrionManager.flushDirty`/RP構成）・`DEPLOY.md`（BDS用 `world_resource_packs.json`）・`SETUP_GUIDE.md`（破壊対象4種追記）の同期を完了（2026-12-02）

- [x] **[DONE]** 黒トリガーボス HUD テレメトリ強化（ボス短縮名・残HP%・フェーズ表示）および全5体連続討伐「黒トリガー・ボスラッシュ」モード（5秒インターバル・撃破毎50%トリオン回復・倍率`1.6x`・`utils/BossRush.ts`・単体テスト・`BOSS_SPEC.md`/`PLAYER_MANUAL.md`/`ARCHITECTURE.md`同期）を実装（2026-12-02）

- [x] **[DONE]** `NeighborSimManager.start` 再起動時の乱入ボス先行撤収・全設置物一括クリア、`RankWarManager.start` 時の HP/戦闘状態全回復・参加範囲(96m)限定、`Starmaker.clearAll` の `CombatResolver.clearStarmaker` 連携、`Grasshopper.clearAll` 追加、`BorderFx.playTriggerOn` 終了時 `FOV 62` 固定解消（`isZooming` 判定化）、`worldLoad`/`playerSpawn` のカメラ・HUD・`wt_stealth` 復帰、およびハイレイン キューブ拘束中のトリガー起動制限を実装（2026-12-02）

- [x] **[DONE]** 防衛拠点モードのコア耐久3段階化（`CORE:3/3`・`3.5m`被弾時3秒無敵＆押し戻し・`10m`接近警報・HUD表示）および `LoadoutMenu` のイルガー「5秒自爆特攻」表記同期を実装

- [x] **[DONE]** 全13種トリオン兵/ボス JSON のスタアメーカー `wt_marked` AI看破対応、`CombatResolver.markExternalSlowness` によるスナイパー/キューブ解除時の鉛弾・スパイダー鈍足保持、`TriggerManager.runWithChameleonGuard`＋近接限定解除によるカメレオン誤解除防止、`Shield` FIFO 保留キュー化、および敵弾シールド消費時の即時ベイルアウト判定を実装

- [x] **[DONE]** `PVE_WAVE_SCALING_SPEC.md` / `PVE_BALANCE_SPEC.md` / `BOSS_SPEC.md` の仕様乖離・全8種報酬・5ボス構成・`Shield.tryBlock` 5倍トリオン消費・破損コードブロック修正を完了

- [x] **[DONE]** `LOADOUT_PRESETS` に「支援・ワイヤー陣地特化型」「重装・前線突破型」を追加し、`RankWarManager.getPlayerHudTag` による `[RED/BLUE K:X]` HUD表示・`LoadoutMenu` 120秒/180秒ルール選択およびプリセット整合性単体テストを実装

- [x] **[DONE]** `BulletSystem.tick` のディメンション単位空間検索＆ブロック判定メモ化・Swap-and-Pop 削除化・`main.ts` `world.getAllPlayers()` 共有、`Kogetsu.executeSenku` の候補座標事前スナップショット＆ブロックキャッシュ化、および `SniperSystem.fire` の同期レーザー粒子削減を実装

- [x] **[DONE]** 交戦中の `LoadoutMenu` トリオン全回復・HQ座標上書き・ステージ操作・難易度途中変更ロック、`cancelPendingGateStart` によるランク戦開始／退出時の遅延ゲート競合解除、および `CompositeBullet` / `TriggerManager` / HUD での `HOUND+METEORA` サラマンダー発動修正を実装

- [x] **[DONE]** `CombatResolver.isPvpBlocked` / `RadarSystem.registerAllyChecker` による PvE 協力戦・ボス戦の味方誤射／ハウンド味方追尾防止＆`§a*`識別表示、および `WaveScaling.resolveEnemyHpMultiplier` による雑魚二重スケーリング解消（管理下の精鋭/大型のみ適用＋バニラ近接/スタアメーカー反映）を実装

- [x] **[DONE]** `EntityDamageCause.override` 統一による多段バースト弾・協力集中砲火・カメレオン奇襲追撃の 10tick i-frame 消失解消、および `CombatMath.computeExplosionIncomingOrigin` / `computeShieldAlignment` によるメテオラ・トマホーク・サラマンダー直撃時の正面シールド貫通バグ修正を実装

- [x] **[DONE]** `CombatResolver.registerPlayerDamageHandler` による対プレイヤー致死HP素通り防止、`entityDie` ベイルアウト同等フォールバック＆リスポーン時 `ensureTerminal`、`BailoutSystem.cancelBailoutTransfer` による 13tick 演出中の無敵保護＆早期再出撃テレポート競合解消を実装

- [x] **[DONE]** `NeighborSimManager` の `failMission()` 直後誤クリア防止、`isChunkLoaded` による未ロードチャンク誤撃破判定解消（`BossController.onEntityDie` 連携含む）、`participantIds.size` 基準の離脱後敗北判定、インターバル中ベイルアウト対応、および `redeployPlayer` 失敗時リトライを実装

- [x] **[DONE]** `StageRepairManager` の仕様同期・設計書・導入手順書・プレイヤーマニュアル更新（`STAGE_REPAIR_SPEC.md`, `ARCHITECTURE.md`, `SETUP_GUIDE.md`, `PLAYER_MANUAL.md`, `README.md`）を完了

- [x] **[DONE]** 爆発・ブロック破壊の Dirty 追跡（`explosion` / `playerBreakBlock` / `BulletSystem` / `NeighborSimManager`）・`Escudo.clearAll(true)` 先行クリア連携・侵攻戦/ランク戦/ボス戦終了時自動修復・修復中開始ガード・`/scriptevent wt:capture_stage` & `wt:repair_stage`・端末 HQ ツール UI 連携を実装（[STAGE_REPAIR_SPEC.md](./STAGE_REPAIR_SPEC.md)）

- [x] **[DONE]** `StageRepairManager` 基盤・32×64×32区画分割＆Dirty交差計算（`StageMath.ts`）・`STAGE_REPAIR_CONFIG` 定数・アーキテクチャ検証ルール(`stage`層)・単体テストを実装（[STAGE_REPAIR_SPEC.md](./STAGE_REPAIR_SPEC.md)）

- [x] **[DONE]** PvE 動的スケーリング・5ウェーブ構成・共有ストック再出撃の仕様書同期（`NEIGHBOR_SIMULATION.md`, `PLAYER_MANUAL.md`, `ARCHITECTURE.md`, `README.md`）および `unit_test.mjs` の5ウェーブ＆イルガー大破検証テスト拡充を完了

- [x] **[DONE]** 共有再構築ストック（ソロ2/2人3/3人4）による75%トリオン自動再出撃（10秒/15秒）・ウェーブ突破時50%救済・ソロ/協力別全滅敗北判定・`LoadoutMenu` 戦闘中装備ロック/15秒インターバル解禁および HUD 表示（`STK`/`INT`/`REBUILD`/`OUT`）を実装

- [x] **[DONE]** `NeighborSimManager` 5ウェーブ構成・参加人数別3軸動的スケーリング・5秒準備/15秒インターバル・撃破時チームトリオン還元＆生存者50%回復・イルガーHP25%未満大破特攻（装甲8→0低下・高速突撃・5秒/3.5m接近爆発）および `main.ts` 連携を実装

- [x] **[DONE]** `PVE_SCALING_CONFIG`（1〜3人プロファイル・撃破還元・5ウェーブ構成・イルガー25%/5秒仕様）、純粋計算 `WaveScaling.ts`、`TrionManager` 回復 API（`recover`/`recoverRatio`/`setRatio`）、および `CombatResolver.setArmorBroken` を実装（[PVE_WAVE_SCALING_SPEC.md](./PVE_WAVE_SCALING_SPEC.md) 基盤）

- [x] **[DONE]** `CombatResolver`＋`CombatMath` 統合ダメージパイプライン＆PvEバランス調整（近接3技の装甲貫通＆削り、スタアメーカー弱点露出、ダミービーコン`wt:decoy_target`ヘイト吸引、カメレオン奇襲ボーナス、レッドバレット予備動作中断）を実装（[PVE_BALANCE_SPEC.md](./PVE_BALANCE_SPEC.md) 準拠）

- [x] **[DONE]** `SniperSystem` の非ズーム由来鈍足誤削除防止（`appliedZoomSlowness` 管理）＆不発時ヒット演出抑止、`BailoutSystem` の HQ 座標メモリキャッシュ化＆転送成否整合リング描画、およびランク戦終了時 `Starmaker.clearAll()` 呼び出しを実装

- [x] **[DONE]** `Spider.tick()` の 4Hz バウンディングスフィア単一空間クエリ集約、および `RadarSystem.scan()` のステルス判定/ビーコン一覧ティック内キャッシュ＋距離二乗による平方根スキップ最適化を実装

- [x] **[DONE]** `BattleStatsTracker` のセッション別参加者スコープ集計（`participantIds` による非参加者トリオン消費/ベイルアウト除外）と複数黒トリガーボス同時討伐時のセッション統合を実装

- [x] **[DONE]** B級ランク戦の途中参加/観戦者PvP遮断（`RankWarManager.isPvpBlocked`）、`NeighborSimManager` ゲート96m近傍参加者スコープ化＆領域外ベイルアウト非干渉、および大規模侵攻乱入ボスの個別登録・個別撤収（`BossController.removeBossById`）を実装

- [x] **[DONE]** ベイルアウト時バイパー長押し入力クリア（`ChargeInputHandler`）、`BorderFx.playTriggerOn` スナイパー照準FOV上書き防止、非WTアイテム使用・CD中のカメレオン/バッグワーム誤解除防止、`Grasshopper` 滞空落下保護の最大15秒延長、および `TrionManager.flushDirty` による1Hz DynamicProperty書き込み間引きを実装

- [x] **[DONE]** `Grasshopper.tick` のディメンションキャッシュ＋10Hzパッド走査間引き＆4ティック落下保護更新、`main.ts` 4HzグローバルHUDタグのティック単位1回計算化＋`Shield.isActive`参照化、および `NeighborSimManager.tick` 1Hzのプレイヤー可視判定・ドグ/イドラ連携空間クエリの共有化（O(E²)削減）を実装

- [x] **[DONE]** 曲線弾（バイパー等）着弾点・メテオラ爆心地のシールド着弾方向追跡（`Shield.markNextIncomingOrigin`）、および敵弾・黒トリガーボススキル・イルガー自爆ダメージへのレイガスト盾形態40%軽減（`guardDamageMultiplier: 0.6`）連携を実装

- [x] **[DONE]** 死亡モブによる遅延砲撃の抑止（生存・同ディメンション・ステルス確認）、シミュレーション/ボス/ランク戦終了時の弾丸一括消去、および未ロード領域のエスクード隔壁の4Hz自動再撤収を実装

- [x] **[DONE]** 偽装レーダー囮オプショントリガー「ダミービーコン（`wt:dummy_beacon`）」（`RadarSystem.registerBeaconProvider` 連携・最大2基・12秒間持続）を実装

- [x] **[DONE]** `NeighborSimManager.scriptDamagePass` の2tick TTL・カウンタ化、iフレーム拒否時 `pendingDamageMultipliers` 解放、シールド環境ダメージ誤防御防止、ガトリン重砲ビーム走査のループ外巻き上げ、20Hz `Equippable` 間引き、および 5秒遅延ゲート開始のキャンセル対応を実装

- [x] **[DONE]** スタアメーカー `MARKED_TAG` の誘導・スナイパー光学・ボス/トリオン兵索敵への全系統看破連携、スナイパーのキューブ拘束 `slowness` 保護、および全 `docs/*.md` / `README.md` のP2/P3仕様同期を実装

- [x] **[DONE]** 砲撃型人型ネイバーボス「ランバネイン（ケリードーン / `wt:ranbanein`）」と空中跳躍＆3/5/7連砲撃AI・3Dモデル/テクスチャ・大規模侵攻乱入対応を実装

- [x] **[DONE]** シールド＆装甲貫通の重り付与トリガー「レッドバレット／鉛弾（`wt:lead_bullet`）」を実装

- [x] **[DONE]** 20Hz弾丸空間クエリ/粒子間引き/80発上限・4Hzレーダーディメンション共有キャッシュ化、グラスホッパー着地2tick猶予、およびベイルアウト多重・死亡リスポーン・別ディメンション誤転送保護を実装

- [x] **[DONE]** B級ランク戦チーム戦の全トリガーFF防止・離脱時キル点保護、および `PLAYER_MANUAL.md` / `NEIGHBOR_SIMULATION.md` のレーダー記号・HUDタグ仕様書同期を実装

- [x] **[DONE]** 小型隠密偵察型トリオン兵「ラッド（`wt:rad`）」と近接トリオン攪乱AI・3Dモデル/テクスチャ（A級防衛／大規模侵攻 Wave 1）を実装

- [x] **[DONE]** ワイヤー陣地オプショントリガー「スパイダー（`wt:spider`）」（最大4点アンカー・ワイヤー接触移動低下・自動終了撤収）を実装

- [x] **[DONE]** ボス遅延スキルのHQ転移/別ディメンション防止ガード追加、ボス技シールド防御消費逆転の修正、通常近接でのカメレオン解除、再接続時 Entity Property/HUD 初期化、および `NeighborSimManager.clearPlayer` 離脱処理を実装

- [x] **[DONE]** マーキング弾オプショントリガー「スタアメーカー（`wt:starmaker`）」および `MARKED_TAG` 連携によるステルス看破レーダー表示（`§d*`）・追尾ビーコン粒子を実装

- [x] **[DONE]** B級ランク戦終了時の残留エスクード自動撤収（`Escudo.clearAll()`）および `tools/validate.mjs` への `SIM_DIFFICULTIES` 難易度ウェーブ参照整合性チェックを追加

- [x] **[DONE]** 部隊別ロードアウトプリセット（4種：玉狛第2・高機動アタッカー・合成弾シューター・長距離スナイパー）ワンタップ適用UIを実装

- [x] **[DONE]** 遠征部隊ボス「ガトリン（バシリッサ / `wt:gatlin`）」とバシリッサ重砲ビーム＆衝撃波AI・3Dモデル/テクスチャ・大規模侵攻乱入対応を実装

- [x] **[DONE]** 合成弾システム（トマホーク／サラマンダー／ギムレット）および `CompositeBullet` 判定・スニーク発動・HUD表示を実装

- [x] **[DONE]** 大規模侵攻（`invasion` Wave 3）乱入ボスにエネドラを追加、PvE/PvPモード相互停止フック導入、および `tools/validate.mjs` への `TRIGGER_CATALOG` 網羅検証を追加

- [x] **[DONE]** 対人・マルチプレイ向け「B級ランク戦（個人／チームスコア戦・撃破1pt＋生存2pt・180秒制限）」モードを実装
- [x] **[DONE]** 大型砲撃トリオン兵「バンダー（`wt:bander`）」と3方向拡散砲撃AI（装甲値10・A級防衛／大規模侵攻 Wave 2）・3Dモデル/テクスチャを実装
- [x] **[DONE]** エスクード（`wt:escudo` / 一時隆起トリオン隔壁・最大2枚・6秒後および終了時自動原状回復）を実装
- [x] **[DONE]** `ChargeInputHandler` のバイパー短押し時カメレオン自動解除漏れ修正と `PlayerConfig.sanitizeConfig` のカタログID検証強化
- [x] **[DONE]** カメレオン（`wt:chameleon` / 光学迷彩サブトリガー・完全透明化＋他トリガー併用時自動解除・`[CHM]` HUD表示）を実装
- [x] **[DONE]** `tools/validate.mjs` への全ネイバー/ボス `wt_stealth`・`neighbor` フィルタ自動検証追加と、シミュレーション終了・失敗時の乱入ボス撤収処理を実装
- [x] **[DONE]** オペレーター戦術ナビゲーション強化（`VectorMath.getRelativeDirectionLabel` によるボス大技予兆・味方キューブ救出の方位・距離付き警報）を実装
- [x] **[DONE]** 群れ突撃型トリオン兵「ドグ（`wt:dog`）」と群れ加速AI（A級防衛／大規模侵攻 Wave 1）・3Dモデル/テクスチャを実装
- [x] **[DONE]** レイガスト（`wt:raygust` / スラスター高速突進＋スニーク盾形態ガード＋3Dモデル・テクスチャ）を実装
- [x] **[DONE]** グラスホッパー設置パッド削除のインデックスずれ修正、`RadarSystem.scan` の `wt_stealth` タグ統一、および `BulletSystem` 誘導探索の2ティック間引き最適化
- [x] **[DONE]** 難易度別スコア倍率（1.0x / 1.2x / 1.5x）の `BattleRank` 反映と、戦闘リザルト履歴・ミッション別自己ベストのワールド DynamicProperty 永続化を実装
- [x] **[DONE]** 黒トリガー使いボス「エネドラ（ボルボロス / `wt:enedora`）」と地中突き上げ・気体ダミー転移・3Dモデル/テクスチャを実装
- [x] **[DONE]** ライトニング（`wt:lightning` / 射程110m・0.7秒連射・スコープ時鈍足なしの軽量スナイパー＋3Dモデル・テクスチャ）を実装
- [x] **[DONE]** ヴィザのオルガノン斬撃に正面シールド防御連携（`Shield.tryBlock` / `ORGANON_SHIELD_COST_MULTIPLIER: 1.25`）を実装
- [x] **[DONE]** ネイバー戦闘シミュレーション難易度選択（B級訓練 / A級防衛 / 大規模侵攻＋Wave 3 黒トリガー乱入・端末選択UI）を実装
- [x] **[DONE]** 人型連携トリオン兵「アイドラ（`wt:idra`）」と複数連携時の盾防御バフ・集中誘導射撃AI・Wave 2 編成・3Dモデル/テクスチャを実装
- [x] **[DONE]** メテオラ（`wt:meteora` / 非破壊トリオン範囲爆風＆対シールド1.35倍削り＋アイコン）を実装
- [x] **[DONE]** `core/HudManager.ts` の上位層依存を `registerScopeProvider` / `registerStatusTagProvider` でプロバイダ化し、`tools/validate.mjs` の `core` 層境界チェックを有効化
- [x] **[DONE]** 戦闘リザルト集計およびボーダー隊員ランク評価（S/A/B/C）システム（`BattleRank.ts`, `BattleStatsTracker.ts`, 端末履歴UI, 評価単体テスト）を実装
- [x] **[DONE]** 大型爆撃トリオン兵「イルガー（`wt:ilgar`）」と低HP時3秒テレグラフ自爆ギミック・Wave 3 編成・3Dモデル/テクスチャを実装
- [x] **[DONE]** スコーピオン（`wt:scorpion` / 軽量踏み込み斬撃＋スニーク変形「モールクロー」＋3Dアタッチブル・テクスチャ）を実装
- [x] **[DONE]** アイビスの対シールド貫通補正（`shieldPierceBonus: 1.6`）を `SniperSystem` / `Shield` へ連携（`markNextIncomingShieldMultiplier` / `tryBlock`）
- [x] **[DONE]** 旋空弧月（`Kogetsu.executeSenku`）の空間クエリを1回の事前取得＋メモリ上距離判定へ最適化
- [x] **[DONE]** 自律開発ループ基盤の構築（`AGENTS.md`, `.agents/skills/*`, `tools/validate.mjs`, `tools/unit_test.mjs`, `docs/BACKLOG.md`）
