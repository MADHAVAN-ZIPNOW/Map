import maplibregl, { type GeoJSONSource } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import {
  Announcer, CONGESTION_STYLE, PositionFilter, haversine, pointAt, RouteTracker, analyseJunction, junctionCamera, junctionPhase,
  parseValhalla, simulateDrive, stepSentence, type DecisionGuidance, type Lang, type Mode, type Prompt, type Route, type Step, type TracePoint,
} from '@dhisai/core';
import { geocode, nearby, pickTiles, requestRoute, reverse, type Place } from './api';
import { cardHtml, currentRoadBarHtml, esc, turnArrowSvg } from './card';
import { DEMO_CENTER, demoJunction } from './demo';
import { APP_NAME, buildStyle } from './style';
import { vehicleLabel, vehicleSvg } from './vehicles';
import { availabilityHtml, availabilityProvider } from './availability';
import { checkForUpdate } from './update';

const API: string = (import.meta as any).env?.VITE_API ?? 'http://localhost:8080';
void checkForUpdate(); // only acts inside the installed Android app (see update.ts)

// Error capture -> traffic service /log (shown on /monitor). No cookies, no user ids; query/hash stripped server-side.
const LOG_URL = `${API}/traffic/log`;
const sentLogs = new Set<string>();
function reportError(msg: string, stack?: string) {
  const key = msg.slice(0, 120);
  if (sentLogs.has(key) || sentLogs.size > 20) return; // dedupe + cap per page load
  sentLogs.add(key);
  try {
    const body = JSON.stringify({ level: 'error', src: 'web', msg, stack, page: location.href, ua: navigator.userAgent });
    fetch(LOG_URL, { method: 'POST', body, headers: { 'content-type': 'text/plain' }, keepalive: true }).catch(() => {});
  } catch { /* monitoring must never break the app */ }
}
window.addEventListener('error', (e) => reportError(e.message || 'script error', e.error?.stack));
window.addEventListener('unhandledrejection', (e) => reportError('unhandledRejection: ' + String((e.reason as Error)?.message ?? e.reason), (e.reason as Error)?.stack));
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const ico = (n: string, cls = '') => `<svg class="i ${cls}"><use href="#i-${n}"/></svg>`;
const readJson = <T,>(k: string, d: T): T => { try { return JSON.parse(localStorage.getItem(k) ?? '') as T; } catch { return d; } };

// ------------------------------------------------------------------ settings (local only)
interface Settings { lang: Lang; avoidTolls: boolean; avoidHighways: boolean; avoidFerries: boolean; simplerTurns: boolean; avoidUnprotected: boolean; shareProbes: boolean; autoDark: boolean; voice: boolean }
const defaults: Settings = { lang: 'en', avoidTolls: false, avoidHighways: false, avoidFerries: false, simplerTurns: false, avoidUnprotected: true, shareProbes: false, autoDark: true, voice: true };
const settings: Settings = { ...defaults, ...readJson<Partial<Settings>>('dhisai.settings', {}) };
const saveSettings = () => localStorage.setItem('dhisai.settings', JSON.stringify(settings));
const isNight = () => { const h = new Date().getHours(); return h >= 18 || h < 6; };

// saved places + recents (device only)
const saved = readJson<{ home?: Place; work?: Place }>('dhisai.saved', {});
const recents = readJson<Place[]>('dhisai.recent', []);
const persistSaved = () => localStorage.setItem('dhisai.saved', JSON.stringify(saved));
function addRecent(p: Place) {
  if (p.label === 'Dropped pin') return;
  const i = recents.findIndex((r) => Math.abs(r.lat - p.lat) < 1e-4 && Math.abs(r.lng - p.lng) < 1e-4);
  if (i >= 0) recents.splice(i, 1);
  recents.unshift({ label: p.label, sub: p.sub, lng: p.lng, lat: p.lat });
  recents.length = Math.min(recents.length, 6);
  localStorage.setItem('dhisai.recent', JSON.stringify(recents));
}

interface Pt extends Place { me?: boolean }
type When = { type: 0 | 1 | 2; value?: string };
const state = {
  dark: settings.autoDark ? isNight() : false, sat: false, traffic: false, mode: 'auto',
  from: null as Pt | null, to: null as Pt | null, routes: [] as Route[], active: 0, via: 'local' as 'local' | 'public',
  pick: null as null | 'from' | 'to', me: null as null | { lng: number; lat: number; acc: number },
  when: { type: 0 } as When, currentPlace: null as Place | null,
};
const fmtKm = (m: number) => (m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${Math.round(m)} m`);
const fmtMin = (s: number) => { const m = Math.max(1, Math.round(s / 60)); return m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`; };
const fmtMinShort = (s: number) => { const m = Math.max(1, Math.round(s / 60)); return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m} min`; };
const clock = (t: number) => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
function toast(msg: string, ms = 3000) { const t = $('toast'); t.textContent = msg; t.hidden = false; clearTimeout((toast as any)._t); (toast as any)._t = setTimeout(() => (t.hidden = true), ms); }
const desktop = () => window.innerWidth > 640;

// ------------------------------------------------------------------ map (local tiles when running, else free fallback)
const tiles = await pickTiles(API);
document.body.classList.toggle('dark', state.dark);
const styleOpts = () => ({ tilesUrl: tiles.tilesUrl, glyphs: tiles.glyphs, dark: state.dark, satellite: state.sat });
const map = new maplibregl.Map({ container: 'map', style: buildStyle(styleOpts()), center: [80.2707, 13.0827], zoom: 12.5, attributionControl: false, maxPitch: 75 });
map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), 'bottom-right');
const attrib = () => { $('attrib-extra').textContent = [tiles.extraAttribution && ` · ${tiles.extraAttribution}`, state.sat ? ' · Imagery: Sentinel-2 cloudless © EOX' : ''].join(''); };
attrib();
function restyle() { map.setStyle(buildStyle(styleOpts())); document.body.classList.toggle('dark', state.dark); attrib(); }
map.on('style.load', () => { addTrafficLayers(); addMeLayer(); drawRoutes(); refreshTraffic(); });

// ------------------------------------------------------------------ my location (blue dot + accuracy), like Google Maps
const meEl = document.createElement('div'); meEl.className = 'me';
const meMk = new maplibregl.Marker({ element: meEl });
let watchId: number | null = null;
const meGeo = () => ({ type: 'FeatureCollection' as const, features: state.me ? [{ type: 'Feature' as const, properties: {}, geometry: { type: 'Point' as const, coordinates: [state.me.lng, state.me.lat] } }] : [] });
function addMeLayer() {
  if (map.getSource('me')) return;
  const mpp = (z: number, lat: number) => 156543.03 * Math.cos((lat * Math.PI) / 180) / 2 ** z;
  const lat = state.me?.lat ?? 13;
  const acc = state.me?.acc ?? 0;
  map.addSource('me', { type: 'geojson', data: meGeo() });
  map.addLayer({ id: 'me-acc', type: 'circle', source: 'me', paint: { 'circle-color': '#1a73e8', 'circle-opacity': 0.15, 'circle-stroke-color': '#1a73e8', 'circle-stroke-opacity': 0.4, 'circle-stroke-width': 1, 'circle-pitch-alignment': 'map', 'circle-radius': ['interpolate', ['exponential', 2], ['zoom'], 0, acc / mpp(0, lat), 22, acc / mpp(22, lat)] as any } });
}
function setMe(lng: number, lat: number, acc: number) {
  state.me = { lng, lat, acc };
  meMk.setLngLat([lng, lat]).addTo(map);
  if (map.getLayer('me-acc')) map.removeLayer('me-acc');
  if (map.getSource('me')) map.removeSource('me');
  addMeLayer();
  $('btn-locate').classList.add('on');
}
const farFromService = (lng: number, lat: number) => haversine([lng, lat], [DEMO_CENTER[0], DEMO_CENTER[1]]) > 1_400_000;
function locate(thenCenter = true, quiet = false): Promise<boolean> {
  return new Promise((resolve) => {
    if (!('geolocation' in navigator)) { if (!quiet) toast('Location is not available in this browser'); return resolve(false); }
    navigator.geolocation.getCurrentPosition((g) => {
      const { longitude: lng, latitude: lat, accuracy } = g.coords;
      setMe(lng, lat, accuracy);
      if (accuracy > 3000) toast(`Your device gave only an approximate location (±${(accuracy / 1000).toFixed(0)} km, probably from your IP address or a VPN). Right-click the map → "Set my location here" to correct it.`, 7000);
      else if (quiet && farFromService(lng, lat)) toast('Your location is far from the mapped demo area. Right-click the map → "Set my location here" to choose where you are.', 6000);
      if (thenCenter && !(quiet && farFromService(lng, lat))) map.flyTo({ center: [lng, lat], zoom: Math.max(map.getZoom(), 15.5), duration: 900 });
      if (watchId === null) watchId = navigator.geolocation.watchPosition((p) => { if (!manualMe) setMe(p.coords.longitude, p.coords.latitude, p.coords.accuracy); }, () => {}, { enableHighAccuracy: true, maximumAge: 2000 });
      resolve(true);
    }, (e) => { if (!quiet) toast(e.code === 1 ? 'Location permission denied. Allow it in the browser address bar, or pick a start on the map.' : `Could not get your location: ${e.message}`, 4500); resolve(false); }, { enableHighAccuracy: true, timeout: 12000 });
  });
}
let manualMe = false;
$('btn-locate').onclick = () => { manualMe = false; locate(true); };
// only auto-locate if the user already allowed it (never trigger a surprise permission prompt)
navigator.permissions?.query({ name: 'geolocation' as PermissionName }).then((r) => { if (r.state === 'granted') locate(true, true); }).catch(() => {});

const userSwap = () => readJson<any[]>('dhisai.swapUser', []);
const saveUserSwap = (l: any[]) => localStorage.setItem('dhisai.swapUser', JSON.stringify(l));

// ------------------------------------------------------------------ search + place card
type Sug = { kind: 'me' } | { kind: 'map' } | { kind: 'place'; p: Place; tag?: string };
function attachSuggest(input: HTMLInputElement, ul: HTMLUListElement, opts: { me: boolean; onPick: (s: Sug) => void }) {
  let timer: number | undefined; let items: Sug[] = []; let act = -1; let seq = 0;
  const render = (rows: Sug[], note?: string) => {
    items = rows; act = -1;
    let lastTag = '';
    ul.innerHTML = rows.map((r, i) => {
      if (r.kind === 'me') return `<li data-i="${i}"><span class="pin">${ico('locate')}</span><span><b>Your location</b></span></li>`;
      if (r.kind === 'map') return `<li data-i="${i}"><span class="pin">${ico('pin')}</span><span><b>Choose on map</b></span></li>`;
      const head = r.tag && r.tag !== lastTag ? `<li class="head">${esc(r.tag)}</li>` : ''; lastTag = r.tag ?? lastTag;
      return `${head}<li data-i="${i}"><span class="pin">${ico(r.tag === 'Recent' ? 'clock' : 'pin')}</span><span><b>${esc(r.p.label)}</b><small>${esc(r.p.sub ?? '')}</small></span></li>`;
    }).join('') + (note ? `<li class="note">${esc(note)}</li>` : '');
    ul.hidden = !rows.length && !note;
    ul.dataset.owner = input.id; // the list is shared by two inputs: only the last one to render owns clicks
  };
  const idle = (): Sug[] => [
    ...(opts.me ? [{ kind: 'me' } as Sug] : []), { kind: 'map' } as Sug,
    ...(['home', 'work'] as const).filter((k) => saved[k]).map((k) => ({ kind: 'place', p: saved[k]!, tag: k === 'home' ? 'Home' : 'Work' }) as Sug),
    ...recents.map((p) => ({ kind: 'place', p, tag: 'Recent' }) as Sug),
  ].filter((s, i) => opts.me || i > 0 || s.kind !== 'map') as Sug[];
  const query = () => {
    const q = input.value.trim();
    clearTimeout(timer);
    if (q.length < 2) { render(idle()); return; }
    const mine = ++seq;
    timer = window.setTimeout(async () => {
      try {
        const c = map.getCenter();
        const r = await geocode(API, q, { lng: c.lng, lat: c.lat });
        if (mine !== seq) return; // a newer keystroke superseded this lookup
        render(r.places.map((p) => ({ kind: 'place', p }) as Sug), r.places.length ? (r.via === 'public' ? 'Results from public Photon search (dev fallback)' : undefined) : 'No results');
      } catch { if (mine === seq) render([], 'Search is unavailable (offline?)'); }
    }, 250);
  };
  input.addEventListener('input', query);
  input.addEventListener('focus', () => { if (input.value.trim().length < 2) render(idle()); else query(); });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); const n = items.length; if (!n) return; act = (act + (e.key === 'ArrowDown' ? 1 : -1) + n) % n; Array.from(ul.querySelectorAll('li[data-i]')).forEach((li, i) => li.classList.toggle('act', i === act)); }
    if (e.key === 'Enter') { const pick = items[act >= 0 ? act : items.findIndex((x) => x.kind === 'place')]; if (pick) { ul.hidden = true; opts.onPick(pick); } }
    if (e.key === 'Escape') ul.hidden = true;
  });
  ul.addEventListener('mousedown', (e) => { const li = (e.target as HTMLElement).closest('li'); const i = li?.getAttribute('data-i'); if (i === null || i === undefined || ul.dataset.owner !== input.id) return; e.preventDefault(); ul.hidden = true; opts.onPick(items[+i]); });
  input.addEventListener('blur', () => setTimeout(() => (ul.hidden = true), 150));
}

let pinMk: maplibregl.Marker | null = null;
function showPlace(p: Place, fly = true) {
  state.currentPlace = p;
  pinMk?.remove();
  const el = document.createElement('div'); el.className = 'mk-b';
  pinMk = new maplibregl.Marker({ element: el, anchor: 'bottom' }).setLngLat([p.lng, p.lat]).addTo(map);
  if (fly) map.flyTo({ center: [p.lng, p.lat], zoom: Math.max(map.getZoom(), 15), duration: 700 });
  renderPlaceCard();
  setHash(`#/place/${p.lat.toFixed(5)},${p.lng.toFixed(5)}`);
}
function renderPlaceCard() {
  const p = state.currentPlace; const card = $('place-card');
  if (!p) { card.hidden = true; return; }
  $('nearby').hidden = true;
  card.hidden = false;
  const isHome = saved.home && Math.abs(saved.home.lat - p.lat) < 1e-4 && Math.abs(saved.home.lng - p.lng) < 1e-4;
  const isWork = saved.work && Math.abs(saved.work.lat - p.lat) < 1e-4 && Math.abs(saved.work.lng - p.lng) < 1e-4;
  card.innerHTML = `<h2>${esc(p.label)}</h2><div class="sub">${esc(p.sub || 'Dropped pin')}</div><div class="coord">${p.lat.toFixed(5)}, ${p.lng.toFixed(5)}</div>
    ${String((p as any).kind ?? '').startsWith('swap') ? '<div id="pc-avail"></div>' : ''}
    <div class="actions"><button class="pill fill" id="pc-dir">${ico('dir')}Directions</button>
    <button class="pill" id="pc-share">${ico('share')}Share</button>
    <button class="pill" id="pc-home">${ico('home')}${isHome ? 'Home ✓' : 'Set as Home'}</button>
    <button class="pill" id="pc-work">${ico('work')}${isWork ? 'Work ✓' : 'Set as Work'}</button>
    <button class="pill" id="pc-close">${ico('close')}Close</button></div>`;
  const av = document.getElementById('pc-avail');
  if (av) availabilityProvider.getAvailability(String((p as any).id ?? `${p.lat},${p.lng}`)).then((a) => { av.innerHTML = availabilityHtml(a, esc); });
  $('pc-dir').onclick = () => { pinMk?.remove(); openDirections(p); };
  $('pc-share').onclick = () => sharePlace(`${p.label} – ${APP_NAME}`, `${location.origin}${location.pathname}#/place/${p.lat.toFixed(5)},${p.lng.toFixed(5)}`);
  $('pc-home').onclick = () => { saved.home = { label: p.label, sub: p.sub, lng: p.lng, lat: p.lat }; persistSaved(); renderChips(); renderPlaceCard(); toast('Saved as Home'); };
  $('pc-work').onclick = () => { saved.work = { label: p.label, sub: p.sub, lng: p.lng, lat: p.lat }; persistSaved(); renderChips(); renderPlaceCard(); toast('Saved as Work'); };
  $('pc-close').onclick = () => { state.currentPlace = null; card.hidden = true; pinMk?.remove(); setHash(''); };
}
async function sharePlace(title: string, url: string) {
  try { if (navigator.share) { await navigator.share({ title, url }); return; } } catch { /* cancelled */ }
  try { await navigator.clipboard.writeText(url); toast('Link copied'); } catch { window.prompt('Copy this link', url); }
}
function setHash(h: string) { history.replaceState(null, '', h || location.pathname + location.search); }
attachSuggest($<HTMLInputElement>('q'), $<HTMLUListElement>('suggest'), { me: false, onPick: (s) => { if (s.kind === 'place') { $<HTMLInputElement>('q').value = s.p.label; addRecent(s.p); showPlace(s.p); } } });
$('btn-dir').onclick = () => openDirections();

// quick chips: Home / Work / nearby categories
function renderChips() {
  for (const k of ['home', 'work'] as const) {
    const b = document.querySelector<HTMLButtonElement>(`#chips [data-saved=${k}]`)!;
    b.classList.toggle('unset', !saved[k]);
    b.lastChild!.textContent = saved[k] ? (k === 'home' ? 'Home' : 'Work') : `Set ${k}`;
  }
}
renderChips();
const POI: Record<string, { filter: string; emoji: string; title: string; alt: { q: string; tags: string[] }; local?: string }> = {
  fuel: { filter: '["amenity"="fuel"]', emoji: '⛽', title: 'Fuel stations', alt: { q: 'petrol', tags: ['amenity:fuel'] } },
  swap: { filter: '', emoji: '🔋', title: 'Indofast battery swap · Chennai', alt: { q: '', tags: [] }, local: '/data/indofast-chennai.json' },
  ev: { filter: '["amenity"="charging_station"]', emoji: '⚡', title: 'EV charging', alt: { q: 'charging', tags: ['amenity:charging_station'] } },
  hospital: { filter: '["amenity"~"^(hospital|clinic)$"]', emoji: '🏥', title: 'Hospitals & clinics', alt: { q: 'hospital', tags: ['amenity:hospital'] } },
  atm: { filter: '["amenity"="atm"]', emoji: '🏧', title: 'ATMs', alt: { q: 'atm', tags: ['amenity:atm'] } },
  food: { filter: '["amenity"~"^(restaurant|cafe|fast_food)$"]', emoji: '🍴', title: 'Food & drink', alt: { q: 'restaurant', tags: ['amenity:restaurant'] } },
  parking: { filter: '["amenity"="parking"]', emoji: '🅿️', title: 'Parking', alt: { q: 'parking', tags: ['amenity:parking'] } },
};
let poiMarkers: maplibregl.Marker[] = [];
const clearPoi = () => { poiMarkers.forEach((m) => m.remove()); poiMarkers = []; };
let poiSeq = 0;
let nearKm = localStorage.getItem('dhisai.nearKm') === null ? 0 : Number(localStorage.getItem('dhisai.nearKm')); // 0 = whole city (default)
let nearKey = '';
const CITY_KM = 30;
const kmOpts = [1, 2, 3, 5, 10, 25, 0];
async function showNearby(key: string, at?: { lng: number; lat: number }) {
  const def = POI[key]; const box = $('nearby'); const c = at ?? map.getCenter(); const mine = ++poiSeq; nearKey = key;
  const radiusKm = nearKm === 0 ? CITY_KM : nearKm;
  document.querySelectorAll('#chips [data-poi]').forEach((b) => b.classList.toggle('on', (b as HTMLElement).dataset.poi === key));
  state.currentPlace = null; $('place-card').hidden = true; pinMk?.remove(); clearPoi();
  box.hidden = false;
  const head = (note: string) => `<div class="nh"><span>${def.emoji} ${def.title}</span><button id="nb-clear">Clear</button></div>
    <div class="nr"><label>Distance <select id="nb-km">${kmOpts.map((k) => `<option value="${k}" ${k === nearKm ? 'selected' : ''}>${k === 0 ? 'Whole city (30 km)' : k + ' km'}</option>`).join('')}</select></label>
    <button id="nb-here" title="Search around the centre of the map">⟳ Search this area</button></div><div class="ncount">${note}</div>`;
  const wire = () => {
    $('nb-clear').onclick = clearNearby;
    $<HTMLSelectElement>('nb-km').onchange = (e) => { nearKm = +(e.target as HTMLSelectElement).value; localStorage.setItem('dhisai.nearKm', String(nearKm)); showNearby(key, at); };
    $('nb-here').onclick = () => showNearby(key);
  };
  box.innerHTML = head('Searching…') + '<div class="sk"></div><div class="sk"></div><div class="sk"></div>'; wire();
  try {
    let list: Awaited<ReturnType<typeof nearby>>;
    if (def.local) { // curated, verified-only dataset shipped with the app
      const j = await (await fetch(def.local)).json();
      const k = Math.PI / 180;
      list = [...(j.stations ?? []), ...userSwap().map((u) => ({ ...u, user: true }))].map((s: any) => ({ label: s.name, sub: [s.address, s.hours, s.status, s.confidence].filter(Boolean).join(' · '), lng: s.lng, lat: s.lat, dist: Math.hypot((s.lng - c.lng) * 111320 * Math.cos(c.lat * k), (s.lat - c.lat) * 110574), kind: s.user ? 'swap-user' : 'swap', id: s.id })).sort((a: any, b: any) => a.dist - b.dist);
      if (!list.length) { box.innerHTML = head('') + '<div style="padding:10px 14px 14px;color:var(--muted);font-size:13px;line-height:1.5"><b style="color:var(--fg)">No Indofast stations loaded.</b><br>I searched the web and OpenStreetMap: Indofast has announced Chennai sites (with GLIDA and Zeon Charging) but publishes no station list or API, and none are mapped in OSM. I will not guess locations. Add verified ones to <code>apps/web/public/data/indofast-chennai.json</code> and they will appear here instantly.</div>'; wire(); return; }
    } else list = await nearby(c.lng, c.lat, def.filter, radiusKm * 1000, def.alt);
    if (mine !== poiSeq) return;
    const inR = list.filter((p) => p.dist <= radiusKm * 1000);
    box.innerHTML = head(inR.length ? `${inR.length} found within ${nearKm === 0 ? 'the whole city' : nearKm + ' km'} · nearest first · tap one for directions` + (key === 'swap' ? ' · Missing one? Right-click (or long-press) the map → “Add battery-swap station here”.' : '') : `Nothing found within ${nearKm === 0 ? 'the city' : nearKm + ' km'}. Choose a bigger distance, or pan the map and tap “Search this area”.`) +
      inR.map((p, i) => `<div class="it" data-i="${i}"><span class="pin" style="width:32px;height:32px;display:grid;place-items:center">${def.emoji}</span><span style="min-width:0"><b>${esc(p.label)}</b><small>${esc(p.sub || '')}</small></span><span class="d">${fmtKm(p.dist)}</span>${p.kind === 'swap-user' ? `<button class="pill del" data-del="${i}" title="Remove my added station">${ico('close')}</button>` : ''}<button class="pill fill go" data-go="${i}" title="Directions">${ico('dir')}</button></div>`).join('');
    wire();
    inR.forEach((p, i) => { const el = document.createElement('div'); el.className = 'poi'; el.title = `${p.label} · ${fmtKm(p.dist)}`; el.innerHTML = `<span>${def.emoji}</span>`; el.onclick = (ev) => { ev.stopPropagation(); showPlace(p, false); }; poiMarkers.push(new maplibregl.Marker({ element: el, anchor: 'bottom' }).setLngLat([p.lng, p.lat]).addTo(map)); void i; });
    box.onclick = (e) => {
      const t = e.target as HTMLElement;
      const dl = t.closest('[data-del]')?.getAttribute('data-del'); if (dl != null) { const id = (inR[+dl] as any).id; saveUserSwap(userSwap().filter((u) => u.id !== id)); showNearby(key, at); return; }
      const g = t.closest('[data-go]')?.getAttribute('data-go'); if (g != null) { clearNearby(); openDirections(inR[+g]); return; }
      const i = t.closest('.it')?.getAttribute('data-i'); if (i != null) { const p = inR[+i]; map.flyTo({ center: [p.lng, p.lat], zoom: 16, duration: 600 }); }
    };
    const pts = [[c.lng, c.lat], ...inR.map((p) => [p.lng, p.lat])] as [number, number][];
    if (inR.length) { const b = new maplibregl.LngLatBounds(pts[0], pts[0]); pts.forEach((p) => b.extend(p)); map.fitBounds(b, { padding: { top: 60, bottom: 60, left: desktop() ? 440 : 40, right: 60 }, maxZoom: 16, duration: 600 }); }
    else map.flyTo({ center: [c.lng, c.lat], zoom: nearKm === 0 ? 11 : 13, duration: 500 });
  } catch { if (mine === poiSeq) { box.innerHTML = head('Could not load nearby places (offline or the free search service is busy). Try again.'); wire(); } }
}
function clearNearby() { poiSeq++; $('nearby').hidden = true; clearPoi(); document.querySelectorAll('#chips [data-poi]').forEach((b) => b.classList.remove('on')); }
$('chips').addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest('button') as HTMLButtonElement | null; if (!b) return;
  if (b.dataset.poi) { if (b.classList.contains('on')) clearNearby(); else showNearby(b.dataset.poi); return; }
  const k = b.dataset.saved as 'home' | 'work';
  if (saved[k]) showPlace(saved[k]!);
  else { $<HTMLInputElement>('q').focus(); toast(`Search for your ${k} address, open it, then tap “Set as ${k === 'home' ? 'Home' : 'Work'}”.`, 4500); }
});

// ------------------------------------------------------------------ directions: start / destination / swap / modes / options
const fromIn = $<HTMLInputElement>('from'), toIn = $<HTMLInputElement>('to');
function openDirections(to?: Place) {
  clearNearby(); $('place-card').hidden = true; state.currentPlace = null;
  $('search-view').hidden = true; $('dir-view').hidden = false; document.body.classList.add('dir-open');
  if (to) { state.to = { ...to }; addRecent(to); }
  if (!state.from) {
    if (state.me) state.from = { label: 'Your location', lng: state.me.lng, lat: state.me.lat, me: true };
    else locate(false).then((ok) => { if (ok && state.me && !state.from) { state.from = { label: 'Your location', lng: state.me.lng, lat: state.me.lat, me: true }; syncPoints(); if (state.to) computeRoute(); } });
  }
  syncPoints(); syncOpts();
  if (state.from && state.to) { fitPoints(); computeRoute(); }
  else if (!state.to) toIn.focus();
}
function closeDirections() {
  routeSeq++;
  $('dir-view').hidden = true; $('search-view').hidden = false; document.body.classList.remove('dir-open');
  state.from = state.to = null; state.routes = []; state.pick = null;
  aMk?.remove(); bMk?.remove(); aMk = bMk = null; drawRoutes();
  fromIn.value = toIn.value = ''; $('routes').innerHTML = ''; $('dir-detail').hidden = true; $('dir-msg').textContent = '';
  clearModeTimes(); setHash('');
}
$('dir-close').onclick = closeDirections;

let aMk: maplibregl.Marker | null = null, bMk: maplibregl.Marker | null = null;
function marker(kind: 'a' | 'b', p: Pt) {
  const old = kind === 'a' ? aMk : bMk;
  old?.remove();
  if (kind === 'a' && p.me) { aMk = null; return; } // the blue dot already marks "your location"
  const el = document.createElement('div'); el.className = kind === 'a' ? 'mk-a' : 'mk-b';
  const m = new maplibregl.Marker({ element: el, draggable: true, ...(kind === 'b' ? { anchor: 'bottom' as const } : {}) }).setLngLat([p.lng, p.lat]).addTo(map);
  m.on('dragend', async () => { // drag-to-change: move a point and the route recomputes
    const ll = m.getLngLat();
    const np: Pt = { label: 'Dropped pin', sub: '', lng: ll.lng, lat: ll.lat };
    if (kind === 'a') state.from = np; else state.to = np;
    syncPoints(); computeRoute();
    const full = await reverse(API, ll.lng, ll.lat);
    if ((kind === 'a' ? state.from : state.to) === np) { Object.assign(np, full); syncPoints(); if (state.routes.length) renderDetail(); }
  });
  if (kind === 'a') aMk = m; else bMk = m;
}
function syncPoints() {
  fromIn.value = state.from?.me ? 'Your location' : state.from?.label ?? '';
  toIn.value = state.to?.label ?? '';
  if (state.from) marker('a', state.from); else { aMk?.remove(); aMk = null; }
  if (state.to) marker('b', state.to); else { bMk?.remove(); bMk = null; }
}
function setPoint(which: 'from' | 'to', s: Sug) {
  if (s.kind === 'map') { state.pick = which; toast(`Click the map to set the ${which === 'from' ? 'starting point' : 'destination'}`); return; }
  if (s.kind === 'me') { manualMe = false; locate(false).then((ok) => { if (ok && state.me) { state.from = { label: 'Your location', lng: state.me.lng, lat: state.me.lat, me: true }; syncPoints(); computeRoute(); } }); return; }
  addRecent(s.p);
  (state as any)[which] = { ...s.p };
  syncPoints(); fitPoints(); computeRoute();
}
attachSuggest(fromIn, $<HTMLUListElement>('suggest2'), { me: true, onPick: (s) => setPoint('from', s) });
attachSuggest(toIn, $<HTMLUListElement>('suggest2'), { me: false, onPick: (s) => setPoint('to', s) });
$('btn-swap').onclick = () => { [state.from, state.to] = [state.to, state.from]; if (state.to) delete state.to.me; syncPoints(); computeRoute(); };
function fitPoints() {
  const pts = [state.from, state.to].filter(Boolean) as Pt[];
  if (pts.length === 1) { map.flyTo({ center: [pts[0].lng, pts[0].lat], zoom: Math.max(map.getZoom(), 14), duration: 600 }); return; }
  if (pts.length === 2) map.fitBounds([[Math.min(pts[0].lng, pts[1].lng), Math.min(pts[0].lat, pts[1].lat)], [Math.max(pts[0].lng, pts[1].lng), Math.max(pts[0].lat, pts[1].lat)]], { padding: { top: 80, bottom: 80, left: desktop() ? 440 : 40, right: 80 }, maxZoom: 15, duration: 700 });
}
$('modes').addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest('button[data-mode]') as HTMLButtonElement | null; if (!b) return;
  state.mode = b.dataset.mode!;
  document.querySelectorAll('#modes button[data-mode]').forEach((x) => x.classList.toggle('on', x === b));
  computeRoute();
});

// avoid chips + planner (depart-at / arrive-by)
const OPT_KEYS = ['avoidTolls', 'avoidHighways', 'avoidFerries', 'simplerTurns'] as const;
function syncOpts() { document.querySelectorAll<HTMLButtonElement>('.opt[data-opt]').forEach((b) => b.setAttribute('aria-pressed', String(!!settings[b.dataset.opt as typeof OPT_KEYS[number]]))); }
document.querySelector('.opts')!.addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest('.opt[data-opt]') as HTMLButtonElement | null; if (!b) return;
  const k = b.dataset.opt as typeof OPT_KEYS[number]; settings[k] = !settings[k]; saveSettings(); syncOpts(); computeRoute();
});
const whenType = $<HTMLSelectElement>('when-type'), whenTime = $<HTMLInputElement>('when-time');
const localIso = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
function applyWhen() {
  const t = +whenType.value as 0 | 1 | 2;
  whenTime.hidden = t === 0;
  if (t !== 0 && !whenTime.value) whenTime.value = localIso(new Date(Date.now() + 3600_000));
  state.when = t === 0 ? { type: 0 } : { type: t, value: whenTime.value };
  if (state.from && state.to) computeRoute();
}
whenType.onchange = applyWhen; whenTime.onchange = applyWhen;

function costingOptions(mode: string) {
  if (mode === 'auto' || mode === 'motorcycle') return { [mode]: { use_tolls: settings.avoidTolls ? 0 : 0.5, use_highways: settings.avoidHighways ? 0 : 0.8, use_ferry: settings.avoidFerries ? 0 : 0.5, maneuver_penalty: settings.simplerTurns ? 25 : 5 } };
  return {};
}
function routeBody(mode: string, alternates: number) {
  const body: any = {
    locations: [{ lon: state.from!.lng, lat: state.from!.lat }, { lon: state.to!.lng, lat: state.to!.lat }],
    costing: mode, costing_options: costingOptions(mode), alternates,
    directions_options: { units: 'kilometers', language: 'en-US' },
  };
  if (state.when.type !== 0 && state.when.value) body.date_time = { type: state.when.type, value: state.when.value };
  return body;
}
const MODE_IDS = ['auto', 'motorcycle', 'pedestrian', 'bicycle'] as const;
function clearModeTimes() { MODE_IDS.concat(['multimodal'] as any).forEach((m) => { const el = document.getElementById(`mt-${m}`); if (el) el.innerHTML = '&nbsp;'; }); }
async function fillModeTimes(seq: number, current: Route) {
  const set = (m: string, s: number) => { if (seq === routeSeq) $(`mt-${m}`).textContent = fmtMinShort(s); };
  set(state.mode, current.durationS);
  for (const m of MODE_IDS) {
    if (m === state.mode) continue;
    try { const { json } = await requestRoute(API, routeBody(m, 0)); if (seq !== routeSeq) return; set(m, parseValhalla(json).durationS); } catch { /* skip this mode */ }
  }
}

// ------------------------------------------------------------------ routing
let routeSeq = 0;
async function computeRoute() {
  const seq = ++routeSeq;
  if (!state.from || !state.to) { $('dir-msg').textContent = state.from ? 'Choose a destination' : 'Choose a starting point'; return; }
  clearModeTimes(); clearBubbles();
  if (state.mode === 'multimodal') {
    state.routes = []; drawRoutes(); $('routes').innerHTML = ''; $('dir-detail').hidden = true;
    $('dir-msg').textContent = 'Public transit needs GTFS timetable data, which is not loaded yet (roadmap Phase 5). Pick Car, Bike or Walk for now.';
    return;
  }
  const km = haversine([state.from.lng, state.from.lat], [state.to.lng, state.to.lat]) / 1000;
  if (km > 1400) {
    state.routes = []; drawRoutes();
    const meNote = state.from.me ? ` Your location is being reported as ${state.from.lat.toFixed(2)}, ${state.from.lng.toFixed(2)} (±${Math.round((state.me?.acc ?? 0) / 1000)} km) – that looks wrong. Right-click the map → "Set my location here", or choose the start on the map.` : ' Choose a closer start or destination.';
    $('dir-msg').innerHTML = `${esc(`Start and destination are about ${Math.round(km).toLocaleString()} km apart; the router limit is 1,500 km.${meNote}`)}<br><button class="pill fill" id="msg-pick" style="margin-top:8px">Choose start on the map</button>`;
    $('msg-pick').onclick = () => { state.pick = 'from'; map.flyTo({ center: [state.to!.lng, state.to!.lat], zoom: 12, duration: 700 }); toast('Click the map to set your starting point'); };
    $('routes').innerHTML = ''; $('dir-detail').hidden = true;
    return;
  }
  $('dir-msg').textContent = ''; $('dir-detail').hidden = true;
  $('routes').innerHTML = '<div class="sk" style="height:72px"></div><div class="sk" style="height:72px"></div>';
  try {
    const t0 = performance.now();
    const { json, via } = await requestRoute(API, routeBody(state.mode, 2));
    if (seq !== routeSeq) return; // stale answer: the user already changed something
    state.via = via;
    state.routes = [json, ...(json.alternates ?? [])].map((r: any) => parseValhalla(r));
    state.active = 0;
    $('dir-msg').textContent = via === 'public' ? 'Routed by the public demo router (dev fallback). Start the Docker stack to use your own.' : '';
    drawRoutes(); renderRoutes(); fitRoute();
    setHash(`#/dir/${state.from.lat.toFixed(5)},${state.from.lng.toFixed(5)}/${state.to.lat.toFixed(5)},${state.to.lng.toFixed(5)}/${state.mode}`);
    fillModeTimes(seq, state.routes[0]);
    console.log(`route in ${(performance.now() - t0).toFixed(0)} ms via ${via}`);
  } catch (e) { if (seq !== routeSeq) return; state.routes = []; drawRoutes(); $('routes').innerHTML = ''; $('dir-msg').textContent = `No route: ${(e as Error).message}`; }
}
function fitRoute() {
  const r = state.routes[state.active]; if (!r) return;
  const b = r.shape.reduce((bb, p) => bb.extend(p as [number, number]), new maplibregl.LngLatBounds(r.shape[0] as [number, number], r.shape[0] as [number, number]));
  map.fitBounds(b, { padding: { top: 70, bottom: desktop() ? 70 : 340, left: desktop() ? 440 : 30, right: 70 }, duration: 700 });
}
function mainStreet(r: Route): string {
  let best = '', len = 0;
  r.steps.forEach((s, i) => { const l = (r.steps[i + 1]?.distAlong ?? r.total) - s.distAlong; if (s.street && l > len) { len = l; best = s.street; } });
  return best;
}
const turnCount = (r: Route) => r.steps.filter((s) => !s.silent && s.type !== 'arrive' && s.type !== 'depart').length;
function arrivalText(durationS: number): string {
  const w = state.when;
  if (w.type === 2 && w.value) return `arrive by ${clock(new Date(w.value).getTime())}`;
  const start = w.type === 1 && w.value ? new Date(w.value).getTime() : Date.now();
  return `arrive ${clock(start + durationS * 1000)}`;
}
function routeTags(): string[][] {
  const rs = state.routes;
  const fastest = Math.min(...rs.map((r) => r.durationS)), shortest = Math.min(...rs.map((r) => r.total)), fewest = Math.min(...rs.map(turnCount));
  return rs.map((r) => {
    const t: string[] = [];
    if (r.durationS === fastest) t.push('Fastest'); if (rs.length > 1 && r.total === shortest) t.push('Shortest'); if (rs.length > 1 && turnCount(r) === fewest) t.push('Fewest turns');
    return t;
  });
}
function renderRoutes() {
  const tags = routeTags();
  const fastest = Math.min(...state.routes.map((r) => r.durationS));
  $('routes').innerHTML = state.routes.map((r, i) => `<button class="rt ${i === state.active ? 'on' : ''}" data-i="${i}">
    <span class="d">${fmtKm(r.total)}</span><span class="t ${r.durationS === fastest ? 'best' : ''}">${fmtMin(r.durationS)}</span>
    <div class="v">${mainStreet(r) ? `via ${esc(mainStreet(r))} · ` : ''}${arrivalText(r.durationS)} · ${turnCount(r)} turns</div>
    <div class="tags">${tags[i].map((t) => `<span class="tag ${t === 'Fastest' ? 'g' : ''}">${t}</span>`).join('')}</div></button>`).join('');
  renderDetail(); drawBubbles();
}
$('routes').addEventListener('click', (e) => { const i = (e.target as HTMLElement).closest('.rt')?.getAttribute('data-i'); if (i == null) return; selectRoute(+i); });
function selectRoute(i: number) { state.active = i; drawRoutes(); renderRoutes(); fitRoute(); }

function renderDetail() {
  const r = state.routes[state.active]; if (!r) return;
  const d = $('dir-detail'); d.hidden = false;
  const from = state.from!, to = state.to!;
  const rows = r.steps.map((s: Step, i: number) => {
    const len = (r.steps[i + 1]?.distAlong ?? r.total) - s.distAlong;
    const isEnd = s.type === 'arrive';
    const text = s.type === 'depart' ? `Head ${s.street ? 'on ' + s.street : 'out'}` : isEnd ? `Arrive at ${to.label}` : stepSentence(s, settings.lang);
    return `<li class="${isEnd ? 'end' : ''}"><span class="ic">${turnArrowSvg(s, 22, 'currentColor')}</span><span class="tx">${esc(text)}<small>${s.ordinal ? `${s.ordinal.n === 2 ? '2nd' : '3rd'} ${s.ordinal.side} · ` : ''}${s.toward && !isEnd ? `towards ${esc(s.toward)}` : ''}</small></span>${isEnd ? '' : `<span class="ln">${fmtKm(len)}</span>`}</li>`;
  }).join('');
  d.innerHTML = `<p class="addr"><b>From</b> ${esc(from.me ? 'Your location' : from.label)}${from.sub ? `, ${esc(from.sub)}` : ''}<br><b>To</b> ${esc(to.label)}${to.sub ? `, ${esc(to.sub)}` : ''}</p>
    <div class="actions"><button class="pill fill" id="go-live">${ico('dir')}Start</button><button class="pill" id="go-sim">Preview drive</button><button class="pill" id="go-share">${ico('share')}Share</button></div>
    <ol class="steps">${rows}</ol>`;
  $('go-live').onclick = () => startFromHere();
  $('go-sim').onclick = () => startNav(r, 'sim');
  $('go-share').onclick = () => sharePlace(`Route to ${to.label} – ${APP_NAME}`, location.href);
}
async function startFromHere() {
  const route = state.routes[state.active];
  if (!route) { toast('Choose a start and destination first'); return; }
  const start = route.shape[0] as [number, number];
  const preview = (why: string) => { toast(why, 5000); startNav(route, 'sim'); };
  if (manualMe) return preview('Your location was set by hand, so this is a simulated drive along the route.');
  toast('Getting your GPS position…', 1500);
  const ok = await locate(false);
  if (!ok || !state.me) return preview('No GPS fix (permission denied or unavailable) – running a simulated drive along the route instead.');
  const away = haversine([state.me.lng, state.me.lat], start);
  if (away > 500 && state.from?.me) { // you are not where the route begins: re-route from your real position if that is sane
    if (away > 1_400_000 || state.me.acc > 3000) return preview('Your GPS position is not near this route – running a simulated drive along it instead.');
    state.from = { label: 'Your location', lng: state.me.lng, lat: state.me.lat, me: true };
    await computeRoute();
    if (!state.routes[0]) return;
    return startNav(state.routes[state.active], 'live');
  }
  if (away > 500) return preview('You are ' + fmtKm(away) + ' from the route start – running a simulated drive along it instead.');
  startNav(route, 'live');
}

// route lines + time bubbles
function drawRoutes() {
  for (const id of ['route-alt', 'route-case', 'route-line']) if (map.getLayer(id)) map.removeLayer(id);
  if (map.getSource('route')) map.removeSource('route');
  if (!state.routes.length) return;
  const feats = state.routes.map((r, i) => ({ type: 'Feature' as const, properties: { active: i === state.active, i }, geometry: { type: 'LineString' as const, coordinates: r.shape } }));
  map.addSource('route', { type: 'geojson', data: { type: 'FeatureCollection', features: feats } });
  const before = map.getLayer('traffic-solid') ? 'traffic-solid' : undefined;
  const lay = { 'line-cap': 'round' as const, 'line-join': 'round' as const };
  map.addLayer({ id: 'route-alt', type: 'line', source: 'route', filter: ['==', ['get', 'active'], false], paint: { 'line-color': state.dark ? '#7f8a98' : '#8d96a3', 'line-width': 6 }, layout: lay }, before);
  map.addLayer({ id: 'route-case', type: 'line', source: 'route', filter: ['==', ['get', 'active'], true], paint: { 'line-color': '#0b57d0', 'line-width': 10 }, layout: lay }, before);
  map.addLayer({ id: 'route-line', type: 'line', source: 'route', filter: ['==', ['get', 'active'], true], paint: { 'line-color': '#4285f4', 'line-width': 6.5 }, layout: lay }, before);
}
map.on('click', 'route-alt', (e) => { const i = e.features?.[0]?.properties?.i; if (typeof i === 'number') { e.originalEvent.cancelBubble = true; selectRoute(i); } });
map.on('mouseenter', 'route-alt', () => (map.getCanvas().style.cursor = 'pointer'));
map.on('mouseleave', 'route-alt', () => (map.getCanvas().style.cursor = ''));
let bubbles: maplibregl.Marker[] = [];
function clearBubbles() { bubbles.forEach((b) => b.remove()); bubbles = []; }
function drawBubbles() {
  clearBubbles();
  if (document.body.classList.contains('navigating')) return;
  const fastest = Math.min(...state.routes.map((r) => r.durationS));
  state.routes.forEach((r, i) => {
    const frac = [0.5, 0.38, 0.62][i] ?? 0.5;
    const [lng, lat] = pointAt(r.shape, r.cum, r.total * frac);
    const el = document.createElement('div'); el.className = `bubble ${i === state.active ? 'on' : ''}`;
    el.textContent = i === state.active || r.durationS === fastest ? fmtMinShort(r.durationS) : `${fmtMinShort(r.durationS)} (+${Math.round((r.durationS - fastest) / 60)})`;
    el.onclick = (ev) => { ev.stopPropagation(); selectRoute(i); };
    bubbles.push(new maplibregl.Marker({ element: el }).setLngLat([lng, lat]).addTo(map));
  });
}
map.on('style.load', () => { if (state.routes.length) drawBubbles(); });

// ------------------------------------------------------------------ map clicks: pick a point / what's here / road details
map.on('click', async (e) => {
  if ((e.originalEvent as any).cancelBubble) return;
  if (state.pick) {
    const which = state.pick; state.pick = null;
    const pt: Pt = { label: 'Dropped pin', sub: '', lng: e.lngLat.lng, lat: e.lngLat.lat };
    (state as any)[which] = pt; syncPoints(); computeRoute();
    reverse(API, pt.lng, pt.lat).then((full) => { Object.assign(pt, full); syncPoints(); if (state.routes.length) renderDetail(); });
    return;
  }
  if (state.traffic) {
    const hit = map.queryRenderedFeatures(e.point, { layers: ['traffic-hit'] })[0];
    if (hit) return roadPopup(e.lngLat);
  }
  if (!$('dir-view').hidden || document.body.classList.contains('navigating')) return;
  const pl: Place = { label: 'Dropped pin', sub: '', lng: e.lngLat.lng, lat: e.lngLat.lat };
  showPlace(pl, false);
  reverse(API, pl.lng, pl.lat).then((full) => { if (state.currentPlace === pl) { Object.assign(pl, full); renderPlaceCard(); } });
});
// right-click / long-press menu: directions from / to here
map.on('contextmenu', (e) => {
  const html = `<div class="ctx"><button data-a="me">Set my location here</button><button data-a="from">Directions from here</button><button data-a="to">Directions to here</button><button data-a="swap">🔋 Add battery-swap station here</button></div>`;
  const pop = new maplibregl.Popup({ closeButton: false }).setLngLat(e.lngLat).setHTML(html).addTo(map);
  pop.getElement().addEventListener('click', async (ev) => {
    const a = (ev.target as HTMLElement).dataset.a; if (!a) return; pop.remove();
    if (a === 'me') { // manual override: stop following the device, use this spot
      manualMe = true;
      setMe(e.lngLat.lng, e.lngLat.lat, 15);
      if (state.from?.me) { state.from = { label: 'Your location', lng: e.lngLat.lng, lat: e.lngLat.lat, me: true }; syncPoints(); if (state.to) computeRoute(); }
      toast('Your location set manually (tap ◎ to follow your device again)'); return;
    }
    if (a === 'swap') {
      const place = await reverse(API, e.lngLat.lng, e.lngLat.lat);
      const name = window.prompt('Name of this battery-swap station (e.g. Kodambakkam Railway Station)', place.label === 'Dropped pin' ? '' : place.label); if (!name) return;
      const l = userSwap(); l.push({ id: Date.now(), name, lng: e.lngLat.lng, lat: e.lngLat.lat, address: place.sub || '', hours: '', status: 'Added by you', confidence: 'not verified by Indofast' }); saveUserSwap(l);
      toast('Station saved on this device. Open 🔋 Battery swap to see it.'); if (nearKey === 'swap' && !$('nearby').hidden) showNearby('swap'); return;
    }
    const pt: Pt = { label: 'Dropped pin', sub: '', lng: e.lngLat.lng, lat: e.lngLat.lat };
    if ($('dir-view').hidden) openDirections();
    (state as any)[a] = pt; syncPoints(); computeRoute();
    reverse(API, pt.lng, pt.lat).then((full) => { Object.assign(pt, full); syncPoints(); if (state.routes.length) renderDetail(); });
  });
});

// ------------------------------------------------------------------ traffic overlay (every road, both directions)
function addTrafficLayers() {
  if (map.getSource('traffic')) return;
  map.addSource('traffic', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
  const color = ['case', state.dark ? true : false, ['get', 'darkColor'], ['get', 'color']] as any;
  const side = ['get', 'side'];
  const offset = ['interpolate', ['linear'], ['zoom'], 13, ['*', side, 1.2], 17, ['*', side, 5], 19, ['*', side, 9]] as any;
  const width = ['interpolate', ['linear'], ['zoom'], 12, 1, 16, 3.2, 19, 6] as any;
  const base = { type: 'line' as const, source: 'traffic', layout: { 'line-sort-key': ['get', 'layer'] as any, 'line-cap': 'butt' as const, 'line-join': 'round' as const } };
  const before = map.getLayer('road-name') ? 'road-name' : undefined;
  map.addLayer({ ...base, id: 'traffic-solid', filter: ['in', ['get', 'cong'], ['literal', ['free', 'moderate', 'nodata']]], paint: { 'line-color': color, 'line-width': width, 'line-offset': offset, 'line-opacity': ['match', ['get', 'cong'], 'nodata', 0.55, 0.95] as any } }, before);
  map.addLayer({ ...base, id: 'traffic-heavy', filter: ['==', ['get', 'cong'], 'heavy'], paint: { 'line-color': color, 'line-width': width, 'line-offset': offset, 'line-dasharray': [4, 1.5] } }, before);
  map.addLayer({ ...base, id: 'traffic-stand', filter: ['==', ['get', 'cong'], 'standstill'], paint: { 'line-color': color, 'line-width': ['interpolate', ['linear'], ['zoom'], 12, 1.25, 16, 4, 19, 7.5] as any, 'line-offset': offset, 'line-dasharray': [1.2, 1.2] } }, before);
  map.addLayer({ ...base, id: 'traffic-hit', paint: { 'line-color': '#000', 'line-opacity': 0, 'line-width': 22 } });
  map.addLayer({ id: 'traffic-label', type: 'symbol', source: 'traffic', filter: ['has', 'labelName'], layout: { 'symbol-placement': 'line', 'text-font': ['Noto Sans Regular'], 'text-size': 11, 'symbol-spacing': 320, 'text-field': ['step', ['zoom'], '', 15, ['get', 'labelName'], 16.5, ['get', 'labelDetail']] as any }, paint: { 'text-color': state.dark ? '#e8eaed' : '#202124', 'text-halo-color': state.dark ? '#202124' : '#fff', 'text-halo-width': 1.6 } });
  setTrafficVisible(state.traffic);
}
async function setTrafficVisible(v: boolean) {
  for (const id of ['traffic-solid', 'traffic-heavy', 'traffic-stand', 'traffic-hit', 'traffic-label']) if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', v ? 'visible' : 'none');
  const lg = $('traffic-legend'); lg.hidden = !v;
  let sim = false; try { sim = (await (await fetch(`${API}/traffic/meta`)).json()).simulated; } catch { /* offline */ }
  lg.innerHTML = (['free', 'moderate', 'heavy', 'standstill', 'nodata'] as const).map((k) => `<span><i style="background:${CONGESTION_STYLE[k].color}"></i>${CONGESTION_STYLE[k].word}</span>`).join('') + (sim ? '<span><b>SIMULATED data</b></span>' : '');
}
let trafficTimer: number | undefined;
async function refreshTraffic() {
  const src = map.getSource('traffic') as GeoJSONSource | undefined;
  if (!src || !state.traffic) return;
  if (map.getZoom() < 12.5) { src.setData({ type: 'FeatureCollection', features: [] }); return; }
  const b = map.getBounds();
  try { src.setData(await (await fetch(`${API}/traffic/overlay?bbox=${b.getWest()},${b.getSouth()},${b.getEast()},${b.getNorth()}`)).json()); } catch { /* service offline */ }
}
map.on('moveend', () => { clearTimeout(trafficTimer); trafficTimer = window.setTimeout(refreshTraffic, 250); });
setInterval(refreshTraffic, 15000);
async function roadPopup(ll: maplibregl.LngLat) {
  try {
    const r = await (await fetch(`${API}/traffic/at?lng=${ll.lng}&lat=${ll.lat}`)).json(); const d = r.details;
    const html = `<b>${esc(d.title)}</b><div class="kind">${d.kind}${d.lanes ? ` · ${d.lanes} lanes` : ''}${d.limitKph ? ` · limit ${d.limitKph} km/h` : ''}</div>` +
      d.directions.map((x: any) => `<div class="pop-dir"><b><span class="dot" style="background:${CONGESTION_STYLE[x.congestion as keyof typeof CONGESTION_STYLE].color}"></span>${x.dir === 'fwd' ? '▶' : '◀'} ${esc(x.heading)}${x.lanes ? ` · ${x.lanes} lanes` : ''}</b>${esc(x.text)}</div>`).join('');
    new maplibregl.Popup({ closeButton: true }).setLngLat(ll).setHTML(html).addTo(map);
  } catch { toast('Traffic service not reachable'); }
}

// ------------------------------------------------------------------ guidance pipeline: Kalman -> map-match -> announcer
const speak = (text: string, lang: Lang) => { if (!settings.voice || !('speechSynthesis' in window)) return; const u = new SpeechSynthesisUtterance(text); u.lang = { en: 'en-IN', ta: 'ta-IN', hi: 'hi-IN' }[lang]; speechSynthesis.cancel(); speechSynthesis.speak(u); };
let pipeline: null | { stop: () => void } = null;
// ---- live navigation: vehicle marker, travelled track, next-turn pin, missed-turn recovery
const vehEl = document.createElement('div'); vehEl.className = 'veh';
const vehMk = new maplibregl.Marker({ element: vehEl, rotationAlignment: 'viewport', pitchAlignment: 'viewport' });
const turnEl = document.createElement('div'); turnEl.className = 'turnpin';
const turnMk = new maplibregl.Marker({ element: turnEl });
const EMPTY_LINE = { type: 'Feature' as const, properties: {}, geometry: { type: 'LineString' as const, coordinates: [] as number[][] } };
function ensureNavLayers() {
  if (map.getSource('nav-done')) return;
  map.addSource('nav-done', { type: 'geojson', data: EMPTY_LINE }); map.addSource('nav-trail', { type: 'geojson', data: EMPTY_LINE });
  const lay = { 'line-cap': 'round' as const, 'line-join': 'round' as const };
  map.addLayer({ id: 'nav-done', type: 'line', source: 'nav-done', paint: { 'line-color': '#9aa6b5', 'line-width': 7 }, layout: lay });
  map.addLayer({ id: 'nav-trail', type: 'line', source: 'nav-trail', paint: { 'line-color': '#00c2ff', 'line-width': 3, 'line-opacity': 0.9, 'line-dasharray': [0.1, 1.8] }, layout: lay });
}
map.on('style.load', () => { if (pipeline) ensureNavLayers(); });
function clearNavLayers() { for (const id of ['nav-done', 'nav-trail']) { if (map.getLayer(id)) map.removeLayer(id); if (map.getSource(id)) map.removeSource(id); } }
const rotateVeh = (deg: number) => { vehEl.style.setProperty('--rot', `${deg}deg`); };

function stopNav() {
  pipeline?.stop(); pipeline = null; vehMk.remove(); turnMk.remove(); clearNavLayers();
  document.body.classList.remove('navigating', 'card-on'); $('hud').hidden = true; $('crbar').hidden = true; $('card').hidden = true;
  if (state.me) meMk.addTo(map);
  map.easeTo({ pitch: 0, bearing: 0, duration: 600 }); if (state.routes.length) drawBubbles();
}
const endRoute = () => { rerouting = false; stopNav(); clearInterval(demoTimer); toast('Route ended. Tap ✕ in the panel to clear it, or Start to go again.', 3500); };
$('hud-end').onclick = endRoute; $('nav-end').onclick = endRoute;

const RECALC: Record<Lang, string> = { en: 'You missed the turn. Finding a new route.', ta: 'நீங்கள் திருப்பத்தைத் தவறவிட்டீர்கள். புதிய வழியைத் தேடுகிறோம்.', hi: 'आपका मोड़ छूट गया। नया रास्ता ढूँढ रहे हैं।' };
const NEWROUTE: Record<Lang, string> = { en: 'New route found.', ta: 'புதிய வழி கிடைத்தது.', hi: 'नया रास्ता मिल गया।' };
let rerouting = false;
async function reroute(lng: number, lat: number, source: 'sim' | 'live') {
  if (rerouting) return; rerouting = true;
  toast('You missed the turn – finding a new route…', 4500); speak(RECALC[settings.lang], settings.lang);
  pipeline?.stop(); pipeline = null;
  state.from = { label: 'Your location', lng, lat, me: true };
  try { await computeRoute(); } finally { rerouting = false; }
  const r = state.routes[0];
  if (!r) { stopNav(); toast('Could not find a new route from here.'); return; }
  toast(`New route: ${fmtMin(r.durationS)} · ${fmtKm(r.total)}`, 4000); speak(NEWROUTE[settings.lang], settings.lang);
  startNav(r, source);
}

function startNav(route: Route, source: 'sim' | 'live') {
  stopNav(); clearBubbles();
  document.body.classList.add('navigating'); $('hud').hidden = false; $('crbar').hidden = state.traffic ? false : true;
  const mode: Mode = state.mode === 'multimodal' ? 'auto' : (state.mode as Mode);
  const filter = new PositionFilter(); const tracker = new RouteTracker(route); const ann = new Announcer(route, { mode, lang: settings.lang });
  vehEl.innerHTML = vehicleSvg(state.mode) + '<i class="veh-ring"></i>'; vehEl.dataset.mode = state.mode; vehEl.title = vehicleLabel(state.mode); rotateVeh(0);
  meMk.remove(); vehMk.setLngLat(route.shape[0] as [number, number]).addTo(map);
  ensureNavLayers();
  $('hud-miss').hidden = source !== 'sim';
  map.jumpTo({ center: route.shape[0] as [number, number], zoom: mode === 'pedestrian' ? 17.5 : 16.2, pitch: 45 });
  updateHud(route, ann, 0, 0);
  let lastBarAt = 0, stopped = false, bias = 0; const trail: number[][] = [];
  const onFix = (p0: TracePoint) => {
    const p = bias ? { ...p0, lng: p0.lng + bias / (111320 * Math.cos((p0.lat * Math.PI) / 180)) } : p0; // bias = "missed turn" test drift
    const st = filter.update(p);
    const tr = tracker.update([st.lng, st.lat], { t: p.t, heading: st.heading, speed: st.speed, accuracy: st.accuracy });
    for (const pr of ann.update(tr.along, st.speed)) { toast((pr as Prompt).text, 3500); speak(pr.text, settings.lang); }
    updateHud(route, ann, tr.along, st.speed);
    trail.push([st.lng, st.lat]); if (trail.length > 400) trail.shift();
    const done = route.shape.filter((_, i) => route.cum[i] <= tr.along) as number[][]; done.push(pointAt(route.shape, route.cum, tr.along) as number[]);
    (map.getSource('nav-done') as GeoJSONSource | undefined)?.setData({ ...EMPTY_LINE, geometry: { type: 'LineString', coordinates: done } });
    (map.getSource('nav-trail') as GeoJSONSource | undefined)?.setData({ ...EMPTY_LINE, geometry: { type: 'LineString', coordinates: trail } });
    if (tr.offRoute && (source === 'live' || bias > 0)) reroute(st.lng, st.lat, source);
    if (p.t - lastBarAt >= 3) { lastBarAt = p.t; if (state.traffic) updateCurrentRoad(st.lng, st.lat, st.heading); if (settings.shareProbes) queueProbe(st.lng, st.lat, st.heading, st.speed); }
  };
  $('hud-miss').onclick = () => { bias = 70; toast('Test: you drift 70 m off the route…', 2500); };
  let raf = 0, t0 = performance.now(), simScale = 1;
  const now = () => ((performance.now() - t0) / 1000) * simScale;
  const frame = () => {
    if (stopped) return;
    try {
      const s = filter.predict(now()); vehMk.setLngLat([s.lng, s.lat]);
      const bearing = s.speed > 1 ? s.heading : map.getBearing();
      map.jumpTo({ center: [s.lng, s.lat], bearing, pitch: Math.max(map.getPitch(), 45), zoom: Math.max(map.getZoom(), mode === 'pedestrian' ? 17.5 : 16.2) });
      rotateVeh(((s.heading - bearing) % 360 + 360) % 360);
    } catch { /* before first fix */ }
    raf = requestAnimationFrame(frame);
  };
  if (source === 'sim') {
    simScale = 4; const trace = simulateDrive(route, { speed: mode === 'pedestrian' ? 1.4 : mode === 'bicycle' ? 5 : 13, noiseM: 4, seed: 7 }); t0 = performance.now(); let i = 0;
    if (mode === 'pedestrian') simScale = 8; else if (mode === 'bicycle') simScale = 5;
    const tick = setInterval(() => { while (i < trace.length && trace[i].t <= now()) onFix(trace[i++]); if (i >= trace.length) { clearInterval(tick); toast('You have arrived – preview finished'); } }, 100);
    raf = requestAnimationFrame(frame); pipeline = { stop: () => { stopped = true; clearInterval(tick); cancelAnimationFrame(raf); } };
  } else {
    const t00 = Date.now();
    const id = navigator.geolocation.watchPosition((g) => { const t = (g.timestamp - t00) / 1000; t0 = performance.now() - t * 1000; simScale = 1; onFix({ t, lng: g.coords.longitude, lat: g.coords.latitude, accuracy: g.coords.accuracy, speed: g.coords.speed ?? undefined, heading: g.coords.heading ?? undefined }); }, (e) => toast(`Location: ${e.message}`), { enableHighAccuracy: true, maximumAge: 0 });
    raf = requestAnimationFrame(frame); pipeline = { stop: () => { stopped = true; navigator.geolocation.clearWatch(id); cancelAnimationFrame(raf); } };
  }
}
let lastTurnId = -1;
function updateHud(r: Route, ann: Announcer, along: number, speed: number) {
  const n = ann.next;
  if (n) {
    $('hud-arrow').innerHTML = turnArrowSvg(n, 64); $('hud-dist').textContent = fmtKm(Math.max(0, n.distAlong - along));
    $('hud-street').textContent = n.type === 'arrive' ? 'Destination' : (n.street ?? n.toward ?? stepSentence(n, settings.lang));
    const idx = r.steps.findIndex((s) => s.id === n.id); const nx = r.steps[idx + 1];
    $('hud-then').innerHTML = nx && nx.type !== 'arrive' && nx.distAlong - n.distAlong < 1500 ? `Then ${turnArrowSvg(nx, 18)} ${esc(stepSentence(nx, settings.lang))} · ${fmtKm(nx.distAlong - n.distAlong)}` : nx?.type === 'arrive' ? 'Then arrive at destination' : '';
    if (n.id !== lastTurnId) { lastTurnId = n.id; turnEl.innerHTML = turnArrowSvg(n, 34); turnMk.setLngLat(r.shape[n.vertex] as [number, number]).addTo(map); }
    turnEl.style.opacity = n.type === 'depart' ? '0' : '1';
  }
  $('hud-speed').innerHTML = `${Math.round(speed * 3.6)}<small> km/h</small>`;
  const remain = Math.max(0, r.total - along); $('hud-eta').textContent = `${fmtKm(remain)} · ${clock(Date.now() + (remain / Math.max(speed, state.mode === 'pedestrian' ? 1.2 : 5)) * 1000)}`;
}
async function updateCurrentRoad(lng: number, lat: number, heading: number) {
  try {
    const at = await (await fetch(`${API}/traffic/at?lng=${lng}&lat=${lat}&heading=${heading}&radius=30`)).json();
    if (at.error) { $('crbar').innerHTML = '<div class="cr-main"><b>Off mapped roads</b></div>'; return; }
    $('crbar').innerHTML = currentRoadBarHtml(await (await fetch(`${API}/traffic/bar?wayId=${at.wayId}&seg=${at.seg}&dir=${at.myDir ?? 'fwd'}`)).json());
  } catch { $('crbar').innerHTML = '<div class="cr-main"><b>Traffic service offline</b></div>'; }
}
let probeBuf: Array<{ wayId: number; seg: number; dir: string; speedKph: number }> = [];
async function queueProbe(lng: number, lat: number, heading: number, speed: number) {
  if (speed < 0.5) return;
  try { const at = await (await fetch(`${API}/traffic/at?lng=${lng}&lat=${lat}&heading=${heading}&radius=25`)).json(); if (at.wayId !== undefined && at.myDir) probeBuf.push({ wayId: at.wayId, seg: at.seg, dir: at.myDir, speedKph: speed * 3.6 }); } catch { /* ignore */ }
  if (probeBuf.length >= 5) { const edges = probeBuf; probeBuf = []; fetch(`${API}/traffic/probe`, { method: 'POST', body: JSON.stringify({ edges }) }).catch(() => {}); }
}

// ------------------------------------------------------------------ junction guidance card + Junction Zoom (demo)
let currentGuidance: DecisionGuidance | null = null;
function setupCard() {
  const card = $('card'); let x0 = 0, y0 = 0, drag = false;
  card.addEventListener('pointerdown', (e) => { drag = true; x0 = e.clientX; y0 = e.clientY; });
  window.addEventListener('pointerup', (e) => { if (!drag) return; drag = false; if (Math.abs(e.clientX - x0) > 80 || e.clientY - y0 > 50) hideCard(); card.style.transform = ''; });
  card.addEventListener('pointermove', (e) => { if (drag) card.style.transform = `translate(${e.clientX - x0}px, ${Math.max(0, e.clientY - y0)}px)`; });
  card.addEventListener('click', (e) => { if ((e.target as HTMLElement).dataset.act === 'report') reportWrong(); });
}
function hideCard() { $('card').hidden = true; document.body.classList.remove('card-on'); }
function showCard(g: DecisionGuidance) { currentGuidance = g; $('card').innerHTML = cardHtml(g, settings.lang, 180); $('card').hidden = false; document.body.classList.add('card-on'); }
let demoTimer: number | undefined;
function runDemoJunction() {
  stopNav(); clearBubbles(); clearInterval(demoTimer); document.body.classList.add('navigating');
  let dist = 1100; const spoken = new Set<string>(); let dismissed = false; const base = { zoom: 16, pitch: 0 };
  const south = (d: number): [number, number] => [DEMO_CENTER[0], DEMO_CENTER[1] + d / 110574];
  map.jumpTo({ center: south(dist), zoom: base.zoom, pitch: 0, bearing: 180 });
  $('card').addEventListener('pointerup', () => { dismissed = true; }, { once: true });
  demoTimer = window.setInterval(() => {
    dist -= 14;
    const phase = junctionPhase(dist); const cam = junctionCamera(dist, base);
    map.easeTo({ center: south(Math.max(dist, 0)), zoom: cam.zoom, pitch: cam.pitch, bearing: 180, duration: 240, easing: (t) => t });
    if (phase === 'hidden') { if (dist < 0) { hideCard(); clearInterval(demoTimer); map.easeTo({ zoom: base.zoom, pitch: 0, duration: 800 }); document.body.classList.remove('navigating'); toast('Junction passed – camera restored'); } return; }
    const g = analyseJunction(demoJunction(dist), { wayIds: [1001] });
    if (!dismissed) showCard(g);
    for (const mark of [750, 400, 150]) if (dist <= mark && !spoken.has(`${mark}`)) { spoken.add(`${mark}`); speak(g.text[settings.lang], settings.lang); }
  }, 250);
}
function reportWrong() {
  const what = window.prompt('What did you actually see? (e.g. "no underpass here", "flyover is on the left")'); if (what === null) return;
  const c = map.getCenter(); const list = readJson<unknown[]>('dhisai.reports', []);
  list.push({ at: new Date().toISOString(), lng: c.lng, lat: c.lat, junction: currentGuidance?.junctionId, shown: currentGuidance?.text.en, saw: what });
  localStorage.setItem('dhisai.reports', JSON.stringify(list));
  fetch(`${API}/traffic/report`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ lng: c.lng, lat: c.lat, junction: currentGuidance?.junctionId, shown: currentGuidance?.text.en, saw: what }) }).catch(() => {});
  toast(`Thanks – saved (${list.length} on this device).`);
}

// ------------------------------------------------------------------ layers menu, settings, about
$('btn-layers').onclick = () => { $('layers-menu').hidden = !$('layers-menu').hidden; };
$('layers-menu').addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest('button[data-layer]') as HTMLButtonElement | null; if (!b) return;
  const k = b.dataset.layer!; const q = (s: string) => document.querySelector(`#layers-menu [data-layer=${s}]`)!;
  if (k === 'map' || k === 'sat') { state.sat = k === 'sat'; q('map').classList.toggle('on', !state.sat); q('sat').classList.toggle('on', state.sat); restyle(); }
  if (k === 'traffic') { state.traffic = !state.traffic; b.classList.toggle('on', state.traffic); setTrafficVisible(state.traffic); refreshTraffic(); if (state.traffic && map.getZoom() < 14) map.easeTo({ center: DEMO_CENTER, zoom: 15.5 }); }
  if (k === 'dark') { state.dark = !state.dark; settings.autoDark = false; saveSettings(); b.classList.toggle('on', state.dark); restyle(); }
  if (k === 'demo') { $('layers-menu').hidden = true; runDemoJunction(); }
});
map.on('click', () => { $('layers-menu').hidden = true; });
document.querySelector('#layers-menu [data-layer=dark]')!.classList.toggle('on', state.dark);
window.addEventListener('keydown', (e) => { if (e.key === 'Escape') { stopNav(); clearInterval(demoTimer); hideCard(); state.pick = null; } });

const dlg = $<HTMLDialogElement>('dlg');
$('btn-about').addEventListener('click', (e) => { e.preventDefault(); dlg.innerHTML = `<h3>About ${APP_NAME}</h3>
  <p>Map data © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap contributors</a>, available under the <b>Open Database License (ODbL) 1.0</b>. Any modified or extended OSM database we publish is shared under the same licence (share-alike).</p>
  <p>${tiles.local ? 'Tiles, routing and search come from your own self-hosted stack.' : 'Dev fallback in use: tiles by <a href="https://openfreemap.org" target="_blank" rel="noopener">OpenFreeMap</a> (OpenMapTiles, data from OpenStreetMap), search by Photon, routing by a public Valhalla instance, nearby places by Overpass. Your searched text and route coordinates are sent to those services. Start the Docker stack to keep everything on your own servers.'}</p>
  <p>Satellite (optional): Sentinel-2 cloudless © EOX IT Services GmbH (contains modified Copernicus Sentinel data 2020), CC BY-NC-SA 4.0.</p>
  <p>Routing: Valhalla (MIT). Rendering: MapLibre GL JS. Fix wrong layer/lane/bridge data on openstreetmap.org – see docs/DATA_GAPS.md.</p>
  <form method="dialog"><button class="primary">Close</button></form>`; dlg.showModal(); });
$('btn-settings').onclick = () => {
  const cb = (k: keyof Settings, label: string) => `<label><input type="checkbox" data-k="${k}" ${settings[k] ? 'checked' : ''}> ${label}</label>`;
  dlg.innerHTML = `<h3>Settings</h3>
    <label>Voice & text language <select data-k="lang"><option value="en">English</option><option value="ta">தமிழ் (Tamil)</option><option value="hi">हिन्दी (Hindi)</option></select></label>
    ${cb('voice', 'Voice guidance')}${cb('avoidTolls', 'Avoid tolls')}${cb('avoidHighways', 'Avoid highways')}${cb('avoidFerries', 'Avoid ferries')}
    ${cb('simplerTurns', 'Prefer simpler turns (fewer, easier turns, even if slightly longer)')}${cb('avoidUnprotected', 'Avoid unprotected turns across heavy traffic when the alternative costs < 1 min')}
    ${cb('autoDark', 'Dark mode automatically at night')}<hr><b>Privacy</b>
    ${cb('shareProbes', 'Share anonymous road speeds to improve live traffic (off by default; no account, no location trail stored)')}
    <p><button id="btn-export">Export my wrong-guidance reports</button> <button id="btn-wipe">Delete all data on this device</button></p>
    <form method="dialog"><button class="primary">Done</button></form>`;
  (dlg.querySelector('[data-k=lang]') as HTMLSelectElement).value = settings.lang;
  dlg.onchange = (e) => { const el = e.target as HTMLInputElement; const k = el.dataset.k as keyof Settings; if (!k) return; (settings as any)[k] = el.type === 'checkbox' ? el.checked : el.value; saveSettings(); syncOpts(); if (k === 'autoDark' && settings.autoDark) { state.dark = isNight(); restyle(); } if (state.routes.length) { computeRoute(); } };
  dlg.querySelector('#btn-export')!.addEventListener('click', (e) => { e.preventDefault(); const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([localStorage.getItem('dhisai.reports') ?? '[]'], { type: 'application/json' })); a.download = 'dhisai-reports.json'; a.click(); });
  dlg.querySelector('#btn-wipe')!.addEventListener('click', (e) => { e.preventDefault(); localStorage.clear(); delete saved.home; delete saved.work; recents.length = 0; probeBuf = []; renderChips(); toast('All local data deleted'); });
  dlg.showModal();
};
setupCard();

// ------------------------------------------------------------------ deep links: #/place/lat,lng and #/dir/lat,lng/lat,lng/mode
async function openFromHash() {
  const parts = location.hash.replace(/^#\/?/, '').split('/');
  const ll = (s?: string) => { const m = s?.split(',').map(Number); return m && m.length === 2 && m.every(Number.isFinite) ? { lat: m[0], lng: m[1] } : null; };
  if (parts[0] === 'place' && ll(parts[1])) {
    const c = ll(parts[1])!; const p: Place = { label: 'Dropped pin', sub: '', lng: c.lng, lat: c.lat };
    showPlace(p); reverse(API, c.lng, c.lat).then((full) => { if (state.currentPlace === p) { Object.assign(p, full); renderPlaceCard(); } });
  } else if (parts[0] === 'dir' && ll(parts[1]) && ll(parts[2])) {
    const a = ll(parts[1])!, b = ll(parts[2])!;
    if (parts[3] && ['auto', 'motorcycle', 'pedestrian', 'bicycle'].includes(parts[3])) { state.mode = parts[3]; document.querySelectorAll('#modes button[data-mode]').forEach((x) => x.classList.toggle('on', (x as HTMLElement).dataset.mode === state.mode)); }
    state.from = { label: 'Start', sub: '', ...a }; state.to = { label: 'Destination', sub: '', ...b };
    openDirections();
    reverse(API, a.lng, a.lat).then((p) => { if (state.from) { Object.assign(state.from, p); syncPoints(); } });
    reverse(API, b.lng, b.lat).then((p) => { if (state.to) { Object.assign(state.to, p); syncPoints(); if (state.routes.length) renderDetail(); } });
  }
}
if (location.hash.length > 2) map.once('load', openFromHash);
