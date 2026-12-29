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
function maybeCombineFinish(action, botView, difficulty) {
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
  const learningOn = Boolean(botView?.config?.testBuildFeatures?.adaptiveLearning);
  const policy = COMBO_POLICY[difficulty] || "own";
  let combine = false;
  if (learningOn && policy === "combine") combine = true;
  else if (learningOn && policy === "decline") combine = false;
  else if (difficulty === "easy") combine = randomFloat() < 0.5;
  else if (difficulty === "medium") combine = rank < RANK_KING || ups.length + hand.length >= botView.myFaceUp.length;
  else {
    // Hard combines when it clears every face-up card, or when an opponent is close to going out.
    const clearsFaceUp = ups.length === botView.myFaceUp.length;
    const close = botView.players.some((p) => p.index !== botView.myIndex && !p.isOut && p.handCount + p.faceUp.length + p.faceDownCount <= 2);
    combine = clearsFaceUp || close || rank < RANK_ACE;
  }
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
function decideFaceUpSetCount(difficulty, playZone, cards, ownCount, botView) {
  if (playZone !== "faceUp" || cards.length < 2) return ownCount;
  let count = ownCount;
  const learningOn = Boolean(botView?.config?.testBuildFeatures?.adaptiveLearning);
  const policy = FACE_UP_SET_POLICY[difficulty] || "own";
  if (learningOn && policy === "pair") count = cards.length;
  else if (learningOn && policy === "split") count = 1;
  const bucket = faceUpSetChoices[difficulty];
  if (bucket) {
    if (count >= cards.length) bucket.pair += 1;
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
  // Hard: hides three middle-strength cards face down, keeping a high card face up
  // so the face-up stage can still clear. Uses only its own dealt cards.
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
    const count = decideFaceUpSetCount("easy", playZone, cards, 1 + randomInt(cards.length), botView);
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
    const count = decideFaceUpSetCount("medium", playZone, cards, rank >= RANK_KING ? 1 : cards.length, botView);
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
  const pileJokerCount = botView.pileCards.filter((c) => c.rank === RANK_JOKER).length;
  const pileAceCount = pilePowerCount - pileJokerCount;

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

  // Ladder tiers 0..3: each tier sharpens Hard's own public-info policy.
  // - hoardPileCap grows with tier (1 -> 2 -> 3 -> 4) while draw pile is active
  // - set-splitting tightens from mid/high ranks down to high-payoff K/A splits
  // - threat response adds urgent pressure, blind-phase attack, and public face-up killer
  const tier = Math.max(0, Math.min(3, Number(ladderTier) || 0));
  const hoardPileCap = tier === 0 ? 1 : tier === 1 ? 2 : tier === 2 ? 3 : 4;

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

  // Hard hoarding logic (Rule 8 strategic pickup):
  // Scoop Aces/Jokers sitting on a small pile while draw pile is active, or avoid burning a Joker on a tiny pile.
  if (
    playZone === "hand" &&
    !urgentOpponent &&
    botView.drawPileCount > 0 &&
    botView.pileCount > 0 &&
    botView.pileCount <= hoardPileCap &&
    botView.myHand.length <= 9
  ) {
    const scoopJoker = pileJokerCount >= 1 && botView.pileCount <= hoardPileCap;
    const scoopAce = pileAceCount >= 1 && botView.pileCount <= Math.min(2, hoardPileCap);
    const saveJoker = onlyJokerBeats && botView.pileCount <= Math.min(2, hoardPileCap);
    if (scoopJoker || scoopAce || saveJoker) {
      hardDecisionCounts.hoard += 1;
      return { type: "pickup" };
    }
  }

  // Choose lowest non-power rank first to preserve Aces & Jokers
  const nonPowerGroups = groups.filter(([r]) => r < RANK_ACE);
  const nonJokerGroups = groups.filter(([r]) => r < RANK_JOKER);
  let chosenGroup = nonPowerGroups.length > 0 ? nonPowerGroups[0] : groups[0];

  // Threat response & blind-phase pressure (public info only):
  if (botView.drawPileCount === 0 && nonJokerGroups.length > 0) {
    if (tier >= 3 && nextOpp && nextOpp.handCount === 0 && nextOppTotal <= 4) {
      // Tier 3: full public face-up killer (smallest non-Joker >= nextOppMaxUp) or max non-Joker against blind flips
      if (nextOppFaceUp) {
        const killer = nonJokerGroups.find(([r]) => r >= nextOppMaxUp);
        chosenGroup = killer || nonJokerGroups[nonJokerGroups.length - 1];
      } else {
        chosenGroup = nonJokerGroups[nonJokerGroups.length - 1];
      }
    } else if (tier >= 2 && nextOppBlind && nextOppTotal <= 3) {
      // Tier 2: pressure a blind-flipping next opponent with highest non-Joker
      chosenGroup = nonJokerGroups[nonJokerGroups.length - 1];
    } else if (tier >= 1 && urgentOpponent && nonPowerGroups.length > 1) {
      // Tier 1: answer urgent opponents with highest non-power rank
      chosenGroup = nonPowerGroups[nonPowerGroups.length - 1];
    }
  }

  const [rank, cards] = chosenGroup;

  // Hard set-splitting:
  // Tier 0 splits J+ sets (and 10s while drawing) and caps low dumps while draw pile is deep.
  // Tier 1 narrows splits to J+ and dumps low sets sooner.
  // Tier 2 narrows splits to Q+ and dumps low sets freely.
  // Tier 3 narrows splits to high-payoff K/A sets and dumps Q/J/10/low sets cleanly.
  let count = 1;
  if (rank >= 9) {
    const clearsAll = cards.length === source.length && botView.drawPileCount === 0;
    let split = false;
    if (tier === 0) {
      split = rank >= 11 || (rank === 10 && source.length > cards.length && (botView.drawPileCount > 0 || source.length >= 7));
    } else if (tier === 1) {
      split = rank >= 11;
    } else if (tier === 2) {
      split = rank >= 12;
    } else {
      split = rank >= RANK_KING;
    }
    count = (!clearsAll && split) ? 1 : cards.length;
    if (count === 1 && cards.length > 1) hardDecisionCounts.split += 1;
  } else {
    count = (() => {
      if (tier === 0) return botView.drawPileCount <= 4 || manyAcesGone ? cards.length : Math.min(2, cards.length);
      if (tier === 1) return botView.drawPileCount <= 10 || manyAcesGone ? cards.length : Math.min(2, cards.length);
      return cards.length;
    })();
  }

  const faceUpCount = decideFaceUpSetCount("hard", playZone, cards, count, botView);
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

  let action = maybeCombineFinish(chooseBotActionCore(view, difficulty, { ladderTier }), view, difficulty);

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
