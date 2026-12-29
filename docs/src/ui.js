// Blind Throne UI Controller: studio intro, menu, setup, table, blind flip spotlight, stats.
import {
  BUILD_INFO,
  DEFAULT_CONFIG,
  loadSettings,
  saveSettings,
  saveMatchSummaryLocal,
  loadLadderState,
  recordLadderOutcome,
} from "./config.js";
import { validateName, pickBotNamesForPortraits, pickBotPortraits } from "./names.js";
import {
  cardShortName,
  rankLabel,
  renderCardFaceSVG,
  renderCardBackSVG,
  renderOpponentPortrait,
} from "./cards.js";
import {
  createGame,
  submitSetup,
  getActiveZone,
  getPileTop,
  canBeat,
  applyAction,
  isLegalAction,
  formatPlayerError,
  getDisabledPlayHint,
  buildBotView,
  getSeatLoopGuard,
  deepFreeze,
} from "./rules.js";
import { chooseBotSetup, chooseBotActionGuardedFromView, botLegalPlays } from "./bots.js";
import { sound } from "./audio.js";
import { OnlineController } from "./online.js";
import { initOnlineBilling, isOnlineUnlocked, getOnlineUnlockPrice, onOnlineUnlockChange, requestOnlinePurchase, requestOnlineRestore } from "./online-gate.js";
import { ADAPTIVE_LEARNING } from "./flavor.js";
/* INTERNAL_ONLY_START */
import {
  loadBotWeights,
  recordBotChoice,
  recordBotMoveLog,
  resetAllBotLearning,
  updateBotLearningAfterMatch,
  recordAnonymousMatchStats,
  downloadStatsExportJson,
} from "./adaptive-bridge.js";
/* INTERNAL_ONLY_END */

const DIFF_LABELS = { easy: "Easy", medium: "Med", hard: "Hard" };

export class BlindThroneUI {
  constructor() {
    this.settings = loadSettings();
    this.state = null;
    this.selectedIds = new Set();
    this.setupChosenIds = new Set();
    this.botTimer = null;
    this.blindTimer = null;
    this.shuffleTimer = null;
    this.onlineMode = false;
    this.onlineSeatIndex = 0;
    this.onlineDiff = this.settings.mode || "medium";
    this.onlineFinishedShown = false;
    this.onlineLastTurn = -1;
    this.online = new OnlineController({
      onLobbyUpdate: (info) => this.handleOnlineLobbyUpdate(info),
      onStateUpdate: (view, meta) => this.handleOnlineStateUpdate(view, meta),
      onActionError: (msg) => {
        if (this.el.eventTicker) this.el.eventTicker.textContent = msg;
      },
      onTableEnded: (reason) => this.handleOnlineTableEnded(reason),
      onLeft: () => {},
    });
    initOnlineBilling();

    this.el = {
      introOverlay: document.getElementById("intro-overlay"),
      introVideo: document.getElementById("intro-video"),
      screenMenu: document.getElementById("screen-menu"),
      screenOnline: document.getElementById("screen-online"),
      screenTable: document.getElementById("screen-table"),
      screenStats: document.getElementById("screen-stats"),
      nameInput: document.getElementById("player-name-input"),
      nameError: document.getElementById("name-error"),
      btnPlay: document.getElementById("btn-play"),
      btnRules: document.getElementById("btn-rules"),
      btnRulesTable: document.getElementById("btn-rules-table"),
      btnUpdate: document.getElementById("btn-update"),
      updateToast: document.getElementById("update-toast"),
      btnMuteMenu: document.getElementById("btn-mute-menu"),
      btnMuteTable: document.getElementById("btn-mute-table"),
      btnMuteOnline: document.getElementById("btn-mute-online"),
      btnPlayOnline: document.getElementById("btn-play-online"),
      btnOnlineBack: document.getElementById("btn-online-back"),
      onlinePanelLocked: document.getElementById("online-panel-locked"),
      onlineUnlockStatus: document.getElementById("online-unlock-status"),
      btnOnlineUnlockBuy: document.getElementById("btn-online-unlock-buy"),
      btnOnlineUnlockRestore: document.getElementById("btn-online-unlock-restore"),
      onlineTabs: document.getElementById("online-tabs"),
      btnOnlineTabHost: document.getElementById("btn-online-tab-host"),
      btnOnlineTabJoin: document.getElementById("btn-online-tab-join"),
      onlinePanelHost: document.getElementById("online-panel-host"),
      onlinePanelJoin: document.getElementById("online-panel-join"),
      onlinePanelLobby: document.getElementById("online-panel-lobby"),
      onlineHostName: document.getElementById("online-host-name"),
      onlineHostError: document.getElementById("online-host-error"),
      btnOnlineCreate: document.getElementById("btn-online-create"),
      onlineJoinName: document.getElementById("online-join-name"),
      onlineJoinCode: document.getElementById("online-join-code"),
      onlineJoinError: document.getElementById("online-join-error"),
      btnOnlineJoin: document.getElementById("btn-online-join"),
      onlineLobbyCode: document.getElementById("online-lobby-code"),
      btnOnlineCopyCode: document.getElementById("btn-online-copy-code"),
      onlineLobbyDiff: document.getElementById("online-lobby-diff"),
      onlineLobbySeats: document.getElementById("online-lobby-seats"),
      onlineLobbyStatus: document.getElementById("online-lobby-status"),
      btnOnlineStart: document.getElementById("btn-online-start"),
      btnOnlineLeave: document.getElementById("btn-online-leave"),
      onlineEndedModal: document.getElementById("online-ended-modal"),
      onlineEndedMessage: document.getElementById("online-ended-message"),
      btnOnlineEndedMenu: document.getElementById("btn-online-ended-menu"),
      btnBackMenu: document.getElementById("btn-back-menu"),
      hudTurnBadge: document.getElementById("hud-turn-badge"),
      drawStack: document.getElementById("draw-stack"),
      drawCount: document.getElementById("draw-count"),
      pileStack: document.getElementById("pile-stack"),
      pileStatus: document.getElementById("pile-status"),
      eventTicker: document.getElementById("event-ticker"),
      blindBanner: document.getElementById("blind-banner"),
      shuffleOverlay: document.getElementById("shuffle-overlay"),
      humanName: document.getElementById("human-name"),
      humanZoneTag: document.getElementById("human-zone-tag"),
      humanHint: document.getElementById("human-hint"),
      humanTableSlots: document.getElementById("human-table-slots"),
      humanHand: document.getElementById("human-hand"),
      btnPickup: document.getElementById("btn-pickup"),
      btnPlayCards: document.getElementById("btn-play-cards"),
      setupModal: document.getElementById("setup-modal"),
      setupCards: document.getElementById("setup-cards"),
      setupCount: document.getElementById("setup-count"),
      btnSetupAuto: document.getElementById("btn-setup-auto"),
      btnSetupConfirm: document.getElementById("btn-setup-confirm"),
      rulesModal: document.getElementById("rules-modal"),
      btnCloseRules: document.getElementById("btn-close-rules"),
      optHandBeforeBlind: document.getElementById("opt-hand-before-blind"),
      /* INTERNAL_ONLY_START */
      optAdaptiveLearning: document.getElementById("opt-adaptive-learning"),
      btnResetLearning: document.getElementById("btn-reset-learning"),
      btnExportStats: document.getElementById("btn-export-stats"),
      internalToolsStatus: document.getElementById("internal-tools-status"),
      /* INTERNAL_ONLY_END */
      statsWinnerTitle: document.getElementById("stats-winner-title"),
      statsMatchMeta: document.getElementById("stats-match-meta"),
      statsPickups: document.getElementById("stats-pickups"),
      statsHoarding: document.getElementById("stats-hoarding"),
      statsOutplays: document.getElementById("stats-outplays"),
      btnPlayAgain: document.getElementById("btn-play-again"),
      btnStatsMenu: document.getElementById("btn-stats-menu"),
      seats: [
        null,
        document.getElementById("seat-1"),
        document.getElementById("seat-2"),
        document.getElementById("seat-3"),
      ],
    };

    this.initMenuState();
    this.bindEvents();
    window.addEventListener("resize", () => {
      if (this.state && this.el.screenTable.classList.contains("active")) this.renderHumanDock();
    });
    window.__btIntroLifecycle = (paused) => {
      if (typeof this.introLifecycle === "function") this.introLifecycle(paused);
    };
  }

  initMenuState() {
    document.getElementById("menu-version-label").textContent = BUILD_INFO.label;
    document.getElementById("credits-text").textContent = BUILD_INFO.credits;
    this.el.nameInput.value = this.settings.playerName || "";
    this.syncModeButtons();
    this.el.optHandBeforeBlind.checked = Boolean(this.settings.playHandBeforeNextBlindFlip);
    /* INTERNAL_ONLY_START */
    if (this.el.optAdaptiveLearning) {
      this.el.optAdaptiveLearning.checked = Boolean(ADAPTIVE_LEARNING && this.settings.adaptiveLearning !== false);
    }
    /* INTERNAL_ONLY_END */
    sound.setMuted(this.settings.muted);
    this.syncMuteIcons();
  }

  currentMode() {
    const mode = this.settings && this.settings.mode;
    return mode === "easy" || mode === "hard" ? mode : "medium";
  }

  syncModeButtons() {
    const mode = this.currentMode();
    for (const name of ["easy", "medium", "hard"]) {
      const btn = document.getElementById("btn-mode-" + name);
      if (!btn) continue;
      const on = name === mode;
      btn.classList.toggle("selected", on);
      btn.setAttribute("aria-pressed", on ? "true" : "false");
    }
  }

  setMode(mode) {
    if (mode !== "easy" && mode !== "medium" && mode !== "hard") return;
    this.settings.mode = mode;
    saveSettings({ mode });
    this.syncModeButtons();
  }

  syncMuteIcons() {
    const icon = this.settings.muted ? "🔇" : "🔊";
    this.el.btnMuteMenu.textContent = icon;
    this.el.btnMuteTable.textContent = icon;
    if (this.el.btnMuteOnline) this.el.btnMuteOnline.textContent = icon;
  }

  playStudioIntro() {
    const overlay = this.el.introOverlay;
    const studio = this.el.introVideo;
    const story = document.getElementById("story-intro-video");
    const game = document.getElementById("game-intro-video");
    const titleEl = document.getElementById("dragon-title-overlay");

    const declaredStory = BUILD_INFO.storyIntro;
    const storyFile = declaredStory && typeof declaredStory.file === "string" ? declaredStory.file : "";
    const storyPresent = Boolean(story && storyFile);

    let step = "studio";
    let finished = false;
    let active = studio;
    let pausedByHide = false;
    let playingStarted = false;
    let holding = false;
    let safetyTimer = null;
    let safetyLeftMs = 0;
    let safetyStartedAt = 0;
    let stallTimer = null;
    let holdTimer = null;
    let holdLeftMs = 0;
    let holdStartedAt = 0;
    let generation = 0;

    const clearSafety = () => {
      if (safetyTimer) clearTimeout(safetyTimer);
      safetyTimer = null;
    };
    const clearStall = () => {
      if (stallTimer) clearTimeout(stallTimer);
      stallTimer = null;
    };
    const clearHold = () => {
      if (holdTimer) clearTimeout(holdTimer);
      holdTimer = null;
    };

    const setTitleVisible = (on) => {
      if (!titleEl) return;
      titleEl.classList.toggle("visible", on);
      titleEl.setAttribute("aria-hidden", on ? "false" : "true");
    };

    const showMenu = () => {
      if (finished) return;
      finished = true;
      clearSafety();
      clearStall();
      clearHold();
      try { studio.pause(); } catch {}
      try { if (story) story.pause(); } catch {}
      try { if (game) game.pause(); } catch {}
      overlay.classList.add("fade-out");
      setTimeout(() => {
        overlay.classList.add("hidden");
      }, 360);
    };

    const armHold = (ms) => {
      clearHold();
      holdLeftMs = ms;
      holdStartedAt = Date.now();
      if (pausedByHide || document.hidden) return;
      holdTimer = setTimeout(showMenu, holdLeftMs);
    };

    const beginTitleHold = (briefOnly) => {
      if (finished || holding) return;
      holding = true;
      step = "hold";
      clearSafety();
      clearStall();
      if (briefOnly && game) {
        try { game.pause(); } catch {}
        game.classList.add("hidden");
      }
      setTitleVisible(true);
      overlay.setAttribute("aria-label", "Blind Throne");
      armHold(1500);
    };

    const startDragon = () => {
      if (finished || step === "dragon" || step === "hold") return;
      step = "dragon";
      generation += 1;
      playingStarted = false;
      holding = false;
      if (!document.hidden) pausedByHide = false;
      clearSafety();
      clearStall();
      try { studio.pause(); } catch {}
      studio.classList.add("hidden");
      if (story) {
        try { story.pause(); } catch {}
        story.classList.add("hidden");
      }
      if (!game) {
        beginTitleHold(true);
        return;
      }
      game.classList.remove("hidden");
      active = game;
      overlay.setAttribute("aria-label", "Blind Throne Title");
      playActive();
    };

    const startStory = () => {
      if (finished) return;
      if (!storyPresent) {
        startDragon();
        return;
      }
      if (step === "story") return;
      step = "story";
      generation += 1;
      playingStarted = false;
      if (!document.hidden) pausedByHide = false;
      clearSafety();
      clearStall();
      try { studio.pause(); } catch {}
      studio.classList.add("hidden");
      story.classList.remove("hidden");
      story.src = storyFile;
      active = story;
      overlay.setAttribute("aria-label", "Blind Throne Story Intro");
      playActive();
    };

    const advance = () => {
      if (finished || holding) return;
      if (step === "studio") startStory();
      else if (step === "story") startDragon();
      else if (step === "dragon") beginTitleHold(true);
      else showMenu();
    };

    const onDragonEnded = () => {
      if (finished || step !== "dragon") return;
      beginTitleHold(false);
    };

    const maybeRevealTitle = () => {
      if (step !== "dragon" || !game || holding) return;
      const duration = Number.isFinite(game.duration) ? game.duration : 0;
      if (game.currentTime >= 5.35) setTitleVisible(true);
    };

    const armSafety = () => {
      if (finished || holding || pausedByHide || document.hidden) return;
      clearSafety();
      const fallback = step === "studio" ? 4.1 : step === "story" ? 2.2 : 7.1;
      const duration = Number.isFinite(active.duration) && active.duration > 0 ? active.duration : fallback;
      const remain = Math.max(0.25, duration - (active.currentTime || 0));
      safetyLeftMs = remain * 1000 + 1600;
      safetyStartedAt = Date.now();
      safetyTimer = setTimeout(() => {
        safetyTimer = null;
        if (finished || holding) return;
        if (step === "dragon" && active && active.ended) onDragonEnded();
        else if (step === "dragon") beginTitleHold(true);
        else advance();
      }, safetyLeftMs);
    };

    const armStall = () => {
      if (finished || holding || pausedByHide || document.hidden) return;
      if (stallTimer) return;
      const token = generation;
      stallTimer = setTimeout(() => {
        stallTimer = null;
        if (finished || holding || token !== generation) return;
        if (step === "dragon") beginTitleHold(true);
        else advance();
      }, 2500);
    };

    const introHidden = () => {
      if (finished) return;
      if (safetyTimer) {
        clearTimeout(safetyTimer);
        safetyTimer = null;
        safetyLeftMs = Math.max(500, safetyLeftMs - (Date.now() - safetyStartedAt));
      }
      if (holdTimer) {
        clearTimeout(holdTimer);
        holdTimer = null;
        holdLeftMs = Math.max(200, holdLeftMs - (Date.now() - holdStartedAt));
      }
      clearStall();
      pausedByHide = true;
      if (active && !active.ended && !holding) active.pause();
    };
    const introVisible = () => {
      if (finished || document.hidden) return;
      if (holding && !holdTimer) {
        holdStartedAt = Date.now();
        holdTimer = setTimeout(showMenu, holdLeftMs);
      } else if (playingStarted && !safetyTimer && !holding) {
        safetyStartedAt = Date.now();
        safetyTimer = setTimeout(() => {
          safetyTimer = null;
          if (finished || holding) return;
          if (step === "dragon") beginTitleHold(Boolean(active && !active.ended));
          else advance();
        }, safetyLeftMs);
      }
      if (pausedByHide) {
        pausedByHide = false;
        if (active && !holding) active.play().catch(() => {});
      }
    };
    this.introLifecycle = (paused) => {
      if (paused) introHidden();
      else introVisible();
    };

    const bindVideo = (video) => {
      if (!video) return;
      video.addEventListener("ended", () => {
        if (finished || video !== active) return;
        if (step === "dragon") onDragonEnded();
        else advance();
      });
      video.addEventListener("error", () => {
        if (finished || video !== active) return;
        if (step === "dragon") beginTitleHold(true);
        else advance();
      });
      video.addEventListener("playing", () => {
        if (finished || video !== active) return;
        playingStarted = true;
        clearStall();
        armSafety();
      });
      const onStall = () => {
        if (finished || video !== active || holding) return;
        armStall();
      };
      video.addEventListener("stalled", onStall);
      video.addEventListener("waiting", onStall);
      video.addEventListener("timeupdate", () => {
        if (video !== active) return;
        if (!video.paused && !video.ended) clearStall();
        if (video === game) {
          maybeRevealTitle();
          if (step === "dragon" && !holding && game.currentTime >= 6.35) {
            try { game.pause(); } catch {}
            onDragonEnded();
          }
        }
      });
      const stopIfHidden = () => {
        if (!finished && video === active && pausedByHide && !video.paused && !video.ended) video.pause();
      };
      video.addEventListener("play", stopIfHidden);
      video.addEventListener("playing", stopIfHidden);
    };
    bindVideo(studio);
    bindVideo(story);
    bindVideo(game);

    const playActive = async () => {
      const video = active;
      const token = generation;
      const hiddenNow = () => pausedByHide || document.hidden;
      const skipIfCurrent = () => {
        if (!finished && token === generation && video === active) {
          if (step === "dragon") beginTitleHold(true);
          else advance();
        }
      };
      try {
        video.muted = step !== "studio";
        await video.play();
        if (hiddenNow() && !video.paused && !video.ended) video.pause();
      } catch (err) {
        if (token !== generation || video !== active || finished) return;
        if ((err && err.name === "AbortError") || hiddenNow()) {
          pausedByHide = true;
          return;
        }
        if (step === "studio") {
          try {
            video.muted = true;
            await video.play();
            if (hiddenNow() && !video.paused && !video.ended) video.pause();
            return;
          } catch (err2) {
            if (token !== generation || video !== active || finished) return;
            if ((err2 && err2.name === "AbortError") || hiddenNow()) {
              pausedByHide = true;
              return;
            }
            skipIfCurrent();
            return;
          }
        }
        skipIfCurrent();
      }
    };
    playActive();
  }

  bindEvents() {
    const unlockAudio = () => sound.unlock();
    document.addEventListener("pointerdown", unlockAudio, { once: true });

    const toggleMute = () => {
      this.settings.muted = !this.settings.muted;
      saveSettings({ muted: this.settings.muted });
      sound.setMuted(this.settings.muted);
      this.syncMuteIcons();
    };
    this.el.btnMuteMenu.addEventListener("click", toggleMute);
    this.el.btnMuteTable.addEventListener("click", toggleMute);
    if (this.el.btnMuteOnline) this.el.btnMuteOnline.addEventListener("click", toggleMute);

    this.el.nameInput.addEventListener("input", () => {
      this.el.nameError.textContent = "";
    });

    this.el.btnPlay.addEventListener("click", () => this.handleStartMatch());
    for (const name of ["easy", "medium", "hard"]) {
      const btn = document.getElementById("btn-mode-" + name);
      if (btn) btn.addEventListener("click", () => this.setMode(name));
    }
    if (this.el.btnPlayOnline) {
      this.el.btnPlayOnline.addEventListener("click", () => this.openOnlineScreen("host"));
    }
    if (this.el.btnOnlineBack) {
      this.el.btnOnlineBack.addEventListener("click", async () => {
        await this.online.leave({ silent: true });
        this.onlineMode = false;
        this.showScreen("menu");
      });
    }
    if (this.el.btnOnlineUnlockBuy) {
      this.el.btnOnlineUnlockBuy.addEventListener("click", () => {
        if (this.el.onlineUnlockStatus) this.el.onlineUnlockStatus.textContent = "Opening Google Play…";
        requestOnlinePurchase();
      });
    }
    if (this.el.btnOnlineUnlockRestore) {
      this.el.btnOnlineUnlockRestore.addEventListener("click", () => {
        if (this.el.onlineUnlockStatus) this.el.onlineUnlockStatus.textContent = "Checking Google Play purchases…";
        requestOnlineRestore();
      });
    }
    onOnlineUnlockChange((info) => {
      if (this.el.btnOnlineUnlockBuy && info?.price) {
        this.el.btnOnlineUnlockBuy.textContent = "Unlock Online · " + info.price;
      }
      if (this.el.onlineUnlockStatus && info?.message) {
        this.el.onlineUnlockStatus.textContent = info.message;
      }
      if (this.el.screenOnline?.classList.contains("active") && !this.online.active) {
        this.syncOnlineGateUI("host");
      }
    });
    if (this.el.btnOnlineTabHost) {
      this.el.btnOnlineTabHost.addEventListener("click", () => this.setOnlineTab("host"));
    }
    if (this.el.btnOnlineTabJoin) {
      this.el.btnOnlineTabJoin.addEventListener("click", () => this.setOnlineTab("join"));
    }
    for (const d of ["easy", "medium", "hard"]) {
      const b = document.getElementById("btn-online-diff-" + d);
      if (b) b.addEventListener("click", () => this.setOnlineDifficulty(d));
    }
    if (this.el.btnOnlineCreate) {
      this.el.btnOnlineCreate.addEventListener("click", () => this.handleOnlineCreate());
    }
    if (this.el.btnOnlineJoin) {
      this.el.btnOnlineJoin.addEventListener("click", () => this.handleOnlineJoin());
    }
    if (this.el.onlineJoinCode) {
      this.el.onlineJoinCode.addEventListener("input", () => {
        this.el.onlineJoinCode.value = this.el.onlineJoinCode.value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 4);
        if (this.el.onlineJoinError) this.el.onlineJoinError.textContent = "";
      });
    }
    if (this.el.btnOnlineCopyCode) {
      this.el.btnOnlineCopyCode.addEventListener("click", async () => {
        const code = this.online.code || "";
        if (!code) return;
        try {
          await navigator.clipboard?.writeText(code);
          this.el.onlineLobbyStatus.textContent = "Code " + code + " copied!";
        } catch {
          this.el.onlineLobbyStatus.textContent = "Share code: " + code;
        }
      });
    }
    if (this.el.btnOnlineStart) {
      this.el.btnOnlineStart.addEventListener("click", () => this.handleOnlineStartMatch());
    }
    if (this.el.btnOnlineLeave) {
      this.el.btnOnlineLeave.addEventListener("click", async () => {
        await this.online.leave({ silent: true });
        this.onlineMode = false;
        this.showScreen("menu");
      });
    }
    if (this.el.btnOnlineEndedMenu) {
      this.el.btnOnlineEndedMenu.addEventListener("click", () => {
        this.el.onlineEndedModal.classList.add("hidden");
        this.onlineMode = false;
        this.state = null;
        this.showScreen("menu");
      });
    }

    this.el.btnUpdate.addEventListener("click", async () => {
      const isAndroidAssets = typeof location !== "undefined" && location.hostname === "appassets.androidplatform.net";
      if (isAndroidAssets) {
        this.el.updateToast.textContent = `Up to date: ${BUILD_INFO.label} (${BUILD_INFO.versionName}).`;
        return;
      }
      this.el.updateToast.textContent = "Checking for update…";
      try {
        const res = await fetch(`./version.json?t=${Date.now()}`, { cache: "no-store" });
        if (!res.ok) throw new Error("status " + res.status);
        const remote = await res.json();
        const remoteCode = Number(remote.versionCode || 0);
        if (remoteCode > BUILD_INFO.versionCode || (remote.versionName && remote.versionName !== BUILD_INFO.versionName)) {
          this.el.updateToast.textContent = `Update found (${remote.label || remote.versionName}). Reloading…`;
          if ("caches" in window) {
            const keys = await caches.keys();
            await Promise.all(keys.map((k) => caches.delete(k)));
          }
          const u = new URL(location.href);
          u.searchParams.set("v", String(remoteCode || Date.now()));
          u.searchParams.set("t", String(Date.now()));
          location.replace(u.toString());
          return;
        }
        this.el.updateToast.textContent = `Up to date: ${BUILD_INFO.label} (${BUILD_INFO.versionName}).`;
      } catch {
        this.el.updateToast.textContent = `Offline or up to date: ${BUILD_INFO.label} (${BUILD_INFO.versionName}).`;
      }
    });

    this.el.btnRules.addEventListener("click", () => this.el.rulesModal.classList.remove("hidden"));
    this.el.btnRulesTable.addEventListener("click", () => this.el.rulesModal.classList.remove("hidden"));
    this.el.btnCloseRules.addEventListener("click", () => this.el.rulesModal.classList.add("hidden"));

    this.el.optHandBeforeBlind.addEventListener("change", (e) => {
      const checked = Boolean(e.target.checked);
      this.settings.playHandBeforeNextBlindFlip = checked;
      saveSettings({ playHandBeforeNextBlindFlip: checked });
      if (this.state) {
        this.state.config.playHandBeforeNextBlindFlip = checked;
        this.renderTable();
      }
    });

    /* INTERNAL_ONLY_START */
    if (ADAPTIVE_LEARNING && this.el.optAdaptiveLearning) {
      this.el.optAdaptiveLearning.addEventListener("change", (e) => {
        const checked = Boolean(e.target.checked);
        this.settings.adaptiveLearning = checked;
        saveSettings({ adaptiveLearning: checked });
        if (this.state) {
          this.state.config.testBuildFeatures.adaptiveLearning = checked;
        }
        if (this.el.internalToolsStatus) {
          this.el.internalToolsStatus.textContent = checked
            ? "Adaptive bot learning is ON."
            : "Adaptive bot learning is OFF (default bot play).";
        }
      });
    }
    if (ADAPTIVE_LEARNING && this.el.btnResetLearning) {
      this.el.btnResetLearning.addEventListener("click", () => {
        resetAllBotLearning();
        if (this.el.internalToolsStatus) {
          this.el.internalToolsStatus.textContent = "Bot learning reset to defaults.";
        }
      });
    }
    if (ADAPTIVE_LEARNING && this.el.btnExportStats) {
      this.el.btnExportStats.addEventListener("click", () => {
        const res = downloadStatsExportJson();
        if (this.el.internalToolsStatus) {
          this.el.internalToolsStatus.textContent =
            `Exported ${res.gamesCount} match${res.gamesCount === 1 ? "" : "es"} to ${res.filename}.`;
        }
      });
    }
    /* INTERNAL_ONLY_END */

    this.el.btnBackMenu.addEventListener("click", async () => {
      this.clearTimers();
      if (this.onlineMode) {
        await this.online.leave({ silent: true });
        this.onlineMode = false;
      }
      this.showScreen("menu");
    });

    this.el.btnSetupAuto.addEventListener("click", () => {
      if (!this.state || this.state.phase !== "setup") return;
      const mySeat = this.mySeatIndex();
      const dealt = this.state.players[mySeat].dealt6;
      const best3 = [...dealt].sort((a, b) => b.rank - a.rank).slice(0, 3);
      this.setupChosenIds = new Set(best3.map((c) => c.id));
      this.renderSetupModal();
    });

    this.el.btnSetupConfirm.addEventListener("click", async () => {
      if (!this.state || this.state.phase !== "setup" || this.setupChosenIds.size !== 3) return;
      const chosen = [...this.setupChosenIds];
      this.setupChosenIds.clear();
      this.el.setupModal.classList.add("hidden");
      sound.sfxCard();
      if (this.onlineMode) {
        await this.online.submitPlayerSetup(chosen);
        return;
      }
      submitSetup(this.state, 0, chosen);
      // Bots complete their own setup using only their own dealt 6
      for (let i = 1; i < 4; i++) {
        const bot = this.state.players[i];
        const picks = chooseBotSetup(bot.dealt6, bot.difficulty);
        submitSetup(this.state, i, picks);
      }
      this.renderTable();
      this.scheduleNextTurn();
    });

    this.el.btnPickup.addEventListener("click", () => this.handleHumanPickup());
    this.el.btnPlayCards.addEventListener("click", () => this.handleHumanPlay());

    this.el.btnPlayAgain.addEventListener("click", async () => {
      if (this.onlineMode) {
        await this.online.leave({ silent: true });
        this.onlineMode = false;
        this.openOnlineScreen("host");
        return;
      }
      this.handleStartMatch();
    });
    this.el.btnStatsMenu.addEventListener("click", async () => {
      if (this.onlineMode) {
        await this.online.leave({ silent: true });
        this.onlineMode = false;
      }
      this.showScreen("menu");
    });
  }

  clearTimers() {
    clearTimeout(this.botTimer);
    clearTimeout(this.blindTimer);
    clearTimeout(this.shuffleTimer);
  }

  mySeatIndex() {
    return this.onlineMode ? this.onlineSeatIndex : 0;
  }

  showScreen(which) {
    this.el.screenMenu.classList.toggle("active", which === "menu");
    if (this.el.screenOnline) this.el.screenOnline.classList.toggle("active", which === "online");
    this.el.screenTable.classList.toggle("active", which === "table");
    this.el.screenStats.classList.toggle("active", which === "stats");
  }

  syncOnlineGateUI(tab = "host") {
    const unlocked = isOnlineUnlocked();
    if (this.el.btnOnlineUnlockBuy) {
      this.el.btnOnlineUnlockBuy.textContent = "Unlock Online · " + getOnlineUnlockPrice();
    }
    this.el.onlinePanelLobby.classList.add("hidden");
    if (!unlocked) {
      this.el.onlinePanelLocked.classList.remove("hidden");
      this.el.onlineTabs.classList.add("hidden");
      this.el.onlinePanelHost.classList.add("hidden");
      this.el.onlinePanelJoin.classList.add("hidden");
    } else {
      this.el.onlinePanelLocked.classList.add("hidden");
      this.el.onlineTabs.classList.remove("hidden");
      this.setOnlineTab(tab);
    }
  }

  openOnlineScreen(tab = "host") {
    const savedName = this.el.nameInput.value.trim() || this.settings.playerName || "";
    if (this.el.onlineHostName) this.el.onlineHostName.value = savedName;
    if (this.el.onlineJoinName) this.el.onlineJoinName.value = savedName;
    if (this.el.onlineHostError) this.el.onlineHostError.textContent = "";
    if (this.el.onlineJoinError) this.el.onlineJoinError.textContent = "";
    if (this.el.onlineUnlockStatus) this.el.onlineUnlockStatus.textContent = "";
    this.setOnlineDifficulty(this.currentMode());
    this.syncOnlineGateUI(tab);
    this.showScreen("online");
  }

  setOnlineTab(tab) {
    const isHost = tab === "host";
    this.el.btnOnlineTabHost.classList.toggle("selected", isHost);
    this.el.btnOnlineTabHost.setAttribute("aria-selected", isHost ? "true" : "false");
    this.el.btnOnlineTabJoin.classList.toggle("selected", !isHost);
    this.el.btnOnlineTabJoin.setAttribute("aria-selected", !isHost ? "true" : "false");
    this.el.onlinePanelHost.classList.toggle("hidden", !isHost);
    this.el.onlinePanelJoin.classList.toggle("hidden", isHost);
  }

  setOnlineDifficulty(diff) {
    this.onlineDiff = ["easy", "medium", "hard"].includes(diff) ? diff : "medium";
    for (const d of ["easy", "medium", "hard"]) {
      const b = document.getElementById("btn-online-diff-" + d);
      if (!b) continue;
      const sel = d === this.onlineDiff;
      b.classList.toggle("selected", sel);
      b.setAttribute("aria-pressed", sel ? "true" : "false");
    }
  }

  async handleOnlineCreate() {
    if (!isOnlineUnlocked()) {
      this.syncOnlineGateUI("host");
      return;
    }
    const rawName = this.el.onlineHostName.value.trim() || "Host";
    const check = validateName(rawName);
    if (!check.ok) {
      this.el.onlineHostError.textContent = check.reason;
      this.el.onlineHostName.focus();
      return;
    }
    this.el.onlineHostError.textContent = "";
    this.settings.playerName = check.name;
    this.el.nameInput.value = check.name;
    saveSettings({ playerName: check.name });

    this.el.btnOnlineCreate.disabled = true;
    this.el.btnOnlineCreate.textContent = "Creating Table…";
    try {
      let allowExtra = false;
      /* INTERNAL_ONLY_START */
      allowExtra = Boolean(ADAPTIVE_LEARNING && this.settings.adaptiveLearning !== false);
      /* INTERNAL_ONLY_END */
      this.onlineMode = true;
      this.onlineFinishedShown = false;
      this.onlineLastTurn = -1;
      await this.online.hostTable({
        playerName: check.name,
        difficulty: this.onlineDiff,
        playHandBeforeNextBlindFlip: this.settings.playHandBeforeNextBlindFlip,
        allowExtra,
      });
    } catch (err) {
      this.onlineMode = false;
      this.el.onlineHostError.textContent = err?.message || "Could not create online table.";
    } finally {
      this.el.btnOnlineCreate.disabled = false;
      this.el.btnOnlineCreate.textContent = "Create Table";
    }
  }

  async handleOnlineJoin() {
    if (!isOnlineUnlocked()) {
      this.syncOnlineGateUI("join");
      return;
    }
    const rawName = this.el.onlineJoinName.value.trim() || "Player";
    const check = validateName(rawName);
    if (!check.ok) {
      this.el.onlineJoinError.textContent = check.reason;
      this.el.onlineJoinName.focus();
      return;
    }
    const rawCode = this.el.onlineJoinCode.value.trim().toUpperCase();
    this.el.onlineJoinError.textContent = "";
    this.settings.playerName = check.name;
    this.el.nameInput.value = check.name;
    saveSettings({ playerName: check.name });

    this.el.btnOnlineJoin.disabled = true;
    this.el.btnOnlineJoin.textContent = "Joining…";
    try {
      this.onlineMode = true;
      this.onlineFinishedShown = false;
      this.onlineLastTurn = -1;
      const res = await this.online.joinTable({ code: rawCode, playerName: check.name });
      this.onlineSeatIndex = res.seatIndex;
    } catch (err) {
      this.onlineMode = false;
      this.el.onlineJoinError.textContent = err?.message || "Could not join table.";
    } finally {
      this.el.btnOnlineJoin.disabled = false;
      this.el.btnOnlineJoin.textContent = "Join Table";
    }
  }

  async handleOnlineStartMatch() {
    if (!this.onlineMode || this.online.role !== "host") return;
    this.el.btnOnlineStart.disabled = true;
    this.el.btnOnlineStart.textContent = "Starting…";
    try {
      await this.online.startMatch();
    } catch (err) {
      this.el.onlineLobbyStatus.textContent = err?.message || "Could not start match.";
    } finally {
      this.el.btnOnlineStart.disabled = false;
      this.el.btnOnlineStart.textContent = "Start Match";
    }
  }

  handleOnlineLobbyUpdate({ code, role, difficulty, seats }) {
    this.el.onlinePanelLocked.classList.add("hidden");
    this.el.onlineTabs.classList.add("hidden");
    this.el.onlinePanelHost.classList.add("hidden");
    this.el.onlinePanelJoin.classList.add("hidden");
    this.el.onlinePanelLobby.classList.remove("hidden");
    this.el.onlineLobbyCode.textContent = code || "----";
    const diffLabel = difficulty ? difficulty[0].toUpperCase() + difficulty.slice(1) : "Medium";
    this.el.onlineLobbyDiff.textContent = "Bots: " + diffLabel;

    const list = Array.isArray(seats) ? seats : [];
    const humanCount = list.filter((s) => s.isHuman).length;
    this.el.onlineLobbySeats.innerHTML = list
      .map((s) => {
        const isHost = s.seatIndex === 0;
        const label = s.isHuman
          ? (s.name || "Player")
          : "Open Seat (" + diffLabel + " Bot on Start)";
        const tag = isHost
          ? "Host"
          : s.isHuman
          ? (s.connected ? "Human" : "Reconnecting")
          : "Bot Slot";
        return '<div class="lobby-seat-row ' + (s.isHuman ? "is-human" : "") + '">' +
          '<span><strong>Seat ' + (s.seatIndex + 1) + ':</strong> ' + label + '</span>' +
          '<span class="lobby-seat-tag ' + (isHost ? "is-host" : "") + '">' + tag + '</span>' +
        '</div>';
      })
      .join("");

    if (role === "host") {
      this.el.btnOnlineStart.classList.remove("hidden");
      this.el.btnOnlineLeave.textContent = "Close Table";
      this.el.onlineLobbyStatus.textContent =
        humanCount + " of 4 human seats filled. Tap Start anytime (empty seats become bots).";
    } else {
      this.el.btnOnlineStart.classList.add("hidden");
      this.el.btnOnlineLeave.textContent = "Leave Table";
      this.el.onlineLobbyStatus.textContent = "Connected! Waiting for host to start the match…";
    }
    this.showScreen("online");
  }

  handleOnlineStateUpdate(view, meta) {
    if (!this.onlineMode || !view) return;
    this.onlineSeatIndex = meta.seatIndex;
    this.state = view;
    this.selectedIds.clear();

    if (view.turnCount !== this.onlineLastTurn) {
      if (this.onlineLastTurn >= 0 && view.lastEvent) {
        if (view.lastEvent.type === "pickup") sound.sfxPickup();
        else if (view.lastEvent.reset) sound.sfxJoker();
        else sound.sfxCard();
      }
      this.onlineLastTurn = view.turnCount;
    }

    if (meta.blindBanner) {
      this.showBlindBanner(meta.blindBanner);
    }

    if (view.phase === "finished") {
      this.el.setupModal.classList.add("hidden");
      if (!this.onlineFinishedShown) {
        this.onlineFinishedShown = true;
        sound.sfxWin();
        this.finishOnlineMatch();
      }
      return;
    }

    this.showScreen("table");
    this.renderTable();

    const me = view.players[this.onlineSeatIndex];
    if (view.phase === "setup" && me && !me.setupDone && me.dealt6.length === 6) {
      this.renderSetupModal();
      this.el.setupModal.classList.remove("hidden");
    } else {
      this.el.setupModal.classList.add("hidden");
    }
  }

  handleOnlineTableEnded(reason) {
    this.clearTimers();
    this.el.setupModal.classList.add("hidden");
    this.el.blindBanner.classList.add("hidden");
    this.el.onlineEndedMessage.textContent = reason || "Host disconnected — this online table has ended.";
    this.el.onlineEndedModal.classList.remove("hidden");
  }

  finishOnlineMatch() {
    const st = this.state;
    if (!st) return;
    const winner = st.players[st.winner];
    const secs = Math.max(1, Math.round(((st.finishedAt || Date.now()) - st.startedAt) / 1000));
    this.el.statsWinnerTitle.textContent = winner.name + " Claims the Throne!";
    this.el.statsMatchMeta.textContent = st.turnCount + " turns · " + secs + "s · Online Family Table";

    this.el.statsPickups.innerHTML = st.players
      .map((p, i) => {
        const total = st.stats.pickups[i] || 0;
        const strat = st.stats.strategicPickups[i] || 0;
        const cards = st.stats.cardsPickedUp[i] || 0;
        return '<div class="pickup-row ' + (i === st.winner ? "is-winner" : "") + '">' +
          '<span><strong>' + p.name + '</strong> ' + (i === st.winner ? "♛" : "") + '</span>' +
          '<span class="pickup-nums"><strong>' + total + '</strong> pickup' + (total === 1 ? "" : "s") +
          ' (' + strat + ' strategic · ' + cards + ' cards)</span>' +
        '</div>';
      })
      .join("");

    const hoards = (st.stats.hoardingMoments || []).slice(0, 5);
    this.el.statsHoarding.innerHTML =
      hoards.length > 0
        ? hoards.map((h) => "<li>Turn " + h.turn + ": " + h.text + "</li>").join("")
        : "<li>No strategic hoarding moments this match.</li>";

    const outplays = [...(st.stats.keyOutplays || [])].sort((a, b) => a.turn - b.turn).slice(-5);
    this.el.statsOutplays.innerHTML =
      outplays.length > 0
        ? outplays.map((o) => "<li>Turn " + o.turn + ": " + o.text + "</li>").join("")
        : "<li>Clean straight-line victory.</li>";

    this.showScreen("stats");
  }

  handleStartMatch() {
    const rawName = this.el.nameInput.value.trim() || "Player";
    const check = validateName(rawName);
    if (!check.ok) {
      this.el.nameError.textContent = check.reason;
      this.el.nameInput.focus();
      return;
    }
    this.el.nameError.textContent = "";
    this.settings.playerName = check.name;
    saveSettings({ playerName: check.name });

    this.onlineMode = false;
    this.onlineSeatIndex = 0;
    this.clearTimers();
    this.selectedIds.clear();
    this.setupChosenIds.clear();
    this.el.blindBanner.classList.add("hidden");

    const botAvatars = pickBotPortraits(3);
    const botNames = pickBotNamesForPortraits(botAvatars, check.name);

    this.state = createGame({
      playerNames: [check.name, ...botNames],
      difficulties: ["human", this.currentMode(), this.currentMode(), this.currentMode()],
      avatars: [null, ...botAvatars],
      config: {
        ...DEFAULT_CONFIG,
        playHandBeforeNextBlindFlip: this.settings.playHandBeforeNextBlindFlip,
        mode: this.currentMode(),
        hardLadder: Boolean(DEFAULT_CONFIG.hardLadder && this.currentMode() === "hard"),
        testBuildFeatures: {
          ...DEFAULT_CONFIG.testBuildFeatures,
          adaptiveLearning: Boolean(ADAPTIVE_LEARNING && this.settings.adaptiveLearning !== false),
        },
      },
    });

    this.showScreen("table");
    this.renderTable();

    // Animated shuffle before setup modal appears
    this.el.shuffleOverlay.classList.remove("hidden");
    sound.sfxShuffle();
    this.shuffleTimer = setTimeout(() => {
      this.el.shuffleOverlay.classList.add("hidden");
      this.renderSetupModal();
      this.el.setupModal.classList.remove("hidden");
    }, 850);
  }

  renderSetupModal() {
    if (!this.state) return;
    const dealt = this.state.players[this.mySeatIndex()].dealt6;
    this.el.setupCards.innerHTML = "";
    for (const card of dealt) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "setup-card-btn" + (this.setupChosenIds.has(card.id) ? " chosen" : "");
      btn.innerHTML = renderCardFaceSVG(card);
      btn.addEventListener("click", () => {
        if (this.setupChosenIds.has(card.id)) {
          this.setupChosenIds.delete(card.id);
        } else if (this.setupChosenIds.size < 3) {
          this.setupChosenIds.add(card.id);
        }
        sound.sfxCard();
        this.renderSetupModal();
      });
      this.el.setupCards.appendChild(btn);
    }
    this.el.setupCount.textContent = `${this.setupChosenIds.size} / 3 face down`;
    this.el.btnSetupConfirm.disabled = this.setupChosenIds.size !== 3;
  }

  scheduleNextTurn() {
    if (!this.state || this.state.phase !== "playing") return;
    const curr = this.state.currentPlayer;
    if (curr === 0) return; // Wait for human input

    clearTimeout(this.botTimer);
    this.botTimer = setTimeout(() => {
      if (!this.state || this.state.phase !== "playing" || this.state.currentPlayer !== curr) return;
      const bot = this.state.players[curr];
      const ladder = loadLadderState(this.state.config);
      const hardMode = this.state.config.mode === "hard" && this.state.players.filter((p) => !p.isHuman).every((p) => p.difficulty === "hard");
      const view = buildBotView(this.state, curr);
      const ladderTier = hardMode ? (ladder.tier || 0) : 0;
      const seatLoopGuard = getSeatLoopGuard(this.state, curr);
      let botOpts = { ladderTier, seatLoopGuard };
      /* INTERNAL_ONLY_START */
      const learningActive = Boolean(ADAPTIVE_LEARNING && view?.config?.testBuildFeatures?.adaptiveLearning);
      const myWeights = learningActive ? deepFreeze(loadBotWeights(bot.difficulty, curr)) : null;
      botOpts = { ladderTier, seatLoopGuard, weights: myWeights };
      /* INTERNAL_ONLY_END */
      const { action, choices } = chooseBotActionGuardedFromView(view, bot.difficulty, botOpts);
      /* INTERNAL_ONLY_START */
      if (learningActive && Array.isArray(choices)) {
        for (const c of choices) recordBotChoice(this.state, curr, c.key, c.taken);
      }
      if (ADAPTIVE_LEARNING && this.state && !this.state._skipMoveLog) {
        recordBotMoveLog(this.state, view, bot.difficulty, ladderTier, botLegalPlays(view), action);
      }
      /* INTERNAL_ONLY_END */
      this.executeAction(curr, action);
    }, 620);
  }

  executeAction(playerIndex, action) {
    try {
      applyAction(this.state, playerIndex, action);
    } catch (err) {
      if (this.el.eventTicker) {
        this.el.eventTicker.textContent = formatPlayerError(err);
      }
      this.renderHumanDock();
      return false;
    }
    this.selectedIds.clear();

    if (action.type === "pickup") sound.sfxPickup();
    else if (this.state.lastEvent?.reset) sound.sfxJoker();
    else sound.sfxCard();

    if (this.state.lastBlindFlip) {
      this.showBlindBanner(this.state.lastBlindFlip);
    }

    this.renderTable();

    if (this.state.phase === "finished") {
      sound.sfxWin();
      this.finishMatch();
      return;
    }

    this.scheduleNextTurn();
  }

  showBlindBanner(info) {
    const b = this.el.blindBanner;
    b.classList.remove("hidden", "miss");
    if (!info.beat) b.classList.add("miss");
    const title = info.beat ? "BLIND FLIP — BEAT!" : "BLIND FLIP — MISSED!";
    const sub = info.beat
      ? `${info.playerName} flipped ${cardShortName(info.card)}${info.against ? " and beat the previous top play" : ""}`
      : `${info.playerName} flipped ${cardShortName(info.card)} and picked up ${info.pickedCount} cards`;
    b.innerHTML = `
      <div class="blind-banner-title">${title}</div>
      <div class="blind-banner-card">${renderCardFaceSVG(info.card)}</div>
      <div class="blind-banner-sub">${sub}</div>
    `;
    clearTimeout(this.blindTimer);
    this.blindTimer = setTimeout(() => {
      b.classList.add("hidden");
      b.innerHTML = "";
    }, 1850);
  }

  handleHumanPickup() {
    const mySeat = this.mySeatIndex();
    if (!this.state || this.state.phase !== "playing" || this.state.currentPlayer !== mySeat) return;
    if (this.state.pile.length === 0) return;
    if (this.onlineMode) {
      this.online.submitPlayerAction({ type: "pickup" });
      return;
    }
    this.executeAction(0, { type: "pickup" });
  }

  buildHumanPlayAction() {
    if (!this.state || this.state.phase !== "playing" || this.selectedIds.size === 0) return null;
    const mySeat = this.mySeatIndex();
    const zone = getActiveZone(this.state, mySeat);
    const p = this.state.players[mySeat];
    const handChosen = p.hand.filter((c) => this.selectedIds.has(c.id));
    const upChosen = p.faceUp.filter((c) => this.selectedIds.has(c.id));
    if (upChosen.length > 0 && zone === "hand") {
      return {
        type: "play",
        zone: "hand",
        rank: (handChosen[0] || upChosen[0]).rank,
        cardIds: handChosen.map((c) => c.id),
        faceUpCardIds: upChosen.map((c) => c.id),
      };
    }
    const playZone = zone === "faceUp" ? "faceUp" : "hand";
    const source = playZone === "hand" ? p.hand : p.faceUp;
    const chosen = source.filter((c) => this.selectedIds.has(c.id));
    if (chosen.length === 0) return null;
    return {
      type: "play",
      zone: playZone,
      rank: chosen[0].rank,
      cardIds: chosen.map((c) => c.id),
    };
  }

  handleHumanPlay() {
    const mySeat = this.mySeatIndex();
    if (!this.state || this.state.phase !== "playing" || this.state.currentPlayer !== mySeat) return;
    const action = this.buildHumanPlayAction();
    if (!action) return;
    if (this.onlineMode) {
      this.selectedIds.clear();
      this.online.submitPlayerAction(action);
      return;
    }
    this.executeAction(0, action);
  }

  handleHumanBlindFlip(slotIndex) {
    const mySeat = this.mySeatIndex();
    if (!this.state || this.state.phase !== "playing" || this.state.currentPlayer !== mySeat) return;
    const zone = getActiveZone(this.state, mySeat);
    if (zone !== "faceDown" && zone !== "hand_or_blind") return;
    if (this.onlineMode) {
      this.online.submitPlayerAction({ type: "blindFlip", slotIndex });
      return;
    }
    this.executeAction(0, { type: "blindFlip", slotIndex });
  }

  toggleSelectCard(card, zoneCards, isFaceUp = false) {
    const mySeat = this.mySeatIndex();
    if (this.selectedIds.has(card.id)) {
      this.selectedIds.delete(card.id);
    } else {
      // Only allow same-rank multi-select (Rule 6)
      const me = this.state ? this.state.players[mySeat] : null;
      const pool = me ? [...me.hand, ...me.faceUp] : zoneCards;
      const existing = pool.find((c) => this.selectedIds.has(c.id));
      if (existing && existing.rank !== card.rank) {
        this.selectedIds.clear();
      }
      this.selectedIds.add(card.id);
      // Combined finishing play (t3599u): picking a matching face-up card while
      // the draw pile is empty automatically raises every hand card of that rank.
      if (isFaceUp && this.state && this.state.drawPile.length === 0 && getActiveZone(this.state, mySeat) === "hand") {
        for (const hc of this.state.players[mySeat].hand) {
          if (hc.rank === card.rank) this.selectedIds.add(hc.id);
        }
        for (const uc of this.state.players[mySeat].faceUp) {
          if (uc.rank === card.rank) this.selectedIds.add(uc.id);
        }
      }
    }
    this.renderHumanDock();
  }

  renderTable() {
    if (!this.state) return;
    const st = this.state;
    const mySeat = this.mySeatIndex();
    const currPlayer = st.players[st.currentPlayer];
    this.el.hudTurnBadge.textContent =
      st.phase === "setup"
        ? "Setup Phase"
        : st.currentPlayer === mySeat
        ? "Your Turn"
        : `${currPlayer.name}'s Turn`;

    // Render 3 opponent seats clockwise from this player's seat
    for (let slot = 1; slot <= 3; slot++) {
      this.renderBotSeat((mySeat + slot) % 4, slot);
    }

    // Draw pile
    this.el.drawCount.textContent = String(st.drawPile.length);
    this.el.drawStack.innerHTML =
      st.drawPile.length > 0 ? renderCardBackSVG() : `<div class="draw-empty">Empty</div>`;

    // Play pile
    const top = getPileTop(st);
    if (st.pile.length === 0) {
      this.el.pileStack.innerHTML = `<div class="pile-empty">Lead Any Card</div>`;
      this.el.pileStack.style.setProperty("--play-count", "1");
      this.el.pileStatus.textContent = "Open Table";
      this.el.pileStatus.classList.remove("reset");
    } else {
      // Only the current top play is public; never render earlier plays.
      const count = Math.max(1, Math.min(st.pile.length, Number(st.topPlayCount) || 1));
      const visible = st.pile.slice(-count);
      this.el.pileStack.style.setProperty("--play-count", String(count));
      this.el.pileStack.innerHTML = visible
        .map((c) => `<div class="pile-card-layer">${renderCardFaceSVG(c)}</div>`)
        .join("");
      if (top.isJoker) {
        this.el.pileStatus.textContent = `Pile (${st.pile.length}) · ${top.jokerName} Joker · Reset!`;
        this.el.pileStatus.classList.add("reset");
      } else {
        this.el.pileStatus.textContent = `Pile (${st.pile.length}) · Beat ${cardShortName(top)}`;
        this.el.pileStatus.classList.remove("reset");
      }
    }

    this.el.eventTicker.textContent = st.lastEvent?.text || "Arrange your 3 blind cards to begin.";
    this.renderHumanDock();
  }

  renderBotSeat(idx, slot = idx) {
    const p = this.state.players[idx];
    const container = this.el.seats[slot];
    const isActive = this.state.phase === "playing" && this.state.currentPlayer === idx;
    container.classList.toggle("is-active", isActive);

    const stacks = [];
    const totalSlots = Math.max(p.faceDown.length, p.faceUp.length);
    for (let s = 0; s < totalSlots; s++) {
      const hasDown = s < p.faceDown.length;
      const upCard = p.faceUp[s] || null;
      stacks.push(`
        <div class="mini-stack">
          ${hasDown ? renderCardBackSVG() : ""}
          ${upCard ? `<div class="stack-top">${renderCardFaceSVG(upCard)}</div>` : ""}
        </div>
      `);
    }

    container.innerHTML = `
      <div class="seat-badge seat-portrait-badge">
        <span class="seat-name">${p.name}</span>
        ${renderOpponentPortrait(p.avatar, p.name, isActive)}
        <div class="seat-info">
          <span class="seat-sub">${p.isHuman ? (p.botControlled ? "Bot sub" : (p.connected === false ? "Away" : "Player")) : (DIFF_LABELS[p.difficulty] || "Bot")} · ${p.hand.length} in hand</span>
        </div>
      </div>
      <div class="seat-cards-row">${stacks.join("")}</div>
    `;
  }

  renderHumanDock() {
    if (!this.state) return;
    const mySeat = this.mySeatIndex();
    const p = this.state.players[mySeat];
    const top = getPileTop(this.state);
    const isMyTurn = this.state.phase === "playing" && this.state.currentPlayer === mySeat;
    const zone = getActiveZone(this.state, mySeat);

    this.el.humanName.textContent = p.name;
    const zoneLabelMap = {
      hand: `Hand (${p.hand.length})`,
      faceUp: "Face-Up Table",
      faceDown: "Blind Flip!",
      hand_or_blind: "Hand or Blind",
      out: "Winner",
    };
    this.el.humanZoneTag.textContent =
      this.state.phase === "setup" ? "Setup" : (zoneLabelMap[zone] || "Hand");

    if (!isMyTurn) {
      this.el.humanHint.textContent =
        this.state.phase === "setup" ? (p.setupDone ? "Waiting for other players…" : "Choose 3 face-down cards") : (this.onlineMode ? "Waiting for turn…" : "Waiting for bots…");
    } else if (zone === "faceDown") {
      this.el.humanHint.textContent = "Tap a face-down card to flip blind!";
    } else if (zone === "faceUp") {
      this.el.humanHint.textContent = "Play from your face-up cards (or Pick Up)";
    } else {
      this.el.humanHint.textContent = top
        ? top.isJoker
          ? "Joker reset! Play any card or Pick Up"
          : `Beat ${cardShortName(top)} or Pick Up`
        : "Lead any card (or set)";
    }

    // Table slots (3 stacks: faceDown + faceUp)
    this.el.humanTableSlots.innerHTML = "";
    this.el.humanTableSlots.classList.toggle("compact", p.hand.length > 8);
    const slotCount = Math.max(3, p.faceDown.length, p.faceUp.length);
    for (let i = 0; i < slotCount; i++) {
      const slot = document.createElement("div");
      slot.className = "table-slot";
      const hasDown = i < p.faceDown.length;
      const upCard = p.faceUp[i] || null;

      if (hasDown) {
        const downBtn = document.createElement("button");
        downBtn.type = "button";
        const canBlind = isMyTurn && !upCard && (zone === "faceDown" || zone === "hand_or_blind");
        downBtn.className = "slot-card face-down" + (canBlind ? " blind-ready" : "");
        downBtn.innerHTML = renderCardBackSVG();
        downBtn.disabled = !canBlind;
        if (canBlind) {
          downBtn.addEventListener("click", () => this.handleHumanBlindFlip(i));
        }
        slot.appendChild(downBtn);
      }

      if (upCard) {
        const upBtn = document.createElement("button");
        upBtn.type = "button";
        const handHasRank = p.hand.some((c) => c.rank === upCard.rank);
        const comboUp = isMyTurn && this.state.drawPile.length === 0 && zone === "hand" && handHasRank && canBeat(upCard.rank, top);
        const canPlayUp = (isMyTurn && zone === "faceUp" && canBeat(upCard.rank, top)) || comboUp;
        const sel = this.selectedIds.has(upCard.id);
        upBtn.className = "slot-card face-up" + (sel ? " selected" : "");
        upBtn.innerHTML = renderCardFaceSVG(upCard);
        upBtn.disabled = !canPlayUp;
        if (canPlayUp) {
          upBtn.addEventListener("click", () => this.toggleSelectCard(upCard, p.faceUp, true));
        }
        slot.appendChild(upBtn);
      }
      this.el.humanTableSlots.appendChild(slot);
    }

    // Hand cards
    this.el.humanHand.innerHTML = "";
    const handButtons = [];
    for (const card of p.hand) {
      const btn = document.createElement("button");
      btn.type = "button";
      const playable = isMyTurn && (zone === "hand" || zone === "hand_or_blind") && canBeat(card.rank, top);
      const sel = this.selectedIds.has(card.id);
      btn.className = "hand-card-btn" + (sel ? " selected" : "") + (!playable && isMyTurn ? " unplayable" : "");
      btn.innerHTML = renderCardFaceSVG(card);
      btn.disabled = !playable;
      if (playable) {
        btn.addEventListener("click", () => this.toggleSelectCard(card, p.hand));
      }
      btn.dataset.cardId = card.id;
      btn.setAttribute("aria-pressed", sel ? "true" : "false");
      btn.setAttribute("aria-label", card.isJoker ? `${card.jokerName} Joker` : `${rankLabel(card.rank)} ${card.suit}`);
      handButtons.push(btn);
    }
    this.layoutHand(handButtons);

    // Action buttons
    // Rule 8: Pick Up Pile is ALWAYS enabled on human's turn when pile is non-empty!
    this.el.btnPickup.disabled = !(isMyTurn && this.state.pile.length > 0);
    this.el.btnPickup.textContent =
      this.state.pile.length > 0 ? `Pick Up Pile (${this.state.pile.length})` : "Pick Up Pile";

    const selCount = this.selectedIds.size;
    const candidateAction = isMyTurn ? this.buildHumanPlayAction() : null;
    const legalPlay = Boolean(candidateAction && isLegalAction(this.state, mySeat, candidateAction));
    this.el.btnPlayCards.disabled = !legalPlay;
    if (selCount > 0 && !legalPlay) {
      this.el.btnPlayCards.textContent =
        (candidateAction && getDisabledPlayHint(this.state, mySeat, candidateAction)) || "Move Not Allowed";
    } else if (selCount > 0) {
      const activeCards = zone === "faceUp" ? p.faceUp : [...p.hand, ...p.faceUp];
      const first = activeCards.find((c) => this.selectedIds.has(c.id));
      const lbl = first ? (first.isJoker ? `${first.jokerName} Joker` : rankLabel(first.rank)) : "";
      this.el.btnPlayCards.textContent = selCount > 1 ? `Play ${selCount}× ${lbl}` : `Play ${lbl}`;
    } else {
      this.el.btnPlayCards.textContent = zone === "faceDown" ? "Tap Blind Card" : "Play Selected";
    }
  }

  // Lay out the hand in rows. Overlapping cards always leave at least 44 px
  // of every card visible, and every card stays inside the hand area.
  // Build 2 Version 4 fix: the hand is always ONE row inside the hand zone.
  // Cards fan with at least 44 px of each card visible; when even that does not
  // fit, the row keeps a 44 px step and scrolls horizontally. The hand therefore
  // never grows taller and never takes height away from the table.
  layoutHand(buttons) {
    const hand = this.el.humanHand;
    const n = buttons.length;
    this.el.screenTable.classList.remove("large-hand");
    hand.classList.remove("hand-scroll");
    if (n === 0) return;
    const cs = getComputedStyle(hand);
    let avail = hand.clientWidth - parseFloat(cs.paddingLeft || "0") - parseFloat(cs.paddingRight || "0");
    if (!avail || avail <= 0) avail = Math.min(window.innerWidth, 520) - 24;
    avail = Math.floor(avail);

    const fitsPlain = n * 62 + (n - 1) * 4 <= avail;
    const width = fitsPlain ? 62 : 52;
    const height = fitsPlain ? 88 : 80;
    const minStep = 44;
    let step = width + 4;
    let scrolls = false;
    if (!fitsPlain && n > 1) {
      const fitted = Math.floor((avail - width) / (n - 1));
      if (fitted >= minStep) step = Math.min(width + 4, fitted);
      else { step = minStep; scrolls = true; }
    }
    hand.classList.toggle("hand-scroll", scrolls);

    const row = document.createElement("div");
    row.className = "hand-row";
    buttons.forEach((btn, c) => {
      btn.style.position = "relative";
      btn.style.zIndex = String(c + 1);
      btn.style.width = width + "px";
      btn.style.height = height + "px";
      btn.style.marginLeft = c === 0 ? "0" : (step - width) + "px";
      row.appendChild(btn);
    });
    hand.appendChild(row);
  }

  finishMatch() {
    const st = this.state;
    const winner = st.players[st.winner];
    const secs = Math.max(1, Math.round(((st.finishedAt || Date.now()) - st.startedAt) / 1000));

    // Strictly on-device summary save
    saveMatchSummaryLocal({
      winner: winner.name,
      winnerIsHuman: winner.isHuman,
      turns: st.turnCount,
      durationSec: secs,
      pickups: st.players.map((p, i) => ({
        name: p.name,
        total: st.stats.pickups[i],
        strategic: st.stats.strategicPickups[i],
      })),
    });

    // Live Hard ladder: records only Hard mode matches.
    const hardMode = st.config.mode === "hard" && st.players.filter((p) => !p.isHuman).every((p) => p.difficulty === "hard");
    const ladderAfter = hardMode ? recordLadderOutcome(winner.isHuman, st.config) : null;
    /* INTERNAL_ONLY_START */
    if (ADAPTIVE_LEARNING) {
      updateBotLearningAfterMatch(st);
      recordAnonymousMatchStats(st, ladderAfter?.tier || 0);
    }
    /* INTERNAL_ONLY_END */

    this.el.statsWinnerTitle.textContent = `${winner.name} Claims the Throne!`;
    this.el.statsMatchMeta.textContent = `${st.turnCount} turns · ${secs}s · Single-Player Table`;

    this.el.statsPickups.innerHTML = st.players
      .map((p, i) => {
        const total = st.stats.pickups[i];
        const strat = st.stats.strategicPickups[i];
        const cards = st.stats.cardsPickedUp[i];
        return `
          <div class="pickup-row ${i === st.winner ? "is-winner" : ""}">
            <span><strong>${p.name}</strong> ${i === st.winner ? "♛" : ""}</span>
            <span class="pickup-nums"><strong>${total}</strong> pickup${total === 1 ? "" : "s"} (${strat} strategic · ${cards} cards)</span>
          </div>
        `;
      })
      .join("");

    // Oldest first, same order as Key Outplays.
    const hoards = st.stats.hoardingMoments.slice(0, 5);
    this.el.statsHoarding.innerHTML =
      hoards.length > 0
        ? hoards.map((h) => `<li>Turn ${h.turn}: ${h.text}</li>`).join("")
        : "<li>No strategic hoarding moments this match.</li>";

    // Oldest first (chronological), matching Hoarding Moments.
    const outplays = [...st.stats.keyOutplays].sort((a, b) => a.turn - b.turn).slice(-5);
    this.el.statsOutplays.innerHTML =
      outplays.length > 0
        ? outplays.map((o) => `<li>Turn ${o.turn}: ${o.text}</li>`).join("")
        : "<li>Clean straight-line victory.</li>";

    this.showScreen("stats");
  }
}
