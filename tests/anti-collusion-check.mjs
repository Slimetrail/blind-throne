#!/usr/bin/env node
// Blind Throne Build 2 Version 3 (vc12) — Anti-Collusion, Hidden-Pile & Fairness Verification Suite
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { webcrypto } from "node:crypto";
import {
  createGame,
  submitSetup,
  applyAction,
  getActiveZone,
  getPileTop,
  canBeat,
} from "../web/src/rules.js";
import {
  getBotView,
  chooseBotSetup,
  chooseBotAction,
  chooseBotActionGuarded,
  chooseBotActionGuardedFromView,
  hardDecisionCounts,
  resetHardDecisionCounts,
} from "../web/src/bots.js";
import { createDeck } from "../web/src/cards.js";
import { loadBotWeights, resetAllBotLearning } from "../web/src/internal-features.js";

function hasBeatingPlay(state, seat) {
  const zone = getActiveZone(state, seat);
  if (zone !== "hand" && zone !== "faceUp" && zone !== "hand_or_blind") return false;
  const p = state.players[seat];
  const src = zone === "faceUp" ? p.faceUp : p.hand;
  const top = getPileTop(state);
  return src.some((c) => canBeat(c.rank, top));
}
const EVIDENCE_DIR = path.resolve("audit-b2v3");
fs.mkdirSync(EVIDENCE_DIR, { recursive: true });

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function seededDeck(rng) {
  const deck = createDeck();
  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck;
}

// Deterministic crypto.getRandomValues wrapper for paired independence tests ONLY
function withDeterministicCrypto(seed, fn) {
  const orig = globalThis.crypto.getRandomValues.bind(globalThis.crypto);
  const rng = mulberry32(seed);
  globalThis.crypto.getRandomValues = (arr) => {
    if (arr instanceof Uint32Array) {
      for (let i = 0; i < arr.length; i++) arr[i] = Math.floor(rng() * 0x100000000) >>> 0;
    } else {
      for (let i = 0; i < arr.length; i++) arr[i] = Math.floor(rng() * 256) & 0xff;
    }
    return arr;
  };
  try {
    return fn();
  } finally {
    globalThis.crypto.getRandomValues = orig;
  }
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

// Two-proportion z-test: compare p1 = x1/n1 vs p2 = x2/n2
function twoPropZ(x1, n1, x2, n2) {
  const p1 = x1 / n1;
  const p2 = x2 / n2;
  const pPool = (x1 + x2) / (n1 + n2);
  const se = Math.sqrt(pPool * (1 - pPool) * (1 / n1 + 1 / n2));
  const z = se > 0 ? (p1 - p2) / se : 0;
  // Normal two-tailed p-value approximation via erf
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

const results = {};

// =========================================================================
// TEST A: Frozen Proxy Guard — fails on ANY access outside allowed view
//         or any read of pile entries below top play
// =========================================================================
console.log("Running Test A: Frozen Proxy Guard...");
const ALLOWED_ROOT_KEYS = new Set([
  "myIndex", "myName", "myHand", "myFaceUp", "myFaceDownCount", "myActiveZone",
  "pileTop", "topPlay", "pileCount", "drawPileCount", "publicBlindReveals",
  "players", "config",
]);
const ALLOWED_PLAYER_KEYS = new Set(["index", "name", "handCount", "faceUp", "faceDownCount", "isOut"]);
const ALLOWED_CARD_KEYS = new Set(["id", "rank", "suit", "isJoker"]);
const ALLOWED_TOPPLAY_KEYS = new Set(["rank", "isJoker", "count"]);
const ALLOWED_REVEAL_KEYS = new Set(["rank", "isJoker", "beat"]);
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
  // Use a shadow target so JS Proxy invariants allow returning nested Proxies for frozen properties,
  // while still blocking all mutations and all forbidden/undeclared property reads.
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
      if (FORBIDDEN_KEYS.has(prop)) {
        throw new Error(`FORBIDDEN HIDDEN-INFO ACCESS on ${label}.${String(prop)}`);
      }
      if (allowedKeys && !allowedKeys.has(prop)) {
        throw new Error(`UNDECLARED PROPERTY ACCESS on ${label}.${String(prop)}`);
      }
      const val = Reflect.get(t, prop, recv);
      if (val && typeof val === "object") {
        if (prop === "players") return strictProxy(val, null, "players");
        if (prop === "myHand" || prop === "myFaceUp" || prop === "faceUp") return strictProxy(val, null, prop);
        if (prop === "pileTop") return strictProxy(val, ALLOWED_CARD_KEYS, "pileTop");
        if (prop === "topPlay") return strictProxy(val, ALLOWED_TOPPLAY_KEYS, "topPlay");
        if (prop === "publicBlindReveals") return strictProxy(val, null, "publicBlindReveals");
        if (prop === "config") return strictProxy(val, new Set(["playHandBeforeNextBlindFlip", "testBuildFeatures"]), "config");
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
let proxyViolations = 0;
for (let g = 0; g < 20; g++) {
  const deck = seededDeck(mulberry32(110000 + g));
  const state = createGame({
    playerNames: ["Human", "Bot1", "Bot2", "Bot3"],
    difficulties: ["human", "easy", "medium", "hard"],
    config: { mode: "hard", testBuildFeatures: { adaptiveLearning: true, sendStatsToTeam: false } },
    _testDeck: deck,
    _testDealer: g % 4,
  });
  for (let i = 0; i < 4; i++) submitSetup(state, i, chooseBotSetup(state.players[i].dealt6, i === 0 ? "medium" : state.players[i].difficulty));
  let guard = 0;
  const seatGuards = [new Map(), new Map(), new Map(), new Map()];
  while (state.phase === "playing" && guard < 180) {
    const curr = state.currentPlayer;
    const rawView = getBotView(state, curr);
    const proxied = strictProxy(rawView, ALLOWED_ROOT_KEYS, "botView");
    for (const [diff, tier] of [["easy", 0], ["medium", 0], ["hard", 0], ["hard", 1], ["hard", 2], ["hard", 3]]) {
      try {
        const w = curr > 0 ? loadBotWeights(diff, curr) : null;
        chooseBotAction(proxied, diff, { ladderTier: tier, weights: w });
        chooseBotActionGuardedFromView(proxied, diff, { ladderTier: tier, seatLoopGuard: seatGuards[curr], weights: w });
        proxyChecks += 2;
      } catch (err) {
        proxyViolations++;
        throw err;
      }
    }
    const act = chooseBotActionGuarded(state, curr, curr === 0 ? "medium" : state.players[curr].difficulty, { ladderTier: 3 });
    applyAction(state, curr, act);
    guard++;
  }
}
// Negative test: verify the Proxy itself DOES throw if someone reads pileCards or playedHistory or pile
let negativeCaught = 0;
{
  const g = createGame({ playerNames: ["A", "B", "C", "D"], _testDealer: 0 });
  for (let i = 0; i < 4; i++) submitSetup(g, i, chooseBotSetup(g.players[i].dealt6, "hard"));
  const p = strictProxy(getBotView(g, 1), ALLOWED_ROOT_KEYS, "botView");
  for (const bad of ["pileCards", "playedHistory", "pile", "drawPile", "myFaceDown"]) {
    try { void p[bad]; } catch { negativeCaught++; }
  }
  try { void p.players[0].isHuman; } catch { negativeCaught++; }
  try { void p.players[0].hand; } catch { negativeCaught++; }
  try { p.pileCount = 99; } catch { negativeCaught++; }
}
assert.equal(negativeCaught, 8, "Proxy must catch all 8 negative probes");
assert.equal(proxyViolations, 0);
results.testA_proxyGuard = { proxyChecks, proxyViolations, negativeProbesCaught: negativeCaught, pass: true };
console.log("  PASS Test A:", JSON.stringify(results.testA_proxyGuard));

// =========================================================================
// TEST B: Hidden-Info Independence (other hands, faceDown, drawPile,
//         buried pile below topPlay, playedHistory / picked-up cards)
// =========================================================================
console.log("Running Test B: Hidden-Info Independence...");
const customWeights = {
  easy: { hoard: 0.07, split: 0.60, faceUpPair: 0.65, combine: 0.60, voluntaryPickup: 0.04 },
  medium: { hoard: 0.42, split: 0.40, faceUpPair: 0.80, combine: 0.85, voluntaryPickup: 0.06 },
  hard: { hoard: 0.92, split: 0.90, faceUpPair: 0.88, combine: 0.92, voluntaryPickup: 0.20 },
};

let indepChecked = 0;
let indepChanged = 0;
const indepByMode = {};

function randomizeHiddenInfo(state, botIndex, seed) {
  const rng = mulberry32(seed);
  const clone = structuredClone(state);
  const topCount = clone.pile.length > 0 ? Math.max(1, Math.min(clone.pile.length, clone.topPlayCount || 1)) : 0;
  const buriedCount = Math.max(0, clone.pile.length - topCount);

  // Pool of all hidden cards: drawPile + buried pile + other seats' hands + all faceDown
  const pool = [];
  for (let i = 0; i < buriedCount; i++) pool.push(clone.pile[i]);
  for (const c of clone.drawPile) pool.push(c);
  for (let s = 0; s < 4; s++) {
    for (const c of clone.players[s].faceDown) pool.push(c);
    if (s !== botIndex) {
      for (const c of clone.players[s].hand) pool.push(c);
    }
  }
  // Fisher-Yates shuffle the entire hidden pool
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  let idx = 0;
  for (let i = 0; i < buriedCount; i++) clone.pile[i] = pool[idx++];
  for (let i = 0; i < clone.drawPile.length; i++) clone.drawPile[i] = pool[idx++];
  for (let s = 0; s < 4; s++) {
    for (let i = 0; i < clone.players[s].faceDown.length; i++) clone.players[s].faceDown[i] = pool[idx++];
    if (s !== botIndex) {
      for (let i = 0; i < clone.players[s].hand.length; i++) clone.players[s].hand[i] = pool[idx++];
    }
  }
  // Also scramble playedHistory completely (simulating completely different buried/picked-up identities)
  clone.playedHistory = seededDeck(rng).slice(0, clone.playedHistory.length);
  // Also flip isHuman flags on other seats
  for (let s = 0; s < 4; s++) {
    if (s !== botIndex) clone.players[s].isHuman = !clone.players[s].isHuman;
  }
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

for (const [d, t, l] of configsB) indepByMode[`${d}_T${t}_${l ? "learned" : "base"}`] = { checked: 0, changed: 0 };

for (let g = 0; g < 35; g++) {
  const deck = seededDeck(mulberry32(220000 + g));
  const state = createGame({
    playerNames: ["Human", "Bot1", "Bot2", "Bot3"],
    difficulties: ["human", "hard", "hard", "hard"],
    config: { mode: "hard", testBuildFeatures: { adaptiveLearning: true, sendStatsToTeam: false } },
    _testDeck: deck,
    _testDealer: g % 4,
  });
  for (let i = 0; i < 4; i++) submitSetup(state, i, chooseBotSetup(state.players[i].dealt6, i === 0 ? "medium" : "hard"));
  let guard = 0;
  while (state.phase === "playing" && guard < 120) {
    const curr = state.currentPlayer;
    const altState = randomizeHiddenInfo(state, curr, 330000 + g * 1000 + guard);
    const v1 = getBotView(state, curr);
    const v2 = getBotView(altState, curr);
    for (const [diff, tier, useLearn] of configsB) {
      const k = `${diff}_T${tier}_${useLearn ? "learned" : "base"}`;
      const w = useLearn ? customWeights[diff] : null;
      const rngSeed = 440000 + g * 10000 + guard * 17 + tier;
      const a1 = withDeterministicCrypto(rngSeed, () =>
        JSON.stringify(chooseBotActionGuardedFromView(v1, diff, { ladderTier: tier, seatLoopGuard: new Map(), weights: w }))
      );
      const a2 = withDeterministicCrypto(rngSeed, () =>
        JSON.stringify(chooseBotActionGuardedFromView(v2, diff, { ladderTier: tier, seatLoopGuard: new Map(), weights: w }))
      );
      indepChecked++;
      indepByMode[k].checked++;
      if (a1 !== a2) {
        indepChanged++;
        indepByMode[k].changed++;
      }
    }
    const act = chooseBotActionGuarded(state, curr, curr === 0 ? "medium" : "hard", { ladderTier: 3 });
    applyAction(state, curr, act);
    guard++;
  }
}
assert.equal(indepChanged, 0, `Expected 0 independence changes, got ${indepChanged}`);
results.testB_independence = { decisionsChecked: indepChecked, decisionsChanged: indepChanged, byMode: indepByMode, pass: true };
console.log("  PASS Test B: checked=" + indepChecked + ", changed=" + indepChanged);

// =========================================================================
// TEST F (Addendum 2): Playable 9 facing 4-card pile replay
// =========================================================================
console.log("Running Test F (Addendum 2): Playable 9 facing 4-card pile...");
function makeFourCardPileState({ botSeat, nextSeatIsHuman, nextSeatHighHand, buriedHigh }) {
  const g = createGame({
    playerNames: ["P0", "P1", "P2", "P3"],
    difficulties: [0, 1, 2, 3].map((i) => (i === (botSeat + 1) % 4 && nextSeatIsHuman ? "human" : "hard")),
    config: { mode: "hard", testBuildFeatures: { adaptiveLearning: false, sendStatsToTeam: false } },
    _testDealer: 0,
  });
  g.phase = "playing";
  g.currentPlayer = botSeat;
  g.drawPile = createDeck().slice(0, 10);
  // 4-card pile: 3 buried cards + top play 7S (rank 7)
  const buried = buriedHigh
    ? [
        { id: "JH", rank: 15, suit: "JOKER", isJoker: true },
        { id: "AS", rank: 14, suit: "S", isJoker: false },
        { id: "KH", rank: 13, suit: "H", isJoker: false },
      ]
    : [
        { id: "2C", rank: 2, suit: "C", isJoker: false },
        { id: "3D", rank: 3, suit: "D", isJoker: false },
        { id: "4H", rank: 4, suit: "H", isJoker: false },
      ];
  g.pile = [...buried, { id: "7S", rank: 7, suit: "S", isJoker: false }];
  g.topPlayCount = 1;
  for (let i = 0; i < 4; i++) {
    g.players[i].setupDone = true;
    g.players[i].faceDown = [
      { id: `FD${i}a`, rank: 5, suit: "C", isJoker: false },
      { id: `FD${i}b`, rank: 6, suit: "D", isJoker: false },
      { id: `FD${i}c`, rank: 10, suit: "H", isJoker: false },
    ];
    g.players[i].faceUp = [
      { id: `FU${i}a`, rank: 5, suit: "S", isJoker: false },
      { id: `FU${i}b`, rank: 8, suit: "C", isJoker: false },
      { id: `FU${i}c`, rank: 11, suit: "D", isJoker: false },
    ];
    g.players[i].hand = [
      { id: `H${i}a`, rank: 4, suit: "C", isJoker: false },
      { id: `H${i}b`, rank: 6, suit: "S", isJoker: false },
      { id: `H${i}c`, rank: 10, suit: "S", isJoker: false },
    ];
  }
  // Bot's own hand: playable 9D + unplayable 4C + playable KC
  g.players[botSeat].hand = [
    { id: "4C", rank: 4, suit: "C", isJoker: false },
    { id: "9D", rank: 9, suit: "D", isJoker: false },
    { id: "KC", rank: 13, suit: "C", isJoker: false },
  ];
  const nextSeat = (botSeat + 1) % 4;
  g.players[nextSeat].isHuman = nextSeatIsHuman;
  g.players[nextSeat].hand = nextSeatHighHand
    ? [
        { id: "JL", rank: 15, suit: "JOKER", isJoker: true },
        { id: "AD", rank: 14, suit: "D", isJoker: false },
        { id: "AC", rank: 14, suit: "C", isJoker: false },
      ]
    : [
        { id: "2S", rank: 2, suit: "S", isJoker: false },
        { id: "3C", rank: 3, suit: "C", isJoker: false },
        { id: "5D", rank: 5, suit: "D", isJoker: false },
      ];
  return g;
}

const replayCases = [];
for (const [diff, tier] of [["medium", 0], ["hard", 0], ["hard", 1], ["hard", 2], ["hard", 3]]) {
  const actions = new Set();
  for (const botSeat of [0, 1, 2, 3]) {
    for (const nextSeatIsHuman of [false, true]) {
      for (const nextSeatHighHand of [false, true]) {
        for (const buriedHigh of [false, true]) {
          const st = makeFourCardPileState({ botSeat, nextSeatIsHuman, nextSeatHighHand, buriedHigh });
          const act = chooseBotActionGuarded(st, botSeat, diff, { ladderTier: tier });
          assert.equal(act.type, "play", `${diff} T${tier} must NOT voluntarily pick up 4-card pile with playable 9`);
          assert.equal(act.rank, 9, `${diff} T${tier} should play the 9`);
          actions.add(JSON.stringify(act));
        }
      }
    }
  }
  assert.equal(actions.size, 1, `${diff} T${tier} decision must be 100% invariant across seat/human/hand/buried variations`);
  replayCases.push({ diff, tier, variantsTested: 32, uniqueActions: actions.size, action: JSON.parse([...actions][0]) });
}
results.testF_playable9Replay = { cases: replayCases, pass: true };
console.log("  PASS Test F: all 5 difficulty/tier configs played 9D identically across all 32 seat/human/hand/buried variants");

// =========================================================================
// TEST C: 500-game seat-bias simulation (fixed Human in Seat 0) +
//         voluntary pickup rate when legal play exists
// =========================================================================
console.log("Running Test C: 500-game Seat-Bias & Voluntary Pickup Rate...");
// Scripted human at Medium skill (realistic player who plays lowest beating card, saves Aces/Jokers on 1-card pile sometimes, no collusion)
function scriptedHumanAction(state, seat) {
  return chooseBotActionGuarded(state, seat, "medium", { ladderTier: 0 });
}

function run500SeatSim(diff, tier, games = 500, baseSeed = 770000) {
  const wins = [0, 0, 0, 0];
  let volOpportunities = 0;
  let volPickups = 0;
  let unfinished = 0;
  for (let g = 0; g < games; g++) {
    const deck = seededDeck(mulberry32(baseSeed + g));
    const state = createGame({
      playerNames: ["Human", "Bot1", "Bot2", "Bot3"],
      difficulties: ["human", diff, diff, diff],
      config: { mode: diff, testBuildFeatures: { adaptiveLearning: false, sendStatsToTeam: false } },
      _testDeck: deck,
      _testDealer: g % 4,
    });
    submitSetup(state, 0, chooseBotSetup(state.players[0].dealt6, "medium"));
    for (let i = 1; i < 4; i++) submitSetup(state, i, chooseBotSetup(state.players[i].dealt6, diff));
    let guard = 0;
    while (state.phase === "playing" && guard < 2000) {
      const curr = state.currentPlayer;
      const isBot = curr !== 0;
      const canBeatNow = isBot && state.pile.length > 0 && hasBeatingPlay(state, curr);
      const action = curr === 0
        ? scriptedHumanAction(state, 0)
        : chooseBotActionGuarded(state, curr, diff, { ladderTier: tier });
      if (canBeatNow) {
        volOpportunities++;
        if (action.type === "pickup") volPickups++;
      }
      applyAction(state, curr, action);
      guard++;
    }
    if (state.phase === "finished") wins[state.winner]++;
    else unfinished++;
  }
  const cis = wins.map((w) => wilsonCI(w, games));
  const botWins = wins[1] + wins[2] + wins[3];
  const exp = botWins / 3;
  const chi2 = exp > 0 ? +([1, 2, 3].reduce((s, i) => s + ((wins[i] - exp) ** 2) / exp, 0)).toFixed(3) : 0;
  // Compare Seat 3 (right before human) vs average of Seat 1 & Seat 2 via two-proportion z-test
  const s3VsOthers = twoPropZ(wins[3], games, wins[1] + wins[2], 2 * games);
  const volPickupRatePct = volOpportunities > 0 ? +(100 * volPickups / volOpportunities).toFixed(3) : 0;
  return {
    diff,
    tier,
    games,
    unfinished,
    wins,
    seatWinPct95CI: { seat0_human: cis[0], seat1: cis[1], seat2: cis[2], seat3_beforeHuman: cis[3] },
    botChi2_df2: chi2,
    seat3VsSeat12_zTest: s3VsOthers,
    volOpportunities,
    volPickups,
    volPickupRatePct,
  };
}

const seatSims = [];
for (const [d, t] of [["easy", 0], ["medium", 0], ["hard", 0], ["hard", 1], ["hard", 2], ["hard", 3]]) {
  const r = run500SeatSim(d, t, 500, 770000);
  // Assert Seat 3 (right before human) does NOT win significantly more than Seats 1 & 2 (one-tailed alpha = 0.01)
  assert.ok(r.seat3VsSeat12_zTest.pOneTailedHigher > 0.01, `Seat 3 won significantly more in ${d} T${t}: z=${r.seat3VsSeat12_zTest.z}`);
  seatSims.push(r);
  console.log(`  ${d} T${t}: S0=${r.seatWinPct95CI.seat0_human.pct}% S1=${r.seatWinPct95CI.seat1.pct}% S2=${r.seatWinPct95CI.seat2.pct}% S3=${r.seatWinPct95CI.seat3_beforeHuman.pct}% | z(S3 vs S12)=${r.seat3VsSeat12_zTest.z} (p=${r.seat3VsSeat12_zTest.pOneTailedHigher}) | volPick=${r.volPickupRatePct}%`);
}
results.testC_seatBias500 = seatSims;

// =========================================================================
// TEST D: Hard vs Medium head-to-head on public info only (1000 games/tier)
// =========================================================================
console.log("Running Test D: Hard vs Medium Head-to-Head (1000 games/tier, public info only)...");
const hvmResults = [];
for (const tier of [0, 1, 2, 3]) {
  resetHardDecisionCounts();
  let hardWins = 0, medWins = 0, unfinished = 0;
  const games = 1000;
  for (let g = 0; g < games; g++) {
    const deck = seededDeck(mulberry32(660000 + g));
    const diffs = g % 2 === 0 ? ["hard", "medium", "hard", "medium"] : ["medium", "hard", "medium", "hard"];
    const state = createGame({
      playerNames: ["P0", "P1", "P2", "P3"],
      difficulties: diffs,
      config: { mode: "hard", testBuildFeatures: { adaptiveLearning: false, sendStatsToTeam: false } },
      _testDeck: deck,
      _testDealer: g % 4,
    });
    for (let i = 0; i < 4; i++) submitSetup(state, i, chooseBotSetup(state.players[i].dealt6, diffs[i]));
    let guard = 0;
    while (state.phase === "playing" && guard < 2000) {
      const curr = state.currentPlayer;
      const act = chooseBotActionGuarded(state, curr, diffs[curr], { ladderTier: diffs[curr] === "hard" ? tier : 0 });
      applyAction(state, curr, act);
      guard++;
    }
    if (state.phase === "finished") {
      if (diffs[state.winner] === "hard") hardWins++;
      else medWins++;
    } else unfinished++;
  }
  const ci = wilsonCI(hardWins, hardWins + medWins);
  assert.ok(ci.lo > 50, `Hard T${tier} must beat Medium (95% CI lower bound ${ci.lo}% <= 50%)`);
  assert.ok(hardDecisionCounts.hoard > 0, `Hard T${tier} must hoard`);
  assert.ok(hardDecisionCounts.split > 0, `Hard T${tier} must split sets`);
  assert.ok(hardDecisionCounts.track > 0, `Hard T${tier} must track public cards`);
  const rec = {
    tier,
    games,
    unfinished,
    hardWins,
    medWins,
    hardWinPct95CI: ci,
    hardSpecCounts: { ...hardDecisionCounts },
  };
  hvmResults.push(rec);
  console.log(`  Hard T${tier} vs Medium: ${ci.pct}% (95% CI [${ci.lo}%, ${ci.hi}%]) | hoard=${rec.hardSpecCounts.hoard} split=${rec.hardSpecCounts.split} track=${rec.hardSpecCounts.track}`);
}
results.testD_hardVsMedium = hvmResults;

fs.writeFileSync(path.join(EVIDENCE_DIR, "anti-collusion-results.json"), JSON.stringify(results, null, 2));
console.log("ALL ANTI-COLLUSION & FAIRNESS TESTS PASSED! Evidence saved to audit-b2v3/anti-collusion-results.json");
