import {
  EasingType,
  EntityComponentTypes,
  EntityHealthComponent,
  Player,
  Vector3,
  system,
  world,
} from "@minecraft/server";
import {
  DEFAULT_HQ_LOCATION,
  DYNAMIC_PROPERTIES,
  ENTITY_PROPERTIES,
  PARTICLE_IDS,
  TRION_CONFIG,
} from "../config/constants";
import { VectorMath } from "../utils/VectorMath";
import { BattleStatsTracker } from "./BattleStatsTracker";
import { BorderFx } from "./BorderFx";
import { TrionManager } from "./TrionManager";

export type CombatResetHandler = (player: Player) => void;

interface ActiveBailoutTransfer {
  token: number;
  beamHandle: number;
  fadeHandle: number;
  arrivalHandle: number;
}

/**
 * 緊急脱出（ベイルアウト）の判定・光の奔流＆カメラワーク演出・本部転送
 */
export class BailoutSystem {
  private static readonly resetHandlers: CombatResetHandler[] = [];
  private static readonly bailoutCooldowns = new Map<string, number>();
  private static readonly inProgress = new Set<string>();
  private static readonly activeTransfers = new Map<string, ActiveBailoutTransfer>();
  private static nextTransferToken = 1;
  private static cachedHqLocation: Vector3 | null = null;

  static isBailingOut(playerId: string): boolean {
    return this.inProgress.has(playerId);
  }

  /**
   * 13tick のベイルアウト転送待機中に早期再出撃・退出が起きた際、遅延フェード／HQ転送を破棄する
   */
  static cancelBailoutTransfer(player: Player | string): void {
    const playerId = typeof player === "string" ? player : player.id;
    const transfer = this.activeTransfers.get(playerId);
    if (transfer) {
      this.activeTransfers.delete(playerId);
      for (const handle of [
        transfer.beamHandle,
        transfer.fadeHandle,
        transfer.arrivalHandle,
      ]) {
        try {
          system.clearRun(handle);
        } catch {
          // 無視
        }
      }
    }
    this.inProgress.delete(playerId);

    if (typeof player !== "string" && player.isValid) {
      try {
        player.camera.clear();
      } catch {
        // 無視
      }
      try {
        player.removeEffect("slowness");
        player.removeEffect("invisibility");
      } catch {
        // 無視
      }
    }
  }

  /**
   * バニラ即死（致死HP到達の entityDie）時にベイルアウト同等の一括状態リセット＆戦績処理を実行する
   */
  static onPlayerLethalDeath(player: Player): void {
    if (this.inProgress.has(player.id)) {
      this.cancelBailoutTransfer(player.id);
      return;
    }
    BattleStatsTracker.recordBailout(player.id);
    for (const handler of this.resetHandlers) {
      try {
        handler(player);
      } catch {
        // 個別ハンドラ失敗でも継続
      }
    }
  }

  /**
   * 上位層（main.ts）から Bagworm.deactivate / TriggerManager.resetCombatState 等を登録する。
   */
  static registerResetHandler(handler: CombatResetHandler): void {
    this.resetHandlers.push(handler);
  }

  static getHqLocation(): Vector3 {
    if (this.cachedHqLocation) {
      return { ...this.cachedHqLocation };
    }
    const raw = world.getDynamicProperty(DYNAMIC_PROPERTIES.HQ_LOCATION);
    if (typeof raw === "string") {
      try {
        const parsed = JSON.parse(raw) as Partial<Vector3>;
        if (
          typeof parsed.x === "number" &&
          typeof parsed.y === "number" &&
          typeof parsed.z === "number"
        ) {
          this.cachedHqLocation = { x: parsed.x, y: parsed.y, z: parsed.z };
          return { ...this.cachedHqLocation };
        }
      } catch {
        // フォールバックへ
      }
    }
    this.cachedHqLocation = { ...DEFAULT_HQ_LOCATION };
    return { ...this.cachedHqLocation };
  }

  static setHqLocation(location: Vector3): void {
    const rounded: Vector3 = {
      x: Math.round(location.x * 10) / 10,
      y: Math.round(location.y * 10) / 10,
      z: Math.round(location.z * 10) / 10,
    };
    this.cachedHqLocation = rounded;
    world.setDynamicProperty(
      DYNAMIC_PROPERTIES.HQ_LOCATION,
      JSON.stringify(rounded)
    );
  }

  static checkAndTrigger(player: Player): boolean {
    if (!player.isValid || this.inProgress.has(player.id)) {
      return false;
    }
    const now = system.currentTick;
    const lockedUntil = this.bailoutCooldowns.get(player.id) ?? 0;
    if (now < lockedUntil) {
      return false;
    }

    const currentTrion = TrionManager.getCurrent(player);
    const healthComp = player.getComponent(EntityComponentTypes.Health) as
      | EntityHealthComponent
      | undefined;
    const hp = healthComp?.currentValue ?? 20;
    if (hp <= 0) {
      return false;
    }

    if (currentTrion <= TRION_CONFIG.BAILOUT_THRESHOLD || hp <= 2) {
      this.executeBailout(player);
      return true;
    }

    return false;
  }

  static executeBailout(player: Player): void {
    if (!player.isValid || this.inProgress.has(player.id)) return;
    const healthComp = player.getComponent(EntityComponentTypes.Health) as
      | EntityHealthComponent
      | undefined;
    if (healthComp && healthComp.currentValue <= 0) return;

    this.inProgress.add(player.id);
    this.bailoutCooldowns.set(player.id, system.currentTick + 80);
    BattleStatsTracker.recordBailout(player.id);

    // 演出中の致死ダメージ事故を防ぐため先にHPとトリオンを安全域へ復帰
    healthComp?.resetToMaxValue();
    TrionManager.restoreFull(player);

    // 1. 全戦闘状態リセット（Bagworm解除・Shield解除・スコープ解除・Cooldown等）
    for (const handler of this.resetHandlers) {
      try {
        handler(player);
      } catch {
        // 個別ハンドラ失敗でも継続
      }
    }

    try {
      player.setProperty(ENTITY_PROPERTIES.IS_SHIELD_ACTIVE, false);
      player.setProperty(ENTITY_PROPERTIES.IS_BAGWORM_ACTIVE, false);
    } catch {
      // 無視
    }
    player.nameTag = player.name;

    const origin: Vector3 = { ...player.location };
    const dim = player.dimension;

    // 2. トリオン体崩壊クラック演出 & アナウンス
    try {
      dim.spawnParticle(PARTICLE_IDS.SHIELD_SHATTER, {
        x: origin.x,
        y: origin.y + 1.0,
        z: origin.z,
      });
      dim.spawnParticle(PARTICLE_IDS.TRION_LEAK, {
        x: origin.x,
        y: origin.y + 1.1,
        z: origin.z,
      });
      dim.playSound("beacon.deactivate", origin, { pitch: 1.55, volume: 1.1 });
      dim.playSound("trident.riptide_3", origin, { pitch: 1.65, volume: 0.95 });
    } catch {
      // 無視
    }

    world.sendMessage(
      `§8[§b◆ BORDER HQ§8]§r §f${player.name}§7 — トリオン体損傷限界。§b緊急脱出（ベイルアウト）§7を確認。`
    );
    player.onScreenDisplay.setTitle("§b◆ BAIL OUT ◆", {
      subtitle: "§7EMERGENCY EXTRACTION §8// §fHQ TRANSFER",
      fadeInDuration: 3,
      stayDuration: 36,
      fadeOutDuration: 12,
    });

    // 3. 引き俯瞰カメラワーク（遮蔽物がない場合は上空引きカメラから光の奔流を映す）
    const view = player.getViewDirection();
    const backXZ = VectorMath.normalize({ x: -view.x, y: 0, z: -view.z });
    const camStart: Vector3 = {
      x: origin.x + backXZ.x * 3.8,
      y: origin.y + 2.8,
      z: origin.z + backXZ.z * 3.8,
    };
    const camEnd: Vector3 = {
      x: origin.x + backXZ.x * 5.2,
      y: origin.y + 7.5,
      z: origin.z + backXZ.z * 5.2,
    };

    try {
      player.camera.setCamera("minecraft:free", {
        location: camStart,
        facingLocation: { x: origin.x, y: origin.y + 1.5, z: origin.z },
      });
      player.camera.setCamera("minecraft:free", {
        location: camEnd,
        facingLocation: { x: origin.x, y: origin.y + 6.0, z: origin.z },
        easeOptions: { easeTime: 0.65, easeType: EasingType.OutCubic },
      });
    } catch {
      // フリーカメラ非対応環境はフォールバック
    }

    // 4. 上空へ突き抜ける光の奔流アニメーション（0.6秒 / 12ティック）
    const transferToken = this.nextTransferToken++;
    let step = 0;
    const beamHandle = system.runInterval(() => {
      if (
        step >= 6 ||
        this.activeTransfers.get(player.id)?.token !== transferToken
      ) {
        system.clearRun(beamHandle);
        return;
      }

      const baseH = step * 3.6;
      for (let h = 0; h < 3.6; h += 0.9) {
        const y = origin.y + baseH + h;
        const angle = (baseH + h) * 0.9;
        try {
          dim.spawnParticle(PARTICLE_IDS.TRION_TRAIL, {
            x: origin.x,
            y,
            z: origin.z,
          });
          dim.spawnParticle("minecraft:endrod", {
            x: origin.x + Math.cos(angle) * 0.45,
            y,
            z: origin.z + Math.sin(angle) * 0.45,
          });
          if (h === 0) {
            dim.spawnParticle(PARTICLE_IDS.TRION_HEX, {
              x: origin.x,
              y,
              z: origin.z,
            });
          }
        } catch {
          break;
        }
      }
      step++;
    }, 2);

    // 5. トリオン発光フラッシュ → HQ転送 → カメラ解除
    const fadeHandle = system.runTimeout(() => {
      if (this.activeTransfers.get(player.id)?.token !== transferToken) return;
      if (!player.isValid) return;
      try {
        player.camera.fade({
          fadeColor: { red: 0.12, green: 0.96, blue: 0.88 },
          fadeTime: { fadeInTime: 0.14, holdTime: 0.14, fadeOutTime: 0.4 },
        });
      } catch {
        // 無視
      }
    }, 10);

    const arrivalHandle = system.runTimeout(() => {
      const current = this.activeTransfers.get(player.id);
      if (!current || current.token !== transferToken) return;
      this.activeTransfers.delete(player.id);
      this.inProgress.delete(player.id);
      try {
        system.clearRun(beamHandle);
      } catch {
        // 無視
      }
      if (!player.isValid) return;

      try {
        player.camera.clear();
      } catch {
        // 無視
      }

      const hq = this.getHqLocation();
      try {
        const overworld = world.getDimension("overworld");
        try {
          player.teleport(hq, { dimension: overworld });
        } catch {
          if (player.dimension.id === overworld.id) {
            player.teleport(hq);
          }
        }
      } catch {
        // 未ロード等でテレポート不可時は握りつぶす
      }

      try {
        player.removeEffect("slowness");
        player.removeEffect("invisibility");
      } catch {
        // 無視
      }

      // 本部到着リング演出（転送成否に関わらず現在のプレイヤー座標基準で描画）
      try {
        const arrivalLoc = player.location;
        for (let i = 0; i < 6; i++) {
          const theta = (i * Math.PI) / 3;
          player.dimension.spawnParticle(PARTICLE_IDS.TRION_HEX, {
            x: arrivalLoc.x + Math.cos(theta) * 0.8,
            y: arrivalLoc.y + 0.25,
            z: arrivalLoc.z + Math.sin(theta) * 0.8,
          });
        }
        player.playSound("beacon.activate", { pitch: 1.5, volume: 0.75 });
      } catch {
        // 無視
      }

      BorderFx.notifyOperator(
        player,
        "本部（HQ）への転送完了。トリオン体を再構築しました。",
        "info",
        false
      );
    }, 13);

    this.activeTransfers.set(player.id, {
      token: transferToken,
      beamHandle,
      fadeHandle,
      arrivalHandle,
    });
  }

  static clearPlayer(playerId: string): void {
    this.bailoutCooldowns.delete(playerId);
    this.cancelBailoutTransfer(playerId);
  }
}
