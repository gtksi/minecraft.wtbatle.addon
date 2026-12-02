import {
  Dimension,
  Entity,
  EntityComponentTypes,
  EntityHealthComponent,
  Player,
  Vector3,
  system,
  world,
} from "@minecraft/server";
import {
  BOSS_IDS,
  MARKED_TAG,
  NEIGHBOR_CONFIG,
  NEIGHBOR_IDS,
  PARTICLE_IDS,
  PVE_SCALING_CONFIG,
  SIM_DIFFICULTIES,
  STAGE_BUILDER_CONFIG,
  STEALTH_TAG,
  TRIGGER_BALANCE,
  TRION_CONFIG,
  type SimDifficultyId,
} from "../config/constants";
import { BailoutSystem } from "../core/BailoutSystem";
import { BattleStatsTracker } from "../core/BattleStatsTracker";
import { BorderFx } from "../core/BorderFx";
import { CombatResolver } from "../core/CombatResolver";
import { TrionManager } from "../core/TrionManager";
import { StageBuilder } from "../stage/StageBuilder";
import { StageRepairManager } from "../stage/StageRepairManager";
import { BulletSystem } from "../triggers/BulletSystem";
import { DummyBeacon } from "../triggers/DummyBeacon";
import { Escudo } from "../triggers/Escudo";
import { Grasshopper } from "../triggers/Grasshopper";
import { Raygust } from "../triggers/Raygust";
import { Shield } from "../triggers/Shield";
import { Spider } from "../triggers/Spider";
import { Starmaker } from "../triggers/Starmaker";
import { VectorMath } from "../utils/VectorMath";
import {
  type ScalingProfile,
  expandWaveComposition,
  getKillTrionReward,
  getScalingProfile,
  resolveEnemyHpMultiplier,
  shouldFailOnWipe,
} from "../utils/WaveScaling";
import { BossController } from "./BossController";

export type SimState = "idle" | "interval" | "running" | "cleared" | "failed";

export interface SimStatusSnapshot {
  state: SimState;
  difficulty: SimDifficultyId;
  difficultyLabel: string;
  currentWave: number;
  totalWaves: number;
  remainingEnemies: number;
  intervalRemainingSec: number;
  teamStock: number;
  maxTeamStock: number;
  participantCount: number;
  enemyHpMult: number;
  skillRateMult: number;
  spawnOrigin: Vector3;
  defensePoint: Vector3 | null;
  defenseCoreHp: number;
  defenseCoreMaxHp: number;
}

interface StuckRecord {
  lastPos: Vector3;
  stuckSeconds: number;
}

interface DetectablePlayerSnapshot {
  player: Player;
  loc: Vector3;
}

const PARTICIPANT_JOIN_RADIUS = 96;

/**
 * ネイバー侵攻シミュレーション管理（5ウェーブ制御・3軸動的スケーリング・インターバル・異次元ゲート演出）
 */
export class NeighborSimManager {
  private static state: SimState = "idle";
  private static difficulty: SimDifficultyId = "b_rank";
  private static currentWave = 0;
  private static intervalSec = 0;
  private static teamStock = 0;
  private static maxTeamStock = 0;
  private static initialParticipantCount = 1;
  private static profile: ScalingProfile = PVE_SCALING_CONFIG.PROFILES[1];
  private static dimensionId = "overworld";
  private static readonly activeEnemyIds = new Set<string>();
  private static readonly participantIds = new Set<string>();
  private static readonly bailedOutIds = new Set<string>();
  private static readonly downedPlayers = new Map<string, number>();
  private static readonly permanentOut = new Set<string>();
  private static readonly stuckTracker = new Map<string, StuckRecord>();
  private static readonly ilgarCountdown = new Map<string, number>();
  private static readonly ilgarInterruptSuppressUntil = new Map<string, number>();
  private static readonly enemyLastPos = new Map<string, Vector3>();
  private static readonly intrudingBossIds = new Set<string>();
  private static readonly preStartHandlers: Array<() => void> = [];
  private static spawnOrigin: Vector3 = { x: 0, y: 100, z: 30 };
  private static gateOrigins: Vector3[] = [];
  private static battleCenter: Vector3 = { x: 0, y: 100, z: 30 };
  private static defensePoint: Vector3 | null = null;
  private static defenseCoreHp = 0;
  private static lastDefenseHitTick = -999;
  private static lastDefenseWarnTick = -999;

  private static getTotalWaves(): number {
    return SIM_DIFFICULTIES[this.difficulty].waves.length;
  }

  static isActive(): boolean {
    return this.state === "running" || this.state === "interval";
  }

  static isParticipant(playerId: string): boolean {
    return this.isActive() && this.participantIds.has(playerId);
  }

  /**
   * PvE シミュレーション稼働中は参加隊員同士・外部プレイヤーとの PvP 誤射・ハウンド追尾を遮断する
   */
  static isPvpBlockedInSim(attackerId: string, victimId: string): boolean {
    if (!this.isActive() || attackerId === victimId) return false;
    return this.participantIds.has(attackerId) || this.participantIds.has(victimId);
  }

  static isLoadoutLockedForPlayer(playerId: string): boolean {
    return (
      this.state === "running" &&
      this.participantIds.has(playerId) &&
      !this.downedPlayers.has(playerId) &&
      !this.permanentOut.has(playerId)
    );
  }

  static getPlayerRespawnRemainingSec(playerId: string): number | null {
    return this.downedPlayers.get(playerId) ?? null;
  }

  static isPlayerPermanentOut(playerId: string): boolean {
    return this.permanentOut.has(playerId);
  }

  static getDamageMultiplierForEnemy(target: Entity): number {
    const isManaged =
      this.activeEnemyIds.has(target.id) || this.intrudingBossIds.has(target.id);
    return resolveEnemyHpMultiplier(
      this.state === "running",
      isManaged,
      target.typeId,
      this.profile.enemyHpMult,
      PVE_SCALING_CONFIG.SCALABLE_MOB_TYPES
    );
  }

  static getSkillRateMultiplier(): number {
    return this.state === "running" ? this.profile.skillRateMult : 1.0;
  }

  static registerPreStartHandler(handler: () => void): void {
    this.preStartHandlers.push(handler);
  }

  static getState(): SimState {
    return this.state;
  }

  static getDifficulty(): SimDifficultyId {
    return this.difficulty;
  }

  static setDifficulty(id: SimDifficultyId): boolean {
    if (this.isActive()) {
      return false;
    }
    this.difficulty = id;
    return true;
  }

  static getStatus(): SimStatusSnapshot {
    return {
      state: this.state,
      difficulty: this.difficulty,
      difficultyLabel: SIM_DIFFICULTIES[this.difficulty].label,
      currentWave: this.currentWave,
      totalWaves: this.getTotalWaves(),
      remainingEnemies: this.activeEnemyIds.size,
      intervalRemainingSec: this.state === "interval" ? this.intervalSec : 0,
      teamStock: this.teamStock,
      maxTeamStock: this.maxTeamStock,
      participantCount: this.isActive()
        ? Math.max(1, this.participantIds.size)
        : this.initialParticipantCount,
      enemyHpMult: this.profile.enemyHpMult,
      skillRateMult: this.profile.skillRateMult,
      spawnOrigin: { ...this.spawnOrigin },
      defensePoint: this.defensePoint ? { ...this.defensePoint } : null,
      defenseCoreHp: this.defenseCoreHp,
      defenseCoreMaxHp: PVE_SCALING_CONFIG.DEFENSE_CORE_MAX_HP,
    };
  }

  /**
   * 指定座標をゲート発生源としてシミュレーションを開始する
   */
  static start(
    origin: Vector3,
    dimensionId = "overworld",
    defensePoint: Vector3 | null = null,
    starterId?: string,
    starterLocation?: Vector3,
    gateOrigins?: ReadonlyArray<Vector3>
  ): void {
    if (StageBuilder.isBusy()) {
      world.sendMessage(
        "§e[STAGE] §f現在ステージ生成中のため、ネイバー侵攻シミュレーションを開始できません。"
      );
      return;
    }
    if (StageRepairManager.isBusy()) {
      world.sendMessage(
        "§e[STAGE] §f現在ステージ修復中のため、ネイバー侵攻シミュレーションを開始できません。"
      );
      return;
    }
    for (const handler of this.preStartHandlers) {
      handler();
    }
    BulletSystem.clearEnemyBullets();
    Escudo.clearAll(true);
    Spider.clearAll();
    Starmaker.clearAll();
    DummyBeacon.clearAll();
    Grasshopper.clearAll();
    if (this.intrudingBossIds.size > 0) {
      for (const bossId of this.intrudingBossIds) {
        BossController.removeBossById(bossId);
        this.activeEnemyIds.delete(bossId);
      }
      this.intrudingBossIds.clear();
    }
    this.cleanupActiveEnemies();

    this.dimensionId = dimensionId;
    const dim = this.resolveDimension();
    const resolvedGates = (
      gateOrigins && gateOrigins.length > 0 ? gateOrigins : [origin]
    ).map((g) => this.findSafeGround(dim, g));
    this.gateOrigins = resolvedGates;
    this.spawnOrigin = resolvedGates[0];
    this.defensePoint = defensePoint ? { ...defensePoint } : null;
    this.defenseCoreHp = this.defensePoint
      ? PVE_SCALING_CONFIG.DEFENSE_CORE_MAX_HP
      : 0;
    this.lastDefenseHitTick = -999;
    this.lastDefenseWarnTick = -999;
    this.battleCenter = this.findSafeGround(
      dim,
      defensePoint ?? starterLocation ?? this.spawnOrigin
    );
    this.currentWave = 1;
    this.activeEnemyIds.clear();
    this.stuckTracker.clear();
    this.ilgarCountdown.clear();
    this.ilgarInterruptSuppressUntil.clear();
    this.enemyLastPos.clear();
    this.intrudingBossIds.clear();
    this.participantIds.clear();
    this.bailedOutIds.clear();
    this.downedPlayers.clear();
    this.permanentOut.clear();

    for (const p of dim.getPlayers({
      location: this.battleCenter,
      maxDistance: PARTICIPANT_JOIN_RADIUS,
    })) {
      this.participantIds.add(p.id);
    }
    if (starterId) {
      this.participantIds.add(starterId);
    }
    if (this.participantIds.size === 0) {
      for (const p of dim.getPlayers()) {
        this.participantIds.add(p.id);
      }
    }

    this.initialParticipantCount = Math.max(1, this.participantIds.size);
    this.profile = getScalingProfile(
      this.initialParticipantCount,
      PVE_SCALING_CONFIG.PROFILES
    );
    this.teamStock = this.profile.initialStock;
    this.maxTeamStock = this.profile.initialStock;

    const diffDef = SIM_DIFFICULTIES[this.difficulty];
    const defNote = this.defensePoint
      ? ` §7(防衛拠点: ${Math.round(this.defensePoint.x)}, ${Math.round(this.defensePoint.y)}, ${Math.round(this.defensePoint.z)})`
      : "";
    const modeTitle = this.defensePoint
      ? `防衛拠点シミュレーション [${diffDef.label}]`
      : `ネイバー侵攻シミュレーション [${diffDef.label}]`;
    BattleStatsTracker.beginSession(
      "neighbor_sim",
      modeTitle,
      system.currentTick,
      diffDef.scoreMultiplier,
      this.participantIds
    );
    const partyLabel = `${Math.min(3, this.initialParticipantCount)}名編成`;
    world.sendMessage(
      `§c[ALERT] §f${diffDef.badge}§f シミュレーション開始（${partyLabel} / 残機ストック: §b${this.teamStock}§f / 仮想HP×${this.profile.enemyHpMult}）${defNote}`
    );
    this.beginInterval(PVE_SCALING_CONFIG.INITIAL_INTERVAL_SECONDS);
  }

  /**
   * プレイヤー前方の安全地表にゲートを発生させて開始する
   */
  static startInFrontOfPlayer(
    player: Player,
    distanceMeters = 18,
    protectPlayerSpot = false
  ): void {
    const view = player.getViewDirection();
    const forwardXZ = VectorMath.normalize({ x: view.x, y: 0, z: view.z });
    const rawOrigin: Vector3 = {
      x: player.location.x + forwardXZ.x * distanceMeters,
      y: player.location.y,
      z: player.location.z + forwardXZ.z * distanceMeters,
    };
    const defPt = protectPlayerSpot ? { ...player.location } : null;
    this.start(rawOrigin, player.dimension.id, defPt, player.id, player.location);
  }

  /**
   * StageBuilder で生成した現在アリーナの公式ゲート位置（2地点）からシミュレーションを開始する
   */
  static startAtArenaGates(player: Player, protectPlayerSpot = false): void {
    if (!StageBuilder.hasBuiltArena()) {
      BorderFx.notifyOperator(
        player,
        "§eアリーナが未生成です。端末の「戦場・環境設定」からステージを生成してください。",
        "warn"
      );
      return;
    }
    const baseY = StageBuilder.getCurrentBaseY();
    const gates = StageBuilder.getGateLocations(baseY);
    const arenaCenter: Vector3 = { x: 0, y: baseY + 1, z: 0 };
    const defPt = protectPlayerSpot ? { ...player.location } : null;
    this.start(
      gates[0] ?? arenaCenter,
      player.dimension.id,
      defPt,
      player.id,
      protectPlayerSpot ? player.location : arenaCenter,
      gates
    );
  }

  /**
   * シミュレーションを強制停止し、召喚済みのトリオン兵を消去する
   */
  static stop(announce = true, triggerRepair = true): void {
    const wasActive = this.isActive();
    BattleStatsTracker.cancelSession("neighbor_sim");
    BulletSystem.clearEnemyBullets();
    Escudo.clearAll(true);
    Spider.clearAll();
    Starmaker.clearAll();
    DummyBeacon.clearAll();
    Grasshopper.clearAll();
    if (this.intrudingBossIds.size > 0) {
      for (const bossId of this.intrudingBossIds) {
        BossController.removeBossById(bossId);
      }
      this.intrudingBossIds.clear();
    }
    this.cleanupActiveEnemies();
    this.state = "idle";
    this.currentWave = 0;
    this.intervalSec = 0;
    this.teamStock = 0;
    this.maxTeamStock = 0;
    this.defensePoint = null;
    this.defenseCoreHp = 0;
    this.gateOrigins = [];
    this.participantIds.clear();
    this.bailedOutIds.clear();
    this.downedPlayers.clear();
    this.permanentOut.clear();
    this.stuckTracker.clear();
    this.ilgarCountdown.clear();
    this.ilgarInterruptSuppressUntil.clear();
    this.enemyLastPos.clear();

    if (announce) {
      world.sendMessage(
        "§e[SYSTEM] §7ネイバー戦闘シミュレーションを終了し、残存トリオン兵を消去しました。"
      );
    }
    if (triggerRepair && wasActive) {
      StageRepairManager.repairAfterMatch();
    }
  }

  private static beginInterval(seconds: number): void {
    this.state = "interval";
    this.intervalSec = seconds;
    const diffDef = SIM_DIFFICULTIES[this.difficulty];
    const totalWaves = this.getTotalWaves();
    const hint =
      this.currentWave === 3
        ? "§c【予告】飛行型イルガー（装甲8）接近！対空・貫通装備を推奨"
        : this.currentWave === 4
          ? "§c【予告】重装甲ラービット（装甲15）接近！高貫通・デバフ連携を推奨"
          : this.currentWave === totalWaves && diffDef.hasBossIntrusion
            ? "§5【予告】最終ウェーブ・黒トリガー乱入警報！端末から装備確認可能"
            : `§bWave ${this.currentWave}/${totalWaves} に備えて態勢を整えてください（端末で装備変更可）`;
    world.sendMessage(`§e[INTERVAL ${seconds}s] ${hint}`);
  }

  private static spawnWave(wave: number): void {
    const dim = this.resolveDimension();
    const diffDef = SIM_DIFFICULTIES[this.difficulty];
    const baseComposition =
      diffDef.waves[wave - 1] ?? diffDef.waves[diffDef.waves.length - 1];
    const composition = expandWaveComposition(
      baseComposition,
      this.profile.mobCountMult,
      PVE_SCALING_CONFIG.SCALABLE_MOB_TYPES
    );
    const gates =
      this.gateOrigins.length > 0 ? this.gateOrigins : [this.spawnOrigin];
    const isMallArena =
      StageBuilder.hasBuiltArena() &&
      StageBuilder.getCurrentPresetId() === "mall";
    const mallIlgarMaxY =
      StageBuilder.getCurrentBaseY() +
      STAGE_BUILDER_CONFIG.MALL_ILGAR_SPAWN_OFFSET_Y;

    // 異次元ゲート開口エフェクト（全ゲート位置）
    for (const gate of gates) {
      try {
        for (let i = 0; i < 12; i++) {
          const angle = (i * Math.PI * 2) / 12;
          dim.spawnParticle("minecraft:portal_reverse_particle", {
            x: gate.x + Math.cos(angle) * 1.8,
            y: gate.y + 1.8,
            z: gate.z + Math.sin(angle) * 1.8,
          });
        }
        dim.spawnParticle("minecraft:portal_reverse_particle", {
          x: gate.x,
          y: gate.y + 1.5,
          z: gate.z,
        });
        dim.playSound("mob.endermen.portal", gate, {
          pitch: 0.75,
          volume: 1.2,
        });
        dim.playSound("beacon.deactivate", gate, {
          pitch: 0.7,
          volume: 0.9,
        });
      } catch {
        // チャンク未読込時などは無視
      }
    }

    for (let idx = 0; idx < composition.length; idx++) {
      const typeId = composition[idx];
      const gate = gates[idx % gates.length];
      const candidatePos: Vector3 = {
        x: gate.x + (Math.random() - 0.5) * 6,
        y: gate.y,
        z: gate.z + (Math.random() - 0.5) * 6,
      };
      let spawnPos = this.findSafeGround(dim, candidatePos);
      if (typeId === NEIGHBOR_IDS.ILGAR && isMallArena && spawnPos.y > mallIlgarMaxY) {
        spawnPos = { ...spawnPos, y: mallIlgarMaxY };
      }
      try {
        const enemy = dim.spawnEntity(typeId, spawnPos);
        this.activeEnemyIds.add(enemy.id);
        this.enemyLastPos.set(enemy.id, { ...spawnPos });
      } catch (err) {
        console.warn(`[NeighborSimManager] Failed to spawn ${typeId}: ${String(err)}`);
      }
    }

    world.sendMessage(
      `§c[ALERT] §fWave ${wave}/${this.getTotalWaves()} ゲート展開（ネイバー ${composition.length}体出現）！`
    );

    if (wave === this.getTotalWaves() && diffDef.hasBossIntrusion) {
      const bossPool = [
        BOSS_IDS.HYREIN,
        BOSS_IDS.VIZA,
        BOSS_IDS.ENEDORA,
        BOSS_IDS.GATLIN,
        BOSS_IDS.RANBANEIN,
      ] as const;
      const bossType = bossPool[Math.floor(Math.random() * bossPool.length)];
      const bossGate = gates[0] ?? this.spawnOrigin;
      const bossPos = this.findSafeGround(dim, bossGate);
      try {
        const boss = dim.spawnEntity(bossType, bossPos);
        BossController.register(boss, bossType, true);
        this.activeEnemyIds.add(boss.id);
        this.enemyLastPos.set(boss.id, { ...bossPos });
        this.intrudingBossIds.add(boss.id);
        world.sendMessage(
          "§5[EMERGENCY] §f大規模侵攻警報！黒トリガー使いが戦場へ乱入しました！"
        );
      } catch (err) {
        console.warn(
          `[NeighborSimManager] Failed to spawn intrusion boss ${bossType}: ${String(err)}`
        );
      }
    }
  }

  /**
   * 既存呼び出し互換：実効装甲値に対する貫通判定を CombatResolver へ委譲する
   */
  static canPenetrateArmor(target: Entity, rawDamage: number): boolean {
    const threshold = CombatResolver.getEffectiveArmor(target);
    if (rawDamage < threshold) {
      CombatResolver.playArmorDeflectFx(target);
      return false;
    }
    return true;
  }

  /**
   * Script API 側で既に装甲判定を通過した `applyDamage` 呼び出しを印付けする
   */
  static markScriptDamagePass(entityId: string): void {
    CombatResolver.markScriptDamagePass(entityId);
  }

  static consumeScriptDamagePass(entityId: string): boolean {
    return CombatResolver.consumeScriptDamagePass(entityId);
  }

  /**
   * レッドバレット等によるネイバー特殊行動（イルガー自爆カウントダウン等）の中断
   */
  static interruptEnemyAction(entityId: string): boolean {
    if (!this.ilgarCountdown.delete(entityId)) return false;
    this.ilgarInterruptSuppressUntil.set(entityId, system.currentTick + 100);
    world.sendMessage(
      "§e[INTERRUPT] §fイルガーの自爆シークエンスがレッドバレットにより強制中断されました！"
    );
    return true;
  }

  private static countLivingParticipants(dimId: string): number {
    let aliveCount = 0;
    for (const p of world.getAllPlayers()) {
      if (!p.isValid || p.dimension.id !== dimId) continue;
      if (!this.participantIds.has(p.id)) continue;
      if (
        this.bailedOutIds.has(p.id) ||
        this.downedPlayers.has(p.id) ||
        this.permanentOut.has(p.id)
      ) {
        continue;
      }
      aliveCount++;
    }
    return aliveCount;
  }

  /**
   * ベイルアウト発生時の通知（共有ストック消費＋タイマー再出撃／全滅敗北判定）
   */
  static onPlayerBailout(player: Player): void {
    if (!this.isActive() || !this.participantIds.has(player.id)) return;
    if (this.state === "interval") {
      this.bailedOutIds.add(player.id);
      if (!this.downedPlayers.has(player.id) && !this.permanentOut.has(player.id)) {
        const waitSec = Math.max(1, Math.min(this.intervalSec, 3));
        this.downedPlayers.set(player.id, waitSec);
        BorderFx.notifyOperator(
          player,
          `§b[REBUILD] §fインターバル中の緊急脱出を検知。§b${waitSec}秒後§fに戦線へ自動再転送します（ストック消費なし）。`,
          "info",
          false
        );
      }
      return;
    }

    if (this.downedPlayers.has(player.id) || this.permanentOut.has(player.id)) {
      return;
    }

    this.bailedOutIds.add(player.id);
    if (this.teamStock > 0) {
      this.teamStock--;
      this.downedPlayers.set(player.id, this.profile.respawnSec);
      world.sendMessage(
        `§e[REBUILD] §f${player.name} §7がベイルアウト！残りストック: §c${this.teamStock}§7（§b${this.profile.respawnSec}秒後に75%トリオンで再出撃§7）`
      );
    } else {
      this.permanentOut.add(player.id);
      world.sendMessage(
        `§c[CRITICAL] §f${player.name} §7が戦線離脱（ストック切れ・ウェーブ突破まで復帰不可）`
      );
    }

    const aliveCount = this.countLivingParticipants(this.resolveDimension().id);
    if (
      shouldFailOnWipe(
        aliveCount,
        this.downedPlayers.size,
        this.participantIds.size
      )
    ) {
      this.failMission("全隊員の戦線離脱により防衛に失敗しました。");
    }
  }

  static clearPlayer(playerId: string): void {
    this.participantIds.delete(playerId);
    this.bailedOutIds.delete(playerId);
    this.downedPlayers.delete(playerId);
    this.permanentOut.delete(playerId);
    if (!this.isActive()) return;

    if (this.participantIds.size === 0) {
      this.failMission("参加隊員の全員離脱によりシミュレーションを終了しました。");
      return;
    }

    if (this.state === "running") {
      const aliveCount = this.countLivingParticipants(this.resolveDimension().id);
      if (
        shouldFailOnWipe(
          aliveCount,
          this.downedPlayers.size,
          this.participantIds.size
        )
      ) {
        this.failMission("参加隊員の離脱によりシミュレーションを終了しました。");
      }
    }
  }

  private static redeployPlayer(playerId: string, trionRatio: number): boolean {
    let entity: Entity | undefined;
    try {
      entity = world.getEntity(playerId);
    } catch {
      entity = undefined;
    }
    if (!(entity instanceof Player) || !entity.isValid) {
      if (this.participantIds.has(playerId) && this.isActive()) {
        this.bailedOutIds.add(playerId);
        this.downedPlayers.set(playerId, 2);
      }
      return false;
    }

    const simDim = this.resolveDimension();
    let teleported = false;
    try {
      entity.teleport(this.battleCenter, { dimension: simDim });
      teleported = true;
    } catch {
      if (entity.dimension.id === simDim.id) {
        try {
          entity.teleport(this.battleCenter);
          teleported = true;
        } catch {
          teleported = false;
        }
      }
    }

    if (!teleported) {
      if (this.participantIds.has(playerId) && this.isActive()) {
        this.bailedOutIds.add(playerId);
        this.downedPlayers.set(playerId, 2);
      }
      return false;
    }

    // 13tick のベイルアウト転送待機中だった場合は遅延 HQ テレポートを取り消す
    BailoutSystem.cancelBailoutTransfer(entity);

    this.bailedOutIds.delete(playerId);
    this.downedPlayers.delete(playerId);
    this.permanentOut.delete(playerId);
    TrionManager.setRatio(entity, trionRatio);

    try {
      const loc = entity.location;
      entity.dimension.spawnParticle(PARTICLE_IDS.TRION_HEX, {
        x: loc.x,
        y: loc.y + 0.5,
        z: loc.z,
      });
      entity.playSound("beacon.activate", { pitch: 1.5, volume: 0.85 });
    } catch {
      // 無視
    }
    entity.sendMessage(
      `§b[REDEPLOY] §fトリオン再構築完了（残量 §a${Math.round(trionRatio * 100)}%§f）。戦線へ復帰しました！`
    );
    return true;
  }

  private static grantKillTrionReward(
    enemyTypeId: string,
    dimPlayers?: ReadonlyArray<Player>
  ): void {
    const reward = getKillTrionReward(
      enemyTypeId,
      PVE_SCALING_CONFIG.KILL_TRION_REWARD
    );
    if (reward <= 0) return;

    const simDimId = this.resolveDimension().id;
    const pool = dimPlayers ?? world.getAllPlayers();
    for (const p of pool) {
      if (
        !p.isValid ||
        !this.participantIds.has(p.id) ||
        this.bailedOutIds.has(p.id) ||
        p.dimension.id !== simDimId
      ) {
        continue;
      }
      TrionManager.recover(p, reward);
    }
  }

  static onEnemyDefeated(deadEntity: Entity): void {
    if (!this.activeEnemyIds.has(deadEntity.id)) return;
    this.activeEnemyIds.delete(deadEntity.id);
    this.stuckTracker.delete(deadEntity.id);
    this.ilgarCountdown.delete(deadEntity.id);
    this.ilgarInterruptSuppressUntil.delete(deadEntity.id);
    this.enemyLastPos.delete(deadEntity.id);
    CombatResolver.setArmorBroken(deadEntity.id, false);
    BattleStatsTracker.recordKill("neighbor_sim");
    this.grantKillTrionReward(deadEntity.typeId);
  }

  /**
   * main.ts の低頻度ループ（20ティック＝1秒ごと）から呼び出す
   */
  static tick(): void {
    if (this.state === "interval") {
      for (const [playerId, remainingSec] of Array.from(this.downedPlayers.entries())) {
        const next = remainingSec - 1;
        if (next <= 0) {
          this.downedPlayers.delete(playerId);
          this.redeployPlayer(playerId, 1.0);
        } else {
          this.downedPlayers.set(playerId, next);
        }
      }
      this.intervalSec--;
      if (this.intervalSec <= 0) {
        for (const playerId of Array.from(this.bailedOutIds)) {
          this.redeployPlayer(playerId, 1.0);
        }
        this.state = "running";
        this.spawnWave(this.currentWave);
      } else if (this.intervalSec === 10 || this.intervalSec <= 3) {
        world.sendMessage(
          `§e[WAVE ${this.currentWave}] §fゲート発生まであと §c${this.intervalSec}秒§f...`
        );
      }
      return;
    }

    if (this.state !== "running") return;

    for (const [playerId, remainingSec] of Array.from(this.downedPlayers.entries())) {
      const next = remainingSec - 1;
      if (next <= 0) {
        this.downedPlayers.delete(playerId);
        this.redeployPlayer(playerId, PVE_SCALING_CONFIG.REDEPLOY_TRION_RATIO);
      } else {
        this.downedPlayers.set(playerId, next);
      }
    }

    const dim = this.resolveDimension();
    const dimPlayers = dim.getPlayers();

    // 防衛拠点マーカー描画
    if (this.defensePoint) {
      try {
        dim.spawnParticle(PARTICLE_IDS.TRION_HEX, {
          x: this.defensePoint.x,
          y: this.defensePoint.y + 0.35,
          z: this.defensePoint.z,
        });
      } catch {
        // 無視
      }
    }

    const aliveEnemies: Entity[] = [];
    const aliveDogs: Entity[] = [];
    const aliveIdras: Entity[] = [];

    for (const id of Array.from(this.activeEnemyIds)) {
      const enemy = world.getEntity(id);
      if (!enemy || !enemy.isValid) {
        const lastPos = this.enemyLastPos.get(id) ?? this.spawnOrigin;
        let chunkLoaded = true;
        try {
          chunkLoaded = dim.isChunkLoaded(lastPos);
        } catch {
          chunkLoaded = false;
        }
        // ベイルアウト等でプレイヤーが一時的に離れ未ロードになったチャンクの敵は撃破扱いしない
        if (!chunkLoaded) {
          continue;
        }
        this.activeEnemyIds.delete(id);
        this.stuckTracker.delete(id);
        this.ilgarCountdown.delete(id);
        this.ilgarInterruptSuppressUntil.delete(id);
        this.enemyLastPos.delete(id);
        CombatResolver.setArmorBroken(id, false);
        continue;
      }

      if (!this.isAlive(enemy)) {
        this.activeEnemyIds.delete(id);
        this.stuckTracker.delete(id);
        this.ilgarCountdown.delete(id);
        this.ilgarInterruptSuppressUntil.delete(id);
        this.enemyLastPos.delete(id);
        CombatResolver.setArmorBroken(id, false);
        BattleStatsTracker.recordKill("neighbor_sim");
        this.grantKillTrionReward(enemy.typeId, dimPlayers);
        continue;
      }

      this.enemyLastPos.set(id, { ...enemy.location });

      // 防衛拠点コアの耐久・10m接近警報判定
      if (this.defensePoint) {
        const distToDef = VectorMath.distance(enemy.location, this.defensePoint);
        const nowTick = system.currentTick;
        if (distToDef <= PVE_SCALING_CONFIG.DEFENSE_BREACH_RADIUS) {
          if (nowTick - this.lastDefenseHitTick >= PVE_SCALING_CONFIG.DEFENSE_DAMAGE_COOLDOWN_TICKS) {
            this.lastDefenseHitTick = nowTick;
            this.defenseCoreHp = Math.max(0, this.defenseCoreHp - 1);
            try {
              const defPos = this.defensePoint;
              dim.spawnParticle(PARTICLE_IDS.SHIELD_SHATTER, {
                x: defPos.x,
                y: defPos.y + 1.0,
                z: defPos.z,
              });
              dim.playSound("random.anvil_land", defPos, { pitch: 0.7, volume: 1.4 });
              const pushXZ = VectorMath.normalize({
                x: enemy.location.x - defPos.x,
                y: 0,
                z: enemy.location.z - defPos.z,
              });
              if (pushXZ.x !== 0 || pushXZ.z !== 0) {
                enemy.applyKnockback({ x: pushXZ.x * 1.4, z: pushXZ.z * 1.4 }, 0.35);
              }
            } catch {
              // 無視
            }
            world.sendMessage(
              `§c[DEFENSE BREACH] §f防衛拠点コア被弾！（耐久残り §e${this.defenseCoreHp}/${PVE_SCALING_CONFIG.DEFENSE_CORE_MAX_HP}§f）`
            );
            if (this.defenseCoreHp <= 0) {
              this.failMission("防衛拠点コアが破壊されました！シミュレーション失敗！");
              return;
            }
          }
        } else if (
          distToDef <= PVE_SCALING_CONFIG.DEFENSE_WARNING_RADIUS &&
          nowTick - this.lastDefenseWarnTick >= PVE_SCALING_CONFIG.DEFENSE_WARNING_COOLDOWN_TICKS
        ) {
          this.lastDefenseWarnTick = nowTick;
          try {
            dim.playSound("note.pling", this.defensePoint, { pitch: 1.5, volume: 1.2 });
          } catch {
            // 無視
          }
          world.sendMessage(
            "§e[DEFENSE WARNING] §fネイバーが防衛拠点の10m圏内へ接近中！迎撃してください！"
          );
        }
      }

      aliveEnemies.push(enemy);
      if (enemy.typeId === NEIGHBOR_IDS.DOG) {
        aliveDogs.push(enemy);
      } else if (enemy.typeId === NEIGHBOR_IDS.IDRA) {
        aliveIdras.push(enemy);
      }
    }

    // 同一1Hzティック内の全敵がプレイヤー一覧・ステルス判定・座標を共有し、重複getPlayers/hasTagクエリを削減
    const detectableByDim = new Map<string, DetectablePlayerSnapshot[]>();
    const getDimDetectables = (enemy: Entity): DetectablePlayerSnapshot[] => {
      const dimId = enemy.dimension.id;
      let list = detectableByDim.get(dimId);
      if (!list) {
        const seededPlayers = dimId === dim.id ? dimPlayers : undefined;
        list = this.collectDetectablePlayersInDim(enemy.dimension, seededPlayers);
        detectableByDim.set(dimId, list);
      }
      return list;
    };

    const skillRateMult = this.getSkillRateMultiplier();
    for (const enemy of aliveEnemies) {
      if (this.state !== "running") return;
      if (enemy.typeId === NEIGHBOR_IDS.BAMSTER) {
        const nearest = this.getNearestDetectablePlayer(
          enemy,
          NEIGHBOR_CONFIG.BAMSTER_CANNON.maxRange,
          getDimDetectables(enemy)
        );

        // バムスターの遠距離砲撃（参加人数に応じたスキル回転倍率）
        if (
          nearest &&
          Math.random() <
            Math.min(0.95, NEIGHBOR_CONFIG.BAMSTER_CANNON.fireChancePerSecond * skillRateMult)
        ) {
          BulletSystem.spawnEnemyShot(enemy, nearest, "cannon");
        }

        // 大型Mob（バムスター）の路地スタック対策（3秒以上移動停滞で前方ブロックを小規模破砕）
        this.handleBamsterStuck(enemy, nearest);
      } else if (enemy.typeId === NEIGHBOR_IDS.ILGAR) {
        if (this.tickIlgarBehavior(enemy, getDimDetectables(enemy), skillRateMult)) {
          if (this.state !== "running") return;
          continue;
        }
      } else if (enemy.typeId === NEIGHBOR_IDS.IDRA) {
        this.tickIdraBehavior(enemy, aliveIdras, getDimDetectables(enemy), skillRateMult);
      } else if (enemy.typeId === NEIGHBOR_IDS.DOG) {
        this.tickDogBehavior(enemy, aliveDogs);
      } else if (enemy.typeId === NEIGHBOR_IDS.BANDER) {
        this.tickBanderBehavior(enemy, getDimDetectables(enemy), skillRateMult);
      } else if (enemy.typeId === NEIGHBOR_IDS.RAD) {
        this.tickRadBehavior(enemy, getDimDetectables(enemy), skillRateMult);
      }
      if (this.state !== "running") return;
    }

    if (this.state !== "running") return;

    if (this.activeEnemyIds.size === 0) {
      const totalWaves = this.getTotalWaves();
      if (this.currentWave < totalWaves) {
        const completedWave = this.currentWave;
        const simDimId = dim.id;
        const rescueIds = new Set<string>([
          ...this.downedPlayers.keys(),
          ...this.permanentOut,
        ]);
        this.downedPlayers.clear();
        this.permanentOut.clear();

        for (const p of dimPlayers) {
          if (
            !p.isValid ||
            !this.participantIds.has(p.id) ||
            this.bailedOutIds.has(p.id) ||
            rescueIds.has(p.id) ||
            p.dimension.id !== simDimId
          ) {
            continue;
          }
          const gained = TrionManager.recoverRatio(
            p,
            PVE_SCALING_CONFIG.WAVE_CLEAR_RECOVERY_RATIO
          );
          if (gained > 0) {
            BorderFx.notifyOperator(
              p,
              `§aWAVE ${completedWave} CLEAR§7 — 生存報酬としてトリオン §b+${gained}§7（最大値の50%分）を回復しました。`,
              "info",
              false
            );
          }
        }

        for (const rescueId of rescueIds) {
          this.redeployPlayer(
            rescueId,
            PVE_SCALING_CONFIG.WAVE_RESCUE_TRION_RATIO
          );
        }

        this.currentWave++;
        this.beginInterval(PVE_SCALING_CONFIG.WAVE_INTERVAL_SECONDS);
      } else {
        BulletSystem.clearEnemyBullets();
        Escudo.clearAll(true);
        Spider.clearAll();
        Starmaker.clearAll();
        DummyBeacon.clearAll();
        Grasshopper.clearAll();
        this.state = "cleared";
        this.intervalSec = 0;
        this.participantIds.clear();
        this.bailedOutIds.clear();
        this.downedPlayers.clear();
        this.permanentOut.clear();
        this.defensePoint = null;
        this.defenseCoreHp = 0;
        this.gateOrigins = [];
        this.intrudingBossIds.clear();
        this.stuckTracker.clear();
        this.ilgarCountdown.clear();
    this.ilgarInterruptSuppressUntil.clear();
        this.enemyLastPos.clear();
        world.sendMessage(
          `§a[MISSION CLEAR] §f全${totalWaves}ウェーブのネイバー撃破を確認しました！`
        );
        BattleStatsTracker.finishSession("neighbor_sim", true, system.currentTick);
        for (const p of dim.getPlayers()) {
          try {
            p.playSound("random.levelup", { pitch: 1.2, volume: 0.85 });
          } catch {
            // 無視
          }
        }
        StageRepairManager.repairAfterMatch();
      }
    }
  }

  private static failMission(reason: string): void {
    BulletSystem.clearEnemyBullets();
    Escudo.clearAll(true);
    Spider.clearAll();
    Starmaker.clearAll();
    DummyBeacon.clearAll();
    Grasshopper.clearAll();
    if (this.intrudingBossIds.size > 0) {
      for (const bossId of this.intrudingBossIds) {
        BossController.removeBossById(bossId);
      }
      this.intrudingBossIds.clear();
    }
    this.cleanupActiveEnemies();
    this.state = "failed";
    this.intervalSec = 0;
    this.participantIds.clear();
    this.bailedOutIds.clear();
    this.downedPlayers.clear();
    this.permanentOut.clear();
    this.defensePoint = null;
    this.defenseCoreHp = 0;
    this.gateOrigins = [];
    this.intrudingBossIds.clear();
    this.stuckTracker.clear();
    this.ilgarCountdown.clear();
    this.ilgarInterruptSuppressUntil.clear();
    this.enemyLastPos.clear();
    world.sendMessage(`§c[MISSION FAILED] §f${reason}`);
    BattleStatsTracker.finishSession("neighbor_sim", false, system.currentTick);
    StageRepairManager.repairAfterMatch();
  }

  private static tickDogBehavior(enemy: Entity, aliveDogs: Entity[]): void {
    const cfg = NEIGHBOR_CONFIG.DOG;
    const packRadiusSq = cfg.packRadius * cfg.packRadius;
    const enemyDimId = enemy.dimension.id;
    let packCount = 0;
    for (const dog of aliveDogs) {
      if (!dog.isValid || dog.dimension.id !== enemyDimId) continue;
      if (
        VectorMath.lengthSq(VectorMath.sub(dog.location, enemy.location)) <= packRadiusSq
      ) {
        packCount++;
      }
    }

    if (packCount >= cfg.packMinCount) {
      try {
        enemy.addEffect("speed", 40, {
          amplifier: 0,
          showParticles: false,
        });
        enemy.dimension.spawnParticle(PARTICLE_IDS.ENEMY_TRION_TRAIL, {
          x: enemy.location.x,
          y: enemy.location.y + 0.6,
          z: enemy.location.z,
        });
      } catch {
        // 無視
      }
    }
  }

  private static tickIdraBehavior(
    enemy: Entity,
    aliveIdras: Entity[],
    dimDetectables: DetectablePlayerSnapshot[],
    skillRateMult = 1
  ): void {
    const cfg = NEIGHBOR_CONFIG.IDRA;
    const coopRadiusSq = cfg.coopRadius * cfg.coopRadius;
    const enemyDimId = enemy.dimension.id;
    let coopCount = 0;
    for (const idra of aliveIdras) {
      if (!idra.isValid || idra.dimension.id !== enemyDimId) continue;
      if (
        VectorMath.lengthSq(VectorMath.sub(idra.location, enemy.location)) <= coopRadiusSq
      ) {
        coopCount++;
      }
    }

    const isCooperating = coopCount >= 2;
    if (isCooperating) {
      try {
        enemy.addEffect("resistance", 40, {
          amplifier: 0,
          showParticles: false,
        });
        enemy.dimension.spawnParticle(PARTICLE_IDS.TRION_HEX, {
          x: enemy.location.x,
          y: enemy.location.y + 1.2,
          z: enemy.location.z,
        });
      } catch {
        // 無視
      }
    }

    const nearest = this.getNearestDetectablePlayer(
      enemy,
      cfg.fireRange,
      dimDetectables
    );
    const fireChance = Math.min(
      0.95,
      (isCooperating ? cfg.coopFireChance : cfg.soloFireChance) * skillRateMult
    );
    if (nearest && Math.random() < fireChance) {
      BulletSystem.spawnEnemyShot(enemy, nearest, "homing");
    }
  }

  private static tickBanderBehavior(
    enemy: Entity,
    dimDetectables: DetectablePlayerSnapshot[],
    skillRateMult = 1
  ): void {
    const cfg = NEIGHBOR_CONFIG.BANDER;
    const nearest = this.getNearestDetectablePlayer(
      enemy,
      cfg.maxRange,
      dimDetectables
    );
    if (
      nearest &&
      Math.random() < Math.min(0.95, cfg.fireChancePerSecond * skillRateMult)
    ) {
      const offsets = [-cfg.spreadAngleRad, 0, cfg.spreadAngleRad];
      for (let i = 0; i < offsets.length; i++) {
        BulletSystem.spawnEnemyShot(enemy, nearest, "cannon", {
          yawOffsetRad: offsets[i],
          skipTelegraph: i !== 1,
        });
      }
    }
  }

  private static tickRadBehavior(
    enemy: Entity,
    dimDetectables: DetectablePlayerSnapshot[],
    skillRateMult = 1
  ): void {
    const cfg = NEIGHBOR_CONFIG.RAD;
    const target = this.getNearestDetectablePlayer(
      enemy,
      cfg.disruptRange,
      dimDetectables
    );
    if (
      !target ||
      Math.random() >= Math.min(0.95, cfg.disruptChancePerSecond * skillRateMult)
    ) {
      return;
    }

    TrionManager.consume(target, cfg.trionDrain);
    try {
      target.dimension.spawnParticle(PARTICLE_IDS.TRION_LEAK, {
        x: target.location.x,
        y: target.location.y + 1.0,
        z: target.location.z,
      });
    } catch {
      // 無視
    }
    BorderFx.notifyOperator(
      target,
      `§5RAD JAMMING§7 — ラッドの接近攪乱でトリオンを §c-${cfg.trionDrain}§7 奪われました！`,
      "warn",
      false
    );
    BailoutSystem.checkAndTrigger(target);
  }

  private static tickIlgarBehavior(
    enemy: Entity,
    dimDetectables: DetectablePlayerSnapshot[],
    skillRateMult = 1
  ): boolean {
    const cfg = NEIGHBOR_CONFIG.ILGAR;
    const health = enemy.getComponent(EntityComponentTypes.Health) as
      | EntityHealthComponent
      | undefined;
    const hpRatio =
      health && health.effectiveMax > 0
        ? health.currentValue / health.effectiveMax
        : 1;

    let remainSec = this.ilgarCountdown.get(enemy.id);
    let startedThisTick = false;
    if (
      remainSec === undefined &&
      hpRatio < cfg.selfDestructHpRatio &&
      system.currentTick >= (this.ilgarInterruptSuppressUntil.get(enemy.id) ?? 0)
    ) {
      remainSec = cfg.selfDestructSeconds;
      startedThisTick = true;
      this.ilgarCountdown.set(enemy.id, remainSec);
      CombatResolver.setArmorBroken(enemy.id, true);
      world.sendMessage(
        "§c[ALERT] §fイルガーが大破特攻へ移行！§e装甲破壊(8→0)＆高速突撃§f — 5秒以内に撃墜せよ！"
      );
      try {
        enemy.dimension.playSound("beacon.deactivate", enemy.location, {
          pitch: 1.4,
          volume: 1.3,
        });
        enemy.dimension.playSound("mob.wither.ambient", enemy.location, {
          pitch: 1.2,
          volume: 1.1,
        });
      } catch {
        // 無視
      }
    }

    const nearest = this.getNearestDetectablePlayer(
      enemy,
      cfg.bombRange,
      dimDetectables
    );

    if (remainSec !== undefined) {
      try {
        enemy.addEffect("speed", 40, {
          amplifier: cfg.chargeSpeedAmplifier,
          showParticles: false,
        });
        const corePos: Vector3 = {
          x: enemy.location.x,
          y: enemy.location.y + 1.5,
          z: enemy.location.z,
        };
        enemy.dimension.spawnParticle(PARTICLE_IDS.ENEMY_TRION_TRAIL, corePos);
        enemy.dimension.spawnParticle(PARTICLE_IDS.SHIELD_SHATTER, corePos);
        enemy.dimension.playSound("note.pling", corePos, {
          pitch: 1.8,
          volume: 0.9,
        });
      } catch {
        // 無視
      }

      if (nearest && nearest.isValid) {
        const dist = VectorMath.distance(enemy.location, nearest.location);
        if (dist <= cfg.selfDestructProximityRadius) {
          this.detonateIlgar(enemy);
          return true;
        }
        const dirXZ = VectorMath.normalize({
          x: nearest.location.x - enemy.location.x,
          y: 0,
          z: nearest.location.z - enemy.location.z,
        });
        if (dirXZ.x !== 0 || dirXZ.z !== 0) {
          try {
            enemy.applyKnockback(
              {
                x: dirXZ.x * cfg.chargeKnockbackStrength,
                z: dirXZ.z * cfg.chargeKnockbackStrength,
              },
              0.08
            );
          } catch {
            // 無視
          }
        }
      }

      if (!startedThisTick) {
        const nextSec = remainSec - 1;
        if (nextSec <= 0) {
          this.detonateIlgar(enemy);
          return true;
        }
        this.ilgarCountdown.set(enemy.id, nextSec);
      }
      return false;
    }

    if (
      nearest &&
      Math.random() < Math.min(0.95, cfg.bombChancePerSecond * skillRateMult)
    ) {
      BulletSystem.spawnEnemyShot(enemy, nearest, "cannon");
    }
    return false;
  }

  private static detonateIlgar(enemy: Entity): void {
    const cfg = NEIGHBOR_CONFIG.ILGAR;
    const center = { ...enemy.location };
    const dim = enemy.dimension;

    this.activeEnemyIds.delete(enemy.id);
    this.ilgarCountdown.delete(enemy.id);
    this.ilgarInterruptSuppressUntil.delete(enemy.id);
    this.enemyLastPos.delete(enemy.id);
    CombatResolver.setArmorBroken(enemy.id, false);

    try {
      for (let i = 0; i < 16; i++) {
        const rad = (i / 16) * Math.PI * 2;
        dim.spawnParticle(PARTICLE_IDS.ENEMY_TRION_TRAIL, {
          x: center.x + Math.cos(rad) * 3.5,
          y: center.y + 1.2,
          z: center.z + Math.sin(rad) * 3.5,
        });
      }
      dim.spawnParticle(PARTICLE_IDS.SHIELD_SHATTER, {
        x: center.x,
        y: center.y + 1.4,
        z: center.z,
      });
      dim.playSound("random.explode", center, { pitch: 0.85, volume: 1.6 });
    } catch {
      // 無視
    }

    const victims = dim.getPlayers({
      location: center,
      maxDistance: cfg.selfDestructRadius,
    });
    for (const p of victims) {
      if (!p.isValid || BailoutSystem.isBailingOut(p.id)) continue;
      const blocked = Shield.tryBlock(p, enemy, cfg.selfDestructDamage, center, false);
      if (!blocked) {
        const effectiveDamage = Raygust.isGuardActive(p.id)
          ? Math.round(cfg.selfDestructDamage * TRIGGER_BALANCE.RAYGUST.guardDamageMultiplier)
          : cfg.selfDestructDamage;
        TrionManager.consume(
          p,
          Math.round(effectiveDamage * TRION_CONFIG.DAMAGE_TO_TRION_MULTIPLIER)
        );
        BorderFx.shakeCamera(p, 0.48, 0.22);
      }
      BailoutSystem.checkAndTrigger(p);
    }

    try {
      if (enemy.isValid) {
        enemy.remove();
      }
    } catch {
      // 無視
    }
  }

  private static handleBamsterStuck(enemy: Entity, target?: Player): void {
    if (!target) {
      this.stuckTracker.delete(enemy.id);
      return;
    }

    const distToTarget = VectorMath.distance(enemy.location, target.location);
    if (distToTarget < 4.5) {
      // 近接戦闘距離に入っている場合はスタック扱いしない
      this.stuckTracker.set(enemy.id, {
        lastPos: { ...enemy.location },
        stuckSeconds: 0,
      });
      return;
    }

    const prev = this.stuckTracker.get(enemy.id);
    if (!prev) {
      this.stuckTracker.set(enemy.id, {
        lastPos: { ...enemy.location },
        stuckSeconds: 0,
      });
      return;
    }

    const moved = VectorMath.distance(enemy.location, prev.lastPos);
    const stuckSeconds = moved < 0.35 ? prev.stuckSeconds + 1 : 0;

    if (stuckSeconds >= 3) {
      const toTargetXZ = VectorMath.normalize({
        x: target.location.x - enemy.location.x,
        y: 0,
        z: target.location.z - enemy.location.z,
      });
      const blastPos: Vector3 = {
        x: enemy.location.x + toTargetXZ.x * 2.0,
        y: enemy.location.y + 1.2,
        z: enemy.location.z + toTargetXZ.z * 2.0,
      };
      try {
        enemy.dimension.createExplosion(blastPos, 1.8, {
          breaksBlocks: true,
          causesFire: false,
          source: enemy,
        });
        StageRepairManager.markDirtyAt(blastPos, 4, enemy.dimension.id);
      } catch {
        // 爆発無効設定時などはスキップ
      }
      this.stuckTracker.set(enemy.id, {
        lastPos: { ...enemy.location },
        stuckSeconds: 0,
      });
    } else {
      this.stuckTracker.set(enemy.id, {
        lastPos: { ...enemy.location },
        stuckSeconds,
      });
    }
  }

  private static collectDetectablePlayersInDim(
    dim: Dimension,
    dimPlayers?: ReadonlyArray<Player>
  ): DetectablePlayerSnapshot[] {
    const players = dimPlayers ?? dim.getPlayers();
    const list: DetectablePlayerSnapshot[] = [];
    for (const p of players) {
      if (!p.isValid || BailoutSystem.isBailingOut(p.id)) continue;
      try {
        if (!p.hasTag(MARKED_TAG) && p.hasTag(STEALTH_TAG)) continue;
      } catch {
        // 無視
      }
      list.push({ player: p, loc: { ...p.location } });
    }
    return list;
  }

  private static getNearestDetectablePlayer(
    enemy: Entity,
    maxDistance: number,
    dimDetectables?: DetectablePlayerSnapshot[]
  ): Player | undefined {
    const maxDistSq = maxDistance * maxDistance;
    const enemyLoc = enemy.location;
    const pool = dimDetectables ?? this.collectDetectablePlayersInDim(enemy.dimension);

    let bestPlayer: Player | undefined;
    let bestDistSq = maxDistSq;
    for (const entry of pool) {
      if (!entry.player.isValid) continue;
      const distSq = VectorMath.lengthSq(VectorMath.sub(entry.loc, enemyLoc));
      if (distSq <= bestDistSq) {
        bestDistSq = distSq;
        bestPlayer = entry.player;
      }
    }
    return bestPlayer;
  }

  private static isAlive(entity: Entity): boolean {
    const health = entity.getComponent(EntityComponentTypes.Health) as
      | EntityHealthComponent
      | undefined;
    return health ? health.currentValue > 0 : true;
  }

  private static cleanupActiveEnemies(): void {
    for (const id of Array.from(this.activeEnemyIds)) {
      CombatResolver.setArmorBroken(id, false);
      try {
        const entity = world.getEntity(id);
        if (entity && entity.isValid) {
          entity.remove();
        }
      } catch {
        // 無視
      }
    }
    this.activeEnemyIds.clear();
    this.enemyLastPos.clear();
  }

  private static resolveDimension(): Dimension {
    try {
      return world.getDimension(this.dimensionId);
    } catch {
      return world.getDimension("overworld");
    }
  }

  private static findSafeGround(dim: Dimension, origin: Vector3): Vector3 {
    const baseX = Math.floor(origin.x) + 0.5;
    const baseZ = Math.floor(origin.z) + 0.5;
    const startY = Math.round(origin.y);

    try {
      // 埋まっている場合は上方向へ空き空間を探索
      for (let dy = 0; dy <= 8; dy++) {
        const y = startY + dy;
        const feet = dim.getBlock({ x: baseX, y, z: baseZ });
        const head = dim.getBlock({ x: baseX, y: y + 1, z: baseZ });
        const below = dim.getBlock({ x: baseX, y: y - 1, z: baseZ });
        if (
          feet &&
          head &&
          below &&
          (feet.isAir || feet.isLiquid) &&
          (head.isAir || head.isLiquid) &&
          !below.isAir
        ) {
          return { x: baseX, y, z: baseZ };
        }
      }
      // 宙に浮いている場合は下方向へ地表を探索
      for (let dy = 1; dy <= 12; dy++) {
        const y = startY - dy;
        const feet = dim.getBlock({ x: baseX, y, z: baseZ });
        const below = dim.getBlock({ x: baseX, y: y - 1, z: baseZ });
        if (feet && below && (feet.isAir || feet.isLiquid) && !below.isAir) {
          return { x: baseX, y, z: baseZ };
        }
      }
    } catch {
      // 未ロードチャンク時は指定座標をそのまま返す
    }

    return { x: baseX, y: startY, z: baseZ };
  }
}
