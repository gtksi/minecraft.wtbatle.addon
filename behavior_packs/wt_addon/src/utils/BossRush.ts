export interface BossHudInfo {
  shortName: string;
  hpPercent: number;
  phase: number;
}

export interface BossRushProgress {
  active: boolean;
  round: number;
  totalRounds: number;
  intermissionSec: number;
}

/**
 * ボスの現在 HP と最大 HP から 0〜100 の整数割合を算出する純粋関数
 */
export function computeBossHpPercent(currentHp: number, maxHp: number): number {
  if (!Number.isFinite(currentHp) || !Number.isFinite(maxHp) || maxHp <= 0) {
    return 0;
  }
  const raw = Math.round((currentHp / maxHp) * 100);
  return Math.max(0, Math.min(100, raw));
}

/**
 * HUD 1行目向けの黒トリガーボス／ボスラッシュステータス文字列を生成する純粋関数
 */
export function formatBossHudTag(
  boss: BossHudInfo | null,
  rush?: BossRushProgress
): string | null {
  if (rush?.active) {
    if (rush.intermissionSec > 0 && !boss) {
      return `§5[RUSH ${rush.round}/${rush.totalRounds} NEXT ${rush.intermissionSec}s]`;
    }
    if (boss) {
      return `§5[RUSH ${rush.round}/${rush.totalRounds} ${boss.shortName} ${boss.hpPercent}% P${boss.phase}]`;
    }
    return `§5[RUSH ${rush.round}/${rush.totalRounds}]`;
  }

  if (!boss) return null;
  return `§5[${boss.shortName} ${boss.hpPercent}% P${boss.phase}]`;
}

/**
 * ボスラッシュ撃破後の次ラウンド遷移または完走判定を行う純粋関数
 */
export function getNextBossRushRound(
  currentIndex: number,
  sequenceLength: number
): { finished: boolean; nextIndex: number } {
  if (sequenceLength <= 0 || currentIndex < 0) {
    return { finished: true, nextIndex: 0 };
  }
  const nextIndex = currentIndex + 1;
  if (nextIndex >= sequenceLength) {
    return { finished: true, nextIndex: sequenceLength - 1 };
  }
  return { finished: false, nextIndex };
}
