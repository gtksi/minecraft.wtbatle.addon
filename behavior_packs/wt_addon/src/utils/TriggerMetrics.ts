export interface TriggerMetricInput {
  trionCost: number;
  cooldownTicks: number;
  damage: number;
  bulletCount?: number;
}

export interface TriggerMetricSummary {
  totalDamage: number;
  cooldownSeconds: number;
  dps: number;
  dpt: number;
  trionPerSecond: number;
}

/**
 * 単発〜バースト攻撃の合計直撃ダメージを算出する純粋関数
 */
export function computeTriggerTotalDamage(stat: TriggerMetricInput): number {
  const count = stat.bulletCount ?? 1;
  return stat.damage * count;
}

/**
 * クールダウン（ticks）基準の理論 DPS を算出する純粋関数
 */
export function computeTriggerDps(stat: TriggerMetricInput): number {
  const cooldownSeconds = stat.cooldownTicks / 20;
  if (cooldownSeconds <= 0) return 0;
  return computeTriggerTotalDamage(stat) / cooldownSeconds;
}

/**
 * トリオン効率（DPT = 総威力 ÷ 消費トリオン）を算出する純粋関数
 */
export function computeTriggerDpt(stat: TriggerMetricInput): number {
  if (stat.trionCost <= 0) return 0;
  return computeTriggerTotalDamage(stat) / stat.trionCost;
}

/**
 * トリガーの総合効率サマリー（総威力・CD秒・DPS・DPT・秒間消費）を算出する純粋関数
 */
export function computeTriggerMetrics(
  stat: TriggerMetricInput
): TriggerMetricSummary {
  const totalDamage = computeTriggerTotalDamage(stat);
  const cooldownSeconds = stat.cooldownTicks / 20;
  const dps = cooldownSeconds > 0 ? totalDamage / cooldownSeconds : 0;
  const dpt = stat.trionCost > 0 ? totalDamage / stat.trionCost : 0;
  const trionPerSecond =
    cooldownSeconds > 0 ? stat.trionCost / cooldownSeconds : 0;
  return {
    totalDamage,
    cooldownSeconds,
    dps,
    dpt,
    trionPerSecond,
  };
}
