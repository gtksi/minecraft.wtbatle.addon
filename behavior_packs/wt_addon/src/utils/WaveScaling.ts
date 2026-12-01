export interface ScalingProfile {
  mobCountMult: number;
  enemyHpMult: number;
  skillRateMult: number;
  initialStock: number;
  respawnSec: number;
}

const DEFAULT_FALLBACK_PROFILE: ScalingProfile = {
  mobCountMult: 1.0,
  enemyHpMult: 1.0,
  skillRateMult: 1.0,
  initialStock: 2,
  respawnSec: 10,
};

/**
 * 参加人数（1〜3人クランプ）に応じた PvE 3軸スケーリングプロファイルを返す
 */
export function getScalingProfile(
  participantCount: number,
  profiles: Record<number, ScalingProfile>
): ScalingProfile {
  const clamped = Math.min(3, Math.max(1, Math.floor(participantCount || 1)));
  return profiles[clamped] ?? profiles[1] ?? DEFAULT_FALLBACK_PROFILE;
}

/**
 * 雑魚枠のみを mobCountMult で増減させ、精鋭・大型枠（バムスター／イルガー／ラービット等）の数は据え置く
 */
export function expandWaveComposition(
  baseComposition: readonly string[],
  mobCountMult: number,
  scalableTypes: readonly string[]
): string[] {
  if (mobCountMult <= 1) {
    return [...baseComposition];
  }
  const scalableSet = new Set(scalableTypes);
  const counts = new Map<string, number>();
  for (const id of baseComposition) {
    if (scalableSet.has(id)) {
      counts.set(id, (counts.get(id) ?? 0) + 1);
    }
  }

  const emitted = new Set<string>();
  const result: string[] = [];
  for (const id of baseComposition) {
    if (!scalableSet.has(id)) {
      result.push(id);
      continue;
    }
    if (emitted.has(id)) continue;
    emitted.add(id);
    const scaled = Math.max(1, Math.round((counts.get(id) ?? 1) * mobCountMult));
    for (let i = 0; i < scaled; i++) {
      result.push(id);
    }
  }
  return result;
}

/**
 * 敵種別ごとのチーム全員トリオン還元量を返す
 */
export function getKillTrionReward(
  entityTypeId: string,
  rewardTable: Record<string, number>,
  fallbackReward = 10
): number {
  return rewardTable[entityTypeId] ?? fallbackReward;
}

/**
 * 全滅敗北判定：
 * - ソロ (totalParticipants <= 1): 生存0名かつ再出撃待機（ストック消費済み）も0名の瞬間に敗北
 * - 協力 (totalParticipants >= 2): 生存中の隊員が同時に0名になった瞬間に敗北
 */
export function shouldFailOnWipe(
  aliveCount: number,
  downedCount: number,
  totalParticipants: number
): boolean {
  if (totalParticipants <= 0) {
    return true;
  }
  if (totalParticipants >= 2) {
    return aliveCount === 0;
  }
  return aliveCount === 0 && downedCount === 0;
}

/**
 * 協力人数に応じた仮想HP倍率（ダメージ逆数）の適用可否を判定する。
 * 二重スケーリング防止のため、雑魚増援枠（SCALABLE_MOB_TYPES）と未管理の独立ボスは 1.0 倍に据え置く。
 */
export function resolveEnemyHpMultiplier(
  isSimRunning: boolean,
  isManagedBySim: boolean,
  entityTypeId: string,
  enemyHpMult: number,
  scalableMobTypes: readonly string[]
): number {
  if (!isSimRunning || !isManagedBySim || enemyHpMult <= 1) {
    return 1.0;
  }
  if (scalableMobTypes.includes(entityTypeId)) {
    return 1.0;
  }
  return 1 / enemyHpMult;
}
