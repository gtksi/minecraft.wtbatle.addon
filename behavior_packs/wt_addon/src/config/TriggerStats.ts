export interface TriggerAttackStat {
  trionCost: number;
  cooldownTicks: number;
  damage: number;
  bulletCount?: number;
  splashDamage?: number;
  armorPen?: number;
  armorShred?: number;
}

export type TriggerStatKey =
  | "kogetsu_senku"
  | "scorpion_blade"
  | "scorpion_mole"
  | "raygust_thruster"
  | "asteroid"
  | "hound"
  | "viper"
  | "meteora"
  | "tomahawk"
  | "salamander"
  | "gimlet"
  | "lightning"
  | "egret"
  | "ibis"
  | "starmaker"
  | "lead_bullet";

/**
 * 全16攻撃技の戦闘数値パラメータ一元管理テーブル（Single Source of Truth）。
 * `constants.ts` の `TRIGGER_BALANCE` はここからコスト・CD・威力・弾数・貫通を参照する。
 */
export const TRIGGER_STATS = {
  // アタッカー
  kogetsu_senku: {
    trionCost: 45,
    cooldownTicks: 30,
    damage: 10,
    armorPen: 6,
    armorShred: 2,
  },
  scorpion_blade: {
    trionCost: 18,
    cooldownTicks: 10,
    damage: 7,
  },
  scorpion_mole: {
    trionCost: 30,
    cooldownTicks: 24,
    damage: 11,
    armorPen: 5,
    armorShred: 2,
  },
  raygust_thruster: {
    trionCost: 35,
    cooldownTicks: 26,
    damage: 12,
    armorPen: 5,
    armorShred: 2,
  },

  // シューター
  asteroid: {
    trionCost: 20,
    cooldownTicks: 12,
    damage: 6,
    bulletCount: 3,
  },
  hound: {
    trionCost: 30,
    cooldownTicks: 20,
    damage: 5,
    bulletCount: 2,
  },
  viper: {
    trionCost: 35,
    cooldownTicks: 18,
    damage: 6,
    bulletCount: 3,
  },
  meteora: {
    trionCost: 40,
    cooldownTicks: 24,
    damage: 8,
    bulletCount: 2,
    splashDamage: 7,
  },

  // 合成弾
  tomahawk: {
    trionCost: 65,
    cooldownTicks: 38,
    damage: 14,
    bulletCount: 3,
    splashDamage: 10,
  },
  salamander: {
    trionCost: 60,
    cooldownTicks: 36,
    damage: 13,
    bulletCount: 2,
    splashDamage: 9,
  },
  gimlet: {
    trionCost: 58,
    cooldownTicks: 34,
    damage: 17,
    bulletCount: 3,
  },

  // スナイパー
  lightning: {
    trionCost: 28,
    cooldownTicks: 14,
    damage: 7,
  },
  egret: {
    trionCost: 55,
    cooldownTicks: 40,
    damage: 11,
  },
  ibis: {
    trionCost: 110,
    cooldownTicks: 80,
    damage: 20,
  },

  // サブ攻撃
  starmaker: {
    trionCost: 18,
    cooldownTicks: 16,
    damage: 3,
  },
  lead_bullet: {
    trionCost: 30,
    cooldownTicks: 24,
    damage: 2,
  },
} as const satisfies Record<TriggerStatKey, TriggerAttackStat>;
