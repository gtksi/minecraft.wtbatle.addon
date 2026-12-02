export interface TriggerMetricInput {
  trionCost: number;
  cooldownTicks: number;
  damage: number;
  bulletCount?: number;
  armorPen?: number;
  splashDamage?: number;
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

export type ArmorBreakTier = "rabbit" | "ilgar" | "light";

export interface TriggerCodexEntry {
  name: string;
  role: string;
  stat: TriggerMetricInput;
}

/**
 * 1ヒット有効貫通値（単発威力＋装甲貫通加算）から対トリオン兵装甲ランクを判定する純粋関数
 */
export function getArmorBreakTier(
  effectiveHitDamage: number,
  ilgarThreshold = 8,
  rabbitThreshold = 15
): ArmorBreakTier {
  if (effectiveHitDamage >= rabbitThreshold) return "rabbit";
  if (effectiveHitDamage >= ilgarThreshold) return "ilgar";
  return "light";
}

/**
 * 暗背景ラベル用の装甲貫通バッジ文字列を返す純粋関数
 */
export function getArmorBreakBadge(
  effectiveHitDamage: number,
  ilgarThreshold = 8,
  rabbitThreshold = 15
): string {
  const tier = getArmorBreakTier(effectiveHitDamage, ilgarThreshold, rabbitThreshold);
  if (tier === "rabbit") return "§c[重装甲◎]";
  if (tier === "ilgar") return "§e[中装甲○]";
  return "§7[軽装甲]";
}

/**
 * トリガー戦術データ図鑑の1行サマリー文字列（威力・DPS・DPT・装甲バッジ）を生成する純粋関数
 */
export function formatTriggerCodexLine(
  entry: TriggerCodexEntry,
  ilgarThreshold = 8,
  rabbitThreshold = 15
): string {
  const m = computeTriggerMetrics(entry.stat);
  const count = entry.stat.bulletCount ?? 1;
  const effectiveHit = entry.stat.damage + (entry.stat.armorPen ?? 0);
  const badge = getArmorBreakBadge(effectiveHit, ilgarThreshold, rabbitThreshold);
  const hitPart =
    count > 1
      ? `${entry.stat.damage}×${count}=${m.totalDamage}`
      : `${m.totalDamage}`;
  const extraParts: string[] = [];
  if (entry.stat.armorPen && entry.stat.armorPen > 0) {
    extraParts.push(`貫通+${entry.stat.armorPen}`);
  }
  if (entry.stat.splashDamage && entry.stat.splashDamage > 0) {
    extraParts.push(`爆風${entry.stat.splashDamage}`);
  }
  const extraText = extraParts.length > 0 ? ` §8(${extraParts.join("/")})` : "";

  return [
    `§f■ §b${entry.name} ${badge}${extraText}`,
    `  §7威力:§f${hitPart}  §aDPS:§f${m.dps.toFixed(1)}  §eDPT:§f${m.dpt.toFixed(2)}  §7CD:${m.cooldownSeconds.toFixed(2)}s / TR:${entry.stat.trionCost}`,
    `  §8用途: ${entry.role}`,
  ].join("\n");
}
