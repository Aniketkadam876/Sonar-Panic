import type { DifficultyStageConfig } from './types';

/**
 * Five-stage difficulty progression strictly driven by player survival distance (meters),
 * never merely elapsed wall-clock time.
 */
export const DIFFICULTY_STAGES: DifficultyStageConfig[] = [
  {
    stage: 1,
    name: 'LEARNING',
    minDistanceM: 0,
    baseSpeed: 225,
    maxSpeed: 260,
    minGapWidth: 146,
    patternSpacing: 278,
    spacingJitter: 36,
    laserSpeedScale: 0.72,
    crusherSpeedScale: 0.72,
    hunterDuration: 3.6,
    hunterAggression: 0.82,
    // Walls, gentle spikes, and single slow walls — no overlapping combos yet
    allowedArchetypes: [0, 3, 4],
  },
  {
    stage: 2,
    name: 'AWARENESS',
    minDistanceM: 120,
    baseSpeed: 260,
    maxSpeed: 310,
    minGapWidth: 130,
    patternSpacing: 252,
    spacingJitter: 38,
    laserSpeedScale: 0.9,
    crusherSpeedScale: 0.92,
    hunterDuration: 4.0,
    hunterAggression: 0.95,
    // Introduces moving crushers & rotating lasers
    allowedArchetypes: [0, 1, 2, 3, 4],
  },
  {
    stage: 3,
    name: 'PRESSURE',
    minDistanceM: 300,
    baseSpeed: 310,
    maxSpeed: 370,
    minGapWidth: 116,
    patternSpacing: 230,
    spacingJitter: 34,
    laserSpeedScale: 1.08,
    crusherSpeedScale: 1.1,
    hunterDuration: 4.2,
    hunterAggression: 1.08,
    // Combines obstacle types & tighter choke gates
    allowedArchetypes: [0, 1, 2, 3, 4, 5, 6],
  },
  {
    stage: 4,
    name: 'SURVIVAL',
    minDistanceM: 550,
    baseSpeed: 370,
    maxSpeed: 435,
    minGapWidth: 102,
    patternSpacing: 210,
    spacingJitter: 30,
    laserSpeedScale: 1.25,
    crusherSpeedScale: 1.28,
    hunterDuration: 4.4,
    hunterAggression: 1.22,
    // Faster reaction windows and higher ratio of combined hazards
    allowedArchetypes: [1, 2, 3, 4, 5, 6, 7],
  },
  {
    stage: 5,
    name: 'PANIC',
    minDistanceM: 900,
    baseSpeed: 435,
    maxSpeed: 495,
    minGapWidth: 92,
    patternSpacing: 194,
    spacingJitter: 28,
    laserSpeedScale: 1.42,
    crusherSpeedScale: 1.45,
    hunterDuration: 4.8,
    hunterAggression: 1.38,
    // Maximum intensity, complex combinations, aggressive hunter chases
    allowedArchetypes: [1, 2, 4, 5, 6, 7, 8],
  },
];

export function getStageForDistance(distanceM: number): DifficultyStageConfig {
  const safeDist = Math.max(0, distanceM);
  let active = DIFFICULTY_STAGES[0];
  for (const cfg of DIFFICULTY_STAGES) {
    if (safeDist >= cfg.minDistanceM) {
      active = cfg;
    }
  }
  return active;
}

/**
 * Computes scroll speed strictly from survival distance in meters, smoothly
 * interpolating inside the active stage range.
 */
export function getSpeedForDistance(distanceM: number): number {
  const stageIdx = DIFFICULTY_STAGES.findIndex((s, i) => {
    const next = DIFFICULTY_STAGES[i + 1];
    return distanceM >= s.minDistanceM && (!next || distanceM < next.minDistanceM);
  });
  const idx = stageIdx === -1 ? DIFFICULTY_STAGES.length - 1 : stageIdx;
  const stage = DIFFICULTY_STAGES[idx];
  const next = DIFFICULTY_STAGES[idx + 1];

  if (!next) {
    const over = Math.min(1, (distanceM - stage.minDistanceM) / 600);
    return stage.baseSpeed + (stage.maxSpeed - stage.baseSpeed) * over;
  }

  const span = Math.max(1, next.minDistanceM - stage.minDistanceM);
  const t = Math.max(0, Math.min(1, (distanceM - stage.minDistanceM) / span));
  return stage.baseSpeed + (stage.maxSpeed - stage.baseSpeed) * t;
}
