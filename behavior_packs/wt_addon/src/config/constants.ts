import type { Vector3 } from "@minecraft/server";
import {
  TRIGGER_STATS,
  type TriggerAttackStat,
  type TriggerStatKey,
} from "./TriggerStats";

export { TRIGGER_STATS, type TriggerAttackStat, type TriggerStatKey };

/**
 * ワールドトリガー再現アドオン 共通定数・バランス値・演出ID
 */

export const ITEM_IDS = {
  TERMINAL: "wt:terminal",
  KOGETSU: "wt:kogetsu",
  SCORPION: "wt:scorpion",
  RAYGUST: "wt:raygust",
  SHIELD: "wt:shield",
  ESCUDO: "wt:escudo",
  ASTEROID: "wt:asteroid",
  HOUND: "wt:hound",
  VIPER: "wt:viper",
  METEORA: "wt:meteora",
  GRASSHOPPER: "wt:grasshopper",
  BAGWORM: "wt:bagworm",
  CHAMELEON: "wt:chameleon",
  STARMAKER: "wt:starmaker",
  SPIDER: "wt:spider",
  LEAD_BULLET: "wt:lead_bullet",
  DUMMY_BEACON: "wt:dummy_beacon",
  LIGHTNING: "wt:lightning",
  EGRET: "wt:egret",
  IBIS: "wt:ibis",
} as const;

export type TriggerItemId = (typeof ITEM_IDS)[keyof typeof ITEM_IDS];

export const PARTICLE_IDS = {
  TRION_CUBE: "wt:trion_cube",
  TRION_TRAIL: "wt:trion_trail",
  ENEMY_TRION_TRAIL: "wt:enemy_trion_trail",
  TRION_HEX: "wt:trion_hex",
  SHIELD_SHATTER: "wt:shield_shatter",
  TRION_LEAK: "wt:trion_leak",
  SENKU_SLASH: "wt:senku_slash",
  GRASSHOPPER_PAD: "wt:grasshopper_pad",
} as const;

export const NEIGHBOR_IDS = {
  MARMOD: "wt:marmod",
  RAD: "wt:rad",
  DOG: "wt:dog",
  IDRA: "wt:idra",
  BAMSTER: "wt:bamster",
  ILGAR: "wt:ilgar",
  BANDER: "wt:bander",
  RABIT: "wt:rabit",
} as const;

export const BOSS_IDS = {
  HYREIN: "wt:hyrein",
  VIZA: "wt:viza",
  ENEDORA: "wt:enedora",
  GATLIN: "wt:gatlin",
  RANBANEIN: "wt:ranbanein",
} as const;

export const UTILITY_ENTITY_IDS = {
  DECOY_TARGET: "wt:decoy_target",
} as const;

export type SimDifficultyId = "b_rank" | "a_rank" | "invasion";

export interface SimDifficultyDef {
  id: SimDifficultyId;
  label: string;
  badge: string;
  description: string;
  scoreMultiplier: number;
  hasBossIntrusion: boolean;
  waves: ReadonlyArray<ReadonlyArray<string>>;
}

export const SIM_DIFFICULTIES: Record<SimDifficultyId, SimDifficultyDef> = {
  b_rank: {
    id: "b_rank",
    label: "B級訓練 (STANDARD)",
    badge: "§aB級訓練",
    description: "標準5ウェーブ構成（1〜3人動的スケーリング対応）",
    scoreMultiplier: 1.0,
    hasBossIntrusion: false,
    waves: [
      [NEIGHBOR_IDS.MARMOD, NEIGHBOR_IDS.MARMOD, NEIGHBOR_IDS.MARMOD, NEIGHBOR_IDS.MARMOD],
      [NEIGHBOR_IDS.MARMOD, NEIGHBOR_IDS.MARMOD, NEIGHBOR_IDS.MARMOD, NEIGHBOR_IDS.BAMSTER],
      [NEIGHBOR_IDS.ILGAR, NEIGHBOR_IDS.ILGAR, NEIGHBOR_IDS.MARMOD, NEIGHBOR_IDS.MARMOD],
      [NEIGHBOR_IDS.RABIT, NEIGHBOR_IDS.BAMSTER, NEIGHBOR_IDS.MARMOD, NEIGHBOR_IDS.MARMOD],
      [NEIGHBOR_IDS.RABIT, NEIGHBOR_IDS.ILGAR, NEIGHBOR_IDS.ILGAR, NEIGHBOR_IDS.BAMSTER],
    ],
  },
  a_rank: {
    id: "a_rank",
    label: "A級防衛 (HARD)",
    badge: "§eA級防衛",
    description: "精鋭5ウェーブ編成（ラッド・ドグ・アイドラ・バンダー増援）",
    scoreMultiplier: 1.2,
    hasBossIntrusion: false,
    waves: [
      [NEIGHBOR_IDS.MARMOD, NEIGHBOR_IDS.MARMOD, NEIGHBOR_IDS.RAD, NEIGHBOR_IDS.DOG, NEIGHBOR_IDS.DOG],
      [NEIGHBOR_IDS.MARMOD, NEIGHBOR_IDS.IDRA, NEIGHBOR_IDS.IDRA, NEIGHBOR_IDS.BAMSTER],
      [NEIGHBOR_IDS.ILGAR, NEIGHBOR_IDS.ILGAR, NEIGHBOR_IDS.IDRA, NEIGHBOR_IDS.DOG, NEIGHBOR_IDS.DOG],
      [NEIGHBOR_IDS.RABIT, NEIGHBOR_IDS.BANDER, NEIGHBOR_IDS.BAMSTER, NEIGHBOR_IDS.IDRA],
      [NEIGHBOR_IDS.RABIT, NEIGHBOR_IDS.RABIT, NEIGHBOR_IDS.ILGAR, NEIGHBOR_IDS.ILGAR, NEIGHBOR_IDS.BANDER],
    ],
  },
  invasion: {
    id: "invasion",
    label: "大規模侵攻 (EXTREME)",
    badge: "§c大規模侵攻",
    description: "極限5ウェーブ＋Wave 5 に黒トリガー使いボス乱入",
    scoreMultiplier: 1.5,
    hasBossIntrusion: true,
    waves: [
      [NEIGHBOR_IDS.MARMOD, NEIGHBOR_IDS.MARMOD, NEIGHBOR_IDS.RAD, NEIGHBOR_IDS.DOG, NEIGHBOR_IDS.DOG, NEIGHBOR_IDS.IDRA],
      [NEIGHBOR_IDS.IDRA, NEIGHBOR_IDS.IDRA, NEIGHBOR_IDS.BAMSTER, NEIGHBOR_IDS.BANDER],
      [NEIGHBOR_IDS.ILGAR, NEIGHBOR_IDS.ILGAR, NEIGHBOR_IDS.BANDER, NEIGHBOR_IDS.DOG, NEIGHBOR_IDS.DOG],
      [NEIGHBOR_IDS.RABIT, NEIGHBOR_IDS.RABIT, NEIGHBOR_IDS.BAMSTER, NEIGHBOR_IDS.ILGAR],
      [NEIGHBOR_IDS.RABIT, NEIGHBOR_IDS.ILGAR, NEIGHBOR_IDS.ILGAR, NEIGHBOR_IDS.BANDER],
    ],
  },
};

export interface PveScalingProfile {
  mobCountMult: number;
  enemyHpMult: number;
  skillRateMult: number;
  initialStock: number;
  respawnSec: number;
}

export const PVE_SCALING_CONFIG = {
  PROFILES: {
    1: { mobCountMult: 1.0, enemyHpMult: 1.0, skillRateMult: 1.0, initialStock: 2, respawnSec: 10 },
    2: { mobCountMult: 1.4, enemyHpMult: 1.4, skillRateMult: 1.2, initialStock: 3, respawnSec: 15 },
    3: { mobCountMult: 1.8, enemyHpMult: 1.85, skillRateMult: 1.35, initialStock: 4, respawnSec: 15 },
  } as Record<number, PveScalingProfile>,
  KILL_TRION_REWARD: {
    [NEIGHBOR_IDS.MARMOD]: 10,
    [NEIGHBOR_IDS.RAD]: 10,
    [NEIGHBOR_IDS.DOG]: 10,
    [NEIGHBOR_IDS.IDRA]: 15,
    [NEIGHBOR_IDS.BAMSTER]: 25,
    [NEIGHBOR_IDS.ILGAR]: 25,
    [NEIGHBOR_IDS.BANDER]: 30,
    [NEIGHBOR_IDS.RABIT]: 40,
  } as Record<string, number>,
  WAVE_CLEAR_RECOVERY_RATIO: 0.5,
  REDEPLOY_TRION_RATIO: 0.75,
  WAVE_RESCUE_TRION_RATIO: 0.5,
  INITIAL_INTERVAL_SECONDS: 5,
  WAVE_INTERVAL_SECONDS: 15,
  DEFENSE_CORE_MAX_HP: 3,
  DEFENSE_BREACH_RADIUS: 3.5,
  DEFENSE_WARNING_RADIUS: 10.0,
  DEFENSE_DAMAGE_COOLDOWN_TICKS: 60,
  DEFENSE_WARNING_COOLDOWN_TICKS: 100,
  SCALABLE_MOB_TYPES: [
    NEIGHBOR_IDS.MARMOD,
    NEIGHBOR_IDS.RAD,
    NEIGHBOR_IDS.DOG,
  ] as ReadonlyArray<string>,
} as const;

export const STEALTH_TAG = "wt_stealth";
export const MARKED_TAG = "wt_marked";

export const NEIGHBOR_CONFIG = {
  ARMOR_THRESHOLD: {
    [NEIGHBOR_IDS.MARMOD]: 0,
    [NEIGHBOR_IDS.RAD]: 0,
    [NEIGHBOR_IDS.DOG]: 0,
    [NEIGHBOR_IDS.IDRA]: 4,
    [NEIGHBOR_IDS.BAMSTER]: 5,
    [NEIGHBOR_IDS.ILGAR]: 8,
    [NEIGHBOR_IDS.BANDER]: 10,
    [NEIGHBOR_IDS.RABIT]: 15,
  } as Record<string, number>,
  ENTITY_HEIGHT: {
    [NEIGHBOR_IDS.MARMOD]: 1.2,
    [NEIGHBOR_IDS.RAD]: 0.7,
    [NEIGHBOR_IDS.DOG]: 1.0,
    [NEIGHBOR_IDS.IDRA]: 2.0,
    [NEIGHBOR_IDS.BAMSTER]: 2.4,
    [NEIGHBOR_IDS.ILGAR]: 2.6,
    [NEIGHBOR_IDS.BANDER]: 2.5,
    [NEIGHBOR_IDS.RABIT]: 2.8,
    [BOSS_IDS.HYREIN]: 2.0,
    [BOSS_IDS.VIZA]: 2.0,
    [BOSS_IDS.ENEDORA]: 2.0,
    [BOSS_IDS.GATLIN]: 2.0,
    [BOSS_IDS.RANBANEIN]: 2.0,
  } as Record<string, number>,
  RAD: {
    disruptRange: 10,
    disruptChancePerSecond: 0.25,
    trionDrain: 12,
  },
  DOG: {
    packRadius: 12,
    packMinCount: 2,
  },
  IDRA: {
    fireRange: 26,
    soloFireChance: 0.22,
    coopFireChance: 0.45,
    coopRadius: 16,
  },
  ILGAR: {
    bombChancePerSecond: 0.3,
    bombRange: 34,
    selfDestructHpRatio: 0.25,
    selfDestructSeconds: 5,
    selfDestructProximityRadius: 3.5,
    chargeSpeedAmplifier: 1,
    chargeKnockbackStrength: 0.55,
    selfDestructRadius: 8.5,
    selfDestructDamage: 24,
  },
  BANDER: {
    fireChancePerSecond: 0.25,
    maxRange: 36,
    spreadAngleRad: 0.22,
  },
  BAMSTER_CANNON: {
    fireChancePerSecond: 0.25,
    maxRange: 35,
    telegraphTicks: 15, // 0.75秒の溜め動作
    muzzleHeightOffset: 2.2,
    muzzleForwardOffset: 1.8,
    speed: 1.15,
    maxLifetimeTicks: 60,
    damage: 14,
    hitRadius: 1.35,
    explosionRadius: 2.2,
  },
  ENEMY_HOMING: {
    telegraphTicks: 12,
    muzzleHeightOffset: 2.0,
    muzzleForwardOffset: 1.5,
    speed: 0.95,
    turnRate: 0.12,
    homingRange: 36,
    maxLifetimeTicks: 70,
    damage: 9,
    hitRadius: 1.2,
  },
} as const;

export const BOSS_CONFIG = {
  TELEGRAPH_TICKS: 20, // 1.0秒（マルチプレイ遅延配慮）
  TARGET_RANGE: 45,
  HYREIN_COOLDOWN_P1_P2: 90,
  HYREIN_COOLDOWN_P3: 60,
  HYREIN_CUBE_CHANCE: 0.4,
  CUBE_PRISON_TICKS: 60, // 3.0秒
  CUBE_PRISON_TRION_DAMAGE: 15,
  CUBE_RESCUE_RADIUS: 2.6, // 味方スニーク救出距離
  VIZA_COOLDOWN_P1_P2: 80,
  VIZA_COOLDOWN_P3: 55,
  ORGANON_INNER_RADIUS: 5.5,
  ORGANON_INNER_DAMAGE: 22,
  ORGANON_OUTER_RADIUS: 9.0,
  ORGANON_OUTER_DAMAGE: 28,
  ORGANON_SECOND_DELAY_TICKS: 10, // 0.5秒
  ORGANON_SHIELD_COST_MULTIPLIER: 1.25, // オルガノンの多段刃に対するシールド耐久負荷倍率
  ENEDORA_COOLDOWN_P1_P2: 75,
  ENEDORA_COOLDOWN_P3: 50,
  VORVOROS_ERUPTION_RADIUS: 4.5,
  VORVOROS_ERUPTION_DAMAGE: 20,
  VORVOROS_DECOY_INVIS_TICKS: 24,
  GATLIN_COOLDOWN_P1_P2: 75,
  GATLIN_COOLDOWN_P3: 50,
  VASSILISSA_BEAM_RANGE: 24,
  VASSILISSA_BEAM_DAMAGE: 22,
  VASSILISSA_SLAM_RADIUS: 6.5,
  VASSILISSA_SLAM_DAMAGE: 18,
  VASSILISSA_SHIELD_COST_MULTIPLIER: 1.3,
  RANBANEIN_COOLDOWN_P1_P2: 75,
  RANBANEIN_COOLDOWN_P3: 50,
  KERIDON_SHOT_COUNT_P1: 3,
  KERIDON_SHOT_COUNT_P2: 5,
  KERIDON_SHOT_COUNT_P3: 7,
} as const;

export const BOSS_RUSH_CONFIG = {
  SEQUENCE: [
    BOSS_IDS.HYREIN,
    BOSS_IDS.ENEDORA,
    BOSS_IDS.RANBANEIN,
    BOSS_IDS.GATLIN,
    BOSS_IDS.VIZA,
  ] as const,
  INTERMISSION_SECONDS: 5,
  ROUND_CLEAR_TRION_RECOVERY_RATIO: 0.5,
  SCORE_MULTIPLIER: 1.6,
  SPAWN_DISTANCE_METERS: 18,
  PARTICIPANT_RADIUS: 64,
} as const;

export const SCOPE_TITLE_CODES = {
  CLEAR: "§0§0",
  EGRET: "§0§1",
  IBIS: "§0§2",
} as const;

export const ENTITY_PROPERTIES = {
  IS_SHIELD_ACTIVE: "wt:is_shield_active",
  IS_BAGWORM_ACTIVE: "wt:is_bagworm_active",
} as const;

export const DYNAMIC_PROPERTIES = {
  PLAYER_CONFIG: "wt:player_config",
  TRION_CURRENT: "wt:trion_current",
  TRION_MAX: "wt:trion_max",
  HQ_LOCATION: "wt:hq_location",
  BATTLE_HISTORY: "wt:battle_history",
  STAGE_REPAIR_META: "wt:stage_repair_meta",
  STAGE_BUILDER_STATE: "wt:stage_builder_state",
} as const;

export const STAGE_REPAIR_CONFIG = {
  SEG_SIZE_XZ: 32,
  SEG_SIZE_Y: 64,
  PLACE_INTERVAL_TICKS: 4,
  DEFAULT_CAPTURE_RADIUS: 48,
  DEFAULT_CAPTURE_BELOW_Y: 16,
  DEFAULT_CAPTURE_ABOVE_Y: 47,
  DEFAULT_DIRTY_RADIUS: 4,
  CLEANUP_PADDING: 16,
  EVACUATE_MARGIN: 8,
  STRUCTURE_PREFIX: "wt_stage:seg_",
  SCRIPT_EVENT_CAPTURE: "wt:capture_stage",
  SCRIPT_EVENT_REPAIR: "wt:repair_stage",
} as const;

export const STAGE_BUILDER_CONFIG = {
  HALF_SIZE: 64,
  SEG_SIZE: 32,
  CLEAR_HEIGHT: 56,
  BARRIER_HEIGHT: 38,
  HQ_OFFSET_Y: 48,
  HQ_SPAWN_OFFSET_Y: 49,
  DEFAULT_BASE_Y: -60,
  MIN_BASE_Y: -63,
  MAX_BASE_Y: 260,
  FILL_STEP_XZ: 32,
  FILL_STEP_Y: 16,
  MALL_FLOOR2_OFFSET_Y: 7,
  MALL_ROOF_OFFSET_Y: 14,
  MALL_ILGAR_SPAWN_OFFSET_Y: 4,
  EVACUATE_MARGIN: 4,
  FOG_ID: "minecraft:fog_crimson_forest",
  FOG_USER_ID: "wt_env_fog",
  SCRIPT_EVENT_BUILD_ARENA: "wt:build_arena",
  SCRIPT_EVENT_SET_ENV: "wt:set_env",
} as const;

export type StagePresetId = "city_a" | "riverbed" | "industrial" | "mall";
export type EnvironmentId = "day" | "night_blackout" | "fog_rain";

export type StageCellType =
  | "plaza"
  | "building"
  | "river"
  | "bridge"
  | "embankment"
  | "warehouse"
  | "container"
  | "pipeway"
  | "mall_floor"
  | "mall_ramp"
  | "atrium";

export interface StageCellSpec {
  type: StageCellType;
  height?: number;
}

export interface StagePresetDef {
  id: StagePresetId;
  label: string;
  description: string;
  recommendedTriggers: string;
  dropOffset: { x: number; y: number; z: number };
  icon: string;
  grid: ReadonlyArray<ReadonlyArray<StageCellSpec>>;
  gateCells: ReadonlyArray<{ row: number; col: number }>;
}

export interface StageEnvironmentDef {
  id: EnvironmentId;
  label: string;
  shortLabel: string;
  sub: string;
  icon: string;
}

export const STAGE_PRESETS: Record<StagePresetId, StagePresetDef> = {
  city_a: {
    id: "city_a",
    label: "市街地A（標準）",
    description: "中央広場と周囲12棟のビル群。全トリガーが均衡する基準マップ。",
    recommendedTriggers: "弧月・ハウンド・スコーピオン・シールド（全距離均衡）",
    dropOffset: { x: 0, y: 1, z: 0 },
    icon: "textures/ui/wt_ui_stage_city",
    gateCells: [
      { row: 1, col: 1 },
      { row: 2, col: 2 },
    ],
    grid: [
      [
        { type: "building", height: 16 },
        { type: "building", height: 8 },
        { type: "building", height: 12 },
        { type: "building", height: 16 },
      ],
      [
        { type: "building", height: 12 },
        { type: "plaza" },
        { type: "plaza" },
        { type: "building", height: 8 },
      ],
      [
        { type: "building", height: 8 },
        { type: "plaza" },
        { type: "plaza" },
        { type: "building", height: 12 },
      ],
      [
        { type: "building", height: 16 },
        { type: "building", height: 12 },
        { type: "building", height: 8 },
        { type: "building", height: 16 },
      ],
    ],
  },
  riverbed: {
    id: "riverbed",
    label: "河川敷（開豁地）",
    description: "中央の浅瀬と2本の橋を挟んだ長距離戦マップ。スナイパー・エスクードが活躍。",
    recommendedTriggers: "イーグレット・アイビス・エスクード・バッグワーム（遠距離＆遮蔽）",
    dropOffset: { x: 16, y: 1, z: 48 },
    icon: "textures/ui/wt_ui_stage_river",
    gateCells: [
      { row: 0, col: 1 },
      { row: 0, col: 3 },
    ],
    grid: [
      [
        { type: "building", height: 12 },
        { type: "plaza" },
        { type: "embankment" },
        { type: "plaza" },
      ],
      [
        { type: "river" },
        { type: "bridge" },
        { type: "river" },
        { type: "bridge" },
      ],
      [
        { type: "river" },
        { type: "bridge" },
        { type: "river" },
        { type: "bridge" },
      ],
      [
        { type: "embankment" },
        { type: "building", height: 8 },
        { type: "plaza" },
        { type: "building", height: 8 },
      ],
    ],
  },
  industrial: {
    id: "industrial",
    label: "工業地帯（立体遮蔽）",
    description: "大倉庫・コンテナ群・高架パイプが並ぶ立体戦マップ。バイパー・メテオラ・スパイダー向け。",
    recommendedTriggers: "バイパー・メテオラ・スパイダー・グラスホッパー（立体遮蔽＆誘導）",
    dropOffset: { x: -16, y: 1, z: -16 },
    icon: "textures/ui/wt_ui_stage_industrial",
    gateCells: [
      { row: 0, col: 1 },
      { row: 3, col: 2 },
    ],
    grid: [
      [
        { type: "warehouse", height: 10 },
        { type: "container" },
        { type: "pipeway" },
        { type: "warehouse", height: 10 },
      ],
      [
        { type: "container" },
        { type: "plaza" },
        { type: "container" },
        { type: "pipeway" },
      ],
      [
        { type: "pipeway" },
        { type: "container" },
        { type: "plaza" },
        { type: "container" },
      ],
      [
        { type: "warehouse", height: 10 },
        { type: "pipeway" },
        { type: "container" },
        { type: "warehouse", height: 10 },
      ],
    ],
  },
  mall: {
    id: "mall",
    label: "商業モール（屋内多層）",
    description: "天井高7mの2層屋内複合施設。吹き抜けとスロープを巡る近・中距離乱戦マップ。",
    recommendedTriggers: "スコーピオン・カメレオン・トマホーク・レイガスト（近〜中距離乱戦）",
    dropOffset: { x: -16, y: 1, z: -16 },
    icon: "textures/ui/wt_ui_stage_mall",
    gateCells: [
      { row: 0, col: 1 },
      { row: 3, col: 2 },
    ],
    grid: [
      [
        { type: "mall_floor" },
        { type: "mall_floor" },
        { type: "mall_floor" },
        { type: "mall_floor" },
      ],
      [
        { type: "mall_floor" },
        { type: "atrium" },
        { type: "atrium" },
        { type: "mall_ramp" },
      ],
      [
        { type: "mall_ramp" },
        { type: "atrium" },
        { type: "atrium" },
        { type: "mall_floor" },
      ],
      [
        { type: "mall_floor" },
        { type: "mall_floor" },
        { type: "mall_floor" },
        { type: "mall_floor" },
      ],
    ],
  },
};

export const STAGE_ENVIRONMENTS: Record<EnvironmentId, StageEnvironmentDef> = {
  day: {
    id: "day",
    label: "昼・晴天（標準視界）",
    shortLabel: "昼・晴天",
    sub: "遠距離狙撃・対空戦が安定する基本環境",
    icon: "textures/ui/wt_ui_env_day",
  },
  night_blackout: {
    id: "night_blackout",
    label: "夜間停電（暗所戦）",
    shortLabel: "夜間停電",
    sub: "遠距離視認性が低下。レーダー・スタアメーカーが有効",
    icon: "textures/ui/wt_ui_env_night",
  },
  fog_rain: {
    id: "fog_rain",
    label: "豪雨・濃霧（視界制限）",
    shortLabel: "豪雨・濃霧",
    sub: "視界約25〜30m。誘導弾・バイパー・近接戦が有利",
    icon: "textures/ui/wt_ui_env_fog",
  },
};

export const TRION_CONFIG = {
  DEFAULT_MAX: 1000,
  MIN_MAX: 400,
  MAX_LIMIT: 3000,
  BAILOUT_THRESHOLD: 100, // トリオン10%以下で緊急脱出発動
  DAMAGE_TO_TRION_MULTIPLIER: 5, // 被ダメージ × 5 トリオン消費
  LEAK_THRESHOLD_RATIO: 0.3, // 30%未満でトリオン漏出開始
  LEAK_PER_SECOND: 2, // 漏出時の1秒あたり減少量
} as const;

export const COMBAT_CONFIG = {
  STARMAKER_ARMOR_REDUCTION: 5,
  STARMAKER_DAMAGE_MULTIPLIER: 1.25,
  ARMOR_SHRED_MAX: 6,
  ARMOR_SHRED_DURATION_TICKS: 160, // 8.0秒
  CHAMELEON_AMBUSH_WINDOW_TICKS: 10, // 0.5秒
  CHAMELEON_AMBUSH_DAMAGE_MULTIPLIER: 1.4,
  CHAMELEON_AMBUSH_ARMOR_PEN: 5,
} as const;

export const DEFAULT_HQ_LOCATION: Vector3 = { x: 0, y: 80, z: 0 };

export const RADAR_CONFIG = {
  RANGE_BLOCKS: 64,
  CLOSE_WARNING_BLOCKS: 16,
  COMPASS_SLOTS: 9, // 左右4スロット + 中央1スロット
} as const;

export const RANK_WAR_CONFIG = {
  PARTICIPANT_JOIN_RADIUS: 96,
  KILL_CREDIT_WINDOW_TICKS: 200, // 10秒以内の最後の攻撃者に撃破点を付与
  DEFAULT_DURATION_SECONDS: 180,
  MIN_DURATION_SECONDS: 30,
  TARGET_SCORE_TEAM_POINTS: 5,
  TARGET_SCORE_DURATION_SECONDS: 180,
} as const;

export const TRIGGER_BALANCE = {
  KOGETSU_SENKU: {
    trionCost: TRIGGER_STATS.kogetsu_senku.trionCost,
    cooldownTicks: TRIGGER_STATS.kogetsu_senku.cooldownTicks, // 1.5秒
    range: 14, // 旋空延長射程 (blocks)
    arcHalfAngleDeg: 55, // 扇状斬撃の片側角度
    sampleSteps: 10, // 半径方向サンプリング数
    arcSamples: 9, // 角度方向サンプリング数
    damage: TRIGGER_STATS.kogetsu_senku.damage,
    armorPen: TRIGGER_STATS.kogetsu_senku.armorPen,
    armorShred: TRIGGER_STATS.kogetsu_senku.armorShred,
    hitRadius: 1.5,
  },
  SCORPION: {
    slashCost: TRIGGER_STATS.scorpion_blade.trionCost,
    slashCooldownTicks: TRIGGER_STATS.scorpion_blade.cooldownTicks, // 0.5秒の高速連撃
    slashRange: 6.5,
    slashDamage: TRIGGER_STATS.scorpion_blade.damage,
    slashHitRadius: 1.25,
    slashDashStrength: 0.55,
    moleClawCost: TRIGGER_STATS.scorpion_mole.trionCost,
    moleClawCooldownTicks: TRIGGER_STATS.scorpion_mole.cooldownTicks, // 1.2秒
    moleClawRange: 10,
    moleClawDamage: TRIGGER_STATS.scorpion_mole.damage,
    moleClawArmorPen: TRIGGER_STATS.scorpion_mole.armorPen,
    moleClawArmorShred: TRIGGER_STATS.scorpion_mole.armorShred,
    moleClawHitRadius: 1.6,
  },
  RAYGUST: {
    thrusterCost: TRIGGER_STATS.raygust_thruster.trionCost,
    thrusterCooldownTicks: TRIGGER_STATS.raygust_thruster.cooldownTicks, // 1.3秒
    thrusterDashStrength: 1.85,
    thrusterRange: 5.5,
    thrusterDamage: TRIGGER_STATS.raygust_thruster.damage,
    thrusterArmorPen: TRIGGER_STATS.raygust_thruster.armorPen,
    thrusterArmorShred: TRIGGER_STATS.raygust_thruster.armorShred,
    thrusterHitRadius: 1.8,
    guardCost: 12,
    guardDurationTicks: 60, // 3.0秒
    guardCooldownTicks: 14,
    guardResistanceAmplifier: 1,
    guardDamageMultiplier: 0.6, // 盾形態（耐性Lv2相当）での被ダメ40%軽減
  },
  SHIELD: {
    activateCost: 15,
    blockDamageMultiplier: 3, // 防御時に消費するトリオン = damage * 3 (未防御より軽減)
    durationTicks: 80, // 4秒間展開（再使用で解除/延長）
    cooldownTicks: 10,
    blockCosThreshold: 0.35, // 正面約70度以内（内積 >= 0.35）で防御成功
    maxAbsorbPerToggle: 220, // 耐久上限（超えるとシールド破壊）
  },
  ESCUDO: {
    trionCost: 35,
    cooldownTicks: 30, // 1.5秒
    distance: 3.5,
    width: 3,
    height: 3,
    durationTicks: 120, // 6.0秒後に原状回復
    maxWallsPerPlayer: 2,
  },
  ASTEROID: {
    trionCost: TRIGGER_STATS.asteroid.trionCost,
    cooldownTicks: TRIGGER_STATS.asteroid.cooldownTicks,
    deployDelayTicks: 3, // トリオンキューブ展開→分割発射までのタメ演出
    speed: 1.85, // blocks/tick
    maxLifetimeTicks: 40,
    damage: TRIGGER_STATS.asteroid.damage,
    hitRadius: 1.1,
    burstCount: TRIGGER_STATS.asteroid.bulletCount, // キューブ弾を散開
  },
  HOUND: {
    trionCost: TRIGGER_STATS.hound.trionCost,
    cooldownTicks: TRIGGER_STATS.hound.cooldownTicks,
    deployDelayTicks: 4,
    speed: 1.35,
    maxLifetimeTicks: 65,
    damage: TRIGGER_STATS.hound.damage,
    hitRadius: 1.2,
    homingRange: 28,
    turnRate: 0.18, // 毎ティックの誘導補間率
    burstCount: TRIGGER_STATS.hound.bulletCount,
  },
  VIPER: {
    trionCost: TRIGGER_STATS.viper.trionCost,
    cooldownTicks: TRIGGER_STATS.viper.cooldownTicks,
    deployDelayTicks: 3,
    durationTicks: 24, // 3次ベジェ曲線の走破ティック数
    damage: TRIGGER_STATS.viper.damage,
    hitRadius: 1.25,
    burstCount: TRIGGER_STATS.viper.bulletCount, // 同時曲線弾
  },
  METEORA: {
    trionCost: TRIGGER_STATS.meteora.trionCost,
    cooldownTicks: TRIGGER_STATS.meteora.cooldownTicks,
    deployDelayTicks: 4,
    speed: 1.45,
    maxLifetimeTicks: 48,
    damage: TRIGGER_STATS.meteora.damage, // 直撃ダメージ
    blastDamage: TRIGGER_STATS.meteora.splashDamage, // 爆風ダメージ（バムスター装甲5貫通）
    blastRadius: 4.0,
    shieldBlastMultiplier: 1.35, // 爆風によるシールド削り補正
    hitRadius: 1.25,
    burstCount: TRIGGER_STATS.meteora.bulletCount, // 炸裂キューブ弾
  },
  COMPOSITE: {
    tomahawk: {
      trionCost: TRIGGER_STATS.tomahawk.trionCost,
      cooldownTicks: TRIGGER_STATS.tomahawk.cooldownTicks,
      deployDelayTicks: 6,
      durationTicks: 28,
      damage: TRIGGER_STATS.tomahawk.damage,
      blastDamage: TRIGGER_STATS.tomahawk.splashDamage,
      blastRadius: 4.5,
      shieldBlastMultiplier: 1.45,
      hitRadius: 1.4,
      burstCount: TRIGGER_STATS.tomahawk.bulletCount,
    },
    salamander: {
      trionCost: TRIGGER_STATS.salamander.trionCost,
      cooldownTicks: TRIGGER_STATS.salamander.cooldownTicks,
      deployDelayTicks: 6,
      speed: 1.3,
      maxLifetimeTicks: 60,
      damage: TRIGGER_STATS.salamander.damage,
      blastDamage: TRIGGER_STATS.salamander.splashDamage,
      blastRadius: 4.0,
      shieldBlastMultiplier: 1.4,
      hitRadius: 1.35,
      homingRange: 30,
      turnRate: 0.2,
      burstCount: TRIGGER_STATS.salamander.bulletCount,
    },
    gimlet: {
      trionCost: TRIGGER_STATS.gimlet.trionCost,
      cooldownTicks: TRIGGER_STATS.gimlet.cooldownTicks,
      deployDelayTicks: 6,
      speed: 2.3,
      maxLifetimeTicks: 42,
      damage: TRIGGER_STATS.gimlet.damage, // ラービット装甲(15)を単発貫通
      hitRadius: 1.15,
      burstCount: TRIGGER_STATS.gimlet.bulletCount,
      shieldPierceBonus: 1.6,
    },
  },
  GRASSHOPPER: {
    selfJumpCost: 20,
    padPlaceCost: 25,
    cooldownTicks: 15,
    horizontalBoost: 2.1,
    verticalBoost: 1.05,
    padDurationTicks: 160, // 8秒間残存
    padTriggerRadius: 1.6,
    maxPadsPerPlayer: 3,
    fallProtectMaxTicks: 140, // 最大7秒間の落下保護ウィンドウ
    fallProtectGraceTicks: 4, // 跳躍直後の離陸猶予（着地即解除防止）
    slowFallTriggerVelY: -0.15, // 下降フェーズ判定しきい値
    slowFallRefreshTicks: 8, // 下降中の低速落下リフレッシュ時間
  },
  BAGWORM: {
    activateCost: 10,
    drainPerSecond: 6,
    cooldownTicks: 10,
  },
  CHAMELEON: {
    activateCost: 15,
    drainPerSecond: 10, // 完全透明化のためバッグワームより高消費
    cooldownTicks: 10,
  },
  STARMAKER: {
    trionCost: TRIGGER_STATS.starmaker.trionCost,
    cooldownTicks: TRIGGER_STATS.starmaker.cooldownTicks,
    speed: 2.0,
    maxLifetimeTicks: 45,
    damage: TRIGGER_STATS.starmaker.damage,
    hitRadius: 1.3,
    markDurationTicks: 240, // 12秒間マーキング維持（ステルス看破）
  },
  SPIDER: {
    trionCost: 22,
    cooldownTicks: 18,
    deployRange: 8,
    maxAnchorsPerPlayer: 4,
    durationTicks: 300, // 15秒間持続
    triggerRadius: 2.0,
    maxWireDistance: 16,
    maxClusterRadius: 20,
    slownessTicks: 60, // 3秒間 Slowness II
    slownessAmplifier: 1,
  },
  LEAD_BULLET: {
    trionCost: TRIGGER_STATS.lead_bullet.trionCost,
    cooldownTicks: TRIGGER_STATS.lead_bullet.cooldownTicks,
    speed: 1.55,
    maxLifetimeTicks: 50,
    damage: TRIGGER_STATS.lead_bullet.damage, // 威力は極小だがシールドと装甲を無視して重りを付与
    hitRadius: 1.25,
    weightDurationTicks: 100, // 5.0秒間の重い鈍足
    slownessAmplifier: 2, // Slowness III
  },
  DUMMY_BEACON: {
    trionCost: 24,
    cooldownTicks: 24,
    durationTicks: 240, // 12秒間偽装反応を維持
    maxBeaconsPerPlayer: 2,
    deployDistance: 8,
    decoyAttractRange: 16,
    decoyHealth: 40,
  },
  LIGHTNING: {
    trionCost: TRIGGER_STATS.lightning.trionCost,
    cooldownTicks: TRIGGER_STATS.lightning.cooldownTicks,
    range: 110,
    damage: TRIGGER_STATS.lightning.damage,
    zoomSlownessAmplifier: 0, // スコープ展開時も移動速度を維持
    scopeFov: 36,
  },
  EGRET: {
    trionCost: TRIGGER_STATS.egret.trionCost,
    cooldownTicks: TRIGGER_STATS.egret.cooldownTicks,
    range: 96,
    damage: TRIGGER_STATS.egret.damage,
    zoomSlownessAmplifier: 1,
    scopeFov: 28,
  },
  IBIS: {
    trionCost: TRIGGER_STATS.ibis.trionCost,
    cooldownTicks: TRIGGER_STATS.ibis.cooldownTicks,
    range: 84,
    damage: TRIGGER_STATS.ibis.damage,
    shieldPierceBonus: 1.6,
    zoomSlownessAmplifier: 2,
    scopeFov: 20,
  },
} as const;

export const INPUT_CONFIG = {
  LONG_PRESS_TICKS: 8, // 0.4秒以上の長押しでバイパー軌道切替（スマホ対応）
} as const;

export interface TriggerCatalogEntry {
  id: TriggerItemId;
  label: string;
  code: string;
  category: string;
  slot: "main" | "sub";
  icon: string;
}

export const TRIGGER_CATALOG: ReadonlyArray<TriggerCatalogEntry> = [
  {
    id: ITEM_IDS.KOGETSU,
    label: "弧月（旋空）",
    code: "KOGETSU",
    category: "ATTACKER",
    slot: "main",
    icon: "textures/items/wt_kogetsu",
  },
  {
    id: ITEM_IDS.SCORPION,
    label: "スコーピオン",
    code: "SCORPION",
    category: "ATTACKER",
    slot: "main",
    icon: "textures/items/wt_scorpion",
  },
  {
    id: ITEM_IDS.RAYGUST,
    label: "レイガスト",
    code: "RAYGUST",
    category: "ATTACKER",
    slot: "main",
    icon: "textures/items/wt_raygust",
  },
  {
    id: ITEM_IDS.ASTEROID,
    label: "アステロイド",
    code: "ASTEROID",
    category: "SHOOTER",
    slot: "main",
    icon: "textures/items/wt_asteroid",
  },
  {
    id: ITEM_IDS.HOUND,
    label: "ハウンド",
    code: "HOUND",
    category: "SHOOTER",
    slot: "main",
    icon: "textures/items/wt_hound",
  },
  {
    id: ITEM_IDS.VIPER,
    label: "バイパー",
    code: "VIPER",
    category: "SHOOTER",
    slot: "main",
    icon: "textures/items/wt_viper",
  },
  {
    id: ITEM_IDS.METEORA,
    label: "メテオラ",
    code: "METEORA",
    category: "SHOOTER",
    slot: "main",
    icon: "textures/items/wt_meteora",
  },
  {
    id: ITEM_IDS.LIGHTNING,
    label: "ライトニング",
    code: "LIGHTNING",
    category: "SNIPER",
    slot: "main",
    icon: "textures/items/wt_lightning",
  },
  {
    id: ITEM_IDS.EGRET,
    label: "イーグレット",
    code: "EGRET",
    category: "SNIPER",
    slot: "main",
    icon: "textures/items/wt_egret",
  },
  {
    id: ITEM_IDS.IBIS,
    label: "アイビス",
    code: "IBIS",
    category: "HEAVY SNIPER",
    slot: "main",
    icon: "textures/items/wt_ibis",
  },
  {
    id: ITEM_IDS.SHIELD,
    label: "シールド",
    code: "SHIELD",
    category: "DEFENSE",
    slot: "sub",
    icon: "textures/items/wt_shield",
  },
  {
    id: ITEM_IDS.ESCUDO,
    label: "エスクード",
    code: "ESCUDO",
    category: "DEFENSE",
    slot: "sub",
    icon: "textures/items/wt_escudo",
  },
  {
    id: ITEM_IDS.GRASSHOPPER,
    label: "グラスホッパー",
    code: "HOPPER",
    category: "OPTION",
    slot: "sub",
    icon: "textures/items/wt_grasshopper",
  },
  {
    id: ITEM_IDS.BAGWORM,
    label: "バッグワーム",
    code: "BAGWORM",
    category: "STEALTH",
    slot: "sub",
    icon: "textures/items/wt_bagworm",
  },
  {
    id: ITEM_IDS.CHAMELEON,
    label: "カメレオン",
    code: "CHAMELEON",
    category: "STEALTH",
    slot: "sub",
    icon: "textures/items/wt_chameleon",
  },
  {
    id: ITEM_IDS.STARMAKER,
    label: "スタアメーカー",
    code: "STARMAKER",
    category: "OPTION",
    slot: "sub",
    icon: "textures/items/wt_starmaker",
  },
  {
    id: ITEM_IDS.SPIDER,
    label: "スパイダー",
    code: "SPIDER",
    category: "OPTION",
    slot: "sub",
    icon: "textures/items/wt_spider",
  },
  {
    id: ITEM_IDS.LEAD_BULLET,
    label: "レッドバレット",
    code: "LEAD BULLET",
    category: "OPTION",
    slot: "sub",
    icon: "textures/items/wt_lead_bullet",
  },
  {
    id: ITEM_IDS.DUMMY_BEACON,
    label: "ダミービーコン",
    code: "DUMMY BEACON",
    category: "OPTION",
    slot: "sub",
    icon: "textures/items/wt_dummy_beacon",
  },
];

export function findTriggerMeta(itemId: string): TriggerCatalogEntry | undefined {
  return TRIGGER_CATALOG.find((t) => t.id === itemId);
}

export interface LoadoutPresetDef {
  id: string;
  label: string;
  description: string;
  icon: string;
  mainTriggers: TriggerItemId[];
  subTriggers: TriggerItemId[];
}

export const LOADOUT_PRESETS: ReadonlyArray<LoadoutPresetDef> = [
  {
    id: "tamakoma2",
    label: "玉狛第2・万能アタッカー型",
    description: "弧月＋スコーピオン＋メテオラ／盾・跳躍・隠密",
    icon: "textures/ui/wt_ui_trigger_on",
    mainTriggers: [
      ITEM_IDS.KOGETSU,
      ITEM_IDS.SCORPION,
      ITEM_IDS.ASTEROID,
      ITEM_IDS.METEORA,
    ],
    subTriggers: [ITEM_IDS.SHIELD, ITEM_IDS.GRASSHOPPER, ITEM_IDS.BAGWORM],
  },
  {
    id: "high_mobility",
    label: "高機動アタッカー特化型",
    description: "スコーピオン＋弧月＋レイガスト／グラスホッパー＋カメレオン",
    icon: "textures/items/wt_scorpion",
    mainTriggers: [
      ITEM_IDS.SCORPION,
      ITEM_IDS.KOGETSU,
      ITEM_IDS.RAYGUST,
      ITEM_IDS.ASTEROID,
    ],
    subTriggers: [ITEM_IDS.GRASSHOPPER, ITEM_IDS.CHAMELEON, ITEM_IDS.SHIELD],
  },
  {
    id: "composite_shooter",
    label: "合成弾フルシューター型",
    description: "トマホーク・サラマンダー・ギムレット全対応＋エスクード",
    icon: "textures/items/wt_meteora",
    mainTriggers: [
      ITEM_IDS.METEORA,
      ITEM_IDS.VIPER,
      ITEM_IDS.ASTEROID,
      ITEM_IDS.HOUND,
    ],
    subTriggers: [ITEM_IDS.ESCUDO, ITEM_IDS.SHIELD, ITEM_IDS.BAGWORM],
  },
  {
    id: "sniper_recon",
    label: "隠密・長距離スナイパー型",
    description: "ライトニング・イーグレット・アイビス3銃＋バッグワーム",
    icon: "textures/items/wt_ibis",
    mainTriggers: [
      ITEM_IDS.LIGHTNING,
      ITEM_IDS.EGRET,
      ITEM_IDS.IBIS,
      ITEM_IDS.ASTEROID,
    ],
    subTriggers: [ITEM_IDS.BAGWORM, ITEM_IDS.SHIELD, ITEM_IDS.GRASSHOPPER],
  },
  {
    id: "trapper_support",
    label: "支援・ワイヤー陣地特化型",
    description: "スパイダー・鉛弾・ダミービーコンで拠点制圧＆味方援護",
    icon: "textures/items/wt_spider",
    mainTriggers: [
      ITEM_IDS.KOGETSU,
      ITEM_IDS.ASTEROID,
      ITEM_IDS.HOUND,
      ITEM_IDS.METEORA,
    ],
    subTriggers: [
      ITEM_IDS.SPIDER,
      ITEM_IDS.LEAD_BULLET,
      ITEM_IDS.DUMMY_BEACON,
    ],
  },
  {
    id: "shield_vanguard",
    label: "重装・前線突破型",
    description: "レイガスト盾形態＋シールド＆エスクード＋跳躍の鉄壁突撃",
    icon: "textures/items/wt_raygust",
    mainTriggers: [
      ITEM_IDS.RAYGUST,
      ITEM_IDS.KOGETSU,
      ITEM_IDS.SCORPION,
      ITEM_IDS.METEORA,
    ],
    subTriggers: [ITEM_IDS.SHIELD, ITEM_IDS.ESCUDO, ITEM_IDS.GRASSHOPPER],
  },
];
