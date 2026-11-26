import {
  EntityComponentTypes,
  EntityEquippableComponent,
  EquipmentSlot,
  Player,
  system,
  world,
} from "@minecraft/server";
import { ITEM_IDS, PARTICLE_IDS, TRION_CONFIG } from "./config/constants";
import { PlayerConfig } from "./config/PlayerConfig";
import { BailoutSystem } from "./core/BailoutSystem";
import { BorderFx } from "./core/BorderFx";
import { HudManager } from "./core/HudManager";
import { TrionManager } from "./core/TrionManager";
import { ChargeInputHandler } from "./input/ChargeInputHandler";
import { Bagworm } from "./triggers/Bagworm";
import { BulletSystem } from "./triggers/BulletSystem";
import { Grasshopper } from "./triggers/Grasshopper";
import { Shield } from "./triggers/Shield";
import { SniperSystem } from "./triggers/SniperSystem";
import { TriggerManager } from "./triggers/TriggerManager";
import { ViperSelector } from "./triggers/ViperSelector";
import { LoadoutMenu } from "./ui/LoadoutMenu";

// 1. 入力ハンドラ・フック初期化
ChargeInputHandler.init();

BailoutSystem.registerResetHandler((player) => {
  Bagworm.deactivate(player);
  TriggerManager.resetCombatState(player);
});

HudManager.registerOverlayProvider((player, heldItemId) => {
  if (heldItemId !== ITEM_IDS.VIPER) return "";
  const cfg = PlayerConfig.load(player);
  const preset = ViperSelector.getCurrentPreset(player);
  const hint = cfg.controlMode === "wheel" ? "Sneak+Wheel" : "長押し切替";
  return `§a◈ ${preset.shortLabel} §8(${hint})`;
});

// 2. ワールド読込・プレイヤー参加/退出イベント
world.afterEvents.worldLoad.subscribe(() => {
  console.warn(`[WT Addon] Script engine initialized (tick=${system.currentTick}).`);
});

world.afterEvents.playerSpawn.subscribe((event) => {
  TrionManager.initPlayer(event.player);
  if (event.initialSpawn) {
    TriggerManager.ensureTerminal(event.player);
    BorderFx.notifyOperator(
      event.player,
      "§bBORDER HQ-OS 接続完了§7 — 端末（§fwt:terminal§7）から §bTRIGGER ON§7 を実行できます。",
      "info"
    );
  }
});

world.afterEvents.playerLeave.subscribe((event) => {
  ChargeInputHandler.clearPlayer(event.playerId);
  TriggerManager.clearPlayer(event.playerId);
});

// 3. アイテム使用イベント（設定端末・各トリガー発動）
world.afterEvents.itemUse.subscribe((event) => {
  const player = event.source;
  const itemId = event.itemStack.typeId;

  if (itemId === ITEM_IDS.TERMINAL) {
    void LoadoutMenu.openMainMenu(player);
    return;
  }

  if (itemId === ITEM_IDS.EGRET) {
    SniperSystem.fire(player, "egret");
    return;
  }
  if (itemId === ITEM_IDS.IBIS) {
    SniperSystem.fire(player, "ibis");
    return;
  }

  if (itemId === ITEM_IDS.VIPER) {
    const cfg = PlayerConfig.load(player);
    if (cfg.controlMode === "wheel") {
      BulletSystem.spawnViper(player);
    }
    return;
  }

  TriggerManager.handleItemUse(player, system.currentTick);
});

// 4. 被弾イベント（シールド防御 → トリオン損傷＆漏出エフェクト → ベイルアウト判定）
world.afterEvents.entityHurt.subscribe((event) => {
  if (!(event.hurtEntity instanceof Player)) return;
  const defender = event.hurtEntity;
  const attacker = event.damageSource.damagingEntity;

  const blocked = Shield.tryBlock(defender, attacker, event.damage);
  if (!blocked) {
    TrionManager.consume(
      defender,
      Math.round(event.damage * TRION_CONFIG.DAMAGE_TO_TRION_MULTIPLIER)
    );
    // トリオン体被弾時のエメラルド漏出クラック演出
    try {
      defender.dimension.spawnParticle(PARTICLE_IDS.TRION_LEAK, {
        x: defender.location.x,
        y: defender.location.y + 1.05,
        z: defender.location.z,
      });
    } catch {
      // 無視
    }
    if (event.damage >= 6) {
      BorderFx.shakeCamera(defender, Math.min(0.4, event.damage * 0.03), 0.14);
    }
  }

  BailoutSystem.checkAndTrigger(defender);
});

// 5. 統合メインループ（20Hz / 4Hz / 1Hz 間引き実行）
system.runInterval(() => {
  const tick = system.currentTick;

  BulletSystem.tick();
  Grasshopper.tick();

  const players = world.getAllPlayers();

  for (const player of players) {
    const equippable = player.getComponent(EntityComponentTypes.Equippable) as
      | EntityEquippableComponent
      | undefined;
    const heldItem = equippable?.getEquipment(EquipmentSlot.Mainhand);
    const itemId = heldItem?.typeId ?? "";

    if (PlayerConfig.load(player).controlMode === "wheel") {
      ViperSelector.tick(player, itemId === ITEM_IDS.VIPER);
    }

    if (tick % 5 === 0) {
      const isEgret = itemId === ITEM_IDS.EGRET;
      const isIbis = itemId === ITEM_IDS.IBIS;
      const isHoldingSniper = isEgret || isIbis;
      SniperSystem.tickZoom(
        player,
        isHoldingSniper,
        isIbis ? "ibis" : isEgret ? "egret" : undefined
      );
      TriggerManager.tickPlayer(player, tick);
      HudManager.update(player, itemId);
    }

    if (tick % 20 === 0) {
      Bagworm.tickDrain(player);
      TrionManager.tickLeak(player);
      BailoutSystem.checkAndTrigger(player);
    }
  }
}, 1);
