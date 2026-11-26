import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  BP_SRC_DIR,
  RP_SRC_DIR,
  DIST_DIR,
  PACK_ID,
  ROOT_DIR,
  collectPackFiles,
  hasResourcePack,
  parseArgs,
} from "./paths.mjs";
import { buildOnce } from "./build.mjs";
import { createZipArchive } from "./zip.mjs";
import { bumpAddonVersion, readAddonVersion } from "./version.mjs";

export async function packageAddon(options = {}) {
  // 型チェック + 本番ビルド（ソースマップ除外）
  await buildOnce({ prod: true, check: true });

  // パッケージ生成時もデフォルトでパッチバージョンを自動インクリメント（--no-bump で抑止可能）
  if (options.bump !== false) {
    const level = typeof options.bump === "string" ? options.bump : "patch";
    const info = bumpAddonVersion(level);
    console.log(`[package] Version: ${info.previous} -> ${info.next}`);
  }

  const entries = [];

  const bpFiles = collectPackFiles(BP_SRC_DIR, { includeSourceMaps: false });
  for (const rel of bpFiles) {
    entries.push({
      zipPath: `${PACK_ID}_bp/${rel}`,
      filePath: path.join(BP_SRC_DIR, ...rel.split("/")),
    });
  }

  let rpCount = 0;
  if (hasResourcePack()) {
    const rpFiles = collectPackFiles(RP_SRC_DIR, { includeSourceMaps: false });
    rpCount = rpFiles.length;
    for (const rel of rpFiles) {
      entries.push({
        zipPath: `${PACK_ID}_rp/${rel}`,
        filePath: path.join(RP_SRC_DIR, ...rel.split("/")),
      });
    }
  }

  const version = readAddonVersion();
  const outFile = options.out
    ? path.resolve(options.out)
    : path.join(DIST_DIR, `${PACK_ID}_v${version}.mcaddon`);

  createZipArchive(entries, outFile);

  const sizeKb = (fs.statSync(outFile).size / 1024).toFixed(2);
  console.log(
    `[package] 生成完了: ${path.relative(ROOT_DIR, outFile)} (${sizeKb} KB, BP=${bpFiles.length} files${rpCount > 0 ? `, RP=${rpCount} files` : ""})`
  );

  return outFile;
}

const isMain =
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) {
  const args = parseArgs(process.argv.slice(2));
  packageAddon({ out: args.out, bump: args.bump }).catch((err) => {
    console.error(`[package] エラー: ${err.message}`);
    process.exit(1);
  });
}
