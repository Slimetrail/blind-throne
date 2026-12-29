// Fair AI bots (Easy, Medium, Hard) — structurally prevented from peeking at hidden cards or colluding.
// Jeremy rulings:
// - t3585u: every bot plays strictly for its own win; no shared memory, no ganging up, no kingmaking.
// - t3582u/t3583u: voluntary pickups stay a free choice; loop guard uses public info only.
// - 2026-12-29 6:53 AM ET: "no one should know what was not beat just that it got beat."
//   Pile contents below the top play are hidden; only top play (rank + count) and pile size are public.
// - 2026-12-29 7:47 AM ET (Stop-the-Leader): threat seat comes purely from public counts (blind weighted extra);
//   high play in front of the threat (dist=1), aiming above a missed blind flip's top play; feed low when dist=2.
import { canBeat } from "./rules.js";
import { RANK_ACE, RANK_JOKER, RANK_KING } from "./cards.js";
import { randomInt, randomFloat } from "./rng.js";
import { ADAPTIVE_LEARNING } from "./flavor.js";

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

function maybeCombineFinish(action, botView, difficulty, weights = null, choices = null) {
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
    // Hard combines when it clears every face-up card, or when any opponent (human or bot equally) is near out.
    const clearsFaceUp = ups.length === botView.myFaceUp.length;
    const close = botView.players.some(
      (p) => p.index !== botView.myIndex && !p.isOut && p.handCount + p.faceUp.length + p.faceDownCount <= 2
    );
    combine = clearsFaceUp || close || rank < RANK_ACE;
  }
  if (choices) choices.push({ key: "combine", taken: Boolean(combine) });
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
function decideFaceUpSetCount(difficulty, playZone, cards, ownCount, botView, weights = null, choices = null) {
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
  if (choices) choices.push({ key: "faceUpPair", taken: Boolean(paired) });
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
  // Hard: keeps a triple (or pair + top remaining card) face up so the face-up stage
  // clears in fewer turns without getting stuck, while keeping mid/high cards face down.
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
 * Identifies the public-count threat seat (fewest total cards remaining, weighted extra
 * when on blind face-down cards). Purely public info: uses no seat bias and no isHuman flag.
 */
function findThreatSeat(botView) {
  const n = botView.players.length;
  const otherOpps = botView.players.filter((p) => p.index !== botView.myIndex && !p.isOut);
  if (otherOpps.length === 0) return null;
  let best = null;
  for (const p of otherOpps) {
    const total = p.handCount + p.faceUp.length + p.faceDownCount;
    const isBlind = p.handCount === 0 && p.faceUp.length === 0 && p.faceDownCount > 0;
    const isFaceUp = p.handCount === 0 && p.faceUp.length > 0;
    const score = total - (isBlind ? 1.5 : isFaceUp ? 0.5 : 0);
    const dist = (p.index - botView.myIndex + n) % n;
    if (!best || score < best.score || (score === best.score && dist < best.dist)) {
      best = { player: p, total, isBlind, isFaceUp, score, dist };
    }
  }
  return best;
}

/**
 * Returns the highest top-play rank that the threat seat publicly failed to beat on a blind flip,
 * so the bot immediately before the threat can aim strictly higher than what the threat missed.
 */
function getThreatMissedAgainstRank(botView, threatIndex) {
  const reveals = botView.publicBlindReveals || [];
  let maxAgainst = 0;
  for (let i = reveals.length - 1; i >= 0; i--) {
    const r = reveals[i];
    if (r.playerIndex === threatIndex && !r.beat && r.againstRank > 0) {
      if (r.againstRank > maxAgainst) maxAgainst = r.againstRank;
    }
  }
  return maxAgainst;
}

/**
 * Infers opponents' likely power holdings strictly from this bot's own private observation log
 * and capped buried-card window (never peeking at hidden cards).
 */
function inferOpponentHoldings(botView) {
  const bySeat = new Map();
  const getRec = (seat) => {
    if (!bySeat.has(seat)) bySeat.set(seat, { aces: 0, jokers: 0 });
    return bySeat.get(seat);
  };
  const obs = Array.isArray(botView.myObservations) ? botView.myObservations : [];
  for (const entry of obs) {
    const ev = entry && entry.event;
    if (!ev) continue;
    if ((ev.type === "pickup" || (ev.type === "blindFlip" && !ev.beat)) && ev.seat !== botView.myIndex) {
      const top = ev.visibleTopPlay;
      if (top) {
        const rec = getRec(ev.seat);
        const cnt = Math.max(1, Number(top.count) || 1);
        if (top.isJoker || top.rank === RANK_JOKER) rec.jokers += cnt;
        else if (top.rank === RANK_ACE) rec.aces += cnt;
      }
      if (ev.type === "blindFlip" && ev.card) {
        const rec = getRec(ev.seat);
        if (ev.card.isJoker || ev.card.rank === RANK_JOKER) rec.jokers += 1;
        else if (ev.card.rank === RANK_ACE) rec.aces += 1;
      }
    } else if (ev.type === "play" && ev.seat !== botView.myIndex && Array.isArray(ev.cards)) {
      const rec = getRec(ev.seat);
      for (const c of ev.cards) {
        if (c.isJoker || c.rank === RANK_JOKER) rec.jokers = Math.max(0, rec.jokers - 1);
        else if (c.rank === RANK_ACE) rec.aces = Math.max(0, rec.aces - 1);
      }
    } else if (ev.type === "blindFlip" && ev.beat && ev.seat !== botView.myIndex && ev.card) {
      const rec = getRec(ev.seat);
      if (ev.card.isJoker || ev.card.rank === RANK_JOKER) rec.jokers = Math.max(0, rec.jokers - 1);
      else if (ev.card.rank === RANK_ACE) rec.aces = Math.max(0, rec.aces - 1);
    }
  }
  const buried = Array.isArray(botView.myBuriedMemory) ? botView.myBuriedMemory : [];
  let buriedJokers = 0;
  let buriedAces = 0;
  for (const c of buried) {
    if (c.isJoker || c.rank === RANK_JOKER) buriedJokers += 1;
    else if (c.rank === RANK_ACE) buriedAces += 1;
  }
  return { bySeat, buriedJokers, buriedAces };
}

/**
 * Chooses a legal action using ONLY the deep-frozen sanitized botView.
 * Never reads hidden cards, buried pile entries, other bots' strategies, or human/bot identity.
 * Tags every returned action with a self-interested reason string.
 */
function chooseBotActionCore(botView, difficulty = "medium", { ladderTier = 0, weights = null, choices = null, useObservations = true } = {}) {
  const learningOn = Boolean(ADAPTIVE_LEARNING && botView?.config?.testBuildFeatures?.adaptiveLearning && weights);
  const zone = botView.myActiveZone;
  const top = botView.pileTop;
  const topPlay = botView.topPlay || (top ? { rank: top.rank, isJoker: Boolean(top.isJoker), count: 1 } : null);

  // Blind flip stage
  if (zone === "faceDown") {
    const slotIndex = randomInt(botView.myFaceDownCount);
    return { type: "blindFlip", slotIndex, reason: "blind-flip" };
  }

  // If playHandBeforeNextBlindFlip is false and bot is in hand_or_blind, prefer playing hand if legal
  const playZone = zone === "faceUp" ? "faceUp" : "hand";
  const source = playZone === "hand" ? botView.myHand : botView.myFaceUp;
  const groups = groupCardsByRank(source).filter(([rank]) => canBeat(rank, top));

  // No legal play -> must pick up (if pile non-empty)
  if (groups.length === 0) {
    if (zone === "hand_or_blind" && botView.myFaceDownCount > 0) {
      return { type: "blindFlip", slotIndex: randomInt(botView.myFaceDownCount), reason: "blind-flip" };
    }
    return { type: "pickup", reason: "forced-pickup" };
  }

  // Symmetric public-count threat detection: treats all active opponents (human or bot) identically.
  const oppTotal = (p) => p.handCount + p.faceUp.length + p.faceDownCount;
  const otherOpps = botView.players.filter((p) => p.index !== botView.myIndex && !p.isOut);
  const minOppTotal = otherOpps.length > 0 ? Math.min(...otherOpps.map(oppTotal)) : 99;
  const urgentOpponent = minOppTotal <= 2;
  const threat = findThreatSeat(botView);

  const topRank = topPlay ? topPlay.rank : 0;
  const topIsJoker = Boolean(topPlay && (topPlay.isJoker || topRank === RANK_JOKER));
  const topIsAce = Boolean(topPlay && topRank === RANK_ACE);
  const topIsPower = topIsJoker || topIsAce;
  const topPlayCount = topPlay ? topPlay.count : 0;
  const pileUnburied = Boolean(topPlay && topPlayCount >= botView.pileCount);

  // --- EASY BOT: plays any legal card, rarely hoards ---
  if (difficulty === "easy") {
    // Only considers scooping a 1-card visible power pile (never peeks at buried cards)
    if (playZone === "hand" && botView.pileCount === 1 && topIsPower && !urgentOpponent) {
      const hoardProb = learningOn ? weights.hoard : 0.04;
      const doHoard = randomFloat() < hoardProb;
      if (choices) choices.push({ key: "hoard", taken: Boolean(doHoard) });
      if (doHoard) return { type: "pickup", reason: "self-hoard" };
    } else if (learningOn && playZone === "hand" && botView.pileCount === 1 && top && top.rank >= RANK_KING && !urgentOpponent) {
      const doVol = randomFloat() < weights.voluntaryPickup;
      if (choices) choices.push({ key: "voluntaryPickup", taken: Boolean(doVol) });
      if (doVol) return { type: "pickup", reason: "self-hoard" };
    }
    const [rank, cards] = groups[randomInt(groups.length)];
    let ownCount = 1 + randomInt(cards.length);
    if (learningOn && cards.length > 1) {
      const doSplit = randomFloat() < weights.split;
      if (choices) choices.push({ key: "split", taken: Boolean(doSplit) });
      ownCount = doSplit ? 1 : cards.length;
    }
    const count = decideFaceUpSetCount("easy", playZone, cards, ownCount, botView, weights, choices);
    return {
      type: "play",
      zone: playZone,
      rank,
      cardIds: cards.slice(0, count).map((c) => c.id),
      reason: "easy-random",
    };
  }

  // --- MEDIUM BOT: plays lowest legal card, saves Aces/Jokers, hoards sometimes, light stop-the-leader ---
  if (difficulty === "medium") {
    const lowest = groups[0];
    const onlyPowerLeft = groups.every(([r]) => r >= RANK_ACE);

    // Self-interested hoarding from visible top play only (never inspects buried cards, never scoops 4-card piles)
    if (
      playZone === "hand" &&
      botView.drawPileCount > 0 &&
      !urgentOpponent &&
      botView.pileCount > 0 &&
      botView.pileCount <= 2
    ) {
      const hoardProb = learningOn ? weights.hoard : 0.35;
      const saveProb = learningOn ? Math.min(0.55, weights.hoard + 0.1) : 0.45;
      if (topIsPower || (onlyPowerLeft && botView.pileCount === 1)) {
        const doHoard =
          (topIsPower && randomFloat() < hoardProb) ||
          (onlyPowerLeft && botView.pileCount === 1 && randomFloat() < saveProb);
        if (choices) choices.push({ key: "hoard", taken: Boolean(doHoard) });
        if (doHoard) return { type: "pickup", reason: "self-hoard" };
      } else if (learningOn && botView.pileCount === 1 && top && top.rank >= RANK_KING) {
        const doVol = randomFloat() < weights.voluntaryPickup;
        if (choices) choices.push({ key: "voluntaryPickup", taken: Boolean(doVol) });
        if (doVol) return { type: "pickup", reason: "self-hoard" };
      }
    }

    let chosenMed = lowest;
    let medReason = "lowest-legal";
    // Light Stop-the-Leader (public counts + blind-reveal memory only):
    // Only when draw pile is gone and the public-count threat is on blind cards or <= 2 cards left.
    if (botView.drawPileCount === 0 && threat && (threat.isBlind || threat.total <= 2)) {
      const nonPowerMed = groups.filter(([r]) => r < RANK_ACE);
      if (threat.dist === 1 && nonPowerMed.length > 0) {
        const missedAgainst = getThreatMissedAgainstRank(botView, threat.player.index);
        const higherThanMissed = missedAgainst > 0 ? nonPowerMed.find(([r]) => r > missedAgainst) : null;
        if (higherThanMissed) {
          chosenMed = higherThanMissed;
          medReason = "stop-leader";
        } else if (threat.total === 1 || (threat.isBlind && randomFloat() < 0.65)) {
          chosenMed = nonPowerMed[nonPowerMed.length - 1];
          medReason = "stop-leader";
        }
      } else if (threat.dist === 2) {
        medReason = "feed-low-to-block-leader";
      }
    }

    const [rank, cards] = chosenMed;
    let medCount = rank >= RANK_KING ? 1 : cards.length;
    if (learningOn && cards.length > 1 && rank >= 11) {
      const doSplit = rank >= RANK_ACE ? true : (randomFloat() < weights.split);
      if (choices) choices.push({ key: "split", taken: Boolean(doSplit) });
      medCount = doSplit ? 1 : cards.length;
    }
    const count = decideFaceUpSetCount("medium", playZone, cards, medCount, botView, weights, choices);
    return {
      type: "play",
      zone: playZone,
      rank,
      cardIds: cards.slice(0, count).map((c) => c.id),
      reason: medReason,
    };
  }

  // --- HARD BOT: hoards power cards, splits high sets, tracks public info only, zero peeking, zero collusion ---
  const myVisibleCards = [...botView.myHand, ...botView.myFaceUp];
  const myJokers = myVisibleCards.filter((c) => c.rank === RANK_JOKER).length;
  const myAces = myVisibleCards.filter((c) => c.rank === RANK_ACE).length;
  const onlyJokerBeats = groups.every(([r]) => r === RANK_JOKER);
  const onlyPowerBeats = groups.every(([r]) => r >= RANK_ACE);

  // Immediate win check
  if (
    groups.length === 1 &&
    groups[0][1].length === source.length &&
    (playZone === "faceUp" || (botView.drawPileCount === 0 && botView.myFaceUp.length === 0 && botView.myFaceDownCount === 0))
  ) {
    const [rank, cards] = groups[0];
    return { type: "play", zone: playZone, rank, cardIds: cards.map((c) => c.id), reason: "immediate-win" };
  }

  // Ladder tiers 0..3: each tier sharpens Hard's own public-info, self-interested policy.
  // - Tier 0: baseline Hard (1-card power hoard, King+ split, public tracking, dist=1 stop-leader / dist=2 feed-low)
  // - Tier 1: adds 2-card Joker hoard, draw-phase set cycling, face-up pair priority, dist=1 face-up threat stop
  // - Tier 2: adds 3-card Joker / 2-card Ace hoard, stronger dist=1 blind-stage + <=3 stop-leader, Q+ draw-phase split
  // - Tier 3: adds unburied high-card (J+) small-pile hoard, endgame 1-card power scoop, full dist=1 non-Joker blind stop & tracked-Joker Ace tempo
  const tier = Math.max(0, Math.min(3, Number(ladderTier) || 0));

  // Public card tracking ONLY from what stays public under Jeremy's 2026-12-29 ruling:
  // (1) current top play, (2) own visible cards + opponents' face-up cards, (3) public blind reveals.
  // Never uses buried pile cards or identities of picked-up cards.
  const visibleOppAces = otherOpps.reduce((sum, p) => sum + p.faceUp.filter((c) => c.rank === RANK_ACE).length, 0);
  const visibleOppJokers = otherOpps.reduce((sum, p) => sum + p.faceUp.filter((c) => c.rank === RANK_JOKER).length, 0);
  const blindRevealJokers = (botView.publicBlindReveals || []).filter((r) => r.isJoker || r.rank === RANK_JOKER).length;
  const blindRevealAces = (botView.publicBlindReveals || []).filter((r) => r.rank === RANK_ACE).length;
  const topJokers = topIsJoker ? topPlayCount : 0;
  const topAces = topIsAce ? topPlayCount : 0;
  const obsInfo = useObservations ? inferOpponentHoldings(botView) : null;
  let inferredOppJokers = 0;
  let inferredOppAces = 0;
  if (obsInfo) {
    for (const rec of obsInfo.bySeat.values()) {
      inferredOppJokers += rec.jokers;
      inferredOppAces += rec.aces;
    }
  }
  const knownJokers = Math.min(2, topJokers + myJokers + visibleOppJokers + blindRevealJokers + (obsInfo ? obsInfo.buriedJokers + inferredOppJokers : 0));
  const knownAces = Math.min(4, topAces + myAces + visibleOppAces + blindRevealAces + (obsInfo ? obsInfo.buriedAces + inferredOppAces : 0));
  const allJokersAccounted = knownJokers >= 2;
  const publicPowerTracked = knownJokers >= 1 || knownAces >= 2;
  if (publicPowerTracked) hardDecisionCounts.track += 1;

  // Hard hoarding logic (Rule 8 strategic pickup — strictly self-interested, visible top play only):
  // Never inspects buried pile cards; never scoops a 4+ card pile with a non-power top card.
  if (playZone === "hand" && !urgentOpponent && botView.pileCount > 0) {
    let shouldHoard = false;
    if (tier === 0) {
      shouldHoard =
        botView.drawPileCount >= 4 &&
        botView.myHand.length <= 7 &&
        botView.pileCount === 1 &&
        (topIsJoker || topIsAce || onlyJokerBeats);
    } else if (tier === 1) {
      shouldHoard =
        botView.drawPileCount >= 3 &&
        botView.myHand.length <= 9 &&
        ((topIsJoker && botView.pileCount <= 2) ||
          (topIsAce && botView.pileCount === 1) ||
          (onlyJokerBeats && botView.pileCount === 1));
    } else if (tier === 2) {
      shouldHoard =
        botView.drawPileCount >= 2 &&
        botView.myHand.length <= 10 &&
        ((topIsJoker && botView.pileCount <= 3) ||
          (topIsAce && botView.pileCount <= 2) ||
          (onlyPowerBeats && botView.pileCount <= 2));
    } else {
      shouldHoard =
        (botView.drawPileCount >= 2 &&
          botView.myHand.length <= 12 &&
          ((topIsJoker && botView.pileCount <= 3) ||
            (topIsAce && botView.pileCount <= 2) ||
            (onlyPowerBeats && botView.pileCount <= 2) ||
            (pileUnburied && botView.pileCount <= 2 && topRank >= 11))) ||
        (botView.drawPileCount === 0 &&
          botView.pileCount === 1 &&
          ((topIsJoker && botView.myHand.length <= 5) ||
            (topIsAce && botView.myHand.length <= 4)));
    }
    if (shouldHoard) {
      const doHoard = learningOn ? (randomFloat() < weights.hoard) : true;
      if (choices) choices.push({ key: "hoard", taken: Boolean(doHoard) });
      if (doHoard) {
        hardDecisionCounts.hoard += 1;
        return { type: "pickup", reason: "self-hoard" };
      }
    } else if (
      learningOn &&
      botView.drawPileCount >= 4 &&
      botView.pileCount <= 2 &&
      botView.myHand.length <= 7 &&
      topRank >= RANK_KING
    ) {
      const doVol = randomFloat() < weights.voluntaryPickup;
      if (choices) choices.push({ key: "voluntaryPickup", taken: Boolean(doVol) });
      if (doVol) {
        hardDecisionCounts.hoard += 1;
        return { type: "pickup", reason: "self-hoard" };
      }
    }
  }

  // Choose lowest non-power rank first (preserves Aces & Jokers across all tiers)
  const nonPowerGroups = groups.filter(([r]) => r < RANK_ACE);
  const nonJokerGroups = groups.filter(([r]) => r < RANK_JOKER);
  let chosenGroup = nonPowerGroups.length > 0 ? nonPowerGroups[0] : groups[0];
  let reason = "lowest-legal";

  // Face-up stage: clear a non-power pair/triple first to reach blind flips sooner
  if (tier >= 1 && playZone === "faceUp" && nonPowerGroups.length > 1) {
    const multi = nonPowerGroups.find(([, cs]) => cs.length >= 2);
    if (multi) {
      chosenGroup = multi;
      reason = "dump-set";
    }
  }

  // Tier 1+: while draw pile is active and hand is small, cycle low/mid sets for fresh draws
  if (tier >= 1 && playZone === "hand" && botView.drawPileCount > 0 && botView.myHand.length <= 4 && nonPowerGroups.length > 1) {
    const sets = nonPowerGroups.filter(([r, cs]) => cs.length >= 2 && r <= 10);
    if (sets.length > 0) {
      chosenGroup = sets[0];
      reason = "dump-set";
    }
  }

  // Stop-the-Leader (Jeremy 2026-12-29 7:47 AM ruling — public counts + blind-reveal memory ONLY):
  // - Threat seat is strictly the public-count leader (fewest cards, blind weighted extra; no isHuman/seat bias).
  // - dist === 1 (threat plays next): play high (and > threat's missed blind top play) to stop the threat going out.
  // - dist === 2 (one middle seat before threat): feed LOW so the middle seat can play instead of picking up.
  // - dist === 3 (threat just played): do NOT overplay into non-threat seats.
  if (botView.drawPileCount === 0 && threat && nonJokerGroups.length > 0) {
    const threatUrgent =
      threat.isBlind ||
      (tier >= 1 && threat.isFaceUp) ||
      threat.total <= (tier >= 2 ? 3 : 2);

    if (threatUrgent) {
      if (threat.dist === 2) {
        // Feed low so the middle seat can play instead of picking up and handing the threat a free lead
        if (nonPowerGroups.length > 0) chosenGroup = nonPowerGroups[0];
        reason = "feed-low-to-block-leader";
      } else if (threat.dist === 1) {
        const missedAgainst = getThreatMissedAgainstRank(botView, threat.player.index);
        if (threat.isBlind) {
          const aimPool = (tier >= 2 || threat.total <= 1) ? nonJokerGroups : (nonPowerGroups.length > 0 ? nonPowerGroups : nonJokerGroups);
          if (tier >= 3 && allJokersAccounted && threat.total === 1 && groups.some(([r]) => r === RANK_ACE)) {
            chosenGroup = groups.find(([r]) => r === RANK_ACE);
          } else if (missedAgainst > 0) {
            const aboveMissed = aimPool.filter(([r]) => r > missedAgainst);
            if (aboveMissed.length > 0) {
              // Tier 0-1 picks lowest card above what threat failed to beat; Tier 2-3 picks highest in aimPool
              chosenGroup = tier >= 2 ? aboveMissed[aboveMissed.length - 1] : aboveMissed[0];
            } else {
              chosenGroup = aimPool[aimPool.length - 1];
            }
          } else if (tier >= 3) {
            chosenGroup = nonJokerGroups[nonJokerGroups.length - 1];
          } else if (tier >= 2 && threat.total <= 2) {
            chosenGroup = nonJokerGroups[nonJokerGroups.length - 1];
          } else if (threat.total === 1) {
            chosenGroup = nonJokerGroups[nonJokerGroups.length - 1];
          } else if (nonPowerGroups.length > 0) {
            chosenGroup = nonPowerGroups[nonPowerGroups.length - 1];
          }
          reason = "stop-leader";
        } else if (tier >= 1 && threat.isFaceUp) {
          const maxThreatUp = Math.max(...threat.player.faceUp.map((c) => c.rank));
          const pool = (tier >= 2 && threat.total <= 3) ? nonJokerGroups : nonPowerGroups;
          const blocker = pool.find(([r]) => r >= maxThreatUp);
          if (blocker) {
            chosenGroup = blocker;
            reason = "stop-leader";
          } else if (tier >= 2 && nonPowerGroups.length > 0) {
            chosenGroup = nonPowerGroups[nonPowerGroups.length - 1];
            reason = "stop-leader";
          }
        } else if (threat.total <= 2) {
          chosenGroup = (tier >= 1 && threat.total === 1)
            ? nonJokerGroups[nonJokerGroups.length - 1]
            : (nonPowerGroups.length > 0 ? nonPowerGroups[nonPowerGroups.length - 1] : nonJokerGroups[nonJokerGroups.length - 1]);
          reason = "stop-leader";
        } else if (tier >= 2 && threat.total <= 3 && nonPowerGroups.length > 0) {
          chosenGroup = nonPowerGroups[nonPowerGroups.length - 1];
          reason = "stop-leader";
        }
        // Observation-based opponent holding inference (only from own myObservations):
        // - If the non-blind threat picked up an Ace-topped pile (and no Joker), a non-power play
        //   cannot stop their Ace, so step up to Ace if we hold one.
        // - If the threat picked up a Joker-topped pile and has >1 card left, avoid overplaying
        //   high cards into their Joker; play lowest non-power instead.
        if (obsInfo && !threat.isBlind && threat.total <= 3) {
          const threatHeld = obsInfo.bySeat.get(threat.player.index);
          if (threatHeld) {
            if (threatHeld.jokers > 0 && threat.total > 1 && nonPowerGroups.length > 0) {
              chosenGroup = nonPowerGroups[0];
              reason = "lowest-legal";
            } else if (threatHeld.aces > 0 && threatHeld.jokers === 0 && chosenGroup[0] < RANK_ACE) {
              const myAceGroup = groups.find(([r]) => r === RANK_ACE);
              if (myAceGroup) {
                chosenGroup = myAceGroup;
                reason = "stop-leader";
              }
            }
          }
        }
      }
    }
  }

  const [rank, cards] = chosenGroup;
  const clearsAll = cards.length === source.length && botView.drawPileCount === 0;
  let split = false;
  if (!clearsAll) {
    if (tier === 0) {
      split = rank >= RANK_KING;
    } else {
      split = rank >= RANK_KING || (rank >= 12 && botView.drawPileCount > 0);
    }
  }
  if (learningOn && !clearsAll && cards.length > 1 && split) {
    const doSplit = randomFloat() < weights.split;
    if (choices) choices.push({ key: "split", taken: Boolean(doSplit) });
    split = doSplit;
  } else if (choices && !clearsAll && cards.length > 1) {
    choices.push({ key: "split", taken: Boolean(split) });
  }
  const count = split ? 1 : cards.length;
  if (count === 1 && cards.length > 1) hardDecisionCounts.split += 1;

  const faceUpCount = decideFaceUpSetCount("hard", playZone, cards, count, botView, weights, choices);
  return {
    type: "play",
    zone: playZone,
    rank,
    cardIds: cards.slice(0, faceUpCount).map((c) => c.id),
    reason: clearsAll ? "immediate-win" : reason,
  };
}

function actionSignature(a) {
  if (!a) return "";
  if (a.type === "play") return "play:" + a.zone + ":" + [...(a.cardIds || [])].sort().join(",") + "+" + [...(a.faceUpCardIds || [])].sort().join(",");
  if (a.type === "blindFlip") return "blind:" + a.slotIndex;
  return a.type;
}

export function botLegalPlays(botView) {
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
 * Loop guard key is built ONLY from this bot's sanitized public view:
 * whose turn, current top play (rank + count), pile size, draw-pile count,
 * and each player's public counts and face-up cards.
 * Never uses buried pile cards, picked-up cards, playedHistory, or hidden cards.
 */
function publicPositionKey(view) {
  const face = (arr) => arr.map((c) => c.id).sort().join(",");
  return JSON.stringify([
    view.myIndex,
    view.topPlay ? [view.topPlay.rank, view.topPlay.count] : null,
    view.pileCount,
    view.drawPileCount,
    view.players.map((p) => [p.handCount, face(p.faceUp), p.faceDownCount, p.isOut ? 1 : 0]),
  ]);
}

/**
 * Decision + stall protection taking ONLY a deep-frozen botView and this seat's own loop-guard Map.
 * Never receives full game engine internals, rng, or other seats' data.
 * Returns { action, choices, reason } so the caller records telemetry outside bot code.
 */
export function chooseBotActionGuardedFromView(
  view,
  difficulty = "medium",
  { ladderTier = 0, seatLoopGuard = null, weights = null, useObservations = true } = {}
) {
  const key = seatLoopGuard ? publicPositionKey(view) : null;
  const entry = seatLoopGuard ? seatLoopGuard.get(key) : null;
  const choices = [];

  let action = maybeCombineFinish(
    chooseBotActionCore(view, difficulty, { ladderTier, weights, choices, useObservations }),
    view,
    difficulty,
    weights,
    choices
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
    if (alt) action = { ...alt, reason: "loop-guard" };
  }

  if (seatLoopGuard) {
    if (!entry) seatLoopGuard.set(key, { tried: new Set([actionSignature(action)]) });
    else entry.tried.add(actionSignature(action));
  }

  return {
    action,
    choices,
    reason: action.reason || "unspecified",
  };
}

export { chooseBotActionCore as chooseBotAction };
