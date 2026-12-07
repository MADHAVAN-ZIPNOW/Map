import { describe, expect, it } from 'vitest';
import {
  PositionFilter, RouteTracker, auditPath, buildPath, chooseRecovery, cumulative, destination, haversine,
  isTurnAllowed, parseValhalla, pointAt, recoveryText, simulateDrive, type Restriction,
} from '../src';
import { CHENNAI, mixedDriveRoute } from './fixtures';

describe('Kalman filter', () => {
  it('reduces GPS noise versus raw fixes', () => {
    const line = buildPath(CHENNAI.kathipara, [[90, 1500]]);
    const cum = cumulative(line);
    const trace = simulateDrive({ shape: line, cum, total: cum[cum.length - 1] }, { speed: 14, noiseM: 6, seed: 7 });
    const f = new PositionFilter();
    let rawErr = 0, fErr = 0, n = 0;
    trace.forEach((p, i) => {
      const st = f.update(p);
      if (i < 5) return;
      const truth = pointAt(line, cum, i * 14);
      rawErr += haversine([p.lng, p.lat], truth);
      fErr += haversine([st.lng, st.lat], truth);
      n++;
    });
    expect(fErr / n).toBeLessThan(rawErr / n);
    expect(fErr / n).toBeLessThan(6);
  });

  it('dead-reckons through a tunnel (no fixes for 12 s) within ~25 m', () => {
    const line = buildPath(CHENNAI.kathipara, [[0, 1200]]);
    const cum = cumulative(line);
    const trace = simulateDrive({ shape: line, cum, total: cum[cum.length - 1] }, { speed: 15, noiseM: 4, seed: 3, endAlong: 450 });
    const f = new PositionFilter();
    let last = f.update(trace[0]);
    for (const p of trace) last = f.update(p);
    const tTunnel = trace[trace.length - 1].t + 12;
    const dr = f.predict(tTunnel);
    expect(dr.deadReckoned).toBe(true);
    const truth = pointAt(line, cum, 450 + 15 * 12);
    expect(haversine([dr.lng, dr.lat], truth)).toBeLessThan(25);
    expect(last.speed).toBeGreaterThan(12);
  });

  it('interpolates smoothly between 1 Hz fixes', () => {
    const f = new PositionFilter();
    const p0 = CHENNAI.kathipara;
    f.update({ lng: p0[0], lat: p0[1], t: 0, speed: 10, heading: 90, accuracy: 4 });
    const e = destination(p0, 90, 10);
    f.update({ lng: e[0], lat: e[1], t: 1, speed: 10, heading: 90, accuracy: 4 });
    let prev = f.predict(1);
    for (let t = 1.05; t < 2; t += 0.05) {
      const cur = f.predict(t);
      const step = haversine([prev.lng, prev.lat], [cur.lng, cur.lat]);
      expect(step).toBeGreaterThan(0.3);
      expect(step).toBeLessThan(0.8); // ~0.5 m per 50 ms, no jumps
      prev = cur;
    }
  });
});

describe('route tracker (map matching along the route)', () => {
  it('does not jump to a parallel return leg 25 m away', () => {
    // out east 600 m, north 25 m, back west 600 m: the return runs parallel to the outbound
    const shape = buildPath(CHENNAI.kathipara, [[90, 600], [0, 25], [270, 600]]);
    const cum = cumulative(shape);
    const total = cum[cum.length - 1];
    const trace = simulateDrive({ shape, cum, total }, { speed: 10, noiseM: 3, seed: 5 });
    const tr = new RouteTracker({ shape, cum, total });
    const f = new PositionFilter();
    let along = 0;
    let monotone = true;
    for (const p of trace) {
      const st = f.update(p);
      const r = tr.update([st.lng, st.lat], { t: p.t, heading: st.heading, speed: st.speed, accuracy: st.accuracy });
      if (r.along < along - 8) monotone = false;
      along = r.along;
    }
    expect(monotone).toBe(true);
    expect(along).toBeGreaterThan(total - 30);
  });

  it('flags off-route within 3 s of leaving the road', () => {
    const shape = buildPath(CHENNAI.kathipara, [[90, 1500]]);
    const cum = cumulative(shape);
    const total = cum[cum.length - 1];
    const tr = new RouteTracker({ shape, cum, total });
    let flaggedAt: number | undefined;
    let leaveAt = -1;
    for (let t = 0; t < 40; t++) {
      const onRoad = pointAt(shape, cum, t * 12);
      // after t=20 the driver turns south off the route
      let p = onRoad;
      if (t >= 20) {
        if (leaveAt < 0) leaveAt = t;
        p = destination(pointAt(shape, cum, 20 * 12), 180, (t - 20) * 12 + 5);
      }
      const r = tr.update(p, { t, heading: t >= 20 ? 180 : 90, speed: 12, accuracy: 5 });
      if (r.offRoute && flaggedAt === undefined) flaggedAt = t;
    }
    expect(flaggedAt).toBeDefined();
    expect(flaggedAt! - leaveAt).toBeLessThanOrEqual(3);
  });

  it('does not false-alarm on noisy on-route driving', () => {
    const r = parseValhalla(mixedDriveRoute());
    const trace = simulateDrive(r, { speed: 12, noiseM: 6, seed: 11 });
    const tr = new RouteTracker(r);
    const f = new PositionFilter();
    let off = false;
    for (const p of trace) {
      const st = f.update(p);
      if (tr.update([st.lng, st.lat], { t: p.t, heading: st.heading, speed: st.speed, accuracy: st.accuracy }).offRoute) off = true;
    }
    expect(off).toBe(false);
  });
});

describe('turn restrictions and one-ways (OSM semantics)', () => {
  // Modelled on a Chennai-style signed "No Right Turn" at a median-separated junction.
  const rs: Restriction[] = [
    { type: 'no_right_turn', from: 100, via: 9, to: 200 },
    { type: 'only_straight_on', from: 300, via: 10, to: 301 },
    { type: 'no_u_turn', from: 400, via: 11, to: 400, except: ['bicycle'] },
  ];
  it('no_* blocks only that turn; only_* blocks every other turn', () => {
    expect(isTurnAllowed(100, 9, 200, rs)).toBe(false);
    expect(isTurnAllowed(100, 9, 201, rs)).toBe(true);
    expect(isTurnAllowed(300, 10, 301, rs)).toBe(true);
    expect(isTurnAllowed(300, 10, 302, rs)).toBe(false);
    expect(isTurnAllowed(400, 11, 400, rs)).toBe(false);
    expect(isTurnAllowed(400, 11, 400, rs, 'bicycle')).toBe(true);
  });
  it('audits a path for illegal turns and wrong-way one-way travel', () => {
    const bad = auditPath(
      [
        { way: 100, travel: 'forward', viaNode: 9 },
        { way: 200, travel: 'backward', oneway: 'forward' },
      ],
      rs,
    );
    expect(bad.map((v) => v.kind).sort()).toEqual(['oneway', 'restriction']);
    const ok = auditPath([{ way: 100, travel: 'forward', viaNode: 9 }, { way: 201, travel: 'forward', oneway: 'forward' }], rs);
    expect(ok).toEqual([]);
  });
});

describe('missed-turn recovery', () => {
  it('picks the least time lost among legal options', () => {
    const best = chooseRecovery([
      { kind: 'uturn', distanceM: 400, timeLostS: 70, legal: true },
      { kind: 'next_left', distanceM: 250, timeLostS: 45, legal: false }, // illegal turn
      { kind: 'next_right', distanceM: 600, timeLostS: 90, legal: true },
    ])!;
    expect(best.kind).toBe('uturn');
    expect(recoveryText(best, 'en')).toBe('You missed the turn. Next option: take the next U-turn in 400 metres.');
    expect(recoveryText(best, 'ta')).toContain('யூ-டர்ன்');
    expect(recoveryText(best, 'hi')).toContain('यू-टर्न');
  });
  it('returns nothing when no legal option exists', () => {
    expect(chooseRecovery([{ kind: 'uturn', distanceM: 1, timeLostS: 1, legal: false }])).toBeUndefined();
  });
});
