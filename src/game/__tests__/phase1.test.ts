import assert from 'node:assert/strict';
import { getObstacleClearance } from '../collision';
import { DIFFICULTY_STAGES, getSpeedForDistance, getStageForDistance } from '../difficulty';
import { generateValidatedPattern, validateSafePath } from '../generator';
import { ParticlePool } from '../particlePool';
import {
  computeLevelInfo,
  createInitialProgress,
  getDailyChallengeForDate,
  purchaseSkin,
  purchaseSonarColor,
  recordCompletedRun,
} from '../progression';
import { applySonarActivation, createInitialNoiseState, getNoiseWarningLevel, stepNoiseState } from '../sonar';
import {
  CLOSE_CALL_PX,
  CLOSE_CALLS_PER_SHIELD,
  CORRIDOR_LEFT,
  CORRIDOR_RIGHT,
  INITIAL_SHIELD_CHARGES,
  MAX_SHIELD_CHARGES,
  NOISE_DECAY_BASE,
  NOISE_DECAY_SILENT,
  NOISE_IMMINENT_THRESHOLD,
  NOISE_WARNING_THRESHOLD,
  PLAYER_BASE_Y,
  PLAYER_RADIUS,
  SILENT_DECAY_DELAY,
  SONAR_MODES,
  WORLD_WIDTH,
  type CrusherObstacle,
  type LaserObstacle,
  type Obstacle,
  type SpikeObstacle,
  type WallObstacle,
} from '../types';

/** Deterministic PRNG (Mulberry32) so tests are reproducible and fast */
function createSeededRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

let passed = 0;
function test(name: string, fn: () => void): void {
  fn();
  passed++;
  console.log(`  PASS  ${name}`);
}

console.log('\nSONAR PANIC — Phase 1 Automated Test Suite\n');

// -----------------------------------------------------------------------------
// 1. Obstacle fairness & safe-path validation across 150 random sequences
// -----------------------------------------------------------------------------
test('1. 150 random obstacle sequences across all 5 stages have valid safe paths', () => {
  const rng = createSeededRng(20261223);
  let nextId = 1;
  let fallbacks = 0;
  let totalGenerated = 0;

  for (const stage of DIFFICULTY_STAGES) {
    let prevExitX = WORLD_WIDTH * 0.5;
    for (let i = 0; i < 30; i++) {
      const distM = stage.minDistanceM + i * 3;
      const speed = getSpeedForDistance(distM);
      const gen = generateValidatedPattern(120, stage, speed, PLAYER_BASE_Y, prevExitX, () => nextId++, undefined, rng);
      totalGenerated++;
      if (gen.usedFallback) fallbacks++;

      // Independently re-verify passability with safe-path simulator
      const recheck = validateSafePath(gen.obstacles, speed, PLAYER_BASE_Y, prevExitX, stage.stage >= 5 ? 4 : 6);
      assert.equal(recheck.valid, true, `Stage ${stage.stage} pattern #${i} (archetype ${gen.archetype}) failed safe-path check`);
      assert.ok(recheck.exitX >= CORRIDOR_LEFT && recheck.exitX <= CORRIDOR_RIGHT, 'Exit X must stay inside corridor bounds');
      prevExitX = gen.exitX;
    }
  }

  // Also explicitly confirm validator REJECTS a completely blocked wall row!
  const impossibleWall: WallObstacle[] = [
    {
      id: 9999,
      kind: 'wall',
      x: CORRIDOR_LEFT,
      y: 120,
      width: CORRIDOR_RIGHT - CORRIDOR_LEFT,
      height: 30,
      revealHold: 0,
      fadeDuration: 0.38,
      alpha: 0,
      hitByPulses: [],
      pingFlash: 0,
      closeCallAwarded: false,
      closeCallFlash: 0,
    },
  ];
  const blockedCheck = validateSafePath(impossibleWall, 320, PLAYER_BASE_Y, WORLD_WIDTH * 0.5, 6);
  assert.equal(blockedCheck.valid, false, 'Validator must reject a full-corridor wall with zero gap');
  console.log(`        (${totalGenerated} patterns validated, ${fallbacks} safe fallbacks used)`);
});

// -----------------------------------------------------------------------------
// 2. 100+ sonar activations across Focus / Normal / Emergency + cooldowns + decay
// -----------------------------------------------------------------------------
test('2. 120 sonar activations compute exact noise, enforce cooldowns, and decay faster in silence', () => {
  const rng = createSeededRng(42);
  const modes = ['focus', 'normal', 'emergency'] as const;
  let activations = 0;

  // Test exact per-mode costs & cooldown rejection
  for (const mode of modes) {
    const s = createInitialNoiseState();
    const first = applySonarActivation(s, mode, 4.0, false);
    assert.equal(first.activated, true);
    assert.equal(first.noiseAdded, SONAR_MODES[mode].noiseCost);
    assert.equal(s.noise, SONAR_MODES[mode].noiseCost);

    // Immediate spam must be blocked by cooldown
    const blocked = applySonarActivation(s, mode, 4.0, false);
    assert.equal(blocked.activated, false);
    assert.equal(blocked.reason, 'cooldown');
    assert.equal(s.noise, SONAR_MODES[mode].noiseCost);
  }

  // Test 120 mixed activations with noise verification
  const state = createInitialNoiseState();
  for (let i = 0; i < 120; i++) {
    const mode = modes[Math.floor(rng() * modes.length)];
    // Wait out the active cooldown remaining from the previous pulse
    stepNoiseState(state, Math.max(state.cooldownRemaining, SONAR_MODES[mode].cooldown) + 0.01);
    const before = state.noise;
    const wasHunter = state.hunterActive;
    const res = applySonarActivation(state, mode, 4.0, false);
    assert.equal(res.activated, true);
    activations++;
    if (!wasHunter) {
      const expected = Math.min(100, before + SONAR_MODES[mode].noiseCost);
      assert.ok(Math.abs(state.noise - expected) < 1e-6, `Noise mismatch: got ${state.noise}, expected ${expected}`);
    }
    // Periodically let hunter expire cleanly
    if (state.hunterActive && i % 5 === 0) {
      stepNoiseState(state, 5.0);
    }
  }
  assert.equal(activations, 120);

  // Verify silence decay speeds up after SILENT_DECAY_DELAY
  const decayState = createInitialNoiseState();
  decayState.noise = 80;
  decayState.timeSinceLastPulse = 0;
  stepNoiseState(decayState, 0.5);
  assert.ok(Math.abs(decayState.noise - (80 - NOISE_DECAY_BASE * 0.5)) < 1e-4, 'Initial decay must use base rate');

  decayState.timeSinceLastPulse = SILENT_DECAY_DELAY + 0.1;
  const beforeFast = decayState.noise;
  const fastStep = stepNoiseState(decayState, 0.5);
  assert.equal(fastStep.decayingFast, true);
  assert.ok(Math.abs(decayState.noise - (beforeFast - NOISE_DECAY_SILENT * 0.5)) < 1e-4, 'Silent decay must use accelerated rate');
});

// -----------------------------------------------------------------------------
// 3. Hunter threshold warning (70%), imminent (85%), activation (100%), escape
// -----------------------------------------------------------------------------
test('3. Hunter warning fires at 70%, imminent at 85%, activates at 100%, and resets after chase', () => {
  const s = createInitialNoiseState();
  assert.equal(getNoiseWarningLevel(0, false), 'quiet');
  assert.equal(getNoiseWarningLevel(NOISE_WARNING_THRESHOLD - 1, false), 'quiet');
  assert.equal(getNoiseWarningLevel(NOISE_WARNING_THRESHOLD, false), 'warning');
  assert.equal(getNoiseWarningLevel(NOISE_IMMINENT_THRESHOLD, false), 'imminent');

  // Step 1: Emergency (+35) -> 35
  let r = applySonarActivation(s, 'emergency', 4.0);
  assert.equal(r.triggeredHunter, false);
  assert.equal(r.crossedWarning, false);

  // Step 2: Emergency (+35) -> 70 (Warning!)
  stepNoiseState(s, 0.0);
  s.cooldownRemaining = 0;
  r = applySonarActivation(s, 'emergency', 4.0);
  assert.equal(s.noise, 70);
  assert.equal(r.crossedWarning, true);
  assert.equal(r.triggeredHunter, false);

  // Step 3: Normal (+20) -> 90 (Imminent!)
  s.cooldownRemaining = 0;
  r = applySonarActivation(s, 'normal', 4.0);
  assert.equal(s.noise, 90);
  assert.equal(r.crossedImminent, true);
  assert.equal(r.triggeredHunter, false);

  // Step 4: Focus (+10) -> 100 (Hunter activates!)
  s.cooldownRemaining = 0;
  r = applySonarActivation(s, 'focus', 4.0);
  assert.equal(s.noise, 100);
  assert.equal(r.triggeredHunter, true);
  assert.equal(s.hunterActive, true);
  assert.equal(s.hunterTimeRemaining, 4.0);

  // Advance 2s -> still active at 2s / 50%
  const mid = stepNoiseState(s, 2.0);
  assert.equal(mid.hunterCleared, false);
  assert.equal(s.hunterActive, true);
  assert.ok(Math.abs(s.hunterTimeRemaining - 2.0) < 1e-6);

  // Advance remaining 2.05s -> hunter clears cleanly and resets noise to 12
  const end = stepNoiseState(s, 2.05);
  assert.equal(end.hunterCleared, true);
  assert.equal(s.hunterActive, false);
  assert.equal(s.noise, 12);
});

// -----------------------------------------------------------------------------
// 4. Five-stage difficulty progression driven strictly by distance
// -----------------------------------------------------------------------------
test('4. Five-stage difficulty progression scales strictly by survival distance', () => {
  assert.equal(getStageForDistance(0).stage, 1);
  assert.equal(getStageForDistance(119).stage, 1);
  assert.equal(getStageForDistance(120).stage, 2);
  assert.equal(getStageForDistance(299).stage, 2);
  assert.equal(getStageForDistance(300).stage, 3);
  assert.equal(getStageForDistance(549).stage, 3);
  assert.equal(getStageForDistance(550).stage, 4);
  assert.equal(getStageForDistance(899).stage, 4);
  assert.equal(getStageForDistance(900).stage, 5);
  assert.equal(getStageForDistance(2500).stage, 5);

  let prevSpeed = 0;
  for (let d = 0; d <= 1500; d += 50) {
    const spd = getSpeedForDistance(d);
    assert.ok(spd >= prevSpeed, `Speed must increase monotonically at ${d}m (${spd} < ${prevSpeed})`);
    prevSpeed = spd;
  }
});

// -----------------------------------------------------------------------------
// 5. Collision accuracy for walls, crushers, spikes, rotating lasers (8 angles), close calls & shield constants
// -----------------------------------------------------------------------------
test('5. Collision detection matches exact shapes including rotating lasers at 8 angles and close-call window', () => {
  // Wall exact AABB
  const wall: WallObstacle = {
    id: 1,
    kind: 'wall',
    x: 100,
    y: 200,
    width: 100,
    height: 30,
    revealHold: 0,
    fadeDuration: 0.38,
    alpha: 1,
    hitByPulses: [],
    pingFlash: 0,
    closeCallAwarded: false,
    closeCallFlash: 0,
  };
  assert.ok(getObstacleClearance(150, 215, PLAYER_RADIUS, wall) < 0, 'Center inside wall must collide');
  const nearWallClearance = getObstacleClearance(150, 230 + PLAYER_RADIUS + 5, PLAYER_RADIUS, wall);
  assert.ok(nearWallClearance > 0 && nearWallClearance <= CLOSE_CALL_PX, `5px off wall should be close call (got ${nearWallClearance})`);
  assert.ok(getObstacleClearance(150, 230 + PLAYER_RADIUS + 20, PLAYER_RADIUS, wall) > CLOSE_CALL_PX, '20px off wall is safe');

  // Crusher exact AABB
  const crusher: CrusherObstacle = {
    id: 2,
    kind: 'crusher',
    x: 200,
    y: 200,
    width: 80,
    height: 30,
    centerX: 200,
    amplitude: 80,
    speed: 1,
    phase: 0,
    vx: 0,
    revealHold: 0,
    fadeDuration: 0.38,
    alpha: 1,
    hitByPulses: [],
    pingFlash: 0,
    closeCallAwarded: false,
    closeCallFlash: 0,
  };
  assert.ok(getObstacleClearance(200, 200, PLAYER_RADIUS, crusher) < 0, 'Inside crusher must collide');
  assert.ok(getObstacleClearance(240 + PLAYER_RADIUS + 4, 200, PLAYER_RADIUS, crusher) > 0, '4px past crusher edge must not collide');

  // Spike exact triangle
  const spike: SpikeObstacle = {
    id: 3,
    kind: 'spike',
    x: 200,
    y: 300,
    count: 1,
    toothWidth: 32,
    height: 32,
    orientation: 'diamond',
    revealHold: 0,
    fadeDuration: 0.38,
    alpha: 1,
    hitByPulses: [],
    pingFlash: 0,
    closeCallAwarded: false,
    closeCallFlash: 0,
  };
  assert.ok(getObstacleClearance(200, 300, PLAYER_RADIUS, spike) < 0, 'Center of diamond spike must collide');
  assert.ok(getObstacleClearance(200, 340, PLAYER_RADIUS, spike) > CLOSE_CALL_PX, 'Far below diamond must be clear');

  // Rotating laser tested across 8 distinct angles!
  const angles = [0, Math.PI / 8, Math.PI / 4, Math.PI / 2, (3 * Math.PI) / 4, Math.PI, (3 * Math.PI) / 2, (7 * Math.PI) / 4];
  for (const ang of angles) {
    const laser: LaserObstacle = {
      id: 4,
      kind: 'laser',
      x: 225,
      y: 400,
      length: 120,
      thickness: 6,
      angle: ang,
      angularSpeed: 1,
      revealHold: 0,
      fadeDuration: 0.38,
      alpha: 1,
      hitByPulses: [],
      pingFlash: 0,
      closeCallAwarded: false,
      closeCallFlash: 0,
    };
    // Test point ON the beam at distance 45px from hub
    const onBeamX = 225 + Math.cos(ang) * 45;
    const onBeamY = 400 + Math.sin(ang) * 45;
    assert.ok(getObstacleClearance(onBeamX, onBeamY, PLAYER_RADIUS, laser) < 0, `Laser at ${ang}rad must hit point on beam`);

    // Test point perpendicular OFF the beam by 40px (must be safely clear!)
    const perpX = 225 - Math.sin(ang) * 40;
    const perpY = 400 + Math.cos(ang) * 40;
    assert.ok(getObstacleClearance(perpX, perpY, PLAYER_RADIUS, laser) > CLOSE_CALL_PX, `Laser at ${ang}rad must miss perpendicular safe point`);

    // Test hub collision
    assert.ok(getObstacleClearance(225, 400, PLAYER_RADIUS, laser) < 0, `Laser hub at ${ang}rad must collide`);
  }

  // Emergency shield invariants
  assert.ok(INITIAL_SHIELD_CHARGES >= 1 && INITIAL_SHIELD_CHARGES <= MAX_SHIELD_CHARGES);
  assert.ok(CLOSE_CALLS_PER_SHIELD >= 3);
});

// -----------------------------------------------------------------------------
// 6. Repeated pause/resume cycles (30x) cause zero timer/noise drift
// -----------------------------------------------------------------------------
test('6. Repeated pause/resume cycles preserve timers and noise state with zero drift', () => {
  const s = createInitialNoiseState();
  applySonarActivation(s, 'emergency', 4.0);
  const snapshotNoise = s.noise;
  const snapshotCooldown = s.cooldownRemaining;

  for (let i = 0; i < 30; i++) {
    // While paused, dt = 0 is passed
    stepNoiseState(s, 0);
    assert.equal(s.noise, snapshotNoise, 'Noise must not drift while paused');
    assert.equal(s.cooldownRemaining, snapshotCooldown, 'Cooldown must not drift while paused');
  }

  // Resuming advances state accurately
  stepNoiseState(s, 0.25);
  assert.ok(s.noise < snapshotNoise);
  assert.ok(s.cooldownRemaining < snapshotCooldown);
});

// -----------------------------------------------------------------------------
// 7. 50 consecutive full resets leave zero leftover state + mobile layout invariants
// -----------------------------------------------------------------------------
test('7. 50 consecutive restart resets produce pristine initial state & safe viewport ratios', () => {
  for (let i = 0; i < 50; i++) {
    const state = createInitialNoiseState();
    applySonarActivation(state, 'emergency', 4.0);
    state.cooldownRemaining = 0;
    applySonarActivation(state, 'emergency', 4.0);
    state.cooldownRemaining = 0;
    applySonarActivation(state, 'emergency', 4.0);
    assert.equal(state.hunterActive, true, 'Hunter should have triggered before reset');

    // Reset
    const fresh = createInitialNoiseState();
    assert.equal(fresh.noise, 0);
    assert.equal(fresh.cooldownRemaining, 0);
    assert.equal(fresh.hunterActive, false);
    assert.equal(fresh.hunterTimeRemaining, 0);
  }

  // Verify world 9:16 ratio invariant & corridor clearance
  assert.ok(Math.abs(WORLD_WIDTH / 800 - 9 / 16) < 1e-6, 'Logical canvas must remain exact 9:16');
  assert.ok(CORRIDOR_RIGHT - CORRIDOR_LEFT >= PLAYER_RADIUS * 20, 'Corridor must provide generous maneuvering width');
});

// -----------------------------------------------------------------------------
// 8. ParticlePool fixed capacity & zero-leak slot recycling
// -----------------------------------------------------------------------------
test('8. ParticlePool stays strictly bounded and recycles expired particle slots', () => {
  const pool = new ParticlePool(64);
  for (let i = 0; i < 200; i++) {
    pool.spawn({
      x: i,
      y: i,
      vx: 10,
      vy: -20,
      size: 2,
      maxLife: 0.25,
      color: '#00F5FF',
      kind: 'spark',
    });
  }
  assert.equal(pool.activeCount(), 64, 'Active particles must never exceed pool capacity');
  assert.equal(pool.items.length, 64, 'Backing array length must remain constant');

  pool.update(0.3);
  assert.equal(pool.activeCount(), 0, 'All expired particles must deactivate cleanly');

  pool.spawn({ x: 0, y: 0, vx: 0, vy: 0, size: 4, maxLife: 0.5, color: '#FFFFFF', kind: 'ring', growRate: 200 });
  pool.update(0.25);
  assert.equal(pool.activeCount(), 1);
  pool.clear();
  assert.equal(pool.activeCount(), 0);
});

// -----------------------------------------------------------------------------
// 9. Phase 3: Deterministic daily challenge, XP, Levels, Achievements & Stats
// -----------------------------------------------------------------------------
test('9. Phase 3 progression tracks stats, XP, levels, achievements, and deterministic daily challenges', () => {
  const dateKey = '2026-12-23';
  const d1 = getDailyChallengeForDate(dateKey);
  const d2 = getDailyChallengeForDate(dateKey);
  assert.deepEqual(d1, d2, 'Same calendar date must always generate identical daily challenge');

  const init = createInitialProgress(dateKey);
  assert.equal(init.level, 1);
  assert.equal(init.unlockedSkins.includes('blue_phantom'), true);

  // Record a big Classic run
  const { updated: p1, rewards: r1 } = recordCompletedRun(
    init,
    {
      mode: 'classic',
      score: 1200,
      distance: 1500,
      durationSec: 65,
      closeCalls: 10,
      sonarPulses: 50,
      huntersSurvived: 5,
      stage: 5,
    },
    dateKey
  );

  assert.equal(p1.totalRuns, 1);
  assert.equal(p1.bestScoreClassic, 1200);
  assert.ok(r1.xpEarned > 500, 'Run + achievements should grant substantial XP');
  assert.ok(r1.creditsEarned > 200, 'Run + achievements should grant Echo Credits');
  assert.ok(p1.unlockedAchievements.includes('first_steps'));
  assert.ok(p1.unlockedAchievements.includes('echo_master'));
  assert.ok(p1.unlockedAchievements.includes('untouchable'));
  assert.ok(p1.unlockedAchievements.includes('hunter_survivor'));
  assert.ok(p1.unlockedSkins.includes('void_walker'), 'Surviving 5 hunters must unlock Void Walker skin');
  assert.equal(computeLevelInfo(p1.xp).level, p1.level);

  // Record a Hardcore run -> verifies separate Hardcore best & 1.5x credit boost tracking
  const { updated: p2 } = recordCompletedRun(
    p1,
    {
      mode: 'hardcore',
      score: 1400,
      distance: 400,
      durationSec: 25,
      closeCalls: 2,
      sonarPulses: 8,
      huntersSurvived: 0,
      stage: 2,
    },
    dateKey
  );
  assert.equal(p2.bestScoreHardcore, 1400);
  assert.equal(p2.bestScore, 1400);
  assert.equal(p2.recentRuns.length, 2);
  assert.ok(p2.unlockedAchievements.includes('into_the_red'));
});

// -----------------------------------------------------------------------------
// 10. Phase 3: Echo Credits store prevents overspending and equips cleanly
// -----------------------------------------------------------------------------
test('10. Echo Credits store enforces balance checks and equips purchased cosmetics', () => {
  const broke = createInitialProgress('2026-12-23');
  assert.equal(purchaseSkin(broke, 'golden_echo', 1500), null, 'Cannot buy skin without enough credits');
  assert.equal(purchaseSonarColor(broke, 'solar', 500), null, 'Cannot buy sonar color without enough credits');

  const rich = { ...broke, echoCredits: 2000 };
  const afterBuy = purchaseSkin(rich, 'golden_echo', 1500);
  assert.ok(afterBuy !== null);
  assert.equal(afterBuy.echoCredits, 500);
  assert.equal(afterBuy.equippedSkin, 'golden_echo');
  assert.ok(afterBuy.unlockedSkins.includes('golden_echo'));

  const afterColor = purchaseSonarColor(afterBuy, 'solar', 500);
  assert.ok(afterColor !== null);
  assert.equal(afterColor.echoCredits, 0);
  assert.equal(afterColor.equippedSonarColor, 'solar');
});

console.log(`\nALL ${passed} TEST SUITES PASSED!\n`);
