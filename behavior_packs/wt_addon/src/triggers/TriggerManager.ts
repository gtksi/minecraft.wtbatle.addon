import {
  EntityComponentTypes,
  EntityEquippableComponent,
  EntityInventoryComponent,
  EquipmentSlot,
  ItemStack,
  Player,
} from "@minecraft/server";
import { ITEM_IDS } from "../config/constants";
import { PlayerConfig } from "../config/PlayerConfig";
import { BailoutSystem } from "../core/BailoutSystem";
import { BorderFx } from "../core/BorderFx";
import { CombatResolver } from "../core/CombatResolver";
import { TrionManager } from "../core/TrionManager";
import { Bagworm } from "./Bagworm";
import { BulletSystem } from "./BulletSystem";
import { Chameleon } from "./Chameleon";
import { DummyBeacon } from "./DummyBeacon";
import { Escudo } from "./Escudo";
import { Grasshopper } from "./Grasshopper";
import { Kogetsu } from "./Kogetsu";
import { Raygust } from "./Raygust";
import { Scorpion } from "./Scorpion";
import { Shield } from "./Shield";
import { SniperSystem } from "./SniperSystem";
import { Spider } from "./Spider";
import { Starmaker } from "./Starmaker";
import { ViperSelector } from "./ViperSelector";
import { resolveCompositeKind } from "../utils/CompositeBullet";

/**
 * メイン/サブトリガーの状態管理・ディスパッチ・「トリガーオン」換装・クリーンアップ司令塔
 */
export class TriggerManager {
  /**
   * カメレオン展開中のトリガー使用時に CD / トリオン不足で不発となった場合の誤解除を防ぎつつ、
   * 攻撃成功時は奇襲ウィンドウ適用後に光学迷彩を解除する共通ラッパー。
   */
  static runWithChameleonGuard(player: Player, action: () => boolean): boolean {
    if (!Chameleon.isActive(player)) {
      return action();
    }
    CombatResolver.grantAmbushWindow(player);
    const activated = action();
    if (activated) {
      const ambushStillUnused = CombatResolver.hasAmbushWindow(player.id);
      Chameleon.cancelOnCombatAction(player, ambushStillUnused);
    } else {
      CombatResolver.clearAmbushWindow(player.id);
    }
    return activated;
  }

  static handleItemUse(
    player: Player,
    currentTick: number,
    heldItemId?: string
  ): void {
    let typeId = heldItemId;
    if (!typeId) {
      const equippable = player.getComponent(EntityComponentTypes.Equippable) as
        | EntityEquippableComponent
        | undefined;
      typeId = equippable?.getEquipment(EquipmentSlot.Mainhand)?.typeId;
    }
    if (!typeId) return;

    if (typeId === ITEM_IDS.CHAMELEON) {
      Chameleon.toggle(player, currentTick, () => {
        if (Bagworm.isActive(player)) {
          Bagworm.deactivate(player, true);
        }
      });
      return;
    }

    // 原作準拠：カメレオン展開中に他WTトリガーが実際に発動したときのみ光学迷彩を自動解除
    switch (typeId) {
      case ITEM_IDS.KOGETSU:
        this.runWithChameleonGuard(player, () => Kogetsu.executeSenku(player, currentTick));
        break;
      case ITEM_IDS.SCORPION:
        this.runWithChameleonGuard(player, () => Scorpion.use(player, currentTick));
        break;
      case ITEM_IDS.RAYGUST:
        this.runWithChameleonGuard(player, () => Raygust.use(player, currentTick));
        break;
      case ITEM_IDS.SHIELD:
        this.runWithChameleonGuard(player, () => Shield.toggle(player, currentTick));
        break;
      case ITEM_IDS.ESCUDO:
        this.runWithChameleonGuard(player, () => Escudo.deploy(player, currentTick));
        break;
      case ITEM_IDS.ASTEROID:
        this.runWithChameleonGuard(player, () => {
          if (player.isSneaking) {
            const cfg = PlayerConfig.load(player);
            const comp = resolveCompositeKind(typeId, cfg.mainTriggers, cfg.subTriggers, {
              meteora: ITEM_IDS.METEORA,
              viper: ITEM_IDS.VIPER,
              hound: ITEM_IDS.HOUND,
              asteroid: ITEM_IDS.ASTEROID,
            });
            if (comp) {
              return BulletSystem.spawnComposite(player, comp);
            }
          }
          return BulletSystem.spawnAsteroid(player);
        });
        break;
      case ITEM_IDS.HOUND:
        this.runWithChameleonGuard(player, () => {
          if (player.isSneaking) {
            const cfg = PlayerConfig.load(player);
            const comp = resolveCompositeKind(typeId, cfg.mainTriggers, cfg.subTriggers, {
              meteora: ITEM_IDS.METEORA,
              viper: ITEM_IDS.VIPER,
              hound: ITEM_IDS.HOUND,
              asteroid: ITEM_IDS.ASTEROID,
            });
            if (comp) {
              return BulletSystem.spawnComposite(player, comp);
            }
          }
          return BulletSystem.spawnHound(player);
        });
        break;
      case ITEM_IDS.METEORA:
        this.runWithChameleonGuard(player, () => {
          if (player.isSneaking) {
            const cfg = PlayerConfig.load(player);
            const comp = resolveCompositeKind(typeId, cfg.mainTriggers, cfg.subTriggers, {
              meteora: ITEM_IDS.METEORA,
              viper: ITEM_IDS.VIPER,
              hound: ITEM_IDS.HOUND,
              asteroid: ITEM_IDS.ASTEROID,
            });
            if (comp) {
              return BulletSystem.spawnComposite(player, comp);
            }
          }
          return BulletSystem.spawnMeteora(player);
        });
        break;
      case ITEM_IDS.GRASSHOPPER:
        this.runWithChameleonGuard(player, () => Grasshopper.use(player, currentTick));
        break;
      case ITEM_IDS.BAGWORM:
        Bagworm.toggle(player, currentTick, () => {
          if (Chameleon.isActive(player)) {
            Chameleon.deactivate(player, false, true);
          }
        });
        break;
      case ITEM_IDS.STARMAKER:
        this.runWithChameleonGuard(player, () => BulletSystem.spawnStarmaker(player));
        break;
      case ITEM_IDS.SPIDER:
        this.runWithChameleonGuard(player, () => Spider.deploy(player, currentTick));
        break;
      case ITEM_IDS.LEAD_BULLET:
        this.runWithChameleonGuard(player, () => BulletSystem.spawnLeadBullet(player));
        break;
      case ITEM_IDS.DUMMY_BEACON:
        this.runWithChameleonGuard(player, () => DummyBeacon.deploy(player, currentTick));
        break;
      default:
        break;
    }
  }

  /**
   * ロードアウト設定に基づいてホットバーへトリガーアイテムと設定端末を配布し、
   * 「トリガーオン！」換装シーケンスを実行する
   */
  static giveLoadout(player: Player, playTriggerOn = true): void {
    const inventory = player.getComponent(EntityComponentTypes.Inventory) as
      | EntityInventoryComponent
      | undefined;
    const container = inventory?.container;
    if (!container) return;

    const cfg = PlayerConfig.load(player);

    const uniqueTriggers: string[] = [];
    for (const id of [...cfg.mainTriggers, ...cfg.subTriggers]) {
      if (!uniqueTriggers.includes(id) && uniqueTriggers.length < 8) {
        uniqueTriggers.push(id);
      }
    }

    for (let slot = 0; slot < 8; slot++) {
      const itemId = uniqueTriggers[slot];
      if (itemId) {
        try {
          container.setItem(slot, new ItemStack(itemId, 1));
        } catch {
          // 未登録アイテム時のフォールバック
        }
      } else {
        container.setItem(slot, undefined);
      }
    }

    try {
      container.setItem(8, new ItemStack(ITEM_IDS.TERMINAL, 1));
    } catch {
      // 無視
    }

    if (playTriggerOn) {
      BorderFx.playTriggerOn(player);
      BorderFx.notifyOperator(
        player,
        "§bTRIGGER ON§7 — ボーダー規格トリガーホルダーを展開しました。",
        "info",
        false
      );
    }
  }

  /**
   * 初回参加時に設定端末を持っていなければ付与する
   */
  static ensureTerminal(player: Player): void {
    const inventory = player.getComponent(EntityComponentTypes.Inventory) as
      | EntityInventoryComponent
      | undefined;
    const container = inventory?.container;
    if (!container) return;

    for (let i = 0; i < container.size; i++) {
      if (container.getItem(i)?.typeId === ITEM_IDS.TERMINAL) {
        return;
      }
    }

    try {
      container.addItem(new ItemStack(ITEM_IDS.TERMINAL, 1));
    } catch {
      // 無視
    }
  }

  /**
   * 4Hz 呼び出し: プレイヤー単位のトリガー継続状態を更新
   */
  static tickPlayer(player: Player, currentTick: number, heldItemId?: string): void {
    Shield.tickPlayer(player, currentTick);
    if (heldItemId !== undefined) {
      Raygust.tickPlayer(player, heldItemId, currentTick);
    }
  }

  /**
   * ベイルアウト時の戦闘状態一括リセット
   */
  static resetCombatState(player: Player): void {
    BulletSystem.clearPendingLaunches(player.id);
    Shield.deactivate(player);
    Bagworm.deactivate(player);
    SniperSystem.clearZoom(player);
    Grasshopper.resetPlayerState(player);
    Raygust.resetPlayerState(player);
    Chameleon.deactivate(player);
    Escudo.resetPlayerState(player);
    Starmaker.resetPlayerState(player);
    Spider.resetPlayerState(player);
    DummyBeacon.resetPlayerState(player);
    CombatResolver.resetPlayerState(player.id);
  }

  /**
   * プレイヤー退出時のメモリリーク防止
   */
  static clearPlayer(playerId: string): void {
    PlayerConfig.clearCache(playerId);
    TrionManager.clearPlayer(playerId);
    BailoutSystem.clearPlayer(playerId);
    CombatResolver.clearPlayer(playerId);
    Kogetsu.clearPlayer(playerId);
    Scorpion.clearPlayer(playerId);
    Raygust.clearPlayer(playerId);
    Shield.clearPlayer(playerId);
    Escudo.clearPlayer(playerId);
    Starmaker.clearPlayer(playerId);
    Spider.clearPlayer(playerId);
    DummyBeacon.clearPlayer(playerId);
    BulletSystem.clearPlayer(playerId);
    ViperSelector.clearPlayer(playerId);
    Grasshopper.clearPlayer(playerId);
    Bagworm.clearPlayer(playerId);
    Chameleon.clearPlayer(playerId);
    SniperSystem.clearPlayer(playerId);
  }
}
