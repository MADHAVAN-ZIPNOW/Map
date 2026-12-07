/**
 * TEST FIXTURES - read this before trusting them.
 *
 * Each fixture is placed at the real coordinates of a Chennai junction and reproduces that junction's
 * LAYOUT (which roads exist, their levels, the turn the route makes). The coordinates are approximate
 * and the road geometry is synthesised from bearings/lengths, NOT downloaded from OSM. Tags such as
 * layer/bridge/tunnel are the ones OSM mappers use for such roads, but real ways at these spots may be
 * tagged differently. Replace/extend with real extracts using tools in docs/DATA_GAPS.md.
 */
import { buildPath, cumulative, encodePolyline, type LngLat } from '../src';
import type { Branch, Junction } from '../src';

export interface ManeuverDef {
  type: number; // Valhalla maneuver type
  atM: number; // distance along the shape where it begins
  street?: string;
  exit?: number;
  toward?: string;
}

/** Build a Valhalla-shaped /route response from a polyline and maneuver definitions. */
export function makeTrip(shape: LngLat[], defs: ManeuverDef[]) {
  const cum = cumulative(shape);
  const acc = cum[cum.length - 1];
  // nearest vertex, like the engine (which indexes exact corners)
  const idxAt = (m: number) => cum.reduce((best, c, i) => (Math.abs(c - m) < Math.abs(cum[best] - m) ? i : best), 0);
  const maneuvers = defs.map((d) => ({
    type: d.type,
    begin_shape_index: idxAt(d.atM),
    street_names: d.street ? [d.street] : undefined,
    roundabout_exit_count: d.exit,
    sign: d.toward ? { exit_toward_elements: [{ text: d.toward }] } : undefined,
    instruction: 'engine text',
  }));
  return { trip: { legs: [{ shape: encodePolyline(shape, 6), maneuvers, summary: { time: acc / 10 } }] } };
}

// Valhalla maneuver type ids used below
export const VT = { START: 1, ARRIVE: 4, SLIGHT_RIGHT: 9, RIGHT: 10, SHARP_RIGHT: 11, UTURN_RIGHT: 12, UTURN_LEFT: 13, SHARP_LEFT: 14, LEFT: 15, SLIGHT_LEFT: 16, STAY_RIGHT: 23, STAY_LEFT: 24, MERGE: 25, ROUNDABOUT: 26, EXIT_RIGHT: 20, CONTINUE: 8 };

// ---- Chennai locations (approximate) --------------------------------------------------------------
export const CHENNAI = {
  anna_salai_gemini: [80.2523, 13.0498] as LngLat, // Anna Salai at Gemini Circle (flyover over the circle)
  kathipara: [80.2206, 13.0067] as LngLat, // Kathipara grade separator, Guindy
  anna_nagar_roundtana: [80.2105, 13.0862] as LngLat, // Anna Nagar Roundtana
  gst_road_median_uturn: [80.1796, 12.9879] as LngLat, // GST Road near Pallavaram
  t_nagar_pondy_bazaar: [80.2341, 13.0418] as LngLat, // Pondy Bazaar - dense close turns
  omr_madhya_kailash: [80.2468, 13.0033] as LngLat, // Madhya Kailash, OMR/Sardar Patel Rd
};

/** A trip with a left then (90 m later) a right, mid-city: close double turn. Pondy Bazaar. */
export function closeDoubleTurnRoute() {
  const shape = buildPath(CHENNAI.t_nagar_pondy_bazaar, [[90, 700], [0, 90], [90, 600]]);
  return makeTrip(shape, [
    { type: VT.START, atM: 0, street: 'Usman Road' },
    { type: VT.LEFT, atM: 700, street: 'Pondy Bazaar Road' },
    { type: VT.RIGHT, atM: 790, street: 'Thanikachalam Road' },
    { type: VT.ARRIVE, atM: 1390 },
  ]);
}

/** Roundabout at Anna Nagar Roundtana: enter heading east, leave by the 2nd exit (north). */
export function roundaboutRoute() {
  // east 900 m, then (after the island) leave north 700 m: approximate with a quarter loop
  const shape = buildPath(CHENNAI.anna_nagar_roundtana, [[90, 900], [60, 25], [30, 25], [0, 25], [0, 700]], 5);
  return makeTrip(shape, [
    { type: VT.START, atM: 0, street: '2nd Avenue' },
    { type: VT.ROUNDABOUT, atM: 900, exit: 2, street: '3rd Avenue' },
    { type: VT.ARRIVE, atM: 1675 },
  ]);
}

/** U-turn at a median opening on GST Road. */
export function uturnRoute() {
  const shape = buildPath(CHENNAI.gst_road_median_uturn, [[200, 800], [155, 20], [110, 20], [65, 20], [20, 20], [20, 700]], 5);
  return makeTrip(shape, [
    { type: VT.START, atM: 0, street: 'GST Road' },
    { type: VT.UTURN_LEFT, atM: 800, street: 'GST Road' },
    { type: VT.ARRIVE, atM: 1580 },
  ]);
}

/** A fork where the route keeps right at a slight angle (Kathipara-style ramp split). */
export function forkRoute() {
  const shape = buildPath(CHENNAI.kathipara, [[0, 900], [25, 600]]);
  return makeTrip(shape, [
    { type: VT.START, atM: 0, street: 'Inner Ring Road' },
    { type: VT.STAY_RIGHT, atM: 900, street: 'GST Road', toward: 'Chengalpattu' },
    { type: VT.ARRIVE, atM: 1500 },
  ]);
}

/** Engine says "turn right" for a tiny 8 degree kink: geometry must win. */
export function falseTurnRoute() {
  const shape = buildPath(CHENNAI.omr_madhya_kailash, [[10, 500], [18, 500], [108, 600]]);
  return makeTrip(shape, [
    { type: VT.START, atM: 0, street: 'Rajiv Gandhi Salai' },
    { type: VT.RIGHT, atM: 500, street: 'Rajiv Gandhi Salai' }, // wrong: only ~8 deg
    { type: VT.RIGHT, atM: 1000, street: 'Kalki Krishnamurthy Road' },
    { type: VT.ARRIVE, atM: 1600 },
  ]);
}

/** A long mixed drive used by the replay tests (4 real turns). */
export function mixedDriveRoute() {
  const shape = buildPath(CHENNAI.t_nagar_pondy_bazaar, [[90, 1200], [0, 900], [270, 1500], [0, 700], [90, 800]]);
  return makeTrip(shape, [
    { type: VT.START, atM: 0, street: 'Usman Road' },
    { type: VT.LEFT, atM: 1200, street: 'North Usman Road' },
    { type: VT.LEFT, atM: 2100, street: 'Venkatnarayana Road' },
    { type: VT.RIGHT, atM: 3600, street: 'Thyagaraya Road' },
    { type: VT.RIGHT, atM: 4300, street: 'GN Chetty Road' },
    { type: VT.ARRIVE, atM: 5100 },
  ]);
}

// ---- Decision-point junction fixtures ------------------------------------------------------------
const J = CHENNAI.anna_salai_gemini;
const way = (id: number, tags: Record<string, string>, bearingDeg: number, origin = 0, extra: Partial<Branch> = {}): Branch => ({
  id: `w${id}`, wayId: id, bearing: bearingDeg, originOffsetM: origin,
  shape: buildPath(J, [[bearingDeg, 120]], 10), tags, ...extra,
});

/** Three stacked roads straight ahead: flyover (bridge, layer 1) / underpass (tunnel, layer -1) / surface. */
export function threeLevelJunction(overrides: Partial<Junction> = {}): Junction {
  return {
    id: 'gemini-3level',
    name: 'Gemini (modelled)',
    location: J,
    approachBearing: 180, // heading south down Anna Salai
    approachTags: { highway: 'primary', lanes: '4', 'turn:lanes': 'left|through|through|through;right', ref: 'SH 2' },
    distanceAheadM: 600,
    branches: [
      way(1001, { highway: 'primary', bridge: 'yes', layer: '1', name: 'Anna Salai Flyover', destination: 'Guindy;Airport', ref: 'SH 2' }, 178, 0),
      way(1002, { highway: 'primary', tunnel: 'yes', layer: '-1', name: 'Anna Salai Underpass' }, 182, 10),
      way(1003, { highway: 'primary', name: 'Anna Salai' }, 180, 15),
      way(1004, { highway: 'service', name: 'Service Road' }, 215, 20),
      way(1005, { highway: 'primary' }, 0, 0, { enterable: false }), // the road we came from
    ],
    ...overrides,
  };
}

/** Two same-level roads that split at a wide angle: a normal turn, not a decision point. */
export function plainTJunction(): Junction {
  return {
    id: 'plain-t', location: J, approachBearing: 180, distanceAheadM: 500,
    branches: [
      way(2001, { highway: 'secondary', name: 'Left Road' }, 100, 0),
      way(2002, { highway: 'secondary', name: 'Right Road' }, 260, 0),
    ],
  };
}

/** Close fork with NO layer/bridge/tunnel tags (a common data gap). */
export function untaggedForkJunction(): Junction {
  return {
    id: 'untagged-fork', location: J, approachBearing: 180, distanceAheadM: 700,
    branches: [
      way(3001, { highway: 'primary', name: 'Road A' }, 170, 0),
      way(3002, { highway: 'primary', name: 'Road B' }, 192, 5),
    ],
  };
}

/** Five roads meet (Anna Nagar Roundtana-style star junction). */
export function fiveWayJunction(): Junction {
  return {
    id: 'five-way', location: J, approachBearing: 180, distanceAheadM: 400,
    branches: [
      way(4001, { highway: 'secondary', name: 'A' }, 120, 0),
      way(4002, { highway: 'secondary', name: 'B' }, 165, 0),
      way(4003, { highway: 'secondary', name: 'C' }, 200, 0),
      way(4004, { highway: 'secondary', name: 'D' }, 250, 0),
      way(4005, { highway: 'secondary', name: 'E' }, 0, 0, { enterable: false }),
    ],
  };
}
