import { compose, type Lang, type Level } from './i18n';
import type { Route, Step } from './route';

export type Mode = 'auto' | 'motorcycle' | 'bicycle' | 'pedestrian';

export interface Thresholds {
  early: number;
  main: number;
  final: number;
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** Prompt distances (metres along the road), scaled to speed and travel mode. */
export function thresholds(mode: Mode, speedMps: number): Thresholds {
  const v = Math.max(speedMps, 3);
  switch (mode) {
    case 'pedestrian':
      return { early: 150, main: 60, final: 20 };
    case 'bicycle':
      return { early: 300, main: 100, final: 30 };
    default: {
      const early = clamp(v * 40, 500, 1000); // ~40 s ahead, 500 m .. 1 km
      const main = clamp(v * 12, 200, 300); // ~12 s ahead, 200 m at city speeds
      const final = clamp(v * 4, 50, 80); // ~4 s ahead, 50 m at city speeds
      return { early, main: Math.min(main, early - 100), final: Math.min(final, main - 50) };
    }
  }
}

export interface Prompt {
  stepId: number;
  step: Step;
  level: Level;
  remaining: number; // metres along the road, at the moment of the prompt
  text: string;
  lang: Lang;
}

const LEVELS: Level[] = ['early', 'main', 'final'];

/**
 * Stateful prompt scheduler. Feed it the map-matched distance along the route (never straight-line
 * distance) and speed. It speaks each level at most once per step, only for the nearest upcoming step,
 * and never after the step has been passed.
 */
export class Announcer {
  private fired = new Map<number, Set<Level>>();
  private cursor = 0;

  constructor(
    private route: Route,
    private opts: { mode: Mode; lang: Lang } = { mode: 'auto', lang: 'en' },
  ) {}

  setLang(lang: Lang) {
    this.opts = { ...this.opts, lang };
  }

  reset(along = 0) {
    this.fired.clear();
    this.cursor = this.route.steps.findIndex((s) => s.distAlong > along);
    if (this.cursor < 0) this.cursor = this.route.steps.length;
  }

  /** The step the driver is currently approaching (for the HUD). */
  get next(): Step | undefined {
    return this.route.steps[this.cursor];
  }

  update(along: number, speedMps: number): Prompt[] {
    const out: Prompt[] = [];
    const steps = this.route.steps;
    const th = thresholds(this.opts.mode, speedMps);
    while (this.cursor < steps.length) {
      const step = steps[this.cursor];
      const rem = step.distAlong - along;
      if (step.silent || rem <= 0) {
        this.cursor++; // silent, or already passed: never announce late
        continue;
      }
      if (rem > th.early) break;
      const level: Level = rem <= th.final ? 'final' : rem <= th.main ? 'main' : 'early';
      const done = this.fired.get(step.id) ?? new Set<Level>();
      if (!done.has(level)) {
        // mark this and every earlier level as spoken so nothing "backfills"
        for (const l of LEVELS.slice(0, LEVELS.indexOf(level) + 1)) done.add(l);
        this.fired.set(step.id, done);
        // a chained step is already covered by the previous prompt; only its final prompt speaks
        if (!(step.chained && level !== 'final')) {
          out.push({
            stepId: step.id,
            step,
            level,
            remaining: rem,
            text: compose(step, level, rem, this.opts.lang),
            lang: this.opts.lang,
          });
        }
      }
      break; // only the nearest actionable step may speak
    }
    return out;
  }
}
