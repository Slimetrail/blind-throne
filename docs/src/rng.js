// Crypto-quality RNG with NO seeding in production (per Blind Throne spec).
// Uses globalThis.crypto.getRandomValues with rejection sampling for uniform distribution.
// Test suites may inject a deterministic RNG via setTestRng() and reset it with setTestRng(null).

function getCrypto() {
  const c = globalThis.crypto;
  if (!c || typeof c.getRandomValues !== "function") {
    throw new Error("Crypto RNG unavailable: crypto.getRandomValues is required.");
  }
  return c;
}

const u32 = new Uint32Array(1);
let _testRng = null;

/**
 * Test-only hook: injects a () => [0, 1) generator for deterministic simulations.
 * Passing null restores production crypto.getRandomValues.
 */
export function setTestRng(fn) {
  _testRng = typeof fn === "function" ? fn : null;
}

/**
 * Test-only deterministic PRNG (Mulberry32) for reproducible simulation gates.
 */
export function createSeededRng(seed) {
  let a = (Number(seed) >>> 0) || 1;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 0x100000000;
  };
}

/**
 * Uniform random integer in [0, max) using crypto.getRandomValues and rejection sampling.
 */
export function randomInt(max) {
  if (!Number.isInteger(max) || max <= 0 || max > 0x100000000) {
    throw new RangeError(`randomInt(max) requires integer in [1, 2^32], got ${max}`);
  }
  if (max === 1) return 0;
  if (_testRng) {
    return Math.floor(_testRng() * max) % max;
  }
  const cryptoObj = getCrypto();
  const limit = Math.floor(0x100000000 / max) * max;
  let val = 0;
  do {
    cryptoObj.getRandomValues(u32);
    val = u32[0];
  } while (val >= limit);
  return val % max;
}

/**
 * Uniform random float in [0, 1) using 32 bits of crypto entropy.
 */
export function randomFloat() {
  if (_testRng) {
    return _testRng();
  }
  const cryptoObj = getCrypto();
  cryptoObj.getRandomValues(u32);
  return u32[0] / 0x100000000;
}

/**
 * Unbiased Fisher-Yates shuffle returning a new array. Never accepts a seed.
 */
export function shuffleCrypto(items) {
  if (arguments.length > 1) {
    throw new Error("shuffleCrypto does not accept a seed or extra arguments.");
  }
  const arr = Array.from(items);
  for (let i = arr.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
  return arr;
}
