import type { Player } from "@minecraft/server";
import { DYNAMIC_PROPERTIES, PARTICLE_IDS, TRION_CONFIG } from "../config/constants";
import { PlayerConfig } from "../config/PlayerConfig";
import { BattleStatsTracker } from "./BattleStatsTracker";
import { BorderFx } from "./BorderFx";

interface TrionState {
  current: number;
  max: number;
  leakWarned: boolean;
  dirty: boolean;
}

/**
 * トリオン体・トリオン残量管理（インメモリキャッシュ + DynamicProperty 永続化 + 漏出警告）
 */
export class TrionManager {
  private static readonly states = new Map<string, TrionState>();

  static initPlayer(player: Player): TrionState {
    const config = PlayerConfig.load(player);
    const max = config.maxTrion;

    const savedCurrent = player.getDynamicProperty(DYNAMIC_PROPERTIES.TRION_CURRENT);
    const current =
      typeof savedCurrent === "number" && Number.isFinite(savedCurrent)
        ? Math.max(0, Math.min(max, Math.round(savedCurrent)))
        : max;

    const state: TrionState = {
      current,
      max,
      leakWarned: max > 0 && current / max < TRION_CONFIG.LEAK_THRESHOLD_RATIO,
      dirty: false,
    };
    this.states.set(player.id, state);
    player.setDynamicProperty(DYNAMIC_PROPERTIES.TRION_MAX, max);
    player.setDynamicProperty(DYNAMIC_PROPERTIES.TRION_CURRENT, current);
    return state;
  }

  static getState(player: Player): TrionState {
    const existing = this.states.get(player.id);
    if (existing) return existing;
    return this.initPlayer(player);
  }

  static getCurrent(player: Player): number {
    return this.getState(player).current;
  }

  static getMax(player: Player): number {
    return this.getState(player).max;
  }

  static getRatio(player: Player): number {
    const state = this.getState(player);
    if (state.max <= 0) return 0;
    return state.current / state.max;
  }

  static isLeaking(player: Player): boolean {
    const state = this.getState(player);
    return state.max > 0 && state.current / state.max < TRION_CONFIG.LEAK_THRESHOLD_RATIO;
  }

  static hasEnough(player: Player, amount: number): boolean {
    return this.getState(player).current >= amount;
  }

  /**
   * トリオンを消費する（残量不足でも 0 まで減算して false を返す）
   */
  static consume(player: Player, amount: number): boolean {
    if (amount <= 0) return true;
    const state = this.getState(player);
    const hadEnough = state.current >= amount;
    const prev = state.current;
    state.current = Math.max(0, Math.round(state.current - amount));
    const spent = Math.max(0, prev - state.current);
    if (spent > 0) {
      BattleStatsTracker.recordTrionSpent(spent, player.id);
      state.dirty = true;
    }
    this.checkLeakAlert(player, state);
    return hadEnough;
  }

  /**
   * トリオン消費を試みる（残量不足なら消費せず false を返す）
   */
  static trySpend(player: Player, amount: number): boolean {
    if (amount <= 0) return true;
    const state = this.getState(player);
    if (state.current < amount) {
      return false;
    }
    const prev = state.current;
    state.current = Math.max(0, Math.round(state.current - amount));
    const spent = Math.max(0, prev - state.current);
    if (spent > 0) {
      BattleStatsTracker.recordTrionSpent(spent, player.id);
      state.dirty = true;
    }
    this.checkLeakAlert(player, state);
    return true;
  }

  static flushDirty(player: Player): void {
    const state = this.states.get(player.id);
    if (!state || !state.dirty) return;
    try {
      player.setDynamicProperty(DYNAMIC_PROPERTIES.TRION_CURRENT, state.current);
      state.dirty = false;
    } catch {
      // 無視
    }
  }

  static recover(player: Player, amount: number): number {
    if (amount <= 0) return 0;
    const state = this.getState(player);
    const next = Math.min(state.max, Math.round(state.current + amount));
    const gained = Math.max(0, next - state.current);
    state.current = next;
    state.leakWarned =
      state.max > 0 && state.current / state.max < TRION_CONFIG.LEAK_THRESHOLD_RATIO;
    if (gained > 0) {
      state.dirty = true;
    }
    return gained;
  }

  static recoverRatio(player: Player, ratio: number): number {
    if (ratio <= 0) return 0;
    const state = this.getState(player);
    return this.recover(player, Math.round(state.max * ratio));
  }

  static setRatio(player: Player, ratio: number): void {
    const state = this.getState(player);
    const clampedRatio = Math.max(0, Math.min(1, ratio));
    state.current = Math.max(
      0,
      Math.min(state.max, Math.round(state.max * clampedRatio))
    );
    state.leakWarned =
      state.max > 0 && state.current / state.max < TRION_CONFIG.LEAK_THRESHOLD_RATIO;
    state.dirty = false;
    try {
      player.setDynamicProperty(DYNAMIC_PROPERTIES.TRION_CURRENT, state.current);
    } catch {
      // 無視
    }
  }

  static restoreFull(player: Player): void {
    const config = PlayerConfig.load(player);
    const state: TrionState = {
      current: config.maxTrion,
      max: config.maxTrion,
      leakWarned: false,
      dirty: false,
    };
    this.states.set(player.id, state);
    player.setDynamicProperty(DYNAMIC_PROPERTIES.TRION_MAX, state.max);
    player.setDynamicProperty(DYNAMIC_PROPERTIES.TRION_CURRENT, state.current);
  }

  static setMax(player: Player, newMax: number): void {
    const clampedMax = Math.min(
      TRION_CONFIG.MAX_LIMIT,
      Math.max(TRION_CONFIG.MIN_MAX, Math.round(newMax))
    );
    const state = this.getState(player);
    state.max = clampedMax;
    state.current = Math.min(state.current, clampedMax);
    state.leakWarned =
      state.max > 0 && state.current / state.max < TRION_CONFIG.LEAK_THRESHOLD_RATIO;
    state.dirty = false;
    player.setDynamicProperty(DYNAMIC_PROPERTIES.TRION_MAX, state.max);
    player.setDynamicProperty(DYNAMIC_PROPERTIES.TRION_CURRENT, state.current);
  }

  private static checkLeakAlert(player: Player, state: TrionState): void {
    if (
      !state.leakWarned &&
      state.current > TRION_CONFIG.BAILOUT_THRESHOLD &&
      state.max > 0 &&
      state.current / state.max < TRION_CONFIG.LEAK_THRESHOLD_RATIO
    ) {
      state.leakWarned = true;
      BorderFx.notifyOperator(
        player,
        "§eトリオン漏出を確認（残量30%未満）§7 — ベイルアウトラインに注意してください。",
        "alert"
      );
    }
  }

  /**
   * 低頻度 (1Hz) 呼び出し: 重傷時（トリオン30%未満）のエメラルド・トリオン漏出粒子
   */
  static tickLeak(player: Player): void {
    const state = this.getState(player);
    if (state.current <= 0) return;
    if (state.current / state.max < TRION_CONFIG.LEAK_THRESHOLD_RATIO) {
      this.consume(player, TRION_CONFIG.LEAK_PER_SECOND);
      try {
        const loc = player.location;
        player.dimension.spawnParticle(PARTICLE_IDS.TRION_LEAK, {
          x: loc.x,
          y: loc.y + 1.05,
          z: loc.z,
        });
      } catch {
        // 未ロードチャンク等でのパーティクル失敗は無視
      }
    }
  }

  static clearPlayer(playerId: string): void {
    this.states.delete(playerId);
  }
}
