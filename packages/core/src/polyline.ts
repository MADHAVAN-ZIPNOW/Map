import type { LngLat } from './geo';

/** Decode an encoded polyline (Valhalla uses precision 6) into [lng, lat] points. */
export function decodePolyline(str: string, precision = 6): LngLat[] {
  const factor = 10 ** precision;
  const out: LngLat[] = [];
  let index = 0;
  let lat = 0;
  let lng = 0;
  while (index < str.length) {
    for (const axis of [0, 1]) {
      let result = 0;
      let shift = 0;
      let b: number;
      do {
        b = str.charCodeAt(index++) - 63;
        result |= (b & 0x1f) << shift;
        shift += 5;
      } while (b >= 0x20);
      const d = result & 1 ? ~(result >> 1) : result >> 1;
      if (axis === 0) lat += d;
      else lng += d;
    }
    out.push([lng / factor, lat / factor]);
  }
  return out;
}

export function encodePolyline(pts: LngLat[], precision = 6): string {
  const factor = 10 ** precision;
  let pLat = 0;
  let pLng = 0;
  let out = '';
  const enc = (v: number) => {
    let n = v < 0 ? ~(v << 1) : v << 1;
    let s = '';
    while (n >= 0x20) {
      s += String.fromCharCode((0x20 | (n & 0x1f)) + 63);
      n >>= 5;
    }
    return s + String.fromCharCode(n + 63);
  };
  for (const [lng, lat] of pts) {
    const la = Math.round(lat * factor);
    const lo = Math.round(lng * factor);
    out += enc(la - pLat) + enc(lo - pLng);
    pLat = la;
    pLng = lo;
  }
  return out;
}
