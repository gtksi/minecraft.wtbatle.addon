import {
  Entity,
  EntityComponentTypes,
  EntityHealthComponent,
  Player,
  system,
  world,
} from "@minecraft/server";
import { RANK_WAR_CONFIG } from "../config/constants";
import { BorderFx } from "../core/BorderFx";
import { TrionManager } from "../core/TrionManager";
import { StageBuilder } from "../stage/StageBuilder";
import { StageRepairManager } from "../stage/StageRepairManager";
import { BulletSystem } from "../triggers/BulletSystem";
import { DummyBeacon } from "../triggers/DummyBeacon";
import { Escudo } from "../triggers/Escudo";
import { Grasshopper } from "../triggers/Grasshopper";
import { Spider } from "../triggers/Spider";
import { Starmaker } from "../triggers/Starmaker";
import { TriggerManager } from "../triggers/TriggerManager";
import {
  computeRankWarLiveSummary,
  computeRankWarStandings,
  computeTeamStandings,
  findTargetScoreWinner,
  formatRankWarGlobalHudTag,
  getSoloStandingRank,
  isTeamStandingsDraw,
  type RankWarMode,
  type RankWarParticipant,
  type RankWarTeam,
} from "../utils/RankWarRules";

export type RankWarState = "idle" | "running";

export interface RankWarStatusSnapshot {
  state: RankWarState;
  mode: RankWarMode;
  remainingSeconds: number;
  aliveCount: number;
  totalCount: number;
  targetScore: number;
  redKills: number;
  redAlive: number;
  blueKills: number;
  blueAlive: number;
  liveHudTag: string | null;
}

interface RecentDamageRecord {
  attackerId: string;
  tick: number;
}

/**
 * 対人・マルチプレイ向け「B級ランク戦（個人／チームスコア戦）」進行管理
 */
export class RankWarManager {
  private static state: RankWarState = "idle";
  private static mode: RankWarMode = "solo";
  private static targetScore = 0;
  private static endsAtTick = 0;
  private static lastAnnouncedSec = -1;
  private static readonly participants = new Map<string, RankWarParticipant>();
  private static readonly lastAttackers = new Map<string, RecentDamageRecord>();
  private static readonly preStartHandlers: Array<() => void> = [];

  static registerPreStartHandler(handler: () => void): void {
    this.preStartHandlers.push(handler);
  }

  static getStatus(): RankWarStatusSnapshot {
    const remainingSeconds =
      this.state === "running"
        ? Math.max(0, Math.ceil((this.endsAtTick - system.currentTick) / 20))
        : 0;
    const summary = computeRankWarLiveSummary(
      this.mode,
      Array.from(this.participants.values()),
      remainingSeconds,
      this.targetScore
    );
    return {
      state: this.state,
      mode: this.mode,
      remainingSeconds: summary.remainingSeconds,
      aliveCount: summary.aliveCount,
      totalCount: summary.totalCount,
      targetScore: summary.targetScore,
      redKills: summary.redKills,
      redAlive: summary.redAlive,
      blueKills: summary.blueKills,
      blueAlive: summary.blueAlive,
      liveHudTag:
        this.state === "running" ? formatRankWarGlobalHudTag(summary) : null,
    };
  }

  static start(
    mode: RankWarMode,
    durationSeconds: number = RANK_WAR_CONFIG.DEFAULT_DURATION_SECONDS,
    starter?: Player,
    targetScore = 0
  ): void {
    if (StageBuilder.isBusy()) {
      world.sendMessage(
        "§e[STAGE] §f現在ステージ生成中のため、B級ランク戦を開始できません。"
      );
      return;
    }
    if (StageRepairManager.isBusy()) {
      world.sendMessage(
        "§e[STAGE] §f現在ステージ修復中のため、B級ランク戦を開始できません。"
      );
      return;
    }

    let players: Player[];
    if (starter && starter.isValid) {
      const dim = starter.dimension;
      const nearby = dim
        .getPlayers({
          location: starter.location,
          maxDistance: RANK_WAR_CONFIG.PARTICIPANT_JOIN_RADIUS,
        })
        .filter((p) => p.isValid);
      if (!nearby.some((p) => p.id === starter.id)) {
        nearby.push(starter);
      }
      players =
        nearby.length > 0 ? nearby : dim.getPlayers().filter((p) => p.isValid);
    } else {
      players = world.getAllPlayers().filter((p) => p.isValid);
    }
    if (players.length === 0) return;

    for (const handler of this.preStartHandlers) {
      handler();
    }

    BulletSystem.clearAllBullets();
    Escudo.clearAll(true);
    Spider.clearAll();
    Starmaker.clearAll();
    DummyBeacon.clearAll();
    Grasshopper.clearAll();

    this.state = "running";
    this.mode = mode;
    this.targetScore = Math.max(0, Math.floor(targetScore));
    const effectiveDuration = Math.max(
      RANK_WAR_CONFIG.MIN_DURATION_SECONDS,
      Math.floor(durationSeconds)
    );
    this.endsAtTick = system.currentTick + effectiveDuration * 20;
    this.lastAnnouncedSec = -1;
    this.participants.clear();
    this.lastAttackers.clear();

    players.forEach((p, idx) => {
      const team: RankWarTeam =
        mode === "team" ? (idx % 2 === 0 ? "RED" : "BLUE") : "SOLO";
      this.participants.set(p.id, {
        playerId: p.id,
        name: p.name,
        team,
        kills: 0,
        alive: true,
      });
      TriggerManager.resetCombatState(p);
      TrionManager.restoreFull(p);
      const healthComp = p.getComponent(EntityComponentTypes.Health) as
        | EntityHealthComponent
        | undefined;
      if (healthComp && healthComp.currentValue > 0) {
        healthComp.resetToMaxValue();
      }
      try {
        p.playSound("beacon.activate", { pitch: 1.4, volume: 0.85 });
      } catch {
        // 無視
      }
      if (mode === "team") {
        const teamColor = team === "RED" ? "§cRED SQUAD" : "§9BLUE SQUAD";
        p.sendMessage(`§8[§b◆ RANK WAR§8]§r あなたは ${teamColor} §rに配属されました。`);
      }
    });

    const modeLabel =
      this.targetScore > 0
        ? `ポイント先取チーム戦 (${this.targetScore}pt先取・HQ再出撃可)`
        : mode === "team"
          ? "チーム戦 (2部隊)"
          : "個人バトルロイヤル";
    world.sendMessage(
      `§b[B-RANK WAR] §fB級ランク戦（${modeLabel} / 制限時間 ${effectiveDuration}秒）を開始します！`
    );
  }

  static stop(announce = true, triggerRepair = true): void {
    if (this.state === "idle") return;
    this.state = "idle";
    this.targetScore = 0;
    this.participants.clear();
    this.lastAttackers.clear();
    BulletSystem.clearAllBullets();
    Escudo.clearAll(true);
    Spider.clearAll();
    Starmaker.clearAll();
    DummyBeacon.clearAll();
    Grasshopper.clearAll();
    if (announce) {
      world.sendMessage("§e[B-RANK WAR] §7B級ランク戦を中断しました。");
    }
    if (triggerRepair) {
      StageRepairManager.repairAfterMatch();
    }
  }

  static isActive(): boolean {
    return this.state === "running";
  }

  static isParticipantAlive(playerId: string): boolean {
    return this.state === "running" && Boolean(this.participants.get(playerId)?.alive);
  }

  static getPlayerHudTag(playerId: string): string | null {
    if (this.state !== "running") return null;
    const entry = this.participants.get(playerId);
    if (!entry) return "§7[SPEC]";
    const outSuffix = entry.alive ? "" : " OUT";
    if (this.mode === "team") {
      const teamPrefix = entry.team === "RED" ? "§c[RED" : "§9[BLUE";
      return `${teamPrefix} K:${entry.kills}${outSuffix}]`;
    }
    return `§e[K:${entry.kills}${outSuffix}]`;
  }

  static isSameTeam(playerIdA: string, playerIdB: string): boolean {
    if (this.state !== "running" || this.mode !== "team") return false;
    if (playerIdA === playerIdB) return false;
    const a = this.participants.get(playerIdA);
    const b = this.participants.get(playerIdB);
    return Boolean(a && b && a.alive && b.alive && a.team === b.team);
  }

  /**
   * ランク戦稼働中に対人PvPダメージ・妨害を遮断すべき相手かどうかを返す。
   * - チーム戦の同部隊生存者同士を遮断
   * - 途中参加プレイヤー（participants未登録）や既にベイルアウト済みの観戦者への/からの攻撃を遮断
   */
  static isPvpBlocked(attackerId: string, victim: Entity): boolean {
    if (!(victim instanceof Player)) return false;
    if (this.state !== "running") return false;
    if (attackerId === victim.id) return false;

    const attacker = this.participants.get(attackerId);
    const defender = this.participants.get(victim.id);
    if (!attacker || !defender || !attacker.alive || !defender.alive) {
      return true;
    }
    if (this.mode === "team" && attacker.team === defender.team) {
      return true;
    }
    return false;
  }

  static recordDamage(
    victimId: string,
    attackerId: string,
    currentTick = system.currentTick
  ): void {
    if (this.state !== "running") return;
    if (victimId === attackerId) return;
    const victim = this.participants.get(victimId);
    const attacker = this.participants.get(attackerId);
    if (!victim || !attacker || !victim.alive) return;
    if (this.mode === "team" && victim.team === attacker.team) return;

    this.lastAttackers.set(victimId, { attackerId, tick: currentTick });
  }

  static onPlayerBailout(victim: Player): void {
    if (this.state !== "running") return;
    const entry = this.participants.get(victim.id);
    if (!entry || !entry.alive) return;

    const lastHit = this.lastAttackers.get(victim.id);
    this.lastAttackers.delete(victim.id);
    if (
      lastHit &&
      system.currentTick - lastHit.tick <= RANK_WAR_CONFIG.KILL_CREDIT_WINDOW_TICKS
    ) {
      const attacker = this.participants.get(lastHit.attackerId);
      if (attacker) {
        attacker.kills += 1;
        world.sendMessage(
          `§b[RANK WAR] §f${attacker.name}§7 が §f${victim.name}§7 をベイルアウト撃破！（§e+1 PT§7）`
        );
      }
    }

    if (this.targetScore > 0) {
      BorderFx.notifyOperator(
        victim,
        "§b[RANK WAR]§f 再出撃可能！トリオン全回復で戦線へ復帰できます。",
        "info",
        false
      );
      const winner = findTargetScoreWinner(
        this.mode,
        Array.from(this.participants.values()),
        this.targetScore
      );
      if (winner.reached) {
        this.finishMatch(
          `目標スコア到達（${winner.winnerLabel} が ${this.targetScore}pt 先取）`
        );
      }
      return;
    }

    entry.alive = false;
    this.checkMatchCompletion();
  }

  /**
   * 1Hz 呼び出し: 残り時間カウントダウンとタイムアップ判定
   */
  static tick(): void {
    if (this.state !== "running") return;
    const now = system.currentTick;
    const remainSec = Math.max(0, Math.ceil((this.endsAtTick - now) / 20));

    if (remainSec <= 0) {
      this.finishMatch("制限時間終了（TIME UP）");
      return;
    }

    if (
      (remainSec === 60 || remainSec === 30 || remainSec === 10) &&
      this.lastAnnouncedSec !== remainSec
    ) {
      this.lastAnnouncedSec = remainSec;
      world.sendMessage(`§e[B-RANK WAR] §f残り時間あと §c${remainSec}秒§f！`);
    }
  }

  private static checkMatchCompletion(): void {
    if (this.state !== "running") return;
    const all = Array.from(this.participants.values());
    const alive = all.filter((p) => p.alive);

    if (all.length <= 1) {
      if (alive.length === 0) {
        this.finishMatch("参加者ベイルアウトにより終了");
      }
      return;
    }

    if (this.mode === "solo") {
      if (alive.length <= 1) {
        this.finishMatch("最終生存者決定");
      }
    } else {
      const aliveTeams = new Set(alive.map((p) => p.team));
      if (aliveTeams.size <= 1) {
        this.finishMatch("決着（片側部隊全滅）");
      }
    }
  }

  private static finishMatch(reason: string): void {
    if (this.state !== "running") return;
    this.state = "idle";
    const survivalBonus = this.targetScore > 0 ? 0 : 2;
    this.targetScore = 0;

    const list = Array.from(this.participants.values());
    const lines: string[] = [`§b◆ B-RANK WAR RESULT §8(${reason})`];

    if (this.mode === "team") {
      const teamStandings = computeTeamStandings(list, survivalBonus);
      const isDraw = isTeamStandingsDraw(teamStandings);
      if (isDraw) {
        lines.push("§e★ RESULT: DRAW（両部隊完全同点・引き分け）");
      }
      teamStandings.forEach((t, idx) => {
        const badge = t.team === "RED" ? "§cRED SQUAD" : "§9BLUE SQUAD";
        const rankLabel = isDraw ? "#1(DRAW)" : `#${idx + 1}`;
        lines.push(
          `§f${rankLabel} ${badge} §7— §e${t.points}pt §7(撃破${t.kills} + 生存${t.survivalBonus})`
        );
      });
    }

    const soloStandings = computeRankWarStandings(list, survivalBonus);
    soloStandings.slice(0, 5).forEach((s, idx) => {
      const aliveTag = s.alive ? "§a生存" : "§7脱出";
      const rank = getSoloStandingRank(soloStandings, idx);
      lines.push(
        `§7  ${rank}. §f${s.name} §7[${aliveTag}§7] §e${s.points}pt §7(撃破${s.kills})`
      );
    });

    world.sendMessage(lines.join("\n"));
    for (const p of world.getAllPlayers()) {
      try {
        p.playSound("random.levelup", { pitch: 1.2, volume: 0.9 });
      } catch {
        // 無視
      }
    }

    this.participants.clear();
    this.lastAttackers.clear();
    BulletSystem.clearAllBullets();
    Escudo.clearAll(true);
    Spider.clearAll();
    Starmaker.clearAll();
    DummyBeacon.clearAll();
    Grasshopper.clearAll();
    StageRepairManager.repairAfterMatch();
  }

  static clearPlayer(playerId: string): void {
    const entry = this.participants.get(playerId);
    const lastHit = this.lastAttackers.get(playerId);
    this.lastAttackers.delete(playerId);
    if (entry && this.state === "running") {
      if (
        entry.alive &&
        lastHit &&
        system.currentTick - lastHit.tick <= RANK_WAR_CONFIG.KILL_CREDIT_WINDOW_TICKS
      ) {
        const attacker = this.participants.get(lastHit.attackerId);
        if (attacker) {
          attacker.kills += 1;
          world.sendMessage(
            `§b[RANK WAR] §f${attacker.name}§7 が §f${entry.name}§7 の離脱撃破を獲得！（§e+1 PT§7）`
          );
          if (this.targetScore > 0) {
            const winner = findTargetScoreWinner(
              this.mode,
              Array.from(this.participants.values()),
              this.targetScore
            );
            if (winner.reached) {
              this.finishMatch(
                `目標スコア到達（${winner.winnerLabel} が ${this.targetScore}pt 先取）`
              );
              return;
            }
          }
        }
      }
      entry.alive = false;
      this.checkMatchCompletion();
    }
  }
}
