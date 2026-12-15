/**
 * In-app update prompt for the installed Android app (the APK).
 * The app build tells the web app which version it is, by any of
 *   - VITE_APP_VERSION at build time (apps/android does this), or
 *   - window.DHISAI_APP_VERSION = '1.2.3' set by a wrapper before the page script runs, or
 *   - loading the page with ?appv=1.2.3 (testing)
 * Ordinary web visitors have none, so they never see the popup (the web app is always the latest).
 * VITE_SITE is the public site that hosts /get/ (needed in the app, where the page origin is local).
 * Source of truth: /get/latest.json (written by infra/scripts/apk-manifest.mjs). No tracking, no identifiers sent.
 */
export interface UpdateManifest { version: string | null; apk: string | null; minSupported?: string; notes?: string[]; sizeBytes?: number | null }

/** Compare dotted numeric versions: 1 if a > b, -1 if a < b, 0 if equal. Missing parts count as 0. */
export function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map((n) => parseInt(n, 10) || 0), pb = b.split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d) return d > 0 ? 1 : -1;
  }
  return 0;
}

/** Decide what to show. Pure, so it is unit-tested. */
export function updateDecision(current: string, m: UpdateManifest, dismissed?: string | null): 'none' | 'optional' | 'required' {
  if (!m.version || !m.apk) return 'none';
  if (compareVersions(m.version, current) <= 0) return 'none';
  if (m.minSupported && compareVersions(current, m.minSupported) < 0) return 'required'; // too old: cannot dismiss
  return dismissed === m.version ? 'none' : 'optional';
}

export function installedAppVersion(): string | null {
  const w = window as any;
  return w.DHISAI_APP_VERSION ?? (import.meta as any).env?.VITE_APP_VERSION ?? new URLSearchParams(location.search).get('appv') ?? null;
}

const siteBase = (): string => {
  const s = (import.meta as any).env?.VITE_SITE as string | undefined;
  return s ? s.replace(/\/?$/, '/') : document.baseURI;
};

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));

export async function checkForUpdate(manifestUrl = new URL('get/latest.json', siteBase()).href): Promise<void> {
  const current = installedAppVersion();
  if (!current) return;
  let m: UpdateManifest;
  try { const r = await fetch(manifestUrl, { cache: 'no-store' }); if (!r.ok) return; m = await r.json(); } catch { return; }
  let dismissed: string | null = null;
  try { dismissed = localStorage.getItem('dhisai.update.dismissed'); } catch { /* private mode */ }
  const d = updateDecision(current, m, dismissed);
  if (d === 'none') return;

  const dlg = document.createElement('dialog');
  dlg.setAttribute('aria-labelledby', 'upd-t');
  const notes = (m.notes ?? []).slice(0, 5).map((n) => `<li>${esc(n)}</li>`).join('');
  dlg.innerHTML = `<h3 id="upd-t" style="margin:0 0 6px">${d === 'required' ? 'Update required' : 'Update available'}</h3>
    <p style="margin:0 0 10px;color:var(--muted)">Version ${esc(m.version)} is ready${m.sizeBytes ? ` (${(m.sizeBytes / 1048576).toFixed(1)} MB)` : ''}. You have ${esc(current)}.${d === 'required' ? ' This version is no longer supported.' : ''}</p>
    ${notes ? `<ul style="margin:0 0 12px;padding-left:20px">${notes}</ul>` : ''}
    <div style="display:flex;gap:8px;justify-content:flex-end;flex-wrap:wrap">
      ${d === 'optional' ? '<button id="upd-later" type="button">Later</button>' : ''}
      <a id="upd-go" href="${esc(new URL('get/', siteBase()).href)}" target="_blank" rel="noopener" style="background:var(--accent);color:var(--accent-fg);padding:10px 18px;border-radius:10px;text-decoration:none;font-weight:600;min-height:40px;display:inline-flex;align-items:center">Update</a>
    </div>`;
  if (d === 'required') dlg.addEventListener('cancel', (e) => e.preventDefault()); // Esc cannot close it
  document.body.appendChild(dlg);
  dlg.querySelector('#upd-later')?.addEventListener('click', () => { try { localStorage.setItem('dhisai.update.dismissed', String(m.version)); } catch { /* ignore */ } dlg.close(); dlg.remove(); });
  dlg.showModal();
}
