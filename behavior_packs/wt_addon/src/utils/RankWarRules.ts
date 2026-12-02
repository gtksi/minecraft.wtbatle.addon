export type RankWarMode = "solo" | "team";
export type RankWarTeam = "RED" | "BLUE" | "SOLO";

export interface RankWarParticipant {
  playerId: string;
  name: string;
  team: RankWarTeam;
  kills: number;
  alive: boolean;
}

export interface RankWarStanding extends RankWarParticipant {
  survivalBonus: number;
  points: number;
}

export interface RankWarTeamStanding {
  team: "RED" | "BLUE";
  kills: number;
  aliveCount: number;
  survivalBonus: number;
  points: number;
}

export interface RankWarLiveSummary {
  mode: RankWarMode;
  remainingSeconds: number;
  aliveCount: number;
  totalCount: number;
  redKills: number;
  redAlive: number;
  blueKills: number;
  blueAlive: number;
  topSoloKills: number;
  targetScore: number;
}

export function computeRankWarLiveSummary(
  mode: RankWarMode,
  participants: ReadonlyArray<RankWarParticipant>,
  remainingSeconds: number,
  targetScore = 0
): RankWarLiveSummary {
  let aliveCount = 0;
  let redKills = 0;
  let redAlive = 0;
  let blueKills = 0;
  let blueAlive = 0;
  let topSoloKills = 0;

  for (const p of participants) {
    if (p.alive) aliveCount++;
    if (p.team === "RED") {
      redKills += p.kills;
      if (p.alive) redAlive++;
    } else if (p.team === "BLUE") {
      blueKills += p.kills;
      if (p.alive) blueAlive++;
    } else if (p.kills > topSoloKills) {
      topSoloKills = p.kills;
    }
  }

  return {
    mode,
    remainingSeconds: Math.max(0, Math.floor(remainingSeconds)),
    aliveCount,
    totalCount: participants.length,
    redKills,
    redAlive,
    blueKills,
    blueAlive,
    topSoloKills,
    targetScore: Math.max(0, Math.floor(targetScore)),
  };
}

export function formatRankWarGlobalHudTag(summary: RankWarLiveSummary): string {
  if (summary.mode === "team") {
    if (summary.targetScore > 0) {
      return `§e[RW ${summary.remainingSeconds}s §cR:${summary.redKills} §7v §9B:${summary.blueKills} §f/${summary.targetScore}§e]`;
    }
    return `§e[RW ${summary.remainingSeconds}s §cR:${summary.redKills}(${summary.redAlive}) §7v §9B:${summary.blueKills}(${summary.blueAlive})§e]`;
  }
  return `§e[RW ${summary.remainingSeconds}s ALIVE:${summary.aliveCount}/${summary.totalCount} TOP:${summary.topSoloKills}]`;
}

export function findTargetScoreWinner(
  mode: RankWarMode,
  participants: ReadonlyArray<RankWarParticipant>,
  targetScore: number
): { reached: boolean; winnerLabel: string } {
  if (targetScore <= 0) {
    return { reached: false, winnerLabel: "" };
  }
  if (mode === "team") {
    let redKills = 0;
    let blueKills = 0;
    for (const p of participants) {
      if (p.team === "RED") redKills += p.kills;
      else if (p.team === "BLUE") blueKills += p.kills;
    }
    if (redKills >= targetScore) {
      return { reached: true, winnerLabel: "§cRED SQUAD§f" };
    }
    if (blueKills >= targetScore) {
      return { reached: true, winnerLabel: "§9BLUE SQUAD§f" };
    }
    return { reached: false, winnerLabel: "" };
  }
  for (const p of participants) {
    if (p.kills >= targetScore) {
      return { reached: true, winnerLabel: p.name };
    }
  }
  return { reached: false, winnerLabel: "" };
}

/**
 * B級ランク戦の個人順位表（撃破点1＋生存点2）を算出する純粋関数
 */
export function computeRankWarStandings(
  participants: ReadonlyArray<RankWarParticipant>,
  survivalPoints = 2
): RankWarStanding[] {
  const list: RankWarStanding[] = participants.map((p) => {
    const survivalBonus = p.alive ? survivalPoints : 0;
    return {
      ...p,
      survivalBonus,
      points: p.kills + survivalBonus,
    };
  });

  list.sort((a, b) => {
    if (b.points !== a.points) return b.points - a.points;
    if (b.kills !== a.kills) return b.kills - a.kills;
    if (a.alive !== b.alive) return a.alive ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
  return list;
}

/**
 * チーム戦時の部隊別スコア（各隊員の撃破点合計＋部隊生存ボーナス2点）を算出する純粋関数
 */
export function computeTeamStandings(
  participants: ReadonlyArray<RankWarParticipant>,
  teamSurvivalBonus = 2
): RankWarTeamStanding[] {
  const teams: Array<"RED" | "BLUE"> = ["RED", "BLUE"];
  const standings = teams.map((team) => {
    const members = participants.filter((p) => p.team === team);
    const kills = members.reduce((sum, m) => sum + m.kills, 0);
    const aliveCount = members.filter((m) => m.alive).length;
    const survivalBonus = aliveCount > 0 ? teamSurvivalBonus : 0;
    return {
      team,
      kills,
      aliveCount,
      survivalBonus,
      points: kills + survivalBonus,
    };
  });

  standings.sort((a, b) => {
    if (b.points !== a.points) return b.points - a.points;
    if (b.kills !== a.kills) return b.kills - a.kills;
    return b.aliveCount - a.aliveCount;
  });
  return standings;
}

/**
 * チーム戦が完全同点（引き分け / DRAW）かを判定する純粋関数
 */
export function isTeamStandingsDraw(
  standings: ReadonlyArray<RankWarTeamStanding>
): boolean {
  if (standings.length < 2) return false;
  const first = standings[0];
  const second = standings[1];
  return (
    first.points === second.points &&
    first.kills === second.kills &&
    first.aliveCount === second.aliveCount
  );
}

/**
 * 個人戦順位表の同点同順位（1-based）を算出する純粋関数
 */
export function getSoloStandingRank(
  standings: ReadonlyArray<RankWarStanding>,
  index: number
): number {
  let rank = 1;
  for (let i = 1; i <= index && i < standings.length; i++) {
    const prev = standings[i - 1];
    const curr = standings[i];
    if (
      prev.points !== curr.points ||
      prev.kills !== curr.kills ||
      prev.alive !== curr.alive
    ) {
      rank = i + 1;
    }
  }
  return rank;
}
