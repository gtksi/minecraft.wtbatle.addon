import {
  Entity,
  EntityDamageCause,
  Player,
  Vector3,
  system,
} from "@minecraft/server";
import {
  COMBAT_CONFIG,
  NEIGHBOR_CONFIG,
  TRIGGER_BALANCE,
} from "../config/constants";
import {
  computeEffectiveArmor,
  resolveCombatCalculation,
  resolveStrongestSlowness,
  type SlownessSourceEntry,
  type SlownessSourceKey,
} from "../utils/CombatMath";

export interface AttackContext {
  attacker?: Entity;
  target: Entity;
  rawDamage: number;
  armorPen?: number;
  armorShred?: number;
  ignoreArmor?: boolean;
  forceAmbush?: boolean;
  skipShield?: boolean;
  cause?: EntityDamageCause;
  now?: number;
  beforeApplyToPlayer?: (target: Player) => void;
  onApplyFailedToPlayer?: (target: Player) => void;
}

export interface CombatResolveResult {
  penetrated: boolean;
  applied: boolean;
  finalDamage: number;
  ambushTriggered: boolean;
  targetMarked: boolean;
}

export interface PlayerDamageContext {
  attacker?: Entity;
  defender: Player;
  finalDamage: number;
  now: number;
  skipShield?: boolean;
  beforeApplyToPlayer?: (target: Player) => void;
  onApplyFailedToPlayer?: (target: Player) => void;
}

export type PlayerDamageHandler = (ctx: PlayerDamageContext) => boolean;
export type PvpBlockChecker = (attackerId: string, victim: Entity) => boolean;
export type EnemyInterruptHandler = (entityId: string) => boolean;

interface EnemyDebuffState {
  starmakerUntilTick: number;
  shredAmount: number;
  shredUntilTick: number;
}

interface ScriptDamagePassEntry {
  count: number;
  expiresAtTick: number;
}

/**
 * 全トリガー共通のダメージ解決・装甲貫通・デバフ統合パイプライン
 */
export class CombatResolver {
  private static readonly debuffs = new Map<string, EnemyDebuffState>();
  private static readonly ambushWindow = new Map<string, number>();
  private static readonly externalSlownessUntil = new Map<string, number>();
  private static readonly slownessSources = new Map<
    string,
    Map<SlownessSourceKey, SlownessSourceEntry>
  >();
  private static readonly scriptDamagePass = new Map<string, ScriptDamagePassEntry>();
  private static readonly brokenArmorEntities = new Set<string>();
  private static enemyDamageMultiplierProvider: ((target: Entity) => number) | null = null;
  private static playerDamageHandler: PlayerDamageHandler | null = null;
  private static pvpBlockChecker: PvpBlockChecker | null = null;
  private static readonly enemyInterruptHandlers: EnemyInterruptHandler[] = [];

  static registerPlayerDamageHandler(handler: PlayerDamageHandler | null): void {
    this.playerDamageHandler = handler;
  }

  static registerPvpBlockChecker(checker: PvpBlockChecker | null): void {
    this.pvpBlockChecker = checker;
  }

  static registerEnemyInterruptHandler(handler: EnemyInterruptHandler): void {
    this.enemyInterruptHandlers.push(handler);
  }

  static interruptEnemy(entityId: string): boolean {
    let stopped = false;
    for (const handler of this.enemyInterruptHandlers) {
      try {
        if (handler(entityId)) {
          stopped = true;
        }
      } catch {
        // 個別中断フック失敗は継続
      }
    }
    return stopped;
  }

  static isPvpBlocked(attackerId: string, victim: Entity): boolean {
    return this.pvpBlockChecker ? this.pvpBlockChecker(attackerId, victim) : false;
  }

  static isTargetMarked(entityId: string, now = system.currentTick): boolean {
    const debuff = this.debuffs.get(entityId);
    return debuff !== undefined && now <= debuff.starmakerUntilTick;
  }

  static getEnemyDamageMultiplier(target: Entity): number {
    return this.enemyDamageMultiplierProvider
      ? this.enemyDamageMultiplierProvider(target)
      : 1.0;
  }

  /**
   * 敵エンティティの装甲破壊状態（イルガー大破時 8→0 等）を設定する
   */
  static setArmorBroken(entityId: string, broken: boolean): void {
    if (broken) {
      this.brokenArmorEntities.add(entityId);
    } else {
      this.brokenArmorEntities.delete(entityId);
    }
  }

  /**
   * 敵HPスケーリング用のダメージ倍率プロバイダを登録する（WaveDirector 等から接続）
   */
  static registerEnemyDamageMultiplierProvider(
    provider: ((target: Entity) => number) | null
  ): void {
    this.enemyDamageMultiplierProvider = provider;
  }

  /**
   * スタアメーカー命中時の弱点露出デバフを付与する（実効装甲-5・被ダメ1.25倍）
   */
  static applyStarmaker(
    target: Entity,
    durationTicks: number = TRIGGER_BALANCE.STARMAKER.markDurationTicks,
    now = system.currentTick
  ): void {
    if (!target.isValid) return;
    const state = this.getOrCreateDebuff(target.id);
    state.starmakerUntilTick = now + durationTicks;
  }

  static clearStarmaker(entityId: string): void {
    const state = this.debuffs.get(entityId);
    if (!state) return;
    state.starmakerUntilTick = 0;
    if (state.shredAmount <= 0) {
      this.debuffs.delete(entityId);
    }
  }

  /**
   * カメレオン解除直前に呼び出し、奇襲ボーナスウィンドウを付与する
   */
  static grantAmbushWindow(player: Player, now = system.currentTick): void {
    this.ambushWindow.set(
      player.id,
      now + COMBAT_CONFIG.CHAMELEON_AMBUSH_WINDOW_TICKS
    );
  }

  static hasAmbushWindow(playerId: string, now = system.currentTick): boolean {
    const until = this.ambushWindow.get(playerId);
    if (until === undefined) return false;
    if (now > until) {
      this.ambushWindow.delete(playerId);
      return false;
    }
    return true;
  }

  /**
   * バニラ近接攻撃等の補助判定用：有効な奇襲ウィンドウがあれば消費して true を返す
   */
  static consumeAmbushWindow(player: Player, now = system.currentTick): boolean {
    if (!this.hasAmbushWindow(player.id, now)) return false;
    this.ambushWindow.delete(player.id);
    return true;
  }

  static clearAmbushWindow(playerId: string): void {
    this.ambushWindow.delete(playerId);
  }

  /**
   * 鉛弾やスパイダー等によるスナイパー以外の外部鈍足デバフ期限を記録する（スコープ／キューブ解除時の誤浄化防止）
   */
  static markExternalSlowness(
    playerId: string,
    durationTicks: number,
    now = system.currentTick
  ): void {
    const until = now + Math.max(0, durationTicks);
    const prev = this.externalSlownessUntil.get(playerId) ?? 0;
    if (until > prev) {
      this.externalSlownessUntil.set(playerId, until);
    }
  }

  static hasExternalSlowness(playerId: string, now = system.currentTick): boolean {
    const sources = this.slownessSources.get(playerId);
    if (sources) {
      for (const extKey of ["lead_bullet", "spider"] as const) {
        const entry = sources.get(extKey);
        if (entry && entry.expiresAtTick > now) {
          return true;
        }
      }
    }
    const until = this.externalSlownessUntil.get(playerId);
    if (until === undefined) return false;
    if (now >= until) {
      this.externalSlownessUntil.delete(playerId);
      return false;
    }
    return true;
  }

  /**
   * 優先度付き鈍足デバフ（キューブ拘束 > 鉛弾 > スパイダー > ズーム）を登録し、
   * 常に最強・最長の鈍足効果のみがバニラ側へ反映されるよう同期する。
   */
  static applySlowness(
    player: Player,
    source: SlownessSourceKey,
    amplifier: number,
    durationTicks: number,
    showParticles = false,
    now = system.currentTick
  ): void {
    if (!player.isValid || durationTicks <= 0) return;
    let map = this.slownessSources.get(player.id);
    if (!map) {
      map = new Map<SlownessSourceKey, SlownessSourceEntry>();
      this.slownessSources.set(player.id, map);
    }
    map.set(source, {
      source,
      amplifier,
      expiresAtTick: now + Math.max(1, Math.floor(durationTicks)),
      showParticles,
    });
    if (source === "lead_bullet" || source === "spider") {
      this.markExternalSlowness(player.id, durationTicks, now);
    }
    this.syncSlownessEffect(player, now);
  }

  /**
   * 指定ソースの鈍足デバフを解除し、他ソースが残存していればその残時間・強度へ安全に降格同期する。
   */
  static clearSlowness(
    player: Player,
    source: SlownessSourceKey,
    now = system.currentTick
  ): void {
    const map = this.slownessSources.get(player.id);
    if (map) {
      map.delete(source);
      if (map.size === 0) {
        this.slownessSources.delete(player.id);
      }
    }
    if (!player.isValid) return;
    this.syncSlownessEffect(player, now);
  }

  static hasSlownessSource(
    playerId: string,
    source: SlownessSourceKey,
    now = system.currentTick
  ): boolean {
    const entry = this.slownessSources.get(playerId)?.get(source);
    return entry !== undefined && entry.expiresAtTick > now;
  }

  /**
   * プレイヤーの全管理鈍足ソースを消去し、バニラ slowness エフェクトも解除する。
   */
  static clearAllSlowness(player: Player): void {
    this.slownessSources.delete(player.id);
    this.externalSlownessUntil.delete(player.id);
    if (!player.isValid) return;
    try {
      player.removeEffect("slowness");
    } catch {
      // 無視
    }
  }

  private static syncSlownessEffect(player: Player, now: number): void {
    const map = this.slownessSources.get(player.id);
    if (map) {
      for (const [k, entry] of map.entries()) {
        if (entry.expiresAtTick <= now) {
          map.delete(k);
        }
      }
      if (map.size === 0) {
        this.slownessSources.delete(player.id);
      }
    }

    const best = map
      ? resolveStrongestSlowness(Array.from(map.values()), now)
      : null;

    if (!best) {
      if (!this.hasExternalSlowness(player.id, now)) {
        try {
          player.removeEffect("slowness");
        } catch {
          // 無視
        }
      }
      return;
    }

    try {
      player.addEffect("slowness", best.durationTicks, {
        amplifier: best.amplifier,
        showParticles: best.showParticles,
      });
    } catch {
      // 無視
    }
  }

  /**
   * 現在のスタアメーカー・装甲削りを反映したターゲットの実効装甲値を返す
   */
  static getEffectiveArmor(target: Entity, now = system.currentTick): number {
    const baseArmor = this.brokenArmorEntities.has(target.id)
      ? 0
      : (NEIGHBOR_CONFIG.ARMOR_THRESHOLD[target.typeId] ?? 0);
    if (baseArmor <= 0) return 0;

    const debuff = this.debuffs.get(target.id);
    const isMarked = debuff !== undefined && now <= debuff.starmakerUntilTick;
    const activeShred =
      debuff !== undefined && now <= debuff.shredUntilTick ? debuff.shredAmount : 0;

    return computeEffectiveArmor(
      baseArmor,
      isMarked,
      activeShred,
      COMBAT_CONFIG.STARMAKER_ARMOR_REDUCTION
    );
  }

  /**
   * 金属弾かれ時の音・煙パーティクルを再生する
   */
  static playArmorDeflectFx(target: Entity): void {
    try {
      const hitLoc: Vector3 = {
        x: target.location.x,
        y: target.location.y + 1.1,
        z: target.location.z,
      };
      target.dimension.playSound("random.anvil_land", hitLoc, {
        pitch: 1.8,
        volume: 0.6,
      });
      target.dimension.spawnParticle("minecraft:basic_smoke_particle", hitLoc);
    } catch {
      // 無視
    }
  }

  /**
   * Script API 側で既に装甲判定を通過した applyDamage 呼び出しを印付けする
   */
  static markScriptDamagePass(entityId: string, now = system.currentTick): void {
    if (this.scriptDamagePass.size > 64) {
      for (const [k, v] of this.scriptDamagePass.entries()) {
        if (v.expiresAtTick < now) {
          this.scriptDamagePass.delete(k);
        }
      }
    }
    const prev = this.scriptDamagePass.get(entityId);
    const count = prev && prev.expiresAtTick >= now ? prev.count + 1 : 1;
    this.scriptDamagePass.set(entityId, { count, expiresAtTick: now + 2 });
  }

  static consumeScriptDamagePass(entityId: string, now = system.currentTick): boolean {
    const entry = this.scriptDamagePass.get(entityId);
    if (!entry || entry.expiresAtTick < now || entry.count <= 0) {
      this.scriptDamagePass.delete(entityId);
      return false;
    }
    entry.count -= 1;
    if (entry.count <= 0) {
      this.scriptDamagePass.delete(entityId);
    }
    return true;
  }

  /**
   * 全トリガー共通のダメージ解決エントリポイント
   */
  static resolveDamage(ctx: AttackContext): CombatResolveResult {
    const now = ctx.now ?? system.currentTick;
    const targetPlayer = ctx.target instanceof Player ? ctx.target : undefined;
    const isPlayerTarget = targetPlayer !== undefined;
    const hasAmbush =
      Boolean(ctx.forceAmbush) ||
      (ctx.attacker instanceof Player && this.hasAmbushWindow(ctx.attacker.id, now));

    const baseArmor =
      isPlayerTarget || this.brokenArmorEntities.has(ctx.target.id)
        ? 0
        : (NEIGHBOR_CONFIG.ARMOR_THRESHOLD[ctx.target.typeId] ?? 0);
    const debuff = this.debuffs.get(ctx.target.id);
    const isMarked = debuff !== undefined && now <= debuff.starmakerUntilTick;
    const activeShred =
      debuff !== undefined && now <= debuff.shredUntilTick ? debuff.shredAmount : 0;

    const enemyDamageMultiplier =
      !isPlayerTarget && this.enemyDamageMultiplierProvider
        ? this.enemyDamageMultiplierProvider(ctx.target)
        : 1.0;

    const calc = resolveCombatCalculation({
      rawDamage: ctx.rawDamage,
      baseArmor,
      armorPen: ctx.armorPen,
      armorShred: ctx.armorShred,
      ignoreArmor: ctx.ignoreArmor,
      isMarked,
      activeShred,
      hasAmbush,
      enemyDamageMultiplier,
      starmakerArmorReduction: COMBAT_CONFIG.STARMAKER_ARMOR_REDUCTION,
      starmakerDamageMultiplier: COMBAT_CONFIG.STARMAKER_DAMAGE_MULTIPLIER,
      ambushDamageMultiplier: COMBAT_CONFIG.CHAMELEON_AMBUSH_DAMAGE_MULTIPLIER,
      ambushArmorPen: COMBAT_CONFIG.CHAMELEON_AMBUSH_ARMOR_PEN,
      maxArmorShred: COMBAT_CONFIG.ARMOR_SHRED_MAX,
    });

    if (calc.shredAdded > 0 && !isPlayerTarget) {
      this.setArmorShred(ctx.target.id, calc.nextShredAmount, now);
    }

    if (!calc.penetrated) {
      this.playArmorDeflectFx(ctx.target);
      return {
        penetrated: false,
        applied: false,
        finalDamage: 0,
        ambushTriggered: false,
        targetMarked: isMarked,
      };
    }

    let applied = false;
    if (targetPlayer && this.playerDamageHandler) {
      applied = this.playerDamageHandler({
        attacker: ctx.attacker,
        defender: targetPlayer,
        finalDamage: calc.finalDamage,
        now,
        skipShield: ctx.skipShield,
        beforeApplyToPlayer: ctx.beforeApplyToPlayer,
        onApplyFailedToPlayer: ctx.onApplyFailedToPlayer,
      });
    } else {
      try {
        if (targetPlayer) {
          ctx.beforeApplyToPlayer?.(targetPlayer);
        } else {
          this.markScriptDamagePass(ctx.target.id, now);
        }

        applied = ctx.target.applyDamage(calc.finalDamage, {
          cause: ctx.cause ?? EntityDamageCause.override,
          damagingEntity: ctx.attacker && ctx.attacker.isValid ? ctx.attacker : undefined,
        });

        if (!applied) {
          if (targetPlayer) {
            ctx.onApplyFailedToPlayer?.(targetPlayer);
          } else {
            this.consumeScriptDamagePass(ctx.target.id, now);
          }
        }
      } catch (err) {
        if (targetPlayer) {
          ctx.onApplyFailedToPlayer?.(targetPlayer);
        } else {
          this.consumeScriptDamagePass(ctx.target.id, now);
        }
        console.warn(
          `[CombatResolver] applyDamage failed on ${ctx.target.typeId}: ${String(err)}`
        );
        applied = false;
      }
    }

    if (calc.ambushApplied && applied && ctx.attacker instanceof Player) {
      this.ambushWindow.delete(ctx.attacker.id);
      try {
        ctx.attacker.playSound("random.levelup", { pitch: 1.8, volume: 0.7 });
      } catch {
        // 無視
      }
    }

    return {
      penetrated: true,
      applied,
      finalDamage: calc.finalDamage,
      ambushTriggered: calc.ambushApplied && applied,
      targetMarked: isMarked,
    };
  }

  private static setArmorShred(
    entityId: string,
    nextShredAmount: number,
    now: number
  ): void {
    const state = this.getOrCreateDebuff(entityId);
    state.shredAmount = Math.min(COMBAT_CONFIG.ARMOR_SHRED_MAX, nextShredAmount);
    state.shredUntilTick = now + COMBAT_CONFIG.ARMOR_SHRED_DURATION_TICKS;
  }

  private static getOrCreateDebuff(entityId: string): EnemyDebuffState {
    if (this.debuffs.size > 128) {
      const now = system.currentTick;
      for (const [id, st] of this.debuffs.entries()) {
        if (now > st.starmakerUntilTick && now > st.shredUntilTick) {
          this.debuffs.delete(id);
        }
      }
    }
    let state = this.debuffs.get(entityId);
    if (!state) {
      state = { starmakerUntilTick: 0, shredAmount: 0, shredUntilTick: 0 };
      this.debuffs.set(entityId, state);
    }
    return state;
  }

  static cleanupEntity(entityId: string): void {
    this.debuffs.delete(entityId);
    this.scriptDamagePass.delete(entityId);
    this.brokenArmorEntities.delete(entityId);
  }

  static resetPlayerState(playerId: string): void {
    this.ambushWindow.delete(playerId);
    this.externalSlownessUntil.delete(playerId);
    this.slownessSources.delete(playerId);
    this.debuffs.delete(playerId);
  }

  static clearPlayer(playerId: string): void {
    this.ambushWindow.delete(playerId);
    this.externalSlownessUntil.delete(playerId);
    this.slownessSources.delete(playerId);
    this.debuffs.delete(playerId);
    this.scriptDamagePass.delete(playerId);
    this.brokenArmorEntities.delete(playerId);
  }
}
