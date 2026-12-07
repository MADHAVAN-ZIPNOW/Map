import { describe, expect, it } from 'vitest';
import { Announcer, annotateLandmarks, annotateOrdinals, compose, parseValhalla, stepSentence, thresholds } from '../src';
import { closeDoubleTurnRoute, forkRoute, makeTrip, mixedDriveRoute, roundaboutRoute, uturnRoute, VT, CHENNAI } from './fixtures';
import { buildPath } from '../src';

function drive(ann: Announcer, from: number, to: number, speed: number, step = 5) {
  const out: ReturnType<Announcer['update']> = [];
  for (let s = from; s <= to; s += step) out.push(...ann.update(s, speed));
  return out;
}

describe('thresholds scale with speed and mode', () => {
  it('car: ~1 km / ~200 m / ~50 m at city speed, bounded', () => {
    const t = thresholds('auto', 14);
    expect(t.early).toBeGreaterThanOrEqual(500);
    expect(t.early).toBeLessThanOrEqual(1000);
    expect(t.main).toBeGreaterThanOrEqual(200);
    expect(t.main).toBeLessThanOrEqual(300);
    expect(t.final).toBeGreaterThanOrEqual(50);
    expect(t.final).toBeLessThanOrEqual(80);
    expect(thresholds('auto', 30).early).toBe(1000);
    expect(thresholds('auto', 3).early).toBe(500);
  });
  it('walking uses much shorter distances', () => {
    const w = thresholds('pedestrian', 1.4);
    expect(w).toEqual({ early: 150, main: 60, final: 20 });
  });
});

describe('announcer', () => {
  it('speaks early, main and final exactly once each, in order', () => {
    const r = parseValhalla(forkRoute());
    const ann = new Announcer(r);
    const prompts = drive(ann, 0, 1000, 14);
    const forStep = prompts.filter((p) => p.stepId === 1);
    expect(forStep.map((p) => p.level)).toEqual(['early', 'main', 'final']);
    const th = thresholds('auto', 14);
    expect(forStep[0].remaining).toBeLessThanOrEqual(th.early);
    expect(forStep[0].remaining).toBeGreaterThan(th.early - 10);
    expect(forStep[1].remaining).toBeLessThanOrEqual(th.main);
    expect(forStep[2].remaining).toBeLessThanOrEqual(th.final);
    expect(forStep[0].text).toMatch(/keep right at the fork/i);
    expect(forStep[0].text).toMatch(/towards Chengalpattu|onto GST Road/);
  });

  it('never announces a turn after it has been passed', () => {
    const r = parseValhalla(forkRoute());
    const ann = new Announcer(r);
    // first position update is already past the fork
    const p = ann.update(r.steps[1].distAlong + 30, 14);
    expect(p.filter((x) => x.stepId === 1)).toEqual([]);
  });

  it('does not backfill early/main when first seen close to the turn', () => {
    const r = parseValhalla(forkRoute());
    const ann = new Announcer(r);
    const p = ann.update(r.steps[1].distAlong - 60, 14);
    expect(p).toHaveLength(1);
    expect(p[0].level).toBe('main');
  });

  it('uses road distance: a position far in a straight line but near along the road is still "far"', () => {
    // the route curls, so the straight-line distance to the turn is short while the road distance is long
    const shape = buildPath(CHENNAI.kathipara, [[0, 400], [90, 150], [180, 400], [90, 400], [0, 300]]);
    const trip = makeTrip(shape, [
      { type: VT.START, atM: 0, street: 'A' },
      { type: VT.LEFT, atM: 1350, street: 'B' },
      { type: VT.ARRIVE, atM: 1650 },
    ]);
    const r = parseValhalla(trip);
    const ann = new Announcer(r);
    // at along=300 the turn vertex is ~1000 m away along the road -> early not yet triggered at 40 s * 14 m/s = 560 m
    expect(ann.update(300, 14)).toEqual([]);
  });

  it('close double turn: one combined prompt, then only a final prompt for the second', () => {
    const r = parseValhalla(closeDoubleTurnRoute());
    expect(r.steps[1].then?.id).toBe(2);
    expect(r.steps[2].chained).toBe(true);
    const ann = new Announcer(r);
    const prompts = drive(ann, 0, 800, 14);
    const first = prompts.filter((p) => p.stepId === 1);
    const second = prompts.filter((p) => p.stepId === 2);
    expect(first.some((p) => /then immediately turn right/i.test(p.text))).toBe(true);
    expect(second.map((p) => p.level)).toEqual(['final']);
  });

  it('walking: prompts fire at 150/60/20 m', () => {
    const r = parseValhalla(uturnRoute());
    const ann = new Announcer(r, { mode: 'pedestrian', lang: 'en' });
    const p = drive(ann, 600, 810, 1.4, 1).filter((x) => x.stepId === 1);
    expect(p.map((x) => x.level)).toEqual(['early', 'main', 'final']);
    expect(p[0].remaining).toBeLessThanOrEqual(150);
    expect(p[0].remaining).toBeGreaterThan(140);
  });

  it('whole drive: every turn announced once per level, in order', () => {
    const r = parseValhalla(mixedDriveRoute());
    const ann = new Announcer(r);
    const prompts = drive(ann, 0, r.total, 12);
    const keys = prompts.map((p) => `${p.stepId}:${p.level}`);
    expect(new Set(keys).size).toBe(keys.length);
    const ids = prompts.map((p) => p.stepId);
    expect([...ids].sort((a, b) => a - b)).toEqual(ids);
    for (const s of r.steps.filter((s) => !s.silent)) expect(keys).toContain(`${s.id}:final`);
  });
});

describe('wording', () => {
  it('step list sentences are localised and use the checked turn type', () => {
    const r = parseValhalla(closeDoubleTurnRoute());
    expect(stepSentence(r.steps[1], 'en')).toBe('Turn left onto Pondy Bazaar Road');
    expect(stepSentence(r.steps[2], 'ta')).toContain('வலதுபுறம்');
    expect(stepSentence(r.steps[3], 'hi')).toContain('गंतव्य');
  });
  it('roundabout: "take the 2nd exit"', () => {
    const r = parseValhalla(roundaboutRoute());
    expect(compose(r.steps[1], 'main', 200, 'en')).toBe('In 200 metres, at the roundabout, take the 2nd exit onto 3rd Avenue');
    expect(compose(r.steps[1], 'main', 200, 'ta')).toContain('2-வது');
    expect(compose(r.steps[1], 'main', 200, 'hi')).toContain('2वां');
  });
  it('final prompt is "Now, ..." and names the street', () => {
    const r = parseValhalla(closeDoubleTurnRoute());
    expect(compose(r.steps[2], 'final', 40, 'en')).toBe('Now, turn right onto Thanikachalam Road');
  });
  it('2nd/3rd side-road counting and "ignore side roads"', () => {
    const r = parseValhalla(closeDoubleTurnRoute());
    const turnAt = r.steps[1].distAlong;
    annotateOrdinals(r.steps, [
      { along: turnAt - 120, left: true, right: false },
      { along: turnAt - 60, left: false, right: true },
    ]);
    expect(r.steps[1].ordinal).toEqual({ n: 2, side: 'left' }); // one earlier left side road -> the 2nd left
    expect(compose(r.steps[1], 'main', 200, 'en')).toMatch(/take the 2nd left/);
    // the right turn: one earlier right side road? that one is 60 m before step1, not before step 2's window start
  });
  it('landmark cue is spoken on the early/main prompt but not the final one', () => {
    const r = parseValhalla(forkRoute());
    annotateLandmarks(r.steps, [{ kind: 'fuel', name: '', along: r.steps[1].distAlong - 10 }]);
    expect(compose(r.steps[1], 'main', 200, 'en')).toMatch(/at the petrol bunk/);
    expect(compose(r.steps[1], 'final', 40, 'en')).not.toMatch(/petrol/);
  });
});
