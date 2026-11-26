import fs from "node:fs";
import path from "node:path";
import { BP_SRC_DIR, RP_SRC_DIR, hasResourcePack } from "./paths.mjs";

const VALID_LEVELS = new Set(["patch", "minor", "major"]);

/**
 * バージョン値（[0, 1, 0] または "0.1.0"）を [major, minor, patch] に変換する
 * @param {number[] | string} rawVersion
 * @returns {[number, number, number]}
 */
export function parseVersion(rawVersion) {
  if (Array.isArray(rawVersion) && rawVersion.length >= 3) {
    return [
      Number(rawVersion[0]) || 0,
      Number(rawVersion[1]) || 0,
      Number(rawVersion[2]) || 0,
    ];
  }
  if (typeof rawVersion === "string") {
    const parts = rawVersion.split(".").map((n) => Number.parseInt(n, 10) || 0);
    return [parts[0] ?? 0, parts[1] ?? 0, parts[2] ?? 0];
  }
  return [0, 0, 0];
}

/**
 * @param {[number, number, number]} tuple
 * @param {boolean} asString
 */
function formatVersion(tuple, asString) {
  return asString ? tuple.join(".") : [...tuple];
}

/**
 * @param {[number, number, number]} current
 * @param {"patch" | "minor" | "major"} level
 * @returns {[number, number, number]}
 */
export function nextVersionTuple(current, level = "patch") {
  if (!VALID_LEVELS.has(level)) {
    throw new Error(
      `不正なバージョン増分指定です: "${level}" (patch | minor | major を指定してください)`
    );
  }

  const [major, minor, patch] = current;
  if (level === "major") return [major + 1, 0, 0];
  if (level === "minor") return [major, minor + 1, 0];
  return [major, minor, patch + 1];
}

/**
 * Behavior Pack の現在バージョンを文字列（例: "0.1.0"）で取得する
 */
export function readAddonVersion() {
  const bpManifestPath = path.join(BP_SRC_DIR, "manifest.json");
  const manifest = JSON.parse(fs.readFileSync(bpManifestPath, "utf8"));
  return parseVersion(manifest?.header?.version).join(".");
}

/**
 * Behavior Pack（および存在する場合は Resource Pack）の manifest.json のバージョンを自動インクリメントする
 * - header.version
 * - modules[].version
 * - パック間の UUID 依存（dependencies[].version）
 *
 * @param {"patch" | "minor" | "major"} level
 * @returns {{ previous: string, next: string, updatedFiles: string[] }}
 */
export function bumpAddonVersion(level = "patch") {
  const manifestPaths = [path.join(BP_SRC_DIR, "manifest.json")];
  if (hasResourcePack()) {
    manifestPaths.push(path.join(RP_SRC_DIR, "manifest.json"));
  }

  const loaded = manifestPaths.map((filePath) => ({
    filePath,
    data: JSON.parse(fs.readFileSync(filePath, "utf8")),
  }));

  const currentTuple = parseVersion(loaded[0].data?.header?.version);
  const nextTuple = nextVersionTuple(currentTuple, level);

  // パック自身の UUID 集合（BP <-> RP 間の依存バージョンも連動更新する）
  const ownPackUuids = new Set(
    loaded.map((item) => item.data?.header?.uuid).filter(Boolean)
  );

  for (const item of loaded) {
    const manifest = item.data;
    const useStringVersion = typeof manifest?.header?.version === "string";

    if (manifest.header) {
      manifest.header.version = formatVersion(nextTuple, useStringVersion);
    }

    if (Array.isArray(manifest.modules)) {
      for (const mod of manifest.modules) {
        const modAsString = typeof mod.version === "string";
        mod.version = formatVersion(nextTuple, modAsString);
      }
    }

    if (Array.isArray(manifest.dependencies)) {
      for (const dep of manifest.dependencies) {
        if (dep.uuid && ownPackUuids.has(dep.uuid)) {
          const depAsString = typeof dep.version === "string";
          dep.version = formatVersion(nextTuple, depAsString);
        }
      }
    }

    fs.writeFileSync(
      item.filePath,
      `${JSON.stringify(manifest, null, 2)}\n`,
      "utf8"
    );
  }

  return {
    previous: currentTuple.join("."),
    next: nextTuple.join("."),
    updatedFiles: manifestPaths,
  };
}
