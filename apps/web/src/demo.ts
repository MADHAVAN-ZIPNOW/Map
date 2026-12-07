import { buildPath, type Junction, type LngLat } from '@dhisai/core';

/** Gemini Circle area, Chennai. The same spot is drawn by the traffic service's sample roads. */
export const DEMO_CENTER: LngLat = [80.2523, 13.0498];

/**
 * DEMO junction: flyover / underpass / surface road / service road, as OSM tags would describe them.
 * Layout is modelled, not surveyed (see docs/DATA_GAPS.md). In production this comes from the guidance service.
 */
export function demoJunction(distanceAheadM: number): Junction {
  const J = DEMO_CENTER;
  const way = (id: number, tags: Record<string, string>, brg: number, origin: number) => ({
    id: `w${id}`, wayId: id, bearing: brg, originOffsetM: origin, shape: buildPath(J, [[brg, 120]], 10), tags,
  });
  return {
    id: 'demo-gemini', name: 'Gemini (demo)', location: J, approachBearing: 180, distanceAheadM,
    approachTags: { highway: 'primary', lanes: '4', 'turn:lanes': 'left|through|through|through;right', ref: 'SH 2' },
    branches: [
      way(1001, { highway: 'primary', bridge: 'yes', layer: '1', name: 'Anna Salai Flyover', destination: 'Guindy;Airport' }, 178, 0),
      way(1002, { highway: 'primary', tunnel: 'yes', layer: '-1', name: 'Anna Salai Underpass' }, 182, 10),
      way(1003, { highway: 'primary', name: 'Anna Salai' }, 180, 15),
      way(1004, { highway: 'service', name: 'Service Road' }, 215, 20),
      { id: 'w1005', wayId: 1005, bearing: 0, enterable: false, tags: { highway: 'primary' } },
    ],
  };
}
