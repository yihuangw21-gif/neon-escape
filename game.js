(() => {
  "use strict";

  const CONFIG = Object.freeze({
    storage: {
      best: "neon-escape-best-v1",
      muted: "neon-escape-muted-v1",
    },
    player: {
      radius: 14,
      speed: 285,
      response: 13,
      dashSpeed: 760,
      dashDuration: 0.23,
      dashCooldown: 1.2,
      edgePadding: 14,
    },
    enemies: {
      firstSpawnDelay: 0.55,
      spawnMargin: 42,
      referenceArea: 960 * 720,
      minimumAreaScale: 0.72,
      chargerCap: 0.16,
      interceptorCap: 0.32,
      difficulty: [
        { time: 0, interval: 1.15, speed: 1, cap: 12 },
        { time: 30, interval: 1.02, speed: 1.04, cap: 20 },
        { time: 75, interval: 0.86, speed: 1.1, cap: 28 },
        { time: 120, interval: 0.74, speed: 1.18, cap: 34 },
        { time: 180, interval: 0.65, speed: 1.28, cap: 38 },
        { time: 240, interval: 0.6, speed: 1.36, cap: 42 },
        { time: 300, interval: 0.6, speed: 1.42, cap: 42 },
      ],
    },
    pickups: {
      crystalInterval: [4.2, 6.1],
      powerIntervalEarly: [15, 19],
      powerIntervalLate: [13, 17],
      crystalLifetime: 11,
      powerLifetime: 15,
      maximumCrystals: 3,
      maximumPowerups: 2,
      slowDuration: 7,
      slowFactor: 0.55,
    },
    combo: {
      baseWindow: 3.5,
      grazePoints: 25,
      crystalPoints: 100,
      grazeFlux: 8,
      crystalFlux: 22,
      grazeInnerGap: 6,
      grazeOuterGap: 30,
    },
    overdrive: {
      maximumFlux: 100,
      baseDuration: 4,
      speedMultiplier: 1.12,
      dashRecoveryMultiplier: 2,
    },
    milestones: {
      upgradeTimes: [60, 120, 180, 240, 300],
      repeatStart: 360,
      repeatInterval: 60,
      repeatScore: 500,
      resumeInvulnerability: 1.2,
      spawnSuppression: 2,
    },
    effects: {
      maximumParticles: 260,
      maximumTrailPoints: 24,
      maximumFloaters: 8,
    },
  });

  const UPGRADE_DEFINITIONS = Object.freeze([
    {
      id: "speed",
      title: "脉冲推进",
      description: "移动速度 +8%",
      maxTier: 3,
      apply: (game) => { game.playerSpeedMultiplier *= 1.08; },
    },
    {
      id: "dashCooldown",
      title: "相位回收",
      description: "冲刺冷却 -10%",
      maxTier: 3,
      apply: (game) => { game.dashCooldownMultiplier *= 0.9; },
    },
    {
      id: "dashDuration",
      title: "延展核心",
      description: "冲刺时间 +0.04s",
      maxTier: 2,
      apply: (game) => { game.dashDurationBonus += 0.04; },
    },
    {
      id: "magnet",
      title: "磁力场",
      description: "拾取范围 +55px",
      maxTier: 2,
      apply: (game) => { game.magnetRadius += 55; },
    },
    {
      id: "comboWindow",
      title: "连击缓存",
      description: "连击窗口 +0.75s",
      maxTier: 2,
      apply: (game) => { game.comboWindowBonus += 0.75; },
    },
    {
      id: "overdriveDuration",
      title: "超载矩阵",
      description: "超载时间 +1s",
      maxTier: 2,
      apply: (game) => { game.overdriveDurationBonus += 1; },
    },
    {
      id: "shieldCapacity",
      title: "护盾电容",
      description: "护盾容量提升并补充1层",
      maxTier: 1,
      apply: (game) => {
        game.maximumShieldCharges = 2;
        game.shieldCharges = Math.min(game.maximumShieldCharges, game.shieldCharges + 1);
      },
    },
  ]);

  const byId = (...ids) => ids.map((id) => document.getElementById(id)).find(Boolean) || null;
  const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
  const lerp = (start, end, amount) => start + (end - start) * amount;
  const randomBetween = (min, max) => min + Math.random() * (max - min);

  function interpolateDifficulty(elapsed) {
    const nodes = CONFIG.enemies.difficulty;
    if (elapsed <= nodes[0].time) return { ...nodes[0] };

    for (let index = 1; index < nodes.length; index += 1) {
      const next = nodes[index];
      if (elapsed <= next.time) {
        const previous = nodes[index - 1];
        const progress = (elapsed - previous.time) / (next.time - previous.time);
        return {
          time: elapsed,
          interval: lerp(previous.interval, next.interval, progress),
          speed: lerp(previous.speed, next.speed, progress),
          cap: lerp(previous.cap, next.cap, progress),
        };
      }
    }

    return { ...nodes[nodes.length - 1] };
  }

  function comboMultiplier(count) {
    if (count >= 15) return 5;
    if (count >= 10) return 4;
    if (count >= 6) return 3;
    if (count >= 3) return 2;
    return 1;
  }
  const distanceSquared = (a, b) => {
    const dx = a.x - b.x;
    const dy = a.y - b.y;
    return dx * dx + dy * dy;
  };

  function normalize(x, y, fallbackX = 0, fallbackY = -1) {
    const length = Math.hypot(x, y);
    if (length < 0.0001) {
      return { x: fallbackX, y: fallbackY, length: 0 };
    }
    return { x: x / length, y: y / length, length };
  }

  function formatTime(seconds) {
    const wholeSeconds = Math.max(0, Math.floor(seconds));
    const minutes = Math.floor(wholeSeconds / 60).toString().padStart(2, "0");
    const remainder = (wholeSeconds % 60).toString().padStart(2, "0");
    return `${minutes}:${remainder}`;
  }

  class SafeStorage {
    get(key, fallback) {
      try {
        const value = window.localStorage.getItem(key);
        return value === null ? fallback : value;
      } catch {
        return fallback;
      }
    }

    set(key, value) {
      try {
        window.localStorage.setItem(key, String(value));
      } catch {
        // Storage is optional; gameplay continues when it is blocked.
      }
    }
  }

  class SynthAudio {
    constructor(muted) {
      this.context = null;
      this.master = null;
      this.muted = muted;
    }

    unlock() {
      if (this.muted) return;

      const AudioContextClass = window.AudioContext || window.webkitAudioContext;
      if (!AudioContextClass) return;

      if (!this.context) {
        try {
          this.context = new AudioContextClass();
          this.master = this.context.createGain();
          this.master.gain.value = 0.7;
          this.master.connect(this.context.destination);
        } catch {
          this.context = null;
          this.master = null;
          return;
        }
      }

      if (this.context.state === "suspended") {
        this.context.resume().catch(() => {});
      }
    }

    setMuted(muted) {
      this.muted = muted;
      if (!muted) this.unlock();
      if (this.master && this.context) {
        this.master.gain.setTargetAtTime(muted ? 0 : 0.7, this.context.currentTime, 0.01);
      }
    }

    tone({ frequency, endFrequency = frequency, duration = 0.12, type = "sine", volume = 0.08, delay = 0 }) {
      if (this.muted || !this.context || !this.master) return;

      const now = this.context.currentTime + delay;
      const oscillator = this.context.createOscillator();
      const gain = this.context.createGain();
      oscillator.type = type;
      oscillator.frequency.setValueAtTime(Math.max(40, frequency), now);
      oscillator.frequency.exponentialRampToValueAtTime(Math.max(40, endFrequency), now + duration);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, volume), now + 0.008);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
      oscillator.connect(gain);
      gain.connect(this.master);
      oscillator.start(now);
      oscillator.stop(now + duration + 0.02);
    }

    dash() {
      this.tone({ frequency: 210, endFrequency: 760, duration: 0.16, type: "sawtooth", volume: 0.055 });
    }

    crystal() {
      this.tone({ frequency: 620, endFrequency: 980, duration: 0.1, type: "triangle", volume: 0.07 });
      this.tone({ frequency: 930, endFrequency: 1320, duration: 0.12, type: "sine", volume: 0.045, delay: 0.055 });
    }

    graze() {
      this.tone({ frequency: 360, endFrequency: 680, duration: 0.075, type: "triangle", volume: 0.035 });
    }

    powerup() {
      this.tone({ frequency: 280, endFrequency: 720, duration: 0.22, type: "triangle", volume: 0.065 });
      this.tone({ frequency: 420, endFrequency: 920, duration: 0.2, type: "sine", volume: 0.045, delay: 0.08 });
    }

    overdrive() {
      this.tone({ frequency: 180, endFrequency: 780, duration: 0.32, type: "sawtooth", volume: 0.06 });
      this.tone({ frequency: 520, endFrequency: 1040, duration: 0.28, type: "triangle", volume: 0.05, delay: 0.08 });
    }

    upgrade() {
      this.tone({ frequency: 340, endFrequency: 680, duration: 0.18, type: "triangle", volume: 0.055 });
      this.tone({ frequency: 510, endFrequency: 920, duration: 0.2, type: "sine", volume: 0.04, delay: 0.08 });
    }

    shieldBreak() {
      this.tone({ frequency: 520, endFrequency: 120, duration: 0.24, type: "square", volume: 0.055 });
    }

    hit() {
      this.tone({ frequency: 180, endFrequency: 48, duration: 0.42, type: "sawtooth", volume: 0.09 });
      this.tone({ frequency: 90, endFrequency: 42, duration: 0.5, type: "square", volume: 0.045, delay: 0.04 });
    }
  }

  class NeonEscapeGame {
    constructor() {
      this.dom = {
        canvas: byId("game-canvas", "gameCanvas"),
        hud: byId("hud"),
        score: byId("score-value", "scoreValue"),
        best: byId("best-value", "bestValue"),
        time: byId("time-value", "timeValue"),
        dashFill: byId("dash-fill", "dashMeter"),
        dashLabel: byId("dash-label"),
        powerup: byId("powerup-status", "powerupStatus"),
        combo: byId("combo-status"),
        fluxFill: byId("flux-fill"),
        fluxLabel: byId("flux-label"),
        startScreen: byId("start-screen", "startScreen"),
        pauseScreen: byId("pause-screen", "pauseScreen"),
        gameOverScreen: byId("gameover-screen", "gameOverScreen"),
        upgradeScreen: byId("upgrade-screen"),
        upgradeOptions: byId("upgrade-options"),
        upgradeKicker: byId("upgrade-kicker"),
        startButton: byId("start-button", "startButton"),
        resumeButton: byId("resume-button", "resumeButton"),
        restartButton: byId("restart-button", "restartButton"),
        pauseButton: byId("pause-button", "pauseButton"),
        muteButton: byId("mute-button", "muteButton"),
        finalScore: byId("final-score", "finalScore"),
        finalBest: byId("final-best", "finalBest"),
        newRecord: byId("new-record"),
        joystick: byId("joystick-zone", "joystick"),
        joystickBase: byId("joystick-base"),
        joystickKnob: byId("joystick-knob", "joystickKnob"),
        dashButton: byId("dash-button", "dashButton"),
        liveRegion: byId("live-region"),
      };

      if (!this.dom.canvas) {
        throw new Error("Missing game canvas.");
      }

      this.context = this.dom.canvas.getContext("2d", { alpha: false });
      if (!this.context) {
        throw new Error("Canvas 2D is not supported.");
      }

      this.storage = new SafeStorage();
      const storedBest = Number.parseInt(this.storage.get(CONFIG.storage.best, "0"), 10);
      this.bestScore = Number.isFinite(storedBest) && storedBest > 0 ? storedBest : 0;
      this.muted = this.storage.get(CONFIG.storage.muted, "false") === "true";
      this.audio = new SynthAudio(this.muted);

      this.state = "ready";
      this.width = 1;
      this.height = 1;
      this.dpr = 1;
      this.ambientTime = 0;
      this.lastFrameTime = performance.now();
      this.keys = new Set();
      this.touchVector = { x: 0, y: 0 };
      this.joystickPointerId = null;
      this.joystickAnchor = null;
      this.stars = [];
      this.boundLoop = (time) => this.loop(time);

      this.bindEvents();
      this.resize();
      this.resetWorld();
      this.setState("ready");
      this.updateMuteButton();
      requestAnimationFrame(this.boundLoop);
    }

    bindEvents() {
      window.addEventListener("resize", () => this.resize(), { passive: true });
      window.addEventListener("orientationchange", () => {
        this.clearInput();
        window.setTimeout(() => this.resize(), 80);
      }, { passive: true });

      window.addEventListener("keydown", (event) => this.handleKeyDown(event));
      window.addEventListener("keyup", (event) => this.handleKeyUp(event));
      window.addEventListener("blur", () => {
        this.clearInput();
        if (this.state === "running") this.pause(true);
      });

      document.addEventListener("visibilitychange", () => {
        if (document.hidden) {
          this.clearInput();
          if (this.state === "running") this.pause(true);
        }
      });

      this.dom.startButton?.addEventListener("click", () => this.start());
      this.dom.restartButton?.addEventListener("click", () => this.start());
      this.dom.resumeButton?.addEventListener("click", () => this.resume());
      this.dom.pauseButton?.addEventListener("click", () => {
        if (this.state === "running") this.pause(false);
        else if (this.state === "paused") this.resume();
      });
      this.dom.muteButton?.addEventListener("click", () => this.toggleMute());

      if (this.dom.dashButton) {
        this.dom.dashButton.addEventListener("pointerdown", (event) => {
          event.preventDefault();
          this.audio.unlock();
          this.requestDash();
        });
      }

      this.bindJoystick();
    }

    bindJoystick() {
      const zone = this.dom.joystick;
      if (!zone) return;

      zone.addEventListener("pointerdown", (event) => {
        if (this.joystickPointerId !== null) return;
        event.preventDefault();
        this.audio.unlock();
        this.joystickPointerId = event.pointerId;
        zone.setPointerCapture?.(event.pointerId);
        const rect = zone.getBoundingClientRect();
        const baseSize = this.dom.joystickBase?.offsetWidth || 152;
        const radius = baseSize / 2;
        const localX = clamp(event.clientX - rect.left, radius, Math.max(radius, rect.width - radius));
        const localY = clamp(event.clientY - rect.top, radius, Math.max(radius, rect.height - radius));
        this.joystickAnchor = { x: event.clientX, y: event.clientY };
        if (this.dom.joystickBase) {
          this.dom.joystickBase.style.setProperty("--joystick-x", `${localX.toFixed(1)}px`);
          this.dom.joystickBase.style.setProperty("--joystick-y", `${localY.toFixed(1)}px`);
          this.dom.joystickBase.dataset.active = "true";
        }
        this.touchVector.x = 0;
        this.touchVector.y = 0;
        this.moveJoystickKnob(0, 0);
      });

      zone.addEventListener("pointermove", (event) => {
        if (event.pointerId !== this.joystickPointerId) return;
        event.preventDefault();
        this.updateJoystick(event);
      });

      const release = (event) => {
        if (event.pointerId !== this.joystickPointerId) return;
        this.resetJoystick();
      };

      zone.addEventListener("pointerup", release);
      zone.addEventListener("pointercancel", release);
      zone.addEventListener("lostpointercapture", release);
    }

    updateJoystick(event) {
      if (!this.joystickAnchor) return;

      const baseRect = this.dom.joystickBase?.getBoundingClientRect();
      const knobRect = this.dom.joystickKnob?.getBoundingClientRect();
      const radius = Math.max(1, (baseRect?.width || 152) / 2);
      const rawX = event.clientX - this.joystickAnchor.x;
      const rawY = event.clientY - this.joystickAnchor.y;
      const direction = normalize(rawX, rawY, 0, 0);
      const travel = direction.length / radius;
      const adjustedStrength = clamp((travel - 0.08) / (0.65 - 0.08), 0, 1);
      const maximumVisualTravel = Math.max(12, radius - (knobRect?.width || 62) / 2 - 6);

      this.touchVector.x = direction.x * adjustedStrength;
      this.touchVector.y = direction.y * adjustedStrength;
      this.moveJoystickKnob(
        direction.x * adjustedStrength * maximumVisualTravel,
        direction.y * adjustedStrength * maximumVisualTravel,
      );
    }

    moveJoystickKnob(x, y) {
      if (!this.dom.joystickKnob) return;
      this.dom.joystickKnob.style.setProperty("--stick-x", `${x.toFixed(1)}px`);
      this.dom.joystickKnob.style.setProperty("--stick-y", `${y.toFixed(1)}px`);
    }

    resetJoystick() {
      this.joystickPointerId = null;
      this.joystickAnchor = null;
      this.touchVector.x = 0;
      this.touchVector.y = 0;
      this.moveJoystickKnob(0, 0);
      if (this.dom.joystickBase) {
        this.dom.joystickBase.dataset.active = "false";
        this.dom.joystickBase.style.removeProperty("--joystick-x");
        this.dom.joystickBase.style.removeProperty("--joystick-y");
      }
    }

    handleKeyDown(event) {
      const movementCodes = new Set(["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "KeyW", "KeyA", "KeyS", "KeyD"]);
      const dashCodes = new Set(["Space", "ShiftLeft", "ShiftRight"]);
      const targetIsButton = event.target instanceof HTMLButtonElement;

      if ((event.code === "Escape" || event.code === "KeyP") && !event.repeat) {
        if (this.state === "running") {
          event.preventDefault();
          this.pause(false);
        } else if (this.state === "paused") {
          event.preventDefault();
          this.resume();
        }
        return;
      }

      if (event.code === "Enter" && !event.repeat && !targetIsButton && (this.state === "ready" || this.state === "gameover")) {
        event.preventDefault();
        this.start();
        return;
      }

      if (this.state !== "running") return;

      if (movementCodes.has(event.code)) {
        event.preventDefault();
        this.keys.add(event.code);
      }

      if (dashCodes.has(event.code)) {
        if (!targetIsButton) {
          event.preventDefault();
          if (!event.repeat) this.requestDash();
        }
      }
    }

    handleKeyUp(event) {
      this.keys.delete(event.code);
    }

    clearInput() {
      this.keys.clear();
      this.resetJoystick();
    }

    getInputVector() {
      let x = this.touchVector.x;
      let y = this.touchVector.y;

      if (this.keys.has("ArrowLeft") || this.keys.has("KeyA")) x -= 1;
      if (this.keys.has("ArrowRight") || this.keys.has("KeyD")) x += 1;
      if (this.keys.has("ArrowUp") || this.keys.has("KeyW")) y -= 1;
      if (this.keys.has("ArrowDown") || this.keys.has("KeyS")) y += 1;

      const result = normalize(x, y, 0, 0);
      const magnitude = Math.min(1, Math.hypot(x, y));
      return { x: result.x * magnitude, y: result.y * magnitude, magnitude };
    }

    resize() {
      if (this.joystickPointerId !== null) this.resetJoystick();
      const rect = this.dom.canvas.getBoundingClientRect();
      const nextWidth = Math.max(1, Math.round(rect.width || window.innerWidth));
      const nextHeight = Math.max(1, Math.round(rect.height || window.innerHeight));
      const oldWidth = this.width;
      const oldHeight = this.height;
      const scaleX = oldWidth > 1 ? nextWidth / oldWidth : 1;
      const scaleY = oldHeight > 1 ? nextHeight / oldHeight : 1;

      this.width = nextWidth;
      this.height = nextHeight;
      this.dpr = clamp(window.devicePixelRatio || 1, 1, 2);
      this.dom.canvas.width = Math.round(this.width * this.dpr);
      this.dom.canvas.height = Math.round(this.height * this.dpr);
      this.context.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

      if (this.player && oldWidth > 1 && oldHeight > 1) {
        this.player.x *= scaleX;
        this.player.y *= scaleY;
        for (const collection of [this.enemies, this.pickups, this.particles, this.floaters, this.trail]) {
          for (const item of collection) {
            item.x *= scaleX;
            item.y *= scaleY;
          }
        }
        this.clampPlayer();
      }

      this.createStars();
    }

    createStars() {
      const count = clamp(Math.round((this.width * this.height) / 15000), 28, 92);
      this.stars = Array.from({ length: count }, (_, index) => ({
        x: Math.random() * this.width,
        y: Math.random() * this.height,
        size: randomBetween(0.7, 1.8),
        alpha: randomBetween(0.18, 0.62),
        phase: index * 0.73 + Math.random() * Math.PI,
      }));
    }

    resetWorld() {
      this.elapsed = 0;
      this.score = 0;
      this.bonusScore = 0;
      this.crystalCount = 0;
      this.enemySpawnTimer = CONFIG.enemies.firstSpawnDelay;
      this.crystalSpawnTimer = 2.6;
      this.powerSpawnTimer = 10;
      this.slowRemaining = 0;
      this.shieldCharges = 0;
      this.maximumShieldCharges = 1;
      this.hitGraceRemaining = 0;
      this.spawnSuppressionRemaining = 0;
      this.comboCount = 0;
      this.comboRemaining = 0;
      this.flux = 0;
      this.overdriveRemaining = 0;
      this.overdriveActiveThisFrame = false;
      this.nextUpgradeIndex = 0;
      this.nextRepeatMilestone = CONFIG.milestones.repeatStart;
      this.pendingUpgradeIds = [];
      this.upgradeLevels = Object.fromEntries(UPGRADE_DEFINITIONS.map((upgrade) => [upgrade.id, 0]));
      this.playerSpeedMultiplier = 1;
      this.dashCooldownMultiplier = 1;
      this.dashDurationBonus = 0;
      this.magnetRadius = 0;
      this.comboWindowBonus = 0;
      this.overdriveDurationBonus = 0;
      this.shake = 0;
      this.trailTimer = 0;
      this.enemies = [];
      this.pickups = [];
      this.particles = [];
      this.floaters = [];
      this.trail = [];
      this.clearInput();

      this.player = {
        x: this.width / 2,
        y: this.height * 0.58,
        vx: 0,
        vy: 0,
        radius: CONFIG.player.radius,
        directionX: 0,
        directionY: -1,
        dashDirectionX: 0,
        dashDirectionY: -1,
        dashRemaining: 0,
        dashCooldownRemaining: 0,
      };

      this.updateHud();
    }

    start() {
      document.activeElement?.blur?.();
      this.audio.unlock();
      this.resetWorld();
      this.setState("running");
      this.lastFrameTime = performance.now();
      this.announce("游戏开始");
    }

    pause(automatic) {
      if (this.state !== "running") return;
      this.clearInput();
      this.setState("paused");
      this.lastFrameTime = performance.now();
      this.announce(automatic ? "游戏已自动暂停" : "游戏已暂停");
      if (!automatic) this.dom.resumeButton?.focus?.();
    }

    resume() {
      if (this.state !== "paused") return;
      document.activeElement?.blur?.();
      this.audio.unlock();
      this.clearInput();
      this.setState("running");
      this.lastFrameTime = performance.now();
      this.announce("继续游戏");
    }

    endGame() {
      if (this.state !== "running") return;

      this.score = this.calculateScore();
      const isNewRecord = this.score > this.bestScore;
      if (isNewRecord) {
        this.bestScore = this.score;
        this.storage.set(CONFIG.storage.best, this.bestScore);
      }

      this.audio.hit();
      this.shake = 13;
      this.spawnBurst(this.player.x, this.player.y, "#ff416c", 44, 250);
      this.clearInput();
      this.setState("gameover");
      this.updateHud();

      if (this.dom.finalScore) this.dom.finalScore.textContent = this.score.toString();
      if (this.dom.finalBest) this.dom.finalBest.textContent = this.bestScore.toString();
      if (this.dom.newRecord) {
        this.dom.newRecord.hidden = !isNewRecord;
        this.dom.newRecord.classList.toggle("hidden", !isNewRecord);
      }
      this.announce(isNewRecord ? `新纪录，${this.score} 分` : `本局得分 ${this.score}`);
      this.dom.restartButton?.focus?.();
    }

    setState(state) {
      this.state = state;
      document.body.dataset.gameState = state;
      this.toggleScreen(this.dom.startScreen, state === "ready");
      this.toggleScreen(this.dom.pauseScreen, state === "paused");
      this.toggleScreen(this.dom.gameOverScreen, state === "gameover");
      this.toggleScreen(this.dom.upgradeScreen, state === "upgrading");

      if (this.dom.pauseButton) {
        const paused = state === "paused";
        this.dom.pauseButton.disabled = state !== "running" && !paused;
        this.dom.pauseButton.dataset.paused = String(paused);
        this.dom.pauseButton.setAttribute("aria-label", paused ? "继续游戏" : "暂停游戏");
        this.dom.pauseButton.title = paused ? "继续游戏" : "暂停游戏";
      }
    }

    toggleScreen(element, visible) {
      if (!element) return;
      element.hidden = !visible;
      element.classList.toggle("hidden", !visible);
      element.setAttribute("aria-hidden", String(!visible));
    }

    toggleMute() {
      this.muted = !this.muted;
      this.storage.set(CONFIG.storage.muted, this.muted);
      this.audio.setMuted(this.muted);
      this.updateMuteButton();
      this.announce(this.muted ? "声音已关闭" : "声音已开启");
      document.activeElement?.blur?.();
    }

    updateMuteButton() {
      if (!this.dom.muteButton) return;
      this.dom.muteButton.dataset.muted = String(this.muted);
      this.dom.muteButton.setAttribute("aria-pressed", String(this.muted));
      this.dom.muteButton.setAttribute("aria-label", this.muted ? "开启声音" : "关闭声音");
      this.dom.muteButton.title = this.muted ? "开启声音" : "关闭声音";
    }

    announce(message) {
      if (!this.dom.liveRegion) return;
      this.dom.liveRegion.textContent = "";
      window.setTimeout(() => {
        this.dom.liveRegion.textContent = message;
      }, 20);
    }

    requestDash() {
      if (this.state !== "running" || this.player.dashCooldownRemaining > 0 || this.player.dashRemaining > 0) return;

      const input = this.getInputVector();
      const direction = input.magnitude > 0.08
        ? normalize(input.x, input.y)
        : normalize(this.player.directionX, this.player.directionY);

      this.player.dashDirectionX = direction.x;
      this.player.dashDirectionY = direction.y;
      this.player.dashRemaining = this.getDashDuration();
      this.player.dashCooldownRemaining = this.getDashCooldown();
      this.player.vx = direction.x * CONFIG.player.dashSpeed;
      this.player.vy = direction.y * CONFIG.player.dashSpeed;
      this.shake = Math.max(this.shake, 3.5);
      this.spawnBurst(this.player.x, this.player.y, "#2de2ff", 15, 130, -direction.x, -direction.y);
      this.audio.dash();
    }

    loop(timestamp) {
      const rawDelta = (timestamp - this.lastFrameTime) / 1000;
      const delta = clamp(Number.isFinite(rawDelta) ? rawDelta : 0, 0, 0.033);
      this.lastFrameTime = timestamp;
      this.ambientTime += delta;

      if (this.state === "running") {
        this.update(delta);
      } else if (this.state === "gameover") {
        this.updateEffects(delta);
      }

      this.draw();
      requestAnimationFrame(this.boundLoop);
    }

    update(delta) {
      const nextMilestone = CONFIG.milestones.upgradeTimes[this.nextUpgradeIndex];
      const reachesUpgrade = Number.isFinite(nextMilestone)
        && this.elapsed < nextMilestone
        && this.elapsed + delta >= nextMilestone;
      const simulationDelta = reachesUpgrade ? nextMilestone - this.elapsed : delta;

      this.elapsed += simulationDelta;
      this.score = this.calculateScore();
      this.overdriveActiveThisFrame = this.overdriveRemaining > 0;
      this.slowRemaining = Math.max(0, this.slowRemaining - simulationDelta);
      this.hitGraceRemaining = Math.max(0, this.hitGraceRemaining - simulationDelta);
      this.spawnSuppressionRemaining = Math.max(0, this.spawnSuppressionRemaining - simulationDelta);
      this.overdriveRemaining = Math.max(0, this.overdriveRemaining - simulationDelta);
      if (this.comboCount > 0 && !this.overdriveActiveThisFrame) {
        this.comboRemaining = Math.max(0, this.comboRemaining - simulationDelta);
        if (this.comboRemaining <= 0) this.comboCount = 0;
      }

      const wasDashing = this.player.dashRemaining > 0;
      this.updatePlayer(simulationDelta);
      this.updateSpawning(simulationDelta);
      this.updateEnemies(simulationDelta);
      this.updatePickups(simulationDelta);
      this.handleCollisions();
      this.updateEffects(simulationDelta);

      if (this.state === "running") {
        this.updateTrail(simulationDelta, wasDashing || this.player.dashRemaining > 0);
        this.updateMilestones();
        this.updateHud();
      }
    }

    getDashCooldown() {
      return Math.max(0.85, CONFIG.player.dashCooldown * this.dashCooldownMultiplier);
    }

    getDashDuration() {
      return CONFIG.player.dashDuration + this.dashDurationBonus;
    }

    getComboWindow() {
      return CONFIG.combo.baseWindow + this.comboWindowBonus;
    }

    updateMilestones() {
      const upgradeTimes = CONFIG.milestones.upgradeTimes;
      if (this.nextUpgradeIndex < upgradeTimes.length && this.elapsed >= upgradeTimes[this.nextUpgradeIndex]) {
        const milestone = upgradeTimes[this.nextUpgradeIndex];
        const milestoneIndex = this.nextUpgradeIndex;
        this.nextUpgradeIndex += 1;
        this.showUpgradeChoices(milestone, milestoneIndex);
        return true;
      }

      while (this.elapsed >= this.nextRepeatMilestone) {
        this.bonusScore += CONFIG.milestones.repeatScore;
        const kind = this.choosePowerupKind();
        this.spawnPickup(kind);
        this.addFloater(this.player.x, this.player.y - 34, `+${CONFIG.milestones.repeatScore} 里程奖励`, "#ffe66d");
        this.spawnBurst(this.player.x, this.player.y, "#ffe66d", 18, 150);
        this.audio.powerup();
        this.nextRepeatMilestone += CONFIG.milestones.repeatInterval;
      }
      this.score = this.calculateScore();
      return false;
    }

    showUpgradeChoices(milestone, milestoneIndex) {
      const available = UPGRADE_DEFINITIONS
        .filter((upgrade) => this.upgradeLevels[upgrade.id] < upgrade.maxTier)
        .sort(() => Math.random() - 0.5)
        .slice(0, 3);

      this.pendingUpgradeIds = available.map((upgrade) => upgrade.id);
      if (this.dom.upgradeKicker) {
        this.dom.upgradeKicker.textContent = `SIGNAL EVOLUTION / ${formatTime(milestone)} / 0${milestoneIndex + 1}`;
      }
      if (this.dom.upgradeOptions) {
        this.dom.upgradeOptions.replaceChildren();
        for (const upgrade of available) {
          const button = document.createElement("button");
          button.type = "button";
          button.className = "upgrade-option";
          button.dataset.upgradeId = upgrade.id;

          const title = document.createElement("strong");
          title.textContent = upgrade.title;
          const description = document.createElement("span");
          description.textContent = upgrade.description;
          const level = document.createElement("small");
          level.textContent = `等级 ${this.upgradeLevels[upgrade.id] + 1} / ${upgrade.maxTier}`;
          button.append(title, description, level);
          button.addEventListener("click", () => this.chooseUpgrade(upgrade.id), { once: true });
          this.dom.upgradeOptions.append(button);
        }
      }

      this.clearInput();
      this.setState("upgrading");
      this.announce(`存活 ${Math.floor(milestone)} 秒，选择一项升级`);
      this.dom.upgradeOptions?.querySelector("button")?.focus?.();
    }

    chooseUpgrade(id) {
      if (this.state !== "upgrading" || !this.pendingUpgradeIds.includes(id)) return;
      const upgrade = UPGRADE_DEFINITIONS.find((item) => item.id === id);
      if (!upgrade || this.upgradeLevels[id] >= upgrade.maxTier) return;

      this.pendingUpgradeIds = [];
      this.upgradeLevels[id] += 1;
      upgrade.apply(this);
      this.hitGraceRemaining = CONFIG.milestones.resumeInvulnerability;
      this.spawnSuppressionRemaining = CONFIG.milestones.spawnSuppression;
      this.audio.upgrade();
      this.setState("running");
      this.lastFrameTime = performance.now();
      this.updateHud();
      this.announce(`${upgrade.title} 已升级至 ${this.upgradeLevels[id]} 级`);
      document.activeElement?.blur?.();
    }

    updatePlayer(delta) {
      const player = this.player;
      const cooldownRecovery = this.overdriveActiveThisFrame
        ? CONFIG.overdrive.dashRecoveryMultiplier
        : 1;
      player.dashCooldownRemaining = Math.max(0, player.dashCooldownRemaining - delta * cooldownRecovery);

      const dashDelta = Math.min(delta, player.dashRemaining);
      const normalDelta = Math.max(0, delta - dashDelta);
      player.dashInvulnerableThisFrame = dashDelta > 0 && normalDelta < 0.000001;

      if (dashDelta > 0) {
        player.vx = player.dashDirectionX * CONFIG.player.dashSpeed;
        player.vy = player.dashDirectionY * CONFIG.player.dashSpeed;
        player.x += player.vx * dashDelta;
        player.y += player.vy * dashDelta;
        player.dashRemaining = Math.max(0, player.dashRemaining - dashDelta);
        this.clampPlayer();
      }

      if (normalDelta > 0 || dashDelta === 0) {
        const input = this.getInputVector();
        if (input.magnitude > 0.05) {
          const direction = normalize(input.x, input.y);
          player.directionX = direction.x;
          player.directionY = direction.y;
        }

        const movementDelta = dashDelta === 0 ? delta : normalDelta;
        const response = 1 - Math.exp(-CONFIG.player.response * movementDelta);
        const overdriveSpeed = this.overdriveActiveThisFrame ? CONFIG.overdrive.speedMultiplier : 1;
        const movementSpeed = CONFIG.player.speed * this.playerSpeedMultiplier * overdriveSpeed;
        player.vx = lerp(player.vx, input.x * movementSpeed, response);
        player.vy = lerp(player.vy, input.y * movementSpeed, response);
        player.x += player.vx * movementDelta;
        player.y += player.vy * movementDelta;
        this.clampPlayer();
      }
    }

    clampPlayer() {
      const padding = CONFIG.player.edgePadding + this.player.radius;
      this.player.x = clamp(this.player.x, padding, Math.max(padding, this.width - padding));
      this.player.y = clamp(this.player.y, padding, Math.max(padding, this.height - padding));
    }

    updateSpawning(delta) {
      if (this.spawnSuppressionRemaining <= 0) {
        this.enemySpawnTimer -= delta;
        if (this.enemySpawnTimer <= 0) {
          if (this.enemies.length < this.getEnemyLimit()) this.spawnEnemy();
          const difficulty = interpolateDifficulty(this.elapsed);
          this.enemySpawnTimer = difficulty.interval * randomBetween(0.84, 1.18);
        }
      }

      this.crystalSpawnTimer -= delta;
      const crystalCount = this.pickups.filter((pickup) => pickup.kind === "crystal").length;
      if (this.crystalSpawnTimer <= 0) {
        if (crystalCount < CONFIG.pickups.maximumCrystals) this.spawnPickup("crystal");
        this.crystalSpawnTimer = randomBetween(...CONFIG.pickups.crystalInterval);
      }

      this.powerSpawnTimer -= delta;
      const powerCount = this.pickups.filter((pickup) => pickup.kind !== "crystal").length;
      if (this.powerSpawnTimer <= 0) {
        if (powerCount < CONFIG.pickups.maximumPowerups) {
          this.spawnPickup(this.choosePowerupKind());
        }
        const interval = this.elapsed < 75
          ? CONFIG.pickups.powerIntervalEarly
          : CONFIG.pickups.powerIntervalLate;
        this.powerSpawnTimer = randomBetween(...interval);
      }
    }

    choosePowerupKind() {
      if (this.shieldCharges >= this.maximumShieldCharges) return "slow";
      if (this.slowRemaining > 0) return "shield";
      return Math.random() < 0.5 ? "shield" : "slow";
    }

    getEnemyLimit() {
      const difficulty = interpolateDifficulty(this.elapsed);
      const areaScale = clamp(
        Math.sqrt((this.width * this.height) / CONFIG.enemies.referenceArea),
        CONFIG.enemies.minimumAreaScale,
        1,
      );
      return Math.max(1, Math.floor(difficulty.cap * areaScale));
    }

    getEnemyMix() {
      if (this.elapsed < 30) return { chaser: 1, interceptor: 0, charger: 0 };
      if (this.elapsed < 75) return { chaser: 0.78, interceptor: 0.22, charger: 0 };
      if (this.elapsed < 150) return { chaser: 0.58, interceptor: 0.28, charger: 0.14 };
      return { chaser: 0.5, interceptor: 0.3, charger: 0.2 };
    }

    chooseEnemyKind() {
      const mix = this.getEnemyMix();
      const limit = this.getEnemyLimit();
      const counts = { chaser: 0, interceptor: 0, charger: 0 };
      for (const enemy of this.enemies) counts[enemy.kind] += 1;

      const interceptorLimit = Math.floor(limit * CONFIG.enemies.interceptorCap);
      const chargerLimit = Math.floor(limit * CONFIG.enemies.chargerCap);
      const candidates = [
        { kind: "chaser", weight: mix.chaser, allowed: true },
        { kind: "interceptor", weight: mix.interceptor, allowed: counts.interceptor < interceptorLimit },
        { kind: "charger", weight: mix.charger, allowed: counts.charger < chargerLimit },
      ].filter((candidate) => candidate.allowed && candidate.weight > 0);

      const totalWeight = candidates.reduce((sum, candidate) => sum + candidate.weight, 0);
      let roll = Math.random() * totalWeight;
      for (const candidate of candidates) {
        roll -= candidate.weight;
        if (roll <= 0) return candidate.kind;
      }
      return "chaser";
    }

    spawnEnemy() {
      const kind = this.chooseEnemyKind();
      const position = this.edgeSpawnPosition();
      const towardPlayer = normalize(this.player.x - position.x, this.player.y - position.y);
      const definitions = {
        chaser: { radius: 12, speed: 92, lifetime: randomBetween(20, 25) },
        interceptor: { radius: 10, speed: 122, lifetime: randomBetween(18, 23) },
        charger: { radius: 16, speed: 0, lifetime: randomBetween(24, 29) },
      };
      const definition = definitions[kind];

      this.enemies.push({
        kind,
        x: position.x,
        y: position.y,
        vx: towardPlayer.x * definition.speed,
        vy: towardPlayer.y * definition.speed,
        directionX: towardPlayer.x,
        directionY: towardPlayer.y,
        radius: definition.radius,
        speed: definition.speed,
        lifetime: definition.lifetime,
        state: kind === "charger" ? "telegraph" : "active",
        stateTimer: kind === "charger" ? 1.05 : 0,
        pulse: Math.random() * Math.PI * 2,
        grazed: false,
        dead: false,
      });
    }

    edgeSpawnPosition() {
      const margin = CONFIG.enemies.spawnMargin;
      const side = Math.floor(Math.random() * 4);
      if (side === 0) return { x: randomBetween(0, this.width), y: -margin };
      if (side === 1) return { x: this.width + margin, y: randomBetween(0, this.height) };
      if (side === 2) return { x: randomBetween(0, this.width), y: this.height + margin };
      return { x: -margin, y: randomBetween(0, this.height) };
    }

    updateEnemies(delta) {
      const slowMultiplier = this.slowRemaining > 0 ? CONFIG.pickups.slowFactor : 1;
      const speedMultiplier = interpolateDifficulty(this.elapsed).speed;

      for (const enemy of this.enemies) {
        enemy.lifetime -= delta;
        enemy.pulse += delta * 4;

        if (enemy.kind === "chaser") {
          const direction = normalize(this.player.x - enemy.x, this.player.y - enemy.y);
          const speed = enemy.speed * speedMultiplier * slowMultiplier;
          enemy.vx = direction.x * speed;
          enemy.vy = direction.y * speed;
          enemy.directionX = direction.x;
          enemy.directionY = direction.y;
          enemy.x += enemy.vx * delta;
          enemy.y += enemy.vy * delta;
        } else if (enemy.kind === "interceptor") {
          const prediction = 0.56;
          const targetX = this.player.x + this.player.vx * prediction;
          const targetY = this.player.y + this.player.vy * prediction;
          const direction = normalize(targetX - enemy.x, targetY - enemy.y);
          const speed = enemy.speed * speedMultiplier * slowMultiplier;
          const steering = 1 - Math.exp(-4.4 * delta);
          enemy.vx = lerp(enemy.vx, direction.x * speed, steering);
          enemy.vy = lerp(enemy.vy, direction.y * speed, steering);
          const facing = normalize(enemy.vx, enemy.vy);
          enemy.directionX = facing.x;
          enemy.directionY = facing.y;
          enemy.x += enemy.vx * delta;
          enemy.y += enemy.vy * delta;
        } else {
          this.updateCharger(enemy, delta, speedMultiplier, slowMultiplier);
        }

        const farOutside = enemy.x < -620 || enemy.x > this.width + 620 || enemy.y < -620 || enemy.y > this.height + 620;
        if (enemy.lifetime <= 0 || farOutside) enemy.dead = true;
      }

      this.enemies = this.enemies.filter((enemy) => !enemy.dead);
    }

    updateCharger(enemy, delta, speedMultiplier, slowMultiplier) {
      enemy.stateTimer -= delta;

      if (enemy.state === "telegraph") {
        const direction = normalize(this.player.x - enemy.x, this.player.y - enemy.y);
        enemy.directionX = direction.x;
        enemy.directionY = direction.y;
        enemy.vx = direction.x * 22 * slowMultiplier;
        enemy.vy = direction.y * 22 * slowMultiplier;
        enemy.x += enemy.vx * delta;
        enemy.y += enemy.vy * delta;

        if (enemy.stateTimer <= 0) {
          enemy.state = "charge";
          enemy.stateTimer = 0.72;
          const chargeSpeed = 430 * speedMultiplier;
          enemy.vx = enemy.directionX * chargeSpeed;
          enemy.vy = enemy.directionY * chargeSpeed;
          this.spawnBurst(enemy.x, enemy.y, "#b579ff", 10, 110, -enemy.directionX, -enemy.directionY);
        }
      } else if (enemy.state === "charge") {
        enemy.x += enemy.vx * slowMultiplier * delta;
        enemy.y += enemy.vy * slowMultiplier * delta;
        if (enemy.stateTimer <= 0) {
          enemy.state = "recover";
          enemy.stateTimer = 0.62;
        }
      } else {
        const damping = Math.exp(-5 * delta);
        enemy.vx *= damping;
        enemy.vy *= damping;
        enemy.x += enemy.vx * slowMultiplier * delta;
        enemy.y += enemy.vy * slowMultiplier * delta;
        if (enemy.stateTimer <= 0) {
          enemy.state = "telegraph";
          enemy.stateTimer = Math.max(0.7, 1.02 - this.elapsed * 0.0014);
        }
      }
    }

    spawnPickup(kind) {
      const radius = kind === "crystal" ? 10 : 13;
      const margin = Math.max(52, radius + 24);
      let position = { x: this.width / 2, y: this.height / 2 };

      for (let attempt = 0; attempt < 16; attempt += 1) {
        position = {
          x: randomBetween(margin, Math.max(margin, this.width - margin)),
          y: randomBetween(margin, Math.max(margin, this.height - margin)),
        };
        if (distanceSquared(position, this.player) > 150 * 150) break;
      }

      this.pickups.push({
        kind,
        x: position.x,
        y: position.y,
        radius,
        lifetime: kind === "crystal" ? CONFIG.pickups.crystalLifetime : CONFIG.pickups.powerLifetime,
        maximumLifetime: kind === "crystal" ? CONFIG.pickups.crystalLifetime : CONFIG.pickups.powerLifetime,
        rotation: Math.random() * Math.PI * 2,
        dead: false,
      });
    }

    updatePickups(delta) {
      for (const pickup of this.pickups) {
        pickup.lifetime -= delta;
        pickup.rotation += delta * (pickup.kind === "crystal" ? 2.1 : 1.2);
        if (!pickup.dead && this.magnetRadius > 0) {
          const direction = normalize(this.player.x - pickup.x, this.player.y - pickup.y, 0, 0);
          const pickupRadius = this.player.radius + pickup.radius;
          const attractionRadius = pickupRadius + this.magnetRadius;
          if (direction.length > pickupRadius && direction.length <= attractionRadius) {
            const proximity = 1 - (direction.length - pickupRadius) / this.magnetRadius;
            const travel = Math.min(
              direction.length - pickupRadius,
              (170 + proximity * 280) * delta,
            );
            pickup.x += direction.x * travel;
            pickup.y += direction.y * travel;
          }
        }
        if (pickup.lifetime <= 0) pickup.dead = true;
      }
      this.pickups = this.pickups.filter((pickup) => !pickup.dead);
    }

    handleCollisions() {
      const player = this.player;

      for (const pickup of this.pickups) {
        const combinedRadius = player.radius + pickup.radius;
        if (!pickup.dead && distanceSquared(player, pickup) <= combinedRadius * combinedRadius) {
          pickup.dead = true;
          this.collectPickup(pickup);
        }
      }
      this.pickups = this.pickups.filter((pickup) => !pickup.dead);

      const invulnerable = player.dashRemaining > 0
        || player.dashInvulnerableThisFrame
        || this.hitGraceRemaining > 0;
      for (const enemy of this.enemies) {
        if (!this.isEnemyDangerous(enemy)) continue;

        const combinedRadius = player.radius + enemy.radius * 0.82;
        if (!invulnerable && distanceSquared(player, enemy) <= combinedRadius * combinedRadius) {
          if (this.shieldCharges > 0) {
            this.shieldCharges -= 1;
            this.hitGraceRemaining = 0.55;
            enemy.dead = true;
            this.shake = Math.max(this.shake, 8);
            this.spawnBurst(player.x, player.y, "#58a6ff", 28, 210);
            this.addFloater(
              player.x,
              player.y - 24,
              this.shieldCharges > 0 ? `护盾剩余 ${this.shieldCharges}` : "护盾破裂",
              "#82c8ff",
            );
            this.audio.shieldBreak();
            this.enemies = this.enemies.filter((item) => !item.dead);
            return;
          }

          this.endGame();
          return;
        }
      }

      for (const enemy of this.enemies) {
        if (!this.isEnemyDangerous(enemy) || enemy.grazed) continue;
        const combinedRadius = player.radius + enemy.radius * 0.82;
        const distance = Math.sqrt(distanceSquared(player, enemy));
        const inner = combinedRadius + CONFIG.combo.grazeInnerGap;
        const outer = combinedRadius + CONFIG.combo.grazeOuterGap;
        if (distance >= inner && distance <= outer) {
          enemy.grazed = true;
          this.awardComboEvent(
            CONFIG.combo.grazePoints,
            CONFIG.combo.grazeFlux,
            enemy.x,
            enemy.y,
            "擦弹",
            "#ffb85c",
          );
          this.spawnBurst(enemy.x, enemy.y, "#ffb85c", 7, 90);
          this.audio.graze();
        }
      }

      this.enemies = this.enemies.filter((enemy) => !enemy.dead);
    }

    isEnemyDangerous(enemy) {
      return !enemy.dead && (enemy.kind !== "charger" || enemy.state === "charge");
    }

    collectPickup(pickup) {
      if (pickup.kind === "crystal") {
        this.crystalCount += 1;
        this.awardComboEvent(
          CONFIG.combo.crystalPoints,
          CONFIG.combo.crystalFlux,
          pickup.x,
          pickup.y - 18,
          "晶体",
          "#ffe66d",
        );
        this.spawnBurst(pickup.x, pickup.y, "#ffe66d", 16, 145);
        this.audio.crystal();
      } else if (pickup.kind === "shield") {
        this.shieldCharges = Math.min(this.maximumShieldCharges, this.shieldCharges + 1);
        this.addFloater(pickup.x, pickup.y - 18, `护盾 ${this.shieldCharges}/${this.maximumShieldCharges}`, "#82c8ff");
        this.spawnBurst(pickup.x, pickup.y, "#58a6ff", 22, 165);
        this.audio.powerup();
      } else {
        this.slowRemaining = CONFIG.pickups.slowDuration;
        this.addFloater(pickup.x, pickup.y - 18, "时缓启动", "#62f6c8");
        this.spawnBurst(pickup.x, pickup.y, "#62f6c8", 22, 165);
        this.audio.powerup();
      }

      this.score = this.calculateScore();
      this.updateHud();
    }

    awardComboEvent(basePoints, fluxGain, x, y, label, color) {
      this.comboCount += 1;
      this.comboRemaining = this.getComboWindow();
      const multiplier = comboMultiplier(this.comboCount);
      const awardedPoints = basePoints * multiplier;
      this.bonusScore += awardedPoints;
      this.addFlux(fluxGain);
      this.addFloater(x, y, `${label} +${awardedPoints}  x${multiplier}`, color);
      this.score = this.calculateScore();
    }

    addFlux(amount) {
      if (this.overdriveRemaining > 0) return;
      this.flux = Math.min(CONFIG.overdrive.maximumFlux, this.flux + amount);
      if (this.flux >= CONFIG.overdrive.maximumFlux) this.activateOverdrive();
    }

    activateOverdrive() {
      this.flux = 0;
      this.overdriveRemaining = CONFIG.overdrive.baseDuration + this.overdriveDurationBonus;
      this.overdriveActiveThisFrame = true;
      this.shake = Math.max(this.shake, 5);
      this.spawnBurst(this.player.x, this.player.y, "#ffb85c", 32, 205);
      this.addFloater(this.player.x, this.player.y - 32, "能量超载", "#fff4b8");
      this.audio.overdrive();
      this.announce("能量超载启动");
    }

    calculateScore() {
      return Math.floor(this.elapsed * 10) + this.bonusScore;
    }

    updateTrail(delta, dashing) {
      this.trailTimer -= delta;
      const interval = dashing ? 0.012 : 0.034;
      if (this.trailTimer <= 0 && Math.hypot(this.player.vx, this.player.vy) > 24) {
        this.trail.unshift({
          x: this.player.x,
          y: this.player.y,
          life: dashing ? 0.32 : 0.2,
          maximumLife: dashing ? 0.32 : 0.2,
          radius: dashing ? this.player.radius * 0.95 : this.player.radius * 0.6,
        });
        this.trailTimer = interval;
      }

      for (const point of this.trail) point.life -= delta;
      this.trail = this.trail
        .filter((point) => point.life > 0)
        .slice(0, CONFIG.effects.maximumTrailPoints);
    }

    spawnBurst(x, y, color, count, speed, biasX = 0, biasY = 0) {
      const available = Math.max(0, CONFIG.effects.maximumParticles - this.particles.length);
      const amount = Math.min(count, available);
      for (let index = 0; index < amount; index += 1) {
        const angle = Math.random() * Math.PI * 2;
        const velocity = randomBetween(speed * 0.25, speed);
        this.particles.push({
          x,
          y,
          vx: Math.cos(angle) * velocity + biasX * speed * 0.45,
          vy: Math.sin(angle) * velocity + biasY * speed * 0.45,
          life: randomBetween(0.28, 0.72),
          maximumLife: 0,
          size: randomBetween(1.5, 4.5),
          color,
        });
        this.particles[this.particles.length - 1].maximumLife = this.particles[this.particles.length - 1].life;
      }
    }

    addFloater(x, y, text, color) {
      this.floaters.push({ x, y, text, color, life: 0.85, maximumLife: 0.85 });
      if (this.floaters.length > CONFIG.effects.maximumFloaters) this.floaters.shift();
    }

    updateEffects(delta) {
      this.shake = Math.max(0, this.shake - delta * 20);

      for (const particle of this.particles) {
        particle.life -= delta;
        particle.x += particle.vx * delta;
        particle.y += particle.vy * delta;
        const damping = Math.exp(-2.4 * delta);
        particle.vx *= damping;
        particle.vy *= damping;
      }
      this.particles = this.particles.filter((particle) => particle.life > 0);

      for (const floater of this.floaters) {
        floater.life -= delta;
        floater.y -= 24 * delta;
      }
      this.floaters = this.floaters.filter((floater) => floater.life > 0);
    }

    updateHud() {
      if (this.dom.score) this.dom.score.textContent = this.score.toString().padStart(5, "0");
      if (this.dom.best) this.dom.best.textContent = Math.max(this.bestScore, this.score).toString().padStart(5, "0");
      if (this.dom.time) this.dom.time.textContent = formatTime(this.elapsed);

      const dashCooldown = this.getDashCooldown();
      const dashProgress = this.player.dashCooldownRemaining <= 0
        ? 1
        : 1 - this.player.dashCooldownRemaining / dashCooldown;
      if (this.dom.dashFill) {
        this.dom.dashFill.style.width = `${(clamp(dashProgress, 0, 1) * 100).toFixed(1)}%`;
      }
      if (this.dom.dashLabel) {
        this.dom.dashLabel.textContent = this.player.dashCooldownRemaining <= 0
          ? "就绪"
          : `${this.player.dashCooldownRemaining.toFixed(1)}s`;
      }
      if (this.dom.dashButton) {
        const ready = this.player.dashCooldownRemaining <= 0;
        this.dom.dashButton.dataset.ready = String(ready);
        this.dom.dashButton.style.setProperty("--dash-progress", dashProgress.toFixed(3));
        this.dom.dashButton.setAttribute("aria-disabled", String(!ready));
      }

      if (this.dom.powerup) {
        const statuses = [];
        if (this.shieldCharges > 0) statuses.push(`护盾 ${this.shieldCharges}/${this.maximumShieldCharges}`);
        if (this.slowRemaining > 0) statuses.push(`时缓 ${this.slowRemaining.toFixed(1)}s`);
        this.dom.powerup.textContent = statuses.length ? statuses.join(" · ") : "无强化";
        this.dom.powerup.dataset.active = String(statuses.length > 0);
      }

      if (this.dom.combo) {
        const multiplier = comboMultiplier(this.comboCount);
        const value = this.dom.combo.querySelector("strong");
        if (value) value.textContent = `x${multiplier}`;
        this.dom.combo.dataset.active = String(this.comboCount > 0);
        this.dom.combo.title = this.comboCount > 0
          ? `${this.comboCount} 连击，剩余 ${this.comboRemaining.toFixed(1)} 秒`
          : "尚未连击";
      }

      const overdriveActive = this.overdriveRemaining > 0;
      const fluxProgress = overdriveActive
        ? 1
        : this.flux / CONFIG.overdrive.maximumFlux;
      if (this.dom.fluxFill) {
        this.dom.fluxFill.style.width = `${(clamp(fluxProgress, 0, 1) * 100).toFixed(1)}%`;
        this.dom.fluxFill.closest(".flux-status")?.setAttribute("data-active", String(overdriveActive));
      }
      if (this.dom.fluxLabel) {
        this.dom.fluxLabel.textContent = overdriveActive
          ? `超载 ${this.overdriveRemaining.toFixed(1)}s`
          : `${Math.round(this.flux)}%`;
      }
    }

    draw() {
      const context = this.context;
      context.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      this.drawBackground(context);

      context.save();
      if (this.shake > 0) {
        context.translate(randomBetween(-this.shake, this.shake), randomBetween(-this.shake, this.shake));
      }

      this.drawTrail(context);
      for (const pickup of this.pickups) this.drawPickup(context, pickup);
      for (const enemy of this.enemies) this.drawEnemy(context, enemy);
      this.drawPlayer(context);
      this.drawParticles(context);
      this.drawFloaters(context);
      context.restore();

      this.drawVignette(context);
    }

    drawBackground(context) {
      const gradient = context.createLinearGradient(0, 0, this.width, this.height);
      gradient.addColorStop(0, "#050711");
      gradient.addColorStop(0.55, "#090c19");
      gradient.addColorStop(1, "#100717");
      context.fillStyle = gradient;
      context.fillRect(0, 0, this.width, this.height);

      for (const star of this.stars) {
        const twinkle = 0.72 + Math.sin(this.ambientTime * 1.4 + star.phase) * 0.28;
        context.globalAlpha = star.alpha * twinkle;
        context.fillStyle = "#d9f7ff";
        context.fillRect(star.x, star.y, star.size, star.size);
      }
      context.globalAlpha = 1;

      const grid = 46;
      const horizontalOffset = (this.ambientTime * 7) % grid;
      const verticalOffset = (this.ambientTime * 13) % grid;
      context.save();
      context.lineWidth = 1;
      context.strokeStyle = "rgba(45, 226, 255, 0.075)";
      context.beginPath();
      for (let x = -grid + horizontalOffset; x < this.width + grid; x += grid) {
        context.moveTo(x, 0);
        context.lineTo(x, this.height);
      }
      for (let y = -grid + verticalOffset; y < this.height + grid; y += grid) {
        context.moveTo(0, y);
        context.lineTo(this.width, y);
      }
      context.stroke();

      context.strokeStyle = "rgba(255, 65, 108, 0.045)";
      context.beginPath();
      context.moveTo(this.width * 0.12, 0);
      context.lineTo(this.width * 0.48, this.height);
      context.moveTo(this.width * 0.88, 0);
      context.lineTo(this.width * 0.52, this.height);
      context.stroke();
      context.restore();
    }

    drawVignette(context) {
      const gradient = context.createRadialGradient(
        this.width / 2,
        this.height / 2,
        Math.min(this.width, this.height) * 0.2,
        this.width / 2,
        this.height / 2,
        Math.max(this.width, this.height) * 0.72,
      );
      gradient.addColorStop(0, "rgba(0, 0, 0, 0)");
      gradient.addColorStop(1, "rgba(0, 0, 0, 0.38)");
      context.fillStyle = gradient;
      context.fillRect(0, 0, this.width, this.height);
    }

    drawTrail(context) {
      context.save();
      context.globalCompositeOperation = "lighter";
      for (const point of this.trail) {
        const progress = point.life / point.maximumLife;
        context.globalAlpha = progress * 0.24;
        context.fillStyle = "#2de2ff";
        context.shadowColor = "#2de2ff";
        context.shadowBlur = 16;
        context.beginPath();
        context.arc(point.x, point.y, point.radius * progress, 0, Math.PI * 2);
        context.fill();
      }
      context.restore();
    }

    drawPlayer(context) {
      const player = this.player;
      const angle = Math.atan2(player.directionY, player.directionX) + Math.PI / 2;
      const dashing = player.dashRemaining > 0;
      const overdriveActive = this.overdriveRemaining > 0;

      context.save();
      context.translate(player.x, player.y);
      context.rotate(angle);
      context.globalCompositeOperation = "lighter";
      context.shadowColor = overdriveActive ? "#ffb85c" : "#2de2ff";
      context.shadowBlur = dashing ? 28 : overdriveActive ? 25 : 18;

      context.fillStyle = dashing ? "#ffffff" : overdriveActive ? "#fff4b8" : "#b8f7ff";
      context.beginPath();
      context.moveTo(0, -18);
      context.lineTo(12, 12);
      context.lineTo(0, 7);
      context.lineTo(-12, 12);
      context.closePath();
      context.fill();

      context.strokeStyle = overdriveActive ? "#ffb85c" : "#2de2ff";
      context.lineWidth = 2;
      context.stroke();
      context.restore();

      if (this.shieldCharges > 0) {
        context.save();
        context.translate(player.x, player.y);
        context.rotate(this.ambientTime * 1.9);
        context.strokeStyle = "rgba(88, 166, 255, 0.9)";
        context.shadowColor = "#58a6ff";
        context.shadowBlur = 16;
        context.lineWidth = 2;
        context.setLineDash([7, 5]);
        context.beginPath();
        context.arc(0, 0, 24, 0, Math.PI * 2);
        context.stroke();
        if (this.shieldCharges > 1) {
          context.rotate(-this.ambientTime * 3.1);
          context.strokeStyle = "rgba(184, 247, 255, 0.72)";
          context.beginPath();
          context.arc(0, 0, 29, 0, Math.PI * 2);
          context.stroke();
        }
        context.restore();
      }

      if (overdriveActive) {
        context.save();
        context.strokeStyle = `rgba(255, 184, 92, ${0.42 + Math.sin(this.ambientTime * 18) * 0.14})`;
        context.shadowColor = "#ffb85c";
        context.shadowBlur = 18;
        context.lineWidth = 2;
        context.beginPath();
        context.arc(player.x, player.y, 27 + Math.sin(this.ambientTime * 12) * 3, 0, Math.PI * 2);
        context.stroke();
        context.restore();
      }

      if (dashing) {
        context.save();
        context.strokeStyle = "rgba(255, 255, 255, 0.72)";
        context.lineWidth = 2;
        context.beginPath();
        context.arc(player.x, player.y, 22 + Math.sin(this.ambientTime * 25) * 3, 0, Math.PI * 2);
        context.stroke();
        context.restore();
      }
    }

    drawEnemy(context, enemy) {
      if (enemy.kind === "charger" && enemy.state === "telegraph") {
        this.drawChargeTelegraph(context, enemy);
      }

      context.save();
      context.translate(enemy.x, enemy.y);
      const angle = Math.atan2(enemy.directionY, enemy.directionX);
      context.rotate(angle);
      context.globalCompositeOperation = "lighter";

      if (enemy.kind === "chaser") {
        context.shadowColor = "#ff416c";
        context.shadowBlur = 15;
        context.fillStyle = "#ff416c";
        context.rotate(Math.PI / 4 + Math.sin(enemy.pulse) * 0.08);
        context.fillRect(-9, -9, 18, 18);
        context.fillStyle = "#290813";
        context.fillRect(-3, -3, 6, 6);
      } else if (enemy.kind === "interceptor") {
        context.shadowColor = "#ff9f43";
        context.shadowBlur = 14;
        context.fillStyle = "#ffb25b";
        context.beginPath();
        context.moveTo(14, 0);
        context.lineTo(-10, 9);
        context.lineTo(-5, 0);
        context.lineTo(-10, -9);
        context.closePath();
        context.fill();
      } else {
        const active = enemy.state === "charge";
        context.shadowColor = active ? "#f1b6ff" : "#b579ff";
        context.shadowBlur = active ? 26 : 16;
        context.strokeStyle = active ? "#ffffff" : "#b579ff";
        context.fillStyle = active ? "#b579ff" : "rgba(181, 121, 255, 0.3)";
        context.lineWidth = 3;
        context.beginPath();
        for (let index = 0; index < 6; index += 1) {
          const pointAngle = (Math.PI * 2 * index) / 6;
          const x = Math.cos(pointAngle) * 15;
          const y = Math.sin(pointAngle) * 15;
          if (index === 0) context.moveTo(x, y);
          else context.lineTo(x, y);
        }
        context.closePath();
        context.fill();
        context.stroke();
      }

      context.restore();
    }

    drawChargeTelegraph(context, enemy) {
      const length = Math.hypot(this.width, this.height) * 1.25;
      const pulse = 0.32 + (Math.sin(this.ambientTime * 14) + 1) * 0.18;
      context.save();
      context.strokeStyle = `rgba(181, 121, 255, ${pulse})`;
      context.lineWidth = 2;
      context.setLineDash([12, 9]);
      context.beginPath();
      context.moveTo(enemy.x, enemy.y);
      context.lineTo(enemy.x + enemy.directionX * length, enemy.y + enemy.directionY * length);
      context.stroke();
      context.setLineDash([]);
      context.strokeStyle = "rgba(255, 255, 255, 0.52)";
      context.beginPath();
      context.arc(enemy.x, enemy.y, 22 + Math.sin(this.ambientTime * 12) * 3, 0, Math.PI * 2);
      context.stroke();
      context.restore();
    }

    drawPickup(context, pickup) {
      const lifePulse = pickup.lifetime < 3 ? 0.5 + Math.sin(this.ambientTime * 18) * 0.35 : 1;
      context.save();
      context.translate(pickup.x, pickup.y);
      context.rotate(pickup.rotation);
      context.globalAlpha = clamp(lifePulse, 0.12, 1);
      context.globalCompositeOperation = "lighter";

      if (pickup.kind === "crystal") {
        context.shadowColor = "#ffe66d";
        context.shadowBlur = 17;
        context.fillStyle = "#ffe66d";
        context.beginPath();
        context.moveTo(0, -12);
        context.lineTo(8, 0);
        context.lineTo(0, 12);
        context.lineTo(-8, 0);
        context.closePath();
        context.fill();
        context.fillStyle = "#fffbd1";
        context.beginPath();
        context.moveTo(0, -7);
        context.lineTo(3, 0);
        context.lineTo(0, 3);
        context.closePath();
        context.fill();
      } else if (pickup.kind === "shield") {
        context.shadowColor = "#58a6ff";
        context.shadowBlur = 18;
        context.strokeStyle = "#82c8ff";
        context.lineWidth = 3;
        context.beginPath();
        context.arc(0, 0, 12, 0, Math.PI * 2);
        context.stroke();
        context.fillStyle = "rgba(88, 166, 255, 0.35)";
        context.beginPath();
        context.moveTo(0, -8);
        context.lineTo(7, -4);
        context.lineTo(5, 5);
        context.lineTo(0, 9);
        context.lineTo(-5, 5);
        context.lineTo(-7, -4);
        context.closePath();
        context.fill();
      } else {
        context.shadowColor = "#62f6c8";
        context.shadowBlur = 18;
        context.strokeStyle = "#62f6c8";
        context.lineWidth = 2;
        context.beginPath();
        context.arc(0, 0, 12, 0, Math.PI * 2);
        context.stroke();
        context.beginPath();
        context.moveTo(0, 0);
        context.lineTo(0, -8);
        context.moveTo(0, 0);
        context.lineTo(6, 3);
        context.stroke();
      }

      context.restore();
    }

    drawParticles(context) {
      context.save();
      context.globalCompositeOperation = "lighter";
      for (const particle of this.particles) {
        const progress = particle.life / particle.maximumLife;
        context.globalAlpha = clamp(progress, 0, 1);
        context.fillStyle = particle.color;
        context.shadowColor = particle.color;
        context.shadowBlur = 8;
        context.beginPath();
        context.arc(particle.x, particle.y, particle.size * (0.45 + progress * 0.55), 0, Math.PI * 2);
        context.fill();
      }
      context.restore();
    }

    drawFloaters(context) {
      context.save();
      context.textAlign = "center";
      context.textBaseline = "middle";
      context.font = "700 13px system-ui, sans-serif";
      for (const floater of this.floaters) {
        const progress = floater.life / floater.maximumLife;
        context.globalAlpha = clamp(progress, 0, 1);
        context.fillStyle = floater.color;
        context.shadowColor = floater.color;
        context.shadowBlur = 8;
        context.fillText(floater.text, floater.x, floater.y);
      }
      context.restore();
    }
  }

  function boot() {
    try {
      new NeonEscapeGame();
    } catch (error) {
      console.error(error);
      document.body.dataset.gameState = "error";
      const startScreen = byId("start-screen", "startScreen");
      if (startScreen) {
        startScreen.hidden = false;
        startScreen.classList.remove("hidden");
      }
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot, { once: true });
  } else {
    boot();
  }
})();
