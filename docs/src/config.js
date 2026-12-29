import { ADAPTIVE_LEARNING } from "./flavor.js";
// Blind Throne — Build 1 configuration & standing constants
export const BUILD_INFO = Object.freeze({
  appName: "Blind Throne",
  packageId: "com.slimetrail.blindthrone",
  build: 2,
  version: 2,
  versionCode: 11,
  versionName: "2.0.2",
  label: "Build 2 · Version 2",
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

  // Test-build-only features (OFF by default for Play Build 1).
  // No stats or data are ever sent off the device.
  testBuildFeatures: Object.freeze({
    adaptiveLearning: ADAPTIVE_LEARNING,
    hardLadder: false,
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

export function loadLadderState(config = DEFAULT_CONFIG) {
  if (!config?.testBuildFeatures?.hardLadder) {
    return { active: false, winStreak: 0, tier: 0, recentResults: [] };
  }
  try {
    if (typeof localStorage === "undefined") {
      return { active: true, winStreak: 0, tier: 0, recentResults: [] };
    }
    const raw = localStorage.getItem(LADDER_KEY);
    if (!raw) return { active: true, winStreak: 0, tier: 0, recentResults: [] };
    return { active: true, ...JSON.parse(raw) };
  } catch {
    return { active: true, winStreak: 0, tier: 0, recentResults: [] };
  }
}

export function recordLadderOutcome(humanWon, config = DEFAULT_CONFIG) {
  if (!config?.testBuildFeatures?.hardLadder) return null;
  const st = loadLadderState(config);
  st.recentResults = [...(st.recentResults || []), humanWon ? "human" : "bot"].slice(-3);
  if (humanWon) {
    st.winStreak = (st.winStreak || 0) + 1;
    if (st.winStreak >= 3) {
      st.tier = Math.min(3, (st.tier || 0) + 1);
      st.winStreak = 0;
    }
  } else {
    st.winStreak = 0;
  }
  const botWinsInLast3 = st.recentResults.filter((r) => r === "bot").length;
  st.hardIsSet = st.recentResults.length === 3 && botWinsInLast3 >= 2;
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(LADDER_KEY, JSON.stringify(st));
    }
  } catch {
    // Ignore storage errors
  }
  return st;
}
