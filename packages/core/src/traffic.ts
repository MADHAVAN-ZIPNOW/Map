import { angleDelta } from './geo';
import type { RoadKind } from './decision';

/** Direction along the OSM way's node order. Traffic is stored per way segment AND per direction, never merged. */
export type Dir = 'fwd' | 'bwd';

export const STALE_MS = 10 * 60 * 1000; // older than this = "no live data"

export type Congestion = 'free' | 'moderate' | 'heavy' | 'standstill' | 'nodata';

/**
 * Colour-blind-safe scale (blue -> yellow -> vermilion -> dark purple, grey for no data).
 * Colour is never the only cue: each class also has a line pattern and a word.
 */
export const CONGESTION_STYLE: Record<Congestion, { color: string; darkColor: string; dash: number[] | null; word: string }> = {
  free: { color: '#0072B2', darkColor: '#56B4E9', dash: null, word: 'Free flow' },
  moderate: { color: '#E69F00', darkColor: '#F0C040', dash: null, word: 'Moderate' },
  heavy: { color: '#D55E00', darkColor: '#FF7F32', dash: [4, 1.5], word: 'Heavy' },
  standstill: { color: '#4B0F6B', darkColor: '#B07CD8', dash: [1.2, 1.2], word: 'Standstill' },
  nodata: { color: '#9AA0A6', darkColor: '#6B7075', dash: null, word: 'No live data' },
};

export function edgeKey(wayId: number, seg: number, dir: Dir): string {
  return `${wayId}:${seg}:${dir}`;
}

/** Which way-direction a vehicle is travelling, from the way's bearing at the match point and the vehicle heading. */
export function directionFromHeading(wayBearing: number, vehicleHeading: number): Dir {
  return Math.abs(angleDelta(wayBearing, vehicleHeading)) <= 90 ? 'fwd' : 'bwd';
}

export function congestionClass(speedKph: number, freeFlowKph: number): Congestion {
  const r = speedKph / Math.max(freeFlowKph, 5);
  if (r >= 0.75) return 'free';
  if (r >= 0.5) return 'moderate';
  if (r >= 0.25) return 'heavy';
  return 'standstill';
}

export type Source = 'probe' | 'provider';
export interface Observation {
  speedKph: number;
  t: number; // ms epoch
  source: Source;
  n: number; // probes behind the value
}

export interface LiveSpeed {
  speedKph: number;
  ageMs: number;
  source: Source;
  n: number;
}

export interface SegmentStatus {
  key: string;
  congestion: Congestion;
  live?: LiveSpeed;
  stale: boolean;
  label: string; // "24 km/h" | "no live data"
}

/**
 * Live speed per (way, segment, direction). Probes are folded in with a recency-weighted average so one
 * slow outlier does not dominate. A third-party provider value overrides probes only when it is fresher.
 * Anything older than STALE_MS is reported as "no live data" - the store never substitutes history silently.
 */
export class TrafficStore {
  private live = new Map<string, Observation>();
  constructor(private now: () => number = () => Date.now()) {}

  report(key: string, speedKph: number, source: Source = 'probe', t = this.now()): void {
    const cur = this.live.get(key);
    if (!cur || t - cur.t > STALE_MS) {
      this.live.set(key, { speedKph, t, source, n: 1 });
      return;
    }
    if (source === 'provider' && cur.source === 'probe' && t >= cur.t) {
      this.live.set(key, { speedKph, t, source, n: 1 });
      return;
    }
    const age = Math.max(0, t - cur.t);
    const w = Math.exp(-age / (3 * 60 * 1000)); // 3-minute memory
    const n = cur.n + 1;
    this.live.set(key, { speedKph: (cur.speedKph * w * cur.n + speedKph) / (w * cur.n + 1), t: Math.max(t, cur.t), source: cur.source, n });
  }

  get(key: string): LiveSpeed | undefined {
    const o = this.live.get(key);
    if (!o) return undefined;
    const ageMs = this.now() - o.t;
    if (ageMs > STALE_MS) return undefined;
    return { speedKph: o.speedKph, ageMs, source: o.source, n: o.n };
  }

  status(key: string, freeFlowKph: number): SegmentStatus {
    const live = this.get(key);
    if (!live) return { key, congestion: 'nodata', stale: this.live.has(key), label: 'no live data' };
    return { key, congestion: congestionClass(live.speedKph, freeFlowKph), live, stale: false, label: `${Math.round(live.speedKph)} km/h` };
  }

  /** Both directions of one segment, side by side. They are independent. */
  both(wayId: number, seg: number, freeFlowKph: number): Record<Dir, SegmentStatus> {
    return {
      fwd: this.status(edgeKey(wayId, seg, 'fwd'), freeFlowKph),
      bwd: this.status(edgeKey(wayId, seg, 'bwd'), freeFlowKph),
    };
  }

  /** Remove everything older than STALE_MS (privacy + memory). Returns how many entries were dropped. */
  prune(): number {
    let n = 0;
    for (const [k, o] of this.live) if (this.now() - o.t > STALE_MS * 2) { this.live.delete(k); n++; }
    return n;
  }

  get size() { return this.live.size; }
  clear() { this.live.clear(); }
}

// ---- road info used for labels, the Current Road bar, and tap details -----------------------------

export interface RoadInfo {
  wayId: number;
  name?: string;
  ref?: string;
  kind: RoadKind;
  lanes?: number;
  lanesFwd?: number;
  lanesBwd?: number;
  limitKph?: number;
  oneway?: boolean;
  /** Free-flow speed used to judge congestion (limit if tagged, else road-class default). */
  freeFlowKph: number;
}

const KIND_WORD: Record<RoadKind, string> = { flyover: 'Flyover', underpass: 'Underpass', ramp: 'Ramp', service: 'Service road', surface: 'Surface' };

export function roadDisplayName(r: RoadInfo): string {
  return r.name ?? r.ref ?? 'Unnamed road';
}

/** Zoom levels where road labels appear: name first, then full detail. */
export const LABEL_ZOOM = { name: 15, detail: 16.5 } as const;

/**
 * Map label for a road at a zoom level. Returns null when too zoomed out. Directions are shown separately
 * ("▶ 24 | ◀ no live data") so the two never blend into one number.
 */
export function roadLabel(r: RoadInfo, seg: Record<Dir, SegmentStatus>, zoom: number): string | null {
  if (zoom < LABEL_ZOOM.name) return null;
  const name = roadDisplayName(r);
  if (zoom < LABEL_ZOOM.detail) return name;
  const bits = [name, KIND_WORD[r.kind]];
  if (r.lanes) bits.push(`${r.lanes} lane${r.lanes > 1 ? 's' : ''}`);
  const sp = (s: SegmentStatus) => (s.live ? `${Math.round(s.live.speedKph)}` : 'no live data');
  bits.push(r.oneway ? `now ${sp(seg.fwd)} km/h` : `▶ ${sp(seg.fwd)} | ◀ ${sp(seg.bwd)}`);
  if (r.limitKph) bits.push(`limit ${r.limitKph}`);
  return bits.join(' · ');
}

export interface AheadSegment {
  key: string;
  lengthM: number;
  freeFlowKph: number;
}

export interface CurrentRoadBar {
  name: string;
  kind: RoadKind;
  speedKph?: number;
  congestion: Congestion;
  limitKph?: number;
  lanes?: number;
  ahead: Array<{ fromM: number; congestion: Congestion; speedKph?: number }>;
  summary: string;
}

const RANK: Record<Congestion, number> = { free: 0, nodata: 0.5, moderate: 1, heavy: 2, standstill: 3 };

/**
 * "Current Road" bar: the road you are on, its live speed in YOUR direction, and what is coming up on that
 * same road. Recompute on every position/traffic update.
 */
export function currentRoadBar(
  store: TrafficStore,
  road: RoadInfo,
  here: { key: string },
  ahead: AheadSegment[],
  horizonM = 2000,
): CurrentRoadBar {
  const st = store.status(here.key, road.freeFlowKph);
  const items: CurrentRoadBar['ahead'] = [];
  let dist = 0;
  for (const a of ahead) {
    if (dist > horizonM) break;
    const s = store.status(a.key, a.freeFlowKph);
    items.push({ fromM: dist, congestion: s.congestion, speedKph: s.live?.speedKph });
    dist += a.lengthM;
  }
  const known = items.filter((i) => i.congestion !== 'nodata');
  const worst = known.filter((i) => i.congestion !== 'free').sort((a, b) => RANK[b.congestion] - RANK[a.congestion] || a.fromM - b.fromM)[0];
  let summary: string;
  if (items.length === 0) summary = 'End of this road ahead';
  else if (known.length === 0) summary = 'No live data ahead';
  else if (!worst) summary = known.length < items.length ? `Clear where data exists (${Math.round(known.length / items.length * 100)}% covered)` : `Clear ahead for ${(Math.min(dist, horizonM) / 1000).toFixed(1)} km`;
  else {
    const where = worst.fromM < 50 ? 'now' : `in ${worst.fromM >= 950 ? (worst.fromM / 1000).toFixed(1) + ' km' : Math.round(worst.fromM / 50) * 50 + ' m'}`;
    summary = `${CONGESTION_STYLE[worst.congestion].word} ${where}${worst.speedKph !== undefined ? ` (${Math.round(worst.speedKph)} km/h)` : ''}`;
  }
  return {
    name: roadDisplayName(road), kind: road.kind, speedKph: st.live?.speedKph, congestion: st.congestion,
    limitKph: road.limitKph, lanes: road.lanes, ahead: items, summary,
  };
}

export interface RoadDetails {
  title: string;
  kind: RoadKind;
  lanes?: number;
  limitKph?: number;
  directions: Array<{
    dir: Dir;
    heading: string; // "towards X" when known
    lanes?: number;
    congestion: Congestion;
    speedKph?: number;
    ageMin?: number;
    text: string;
  }>;
}

/** Everything shown when the user taps a road: both directions, independently. */
export function roadDetails(store: TrafficStore, road: RoadInfo, seg: number, towards?: { fwd?: string; bwd?: string }): RoadDetails {
  const both = store.both(road.wayId, seg, road.freeFlowKph);
  const dirs: Dir[] = road.oneway ? ['fwd'] : ['fwd', 'bwd'];
  return {
    title: roadDisplayName(road),
    kind: road.kind,
    lanes: road.lanes,
    limitKph: road.limitKph,
    directions: dirs.map((d) => {
      const s = both[d];
      return {
        dir: d,
        heading: towards?.[d] ? `towards ${towards[d]}` : d === 'fwd' ? 'forward' : 'reverse',
        lanes: d === 'fwd' ? road.lanesFwd : road.lanesBwd,
        congestion: s.congestion,
        speedKph: s.live?.speedKph,
        ageMin: s.live ? Math.round(s.live.ageMs / 60000) : undefined,
        text: s.live
          ? `${CONGESTION_STYLE[s.congestion].word}: ${Math.round(s.live.speedKph)} km/h${road.limitKph ? ` (limit ${road.limitKph})` : ''}, ${Math.max(0, Math.round(s.live.ageMs / 60000))} min ago`
          : 'No live data',
      };
    }),
  };
}

/** Road-class default free-flow speeds (km/h) when maxspeed is untagged. India-leaning urban values. */
export function defaultFreeFlow(highway: string, maxspeed?: string): number {
  const n = maxspeed ? parseInt(maxspeed, 10) : NaN;
  if (!Number.isNaN(n)) return n;
  const t: Record<string, number> = { motorway: 80, trunk: 60, primary: 50, secondary: 40, tertiary: 35, residential: 25, service: 15, unclassified: 30 };
  return t[highway.replace('_link', '')] ?? 30;
}
