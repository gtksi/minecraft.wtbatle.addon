import assert from "node:assert/strict";
import path from "node:path";
import * as esbuild from "esbuild";
import { BP_SRC_DIR } from "./paths.mjs";

/**
 * TypeScript の純粋モジュールをインメモリで ESM バンドルして動的 import する
 * @param {string} relFromSrc
 */
async function loadPureModule(relFromSrc) {
  const entry = path.join(BP_SRC_DIR, "src", relFromSrc);
  const result = await esbuild.build({
    entryPoints: [entry],
    bundle: true,
    write: false,
    format: "esm",
    platform: "neutral",
    target: "es2022",
    external: ["@minecraft/server", "@minecraft/server-ui"],
  });

  const code = result.outputFiles[0].text;
  const dataUrl = `data:text/javascript;base64,${Buffer.from(code, "utf8").toString("base64")}`;
  return import(dataUrl);
}

function approxEqual(actual, expected, eps = 1e-6) {
  assert.ok(
    Math.abs(actual - expected) <= eps,
    `Expected ${actual} to be within ${eps} of ${expected}`
  );
}

async function runTests() {
  let passed = 0;

  // 1. VectorMath 単体テスト
  const { VectorMath } = await loadPureModule("utils/VectorMath.ts");

  {
    const a = { x: 3, y: 0, z: 4 };
    approxEqual(VectorMath.length(a), 5);
    const n = VectorMath.normalize(a);
    approxEqual(n.x, 0.6);
    approxEqual(n.z, 0.8);
    assert.deepEqual(VectorMath.normalize({ x: 0, y: 0, z: 0 }), { x: 0, y: 0, z: 0 });
    passed++;
  }

  {
    // 真上・真下視線時のジンバルロック回避テスト
    const basisStraightUp = VectorMath.buildBasis({ x: 0, y: 1, z: 0 });
    approxEqual(VectorMath.length(basisStraightUp.forward), 1);
    approxEqual(VectorMath.length(basisStraightUp.right), 1);
    approxEqual(VectorMath.length(basisStraightUp.up), 1);
    approxEqual(VectorMath.dot(basisStraightUp.forward, basisStraightUp.right), 0);
    passed++;
  }

  {
    // ローカル→ワールド座標変換テスト (+Z視線時: right=(-1,0,0), up=(0,1,0), forward=(0,0,1))
    const basis = VectorMath.buildBasis({ x: 0, y: 0, z: 1 });
    const worldPt = VectorMath.localToWorld({ x: 10, y: 64, z: 20 }, basis, {
      x: 2,
      y: 3,
      z: 5,
    });
    approxEqual(worldPt.x, 8);
    approxEqual(worldPt.y, 67);
    approxEqual(worldPt.z, 25);
    passed++;
  }

  {
    // 3次ベジェ曲線境界値・中点テスト
    const p0 = { x: 0, y: 0, z: 0 };
    const p1 = { x: 0, y: 4, z: 5 };
    const p2 = { x: 0, y: 4, z: 15 };
    const p3 = { x: 0, y: 0, z: 20 };
    assert.deepEqual(VectorMath.cubicBezier(p0, p1, p2, p3, 0), p0);
    assert.deepEqual(VectorMath.cubicBezier(p0, p1, p2, p3, 1), p3);
    const mid = VectorMath.cubicBezier(p0, p1, p2, p3, 0.5);
    approxEqual(mid.y, 3);
    approxEqual(mid.z, 10);
    passed++;
  }

  {
    // 相対方位ラベル（オペレーター戦術ナビ用）4方向テスト
    const origin = { x: 0, y: 64, z: 0 };
    const viewZ = { x: 0, y: 0, z: 1 };
    assert.equal(VectorMath.getRelativeDirectionLabel(origin, viewZ, { x: 0, y: 64, z: 10 }), "前方");
    assert.equal(VectorMath.getRelativeDirectionLabel(origin, viewZ, { x: 0, y: 64, z: -10 }), "後方");
    assert.equal(VectorMath.getRelativeDirectionLabel(origin, viewZ, { x: -10, y: 64, z: 0 }), "右方");
    assert.equal(VectorMath.getRelativeDirectionLabel(origin, viewZ, { x: 10, y: 64, z: 0 }), "左方");
    passed++;
  }

  // 2. ViperPresets 整合性テスト
  const { VIPER_PRESETS, getViperPreset } = await loadPureModule("triggers/ViperPresets.ts");
  {
    assert.ok(VIPER_PRESETS.length >= 4, "VIPER_PRESETS should have at least 4 trajectories");
    for (let i = 0; i < VIPER_PRESETS.length; i++) {
      const p = getViperPreset(i);
      assert.ok(p.id && p.name && p.shortLabel, `Preset ${i} metadata missing`);
      assert.ok(p.p3.z > 0, `Preset ${p.id} target p3.z should move forward`);
    }
    passed++;
  }

  // 3. constants.ts バランス値・カタログ整合性テスト
  const constants = await loadPureModule("config/constants.ts");
  {
    const {
      TRION_CONFIG,
      COMBAT_CONFIG,
      UTILITY_ENTITY_IDS,
      TRIGGER_BALANCE,
      TRIGGER_CATALOG,
      LOADOUT_PRESETS,
      NEIGHBOR_CONFIG,
      NEIGHBOR_IDS,
      BOSS_CONFIG,
      SIM_DIFFICULTIES,
    } = constants;

    assert.ok(TRION_CONFIG.BAILOUT_THRESHOLD > 0);
    assert.ok(TRION_CONFIG.BAILOUT_THRESHOLD < TRION_CONFIG.MIN_MAX);
    assert.equal(UTILITY_ENTITY_IDS.DECOY_TARGET, "wt:decoy_target");
    assert.ok(COMBAT_CONFIG.STARMAKER_ARMOR_REDUCTION > 0);
    assert.ok(COMBAT_CONFIG.STARMAKER_DAMAGE_MULTIPLIER > 1);
    assert.ok(COMBAT_CONFIG.ARMOR_SHRED_MAX >= 6);
    assert.ok(COMBAT_CONFIG.CHAMELEON_AMBUSH_DAMAGE_MULTIPLIER > 1);
    assert.ok(TRIGGER_BALANCE.KOGETSU_SENKU.armorPen > 0);
    assert.ok(TRIGGER_BALANCE.KOGETSU_SENKU.armorShred > 0);
    assert.ok(TRIGGER_BALANCE.SCORPION.moleClawArmorPen > 0);
    assert.ok(TRIGGER_BALANCE.SCORPION.moleClawArmorShred > 0);
    assert.ok(TRIGGER_BALANCE.RAYGUST.thrusterArmorPen > 0);
    assert.ok(TRIGGER_BALANCE.RAYGUST.thrusterArmorShred > 0);
    assert.ok(TRIGGER_BALANCE.DUMMY_BEACON.decoyAttractRange >= 16);

    // ラービットの装甲閾値に対して、旋空弧月またはアイビス等で突破手段が必ず存在することを確認
    const rabitArmor = NEIGHBOR_CONFIG.ARMOR_THRESHOLD[NEIGHBOR_IDS.RABIT];
    const idraArmor = NEIGHBOR_CONFIG.ARMOR_THRESHOLD[NEIGHBOR_IDS.IDRA];
    const bamsterArmor = NEIGHBOR_CONFIG.ARMOR_THRESHOLD[NEIGHBOR_IDS.BAMSTER];
    const ilgarArmor = NEIGHBOR_CONFIG.ARMOR_THRESHOLD[NEIGHBOR_IDS.ILGAR];
    const banderArmor = NEIGHBOR_CONFIG.ARMOR_THRESHOLD[NEIGHBOR_IDS.BANDER];
    assert.ok(TRIGGER_BALANCE.ASTEROID.damage >= idraArmor);
    assert.ok(TRIGGER_BALANCE.METEORA.blastDamage >= idraArmor);
    assert.ok(TRIGGER_BALANCE.SCORPION.slashDamage >= idraArmor);
    assert.ok(
      ilgarArmor > bamsterArmor && ilgarArmor < rabitArmor,
      `イルガーの装甲閾値 (${ilgarArmor}) はバムスター (${bamsterArmor}) とラービット (${rabitArmor}) の中間である必要があります`
    );
    assert.ok(banderArmor > ilgarArmor && banderArmor < rabitArmor);
    assert.ok(TRIGGER_BALANCE.KOGETSU_SENKU.damage >= banderArmor);
    assert.ok(TRIGGER_BALANCE.SCORPION.moleClawDamage >= banderArmor);
    assert.ok(TRIGGER_BALANCE.EGRET.damage >= banderArmor);
    assert.ok(TRIGGER_BALANCE.RAYGUST.thrusterDamage >= banderArmor);

    const maxSingleHit = Math.max(
      TRIGGER_BALANCE.IBIS.damage,
      TRIGGER_BALANCE.KOGETSU_SENKU.damage,
      TRIGGER_BALANCE.EGRET.damage
    );
    assert.ok(
      maxSingleHit >= rabitArmor,
      `ラービット装甲閾値 (${rabitArmor}) を突破可能なトリガーが最低1つ必要です (最大単発=${maxSingleHit})`
    );

    const seenIds = new Set();
    for (const entry of TRIGGER_CATALOG) {
      assert.ok(!seenIds.has(entry.id), `Duplicate TRIGGER_CATALOG id: ${entry.id}`);
      seenIds.add(entry.id);
      assert.ok(entry.slot === "main" || entry.slot === "sub");
    }

    // アイビス対シールド貫通補正が通常のシールド軽減消費を上回ることを確認
    assert.ok(TRIGGER_BALANCE.IBIS.shieldPierceBonus > 1);
    const normalShieldDrain = Math.round(
      TRIGGER_BALANCE.IBIS.damage * TRIGGER_BALANCE.SHIELD.blockDamageMultiplier
    );
    const ibisShieldDrain = Math.round(
      TRIGGER_BALANCE.IBIS.damage *
        TRIGGER_BALANCE.SHIELD.blockDamageMultiplier *
        TRIGGER_BALANCE.IBIS.shieldPierceBonus
    );
    assert.ok(ibisShieldDrain > normalShieldDrain);

    // スコーピオンの軽量機動力（低消費・モールクロー高威力）不変条件を確認
    assert.ok(
      TRIGGER_BALANCE.SCORPION.slashCost < TRIGGER_BALANCE.KOGETSU_SENKU.trionCost,
      "スコーピオンの通常斬撃は旋空弧月より低コストである必要があります"
    );
    assert.ok(
      TRIGGER_BALANCE.SCORPION.moleClawDamage > TRIGGER_BALANCE.SCORPION.slashDamage,
      "モールクローの威力は通常斬撃より高く設定してください"
    );

    // メテオラ炸裂弾の範囲・対バムスター貫通・シールド削り補正を確認
    assert.ok(TRIGGER_BALANCE.METEORA.blastRadius > 0);
    assert.ok(TRIGGER_BALANCE.METEORA.blastDamage >= bamsterArmor);
    assert.ok(TRIGGER_BALANCE.METEORA.shieldBlastMultiplier > 1);

    // ライトニングの高速連射＆長射程特性を確認
    assert.ok(TRIGGER_BALANCE.LIGHTNING.cooldownTicks < TRIGGER_BALANCE.EGRET.cooldownTicks);
    assert.ok(TRIGGER_BALANCE.LIGHTNING.range > TRIGGER_BALANCE.EGRET.range);

    // カメレオン（完全透明化）の維持消費がバッグワームより重いことを確認
    assert.ok(TRIGGER_BALANCE.CHAMELEON.drainPerSecond > TRIGGER_BALANCE.BAGWORM.drainPerSecond);

    // カタログ上の MAIN / SUB スロット候補が初期ロードアウトを満たすことを確認
    const mainSet = new Set(TRIGGER_CATALOG.filter((t) => t.slot === "main").map((t) => t.id));
    const subSet = new Set(TRIGGER_CATALOG.filter((t) => t.slot === "sub").map((t) => t.id));
    assert.ok(mainSet.size >= 4 && subSet.size >= 3);

    // 部隊別ロードアウトプリセットが有効な MAIN(4) / SUB(3) の組み合わせであることを確認
    assert.ok(LOADOUT_PRESETS.length >= 4);
    for (const preset of LOADOUT_PRESETS) {
      assert.equal(preset.mainTriggers.length, 4);
      assert.equal(preset.subTriggers.length, 3);
      for (const id of preset.mainTriggers) {
        assert.ok(mainSet.has(id), `Invalid main trigger in preset ${preset.id}: ${id}`);
      }
      for (const id of preset.subTriggers) {
        assert.ok(subSet.has(id), `Invalid sub trigger in preset ${preset.id}: ${id}`);
      }
    }

    // エスクードの隔壁持続時間と1人あたりの最大数を確認
    assert.ok(TRIGGER_BALANCE.ESCUDO.durationTicks > 0);
    assert.ok(TRIGGER_BALANCE.ESCUDO.maxWallsPerPlayer >= 1);

    // スタアメーカーのマーキング持続時間・消費コストの整合性を確認
    assert.ok(TRIGGER_BALANCE.STARMAKER.markDurationTicks > 0);
    assert.ok(TRIGGER_BALANCE.STARMAKER.speed > 0);

    // スパイダーのアンカー最大数・拘束判定距離・持続時間の整合性を確認
    assert.ok(TRIGGER_BALANCE.SPIDER.maxAnchorsPerPlayer >= 2);
    assert.ok(TRIGGER_BALANCE.SPIDER.durationTicks > 0);
    assert.ok(TRIGGER_BALANCE.SPIDER.triggerRadius > 0);

    // レッドバレットの重り付与持続時間・威力設定の整合性を確認
    assert.ok(TRIGGER_BALANCE.LEAD_BULLET.weightDurationTicks > 0);
    assert.ok(TRIGGER_BALANCE.LEAD_BULLET.slownessAmplifier >= 1);

    // ダミービーコンの持続時間・最大設置数の整合性を確認
    assert.ok(TRIGGER_BALANCE.DUMMY_BEACON.durationTicks > 0);
    assert.ok(TRIGGER_BALANCE.DUMMY_BEACON.maxBeaconsPerPlayer >= 1);

    // 難易度別ウェーブ編成の妥当性と敵数の単調増加を確認
    const validNeighborIds = new Set(Object.values(NEIGHBOR_IDS));
    const totalCount = (diffId) => {
      const def = SIM_DIFFICULTIES[diffId];
      assert.equal(def.waves.length, 5);
      let count = 0;
      for (const wave of def.waves) {
        assert.ok(wave.length > 0);
        for (const id of wave) {
          assert.ok(validNeighborIds.has(id), `Invalid neighbor id in ${diffId}: ${id}`);
        }
        count += wave.length;
      }
      return count;
    };
    assert.ok(totalCount("b_rank") <= totalCount("a_rank"));
    assert.ok(SIM_DIFFICULTIES.invasion.hasBossIntrusion);
    assert.ok(BOSS_CONFIG.ORGANON_SHIELD_COST_MULTIPLIER > 1);
    assert.equal(NEIGHBOR_CONFIG.ILGAR.selfDestructHpRatio, 0.25);
    assert.equal(NEIGHBOR_CONFIG.ILGAR.selfDestructSeconds, 5);
    assert.equal(NEIGHBOR_CONFIG.ILGAR.selfDestructProximityRadius, 3.5);
    passed++;
  }

  // 4. BattleRank 純粋評価ロジックテスト
  const { evaluateBattle } = await loadPureModule("utils/BattleRank.ts");
  {
    const elite = evaluateBattle({
      mode: "neighbor_sim",
      missionLabel: "ネイバー侵攻シミュレーション",
      cleared: true,
      elapsedSeconds: 45,
      kills: 8,
      trionSpent: 300,
      bailouts: 0,
    });
    assert.equal(elite.grade, "S");
    assert.ok(elite.score >= 900);

    // ベイルアウト発生時は高スコアでも S ランク不可
    const bailed = evaluateBattle({
      mode: "boss",
      missionLabel: "ヴィザ（オルガノン）",
      cleared: true,
      elapsedSeconds: 30,
      kills: 2,
      trionSpent: 200,
      bailouts: 1,
    });
    assert.notEqual(bailed.grade, "S");

    // 失敗時は常に C ランクかつスコア 0 下限クランプ
    const failed = evaluateBattle({
      mode: "neighbor_sim",
      missionLabel: "防衛拠点シミュレーション",
      cleared: false,
      elapsedSeconds: 180,
      kills: 0,
      trionSpent: 4000,
      bailouts: 4,
    });
    assert.equal(failed.grade, "C");
    assert.equal(failed.score, 0);

    // 難易度スコア倍率（A級防衛 1.2x / 大規模侵攻 1.5x）の適用と失敗時非適用を確認
    const baseClear = evaluateBattle({
      mode: "neighbor_sim",
      missionLabel: "Test",
      cleared: true,
      elapsedSeconds: 80,
      kills: 6,
      trionSpent: 600,
      bailouts: 0,
      scoreMultiplier: 1.0,
    });
    const hardClear = evaluateBattle({
      mode: "neighbor_sim",
      missionLabel: "Test",
      cleared: true,
      elapsedSeconds: 80,
      kills: 6,
      trionSpent: 600,
      bailouts: 0,
      scoreMultiplier: 1.5,
    });
    assert.equal(hardClear.score, Math.round(baseClear.score * 1.5));

    const hardFail = evaluateBattle({
      mode: "neighbor_sim",
      missionLabel: "Test",
      cleared: false,
      elapsedSeconds: 80,
      kills: 2,
      trionSpent: 600,
      bailouts: 1,
      scoreMultiplier: 1.5,
    });
    assert.equal(hardFail.grade, "C");
    passed++;
  }

  // 5. RankWarRules 純粋集計ロジックテスト
  const { computeRankWarStandings, computeTeamStandings } = await loadPureModule(
    "utils/RankWarRules.ts"
  );
  {
    const sample = [
      { playerId: "a", name: "Yuma", team: "RED", kills: 2, alive: false },
      { playerId: "b", name: "Osamu", team: "RED", kills: 0, alive: true },
      { playerId: "c", name: "Ninomiya", team: "BLUE", kills: 3, alive: true },
    ];
    const solo = computeRankWarStandings(sample);
    assert.equal(solo[0].name, "Ninomiya");
    assert.equal(solo[0].points, 5); // 3 kills + 2 survival
    assert.equal(solo[1].points, 2); // Yuma (2 kills) tied with Osamu (2 survival), higher kills wins
    assert.equal(solo[1].name, "Yuma");

    const teams = computeTeamStandings(sample);
    assert.equal(teams[0].team, "BLUE");
    assert.equal(teams[0].points, 5); // 3 kills + 2 survival
    assert.equal(teams[1].team, "RED");
    assert.equal(teams[1].points, 4); // 2 kills + 2 survival
    passed++;
  }

  // 6. CompositeBullet 合成弾レシピ解決テスト
  const { resolveCompositeKind } = await loadPureModule("utils/CompositeBullet.ts");
  {
    const ids = {
      meteora: "wt:meteora",
      viper: "wt:viper",
      hound: "wt:hound",
      asteroid: "wt:asteroid",
    };
    assert.equal(
      resolveCompositeKind("wt:meteora", ["wt:meteora", "wt:viper"], ["wt:shield"], ids),
      "tomahawk"
    );
    assert.equal(
      resolveCompositeKind("wt:meteora", ["wt:meteora", "wt:hound"], ["wt:shield"], ids),
      "salamander"
    );
    assert.equal(
      resolveCompositeKind("wt:asteroid", ["wt:asteroid", "wt:hound"], ["wt:shield"], ids),
      "gimlet"
    );
    assert.equal(
      resolveCompositeKind("wt:asteroid", ["wt:asteroid", "wt:asteroid"], ["wt:shield"], ids),
      "gimlet"
    );
    assert.equal(
      resolveCompositeKind("wt:meteora", ["wt:meteora", "wt:kogetsu"], ["wt:shield"], ids),
      null
    );
    assert.equal(
      resolveCompositeKind("wt:asteroid", ["wt:asteroid", "wt:kogetsu"], ["wt:shield"], ids),
      null
    );
    // 合成弾フルシューター型プリセット（メテオラ+バイパー+アステロイド+ハウンド）で全3種が発動可能
    const fullPreset = constants.LOADOUT_PRESETS.find(
      (p) => p.id === "composite_shooter"
    );
    assert.ok(fullPreset);
    assert.equal(
      resolveCompositeKind("wt:meteora", fullPreset.mainTriggers, fullPreset.subTriggers, ids),
      "tomahawk"
    );
    assert.equal(
      resolveCompositeKind("wt:hound", fullPreset.mainTriggers, fullPreset.subTriggers, ids),
      "salamander"
    );
    assert.equal(
      resolveCompositeKind("wt:asteroid", fullPreset.mainTriggers, fullPreset.subTriggers, ids),
      "gimlet"
    );
    // 全戦術プリセットのトリガーID整合性を検証（6種以上）
    assert.ok(constants.LOADOUT_PRESETS.length >= 6);
    const catalogIds = new Set(constants.TRIGGER_CATALOG.map((t) => t.id));
    for (const preset of constants.LOADOUT_PRESETS) {
      assert.equal(preset.mainTriggers.length, 4);
      assert.equal(preset.subTriggers.length, 3);
      for (const tid of [...preset.mainTriggers, ...preset.subTriggers]) {
        assert.ok(catalogIds.has(tid), `Unknown trigger in preset ${preset.id}: ${tid}`);
      }
    }
    passed++;
  }

  // 7. CombatMath 装甲貫通・デバフ・奇襲・スケーリング計算テスト
  const {
    resolveCombatCalculation,
    computeExplosionIncomingOrigin,
    computeShieldAlignment,
  } = await loadPureModule("utils/CombatMath.ts");
  {
    const rabitArmor = constants.NEIGHBOR_CONFIG.ARMOR_THRESHOLD[constants.NEIGHBOR_IDS.RABIT];
    assert.equal(rabitArmor, 15);

    // アイビス(36)・ギムレット(16)はデバフなしでラービット(15)を単発貫通
    const ibisHit = resolveCombatCalculation({
      rawDamage: constants.TRIGGER_BALANCE.IBIS.damage,
      baseArmor: rabitArmor,
      isMarked: false,
      activeShred: 0,
      hasAmbush: false,
    });
    assert.equal(ibisHit.penetrated, true);
    assert.equal(ibisHit.finalDamage, 36);

    const gimletHit = resolveCombatCalculation({
      rawDamage: constants.TRIGGER_BALANCE.COMPOSITE.gimlet.damage,
      baseArmor: rabitArmor,
      isMarked: false,
      activeShred: 0,
      hasAmbush: false,
    });
    assert.equal(gimletHit.penetrated, true);

    // 近接3技は貫通補正込みでラービット(15)を単発貫通＆装甲削り2蓄積
    const senkuHit = resolveCombatCalculation({
      rawDamage: constants.TRIGGER_BALANCE.KOGETSU_SENKU.damage,
      armorPen: constants.TRIGGER_BALANCE.KOGETSU_SENKU.armorPen,
      armorShred: constants.TRIGGER_BALANCE.KOGETSU_SENKU.armorShred,
      baseArmor: rabitArmor,
      isMarked: false,
      activeShred: 0,
      hasAmbush: false,
    });
    assert.equal(senkuHit.penetrated, true);
    assert.equal(senkuHit.penetrationPower, 16);
    assert.equal(senkuHit.nextShredAmount, 2);

    const moleHit = resolveCombatCalculation({
      rawDamage: constants.TRIGGER_BALANCE.SCORPION.moleClawDamage,
      armorPen: constants.TRIGGER_BALANCE.SCORPION.moleClawArmorPen,
      armorShred: constants.TRIGGER_BALANCE.SCORPION.moleClawArmorShred,
      baseArmor: rabitArmor,
      isMarked: false,
      activeShred: 0,
      hasAmbush: false,
    });
    assert.equal(moleHit.penetrated, true);
    assert.equal(moleHit.penetrationPower, 16);

    const thrusterHit = resolveCombatCalculation({
      rawDamage: constants.TRIGGER_BALANCE.RAYGUST.thrusterDamage,
      armorPen: constants.TRIGGER_BALANCE.RAYGUST.thrusterArmorPen,
      armorShred: constants.TRIGGER_BALANCE.RAYGUST.thrusterArmorShred,
      baseArmor: rabitArmor,
      isMarked: false,
      activeShred: 0,
      hasAmbush: false,
    });
    assert.equal(thrusterHit.penetrated, true);
    assert.equal(thrusterHit.penetrationPower, 17);

    // スタアメーカー単体(-5): 実効装甲10、イーグレット(16)貫通・アステロイド(4)弾かれ
    const egretMarked = resolveCombatCalculation({
      rawDamage: constants.TRIGGER_BALANCE.EGRET.damage,
      baseArmor: rabitArmor,
      isMarked: true,
      activeShred: 0,
      hasAmbush: false,
    });
    assert.equal(egretMarked.effectiveArmor, 10);
    assert.equal(egretMarked.penetrated, true);
    assert.equal(egretMarked.finalDamage, 20); // round(16 * 1.25)

    const asteroidMarkedOnly = resolveCombatCalculation({
      rawDamage: constants.TRIGGER_BALANCE.ASTEROID.damage,
      baseArmor: rabitArmor,
      isMarked: true,
      activeShred: 0,
      hasAmbush: false,
    });
    assert.equal(asteroidMarkedOnly.penetrated, false);

    // スタアメーカー(-5) + 装甲削り最大(-6) = 実効装甲4 → アステロイド(4)貫通
    const asteroidFullDebuff = resolveCombatCalculation({
      rawDamage: constants.TRIGGER_BALANCE.ASTEROID.damage,
      baseArmor: rabitArmor,
      isMarked: true,
      activeShred: 6,
      hasAmbush: false,
    });
    assert.equal(asteroidFullDebuff.effectiveArmor, 4);
    assert.equal(asteroidFullDebuff.penetrated, true);
    assert.equal(asteroidFullDebuff.finalDamage, 5); // round(4 * 1.25)

    // 弾かれても近接技なら装甲削りが半減蓄積し、最大6でクランプ
    const deflectedShred = resolveCombatCalculation({
      rawDamage: 5,
      armorPen: 0,
      armorShred: 2,
      baseArmor: rabitArmor,
      isMarked: false,
      activeShred: 5,
      hasAmbush: false,
    });
    assert.equal(deflectedShred.penetrated, false);
    assert.equal(deflectedShred.shredAdded, 1);
    assert.equal(deflectedShred.nextShredAmount, 6);

    // カメレオン奇襲ボーナス: 威力1.4倍 & 貫通+5
    const ambushScorpion = resolveCombatCalculation({
      rawDamage: constants.TRIGGER_BALANCE.SCORPION.moleClawDamage,
      armorPen: constants.TRIGGER_BALANCE.SCORPION.moleClawArmorPen,
      baseArmor: rabitArmor,
      isMarked: false,
      activeShred: 0,
      hasAmbush: true,
    });
    assert.equal(ambushScorpion.ambushApplied, true);
    assert.equal(ambushScorpion.penetrationPower, 21);
    assert.equal(ambushScorpion.finalDamage, 15); // round(11 * 1.4)

    // レッドバレット(ignoreArmor)は装甲15でも貫通
    const leadHit = resolveCombatCalculation({
      rawDamage: constants.TRIGGER_BALANCE.LEAD_BULLET.damage,
      baseArmor: rabitArmor,
      ignoreArmor: true,
      isMarked: false,
      activeShred: 0,
      hasAmbush: false,
    });
    assert.equal(leadHit.penetrated, true);
    assert.equal(leadHit.finalDamage, 2);

    // enemyDamageMultiplier は貫通判定「後」の最終ダメージへ適用されること
    const scaledIbis = resolveCombatCalculation({
      rawDamage: constants.TRIGGER_BALANCE.IBIS.damage,
      baseArmor: rabitArmor,
      isMarked: false,
      activeShred: 0,
      hasAmbush: false,
      enemyDamageMultiplier: 1 / 1.85,
    });
    assert.equal(scaledIbis.penetrated, true);
    assert.equal(scaledIbis.finalDamage, 19); // round(36 / 1.85)

    // メテオラ正面直撃時は頭上ベクトル (dot≈0) に化けず弾道逆方向から飛来元を算出する
    const directOrigin = computeExplosionIncomingOrigin(
      { x: 0, y: 71, z: 0 },
      { x: 0, y: 70, z: 0 },
      { x: 0, y: 0, z: 1.0 },
      true
    );
    const torso = { x: 0, y: 71, z: 0 };
    assert.ok(
      computeShieldAlignment({ x: 0, y: 0, z: -1 }, torso, directOrigin) >=
        constants.TRIGGER_BALANCE.SHIELD.blockCosThreshold
    );
    assert.ok(
      computeShieldAlignment({ x: 0, y: 0, z: 1 }, torso, directOrigin) <
        constants.TRIGGER_BALANCE.SHIELD.blockCosThreshold
    );
    // 背後での爆風は正面シールドを貫通する
    const backSplashOrigin = computeExplosionIncomingOrigin(
      { x: 0, y: 70.5, z: 2.0 },
      { x: 0, y: 70, z: 0 },
      { x: 0, y: 0, z: 1.0 },
      false
    );
    assert.ok(
      computeShieldAlignment({ x: 0, y: 0, z: -1 }, torso, backSplashOrigin) <
        constants.TRIGGER_BALANCE.SHIELD.blockCosThreshold
    );
    passed++;
  }

  // 8. WaveScaling 3軸非線形スケーリング・再出撃敗北判定テスト
  const {
    getScalingProfile,
    expandWaveComposition,
    getKillTrionReward,
    shouldFailOnWipe,
    resolveEnemyHpMultiplier,
  } = await loadPureModule("utils/WaveScaling.ts");
  {
    const profiles = constants.PVE_SCALING_CONFIG.PROFILES;
    const scalableTypes = constants.PVE_SCALING_CONFIG.SCALABLE_MOB_TYPES;
    const rewardTable = constants.PVE_SCALING_CONFIG.KILL_TRION_REWARD;

    assert.deepEqual(getScalingProfile(0, profiles), {
      mobCountMult: 1.0,
      enemyHpMult: 1.0,
      skillRateMult: 1.0,
      initialStock: 2,
      respawnSec: 10,
    });
    assert.equal(getScalingProfile(1, profiles).initialStock, 2);
    assert.equal(getScalingProfile(2, profiles).enemyHpMult, 1.4);
    assert.equal(getScalingProfile(3, profiles).enemyHpMult, 1.85);
    assert.equal(getScalingProfile(5, profiles).initialStock, 4); // 3人上限へクランプ

    // 雑魚のみ増量し、精鋭（ラービット・バムスター）は据え置く
    const wave4Base = [
      constants.NEIGHBOR_IDS.RABIT,
      constants.NEIGHBOR_IDS.BAMSTER,
      constants.NEIGHBOR_IDS.MARMOD,
      constants.NEIGHBOR_IDS.MARMOD,
    ];
    const wave4Coop2 = expandWaveComposition(wave4Base, 1.4, scalableTypes);
    assert.equal(
      wave4Coop2.filter((id) => id === constants.NEIGHBOR_IDS.RABIT).length,
      1
    );
    assert.equal(
      wave4Coop2.filter((id) => id === constants.NEIGHBOR_IDS.BAMSTER).length,
      1
    );
    assert.equal(
      wave4Coop2.filter((id) => id === constants.NEIGHBOR_IDS.MARMOD).length,
      3 // round(2 * 1.4) = 3
    );

    const wave4Coop3 = expandWaveComposition(wave4Base, 1.8, scalableTypes);
    assert.equal(
      wave4Coop3.filter((id) => id === constants.NEIGHBOR_IDS.MARMOD).length,
      4 // round(2 * 1.8) = 4
    );

    assert.equal(getKillTrionReward(constants.NEIGHBOR_IDS.MARMOD, rewardTable), 10);
    assert.equal(getKillTrionReward(constants.NEIGHBOR_IDS.BAMSTER, rewardTable), 25);
    assert.equal(getKillTrionReward(constants.NEIGHBOR_IDS.ILGAR, rewardTable), 25);
    assert.equal(getKillTrionReward(constants.NEIGHBOR_IDS.RABIT, rewardTable), 40);

    // 敗北判定: ソロは再出撃待機がいれば継続、協力は生存0名で即敗北、残0人は即敗北
    assert.equal(shouldFailOnWipe(0, 1, 1), false);
    assert.equal(shouldFailOnWipe(0, 0, 1), true);
    assert.equal(shouldFailOnWipe(1, 1, 2), false);
    assert.equal(shouldFailOnWipe(0, 1, 2), true);
    assert.equal(shouldFailOnWipe(0, 0, 0), true);
    // 2人開始→1人退出後（activeParticipants=1）はストック残存待機中なら継続
    assert.equal(shouldFailOnWipe(0, 1, 1), false);

    // 3人協力時もラービット装甲15貫通後に仮想HP倍率(1/1.85)が適用される
    const coopRabitIbis = resolveCombatCalculation({
      rawDamage: constants.TRIGGER_BALANCE.IBIS.damage,
      baseArmor: constants.NEIGHBOR_CONFIG.ARMOR_THRESHOLD[constants.NEIGHBOR_IDS.RABIT],
      isMarked: false,
      activeShred: 0,
      hasAmbush: false,
      enemyDamageMultiplier: 1 / getScalingProfile(3, profiles).enemyHpMult,
    });
    assert.equal(coopRabitIbis.penetrated, true);
    assert.equal(coopRabitIbis.finalDamage, 19);

    // 仮想HP倍率は管理対象の精鋭/大型のみ適用し、雑魚(marmod/rad/dog)と未管理ボスは1.0倍を維持
    assert.equal(
      resolveEnemyHpMultiplier(true, true, constants.NEIGHBOR_IDS.MARMOD, 1.85, scalableTypes),
      1.0
    );
    assert.equal(
      resolveEnemyHpMultiplier(true, true, constants.NEIGHBOR_IDS.DOG, 1.85, scalableTypes),
      1.0
    );
    assert.equal(
      resolveEnemyHpMultiplier(true, false, constants.BOSS_IDS.HYREIN, 1.85, scalableTypes),
      1.0
    );
    assert.equal(
      resolveEnemyHpMultiplier(true, true, constants.NEIGHBOR_IDS.RABIT, 1.85, scalableTypes),
      1 / 1.85
    );
    passed++;
  }

  // 9. StageMath 32x64x32 区画分割・Dirty 交差・capture 引数パーステスト
  const {
    normalizeBounds,
    buildStageSegments,
    computeBlocksBounds,
    findIntersectingSegmentIds,
    isInsideStageBounds,
    parseCaptureCommandArgs,
  } = await loadPureModule("utils/StageMath.ts");
  {
    const norm = normalizeBounds({ x: 63.9, y: 123.2, z: 63.4 }, { x: 0.1, y: 60.8, z: 0.9 });
    assert.deepEqual(norm, {
      min: { x: 0, y: 60, z: 0 },
      max: { x: 63, y: 123, z: 63 },
    });

    // ちょうど 64x64x64 ブロック (0..63) は 2×1×2 = 4 区画に分割される
    const exactStage = buildStageSegments(
      { x: 0, y: 60, z: 0 },
      { x: 63, y: 123, z: 63 },
      constants.STAGE_REPAIR_CONFIG.SEG_SIZE_XZ,
      constants.STAGE_REPAIR_CONFIG.SEG_SIZE_Y,
      constants.STAGE_REPAIR_CONFIG.STRUCTURE_PREFIX
    );
    assert.equal(exactStage.segments.length, 4);
    assert.deepEqual(exactStage.segments[0], {
      id: "wt_stage:seg_0_0_0",
      origin: { x: 0, y: 60, z: 0 },
      max: { x: 31, y: 123, z: 31 },
    });
    assert.deepEqual(exactStage.segments[3], {
      id: "wt_stage:seg_1_0_1",
      origin: { x: 32, y: 60, z: 32 },
      max: { x: 63, y: 123, z: 63 },
    });

    // 境界 +1 で 65x65x65 -> 3×2×3 = 18 区画に増える
    const overflowStage = buildStageSegments({ x: 0, y: 0, z: 0 }, { x: 64, y: 64, z: 64 });
    assert.equal(overflowStage.segments.length, 18);

    // 境界 (x=31..32) を跨ぐ爆発は左右2区画を Dirty 化する
    const crossHits = findIntersectingSegmentIds(
      exactStage.segments,
      { x: 30, y: 70, z: 10 },
      { x: 33, y: 75, z: 12 }
    );
    assert.deepEqual(crossHits, ["wt_stage:seg_0_0_0", "wt_stage:seg_1_0_0"]);

    // 範囲外は無ヒット
    assert.deepEqual(
      findIntersectingSegmentIds(exactStage.segments, { x: -20, y: 70, z: 10 }, { x: -1, y: 75, z: 12 }),
      []
    );

    const blkBounds = computeBlocksBounds([
      { x: 10, y: 70, z: 5 },
      { x: 35, y: 72, z: 40 },
    ]);
    assert.deepEqual(blkBounds, {
      min: { x: 10, y: 70, z: 5 },
      max: { x: 35, y: 72, z: 40 },
    });

    assert.equal(isInsideStageBounds({ x: 10, y: 70, z: 10 }, exactStage.min, exactStage.max, 0), true);
    assert.equal(isInsideStageBounds({ x: -10, y: 70, z: 10 }, exactStage.min, exactStage.max, 8), false);

    // scriptevent 引数パース（6座標 / ~相対 / 半径 / 不正値）
    assert.deepEqual(parseCaptureCommandArgs("-64 60 -64 64 120 64"), {
      cornerA: { x: -64, y: 60, z: -64 },
      cornerB: { x: 64, y: 120, z: 64 },
    });
    assert.deepEqual(parseCaptureCommandArgs("~-10 ~0 ~-10 ~10 ~20 ~10", { x: 100, y: 64, z: -50 }), {
      cornerA: { x: 90, y: 64, z: -60 },
      cornerB: { x: 110, y: 84, z: -40 },
    });
    assert.deepEqual(parseCaptureCommandArgs("32", { x: 0, y: 80, z: 0 }), {
      cornerA: { x: -32, y: 64, z: -32 },
      cornerB: { x: 32, y: 127, z: 32 },
    });
    assert.equal(parseCaptureCommandArgs("invalid args"), null);
    assert.equal(parseCaptureCommandArgs("~ ~ ~ ~ ~ ~"), null);
    passed++;
  }

  // 14. BossRush 計算単体テスト
  {
    const {
      computeBossHpPercent,
      formatBossHudTag,
      getNextBossRushRound,
    } = await loadPureModule("utils/BossRush.ts");

    assert.equal(computeBossHpPercent(256, 400), 64);
    assert.equal(computeBossHpPercent(0, 400), 0);
    assert.equal(computeBossHpPercent(500, 400), 100);
    assert.equal(computeBossHpPercent(100, 0), 0);

    assert.equal(
      formatBossHudTag({ shortName: "ハイレイン", hpPercent: 64, phase: 2 }),
      "§5[ハイレイン 64% P2]"
    );
    assert.equal(
      formatBossHudTag(
        { shortName: "ヴィザ", hpPercent: 25, phase: 3 },
        { active: true, round: 5, totalRounds: 5, intermissionSec: 0 }
      ),
      "§5[RUSH 5/5 ヴィザ 25% P3]"
    );
    assert.equal(
      formatBossHudTag(null, {
        active: true,
        round: 2,
        totalRounds: 5,
        intermissionSec: 4,
      }),
      "§5[RUSH 2/5 NEXT 4s]"
    );
    assert.equal(formatBossHudTag(null), null);

    assert.deepEqual(getNextBossRushRound(0, 5), { finished: false, nextIndex: 1 });
    assert.deepEqual(getNextBossRushRound(3, 5), { finished: false, nextIndex: 4 });
    assert.deepEqual(getNextBossRushRound(4, 5), { finished: true, nextIndex: 4 });
    passed++;
  }

  // 15. SpiderMath 空間クエリ分割単体テスト
  {
    const { buildSpiderQueryClusters } = await loadPureModule("utils/SpiderMath.ts");

    // 1) 近接アンカー4点（ワイヤー接続あり）は1つのコンパクトなクラスターへ統合
    const closeClusters = buildSpiderQueryClusters(
      [
        { x: 0, y: 64, z: 0 },
        { x: 4, y: 64, z: 0 },
        { x: 4, y: 64, z: 4 },
        { x: 0, y: 64, z: 4 },
      ],
      16,
      2.0,
      20
    );
    assert.equal(closeClusters.length, 1);
    assert.ok(closeClusters[0].queryRadius <= 20);
    assert.equal(closeClusters[0].points.length, 13); // 4 anchors + 3*3 interpolations

    // 2) >16m 離れたアンカー（200m分離）は2つの独立クラスターへ分割され、巨大球を作らない
    const splitClusters = buildSpiderQueryClusters(
      [
        { x: 0, y: 64, z: 0 },
        { x: 200, y: 64, z: 0 },
      ],
      16,
      2.0,
      20
    );
    assert.equal(splitClusters.length, 2);
    assert.ok(splitClusters[0].queryRadius <= 20);
    assert.ok(splitClusters[1].queryRadius <= 20);
    assert.deepEqual(splitClusters[0].center, { x: 0, y: 64, z: 0 });
    assert.deepEqual(splitClusters[1].center, { x: 200, y: 64, z: 0 });
    passed++;
  }

  // 16. RankWarRules ライブ戦況HUD & 5pt先取勝敗判定単体テスト
  {
    const {
      computeRankWarLiveSummary,
      computeRankWarStandings,
      computeTeamStandings,
      formatRankWarGlobalHudTag,
      findTargetScoreWinner,
      getSoloStandingRank,
      isTeamStandingsDraw,
    } = await loadPureModule("utils/RankWarRules.ts");

    const teamSample = [
      { playerId: "r1", name: "Yuma", team: "RED", kills: 3, alive: true },
      { playerId: "r2", name: "Chika", team: "RED", kills: 2, alive: true },
      { playerId: "b1", name: "Ninomiya", team: "BLUE", kills: 2, alive: false },
    ];
    const raceSummary = computeRankWarLiveSummary("team", teamSample, 142, 5);
    assert.equal(raceSummary.redKills, 5);
    assert.equal(raceSummary.blueKills, 2);
    assert.equal(
      formatRankWarGlobalHudTag(raceSummary),
      "§e[RW 142s §cR:5 §7v §9B:2 §f/5§e]"
    );
    assert.deepEqual(findTargetScoreWinner("team", teamSample, 5), {
      reached: true,
      winnerLabel: "§cRED SQUAD§f",
    });

    const elimSummary = computeRankWarLiveSummary("team", teamSample, 90, 0);
    assert.equal(
      formatRankWarGlobalHudTag(elimSummary),
      "§e[RW 90s §cR:5(2) §7v §9B:2(0)§e]"
    );
    assert.deepEqual(findTargetScoreWinner("team", teamSample, 0), {
      reached: false,
      winnerLabel: "",
    });

    const soloSample = [
      { playerId: "s1", name: "Kuga", team: "SOLO", kills: 2, alive: true },
      { playerId: "s2", name: "Kitora", team: "SOLO", kills: 1, alive: false },
    ];
    const soloSummary = computeRankWarLiveSummary("solo", soloSample, 60, 0);
    assert.equal(
      formatRankWarGlobalHudTag(soloSummary),
      "§e[RW 60s ALIVE:1/2 TOP:2]"
    );

    const drawTeamSample = [
      { playerId: "r1", name: "Yuma", team: "RED", kills: 1, alive: true },
      { playerId: "b1", name: "Kitora", team: "BLUE", kills: 1, alive: true },
    ];
    assert.equal(isTeamStandingsDraw(computeTeamStandings(drawTeamSample, 2)), true);
    assert.equal(isTeamStandingsDraw(computeTeamStandings(teamSample, 2)), false);

    const tiedSoloStandings = computeRankWarStandings([
      { playerId: "s1", name: "Arashiyama", team: "SOLO", kills: 2, alive: true },
      { playerId: "s2", name: "Kitora", team: "SOLO", kills: 2, alive: true },
      { playerId: "s3", name: "Tokieda", team: "SOLO", kills: 1, alive: false },
    ]);
    assert.equal(getSoloStandingRank(tiedSoloStandings, 0), 1);
    assert.equal(getSoloStandingRank(tiedSoloStandings, 1), 1);
    assert.equal(getSoloStandingRank(tiedSoloStandings, 2), 3);
    passed++;
  }

  // 17. TriggerStats & TriggerMetrics 単一情報源・効率計算テスト
  {
    const {
      computeTriggerTotalDamage,
      computeTriggerDps,
      computeTriggerDpt,
      computeTriggerMetrics,
    } = await loadPureModule("utils/TriggerMetrics.ts");
    const { TRIGGER_STATS, TRIGGER_BALANCE } = constants;

    // 16攻撃技がすべて登録されていること
    assert.equal(Object.keys(TRIGGER_STATS).length, 16);

    // TriggerStats と TRIGGER_BALANCE の完全同期確認
    assert.equal(TRIGGER_BALANCE.KOGETSU_SENKU.damage, TRIGGER_STATS.kogetsu_senku.damage);
    assert.equal(TRIGGER_BALANCE.KOGETSU_SENKU.trionCost, TRIGGER_STATS.kogetsu_senku.trionCost);
    assert.equal(TRIGGER_BALANCE.KOGETSU_SENKU.cooldownTicks, TRIGGER_STATS.kogetsu_senku.cooldownTicks);
    assert.equal(TRIGGER_BALANCE.SCORPION.slashDamage, TRIGGER_STATS.scorpion_blade.damage);
    assert.equal(TRIGGER_BALANCE.SCORPION.moleClawDamage, TRIGGER_STATS.scorpion_mole.damage);
    assert.equal(TRIGGER_BALANCE.RAYGUST.thrusterDamage, TRIGGER_STATS.raygust_thruster.damage);
    assert.equal(TRIGGER_BALANCE.ASTEROID.damage, TRIGGER_STATS.asteroid.damage);
    assert.equal(TRIGGER_BALANCE.ASTEROID.burstCount, TRIGGER_STATS.asteroid.bulletCount);
    assert.equal(TRIGGER_BALANCE.HOUND.damage, TRIGGER_STATS.hound.damage);
    assert.equal(TRIGGER_BALANCE.HOUND.trionCost, TRIGGER_STATS.hound.trionCost);
    assert.equal(TRIGGER_BALANCE.VIPER.damage, TRIGGER_STATS.viper.damage);
    assert.equal(TRIGGER_BALANCE.METEORA.damage, TRIGGER_STATS.meteora.damage);
    assert.equal(TRIGGER_BALANCE.METEORA.blastDamage, TRIGGER_STATS.meteora.splashDamage);
    assert.equal(TRIGGER_BALANCE.COMPOSITE.tomahawk.damage, TRIGGER_STATS.tomahawk.damage);
    assert.equal(TRIGGER_BALANCE.COMPOSITE.tomahawk.blastDamage, TRIGGER_STATS.tomahawk.splashDamage);
    assert.equal(TRIGGER_BALANCE.COMPOSITE.salamander.damage, TRIGGER_STATS.salamander.damage);
    assert.equal(TRIGGER_BALANCE.COMPOSITE.gimlet.damage, TRIGGER_STATS.gimlet.damage);
    assert.equal(TRIGGER_BALANCE.COMPOSITE.gimlet.burstCount, TRIGGER_STATS.gimlet.bulletCount);
    assert.equal(TRIGGER_BALANCE.COMPOSITE.gimlet.trionCost, TRIGGER_STATS.gimlet.trionCost);
    assert.equal(TRIGGER_BALANCE.COMPOSITE.gimlet.cooldownTicks, TRIGGER_STATS.gimlet.cooldownTicks);
    assert.equal(TRIGGER_BALANCE.LIGHTNING.trionCost, TRIGGER_STATS.lightning.trionCost);
    assert.equal(TRIGGER_BALANCE.EGRET.damage, TRIGGER_STATS.egret.damage);
    assert.equal(TRIGGER_BALANCE.EGRET.trionCost, TRIGGER_STATS.egret.trionCost);
    assert.equal(TRIGGER_BALANCE.EGRET.cooldownTicks, TRIGGER_STATS.egret.cooldownTicks);
    assert.equal(TRIGGER_BALANCE.IBIS.damage, TRIGGER_STATS.ibis.damage);
    assert.equal(TRIGGER_BALANCE.IBIS.trionCost, TRIGGER_STATS.ibis.trionCost);
    assert.equal(TRIGGER_BALANCE.IBIS.cooldownTicks, TRIGGER_STATS.ibis.cooldownTicks);
    assert.equal(TRIGGER_BALANCE.STARMAKER.damage, TRIGGER_STATS.starmaker.damage);
    assert.equal(TRIGGER_BALANCE.LEAD_BULLET.damage, TRIGGER_STATS.lead_bullet.damage);

    // 純粋計算関数の単体確認
    assert.equal(computeTriggerTotalDamage({ trionCost: 20, cooldownTicks: 12, damage: 4, bulletCount: 3 }), 12);
    approxEqual(computeTriggerDps({ trionCost: 20, cooldownTicks: 12, damage: 4, bulletCount: 3 }), 20);
    approxEqual(computeTriggerDpt({ trionCost: 20, cooldownTicks: 12, damage: 4, bulletCount: 3 }), 0.6);
    const viperMetrics = computeTriggerMetrics(TRIGGER_STATS.viper);
    assert.equal(viperMetrics.totalDamage, 18);
    approxEqual(viperMetrics.cooldownSeconds, 0.9);
    approxEqual(viperMetrics.dps, 20.0);
    approxEqual(viperMetrics.dpt, 18 / 35);
    assert.equal(computeTriggerDps({ trionCost: 10, cooldownTicks: 0, damage: 5 }), 0);
    assert.equal(computeTriggerDpt({ trionCost: 0, cooldownTicks: 20, damage: 5 }), 0);
    passed++;
  }

  // 18. リバランス後 DPS / DPT パリティ・役割棲み分け不変条件テスト
  {
    const { computeTriggerMetrics } = await loadPureModule("utils/TriggerMetrics.ts");
    const { TRIGGER_STATS, NEIGHBOR_CONFIG, NEIGHBOR_IDS } = constants;

    const asteroidM = computeTriggerMetrics(TRIGGER_STATS.asteroid);
    const houndM = computeTriggerMetrics(TRIGGER_STATS.hound);
    const tomahawkM = computeTriggerMetrics(TRIGGER_STATS.tomahawk);
    const gimletM = computeTriggerMetrics(TRIGGER_STATS.gimlet);
    const lightningM = computeTriggerMetrics(TRIGGER_STATS.lightning);
    const egretM = computeTriggerMetrics(TRIGGER_STATS.egret);
    const ibisM = computeTriggerMetrics(TRIGGER_STATS.ibis);

    approxEqual(asteroidM.dps, 20.0, 1e-2);
    approxEqual(asteroidM.dpt, 0.6, 1e-2);
    approxEqual(houndM.dps, 12.0, 1e-2);
    approxEqual(houndM.dpt, 0.4615, 1e-2);
    approxEqual(tomahawkM.dps, 17.37, 1e-2);
    approxEqual(tomahawkM.dpt, 0.5077, 1e-2);
    approxEqual(gimletM.dps, 16.0, 1e-2);
    approxEqual(gimletM.dpt, 0.4571, 1e-2);
    approxEqual(lightningM.dps, 10.0, 1e-2);
    approxEqual(lightningM.dpt, 0.3182, 1e-2);
    approxEqual(egretM.dps, 8.89, 1e-2);
    approxEqual(egretM.dpt, 0.3556, 1e-2);
    approxEqual(ibisM.dps, 11.25, 1e-2);
    approxEqual(ibisM.dpt, 0.4235, 1e-2);

    // 重装甲特化技 (ギムレット/アイビス) は DPT 0.40〜0.50、DPS 格差 1.5倍未満、ラービット装甲15単発貫通
    assert.ok(gimletM.dpt >= 0.4 && gimletM.dpt <= 0.5);
    assert.ok(ibisM.dpt >= 0.4 && ibisM.dpt <= 0.5);
    assert.ok(gimletM.dps / ibisM.dps < 1.5);
    const rabitArmor = NEIGHBOR_CONFIG.ARMOR_THRESHOLD[NEIGHBOR_IDS.RABIT];
    assert.ok(TRIGGER_STATS.gimlet.damage >= rabitArmor);
    assert.ok(TRIGGER_STATS.ibis.damage >= rabitArmor);
    assert.ok(TRIGGER_STATS.ibis.damage * 3 >= 80); // ソロ・ラービット(HP80)を3発以内撃破

    // 通常攻撃技（アステロイド・ハウンド・バイパー・メテオラ・スコーピオン・レイガスト・スナイパー）DPT レンジ検証
    for (const key of [
      "asteroid",
      "hound",
      "viper",
      "meteora",
      "scorpion_blade",
      "scorpion_mole",
      "raygust_thruster",
      "lightning",
      "egret",
    ]) {
      const m = computeTriggerMetrics(TRIGGER_STATS[key]);
      assert.ok(m.dpt >= 0.31 && m.dpt <= 0.61, `${key} DPT out of range: ${m.dpt}`);
    }

    // 範囲技 (AoE) の単体 DPS 序列維持
    const senkuM = computeTriggerMetrics(TRIGGER_STATS.kogetsu_senku);
    const bladeM = computeTriggerMetrics(TRIGGER_STATS.scorpion_blade);
    const meteoraM = computeTriggerMetrics(TRIGGER_STATS.meteora);
    assert.ok(senkuM.dps < bladeM.dps);
    assert.ok(meteoraM.dps < asteroidM.dps);
    passed++;
  }

  // 19. StageBuilder プリセット・環境・チャンク分割・コマンドパース単体テスト
  {
    const {
      computeFillChunks,
      computeArenaGateLocations,
      computePresetDropLocation,
      computeSkyHqLocation,
      parseBuildArenaArgs,
      parseSetEnvArgs,
      pickRandomStageAndEnv,
      resolveInitialArenaBaseY,
    } = await loadPureModule("utils/StageMath.ts");
    const { STAGE_PRESETS, STAGE_ENVIRONMENTS, STAGE_BUILDER_CONFIG } = constants;

    const presetIds = Object.keys(STAGE_PRESETS);
    assert.deepEqual(presetIds.sort(), ["city_a", "industrial", "mall", "riverbed"]);
    const validCellTypes = new Set([
      "plaza",
      "building",
      "river",
      "bridge",
      "embankment",
      "warehouse",
      "container",
      "pipeway",
      "mall_floor",
      "mall_ramp",
      "atrium",
    ]);
    const blockedGateCellTypes = new Set(["building", "embankment", "river"]);

    for (const preset of Object.values(STAGE_PRESETS)) {
      assert.ok(preset.label && preset.description && preset.icon);
      assert.ok(preset.recommendedTriggers, `${preset.id} should have recommendedTriggers`);
      assert.ok(
        preset.dropOffset &&
          Math.abs(preset.dropOffset.x) < STAGE_BUILDER_CONFIG.HALF_SIZE &&
          Math.abs(preset.dropOffset.z) < STAGE_BUILDER_CONFIG.HALF_SIZE &&
          preset.dropOffset.y >= 1,
        `${preset.id} dropOffset should be valid and inside bounds`
      );
      assert.equal(preset.grid.length, 4, `${preset.id} grid should have 4 rows`);
      for (const row of preset.grid) {
        assert.equal(row.length, 4, `${preset.id} grid row should have 4 cols`);
        for (const cell of row) {
          assert.ok(validCellTypes.has(cell.type), `Invalid cell type: ${cell.type}`);
        }
      }
      assert.ok(preset.gateCells.length >= 2, `${preset.id} should have >=2 gateCells`);
      for (const gate of preset.gateCells) {
        assert.ok(gate.row >= 0 && gate.row <= 3 && gate.col >= 0 && gate.col <= 3);
        const cellType = preset.grid[gate.row][gate.col].type;
        assert.ok(
          !blockedGateCellTypes.has(cellType),
          `${preset.id} gate (${gate.row},${gate.col}) overlaps blocked cell type: ${cellType}`
        );
      }
    }

    const envIds = Object.keys(STAGE_ENVIRONMENTS);
    assert.deepEqual(envIds.sort(), ["day", "fog_rain", "night_blackout"]);
    for (const env of Object.values(STAGE_ENVIRONMENTS)) {
      assert.ok(env.label && env.shortLabel && env.sub && env.icon);
    }

    // 128×56×128 の空間分割が 16,384 (<=32,768) 上限以内で総体積一致すること
    const chunks = computeFillChunks(
      { x: -64, y: -59, z: -64 },
      { x: 63, y: -4, z: 63 },
      STAGE_BUILDER_CONFIG.FILL_STEP_XZ,
      STAGE_BUILDER_CONFIG.FILL_STEP_Y
    );
    let totalVolume = 0;
    for (const chunk of chunks) {
      const vol =
        (chunk.to.x - chunk.from.x + 1) *
        (chunk.to.y - chunk.from.y + 1) *
        (chunk.to.z - chunk.from.z + 1);
      assert.ok(vol > 0 && vol <= 16384, `Chunk volume exceeded limit: ${vol}`);
      totalVolume += vol;
    }
    assert.equal(totalVolume, 128 * 56 * 128);

    // 逆順座標の正規化
    const reversed = computeFillChunks({ x: 10, y: 20, z: 10 }, { x: -5, y: 0, z: -5 });
    assert.equal(reversed.length, 2); // Y=0..15, Y=16..20
    assert.deepEqual(reversed[0].from, { x: -5, y: 0, z: -5 });
    assert.deepEqual(reversed[1].to, { x: 10, y: 20, z: 10 });

    // ゲート座標計算
    assert.deepEqual(computeArenaGateLocations(STAGE_PRESETS.city_a.gateCells, -60), [
      { x: -16, y: -59, z: -16 },
      { x: 16, y: -59, z: 16 },
    ]);
    assert.deepEqual(computeArenaGateLocations(STAGE_PRESETS.riverbed.gateCells, 20), [
      { x: -16, y: 21, z: -48 },
      { x: 48, y: 21, z: -48 },
    ]);

    // コマンド引数・基準Y解決
    const defaults = { presetId: "city_a", envId: "day", baseY: -60 };
    assert.deepEqual(parseBuildArenaArgs("", defaults, presetIds, envIds), defaults);
    assert.deepEqual(parseBuildArenaArgs("riverbed fog_rain -60", defaults, presetIds, envIds), {
      presetId: "riverbed",
      envId: "fog_rain",
      baseY: -60,
    });
    assert.deepEqual(parseBuildArenaArgs("mall", defaults, presetIds, envIds), {
      presetId: "mall",
      envId: "day",
      baseY: -60,
    });
    assert.equal(parseBuildArenaArgs("invalid day -60", defaults, presetIds, envIds), null);
    assert.equal(parseBuildArenaArgs("mall storm -60", defaults, presetIds, envIds), null);
    assert.equal(parseBuildArenaArgs("mall day -999", defaults, presetIds, envIds), null);
    assert.equal(parseBuildArenaArgs("mall day 300", defaults, presetIds, envIds), null);
    assert.equal(parseBuildArenaArgs("mall day -60 extra", defaults, presetIds, envIds), null);

    assert.equal(parseSetEnvArgs("night_blackout", envIds), "night_blackout");
    assert.equal(parseSetEnvArgs("invalid_env", envIds), null);

    assert.equal(resolveInitialArenaBaseY(undefined), -60);
    assert.equal(resolveInitialArenaBaseY(-60), -60);
    assert.equal(resolveInitialArenaBaseY(64), 63);
    assert.equal(resolveInitialArenaBaseY(300), 260);

    // ランダム組合せ選出・プリセット専用ドロップ座標・Sky HQ座標
    for (let s = 0; s < 12; s++) {
      const picked = pickRandomStageAndEnv(
        presetIds,
        envIds,
        "city_a",
        "day",
        () => s / 12
      );
      assert.ok(picked && presetIds.includes(picked.presetId) && envIds.includes(picked.envId));
      assert.ok(!(picked.presetId === "city_a" && picked.envId === "day"));
    }
    assert.equal(pickRandomStageAndEnv([], envIds), null);
    assert.deepEqual(
      computePresetDropLocation(STAGE_PRESETS.riverbed.dropOffset, -60),
      { x: 16, y: -59, z: 48 }
    );
    assert.deepEqual(computeSkyHqLocation(-60), { x: 0, y: -11, z: 0 });
    passed++;
  }

  // 20. TriggerMetrics 戦術データ図鑑（装甲貫通バッジ・フォーマット）単体テスト
  {
    const { TRIGGER_STATS } = await loadPureModule("config/TriggerStats.ts");
    const {
      getArmorBreakTier,
      getArmorBreakBadge,
      formatTriggerCodexLine,
    } = await loadPureModule("utils/TriggerMetrics.ts");

    assert.equal(getArmorBreakTier(TRIGGER_STATS.ibis.damage), "rabbit");
    assert.equal(getArmorBreakTier(TRIGGER_STATS.gimlet.damage), "rabbit");
    assert.equal(getArmorBreakTier(TRIGGER_STATS.egret.damage), "rabbit");
    assert.equal(
      getArmorBreakTier(
        TRIGGER_STATS.kogetsu_senku.damage + TRIGGER_STATS.kogetsu_senku.armorPen
      ),
      "rabbit"
    );
    assert.equal(
      getArmorBreakTier(
        TRIGGER_STATS.raygust_thruster.damage + TRIGGER_STATS.raygust_thruster.armorPen
      ),
      "rabbit"
    );
    assert.equal(
      getArmorBreakTier(
        TRIGGER_STATS.scorpion_mole.damage + TRIGGER_STATS.scorpion_mole.armorPen
      ),
      "rabbit"
    );
    assert.equal(getArmorBreakTier(TRIGGER_STATS.tomahawk.damage), "ilgar");
    assert.equal(getArmorBreakTier(TRIGGER_STATS.salamander.damage), "ilgar");
    assert.equal(getArmorBreakTier(TRIGGER_STATS.meteora.damage), "ilgar");
    assert.equal(getArmorBreakTier(TRIGGER_STATS.hound.damage), "light");
    assert.equal(getArmorBreakTier(TRIGGER_STATS.asteroid.damage), "light");
    assert.equal(getArmorBreakTier(TRIGGER_STATS.viper.damage), "light");

    assert.equal(getArmorBreakBadge(16), "§c[重装甲◎]");
    assert.equal(getArmorBreakBadge(11), "§e[中装甲○]");
    assert.equal(getArmorBreakBadge(6), "§7[軽装甲]");

    for (const [key, stat] of Object.entries(TRIGGER_STATS)) {
      const line = formatTriggerCodexLine({
        name: key,
        role: "検証ロール",
        stat,
      });
      assert.ok(line.includes("DPS:"), `${key} codex line should include DPS`);
      assert.ok(line.includes("DPT:"), `${key} codex line should include DPT`);
      assert.ok(!line.includes("NaN"), `${key} codex line should not contain NaN`);
    }
    passed++;
  }

  // 21. CombatMath 鈍足デバフ優先度一元解決 回帰テスト
  {
    const { resolveStrongestSlowness } = await loadPureModule("utils/CombatMath.ts");

    const entries = [
      { source: "sniper_zoom", amplifier: 2, expiresAtTick: 110, showParticles: false },
      { source: "cube", amplifier: 10, expiresAtTick: 160, showParticles: false },
      { source: "lead_bullet", amplifier: 2, expiresAtTick: 200, showParticles: true },
      { source: "spider", amplifier: 1, expiresAtTick: 150, showParticles: true },
    ];

    // 1) キューブ拘束が最優先（スナイパーズームで上書き短縮されない）
    assert.deepEqual(resolveStrongestSlowness(entries, 100), {
      amplifier: 10,
      durationTicks: 60,
      showParticles: false,
    });

    // 2) キューブ解除後（t=120）は同じ amplifier=2 のズーム(残り10t)ではなく鉛弾(残り80t)が選ばれる
    const withoutCube = entries.filter((e) => e.source !== "cube");
    assert.deepEqual(resolveStrongestSlowness(withoutCube, 120), {
      amplifier: 2,
      durationTicks: 80,
      showParticles: true,
    });

    // 3) ズーム＆鉛弾解除後（t=125）はスパイダー（残り25t）へ降格復帰する
    const onlySpider = withoutCube.filter((e) => e.source === "spider");
    assert.deepEqual(resolveStrongestSlowness(onlySpider, 125), {
      amplifier: 1,
      durationTicks: 25,
      showParticles: true,
    });

    // 4) 全ソース期限切れ時は null
    assert.equal(resolveStrongestSlowness(entries, 200), null);
    passed++;
  }

  // 22. SpiderMath 線分判定・空間クラスター分割 回帰テスト
  {
    const {
      distancePointToSegmentSq,
      buildSpiderQueryClusters,
      buildSpatialQueryClusters,
    } = await loadPureModule("utils/SpiderMath.ts");

    // 1) 16mワイヤーの中間点から0.5mの位置でも線分最短距離 <= 2.0m で捕捉される
    const dSq = distancePointToSegmentSq(
      { x: 8, y: 1.4, z: 0.5 },
      { x: 0, y: 1.0, z: 0 },
      { x: 16, y: 1.0, z: 0 }
    );
    assert.ok(dSq <= 4.0, `Expected <= 4.0, got ${dSq}`);

    const spiderClusters = buildSpiderQueryClusters(
      [
        { x: 0, y: 1, z: 0 },
        { x: 16, y: 1, z: 0 },
      ],
      16,
      2.0,
      20
    );
    assert.equal(spiderClusters.length, 1);
    assert.equal(spiderClusters[0].segments.length, 1);

    // 2) 200m離れた2人の射撃弾は2つのクラスターへ分割され、各半径が 96m 上限を超えない
    const spatialClusters = buildSpatialQueryClusters(
      [
        { x: 0, y: 64, z: 0 },
        { x: 4, y: 65, z: 2 },
        { x: 200, y: 64, z: 0 },
        { x: 204, y: 65, z: -2 },
      ],
      96,
      36
    );
    assert.equal(spatialClusters.length, 2);
    for (const sc of spatialClusters) {
      assert.ok(sc.radius <= 96, `Expected radius <= 96, got ${sc.radius}`);
    }
    passed++;
  }

  console.log(`[unit-test] OK — ${passed} test suites passed.`);
}

await runTests();
