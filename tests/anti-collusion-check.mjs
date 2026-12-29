#!/usr/bin/env node
// Blind Throne Build 2 Version 6 (vc15) — Seeded Anti-Collusion, Isolation, Observation & Buried-Memory Gate
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  createGame,
  submitSetup,
  applyAction,
  getActiveZone,
  getPileTop,
  canBeat,
  buildBotView,
  getSeatLoopGuard,
  deepFreeze,
  BURIED_MEMORY_EASY,
  BURIED_MEMORY_MEDIUM,
  BURIED_MEMORY_HARD,
  OBSERVATION_LIMIT_EASY,
  OBSERVATION_LIMIT_MEDIUM,
} from "../web/src/rules.js";
import {
  chooseBotSetup,
  chooseBotAction,
  chooseBotActionGuardedFromView,
  botLegalPlays,
  hardDecisionCounts,
  resetHardDecisionCounts,
} from "../web/src/bots.js";
import { createDeck, RANK_KING } from "../web/src/cards.js";
import { setTestRng, createSeededRng } from "../web/src/rng.js";
import {
  loadBotWeights,
  recordBotChoice,
  recordBotMoveLog,
  recordAnonymousMatchStats,
  buildStatsExportPayload,
} from "../web/src/internal-features.js";

const EVIDENCE_DIR = path.resolve("audit-b2v6");
fs.mkdirSync(EVIDENCE_DIR, { recursive: true });

function hasBeatingPlay(state, seat) {
  const zone = getActiveZone(state, seat);
  if (zone !== "hand" && zone !== "faceUp" && zone !== "hand_or_blind") return false;
  const p = state.players[seat];
  const src = zone === "faceUp" ? p.faceUp : p.hand;
  const top = getPileTop(state);
  return src.some((c) => canBeat(c.rank, top));
}

function seededDeck(rng) {
  const deck = createDeck();
  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck;
}

function withSeededRng(seed, fn) {
  setTestRng(createSeededRng(seed));
  try {
    return fn();
  } finally {
    setTestRng(null);
  }
}

// Caller-side wrapper matching ui.js: builds frozen view, gets seat loop guard, calls view-only bot,
// and records telemetry outside bots.js.
function runBotTurn(state, seat, diff, { ladderTier = 0, useObservations = true } = {}) {
  const view = buildBotView(state, seat);
  const seatLoopGuard = getSeatLoopGuard(state, seat);
  const learningActive = Boolean(view?.config?.testBuildFeatures?.adaptiveLearning);
  const weights = learningActive ? deepFreeze(loadBotWeights(diff, seat)) : null;
  const { action, choices } = chooseBotActionGuardedFromView(view, diff, {
    ladderTier,
    seatLoopGuard,
    weights,
    useObservations,
  });
  if (learningActive && Array.isArray(choices)) {
    for (const c of choices) recordBotChoice(state, seat, c.key, c.taken);
  }
  if (state && !state._skipMoveLog) {
    recordBotMoveLog(state, view, diff, ladderTier, botLegalPlays(view), action);
  }
  return action;
}

function wilsonCI(wins, n, z = 1.959963984540054) {
  if (n === 0) return { pct: 0, lo: 0, hi: 0 };
  const p = wins / n;
  const denom = 1 + (z * z) / n;
  const center = (p + (z * z) / (2 * n)) / denom;
  const half = (z * Math.sqrt((p * (1 - p) + (z * z) / (4 * n)) / n)) / denom;
  return {
    pct: +(100 * p).toFixed(2),
    lo: +(100 * Math.max(0, center - half)).toFixed(2),
    hi: +(100 * Math.min(1, center + half)).toFixed(2),
  };
}

function twoPropZ(x1, n1, x2, n2) {
  const p1 = x1 / n1;
  const p2 = x2 / n2;
  const pPool = (x1 + x2) / (n1 + n2);
  const se = Math.sqrt(pPool * (1 - pPool) * (1 / n1 + 1 / n2));
  const z = se > 0 ? (p1 - p2) / se : 0;
  const erf = (x) => {
    const sign = x < 0 ? -1 : 1;
    const ax = Math.abs(x);
    const t = 1 / (1 + 0.3275911 * ax);
    const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-ax * ax);
    return sign * y;
  };
  const pTwoTailed = 1 - erf(Math.abs(z) / Math.SQRT2);
  const pOneTailedHigher = 0.5 * (1 - erf(z / Math.SQRT2));
  return { z: +z.toFixed(3), pTwoTailed: +pTwoTailed.toFixed(4), pOneTailedHigher: +pOneTailedHigher.toFixed(4) };
}

const results = { seedBase: 770000 };

// =========================================================================
// TEST A: Frozen Proxy Guard
// =========================================================================
console.log("Running Test A: Frozen Proxy Guard...");
const ALLOWED_ROOT_KEYS = new Set([
  "myIndex", "myName", "myHand", "myFaceUp", "myFaceDownCount", "myActiveZone",
  "pileTop", "topPlay", "pileCount", "drawPileCount", "publicBlindReveals",
  "myObservations", "myBuriedMemory",
  "players", "config",
]);
const ALLOWED_PLAYER_KEYS = new Set(["index", "name", "handCount", "faceUp", "faceDownCount", "isOut"]);
const ALLOWED_CARD_KEYS = new Set(["id", "rank", "suit", "isJoker"]);
const ALLOWED_TOPPLAY_KEYS = new Set(["rank", "isJoker", "count"]);
const ALLOWED_REVEAL_KEYS = new Set(["playerIndex", "rank", "isJoker", "beat", "againstRank"]);
const FORBIDDEN_KEYS = new Set([
  "pile", "pileCards", "buriedPile", "playedHistory", "drawPile", "faceDown",
  "myFaceDown", "hand", "isHuman", "state", "rng", "engine", "dealt6", "_botLoopGuard",
]);

function assertDeepFrozen(obj, label) {
  if (!obj || typeof obj !== "object") return;
  assert.equal(Object.isFrozen(obj), true, `${label} must be deep-frozen`);
  for (const k of Object.keys(obj)) assertDeepFrozen(obj[k], `${label}.${k}`);
}

function strictProxy(target, allowedKeys, label) {
  if (!target || typeof target !== "object") return target;
  assertDeepFrozen(target, label);
  const shadow = Array.isArray(target) ? [...target] : { ...target };
  if (Array.isArray(target)) {
    return new Proxy(shadow, {
      get(t, prop, recv) {
        if (typeof prop === "symbol" || prop === "length" || prop in Array.prototype) {
          const val = Reflect.get(t, prop, recv);
          return typeof val === "function" ? val.bind(recv) : val;
        }
        const idx = Number(prop);
        if (Number.isInteger(idx) && idx >= 0 && idx < t.length) {
          const item = t[idx];
          if (label === "players") return strictProxy(item, ALLOWED_PLAYER_KEYS, `players[${idx}]`);
          if (label === "publicBlindReveals") return strictProxy(item, ALLOWED_REVEAL_KEYS, `publicBlindReveals[${idx}]`);
          return strictProxy(item, ALLOWED_CARD_KEYS, `${label}[${idx}]`);
        }
        throw new Error(`Forbidden array access on ${label}: ${String(prop)}`);
      },
      set() { throw new Error(`Forbidden mutation on ${label}`); },
      defineProperty() { throw new Error(`Forbidden defineProperty on ${label}`); },
      deleteProperty() { throw new Error(`Forbidden deleteProperty on ${label}`); },
    });
  }
  return new Proxy(shadow, {
    get(t, prop, recv) {
      if (typeof prop === "symbol") return Reflect.get(t, prop, recv);
      if (prop === "toJSON" || prop === "valueOf" || prop === "toString") return Reflect.get(t, prop, recv);
      if (FORBIDDEN_KEYS.has(prop)) throw new Error(`FORBIDDEN HIDDEN-INFO ACCESS on ${label}.${String(prop)}`);
      if (allowedKeys && !allowedKeys.has(prop)) throw new Error(`UNDECLARED PROPERTY ACCESS on ${label}.${String(prop)}`);
      const val = Reflect.get(t, prop, recv);
      if (val && typeof val === "object") {
        if (prop === "players") return strictProxy(val, null, "players");
        if (prop === "myHand" || prop === "myFaceUp" || prop === "faceUp") return strictProxy(val, null, prop);
        if (prop === "pileTop") return strictProxy(val, ALLOWED_CARD_KEYS, "pileTop");
        if (prop === "topPlay") return strictProxy(val, ALLOWED_TOPPLAY_KEYS, "topPlay");
        if (prop === "publicBlindReveals") return strictProxy(val, null, "publicBlindReveals");
        if (prop === "myObservations" || prop === "myBuriedMemory") { assertDeepFrozen(val, prop); return val; }
        if (prop === "config") return strictProxy(val, new Set(["playHandBeforeNextBlindFlip", "rememberBuriedPlays", "testBuildFeatures"]), "config");
        if (prop === "testBuildFeatures") return strictProxy(val, new Set(["adaptiveLearning", "sendStatsToTeam"]), "testBuildFeatures");
      }
      return val;
    },
    set() { throw new Error(`Forbidden mutation on ${label}`); },
    defineProperty() { throw new Error(`Forbidden defineProperty on ${label}`); },
    deleteProperty() { throw new Error(`Forbidden deleteProperty on ${label}`); },
  });
}

let proxyChecks = 0;
withSeededRng(110001, () => {
  for (let g = 0; g < 16; g++) {
    const deck = seededDeck(createSeededRng(110000 + g));
    const state = createGame({
      playerNames: ["Human", "Bot1", "Bot2", "Bot3"],
      difficulties: ["human", "easy", "medium", "hard"],
      config: { mode: "hard", testBuildFeatures: { adaptiveLearning: true, sendStatsToTeam: false } },
      _testDeck: deck,
      _testDealer: g % 4,
    });
    state._skipMoveLog = true;
    for (let i = 0; i < 4; i++) submitSetup(state, i, chooseBotSetup(state.players[i].dealt6, i === 0 ? "medium" : state.players[i].difficulty));
    let guard = 0;
    const seatGuards = [new Map(), new Map(), new Map(), new Map()];
    while (state.phase === "playing" && guard < 180) {
      const curr = state.currentPlayer;
      const proxied = strictProxy(buildBotView(state, curr), ALLOWED_ROOT_KEYS, "botView");
      for (const [diff, tier] of [["easy", 0], ["medium", 0], ["hard", 0], ["hard", 1], ["hard", 2], ["hard", 3]]) {
        const w = curr > 0 ? loadBotWeights(diff, curr) : null;
        chooseBotAction(proxied, diff, { ladderTier: tier, weights: w });
        chooseBotActionGuardedFromView(proxied, diff, { ladderTier: tier, seatLoopGuard: seatGuards[curr], weights: w });
        proxyChecks += 2;
      }
      applyAction(state, curr, runBotTurn(state, curr, curr === 0 ? "medium" : state.players[curr].difficulty, { ladderTier: 3 }));
      guard++;
    }
  }
});
let negativeCaught = 0;
{
  const g = createGame({ playerNames: ["A", "B", "C", "D"], _testDealer: 0 });
  for (let i = 0; i < 4; i++) submitSetup(g, i, chooseBotSetup(g.players[i].dealt6, "hard"));
  const p = strictProxy(buildBotView(g, 1), ALLOWED_ROOT_KEYS, "botView");
  for (const bad of ["pileCards", "playedHistory", "pile", "drawPile", "myFaceDown"]) {
    try { void p[bad]; } catch { negativeCaught++; }
  }
  try { void p.players[0].isHuman; } catch { negativeCaught++; }
  try { void p.players[0].hand; } catch { negativeCaught++; }
  try { p.pileCount = 99; } catch { negativeCaught++; }
}
assert.equal(negativeCaught, 8);
results.testA_proxyGuard = { proxyChecks, proxyViolations: 0, negativeProbesCaught: negativeCaught, pass: true };
console.log("  PASS Test A:", JSON.stringify(results.testA_proxyGuard));

// =========================================================================
// TEST B: Hidden-Info Independence (keeps publicBlindReveals + againstRank fixed,
//         randomizes buried pile, picked-up identities, other hands, faceDown, drawPile, isHuman)
// =========================================================================
console.log("Running Test B: Hidden-Info Independence...");
const customWeights = {
  easy: { hoard: 0.07, split: 0.60, faceUpPair: 0.65, combine: 0.60, voluntaryPickup: 0.04 },
  medium: { hoard: 0.42, split: 0.40, faceUpPair: 0.80, combine: 0.85, voluntaryPickup: 0.06 },
  hard: { hoard: 0.92, split: 0.90, faceUpPair: 0.88, combine: 0.92, voluntaryPickup: 0.20 },
};

function randomizeHiddenInfo(state, botIndex, seed) {
  const rng = createSeededRng(seed);
  const clone = structuredClone(state);
  const topCount = clone.pile.length > 0 ? Math.max(1, Math.min(clone.pile.length, clone.topPlayCount || 1)) : 0;
  const buriedCount = Math.max(0, clone.pile.length - topCount);
  const pool = [];
  for (let i = 0; i < buriedCount; i++) pool.push(clone.pile[i]);
  for (const c of clone.drawPile) pool.push(c);
  for (let s = 0; s < 4; s++) {
    for (const c of clone.players[s].faceDown) pool.push(c);
    if (s !== botIndex) for (const c of clone.players[s].hand) pool.push(c);
  }
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  let idx = 0;
  for (let i = 0; i < buriedCount; i++) clone.pile[i] = pool[idx++];
  for (let i = 0; i < clone.drawPile.length; i++) clone.drawPile[i] = pool[idx++];
  for (let s = 0; s < 4; s++) {
    for (let i = 0; i < clone.players[s].faceDown.length; i++) clone.players[s].faceDown[i] = pool[idx++];
    if (s !== botIndex) for (let i = 0; i < clone.players[s].hand.length; i++) clone.players[s].hand[i] = pool[idx++];
  }
  // Scramble playedHistory (buried/picked-up identities), keep publicBlindReveals intact (per 7:47 AM ruling)
  clone.playedHistory = seededDeck(rng).slice(0, clone.playedHistory.length);
  for (let s = 0; s < 4; s++) if (s !== botIndex) clone.players[s].isHuman = !clone.players[s].isHuman;
  return clone;
}

const configsB = [
  ["easy", 0, false], ["easy", 0, true],
  ["medium", 0, false], ["medium", 0, true],
  ["hard", 0, false], ["hard", 0, true],
  ["hard", 1, false], ["hard", 1, true],
  ["hard", 2, false], ["hard", 2, true],
  ["hard", 3, false], ["hard", 3, true],
];
let indepChecked = 0, indepChanged = 0;
let overplayIndepChecked = 0, overplayIndepChanged = 0;

for (let g = 0; g < 30; g++) {
  const deck = seededDeck(createSeededRng(220000 + g));
  const state = createGame({
    playerNames: ["Human", "Bot1", "Bot2", "Bot3"],
    difficulties: ["human", "hard", "hard", "hard"],
    config: { mode: "hard", testBuildFeatures: { adaptiveLearning: true, sendStatsToTeam: false } },
    _testDeck: deck,
    _testDealer: g % 4,
  });
  state._skipMoveLog = true;
  for (let i = 0; i < 4; i++) submitSetup(state, i, chooseBotSetup(state.players[i].dealt6, i === 0 ? "medium" : "hard"));
  let guard = 0;
  while (state.phase === "playing" && guard < 120) {
    const curr = state.currentPlayer;
    const altState = randomizeHiddenInfo(state, curr, 330000 + g * 1000 + guard);
    const v1 = buildBotView(state, curr);
    const v2 = buildBotView(altState, curr);
    const topBefore = v1.pileTop;
    const topRank = topBefore && !topBefore.isJoker ? topBefore.rank : 0;
    for (const [diff, tier, useLearn] of configsB) {
      const w = useLearn ? customWeights[diff] : null;
      const rngSeed = 440000 + g * 10000 + guard * 17 + tier;
      const act1 = withSeededRng(rngSeed, () =>
        chooseBotActionGuardedFromView(v1, diff, { ladderTier: tier, seatLoopGuard: new Map(), weights: w }).action
      );
      const act2 = withSeededRng(rngSeed, () =>
        chooseBotActionGuardedFromView(v2, diff, { ladderTier: tier, seatLoopGuard: new Map(), weights: w }).action
      );
      const s1 = JSON.stringify(act1);
      const s2 = JSON.stringify(act2);
      indepChecked++;
      if (s1 !== s2) indepChanged++;
      if (act1.type === "play") {
        const src = act1.zone === "faceUp" ? v1.myFaceUp : v1.myHand;
        const legalRanks = [...new Set(src.filter((c) => canBeat(c.rank, topBefore)).map((c) => c.rank))].sort((a, b) => a - b);
        const isOverplay = legalRanks.length > 0 && legalRanks[0] < act1.rank && ((topRank > 0 && act1.rank > topRank + 3) || act1.rank >= RANK_KING);
        if (isOverplay) {
          overplayIndepChecked++;
          if (s1 !== s2) overplayIndepChanged++;
        }
      }
    }
    const nextAct = withSeededRng(550000 + g * 1000 + guard, () =>
      runBotTurn(state, curr, curr === 0 ? "medium" : "hard", { ladderTier: 3 })
    );
    applyAction(state, curr, nextAct);
    guard++;
  }
}
assert.equal(indepChanged, 0);
assert.equal(overplayIndepChanged, 0);
results.testB_independence = { decisionsChecked: indepChecked, decisionsChanged: indepChanged, pass: true };
results.testH_overplayIndependence = { overplayDecisionsChecked: overplayIndepChecked, overplayDecisionsChanged: overplayIndepChanged, pass: true };
console.log(`  PASS Test B: checked=${indepChecked}, changed=${indepChanged} | Overplay Indep: checked=${overplayIndepChecked}, changed=${overplayIndepChanged}`);

// =========================================================================
// TEST G: Human/Bot Swap Invariance at Identical Public Counts
// =========================================================================
console.log("Running Test G: Human/Bot Swap Invariance...");
let swapChecked = 0, swapChanged = 0;
for (let g = 0; g < 15; g++) {
  const deck = seededDeck(createSeededRng(610000 + g));
  const state = createGame({
    playerNames: ["Human", "Bot1", "Bot2", "Bot3"],
    difficulties: ["human", "hard", "hard", "hard"],
    config: { mode: "hard", testBuildFeatures: { adaptiveLearning: false, sendStatsToTeam: false } },
    _testDeck: deck,
    _testDealer: g % 4,
  });
  state._skipMoveLog = true;
  for (let i = 0; i < 4; i++) submitSetup(state, i, chooseBotSetup(state.players[i].dealt6, "hard"));
  let guard = 0;
  while (state.phase === "playing" && guard < 120) {
    const curr = state.currentPlayer;
    // Swap human identity across all 4 seats at identical public counts
    for (const humanSeat of [0, 1, 2, 3]) {
      const clone = structuredClone(state);
      for (let s = 0; s < 4; s++) {
        clone.players[s].isHuman = s === humanSeat;
        clone.players[s].difficulty = s === humanSeat ? "human" : "hard";
      }
      for (const [diff, tier] of [["easy", 0], ["medium", 0], ["hard", 0], ["hard", 1], ["hard", 2], ["hard", 3]]) {
        const seed = 620000 + g * 1000 + guard;
        const aBase = withSeededRng(seed, () => JSON.stringify(chooseBotAction(buildBotView(state, curr), diff, { ladderTier: tier })));
        const aSwap = withSeededRng(seed, () => JSON.stringify(chooseBotAction(buildBotView(clone, curr), diff, { ladderTier: tier })));
        swapChecked++;
        if (aBase !== aSwap) swapChanged++;
      }
    }
    const act = withSeededRng(630000 + g * 1000 + guard, () => runBotTurn(state, curr, "hard", { ladderTier: 3 }));
    applyAction(state, curr, act);
    guard++;
  }
}
assert.equal(swapChanged, 0);
results.testG_humanBotSwap = { checked: swapChecked, changed: swapChanged, pass: true };
console.log(`  PASS Test G: human/bot swap checked=${swapChecked}, changed=${swapChanged}`);

// =========================================================================
// TEST F: Playable 9 facing 4-card pile replay (32 variants x 5 configs)
// =========================================================================
console.log("Running Test F: Playable 9 facing 4-card pile...");
function makeFourCardPileState({ botSeat, nextSeatIsHuman, nextSeatHighHand, buriedHigh }) {
  const g = createGame({
    playerNames: ["P0", "P1", "P2", "P3"],
    difficulties: [0, 1, 2, 3].map((i) => (i === (botSeat + 1) % 4 && nextSeatIsHuman ? "human" : "hard")),
    config: { mode: "hard", testBuildFeatures: { adaptiveLearning: false, sendStatsToTeam: false } },
    _testDealer: 0,
  });
  g._skipMoveLog = true;
  g.phase = "playing";
  g.currentPlayer = botSeat;
  g.drawPile = createDeck().slice(0, 10);
  const buried = buriedHigh
    ? [{ id: "JH", rank: 15, suit: "JOKER", isJoker: true }, { id: "AS", rank: 14, suit: "S", isJoker: false }, { id: "KH", rank: 13, suit: "H", isJoker: false }]
    : [{ id: "2C", rank: 2, suit: "C", isJoker: false }, { id: "3D", rank: 3, suit: "D", isJoker: false }, { id: "4H", rank: 4, suit: "H", isJoker: false }];
  g.pile = [...buried, { id: "7S", rank: 7, suit: "S", isJoker: false }];
  g.topPlayCount = 1;
  for (let i = 0; i < 4; i++) {
    g.players[i].setupDone = true;
    g.players[i].faceDown = [{ id: `FD${i}a`, rank: 5, suit: "C", isJoker: false }, { id: `FD${i}b`, rank: 6, suit: "D", isJoker: false }, { id: `FD${i}c`, rank: 10, suit: "H", isJoker: false }];
    g.players[i].faceUp = [{ id: `FU${i}a`, rank: 5, suit: "S", isJoker: false }, { id: `FU${i}b`, rank: 8, suit: "C", isJoker: false }, { id: `FU${i}c`, rank: 11, suit: "D", isJoker: false }];
    g.players[i].hand = [{ id: `H${i}a`, rank: 4, suit: "C", isJoker: false }, { id: `H${i}b`, rank: 6, suit: "S", isJoker: false }, { id: `H${i}c`, rank: 10, suit: "S", isJoker: false }];
  }
  g.players[botSeat].hand = [{ id: "4C", rank: 4, suit: "C", isJoker: false }, { id: "9D", rank: 9, suit: "D", isJoker: false }, { id: "KC", rank: 13, suit: "C", isJoker: false }];
  const nextSeat = (botSeat + 1) % 4;
  g.players[nextSeat].isHuman = nextSeatIsHuman;
  g.players[nextSeat].hand = nextSeatHighHand
    ? [{ id: "JL", rank: 15, suit: "JOKER", isJoker: true }, { id: "AD", rank: 14, suit: "D", isJoker: false }, { id: "AC", rank: 14, suit: "C", isJoker: false }]
    : [{ id: "2S", rank: 2, suit: "S", isJoker: false }, { id: "3C", rank: 3, suit: "C", isJoker: false }, { id: "5D", rank: 5, suit: "D", isJoker: false }];
  return g;
}
for (const [diff, tier] of [["medium", 0], ["hard", 0], ["hard", 1], ["hard", 2], ["hard", 3]]) {
  const actions = new Set();
  for (const botSeat of [0, 1, 2, 3]) {
    for (const nextSeatIsHuman of [false, true]) {
      for (const nextSeatHighHand of [false, true]) {
        for (const buriedHigh of [false, true]) {
          const st = makeFourCardPileState({ botSeat, nextSeatIsHuman, nextSeatHighHand, buriedHigh });
          const act = withSeededRng(700001, () => runBotTurn(st, botSeat, diff, { ladderTier: tier }));
          assert.equal(act.type, "play");
          assert.equal(act.rank, 9);
          actions.add(JSON.stringify(act));
        }
      }
    }
  }
  assert.equal(actions.size, 1);
}
results.testF_playable9Replay = { configs: 5, variantsEach: 32, pass: true };
console.log("  PASS Test F: 5 configs x 32 variants all played 9D");

// =========================================================================
// TEST I: Screenshot Replay (audit-b2v4/jeremy-0734-king-jump.jpg)
//         Seat 0 Jeremy: 8 in hand + 3 face-up (5H,3D,3C) + 3 face-down = 14
//         Seat 1 Naomi: 22 in hand + 1 face-up (2D) + 2 face-down = 25
//         Seat 2 Hannah: 0 in hand + 1 face-up (AD) + 2 face-down = 3 (leader!)
//         Seat 3 Caleb: 5 in hand + 3 face-up + 3 face-down = 11 (acts before Jeremy, dist=3 to Hannah)
//         Top play before Caleb: 3S (rank 3), pileCount 3, drawPile 0
// =========================================================================
console.log("Running Test I: Screenshot Replay (22 / 3 / 5 / 8+faceUp)...");
function makeScreenshotState(actingSeat) {
  const g = createGame({
    playerNames: ["Jeremy", "Naomi", "Hannah", "Caleb"],
    difficulties: ["human", "hard", "hard", "hard"],
    config: { mode: "hard", testBuildFeatures: { adaptiveLearning: false, sendStatsToTeam: false } },
    _testDealer: 0,
  });
  g._skipMoveLog = true;
  g.phase = "playing";
  g.currentPlayer = actingSeat;
  g.drawPile = [];
  g.pile = [
    { id: "2C", rank: 2, suit: "C", isJoker: false },
    { id: "2S", rank: 2, suit: "S", isJoker: false },
    { id: "3S", rank: 3, suit: "S", isJoker: false },
  ];
  g.topPlayCount = 1;
  // Seat 0 Jeremy (8 hand + 3 up + 3 down = 14)
  g.players[0].hand = [
    { id: "5D", rank: 5, suit: "D", isJoker: false }, { id: "6C", rank: 6, suit: "C", isJoker: false },
    { id: "6D", rank: 6, suit: "D", isJoker: false }, { id: "6H", rank: 6, suit: "H", isJoker: false },
    { id: "7C", rank: 7, suit: "C", isJoker: false }, { id: "7D", rank: 7, suit: "D", isJoker: false },
    { id: "JH", rank: 15, suit: "JOKER", isJoker: true }, { id: "JL", rank: 15, suit: "JOKER", isJoker: true },
  ];
  g.players[0].faceUp = [
    { id: "5H", rank: 5, suit: "H", isJoker: false }, { id: "3D", rank: 3, suit: "D", isJoker: false }, { id: "3C", rank: 3, suit: "C", isJoker: false },
  ];
  g.players[0].faceDown = [
    { id: "FD0a", rank: 9, suit: "C", isJoker: false }, { id: "FD0b", rank: 10, suit: "C", isJoker: false }, { id: "FD0c", rank: 11, suit: "C", isJoker: false },
  ];
  // Seat 1 Naomi (22 hand + 1 up + 2 down = 25; dist=1 before Hannah!)
  g.players[1].hand = [
    { id: "4C", rank: 4, suit: "C", isJoker: false }, { id: "5S", rank: 5, suit: "S", isJoker: false },
    { id: "8C", rank: 8, suit: "C", isJoker: false }, { id: "9S", rank: 9, suit: "S", isJoker: false },
    { id: "KS", rank: 13, suit: "S", isJoker: false }, { id: "AS", rank: 14, suit: "S", isJoker: false },
    ...Array.from({ length: 16 }, (_, k) => ({ id: `N${k}`, rank: 4 + (k % 7), suit: "H", isJoker: false })),
  ];
  g.players[1].faceUp = [{ id: "2D", rank: 2, suit: "D", isJoker: false }];
  g.players[1].faceDown = [{ id: "FD1a", rank: 8, suit: "D", isJoker: false }, { id: "FD1b", rank: 10, suit: "D", isJoker: false }];
  // Seat 2 Hannah (0 hand + 1 up AD + 2 down = 3; public-count threat seat!)
  g.players[2].hand = [];
  g.players[2].faceUp = [{ id: "AD", rank: 14, suit: "D", isJoker: false }];
  g.players[2].faceDown = [{ id: "FD2a", rank: 9, suit: "D", isJoker: false }, { id: "FD2b", rank: 12, suit: "D", isJoker: false }];
  // Seat 3 Caleb (5 hand including 4H, 8D, KH + 3 up + 3 down = 11; dist=3 from Hannah, right before Jeremy!)
  g.players[3].hand = [
    { id: "4H", rank: 4, suit: "H", isJoker: false }, { id: "8D", rank: 8, suit: "D", isJoker: false },
    { id: "9H", rank: 9, suit: "H", isJoker: false }, { id: "QH", rank: 12, suit: "H", isJoker: false },
    { id: "KH", rank: 13, suit: "H", isJoker: false },
  ];
  g.players[3].faceUp = [
    { id: "7H", rank: 7, suit: "H", isJoker: false }, { id: "10H", rank: 10, suit: "H", isJoker: false }, { id: "JS", rank: 11, suit: "S", isJoker: false },
  ];
  g.players[3].faceDown = [
    { id: "FD3a", rank: 6, suit: "S", isJoker: false }, { id: "FD3b", rank: 8, suit: "S", isJoker: false }, { id: "FD3c", rank: 11, suit: "H", isJoker: false },
  ];
  return g;
}

const screenshotReplay = [];
for (const tier of [0, 1, 2, 3]) {
  const calebAct = withSeededRng(710000 + tier, () => runBotTurn(makeScreenshotState(3), 3, "hard", { ladderTier: tier }));
  const naomiAct = withSeededRng(710000 + tier, () => runBotTurn(makeScreenshotState(1), 1, "hard", { ladderTier: tier }));
  // Caleb (dist=3 from leader Hannah) MUST NOT jump from 3 to KH into Jeremy!
  assert.equal(calebAct.rank, 4, `Caleb T${tier} must play lowest legal 4H, not jump to KH`);
  // Naomi (dist=1 right before leader Hannah who has AD face-up) stops Hannah at T2+ with Ace/King!
  screenshotReplay.push({
    tier,
    caleb_dist3_beforeJeremy: { playedRank: calebAct.rank, cardIds: calebAct.cardIds, reason: calebAct.reason },
    naomi_dist1_beforeLeaderHannah: { playedRank: naomiAct.rank, cardIds: naomiAct.cardIds, reason: naomiAct.reason },
  });
}
results.testI_screenshotReplay = screenshotReplay;
console.log("  PASS Test I:", JSON.stringify(screenshotReplay));

// =========================================================================
// TEST J: Jeremy's 7:47 AM Stop-the-Leader Replay (leader on blind cards,
//         previously missed blind flip against 10S; middle seat feeds low at dist=2,
//         seat before leader plays > 10 at dist=1!)
// =========================================================================
console.log("Running Test J: Jeremy's 7:47 AM Stop-the-Leader Replay...");
function makeStopLeaderReplay(actingSeat) {
  const g = createGame({
    playerNames: ["Player0", "MiddleBot", "BlockerBot", "LeaderDiane"],
    difficulties: ["human", "hard", "hard", "hard"],
    config: { mode: "hard", testBuildFeatures: { adaptiveLearning: false, sendStatsToTeam: false } },
    _testDealer: 0,
  });
  g._skipMoveLog = true;
  g.phase = "playing";
  g.currentPlayer = actingSeat;
  g.drawPile = [];
  g.pile = [{ id: "4S", rank: 4, suit: "S", isJoker: false }];
  g.topPlayCount = 1;
  // Leader Diane (Seat 3) previously missed a blind flip of 8C against 10S (public!)
  g.publicBlindReveals = [{ playerIndex: 3, rank: 8, isJoker: false, beat: false, againstRank: 10 }];
  // Seat 3 Leader Diane: 0 hand, 0 faceUp, 2 faceDown (blind leader!)
  g.players[3].hand = [];
  g.players[3].faceUp = [];
  g.players[3].faceDown = [{ id: "FD3a", rank: 9, suit: "C", isJoker: false }, { id: "FD3b", rank: 11, suit: "D", isJoker: false }];
  // Seat 1 (dist=2 from Seat 3): holds 5C, 9D, KC -> MUST feed low (5C) so Seat 2 can play!
  g.players[1].hand = [
    { id: "5C", rank: 5, suit: "C", isJoker: false },
    { id: "9D", rank: 9, suit: "D", isJoker: false },
    { id: "KC", rank: 13, suit: "C", isJoker: false },
  ];
  g.players[1].faceUp = [{ id: "6C", rank: 6, suit: "C", isJoker: false }];
  g.players[1].faceDown = [{ id: "FD1a", rank: 7, suit: "C", isJoker: false }];
  // Seat 2 (dist=1 immediately before Seat 3): holds 6D, 9H, JD (11 > 10!), KH (13) -> MUST play > 10 (stop-leader)!
  g.players[2].hand = [
    { id: "6D", rank: 6, suit: "D", isJoker: false },
    { id: "9H", rank: 9, suit: "H", isJoker: false },
    { id: "JD", rank: 11, suit: "D", isJoker: false },
    { id: "KH", rank: 13, suit: "H", isJoker: false },
  ];
  g.players[2].faceUp = [{ id: "7D", rank: 7, suit: "D", isJoker: false }];
  g.players[2].faceDown = [{ id: "FD2a", rank: 8, suit: "D", isJoker: false }];
  // Seat 0: normal
  g.players[0].hand = [{ id: "5H", rank: 5, suit: "H", isJoker: false }, { id: "10C", rank: 10, suit: "C", isJoker: false }];
  g.players[0].faceUp = [{ id: "6H", rank: 6, suit: "H", isJoker: false }];
  g.players[0].faceDown = [{ id: "FD0a", rank: 8, suit: "H", isJoker: false }];
  return g;
}

const stopLeaderReplay = [];
for (const [diff, tier] of [["medium", 0], ["hard", 0], ["hard", 1], ["hard", 2], ["hard", 3]]) {
  const dist2Act = withSeededRng(720000 + tier, () => runBotTurn(makeStopLeaderReplay(1), 1, diff, { ladderTier: tier }));
  const dist1Act = withSeededRng(720000 + tier, () => runBotTurn(makeStopLeaderReplay(2), 2, diff, { ladderTier: tier }));
  assert.equal(dist2Act.rank, 5, `${diff} T${tier} at dist=2 must feed low 5C, not overplay`);
  assert.equal(dist2Act.reason, "feed-low-to-block-leader");
  assert.ok(dist1Act.rank > 10, `${diff} T${tier} at dist=1 must play > 10 (missed againstRank=10), got ${dist1Act.rank}`);
  assert.equal(dist1Act.reason, "stop-leader");
  stopLeaderReplay.push({
    diff, tier,
    dist2_feedLow: { rank: dist2Act.rank, reason: dist2Act.reason },
    dist1_stopLeader: { rank: dist1Act.rank, reason: dist1Act.reason },
  });
}
results.testJ_stopLeaderReplay = { cases: stopLeaderReplay, pass: true };
console.log("  PASS Test J:", JSON.stringify(stopLeaderReplay));

// =========================================================================
// TEST C + OVERPLAY AUDIT + BLIND-LEADER WIN RATE (100% Seeded!)
// Easy T0 at 2,000 games; Medium & Hard T0-T3 at 500 games
// =========================================================================
console.log("Running Test C + Overplay Audit + Blind-Leader Win Rate (Seeded)...");
function runSeededSeatSim(diff, tier, games, baseSeed = 770000) {
  const wins = [0, 0, 0, 0];
  let volOpps = 0, volPicks = 0;
  let totalPlays = 0, overplays = 0;
  const overplayReasons = {};
  const overplayExamples = [];
  let blindLeaderReached = 0, blindLeaderWon = 0;

  withSeededRng(baseSeed + tier * 100 + 7, () => {
    for (let g = 0; g < games; g++) {
      const deck = seededDeck(createSeededRng(baseSeed + g));
      const state = createGame({
        playerNames: ["Human", "Bot1", "Bot2", "Bot3"],
        difficulties: ["human", diff, diff, diff],
        config: { mode: diff, testBuildFeatures: { adaptiveLearning: false, sendStatsToTeam: false } },
        _testDeck: deck,
        _testDealer: g % 4,
      });
      state._skipMoveLog = true;
      submitSetup(state, 0, chooseBotSetup(state.players[0].dealt6, "medium"));
      for (let i = 1; i < 4; i++) submitSetup(state, i, chooseBotSetup(state.players[i].dealt6, diff));
      let firstBlindLeader = -1;
      let guard = 0;
      while (state.phase === "playing" && guard < 2000) {
        const curr = state.currentPlayer;
        if (firstBlindLeader === -1 && state.drawPile.length === 0) {
          for (let s = 0; s < 4; s++) {
            const pl = state.players[s];
            if (!pl.isOut && pl.hand.length === 0 && pl.faceUp.length === 0 && pl.faceDown.length > 0) {
              firstBlindLeader = s;
              break;
            }
          }
        }
        const isBot = curr !== 0;
        const canBeatNow = isBot && state.pile.length > 0 && hasBeatingPlay(state, curr);
        const topBefore = getPileTop(state);
        const action = curr === 0
          ? runBotTurn(state, 0, "medium", { ladderTier: 0 })
          : runBotTurn(state, curr, diff, { ladderTier: tier });
        if (canBeatNow) {
          volOpps++;
          if (action.type === "pickup") volPicks++;
        }
        if (isBot && action.type === "play") {
          totalPlays++;
          const src = action.zone === "faceUp" ? state.players[curr].faceUp : state.players[curr].hand;
          const legalRanks = [...new Set(src.filter((c) => canBeat(c.rank, topBefore)).map((c) => c.rank))].sort((a, b) => a - b);
          const topRank = topBefore && !topBefore.isJoker ? topBefore.rank : 0;
          const isOverplay = legalRanks.length > 0 && legalRanks[0] < action.rank && ((topRank > 0 && action.rank > topRank + 3) || action.rank >= RANK_KING);
          if (isOverplay) {
            overplays++;
            const rsn = action.reason || "untagged";
            overplayReasons[rsn] = (overplayReasons[rsn] || 0) + 1;
            if (diff !== "easy") {
              assert.ok(
                ["stop-leader", "dump-set", "immediate-win", "loop-guard"].includes(rsn),
                `Non-self-interested overplay reason in ${diff} T${tier}: ${rsn}`
              );
            }
            if (overplayExamples.length < 3) {
              overplayExamples.push({
                game: g, turn: state.turnCount, seat: curr, topRank, playedRank: action.rank,
                lowestLegal: legalRanks[0], reason: rsn, drawPile: state.drawPile.length,
              });
            }
          }
        }
        applyAction(state, curr, action);
        guard++;
      }
      if (state.phase === "finished") wins[state.winner]++;
      if (firstBlindLeader !== -1) {
        blindLeaderReached++;
        if (state.phase === "finished" && state.winner === firstBlindLeader) blindLeaderWon++;
      }
    }
  });

  const cis = wins.map((w) => wilsonCI(w, games));
  const s3VsOthers = twoPropZ(wins[3], games, wins[1] + wins[2], 2 * games);
  return {
    diff, tier, games, wins,
    seatWinPct95CI: { seat0_human: cis[0], seat1: cis[1], seat2: cis[2], seat3_beforeHuman: cis[3] },
    seat3VsSeat12_zTest: s3VsOthers,
    volPickupRatePct: volOpps > 0 ? +(100 * volPicks / volOpps).toFixed(3) : 0,
    totalPlays, overplays,
    overplayRatePct: +(100 * overplays / Math.max(1, totalPlays)).toFixed(2),
    overplayReasons,
    overplayExamples,
    blindLeaderReached, blindLeaderWon,
    blindLeaderWinPct: +(100 * blindLeaderWon / Math.max(1, blindLeaderReached)).toFixed(2),
  };
}

const seatSims = [];
for (const [d, t, n] of [["easy", 0, 2000], ["medium", 0, 500], ["hard", 0, 500], ["hard", 1, 500], ["hard", 2, 500], ["hard", 3, 500]]) {
  const r = runSeededSeatSim(d, t, n, 770000);
  seatSims.push(r);
  console.log(`  ${d} T${t} (n=${n}): S0=${r.seatWinPct95CI.seat0_human.pct}% S1=${r.seatWinPct95CI.seat1.pct}% S2=${r.seatWinPct95CI.seat2.pct}% S3=${r.seatWinPct95CI.seat3_beforeHuman.pct}% | z=${r.seat3VsSeat12_zTest.z} (p=${r.seat3VsSeat12_zTest.pOneTailedHigher}) | overplay=${r.overplayRatePct}% ${JSON.stringify(r.overplayReasons)} | blindLeaderWin=${r.blindLeaderWinPct}%`);
  if (d !== "easy") {
    assert.ok(r.seat3VsSeat12_zTest.pOneTailedHigher > 0.01, `Seat 3 won significantly more in ${d} T${t}: z=${r.seat3VsSeat12_zTest.z}`);
  }
}
// Equal-strength 4x Easy (2,000 games) to separate intrinsic seat fairness from strong-Human-at-Seat-0 positional effect
{
  const wins = [0, 0, 0, 0];
  withSeededRng(770099, () => {
    for (let g = 0; g < 2000; g++) {
      const deck = seededDeck(createSeededRng(770000 + g));
      const st = createGame({
        playerNames: ["P0", "P1", "P2", "P3"],
        difficulties: ["easy", "easy", "easy", "easy"],
        config: { mode: "easy", testBuildFeatures: { adaptiveLearning: false, sendStatsToTeam: false } },
        _testDeck: deck,
        _testDealer: g % 4,
      });
      st._skipMoveLog = true;
      for (let i = 0; i < 4; i++) submitSetup(st, i, chooseBotSetup(st.players[i].dealt6, "easy"));
      let guard = 0;
      while (st.phase === "playing" && guard < 2000) {
        const curr = st.currentPlayer;
        applyAction(st, curr, runBotTurn(st, curr, "easy", { ladderTier: 0 }));
        guard++;
      }
      if (st.phase === "finished") wins[st.winner]++;
    }
  });
  const s3Vs12 = twoPropZ(wins[3], 2000, wins[1] + wins[2], 4000);
  const cis = wins.map((w) => wilsonCI(w, 2000));
  assert.ok(s3Vs12.pOneTailedHigher > 0.01, `4xEasy Seat 3 bias: z=${s3Vs12.z}`);
  results.testC_4xEasyEqualStrength = { games: 2000, wins, seatWinPct95CI: cis, seat3VsSeat12_zTest: s3Vs12 };
  console.log(`  4xEasy equal-strength (n=2000): S0=${cis[0].pct}% S1=${cis[1].pct}% S2=${cis[2].pct}% S3=${cis[3].pct}% | z=${s3Vs12.z} (p=${s3Vs12.pOneTailedHigher})`);
}
// Determinism check: re-run Hard T0 for 20 games with same seed and assert byte-identical wins
const det1 = runSeededSeatSim("hard", 0, 20, 770000);
const det2 = runSeededSeatSim("hard", 0, 20, 770000);
assert.deepEqual(det1.wins, det2.wins, "Seeded gate must be 100% deterministic");
assert.equal(det1.overplays, det2.overplays, "Seeded overplay count must be 100% deterministic");
results.testC_seededSeatAndOverplay = seatSims;

// =========================================================================
// TEST D: Seeded Hard vs Medium Head-to-Head (1,000 games/tier, public info only)
// =========================================================================
console.log("Running Test D: Seeded Hard vs Medium Head-to-Head (1,000 games/tier)...");
const hvmResults = [];
for (const tier of [0, 1, 2, 3]) {
  resetHardDecisionCounts();
  let hardWins = 0, medWins = 0;
  const games = 1000;
  withSeededRng(660000 + tier * 1000 + 1, () => {
    for (let g = 0; g < games; g++) {
      const deck = seededDeck(createSeededRng(660000 + g));
      const diffs = g % 2 === 0 ? ["hard", "medium", "hard", "medium"] : ["medium", "hard", "medium", "hard"];
      const state = createGame({
        playerNames: ["P0", "P1", "P2", "P3"],
        difficulties: diffs,
        config: { mode: "hard", testBuildFeatures: { adaptiveLearning: false, sendStatsToTeam: false } },
        _testDeck: deck,
        _testDealer: g % 4,
      });
      state._skipMoveLog = true;
      for (let i = 0; i < 4; i++) submitSetup(state, i, chooseBotSetup(state.players[i].dealt6, diffs[i]));
      let guard = 0;
      while (state.phase === "playing" && guard < 2000) {
        const curr = state.currentPlayer;
        applyAction(state, curr, runBotTurn(state, curr, diffs[curr], { ladderTier: diffs[curr] === "hard" ? tier : 0 }));
        guard++;
      }
      if (state.phase === "finished") {
        if (diffs[state.winner] === "hard") hardWins++;
        else medWins++;
      }
    }
  });
  const ci = wilsonCI(hardWins, hardWins + medWins);
  assert.ok(ci.lo > 50, `Hard T${tier} must beat Medium (95% CI lo=${ci.lo}% <= 50%)`);
  assert.ok(hardDecisionCounts.hoard > 0 && hardDecisionCounts.split > 0 && hardDecisionCounts.track > 0);
  const rec = { tier, games, hardWins, medWins, hardWinPct95CI: ci, hardSpecCounts: { ...hardDecisionCounts } };
  hvmResults.push(rec);
  console.log(`  Hard T${tier} vs Medium: ${ci.pct}% (95% CI [${ci.lo}%, ${ci.hi}%]) | hoard=${rec.hardSpecCounts.hoard} split=${rec.hardSpecCounts.split} track=${rec.hardSpecCounts.track}`);
}
results.testD_hardVsMedium = hvmResults;

// =========================================================================
// TEST K: Internal-Only Public-Info Move Log Verification
// =========================================================================
console.log("Running Test K: Move Log Verification...");
{
  const map = new Map();
  const fakeStorage = {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };
  const deck = seededDeck(createSeededRng(991122));
  const st = createGame({
    playerNames: ["Human", "Bot1", "Bot2", "Bot3"],
    difficulties: ["human", "hard", "hard", "hard"],
    config: { mode: "hard", testBuildFeatures: { adaptiveLearning: true, sendStatsToTeam: false } },
    _testDeck: deck,
    _testDealer: 0,
  });
  for (let i = 0; i < 4; i++) submitSetup(st, i, chooseBotSetup(st.players[i].dealt6, i === 0 ? "medium" : "hard"));
  let guard = 0;
  withSeededRng(991123, () => {
    while (st.phase === "playing" && guard < 2000) {
      const curr = st.currentPlayer;
      const act = curr === 0
        ? chooseBotAction(buildBotView(st, 0), "medium")
        : runBotTurn(st, curr, "hard", { ladderTier: 2 });
      applyAction(st, curr, act);
      guard++;
    }
  });
  assert.equal(st.phase, "finished");
  assert.ok(Array.isArray(st._moveLog) && st._moveLog.length > 0, "Move log must record bot turns");
  for (const row of st._moveLog) {
    assert.ok(Number.isInteger(row.seat) && row.seat >= 1 && row.seat <= 3);
    assert.ok(Array.isArray(row.ownHand));
    assert.ok(Array.isArray(row.legalOptions));
    assert.ok(row.chosenMove && typeof row.chosenMove.type === "string");
    assert.ok(typeof row.reason === "string" && row.reason.length > 0);
    // Must NEVER expose any other seat's hand, faceDown, or drawPile
    assert.equal("otherHands" in row, false);
    assert.equal("faceDown" in row, false);
    assert.equal("drawPile" in row, false);
  }
  recordAnonymousMatchStats(st, 2, fakeStorage);
  const exported = buildStatsExportPayload(fakeStorage);
  assert.equal(exported.moveLogs.length, 1);
  assert.equal(exported.moveLogs[0].moves.length, st._moveLog.length);
  results.testK_moveLog = { recordedTurns: st._moveLog.length, exportedGames: exported.moveLogs.length, sampleRow: st._moveLog[0], pass: true };
  console.log(`  PASS Test K: recorded ${st._moveLog.length} bot moves, exported cleanly in buildStatsExportPayload()`);
}


// =========================================================================
// TEST L (Addendum a): Witness Test — identical bots with/without A-pickup observation differ
// =========================================================================
console.log("Running Test L (Witness): A-pickup observation changes decision...");
{
  const makeWitnessView = (withAcePickupObs) => deepFreeze({
    myIndex: 1,
    myName: "Bot1",
    myHand: [
      { id: "5C", rank: 5, suit: "C", isJoker: false },
      { id: "KD", rank: 13, suit: "D", isJoker: false },
      { id: "AH", rank: 14, suit: "H", isJoker: false },
    ],
    myFaceUp: [],
    myFaceDownCount: 0,
    myActiveZone: "hand",
    pileTop: { id: "3S", rank: 3, suit: "S", isJoker: false },
    topPlay: { rank: 3, isJoker: false, count: 1 },
    pileCount: 1,
    drawPileCount: 0,
    publicBlindReveals: [],
    myObservations: withAcePickupObs
      ? [
          {
            witness: 1,
            turn: 12,
            event: {
              type: "pickup",
              seat: 2,
              pileCount: 2,
              visibleTopPlay: { rank: 14, isJoker: false, count: 1 },
            },
            visibleTopPlay: null,
            pileCount: 0,
          },
        ]
      : [],
    myBuriedMemory: [],
    players: [
      { index: 0, name: "P0", handCount: 5, faceUp: [], faceDownCount: 0, isOut: false },
      { index: 1, name: "Bot1", handCount: 3, faceUp: [], faceDownCount: 0, isOut: false },
      { index: 2, name: "Seat2", handCount: 2, faceUp: [], faceDownCount: 0, isOut: false },
      { index: 3, name: "P3", handCount: 5, faceUp: [], faceDownCount: 0, isOut: false },
    ],
    config: { playHandBeforeNextBlindFlip: true, rememberBuriedPlays: true, testBuildFeatures: { adaptiveLearning: false, sendStatsToTeam: false } },
  });

  const withoutObs = withSeededRng(910001, () => chooseBotActionGuardedFromView(makeWitnessView(false), "hard", { ladderTier: 2 }).action);
  const withObs = withSeededRng(910001, () => chooseBotActionGuardedFromView(makeWitnessView(true), "hard", { ladderTier: 2 }).action);

  assert.equal(withoutObs.type, "play");
  assert.equal(withObs.type, "play");
  assert.notEqual(withoutObs.rank, withObs.rank, `Witness bots must differ: without=${withoutObs.rank} with=${withObs.rank}`);
  assert.equal(withoutObs.rank, 13, "Without Ace-pickup observation, Hard T2 plays King to stop threat");
  assert.equal(withObs.rank, 14, "With Ace-pickup observation on seat 2, Hard T2 steps up to Ace");
  results.testL_witness = { withoutObs, withObs, pass: true };
  console.log(`  PASS Test L (Witness): withoutObs=rank ${withoutObs.rank} (${withoutObs.reason}), withObs=rank ${withObs.rank} (${withObs.reason})`);
}

// =========================================================================
// TEST M (Addendum b): Leak Test — across 100 seeded games, no seat's log ever leaks
//                      another seat's hand/faceDown or buried contents of unpicked piles
// =========================================================================
console.log("Running Test M (Leak): Auditing observation & buried-memory card IDs across 100 seeded games...");
{
  let gamesChecked = 0;
  let turnsChecked = 0;
  let entriesChecked = 0;
  let cardIdsChecked = 0;
  let leaks = 0;

  withSeededRng(920001, () => {
    for (let g = 0; g < 100; g++) {
      const deck = seededDeck(createSeededRng(920000 + g));
      const st = createGame({
        playerNames: ["P0", "P1", "P2", "P3"],
        difficulties: ["easy", "medium", "hard", "hard"],
        config: { mode: "hard", rememberBuriedPlays: true, testBuildFeatures: { adaptiveLearning: false, sendStatsToTeam: false } },
        _testDeck: deck,
        _testDealer: g % 4,
      });
      st._skipMoveLog = true;
      for (let i = 0; i < 4; i++) submitSetup(st, i, chooseBotSetup(st.players[i].dealt6, st.players[i].difficulty));

      // Track every card ID ever publicly seen on the table (starter, plays, faceUp, blindFlips)
      // AND every card ID privately owned by each seat (its own hand/draws/pickups).
      const everPublic = new Set();
      const everOwnedBySeat = [new Set(), new Set(), new Set(), new Set()];
      const snapshotKnown = () => {
        for (let s = 0; s < 4; s++) {
          for (const c of st.players[s].faceUp) everPublic.add(c.id);
          for (const c of st.players[s].hand) everOwnedBySeat[s].add(c.id);
        }
        if (st.pile.length > 0 && st.topPlayCount > 0) {
          const start = Math.max(0, st.pile.length - st.topPlayCount);
          for (let i = start; i < st.pile.length; i++) everPublic.add(st.pile[i].id);
        }
        if (st.lastBlindFlip && st.lastBlindFlip.card) everPublic.add(st.lastBlindFlip.card.id);
      };
      snapshotKnown();

      let guard = 0;
      while (st.phase === "playing" && guard < 1000) {
        const curr = st.currentPlayer;
        const act = runBotTurn(st, curr, st.players[curr].difficulty, { ladderTier: 2 });
        applyAction(st, curr, act);
        snapshotKnown();
        turnsChecked++;

        for (let s = 0; s < 4; s++) {
          const view = buildBotView(st, s);
          for (const rec of view.myObservations) {
            entriesChecked++;
            assert.equal(rec.witness, s, "Observation witness must match seat");
            const ev = rec.event;
            if (!ev) continue;
            // Private fields must NEVER appear for another seat
            if (ev.private) {
              assert.equal(ev.seat, s, `Private event leaked to seat ${s} from seat ${ev.seat}`);
            }
            if (Array.isArray(ev.pickedCards)) {
              assert.equal(ev.seat, s, `pickedCards leaked to non-picker seat ${s}`);
              for (const c of ev.pickedCards) {
                cardIdsChecked++;
                if (!everOwnedBySeat[s].has(c.id) && !everPublic.has(c.id)) leaks++;
              }
            }
            if (ev.type === "draw" && Array.isArray(ev.cards)) {
              assert.equal(ev.seat, s, `Drawn card IDs leaked to non-drawer seat ${s}`);
              for (const c of ev.cards) {
                cardIdsChecked++;
                if (!everOwnedBySeat[s].has(c.id)) leaks++;
              }
            }
            if ((ev.type === "play" || ev.type === "faceUpPlay") && Array.isArray(ev.cards)) {
              for (const c of ev.cards) {
                cardIdsChecked++;
                if (!everPublic.has(c.id)) leaks++;
              }
            }
            if ((ev.type === "starter" || ev.type === "blindFlip") && ev.card) {
              cardIdsChecked++;
              if (!everPublic.has(ev.card.id)) leaks++;
            }
          }
          // Every card in buriedMemory[s] must be a card that was publicly played onto the pile
          for (const bc of view.myBuriedMemory) {
            cardIdsChecked++;
            if (!everPublic.has(bc.id)) leaks++;
          }
        }
        guard++;
      }
      gamesChecked++;
    }
  });
  assert.equal(leaks, 0, `Detected ${leaks} leaked card IDs in observation logs`);
  results.testM_leak = { gamesChecked, turnsChecked, entriesChecked, cardIdsChecked, leaks, pass: true };
  console.log(`  PASS Test M (Leak): ${gamesChecked} games, ${turnsChecked} turns, ${entriesChecked} obs entries, ${cardIdsChecked} card IDs checked -> 0 leaks`);
}

// =========================================================================
// TEST N (Addendum c): Isolation Test — mutating seat A's log does not change seat C's view
// =========================================================================
console.log("Running Test N (Isolation): Mutating seat 0 log never affects seat 2 view...");
{
  const deck = seededDeck(createSeededRng(930001));
  const st = createGame({
    playerNames: ["A", "B", "C", "D"],
    difficulties: ["hard", "hard", "hard", "hard"],
    config: { mode: "hard", rememberBuriedPlays: true },
    _testDeck: deck,
    _testDealer: 0,
  });
  st._skipMoveLog = true;
  for (let i = 0; i < 4; i++) submitSetup(st, i, chooseBotSetup(st.players[i].dealt6, "hard"));
  const beforeC = JSON.stringify(buildBotView(st, 2));

  // Mutate seat 0's observation log and buriedMemory directly
  st.observations[0].push({ witness: 0, turn: 999, event: { type: "tamper", secret: "X" }, visibleTopPlay: null, pileCount: 99 });
  st.observations[0][0].turn = -999;
  st.buriedMemory[0].push({ id: "FAKE", rank: 99, suit: "Z", isJoker: false, buriedAtTurn: 999, playedBySeat: 0 });

  const afterC = JSON.stringify(buildBotView(st, 2));
  assert.equal(afterC, beforeC, "Mutating seat 0 log must NOT affect seat 2's view");
  results.testN_isolation = { seat0Mutated: true, seat2Unchanged: true, pass: true };
  console.log("  PASS Test N (Isolation): seat 2 view byte-identical after mutating seat 0 log & buriedMemory");
}

// =========================================================================
// TEST O (Addendum 2 e): Buried-Card Sliding Window Caps & Pickup Clearing
// =========================================================================
console.log("Running Test O (Buried-Card Window): Caps 10/5/1, rememberBuriedPlays=false -> 0, pickup clears all...");
{
  assert.equal(BURIED_MEMORY_HARD, 10);
  assert.equal(BURIED_MEMORY_MEDIUM, 5);
  assert.equal(BURIED_MEMORY_EASY, 1);

  const mkCard = (id, rank, suit = "S", isJoker = false) => ({ id, rank, suit, isJoker });
  // Craft a controlled game with seats: 0=easy, 1=medium, 2=hard, 3=hard
  // Give each seat enough ascending/joker-reset cards to bury 12 cards in sequence!
  const st = createGame({
    playerNames: ["Easy0", "Med1", "Hard2", "Hard3"],
    difficulties: ["easy", "medium", "hard", "hard"],
    config: { mode: "hard", rememberBuriedPlays: true },
    _testDeck: seededDeck(createSeededRng(940001)),
    _testDealer: 3,
  });
  st._skipMoveLog = true;
  for (let i = 0; i < 4; i++) submitSetup(st, i, chooseBotSetup(st.players[i].dealt6, st.players[i].difficulty));

  // Set deterministic pile with starter B0 and deterministic hands so 12 plays happen cleanly without pickup
  const seq = [
    mkCard("B0", 2, "C"),
    mkCard("B1", 3, "C"),
    mkCard("B2", 4, "C"),
    mkCard("B3", 5, "C"),
    mkCard("B4", 6, "C"),
    mkCard("B5", 7, "C"),
    mkCard("B6", 8, "C"),
    mkCard("B7", 9, "C"),
    mkCard("B8", 10, "C"),
    mkCard("B9", 11, "C"),
    mkCard("B10", 12, "C"),
    mkCard("B11", 13, "C"),
    mkCard("B12", 14, "C"),
  ];
  st.drawPile = [];
  st.pile = [seq[0]];
  st.topPlayCount = 1;
  st.observations = [[], [], [], []];
  st.buriedMemory = [[], [], [], []];
  st.currentPlayer = 0;
  for (let s = 0; s < 4; s++) {
    st.players[s].hand = [];
    st.players[s].faceUp = [mkCard(`FU${s}`, 2, "D")];
    st.players[s].faceDown = [mkCard(`FD${s}`, 2, "H")];
  }
  for (let k = 1; k < seq.length; k++) {
    st.players[(k - 1) % 4].hand.push(seq[k]);
  }

  // Play B1..B10 (buries B0..B9 = 10 buried cards!)
  for (let k = 1; k <= 10; k++) {
    const seat = (k - 1) % 4;
    applyAction(st, seat, { type: "play", zone: "hand", cardIds: [seq[k].id] });
  }
  const vEasy10 = buildBotView(st, 0).myBuriedMemory.map((c) => c.id);
  const vMed10 = buildBotView(st, 1).myBuriedMemory.map((c) => c.id);
  const vHard10 = buildBotView(st, 2).myBuriedMemory.map((c) => c.id);

  assert.deepEqual(vEasy10, ["B9"], `Easy cap 1 expected [B9], got ${vEasy10}`);
  assert.deepEqual(vMed10, ["B5", "B6", "B7", "B8", "B9"], `Medium cap 5 expected B5..B9, got ${vMed10}`);
  assert.deepEqual(vHard10, ["B0", "B1", "B2", "B3", "B4", "B5", "B6", "B7", "B8", "B9"], `Hard cap 10 expected B0..B9, got ${vHard10}`);

  // Play B11 (buries 11th card B10 -> drops oldest B0 for Hard, B5 for Medium, B9 for Easy!)
  applyAction(st, 10 % 4, { type: "play", zone: "hand", cardIds: [seq[11].id] });
  const vEasy11 = buildBotView(st, 0).myBuriedMemory.map((c) => c.id);
  const vMed11 = buildBotView(st, 1).myBuriedMemory.map((c) => c.id);
  const vHard11 = buildBotView(st, 2).myBuriedMemory.map((c) => c.id);

  assert.deepEqual(vEasy11, ["B10"], `Easy 11th bury expected [B10], got ${vEasy11}`);
  assert.deepEqual(vMed11, ["B6", "B7", "B8", "B9", "B10"], `Medium 11th bury expected B6..B10, got ${vMed11}`);
  assert.deepEqual(vHard11, ["B1", "B2", "B3", "B4", "B5", "B6", "B7", "B8", "B9", "B10"], `Hard 11th bury must drop B0 and hold B1..B10, got ${vHard11}`);

  // Now seat 3 picks up the pile -> clears buriedMemory for BOTH non-pickers AND the picker,
  // and picker's private pickup entry holds all 12 picked cards!
  const picker = st.currentPlayer;
  applyAction(st, picker, { type: "pickup" });
  for (let s = 0; s < 4; s++) {
    assert.equal(buildBotView(st, s).myBuriedMemory.length, 0, `Seat ${s} buriedMemory must be empty after pickup`);
  }
  const pickerObs = buildBotView(st, picker).myObservations;
  const lastPickerEv = pickerObs[pickerObs.length - 1].event;
  assert.equal(lastPickerEv.type, "pickup");
  assert.equal(lastPickerEv.private, true);
  assert.equal(lastPickerEv.pickedCards.length, 12, "Picker private pickup entry must hold all 12 picked cards");
  const otherSeat = (picker + 1) % 4;
  const otherObs = buildBotView(st, otherSeat).myObservations;
  const lastOtherEv = otherObs[otherObs.length - 1].event;
  assert.equal(lastOtherEv.type, "pickup");
  assert.equal("pickedCards" in lastOtherEv, false, "Non-picker must NOT receive pickedCards");

  // Also check rememberBuriedPlays: false -> 0 buried entries for all seats
  const stOff = createGame({
    playerNames: ["Easy0", "Med1", "Hard2", "Hard3"],
    difficulties: ["easy", "medium", "hard", "hard"],
    config: { mode: "hard", rememberBuriedPlays: false },
    _testDeck: seededDeck(createSeededRng(940002)),
    _testDealer: 3,
  });
  stOff._skipMoveLog = true;
  for (let i = 0; i < 4; i++) submitSetup(stOff, i, chooseBotSetup(stOff.players[i].dealt6, stOff.players[i].difficulty));
  stOff.pile = [mkCard("X0", 2, "C")];
  stOff.topPlayCount = 1;
  stOff.players[0].hand = [mkCard("X1", 5, "C"), mkCard("X2", 6, "C")];
  stOff.currentPlayer = 0;
  applyAction(stOff, 0, { type: "play", zone: "hand", cardIds: ["X1"] });
  for (let s = 0; s < 4; s++) {
    assert.equal(buildBotView(stOff, s).myBuriedMemory.length, 0, `rememberBuriedPlays=false must keep 0 buried cards for seat ${s}`);
  }

  // Also check general observation caps (Easy 6, Medium 25)
  assert.ok(buildBotView(st, 0).myObservations.length <= OBSERVATION_LIMIT_EASY);
  assert.ok(buildBotView(st, 1).myObservations.length <= OBSERVATION_LIMIT_MEDIUM);

  results.testO_buriedWindow = {
    constants: { hard: BURIED_MEMORY_HARD, medium: BURIED_MEMORY_MEDIUM, easy: BURIED_MEMORY_EASY },
    after10Buried: { easy: vEasy10.length, medium: vMed10.length, hard: vHard10.length },
    after11thBuried: { easy: vEasy11, medium: vMed11, hard: vHard11 },
    afterPickupClearedAllSeats: true,
    pickerPrivateCount: lastPickerEv.pickedCards.length,
    rememberBuriedPlaysOffCount: 0,
    pass: true,
  };
  console.log(`  PASS Test O (Buried-Card Window): Hard=10 (11th dropped B0), Med=5 (dropped B5), Easy=1 (dropped B9), pickup cleared all 4 seats, OFF=0`);
}

fs.writeFileSync(path.join(EVIDENCE_DIR, "anti-collusion-v6-results.json"), JSON.stringify(results, null, 2));
console.log("ALL BT-B2-V6 TESTS PASSED! Evidence saved to audit-b2v6/anti-collusion-v6-results.json");
