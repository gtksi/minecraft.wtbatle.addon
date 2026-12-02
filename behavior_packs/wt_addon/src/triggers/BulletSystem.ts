import {
  Dimension,
  Entity,
  EntityComponentTypes,
  EntityDamageCause,
  EntityHealthComponent,
  Player,
  Vector3,
  system,
  world,
} from "@minecraft/server";
import {
  NEIGHBOR_CONFIG,
  PARTICLE_IDS,
  TRIGGER_BALANCE,
  TRION_CONFIG,
  UTILITY_ENTITY_IDS,
} from "../config/constants";
import { BailoutSystem } from "../core/BailoutSystem";
import { BorderFx } from "../core/BorderFx";
import { CombatResolver } from "../core/CombatResolver";
import { TrionManager } from "../core/TrionManager";
import { BossController } from "../simulation/BossController";
import { NeighborSimManager } from "../simulation/NeighborSimManager";
import { RankWarManager } from "../simulation/RankWarManager";
import { StageRepairManager } from "../stage/StageRepairManager";
import { computeExplosionIncomingOrigin } from "../utils/CombatMath";
import { buildSpatialQueryClusters } from "../utils/SpiderMath";
import { VectorMath } from "../utils/VectorMath";
import { type CompositeBulletKind, COMPOSITE_META } from "../utils/CompositeBullet";
import { Bagworm } from "./Bagworm";
import { Chameleon } from "./Chameleon";
import { Raygust } from "./Raygust";
import { Shield } from "./Shield";
import { Starmaker } from "./Starmaker";
import { ViperSelector } from "./ViperSelector";

type BulletKind =
  | "asteroid"
  | "hound"
  | "viper"
  | "meteora"
  | "tomahawk"
  | "salamander"
  | "gimlet"
  | "starmaker"
  | "lead_bullet"
  | "enemy_cannon"
  | "enemy_homing";

export type EnemyShotKind = "cannon" | "homing";

export interface EnemyShotOptions {
  skipTelegraph?: boolean;
  yawOffsetRad?: number;
  pitchOffsetRad?: number;
}

export interface VirtualBullet {
  kind: BulletKind;
  ownerId: string;
  dimensionId: string;
  position: Vector3;
  velocity: Vector3;
  ageTicks: number;
  maxTicks: number;
  damage: number;
  hitRadius: number;
  isEnemyShot: boolean;
  hasAmbush?: boolean;
  explosive?: boolean;
  blastDamage?: number;
  explosionRadius?: number;
  shieldBlastMultiplier?: number;
  shieldPierceMultiplier?: number;
  homingCfg?: {
    range: number;
    turnRate: number;
    speed: number;
  };
  bezier?: {
    p0: Vector3;
    p1: Vector3;
    p2: Vector3;
    p3: Vector3;
  };
}

interface CachedTargetEntry {
  entity: Entity;
  id: string;
  x: number;
  y: number;
  z: number;
  height: number;
  isPlayer: boolean;
  isBailingOut: boolean;
  cloaked: boolean;
}

const MAX_ACTIVE_BULLETS = 80;

/**
 * 仮想弾丸エンジン（アステロイド・ハウンド・バイパー ＋ トリオン兵砲撃・誘導弾）
 * 「トリオンキューブ展開 → 分割射出」の2段演出と 20Hz 弾道・誘導・当たり判定を担う。
 */
export class BulletSystem {
  private static readonly bullets: VirtualBullet[] = [];
  private static readonly cooldowns = new Map<string, number>();
  private static readonly pendingEnemyShots = new Map<string, Set<number>>();
  private static readonly pendingLaunchHandles = new Map<string, Set<number>>();

  private static schedulePlayerLaunch(
    player: Player,
    delayTicks: number,
    onFire: () => void
  ): void {
    const playerId = player.id;
    let handle = -1;
    handle = system.runTimeout(() => {
      const set = this.pendingLaunchHandles.get(playerId);
      if (set) {
        set.delete(handle);
        if (set.size === 0) {
          this.pendingLaunchHandles.delete(playerId);
        }
      }
      if (
        !player.isValid ||
        BailoutSystem.isBailingOut(playerId) ||
        CombatResolver.hasSlownessSource(playerId, "cube")
      ) {
        return;
      }
      onFire();
    }, delayTicks);

    let set = this.pendingLaunchHandles.get(playerId);
    if (!set) {
      set = new Set<number>();
      this.pendingLaunchHandles.set(playerId, set);
    }
    set.add(handle);
  }

  static clearPendingLaunches(playerId?: string): void {
    if (playerId) {
      const set = this.pendingLaunchHandles.get(playerId);
      if (!set) return;
      for (const h of set) {
        try {
          system.clearRun(h);
        } catch {
          // 無視
        }
      }
      this.pendingLaunchHandles.delete(playerId);
      return;
    }
    for (const set of this.pendingLaunchHandles.values()) {
      for (const h of set) {
        try {
          system.clearRun(h);
        } catch {
          // 無視
        }
      }
    }
    this.pendingLaunchHandles.clear();
  }

  private static registerPendingEnemyShot(entityId: string, handle: number): void {
    let set = this.pendingEnemyShots.get(entityId);
    if (!set) {
      set = new Set<number>();
      this.pendingEnemyShots.set(entityId, set);
    }
    set.add(handle);
  }

  private static unregisterPendingEnemyShot(entityId: string, handle: number): void {
    const set = this.pendingEnemyShots.get(entityId);
    if (!set) return;
    set.delete(handle);
    if (set.size === 0) {
      this.pendingEnemyShots.delete(entityId);
    }
  }

  /**
   * レッドバレット等による敵の遠距離攻撃チャージ（テレグラフ）を強制中断する
   */
  static interruptEnemyCast(entityId: string): boolean {
    const handles = this.pendingEnemyShots.get(entityId);
    if (!handles || handles.size === 0) return false;
    for (const handle of handles) {
      try {
        system.clearRun(handle);
      } catch {
        // 無視
      }
    }
    this.pendingEnemyShots.delete(entityId);
    return true;
  }

  private static clearAllPendingEnemyShots(): void {
    for (const handles of this.pendingEnemyShots.values()) {
      for (const handle of handles) {
        try {
          system.clearRun(handle);
        } catch {
          // 無視
        }
      }
    }
    this.pendingEnemyShots.clear();
  }

  private static removeBulletAt(index: number): void {
    const last = this.bullets.length - 1;
    if (index < 0 || index > last) return;
    if (index !== last) {
      this.bullets[index] = this.bullets[last];
    }
    this.bullets.pop();
  }

  private static enqueueBullet(bullet: VirtualBullet): void {
    while (this.bullets.length >= MAX_ACTIVE_BULLETS) {
      let oldestIdx = 0;
      for (let i = 1; i < this.bullets.length; i++) {
        if (this.bullets[i].ageTicks > this.bullets[oldestIdx].ageTicks) {
          oldestIdx = i;
        }
      }
      this.removeBulletAt(oldestIdx);
    }
    this.bullets.push(bullet);
  }

  private static readonly LINKED_COOLDOWN_KEYS: Record<string, ReadonlyArray<string>> = {
    asteroid: ["asteroid", "composite_gimlet"],
    hound: ["hound", "composite_salamander", "composite_gimlet"],
    viper: ["viper", "composite_tomahawk", "composite_gimlet"],
    meteora: ["meteora", "composite_tomahawk", "composite_salamander"],
    composite_tomahawk: ["composite_tomahawk", "meteora", "viper"],
    composite_salamander: ["composite_salamander", "meteora", "hound"],
    composite_gimlet: ["composite_gimlet", "asteroid", "hound", "viper"],
  };

  private static isOnCooldown(playerId: string, key: string): boolean {
    const now = system.currentTick;
    const readyAt = this.cooldowns.get(`${playerId}:${key}`) ?? 0;
    return now < readyAt;
  }

  private static setCooldown(
    playerId: string,
    key: string,
    cooldownTicks: number
  ): void {
    const until = system.currentTick + cooldownTicks;
    const keys = this.LINKED_COOLDOWN_KEYS[key] ?? [key];
    for (const k of keys) {
      const mapKey = `${playerId}:${k}`;
      const prev = this.cooldowns.get(mapKey) ?? 0;
      if (until > prev) {
        this.cooldowns.set(mapKey, until);
      }
    }
  }

  static spawnAsteroid(player: Player): boolean {
    const cfg = TRIGGER_BALANCE.ASTEROID;
    if (this.isOnCooldown(player.id, "asteroid")) {
      return false;
    }
    if (!TrionManager.trySpend(player, cfg.trionCost)) {
      BorderFx.notifyInsufficientTrion(player, "ASTEROID");
      return false;
    }
    this.setCooldown(player.id, "asteroid", cfg.cooldownTicks);
    const shotAmbush =
      Chameleon.isActive(player) || CombatResolver.hasAmbushWindow(player.id);

    // 1段目: 前方にトリオンキューブを展開
    const preHead = player.getHeadLocation();
    const preBasis = VectorMath.buildBasis(player.getViewDirection());
    const cubeCenter = VectorMath.localToWorld(preHead, preBasis, {
      x: 0,
      y: -0.05,
      z: 1.05,
    });
    BorderFx.spawnCubeFormation(
      player.dimension,
      cubeCenter,
      preBasis.right,
      preBasis.up,
      cfg.burstCount
    );

    // 2段目: 分割発射
    this.schedulePlayerLaunch(player, cfg.deployDelayTicks, () => {
      const head = player.getHeadLocation();
      const basis = VectorMath.buildBasis(player.getViewDirection());

      for (let i = 0; i < cfg.burstCount; i++) {
        const offsetX = (i - (cfg.burstCount - 1) / 2) * 0.42;
        const offsetY = i % 2 === 0 ? 0.12 : -0.1;
        const spawnPos = VectorMath.localToWorld(head, basis, {
          x: offsetX,
          y: offsetY,
          z: 1.15,
        });

        this.enqueueBullet({
          kind: "asteroid",
          ownerId: player.id,
          dimensionId: player.dimension.id,
          position: spawnPos,
          velocity: VectorMath.scale(basis.forward, cfg.speed),
          ageTicks: 0,
          maxTicks: cfg.maxLifetimeTicks,
          damage: cfg.damage,
          hitRadius: cfg.hitRadius,
          isEnemyShot: false,
          hasAmbush: shotAmbush || undefined,
        });
      }

      try {
        player.dimension.playSound("firework.launch", head, {
          pitch: 1.95,
          volume: 0.7,
        });
        player.dimension.playSound("beacon.power", head, {
          pitch: 2.0,
          volume: 0.45,
        });
      } catch {
        // 無視
      }
    });

    return true;
  }

  static spawnHound(player: Player): boolean {
    const cfg = TRIGGER_BALANCE.HOUND;
    if (this.isOnCooldown(player.id, "hound")) {
      return false;
    }
    if (!TrionManager.trySpend(player, cfg.trionCost)) {
      BorderFx.notifyInsufficientTrion(player, "HOUND");
      return false;
    }
    this.setCooldown(player.id, "hound", cfg.cooldownTicks);
    const shotAmbush =
      Chameleon.isActive(player) || CombatResolver.hasAmbushWindow(player.id);

    const preHead = player.getHeadLocation();
    const preBasis = VectorMath.buildBasis(player.getViewDirection());
    const cubeCenter = VectorMath.localToWorld(preHead, preBasis, {
      x: 0,
      y: 0.15,
      z: 1.0,
    });
    BorderFx.spawnCubeFormation(
      player.dimension,
      cubeCenter,
      preBasis.right,
      preBasis.up,
      cfg.burstCount
    );

    this.schedulePlayerLaunch(player, cfg.deployDelayTicks, () => {
      const head = player.getHeadLocation();
      const basis = VectorMath.buildBasis(player.getViewDirection());

      for (let i = 0; i < cfg.burstCount; i++) {
        const side = i === 0 ? -0.58 : 0.58;
        const spawnPos = VectorMath.localToWorld(head, basis, {
          x: side,
          y: 0.24,
          z: 1.05,
        });
        const initialDir = VectorMath.normalize(
          VectorMath.add(
            basis.forward,
            VectorMath.add(
              VectorMath.scale(basis.right, side * 0.25),
              VectorMath.scale(basis.up, 0.12)
            )
          )
        );

        this.enqueueBullet({
          kind: "hound",
          ownerId: player.id,
          dimensionId: player.dimension.id,
          position: spawnPos,
          velocity: VectorMath.scale(initialDir, cfg.speed),
          ageTicks: 0,
          maxTicks: cfg.maxLifetimeTicks,
          damage: cfg.damage,
          hitRadius: cfg.hitRadius,
          isEnemyShot: false,
          hasAmbush: shotAmbush || undefined,
        });
      }

      try {
        player.dimension.playSound("respawn_anchor.charge", head, {
          pitch: 1.95,
          volume: 0.65,
        });
        player.dimension.playSound("firework.launch", head, {
          pitch: 1.75,
          volume: 0.65,
        });
      } catch {
        // 無視
      }
    });

    return true;
  }

  static spawnViper(player: Player): boolean {
    const cfg = TRIGGER_BALANCE.VIPER;
    if (this.isOnCooldown(player.id, "viper")) {
      return false;
    }
    if (!TrionManager.trySpend(player, cfg.trionCost)) {
      BorderFx.notifyInsufficientTrion(player, "VIPER");
      return false;
    }
    this.setCooldown(player.id, "viper", cfg.cooldownTicks);
    const shotAmbush =
      Chameleon.isActive(player) || CombatResolver.hasAmbushWindow(player.id);

    const preset = ViperSelector.getCurrentPreset(player);
    const preHead = player.getHeadLocation();
    const preBasis = VectorMath.buildBasis(player.getViewDirection());
    const cubeCenter = VectorMath.localToWorld(preHead, preBasis, {
      x: 0,
      y: 0.05,
      z: 1.05,
    });
    BorderFx.spawnCubeFormation(
      player.dimension,
      cubeCenter,
      preBasis.right,
      preBasis.up,
      cfg.burstCount
    );

    this.schedulePlayerLaunch(player, cfg.deployDelayTicks, () => {
      const head = player.getHeadLocation();
      const basis = VectorMath.buildBasis(player.getViewDirection());

      for (let i = 0; i < cfg.burstCount; i++) {
        const lane = i - (cfg.burstCount - 1) / 2;
        const signX = preset.id === "pincer" && lane < 0 ? -1 : 1;
        const offsetX = lane * preset.spreadScale;
        const offsetY = Math.abs(lane) * 0.35;

        const p0 = VectorMath.localToWorld(head, basis, {
          x: preset.p0.x * signX + offsetX * 0.4,
          y: preset.p0.y + offsetY * 0.3,
          z: preset.p0.z,
        });
        const p1 = VectorMath.localToWorld(head, basis, {
          x: preset.p1.x * signX + offsetX,
          y: preset.p1.y + offsetY,
          z: preset.p1.z,
        });
        const p2 = VectorMath.localToWorld(head, basis, {
          x: preset.p2.x * signX + offsetX * 0.7,
          y: preset.p2.y + offsetY * 0.5,
          z: preset.p2.z,
        });
        const p3 = VectorMath.localToWorld(head, basis, {
          x: preset.p3.x * signX + offsetX * 0.2,
          y: preset.p3.y,
          z: preset.p3.z,
        });

        this.enqueueBullet({
          kind: "viper",
          ownerId: player.id,
          dimensionId: player.dimension.id,
          position: p0,
          velocity: VectorMath.scale(basis.forward, 1.0),
          ageTicks: 0,
          maxTicks: cfg.durationTicks,
          damage: cfg.damage,
          hitRadius: cfg.hitRadius,
          isEnemyShot: false,
          hasAmbush: shotAmbush || undefined,
          bezier: { p0, p1, p2, p3 },
        });
      }

      try {
        player.dimension.playSound("trident.riptide_1", head, {
          pitch: 1.95,
          volume: 0.7,
        });
        player.dimension.playSound("chime.amethyst_block", head, {
          pitch: 1.75,
          volume: 0.65,
        });
      } catch {
        // 無視
      }
    });

    return true;
  }

  static spawnMeteora(player: Player): boolean {
    const cfg = TRIGGER_BALANCE.METEORA;
    if (this.isOnCooldown(player.id, "meteora")) {
      return false;
    }
    if (!TrionManager.trySpend(player, cfg.trionCost)) {
      BorderFx.notifyInsufficientTrion(player, "METEORA");
      return false;
    }
    this.setCooldown(player.id, "meteora", cfg.cooldownTicks);
    const shotAmbush =
      Chameleon.isActive(player) || CombatResolver.hasAmbushWindow(player.id);

    const preHead = player.getHeadLocation();
    const preBasis = VectorMath.buildBasis(player.getViewDirection());
    const cubeCenter = VectorMath.localToWorld(preHead, preBasis, {
      x: 0,
      y: 0.05,
      z: 1.05,
    });
    BorderFx.spawnCubeFormation(
      player.dimension,
      cubeCenter,
      preBasis.right,
      preBasis.up,
      cfg.burstCount
    );

    this.schedulePlayerLaunch(player, cfg.deployDelayTicks, () => {
      const head = player.getHeadLocation();
      const basis = VectorMath.buildBasis(player.getViewDirection());

      for (let i = 0; i < cfg.burstCount; i++) {
        const offsetX = (i - (cfg.burstCount - 1) / 2) * 0.52;
        const spawnPos = VectorMath.localToWorld(head, basis, {
          x: offsetX,
          y: 0.08,
          z: 1.15,
        });
        const aimDir = VectorMath.normalize(
          VectorMath.add(
            basis.forward,
            VectorMath.scale(basis.right, offsetX * 0.14)
          )
        );

        this.enqueueBullet({
          kind: "meteora",
          ownerId: player.id,
          dimensionId: player.dimension.id,
          position: spawnPos,
          velocity: VectorMath.scale(aimDir, cfg.speed),
          ageTicks: 0,
          maxTicks: cfg.maxLifetimeTicks,
          damage: cfg.damage,
          hitRadius: cfg.hitRadius,
          isEnemyShot: false,
          hasAmbush: shotAmbush || undefined,
        });
      }

      try {
        player.dimension.playSound("firework.launch", head, {
          pitch: 1.35,
          volume: 0.8,
        });
        player.dimension.playSound("respawn_anchor.charge", head, {
          pitch: 1.65,
          volume: 0.55,
        });
      } catch {
        // 無視
      }
    });

    return true;
  }

  /**
   * 合成弾（トマホーク／サラマンダー／ギムレット）を発射する
   */
  static spawnComposite(player: Player, kind: CompositeBulletKind): boolean {
    const compCfg = TRIGGER_BALANCE.COMPOSITE[kind];
    const cdKey = `composite_${kind}`;
    if (this.isOnCooldown(player.id, cdKey)) {
      return false;
    }
    if (!TrionManager.trySpend(player, compCfg.trionCost)) {
      BorderFx.notifyInsufficientTrion(player, COMPOSITE_META[kind].shortTag);
      return false;
    }
    this.setCooldown(player.id, cdKey, compCfg.cooldownTicks);
    const shotAmbush =
      Chameleon.isActive(player) || CombatResolver.hasAmbushWindow(player.id);

    const preHead = player.getHeadLocation();
    const preBasis = VectorMath.buildBasis(player.getViewDirection());
    const upperCube = VectorMath.localToWorld(preHead, preBasis, { x: -0.25, y: 0.18, z: 1.05 });
    const lowerCube = VectorMath.localToWorld(preHead, preBasis, { x: 0.25, y: -0.05, z: 1.05 });
    BorderFx.spawnCubeFormation(player.dimension, upperCube, preBasis.right, preBasis.up, compCfg.burstCount);
    BorderFx.spawnCubeFormation(player.dimension, lowerCube, preBasis.right, preBasis.up, compCfg.burstCount);
    BorderFx.notifyOperator(
      player,
      `§dCOMPOSITE FIRE§7 — §f${COMPOSITE_META[kind].label}§7 を合成展開！`,
      "info",
      false
    );

    this.schedulePlayerLaunch(player, compCfg.deployDelayTicks, () => {
      const head = player.getHeadLocation();
      const basis = VectorMath.buildBasis(player.getViewDirection());

      if (kind === "tomahawk") {
        const tomCfg = TRIGGER_BALANCE.COMPOSITE.tomahawk;
        const preset = ViperSelector.getCurrentPreset(player);
        for (let i = 0; i < tomCfg.burstCount; i++) {
          const lane = i - (tomCfg.burstCount - 1) / 2;
          const signX = preset.id === "pincer" && lane < 0 ? -1 : 1;
          const offsetX = lane * preset.spreadScale;
          const offsetY = Math.abs(lane) * 0.35;
          const p0 = VectorMath.localToWorld(head, basis, {
            x: preset.p0.x * signX + offsetX * 0.4,
            y: preset.p0.y + offsetY * 0.3,
            z: preset.p0.z,
          });
          const p1 = VectorMath.localToWorld(head, basis, {
            x: preset.p1.x * signX + offsetX,
            y: preset.p1.y + offsetY,
            z: preset.p1.z,
          });
          const p2 = VectorMath.localToWorld(head, basis, {
            x: preset.p2.x * signX + offsetX * 0.7,
            y: preset.p2.y + offsetY * 0.5,
            z: preset.p2.z,
          });
          const p3 = VectorMath.localToWorld(head, basis, {
            x: preset.p3.x * signX + offsetX * 0.2,
            y: preset.p3.y,
            z: preset.p3.z,
          });

          this.enqueueBullet({
            kind: "tomahawk",
            ownerId: player.id,
            dimensionId: player.dimension.id,
            position: p0,
            velocity: VectorMath.scale(basis.forward, 1.0),
            ageTicks: 0,
            maxTicks: tomCfg.durationTicks,
            damage: tomCfg.damage,
            hitRadius: tomCfg.hitRadius,
            isEnemyShot: false,
            hasAmbush: shotAmbush || undefined,
            explosive: true,
            blastDamage: tomCfg.blastDamage,
            explosionRadius: tomCfg.blastRadius,
            shieldBlastMultiplier: tomCfg.shieldBlastMultiplier,
            bezier: { p0, p1, p2, p3 },
          });
        }
      } else if (kind === "salamander") {
        const salCfg = TRIGGER_BALANCE.COMPOSITE.salamander;
        for (let i = 0; i < salCfg.burstCount; i++) {
          const offsetX = (i === 0 ? -1 : 1) * 0.65;
          const spawnPos = VectorMath.localToWorld(head, basis, { x: offsetX, y: 0.28, z: 1.1 });
          const launchDir = VectorMath.normalize(
            VectorMath.add(basis.forward, VectorMath.scale(basis.right, offsetX * 0.25))
          );
          this.enqueueBullet({
            kind: "salamander",
            ownerId: player.id,
            dimensionId: player.dimension.id,
            position: spawnPos,
            velocity: VectorMath.scale(launchDir, salCfg.speed),
            ageTicks: 0,
            maxTicks: salCfg.maxLifetimeTicks,
            damage: salCfg.damage,
            hitRadius: salCfg.hitRadius,
            isEnemyShot: false,
            hasAmbush: shotAmbush || undefined,
            explosive: true,
            blastDamage: salCfg.blastDamage,
            explosionRadius: salCfg.blastRadius,
            shieldBlastMultiplier: salCfg.shieldBlastMultiplier,
            homingCfg: {
              range: salCfg.homingRange,
              turnRate: salCfg.turnRate,
              speed: salCfg.speed,
            },
          });
        }
      } else {
        const gimCfg = TRIGGER_BALANCE.COMPOSITE.gimlet;
        for (let i = 0; i < gimCfg.burstCount; i++) {
          const offsetX = (i - (gimCfg.burstCount - 1) / 2) * 0.22;
          const spawnPos = VectorMath.localToWorld(head, basis, { x: offsetX, y: 0.04, z: 1.15 });
          this.enqueueBullet({
            kind: "gimlet",
            ownerId: player.id,
            dimensionId: player.dimension.id,
            position: spawnPos,
            velocity: VectorMath.scale(basis.forward, gimCfg.speed),
            ageTicks: 0,
            maxTicks: gimCfg.maxLifetimeTicks,
            damage: gimCfg.damage,
            hitRadius: gimCfg.hitRadius,
            isEnemyShot: false,
            hasAmbush: shotAmbush || undefined,
            shieldPierceMultiplier: gimCfg.shieldPierceBonus,
          });
        }
      }

      try {
        player.dimension.playSound("firework.launch", head, { pitch: 1.5, volume: 0.9 });
        player.dimension.playSound("beacon.activate", head, { pitch: 1.85, volume: 0.65 });
      } catch {
        // 無視
      }
    });

    return true;
  }

  /**
   * スタアメーカー（マーキング弾オプション）を発射する
   */
  static spawnStarmaker(player: Player): boolean {
    const cfg = TRIGGER_BALANCE.STARMAKER;
    if (this.isOnCooldown(player.id, "starmaker")) {
      return false;
    }
    if (!TrionManager.trySpend(player, cfg.trionCost)) {
      BorderFx.notifyInsufficientTrion(player, "STARMAKER");
      return false;
    }
    this.setCooldown(player.id, "starmaker", cfg.cooldownTicks);
    const shotAmbush =
      Chameleon.isActive(player) || CombatResolver.hasAmbushWindow(player.id);

    const head = player.getHeadLocation();
    const basis = VectorMath.buildBasis(player.getViewDirection());
    const spawnPos = VectorMath.localToWorld(head, basis, { x: 0, y: 0.05, z: 1.15 });

    this.enqueueBullet({
      kind: "starmaker",
      ownerId: player.id,
      dimensionId: player.dimension.id,
      position: spawnPos,
      velocity: VectorMath.scale(basis.forward, cfg.speed),
      ageTicks: 0,
      maxTicks: cfg.maxLifetimeTicks,
      damage: cfg.damage,
      hitRadius: cfg.hitRadius,
      isEnemyShot: false,
      hasAmbush: shotAmbush || undefined,
    });

    try {
      player.dimension.playSound("chime.amethyst_block", head, {
        pitch: 1.9,
        volume: 0.85,
      });
    } catch {
      // 無視
    }

    return true;
  }

  /**
   * レッドバレット（鉛弾）：シールドを素通りして重りを付与する拘束オプショントリガー
   */
  static spawnLeadBullet(player: Player): boolean {
    const cfg = TRIGGER_BALANCE.LEAD_BULLET;
    if (this.isOnCooldown(player.id, "lead_bullet")) {
      return false;
    }
    if (!TrionManager.trySpend(player, cfg.trionCost)) {
      BorderFx.notifyInsufficientTrion(player, "LEAD BULLET");
      return false;
    }
    this.setCooldown(player.id, "lead_bullet", cfg.cooldownTicks);
    const shotAmbush =
      Chameleon.isActive(player) || CombatResolver.hasAmbushWindow(player.id);

    const head = player.getHeadLocation();
    const basis = VectorMath.buildBasis(player.getViewDirection());
    const spawnPos = VectorMath.localToWorld(head, basis, { x: 0, y: 0.04, z: 1.15 });

    this.enqueueBullet({
      kind: "lead_bullet",
      ownerId: player.id,
      dimensionId: player.dimension.id,
      position: spawnPos,
      velocity: VectorMath.scale(basis.forward, cfg.speed),
      ageTicks: 0,
      maxTicks: cfg.maxLifetimeTicks,
      damage: cfg.damage,
      hitRadius: cfg.hitRadius,
      isEnemyShot: false,
      hasAmbush: shotAmbush || undefined,
    });

    try {
      player.dimension.playSound("firework.launch", head, {
        pitch: 0.85,
        volume: 0.85,
      });
    } catch {
      // 無視
    }

    return true;
  }

  /**
   * トリオン兵・ボス専用の遠距離砲撃・誘導弾を発射する
   * 通常時は溜め演出・警告音の後に自爆防止オフセット位置から射出する。
   * ボス側で既にテレグラフ済みの場合は `options.skipTelegraph = true` で即時射出可能。
   */
  static spawnEnemyShot(
    attacker: Entity,
    target: Entity,
    shotKind: EnemyShotKind = "cannon",
    options?: EnemyShotOptions
  ): void {
    if (!attacker.isValid || !target.isValid) return;

    const isCannon = shotKind === "cannon";
    const telegraphTicks = options?.skipTelegraph
      ? 0
      : isCannon
        ? NEIGHBOR_CONFIG.BAMSTER_CANNON.telegraphTicks
        : NEIGHBOR_CONFIG.ENEMY_HOMING.telegraphTicks;
    const heightOffset = isCannon
      ? NEIGHBOR_CONFIG.BAMSTER_CANNON.muzzleHeightOffset
      : NEIGHBOR_CONFIG.ENEMY_HOMING.muzzleHeightOffset;
    const forwardOffset = isCannon
      ? NEIGHBOR_CONFIG.BAMSTER_CANNON.muzzleForwardOffset
      : NEIGHBOR_CONFIG.ENEMY_HOMING.muzzleForwardOffset;

    const computeMuzzle = (): { spawnPos: Vector3; aimDir: Vector3 } => {
      const muzzleBase: Vector3 = {
        x: attacker.location.x,
        y: attacker.location.y + heightOffset,
        z: attacker.location.z,
      };
      const targetCenter: Vector3 = {
        x: target.location.x,
        y: target.location.y + 1.0,
        z: target.location.z,
      };
      let aimDir = VectorMath.normalize(VectorMath.sub(targetCenter, muzzleBase));

      // 扇状・全方位弾幕用の水平/仰角オフセットを適用
      const yaw = options?.yawOffsetRad ?? 0;
      const pitch = options?.pitchOffsetRad ?? 0;
      if (yaw !== 0) {
        const cosY = Math.cos(yaw);
        const sinY = Math.sin(yaw);
        aimDir = VectorMath.normalize({
          x: aimDir.x * cosY - aimDir.z * sinY,
          y: aimDir.y + pitch,
          z: aimDir.x * sinY + aimDir.z * cosY,
        });
      } else if (pitch !== 0) {
        aimDir = VectorMath.normalize({
          x: aimDir.x,
          y: aimDir.y + pitch,
          z: aimDir.z,
        });
      }

      const spawnPos = VectorMath.add(
        muzzleBase,
        VectorMath.scale(aimDir, forwardOffset)
      );
      return { spawnPos, aimDir };
    };

    const isEntityAlive = (entity: Entity): boolean => {
      if (!entity.isValid) return false;
      try {
        const health = entity.getComponent(
          EntityComponentTypes.Health
        ) as EntityHealthComponent | undefined;
        return health ? health.currentValue > 0 : true;
      } catch {
        return false;
      }
    };

    const isTargetTrackable = (): boolean => {
      if (!attacker.isValid || !isEntityAlive(attacker) || !target.isValid) {
        return false;
      }
      try {
        if (attacker.dimension.id !== target.dimension.id) {
          return false;
        }
      } catch {
        return false;
      }
      if (target instanceof Player) {
        if (BailoutSystem.isBailingOut(target.id)) {
          return false;
        }
        if (
          !CombatResolver.isTargetMarked(target.id) &&
          (Bagworm.isActive(target) || Chameleon.isActive(target))
        ) {
          return false;
        }
      }
      return true;
    };

    const fireNow = (): void => {
      if (!isTargetTrackable()) return;

      const { spawnPos, aimDir } = computeMuzzle();
      const dim = attacker.dimension;

      if (isCannon) {
        const cfg = NEIGHBOR_CONFIG.BAMSTER_CANNON;
        this.enqueueBullet({
          kind: "enemy_cannon",
          ownerId: attacker.id,
          dimensionId: dim.id,
          position: spawnPos,
          velocity: VectorMath.scale(aimDir, cfg.speed),
          ageTicks: 0,
          maxTicks: cfg.maxLifetimeTicks,
          damage: cfg.damage,
          hitRadius: cfg.hitRadius,
          isEnemyShot: true,
          explosionRadius: cfg.explosionRadius,
        });
      } else {
        const cfg = NEIGHBOR_CONFIG.ENEMY_HOMING;
        this.enqueueBullet({
          kind: "enemy_homing",
          ownerId: attacker.id,
          dimensionId: dim.id,
          position: spawnPos,
          velocity: VectorMath.scale(aimDir, cfg.speed),
          ageTicks: 0,
          maxTicks: cfg.maxLifetimeTicks,
          damage: cfg.damage,
          hitRadius: cfg.hitRadius,
          isEnemyShot: true,
        });
      }

      try {
        dim.spawnParticle("minecraft:lava_particle", spawnPos);
        dim.spawnParticle(PARTICLE_IDS.ENEMY_TRION_TRAIL, spawnPos);
        if (!options?.skipTelegraph) {
          dim.playSound("mob.ghast.fireball", spawnPos, {
            pitch: 0.85,
            volume: 1.0,
          });
          dim.playSound("random.explode", spawnPos, {
            pitch: 1.4,
            volume: 0.75,
          });
        }
      } catch {
        // 無視
      }
    };

    if (telegraphTicks <= 0) {
      fireNow();
      return;
    }

    // 予備動作（テレグラフ）: 警告音＋赤熱トリオン収束エフェクト
    const pre = computeMuzzle();
    try {
      attacker.dimension.playSound("respawn_anchor.charge", pre.spawnPos, {
        pitch: 0.75,
        volume: 1.1,
      });
      attacker.dimension.playSound("note.bass", pre.spawnPos, {
        pitch: 0.65,
        volume: 1.0,
      });
      attacker.dimension.spawnParticle("minecraft:lava_particle", pre.spawnPos);
      attacker.dimension.spawnParticle(
        PARTICLE_IDS.ENEMY_TRION_TRAIL,
        pre.spawnPos
      );
    } catch {
      // 無視
    }

    const attackerId = attacker.id;
    const midHandle = system.runTimeout(() => {
      this.unregisterPendingEnemyShot(attackerId, midHandle);
      if (!isTargetTrackable()) return;
      try {
        const mid = computeMuzzle();
        attacker.dimension.spawnParticle(
          PARTICLE_IDS.ENEMY_TRION_TRAIL,
          mid.spawnPos
        );
        attacker.dimension.playSound("note.hat", mid.spawnPos, {
          pitch: 0.85,
          volume: 0.9,
        });
      } catch {
        // 無視
      }
    }, Math.floor(telegraphTicks / 2));
    this.registerPendingEnemyShot(attackerId, midHandle);

    const fireHandle = system.runTimeout(() => {
      this.unregisterPendingEnemyShot(attackerId, fireHandle);
      fireNow();
    }, telegraphTicks);
    this.registerPendingEnemyShot(attackerId, fireHandle);
  }

  /**
   * 毎ティック (20Hz) 更新
   */
  static tick(cachedPlayers?: ReadonlyArray<Player>): void {
    if (this.bullets.length === 0) return;

    const allPlayers = cachedPlayers ?? world.getAllPlayers();
    const ownerCache = new Map<string, Player>();
    const playerEntriesByDim = new Map<string, CachedTargetEntry[]>();
    const cloakCache = new Map<string, boolean>();
    const now = system.currentTick;
    const isPlayerCloaked = (player: Player): boolean => {
      const cached = cloakCache.get(player.id);
      if (cached !== undefined) return cached;
      const cloaked =
        !CombatResolver.isTargetMarked(player.id, now) &&
        (Bagworm.isActive(player) || Chameleon.isActive(player));
      cloakCache.set(player.id, cloaked);
      return cloaked;
    };

    for (const p of allPlayers) {
      if (!p.isValid) continue;
      ownerCache.set(p.id, p);
      const loc = p.location;
      const entry: CachedTargetEntry = {
        entity: p,
        id: p.id,
        x: loc.x,
        y: loc.y,
        z: loc.z,
        height: 1.8,
        isPlayer: true,
        isBailingOut: BailoutSystem.isBailingOut(p.id),
        cloaked: isPlayerCloaked(p),
      };
      let arr = playerEntriesByDim.get(p.dimension.id);
      if (!arr) {
        arr = [];
        playerEntriesByDim.set(p.dimension.id, arr);
      }
      arr.push(entry);
    }

    const dimCache = new Map<string, Dimension>();
    const nonEnemyTargetsCache = new Map<string, CachedTargetEntry[]>();
    const blockSolidCache = new Map<string, boolean>();

    const getNonEnemyTargets = (dim: Dimension): CachedTargetEntry[] => {
      const existing = nonEnemyTargetsCache.get(dim.id);
      if (existing) return existing;

      const bulletPoints: Vector3[] = [];
      for (const b of this.bullets) {
        if (!b.isEnemyShot && b.dimensionId === dim.id) {
          bulletPoints.push(b.position);
        }
      }
      if (bulletPoints.length === 0) {
        nonEnemyTargetsCache.set(dim.id, []);
        return [];
      }

      const clusters = buildSpatialQueryClusters(bulletPoints, 96, 36);
      const seenIds = new Set<string>();
      const result: CachedTargetEntry[] = [];
      for (const cluster of clusters) {
        try {
          const raw = dim.getEntities({
            location: cluster.center,
            maxDistance: cluster.radius,
            excludeTypes: [
              "minecraft:item",
              "minecraft:xp_orb",
              "minecraft:arrow",
              UTILITY_ENTITY_IDS.DECOY_TARGET,
            ],
          });
          for (const entity of raw) {
            if (!entity.isValid || seenIds.has(entity.id)) continue;
            seenIds.add(entity.id);
            const loc = entity.location;
            const isPlayer = entity instanceof Player;
            result.push({
              entity,
              id: entity.id,
              x: loc.x,
              y: loc.y,
              z: loc.z,
              height: NEIGHBOR_CONFIG.ENTITY_HEIGHT[entity.typeId] ?? 1.8,
              isPlayer,
              isBailingOut: isPlayer ? BailoutSystem.isBailingOut(entity.id) : false,
              cloaked: isPlayer ? isPlayerCloaked(entity) : false,
            });
          }
        } catch {
          // チャンク未読込時等
        }
      }

      nonEnemyTargetsCache.set(dim.id, result);
      return result;
    };

    for (let i = this.bullets.length - 1; i >= 0; i--) {
      const bullet = this.bullets[i];
      bullet.ageTicks++;

      if (bullet.ageTicks > bullet.maxTicks) {
        this.removeBulletAt(i);
        continue;
      }

      let dim = dimCache.get(bullet.dimensionId);
      if (!dim) {
        try {
          dim = world.getDimension(bullet.dimensionId);
          dimCache.set(bullet.dimensionId, dim);
        } catch {
          this.removeBulletAt(i);
          continue;
        }
      }

      const prevPos = bullet.position;
      let nextPos: Vector3;

      if ((bullet.kind === "viper" || bullet.kind === "tomahawk") && bullet.bezier) {
        const t = bullet.ageTicks / bullet.maxTicks;
        nextPos = VectorMath.cubicBezier(
          bullet.bezier.p0,
          bullet.bezier.p1,
          bullet.bezier.p2,
          bullet.bezier.p3,
          t
        );
        bullet.velocity = VectorMath.sub(nextPos, prevPos);
      } else {
        if (
          (bullet.kind === "hound" || bullet.kind === "salamander") &&
          bullet.ageTicks % 2 === 1
        ) {
          this.steerHound(bullet, getNonEnemyTargets(dim));
        } else if (bullet.kind === "enemy_homing" && bullet.ageTicks % 2 === 1) {
          this.steerEnemyHoming(bullet, playerEntriesByDim.get(dim.id) ?? []);
        }
        nextPos = VectorMath.add(prevPos, bullet.velocity);
      }

      bullet.position = nextPos;

      // 弾道パーティクル描画（毎ティック1〜2粒子へ間引き、クライアント負荷を抑制）
      try {
        if (bullet.isEnemyShot) {
          dim.spawnParticle(PARTICLE_IDS.ENEMY_TRION_TRAIL, nextPos);
          if (bullet.ageTicks % 2 === 1) {
            dim.spawnParticle("minecraft:lava_particle", nextPos);
          }
        } else {
          dim.spawnParticle(PARTICLE_IDS.TRION_TRAIL, nextPos);
          if (bullet.ageTicks % 4 === 1) {
            dim.spawnParticle(PARTICLE_IDS.TRION_CUBE, nextPos);
          }
        }
      } catch {
        this.removeBulletAt(i);
        continue;
      }

      const candidates = bullet.isEnemyShot
        ? playerEntriesByDim.get(dim.id) ?? []
        : getNonEnemyTargets(dim);
      const hitResult = this.findHitEntity(
        prevPos,
        nextPos,
        bullet.hitRadius,
        bullet.ownerId,
        bullet.isEnemyShot,
        candidates
      );
      if (hitResult) {
        const { entity: hit, hitPos } = hitResult;

        if (bullet.isEnemyShot) {
          if (hit instanceof Player) {
            this.resolveEnemyHitOnPlayer(bullet, dim, hit, hitPos, prevPos);
          }
        } else if (bullet.kind === "meteora" || bullet.explosive) {
          const owner = ownerCache.get(bullet.ownerId);
          this.detonateMeteora(dim, hitPos, bullet, owner, hit);
        } else if (bullet.kind === "lead_bullet") {
          const owner = ownerCache.get(bullet.ownerId);
          const lbCfg = TRIGGER_BALANCE.LEAD_BULLET;
          try {
            if (!(hit instanceof Player)) {
              hit.addEffect("slowness", lbCfg.weightDurationTicks, {
                amplifier: lbCfg.slownessAmplifier,
                showParticles: true,
              });
            }
            dim.spawnParticle("minecraft:campfire_smoke_particle", hitPos);
            dim.playSound("mob.iron_golem.hit", hitPos, { pitch: 0.65, volume: 0.9 });
          } catch {
            // 無視
          }
          if (hit instanceof Player) {
            CombatResolver.applySlowness(
              hit,
              "lead_bullet",
              lbCfg.slownessAmplifier,
              lbCfg.weightDurationTicks,
              true
            );
            const result = CombatResolver.resolveDamage({
              attacker: owner && owner.isValid ? owner : undefined,
              target: hit,
              rawDamage: lbCfg.damage,
              ignoreArmor: true,
              skipShield: true,
              forceAmbush: bullet.hasAmbush,
              cause: EntityDamageCause.override,
            });
            if (result.applied) {
              BorderFx.notifyOperator(
                hit,
                "§cLEAD BULLET§7 — 鉛弾がシールドを貫通し、重りで機動力が低下しました！",
                "warn",
                false
              );
            }
          } else {
            CombatResolver.resolveDamage({
              attacker: owner && owner.isValid ? owner : undefined,
              target: hit,
              rawDamage: lbCfg.damage,
              ignoreArmor: true,
              forceAmbush: bullet.hasAmbush,
              cause: EntityDamageCause.override,
            });
            BorderFx.playTrionHit(dim, hitPos, owner, false);

            const stoppedShot = this.interruptEnemyCast(hit.id);
            const stoppedBoss = BossController.interruptCast(hit.id);
            const stoppedAction = NeighborSimManager.interruptEnemyAction(hit.id);
            if (stoppedShot || stoppedBoss || stoppedAction) {
              try {
                dim.spawnParticle(PARTICLE_IDS.SHIELD_SHATTER, hitPos);
                dim.playSound("beacon.deactivate", hitPos, {
                  pitch: 1.45,
                  volume: 0.95,
                });
              } catch {
                // 無視
              }
              if (owner && owner.isValid) {
                BorderFx.notifyOperator(
                  owner,
                  "§eINTERRUPT§7 — レッドバレットで敵の予備動作を中断しました！",
                  "info",
                  false
                );
              }
            }
          }
        } else {
          const owner = ownerCache.get(bullet.ownerId);
          if (bullet.kind === "starmaker") {
            Starmaker.markTarget(hit, system.currentTick, owner);
          }
          const result = CombatResolver.resolveDamage({
            attacker: owner && owner.isValid ? owner : undefined,
            target: hit,
            rawDamage: bullet.damage,
            forceAmbush: bullet.hasAmbush,
            cause: EntityDamageCause.override,
            beforeApplyToPlayer: (targetPlayer) => {
              Shield.markNextIncomingOrigin(targetPlayer.id, prevPos);
              if (bullet.shieldPierceMultiplier) {
                Shield.markNextIncomingShieldMultiplier(
                  targetPlayer.id,
                  bullet.shieldPierceMultiplier
                );
              }
            },
            onApplyFailedToPlayer: (targetPlayer) => {
              Shield.clearPendingIncomingOrigin(targetPlayer.id);
              if (bullet.shieldPierceMultiplier) {
                Shield.clearPendingShieldMultiplier(targetPlayer.id);
              }
            },
          });
          if (result.applied) {
            BorderFx.playTrionHit(
              dim,
              hitPos,
              owner,
              Boolean(bullet.shieldPierceMultiplier)
            );
          }
        }

        this.removeBulletAt(i);
        continue;
      }

      // ブロック着弾判定（同ティック内の同一ブロック座標はメモ化して getBlock 呼び出しを削減）
      const bx = Math.floor(nextPos.x);
      const by = Math.floor(nextPos.y);
      const bz = Math.floor(nextPos.z);
      const blockKey = `${dim.id}:${bx},${by},${bz}`;
      let hitSolid = blockSolidCache.get(blockKey);
      if (hitSolid === undefined) {
        try {
          const block = dim.getBlock(nextPos);
          hitSolid = Boolean(block && !block.isAir && !block.isLiquid);
          blockSolidCache.set(blockKey, hitSolid);
        } catch {
          this.removeBulletAt(i);
          continue;
        }
      }

      if (hitSolid) {
        try {
          if (bullet.isEnemyShot) {
            dim.spawnParticle("minecraft:lava_particle", prevPos);
            dim.spawnParticle(PARTICLE_IDS.ENEMY_TRION_TRAIL, prevPos);
            if (bullet.explosionRadius && bullet.explosionRadius > 0) {
              const blastSearchSq =
                (bullet.explosionRadius * 2.5 + 2) *
                (bullet.explosionRadius * 2.5 + 2);
              for (const entry of playerEntriesByDim.get(dim.id) ?? []) {
                if (entry.isBailingOut || !entry.entity.isValid) continue;
                const dx = entry.x - prevPos.x;
                const dy = entry.y - prevPos.y;
                const dz = entry.z - prevPos.z;
                if (dx * dx + dy * dy + dz * dz <= blastSearchSq) {
                  Shield.markNextIncomingOrigin(entry.id, prevPos, system.currentTick, true);
                }
              }
              const attacker = world.getEntity(bullet.ownerId);
              dim.createExplosion(prevPos, bullet.explosionRadius, {
                breaksBlocks: true,
                causesFire: false,
                source: attacker && attacker.isValid ? attacker : undefined,
              });
              StageRepairManager.markDirtyAt(
                prevPos,
                Math.ceil(bullet.explosionRadius) + 2,
                bullet.dimensionId
              );
            } else {
              dim.playSound("random.explode", prevPos, {
                pitch: 1.5,
                volume: 0.7,
              });
            }
          } else if (bullet.kind === "meteora" || bullet.explosive) {
            const owner = ownerCache.get(bullet.ownerId);
            this.detonateMeteora(dim, prevPos, bullet, owner);
          } else {
            dim.spawnParticle(PARTICLE_IDS.TRION_CUBE, prevPos);
            dim.playSound("chime.amethyst_block", prevPos, {
              pitch: 1.95,
              volume: 0.35,
            });
          }
        } catch {
          // 演出失敗時も弾は消去
        }
        this.removeBulletAt(i);
        continue;
      }
    }
  }

  private static detonateMeteora(
    dim: Dimension,
    center: Vector3,
    bullet: VirtualBullet,
    owner: Player | undefined,
    directHitEntity?: Entity
  ): void {
    const cfg = TRIGGER_BALANCE.METEORA;
    const blastRadius = bullet.explosionRadius ?? cfg.blastRadius;
    const blastRadiusSq = blastRadius * blastRadius;
    const directDamage = bullet.damage ?? cfg.damage;
    const blastDamage = bullet.blastDamage ?? cfg.blastDamage;
    const shieldMult = bullet.shieldBlastMultiplier ?? cfg.shieldBlastMultiplier;
    const directHitId = directHitEntity?.id;

    try {
      dim.spawnParticle(PARTICLE_IDS.SHIELD_SHATTER, center);
      dim.spawnParticle(PARTICLE_IDS.TRION_CUBE, center);
      for (let i = 0; i < 8; i++) {
        const rad = (i / 8) * Math.PI * 2;
        dim.spawnParticle(PARTICLE_IDS.TRION_HEX, {
          x: center.x + Math.cos(rad) * 1.8,
          y: center.y + 0.3,
          z: center.z + Math.sin(rad) * 1.8,
        });
      }
      dim.playSound("random.explode", center, { pitch: 1.35, volume: 0.9 });
      dim.playSound("chime.amethyst_block", center, { pitch: 1.5, volume: 0.85 });
    } catch {
      // 無視
    }

    const targets = dim.getEntities({
      location: center,
      maxDistance: blastRadius + 1.5,
      excludeTypes: [
        "minecraft:item",
        "minecraft:xp_orb",
        UTILITY_ENTITY_IDS.DECOY_TARGET,
      ],
    });
    if (
      directHitEntity &&
      directHitEntity.isValid &&
      !targets.some((t) => t.id === directHitEntity.id)
    ) {
      targets.unshift(directHitEntity);
    }

    for (const target of targets) {
      if (
        !target.isValid ||
        target.id === bullet.ownerId ||
        CombatResolver.isPvpBlocked(bullet.ownerId, target)
      ) {
        continue;
      }

      if (target.id !== directHitId) {
        const loc = target.location;
        const height = NEIGHBOR_CONFIG.ENTITY_HEIGHT[target.typeId] ?? 1.8;
        const clampedY = Math.max(loc.y, Math.min(loc.y + height, center.y));
        const dx = loc.x - center.x;
        const dy = clampedY - center.y;
        const dz = loc.z - center.z;
        if (dx * dx + dy * dy + dz * dz > blastRadiusSq) {
          continue;
        }
      }

      const dmg = target.id === directHitId ? directDamage : blastDamage;
      const result = CombatResolver.resolveDamage({
        attacker: owner && owner.isValid ? owner : undefined,
        target,
        rawDamage: dmg,
        forceAmbush: bullet.hasAmbush,
        cause: EntityDamageCause.override,
        beforeApplyToPlayer: (targetPlayer) => {
          const incomingOrigin = computeExplosionIncomingOrigin(
            center,
            targetPlayer.location,
            bullet.velocity,
            targetPlayer.id === directHitId
          );
          Shield.markNextIncomingOrigin(targetPlayer.id, incomingOrigin);
          Shield.markNextIncomingShieldMultiplier(targetPlayer.id, shieldMult);
        },
        onApplyFailedToPlayer: (targetPlayer) => {
          Shield.clearPendingIncomingOrigin(targetPlayer.id);
          Shield.clearPendingShieldMultiplier(targetPlayer.id);
        },
      });
      if (!result.applied) {
        continue;
      }

      try {
        const delta = VectorMath.sub(target.location, center);
        const dirXZ = VectorMath.normalize({ x: delta.x, y: 0, z: delta.z });
        if (dirXZ.x !== 0 || dirXZ.z !== 0) {
          target.applyKnockback({ x: dirXZ.x * 0.85, z: dirXZ.z * 0.85 }, 0.3);
        }

        BorderFx.playTrionHit(
          dim,
          { x: target.location.x, y: target.location.y + 1.0, z: target.location.z },
          owner,
          target.id === directHitId
        );
      } catch {
        // 無視
      }
    }
  }

  private static resolveEnemyHitOnPlayer(
    bullet: VirtualBullet,
    dim: Dimension,
    defender: Player,
    hitPos: Vector3,
    incomingOrigin: Vector3
  ): void {
    const attacker = world.getEntity(bullet.ownerId);
    const blocked = Shield.tryBlock(
      defender,
      attacker && attacker.isValid ? attacker : undefined,
      bullet.damage,
      incomingOrigin,
      false
    );

    if (blocked) {
      BailoutSystem.checkAndTrigger(defender);
      return;
    }

    const effectiveDamage = Raygust.isGuardActive(defender.id)
      ? Math.round(bullet.damage * TRIGGER_BALANCE.RAYGUST.guardDamageMultiplier)
      : bullet.damage;

    // シールド防御失敗時: トリオン消費 → 被弾漏出演出・ノックバック → ベイルアウト判定
    TrionManager.consume(
      defender,
      Math.round(effectiveDamage * TRION_CONFIG.DAMAGE_TO_TRION_MULTIPLIER)
    );

    try {
      dim.spawnParticle(PARTICLE_IDS.TRION_LEAK, hitPos);
      dim.spawnParticle("minecraft:lava_particle", hitPos);
      dim.playSound("random.explode", hitPos, { pitch: 1.35, volume: 0.85 });
      const pushDir = VectorMath.normalize({
        x: bullet.velocity.x,
        y: 0,
        z: bullet.velocity.z,
      });
      defender.applyKnockback(
        { x: pushDir.x * 1.1, z: pushDir.z * 1.1 },
        0.32
      );
    } catch {
      // 無視
    }

    BorderFx.shakeCamera(
      defender,
      Math.min(0.45, effectiveDamage * 0.03),
      0.18
    );
    BailoutSystem.checkAndTrigger(defender);
  }

  private static steerHound(
    bullet: VirtualBullet,
    candidates: ReadonlyArray<CachedTargetEntry>
  ): void {
    const cfg = bullet.homingCfg ?? {
      range: TRIGGER_BALANCE.HOUND.homingRange,
      turnRate: TRIGGER_BALANCE.HOUND.turnRate,
      speed: TRIGGER_BALANCE.HOUND.speed,
    };
    const rangeSq = cfg.range * cfg.range;

    let nearest: CachedTargetEntry | null = null;
    let nearestDistSq = Number.POSITIVE_INFINITY;

    for (const entry of candidates) {
      if (
        entry.id === bullet.ownerId ||
        entry.cloaked ||
        entry.isBailingOut ||
        !entry.entity.isValid ||
        CombatResolver.isPvpBlocked(bullet.ownerId, entry.entity)
      ) {
        continue;
      }

      const dx = entry.x - bullet.position.x;
      const dy = entry.y - bullet.position.y;
      const dz = entry.z - bullet.position.z;
      const dSq = dx * dx + dy * dy + dz * dz;
      if (dSq <= rangeSq && dSq < nearestDistSq) {
        nearestDistSq = dSq;
        nearest = entry;
      }
    }

    if (!nearest) return;

    const targetCenter: Vector3 = {
      x: nearest.x,
      y: nearest.y + nearest.height * 0.55,
      z: nearest.z,
    };
    const desiredDir = VectorMath.normalize(
      VectorMath.sub(targetCenter, bullet.position)
    );
    const currentDir = VectorMath.normalize(bullet.velocity);
    const steeredDir = VectorMath.normalize(
      VectorMath.lerp(currentDir, desiredDir, cfg.turnRate)
    );
    bullet.velocity = VectorMath.scale(steeredDir, cfg.speed);
  }

  private static steerEnemyHoming(
    bullet: VirtualBullet,
    playersInDim: ReadonlyArray<CachedTargetEntry>
  ): void {
    const cfg = NEIGHBOR_CONFIG.ENEMY_HOMING;
    const maxDistSq = cfg.homingRange * cfg.homingRange;

    let nearest: CachedTargetEntry | null = null;
    let nearestDistSq = Number.POSITIVE_INFINITY;

    for (const entry of playersInDim) {
      if (entry.cloaked || entry.isBailingOut || !entry.entity.isValid) continue;

      const dx = entry.x - bullet.position.x;
      const dy = entry.y - bullet.position.y;
      const dz = entry.z - bullet.position.z;
      const dSq = dx * dx + dy * dy + dz * dz;
      if (dSq <= maxDistSq && dSq < nearestDistSq) {
        nearestDistSq = dSq;
        nearest = entry;
      }
    }

    if (!nearest) return;

    const targetCenter: Vector3 = {
      x: nearest.x,
      y: nearest.y + 1.0,
      z: nearest.z,
    };
    const desiredDir = VectorMath.normalize(
      VectorMath.sub(targetCenter, bullet.position)
    );
    const currentDir = VectorMath.normalize(bullet.velocity);
    const steeredDir = VectorMath.normalize(
      VectorMath.lerp(currentDir, desiredDir, cfg.turnRate)
    );
    bullet.velocity = VectorMath.scale(steeredDir, cfg.speed);
  }

  private static findHitEntity(
    prevPos: Vector3,
    nextPos: Vector3,
    radius: number,
    ownerId: string,
    isEnemyShot: boolean,
    entities: ReadonlyArray<CachedTargetEntry>
  ): { entity: Entity; hitPos: Vector3 } | null {
    const seg = VectorMath.sub(nextPos, prevPos);
    const segLenSq = VectorMath.lengthSq(seg);
    const segLen = Math.sqrt(segLenSq);
    const midPos = VectorMath.lerp(prevPos, nextPos, 0.5);

    const searchDist = segLen * 0.5 + radius + 3.0;
    const searchDistSq = searchDist * searchDist;
    const radiusSq = radius * radius;

    let bestHit: { entity: Entity; hitPos: Vector3; t: number } | null = null;

    for (const entry of entities) {
      if (entry.id === ownerId || entry.isBailingOut || !entry.entity.isValid) {
        continue;
      }
      if (isEnemyShot && !entry.isPlayer) {
        continue;
      }

      const mdx = entry.x - midPos.x;
      const mdy = entry.y + entry.height * 0.5 - midPos.y;
      const mdz = entry.z - midPos.z;
      if (mdx * mdx + mdy * mdy + mdz * mdz > searchDistSq) {
        continue;
      }

      if (!isEnemyShot && CombatResolver.isPvpBlocked(ownerId, entry.entity)) {
        continue;
      }

      const bodyCenterY = entry.y + entry.height * 0.5;
      let t = 1;
      if (segLenSq > 1e-6) {
        const toBodyX = entry.x - prevPos.x;
        const toBodyY = bodyCenterY - prevPos.y;
        const toBodyZ = entry.z - prevPos.z;
        const dot = toBodyX * seg.x + toBodyY * seg.y + toBodyZ * seg.z;
        t = Math.max(0, Math.min(1, dot / segLenSq));
      }

      const closestX = prevPos.x + seg.x * t;
      const closestY = prevPos.y + seg.y * t;
      const closestZ = prevPos.z + seg.z * t;
      const clampedY = Math.max(
        entry.y,
        Math.min(entry.y + entry.height, closestY)
      );
      const dx = closestX - entry.x;
      const dy = closestY - clampedY;
      const dz = closestZ - entry.z;
      const distSq = dx * dx + dy * dy + dz * dz;

      if (distSq <= radiusSq && (!bestHit || t < bestHit.t)) {
        bestHit = {
          entity: entry.entity,
          hitPos: { x: closestX, y: closestY, z: closestZ },
          t,
        };
      }
    }

    return bestHit ? { entity: bestHit.entity, hitPos: bestHit.hitPos } : null;
  }

  static clearEnemyBullets(): void {
    this.clearAllPendingEnemyShots();
    for (let i = this.bullets.length - 1; i >= 0; i--) {
      if (this.bullets[i].isEnemyShot) {
        this.removeBulletAt(i);
      }
    }
  }

  static clearAllBullets(): void {
    this.clearPendingLaunches();
    this.clearAllPendingEnemyShots();
    this.bullets.length = 0;
  }

  static clearPlayer(playerId: string): void {
    this.clearPendingLaunches(playerId);
    for (const key of Array.from(this.cooldowns.keys())) {
      if (key.startsWith(`${playerId}:`)) {
        this.cooldowns.delete(key);
      }
    }
  }
}
