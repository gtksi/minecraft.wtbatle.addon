import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  BP_SRC_DIR,
  RP_SRC_DIR,
  PACK_ID,
  SCRIPT_OUT_FILE,
  hasResourcePack,
  parseArgs,
  resolveComMojangDir,
  syncPackDirectory,
} from "./paths.mjs";
import { bumpAddonVersion, readAddonVersion } from "./version.mjs";

/**
 * ローカルの Minecraft Bedrock 開発用フォルダへアドオンをデプロイする
 * デフォルトで manifest.json のパッチバージョンを自動インクリメントする（bump: false で抑止可能）
 *
 * @param {{ preview?: boolean, target?: string, bump?: "patch" | "minor" | "major" | false, quiet?: boolean }} options
 */
export function deployToLocalMinecraft(options = {}) {
  if (!fs.existsSync(SCRIPT_OUT_FILE)) {
    throw new Error(
      `ビルド済みスクリプトが見つかりません (${SCRIPT_OUT_FILE})。先に npm run build を実行してください。`
    );
  }

  // デプロイ先が解決できることを確認してからバージョンを更新する（失敗時の空インクリメント防止）
  const comMojangDir = resolveComMojangDir({
    preview: options.preview,
    target: options.target,
  });

  let versionInfo = null;
  if (options.bump !== false) {
    const level = typeof options.bump === "string" ? options.bump : "patch";
    versionInfo = bumpAddonVersion(level);
  }

  const activeVersion = versionInfo ? versionInfo.next : readAddonVersion();

  const bpDest = path.join(comMojangDir, "development_behavior_packs", PACK_ID);
  const bpCount = syncPackDirectory(BP_SRC_DIR, bpDest, {
    includeSourceMaps: false,
  });

  let rpDest = null;
  let rpCount = 0;
  if (hasResourcePack()) {
    rpDest = path.join(comMojangDir, "development_resource_packs", PACK_ID);
    rpCount = syncPackDirectory(RP_SRC_DIR, rpDest, {
      includeSourceMaps: false,
    });
  }

  if (!options.quiet) {
    if (versionInfo) {
      console.log(
        `[deploy] Version: ${versionInfo.previous} -> ${versionInfo.next}`
      );
    } else {
      console.log(`[deploy] Version: ${activeVersion} (bump skipped)`);
    }
    console.log(`[deploy] Behavior Pack (${bpCount} files) -> ${bpDest}`);
    if (rpDest) {
      console.log(`[deploy] Resource Pack (${rpCount} files) -> ${rpDest}`);
    }
    console.log("[deploy] 完了: ゲーム内で /reload を実行すると反映されます。");
  }

  return {
    comMojangDir,
    version: activeVersion,
    versionInfo,
    bpDest,
    bpCount,
    rpDest,
    rpCount,
  };
}

// 直接実行された場合のエントリーポイント
const isMain =
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) {
  const args = parseArgs(process.argv.slice(2));
  try {
    deployToLocalMinecraft({
      preview: args.preview,
      target: args.target,
      bump: args.bump,
    });
  } catch (err) {
    console.error(`[deploy] エラー:\n${err.message}`);
    process.exit(1);
  }
}
