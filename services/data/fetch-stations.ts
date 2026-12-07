/**
 * Fetch + merge Chennai swap/charging stations into one normalized GeoJSON.
 *   npx tsx services/data/fetch-stations.ts
 * Sources (all legal/open):
 *   - apps/web/public/data/indofast-chennai.json  (Indofast public locator snapshot + labelled "Reported" entries)
 *   - OpenStreetMap via Overpass (ODbL)           amenity=charging_station, charging_station:battery_swapping
 *   - Open Charge Map API (CC BY 4.0)             only if OCM_API_KEY is set in .env
 * No availability numbers are produced here: batteries_* stay null (no legal live source, see docs/DATA_SOURCES.md).
 */
import { mkdirSync, readFileSync, writeFileSync, existsSync, statSync } from 'node:fs';
import { dirname } from 'node:path';

export interface Station {
  station_id: string; operator: string; name: string; address: string; area: string;
  lat: number; lng: number; type: 'swap' | 'charge'; supported_vehicles: string[]; hours: string;
  status: 'open' | 'closed' | 'unknown'; batteries_ready: number | null; batteries_total: number | null;
  last_updated: string | null; source: string; source_url: string; licence: string; confidence: string;
}

const BBOX = { s: 12.75, w: 79.95, n: 13.35, e: 80.45 }; // greater Chennai
const OUT = 'apps/web/public/data/stations-chennai.geojson';
const CACHE = 'data/cache';
const OVERPASS = ['https://z.overpass-api.de/api/interpreter', 'https://lz4.overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter', 'https://overpass.kumi.systems/api/interpreter'];

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function retry<T>(fn: () => Promise<T>, tries = 3): Promise<T> {
  let err: unknown;
  for (let i = 0; i < tries; i++) { try { return await fn(); } catch (e) { err = e; await sleep(800 * 2 ** i); } }
  throw err;
}
/** 24 h file cache so reruns do not hammer free services. */
async function cached<T>(key: string, fn: () => Promise<T>): Promise<T | null> {
  const f = `${CACHE}/${key}.json`;
  if (existsSync(f) && Date.now() - statSync(f).mtimeMs < 864e5) return JSON.parse(readFileSync(f, 'utf8'));
  try { const v = await retry(fn); mkdirSync(CACHE, { recursive: true }); writeFileSync(f, JSON.stringify(v)); return v; }
  catch (e) { console.warn(`! ${key}: ${(e as Error).message}`); return existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : null; }
}

function fromIndofast(): Station[] {
  const j = JSON.parse(readFileSync('apps/web/public/data/indofast-chennai.json', 'utf8'));
  return (j.stations ?? []).map((s: any): Station => ({
    station_id: `indofast:${s.code ?? s.id ?? s.name}`, operator: /report/i.test(s.confidence ?? '') ? 'Unconfirmed (railway report)' : 'Indofast Energy', name: s.name,
    address: s.address ?? '', area: s.area ?? '', lat: s.lat, lng: s.lng, type: 'swap', supported_vehicles: ['two-wheeler', 'three-wheeler'],
    hours: s.hours ?? '', status: /^open/i.test(s.status ?? '') ? 'open' : 'unknown', batteries_ready: null, batteries_total: s.swapUnits ?? null,
    last_updated: j.fetchedOn ?? null, source: 'Indofast public station locator (snapshot)', source_url: j.source ?? 'https://map.indofastenergy.com/',
    licence: 'Public listing; no open licence stated, contact info@indofastenergy.com before redistribution', confidence: s.confidence ?? '',
  }));
}

async function fromOsm(): Promise<Station[]> {
  const q = `[out:json][timeout:40];(node["amenity"="charging_station"](${BBOX.s},${BBOX.w},${BBOX.n},${BBOX.e});way["amenity"="charging_station"](${BBOX.s},${BBOX.w},${BBOX.n},${BBOX.e}););out center tags;`;
  const j: any = await cached('osm', () => Promise.any(OVERPASS.map(async (u) => {
    const r = await fetch(u, { method: 'POST', body: 'data=' + encodeURIComponent(q), headers: { 'content-type': 'application/x-www-form-urlencoded' }, signal: AbortSignal.timeout(45000) });
    const d: any = await r.json(); if (!Array.isArray(d.elements)) throw new Error('bad mirror'); return d;
  })));
  return (j?.elements ?? []).map((e: any): Station => {
    const t = e.tags ?? {}; const swap = t['charging_station:battery_swapping'] === 'yes' || t['charging_station:battery_swapping'] === 'only' || t.vending === 'battery_swap';
    return {
      station_id: `osm:${e.type}/${e.id}`, operator: t.operator ?? t.brand ?? t.network ?? 'Unknown', name: t.name ?? t.operator ?? t.brand ?? 'Charging station',
      address: [t['addr:housenumber'], t['addr:street']].filter(Boolean).join(' '), area: t['addr:suburb'] ?? t['addr:city'] ?? '',
      lat: e.lat ?? e.center?.lat, lng: e.lon ?? e.center?.lon, type: swap ? 'swap' : 'charge', supported_vehicles: [], hours: t.opening_hours ?? '',
      status: 'unknown', batteries_ready: null, batteries_total: null, last_updated: null, source: 'OpenStreetMap contributors',
      source_url: `https://www.openstreetmap.org/${e.type}/${e.id}`, licence: 'ODbL 1.0', confidence: 'Community-mapped',
    };
  }).filter((s: Station) => Number.isFinite(s.lat) && Number.isFinite(s.lng));
}

async function fromOcm(): Promise<Station[]> {
  const key = process.env.OCM_API_KEY; if (!key) { console.log('- Open Charge Map skipped (set OCM_API_KEY, free key from openchargemap.org)'); return []; }
  const url = `https://api.openchargemap.io/v3/poi/?output=json&countrycode=IN&boundingbox=(${BBOX.n},${BBOX.w}),(${BBOX.s},${BBOX.e})&maxresults=500&compact=true&verbose=false&key=${key}`;
  const j: any[] | null = await cached('ocm', async () => { const r = await fetch(url, { signal: AbortSignal.timeout(30000), headers: { 'user-agent': 'dhisai-map/0.1' } }); if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); });
  return (j ?? []).map((p: any): Station => ({
    station_id: `ocm:${p.ID}`, operator: p.OperatorInfo?.Title ?? 'Unknown', name: p.AddressInfo?.Title ?? 'Charging station', address: [p.AddressInfo?.AddressLine1, p.AddressInfo?.Town].filter(Boolean).join(', '),
    area: p.AddressInfo?.Town ?? '', lat: p.AddressInfo?.Latitude, lng: p.AddressInfo?.Longitude, type: 'charge', supported_vehicles: [], hours: '', status: 'unknown',
    batteries_ready: null, batteries_total: p.NumberOfPoints ?? null, last_updated: p.DateLastStatusUpdate ?? null, source: 'Open Charge Map', source_url: `https://openchargemap.org/site/poi/details/${p.ID}`,
    licence: 'CC BY 4.0 (attribution required)', confidence: 'Community-mapped',
  })).filter((s) => Number.isFinite(s.lat) && Number.isFinite(s.lng));
}

const metres = (a: Station, b: Station) => Math.hypot((a.lng - b.lng) * 111320 * Math.cos((a.lat * Math.PI) / 180), (a.lat - b.lat) * 110574);
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
/** Same operator within ~50 m, or near-identical name within 50 m = duplicate. Earlier (more trusted) sources win. */
export function dedupe(list: Station[]): Station[] {
  const out: Station[] = [];
  for (const s of list) {
    const dup = out.find((o) => metres(o, s) <= 50 && (norm(o.operator) === norm(s.operator) || norm(o.name) === norm(s.name) || norm(o.name).includes(norm(s.name)) || norm(s.name).includes(norm(o.name))));
    if (!dup) out.push(s);
  }
  return out;
}

async function main() {
  try { process.loadEnvFile('.env'); } catch { /* optional */ }
  const parts = [fromIndofast(), ...(await Promise.all([fromOsm(), fromOcm()]))];
  const merged = dedupe(parts.flat());
  const fc = { type: 'FeatureCollection', generated: new Date().toISOString(), note: 'batteries_ready is null everywhere: no legal live availability source exists. See docs/DATA_SOURCES.md.',
    features: merged.map((s) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [s.lng, s.lat] }, properties: s })) };
  mkdirSync(dirname(OUT), { recursive: true }); writeFileSync(OUT, JSON.stringify(fc));
  console.log(`wrote ${merged.length} stations -> ${OUT}  (indofast ${merged.filter((s) => s.station_id.startsWith('indofast')).length}, osm ${merged.filter((s) => s.station_id.startsWith('osm')).length}, ocm ${merged.filter((s) => s.station_id.startsWith('ocm')).length})`);
}
if (process.argv[1]?.endsWith('fetch-stations.ts')) main();
