import { Entity, Player, system, world } from "@minecraft/server";
import { MARKED_TAG, PARTICLE_IDS, TRIGGER_BALANCE } from "../config/constants";
import { BorderFx } from "../core/BorderFx";
import { CombatResolver } from "../core/CombatResolver";

interface MarkEntry {
  expiresAtTick: number;
  dimensionId: string;
}

/**
 * オプショントリガー「スタアメーカー（wt:starmaker）」マーキング管理
 * 命中対象へ wt_marked タグと位置ビーコン粒子を付与し、バッグワーム／カメレオンによるステルスを看破する。
 */
export class Starmaker {
  private static readonly markedTargets = new Map<string, MarkEntry>();

  static markTarget(
    target: Entity,
    currentTick = system.currentTick,
    attacker?: Player
  ): void {
    if (!target.isValid) return;

    try {
      target.addTag(MARKED_TAG);
      target.dimension.spawnParticle(PARTICLE_IDS.TRION_HEX, {
        x: target.location.x,
        y: target.location.y + 1.2,
        z: target.location.z,
      });
      target.dimension.playSound("note.pling", target.location, {
        pitch: 1.8,
        volume: 0.9,
      });
    } catch {
      // 無視
    }

    this.markedTargets.set(target.id, {
      expiresAtTick: currentTick + TRIGGER_BALANCE.STARMAKER.markDurationTicks,
      dimensionId: target.dimension.id,
    });
    CombatResolver.applyStarmaker(
      target,
      TRIGGER_BALANCE.STARMAKER.markDurationTicks,
      currentTick
    );

    if (attacker && attacker.isValid) {
      BorderFx.notifyOperator(
        attacker,
        "§dSTARMAKER§7 — 対象をマーキング（ステルス看破・装甲-5／被ダメ1.25倍）",
        "info",
        false
      );
    }
  }

  /**
   * 4Hz 呼び出し: 頭上ビーコン粒子描画および期限切れマークの解除
   */
  static tick(currentTick: number): void {
    if (this.markedTargets.size === 0) return;

    for (const [entityId, entry] of this.markedTargets.entries()) {
      let entity: Entity | undefined;
      try {
        entity = world.getEntity(entityId);
      } catch {
        entity = undefined;
      }

      if (!entity || !entity.isValid || currentTick >= entry.expiresAtTick) {
        if (entity && entity.isValid) {
          try {
            entity.removeTag(MARKED_TAG);
          } catch {
            // 無視
          }
        }
        CombatResolver.clearStarmaker(entityId);
        this.markedTargets.delete(entityId);
        continue;
      }

      try {
        entity.dimension.spawnParticle(PARTICLE_IDS.TRION_CUBE, {
          x: entity.location.x,
          y: entity.location.y + 2.25,
          z: entity.location.z,
        });
      } catch {
        // 未ロードチャンク時は無視
      }
    }
  }

  static resetPlayerState(player: Player): void {
    this.markedTargets.delete(player.id);
    CombatResolver.clearStarmaker(player.id);
    try {
      player.removeTag(MARKED_TAG);
    } catch {
      // 無視
    }
  }

  static clearPlayer(playerId: string): void {
    this.markedTargets.delete(playerId);
    CombatResolver.clearStarmaker(playerId);
  }

  static clearAll(): void {
    for (const entityId of this.markedTargets.keys()) {
      CombatResolver.clearStarmaker(entityId);
      try {
        const entity = world.getEntity(entityId);
        if (entity && entity.isValid) {
          entity.removeTag(MARKED_TAG);
        }
      } catch {
        // 無視
      }
    }
    this.markedTargets.clear();
  }
}
