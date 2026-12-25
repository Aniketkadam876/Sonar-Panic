export type PooledParticleKind = 'spark' | 'shard' | 'ring' | 'dust' | 'ember';

export interface PooledParticle {
  active: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  life: number;
  maxLife: number;
  color: string;
  glow: boolean;
  drag: number;
  kind: PooledParticleKind;
  angle: number;
  vAngle: number;
  /** Optional growth rate (e.g. for ring shockwaves) */
  growRate: number;
}

export interface SpawnParticleOpts {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  maxLife: number;
  color: string;
  glow?: boolean;
  drag?: number;
  kind?: PooledParticleKind;
  angle?: number;
  vAngle?: number;
  growRate?: number;
}

/**
 * Fixed-capacity pre-allocated particle pool to eliminate per-frame heap
 * allocations and keep frame pacing locked at 60 FPS on mobile and desktop.
 */
export class ParticlePool {
  public readonly items: PooledParticle[];
  private cursor = 0;

  constructor(public readonly capacity = 320) {
    this.items = new Array<PooledParticle>(capacity);
    for (let i = 0; i < capacity; i++) {
      this.items[i] = {
        active: false,
        x: 0,
        y: 0,
        vx: 0,
        vy: 0,
        size: 2,
        life: 0,
        maxLife: 1,
        color: '#FFFFFF',
        glow: false,
        drag: 1,
        kind: 'spark',
        angle: 0,
        vAngle: 0,
        growRate: 0,
      };
    }
  }

  public clear(): void {
    for (let i = 0; i < this.capacity; i++) {
      this.items[i].active = false;
    }
    this.cursor = 0;
  }

  public spawn(opts: SpawnParticleOpts): void {
    const cap = this.capacity;
    let slot: PooledParticle | null = null;

    // Prefer next free slot via ring cursor (O(1) amortized)
    for (let i = 0; i < cap; i++) {
      const idx = (this.cursor + i) % cap;
      if (!this.items[idx].active) {
        slot = this.items[idx];
        this.cursor = (idx + 1) % cap;
        break;
      }
    }

    // Overwrite oldest slot if pool is saturated
    if (!slot) {
      slot = this.items[this.cursor];
      this.cursor = (this.cursor + 1) % cap;
    }

    slot.active = true;
    slot.x = opts.x;
    slot.y = opts.y;
    slot.vx = opts.vx;
    slot.vy = opts.vy;
    slot.size = opts.size;
    slot.life = 0;
    slot.maxLife = opts.maxLife;
    slot.color = opts.color;
    slot.glow = opts.glow ?? false;
    slot.drag = opts.drag ?? 1;
    slot.kind = opts.kind ?? 'spark';
    slot.angle = opts.angle ?? 0;
    slot.vAngle = opts.vAngle ?? 0;
    slot.growRate = opts.growRate ?? 0;
  }

  public update(dt: number): void {
    const items = this.items;
    const dampBase = dt * 60;
    for (let i = 0; i < items.length; i++) {
      const p = items[i];
      if (!p.active) continue;
      p.life += dt;
      if (p.life >= p.maxLife) {
        p.active = false;
        continue;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      if (p.drag !== 1) {
        const d = Math.pow(p.drag, dampBase);
        p.vx *= d;
        p.vy *= d;
      }
      if (p.vAngle !== 0) {
        p.angle += p.vAngle * dt;
      }
      if (p.growRate !== 0) {
        p.size += p.growRate * dt;
      }
    }
  }

  public activeCount(): number {
    let n = 0;
    for (let i = 0; i < this.items.length; i++) {
      if (this.items[i].active) n++;
    }
    return n;
  }
}
