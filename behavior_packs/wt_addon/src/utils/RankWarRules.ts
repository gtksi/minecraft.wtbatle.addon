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
