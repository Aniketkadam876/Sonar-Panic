/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useEffect, useRef, useState } from 'react';
import { Award, BarChart3, Check, Pause, Play, Radio, RotateCcw, Shield, ShoppingBag, Volume2, VolumeX } from 'lucide-react';
import { ProgressionHub, type HubTab } from './components/ProgressionHub';
import { SonarPanicEngine } from './game/engine';
import {
  computeLevelInfo,
  getDailyChallengeForDate,
  getUtcDateKey,
  loadProgress,
  recordCompletedRun,
  saveProgress,
  type GameMode,
  type PlayerProgress,
  type RunRewardBreakdown,
} from './game/progression';
import {
  CLOSE_CALLS_PER_SHIELD,
  INITIAL_SHIELD_CHARGES,
  MAX_SHIELD_CHARGES,
  SONAR_MODES,
  type HudSnapshot,
  type SonarMode,
} from './game/types';

const INITIAL_HUD: HudSnapshot = {
  phase: 'TITLE',
  score: 0,
  distance: 0,
  bestScore: 0,
  isNewBest: false,
  noise: 0,
  noiseState: 'quiet',
  noiseDecayingFast: false,
  sonarMode: 'normal',
  sonarCooldownRatio: 0,
  hunterActive: false,
  hunterTimeRemaining: 0,
  closeCalls: 0,
  closeCallsTowardShield: 0,
  shields: INITIAL_SHIELD_CHARGES,
  maxShields: MAX_SHIELD_CHARGES,
  shieldInvulnActive: false,
  stage: 1,
  stageName: 'LEARNING',
  mode: 'classic',
  scoreMultiplier: 1,
  sonarPulsesThisRun: 0,
  huntersSurvivedThisRun: 0,
  runDurationSec: 0,
  muted: false,
  crashReason: null,
};

const CRASH_LABELS: Record<NonNullable<HudSnapshot['crashReason']>, string> = {
  spike: 'Hit spike hazard',
  laser: 'Hit rotating laser',
  crusher: 'Crushed by block',
  wall: 'Hit maze wall',
  hunter: 'Caught by hunter drone',
};

const MODE_LIST: SonarMode[] = ['focus', 'normal', 'emergency'];

export default function App() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const engineRef = useRef<SonarPanicEngine | null>(null);
  const [hud, setHud] = useState<HudSnapshot>(INITIAL_HUD);
  const [progress, setProgress] = useState<PlayerProgress>(() => loadProgress());
  const progressRef = useRef<PlayerProgress>(progress);
  const [lastRewards, setLastRewards] = useState<RunRewardBreakdown | null>(null);
  const [hubTab, setHubTab] = useState<HubTab | null>(null);
  const [toastText, setToastText] = useState<string | null>(null);

  const [scorePopKey, setScorePopKey] = useState(0);
  const [displayGameOverScore, setDisplayGameOverScore] = useState(0);
  const [displayGameOverDist, setDisplayGameOverDist] = useState(0);
  const prevScoreRef = useRef(0);

  progressRef.current = progress;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const engine = new SonarPanicEngine(canvas, (snapshot) => {
      setHud(snapshot);
    });
    engine.setCosmetics({
      skinId: progressRef.current.equippedSkin,
      sonarColorId: progressRef.current.equippedSonarColor,
      trailStyleId: progressRef.current.equippedTrail,
    });
    engine.setOnRunComplete((run) => {
      const { updated, rewards } = recordCompletedRun(progressRef.current, run, getUtcDateKey());
      saveProgress(updated);
      setProgress(updated);
      setLastRewards(rewards);

      if (rewards.newlyUnlockedAchievements.length > 0) {
        const ach = rewards.newlyUnlockedAchievements[0];
        setToastText(`Unlocked: ${ach.title}`);
        window.setTimeout(() => setToastText(null), 3200);
      } else if (rewards.dailyCompletedNow) {
        setToastText('Daily Challenge Complete!');
        window.setTimeout(() => setToastText(null), 3200);
      } else if (rewards.leveledUp) {
        setToastText(`Level Up! Lvl ${rewards.newLevel}`);
        window.setTimeout(() => setToastText(null), 3200);
      }
    });
    engineRef.current = engine;
    engine.startLoop();
    return () => {
      engine.destroy();
      engineRef.current = null;
    };
  }, []);

  // Sync live cosmetics whenever user buys or equips items
  const handleUpdateProgress = (next: PlayerProgress) => {
    saveProgress(next);
    setProgress(next);
    engineRef.current?.setCosmetics({
      skinId: next.equippedSkin,
      sonarColorId: next.equippedSonarColor,
      trailStyleId: next.equippedTrail,
    });
  };

  // Trigger subtle score pop animation on bonus jumps
  useEffect(() => {
    if (hud.phase === 'PLAYING' && hud.score - prevScoreRef.current >= 25) {
      setScorePopKey((k) => k + 1);
    }
    prevScoreRef.current = hud.score;
  }, [hud.score, hud.phase]);

  // Smooth count-up animation for Game Over results sequence
  useEffect(() => {
    if (hud.phase !== 'GAME_OVER') {
      setDisplayGameOverScore(0);
      setDisplayGameOverDist(0);
      return;
    }

    const targetScore = hud.score;
    const targetDist = hud.distance;
    const duration = 420;
    const start = performance.now();
    let raf = 0;

    const step = (now: number) => {
      const t = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - t, 3);
      setDisplayGameOverScore(Math.round(targetScore * eased));
      setDisplayGameOverDist(Math.round(targetDist * eased));
      if (t < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [hud.phase, hud.score, hud.distance]);

  const handleStart = () => {
    setHubTab(null);
    setLastRewards(null);
    engineRef.current?.startGame();
  };
  const handleSetGameMode = (mode: GameMode, e: React.MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    engineRef.current?.setGameMode(mode);
  };
  const handleTogglePause = (e: React.MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    engineRef.current?.togglePause();
  };
  const handleToggleMute = (e: React.MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    engineRef.current?.toggleMute();
  };
  const handleSelectMode = (mode: SonarMode, e: React.MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    engineRef.current?.setSonarMode(mode);
  };
  const handleTriggerSonar = (e: React.PointerEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    engineRef.current?.triggerSonarPulse();
  };

  const levelInfo = computeLevelInfo(progress.xp);
  const daily = getDailyChallengeForDate(progress.lastDailyDateKey);
  const noisePct = Math.round(hud.noise);
  const activeModeCfg = SONAR_MODES[hud.sonarMode];
  const noiseColor =
    hud.noiseState === 'hunter' || hud.noiseState === 'imminent'
      ? '#FF1744'
      : hud.noiseState === 'warning'
        ? '#FF8A1F'
        : activeModeCfg.color;

  const noiseLabel =
    hud.noiseState === 'hunter'
      ? 'HUNTER ACTIVE'
      : hud.noiseState === 'imminent'
        ? 'HUNTER IMMINENT'
        : hud.noiseState === 'warning'
          ? 'NOISE WARNING'
          : hud.noiseDecayingFast && hud.noise > 1
            ? 'COOLING FAST'
            : 'NOISE LEVEL';

  const ringRadius = 11;
  const ringCircumference = 2 * Math.PI * ringRadius;
  const ringDashOffset = ringCircumference * hud.sonarCooldownRatio;

  return (
    <main className="w-screen h-dvh bg-[#020203] flex items-center justify-center overflow-hidden">
      <div className="stage-9-16 shadow-[0_0_80px_rgba(0,0,0,0.95)] ring-1 ring-white/[0.08]">
        <canvas
          ref={canvasRef}
          className="block w-full h-full cursor-crosshair touch-none"
          aria-label="Sonar Panic game canvas"
        />

        {/* Floating Achievement / Daily / Level-Up Toast */}
        {toastText && (
          <div className="pointer-events-none absolute top-14 left-1/2 -translate-x-1/2 z-50 px-4 py-2 bg-[#070B0F]/92 border border-[#00F5FF]/60 shadow-[0_0_24px_rgba(0,245,255,0.3)] whitespace-nowrap animate-signal-lost">
            <span className="font-mono-num text-[11px] font-bold tracking-[0.12em] text-[#00F5FF] uppercase">
              {toastText}
            </span>
          </div>
        )}

        {/* Top-left Pause Button */}
        {(hud.phase === 'PLAYING' || hud.phase === 'PAUSED') && (
          <button
            type="button"
            onClick={handleTogglePause}
            aria-label={hud.phase === 'PAUSED' ? 'Resume game' : 'Pause game'}
            className="absolute top-3 left-3 z-30 w-10 h-10 flex items-center justify-center text-white/75 hover:text-white active:scale-95 transition-transform cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00F5FF]"
          >
            {hud.phase === 'PAUSED' ? <Play className="w-5 h-5" /> : <Pause className="w-5 h-5" />}
          </button>
        )}

        {/* Top-right Audio Toggle Button */}
        <button
          type="button"
          onClick={handleToggleMute}
          aria-label={hud.muted ? 'Unmute audio' : 'Mute audio'}
          className="absolute top-3 right-3 z-30 w-10 h-10 flex items-center justify-center text-white/75 hover:text-white active:scale-95 transition-transform cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00F5FF]"
        >
          {hud.muted ? <VolumeX className="w-5 h-5" /> : <Volume2 className="w-5 h-5" />}
        </button>

        {/* Top-center Futuristic Sonar Monitoring HUD */}
        {hud.phase !== 'TITLE' && (
          <header className="pointer-events-none absolute top-0 left-0 right-0 z-20 pt-3 px-12 flex flex-col items-center">
            <div className="flex flex-col items-center leading-none">
              <span
                key={scorePopKey}
                className="font-mono-num text-[2.45rem] font-extrabold tracking-tight text-white animate-score-pop"
                style={{
                  textShadow: hud.hunterActive
                    ? '0 0 22px rgba(255,23,68,0.85)'
                    : '0 0 18px rgba(0,245,255,0.45)',
                }}
              >
                {hud.score}
              </span>
              <div className="mt-1 flex items-center gap-2 text-[10px] font-mono-num tracking-wider text-white/70 whitespace-nowrap">
                <span>
                  BEST{' '}
                  <strong className={hud.isNewBest ? 'text-[#00F5FF]' : 'text-white/95'}>
                    {Math.max(hud.bestScore, progress.bestScore)}
                  </strong>
                </span>
                <span aria-hidden="true" className="text-white/30">
                  ·
                </span>
                <span>{hud.distance}m</span>
                <span aria-hidden="true" className="text-white/30">
                  ·
                </span>
                <span className={hud.mode === 'hardcore' ? 'text-[#FF2E63] font-bold' : hud.stage >= 5 ? 'text-[#FF1744] font-bold' : 'text-white/85'}>
                  {hud.mode === 'hardcore' ? `HC 2× · S${hud.stage}` : `S${hud.stage} ${hud.stageName}`}
                </span>
              </div>
            </div>

            {/* Dynamic Noise Meter bar */}
            <div className="mt-2.5 w-full max-w-[260px]">
              <div className="flex items-center justify-between text-[10px] font-mono-num font-bold tracking-[0.12em] mb-1">
                <span
                  className={
                    hud.noiseState === 'hunter' || hud.noiseState === 'imminent'
                      ? 'text-[#FF1744] animate-danger-blink'
                      : hud.noiseState === 'warning'
                        ? 'text-[#FF8A1F]'
                        : 'text-white/75'
                  }
                >
                  {noiseLabel}
                </span>
                <span style={{ color: noiseColor }}>
                  {hud.hunterActive ? `${hud.hunterTimeRemaining.toFixed(1)}s` : `${noisePct}%`}
                </span>
              </div>
              <div className="h-[6px] w-full bg-white/[0.1] overflow-hidden relative">
                <div
                  className="absolute top-0 bottom-0 w-px bg-white/45 z-10"
                  style={{ left: '70%' }}
                  aria-hidden="true"
                />
                <div
                  className="h-full origin-left transition-[transform,background-color] duration-75 ease-out"
                  style={{
                    transform: `scaleX(${Math.max(0.01, Math.min(1, hud.noise / 100))})`,
                    backgroundColor: noiseColor,
                    boxShadow: `0 0 12px ${noiseColor}`,
                  }}
                />
              </div>

              <div className="mt-1.5 flex items-center justify-between text-[10px] font-mono-num text-white/65">
                <div className="flex items-center gap-1.5">
                  <Shield
                    className={`w-3 h-3 ${hud.shields > 0 ? 'text-[#38F5C8]' : 'text-white/25'}`}
                    aria-hidden="true"
                  />
                  <span className={hud.shieldInvulnActive ? 'text-[#38F5C8] animate-danger-blink' : undefined}>
                    {hud.shieldInvulnActive ? 'SHIELD IMMUNE' : `${hud.shields}/${hud.maxShields} Shield`}
                  </span>
                </div>
                {hud.shields < hud.maxShields && (
                  <span className="text-white/45">
                    {hud.closeCallsTowardShield}/{CLOSE_CALLS_PER_SHIELD} close calls
                  </span>
                )}
              </div>
            </div>
          </header>
        )}

        {/* Bottom Mobile/Desktop Tactical Sonar Controls with Circular Cooldown Ring */}
        {hud.phase === 'PLAYING' && (
          <div className="absolute bottom-3 left-3 right-3 z-20 flex items-center justify-between gap-2.5">
            <div
              className="flex items-center gap-0.5 p-1 bg-[#08090D]/88 border border-white/[0.12] backdrop-blur-sm"
              role="group"
              aria-label="Sonar pulse mode"
            >
              {MODE_LIST.map((mode) => {
                const cfg = SONAR_MODES[mode];
                const active = hud.sonarMode === mode;
                return (
                  <button
                    key={mode}
                    type="button"
                    onClick={(e) => handleSelectMode(mode, e)}
                    className={`px-2.5 py-2 text-[10px] font-mono-num font-bold tracking-wider whitespace-nowrap shrink-0 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-white ${
                      active ? 'text-[#050505]' : 'text-white/65 hover:text-white'
                    }`}
                    style={active ? { backgroundColor: cfg.color } : undefined}
                  >
                    {cfg.shortLabel}
                    <span className={active ? 'opacity-75 ml-1' : 'opacity-45 ml-1'}>
                      +{cfg.noiseCost}
                    </span>
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              onPointerDown={handleTriggerSonar}
              className="relative overflow-hidden min-w-[100px] h-[44px] px-3.5 flex items-center justify-center gap-1.5 font-display font-bold text-sm tracking-[0.12em] uppercase whitespace-nowrap shrink-0 text-[#050505] active:scale-95 transition-transform cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
              style={{
                backgroundColor: activeModeCfg.color,
                boxShadow: hud.sonarCooldownRatio > 0.05 ? 'none' : `0 0 24px ${activeModeCfg.color}90`,
                opacity: hud.sonarCooldownRatio > 0.05 ? 0.78 : 1,
              }}
            >
              <span className="relative w-6 h-6 flex items-center justify-center shrink-0">
                <svg className="absolute inset-0 -rotate-90 w-6 h-6" viewBox="0 0 28 28" aria-hidden="true">
                  <circle cx="14" cy="14" r={ringRadius} fill="none" stroke="rgba(5,5,5,0.22)" strokeWidth="2.5" />
                  <circle
                    cx="14"
                    cy="14"
                    r={ringRadius}
                    fill="none"
                    stroke="#050505"
                    strokeWidth="2.5"
                    strokeDasharray={ringCircumference}
                    strokeDashoffset={ringDashOffset}
                    strokeLinecap="round"
                  />
                </svg>
                <Radio className="w-3 h-3 relative z-10" aria-hidden="true" />
              </span>
              <span className="relative z-10">Sonar</span>
            </button>
          </div>
        )}

        {/* Title Overlay with Daily Challenge, Mode Switcher & Hub access */}
        {hud.phase === 'TITLE' && (
          <div className="absolute inset-0 z-20 flex flex-col items-center justify-between pt-4 pb-8 px-5 bg-gradient-to-b from-[#050505]/72 via-transparent to-[#050505]/90">
            {/* Compact Top Profile strip */}
            <div className="w-full flex items-center justify-between pr-10">
              <div className="font-mono-num text-[10px] tracking-[0.14em] text-white/75">
                <span className="text-[#00F5FF] font-bold">LVL {levelInfo.level}</span>
                <span aria-hidden="true" className="mx-1.5 text-white/25">
                  ·
                </span>
                <span className="text-[#FFD166] font-bold">{progress.echoCredits} CR</span>
              </div>
            </div>

            {/* Hero Title + Daily Challenge */}
            <div className="flex flex-col items-center text-center w-full mt-2">
              <h1
                className="font-display font-bold italic text-[3.3rem] leading-[0.94] tracking-tight text-white uppercase"
                style={{
                  textShadow: '0 0 28px rgba(0,245,255,0.75), 0 0 64px rgba(0,245,255,0.32)',
                  textWrap: 'balance',
                }}
              >
                SONAR
                <br />
                <span className="text-[#00F5FF]">PANIC</span>
              </h1>
              {progress.bestScore > 0 && (
                <div className="mt-3 font-mono-num text-[11px] tracking-[0.18em] text-white/70">
                  BEST <span className="text-white font-bold">{progress.bestScore}</span>
                </div>
              )}

              {/* Compact Daily Challenge indicator */}
              <div className="mt-5 w-full max-w-[290px] px-3.5 py-2.5 border border-white/[0.1] bg-[#070A0F]/80 text-left">
                <div className="flex items-center justify-between text-[10px] font-mono-num tracking-[0.12em]">
                  <span className={progress.dailyCompleted ? 'text-[#38F5C8] font-bold' : 'text-[#FFD166] font-bold'}>
                    {progress.dailyCompleted ? 'DAILY COMPLETE' : 'DAILY CHALLENGE'}
                  </span>
                  <span className="text-white/55">+{daily.xpReward} XP</span>
                </div>
                <div className="mt-1 flex items-center justify-between gap-2 text-[11px] font-mono-num text-white/85">
                  <span className="truncate">{daily.title}</span>
                  {progress.dailyCompleted ? (
                    <Check className="w-3.5 h-3.5 text-[#38F5C8] shrink-0" aria-hidden="true" />
                  ) : (
                    <span className="text-[10px] text-white/50 shrink-0">
                      {progress.dailyProgress}/{daily.target}
                    </span>
                  )}
                </div>
              </div>
            </div>

            {/* Mode Switcher + Start CTA + Hub navigation */}
            <div className="flex flex-col items-center gap-3.5 w-full max-w-[290px]">
              <div className="grid grid-cols-2 w-full p-1 bg-[#08090D]/90 border border-white/[0.12]" role="group" aria-label="Game mode">
                <button
                  type="button"
                  onClick={(e) => handleSetGameMode('classic', e)}
                  className={`py-2 text-[11px] font-display font-bold tracking-[0.12em] uppercase whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                    hud.mode === 'classic' ? 'bg-[#00F5FF] text-[#050505]' : 'text-white/60 hover:text-white'
                  }`}
                >
                  Classic
                </button>
                <button
                  type="button"
                  onClick={(e) => handleSetGameMode('hardcore', e)}
                  className={`py-2 text-[11px] font-display font-bold tracking-[0.12em] uppercase whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                    hud.mode === 'hardcore' ? 'bg-[#FF2E63] text-white' : 'text-white/60 hover:text-white'
                  }`}
                >
                  Hardcore 2×
                </button>
              </div>

              <button
                type="button"
                onClick={handleStart}
                className="w-full animate-pulse-prompt py-3.5 bg-[#00F5FF] text-[#050505] font-display font-bold text-base tracking-[0.14em] uppercase whitespace-nowrap shrink-0 shadow-[0_0_32px_rgba(0,245,255,0.55)] hover:bg-white active:scale-95 transition-[background-color,transform] duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
              >
                Tap to Pulse &amp; Survive
              </button>

              {/* Quiet secondary Hub links */}
              <div className="flex items-center justify-center gap-5 pt-1 text-[11px] font-display font-bold tracking-[0.1em] uppercase text-white/65">
                <button
                  type="button"
                  onClick={() => setHubTab('store')}
                  className="inline-flex items-center gap-1.5 hover:text-white transition-colors cursor-pointer whitespace-nowrap"
                >
                  <ShoppingBag className="w-3.5 h-3.5" aria-hidden="true" />
                  Store
                </button>
                <button
                  type="button"
                  onClick={() => setHubTab('awards')}
                  className="inline-flex items-center gap-1.5 hover:text-white transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Award className="w-3.5 h-3.5" aria-hidden="true" />
                  Awards
                </button>
                <button
                  type="button"
                  onClick={() => setHubTab('stats')}
                  className="inline-flex items-center gap-1.5 hover:text-white transition-colors cursor-pointer whitespace-nowrap"
                >
                  <BarChart3 className="w-3.5 h-3.5" aria-hidden="true" />
                  Stats
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Pause Overlay */}
        {hud.phase === 'PAUSED' && (
          <div className="absolute inset-0 z-20 flex flex-col items-center justify-center px-6 bg-[#050505]/80 backdrop-blur-[3px]">
            <h2 className="font-display font-bold text-4xl tracking-[0.16em] text-white uppercase">Paused</h2>
            <p className="mt-1.5 font-mono-num text-xs text-white/60">
              {hud.mode === 'hardcore' ? 'Hardcore' : 'Classic'} · Stage {hud.stage} · {hud.distance}m
            </p>

            <div className="mt-7 flex flex-col w-full max-w-[230px] gap-3">
              <button
                type="button"
                onClick={() => engineRef.current?.resumeGame()}
                className="w-full py-3.5 bg-[#00F5FF] text-[#050505] font-display font-bold text-base tracking-[0.14em] uppercase flex items-center justify-center gap-2 hover:bg-white active:scale-95 transition-[background-color,transform] cursor-pointer"
              >
                <Play className="w-4 h-4" />
                Resume
              </button>
              <button
                type="button"
                onClick={handleStart}
                className="w-full py-3 border border-white/25 text-white font-display font-bold text-sm tracking-[0.14em] uppercase flex items-center justify-center gap-2 hover:bg-white/10 active:scale-95 transition-[background-color,transform] cursor-pointer"
              >
                <RotateCcw className="w-4 h-4" />
                Restart
              </button>
            </div>

            <div className="mt-8 w-full max-w-[240px] border-t border-white/10 pt-4 text-[11px] font-mono-num text-white/60 space-y-1.5">
              <div className="flex justify-between">
                <span>Move</span>
                <span className="text-white/90">← → / A D / Drag</span>
              </div>
              <div className="flex justify-between">
                <span>Sonar</span>
                <span className="text-white/90">Space / Tap button</span>
              </div>
              <div className="flex justify-between">
                <span>Modes</span>
                <span className="text-white/90">1 · 2 · 3 (or Q / E)</span>
              </div>
              <div className="flex justify-between">
                <span>Pause / Restart</span>
                <span className="text-white/90">P or Esc · R</span>
              </div>
            </div>
          </div>
        )}

        {/* Cinematic SIGNAL LOST Game Over Presentation Sequence with Rewards */}
        {hud.phase === 'GAME_OVER' && (
          <div className="absolute inset-0 z-20 flex flex-col items-center justify-center px-6 bg-[#050505]/76 backdrop-blur-[2px]">
            <div className="animate-signal-lost flex flex-col items-center text-center w-full max-w-[290px]">
              <span
                className="font-display font-bold text-sm tracking-[0.3em] text-[#FF1E42] uppercase"
                style={{ textShadow: '0 0 18px rgba(255,30,66,0.75)' }}
              >
                Signal Lost
              </span>
              <span className="mt-1 font-mono-num text-[11px] tracking-wider text-white/60">
                {hud.crashReason ? CRASH_LABELS[hud.crashReason] : 'Collision detected'}
              </span>

              <div
                className="mt-2 font-mono-num text-[4.25rem] font-extrabold leading-none tracking-tight text-white"
                style={{ textShadow: '0 0 28px rgba(255,30,66,0.55)' }}
              >
                {displayGameOverScore}
              </div>

              {hud.isNewBest && (
                <div className="mt-1.5 font-mono-num text-xs font-bold tracking-[0.2em] text-[#00F5FF]">
                  NEW BEST
                </div>
              )}

              <div className="mt-3.5 flex items-center gap-2 font-mono-num text-[11px] text-white/75 flex-wrap justify-center">
                <span>
                  Best <strong className="text-white">{progress.bestScore}</strong>
                </span>
                <span aria-hidden="true" className="text-white/30">
                  ·
                </span>
                <span>{displayGameOverDist}m</span>
                <span aria-hidden="true" className="text-white/30">
                  ·
                </span>
                <span>
                  {hud.closeCalls} {hud.closeCalls === 1 ? 'close call' : 'close calls'}
                </span>
              </div>

              {/* Run Rewards Summary */}
              {lastRewards && (
                <div className="mt-5 w-full py-2.5 px-3 border border-white/[0.1] bg-white/[0.03] flex items-center justify-center gap-4 font-mono-num text-xs">
                  <span className="text-[#00F5FF] font-bold">+{lastRewards.xpEarned} XP</span>
                  <span aria-hidden="true" className="text-white/25">
                    ·
                  </span>
                  <span className="text-[#FFD166] font-bold">+{lastRewards.creditsEarned} CR</span>
                  <span aria-hidden="true" className="text-white/25">
                    ·
                  </span>
                  <span className="text-white/80">Lvl {lastRewards.newLevel}</span>
                </div>
              )}

              <button
                type="button"
                onClick={handleStart}
                className="mt-7 w-full inline-flex items-center justify-center gap-2.5 px-8 py-4 bg-white text-[#050505] font-display font-bold text-lg tracking-[0.14em] uppercase whitespace-nowrap shrink-0 shadow-[0_0_32px_rgba(255,255,255,0.45)] hover:bg-[#00F5FF] active:scale-95 transition-[background-color,transform] duration-150 cursor-pointer"
              >
                <RotateCcw className="w-5 h-5" />
                Play Again
              </button>

              <div className="mt-4 flex items-center gap-5 text-[11px] font-display font-bold tracking-[0.1em] uppercase text-white/60">
                <button
                  type="button"
                  onClick={() => setHubTab('store')}
                  className="hover:text-white transition-colors cursor-pointer"
                >
                  Store
                </button>
                <button
                  type="button"
                  onClick={() => setHubTab('awards')}
                  className="hover:text-white transition-colors cursor-pointer"
                >
                  Awards
                </button>
                <button
                  type="button"
                  onClick={() => setHubTab('stats')}
                  className="hover:text-white transition-colors cursor-pointer"
                >
                  Stats
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Progression Hub Modal Overlay */}
        {hubTab && (
          <ProgressionHub
            initialTab={hubTab}
            progress={progress}
            onUpdateProgress={handleUpdateProgress}
            onClose={() => setHubTab(null)}
          />
        )}
      </div>
    </main>
  );
}
