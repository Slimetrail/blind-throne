// Internal-only per-bot adaptive learning & on-device anonymous match stats.
// Excluded entirely from store builds by scripts/build-web.mjs.
import { BUILD_INFO } from "./config.js";

const BOT_STORE_KEYS = {
  easy: "blind_throne_bot_learn_easy_v1",
  medium: "blind_throne_bot_learn_medium_v1",
  hard: "blind_throne_bot_learn_hard_v1",
};

const STATS_STORE_KEY = "blind_throne_internal_stats_v1";
const MOVELOG_STORE_KEY = "blind_throne_internal_movelog_v1";
const MAX_STORED_GAMES = 500;
const MAX_MOVELOG_GAMES = 50;

/**
 * Clamped per-difficulty weight bounds ensuring:
 * 1. Easy < Medium < Hard ordering holds after arbitrary learning.
 * 2. Hard always keeps its spec behaviors (hoard > 0, split > 0, track > 0, ladder intact).
 * 3. Hoard, split, face-up pair/split, combined finish, and voluntary pickup stay free learned weights.
 */
export const LEARNING_BOUNDS = {
  easy: {
    hoard: { min: 0.01, max: 0.08, def: 0.04 },
    split: { min: 0.35, max: 0.65, def: 0.50 },
    faceUpPair: { min: 0.30, max: 0.70, def: 0.50 },
    combine: { min: 0.30, max: 0.70, def: 0.50 },
    voluntaryPickup: { min: 0.00, max: 0.05, def: 0.02 },
  },
  medium: {
    hoard: { min: 0.20, max: 0.45, def: 0.35 },
    split: { min: 0.15, max: 0.45, def: 0.30 },
    faceUpPair: { min: 0.45, max: 0.85, def: 0.65 },
    combine: { min: 0.55, max: 0.90, def: 0.75 },
    voluntaryPickup: { min: 0.00, max: 0.08, def: 0.03 },
  },
  hard: {
    hoard: { min: 0.65, max: 1.00, def: 0.85 },
    split: { min: 0.65, max: 1.00, def: 0.85 },
    faceUpPair: { min: 0.55, max: 0.95, def: 0.80 },
    combine: { min: 0.65, max: 1.00, def: 0.85 },
    voluntaryPickup: { min: 0.05, max: 0.25, def: 0.12 },
  },
};

export function clampWeight(difficulty, key, value) {
  const b = LEARNING_BOUNDS[difficulty]?.[key];
  if (!b) return 0.5;
  const n = Number(value);
  if (!Number.isFinite(n)) return b.def;
  return Math.max(b.min, Math.min(b.max, n));
}

export function defaultWeights(difficulty) {
  const b = LEARNING_BOUNDS[difficulty];
  if (!b) return null;
  return {
    hoard: b.hoard.def,
    split: b.split.def,
    faceUpPair: b.faceUpPair.def,
    combine: b.combine.def,
    voluntaryPickup: b.voluntaryPickup.def,
    games: 0,
    wins: 0,
    losses: 0,
  };
}

function sanitizeRecord(difficulty, raw) {
  const def = defaultWeights(difficulty);
  if (!def) return null;
  if (!raw || typeof raw !== "object") return def;
  return {
    hoard: clampWeight(difficulty, "hoard", raw.hoard),
    split: clampWeight(difficulty, "split", raw.split),
    faceUpPair: clampWeight(difficulty, "faceUpPair", raw.faceUpPair),
    combine: clampWeight(difficulty, "combine", raw.combine),
    voluntaryPickup: clampWeight(difficulty, "voluntaryPickup", raw.voluntaryPickup),
    games: Math.max(0, Math.floor(Number(raw.games) || 0)),
    wins: Math.max(0, Math.floor(Number(raw.wins) || 0)),
    losses: Math.max(0, Math.floor(Number(raw.losses) || 0)),
  };
}

// Per-bot isolated memory fallback when localStorage is unavailable (e.g. Node simulation)
const memoryStores = {};
const SEATS = [1, 2, 3];
const DIFFS = ["easy", "medium", "hard"];

export function botStoreKey(seat, difficulty) {
  return "blind_throne_bot_s" + seat + "_" + difficulty + "_v2";
}

function seatOf(seat) {
  const n = Number(seat);
  return SEATS.includes(n) ? n : null;
}

function migrateSeatStore(seat, difficulty, store) {
  const key = botStoreKey(seat, difficulty);
  if (store.getItem(key) != null) return key;
  const legacy = BOT_STORE_KEYS[difficulty];
  const raw = legacy ? store.getItem(legacy) : null;
  if (raw != null) {
    // Copy the old per-difficulty record into this seat's own key. Never share.
    store.setItem(key, raw);
  }
  return key;
}

/**
 * Loads ONLY this bot's own isolated weights from its own localStorage store.
 * Bots never read another bot's store and never share state.
 */
export function loadBotWeights(difficulty, seat = null, storage = null) {
  const seatId = seatOf(seat);
  if (!BOT_STORE_KEYS[difficulty] || seatId == null) return null;
  const memKey = seatId + ":" + difficulty;
  const store = storage || (typeof localStorage !== "undefined" ? localStorage : null);
  if (store) {
    try {
      const key = migrateSeatStore(seatId, difficulty, store);
      const raw = store.getItem(key);
      if (!raw) return defaultWeights(difficulty);
      return sanitizeRecord(difficulty, JSON.parse(raw));
    } catch {
      return defaultWeights(difficulty);
    }
  }
  if (!memoryStores[memKey]) memoryStores[memKey] = defaultWeights(difficulty);
  return { ...memoryStores[memKey] };
}

function saveBotWeights(difficulty, seat, rec, storage = null) {
  const seatId = seatOf(seat);
  if (!BOT_STORE_KEYS[difficulty] || seatId == null) return;
  const clean = sanitizeRecord(difficulty, rec);
  const store = storage || (typeof localStorage !== "undefined" ? localStorage : null);
  if (store) {
    try {
      store.setItem(botStoreKey(seatId, difficulty), JSON.stringify(clean));
    } catch {
      // Ignore storage quota errors
    }
    return;
  }
  memoryStores[seatId + ":" + difficulty] = { ...clean };
}

export function resetAllBotLearning(storage = null) {
  for (const k of Object.keys(memoryStores)) memoryStores[k] = null;
  const store = storage || (typeof localStorage !== "undefined" ? localStorage : null);
  if (!store) return;
  for (const diff of DIFFS) {
    try { store.removeItem(BOT_STORE_KEYS[diff]); } catch {}
    for (const seat of SEATS) {
      try { store.removeItem(botStoreKey(seat, diff)); } catch {}
    }
  }
}

export function emptyChoiceLog() {
  return {
    hoard: { taken: 0, declined: 0 },
    split: { taken: 0, declined: 0 },
    faceUpPair: { taken: 0, declined: 0 },
    combine: { taken: 0, declined: 0 },
    voluntaryPickup: { taken: 0, declined: 0 },
  };
}

export function ensureMatchChoiceLogs(state) {
  if (!state._choiceLogs) {
    state._choiceLogs = [
      emptyChoiceLog(),
      emptyChoiceLog(),
      emptyChoiceLog(),
      emptyChoiceLog(),
    ];
  }
  return state._choiceLogs;
}

export function recordBotChoice(state, playerIndex, choiceKey, taken) {
  if (!state || playerIndex == null) return;
  const logs = ensureMatchChoiceLogs(state);
  const entry = logs[playerIndex]?.[choiceKey];
  if (!entry) return;
  if (taken) entry.taken += 1;
  else entry.declined += 1;
}

/**
 * Independent per-bot post-match learning update (public outcome only).
 * - Learns from games against a human player.
 * - Adjusts more after losses (lrLoss = 0.09) than after wins (lrWin = 0.035).
 * - Each bot updates ONLY its own isolated store using ONLY its own choices and whether it won.
 * - Clamps every weight inside LEARNING_BOUNDS[difficulty].
 */
export function updateBotLearningAfterMatch(state, storage = null) {
  if (!state || state.phase !== "finished") return null;
  if (!state.config?.testBuildFeatures?.adaptiveLearning) return null;
  const hasHuman = state.players.some((p) => p.isHuman);
  if (!hasHuman) return null;

  const logs = ensureMatchChoiceLogs(state);
  const updated = {};
  const LR_WIN = 0.035;
  const LR_LOSS = 0.09;
  const KEYS = ["hoard", "split", "faceUpPair", "combine", "voluntaryPickup"];

  for (let i = 0; i < state.players.length; i++) {
    const p = state.players[i];
    if (p.isHuman) continue;
    const diff = p.difficulty;
    if (!BOT_STORE_KEYS[diff]) continue;

    const rec = loadBotWeights(diff, i, storage);
    const won = state.winner === i;
    const lr = won ? LR_WIN : LR_LOSS;
    const sign = won ? 1 : -1;
    const myLog = logs[i] || emptyChoiceLog();

    for (const k of KEYS) {
      const taken = myLog[k]?.taken || 0;
      const declined = myLog[k]?.declined || 0;
      const total = taken + declined;
      if (total === 0) continue;
      // Direction: if bot took this choice more than its baseline weight and won -> increase;
      // if it lost -> move away from what it did (larger step on loss).
      const rate = taken / total;
      const delta = sign * lr * (rate - 0.5);
      rec[k] = clampWeight(diff, k, rec[k] + delta);
    }

    rec.games += 1;
    if (won) rec.wins += 1;
    else rec.losses += 1;

    saveBotWeights(diff, i, rec, storage);
    updated[diff] = rec;
  }
  return updated;
}

/**
 * Saves anonymous on-device match stats (NO personal data, NO player names, NO network calls).
 */

function modeOfGame(state) {
  const diffs = state.players.filter((p) => !p.isHuman).map((p) => p.difficulty);
  if (diffs.length === 3 && diffs.every((d) => d === diffs[0]) && DIFFS.includes(diffs[0])) return diffs[0];
  return "mixed";
}

function modeOf(games) {
  if (!games.length) return null;
  return games[games.length - 1].mode || null;
}

/**
 * Internal-only per-turn bot move log (public info + that bot's own hand ONLY).
 * Never includes another seat's hidden cards. Capped to MAX_MOVELOG_GAMES in localStorage.
 */
export function recordBotMoveLog(state, view, difficulty, ladderTier, legalOptions, action) {
  if (!state || !view || !action) return;
  const rows = (state._moveLog ||= []);
  rows.push({
    turn: (state.turnCount || 0) + 1,
    seat: view.myIndex,
    difficulty,
    tier: Number(ladderTier) || 0,
    topPlayBefore: view.topPlay ? { rank: view.topPlay.rank, count: view.topPlay.count, isJoker: Boolean(view.topPlay.isJoker) } : null,
    pileCount: view.pileCount,
    drawPileCount: view.drawPileCount,
    ownHand: view.myHand.map((c) => c.id),
    legalOptions: (legalOptions || []).map((a) =>
      a.type === "play" ? { type: "play", zone: a.zone, rank: a.rank, count: a.cardIds.length } : { type: a.type }
    ),
    chosenMove: action.type === "play"
      ? { type: "play", zone: action.zone, rank: action.rank, cardIds: [...(action.cardIds || [])], faceUpCardIds: action.faceUpCardIds ? [...action.faceUpCardIds] : undefined }
      : { type: action.type, slotIndex: action.slotIndex },
    reason: action.reason || "unspecified",
  });
}

export function loadBotMoveLogs(storage = null) {
  const store = storage || (typeof localStorage !== "undefined" ? localStorage : null);
  if (!store) return [];
  try {
    const raw = store.getItem(MOVELOG_STORE_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

export function recordAnonymousMatchStats(state, ladderTier = 0, storage = null) {
  if (!state || state.phase !== "finished") return null;
  const logs = ensureMatchChoiceLogs(state);
  const winner = state.players[state.winner];
  const entry = {
    savedAt: new Date().toISOString(),
    seats: state.players.map((p) => ({
      seatIndex: p.index,
      difficulty: p.difficulty,
      isHuman: Boolean(p.isHuman),
    })),
    winnerSeat: state.winner,
    winnerDifficulty: winner ? winner.difficulty : "unknown",
    winnerIsHuman: Boolean(winner?.isHuman),
    turns: state.turnCount,
    mode: modeOfGame(state),
    adaptiveLearning: Boolean(state.config?.testBuildFeatures?.adaptiveLearning),
    hardLadderTier: Number(ladderTier) || 0,
    choices: state.players.map((p, idx) => ({
      seatIndex: idx,
      difficulty: p.difficulty,
      hoard: { ...(logs[idx]?.hoard || { taken: 0, declined: 0 }) },
      split: { ...(logs[idx]?.split || { taken: 0, declined: 0 }) },
      faceUpPair: { ...(logs[idx]?.faceUpPair || { taken: 0, declined: 0 }) },
      combine: { ...(logs[idx]?.combine || { taken: 0, declined: 0 }) },
      voluntaryPickup: { ...(logs[idx]?.voluntaryPickup || { taken: 0, declined: 0 }) },
      pickupsTotal: state.stats?.pickups?.[idx] || 0,
      pickupsStrategic: state.stats?.strategicPickups?.[idx] || 0,
    })),
  };

  const store = storage || (typeof localStorage !== "undefined" ? localStorage : null);
  if (store) {
    try {
      const raw = store.getItem(STATS_STORE_KEY);
      const list = raw ? JSON.parse(raw) : [];
      list.push(entry);
      store.setItem(STATS_STORE_KEY, JSON.stringify(list.slice(-MAX_STORED_GAMES)));
      if (Array.isArray(state._moveLog) && state._moveLog.length > 0) {
        const mRaw = store.getItem(MOVELOG_STORE_KEY);
        const mList = mRaw ? JSON.parse(mRaw) : [];
        mList.push({
          savedAt: entry.savedAt,
          mode: entry.mode,
          hardLadderTier: entry.hardLadderTier,
          winnerSeat: entry.winnerSeat,
          turns: entry.turns,
          moves: state._moveLog,
        });
        store.setItem(MOVELOG_STORE_KEY, JSON.stringify(mList.slice(-MAX_MOVELOG_GAMES)));
      }
    } catch {
      // Ignore storage quota errors
    }
  }
  return entry;
}

export function loadAnonymousMatchStats(storage = null) {
  const store = storage || (typeof localStorage !== "undefined" ? localStorage : null);
  if (!store) return [];
  try {
    const raw = store.getItem(STATS_STORE_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

export function buildStatsExportPayload(storage = null) {
  const games = loadAnonymousMatchStats(storage);
  return {
    exportedAt: new Date().toISOString(),
    app: BUILD_INFO.appName,
    label: BUILD_INFO.label,
    versionName: BUILD_INFO.versionName,
    versionCode: BUILD_INFO.versionCode,
    gamesCount: games.length,
    mode: modeOf(games),
    perBotWeights: {
      seats: SEATS.flatMap((seat) => DIFFS.map((difficulty) => ({
        seat,
        difficulty,
        key: botStoreKey(seat, difficulty),
        weights: loadBotWeights(difficulty, seat, storage),
      }))),
    },
    games,
    moveLogs: loadBotMoveLogs(storage),
  };
}

export function downloadStatsExportJson(storage = null) {
  const payload = buildStatsExportPayload(storage);
  const json = JSON.stringify(payload, null, 2);
  const stamp = new Date().toISOString().slice(0, 10);
  const filename = `blind-throne-stats-${stamp}.json`;
  if (typeof document !== "undefined" && typeof Blob !== "undefined") {
    const blob = new Blob([json], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return { filename, gamesCount: payload.gamesCount };
}
