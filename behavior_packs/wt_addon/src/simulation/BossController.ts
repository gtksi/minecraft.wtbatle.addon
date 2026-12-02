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
  BOSS_CONFIG,
  BOSS_IDS,
  BOSS_RUSH_CONFIG,
  MARKED_TAG,
  PARTICLE_IDS,
  STEALTH_TAG,
  TRIGGER_BALANCE,
  TRION_CONFIG,
} from "../config/constants";
import { BailoutSystem } from "../core/BailoutSystem";
import { BattleStatsTracker } from "../core/BattleStatsTracker";
import { BorderFx } from "../core/BorderFx";
import { CombatResolver } from "../core/CombatResolver";
import { TrionManager } from "../core/TrionManager";
import { StageBuilder } from "../stage/StageBuilder";
import { StageRepairManager } from "../stage/StageRepairManager";
import { BulletSystem } from "../triggers/BulletSystem";
import { Escudo } from "../triggers/Escudo";
import { Raygust } from "../triggers/Raygust";
import { Shield } from "../triggers/Shield";
import {
  type BossRushProgress,
  computeBossHpPercent,
  getNextBossRushRound,
} from "../utils/BossRush";
import { VectorMath } from "../utils/VectorMath";

export type BossType = "wt:hyrein" | "wt:viza" | "wt:enedora" | "wt:gatlin" | "wt:ranbanein";
export type BossPhase = 1 | 2 | 3;

interface BossState {
  entityId: string;
  type: BossType;
  phase: BossPhase;
  nextSkillTick: number;
  isCasting: boolean;
  castTimeoutHandles: number[];
  isIntrusion: boolean;
  dimensionId: string;
  lastLocation: Vector3;
}

interface CubePrisonState {
  expiresAtTick: number;
  dimensionId: string;
}

export interface BossSummary {
  entityId: string;
  type: BossType;
  displayName: string;
  shortName: string;
  phase: BossPhase;
  hpPercent: number;
  currentHp: number;
  maxHp: number;
}

/**
 * 人型ネイバー（黒トリガー使い：ハイレイン／ヴィザ）ボス戦FSM制御
 * HP割合（100% → 60% → 30%）によるフェーズ移行、20ティック（1.0秒）テレグラフ付きスキル、
 * ヴィザの安全背後テレポート、およびハイレインのキューブ拘束に対する味方スニーク救出を担う。
 */
export class BossController {
  private static readonly bosses = new Map<string, BossState>();
  private static readonly cubePrisons = new Map<string, CubePrisonState>();
  private static readonly preStartHandlers: Array<() => void> = [];
  private static rushActive = false;
  private static rushRoundIndex = 0;
  private static rushIntermissionTicks = 0;
  private static rushLastAnnouncedSec = -1;
  private static rushOrigin: Vector3 = { x: 0, y: 100, z: 30 };
  private static rushDimensionId = "overworld";
  private static readonly rushParticipantIds = new Set<string>();
  private static rushBossEntityId: string | null = null;

  static registerPreStartHandler(handler: () => void): void {
    this.preStartHandlers.push(handler);
  }

  static isBossRushActive(): boolean {
    return this.rushActive;
  }

  static getBossRushProgress(): BossRushProgress {
    const totalRounds = BOSS_RUSH_CONFIG.SEQUENCE.length;
    return {
      active: this.rushActive,
      round: Math.min(totalRounds, this.rushRoundIndex + 1),
      totalRounds,
      intermissionSec:
        this.rushActive && this.rushIntermissionTicks > 0
          ? Math.ceil(this.rushIntermissionTicks / 20)
          : 0,
    };
  }

  static getBossShortName(type: BossType): string {
    if (type === BOSS_IDS.HYREIN) return "ハイレイン";
    if (type === BOSS_IDS.ENEDORA) return "エネドラ";
    if (type === BOSS_IDS.GATLIN) return "ガトリン";
    if (type === BOSS_IDS.RANBANEIN) return "ランバネイン";
    return "ヴィザ";
  }

  static getBossDisplayName(type: BossType): string {
    if (type === BOSS_IDS.HYREIN) return "ハイレイン（アレクトール）";
    if (type === BOSS_IDS.ENEDORA) return "エネドラ（ボルボロス）";
    if (type === BOSS_IDS.GATLIN) return "ガトリン（バシリッサ）";
    if (type === BOSS_IDS.RANBANEIN) return "ランバネイン（ケリードーン）";
    return "ヴィザ（オルガノン）";
  }

  static register(entity: Entity, type: BossType, isIntrusion = false): void {
    if (this.bosses.has(entity.id)) return;
    const name = this.getBossDisplayName(type);
    if (!isIntrusion) {
      let nearbyIds: string[] = [];
      try {
        nearbyIds = entity.dimension
          .getPlayers({ location: entity.location, maxDistance: 64 })
          .map((p) => p.id);
      } catch {
        nearbyIds = [];
      }
      if (!BattleStatsTracker.hasActiveSession("boss")) {
        BattleStatsTracker.beginSession(
          "boss",
          name,
          system.currentTick,
          1,
          nearbyIds
        );
      } else {
        for (const pid of nearbyIds) {
          BattleStatsTracker.addParticipant("boss", pid);
        }
        if (!this.rushActive) {
          BattleStatsTracker.updateMissionLabel("boss", "複数黒トリガー同時討伐戦");
        }
      }
    }
    this.bosses.set(entity.id, {
      entityId: entity.id,
      type,
      phase: 1,
      nextSkillTick: system.currentTick + 40,
      isCasting: false,
      castTimeoutHandles: [],
      isIntrusion,
      dimensionId: entity.dimension.id,
      lastLocation: { ...entity.location },
    });
    world.sendMessage(`§5[BLACK TRIGGER] §f黒トリガー反応を検知：§c${name}`);
  }

  private static hasStandaloneBoss(): boolean {
    for (const state of this.bosses.values()) {
      if (!state.isIntrusion) return true;
    }
    return false;
  }

  static hasActiveBossInDimension(dimensionId: string): boolean {
    const targetDim = dimensionId.replace(/^minecraft:/, "");
    for (const state of this.bosses.values()) {
      if (state.dimensionId.replace(/^minecraft:/, "") === targetDim) {
        return true;
      }
    }
    return false;
  }

  /**
   * スポーンエッグや /summon 経由で出現したボスも自動で FSM 管理下へ登録する
   */
  static ensureRegistered(entity: Entity): void {
    if (!entity.isValid) return;
    if (entity.typeId === BOSS_IDS.HYREIN) {
      this.register(entity, BOSS_IDS.HYREIN);
    } else if (entity.typeId === BOSS_IDS.VIZA) {
      this.register(entity, BOSS_IDS.VIZA);
    } else if (entity.typeId === BOSS_IDS.ENEDORA) {
      this.register(entity, BOSS_IDS.ENEDORA);
    } else if (entity.typeId === BOSS_IDS.GATLIN) {
      this.register(entity, BOSS_IDS.GATLIN);
    } else if (entity.typeId === BOSS_IDS.RANBANEIN) {
      this.register(entity, BOSS_IDS.RANBANEIN);
    }
  }

  /**
   * プレイヤー前方の安全地表へ黒トリガー使いボスを召喚して登録する
   */
  static spawnBossInFrontOfPlayer(
    player: Player,
    type: BossType,
    distanceMeters = 18
  ): Entity | null {
    if (this.rushActive) {
      player.sendMessage(
        "§e[BOSS] §fボスラッシュ進行中は単独ボスを追加召喚できません。"
      );
      return null;
    }
    if (StageBuilder.isBusy()) {
      player.sendMessage("§e[STAGE] §f現在ステージ生成中のためボスを召喚できません。");
      return null;
    }
    if (StageRepairManager.isBusy()) {
      player.sendMessage("§e[STAGE] §f現在ステージ修復中のためボスを召喚できません。");
      return null;
    }
    for (const handler of this.preStartHandlers) {
      try {
        handler();
      } catch {
        // 個別停止フック失敗は起動を止めない
      }
    }
    const dim = player.dimension;
    const view = player.getViewDirection();
    const forwardXZ = VectorMath.normalize({ x: view.x, y: 0, z: view.z });
    const rawOrigin: Vector3 = {
      x: player.location.x + forwardXZ.x * distanceMeters,
      y: player.location.y,
      z: player.location.z + forwardXZ.z * distanceMeters,
    };
    const spawnPos = this.findSafeGround(dim, rawOrigin);

    try {
      for (let i = 0; i < 12; i++) {
        const rad = (i / 12) * Math.PI * 2;
        dim.spawnParticle("minecraft:dragon_breath_trail", {
          x: spawnPos.x + Math.cos(rad) * 1.6,
          y: spawnPos.y + 1.4,
          z: spawnPos.z + Math.sin(rad) * 1.6,
        });
      }
      dim.playSound("mob.wither.spawn", spawnPos, { pitch: 0.9, volume: 1.4 });
      const entity = dim.spawnEntity(type, spawnPos);
      this.register(entity, type);
      return entity;
    } catch (err) {
      console.warn(`[BossController] Failed to spawn ${type}: ${String(err)}`);
      return null;
    }
  }

  /**
   * 全5体の黒トリガー使いを連続討伐する「黒トリガー・ボスラッシュ」を開始する
   */
  static startBossRush(player: Player): boolean {
    if (StageBuilder.isBusy()) {
      player.sendMessage(
        "§e[STAGE] §f現在ステージ生成中のため、ボスラッシュを開始できません。"
      );
      return false;
    }
    if (StageRepairManager.isBusy()) {
      player.sendMessage(
        "§e[STAGE] §f現在ステージ修復中のため、ボスラッシュを開始できません。"
      );
      return false;
    }
    for (const handler of this.preStartHandlers) {
      handler();
    }
    this.clearAll(false, false);

    const dim = player.dimension;
    const view = player.getViewDirection();
    const forwardXZ = VectorMath.normalize({ x: view.x, y: 0, z: view.z });
    const rawOrigin: Vector3 = {
      x: player.location.x + forwardXZ.x * BOSS_RUSH_CONFIG.SPAWN_DISTANCE_METERS,
      y: player.location.y,
      z: player.location.z + forwardXZ.z * BOSS_RUSH_CONFIG.SPAWN_DISTANCE_METERS,
    };

    this.rushDimensionId = dim.id;
    this.rushOrigin = this.findSafeGround(dim, rawOrigin);
    this.rushRoundIndex = 0;
    this.rushIntermissionTicks = 0;
    this.rushLastAnnouncedSec = -1;
    this.rushBossEntityId = null;
    this.rushParticipantIds.clear();

    try {
      for (const p of dim.getPlayers({
        location: player.location,
        maxDistance: BOSS_RUSH_CONFIG.PARTICIPANT_RADIUS,
      })) {
        if (p.isValid) {
          this.rushParticipantIds.add(p.id);
        }
      }
    } catch {
      // 無視
    }
    this.rushParticipantIds.add(player.id);
    this.rushActive = true;

    BattleStatsTracker.beginSession(
      "boss",
      "黒トリガー・ボスラッシュ (全5戦)",
      system.currentTick,
      BOSS_RUSH_CONFIG.SCORE_MULTIPLIER,
      this.rushParticipantIds
    );

    const total = BOSS_RUSH_CONFIG.SEQUENCE.length;
    world.sendMessage(
      `§5[BOSS RUSH] §f黒トリガー・ボスラッシュ開始！（全§d${total}戦§f / 撃破毎トリオン§b50%回復§f・評価§e×${BOSS_RUSH_CONFIG.SCORE_MULTIPLIER}§f）`
    );
    return this.spawnBossRushRound(dim);
  }

  private static spawnBossRushRound(dim: Dimension): boolean {
    const type = BOSS_RUSH_CONFIG.SEQUENCE[this.rushRoundIndex];
    if (!type) return false;
    const spawnPos = this.findSafeGround(dim, this.rushOrigin);
    try {
      for (let i = 0; i < 12; i++) {
        const rad = (i / 12) * Math.PI * 2;
        dim.spawnParticle("minecraft:dragon_breath_trail", {
          x: spawnPos.x + Math.cos(rad) * 1.6,
          y: spawnPos.y + 1.4,
          z: spawnPos.z + Math.sin(rad) * 1.6,
        });
      }
      dim.playSound("mob.wither.spawn", spawnPos, { pitch: 0.9, volume: 1.4 });
      const entity = dim.spawnEntity(type, spawnPos);
      this.register(entity, type);
      this.rushBossEntityId = entity.id;
      const total = BOSS_RUSH_CONFIG.SEQUENCE.length;
      world.sendMessage(
        `§5[BOSS RUSH ${this.rushRoundIndex + 1}/${total}] §f第${this.rushRoundIndex + 1}戦：§c${this.getBossDisplayName(type)}§f 出現！`
      );
      return true;
    } catch (err) {
      console.warn(
        `[BossController] Failed to spawn rush boss ${type}: ${String(err)}`
      );
      this.rushActive = false;
      this.rushBossEntityId = null;
      BattleStatsTracker.cancelSession("boss");
      return false;
    }
  }

  static getActiveBossSummaries(): BossSummary[] {
    const list: BossSummary[] = [];
    for (const [id, state] of this.bosses.entries()) {
      const entity = world.getEntity(id);
      if (!entity || !entity.isValid || !this.isAlive(entity)) continue;
      const health = entity.getComponent(EntityComponentTypes.Health) as
        | EntityHealthComponent
        | undefined;
      const currentHp = health ? Math.max(0, Math.round(health.currentValue)) : 0;
      const maxHp = health ? Math.max(1, Math.round(health.effectiveMax)) : 1;
      list.push({
        entityId: id,
        type: state.type,
        displayName: this.getBossDisplayName(state.type),
        shortName: this.getBossShortName(state.type),
        phase: state.phase,
        hpPercent: computeBossHpPercent(currentHp, maxHp),
        currentHp,
        maxHp,
      });
    }
    return list;
  }

  /**
   * 稼働中のボスおよびキューブ拘束状態をすべて解除・消去する
   */
  static clearAll(announce = false, triggerRepair = false): void {
    BattleStatsTracker.cancelSession("boss");
    BulletSystem.clearEnemyBullets();
    const hadBoss = this.bosses.size > 0 || this.rushActive;
    this.rushActive = false;
    this.rushRoundIndex = 0;
    this.rushIntermissionTicks = 0;
    this.rushLastAnnouncedSec = -1;
    this.rushBossEntityId = null;
    this.rushParticipantIds.clear();
    for (const [id, state] of this.bosses.entries()) {
      this.clearCastTimers(state);
      try {
        const entity = world.getEntity(id);
        if (entity && entity.isValid) {
          entity.remove();
        }
      } catch {
        // 無視
      }
    }
    this.bosses.clear();

    for (const player of world.getAllPlayers()) {
      if (this.cubePrisons.has(player.id)) {
        this.releaseCubePrison(player, false);
      }
    }
    this.cubePrisons.clear();

    if (announce && hadBoss) {
      world.sendMessage(
        "§5[SYSTEM] §7黒トリガーボス戦を終了し、ボスエンティティを撤収しました。"
      );
    }
    if (triggerRepair && hadBoss) {
      Escudo.clearAll(true);
      StageRepairManager.repairAfterMatch();
    }
  }

  /**
   * 特定のボスエンティティのみを個別撤収する（大規模侵攻の乱入ボス終了時に通常ボス戦を巻き込まない）
   */
  static removeBossById(entityId: string): void {
    const state = this.bosses.get(entityId);
    if (!state) return;
    this.clearCastTimers(state);
    this.bosses.delete(entityId);
    try {
      const entity = world.getEntity(entityId);
      if (entity && entity.isValid) {
        entity.remove();
      }
    } catch {
      // 無視
    }
    if (!state.isIntrusion && !this.hasStandaloneBoss()) {
      BattleStatsTracker.cancelSession("boss");
    }
  }

  static isCubePrisoned(playerId: string): boolean {
    const state = this.cubePrisons.get(playerId);
    if (!state) return false;
    return system.currentTick < state.expiresAtTick;
  }

  static releaseCubePrison(player: Player, withFx = false): void {
    const existed = this.cubePrisons.delete(player.id);
    if (!existed) return;

    if (!CombatResolver.hasExternalSlowness(player.id)) {
      try {
        player.removeEffect("slowness");
      } catch {
        // 無視
      }
    }

    if (withFx && player.isValid) {
      try {
        const fxPos: Vector3 = {
          x: player.location.x,
          y: player.location.y + 1.0,
          z: player.location.z,
        };
        player.dimension.spawnParticle(PARTICLE_IDS.SHIELD_SHATTER, fxPos);
        player.dimension.playSound("chime.amethyst_block", fxPos, {
          pitch: 1.9,
          volume: 0.9,
        });
        player.dimension.playSound("random.glass", fxPos, {
          pitch: 1.6,
          volume: 0.85,
        });
      } catch {
        // 無視
      }
    }
  }

  static clearPlayer(playerId: string): void {
    this.cubePrisons.delete(playerId);
    this.rushParticipantIds.delete(playerId);
  }

  static onEntityDie(deadEntity: Entity): void {
    const state = this.bosses.get(deadEntity.id);
    if (!state) return;
    this.handleBossDefeated(deadEntity.id, state, system.currentTick);
  }

  private static handleBossDefeated(id: string, state: BossState, now: number): void {
    this.clearCastTimers(state);
    this.bosses.delete(id);
    if (!state.isIntrusion) {
      BattleStatsTracker.recordKill("boss");
    }
    const name = this.getBossDisplayName(state.type);
    world.sendMessage(
      `§a[BLACK TRIGGER NEUTRALIZED] §f${name} の撃破を確認しました！`
    );

    if (this.rushActive && id === this.rushBossEntityId) {
      this.rushBossEntityId = null;
      const transition = getNextBossRushRound(
        this.rushRoundIndex,
        BOSS_RUSH_CONFIG.SEQUENCE.length
      );
      if (!transition.finished) {
        this.rushRoundIndex = transition.nextIndex;
        this.rushIntermissionTicks = BOSS_RUSH_CONFIG.INTERMISSION_SECONDS * 20;
        this.rushLastAnnouncedSec = -1;
        for (const p of world.getAllPlayers()) {
          if (!p.isValid || !this.rushParticipantIds.has(p.id)) continue;
          const gained = TrionManager.recoverRatio(
            p,
            BOSS_RUSH_CONFIG.ROUND_CLEAR_TRION_RECOVERY_RATIO
          );
          if (gained > 0) {
            BorderFx.notifyOperator(
              p,
              `§5[BOSS RUSH]§7 撃破報酬としてトリオン §b+${gained}§7 を回復しました。次戦に備えてください！`,
              "info",
              false
            );
          }
        }
        for (const p of world.getAllPlayers()) {
          try {
            p.playSound("random.levelup", { pitch: 1.35, volume: 0.7 });
          } catch {
            // 無視
          }
        }
        return;
      }

      this.rushActive = false;
      this.rushParticipantIds.clear();
      world.sendMessage(
        `§a[BOSS RUSH COMPLETE] §f全${BOSS_RUSH_CONFIG.SEQUENCE.length}体の黒トリガー使い連続討伐を達成しました！`
      );
      BattleStatsTracker.finishSession("boss", true, now);
      Escudo.clearAll(true);
      StageRepairManager.repairAfterMatch();
      for (const p of world.getAllPlayers()) {
        try {
          p.playSound("random.levelup", { pitch: 1.25, volume: 0.95 });
        } catch {
          // 無視
        }
      }
      return;
    }

    if (!state.isIntrusion && !this.hasStandaloneBoss() && !this.rushActive) {
      BattleStatsTracker.finishSession("boss", true, now);
      Escudo.clearAll(true);
      StageRepairManager.repairAfterMatch();
    }
    for (const p of world.getAllPlayers()) {
      try {
        p.playSound("random.levelup", { pitch: 1.25, volume: 0.85 });
      } catch {
        // 無視
      }
    }
  }

  /**
   * main.ts の中頻度ループ（5ティック＝0.25秒ごと、プレイヤーループ外）から呼び出す
   */
  static tick(): void {
    const now = system.currentTick;

    // 1. キューブ拘束中の粒子表示 ＆ 味方スニーク接近による即時救出判定
    this.tickCubePrisons(now);

    // 1b. ボスラッシュのラウンド間インターバル待機処理
    if (this.rushActive && this.rushIntermissionTicks > 0) {
      this.rushIntermissionTicks = Math.max(0, this.rushIntermissionTicks - 5);
      const remainSec = Math.ceil(this.rushIntermissionTicks / 20);
      if (this.rushIntermissionTicks <= 0) {
        this.rushLastAnnouncedSec = -1;
        try {
          const dim = world.getDimension(this.rushDimensionId);
          this.spawnBossRushRound(dim);
        } catch {
          this.rushActive = false;
          BattleStatsTracker.cancelSession("boss");
        }
      } else if (
        (remainSec === 5 || remainSec === 3 || remainSec === 1) &&
        remainSec !== this.rushLastAnnouncedSec
      ) {
        this.rushLastAnnouncedSec = remainSec;
        const nextType = BOSS_RUSH_CONFIG.SEQUENCE[this.rushRoundIndex];
        const nextName = nextType ? this.getBossDisplayName(nextType) : "次戦ボス";
        world.sendMessage(
          `§5[BOSS RUSH ${this.rushRoundIndex + 1}/${BOSS_RUSH_CONFIG.SEQUENCE.length}] §f次の相手「§c${nextName}§f」出現まで §d${remainSec}秒§f...`
        );
      }
    }

    if (this.bosses.size === 0) return;

    // 2. 各ボスの生存・フェーズ移行・スキルスケジューリング
    for (const [id, state] of Array.from(this.bosses.entries())) {
      const boss = world.getEntity(id);
      if (!boss || !boss.isValid) {
        let chunkLoaded = true;
        try {
          chunkLoaded = world
            .getDimension(state.dimensionId)
            .isChunkLoaded(state.lastLocation);
        } catch {
          chunkLoaded = false;
        }
        // プレイヤーの遠方退避で未ロード状態の場合は生存維持し、ロード済み消滅のみ撤収
        if (!chunkLoaded) {
          continue;
        }
        this.clearCastTimers(state);
        this.bosses.delete(id);
        if (this.rushActive && id === this.rushBossEntityId) {
          this.rushActive = false;
          this.rushBossEntityId = null;
          this.rushParticipantIds.clear();
          BattleStatsTracker.cancelSession("boss");
        } else if (!state.isIntrusion && !this.hasStandaloneBoss()) {
          BattleStatsTracker.cancelSession("boss");
        }
        continue;
      }

      if (!this.isAlive(boss)) {
        this.handleBossDefeated(id, state, now);
        continue;
      }

      try {
        state.lastLocation = { ...boss.location };
        state.dimensionId = boss.dimension.id;
      } catch {
        // 無視
      }

      this.checkPhaseTransition(boss, state);

      if (!state.isCasting && now >= state.nextSkillTick) {
        const targets = this.getDetectablePlayers(boss, BOSS_CONFIG.TARGET_RANGE);
        if (targets.length > 0) {
          this.executePhaseSkill(boss, state, targets[0]);
        } else {
          // 非交戦時は 4Hz 連続索敵を避け、1Hz 間隔で間引き監視する
          state.nextSkillTick = now + 20;
        }
      }
    }
  }

  private static tickCubePrisons(now: number): void {
    if (this.cubePrisons.size === 0) return;

    const allPlayers = world.getAllPlayers();
    const playerById = new Map<string, Player>();
    for (const p of allPlayers) {
      if (p.isValid) playerById.set(p.id, p);
    }

    for (const [victimId, prison] of Array.from(this.cubePrisons.entries())) {
      const victim = playerById.get(victimId);
      if (!victim || now >= prison.expiresAtTick) {
        this.cubePrisons.delete(victimId);
        continue;
      }

      // 拘束中のキューブ視覚エフェクト
      try {
        const loc = victim.location;
        victim.dimension.spawnParticle("minecraft:endrod", {
          x: loc.x,
          y: loc.y + 1.1,
          z: loc.z,
        });
        victim.dimension.spawnParticle(PARTICLE_IDS.TRION_HEX, {
          x: loc.x,
          y: loc.y + 0.9,
          z: loc.z,
        });
      } catch {
        // 無視
      }

      // 味方プレイヤーが近づいてスニークすると即座にキューブ化を解除
      for (const ally of allPlayers) {
        if (ally.id === victimId || !ally.isValid) continue;
        if (ally.dimension.id !== victim.dimension.id) continue;
        if (!ally.isSneaking) continue;
        if (this.isCubePrisoned(ally.id)) continue;

        const dist = VectorMath.distance(ally.location, victim.location);
        if (dist <= BOSS_CONFIG.CUBE_RESCUE_RADIUS) {
          this.releaseCubePrison(victim, true);
          BorderFx.notifyOperator(
            victim,
            `§b${ally.name}§7 の援護によりアレクトールのキューブ拘束が解除されました！`,
            "info",
            false
          );
          BorderFx.notifyOperator(
            ally,
            `§b${victim.name}§7 のキューブ拘束を解除しました！`,
            "info",
            false
          );
          break;
        }
      }
    }
  }

  private static checkPhaseTransition(boss: Entity, state: BossState): void {
    const health = boss.getComponent(EntityComponentTypes.Health) as
      | EntityHealthComponent
      | undefined;
    if (!health || health.effectiveMax <= 0) return;

    const ratio = health.currentValue / health.effectiveMax;
    let nextPhase: BossPhase = state.phase;

    if (ratio <= 0.3 && state.phase < 3) {
      nextPhase = 3;
    } else if (ratio <= 0.6 && state.phase < 2) {
      nextPhase = 2;
    }

    if (nextPhase !== state.phase) {
      state.phase = nextPhase;
      try {
        boss.dimension.spawnParticle("minecraft:totem_particle", {
          x: boss.location.x,
          y: boss.location.y + 1.2,
          z: boss.location.z,
        });
        boss.dimension.playSound("mob.wither.spawn", boss.location, {
          pitch: 1.15,
          volume: 1.5,
        });
      } catch {
        // 無視
      }
      const name = this.getBossDisplayName(state.type);
      world.sendMessage(
        `§5[ALERT] §f${name} — 黒トリガーの出力が上昇！（§cPhase ${nextPhase}§f）`
      );
    }
  }

  private static executePhaseSkill(
    boss: Entity,
    state: BossState,
    target: Player
  ): void {
    state.isCasting = true;
    const delayTicks = BOSS_CONFIG.TELEGRAPH_TICKS;

    if (state.type === BOSS_IDS.HYREIN) {
      const shotCount = state.phase === 1 ? 3 : state.phase === 2 ? 5 : 8;
      this.castWithTelegraph(boss, state, delayTicks, "mob.guardian.attack", () => {
        if (!this.isValidSkillTarget(boss, target)) return;

        for (let i = 0; i < shotCount; i++) {
          let yawOffsetRad = 0;
          if (state.phase === 3) {
            // Phase 3: 8方向への全方位弾幕
            yawOffsetRad = (i / shotCount) * Math.PI * 2;
          } else {
            // Phase 1 / 2: 正面方向への扇状連射
            const lane = i - (shotCount - 1) / 2;
            yawOffsetRad = lane * 0.24;
          }
          BulletSystem.spawnEnemyShot(boss, target, "homing", {
            skipTelegraph: true,
            yawOffsetRad,
            pitchOffsetRad: 0.08,
          });
        }

        try {
          boss.dimension.playSound("mob.ghast.fireball", boss.location, {
            pitch: 1.15,
            volume: 1.1,
          });
        } catch {
          // 無視
        }

        if (
          state.phase >= 2 &&
          Math.random() < BOSS_CONFIG.HYREIN_CUBE_CHANCE &&
          this.isValidSkillTarget(boss, target)
        ) {
          this.applyCubePrison(target);
        }
      });

      const cd =
        state.phase === 3
          ? BOSS_CONFIG.HYREIN_COOLDOWN_P3
          : BOSS_CONFIG.HYREIN_COOLDOWN_P1_P2;
      state.nextSkillTick = system.currentTick + delayTicks + cd;
    } else if (state.type === BOSS_IDS.VIZA) {
      this.castWithTelegraph(boss, state, delayTicks, "item.trident.return", () => {
        if (state.phase >= 2 && this.isValidSkillTarget(boss, target)) {
          const safeBehind = this.findSafeBehindTeleport(boss.dimension, target);
          if (safeBehind) {
            try {
              boss.dimension.spawnParticle(
                "minecraft:dragon_breath_trail",
                boss.location
              );
              boss.teleport(safeBehind);
              boss.dimension.playSound("mob.endermen.portal", safeBehind, {
                pitch: 1.35,
                volume: 1.0,
              });
            } catch {
              // 無視
            }
          }
        }

        this.executeOrganonRing(
          boss,
          BOSS_CONFIG.ORGANON_INNER_RADIUS,
          BOSS_CONFIG.ORGANON_INNER_DAMAGE
        );

        if (state.phase === 3) {
          const followHandle = system.runTimeout(() => {
            const idx = state.castTimeoutHandles.indexOf(followHandle);
            if (idx >= 0) state.castTimeoutHandles.splice(idx, 1);
            if (this.bosses.has(boss.id) && boss.isValid && this.isAlive(boss)) {
              this.executeOrganonRing(
                boss,
                BOSS_CONFIG.ORGANON_OUTER_RADIUS,
                BOSS_CONFIG.ORGANON_OUTER_DAMAGE
              );
            }
          }, BOSS_CONFIG.ORGANON_SECOND_DELAY_TICKS);
          state.castTimeoutHandles.push(followHandle);
        }
      });

      const cd =
        state.phase === 3
          ? BOSS_CONFIG.VIZA_COOLDOWN_P3
          : BOSS_CONFIG.VIZA_COOLDOWN_P1_P2;
      state.nextSkillTick = system.currentTick + delayTicks + cd;
    } else if (state.type === BOSS_IDS.ENEDORA) {
      // エネドラ（ボルボロス）：地中潜行テレグラフ → 突き上げブレード＋気体ダミー撹乱
      const lockedTargetSpot: Vector3 = { ...target.location };
      try {
        target.dimension.playSound("dig.stone", lockedTargetSpot, {
          pitch: 0.75,
          volume: 1.4,
        });
        target.dimension.spawnParticle(PARTICLE_IDS.ENEMY_TRION_TRAIL, {
          x: lockedTargetSpot.x,
          y: lockedTargetSpot.y + 0.25,
          z: lockedTargetSpot.z,
        });
      } catch {
        // 無視
      }

      this.castWithTelegraph(boss, state, delayTicks, "dig.stone", () => {
        if (state.phase >= 2 && this.isValidSkillTarget(boss, target)) {
          try {
            boss.addEffect("invisibility", BOSS_CONFIG.VORVOROS_DECOY_INVIS_TICKS, {
              amplifier: 0,
              showParticles: false,
            });
            const flank = this.findSafeBehindTeleport(boss.dimension, target);
            if (flank) {
              boss.dimension.spawnParticle("minecraft:campfire_smoke_particle", boss.location);
              boss.teleport(flank);
            }
          } catch {
            // 無視
          }
        }

        this.executeVorvorosEruption(
          boss,
          lockedTargetSpot,
          BOSS_CONFIG.VORVOROS_ERUPTION_RADIUS,
          BOSS_CONFIG.VORVOROS_ERUPTION_DAMAGE
        );

        if (state.phase === 3) {
          const followHandle = system.runTimeout(() => {
            const idx = state.castTimeoutHandles.indexOf(followHandle);
            if (idx >= 0) state.castTimeoutHandles.splice(idx, 1);
            if (
              this.bosses.has(boss.id) &&
              boss.isValid &&
              this.isAlive(boss) &&
              this.isValidSkillTarget(boss, target)
            ) {
              this.executeVorvorosEruption(
                boss,
                { ...target.location },
                BOSS_CONFIG.VORVOROS_ERUPTION_RADIUS,
                BOSS_CONFIG.VORVOROS_ERUPTION_DAMAGE
              );
            }
          }, 12);
          state.castTimeoutHandles.push(followHandle);
        }
      });

      const cd =
        state.phase === 3
          ? BOSS_CONFIG.ENEDORA_COOLDOWN_P3
          : BOSS_CONFIG.ENEDORA_COOLDOWN_P1_P2;
      state.nextSkillTick = system.currentTick + delayTicks + cd;
    } else if (state.type === BOSS_IDS.GATLIN) {
      // ガトリン（バシリッサ）：20tick予備動作 → 重砲ビーム＆近距離衝撃叩きつけ（Phase 3は3方向掃射）
      this.castWithTelegraph(boss, state, delayTicks, "respawn_anchor.charge", () => {
        if (!boss.isValid || !this.isAlive(boss)) return;
        const aimOffsets = state.phase === 3 ? [-0.26, 0, 0.26] : [0];
        if (this.isValidSkillTarget(boss, target)) {
          const beamOrigin: Vector3 = {
            x: boss.location.x,
            y: boss.location.y + 1.4,
            z: boss.location.z,
          };
          let sharedCandidates: Player[] = [];
          try {
            sharedCandidates = boss.dimension.getPlayers({
              location: beamOrigin,
              maxDistance: BOSS_CONFIG.VASSILISSA_BEAM_RANGE + 2,
            });
          } catch {
            sharedCandidates = [];
          }
          for (const yawOffset of aimOffsets) {
            this.executeVassilissaBeam(
              boss,
              target,
              yawOffset,
              BOSS_CONFIG.VASSILISSA_BEAM_RANGE,
              BOSS_CONFIG.VASSILISSA_BEAM_DAMAGE,
              sharedCandidates
            );
          }
        }
        if (state.phase >= 2) {
          this.executeVassilissaSlam(
            boss,
            BOSS_CONFIG.VASSILISSA_SLAM_RADIUS,
            BOSS_CONFIG.VASSILISSA_SLAM_DAMAGE
          );
        }
      });

      const cd =
        state.phase === 3
          ? BOSS_CONFIG.GATLIN_COOLDOWN_P3
          : BOSS_CONFIG.GATLIN_COOLDOWN_P1_P2;
      state.nextSkillTick = system.currentTick + delayTicks + cd;
    } else if (state.type === BOSS_IDS.RANBANEIN) {
      // ランバネイン（ケリードーン）：20tick予備動作 → 高機動跳躍＋多連扇状砲撃弾幕（3/5/7発）
      const shotCount =
        state.phase === 1
          ? BOSS_CONFIG.KERIDON_SHOT_COUNT_P1
          : state.phase === 2
            ? BOSS_CONFIG.KERIDON_SHOT_COUNT_P2
            : BOSS_CONFIG.KERIDON_SHOT_COUNT_P3;

      this.castWithTelegraph(boss, state, delayTicks, "mob.blaze.breathe", () => {
        if (!boss.isValid || !this.isAlive(boss) || !this.isValidSkillTarget(boss, target)) {
          return;
        }
        try {
          boss.applyKnockback({ x: 0, z: 0 }, 0.65);
          boss.dimension.playSound("mob.ghast.fireball", boss.location, {
            pitch: 1.05,
            volume: 1.2,
          });
        } catch {
          // 無視
        }
        for (let i = 0; i < shotCount; i++) {
          const lane = i - (shotCount - 1) / 2;
          BulletSystem.spawnEnemyShot(boss, target, "cannon", {
            skipTelegraph: true,
            yawOffsetRad: lane * 0.16,
            pitchOffsetRad: 0.04,
          });
        }
      });

      const cd =
        state.phase === 3
          ? BOSS_CONFIG.RANBANEIN_COOLDOWN_P3
          : BOSS_CONFIG.RANBANEIN_COOLDOWN_P1_P2;
      state.nextSkillTick = system.currentTick + delayTicks + cd;
    }
  }

  private static executeVassilissaBeam(
    boss: Entity,
    target: Entity,
    yawOffsetRad: number,
    range: number,
    damage: number,
    sharedCandidates?: ReadonlyArray<Player>
  ): void {
    const dim = boss.dimension;
    const origin: Vector3 = {
      x: boss.location.x,
      y: boss.location.y + 1.4,
      z: boss.location.z,
    };
    const rawDir = VectorMath.normalize(
      VectorMath.sub(
        { x: target.location.x, y: target.location.y + 1.0, z: target.location.z },
        origin
      )
    );
    const cosY = Math.cos(yawOffsetRad);
    const sinY = Math.sin(yawOffsetRad);
    const dir = VectorMath.normalize({
      x: rawDir.x * cosY - rawDir.z * sinY,
      y: rawDir.y,
      z: rawDir.x * sinY + rawDir.z * cosY,
    });

    const hitPlayers = new Set<string>();
    const candidatePlayers =
      sharedCandidates ?? dim.getPlayers({ location: origin, maxDistance: range + 2 });
    const hitRadiusSq = 1.8 * 1.8;
    try {
      dim.playSound("random.explode", origin, { pitch: 0.9, volume: 1.2 });
      dim.playSound("beacon.activate", origin, { pitch: 1.75, volume: 0.9 });
    } catch {
      // 無視
    }

    for (let dist = 1.5; dist <= range; dist += 1.5) {
      const samplePos = VectorMath.add(origin, VectorMath.scale(dir, dist));
      try {
        const block = dim.getBlock(samplePos);
        if (block && !block.isAir && !block.isLiquid) {
          dim.spawnParticle(PARTICLE_IDS.SHIELD_SHATTER, samplePos);
          break;
        }
        dim.spawnParticle(PARTICLE_IDS.TRION_CUBE, samplePos);
        dim.spawnParticle(PARTICLE_IDS.ENEMY_TRION_TRAIL, samplePos);
      } catch {
        break;
      }

      for (const v of candidatePlayers) {
        if (!v.isValid || hitPlayers.has(v.id)) continue;
        if (VectorMath.lengthSq(VectorMath.sub(v.location, samplePos)) > hitRadiusSq) {
          continue;
        }
        hitPlayers.add(v.id);
        const blocked = this.applyBossSkillDamage(
          v,
          boss,
          damage,
          origin,
          BOSS_CONFIG.VASSILISSA_SHIELD_COST_MULTIPLIER
        );
        if (!blocked) {
          try {
            v.applyKnockback({ x: dir.x * 1.1, z: dir.z * 1.1 }, 0.35);
          } catch {
            // 無視
          }
          BorderFx.shakeCamera(v, 0.42, 0.2);
        }
        BailoutSystem.checkAndTrigger(v);
      }
    }
  }

  private static executeVassilissaSlam(
    boss: Entity,
    radius: number,
    damage: number
  ): void {
    const dim = boss.dimension;
    const center = boss.location;
    try {
      for (let i = 0; i < 16; i++) {
        const rad = (i / 16) * Math.PI * 2;
        dim.spawnParticle(PARTICLE_IDS.TRION_HEX, {
          x: center.x + Math.cos(rad) * (radius * 0.75),
          y: center.y + 0.3,
          z: center.z + Math.sin(rad) * (radius * 0.75),
        });
      }
      dim.playSound("random.explode", center, { pitch: 0.75, volume: 1.2 });
    } catch {
      // 無視
    }

    for (const v of dim.getPlayers({ location: center, maxDistance: radius })) {
      if (!v.isValid) continue;
      const blocked = this.applyBossSkillDamage(v, boss, damage, center);
      if (!blocked) {
        try {
          const away = VectorMath.normalize({
            x: v.location.x - center.x,
            y: 0,
            z: v.location.z - center.z,
          });
          v.applyKnockback({ x: away.x * 1.2, z: away.z * 1.2 }, 0.45);
        } catch {
          // 無視
        }
        BorderFx.shakeCamera(v, 0.4, 0.2);
      }
      BailoutSystem.checkAndTrigger(v);
    }
  }

  private static executeVorvorosEruption(
    boss: Entity,
    spot: Vector3,
    radius: number,
    damage: number
  ): void {
    const dim = boss.dimension;
    try {
      for (let i = 0; i < 12; i++) {
        const rad = (i / 12) * Math.PI * 2;
        dim.spawnParticle(PARTICLE_IDS.ENEMY_TRION_TRAIL, {
          x: spot.x + Math.cos(rad) * radius * 0.7,
          y: spot.y + 0.35,
          z: spot.z + Math.sin(rad) * radius * 0.7,
        });
      }
      for (let h = 0.2; h <= 2.6; h += 0.6) {
        dim.spawnParticle(PARTICLE_IDS.SHIELD_SHATTER, {
          x: spot.x,
          y: spot.y + h,
          z: spot.z,
        });
      }
      dim.playSound("random.explode", spot, { pitch: 1.35, volume: 1.1 });
      dim.playSound("trident.throw", spot, { pitch: 1.5, volume: 1.0 });
    } catch {
      // 無視
    }

    const victims = dim.getPlayers({
      location: spot,
      maxDistance: radius,
    });
    for (const v of victims) {
      if (!v.isValid) continue;
      const blocked = this.applyBossSkillDamage(v, boss, damage, spot);
      if (!blocked) {
        try {
          v.applyKnockback({ x: 0, z: 0 }, 0.55);
        } catch {
          // 無視
        }
        BorderFx.shakeCamera(v, 0.38, 0.18);
      }
      BailoutSystem.checkAndTrigger(v);
    }
  }

  private static isValidSkillTarget(boss: Entity, target: Entity): target is Player {
    if (!boss.isValid || !target.isValid || !(target instanceof Player)) {
      return false;
    }
    if (target.dimension.id !== boss.dimension.id) {
      return false;
    }
    if (VectorMath.distance(boss.location, target.location) > BOSS_CONFIG.TARGET_RANGE) {
      return false;
    }
    try {
      if (!target.hasTag(MARKED_TAG) && target.hasTag(STEALTH_TAG)) {
        return false;
      }
    } catch {
      // 無視
    }
    return true;
  }

  private static applyBossSkillDamage(
    defender: Player,
    boss: Entity,
    damage: number,
    origin: Vector3,
    shieldCostMultiplier?: number
  ): boolean {
    if (!defender.isValid || BailoutSystem.isBailingOut(defender.id)) {
      return true;
    }
    if (BattleStatsTracker.hasActiveSession("boss")) {
      BattleStatsTracker.addParticipant("boss", defender.id);
    }
    const blocked = Shield.tryBlock(
      defender,
      boss,
      damage,
      origin,
      false,
      shieldCostMultiplier
    );
    if (!blocked) {
      const effectiveDamage = Raygust.isGuardActive(defender.id)
        ? Math.round(damage * TRIGGER_BALANCE.RAYGUST.guardDamageMultiplier)
        : damage;
      TrionManager.consume(
        defender,
        Math.round(effectiveDamage * TRION_CONFIG.DAMAGE_TO_TRION_MULTIPLIER)
      );
      try {
        defender.dimension.spawnParticle(PARTICLE_IDS.TRION_LEAK, {
          x: defender.location.x,
          y: defender.location.y + 1.05,
          z: defender.location.z,
        });
      } catch {
        // 無視
      }
    }
    return blocked;
  }

  private static clearCastTimers(state: BossState): void {
    for (const handle of state.castTimeoutHandles) {
      try {
        system.clearRun(handle);
      } catch {
        // 無視
      }
    }
    state.castTimeoutHandles.length = 0;
  }

  /**
   * レッドバレット等によるボスの大技予備動作中断
   */
  static interruptCast(entityId: string): boolean {
    const state = this.bosses.get(entityId);
    if (!state || !state.isCasting) return false;
    this.clearCastTimers(state);
    state.isCasting = false;
    return true;
  }

  /**
   * 共通：予備動作（テレグラフ：20ティック＝1.0秒）を挟んでからスキルを実行
   */
  private static castWithTelegraph(
    boss: Entity,
    state: BossState,
    delayTicks: number,
    warnSound: string,
    action: () => void
  ): void {
    this.clearCastTimers(state);
    const emitTelegraphFx = (): void => {
      if (!boss.isValid) return;
      const loc = boss.location;
      try {
        boss.dimension.spawnParticle("minecraft:dragon_breath_trail", {
          x: loc.x,
          y: loc.y + 1.5,
          z: loc.z,
        });
        boss.dimension.spawnParticle(PARTICLE_IDS.ENEMY_TRION_TRAIL, {
          x: loc.x,
          y: loc.y + 1.4,
          z: loc.z,
        });
      } catch {
        // 無視
      }
    };

    try {
      boss.dimension.playSound(warnSound, boss.location, {
        pitch: 1.0,
        volume: 2.0,
      });
    } catch {
      // 無視
    }
    emitTelegraphFx();

    // オペレーター戦術警報：範囲内の隊員へ相対方位＋距離付きの大技予備動作通知
    const bossName = this.getBossDisplayName(state.type);
    for (const p of this.getDetectablePlayers(boss, 36)) {
      const dirLabel = VectorMath.getRelativeDirectionLabel(
        p.location,
        p.getViewDirection(),
        boss.location
      );
      const distMeters = Math.round(VectorMath.distance(p.location, boss.location));
      BorderFx.notifyOperator(
        p,
        `§c大技予兆 [${dirLabel} ${distMeters}m]§7 — ${bossName} が黒トリガーを起動！回避準備！`,
        "alert",
        false
      );
    }

    const midHandle = system.runTimeout(() => {
      const idx = state.castTimeoutHandles.indexOf(midHandle);
      if (idx >= 0) state.castTimeoutHandles.splice(idx, 1);
      emitTelegraphFx();
    }, Math.floor(delayTicks / 2));

    const castHandle = system.runTimeout(() => {
      const idx = state.castTimeoutHandles.indexOf(castHandle);
      if (idx >= 0) state.castTimeoutHandles.splice(idx, 1);
      state.isCasting = false;
      if (this.bosses.has(boss.id) && boss.isValid && this.isAlive(boss)) {
        action();
      }
    }, delayTicks);

    state.castTimeoutHandles.push(midHandle, castHandle);
  }

  /**
   * ハイレイン固有：キューブ化拘束（3秒間の移動不能＋トリオン消費）
   * 拘束中は味方プレイヤーが近づいてスニークすることで即時解除可能。
   */
  private static applyCubePrison(target: Player): void {
    if (!target.isValid || BailoutSystem.isBailingOut(target.id)) return;
    const ticks = BOSS_CONFIG.CUBE_PRISON_TICKS;
    this.cubePrisons.set(target.id, {
      expiresAtTick: system.currentTick + ticks,
      dimensionId: target.dimension.id,
    });

    try {
      target.addEffect("slowness", ticks, {
        amplifier: 10,
        showParticles: false,
      });
      target.dimension.spawnParticle("minecraft:endrod", {
        x: target.location.x,
        y: target.location.y + 1.0,
        z: target.location.z,
      });
      target.dimension.playSound("beacon.deactivate", target.location, {
        pitch: 1.6,
        volume: 0.9,
      });
    } catch {
      // 無視
    }

    target.sendMessage(
      "§5[WARNING] §fアレクトールによるキューブ化を検知！移動不能！（§b味方が近づいてスニークすると即時解除§f）"
    );

    // 周囲の味方隊員へ方位・距離付きの救援要請を送信
    try {
      for (const ally of target.dimension.getPlayers({
        location: target.location,
        maxDistance: 40,
      })) {
        if (ally.id === target.id || !ally.isValid) continue;
        const dirLabel = VectorMath.getRelativeDirectionLabel(
          ally.location,
          ally.getViewDirection(),
          target.location
        );
        const distMeters = Math.round(
          VectorMath.distance(ally.location, target.location)
        );
        BorderFx.notifyOperator(
          ally,
          `§e救援要請 [${dirLabel} ${distMeters}m]§7 — §f${target.name}§7 がキューブ拘束！接近＋スニークで救出可能。`,
          "warn",
          false
        );
      }
    } catch {
      // 無視
    }

    TrionManager.consume(target, BOSS_CONFIG.CUBE_PRISON_TRION_DAMAGE);
    BorderFx.shakeCamera(target, 0.25, 0.16);
    BailoutSystem.checkAndTrigger(target);
  }

  /**
   * ヴィザ固有：オルガノン（円周上の空間サンプリング斬撃）
   */
  private static executeOrganonRing(
    boss: Entity,
    radius: number,
    damage: number
  ): void {
    const center = boss.location;
    const samples = radius > 7 ? 28 : 20;

    for (let i = 0; i < samples; i++) {
      const rad = (i / samples) * Math.PI * 2;
      const pt: Vector3 = {
        x: center.x + Math.cos(rad) * radius,
        y: center.y + 1.0,
        z: center.z + Math.sin(rad) * radius,
      };
      try {
        boss.dimension.spawnParticle("minecraft:critical_hit_emitter", pt);
        if (i % 2 === 0) {
          boss.dimension.spawnParticle(PARTICLE_IDS.ENEMY_TRION_TRAIL, pt);
        }
      } catch {
        break;
      }
    }

    try {
      boss.dimension.playSound("mob.enderdragon.flap", center, {
        pitch: 1.4,
        volume: 1.4,
      });
      boss.dimension.playSound("trident.throw", center, {
        pitch: 1.6,
        volume: 1.0,
      });
    } catch {
      // 無視
    }

    const victims = boss.dimension.getPlayers({
      location: center,
      maxDistance: radius,
    });
    for (const v of victims) {
      if (!v.isValid) continue;
      const blocked = this.applyBossSkillDamage(
        v,
        boss,
        damage,
        center,
        BOSS_CONFIG.ORGANON_SHIELD_COST_MULTIPLIER
      );
      if (!blocked) {
        BorderFx.shakeCamera(v, 0.35, 0.16);
      }
      BailoutSystem.checkAndTrigger(v);
    }
  }

  /**
   * ヴィザの背後テレポート安全補正：
   * 背後3m → 背後2m → 左右側面2.5m の順に壁埋まり・奈落を避けて安全着地座標を探索する。
   */
  private static findSafeBehindTeleport(
    dim: Dimension,
    target: Player
  ): Vector3 | null {
    const view = target.getViewDirection();
    const forwardXZ = VectorMath.normalize({ x: view.x, y: 0, z: view.z });
    const rightXZ: Vector3 = { x: -forwardXZ.z, y: 0, z: forwardXZ.x };
    const base = target.location;

    const candidates: Vector3[] = [
      { x: base.x - forwardXZ.x * 3.0, y: base.y, z: base.z - forwardXZ.z * 3.0 },
      { x: base.x - forwardXZ.x * 2.0, y: base.y, z: base.z - forwardXZ.z * 2.0 },
      { x: base.x + rightXZ.x * 2.5, y: base.y, z: base.z + rightXZ.z * 2.5 },
      { x: base.x - rightXZ.x * 2.5, y: base.y, z: base.z - rightXZ.z * 2.5 },
    ];

    for (const cand of candidates) {
      const safe = this.trySafeStandingSpot(dim, cand);
      if (safe) return safe;
    }

    // 周囲がすべて壁で囲まれている場合はプレイヤー至近の現在座標へフォールバック
    return { x: base.x, y: base.y, z: base.z };
  }

  private static trySafeStandingSpot(
    dim: Dimension,
    pos: Vector3
  ): Vector3 | null {
    const bx = Math.floor(pos.x) + 0.5;
    const bz = Math.floor(pos.z) + 0.5;
    const baseY = Math.round(pos.y);

    try {
      for (const dy of [0, 1, -1, 2, -2]) {
        const y = baseY + dy;
        const feet = dim.getBlock({ x: bx, y, z: bz });
        const head = dim.getBlock({ x: bx, y: y + 1, z: bz });
        const below = dim.getBlock({ x: bx, y: y - 1, z: bz });
        if (
          feet &&
          head &&
          below &&
          (feet.isAir || feet.isLiquid) &&
          (head.isAir || head.isLiquid) &&
          !below.isAir &&
          !below.isLiquid
        ) {
          return { x: bx, y, z: bz };
        }
      }
    } catch {
      return null;
    }
    return null;
  }

  private static findSafeGround(dim: Dimension, origin: Vector3): Vector3 {
    const standing = this.trySafeStandingSpot(dim, origin);
    if (standing) return standing;

    const baseX = Math.floor(origin.x) + 0.5;
    const baseZ = Math.floor(origin.z) + 0.5;
    const startY = Math.round(origin.y);

    try {
      for (let dy = 3; dy <= 10; dy++) {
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
      for (let dy = 3; dy <= 12; dy++) {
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

  private static getDetectablePlayers(boss: Entity, maxDistance: number): Player[] {
    const players = boss.dimension.getPlayers({
      location: boss.location,
      maxDistance,
    });
    const visible = players.filter((p) => {
      if (!p.isValid) return false;
      try {
        if (!p.hasTag(MARKED_TAG) && p.hasTag(STEALTH_TAG)) return false;
      } catch {
        // 無視
      }
      return true;
    });
    visible.sort(
      (a, b) =>
        VectorMath.lengthSq(VectorMath.sub(a.location, boss.location)) -
        VectorMath.lengthSq(VectorMath.sub(b.location, boss.location))
    );
    return visible;
  }

  private static isAlive(entity: Entity): boolean {
    const health = entity.getComponent(EntityComponentTypes.Health) as
      | EntityHealthComponent
      | undefined;
    return health ? health.currentValue > 0 : true;
  }
}
