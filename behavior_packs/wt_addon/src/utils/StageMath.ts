export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface StageBounds {
  min: Vec3;
  max: Vec3;
}

export interface SegmentInfo {
  id: string;
  origin: Vec3;
  max: Vec3;
}

/**
 * 2点の対角座標を床丸めし、min <= max となる境界ボックスへ正規化する
 */
export function normalizeBounds(cornerA: Vec3, cornerB: Vec3): StageBounds {
  return {
    min: {
      x: Math.floor(Math.min(cornerA.x, cornerB.x)),
      y: Math.floor(Math.min(cornerA.y, cornerB.y)),
      z: Math.floor(Math.min(cornerA.z, cornerB.z)),
    },
    max: {
      x: Math.floor(Math.max(cornerA.x, cornerB.x)),
      y: Math.floor(Math.max(cornerA.y, cornerB.y)),
      z: Math.floor(Math.max(cornerA.z, cornerB.z)),
    },
  };
}

/**
 * ステージ境界を segSizeXZ × segSizeY × segSizeXZ 以下の区画リストへ分割する
 */
export function buildStageSegments(
  cornerA: Vec3,
  cornerB: Vec3,
  segSizeXZ = 32,
  segSizeY = 64,
  idPrefix = "wt_stage:seg_"
): { min: Vec3; max: Vec3; segments: SegmentInfo[] } {
  const stepXZ = Math.max(1, Math.floor(segSizeXZ));
  const stepY = Math.max(1, Math.floor(segSizeY));
  const { min, max } = normalizeBounds(cornerA, cornerB);
  const segments: SegmentInfo[] = [];

  let ix = 0;
  for (let x = min.x; x <= max.x; x += stepXZ, ix++) {
    let iy = 0;
    for (let y = min.y; y <= max.y; y += stepY, iy++) {
      let iz = 0;
      for (let z = min.z; z <= max.z; z += stepXZ, iz++) {
        const origin: Vec3 = { x, y, z };
        const segMax: Vec3 = {
          x: Math.min(x + stepXZ - 1, max.x),
          y: Math.min(y + stepY - 1, max.y),
          z: Math.min(z + stepXZ - 1, max.z),
        };
        segments.push({
          id: `${idPrefix}${ix}_${iy}_${iz}`,
          origin,
          max: segMax,
        });
      }
    }
  }

  return { min, max, segments };
}

/**
 * 複数ブロック座標を包含する最小・最大境界を O(N) で算出する
 */
export function computeBlocksBounds(blocks: ReadonlyArray<Vec3>): StageBounds | null {
  if (blocks.length === 0) return null;
  let minX = Math.floor(blocks[0].x);
  let minY = Math.floor(blocks[0].y);
  let minZ = Math.floor(blocks[0].z);
  let maxX = minX;
  let maxY = minY;
  let maxZ = minZ;

  for (let i = 1; i < blocks.length; i++) {
    const bx = Math.floor(blocks[i].x);
    const by = Math.floor(blocks[i].y);
    const bz = Math.floor(blocks[i].z);
    if (bx < minX) minX = bx;
    if (by < minY) minY = by;
    if (bz < minZ) minZ = bz;
    if (bx > maxX) maxX = bx;
    if (by > maxY) maxY = by;
    if (bz > maxZ) maxZ = bz;
  }

  return {
    min: { x: minX, y: minY, z: minZ },
    max: { x: maxX, y: maxY, z: maxZ },
  };
}

/**
 * 指定 AABB [boxMin..boxMax] と重なる区画ID一覧を返す（閉区間判定）
 */
export function findIntersectingSegmentIds(
  segments: ReadonlyArray<SegmentInfo>,
  boxMin: Vec3,
  boxMax: Vec3
): string[] {
  const hits: string[] = [];
  for (const seg of segments) {
    const intersects =
      boxMax.x >= seg.origin.x &&
      boxMin.x <= seg.max.x &&
      boxMax.y >= seg.origin.y &&
      boxMin.y <= seg.max.y &&
      boxMax.z >= seg.origin.z &&
      boxMin.z <= seg.max.z;
    if (intersects) {
      hits.push(seg.id);
    }
  }
  return hits;
}

/**
 * 指定座標がマージン込みのステージ領域内にあるか判定する
 */
export function isInsideStageBounds(
  point: Vec3,
  min: Vec3,
  max: Vec3,
  margin = 0
): boolean {
  return (
    point.x >= min.x - margin &&
    point.x <= max.x + margin &&
    point.y >= min.y - margin &&
    point.y <= max.y + margin &&
    point.z >= min.z - margin &&
    point.z <= max.z + margin
  );
}

function parseCoordinateToken(token: string, originCoord?: number): number | null {
  if (token === "~") {
    return originCoord !== undefined ? Math.floor(originCoord) : null;
  }
  if (token.startsWith("~")) {
    if (originCoord === undefined) return null;
    const offset = Number(token.slice(1));
    if (!Number.isFinite(offset)) return null;
    return Math.floor(originCoord + offset);
  }
  const value = Number(token);
  if (!Number.isFinite(value)) return null;
  return Math.floor(value);
}

/**
 * `/scriptevent wt:capture_stage` の引数文字列を2点の対角座標へ解決する。
 * - 空文字: fallbackOrigin 周囲 defaultRadius 範囲
 * - 数値1つ (8〜192): fallbackOrigin 周囲 指定半径範囲
 * - 6座標 (`~`相対表記可): x1 y1 z1 x2 y2 z2
 */
export function parseCaptureCommandArgs(
  message: string,
  fallbackOrigin?: Vec3,
  defaultRadius = 48,
  belowY = 16,
  aboveY = 47
): { cornerA: Vec3; cornerB: Vec3 } | null {
  const trimmed = message.trim();
  const buildFromRadius = (origin: Vec3, radius: number) => {
    const ox = Math.floor(origin.x);
    const oy = Math.floor(origin.y);
    const oz = Math.floor(origin.z);
    return {
      cornerA: { x: ox - radius, y: oy - belowY, z: oz - radius },
      cornerB: { x: ox + radius, y: oy + aboveY, z: oz + radius },
    };
  };

  if (trimmed.length === 0) {
    return fallbackOrigin ? buildFromRadius(fallbackOrigin, defaultRadius) : null;
  }

  const tokens = trimmed.split(/\s+/);
  if (tokens.length === 1) {
    if (!fallbackOrigin) return null;
    const radius = Number(tokens[0]);
    if (!Number.isFinite(radius) || radius < 8 || radius > 192) return null;
    return buildFromRadius(fallbackOrigin, Math.floor(radius));
  }

  if (tokens.length !== 6) {
    return null;
  }

  const x1 = parseCoordinateToken(tokens[0], fallbackOrigin?.x);
  const y1 = parseCoordinateToken(tokens[1], fallbackOrigin?.y);
  const z1 = parseCoordinateToken(tokens[2], fallbackOrigin?.z);
  const x2 = parseCoordinateToken(tokens[3], fallbackOrigin?.x);
  const y2 = parseCoordinateToken(tokens[4], fallbackOrigin?.y);
  const z2 = parseCoordinateToken(tokens[5], fallbackOrigin?.z);
  if (
    x1 === null ||
    y1 === null ||
    z1 === null ||
    x2 === null ||
    y2 === null ||
    z2 === null
  ) {
    return null;
  }

  return {
    cornerA: { x: x1, y: y1, z: z1 },
    cornerB: { x: x2, y: y2, z: z2 },
  };
}

/**
 * fillBlocks の1回あたり最大体積（32,768ブロック）を超えないよう stepXZ × stepY × stepXZ 以下へ自動分割する
 */
export function computeFillChunks(
  from: Vec3,
  to: Vec3,
  stepXZ = 32,
  stepY = 16
): Array<{ from: Vec3; to: Vec3 }> {
  const { min, max } = normalizeBounds(from, to);
  const sx = Math.max(1, Math.floor(stepXZ));
  const sy = Math.max(1, Math.floor(stepY));
  const chunks: Array<{ from: Vec3; to: Vec3 }> = [];

  for (let x = min.x; x <= max.x; x += sx) {
    for (let y = min.y; y <= max.y; y += sy) {
      for (let z = min.z; z <= max.z; z += sx) {
        chunks.push({
          from: { x, y, z },
          to: {
            x: Math.min(x + sx - 1, max.x),
            y: Math.min(y + sy - 1, max.y),
            z: Math.min(z + sx - 1, max.z),
          },
        });
      }
    }
  }

  return chunks;
}

/**
 * 4x4 区画の gateCells 定義からワールド座標のゲート中心リストを算出する
 */
export function computeArenaGateLocations(
  gateCells: ReadonlyArray<{ row: number; col: number }>,
  baseY: number,
  halfSize = 64,
  segSize = 32
): Vec3[] {
  return gateCells.map(({ row, col }) => ({
    x: -halfSize + col * segSize + Math.floor(segSize / 2),
    y: baseY + 1,
    z: -halfSize + row * segSize + Math.floor(segSize / 2),
  }));
}

/**
 * `/scriptevent wt:build_arena [presetId] [envId] [baseY]` の引数を検証・解決する
 */
export function parseBuildArenaArgs<T extends string, E extends string>(
  message: string,
  defaults: { presetId: T; envId: E; baseY: number },
  validPresets: ReadonlyArray<T>,
  validEnvs: ReadonlyArray<E>,
  minBaseY = -63,
  maxBaseY = 260
): { presetId: T; envId: E; baseY: number } | null {
  const trimmed = message.trim();
  if (trimmed.length === 0) {
    return { ...defaults };
  }

  const tokens = trimmed.split(/\s+/);
  if (tokens.length > 3) {
    return null;
  }

  const presetId = tokens[0] as T;
  if (!validPresets.includes(presetId)) {
    return null;
  }

  let envId: E = defaults.envId;
  if (tokens.length >= 2) {
    const candEnv = tokens[1] as E;
    if (!validEnvs.includes(candEnv)) {
      return null;
    }
    envId = candEnv;
  }

  let baseY = defaults.baseY;
  if (tokens.length >= 3) {
    const parsedY = Number(tokens[2]);
    if (!Number.isFinite(parsedY)) {
      return null;
    }
    const flooredY = Math.floor(parsedY);
    if (flooredY < minBaseY || flooredY > maxBaseY) {
      return null;
    }
    baseY = flooredY;
  }

  return { presetId, envId, baseY };
}

/**
 * `/scriptevent wt:set_env <envId>` の引数を検証・解決する
 */
export function parseSetEnvArgs<E extends string>(
  message: string,
  validEnvs: ReadonlyArray<E>
): E | null {
  const trimmed = message.trim() as E;
  return validEnvs.includes(trimmed) ? trimmed : null;
}

/**
 * 初回アリーナ生成時の基準Y座標をプレイヤー位置から決定する（スーパーフラットは -60 固定）
 */
export function resolveInitialArenaBaseY(
  playerY: number | undefined,
  defaultBaseY = -60,
  minBaseY = -63,
  maxBaseY = 260
): number {
  if (playerY === undefined || !Number.isFinite(playerY) || playerY < 0) {
    return defaultBaseY;
  }
  return Math.min(maxBaseY, Math.max(minBaseY, Math.floor(playerY) - 1));
}

/**
 * ステージプリセットと環境条件の全組合せからランダムに1組を選択する（同条件の連続重複を極力回避）
 */
export function pickRandomStageAndEnv<P extends string, E extends string>(
  presets: ReadonlyArray<P>,
  envs: ReadonlyArray<E>,
  currentPreset?: P,
  currentEnv?: E,
  randomFn: () => number = Math.random
): { presetId: P; envId: E } | null {
  if (presets.length === 0 || envs.length === 0) return null;

  const allCombos: Array<{ presetId: P; envId: E }> = [];
  for (const presetId of presets) {
    for (const envId of envs) {
      allCombos.push({ presetId, envId });
    }
  }

  const filtered =
    allCombos.length > 1 && currentPreset !== undefined && currentEnv !== undefined
      ? allCombos.filter(
          (c) => !(c.presetId === currentPreset && c.envId === currentEnv)
        )
      : allCombos;

  const pool = filtered.length > 0 ? filtered : allCombos;
  const raw = randomFn();
  const clamped = Number.isFinite(raw) ? Math.min(0.999999999, Math.max(0, raw)) : 0;
  const idx = Math.floor(clamped * pool.length);
  return pool[idx];
}

/**
 * プリセットの dropOffset と基準Yから安全な戦場ドロップ座標を算出する
 */
export function computePresetDropLocation(dropOffset: Vec3, baseY: number): Vec3 {
  return {
    x: dropOffset.x,
    y: baseY + dropOffset.y,
    z: dropOffset.z,
  };
}

/**
 * 基準Yから上空HQ（Sky HQ）のスポーン座標を算出する
 */
export function computeSkyHqLocation(baseY: number, hqSpawnOffsetY = 49): Vec3 {
  return {
    x: 0,
    y: baseY + hqSpawnOffsetY,
    z: 0,
  };
}
