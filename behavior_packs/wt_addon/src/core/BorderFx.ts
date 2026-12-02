import {
  CameraShakeType,
  Dimension,
  EasingType,
  Player,
  Vector3,
  system,
} from "@minecraft/server";
import { PARTICLE_IDS } from "../config/constants";
import { VectorMath } from "../utils/VectorMath";

export type OperatorTone = "info" | "warn" | "alert" | "stealth";

/**
 * ボーダー規格の電子音SE・オペレーター通信・トリガーオン換装・被弾クラック演出ユーティリティ
 */
export class BorderFx {
  private static readonly activeTriggerOnHandles = new Map<string, number>();
  private static fovPreserveChecker: ((playerId: string) => boolean) | null = null;

  static registerFovPreserveChecker(
    checker: ((playerId: string) => boolean) | null
  ): void {
    this.fovPreserveChecker = checker;
  }

  static clearPlayer(playerId: string): void {
    const handle = this.activeTriggerOnHandles.get(playerId);
    if (handle !== undefined) {
      this.activeTriggerOnHandles.delete(playerId);
      try {
        system.clearRun(handle);
      } catch {
        // 無視
      }
    }
  }
  /**
   * オペレーター風の戦況アナウンスを送信し、控えめな電子通知音を鳴らす
   */
  static notifyOperator(
    player: Player,
    message: string,
    tone: OperatorTone = "info",
    withSound = true
  ): void {
    const prefix =
      tone === "alert"
        ? "§8[§c! OPERATOR§8]§r"
        : tone === "warn"
          ? "§8[§e* OPERATOR§8]§r"
          : tone === "stealth"
            ? "§8[§7- OPERATOR§8]§r"
            : "§8[§b◆ OPERATOR§8]§r";

    player.sendMessage(`${prefix} ${message}`);

    if (!withSound) return;
    try {
      if (tone === "alert") {
        player.playSound("note.bit", { pitch: 1.5, volume: 0.55 });
        system.runTimeout(() => {
          if (player.isValid) {
            try {
              player.playSound("note.bit", { pitch: 1.15, volume: 0.55 });
            } catch {
              // 無視
            }
          }
        }, 4);
      } else if (tone === "warn") {
        player.playSound("note.hat", { pitch: 1.75, volume: 0.5 });
      } else {
        player.playSound("random.click", { pitch: 1.95, volume: 0.4 });
      }
    } catch {
      // 無視
    }
  }

  /**
   * トリオン不足時の電子エラー通知
   */
  static notifyInsufficientTrion(player: Player, triggerLabel: string): void {
    this.notifyOperator(
      player,
      `§c${triggerLabel}§7 — トリオン出力不足のため起動できません。`,
      "alert"
    );
  }

  /**
   * 「トリガーオン！」換装演出
   * 足元から頭上へ3層のエメラルド六角形スキャンリングがせり上がり、電子アルペジオと発光フェードを再生する
   */
  static playTriggerOn(player: Player): void {
    try {
      player.camera.fade({
        fadeColor: { red: 0.08, green: 0.94, blue: 0.84 },
        fadeTime: { fadeInTime: 0.06, holdTime: 0.05, fadeOutTime: 0.3 },
      });
      player.camera.setFov({
        fov: 62,
        easeOptions: { easeTime: 0.12, easeType: EasingType.OutQuad },
      });
    } catch {
      // カメラ非対応状況ではスキップ
    }

    player.onScreenDisplay.setTitle("§b◆ TRIGGER ON ◆", {
      subtitle: "§7TRION BODY ACTIVATED §8// §bBORDER COMBAT READY",
      fadeInDuration: 3,
      stayDuration: 28,
      fadeOutDuration: 10,
    });

    try {
      player.dimension.playSound("beacon.activate", player.location, {
        pitch: 1.85,
        volume: 0.8,
      });
      player.playSound("chime.amethyst_block", { pitch: 1.25, volume: 0.85 });
    } catch {
      // 無視
    }

    const prevHandle = this.activeTriggerOnHandles.get(player.id);
    if (prevHandle !== undefined) {
      try {
        system.clearRun(prevHandle);
      } catch {
        // 無視
      }
      this.activeTriggerOnHandles.delete(player.id);
    }

    let step = 0;
    const totalSteps = 8;
    const playerId = player.id;
    const handle = system.runInterval(() => {
      if (!player.isValid || step >= totalSteps) {
        system.clearRun(handle);
        if (this.activeTriggerOnHandles.get(playerId) === handle) {
          this.activeTriggerOnHandles.delete(playerId);
        }
        const preserveFov = this.fovPreserveChecker?.(playerId) ?? false;
        if (player.isValid && !preserveFov) {
          try {
            player.camera.setFov({
              easeOptions: { easeTime: 0.2, easeType: EasingType.InOutSine },
            });
          } catch {
            // 無視
          }
        }
        return;
      }

      const loc = player.location;
      const dim = player.dimension;
      const yOffset = (step / (totalSteps - 1)) * 2.05;
      const radius = 0.72;

      for (let i = 0; i < 6; i++) {
        const theta = (i * Math.PI) / 3 + step * 0.26;
        const pt: Vector3 = {
          x: loc.x + Math.cos(theta) * radius,
          y: loc.y + 0.08 + yOffset,
          z: loc.z + Math.sin(theta) * radius,
        };
        try {
          dim.spawnParticle(
            i % 2 === 0 ? PARTICLE_IDS.TRION_HEX : PARTICLE_IDS.TRION_TRAIL,
            pt
          );
        } catch {
          break;
        }
      }

      if (step === 3 || step === 6) {
        try {
          player.playSound("chime.amethyst_block", {
            pitch: step === 3 ? 1.55 : 1.95,
            volume: 0.75,
          });
        } catch {
          // 無視
        }
      }

      step++;
    }, 2);
    this.activeTriggerOnHandles.set(playerId, handle);
  }

  /**
   * 銃手／射手トリガー発動時の「トリオンキューブ展開」演出
   */
  static spawnCubeFormation(
    dim: Dimension,
    center: Vector3,
    right: Vector3,
    up: Vector3,
    count: number
  ): void {
    try {
      dim.spawnParticle(PARTICLE_IDS.TRION_HEX, center);
      for (let i = 0; i < count; i++) {
        const lane = i - (count - 1) / 2;
        const pos = VectorMath.add(
          center,
          VectorMath.add(
            VectorMath.scale(right, lane * 0.34),
            VectorMath.scale(up, (i % 2 === 0 ? 1 : -1) * 0.08)
          )
        );
        dim.spawnParticle(PARTICLE_IDS.TRION_CUBE, pos);
      }
      dim.playSound("chime.amethyst_block", center, { pitch: 1.95, volume: 0.7 });
      dim.playSound("random.click", center, { pitch: 2.0, volume: 0.4 });
    } catch {
      // 無視
    }
  }

  /**
   * トリオン体への着弾・クラック漏出エフェクト & 攻撃者への電子ヒットマーカー音
   */
  static playTrionHit(
    dim: Dimension,
    hitPos: Vector3,
    attacker?: Player,
    heavy = false
  ): void {
    try {
      dim.spawnParticle(PARTICLE_IDS.TRION_LEAK, hitPos);
      dim.spawnParticle(
        heavy ? PARTICLE_IDS.SHIELD_SHATTER : PARTICLE_IDS.TRION_CUBE,
        hitPos
      );
      dim.playSound("chime.amethyst_block", hitPos, {
        pitch: heavy ? 1.35 : 1.85,
        volume: heavy ? 0.95 : 0.7,
      });
    } catch {
      // 無視
    }

    if (attacker && attacker.isValid) {
      try {
        attacker.playSound("note.pling", {
          pitch: heavy ? 1.65 : 2.0,
          volume: 0.45,
        });
      } catch {
        // 無視
      }
    }
  }

  /**
   * 被弾時や高出力射撃時の軽いカメラシェイク演出
   */
  static shakeCamera(player: Player, intensity: number, duration = 0.16): void {
    try {
      player.camera.addShake({
        type: CameraShakeType.Rotational,
        intensity: Math.min(4.0, Math.max(0.05, intensity)),
        duration,
      });
    } catch {
      // 無視
    }
  }
}
