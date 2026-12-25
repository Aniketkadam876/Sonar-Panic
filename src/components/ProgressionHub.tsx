import { useState } from 'react';
import { Award, Check, Lock, Trophy, X } from 'lucide-react';
import {
  PLAYER_SKINS,
  SONAR_COLORS,
  TRAIL_STYLES,
  type SkinId,
  type SonarColorId,
  type TrailStyleId,
} from '../game/cosmetics';
import {
  ACHIEVEMENTS,
  computeLevelInfo,
  purchaseSkin,
  purchaseSonarColor,
  purchaseTrail,
  type PlayerProgress,
} from '../game/progression';

export type HubTab = 'store' | 'awards' | 'stats' | 'ranks';

interface ProgressionHubProps {
  initialTab: HubTab;
  progress: PlayerProgress;
  onUpdateProgress: (next: PlayerProgress) => void;
  onClose: () => void;
}

function formatDuration(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}m ${rem}s`;
}

export function ProgressionHub({ initialTab, progress, onUpdateProgress, onClose }: ProgressionHubProps) {
  const [tab, setTab] = useState<HubTab>(initialTab);
  const levelInfo = computeLevelInfo(progress.xp);
  const xpPct = Math.min(100, Math.round((levelInfo.xpIntoLevel / levelInfo.xpForNextLevel) * 100));
  const avgSec = progress.totalRuns > 0 ? progress.totalPlaytimeSec / progress.totalRuns : 0;

  const handleSkin = (id: SkinId, cost: number | null) => {
    const unlocked = progress.unlockedSkins.includes(id);
    if (!unlocked && cost === null) return;
    const next = purchaseSkin(progress, id, cost ?? 0);
    if (next) onUpdateProgress(next);
  };

  const handleSonarColor = (id: SonarColorId, cost: number) => {
    const next = purchaseSonarColor(progress, id, cost);
    if (next) onUpdateProgress(next);
  };

  const handleTrail = (id: TrailStyleId, cost: number) => {
    const next = purchaseTrail(progress, id, cost);
    if (next) onUpdateProgress(next);
  };

  return (
    <div
      className="absolute inset-0 z-40 flex flex-col bg-[#050508]/95 backdrop-blur-md text-white"
      role="dialog"
      aria-modal="true"
      aria-label="Player progression hub"
    >
      {/* Header */}
      <div className="flex items-center justify-between px-4 pt-4 pb-3 border-b border-white/[0.08]">
        <div className="min-w-0">
          <div className="flex items-center gap-2 font-mono-num text-[11px] text-[#00F5FF] tracking-[0.14em] font-bold">
            <span>LVL {levelInfo.level}</span>
            <span aria-hidden="true" className="text-white/25">
              ·
            </span>
            <span className="text-white/90 truncate">{levelInfo.title}</span>
          </div>
          <div className="mt-1 flex items-center gap-2 text-[10px] font-mono-num text-white/55">
            <span>
              {levelInfo.xpIntoLevel}/{levelInfo.xpForNextLevel} XP
            </span>
            <span aria-hidden="true" className="text-white/25">
              ·
            </span>
            <span className="text-[#FFD166] font-bold">{progress.echoCredits} Credits</span>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close hub"
          className="w-9 h-9 flex items-center justify-center text-white/70 hover:text-white active:scale-95 transition-transform cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00F5FF]"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      {/* XP bar */}
      <div className="h-[3px] w-full bg-white/[0.08]">
        <div
          className="h-full bg-[#00F5FF] origin-left transition-transform duration-300"
          style={{ transform: `scaleX(${Math.max(0.01, xpPct / 100)})` }}
        />
      </div>

      {/* Segmented tabs */}
      <div className="grid grid-cols-4 gap-1 p-2 border-b border-white/[0.08] bg-white/[0.02]">
        {(['store', 'awards', 'stats', 'ranks'] as HubTab[]).map((t) => {
          const active = tab === t;
          return (
            <button
              key={t}
              type="button"
              onClick={() => setTab(t)}
              className={`py-2 text-[11px] font-display font-bold tracking-[0.12em] uppercase whitespace-nowrap shrink-0 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#00F5FF] ${
                active ? 'bg-[#00F5FF] text-[#050505]' : 'text-white/60 hover:text-white'
              }`}
            >
              {t}
            </button>
          );
        })}
      </div>

      {/* Scrollable tab body */}
      <div className="flex-1 overflow-y-auto px-4 py-4 space-y-5">
        {tab === 'store' && (
          <>
            <section>
              <h3 className="font-mono-num text-[10px] tracking-[0.18em] text-white/50 uppercase mb-2.5">
                Player Skins
              </h3>
              <div className="space-y-2">
                {PLAYER_SKINS.map((skin) => {
                  const unlocked = progress.unlockedSkins.includes(skin.id);
                  const equipped = progress.equippedSkin === skin.id;
                  const canAfford = skin.creditCost !== null && progress.echoCredits >= skin.creditCost;
                  return (
                    <div
                      key={skin.id}
                      className="flex items-center justify-between py-2.5 px-3 border border-white/[0.08] bg-white/[0.02]"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <span
                          className="w-5 h-5 rounded-full shrink-0 border-2"
                          style={{
                            backgroundColor: skin.coreColor,
                            borderColor: skin.glowColor,
                            boxShadow: `0 0 12px ${skin.glowColor}`,
                          }}
                          aria-hidden="true"
                        />
                        <div className="min-w-0">
                          <div className="font-display font-bold text-sm text-white truncate">{skin.name}</div>
                          <div className="font-mono-num text-[10px] text-white/50 truncate">
                            {unlocked ? 'Unlocked' : skin.unlockHint}
                          </div>
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={!unlocked && !canAfford}
                        onClick={() => handleSkin(skin.id, skin.creditCost)}
                        className={`px-3 py-1.5 text-[10px] font-mono-num font-bold tracking-wider uppercase whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed ${
                          equipped
                            ? 'bg-white text-[#050505]'
                            : unlocked
                              ? 'border border-[#00F5FF]/60 text-[#00F5FF] hover:bg-[#00F5FF]/15'
                              : canAfford
                                ? 'bg-[#FFD166] text-[#050505] hover:bg-white'
                                : 'border border-white/15 text-white/50'
                        }`}
                      >
                        {equipped ? 'Equipped' : unlocked ? 'Equip' : skin.creditCost === null ? 'Locked' : `${skin.creditCost} CR`}
                      </button>
                    </div>
                  );
                })}
              </div>
            </section>

            <section>
              <h3 className="font-mono-num text-[10px] tracking-[0.18em] text-white/50 uppercase mb-2.5">
                Sonar Color
              </h3>
              <div className="grid grid-cols-2 gap-2">
                {SONAR_COLORS.map((sc) => {
                  const unlocked = progress.unlockedSonarColors.includes(sc.id);
                  const equipped = progress.equippedSonarColor === sc.id;
                  const canAfford = progress.echoCredits >= sc.creditCost;
                  return (
                    <button
                      key={sc.id}
                      type="button"
                      disabled={!unlocked && !canAfford}
                      onClick={() => handleSonarColor(sc.id, sc.creditCost)}
                      className={`p-2.5 border text-left transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                        equipped ? 'border-white bg-white/[0.08]' : 'border-white/[0.08] bg-white/[0.02] hover:border-white/25'
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <span
                          className="w-3.5 h-3.5 rounded-full"
                          style={{ backgroundColor: sc.color, boxShadow: `0 0 10px ${sc.color}` }}
                          aria-hidden="true"
                        />
                        <span className="font-mono-num text-[10px] text-white/70">
                          {equipped ? 'ON' : unlocked ? 'USE' : `${sc.creditCost}`}
                        </span>
                      </div>
                      <div className="mt-2 font-display font-bold text-xs text-white truncate">{sc.name}</div>
                    </button>
                  );
                })}
              </div>
            </section>

            <section>
              <h3 className="font-mono-num text-[10px] tracking-[0.18em] text-white/50 uppercase mb-2.5">
                Trail Styles
              </h3>
              <div className="grid grid-cols-2 gap-2">
                {TRAIL_STYLES.map((tr) => {
                  const unlocked = progress.unlockedTrails.includes(tr.id);
                  const equipped = progress.equippedTrail === tr.id;
                  const canAfford = progress.echoCredits >= tr.creditCost;
                  return (
                    <button
                      key={tr.id}
                      type="button"
                      disabled={!unlocked && !canAfford}
                      onClick={() => handleTrail(tr.id, tr.creditCost)}
                      className={`p-2.5 border text-left transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                        equipped ? 'border-white bg-white/[0.08]' : 'border-white/[0.08] bg-white/[0.02] hover:border-white/25'
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <span
                          className="h-1.5 w-8 rounded-full"
                          style={{
                            background: `linear-gradient(90deg, ${tr.primaryColor}, ${tr.secondaryColor})`,
                          }}
                          aria-hidden="true"
                        />
                        <span className="font-mono-num text-[10px] text-white/70">
                          {equipped ? 'ON' : unlocked ? 'USE' : `${tr.creditCost}`}
                        </span>
                      </div>
                      <div className="mt-2 font-display font-bold text-xs text-white truncate">{tr.name}</div>
                    </button>
                  );
                })}
              </div>
            </section>
          </>
        )}

        {tab === 'awards' && (
          <div className="space-y-2">
            <div className="font-mono-num text-[10px] text-white/50 tracking-[0.14em] uppercase mb-2">
              {progress.unlockedAchievements.length}/{ACHIEVEMENTS.length} Unlocked
            </div>
            {ACHIEVEMENTS.map((ach) => {
              const done = progress.unlockedAchievements.includes(ach.id);
              return (
                <div
                  key={ach.id}
                  className={`flex items-start gap-3 p-3 border ${
                    done ? 'border-[#00F5FF]/40 bg-[#00F5FF]/[0.05]' : 'border-white/[0.08] bg-white/[0.02] opacity-75'
                  }`}
                >
                  <div className="mt-0.5 shrink-0">
                    {done ? (
                      <Check className="w-4 h-4 text-[#00F5FF]" aria-hidden="true" />
                    ) : (
                      <Lock className="w-4 h-4 text-white/35" aria-hidden="true" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-display font-bold text-sm text-white truncate">{ach.title}</span>
                      <span className="font-mono-num text-[10px] text-[#FFD166] shrink-0">
                        +{ach.xpReward} XP
                      </span>
                    </div>
                    <p className="font-mono-num text-[11px] text-white/55 mt-0.5">{ach.description}</p>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {tab === 'stats' && (
          <>
            <div className="grid grid-cols-2 gap-x-4 gap-y-4 border-b border-white/[0.08] pb-4">
              <div>
                <div className="font-mono-num text-[10px] text-white/45 uppercase">Best Score</div>
                <div className="font-mono-num text-2xl font-extrabold text-white mt-0.5">{progress.bestScore}</div>
              </div>
              <div>
                <div className="font-mono-num text-[10px] text-white/45 uppercase">Best Distance</div>
                <div className="font-mono-num text-2xl font-extrabold text-[#00F5FF] mt-0.5">{progress.bestDistance}m</div>
              </div>
              <div>
                <div className="font-mono-num text-[10px] text-white/45 uppercase">Total Runs</div>
                <div className="font-mono-num text-lg font-bold text-white">{progress.totalRuns}</div>
              </div>
              <div>
                <div className="font-mono-num text-[10px] text-white/45 uppercase">Close Calls</div>
                <div className="font-mono-num text-lg font-bold text-white">{progress.totalCloseCalls}</div>
              </div>
              <div>
                <div className="font-mono-num text-[10px] text-white/45 uppercase">Hunters Evaded</div>
                <div className="font-mono-num text-lg font-bold text-white">{progress.totalHuntersSurvived}</div>
              </div>
              <div>
                <div className="font-mono-num text-[10px] text-white/45 uppercase">Sonar Pulses</div>
                <div className="font-mono-num text-lg font-bold text-white">{progress.totalSonarPulses}</div>
              </div>
              <div>
                <div className="font-mono-num text-[10px] text-white/45 uppercase">Total Playtime</div>
                <div className="font-mono-num text-base font-bold text-white/90">{formatDuration(progress.totalPlaytimeSec)}</div>
              </div>
              <div>
                <div className="font-mono-num text-[10px] text-white/45 uppercase">Avg Survival</div>
                <div className="font-mono-num text-base font-bold text-white/90">{formatDuration(avgSec)}</div>
              </div>
            </div>

            <section>
              <h3 className="font-mono-num text-[10px] tracking-[0.18em] text-white/50 uppercase mb-2">
                Recent Runs
              </h3>
              {progress.recentRuns.length === 0 ? (
                <p className="font-mono-num text-xs text-white/45 py-4 text-center">
                  No completed runs yet. Play your first run to start tracking history.
                </p>
              ) : (
                <div className="divide-y divide-white/[0.06]">
                  {progress.recentRuns.map((run) => (
                    <div key={run.id} className="py-2 flex items-center justify-between text-xs font-mono-num">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className={run.mode === 'hardcore' ? 'text-[#FF2E63] font-bold' : 'text-[#00F5FF]'}>
                          {run.mode === 'hardcore' ? 'HC' : 'CL'}
                        </span>
                        <span className="text-white font-bold">{run.score}</span>
                        <span className="text-white/45">
                          {run.distance}m · {formatDuration(run.durationSec)}
                        </span>
                      </div>
                      <span className="text-white/50 shrink-0">S{run.stage}</span>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </>
        )}

        {tab === 'ranks' && (
          <div className="space-y-4">
            <div className="p-4 border border-white/[0.08] bg-white/[0.02] space-y-3">
              <div className="flex items-center gap-2 text-white font-display font-bold text-sm tracking-wide">
                <Trophy className="w-4 h-4 text-[#FFD166]" aria-hidden="true" />
                Personal Mode Records
              </div>
              <div className="flex items-center justify-between text-sm font-mono-num border-b border-white/[0.06] pb-2">
                <span className="text-white/70">Classic Survival</span>
                <span className="text-[#00F5FF] font-bold">{progress.bestScoreClassic}</span>
              </div>
              <div className="flex items-center justify-between text-sm font-mono-num">
                <span className="text-white/70">Hardcore Mode (2x)</span>
                <span className="text-[#FF2E63] font-bold">{progress.bestScoreHardcore}</span>
              </div>
            </div>

            {progress.recentRuns.length > 0 && (
              <div>
                <h3 className="font-mono-num text-[10px] tracking-[0.18em] text-white/50 uppercase mb-2">
                  Top Device Runs
                </h3>
                <div className="divide-y divide-white/[0.06]">
                  {[...progress.recentRuns]
                    .sort((a, b) => b.score - a.score)
                    .slice(0, 5)
                    .map((run, idx) => (
                      <div key={run.id} className="py-2 flex items-center justify-between text-xs font-mono-num">
                        <div className="flex items-center gap-2.5">
                          <span className={idx === 0 ? 'text-[#FFD166] font-bold w-4' : 'text-white/45 w-4'}>
                            #{idx + 1}
                          </span>
                          <span className="text-white font-bold">{run.score}</span>
                          <span className="text-white/45">
                            {run.mode === 'hardcore' ? 'Hardcore' : 'Classic'} · {run.distance}m
                          </span>
                        </div>
                        <span className="text-white/55">{run.closeCalls} CC</span>
                      </div>
                    ))}
                </div>
              </div>
            )}

            <div className="p-3 border border-white/[0.06] text-[11px] font-mono-num text-white/50 leading-relaxed flex gap-2">
              <Award className="w-4 h-4 shrink-0 text-white/40 mt-0.5" aria-hidden="true" />
              <span>
                Scores are tracked locally on this device so you can play immediately without an account.
              </span>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
