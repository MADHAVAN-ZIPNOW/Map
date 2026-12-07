import { angleDelta, bearing, projectOnSegment, type LngLat } from './geo';
import type { Route } from './route';

export interface TrackSample {
  t: number;
  heading?: number;
  speed?: number;
  accuracy?: number;
}

export interface TrackResult {
  along: number; // map-matched distance along the route (monotonic unless clearly reversed)
  offset: number; // distance from the route line (m)
  snapped: LngLat;
  seg: number;
  offRoute: boolean;
}

/**
 * Map-matches positions onto the active route. It only searches a window ahead of the previous match
 * (plus a little behind), so parallel carriageways, a flyover crossing above the road, or a route that
 * doubles back near itself cannot make the match jump. Heading breaks ties between close candidates.
 * Off-route is declared after the driver stays clearly away from the line for ~2 s (3 samples at 1 Hz).
 */
export class RouteTracker {
  private segBearing: number[];
  private lastSeg = 0;
  private lastAlong = 0;
  private offSince: number | null = null;
  private offCount = 0;

  constructor(private route: Pick<Route, 'shape' | 'cum' | 'total'>) {
    this.segBearing = route.shape.slice(0, -1).map((p, i) => bearing(p, route.shape[i + 1]));
  }

  reset() {
    this.lastSeg = 0;
    this.lastAlong = 0;
    this.offSince = null;
    this.offCount = 0;
  }

  update(p: LngLat, s: TrackSample): TrackResult {
    const { shape, cum } = this.route;
    const speed = s.speed ?? 0;
    const reach = Math.max(150, speed * 6 + 100);
    const lo = Math.max(0, this.lastSeg - 3);
    let hi = this.lastSeg;
    while (hi < shape.length - 2 && cum[hi] < this.lastAlong + reach) hi++;

    let best: ReturnType<typeof projectOnSegment> | null = null;
    let bestCost = Infinity;
    for (let i = lo; i <= hi; i++) {
      const pr = projectOnSegment(shape, cum, i, p);
      let cost = pr.offset;
      if (s.heading !== undefined && speed > 2) cost += (Math.abs(angleDelta(s.heading, this.segBearing[i])) / 180) * 25;
      if (pr.along < this.lastAlong) cost += Math.min(60, (this.lastAlong - pr.along) * 2);
      if (cost < bestCost) {
        bestCost = cost;
        best = pr;
      }
    }
    const pr = best!;
    const along = pr.along >= this.lastAlong - 30 ? Math.max(this.lastAlong, pr.along) : pr.along;
    this.lastSeg = pr.seg;
    this.lastAlong = along;

    const acc = s.accuracy ?? 8;
    const hdgDiff = s.heading !== undefined && speed > 3 ? Math.abs(angleDelta(s.heading, this.segBearing[pr.seg])) : 0;
    // far from the line, OR clearly away from it and heading somewhere else (catches a turn-off early)
    const away = pr.offset > Math.max(25, 2.5 * acc) || (pr.offset > Math.max(10, 1.5 * acc) && hdgDiff > 45);
    if (away) {
      this.offCount++;
      if (this.offSince === null) this.offSince = s.t;
    } else {
      this.offCount = 0;
      this.offSince = null;
    }
    const offRoute = this.offCount >= 3 || (this.offCount >= 2 && this.offSince !== null && s.t - this.offSince >= 2);
    return { along, offset: pr.offset, snapped: pr.point, seg: pr.seg, offRoute };
  }
}
