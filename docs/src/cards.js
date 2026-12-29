let cardSvgSerial = 0;
function nextSvgId(prefix) {
  cardSvgSerial += 1;
  return prefix + "-" + cardSvgSerial;
}

// 54-card deck (52 standard + 2 wild Jokers named "High" and "Low") & SVG card art.

export const SUITS = Object.freeze(["S", "H", "D", "C"]);
export const SUIT_SYMBOLS = Object.freeze({
  S: "♠",
  H: "♥",
  D: "♦",
  C: "♣",
});
export const SUIT_NAMES = Object.freeze({
  S: "Spades",
  H: "Hearts",
  D: "Diamonds",
  C: "Clubs",
});

export const RANK_JOKER = 15;
export const RANK_ACE = 14;
export const RANK_KING = 13;

export function rankLabel(rank) {
  if (rank === 15) return "JKR";
  if (rank === 14) return "A";
  if (rank === 13) return "K";
  if (rank === 12) return "Q";
  if (rank === 11) return "J";
  return String(rank);
}

export function cardShortName(card) {
  if (!card) return "—";
  if (card.isJoker) return `${card.jokerName} Joker`;
  return `${rankLabel(card.rank)}${SUIT_SYMBOLS[card.suit]}`;
}

export function isRedSuit(suit) {
  return suit === "H" || suit === "D";
}

/**
 * Creates a fresh unshuffled 54-card deck:
 * 52 standard cards (ranks 2..14 across 4 suits) + 2 wild Jokers ("High" and "Low").
 */
export function createDeck() {
  const deck = [];
  for (const suit of SUITS) {
    for (let rank = 2; rank <= 14; rank++) {
      deck.push({
        id: `${rankLabel(rank)}${suit}`,
        rank,
        suit,
        isJoker: false,
      });
    }
  }
  deck.push({
    id: "JOKER_HIGH",
    rank: RANK_JOKER,
    suit: null,
    isJoker: true,
    jokerName: "High",
    jokerVariant: "high",
  });
  deck.push({
    id: "JOKER_LOW",
    rank: RANK_JOKER,
    suit: null,
    isJoker: true,
    jokerName: "Low",
    jokerVariant: "low",
  });
  return deck;
}

// Build 1 Version 8: approved Higgsfield art (lossless WebP, decoded pixels identical
// to the sealed PNG sources). Only the placeholder visuals are swapped; the card
// containers, their almost-3D drop shadows and the layout are unchanged.
export const ART_DIR = "assets/art";

function escAttr(s) {
  return String(s).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
}

function cardImg(src, label, extraClass = "") {
  return '<img class="card-svg card-art' + extraClass + '" src="' + src + '" alt="' + escAttr(label) + '" draggable="false" decoding="sync" />';
}

/** Approved card face art for a card (standard face, or the High / Low joker art). */
export function renderCardFaceSVG(card) {
  if (!card) return renderCardBackSVG();
  if (card.isJoker) {
    const isHigh = card.jokerVariant === "high";
    const title = isHigh ? "HIGH" : "LOW";
    return cardImg(ART_DIR + "/joker-" + (isHigh ? "high" : "low") + ".webp", title + " Joker (Wild)", " card-art-joker");
  }
  const label = rankLabel(card.rank);
  return cardImg(ART_DIR + "/cards/" + label + card.suit + ".webp", label + " of " + SUIT_NAMES[card.suit]);
}

export function renderCardBackSVG() {
  return cardImg(ART_DIR + "/card-back.webp", "Face-down card", " card-art-back");
}

export const OPPONENT_PORTRAIT_COUNT = 12;

/** Approved opponent portrait (transparent background; CSS puts an opaque backdrop behind it). */
export function renderOpponentPortrait(portrait, name, isActive) {
  const n = Number.isInteger(portrait) && portrait >= 1 && portrait <= OPPONENT_PORTRAIT_COUNT ? portrait : 1;
  const file = "opponent-" + String(n).padStart(2, "0") + ".webp";
  return '<span class="opponent-portrait' + (isActive ? " is-active" : "") + '" data-portrait="' + n + '"><img src="' + ART_DIR + '/opponents/' + file + '" alt="' + escAttr(name) + '" draggable="false" decoding="sync" /></span>';
}
