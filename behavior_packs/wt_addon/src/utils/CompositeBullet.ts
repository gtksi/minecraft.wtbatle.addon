export type CompositeBulletKind = "tomahawk" | "salamander" | "gimlet";

export interface CompositeRecipeMeta {
  kind: CompositeBulletKind;
  label: string;
  shortTag: string;
}

export interface CompositeTriggerIds {
  meteora: string;
  viper: string;
  hound: string;
  asteroid: string;
}

export const COMPOSITE_META: Record<CompositeBulletKind, CompositeRecipeMeta> = {
  tomahawk: {
    kind: "tomahawk",
    label: "トマホーク (変化炸裂弾)",
    shortTag: "TOMAHAWK",
  },
  salamander: {
    kind: "salamander",
    label: "サラマンダー (誘導炸裂弾)",
    shortTag: "SALAMANDER",
  },
  gimlet: {
    kind: "gimlet",
    label: "ギムレット (徹甲弾)",
    shortTag: "GIMLET",
  },
};

/**
 * 手持ちシュータートリガーと装備中のメイン／サブ構成から発動可能な合成弾種別を判定する
 * - メテオラ所持 + バイパー装備 -> トマホーク（変化炸裂弾）
 * - メテオラ所持 + ハウンド装備 -> サラマンダー（誘導炸裂弾）
 * - アステロイド所持 + (アステロイド×2 または ハウンド/バイパー装備) -> ギムレット（高威力徹甲弾）
 */
export function resolveCompositeKind(
  heldItemId: string,
  mainTriggers: ReadonlyArray<string>,
  subTriggers: ReadonlyArray<string>,
  ids: CompositeTriggerIds
): CompositeBulletKind | null {
  const equipped = [...mainTriggers, ...subTriggers];

  if (heldItemId === ids.meteora) {
    if (equipped.includes(ids.viper)) {
      return "tomahawk";
    }
    if (equipped.includes(ids.hound)) {
      return "salamander";
    }
    return null;
  }

  if (heldItemId === ids.hound) {
    return equipped.includes(ids.meteora) ? "salamander" : null;
  }

  if (heldItemId === ids.asteroid) {
    const asteroidCount = equipped.filter((id) => id === ids.asteroid).length;
    if (
      asteroidCount >= 2 ||
      equipped.includes(ids.hound) ||
      equipped.includes(ids.viper)
    ) {
      return "gimlet";
    }
  }

  return null;
}
