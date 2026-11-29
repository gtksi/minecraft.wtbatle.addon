import type { Player } from "@minecraft/server";
import {
  DYNAMIC_PROPERTIES,
  ITEM_IDS,
  TRIGGER_CATALOG,
  TRION_CONFIG,
  type TriggerItemId,
} from "./constants";

export type ControlMode = "charge" | "wheel";

export interface PlayerConfigData {
  controlMode: ControlMode;
  viperPresetIndex: number;
  maxTrion: number;
  mainTriggers: TriggerItemId[];
  subTriggers: TriggerItemId[];
  radarEnabled: boolean;
}

const DEFAULT_CONFIG: PlayerConfigData = {
  controlMode: "charge",
  viperPresetIndex: 0,
  maxTrion: TRION_CONFIG.DEFAULT_MAX,
  mainTriggers: [ITEM_IDS.KOGETSU, ITEM_IDS.VIPER, ITEM_IDS.ASTEROID, ITEM_IDS.EGRET],
  subTriggers: [ITEM_IDS.SHIELD, ITEM_IDS.GRASSHOPPER, ITEM_IDS.BAGWORM],
  radarEnabled: true,
};

function cloneDefaultConfig(): PlayerConfigData {
  return {
    ...DEFAULT_CONFIG,
    mainTriggers: [...DEFAULT_CONFIG.mainTriggers],
    subTriggers: [...DEFAULT_CONFIG.subTriggers],
  };
}

function sanitizeConfig(raw: Partial<PlayerConfigData>): PlayerConfigData {
  const base = cloneDefaultConfig();

  if (raw.controlMode === "charge" || raw.controlMode === "wheel") {
    base.controlMode = raw.controlMode;
  }

  if (typeof raw.viperPresetIndex === "number" && Number.isFinite(raw.viperPresetIndex)) {
    base.viperPresetIndex = Math.max(0, Math.floor(raw.viperPresetIndex));
  }

  if (typeof raw.maxTrion === "number" && Number.isFinite(raw.maxTrion)) {
    base.maxTrion = Math.min(
      TRION_CONFIG.MAX_LIMIT,
      Math.max(TRION_CONFIG.MIN_MAX, Math.round(raw.maxTrion))
    );
  }

  if (Array.isArray(raw.mainTriggers) && raw.mainTriggers.length > 0) {
    const validMainIds = new Set(
      TRIGGER_CATALOG.filter((t) => t.slot === "main").map((t) => t.id)
    );
    const filteredMain = raw.mainTriggers
      .filter((id): id is TriggerItemId => validMainIds.has(id))
      .slice(0, 4);
    if (filteredMain.length > 0) {
      base.mainTriggers = filteredMain;
    }
  }

  if (Array.isArray(raw.subTriggers) && raw.subTriggers.length > 0) {
    const validSubIds = new Set(
      TRIGGER_CATALOG.filter((t) => t.slot === "sub").map((t) => t.id)
    );
    const filteredSub = raw.subTriggers
      .filter((id): id is TriggerItemId => validSubIds.has(id))
      .slice(0, 4);
    if (filteredSub.length > 0) {
      base.subTriggers = filteredSub;
    }
  }

  if (typeof raw.radarEnabled === "boolean") {
    base.radarEnabled = raw.radarEnabled;
  }

  return base;
}

/**
 * プレイヤー設定の永続化（DynamicProperty）とインメモリキャッシュ管理。
 * 毎ティックの JSON.parse を防ぐため、load() はキャッシュを返す。
 */
export class PlayerConfig {
  private static readonly cache = new Map<string, PlayerConfigData>();

  static load(player: Player): PlayerConfigData {
    const cached = this.cache.get(player.id);
    if (cached) {
      return cached;
    }

    let parsed: PlayerConfigData;
    const raw = player.getDynamicProperty(DYNAMIC_PROPERTIES.PLAYER_CONFIG);
    if (typeof raw === "string") {
      try {
        parsed = sanitizeConfig(JSON.parse(raw) as Partial<PlayerConfigData>);
      } catch {
        parsed = cloneDefaultConfig();
      }
    } else {
      parsed = cloneDefaultConfig();
    }

    this.cache.set(player.id, parsed);
    return parsed;
  }

  static save(player: Player, config: PlayerConfigData): PlayerConfigData {
    const clean = sanitizeConfig(config);
    this.cache.set(player.id, clean);
    player.setDynamicProperty(DYNAMIC_PROPERTIES.PLAYER_CONFIG, JSON.stringify(clean));
    return clean;
  }

  static update(player: Player, patch: Partial<PlayerConfigData>): PlayerConfigData {
    const current = this.load(player);
    return this.save(player, {
      ...current,
      ...patch,
    });
  }

  static clearCache(playerId: string): void {
    this.cache.delete(playerId);
  }
}
