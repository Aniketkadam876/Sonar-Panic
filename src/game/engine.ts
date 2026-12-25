import { SonarAudio } from './audio';
import { getObstacleCenterDistance, getObstacleClearance, getSpikeTriangles } from './collision';
import {
  getSkinDef,
  getSonarColorDef,
  getTrailStyleDef,
  type SkinId,
  type SonarColorId,
  type TrailStyleId,
} from './cosmetics';
import { getSpeedForDistance, getStageForDistance } from './difficulty';
import { generateValidatedPattern } from './generator';
import { ParticlePool } from './particlePool';
import type { GameMode, RunSummary } from './progression';
import { applySonarActivation, createInitialNoiseState, getNoiseWarningLevel, stepNoiseState } from './sonar';
import {
  CLOSE_CALL_PX,
  CLOSE_CALLS_PER_SHIELD,
  CORRIDOR_LEFT,
  CORRIDOR_RIGHT,
  HUNTER_DURATION_BASE,
  INITIAL_SHIELD_CHARGES,
  MAX_SHIELD_CHARGES,
  PLAYER_BASE_Y,
  PLAYER_KEYBOARD_SPEED,
  PLAYER_RADIUS,
  SHIELD_INVULN_DURATION,
  SONAR_MODES,
  WORLD_HEIGHT,
  WORLD_WIDTH,
  type CrusherObstacle,
  type FloatingCallout,
  type GamePhase,
  type HudSnapshot,
  type HunterDrone,
  type LaserObstacle,
  type NoiseState,
  type Obstacle,
  type SonarMode,
  type SonarPulse,
  type SpikeObstacle,
  type TrailPoint,
  type WallObstacle,
} from './types';

const BEST_SCORE_KEY = 'sonar_panic_best_score';
const SONAR_MODE_ORDER: SonarMode[] = ['focus', 'normal', 'emergency'];

interface AmbientMote {
  x: number;
  y: number;
  size: number;
  speedScale: number;
  driftX: number;
  alpha: number;
  layer: 0 | 1 | 2;
}

interface TunnelRib {
  y: number;
  archWidth: number;
  pillarOffset: number;
}

export class SonarPanicEngine {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private glitchCanvas: HTMLCanvasElement;
  private glitchCtx: CanvasRenderingContext2D;
  private audio: SonarAudio;
  private onHudUpdate: (snapshot: HudSnapshot) => void;
  private onRunComplete?: (run: Omit<RunSummary, 'id' | 'timestamp'>) => void;
  private particles = new ParticlePool(320);

  private rafId: number | null = null;
  private lastTime = 0;
  private elapsed = 0;
  private hudEmitTimer = 0;
  private reducedMotion = false;
  private motionMediaQuery: MediaQueryList | null = null;

  // Game mode & equipped cosmetics (purely visual)
  private mode: GameMode = 'classic';
  private skinId: SkinId = 'blue_phantom';
  private sonarColorId: SonarColorId = 'cyan';
  private trailStyleId: TrailStyleId = 'ribbon';

  // Game state
  private phase: GamePhase = 'TITLE';
  private score = 0;
  private bonusScore = 0;
  private distancePx = 0;
  private bestScore = 0;
  private isNewBest = false;
  private closeCalls = 0;
  private closeCallsTowardShield = 0;
  private shields = INITIAL_SHIELD_CHARGES;
  private shieldInvulnTimer = 0;
  private speed = 225;
  private currentStage: 1 | 2 | 3 | 4 | 5 = 1;
  private crashReason: HudSnapshot['crashReason'] = null;
  private sonarPulsesThisRun = 0;
  private huntersSurvivedThisRun = 0;
  private runDurationSec = 0;

  // Player state & living animations
  private playerX = WORLD_WIDTH * 0.5;
  private playerY = PLAYER_BASE_Y;
  private playerTargetX = WORLD_WIDTH * 0.5;
  private playerVx = 0;
  private stridePhase = 0;
  private steerLean = 0;
  private playerAlive = true;
  private playerPulseFlash = 0;
  private playerNearDanger = 0; // [0..1] subtle proximity warning glow
  private playerDefenseTimer = 0; // brief defensive flare on close call / shield break
  private playerShutdown = 0; // [0..1] light shutdown fade on game over

  // Input state
  private keysDown = new Set<string>();
  private pointerActive = false;
  private pointerId: number | null = null;

  // Sonar & Noise meter
  private sonarMode: SonarMode = 'normal';
  private noiseState: NoiseState = createInitialNoiseState();
  private noiseDecayingFast = false;
  private lastSonarCooldownMax = SONAR_MODES.normal.cooldown;

  private pulseIdCounter = 1;
  private obstacleIdCounter = 1;
  private calloutIdCounter = 1;
  private pulses: SonarPulse[] = [];
  private obstacles: Obstacle[] = [];
  private nextPatternY = 300;
  private lastPatternExitX = WORLD_WIDTH * 0.5;
  private patternIndex = 0;
  private titleDemoTimer = 0.35;

  // Ambient abyssal layers
  private motes: AmbientMote[] = [];
  private tunnelRibs: TunnelRib[] = [];

  // Hunter Drone & retreating escape state
  private hunter: HunterDrone = {
    active: false,
    x: WORLD_WIDTH * 0.5,
    y: WORLD_HEIGHT + 60,
    vx: 0,
    vy: 0,
    angle: 0,
    timeRemaining: 0,
    totalDuration: HUNTER_DURATION_BASE,
    pulsePhase: 0,
    spawnFlash: 0,
    aggression: 1,
    trail: [],
  };
  private hunterRetreating = false;
  private hunterRetreatAlpha = 0;

  // Visual juice & selective camera effects
  private trail: TrailPoint[] = [];
  private callouts: FloatingCallout[] = [];
  private shakeMag = 0;
  private shakeX = 0;
  private shakeY = 0;
  private shakeRot = 0;
  private zoom = 1;
  private targetZoom = 1;
  private slowMoTimer = 0;
  private screenFlash = 0;
  private screenFlashColor = '#00F5FF';
  private glitchIntensity = 0;
  private gridScroll = 0;
  private deathFreezeTimer = 0;
  private safeStartTimer = 0;
  private dangerDarken = 0; // gradual darkening after game over

  // Scaling cache
  private dpr = 1;
  private scale = 1;

  constructor(canvas: HTMLCanvasElement, onHudUpdate: (snapshot: HudSnapshot) => void) {
    this.canvas = canvas;
    const context = canvas.getContext('2d', { alpha: false });
    if (!context) throw new Error('Could not acquire 2D canvas context');
    this.ctx = context;

    this.glitchCanvas = document.createElement('canvas');
    const gCtx = this.glitchCanvas.getContext('2d');
    if (!gCtx) throw new Error('Could not acquire offscreen glitch context');
    this.glitchCtx = gCtx;

    this.audio = new SonarAudio();
    this.onHudUpdate = onHudUpdate;

    if (typeof window !== 'undefined' && window.matchMedia) {
      this.motionMediaQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
      this.reducedMotion = this.motionMediaQuery.matches;
      this.motionMediaQuery.addEventListener?.('change', this.handleReducedMotionChange);
    }

    this.bestScore = this.loadBestScore();
    this.initEnvironment();
    this.resize();
    this.seedTitleShowcase();
    this.bindEvents();
    this.emitHud();
  }

  private handleReducedMotionChange = (e: MediaQueryListEvent): void => {
    this.reducedMotion = e.matches;
  };

  private initEnvironment(): void {
    // Three depth tiers of abyssal floating particles (marine snow / deep-space motes)
    this.motes = [];
    for (let i = 0; i < 68; i++) {
      const layer = (i % 3) as 0 | 1 | 2;
      this.motes.push({
        x: Math.random() * WORLD_WIDTH,
        y: Math.random() * WORLD_HEIGHT,
        size: layer === 0 ? 0.9 + Math.random() * 0.8 : layer === 1 ? 1.4 + Math.random() * 1.1 : 2.1 + Math.random() * 1.4,
        speedScale: layer === 0 ? 0.16 : layer === 1 ? 0.34 : 0.62,
        driftX: (Math.random() - 0.5) * (layer === 2 ? 14 : 6),
        alpha: layer === 0 ? 0.12 + Math.random() * 0.12 : layer === 1 ? 0.18 + Math.random() * 0.14 : 0.24 + Math.random() * 0.16,
        layer,
      });
    }

    // Distant underwater/tunnel structural silhouettes revealed strictly by sonar pulses
    this.tunnelRibs = [];
    for (let i = 0; i < 7; i++) {
      this.tunnelRibs.push({
        y: i * 135 - 60,
        archWidth: 270 + (i % 2) * 55,
        pillarOffset: 38 + (i % 3) * 26,
      });
    }
  }

  private loadBestScore(): number {
    try {
      const val = parseInt(localStorage.getItem(BEST_SCORE_KEY) || '0', 10);
      return Number.isFinite(val) && val > 0 ? val : 0;
    } catch {
      return 0;
    }
  }

  private saveBestScore(val: number): void {
    try {
      localStorage.setItem(BEST_SCORE_KEY, String(val));
    } catch {
      // ignore storage errors
    }
  }

  public startLoop(): void {
    if (this.rafId !== null) return;
    this.lastTime = performance.now();
    const tick = (now: number) => {
      const rawDt = Math.min(0.05, Math.max(0.001, (now - this.lastTime) / 1000));
      this.lastTime = now;
      this.update(rawDt);
      this.render();
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  public destroy(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.motionMediaQuery?.removeEventListener?.('change', this.handleReducedMotionChange);
    this.unbindEvents();
    this.audio.updateAmbience(0, false, false);
  }

  public resize = (): void => {
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    const w = Math.round(rect.width * this.dpr);
    const h = Math.round(rect.height * this.dpr);
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
      this.glitchCanvas.width = w;
      this.glitchCanvas.height = h;
    }
    this.scale = w / WORLD_WIDTH;
  };

  public toggleMute(): boolean {
    this.audio.unlock();
    const muted = this.audio.toggleMute();
    this.emitHud();
    return muted;
  }

  public setOnRunComplete(cb: (run: Omit<RunSummary, 'id' | 'timestamp'>) => void): void {
    this.onRunComplete = cb;
  }

  public setGameMode(mode: GameMode): void {
    if (this.phase === 'PLAYING') return;
    this.mode = mode;
    this.emitHud();
  }

  public setCosmetics(cosmetics: { skinId: SkinId; sonarColorId: SonarColorId; trailStyleId: TrailStyleId }): void {
    this.skinId = cosmetics.skinId;
    this.sonarColorId = cosmetics.sonarColorId;
    this.trailStyleId = cosmetics.trailStyleId;
    this.emitHud();
  }

  public setSonarMode(mode: SonarMode): void {
    this.sonarMode = mode;
    this.emitHud();
  }

  public cycleSonarMode(dir: 1 | -1): void {
    const idx = SONAR_MODE_ORDER.indexOf(this.sonarMode);
    this.sonarMode = SONAR_MODE_ORDER[(idx + dir + SONAR_MODE_ORDER.length) % SONAR_MODE_ORDER.length];
    this.emitHud();
  }

  public pauseGame(): void {
    if (this.phase !== 'PLAYING') return;
    this.phase = 'PAUSED';
    this.pointerActive = false;
    this.pointerId = null;
    this.keysDown.clear();
    this.audio.updateAmbience(0, false, false);
    this.emitHud();
  }

  public resumeGame(): void {
    if (this.phase !== 'PAUSED') return;
    this.audio.unlock();
    this.phase = 'PLAYING';
    this.lastTime = performance.now();
    this.emitHud();
  }

  public togglePause(): void {
    if (this.phase === 'PLAYING') this.pauseGame();
    else if (this.phase === 'PAUSED') this.resumeGame();
  }

  public startGame(): void {
    this.audio.unlock();
    this.phase = 'PLAYING';
    this.score = 0;
    this.bonusScore = 0;
    this.distancePx = 0;
    this.isNewBest = false;
    this.closeCalls = 0;
    this.closeCallsTowardShield = 0;
    this.sonarPulsesThisRun = 0;
    this.huntersSurvivedThisRun = 0;
    this.runDurationSec = 0;
    // Hardcore starts with 0 shields (must earn them via close calls!)
    this.shields = this.mode === 'hardcore' ? 0 : INITIAL_SHIELD_CHARGES;
    this.shieldInvulnTimer = 0;
    this.currentStage = 1;
    this.speed = getSpeedForDistance(0) * (this.mode === 'hardcore' ? 1.22 : 1.0);
    this.crashReason = null;

    this.playerX = WORLD_WIDTH * 0.5;
    this.playerY = PLAYER_BASE_Y;
    this.playerTargetX = WORLD_WIDTH * 0.5;
    this.playerVx = 0;
    this.steerLean = 0;
    this.playerAlive = true;
    this.playerPulseFlash = 0;
    this.playerNearDanger = 0;
    this.playerDefenseTimer = 0;
    this.playerShutdown = 0;

    this.keysDown.clear();
    this.pointerActive = false;
    this.pointerId = null;

    this.noiseState = createInitialNoiseState();
    this.noiseDecayingFast = false;
    this.lastSonarCooldownMax = SONAR_MODES[this.sonarMode].cooldown;

    this.pulses = [];
    this.obstacles = [];
    this.particles.clear();
    this.trail = [];
    this.callouts = [];
    this.patternIndex = 0;
    this.nextPatternY = 300;
    this.lastPatternExitX = WORLD_WIDTH * 0.5;
    this.safeStartTimer = 0.25;

    this.hunter.active = false;
    this.hunter.x = WORLD_WIDTH * 0.5;
    this.hunter.y = WORLD_HEIGHT + 70;
    this.hunter.vx = 0;
    this.hunter.vy = 0;
    this.hunter.timeRemaining = 0;
    this.hunter.totalDuration = HUNTER_DURATION_BASE;
    this.hunter.trail = [];
    this.hunter.spawnFlash = 0;
    this.hunterRetreating = false;
    this.hunterRetreatAlpha = 0;

    this.shakeMag = 0;
    this.shakeX = 0;
    this.shakeY = 0;
    this.shakeRot = 0;
    this.zoom = 1;
    this.targetZoom = 1;
    this.slowMoTimer = 0;
    this.screenFlash = 0;
    this.glitchIntensity = 0;
    this.deathFreezeTimer = 0;
    this.dangerDarken = 0;
    this.lastTime = performance.now();

    this.populateObstacles();
    this.triggerSonarPulse(this.sonarMode, true);
    this.emitHud();
  }

  public triggerSonarPulse(modeOverride?: SonarMode, isFreeOpening = false): void {
    this.audio.unlock();
    if (this.phase === 'TITLE') {
      this.startGame();
      return;
    }
    if (this.phase !== 'PLAYING' || !this.playerAlive) return;

    const mode = modeOverride ?? this.sonarMode;
    const cfg = SONAR_MODES[mode];
    const stageCfg = getStageForDistance(Math.floor(this.distancePx / 10));
    const hunterDuration = stageCfg.hunterDuration + (this.mode === 'hardcore' ? 0.6 : 0);
    const waveColor = mode === 'normal' ? getSonarColorDef(this.sonarColorId).color : cfg.color;

    const result = applySonarActivation(this.noiseState, mode, hunterDuration, isFreeOpening);
    if (!result.activated) return;

    if (!isFreeOpening) {
      this.sonarPulsesThisRun += 1;
    }

    this.lastSonarCooldownMax = isFreeOpening ? 0.12 : cfg.cooldown;
    const noiseRatio = this.noiseState.noise / 100;

    // 1. Bright initiation flash on player
    this.playerPulseFlash = 1.0;

    // Expanding shockwave ring burst at origin
    this.particles.spawn({
      x: this.playerX,
      y: this.playerY,
      vx: 0,
      vy: 0,
      size: 10,
      growRate: mode === 'emergency' ? 320 : 210,
      maxLife: 0.24,
      color: waveColor,
      glow: true,
      kind: 'ring',
    });

    // 2. Primary mode-tuned scanning wave
    this.pulses.push({
      id: this.pulseIdCounter++,
      mode,
      x: this.playerX,
      y: this.playerY,
      radius: 12,
      maxRadius: cfg.radius,
      speed: cfg.speed,
      alpha: 1,
      lineWidth: cfg.lineWidth,
      revealHold: cfg.revealHold,
      fadeDuration: cfg.fadeDuration,
      color: waveColor,
      panicTint: noiseRatio >= 0.7 ? Math.min(1, (noiseRatio - 0.7) / 0.3) : 0,
    });

    // Secondary harmonic ring (distinct double-blast for Emergency)
    this.pulses.push({
      id: this.pulseIdCounter++,
      mode,
      x: this.playerX,
      y: this.playerY,
      radius: 4,
      maxRadius: cfg.radius * (mode === 'emergency' ? 0.82 : 0.65),
      speed: cfg.speed * (mode === 'emergency' ? 0.85 : 0.72),
      alpha: mode === 'emergency' ? 0.78 : 0.5,
      lineWidth: Math.max(1.4, cfg.lineWidth * 0.42),
      revealHold: cfg.revealHold * 0.65,
      fadeDuration: cfg.fadeDuration,
      color: waveColor,
      panicTint: noiseRatio >= 0.7 ? Math.min(1, (noiseRatio - 0.7) / 0.3) : 0,
    });

    // Selective camera shake on pulse initiation
    if (!this.reducedMotion) {
      const shakeBoost = mode === 'emergency' ? 11.5 : mode === 'focus' ? 4.2 : 6.8;
      this.shakeMag = Math.max(this.shakeMag, shakeBoost + noiseRatio * 3.5);
      this.zoom = Math.max(this.zoom, mode === 'emergency' ? 1.032 : 1.016);
    }

    // Pooled sparks travelling outward with the wave initiation
    const sparkCount = mode === 'emergency' ? 22 : mode === 'focus' ? 10 : 14;
    for (let i = 0; i < sparkCount; i++) {
      const a = mode === 'focus' ? -Math.PI * 0.5 + (Math.random() - 0.5) * 1.6 : (Math.PI * 2 * i) / sparkCount + Math.random() * 0.25;
      const spd = (mode === 'emergency' ? 175 : 120) + Math.random() * 145;
      this.particles.spawn({
        x: this.playerX,
        y: this.playerY,
        vx: Math.cos(a) * spd,
        vy: Math.sin(a) * spd,
        size: 1.8 + Math.random() * 2.2,
        maxLife: 0.28 + Math.random() * 0.16,
        color: noiseRatio >= 0.85 ? '#FF3B6B' : cfg.color,
        glow: true,
        drag: 0.91,
        kind: 'spark',
      });
    }

    this.audio.playSonarPing(noiseRatio, mode);

    if (result.crossedImminent && !result.triggeredHunter) {
      this.audio.playNoiseWarning(true);
      this.callouts.push({
        id: this.calloutIdCounter++,
        x: WORLD_WIDTH * 0.5,
        y: PLAYER_BASE_Y - 125,
        text: 'HUNTER IMMINENT',
        color: '#FF1744',
        life: 0,
        maxLife: 0.88,
        scale: 1.02,
      });
    } else if (result.crossedWarning && !result.triggeredHunter) {
      this.audio.playNoiseWarning(false);
    }

    if (result.triggeredHunter) {
      const hDur = stageCfg.hunterDuration + (this.mode === 'hardcore' ? 0.6 : 0);
      const hAggr = stageCfg.hunterAggression * (this.mode === 'hardcore' ? 1.3 : 1.0);
      this.spawnHunterDrone(hDur, hAggr);
    }

    this.emitHud();
  }

  private spawnHunterDrone(duration: number, aggression: number): void {
    this.hunter.active = true;
    this.hunterRetreating = false;
    this.hunterRetreatAlpha = 0;
    this.hunter.x = Math.max(CORRIDOR_LEFT + 44, Math.min(CORRIDOR_RIGHT - 44, this.playerX + (Math.random() - 0.5) * 140));
    this.hunter.y = WORLD_HEIGHT + 72;
    this.hunter.vx = 0;
    this.hunter.vy = -420;
    this.hunter.timeRemaining = duration;
    this.hunter.totalDuration = duration;
    this.hunter.aggression = aggression;
    this.hunter.pulsePhase = 0;
    this.hunter.spawnFlash = 1.0;
    this.hunter.trail = [];

    if (!this.reducedMotion) {
      this.shakeMag = 20;
      this.glitchIntensity = 0.95;
      this.targetZoom = 1.04;
    }
    this.screenFlash = 0.55;
    this.screenFlashColor = '#FF1744';

    this.callouts.push({
      id: this.calloutIdCounter++,
      x: WORLD_WIDTH * 0.5,
      y: PLAYER_BASE_Y - 115,
      text: 'SOMETHING HEARD YOU',
      subtext: 'EVADE THE HUNTER',
      color: '#FF1744',
      life: 0,
      maxLife: 1.45,
      scale: 1.12,
    });

    this.audio.playHunterSpawn();
  }

  private defeatHunterDrone(): void {
    this.hunter.active = false;
    this.hunterRetreating = true;
    this.hunterRetreatAlpha = 1.0;
    this.huntersSurvivedThisRun += 1;
    this.bonusScore += 100;
    this.screenFlash = 0.28;
    this.screenFlashColor = '#00F5FF';
    if (!this.reducedMotion) {
      this.shakeMag = 10;
      this.glitchIntensity = 0.22;
    }

    for (let i = 0; i < 32; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = 75 + Math.random() * 260;
      this.particles.spawn({
        x: this.hunter.x,
        y: Math.min(WORLD_HEIGHT - 20, this.hunter.y),
        vx: Math.cos(a) * spd,
        vy: Math.sin(a) * spd,
        size: 2.5 + Math.random() * 3.5,
        maxLife: 0.48 + Math.random() * 0.35,
        color: i % 3 === 0 ? '#FFFFFF' : '#FF1744',
        glow: true,
        drag: 0.92,
        kind: i % 2 === 0 ? 'shard' : 'spark',
        angle: Math.random() * Math.PI * 2,
        vAngle: (Math.random() - 0.5) * 14,
      });
    }

    this.callouts.push({
      id: this.calloutIdCounter++,
      x: WORLD_WIDTH * 0.5,
      y: PLAYER_BASE_Y - 95,
      text: 'ESCAPED! +100',
      color: '#00F5FF',
      life: 0,
      maxLife: 1.05,
      scale: 1.12,
    });

    this.audio.playHunterCleared();
  }

  private seedTitleShowcase(): void {
    this.obstacles = [];
    this.obstacles.push({
      id: this.obstacleIdCounter++,
      kind: 'wall',
      x: CORRIDOR_LEFT,
      y: 195,
      width: 145,
      height: 22,
      revealHold: 0.4,
      fadeDuration: 0.4,
      alpha: 0.4,
      hitByPulses: [],
      pingFlash: 0,
      closeCallAwarded: false,
      closeCallFlash: 0,
    });
    this.obstacles.push({
      id: this.obstacleIdCounter++,
      kind: 'spike',
      x: CORRIDOR_LEFT + 145,
      y: 206,
      count: 2,
      toothWidth: 16,
      height: 22,
      orientation: 'right',
      revealHold: 0.4,
      fadeDuration: 0.4,
      alpha: 0.4,
      hitByPulses: [],
      pingFlash: 0,
      closeCallAwarded: false,
      closeCallFlash: 0,
    });
    this.obstacles.push({
      id: this.obstacleIdCounter++,
      kind: 'laser',
      x: WORLD_WIDTH * 0.62,
      y: 345,
      length: 138,
      thickness: 6,
      angle: 0.5,
      angularSpeed: 1.3,
      revealHold: 0.6,
      fadeDuration: 0.4,
      alpha: 0.6,
      hitByPulses: [],
      pingFlash: 0,
      closeCallAwarded: false,
      closeCallFlash: 0,
    });
    this.obstacles.push({
      id: this.obstacleIdCounter++,
      kind: 'crusher',
      x: WORLD_WIDTH * 0.35,
      y: 475,
      width: 108,
      height: 36,
      centerX: WORLD_WIDTH * 0.5,
      amplitude: 110,
      speed: 1.25,
      phase: 0.4,
      vx: 0,
      revealHold: 0.5,
      fadeDuration: 0.4,
      alpha: 0.5,
      hitByPulses: [],
      pingFlash: 0,
      closeCallAwarded: false,
      closeCallFlash: 0,
    });
  }

  private populateObstacles(): void {
    const distanceM = Math.floor(this.distancePx / 10);
    const baseStage = getStageForDistance(distanceM);
    const isHardcore = this.mode === 'hardcore';
    const stage = isHardcore
      ? {
          ...baseStage,
          minGapWidth: Math.max(82, baseStage.minGapWidth - 10),
          patternSpacing: Math.max(175, baseStage.patternSpacing - 18),
          laserSpeedScale: baseStage.laserSpeedScale * 1.18,
          crusherSpeedScale: baseStage.crusherSpeedScale * 1.18,
        }
      : baseStage;
    const speedAtSpawn = getSpeedForDistance(distanceM) * (isHardcore ? 1.22 : 1.0);

    while (this.nextPatternY > -420) {
      let forced: number | undefined;
      if (this.patternIndex === 0) forced = 0;
      else if (this.patternIndex === 1) forced = 4;
      else if (this.patternIndex === 2) forced = 3;

      const generated = generateValidatedPattern(
        this.nextPatternY,
        stage,
        speedAtSpawn,
        this.playerY,
        this.lastPatternExitX,
        () => this.obstacleIdCounter++,
        forced
      );

      for (const o of generated.obstacles) {
        this.obstacles.push(o);
      }
      this.lastPatternExitX = generated.exitX;
      this.patternIndex++;

      const spacing = stage.patternSpacing + Math.random() * stage.spacingJitter;
      this.nextPatternY -= spacing;
    }
  }

  private absorbHitWithShield(reason: HudSnapshot['crashReason'], hitX: number, hitY: number): void {
    this.shields -= 1;
    this.shieldInvulnTimer = SHIELD_INVULN_DURATION;
    this.playerDefenseTimer = 0.65;
    if (!this.reducedMotion) {
      this.shakeMag = 15;
      this.slowMoTimer = 0.16;
    }
    this.screenFlash = 0.42;
    this.screenFlashColor = '#38F5C8';

    if (reason === 'hunter') {
      this.hunter.y = Math.min(WORLD_HEIGHT - 20, this.playerY + 145);
      this.hunter.vy = 220;
    }

    this.particles.spawn({
      x: this.playerX,
      y: this.playerY,
      vx: 0,
      vy: 0,
      size: 16,
      growRate: 340,
      maxLife: 0.34,
      color: '#38F5C8',
      glow: true,
      kind: 'ring',
    });

    for (let i = 0; i < 24; i++) {
      const a = (Math.PI * 2 * i) / 24 + Math.random() * 0.2;
      const spd = 120 + Math.random() * 220;
      this.particles.spawn({
        x: (this.playerX + hitX) * 0.5,
        y: (this.playerY + hitY) * 0.5,
        vx: Math.cos(a) * spd,
        vy: Math.sin(a) * spd,
        size: 2.5 + Math.random() * 3.5,
        maxLife: 0.42 + Math.random() * 0.25,
        color: i % 2 === 0 ? '#FFFFFF' : '#38F5C8',
        glow: true,
        drag: 0.92,
        kind: 'shard',
        angle: Math.random() * Math.PI * 2,
        vAngle: (Math.random() - 0.5) * 16,
      });
    }

    this.callouts.push({
      id: this.calloutIdCounter++,
      x: WORLD_WIDTH * 0.5,
      y: this.playerY - 62,
      text: 'SHIELD BROKEN!',
      subtext: 'TEMPORARY IMMUNITY',
      color: '#38F5C8',
      life: 0,
      maxLife: 0.95,
      scale: 1.05,
    });

    this.audio.playShieldBreak();
    this.emitHud();
  }

  private handleHazardImpact(reason: HudSnapshot['crashReason'], hitX: number, hitY: number): void {
    if (!this.playerAlive) return;
    if (this.shieldInvulnTimer > 0) return;

    if (this.shields > 0) {
      this.absorbHitWithShield(reason, hitX, hitY);
      return;
    }

    this.triggerCrash(reason, hitX, hitY);
  }

  private triggerCrash(reason: HudSnapshot['crashReason'], hitX: number, hitY: number): void {
    if (!this.playerAlive) return;
    this.playerAlive = false;
    this.phase = 'GAME_OVER';
    this.crashReason = reason;
    this.deathFreezeTimer = 0.09;
    this.playerShutdown = 0.01;
    this.dangerDarken = 0;

    if (!this.reducedMotion) {
      this.shakeMag = 24;
      this.glitchIntensity = 0.85;
    }
    this.screenFlash = 0.72;
    this.screenFlashColor = '#FF1E42';

    for (const obs of this.obstacles) {
      if (Math.abs(obs.y - this.playerY) < 260) {
        obs.revealHold = 1.6;
        obs.alpha = 1;
        obs.pingFlash = 0.8;
      }
    }

    this.particles.spawn({
      x: this.playerX,
      y: this.playerY,
      vx: 0,
      vy: 0,
      size: 12,
      growRate: 380,
      maxLife: 0.45,
      color: '#FF1E42',
      glow: true,
      kind: 'ring',
    });

    for (let i = 0; i < 48; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = 75 + Math.random() * 350;
      const isWhite = i < 20;
      const isCyan = i >= 20 && i < 32;
      this.particles.spawn({
        x: (this.playerX + hitX) * 0.5,
        y: (this.playerY + hitY) * 0.5,
        vx: Math.cos(a) * spd,
        vy: Math.sin(a) * spd,
        size: isWhite ? 3 + Math.random() * 5 : 2 + Math.random() * 4,
        maxLife: 0.48 + Math.random() * 0.58,
        color: isWhite ? '#FFFFFF' : isCyan ? '#00F5FF' : '#FF1E42',
        glow: true,
        drag: 0.94,
        kind: i % 2 === 0 ? 'shard' : 'spark',
        angle: Math.random() * Math.PI * 2,
        vAngle: (Math.random() - 0.5) * 18,
      });
    }

    const scoreMult = this.mode === 'hardcore' ? 2.0 : 1.0;
    const finalDist = Math.floor(this.distancePx / 10);
    const finalScore = Math.round((finalDist + this.bonusScore) * scoreMult);
    this.score = finalScore;
    if (finalScore > this.bestScore) {
      this.bestScore = finalScore;
      this.isNewBest = true;
      this.saveBestScore(finalScore);
    }

    this.onRunComplete?.({
      mode: this.mode,
      score: finalScore,
      distance: finalDist,
      durationSec: Math.max(0.5, this.runDurationSec),
      closeCalls: this.closeCalls,
      sonarPulses: this.sonarPulsesThisRun,
      huntersSurvived: this.huntersSurvivedThisRun,
      stage: this.currentStage,
    });

    this.audio.playCrashShatter();
    this.audio.updateAmbience(0, false, false);
    this.emitHud();
  }

  private update(rawDt: number): void {
    if (this.phase === 'PAUSED') return;

    this.elapsed += rawDt;

    if (this.deathFreezeTimer > 0) {
      this.deathFreezeTimer -= rawDt;
      return;
    }

    // Slow-motion flash on close call / shield break
    let timeScale = 1;
    if (this.slowMoTimer > 0) {
      this.slowMoTimer = Math.max(0, this.slowMoTimer - rawDt);
      timeScale = this.reducedMotion ? 0.65 : 0.25;
    }
    const dt = rawDt * timeScale;

    // Camera zoom spring & controlled shake decay
    this.zoom += (this.targetZoom - this.zoom) * Math.min(1, rawDt * 10);
    const baselineZoom = this.hunter.active && !this.reducedMotion ? 1.032 : 1.0;
    this.targetZoom += (baselineZoom - this.targetZoom) * Math.min(1, rawDt * 4);

    if (this.shakeMag > 0.1 && !this.reducedMotion) {
      this.shakeX = (Math.random() - 0.5) * 2 * this.shakeMag;
      this.shakeY = (Math.random() - 0.5) * 2 * this.shakeMag;
      this.shakeRot = (Math.random() - 0.5) * 0.01 * (this.shakeMag / 10);
      this.shakeMag *= Math.pow(0.014, rawDt);
    } else {
      this.shakeMag = 0;
      this.shakeX = 0;
      this.shakeY = 0;
      this.shakeRot = 0;
    }

    this.screenFlash = Math.max(0, this.screenFlash - rawDt * 2.8);
    this.playerPulseFlash = Math.max(0, this.playerPulseFlash - rawDt * 4.2);
    this.playerDefenseTimer = Math.max(0, this.playerDefenseTimer - rawDt);

    if (!this.hunter.active) {
      this.glitchIntensity = Math.max(0, this.glitchIntensity - rawDt * 2.2);
    }

    // Update retreating hunter fade-out animation
    if (this.hunterRetreating) {
      this.hunter.y += 165 * rawDt;
      this.hunterRetreatAlpha = Math.max(0, this.hunterRetreatAlpha - rawDt * 1.15);
      if (Math.random() < 0.55) {
        this.particles.spawn({
          x: this.hunter.x + (Math.random() - 0.5) * 24,
          y: this.hunter.y,
          vx: (Math.random() - 0.5) * 40,
          vy: -30 - Math.random() * 40,
          size: 1.8 + Math.random() * 2,
          maxLife: 0.35,
          color: '#FF1744',
          glow: true,
          drag: 0.94,
          kind: 'ember',
        });
      }
      if (this.hunterRetreatAlpha <= 0 || this.hunter.y > WORLD_HEIGHT + 80) {
        this.hunterRetreating = false;
      }
    }

    // Ambient Title Showcase
    if (this.phase === 'TITLE') {
      const ambientScroll = 72 * rawDt;
      this.gridScroll = (this.gridScroll + ambientScroll) % 45;
      this.updateEnvironment(rawDt, ambientScroll);
      this.titleDemoTimer -= rawDt;
      if (this.titleDemoTimer <= 0) {
        this.titleDemoTimer = 2.05;
        this.pulses.push({
          id: this.pulseIdCounter++,
          mode: 'normal',
          x: WORLD_WIDTH * 0.5,
          y: PLAYER_BASE_Y,
          radius: 14,
          maxRadius: 640,
          speed: 520,
          alpha: 0.9,
          lineWidth: 3.4,
          revealHold: 0.85,
          fadeDuration: 0.45,
          color: getSonarColorDef(this.sonarColorId).color,
          ambient: true,
          panicTint: 0,
        });
        this.playerPulseFlash = 0.85;
      }
      this.stridePhase += rawDt * 7;
      this.updatePulses(rawDt);
      this.updateObstacles(rawDt, 0);
      this.particles.update(rawDt);
      return;
    }

    if (this.phase === 'PLAYING' && this.playerAlive) {
      if (this.safeStartTimer > 0) this.safeStartTimer -= rawDt;
      if (this.shieldInvulnTimer > 0) this.shieldInvulnTimer = Math.max(0, this.shieldInvulnTimer - rawDt);

      const distanceM = Math.floor(this.distancePx / 10);
      const stageCfg = getStageForDistance(distanceM);
      if (stageCfg.stage > this.currentStage) {
        this.currentStage = stageCfg.stage;
        this.callouts.push({
          id: this.calloutIdCounter++,
          x: WORLD_WIDTH * 0.5,
          y: 235,
          text: `STAGE ${stageCfg.stage} · ${stageCfg.name}`,
          color: stageCfg.stage >= 5 ? '#FF1744' : stageCfg.stage >= 4 ? '#FF8A1F' : '#00F5FF',
          life: 0,
          maxLife: 1.35,
          scale: 0.95,
        });
      }

      const isHardcore = this.mode === 'hardcore';
      this.runDurationSec += rawDt;
      this.speed = getSpeedForDistance(distanceM) * (isHardcore ? 1.22 : 1.0);
      const dy = this.speed * dt;
      this.distancePx += dy;
      this.nextPatternY += dy;
      this.gridScroll = (this.gridScroll + dy) % 45;
      this.updateEnvironment(dt, dy);

      const mult = isHardcore ? 2.0 : 1.0;
      const newScore = Math.round((Math.floor(this.distancePx / 10) + this.bonusScore) * mult);
      this.score = newScore;
      if (newScore > this.bestScore) this.isNewBest = true;

      let keyDir = 0;
      if (this.keysDown.has('ArrowLeft') || this.keysDown.has('KeyA')) keyDir -= 1;
      if (this.keysDown.has('ArrowRight') || this.keysDown.has('KeyD')) keyDir += 1;
      if (keyDir !== 0) {
        this.playerTargetX += keyDir * PLAYER_KEYBOARD_SPEED * dt;
      }

      const minX = CORRIDOR_LEFT + PLAYER_RADIUS + 2;
      const maxX = CORRIDOR_RIGHT - PLAYER_RADIUS - 2;
      this.playerTargetX = Math.max(minX, Math.min(maxX, this.playerTargetX));

      const prevX = this.playerX;
      this.playerX += (this.playerTargetX - this.playerX) * Math.min(1, dt * 22);
      this.playerX = Math.max(minX, Math.min(maxX, this.playerX));
      this.playerVx = (this.playerX - prevX) / Math.max(0.0001, dt);
      this.steerLean += (Math.max(-0.6, Math.min(0.6, this.playerVx / 480)) - this.steerLean) * Math.min(1, dt * 16);
      this.stridePhase += dt * (11 + (this.speed - 225) * 0.032);

      // Velocity-responsive glowing energy trail!
      const speedNorm = Math.min(1, Math.abs(this.playerVx) / 360);
      this.trail.unshift({
        x: this.playerX,
        y: this.playerY + 6,
        age: 0,
        maxAge: 0.18 + speedNorm * 0.24 + (this.hunter.active ? 0.08 : 0),
        panic: this.hunter.active || this.noiseState.noise >= 70,
      });

      if (Math.random() < (this.hunter.active ? 0.92 : 0.28 + speedNorm * 0.65)) {
        const trailDef = getTrailStyleDef(this.trailStyleId);
        this.particles.spawn({
          x: this.playerX + (Math.random() - 0.5) * 9,
          y: this.playerY + 10 + Math.random() * 5,
          vx: (Math.random() - 0.5) * 28 - this.playerVx * 0.1,
          vy: this.speed * 0.55 + Math.random() * 60,
          size: 1.3 + Math.random() * 1.9 + speedNorm * 0.7,
          maxLife: 0.22 + Math.random() * 0.2,
          color: this.hunter.active ? (Math.random() < 0.5 ? '#FF1744' : '#FF8A80') : Math.random() < 0.68 ? trailDef.primaryColor : trailDef.secondaryColor,
          glow: true,
          drag: 0.96,
          kind: 'spark',
        });
      }

      const noiseStep = stepNoiseState(this.noiseState, rawDt);
      this.noiseDecayingFast = noiseStep.decayingFast;
      if (noiseStep.hunterCleared && this.hunter.active) {
        this.defeatHunterDrone();
      } else if (this.hunter.active) {
        this.hunter.timeRemaining = this.noiseState.hunterTimeRemaining;
      }

      this.populateObstacles();
      this.updatePulses(dt);
      this.updateObstacles(dt, dy);
      this.updateHunterDrone(dt);

      if (this.safeStartTimer <= 0) {
        this.checkCollisions();
      }

      this.audio.updateAmbience(this.noiseState.noise / 100, this.hunter.active, true);
    } else if (this.phase === 'GAME_OVER') {
      this.playerShutdown = Math.min(1, this.playerShutdown + rawDt * 1.45);
      this.dangerDarken = Math.min(1, this.dangerDarken + rawDt * 1.1);
      this.updatePulses(rawDt * 0.35);
      this.updateObstacles(rawDt * 0.25, 0);
      this.updateEnvironment(rawDt, 14 * rawDt);
    }

    for (let i = this.trail.length - 1; i >= 0; i--) {
      const pt = this.trail[i];
      pt.age += dt;
      if (this.phase === 'PLAYING') pt.y += this.speed * dt;
      if (pt.age >= pt.maxAge) this.trail.splice(i, 1);
    }
    this.particles.update(rawDt);
    this.updateCallouts(rawDt);

    this.hudEmitTimer += rawDt;
    if (this.hudEmitTimer >= 0.05) {
      this.hudEmitTimer = 0;
      this.emitHud();
    }
  }

  private updateEnvironment(dt: number, scrollDy: number): void {
    for (const m of this.motes) {
      m.y += scrollDy * m.speedScale;
      m.x += m.driftX * dt;
      if (m.y > WORLD_HEIGHT + 12) {
        m.y = -12;
        m.x = Math.random() * WORLD_WIDTH;
      }
      if (m.x < 0) m.x = WORLD_WIDTH;
      if (m.x > WORLD_WIDTH) m.x = 0;
    }

    for (const rib of this.tunnelRibs) {
      rib.y += scrollDy * 0.36;
      if (rib.y > WORLD_HEIGHT + 110) {
        rib.y -= 7 * 135;
      }
    }
  }

  private updatePulses(dt: number): void {
    for (let i = this.pulses.length - 1; i >= 0; i--) {
      const p = this.pulses[i];
      p.radius += p.speed * dt;
      if (this.phase === 'PLAYING') p.y += this.speed * dt * 0.22;
      const progress = p.radius / p.maxRadius;
      p.alpha = Math.max(0, (1 - progress * progress) * (p.ambient ? 0.68 : 1));

      // Subtle particles riding along the expanding sonar ring edge!
      if (!p.ambient && !this.reducedMotion && Math.random() < 0.72) {
        const a = Math.random() * Math.PI * 2;
        const rx = p.x + Math.cos(a) * p.radius;
        const ry = p.y + Math.sin(a) * p.radius;
        if (rx > CORRIDOR_LEFT && rx < CORRIDOR_RIGHT && ry > 0 && ry < WORLD_HEIGHT) {
          this.particles.spawn({
            x: rx,
            y: ry,
            vx: Math.cos(a) * 38,
            vy: Math.sin(a) * 38,
            size: 1.4 + Math.random() * 1.4,
            maxLife: 0.22,
            color: p.color,
            glow: true,
            drag: 0.88,
            kind: 'dust',
          });
        }
      }

      for (const obs of this.obstacles) {
        if (obs.hitByPulses.includes(p.id)) continue;
        const { dist, cx, cy } = getObstacleCenterDistance(p.x, p.y, obs);
        if (p.radius >= dist && dist > p.radius - 118) {
          obs.hitByPulses.push(p.id);
          if (obs.hitByPulses.length > 6) obs.hitByPulses.shift();
          obs.revealHold = Math.max(obs.revealHold, p.revealHold);
          obs.fadeDuration = p.fadeDuration;
          obs.alpha = 1;
          obs.pingFlash = 1.0;

          if (!p.ambient && cy > -40 && cy < WORLD_HEIGHT + 40) {
            for (let s = 0; s < 5; s++) {
              const ang = Math.atan2(p.y - cy, p.x - cx) + (Math.random() - 0.5) * 1.5;
              const spd = 48 + Math.random() * 105;
              this.particles.spawn({
                x: cx,
                y: cy,
                vx: Math.cos(ang) * spd,
                vy: Math.sin(ang) * spd,
                size: 1.6 + Math.random() * 1.8,
                maxLife: 0.24 + Math.random() * 0.14,
                color: p.color,
                glow: true,
                drag: 0.88,
                kind: 'spark',
              });
            }
          }
        }
      }

      if (p.radius >= p.maxRadius) {
        this.pulses.splice(i, 1);
      }
    }
  }

  private updateObstacles(dt: number, scrollDy: number): void {
    for (let i = this.obstacles.length - 1; i >= 0; i--) {
      const obs = this.obstacles[i];
      obs.y += scrollDy;

      if (obs.kind === 'laser') {
        obs.angle += obs.angularSpeed * dt;
        // Glowing tangential sparks from illuminated rotating laser tips
        if (obs.alpha > 0.35 && Math.random() < 0.22 && obs.y > 0 && obs.y < WORLD_HEIGHT) {
          const half = obs.length * 0.5;
          const end = Math.random() < 0.5 ? 1 : -1;
          const ex = obs.x + Math.cos(obs.angle) * half * end;
          const ey = obs.y + Math.sin(obs.angle) * half * end;
          this.particles.spawn({
            x: ex,
            y: ey,
            vx: -Math.sin(obs.angle) * end * 45 + (Math.random() - 0.5) * 24,
            vy: Math.cos(obs.angle) * end * 45 + (Math.random() - 0.5) * 24,
            size: 1.5,
            maxLife: 0.22,
            color: '#FF4B8B',
            glow: true,
            drag: 0.9,
            kind: 'spark',
          });
        }
      } else if (obs.kind === 'crusher') {
        const oldX = obs.x;
        const oldSin = Math.sin(obs.phase);
        obs.phase += obs.speed * dt;
        const newSin = Math.sin(obs.phase);
        obs.x = obs.centerX + newSin * obs.amplitude;
        obs.vx = (obs.x - oldX) / Math.max(0.0001, dt);

        // Impact spark puff & subtle shake when slamming either limit!
        const hitPeak = (oldSin < 0.96 && newSin >= 0.96) || (oldSin > -0.96 && newSin <= -0.96);
        if (hitPeak && obs.alpha > 0.25 && obs.y > 80 && obs.y < WORLD_HEIGHT - 80) {
          if (!this.reducedMotion && Math.abs(obs.y - this.playerY) < 280) {
            this.shakeMag = Math.max(this.shakeMag, 3.2);
          }
          const sideX = newSin > 0 ? obs.x + obs.width * 0.5 : obs.x - obs.width * 0.5;
          for (let s = 0; s < 5; s++) {
            this.particles.spawn({
              x: sideX,
              y: obs.y + (Math.random() - 0.5) * obs.height * 0.7,
              vx: (newSin > 0 ? -1 : 1) * (40 + Math.random() * 65),
              vy: (Math.random() - 0.5) * 65,
              size: 1.8,
              maxLife: 0.24,
              color: '#FF8A1F',
              glow: true,
              drag: 0.9,
              kind: 'ember',
            });
          }
        }
      }

      if (obs.revealHold > 0) {
        obs.revealHold -= dt;
        obs.alpha = 1;
      } else if (obs.alpha > 0) {
        obs.alpha = Math.max(0, obs.alpha - dt / Math.max(0.15, obs.fadeDuration));
      }

      obs.pingFlash = Math.max(0, obs.pingFlash - dt * 3.2);
      obs.closeCallFlash = Math.max(0, obs.closeCallFlash - dt * 2.5);

      if (obs.y > WORLD_HEIGHT + 160) {
        this.obstacles.splice(i, 1);
      }
    }
  }

  private updateHunterDrone(dt: number): void {
    if (!this.hunter.active) return;

    const h = this.hunter;
    h.pulsePhase += dt * 16;
    h.spawnFlash = Math.max(0, h.spawnFlash - dt * 2.6);

    const distToPlayer = Math.hypot(h.x - this.playerX, h.y - this.playerY);
    const proximity = Math.max(0, Math.min(1, 1 - (distToPlayer - 35) / 240));

    this.glitchIntensity = this.reducedMotion
      ? 0
      : 0.28 + proximity * 0.45 + Math.sin(this.elapsed * 20) * 0.1 + (h.timeRemaining < 1.0 ? 0.18 : 0);

    const lungeWave = Math.sin(this.elapsed * 4.2) * 32;
    const progress = 1 - Math.max(0, h.timeRemaining / h.totalDuration);
    const desiredY = PLAYER_BASE_Y + 95 - progress * 58 + lungeWave;
    const desiredX = this.playerX;

    const dx = desiredX - h.x;
    const dy = desiredY - h.y;
    const aggr = h.aggression || 1;
    h.vx += dx * 8.2 * aggr * dt;
    h.vy += dy * 6.8 * aggr * dt;
    h.vx *= Math.pow(0.08, dt);
    h.vy *= Math.pow(0.08, dt);

    h.x += h.vx * dt;
    h.y += h.vy * dt;
    h.x = Math.max(CORRIDOR_LEFT + 20, Math.min(CORRIDOR_RIGHT - 20, h.x));
    h.angle = Math.atan2(this.playerY - h.y, this.playerX - h.x);

    h.trail.unshift({ x: h.x, y: h.y });
    if (h.trail.length > 10) h.trail.pop();

    if (Math.random() < 0.85) {
      this.particles.spawn({
        x: h.x + (Math.random() - 0.5) * 20,
        y: h.y + 12,
        vx: (Math.random() - 0.5) * 58,
        vy: 140 + Math.random() * 140,
        size: 2 + Math.random() * 2.5,
        maxLife: 0.24 + Math.random() * 0.14,
        color: Math.random() < 0.3 ? '#FFFFFF' : '#FF1744',
        glow: true,
        drag: 0.92,
        kind: 'ember',
      });
    }

    if (distToPlayer < PLAYER_RADIUS + 18) {
      this.handleHazardImpact('hunter', h.x, h.y);
    }
  }

  private checkCollisions(): void {
    let minDanger = 999;

    for (const obs of this.obstacles) {
      if (Math.abs(obs.y - this.playerY) > 160) continue;

      const clearance = getObstacleClearance(this.playerX, this.playerY, PLAYER_RADIUS, obs);
      if (clearance < minDanger) minDanger = clearance;

      if (clearance <= 0) {
        this.handleHazardImpact(obs.kind, obs.x, obs.y);
        return;
      }

      if (clearance <= CLOSE_CALL_PX && !obs.closeCallAwarded) {
        obs.closeCallAwarded = true;
        obs.closeCallFlash = 1.0;
        obs.revealHold = Math.max(obs.revealHold, 0.65);
        obs.alpha = 1;

        this.bonusScore += 50;
        this.closeCalls += 1;
        const mult = this.mode === 'hardcore' ? 2.0 : 1.0;
        this.score = Math.round((Math.floor(this.distancePx / 10) + this.bonusScore) * mult);
        this.playerDefenseTimer = 0.35;

        let earnedShield = false;
        if (this.shields < MAX_SHIELD_CHARGES) {
          this.closeCallsTowardShield += 1;
          if (this.closeCallsTowardShield >= CLOSE_CALLS_PER_SHIELD) {
            this.closeCallsTowardShield = 0;
            this.shields += 1;
            earnedShield = true;
          }
        }

        this.slowMoTimer = 0.2;
        if (!this.reducedMotion) {
          this.targetZoom = 1.1;
          this.shakeMag = Math.max(this.shakeMag, 9.0);
        }
        this.screenFlash = 0.26;
        this.screenFlashColor = earnedShield ? '#38F5C8' : '#00F5FF';

        for (let i = 0; i < 16; i++) {
          const a = Math.random() * Math.PI * 2;
          const spd = 85 + Math.random() * 195;
          this.particles.spawn({
            x: this.playerX,
            y: this.playerY,
            vx: Math.cos(a) * spd,
            vy: Math.sin(a) * spd,
            size: 2 + Math.random() * 2.5,
            maxLife: 0.34 + Math.random() * 0.2,
            color: i % 2 === 0 ? '#FFFFFF' : earnedShield ? '#38F5C8' : '#00F5FF',
            glow: true,
            drag: 0.9,
            kind: 'spark',
          });
        }

        this.callouts.push({
          id: this.calloutIdCounter++,
          x: Math.max(95, Math.min(WORLD_WIDTH - 95, this.playerX)),
          y: this.playerY - 46,
          text: earnedShield ? 'SHIELD +1!' : 'CLOSE CALL! +50',
          subtext: earnedShield ? 'CLOSE CALL! +50' : undefined,
          color: earnedShield ? '#38F5C8' : '#00F5FF',
          life: 0,
          maxLife: 0.85,
          scale: 1.08,
        });

        if (earnedShield) this.audio.playShieldEarned();
        else this.audio.playCloseCall();
        this.emitHud();
      }
    }

    // Smooth near-obstacle warning pulse inside player silhouette
    const targetDanger = minDanger < 46 ? Math.max(0, 1 - minDanger / 46) : 0;
    this.playerNearDanger += (targetDanger - this.playerNearDanger) * 0.22;
  }

  private updateCallouts(dt: number): void {
    for (let i = this.callouts.length - 1; i >= 0; i--) {
      const c = this.callouts[i];
      c.life += dt;
      c.y -= 58 * dt;
      if (c.life >= c.maxLife) {
        this.callouts.splice(i, 1);
      }
    }
  }

  private emitHud(): void {
    const distanceM = Math.floor(this.distancePx / 10);
    const stageCfg = getStageForDistance(distanceM);
    const cdRatio =
      this.lastSonarCooldownMax > 0
        ? Math.max(0, Math.min(1, this.noiseState.cooldownRemaining / this.lastSonarCooldownMax))
        : 0;

    this.onHudUpdate({
      phase: this.phase,
      score: this.score,
      distance: distanceM,
      bestScore: this.bestScore,
      isNewBest: this.isNewBest,
      noise: this.noiseState.noise,
      noiseState: getNoiseWarningLevel(this.noiseState.noise, this.hunter.active),
      noiseDecayingFast: this.noiseDecayingFast,
      sonarMode: this.sonarMode,
      sonarCooldownRatio: cdRatio,
      hunterActive: this.hunter.active,
      hunterTimeRemaining: Math.max(0, this.hunter.timeRemaining),
      closeCalls: this.closeCalls,
      closeCallsTowardShield: this.closeCallsTowardShield,
      shields: this.shields,
      maxShields: MAX_SHIELD_CHARGES,
      shieldInvulnActive: this.shieldInvulnTimer > 0,
      stage: stageCfg.stage,
      stageName: stageCfg.name,
      mode: this.mode,
      scoreMultiplier: this.mode === 'hardcore' ? 2.0 : 1.0,
      sonarPulsesThisRun: this.sonarPulsesThisRun,
      huntersSurvivedThisRun: this.huntersSurvivedThisRun,
      runDurationSec: this.runDurationSec,
      muted: this.audio.isMuted(),
      crashReason: this.crashReason,
    });
  }

  // ==================== RENDERING ====================

  private render(): void {
    const ctx = this.ctx;
    const W = this.canvas.width;
    const H = this.canvas.height;

    ctx.save();
    // Atmospheric abyssal depth gradient — subtly shifts more ominous across Stages 1..5
    this.renderAtmosphereBackdrop(ctx, W, H);

    // Camera zoom + controlled impact shake
    const cx = W * 0.5;
    const cy = H * 0.58;
    ctx.translate(cx + this.shakeX * this.scale, cy + this.shakeY * this.scale);
    ctx.rotate(this.shakeRot);
    ctx.scale(this.zoom, this.zoom);
    ctx.translate(-cx, -cy);
    ctx.scale(this.scale, this.scale);

    // 1. Floating parallax dust motes (depth sensation in the dark)
    this.renderAmbientMotes(ctx);

    // 2. Distant tunnel silhouettes + floor sonar grid (revealed ONLY by active sonar waves!)
    this.renderSonarEnvironment(ctx);

    // 3. Tunnel corridor rails & perspective depth ticks
    this.renderCorridorRails(ctx);

    // 4. Mode-specific scanning sonar waves
    this.renderSonarPulses(ctx);

    // 5. Holographic neon obstacles (hidden until sonar hits!)
    this.renderObstacles(ctx);

    // 6. Velocity-responsive neon player trail & pooled particles
    this.renderPlayerTrail(ctx);
    this.renderParticles(ctx);

    // 7. Living player runner / light-shutdown fade on Game Over
    if (this.playerAlive || this.phase === 'TITLE' || this.playerShutdown < 1) {
      this.renderPlayer(ctx);
    }

    // 8. Red Hunter Drone (active chase or retreating escape fade)
    if (this.hunter.active || this.hunterRetreating) {
      this.renderHunterDrone(ctx, this.hunterRetreating ? this.hunterRetreatAlpha : 1);
    }

    // 9. Kinetic callouts
    this.renderCallouts(ctx);
    ctx.restore();

    // 10. Proximity-scaled danger vignette & post-crash darkness fade
    this.renderVignette(ctx, W, H);

    if (this.dangerDarken > 0.01) {
      ctx.save();
      ctx.fillStyle = `rgba(3, 3, 5, ${this.dangerDarken * 0.45})`;
      ctx.fillRect(0, 0, W, H);
      ctx.restore();
    }

    if (this.screenFlash > 0.01) {
      ctx.save();
      ctx.globalAlpha = this.screenFlash * 0.42;
      ctx.fillStyle = this.screenFlashColor;
      ctx.fillRect(0, 0, W, H);
      ctx.restore();
    }

    if (this.glitchIntensity > 0.04 && !this.reducedMotion) {
      this.applyGlitchOverlay(ctx, W, H, this.glitchIntensity);
    }
  }

  private renderAtmosphereBackdrop(ctx: CanvasRenderingContext2D, W: number, H: number): void {
    const stageThreat = (this.currentStage - 1) / 4; // 0 in S1 -> 1 in S5
    const redBase = Math.round(5 + stageThreat * 14 + (this.hunter.active ? 14 : 0));
    const blueBase = Math.round(8 - stageThreat * 4);

    const grad = ctx.createLinearGradient(0, 0, 0, H);
    grad.addColorStop(0, `rgb(${redBase}, 5, ${blueBase + 4})`);
    grad.addColorStop(0.55, '#050505');
    grad.addColorStop(1, `rgb(${Math.min(28, redBase + 3)}, 4, 8)`);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);

    // Subtle deep abyss radial fog pocket behind center corridor
    const fog = ctx.createRadialGradient(W * 0.5, H * 0.35, W * 0.08, W * 0.5, H * 0.45, H * 0.6);
    fog.addColorStop(0, this.hunter.active ? 'rgba(255,23,68,0.09)' : stageThreat > 0.5 ? 'rgba(255,40,70,0.045)' : 'rgba(0,245,255,0.032)');
    fog.addColorStop(1, 'rgba(5,5,5,0)');
    ctx.fillStyle = fog;
    ctx.fillRect(0, 0, W, H);
  }

  private renderAmbientMotes(ctx: CanvasRenderingContext2D): void {
    for (const m of this.motes) {
      ctx.fillStyle = this.hunter.active && m.layer === 2 ? `rgba(255, 110, 130, ${m.alpha})` : `rgba(185, 245, 255, ${m.alpha})`;
      ctx.fillRect(m.x, m.y, m.size, m.size);
    }
  }

  private renderSonarEnvironment(ctx: CanvasRenderingContext2D): void {
    const step = 45;

    // Quiet local aura around player
    if ((this.phase === 'PLAYING' || this.phase === 'PAUSED') && this.playerAlive) {
      const aura = ctx.createRadialGradient(this.playerX, this.playerY, 4, this.playerX, this.playerY, 76);
      aura.addColorStop(0, 'rgba(255,255,255,0.09)');
      aura.addColorStop(0.5, 'rgba(0,245,255,0.04)');
      aura.addColorStop(1, 'rgba(5,5,5,0)');
      ctx.fillStyle = aura;
      ctx.fillRect(this.playerX - 78, this.playerY - 78, 156, 156);
    }

    // Clip grid + distant sunken tunnel silhouettes strictly inside active sonar pulse rings!
    for (const p of this.pulses) {
      if (p.alpha < 0.04) continue;
      ctx.save();
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.radius + 6, 0, Math.PI * 2);
      const innerR = Math.max(0, p.radius - 130);
      if (innerR > 0) ctx.arc(p.x, p.y, innerR, 0, Math.PI * 2, true);
      ctx.clip();

      // Distant structural arches / conduit silhouettes (depth cue!)
      ctx.strokeStyle = p.panicTint > 0.35
        ? `rgba(255, 55, 95, ${0.14 * p.alpha})`
        : `rgba(0, 245, 255, ${0.12 * p.alpha})`;
      ctx.lineWidth = 2;
      for (const rib of this.tunnelRibs) {
        const leftArch = WORLD_WIDTH * 0.5 - rib.archWidth * 0.5;
        const rightArch = WORLD_WIDTH * 0.5 + rib.archWidth * 0.5;
        ctx.beginPath();
        ctx.moveTo(CORRIDOR_LEFT, rib.y + 18);
        ctx.lineTo(leftArch, rib.y);
        ctx.lineTo(rightArch, rib.y);
        ctx.lineTo(CORRIDOR_RIGHT, rib.y + 18);
        ctx.stroke();

        ctx.fillStyle = p.panicTint > 0.35
          ? `rgba(255, 40, 80, ${0.04 * p.alpha})`
          : `rgba(0, 200, 255, ${0.035 * p.alpha})`;
        ctx.fillRect(CORRIDOR_LEFT + rib.pillarOffset, rib.y - 38, 12, 76);
        ctx.fillRect(CORRIDOR_RIGHT - rib.pillarOffset - 12, rib.y - 38, 12, 76);
      }

      // Tactical sonar floor grid
      ctx.strokeStyle = p.panicTint > 0.35
        ? `rgba(255, 65, 110, ${0.22 * p.alpha})`
        : p.mode === 'emergency'
          ? `rgba(255, 224, 102, ${0.18 * p.alpha})`
          : p.mode === 'focus'
            ? `rgba(56, 245, 200, ${0.22 * p.alpha})`
            : `rgba(0, 245, 255, ${0.2 * p.alpha})`;
      ctx.lineWidth = 1;

      ctx.beginPath();
      for (let x = CORRIDOR_LEFT; x <= CORRIDOR_RIGHT; x += step) {
        ctx.moveTo(x, 0);
        ctx.lineTo(x, WORLD_HEIGHT);
      }
      for (let y = (this.gridScroll % step) - step; y <= WORLD_HEIGHT + step; y += step) {
        ctx.moveTo(CORRIDOR_LEFT, y);
        ctx.lineTo(CORRIDOR_RIGHT, y);
      }
      ctx.stroke();
      ctx.restore();
    }
  }

  private renderCorridorRails(ctx: CanvasRenderingContext2D): void {
    ctx.strokeStyle = 'rgba(255,255,255,0.08)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(CORRIDOR_LEFT, 0);
    ctx.lineTo(CORRIDOR_LEFT, WORLD_HEIGHT);
    ctx.moveTo(CORRIDOR_RIGHT, 0);
    ctx.lineTo(CORRIDOR_RIGHT, WORLD_HEIGHT);
    ctx.stroke();

    // Subtle distance tick ribs along both rails for crisp tunnel speed sensation
    ctx.strokeStyle = 'rgba(0,245,255,0.14)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    for (let y = (this.gridScroll % 45) - 45; y < WORLD_HEIGHT + 45; y += 45) {
      ctx.moveTo(CORRIDOR_LEFT - 5, y);
      ctx.lineTo(CORRIDOR_LEFT + 3, y);
      ctx.moveTo(CORRIDOR_RIGHT - 3, y);
      ctx.lineTo(CORRIDOR_RIGHT + 5, y);
    }
    ctx.stroke();

    for (const p of this.pulses) {
      if (p.alpha < 0.05) continue;
      ctx.strokeStyle = p.panicTint > 0.35 ? '#FF3B6B' : p.color;
      ctx.globalAlpha = 0.78 * p.alpha;
      ctx.lineWidth = 2.6;

      const dl = Math.abs(p.x - CORRIDOR_LEFT);
      if (p.radius > dl) {
        const dy = Math.sqrt(p.radius * p.radius - dl * dl);
        ctx.beginPath();
        ctx.moveTo(CORRIDOR_LEFT, p.y - dy - 22);
        ctx.lineTo(CORRIDOR_LEFT, p.y - dy + 22);
        ctx.moveTo(CORRIDOR_LEFT, p.y + dy - 22);
        ctx.lineTo(CORRIDOR_LEFT, p.y + dy + 22);
        ctx.stroke();
      }
      const dr = Math.abs(CORRIDOR_RIGHT - p.x);
      if (p.radius > dr) {
        const dy = Math.sqrt(p.radius * p.radius - dr * dr);
        ctx.beginPath();
        ctx.moveTo(CORRIDOR_RIGHT, p.y - dy - 22);
        ctx.lineTo(CORRIDOR_RIGHT, p.y - dy + 22);
        ctx.moveTo(CORRIDOR_RIGHT, p.y + dy - 22);
        ctx.lineTo(CORRIDOR_RIGHT, p.y + dy + 22);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
    }
  }

  private renderSonarPulses(ctx: CanvasRenderingContext2D): void {
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';

    for (const p of this.pulses) {
      if (p.alpha <= 0.01) continue;
      const strokeHex = p.panicTint > 0.5 ? '#FF3B6B' : p.color;

      // Soft wide distortion bloom halo
      ctx.strokeStyle = strokeHex;
      ctx.globalAlpha = 0.2 * p.alpha;
      ctx.lineWidth = p.lineWidth * 4.4;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.radius, 0, Math.PI * 2);
      ctx.stroke();

      // Mode-specific signature visual identity!
      if (p.mode === 'focus') {
        // Focus mode: crisp forward precision radar sweep arc + dashed inner reticle
        ctx.strokeStyle = strokeHex;
        ctx.globalAlpha = 0.55 * p.alpha;
        ctx.lineWidth = 2.0;
        ctx.setLineDash([8, 12]);
        ctx.beginPath();
        ctx.arc(p.x, p.y, Math.max(4, p.radius - 12), 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);

        ctx.globalAlpha = 0.9 * p.alpha;
        ctx.lineWidth = p.lineWidth + 1.8;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.radius, -Math.PI * 0.78, -Math.PI * 0.22);
        ctx.stroke();
      } else if (p.mode === 'emergency') {
        // Emergency mode: intense concentric ripple shockwaves
        ctx.strokeStyle = strokeHex;
        ctx.globalAlpha = 0.35 * p.alpha;
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.arc(p.x, p.y, Math.max(6, p.radius - 20), 0, Math.PI * 2);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(p.x, p.y, Math.max(6, p.radius + 10), 0, Math.PI * 2);
        ctx.stroke();
      } else {
        // Normal mode: rotating sonar bearing tick ring
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(this.elapsed * 0.9);
        ctx.strokeStyle = strokeHex;
        ctx.globalAlpha = 0.42 * p.alpha;
        ctx.lineWidth = 1.6;
        ctx.setLineDash([4, 18]);
        ctx.beginPath();
        ctx.arc(0, 0, Math.max(4, p.radius - 9), 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.restore();
      }

      // Main crisp leading scanning ring
      ctx.strokeStyle = strokeHex;
      ctx.globalAlpha = 0.95 * p.alpha;
      ctx.lineWidth = p.lineWidth;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.radius, 0, Math.PI * 2);
      ctx.stroke();

      // White-hot scanning edge highlight
      ctx.strokeStyle = '#FFFFFF';
      ctx.globalAlpha = 0.62 * p.alpha;
      ctx.lineWidth = Math.max(1, p.lineWidth * 0.35);
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.radius, 0, Math.PI * 2);
      ctx.stroke();
    }

    ctx.restore();
  }

  private renderObstacles(ctx: CanvasRenderingContext2D): void {
    for (const obs of this.obstacles) {
      if (obs.alpha <= 0.01) continue;
      if (obs.y < -140 || obs.y > WORLD_HEIGHT + 140) continue;

      ctx.save();
      ctx.globalAlpha = obs.alpha;
      const flash = obs.pingFlash;
      const closeFlash = obs.closeCallFlash;

      if (obs.kind === 'wall') this.drawWall(ctx, obs, flash, closeFlash);
      else if (obs.kind === 'spike') this.drawSpike(ctx, obs, flash, closeFlash);
      else if (obs.kind === 'laser') this.drawLaser(ctx, obs, flash, closeFlash);
      else if (obs.kind === 'crusher') this.drawCrusher(ctx, obs, flash, closeFlash);

      ctx.restore();
    }
  }

  /** Holographic corner tracking brackets drawn briefly right after sonar lock */
  private drawTrackingBrackets(ctx: CanvasRenderingContext2D, left: number, top: number, right: number, bottom: number, intensity: number): void {
    if (intensity <= 0.05) return;
    const len = 8;
    ctx.save();
    ctx.strokeStyle = `rgba(0, 245, 255, ${intensity * 0.85})`;
    ctx.lineWidth = 1.5;
    ctx.shadowBlur = 0;
    ctx.beginPath();
    // TL
    ctx.moveTo(left - 4, top + len);
    ctx.lineTo(left - 4, top - 4);
    ctx.lineTo(left + len, top - 4);
    // TR
    ctx.moveTo(right - len, top - 4);
    ctx.lineTo(right + 4, top - 4);
    ctx.lineTo(right + 4, top + len);
    // BL
    ctx.moveTo(left - 4, bottom - len);
    ctx.lineTo(left - 4, bottom + 4);
    ctx.lineTo(left + len, bottom + 4);
    // BR
    ctx.moveTo(right - len, bottom + 4);
    ctx.lineTo(right + 4, bottom + 4);
    ctx.lineTo(right + 4, bottom - len);
    ctx.stroke();
    ctx.restore();
  }

  private drawWall(ctx: CanvasRenderingContext2D, obs: WallObstacle, flash: number, closeFlash: number): void {
    const strokeCol = closeFlash > 0.2 ? '#00F5FF' : flash > 0.35 ? '#FFE4EA' : '#FF1744';
    ctx.shadowBlur = 14 + flash * 12;
    ctx.shadowColor = closeFlash > 0.2 ? '#00F5FF' : '#FF1744';

    ctx.fillStyle = 'rgba(255, 23, 68, 0.2)';
    ctx.fillRect(obs.x, obs.y, obs.width, obs.height);

    // Holographic wireframe hatch + flowing energy scanline!
    ctx.save();
    ctx.beginPath();
    ctx.rect(obs.x, obs.y, obs.width, obs.height);
    ctx.clip();
    ctx.strokeStyle = 'rgba(255, 23, 68, 0.32)';
    ctx.lineWidth = 1;
    ctx.shadowBlur = 0;
    for (let x = obs.x - obs.height; x < obs.x + obs.width + obs.height; x += 14) {
      ctx.beginPath();
      ctx.moveTo(x, obs.y + obs.height);
      ctx.lineTo(x + obs.height, obs.y);
      ctx.stroke();
    }
    const flowX = obs.x + ((this.elapsed * 95) % (obs.width + 40)) - 20;
    const flowGrad = ctx.createLinearGradient(flowX - 24, 0, flowX + 24, 0);
    flowGrad.addColorStop(0, 'rgba(255,255,255,0)');
    flowGrad.addColorStop(0.5, 'rgba(255,140,165,0.45)');
    flowGrad.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = flowGrad;
    ctx.fillRect(flowX - 24, obs.y, 48, obs.height);
    ctx.restore();

    ctx.strokeStyle = strokeCol;
    ctx.lineWidth = 2.6;
    ctx.strokeRect(obs.x, obs.y, obs.width, obs.height);

    ctx.shadowBlur = 0;
    ctx.strokeStyle = `rgba(255,255,255,${0.4 + flash * 0.5})`;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(obs.x + 2, obs.y + 1.5);
    ctx.lineTo(obs.x + obs.width - 2, obs.y + 1.5);
    ctx.stroke();

    if (flash > 0.1 || obs.revealHold > 0.25) {
      this.drawTrackingBrackets(ctx, obs.x, obs.y, obs.x + obs.width, obs.y + obs.height, Math.max(flash, 0.45));
    }
  }

  private drawSpike(ctx: CanvasRenderingContext2D, obs: SpikeObstacle, flash: number, closeFlash: number): void {
    const tris = getSpikeTriangles(obs);
    const pulse = 0.72 + Math.sin(this.elapsed * 11 + obs.id) * 0.28;
    ctx.shadowBlur = 14 + flash * 12;
    ctx.shadowColor = closeFlash > 0.2 ? '#00F5FF' : '#FF1E42';

    ctx.fillStyle = obs.orientation === 'diamond' ? `rgba(255, 30, 66, ${0.28 + pulse * 0.16})` : 'rgba(255, 30, 66, 0.28)';
    ctx.strokeStyle = closeFlash > 0.2 ? '#FFFFFF' : flash > 0.3 ? '#FFD6DD' : '#FF1E42';
    ctx.lineWidth = 2.2;

    for (const [ax, ay, bx, by, cx, cy] of tris) {
      ctx.beginPath();
      ctx.moveTo(ax, ay);
      ctx.lineTo(bx, by);
      ctx.lineTo(cx, cy);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      ctx.save();
      ctx.shadowBlur = 0;
      ctx.fillStyle = '#FFFFFF';
      ctx.beginPath();
      ctx.arc(cx, cy, 1.5 + pulse * 0.4, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    if (obs.orientation === 'diamond') {
      ctx.fillStyle = '#FFFFFF';
      ctx.beginPath();
      ctx.arc(obs.x, obs.y, 2.8 + pulse * 1.1, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  private drawLaser(ctx: CanvasRenderingContext2D, obs: LaserObstacle, flash: number, closeFlash: number): void {
    const half = obs.length * 0.5;
    const cos = Math.cos(obs.angle);
    const sin = Math.sin(obs.angle);
    const ax = obs.x - cos * half;
    const ay = obs.y - sin * half;
    const bx = obs.x + cos * half;
    const by = obs.y + sin * half;
    const beamColor = closeFlash > 0.2 ? '#00F5FF' : '#FF0055';

    ctx.save();
    // Subtle curved directional rotation arrows around the hub!
    const dir = obs.angularSpeed >= 0 ? 1 : -1;
    ctx.strokeStyle = `rgba(255, 110, 155, ${0.42 + flash * 0.35})`;
    ctx.lineWidth = 1.2;
    ctx.shadowBlur = 0;
    ctx.beginPath();
    ctx.arc(obs.x, obs.y, 17, obs.angle + dir * 0.3, obs.angle + dir * 1.25, dir < 0);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(obs.x, obs.y, 17, obs.angle + Math.PI + dir * 0.3, obs.angle + Math.PI + dir * 1.25, dir < 0);
    ctx.stroke();

    ctx.lineCap = 'round';
    ctx.shadowBlur = 18 + flash * 12;
    ctx.shadowColor = beamColor;
    ctx.strokeStyle = beamColor;
    ctx.lineWidth = obs.thickness + 3;
    ctx.beginPath();
    ctx.moveTo(ax, ay);
    ctx.lineTo(bx, by);
    ctx.stroke();

    ctx.shadowBlur = 4;
    ctx.strokeStyle = '#FFFFFF';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(ax, ay);
    ctx.lineTo(bx, by);
    ctx.stroke();

    ctx.fillStyle = '#FFFFFF';
    ctx.beginPath();
    ctx.arc(ax, ay, 4.0, 0, Math.PI * 2);
    ctx.arc(bx, by, 4.0, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#050505';
    ctx.strokeStyle = beamColor;
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.arc(obs.x, obs.y, 9.0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#FFFFFF';
    ctx.beginPath();
    ctx.arc(obs.x, obs.y, 3.0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  private drawCrusher(ctx: CanvasRenderingContext2D, obs: CrusherObstacle, flash: number, closeFlash: number): void {
    const left = obs.x - obs.width * 0.5;
    const top = obs.y - obs.height * 0.5;
    const railLeft = obs.centerX - obs.amplitude - obs.width * 0.5;
    const railRight = obs.centerX + obs.amplitude + obs.width * 0.5;
    const nearPeak = Math.abs(Math.sin(obs.phase)) > 0.85;

    // Mechanical piston hydraulic arms extending to track limits
    ctx.save();
    ctx.strokeStyle = 'rgba(255, 90, 31, 0.25)';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(railLeft, obs.y);
    ctx.lineTo(left, obs.y);
    ctx.moveTo(left + obs.width, obs.y);
    ctx.lineTo(railRight, obs.y);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(255, 160, 80, 0.35)';
    ctx.setLineDash([6, 6]);
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(railLeft, obs.y);
    ctx.lineTo(railRight, obs.y);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();

    const color = closeFlash > 0.2 ? '#00F5FF' : '#FF5A1F';
    ctx.shadowBlur = 16 + flash * 10;
    ctx.shadowColor = color;

    ctx.fillStyle = 'rgba(255, 90, 31, 0.24)';
    ctx.fillRect(left, top, obs.width, obs.height);

    ctx.save();
    ctx.beginPath();
    ctx.rect(left, top, obs.width, obs.height);
    ctx.clip();
    ctx.strokeStyle = 'rgba(255, 90, 31, 0.42)';
    ctx.lineWidth = 5;
    ctx.shadowBlur = 0;
    for (let x = left - obs.height; x < left + obs.width + obs.height; x += 18) {
      ctx.beginPath();
      ctx.moveTo(x, top + obs.height);
      ctx.lineTo(x + obs.height * 0.7, top);
      ctx.stroke();
    }
    ctx.restore();

    ctx.strokeStyle = closeFlash > 0.2 ? '#FFFFFF' : flash > 0.35 ? '#FFE5D9' : color;
    ctx.lineWidth = 2.8;
    ctx.strokeRect(left, top, obs.width, obs.height);

    // Warning beacons flash brightly just before reversal slam!
    const beaconColor = nearPeak ? '#FFFFFF' : '#FF1E42';
    ctx.fillStyle = beaconColor;
    ctx.fillRect(left, top + 4, 4, obs.height - 8);
    ctx.fillRect(left + obs.width - 4, top + 4, 4, obs.height - 8);

    if (flash > 0.1 || obs.revealHold > 0.25) {
      this.drawTrackingBrackets(ctx, left, top, left + obs.width, top + obs.height, Math.max(flash, 0.4));
    }
  }

  private renderPlayerTrail(ctx: CanvasRenderingContext2D): void {
    if (this.trail.length < 2) return;
    const speedFactor = Math.min(1, Math.abs(this.playerVx) / 280);
    const trailVis = this.hunter.active ? 0.95 : 0.28 + speedFactor * 0.72;

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    const trailDef = getTrailStyleDef(this.trailStyleId);
    for (let i = 0; i < this.trail.length - 1; i++) {
      const a = this.trail[i];
      const b = this.trail[i + 1];
      const t = (1 - a.age / a.maxAge) * trailVis;
      if (t <= 0.01) continue;

      ctx.strokeStyle = a.panic ? '#FF2D5A' : trailDef.primaryColor;
      ctx.globalAlpha = t * 0.56;
      ctx.lineWidth = t * 11;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();

      ctx.strokeStyle = trailDef.secondaryColor;
      ctx.globalAlpha = t * 0.68;
      ctx.lineWidth = t * 3.4;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;

    ctx.restore();
  }

  private renderPlayer(ctx: CanvasRenderingContext2D): void {
    const hoverY = this.phase === 'TITLE' ? Math.sin(this.elapsed * 3.2) * 3.2 : 0;
    const lightFade = Math.max(0, 1 - this.playerShutdown);

    ctx.save();
    ctx.translate(this.playerX, this.playerY + hoverY);
    ctx.globalAlpha *= lightFade;

    if (this.shieldInvulnTimer > 0 && Math.floor(this.elapsed * 20) % 2 === 0) {
      ctx.globalAlpha *= 0.48;
    }

    ctx.rotate(this.steerLean * 0.55);

    const isPanic = this.hunter.active;
    const skin = getSkinDef(this.skinId);
    const haloColor = isPanic ? '#FF1744' : skin.glowColor;

    // Bright sonar initiation burst flash halo
    const auraR = 32 + this.playerPulseFlash * 22 + this.playerDefenseTimer * 18;
    const aura = ctx.createRadialGradient(0, 0, 2, 0, 0, auraR);
    aura.addColorStop(0, `rgba(255, 255, 255, ${0.55 + this.playerPulseFlash * 0.4})`);
    aura.addColorStop(0.38, isPanic ? 'rgba(255, 23, 68, 0.28)' : skin.ringColor);
    aura.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = aura;
    ctx.beginPath();
    ctx.arc(0, 0, auraR, 0, Math.PI * 2);
    ctx.fill();

    // Subtle warning arc when very close to a red obstacle
    if (this.playerNearDanger > 0.12 && this.phase === 'PLAYING') {
      ctx.strokeStyle = `rgba(255, 138, 31, ${this.playerNearDanger * 0.72})`;
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.arc(0, -1, 14.5, -Math.PI * 0.85, -Math.PI * 0.15);
      ctx.stroke();
    }

    // Emergency Shield visual halo ring(s)
    if (this.shields > 0 && this.phase !== 'TITLE') {
      ctx.save();
      ctx.rotate(this.elapsed * 1.6);
      ctx.strokeStyle = 'rgba(56, 245, 200, 0.82)';
      ctx.lineWidth = this.shields >= 2 ? 2.4 : 1.7;
      ctx.setLineDash([7, 5]);
      ctx.beginPath();
      ctx.arc(0, 0, 17, 0, Math.PI * 2);
      ctx.stroke();
      if (this.shields >= 2) {
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.55)';
        ctx.lineWidth = 1.1;
        ctx.beginPath();
        ctx.arc(0, 0, 21, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.setLineDash([]);
      ctx.restore();
    }

    // Defensive brace squeeze on close call / shield break
    const brace = this.playerDefenseTimer > 0 ? 1 - Math.sin(this.playerDefenseTimer * 12) * 0.08 : 1;
    ctx.scale(brace, brace);

    const swing = Math.sin(this.stridePhase);
    ctx.strokeStyle = skin.coreColor;
    ctx.lineCap = 'round';
    ctx.lineWidth = 2.8;
    ctx.shadowBlur = 12;
    ctx.shadowColor = haloColor;

    ctx.beginPath();
    ctx.moveTo(0, 5);
    ctx.lineTo(-4 - swing * 1.5, 13 + swing * 4.5);
    ctx.moveTo(0, 5);
    ctx.lineTo(4 + swing * 1.5, 13 - swing * 4.5);
    ctx.moveTo(0, 1);
    ctx.lineTo(-8, 4 - swing * 3.5);
    ctx.moveTo(0, 1);
    ctx.lineTo(8, 4 + swing * 3.5);
    ctx.stroke();

    ctx.shadowBlur = 16;
    ctx.shadowColor = haloColor;
    ctx.fillStyle = skin.coreColor;
    ctx.beginPath();
    ctx.arc(0, -1, 7.2, 0, Math.PI * 2);
    ctx.fill();

    ctx.shadowBlur = 0;
    ctx.strokeStyle = isPanic ? 'rgba(255,23,68,0.85)' : skin.ringColor;
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.arc(0, -1, 9.8, 0, Math.PI * 2);
    ctx.stroke();

    ctx.restore();
  }

  private renderHunterDrone(ctx: CanvasRenderingContext2D, alpha: number): void {
    const h = this.hunter;
    ctx.save();
    ctx.globalAlpha = alpha;

    // Crimson lock-on laser line toward player during active chase
    if (this.playerAlive && this.hunter.active) {
      ctx.save();
      ctx.strokeStyle = `rgba(255, 23, 68, ${0.3 + Math.sin(h.pulsePhase) * 0.22})`;
      ctx.lineWidth = 1.4;
      ctx.setLineDash([7, 7]);
      ctx.beginPath();
      ctx.moveTo(h.x, h.y);
      ctx.lineTo(this.playerX, this.playerY);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();
    }

    // Afterimage trail
    for (let i = 1; i < h.trail.length; i++) {
      const pt = h.trail[i];
      const t = 1 - i / h.trail.length;
      ctx.save();
      ctx.globalAlpha = alpha * t * 0.24;
      ctx.strokeStyle = '#FF1744';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, 14 * t + 6, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    const jitterX = this.reducedMotion ? 0 : (Math.random() - 0.5) * 4.5;
    const jitterY = this.reducedMotion ? 0 : (Math.random() - 0.5) * 2.2;
    ctx.translate(h.x + jitterX, h.y + jitterY);
    ctx.rotate(h.angle + Math.PI * 0.5);

    const wingFlex = Math.sin(this.elapsed * 18) * 3.5;

    ctx.shadowBlur = 24;
    ctx.shadowColor = '#FF1744';

    // Chromatic ghost echo
    if (!this.reducedMotion) {
      ctx.save();
      ctx.translate(-3.5, 0);
      ctx.strokeStyle = 'rgba(0, 245, 255, 0.45)';
      ctx.lineWidth = 1.8;
      this.traceDroneShape(ctx, wingFlex);
      ctx.stroke();
      ctx.restore();
    }

    // Articulated predator chassis
    ctx.fillStyle = 'rgba(20, 4, 8, 0.92)';
    ctx.strokeStyle = '#FF1744';
    ctx.lineWidth = 3;
    this.traceDroneShape(ctx, wingFlex);
    ctx.fill();
    ctx.stroke();

    // Sweeping outer radar aura
    ctx.strokeStyle = 'rgba(255, 23, 68, 0.58)';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.arc(0, 0, 25 + Math.sin(h.pulsePhase) * 4, 0, Math.PI * 2);
    ctx.stroke();

    // Twin animated glowing red eyes tracking player!
    const eyeGlow = 0.8 + Math.sin(h.pulsePhase * 1.4) * 0.2;
    ctx.fillStyle = `rgba(255, 50, 70, ${eyeGlow})`;
    ctx.shadowColor = '#FF1744';
    ctx.shadowBlur = 14;
    ctx.beginPath();
    ctx.ellipse(-5.5, -5, 3.2, 1.8, -0.35, 0, Math.PI * 2);
    ctx.ellipse(5.5, -5, 3.2, 1.8, 0.35, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#FFFFFF';
    ctx.beginPath();
    ctx.arc(-5.5, -5, 1.2, 0, Math.PI * 2);
    ctx.arc(5.5, -5, 1.2, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();
  }

  private traceDroneShape(ctx: CanvasRenderingContext2D, wingFlex: number): void {
    ctx.beginPath();
    ctx.moveTo(0, -25);
    ctx.lineTo(20 + wingFlex, 10);
    ctx.lineTo(10, 14);
    ctx.lineTo(6, 7);
    ctx.lineTo(0, 18);
    ctx.lineTo(-6, 7);
    ctx.lineTo(-10, 14);
    ctx.lineTo(-20 - wingFlex, 10);
    ctx.closePath();
  }

  private renderParticles(ctx: CanvasRenderingContext2D): void {
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';

    const items = this.particles.items;
    for (let i = 0; i < items.length; i++) {
      const pt = items[i];
      if (!pt.active) continue;

      const alpha = Math.max(0, 1 - pt.life / pt.maxLife);
      ctx.globalAlpha = alpha;

      if (pt.kind === 'ring') {
        ctx.strokeStyle = pt.color;
        ctx.lineWidth = Math.max(1, 3.5 * alpha);
        ctx.shadowBlur = 0;
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, pt.size, 0, Math.PI * 2);
        ctx.stroke();
        continue;
      }

      ctx.fillStyle = pt.color;
      ctx.shadowBlur = pt.glow ? 8 : 0;
      ctx.shadowColor = pt.color;

      if (pt.kind === 'shard') {
        ctx.save();
        ctx.translate(pt.x, pt.y);
        ctx.rotate(pt.angle);
        const s = pt.size * (0.5 + alpha * 0.6);
        ctx.beginPath();
        ctx.moveTo(0, -s * 1.4);
        ctx.lineTo(s * 0.7, s);
        ctx.lineTo(-s * 0.7, s * 0.6);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      } else {
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, pt.size * (0.4 + alpha * 0.6), 0, Math.PI * 2);
        ctx.fill();
      }
    }

    ctx.restore();
  }

  private renderCallouts(ctx: CanvasRenderingContext2D): void {
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    for (const c of this.callouts) {
      const progress = c.life / c.maxLife;
      const alpha = progress < 0.7 ? 1 : 1 - (progress - 0.7) / 0.3;
      const pop = progress < 0.14 ? 0.65 + (progress / 0.14) * 0.52 : 1.17 - (progress - 0.14) * 0.2;

      ctx.save();
      ctx.translate(c.x, c.y);
      ctx.scale(c.scale * pop, c.scale * pop);
      ctx.globalAlpha = Math.max(0, alpha);

      ctx.font = '800 22px "Chakra Petch", sans-serif';
      ctx.shadowBlur = 16;
      ctx.shadowColor = c.color;
      ctx.fillStyle = '#FFFFFF';
      ctx.fillText(c.text, 0, 0);

      ctx.strokeStyle = c.color;
      ctx.lineWidth = 1;
      ctx.strokeText(c.text, 0, 0);

      if (c.subtext) {
        ctx.font = '700 12px "JetBrains Mono", monospace';
        ctx.fillStyle = c.color;
        ctx.fillText(c.subtext, 0, 21);
      }
      ctx.restore();
    }

    ctx.restore();
  }

  private renderVignette(ctx: CanvasRenderingContext2D, W: number, H: number): void {
    const noise = this.noiseState.noise;
    let hunterProx = 0;
    if (this.hunter.active) {
      const d = Math.hypot(this.hunter.x - this.playerX, this.hunter.y - this.playerY);
      hunterProx = Math.max(0, Math.min(1, 1 - (d - 40) / 260));
    }

    const warningHeat =
      noise >= 85
        ? 0.42 + Math.sin(this.elapsed * 16) * 0.14
        : noise >= 70
          ? 0.24 + Math.sin(this.elapsed * 7) * 0.08
          : 0;
    const danger = this.hunter.active ? 0.36 + hunterProx * 0.42 + Math.sin(this.elapsed * 14) * 0.08 : warningHeat;
    if (danger <= 0.01) return;

    const grad = ctx.createRadialGradient(W * 0.5, H * 0.5, W * 0.22, W * 0.5, H * 0.5, H * 0.68);
    grad.addColorStop(0, 'rgba(255, 23, 68, 0)');
    grad.addColorStop(1, noise >= 85 || this.hunter.active ? `rgba(255, 23, 68, ${danger})` : `rgba(255, 138, 31, ${danger})`);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);
  }

  private applyGlitchOverlay(ctx: CanvasRenderingContext2D, W: number, H: number, intensity: number): void {
    const gCtx = this.glitchCtx;
    gCtx.clearRect(0, 0, W, H);
    gCtx.drawImage(this.canvas, 0, 0);

    const sliceCount = Math.floor(3 + intensity * 6);
    for (let i = 0; i < sliceCount; i++) {
      if (Math.random() > 0.68) continue;
      const sy = Math.floor(Math.random() * H);
      const sh = Math.floor(6 + Math.random() * 24);
      const dx = Math.floor((Math.random() - 0.5) * 28 * intensity);
      ctx.drawImage(this.glitchCanvas, 0, sy, W, sh, dx, sy, W, sh);
    }

    ctx.save();
    for (let i = 0; i < 2; i++) {
      if (Math.random() > 0.55) continue;
      const y = Math.random() * H;
      ctx.fillStyle = i % 2 === 0 ? `rgba(255, 23, 68, ${0.2 * intensity})` : `rgba(0, 245, 255, ${0.15 * intensity})`;
      ctx.fillRect(0, y, W, 2 + Math.random() * 4);
    }
    ctx.fillStyle = `rgba(0, 0, 0, ${0.12 * intensity})`;
    for (let y = 0; y < H; y += 6) {
      ctx.fillRect(0, y, W, 2);
    }
    ctx.restore();
  }

  // ==================== INPUT & VISIBILITY HANDLERS ====================

  private clientToWorldX(clientX: number): number {
    const rect = this.canvas.getBoundingClientRect();
    const norm = (clientX - rect.left) / Math.max(1, rect.width);
    return norm * WORLD_WIDTH;
  }

  private handlePointerDown = (e: PointerEvent): void => {
    this.audio.unlock();
    if (this.phase !== 'PLAYING') return;

    this.pointerActive = true;
    this.pointerId = e.pointerId;
    this.playerTargetX = this.clientToWorldX(e.clientX);
    this.triggerSonarPulse(undefined, false);
  };

  private handlePointerMove = (e: PointerEvent): void => {
    if (this.phase !== 'PLAYING') return;
    if (e.pointerType === 'mouse' || (this.pointerActive && e.pointerId === this.pointerId)) {
      this.playerTargetX = this.clientToWorldX(e.clientX);
    }
  };

  private handlePointerUp = (e: PointerEvent): void => {
    if (e.pointerId === this.pointerId) {
      this.pointerActive = false;
      this.pointerId = null;
    }
  };

  private handleVisibilityChange = (): void => {
    if (document.hidden && this.phase === 'PLAYING') {
      this.pauseGame();
    }
  };

  private handleWindowBlur = (): void => {
    if (this.phase === 'PLAYING') {
      this.pauseGame();
    }
  };

  private handleKeyDown = (e: KeyboardEvent): void => {
    if (e.code === 'Space' || e.code === 'ArrowLeft' || e.code === 'ArrowRight' || e.code === 'ArrowUp' || e.code === 'ArrowDown') {
      e.preventDefault();
    }

    if (e.code === 'KeyP' || e.code === 'Escape') {
      if (e.repeat) return;
      this.togglePause();
      return;
    }

    if (e.code === 'KeyR') {
      if (e.repeat) return;
      if (this.phase === 'PLAYING' || this.phase === 'PAUSED' || this.phase === 'GAME_OVER') {
        this.startGame();
      }
      return;
    }

    if (e.code === 'KeyM') {
      if (e.repeat) return;
      this.toggleMute();
      return;
    }

    if (e.code === 'Digit1') {
      this.setSonarMode('focus');
      return;
    }
    if (e.code === 'Digit2') {
      this.setSonarMode('normal');
      return;
    }
    if (e.code === 'Digit3') {
      this.setSonarMode('emergency');
      return;
    }
    if (e.code === 'KeyQ') {
      if (!e.repeat) this.cycleSonarMode(-1);
      return;
    }
    if (e.code === 'KeyE') {
      if (!e.repeat) this.cycleSonarMode(1);
      return;
    }

    if (this.phase === 'PAUSED') return;

    this.keysDown.add(e.code);

    if (e.code === 'Space') {
      if (e.repeat) return;
      this.audio.unlock();
      if (this.phase === 'TITLE' || this.phase === 'GAME_OVER') {
        this.startGame();
      } else if (this.phase === 'PLAYING') {
        this.triggerSonarPulse(undefined, false);
      }
    } else if (e.code === 'Enter') {
      if (this.phase === 'TITLE' || this.phase === 'GAME_OVER') {
        this.startGame();
      }
    }
  };

  private handleKeyUp = (e: KeyboardEvent): void => {
    this.keysDown.delete(e.code);
  };

  private bindEvents(): void {
    window.addEventListener('resize', this.resize);
    window.addEventListener('keydown', this.handleKeyDown, { passive: false });
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('blur', this.handleWindowBlur);
    document.addEventListener('visibilitychange', this.handleVisibilityChange);
    this.canvas.addEventListener('pointerdown', this.handlePointerDown);
    window.addEventListener('pointermove', this.handlePointerMove);
    window.addEventListener('pointerup', this.handlePointerUp);
    window.addEventListener('pointercancel', this.handlePointerUp);
  }

  private unbindEvents(): void {
    window.removeEventListener('resize', this.resize);
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    window.removeEventListener('blur', this.handleWindowBlur);
    document.removeEventListener('visibilitychange', this.handleVisibilityChange);
    this.canvas.removeEventListener('pointerdown', this.handlePointerDown);
    window.removeEventListener('pointermove', this.handlePointerMove);
    window.removeEventListener('pointerup', this.handlePointerUp);
    window.removeEventListener('pointercancel', this.handlePointerUp);
  }
}
