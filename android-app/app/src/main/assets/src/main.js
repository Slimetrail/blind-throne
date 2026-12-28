// Blind Throne entry point
import { BlindThroneUI } from "./ui.js";
import { bindAudioLifecycle } from "./audio.js";

bindAudioLifecycle();

const ui = new BlindThroneUI();
window.__btApp = ui;

ui.playStudioIntro();
