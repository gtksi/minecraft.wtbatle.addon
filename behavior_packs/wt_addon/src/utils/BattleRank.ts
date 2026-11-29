export type BattleRankGrade = "S" | "A" | "B" | "C";
export type BattleMode = "neighbor_sim" | "boss";

export interface BattleMetrics {
  mode: BattleMode;
  missionLabel: string;
  cleared: boolean;
  elapsedSeconds: number;
  kills: number;
  trionSpent: number;
  bailouts: number;
  scoreMultiplier?: number;
}

export interface BattleEvaluation extends BattleMetrics {
  score: number;
  grade: BattleRankGrade;
  gradeColor: string;
  borderRankTitle: string;
}

/**
 * 戦闘終了時の戦績スコアとボーダー隊員評価ランク（S/A/B/C）を算出する純粋関数
 */
export function evaluateBattle(metrics: BattleMetrics): BattleEvaluation {
  const base = metrics.cleared ? 500 : 150;
  const killPoints =
    metrics.mode === "boss" ? metrics.kills * 300 : metrics.kills * 60;
  const timeBonus = metrics.cleared
    ? Math.max(0, 300 - Math.floor(Math.max(0, metrics.elapsedSeconds) * 1.5))
    : 0;
  const trionBonus = Math.max(
    0,
    200 - Math.floor(Math.max(0, metrics.trionSpent) / 15)
  );
  const bailoutPenalty = Math.max(0, metrics.bailouts) * 220;

  const rawScore = Math.max(
    0,
    base + killPoints + timeBonus + trionBonus - bailoutPenalty
  );
  const mult = metrics.cleared ? Math.max(1, metrics.scoreMultiplier ?? 1) : 1;
  const score = Math.round(rawScore * mult);

  let grade: BattleRankGrade = "C";
  let gradeColor = "§7";
  let borderRankTitle = "C級訓練生相当 (TRAINEE)";

  if (metrics.cleared) {
    if (score >= 900 && metrics.bailouts === 0) {
      grade = "S";
      gradeColor = "§e";
      borderRankTitle = "A級上位相当 (ELITE)";
    } else if (score >= 680) {
      grade = "A";
      gradeColor = "§b";
      borderRankTitle = "A級隊員相当 (ACE)";
    } else if (score >= 450) {
      grade = "B";
      gradeColor = "§a";
      borderRankTitle = "B級中堅相当 (STANDARD)";
    }
  }

  return {
    ...metrics,
    score,
    grade,
    gradeColor,
    borderRankTitle,
  };
}
