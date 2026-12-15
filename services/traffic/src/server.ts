/**
 * Dhisai traffic service.
 *  - per road segment AND per direction live speeds (never mixed)         -> TrafficStore (core)
 *  - opt-in anonymous probes from the app                                  -> POST /probe
 *  - overlay of EVERY road in view (grey = "no live data" when > 10 min)   -> GET /traffic/overlay
 *  - tap a road: both directions                                           -> GET /traffic/at, /traffic/road/:id
 *  - "Current Road" bar                                                    -> GET /traffic/bar
 *  - optional third-party provider (config toggle)                         -> PROVIDER_URL / PROVIDER_ENABLED
 *
 * Privacy: probes carry no identity. We never store IPs, device ids, timestamps finer than the aggregate,
 * or traces. Only (way, segment, direction) -> recency-weighted speed lives in memory, expires after 20 min.
 */
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import {
  CONGESTION_STYLE, STALE_MS, TrafficStore, currentRoadBar, roadLabel, directionFromHeading, edgeKey, roadDetails,
  type AheadSegment, type Dir, type Congestion,
} from '../../../packages/core/src';
import { Pool } from 'pg';
import { timingSafeEqual } from 'node:crypto';
import { MONITOR_HTML, addLog, addRequest, readLogs } from './monitor';
import { RoadIndex, hasFile, loadGeojsonSeq, sampleRoads, type Road } from './roads';

// Mirror the service's own console output into the monitor as LOG / WARN / ERR rows.
for (const [fn, level] of [['log', 'info'], ['warn', 'warn'], ['error', 'error']] as const) {
  const orig = console[fn].bind(console);
  console[fn] = (...a: unknown[]) => {
    orig(...a);
    try { addLog({ level, src: 'server', msg: a.map((x) => (typeof x === 'string' ? x : x instanceof Error ? x.message : JSON.stringify(x))).join(' ') }); } catch { /* never break logging */ }
  };
}

const PORT = Number(process.env.PORT ?? 8090);
const ROADS_FILE = process.env.ROADS_FILE ?? 'data/roads/roads.geojsonl';
const BBOX = process.env.ROADS_BBOX?.split(',').map(Number) as [number, number, number, number] | undefined; // w,s,e,n
const MIN_PROBES = Number(process.env.MIN_PROBES ?? 1); // k-anonymity: raise to 3+ in production
const DEMO = process.env.DEMO === '1'; // simulated speeds so the UI can be seen with no users
const PROVIDER_ENABLED = process.env.PROVIDER_ENABLED === '1';
const PROVIDER_URL = process.env.PROVIDER_URL ?? '';
const DRIVE_ON: 'left' | 'right' = (process.env.DRIVE_ON as 'left' | 'right') ?? 'left'; // India: left

// Optional Postgres (Neon) for wrong-guidance reports. Reports carry no identity: location, what the card said, what was seen.
const pool = process.env.DATABASE_URL ? new Pool({ connectionString: process.env.DATABASE_URL, max: 3 }) : null;
const MONITOR_TOKEN = process.env.MONITOR_TOKEN ?? '';
const logHits = new Map<string, number>(); // in-memory limiter for /log, never persisted
setInterval(() => logHits.clear(), 60_000);
const hits = new Map<string, number>(); // in-memory abuse limiter, never persisted
setInterval(() => hits.clear(), 60_000);

const store = new TrafficStore();
const index = new RoadIndex();
let dataSource = 'sample';

async function init() {
  if (hasFile(ROADS_FILE)) {
    const n = await loadGeojsonSeq(ROADS_FILE, index, BBOX);
    dataSource = `${ROADS_FILE} (${n} ways)`;
  } else for (const r of sampleRoads()) index.add(r);
  if (pool) {
    await pool.query(`CREATE TABLE IF NOT EXISTS guidance_reports (
      id bigserial PRIMARY KEY, created_at timestamptz NOT NULL DEFAULT now(),
      lng double precision NOT NULL, lat double precision NOT NULL,
      junction_id text, shown text, saw text NOT NULL, status text NOT NULL DEFAULT 'new')`);
    console.log('reports: postgres ready');
  }
  console.log(`roads: ${dataSource}; demo=${DEMO}; provider=${PROVIDER_ENABLED}; minProbes=${MIN_PROBES}`);
}

// ---- demo simulation (clearly flagged to the client) -------------------------------------------
function simulate(now = Date.now()) {
  const phase = now / 60000;
  for (const r of index.roads.values()) {
    if ((r.info.wayId * 7919) % 10 < 3) continue; // ~30% of roads stay without data, to show the grey state
    for (let seg = 0; seg < r.shape.length - 1; seg++)
      for (const dir of ['fwd', 'bwd'] as Dir[]) {
        if (r.info.oneway && dir === 'bwd') continue;
        const wave = 0.5 + 0.5 * Math.sin(phase / 5 + r.info.wayId * 0.01 + seg * 0.05 + (dir === 'fwd' ? 0 : 2.1));
        store.report(edgeKey(r.info.wayId, seg, dir), Math.max(4, r.info.freeFlowKph * (0.15 + 0.9 * wave)));
      }
  }
}

// ---- third-party provider (pluggable) ----------------------------------------------------------
async function pullProvider() {
  if (!PROVIDER_ENABLED || !PROVIDER_URL) return;
  try {
    const res = await fetch(PROVIDER_URL);
    const rows = (await res.json()) as Array<{ wayId: number; seg: number; dir: Dir; speedKph: number }>;
    for (const r of rows) store.report(edgeKey(r.wayId, r.seg, r.dir), r.speedKph, 'provider');
  } catch (e) {
    console.warn('provider pull failed:', (e as Error).message);
  }
}

// ---- helpers -------------------------------------------------------------------------------------
const sizes = new WeakMap<ServerResponse, number>(); // response bytes, for the live log
const json = (res: ServerResponse, code: number, body: unknown) => {
  const out = JSON.stringify(body);
  sizes.set(res, Buffer.byteLength(out));
  res.writeHead(code, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(out), 'access-control-allow-origin': '*', 'cache-control': 'no-store' });
  res.end(out);
};
const body = (req: IncomingMessage) => new Promise<any>((resolve, reject) => {
  let b = '';
  req.on('data', (c) => { b += c; if (b.length > 1e6) reject(new Error('too large')); });
  req.on('end', () => { try { resolve(b ? JSON.parse(b) : {}); } catch (e) { reject(e); } });
});

function shown(key: string, freeFlow: number) {
  const s = store.status(key, freeFlow);
  if (s.live && s.live.n < MIN_PROBES && s.live.source === 'probe') return { ...s, congestion: 'nodata' as Congestion, live: undefined, label: 'no live data' };
  return s;
}

function labelProps(r: Road, seg: number) {
  const both = { fwd: shown(edgeKey(r.info.wayId, seg, 'fwd'), r.info.freeFlowKph), bwd: shown(edgeKey(r.info.wayId, seg, 'bwd'), r.info.freeFlowKph) };
  return { labelName: roadLabel(r.info, both, 15.5) ?? '', labelDetail: roadLabel(r.info, both, 17) ?? '' };
}

/** Group consecutive segments with the same status into one feature, per direction. */
function overlayFeatures(roads: Road[]) {
  const features: any[] = [];
  for (const r of roads) {
    const dirs: Dir[] = r.info.oneway ? ['fwd'] : ['fwd', 'bwd'];
    for (const dir of dirs) {
      let start = 0;
      let cur: ReturnType<typeof shown> | null = null;
      const flush = (end: number) => {
        if (!cur) return;
        const coords = r.shape.slice(start, end + 1);
        if (coords.length >= 2) {
          const st = CONGESTION_STYLE[cur.congestion];
          features.push({
            type: 'Feature',
            geometry: { type: 'LineString', coordinates: dir === 'fwd' ? coords : [...coords].reverse() },
            properties: {
              wayId: r.info.wayId, seg: start, dir, cong: cur.congestion, color: st.color, darkColor: st.darkColor,
              speed: cur.live ? Math.round(cur.live.speedKph) : null,
              speedLabel: cur.label, name: r.info.name ?? r.info.ref ?? '', kind: r.info.kind, lanes: r.info.lanes ?? null,
              limit: r.info.limitKph ?? null, oneway: !!r.info.oneway,
              // MapLibre line-offset: + is to the right of travel. Vehicles keep left in India.
              side: (DRIVE_ON === 'left') === (dir === 'fwd') ? -1 : 1,
              layer: r.info.kind === 'flyover' ? 1 : r.info.kind === 'underpass' ? -1 : 0,
              // one label per road (on the fwd feature) showing BOTH directions side by side
              ...(dir === 'fwd' ? labelProps(r, start) : {}),
            },
          });
        }
      };
      for (let seg = 0; seg < r.shape.length - 1; seg++) {
        const st = shown(edgeKey(r.info.wayId, seg, dir), r.info.freeFlowKph);
        if (!cur) { cur = st; start = seg; }
        else if (st.congestion !== cur.congestion) { flush(seg); cur = st; start = seg; }
      }
      flush(r.shape.length - 1);
    }
  }
  return { type: 'FeatureCollection', features };
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', 'http://x');
  const path = url.pathname.replace(/^\/traffic/, '') || '/';
  // Live request log (status, method, path without query, duration). Monitor/health traffic is flagged as noise and kept in its own small buffer.
  const t0 = performance.now();
  if (req.method !== 'OPTIONS')
    res.on('finish', () => addRequest(req.method ?? 'GET', url.pathname, res.statusCode, performance.now() - t0, sizes.get(res), req.headers['user-agent']));
  try {
    if (req.method === 'OPTIONS') return json(res, 204, {});

    // ---- log monitor: browser errors in, token-protected dashboard out ----
    if (path === '/log' && req.method === 'POST') {
      const ip = req.socket.remoteAddress ?? '?';
      logHits.set(ip, (logHits.get(ip) ?? 0) + 1);
      if ((logHits.get(ip) ?? 0) > 60) return json(res, 429, { error: 'slow down' });
      return json(res, addLog(await body(req)) ? 202 : 400, {});
    }
    if (path === '/monitor' && req.method === 'GET') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'content-length': Buffer.byteLength(MONITOR_HTML), 'cache-control': 'no-store', 'x-frame-options': 'DENY', 'x-content-type-options': 'nosniff' });
      sizes.set(res, Buffer.byteLength(MONITOR_HTML));
      return void res.end(MONITOR_HTML);
    }
    if (path === '/monitor/data' && req.method === 'GET') {
      if (!MONITOR_TOKEN) return json(res, 503, { error: 'MONITOR_TOKEN not set' });
      const got = Buffer.from((req.headers.authorization ?? '').replace(/^Bearer /, ''));
      const want = Buffer.from(MONITOR_TOKEN);
      if (got.length !== want.length || !timingSafeEqual(got, want)) return json(res, 401, { error: 'unauthorized' });
      return json(res, 200, readLogs(Number(url.searchParams.get('since')) || 0));
    }
    if (path === '/health') return json(res, 200, { ok: true });

    if (path === '/meta') return json(res, 200, { source: dataSource, simulated: DEMO, staleMs: STALE_MS, provider: PROVIDER_ENABLED, driveOn: DRIVE_ON, edges: store.size });

    // Opt-in anonymous probe: {edges:[{wayId,seg,wayBearing?,heading?,dir?,speedKph}]}. No ids, no traces stored.
    if (path === '/probe' && req.method === 'POST') {
      const b = await body(req);
      let n = 0;
      for (const e of (b.edges ?? []).slice(0, 200)) {
        const dir: Dir | undefined = e.dir ?? (e.wayBearing !== undefined && e.heading !== undefined ? directionFromHeading(e.wayBearing, e.heading) : undefined);
        if (!dir || !Number.isFinite(e.speedKph) || e.speedKph < 0 || e.speedKph > 200 || !index.roads.has(e.wayId)) continue;
        store.report(edgeKey(e.wayId, e.seg, dir), e.speedKph, 'probe');
        n++;
      }
      return json(res, 202, { accepted: n });
    }

    // "Report wrong guidance": {lng,lat,junction?,shown?,saw}. No user id, no IP stored.
    if (path === '/report' && req.method === 'POST') {
      if (!pool) return json(res, 503, { error: 'reports database not configured' });
      const ip = req.socket.remoteAddress ?? '?';
      hits.set(ip, (hits.get(ip) ?? 0) + 1);
      if ((hits.get(ip) ?? 0) > 10) return json(res, 429, { error: 'too many reports, try again in a minute' });
      const b = await body(req);
      const lng = Number(b.lng), lat = Number(b.lat);
      const saw = String(b.saw ?? '').trim().slice(0, 500);
      if (!Number.isFinite(lng) || !Number.isFinite(lat) || Math.abs(lat) > 90 || Math.abs(lng) > 180 || !saw) return json(res, 400, { error: 'lng, lat and saw are required' });
      const r = await pool.query('INSERT INTO guidance_reports (lng, lat, junction_id, shown, saw) VALUES ($1,$2,$3,$4,$5) RETURNING id', [lng, lat, b.junction ? String(b.junction).slice(0, 80) : null, b.shown ? String(b.shown).slice(0, 600) : null, saw]);
      return json(res, 201, { id: r.rows[0].id });
    }

    if (path === '/overlay') {
      const [w, s, e, n] = (url.searchParams.get('bbox') ?? '').split(',').map(Number);
      if ([w, s, e, n].some(Number.isNaN)) return json(res, 400, { error: 'bbox=w,s,e,n required' });
      return json(res, 200, overlayFeatures(index.inBbox(w, s, e, n)));
    }

    // Tap a road (or "where am I"): nearest road to a point, both directions, independent.
    if (path === '/at') {
      const lng = Number(url.searchParams.get('lng'));
      const lat = Number(url.searchParams.get('lat'));
      const hit = index.nearest([lng, lat], Number(url.searchParams.get('radius') ?? 40));
      if (!hit) return json(res, 404, { error: 'no road here' });
      const details = roadDetails(store, hit.road.info, hit.seg);
      const heading = url.searchParams.get('heading');
      const myDir = heading !== null ? directionFromHeading(hit.segBearing, Number(heading)) : undefined;
      return json(res, 200, { wayId: hit.road.info.wayId, seg: hit.seg, myDir, details, road: hit.road.info });
    }

    if (path.startsWith('/road/')) {
      const road = index.roads.get(Number(path.slice(6)));
      if (!road) return json(res, 404, { error: 'unknown way' });
      return json(res, 200, roadDetails(store, road.info, Number(url.searchParams.get('seg') ?? 0)));
    }

    // Current Road bar: the way I'm on, in my direction, and the stretch ahead on that way.
    if (path === '/bar') {
      const wayId = Number(url.searchParams.get('wayId'));
      const seg = Number(url.searchParams.get('seg') ?? 0);
      const dir = (url.searchParams.get('dir') ?? 'fwd') as Dir;
      const road = index.roads.get(wayId);
      if (!road) return json(res, 404, { error: 'unknown way' });
      const ahead: AheadSegment[] = [];
      const last = road.shape.length - 1;
      const order = dir === 'fwd' ? range(seg + 1, last) : range(seg - 1, 0, -1);
      for (const i of order) {
        const [a, b] = dir === 'fwd' ? [road.shape[i], road.shape[i + 1]] : [road.shape[i], road.shape[i - 1]];
        if (!b) continue;
        const segIdx = dir === 'fwd' ? i : i - 1;
        ahead.push({ key: edgeKey(wayId, segIdx, dir), lengthM: Math.hypot((a[0] - b[0]) * 111320 * Math.cos((a[1] * Math.PI) / 180), (a[1] - b[1]) * 110574), freeFlowKph: road.info.freeFlowKph });
      }
      const bar = currentRoadBar(store, road.info, { key: edgeKey(wayId, seg, dir) }, ahead);
      // collapse per-segment items into runs of the same congestion (compact for the UI strip)
      const runs: typeof bar.ahead = [];
      for (const a of bar.ahead) if (!runs.length || runs[runs.length - 1].congestion !== a.congestion) runs.push(a);
      return json(res, 200, { ...bar, ahead: runs, aheadM: ahead.reduce((s, a) => s + a.lengthM, 0) });
    }

    return json(res, 404, { error: 'not found' });
  } catch (e) {
    addLog({ level: 'error', src: 'traffic', msg: (e as Error).message, stack: (e as Error).stack, page: path });
    return json(res, 400, { error: (e as Error).message });
  }
});

function range(from: number, to: number, step = 1): number[] {
  const out: number[] = [];
  for (let i = from; step > 0 ? i <= to : i >= to; i += step) out.push(i);
  return out;
}

process.on('unhandledRejection', (r) => { addLog({ level: 'error', src: 'traffic', msg: 'unhandledRejection: ' + String((r as Error)?.message ?? r), stack: (r as Error)?.stack }); });

init().then(() => {
  if (DEMO) { simulate(); setInterval(simulate, 15_000); }
  if (PROVIDER_ENABLED) { pullProvider(); setInterval(pullProvider, 60_000); }
  setInterval(() => store.prune(), 60_000);
  server.listen(PORT, () => console.log(`traffic service on :${PORT}`));
});
