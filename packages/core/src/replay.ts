import { Announcer, thresholds, type Mode, type Prompt } from './announcer';
import { bearing, pointAt, type LngLat } from './geo';
import type { Lang } from './i18n';
import { PositionFilter } from './kalman';
import type { Route } from './route';
import { RouteTracker } from './tracker';

export interface TracePoint {
  t: number; // seconds
  lng: number;
  lat: number;
  speed?: number;
  heading?: number;
  accuracy?: number;
}

export interface ReplayEvent {
  t: number;
  prompt: Prompt;
  along: number;
  offset: number;
  position: LngLat;
  speed: number;
  /** Distance still to travel to the manoeuvre, measured on the route at the moment of the prompt. */
  trueRemaining: number;
}

export interface ReplayResult {
  events: ReplayEvent[];
  offRouteAt?: number;
  maxOffset: number;
}

export function runReplay(route: Route, trace: TracePoint[], opts: { mode?: Mode; lang?: Lang } = {}): ReplayResult {
  const mode = opts.mode ?? 'auto';
  const filter = new PositionFilter();
  const tracker = new RouteTracker(route);
  const ann = new Announcer(route, { mode, lang: opts.lang ?? 'en' });
  const events: ReplayEvent[] = [];
  let offRouteAt: number | undefined;
  let maxOffset = 0;
  for (const p of trace) {
    const st = filter.update({ lng: p.lng, lat: p.lat, t: p.t, speed: p.speed, heading: p.heading, accuracy: p.accuracy });
    const tr = tracker.update([st.lng, st.lat], { t: p.t, heading: st.heading, speed: st.speed, accuracy: st.accuracy });
    maxOffset = Math.max(maxOffset, tr.offset);
    if (tr.offRoute && offRouteAt === undefined) offRouteAt = p.t;
    for (const prompt of ann.update(tr.along, st.speed))
      events.push({
        t: p.t, prompt, along: tr.along, offset: tr.offset, position: tr.snapped, speed: st.speed,
        trueRemaining: prompt.step.distAlong - tr.along,
      });
  }
  return { events, offRouteAt, maxOffset };
}

export interface Failure {
  stepId?: number;
  rule: string;
  detail: string;
}

/**
 * Checks a replay against the route: every actionable step gets exactly one final prompt, no level repeats,
 * nothing is spoken after the turn is passed, each prompt fires near its scaled distance, and each is
 * delivered while the driver is on the road leading up to the right turn.
 */
export function verifyReplay(route: Route, result: ReplayResult, opts: { mode?: Mode; hz?: number } = {}): Failure[] {
  const mode = opts.mode ?? 'auto';
  const hz = opts.hz ?? 1;
  const fails: Failure[] = [];
  const actionable = route.steps.filter((s) => !s.silent);
  const seen = new Map<string, number>();
  let lastStep = -1;
  for (const e of result.events) {
    const key = `${e.prompt.stepId}:${e.prompt.level}`;
    seen.set(key, (seen.get(key) ?? 0) + 1);
    const step = e.prompt.step;
    const th = thresholds(mode, e.speed);
    const tol = e.speed / hz + 25;
    if (e.trueRemaining < -5) fails.push({ stepId: step.id, rule: 'after-pass', detail: `announced ${(-e.trueRemaining).toFixed(0)} m after the turn` });
    if (e.trueRemaining > th[e.prompt.level] + tol)
      fails.push({ stepId: step.id, rule: 'too-early', detail: `${e.prompt.level} at ${e.trueRemaining.toFixed(0)} m, limit ${th[e.prompt.level].toFixed(0)} m` });
    const prev = route.steps[step.id - 1];
    const approachLen = step.distAlong - (prev ? prev.distAlong : 0);
    if (approachLen > th[e.prompt.level] + 50 && e.trueRemaining < th[e.prompt.level] - tol)
      fails.push({ stepId: step.id, rule: 'too-late', detail: `${e.prompt.level} at ${e.trueRemaining.toFixed(0)} m, expected near ${th[e.prompt.level].toFixed(0)} m` });
    if (e.offset > 25) fails.push({ stepId: step.id, rule: 'wrong-road', detail: `prompt delivered ${e.offset.toFixed(0)} m off the route` });
    if (prev && !prev.silent && e.along < prev.distAlong - 5)
      fails.push({ stepId: step.id, rule: 'wrong-road', detail: `prompt delivered before previous manoeuvre ${prev.id} was reached` });
    if (step.id < lastStep) fails.push({ stepId: step.id, rule: 'order', detail: 'prompts out of order' });
    lastStep = Math.max(lastStep, step.id);
    if (step.street && e.prompt.lang === 'en' && !e.prompt.text.includes(step.street) && !step.then && !step.ordinal)
      fails.push({ stepId: step.id, rule: 'street-name', detail: `text lacks street "${step.street}"` });
  }
  for (const [k, n] of seen) if (n > 1) fails.push({ rule: 'repeat', detail: `prompt ${k} spoken ${n} times` });
  for (const s of actionable) {
    if (!seen.has(`${s.id}:final`) && result.offRouteAt === undefined)
      fails.push({ stepId: s.id, rule: 'missing', detail: `no final prompt for step ${s.id} (${s.type})` });
  }
  return fails;
}

// ---- synthetic drives (tests / demo) -------------------------------------------------------------

function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function gauss(r: () => number) {
  return Math.sqrt(-2 * Math.log(r() || 1e-9)) * Math.cos(2 * Math.PI * r());
}

/** Drive the route at constant speed with GPS noise. Deterministic for a given seed. */
export function simulateDrive(
  route: Pick<Route, 'shape' | 'cum' | 'total'>,
  o: { speed: number; hz?: number; noiseM?: number; seed?: number; startAlong?: number; endAlong?: number },
): TracePoint[] {
  const hz = o.hz ?? 1;
  const noise = o.noiseM ?? 3;
  const r = rng(o.seed ?? 1);
  const out: TracePoint[] = [];
  const end = o.endAlong ?? route.total;
  let s = o.startAlong ?? 0;
  for (let t = 0; s <= end; t += 1 / hz, s += o.speed / hz) {
    const p = pointAt(route.shape, route.cum, s);
    const ahead = pointAt(route.shape, route.cum, Math.min(route.total, s + 5));
    const behind = pointAt(route.shape, route.cum, Math.max(0, s - 5));
    const heading = bearing(behind, ahead);
    const dx = (gauss(r) * noise) / 111320 / Math.cos((p[1] * Math.PI) / 180);
    const dy = (gauss(r) * noise) / 110574;
    out.push({ t, lng: p[0] + dx, lat: p[1] + dy, speed: o.speed + gauss(r) * 0.3, heading: heading + gauss(r) * 3, accuracy: noise * 1.5 });
  }
  return out;
}

export function parseGpx(xml: string): TracePoint[] {
  const pts: TracePoint[] = [];
  const re = /<trkpt[^>]*lat="([-\d.]+)"[^>]*lon="([-\d.]+)"[^>]*>([\s\S]*?)<\/trkpt>/g;
  let m: RegExpExecArray | null;
  let t0: number | undefined;
  while ((m = re.exec(xml))) {
    const time = /<time>([^<]+)<\/time>/.exec(m[3]);
    const speed = /<speed>([-\d.]+)<\/speed>/.exec(m[3]);
    const ms = time ? Date.parse(time[1]) : NaN;
    if (t0 === undefined && !Number.isNaN(ms)) t0 = ms;
    pts.push({
      lat: Number(m[1]), lng: Number(m[2]),
      t: Number.isNaN(ms) ? pts.length : (ms - (t0 ?? ms)) / 1000,
      speed: speed ? Number(speed[1]) : undefined,
    });
  }
  // derive speed/heading when the GPX has none
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    const dt = Math.max(0.1, b.t - a.t);
    const d = Math.hypot((b.lng - a.lng) * 111320 * Math.cos((a.lat * Math.PI) / 180), (b.lat - a.lat) * 110574);
    if (b.speed === undefined) b.speed = d / dt;
    if (b.heading === undefined && d > 1) b.heading = bearing([a.lng, a.lat], [b.lng, b.lat]);
  }
  return pts;
}
