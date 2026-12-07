import { describe, expect, it } from 'vitest';
import { analyseJunction, junctionCamera, junctionPhase, kindOf, laneAdvice, levelOf, parseTurnLanes } from '../src';
import { fiveWayJunction, plainTJunction, threeLevelJunction, untaggedForkJunction } from './fixtures';

describe('OSM tag interpretation', () => {
  it('classifies bridge/tunnel/layer', () => {
    expect(kindOf({ highway: 'primary', bridge: 'yes', layer: '1' })).toBe('flyover');
    expect(kindOf({ highway: 'primary', tunnel: 'yes' })).toBe('underpass');
    expect(kindOf({ highway: 'primary', layer: '-1' })).toBe('underpass');
    expect(kindOf({ highway: 'service' })).toBe('service');
    expect(kindOf({ highway: 'primary_link' })).toBe('ramp');
    expect(kindOf({ highway: 'primary' })).toBe('surface');
    expect(levelOf({ layer: '2' })).toBe('upper');
    expect(levelOf({ covered: 'yes' })).toBe('lower');
    expect(levelOf({})).toBe('ground');
  });
});

describe('lane guidance (turn:lanes)', () => {
  const lanes = parseTurnLanes('left|through|through|through;right');
  it('parses lanes', () => {
    expect(lanes).toHaveLength(4);
    expect(lanes[3].dirs).toEqual(['through', 'right']);
  });
  it('finds the lanes for a through movement and phrases them', () => {
    const a = laneAdvice(lanes, 'through')!;
    expect(a.indices).toEqual([1, 2, 3]);
    expect(a.text.en).toBe('Use the 3 right lanes');
  });
  it('left turn -> left lane', () => {
    expect(laneAdvice(lanes, 'left')!.text.en).toBe('Use the left lane');
  });
  it('returns null with no matching lane', () => {
    expect(laneAdvice(parseTurnLanes('left|left'), 'right')).toBeNull();
  });
});

describe('decision point: flyover / underpass / surface split (Gemini-style, Chennai)', () => {
  const j = threeLevelJunction();
  const g = analyseJunction(j, { wayIds: [1001] });

  it('is detected as a multi-level decision point', () => {
    expect(g.isDecisionPoint).toBe(true);
    expect(g.reasons).toContain('multi_level');
    expect(g.branches).toHaveLength(4); // reverse road excluded
  });

  it('highlights the flyover and marks the rest "don\'t take"', () => {
    expect(g.recommended?.kind).toBe('flyover');
    expect(g.branches.filter((b) => b.recommended)).toHaveLength(1);
    const dont = g.branches.filter((b) => b.dontTake).map((b) => b.kind).sort();
    expect(dont).toEqual(['service', 'surface', 'underpass']);
  });

  it('labels each branch with its level or side', () => {
    const labels = g.branches.map((b) => b.label);
    expect(labels).toContain('Flyover - upper level');
    expect(labels).toContain('Underpass - lower level');
    expect(labels).toContain('Surface road - ground level');
    expect(labels.some((l) => /^Service road - (left|right|centre)$/.test(l))).toBe(true);
  });

  it('speaks the required sentence with lane and sign cues', () => {
    expect(g.text.en).toMatch(/^In 600 m, keep left and take the FLYOVER \(upper road\)\./);
    expect(g.text.en).toMatch(/Do not take the .*underpass/);
    expect(g.text.en).toMatch(/Use the 3 right lanes/);
    expect(g.text.en).toMatch(/Follow signs to Guindy, Airport/);
    expect(g.text.ta).toContain('மேம்பாலம்');
    expect(g.text.hi).toContain('फ्लाईओवर');
  });

  it('high confidence with way-id route match and full level tags', () => {
    expect(g.confidence).toBe('high');
  });

  it('choosing the underpass flips the highlight', () => {
    const u = analyseJunction(j, { wayIds: [1002] });
    expect(u.recommended?.kind).toBe('underpass');
    expect(u.text.en).toMatch(/take the UNDERPASS \(lower road\)/);
    expect(u.text.en).toMatch(/Do not take the .*flyover/);
  });

  it('geometry-only route match cannot separate stacked roads -> lower confidence', () => {
    const geomRoute = j.branches[1].shape!; // route follows the underpass line
    const lowc = analyseJunction(j, { geometry: geomRoute });
    expect(lowc.confidence).not.toBe('high');
    expect(lowc.confidenceNotes.join(' ')).toMatch(/ambiguous|inferred/);
  });
});

describe('decision point: graceful degradation and non-decisions', () => {
  it('two wide-angle same-level roads are an ordinary turn, not a decision point', () => {
    const g = analyseJunction(plainTJunction(), { wayIds: [2001] });
    expect(g.isDecisionPoint).toBe(false);
  });

  it('close fork with no layer/tunnel tags still guides, at lower confidence, by side', () => {
    const g = analyseJunction(untaggedForkJunction(), { wayIds: [3002] });
    expect(g.isDecisionPoint).toBe(true);
    expect(g.confidence).not.toBe('high');
    expect(g.confidenceNotes.join(' ')).toMatch(/levels unknown/);
    expect(g.recommended?.side).toBe('right');
    expect(g.text.en).toMatch(/keep right/);
    expect(g.text.en).not.toMatch(/FLYOVER|UNDERPASS/);
  });

  it('with no route match at all it falls back to a neutral cue', () => {
    const g = analyseJunction(untaggedForkJunction());
    expect(g.recommended).toBeUndefined();
    expect(g.confidence).toBe('low');
    expect(g.text.en).toMatch(/follow the highlighted route/);
  });

  it('five-road junction asks for the mini junction diagram', () => {
    const g = analyseJunction(fiveWayJunction(), { wayIds: [4002] });
    expect(g.needsMiniDiagram).toBe(true);
    expect(g.reasons).toContain('many_roads');
  });
});

describe('junction timing and zoom', () => {
  it('card from 1 km, zoom from 400 m', () => {
    expect(junctionPhase(1500)).toBe('hidden');
    expect(junctionPhase(900)).toBe('card');
    expect(junctionPhase(300)).toBe('zoom');
    expect(junctionPhase(-5)).toBe('hidden'); // restored after passing
  });
  it('camera zooms and tilts as the junction nears, and restores the base after', () => {
    const base = { zoom: 16, pitch: 0 };
    expect(junctionCamera(800, base)).toEqual(base);
    const near = junctionCamera(50, base);
    expect(near.zoom).toBeGreaterThan(17);
    expect(near.pitch).toBeGreaterThan(15);
    expect(junctionCamera(-10, base)).toEqual(base);
  });
});
