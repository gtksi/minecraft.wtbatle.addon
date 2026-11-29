import {
  EasingType,
  EntityDamageCause,
  HudElement,
  HudVisibility,
  Player,
  system,
} from "@minecraft/server";
import {
  ENTITY_PROPERTIES,
  MARKED_TAG,
  PARTICLE_IDS,
  SCOPE_TITLE_CODES,
  STEALTH_TAG,
  TRIGGER_BALANCE,
} from "../config/constants";
import { BorderFx } from "../core/BorderFx";
import { TrionManager } from "../core/TrionManager";
import { BossController } from "../simulation/BossController";
import { NeighborSimManager } from "../simulation/NeighborSimManager";
import { RankWarManager } from "../simulation/RankWarManager";
import { VectorMath } from "../utils/VectorMath";
import { Shield } from "./Shield";

export type SniperKind = "egret" | "ibis" | "lightning";

export interface ScopeTelemetry {
  kind: SniperKind;
  distanceMeters: number | null;
  lockedTargetId: string | null;
  reloadRemainSec: number;
}

/**
 * スナイパーシステム（ライトニング・イーグレット・アイビス）
 * JSON UI 光学スコープ展開・FOV光学ズーム・リアルタイム距離計＆ロックオン・高輝度トリオンレーザー射撃を担う。
 */
export class SniperSystem {
  private static readonly cooldowns = new Map<string, number>();
  private static readonly zoomingKinds = new Map<string, SniperKind>();
  private static readonly telemetries = new Map<string, ScopeTelemetry>();
  private static readonly initializedPlayers = new Set<string>();
  private static readonly appliedZoomSlowness = new Set<string>();

  private static getConfig(kind: SniperKind) {
    return kind === "ibis"
      ? TRIGGER_BALANCE.IBIS
      : kind === "lightning"
        ? TRIGGER_BALANCE.LIGHTNING
        : TRIGGER_BALANCE.EGRET;
  }

  private static getCode(kind: SniperKind): string {
    return kind === "ibis"
      ? "IBIS"
      : kind === "lightning"
        ? "LIGHTNING"
        : "EGRET";
  }

  static getScopeTelemetry(playerId: string): ScopeTelemetry | undefined {
    return this.telemetries.get(playerId);
  }

  static fire(player: Player, kind: SniperKind): boolean {
    const cfg = this.getConfig(kind);
    const code = this.getCode(kind);

    const now = system.currentTick;
    const readyAt = this.cooldowns.get(player.id) ?? 0;
    if (now < readyAt) {
      const remainSec = ((readyAt - now) / 20).toFixed(1);
      BorderFx.notifyOperator(
        player,
        `§7${code} — チャージ中 (§f${remainSec}s§7)`,
        "warn"
      );
      return false;
    }

    if (!TrionManager.trySpend(player, cfg.trionCost)) {
      BorderFx.notifyInsufficientTrion(player, code);
      return false;
    }

    this.cooldowns.set(player.id, now + cfg.cooldownTicks);

    const origin = player.getHeadLocation();
    const basis = VectorMath.buildBasis(player.getViewDirection());
    const dir = basis.forward;
    const dim = player.dimension;

    // マズルショックリング（六角形ホログラム）
    const muzzlePos = VectorMath.add(origin, VectorMath.scale(dir, 1.35));
    try {
      dim.spawnParticle(PARTICLE_IDS.TRION_HEX, muzzlePos);
      if (kind === "ibis") {
        dim.spawnParticle(
          PARTICLE_IDS.TRION_HEX,
          VectorMath.add(origin, VectorMath.scale(dir, 2.2))
        );
      }
    } catch {
      // 無視
    }

    // ブロック着弾距離
    let maxDist: number = cfg.range;
    try {
      const blockHit = dim.getBlockFromRay(origin, dir, {
        maxDistance: cfg.range,
        includePassableBlocks: false,
        includeLiquidBlocks: false,
      });
      if (blockHit) {
        const blockPoint = VectorMath.add(
          blockHit.block.location,
          blockHit.faceLocation
        );
        maxDist = Math.min(maxDist, VectorMath.distance(origin, blockPoint));
      }
    } catch {
      // 未ロードチャンク等
    }

    // エンティティ着弾判定
    let hitEntityDist = maxDist;
    try {
      const entityHits = dim.getEntitiesFromRay(origin, dir, {
        maxDistance: maxDist,
        ignoreBlockCollision: true,
        excludeTypes: ["minecraft:item", "minecraft:xp_orb"],
      });

      for (const hit of entityHits) {
        if (
          hit.entity.id === player.id ||
          !hit.entity.isValid ||
          RankWarManager.isPvpBlocked(player.id, hit.entity)
        ) {
          continue;
        }
        hitEntityDist = hit.distance;

        if (NeighborSimManager.canPenetrateArmor(hit.entity, cfg.damage)) {
          try {
            if (kind === "ibis" && hit.entity instanceof Player) {
              Shield.markNextIncomingShieldMultiplier(
                hit.entity.id,
                TRIGGER_BALANCE.IBIS.shieldPierceBonus,
                now
              );
            }
            NeighborSimManager.markScriptDamagePass(hit.entity.id);
            const applied = hit.entity.applyDamage(cfg.damage, {
              cause: EntityDamageCause.entityAttack,
              damagingEntity: player,
            });
            if (!applied) {
              if (kind === "ibis") {
                Shield.clearPendingShieldMultiplier(hit.entity.id);
              }
              NeighborSimManager.consumeScriptDamagePass(hit.entity.id);
            } else {
              if (kind === "ibis") {
                try {
                  hit.entity.applyKnockback({ x: dir.x * 1.45, z: dir.z * 1.45 }, 0.45);
                } catch {
                  // 無視
                }
              }
              const hitLoc = VectorMath.add(origin, VectorMath.scale(dir, hit.distance));
              BorderFx.playTrionHit(dim, hitLoc, player, kind === "ibis");
            }
          } catch (err) {
            if (kind === "ibis") {
              Shield.clearPendingShieldMultiplier(hit.entity.id);
            }
            NeighborSimManager.consumeScriptDamagePass(hit.entity.id);
            console.warn(
              `[SniperSystem] applyDamage failed (${kind}) on ${hit.entity.typeId}: ${String(err)}`
            );
          }
        }
        break;
      }
    } catch (err) {
      console.warn(`[SniperSystem] getEntitiesFromRay failed (${kind}): ${String(err)}`);
    }

    // 高密度トリオンレーザー軌跡描画
    const step = kind === "ibis" ? 0.9 : 1.3;
    for (let d = 1.4; d <= hitEntityDist; d += step) {
      const pt = VectorMath.add(origin, VectorMath.scale(dir, d));
      try {
        dim.spawnParticle(PARTICLE_IDS.TRION_TRAIL, pt);
        if (kind === "ibis" && Math.round(d * 10) % 18 === 0) {
          dim.spawnParticle(PARTICLE_IDS.TRION_CUBE, pt);
        }
      } catch {
        break;
      }
    }

    // 着弾点エフェクト（壁着弾時も含む）
    if (hitEntityDist < cfg.range) {
      const endPt = VectorMath.add(origin, VectorMath.scale(dir, hitEntityDist - 0.15));
      try {
        dim.spawnParticle(
          kind === "ibis" ? PARTICLE_IDS.SHIELD_SHATTER : PARTICLE_IDS.TRION_CUBE,
          endPt
        );
      } catch {
        // 無視
      }
    }

    // 電子射撃サウンド & カメラ反動演出
    try {
      if (kind === "ibis") {
        dim.playSound("respawn_anchor.deplete", origin, { pitch: 1.55, volume: 1.0 });
        dim.playSound("random.explode", origin, { pitch: 1.45, volume: 0.85 });
        dim.playSound("chime.amethyst_block", origin, { pitch: 1.25, volume: 0.9 });
      } else if (kind === "lightning") {
        dim.playSound("firework.blast", origin, { pitch: 2.0, volume: 0.85 });
        dim.playSound("note.pling", origin, { pitch: 2.0, volume: 0.65 });
      } else {
        dim.playSound("firework.blast", origin, { pitch: 1.85, volume: 0.95 });
        dim.playSound("beacon.power", origin, { pitch: 1.95, volume: 0.65 });
      }
    } catch {
      // 無視
    }

    BorderFx.shakeCamera(
      player,
      kind === "ibis" ? 0.55 : kind === "lightning" ? 0.12 : 0.22,
      kind === "ibis" ? 0.24 : kind === "lightning" ? 0.08 : 0.12
    );

    if (kind === "ibis") {
      player.applyKnockback({ x: -dir.x * 0.55, z: -dir.z * 0.55 }, 0.12);
    }

    return true;
  }

  /**
   * 中頻度 (4Hz) 呼び出し: スコープ展開・FOV光学ズーム・距離計測＆ロックオン更新
   */
  static tickZoom(
    player: Player,
    isHoldingSniper: boolean,
    sniperKind?: SniperKind
  ): void {
    const shouldZoom = Boolean(isHoldingSniper && sniperKind && player.isSneaking);
    const prevKind = this.zoomingKinds.get(player.id);

    if (shouldZoom && sniperKind) {
      this.initializedPlayers.add(player.id);
      const cfg = this.getConfig(sniperKind);

      if (prevKind !== sniperKind) {
        this.zoomingKinds.set(player.id, sniperKind);
        try {
          player.onScreenDisplay.setHudVisibility(HudVisibility.Hide, [
            HudElement.Crosshair,
          ]);
          player.camera.setFov({
            fov: cfg.scopeFov,
            easeOptions: { easeTime: 0.16, easeType: EasingType.OutCubic },
          });
          player.playSound("beacon.power", { pitch: 1.95, volume: 0.35 });
          player.playSound("random.click", { pitch: 1.95, volume: 0.45 });
        } catch {
          // 無視
        }
      }

      try {
        if (cfg.zoomSlownessAmplifier > 0) {
          player.addEffect("slowness", 10, {
            amplifier: cfg.zoomSlownessAmplifier,
            showParticles: false,
          });
          this.appliedZoomSlowness.add(player.id);
        } else if (
          this.appliedZoomSlowness.delete(player.id) &&
          !BossController.isCubePrisoned(player.id)
        ) {
          player.removeEffect("slowness");
        }
        player.onScreenDisplay.setTitle(
          sniperKind === "ibis" ? SCOPE_TITLE_CODES.IBIS : SCOPE_TITLE_CODES.EGRET,
          {
            fadeInDuration: 0,
            stayDuration: 15,
            fadeOutDuration: 0,
          }
        );
      } catch {
        // 無視
      }

      // 距離計 & ターゲットロックオン計測
      const prevTelemetry = this.telemetries.get(player.id);
      const nextTelemetry = this.measureSightline(player, sniperKind, cfg.range);
      if (
        nextTelemetry.lockedTargetId &&
        nextTelemetry.lockedTargetId !== prevTelemetry?.lockedTargetId
      ) {
        try {
          player.playSound("note.hat", { pitch: 2.0, volume: 0.4 });
        } catch {
          // 無視
        }
      }
      this.telemetries.set(player.id, nextTelemetry);
    } else if (prevKind !== undefined) {
      this.clearZoom(player);
    } else if (!this.initializedPlayers.has(player.id)) {
      this.initializedPlayers.add(player.id);
      this.clearScopeOverlay(player);
    }
  }

  private static measureSightline(
    player: Player,
    kind: SniperKind,
    maxRange: number
  ): ScopeTelemetry {
    const origin = player.getHeadLocation();
    const dir = VectorMath.normalize(player.getViewDirection());
    const dim = player.dimension;

    let dist: number | null = null;
    try {
      const blockHit = dim.getBlockFromRay(origin, dir, {
        maxDistance: maxRange,
        includePassableBlocks: false,
        includeLiquidBlocks: false,
      });
      if (blockHit) {
        const pt = VectorMath.add(blockHit.block.location, blockHit.faceLocation);
        dist = VectorMath.distance(origin, pt);
      }
    } catch {
      // 無視
    }

    let lockedTargetId: string | null = null;
    try {
      const limit = dist ?? maxRange;
      const entityHits = dim.getEntitiesFromRay(origin, dir, {
        maxDistance: limit,
        ignoreBlockCollision: true,
        excludeTypes: ["minecraft:item", "minecraft:xp_orb"],
      });
      for (const hit of entityHits) {
        if (
          hit.entity.id === player.id ||
          !hit.entity.isValid ||
          RankWarManager.isPvpBlocked(player.id, hit.entity)
        ) {
          continue;
        }
        dist = hit.distance;
        // バッグワーム・カメレオン展開中は光学ロックオン抑制（スタアメーカー被弾時は看破）
        let cloaked = false;
        if (hit.entity instanceof Player) {
          try {
            if (!hit.entity.hasTag(MARKED_TAG)) {
              cloaked =
                hit.entity.hasTag(STEALTH_TAG) ||
                hit.entity.getProperty(ENTITY_PROPERTIES.IS_BAGWORM_ACTIVE) === true;
            }
          } catch {
            cloaked = false;
          }
        }
        if (!cloaked) {
          lockedTargetId = hit.entity.id;
        }
        break;
      }
    } catch {
      // 無視
    }

    const readyAt = this.cooldowns.get(player.id) ?? 0;
    const reloadRemainSec = Math.max(0, (readyAt - system.currentTick) / 20);

    return {
      kind,
      distanceMeters: dist !== null ? Math.round(dist * 10) / 10 : null,
      lockedTargetId,
      reloadRemainSec,
    };
  }

  static clearZoom(player: Player): void {
    const hadZoom = this.zoomingKinds.delete(player.id);
    const hadZoomSlowness = this.appliedZoomSlowness.delete(player.id);
    this.telemetries.delete(player.id);
    if (!hadZoom) return;

    if (hadZoomSlowness && !BossController.isCubePrisoned(player.id)) {
      try {
        player.removeEffect("slowness");
      } catch {
        // 無視
      }
    }
    try {
      player.camera.setFov({
        easeOptions: { easeTime: 0.14, easeType: EasingType.OutQuad },
      });
      player.onScreenDisplay.setHudVisibility(HudVisibility.Reset, [
        HudElement.Crosshair,
      ]);
    } catch {
      // 無視
    }
    this.clearScopeOverlay(player);
  }

  /**
   * 空文字列の setTitle("") は ClearTitle 扱いとなりクライアント側の
   * #hud_title_text_string キャッシュが直前の値のまま残るため、
   * 不可視のリセット用フォーマットコードで明示的に上書きして非表示化する。
   */
  private static clearScopeOverlay(player: Player): void {
    try {
      player.onScreenDisplay.setTitle(SCOPE_TITLE_CODES.CLEAR, {
        fadeInDuration: 0,
        stayDuration: 1,
        fadeOutDuration: 0,
      });
    } catch {
      // 無視
    }
  }

  static clearPlayer(playerId: string): void {
    this.cooldowns.delete(playerId);
    this.zoomingKinds.delete(playerId);
    this.telemetries.delete(playerId);
    this.initializedPlayers.delete(playerId);
    this.appliedZoomSlowness.delete(playerId);
  }
}
