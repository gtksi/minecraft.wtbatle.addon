export interface SpiderPoint {
  x: number;
  y: number;
  z: number;
}

export interface SpiderQueryCluster {
  center: SpiderPoint;
  queryRadius: number;
  points: SpiderPoint[];
  segments: Array<[SpiderPoint, SpiderPoint]>;
}

/**
 * 点 P と線分 AB の最短距離の2乗を算出する純粋関数
 */
export function distancePointToSegmentSq(
  point: SpiderPoint,
  segA: SpiderPoint,
  segB: SpiderPoint
): number {
  const abx = segB.x - segA.x;
  const aby = segB.y - segA.y;
  const abz = segB.z - segA.z;
  const abLenSq = abx * abx + aby * aby + abz * abz;
  if (abLenSq <= 1e-8) {
    return distSq(point, segA);
  }
  const apx = point.x - segA.x;
  const apy = point.y - segA.y;
  const apz = point.z - segA.z;
  const t = Math.max(0, Math.min(1, (apx * abx + apy * aby + apz * abz) / abLenSq));
  const cx = segA.x + abx * t;
  const cy = segA.y + aby * t;
  const cz = segA.z + abz * t;
  const dx = point.x - cx;
  const dy = point.y - cy;
  const dz = point.z - cz;
  return dx * dx + dy * dy + dz * dz;
}

function distSq(a: SpiderPoint, b: SpiderPoint): number {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  const dz = a.z - b.z;
  return dx * dx + dy * dy + dz * dz;
}

function finalizeCluster(
  points: SpiderPoint[],
  segments: Array<[SpiderPoint, SpiderPoint]>,
  triggerRadius: number,
  maxClusterRadius: number
): SpiderQueryCluster {
  let minX = points[0].x;
  let maxX = minX;
  let minY = points[0].y;
  let maxY = minY;
  let minZ = points[0].z;
  let maxZ = minZ;
  for (let i = 1; i < points.length; i++) {
    const p = points[i];
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
    if (p.z < minZ) minZ = p.z;
    if (p.z > maxZ) maxZ = p.z;
  }
  const center: SpiderPoint = {
    x: (minX + maxX) * 0.5,
    y: (minY + maxY) * 0.5,
    z: (minZ + maxZ) * 0.5,
  };
  let maxDistSq = 0;
  for (const p of points) {
    const dSq = distSq(p, center);
    if (dSq > maxDistSq) maxDistSq = dSq;
  }
  return {
    center,
    queryRadius: Math.min(maxClusterRadius, Math.sqrt(maxDistSq) + triggerRadius + 1.0),
    points,
    segments,
  };
}

function fitsCluster(
  existing: ReadonlyArray<SpiderPoint>,
  candidate: SpiderPoint,
  triggerRadius: number,
  maxClusterRadius: number
): boolean {
  let minX = candidate.x;
  let maxX = candidate.x;
  let minY = candidate.y;
  let maxY = candidate.y;
  let minZ = candidate.z;
  let maxZ = candidate.z;
  for (const p of existing) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
    if (p.z < minZ) minZ = p.z;
    if (p.z > maxZ) maxZ = p.z;
  }
  const cx = (minX + maxX) * 0.5;
  const cy = (minY + maxY) * 0.5;
  const cz = (minZ + maxZ) * 0.5;
  const limit = Math.max(0.5, maxClusterRadius - triggerRadius - 1.0);
  const limitSq = limit * limit;
  const check = (p: SpiderPoint): boolean => {
    const dx = p.x - cx;
    const dy = p.y - cy;
    const dz = p.z - cz;
    return dx * dx + dy * dy + dz * dz <= limitSq;
  };
  if (!check(candidate)) return false;
  for (const p of existing) {
    if (!check(p)) return false;
  }
  return true;
}

/**
 * スパイダーのアンカー座標群と補間ワイヤー点列を、長距離分離時に巨大球クエリへ膨張しない
 * コンパクトな空間検索クラスター群へ分割する純粋関数。
 */
export function buildSpiderQueryClusters(
  anchors: ReadonlyArray<SpiderPoint>,
  maxWireDistance: number,
  triggerRadius: number,
  maxClusterRadius: number
): SpiderQueryCluster[] {
  if (anchors.length === 0) return [];

  const allPoints: SpiderPoint[] = [];
  const allSegments: Array<[SpiderPoint, SpiderPoint]> = [];
  for (let i = 0; i < anchors.length; i++) {
    const cur = anchors[i];
    if (i > 0) {
      const prev = anchors[i - 1];
      const dSq = distSq(prev, cur);
      if (dSq <= maxWireDistance * maxWireDistance) {
        allSegments.push([prev, cur]);
        for (const t of [0.25, 0.5, 0.75]) {
          allPoints.push({
            x: prev.x + (cur.x - prev.x) * t,
            y: prev.y + (cur.y - prev.y) * t,
            z: prev.z + (cur.z - prev.z) * t,
          });
        }
      }
    }
    allPoints.push(cur);
  }

  const buckets: SpiderPoint[][] = [];
  for (const pt of allPoints) {
    let placed = false;
    for (const bucket of buckets) {
      if (fitsCluster(bucket, pt, triggerRadius, maxClusterRadius)) {
        bucket.push(pt);
        placed = true;
        break;
      }
    }
    if (!placed) {
      buckets.push([pt]);
    }
  }

  return buckets.map((pts) => {
    const cluster = finalizeCluster(pts, [], triggerRadius, maxClusterRadius);
    const limitSq = cluster.queryRadius * cluster.queryRadius;
    cluster.segments = allSegments.filter(
      ([a, b]) =>
        distSq(a, cluster.center) <= limitSq ||
        distSq(b, cluster.center) <= limitSq ||
        distancePointToSegmentSq(cluster.center, a, b) <= limitSq
    );
    return cluster;
  });
}

/**
 * 座標集合を、各クラスターが半径 maxQueryRadius 以内に収まる空間検索グループ群へ分割する。
 */
export function buildSpatialQueryClusters(
  points: ReadonlyArray<SpiderPoint>,
  maxQueryRadius = 96,
  padding = 36
): Array<{ center: SpiderPoint; radius: number }> {
  if (points.length === 0) return [];
  const maxHalfSpan = Math.max(1, maxQueryRadius - padding);
  const maxHalfSpanSq = maxHalfSpan * maxHalfSpan;

  const buckets: SpiderPoint[][] = [];
  for (const pt of points) {
    let placed = false;
    for (const bucket of buckets) {
      let minX = pt.x;
      let maxX = pt.x;
      let minY = pt.y;
      let maxY = pt.y;
      let minZ = pt.z;
      let maxZ = pt.z;
      for (const b of bucket) {
        if (b.x < minX) minX = b.x;
        if (b.x > maxX) maxX = b.x;
        if (b.y < minY) minY = b.y;
        if (b.y > maxY) maxY = b.y;
        if (b.z < minZ) minZ = b.z;
        if (b.z > maxZ) maxZ = b.z;
      }
      const cx = (minX + maxX) * 0.5;
      const cy = (minY + maxY) * 0.5;
      const cz = (minZ + maxZ) * 0.5;
      const dx = maxX - cx;
      const dy = maxY - cy;
      const dz = maxZ - cz;
      if (dx * dx + dy * dy + dz * dz <= maxHalfSpanSq) {
        bucket.push(pt);
        placed = true;
        break;
      }
    }
    if (!placed) {
      buckets.push([pt]);
    }
  }

  return buckets.map((bucket) => {
    let minX = bucket[0].x;
    let maxX = minX;
    let minY = bucket[0].y;
    let maxY = minY;
    let minZ = bucket[0].z;
    let maxZ = minZ;
    for (let i = 1; i < bucket.length; i++) {
      const p = bucket[i];
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
      if (p.z < minZ) minZ = p.z;
      if (p.z > maxZ) maxZ = p.z;
    }
    const center: SpiderPoint = {
      x: (minX + maxX) * 0.5,
      y: (minY + maxY) * 0.5,
      z: (minZ + maxZ) * 0.5,
    };
    const halfDiag = Math.hypot(maxX - minX, maxY - minY, maxZ - minZ) * 0.5;
    return {
      center,
      radius: Math.min(maxQueryRadius, halfDiag + padding),
    };
  });
}
