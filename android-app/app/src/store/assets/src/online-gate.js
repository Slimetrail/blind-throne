// Blind Throne — Online Family Tables unlock gate (Build 3 · Version 1)
// Internal flavor and GitHub Pages (/docs) stay unlocked via ONLINE_UNLOCK_FREE = true.
// scripts/build-web.mjs flips ONLINE_UNLOCK_FREE to false for the Google Play Store flavor,
// gating Host & Join behind the one-time $0.99 non-consumable product "online_unlock".

export const ONLINE_UNLOCK_FREE = false;
export const ONLINE_PRODUCT_ID = "online_unlock";
export const ONLINE_UNLOCK_STORAGE_KEY = "blind_throne_online_unlock_v1";

let cachedUnlocked = false;
let cachedPrice = "$0.99";
const listeners = new Set();

function readLocalUnlock() {
  try {
    if (typeof localStorage === "undefined") return false;
    return localStorage.getItem(ONLINE_UNLOCK_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

function writeLocalUnlock(unlocked) {
  try {
    if (typeof localStorage === "undefined") return;
    if (unlocked) localStorage.setItem(ONLINE_UNLOCK_STORAGE_KEY, "1");
    else localStorage.removeItem(ONLINE_UNLOCK_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}

function getNativeBridge() {
  try {
    return typeof window !== "undefined" ? window.BlindThroneBilling || null : null;
  } catch {
    return null;
  }
}

export function isOnlineUnlocked() {
  if (ONLINE_UNLOCK_FREE) return true;
  const bridge = getNativeBridge();
  if (bridge && typeof bridge.isUnlocked === "function") {
    try {
      if (bridge.isUnlocked()) {
        cachedUnlocked = true;
        writeLocalUnlock(true);
        return true;
      }
    } catch {
      // Fallback to cached state
    }
  }
  return cachedUnlocked || readLocalUnlock();
}

export function getOnlineUnlockPrice() {
  const bridge = getNativeBridge();
  if (bridge && typeof bridge.getPriceText === "function") {
    try {
      const p = bridge.getPriceText();
      if (p) cachedPrice = String(p);
    } catch {}
  }
  return cachedPrice;
}

export function onOnlineUnlockChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function notifyUnlockChange(info) {
  if (info && typeof info.unlocked === "boolean") {
    cachedUnlocked = info.unlocked;
    if (info.unlocked) writeLocalUnlock(true);
  }
  if (info && info.price) {
    cachedPrice = String(info.price);
  }
  for (const fn of listeners) {
    try { fn({ unlocked: isOnlineUnlocked(), price: cachedPrice, ...(info || {}) }); } catch {}
  }
}

export function initOnlineBilling() {
  if (typeof window === "undefined") return;
  window.__btBillingUpdate = (payload) => {
    notifyUnlockChange(payload || {});
  };
  if (ONLINE_UNLOCK_FREE) return;
  cachedUnlocked = readLocalUnlock();
  const bridge = getNativeBridge();
  if (bridge && typeof bridge.queryPurchases === "function") {
    try {
      bridge.queryPurchases();
    } catch {
      // Bridge will notify asynchronously if available
    }
  }
}

export function requestOnlinePurchase() {
  if (ONLINE_UNLOCK_FREE) {
    notifyUnlockChange({ unlocked: true, status: "unlocked", message: "Online is unlocked." });
    return { ok: true, pending: false };
  }
  const bridge = getNativeBridge();
  if (!bridge || typeof bridge.launchPurchase !== "function") {
    const msg = "Google Play Billing is only available in the Google Play app.";
    notifyUnlockChange({ unlocked: isOnlineUnlocked(), status: "unavailable", message: msg });
    return { ok: false, message: msg };
  }
  try {
    bridge.launchPurchase();
    return { ok: true, pending: true };
  } catch (err) {
    const msg = err?.message || "Could not start Google Play purchase.";
    notifyUnlockChange({ unlocked: isOnlineUnlocked(), status: "error", message: msg });
    return { ok: false, message: msg };
  }
}

export function requestOnlineRestore() {
  if (ONLINE_UNLOCK_FREE) {
    notifyUnlockChange({ unlocked: true, status: "restored", message: "Online is unlocked." });
    return { ok: true };
  }
  const bridge = getNativeBridge();
  if (!bridge) {
    const msg = "Google Play Billing is only available in the Google Play app.";
    notifyUnlockChange({ unlocked: isOnlineUnlocked(), status: "unavailable", message: msg });
    return { ok: false, message: msg };
  }
  try {
    if (typeof bridge.restorePurchases === "function") bridge.restorePurchases();
    else if (typeof bridge.queryPurchases === "function") bridge.queryPurchases();
    return { ok: true };
  } catch (err) {
    const msg = err?.message || "Could not restore purchases.";
    notifyUnlockChange({ unlocked: isOnlineUnlocked(), status: "error", message: msg });
    return { ok: false, message: msg };
  }
}
