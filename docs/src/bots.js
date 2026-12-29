// Fair AI bots (Easy, Medium, Hard) — structurally prevented from peeking at hidden cards.
import { canBeat, getActiveZone, getPileTop } from "./rules.js";
import { RANK_ACE, RANK_JOKER, RANK_KING } from "./cards.js";
import { randomInt, randomFloat } from "./rng.js";
import { ADAPTIVE_LEARNING } from "./flavor.js";
import { loadBotWeights, recordBotChoice } from "./adaptive-bridge.js";

/**
 * Builds a STRICTLY SANITIZED view for a bot.
 * NEVER exposes:
 * - drawPile cards (only drawPileCount)
 * - any player's faceDown cards (only faceDownCount)
 * - any other player's hand cards (only handCount)
 */
// Per-difficulty face-up set policy. "own" means that difficulty's existing choice.
// Adaptive learning may later set "pair" or "split"; it stays off unless the test flag is on.
export const COMBO_POLICY = {
  easy: "own",
  medium: "own",
  hard: "own",
};
export const comboChoices = {
  easy: { combined: 0, declined: 0 },
  medium: { combined: 0, declined: 0 },
  hard: { combined: 0, declined: 0 },
};
export function resetComboChoices() {
  for (const d of Object.keys(comboChoices)) {
    comboChoices[d].combined = 0;
    comboChoices[d].declined = 0;
  }
}
function maybeCombineFinish(action, botView, difficulty, weights = null, onChoice = null) {
  if (!action || action.type !== "play" || action.zone !== "hand") return action;
  if (botView.drawPileCount !== 0) return action;
  const hand = botView.myHand;
  if (hand.length === 0) return action;
  const played = new Set(action.cardIds || []);
  if (played.size !== hand.length || !hand.every((c) => played.has(c.id))) return action;
  const rank = hand[0].rank;
  if (!hand.every((c) => c.rank === rank)) return action;
  const ups = botView.myFaceUp.filter((c) => c.rank === rank);
  if (ups.length === 0) return action;
  const learningOn = Boolean(ADAPTIVE_LEARNING && botView?.config?.testBuildFeatures?.adaptiveLearning);
  const policy = COMBO_POLICY[difficulty] || "own";
  let combine = false;
  if (learningOn && policy === "combine") combine = true;
  else if (learningOn && policy === "decline") combine = false;
  else if (learningOn && weights) {
    const clearsFaceUp = ups.length === botView.myFaceUp.length;
    combine = clearsFaceUp ? true : (randomFloat() < weights.combine);
  } else if (difficulty === "easy") combine = randomFloat() < 0.5;
  else if (difficulty === "medium") combine = rank < RANK_KING || ups.length + hand.length >= botView.myFaceUp.length;
  else {
    // Hard combines when it clears every face-up card, or when an opponent is close to going out.
    const clearsFaceUp = ups.length === botView.myFaceUp.length;
    const close = botView.players.some((p) => p.index !== botView.myIndex && !p.isOut && p.handCount + p.faceUp.length + p.faceDownCount <= 2);
    combine = clearsFaceUp || close || rank < RANK_ACE;
  }
  if (onChoice) onChoice("combine", combine);
  const bucket = comboChoices[difficulty];
  if (combine) {
    if (bucket) bucket.combined += 1;
    return { ...action, faceUpCardIds: ups.map((c) => c.id) };
  }
  if (bucket) bucket.declined += 1;
  return action;
}

export const FACE_UP_SET_POLICY = {
  easy: "own",
  medium: "own",
  hard: "own",
};
export const faceUpSetChoices = {
  easy: { pair: 0, split: 0 },
  medium: { pair: 0, split: 0 },
  hard: { pair: 0, split: 0 },
};
export function resetFaceUpSetChoices() {
  for (const d of Object.keys(faceUpSetChoices)) {
    faceUpSetChoices[d].pair = 0;
    faceUpSetChoices[d].split = 0;
  }
}
function decideFaceUpSetCount(difficulty, playZone, cards, ownCount, botView, weights = null, onChoice = null) {
  if (playZone !== "faceUp" || cards.length < 2) return ownCount;
  let count = ownCount;
  const learningOn = Boolean(ADAPTIVE_LEARNING && botView?.config?.testBuildFeatures?.adaptiveLearning);
  const policy = FACE_UP_SET_POLICY[difficulty] || "own";
  if (learningOn && policy === "pair") count = cards.length;
  else if (learningOn && policy === "split") count = 1;
  else if (learningOn && weights) {
    count = randomFloat() < weights.faceUpPair ? cards.length : 1;
  }
  const paired = count >= cards.length;
  if (onChoice) onChoice("faceUpPair", paired);
  const bucket = faceUpSetChoices[difficulty];
  if (bucket) {
    if (paired) bucket.pair += 1;
    else bucket.split += 1;
  }
  return count;
}

// Test-only counters. They record Hard decisions and do not change play.
export const hardDecisionCounts = { hoard: 0, split: 0, track: 0 };
export function resetHardDecisionCounts() {
  hardDecisionCounts.hoard = 0;
  hardDecisionCounts.split = 0;
  hardDecisionCounts.track = 0;
}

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
  // Hard: keeps a triple (or lowest pair + highest remaining card) face up so
  // the face-up stage clears in fewer turns, falling back to high-low split.
  // Uses only its own 6 dealt cards.
  const groups = groupCardsByRank(dealt6);
  const triple = groups.find(([, cs]) => cs.length >= 3);
  if (triple) {
    const upIds = new Set(triple[1].slice(0, 3).map((c) => c.id));
    return dealt6.filter((c) => !upIds.has(c.id)).map((c) => c.id);
  }
  const pairs = groups.filter(([, cs]) => cs.length >= 2);
  if (pairs.length > 0) {
    const upIds = new Set(pairs[0][1].slice(0, 2).map((c) => c.id));
    const rem = dealt6.filter((c) => !upIds.has(c.id)).sort((a, b) => a.rank - b.rank);
    return [rem[2], rem[1], rem[0]].map((c) => c.id);
  }
  return [sorted[4], sorted[3], sorted[2]].map((c) => c.id);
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
function chooseBotActionCore(botView, difficulty = "medium", { ladderTier = 0, weights = null, onChoice = null } = {}) {
  const learningOn = Boolean(ADAPTIVE_LEARNING && botView?.config?.testBuildFeatures?.adaptiveLearning && weights);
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
    const pileHasPower = botView.pileCards.some((c) => c.rank >= RANK_ACE);
    if (botView.pileCount > 0 && botView.pileCount <= 2 && pileHasPower && !urgentOpponent) {
      const hoardProb = learningOn ? weights.hoard : 0.04;
      const doHoard = randomFloat() < hoardProb;
      if (onChoice) onChoice("hoard", doHoard);
      if (doHoard) return { type: "pickup" };
    } else if (learningOn && playZone === "hand" && botView.pileCount > 0 && botView.pileCount <= 2 && !urgentOpponent) {
      const doVol = randomFloat() < weights.voluntaryPickup;
      if (onChoice) onChoice("voluntaryPickup", doVol);
      if (doVol) return { type: "pickup" };
    }
    const [rank, cards] = groups[randomInt(groups.length)];
    let ownCount = 1 + randomInt(cards.length);
    if (learningOn && cards.length > 1) {
      const doSplit = randomFloat() < weights.split;
      if (onChoice) onChoice("split", doSplit);
      ownCount = doSplit ? 1 : cards.length;
    }
    const count = decideFaceUpSetCount("easy", playZone, cards, ownCount, botView, weights, onChoice);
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
      botView.pileCount <= 3
    ) {
      const hoardProb = learningOn ? weights.hoard : 0.35;
      const saveProb = learningOn ? Math.min(0.55, weights.hoard + 0.1) : 0.45;
      if (pilePowerCount >= 1 || (onlyPowerLeft && botView.pileCount <= 2)) {
        const doHoard =
          (pilePowerCount >= 1 && randomFloat() < hoardProb) ||
          (onlyPowerLeft && botView.pileCount <= 2 && randomFloat() < saveProb);
        if (onChoice) onChoice("hoard", doHoard);
        if (doHoard) return { type: "pickup" };
      } else if (learningOn && botView.pileCount <= 2) {
        const doVol = randomFloat() < weights.voluntaryPickup;
        if (onChoice) onChoice("voluntaryPickup", doVol);
        if (doVol) return { type: "pickup" };
      }
    }

    const [rank, cards] = lowest;
    let medCount = rank >= RANK_KING ? 1 : cards.length;
    if (learningOn && cards.length > 1 && rank >= 11) {
      const doSplit = rank >= RANK_ACE ? true : (randomFloat() < weights.split);
      if (onChoice) onChoice("split", doSplit);
      medCount = doSplit ? 1 : cards.length;
    }
    const count = decideFaceUpSetCount("medium", playZone, cards, medCount, botView, weights, onChoice);
    return {
      type: "play",
      zone: playZone,
      rank,
      cardIds: cards.slice(0, count).map((c) => c.id),
    };
  }

  // --- HARD BOT: hoards power cards, splits high sets, tracks public info, zero peeking ---
  const playedJokers = botView.playedHistory.filter((c) => c.rank === RANK_JOKER).length;
  const playedAces = botView.playedHistory.filter((c) => c.rank === RANK_ACE).length;
  const myJokers = source.filter((c) => c.rank === RANK_JOKER).length;
  const myAces = source.filter((c) => c.rank === RANK_ACE).length;
  const pilePowerCount = botView.pileCards.filter((c) => c.rank >= RANK_ACE).length;
  const pileJokerCount = botView.pileCards.filter((c) => c.rank === RANK_JOKER).length;
  const pileAceCount = pilePowerCount - pileJokerCount;
  const onlyJokerBeats = groups.every(([r]) => r === RANK_JOKER);
  const pileMean = botView.pileCount > 0
    ? botView.pileCards.reduce((sum, c) => sum + c.rank, 0) / botView.pileCount
    : 0;

  // Immediate win check
  if (
    groups.length === 1 &&
    groups[0][1].length === source.length &&
    (playZone === "faceUp" || (botView.drawPileCount === 0 && botView.myFaceUp.length === 0 && botView.myFaceDownCount === 0))
  ) {
    const [rank, cards] = groups[0];
    return { type: "play", zone: playZone, rank, cardIds: cards.map((c) => c.id) };
  }

  // Ladder tiers 0..3: each tier sharpens Hard's own public-info policy.
  // - Tier 0: baseline Hard (selective single-Joker hoard, Joker split, public tracking, clean non-power play)
  // - Tier 1: adds K/A set-splitting, small power hoarding, and draw-phase set cycling
  // - Tier 2: adds public face-up killer pressure and mid-tier high-mean pile hoarding
  // - Tier 3: adds blind-phase pressure, full high-mean hoarding, endgame 1-card power scoop, and face-up pair priority
  const tier = Math.max(0, Math.min(3, Number(ladderTier) || 0));

  // Public card tracking (played + own visible + opponents' visible face-up cards)
  const visibleOppAces = botView.players
    .filter((p) => p.index !== botView.myIndex)
    .reduce((sum, p) => sum + p.faceUp.filter((c) => c.rank === RANK_ACE).length, 0);
  const visibleOppJokers = botView.players
    .filter((p) => p.index !== botView.myIndex)
    .reduce((sum, p) => sum + p.faceUp.filter((c) => c.rank === RANK_JOKER).length, 0);
  const knownJokers = Math.min(2, playedJokers + myJokers + visibleOppJokers);
  const knownAces = Math.min(4, playedAces + myAces + visibleOppAces);
  const manyAcesGone = knownAces >= 3 && knownJokers >= 1;
  if (manyAcesGone) hardDecisionCounts.track += 1;

  // Public info: next active opponent in turn order
  let nextOpp = null;
  for (let step = 1; step < botView.players.length; step++) {
    const cand = botView.players[(botView.myIndex + step) % botView.players.length];
    if (cand && !cand.isOut) { nextOpp = cand; break; }
  }
  const oppTotal = (p) => p.handCount + p.faceUp.length + p.faceDownCount;
  const nextOppTotal = nextOpp ? oppTotal(nextOpp) : 99;
  const nextOppBlind = Boolean(nextOpp && nextOpp.handCount === 0 && nextOpp.faceUp.length === 0);
  const nextOppFaceUp = Boolean(nextOpp && nextOpp.handCount === 0 && nextOpp.faceUp.length > 0);
  const nextOppMaxUp = nextOppFaceUp ? Math.max(...nextOpp.faceUp.map((c) => c.rank)) : 0;

  // Hard hoarding logic (Rule 8 strategic pickup, public info only):
  if (playZone === "hand" && !urgentOpponent && botView.pileCount > 0) {
    let shouldHoard = false;
    if (tier === 0) {
      shouldHoard =
        botView.drawPileCount >= 6 &&
        botView.pileCount === 1 &&
        botView.myHand.length <= 6 &&
        pileJokerCount >= 1;
    } else if (tier === 1) {
      shouldHoard =
        botView.drawPileCount >= 4 &&
        botView.pileCount <= 2 &&
        botView.myHand.length <= 9 &&
        (pileJokerCount >= 1 || pileAceCount >= 1 || onlyJokerBeats);
    } else if (tier === 2) {
      shouldHoard =
        botView.drawPileCount >= 4 &&
        botView.myHand.length <= 12 &&
        ((pileJokerCount >= 1 && botView.pileCount <= 3) ||
          (pileAceCount >= 1 && botView.pileCount <= 2) ||
          (onlyJokerBeats && botView.pileCount <= 2) ||
          (botView.pileCount <= 4 && pileMean >= 10.5));
    } else {
      shouldHoard =
        (botView.drawPileCount >= 3 &&
          botView.myHand.length <= 20 &&
          ((pileJokerCount >= 1 && botView.pileCount <= 3) ||
            (pileAceCount >= 1 && botView.pileCount <= 2) ||
            (onlyJokerBeats && botView.pileCount <= 2) ||
            (botView.pileCount <= 8 && pileMean >= 9.0))) ||
        (botView.drawPileCount === 0 &&
          botView.pileCount === 1 &&
          ((pileJokerCount >= 1 && botView.myHand.length <= 5) ||
            (pileAceCount >= 1 && botView.myHand.length <= 4)));
    }
    if (shouldHoard) {
      const doHoard = learningOn ? (randomFloat() < weights.hoard) : true;
      if (onChoice) onChoice("hoard", doHoard);
      if (doHoard) {
        hardDecisionCounts.hoard += 1;
        return { type: "pickup" };
      }
    } else if (
      learningOn &&
      botView.drawPileCount >= 4 &&
      botView.pileCount <= 2 &&
      botView.myHand.length <= 7 &&
      pileMean >= 10
    ) {
      const doVol = randomFloat() < weights.voluntaryPickup;
      if (onChoice) onChoice("voluntaryPickup", doVol);
      if (doVol) {
        hardDecisionCounts.hoard += 1;
        return { type: "pickup" };
      }
    }
  }

  // Choose lowest non-power rank first (Tier 0 preserves Jokers; Tier 1+ preserves Aces & Jokers)
  const nonPowerGroups = groups.filter(([r]) => r < RANK_ACE);
  const nonJokerGroups = groups.filter(([r]) => r < RANK_JOKER);
  const baseGroups = tier === 0 ? nonJokerGroups : nonPowerGroups;
  let chosenGroup = baseGroups.length > 0 ? baseGroups[0] : groups[0];

  // Tier 3: in face-up stage, clear a non-power pair first to reach blind flips sooner
  if (tier >= 3 && playZone === "faceUp" && nonPowerGroups.length > 1) {
    const pair = nonPowerGroups.find(([, cs]) => cs.length >= 2);
    if (pair) chosenGroup = pair;
  }

  // Tier 1+: while draw pile is active and hand is small, cycle low/mid sets for fresh draws
  if (tier >= 1 && playZone === "hand" && botView.drawPileCount > 0 && botView.myHand.length <= 4 && nonPowerGroups.length > 1) {
    const sets = nonPowerGroups.filter(([r, cs]) => cs.length >= 2 && r <= 10);
    if (sets.length > 0) chosenGroup = sets[0];
  }

  // Endgame threat response & opponent-zone pressure (public info only):
  if (botView.drawPileCount === 0 && nonJokerGroups.length > 0) {
    if (tier >= 3 && nextOppBlind) {
      if (nextOpp.faceDownCount > 1 && nonPowerGroups.length > 0) {
        chosenGroup = nonPowerGroups[nonPowerGroups.length - 1];
      } else {
        chosenGroup = nonJokerGroups[nonJokerGroups.length - 1];
      }
    } else if (tier >= 2 && nextOppFaceUp) {
      const pool = (tier >= 3 && nextOppTotal <= 3) ? nonJokerGroups : nonPowerGroups;
      const killer = pool.find(([r]) => r >= nextOppMaxUp);
      if (killer) chosenGroup = killer;
    }
  }

  const [rank, cards] = chosenGroup;
  const clearsAll = cards.length === source.length && botView.drawPileCount === 0;
  let split = false;
  if (!clearsAll) {
    if (tier === 0) {
      // Tier 0: splits Jokers and leads singles onto an empty pile; Tier 1+ dumps full low/mid sets on leads
      split = rank >= RANK_JOKER || (botView.pileCount === 0 && rank >= 12);
    } else {
      split = rank >= RANK_KING || (rank >= 12 && botView.drawPileCount > 0);
    }
  }
  if (learningOn && !clearsAll && cards.length > 1 && split) {
    const doSplit = randomFloat() < weights.split;
    if (onChoice) onChoice("split", doSplit);
    split = doSplit;
  } else if (onChoice && !clearsAll && cards.length > 1) {
    onChoice("split", split);
  }
  let count = split ? 1 : cards.length;
  if (tier >= 2 && !clearsAll && rank <= 9 && botView.drawPileCount > 6) {
    count = Math.min(2, count);
  }
  if (count === 1 && cards.length > 1) hardDecisionCounts.split += 1;

  const faceUpCount = decideFaceUpSetCount("hard", playZone, cards, count, botView, weights, onChoice);
  return {
    type: "play",
    zone: playZone,
    rank,
    cardIds: cards.slice(0, faceUpCount).map((c) => c.id),
  };
}
function actionSignature(a) {
  if (!a) return "";
  if (a.type === "play") return "play:" + a.zone + ":" + [...(a.cardIds || [])].sort().join(",") + "+" + [...(a.faceUpCardIds || [])].sort().join(",");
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
 * Loop guard memory is per bot, stored on the game state.
 * The repeat key is built only from that bot's sanitized view (public info):
 * whose turn, the pile, played history, hand counts, face-up cards,
 * face-down counts and the draw-pile count. Hidden cards are never used.
 */
function publicPositionKey(view) {
  const face = (arr) => arr.map((c) => c.id).sort().join(",");
  return JSON.stringify([
    view.myIndex,
    view.pileCards.map((c) => c.id).join(","),
    [...new Set(view.playedHistory.map((c) => c.id))].sort().join(","),
    view.drawPileCount,
    view.players.map((p) => [p.handCount, face(p.faceUp), p.faceDownCount, p.isOut ? 1 : 0]),
  ]);
}

/**
 * Bot decision with stall protection (Build 1 Version 4).
 * Steps in only when this bot has already seen this public position and the
 * action it would choose was already tried there. Voluntary pickups are left
 * alone unless that same pickup was already tried at this repeated position.
 * Bots only. The human may always pick up (Rule 8).
 */
export function chooseBotActionGuarded(state, botIndex, difficulty = "medium", { ladderTier = 0 } = {}) {
  const view = getBotView(state, botIndex);
  const all = (state._botLoopGuard ||= [
    { positions: new Map() },
    { positions: new Map() },
    { positions: new Map() },
    { positions: new Map() },
  ]);
  const mem = all[botIndex];
  const key = publicPositionKey(view);
  const entry = mem.positions.get(key);

  const learningActive = Boolean(ADAPTIVE_LEARNING && view?.config?.testBuildFeatures?.adaptiveLearning);
  const myWeights = learningActive ? loadBotWeights(difficulty, botIndex) : null;
  const onChoice = learningActive
    ? (choiceKey, taken) => recordBotChoice(state, botIndex, choiceKey, taken)
    : null;
  let action = maybeCombineFinish(
    chooseBotActionCore(view, difficulty, { ladderTier, weights: myWeights, onChoice }),
    view,
    difficulty,
    myWeights,
    onChoice
  );

  if (entry && entry.tried.has(actionSignature(action))) {
    const plays = botLegalPlays(view);
    const alternatives = [
      ...plays,
      ...(view.pileCount > 0 ? [{ type: "pickup" }] : []),
    ];
    if (view.myActiveZone === "faceDown" || (view.myActiveZone === "hand_or_blind" && view.myFaceDownCount > 0)) {
      for (let slot = 0; slot < view.myFaceDownCount; slot++) {
        alternatives.push({ type: "blindFlip", slotIndex: slot });
      }
    }
    const alt = alternatives.find((a) => !entry.tried.has(actionSignature(a)));
    if (alt) action = alt;
  }

  if (!entry) mem.positions.set(key, { tried: new Set([actionSignature(action)]) });
  else entry.tried.add(actionSignature(action));

  return action;
}

export { chooseBotActionCore as chooseBotAction };
