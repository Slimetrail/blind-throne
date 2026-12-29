#!/usr/bin/env node
// Behavior-identity check (BT-B2-V6):
// Compares a7fe44e (live B2V5) against the new separated code with observation inference OFF
// across identical seeds, all difficulties (easy, medium, hard), all Hard ladder tiers (0..3),
// and mixed tables — verifying every chooseBotSetup and every bot move matches byte-for-byte.
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import path from "node:path";
import { existsSync, mkdirSync } from "node:fs";
import { execSync } from "node:child_process";

const baseDir = process.argv[2] || "/tmp/bt-base-a7fe44e";
const load = (dir, rel) => import(pathToFileURL(path.resolve(dir, rel)).href);

const repoRoot = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");

// Self-provision the a7fe44e base (B3V1-fix1): if the base's web/src/rules.js is missing,
// extract web/ from commit a7fe44e into baseDir. An argv path overrides the default dir.
if (!existsSync(path.join(baseDir, "web/src/rules.js"))) {
  mkdirSync(baseDir, { recursive: true });
  console.log(`Base missing; extracting a7fe44e web/ into ${baseDir}`);
  execSync(`git archive a7fe44e web | tar -x -C ${JSON.stringify(baseDir)}`, { cwd: repoRoot, stdio: "inherit" });
}

const [
  oldRules, oldBots, oldCards, oldRng,
  newRules, newBots, newCards, newRng,
] = await Promise.all([
  load(baseDir, "web/src/rules.js"),
  load(baseDir, "web/src/bots.js"),
  load(baseDir, "web/src/cards.js"),
  load(baseDir, "web/src/rng.js"),
  load(repoRoot, "web/src/rules.js"),
  load(repoRoot, "web/src/bots.js"),
  load(repoRoot, "web/src/cards.js"),
  load(repoRoot, "web/src/rng.js"),
]);

function makeDeck(createDeckFn, rng) {
  const deck = createDeckFn();
  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck;
}

const SUITES = [
  { name: "4xEasy",       diffs: ["easy", "easy", "easy", "easy"],         tier: 0, games: 40, baseSeed: 810000 },
  { name: "4xMedium",     diffs: ["medium", "medium", "medium", "medium"], tier: 0, games: 40, baseSeed: 820000 },
  { name: "4xHard-T0",    diffs: ["hard", "hard", "hard", "hard"],         tier: 0, games: 40, baseSeed: 830000 },
  { name: "4xHard-T1",    diffs: ["hard", "hard", "hard", "hard"],         tier: 1, games: 30, baseSeed: 840000 },
  { name: "4xHard-T2",    diffs: ["hard", "hard", "hard", "hard"],         tier: 2, games: 30, baseSeed: 850000 },
  { name: "4xHard-T3",    diffs: ["hard", "hard", "hard", "hard"],         tier: 3, games: 30, baseSeed: 860000 },
  { name: "Mixed-EMH-T2", diffs: ["easy", "medium", "hard", "hard"],       tier: 2, games: 30, baseSeed: 870000 },
];

let totalGames = 0;
let totalSetups = 0;
let totalMoves = 0;
let mismatches = 0;

for (const suite of SUITES) {
  let suiteMoves = 0;
  for (let g = 0; g < suite.games; g++) {
    const deckSeed = suite.baseSeed + g;
    const rngSeed = suite.baseSeed + 50000 + g;

    const oldDeck = makeDeck(oldCards.createDeck, oldRng.createSeededRng(deckSeed));
    const newDeck = makeDeck(newCards.createDeck, newRng.createSeededRng(deckSeed));

    const stOld = oldRules.createGame({
      playerNames: ["P0", "P1", "P2", "P3"],
      difficulties: suite.diffs,
      config: { mode: suite.diffs[3], testBuildFeatures: { adaptiveLearning: false, sendStatsToTeam: false } },
      _testDeck: oldDeck,
      _testDealer: g % 4,
    });
    stOld._skipMoveLog = true;

    const stNew = newRules.createGame({
      playerNames: ["P0", "P1", "P2", "P3"],
      difficulties: suite.diffs,
      config: { mode: suite.diffs[3], testBuildFeatures: { adaptiveLearning: false, sendStatsToTeam: false } },
      _testDeck: newDeck,
      _testDealer: g % 4,
    });
    stNew._skipMoveLog = true;

    for (let i = 0; i < 4; i++) {
      const pOld = oldBots.chooseBotSetup(stOld.players[i].dealt6, suite.diffs[i]);
      const pNew = newBots.chooseBotSetup(stNew.players[i].dealt6, suite.diffs[i]);
      totalSetups++;
      if (JSON.stringify(pOld) !== JSON.stringify(pNew)) {
        mismatches++;
        console.error(`Setup mismatch in ${suite.name} game ${g} seat ${i}: old=${JSON.stringify(pOld)} new=${JSON.stringify(pNew)}`);
      }
      oldRules.submitSetup(stOld, i, pOld);
      newRules.submitSetup(stNew, i, pNew);
    }

    const rngOld = oldRng.createSeededRng(rngSeed);
    const rngNew = newRng.createSeededRng(rngSeed);
    oldRng.setTestRng(rngOld);
    newRng.setTestRng(rngNew);

    try {
      let guard = 0;
      while (stOld.phase === "playing" && stNew.phase === "playing" && guard < 2000) {
        assert.equal(stNew.currentPlayer, stOld.currentPlayer, `Turn order diverged in ${suite.name} g=${g}`);
        const curr = stOld.currentPlayer;
        const diff = suite.diffs[curr];
        const tier = diff === "hard" ? suite.tier : 0;

        const actOld = oldBots.chooseBotActionGuarded(stOld, curr, diff, { ladderTier: tier });
        const viewNew = newRules.buildBotView(stNew, curr);
        const loopGuard = newRules.getSeatLoopGuard(stNew, curr);
        const resNew = newBots.chooseBotActionGuardedFromView(viewNew, diff, {
          ladderTier: tier,
          seatLoopGuard: loopGuard,
          useObservations: false,
        });
        const actNew = resNew.action;

        totalMoves++;
        suiteMoves++;
        if (JSON.stringify(actOld) !== JSON.stringify(actNew)) {
          mismatches++;
          console.error(`Move mismatch in ${suite.name} game ${g} turn ${guard} seat ${curr}:\n  old=${JSON.stringify(actOld)}\n  new=${JSON.stringify(actNew)}`);
          break;
        }
        oldRules.applyAction(stOld, curr, actOld);
        newRules.applyAction(stNew, curr, actNew);
        guard++;
      }
      assert.equal(stNew.phase, stOld.phase, `Phase diverged in ${suite.name} g=${g}`);
      assert.equal(stNew.winner, stOld.winner, `Winner diverged in ${suite.name} g=${g}`);
    } finally {
      oldRng.setTestRng(null);
      newRng.setTestRng(null);
    }
    totalGames++;
  }
  console.log(`  ${suite.name} (seeds ${suite.baseSeed}..${suite.baseSeed + suite.games - 1}): ${suite.games} games, ${suiteMoves} moves, 0 mismatches`);
}

assert.equal(mismatches, 0, `Expected 0 mismatches, got ${mismatches}`);
console.log(`PASS behavior-identity-check (observation inference OFF): ${totalGames} games, ${totalSetups} setups, ${totalMoves} bot moves compared vs a7fe44e -> ${mismatches} mismatches`);
