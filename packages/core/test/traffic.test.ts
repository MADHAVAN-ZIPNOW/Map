import { describe, expect, it } from 'vitest';
import {
  CONGESTION_STYLE, STALE_MS, TrafficStore, congestionClass, currentRoadBar, defaultFreeFlow, directionFromHeading,
  edgeKey, roadDetails, roadLabel, type RoadInfo,
} from '../src';

const road: RoadInfo = { wayId: 1001, name: 'Anna Salai', kind: 'flyover', lanes: 3, lanesFwd: 3, lanesBwd: 3, limitKph: 50, freeFlowKph: 50 };
let now = 1_000_000;
const clock = () => now;

describe('per-direction storage', () => {
  it('directions never mix: a southbound probe leaves northbound untouched', () => {
    now = 1_000_000;
    const s = new TrafficStore(clock);
    s.report(edgeKey(1001, 0, 'fwd'), 14);
    expect(s.status(edgeKey(1001, 0, 'fwd'), 50).label).toBe('14 km/h');
    expect(s.status(edgeKey(1001, 0, 'bwd'), 50).label).toBe('no live data');
    s.report(edgeKey(1001, 0, 'bwd'), 45);
    const both = s.both(1001, 0, 50);
    expect(both.fwd.congestion).toBe('heavy');
    expect(both.bwd.congestion).toBe('free');
  });
  it('derives direction from heading vs way bearing', () => {
    expect(directionFromHeading(90, 100)).toBe('fwd');
    expect(directionFromHeading(90, 270)).toBe('bwd');
    expect(directionFromHeading(350, 10)).toBe('fwd');
  });
  it('separates segments of the same way', () => {
    const s = new TrafficStore(clock);
    s.report(edgeKey(7, 0, 'fwd'), 5);
    expect(s.status(edgeKey(7, 1, 'fwd'), 40).congestion).toBe('nodata');
  });
});

describe('staleness: grey + "no live data" after 10 minutes', () => {
  it('fresh data colours, old data goes grey', () => {
    now = 5_000_000;
    const s = new TrafficStore(clock);
    const k = edgeKey(1, 0, 'fwd');
    s.report(k, 30);
    expect(s.status(k, 50).congestion).toBe('moderate');
    now += STALE_MS - 1000;
    expect(s.status(k, 50).congestion).toBe('moderate');
    now += 2000;
    const st = s.status(k, 50);
    expect(st.congestion).toBe('nodata');
    expect(st.label).toBe('no live data');
    expect(CONGESTION_STYLE.nodata.color).toBe('#9AA0A6');
  });
  it('a fresh report after a stale gap starts clean (does not blend with old speed)', () => {
    now = 9_000_000;
    const s = new TrafficStore(clock);
    const k = edgeKey(2, 0, 'bwd');
    s.report(k, 5);
    now += STALE_MS + 60_000;
    s.report(k, 48);
    expect(s.get(k)!.speedKph).toBe(48);
  });
  it('recent probes average, with the newest weighted more', () => {
    now = 2_000_000;
    const s = new TrafficStore(clock);
    const k = edgeKey(3, 0, 'fwd');
    s.report(k, 40);
    now += 60_000;
    s.report(k, 20);
    const v = s.get(k)!.speedKph;
    expect(v).toBeGreaterThan(20);
    expect(v).toBeLessThan(40);
    expect(s.get(k)!.n).toBe(2);
  });
  it('a fresher provider reading overrides probe data', () => {
    now = 3_000_000;
    const s = new TrafficStore(clock);
    const k = edgeKey(4, 0, 'fwd');
    s.report(k, 40, 'probe');
    now += 1000;
    s.report(k, 15, 'provider');
    expect(s.get(k)).toMatchObject({ speedKph: 15, source: 'provider' });
  });
  it('prune drops long-dead entries', () => {
    now = 4_000_000;
    const s = new TrafficStore(clock);
    s.report('a', 10);
    now += STALE_MS * 2 + 1;
    expect(s.prune()).toBe(1);
    expect(s.size).toBe(0);
  });
});

describe('congestion classes', () => {
  it('maps speed ratio to four classes with distinct patterns (not colour alone)', () => {
    expect(congestionClass(48, 50)).toBe('free');
    expect(congestionClass(30, 50)).toBe('moderate');
    expect(congestionClass(15, 50)).toBe('heavy');
    expect(congestionClass(5, 50)).toBe('standstill');
    const dashes = new Set(Object.values(CONGESTION_STYLE).map((s) => JSON.stringify(s.dash)));
    expect(dashes.size).toBeGreaterThanOrEqual(3);
  });
  it('default free-flow comes from maxspeed, else road class', () => {
    expect(defaultFreeFlow('primary', '60')).toBe(60);
    expect(defaultFreeFlow('primary')).toBe(50);
    expect(defaultFreeFlow('residential')).toBe(25);
  });
});

describe('road labels by zoom', () => {
  now = 1_000_000;
  const s = new TrafficStore(clock);
  s.report(edgeKey(1001, 0, 'fwd'), 22);
  const seg = s.both(1001, 0, 50);
  it('hidden when zoomed out, name only at mid zoom, full detail close in', () => {
    expect(roadLabel(road, seg, 13)).toBeNull();
    expect(roadLabel(road, seg, 15.5)).toBe('Anna Salai');
    expect(roadLabel(road, seg, 17)).toBe('Anna Salai · Flyover · 3 lanes · ▶ 22 | ◀ no live data · limit 50');
  });
  it('one-way roads show a single speed', () => {
    expect(roadLabel({ ...road, oneway: true, kind: 'underpass' }, seg, 17)).toBe('Anna Salai · Underpass · 3 lanes · now 22 km/h · limit 50');
  });
});

describe('Current Road bar', () => {
  it('reports my direction and the first bad stretch ahead', () => {
    now = 1_000_000;
    const s = new TrafficStore(clock);
    s.report('me', 44);
    s.report('a1', 46);
    s.report('a2', 14); // heavy
    s.report('a3', 5);
    const bar = currentRoadBar(s, road, { key: 'me' }, [
      { key: 'a1', lengthM: 300, freeFlowKph: 50 },
      { key: 'a2', lengthM: 300, freeFlowKph: 50 },
      { key: 'a3', lengthM: 300, freeFlowKph: 50 },
    ]);
    expect(bar.speedKph).toBe(44);
    expect(bar.congestion).toBe('free');
    expect(bar.summary).toBe('Standstill in 600 m (5 km/h)');
  });
  it('all clear / no data ahead / end of road', () => {
    now = 1_000_000;
    const s = new TrafficStore(clock);
    s.report('me', 44);
    s.report('a1', 47);
    expect(currentRoadBar(s, road, { key: 'me' }, [{ key: 'a1', lengthM: 1500, freeFlowKph: 50 }]).summary).toBe('Clear ahead for 1.5 km');
    expect(currentRoadBar(s, road, { key: 'me' }, [{ key: 'zz', lengthM: 500, freeFlowKph: 50 }]).summary).toBe('No live data ahead');
    expect(currentRoadBar(s, road, { key: 'me' }, []).summary).toBe('End of this road ahead');
  });
  it('goes grey when my own segment data is stale', () => {
    now = 1_000_000;
    const s = new TrafficStore(clock);
    s.report('me', 44);
    now += STALE_MS + 1;
    const bar = currentRoadBar(s, road, { key: 'me' }, []);
    expect(bar.congestion).toBe('nodata');
    expect(bar.speedKph).toBeUndefined();
  });
});

describe('tap a road: both directions', () => {
  it('lists each direction independently, with age', () => {
    now = 1_000_000;
    const s = new TrafficStore(clock);
    s.report(edgeKey(1001, 2, 'fwd'), 18, 'probe', now - 3 * 60_000);
    const d = roadDetails(s, road, 2, { fwd: 'Guindy', bwd: 'Teynampet' });
    expect(d.directions).toHaveLength(2);
    expect(d.directions[0]).toMatchObject({ dir: 'fwd', heading: 'towards Guindy', congestion: 'heavy', ageMin: 3, lanes: 3 });
    expect(d.directions[0].text).toBe('Heavy: 18 km/h (limit 50), 3 min ago');
    expect(d.directions[1]).toMatchObject({ dir: 'bwd', heading: 'towards Teynampet', congestion: 'nodata', text: 'No live data' });
  });
  it('one-way roads list one direction', () => {
    const s = new TrafficStore(clock);
    expect(roadDetails(s, { ...road, oneway: true }, 0).directions).toHaveLength(1);
  });
});
