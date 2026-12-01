export interface CombatCalcInput {
  rawDamage: number;
  baseArmor: number;
  armorPen?: number;
  armorShred?: number;
  ignoreArmor?: boolean;
  isMarked: boolean;
  activeShred: number;
  hasAmbush: boolean;
  enemyDamageMultiplier?: number;
  starmakerArmorReduction?: number;
  starmakerDamageMultiplier?: number;
  ambushDamageMultiplier?: number;
  ambushArmorPen?: number;
  maxArmorShred?: number;
}

export interface CombatCalcResult {
  penetrated: boolean;
  effectiveArmor: number;
  penetrationPower: number;
  finalDamage: number;
  nextShredAmount: number;
  shredAdded: number;
  ambushApplied: boolean;
}

/**
 * ターゲットの実効装甲値を算出する（スタアメーカー弱点露出・累積装甲削り反映）
 */
export function computeEffectiveArmor(
  baseArmor: number,
  isMarked: boolean,
  activeShred: number,
  starmakerArmorReduction = 5
): number {
  return Math.max(0, baseArmor - (isMarked ? starmakerArmorReduction : 0) - activeShred);
}

/**
 * 装甲貫通判定・弱点倍率・奇襲ボーナス・装甲削り・敵HP倍率の純粋計算を行う。
 * 敵ダメージ倍率（enemyDamageMultiplier）は必ず貫通判定を通過した後の最終ダメージへ適用する。
 */
export function resolveCombatCalculation(input: CombatCalcInput): CombatCalcResult {
  const starmakerArmorReduction = input.starmakerArmorReduction ?? 5;
  const starmakerDamageMultiplier = input.starmakerDamageMultiplier ?? 1.25;
  const ambushDamageMultiplier = input.ambushDamageMultiplier ?? 1.4;
  const ambushArmorPen = input.ambushArmorPen ?? 5;
  const maxArmorShred = input.maxArmorShred ?? 6;
  const enemyDamageMultiplier = input.enemyDamageMultiplier ?? 1.0;

  let damage = input.rawDamage;
  let armorPen = input.armorPen ?? 0;
  const ambushApplied = input.hasAmbush;

  if (ambushApplied) {
    damage = Math.round(damage * ambushDamageMultiplier);
    armorPen += ambushArmorPen;
  }

  const effectiveArmor = computeEffectiveArmor(
    input.baseArmor,
    input.isMarked,
    input.activeShred,
    starmakerArmorReduction
  );
  if (input.isMarked) {
    damage = Math.round(damage * starmakerDamageMultiplier);
  }

  const penetrationPower = input.rawDamage + armorPen;
  const penetrated = Boolean(input.ignoreArmor) || penetrationPower >= effectiveArmor;

  const rawShred = input.armorShred ?? 0;
  const shredAdded =
    rawShred > 0 ? (penetrated ? rawShred : Math.ceil(rawShred / 2)) : 0;
  const nextShredAmount = Math.min(maxArmorShred, input.activeShred + shredAdded);

  const finalDamage = penetrated
    ? Math.max(1, Math.round(damage * enemyDamageMultiplier))
    : 0;

  return {
    penetrated,
    effectiveArmor,
    penetrationPower,
    finalDamage,
    nextShredAmount,
    shredAdded,
    ambushApplied,
  };
}
