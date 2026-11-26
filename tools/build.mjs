import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import * as esbuild from "esbuild";
import {
  BP_SRC_DIR,
  RP_SRC_DIR,
  ROOT_DIR,
  SCRIPT_ENTRY,
  SCRIPT_OUT_FILE,
  SCRIPTS_OUT_DIR,
  hasResourcePack,
  parseArgs,
} from "./paths.mjs";
import { deployToLocalMinecraft } from "./deploy.mjs";

const EXTERNAL_MODULES = [
  "@minecraft/server",
  "@minecraft/server-ui",
  "@minecraft/server-admin",
  "@minecraft/server-net",
  "@minecraft/server-gametest",
  "@minecraft/debug-utilities",
  "@minecraft/vanilla-data",
];

function runTypecheck() {
  const tscEntry = path.join(ROOT_DIR, "node_modules", "typescript", "bin", "tsc");
  const result = spawnSync(process.execPath, [tscEntry, "--noEmit"], {
    cwd: ROOT_DIR,
    stdio: "inherit",
  });
  if (result.status !== 0) {
    throw new Error("TypeScript の型チェックに失敗しました。");
  }
}

/**
 * esbuild 設定を生成する
 * @param {{ prod?: boolean, deploy?: boolean, preview?: boolean, target?: string, bump?: "patch" | "minor" | "major" | false, onDeploy?: () => void }} options
 */
function createEsbuildOptions(options) {
  const isProd = Boolean(options.prod);

  const plugins = [
    {
      name: "wt-build-lifecycle",
      setup(build) {
        let buildStart = 0;
        build.onStart(() => {
          buildStart = Date.now();
        });
        build.onEnd((result) => {
          const elapsed = Date.now() - buildStart;
          if (result.errors.length > 0) {
            console.error(
              `[build] 失敗 (${result.errors.length} errors, ${elapsed}ms)`
            );
            return;
          }

          console.log(
            `[build] 成功 (${isProd ? "prod" : "dev"}, ${elapsed}ms) -> ${path.relative(ROOT_DIR, SCRIPT_OUT_FILE)}`
          );

          if (options.deploy) {
            if (options.onDeploy) {
              options.onDeploy();
            } else {
              try {
                deployToLocalMinecraft({
                  preview: options.preview,
                  target: options.target,
                  bump: options.bump,
                });
              } catch (err) {
                console.error(`[deploy] エラー:\n${err.message}`);
              }
            }
          }
        });
      },
    },
  ];

  return {
    entryPoints: [SCRIPT_ENTRY],
    outfile: SCRIPT_OUT_FILE,
    bundle: true,
    format: "esm",
    platform: "neutral",
    target: "es2022",
    sourcemap: isProd ? false : true,
    sourcesContent: !isProd,
    minify: false,
    keepNames: true,
    logLevel: "info",
    external: EXTERNAL_MODULES,
    plugins,
  };
}

/**
 * 1回ビルドを実行する
 * @param {{ prod?: boolean, check?: boolean, deploy?: boolean, preview?: boolean, target?: string, bump?: "patch" | "minor" | "major" | false }} options
 */
export async function buildOnce(options = {}) {
  if (options.check) {
    runTypecheck();
  }

  fs.rmSync(SCRIPTS_OUT_DIR, { recursive: true, force: true });
  fs.mkdirSync(SCRIPTS_OUT_DIR, { recursive: true });

  await esbuild.build(createEsbuildOptions(options));
}

/**
 * TypeScript およびパック定義ファイルを監視して自動ビルド＆デプロイする
 * @param {{ deploy?: boolean, preview?: boolean, target?: string, bump?: "patch" | "minor" | "major" | false }} options
 */
async function startWatch(options) {
  fs.rmSync(SCRIPTS_OUT_DIR, { recursive: true, force: true });
  fs.mkdirSync(SCRIPTS_OUT_DIR, { recursive: true });

  // manifest.json の自動インクリメント書き込みで fs.watch が再反応してループするのを防止
  let ignoreManifestUntil = 0;
  let isDeploying = false;

  const runDeploy = () => {
    if (isDeploying) return;
    isDeploying = true;
    try {
      deployToLocalMinecraft({
        preview: options.preview,
        target: options.target,
        bump: options.bump,
      });
    } catch (err) {
      console.error(`[deploy] エラー:\n${err.message}`);
    } finally {
      ignoreManifestUntil = Date.now() + 1000;
      isDeploying = false;
    }
  };

  const ctx = await esbuild.context(
    createEsbuildOptions({
      ...options,
      prod: false,
      onDeploy: runDeploy,
    })
  );
  await ctx.watch();

  console.log("[watch] TypeScript の監視を開始しました (Ctrl+C で終了)");

  // JSONアセット（manifest.json / entities / items / resource_packs）変更時にも自動デプロイ
  const watchers = [];
  if (options.deploy) {
    let debounceTimer = null;
    const scheduleAssetDeploy = (changedPath) => {
      if (debounceTimer) clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => {
        console.log(`[watch] アセット変更を検出: ${changedPath}`);
        runDeploy();
      }, 150);
    };

    const watchDirs = [BP_SRC_DIR];
    if (hasResourcePack()) {
      watchDirs.push(RP_SRC_DIR);
    }

    for (const dir of watchDirs) {
      try {
        const watcher = fs.watch(dir, { recursive: true }, (_eventType, fileName) => {
          if (!fileName) return;
          const normalized = String(fileName).replace(/\\/g, "/");
          // src/ と scripts/ は esbuild 側が処理するため除外
          if (
            normalized.startsWith("src/") ||
            normalized === "src" ||
            normalized.startsWith("scripts/") ||
            normalized === "scripts"
          ) {
            return;
          }
          // 自身の自動バージョン更新による manifest.json の通知を無視
          if (
            normalized === "manifest.json" &&
            (isDeploying || Date.now() < ignoreManifestUntil)
          ) {
            return;
          }
          scheduleAssetDeploy(normalized);
        });
        watchers.push(watcher);
      } catch (err) {
        console.warn(`[watch] ${dir} のファイル監視に失敗しました: ${err.message}`);
      }
    }
  }

  const cleanup = async () => {
    for (const w of watchers) w.close();
    await ctx.dispose();
    process.exit(0);
  };

  process.on("SIGINT", cleanup);
  process.on("SIGTERM", cleanup);
}

const isMain =
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) {
  const args = parseArgs(process.argv.slice(2));
  (async () => {
    try {
      if (args.watch) {
        await startWatch(args);
      } else {
        await buildOnce(args);
      }
    } catch (err) {
      console.error(`[build] エラー: ${err.message}`);
      process.exit(1);
    }
  })();
}
