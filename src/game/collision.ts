import type { CrusherObstacle, LaserObstacle, Obstacle, SpikeObstacle, WallObstacle } from './types';

/** Distance from point (px,py) to line segment (ax,ay)-(bx,by) */
export function pointToSegmentDist(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number
): number {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-6) return Math.hypot(px - ax, py - ay);
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

/** Distance from point (px,py) to axis-aligned box [left,right] x [top,bottom] (0 if inside) */
export function pointToAABBDist(
  px: number,
  py: number,
  left: number,
  top: number,
  right: number,
  bottom: number
): number {
  const cx = Math.max(left, Math.min(right, px));
  const cy = Math.max(top, Math.min(bottom, py));
  return Math.hypot(px - cx, py - cy);
}

/** Point-in-triangle test (using barycentric sign checks) */
function pointInTriangle(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number
): boolean {
  const d1 = (px - bx) * (ay - by) - (ax - bx) * (py - by);
  const d2 = (px - cx) * (by - cy) - (bx - cx) * (py - cy);
  const d3 = (px - ax) * (cy - ay) - (cx - ax) * (py - ay);
  const hasNeg = d1 < 0 || d2 < 0 || d3 < 0;
  const hasPos = d1 > 0 || d2 > 0 || d3 > 0;
  return !(hasNeg && hasPos);
}

function pointToTriangleDist(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number
): number {
  if (pointInTriangle(px, py, ax, ay, bx, by, cx, cy)) return 0;
  const d1 = pointToSegmentDist(px, py, ax, ay, bx, by);
  const d2 = pointToSegmentDist(px, py, bx, by, cx, cy);
  const d3 = pointToSegmentDist(px, py, cx, cy, ax, ay);
  return Math.min(d1, d2, d3);
}

/** Returns exact vertex triangles for a spike obstacle */
export function getSpikeTriangles(obs: SpikeObstacle): Array<[number, number, number, number, number, number]> {
  const tris: Array<[number, number, number, number, number, number]> = [];
  const totalW = obs.count * obs.toothWidth;

  if (obs.orientation === 'diamond') {
    const hw = obs.toothWidth * 0.5;
    const hh = obs.height * 0.5;
    tris.push([obs.x, obs.y - hh, obs.x + hw, obs.y, obs.x - hw, obs.y]);
    tris.push([obs.x, obs.y + hh, obs.x + hw, obs.y, obs.x - hw, obs.y]);
    return tris;
  }

  for (let i = 0; i < obs.count; i++) {
    if (obs.orientation === 'up') {
      const x0 = obs.x - totalW * 0.5 + i * obs.toothWidth;
      const x1 = x0 + obs.toothWidth;
      const xm = x0 + obs.toothWidth * 0.5;
      tris.push([x0, obs.y, x1, obs.y, xm, obs.y - obs.height]);
    } else if (obs.orientation === 'down') {
      const x0 = obs.x - totalW * 0.5 + i * obs.toothWidth;
      const x1 = x0 + obs.toothWidth;
      const xm = x0 + obs.toothWidth * 0.5;
      tris.push([x0, obs.y, x1, obs.y, xm, obs.y + obs.height]);
    } else if (obs.orientation === 'right') {
      const y0 = obs.y - totalW * 0.5 + i * obs.toothWidth;
      const y1 = y0 + obs.toothWidth;
      const ym = y0 + obs.toothWidth * 0.5;
      tris.push([obs.x, y0, obs.x, y1, obs.x + obs.height, ym]);
    } else if (obs.orientation === 'left') {
      const y0 = obs.y - totalW * 0.5 + i * obs.toothWidth;
      const y1 = y0 + obs.toothWidth;
      const ym = y0 + obs.toothWidth * 0.5;
      tris.push([obs.x, y0, obs.x, y1, obs.x - obs.height, ym]);
    }
  }
  return tris;
}

/**
 * Returns the exact signed pixel clearance between the player circle and an obstacle.
 * clearance <= 0  => collision
 * 0 < clearance <= 10 => CLOSE CALL! +50
 */
export function getObstacleClearance(
  px: number,
  py: number,
  pRadius: number,
  obs: Obstacle
): number {
  if (obs.kind === 'wall') {
    const w = obs as WallObstacle;
    const d = pointToAABBDist(px, py, w.x, w.y, w.x + w.width, w.y + w.height);
    return d - pRadius;
  }

  if (obs.kind === 'crusher') {
    const c = obs as CrusherObstacle;
    const d = pointToAABBDist(px, py, c.x - c.width * 0.5, c.y - c.height * 0.5, c.x + c.width * 0.5, c.y + c.height * 0.5);
    return d - pRadius;
  }

  if (obs.kind === 'laser') {
    const l = obs as LaserObstacle;
    const half = l.length * 0.5;
    const cos = Math.cos(l.angle);
    const sin = Math.sin(l.angle);
    const ax = l.x - cos * half;
    const ay = l.y - sin * half;
    const bx = l.x + cos * half;
    const by = l.y + sin * half;
    const beamDist = pointToSegmentDist(px, py, ax, ay, bx, by) - (pRadius + l.thickness * 0.5);
    const hubDist = Math.hypot(px - l.x, py - l.y) - (pRadius + 9.0);
    return Math.min(beamDist, hubDist);
  }

  if (obs.kind === 'spike') {
    const s = obs as SpikeObstacle;
    const tris = getSpikeTriangles(s);
    let minD = Infinity;
    for (const [ax, ay, bx, by, cx, cy] of tris) {
      const d = pointToTriangleDist(px, py, ax, ay, bx, by, cx, cy);
      if (d < minD) minD = d;
    }
    return minD - pRadius * 0.9;
  }

  return 9999;
}

/**
 * Closest point on the obstacle silhouette to a sonar origin — used to check
 * when an expanding cyan ring touches the obstacle and emit bounce sparks.
 */
export function getObstacleCenterDistance(px: number, py: number, obs: Obstacle): { dist: number; cx: number; cy: number } {
  if (obs.kind === 'wall') {
    const cx = obs.x + obs.width * 0.5;
    const cy = obs.y + obs.height * 0.5;
    const nearX = Math.max(obs.x, Math.min(obs.x + obs.width, px));
    const nearY = Math.max(obs.y, Math.min(obs.y + obs.height, py));
    return { dist: Math.hypot(nearX - px, nearY - py), cx, cy };
  }
  if (obs.kind === 'crusher') {
    const nearX = Math.max(obs.x - obs.width * 0.5, Math.min(obs.x + obs.width * 0.5, px));
    const nearY = Math.max(obs.y - obs.height * 0.5, Math.min(obs.y + obs.height * 0.5, py));
    return { dist: Math.hypot(nearX - px, nearY - py), cx: nearX, cy: nearY };
  }
  if (obs.kind === 'laser') {
    const half = obs.length * 0.5;
    const cos = Math.cos(obs.angle);
    const sin = Math.sin(obs.angle);
    const ax = obs.x - cos * half;
    const ay = obs.y - sin * half;
    const bx = obs.x + cos * half;
    const by = obs.y + sin * half;
    const dx = bx - ax;
    const dy = by - ay;
    const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)));
    const nx = ax + t * dx;
    const ny = ay + t * dy;
    return { dist: Math.hypot(nx - px, ny - py), cx: nx, cy: ny };
  }
  return { dist: Math.hypot(obs.x - px, obs.y - py), cx: obs.x, cy: obs.y };
}
