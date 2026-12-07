/**
 * Replay a recorded drive through the guidance engine and verify every turn prompt.
 *
 *   npm run replay -- --route route.json --trace drive.gpx [--mode auto|pedestrian|bicycle] [--lang en|ta|hi] [--verbose]
 *   npm run replay -- --demo            (built-in synthetic Chennai drive, no files needed)
 *
 * route.json = a Valhalla /route response. trace = .gpx (with <time>) or JSON [{t,lng,lat,speed?,heading?,accuracy?}].
 * Exit code 1 when any check fails, so it can run in CI against recorded drives.
 */
import { readFileSync } from 'node:fs';
import { parseGpx, parseValhalla, runReplay, simulateDrive, verifyReplay, type Mode, type Lang, type TracePoint } from '../src';
import { mixedDriveRoute } from '../test/fixtures';

const argv = process.argv.slice(2);
const opt = (n: string) => {
  const i = argv.indexOf(`--${n}`);
  return i >= 0 ? argv[i + 1] : undefined;
};
const flag = (n: string) => argv.includes(`--${n}`);

let routeJson: unknown;
let trace: TracePoint[];
if (flag('demo') || !opt('route')) {
  routeJson = mixedDriveRoute();
  const r = parseValhalla(routeJson);
  trace = simulateDrive(r, { speed: 12, noiseM: 4, seed: 42 });
  console.log('(demo: synthetic drive on the Chennai fixture route)');
} else {
  routeJson = JSON.parse(readFileSync(opt('route')!, 'utf8'));
  const p = opt('trace');
  if (!p) throw new Error('--trace is required with --route');
  const raw = readFileSync(p, 'utf8');
  trace = p.toLowerCase().endsWith('.gpx') ? parseGpx(raw) : (JSON.parse(raw) as TracePoint[]);
}

const mode = (opt('mode') ?? 'auto') as Mode;
const lang = (opt('lang') ?? 'en') as Lang;
const route = parseValhalla(routeJson);
const result = runReplay(route, trace, { mode, lang });
const hz = trace.length > 1 ? 1 / Math.max(0.1, trace[1].t - trace[0].t) : 1;
const fails = verifyReplay(route, result, { mode, hz });

console.log(`route ${(route.total / 1000).toFixed(2)} km, ${route.steps.length} manoeuvres, ${trace.length} fixes, mode ${mode}`);
for (const e of result.events) {
  console.log(
    `t=${e.t.toFixed(0).padStart(4)}s  ${e.prompt.level.padEnd(5)}  ${e.trueRemaining.toFixed(0).padStart(5)} m before  off-route ${e.offset.toFixed(0).padStart(2)} m  "${e.prompt.text}"`,
  );
}
if (result.offRouteAt !== undefined) console.log(`OFF ROUTE detected at t=${result.offRouteAt.toFixed(0)}s`);
if (fails.length) {
  console.log(`\n${fails.length} FAILURE(S):`);
  for (const f of fails) console.log(`  step ${f.stepId ?? '-'} [${f.rule}] ${f.detail}`);
  process.exit(1);
}
console.log('\nOK: every turn announced once per level, at the right distance, on the right road, never after the turn.');
