export type LngLat = [number, number];

const R = 6371008.8;
const toRad = (d: number) => (d * Math.PI) / 180;
const toDeg = (r: number) => (r * 180) / Math.PI;

export function haversine(a: LngLat, b: LngLat): number {
  const dLat = toRad(b[1] - a[1]);
  const dLng = toRad(b[0] - a[0]);
  const s =
    Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a[1])) * Math.cos(toRad(b[1])) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
}

/** Initial bearing a->b in degrees, 0..360 (0 = north, clockwise). */
export function bearing(a: LngLat, b: LngLat): number {
  const p1 = toRad(a[1]);
  const p2 = toRad(b[1]);
  const dl = toRad(b[0] - a[0]);
  const y = Math.sin(dl) * Math.cos(p2);
  const x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl);
  return (toDeg(Math.atan2(y, x)) + 360) % 360;
}

export function destination(p: LngLat, brg: number, dist: number): LngLat {
  const d = dist / R;
  const t = toRad(brg);
  const p1 = toRad(p[1]);
  const l1 = toRad(p[0]);
  const p2 = Math.asin(Math.sin(p1) * Math.cos(d) + Math.cos(p1) * Math.sin(d) * Math.cos(t));
  const l2 =
    l1 + Math.atan2(Math.sin(t) * Math.sin(d) * Math.cos(p1), Math.cos(d) - Math.sin(p1) * Math.sin(p2));
  return [toDeg(l2), toDeg(p2)];
}

/** Signed smallest angle from bearing `from` to bearing `to`. Positive = clockwise (right turn). */
export function angleDelta(from: number, to: number): number {
  return ((((to - from) % 360) + 540) % 360) - 180;
}

export function cumulative(pts: LngLat[]): number[] {
  const c = [0];
  for (let i = 1; i < pts.length; i++) c.push(c[i - 1] + haversine(pts[i - 1], pts[i]));
  return c;
}

/** Point at distance `dist` along the polyline (clamped to its ends). */
export function pointAt(pts: LngLat[], cum: number[], dist: number): LngLat {
  if (dist <= 0) return pts[0];
  const total = cum[cum.length - 1];
  if (dist >= total) return pts[pts.length - 1];
  let lo = 0;
  let hi = cum.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (cum[mid] <= dist) lo = mid;
    else hi = mid;
  }
  const seg = cum[hi] - cum[lo] || 1;
  const t = (dist - cum[lo]) / seg;
  return [pts[lo][0] + (pts[hi][0] - pts[lo][0]) * t, pts[lo][1] + (pts[hi][1] - pts[lo][1]) * t];
}

export interface SegProjection {
  seg: number;
  along: number; // metres from start of the polyline
  offset: number; // perpendicular distance in metres
  point: LngLat;
}

/** Project p onto segment i (pts[i]..pts[i+1]) using a local equirectangular frame. */
export function projectOnSegment(pts: LngLat[], cum: number[], i: number, p: LngLat): SegProjection {
  const a = pts[i];
  const b = pts[i + 1];
  const kx = 111320 * Math.cos(toRad(a[1]));
  const ky = 110574;
  const bx = (b[0] - a[0]) * kx;
  const by = (b[1] - a[1]) * ky;
  const px = (p[0] - a[0]) * kx;
  const py = (p[1] - a[1]) * ky;
  const len2 = bx * bx + by * by;
  let t = len2 === 0 ? 0 : (px * bx + py * by) / len2;
  t = Math.max(0, Math.min(1, t));
  const cx = bx * t;
  const cy = by * t;
  const segLen = cum[i + 1] - cum[i];
  return {
    seg: i,
    along: cum[i] + segLen * t,
    offset: Math.hypot(px - cx, py - cy),
    point: [a[0] + cx / kx, a[1] + cy / ky],
  };
}

export function projectToPolyline(
  pts: LngLat[],
  cum: number[],
  p: LngLat,
  from = 0,
  to = pts.length - 2,
): SegProjection {
  let best: SegProjection | null = null;
  for (let i = Math.max(0, from); i <= Math.min(to, pts.length - 2); i++) {
    const pr = projectOnSegment(pts, cum, i, p);
    if (!best || pr.offset < best.offset) best = pr;
  }
  return best ?? { seg: 0, along: 0, offset: Infinity, point: pts[0] };
}

/** Sub-polyline between two distances along the line. */
export function slice(pts: LngLat[], cum: number[], from: number, to: number): LngLat[] {
  const total = cum[cum.length - 1];
  from = Math.max(0, from);
  to = Math.min(total, to);
  const out: LngLat[] = [pointAt(pts, cum, from)];
  for (let i = 0; i < pts.length; i++) if (cum[i] > from && cum[i] < to) out.push(pts[i]);
  out.push(pointAt(pts, cum, to));
  return out;
}

/** Build a polyline from a start point and (bearing, distance) legs. Handy for fixtures. */
export function buildPath(start: LngLat, legs: Array<[number, number]>, stepM = 10): LngLat[] {
  const pts: LngLat[] = [start];
  let cur = start;
  for (const [brg, dist] of legs) {
    const n = Math.max(1, Math.round(dist / stepM));
    for (let i = 1; i <= n; i++) pts.push(destination(cur, brg, (dist * i) / n));
    cur = pts[pts.length - 1];
  }
  return pts;
}
