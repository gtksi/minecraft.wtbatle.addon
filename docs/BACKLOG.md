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

### 仮想戦闘空間・ステージ自動修復（`STAGE_REPAIR_SPEC.md`）
- [ ] **[TODO][P1][DOCS] `[StageRepair-3]` `StageRepairManager`・`/scriptevent` 導入手順・設計書・マニュアルの仕様同期**（[STAGE_REPAIR_SPEC.md](./STAGE_REPAIR_SPEC.md)）

### バグ修正・パフォーマンス・設計整合性
- [ ] **[TODO][P1][BUG/SIM] `NeighborSimManager` 敗北直後の誤クリア復活・未ロードチャンク誤撃破判定・離脱後敗北判定の修正**
  - `NeighborSimManager.tick()` の敵行動ループ内（`detonateIlgar` / `tickRadBehavior`）で `failMission()` が発動した直後に `activeEnemyIds.size === 0` 分岐へ進んで次ウェーブ開始／`MISSION CLEAR` になるバグ、遠方 HQ ベイルアウト時のチャンク未ロード（`world.getEntity(id) === undefined`）で生存中のネイバー／黒トリガーボス（`BossController.tick`）が撃破扱いされ即クリアになるバグ、2人開始後に片方が退出した際 `initialParticipantCount` 固定により残り1人がストック残存でも即敗北するバグ、および `interval` 中ベイルアウト無視・`redeployPlayer` 失敗時の `bailedOutIds` 残留を修正する。
- [ ] **[TODO][P1][BUG/BAILOUT] 致死HP一撃死のシールド/ベイルアウト素通り・13tick演出中の無防備被弾＆再出撃テレポート競合修正**
  - 一撃で `hp <= 0` に到達した被弾（アイビス20・ギムレット・ラービット近接等）で `Shield.tryBlock` と `BailoutSystem.checkAndTrigger` が不発になりランク戦撃破点・PvEストック消費・`wt:terminal` 保持が欠落する問題（`entityDie` 連携＋リスポーン時 `ensureTerminal` 等）、およびベイルアウト演出 13 ticks 間の追撃被弾／キューブ再拘束と、同期間にウェーブ突破救済 `redeployPlayer` が走った後に遅延 HQ テレポートで戦線から引き戻される競合を修正する。
- [ ] **[TODO][P1][BUG/COMBAT] 多段バースト弾の10tick無敵時間（i-frame）消失・メテオラ直撃時の正面シールド100%貫通バグ修正**
  - `EntityDamageCause.entityAttack` の 10 ticks 無敵時間によりアステロイド/バイパー/ギムレット等の2〜3発目・協力集中砲火・バニラ近接カメレオン奇襲追撃（`main.ts` `bonusDamage < event.damage`）が弾かれて消失する問題、および `BulletSystem.detonateMeteora` が `center = hitPos`（被弾者足元から真上ベクトルとなり `dot ≈ 0 < 0.35`）を `Shield.markNextIncomingOrigin` に渡すためメテオラ・トマホーク・サラマンダーの正面直撃が100%シールドを素通りするバグを修正する。
- [ ] **[TODO][P1][BUG/MP] PvE協力プレイ時の味方誤射・ハウンド味方追尾防止 ＆ 仮想HP倍率の対象限定（雑魚二重スケーリング解消）**
  - 協力 PvE／ボス戦でハウンド・サラマンダーが味方へ自動追尾し旋空・メテオラ・スパイダー等が味方をベイルアウトさせる問題（PvE 協力時の味方 FF 遮断・味方レーダー識別）、および `NeighborSimManager.getDamageMultiplierForEnemy()` が雑魚（`marmod`/`rad`/`dog`）や独立ボスにも適用され雑魚が「湧き数×仮想HP」で二重強化されている仕様乖離（精鋭・大型のみ対象化＋バニラ近接へのスケーリング＆スタアメーカー倍率反映）を修正する。
- [ ] **[TODO][P1][BUG/EXPLOIT] 戦闘中の端末トリオン全回復・HQ上書き・難易度途中変更の不正防止 ＆ 合成弾プリセットのサラマンダー不発修正**
  - ランク戦・ネイバー戦・ボス戦中に `LoadoutMenu` の HQ ツールから無制限にトリオン全回復・HQ 座標上書きができる問題、稼働中の難易度変更で `invasion(1.5x)` 倍率のまま `b_rank` 編成へ差し替えられる問題、`LoadoutMenu.pendingGateTimeoutId` がランク戦開始や退出で解除されない競合をロックし、併せて「合成弾フルシューター型」プリセット（バイパー＋ハウンド同時装備）でサラマンダーが発動不能になる条件分岐を修正する。
- [ ] **[TODO][P1][PERF] 20Hz `BulletSystem.tick` 空間/ブロッククエリ集約・Swap-and-Pop化 ＆ 旋空弧月/スナイパーの1tickブリッジ負荷削減**
  - `BulletSystem.tick` の毎弾 `dim.getEntities`（最大80回/tick）・10Hz `steerHound` 重複クエリ＆未キャッシュタグ参照・重複 `world.getAllPlayers()`・`shift`/`splice` をディメンション別空間キャッシュ＋ブロック座標メモ化＋Swap-and-Pop へ最適化し、`Kogetsu.executeSenku`（90サンプル内の未キャッシュ C++ getter 反復と重複 `getBlock`）および `SniperSystem.fire`（アイビス1発140個の同期パーティクル）を削減する。
- [ ] **[TODO][P2][BUG/STEALTH] スタアメーカーのバニラAIステルス看破・イーグレット/アイビス解除時の鉛弾鈍足誤浄化・カメレオン/シールド競合修正**
  - 全13種のトリオン兵・ボス JSON の索敵フィルタに `wt_marked` 看破条件がなくバッグワーム/カメレオン中の敵を無視し続ける問題、イーグレット/アイビスを一瞬構えて解除またはキューブ救出するとレッドバレット/スパイダーの `slowness` が消える問題、飛翔中弾の着弾や CD/トリオン不足クリックでカメレオンが誤解除される問題、多段被弾時の `Shield` 単一スロット `pendingIncomingOrigins`/`pendingDamageMultipliers` 上書き競合、およびシールド防御成功でトリオン `<= 100` になった敵弾被弾時の即時ベイルアウト漏れを修正する。
- [ ] **[TODO][P2][BUG/LIFECYCLE] セッション開始/再起動クリーンアップ・スニーク換装62FOV固定・再接続/死亡時カメラHUD復帰・キューブ拘束中トリガー制限**
  - `NeighborSimManager.start` 再実行時の乱入ボス偽撃破通知、`RankWarManager.start` 時の HP 全快・既存弾/設置物クリア・参加範囲限定、`Starmaker.clearAll` の `CombatResolver.clearStarmaker` 漏れ、`Grasshopper.clearAll` 追加、スニーク中 TRIGGER ON で FOV 62 が永続固定されるバグ、スコープ中退出/死亡/`/reload` 後のズーム・クロスヘア・`wt_stealth` 残留、およびハイレインのキューブ拘束中にグラスホッパー等で脱出できる問題を修正する。
- [ ] **[TODO][P2][PERF] 4Hz/1Hz レーダー検索距離制限・ガトリンP3/バンダー処理最適化・スパイダー長距離半径上限化**
  - `RadarSystem.scan` の無制限 `getEntities({ families: ["neighbor"] })` への距離制限付与と座標スナップショット化、`HudManager` の `Bagworm.isActive` メモリ参照化、`main.ts` ホイールモード非スニーク時 `Equippable` スキップと `TriggerManager.handleItemUse` 引数渡し、`Spider.tick` のアンカー間 `>16m` 分離時の巨大球クエリ分割＆`wt:decoy_target` 除外、`BossController` ガトリンP3重複クエリ・非交戦時4Hzポーリング間引き、および `NeighborSimManager` の `grantKillTrionReward` プレイヤーキャッシュ化・$O(P)$ 最寄り探索化を実装する。
- [ ] **[TODO][P3][BUG/POLISH] デコイのジャンプパッド消費/天井埋まり・イルガー中断無限ループ・レイガスト耐性持越し・グラスホッパー段差掠り猶予消失等の細部修正**
  - `Grasshopper.tick` が `wt:decoy_target` でパッドを即消費する問題と `DummyBeacon` の天井/壁面設置座標補正、`interruptEnemyAction` 後にイルガーが毎秒自爆カウントを再開する無限ループ、ヴィザP3/エネドラP3追撃タイムアウトの中断追跡、レイガスト盾形態の他武器持ち替え時解除、グラスホッパー段差掠り後の `landedAtTick` リセット、エスクードのエンティティ重なり窒息防止、および敵砲撃ブロック爆発時のシールド爆心地方向判定を修正する。

### ドキュメント同期（TODO）
- [ ] **[TODO][P1][DOCS] `PVE_WAVE_SCALING_SPEC.md` / `PVE_BALANCE_SPEC.md` / `BOSS_SPEC.md` の実装乖離・破損コードブロック修正**
  - `PVE_WAVE_SCALING_SPEC.md` の未存在 `WaveDirector.ts` / `PROP_KEYS.IS_COMBAT_BODY` / `"fighting"` / `player.isValid()` / 4種限定テーブルを `NeighborSimManager.ts` + `WaveScaling.ts` + 全8種報酬へ同期し、`BOSS_SPEC.md` の破損コードフェンス・3ボス欠落・`Shield.tryBlock` 欠落・オルガノン5倍トリオン乖離、および `PVE_BALANCE_SPEC.md` の `idra`/`bander` 装甲欠落・旧 `resolveDamage` 擬似コードを現行実装に一致させる。
- [ ] **[TODO][P2][DOCS] `PLAYER_MANUAL.md` / `NEIGHBOR_SIMULATION.md` / `ARCHITECTURE.md` / `DEPLOY.md` / `SETUP_GUIDE.md` の数値・手順・記載漏れ同期**
  - 足元ゲート開門の実時間（5秒猶予＋5秒インターバル＝計10秒）と `LoadoutMenu` イルガー旧「3秒」表記・歩行AI仕様、`NEIGHBOR_SIMULATION.md` の `"subject": "other"` 必須フィルタと `ENEMY_HOMING` 12tick/オフセット値・バンダー両翼0tick発射、`ARCHITECTURE.md` の `DummyBeacon.tick` / `TrionManager.flushDirty` / `entitySpawn` / バッグワームRP構成、`DEPLOY.md` BDS手順の `world_resource_packs.json`、`SETUP_GUIDE.md` の地形破壊対象（イルガー・バンダー・ランバネイン追加）、および `PLAYER_MANUAL.md` の12セグメントHUD例・カメレオン誘導無効/スタアメーカー看破・対バンダー狙撃注記を同期する。

### トリガー追加（機能拡張）
（進行中のタスクが完了すると未着手はありません）

### モブ・ボス追加（ネイバー拡張）
（進行中のタスクが完了すると未着手はありません）

### ゲーム性・UI・シミュレーション改善
（進行中のタスクが完了すると未着手はありません）

---

## 完了済み履歴（DONE）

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
