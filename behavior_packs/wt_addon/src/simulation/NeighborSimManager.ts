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
  SIM_DIFFICULTIES,
  STEALTH_TAG,
  TRIGGER_BALANCE,
  TRION_CONFIG,
  type SimDifficultyId,
} from "../config/constants";
import { BailoutSystem } from "../core/BailoutSystem";
import { BattleStatsTracker } from "../core/BattleStatsTracker";
import { BorderFx } from "../core/BorderFx";
import { TrionManager } from "../core/TrionManager";
import { BulletSystem } from "../triggers/BulletSystem";
import { DummyBeacon } from "../triggers/DummyBeacon";
import { Escudo } from "../triggers/Escudo";
import { Raygust } from "../triggers/Raygust";
import { Shield } from "../triggers/Shield";
import { Spider } from "../triggers/Spider";
import { VectorMath } from "../utils/VectorMath";
import { BossController } from "./BossController";

export type SimState = "idle" | "running" | "cleared" | "failed";

export interface SimStatusSnapshot {
  state: SimState;
  difficulty: SimDifficultyId;
  difficultyLabel: string;
  currentWave: number;
  totalWaves: number;
  remainingEnemies: number;
  spawnOrigin: Vector3;
  defensePoint: Vector3 | null;
}

interface StuckRecord {
  lastPos: Vector3;
  stuckSeconds: number;
}

const TOTAL_WAVES = 3;
const DEFENSE_BREACH_RADIUS = 3.5;
const PARTICIPANT_JOIN_RADIUS = 96;

/**
 * ネイバー侵攻シミュレーション管理（ウェーブ制御・異次元ゲート演出・装甲閾値判定・スタック破壊）
 */
export class NeighborSimManager {
  private static state: SimState = "idle";
  private static difficulty: SimDifficultyId = "b_rank";
  private static currentWave = 0;
  private static dimensionId = "overworld";
  private static readonly activeEnemyIds = new Set<string>();
  private static readonly participantIds = new Set<string>();
  private static readonly bailedOutIds = new Set<string>();
  private static readonly stuckTracker = new Map<string, StuckRecord>();
  private static readonly ilgarCountdown = new Map<string, number>();
  private static readonly intrudingBossIds = new Set<string>();
  private static readonly scriptDamagePass = new Map<
    string,
    { count: number; expiresAtTick: number }
  >();
  private static readonly preStartHandlers: Array<() => void> = [];
  private static spawnOrigin: Vector3 = { x: 0, y: 100, z: 30 };
  private static defensePoint: Vector3 | null = null;

  static registerPreStartHandler(handler: () => void): void {
    this.preStartHandlers.push(handler);
  }

  static getState(): SimState {
    return this.state;
  }

  static getDifficulty(): SimDifficultyId {
    return this.difficulty;
  }

  static setDifficulty(id: SimDifficultyId): void {
    this.difficulty = id;
  }

  static getStatus(): SimStatusSnapshot {
    return {
      state: this.state,
      difficulty: this.difficulty,
      difficultyLabel: SIM_DIFFICULTIES[this.difficulty].label,
      currentWave: this.currentWave,
      totalWaves: TOTAL_WAVES,
      remainingEnemies: this.activeEnemyIds.size,
      spawnOrigin: { ...this.spawnOrigin },
      defensePoint: this.defensePoint ? { ...this.defensePoint } : null,
    };
  }

  /**
   * 指定座標をゲート発生源としてシミュレーションを開始する
   */
  static start(
    origin: Vector3,
    dimensionId = "overworld",
    defensePoint: Vector3 | null = null,
    starterId?: string
  ): void {
    for (const handler of this.preStartHandlers) {
      handler();
    }
    this.cleanupActiveEnemies();

    this.dimensionId = dimensionId;
    const dim = this.resolveDimension();
    this.spawnOrigin = this.findSafeGround(dim, origin);
    this.defensePoint = defensePoint ? { ...defensePoint } : null;
    this.state = "running";
    this.currentWave = 1;
    this.activeEnemyIds.clear();
    this.stuckTracker.clear();
    this.ilgarCountdown.clear();
    this.intrudingBossIds.clear();
    this.scriptDamagePass.clear();
    this.participantIds.clear();
    this.bailedOutIds.clear();

    for (const p of dim.getPlayers({
      location: this.spawnOrigin,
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
    world.sendMessage(
      `§c[ALERT] §fゲート発生！${diffDef.badge}§f シミュレーション（Wave 1）を開始します。${defNote}`
    );
    this.spawnWave(1);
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
    this.start(rawOrigin, player.dimension.id, defPt, player.id);
  }

  /**
   * シミュレーションを強制停止し、召喚済みのトリオン兵を消去する
   */
  static stop(announce = true): void {
    BattleStatsTracker.cancelSession("neighbor_sim");
    BulletSystem.clearEnemyBullets();
    Escudo.clearAll();
    Spider.clearAll();
    DummyBeacon.clearAll();
    if (this.intrudingBossIds.size > 0) {
      for (const bossId of this.intrudingBossIds) {
        BossController.removeBossById(bossId);
      }
      this.intrudingBossIds.clear();
    }
    this.cleanupActiveEnemies();
    this.state = "idle";
    this.currentWave = 0;
    this.defensePoint = null;
    this.participantIds.clear();
    this.bailedOutIds.clear();
    this.stuckTracker.clear();
    this.ilgarCountdown.clear();
    this.scriptDamagePass.clear();

    if (announce) {
      world.sendMessage(
        "§e[SYSTEM] §7ネイバー戦闘シミュレーションを終了し、残存トリオン兵を消去しました。"
      );
    }
  }

  private static spawnWave(wave: number): void {
    const dim = this.resolveDimension();
    const diffDef = SIM_DIFFICULTIES[this.difficulty];
    const composition = diffDef.waves[wave - 1] ?? diffDef.waves[diffDef.waves.length - 1];

    // 異次元ゲート開口エフェクト
    try {
      for (let i = 0; i < 12; i++) {
        const angle = (i * Math.PI * 2) / 12;
        dim.spawnParticle("minecraft:portal_reverse_particle", {
          x: this.spawnOrigin.x + Math.cos(angle) * 1.8,
          y: this.spawnOrigin.y + 1.8,
          z: this.spawnOrigin.z + Math.sin(angle) * 1.8,
        });
      }
      dim.spawnParticle("minecraft:portal_reverse_particle", {
        x: this.spawnOrigin.x,
        y: this.spawnOrigin.y + 1.5,
        z: this.spawnOrigin.z,
      });
      dim.playSound("mob.endermen.portal", this.spawnOrigin, {
        pitch: 0.75,
        volume: 1.2,
      });
      dim.playSound("beacon.deactivate", this.spawnOrigin, {
        pitch: 0.7,
        volume: 0.9,
      });
    } catch {
      // チャンク未読込時などは無視
    }

    for (const typeId of composition) {
      const candidatePos: Vector3 = {
        x: this.spawnOrigin.x + (Math.random() - 0.5) * 6,
        y: this.spawnOrigin.y,
        z: this.spawnOrigin.z + (Math.random() - 0.5) * 6,
      };
      const spawnPos = this.findSafeGround(dim, candidatePos);
      try {
        const enemy = dim.spawnEntity(typeId, spawnPos);
        this.activeEnemyIds.add(enemy.id);
      } catch (err) {
        console.warn(`[NeighborSimManager] Failed to spawn ${typeId}: ${String(err)}`);
      }
    }

    if (wave === TOTAL_WAVES && diffDef.hasBossIntrusion) {
      const bossPool = [
        BOSS_IDS.HYREIN,
        BOSS_IDS.VIZA,
        BOSS_IDS.ENEDORA,
        BOSS_IDS.GATLIN,
        BOSS_IDS.RANBANEIN,
      ] as const;
      const bossType = bossPool[Math.floor(Math.random() * bossPool.length)];
      const bossPos = this.findSafeGround(dim, this.spawnOrigin);
      try {
        const boss = dim.spawnEntity(bossType, bossPos);
        BossController.register(boss, bossType, true);
        this.activeEnemyIds.add(boss.id);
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
   * 各攻撃モジュール（Kogetsu, BulletSystem, SniperSystem）のダメージ適用直前に呼び出す
   */
  static canPenetrateArmor(target: Entity, rawDamage: number): boolean {
    const threshold = NEIGHBOR_CONFIG.ARMOR_THRESHOLD[target.typeId] ?? 0;
    if (rawDamage < threshold) {
      try {
        const hitLoc: Vector3 = {
          x: target.location.x,
          y: target.location.y + 1.1,
          z: target.location.z,
        };
        target.dimension.playSound("random.anvil_land", hitLoc, {
          pitch: 1.8,
          volume: 0.6,
        });
        target.dimension.spawnParticle("minecraft:basic_smoke_particle", hitLoc);
      } catch {
        // 無視
      }
      return false;
    }
    return true;
  }

  /**
   * Script API 側で既に装甲判定を通過した `applyDamage` 呼び出しを印付けする
   */
  static markScriptDamagePass(entityId: string): void {
    const now = system.currentTick;
    if (this.scriptDamagePass.size > 64) {
      for (const [k, v] of this.scriptDamagePass.entries()) {
        if (v.expiresAtTick < now) {
          this.scriptDamagePass.delete(k);
        }
      }
    }
    const prev = this.scriptDamagePass.get(entityId);
    const count = prev && prev.expiresAtTick >= now ? prev.count + 1 : 1;
    this.scriptDamagePass.set(entityId, { count, expiresAtTick: now + 2 });
  }

  static consumeScriptDamagePass(entityId: string): boolean {
    const now = system.currentTick;
    const entry = this.scriptDamagePass.get(entityId);
    if (!entry || entry.expiresAtTick < now || entry.count <= 0) {
      this.scriptDamagePass.delete(entityId);
      return false;
    }
    entry.count -= 1;
    if (entry.count <= 0) {
      this.scriptDamagePass.delete(entityId);
    }
    return true;
  }

  /**
   * ベイルアウト発生時の通知（全参加プレイヤー離脱による敗北判定）
   */
  static onPlayerBailout(player: Player): void {
    if (this.state !== "running") return;
    if (!this.participantIds.has(player.id)) return;
    this.bailedOutIds.add(player.id);

    const anyRemaining = Array.from(this.participantIds).some((id) => {
      if (this.bailedOutIds.has(id)) return false;
      const p = world.getAllPlayers().find((pl) => pl.id === id);
      return Boolean(p && p.isValid && p.dimension.id === this.resolveDimension().id);
    });

    if (!anyRemaining) {
      this.failMission("参加隊員全員のベイルアウトを確認。シミュレーション失敗！");
    }
  }

  static clearPlayer(playerId: string): void {
    this.participantIds.delete(playerId);
    this.bailedOutIds.delete(playerId);
    if (this.state !== "running") return;

    const dim = this.resolveDimension();
    const anyRemaining = Array.from(this.participantIds).some((id) => {
      if (this.bailedOutIds.has(id)) return false;
      const p = world.getAllPlayers().find((pl) => pl.id === id);
      return Boolean(p && p.isValid && p.dimension.id === dim.id);
    });
    if (!anyRemaining) {
      this.failMission("参加隊員の離脱によりシミュレーションを終了しました。");
    }
  }

  /**
   * main.ts の低頻度ループ（20ティック＝1秒ごと）から呼び出す
   */
  static tick(): void {
    if (this.state !== "running") return;

    const dim = this.resolveDimension();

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
      if (!enemy || !enemy.isValid || !this.isAlive(enemy)) {
        this.activeEnemyIds.delete(id);
        this.stuckTracker.delete(id);
        this.ilgarCountdown.delete(id);
        BattleStatsTracker.recordKill("neighbor_sim");
        continue;
      }

      // 防衛拠点への侵入判定
      if (this.defensePoint) {
        const distToDef = VectorMath.distance(enemy.location, this.defensePoint);
        if (distToDef <= DEFENSE_BREACH_RADIUS) {
          this.failMission("防衛拠点へのネイバー侵入を許しました！シミュレーション失敗！");
          return;
        }
      }

      aliveEnemies.push(enemy);
      if (enemy.typeId === NEIGHBOR_IDS.DOG) {
        aliveDogs.push(enemy);
      } else if (enemy.typeId === NEIGHBOR_IDS.IDRA) {
        aliveIdras.push(enemy);
      }
    }

    // 同一1Hzティック内の全敵がプレイヤー一覧・ステルス判定を共有し、重複getPlayers/hasTagクエリを削減
    const detectableByDim = new Map<string, Player[]>();
    const getDimDetectables = (enemy: Entity): Player[] => {
      const dimId = enemy.dimension.id;
      let list = detectableByDim.get(dimId);
      if (!list) {
        list = this.collectDetectablePlayersInDim(enemy.dimension);
        detectableByDim.set(dimId, list);
      }
      return list;
    };

    for (const enemy of aliveEnemies) {
      if (enemy.typeId === NEIGHBOR_IDS.BAMSTER) {
        const visibleTargets = this.getDetectablePlayers(
          enemy,
          NEIGHBOR_CONFIG.BAMSTER_CANNON.maxRange,
          getDimDetectables(enemy)
        );

        // バムスターの遠距離砲撃（25%確率／秒）
        if (
          visibleTargets.length > 0 &&
          Math.random() < NEIGHBOR_CONFIG.BAMSTER_CANNON.fireChancePerSecond
        ) {
          BulletSystem.spawnEnemyShot(enemy, visibleTargets[0], "cannon");
        }

        // 大型Mob（バムスター）の路地スタック対策（3秒以上移動停滞で前方ブロックを小規模破砕）
        this.handleBamsterStuck(enemy, visibleTargets[0]);
      } else if (enemy.typeId === NEIGHBOR_IDS.ILGAR) {
        if (this.tickIlgarBehavior(enemy, getDimDetectables(enemy))) {
          continue;
        }
      } else if (enemy.typeId === NEIGHBOR_IDS.IDRA) {
        this.tickIdraBehavior(enemy, aliveIdras, getDimDetectables(enemy));
      } else if (enemy.typeId === NEIGHBOR_IDS.DOG) {
        this.tickDogBehavior(enemy, aliveDogs);
      } else if (enemy.typeId === NEIGHBOR_IDS.BANDER) {
        this.tickBanderBehavior(enemy, getDimDetectables(enemy));
      } else if (enemy.typeId === NEIGHBOR_IDS.RAD) {
        this.tickRadBehavior(enemy, getDimDetectables(enemy));
      }
    }

    if (this.activeEnemyIds.size === 0) {
      if (this.currentWave < TOTAL_WAVES) {
        this.currentWave++;
        world.sendMessage(
          `§e[SYSTEM] §fWave ${this.currentWave - 1} 殲滅完了。次のゲートが開きます... (Wave ${this.currentWave}/${TOTAL_WAVES})`
        );
        this.spawnWave(this.currentWave);
      } else {
        this.state = "cleared";
        this.defensePoint = null;
        this.stuckTracker.clear();
        this.ilgarCountdown.clear();
        world.sendMessage("§a[MISSION CLEAR] §f全ネイバーの撃破を確認しました！");
        BattleStatsTracker.finishSession("neighbor_sim", true, system.currentTick);
        for (const p of dim.getPlayers()) {
          try {
            p.playSound("random.levelup", { pitch: 1.2, volume: 0.85 });
          } catch {
            // 無視
          }
        }
      }
    }
  }

  private static failMission(reason: string): void {
    BulletSystem.clearEnemyBullets();
    Escudo.clearAll();
    Spider.clearAll();
    DummyBeacon.clearAll();
    if (this.intrudingBossIds.size > 0) {
      for (const bossId of this.intrudingBossIds) {
        BossController.removeBossById(bossId);
      }
      this.intrudingBossIds.clear();
    }
    this.cleanupActiveEnemies();
    this.state = "failed";
    this.defensePoint = null;
    this.stuckTracker.clear();
    this.ilgarCountdown.clear();
    world.sendMessage(`§c[MISSION FAILED] §f${reason}`);
    BattleStatsTracker.finishSession("neighbor_sim", false, system.currentTick);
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
    dimDetectables: Player[]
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

    const visibleTargets = this.getDetectablePlayers(
      enemy,
      cfg.fireRange,
      dimDetectables
    );
    const fireChance = isCooperating ? cfg.coopFireChance : cfg.soloFireChance;
    if (visibleTargets.length > 0 && Math.random() < fireChance) {
      BulletSystem.spawnEnemyShot(enemy, visibleTargets[0], "homing");
    }
  }

  private static tickBanderBehavior(
    enemy: Entity,
    dimDetectables: Player[]
  ): void {
    const cfg = NEIGHBOR_CONFIG.BANDER;
    const visibleTargets = this.getDetectablePlayers(
      enemy,
      cfg.maxRange,
      dimDetectables
    );
    if (visibleTargets.length > 0 && Math.random() < cfg.fireChancePerSecond) {
      const target = visibleTargets[0];
      const offsets = [-cfg.spreadAngleRad, 0, cfg.spreadAngleRad];
      for (let i = 0; i < offsets.length; i++) {
        BulletSystem.spawnEnemyShot(enemy, target, "cannon", {
          yawOffsetRad: offsets[i],
          skipTelegraph: i !== 1,
        });
      }
    }
  }

  private static tickRadBehavior(enemy: Entity, dimDetectables: Player[]): void {
    const cfg = NEIGHBOR_CONFIG.RAD;
    const targets = this.getDetectablePlayers(
      enemy,
      cfg.disruptRange,
      dimDetectables
    );
    if (targets.length === 0 || Math.random() >= cfg.disruptChancePerSecond) return;

    const target = targets[0];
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
    dimDetectables: Player[]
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
    if (remainSec === undefined && hpRatio <= cfg.selfDestructHpRatio) {
      remainSec = cfg.selfDestructSeconds;
      this.ilgarCountdown.set(enemy.id, remainSec);
      world.sendMessage(
        "§c[ALERT] §fイルガーが§4自爆モード§fへ移行！3秒以内に撃破または退避せよ！"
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

    if (remainSec !== undefined) {
      try {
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

      const nextSec = remainSec - 1;
      if (nextSec <= 0) {
        this.detonateIlgar(enemy);
        return true;
      }
      this.ilgarCountdown.set(enemy.id, nextSec);
      return false;
    }

    const visibleTargets = this.getDetectablePlayers(
      enemy,
      cfg.bombRange,
      dimDetectables
    );
    if (visibleTargets.length > 0 && Math.random() < cfg.bombChancePerSecond) {
      BulletSystem.spawnEnemyShot(enemy, visibleTargets[0], "cannon");
    }
    return false;
  }

  private static detonateIlgar(enemy: Entity): void {
    const cfg = NEIGHBOR_CONFIG.ILGAR;
    const center = { ...enemy.location };
    const dim = enemy.dimension;

    this.activeEnemyIds.delete(enemy.id);
    this.ilgarCountdown.delete(enemy.id);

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
      if (!p.isValid) continue;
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

  private static collectDetectablePlayersInDim(dim: Dimension): Player[] {
    return dim.getPlayers().filter((p) => {
      if (!p.isValid) return false;
      try {
        if (!p.hasTag(MARKED_TAG) && p.hasTag(STEALTH_TAG)) return false;
      } catch {
        // 無視
      }
      return true;
    });
  }

  private static getDetectablePlayers(
    enemy: Entity,
    maxDistance: number,
    dimDetectables?: Player[]
  ): Player[] {
    const maxDistSq = maxDistance * maxDistance;
    const enemyLoc = enemy.location;
    const pool = dimDetectables ?? this.collectDetectablePlayersInDim(enemy.dimension);

    const visible: Array<{ player: Player; distSq: number }> = [];
    for (const p of pool) {
      if (!p.isValid) continue;
      const distSq = VectorMath.lengthSq(VectorMath.sub(p.location, enemyLoc));
      if (distSq <= maxDistSq) {
        visible.push({ player: p, distSq });
      }
    }
    visible.sort((a, b) => a.distSq - b.distSq);
    return visible.map((v) => v.player);
  }

  private static isAlive(entity: Entity): boolean {
    const health = entity.getComponent(EntityComponentTypes.Health) as
      | EntityHealthComponent
      | undefined;
    return health ? health.currentValue > 0 : true;
  }

  private static cleanupActiveEnemies(): void {
    for (const id of Array.from(this.activeEnemyIds)) {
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
