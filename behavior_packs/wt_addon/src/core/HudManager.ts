import { type Player, system } from "@minecraft/server";
import {
  ENTITY_PROPERTIES,
  ITEM_IDS,
  TRION_CONFIG,
  findTriggerMeta,
} from "../config/constants";
import { PlayerConfig } from "../config/PlayerConfig";
import { Shield } from "../triggers/Shield";
import { SniperSystem } from "../triggers/SniperSystem";
import { BossController } from "../simulation/BossController";
import { NeighborSimManager } from "../simulation/NeighborSimManager";
import { RadarSystem } from "./RadarSystem";
import { TrionManager } from "./TrionManager";

export type HudOverlayProvider = (player: Player, heldItemId: string) => string;

/**
 * ボーダー規格 戦術HUDマネージャ（JSON UI `wt_hud_frame` 連動）
 * 1行目: デジタルトリオンゲージ + 漏出警告 + SHIELD耐久% / BAGWORM状態タグ
 * 2行目: [MAIN / SUB] 装備中トリガー識別 または スナイパー光学テレメトリ + 相対方位レーダー
 */
export class HudManager {
  private static overlayProvider: HudOverlayProvider | null = null;

  static registerOverlayProvider(provider: HudOverlayProvider): void {
    this.overlayProvider = provider;
  }

  static buildTrionBar(current: number, max: number, segments = 12): string {
    const ratio = max > 0 ? Math.max(0, Math.min(1, current / max)) : 0;
    const filled = Math.round(ratio * segments);
    const color =
      ratio <= 0.2
        ? "§c"
        : ratio < TRION_CONFIG.LEAK_THRESHOLD_RATIO
          ? "§e"
          : "§b";
    return `§8[${color}§l${"|".repeat(filled)}§r§8${"-".repeat(segments - filled)}]§r`;
  }

  private static buildEquippedTag(cfg: ReturnType<typeof PlayerConfig.load>, heldItemId: string): string {
    if (!heldItemId) {
      return "§8[STANDBY]";
    }
    if (heldItemId === ITEM_IDS.TERMINAL) {
      return "§b[TERMINAL] §7HQ-OS";
    }
    const meta = findTriggerMeta(heldItemId);
    if (!meta) {
      return "";
    }
    const isMain = cfg.mainTriggers.includes(meta.id);
    const isSub = !isMain && cfg.subTriggers.includes(meta.id);
    const slotBadge = isMain
      ? "§b[MAIN]"
      : isSub
        ? "§3[SUB]"
        : meta.slot === "main"
          ? "§b[MAIN]"
          : "§3[SUB]";
    return `${slotBadge} §f${meta.code}`;
  }

  static update(player: Player, heldItemId: string): void {
    const state = TrionManager.getState(player);
    const cfg = PlayerConfig.load(player);
    const ratio = state.max > 0 ? state.current / state.max : 0;

    const statusTags: string[] = [];
    if (ratio > 0 && ratio < TRION_CONFIG.LEAK_THRESHOLD_RATIO) {
      const blink = Math.floor(system.currentTick / 5) % 2 === 0 ? "§c" : "§e";
      statusTags.push(`${blink}!LEAK`);
    }

    try {
      if (player.getProperty(ENTITY_PROPERTIES.IS_SHIELD_ACTIVE) === true) {
        const integrity = Shield.getIntegrityRatio(player);
        const pct = integrity !== null ? ` ${Math.round(integrity * 100)}%` : "";
        statusTags.push(`§b[SHD${pct}]`);
      }
      if (player.getProperty(ENTITY_PROPERTIES.IS_BAGWORM_ACTIVE) === true) {
        statusTags.push("§7[BAG]");
      }
    } catch {
      // 未定義プロパティは無視
    }

    const sim = NeighborSimManager.getStatus();
    if (sim.state === "running") {
      statusTags.push(
        `§c[W${sim.currentWave}/${sim.totalWaves}:${sim.remainingEnemies}]`
      );
    }

    if (BossController.isCubePrisoned(player.id)) {
      statusTags.push("§5[CUBED]");
    }
    const activeBosses = BossController.getActiveBossSummaries();
    if (activeBosses.length > 0) {
      statusTags.push(`§5[BOSS P${activeBosses[0].phase}]`);
    }

    const bar = this.buildTrionBar(state.current, state.max);
    const tagStr = statusTags.length > 0 ? ` ${statusTags.join(" ")}` : "";
    const line1 = `§bTRION§r ${bar} §f${state.current}§8/${state.max}${tagStr}`;

    const parts2: string[] = [];

    // スコープ展開中は光学距離計・ロックオン・リロード状態を最優先表示
    const scope = SniperSystem.getScopeTelemetry(player.id);
    if (scope) {
      const opticsLabel =
        scope.kind === "ibis" ? "§eIBIS OPTICS" : "§bEGRET OPTICS";
      const distLabel =
        scope.distanceMeters !== null
          ? `§f${scope.distanceMeters.toFixed(1)}m`
          : "§8---.-m";
      const lockLabel = scope.lockedTargetId ? " §c[LOCK]" : "";
      const readyLabel =
        scope.reloadRemainSec > 0.05
          ? `§eCHG ${scope.reloadRemainSec.toFixed(1)}s`
          : "§aREADY";
      parts2.push(`${opticsLabel} §8// ${distLabel}${lockLabel} §8// ${readyLabel}`);
    } else {
      const equipped = this.buildEquippedTag(cfg, heldItemId);
      if (equipped) {
        parts2.push(equipped);
      }
      if (this.overlayProvider) {
        const overlay = this.overlayProvider(player, heldItemId);
        if (overlay) {
          parts2.push(overlay);
        }
      }
    }

    if (cfg.radarEnabled) {
      parts2.push(RadarSystem.scan(player).display);
    }

    const text = parts2.length > 0 ? `${line1}\n${parts2.join(" §8| ")}` : line1;
    player.onScreenDisplay.setActionBar(text);
  }
}
