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
  static handleItemUse(player: Player, currentTick: number): void {
    const equippable = player.getComponent(EntityComponentTypes.Equippable) as
      | EntityEquippableComponent
      | undefined;
    const held = equippable?.getEquipment(EquipmentSlot.Mainhand);
    if (!held) return;

    if (held.typeId === ITEM_IDS.CHAMELEON) {
      if (Bagworm.isActive(player)) {
        Bagworm.deactivate(player);
      }
      Chameleon.toggle(player, currentTick);
      return;
    }

    // 原作準拠：カメレオン展開中に他トリガーを使用すると光学迷彩を自動解除
    Chameleon.cancelOnCombatAction(player);

    switch (held.typeId) {
      case ITEM_IDS.KOGETSU:
        Kogetsu.executeSenku(player, currentTick);
        break;
      case ITEM_IDS.SCORPION:
        Scorpion.use(player, currentTick);
        break;
      case ITEM_IDS.RAYGUST:
        Raygust.use(player, currentTick);
        break;
      case ITEM_IDS.SHIELD:
        Shield.toggle(player, currentTick);
        break;
      case ITEM_IDS.ESCUDO:
        Escudo.deploy(player, currentTick);
        break;
      case ITEM_IDS.ASTEROID:
        if (player.isSneaking) {
          const cfg = PlayerConfig.load(player);
          const comp = resolveCompositeKind(held.typeId, cfg.mainTriggers, cfg.subTriggers, {
            meteora: ITEM_IDS.METEORA,
            viper: ITEM_IDS.VIPER,
            hound: ITEM_IDS.HOUND,
            asteroid: ITEM_IDS.ASTEROID,
          });
          if (comp) {
            BulletSystem.spawnComposite(player, comp);
            break;
          }
        }
        BulletSystem.spawnAsteroid(player);
        break;
      case ITEM_IDS.HOUND:
        BulletSystem.spawnHound(player);
        break;
      case ITEM_IDS.METEORA:
        if (player.isSneaking) {
          const cfg = PlayerConfig.load(player);
          const comp = resolveCompositeKind(held.typeId, cfg.mainTriggers, cfg.subTriggers, {
            meteora: ITEM_IDS.METEORA,
            viper: ITEM_IDS.VIPER,
            hound: ITEM_IDS.HOUND,
            asteroid: ITEM_IDS.ASTEROID,
          });
          if (comp) {
            BulletSystem.spawnComposite(player, comp);
            break;
          }
        }
        BulletSystem.spawnMeteora(player);
        break;
      case ITEM_IDS.GRASSHOPPER:
        Grasshopper.use(player, currentTick);
        break;
      case ITEM_IDS.BAGWORM:
        Bagworm.toggle(player, currentTick);
        break;
      case ITEM_IDS.STARMAKER:
        BulletSystem.spawnStarmaker(player);
        break;
      case ITEM_IDS.SPIDER:
        Spider.deploy(player, currentTick);
        break;
      case ITEM_IDS.LEAD_BULLET:
        BulletSystem.spawnLeadBullet(player);
        break;
      case ITEM_IDS.DUMMY_BEACON:
        DummyBeacon.deploy(player, currentTick);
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
  static tickPlayer(player: Player, currentTick: number): void {
    Shield.tickPlayer(player, currentTick);
  }

  /**
   * ベイルアウト時の戦闘状態一括リセット
   */
  static resetCombatState(player: Player): void {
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
  }

  /**
   * プレイヤー退出時のメモリリーク防止
   */
  static clearPlayer(playerId: string): void {
    PlayerConfig.clearCache(playerId);
    TrionManager.clearPlayer(playerId);
    BailoutSystem.clearPlayer(playerId);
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
