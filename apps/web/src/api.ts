/**
 * Backend access with automatic fallback.
 * 1) Your own stack through the gateway (Martin tiles, Valhalla, Nominatim) when it is running.
 * 2) Free public services, DEV ONLY, so the app is usable before you have built the local data:
 *      tiles   OpenFreeMap (OpenMapTiles schema, no key)
 *      search  Photon (komoot, built for autocomplete)
 *      routing public Valhalla demo instance (light use only)
 * Fallback calls send the searched text / coordinates to those third parties; the UI says so.
 */
export interface Place { label: string; sub?: string; lng: number; lat: number }

const OPENFREEMAP = { tiles: 'https://tiles.openfreemap.org/planet', glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf', attribution: 'OpenMapTiles · OpenFreeMap' };
const PUBLIC_VALHALLA = 'https://valhalla1.openstreetmap.de/route';
const OVERPASS = ['https://z.overpass-api.de/api/interpreter', 'https://lz4.overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter', 'https://overpass.kumi.systems/api/interpreter', 'https://overpass-api.de/api/interpreter'];
const PHOTON = 'https://photon.komoot.io';

export interface TileChoice { tilesUrl: string; glyphs: string; local: boolean; extraAttribution: string }

async function timed(url: string, init: RequestInit = {}, ms = 2000): Promise<Response> {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  try { return await fetch(url, { ...init, signal: ctl.signal }); } finally { clearTimeout(t); }
}

export async function pickTiles(api: string): Promise<TileChoice> {
  try {
    const r = await timed(`${api}/tiles/region`, {}, 1500);
    if (r.ok && (r.headers.get('content-type') ?? '').includes('json')) return { tilesUrl: `${api}/tiles/region`, glyphs: `${api}/tiles/font/{fontstack}/{range}`, local: true, extraAttribution: '' };
  } catch { /* local stack not running */ }
  return { tilesUrl: OPENFREEMAP.tiles, glyphs: OPENFREEMAP.glyphs, local: false, extraAttribution: OPENFREEMAP.attribution };
}

function photonLabel(p: any): Place['label'] { return p.name ?? [p.housenumber, p.street].filter(Boolean).join(' ') ?? 'Place'; }
function photonSub(p: any): string { return [p.street && p.name ? p.street : null, p.district, p.city ?? p.county, p.state, p.country].filter(Boolean).join(', '); }

export async function geocode(api: string, q: string, near: { lng: number; lat: number }): Promise<{ places: Place[]; via: 'local' | 'public' }> {
  try {
    const r = await timed(`${api}/geocode/search?q=${encodeURIComponent(q)}&format=jsonv2&limit=6&viewbox=${near.lng - 0.6},${near.lat + 0.6},${near.lng + 0.6},${near.lat - 0.6}`, {}, 1500);
    if (r.ok) {
      const rows = (await r.json()) as Array<{ display_name: string; lon: string; lat: string; name?: string }>;
      return { via: 'local', places: rows.map((x) => ({ label: x.name || x.display_name.split(',')[0], sub: x.display_name.split(',').slice(1, 4).join(',').trim(), lng: +x.lon, lat: +x.lat })) };
    }
  } catch { /* fall through */ }
  const r = await timed(`${PHOTON}/api/?q=${encodeURIComponent(q)}&limit=6&lat=${near.lat}&lon=${near.lng}`, {}, 5000);
  const j = await r.json();
  return { via: 'public', places: (j.features ?? []).map((f: any) => ({ label: photonLabel(f.properties), sub: photonSub(f.properties), lng: f.geometry.coordinates[0], lat: f.geometry.coordinates[1] })) };
}

export async function reverse(api: string, lng: number, lat: number): Promise<Place> {
  try {
    const r = await timed(`${api}/geocode/reverse?lat=${lat}&lon=${lng}&format=jsonv2`, {}, 1500);
    if (r.ok) { const j = await r.json(); if (j.display_name) return { label: j.name || j.display_name.split(',')[0], sub: j.display_name.split(',').slice(1).join(',').trim(), lng, lat }; }
  } catch { /* fall through */ }
  try {
    const r = await timed(`${PHOTON}/reverse?lon=${lng}&lat=${lat}`, {}, 5000);
    const f = (await r.json()).features?.[0];
    if (f) return { label: photonLabel(f.properties) || 'Dropped pin', sub: photonSub(f.properties), lng, lat };
  } catch { /* offline */ }
  return { label: 'Dropped pin', sub: `${lat.toFixed(5)}, ${lng.toFixed(5)}`, lng, lat };
}

export async function requestRoute(api: string, body: unknown): Promise<{ json: any; via: 'local' | 'public' }> {
  try {
    const r = await timed(`${api}/valhalla/route`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }, 15000);
    const j = await r.json().catch(() => null);
    if (r.ok && j?.trip) return { json: j, via: 'local' };
    if (j?.error && r.status >= 400 && r.status < 500 && j.error_code) throw new Error(j.error);
  } catch (e) { if ((e as Error).message && !/fetch|abort|Failed|JSON/i.test((e as Error).message)) throw e; }
  const r = await timed(`${PUBLIC_VALHALLA}?json=${encodeURIComponent(JSON.stringify(body))}`, {}, 20000);
  const j = await r.json();
  if (!r.ok || !j.trip) throw new Error(j.error ?? 'no route found');
  return { json: j, via: 'public' };
}

export interface Poi extends Place { dist: number; kind: string }

/** Nearby places of one OSM kind (fuel, ATM, hospital…). Dev fallback: public Overpass API (your searched area is sent to it). */
export async function nearby(lng: number, lat: number, filter: string, radiusM = 3000, alt?: { q: string; tags: string[] }): Promise<Poi[]> {
  const q = `[out:json][timeout:15];(node${filter}(around:${radiusM},${lat},${lng});way${filter}(around:${radiusM},${lat},${lng}););out center 80;`;
  let j: any = null;
  try { // ask every mirror at once, take the first valid answer (mirrors are often down)
    j = await Promise.any(OVERPASS.map(async (ep) => {
      const r = await timed(ep, { method: 'POST', body: 'data=' + encodeURIComponent(q), headers: { 'content-type': 'application/x-www-form-urlencoded' } }, 9000);
      const d = await r.json(); if (!r.ok || !Array.isArray(d.elements)) throw new Error('bad mirror'); return d;
    }));
  } catch { j = null; }
  if (!j) { // Overpass mirrors are often down: fall back to Photon's category filter inside a bounding box
    if (!alt) throw new Error('nearby search unavailable');
    const dLat = radiusM / 110574, dLng = radiusM / (111320 * Math.cos((lat * Math.PI) / 180));
    const url = `${PHOTON}/api/?q=${encodeURIComponent(alt.q)}&bbox=${lng - dLng},${lat - dLat},${lng + dLng},${lat + dLat}&limit=50${alt.tags.map((t) => '&osm_tag=' + encodeURIComponent(t)).join('')}`;
    const pj = await (await timed(url, {}, 8000)).json();
    const k = Math.PI / 180;
    return (pj.features ?? []).map((f: any) => {
      const [lo, la] = f.geometry.coordinates; const p = f.properties;
      return { label: photonLabel(p) || alt.q, sub: photonSub(p), lng: lo, lat: la, dist: Math.hypot((lo - lng) * 111320 * Math.cos(lat * k), (la - lat) * 110574), kind: filter } as Poi;
    }).sort((a: Poi, b: Poi) => a.dist - b.dist).slice(0, 60);
  }
  const rad = Math.PI / 180;
  const out: Poi[] = (j.elements ?? []).map((e: any) => {
    const la = e.lat ?? e.center?.lat, lo = e.lon ?? e.center?.lon;
    const t = e.tags ?? {};
    const dx = (lo - lng) * 111320 * Math.cos(lat * rad), dy = (la - lat) * 110574;
    const sub = [t['addr:street'], t['addr:suburb'] ?? t['addr:city'], t.opening_hours ? `Open: ${t.opening_hours}` : null, t.brand && t.brand !== t.name ? t.brand : null].filter(Boolean).join(' · ');
    return { label: t.name ?? t.brand ?? t.operator ?? 'Unnamed', sub, lng: lo, lat: la, dist: Math.hypot(dx, dy), kind: filter };
  }).filter((p: Poi) => Number.isFinite(p.lat) && Number.isFinite(p.lng));
  return out.sort((a, b) => a.dist - b.dist).slice(0, 60);
}
