import { angleDelta, projectToPolyline, cumulative, type LngLat } from './geo';
import type { Lang } from './i18n';
import { laneAdvice, parseTurnLanes, type Lane, type LaneAdvice, type Want } from './lanes';

export type Tags = Record<string, string>;

/** One road leaving the decision node, as read from OSM way tags plus its geometry. */
export interface Branch {
  id: string;
  wayId?: number;
  /** Initial bearing leaving the junction (deg). */
  bearing: number;
  /** Geometry leaving the junction (first point = junction node). Used for route matching only. */
  shape?: LngLat[];
  /** Distance along the approach where this branch leaves it (m). Branches within ~50 m of each other form one decision. */
  originOffsetM?: number;
  /** false when one-way / restrictions make the branch impossible to enter. */
  enterable?: boolean;
  tags: Tags;
}

export interface Junction {
  id: string;
  name?: string;
  location: LngLat;
  approachBearing: number;
  /** Tags of the road being driven (turn:lanes, lanes, maxspeed ...). */
  approachTags?: Tags;
  /** Distance from the driver to the junction along the route (m). */
  distanceAheadM: number;
  branches: Branch[];
}

export type RoadKind = 'flyover' | 'underpass' | 'ramp' | 'service' | 'surface';
export type RoadLevel = 'upper' | 'ground' | 'lower';
export type Side = 'left' | 'center' | 'right';

export interface RouteHint {
  /** OSM way ids the route engine will use next (Valhalla trace_attributes edge.way_id). Best signal. */
  wayIds?: number[];
  /** Route geometry beyond the junction (first ~80 m). Fallback; cannot separate stacked roads. */
  geometry?: LngLat[];
  /** Level the driver is currently on/heading to, if the engine reports it. */
  level?: RoadLevel;
}

export type Confidence = 'high' | 'medium' | 'low';

export interface BranchView {
  id: string;
  kind: RoadKind;
  level: RoadLevel;
  levelKnown: boolean;
  side: Side;
  sideOrdinal: number; // 1 = leftmost
  label: string; // "Flyover - upper level"
  detail?: string; // name / ref / destination
  recommended: boolean;
  dontTake: boolean;
  lanes?: Lane[];
  tags: Tags;
  bearing: number;
}

export interface DecisionGuidance {
  junctionId: string;
  distanceAheadM: number;
  isDecisionPoint: boolean;
  needsMiniDiagram: boolean; // 5+ roads
  reasons: Array<'multi_level' | 'close_branches' | 'many_roads'>;
  confidence: Confidence;
  confidenceNotes: string[];
  branches: BranchView[]; // forward choices, left to right
  recommended?: BranchView;
  lane?: LaneAdvice | null;
  /** Lanes of the road being driven (from turn:lanes), leftmost first - for drawing lane arrows. */
  approachLanes?: Lane[];
  signCue?: string;
  text: Record<Lang, string>;
}

export const DECISION_CARD_START_M = 1000; // show the card from here
export const JUNCTION_ZOOM_START_M = 400; // auto-zoom/tilt from here
export const CLUSTER_M = 50;

export function levelNumber(t: Tags): number | undefined {
  if (t.layer !== undefined && !Number.isNaN(Number(t.layer))) return Number(t.layer);
  if (t.level !== undefined && !Number.isNaN(Number(t.level.split(';')[0]))) return Number(t.level.split(';')[0]);
  if (t.tunnel && t.tunnel !== 'no') return -1;
  if (t.covered === 'yes') return -1;
  if (t.bridge && t.bridge !== 'no') return 1;
  return undefined;
}

export function hasLevelTags(t: Tags): boolean {
  return levelNumber(t) !== undefined;
}

export function levelOf(t: Tags): RoadLevel {
  const n = levelNumber(t) ?? 0;
  return n > 0 ? 'upper' : n < 0 ? 'lower' : 'ground';
}

export function kindOf(t: Tags): RoadKind {
  const hw = t.highway ?? '';
  const n = levelNumber(t) ?? 0;
  if (n < 0 || (t.tunnel && t.tunnel !== 'no')) return 'underpass';
  if (n > 0 || (t.bridge && t.bridge !== 'no')) return 'flyover';
  if (hw.endsWith('_link')) return 'ramp';
  if (hw === 'service') return 'service';
  return 'surface';
}

const KIND_EN: Record<RoadKind, string> = {
  flyover: 'Flyover', underpass: 'Underpass', ramp: 'Ramp', service: 'Service road', surface: 'Surface road',
};
const LEVEL_EN: Record<RoadLevel, string> = { upper: 'upper level', ground: 'ground level', lower: 'lower level' };
const SIDE_EN: Record<Side, string> = { left: 'left', center: 'centre', right: 'right' };

function pairClose(a: Branch, b: Branch): boolean {
  const da = a.originOffsetM ?? 0;
  const db = b.originOffsetM ?? 0;
  return Math.abs(da - db) <= CLUSTER_M;
}

/** Pick the branch the route will take. wayId match > explicit geometry match. */
export function selectRouteBranch(
  fwd: Branch[],
  hint: RouteHint | undefined,
): { branch?: Branch; ambiguous: boolean; method: 'wayId' | 'geometry' | 'none' } {
  if (!hint) return { ambiguous: true, method: 'none' };
  if (hint.wayIds?.length) {
    const hit = fwd.filter((b) => b.wayId !== undefined && hint.wayIds!.includes(b.wayId));
    if (hit.length === 1) return { branch: hit[0], ambiguous: false, method: 'wayId' };
  }
  if (hint.geometry && hint.geometry.length > 1) {
    const g = hint.geometry;
    const cum = cumulative(g);
    const scored = fwd
      .filter((b) => b.shape && b.shape.length > 1)
      .map((b) => {
        const pts = [20, 40, 60].map((d) => {
          const sh = b.shape!;
          const c = cumulative(sh);
          const idx = c.findIndex((x) => x >= d);
          return sh[idx < 0 ? sh.length - 1 : idx];
        });
        const dist = pts.reduce((s, p) => s + projectToPolyline(g, cum, p).offset, 0) / pts.length;
        return { b, dist };
      })
      .sort((x, y) => x.dist - y.dist);
    if (scored.length) {
      let ambiguous = scored.length > 1 && scored[1].dist - scored[0].dist < 3;
      // stacked roads (different levels, same corridor) cannot be separated by plan geometry
      if (scored.length > 1 && hasMultipleLevels(scored.map((s) => s.b)) && scored[1].dist < 12) ambiguous = true;
      return { branch: scored[0].b, ambiguous, method: 'geometry' };
    }
  }
  return { ambiguous: true, method: 'none' };
}

function hasMultipleLevels(bs: Branch[]): boolean {
  return new Set(bs.map((b) => levelOf(b.tags))).size > 1;
}

function wantOf(deltaDeg: number): Want {
  const a = Math.abs(deltaDeg);
  if (a <= 12) return 'through';
  return deltaDeg > 0 ? (a <= 45 ? 'slight_right' : 'right') : a <= 45 ? 'slight_left' : 'left';
}

/**
 * Decide whether the junction ahead is a decision point and build the guidance for it.
 * Complex = 2+ enterable roads ahead that leave the approach within CLUSTER_M of each other and either
 * sit on different levels or within 40 degrees of each other.
 */
export function analyseJunction(j: Junction, hint?: RouteHint): DecisionGuidance {
  const fwd = j.branches
    .filter((b) => b.enterable !== false)
    .filter((b) => Math.abs(angleDelta(j.approachBearing, b.bearing)) <= 80)
    .sort((a, b) => angleDelta(j.approachBearing, a.bearing) - angleDelta(j.approachBearing, b.bearing));

  const reasons: DecisionGuidance['reasons'] = [];
  const multiLevel = hasMultipleLevels(fwd);
  let close = false;
  for (let i = 0; i < fwd.length; i++)
    for (let k = i + 1; k < fwd.length; k++) {
      const sepAngle = Math.abs(angleDelta(fwd[i].bearing, fwd[k].bearing));
      if (pairClose(fwd[i], fwd[k]) && (sepAngle <= 40 || levelOf(fwd[i].tags) !== levelOf(fwd[k].tags))) close = true;
    }
  const manyRoads = j.branches.length >= 5;
  if (fwd.length >= 2 && multiLevel && close) reasons.push('multi_level');
  if (fwd.length >= 2 && close) reasons.push('close_branches');
  if (manyRoads) reasons.push('many_roads');
  const isDecisionPoint = fwd.length >= 2 && close;

  const pick = selectRouteBranch(fwd, hint);
  const ordinalOf = (b: Branch) => fwd.indexOf(b) + 1;
  const sideOfIdx = (i: number): Side =>
    fwd.length === 1 ? 'center' : i === 0 ? 'left' : i === fwd.length - 1 ? 'right' : 'center';

  const anyLevelData = fwd.some((b) => hasLevelTags(b.tags));
  const views: BranchView[] = fwd.map((b, i) => {
    const kind = kindOf(b.tags);
    const levelKnown = hasLevelTags(b.tags) || (anyLevelData && kind === 'surface');
    const level = levelOf(b.tags);
    const side = sideOfIdx(i);
    const detail = b.tags.destination ?? b.tags.ref ?? b.tags.name;
    const where = kind === 'flyover' || kind === 'underpass' ? LEVEL_EN[level] : SIDE_EN[side];
    const rec = pick.branch === b;
    return {
      id: b.id,
      kind,
      level,
      levelKnown,
      side,
      sideOrdinal: ordinalOf(b),
      label: `${KIND_EN[kind]} - ${kind === 'surface' && anyLevelData ? LEVEL_EN.ground : where}`,
      detail,
      recommended: rec,
      dontTake: !rec && pick.branch !== undefined,
      lanes: b.tags['turn:lanes'] ? parseTurnLanes(b.tags['turn:lanes']) : undefined,
      tags: b.tags,
      bearing: b.bearing,
    };
  });
  const rec = views.find((v) => v.recommended);

  // ---- confidence ----
  const notes: string[] = [];
  let score = 3;
  if (pick.method === 'none') { score -= 2; notes.push('route branch unknown'); }
  else if (pick.method === 'geometry') { score -= 1; notes.push('route branch inferred from geometry'); }
  if (pick.ambiguous && pick.method !== 'none') { score -= 1; notes.push('route branch ambiguous'); }
  if (multiLevel || fwd.some((b) => hasLevelTags(b.tags))) {
    // untagged roads default to ground level in OSM, so they do not lower confidence when others are tagged
  } else if (isDecisionPoint) { score -= 1; notes.push('no layer/bridge/tunnel tags - levels unknown'); }
  const confidence: Confidence = score >= 3 ? 'high' : score === 2 ? 'medium' : 'low';

  // ---- lanes ----
  let lane: LaneAdvice | null | undefined;
  // turn:lanes is tagged on the road you are approaching on
  const lanes = j.approachTags?.['turn:lanes'] ? parseTurnLanes(j.approachTags['turn:lanes']) : undefined;
  if (lanes && rec) lane = laneAdvice(lanes, wantOf(angleDelta(j.approachBearing, rec.bearing)));

  // ---- sign cue ----
  const signSrc = rec?.tags.destination ?? rec?.tags['destination:ref'] ?? rec?.tags.ref;
  const signCue = signSrc ? signSrc.replace(/;/g, ', ') : undefined;

  const g: DecisionGuidance = {
    junctionId: j.id,
    distanceAheadM: j.distanceAheadM,
    isDecisionPoint,
    needsMiniDiagram: manyRoads,
    reasons,
    confidence,
    confidenceNotes: notes,
    branches: views,
    recommended: rec,
    lane,
    approachLanes: lanes,
    signCue,
    text: { en: '', ta: '', hi: '' },
  };
  g.text = {
    en: decisionText(g, 'en'),
    ta: decisionText(g, 'ta'),
    hi: decisionText(g, 'hi'),
  };
  return g;
}

const KIND_L: Record<Lang, Record<RoadKind, string>> = {
  en: { flyover: 'FLYOVER (upper road)', underpass: 'UNDERPASS (lower road)', ramp: 'RAMP', service: 'SERVICE ROAD', surface: 'SURFACE ROAD (ground level)' },
  ta: { flyover: 'மேம்பாலம் (மேல் சாலை)', underpass: 'சுரங்கப்பாதை (கீழ் சாலை)', ramp: 'சரிவுப்பாதை', service: 'சர்வீஸ் சாலை', surface: 'தரைச்சாலை' },
  hi: { flyover: 'फ्लाईओवर (ऊपरी सड़क)', underpass: 'अंडरपास (निचली सड़क)', ramp: 'रैंप', service: 'सर्विस रोड', surface: 'सतही सड़क (ज़मीन का स्तर)' },
};
const KIND_PLAIN: Record<Lang, Record<RoadKind, string>> = {
  en: { flyover: 'flyover', underpass: 'underpass', ramp: 'ramp', service: 'service road', surface: 'surface road' },
  ta: { flyover: 'மேம்பாலம்', underpass: 'சுரங்கப்பாதை', ramp: 'சரிவுப்பாதை', service: 'சர்வீஸ் சாலை', surface: 'தரைச்சாலை' },
  hi: { flyover: 'फ्लाईओवर', underpass: 'अंडरपास', ramp: 'रैंप', service: 'सर्विस रोड', surface: 'सतही सड़क' },
};
const SIDE_L: Record<Lang, Record<Side, string>> = {
  en: { left: 'keep left', center: 'stay in the middle', right: 'keep right' },
  ta: { left: 'இடதுபுறமாகச் செல்லுங்கள்', center: 'நடுவில் செல்லுங்கள்', right: 'வலதுபுறமாகச் செல்லுங்கள்' },
  hi: { left: 'बाएं रहें', center: 'बीच में रहें', right: 'दाएं रहें' },
};

export function decisionText(g: DecisionGuidance, lang: Lang): string {
  const rec = g.recommended;
  const dist = g.distanceAheadM >= 950 ? `${Math.round(g.distanceAheadM / 100) / 10} km` : `${Math.round(g.distanceAheadM / 50) * 50} m`;
  const head = { en: `In ${dist}`, ta: `${dist} தொலைவில்`, hi: `${dist} आगे` }[lang];
  if (!rec) {
    const fallback = { en: 'Several roads ahead split close together - follow the highlighted route', ta: 'முன்னால் பல சாலைகள் பிரிகின்றன - குறிக்கப்பட்ட பாதையைப் பின்பற்றுங்கள்', hi: 'आगे कई सड़कें पास-पास बंट रही हैं - हाइलाइट किए रास्ते पर चलें' }[lang];
    return `${head}, ${fallback}.`;
  }
  const side = SIDE_L[lang][rec.side];
  const lowLevelInfo = rec.levelKnown;
  const kindWord = lowLevelInfo ? KIND_L[lang][rec.kind] : '';
  const others = g.branches.filter((b) => b.dontTake && b.levelKnown).map((b) => KIND_PLAIN[lang][b.kind]);
  const uniq = [...new Set(others.filter((o) => o !== KIND_PLAIN[lang][rec.kind]))];
  let s: string;
  if (lang === 'en') {
    s = `${head}, ${side}${kindWord ? ` and take the ${kindWord}` : ''}.`;
    if (uniq.length) s += ` Do not take the ${uniq.join(' or the ')}.`;
    if (g.confidence === 'low') s = s.replace(`${head}, `, `${head}, (best guess) `);
  } else if (lang === 'ta') {
    s = `${head}, ${side}${kindWord ? `, ${kindWord} வழியாகச் செல்லுங்கள்` : ''}.`;
    if (uniq.length) s += ` ${uniq.join(', ')} வழியாகச் செல்ல வேண்டாம்.`;
  } else {
    s = `${head}, ${side}${kindWord ? `, ${kindWord} लें` : ''}।`;
    if (uniq.length) s += ` ${uniq.join(' या ')} न लें।`;
  }
  if (g.lane?.text[lang]) s += ` ${g.lane.text[lang]}.`;
  if (g.signCue) s += { en: ` Follow signs to ${g.signCue}.`, ta: ` ${g.signCue} பலகைகளைப் பின்பற்றுங்கள்.`, hi: ` ${g.signCue} के साइन का पालन करें।` }[lang];
  return s;
}

/** Whether the card should be on screen / the map should be in junction-zoom at this distance. */
export function junctionPhase(distanceAheadM: number): 'hidden' | 'card' | 'zoom' {
  if (distanceAheadM < 0 || distanceAheadM > DECISION_CARD_START_M) return 'hidden';
  return distanceAheadM <= JUNCTION_ZOOM_START_M ? 'zoom' : 'card';
}

/** Camera targets for Junction Zoom: zoom in and tilt as the driver closes in. */
export function junctionCamera(distanceAheadM: number, base: { zoom: number; pitch: number }): { zoom: number; pitch: number } {
  const phase = junctionPhase(distanceAheadM);
  if (phase !== 'zoom') return base;
  const k = 1 - Math.max(0, distanceAheadM) / JUNCTION_ZOOM_START_M; // 0 far .. 1 at junction
  return { zoom: base.zoom + 1.6 * k, pitch: Math.min(70, base.pitch + 25 * k) };
}
