import { cumulative, slice, type LngLat } from './geo';
import { decodePolyline } from './polyline';
import { fromValhallaType, geometryDelta, reconcile, sideOf, type TurnType } from './turns';

export interface Step {
  id: number;
  type: TurnType;
  engineType: TurnType;
  corrected: boolean; // geometry overrode the engine's turn type
  angle: number; // real signed deflection (deg), + = right
  distAlong: number; // metres from route start to the manoeuvre point
  vertex: number; // shape index of the manoeuvre
  street?: string; // road you will be on after the manoeuvre
  toward?: string; // sign text ("towards X")
  exitNumber?: number; // roundabout exit
  instruction: string; // engine text (fallback only)
  silent: boolean; // never announced (depart / plain "continue")
  chained: boolean; // follows the previous step within CHAIN_M -> only a final prompt of its own
  then?: Step; // the next step when it is within CHAIN_M (combined "then immediately ...")
  ordinal?: { n: number; side: 'left' | 'right' }; // "take the 2nd left"
  ignoreSideRoads?: boolean;
  landmark?: Landmark;
  turnPath: LngLat[]; // route geometry around the manoeuvre, for highlighting
}

export interface Route {
  shape: LngLat[];
  cum: number[];
  total: number;
  steps: Step[];
  durationS: number;
}

export const CHAIN_M = 200;

/** Parse a Valhalla /route response (first trip, all legs). Distances are measured on the shape. */
export function parseValhalla(json: any): Route {
  const trip = json.trip ?? json;
  const shape: LngLat[] = [];
  const raw: Array<{ m: any; vertex: number }> = [];
  let duration = 0;
  for (const leg of trip.legs) {
    const pts = decodePolyline(leg.shape, 6);
    const offset = shape.length === 0 ? 0 : shape.length - 1; // legs share their end point
    for (let i = shape.length === 0 ? 0 : 1; i < pts.length; i++) shape.push(pts[i]);
    for (const m of leg.maneuvers) raw.push({ m, vertex: m.begin_shape_index + offset });
    duration += leg.summary?.time ?? 0;
  }
  const cum = cumulative(shape);
  const steps: Step[] = raw.map(({ m, vertex }, i) => {
    const engineType = fromValhallaType(m.type);
    let delta = engineType === 'depart' || engineType === 'arrive' ? 0 : geometryDelta(shape, cum, vertex);
    // a chord measured 30 m either side cannot capture a tight median U-turn: trust the engine for those
    if (engineType === 'uturn') delta = m.type === 12 ? 180 : -180;
    const { type, corrected } = reconcile(engineType, delta);
    const d = cum[vertex];
    const street = m.street_names?.[0];
    const sign = m.sign;
    const toward =
      sign?.exit_toward_elements?.[0]?.text ?? sign?.exit_branch_elements?.[0]?.text ?? undefined;
    return {
      id: i,
      type,
      engineType,
      corrected,
      angle: delta,
      distAlong: d,
      vertex,
      street,
      toward,
      exitNumber: m.roundabout_exit_count,
      instruction: m.instruction ?? '',
      silent: type === 'depart' || type === 'continue',
      chained: false,
      turnPath: slice(shape, cum, d - 40, d + 60),
    };
  });
  linkChains(steps);
  return { shape, cum, total: cum[cum.length - 1], steps, durationS: duration };
}

/** Two actionable manoeuvres within CHAIN_M of each other are spoken together. */
export function linkChains(steps: Step[]): void {
  const act = steps.filter((s) => !s.silent);
  for (let i = 0; i < act.length - 1; i++) {
    const a = act[i];
    const b = act[i + 1];
    if (b.distAlong - a.distAlong < CHAIN_M && a.type !== 'arrive') {
      a.then = b;
      b.chained = true;
    }
  }
}

export interface SideIntersection {
  along: number; // metres from route start
  left: boolean; // a drivable road leaves to the left here
  right: boolean;
}

/**
 * "Take the 2nd left": count the same-side junctions passed before the target turn (the turn itself is the
 * last one). Only 2nd/3rd are spoken, anything higher is too error-prone to count while driving.
 * Also flags "ignore the side roads" when there are junctions to skip.
 */
export function annotateOrdinals(steps: Step[], ints: SideIntersection[], windowM = 300): void {
  for (const s of steps) {
    const side = sideOf(s.type);
    if (!side || s.type === 'uturn' || s.silent) continue;
    const prev = steps[s.id - 1];
    const from = Math.max(s.distAlong - windowM, prev && !prev.silent ? prev.distAlong : -Infinity);
    const before = ints.filter(
      (i) => i.along > from + 15 && i.along < s.distAlong - 15 && (side === 'left' ? i.left : i.right),
    );
    const n = before.length + 1;
    if (n >= 2 && n <= 3) s.ordinal = { n, side };
    const anySide = ints.filter((i) => i.along > from + 15 && i.along < s.distAlong - 15 && (i.left || i.right));
    if (anySide.length > 0) s.ignoreSideRoads = true;
  }
}

export type LandmarkKind = 'traffic_signals' | 'fuel' | 'bridge' | 'named';
export interface Landmark {
  kind: LandmarkKind;
  name?: string;
  along?: number;
}

/** Attach the nearest landmark (within maxM of the turn) to each turn that has none. */
export function annotateLandmarks(steps: Step[], marks: Required<Landmark>[], maxM = 40): void {
  for (const s of steps) {
    if (s.silent) continue;
    let best: Required<Landmark> | undefined;
    for (const m of marks) {
      if (Math.abs(m.along - s.distAlong) <= maxM && (!best || Math.abs(m.along - s.distAlong) < Math.abs(best.along - s.distAlong))) best = m;
    }
    if (best) s.landmark = best;
  }
}
