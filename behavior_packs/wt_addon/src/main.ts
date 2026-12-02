import {
  EntityComponentTypes,
  EntityDamageCause,
  EntityEquippableComponent,
  EntityHealthComponent,
  EquipmentSlot,
  Player,
  system,
  world,
} from "@minecraft/server";
import {
  COMBAT_CONFIG,
  ENTITY_PROPERTIES,
  ITEM_IDS,
  MARKED_TAG,
  PARTICLE_IDS,
  STAGE_BUILDER_CONFIG,
  STAGE_REPAIR_CONFIG,
  STEALTH_TAG,
  TRIGGER_BALANCE,
  TRION_CONFIG,
} from "./config/constants";
import { PlayerConfig } from "./config/PlayerConfig";
import { BailoutSystem } from "./core/BailoutSystem";
import { BorderFx } from "./core/BorderFx";
import { CombatResolver } from "./core/CombatResolver";
import { HudManager } from "./core/HudManager";
import { RadarSystem, type RadarScanContext } from "./core/RadarSystem";
import { TrionManager } from "./core/TrionManager";
import { ChargeInputHandler } from "./input/ChargeInputHandler";
import { BossController } from "./simulation/BossController";
import { NeighborSimManager } from "./simulation/NeighborSimManager";
import { RankWarManager } from "./simulation/RankWarManager";
import {
  STAGE_ENVIRONMENTS,
  STAGE_PRESETS,
  StageBuilder,
  type EnvironmentId,
  type StagePresetId,
} from "./stage/StageBuilder";
import { StageRepairManager } from "./stage/StageRepairManager";
import { Bagworm } from "./triggers/Bagworm";
import { BulletSystem } from "./triggers/BulletSystem";
import { Chameleon } from "./triggers/Chameleon";
import { DummyBeacon } from "./triggers/DummyBeacon";
import { Escudo } from "./triggers/Escudo";
import { Grasshopper } from "./triggers/Grasshopper";
import { Raygust } from "./triggers/Raygust";
import { Shield } from "./triggers/Shield";
import { SniperSystem } from "./triggers/SniperSystem";
import { Spider } from "./triggers/Spider";
import { Starmaker } from "./triggers/Starmaker";
import { TriggerManager } from "./triggers/TriggerManager";
import { ViperSelector } from "./triggers/ViperSelector";
import { LoadoutMenu } from "./ui/LoadoutMenu";
import { formatBossHudTag } from "./utils/BossRush";
import { COMPOSITE_META, resolveCompositeKind } from "./utils/CompositeBullet";
import {
  parseBuildArenaArgs,
  parseCaptureCommandArgs,
  parseSetEnvArgs,
} from "./utils/StageMath";

// 1. 入力ハンドラ・フック初期化
ChargeInputHandler.init();

BorderFx.registerFovPreserveChecker((playerId) => SniperSystem.isZooming(playerId));

const cubePrisonWarnTicks = new Map<string, number>();

function sanitizePlayerTransientState(player: Player): void {
  if (!player.isValid) return;
  SniperSystem.clearZoom(player, true);
  try {
    player.camera.clear();
  } catch {
    // 無視
  }
  if (!Bagworm.isActive(player) && !Chameleon.isActive(player)) {
    try {
      player.removeTag(STEALTH_TAG);
      player.nameTag = player.name;
    } catch {
      // 無視
    }
  }
  if (!Bagworm.isActive(player)) {
    try {
      player.setProperty(ENTITY_PROPERTIES.IS_BAGWORM_ACTIVE, false);
    } catch {
      // 無視
    }
  }
  if (!Chameleon.isActive(player)) {
    try {
      player.removeEffect("invisibility");
    } catch {
      // 無視
    }
  }
  if (!BossController.isCubePrisoned(player.id) && !CombatResolver.hasExternalSlowness(player.id)) {
    CombatResolver.clearAllSlowness(player);
  }
  if (!Raygust.isGuardActive(player.id)) {
    try {
      player.removeEffect("resistance");
    } catch {
      // 無視
    }
  }
  try {
    player.removeEffect("slow_falling");
  } catch {
    // 無視
  }
  if (!Shield.isActive(player)) {
    try {
      player.setProperty(ENTITY_PROPERTIES.IS_SHIELD_ACTIVE, false);
    } catch {
      // 無視
    }
  }
  try {
    player.removeTag(MARKED_TAG);
  } catch {
    // 無視
  }
}

CombatResolver.registerEnemyInterruptHandler((entityId) =>
  BossController.interruptCast(entityId)
);
CombatResolver.registerEnemyInterruptHandler((entityId) =>
  NeighborSimManager.interruptEnemyAction(entityId)
);

CombatResolver.registerEnemyDamageMultiplierProvider((target) =>
  NeighborSimManager.getDamageMultiplierForEnemy(target)
);

CombatResolver.registerPvpBlockChecker((attackerId, victim) => {
  if (!(victim instanceof Player) || attackerId === victim.id) return false;
  if (RankWarManager.isPvpBlocked(attackerId, victim)) return true;
  if (NeighborSimManager.isPvpBlockedInSim(attackerId, victim.id)) return true;
  if (
    !RankWarManager.isActive() &&
    BossController.hasActiveBossInDimension(victim.dimension.id)
  ) {
    return true;
  }
  return false;
});

// 対プレイヤーの Script/Trigger 被弾はバニラHP即死をバイパスし、シールド→トリオン消費→ベイルアウトで統一処理
CombatResolver.registerPlayerDamageHandler(
  ({
    attacker,
    defender,
    finalDamage,
    now,
    skipShield,
    beforeApplyToPlayer,
    onApplyFailedToPlayer,
  }) => {
    if (!defender.isValid || BailoutSystem.isBailingOut(defender.id)) {
      onApplyFailedToPlayer?.(defender);
      return false;
    }
    if (attacker instanceof Player) {
      if (CombatResolver.isPvpBlocked(attacker.id, defender)) {
        onApplyFailedToPlayer?.(defender);
        return false;
      }
      RankWarManager.recordDamage(defender.id, attacker.id, now);
    }

    beforeApplyToPlayer?.(defender);
    const blocked = skipShield
      ? false
      : Shield.tryBlock(defender, attacker, finalDamage, undefined, false);
    if (!blocked) {
      const effectiveDamage = Raygust.isGuardActive(defender.id)
        ? Math.round(finalDamage * TRIGGER_BALANCE.RAYGUST.guardDamageMultiplier)
        : finalDamage;
      TrionManager.consume(
        defender,
        Math.round(effectiveDamage * TRION_CONFIG.DAMAGE_TO_TRION_MULTIPLIER)
      );
      try {
        defender.dimension.spawnParticle(PARTICLE_IDS.TRION_LEAK, {
          x: defender.location.x,
          y: defender.location.y + 1.05,
          z: defender.location.z,
        });
      } catch {
        // 無視
      }
      if (effectiveDamage >= 6) {
        BorderFx.shakeCamera(defender, Math.min(0.4, effectiveDamage * 0.03), 0.14);
      }

      // 被弾手応え用の非致死1HPシェイク演出（バニラHPが減少し切って即死するのを防ぐ）
      const healthComp = defender.getComponent(EntityComponentTypes.Health) as
        | EntityHealthComponent
        | undefined;
      if (!BailoutSystem.isBailingOut(defender.id) && healthComp && healthComp.currentValue > 4) {
        try {
          CombatResolver.markScriptDamagePass(defender.id, now);
          const applied = defender.applyDamage(1, {
            cause: EntityDamageCause.override,
            damagingEntity: attacker && attacker.isValid ? attacker : undefined,
          });
          if (!applied) {
            CombatResolver.consumeScriptDamagePass(defender.id, now);
          } else {
            healthComp.resetToMaxValue();
          }
        } catch {
          CombatResolver.consumeScriptDamagePass(defender.id, now);
        }
      }
    }

    BailoutSystem.checkAndTrigger(defender);
    return true;
  }
);

BailoutSystem.registerResetHandler((player) => {
  BorderFx.clearPlayer(player.id);
  ChargeInputHandler.clearPlayer(player.id);
  Bagworm.deactivate(player);
  Chameleon.deactivate(player);
  TriggerManager.resetCombatState(player);
  BossController.releaseCubePrison(player, false);
  CombatResolver.clearAllSlowness(player);
  NeighborSimManager.onPlayerBailout(player);
  RankWarManager.onPlayerBailout(player);
});

// PvE 侵攻戦と PvP B級ランク戦とボスラッシュの同時起動を防止する相互停止フック
NeighborSimManager.registerPreStartHandler(() => {
  LoadoutMenu.cancelPendingGateStart();
  RankWarManager.stop(true, false);
  if (
    BossController.isBossRushActive() ||
    BossController.getActiveBossSummaries().length > 0
  ) {
    BossController.clearAll(false, false);
  }
});
RankWarManager.registerPreStartHandler(() => {
  LoadoutMenu.cancelPendingGateStart();
  if (NeighborSimManager.isActive()) {
    NeighborSimManager.stop(true, false);
  }
  if (
    BossController.isBossRushActive() ||
    BossController.getActiveBossSummaries().length > 0
  ) {
    BossController.clearAll(false, false);
  }
});
BossController.registerPreStartHandler(() => {
  LoadoutMenu.cancelPendingGateStart();
  RankWarManager.stop(true, false);
  if (NeighborSimManager.isActive()) {
    NeighborSimManager.stop(true, false);
  }
});

// ステージ修復・生成直前に残存エスクード隔壁と設置物を一括クリアしてブロック競合を防ぐ
StageRepairManager.registerRepairBlockChecker(() =>
  StageBuilder.isBusy()
    ? "§e[STAGE] §f現在ステージ生成中のため、ステージ修復を実行できません。"
    : null
);
StageRepairManager.registerPreRepairHandler(() => {
  Escudo.clearAll(true);
});
StageBuilder.registerPreBuildHandler(() => {
  LoadoutMenu.cancelPendingGateStart();
  Escudo.clearAll(true);
  Spider.clearAll();
  Starmaker.clearAll();
  DummyBeacon.clearAll();
  Grasshopper.clearAll();
});

HudManager.registerScopeProvider((playerId) =>
  SniperSystem.getScopeTelemetry(playerId)
);

RadarSystem.registerBeaconProvider((dimensionId) =>
  DummyBeacon.getActiveBeacons(dimensionId)
);

RadarSystem.registerStealthChecker(
  (target) => Bagworm.isActive(target) || Chameleon.isActive(target)
);

RadarSystem.registerAllyChecker(
  (observer, target) =>
    RankWarManager.isSameTeam(observer.id, target.id) ||
    (NeighborSimManager.isParticipant(observer.id) &&
      NeighborSimManager.isParticipant(target.id)) ||
    (!RankWarManager.isActive() &&
      BossController.hasActiveBossInDimension(observer.dimension.id))
);

RadarSystem.registerNeighborPresenceChecker(
  () =>
    NeighborSimManager.isActive() ||
    BossController.isBossRushActive() ||
    BossController.getActiveBossSummaries().length > 0
);

let cachedGlobalHudTagTick = -1;
let cachedGlobalHudTags: string[] = [];

function getGlobalHudTags(): string[] {
  const now = system.currentTick;
  if (cachedGlobalHudTagTick === now) {
    return cachedGlobalHudTags;
  }
  cachedGlobalHudTagTick = now;

  const globalTags: string[] = [];
  const sim = NeighborSimManager.getStatus();
  const coreTag =
    sim.defensePoint !== null
      ? ` ${sim.defenseCoreHp >= 3 ? "§a" : sim.defenseCoreHp === 2 ? "§e" : "§c"}CORE:${sim.defenseCoreHp}/${sim.defenseCoreMaxHp}`
      : "";
  if (sim.state === "running") {
    globalTags.push(
      `§c[W${sim.currentWave}/${sim.totalWaves}:${sim.remainingEnemies} STK:${sim.teamStock}${coreTag}§c]`
    );
  } else if (sim.state === "interval") {
    globalTags.push(
      `§e[INT W${sim.currentWave} ${sim.intervalRemainingSec}s STK:${sim.teamStock}${coreTag}§e]`
    );
  }
  const rankWar = RankWarManager.getStatus();
  if (rankWar.state === "running") {
    globalTags.push(
      rankWar.liveHudTag ?? `§e[RANKWAR ${rankWar.remainingSeconds}s]`
    );
  }
  const activeBosses = BossController.getActiveBossSummaries();
  const bossRushProgress = BossController.getBossRushProgress();
  const bossHudTag = formatBossHudTag(activeBosses[0] ?? null, bossRushProgress);
  if (bossHudTag) {
    globalTags.push(bossHudTag);
  }
  if (StageBuilder.isBusy()) {
    globalTags.push("§b[BUILD]");
  }
  if (StageRepairManager.isBusy()) {
    const stageStatus = StageRepairManager.getStatus();
    globalTags.push(
      `§b[REPAIR ${stageStatus.progressIndex}/${stageStatus.progressTotal}]`
    );
  }

  cachedGlobalHudTags = globalTags;
  return globalTags;
}

HudManager.registerStatusTagProvider((player) => {
  const tags: string[] = [];
  if (Bagworm.isActive(player)) {
    tags.push("§7[BAG]");
  }
  if (Shield.isActive(player)) {
    const integrity = Shield.getIntegrityRatio(player);
    const pct = integrity !== null ? ` ${Math.round(integrity * 100)}%` : "";
    tags.push(`§b[SHD${pct}]`);
  }
  if (BossController.isCubePrisoned(player.id)) {
    tags.push("§5[CUBED]");
  }
  if (Chameleon.isActive(player)) {
    tags.push("§3[CHM]");
  }
  if (CombatResolver.hasAmbushWindow(player.id)) {
    tags.push("§6[AMBUSH]");
  }
  const respawnSec = NeighborSimManager.getPlayerRespawnRemainingSec(player.id);
  if (respawnSec !== null) {
    tags.push(`§e[REBUILD ${respawnSec}s]`);
  } else if (NeighborSimManager.isPlayerPermanentOut(player.id)) {
    tags.push("§c[OUT]");
  }
  const rankWarTag = RankWarManager.getPlayerHudTag(player.id);
  if (rankWarTag) {
    tags.push(rankWarTag);
  }

  const globalTags = getGlobalHudTags();
  for (const tag of globalTags) {
    tags.push(tag);
  }
  return tags;
});

HudManager.registerOverlayProvider((player, heldItemId) => {
  if (heldItemId === ITEM_IDS.SCORPION) {
    return player.isSneaking
      ? "§a> MOLE CLAW §8(地中奇襲)"
      : "§b> BLADE §8(Sneak: モールクロー)";
  }
  if (heldItemId === ITEM_IDS.RAYGUST) {
    return player.isSneaking
      ? "§3> SHIELD MODE §8(耐性防御)"
      : "§b> THRUSTER §8(Sneak: 盾形態)";
  }
  if (
    heldItemId === ITEM_IDS.METEORA ||
    heldItemId === ITEM_IDS.ASTEROID ||
    heldItemId === ITEM_IDS.HOUND
  ) {
    const cfg = PlayerConfig.load(player);
    const comp = resolveCompositeKind(heldItemId, cfg.mainTriggers, cfg.subTriggers, {
      meteora: ITEM_IDS.METEORA,
      viper: ITEM_IDS.VIPER,
      hound: ITEM_IDS.HOUND,
      asteroid: ITEM_IDS.ASTEROID,
    });
    if (comp) {
      return player.isSneaking
        ? `§d> COMPOSITE: ${COMPOSITE_META[comp].shortTag} §8(発射準備完了)`
        : `§b> SHOOTER §8(Sneak: 合成弾 ${COMPOSITE_META[comp].shortTag})`;
    }
    return "";
  }
  if (heldItemId !== ITEM_IDS.VIPER) return "";
  const cfg = PlayerConfig.load(player);
  const preset = ViperSelector.getCurrentPreset(player);
  const hint = cfg.controlMode === "wheel" ? "Sneak+Wheel" : "長押し切替";
  return `§a> ${preset.shortLabel} §8(${hint})`;
});

// 2. ワールド読込・プレイヤー参加/退出イベント
world.afterEvents.worldLoad.subscribe(() => {
  console.warn(`[WT Addon] Script engine initialized (tick=${system.currentTick}).`);
  for (const player of world.getAllPlayers()) {
    TrionManager.initPlayer(player);
    sanitizePlayerTransientState(player);
    TriggerManager.ensureTerminal(player);
    StageBuilder.syncEnvironmentForPlayer(player);
  }
});

world.afterEvents.playerSpawn.subscribe((event) => {
  TrionManager.initPlayer(event.player);
  sanitizePlayerTransientState(event.player);
  if (event.initialSpawn) {
    TriggerManager.ensureTerminal(event.player);
    StageBuilder.syncEnvironmentForPlayer(event.player);
    BorderFx.notifyOperator(
      event.player,
      "§bBORDER HQ-OS 接続完了§7 — 端末（§fwt:terminal§7）から §bTRIGGER ON§7 を実行できます。",
      "info"
    );
  } else {
    // 死亡リスポーン時は旧戦闘状態・演出・ズーム・キューブ拘束を初期化し、wt:terminal 保持も保証する
    BorderFx.clearPlayer(event.player.id);
    TriggerManager.resetCombatState(event.player);
    TriggerManager.ensureTerminal(event.player);
    BossController.releaseCubePrison(event.player, false);
    CombatResolver.clearAllSlowness(event.player);
    if (TrionManager.getCurrent(event.player) <= TRION_CONFIG.BAILOUT_THRESHOLD) {
      TrionManager.restoreFull(event.player);
    }
  }
});

world.afterEvents.playerLeave.subscribe((event) => {
  cubePrisonWarnTicks.delete(event.playerId);
  wheelHeldItemCache.delete(event.playerId);
  BorderFx.clearPlayer(event.playerId);
  LoadoutMenu.cancelPendingGateStart(event.playerId);
  ChargeInputHandler.clearPlayer(event.playerId);
  TriggerManager.clearPlayer(event.playerId);
  CombatResolver.clearPlayer(event.playerId);
  BossController.clearPlayer(event.playerId);
  NeighborSimManager.clearPlayer(event.playerId);
  RankWarManager.clearPlayer(event.playerId);
});

world.afterEvents.entitySpawn.subscribe((event) => {
  BossController.ensureRegistered(event.entity);
});

world.afterEvents.entityDie.subscribe((event) => {
  if (event.deadEntity instanceof Player) {
    const killer = event.damageSource.damagingEntity;
    if (killer instanceof Player) {
      RankWarManager.recordDamage(event.deadEntity.id, killer.id, system.currentTick);
    }
    BailoutSystem.onPlayerLethalDeath(event.deadEntity);
    return;
  }
  NeighborSimManager.onEnemyDefeated(event.deadEntity);
  BossController.onEntityDie(event.deadEntity);
  CombatResolver.cleanupEntity(event.deadEntity.id);
});

// 2b. ステージ破壊追跡（爆発・ブロック破壊の Dirty 記録）＆ 管理者スクリプトコマンド
world.afterEvents.explosion.subscribe((event) => {
  const impacted = event.getImpactedBlocks();
  if (impacted.length > 0) {
    StageRepairManager.markDirtyBlocks(
      event.dimension.id,
      impacted.map((blk) => blk.location)
    );
  }
});

world.afterEvents.playerBreakBlock.subscribe((event) => {
  StageRepairManager.markDirtyAt(event.block.location, 0, event.dimension.id);
});

system.afterEvents.scriptEventReceive.subscribe((event) => {
  if (event.id === STAGE_BUILDER_CONFIG.SCRIPT_EVENT_BUILD_ARENA) {
    if (
      NeighborSimManager.isActive() ||
      RankWarManager.isActive() ||
      BossController.isBossRushActive() ||
      BossController.getActiveBossSummaries().length > 0
    ) {
      world.sendMessage(
        "§c[BUILDER] §f試合・シミュレーション進行中はステージ生成を実行できません。"
      );
      return;
    }
    if (StageBuilder.isBusy() || StageRepairManager.isBusy()) {
      world.sendMessage(
        "§e[BUILDER] §f現在ステージの生成または修復処理が進行中です。完了までお待ちください。"
      );
      return;
    }
    const actor = event.sourceEntity ?? event.initiator;
    const rawDim = actor?.dimension ?? event.sourceBlock?.dimension;
    const dim =
      rawDim && rawDim.id.replace(/^minecraft:/, "") === "overworld"
        ? rawDim
        : world.getDimension("overworld");
    const defaultBaseY = StageBuilder.resolveBaseYForPlayer(
      actor instanceof Player ? actor : undefined
    );
    const parsed = parseBuildArenaArgs<StagePresetId, EnvironmentId>(
      event.message,
      {
        presetId: StageBuilder.getCurrentPresetId(),
        envId: StageBuilder.getCurrentEnvId(),
        baseY: defaultBaseY,
      },
      Object.keys(STAGE_PRESETS) as StagePresetId[],
      Object.keys(STAGE_ENVIRONMENTS) as EnvironmentId[],
      STAGE_BUILDER_CONFIG.MIN_BASE_Y,
      STAGE_BUILDER_CONFIG.MAX_BASE_Y
    );
    if (!parsed) {
      world.sendMessage(
        "§c[BUILDER] §f引数が不正です。例: §e/scriptevent wt:build_arena riverbed fog_rain -60§f（preset: city_a|riverbed|industrial|mall / env: day|night_blackout|fog_rain）"
      );
      return;
    }
    StageBuilder.buildArena(
      dim,
      parsed.presetId,
      parsed.envId,
      parsed.baseY,
      true
    );
    return;
  }

  if (event.id === STAGE_BUILDER_CONFIG.SCRIPT_EVENT_SET_ENV) {
    const actor = event.sourceEntity ?? event.initiator;
    const rawDim = actor?.dimension ?? event.sourceBlock?.dimension;
    const dim =
      rawDim && rawDim.id.replace(/^minecraft:/, "") === "overworld"
        ? rawDim
        : world.getDimension("overworld");
    const envId = parseSetEnvArgs<EnvironmentId>(
      event.message,
      Object.keys(STAGE_ENVIRONMENTS) as EnvironmentId[]
    );
    if (!envId) {
      world.sendMessage(
        "§c[ENV] §f環境IDが不正です。例: §e/scriptevent wt:set_env night_blackout§f（day|night_blackout|fog_rain）"
      );
      return;
    }
    StageBuilder.applyEnvironment(dim, envId);
    return;
  }

  if (event.id === STAGE_REPAIR_CONFIG.SCRIPT_EVENT_CAPTURE) {
    if (
      NeighborSimManager.isActive() ||
      RankWarManager.isActive() ||
      BossController.isBossRushActive() ||
      BossController.getActiveBossSummaries().length > 0
    ) {
      world.sendMessage(
        "§c[STAGE] §f試合・シミュレーション進行中はスナップショット保存を実行できません。"
      );
      return;
    }
    if (StageBuilder.isBusy()) {
      world.sendMessage(
        "§e[STAGE] §f現在ステージ生成中のため、スナップショット保存を実行できません。"
      );
      return;
    }
    const actor = event.sourceEntity ?? event.initiator;
    const fallbackDim =
      actor?.dimension ??
      event.sourceBlock?.dimension ??
      world.getDimension("overworld");
    const fallbackOrigin = actor?.location ?? event.sourceBlock?.location;
    const parsed = parseCaptureCommandArgs(
      event.message,
      fallbackOrigin,
      STAGE_REPAIR_CONFIG.DEFAULT_CAPTURE_RADIUS,
      STAGE_REPAIR_CONFIG.DEFAULT_CAPTURE_BELOW_Y,
      STAGE_REPAIR_CONFIG.DEFAULT_CAPTURE_ABOVE_Y
    );
    if (!parsed) {
      world.sendMessage(
        "§c[STAGE] §f座標指定が不正です。例: §e/scriptevent wt:capture_stage -64 60 -64 64 120 64§f またはプレイヤー実行で §e/scriptevent wt:capture_stage 48"
      );
      return;
    }
    StageRepairManager.captureStage(fallbackDim, parsed.cornerA, parsed.cornerB);
    return;
  }

  if (event.id === STAGE_REPAIR_CONFIG.SCRIPT_EVENT_REPAIR) {
    if (
      NeighborSimManager.isActive() ||
      RankWarManager.isActive() ||
      BossController.isBossRushActive() ||
      BossController.getActiveBossSummaries().length > 0
    ) {
      world.sendMessage(
        "§c[STAGE] §f試合・シミュレーション進行中はステージ修復を実行できません。"
      );
      return;
    }
    if (StageBuilder.isBusy()) {
      world.sendMessage(
        "§e[STAGE] §f現在ステージ生成中のため、ステージ修復を実行できません。"
      );
      return;
    }
    const forceAll = event.message.trim().toLowerCase() !== "dirty";
    StageRepairManager.repairStage(forceAll);
  }
});

// 3. アイテム使用イベント（設定端末・各トリガー発動）
world.afterEvents.itemUse.subscribe((event) => {
  const player = event.source;
  const itemId = event.itemStack.typeId;

  if (BailoutSystem.isBailingOut(player.id)) return;

  if (itemId === ITEM_IDS.TERMINAL) {
    void LoadoutMenu.openMainMenu(player);
    return;
  }

  if (BossController.isCubePrisoned(player.id)) {
    const now = system.currentTick;
    const lastWarn = cubePrisonWarnTicks.get(player.id) ?? -999;
    if (now - lastWarn >= 20) {
      cubePrisonWarnTicks.set(player.id, now);
      BorderFx.notifyOperator(
        player,
        "§5[CUBED]§7 キューブ拘束中はトリガーを起動できません（味方のスニーク接近で即時解除可能）。",
        "warn",
        false
      );
    }
    return;
  }

  if (itemId === ITEM_IDS.LIGHTNING) {
    TriggerManager.runWithChameleonGuard(player, () =>
      SniperSystem.fire(player, "lightning")
    );
    return;
  }
  if (itemId === ITEM_IDS.EGRET) {
    TriggerManager.runWithChameleonGuard(player, () =>
      SniperSystem.fire(player, "egret")
    );
    return;
  }
  if (itemId === ITEM_IDS.IBIS) {
    TriggerManager.runWithChameleonGuard(player, () =>
      SniperSystem.fire(player, "ibis")
    );
    return;
  }

  if (itemId === ITEM_IDS.VIPER) {
    const cfg = PlayerConfig.load(player);
    if (cfg.controlMode === "wheel") {
      TriggerManager.runWithChameleonGuard(player, () =>
        BulletSystem.spawnViper(player)
      );
    }
    return;
  }

  TriggerManager.handleItemUse(player, system.currentTick, itemId);
});

// 4. 被弾イベント（トリオン兵の装甲無効化判定 ＆ プレイヤーのシールド防御・ベイルアウト判定）
world.afterEvents.entityHurt.subscribe((event) => {
  const hurtAttacker = event.damageSource.damagingEntity;

  if (!(event.hurtEntity instanceof Player)) {
    if (
      hurtAttacker instanceof Player &&
      event.damageSource.cause === EntityDamageCause.entityAttack
    ) {
      Chameleon.cancelOnCombatAction(hurtAttacker);
    }
    const target = event.hurtEntity;
    if (!CombatResolver.consumeScriptDamagePass(target.id)) {
      let effectiveArmor = CombatResolver.getEffectiveArmor(target);
      let ambushApplied = false;
      if (
        hurtAttacker instanceof Player &&
        CombatResolver.consumeAmbushWindow(hurtAttacker)
      ) {
        ambushApplied = true;
        effectiveArmor = Math.max(
          0,
          effectiveArmor - COMBAT_CONFIG.CHAMELEON_AMBUSH_ARMOR_PEN
        );
      }

      if (effectiveArmor > 0 && event.damage < effectiveArmor) {
        CombatResolver.playArmorDeflectFx(target);
        const healthComp = target.getComponent(EntityComponentTypes.Health) as
          | EntityHealthComponent
          | undefined;
        if (healthComp && healthComp.currentValue > 0) {
          healthComp.setCurrentValue(
            Math.min(healthComp.effectiveMax, healthComp.currentValue + event.damage)
          );
        }
      } else {
        const ambushMult = ambushApplied
          ? COMBAT_CONFIG.CHAMELEON_AMBUSH_DAMAGE_MULTIPLIER
          : 1.0;
        const markedMult = CombatResolver.isTargetMarked(target.id)
          ? COMBAT_CONFIG.STARMAKER_DAMAGE_MULTIPLIER
          : 1.0;
        const hpScaleMult = CombatResolver.getEnemyDamageMultiplier(target);
        const desiredDamage = Math.max(
          1,
          Math.round(event.damage * ambushMult * markedMult * hpScaleMult)
        );
        const delta = desiredDamage - event.damage;

        if (delta > 0) {
          try {
            CombatResolver.markScriptDamagePass(target.id);
            const applied = target.applyDamage(delta, {
              cause: EntityDamageCause.override,
              damagingEntity: hurtAttacker && hurtAttacker.isValid ? hurtAttacker : undefined,
            });
            if (!applied) {
              CombatResolver.consumeScriptDamagePass(target.id);
            } else if (ambushApplied && hurtAttacker instanceof Player) {
              hurtAttacker.playSound("random.levelup", { pitch: 1.8, volume: 0.7 });
            }
          } catch {
            CombatResolver.consumeScriptDamagePass(target.id);
          }
        } else if (delta < 0) {
          const healthComp = target.getComponent(EntityComponentTypes.Health) as
            | EntityHealthComponent
            | undefined;
          if (healthComp && healthComp.currentValue > 0) {
            healthComp.setCurrentValue(
              Math.min(healthComp.effectiveMax, healthComp.currentValue - delta)
            );
          }
          if (ambushApplied && hurtAttacker instanceof Player) {
            try {
              hurtAttacker.playSound("random.levelup", { pitch: 1.8, volume: 0.7 });
            } catch {
              // 無視
            }
          }
        } else if (ambushApplied && hurtAttacker instanceof Player) {
          try {
            hurtAttacker.playSound("random.levelup", { pitch: 1.8, volume: 0.7 });
          } catch {
            // 無視
          }
        }
      }
    }
    return;
  }

  const defender = event.hurtEntity;
  const healthComp = defender.getComponent(EntityComponentTypes.Health) as
    | EntityHealthComponent
    | undefined;

  if (CombatResolver.consumeScriptDamagePass(defender.id)) {
    if (healthComp && healthComp.currentValue > 0) {
      healthComp.resetToMaxValue();
    }
    return;
  }

  // 13tick のベイルアウト演出中は無敵保護し、追撃・再発動を防ぐ
  if (BailoutSystem.isBailingOut(defender.id)) {
    if (healthComp && healthComp.currentValue > 0) {
      healthComp.resetToMaxValue();
    }
    return;
  }

  const attacker = event.damageSource.damagingEntity;
  let scaledIncomingDamage = event.damage;
  if (attacker instanceof Player) {
    if (CombatResolver.isPvpBlocked(attacker.id, defender)) {
      if (healthComp && healthComp.currentValue > 0) {
        healthComp.setCurrentValue(
          Math.min(healthComp.effectiveMax, healthComp.currentValue + event.damage)
        );
      }
      return;
    }
    if (event.damageSource.cause === EntityDamageCause.entityAttack) {
      Chameleon.cancelOnCombatAction(attacker);
      const ambushMult = CombatResolver.consumeAmbushWindow(attacker)
        ? COMBAT_CONFIG.CHAMELEON_AMBUSH_DAMAGE_MULTIPLIER
        : 1.0;
      const markedMult = CombatResolver.isTargetMarked(defender.id)
        ? COMBAT_CONFIG.STARMAKER_DAMAGE_MULTIPLIER
        : 1.0;
      scaledIncomingDamage = Math.max(
        1,
        Math.round(event.damage * ambushMult * markedMult)
      );
      if (ambushMult > 1.0) {
        try {
          attacker.playSound("random.levelup", { pitch: 1.8, volume: 0.7 });
        } catch {
          // 無視
        }
      }
    }
    RankWarManager.recordDamage(defender.id, attacker.id, system.currentTick);
  }

  // グラスホッパー落下保護中のフェイルセーフ（低速落下付与前の段差着地等でもHP・トリオンを保護）
  if (
    event.damageSource.cause === EntityDamageCause.fall &&
    Grasshopper.isFallProtected(defender.id)
  ) {
    if (healthComp && healthComp.currentValue > 0) {
      healthComp.setCurrentValue(
        Math.min(healthComp.effectiveMax, healthComp.currentValue + event.damage)
      );
    }
    return;
  }

  const isExplosion =
    event.damageSource.cause === EntityDamageCause.entityExplosion ||
    event.damageSource.cause === EntityDamageCause.blockExplosion;
  const blocked = Shield.tryBlock(
    defender,
    attacker,
    scaledIncomingDamage,
    undefined,
    true,
    undefined,
    isExplosion
  );
  if (!blocked) {
    const effectiveDamage = Raygust.isGuardActive(defender.id)
      ? Math.round(scaledIncomingDamage * TRIGGER_BALANCE.RAYGUST.guardDamageMultiplier)
      : scaledIncomingDamage;
    TrionManager.consume(
      defender,
      Math.round(effectiveDamage * TRION_CONFIG.DAMAGE_TO_TRION_MULTIPLIER)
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
    if (effectiveDamage >= 6) {
      BorderFx.shakeCamera(defender, Math.min(0.4, effectiveDamage * 0.03), 0.14);
    }
  }

  const bailedOut = BailoutSystem.checkAndTrigger(defender);
  if (!bailedOut && healthComp && healthComp.currentValue > 0 && healthComp.currentValue < healthComp.effectiveMax) {
    // トリオン体維持中（Trion > 100）はバニラHP減少による蓄積即死を防ぐため HP を最大へ戻す
    healthComp.resetToMaxValue();
  }
});

const wheelHeldItemCache = new Map<string, { slot: number; itemId: string }>();

// 5. 統合メインループ（20Hz / 4Hz / 1Hz 間引き実行）
system.runInterval(() => {
  const tick = system.currentTick;
  const players = world.getAllPlayers();

  BulletSystem.tick(players);
  Grasshopper.tick();
  StageRepairManager.tick(tick, players);

  const isHudTick = tick % 5 === 0;
  const radarCtx: RadarScanContext | undefined = isHudTick
    ? {
        allPlayers: players,
        neighborsByDim: new Map(),
        playerLocations: new Map(),
        playerStealthCache: new Map(),
        beaconsByDim: new Map(),
      }
    : undefined;

  for (const player of players) {
    const isWheelMode = PlayerConfig.load(player).controlMode === "wheel";
    const isWheelSneaking = isWheelMode && player.isSneaking;
    if (isWheelMode && !isWheelSneaking) {
      ViperSelector.resetSneakTrack(player.id);
    }
    if (!isHudTick && !isWheelSneaking && tick % 20 !== 0) {
      continue;
    }

    let itemId = "";
    if (isHudTick) {
      const equippable = player.getComponent(EntityComponentTypes.Equippable) as
        | EntityEquippableComponent
        | undefined;
      itemId = equippable?.getEquipment(EquipmentSlot.Mainhand)?.typeId ?? "";
      if (isWheelMode) {
        wheelHeldItemCache.set(player.id, {
          slot: player.selectedSlotIndex,
          itemId,
        });
      }
    } else if (isWheelSneaking) {
      const cached = wheelHeldItemCache.get(player.id);
      if (cached && cached.slot === player.selectedSlotIndex) {
        itemId = cached.itemId;
      } else {
        const equippable = player.getComponent(EntityComponentTypes.Equippable) as
          | EntityEquippableComponent
          | undefined;
        itemId = equippable?.getEquipment(EquipmentSlot.Mainhand)?.typeId ?? "";
        wheelHeldItemCache.set(player.id, {
          slot: player.selectedSlotIndex,
          itemId,
        });
      }
    }

    if (tick % 20 === 0) {
      Bagworm.tickDrain(player);
      Chameleon.tickDrain(player);
      TrionManager.tickLeak(player);
      BailoutSystem.checkAndTrigger(player);
      TrionManager.flushDirty(player);
    }

    if (isWheelSneaking) {
      ViperSelector.tick(player, itemId === ITEM_IDS.VIPER);
    }

    if (isHudTick) {
      if (!BailoutSystem.isBailingOut(player.id)) {
        const isLightning = itemId === ITEM_IDS.LIGHTNING;
        const isEgret = itemId === ITEM_IDS.EGRET;
        const isIbis = itemId === ITEM_IDS.IBIS;
        const isHoldingSniper = isLightning || isEgret || isIbis;
        SniperSystem.tickZoom(
          player,
          isHoldingSniper,
          isIbis ? "ibis" : isEgret ? "egret" : isLightning ? "lightning" : undefined
        );
      }
      TriggerManager.tickPlayer(player, tick, itemId);
      HudManager.update(player, itemId, radarCtx);
    }
  }

  if (tick % 5 === 0) {
    Escudo.tick(tick);
    Starmaker.tick(tick);
    Spider.tick(tick);
    DummyBeacon.tick(tick);
    BossController.tick();
  }

  if (tick % 20 === 0) {
    NeighborSimManager.tick();
    RankWarManager.tick();
  }
}, 1);
