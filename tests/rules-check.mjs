import assert from "node:assert/strict";
import { createDeck, RANK_ACE, RANK_JOKER, RANK_KING } from "../web/src/cards.js";
import { shuffleCrypto } from "../web/src/rng.js";
import { validateName, pickBotNames, BOT_NAME_POOL, pickBotPortraits, PORTRAIT_NAME_POOLS, pickBotNamesForPortraits } from "../web/src/names.js";
import { DEFAULT_CONFIG, BUILD_INFO, loadSettings, saveSettings, loadLadderState, recordLadderOutcome } from "../web/src/config.js";
import { FLAVOR, ADAPTIVE_LEARNING } from "../web/src/flavor.js";
import storeFs from 'node:fs';
import {
  LEARNING_BOUNDS,
  clampWeight,
  resetAllBotLearning,
  loadBotWeights,
  botStoreKey,
  updateBotLearningAfterMatch,
  recordBotChoice,
  recordAnonymousMatchStats,
} from "../web/src/internal-features.js";
import {
  createGame,
  submitSetup,
  canBeat,
  getActiveZone,
  getLegalActions,
  applyAction,
  isLegalAction,
  ENGINE_ERROR_MAPPINGS,
  formatPlayerError,
  GENERIC_PLAYER_ERROR,
  getDisabledPlayHint,
  buildBotView,
} from "../web/src/rules.js";
import { chooseBotSetup, chooseBotAction } from "../web/src/bots.js";

let passed = 0;
function test(name, fn) {
  fn();
  passed += 1;
  console.log("  PASS:", name);
}

console.log("Blind Throne — Focused Rules & Fairness Check");

test("Rule 1: 54-card deck (52 standard + High & Low wild Jokers)", () => {
  const deck = createDeck();
  assert.equal(deck.length, 54);
  const jokers = deck.filter((c) => c.isJoker);
  assert.equal(jokers.length, 2);
  assert.deepEqual(
    jokers.map((j) => j.jokerName).sort(),
    ["High", "Low"]
  );
  assert.equal(jokers[0].rank, RANK_JOKER);
  assert.equal(jokers[1].rank, RANK_JOKER);
});

test("Crypto RNG: shuffleCrypto rejects seed arguments and preserves all 54 cards", () => {
  const deck = createDeck();
  const s1 = shuffleCrypto(deck);
  const s2 = shuffleCrypto(deck);
  assert.equal(s1.length, 54);
  assert.equal(new Set(s1.map((c) => c.id)).size, 54);
  // Extremely unlikely to be identical in two crypto shuffles
  assert.notDeepEqual(s1.map((c) => c.id), s2.map((c) => c.id));
  assert.throws(() => shuffleCrypto(deck, 12345), /does not accept a seed/);
});

test("Rules 2, 3, 4, 5: Deal 6 -> 3 down/3 up -> hand of 3 -> 1 starter -> 17 remain -> player after dealer starts", () => {
  const g = createGame({
    playerNames: ["Alex", "Maya", "Liam", "Elena"],
    _testDealer: 2,
  });
  assert.equal(g.phase, "setup");
  for (const p of g.players) {
    assert.equal(p.dealt6.length, 6);
    assert.equal(p.faceDown.length, 0);
    assert.equal(p.faceUp.length, 0);
  }
  for (let i = 0; i < 4; i++) {
    submitSetup(g, i, g.players[i].dealt6.slice(0, 3).map((c) => c.id));
  }
  assert.equal(g.phase, "playing");
  assert.equal(g.pile.length, 1);
  assert.equal(g.drawPile.length, 17);
  assert.equal(g.currentPlayer, 3); // (dealer 2 + 1) % 4
  for (const p of g.players) {
    assert.equal(p.dealt6.length, 0);
    assert.equal(p.faceDown.length, 3);
    assert.equal(p.faceUp.length, 3);
    assert.equal(p.hand.length, 3);
  }
});

test("Rules 6 & 7: Strictly higher rank (never equal), multi-card same rank, Ace beats King, Joker beats Ace & resets pile", () => {
  assert.equal(canBeat(7, { rank: 7, isJoker: false }), false);
  assert.equal(canBeat(8, { rank: 7, isJoker: false }), true);
  assert.equal(canBeat(13, { rank: 13, isJoker: false }), false);
  assert.equal(canBeat(12, { rank: 13, isJoker: false }), false);
  assert.equal(canBeat(RANK_ACE, { rank: RANK_KING, isJoker: false }), true);
  assert.equal(canBeat(RANK_ACE, { rank: RANK_ACE, isJoker: false }), false);
  assert.equal(canBeat(RANK_JOKER, { rank: RANK_ACE, isJoker: false }), true);
  // After Joker reset, ANY card (even 2) beats Joker
  assert.equal(canBeat(2, { rank: RANK_JOKER, isJoker: true }), true);

  const g = createGame({ playerNames: ["Alex", "Maya", "Liam", "Elena"], _testDealer: 3 });
  for (let i = 0; i < 4; i++) submitSetup(g, i, g.players[i].dealt6.slice(0, 3).map((c) => c.id));
  g.currentPlayer = 0;
  g.pile = [{ id: "7S", rank: 7, suit: "S", isJoker: false }];
  g.players[0].hand = [
    { id: "9H", rank: 9, suit: "H", isJoker: false },
    { id: "9D", rank: 9, suit: "D", isJoker: false },
    { id: "10C", rank: 10, suit: "C", isJoker: false },
  ];
  // Mixed rank rejected
  assert.throws(
    () => applyAction(g, 0, { type: "play", zone: "hand", cardIds: ["9H", "10C"] }),
    /same rank/
  );
  // Same rank multi-card play accepted
  applyAction(g, 0, { type: "play", zone: "hand", cardIds: ["9H", "9D"] });
  assert.equal(g.pile.length, 3);
  assert.equal(g.pile[g.pile.length - 1].rank, 9);
  assert.equal(g.currentPlayer, 1);

  // Joker on Ace logs key outplay and resets pile for next player
  g.pile = [{ id: "AS", rank: RANK_ACE, suit: "S", isJoker: false }];
  g.players[1].hand = [{ id: "JOKER_HIGH", rank: RANK_JOKER, suit: null, isJoker: true, jokerName: "High" }];
  g.players[2].hand = [{ id: "2C", rank: 2, suit: "C", isJoker: false }];
  applyAction(g, 1, { type: "play", zone: "hand", cardIds: ["JOKER_HIGH"] });
  assert.equal(g.stats.keyOutplays.some((o) => o.kind === "joker_on_ace"), true);
  // Next player can play a 2 on Joker!
  applyAction(g, 2, { type: "play", zone: "hand", cardIds: ["2C"] });
  assert.equal(g.pile[g.pile.length - 1].id, "2C");
});

test("Rule 8: Always allowed to pick up the pile even when holding a beating card (logs hoarding moment)", () => {
  const g = createGame({ playerNames: ["Alex", "Maya", "Liam", "Elena"], _testDealer: 3 });
  for (let i = 0; i < 4; i++) submitSetup(g, i, g.players[i].dealt6.slice(0, 3).map((c) => c.id));
  g.currentPlayer = 0;
  g.pile = [
    { id: "4S", rank: 4, suit: "S", isJoker: false },
    { id: "AS", rank: RANK_ACE, suit: "S", isJoker: false },
  ];
  g.players[0].hand = [{ id: "JOKER_LOW", rank: RANK_JOKER, suit: null, isJoker: true, jokerName: "Low" }];

  const legal = getLegalActions(g, 0);
  assert.equal(legal.some((a) => a.type === "pickup"), true);
  assert.equal(legal.some((a) => a.type === "play"), true);

  applyAction(g, 0, { type: "pickup" });
  assert.equal(g.pile.length, 0);
  assert.equal(g.players[0].hand.length, 3);
  assert.equal(g.stats.pickups[0], 1);
  assert.equal(g.stats.strategicPickups[0], 1);
  assert.equal(g.stats.hoardingMoments.length, 1);
  assert.equal(g.currentPlayer, 1);
});

function card(id, rank, suit = "S") {
  return { id, rank, suit, isJoker: false };
}
function started() {
  const g = createGame({ playerNames: ["Alex", "Maya", "Liam", "Elena"], _testDealer: 3 });
  for (let i = 0; i < 4; i++) submitSetup(g, i, g.players[i].dealt6.slice(0, 3).map((c) => c.id));
  g.currentPlayer = 0;
  return g;
}

test("Rule 9 (t3591u): end of turn refills a hand below 3, and a hand of 3+ draws nothing", () => {
  // From 2 cards, play 1 -> 1 left -> draw 2.
  let g = started();
  g.pile = [card("3S", 3)];
  g.players[0].hand = [card("5H", 5, "H"), card("6H", 6, "H")];
  let before = g.drawPile.length;
  applyAction(g, 0, { type: "play", zone: "hand", cardIds: ["5H"] });
  assert.equal(g.players[0].hand.length, 3);
  assert.equal(g.drawPile.length, before - 2);

  // From 1, play it -> 0 left -> draw 3.
  g = started();
  g.pile = [card("3S", 3)];
  g.players[0].hand = [card("6H", 6, "H")];
  before = g.drawPile.length;
  applyAction(g, 0, { type: "play", zone: "hand", cardIds: ["6H"] });
  assert.equal(g.players[0].hand.length, 3);
  assert.equal(g.drawPile.length, before - 3);

  // From 3, play 1 -> 2 left -> draw 1.
  g = started();
  g.pile = [card("3S", 3)];
  g.players[0].hand = [card("5H", 5, "H"), card("6H", 6, "H"), card("8C", 8, "C")];
  before = g.drawPile.length;
  applyAction(g, 0, { type: "play", zone: "hand", cardIds: ["5H"] });
  assert.equal(g.players[0].hand.length, 3);
  assert.equal(g.drawPile.length, before - 1);

  // Holding 3+ after the play draws nothing.
  g = started();
  g.pile = [card("3S", 3)];
  g.players[0].hand = [card("5H", 5, "H"), card("6H", 6, "H"), card("8C", 8, "C"), card("9D", 9, "D")];
  before = g.drawPile.length;
  applyAction(g, 0, { type: "play", zone: "hand", cardIds: ["5H"] });
  assert.equal(g.players[0].hand.length, 3);
  assert.equal(g.drawPile.length, before);

  // Partial draw when the pile has fewer cards than needed.
  g = started();
  g.pile = [card("3S", 3)];
  g.players[0].hand = [card("6H", 6, "H")];
  g.drawPile = [card("2C", 2, "C")];
  applyAction(g, 0, { type: "play", zone: "hand", cardIds: ["6H"] });
  assert.equal(g.players[0].hand.length, 1);
  assert.equal(g.drawPile.length, 0);

  // After a pickup that leaves fewer than 3, refill.
  g = started();
  g.pile = [card("4S", 4)];
  g.players[0].hand = [card("2H", 2, "H")];
  before = g.drawPile.length;
  applyAction(g, 0, { type: "pickup" });
  assert.equal(g.players[0].hand.length, 3);
  assert.equal(g.drawPile.length, before - 1);

  // After playing a set that leaves 1, refill to 3.
  g = started();
  g.pile = [card("3S", 3)];
  g.players[0].hand = [card("7H", 7, "H"), card("7D", 7, "D"), card("9C", 9, "C")];
  before = g.drawPile.length;
  applyAction(g, 0, { type: "play", zone: "hand", cardIds: ["7H", "7D"] });
  assert.equal(g.players[0].hand.length, 3);
  assert.equal(g.drawPile.length, before - 2);
});

test("Rule 9: winner does not draw after going out, and face-up waits until the draw pile is gone", () => {
  const g = started();
  g.drawPile = [];
  g.pile = [card("3S", 3)];
  g.players[0].hand = [card("9H", 9, "H")];
  g.players[0].faceUp = [];
  g.players[0].faceDown = [];
  applyAction(g, 0, { type: "play", zone: "hand", cardIds: ["9H"] });
  assert.equal(g.phase, "finished");
  assert.equal(g.winner, 0);
  assert.equal(g.players[0].hand.length, 0);

  const g2 = started();
  g2.drawPile = [card("2C", 2, "C"), card("2D", 2, "D")];
  g2.players[0].hand = [];
  g2.players[0].faceUp = [card("4S", 4), card("4H", 4, "H"), card("8H", 8, "H")];
  assert.notEqual(getActiveZone(g2, 0), "faceUp");
  assert.throws(() => applyAction(g2, 0, { type: "play", zone: "faceUp", cardIds: ["4S", "4H"] }));
});

test("Rejected play does not increment turnCount", () => {
  const g = started();
  g.pile = [card("9S", 9)];
  g.players[0].hand = [card("4H", 4, "H"), card("5H", 5, "H"), card("6C", 6, "C")];
  const before = g.turnCount;
  assert.throws(() => applyAction(g, 0, { type: "play", zone: "hand", cardIds: ["4H"] }));
  assert.equal(g.turnCount, before);
  applyAction(g, 0, { type: "pickup" });
  assert.equal(g.turnCount, before + 1);
});

test("Face-up same-rank set may be played together once only face-up cards remain", () => {
  const g = started();
  g.drawPile = [];
  g.pile = [card("3C", 3, "C")];
  g.players[0].hand = [];
  g.players[0].faceUp = [card("4S", 4), card("4H", 4, "H"), card("8H", 8, "H")];
  g.players[0].faceDown = [card("2D", 2, "D")];
  assert.equal(getActiveZone(g, 0), "faceUp");
  const legal = getLegalActions(g, 0);
  assert.equal(legal.some((a) => a.type === "play" && a.zone === "faceUp" && a.cardIds.length === 2), true);
  applyAction(g, 0, { type: "play", zone: "faceUp", cardIds: ["4S", "4H"] });
  assert.deepEqual(g.players[0].faceUp.map((c) => c.id), ["8H"]);
  assert.equal(g.pile[g.pile.length - 1].rank, 4);

  const bad = started();
  bad.drawPile = [];
  bad.pile = [card("4D", 4, "D")];
  bad.players[0].hand = [];
  bad.players[0].faceUp = [card("4S", 4), card("4H", 4, "H")];
  assert.throws(() => applyAction(bad, 0, { type: "play", zone: "faceUp", cardIds: ["4S", "4H"] }), /does not beat/);
});

test("Rules 10, 11, 12 & unconfirmed-inference flag: Face-up -> Blind beat -> Blind miss -> Configurable hand-before-blind -> Win", () => {
  const g = createGame({
    playerNames: ["Alex", "Maya", "Liam", "Elena"],
    _testDealer: 3,
    config: { playHandBeforeNextBlindFlip: true },
  });
  for (let i = 0; i < 4; i++) submitSetup(g, i, g.players[i].dealt6.slice(0, 3).map((c) => c.id));
  g.drawPile = [];
  g.currentPlayer = 0;
  g.pile = [{ id: "8S", rank: 8, suit: "S", isJoker: false }];
  g.players[0].hand = [];
  g.players[0].faceUp = [{ id: "10H", rank: 10, suit: "H", isJoker: false }];
  g.players[0].faceDown = [
    { id: "4C", rank: 4, suit: "C", isJoker: false },
    { id: "KS", rank: RANK_KING, suit: "S", isJoker: false },
  ];

  // Active zone is faceUp
  assert.equal(getActiveZone(g, 0), "faceUp");
  applyAction(g, 0, { type: "play", zone: "faceUp", cardIds: ["10H"] });
  assert.equal(g.players[0].faceUp.length, 0);

  // Now blind flip MISS (4C cannot beat 10H)
  g.currentPlayer = 0;
  assert.equal(getActiveZone(g, 0), "faceDown");
  applyAction(g, 0, { type: "blindFlip", slotIndex: 0 });
  assert.equal(g.lastBlindFlip.beat, false);
  assert.equal(g.pile.length, 0);
  assert.equal(g.players[0].hand.some((c) => c.id === "4C"), true);
  assert.equal(g.players[0].faceDown.length, 1);

  // With playHandBeforeNextBlindFlip = true, must play hand first
  assert.equal(getActiveZone(g, 0), "hand");
  // With playHandBeforeNextBlindFlip = false, may play hand OR blind flip
  g.config.playHandBeforeNextBlindFlip = false;
  assert.equal(getActiveZone(g, 0), "hand_or_blind");
  g.config.playHandBeforeNextBlindFlip = true;

  // Clear hand, then blind flip BEAT on last card -> Rule 12 WIN!
  g.players[0].hand = [];
  g.pile = [{ id: "9C", rank: 9, suit: "C", isJoker: false }];
  g.currentPlayer = 0;
  applyAction(g, 0, { type: "blindFlip", slotIndex: 0 });
  assert.equal(g.lastBlindFlip.beat, true);
  assert.equal(g.phase, "finished");
  assert.equal(g.winner, 0);
  assert.equal(g.players[0].isOut, true);
});

test("Structural anti-peek: buildBotView hides drawPile, all faceDown cards, and other players' hands", () => {
  const g = createGame({ playerNames: ["Alex", "Maya", "Liam", "Elena"], _testDealer: 0 });
  for (let i = 0; i < 4; i++) {
    submitSetup(g, i, chooseBotSetup(g.players[i].dealt6, g.players[i].difficulty));
  }
  const view = buildBotView(g, 3);
  assert.equal(Object.isFrozen(view), true);
  assert.equal("drawPile" in view, false);
  assert.equal("myFaceDown" in view, false);
  assert.equal("pileCards" in view, false);
  assert.equal("playedHistory" in view, false);
  assert.equal(typeof view.drawPileCount, "number");
  assert.equal(typeof view.myFaceDownCount, "number");
  for (const pl of view.players) {
    assert.equal("hand" in pl, false);
    assert.equal("faceDown" in pl, false);
    assert.equal(typeof pl.handCount, "number");
    assert.equal(typeof pl.faceDownCount, "number");
  }
  // Ensure Hard, Medium, Easy all pick legal actions from sanitized view
  for (const diff of ["easy", "medium", "hard"]) {
    const act = chooseBotAction(view, diff);
    assert.ok(["play", "pickup", "blindFlip"].includes(act.type));
  }
});

test("PG name filter & random bot names", () => {
  assert.equal(validateName("Jeremy").ok, true);
  assert.equal(validateName("Sam_99").ok, false); // Version 3: digits and underscores are no longer accepted
  assert.equal(validateName("Sam-Lee").ok, true);
  assert.equal(validateName("O'Neil").ok, true);
  assert.equal(validateName("Zoë").ok, true);
  assert.equal(validateName("José").ok, true);
  const nonLatin = validateName("李雷");
  assert.equal(nonLatin.ok, false);
  assert.equal(nonLatin.reason, "Please use Latin letters for your name.");
  assert.equal(validateName("A").ok, false);
  assert.equal(validateName("f*ck").ok, false);
  assert.equal(validateName("sh1thead").ok, false);
  assert.equal(validateName("Asshole123").ok, false);
  for (const n of BOT_NAME_POOL) {
    assert.equal(validateName(n).ok, true, `Bot name ${n} must pass PG filter`);
  }
  const picked = pickBotNames(3, "Maya");
  assert.equal(picked.length, 3);
  assert.equal(new Set(picked).size, 3);
  assert.equal(picked.includes("Maya"), false);
});

test("Build 1 config & test-build-only flags off by default", () => {
  assert.equal(BUILD_INFO.versionCode, 16);
  assert.equal(BUILD_INFO.label, "Build 3 · Version 1");
  assert.equal(BUILD_INFO.credits, "Designed and created by SlimeTrail Productions");
  assert.equal(DEFAULT_CONFIG.playHandBeforeNextBlindFlip, true);
  assert.equal(typeof DEFAULT_CONFIG.testBuildFeatures.adaptiveLearning, "boolean");
  assert.equal(DEFAULT_CONFIG.hardLadder, true);
  assert.equal("hardLadder" in DEFAULT_CONFIG.testBuildFeatures, false);
  assert.equal(DEFAULT_CONFIG.testBuildFeatures.sendStatsToTeam, false);
});


test("Combined finish: last hand cards may add same-rank face-up cards when the draw pile is empty", () => {
  const g = started();
  g.drawPile = [];
  g.pile = [card("3C", 3, "C")];
  g.players[0].hand = [card("4S", 4)];
  g.players[0].faceUp = [card("4H", 4, "H"), card("4D", 4, "D"), card("8H", 8, "H")];
  g.players[0].faceDown = [card("2C", 2, "C")];
  const legal = getLegalActions(g, 0);
  assert.equal(legal.some((a) => a.faceUpCardIds && a.faceUpCardIds.length === 2), true);
  applyAction(g, 0, { type: "play", zone: "hand", cardIds: ["4S"], faceUpCardIds: ["4H", "4D"] });
  assert.equal(g.players[0].hand.length, 0);
  assert.deepEqual(g.players[0].faceUp.map((c) => c.id), ["8H"]);
  assert.equal(g.pile.length, 4);

  const drawLeft = started();
  drawLeft.drawPile = [card("2H", 2, "H")];
  drawLeft.pile = [card("3C", 3, "C")];
  drawLeft.players[0].hand = [card("4S", 4)];
  drawLeft.players[0].faceUp = [card("4H", 4, "H")];
  assert.throws(
    () => applyAction(drawLeft, 0, { type: "play", zone: "hand", cardIds: ["4S"], faceUpCardIds: ["4H"] }),
    /draw pile is empty/
  );

  const notEmpty = started();
  notEmpty.drawPile = [];
  notEmpty.pile = [card("3C", 3, "C")];
  notEmpty.players[0].hand = [card("4S", 4), card("9H", 9, "H")];
  notEmpty.players[0].faceUp = [card("4H", 4, "H")];
  assert.throws(
    () => applyAction(notEmpty, 0, { type: "play", zone: "hand", cardIds: ["4S"], faceUpCardIds: ["4H"] }),
    /empty the hand/
  );

  const mixed = started();
  mixed.drawPile = [];
  mixed.pile = [card("3C", 3, "C")];
  mixed.players[0].hand = [card("4S", 4)];
  mixed.players[0].faceUp = [card("8H", 8, "H")];
  assert.throws(
    () => applyAction(mixed, 0, { type: "play", zone: "hand", cardIds: ["4S"], faceUpCardIds: ["8H"] }),
    /same rank/
  );

  const low = started();
  low.drawPile = [];
  low.pile = [card("9C", 9, "C")];
  low.players[0].hand = [card("4S", 4)];
  low.players[0].faceUp = [card("4H", 4, "H")];
  assert.throws(
    () => applyAction(low, 0, { type: "play", zone: "hand", cardIds: ["4S"], faceUpCardIds: ["4H"] }),
    /does not beat/
  );
});


test("Combined finish multi-hand-card & engine validator (t3599u/t3601u)", () => {
  const g = started();
  g.drawPile = [];
  g.pile = [card("2C", 2, "C")];
  g.players[0].hand = [card("3S", 3), card("3D", 3, "D")];
  g.players[0].faceUp = [card("3H", 3, "H"), card("8H", 8, "H")];
  g.players[0].faceDown = [card("5D", 5, "D")];

  // Full multi-hand-card combo (3S + 3D + face-up 3H) is legal
  assert.equal(
    isLegalAction(g, 0, { type: "play", zone: "hand", cardIds: ["3S", "3D"], faceUpCardIds: ["3H"] }),
    true
  );
  // Lowering face-up 3H leaves plain hand play (3S + 3D) -> legal
  assert.equal(
    isLegalAction(g, 0, { type: "play", zone: "hand", cardIds: ["3S", "3D"] }),
    true
  );
  // Lowering 3D while 3H stays raised leaves partial combo (3S + 3H) -> illegal, state unchanged on applyAction
  assert.equal(
    isLegalAction(g, 0, { type: "play", zone: "hand", cardIds: ["3S"], faceUpCardIds: ["3H"] }),
    false
  );
  const tcBefore = g.turnCount;
  assert.throws(
    () => applyAction(g, 0, { type: "play", zone: "hand", cardIds: ["3S"], faceUpCardIds: ["3H"] }),
    /empty the hand/
  );
  assert.equal(g.turnCount, tcBefore);
  assert.equal(g.players[0].hand.length, 2);

  // Executing the legal multi-hand-card combo clears hand + face-up 3H
  applyAction(g, 0, { type: "play", zone: "hand", cardIds: ["3S", "3D"], faceUpCardIds: ["3H"] });
  assert.equal(g.players[0].hand.length, 0);
  assert.deepEqual(g.players[0].faceUp.map((c) => c.id), ["8H"]);
  assert.equal(g.pile.length, 4);
});

test("Name filter allows Cook, coook, cooook while still blocking cok", () => {
  assert.equal(validateName("Cook").ok, true);
  assert.equal(validateName("coook").ok, true);
  assert.equal(validateName("cooook").ok, true);
  assert.equal(validateName("cok").ok, false);
});


test("Build 1 Version 8: bot portraits are 3 distinct picks from the 12 approved opponents", async () => {
  const { pickBotPortraits } = await import("../web/src/names.js");
  const seen = new Set();
  for (let i = 0; i < 2000; i++) {
    const p = pickBotPortraits(3);
    assert.equal(p.length, 3);
    assert.equal(new Set(p).size, 3, "no duplicate portraits at one table");
    for (const n of p) {
      assert.ok(Number.isInteger(n) && n >= 1 && n <= 12);
      seen.add(n);
    }
  }
  assert.equal(seen.size, 12, "all 12 portraits can appear");
});

test("Build 1 Version 8: card faces, jokers and back use the approved art; both jokers stay distinct", async () => {
  const { renderCardFaceSVG, renderCardBackSVG, createDeck } = await import("../web/src/cards.js");
  const deck = createDeck();
  const srcs = new Set();
  for (const c of deck) {
    const html = renderCardFaceSVG(c);
    const m = html.match(/src="([^"]+)"/);
    assert.ok(m, "card renders an image");
    srcs.add(m[1]);
  }
  assert.equal(srcs.size, 54);
  assert.ok(srcs.has("assets/art/joker-high.webp") && srcs.has("assets/art/joker-low.webp"));
  assert.match(renderCardBackSVG(), /assets\/art\/card-back\.webp/);
  const fs = await import("node:fs");
  for (const s of [...srcs, "assets/art/card-back.webp"]) assert.ok(fs.existsSync("web/" + s), s + " exists");
  for (let i = 1; i <= 12; i++) assert.ok(fs.existsSync("web/assets/art/opponents/opponent-" + String(i).padStart(2, "0") + ".webp"));
  assert.ok(fs.existsSync("web/assets/art/table/table-topdown.webp"));
});


test("Build 1 Version 9: empty-pile pickup is a clean no-op in applyAction", () => {
  const st = createGame({ playerNames: ["You", "B1", "B2", "B3"] });
  for (let i = 0; i < 4; i++) submitSetup(st, i, chooseBotSetup(st.players[i].dealt6, "medium"));
  st.pile = [];
  const beforeTurn = st.currentPlayer;
  const beforeCount = st.turnCount;
  const beforeHandLen = st.players[beforeTurn].hand.length;
  const res = applyAction(st, beforeTurn, { type: "pickup" });
  assert.equal(res, st);
  assert.equal(st.currentPlayer, beforeTurn, "turn must not advance on empty-pile pickup");
  assert.equal(st.turnCount, beforeCount, "turnCount must not increment on empty-pile pickup");
  assert.equal(st.players[beforeTurn].hand.length, beforeHandLen, "hand must be unchanged");
  assert.equal(isLegalAction(st, beforeTurn, { type: "pickup" }), false, "isLegalAction still reports false for empty pile");
});

test("Build 1 Version 9: friendly error wording covers every engine error and never exposes Rule N:", () => {
  assert.ok(ENGINE_ERROR_MAPPINGS.length >= 25, "all rules.js error patterns mapped");
  for (const entry of ENGINE_ERROR_MAPPINGS) {
    const msg = formatPlayerError(new Error(entry.example));
    assert.ok(msg && msg.length > 3, `mapped message non-empty for ${entry.example}`);
    assert.ok(!/Rule \d/i.test(msg), `player message must not contain Rule N: ${msg}`);
    const match = entry.example.match(entry.pattern);
    assert.ok(match, `example matches pattern: ${entry.example}`);
    const hint = entry.buttonHint(match);
    assert.ok(hint && hint.length > 2, `button hint non-empty for ${entry.example}`);
    assert.ok(!/Rule \d/i.test(hint), `button hint must not contain Rule N: ${hint}`);
  }
  assert.equal(formatPlayerError(new Error("Some unexpected internal failure")), GENERIC_PLAYER_ERROR);
  assert.equal(formatPlayerError(""), GENERIC_PLAYER_ERROR);

  // Verify getDisabledPlayHint returns accurate engine-derived hints
  const st = createGame({ playerNames: ["You", "B1", "B2", "B3"] });
  for (let i = 0; i < 4; i++) submitSetup(st, i, chooseBotSetup(st.players[i].dealt6, "medium"));
  st.currentPlayer = 0;
  st.drawPile = [];
  const dk = createDeck();
  const c9s = dk.find((c) => !c.isJoker && c.rank === 9);
  const c5c = dk.find((c) => !c.isJoker && c.rank === 5);
  const tens = dk.filter((c) => !c.isJoker && c.rank === 10);
  const c10d = tens[0];
  const c10s = tens[1];
  const c11h = dk.find((c) => !c.isJoker && c.rank === 11);
  st.pile = [c9s];
  st.players[0].hand = [c5c, c10d, c11h];
  st.players[0].faceUp = [c10s];
  assert.equal(getDisabledPlayHint(st, 0, { type: "play", zone: "hand", cardIds: [c10d.id, c11h.id] }), "Pick One Rank");
  assert.match(getDisabledPlayHint(st, 0, { type: "play", zone: "hand", cardIds: [c5c.id] }), /^Must Beat 9/);
  assert.equal(getDisabledPlayHint(st, 0, { type: "play", zone: "hand", cardIds: [c10d.id], faceUpCardIds: [c10s.id] }), "Select All Hand Cards");
  assert.equal(getDisabledPlayHint(st, 0, { type: "play", zone: "faceUp", cardIds: [c10s.id] }), "Play From Hand First");
});

test("Build 1 Version 9: portrait-matched name pools validate 108/108 and pickBotNamesForPortraits matches pools with no duplicates", () => {
  assert.equal(Object.keys(PORTRAIT_NAME_POOLS).length, 12);
  let total = 0;
  for (let id = 1; id <= 12; id++) {
    const pool = PORTRAIT_NAME_POOLS[id];
    assert.ok(Array.isArray(pool) && pool.length >= 8, `portrait ${id} has >= 8 names`);
    for (const n of pool) {
      const v = validateName(n);
      assert.equal(v.ok, true, `portrait ${id} name "${n}" passes validateName`);
      total++;
    }
  }
  assert.equal(total, 108);
  for (let i = 0; i < 300; i++) {
    const portraits = pickBotPortraits(3);
    const names = pickBotNamesForPortraits(portraits, "Marcus");
    assert.equal(names.length, 3);
    assert.equal(new Set(names.map((x) => x.toLowerCase())).size, 3, "no duplicate names at table");
    assert.ok(!names.some((x) => x.toLowerCase() === "marcus"), "excludes player name");
    for (let j = 0; j < 3; j++) {
      assert.ok(PORTRAIT_NAME_POOLS[portraits[j]].includes(names[j]), `name ${names[j]} belongs to portrait ${portraits[j]}`);
    }
  }
});

test("Build 1 Version 9: BUILD_INFO version, versionCode, versionName, and label are aligned", () => {
  assert.equal(BUILD_INFO.version, 1);
  assert.equal(BUILD_INFO.versionCode, 16);
  assert.equal(BUILD_INFO.versionName, "3.0.1");
  assert.equal(BUILD_INFO.label, "Build 3 · Version 1");
});


test("Build 2 Version 1: adaptive learning setting persists across saves and loads", () => {
  const had = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  const map = new Map();
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    writable: true,
    value: {
      getItem: (k) => (map.has(k) ? map.get(k) : null),
      setItem: (k, v) => map.set(k, String(v)),
      removeItem: (k) => map.delete(k),
    },
  });
  try {
    assert.equal(loadSettings().adaptiveLearning, true, "fresh load defaults to on");
    localStorage.setItem("blind_throne_settings_v1", JSON.stringify({ playerName: "Alex", muted: false }));
    assert.equal(loadSettings().adaptiveLearning, true, "older settings without the field default to on");
    saveSettings({ adaptiveLearning: false });
    assert.equal(loadSettings().adaptiveLearning, false, "turning learning off persists");
    saveSettings({ muted: true });
    assert.equal(loadSettings().adaptiveLearning, false, "saving another setting keeps learning off");
    saveSettings({ adaptiveLearning: true });
    assert.equal(loadSettings().adaptiveLearning, true, "turning learning back on persists");
    map.clear();
    assert.equal(loadSettings().adaptiveLearning, true, "fresh load after clearing defaults to on");
  } finally {
    if (had) Object.defineProperty(globalThis, "localStorage", had);
    else delete globalThis.localStorage;
  }
});

test("Build 2 Version 1: flavor flags, per-bot isolation, anonymous stats & learning bounds hold", () => {
  assert.equal(FLAVOR, "internal");
  assert.equal(ADAPTIVE_LEARNING, true);
  {
    const root = new URL("../android-app/app/src/store/assets/", import.meta.url);
    for (const name of ["flavor.js", "adaptive-bridge.js", "internal-features.js"]) {
      assert.equal(storeFs.existsSync(new URL("src/" + name, root)), false, "store omits " + name);
    }
    const gradle = storeFs.readFileSync(new URL("../android-app/app/build.gradle.kts", import.meta.url), "utf8");
    assert.match(gradle, /create\("store"\)[\s\S]*?buildConfigField\("boolean", "ADAPTIVE_LEARNING", "false"\)/);
    const scan = (dir, relPrefix = "") => {
      for (const e of storeFs.readdirSync(dir, { withFileTypes: true })) {
        const rel = relPrefix ? relPrefix + "/" + e.name : e.name;
        const child = new URL(e.name + (e.isDirectory() ? "/" : ""), dir);
        if (e.isDirectory()) {
          scan(child, rel);
        } else if (/\.(js|css|html|json|webmanifest)$/.test(e.name)) {
          const txt = storeFs.readFileSync(child, "utf8");
          // Requirement B: broad learner grep scoped to game sources (excluding byte-identical vendored Firebase SDK)
          if (!rel.startsWith("vendor/firebase/")) {
            assert.doesNotMatch(txt, /learn|weights|adaptive|exportStats|testBuildFeatures|onChoice|loadBotWeights/i, child.pathname);
          }
          // Requirement B second check: explicit learner symbols must not appear anywhere in the store bundle
          assert.doesNotMatch(txt, /\b(loadBotWeights|exportStats|ADAPTIVE_LEARNING)\b/, "strict store check: " + child.pathname);
        }
      }
    };
    scan(root);
  }

  const map = new Map();
  const fakeStorage = {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };

  resetAllBotLearning(fakeStorage);
  for (const diff of ["easy", "medium", "hard"]) {
    for (const k of ["hoard", "split", "faceUpPair", "combine", "voluntaryPickup"]) {
      const b = LEARNING_BOUNDS[diff][k];
      assert.equal(clampWeight(diff, k, -999), b.min);
      assert.equal(clampWeight(diff, k, 999), b.max);
      assert.equal(clampWeight(diff, k, NaN), b.def);
    }
  }
  assert.ok(LEARNING_BOUNDS.easy.hoard.max < LEARNING_BOUNDS.medium.hoard.min);
  assert.ok(LEARNING_BOUNDS.medium.hoard.max < LEARNING_BOUNDS.hard.hoard.min);
  assert.ok(LEARNING_BOUNDS.hard.hoard.min >= 0.65);
  assert.ok(LEARNING_BOUNDS.hard.split.min >= 0.65);

  const st = createGame({
    playerNames: ["SecretPlayerName", "BotE", "BotM", "BotH"],
    difficulties: ["human", "easy", "medium", "hard"],
    config: { ...DEFAULT_CONFIG, testBuildFeatures: { ...DEFAULT_CONFIG.testBuildFeatures, adaptiveLearning: true } },
  });
  st.phase = "finished";
  st.winner = 0;
  recordBotChoice(st, 1, "hoard", true);
  recordBotChoice(st, 2, "split", true);
  recordBotChoice(st, 3, "hoard", true);
  updateBotLearningAfterMatch(st, fakeStorage);
  assert.ok(map.has("blind_throne_bot_s1_easy_v2"));
  assert.ok(map.has("blind_throne_bot_s2_medium_v2"));
  assert.ok(map.has("blind_throne_bot_s3_hard_v2"));

  const statEntry = recordAnonymousMatchStats(st, 0, fakeStorage);
  assert.ok(!JSON.stringify(statEntry).includes("SecretPlayerName"));
});


test("Build 2 Version 2: Hard mode keeps three seat learning stores separate", () => {
  const map = new Map();
  const fakeStorage = {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };
  resetAllBotLearning(fakeStorage);
  fakeStorage.setItem("blind_throne_bot_learn_hard_v1", JSON.stringify({
    hoard: 0.9, split: 0.9, faceUpPair: 0.8, combine: 0.9, voluntaryPickup: 0.1, games: 4, wins: 2, losses: 2,
  }));
  const keys = [1, 2, 3].map((seat) => botStoreKey(seat, "hard"));
  assert.equal(new Set(keys).size, 3);
  assert.deepEqual(keys, [
    "blind_throne_bot_s1_hard_v2",
    "blind_throne_bot_s2_hard_v2",
    "blind_throne_bot_s3_hard_v2",
  ]);
  const loaded = [1, 2, 3].map((seat) => loadBotWeights("hard", seat, fakeStorage));
  assert.equal(loaded[0].games, 4);
  assert.equal(loaded[1].games, 4);
  assert.equal(loaded[2].games, 4);
  assert.equal(fakeStorage.getItem(keys[0]), fakeStorage.getItem("blind_throne_bot_learn_hard_v1"));

  const st = createGame({
    playerNames: ["Player", "BotA", "BotB", "BotC"],
    difficulties: ["human", "hard", "hard", "hard"],
    config: { ...DEFAULT_CONFIG, testBuildFeatures: { ...DEFAULT_CONFIG.testBuildFeatures, adaptiveLearning: true } },
  });
  st.phase = "finished";
  st.winner = 1;
  recordBotChoice(st, 1, "hoard", true);
  recordBotChoice(st, 1, "hoard", true);
  const before = keys.map((k) => fakeStorage.getItem(k));
  const seat1 = JSON.parse(before[0]);
  seat1.hoard = 0.7;
  seat1.games = 9;
  fakeStorage.setItem(keys[0], JSON.stringify(seat1));
  assert.notEqual(fakeStorage.getItem(keys[0]), before[0], "seat 1 write lands in its own store");
  assert.equal(fakeStorage.getItem(keys[1]), before[1], "seat 2 unchanged by seat 1 write");
  assert.equal(fakeStorage.getItem(keys[2]), before[2], "seat 3 unchanged by seat 1 write");
  assert.equal(loadBotWeights("hard", 2, fakeStorage).games, 4);
  assert.equal(loadBotWeights("hard", 3, fakeStorage).games, 4);
  updateBotLearningAfterMatch(st, fakeStorage);

  const stat = recordAnonymousMatchStats(st, 0, fakeStorage);
  assert.equal(stat.mode, "hard");

  resetAllBotLearning(fakeStorage);
  for (const k of [...keys, "blind_throne_bot_learn_hard_v1", "blind_throne_bot_learn_easy_v1", "blind_throne_bot_learn_medium_v1"]) {
    assert.equal(fakeStorage.getItem(k), null, k + " cleared");
  }
});

function withLadderStorage(fn) {
  const had = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  const map = new Map();
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    writable: true,
    value: {
      getItem: (k) => (map.has(k) ? map.get(k) : null),
      setItem: (k, v) => map.set(k, String(v)),
      removeItem: (k) => map.delete(k),
    },
  });
  try {
    fn(map);
  } finally {
    if (had) Object.defineProperty(globalThis, "localStorage", had);
    else delete globalThis.localStorage;
  }
}

function ladderMatch(mode) {
  return {
    ...DEFAULT_CONFIG,
    mode,
    hardLadder: DEFAULT_CONFIG.hardLadder && mode === "hard",
  };
}

test("Hard ladder: three human wins in a row step the tier up and persist locally", () => {
  withLadderStorage((map) => {
    const hard = ladderMatch("hard");
    assert.equal(DEFAULT_CONFIG.hardLadder, true);
    assert.equal(loadLadderState(hard).tier, 0);
    recordLadderOutcome(true, hard);
    recordLadderOutcome(true, hard);
    recordLadderOutcome(false, hard);
    assert.equal(loadLadderState(hard).winStreak, 0, "a bot win breaks the streak");
    recordLadderOutcome(true, hard);
    recordLadderOutcome(true, hard);
    assert.equal(loadLadderState(hard).tier, 0);
    assert.equal(loadLadderState(hard).winStreak, 2);
    recordLadderOutcome(true, hard);
    assert.equal(loadLadderState(hard).tier, 1);
    assert.equal(loadLadderState(hard).winStreak, 0);
    recordLadderOutcome(true, hard);
    const saved = JSON.parse(map.get("blind_throne_ladder_v1"));
    assert.equal(saved.tier, 1);
    assert.equal(saved.winStreak, 1);
    const before = map.get("blind_throne_ladder_v1");
    resetAllBotLearning();
    assert.equal(map.get("blind_throne_ladder_v1"), before, "resetting learning keeps the ladder");
  });
});

test("Hard ladder: tier is capped at the top", () => {
  withLadderStorage(() => {
    const hard = ladderMatch("hard");
    const tiers = [];
    for (let block = 0; block < 6; block++) {
      for (let i = 0; i < 3; i++) recordLadderOutcome(true, hard);
      tiers.push(loadLadderState(hard).tier);
    }
    assert.deepEqual(tiers, [1, 2, 3, 3, 3, 3]);
  });
});

test("Hard ladder: two of three bot wins keep the current tier and mark it set", () => {
  withLadderStorage(() => {
    const hard = ladderMatch("hard");
    for (let i = 0; i < 3; i++) recordLadderOutcome(true, hard);
    assert.equal(loadLadderState(hard).tier, 1);
    assert.equal(loadLadderState(hard).hardIsSet, false);
    recordLadderOutcome(false, hard);
    recordLadderOutcome(true, hard);
    assert.equal(loadLadderState(hard).hardIsSet, false);
    recordLadderOutcome(false, hard);
    const st = loadLadderState(hard);
    assert.equal(st.tier, 1);
    assert.equal(st.hardIsSet, true);
    recordLadderOutcome(true, hard);
    recordLadderOutcome(true, hard);
    assert.equal(loadLadderState(hard).tier, 1);
  });
});

test("Hard ladder: never applies in Easy or Medium", () => {
  withLadderStorage((map) => {
    const hard = ladderMatch("hard");
    for (let i = 0; i < 4; i++) recordLadderOutcome(true, hard);
    const before = map.get("blind_throne_ladder_v1");
    for (const mode of ["easy", "medium"]) {
      for (const cfg of [ladderMatch(mode), { ...DEFAULT_CONFIG, mode, hardLadder: true }]) {
        assert.equal(loadLadderState(cfg).active, false);
        assert.equal(loadLadderState(cfg).tier, 0);
        for (const result of [true, true, true, false, false, true]) {
          assert.equal(recordLadderOutcome(result, cfg), null);
        }
        assert.equal(map.get("blind_throne_ladder_v1"), before, mode + " leaves the saved ladder unchanged");
      }
    }
  });
});

console.log(`\nALL ${passed} RULES CHECKS PASSED!`);
