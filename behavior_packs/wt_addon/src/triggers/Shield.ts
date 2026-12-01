import {
  Entity,
  EntityComponentTypes,
  EntityHealthComponent,
  Player,
  Vector3,
  system,
} from "@minecraft/server";
import {
  ENTITY_PROPERTIES,
  PARTICLE_IDS,
  TRIGGER_BALANCE,
} from "../config/constants";
import { BorderFx } from "../core/BorderFx";
import { TrionManager } from "../core/TrionManager";
import { computeShieldAlignment } from "../utils/CombatMath";
import { VectorMath } from "../utils/VectorMath";

interface ShieldState {
  expiresAtTick: number;
  absorbedTrion: number;
}

interface PendingShieldMultiplier {
  multiplier: number;
  expiresAtTick: number;
}

interface PendingIncomingOrigin {
  origin: Vector3;
  expiresAtTick: number;
}

/**
 * トリオンシールド（ハニカム六角形ホログラム展開・破砕演出・正面防御判定）
 */
export class Shield {
  private static readonly activeShields = new Map<string, ShieldState>();
  private static readonly cooldowns = new Map<string, number>();
  private static readonly pendingDamageMultipliers = new Map<
    string,
    PendingShieldMultiplier
  >();
  private static readonly pendingIncomingOrigins = new Map<
    string,
    PendingIncomingOrigin
  >();

  static markNextIncomingOrigin(
    targetId: string,
    origin: Vector3,
    currentTick = system.currentTick
  ): void {
    this.pendingIncomingOrigins.set(targetId, {
      origin: { ...origin },
      expiresAtTick: currentTick + 2,
    });
  }

  static clearPendingIncomingOrigin(targetId: string): void {
    this.pendingIncomingOrigins.delete(targetId);
  }

  private static consumePendingIncomingOrigin(
    targetId: string,
    currentTick: number
  ): Vector3 | undefined {
    const entry = this.pendingIncomingOrigins.get(targetId);
    if (!entry) return undefined;
    this.pendingIncomingOrigins.delete(targetId);
    return currentTick <= entry.expiresAtTick ? entry.origin : undefined;
  }

  static markNextIncomingShieldMultiplier(
    targetId: string,
    multiplier: number,
    currentTick = system.currentTick
  ): void {
    this.pendingDamageMultipliers.set(targetId, {
      multiplier,
      expiresAtTick: currentTick + 2,
    });
  }

  static clearPendingShieldMultiplier(targetId: string): void {
    this.pendingDamageMultipliers.delete(targetId);
  }

  private static consumePendingShieldMultiplier(
    targetId: string,
    currentTick: number
  ): number {
    const entry = this.pendingDamageMultipliers.get(targetId);
    if (!entry) return 1;
    this.pendingDamageMultipliers.delete(targetId);
    return currentTick <= entry.expiresAtTick ? entry.multiplier : 1;
  }

  static isActive(player: Player): boolean {
    const state = this.activeShields.get(player.id);
    if (!state) return false;
    return system.currentTick < state.expiresAtTick;
  }

  static getIntegrityRatio(player: Player): number | null {
    const state = this.activeShields.get(player.id);
    if (!state || system.currentTick >= state.expiresAtTick) return null;
    return Math.max(
      0,
      1 - state.absorbedTrion / TRIGGER_BALANCE.SHIELD.maxAbsorbPerToggle
    );
  }

  static toggle(player: Player, currentTick = system.currentTick): boolean {
    const cfg = TRIGGER_BALANCE.SHIELD;
    const readyAt = this.cooldowns.get(player.id) ?? 0;
    if (currentTick < readyAt) {
      return false;
    }

    if (this.isActive(player)) {
      this.deactivate(player);
      this.cooldowns.set(player.id, currentTick + cfg.cooldownTicks);
      try {
        player.playSound("random.click", { pitch: 1.5, volume: 0.45 });
      } catch {
        // 無視
      }
      return true;
    }

    if (!TrionManager.trySpend(player, cfg.activateCost)) {
      BorderFx.notifyInsufficientTrion(player, "SHIELD");
      return false;
    }

    this.activeShields.set(player.id, {
      expiresAtTick: currentTick + cfg.durationTicks,
      absorbedTrion: 0,
    });
    this.cooldowns.set(player.id, currentTick + cfg.cooldownTicks);

    try {
      player.setProperty(ENTITY_PROPERTIES.IS_SHIELD_ACTIVE, true);
    } catch {
      // 未反映ワールドへのフォールバック
    }

    try {
      player.dimension.playSound("beacon.power", player.location, {
        pitch: 1.95,
        volume: 0.75,
      });
      player.dimension.playSound("chime.amethyst_block", player.location, {
        pitch: 1.7,
        volume: 0.7,
      });
    } catch {
      // 無視
    }

    this.spawnShieldParticles(player, true);
    return true;
  }

  /**
   * 被弾時の内積防御判定。
   */
  static tryBlock(
    defender: Player,
    attacker: Entity | undefined,
    damage: number,
    incomingOrigin?: Vector3,
    restoreHealth = true,
    shieldCostMultiplier?: number
  ): boolean {
    const nowTick = system.currentTick;
    const pendingMult = this.consumePendingShieldMultiplier(defender.id, nowTick);
    const pendingOrigin = this.consumePendingIncomingOrigin(defender.id, nowTick);
    const state = this.activeShields.get(defender.id);
    if (!state || nowTick >= state.expiresAtTick) {
      return false;
    }

    const cfg = TRIGGER_BALANCE.SHIELD;
    const sourceLoc =
      incomingOrigin ??
      pendingOrigin ??
      (attacker && attacker.isValid
        ? {
            x: attacker.location.x,
            y: attacker.location.y + 1.0,
            z: attacker.location.z,
          }
        : undefined);
    // 非エンティティ環境ダメージ（火・毒・窒息・落下など）は正面エネルギーシールド対象外
    if (!sourceLoc) {
      return false;
    }

    const defenderTorso: Vector3 = {
      x: defender.location.x,
      y: defender.location.y + 1.0,
      z: defender.location.z,
    };
    const alignment = computeShieldAlignment(
      defender.getViewDirection(),
      defenderTorso,
      sourceLoc
    );
    if (alignment < cfg.blockCosThreshold) {
      return false;
    }

    let healthComp: EntityHealthComponent | undefined;
    if (restoreHealth) {
      healthComp = defender.getComponent(EntityComponentTypes.Health) as
        | EntityHealthComponent
        | undefined;
      if (healthComp && healthComp.currentValue <= 0) {
        return false;
      }
    }

    const effMult = Math.max(0.1, shieldCostMultiplier ?? pendingMult);
    const trionCost = Math.max(
      1,
      Math.round(damage * cfg.blockDamageMultiplier * effMult)
    );
    const hadEnough = TrionManager.consume(defender, trionCost);
    state.absorbedTrion += trionCost;

    // 防御成功分は HP ダメージを相殺（実ダメージ発生後の entityHurt 経由時のみ）
    if (restoreHealth && healthComp && healthComp.currentValue > 0) {
      const restored = Math.min(
        healthComp.effectiveMax,
        healthComp.currentValue + damage
      );
      healthComp.setCurrentValue(restored);
    }

    const head = defender.getHeadLocation();
    const basis = VectorMath.buildBasis(defender.getViewDirection());
    const impactCenter = VectorMath.add(head, VectorMath.scale(basis.forward, 1.35));

    try {
      defender.dimension.spawnParticle(PARTICLE_IDS.TRION_HEX, impactCenter);
      defender.dimension.spawnParticle(PARTICLE_IDS.TRION_CUBE, impactCenter);
      defender.dimension.playSound("chime.amethyst_block", impactCenter, {
        pitch: 2.0,
        volume: 0.85,
      });
      defender.dimension.playSound("random.anvil_land", impactCenter, {
        pitch: 2.0,
        volume: 0.35,
      });
    } catch {
      // 無視
    }

    if (!hadEnough || state.absorbedTrion >= cfg.maxAbsorbPerToggle) {
      this.deactivate(defender);
      try {
        defender.dimension.spawnParticle(PARTICLE_IDS.SHIELD_SHATTER, impactCenter);
        defender.dimension.playSound("random.glass", impactCenter, {
          pitch: 1.25,
          volume: 1.0,
        });
        defender.dimension.playSound("respawn_anchor.deplete", impactCenter, {
          pitch: 1.75,
          volume: 0.8,
        });
      } catch {
        // 無視
      }
      BorderFx.shakeCamera(defender, 0.35, 0.2);
      BorderFx.notifyOperator(
        defender,
        effMult > 1.0
          ? "§eSHIELD PIERCE BREAK§7 — 高出力攻撃によりトリオンシールドが貫通破砕されました！"
          : "§eSHIELD BREAK§7 — 耐久限界によりトリオンシールドが破砕されました！",
        "warn",
        false
      );
    }

    return true;
  }

  /**
   * 4Hz 呼び出し: シールド期限切れ自動解除・一人称でも視認しやすい六角形外縁ホログラム維持
   */
  static tickPlayer(player: Player, currentTick: number): void {
    const state = this.activeShields.get(player.id);
    if (!state) return;

    if (currentTick >= state.expiresAtTick) {
      this.deactivate(player);
      return;
    }

    this.spawnShieldParticles(player, false);
  }

  static deactivate(player: Player): void {
    this.activeShields.delete(player.id);
    try {
      player.setProperty(ENTITY_PROPERTIES.IS_SHIELD_ACTIVE, false);
    } catch {
      // 無視
    }
  }

  static clearPlayer(playerId: string): void {
    this.activeShields.delete(playerId);
    this.cooldowns.delete(playerId);
    this.pendingDamageMultipliers.delete(playerId);
    this.pendingIncomingOrigins.delete(playerId);
  }

  private static spawnShieldParticles(player: Player, includeCenter: boolean): void {
    const origin = player.getHeadLocation();
    const basis = VectorMath.buildBasis(player.getViewDirection());
    const center = VectorMath.add(origin, VectorMath.scale(basis.forward, 1.4));
    const dim = player.dimension;

    if (includeCenter) {
      try {
        dim.spawnParticle(PARTICLE_IDS.TRION_HEX, {
          x: center.x,
          y: center.y - 0.15,
          z: center.z,
        });
      } catch {
        return;
      }
    }

    // 照準中央を妨げない外周ハニカム6頂点にホログラム粒子を配置
    const radius = 0.78;
    for (let i = 0; i < 6; i++) {
      const theta = (i * Math.PI) / 3;
      const pt = VectorMath.add(
        center,
        VectorMath.add(
          VectorMath.scale(basis.right, Math.cos(theta) * radius),
          VectorMath.scale(basis.up, Math.sin(theta) * radius - 0.18)
        )
      );
      try {
        dim.spawnParticle(PARTICLE_IDS.TRION_HEX, pt);
      } catch {
        break;
      }
    }
  }
}
