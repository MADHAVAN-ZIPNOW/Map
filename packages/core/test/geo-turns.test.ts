import { describe, expect, it } from 'vitest';
import { angleDelta, buildPath, bearing, cumulative, haversine, projectToPolyline, decodePolyline, encodePolyline, classifyDelta, reconcile, fromValhallaType, parseValhalla } from '../src';
import { CHENNAI, falseTurnRoute, forkRoute, roundaboutRoute, uturnRoute } from './fixtures';

describe('geo', () => {
  it('measures distance and bearing', () => {
    const a = CHENNAI.kathipara;
    const b = buildPath(a, [[90, 1000]])[100];
    expect(haversine(a, b)).toBeGreaterThan(995);
    expect(haversine(a, b)).toBeLessThan(1005);
    expect(bearing(a, b)).toBeGreaterThan(89.5);
    expect(bearing(a, b)).toBeLessThan(90.5);
  });
  it('angleDelta is signed and wraps', () => {
    expect(angleDelta(350, 10)).toBe(20);
    expect(angleDelta(10, 350)).toBe(-20);
    expect(angleDelta(0, 180)).toBe(-180);
  });
  it('projects a point onto a polyline with along-road distance', () => {
    const line = buildPath(CHENNAI.kathipara, [[0, 500], [90, 500]]);
    const cum = cumulative(line);
    const p = buildPath(line[50], [[90, 5]])[1]; // 5 m east of the 500 m corner (still on the first leg's end)
    const pr = projectToPolyline(line, cum, p);
    expect(pr.along).toBeGreaterThan(498);
    expect(pr.along).toBeLessThan(508);
  });
  it('polyline6 round-trips', () => {
    const line = buildPath(CHENNAI.kathipara, [[45, 300]]);
    const back = decodePolyline(encodePolyline(line));
    expect(back.length).toBe(line.length);
    expect(haversine(back[7], line[7])).toBeLessThan(0.2);
  });
});

describe('turn classification', () => {
  it('maps angles to distinct turn types', () => {
    expect(classifyDelta(5)).toBe('continue');
    expect(classifyDelta(-35)).toBe('slight_left');
    expect(classifyDelta(40)).toBe('slight_right');
    expect(classifyDelta(-90)).toBe('left');
    expect(classifyDelta(90)).toBe('right');
    expect(classifyDelta(-140)).toBe('sharp_left');
    expect(classifyDelta(140)).toBe('sharp_right');
    expect(classifyDelta(175)).toBe('uturn');
  });
  it('geometry overrides the engine when it names the wrong turn', () => {
    expect(reconcile('right', 8)).toEqual({ type: 'continue', corrected: true });
    expect(reconcile('left', 95)).toEqual({ type: 'right', corrected: true });
    expect(reconcile('right', 85)).toEqual({ type: 'right', corrected: false });
    expect(reconcile('keep_right', 10).corrected).toBe(false); // forks are kept as the engine says
  });
  it('maps Valhalla maneuver ids', () => {
    expect(fromValhallaType(15)).toBe('left');
    expect(fromValhallaType(13)).toBe('uturn');
    expect(fromValhallaType(26)).toBe('roundabout');
    expect(fromValhallaType(23)).toBe('keep_right');
    expect(fromValhallaType(21)).toBe('exit_left');
  });
});

describe('real Chennai junction layouts', () => {
  it('false "turn right" for a bend of a few degrees becomes continue and is silent', () => {
    const r = parseValhalla(falseTurnRoute());
    const s = r.steps[1];
    expect(s.engineType).toBe('right');
    expect(Math.abs(s.angle)).toBeLessThan(20);
    expect(s.type).toBe('continue');
    expect(s.corrected).toBe(true);
    expect(s.silent).toBe(true);
    expect(r.steps[2].type).toBe('right'); // the real 90 degree turn survives
    expect(r.steps[2].angle).toBeGreaterThan(75);
  });

  it('roundabout (Anna Nagar Roundtana) exposes the exit count and says "2nd exit"', () => {
    const r = parseValhalla(roundaboutRoute());
    const s = r.steps[1];
    expect(s.type).toBe('roundabout');
    expect(s.exitNumber).toBe(2);
  });

  it('U-turn at a GST Road median opening is a U-turn drawn at 180 deg', () => {
    const r = parseValhalla(uturnRoute());
    const s = r.steps[1];
    expect(s.type).toBe('uturn');
    expect(Math.abs(s.angle)).toBe(180);
    // the road really does reverse: heading 100 m before vs 100 m after
    const before = bearing(r.shape[s.vertex - 10], r.shape[s.vertex]);
    const after = bearing(r.shape[s.vertex + 20], r.shape[s.vertex + 30]);
    expect(Math.abs(angleDelta(before, after))).toBeGreaterThan(150);
  });

  it('keep-right fork stays a fork with sign text and a small angle', () => {
    const r = parseValhalla(forkRoute());
    const s = r.steps[1];
    expect(s.type).toBe('keep_right');
    expect(s.toward).toBe('Chengalpattu');
    expect(Math.abs(s.angle)).toBeLessThan(40);
  });
});
