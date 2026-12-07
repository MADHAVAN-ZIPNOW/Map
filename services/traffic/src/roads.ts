import { createReadStream, existsSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { bearing, buildPath, defaultFreeFlow, haversine, kindOf, type LngLat, type RoadInfo, type Tags } from '../../../packages/core/src';

export interface Road {
  info: RoadInfo;
  shape: LngLat[];
  tags: Tags;
}

/** Spatial grid of road geometry for bbox overlay queries and nearest-road lookup. */
export class RoadIndex {
  roads = new Map<number, Road>();
  private cells = new Map<string, Set<number>>();
  private readonly cell = 0.005; // ~550 m

  add(r: Road) {
    this.roads.set(r.info.wayId, r);
    for (const [x, y] of r.shape) {
      const k = this.key(x, y);
      let s = this.cells.get(k);
      if (!s) this.cells.set(k, (s = new Set()));
      s.add(r.info.wayId);
    }
  }

  private key(x: number, y: number) {
    return `${Math.floor(x / this.cell)}:${Math.floor(y / this.cell)}`;
  }

  inBbox(w: number, s: number, e: number, n: number, limit = 6000): Road[] {
    const ids = new Set<number>();
    for (let x = Math.floor(w / this.cell); x <= Math.floor(e / this.cell); x++)
      for (let y = Math.floor(s / this.cell); y <= Math.floor(n / this.cell); y++)
        for (const id of this.cells.get(`${x}:${y}`) ?? []) ids.add(id);
    return [...ids].slice(0, limit).map((id) => this.roads.get(id)!);
  }

  /** Nearest road segment to a point within maxM, with the direction matching `heading` when given. */
  nearest(p: LngLat, maxM = 40): { road: Road; seg: number; dist: number; segBearing: number } | undefined {
    const d = this.cell * 1.2;
    let best: { road: Road; seg: number; dist: number; segBearing: number } | undefined;
    for (const r of this.inBbox(p[0] - d, p[1] - d, p[0] + d, p[1] + d)) {
      for (let i = 0; i < r.shape.length - 1; i++) {
        const dist = distToSeg(p, r.shape[i], r.shape[i + 1]);
        if (dist <= maxM && (!best || dist < best.dist)) best = { road: r, seg: i, dist, segBearing: bearing(r.shape[i], r.shape[i + 1]) };
      }
    }
    return best;
  }
}

function distToSeg(p: LngLat, a: LngLat, b: LngLat): number {
  const kx = 111320 * Math.cos((a[1] * Math.PI) / 180);
  const ky = 110574;
  const bx = (b[0] - a[0]) * kx, by = (b[1] - a[1]) * ky;
  const px = (p[0] - a[0]) * kx, py = (p[1] - a[1]) * ky;
  const l2 = bx * bx + by * by;
  const t = l2 === 0 ? 0 : Math.max(0, Math.min(1, (px * bx + py * by) / l2));
  return Math.hypot(px - bx * t, py - by * t);
}

export function roadFromTags(wayId: number, shape: LngLat[], tags: Tags): Road {
  const lanes = tags.lanes ? parseInt(tags.lanes, 10) : undefined;
  const oneway = tags.oneway === 'yes' || tags.oneway === '1' || tags.junction === 'roundabout';
  const lf = tags['lanes:forward'] ? parseInt(tags['lanes:forward'], 10) : undefined;
  const lb = tags['lanes:backward'] ? parseInt(tags['lanes:backward'], 10) : undefined;
  const limit = tags.maxspeed ? parseInt(tags.maxspeed, 10) : undefined;
  const hw = tags.highway ?? 'unclassified';
  return {
    shape,
    tags,
    info: {
      wayId,
      name: tags.name,
      ref: tags.ref,
      kind: kindOf(tags),
      lanes,
      lanesFwd: lf ?? (lanes ? (oneway ? lanes : Math.ceil(lanes / 2)) : undefined),
      lanesBwd: oneway ? undefined : (lb ?? (lanes ? Math.floor(lanes / 2) : undefined)),
      limitKph: Number.isNaN(limit as number) ? undefined : limit,
      oneway,
      freeFlowKph: defaultFreeFlow(hw, tags.maxspeed),
    },
  };
}

/** Load osmium `export -f geojsonseq` output (LineString ways with tags) into the index. */
export async function loadGeojsonSeq(file: string, idx: RoadIndex, bbox?: [number, number, number, number]): Promise<number> {
  const rl = createInterface({ input: createReadStream(file, 'utf8') });
  let n = 0;
  for await (const raw of rl) {
    const line = raw.replace(/^\x1e/, '').trim();
    if (!line) continue;
    let f: any;
    try { f = JSON.parse(line); } catch { continue; }
    if (f.geometry?.type !== 'LineString' || !f.properties?.highway) continue;
    const idStr = String(f.id ?? f.properties['@id'] ?? '');
    const wayId = parseInt(idStr.replace(/\D/g, ''), 10);
    if (!wayId) continue;
    const shape = f.geometry.coordinates as LngLat[];
    if (bbox && !shape.some(([x, y]) => x >= bbox[0] && x <= bbox[2] && y >= bbox[1] && y <= bbox[3])) continue;
    idx.add(roadFromTags(wayId, shape, f.properties));
    n++;
  }
  return n;
}

export function hasFile(p: string) {
  return existsSync(p);
}

/**
 * SAMPLE roads around Gemini Circle, Chennai: stacked flyover / underpass / surface road plus a cross street.
 * Synthetic geometry (see packages/core/test/fixtures.ts) so the UI works before any OSM data is loaded.
 */
export function sampleRoads(): Road[] {
  const c: LngLat = [80.2523, 13.0498];
  const mk = (id: number, start: LngLat, legs: Array<[number, number]>, tags: Tags) => roadFromTags(id, buildPath(start, legs, 25), tags);
  const north = buildPath(c, [[0, 700]])[buildPath(c, [[0, 700]]).length - 1];
  const out = [
    mk(1001, north, [[180, 1400]], { highway: 'primary', name: 'Anna Salai Flyover', bridge: 'yes', layer: '1', lanes: '3', maxspeed: '50', oneway: 'no' }),
    mk(1002, north, [[181, 700], [180, 700]], { highway: 'primary', name: 'Anna Salai Underpass', tunnel: 'yes', layer: '-1', lanes: '2', maxspeed: '40', oneway: 'no' }),
    mk(1003, north, [[179, 1400]], { highway: 'primary', name: 'Anna Salai', lanes: '4', maxspeed: '50' }),
    mk(1004, buildPath(c, [[270, 600]])[buildPath(c, [[270, 600]]).length - 1], [[90, 1200]], { highway: 'secondary', name: 'Nungambakkam High Road', lanes: '2', maxspeed: '40' }),
    mk(1005, buildPath(c, [[0, 300], [90, 40]])[buildPath(c, [[0, 300], [90, 40]]).length - 1], [[180, 900]], { highway: 'service', name: 'Anna Salai Service Road', oneway: 'yes' }),
  ];
  return out;
}

export { haversine };
