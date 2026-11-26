import { type Player, system } from "@minecraft/server";
import { ActionFormData, ModalFormData } from "@minecraft/server-ui";
import {
  TRION_CONFIG,
  TRIGGER_CATALOG,
  findTriggerMeta,
  type TriggerItemId,
} from "../config/constants";
import { PlayerConfig, type ControlMode } from "../config/PlayerConfig";
import { BailoutSystem } from "../core/BailoutSystem";
import { BorderFx } from "../core/BorderFx";
import { HudManager } from "../core/HudManager";
import { TrionManager } from "../core/TrionManager";
import { NeighborSimManager } from "../simulation/NeighborSimManager";
import { TriggerManager } from "../triggers/TriggerManager";
import { VIPER_PRESETS } from "../triggers/ViperPresets";
import { ViperSelector } from "../triggers/ViperSelector";

const MAIN_OPTIONS = TRIGGER_CATALOG.filter((t) => t.slot === "main");
const SUB_OPTIONS = TRIGGER_CATALOG.filter((t) => t.slot === "sub");

/**
 * ボーダー設定端末（wt:terminal）ブリーフィング・トリガーホルダー編成UI
 */
export class LoadoutMenu {
  private static formatSlotLine(ids: TriggerItemId[]): string {
    return ids
      .map((id, i) => {
        const meta = findTriggerMeta(id);
        return `§8[${i + 1}]§r §f${meta?.code ?? id}`;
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
    const simSubLabel =
      sim.state === "running"
        ? `§c稼働中: Wave ${sim.currentWave}/${sim.totalWaves}（残敵 ${sim.remainingEnemies}体）`
        : "§8異次元ゲート発生 / 全3ウェーブ防衛訓練";

    const form = new ActionFormData()
      .title("§b◈ BORDER BRIEFING TERMINAL")
      .header("§b◈ TRIGGER HOLDER STATUS")
      .label(
        [
          `§7TRION LEVEL : ${trionBar} §f${trion.current}§8/${trion.max}`,
          `§bMAIN [1-4]  : ${this.formatSlotLine(cfg.mainTriggers)}`,
          `§3SUB  [1-3]  : ${this.formatSlotLine(cfg.subTriggers)}`,
          `§7VIPER CURVE : §a${preset.name}  §8│  §7RADAR : ${cfg.radarEnabled ? "§aONLINE" : "§8OFFLINE"}`,
        ].join("\n")
      )
      .divider()
      .button(
        "§b◈ TRIGGER ON（装備換装）\n§8トリオン体換装＆ホットバー展開",
        "textures/ui/wt_ui_trigger_on"
      )
      .button(
        "§fMAIN / SUB トリガー編成\n§8ホルダー4＋3枠のカスタマイズ",
        "textures/ui/wt_ui_loadout"
      )
      .button(
        `§aVIPER 軌道プリセット選択\n§8現在: ${preset.name}`,
        "textures/items/wt_viper"
      )
      .button(
        `§bHUD・操作モード・トリオン設定\n§8${modeLabel}`,
        "textures/ui/wt_ui_settings"
      )
      .button(
        `§cネイバー戦闘シミュレーション\n${simSubLabel}`,
        "textures/ui/wt_ui_neighbor_sim"
      )
      .button(
        "§eBORDER HQ・緊急脱出ツール\n§8トリオン全回復 / HQ登録 / BAIL OUT",
        "textures/ui/wt_ui_hq"
      );

    const response = await form.show(player);
    if (response.canceled || response.selection === undefined) return;

    switch (response.selection) {
      case 0:
        TriggerManager.giveLoadout(player, true);
        break;
      case 1:
        await this.openLoadoutEditor(player);
        break;
      case 2:
        await this.openViperPresetMenu(player);
        break;
      case 3:
        await this.openControlSettings(player);
        break;
      case 4:
        await this.openNeighborSimMenu(player);
        break;
      case 5:
        await this.openTrainingTools(player);
        break;
    }
  }

  private static async openLoadoutEditor(player: Player): Promise<void> {
    const cfg = PlayerConfig.load(player);
    const mainLabels = MAIN_OPTIONS.map(
      (t) => `§b[${t.category}]§r ${t.label} (${t.code})`
    );
    const subLabels = SUB_OPTIONS.map(
      (t) => `§3[${t.category}]§r ${t.label} (${t.code})`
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
      .title("§b◈ TRIGGER HOLDER CUSTOMIZE")
      .header("§b◈ MAIN TRIGGER [SLOT 1 - 4]")
      .dropdown("§bMAIN 1", mainLabels, { defaultValueIndex: idxOfMain(0, 0) })
      .dropdown("§bMAIN 2", mainLabels, { defaultValueIndex: idxOfMain(1, 3) })
      .dropdown("§bMAIN 3", mainLabels, { defaultValueIndex: idxOfMain(2, 1) })
      .dropdown("§bMAIN 4", mainLabels, { defaultValueIndex: idxOfMain(3, 4) })
      .divider()
      .header("§3◈ SUB TRIGGER [SLOT 1 - 3]")
      .dropdown("§3SUB 1", subLabels, { defaultValueIndex: idxOfSub(0, 0) })
      .dropdown("§3SUB 2", subLabels, { defaultValueIndex: idxOfSub(1, 1) })
      .dropdown("§3SUB 3", subLabels, { defaultValueIndex: idxOfSub(2, 2) })
      .divider()
      .toggle("保存と同時に「TRIGGER ON」で装備展開する", { defaultValue: true })
      .submitButton("§b編成を登録");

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
      .title("§b◈ TACTICAL HUD & SYSTEM CONFIG")
      .header("§b◈ CONTROL & TRION PARAMETERS")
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
      .submitButton("§b設定を適用");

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
      .title("§a◈ VIPER TRAJECTORY PRESETS")
      .header("§a◈ BEZIER CURVE PROGRAM")
      .label("§7発射前に展開する3次ベジェ弾道プログラムを選択してください。")
      .divider();

    VIPER_PRESETS.forEach((preset, idx) => {
      const isCurrent = idx === cfg.viperPresetIndex;
      const prefix = isCurrent ? "§a◈ [ACTIVE] " : "§f";
      form.button(
        `${prefix}${preset.name}\n§8CODE: ${preset.shortLabel}`,
        isCurrent ? "textures/ui/wt_ui_trigger_on" : "textures/items/wt_viper"
      );
    });

    const response = await form.show(player);
    if (response.canceled || response.selection === undefined) return;

    const selected = ViperSelector.selectIndex(player, response.selection);
    BorderFx.notifyOperator(
      player,
      `§aVIPER TRAJECTORY §8» §f${selected.name}§7 に設定しました。`
    );
  }

  private static async openTrainingTools(player: Player): Promise<void> {
    const hq = BailoutSystem.getHqLocation();
    const form = new ActionFormData()
      .title("§e◈ BORDER HQ & BAILOUT TOOLS")
      .header("§e◈ HEADQUARTERS BEACON")
      .label(`§7現在登録されている本部（HQ）転送座標: §f(${hq.x}, ${hq.y}, ${hq.z})`)
      .divider()
      .button(
        "§bトリオン供給（全回復）\n§8トリオン残量と漏出状態をリセット",
        "textures/items/wt_asteroid"
      )
      .button(
        "§e現在地を本部（HQ）座標に登録\n§8ベイルアウト時の帰還地点を更新",
        "textures/ui/wt_ui_hq"
      )
      .button(
        "§c緊急脱出（BAIL OUT）を起動\n§8上空への光の奔流演出＋本部へ緊急転送",
        "textures/ui/wt_ui_bailout"
      );

    const response = await form.show(player);
    if (response.canceled || response.selection === undefined) return;

    switch (response.selection) {
      case 0:
        TrionManager.restoreFull(player);
        BorderFx.notifyOperator(player, "トリオン供給完了。最大値まで回復しました。");
        break;
      case 1:
        BailoutSystem.setHqLocation(player.location);
        BorderFx.notifyOperator(
          player,
          `本部（HQ）座標を §f(${Math.round(player.location.x)}, ${Math.round(player.location.y)}, ${Math.round(player.location.z)})§7 に登録しました。`
        );
        break;
      case 2:
        BailoutSystem.executeBailout(player);
        break;
    }
  }

  private static async openNeighborSimMenu(player: Player): Promise<void> {
    const sim = NeighborSimManager.getStatus();
    const stateText =
      sim.state === "running"
        ? `§cRUNNING §f(Wave ${sim.currentWave}/${sim.totalWaves} — 残存ネイバー ${sim.remainingEnemies}体)`
        : sim.state === "cleared"
          ? "§aMISSION CLEARED"
          : sim.state === "failed"
            ? "§cMISSION FAILED"
            : "§7STANDBY";

    const form = new ActionFormData()
      .title("§c◈ NEIGHBOR COMBAT SIMULATION")
      .header("§c◈ TRION SOLDIER INVASION DRILL")
      .label(
        [
          `§7STATUS : ${stateText}`,
          "§8────────────────────────────",
          "§f・モールモッド §7(HP30 / 装甲0)  §8: 高速飛びかかり強襲",
          "§f・バムスター   §7(HP120 / 装甲5) §8: 高耐性・爆発性直線砲撃",
          "§f・ラービット   §7(HP80 / §e装甲15§7) §8: 低威力弾無効 (§eIBIS§8で貫通)",
        ].join("\n")
      )
      .divider()
      .button(
        "§c◈ シミュレーション開始（前方18mにゲート発生）\n§8視線方向の地表にゲートを展開して Wave 1 開始",
        "textures/ui/wt_ui_neighbor_sim"
      )
      .button(
        "§6◈ 防衛拠点モードで開始（現在地を防衛目標に設定）\n§8前方22mにゲート発生＋現在地への敵侵入で失敗",
        "textures/ui/wt_ui_hq"
      )
      .button(
        "§e◈ 現在地をゲート地点にして開始（5秒後に開門）\n§8離れる猶予の後、足元の座標でゲート発生",
        "textures/ui/wt_ui_trigger_on"
      )
      .button(
        "§7シミュレーション強制停止・残存敵消去\n§8進行中のウェーブとトリオン兵をリセット",
        "textures/ui/wt_ui_bailout"
      );

    const response = await form.show(player);
    if (response.canceled || response.selection === undefined) return;

    switch (response.selection) {
      case 0:
        NeighborSimManager.startInFrontOfPlayer(player, 18, false);
        break;
      case 1:
        NeighborSimManager.startInFrontOfPlayer(player, 22, true);
        break;
      case 2: {
        const scheduledOrigin = { ...player.location };
        const scheduledDimId = player.dimension.id;
        BorderFx.notifyOperator(
          player,
          "§e5秒後に現在地でゲートが開門します。距離を取ってください！",
          "warn"
        );
        system.runTimeout(() => {
          NeighborSimManager.start(scheduledOrigin, scheduledDimId, null);
        }, 100);
        break;
      }
      case 3:
        NeighborSimManager.stop(true);
        break;
    }
  }
}
