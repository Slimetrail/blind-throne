// Blind Throne — Pure game state machine implementing all 12 rules (Door M-111934).
import { createDeck, cardShortName, rankLabel, RANK_ACE, RANK_JOKER } from "./cards.js";
import { shuffleCrypto, randomInt } from "./rng.js";
import { DEFAULT_CONFIG } from "./config.js";

/**
 * Rule 6 & Rule 7:
 * - If pile is empty or top card is a Joker (pile reset): ANY card beats it.
 * - A Joker (wild, rank 15) beats any card (including Ace) and resets the pile.
 * - Otherwise, strictly higher rank (never equal). Only Ace (14) or wild Joker (15) beats King (13);
 *   only Joker (15) beats Ace (14).
 */
export function canBeat(cardRank, topCard) {
  if (!topCard) return true;
  if (topCard.isJoker || topCard.rank === RANK_JOKER) return true;
  if (cardRank === RANK_JOKER) return true;
  return cardRank > topCard.rank;
}

export function getPileTop(state) {
  return state.pile.length > 0 ? state.pile[state.pile.length - 1] : null;
}

export function deepFreeze(obj) {
  if (obj && typeof obj === "object" && !Object.isFrozen(obj)) {
    Object.freeze(obj);
    for (const key of Object.keys(obj)) {
      deepFreeze(obj[key]);
    }
  }
  return obj;
}

// Per-seat buried-card sliding window caps (Addendum 2, 2026-12-29):
// Humans track roughly 8–12 buried cards; 10 is the midpoint for Hard (all ladder tiers),
// 5 for Medium, and 1 (only the card just covered) for Easy.
// When rememberBuriedPlays is false, every seat's buried-card window is 0.
export const BURIED_MEMORY_EASY = 1;
export const BURIED_MEMORY_MEDIUM = 5;
export const BURIED_MEMORY_HARD = 10;

// General non-buried public event memory caps per seat difficulty.
export const OBSERVATION_LIMIT_EASY = 6;
export const OBSERVATION_LIMIT_MEDIUM = 25;
export const OBSERVATION_LIMIT_HARD = Infinity;

function getBuriedMemoryLimit(difficulty, rememberBuriedPlays) {
  if (!rememberBuriedPlays) return 0;
  if (difficulty === "easy") return BURIED_MEMORY_EASY;
  if (difficulty === "medium") return BURIED_MEMORY_MEDIUM;
  return BURIED_MEMORY_HARD;
}

function getObservationLimit(difficulty) {
  if (difficulty === "easy") return OBSERVATION_LIMIT_EASY;
  if (difficulty === "medium") return OBSERVATION_LIMIT_MEDIUM;
  return OBSERVATION_LIMIT_HARD;
}

function cardSnap(c) {
  return { id: c.id, rank: c.rank, suit: c.suit, isJoker: Boolean(c.isJoker) };
}

function getVisibleTopPlay(state) {
  const top = getPileTop(state);
  if (!top) return null;
  const rawTopCount = Number(state.topPlayCount);
  const count = Math.max(
    1,
    Math.min(state.pile.length, Number.isInteger(rawTopCount) && rawTopCount > 0 ? rawTopCount : 1)
  );
  return { rank: top.rank, isJoker: Boolean(top.isJoker), count };
}

function ensureSeatLogs(state) {
  if (!Array.isArray(state.observations) || state.observations.length !== state.players.length) {
    state.observations = state.players.map(() => []);
  }
  if (!Array.isArray(state.buriedMemory) || state.buriedMemory.length !== state.players.length) {
    state.buriedMemory = state.players.map(() => []);
  }
}

function appendSeatObservation(state, seat, eventObj, visibleTopPlay, pileCount) {
  ensureSeatLogs(state);
  const arr = state.observations[seat];
  arr.push({
    witness: seat,
    turn: state.turnCount,
    event: eventObj,
    visibleTopPlay: visibleTopPlay ? { ...visibleTopPlay } : null,
    pileCount,
  });
  const limit = getObservationLimit(state.players[seat]?.difficulty);
  if (Number.isFinite(limit) && arr.length > limit) {
    arr.splice(0, arr.length - limit);
  }
}

function emitObservationToAll(state, makeEventForSeat, visibleTopPlay = getVisibleTopPlay(state), pileCount = state.pile.length) {
  ensureSeatLogs(state);
  for (let s = 0; s < state.players.length; s++) {
    const ev = makeEventForSeat(s);
    if (ev) appendSeatObservation(state, s, ev, visibleTopPlay, pileCount);
  }
}

const frozenObsCache = new WeakMap();

function getFrozenObservationEntry(rec) {
  let cached = frozenObsCache.get(rec);
  if (cached) return cached;
  cached = deepFreeze(cloneObservationEntry(rec));
  frozenObsCache.set(rec, cached);
  return cached;
}

function pruneBuriedDetailsInObservations(state, seat) {
  const remember = Boolean(state.config?.rememberBuriedPlays);
  const keptIds = remember ? new Set(state.buriedMemory[seat].map((c) => c.id)) : null;
  const topIds = new Set();
  if (state.pile.length > 0 && state.topPlayCount > 0) {
    const start = Math.max(0, state.pile.length - state.topPlayCount);
    for (let i = start; i < state.pile.length; i++) topIds.add(state.pile[i].id);
  }
  const arr = state.observations[seat];
  // Scan backwards and stop once we pass already-pruned buried plays (keeps pruning O(1) amortized)
  for (let idx = arr.length - 1; idx >= 0; idx--) {
    const rec = arr[idx];
    const ev = rec.event;
    if (!ev) continue;
    if (ev.type === "play") {
      if (!Array.isArray(ev.cards)) {
        if (ev.buried) break;
        continue;
      }
      const anyStillTop = ev.cards.some((c) => topIds.has(c.id));
      if (!anyStillTop) {
        if (!remember) {
          delete ev.cards;
          ev.buried = true;
          ev.beat = true;
          frozenObsCache.delete(rec);
        } else {
          const kept = ev.cards.filter((c) => keptIds.has(c.id));
          if (kept.length === 0) {
            delete ev.cards;
            ev.buried = true;
            ev.beat = true;
            frozenObsCache.delete(rec);
          } else if (kept.length < ev.cards.length) {
            ev.cards = kept;
            ev.buried = true;
            ev.beat = true;
            frozenObsCache.delete(rec);
          }
        }
      }
    } else if (ev.type === "starter") {
      if (!ev.card) {
        if (ev.buried) break;
        continue;
      }
      if (!topIds.has(ev.card.id)) {
        if (!remember || !keptIds.has(ev.card.id)) {
          delete ev.card;
          ev.buried = true;
          ev.beat = true;
          frozenObsCache.delete(rec);
        }
      }
    }
  }
}

function recordBuriedTopPlay(state, newlyBuriedCards, playedBySeat = -1) {
  if (!newlyBuriedCards || newlyBuriedCards.length === 0) return;
  ensureSeatLogs(state);
  const remember = Boolean(state.config?.rememberBuriedPlays);
  for (let s = 0; s < state.players.length; s++) {
    const limit = getBuriedMemoryLimit(state.players[s]?.difficulty, remember);
    const win = state.buriedMemory[s];
    if (limit <= 0) {
      win.length = 0;
    } else {
      for (const c of newlyBuriedCards) {
        win.push({ ...cardSnap(c), buriedAtTurn: state.turnCount, playedBySeat });
      }
      if (win.length > limit) {
        win.splice(0, win.length - limit);
      }
    }
    pruneBuriedDetailsInObservations(state, s);
  }
}

/**
 * Clears buried-card windows for EVERY seat when the pile is picked up:
 * - For non-pickers, those cards leave their buried-card window because the picker now owns them.
 * - For the picker, the window clears too because the full picked pile now sits in its private
 *   pickup observation entry (its own hand).
 */
function clearBuriedMemoryOnPickup(state) {
  ensureSeatLogs(state);
  for (let s = 0; s < state.players.length; s++) {
    state.buriedMemory[s] = [];
    pruneBuriedDetailsInObservations(state, s);
  }
}

function captureCurrentTopCards(state) {
  if (state.pile.length === 0) return [];
  const rawTopCount = Number(state.topPlayCount);
  const count = Math.max(
    1,
    Math.min(state.pile.length, Number.isInteger(rawTopCount) && rawTopCount > 0 ? rawTopCount : 1)
  );
  return state.pile.slice(state.pile.length - count);
}

/**
 * Creates a new 4-player Blind Throne game in the 'setup' phase.
 * Uses crypto-quality RNG (no seeding). Optional `_testDeck` is strictly for unit tests.
 */
export function createGame({
  playerNames,
  difficulties = ["human", "easy", "medium", "hard"],
  avatars = [null, null, null, null],
  config = {},
  _testDeck = null,
  _testDealer = null,
} = {}) {
  if (!Array.isArray(playerNames) || playerNames.length !== 4) {
    throw new Error("Blind Throne requires exactly 4 players.");
  }
  const mergedConfig = {
    ...DEFAULT_CONFIG,
    ...config,
    testBuildFeatures: {
      ...DEFAULT_CONFIG.testBuildFeatures,
      ...(config.testBuildFeatures || {}),
    },
  };

  const deck = _testDeck ? _testDeck.map((c) => ({ ...c })) : shuffleCrypto(createDeck());
  if (deck.length !== 54) {
    throw new Error(`Deck must have 54 cards, got ${deck.length}`);
  }

  const dealer = Number.isInteger(_testDealer) ? ((_testDealer % 4) + 4) % 4 : randomInt(4);

  // Rule 2: Deal 6 cards to each player for setup (24 cards total)
  const players = playerNames.map((name, idx) => ({
    index: idx,
    name,
    difficulty: difficulties[idx] || (idx === 0 ? "human" : "medium"),
    isHuman: (difficulties[idx] || (idx === 0 ? "human" : "medium")) === "human",
    avatar: avatars[idx] || null,
    dealt6: deck.splice(0, 6),
    faceDown: [],
    faceUp: [],
    hand: [],
    setupDone: false,
    isOut: false,
  }));

  return {
    phase: "setup", // "setup" | "playing" | "finished"
    config: mergedConfig,
    dealer,
    currentPlayer: (dealer + 1) % 4,
    players,
    drawPile: deck, // 30 remain until setup finishes; then 12 dealt to hands + 1 starter = 17 remain
    pile: [],
    topPlayCount: 0, // Number of cards in the current top play (only top play + pile size are public)
    publicBlindReveals: [], // Blind-flip reveals shown face up to everyone (Jeremy ruling 2026-12-29)
    observations: players.map(() => []), // Separate per-seat observation logs (never shared or merged)
    buriedMemory: players.map(() => []), // Separate per-seat sliding windows of recent buried cards
    playedHistory: [], // Match telemetry only — NEVER exposed to bots
    turnCount: 0,
    winner: null,
    startedAt: Date.now(),
    finishedAt: null,
    lastEvent: null,
    lastBlindFlip: null,
    stats: {
      pickups: [0, 0, 0, 0],
      strategicPickups: [0, 0, 0, 0],
      forcedPickups: [0, 0, 0, 0],
      cardsPickedUp: [0, 0, 0, 0],
      blindFlipsAttempted: [0, 0, 0, 0],
      blindFlipsSucceeded: [0, 0, 0, 0],
      jokersPlayed: [0, 0, 0, 0],
      setsSplit: [0, 0, 0, 0],
      hoardingMoments: [],
      keyOutplays: [],
    },
  };
}

/**
 * Rule 2: Player chooses 3 of their 6 dealt cards to place face down; remaining 3 go face up.
 * Once all 4 players complete setup:
 * - Rule 3: Each player is dealt a hand of 3.
 * - Rule 4: Flip 1 starter card from drawPile (17 remain).
 * - Rule 5: Player after dealer goes first.
 */
export function submitSetup(state, playerIndex, faceDownIds) {
  if (state.phase !== "setup") {
    throw new Error("Setup is only allowed during the setup phase.");
  }
  const p = state.players[playerIndex];
  if (!p) throw new Error(`Invalid player index ${playerIndex}`);
  if (p.setupDone) throw new Error(`Player ${playerIndex} already completed setup.`);
  if (!Array.isArray(faceDownIds) || faceDownIds.length !== 3) {
    throw new Error("Must choose exactly 3 cards to place face down.");
  }
  const idSet = new Set(faceDownIds);
  if (idSet.size !== 3) {
    throw new Error("Face-down card IDs must be distinct.");
  }

  const faceDown = [];
  const faceUp = [];
  for (const card of p.dealt6) {
    if (idSet.has(card.id)) faceDown.push(card);
    else faceUp.push(card);
  }
  if (faceDown.length !== 3 || faceUp.length !== 3) {
    throw new Error("Selected face-down cards must come from the player's dealt 6.");
  }

  p.faceDown = faceDown;
  p.faceUp = faceUp;
  p.dealt6 = [];
  p.setupDone = true;

  if (state.players.every((pl) => pl.setupDone)) {
    // Rule 3: Deal hand of 3 to each player
    for (const pl of state.players) {
      pl.hand = state.drawPile.splice(0, 3);
      sortCardsInPlace(pl.hand);
    }
    // Rule 4: Flip 1 starter card (17 remain in drawPile)
    const starter = state.drawPile.shift();
    state.pile.push(starter);
    state.topPlayCount = 1;
    state.playedHistory.push({ ...starter });
    // Rule 5: Player after dealer goes first
    state.currentPlayer = (state.dealer + 1) % 4;
    state.phase = "playing";
    state.lastEvent = {
      type: "starter",
      card: starter,
      text: `Starter flipped: ${cardShortName(starter)}. ${state.players[state.currentPlayer].name} goes first.`,
    };
    for (const pl of state.players) {
      const drawnSnap = pl.hand.map(cardSnap);
      emitObservationToAll(
        state,
        (s) =>
          s === pl.index
            ? { type: "draw", seat: pl.index, count: drawnSnap.length, private: true, cards: drawnSnap.map((c) => ({ ...c })) }
            : { type: "draw", seat: pl.index, count: drawnSnap.length },
        null,
        0
      );
    }
    emitObservationToAll(state, () => ({ type: "starter", card: cardSnap(starter) }));
  }
  return state;
}

export function sortCardsInPlace(cards) {
  cards.sort((a, b) => a.rank - b.rank || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return cards;
}

/**
 * Rule 10 + configurable unconfirmed inference:
 * Determines which card zone(s) a player may play from on their turn.
 * Returns: "hand" | "faceUp" | "faceDown" | "hand_or_blind" | "out"
 */
export function getActiveZone(state, playerIndex) {
  const p = state.players[playerIndex];
  if (p.hand.length > 0) {
    if (
      !state.config.playHandBeforeNextBlindFlip &&
      state.drawPile.length === 0 &&
      p.faceUp.length === 0 &&
      p.faceDown.length > 0
    ) {
      return "hand_or_blind";
    }
    return "hand";
  }
  // Face-up cards are playable only after the draw pile is gone (Rule 10).
  // While the draw pile remains, an empty hand is refilled at end of turn (Rule 9).
  if (p.faceUp.length > 0 && state.drawPile.length === 0) return "faceUp";
  if (p.faceDown.length > 0 && state.drawPile.length === 0) return "faceDown";
  if (p.faceUp.length > 0) return "hand";
  if (p.faceDown.length > 0) return "hand";
  return "out";
}

function groupByRank(cards) {
  const map = new Map();
  for (const c of cards) {
    if (!map.has(c.rank)) map.set(c.rank, []);
    map.get(c.rank).push(c);
  }
  return map;
}

/**
 * Returns all legal actions for `playerIndex` on the current turn.
 * Rule 8: Whenever pile.length > 0, { type: "pickup" } is ALWAYS legal.
 */
export function getLegalActions(state, playerIndex) {
  if (state.phase !== "playing" || state.currentPlayer !== playerIndex) return [];
  const p = state.players[playerIndex];
  const top = getPileTop(state);
  const zone = getActiveZone(state, playerIndex);
  const actions = [];

  const addZonePlays = (zoneName, cards) => {
    const byRank = groupByRank(cards);
    for (const [rank, group] of byRank.entries()) {
      if (!canBeat(rank, top)) continue;
      // Rule 6: 1 or more cards of the same rank may be played together
      for (let count = 1; count <= group.length; count++) {
        actions.push({
          type: "play",
          zone: zoneName,
          rank,
          cardIds: group.slice(0, count).map((c) => c.id),
        });
      }
    }
  };

  if (zone === "hand") {
    addZonePlays("hand", p.hand);
    // Hand + face-up combo (t3594u/t3595u): only when the draw pile is empty
    // and the hand play uses every remaining hand card, all of one rank.
    if (state.drawPile.length === 0 && p.hand.length > 0 && p.faceUp.length > 0) {
      const handRanks = new Set(p.hand.map((c) => c.rank));
      if (handRanks.size === 1) {
        const rank = p.hand[0].rank;
        if (canBeat(rank, top)) {
          const ups = p.faceUp.filter((c) => c.rank === rank);
          for (let n = 1; n <= ups.length; n++) {
            actions.push({
              type: "play",
              zone: "hand",
              rank,
              cardIds: p.hand.map((c) => c.id),
              faceUpCardIds: ups.slice(0, n).map((c) => c.id),
            });
          }
        }
      }
    }
  } else if (zone === "faceUp") {
    addZonePlays("faceUp", p.faceUp);
  } else if (zone === "faceDown") {
    for (let slot = 0; slot < p.faceDown.length; slot++) {
      actions.push({ type: "blindFlip", slotIndex: slot });
    }
  } else if (zone === "hand_or_blind") {
    addZonePlays("hand", p.hand);
    for (let slot = 0; slot < p.faceDown.length; slot++) {
      actions.push({ type: "blindFlip", slotIndex: slot });
    }
  }

  // Rule 8: Always allowed to pick up the pile (when pile is non-empty)
  if (state.pile.length > 0) {
    actions.push({ type: "pickup" });
  }

  return actions;
}

function hasBeatingPlay(state, playerIndex) {
  const p = state.players[playerIndex];
  const top = getPileTop(state);
  const zone = getActiveZone(state, playerIndex);
  if (zone === "hand" || zone === "hand_or_blind") {
    return p.hand.some((c) => canBeat(c.rank, top));
  }
  if (zone === "faceUp") {
    return p.faceUp.some((c) => canBeat(c.rank, top));
  }
  return false;
}

function nextActivePlayer(state, fromIndex) {
  for (let step = 1; step <= 4; step++) {
    const idx = (fromIndex + step) % 4;
    if (!state.players[idx].isOut) return idx;
  }
  return fromIndex;
}

/**
 * Applies a validated action ("play" | "blindFlip" | "pickup") to `state`.
 */

/** Rule 9 (t3591u): at the end of a turn, refill a hand of fewer than 3 cards up to 3 while the draw pile lasts. */
function refillHandAtEndOfTurn(state, playerIndex) {
  const p = state.players[playerIndex];
  if (p.hand.length >= 3 || state.drawPile.length === 0) return 0;
  const need = 3 - p.hand.length;
  const toDraw = Math.min(need, state.drawPile.length);
  const drawn = state.drawPile.splice(0, toDraw);
  p.hand.push(...drawn);
  sortCardsInPlace(p.hand);
  if (drawn.length > 0) {
    const drawnSnap = drawn.map(cardSnap);
    emitObservationToAll(state, (s) =>
      s === playerIndex
        ? { type: "draw", seat: playerIndex, count: drawnSnap.length, private: true, cards: drawnSnap.map((c) => ({ ...c })) }
        : { type: "draw", seat: playerIndex, count: drawnSnap.length }
    );
  }
  return drawn.length;
}

/**
 * Pure engine validator for an action (no state mutation).
 * Throws an Error with a player-facing message if illegal; returns parsed play info when legal.
 */
export function validateAction(state, playerIndex, action) {
  if (!state || state.phase !== "playing") {
    throw new Error("Game is not in playing phase.");
  }
  if (state.currentPlayer !== playerIndex) {
    throw new Error(`Not player ${playerIndex}'s turn (current: ${state.currentPlayer}).`);
  }
  if (!action || typeof action !== "object") {
    throw new Error("Missing action.");
  }
  const p = state.players[playerIndex];
  const top = getPileTop(state);
  const zone = getActiveZone(state, playerIndex);

  if (action.type === "pickup") {
    if (state.pile.length === 0) {
      throw new Error("Cannot pick up an empty pile.");
    }
    return { kind: "pickup", zone, top };
  }

  if (action.type === "play" && Array.isArray(action.faceUpCardIds) && action.faceUpCardIds.length > 0) {
    if (state.drawPile.length !== 0) {
      throw new Error("Combined hand and face-up play is only allowed when the draw pile is empty.");
    }
    if (p.hand.length === 0) {
      throw new Error("Combined play requires cards in hand.");
    }
    const handIds = action.cardIds;
    if (!Array.isArray(handIds) || handIds.length === 0) {
      throw new Error("Play action must include at least one cardId.");
    }
    const handSet = new Set(handIds);
    const upSet = new Set(action.faceUpCardIds);
    if (handSet.size !== handIds.length || upSet.size !== action.faceUpCardIds.length) {
      throw new Error("Duplicate cardIds in play action.");
    }
    const handChosen = p.hand.filter((c) => handSet.has(c.id));
    const upChosen = p.faceUp.filter((c) => upSet.has(c.id));
    if (handChosen.length !== handIds.length) {
      throw new Error("One or more chosen cards are not in the active zone.");
    }
    if (upChosen.length !== action.faceUpCardIds.length) {
      throw new Error("One or more chosen face-up cards are not available.");
    }
    if (handChosen.length !== p.hand.length) {
      throw new Error("Combined play must empty the hand.");
    }
    const chosen = [...handChosen, ...upChosen];
    const rank = chosen[0].rank;
    if (!chosen.every((c) => c.rank === rank)) {
      throw new Error("Rule 6: Multiple cards played together must share the same rank.");
    }
    if (!canBeat(rank, top)) {
      throw new Error(`Illegal play: ${rankLabel(rank)} does not beat ${cardShortName(top)}.`);
    }
    return { kind: "combo", zone, top, handSet, upSet, handChosen, upChosen, chosen, rank };
  }

  if (action.type === "play") {
    const playZone = action.zone || (zone === "hand_or_blind" ? "hand" : zone);
    if (playZone !== "hand" && playZone !== "faceUp") {
      throw new Error(`Invalid play zone: ${playZone}`);
    }
    if (zone === "faceUp" && playZone !== "faceUp") {
      throw new Error("Must play from face-up cards when hand is empty.");
    }
    if (zone === "hand" && playZone !== "hand") {
      throw new Error("Must play from hand while hand has cards.");
    }
    if (zone === "faceDown") {
      throw new Error("Must flip a face-down card blind (no hand or face-up cards left).");
    }
    const source = playZone === "hand" ? p.hand : p.faceUp;
    const cardIds = action.cardIds;
    if (!Array.isArray(cardIds) || cardIds.length === 0) {
      throw new Error("Play action must include at least one cardId.");
    }
    const idSet = new Set(cardIds);
    if (idSet.size !== cardIds.length) {
      throw new Error("Duplicate cardIds in play action.");
    }
    const chosen = source.filter((c) => idSet.has(c.id));
    if (chosen.length !== cardIds.length) {
      throw new Error("One or more chosen cards are not in the active zone.");
    }
    const rank = chosen[0].rank;
    if (!chosen.every((c) => c.rank === rank)) {
      throw new Error("Rule 6: Multiple cards played together must share the same rank.");
    }
    if (!canBeat(rank, top)) {
      throw new Error(`Illegal play: ${rankLabel(rank)} does not beat ${cardShortName(top)}.`);
    }
    return { kind: "play", zone, top, playZone, source, idSet, chosen, rank };
  }

  if (action.type === "blindFlip") {
    if (zone !== "faceDown" && zone !== "hand_or_blind") {
      throw new Error("Blind flip is only allowed when in the face-down stage.");
    }
    const slot = action.slotIndex;
    if (!Number.isInteger(slot) || slot < 0 || slot >= p.faceDown.length) {
      throw new Error(`Invalid blindFlip slotIndex: ${slot}`);
    }
    return { kind: "blindFlip", zone, top, slot };
  }

  throw new Error(`Unknown action type: ${action.type}`);
}

export function isLegalAction(state, playerIndex, action) {
  try {
    validateAction(state, playerIndex, action);
    return true;
  } catch {
    return false;
  }
}

export function applyAction(state, playerIndex, action) {
  if (state.phase !== "playing") {
    throw new Error("Game is not in playing phase.");
  }
  if (state.currentPlayer !== playerIndex) {
    throw new Error(`Not player ${playerIndex}'s turn (current: ${state.currentPlayer}).`);
  }
  if (!action || typeof action !== "object") {
    throw new Error("Missing action.");
  }
  // Guard: picking up an empty pile is a no-op (no throw, no turn counted, turn stays).
  if (action.type === "pickup" && state.pile.length === 0) {
    return state;
  }

  validateAction(state, playerIndex, action);

  const p = state.players[playerIndex];
  const top = getPileTop(state);
  const zone = getActiveZone(state, playerIndex);

  state.lastBlindFlip = null;

  if (action.type === "pickup") {
    state.turnCount += 1;
    const hadLegalBeat = hasBeatingPlay(state, playerIndex);
    const visibleTopPlayBefore = getVisibleTopPlay(state);
    const picked = state.pile.splice(0, state.pile.length);
    state.topPlayCount = 0;
    p.hand.push(...picked);
    sortCardsInPlace(p.hand);
    clearBuriedMemoryOnPickup(state);
    const pickedSnap = picked.map(cardSnap);
    emitObservationToAll(
      state,
      (s) =>
        s === playerIndex
          ? {
              type: "pickup",
              seat: playerIndex,
              pileCount: picked.length,
              visibleTopPlay: visibleTopPlayBefore ? { ...visibleTopPlayBefore } : null,
              private: true,
              pickedCards: pickedSnap.map((c) => ({ ...c })),
            }
          : {
              type: "pickup",
              seat: playerIndex,
              pileCount: picked.length,
              visibleTopPlay: visibleTopPlayBefore ? { ...visibleTopPlayBefore } : null,
            },
      null,
      0
    );

    state.stats.pickups[playerIndex] += 1;
    state.stats.cardsPickedUp[playerIndex] += picked.length;

    if (hadLegalBeat) {
      state.stats.strategicPickups[playerIndex] += 1;
      const highCards = picked.filter((c) => c.rank >= RANK_ACE);
      const heldHigh = p.hand.filter((c) => c.rank >= RANK_ACE);
      const detail =
        highCards.length > 0
          ? `${p.name} intentionally scooped ${picked.length} card${picked.length > 1 ? "s" : ""}`
          : `${p.name} intentionally picked up ${picked.length} card${picked.length > 1 ? "s" : ""} while holding a beating play`;
      state.stats.hoardingMoments.push({
        turn: state.turnCount,
        playerIndex,
        playerName: p.name,
        pileSize: picked.length,
        highCardsGained: highCards.map(cardShortName),
        heldPowerCount: heldHigh.length,
        text: detail,
      });
    } else {
      state.stats.forcedPickups[playerIndex] += 1;
    }

    state.lastEvent = {
      type: "pickup",
      playerIndex,
      strategic: hadLegalBeat,
      count: picked.length,
      text: hadLegalBeat
        ? `${p.name} chose to pick up ${picked.length} card${picked.length > 1 ? "s" : ""}.`
        : `${p.name} picked up ${picked.length} card${picked.length > 1 ? "s" : ""}.`,
    };

    refillHandAtEndOfTurn(state, playerIndex);
    state.currentPlayer = nextActivePlayer(state, playerIndex);
    return state;
  }

  if (action.type === "play" && Array.isArray(action.faceUpCardIds) && action.faceUpCardIds.length > 0) {
    if (state.drawPile.length !== 0) {
      throw new Error("Combined hand and face-up play is only allowed when the draw pile is empty.");
    }
    if (p.hand.length === 0) {
      throw new Error("Combined play requires cards in hand.");
    }
    const handIds = action.cardIds;
    if (!Array.isArray(handIds) || handIds.length === 0) {
      throw new Error("Play action must include at least one cardId.");
    }
    const handSet = new Set(handIds);
    const upSet = new Set(action.faceUpCardIds);
    if (handSet.size !== handIds.length || upSet.size !== action.faceUpCardIds.length) {
      throw new Error("Duplicate cardIds in play action.");
    }
    const handChosen = p.hand.filter((c) => handSet.has(c.id));
    const upChosen = p.faceUp.filter((c) => upSet.has(c.id));
    if (handChosen.length !== handIds.length) {
      throw new Error("One or more chosen cards are not in the active zone.");
    }
    if (upChosen.length !== action.faceUpCardIds.length) {
      throw new Error("One or more chosen face-up cards are not available.");
    }
    if (handChosen.length !== p.hand.length) {
      throw new Error("Combined play must empty the hand.");
    }
    const chosen = [...handChosen, ...upChosen];
    const rank = chosen[0].rank;
    if (!chosen.every((c) => c.rank === rank)) {
      throw new Error("Rule 6: Multiple cards played together must share the same rank.");
    }
    if (!canBeat(rank, top)) {
      throw new Error(`Illegal play: ${rankLabel(rank)} does not beat ${cardShortName(top)}.`);
    }
    state.turnCount += 1;
    const prevTopCards = captureCurrentTopCards(state);
    p.hand = [];
    p.faceUp = p.faceUp.filter((c) => !upSet.has(c.id));
    for (const c of chosen) {
      state.pile.push(c);
      state.playedHistory.push({ ...c });
    }
    state.topPlayCount = chosen.length;
    recordBuriedTopPlay(state, prevTopCards, state.lastEvent?.playerIndex ?? -1);
    emitObservationToAll(state, () => ({
      type: "play",
      seat: playerIndex,
      zone: "hand",
      combined: true,
      cards: chosen.map(cardSnap),
      turn: state.turnCount,
    }));
    emitObservationToAll(state, () => ({
      type: "faceUpPlay",
      seat: playerIndex,
      cards: upChosen.map(cardSnap),
      turn: state.turnCount,
    }));
    const drewCount = refillHandAtEndOfTurn(state, playerIndex);
    const playedText = chosen.map(cardShortName).join(" + ");
    state.lastEvent = {
      type: "play",
      playerIndex,
      zone: "hand",
      cards: chosen,
      drewCount,
      combined: true,
      reset: rank === RANK_JOKER,
      text: `${p.name} played ${playedText}${drewCount > 0 ? ` and drew ${drewCount}` : ""}.`,
    };
    if (p.hand.length === 0 && p.faceUp.length === 0 && p.faceDown.length === 0) {
      p.isOut = true;
      emitObservationToAll(state, () => ({ type: "seatOut", seat: playerIndex }));
      state.phase = "finished";
      state.winner = playerIndex;
      state.finishedAt = Date.now();
      state.stats.keyOutplays.push({
        turn: state.turnCount,
        playerIndex,
        playerName: p.name,
        kind: "win",
        text: `${p.name} cleared their final card (${playedText}) to claim the Blind Throne!`,
      });
      return state;
    }
    state.currentPlayer = nextActivePlayer(state, playerIndex);
    return state;
  }

  if (action.type === "play") {
    const playZone = action.zone || (zone === "hand_or_blind" ? "hand" : zone);
    if (playZone !== "hand" && playZone !== "faceUp") {
      throw new Error(`Invalid play zone: ${playZone}`);
    }
    if (zone === "faceUp" && playZone !== "faceUp") {
      throw new Error("Must play from face-up cards when hand is empty.");
    }
    if (zone === "hand" && playZone !== "hand") {
      throw new Error("Must play from hand while hand has cards.");
    }
    if (zone === "faceDown") {
      throw new Error("Must flip a face-down card blind (no hand or face-up cards left).");
    }

    const source = playZone === "hand" ? p.hand : p.faceUp;
    const cardIds = action.cardIds;
    if (!Array.isArray(cardIds) || cardIds.length === 0) {
      throw new Error("Play action must include at least one cardId.");
    }
    const idSet = new Set(cardIds);
    if (idSet.size !== cardIds.length) {
      throw new Error("Duplicate cardIds in play action.");
    }

    const chosen = source.filter((c) => idSet.has(c.id));
    if (chosen.length !== cardIds.length) {
      throw new Error("One or more chosen cards are not in the active zone.");
    }
    const rank = chosen[0].rank;
    if (!chosen.every((c) => c.rank === rank)) {
      throw new Error("Rule 6: Multiple cards played together must share the same rank.");
    }
    if (!canBeat(rank, top)) {
      throw new Error(`Illegal play: ${rankLabel(rank)} does not beat ${cardShortName(top)}.`);
    }
    state.turnCount += 1;

    // Check set-splitting before removing (for stats/key outplays)
    const totalOfRankBefore = source.filter((c) => c.rank === rank).length;
    const didSplitSet = totalOfRankBefore >= 2 && chosen.length < totalOfRankBefore && rank >= 9 && rank < RANK_JOKER;

    // Remove played cards from source and add to pile
    const remaining = source.filter((c) => !idSet.has(c.id));
    if (playZone === "hand") p.hand = remaining;
    else p.faceUp = remaining;

    const prevTopCards = captureCurrentTopCards(state);
    for (const c of chosen) {
      state.pile.push(c);
      state.playedHistory.push({ ...c });
    }
    state.topPlayCount = chosen.length;
    recordBuriedTopPlay(state, prevTopCards, state.lastEvent?.playerIndex ?? -1);
    emitObservationToAll(state, () => ({
      type: "play",
      seat: playerIndex,
      zone: playZone,
      combined: false,
      cards: chosen.map(cardSnap),
      turn: state.turnCount,
    }));
    if (playZone === "faceUp") {
      emitObservationToAll(state, () => ({
        type: "faceUpPlay",
        seat: playerIndex,
        cards: chosen.map(cardSnap),
        turn: state.turnCount,
      }));
    }

    // Track key outplays
    if (rank === RANK_JOKER) {
      state.stats.jokersPlayed[playerIndex] += chosen.length;
      if (top && top.rank === RANK_ACE) {
        state.stats.keyOutplays.push({
          turn: state.turnCount,
          playerIndex,
          playerName: p.name,
          kind: "joker_on_ace",
          text: `${p.name} crushed the previous top play with ${chosen.map(cardShortName).join(" + ")} and reset the pile!`,
        });
      }
    } else if (didSplitSet) {
      state.stats.setsSplit[playerIndex] += 1;
      state.stats.keyOutplays.push({
        turn: state.turnCount,
        playerIndex,
        playerName: p.name,
        kind: "set_split",
        text: `${p.name} split a set of ${rankLabel(rank)}s (played ${chosen.length}, kept ${totalOfRankBefore - chosen.length}) to pressure the table.`,
      });
    } else if (chosen.length >= 3) {
      state.stats.keyOutplays.push({
        turn: state.turnCount,
        playerIndex,
        playerName: p.name,
        kind: "multi_dump",
        text: `${p.name} slammed ${chosen.length}× ${rankLabel(rank)}s in one turn!`,
      });
    }

    // Rule 9 (t3591u): end of turn, refill hand up to 3 while the draw pile lasts.
    const drewCount = refillHandAtEndOfTurn(state, playerIndex);

    const playedText = chosen.map(cardShortName).join(" + ");
    state.lastEvent = {
      type: "play",
      playerIndex,
      zone: playZone,
      cards: chosen,
      drewCount,
      reset: rank === RANK_JOKER,
      text:
        rank === RANK_JOKER
          ? `${p.name} played ${playedText} — pile reset!`
          : `${p.name} played ${playedText}${drewCount > 0 ? ` and drew ${drewCount}` : ""}.`,
    };

    // Rule 12: Out when hand, face-up, and face-down are all gone
    if (p.hand.length === 0 && p.faceUp.length === 0 && p.faceDown.length === 0) {
      p.isOut = true;
      emitObservationToAll(state, () => ({ type: "seatOut", seat: playerIndex }));
      state.phase = "finished";
      state.winner = playerIndex;
      state.finishedAt = Date.now();
      state.stats.keyOutplays.push({
        turn: state.turnCount,
        playerIndex,
        playerName: p.name,
        kind: "win",
        text: `${p.name} cleared their final card (${playedText}) to claim the Blind Throne!`,
      });
      return state;
    }

    state.currentPlayer = nextActivePlayer(state, playerIndex);
    return state;
  }

  if (action.type === "blindFlip") {
    if (zone !== "faceDown" && zone !== "hand_or_blind") {
      throw new Error("Blind flip is only allowed when in the face-down stage.");
    }
    const slot = action.slotIndex;
    if (!Number.isInteger(slot) || slot < 0 || slot >= p.faceDown.length) {
      throw new Error(`Invalid blindFlip slotIndex: ${slot}`);
    }
    state.turnCount += 1;

    const [flipped] = p.faceDown.splice(slot, 1);
    const beat = canBeat(flipped.rank, top);
    state.stats.blindFlipsAttempted[playerIndex] += 1;

    if (beat) {
      // Rule 11 (beat): placed on pile, play passes to next player
      const prevTopCards = captureCurrentTopCards(state);
      const againstRank = top && !top.isJoker ? top.rank : 0;
      state.stats.blindFlipsSucceeded[playerIndex] += 1;
      state.pile.push(flipped);
      state.topPlayCount = 1;
      recordBuriedTopPlay(state, prevTopCards, state.lastEvent?.playerIndex ?? -1);
      (state.publicBlindReveals ||= []).push({ playerIndex, rank: flipped.rank, isJoker: Boolean(flipped.isJoker), beat: true, againstRank });
      emitObservationToAll(state, () => ({
        type: "blindFlip",
        seat: playerIndex,
        card: cardSnap(flipped),
        againstRank,
        beat: true,
      }));
      state.playedHistory.push({ ...flipped });

      state.lastBlindFlip = {
        playerIndex,
        playerName: p.name,
        card: flipped,
        beat: true,
        against: top,
        pickedCount: 0,
      };

      state.stats.keyOutplays.push({
        turn: state.turnCount,
        playerIndex,
        playerName: p.name,
        kind: "blind_beat",
        text: `${p.name} blind-flipped ${cardShortName(flipped)}${top ? " to beat the previous top play" : " on an open table"}!`,
      });

      state.lastEvent = {
        type: "blindFlip",
        playerIndex,
        card: flipped,
        beat: true,
        text: `${p.name} blind-flipped ${cardShortName(flipped)} — BEAT!`,
      };

      refillHandAtEndOfTurn(state, playerIndex);
      // Rule 12: Check win on final blind card!
      if (p.hand.length === 0 && p.faceUp.length === 0 && p.faceDown.length === 0) {
        p.isOut = true;
      emitObservationToAll(state, () => ({ type: "seatOut", seat: playerIndex }));
        state.phase = "finished";
        state.winner = playerIndex;
        state.finishedAt = Date.now();
        return state;
      }
    } else {
      // Rule 11 (miss): pick up pile AND flipped card joins hand as normal hand card
      const visibleTopPlayBefore = getVisibleTopPlay(state);
      const againstRank = top && !top.isJoker ? top.rank : 0;
      const picked = state.pile.splice(0, state.pile.length);
      state.topPlayCount = 0;
      p.hand.push(...picked, flipped);
      sortCardsInPlace(p.hand);
      clearBuriedMemoryOnPickup(state);

      // The missed blind card was revealed face up to everyone, so it is public.
      (state.publicBlindReveals ||= []).push({ playerIndex, rank: flipped.rank, isJoker: Boolean(flipped.isJoker), beat: false, againstRank });
      const allPickedSnap = [...picked, flipped].map(cardSnap);
      emitObservationToAll(
        state,
        (s) =>
          s === playerIndex
            ? {
                type: "blindFlip",
                seat: playerIndex,
                card: cardSnap(flipped),
                againstRank,
                beat: false,
                pickedCount: picked.length + 1,
                visibleTopPlay: visibleTopPlayBefore ? { ...visibleTopPlayBefore } : null,
                private: true,
                pickedCards: allPickedSnap.map((c) => ({ ...c })),
              }
            : {
                type: "blindFlip",
                seat: playerIndex,
                card: cardSnap(flipped),
                againstRank,
                beat: false,
                pickedCount: picked.length + 1,
                visibleTopPlay: visibleTopPlayBefore ? { ...visibleTopPlayBefore } : null,
              },
        null,
        0
      );
      state.playedHistory.push({ ...flipped, missedBlind: true });

      state.stats.pickups[playerIndex] += 1;
      state.stats.forcedPickups[playerIndex] += 1;
      state.stats.cardsPickedUp[playerIndex] += picked.length + 1;

      state.lastBlindFlip = {
        playerIndex,
        playerName: p.name,
        card: flipped,
        beat: false,
        against: top,
        pickedCount: picked.length + 1,
      };

      state.lastEvent = {
        type: "blindFlip",
        playerIndex,
        card: flipped,
        beat: false,
        text: `${p.name} blind-flipped ${cardShortName(flipped)} — MISSED the top play and took ${picked.length + 1} cards!`,
      };
    }

    if (state.phase === "playing") refillHandAtEndOfTurn(state, playerIndex);
    state.currentPlayer = nextActivePlayer(state, playerIndex);
    return state;
  }

  throw new Error(`Unknown action type: ${action.type}`);
}


export const GENERIC_PLAYER_ERROR = "That move isn't allowed right now.";

/**
 * Maps every engine error thrown by rules.js to plain, player-facing wording
 * (never exposing "Rule N:" prefixes or internal indices) plus a short Play-button hint.
 */
export const ENGINE_ERROR_MAPPINGS = [
  {
    pattern: /^Blind Throne requires exactly 4 players\.$/,
    example: "Blind Throne requires exactly 4 players.",
    playerMessage: () => "This table needs 4 players to start.",
    buttonHint: () => "Need 4 Players",
  },
  {
    pattern: /^Deck must have 54 cards, got /,
    example: "Deck must have 54 cards, got 52",
    playerMessage: () => "Something went wrong dealing the deck. Please start a new match.",
    buttonHint: () => "Deck Error",
  },
  {
    pattern: /^Setup is only allowed during the setup phase\.$/,
    example: "Setup is only allowed during the setup phase.",
    playerMessage: () => "Setup is already finished.",
    buttonHint: () => "Setup Finished",
  },
  {
    pattern: /^Invalid player index /,
    example: "Invalid player index 5",
    playerMessage: () => "That player seat isn't at this table.",
    buttonHint: () => "Move Not Allowed",
  },
  {
    pattern: /^Player \d+ already completed setup\.$/,
    example: "Player 0 already completed setup.",
    playerMessage: () => "Your starting cards are already locked in.",
    buttonHint: () => "Setup Done",
  },
  {
    pattern: /^Must choose exactly 3 cards to place face down\.$/,
    example: "Must choose exactly 3 cards to place face down.",
    playerMessage: () => "Pick 3 cards to place face down.",
    buttonHint: () => "Pick 3 Cards",
  },
  {
    pattern: /^Face-down card IDs must be distinct\.$/,
    example: "Face-down card IDs must be distinct.",
    playerMessage: () => "Pick 3 different cards to place face down.",
    buttonHint: () => "Pick 3 Different",
  },
  {
    pattern: /^Selected face-down cards must come from the player's dealt 6\.$/,
    example: "Selected face-down cards must come from the player's dealt 6.",
    playerMessage: () => "Pick from the 6 cards dealt to you.",
    buttonHint: () => "Pick Dealt Cards",
  },
  {
    pattern: /^Game is not in playing phase\.$/,
    example: "Game is not in playing phase.",
    playerMessage: () => "Wait for the match to start.",
    buttonHint: () => "Match Not Active",
  },
  {
    pattern: /^Not player \d+'s turn /,
    example: "Not player 0's turn (current: 1).",
    playerMessage: () => "Wait for your turn.",
    buttonHint: () => "Wait Your Turn",
  },
  {
    pattern: /^Missing action\.$/,
    example: "Missing action.",
    playerMessage: () => "Choose a move first.",
    buttonHint: () => "Select Cards",
  },
  {
    pattern: /^Cannot pick up an empty pile\.$/,
    example: "Cannot pick up an empty pile.",
    playerMessage: () => "The pile is empty—nothing to pick up.",
    buttonHint: () => "Pile Is Empty",
  },
  {
    pattern: /^Combined hand and face-up play is only allowed when the draw pile is empty\.$/,
    example: "Combined hand and face-up play is only allowed when the draw pile is empty.",
    playerMessage: () => "Finish the draw pile before combining hand and table cards.",
    buttonHint: () => "Draw Pile Not Empty",
  },
  {
    pattern: /^Combined play requires cards in hand\.$/,
    example: "Combined play requires cards in hand.",
    playerMessage: () => "Select your hand cards to combine with a matching table card.",
    buttonHint: () => "Select Hand Cards",
  },
  {
    pattern: /^Play action must include at least one cardId\.$/,
    example: "Play action must include at least one cardId.",
    playerMessage: () => "Select at least one card to play.",
    buttonHint: () => "Select a Card",
  },
  {
    pattern: /^Duplicate cardIds in play action\.$/,
    example: "Duplicate cardIds in play action.",
    playerMessage: () => "Select each card only once.",
    buttonHint: () => "Duplicate Card",
  },
  {
    pattern: /^One or more chosen cards are not in the active zone\.$/,
    example: "One or more chosen cards are not in the active zone.",
    playerMessage: () => "Play from your active cards.",
    buttonHint: () => "Use Active Zone",
  },
  {
    pattern: /^One or more chosen face-up cards are not available\.$/,
    example: "One or more chosen face-up cards are not available.",
    playerMessage: () => "That face-up card isn't available to play.",
    buttonHint: () => "Card Unavailable",
  },
  {
    pattern: /^Combined play must empty the hand\.$/,
    example: "Combined play must empty the hand.",
    playerMessage: () => "Select all of your hand cards to combine with a table card.",
    buttonHint: () => "Select All Hand Cards",
  },
  {
    pattern: /^Rule 6: Multiple cards played together must share the same rank\.$/,
    example: "Rule 6: Multiple cards played together must share the same rank.",
    playerMessage: () => "Those cards need to be the same rank.",
    buttonHint: () => "Pick One Rank",
  },
  {
    pattern: /^Illegal play: (.+) does not beat (.+)\.$/,
    example: "Illegal play: 5 does not beat 9♠.",
    playerMessage: (m) => `${m[1]} doesn't beat ${m[2]}.`,
    buttonHint: (m) => `Must Beat ${m[2]}`,
  },
  {
    pattern: /^Invalid play zone: /,
    example: "Invalid play zone: table",
    playerMessage: () => "You can't play from that area right now.",
    buttonHint: () => "Wrong Card Area",
  },
  {
    pattern: /^Must play from face-up cards when hand is empty\.$/,
    example: "Must play from face-up cards when hand is empty.",
    playerMessage: () => "Play from your face-up cards now.",
    buttonHint: () => "Play Face-Up Cards",
  },
  {
    pattern: /^Must play from hand while hand has cards\.$/,
    example: "Must play from hand while hand has cards.",
    playerMessage: () => "Play from your hand first.",
    buttonHint: () => "Play From Hand First",
  },
  {
    pattern: /^Must flip a face-down card blind \(no hand or face-up cards left\)\.$/,
    example: "Must flip a face-down card blind (no hand or face-up cards left).",
    playerMessage: () => "Tap a face-down card to flip blind.",
    buttonHint: () => "Tap Blind Card",
  },
  {
    pattern: /^Blind flip is only allowed when in the face-down stage\.$/,
    example: "Blind flip is only allowed when in the face-down stage.",
    playerMessage: () => "Clear your hand and face-up cards before flipping blind.",
    buttonHint: () => "Clear Cards First",
  },
  {
    pattern: /^Invalid blindFlip slotIndex: /,
    example: "Invalid blindFlip slotIndex: 4",
    playerMessage: () => "Tap one of your remaining face-down cards.",
    buttonHint: () => "Tap Blind Card",
  },
  {
    pattern: /^Unknown action type: /,
    example: "Unknown action type: pass",
    playerMessage: () => GENERIC_PLAYER_ERROR,
    buttonHint: () => "Move Not Allowed",
  },
];

export function formatPlayerError(errOrMessage) {
  const raw = typeof errOrMessage === "string"
    ? errOrMessage
    : (errOrMessage && typeof errOrMessage.message === "string" ? errOrMessage.message : "");
  const trimmed = raw.trim();
  if (!trimmed) return GENERIC_PLAYER_ERROR;
  for (const entry of ENGINE_ERROR_MAPPINGS) {
    const match = trimmed.match(entry.pattern);
    if (match) return entry.playerMessage(match);
  }
  return GENERIC_PLAYER_ERROR;
}

export function getDisabledPlayHint(state, playerIndex, action) {
  try {
    validateAction(state, playerIndex, action);
    return null;
  } catch (err) {
    const raw = err && typeof err.message === "string" ? err.message.trim() : "";
    for (const entry of ENGINE_ERROR_MAPPINGS) {
      const match = raw.match(entry.pattern);
      if (match) return entry.buttonHint(match);
    }
    return "Move Not Allowed";
  }
}


function cloneObservationEntry(rec) {
  const ev = rec.event ? { ...rec.event } : null;
  if (ev) {
    if (Array.isArray(ev.cards)) ev.cards = ev.cards.map((c) => ({ ...c }));
    if (ev.card) ev.card = { ...ev.card };
    if (Array.isArray(ev.pickedCards)) ev.pickedCards = ev.pickedCards.map((c) => ({ ...c }));
    if (ev.visibleTopPlay) ev.visibleTopPlay = { ...ev.visibleTopPlay };
  }
  return {
    witness: rec.witness,
    turn: rec.turn,
    event: ev,
    visibleTopPlay: rec.visibleTopPlay ? { ...rec.visibleTopPlay } : null,
    pileCount: rec.pileCount,
  };
}

/**
 * Builds a STRICTLY SANITIZED, DEEP-FROZEN per-seat view for a bot.
 * Holds ONLY:
 * - Public info: top play (rank + count), pile size, draw pile size,
 *   all players' counts and face-up cards (no human/bot flag), and public blind-reveal flips.
 * - This bot's own hand, own face-up cards, own private observation log, and own buried-card window.
 * NEVER exposes:
 * - drawPile cards (only drawPileCount)
 * - pile entries below the top play (NO pileCards)
 * - playedHistory
 * - any player's faceDown cards (only faceDownCount)
 * - any other player's hand cards (only handCount) or any other seat's observation log
 * - any player's isHuman flag, full state, rng, or engine
 */
export function buildBotView(state, seatIndex) {
  const me = state.players[seatIndex];
  const top = getPileTop(state);
  const rawTopCount = Number(state.topPlayCount);
  const topPlayCount = top
    ? Math.max(1, Math.min(state.pile.length, Number.isInteger(rawTopCount) && rawTopCount > 0 ? rawTopCount : 1))
    : 0;
  const myObs = Array.isArray(state.observations?.[seatIndex])
    ? state.observations[seatIndex].map(getFrozenObservationEntry)
    : [];
  const myBuried = Array.isArray(state.buriedMemory?.[seatIndex])
    ? state.buriedMemory[seatIndex].map((c) => ({ ...c }))
    : [];
  const view = {
    myIndex: seatIndex,
    myName: me.name,
    myHand: me.hand.map((c) => ({ id: c.id, rank: c.rank, suit: c.suit, isJoker: Boolean(c.isJoker) })),
    myFaceUp: me.faceUp.map((c) => ({ id: c.id, rank: c.rank, suit: c.suit, isJoker: Boolean(c.isJoker) })),
    myFaceDownCount: me.faceDown.length,
    myActiveZone: getActiveZone(state, seatIndex),
    pileTop: top ? { id: top.id, rank: top.rank, suit: top.suit, isJoker: Boolean(top.isJoker) } : null,
    topPlay: top ? { rank: top.rank, isJoker: Boolean(top.isJoker), count: topPlayCount } : null,
    pileCount: state.pile.length,
    drawPileCount: state.drawPile.length,
    publicBlindReveals: (state.publicBlindReveals || []).map((r) => ({
      playerIndex: Number.isInteger(r.playerIndex) ? r.playerIndex : -1,
      rank: r.rank,
      isJoker: Boolean(r.isJoker),
      beat: Boolean(r.beat),
      againstRank: Number(r.againstRank) || 0,
    })),
    myObservations: myObs,
    myBuriedMemory: myBuried,
    players: state.players.map((p) => ({
      index: p.index,
      name: p.name,
      handCount: p.hand.length,
      faceUp: p.faceUp.map((c) => ({ id: c.id, rank: c.rank, suit: c.suit, isJoker: Boolean(c.isJoker) })),
      faceDownCount: p.faceDown.length,
      isOut: Boolean(p.isOut),
    })),
    config: {
      playHandBeforeNextBlindFlip: Boolean(state.config.playHandBeforeNextBlindFlip),
      rememberBuriedPlays: Boolean(state.config.rememberBuriedPlays),
      testBuildFeatures: { ...state.config.testBuildFeatures },
    },
  };
  return deepFreeze(view);
}

// Per-seat isolated loop-guard memory (lives in engine layer, never inside bots.js).
const loopGuardByGame = new WeakMap();
export function getSeatLoopGuard(state, seatIndex) {
  let seats = loopGuardByGame.get(state);
  if (!seats) {
    seats = [new Map(), new Map(), new Map(), new Map()];
    loopGuardByGame.set(state, seats);
  }
  return seats[seatIndex];
}
