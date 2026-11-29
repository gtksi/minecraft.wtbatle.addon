import { system, world } from "@minecraft/server";
import {
  type BattleEvaluation,
  type BattleMode,
  evaluateBattle,
} from "../utils/BattleRank";

interface ActiveBattleSession {
  mode: BattleMode;
  missionLabel: string;
  startTick: number;
  kills: number;
  trionSpent: number;
  bailouts: number;
}

const MAX_RESULT_HISTORY = 5;

/**
 * ネイバー防衛戦・黒トリガーボス戦の戦績集計とリザルト履歴管理
 */
export class BattleStatsTracker {
  private static readonly sessions = new Map<BattleMode, ActiveBattleSession>();
  private static readonly recentResults: BattleEvaluation[] = [];

  static hasActiveSession(mode: BattleMode): boolean {
    return this.sessions.has(mode);
  }

  static beginSession(
    mode: BattleMode,
    missionLabel: string,
    currentTick = system.currentTick
  ): void {
    this.sessions.set(mode, {
      mode,
      missionLabel,
      startTick: currentTick,
      kills: 0,
      trionSpent: 0,
      bailouts: 0,
    });
  }

  static recordTrionSpent(amount: number): void {
    if (amount <= 0) return;
    for (const session of this.sessions.values()) {
      session.trionSpent += Math.round(amount);
    }
  }

  static recordKill(mode: BattleMode): void {
    const session = this.sessions.get(mode);
    if (!session) return;
    session.kills += 1;
  }

  static recordBailout(): void {
    for (const session of this.sessions.values()) {
      session.bailouts += 1;
    }
  }

  static finishSession(
    mode: BattleMode,
    cleared: boolean,
    currentTick = system.currentTick
  ): BattleEvaluation | null {
    const session = this.sessions.get(mode);
    if (!session) return null;
    this.sessions.delete(mode);

    const elapsedSeconds = Math.max(
      0,
      Math.round(((currentTick - session.startTick) / 20) * 10) / 10
    );

    const evaluation = evaluateBattle({
      mode: session.mode,
      missionLabel: session.missionLabel,
      cleared,
      elapsedSeconds,
      kills: session.kills,
      trionSpent: session.trionSpent,
      bailouts: session.bailouts,
    });

    this.recentResults.unshift(evaluation);
    if (this.recentResults.length > MAX_RESULT_HISTORY) {
      this.recentResults.length = MAX_RESULT_HISTORY;
    }

    const statusBadge = cleared ? "§aCLEAR" : "§cFAILED";
    world.sendMessage(
      [
        `§8[§b◆ BATTLE RESULT§8]§r ${evaluation.missionLabel} §8(${statusBadge}§8)`,
        `§7RANK: ${evaluation.gradeColor}§l${evaluation.grade} §r§7(${evaluation.borderRankTitle})  §7SCORE: §f${evaluation.score}`,
        `§7TIME: §f${evaluation.elapsedSeconds.toFixed(1)}s  §7|  KILLS: §f${evaluation.kills}  §7|  TRION: §f${evaluation.trionSpent}  §7|  BAILOUT: §f${evaluation.bailouts}`,
      ].join("\n")
    );

    return evaluation;
  }

  static cancelSession(mode: BattleMode): void {
    this.sessions.delete(mode);
  }

  static getRecentResults(): ReadonlyArray<BattleEvaluation> {
    return this.recentResults;
  }
}
