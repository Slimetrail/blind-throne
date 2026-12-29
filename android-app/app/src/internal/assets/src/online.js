// Blind Throne — Online Family Tables (Host-Authoritative Firebase RTDB + Anonymous Auth)
// Build 3 · Version 1
import { getFirebaseRuntimeConfig } from "./firebase-config.js";
import { createGame, submitSetup, applyAction, formatPlayerError, buildBotView, getSeatLoopGuard, deepFreeze } from "./rules.js";
import { chooseBotSetup, chooseBotActionGuardedFromView, botLegalPlays } from "./bots.js";
import { validateName, pickBotPortraits, pickBotNamesForPortraits, PORTRAIT_NAME_POOLS } from "./names.js";
import { DEFAULT_CONFIG } from "./config.js";
import { randomInt } from "./rng.js";
/* INTERNAL_ONLY_START */
import { ADAPTIVE_LEARNING } from "./flavor.js";
import { loadBotWeights, recordBotChoice, recordBotMoveLog, updateBotLearningAfterMatch, recordAnonymousMatchStats } from "./adaptive-bridge.js";
/* INTERNAL_ONLY_END */

// 23 unambiguous uppercase letters (excludes I, O, L, 0, 1).
export const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ";
export const DROP_TAKEOVER_MS = 30000;
export const IDLE_SWEEP_MS = 2 * 60 * 60 * 1000; // 2 hours
const REJOIN_STORAGE_KEY = "blind_throne_online_rejoin_v1";

export function generateTableCode() {
  let out = "";
  for (let i = 0; i < 4; i++) {
    out += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  }
  return out;
}

export function normalizeTableCode(raw) {
  const clean = String(raw || "").trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (clean.length !== 4) return null;
  for (const ch of clean) {
    if (!CODE_ALPHABET.includes(ch)) return null;
  }
  return clean;
}

function getOrCreateRejoinToken(code) {
  try {
    if (typeof localStorage === "undefined") return "tok_" + Math.random().toString(36).slice(2);
    const raw = localStorage.getItem(REJOIN_STORAGE_KEY);
    const map = raw ? JSON.parse(raw) : {};
    if (!map[code]) {
      const bytes = new Uint8Array(12);
      crypto.getRandomValues(bytes);
      map[code] = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
      localStorage.setItem(REJOIN_STORAGE_KEY, JSON.stringify(map));
    }
    return map[code];
  } catch {
    return "tok_" + Date.now().toString(36);
  }
}

let fbRuntimePromise = null;

async function ensureFirebase() {
  if (!fbRuntimePromise) {
    fbRuntimePromise = (async () => {
      const [fbApp, fbAuth, fbDb] = await Promise.all([
        import("../vendor/firebase/firebase-app.js"),
        import("../vendor/firebase/firebase-auth.js"),
        import("../vendor/firebase/firebase-database.js"),
      ]);
      const cfg = getFirebaseRuntimeConfig();
      const existing = fbApp.getApps();
      const app = existing.length > 0 ? existing[0] : fbApp.initializeApp(cfg);
      const auth = fbAuth.getAuth(app);
      const db = fbDb.getDatabase(app);
      if (cfg.useEmulator) {
        try {
          fbAuth.connectAuthEmulator(auth, cfg.authEmulatorUrl, { disableWarnings: true });
        } catch {
          // Already connected
        }
        try {
          fbDb.connectDatabaseEmulator(db, cfg.databaseEmulatorHost, cfg.databaseEmulatorPort);
        } catch {
          // Already connected
        }
      }
      if (!auth.currentUser) {
        await fbAuth.signInAnonymously(auth);
      }
      return { app, auth, db, fbApp, fbAuth, fbDb };
    })().catch((err) => {
      fbRuntimePromise = null;
      throw err;
    });
  }
  const rt = await fbRuntimePromise;
  if (!rt.auth.currentUser) {
    await rt.fbAuth.signInAnonymously(rt.auth);
  }
  return { ...rt, uid: rt.auth.currentUser.uid };
}

function toArray(val) {
  if (!val) return [];
  if (Array.isArray(val)) return val.filter((x) => x !== undefined && x !== null);
  if (typeof val === "object") {
    return Object.keys(val)
      .sort((a, b) => Number(a) - Number(b))
      .map((k) => val[k])
      .filter((x) => x !== undefined && x !== null);
  }
  return [];
}

/**
 * Reconstructs a local view-state object matching the shape BlindThroneUI expects,
 * built strictly from public state + this player's own private state.
 */
export function buildViewState(pub, priv, mySeatIndex) {
  if (!pub) return null;
  const rawPlayers = toArray(pub.players);
  const myDealt6 = toArray(priv?.dealt6);
  const myHand = toArray(priv?.hand);

  const players = rawPlayers.map((p, idx) => {
    const isMe = idx === mySeatIndex;
    const faceUp = toArray(p.faceUp);
    const faceDownCount = Number(p.faceDownCount || 0);
    const handCount = Number(p.handCount || 0);
    // For other players (and our own faceDown), placeholders hold only the count, never real cards.
    const faceDownPlaceholders = Array.from({ length: faceDownCount }, (_, k) => ({
      id: "HIDDEN_FD_" + idx + "_" + k,
      hidden: true,
    }));
    const hand = isMe
      ? myHand
      : Array.from({ length: handCount }, (_, k) => ({
          id: "HIDDEN_H_" + idx + "_" + k,
          hidden: true,
        }));
    return {
      index: idx,
      name: p.name,
      uid: p.uid || null,
      difficulty: p.difficulty || "medium",
      isHuman: Boolean(p.isHuman),
      botControlled: Boolean(p.botControlled),
      connected: p.connected !== false,
      avatar: p.avatar || null,
      dealt6: isMe ? myDealt6 : [],
      faceDown: faceDownPlaceholders,
      faceUp,
      hand,
      setupDone: Boolean(p.setupDone),
      isOut: Boolean(p.isOut),
    };
  });

  const drawPileCount = Number(pub.drawPileCount || 0);
  const drawPile = Array.from({ length: drawPileCount }, (_, k) => ({ id: "DRAW_" + k, hidden: true }));
  const stats = pub.stats || {};

  return {
    phase: pub.phase || "setup",
    config: {
      ...DEFAULT_CONFIG,
      playHandBeforeNextBlindFlip: pub.config?.playHandBeforeNextBlindFlip !== false,
      mode: pub.config?.mode || "medium",
    },
    dealer: Number(pub.dealer || 0),
    currentPlayer: Number(pub.currentPlayer || 0),
    players,
    drawPile,
    pile: (() => {
      const topPlay = toArray(pub.topPlay);
      const total = Number(pub.pileCount ?? topPlay.length);
      const buried = Math.max(0, total - topPlay.length);
      return [
        ...Array.from({ length: buried }, (_, k) => ({ id: "BURIED_" + k, hidden: true })),
        ...topPlay,
      ];
    })(),
    topPlayCount: Number(pub.topPlayCount || (toArray(pub.topPlay).length || 0)),
    playedHistory: [],
    turnCount: Number(pub.turnCount || 0),
    winner: pub.winner === undefined ? null : pub.winner,
    startedAt: Number(pub.startedAt || Date.now()),
    finishedAt: pub.finishedAt || null,
    lastEvent: pub.lastEvent || null,
    lastBlindFlip: pub.lastBlindFlip || null,
    stats: {
      pickups: toArray(stats.pickups),
      strategicPickups: toArray(stats.strategicPickups),
      forcedPickups: toArray(stats.forcedPickups),
      cardsPickedUp: toArray(stats.cardsPickedUp),
      blindFlipsAttempted: toArray(stats.blindFlipsAttempted),
      blindFlipsSucceeded: toArray(stats.blindFlipsSucceeded),
      jokersPlayed: toArray(stats.jokersPlayed),
      setsSplit: toArray(stats.setsSplit),
      hoardingMoments: toArray(stats.hoardingMoments),
      keyOutplays: toArray(stats.keyOutplays),
    },
  };
}


/**
 * Build 3 Version 1 fix2: the HOST gives every seat at an online table its own
 * portrait, humans and bots alike. A seat that already has a portrait keeps it
 * (so a rejoining player or a bot taking over a dropped seat keeps that seat's
 * portrait). A seat without one first tries the portrait whose matched name pool
 * contains the player's name, then takes any portrait no other seat uses.
 */
export function assignOnlineSeatPortraits(seats) {
  const valid = (a) => Number.isInteger(a) && a >= 1 && a <= 12;
  const used = new Set();
  for (const s of seats) {
    if (valid(s.avatar) && !used.has(s.avatar)) used.add(s.avatar);
    else s.avatar = null;
  }
  const portraitForName = (name) => {
    const key = String(name || "").trim().toLowerCase();
    if (!key) return null;
    for (const [id, pool] of Object.entries(PORTRAIT_NAME_POOLS)) {
      if (pool.some((n) => n.toLowerCase() === key)) return Number(id);
    }
    return null;
  };
  for (const s of seats) {
    if (s.avatar) continue;
    const pref = portraitForName(s.name);
    if (pref && !used.has(pref)) {
      s.avatar = pref;
      used.add(pref);
    }
  }
  const free = pickBotPortraits(12).filter((id) => !used.has(id));
  for (const s of seats) {
    if (s.avatar) continue;
    const id = free.shift();
    s.avatar = id;
    used.add(id);
  }
  return seats.map((s) => s.avatar);
}

export class OnlineController {
  constructor(callbacks = {}) {
    this.cb = callbacks;
    this.rt = null;
    this.role = null; // "host" | "client"
    this.code = null;
    this.uid = null;
    this.seatIndex = 0;
    this.difficulty = "medium";
    this.playHandBeforeNextBlindFlip = true;
    /* INTERNAL_ONLY_START */
    this.enableHostBotLearning = true;
    /* INTERNAL_ONLY_END */

    // Host-only authoritative state
    this.seats = [];
    this.state = null;
    this.blindFlipSeq = 0;
    this.errorSeq = 0;
    this.processedIntents = new Set();
    this.dropTimers = new Map();
    this.botTimer = null;
    this.hostClosing = false;
    this.finishHandled = false;

    // Client-side synced state
    this.publicSnap = null;
    this.privateSnap = null;
    this.lastShownBlindSeq = 0;
    this.lastShownErrorSeq = 0;
    this.unsubs = [];
    this.active = false;
  }

  async sweepIdleTables(rt) {
    try {
      const { db, fbDb } = rt;
      const snap = await fbDb.get(fbDb.ref(db, "tableIndex"));
      const val = snap.val();
      if (!val || typeof val !== "object") return;
      const now = Date.now();
      const tasks = [];
      for (const [code, info] of Object.entries(val)) {
        const updatedAt = Number(info?.updatedAt || 0);
        if (updatedAt > 0 && now - updatedAt > IDLE_SWEEP_MS) {
          tasks.push(fbDb.remove(fbDb.ref(db, "tables/" + code)).catch(() => {}));
          tasks.push(fbDb.remove(fbDb.ref(db, "tableIndex/" + code)).catch(() => {}));
        }
      }
      if (tasks.length) await Promise.all(tasks);
    } catch {
      // Best-effort sweep
    }
  }

  async hostTable({ playerName, difficulty = "medium", playHandBeforeNextBlindFlip = true, allowExtra = true }) {
    const check = validateName(playerName);
    if (!check.ok) throw new Error(check.reason);

    await this.leave({ silent: true });
    const rt = await ensureFirebase();
    this.rt = rt;
    this.uid = rt.uid;
    this.role = "host";
    this.seatIndex = 0;
    this.difficulty = ["easy", "medium", "hard"].includes(difficulty) ? difficulty : "medium";
    this.playHandBeforeNextBlindFlip = Boolean(playHandBeforeNextBlindFlip);
    /* INTERNAL_ONLY_START */
    this.enableHostBotLearning = Boolean(allowExtra);
    /* INTERNAL_ONLY_END */
    this.hostClosing = false;
    this.finishHandled = false;
    this.processedIntents.clear();
    this.blindFlipSeq = 0;
    this.errorSeq = 0;
    this.state = null;

    await this.sweepIdleTables(rt);

    const { db, fbDb } = rt;
    let code = null;
    for (let tries = 0; tries < 12; tries++) {
      const candidate = generateTableCode();
      const existing = await fbDb.get(fbDb.ref(db, "tables/" + candidate + "/meta"));
      if (!existing.exists()) {
        code = candidate;
        break;
      }
    }
    if (!code) throw new Error("Could not allocate a table code. Please try again.");
    this.code = code;
    this.active = true;

    const now = Date.now();
    this.seats = [
      {
        seatIndex: 0,
        uid: this.uid,
        name: check.name,
        rejoinToken: getOrCreateRejoinToken(code),
        isHuman: true,
        connected: true,
        botControlled: false,
        disconnectedAt: null,
        difficulty: "human",
        avatar: null,
      },
      { seatIndex: 1, uid: null, name: null, rejoinToken: null, isHuman: false, connected: false, botControlled: false, disconnectedAt: null, difficulty: this.difficulty, avatar: null },
      { seatIndex: 2, uid: null, name: null, rejoinToken: null, isHuman: false, connected: false, botControlled: false, disconnectedAt: null, difficulty: this.difficulty, avatar: null },
      { seatIndex: 3, uid: null, name: null, rejoinToken: null, isHuman: false, connected: false, botControlled: false, disconnectedAt: null, difficulty: this.difficulty, avatar: null },
    ];

    const tableRef = fbDb.ref(db, "tables/" + code);
    const indexRef = fbDb.ref(db, "tableIndex/" + code);

    // Write meta & index first so RTDB security rules recognize hostUid before registering onDisconnect.
    await fbDb.set(fbDb.ref(db, "tables/" + code + "/meta"), {
      hostUid: this.uid,
      status: "lobby",
      difficulty: this.difficulty,
      createdAt: now,
      updatedAt: now,
    });
    await fbDb.set(fbDb.ref(db, "tables/" + code + "/seats"), this.publicSeats());
    await fbDb.set(fbDb.ref(db, "tables/" + code + "/presence/" + this.uid), {
      online: true,
      lastSeen: fbDb.serverTimestamp(),
    });
    await fbDb.set(indexRef, { hostUid: this.uid, updatedAt: now });

    // Register onDisconnect cleanup so if the host drops, the table is removed and all clients end cleanly.
    await fbDb.onDisconnect(tableRef).remove();
    await fbDb.onDisconnect(indexRef).remove();

    this.bindHostListeners();
    this.cb.onLobbyUpdate?.({
      code: this.code,
      role: "host",
      difficulty: this.difficulty,
      seats: this.publicSeats(),
    });
    return { code: this.code, seatIndex: 0 };
  }

  publicSeats() {
    return this.seats.map((s) => ({
      seatIndex: s.seatIndex,
      uid: s.uid || null,
      name: s.name || null,
      isHuman: Boolean(s.isHuman),
      connected: Boolean(s.connected),
      botControlled: Boolean(s.botControlled),
      difficulty: s.difficulty || this.difficulty,
      avatar: s.avatar || null,
    }));
  }

  bindHostListeners() {
    const { db, fbDb } = this.rt;
    const code = this.code;

    // 1. Join & Rejoin requests
    const joinRef = fbDb.ref(db, "tables/" + code + "/joinRequests");
    const unsubJoin = fbDb.onValue(joinRef, (snap) => {
      if (!this.active || this.hostClosing) return;
      const val = snap.val();
      if (!val || typeof val !== "object") return;
      for (const [reqUid, req] of Object.entries(val)) {
        if (!req || req.rejectedReason) continue;
        this.handleHostJoinRequest(reqUid, req);
      }
    });
    this.unsubs.push(unsubJoin);

    // 2. Presence tracking for 30s drop -> bot takeover
    const presRef = fbDb.ref(db, "tables/" + code + "/presence");
    const unsubPres = fbDb.onValue(presRef, (snap) => {
      if (!this.active || this.hostClosing) return;
      const val = snap.val() || {};
      this.handleHostPresenceUpdate(val);
    });
    this.unsubs.push(unsubPres);

    // 3. Move & Setup intents from non-host clients
    const intentsRef = fbDb.ref(db, "tables/" + code + "/intents");
    const unsubIntents = fbDb.onValue(intentsRef, (snap) => {
      if (!this.active || this.hostClosing) return;
      const val = snap.val();
      if (!val || typeof val !== "object") return;
      for (const [clientUid, intent] of Object.entries(val)) {
        if (!intent || !intent.id) continue;
        this.handleHostIntent(clientUid, intent);
      }
    });
    this.unsubs.push(unsubIntents);
  }

  async handleHostJoinRequest(reqUid, req) {
    const { db, fbDb } = this.rt;
    const code = this.code;
    const reqRef = fbDb.ref(db, "tables/" + code + "/joinRequests/" + reqUid);

    const check = validateName(req.name || "");
    if (!check.ok) {
      await fbDb.set(reqRef, { rejectedReason: check.reason }).catch(() => {});
      return;
    }

    // Check if this uid already owns a seat
    let seat = this.seats.find((s) => s.isHuman && s.uid === reqUid);

    // If match has started, only allow rejoining a disconnected or bot-controlled human seat
    if (!seat && this.state) {
      seat = this.seats.find(
        (s) =>
          s.isHuman &&
          s.seatIndex !== 0 &&
          (!s.connected || s.botControlled) &&
          ((req.rejoinToken && s.rejoinToken === req.rejoinToken) ||
            (s.name && s.name.toLowerCase() === check.name.toLowerCase()))
      );
      if (!seat) {
        await fbDb.set(reqRef, { rejectedReason: "Match already in progress." }).catch(() => {});
        return;
      }
      const oldUid = seat.uid;
      seat.uid = reqUid;
      seat.connected = true;
      seat.botControlled = false;
      seat.disconnectedAt = null;
      if (req.rejoinToken) seat.rejoinToken = req.rejoinToken;
      this.clearDropTimer(seat.seatIndex);

      if (oldUid && oldUid !== reqUid) {
        await fbDb.remove(fbDb.ref(db, "tables/" + code + "/private/" + oldUid)).catch(() => {});
      }
      await fbDb.set(fbDb.ref(db, "tables/" + code + "/seats"), this.publicSeats());
      await fbDb.remove(reqRef).catch(() => {});
      await this.publishState();
      return;
    }

    // Lobby join
    if (!seat) {
      seat = this.seats.find((s) => !s.isHuman);
      if (!seat) {
        await fbDb.set(reqRef, { rejectedReason: "Table is full (4/4 players)." }).catch(() => {});
        return;
      }
      // Avoid duplicate names in the same lobby
      const dup = this.seats.some((s) => s.isHuman && s.name && s.name.toLowerCase() === check.name.toLowerCase());
      const finalName = dup ? check.name.slice(0, 14) + " " + (seat.seatIndex + 1) : check.name;
      seat.uid = reqUid;
      seat.name = finalName;
      seat.rejoinToken = req.rejoinToken || null;
      seat.isHuman = true;
      seat.connected = true;
      seat.botControlled = false;
      seat.disconnectedAt = null;
      seat.difficulty = "human";
    } else {
      seat.connected = true;
      seat.botControlled = false;
      seat.disconnectedAt = null;
    }

    await fbDb.set(fbDb.ref(db, "tables/" + code + "/seats"), this.publicSeats());
    await fbDb.remove(reqRef).catch(() => {});
    this.cb.onLobbyUpdate?.({
      code: this.code,
      role: "host",
      difficulty: this.difficulty,
      seats: this.publicSeats(),
    });
  }

  clearDropTimer(seatIndex) {
    const t = this.dropTimers.get(seatIndex);
    if (t) {
      clearTimeout(t);
      this.dropTimers.delete(seatIndex);
    }
  }

  handleHostPresenceUpdate(presMap) {
    let changed = false;
    for (const seat of this.seats) {
      if (!seat.isHuman || seat.seatIndex === 0 || !seat.uid) continue;
      const p = presMap[seat.uid];
      const isOnline = p ? p.online === true : seat.connected;

      if (!isOnline && seat.connected) {
        seat.connected = false;
        seat.disconnectedAt = Date.now();
        changed = true;
        if (!this.state) {
          // In lobby: remove seat or keep disconnected? Keep visible as disconnected until Start.
        } else if (!this.dropTimers.has(seat.seatIndex)) {
          const idx = seat.seatIndex;
          const timer = setTimeout(() => {
            this.dropTimers.delete(idx);
            this.activateBotTakeover(idx);
          }, DROP_TAKEOVER_MS);
          this.dropTimers.set(idx, timer);
        }
      } else if (isOnline && (!seat.connected || seat.botControlled)) {
        seat.connected = true;
        seat.botControlled = false;
        seat.disconnectedAt = null;
        this.clearDropTimer(seat.seatIndex);
        changed = true;
      }
    }
    if (changed) {
      const { db, fbDb } = this.rt;
      fbDb.set(fbDb.ref(db, "tables/" + this.code + "/seats"), this.publicSeats()).catch(() => {});
      if (this.state) {
        this.publishState().catch(() => {});
      } else {
        this.cb.onLobbyUpdate?.({
          code: this.code,
          role: "host",
          difficulty: this.difficulty,
          seats: this.publicSeats(),
        });
      }
    }
  }

  async activateBotTakeover(seatIndex) {
    if (!this.active || this.hostClosing || !this.state) return;
    const seat = this.seats[seatIndex];
    if (!seat || seat.connected) return;
    seat.botControlled = true;
    const { db, fbDb } = this.rt;
    await fbDb.set(fbDb.ref(db, "tables/" + this.code + "/seats"), this.publicSeats()).catch(() => {});

    // If still in setup and this player hasn't finished setup, bot picks their setup.
    if (this.state.phase === "setup" && !this.state.players[seatIndex].setupDone) {
      const fdIds = chooseBotSetup(this.state.players[seatIndex].dealt6, this.difficulty);
      submitSetup(this.state, seatIndex, fdIds);
    }

    await this.publishState();
    this.scheduleHostBotTurnIfNeeded();
  }

  async startMatch() {
    if (this.role !== "host" || !this.active || this.state) return;
    const { db, fbDb } = this.rt;

    // Empty seats (or disconnected lobby seats) become bots at the host's chosen difficulty.
    const humanCount = this.seats.filter((s) => s.isHuman).length;
    const humanNames = this.seats.filter((s) => s.isHuman).map((s) => s.name);
    // Host assigns one distinct portrait to every seat (humans and bots).
    assignOnlineSeatPortraits(this.seats);
    const botSeats = this.seats.filter((s) => !s.isHuman);
    const botNames = pickBotNamesForPortraits(botSeats.map((s) => s.avatar), humanNames[0] || "Player");

    let bIdx = 0;
    for (const s of this.seats) {
      if (!s.isHuman) {
        let name = botNames[bIdx] || "Bot " + (s.seatIndex + 1);
        while (humanNames.some((hn) => hn.toLowerCase() === name.toLowerCase())) {
          name = name + " II";
        }
        s.name = name;
        s.difficulty = this.difficulty;
        bIdx += 1;
      } else {
        s.difficulty = "human";
      }
    }

    const config = {
      ...DEFAULT_CONFIG,
      playHandBeforeNextBlindFlip: this.playHandBeforeNextBlindFlip,
      mode: this.difficulty,
      hardLadder: false,
      /* INTERNAL_ONLY_START */
      testBuildFeatures: {
        ...DEFAULT_CONFIG.testBuildFeatures,
        adaptiveLearning: Boolean(ADAPTIVE_LEARNING && this.enableHostBotLearning),
      },
      /* INTERNAL_ONLY_END */
    };

    this.state = createGame({
      playerNames: this.seats.map((s) => s.name),
      difficulties: this.seats.map((s) => (s.isHuman ? "human" : this.difficulty)),
      avatars: this.seats.map((s) => s.avatar),
      config,
    });

    // Bots immediately complete setup (Rule 2)
    for (let i = 0; i < 4; i++) {
      if (!this.seats[i].isHuman) {
        const fdIds = chooseBotSetup(this.state.players[i].dealt6, this.difficulty);
        submitSetup(this.state, i, fdIds);
      }
    }

    await fbDb.set(fbDb.ref(db, "tables/" + this.code + "/seats"), this.publicSeats());
    await fbDb.update(fbDb.ref(db, "tables/" + this.code + "/meta"), {
      status: this.state.phase,
      humanCount,
      updatedAt: Date.now(),
    });
    await this.publishState();
    this.scheduleHostBotTurnIfNeeded();
  }

  async handleHostIntent(clientUid, intent) {
    if (!this.state || !this.active || this.hostClosing) return;
    const dedupKey = clientUid + ":" + intent.id;
    if (this.processedIntents.has(dedupKey)) return;
    this.processedIntents.add(dedupKey);

    const { db, fbDb } = this.rt;
    const seat = this.seats.find((s) => s.isHuman && s.uid === clientUid);
    // Clear the intent node promptly
    await fbDb.remove(fbDb.ref(db, "tables/" + this.code + "/intents/" + clientUid)).catch(() => {});
    if (!seat) return;

    await this.applySeatCommand(seat.seatIndex, intent.kind, intent.payload, clientUid);
  }

  async applySeatCommand(seatIndex, kind, payload, targetUid = null) {
    if (!this.state || !this.active) return false;
    try {
      if (kind === "setup") {
        submitSetup(this.state, seatIndex, payload?.faceDownIds || []);
      } else if (kind === "action") {
        if (this.state.currentPlayer !== seatIndex) {
          throw new Error("It is not your turn.");
        }
        applyAction(this.state, seatIndex, payload);
        if (this.state.lastBlindFlip) {
          this.blindFlipSeq += 1;
        }
      } else {
        return false;
      }
    } catch (err) {
      const msg = formatPlayerError(err);
      if (targetUid && targetUid !== this.uid) {
        this.errorSeq += 1;
        const { db, fbDb } = this.rt;
        await fbDb.update(fbDb.ref(db, "tables/" + this.code + "/private/" + targetUid), {
          lastError: { seq: this.errorSeq, message: msg },
        }).catch(() => {});
      } else {
        this.cb.onActionError?.(msg);
      }
      return false;
    }

    await this.publishState();

    if (this.state.phase === "finished") {
      this.handleHostMatchFinished();
    } else {
      this.scheduleHostBotTurnIfNeeded();
    }
    return true;
  }

  scheduleHostBotTurnIfNeeded() {
    if (this.role !== "host" || !this.active || !this.state || this.state.phase !== "playing") return;
    const curr = this.state.currentPlayer;
    const seat = this.seats[curr];
    const isBotTurn = !seat.isHuman || seat.botControlled;
    if (!isBotTurn) return;

    clearTimeout(this.botTimer);
    const delay = this.state.lastBlindFlip ? 1900 : 620;
    this.botTimer = setTimeout(async () => {
      if (!this.active || this.hostClosing || !this.state || this.state.phase !== "playing") return;
      if (this.state.currentPlayer !== curr) return;
      const curSeat = this.seats[curr];
      if (curSeat.isHuman && !curSeat.botControlled) return;

      const diff = curSeat.isHuman ? this.difficulty : curSeat.difficulty;
      const view = buildBotView(this.state, curr);
      const seatLoopGuard = getSeatLoopGuard(this.state, curr);
      let botOpts = { ladderTier: 0, seatLoopGuard };
      /* INTERNAL_ONLY_START */
      const learningActive = Boolean(ADAPTIVE_LEARNING && !curSeat.isHuman && view?.config?.testBuildFeatures?.adaptiveLearning);
      const myWeights = learningActive ? deepFreeze(loadBotWeights(diff, curr)) : null;
      botOpts = { ladderTier: 0, seatLoopGuard, weights: myWeights };
      /* INTERNAL_ONLY_END */
      const { action, choices } = chooseBotActionGuardedFromView(view, diff, botOpts);
      /* INTERNAL_ONLY_START */
      if (learningActive && Array.isArray(choices)) {
        for (const c of choices) recordBotChoice(this.state, curr, c.key, c.taken);
      }
      if (ADAPTIVE_LEARNING && !curSeat.isHuman && this.state && !this.state._skipMoveLog) {
        recordBotMoveLog(this.state, view, diff, 0, botLegalPlays(view), action);
      }
      /* INTERNAL_ONLY_END */
      try {
        applyAction(this.state, curr, action);
        if (this.state.lastBlindFlip) {
          this.blindFlipSeq += 1;
        }
      } catch {
        return;
      }
      await this.publishState();
      if (this.state.phase === "finished") {
        this.handleHostMatchFinished();
      } else {
        this.scheduleHostBotTurnIfNeeded();
      }
    }, delay);
  }

  handleHostMatchFinished() {
    if (this.finishHandled || !this.state) return;
    this.finishHandled = true;
    /* INTERNAL_ONLY_START */
    if (ADAPTIVE_LEARNING && this.enableHostBotLearning) {
      // updateBotLearningAfterMatch skips every seat where p.isHuman === true,
      // so only the bots' own seats learn on the host device.
      updateBotLearningAfterMatch(this.state);
      recordAnonymousMatchStats(this.state, 0);
    }
    /* INTERNAL_ONLY_END */
  }

  async publishState() {
    if (this.role !== "host" || !this.state || !this.active) return;
    const { db, fbDb } = this.rt;
    const st = this.state;
    const now = Date.now();
    const code = this.code;

    const pub = {
      phase: st.phase,
      dealer: st.dealer,
      currentPlayer: st.currentPlayer,
      turnCount: st.turnCount,
      winner: st.winner,
      startedAt: st.startedAt,
      finishedAt: st.finishedAt,
      drawPileCount: st.drawPile.length,
      pileCount: st.pile.length,
      topPlayCount: Number(st.topPlayCount || (st.pile.length ? 1 : 0)),
      topPlay: st.pile.length ? st.pile.slice(-Math.max(1, Math.min(st.pile.length, Number(st.topPlayCount) || 1))) : [],
      lastEvent: st.lastEvent || null,
      lastBlindFlip: st.lastBlindFlip ? { ...st.lastBlindFlip, seq: this.blindFlipSeq } : null,
      config: {
        playHandBeforeNextBlindFlip: st.config.playHandBeforeNextBlindFlip,
        mode: st.config.mode || this.difficulty,
      },
      players: st.players.map((p, i) => ({
        index: i,
        name: p.name,
        uid: this.seats[i]?.uid || null,
        isHuman: p.isHuman,
        difficulty: p.difficulty,
        avatar: p.avatar || null,
        setupDone: p.setupDone,
        isOut: p.isOut,
        botControlled: Boolean(this.seats[i]?.botControlled),
        connected: this.seats[i]?.isHuman ? Boolean(this.seats[i]?.connected) : true,
        handCount: p.hand.length,
        faceDownCount: p.faceDown.length,
        faceUp: p.faceUp,
      })),
      stats: st.stats,
    };

    const hostOnly = {
      drawPile: st.drawPile,
      pile: st.pile,
      faceDownBySeat: st.players.map((p) => p.faceDown),
      updatedAt: now,
    };

    const writes = [
      fbDb.set(fbDb.ref(db, "tables/" + code + "/hostOnly"), hostOnly),
      fbDb.set(fbDb.ref(db, "tables/" + code + "/public"), pub),
      fbDb.update(fbDb.ref(db, "tables/" + code + "/meta"), {
        status: st.phase,
        updatedAt: now,
      }),
      fbDb.update(fbDb.ref(db, "tableIndex/" + code), { updatedAt: now }),
    ];

    for (let i = 0; i < 4; i++) {
      const seat = this.seats[i];
      if (!seat.isHuman || !seat.uid) continue;
      const p = st.players[i];
      const priv = {
        seatIndex: i,
        dealt6: st.phase === "setup" && !p.setupDone ? p.dealt6 : [],
        hand: p.hand,
        faceDownCount: p.faceDown.length,
      };
      writes.push(fbDb.set(fbDb.ref(db, "tables/" + code + "/private/" + seat.uid), priv));
    }

    await Promise.all(writes);

    // Update host's own local UI view
    const hostPlayer = st.players[0];
    this.publicSnap = pub;
    this.privateSnap = {
      seatIndex: 0,
      dealt6: st.phase === "setup" && !hostPlayer.setupDone ? hostPlayer.dealt6 : [],
      hand: hostPlayer.hand,
      faceDownCount: hostPlayer.faceDown.length,
    };
    this.emitStateToUI();
  }

  // ---- CLIENT JOIN ----
  async joinTable({ code: rawCode, playerName }) {
    const code = normalizeTableCode(rawCode);
    if (!code) {
      throw new Error("Enter a valid 4-letter table code (no I, O, L, 0, or 1).");
    }
    const check = validateName(playerName);
    if (!check.ok) throw new Error(check.reason);

    await this.leave({ silent: true });
    const rt = await ensureFirebase();
    this.rt = rt;
    this.uid = rt.uid;
    this.role = "client";
    this.code = code;
    this.lastShownBlindSeq = 0;
    this.lastShownErrorSeq = 0;

    const { db, fbDb } = rt;
    const metaSnap = await fbDb.get(fbDb.ref(db, "tables/" + code + "/meta"));
    if (!metaSnap.exists()) {
      throw new Error("Table " + code + " was not found.");
    }
    const meta = metaSnap.val();
    if (meta.status === "ended" || meta.status === "finished") {
      throw new Error("Table " + code + " has already ended.");
    }

    this.difficulty = meta.difficulty || "medium";
    const rejoinToken = getOrCreateRejoinToken(code);

    const presRef = fbDb.ref(db, "tables/" + code + "/presence/" + this.uid);
    await fbDb.onDisconnect(presRef).set({
      online: false,
      lastSeen: fbDb.serverTimestamp(),
    });
    await fbDb.set(presRef, {
      online: true,
      lastSeen: fbDb.serverTimestamp(),
    });

    const reqRef = fbDb.ref(db, "tables/" + code + "/joinRequests/" + this.uid);
    await fbDb.set(reqRef, {
      name: check.name,
      rejoinToken,
      requestedAt: Date.now(),
    });

    // Wait for host to assign our seat or reject
    const assignedSeat = await new Promise((resolve, reject) => {
      let done = false;
      const timer = setTimeout(() => {
        if (!done) {
          done = true;
          unsubSeats();
          unsubReq();
          reject(new Error("Host did not respond. Check the code and try again."));
        }
      }, 10000);

      const unsubSeats = fbDb.onValue(fbDb.ref(db, "tables/" + code + "/seats"), (snap) => {
        if (done) return;
        const list = toArray(snap.val());
        const mine = list.find((s) => s.uid === this.uid);
        if (mine) {
          done = true;
          clearTimeout(timer);
          unsubSeats();
          unsubReq();
          resolve(Number(mine.seatIndex));
        }
      });

      const unsubReq = fbDb.onValue(reqRef, (snap) => {
        if (done) return;
        const v = snap.val();
        if (v && v.rejectedReason) {
          done = true;
          clearTimeout(timer);
          unsubSeats();
          unsubReq();
          reject(new Error(v.rejectedReason));
        }
      });
    });

    this.seatIndex = assignedSeat;
    this.active = true;
    this.bindClientListeners();
    return { code: this.code, seatIndex: this.seatIndex };
  }

  bindClientListeners() {
    const { db, fbDb } = this.rt;
    const code = this.code;

    // 1. Watch meta for host drop / table end
    const unsubMeta = fbDb.onValue(fbDb.ref(db, "tables/" + code + "/meta"), (snap) => {
      if (!this.active) return;
      const meta = snap.val();
      if (!meta || meta.status === "ended") {
        const reason = meta?.endReason || "Host disconnected — this online table has ended.";
        this.cleanupListeners();
        this.active = false;
        this.cb.onTableEnded?.(reason);
      } else {
        this.difficulty = meta.difficulty || this.difficulty;
      }
    });
    this.unsubs.push(unsubMeta);

    // 2. Watch seats for lobby updates
    const unsubSeats = fbDb.onValue(fbDb.ref(db, "tables/" + code + "/seats"), (snap) => {
      if (!this.active) return;
      const seats = toArray(snap.val());
      if (!this.publicSnap) {
        this.cb.onLobbyUpdate?.({
          code: this.code,
          role: "client",
          difficulty: this.difficulty,
          seats,
        });
      }
    });
    this.unsubs.push(unsubSeats);

    // 3. Watch public game state
    const unsubPub = fbDb.onValue(fbDb.ref(db, "tables/" + code + "/public"), (snap) => {
      if (!this.active) return;
      const pub = snap.val();
      if (!pub) return;
      this.publicSnap = pub;
      this.emitStateToUI();
    });
    this.unsubs.push(unsubPub);

    // 4. Watch own private node ONLY
    const unsubPriv = fbDb.onValue(fbDb.ref(db, "tables/" + code + "/private/" + this.uid), (snap) => {
      if (!this.active) return;
      const priv = snap.val();
      if (!priv) return;
      this.privateSnap = priv;
      if (priv.lastError && priv.lastError.seq > this.lastShownErrorSeq) {
        this.lastShownErrorSeq = priv.lastError.seq;
        this.cb.onActionError?.(priv.lastError.message);
      }
      this.emitStateToUI();
    });
    this.unsubs.push(unsubPriv);
  }

  emitStateToUI() {
    if (!this.publicSnap) return;
    const view = buildViewState(this.publicSnap, this.privateSnap, this.seatIndex);
    let blindBanner = null;
    if (view.lastBlindFlip && view.lastBlindFlip.seq > this.lastShownBlindSeq) {
      this.lastShownBlindSeq = view.lastBlindFlip.seq;
      blindBanner = view.lastBlindFlip;
    }
    this.cb.onStateUpdate?.(view, {
      seatIndex: this.seatIndex,
      role: this.role,
      code: this.code,
      blindBanner,
    });
  }

  async submitPlayerSetup(faceDownIds) {
    if (!this.active) return false;
    if (this.role === "host") {
      return this.applySeatCommand(0, "setup", { faceDownIds }, this.uid);
    }
    const { db, fbDb } = this.rt;
    const id = "s_" + Date.now() + "_" + Math.random().toString(36).slice(2, 7);
    await fbDb.set(fbDb.ref(db, "tables/" + this.code + "/intents/" + this.uid), {
      id,
      kind: "setup",
      payload: { faceDownIds },
      at: Date.now(),
    });
    return true;
  }

  async submitPlayerAction(action) {
    if (!this.active) return false;
    if (this.role === "host") {
      return this.applySeatCommand(0, "action", action, this.uid);
    }
    const { db, fbDb } = this.rt;
    const id = "a_" + Date.now() + "_" + Math.random().toString(36).slice(2, 7);
    await fbDb.set(fbDb.ref(db, "tables/" + this.code + "/intents/" + this.uid), {
      id,
      kind: "action",
      payload: action,
      at: Date.now(),
    });
    return true;
  }

  cleanupListeners() {
    clearTimeout(this.botTimer);
    this.botTimer = null;
    for (const t of this.dropTimers.values()) clearTimeout(t);
    this.dropTimers.clear();
    for (const u of this.unsubs) {
      try { u(); } catch {}
    }
    this.unsubs = [];
  }

  async leave({ silent = false } = {}) {
    const wasActive = this.active;
    const prevRole = this.role;
    const prevCode = this.code;
    const prevUid = this.uid;
    const rt = this.rt;

    this.hostClosing = true;
    this.active = false;
    this.cleanupListeners();

    if (wasActive && rt && prevCode) {
      const { db, fbDb } = rt;
      if (prevRole === "host") {
        // Cleanly end and remove table so clients receive the disconnect/close message
        await fbDb.update(fbDb.ref(db, "tables/" + prevCode + "/meta"), {
          status: "ended",
          endReason: "Host closed the table.",
          updatedAt: Date.now(),
        }).catch(() => {});
        await fbDb.remove(fbDb.ref(db, "tables/" + prevCode)).catch(() => {});
        await fbDb.remove(fbDb.ref(db, "tableIndex/" + prevCode)).catch(() => {});
      } else if (prevUid) {
        await fbDb.set(fbDb.ref(db, "tables/" + prevCode + "/presence/" + prevUid), {
          online: false,
          lastSeen: fbDb.serverTimestamp(),
        }).catch(() => {});
      }
    }

    this.role = null;
    this.code = null;
    this.state = null;
    this.publicSnap = null;
    this.privateSnap = null;
    this.seats = [];
    this.hostClosing = false;
    if (!silent) {
      this.cb.onLeft?.();
    }
  }
}
