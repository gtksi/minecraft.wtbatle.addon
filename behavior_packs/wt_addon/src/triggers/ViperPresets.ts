import type { Vector3 } from "@minecraft/server";

export interface ViperBezierPreset {
  readonly id: string;
  readonly name: string;
  readonly shortLabel: string;
  /** ローカル座標系 (x=右, y=上, z=前) の3次ベジェ制御点 */
  readonly p0: Vector3;
  readonly p1: Vector3;
  readonly p2: Vector3;
  readonly p3: Vector3;
  /** 同時発射する弾ごとの制御点オフセット（x/y の散開演出） */
  readonly spreadScale: number;
}

/**
 * バイパーの軌道プリセット定義（ローカル座標系: +x=右, +y=上, +z=前方）
 */
export const VIPER_PRESETS: readonly ViperBezierPreset[] = [
  {
    id: "straight",
    name: "直進高速（ストレート）",
    shortLabel: "直進",
    p0: { x: 0, y: 0, z: 1.0 },
    p1: { x: 0, y: 0.4, z: 8.0 },
    p2: { x: 0, y: 0.2, z: 18.0 },
    p3: { x: 0, y: -0.2, z: 28.0 },
    spreadScale: 0.7,
  },
  {
    id: "curve_right",
    name: "右回り込み（ライトフック）",
    shortLabel: "右曲",
    p0: { x: 0.3, y: 0, z: 1.0 },
    p1: { x: 6.5, y: 0.6, z: 6.0 },
    p2: { x: 7.0, y: 0.3, z: 17.0 },
    p3: { x: -1.5, y: -0.2, z: 22.0 },
    spreadScale: 0.85,
  },
  {
    id: "curve_left",
    name: "左回り込み（レフトフック）",
    shortLabel: "左曲",
    p0: { x: -0.3, y: 0, z: 1.0 },
    p1: { x: -6.5, y: 0.6, z: 6.0 },
    p2: { x: -7.0, y: 0.3, z: 17.0 },
    p3: { x: 1.5, y: -0.2, z: 22.0 },
    spreadScale: 0.85,
  },
  {
    id: "high_arc",
    name: "頭上強襲（ハイアーク）",
    shortLabel: "頭上",
    p0: { x: 0, y: 0.3, z: 1.0 },
    p1: { x: 0, y: 8.5, z: 5.5 },
    p2: { x: 0, y: 8.0, z: 16.5 },
    p3: { x: 0, y: -1.2, z: 21.0 },
    spreadScale: 0.9,
  },
  {
    id: "pincer",
    name: "挟撃収束（シザーズ）",
    shortLabel: "挟撃",
    p0: { x: 0, y: 0, z: 1.0 },
    p1: { x: 4.0, y: 1.2, z: 7.0 },
    p2: { x: 4.5, y: 0.8, z: 15.0 },
    p3: { x: 0, y: -0.2, z: 22.0 },
    spreadScale: 1.6,
  },
] as const;

export function getViperPreset(index: number): ViperBezierPreset {
  const len = VIPER_PRESETS.length;
  const safeIndex = ((Math.floor(index) % len) + len) % len;
  return VIPER_PRESETS[safeIndex];
}
