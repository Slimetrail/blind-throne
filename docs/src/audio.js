// Procedural Web Audio lounge music & tactile card SFX.
// Pauses automatically when the app goes off screen and resumes on return.

class SoundEngine {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.musicGain = null;
    this.sfxGain = null;
    this.muted = false;
    this.offScreen = false;
    this.musicRunning = false;
    this.musicTimer = null;
    this.stepIndex = 0;
  }

  ensureContext() {
    if (this.ctx) return this.ctx;
    const AudioCtx = globalThis.AudioContext || globalThis.webkitAudioContext;
    if (!AudioCtx) return null;
    this.ctx = new AudioCtx();
    this.master = this.ctx.createGain();
    this.master.gain.value = this.muted || this.offScreen ? 0 : 0.85;
    this.master.connect(this.ctx.destination);

    this.musicGain = this.ctx.createGain();
    this.musicGain.gain.value = 0.22;
    this.musicGain.connect(this.master);

    this.sfxGain = this.ctx.createGain();
    this.sfxGain.gain.value = 0.6;
    this.sfxGain.connect(this.master);
    return this.ctx;
  }

  unlock() {
    const ctx = this.ensureContext();
    if (!ctx) return;
    if (ctx.state === "suspended" && !this.offScreen) {
      ctx.resume().catch(() => {});
    }
    if (!this.musicRunning) {
      this.startMusic();
    }
  }

  setMuted(muted) {
    this.muted = Boolean(muted);
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(this.muted || this.offScreen ? 0 : 0.85, this.ctx.currentTime, 0.04);
    }
  }

  pauseForBackground() {
    this.offScreen = true;
    if (this.musicTimer) {
      clearInterval(this.musicTimer);
      this.musicTimer = null;
    }
    if (this.ctx && this.ctx.state === "running") {
      this.ctx.suspend().catch(() => {});
    }
  }

  resumeFromBackground() {
    this.offScreen = false;
    if (this.ctx && this.ctx.state === "suspended") {
      this.ctx.resume().catch(() => {});
    }
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(this.muted ? 0 : 0.85, this.ctx.currentTime, 0.05);
    }
    if (this.musicRunning && !this.musicTimer) {
      this.scheduleMusicLoop();
    }
  }

  startMusic() {
    this.musicRunning = true;
    if (this.offScreen) return;
    this.ensureContext();
    if (!this.musicTimer) {
      this.scheduleMusicLoop();
    }
  }

  scheduleMusicLoop() {
    // Subtle, classy jazz-lounge chord progression (Dm9 -> G13 -> Cmaj9 -> A7b9)
    const chords = [
      [146.83, 174.61, 220.0, 261.63, 329.63],
      [196.0, 246.94, 293.66, 349.23, 440.0],
      [130.81, 164.81, 196.0, 246.94, 293.66],
      [110.0, 138.59, 164.81, 196.0, 233.08],
    ];
    const playChord = () => {
      if (this.offScreen || this.muted || !this.ctx || this.ctx.state !== "running") return;
      const now = this.ctx.currentTime;
      const notes = chords[this.stepIndex % chords.length];
      this.stepIndex += 1;
      notes.forEach((freq, i) => {
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();
        osc.type = i === 0 ? "triangle" : "sine";
        osc.frequency.setValueAtTime(freq, now);
        gain.gain.setValueAtTime(0.0001, now);
        gain.gain.linearRampToValueAtTime(i === 0 ? 0.16 : 0.08, now + 0.35 + i * 0.06);
        gain.gain.exponentialRampToValueAtTime(0.0008, now + 2.75);
        osc.connect(gain);
        gain.connect(this.musicGain);
        osc.start(now + i * 0.04);
        osc.stop(now + 2.85);
      });
    };
    playChord();
    this.musicTimer = setInterval(playChord, 2900);
  }

  playTone(freq, duration = 0.11, type = "triangle", gainPeak = 0.25, delay = 0) {
    if (this.muted || this.offScreen) return;
    const ctx = this.ensureContext();
    if (!ctx || ctx.state !== "running") return;
    const now = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(gainPeak, now + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0008, now + duration);
    osc.connect(g);
    g.connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  sfxCard() {
    this.playTone(320, 0.065, "triangle", 0.22);
    this.playTone(480, 0.055, "sine", 0.12, 0.02);
  }

  sfxShuffle() {
    for (let i = 0; i < 6; i++) {
      this.playTone(220 + i * 28, 0.045, "triangle", 0.13, i * 0.055);
    }
  }

  sfxPickup() {
    this.playTone(250, 0.09, "sawtooth", 0.12);
    this.playTone(185, 0.14, "triangle", 0.18, 0.06);
  }

  sfxJoker() {
    this.playTone(523.25, 0.12, "triangle", 0.25, 0);
    this.playTone(659.25, 0.12, "triangle", 0.25, 0.07);
    this.playTone(783.99, 0.22, "sine", 0.28, 0.14);
  }

  sfxWin() {
    [523.25, 659.25, 783.99, 1046.5].forEach((f, idx) => {
      this.playTone(f, 0.28, "triangle", 0.26, idx * 0.09);
    });
  }
}

export const sound = new SoundEngine();

export function bindAudioLifecycle() {
  const introHook = (paused) => {
    const ui = null; // intro lifecycle is registered by the UI instance
    void ui;
    if (typeof window.__btIntroLifecycle === "function") window.__btIntroLifecycle(paused);
  };
  const onHidden = () => {
    sound.pauseForBackground();
    introHook(true);
  };
  const onVisible = () => {
    if (!document.hidden) {
      sound.resumeFromBackground();
      introHook(false);
    }
  };
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) onHidden();
    else onVisible();
  });
  window.addEventListener("pagehide", onHidden);
  window.addEventListener("blur", onHidden);
  // The first pageshow is the initial load, and it can arrive after an early
  // hide. It is not a return to the app, so it must not resume the intro.
  let initialPageShowSeen = false;
  window.addEventListener("pageshow", () => {
    if (!initialPageShowSeen) {
      initialPageShowSeen = true;
      return;
    }
    onVisible();
  });
  window.addEventListener("focus", onVisible);

  // Hook for native Android MainActivity onPause / onResume
  window.__btAppLifecycle = (paused) => {
    if (paused) onHidden();
    else onVisible();
  };
}
