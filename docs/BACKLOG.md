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
- [ ] **[TODO][P1][BUG/LIFE] 致死ダメージ時のシールド貫通・死亡時ベイルアウト競合およびリスポーン時状態初期化修正**
  - `BailoutSystem.executeBailout` に多重実行／死亡時ガードを入れ、`main.ts`（`playerSpawn` 非初回スポーン / `entityDie`）で戦闘状態リセットとトリオン復帰・各シミュレーションへの離脱通知を行う。
- [ ] **[TODO][P1][BUG/MP] B級ランク戦（チーム戦）のフレンドリーファイア防止**
  - `RankWarManager.ts` / `BulletSystem.ts` / `SniperSystem.ts` / `Kogetsu.ts` / `Scorpion.ts` / `Raygust.ts` で同チーム味方へのダメージ・ノックバック・誘導ターゲット・シールド削りを無効化する。
- [ ] **[TODO][P1][BUG/LIFE] グラスホッパー落下保護着地ティック競合修正**
  - `Grasshopper.ts` の着地判定クリアタイミングを `entityHurt`（`fall`）より先に消えないよう猶予を設ける。
- [ ] **[TODO][P1][PERF] 20Hz仮想弾丸＆4Hzレーダーの高コスト空間クエリ・粒子連発最適化**
  - `BulletSystem.tick` の弾丸毎 `dim.getEntities`（敵弾はプレイヤーリスト流用＋チャンク/座標キャッシュ）・パーティクル間引き・同時弾数上限設定、および `RadarSystem.scan` のディメンション単位ネイバー/プレイヤー一覧キャッシュ化を実装する。
- [ ] **[TODO][P2][BUG/ARMOR] `NeighborSimManager.scriptDamagePass` リークおよびiフレーム時装甲突破バグ修正**
  - `scriptDamagePass` をタイムアウト/数値カウンタ化し、非対象エンティティ（Player/ボス/装甲0モブ）や `applyDamage === false` 時の残留リーク（直後の弱攻撃が装甲15を貫通する不具合）および致死未満近接による装甲兵撃破を防ぐ。
- [ ] **[TODO][P2][BUG/SHIELD] シールド判定・倍率管理・レイガスト耐性の不具合修正**
  - `Shield.ts` / `SniperSystem.ts` / `BulletSystem.ts` で `applyDamage` 失敗時の `pendingDamageMultipliers` 残留を解消し、`main.ts`（`entityHurt`）での非エンティティ環境ダメージ誤防御・バイパー/メテオラ被弾方向ズレ、およびボス技等に対するレイガスト `resistance` 無効を是正する。
- [ ] **[TODO][P2][BUG/ASYNC] ベイルアウト13tick中競合・死亡モブ砲撃・遅延ゲートキャンセル不可・未ロードエスクード残留修正**
  - ベイルアウト発動中のトリガー発射/HUD上書き抑止、`BulletSystem.spawnEnemyShot` の生存/同ディメンション/ステルスチェックとシミュレーション終了時弾丸一括消去、`LoadoutMenu` 5秒遅延開始タイマーのキャンセル対応、`Escudo` の未ロード時再試行/ワールド内クリーンアップ、`BailoutSystem` フォールバック例外保護を行う。
- [ ] **[TODO][P2][BUG/STEALTH] スタアメーカー `MARKED_TAG` 全系統連携＆スナイパーズームのキューブ拘束解除修正**
  - `BulletSystem`（`steerHound` / `steerEnemyHoming`）・`SniperSystem.measureSightline`・`BossController`・`NeighborSimManager` で `MARKED_TAG` によるステルス看破および `STEALTH_TAG`（カメレオン）判定を統一し、`SniperSystem` の `removeEffect("slowness")` がキューブ拘束を解除しないよう調整する。
- [ ] **[TODO][P2][BUG/MP] マルチプレイ・セッション管理競合修正**
  - ランク戦の途中参加/切断時キル点保護、`BattleStatsTracker` の複数ボス・大規模侵攻セッション分離＆参加者スコープ集計、`NeighborSimManager` のゲート近傍参加者スコープ化と無関係ボス巻き込み消去防止を実装する。
- [ ] **[TODO][P2][PERF] 20Hz/4Hz/1Hz ループの中負荷クエリ最適化**
  - `Grasshopper.tick` のジャンプパッド走査間引き、`main.ts` 20Hzの `charge` モード時 `Equippable` 取得スキップ、`HudManager` 4Hzのグローバル状態（ボス/ランク戦/シミュレーション）1回計算化、`BossController.executeVassilissaBeam` のループ外 `dim.getPlayers` 巻き上げ、`NeighborSimManager.tick` 1Hz の `O(E²)` クエリ共有化を行う。
- [ ] **[TODO][P3][BUG/PERF] エッジケース・マイナー最適化まとめ**
  - `ChargeInputHandler.pressStartTicks` のベイルアウト時クリア、`BorderFx.playTriggerOn` のスナイパーFOV上書き防止、非WTアイテム使用/CD中のカメレオン誤解除防止、`Grasshopper` 滞空7秒超過時の落下保護維持、`TrionManager` DynamicProperty書き込み間引き、1tick内重複 `getAllPlayers`/`getDimension`/`getProperty` 削減を実装する。

### ドキュメント同期（TODO）
- [ ] **[TODO][P1][DOCS] `PLAYER_MANUAL.md` のレーダー記号と `NEIGHBOR_SIMULATION.md` のウェーブHUDタグ表記修正**
  - `docs/PLAYER_MANUAL.md`（L54–57）のレーダー記号（`┼/◈/▲/◆` → `+/*/^/!`, `§d*`）および `docs/NEIGHBOR_SIMULATION.md`（L167）の稼働中タグ（`◈WAVE X/3[残敵]` → `[WX/3:残敵]`）を実装に合わせて修正する。
- [ ] **[TODO][P2][DOCS] 全仕様書・ガイドの最新仕様（7種モブ・4種ボス・HP420・現行コード・UI文言）への同期**
  - `PLAYER_MANUAL.md`, `ARCHITECTURE.md`, `NEIGHBOR_SIMULATION.md`, `BOSS_SPEC.md`, `SETUP_GUIDE.md`, `DEPLOY.md` の旧記述（3種モブ/2種ボス/HP380〜400、誤った起動チャット文言・メニューボタン名、古いサンプルコード、ベイルアウト依存記述）および `LoadoutMenu.ts` L421 のHP400表記を更新する。
- [ ] **[TODO][P3][DOCS] ドキュメント細部の番号重複・HUDタグ追記・RPディレクトリ追記**
  - `PLAYER_MANUAL.md` のメニュー番号重複・`!LEAK` / `[RANKWAR XXs]` タグ追記、`README.md` / `DEPLOY.md` の RP `manifest.json` 旧注記削除、`ARCHITECTURE.md` の RP サブディレクトリ追記、`NEIGHBOR_SIMULATION.md` / `BOSS_SPEC.md` の細部補足を反映する。

### トリガー追加（機能拡張）
（進行中のタスクが完了すると未着手はありません）

### モブ・ボス追加（ネイバー拡張）
（進行中のタスクが完了すると未着手はありません）

### ゲーム性・UI・シミュレーション改善
（進行中のタスクが完了すると未着手はありません）

---

## 完了済み履歴（DONE）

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
