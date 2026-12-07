import { CONGESTION_STYLE, arrowAngle, type CurrentRoadBar, type DecisionGuidance, type BranchView, type Step } from '@dhisai/core';

const COL = { go: '#0072B2', goGlow: '#56B4E9', dim: '#7b8794', warn: '#D55E00' };

/** Big arrow whose shape follows the real angle of the turn (not a generic left/right glyph). */
export function turnArrowSvg(step: Pick<Step, 'angle' | 'type'>, size = 64, col = COL.go): string {
  if (step.type === 'arrive') return `<svg viewBox="0 0 100 100" width="${size}" height="${size}"><circle cx="50" cy="42" r="14" fill="${col}"/><rect x="46" y="54" width="8" height="30" rx="3" fill="${col}"/></svg>`;
  if (step.type === 'roundabout') return `<svg viewBox="0 0 100 100" width="${size}" height="${size}"><circle cx="50" cy="46" r="20" fill="none" stroke="${col}" stroke-width="7"/><path d="M50 98 V70" stroke="${col}" stroke-width="9" stroke-linecap="round"/><path d="M78 20 l8 14 l-16 0z" fill="${col}"/></svg>`;
  const a = (arrowAngle(step.angle, step.type) * Math.PI) / 180;
  const cx = 50, cy = 56, len = 38;
  const ex = cx + len * Math.sin(a), ey = cy - len * Math.cos(a);
  const hx = (r: number) => ex + 18 * Math.sin(a + r), hy = (r: number) => ey - 18 * Math.cos(a + r);
  const back = Math.PI;
  const uturn = step.type === 'uturn';
  const path = uturn
    ? `M42 96 V40 a16 16 0 0 1 32 0 V70`
    : `M50 96 V${cy} L${ex.toFixed(1)} ${ey.toFixed(1)}`;
  const head = uturn
    ? `<path d="M64 62 h20 l-10 18z" fill="${col}"/>`
    : `<path d="M${ex.toFixed(1)} ${ey.toFixed(1)} L${hx(back - 0.6).toFixed(1)} ${hy(back - 0.6).toFixed(1)} L${hx(back + 0.6).toFixed(1)} ${hy(back + 0.6).toFixed(1)}z" fill="${col}"/>`;
  return `<svg viewBox="0 0 100 100" width="${size}" height="${size}"><path d="${path}" fill="none" stroke="${col}" stroke-width="10" stroke-linecap="round" stroke-linejoin="round"/>${head}</svg>`;
}

/** Compact label for the diagram: "Flyover - upper level" -> "Flyover · upper". */
function shortLabel(l: string): string {
  return l.replace(' road', '').replace(' level', '').replace(' - ', ' · ');
}

const LEVEL_Y: Record<string, number> = { upper: 28, ground: 62, lower: 96 };

/** Side-view of stacked roads (flyover over surface over underpass) or a plan-view fan when levels are unknown. */
export function junctionDiagramSvg(g: DecisionGuidance, w = 455, h = 120): string {
  const levels = new Set(g.branches.map((b) => b.level));
  const stacked = levels.size > 1;
  const parts: string[] = [];
  const mark = (x: number, y: number) => `<g transform="translate(${x},${y})"><circle r="9" fill="${COL.warn}"/><path d="M-4 -4 L4 4 M4 -4 L-4 4" stroke="#fff" stroke-width="2.4" stroke-linecap="round"/></g>`;
  if (stacked) {
    const sorted = [...g.branches].sort((a, b) => LEVEL_Y[a.level] - LEVEL_Y[b.level]);
    // fan out several branches that share a level
    const seen = new Map<string, number>();
    for (const b of sorted) {
      const idx = seen.get(b.level) ?? 0;
      seen.set(b.level, idx + 1);
      const y = LEVEL_Y[b.level] + (b.level === 'ground' ? idx * 18 - 9 : 0);
      const on = b.recommended;
      const stroke = on ? COL.go : COL.dim;
      const sw = on ? 9 : 5;
      const dash = b.dontTake ? '7 5' : '';
      // road drops/rises from the shared approach (left) to its own level (right)
      const d = `M10 62 C70 62, 90 ${y}, 150 ${y} L${w - 140} ${y}`;
      if (on) parts.push(`<path d="${d}" fill="none" stroke="${COL.goGlow}" stroke-width="${sw + 7}" stroke-linecap="round" opacity=".35"/>`);
      parts.push(`<path d="${d}" fill="none" stroke="${stroke}" stroke-width="${sw}" stroke-linecap="round" stroke-dasharray="${dash}" opacity="${on ? 1 : 0.55}"/>`);
      if (b.kind === 'flyover') parts.push(`<path d="M150 ${y + 6} v14 M${w - 150} ${y + 6} v14" stroke="${stroke}" stroke-width="3" opacity=".5"/>`);
      const tag = shortLabel(b.label);
      parts.push(`<text x="${w - 126}" y="${y + 4}" font-size="16" font-weight="${on ? 700 : 500}" fill="${on ? COL.go : '#8b97a3'}">${esc(tag)}</text>`);
      if (b.dontTake) parts.push(mark(w - 134, y));
      else if (on) parts.push(`<path d="M${w - 146} ${y - 7} l12 7 l-12 7z" fill="${COL.go}"/>`);
    }
    parts.push(`<rect x="2" y="55" width="20" height="14" rx="3" fill="${COL.dim}" opacity=".6"/><text x="26" y="66" font-size="10" fill="#9aa5b1">you</text>`);
  } else {
    // plan view: roads fan out ahead of the driver
    const n = g.branches.length;
    g.branches.forEach((b, i) => {
      const ang = ((i - (n - 1) / 2) * 38 * Math.PI) / 180;
      const x1 = 40, y1 = h / 2;
      const x2 = x1 + 150 * Math.cos(ang), y2 = y1 + 150 * Math.sin(ang) * 0.7;
      const on = b.recommended;
      parts.push(`<path d="M${x1} ${y1} L${x2.toFixed(1)} ${y2.toFixed(1)}" stroke="${on ? COL.go : COL.dim}" stroke-width="${on ? 10 : 5}" stroke-linecap="round" stroke-dasharray="${b.dontTake ? '7 5' : ''}" opacity="${on ? 1 : 0.55}"/>`);
      parts.push(`<text x="${(x2 + 6).toFixed(1)}" y="${(y2 + 4).toFixed(1)}" font-size="16" font-weight="${on ? 700 : 500}" fill="${on ? COL.go : '#8b97a3'}">${esc(shortLabel(b.label))}</text>`);
      if (b.dontTake) parts.push(mark(x2 - 10, y2));
    });
  }
  return `<svg viewBox="0 0 ${w} ${h}" width="100%" height="100%" preserveAspectRatio="xMidYMid meet" role="img" aria-label="Junction diagram">${parts.join('')}</svg>`;
}

/** Star diagram for junctions with 5+ roads: every road at its true bearing, route road bold. */
export function miniJunctionSvg(g: DecisionGuidance, approachBearing: number, size = 110): string {
  const parts: string[] = [`<circle cx="55" cy="55" r="5" fill="${COL.dim}"/>`];
  const rel = (b: number) => (((b - approachBearing + 180) % 360) * Math.PI) / 180; // approach comes from the bottom
  for (const b of g.branches) {
    const a = rel(b.bearing);
    const x = 55 + 45 * Math.sin(a), y = 55 + 45 * Math.cos(a);
    parts.push(`<path d="M55 55 L${x.toFixed(1)} ${y.toFixed(1)}" stroke="${b.recommended ? COL.go : COL.dim}" stroke-width="${b.recommended ? 8 : 4}" stroke-linecap="round" opacity="${b.recommended ? 1 : 0.5}"/>`);
  }
  parts.push(`<path d="M55 55 L55 100" stroke="${COL.dim}" stroke-width="5" stroke-linecap="round" opacity=".6"/>`);
  return `<svg viewBox="0 0 110 110" width="${size}" height="${size}">${parts.join('')}</svg>`;
}

const ARROW: Record<string, string> = { through: '↑', left: '↰', slight_left: '↖', sharp_left: '↲', right: '↱', slight_right: '↗', sharp_right: '↳', reverse: '↶' };

export function laneRowHtml(g: DecisionGuidance): string {
  if (!g.lane || !g.approachLanes) return '';
  return `<div class="lanes" aria-label="Lane guidance">${g.approachLanes
    .map((l, i) => `<span class="lane ${g.lane!.indices.includes(i) ? 'on' : ''}">${l.dirs.map((d) => ARROW[d] ?? '↑').join('')}</span>`)
    .join('')}</div>`;
}

export function cardHtml(g: DecisionGuidance, lang: 'en' | 'ta' | 'hi', approachBearing: number): string {
  const conf = g.confidence !== 'high' ? `<span class="conf ${g.confidence}">${g.confidence === 'low' ? 'Low confidence' : 'Medium confidence'}</span>` : '';
  const diagram = g.needsMiniDiagram && !g.isDecisionPoint ? miniJunctionSvg(g, approachBearing) : junctionDiagramSvg(g);
  return `
    <div class="card-grab"></div>
    <div class="card-body">
      <div class="diagram">${diagram}</div>
      <div class="card-text">
        <div class="card-dist">${Math.round(g.distanceAheadM)} m</div>
        <p>${esc(g.text[lang])}</p>
        ${conf}${laneRowHtml(g)}
        <button class="link" data-act="report">Report wrong guidance</button>
      </div>
    </div>`;
}

export function currentRoadBarHtml(b: CurrentRoadBar & { aheadM?: number }): string {
  const total = Math.max(1, b.aheadM ?? 1);
  const runs = b.ahead
    .map((r, i) => {
      const next = b.ahead[i + 1]?.fromM ?? total;
      const pct = Math.max(2, ((next - r.fromM) / total) * 100);
      const st = CONGESTION_STYLE[r.congestion];
      const pattern = r.congestion === 'heavy' ? 'repeating-linear-gradient(90deg,var(--c) 0 6px,transparent 6px 9px)' : r.congestion === 'standstill' ? 'repeating-linear-gradient(90deg,var(--c) 0 2px,transparent 2px 4px)' : 'var(--c)';
      return `<i style="--c:${st.color};flex:${pct};background:${pattern}" title="${st.word}"></i>`;
    })
    .join('');
  const sp = b.speedKph !== undefined ? `${Math.round(b.speedKph)} km/h` : 'no live data';
  const st = CONGESTION_STYLE[b.congestion];
  return `<div class="cr-main"><b>${esc(b.name)}</b><span class="kind">${b.kind}${b.lanes ? ` · ${b.lanes} lanes` : ''}${b.limitKph ? ` · limit ${b.limitKph}` : ''}</span></div>
    <div class="cr-speed" style="color:${st.color}">${sp}</div>
    <div class="cr-strip">${runs}</div><div class="cr-sum">${esc(b.summary)}</div>`;
}

export function esc(s: string): string {
  return s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
}

export type { BranchView };
