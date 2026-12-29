#!/usr/bin/env node
// Builds flavor-specific static web assets from web/:
//   --flavor internal : includes per-bot adaptive learning + anonymous stats export (for /docs Pages & internal AAB)
//   --flavor store    : omits all learner & stats code completely (for store AAB)
import fs from "node:fs";
import path from "node:path";

const args = process.argv.slice(2);
function getArg(flag, def = null) {
  const i = args.indexOf(flag);
  return i >= 0 && i + 1 < args.length ? args[i + 1] : def;
}

const flavor = getArg("--flavor", "internal");
const outDir = getArg("--out");
if (!outDir || !["internal", "store"].includes(flavor)) {
  console.error("Usage: node scripts/build-web.mjs --flavor <internal|store> --out <dir>");
  process.exit(1);
}

const repoRoot = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const srcDir = path.join(repoRoot, "web");
const destDir = path.resolve(repoRoot, outDir);

fs.rmSync(destDir, { recursive: true, force: true });
fs.mkdirSync(destDir, { recursive: true });

function copyDir(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, entry.name);
    const d = path.join(dst, entry.name);
    if (entry.isDirectory()) copyDir(s, d);
    else fs.copyFileSync(s, d);
  }
}

copyDir(srcDir, destDir);

const L = (...lines) => lines.join("\n") + "\n";

if (flavor === "store") {
  function edit(rel, changes) {
    const p = path.join(destDir, rel);
    let txt = fs.readFileSync(p, "utf8");
    for (const [from, to, expected = 1] of changes) {
      if (typeof from !== "string") throw new Error("Expected string match");
      const n = txt.split(from).length - 1;
      if (n !== expected) {
        throw new Error("Store build: expected " + expected + " occurrence(s) in " + rel + ", found " + n + ":\n" + from);
      }
      txt = txt.split(from).join(to);
    }
    fs.writeFileSync(p, txt);
  }

  // 1. Strip marked internal-only blocks across all JS, CSS and HTML files.
  function allTextFiles(dir, prefix = "") {
    const out = [];
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const rel = prefix ? prefix + "/" + e.name : e.name;
      if (e.isDirectory()) out.push(...allTextFiles(path.join(dir, e.name), rel));
      else if (/\.(js|css|html)$/.test(e.name)) out.push(rel);
    }
    return out;
  }
  for (const name of ["internal-features.js", "adaptive-bridge.js", "flavor.js"]) {
    fs.rmSync(path.join(destDir, "src", name), { force: true });
  }
  for (const rel of allTextFiles(destDir)) {
    const p = path.join(destDir, rel);
    const before = fs.readFileSync(p, "utf8");
    const source = rel === "src/config.js"
      ? before.replace(/[ \t]*\/\* INTERNAL_ONLY_START \*\/[\s\S]*?\/\* INTERNAL_ONLY_END \*\/[ \t]*\n/g, "")
      : before;
    const after = source
      .replace(/\s*<!-- INTERNAL_ONLY_START -->[\s\S]*?<!-- INTERNAL_ONLY_END -->\s*/g, "\n")
      .replace(/\s*\/\* INTERNAL_ONLY_START \*\/[\s\S]*?\/\* INTERNAL_ONLY_END \*\/\s*/g, "\n");
    if (after !== before) fs.writeFileSync(p, after);
  }

  // 2. Bots: keep only the fixed learning-off decisions, identical to vc9.
  edit("src/bots.js", [
    ['import { ADAPTIVE_LEARNING } from "./flavor.js";\n', ""],
    [
      L(
        "// Per-difficulty face-up set policy. \"own\" means that difficulty's existing choice.",
        "// Adaptive learning may later set \"pair\" or \"split\"; it stays off unless the test flag is on.",
        "export const COMBO_POLICY = {",
        '  easy: "own",',
        '  medium: "own",',
        '  hard: "own",',
        "};"
      ),
      "",
    ],
    ["function maybeCombineFinish(action, botView, difficulty, weights = null, choices = null)", "function maybeCombineFinish(action, botView, difficulty)"],
    [
      L(
        "  const learningOn = Boolean(ADAPTIVE_LEARNING && botView?.config?.testBuildFeatures?.adaptiveLearning);",
        '  const policy = COMBO_POLICY[difficulty] || "own";',
        "  let combine = false;",
        '  if (learningOn && policy === "combine") combine = true;',
        '  else if (learningOn && policy === "decline") combine = false;',
        "  else if (learningOn && weights) {",
        "    const clearsFaceUp = ups.length === botView.myFaceUp.length;",
        "    combine = clearsFaceUp ? true : (randomFloat() < weights.combine);",
        '  } else if (difficulty === "easy") combine = randomFloat() < 0.5;'
      ),
      L("  let combine = false;", '  if (difficulty === "easy") combine = randomFloat() < 0.5;'),
    ],
    ['  if (choices) choices.push({ key: "combine", taken: Boolean(combine) });\n', ""],
    [
      L(
        "export const FACE_UP_SET_POLICY = {",
        '  easy: "own",',
        '  medium: "own",',
        '  hard: "own",',
        "};"
      ),
      "",
    ],
    [
      L(
        "function decideFaceUpSetCount(difficulty, playZone, cards, ownCount, botView, weights = null, choices = null) {",
        '  if (playZone !== "faceUp" || cards.length < 2) return ownCount;',
        "  let count = ownCount;",
        "  const learningOn = Boolean(ADAPTIVE_LEARNING && botView?.config?.testBuildFeatures?.adaptiveLearning);",
        '  const policy = FACE_UP_SET_POLICY[difficulty] || "own";',
        '  if (learningOn && policy === "pair") count = cards.length;',
        '  else if (learningOn && policy === "split") count = 1;',
        "  else if (learningOn && weights) {",
        "    count = randomFloat() < weights.faceUpPair ? cards.length : 1;",
        "  }",
        "  const paired = count >= cards.length;",
        '  if (choices) choices.push({ key: "faceUpPair", taken: Boolean(paired) });'
      ),
      L(
        "function decideFaceUpSetCount(difficulty, playZone, cards, ownCount, botView) {",
        '  if (playZone !== "faceUp" || cards.length < 2) return ownCount;',
        "  const count = ownCount;",
        "  const paired = count >= cards.length;"
      ),
    ],
    [
      L(
        'function chooseBotActionCore(botView, difficulty = "medium", { ladderTier = 0, weights = null, choices = null, useObservations = true } = {}) {',
        "  const learningOn = Boolean(ADAPTIVE_LEARNING && botView?.config?.testBuildFeatures?.adaptiveLearning && weights);"
      ),
      L('function chooseBotActionCore(botView, difficulty = "medium", { ladderTier = 0, useObservations = true } = {}) {'),
    ],
    [
      L(
        '    if (playZone === "hand" && botView.pileCount === 1 && topIsPower && !urgentOpponent) {',
        "      const hoardProb = learningOn ? weights.hoard : 0.04;",
        "      const doHoard = randomFloat() < hoardProb;",
        '      if (choices) choices.push({ key: "hoard", taken: Boolean(doHoard) });',
        '      if (doHoard) return { type: "pickup", reason: "self-hoard" };',
        '    } else if (learningOn && playZone === "hand" && botView.pileCount === 1 && top && top.rank >= RANK_KING && !urgentOpponent) {',
        "      const doVol = randomFloat() < weights.voluntaryPickup;",
        '      if (choices) choices.push({ key: "voluntaryPickup", taken: Boolean(doVol) });',
        '      if (doVol) return { type: "pickup", reason: "self-hoard" };',
        "    }",
        "    const [rank, cards] = groups[randomInt(groups.length)];",
        "    let ownCount = 1 + randomInt(cards.length);",
        "    if (learningOn && cards.length > 1) {",
        "      const doSplit = randomFloat() < weights.split;",
        '      if (choices) choices.push({ key: "split", taken: Boolean(doSplit) });',
        "      ownCount = doSplit ? 1 : cards.length;",
        "    }",
        '    const count = decideFaceUpSetCount("easy", playZone, cards, ownCount, botView, weights, choices);'
      ),
      L(
        '    if (playZone === "hand" && botView.pileCount === 1 && topIsPower && !urgentOpponent && randomFloat() < 0.04) {',
        '      return { type: "pickup", reason: "self-hoard" };',
        "    }",
        "    const [rank, cards] = groups[randomInt(groups.length)];",
        '    const count = decideFaceUpSetCount("easy", playZone, cards, 1 + randomInt(cards.length), botView);'
      ),
    ],
    [
      L(
        "      const hoardProb = learningOn ? weights.hoard : 0.35;",
        "      const saveProb = learningOn ? Math.min(0.55, weights.hoard + 0.1) : 0.45;",
        "      if (topIsPower || (onlyPowerLeft && botView.pileCount === 1)) {",
        "        const doHoard =",
        "          (topIsPower && randomFloat() < hoardProb) ||",
        "          (onlyPowerLeft && botView.pileCount === 1 && randomFloat() < saveProb);",
        '        if (choices) choices.push({ key: "hoard", taken: Boolean(doHoard) });',
        '        if (doHoard) return { type: "pickup", reason: "self-hoard" };',
        "      } else if (learningOn && botView.pileCount === 1 && top && top.rank >= RANK_KING) {",
        "        const doVol = randomFloat() < weights.voluntaryPickup;",
        '        if (choices) choices.push({ key: "voluntaryPickup", taken: Boolean(doVol) });',
        '        if (doVol) return { type: "pickup", reason: "self-hoard" };',
        "      }",
        "    }"
      ),
      L(
        "      if (",
        "        (topIsPower && randomFloat() < 0.35) ||",
        "        (onlyPowerLeft && botView.pileCount === 1 && randomFloat() < 0.45)",
        "      ) {",
        '        return { type: "pickup", reason: "self-hoard" };',
        "      }",
        "    }"
      ),
    ],
    [
      L(
        "    let medCount = rank >= RANK_KING ? 1 : cards.length;",
        "    if (learningOn && cards.length > 1 && rank >= 11) {",
        "      const doSplit = rank >= RANK_ACE ? true : (randomFloat() < weights.split);",
        '      if (choices) choices.push({ key: "split", taken: Boolean(doSplit) });',
        "      medCount = doSplit ? 1 : cards.length;",
        "    }",
        '    const count = decideFaceUpSetCount("medium", playZone, cards, medCount, botView, weights, choices);'
      ),
      L('    const count = decideFaceUpSetCount("medium", playZone, cards, rank >= RANK_KING ? 1 : cards.length, botView);'),
    ],
    [
      L(
        "    if (shouldHoard) {",
        "      const doHoard = learningOn ? (randomFloat() < weights.hoard) : true;",
        '      if (choices) choices.push({ key: "hoard", taken: Boolean(doHoard) });',
        "      if (doHoard) {",
        "        hardDecisionCounts.hoard += 1;",
        '        return { type: "pickup", reason: "self-hoard" };',
        "      }",
        "    } else if (",
        "      learningOn &&",
        "      botView.drawPileCount >= 4 &&",
        "      botView.pileCount <= 2 &&",
        "      botView.myHand.length <= 7 &&",
        "      topRank >= RANK_KING",
        "    ) {",
        "      const doVol = randomFloat() < weights.voluntaryPickup;",
        '      if (choices) choices.push({ key: "voluntaryPickup", taken: Boolean(doVol) });',
        "      if (doVol) {",
        "        hardDecisionCounts.hoard += 1;",
        '        return { type: "pickup", reason: "self-hoard" };',
        "      }",
        "    }"
      ),
      L(
        "    if (shouldHoard) {",
        "      hardDecisionCounts.hoard += 1;",
        '      return { type: "pickup", reason: "self-hoard" };',
        "    }"
      ),
    ],
    [
      L(
        "  if (learningOn && !clearsAll && cards.length > 1 && split) {",
        "    const doSplit = randomFloat() < weights.split;",
        '    if (choices) choices.push({ key: "split", taken: Boolean(doSplit) });',
        "    split = doSplit;",
        "  } else if (choices && !clearsAll && cards.length > 1) {",
        '    choices.push({ key: "split", taken: Boolean(split) });',
        "  }"
      ),
      "",
    ],
    [
      'decideFaceUpSetCount("hard", playZone, cards, count, botView, weights, choices)',
      'decideFaceUpSetCount("hard", playZone, cards, count, botView)',
    ],
    [
      L("  { ladderTier = 0, seatLoopGuard = null, weights = null, useObservations = true } = {}"),
      L("  { ladderTier = 0, seatLoopGuard = null, useObservations = true } = {}"),
    ],
    [
      L(
        "  let action = maybeCombineFinish(",
        "    chooseBotActionCore(view, difficulty, { ladderTier, weights, choices, useObservations }),",
        "    view,",
        "    difficulty,",
        "    weights,",
        "    choices",
        "  );"
      ),
      L("  let action = maybeCombineFinish(chooseBotActionCore(view, difficulty, { ladderTier, useObservations }), view, difficulty);"),
    ],
  ]);

  // 3. Config: remove the learning settings. The live Hard ladder is a plain
  // shared config field and stays on in both flavors.
  edit("src/config.js", [
    ['import { ADAPTIVE_LEARNING } from "./flavor.js";\n', ""],
    [
      L(
        "  // Test-build-only features (OFF by default for Play Build 1).",
        "  // No stats or data are ever sent off the device.",
        "  testBuildFeatures: Object.freeze({",
        "    adaptiveLearning: ADAPTIVE_LEARNING,",
        "    sendStatsToTeam: false,",
        "  }),"
      ),
      "",
    ],
  ]);

  edit("src/rules.js", [
    [
      L(
        "    testBuildFeatures: {",
        "      ...DEFAULT_CONFIG.testBuildFeatures,",
        "      ...(config.testBuildFeatures || {}),",
        "    },"
      ),
      "",
    ],
    ["      testBuildFeatures: { ...state.config.testBuildFeatures },\n", ""],
  ]);

  edit("src/ui.js", [
    ['import { ADAPTIVE_LEARNING } from "./flavor.js";\n', ""],
    [
      L(
        "        testBuildFeatures: {",
        "          ...DEFAULT_CONFIG.testBuildFeatures,",
        "          adaptiveLearning: Boolean(ADAPTIVE_LEARNING && this.settings.adaptiveLearning !== false),",
        "        },"
      ),
      "",
    ],
  ]);

  // 3b. Store flavor gates Online Host/Join behind Play Billing ($0.99 online_unlock).
  edit("src/online-gate.js", [
    ["export const ONLINE_UNLOCK_FREE = true;", "export const ONLINE_UNLOCK_FREE = false;"],
  ]);

  // 4. Service worker must not precache removed files.
  edit("sw.js", [
    ['  "./src/flavor.js",\n', ""],
    ['  "./src/adaptive-bridge.js",\n', ""],
    ['  "./src/internal-features.js",\n', ""],
  ]);

  // 5. Fail the build if any learning-related reference survives in game sources (excluding vendored Firebase SDK).
  const forbidden = /learn|weights|adaptive|exportStats|testBuildFeatures|onChoice|loadBotWeights|COMBO_POLICY|FACE_UP_SET_POLICY|INTERNAL_ONLY|flavor\.js|hardLadderTier|moveLog|recordBotMoveLog|loadBotMoveLogs|MOVELOG/i;
  const strictAllBundle = /\b(loadBotWeights|exportStats|ADAPTIVE_LEARNING)\b/;
  const problems = [];
  for (const omitted of ["src/internal-features.js", "src/adaptive-bridge.js", "src/flavor.js"]) {
    if (fs.existsSync(path.join(destDir, omitted))) problems.push("Omitted file still exists: " + omitted);
  }
  (function scan(dir) {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) { scan(p); continue; }
      const rel = path.relative(destDir, p).replace(/\\/g, "/");
      const isVendoredFirebase = rel.startsWith("vendor/firebase/");
      if (!isVendoredFirebase && forbidden.test(rel)) problems.push(rel);
      if (/\.(js|css|html|json|webmanifest)$/.test(e.name)) {
        const lines = fs.readFileSync(p, "utf8").split("\n");
        lines.forEach((line, i) => {
          if (!isVendoredFirebase && forbidden.test(line)) {
            problems.push(rel + ":" + (i + 1) + ": " + line.trim());
          }
          if (strictAllBundle.test(line)) {
            problems.push("STRICT " + rel + ":" + (i + 1) + ": " + line.trim());
          }
        });
      }
    }
  })(destDir);
  if (problems.length) {
    fs.rmSync(destDir, { recursive: true, force: true });
    throw new Error("Store build still contains learner references:\n" + problems.join("\n"));
  }
}

console.log("Built " + flavor + " web bundle -> " + destDir);
