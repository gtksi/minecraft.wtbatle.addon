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
      assert.equal(def.waves.length, 3);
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
    passed++;
  }

  console.log(`[unit-test] OK — ${passed} test suites passed.`);
}

await runTests();
