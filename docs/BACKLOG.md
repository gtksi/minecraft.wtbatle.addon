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
- [ ] **[TODO][P2][BUG/VALID] B級ランク戦終了時のエスクード強制撤収と `validate.mjs` 難易度ウェーブ・アニメーション検証**
  - `RankWarManager.stop()` / `finishMatch()` 終了時に残留した一時隆起壁（`Escudo.clearAll()`）を自動撤収し、`tools/validate.mjs` に `SIM_DIFFICULTIES` のウェーブ出現モブID検査を追加する。

### トリガー追加（機能拡張）
- [ ] **[TODO][P3][TRIGGER] 合成弾（トマホーク／サラマンダー／ギムレット）システム**
  - メインとサブに対応するシュータートリガー（例：メテオラ＋バイパー＝トマホーク、アステロイド×2＝ギムレット）を編成している際、チャージ／スニーク操作で高威力合成弾を発射できる上位シューター要素を追加する。
- [ ] **[TODO][P2][TRIGGER] マーキング弾オプション「スタアメーカー（`wt:starmaker`）」**
  - 命中対象を一定時間マーキングし、バッグワーム／カメレオンによるステルス中でもレーダー探知（`§d*`）および位置可視化を可能にする戦術オプショントリガーを追加する。

### モブ・ボス追加（ネイバー拡張）
- [ ] **[TODO][P2][MOB/BOSS] 第4の黒トリガー／遠征部隊ボス「ガトリン（バシリッサ / `wt:gatlin`）」**
  - 4体目のボスとして長射程重砲ビーム＆衝撃叩きつけ（20tickテレグラフ付き）とPhase 3連携攻撃を行う「ガトリン」を追加する。

### ゲーム性・UI・シミュレーション改善
- [ ] **[TODO][P2][GAMEPLAY] 部隊別ロードアウトプリセット（4種）ワンタップ適用UI**
  - 玉狛第2バランス・高機動アタッカー・合成弾シューター・長距離スナイパー等のプリセット編成をワンタップで適用し即出撃できるメニューを追加する。

---

## 完了済み履歴（DONE）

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
