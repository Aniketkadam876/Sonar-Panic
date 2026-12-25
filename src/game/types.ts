export type GamePhase = 'TITLE' | 'PLAYING' | 'PAUSED' | 'GAME_OVER';

export type SonarMode = 'focus' | 'normal' | 'emergency';

export const WORLD_WIDTH = 450;
export const WORLD_HEIGHT = 800;
export const CORRIDOR_LEFT = 16;
export const CORRIDOR_RIGHT = WORLD_WIDTH - 16;
export const CORRIDOR_WIDTH = CORRIDOR_RIGHT - CORRIDOR_LEFT;

export const PLAYER_BASE_Y = 575;
export const PLAYER_RADIUS = 9.5;
export const PLAYER_KEYBOARD_SPEED = 410; // px/s lateral steering speed
export const CLOSE_CALL_PX = 10;

export const NOISE_WARNING_THRESHOLD = 70;
export const NOISE_IMMINENT_THRESHOLD = 85;
export const NOISE_MAX = 100;
export const NOISE_DECAY_BASE = 14.0; // pts/s when pulsing regularly
export const NOISE_DECAY_SILENT = 22.5; // pts/s after player stays quiet
export const SILENT_DECAY_DELAY = 1.15; // seconds without sonar before faster decay kicks in

export const MAX_SHIELD_CHARGES = 2;
export const INITIAL_SHIELD_CHARGES = 1;
export const CLOSE_CALLS_PER_SHIELD = 5;
export const SHIELD_INVULN_DURATION = 1.4;

export const HUNTER_DURATION_BASE = 4.0; // Seconds the Red Hunter Drone chases

export interface SonarModeConfig {
  id: SonarMode;
  label: string;
  shortLabel: string;
  hotkey: string;
  radius: number;
  speed: number;
  revealHold: number;
  fadeDuration: number;
  noiseCost: number;
  cooldown: number;
  lineWidth: number;
  color: string;
}

export const SONAR_MODES: Record<SonarMode, SonarModeConfig> = {
  focus: {
    id: 'focus',
    label: 'Focus Pulse',
    shortLabel: 'FOCUS',
    hotkey: '1',
    radius: 300,
    speed: 600,
    revealHold: 1.35,
    fadeDuration: 0.5,
    noiseCost: 10,
    cooldown: 0.28,
    lineWidth: 3.2,
    color: '#38F5C8',
  },
  normal: {
    id: 'normal',
    label: 'Normal Pulse',
    shortLabel: 'NORMAL',
    hotkey: '2',
    radius: 520,
    speed: 730,
    revealHold: 0.85,
    fadeDuration: 0.38,
    noiseCost: 20,
    cooldown: 0.34,
    lineWidth: 4.5,
    color: '#00F5FF',
  },
  emergency: {
    id: 'emergency',
    label: 'Emergency Pulse',
    shortLabel: 'WIDE',
    hotkey: '3',
    radius: 860,
    speed: 980,
    revealHold: 0.55,
    fadeDuration: 0.28,
    noiseCost: 35,
    cooldown: 0.55,
    lineWidth: 6.0,
    color: '#FFE066',
  },
};

export interface DifficultyStageConfig {
  stage: 1 | 2 | 3 | 4 | 5;
  name: string;
  minDistanceM: number;
  baseSpeed: number;
  maxSpeed: number;
  minGapWidth: number;
  patternSpacing: number;
  spacingJitter: number;
  laserSpeedScale: number;
  crusherSpeedScale: number;
  hunterDuration: number;
  hunterAggression: number;
  allowedArchetypes: number[];
}

export interface Vec2 {
  x: number;
  y: number;
}

export interface BaseObstacle {
  id: number;
  kind: 'spike' | 'laser' | 'crusher' | 'wall';
  x: number;
  y: number;
  /** Time remaining in full-bright neon reveal */
  revealHold: number;
  /** Fade duration assigned by the sonar mode that last illuminated this obstacle */
  fadeDuration: number;
  /** Current computed alpha [0..1] for rendering */
  alpha: number;
  /** Tracks which pulse IDs have already illuminated this obstacle */
  hitByPulses: number[];
  /** Flash surge intensity [0..1] right when sonar wave strikes */
  pingFlash: number;
  /** Ensures close call triggers at most once per obstacle */
  closeCallAwarded: boolean;
  /** Whether the obstacle is currently flashing cyan-white from close call */
  closeCallFlash: number;
  destroyed?: boolean;
}

export interface SpikeObstacle extends BaseObstacle {
  kind: 'spike';
  count: number;
  toothWidth: number;
  height: number;
  orientation: 'up' | 'down' | 'left' | 'right' | 'diamond';
}

export interface LaserObstacle extends BaseObstacle {
  kind: 'laser';
  length: number;
  thickness: number;
  angle: number;
  angularSpeed: number;
}

export interface CrusherObstacle extends BaseObstacle {
  kind: 'crusher';
  width: number;
  height: number;
  centerX: number;
  amplitude: number;
  speed: number;
  phase: number;
  vx: number;
}

export interface WallObstacle extends BaseObstacle {
  kind: 'wall';
  width: number;
  height: number;
}

export type Obstacle = SpikeObstacle | LaserObstacle | CrusherObstacle | WallObstacle;

export interface SonarPulse {
  id: number;
  mode: SonarMode;
  x: number;
  y: number;
  radius: number;
  maxRadius: number;
  speed: number;
  alpha: number;
  lineWidth: number;
  revealHold: number;
  fadeDuration: number;
  color: string;
  ambient?: boolean;
  panicTint: number;
}

export interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  life: number;
  maxLife: number;
  color: string;
  glow?: boolean;
  drag?: number;
  kind?: 'spark' | 'shard' | 'ring';
  angle?: number;
  vAngle?: number;
}

export interface TrailPoint {
  x: number;
  y: number;
  age: number;
  maxAge: number;
  panic: boolean;
}

export interface FloatingCallout {
  id: number;
  x: number;
  y: number;
  text: string;
  subtext?: string;
  color: string;
  life: number;
  maxLife: number;
  scale: number;
}

export interface HunterDrone {
  active: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  angle: number;
  timeRemaining: number;
  totalDuration: number;
  pulsePhase: number;
  spawnFlash: number;
  aggression: number;
  trail: Vec2[];
}

export interface HudSnapshot {
  phase: GamePhase;
  score: number;
  distance: number;
  bestScore: number;
  isNewBest: boolean;
  noise: number; // 0..100
  noiseState: 'quiet' | 'warning' | 'imminent' | 'hunter';
  noiseDecayingFast: boolean;
  sonarMode: SonarMode;
  sonarCooldownRatio: number; // 0 = ready, 1 = just triggered
  hunterActive: boolean;
  hunterTimeRemaining: number;
  closeCalls: number;
  closeCallsTowardShield: number;
  shields: number;
  maxShields: number;
  shieldInvulnActive: boolean;
  stage: 1 | 2 | 3 | 4 | 5;
  stageName: string;
  mode: 'classic' | 'hardcore';
  scoreMultiplier: number;
  sonarPulsesThisRun: number;
  huntersSurvivedThisRun: number;
  runDurationSec: number;
  muted: boolean;
  crashReason: 'spike' | 'laser' | 'crusher' | 'wall' | 'hunter' | null;
}

/** Headless simulation state slice used for deterministic logic & automated testing */
export interface NoiseState {
  noise: number;
  timeSinceLastPulse: number;
  cooldownRemaining: number;
  hunterActive: boolean;
  hunterTimeRemaining: number;
  hunterTotalDuration: number;
}
