import type { StyleSpecification, LayerSpecification } from 'maplibre-gl';

export const APP_NAME = 'Dhisai'; // single place to rename the app

export interface StyleOpts {
  tilesUrl: string; // TileJSON url (local Martin or fallback)
  glyphs: string;
  extraAttribution?: string;
  dark: boolean;
  satellite: boolean;
}

/**
 * Fully custom style (own colours, fonts, no third-party style) over OpenMapTiles-schema vector tiles that we serve.
 * Multi-level roads: every road class has a casing; bridges get a wider darker casing plus a soft shadow;
 * tunnels are dashed and faded; flyover names are labelled distinctly.
 */
export function buildStyle(o: StyleOpts): StyleSpecification {
  const d = o.dark;
  const c = d
    ? { bg: '#14181d', land: '#1a2027', park: '#183222', water: '#0d2233', bldg: '#222a33', road: '#3a4552', roadMain: '#56667a', casing: '#0c0f13', bridge: '#8fa3ba', bridgeCase: '#05070a', tunnel: '#2c3540', label: '#d6dde6', halo: '#14181d', flyover: '#ffb74d' }
    : { bg: '#f2efe9', land: '#f2efe9', park: '#c8e6c0', water: '#99cdf5', bldg: '#e6e1d6', road: '#ffffff', roadMain: '#fde29a', casing: '#d3cdbf', bridge: '#ffffff', bridgeCase: '#5d6670', tunnel: '#e3e5e8', label: '#2a3138', halo: '#ffffff', flyover: '#b3470a' };

  const roadClasses: Array<[string, number, string]> = [
    ['motorway', 9, d ? c.roadMain : '#f9b84e'], ['trunk', 8, d ? c.roadMain : '#fcd073'], ['primary', 7, c.roadMain],
    ['secondary', 5.5, c.road], ['tertiary', 4.5, c.road], ['minor', 3, c.road], ['service', 2, c.road],
  ];
  const w = (base: number, extra = 0) => ['interpolate', ['exponential', 1.5], ['zoom'], 10, (base + extra) * 0.12, 14, (base + extra) * 0.5, 18, (base + extra) * 2.4] as any;
  const clsFilter = (cls: string) => ['==', ['get', 'class'], cls] as any;
  const brunnel = (v: string | null) => (v ? ['==', ['get', 'brunnel'], v] : ['!', ['in', ['get', 'brunnel'], ['literal', ['bridge', 'tunnel']]]]) as any;

  const road: LayerSpecification[] = [];
  const roadLayer = (suffix: string, bn: string | null, extraFilter?: any): void => {
    const all = (...f: any[]): any => ['all', ['==', ['geometry-type'], 'LineString'], ...f];
    for (const [cls, width, fill] of roadClasses) {
      const f: any = all(clsFilter(cls), brunnel(bn), ...(extraFilter ? [extraFilter] : []));
      if (bn === 'bridge')
        road.push({ id: `shadow-${cls}`, type: 'line', source: 'omt', 'source-layer': 'transportation', minzoom: 13, filter: f, paint: { 'line-color': '#000', 'line-opacity': d ? 0.55 : 0.22, 'line-blur': 4, 'line-translate': [2, 4], 'line-width': w(width, 5) }, layout: { 'line-cap': 'butt' } });
      road.push({ id: `case-${suffix}-${cls}`, type: 'line', source: 'omt', 'source-layer': 'transportation', filter: f,
        paint: { 'line-color': bn === 'bridge' ? c.bridgeCase : c.casing, 'line-width': w(width, bn === 'bridge' ? 2.2 : 1.2), 'line-opacity': bn === 'tunnel' ? 0.5 : 1, ...(bn === 'tunnel' ? { 'line-dasharray': [2, 1.2] } : {}) },
        layout: { 'line-cap': bn === 'bridge' ? 'butt' : 'round', 'line-join': 'round' } });
      road.push({ id: `fill-${suffix}-${cls}`, type: 'line', source: 'omt', 'source-layer': 'transportation', filter: f,
        paint: { 'line-color': bn === 'tunnel' ? c.tunnel : bn === 'bridge' ? c.bridge : fill, 'line-width': w(width), ...(bn === 'tunnel' ? { 'line-dasharray': [3, 1.5] } : {}) },
        layout: { 'line-cap': bn === 'bridge' ? 'butt' : 'round', 'line-join': 'round' } });
    }
  };
  roadLayer('tunnel', 'tunnel');
  roadLayer('ground', null);
  roadLayer('bridge', 'bridge');

  const layers: LayerSpecification[] = [
    { id: 'bg', type: 'background', paint: { 'background-color': c.bg } },
    ...(o.satellite ? ([{ id: 'sat', type: 'raster', source: 'sat' }] as LayerSpecification[]) : []),
    ...(o.satellite ? [] : ([
      { id: 'landuse-res', type: 'fill', source: 'omt', 'source-layer': 'landuse', filter: ['in', ['get', 'class'], ['literal', ['residential', 'commercial', 'retail', 'industrial']]] as any, paint: { 'fill-color': d ? '#1d242c' : '#ece8df' } },
      { id: 'landcover', type: 'fill', source: 'omt', 'source-layer': 'landcover', paint: { 'fill-color': c.park, 'fill-opacity': 0.6 } },
      { id: 'landuse', type: 'fill', source: 'omt', 'source-layer': 'landuse', filter: ['in', ['get', 'class'], ['literal', ['park', 'cemetery', 'pitch', 'grass']]], paint: { 'fill-color': c.park } },
      { id: 'water', type: 'fill', source: 'omt', 'source-layer': 'water', paint: { 'fill-color': c.water } },
      { id: 'building', type: 'fill', source: 'omt', 'source-layer': 'building', minzoom: 14, paint: { 'fill-color': c.bldg, 'fill-opacity': 0.9 } },
      ...road,
    ] as LayerSpecification[])),
    { id: 'road-name', type: 'symbol', source: 'omt', 'source-layer': 'transportation_name', minzoom: 14,
      filter: ['!=', ['get', 'brunnel'], 'bridge'] as any,
      layout: { 'symbol-placement': 'line', 'text-field': ['coalesce', ['get', 'name'], ['get', 'ref']] as any, 'text-font': ['Noto Sans Regular'], 'text-size': 11 },
      paint: { 'text-color': c.label, 'text-halo-color': c.halo, 'text-halo-width': 1.4 } },
    // flyovers are labelled distinctly so a bridge is never mistaken for the road beneath it
    { id: 'flyover-name', type: 'symbol', source: 'omt', 'source-layer': 'transportation_name', minzoom: 13.5,
      filter: ['==', ['get', 'brunnel'], 'bridge'] as any,
      layout: { 'symbol-placement': 'line', 'text-field': ['concat', ['coalesce', ['get', 'name'], ['get', 'ref'], 'Flyover'], '  ▲ flyover'] as any, 'text-font': ['Noto Sans Bold'], 'text-size': 11 },
      paint: { 'text-color': c.flyover, 'text-halo-color': c.halo, 'text-halo-width': 1.6 } },
    { id: 'poi', type: 'symbol', source: 'omt', 'source-layer': 'poi', minzoom: 16, filter: ['<=', ['get', 'rank'], 25] as any,
      layout: { 'text-field': ['get', 'name'] as any, 'text-font': ['Noto Sans Regular'], 'text-size': 11, 'text-anchor': 'top', 'text-offset': [0, 0.4] },
      paint: { 'text-color': d ? '#9fb0c0' : '#5f6b76', 'text-halo-color': c.halo, 'text-halo-width': 1.3 } },
    { id: 'place', type: 'symbol', source: 'omt', 'source-layer': 'place', maxzoom: 15,
      layout: { 'text-field': ['coalesce', ['get', 'name:latin'], ['get', 'name']] as any, 'text-font': ['Noto Sans Bold'], 'text-size': ['interpolate', ['linear'], ['zoom'], 6, 11, 14, 16] as any },
      paint: { 'text-color': c.label, 'text-halo-color': c.halo, 'text-halo-width': 1.6 } },
  ];

  return {
    version: 8,
    name: APP_NAME,
    glyphs: o.glyphs,
    sources: {
      omt: { type: 'vector', url: o.tilesUrl, attribution: '© OpenStreetMap contributors' },
      // Free imagery with attribution: EOX Sentinel-2 cloudless (CC BY-NC-SA 4.0 - non-commercial). Swap for your own ortho tiles if needed.
      sat: { type: 'raster', tileSize: 256, maxzoom: 13, tiles: ['https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2020_3857/default/g/{z}/{y}/{x}.jpg'], attribution: 'Sentinel-2 cloudless © EOX (contains modified Copernicus Sentinel data 2020)' },
    },
    layers,
  } as StyleSpecification;
}
