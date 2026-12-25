import type { SkinId, SonarColorId, TrailStyleId } from './cosmetics';

export type GameMode = 'classic' | 'hardcore';

export interface RunSummary {
  id: number;
  timestamp: number;
  mode: GameMode;
  score: number;
  distance: number;
  durationSec: number;
  closeCalls: number;
  sonarPulses: number;
  huntersSurvived: number;
  stage: number;
}

export interface AchievementDef {
  id: string;
  title: string;
  description: string;
  xpReward: number;
  creditReward: number;
  category: 'survival' | 'sonar' | 'hunter' | 'score' | 'challenge';
}

export const ACHIEVEMENTS: AchievementDef[] = [
  {
    id: 'first_steps',
    title: 'First Steps',
    description: 'Complete your first run',
    xpReward: 100,
    creditReward: 80,
    category: 'survival',
  },
  {
    id: 'echo_master',
    title: 'Echo Master',
    description: 'Activate sonar 50 times',
    xpReward: 250,
    creditReward: 150,
    category: 'sonar',
  },
  {
    id: 'untouchable',
    title: 'Untouchable',
    description: 'Earn 10 total close calls',
    xpReward: 300,
    creditReward: 200,
    category: 'survival',
  },
  {
    id: 'hunter_survivor',
    title: 'Hunter Survivor',
    description: 'Survive 5 hunter encounters',
    xpReward: 500,
    creditReward: 320,
    category: 'hunter',
  },
  {
    id: 'deep_diver',
    title: 'Deep Diver',
    description: 'Reach 5,000 total distance',
    xpReward: 350,
    creditReward: 220,
    category: 'survival',
  },
  {
    id: 'legend',
    title: 'Legend',
    description: 'Reach 10,000 total distance',
    xpReward: 600,
    creditReward: 400,
    category: 'score',
  },
  {
    id: 'into_the_red',
    title: 'Into The Red',
    description: 'Score 1,000 in Hardcore Mode',
    xpReward: 400,
    creditReward: 280,
    category: 'score',
  },
  {
    id: 'daily_signal',
    title: 'Daily Signal',
    description: 'Complete 3 daily challenges',
    xpReward: 450,
    creditReward: 300,
    category: 'challenge',
  },
];

export type DailyChallengeKind =
  | 'survive_60s'
  | 'low_sonar_score'
  | 'close_calls_6'
  | 'hunters_2'
  | 'distance_1500';

export interface DailyChallenge {
  dateKey: string;
  kind: DailyChallengeKind;
  title: string;
  target: number;
  xpReward: number;
  creditReward: number;
}

const DAILY_POOL: Array<Omit<DailyChallenge, 'dateKey'>> = [
  {
    kind: 'survive_60s',
    title: 'Survive 60 seconds in one run',
    target: 60,
    xpReward: 120,
    creditReward: 140,
  },
  {
    kind: 'low_sonar_score',
    title: 'Reach 400 score using under 10 pulses',
    target: 400,
    xpReward: 150,
    creditReward: 180,
  },
  {
    kind: 'close_calls_6',
    title: 'Earn 6 close calls in one run',
    target: 6,
    xpReward: 150,
    creditReward: 160,
  },
  {
    kind: 'hunters_2',
    title: 'Survive 2 hunter chases in one run',
    target: 2,
    xpReward: 200,
    creditReward: 220,
  },
  {
    kind: 'distance_1500',
    title: 'Travel 1,500m in a single run',
    target: 1500,
    xpReward: 250,
    creditReward: 260,
  },
];

export function getUtcDateKey(date = new Date()): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** Deterministic daily challenge derived strictly from calendar date YYYY-MM-DD */
export function getDailyChallengeForDate(dateKey: string): DailyChallenge {
  let hash = 0;
  for (let i = 0; i < dateKey.length; i++) {
    hash = (hash * 31 + dateKey.charCodeAt(i)) >>> 0;
  }
  const tpl = DAILY_POOL[hash % DAILY_POOL.length];
  return { dateKey, ...tpl };
}

export function getRunDailyProgress(challenge: DailyChallenge, run: Omit<RunSummary, 'id' | 'timestamp'>): number {
  switch (challenge.kind) {
    case 'survive_60s':
      return Math.min(challenge.target, Math.floor(run.durationSec));
    case 'low_sonar_score':
      return run.sonarPulses < 10 ? Math.min(challenge.target, run.score) : 0;
    case 'close_calls_6':
      return Math.min(challenge.target, run.closeCalls);
    case 'hunters_2':
      return Math.min(challenge.target, run.huntersSurvived);
    case 'distance_1500':
      return Math.min(challenge.target, run.distance);
  }
}

export interface PlayerProgress {
  xp: number;
  level: number;
  echoCredits: number;

  // Personal stats
  totalRuns: number;
  bestScore: number;
  bestScoreClassic: number;
  bestScoreHardcore: number;
  bestDistance: number;
  totalDistance: number;
  totalPlaytimeSec: number;
  totalSonarPulses: number;
  totalCloseCalls: number;
  totalHuntersSurvived: number;
  longestSurvivalSec: number;
  dailyChallengesCompleted: number;

  // Unlocks & loadout
  unlockedAchievements: string[];
  unlockedSkins: SkinId[];
  unlockedSonarColors: SonarColorId[];
  unlockedTrails: TrailStyleId[];
  equippedSkin: SkinId;
  equippedSonarColor: SonarColorId;
  equippedTrail: TrailStyleId;

  // Daily tracking
  lastDailyDateKey: string;
  dailyProgress: number;
  dailyCompleted: boolean;

  // Recent runs history (newest first, capped at 12)
  recentRuns: RunSummary[];
  nextRunId: number;
}

export interface LevelInfo {
  level: number;
  xpIntoLevel: number;
  xpForNextLevel: number;
  title: string;
}

/** XP required to advance from level L to L+1 */
export function xpNeededForLevel(level: number): number {
  return Math.max(250, level * 250);
}

export function computeLevelInfo(totalXp: number): LevelInfo {
  let remaining = Math.max(0, Math.floor(totalXp));
  let level = 1;
  while (remaining >= xpNeededForLevel(level)) {
    remaining -= xpNeededForLevel(level);
    level++;
  }
  const title =
    level >= 20
      ? 'Sonar Master'
      : level >= 12
        ? 'Phantom Ace'
        : level >= 8
          ? 'Abyss Runner'
          : level >= 5
            ? 'Echo Explorer'
            : level >= 3
              ? 'Signal Scout'
              : 'Echo Novice';

  return {
    level,
    xpIntoLevel: remaining,
    xpForNextLevel: xpNeededForLevel(level),
    title,
  };
}

export function createInitialProgress(dateKey = getUtcDateKey()): PlayerProgress {
  return {
    xp: 0,
    level: 1,
    echoCredits: 0,
    totalRuns: 0,
    bestScore: 0,
    bestScoreClassic: 0,
    bestScoreHardcore: 0,
    bestDistance: 0,
    totalDistance: 0,
    totalPlaytimeSec: 0,
    totalSonarPulses: 0,
    totalCloseCalls: 0,
    totalHuntersSurvived: 0,
    longestSurvivalSec: 0,
    dailyChallengesCompleted: 0,
    unlockedAchievements: [],
    unlockedSkins: ['blue_phantom'],
    unlockedSonarColors: ['cyan'],
    unlockedTrails: ['ribbon'],
    equippedSkin: 'blue_phantom',
    equippedSonarColor: 'cyan',
    equippedTrail: 'ribbon',
    lastDailyDateKey: dateKey,
    dailyProgress: 0,
    dailyCompleted: false,
    recentRuns: [],
    nextRunId: 1,
  };
}

const PROGRESS_KEY = 'sonar_panic_progress_v1';

export function loadProgress(dateKey = getUtcDateKey()): PlayerProgress {
  const base = createInitialProgress(dateKey);
  try {
    const raw = localStorage.getItem(PROGRESS_KEY);
    if (!raw) {
      // Seed legacy high score if present
      const legacyBest = parseInt(localStorage.getItem('sonar_panic_best_score') || '0', 10);
      if (Number.isFinite(legacyBest) && legacyBest > 0) {
        base.bestScore = legacyBest;
        base.bestScoreClassic = legacyBest;
      }
      return base;
    }
    const parsed = JSON.parse(raw) as Partial<PlayerProgress>;
    const merged: PlayerProgress = {
      ...base,
      ...parsed,
      unlockedAchievements: Array.isArray(parsed.unlockedAchievements) ? parsed.unlockedAchievements : base.unlockedAchievements,
      unlockedSkins: Array.isArray(parsed.unlockedSkins) ? parsed.unlockedSkins : base.unlockedSkins,
      unlockedSonarColors: Array.isArray(parsed.unlockedSonarColors) ? parsed.unlockedSonarColors : base.unlockedSonarColors,
      unlockedTrails: Array.isArray(parsed.unlockedTrails) ? parsed.unlockedTrails : base.unlockedTrails,
      recentRuns: Array.isArray(parsed.recentRuns) ? parsed.recentRuns.slice(0, 12) : [],
    };
    if (merged.lastDailyDateKey !== dateKey) {
      merged.lastDailyDateKey = dateKey;
      merged.dailyProgress = 0;
      merged.dailyCompleted = false;
    }
    merged.level = computeLevelInfo(merged.xp).level;
    return merged;
  } catch {
    return base;
  }
}

export function saveProgress(p: PlayerProgress): void {
  try {
    localStorage.setItem(PROGRESS_KEY, JSON.stringify(p));
    localStorage.setItem('sonar_panic_best_score', String(p.bestScore));
  } catch {
    // ignore storage errors
  }
}

export interface RunRewardBreakdown {
  xpEarned: number;
  creditsEarned: number;
  newLevel: number;
  leveledUp: boolean;
  newlyUnlockedAchievements: AchievementDef[];
  newlyUnlockedSkins: SkinId[];
  dailyCompletedNow: boolean;
}

/**
 * Pure progression update called once per finished run — computes balanced XP,
 * Echo Credits, Daily Challenge progress, Achievements, Level-Ups, and Skin unlocks.
 */
export function recordCompletedRun(
  progress: PlayerProgress,
  run: Omit<RunSummary, 'id' | 'timestamp'>,
  dateKey = getUtcDateKey()
): { updated: PlayerProgress; rewards: RunRewardBreakdown } {
  const next: PlayerProgress = {
    ...progress,
    unlockedAchievements: [...progress.unlockedAchievements],
    unlockedSkins: [...progress.unlockedSkins],
    unlockedSonarColors: [...progress.unlockedSonarColors],
    unlockedTrails: [...progress.unlockedTrails],
    recentRuns: [...progress.recentRuns],
  };

  if (next.lastDailyDateKey !== dateKey) {
    next.lastDailyDateKey = dateKey;
    next.dailyProgress = 0;
    next.dailyCompleted = false;
  }

  const prevLevel = computeLevelInfo(next.xp).level;

  // Record history entry
  next.recentRuns.unshift({
    ...run,
    id: next.nextRunId++,
    timestamp: Date.now(),
  });
  if (next.recentRuns.length > 12) next.recentRuns.length = 12;

  // Aggregate personal stats
  next.totalRuns += 1;
  next.bestScore = Math.max(next.bestScore, run.score);
  if (run.mode === 'classic') next.bestScoreClassic = Math.max(next.bestScoreClassic, run.score);
  else next.bestScoreHardcore = Math.max(next.bestScoreHardcore, run.score);
  next.bestDistance = Math.max(next.bestDistance, run.distance);
  next.totalDistance += run.distance;
  next.totalPlaytimeSec += run.durationSec;
  next.totalSonarPulses += run.sonarPulses;
  next.totalCloseCalls += run.closeCalls;
  next.totalHuntersSurvived += run.huntersSurvived;
  next.longestSurvivalSec = Math.max(next.longestSurvivalSec, run.durationSec);

  // Balanced anti-farming XP calculation
  const baseRunXp = run.durationSec >= 5 ? 50 : 15;
  const distXp = Math.min(250, Math.floor(run.distance / 200) * 10);
  const closeCallXp = Math.min(200, run.closeCalls * 10);
  const hunterXp = Math.min(225, run.huntersSurvived * 75);
  let xpEarned = baseRunXp + distXp + closeCallXp + hunterXp;

  // Echo Credits reward (Hardcore gives 1.5x bonus!)
  const creditMult = run.mode === 'hardcore' ? 1.5 : 1.0;
  let creditsEarned = Math.round((Math.floor(run.distance / 25) + run.closeCalls * 8 + run.huntersSurvived * 28 + 10) * creditMult);

  // Daily challenge check
  const daily = getDailyChallengeForDate(dateKey);
  const runDailyProg = getRunDailyProgress(daily, run);
  next.dailyProgress = Math.max(next.dailyProgress, runDailyProg);
  let dailyCompletedNow = false;
  if (!next.dailyCompleted && next.dailyProgress >= daily.target) {
    next.dailyCompleted = true;
    next.dailyChallengesCompleted += 1;
    dailyCompletedNow = true;
    xpEarned += daily.xpReward;
    creditsEarned += daily.creditReward;
  }

  // Achievement unlock checks
  const newlyUnlockedAchievements: AchievementDef[] = [];
  const checkAch = (id: string, condition: boolean) => {
    if (condition && !next.unlockedAchievements.includes(id)) {
      const def = ACHIEVEMENTS.find((a) => a.id === id);
      if (!def) return;
      next.unlockedAchievements.push(id);
      newlyUnlockedAchievements.push(def);
      xpEarned += def.xpReward;
      creditsEarned += def.creditReward;
    }
  };

  checkAch('first_steps', next.totalRuns >= 1);
  checkAch('echo_master', next.totalSonarPulses >= 50);
  checkAch('untouchable', next.totalCloseCalls >= 10);
  checkAch('hunter_survivor', next.totalHuntersSurvived >= 5);
  checkAch('deep_diver', next.totalDistance >= 5000);
  checkAch('legend', next.totalDistance >= 10000);
  checkAch('into_the_red', next.bestScoreHardcore >= 1000);
  checkAch('daily_signal', next.dailyChallengesCompleted >= 3);

  next.xp += xpEarned;
  next.echoCredits += creditsEarned;
  const newLevel = computeLevelInfo(next.xp).level;
  next.level = newLevel;

  // Automatic skill & level cosmetic unlocks
  const newlyUnlockedSkins: SkinId[] = [];
  const unlockSkin = (id: SkinId, cond: boolean) => {
    if (cond && !next.unlockedSkins.includes(id)) {
      next.unlockedSkins.push(id);
      newlyUnlockedSkins.push(id);
    }
  };

  unlockSkin('crimson_ghost', next.totalDistance >= 5000 || newLevel >= 5);
  unlockSkin('golden_echo', next.bestScore >= 10000);
  unlockSkin('void_walker', next.totalHuntersSurvived >= 5);
  unlockSkin('shadow_core', next.dailyChallengesCompleted >= 10);

  if (newLevel >= 2 && !next.unlockedSonarColors.includes('emerald')) {
    next.unlockedSonarColors.push('emerald');
  }
  if (newLevel >= 3 && !next.unlockedTrails.includes('spark')) {
    next.unlockedTrails.push('spark');
  }

  return {
    updated: next,
    rewards: {
      xpEarned,
      creditsEarned,
      newLevel,
      leveledUp: newLevel > prevLevel,
      newlyUnlockedAchievements,
      newlyUnlockedSkins,
      dailyCompletedNow,
    },
  };
}

export function purchaseSkin(progress: PlayerProgress, id: SkinId, cost: number): PlayerProgress | null {
  if (progress.unlockedSkins.includes(id)) return { ...progress, equippedSkin: id };
  if (progress.echoCredits < cost) return null;
  return {
    ...progress,
    echoCredits: progress.echoCredits - cost,
    unlockedSkins: [...progress.unlockedSkins, id],
    equippedSkin: id,
  };
}

export function purchaseSonarColor(progress: PlayerProgress, id: SonarColorId, cost: number): PlayerProgress | null {
  if (progress.unlockedSonarColors.includes(id)) return { ...progress, equippedSonarColor: id };
  if (progress.echoCredits < cost) return null;
  return {
    ...progress,
    echoCredits: progress.echoCredits - cost,
    unlockedSonarColors: [...progress.unlockedSonarColors, id],
    equippedSonarColor: id,
  };
}

export function purchaseTrail(progress: PlayerProgress, id: TrailStyleId, cost: number): PlayerProgress | null {
  if (progress.unlockedTrails.includes(id)) return { ...progress, equippedTrail: id };
  if (progress.echoCredits < cost) return null;
  return {
    ...progress,
    echoCredits: progress.echoCredits - cost,
    unlockedTrails: [...progress.unlockedTrails, id],
    equippedTrail: id,
  };
}
