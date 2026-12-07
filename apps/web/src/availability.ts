/**
 * Battery availability adapter.
 *
 * HONESTY RULE: there is no public, licensed source of live Indofast battery counts
 * (see docs/DATA_SOURCES.md). So the default provider answers "unknown" and the UI says so.
 * A real provider can be plugged in later ONLY with an official Indofast / TNEV agreement.
 * Never estimate or invent numbers here.
 */
export interface Availability {
  status: 'ready' | 'low' | 'none' | 'unknown';
  batteriesReady: number | null;
  batteriesTotal: number | null;
  lastUpdated: string | null; // ISO time, null when unknown
  source: string;
  sourceUrl: string;
  note?: string;
}

export interface AvailabilityProvider {
  readonly name: string;
  getAvailability(stationId: string): Promise<Availability>;
}

/** Default: no live data exists legally, say so. */
export const noneProvider: AvailabilityProvider = {
  name: 'none',
  async getAvailability() {
    return { status: 'unknown', batteriesReady: null, batteriesTotal: null, lastUpdated: null, source: 'No live data source', sourceUrl: 'https://map.indofastenergy.com/', note: 'Live battery counts are only inside the Indofast app.' };
  },
};

/**
 * Placeholder for a FUTURE official feed (Indofast partner API or TNEV).
 * Set baseUrl + token only after written permission. Until then it falls back to "unknown".
 */
export function officialProvider(cfg: { baseUrl?: string; token?: string } = {}): AvailabilityProvider {
  return {
    name: 'official-placeholder',
    async getAvailability(stationId) {
      if (!cfg.baseUrl) return noneProvider.getAvailability(stationId);
      try {
        const r = await fetch(`${cfg.baseUrl.replace(/\/$/, '')}/stations/${encodeURIComponent(stationId)}/availability`, { headers: cfg.token ? { authorization: `Bearer ${cfg.token}` } : {} });
        if (!r.ok) throw new Error(String(r.status));
        const j = await r.json(); // expected shape: { batteries_ready, batteries_total, updated_at }
        const ready = Number.isFinite(j.batteries_ready) ? Number(j.batteries_ready) : null;
        const total = Number.isFinite(j.batteries_total) ? Number(j.batteries_total) : null;
        const status = ready === null ? 'unknown' : ready === 0 ? 'none' : ready <= 2 ? 'low' : 'ready';
        return { status, batteriesReady: ready, batteriesTotal: total, lastUpdated: j.updated_at ?? null, source: 'Official partner feed', sourceUrl: cfg.baseUrl };
      } catch { return noneProvider.getAvailability(stationId); }
    },
  };
}

export const availabilityProvider: AvailabilityProvider = noneProvider;

const COLOUR = { ready: '#1e8e3e', low: '#f29900', none: '#d93025', unknown: '#80868b' } as const;

/** Small HTML block for a station card / popup. Always shows source and last-updated. */
export function availabilityHtml(a: Availability, esc: (s: string) => string): string {
  const label = a.status === 'unknown' ? 'Availability unknown' : a.status === 'none' ? 'No batteries ready' : `${a.batteriesReady} battery${a.batteriesReady === 1 ? '' : 'ies'} ready${a.batteriesTotal != null ? ` of ${a.batteriesTotal}` : ''}`;
  const when = a.lastUpdated ? `Last updated: ${esc(new Date(a.lastUpdated).toLocaleString())}` : 'Last updated: never (no live feed)';
  return `<div class="avail"><span class="dot" style="background:${COLOUR[a.status]}"></span><b>${esc(label)}</b>
    <small>${when} · Source: <a href="${esc(a.sourceUrl)}" target="_blank" rel="noopener">${esc(a.source)}</a></small>
    ${a.status === 'unknown' ? `<small>${esc(a.note ?? '')}</small><a class="pill" href="https://play.google.com/store/apps/details?id=com.indofast.rider" target="_blank" rel="noopener">Check in Indofast app</a>` : ''}</div>`;
}
