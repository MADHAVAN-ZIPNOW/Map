/**
 * Log monitor: an in-memory ring buffer of client/server errors plus a small dashboard page.
 * Privacy matches the rest of the service: no IPs, no device ids, no user text beyond the error message.
 * Memory only, so logs reset on every restart/deploy. Persist elsewhere if you need history.
 */
export type Level = 'error' | 'warn' | 'info';
export interface LogEntry { id: number; t: number; level: Level; src: string; msg: string; stack?: string; page?: string; ua?: string }

const MAX = 500;
const entries: LogEntry[] = [];
let nextId = 1;
const startedAt = Date.now();

const clip = (v: unknown, n: number) => String(v ?? '').slice(0, n);
const LEVELS = new Set(['error', 'warn', 'info']);

export function addLog(b: any, src = 'web'): LogEntry | null {
  const msg = clip(b?.msg, 500).trim();
  if (!msg) return null;
  const level: Level = LEVELS.has(b?.level) ? b.level : 'error';
  const e: LogEntry = {
    id: nextId++, t: Date.now(), level, src: clip(b?.src ?? src, 24), msg,
    stack: b?.stack ? clip(b.stack, 1500) : undefined,
    // page URL without query/hash so tokens or search text never land in the log
    page: b?.page ? clip(String(b.page).split(/[?#]/)[0], 200) : undefined,
    ua: b?.ua ? clip(b.ua, 160) : undefined,
  };
  entries.push(e);
  if (entries.length > MAX) entries.shift();
  return e;
}

export function readLogs(sinceId = 0) {
  const now = Date.now();
  const hour = entries.filter((e) => now - e.t < 3_600_000);
  const groups = new Map<string, { msg: string; level: Level; count: number; last: number }>();
  for (const e of entries) {
    const k = e.level + '|' + e.msg;
    const g = groups.get(k);
    if (g) { g.count++; g.last = e.t; } else groups.set(k, { msg: e.msg, level: e.level, count: 1, last: e.t });
  }
  const buckets = new Array(60).fill(0);
  for (const e of hour) buckets[59 - Math.min(59, Math.floor((now - e.t) / 60_000))]++;
  return {
    now, uptimeS: Math.round((now - startedAt) / 1000), total: entries.length, capacity: MAX,
    lastHour: { error: hour.filter((e) => e.level === 'error').length, warn: hour.filter((e) => e.level === 'warn').length, info: hour.filter((e) => e.level === 'info').length },
    perMinute: buckets,
    top: [...groups.values()].sort((a, b) => b.count - a.count).slice(0, 8),
    entries: entries.filter((e) => e.id > sinceId).slice(-200).reverse(),
  };
}

export const MONITOR_HTML = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Dhisai log monitor</title>
<style>
:root{--bg:#f5f4f0;--card:#fff;--fg:#1c2330;--muted:#667085;--line:#e3e0d8;--accent:#1a56db;--err:#c0392b;--warn:#b7791f;--info:#2b6cb0;color-scheme:light}
@media (prefers-color-scheme:dark){:root{--bg:#12161d;--card:#1b212b;--fg:#e8ecf2;--muted:#9aa4b4;--line:#2b3340;--accent:#6ea0ff;--err:#ff7a6b;--warn:#f0b84d;--info:#6bb0ff;color-scheme:dark}}
*{box-sizing:border-box}[hidden]{display:none!important}body{margin:0;background:var(--bg);color:var(--fg);font:14px/1.45 system-ui,-apple-system,Segoe UI,Roboto,sans-serif}
main{max-width:1100px;margin:0 auto;padding:16px}
header{display:flex;flex-wrap:wrap;gap:10px;align-items:center;justify-content:space-between;margin-bottom:14px}
h1{font-size:20px;margin:0}h2{font-size:13px;margin:0 0 8px;color:var(--muted);text-transform:uppercase;letter-spacing:.04em}
.row{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px;margin-bottom:12px}
.card{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:12px}
.big{font-size:28px;font-weight:650;font-variant-numeric:tabular-nums}
.err,.error{color:var(--err)}.warn{color:var(--warn)}.info{color:var(--info)}
.pill{display:inline-block;padding:1px 8px;border-radius:99px;font-size:12px;font-weight:600;border:1px solid currentColor}
button,input{font:inherit;color:inherit;background:var(--card);border:1px solid var(--line);border-radius:8px;padding:8px 12px;min-height:38px}
button{cursor:pointer}button:focus-visible,input:focus-visible,summary:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
.scroll{overflow-x:auto}table{border-collapse:collapse;width:100%}td,th{text-align:left;padding:7px 8px;border-top:1px solid var(--line);vertical-align:top}th{color:var(--muted);font-weight:600;border-top:0}
td.t{white-space:nowrap;color:var(--muted);font-variant-numeric:tabular-nums}.msg{word-break:break-word}
pre{margin:6px 0 0;white-space:pre-wrap;word-break:break-all;font-size:12px;color:var(--muted)}
svg{width:100%;height:64px;display:block}.empty{color:var(--muted);padding:18px 4px}
#gate{max-width:360px;margin:12vh auto;display:flex;flex-direction:column;gap:10px}
</style></head><body><main>
<form id="gate" hidden><h1>Dhisai log monitor</h1><label for="tok">Monitor token</label><input id="tok" type="password" autocomplete="current-password" required><button>Open dashboard</button><div id="gerr" class="err" role="alert"></div></form>
<div id="app" hidden>
<header><div><h1>Dhisai log monitor</h1><div id="sub" style="color:var(--muted)"></div></div>
<div><label><input type="checkbox" id="auto" checked> Auto refresh (10 s)</label> <button id="refresh">Refresh now</button></div></header>
<section class="row" aria-label="Last hour">
<div class="card"><h2>Errors, 1 h</h2><div class="big err" id="ne">0</div></div>
<div class="card"><h2>Warnings, 1 h</h2><div class="big warn" id="nw">0</div></div>
<div class="card"><h2>Info, 1 h</h2><div class="big info" id="ni">0</div></div>
<div class="card"><h2>Buffer</h2><div class="big" id="nb">0</div><div style="color:var(--muted)" id="cap"></div></div>
</section>
<section class="card" style="margin-bottom:12px"><h2>Events per minute, last 60 min</h2><svg id="spark" viewBox="0 0 600 64" preserveAspectRatio="none" role="img" aria-label="Events per minute"></svg><div style="color:var(--muted);font-size:12px" id="peak"></div></section>
<section class="card" style="margin-bottom:12px"><h2>Most frequent messages</h2><div class="scroll" id="top"></div></section>
<section class="card"><h2>Recent events</h2><div class="scroll" id="log"></div></section>
</div>
<script>
const $=(i)=>document.getElementById(i);let tok=sessionStorage.getItem('mt')||'',timer;
const esc=(s)=>String(s??'').replace(/[&<>"]/g,(c)=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const ago=(t,n)=>{const s=Math.max(0,Math.round((n-t)/1000));return s<60?s+'s ago':s<3600?Math.round(s/60)+'m ago':Math.round(s/3600)+'h ago'};
async function load(){
  const r=await fetch('monitor/data',{headers:{authorization:'Bearer '+tok},cache:'no-store'});
  if(r.status===401){sessionStorage.removeItem('mt');tok='';show();$('gerr').textContent='Wrong token.';return}
  if(r.status===503){$('app').hidden=true;$('gate').hidden=true;document.body.insertAdjacentHTML('beforeend','<p class="empty">Monitor is disabled: set MONITOR_TOKEN on the server.</p>');return}
  const d=await r.json();$('gate').hidden=true;$('app').hidden=false;
  $('ne').textContent=d.lastHour.error;$('nw').textContent=d.lastHour.warn;$('ni').textContent=d.lastHour.info;
  $('nb').textContent=d.total;$('cap').textContent='of '+d.capacity+' kept in memory';
  $('sub').textContent='Server up '+Math.floor(d.uptimeS/3600)+'h '+Math.floor(d.uptimeS%3600/60)+'m. Memory only: logs clear on restart. Updated '+new Date(d.now).toLocaleTimeString();
  const mx=Math.max(1,...d.perMinute),w=600/60;
  $('spark').innerHTML='<line x1="0" y1="63" x2="600" y2="63" stroke="var(--line)"/>'+d.perMinute.map((v,i)=>v?'<rect x="'+(i*w+1)+'" y="'+(62-v/mx*58)+'" width="'+(w-2)+'" height="'+(v/mx*58)+'" fill="var(--err)" rx="1"/>':'').join('');
  $('peak').textContent='Peak '+mx+' event'+(mx===1?'':'s')+' in one minute';
  $('top').innerHTML=d.top.length?'<table><thead><tr><th>Level</th><th>Message</th><th>Count</th><th>Last seen</th></tr></thead><tbody>'+d.top.map(g=>'<tr><td><span class="pill '+g.level+'">'+g.level+'</span></td><td class="msg">'+esc(g.msg)+'</td><td>'+g.count+'</td><td class="t">'+ago(g.last,d.now)+'</td></tr>').join('')+'</tbody></table>':'<div class="empty">No events yet.</div>';
  $('log').innerHTML=d.entries.length?'<table><thead><tr><th>When</th><th>Level</th><th>Source</th><th>Message</th></tr></thead><tbody>'+d.entries.map(e=>'<tr><td class="t">'+ago(e.t,d.now)+'</td><td><span class="pill '+e.level+'">'+e.level+'</span></td><td>'+esc(e.src)+'</td><td class="msg">'+esc(e.msg)+(e.page?'<div style="color:var(--muted);font-size:12px">'+esc(e.page)+'</div>':'')+(e.stack?'<details><summary style="cursor:pointer;color:var(--muted)">Stack</summary><pre>'+esc(e.stack)+'</pre></details>':'')+'</td></tr>').join('')+'</tbody></table>':'<div class="empty">No events yet. Errors from the web app appear here.</div>';
}
function show(){$('app').hidden=true;$('gate').hidden=false}
function tick(){clearInterval(timer);if($('auto').checked)timer=setInterval(()=>tok&&load().catch(()=>{}),10000)}
$('gate').onsubmit=(e)=>{e.preventDefault();tok=$('tok').value;sessionStorage.setItem('mt',tok);$('gerr').textContent='';load().catch(()=>{$('gerr').textContent='Could not reach the server.'})};
$('refresh').onclick=()=>load().catch(()=>{});$('auto').onchange=tick;
tok?load().catch(show):show();tick();
</script></main></body></html>`;
