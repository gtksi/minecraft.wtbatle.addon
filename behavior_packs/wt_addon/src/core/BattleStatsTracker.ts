import { system, world } from "@minecraft/server";
import { DYNAMIC_PROPERTIES } from "../config/constants";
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
  scoreMultiplier: number;
  participantIds?: Set<string>;
}

interface PersistedBattleHistory {
  recentResults: BattleEvaluation[];
  bestScores: Record<string, number>;
}

const MAX_RESULT_HISTORY = 5;

/**
 * ネイバー防衛戦・黒トリガーボス戦の戦績集計とワールド永続化リザルト履歴管理
 */
export class BattleStatsTracker {
  private static readonly sessions = new Map<BattleMode, ActiveBattleSession>();
  private static readonly recentResults: BattleEvaluation[] = [];
  private static readonly bestScores = new Map<string, number>();
  private static loaded = false;

  private static ensureLoaded(): void {
    if (this.loaded) return;
    this.loaded = true;
    try {
      const raw = world.getDynamicProperty(DYNAMIC_PROPERTIES.BATTLE_HISTORY);
      if (typeof raw !== "string") return;
      const parsed = JSON.parse(raw) as Partial<PersistedBattleHistory>;
      if (Array.isArray(parsed.recentResults)) {
        this.recentResults.splice(
          0,
          this.recentResults.length,
          ...parsed.recentResults.slice(0, MAX_RESULT_HISTORY)
        );
      }
      if (parsed.bestScores && typeof parsed.bestScores === "object") {
        for (const [k, v] of Object.entries(parsed.bestScores)) {
          if (typeof v === "number" && Number.isFinite(v)) {
            this.bestScores.set(k, v);
          }
        }
      }
    } catch {
      // 破損データ・World読込前は既定状態のまま継続
    }
  }

  private static save(): void {
    try {
      const payload: PersistedBattleHistory = {
        recentResults: this.recentResults.slice(0, MAX_RESULT_HISTORY),
        bestScores: Object.fromEntries(this.bestScores.entries()),
      };
      world.setDynamicProperty(
        DYNAMIC_PROPERTIES.BATTLE_HISTORY,
        JSON.stringify(payload)
      );
    } catch {
      // DynamicProperty容量超過や未ロード時は無視
    }
  }

  static hasActiveSession(mode: BattleMode): boolean {
    return this.sessions.has(mode);
  }

  static beginSession(
    mode: BattleMode,
    missionLabel: string,
    currentTick = system.currentTick,
    scoreMultiplier = 1,
    participantIds?: Iterable<string>
  ): void {
    this.ensureLoaded();
    this.sessions.set(mode, {
      mode,
      missionLabel,
      startTick: currentTick,
      kills: 0,
      trionSpent: 0,
      bailouts: 0,
      scoreMultiplier: Math.max(1, scoreMultiplier),
      participantIds: participantIds ? new Set(participantIds) : undefined,
    });
  }

  static addParticipant(mode: BattleMode, playerId: string): void {
    const session = this.sessions.get(mode);
    if (!session) return;
    if (!session.participantIds) {
      session.participantIds = new Set();
    }
    session.participantIds.add(playerId);
  }

  static updateMissionLabel(mode: BattleMode, missionLabel: string): void {
    const session = this.sessions.get(mode);
    if (!session) return;
    session.missionLabel = missionLabel;
  }

  static recordTrionSpent(amount: number, playerId?: string): void {
    if (amount <= 0) return;
    const rounded = Math.round(amount);
    for (const session of this.sessions.values()) {
      if (
        playerId &&
        session.participantIds &&
        session.participantIds.size > 0 &&
        !session.participantIds.has(playerId)
      ) {
        continue;
      }
      session.trionSpent += rounded;
    }
  }

  static recordKill(mode: BattleMode): void {
    const session = this.sessions.get(mode);
    if (!session) return;
    session.kills += 1;
  }

  static recordBailout(playerId?: string): void {
    for (const session of this.sessions.values()) {
      if (
        playerId &&
        session.participantIds &&
        session.participantIds.size > 0 &&
        !session.participantIds.has(playerId)
      ) {
        continue;
      }
      session.bailouts += 1;
    }
  }

  static finishSession(
    mode: BattleMode,
    cleared: boolean,
    currentTick = system.currentTick
  ): BattleEvaluation | null {
    this.ensureLoaded();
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
      scoreMultiplier: session.scoreMultiplier,
    });

    const prevBest = this.bestScores.get(evaluation.missionLabel) ?? 0;
    const isNewRecord = cleared && evaluation.score > prevBest;
    if (isNewRecord) {
      this.bestScores.set(evaluation.missionLabel, evaluation.score);
    }

    this.recentResults.unshift(evaluation);
    if (this.recentResults.length > MAX_RESULT_HISTORY) {
      this.recentResults.length = MAX_RESULT_HISTORY;
    }
    this.save();

    const statusBadge = cleared ? "§aCLEAR" : "§cFAILED";
    const recordBadge = isNewRecord ? "  §e★ NEW RECORD!" : "";
    world.sendMessage(
      [
        `§8[§b◆ BATTLE RESULT§8]§r ${evaluation.missionLabel} §8(${statusBadge}§8)`,
        `§7RANK: ${evaluation.gradeColor}§l${evaluation.grade} §r§7(${evaluation.borderRankTitle})  §7SCORE: §f${evaluation.score}${recordBadge}`,
        `§7TIME: §f${evaluation.elapsedSeconds.toFixed(1)}s  §7|  KILLS: §f${evaluation.kills}  §7|  TRION: §f${evaluation.trionSpent}  §7|  BAILOUT: §f${evaluation.bailouts}`,
      ].join("\n")
    );

    return evaluation;
  }

  static cancelSession(mode: BattleMode): void {
    this.sessions.delete(mode);
  }

  static getRecentResults(): ReadonlyArray<BattleEvaluation> {
    this.ensureLoaded();
    return this.recentResults;
  }

  static getBestScore(missionLabel: string): number | undefined {
    this.ensureLoaded();
    return this.bestScores.get(missionLabel);
  }
}
