import { angleDelta, bearing, cumulative, pointAt, type LngLat } from './geo';

export type TurnType =
  | 'depart'
  | 'continue'
  | 'slight_left'
  | 'left'
  | 'sharp_left'
  | 'slight_right'
  | 'right'
  | 'sharp_right'
  | 'uturn'
  | 'keep_left'
  | 'keep_right'
  | 'merge'
  | 'exit_left'
  | 'exit_right'
  | 'roundabout'
  | 'arrive';

export const SIMPLE_TURNS: TurnType[] = [
  'slight_left', 'left', 'sharp_left', 'slight_right', 'right', 'sharp_right',
];

export function sideOf(t: TurnType): 'left' | 'right' | null {
  if (t.endsWith('_left') || t === 'left') return 'left';
  if (t.endsWith('_right') || t === 'right') return 'right';
  return null;
}

/**
 * Classify a signed deflection angle (degrees, + = clockwise/right) into a turn type.
 * <=20 straight | <=60 slight | <=120 normal | <=160 sharp | else U-turn.
 */
export function classifyDelta(delta: number): TurnType {
  const a = Math.abs(delta);
  const right = delta > 0;
  if (a <= 20) return 'continue';
  if (a <= 60) return right ? 'slight_right' : 'slight_left';
  if (a <= 120) return right ? 'right' : 'left';
  if (a <= 160) return right ? 'sharp_right' : 'sharp_left';
  return 'uturn';
}

/**
 * Real deflection at a route vertex, measured over `look` metres either side so that
 * a curved road or a noisy vertex does not fake a turn.
 */
export function geometryDelta(shape: LngLat[], cum: number[], idx: number, look = 30): number {
  const d = cum[idx];
  const total = cum[cum.length - 1];
  const inPt = pointAt(shape, cum, Math.max(0, d - look));
  const outPt = pointAt(shape, cum, Math.min(total, d + look));
  const v = shape[idx];
  if (inPt === v || outPt === v) return 0;
  return angleDelta(bearing(inPt, v), bearing(v, outPt));
}

/** Convenience for callers that only have a shape. */
export function deltaAtVertex(shape: LngLat[], idx: number, look = 30): number {
  return geometryDelta(shape, cumulative(shape), idx, look);
}

/**
 * The route engine's text can name the wrong side or exaggerate a bend. For plain turns we trust the
 * actual road geometry at the junction. Forks, exits, merges and roundabouts are kept as given.
 */
export function reconcile(engine: TurnType, delta: number): { type: TurnType; corrected: boolean } {
  if (!SIMPLE_TURNS.includes(engine)) return { type: engine, corrected: false };
  const geom = classifyDelta(delta);
  if (geom === engine) return { type: engine, corrected: false };
  return { type: geom, corrected: true };
}

/** Valhalla DirectionsLeg.Maneuver.Type -> TurnType. */
export function fromValhallaType(t: number): TurnType {
  switch (t) {
    case 1: case 2: case 3: return 'depart';
    case 4: case 5: case 6: return 'arrive';
    case 0: case 7: case 8: case 22: return 'continue';
    case 9: return 'slight_right';
    case 10: return 'right';
    case 11: return 'sharp_right';
    case 12: case 13: return 'uturn';
    case 14: return 'sharp_left';
    case 15: return 'left';
    case 16: return 'slight_left';
    case 17: return 'continue';
    case 18: return 'exit_right';
    case 19: return 'exit_left';
    case 20: return 'exit_right';
    case 21: return 'exit_left';
    case 23: return 'keep_right';
    case 24: return 'keep_left';
    case 25: case 37: case 38: return 'merge';
    case 26: case 27: return 'roundabout';
    default: return 'continue';
  }
}

/** Rotation (degrees clockwise from "up") of a generic arrow glyph, for drawing exact-angle arrows. */
export function arrowAngle(delta: number, type: TurnType): number {
  if (type === 'uturn') return delta >= 0 ? 180 : -180;
  return Math.max(-175, Math.min(175, delta));
}
