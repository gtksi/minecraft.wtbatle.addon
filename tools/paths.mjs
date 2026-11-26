import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const ROOT_DIR = path.resolve(__dirname, "..");
export const PACK_ID = "wt_addon";

export const BP_SRC_DIR = path.join(ROOT_DIR, "behavior_packs", PACK_ID);
export const RP_SRC_DIR = path.join(ROOT_DIR, "resource_packs", PACK_ID);
export const SCRIPT_ENTRY = path.join(BP_SRC_DIR, "src", "main.ts");
export const SCRIPTS_OUT_DIR = path.join(BP_SRC_DIR, "scripts");
export const SCRIPT_OUT_FILE = path.join(SCRIPTS_OUT_DIR, "main.js");
export const DIST_DIR = path.join(ROOT_DIR, "dist");

/**
 * .env / .env.local を読み込み、未設定の環境変数のみ補完する
 */
export function loadEnvFiles() {
  for (const fileName of [".env", ".env.local"]) {
    const envPath = path.join(ROOT_DIR, fileName);
    if (!fs.existsSync(envPath)) continue;

    const raw = fs.readFileSync(envPath, "utf8");
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const eqIndex = trimmed.indexOf("=");
      if (eqIndex <= 0) continue;

      const key = trimmed.slice(0, eqIndex).trim();
      let value = trimmed.slice(eqIndex + 1).trim();
      if (
        (value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'"))
      ) {
        value = value.slice(1, -1);
      }

      if (!process.env[key] && value) {
        process.env[key] = value;
      }
    }
  }
}

/**
 * Minecraft Bedrock の com.mojang ディレクトリを解決する
 * @param {{ preview?: boolean, target?: string }} options
 */
export function resolveComMojangDir(options = {}) {
  loadEnvFiles();

  const explicitTarget = options.target || process.env.MINECRAFT_COM_MOJANG_DIR;
  if (explicitTarget) {
    const resolved = path.resolve(explicitTarget);
    if (!fs.existsSync(resolved)) {
      throw new Error(
        `指定された com.mojang ディレクトリが見つかりません: ${resolved}`
      );
    }
    return resolved;
  }

  const appData = process.env.APPDATA ?? "";
  const localAppData = process.env.LOCALAPPDATA ?? "";

  const candidates = options.preview
    ? [
        // Windows GDK Preview (1.21.120+ / 26.x)
        path.join(
          appData,
          "Minecraft Bedrock Preview",
          "Users",
          "Shared",
          "games",
          "com.mojang"
        ),
        // Windows UWP Beta / Preview (Legacy)
        path.join(
          localAppData,
          "Packages",
          "Microsoft.MinecraftWindowsBeta_8wekyb3d8bbwe",
          "LocalState",
          "games",
          "com.mojang"
        ),
      ]
    : [
        // Windows GDK Release (1.21.120+ / 26.x)
        path.join(
          appData,
          "Minecraft Bedrock",
          "Users",
          "Shared",
          "games",
          "com.mojang"
        ),
        // Windows UWP Release (Legacy)
        path.join(
          localAppData,
          "Packages",
          "Microsoft.MinecraftUWP_8wekyb3d8bbwe",
          "LocalState",
          "games",
          "com.mojang"
        ),
      ];

  for (const candidate of candidates) {
    if (candidate && fs.existsSync(candidate)) {
      return candidate;
    }
  }

  const label = options.preview ? "Minecraft Preview" : "Minecraft Bedrock";
  throw new Error(
    [
      `${label} の com.mojang ディレクトリを自動検出できませんでした。`,
      "探索した候補:",
      ...candidates.map((c) => `  - ${c}`),
      "対処方法: .env.example を .env にコピーし MINECRAFT_COM_MOJANG_DIR を設定するか、--target <path> を指定してください。",
    ].join("\n")
  );
}

/**
 * パック内の配布・デプロイ対象ファイルかどうかを判定する
 * @param {string} relPath POSIX形式の相対パス
 * @param {{ includeSourceMaps?: boolean }} options
 */
export function shouldIncludePackFile(relPath, options = {}) {
  const normalized = relPath.replace(/\\/g, "/");
  const segments = normalized.split("/");
  const baseName = segments[segments.length - 1];

  // TypeScript ソースディレクトリや不要なOSファイルを除外
  if (segments[0] === "src") return false;
  if (baseName === ".DS_Store" || baseName === "Thumbs.db") return false;
  if (baseName.endsWith(".ts")) return false;
  if (!options.includeSourceMaps && baseName.endsWith(".js.map")) return false;

  return true;
}

/**
 * パックディレクトリから対象ファイルの相対パス一覧を収集する
 * @param {string} packDir
 * @param {{ includeSourceMaps?: boolean }} options
 * @returns {string[]} POSIX相対パス配列
 */
export function collectPackFiles(packDir, options = {}) {
  const results = [];

  function walk(currentDir, prefix) {
    const entries = fs.readdirSync(currentDir, { withFileTypes: true });
    for (const entry of entries) {
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        if (rel === "src") continue;
        walk(path.join(currentDir, entry.name), rel);
      } else if (entry.isFile()) {
        if (shouldIncludePackFile(rel, options)) {
          results.push(rel);
        }
      }
    }
  }

  walk(packDir, "");
  return results.sort();
}

/**
 * パックディレクトリを対象ディレクトリへクリーンコピーする
 * @param {string} srcDir
 * @param {string} destDir
 * @param {{ includeSourceMaps?: boolean }} options
 * @returns {number} コピーしたファイル数
 */
export function syncPackDirectory(srcDir, destDir, options = {}) {
  fs.rmSync(destDir, { recursive: true, force: true });
  fs.mkdirSync(destDir, { recursive: true });

  const files = collectPackFiles(srcDir, options);
  for (const rel of files) {
    const srcFile = path.join(srcDir, ...rel.split("/"));
    const destFile = path.join(destDir, ...rel.split("/"));
    fs.mkdirSync(path.dirname(destFile), { recursive: true });
    fs.copyFileSync(srcFile, destFile);
  }

  return files.length;
}

export function hasResourcePack() {
  return fs.existsSync(path.join(RP_SRC_DIR, "manifest.json"));
}

/**
 * CLI引数の簡易パーサー
 * @param {string[]} argv
 */
export function parseArgs(argv) {
  const args = {
    watch: false,
    deploy: false,
    preview: false,
    prod: false,
    check: false,
    bump: undefined,
    target: undefined,
    out: undefined,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--watch" || arg === "-w") args.watch = true;
    else if (arg === "--deploy" || arg === "-d") args.deploy = true;
    else if (arg === "--preview") args.preview = true;
    else if (arg === "--prod" || arg === "--production") args.prod = true;
    else if (arg === "--check") args.check = true;
    else if (arg === "--no-bump") args.bump = false;
    else if (arg === "--bump") {
      const next = argv[i + 1];
      if (next && !next.startsWith("-")) {
        args.bump = argv[++i];
      } else {
        args.bump = "patch";
      }
    } else if (arg === "--target" && argv[i + 1]) args.target = argv[++i];
    else if (arg === "--out" && argv[i + 1]) args.out = argv[++i];
  }

  return args;
}
