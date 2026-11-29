import type { Vector3 } from "@minecraft/server";

export interface LocalBasis {
  forward: Vector3;
  right: Vector3;
  up: Vector3;
}

/**
 * 純粋な 3D ベクトル・曲線演算ユーティリティ（他層に依存しない）
 */
export class VectorMath {
  static add(a: Vector3, b: Vector3): Vector3 {
    return { x: a.x + b.x, y: a.y + b.y, z: a.z + b.z };
  }

  static sub(a: Vector3, b: Vector3): Vector3 {
    return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
  }

  static scale(v: Vector3, s: number): Vector3 {
    return { x: v.x * s, y: v.y * s, z: v.z * s };
  }

  static lengthSq(v: Vector3): number {
    return v.x * v.x + v.y * v.y + v.z * v.z;
  }

  static length(v: Vector3): number {
    return Math.sqrt(this.lengthSq(v));
  }

  static distance(a: Vector3, b: Vector3): number {
    return this.length(this.sub(a, b));
  }

  static normalize(v: Vector3): Vector3 {
    const len = this.length(v);
    if (len < 1e-6) {
      return { x: 0, y: 0, z: 0 };
    }
    return { x: v.x / len, y: v.y / len, z: v.z / len };
  }

  static dot(a: Vector3, b: Vector3): number {
    return a.x * b.x + a.y * b.y + a.z * b.z;
  }

  static cross(a: Vector3, b: Vector3): Vector3 {
    return {
      x: a.y * b.z - a.z * b.y,
      y: a.z * b.x - a.x * b.z,
      z: a.x * b.y - a.y * b.x,
    };
  }

  static lerp(a: Vector3, b: Vector3, t: number): Vector3 {
    return {
      x: a.x + (b.x - a.x) * t,
      y: a.y + (b.y - a.y) * t,
      z: a.z + (b.z - a.z) * t,
    };
  }

  /**
   * 視線ベクトルから右手系のローカル基底（forward / right / up）を構築する
   */
  static buildBasis(viewDir: Vector3): LocalBasis {
    const forward = this.normalize(viewDir);
    const worldUp: Vector3 =
      Math.abs(forward.y) > 0.96 ? { x: 0, y: 0, z: 1 } : { x: 0, y: 1, z: 0 };
    const right = this.normalize(this.cross(forward, worldUp));
    const up = this.normalize(this.cross(right, forward));
    return { forward, right, up };
  }

  /**
   * ローカル座標（x=右, y=上, z=前）をワールド座標に変換する
   */
  static localToWorld(origin: Vector3, basis: LocalBasis, local: Vector3): Vector3 {
    return {
      x:
        origin.x +
        basis.right.x * local.x +
        basis.up.x * local.y +
        basis.forward.x * local.z,
      y:
        origin.y +
        basis.right.y * local.x +
        basis.up.y * local.y +
        basis.forward.y * local.z,
      z:
        origin.z +
        basis.right.z * local.x +
        basis.up.z * local.y +
        basis.forward.z * local.z,
    };
  }

  /**
   * 3次ベジェ曲線 B(t) を評価する (0 <= t <= 1)
   */
  static cubicBezier(
    p0: Vector3,
    p1: Vector3,
    p2: Vector3,
    p3: Vector3,
    t: number
  ): Vector3 {
    const clamped = Math.max(0, Math.min(1, t));
    const u = 1 - clamped;
    const u2 = u * u;
    const u3 = u2 * u;
    const t2 = clamped * clamped;
    const t3 = t2 * clamped;

    return {
      x: u3 * p0.x + 3 * u2 * clamped * p1.x + 3 * u * t2 * p2.x + t3 * p3.x,
      y: u3 * p0.y + 3 * u2 * clamped * p1.y + 3 * u * t2 * p2.y + t3 * p3.y,
      z: u3 * p0.z + 3 * u2 * clamped * p1.z + 3 * u * t2 * p2.z + t3 * p3.z,
    };
  }

  /**
   * 水平面（XZ）上の回転（Y軸回り、ラジアン）
   */
  static rotateY(v: Vector3, radians: number): Vector3 {
    const cos = Math.cos(radians);
    const sin = Math.sin(radians);
    return {
      x: v.x * cos - v.z * sin,
      y: v.y,
      z: v.x * sin + v.z * cos,
    };
  }

  /**
   * 観測者の視線（XZ平面）を基準とした目標の相対方位ラベルを返す
   */
  static getRelativeDirectionLabel(
    observerPos: Vector3,
    viewDir: Vector3,
    targetPos: Vector3
  ): "前方" | "後方" | "左方" | "右方" {
    const forwardXZ = this.normalize({ x: viewDir.x, y: 0, z: viewDir.z });
    const rightXZ: Vector3 = { x: -forwardXZ.z, y: 0, z: forwardXZ.x };
    const toTargetXZ = this.normalize({
      x: targetPos.x - observerPos.x,
      y: 0,
      z: targetPos.z - observerPos.z,
    });
    const fwd = this.dot(forwardXZ, toTargetXZ);
    if (fwd >= 0.5) return "前方";
    if (fwd <= -0.5) return "後方";
    const rgt = this.dot(rightXZ, toTargetXZ);
    return rgt > 0 ? "右方" : "左方";
  }
}
