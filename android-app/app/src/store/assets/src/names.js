// Player name validation (PG-rating filter) and random normal bot names.
// Build 1 Version 3: accepts only Latin letters (including accented ones), spaces,
// hyphens and apostrophes. Folds letter swaps, catches spaced-out letters and
// short roots inside joined words, and uses an allowlist so real names pass.
import { shuffleCrypto } from "./rng.js";

// Blocked as a whole token (after folding).
const BLOCKED_EXACT = new Set([
  "ass", "arse", "asses", "azz", "asshole", "asshat", "bastard", "bitch", "bitches", "bitchy",
  "biatch", "biotch", "blowjob", "bollocks", "boner", "boob", "boobs", "bullshit", "butt", "buttplug",
  "clit", "cock", "cocks", "crap", "cum", "cunt", "cunts", "cnt", "damn", "dick", "dicks",
  "dildo", "dipshit", "douche", "douchebag", "dyke", "fag", "faggot", "fags", "fck",
  "feck", "fellatio", "fuck", "fucked", "fucker", "fucking", "fucks", "fuk", "fuq",
  "fack", "fook", "fcuk",
  "goddamn", "handjob", "hell", "hoe", "homo", "horny", "jackass", "jerkoff", "jizz",
  "kike", "knob", "kkk", "lesbo", "lmao", "milf", "mofo", "motherfucker", "nazi",
  "nigga", "nigger", "niggers", "nipple", "nutsack", "orgasm", "penis", "piss",
  "pissed", "porn", "porno", "prick", "pube", "pubes", "pussy", "pussies", "queef",
  "rape", "rapist", "rectum", "retard", "retarded", "rimjob", "scrotum", "semen",
  "sex", "sexy", "shag", "shit", "shits", "shitty", "shyt", "skank", "slut", "sluts",
  "smegma", "spic", "stfu", "suck", "sucks", "testicle", "tit", "tits", "titties",
  "titty", "turd", "twat", "vagina", "vulva", "wank", "wanker", "whore", "whores",
  "wtf", "xxx", "chink", "gook", "wetback", "tranny", "beaner", "coon", "raghead",
  "sandnigger", "towelhead", "kys", "suicide", "kill", "murder", "hitler", "stalin",
  "cocaine", "heroin", "meth", "weed", "bong", "booze", "vodka", "drunk",
]);

// Blocked anywhere inside a joined/squashed name.
const BLOCKED_SUBSTRINGS = [
  "fuck", "fuk", "fck", "fack", "fook", "fcuk", "shit", "shyt", "bitch", "biatch", "biotch",
  "cunt", "nigger", "nigga", "faggot",
  "dick", "cock", "pussy", "whore", "slut", "bastard", "asshole", "penis",
  "vagina", "porn", "rape", "rapist", "nazi", "hitler", "retard", "kike",
  "chink", "wetback", "tranny", "dildo", "blowjob", "handjob", "jizz",
  "orgasm", "motherfuck", "jackass", "douche", "twat", "wanker", "bollocks",
  "scrotum", "testicle", "clit", "boob", "titt", "nipple", "horny", "semen",
];

// Short roots that appear inside many innocent words: blocked at a word edge
// (start or end of a token), e.g. "dumbass", "asshat", "spicboy".
const EDGE_ROOTS = ["ass", "azz", "spic"];

// Real names / innocent words that contain a blocked root.
const ALLOWLIST = [
  "scunthorpe", "dickens", "dickson", "dickinson", "dickerson", "hancock", "cockburn",
  "shitake", "shiitake", "mishit", "grape", "grapes", "grapefruit", "draper",
  "therapist", "peacock", "hitchcock", "cocktail", "shuttlecock", "cocker", "cockatoo",
  "cockpit", "spice", "spicy", "spicer", "penistone", "pennistone",
  "lightwater", "cassandra", "cassie", "cassidy", "assassin", "bass", "classic",
  "sussex", "essex", "arsenal", "dick", "dickie", "glass", "grass", "brass",
  "compass", "embassy", "harassment", "assistant", "passion", "massage", "passage",
  "hassan", "bassett", "tassel", "molasses",
  "mass", "class", "pass", "assume", "jazz",
  "cook", "assisi", "hoar", "bellenden", "cockcroft", "cockayne", "dicksee",
];

const LEET_MAP = {
  "0": "o", "1": "i", "3": "e", "4": "a", "5": "s", "7": "t", "8": "b", "9": "g",
  "@": "a", "$": "s", "!": "i", "+": "t",
};

const LOOKALIKE = {
  "\u0192": "f", // ƒ
  "\u017f": "s", // ſ
  "\u0131": "i", // ı
  "\u0237": "j",
  "\u0251": "a",
  "\u0261": "g",
  "\u1d6b": "u",
  "\u00df": "ss",
  "\u1e9e": "ss",
  "\u00f8": "o", // ø
  "\u00d8": "o",
  "\u0111": "d", // đ
  "\u0110": "d",
  "\u0167": "t", // ŧ
  "\u0166": "t",
  "\u0142": "l", // ł
  "\u0141": "l",
};

function stripAccents(str) {
  let mapped = "";
  for (const ch of str) mapped += LOOKALIKE[ch] || LOOKALIKE[ch.toLowerCase()] || ch;
  return mapped.normalize("NFD").replace(/\p{M}+/gu, "").normalize("NFC");
}

function foldLetters(str) {
  let out = "";
  for (const ch of str) out += LEET_MAP[ch] || ch;
  // Letter swaps: ph -> f, v -> u (fvck), z -> s (azz).
  return out.replace(/ph/g, "f").replace(/v/g, "u").replace(/z/g, "s");
}

function collapseAll(str) {
  return str.replace(/(.)\1+/g, "$1");
}

// Reduce runs of 3+ identical letters to 2. Keeps a doubled letter that a
// blocked word needs (tossser -> tosser) and does not turn Cook into "cok".
function collapseRunsToTwo(str) {
  return str.replace(/(.)\1{2,}/g, "$1$1");
}

const ALLOW_FOLDED = new Set();
for (const w of ALLOWLIST) {
  const plain = stripAccents(w).toLowerCase();
  const f = foldLetters(plain);
  ALLOW_FOLDED.add(plain);
  ALLOW_FOLDED.add(f);
  // Collapsed allowlist spellings are extra matches, but must not whitelist a
  // short blocked root such as "cok" produced by collapsing "cook".
  for (const c of [collapseAll(plain), collapseAll(f)]) {
    if (!BLOCKED_EXACT.has(c) && !["mf","kok","cok","thot","hore","fuc","fucc","sht","phuc","phucc","kunt","bytch","pussi","effing","sob","simp"].includes(c)) ALLOW_FOLDED.add(c);
  }
}
const ALLOW_CONTAINED = [...ALLOW_FOLDED].filter((w) => w.length >= 5).sort((a, b) => b.length - a.length);

function isAllowlisted(word) {
  return ALLOW_FOLDED.has(word) || ALLOW_FOLDED.has(collapseRunsToTwo(word)) || ALLOW_FOLDED.has(collapseAll(word));
}

// Allowlisted words are matched as exact spans. They are never cut out of the
// string, so an allowlisted "grape" cannot hide the "shit" in "grapeshit".
function allowedSpans(text) {
  const spans = [];
  for (const w of ALLOW_CONTAINED) {
    let from = 0;
    while (from <= text.length - w.length) {
      const at = text.indexOf(w, from);
      if (at < 0) break;
      spans.push([at, at + w.length]);
      from = at + 1;
    }
  }
  return spans;
}

function coveredByAllow(spans, start, end) {
  return spans.some(([a, b]) => a <= start && end <= b);
}

function containsBlockedSubstring(text) {
  if (!text) return false;
  if (isAllowlisted(text)) return false;
  const spans = allowedSpans(text);
  for (const bad of BLOCKED_SUBSTRINGS) {
    let from = 0;
    while (from <= text.length - bad.length) {
      const at = text.indexOf(bad, from);
      if (at < 0) break;
      if (!coveredByAllow(spans, at, at + bad.length)) return true;
      from = at + 1;
    }
  }
  return false;
}

// Short variants are blocked only as a whole word or the whole name,
// so they do not catch ordinary names that merely contain those letters.
const STANDALONE_BLOCKED = new Set([
  "mf", "kok", "cok", "thot", "hore", "fuc", "fucc", "sht", "phuc", "phucc",
  "kunt", "bytch", "pussi", "effing", "sob", "simp",
]);

const BLOCKED_SUBSTRINGS_V4 = [
  "arsehole", "ahole", "tosser", "bellend", "knobhead", "butthead", "cassandrahoe",
  "mfer", "skanky", "effyou",
];

function hitsBlocked(forms, tokens) {
  for (const form of forms) {
    const squashed = form.replace(/[^a-z]/g, "");
    if (!squashed) continue;
    const doubled = collapseRunsToTwo(squashed);
    for (const v of new Set([squashed, doubled, collapseAll(squashed)])) {
      if (BLOCKED_EXACT.has(v) && !isAllowlisted(v)) return true;
      if (containsBlockedSubstring(v)) return true;
      for (const bad of BLOCKED_SUBSTRINGS_V4) {
        if (v.includes(bad) && !isAllowlisted(v)) return true;
      }
    }
    // Short roots: match the written form, and a 3+ run reduced to a double.
    // A full collapse is not a reason to block a short root (Cook -> cok).
    for (const v of new Set([squashed, doubled])) {
      if (STANDALONE_BLOCKED.has(v) && !isAllowlisted(v)) return true;
    }
    const collapsed = collapseAll(squashed);
    // Extra variant: a doubled letter on a short blocked root (sobb -> sob, simpp -> simp).
    // Do not use this to block a short root produced by collapsing an innocent word (Cook -> cok).
    if (STANDALONE_BLOCKED.has(collapsed) && collapsed.length >= 3 && !isAllowlisted(squashed) && !isAllowlisted(collapsed)) {
      const root = collapsed;
      if (squashed !== root && collapseAll(squashed) === root) return true;
    }
    if (!isAllowlisted(collapsed)) {
      const spans = allowedSpans(collapsed);
      for (const bad of BLOCKED_SUBSTRINGS) {
        const cb = collapseAll(bad);
        if (cb.length < 4) continue;
        let from = 0;
        while (from <= collapsed.length - cb.length) {
          const at = collapsed.indexOf(cb, from);
          if (at < 0) break;
          if (!coveredByAllow(spans, at, at + cb.length)) return true;
          from = at + 1;
        }
      }
    }
  }
  for (const tok of tokens) {
    for (const t of new Set([tok, collapseRunsToTwo(tok), collapseAll(tok)])) {
      if (!t || isAllowlisted(t)) continue;
      if (BLOCKED_EXACT.has(t)) return true;
      if ((t === tok || t === collapseRunsToTwo(tok)) && STANDALONE_BLOCKED.has(t)) return true;
      for (const root of EDGE_ROOTS) {
        if (t.length > root.length && (t.startsWith(root) || t.endsWith(root))) return true;
      }
    }
  }
  return false;
}

/**
 * Validates a player or bot name against the PG-rating filter.
 * Returns { ok: boolean, name: string, reason?: string }.
 */
export function validateName(raw) {
  if (typeof raw !== "string") {
    return { ok: false, name: "", reason: "Please enter a name." };
  }
  const cleaned = raw.normalize("NFC").trim().replace(/\s+/g, " ");
  const len = [...cleaned].length;
  if (len < 2) {
    return { ok: false, name: cleaned, reason: "Name must be at least 2 characters." };
  }
  const nullKey = collapseRunsToTwo(cleaned.toLowerCase().replace(/[^a-z]/g, ""));
  if (nullKey === "null" || nullKey === "undefined") {
    return { ok: false, name: cleaned, reason: "Please choose a different name." };
  }
  if (len > 16) {
    return { ok: false, name: cleaned, reason: "Name must be 16 characters or fewer." };
  }
  // Latin letters only (including accented Latin), plus spaces, hyphens and apostrophes.
  // Standard Latin alphabet blocks only; fullwidth, superscript and modifier
  // lookalikes cannot be used to disguise a name.
  const latinLetter = (ch) =>
    /\p{Script=Latin}/u.test(ch) &&
    /[\p{Lu}\p{Ll}\p{Lt}]/u.test(ch) &&
    /^[A-Za-z\u00C0-\u024F\u1E00-\u1EFF\u2C60-\u2C7F\uA720-\uA7FF\uAB30-\uAB6F]$/u.test(ch);
  let latinCount = 0;
  let previousLetter = false;
  let allowedChars = true;
  for (const ch of cleaned) {
    if (latinLetter(ch)) { latinCount++; previousLetter = true; }
    else if (previousLetter && /^[\u0300-\u036f]$/.test(ch)) { continue; }
    else if (" -'\u2018\u2019".includes(ch)) { previousLetter = false; }
    else { allowedChars = false; }
  }
  if (!allowedChars || latinCount === 0) {
    return { ok: false, name: cleaned, reason: "Please use Latin letters for your name." };
  }
  if (/[\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/u.test(cleaned)) {
    return { ok: false, name: cleaned, reason: "Please use Latin letters for your name." };
  }

  const base = stripAccents(cleaned).toLowerCase();
  const folded = foldLetters(base);
  // "4" can stand for "a" or "u": also check the u-reading (f4ck -> fuck).
  const foldedU = foldLetters(base.replace(/4/g, "u"));
  const unfolded = (() => { let o = ""; for (const ch of base) o += LEET_MAP[ch] || ch; return o; })();
  // Stroke letters are folded above, and also checked as if dropped, so a
  // stroke that used to disappear (fułk -> fuk) cannot reopen an old block.
  const strokeDropped = (() => { let o = ""; for (const ch of cleaned.toLowerCase()) { if ("øđŧłØĐŦŁ".includes(ch)) continue; o += ch; } return stripAccents(o); })();
  const forms = [...new Set([unfolded, folded, foldedU, strokeDropped, foldLetters(strokeDropped)])];

  const squashedPlain = base.replace(/[^a-z]/g, "");
  const doubledPlain = collapseRunsToTwo(squashedPlain);
  const separated = /[\s'\u2018\u2019-]/.test(cleaned);
  const dickMisspell = new Set(["dikk", "dicc", "dickk", "diiick"]);
  if (dickMisspell.has(squashedPlain) || dickMisspell.has(doubledPlain) || (separated && squashedPlain === "dick")) {
    return { ok: false, name: cleaned, reason: "Please choose a family-friendly name." };
  }
  if (doubledPlain === "effoff" || squashedPlain === "effoff" || doubledPlain === "effing") {
    return { ok: false, name: cleaned, reason: "Please choose a family-friendly name." };
  }
  if (squashedPlain && isAllowlisted(squashedPlain)) {
    return { ok: true, name: cleaned };
  }

  const tokens = [];
  for (const form of forms) {
    for (const tok of form.split(/[^a-z]+/).filter(Boolean)) tokens.push(tok);
    // Whole squashed form counts as a token too ("a s s", "d-u-m-b-a-s-s").
    const sq = form.replace(/[^a-z]/g, "");
    if (sq) tokens.push(sq);
  }

  if (hitsBlocked(forms, tokens)) {
    return { ok: false, name: cleaned, reason: "Please choose a family-friendly name." };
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
 * Picks count distinct random normal bot names using crypto RNG,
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

/**
 * Build 1 Version 8: picks count distinct random opponent portraits (1..12) for the
 * bot seats using crypto RNG, with no duplicates at one table. The opponent art
 * carries no names, so bot names stay random normal names from the PG-filtered pool.
 */
export function pickBotPortraits(count = 3) {
  const ids = Array.from({ length: 12 }, (_, i) => i + 1);
  return shuffleCrypto(ids).slice(0, count);
}


/**
 * Build 1 Version 9: portrait-matched name pools keyed by opponent portrait ID (1..12).
 * Each pool matches the portrait's visual age and presentation (9 names × 12 = 108 names).
 */
export const PORTRAIT_NAME_POOLS = {
  1:  ["Marcus", "Devon", "Miles", "Caleb", "Darius", "Jordan", "Andre", "Malik", "Noah"],
  2:  ["Mei", "Hana", "Claire", "Chloe", "Naomi", "Mina", "Sora", "Grace", "Lina"],
  3:  ["Victor", "Roman", "Mateo", "Julian", "Rafael", "Daniel", "Tomas", "Marco", "David"],
  4:  ["Elena", "Sofia", "Tessa", "Maya", "Carmen", "Lucia", "Rosa", "Nadia", "Isabel"],
  5:  ["Arthur", "Walter", "Henry", "George", "Albert", "Frank", "Edward", "Harold", "Martin"],
  6:  ["Keiko", "Yumi", "Haruko", "Fumiko", "Aiko", "Noriko", "Sachi", "Emi", "Michiko"],
  7:  ["Camille", "Lydia", "Audrey", "Clara", "Hannah", "Amara", "Leila", "Sienna", "Nora"],
  8:  ["Simone", "Esther", "Miriam", "Denise", "Valerie", "Diane", "Renee", "Brenda", "Angela"],
  9:  ["Simon", "Grant", "Graham", "Patrick", "Colin", "Malcolm", "Gordon", "Hugh", "Trevor"],
  10: ["Liam", "Owen", "Lucas", "Eliot", "Nathan", "Kieran", "Oliver", "Sam", "Leo"],
  11: ["Martha", "Evelyn", "Helen", "Ruth", "Irene", "Mabel", "Agnes", "Alma", "Vera"],
  12: ["Fiona", "Maren", "Freya", "Bridget", "Moira", "Erin", "Maeve", "Molly", "Kate"],
};

/**
 * Picks one distinct normal name per portrait ID from that portrait's matched pool,
 * never duplicating a name at the table and never matching excludeName.
 */
export function pickBotNamesForPortraits(portraitIds, excludeName = "") {
  const used = new Set();
  const excl = String(excludeName || "").trim().toLowerCase();
  if (excl) used.add(excl);

  const picked = [];
  for (const id of portraitIds) {
    const pool = PORTRAIT_NAME_POOLS[Number(id)] || BOT_NAMES;
    const shuffled = shuffleCrypto(pool);
    let chosen = null;
    for (const candidate of shuffled) {
      const check = validateName(candidate);
      if (!check.ok) continue;
      const key = check.name.toLowerCase();
      if (used.has(key)) continue;
      chosen = check.name;
      used.add(key);
      break;
    }
    if (!chosen) {
      for (const fallback of shuffleCrypto(BOT_NAMES)) {
        const check = validateName(fallback);
        if (!check.ok) continue;
        const key = check.name.toLowerCase();
        if (used.has(key)) continue;
        chosen = check.name;
        used.add(key);
        break;
      }
    }
    picked.push(chosen || "Player");
  }
  return picked;
}
