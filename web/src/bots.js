// Fair AI bots (Easy, Medium, Hard) — structurally prevented from peeking at hidden cards.
import { canBeat, getActiveZone, getPileTop } from "./rules.js";
import { RANK_ACE, RANK_JOKER, RANK_KING } from "./cards.js";
import { randomInt, randomFloat } from "./rng.js";

/**
 * Builds a STRICTLY SANITIZED view for a bot.
 * NEVER exposes:
 * - drawPile cards (only drawPileCount)
 * - any player's faceDown cards (only faceDownCount)
 * - any other player's hand cards (only handCount)
 */
export function getBotView(state, botIndex) {
  const me = state.players[botIndex];
  const top = getPileTop(state);
  return {
    myIndex: botIndex,
    myName: me.name,
    myHand: me.hand.map((c) => ({ ...c })),
    myFaceUp: me.faceUp.map((c) => ({ ...c })),
    myFaceDownCount: me.faceDown.length,
    myActiveZone: getActiveZone(state, botIndex),
    pileTop: top ? { ...top } : null,
    pileCount: state.pile.length,
    pileCards: state.pile.map((c) => ({ ...c })),
    drawPileCount: state.drawPile.length,
    playedHistory: state.playedHistory.map((c) => ({ ...c })),
    players: state.players.map((p) => ({
      index: p.index,
      name: p.name,
      handCount: p.hand.length,
      faceUp: p.faceUp.map((c) => ({ ...c })),
      faceDownCount: p.faceDown.length,
      isOut: p.isOut,
    })),
    config: {
      playHandBeforeNextBlindFlip: state.config.playHandBeforeNextBlindFlip,
      testBuildFeatures: { ...state.config.testBuildFeatures },
    },
  };
}

/**
 * Bot chooses 3 of its own 6 dealt cards to place face down.
 * Only sees its own dealt6.
 */
export function chooseBotSetup(dealt6, difficulty = "medium") {
  const sorted = [...dealt6].sort((a, b) => a.rank - b.rank);
  if (difficulty === "easy") {
    // Easy puts lower cards face down, keeping mid/high face up
    return sorted.slice(0, 3).map((c) => c.id);
  }
  if (difficulty === "medium") {
    // Medium puts 2 high cards + 1 medium face down for endgame survival
    const picks = [sorted[5], sorted[4], sorted[2]];
    return picks.map((c) => c.id);
  }
  // Hard: hides its 3 strongest cards face down so blind flips in endgame have highest win rate,
  // while keeping mid-high cards face up to clear smoothly.
  return sorted.slice(3, 6).map((c) => c.id);
}

function groupCardsByRank(cards) {
  const map = new Map();
  for (const c of cards) {
    if (!map.has(c.rank)) map.set(c.rank, []);
    map.get(c.rank).push(c);
  }
  return [...map.entries()].sort((a, b) => a[0] - b[0]);
}

/**
 * Chooses a legal action using ONLY the sanitized `botView`.
 */
function chooseBotActionCore(botView, difficulty = "medium", { ladderTier = 0 } = {}) {
  const zone = botView.myActiveZone;
  const top = botView.pileTop;

  // Blind flip stage
  if (zone === "faceDown") {
    const slotIndex = randomInt(botView.myFaceDownCount);
    return { type: "blindFlip", slotIndex };
  }

  // If playHandBeforeNextBlindFlip is false and bot is in hand_or_blind, prefer playing hand if legal
  const playZone = zone === "faceUp" ? "faceUp" : "hand";
  const source = playZone === "hand" ? botView.myHand : botView.myFaceUp;
  const groups = groupCardsByRank(source).filter(([rank]) => canBeat(rank, top));

  // No legal play -> must pick up (if pile non-empty)
  if (groups.length === 0) {
    if (zone === "hand_or_blind" && botView.myFaceDownCount > 0) {
      return { type: "blindFlip", slotIndex: randomInt(botView.myFaceDownCount) };
    }
    return { type: "pickup" };
  }

  // Check if any opponent is nearly out (1-2 total cards left)
  const urgentOpponent = botView.players.some(
    (p) =>
      p.index !== botView.myIndex &&
      !p.isOut &&
      p.handCount + p.faceUp.length + p.faceDownCount <= 2
  );

  // --- EASY BOT: plays any legal card, rarely hoards ---
  if (difficulty === "easy") {
    // Rarely hoards (~4%) if pile is tiny and contains an Ace/Joker
    const pileHasPower = botView.pileCards.some((c) => c.rank >= RANK_ACE);
    if (
      botView.pileCount > 0 &&
      botView.pileCount <= 2 &&
      pileHasPower &&
      !urgentOpponent &&
      randomFloat() < 0.04
    ) {
      return { type: "pickup" };
    }
    const [rank, cards] = groups[randomInt(groups.length)];
    const count = 1 + randomInt(cards.length);
    return {
      type: "play",
      zone: playZone,
      rank,
      cardIds: cards.slice(0, count).map((c) => c.id),
    };
  }

  // --- MEDIUM BOT: plays lowest legal card, saves Aces/Jokers, hoards sometimes ---
  if (difficulty === "medium") {
    const lowest = groups[0];
    const onlyPowerLeft = groups.every(([r]) => r >= RANK_ACE);
    const pilePowerCount = botView.pileCards.filter((c) => c.rank >= RANK_ACE).length;

    // Hoard sometimes: scoop a small pile with an Ace/Joker or avoid burning a Joker on 1-2 cards
    if (
      playZone === "hand" &&
      botView.drawPileCount > 0 &&
      !urgentOpponent &&
      botView.pileCount > 0 &&
      botView.pileCount <= 3 &&
      ((pilePowerCount >= 1 && randomFloat() < 0.35) ||
        (onlyPowerLeft && botView.pileCount <= 2 && randomFloat() < 0.45))
    ) {
      return { type: "pickup" };
    }

    const [rank, cards] = lowest;
    // Play full set for low/mid cards, single for Aces/Jokers
    const count = rank >= RANK_KING ? 1 : cards.length;
    return {
      type: "play",
      zone: playZone,
      rank,
      cardIds: cards.slice(0, count).map((c) => c.id),
    };
  }

  // --- HARD BOT: hoards Aces & Jokers, splits sets, tracks played cards, zero peeking ---
  const playedJokers = botView.playedHistory.filter((c) => c.rank === RANK_JOKER).length;
  const playedAces = botView.playedHistory.filter((c) => c.rank === RANK_ACE).length;
  const myJokers = source.filter((c) => c.rank === RANK_JOKER).length;
  const myAces = source.filter((c) => c.rank === RANK_ACE).length;
  const pilePowerCount = botView.pileCards.filter((c) => c.rank >= RANK_ACE).length;
  const pileHighCount = botView.pileCards.filter((c) => c.rank >= 11).length;

  const onlyPowerBeats = groups.every(([r]) => r >= RANK_ACE);
  const onlyJokerBeats = groups.every(([r]) => r === RANK_JOKER);

  // If Hard can win RIGHT NOW, always take the winning play!
  if (
    groups.length === 1 &&
    groups[0][1].length === source.length &&
    (playZone === "faceUp" || (botView.drawPileCount === 0 && botView.myFaceUp.length === 0 && botView.myFaceDownCount === 0))
  ) {
    const [rank, cards] = groups[0];
    return { type: "play", zone: playZone, rank, cardIds: cards.map((c) => c.id) };
  }

  // Hard hoarding logic (Rule 8 strategic pickup):
  // 1. Scoop Aces/Jokers sitting on a small pile while draw pile is active
  // 2. Refuse to burn a Joker or Ace on a tiny pile when opponents aren't about to win
  // Ladder tiers 0..3 (config allows tier 3); each tier hoards from slightly bigger piles.
  const tier = Math.max(0, Math.min(3, Number(ladderTier) || 0));
  const hoardPileCap = 4 + tier;
  if (
    playZone === "hand" &&
    !urgentOpponent &&
    botView.pileCount > 0 &&
    botView.pileCount <= hoardPileCap &&
    botView.myHand.length <= 9
  ) {
    if (pilePowerCount >= 1 && (botView.drawPileCount > 0 || botView.pileCount <= 2)) {
      return { type: "pickup" };
    }
    if (onlyJokerBeats && botView.pileCount <= 3 && (botView.drawPileCount > 0 || myJokers === 1)) {
      return { type: "pickup" };
    }
    if (onlyPowerBeats && botView.pileCount <= 2 && pileHighCount >= 1 && botView.drawPileCount > 2) {
      return { type: "pickup" };
    }
  }

  // Choose lowest non-power rank first to hoard Aces & Jokers
  const nonPowerGroups = groups.filter(([r]) => r < RANK_ACE);
  const chosenGroup = nonPowerGroups.length > 0 ? nonPowerGroups[0] : groups[0];
  const [rank, cards] = chosenGroup;

  // Hard set-splitting:
  // If holding 2+ of a mid/high rank (9..A) while not clearing the last cards,
  // play ONE at a time to force repeated pickups and drain opponents!
  let count = 1;
  if (rank >= 9) {
    // Split sets on purpose (play 1 at a time), unless playing all wins the zone right now
    const clearsAll = cards.length === source.length && botView.drawPileCount === 0;
    count = clearsAll ? cards.length : 1;
  } else {
    // For low cards (2..8), dump multiples to thin hand when draw pile is low or pile is open
    const manyAcesGone = playedAces + myAces >= 3 && playedJokers + myJokers >= 1;
    count = botView.drawPileCount <= 6 || manyAcesGone ? cards.length : Math.min(2, cards.length);
  }

  return {
    type: "play",
    zone: playZone,
    rank,
    cardIds: cards.slice(0, count).map((c) => c.id),
  };
}

function actionSignature(a) {
  if (!a) return "";
  if (a.type === "play") return "play:" + a.zone + ":" + [...(a.cardIds || [])].sort().join(",");
  if (a.type === "blindFlip") return "blind:" + a.slotIndex;
  return a.type;
}

function botLegalPlays(botView) {
  const zone = botView.myActiveZone;
  const top = botView.pileTop;
  const out = [];
  const add = (zoneName, cards) => {
    for (const [rank, group] of groupCardsByRank(cards)) {
      if (!canBeat(rank, top)) continue;
      for (let count = 1; count <= group.length; count++) {
        out.push({ type: "play", zone: zoneName, rank, cardIds: group.slice(0, count).map((c) => c.id) });
      }
    }
  };
  if (zone === "hand" || zone === "hand_or_blind") add("hand", botView.myHand);
  if (zone === "faceUp") add("faceUp", botView.myFaceUp);
  return out;
}

/**
 * Loop guard memory lives on the game state (positions seen + actions tried there).
 * It uses the full position only to detect repetition; the bot's choice itself is
 * still made from the sanitized view.
 */
function positionKey(state) {
  const ids = (arr) => arr.map((c) => c.id).sort().join(",");
  return JSON.stringify([
    state.currentPlayer,
    ids(state.drawPile),
    state.pile.map((c) => c.id).join(","),
    state.players.map((p) => [ids(p.hand), ids(p.faceUp), ids(p.faceDown)]),
  ]);
}

const MAX_VOLUNTARY_PICKUPS_IN_A_ROW = 2;

/**
 * Bot decision with stall protection (Build 1 Version 2).
 * - If this exact position has occurred before, the bot does not repeat an action
 *   it already tried there when another legal action exists, and never picks up
 *   voluntarily when it can play.
 * - A bot may not voluntarily pick up more than 2 times in a row while holding a
 *   legal play.
 * Bots only. The human may always pick up (Rule 8).
 */
export function chooseBotActionGuarded(state, botIndex, difficulty = "medium", { ladderTier = 0 } = {}) {
  const view = getBotView(state, botIndex);
  const mem = (state._botLoopGuard ||= { positions: new Map(), voluntaryStreak: [0, 0, 0, 0] });
  const key = positionKey(state);
  const entry = mem.positions.get(key);
  const repeated = Boolean(entry);

  let action = chooseBotActionCore(view, difficulty, { ladderTier });
  const plays = botLegalPlays(view);
  const tried = entry ? entry.tried : new Set();

  const voluntaryPickup =
    action.type === "pickup" && plays.length > 0;

  if (voluntaryPickup && (repeated || mem.voluntaryStreak[botIndex] >= MAX_VOLUNTARY_PICKUPS_IN_A_ROW)) {
    action = plays.find((p) => !tried.has(actionSignature(p))) || plays[0];
  } else if (repeated && tried.has(actionSignature(action))) {
    const alternatives = [
      ...plays,
      ...(view.pileCount > 0 ? [{ type: "pickup" }] : []),
    ].filter((a) => !tried.has(actionSignature(a)));
    // Prefer a play over a pickup when breaking a repeat.
    const altPlay = alternatives.find((a) => a.type === "play");
    if (altPlay) action = altPlay;
    else if (alternatives.length > 0 && action.type !== "pickup") action = alternatives[0];
  }

  if (!entry) mem.positions.set(key, { tried: new Set([actionSignature(action)]) });
  else entry.tried.add(actionSignature(action));

  if (action.type === "pickup" && plays.length > 0) mem.voluntaryStreak[botIndex] += 1;
  else mem.voluntaryStreak[botIndex] = 0;

  return action;
}

export { chooseBotActionCore as chooseBotAction };
