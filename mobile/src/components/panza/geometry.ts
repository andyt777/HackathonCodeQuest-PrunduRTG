/**
 * Geometry of the team web. The centre is the most secret: rings go Secret → Confidențial → Nesecret
 * outwards, and every person sits on the ring of their clearance. All coordinates are in "web space":
 * a square of side `size`, centre at (size/2, size/2).
 */
import type { Classification, WebNode } from '@/api/types';

export const RING_ORDER: Classification[] = ['secret', 'confidential', 'nesecret'];
/** Ring radius as a fraction of the web radius. */
export const RING_FRACTION: Record<Classification, number> = { secret: 0.3, confidential: 0.6, nesecret: 0.88 };
export const RING_LABEL: Record<Classification, string> = {
  secret: 'Secret',
  confidential: 'Confidențial',
  nesecret: 'Nesecret',
};
const SPOKES = 12;
/** Decorative silk rings between the clearance rings. */
const SILK = [0.15, 0.45, 0.74, 1];

export type Point = { x: number; y: number };
export type Placed = Point & { angle: number; ring: Classification };

const polar = (c: number, r: number, a: number): Point => ({ x: c + r * Math.cos(a), y: c + r * Math.sin(a) });

/** Spread each ring's members evenly; rings are rotated against each other so nodes don't line up. */
export function placeNodes(nodes: WebNode[], size: number): Map<string, Placed> {
  const c = size / 2;
  const R = size / 2;
  const out = new Map<string, Placed>();
  RING_ORDER.forEach((ring, ri) => {
    const members = nodes.filter((n) => n.user.clearance === ring);
    // Half a step off the top, so no node covers the ring's label.
    const offset = -Math.PI / 2 + Math.PI / Math.max(members.length, 1) + ri * 0.2;
    members.forEach((n, i) => {
      const angle = offset + (i * 2 * Math.PI) / Math.max(members.length, 1);
      out.set(n.user.id, { ...polar(c, R * RING_FRACTION[ring], angle), angle, ring });
    });
  });
  return out;
}

/** One ring of silk: arcs between spokes that sag a little towards the centre, like a real web. */
function silkRing(c: number, r: number): string {
  let d = '';
  for (let k = 0; k <= SPOKES; k++) {
    const a = (k * 2 * Math.PI) / SPOKES;
    const p = polar(c, r, a);
    if (k === 0) {
      d += `M${p.x.toFixed(1)} ${p.y.toFixed(1)}`;
    } else {
      const mid = polar(c, r * 0.93, a - Math.PI / SPOKES);
      d += ` Q${mid.x.toFixed(1)} ${mid.y.toFixed(1)} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`;
    }
  }
  return d;
}

/** The static web: spokes + silk rings (thin) + the three clearance rings (bolder). */
export function webPaths(size: number) {
  const c = size / 2;
  const R = size / 2;
  const spokes = Array.from({ length: SPOKES }, (_, k) => {
    const p = polar(c, R, (k * 2 * Math.PI) / SPOKES);
    return `M${c} ${c} L${p.x.toFixed(1)} ${p.y.toFixed(1)}`;
  }).join(' ');
  return {
    spokes,
    silk: SILK.map((f) => silkRing(c, R * f)).join(' '),
    rings: RING_ORDER.map((ring) => ({ ring, d: silkRing(c, R * RING_FRACTION[ring]), r: R * RING_FRACTION[ring] })),
  };
}

/** Annulus (inner/outer radius) covering a clearance ring: used to fog rings below a task's level. */
export function ringBand(ring: Classification, size: number) {
  const R = size / 2;
  const i = RING_ORDER.indexOf(ring);
  const inner = i === 0 ? 0 : ((RING_FRACTION[RING_ORDER[i - 1]] + RING_FRACTION[ring]) / 2) * R;
  const outer = i === RING_ORDER.length - 1 ? R * 1.04 : ((RING_FRACTION[ring] + RING_FRACTION[RING_ORDER[i + 1]]) / 2) * R;
  return { inner, outer };
}

/** A thread between two people: a quadratic curve that sags towards the centre of the web. */
export function threadPath(a: Point, b: Point, size: number, sag = 0.22) {
  const c = size / 2;
  const mx = (a.x + b.x) / 2;
  const my = (a.y + b.y) / 2;
  const cx = mx + (c - mx) * sag;
  const cy = my + (c - my) * sag;
  return { d: `M${a.x.toFixed(1)} ${a.y.toFixed(1)} Q${cx.toFixed(1)} ${cy.toFixed(1)} ${b.x.toFixed(1)} ${b.y.toFixed(1)}`, ctrl: { x: cx, y: cy } };
}

/** Point at t ∈ [0,1] on the quadratic thread (worklet: the spider walks along it). */
export function onThread(a: Point, ctrl: Point, b: Point, t: number): Point {
  'worklet';
  const u = 1 - t;
  return { x: u * u * a.x + 2 * u * t * ctrl.x + t * t * b.x, y: u * u * a.y + 2 * u * t * ctrl.y + t * t * b.y };
}
