/**
 * Log monitor: in-memory ring buffers of client errors and server requests, plus a live dashboard page.
 * Privacy matches the rest of the service: no IPs, no device ids, query strings are never logged
 * (map bboxes and search text are location data), no user text beyond the error message.
 * Memory only, so logs reset on every restart/deploy. Persist elsewhere if you need history.
 */
export type Level = 'error' | 'warn' | 'info';
export interface LogEntry {
  id: number; t: number; level: Level; src: string; msg: string;
  status?: number; method?: string; path?: string; ms?: number; bytes?: number; client?: string; // HTTP request entries
  noise?: boolean; // health checks and the monitor's own traffic: kept in a small separate buffer
  stack?: string; page?: string; ua?: string;
}

const MAX = 2000, MAX_NOISE = 500;
const main: LogEntry[] = [], noisy: LogEntry[] = [];
let nextId = 1, reqTotal = 0, req5xxTotal = 0, req4xxTotal = 0;
const startedAt = Date.now();
const VERSION = process.env.APP_VERSION ?? '0.1.0';
const COMMIT = (process.env.RENDER_GIT_COMMIT ?? '').slice(0, 7);

const clip = (v: unknown, n: number) => String(v ?? '').slice(0, n);
const LEVELS = new Set(['error', 'warn', 'info']);
const push = (e: LogEntry) => {
  const buf = e.noise ? noisy : main;
  buf.push(e);
  if (buf.length > (e.noise ? MAX_NOISE : MAX)) buf.shift();
  return e;
};

/** Client-reported event (browser error etc). */
export function addLog(b: any, src = 'web'): LogEntry | null {
  const msg = clip(b?.msg, 500).trim();
  if (!msg) return null;
  const level: Level = LEVELS.has(b?.level) ? b.level : 'error';
  return push({
    id: nextId++, t: Date.now(), level, src: clip(b?.src ?? src, 24), msg,
    stack: b?.stack ? clip(b.stack, 1500) : undefined,
    page: b?.page ? clip(String(b.page).split(/[?#]/)[0], 200) : undefined, // no query/hash
    ua: b?.ua ? clip(b.ua, 160) : undefined,
  });
}

/** Coarse client label from a User-Agent. The raw UA and IP are never stored. */
export function clientLabel(ua: string | undefined): string {
  if (!ua) return 'unknown';
  if (/bot|spider|crawl|curl|wget|python|node|go-http|axios|okhttp|java|postman|uptime|monitor|health/i.test(ua)) return 'bot/tool';
  const mobile = /mobile|android|iphone/i.test(ua) ? ' (mobile)' : '';
  const br = /edg\//i.test(ua) ? 'Edge' : /firefox/i.test(ua) ? 'Firefox' : /chrome|crios/i.test(ua) ? 'Chrome' : /safari/i.test(ua) ? 'Safari' : 'other';
  return br + mobile;
}

const NOISE = /^\/(health|log|monitor)(\/|$)/;

/** One finished HTTP request. 5xx = error, 4xx = warn, the rest info. */
export function addRequest(method: string, path: string, status: number, ms: number, bytes?: number, ua?: string) {
  const p = clip(path.split(/[?#]/)[0], 160);
  const noise = NOISE.test(p.replace(/^\/traffic/, '') || '/') || (p === '/' && clientLabel(ua) === 'bot/tool' && status < 400);
  if (!noise) { reqTotal++; if (status >= 500) req5xxTotal++; else if (status >= 400) req4xxTotal++; }
  return push({
    id: nextId++, t: Date.now(), level: status >= 500 ? 'error' : status >= 400 ? 'warn' : 'info', src: 'api', noise,
    method: clip(method, 8), path: p, status, ms: Math.round(ms), bytes, client: clientLabel(ua), msg: `${clip(method, 8)} ${p}`,
  });
}

export function readLogs(sinceId = 0) {
  const now = Date.now();
  const all = [...main, ...noisy].sort((a, b) => a.id - b.id);
  const day = main.filter((e) => now - e.t < 86_400_000);
  const hour = day.filter((e) => now - e.t < 3_600_000);
  const req = hour.filter((e) => e.status !== undefined);
  const lat = req.map((e) => e.ms ?? 0).sort((a, b) => a - b);
  return {
    now, uptimeS: Math.round((now - startedAt) / 1000), kept: all.length, capacity: MAX, lastId: nextId - 1,
    version: VERSION, commit: COMMIT, memMB: Math.round(process.memoryUsage().rss / 1048576),
    errors1h: hour.filter((e) => e.level === 'error').length, errors24h: day.filter((e) => e.level === 'error').length,
    warn1h: hour.filter((e) => e.level === 'warn').length,
    requests: reqTotal, serverErrors: req5xxTotal, clientErrors: req4xxTotal,
    avgMs: req.length ? Math.round(req.reduce((s, e) => s + (e.ms ?? 0), 0) / req.length) : 0,
    p95Ms: lat.length ? lat[Math.floor(lat.length * 0.95)] : 0,
    entries: all.filter((e) => e.id > sinceId).slice(-400),
  };
}

export const MONITOR_HTML = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Dhisai live log monitor</title>
<style>
:root{--bg:#f5f2ea;--card:#fff;--fg:#1c2330;--muted:#667085;--line:#e3e0d8;--accent:#1a56db;--err:#c0392b;--ok:#15803d;--warn:#d97706;color-scheme:light}
@media (prefers-color-scheme:dark){:root{--bg:#12161d;--card:#1b212b;--fg:#e8ecf2;--muted:#9aa4b4;--line:#2b3340;--accent:#6ea0ff;--err:#ff7a6b;--ok:#4ade80;--warn:#fbbf24;color-scheme:dark}}
*{box-sizing:border-box}[hidden]{display:none!important}html,body{height:100%;overflow:hidden}
body{margin:0;background:var(--bg);color:var(--fg);font:14px/1.45 system-ui,-apple-system,Segoe UI,Roboto,sans-serif}
main{max-width:1200px;margin:0 auto;padding:14px 16px;height:100%;display:flex;flex-direction:column;gap:10px;min-height:0}
header{display:flex;flex-wrap:wrap;gap:8px;align-items:center;justify-content:space-between}
h1{font-size:18px;margin:0}.sm{font-size:12px;color:var(--muted)}
.tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(104px,1fr));gap:10px}
.tile{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:10px 14px}
.tile h2{margin:0 0 2px;font-size:11px;font-weight:500;color:var(--muted);text-transform:uppercase;letter-spacing:.04em}
.tile b{font-size:22px;font-variant-numeric:tabular-nums}.ok{color:var(--ok)}.err{color:var(--err)}.warn{color:var(--warn)}
.bar{display:flex;flex-wrap:wrap;gap:8px;align-items:center}
.bar label{display:flex;gap:6px;align-items:center}.bar input[type=search]{flex:1;min-width:140px}
button,input,select{font:inherit;color:inherit;background:var(--card);border:1px solid var(--line);border-radius:8px;padding:6px 12px;min-height:36px}
button{cursor:pointer}button:focus-visible,input:focus-visible,select:focus-visible,summary:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
input[type=checkbox]{min-height:0;width:16px;height:16px}
.dot{width:9px;height:9px;border-radius:50%;background:#94a3b8;display:inline-block;margin:0 4px 0 6px}.dot.live{background:#22c55e;animation:p 1.4s infinite}
@keyframes p{50%{opacity:.35}}@media (prefers-reduced-motion:reduce){.dot.live{animation:none}tr.fresh{animation:none!important}}
#logwrap{flex:1;min-height:0;display:flex;flex-direction:column;gap:8px}
#log{flex:1;min-height:0;overflow:auto;overscroll-behavior:contain;background:#0d1626;color:#e6edf7;border-radius:10px;border:1px solid #1e2a3f}
table{border-collapse:collapse;width:100%;font:12px/1.4 ui-monospace,Consolas,Menlo,monospace}
th{position:sticky;top:0;background:#1a2538;color:#9fb0c9;text-align:left;font-weight:600;padding:9px 10px;border-bottom:1px solid #2c3b57}
td{padding:6px 10px;border-top:1px solid #16213a;vertical-align:top;white-space:nowrap}td.m{white-space:normal;word-break:break-word}
.pill{display:inline-block;min-width:38px;text-align:center;padding:1px 9px;border-radius:99px;font-weight:700;color:#fff;font-size:11px}
.s2{background:#15803d}.s3{background:#2563eb}.s4{background:#d97706}.s5{background:#dc2626}.sx{background:#475569}
tr.fresh{animation:f 1.4s}@keyframes f{from{background:#1d3358}}
pre{margin:6px 0 0;white-space:pre-wrap;word-break:break-all;color:#9fb0c9}summary{cursor:pointer;color:#9fb0c9}
.empty{padding:18px;color:#9fb0c9}
#gate{max-width:360px;margin:12vh auto;display:flex;flex-direction:column;gap:10px}
@media (max-width:760px){.tiles{grid-template-columns:repeat(3,1fr);gap:6px}.tile{padding:6px 10px}.tile b{font-size:17px}.tile h2{font-size:10px}}
@media (max-height:520px){.tiles{display:flex;overflow-x:auto}.tile{flex:none;min-width:120px}}
</style></head><body><main>
<form id="gate" hidden><h1>Dhisai log monitor</h1><label for="tok">Monitor token</label><input id="tok" type="password" autocomplete="current-password" required><button>Open dashboard</button><div id="gerr" class="err" role="alert"></div></form>
<header id="hd" hidden><div><h1>Dhisai monitor</h1><div class="sm" id="sub"></div></div><div class="bar"><span class="sm" id="upd"></span><button id="refresh">Refresh</button><button id="lock">Lock</button></div></header>
<section class="tiles" id="tiles" aria-label="Status" hidden>
<div class="tile"><h2>Status</h2><b id="tstat" class="ok">Online</b></div>
<div class="tile"><h2>Uptime</h2><b id="tup">-</b></div>
<div class="tile"><h2>App version</h2><b id="tver">-</b></div>
<div class="tile"><h2>Errors (1 h)</h2><b id="te1">0</b></div>
<div class="tile"><h2>Errors (24 h)</h2><b id="te24">0</b></div>
<div class="tile"><h2>Requests</h2><b id="treq">0</b></div>
<div class="tile"><h2>Server errors (5xx)</h2><b id="t5">0</b></div>
<div class="tile"><h2>4xx</h2><b id="t4">0</b></div>
<div class="tile"><h2>Memory</h2><b id="tmem">-</b></div>
</section>
<section id="logwrap" hidden>
<div class="sm"><b style="font-size:14px;color:var(--fg)">Live log</b><span class="dot" id="dot"></span><span id="livetxt">live</span> <span id="kept"></span></div>
<div class="bar"><select id="flt" aria-label="Show"><option value="all">Everything</option><option value="error">Errors only</option><option value="problems">Warnings and errors</option><option value="req">Requests only</option><option value="web">Browser errors</option></select>
<input type="search" id="q" placeholder="search path or message" aria-label="Search path or message">
<label><input type="checkbox" id="hideNoise" checked> hide monitor and health polling</label>
<label><input type="checkbox" id="follow" checked> follow newest</label>
<button id="pause" aria-pressed="false">Pause</button><button id="clear">Clear</button></div>
<div id="log"></div></section>
<script>
const $=(i)=>document.getElementById(i);let tok=sessionStorage.getItem('mt')||'',timer,lastId=0,rows=[],paused=false,fresh=new Set();
const esc=(s)=>String(s??'').replace(/[&<>"]/g,(c)=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const p2=(n)=>String(n).padStart(2,'0');
const clock=(t)=>{const d=new Date(t);return p2(d.getHours())+':'+p2(d.getMinutes())+':'+p2(d.getSeconds())};
const dur=(s)=>s<90?s+' s':s<5400?Math.round(s/60)+' min':(s/3600).toFixed(1)+' h';
const sc=(s)=>s>=500?'s5':s>=400?'s4':s>=300?'s3':s>=200?'s2':'sx';
const size=(b)=>b==null?'':b>=1024?(b/1024).toFixed(1)+' KB':b+' B';
function pass(e){
  const f=$('flt').value,q=$('q').value.trim().toLowerCase();
  if($('hideNoise').checked&&e.noise)return false;
  if(f==='error'&&e.level!=='error')return false;
  if(f==='problems'&&e.level==='info')return false;
  if(f==='req'&&!e.status)return false;
  if(f==='web'&&e.src!=='web')return false;
  return !q||((e.path||e.msg)+' '+(e.status||'')+' '+(e.client||'')).toLowerCase().includes(q);
}
function draw(){
  const list=rows.filter(pass).slice(-300); // oldest first, newest at the bottom
  $('kept').textContent='('+rows.length+' kept, showing '+list.length+')';
  const box=$('log'),stick=$('follow').checked,keep=box.scrollTop;
  box.innerHTML=list.length?'<table><thead><tr><th>Time</th><th>Status</th><th>Method</th><th>Path / message</th><th>ms</th><th>Size</th><th>Client</th></tr></thead><tbody>'+list.map(e=>'<tr'+(fresh.has(e.id)?' class="fresh"':'')+'><td title="'+new Date(e.t).toISOString()+'">'+clock(e.t)+'</td><td>'+(e.status?'<span class="pill '+sc(e.status)+'">'+e.status+'</span>':'<span class="pill '+(e.level==='error'?'s5':e.level==='warn'?'s4':'sx')+'">'+(e.level==='error'?'ERR':e.level==='warn'?'WARN':'LOG')+'</span>')+'</td><td>'+esc(e.method||(e.src==='web'?'browser':e.src))+'</td><td class="m">'+esc(e.path||e.msg)+(e.page?'<div class="sm">'+esc(e.page)+'</div>':'')+(e.stack?'<details><summary>Stack</summary><pre>'+esc(e.stack)+'</pre></details>':'')+'</td><td>'+(e.ms!=null?e.ms:'')+'</td><td>'+size(e.bytes)+'</td><td>'+esc(e.client||(e.src==='web'?'browser':e.src))+'</td></tr>').join('')+'</tbody></table>':'<div class="empty">Nothing matches. New requests and browser errors appear at the bottom within 2 seconds.</div>';
  box.scrollTop=stick?box.scrollHeight:keep;
}
async function load(){
  const r=await fetch('monitor/data?since='+lastId,{headers:{authorization:'Bearer '+tok},cache:'no-store'});
  if(r.status===401){sessionStorage.removeItem('mt');tok='';show();$('gerr').textContent='Wrong token.';return}
  if(r.status===503){['hd','tiles','logwrap','gate'].forEach(i=>$(i).hidden=true);document.body.insertAdjacentHTML('beforeend','<p class="sm" style="padding:16px">Monitor is disabled: set MONITOR_TOKEN on the server.</p>');return}
  const d=await r.json();$('gate').hidden=true;['hd','tiles','logwrap'].forEach(i=>$(i).hidden=false);
  if(d.lastId<lastId){lastId=0;rows=[]}
  fresh=new Set(d.entries.map(e=>e.id));
  if(d.entries.length){rows=rows.concat(d.entries).slice(-1000);lastId=d.lastId}
  $('tstat').textContent='Online';$('tstat').className='ok';
  $('tup').textContent=dur(d.uptimeS);$('tver').textContent=d.version+(d.commit?' · '+d.commit:'');
  $('te1').textContent=d.errors1h;$('te1').className=d.errors1h?'err':'ok';$('te24').textContent=d.errors24h;$('te24').className=d.errors24h?'err':'';
  $('treq').textContent=d.requests;$('t5').textContent=d.serverErrors;$('t5').className=d.serverErrors?'err':'ok';
  $('t4').textContent=d.clientErrors;$('t4').className=d.clientErrors?'warn':'';$('treq').title='avg '+d.avgMs+' ms, p95 '+d.p95Ms+' ms';$('tmem').textContent=d.memMB+' MB';
  $('sub').textContent='Memory only: last '+d.capacity+' events, cleared on restart.';$('upd').textContent='updated '+clock(d.now);
  draw();
}
function down(){$('tstat').textContent='Offline';$('tstat').className='err';$('dot').className='dot'}
function show(){['hd','tiles','logwrap'].forEach(i=>$(i).hidden=true);$('gate').hidden=false}
function tick(){clearInterval(timer);$('dot').className='dot'+(paused?'':' live');$('livetxt').textContent=paused?'paused':'live';if(!paused)timer=setInterval(()=>tok&&load().catch(down),2000)}
$('gate').onsubmit=(e)=>{e.preventDefault();tok=$('tok').value;sessionStorage.setItem('mt',tok);$('gerr').textContent='';load().then(tick).catch(()=>{$('gerr').textContent='Could not reach the server.'})};
$('pause').onclick=()=>{paused=!paused;$('pause').setAttribute('aria-pressed',paused);$('pause').textContent=paused?'Resume':'Pause';tick();if(!paused)load().catch(down)};
$('log').onscroll=()=>{const near=log.scrollHeight-log.scrollTop-log.clientHeight<48;if($('follow').checked!==near)$('follow').checked=near};
$('refresh').onclick=()=>load().catch(down);
$('lock').onclick=()=>{clearInterval(timer);sessionStorage.removeItem('mt');tok='';rows=[];lastId=0;$('tok').value='';show()};
$('clear').onclick=()=>{rows=[];draw()};['q','flt','hideNoise'].forEach(i=>$(i).oninput=draw);
if(tok)load().then(tick).catch(show);else show();
</script></main></body></html>`;
