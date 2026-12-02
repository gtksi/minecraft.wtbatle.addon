import { type Player, system } from "@minecraft/server";
import { ActionFormData, ModalFormData } from "@minecraft/server-ui";
import {
  BOSS_IDS,
  LOADOUT_PRESETS,
  RANK_WAR_CONFIG,
  SIM_DIFFICULTIES,
  STAGE_REPAIR_CONFIG,
  TRION_CONFIG,
  TRIGGER_CATALOG,
  findTriggerMeta,
  type SimDifficultyId,
  type TriggerItemId,
} from "../config/constants";
import { PlayerConfig, type ControlMode } from "../config/PlayerConfig";
import { BailoutSystem } from "../core/BailoutSystem";
import { BattleStatsTracker } from "../core/BattleStatsTracker";
import { BorderFx } from "../core/BorderFx";
import { HudManager } from "../core/HudManager";
import { TrionManager } from "../core/TrionManager";
import { BossController } from "../simulation/BossController";
import { NeighborSimManager } from "../simulation/NeighborSimManager";
import { RankWarManager } from "../simulation/RankWarManager";
import { StageRepairManager } from "../stage/StageRepairManager";
import { TriggerManager } from "../triggers/TriggerManager";
import { VIPER_PRESETS } from "../triggers/ViperPresets";
import { ViperSelector } from "../triggers/ViperSelector";

const MAIN_OPTIONS = TRIGGER_CATALOG.filter((t) => t.slot === "main");
const SUB_OPTIONS = TRIGGER_CATALOG.filter((t) => t.slot === "sub");

/**
 * ボーダー設定端末（wt:terminal）ブリーフィング・トリガーホルダー編成UI
 * - タイトルバー／ボタン／送信ボタン（明るいグレー背景）: 高コントラスト暗色（§0 / §1 / §2 / §4 / §8）
 * - 本文ラベル／ヘッダー（暗色グレー背景）: 高コントラスト明色（§f / §b / §a / §e / §7）
 */
export class LoadoutMenu {
  private static pendingGateTimeoutId: number | null = null;
  private static pendingGateStarterId: string | null = null;

  static cancelPendingGateStart(onlyForPlayerId?: string): void {
    if (onlyForPlayerId && this.pendingGateStarterId !== onlyForPlayerId) {
      return;
    }
    if (this.pendingGateTimeoutId !== null) {
      try {
        system.clearRun(this.pendingGateTimeoutId);
      } catch {
        // 無視
      }
      this.pendingGateTimeoutId = null;
    }
    this.pendingGateStarterId = null;
  }

  private static isAnySessionRunning(): boolean {
    return (
      NeighborSimManager.isActive() ||
      RankWarManager.isActive() ||
      BossController.isBossRushActive() ||
      BossController.getActiveBossSummaries().length > 0
    );
  }

  private static isTrionSupplyLocked(player: Player): boolean {
    return (
      RankWarManager.isParticipantAlive(player.id) ||
      NeighborSimManager.isParticipant(player.id) ||
      BossController.isBossRushActive() ||
      BossController.getActiveBossSummaries().length > 0
    );
  }

  private static formatSlotLine(ids: TriggerItemId[]): string {
    return ids
      .map((id, i) => {
        const meta = findTriggerMeta(id);
        return `§7[${i + 1}]§r §f${meta?.code ?? id}`;
      })
      .join("  ");
  }

  static async openMainMenu(player: Player): Promise<void> {
    const cfg = PlayerConfig.load(player);
    const trion = TrionManager.getState(player);
    const preset = ViperSelector.getCurrentPreset(player);
    const modeLabel =
      cfg.controlMode === "wheel"
        ? "Sneak + ホイール (PC)"
        : "長押し切替 (タッチ / PC)";

    const trionBar = HudManager.buildTrionBar(trion.current, trion.max, 10);
    const sim = NeighborSimManager.getStatus();
    const activeBosses = BossController.getActiveBossSummaries();
    const loadoutLocked = NeighborSimManager.isLoadoutLockedForPlayer(player.id);
    const rush = BossController.getBossRushProgress();
    const simSubLabel =
      rush.active
        ? `§5ボスラッシュ進行中: Round ${rush.round}/${rush.totalRounds}`
        : activeBosses.length > 0
          ? `§5黒トリガー交戦中: ${activeBosses[0].shortName} ${activeBosses[0].hpPercent}% (P${activeBosses[0].phase})`
          : sim.state === "running"
            ? `§4稼働中: Wave ${sim.currentWave}/${sim.totalWaves}（残敵 ${sim.remainingEnemies}体 / ストック ${sim.teamStock}）`
            : sim.state === "interval"
              ? `§2インターバル中: 次Wave ${sim.currentWave}/${sim.totalWaves}（残${sim.intervalRemainingSec}秒・装備変更可）`
              : "§8ウェーブ防衛訓練 / 黒トリガーボス戦";

    const form = new ActionFormData()
      .title("§l§0◆ BORDER BRIEFING TERMINAL")
      .header("§b◆ TRIGGER HOLDER STATUS")
      .label(
        [
          `§7TRION LEVEL : ${trionBar} §f${trion.current}§7/${trion.max}`,
          `§bMAIN [1-4]  : ${this.formatSlotLine(cfg.mainTriggers)}`,
          `§aSUB  [1-3]  : ${this.formatSlotLine(cfg.subTriggers)}`,
          `§7VIPER CURVE : §a${preset.name}  §7|  RADAR : ${cfg.radarEnabled ? "§aONLINE" : "§7OFFLINE"}`,
          ...(loadoutLocked
            ? ["§e⚠ 戦闘中のため装備編成・換装ロック中（15秒インターバルで解禁）"]
            : []),
        ].join("\n")
      )
      .divider()
      .button(
        loadoutLocked
          ? "§l§8◆ TRIGGER ON（戦闘中ロック）§r\n§4ウェーブ間の15秒インターバル中のみ使用可能"
          : "§l§1◆ TRIGGER ON（装備換装）§r\n§8トリオン体換装＆ホットバー展開",
        "textures/ui/wt_ui_trigger_on"
      )
      .button(
        loadoutLocked
          ? "§l§8MAIN / SUB トリガー編成（戦闘中ロック）§r\n§4ウェーブ間の15秒インターバル中のみ編集可能"
          : "§l§0MAIN / SUB トリガー編成§r\n§8ホルダー4＋3枠のカスタマイズ",
        "textures/ui/wt_ui_loadout"
      )
      .button(
        loadoutLocked
          ? "§l§8◆ 戦術プリセット編成（戦闘中ロック）§r\n§4ウェーブ間の15秒インターバル中のみ適用可能"
          : "§l§2◆ 戦術プリセット編成をワンタップ適用§r\n§8玉狛第2 / 高機動 / 支援陣地 / 重装突破 / 合成弾 / 狙撃型",
        "textures/ui/wt_ui_trigger_on"
      )
      .button(
        `§l§2VIPER 軌道プリセット選択§r\n§8現在: ${preset.name}`,
        "textures/items/wt_viper"
      )
      .button(
        `§l§0HUD・操作モード・トリオン設定§r\n§8${modeLabel}`,
        "textures/ui/wt_ui_settings"
      )
      .button(
        `§l§4ネイバー戦闘シミュレーション§r\n${simSubLabel}`,
        "textures/ui/wt_ui_neighbor_sim"
      )
      .button(
        "§l§5◆ B級ランク戦（対人スコア戦）§r\n§8個人戦 / チーム戦（撃破1点＋生存2点）",
        "textures/ui/wt_ui_result"
      )
      .button(
        "§l§0BORDER HQ・緊急脱出ツール§r\n§8トリオン全回復 / HQ登録 / BAIL OUT",
        "textures/ui/wt_ui_hq"
      );

    const response = await form.show(player);
    if (response.canceled || response.selection === undefined) return;

    switch (response.selection) {
      case 0:
        if (NeighborSimManager.isLoadoutLockedForPlayer(player.id)) {
          BorderFx.notifyOperator(
            player,
            "§e戦闘中（fighting）は換装できません。ウェーブ間の15秒インターバル中に変更してください。",
            "warn"
          );
          return;
        }
        TriggerManager.giveLoadout(player, true);
        break;
      case 1:
        if (NeighborSimManager.isLoadoutLockedForPlayer(player.id)) {
          BorderFx.notifyOperator(
            player,
            "§e戦闘中（fighting）は装備編集できません。ウェーブ間の15秒インターバル中に変更してください。",
            "warn"
          );
          return;
        }
        await this.openLoadoutEditor(player);
        break;
      case 2:
        if (NeighborSimManager.isLoadoutLockedForPlayer(player.id)) {
          BorderFx.notifyOperator(
            player,
            "§e戦闘中（fighting）はプリセット変更できません。ウェーブ間の15秒インターバル中に変更してください。",
            "warn"
          );
          return;
        }
        await this.openLoadoutPresetsMenu(player);
        break;
      case 3:
        await this.openViperPresetMenu(player);
        break;
      case 4:
        await this.openControlSettings(player);
        break;
      case 5:
        await this.openNeighborSimMenu(player);
        break;
      case 6:
        await this.openRankWarMenu(player);
        break;
      case 7:
        await this.openTrainingTools(player);
        break;
    }
  }

  private static async openLoadoutPresetsMenu(player: Player): Promise<void> {
    const form = new ActionFormData()
      .title("§l§0◆ TACTICAL LOADOUT PRESETS")
      .header("§a◆ 戦術スタイル別ワンタップ換装")
      .label("§f部隊コンセプトに合わせたトリガー構成を適用し、即座に TRIGGER ON します。")
      .divider();

    for (const preset of LOADOUT_PRESETS) {
      form.button(
        `§l§0${preset.label}§r\n§8${preset.description}`,
        preset.icon
      );
    }

    const response = await form.show(player);
    if (response.canceled || response.selection === undefined) return;

    const picked = LOADOUT_PRESETS[response.selection];
    if (!picked) return;
    if (NeighborSimManager.isLoadoutLockedForPlayer(player.id)) {
      BorderFx.notifyOperator(
        player,
        "§e戦闘が再開したため、プリセット変更はキャンセルされました（次のインターバルで変更可能）。",
        "warn"
      );
      return;
    }

    PlayerConfig.update(player, {
      mainTriggers: [...picked.mainTriggers],
      subTriggers: [...picked.subTriggers],
    });
    TriggerManager.giveLoadout(player, true);
    BorderFx.notifyOperator(
      player,
      `§aLOADOUT PRESET§7 — §f${picked.label}§7 を適用して換装しました。`,
      "info",
      false
    );
  }

  private static async openRankWarMenu(player: Player): Promise<void> {
    const rw = RankWarManager.getStatus();
    const statusText =
      rw.state === "running"
        ? rw.mode === "team"
          ? rw.targetScore > 0
            ? `§eRUNNING §f(5pt先取チーム戦 — 残${rw.remainingSeconds}秒 / §cRED ${rw.redKills}pt §fvs §9BLUE ${rw.blueKills}pt §7[目標${rw.targetScore}]§f)`
            : `§eRUNNING §f(チーム戦 — 残${rw.remainingSeconds}秒 / §cRED ${rw.redKills}pt(残${rw.redAlive}) §fvs §9BLUE ${rw.blueKills}pt(残${rw.blueAlive})§f)`
          : `§eRUNNING §f(個人戦 — 残${rw.remainingSeconds}秒 / 生存${rw.aliveCount}/${rw.totalCount}名)`
        : "§7STANDBY";

    const form = new ActionFormData()
      .title("§l§0◆ B-RANK WAR MATCH")
      .header("§b◆ 対人・マルチプレイ スコア戦管理")
      .label(
        [
          `§7STATUS : ${statusText}`,
          "§7通常戦 : 相手をベイルアウトさせると撃破点 §e+1pt§7、終了時生存で §a+2pt§7。",
          "§7先取戦 : ベイルアウト後もHQから再出撃可能（§d先に5撃破§7到達した部隊が勝利）。",
        ].join("\n")
      )
      .divider()
      .button(
        "§l§1◆ 個人バトルロイヤル開始（120秒・短期決戦）§r\n§8参加プレイヤー全員で自由対人スコア戦（2分）",
        "textures/ui/wt_ui_result"
      )
      .button(
        "§l§0◆ 個人バトルロイヤル開始（180秒・標準）§r\n§8参加プレイヤー全員で自由対人スコア戦（3分）",
        "textures/ui/wt_ui_result"
      )
      .button(
        "§l§2◆ チーム対抗戦開始（RED vs BLUE / 120秒）§r\n§82部隊に自動振り分けして部隊ポイントを競う（2分）",
        "textures/ui/wt_ui_trigger_on"
      )
      .button(
        "§l§4◆ チーム対抗戦開始（RED vs BLUE / 180秒）§r\n§82部隊に自動振り分けして部隊ポイントを競う（3分）",
        "textures/ui/wt_ui_trigger_on"
      )
      .button(
        "§l§5◆ ポイント先取チーム戦（5pt先取 / 180秒・再出撃可）§r\n§8ベイルアウト後もHQから再出撃し、先に5撃破した部隊が勝利",
        "textures/ui/wt_ui_boss_viza"
      )
      .button(
        "§l§8◆ B級ランク戦を中断§r\n§8進行中の試合をリセット",
        "textures/ui/wt_ui_bailout"
      );

    const response = await form.show(player);
    if (response.canceled || response.selection === undefined) return;

    switch (response.selection) {
      case 0:
        RankWarManager.start("solo", 120, player);
        break;
      case 1:
        RankWarManager.start("solo", 180, player);
        break;
      case 2:
        RankWarManager.start("team", 120, player);
        break;
      case 3:
        RankWarManager.start("team", 180, player);
        break;
      case 4:
        RankWarManager.start(
          "team",
          RANK_WAR_CONFIG.TARGET_SCORE_DURATION_SECONDS,
          player,
          RANK_WAR_CONFIG.TARGET_SCORE_TEAM_POINTS
        );
        break;
      case 5:
        RankWarManager.stop(true);
        break;
    }
  }

  private static async openLoadoutEditor(player: Player): Promise<void> {
    const cfg = PlayerConfig.load(player);
    const mainLabels = MAIN_OPTIONS.map(
      (t) => `[${t.category}] ${t.label} (${t.code})`
    );
    const subLabels = SUB_OPTIONS.map(
      (t) => `[${t.category}] ${t.label} (${t.code})`
    );

    const idxOfMain = (slotIdx: number, fallback: number): number => {
      const currentId = cfg.mainTriggers[slotIdx];
      const found = MAIN_OPTIONS.findIndex((t) => t.id === currentId);
      return found >= 0 ? found : fallback;
    };

    const idxOfSub = (slotIdx: number, fallback: number): number => {
      const currentId = cfg.subTriggers[slotIdx];
      const found = SUB_OPTIONS.findIndex((t) => t.id === currentId);
      return found >= 0 ? found : fallback;
    };

    const form = new ModalFormData()
      .title("§l§0◆ TRIGGER HOLDER CUSTOMIZE")
      .header("§b◆ MAIN TRIGGER [SLOT 1 - 4]")
      .dropdown("§fMAIN 1", mainLabels, { defaultValueIndex: idxOfMain(0, 0) })
      .dropdown("§fMAIN 2", mainLabels, { defaultValueIndex: idxOfMain(1, 3) })
      .dropdown("§fMAIN 3", mainLabels, { defaultValueIndex: idxOfMain(2, 1) })
      .dropdown("§fMAIN 4", mainLabels, { defaultValueIndex: idxOfMain(3, 4) })
      .divider()
      .header("§a◆ SUB TRIGGER [SLOT 1 - 3]")
      .dropdown("§fSUB 1", subLabels, { defaultValueIndex: idxOfSub(0, 0) })
      .dropdown("§fSUB 2", subLabels, { defaultValueIndex: idxOfSub(1, 1) })
      .dropdown("§fSUB 3", subLabels, { defaultValueIndex: idxOfSub(2, 2) })
      .divider()
      .toggle("保存と同時に「TRIGGER ON」で装備展開する", { defaultValue: true })
      .submitButton("§l§0編成を登録");

    const response = await form.show(player);
    if (response.canceled || !response.formValues) return;

    // header / divider の undefined 要素を除外して入力値のみ安全に抽出
    const inputs = response.formValues.filter((v) => v !== undefined);
    if (inputs.length < 8) return;

    const mainTriggers: TriggerItemId[] = [0, 1, 2, 3].map(
      (i) => MAIN_OPTIONS[Number(inputs[i]) ?? 0].id
    );
    const subTriggers: TriggerItemId[] = [4, 5, 6].map(
      (i) => SUB_OPTIONS[Number(inputs[i]) ?? 0].id
    );
    const autoTriggerOn = Boolean(inputs[7]);
    if (NeighborSimManager.isLoadoutLockedForPlayer(player.id)) {
      BorderFx.notifyOperator(
        player,
        "§e戦闘が再開したため、装備編成の変更はキャンセルされました（次のインターバルで変更可能）。",
        "warn"
      );
      return;
    }

    PlayerConfig.update(player, { mainTriggers, subTriggers });
    BorderFx.notifyOperator(
      player,
      "トリガーホルダー編成を更新しました。",
      "info",
      !autoTriggerOn
    );

    if (autoTriggerOn) {
      TriggerManager.giveLoadout(player, true);
    }
  }

  private static async openControlSettings(player: Player): Promise<void> {
    const cfg = PlayerConfig.load(player);
    const modeOptions = [
      "長押し切替（スマホ・タッチ / PC共通）",
      "ホイール切替（PC向け・Sneak＋ホイール回転）",
    ];

    const form = new ModalFormData()
      .title("§l§0◆ TACTICAL HUD & SYSTEM CONFIG")
      .header("§b◆ CONTROL & TRION PARAMETERS")
      .dropdown("バイパー軌道切替方式", modeOptions, {
        defaultValueIndex: cfg.controlMode === "wheel" ? 1 : 0,
      })
      .slider("最大トリオン容量 (TRION CAPACITY)", TRION_CONFIG.MIN_MAX, TRION_CONFIG.MAX_LIMIT, {
        valueStep: 100,
        defaultValue: cfg.maxTrion,
      })
      .toggle("戦術方位レーダー (RADAR) をHUDに表示", {
        defaultValue: cfg.radarEnabled,
      })
      .submitButton("§l§0設定を適用");

    const response = await form.show(player);
    if (response.canceled || !response.formValues) return;

    const inputs = response.formValues.filter((v) => v !== undefined);
    if (inputs.length < 3) return;

    const controlMode: ControlMode = Number(inputs[0]) === 1 ? "wheel" : "charge";
    const maxTrion = Number(inputs[1]) || TRION_CONFIG.DEFAULT_MAX;
    const radarEnabled = Boolean(inputs[2]);

    PlayerConfig.update(player, { controlMode, maxTrion, radarEnabled });
    TrionManager.setMax(player, maxTrion);
    BorderFx.notifyOperator(player, "戦術HUDおよび操作設定を更新しました。");
  }

  private static async openViperPresetMenu(player: Player): Promise<void> {
    const cfg = PlayerConfig.load(player);
    const form = new ActionFormData()
      .title("§l§0◆ VIPER TRAJECTORY PRESETS")
      .header("§a◆ BEZIER CURVE PROGRAM")
      .label("§f発射前に展開する3次ベジェ弾道プログラムを選択してください。")
      .divider();

    VIPER_PRESETS.forEach((preset, idx) => {
      const isCurrent = idx === cfg.viperPresetIndex;
      const prefix = isCurrent ? "§l§2◆ [ACTIVE] " : "§l§0";
      form.button(
        `${prefix}${preset.name}§r\n§8CODE: ${preset.shortLabel}`,
        isCurrent ? "textures/ui/wt_ui_trigger_on" : "textures/items/wt_viper"
      );
    });

    const response = await form.show(player);
    if (response.canceled || response.selection === undefined) return;

    const selected = ViperSelector.selectIndex(player, response.selection);
    BorderFx.notifyOperator(
      player,
      `§aVIPER TRAJECTORY §7> §f${selected.name}§7 に設定しました。`
    );
  }

  private static async openTrainingTools(player: Player): Promise<void> {
    const hq = BailoutSystem.getHqLocation();
    const stageStatus = StageRepairManager.getStatus();
    const stageLine = stageStatus.hasSnapshot && stageStatus.bounds
      ? `§7登録ステージ: §b${stageStatus.segmentCount}区画 §8((${stageStatus.bounds.min.x},${stageStatus.bounds.min.y},${stageStatus.bounds.min.z})〜(${stageStatus.bounds.max.x},${stageStatus.bounds.max.y},${stageStatus.bounds.max.z})) §7/ 破損Dirty: §e${stageStatus.dirtyCount}`
      : "§7登録ステージ: §7未登録（戦闘終了時のみ通常終了）";
    const repairStateLine = stageStatus.isRepairing
      ? `\n§b▶ 現在修復中: ${stageStatus.progressIndex}/${stageStatus.progressTotal} 区画`
      : "";
    const trionLocked = this.isTrionSupplyLocked(player);
    const sessionLocked = this.isAnySessionRunning();

    const form = new ActionFormData()
      .title("§l§0◆ BORDER HQ & BAILOUT TOOLS")
      .header("§e◆ HEADQUARTERS & VIRTUAL STAGE")
      .label(
        [
          `§7現在登録されている本部（HQ）転送座標: §f(${hq.x}, ${hq.y}, ${hq.z})`,
          `${stageLine}${repairStateLine}`,
          ...(sessionLocked
            ? ["§e⚠ 試合／シミュレーション稼働中のため、トリオン補給・HQ登録・ステージ操作はロック中です"]
            : []),
        ].join("\n")
      )
      .divider()
      .button(
        trionLocked
          ? "§l§8トリオン供給（交戦中ロック）§r\n§4戦闘終了後またはベイルアウト後に利用可能"
          : "§l§1トリオン供給（全回復）§r\n§8トリオン残量と漏出状態をリセット",
        "textures/items/wt_asteroid"
      )
      .button(
        sessionLocked
          ? "§l§8現在地を本部（HQ）座標に登録（試合中ロック）§r\n§4ランク戦・侵攻戦・ボス戦中は変更不可"
          : "§l§0現在地を本部（HQ）座標に登録§r\n§8ベイルアウト時の帰還地点を更新",
        "textures/ui/wt_ui_hq"
      )
      .button(
        "§l§4緊急脱出（BAIL OUT）を起動§r\n§8上空への光の奔流演出＋本部へ緊急転送",
        "textures/ui/wt_ui_bailout"
      )
      .button(
        sessionLocked
          ? "§l§8現在地周辺をステージ登録（試合中ロック）§r\n§4試合・シミュレーション終了後に実行可能"
          : "§l§1現在地周辺（半径48m）をステージ登録§r\n§8仮想戦闘空間として区画スナップショットを保存",
        "textures/ui/wt_ui_settings"
      )
      .button(
        sessionLocked
          ? "§l§8ステージ修復（破損区画）（試合中ロック）§r\n§4試合・シミュレーション終了後に自動／手動実行"
          : "§l§2ステージ修復を実行（破損区画のみ）§r\n§8Dirty記録された破壊区画のみ高速復元",
        "textures/ui/wt_ui_trigger_on"
      )
      .button(
        sessionLocked
          ? "§l§8ステージ完全修復（全区画）（試合中ロック）§r\n§4試合・シミュレーション終了後に実行可能"
          : "§l§0ステージ完全修復を実行（全区画強制）§r\n§8登録済み全区画を初期状態へ強制上書き",
        "textures/ui/wt_ui_neighbor_sim"
      );

    const response = await form.show(player);
    if (response.canceled || response.selection === undefined) return;

    switch (response.selection) {
      case 0:
        if (this.isTrionSupplyLocked(player)) {
          BorderFx.notifyOperator(
            player,
            "§e交戦中（ランク戦／PvE／ボス戦）は端末からのトリオン全回復を使用できません。",
            "warn"
          );
          return;
        }
        TrionManager.restoreFull(player);
        BorderFx.notifyOperator(player, "トリオン供給完了。最大値まで回復しました。");
        break;
      case 1:
        if (this.isAnySessionRunning()) {
          BorderFx.notifyOperator(
            player,
            "§e試合・シミュレーション稼働中は本部（HQ）座標を変更できません。",
            "warn"
          );
          return;
        }
        BailoutSystem.setHqLocation(player.location);
        BorderFx.notifyOperator(
          player,
          `本部（HQ）座標を §f(${Math.round(player.location.x)}, ${Math.round(player.location.y)}, ${Math.round(player.location.z)})§7 に登録しました。`
        );
        break;
      case 2:
        BailoutSystem.executeBailout(player);
        break;
      case 3: {
        if (this.isAnySessionRunning()) {
          BorderFx.notifyOperator(
            player,
            "§e試合・シミュレーション稼働中はステージ登録を実行できません。",
            "warn"
          );
          return;
        }
        const radius = STAGE_REPAIR_CONFIG.DEFAULT_CAPTURE_RADIUS;
        const ox = Math.floor(player.location.x);
        const oy = Math.floor(player.location.y);
        const oz = Math.floor(player.location.z);
        StageRepairManager.captureStage(
          player.dimension,
          {
            x: ox - radius,
            y: oy - STAGE_REPAIR_CONFIG.DEFAULT_CAPTURE_BELOW_Y,
            z: oz - radius,
          },
          {
            x: ox + radius,
            y: oy + STAGE_REPAIR_CONFIG.DEFAULT_CAPTURE_ABOVE_Y,
            z: oz + radius,
          }
        );
        break;
      }
      case 4:
        if (this.isAnySessionRunning()) {
          BorderFx.notifyOperator(
            player,
            "§e試合・シミュレーション稼働中は手動ステージ修復を実行できません。",
            "warn"
          );
          return;
        }
        StageRepairManager.repairStage(false);
        break;
      case 5:
        if (this.isAnySessionRunning()) {
          BorderFx.notifyOperator(
            player,
            "§e試合・シミュレーション稼働中は手動ステージ修復を実行できません。",
            "warn"
          );
          return;
        }
        StageRepairManager.repairStage(true);
        break;
    }
  }

  private static async openNeighborSimMenu(player: Player): Promise<void> {
    const sim = NeighborSimManager.getStatus();
    const diffDef = SIM_DIFFICULTIES[sim.difficulty];
    const activeBosses = BossController.getActiveBossSummaries();
    const stateText =
      sim.state === "running"
        ? `§cRUNNING §f(Wave ${sim.currentWave}/${sim.totalWaves} — 残存 ${sim.remainingEnemies}体 / 残機 ${sim.teamStock}/${sim.maxTeamStock})`
        : sim.state === "interval"
          ? `§eINTERVAL §f(Wave ${sim.currentWave}/${sim.totalWaves} まで ${sim.intervalRemainingSec}秒 / 残機 ${sim.teamStock}/${sim.maxTeamStock})`
          : sim.state === "cleared"
            ? "§aMISSION CLEARED"
            : sim.state === "failed"
              ? "§cMISSION FAILED"
              : "§7STANDBY";
    const scaleLine =
      sim.state === "running" || sim.state === "interval"
        ? [
            `§7SCALING     : §f${Math.min(3, sim.participantCount)}名編成 §8(仮想HP×${sim.enemyHpMult} / スキル回転×${sim.skillRateMult})`,
          ]
        : [];
    const bossText =
      activeBosses.length > 0
        ? activeBosses
            .map((b) => `§d${b.displayName} §7(${b.hpPercent}% / P${b.phase})`)
            .join(" / ")
        : BossController.isBossRushActive()
          ? `§dボスラッシュ次戦準備中 (${BossController.getBossRushProgress().round}/${BossController.getBossRushProgress().totalRounds})`
          : "§7なし";
    const stageStatus = StageRepairManager.getStatus();
    const stageInfoLine = stageStatus.isRepairing
      ? [`§7STAGE REPAIR: §b修復中 (${stageStatus.progressIndex}/${stageStatus.progressTotal} 区画)`]
      : stageStatus.hasSnapshot
        ? [`§7STAGE SNAP  : §a登録済み (${stageStatus.segmentCount}区画 / 破損Dirty ${stageStatus.dirtyCount})`]
        : [];

    const form = new ActionFormData()
      .title("§l§0◆ NEIGHBOR COMBAT SIMULATION")
      .header("§c◆ TRION SOLDIER & BLACK TRIGGER DRILL")
      .label(
        [
          `§7DIFFICULTY  : ${diffDef.badge} §7(${diffDef.description})`,
          `§7WAVE STATUS : ${stateText}`,
          ...scaleLine,
          `§7ACTIVE BOSS : ${bossText}`,
          ...stageInfoLine,
          "§7----------------------------",
          "§f・モールモッド §7(HP30 / 装甲0) : 高速飛びかかり強襲",
          "§f・ラッド       §7(HP18 / 装甲0) : 小型高速・近接トリオン攪乱",
          "§f・ドグ         §7(HP24 / 装甲0) : 超高速・群れ連携で移動速度強化",
          "§f・アイドラ     §7(HP65 / 装甲4) : 複数連携時・盾防御＆集中誘導射撃",
          "§f・バムスター   §7(HP120 / 装甲5) : 高耐性・爆発性直線砲撃",
          "§f・イルガー     §7(HP160 / 装甲8) : 爆撃＋HP25%未満で装甲崩壊＆5秒自爆特攻",
          "§f・バンダー     §7(HP140 / 装甲10): 3方向拡散砲撃＋高耐性",
          "§f・ラービット   §7(HP80 / §e装甲15§7) : 低威力弾無効 (§eIBIS§7で貫通)",
          "§d・人型/黒トリガー戦 §7(HP380〜420 / 全5種) : 1.0秒予備動作・味方スニーク救出対応",
        ].join("\n")
      )
      .divider()
      .button(
        `§l§1◆ 難易度選択（現在: ${diffDef.label}）§r\n§8B級訓練 / A級防衛 / 大規模侵攻（黒トリガー乱入）`,
        "textures/ui/wt_ui_settings"
      )
      .button(
        "§l§4◆ シミュレーション開始（前方18mにゲート発生）§r\n§8視線方向の地表にゲートを展開して Wave 1 開始",
        "textures/ui/wt_ui_neighbor_sim"
      )
      .button(
        "§l§1◆ 防衛拠点モードで開始（現在地を防衛目標に設定）§r\n§8前方22mにゲート発生＋防衛コア耐久3＆10m接近警報つき",
        "textures/ui/wt_ui_hq"
      )
      .button(
        "§l§0◆ 現在地をゲート地点にして開始（5秒後に開門）§r\n§8離れる猶予の後、足元の座標でゲート発生",
        "textures/ui/wt_ui_trigger_on"
      )
      .button(
        "§l§5◆ ボス戦：ハイレイン（アレクトール）§r\n§8前方18mへ単独召喚 — 誘導弾幕＆キューブ拘束",
        "textures/ui/wt_ui_boss_hyrein"
      )
      .button(
        "§l§4◆ ボス戦：ヴィザ（オルガノン）§r\n§8前方18mへ単独召喚 — 安全背後転移＆多重リング斬撃",
        "textures/ui/wt_ui_boss_viza"
      )
      .button(
        "§l§4◆ ボス戦：エネドラ（ボルボロス）§r\n§8前方18mへ単独召喚 — 地中刃突き上げ＆気体ダミー攪乱",
        "textures/ui/wt_ui_boss_enedora"
      )
      .button(
        "§l§1◆ ボス戦：ガトリン（バシリッサ）§r\n§8前方18mへ単独召喚 — 長射程重砲ビーム＆衝撃波",
        "textures/ui/wt_ui_boss_gatlin"
      )
      .button(
        "§l§4◆ ボス戦：ランバネイン（ケリードーン）§r\n§8前方18mへ単独召喚 — 空中跳躍＆ケリードーン多連砲撃",
        "textures/ui/wt_ui_boss_ranbanein"
      )
      .button(
        "§l§5◆ 黒トリガー・ボスラッシュ（全5体連戦）§r\n§8全5名のボスを連続討伐（撃破毎50%回復・高倍率1.6x評価）",
        "textures/ui/wt_ui_boss_viza"
      )
      .button(
        "§l§2◆ 戦闘リザルト履歴（ランク評価）§r\n§8直近の防衛戦・ボス戦スコアとボーダー評価を確認",
        "textures/ui/wt_ui_result"
      )
      .button(
        "§l§8シミュレーション・ボス戦 強制停止＆残存敵消去§r\n§8進行中のウェーブ・トリオン兵・ボスを一括リセット",
        "textures/ui/wt_ui_bailout"
      );

    const response = await form.show(player);
    if (response.canceled || response.selection === undefined) return;

    switch (response.selection) {
      case 0:
        await this.openDifficultyMenu(player);
        break;
      case 1:
        this.cancelPendingGateStart();
        NeighborSimManager.startInFrontOfPlayer(player, 18, false);
        break;
      case 2:
        this.cancelPendingGateStart();
        NeighborSimManager.startInFrontOfPlayer(player, 22, true);
        break;
      case 3: {
        this.cancelPendingGateStart();
        const scheduledOrigin = { ...player.location };
        const scheduledDimId = player.dimension.id;
        this.pendingGateStarterId = player.id;
        BorderFx.notifyOperator(
          player,
          "§e5秒後に現在地でゲートが開門します。距離を取ってください！",
          "warn"
        );
        this.pendingGateTimeoutId = system.runTimeout(() => {
          this.pendingGateTimeoutId = null;
          this.pendingGateStarterId = null;
          if (
            !player.isValid ||
            RankWarManager.isActive() ||
            NeighborSimManager.isActive() ||
            BossController.isBossRushActive() ||
            StageRepairManager.isBusy()
          ) {
            return;
          }
          NeighborSimManager.start(
            scheduledOrigin,
            scheduledDimId,
            null,
            player.id,
            scheduledOrigin
          );
        }, 100);
        break;
      }
      case 4:
        BossController.spawnBossInFrontOfPlayer(player, BOSS_IDS.HYREIN, 18);
        break;
      case 5:
        BossController.spawnBossInFrontOfPlayer(player, BOSS_IDS.VIZA, 18);
        break;
      case 6:
        BossController.spawnBossInFrontOfPlayer(player, BOSS_IDS.ENEDORA, 18);
        break;
      case 7:
        BossController.spawnBossInFrontOfPlayer(player, BOSS_IDS.GATLIN, 18);
        break;
      case 8:
        BossController.spawnBossInFrontOfPlayer(player, BOSS_IDS.RANBANEIN, 18);
        break;
      case 9:
        this.cancelPendingGateStart();
        BossController.startBossRush(player);
        break;
      case 10:
        await this.openBattleResultsMenu(player);
        break;
      case 11:
        this.cancelPendingGateStart();
        NeighborSimManager.stop(true, false);
        BossController.clearAll(true, false);
        StageRepairManager.repairAfterMatch();
        break;
    }
  }

  private static async openDifficultyMenu(player: Player): Promise<void> {
    if (NeighborSimManager.isActive()) {
      BorderFx.notifyOperator(
        player,
        "§eシミュレーション進行中は難易度を変更できません。終了後に変更してください。",
        "warn"
      );
      return;
    }
    const current = NeighborSimManager.getDifficulty();
    const order: SimDifficultyId[] = ["b_rank", "a_rank", "invasion"];
    const form = new ActionFormData()
      .title("§l§0◆ SIMULATION DIFFICULTY")
      .header("§c◆ 訓練レベル・侵攻規模の選択")
      .label("§f挑戦するネイバー侵攻シミュレーションの難易度を選択してください。")
      .divider();

    for (const id of order) {
      const def = SIM_DIFFICULTIES[id];
      const prefix = id === current ? "§l§2◆ [ACTIVE] " : "§l§0";
      const icon =
        id === "invasion"
          ? "textures/ui/wt_ui_boss_hyrein"
          : id === "a_rank"
            ? "textures/ui/wt_ui_neighbor_sim"
            : "textures/ui/wt_ui_trigger_on";
      form.button(`${prefix}${def.label}§r\n§8${def.description}`, icon);
    }

    const response = await form.show(player);
    if (response.canceled || response.selection === undefined) return;

    const chosen = order[response.selection];
    if (chosen) {
      if (!NeighborSimManager.setDifficulty(chosen)) {
        BorderFx.notifyOperator(
          player,
          "§eシミュレーションが開始されたため、難易度変更を中止しました。",
          "warn"
        );
        return;
      }
      BorderFx.notifyOperator(
        player,
        `シミュレーション難易度を ${SIM_DIFFICULTIES[chosen].badge}§7 に設定しました。`
      );
    }
    await this.openNeighborSimMenu(player);
  }

  private static async openBattleResultsMenu(player: Player): Promise<void> {
    const results = BattleStatsTracker.getRecentResults();
    const lines =
      results.length === 0
        ? ["§7まだ記録された戦闘リザルトはありません。", "§7シミュレーションまたは黒トリガーボス戦を完了すると評価が記録されます。"]
        : results.map((r, idx) => {
            const status = r.cleared ? "§aCLEAR" : "§cFAILED";
            const best = BattleStatsTracker.getBestScore(r.missionLabel);
            const bestTag = best !== undefined ? `  §7|  BEST: §e${best}` : "";
            return [
              `§f#${idx + 1} ${r.missionLabel} §8(${status}§8)`,
              `  §7RANK: ${r.gradeColor}§l${r.grade} §r§7(${r.borderRankTitle})  §7SCORE: §f${r.score}${bestTag}`,
              `  §7TIME: §f${r.elapsedSeconds.toFixed(1)}s §7| KILL: §f${r.kills} §7| TRION: §f${r.trionSpent} §7| BAILOUT: §f${r.bailouts}`,
            ].join("\n");
          });

    const form = new ActionFormData()
      .title("§l§0◆ BORDER COMBAT RESULTS")
      .header("§b◆ 直近の戦績・隊員ランク評価 (MAX 5)")
      .label(lines.join("\n§8----------------------------\n"))
      .divider()
      .button("§l§0シミュレーションメニューへ戻る", "textures/ui/wt_ui_neighbor_sim");

    const response = await form.show(player);
    if (!response.canceled && response.selection === 0) {
      await this.openNeighborSimMenu(player);
    }
  }
}
