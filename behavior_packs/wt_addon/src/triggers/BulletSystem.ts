import {
  Dimension,
  Entity,
  EntityDamageCause,
  Player,
  Vector3,
  system,
  world,
} from "@minecraft/server";
import {
  ENTITY_PROPERTIES,
  PARTICLE_IDS,
  TRIGGER_BALANCE,
} from "../config/constants";
import { BorderFx } from "../core/BorderFx";
import { TrionManager } from "../core/TrionManager";
import { VectorMath } from "../utils/VectorMath";
import { ViperSelector } from "./ViperSelector";

type BulletKind = "asteroid" | "hound" | "viper";

interface ActiveBullet {
  kind: BulletKind;
  ownerId: string;
  dimensionId: string;
  position: Vector3;
  velocity: Vector3;
  ageTicks: number;
  maxTicks: number;
  damage: number;
  hitRadius: number;
  bezier?: {
    p0: Vector3;
    p1: Vector3;
    p2: Vector3;
    p3: Vector3;
  };
}

/**
 * 仮想弾丸エンジン（アステロイド・ハウンド・バイパー）
 * 「トリオンキューブ展開 → 分割射出」の2段演出と 20Hz 弾道・誘導・当たり判定を担う。
 */
export class BulletSystem {
  private static readonly bullets: ActiveBullet[] = [];
  private static readonly cooldowns = new Map<string, number>();

  private static checkCooldown(
    playerId: string,
    key: string,
    cooldownTicks: number
  ): boolean {
    const mapKey = `${playerId}:${key}`;
    const now = system.currentTick;
    const readyAt = this.cooldowns.get(mapKey) ?? 0;
    if (now < readyAt) {
      return false;
    }
    this.cooldowns.set(mapKey, now + cooldownTicks);
    return true;
  }

  static spawnAsteroid(player: Player): boolean {
    const cfg = TRIGGER_BALANCE.ASTEROID;
    if (!this.checkCooldown(player.id, "asteroid", cfg.cooldownTicks)) {
      return false;
    }
    if (!TrionManager.trySpend(player, cfg.trionCost)) {
      BorderFx.notifyInsufficientTrion(player, "ASTEROID");
      return false;
    }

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
    system.runTimeout(() => {
      if (!player.isValid) return;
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

        this.bullets.push({
          kind: "asteroid",
          ownerId: player.id,
          dimensionId: player.dimension.id,
          position: spawnPos,
          velocity: VectorMath.scale(basis.forward, cfg.speed),
          ageTicks: 0,
          maxTicks: cfg.maxLifetimeTicks,
          damage: cfg.damage,
          hitRadius: cfg.hitRadius,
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
    }, cfg.deployDelayTicks);

    return true;
  }

  static spawnHound(player: Player): boolean {
    const cfg = TRIGGER_BALANCE.HOUND;
    if (!this.checkCooldown(player.id, "hound", cfg.cooldownTicks)) {
      return false;
    }
    if (!TrionManager.trySpend(player, cfg.trionCost)) {
      BorderFx.notifyInsufficientTrion(player, "HOUND");
      return false;
    }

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

    system.runTimeout(() => {
      if (!player.isValid) return;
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

        this.bullets.push({
          kind: "hound",
          ownerId: player.id,
          dimensionId: player.dimension.id,
          position: spawnPos,
          velocity: VectorMath.scale(initialDir, cfg.speed),
          ageTicks: 0,
          maxTicks: cfg.maxLifetimeTicks,
          damage: cfg.damage,
          hitRadius: cfg.hitRadius,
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
    }, cfg.deployDelayTicks);

    return true;
  }

  static spawnViper(player: Player): boolean {
    const cfg = TRIGGER_BALANCE.VIPER;
    if (!this.checkCooldown(player.id, "viper", cfg.cooldownTicks)) {
      return false;
    }
    if (!TrionManager.trySpend(player, cfg.trionCost)) {
      BorderFx.notifyInsufficientTrion(player, "VIPER");
      return false;
    }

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

    system.runTimeout(() => {
      if (!player.isValid) return;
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

        this.bullets.push({
          kind: "viper",
          ownerId: player.id,
          dimensionId: player.dimension.id,
          position: p0,
          velocity: VectorMath.scale(basis.forward, 1.0),
          ageTicks: 0,
          maxTicks: cfg.durationTicks,
          damage: cfg.damage,
          hitRadius: cfg.hitRadius,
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
    }, cfg.deployDelayTicks);

    return true;
  }

  /**
   * 毎ティック (20Hz) 更新
   */
  static tick(): void {
    if (this.bullets.length === 0) return;

    const ownerCache = new Map<string, Player>();
    for (const p of world.getAllPlayers()) {
      ownerCache.set(p.id, p);
    }

    for (let i = this.bullets.length - 1; i >= 0; i--) {
      const bullet = this.bullets[i];
      bullet.ageTicks++;

      if (bullet.ageTicks > bullet.maxTicks) {
        this.bullets.splice(i, 1);
        continue;
      }

      let dim: Dimension;
      try {
        dim = world.getDimension(bullet.dimensionId);
      } catch {
        this.bullets.splice(i, 1);
        continue;
      }

      const prevPos = bullet.position;
      let nextPos: Vector3;

      if (bullet.kind === "viper" && bullet.bezier) {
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
        if (bullet.kind === "hound") {
          this.steerHound(bullet, dim);
        }
        nextPos = VectorMath.add(prevPos, bullet.velocity);
      }

      bullet.position = nextPos;

      // トリオン弾道パーティクル（高輝度軌跡 + トリオンキューブ弾芯）
      const midPos = VectorMath.lerp(prevPos, nextPos, 0.5);
      try {
        dim.spawnParticle(PARTICLE_IDS.TRION_TRAIL, midPos);
        dim.spawnParticle(PARTICLE_IDS.TRION_TRAIL, nextPos);
        if (bullet.ageTicks % 2 === 1) {
          dim.spawnParticle(PARTICLE_IDS.TRION_CUBE, nextPos);
        }
      } catch {
        this.bullets.splice(i, 1);
        continue;
      }

      const owner = ownerCache.get(bullet.ownerId);
      const hitResult = this.findHitEntity(
        dim,
        prevPos,
        nextPos,
        bullet.hitRadius,
        bullet.ownerId
      );
      if (hitResult) {
        const { entity: hit, hitPos } = hitResult;
        try {
          hit.applyDamage(bullet.damage, {
            cause: EntityDamageCause.entityAttack,
            damagingEntity: owner && owner.isValid ? owner : undefined,
          });
          BorderFx.playTrionHit(dim, hitPos, owner, false);
        } catch (err) {
          console.warn(
            `[BulletSystem] applyDamage failed (${bullet.kind}) on ${hit.typeId}: ${String(err)}`
          );
        }
        this.bullets.splice(i, 1);
        continue;
      }

      // ブロック着弾時は小さなトリオン飛沫を散らす
      try {
        const block = dim.getBlock(nextPos);
        if (block && !block.isAir && !block.isLiquid) {
          dim.spawnParticle(PARTICLE_IDS.TRION_CUBE, prevPos);
          dim.playSound("chime.amethyst_block", prevPos, {
            pitch: 1.95,
            volume: 0.35,
          });
          this.bullets.splice(i, 1);
          continue;
        }
      } catch {
        this.bullets.splice(i, 1);
        continue;
      }
    }
  }

  private static steerHound(bullet: ActiveBullet, dim: Dimension): void {
    const cfg = TRIGGER_BALANCE.HOUND;
    const candidates = dim.getEntities({
      location: bullet.position,
      maxDistance: cfg.homingRange,
      excludeTypes: ["minecraft:item", "minecraft:xp_orb", "minecraft:arrow"],
    });

    let nearest: Entity | null = null;
    let nearestDistSq = Number.POSITIVE_INFINITY;

    for (const entity of candidates) {
      if (entity.id === bullet.ownerId) continue;

      if (entity instanceof Player) {
        try {
          if (entity.getProperty(ENTITY_PROPERTIES.IS_BAGWORM_ACTIVE) === true) {
            continue;
          }
        } catch {
          // 無視
        }
      }

      const dSq = VectorMath.lengthSq(VectorMath.sub(entity.location, bullet.position));
      if (dSq < nearestDistSq) {
        nearestDistSq = dSq;
        nearest = entity;
      }
    }

    if (!nearest) return;

    const targetCenter: Vector3 = {
      x: nearest.location.x,
      y: nearest.location.y + 1.0,
      z: nearest.location.z,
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
    dim: Dimension,
    prevPos: Vector3,
    nextPos: Vector3,
    radius: number,
    ownerId: string
  ): { entity: Entity; hitPos: Vector3 } | null {
    const seg = VectorMath.sub(nextPos, prevPos);
    const segLenSq = VectorMath.lengthSq(seg);
    const segLen = Math.sqrt(segLenSq);
    const midPos = VectorMath.lerp(prevPos, nextPos, 0.5);

    const entities = dim.getEntities({
      location: midPos,
      maxDistance: segLen * 0.5 + radius + 2.0,
      excludeTypes: ["minecraft:item", "minecraft:xp_orb"],
    });

    let bestHit: { entity: Entity; hitPos: Vector3; t: number } | null = null;

    for (const entity of entities) {
      if (entity.id === ownerId || !entity.isValid) continue;

      const loc = entity.location;
      const bodyCenter: Vector3 = { x: loc.x, y: loc.y + 0.9, z: loc.z };

      let t = 1;
      if (segLenSq > 1e-6) {
        const toBody = VectorMath.sub(bodyCenter, prevPos);
        t = Math.max(0, Math.min(1, VectorMath.dot(toBody, seg) / segLenSq));
      }

      const closestOnSeg = VectorMath.add(prevPos, VectorMath.scale(seg, t));
      const clampedY = Math.max(loc.y, Math.min(loc.y + 1.8, closestOnSeg.y));
      const dist = VectorMath.distance(closestOnSeg, {
        x: loc.x,
        y: clampedY,
        z: loc.z,
      });

      if (dist <= radius && (!bestHit || t < bestHit.t)) {
        bestHit = { entity, hitPos: closestOnSeg, t };
      }
    }

    return bestHit ? { entity: bestHit.entity, hitPos: bestHit.hitPos } : null;
  }

  static clearPlayer(playerId: string): void {
    for (const key of Array.from(this.cooldowns.keys())) {
      if (key.startsWith(`${playerId}:`)) {
        this.cooldowns.delete(key);
      }
    }
  }
}
