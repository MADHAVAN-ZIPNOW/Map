/**
 * Log monitor: an in-memory ring buffer of client errors and server requests, plus a live dashboard page.
 * Privacy matches the rest of the service: no IPs, no device ids, query strings are never logged
 * (map bboxes and search text are location data), no user text beyond the error message.
 * Memory only, so logs reset on every restart/deploy. Persist elsewhere if you need history.
 */
export type Level = 'error' | 'warn' | 'info';
export interface LogEntry {
  id: number; t: number; level: Level; src: string; msg: string;
  status?: number; method?: string; path?: string; ms?: number; bytes?: number; client?: string; // HTTP request entries
  stack?: string; page?: string; ua?: string;
}

const MAX = 2000;
const entries: LogEntry[] = [];
let nextId = 1;
const startedAt = Date.now();

const clip = (v: unknown, n: number) => String(v ?? '').slice(0, n);
const LEVELS = new Set(['error', 'warn', 'info']);
const push = (e: LogEntry) => { entries.push(e); if (entries.length > MAX) entries.shift(); return e; };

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

/** One finished HTTP request. 5xx = error, 4xx = warn, the rest info. */
export function addRequest(method: string, path: string, status: number, ms: number, bytes?: number, ua?: string) {
  const p = clip(path.split(/[?#]/)[0], 160);
  return push({
    id: nextId++, t: Date.now(), level: status >= 500 ? 'error' : status >= 400 ? 'warn' : 'info', src: 'api',
    method: clip(method, 8), path: p, status, ms: Math.round(ms), bytes, client: clientLabel(ua), msg: `${clip(method, 8)} ${p}`,
  });
}

export function readLogs(sinceId = 0) {
  const now = Date.now();
  const hour = entries.filter((e) => now - e.t < 3_600_000);
  const req = hour.filter((e) => e.status !== undefined);
  const groups = new Map<string, { msg: string; level: Level; count: number; last: number }>();
  for (const e of entries) {
    if (e.status !== undefined && e.status < 400) continue; // top list = problems only
    const k = e.level + '|' + e.msg + '|' + (e.status ?? '');
    const g = groups.get(k);
    if (g) { g.count++; g.last = e.t; } else groups.set(k, { msg: (e.status ? e.status + ' ' : '') + e.msg, level: e.level, count: 1, last: e.t });
  }
  const events = new Array(60).fill(0), problems = new Array(60).fill(0);
  for (const e of hour) {
    const i = 59 - Math.min(59, Math.floor((now - e.t) / 60_000));
    events[i]++;
    if (e.level !== 'info') problems[i]++;
  }
  const avgMs = req.length ? Math.round(req.reduce((s, e) => s + (e.ms ?? 0), 0) / req.length) : 0;
  const lat = req.map((e) => e.ms ?? 0).sort((a, b) => a - b);
  return {
    now, uptimeS: Math.round((now - startedAt) / 1000), total: entries.length, capacity: MAX, lastId: nextId - 1,
    lastHour: {
      error: hour.filter((e) => e.level === 'error').length, warn: hour.filter((e) => e.level === 'warn').length,
      requests: req.length, s2xx: req.filter((e) => e.status! < 300).length, s4xx: req.filter((e) => e.status! >= 400 && e.status! < 500).length,
      s5xx: req.filter((e) => e.status! >= 500).length, avgMs, p95Ms: lat.length ? lat[Math.floor(lat.length * 0.95)] : 0,
    },
    events, problems,
    top: [...groups.values()].sort((a, b) => b.count - a.count).slice(0, 8),
    entries: entries.filter((e) => e.id > sinceId).slice(-400),
  };
}

export const MONITOR_HTML = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Dhisai live log monitor</title>
<style>
:root{--bg:#f5f4f0;--card:#fff;--fg:#1c2330;--muted:#667085;--line:#e3e0d8;--accent:#1a56db;--err:#c0392b;--warn:#b7791f;--ok:#2f855a;--info:#2b6cb0;color-scheme:light}
@media (prefers-color-scheme:dark){:root{--bg:#12161d;--card:#1b212b;--fg:#e8ecf2;--muted:#9aa4b4;--line:#2b3340;--accent:#6ea0ff;--err:#ff7a6b;--warn:#f0b84d;--ok:#5fd08b;--info:#6bb0ff;color-scheme:dark}}
*{box-sizing:border-box}[hidden]{display:none!important}html,body{height:100%;overflow:hidden}body{margin:0;background:var(--bg);color:var(--fg);font:14px/1.45 system-ui,-apple-system,Segoe UI,Roboto,sans-serif}
main{max-width:1200px;margin:0 auto;padding:12px 16px;height:100%;display:flex;flex-direction:column;min-height:0}
#app{display:flex;flex-direction:column;gap:10px;flex:1;min-height:0}
#app>*{flex:none}#app>.logcard{flex:1;min-height:0;display:flex;flex-direction:column}
.mid{display:grid;grid-template-columns:1fr 1fr;gap:10px}.mid .scroll{max-height:84px}
#log{flex:1;min-height:0;max-height:none;overflow:auto;overscroll-behavior:contain}
@media (max-width:760px),(max-height:640px){.mid{display:none}.row{grid-template-columns:repeat(4,1fr)}.big{font-size:20px!important}.row .sm{display:none}}
header{display:flex;flex-wrap:wrap;gap:10px;align-items:center;justify-content:space-between}
h1{font-size:20px;margin:0;display:flex;align-items:center;gap:10px}h2{font-size:13px;margin:0 0 8px;color:var(--muted);text-transform:uppercase;letter-spacing:.04em}
.row{display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:10px;}
.card{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:10px 12px}
.big{font-size:22px;font-weight:650;font-variant-numeric:tabular-nums}.sm{font-size:12px;color:var(--muted)}
.err,.error{color:var(--err)}.warn{color:var(--warn)}.info{color:var(--info)}.ok{color:var(--ok)}
.pill{display:inline-block;min-width:44px;text-align:center;padding:1px 8px;border-radius:99px;font-size:12px;font-weight:600;border:1px solid currentColor;font-variant-numeric:tabular-nums}
.dot{width:10px;height:10px;border-radius:50%;background:var(--muted);display:inline-block}.dot.live{background:var(--ok);animation:p 1.4s infinite}
@keyframes p{50%{opacity:.35}}@media (prefers-reduced-motion:reduce){.dot.live{animation:none}}
button,input,select{font:inherit;color:inherit;background:var(--card);border:1px solid var(--line);border-radius:8px;padding:7px 12px;min-height:38px}
button{cursor:pointer}button[aria-pressed=true]{background:var(--accent);color:#fff;border-color:var(--accent)}
button:focus-visible,input:focus-visible,select:focus-visible,summary:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
.bar{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-bottom:8px}.bar input[type=search]{flex:1;min-width:140px}
.scroll{overflow:auto;max-height:560px}table{border-collapse:collapse;width:100%}td,th{text-align:left;padding:6px 8px;border-top:1px solid var(--line);vertical-align:top}th{color:var(--muted);font-weight:600;border-top:0;position:sticky;top:0;background:var(--card)}
td.t{white-space:nowrap;color:var(--muted);font-variant-numeric:tabular-nums;font-family:ui-monospace,Consolas,monospace;font-size:12px}td.n{font-variant-numeric:tabular-nums;white-space:nowrap}
.msg{word-break:break-word;font-family:ui-monospace,Consolas,monospace;font-size:12.5px}
tr.fresh{animation:f 1.5s}@keyframes f{from{background:color-mix(in srgb,var(--accent) 18%,transparent)}}@media (prefers-reduced-motion:reduce){tr.fresh{animation:none}}
pre{margin:6px 0 0;white-space:pre-wrap;word-break:break-all;font-size:12px;color:var(--muted)}
svg{width:100%;height:44px;display:block}.empty{color:var(--muted);padding:18px 4px}
#gate{max-width:360px;margin:12vh auto;display:flex;flex-direction:column;gap:10px}
</style></head><body><main>
<form id="gate" hidden><h1>Dhisai log monitor</h1><label for="tok">Monitor token</label><input id="tok" type="password" autocomplete="current-password" required><button>Open dashboard</button><div id="gerr" class="err" role="alert"></div></form>
<div id="app" hidden>
<header><div><h1><span class="dot" id="dot"></span>Dhisai live log monitor</h1><div id="sub" class="sm"></div></div>
<div class="bar" style="margin:0"><button id="pause" aria-pressed="false">Pause</button><button id="clear">Clear view</button></div></header>
<section class="row" aria-label="Last hour">
<div class="card"><h2>Requests, 1 h</h2><div class="big" id="nr">0</div><div class="sm" id="nl"></div></div>
<div class="card"><h2>2xx ok</h2><div class="big ok" id="n2">0</div></div>
<div class="card"><h2>4xx</h2><div class="big warn" id="n4">0</div></div>
<div class="card"><h2>5xx and errors</h2><div class="big err" id="n5">0</div><div class="sm" id="nc"></div></div>
</section>
<div class="mid"><section class="card"><h2>Events per minute, last 60 min <span class="sm">(red = warnings and errors)</span></h2><svg id="spark" viewBox="0 0 600 64" preserveAspectRatio="none" role="img" aria-label="Events per minute"></svg><div class="sm" id="peak"></div></section>
<section class="card"><h2>Problems by frequency</h2><div class="scroll" id="top"></div></section></div>
<section class="card logcard"><h2>Live log</h2>
<div class="bar"><div role="group" aria-label="Filter" id="flt"><button data-f="all" aria-pressed="true">All</button> <button data-f="error" aria-pressed="false">Errors</button> <button data-f="warn" aria-pressed="false">Warnings</button> <button data-f="req" aria-pressed="false">Requests</button> <button data-f="web" aria-pressed="false">Browser errors</button></div>
<input type="search" id="q" placeholder="Filter text or status, e.g. 404 or overlay" aria-label="Filter text"><span class="sm" id="cnt"></span></div>
<div class="scroll" id="log"></div></section>
</div>
<script>
const $=(i)=>document.getElementById(i);let tok=sessionStorage.getItem('mt')||'',timer,lastId=0,rows=[],filter='all',paused=false,fresh=new Set();
const esc=(s)=>String(s??'').replace(/[&<>"]/g,(c)=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const p2=(n)=>String(n).padStart(2,'0');
const clock=(t)=>{const d=new Date(t);return p2(d.getHours())+':'+p2(d.getMinutes())+':'+p2(d.getSeconds())+'.'+String(d.getMilliseconds()).padStart(3,'0')};
const ago=(t,n)=>{const s=Math.max(0,Math.round((n-t)/1000));return s<60?s+'s ago':s<3600?Math.round(s/60)+'m ago':Math.round(s/3600)+'h ago'};
const sc=(s)=>s>=500?'error':s>=400?'warn':s>=300?'info':'ok';
function draw(){
  const q=$('q').value.trim().toLowerCase();
  const list=rows.filter(e=>(filter==='all'||(filter==='req'&&e.status)||(filter==='web'&&e.src==='web')||e.level===filter&&filter!=='req')&&(!q||(e.msg+' '+(e.status||'')).toLowerCase().includes(q))).slice(-300).reverse();
  $('cnt').textContent=list.length+' shown';
  $('log').innerHTML=list.length?'<table><thead><tr><th>Time</th><th>Status</th><th>Method</th><th>Path / message</th><th>ms</th><th>Size</th><th>Client</th></tr></thead><tbody>'+list.map(e=>'<tr'+(fresh.has(e.id)?' class="fresh"':'')+'><td class="t" title="'+new Date(e.t).toISOString()+'">'+clock(e.t)+'</td><td>'+(e.status?'<span class="pill '+sc(e.status)+'">'+e.status+'</span>':'<span class="sm">&ndash;</span>')+'</td><td>'+(e.method?esc(e.method):'<span class="pill '+e.level+'">'+e.level+'</span>')+'</td><td class="msg">'+esc(e.path||e.msg)+(e.page?'<div class="sm">'+esc(e.page)+'</div>':'')+(e.stack?'<details><summary class="sm" style="cursor:pointer">Stack</summary><pre>'+esc(e.stack)+'</pre></details>':'')+'</td><td class="n">'+(e.ms!=null?e.ms:'')+'</td><td class="n">'+(e.bytes!=null?(e.bytes>=1024?(e.bytes/1024).toFixed(1)+' KB':e.bytes+' B'):'')+'</td><td>'+esc(e.client||(e.src==='web'?'browser':e.src))+'</td></tr>').join('')+'</tbody></table>':'<div class="empty">Nothing matches. Requests and browser errors appear here within 2 seconds.</div>';
}
async function load(){
  const r=await fetch('monitor/data?since='+lastId,{headers:{authorization:'Bearer '+tok},cache:'no-store'});
  if(r.status===401){sessionStorage.removeItem('mt');tok='';show();$('gerr').textContent='Wrong token.';return}
  if(r.status===503){$('app').hidden=true;$('gate').hidden=true;document.body.insertAdjacentHTML('beforeend','<p class="empty">Monitor is disabled: set MONITOR_TOKEN on the server.</p>');return}
  const d=await r.json();$('gate').hidden=true;$('app').hidden=false;
  if(d.lastId<lastId){lastId=0;rows=[]}
  fresh=new Set(d.entries.map(e=>e.id));
  if(d.entries.length){rows=rows.concat(d.entries).slice(-1000);lastId=d.lastId}
  const h=d.lastHour;
  $('nr').textContent=h.requests;$('nl').textContent='avg '+h.avgMs+' ms, p95 '+h.p95Ms+' ms';
  $('n2').textContent=h.s2xx;$('n4').textContent=h.s4xx;$('n5').textContent=h.s5xx;$('nc').textContent=h.error+' errors, '+h.warn+' warnings logged';
  $('sub').textContent='Server up '+Math.floor(d.uptimeS/3600)+'h '+Math.floor(d.uptimeS%3600/60)+'m. Memory only, last '+d.capacity+' events; clears on restart. Updated '+clock(d.now);
  const mx=Math.max(1,...d.events),w=600/60;
  $('spark').innerHTML='<line x1="0" y1="63" x2="600" y2="63" stroke="var(--line)"/>'+d.events.map((v,i)=>v?'<rect x="'+(i*w+1)+'" y="'+(62-v/mx*58)+'" width="'+(w-2)+'" height="'+(v/mx*58)+'" fill="var(--muted)" opacity=".45" rx="1"/>':'').join('')+d.problems.map((v,i)=>v?'<rect x="'+(i*w+1)+'" y="'+(62-v/mx*58)+'" width="'+(w-2)+'" height="'+(v/mx*58)+'" fill="var(--err)" rx="1"/>':'').join('');
  $('peak').textContent='Peak '+mx+' event'+(mx===1?'':'s')+' in one minute';
  $('top').innerHTML=d.top.length?'<table><thead><tr><th>Level</th><th>Message</th><th>Count</th><th>Last seen</th></tr></thead><tbody>'+d.top.map(g=>'<tr><td><span class="pill '+g.level+'">'+g.level+'</span></td><td class="msg">'+esc(g.msg)+'</td><td class="n">'+g.count+'</td><td class="t">'+ago(g.last,d.now)+'</td></tr>').join('')+'</tbody></table>':'<div class="empty">No warnings or errors. Good.</div>';
  draw();
}
function show(){$('app').hidden=true;$('gate').hidden=false}
function tick(){clearInterval(timer);$('dot').className='dot'+(paused?'':' live');if(!paused)timer=setInterval(()=>tok&&load().catch(()=>{$('dot').className='dot'}),2000)}
$('gate').onsubmit=(e)=>{e.preventDefault();tok=$('tok').value;sessionStorage.setItem('mt',tok);$('gerr').textContent='';load().then(tick).catch(()=>{$('gerr').textContent='Could not reach the server.'})};
$('pause').onclick=()=>{paused=!paused;$('pause').setAttribute('aria-pressed',paused);$('pause').textContent=paused?'Resume':'Pause';tick();if(!paused)load().catch(()=>{})};
$('clear').onclick=()=>{rows=[];draw()};$('q').oninput=draw;
$('flt').onclick=(e)=>{const b=e.target.closest('button');if(!b)return;filter=b.dataset.f;[...$('flt').children].forEach(x=>x.setAttribute('aria-pressed',x===b));draw()};
if(tok)load().then(tick).catch(show);else show();
</script></main></body></html>`;
