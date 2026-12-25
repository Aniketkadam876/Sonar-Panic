import {
  NOISE_DECAY_BASE,
  NOISE_DECAY_SILENT,
  NOISE_IMMINENT_THRESHOLD,
  NOISE_MAX,
  NOISE_WARNING_THRESHOLD,
  SILENT_DECAY_DELAY,
  SONAR_MODES,
  type NoiseState,
  type SonarMode,
} from './types';

export function createInitialNoiseState(): NoiseState {
  return {
    noise: 0,
    timeSinceLastPulse: 99,
    cooldownRemaining: 0,
    hunterActive: false,
    hunterTimeRemaining: 0,
    hunterTotalDuration: 4.0,
  };
}

export interface SonarActivationResult {
  activated: boolean;
  reason?: 'cooldown' | 'blocked';
  crossedWarning: boolean;
  crossedImminent: boolean;
  triggeredHunter: boolean;
  noiseAdded: number;
}

/**
 * Pure sonar activation & noise balancing logic shared identically between
 * the live engine and the automated test harness.
 */
export function applySonarActivation(
  state: NoiseState,
  mode: SonarMode,
  hunterDuration: number,
  isFreeOpening = false
): SonarActivationResult {
  const cfg = SONAR_MODES[mode];

  if (!isFreeOpening && state.cooldownRemaining > 0.0001) {
    return {
      activated: false,
      reason: 'cooldown',
      crossedWarning: false,
      crossedImminent: false,
      triggeredHunter: false,
      noiseAdded: 0,
    };
  }

  const prevNoise = state.noise;
  const noiseAdded = isFreeOpening ? 0 : cfg.noiseCost;

  state.cooldownRemaining = isFreeOpening ? 0.12 : cfg.cooldown;
  state.timeSinceLastPulse = 0;

  if (!isFreeOpening && !state.hunterActive) {
    state.noise = Math.min(NOISE_MAX, state.noise + noiseAdded);
  }

  const crossedWarning = prevNoise < NOISE_WARNING_THRESHOLD && state.noise >= NOISE_WARNING_THRESHOLD;
  const crossedImminent = prevNoise < NOISE_IMMINENT_THRESHOLD && state.noise >= NOISE_IMMINENT_THRESHOLD;

  let triggeredHunter = false;
  if (!state.hunterActive && state.noise >= NOISE_MAX) {
    state.hunterActive = true;
    state.hunterTotalDuration = hunterDuration;
    state.hunterTimeRemaining = hunterDuration;
    triggeredHunter = true;
  }

  return {
    activated: true,
    crossedWarning,
    crossedImminent,
    triggeredHunter,
    noiseAdded,
  };
}

/**
 * Advances cooldowns, adaptive silence noise decay, and active hunter countdown.
 * Returns { hunterCleared: true } when the hunter chase expires cleanly.
 */
export function stepNoiseState(state: NoiseState, dt: number): { hunterCleared: boolean; decayingFast: boolean } {
  if (dt <= 0) {
    return { hunterCleared: false, decayingFast: state.timeSinceLastPulse >= SILENT_DECAY_DELAY };
  }

  state.cooldownRemaining = Math.max(0, state.cooldownRemaining - dt);
  state.timeSinceLastPulse += dt;

  const decayingFast = !state.hunterActive && state.timeSinceLastPulse >= SILENT_DECAY_DELAY;
  let hunterCleared = false;

  if (state.hunterActive) {
    state.hunterTimeRemaining -= dt;
    state.noise = Math.max(0, Math.min(NOISE_MAX, (state.hunterTimeRemaining / state.hunterTotalDuration) * NOISE_MAX));
    if (state.hunterTimeRemaining <= 0) {
      state.hunterActive = false;
      state.hunterTimeRemaining = 0;
      state.noise = 12; // Breather drop after surviving the chase
      hunterCleared = true;
    }
  } else {
    const rate = decayingFast ? NOISE_DECAY_SILENT : NOISE_DECAY_BASE;
    state.noise = Math.max(0, state.noise - rate * dt);
  }

  return { hunterCleared, decayingFast };
}

export function getNoiseWarningLevel(noise: number, hunterActive: boolean): 'quiet' | 'warning' | 'imminent' | 'hunter' {
  if (hunterActive) return 'hunter';
  if (noise >= NOISE_IMMINENT_THRESHOLD) return 'imminent';
  if (noise >= NOISE_WARNING_THRESHOLD) return 'warning';
  return 'quiet';
}
