// Blind Throne entry point
import { BlindThroneUI } from "./ui.js";
import { bindAudioLifecycle } from "./audio.js";

bindAudioLifecycle();

const ui = new BlindThroneUI();

// Debug-only handle. Never exposed in normal play (it would reveal hidden cards
// through the browser console). Enabled only with ?debug=1 on a local test host.
try {
  const params = new URLSearchParams(globalThis.location?.search || "");
  const host = globalThis.location?.hostname || "";
  const localHost = host === "localhost" || host === "127.0.0.1";
  if (params.get("debug") === "1" && localHost) {
    window.__btApp = ui;
  }
} catch {
  // No debug handle.
}

ui.playStudioIntro();

// Register offline service worker on web/Pages (skip Android WebViewAssetLoader)
if (
  typeof navigator !== "undefined" &&
  "serviceWorker" in navigator &&
  typeof location !== "undefined" &&
  location.hostname !== "appassets.androidplatform.net" &&
  (location.protocol === "https:" || location.hostname === "127.0.0.1" || location.hostname === "localhost")
) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js").catch(() => {});
  });
}
