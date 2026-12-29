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

/**
 * Renders a stylized, grounded 2D-shaded SVG playing card face (easy to swap with art later).
 */
export function renderCardFaceSVG(card) {
  if (!card) return renderCardBackSVG();
  if (card.isJoker) {
    return renderJokerSVG(card.jokerVariant === "high");
  }
  const label = rankLabel(card.rank);
  const sym = SUIT_SYMBOLS[card.suit];
  const color = isRedSuit(card.suit) ? "#a61c24" : "#181d26";
  const accent = isRedSuit(card.suit) ? "#d8434b" : "#3a4659";
  const isCourt = card.rank >= 11 && card.rank <= 13;
  const isAce = card.rank === 14;

  let centerArt = "";
  if (isAce) {
    centerArt = `
      <circle cx="50" cy="70" r="24" fill="none" stroke="${color}" stroke-opacity="0.16" stroke-width="1.5"/>
      <text x="50" y="83" text-anchor="middle" font-size="42" fill="${color}" font-family="Georgia, serif">${sym}</text>
    `;
  } else if (isCourt) {
    const crown = card.rank === 13 ? "♔" : card.rank === 12 ? "♕" : "♘";
    centerArt = `
      <rect x="20" y="34" width="60" height="72" rx="6" fill="${color}" fill-opacity="0.06" stroke="${accent}" stroke-opacity="0.35" stroke-width="1.2"/>
      <text x="50" y="69" text-anchor="middle" font-size="30" fill="${color}" font-family="Georgia, serif">${crown}</text>
      <text x="50" y="96" text-anchor="middle" font-size="18" fill="${color}" font-family="Georgia, serif">${sym}</text>
    `;
  } else {
    centerArt = `
      <text x="50" y="82" text-anchor="middle" font-size="36" fill="${color}" fill-opacity="0.9" font-family="Georgia, serif">${sym}</text>
    `;
  }

  const svgUid = nextSvgId("ivory-" + card.id);
  return `<svg viewBox="0 0 100 140" class="card-svg" aria-label="${label} of ${SUIT_NAMES[card.suit]}">
    <defs>
      <linearGradient id="${svgUid}" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="#fbf8f1"/>
        <stop offset="65%" stop-color="#f2eadb"/>
        <stop offset="100%" stop-color="#e3d7c1"/>
      </linearGradient>
    </defs>
    <rect x="1.5" y="1.5" width="97" height="137" rx="9" fill="url(#${svgUid})" stroke="#c9bba2" stroke-width="2"/>
    <rect x="5" y="5" width="90" height="130" rx="6" fill="none" stroke="#ffffff" stroke-opacity="0.55" stroke-width="1"/>
    <text x="11" y="24" font-size="18" font-weight="700" fill="${color}" font-family="Georgia, serif">${label}</text>
    <text x="11" y="40" font-size="15" fill="${color}" font-family="Georgia, serif">${sym}</text>
    ${centerArt}
    <g transform="rotate(180 50 70)">
      <text x="11" y="24" font-size="18" font-weight="700" fill="${color}" font-family="Georgia, serif">${label}</text>
      <text x="11" y="40" font-size="15" fill="${color}" font-family="Georgia, serif">${sym}</text>
    </g>
  </svg>`;
}

function renderJokerSVG(isHigh) {
  const bg1 = isHigh ? "#2a0e1b" : "#0e242c";
  const bg2 = isHigh ? "#571a2d" : "#18464d";
  const gold = isHigh ? "#f4c85a" : "#7ee6d2";
  const trim = isHigh ? "#e35d5b" : "#52b6e6";
  const title = isHigh ? "HIGH" : "LOW";
  const glyph = isHigh ? "☀" : "☾";

  const svgUid = nextSvgId("jkr-" + title);
  return `<svg viewBox="0 0 100 140" class="card-svg" aria-label="${title} Joker (Wild)">
    <defs>
      <linearGradient id="${svgUid}" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="${bg1}"/>
        <stop offset="55%" stop-color="${bg2}"/>
        <stop offset="100%" stop-color="#11131b"/>
      </linearGradient>
    </defs>
    <rect x="1.5" y="1.5" width="97" height="137" rx="9" fill="url(#${svgUid})" stroke="${gold}" stroke-width="2.4"/>
    <rect x="6" y="6" width="88" height="128" rx="6" fill="none" stroke="${trim}" stroke-opacity="0.55" stroke-width="1.2" stroke-dasharray="3 2"/>
    <path d="M50 24 L62 46 L82 40 L68 62 L78 86 L50 76 L22 86 L32 62 L18 40 L38 46 Z" fill="${gold}" fill-opacity="0.16" stroke="${gold}" stroke-width="1.4"/>
    <circle cx="50" cy="64" r="16" fill="#0d0e14" stroke="${gold}" stroke-width="1.6"/>
    <text x="50" y="72" text-anchor="middle" font-size="22" fill="${gold}">${glyph}</text>
    <text x="50" y="21" text-anchor="middle" font-size="11" font-weight="800" letter-spacing="1.6" fill="${gold}" font-family="Georgia, serif">${title}</text>
    <text x="50" y="106" text-anchor="middle" font-size="12" font-weight="800" letter-spacing="1.5" fill="#ffffff" font-family="Georgia, serif">JOKER</text>
    <text x="50" y="122" text-anchor="middle" font-size="9" font-weight="700" letter-spacing="1.4" fill="${trim}" font-family="system-ui, sans-serif">WILD · RESET</text>
  </svg>`;
}

export function renderCardBackSVG() {
  const svgUid = nextSvgId("card-back-grad");
  return `<svg viewBox="0 0 100 140" class="card-svg" aria-label="Face-down card">
    <defs>
      <linearGradient id="${svgUid}" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="#1b2636"/>
        <stop offset="50%" stop-color="#111824"/>
        <stop offset="100%" stop-color="#221928"/>
      </linearGradient>
    </defs>
    <rect x="1.5" y="1.5" width="97" height="137" rx="9" fill="url(#${svgUid})" stroke="#c7a14f" stroke-width="2"/>
    <rect x="7" y="7" width="86" height="126" rx="5.5" fill="none" stroke="#c7a14f" stroke-opacity="0.55" stroke-width="1.2"/>
    <polygon points="50,24 72,70 50,116 28,70" fill="none" stroke="#c7a14f" stroke-opacity="0.45" stroke-width="1.4"/>
    <circle cx="50" cy="70" r="14" fill="#c7a14f" fill-opacity="0.14" stroke="#c7a14f" stroke-width="1.4"/>
    <text x="50" y="76" text-anchor="middle" font-size="18" fill="#e5c678" font-family="Georgia, serif">♛</text>
  </svg>`;
}

export function renderAvatarSVG(style, name, isActive) {
  const s = style || { hair: "#2b1d14", skin: "#e0b394", coat: "#3b2a26", accent: "#d4af37", hat: "none" };
  const ring = isActive ? "#f4c85a" : "rgba(214, 184, 114, 0.35)";
  const hatSvg =
    s.hat === "fedora"
      ? `<ellipse cx="32" cy="18" rx="18" ry="4" fill="${s.coat}" stroke="${s.accent}" stroke-width="1"/><path d="M20 18 Q24 8 32 8 Q40 8 44 18 Z" fill="${s.coat}"/>`
      : s.hat === "beret"
      ? `<path d="M18 19 Q32 7 47 17 Q42 22 18 19 Z" fill="${s.coat}" stroke="${s.accent}" stroke-width="1"/>`
      : "";

  return `<svg viewBox="0 0 64 64" class="avatar-svg" aria-label="${name}">
    <defs>
      <radialGradient id="avbg-${s.id}" cx="50%" cy="35%" r="65%">
        <stop offset="0%" stop-color="#2c333f"/>
        <stop offset="100%" stop-color="#12161d"/>
      </radialGradient>
    </defs>
    <circle cx="32" cy="32" r="30" fill="url(#avbg-${s.id})" stroke="${ring}" stroke-width="${isActive ? 2.6 : 1.5}"/>
    <path d="M12 58 Q16 42 32 42 Q48 42 52 58 Z" fill="${s.coat}"/>
    <path d="M27 42 L32 50 L37 42" fill="none" stroke="${s.accent}" stroke-width="1.6"/>
    <circle cx="32" cy="28" r="11" fill="${s.skin}"/>
    <path d="M21 27 Q22 15 32 15 Q42 15 43 27 Q39 20 32 20 Q25 20 21 27 Z" fill="${s.hair}"/>
    ${hatSvg}
    <circle cx="28" cy="28" r="1.4" fill="#18181b"/>
    <circle cx="36" cy="28" r="1.4" fill="#18181b"/>
    <path d="M29 33 Q32 35.2 35 33" fill="none" stroke="#6c4532" stroke-width="1.3" stroke-linecap="round"/>
  </svg>`;
}
