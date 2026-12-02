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

export interface CombatVec3 {
  x: number;
  y: number;
  z: number;
}

/**
 * 爆発弾（メテオラ／トマホーク／サラマンダー）のシールド判定用・飛来元座標を算出する。
 * 直撃または被弾者の水平近傍（0.5m未満）で炸裂した場合は弾頭位置ではなく
 * 弾丸進行方向の逆向きに 2.0m 戻した仮想飛来元を返し、正面直撃で真上ベクトル (dot≈0) に化けるのを防ぐ。
 */
export function computeExplosionIncomingOrigin(
  blastCenter: CombatVec3,
  defenderPos: CombatVec3,
  bulletVelocity: CombatVec3,
  isDirectHit: boolean
): CombatVec3 {
  const dx = blastCenter.x - defenderPos.x;
  const dz = blastCenter.z - defenderPos.z;
  const horizDistSq = dx * dx + dz * dz;
  if (isDirectHit || horizDistSq < 0.25) {
    const velLen = Math.hypot(
      bulletVelocity.x,
      bulletVelocity.y,
      bulletVelocity.z
    );
    if (velLen > 1e-6) {
      const inv = 2.0 / velLen;
      return {
        x: defenderPos.x - bulletVelocity.x * inv,
        y: defenderPos.y + 1.0 - bulletVelocity.y * inv,
        z: defenderPos.z - bulletVelocity.z * inv,
      };
    }
  }
  return { x: blastCenter.x, y: blastCenter.y, z: blastCenter.z };
}

/**
 * 防御側視線方向と飛来元方向の内積（cosθ）を算出する
 */
export function computeShieldAlignment(
  viewDir: CombatVec3,
  defenderTorsoPos: CombatVec3,
  sourcePos: CombatVec3
): number {
  const vLen = Math.hypot(viewDir.x, viewDir.y, viewDir.z);
  const sx = sourcePos.x - defenderTorsoPos.x;
  const sy = sourcePos.y - defenderTorsoPos.y;
  const sz = sourcePos.z - defenderTorsoPos.z;
  const sLen = Math.hypot(sx, sy, sz);
  if (vLen < 1e-6 || sLen < 1e-6) return -1;
  return (
    (viewDir.x * sx + viewDir.y * sy + viewDir.z * sz) / (vLen * sLen)
  );
}

export type SlownessSourceKey =
  | "cube"
  | "lead_bullet"
  | "spider"
  | "sniper_zoom";

export interface SlownessSourceEntry {
  source: SlownessSourceKey;
  amplifier: number;
  expiresAtTick: number;
  showParticles: boolean;
}

/**
 * 複数の鈍足ソースから現在有効な最優先（最大強度・同率なら最長残存時間）を1件解決する
 */
export function resolveStrongestSlowness(
  entries: ReadonlyArray<SlownessSourceEntry>,
  currentTick: number
): { amplifier: number; durationTicks: number; showParticles: boolean } | null {
  let best: SlownessSourceEntry | null = null;
  for (const entry of entries) {
    if (entry.expiresAtTick <= currentTick) continue;
    if (
      !best ||
      entry.amplifier > best.amplifier ||
      (entry.amplifier === best.amplifier &&
        entry.expiresAtTick > best.expiresAtTick)
    ) {
      best = entry;
    }
  }
  if (!best) return null;
  return {
    amplifier: best.amplifier,
    durationTicks: Math.max(1, best.expiresAtTick - currentTick),
    showParticles: best.showParticles,
  };
}
