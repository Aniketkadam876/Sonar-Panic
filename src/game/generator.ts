import { getObstacleClearance } from './collision';
import {
  CORRIDOR_LEFT,
  CORRIDOR_RIGHT,
  CORRIDOR_WIDTH,
  PLAYER_KEYBOARD_SPEED,
  PLAYER_RADIUS,
  WORLD_WIDTH,
  type CrusherObstacle,
  type DifficultyStageConfig,
  type LaserObstacle,
  type Obstacle,
  type SpikeObstacle,
  type WallObstacle,
} from './types';

export type RngFn = () => number;

export interface SafePathResult {
  valid: boolean;
  entryX: number;
  exitX: number;
  safeLaneSamples: number;
}

const LANE_STEP = 10;
const MIN_X = CORRIDOR_LEFT + PLAYER_RADIUS + 4;
const MAX_X = CORRIDOR_RIGHT - PLAYER_RADIUS - 4;
const LANE_COUNT = Math.floor((MAX_X - MIN_X) / LANE_STEP) + 1;

function laneToX(idx: number): number {
  return MIN_X + idx * LANE_STEP;
}

/** Clones obstacle position/angle at a future time offset t seconds (accounting for scrollSpeed & moving parts) */
function cloneObstacleAtTime(obs: Obstacle, scrollSpeed: number, t: number): Obstacle {
  const y = obs.y + scrollSpeed * t;
  if (obs.kind === 'laser') {
    return { ...obs, y, angle: obs.angle + obs.angularSpeed * t };
  }
  if (obs.kind === 'crusher') {
    const phase = obs.phase + obs.speed * t;
    return { ...obs, y, x: obs.centerX + Math.sin(phase) * obs.amplitude, phase };
  }
  return { ...obs, y };
}

/**
 * Forward-simulates player horizontal reachability across discrete time steps
 * while obstacles scroll downward AND lasers rotate AND crushers oscillate.
 * Ensures a continuous navigable safe route with safety margin exists!
 */
export function validateSafePath(
  obstacles: Obstacle[],
  scrollSpeed: number,
  playerStartY: number,
  preferredEntryX?: number,
  extraMargin = 6
): SafePathResult {
  if (obstacles.length === 0) {
    const mid = preferredEntryX ?? WORLD_WIDTH * 0.5;
    return { valid: true, entryX: mid, exitX: mid, safeLaneSamples: LANE_COUNT };
  }

  let minObsY = Infinity;
  let maxObsY = -Infinity;
  for (const obs of obstacles) {
    let halfH = 40;
    if (obs.kind === 'wall') halfH = obs.height + 16;
    else if (obs.kind === 'crusher') halfH = obs.height * 0.5 + 16;
    else if (obs.kind === 'laser') halfH = obs.length * 0.5 + 12;
    else if (obs.kind === 'spike') halfH = Math.max(obs.height, obs.count * obs.toothWidth * 0.5) + 12;
    minObsY = Math.min(minObsY, obs.y - halfH);
    maxObsY = Math.max(maxObsY, obs.y + halfH);
  }

  // Time window from when the lowest edge of the pattern approaches the player until its top clears
  const startT = Math.max(0, (playerStartY - maxObsY - 40) / Math.max(100, scrollSpeed));
  const endT = Math.max(startT + 0.25, (playerStartY - minObsY + 40) / Math.max(100, scrollSpeed));
  const dt = 0.04; // 25Hz simulation resolution (crisp & fast)
  const steps = Math.max(2, Math.ceil((endT - startT) / dt));

  // Conservative reachable speed accounts for realistic human reaction time (~72% max steering)
  const effectiveSpeed = PLAYER_KEYBOARD_SPEED * 0.72;
  const maxStepReach = Math.max(1, Math.floor((effectiveSpeed * dt) / LANE_STEP));
  const requiredRadius = PLAYER_RADIUS + extraMargin;

  // Initial reachable mask at entry
  let reachable = new Array<boolean>(LANE_COUNT).fill(false);
  if (preferredEntryX !== undefined) {
    const startIdx = Math.max(0, Math.min(LANE_COUNT - 1, Math.round((preferredEntryX - MIN_X) / LANE_STEP)));
    // Account for travel time available before entering this pattern
    const preReach = Math.floor((effectiveSpeed * Math.max(0.08, startT)) / LANE_STEP);
    const lo = Math.max(0, startIdx - preReach);
    const hi = Math.min(LANE_COUNT - 1, startIdx + preReach);
    for (let i = lo; i <= hi; i++) reachable[i] = true;
  } else {
    reachable.fill(true);
  }

  let entryBestX = preferredEntryX ?? WORLD_WIDTH * 0.5;
  let minSafeLanes = LANE_COUNT;

  for (let s = 0; s <= steps; s++) {
    const t = startT + s * dt;
    const obsAtT = obstacles.map((o) => cloneObstacleAtTime(o, scrollSpeed, t));

    const nextReachable = new Array<boolean>(LANE_COUNT).fill(false);
    let safeCount = 0;

    for (let i = 0; i < LANE_COUNT; i++) {
      // Can player reach lane `i` from any safe lane at previous step?
      let canReach = s === 0 ? reachable[i] : false;
      if (s > 0) {
        const lo = Math.max(0, i - maxStepReach);
        const hi = Math.min(LANE_COUNT - 1, i + maxStepReach);
        for (let p = lo; p <= hi; p++) {
          if (reachable[p]) {
            canReach = true;
            break;
          }
        }
      }
      if (!canReach) continue;

      const x = laneToX(i);
      let safe = true;
      for (const obs of obsAtT) {
        if (getObstacleClearance(x, playerStartY, requiredRadius, obs) <= 0) {
          safe = false;
          break;
        }
      }
      if (safe) {
        nextReachable[i] = true;
        safeCount++;
      }
    }

    minSafeLanes = Math.min(minSafeLanes, safeCount);
    if (safeCount === 0) {
      return { valid: false, entryX: entryBestX, exitX: entryBestX, safeLaneSamples: 0 };
    }
    reachable = nextReachable;
  }

  // Pick center of largest remaining reachable lane band as recommended exit X
  let bestStart = -1;
  let bestLen = 0;
  let curStart = -1;
  let curLen = 0;
  for (let i = 0; i < LANE_COUNT; i++) {
    if (reachable[i]) {
      if (curStart === -1) curStart = i;
      curLen++;
      if (curLen > bestLen) {
        bestLen = curLen;
        bestStart = curStart;
      }
    } else {
      curStart = -1;
      curLen = 0;
    }
  }

  const exitIdx = bestStart + Math.floor(bestLen * 0.5);
  return {
    valid: bestLen >= 2, // Require at least 20px of clearance cluster beyond player+safety margin
    entryX: entryBestX,
    exitX: laneToX(Math.max(0, Math.min(LANE_COUNT - 1, exitIdx))),
    safeLaneSamples: minSafeLanes,
  };
}

export interface GeneratedPattern {
  obstacles: Obstacle[];
  exitX: number;
  archetype: number;
  attempts: number;
  usedFallback: boolean;
}

/**
 * Generates an obstacle pattern tailored to the active 5-stage difficulty config,
 * strictly validating safe-path reachability from the previous pattern's exit lane.
 */
export function generateValidatedPattern(
  y: number,
  stage: DifficultyStageConfig,
  scrollSpeed: number,
  playerStartY: number,
  prevExitX: number,
  nextId: () => number,
  forcedArchetype?: number,
  rng: RngFn = Math.random
): GeneratedPattern {
  const maxAttempts = 14;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const archetype =
      forcedArchetype !== undefined && attempt <= 3
        ? forcedArchetype
        : stage.allowedArchetypes[Math.floor(rng() * stage.allowedArchetypes.length)];

    const candidate = buildArchetype(archetype, y, stage, nextId, rng);
    const check = validateSafePath(candidate, scrollSpeed, playerStartY, prevExitX, stage.stage >= 5 ? 4 : 6);

    if (check.valid) {
      return {
        obstacles: candidate,
        exitX: check.exitX,
        archetype,
        attempts: attempt,
        usedFallback: false,
      };
    }
  }

  // Guaranteed mathematically safe fallback gate (wide clear opening)
  const safeGap = Math.max(108, stage.minGapWidth + 16);
  const gapCenter = Math.max(
    CORRIDOR_LEFT + safeGap * 0.5 + 16,
    Math.min(CORRIDOR_RIGHT - safeGap * 0.5 - 16, prevExitX)
  );
  const leftW = Math.max(16, gapCenter - safeGap * 0.5 - CORRIDOR_LEFT);
  const rightX = gapCenter + safeGap * 0.5;
  const rightW = Math.max(16, CORRIDOR_RIGHT - rightX);

  const fallback: Obstacle[] = [];
  if (leftW >= 18) {
    fallback.push(makeWall(nextId(), CORRIDOR_LEFT, y, leftW, 24));
  }
  if (rightW >= 18) {
    fallback.push(makeWall(nextId(), rightX, y, rightW, 24));
  }

  return {
    obstacles: fallback,
    exitX: gapCenter,
    archetype: 4,
    attempts: maxAttempts,
    usedFallback: true,
  };
}

function makeWall(id: number, x: number, y: number, width: number, height: number): WallObstacle {
  return {
    id,
    kind: 'wall',
    x,
    y,
    width,
    height,
    revealHold: 0,
    fadeDuration: 0.38,
    alpha: 0,
    hitByPulses: [],
    pingFlash: 0,
    closeCallAwarded: false,
    closeCallFlash: 0,
  };
}

function makeSpike(
  id: number,
  x: number,
  y: number,
  count: number,
  toothWidth: number,
  height: number,
  orientation: SpikeObstacle['orientation']
): SpikeObstacle {
  return {
    id,
    kind: 'spike',
    x,
    y,
    count,
    toothWidth,
    height,
    orientation,
    revealHold: 0,
    fadeDuration: 0.38,
    alpha: 0,
    hitByPulses: [],
    pingFlash: 0,
    closeCallAwarded: false,
    closeCallFlash: 0,
  };
}

function makeLaser(
  id: number,
  x: number,
  y: number,
  length: number,
  thickness: number,
  angle: number,
  angularSpeed: number
): LaserObstacle {
  return {
    id,
    kind: 'laser',
    x,
    y,
    length,
    thickness,
    angle,
    angularSpeed,
    revealHold: 0,
    fadeDuration: 0.38,
    alpha: 0,
    hitByPulses: [],
    pingFlash: 0,
    closeCallAwarded: false,
    closeCallFlash: 0,
  };
}

function makeCrusher(
  id: number,
  x: number,
  y: number,
  width: number,
  height: number,
  centerX: number,
  amplitude: number,
  speed: number,
  phase: number
): CrusherObstacle {
  return {
    id,
    kind: 'crusher',
    x,
    y,
    width,
    height,
    centerX,
    amplitude,
    speed,
    phase,
    vx: 0,
    revealHold: 0,
    fadeDuration: 0.38,
    alpha: 0,
    hitByPulses: [],
    pingFlash: 0,
    closeCallAwarded: false,
    closeCallFlash: 0,
  };
}

function buildArchetype(
  archetype: number,
  y: number,
  stage: DifficultyStageConfig,
  nextId: () => number,
  rng: RngFn
): Obstacle[] {
  const safeGap = stage.minGapWidth;
  const obs: Obstacle[] = [];

  if (archetype === 0) {
    // Side maze wall + front downward spikes
    const fromLeft = rng() < 0.5;
    const wallW = Math.max(70, CORRIDOR_WIDTH - safeGap - rng() * 34);
    const wx = fromLeft ? CORRIDOR_LEFT : CORRIDOR_RIGHT - wallW;
    obs.push(makeWall(nextId(), wx, y, wallW, 24));
    const spikeCount = Math.max(2, Math.floor((wallW - 22) / 22));
    obs.push(makeSpike(nextId(), wx + wallW * 0.5, y + 24, spikeCount, 18, 16, 'down'));
  } else if (archetype === 1) {
    // Single rotating laser bar positioned cleanly so side route exists
    const sideBias = (rng() - 0.5) * 105;
    const lx = Math.max(CORRIDOR_LEFT + 78, Math.min(CORRIDOR_RIGHT - 78, WORLD_WIDTH * 0.5 + sideBias));
    const len = 118 + Math.min(36, stage.stage * 7);
    const dir = rng() < 0.5 ? 1 : -1;
    obs.push(makeLaser(nextId(), lx, y, len, 6, rng() * Math.PI, dir * (1.28 + rng() * 0.38) * stage.laserSpeedScale));
  } else if (archetype === 2) {
    // Single moving horizontal crusher block
    const blockW = 92 + rng() * 28;
    const maxAmp = Math.max(60, (CORRIDOR_WIDTH - blockW) * 0.5 - 12);
    const phase = rng() * Math.PI * 2;
    obs.push(
      makeCrusher(
        nextId(),
        WORLD_WIDTH * 0.5 + Math.sin(phase) * maxAmp,
        y,
        blockW,
        34,
        WORLD_WIDTH * 0.5,
        maxAmp,
        (1.45 + rng() * 0.4) * stage.crusherSpeedScale,
        phase
      )
    );
  } else if (archetype === 3) {
    // Floating diamond spike mines with generous corridor + side edge teeth
    const count = stage.stage >= 3 ? 3 : 2;
    const gapX = CORRIDOR_LEFT + 68 + rng() * (CORRIDOR_WIDTH - 136);
    for (let i = 0; i < count; i++) {
      const dx = (i + 0.5) * (CORRIDOR_WIDTH / count) + CORRIDOR_LEFT;
      if (Math.abs(dx - gapX) < safeGap * 0.52) continue;
      obs.push(makeSpike(nextId(), dx, y + (rng() - 0.5) * 38, 1, 32, 32, 'diamond'));
    }
    obs.push(makeSpike(nextId(), CORRIDOR_LEFT, y, 3, 20, 18, 'right'));
    obs.push(makeSpike(nextId(), CORRIDOR_RIGHT, y, 3, 20, 18, 'left'));
  } else if (archetype === 4) {
    // Opposing maze gate with clear navigable opening
    const gapCenter = CORRIDOR_LEFT + safeGap * 0.5 + 24 + rng() * Math.max(10, CORRIDOR_WIDTH - safeGap - 48);
    const leftW = Math.max(0, gapCenter - safeGap * 0.5 - CORRIDOR_LEFT);
    const rightX = gapCenter + safeGap * 0.5;
    const rightW = Math.max(0, CORRIDOR_RIGHT - rightX);
    if (leftW >= 22) obs.push(makeWall(nextId(), CORRIDOR_LEFT, y, leftW, 26));
    if (rightW >= 22) obs.push(makeWall(nextId(), rightX, y, rightW, 26));
  } else if (archetype === 5) {
    // Twin offset rotating laser bars
    const len = 94 + Math.min(20, stage.stage * 4);
    obs.push(makeLaser(nextId(), CORRIDOR_LEFT + 94, y + 18, len, 5.5, 0.25, 1.35 * stage.laserSpeedScale));
    obs.push(makeLaser(nextId(), CORRIDOR_RIGHT - 94, y - 48, len, 5.5, -0.25, -1.35 * stage.laserSpeedScale));
  } else if (archetype === 6) {
    // Wall + moving crusher combo spaced vertically for clean weaving
    const barW = 128;
    const fromLeft = rng() < 0.5;
    obs.push(makeWall(nextId(), fromLeft ? CORRIDOR_LEFT : CORRIDOR_RIGHT - barW, y + 48, barW, 20));
    const phase = rng() * Math.PI * 2;
    const amp = 104;
    obs.push(
      makeCrusher(
        nextId(),
        WORLD_WIDTH * 0.5 + Math.sin(phase) * amp,
        y - 54,
        88,
        32,
        WORLD_WIDTH * 0.5,
        amp,
        1.6 * stage.crusherSpeedScale,
        phase
      )
    );
  } else if (archetype === 7) {
    // Twin alternating piston crushers
    const phase = rng() * Math.PI * 2;
    obs.push(
      makeCrusher(
        nextId(),
        WORLD_WIDTH * 0.5 + Math.sin(phase) * 95,
        y + 42,
        82,
        30,
        WORLD_WIDTH * 0.5,
        95,
        1.65 * stage.crusherSpeedScale,
        phase
      )
    );
    obs.push(
      makeCrusher(
        nextId(),
        WORLD_WIDTH * 0.5 + Math.sin(phase + Math.PI) * 95,
        y - 58,
        82,
        30,
        WORLD_WIDTH * 0.5,
        95,
        1.65 * stage.crusherSpeedScale,
        phase + Math.PI
      )
    );
  } else {
    // Stage 5 Panic gauntlet: narrow laser + side maze wall + diamond sentinel
    const fromLeft = rng() < 0.5;
    const wallW = 118;
    obs.push(makeWall(nextId(), fromLeft ? CORRIDOR_LEFT : CORRIDOR_RIGHT - wallW, y + 52, wallW, 22));
    obs.push(
      makeLaser(
        nextId(),
        fromLeft ? CORRIDOR_RIGHT - 108 : CORRIDOR_LEFT + 108,
        y - 34,
        98,
        5.5,
        rng() * Math.PI,
        (fromLeft ? 1 : -1) * 1.45 * stage.laserSpeedScale
      )
    );
    obs.push(makeSpike(nextId(), fromLeft ? CORRIDOR_LEFT + 60 : CORRIDOR_RIGHT - 60, y - 48, 1, 28, 28, 'diamond'));
  }

  return obs;
}
