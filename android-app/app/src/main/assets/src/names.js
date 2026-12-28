// Player name validation (PG-rating filter) and random normal bot names.
import { shuffleCrypto } from "./rng.js";

// PG-rating blocklist: checked both as exact tokens and (for severe roots) as substrings
// after leetspeak & punctuation normalization.
const BLOCKED_EXACT = new Set([
  "ass", "arse", "asses", "asshole", "asshat", "bastard", "bitch", "bitches", "bitchy",
  "blowjob", "bollocks", "boner", "boob", "boobs", "bullshit", "butt", "buttplug",
  "clit", "cock", "cocks", "crap", "cum", "cunt", "cunts", "damn", "dick", "dicks",
  "dildo", "dipshit", "douche", "douchebag", "dyke", "fag", "faggot", "fags", "fck",
  "feck", "fellatio", "fuck", "fucked", "fucker", "fucking", "fucks", "fuk", "fuq",
  "goddamn", "handjob", "hell", "hoe", "homo", "horny", "jackass", "jerkoff", "jizz",
  "kike", "knob", "kkk", "lesbo", "lmao", "milf", "mofo", "motherfucker", "nazi",
  "nigga", "nigger", "niggers", "nipple", "nutsack", "orgasm", "penis", "piss",
  "pissed", "porn", "porno", "prick", "pube", "pubes", "pussy", "pussies", "queef",
  "rape", "rapist", "rectum", "retard", "retarded", "rimjob", "scrotum", "semen",
  "sex", "sexy", "shag", "shit", "shits", "shitty", "skank", "slut", "sluts",
  "smegma", "spic", "stfu", "suck", "sucks", "testicle", "tit", "tits", "titties",
  "titty", "turd", "twat", "vagina", "vulva", "wank", "wanker", "whore", "whores",
  "wtf", "xxx", "chink", "gook", "wetback", "tranny", "beaner", "coon", "raghead",
  "sandnigger", "towelhead", "kys", "suicide", "kill", "murder", "hitler", "stalin",
  "cocaine", "heroin", "meth", "weed", "bong", "booze", "vodka", "drunk"
]);

const BLOCKED_SUBSTRINGS = [
  "fuck", "fuk", "fck", "shit", "bitch", "cunt", "nigger", "nigga", "faggot",
  "dick", "cock", "pussy", "whore", "slut", "bastard", "asshole", "penis",
  "vagina", "porn", "rape", "rapist", "nazi", "hitler", "retard", "kike",
  "chink", "spic", "wetback", "tranny", "dildo", "blowjob", "handjob", "jizz",
  "orgasm", "motherfuck", "jackass", "douche", "twat", "wanker", "bollocks",
  "scrotum", "testicle", "clit", "boob", "titt", "nipple", "horny", "semen"
];

const LEET_MAP = {
  "0": "o",
  "1": "i",
  "3": "e",
  "4": "a",
  "5": "s",
  "7": "t",
  "8": "b",
  "@": "a",
  "$": "s",
  "!": "i",
  "+": "t",
};

function normalizeForFilter(str) {
  let out = "";
  for (const ch of str.toLowerCase()) {
    out += LEET_MAP[ch] || ch;
  }
  return out;
}

function collapseRepeats(str) {
  return str.replace(/(.)\1{2,}/g, "$1$1");
}

/**
 * Validates a player or bot name against the PG-rating filter.
 * Returns { ok: boolean, name: string, reason?: string }.
 */
export function validateName(raw) {
  if (typeof raw !== "string") {
    return { ok: false, name: "", reason: "Please enter a name." };
  }
  const cleaned = raw.trim().replace(/\s+/g, " ");
  if (cleaned.length < 2) {
    return { ok: false, name: cleaned, reason: "Name must be at least 2 characters." };
  }
  if (cleaned.length > 16) {
    return { ok: false, name: cleaned, reason: "Name must be 16 characters or fewer." };
  }
  if (!/^[A-Za-z0-9 '\-_]+$/.test(cleaned)) {
    return { ok: false, name: cleaned, reason: "Use letters, numbers, spaces, - or '." };
  }

  const norm = normalizeForFilter(cleaned);
  const tokens = norm.split(/[^a-z]+/).filter(Boolean);
  for (const tok of tokens) {
    const collapsed = collapseRepeats(tok);
    const single = tok.replace(/(.)\1+/g, "$1");
    if (BLOCKED_EXACT.has(tok) || BLOCKED_EXACT.has(collapsed) || BLOCKED_EXACT.has(single)) {
      return { ok: false, name: cleaned, reason: "Please choose a family-friendly name." };
    }
  }

  const squashed = norm.replace(/[^a-z]/g, "");
  const squashedCollapsed = collapseRepeats(squashed);
  for (const bad of BLOCKED_SUBSTRINGS) {
    if (squashed.includes(bad) || squashedCollapsed.includes(bad)) {
      return { ok: false, name: cleaned, reason: "Please choose a family-friendly name." };
    }
  }

  return { ok: true, name: cleaned };
}

export const BOT_NAME_POOL = Object.freeze([
  "Maya", "Liam", "Elena", "Marcus", "Priya", "Owen",
  "Nadia", "Caleb", "Tessa", "Julian", "Hannah", "Mateo",
  "Claire", "Devon", "Sofia", "Lucas", "Iris", "Nathan",
  "Chloe", "Victor", "Amara", "Gavin", "Leila", "Grant",
  "Naomi", "Simon", "Audrey", "Miles", "Freya", "Roman",
  "Sienna", "Arthur", "Zara", "Trevor", "Lydia", "Corbin",
  "Maren", "Eliot", "Camille", "Wesley", "Nina", "Kieran",
]);

export const BOT_AVATAR_STYLES = Object.freeze([
  { id: "velvet", hair: "#2b1d14", skin: "#e0b394", coat: "#5a2328", accent: "#d4af37", hat: "none" },
  { id: "slate", hair: "#1e222b", skin: "#8d583b", coat: "#23394d", accent: "#9fb8cc", hat: "beret" },
  { id: "emerald", hair: "#5a3118", skin: "#f0c8a8", coat: "#1e4738", accent: "#c9a44b", hat: "none" },
  { id: "plum", hair: "#171418", skin: "#c98f6b", coat: "#3f274a", accent: "#dfb872", hat: "fedora" },
  { id: "amber", hair: "#7c4b27", skin: "#e8be9e", coat: "#5a3d1e", accent: "#e2c37a", hat: "none" },
  { id: "crimson", hair: "#3d241c", skin: "#a96f4c", coat: "#4d1f26", accent: "#d6b06b", hat: "none" },
]);

/**
 * Picks `count` distinct random normal bot names using crypto RNG,
 * all screened by validateName and distinct from excludeName.
 */
export function pickBotNames(count = 3, excludeName = "") {
  const excl = (excludeName || "").trim().toLowerCase();
  const shuffled = shuffleCrypto(BOT_NAME_POOL);
  const picked = [];
  for (const candidate of shuffled) {
    if (candidate.toLowerCase() === excl) continue;
    const check = validateName(candidate);
    if (!check.ok) continue;
    picked.push(check.name);
    if (picked.length === count) break;
  }
  return picked;
}

export function pickBotAvatars(count = 3) {
  return shuffleCrypto(BOT_AVATAR_STYLES).slice(0, count);
}
