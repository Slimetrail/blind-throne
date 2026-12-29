import { ADAPTIVE_LEARNING } from "./flavor.js";
// Blind Throne — Build 1 configuration & standing constants
export const BUILD_INFO = Object.freeze({
  appName: "Blind Throne",
  packageId: "com.slimetrail.blindthrone",
  build: 2,
  version: 6,
  versionCode: 15,
  versionName: "2.0.6",
  label: "Build 2 · Version 6",
  credits: "Designed and created by SlimeTrail Productions",
  introPath: "assets/slimetrail-intro-landscape.mp4",
  introShaPrefix: "846f7022",
  // Declared story-intro slot. null means the file is absent; do not probe for it.
  storyIntro: null,
});

export const DEFAULT_CONFIG = Object.freeze({
  // Unconfirmed inference from spec (Door M-111934):
  // After a missed blind card joins the hand, the hand is played out before the next blind flip.
  // Kept configurable per spec.
  playHandBeforeNextBlindFlip: true,

  // Live ladder in both flavors; it applies only to Hard mode.
  hardLadder: true,

  // Single toggle for buried-card working memory (Addendum 2, 2026-12-29):
  // - true (default): each seat tracks a capped sliding window of recent buried cards
  //   (Easy 1, Medium 5, Hard 10); never unlimited history.
  // - false: buried-card memory is 0 for every seat (only 'it got beat' remains).
  rememberBuriedPlays: true,

  // Test-build-only features (OFF by default for Play Build 1).
  // No stats or data are ever sent off the device.
  testBuildFeatures: Object.freeze({
    adaptiveLearning: ADAPTIVE_LEARNING,
    sendStatsToTeam: false,
  }),
});

const STORAGE_KEY = "blind_throne_settings_v1";
const HISTORY_KEY = "blind_throne_history_v1";
const LADDER_KEY = "blind_throne_ladder_v1";

export function loadSettings() {
  const fallback = {
    playerName: "",
    muted: false,
    playHandBeforeNextBlindFlip: DEFAULT_CONFIG.playHandBeforeNextBlindFlip,
    mode: "medium",
    /* INTERNAL_ONLY_START */
    adaptiveLearning: true,
    /* INTERNAL_ONLY_END */
  };
  try {
    if (typeof localStorage === "undefined") return fallback;
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    return {
      playerName: typeof parsed.playerName === "string" ? parsed.playerName : "",
      mode: parsed.mode === "easy" || parsed.mode === "hard" || parsed.mode === "medium" ? parsed.mode : "medium",
      /* INTERNAL_ONLY_START */
      adaptiveLearning: typeof parsed.adaptiveLearning === "boolean" ? parsed.adaptiveLearning : true,
      /* INTERNAL_ONLY_END */
      muted: Boolean(parsed.muted),
      playHandBeforeNextBlindFlip:
        typeof parsed.playHandBeforeNextBlindFlip === "boolean"
          ? parsed.playHandBeforeNextBlindFlip
          : DEFAULT_CONFIG.playHandBeforeNextBlindFlip,
    };
  } catch {
    return fallback;
  }
}

export function saveSettings(partial) {
  try {
    if (typeof localStorage === "undefined") return;
    const current = loadSettings();
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...current, ...partial }));
  } catch {
    // Ignore storage quota errors
  }
}

export function saveMatchSummaryLocal(summary) {
  // Strictly on-device only — nothing is ever sent off the phone.
  try {
    if (typeof localStorage === "undefined") return;
    const raw = localStorage.getItem(HISTORY_KEY);
    const list = raw ? JSON.parse(raw) : [];
    list.unshift({ ...summary, savedAt: new Date().toISOString() });
    localStorage.setItem(HISTORY_KEY, JSON.stringify(list.slice(0, 25)));
  } catch {
    // Ignore storage quota errors
  }
}

export function loadMatchHistoryLocal() {
  try {
    if (typeof localStorage === "undefined") return [];
    const raw = localStorage.getItem(HISTORY_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

const LADDER_TOP_TIER = 3;

function ladderEnabled(config) {
  return Boolean(config && config.hardLadder && config.mode === "hard");
}

function ladderInt(value, max = Infinity) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(max, Math.floor(n)));
}

export function loadLadderState(config = DEFAULT_CONFIG) {
  if (!ladderEnabled(config)) {
    return { active: false, winStreak: 0, tier: 0, recentResults: [] };
  }
  const fresh = { active: true, winStreak: 0, tier: 0, recentResults: [], hardIsSet: false };
  try {
    if (typeof localStorage === "undefined") return fresh;
    const raw = localStorage.getItem(LADDER_KEY);
    if (!raw) return fresh;
    const saved = JSON.parse(raw);
    if (!saved || typeof saved !== "object") return fresh;
    return {
      active: true,
      winStreak: ladderInt(saved.winStreak),
      tier: ladderInt(saved.tier, LADDER_TOP_TIER),
      recentResults: Array.isArray(saved.recentResults) ? saved.recentResults.slice(-3) : [],
      hardIsSet: Boolean(saved.hardIsSet),
    };
  } catch {
    return fresh;
  }
}

export function recordLadderOutcome(humanWon, config = DEFAULT_CONFIG) {
  if (!ladderEnabled(config)) return null;
  const st = loadLadderState(config);
  st.recentResults = [...st.recentResults, humanWon ? "human" : "bot"].slice(-3);
  if (humanWon) {
    st.winStreak += 1;
  } else {
    st.winStreak = 0;
  }
  const botWins = st.recentResults.filter((r) => r === "bot").length;
  // Once set, the tier stays set until Hard moves up after three human wins in a row.
  if (st.recentResults.length === 3 && botWins >= 2) st.hardIsSet = true;
  if (st.winStreak >= 3) {
    if (st.tier < LADDER_TOP_TIER) {
      st.tier += 1;
      st.recentResults = [];
      st.hardIsSet = false;
    }
    st.winStreak = 0;
  }
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(LADDER_KEY, JSON.stringify(st));
    }
  } catch {
    // Ignore storage errors
  }
  return st;
}
