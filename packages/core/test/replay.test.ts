import { describe, expect, it } from 'vitest';
import { parseGpx, parseValhalla, runReplay, simulateDrive, verifyReplay } from '../src';
import { closeDoubleTurnRoute, forkRoute, mixedDriveRoute, roundaboutRoute, uturnRoute } from './fixtures';

describe('replay tool: recorded drives are checked turn by turn', () => {
  const cases: Array<[string, () => unknown, number]> = [
    ['mixed Chennai drive (4 turns)', mixedDriveRoute, 12],
    ['close double turn, Pondy Bazaar', closeDoubleTurnRoute, 9],
    ['roundabout, Anna Nagar', roundaboutRoute, 11],
    ['U-turn, GST Road', uturnRoute, 13],
    ['fork, Kathipara', forkRoute, 14],
  ];
  for (const [name, make, speed] of cases) {
    for (const seed of [1, 2, 3]) {
      it(`${name} @${speed} m/s seed ${seed}: all prompts at the right distance, once, on the right road`, () => {
        const route = parseValhalla(make());
        const trace = simulateDrive(route, { speed, noiseM: 4, seed });
        const result = runReplay(route, trace);
        expect(result.offRouteAt).toBeUndefined();
        expect(verifyReplay(route, result)).toEqual([]);
        expect(result.events.length).toBeGreaterThan(0);
      });
    }
  }

  it('walking replay uses walking distances', () => {
    const route = parseValhalla(closeDoubleTurnRoute());
    const trace = simulateDrive(route, { speed: 1.4, noiseM: 3, seed: 4 });
    const result = runReplay(route, trace, { mode: 'pedestrian' });
    expect(verifyReplay(route, result, { mode: 'pedestrian' })).toEqual([]);
    expect(Math.max(...result.events.map((e) => e.trueRemaining))).toBeLessThanOrEqual(190);
  });

  it('the verifier catches a broken announcer (negative control)', () => {
    const route = parseValhalla(mixedDriveRoute());
    const trace = simulateDrive(route, { speed: 12, noiseM: 3, seed: 1 });
    const result = runReplay(route, trace);
    // drop one prompt, move another past its turn, duplicate a third
    const broken = { ...result, events: [...result.events] };
    broken.events.splice(1, 1);
    broken.events[3] = { ...broken.events[3], trueRemaining: -40 };
    broken.events.push(broken.events[0]);
    const rules = new Set(verifyReplay(route, broken).map((f) => f.rule));
    expect(rules.has('after-pass')).toBe(true);
    expect(rules.has('repeat')).toBe(true);
  });

  it('a drive that leaves the route is reported as off-route and not announced as completed', () => {
    const route = parseValhalla(mixedDriveRoute());
    const trace = simulateDrive(route, { speed: 12, noiseM: 3, seed: 1 });
    const idx = trace.findIndex((p) => p.t > 80);
    for (let i = idx; i < trace.length; i++) {
      const drift = (trace[i].t - trace[idx].t) * 12; // leaves the road heading south at 12 m/s
      trace[i] = { ...trace[i], lat: trace[idx].lat - drift / 110574, lng: trace[idx].lng, heading: 180 };
    }
    const result = runReplay(route, trace);
    expect(result.offRouteAt).toBeDefined();
    expect(result.offRouteAt! - trace[idx].t).toBeLessThanOrEqual(3);
  });

  it('parses a GPX recording', () => {
    const gpx = `<gpx><trk><trkseg>
      <trkpt lat="13.0418" lon="80.2341"><time>2026-01-01T10:00:00Z</time></trkpt>
      <trkpt lat="13.0418" lon="80.2351"><time>2026-01-01T10:00:05Z</time></trkpt>
    </trkseg></trk></gpx>`;
    const pts = parseGpx(gpx);
    expect(pts).toHaveLength(2);
    expect(pts[1].t).toBe(5);
    expect(pts[1].speed!).toBeGreaterThan(1);
    expect(Math.round(pts[1].heading!)).toBe(90);
  });
});
