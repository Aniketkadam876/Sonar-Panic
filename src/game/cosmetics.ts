export type SkinId = 'blue_phantom' | 'crimson_ghost' | 'golden_echo' | 'void_walker' | 'shadow_core';
export type SonarColorId = 'cyan' | 'emerald' | 'solar' | 'crimson';
export type TrailStyleId = 'ribbon' | 'spark' | 'void' | 'prism';

export interface PlayerSkinDef {
  id: SkinId;
  name: string;
  coreColor: string;
  glowColor: string;
  ringColor: string;
  creditCost: number | null; // null = unlock-condition only
  unlockHint: string;
  defaultUnlocked?: boolean;
}

export interface SonarColorDef {
  id: SonarColorId;
  name: string;
  color: string;
  creditCost: number;
  unlockHint: string;
  defaultUnlocked?: boolean;
}

export interface TrailStyleDef {
  id: TrailStyleId;
  name: string;
  primaryColor: string;
  secondaryColor: string;
  creditCost: number;
  unlockHint: string;
  defaultUnlocked?: boolean;
}

export const PLAYER_SKINS: PlayerSkinDef[] = [
  {
    id: 'blue_phantom',
    name: 'Blue Phantom',
    coreColor: '#FFFFFF',
    glowColor: '#00F5FF',
    ringColor: 'rgba(0,245,255,0.72)',
    creditCost: 0,
    unlockHint: 'Default',
    defaultUnlocked: true,
  },
  {
    id: 'crimson_ghost',
    name: 'Crimson Ghost',
    coreColor: '#FFE5EB',
    glowColor: '#FF2E63',
    ringColor: 'rgba(255,46,99,0.78)',
    creditCost: 500,
    unlockHint: 'Reach 5,000m or Level 5',
  },
  {
    id: 'golden_echo',
    name: 'Golden Echo',
    coreColor: '#FFF8DC',
    glowColor: '#FFD166',
    ringColor: 'rgba(255,209,102,0.8)',
    creditCost: 1500,
    unlockHint: 'Score 10,000 or 1,500 credits',
  },
  {
    id: 'void_walker',
    name: 'Void Walker',
    coreColor: '#E9D5FF',
    glowColor: '#A855F7',
    ringColor: 'rgba(168,85,247,0.78)',
    creditCost: null,
    unlockHint: 'Survive 5 hunter chases',
  },
  {
    id: 'shadow_core',
    name: 'Shadow Core',
    coreColor: '#D4F5EF',
    glowColor: '#38F5C8',
    ringColor: 'rgba(56,245,200,0.82)',
    creditCost: 1200,
    unlockHint: 'Complete 10 dailies or 1,200 credits',
  },
];

export const SONAR_COLORS: SonarColorDef[] = [
  {
    id: 'cyan',
    name: 'Arc Cyan',
    color: '#00F5FF',
    creditCost: 0,
    unlockHint: 'Default',
    defaultUnlocked: true,
  },
  {
    id: 'emerald',
    name: 'Abyss Mint',
    color: '#38F5C8',
    creditCost: 300,
    unlockHint: 'Level 2 or 300 credits',
  },
  {
    id: 'solar',
    name: 'Solar Gold',
    color: '#FFD166',
    creditCost: 500,
    unlockHint: '500 credits',
  },
  {
    id: 'crimson',
    name: 'Pulse Red',
    color: '#FF3864',
    creditCost: 650,
    unlockHint: '650 credits',
  },
];

export const TRAIL_STYLES: TrailStyleDef[] = [
  {
    id: 'ribbon',
    name: 'Neon Ribbon',
    primaryColor: '#00F5FF',
    secondaryColor: '#FFFFFF',
    creditCost: 0,
    unlockHint: 'Default',
    defaultUnlocked: true,
  },
  {
    id: 'spark',
    name: 'Spark Stream',
    primaryColor: '#38F5C8',
    secondaryColor: '#E0FFF7',
    creditCost: 400,
    unlockHint: 'Level 3 or 400 credits',
  },
  {
    id: 'void',
    name: 'Void Trail',
    primaryColor: '#A855F7',
    secondaryColor: '#F3E8FF',
    creditCost: 750,
    unlockHint: '750 credits',
  },
  {
    id: 'prism',
    name: 'Gold Comet',
    primaryColor: '#FFD166',
    secondaryColor: '#FFFFFF',
    creditCost: 900,
    unlockHint: '900 credits',
  },
];

export function getSkinDef(id: SkinId): PlayerSkinDef {
  return PLAYER_SKINS.find((s) => s.id === id) ?? PLAYER_SKINS[0];
}

export function getSonarColorDef(id: SonarColorId): SonarColorDef {
  return SONAR_COLORS.find((c) => c.id === id) ?? SONAR_COLORS[0];
}

export function getTrailStyleDef(id: TrailStyleId): TrailStyleDef {
  return TRAIL_STYLES.find((t) => t.id === id) ?? TRAIL_STYLES[0];
}
