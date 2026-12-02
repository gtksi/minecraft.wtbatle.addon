import fs from "node:fs";
import path from "node:path";
import { BP_SRC_DIR, ROOT_DIR, RP_SRC_DIR, loadEnvFiles } from "./paths.mjs";

const VANILLA_TEXTURES = new Set([
  "textures/entity/steve",
  "textures/entity/cape_invisible",
  "textures/misc/enchanted_item_glint",
]);

const errors = [];
const warnings = [];

function rel(filePath) {
  return path.relative(ROOT_DIR, filePath).replace(/\\/g, "/");
}

function addError(scope, message) {
  errors.push(`[ERROR][${scope}] ${message}`);
}

function addWarn(scope, message) {
  warnings.push(`[WARN][${scope}] ${message}`);
}

function walkFiles(dir, predicate = () => true) {
  const results = [];
  if (!fs.existsSync(dir)) return results;

  function walk(current) {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.isFile() && predicate(full)) {
        results.push(full);
      }
    }
  }

  walk(dir);
  return results.sort();
}

function readJson(filePath) {
  try {
    const raw = fs.readFileSync(filePath, "utf8");
    return JSON.parse(raw);
  } catch (err) {
    addError("json", `${rel(filePath)} のJSON構文エラー: ${err.message}`);
    return null;
  }
}

function parseLangFile(filePath) {
  const map = new Map();
  if (!fs.existsSync(filePath)) {
    addError("lang", `翻訳ファイルが見つかりません: ${rel(filePath)}`);
    return map;
  }
  const raw = fs.readFileSync(filePath, "utf8");
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    const val = trimmed.slice(eq + 1).trim();
    map.set(key, val);
  }
  return map;
}

function texturePngExists(textureRef) {
  if (!textureRef || VANILLA_TEXTURES.has(textureRef)) return true;
  const clean = textureRef.replace(/\.png$/i, "");
  const pngPath = path.join(RP_SRC_DIR, ...clean.split("/")) + ".png";
  return fs.existsSync(pngPath);
}

function extractConstObjectEntries(tsSource, constName) {
  const blockRegex = new RegExp(
    `export\\s+const\\s+${constName}\\s*=\\s*\\{([\\s\\S]*?)\\}\\s*as\\s+const`,
    "m"
  );
  const match = tsSource.match(blockRegex);
  if (!match) return [];
  const entries = [];
  const pairRegex = /([A-Z0-9_]+)\s*:\s*["']([^"']+)["']/g;
  let m;
  while ((m = pairRegex.exec(match[1])) !== null) {
    entries.push([m[1], m[2]]);
  }
  return entries;
}

function extractConstObjectValues(tsSource, constName) {
  return extractConstObjectEntries(tsSource, constName).map(([, v]) => v);
}

function extractCatalogEntries(tsSource) {
  const blockRegex = /export\s+const\s+TRIGGER_CATALOG[\s\S]*?=\s*\[([\s\S]*?)\];/m;
  const match = tsSource.match(blockRegex);
  if (!match) return [];
  const entries = [];
  const objRegex = /\{([\s\S]*?)\}/g;
  let m;
  while ((m = objRegex.exec(match[1])) !== null) {
    const body = m[1];
    const idKeyMatch = body.match(/id:\s*ITEM_IDS\.([A-Z0-9_]+)/);
    const iconMatch = body.match(/icon:\s*["']([^"']+)["']/);
    if (idKeyMatch || iconMatch) {
      entries.push({
        itemKey: idKeyMatch ? idKeyMatch[1] : null,
        icon: iconMatch ? iconMatch[1] : null,
      });
    }
  }
  return entries;
}

/**
 * 1. 全 JSON 構文と manifest.json のバージョン・UUID同期検査
 */
function checkManifestsAndJsonSyntax() {
  const allJsonFiles = [
    ...walkFiles(BP_SRC_DIR, (f) => f.endsWith(".json")),
    ...walkFiles(RP_SRC_DIR, (f) => f.endsWith(".json")),
  ];

  for (const file of allJsonFiles) {
    readJson(file);
  }

  const bpManifest = readJson(path.join(BP_SRC_DIR, "manifest.json"));
  const rpManifest = readJson(path.join(RP_SRC_DIR, "manifest.json"));
  if (!bpManifest || !rpManifest) return;

  const bpVer = JSON.stringify(bpManifest.header?.version);
  const rpVer = JSON.stringify(rpManifest.header?.version);
  if (bpVer !== rpVer) {
    addError(
      "manifest",
      `BP header.version (${bpVer}) と RP header.version (${rpVer}) が一致していません。`
    );
  }

  for (const mod of bpManifest.modules ?? []) {
    if (JSON.stringify(mod.version) !== bpVer) {
      addError("manifest", `BP module (${mod.type}) の version が header.version と不一致です。`);
    }
  }
  for (const mod of rpManifest.modules ?? []) {
    if (JSON.stringify(mod.version) !== rpVer) {
      addError("manifest", `RP module (${mod.type}) の version が header.version と不一致です。`);
    }
  }

  const rpUuid = rpManifest.header?.uuid;
  const rpDep = (bpManifest.dependencies ?? []).find((d) => d.uuid === rpUuid);
  if (!rpDep) {
    addError("manifest", `BP manifest.json の dependencies に RP UUID (${rpUuid}) がありません。`);
  } else if (JSON.stringify(rpDep.version) !== rpVer) {
    addError(
      "manifest",
      `BP dependencies の RP version (${JSON.stringify(rpDep.version)}) が RP header.version (${rpVer}) と不一致です。`
    );
  }

  const scriptMod = (bpManifest.modules ?? []).find((m) => m.type === "script");
  if (scriptMod?.entry) {
    const entryPath = path.join(BP_SRC_DIR, ...scriptMod.entry.split("/"));
    if (!fs.existsSync(entryPath)) {
      addError(
        "manifest",
        `ビルド成果物が見つかりません: ${rel(entryPath)}（先に npm run build を実行してください）`
      );
    }
  }
}

/**
 * 2. BP/RP アセット・翻訳キー・constants.ts の横断整合性検査
 */
function checkPackCrossReferences() {
  const constantsPath = path.join(BP_SRC_DIR, "src", "config", "constants.ts");
  const constantsSrc = fs.readFileSync(constantsPath, "utf8");

  const itemEntriesInCode = extractConstObjectEntries(constantsSrc, "ITEM_IDS");
  const itemKeySet = new Set(itemEntriesInCode.map(([k]) => k));
  const itemIdsInCode = new Set(itemEntriesInCode.map(([, v]) => v));
  const particleIdsInCode = new Set(extractConstObjectValues(constantsSrc, "PARTICLE_IDS"));
  const neighborEntriesInCode = extractConstObjectEntries(constantsSrc, "NEIGHBOR_IDS");
  const neighborKeySet = new Set(neighborEntriesInCode.map(([k]) => k));
  const neighborIdsInCode = new Set(neighborEntriesInCode.map(([, v]) => v));
  const bossIdsInCode = new Set(extractConstObjectValues(constantsSrc, "BOSS_IDS"));
  const entityPropsInCode = new Set(extractConstObjectValues(constantsSrc, "ENTITY_PROPERTIES"));
  const catalogEntries = extractCatalogEntries(constantsSrc);

  // SIM_DIFFICULTIES のウェーブ参照 NEIGHBOR_IDS 整合チェック
  const simBlock = constantsSrc.match(/export\s+const\s+SIM_DIFFICULTIES[\s\S]*?=\s*\{([\s\S]*?)\n\};/m);
  if (simBlock) {
    const refRegex = /NEIGHBOR_IDS\.([A-Z0-9_]+)/g;
    let rm;
    while ((rm = refRegex.exec(simBlock[1])) !== null) {
      if (!neighborKeySet.has(rm[1])) {
        addError(
          "sim",
          `SIM_DIFFICULTIES が未定義の NEIGHBOR_IDS.${rm[1]} を参照しています。`
        );
      }
    }
  }

  const jaLang = parseLangFile(path.join(RP_SRC_DIR, "texts", "ja_JP.lang"));
  const enLang = parseLangFile(path.join(RP_SRC_DIR, "texts", "en_US.lang"));

  // TRIGGER_CATALOG のアイコン・ITEM_IDS 網羅チェック
  const catalogKeys = new Set();
  for (const entry of catalogEntries) {
    if (entry.itemKey) {
      catalogKeys.add(entry.itemKey);
      if (!itemKeySet.has(entry.itemKey)) {
        addError("catalog", `TRIGGER_CATALOG の ITEM_IDS.${entry.itemKey} が未定義です。`);
      }
    }
    if (!entry.icon || !texturePngExists(entry.icon)) {
      addError("catalog", `TRIGGER_CATALOG のアイコン PNG が存在しません: ${entry.icon}.png`);
    }
  }
  for (const [key, itemId] of itemEntriesInCode) {
    if (key === "TERMINAL") continue;
    if (!catalogKeys.has(key)) {
      addError(
        "catalog",
        `ITEM_IDS.${key} (${itemId}) が TRIGGER_CATALOG に未登録です（端末から装備できません）。`
      );
    }
  }

  // item_texture.json 読込
  const itemTexJson = readJson(path.join(RP_SRC_DIR, "textures", "item_texture.json"));
  const itemTexMap = itemTexJson?.texture_data ?? {};
  for (const [shortName, entry] of Object.entries(itemTexMap)) {
    const texRef = typeof entry.textures === "string" ? entry.textures : entry.textures?.[0];
    if (!texRef || !texturePngExists(texRef)) {
      addError(
        "item_texture",
        `item_texture.json の "${shortName}" が指す PNG が存在しません: ${texRef}.png`
      );
    }
  }

  // BP items チェック
  const bpItemIds = new Set();
  for (const itemFile of walkFiles(path.join(BP_SRC_DIR, "items"), (f) => f.endsWith(".json"))) {
    const data = readJson(itemFile);
    const item = data?.["minecraft:item"];
    if (!item) continue;

    const id = item.description?.identifier;
    if (!id) {
      addError("items", `${rel(itemFile)} に description.identifier がありません。`);
      continue;
    }
    bpItemIds.add(id);

    const iconComp = item.components?.["minecraft:icon"];
    const iconKey =
      typeof iconComp === "string"
        ? iconComp
        : iconComp?.textures?.default ?? iconComp?.texture;
    if (!iconKey || !itemTexMap[iconKey]) {
      addError(
        "items",
        `${rel(itemFile)} (${id}) のアイコン "${iconKey}" が item_texture.json に未定義です。`
      );
    }

    const displayKey =
      item.components?.["minecraft:display_name"]?.value ?? `item.${id}.name`;
    if (!jaLang.has(displayKey)) {
      addError("lang", `ja_JP.lang に翻訳キー "${displayKey}" (${id}) がありません。`);
    }
    if (!enLang.has(displayKey)) {
      addError("lang", `en_US.lang に翻訳キー "${displayKey}" (${id}) がありません。`);
    }
  }

  for (const codeItemId of itemIdsInCode) {
    if (!bpItemIds.has(codeItemId)) {
      addError("items", `constants.ts の ITEM_IDS "${codeItemId}" に対応する BP item JSON がありません。`);
    }
  }
  for (const bpId of bpItemIds) {
    if (!itemIdsInCode.has(bpId)) {
      addWarn("items", `BP item "${bpId}" が constants.ts の ITEM_IDS に登録されていません。`);
    }
  }

  // RP モデル・アニメーション・レンダーコントローラ収集
  const definedGeometries = new Set();
  for (const geoFile of walkFiles(path.join(RP_SRC_DIR, "models"), (f) => f.endsWith(".json"))) {
    const data = readJson(geoFile);
    for (const geo of data?.["minecraft:geometry"] ?? []) {
      if (geo.description?.identifier) {
        definedGeometries.add(geo.description.identifier);
      }
    }
  }

  const definedAnimations = new Set();
  for (const animFile of walkFiles(
    path.join(RP_SRC_DIR, "animations"),
    (f) => f.endsWith(".json")
  )) {
    const data = readJson(animFile);
    for (const key of Object.keys(data?.animations ?? {})) {
      definedAnimations.add(key);
    }
  }

  const definedRenderControllers = new Set();
  for (const rcFile of walkFiles(
    path.join(RP_SRC_DIR, "render_controllers"),
    (f) => f.endsWith(".json")
  )) {
    const data = readJson(rcFile);
    for (const key of Object.keys(data?.render_controllers ?? {})) {
      definedRenderControllers.add(key);
    }
  }

  // BP entities と RP client_entity の突合
  const bpEntities = new Map();
  let playerEntityProps = new Set();

  for (const entFile of walkFiles(
    path.join(BP_SRC_DIR, "entities"),
    (f) => f.endsWith(".json")
  )) {
    const data = readJson(entFile);
    const ent = data?.["minecraft:entity"];
    const id = ent?.description?.identifier;
    if (!id) continue;

    if (id === "minecraft:player") {
      playerEntityProps = new Set(Object.keys(ent.description?.properties ?? {}));
      continue;
    }

    bpEntities.set(id, {
      file: entFile,
      isSpawnable: Boolean(ent.description?.is_spawnable),
    });

    // 全 wt:* ネイバー・ボスのステルス除外 & 味方誤射防止フィルタ検査（wt_decoy は除外）
    const comps = ent.components ?? {};
    const families = comps["minecraft:type_family"]?.family ?? [];
    if (families.includes("wt_decoy")) {
      continue;
    }
    if (!families.includes("neighbor")) {
      addError(
        "entity_ai",
        `${rel(entFile)} (${id}) の minecraft:type_family に "neighbor" が含まれていません。`
      );
    }
    const targetComp = comps["minecraft:behavior.nearest_attackable_target"];
    if (!targetComp || !JSON.stringify(targetComp).includes("wt_stealth")) {
      addError(
        "entity_ai",
        `${rel(entFile)} (${id}) の nearest_attackable_target に "wt_stealth" 除外フィルタがありません。`
      );
    }
    const hurtByComp = comps["minecraft:behavior.hurt_by_target"];
    if (!hurtByComp || !JSON.stringify(hurtByComp).includes("neighbor")) {
      addError(
        "entity_ai",
        `${rel(entFile)} (${id}) の hurt_by_target に "neighbor" 同士討ち防止フィルタがありません。`
      );
    }
  }

  for (const prop of entityPropsInCode) {
    if (!playerEntityProps.has(prop)) {
      addError(
        "player",
        `constants.ts の ENTITY_PROPERTIES "${prop}" が entities/player.json の properties に未定義です。`
      );
    }
  }

  for (const expectedEntityId of [...neighborIdsInCode, ...bossIdsInCode]) {
    if (!bpEntities.has(expectedEntityId)) {
      addError(
        "entities",
        `constants.ts のエンティティ "${expectedEntityId}" に対応する BP entity JSON がありません。`
      );
    }
  }

  const rpClientEntities = new Map();
  for (const rpEntFile of walkFiles(
    path.join(RP_SRC_DIR, "entity"),
    (f) => f.endsWith(".json")
  )) {
    const data = readJson(rpEntFile);
    const desc = data?.["minecraft:client_entity"]?.description;
    if (!desc?.identifier) continue;
    rpClientEntities.set(desc.identifier, { file: rpEntFile, desc });

    // テクスチャ・ジオメトリ・アニメ・レンダーコントローラ検査
    for (const texPath of Object.values(desc.textures ?? {})) {
      if (typeof texPath === "string" && !texturePngExists(texPath)) {
        addError("rp_entity", `${rel(rpEntFile)} のテクスチャが存在しません: ${texPath}.png`);
      }
    }
    for (const geoId of Object.values(desc.geometry ?? {})) {
      if (typeof geoId === "string" && geoId.startsWith("geometry.wt.") && !definedGeometries.has(geoId)) {
        addError("rp_entity", `${rel(rpEntFile)} のジオメトリ "${geoId}" が models/ に未定義です。`);
      }
    }
    for (const animId of Object.values(desc.animations ?? {})) {
      if (
        typeof animId === "string" &&
        animId.startsWith("animation.wt.") &&
        !definedAnimations.has(animId)
      ) {
        addError(
          "rp_entity",
          `${rel(rpEntFile)} のアニメーション "${animId}" が animations/ に未定義です。`
        );
      }
    }
    for (const rcEntry of desc.render_controllers ?? []) {
      const rcId = typeof rcEntry === "string" ? rcEntry : Object.keys(rcEntry)[0];
      if (rcId?.startsWith("controller.render.wt_") && !definedRenderControllers.has(rcId)) {
        addError(
          "rp_entity",
          `${rel(rpEntFile)} のレンダーコントローラ "${rcId}" が render_controllers/ に未定義です。`
        );
      }
      if (typeof rcEntry === "object" && rcEntry !== null) {
        const cond = Object.values(rcEntry)[0];
        if (typeof cond === "string") {
          const propMatches = cond.matchAll(/q(?:uery)?\.property\(['"]([^'"]+)['"]\)/g);
          for (const pm of propMatches) {
            if (desc.identifier === "minecraft:player" && !playerEntityProps.has(pm[1])) {
              addError(
                "player",
                `player.entity.json が参照する Entity Property "${pm[1]}" が BP player.json に未定義です。`
              );
            }
          }
        }
      }
    }
  }

  for (const [id, info] of bpEntities.entries()) {
    const rpEnt = rpClientEntities.get(id);
    if (!rpEnt) {
      addError("entities", `BP エンティティ "${id}" (${rel(info.file)}) に対応する RP client_entity がありません。`);
    }
    const nameKey = `entity.${id}.name`;
    if (!jaLang.has(nameKey)) addError("lang", `ja_JP.lang に "${nameKey}" がありません。`);
    if (!enLang.has(nameKey)) addError("lang", `en_US.lang に "${nameKey}" がありません。`);

    if (info.isSpawnable) {
      const eggKey = `item.spawn_egg.entity.${id}.name`;
      if (!jaLang.has(eggKey)) addError("lang", `ja_JP.lang に "${eggKey}" がありません。`);
      if (!enLang.has(eggKey)) addError("lang", `en_US.lang に "${eggKey}" がありません。`);
      if (rpEnt && !rpEnt.desc.spawn_egg) {
        addWarn("rp_entity", `${rel(rpEnt.file)} (${id}) は is_spawnable=true ですが spawn_egg 定義がありません。`);
      }
    }
  }

  // Attachables 検査
  for (const attFile of walkFiles(
    path.join(RP_SRC_DIR, "attachables"),
    (f) => f.endsWith(".json")
  )) {
    const data = readJson(attFile);
    const desc = data?.["minecraft:attachable"]?.description;
    if (!desc) continue;
    for (const texPath of Object.values(desc.textures ?? {})) {
      if (typeof texPath === "string" && !texturePngExists(texPath)) {
        addError("attachable", `${rel(attFile)} のテクスチャが存在しません: ${texPath}.png`);
      }
    }
    for (const geoId of Object.values(desc.geometry ?? {})) {
      if (typeof geoId === "string" && geoId.startsWith("geometry.wt.") && !definedGeometries.has(geoId)) {
        addError("attachable", `${rel(attFile)} のジオメトリ "${geoId}" が models/ に未定義です。`);
      }
    }
  }

  // Particles 検査
  const definedParticles = new Set();
  for (const pFile of walkFiles(
    path.join(RP_SRC_DIR, "particles"),
    (f) => f.endsWith(".json")
  )) {
    const data = readJson(pFile);
    const desc = data?.particle_effect?.description;
    if (!desc?.identifier) continue;
    definedParticles.add(desc.identifier);
    const tex = desc.basic_render_parameters?.texture;
    if (typeof tex === "string" && tex.startsWith("textures/particle/wt_") && !texturePngExists(tex)) {
      addError("particle", `${rel(pFile)} のパーティクルテクスチャが存在しません: ${tex}.png`);
    }
  }
  for (const pid of particleIdsInCode) {
    if (!definedParticles.has(pid)) {
      addError(
        "particle",
        `constants.ts の PARTICLE_IDS "${pid}" に対応する RP particle JSON がありません。`
      );
    }
  }

  // UI JSON 内および LoadoutMenu.ts 内のテクスチャ参照検査
  const uiSources = [
    ...walkFiles(path.join(RP_SRC_DIR, "ui"), (f) => f.endsWith(".json")),
    ...walkFiles(path.join(BP_SRC_DIR, "src", "ui"), (f) => f.endsWith(".ts")),
  ];
  for (const file of uiSources) {
    const raw = fs.readFileSync(file, "utf8");
    for (const m of raw.matchAll(/["'](textures\/(?:ui|items|entity|particle)\/[^"']+)["']/g)) {
      if (!texturePngExists(m[1])) {
        addError("ui_tex", `${rel(file)} が参照するテクスチャが存在しません: ${m[1]}.png`);
      }
    }
  }
}

/**
 * 3. TypeScript レイヤー依存関係・メモリリーク防止規約の検査
 */
function checkArchitectureBoundaries() {
  const srcRoot = path.join(BP_SRC_DIR, "src");
  const tsFiles = walkFiles(srcRoot, (f) => f.endsWith(".ts") && !f.endsWith(".d.ts"));

  for (const file of tsFiles) {
    const relFromSrc = path.relative(srcRoot, file).replace(/\\/g, "/");
    const layer = relFromSrc.includes("/") ? relFromSrc.split("/")[0] : "root";
    const raw = fs.readFileSync(file, "utf8");

    const importMatches = raw.matchAll(/from\s+["'](\.[^"']+)["']/g);
    for (const m of importMatches) {
      const resolved = path.resolve(path.dirname(file), m[1]);
      const targetRel = path.relative(srcRoot, resolved).replace(/\\/g, "/");
      const targetLayer = targetRel.includes("/") ? targetRel.split("/")[0] : "root";

      // 基盤層 (config, utils) は他層への依存禁止
      if (
        (layer === "config" || layer === "utils") &&
        targetLayer !== layer &&
        !(layer === "config" && targetLayer === "utils")
      ) {
        addError(
          "arch",
          `基盤層違反: ${relFromSrc} が上位層 (${targetRel}) を import しています。`
        );
      }

      // コア層 (core) は simulation / triggers / stage / ui / input への上位依存禁止
      if (
        layer === "core" &&
        ["simulation", "triggers", "stage", "ui", "input"].includes(targetLayer)
      ) {
        addError(
          "arch",
          `コア層違反: ${relFromSrc} が上位層 (${targetRel}) を import しています。`
        );
      }

      // main.ts への逆依存禁止
      if (targetRel === "main" || targetRel === "main.ts") {
        addError("arch", `逆依存違反: ${relFromSrc} が最上位 main.ts を import しています。`);
      }

      // ui / input 層への下位層からの依存禁止（main.ts のみ許可）
      if (
        (targetLayer === "ui" || targetLayer === "input") &&
        layer !== "root" &&
        layer !== targetLayer
      ) {
        addError(
          "arch",
          `レイヤー違反: ${relFromSrc} が上位層 (${targetRel}) を import しています。`
        );
      }

      // 機能層 (triggers) からシミュレーション層 (simulation) への依存禁止（循環参照防止）
      if (layer === "triggers" && targetLayer === "simulation") {
        addError(
          "arch",
          `循環依存違反: ${relFromSrc} が同位/上位層 (${targetRel}) を import しています（core/ コールバック注入を使用してください）。`
        );
      }

      // ステージ管理層 (stage) から simulation / triggers への逆依存禁止
      if (layer === "stage" && ["simulation", "triggers"].includes(targetLayer)) {
        addError(
          "arch",
          `ステージ層違反: ${relFromSrc} が上位層 (${targetRel}) を import しています。`
        );
      }
    }

    // triggers/ 配下で状態 (new Map / new Set) を持つクラスは clearPlayer を実装すべき
    if (
      layer === "triggers" &&
      (/new\s+Map\b/.test(raw) || /new\s+Set\b/.test(raw)) &&
      !/clearPlayer\s*\(/.test(raw)
    ) {
      addError(
        "lifecycle",
        `${relFromSrc} は Map/Set 状態を保持していますが clearPlayer(playerId) が未実装です（playerLeave 時のメモリリーク原因）。`
      );
    }
  }
}

/**
 * 4. オプション: ローカル Minecraft Bedrock の最新 ContentLog エラー検査 (--content-log)
 */
function checkLatestContentLog() {
  loadEnvFiles();
  const appData = process.env.APPDATA ?? "";
  const localAppData = process.env.LOCALAPPDATA ?? "";
  const candidateLogDirs = [
    path.join(appData, "Minecraft Bedrock", "logs"),
    path.join(appData, "Minecraft Bedrock Preview", "logs"),
    path.join(
      localAppData,
      "Packages",
      "Microsoft.MinecraftUWP_8wekyb3d8bbwe",
      "LocalState",
      "logs"
    ),
  ];

  let logFiles = [];
  for (const dir of candidateLogDirs) {
    if (fs.existsSync(dir)) {
      const found = walkFiles(dir, (f) => /ContentLog/i.test(path.basename(f)) && f.endsWith(".txt"));
      logFiles.push(...found);
    }
  }

  if (logFiles.length === 0) {
    console.log("[validate] ContentLog ファイルは検出されませんでした（スキップ）。");
    return;
  }

  logFiles.sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
  const latestLog = logFiles[0];
  const content = fs.readFileSync(latestLog, "utf8");
  const errorLines = content
    .split(/\r?\n/)
    .filter((line) => /\[(Scripting|Json|Molang|Item|Entity)\]\[error\]/i.test(line));

  console.log(`[validate] 最新 ContentLog 検査: ${latestLog}`);
  if (errorLines.length > 0) {
    for (const line of errorLines.slice(0, 15)) {
      addError("content_log", line.trim());
    }
  }
}

checkManifestsAndJsonSyntax();
checkPackCrossReferences();
checkArchitectureBoundaries();

if (process.argv.includes("--content-log")) {
  checkLatestContentLog();
}

for (const w of warnings) {
  console.warn(w);
}

if (errors.length > 0) {
  console.error(`\n[validate] 検証失敗: ${errors.length} 件のエラーが見つかりました。`);
  for (const e of errors) {
    console.error(`  ${e}`);
  }
  process.exit(1);
}

console.log(
  `[validate] OK — BP/RP JSON構文・識別子・テクスチャ・翻訳・レイヤー境界すべて正常 (${warnings.length} warnings)`
);
