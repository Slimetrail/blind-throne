// Blind Throne — Swappable Firebase configuration (Build 3 · Version 1)
// Contains ONLY public Firebase web-app identifiers (never secrets or service-account keys).
// Shipped default: uses the real Firebase project ("blind-throne", free Spark plan) on
// GitHub Pages (/docs) and Android WebView (appassets.androidplatform.net).
// Local test hosts (127.0.0.1 / localhost), Node tests, or ?emulator=1 default to the
// local Firebase Emulator Suite (Auth :9099, Realtime Database :9000).

export const REAL_FIREBASE_CONFIG = Object.freeze({
  apiKey: "AIzaSyAikXBTpZpUvl4otf5qza5X83i7vEgvI40",
  authDomain: "blind-throne.firebaseapp.com",
  databaseURL: "https://blind-throne-default-rtdb.firebaseio.com",
  projectId: "blind-throne",
  storageBucket: "blind-throne.firebasestorage.app",
  messagingSenderId: "76933970490",
  appId: "1:76933970490:web:63fc813960d8b9c8c25303",
});

export const EMULATOR_FIREBASE_CONFIG = Object.freeze({
  apiKey: "demo-blind-throne-api-key",
  authDomain: "demo-blind-throne.firebaseapp.com",
  databaseURL: "http://127.0.0.1:9000/?ns=demo-blind-throne-default-rtdb",
  projectId: "demo-blind-throne",
  storageBucket: "demo-blind-throne.appspot.com",
  messagingSenderId: "000000000000",
  appId: "1:000000000000:web:0000000000000000000000",
  authEmulatorUrl: "http://127.0.0.1:9099",
  databaseEmulatorHost: "127.0.0.1",
  databaseEmulatorPort: 9000,
});

function shouldUseEmulator() {
  try {
    if (typeof globalThis.location === "undefined") return true;
    const params = new URLSearchParams(globalThis.location.search || "");
    if (params.get("emulator") === "1") return true;
    if (params.get("emulator") === "0") return false;
    const host = globalThis.location.hostname || "";
    return host === "127.0.0.1" || host === "localhost" || host === "";
  } catch {
    return true;
  }
}

export function getFirebaseRuntimeConfig() {
  const useEmulator = shouldUseEmulator();
  if (useEmulator) {
    return {
      ...EMULATOR_FIREBASE_CONFIG,
      useEmulator: true,
    };
  }
  return {
    ...REAL_FIREBASE_CONFIG,
    useEmulator: false,
  };
}

export const FIREBASE_CONFIG = Object.freeze(getFirebaseRuntimeConfig());
