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
（進行中のタスクが完了すると未着手はありません）

### ドキュメント同期（TODO）
（すべてのドキュメント同期タスクは完了しました）

### トリガー追加（機能拡張）
（進行中のタスクが完了すると未着手はありません）

### モブ・ボス追加（ネイバー拡張）
（進行中のタスクが完了すると未着手はありません）

### ゲーム性・UI・シミュレーション改善
- [ ] **[TODO][P1] `NeighborSimManager` 5ウェーブ・3軸スケーリング・15秒インターバル・撃破還元・イルガー大破特攻刷新**
  - [PVE_WAVE_SCALING_SPEC.md](./PVE_WAVE_SCALING_SPEC.md) に従い、`NeighborSimManager` へ5ウェーブ構成・参加人数別3軸倍率（湧き/仮想HP/スキル回転）・5秒準備＆15秒ウェーブ間インターバル・撃破時チーム還元＆50%回復・イルガーHP25%未満装甲8→0加速突撃を実装し、`main.ts` (`entityDie` / ダメージ倍率) と接続する。
- [ ] **[TODO][P1] 共有再構築ストック・再出撃タイマー・敗北条件・`LoadoutMenu` インターバル限定装備変更**
  - ベイルアウト時の共有ストック消費＆ソロ10秒/マルチ15秒の75%トリオン再出撃、ウェーブ突破時のストック切れ隊員50%救済、ソロ/マルチ別の全滅敗北判定、`LoadoutMenu` 戦闘中ロック＆インターバル解禁、および HUD ステータス表示を実装する。
- [ ] **[TODO][P1] PvE 動的スケーリング仕様書同期 ＆ 5ウェーブ構成単体テスト拡充**
  - `docs/NEIGHBOR_SIMULATION.md`, `docs/PLAYER_MANUAL.md`, `docs/ARCHITECTURE.md`, `README.md` を5ウェーブ/スケーリング/再出撃仕様へ同期し、`unit_test.mjs` に全難易度の5ウェーブ構成検証を追加する。

---

## 完了済み履歴（DONE）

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
