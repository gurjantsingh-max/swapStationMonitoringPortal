'use strict';
/* Swap Station Monitor - single-page UI. No libraries; refreshes the visible page every 3 s. */

const $ = (sel, root = document) => root.querySelector(sel);
const app = $('#app');
const REFRESH_MS = 3000;

const state = {
  range: 'today',
  tab: 'health',
  stationId: null,
  expanded: new Set(),
  logs: { module: '', flow: '', level: 'issues', q: '', range: '7d' },
  swaps: { range: '7d', deviceId: '', status: '' },
  timer: null,
  view: null,
  lastOk: null,
};

// ------------------------------------------------------------------------------------------------ icons

const P = {
  overview: '<rect x="3" y="3" width="7.5" height="7.5" rx="2"/><rect x="13.5" y="3" width="7.5" height="7.5" rx="2"/><rect x="3" y="13.5" width="7.5" height="7.5" rx="2"/><rect x="13.5" y="13.5" width="7.5" height="7.5" rx="2"/>',
  tablet: '<rect x="5" y="2.5" width="14" height="19" rx="2.5"/><path d="M10.5 18h3"/>',
  app: '<rect x="3" y="4" width="18" height="16" rx="2.5"/><path d="M3 9h18"/><path d="M6.5 6.5h.01M9 6.5h.01"/>',
  'live-server': '<path d="M2 9a14.5 14.5 0 0 1 20 0"/><path d="M5 12.5a10 10 0 0 1 14 0"/><path d="M8.5 16a5 5 0 0 1 7 0"/><circle cx="12" cy="19.5" r="1"/>',
  'swap-flow': '<path d="M4 8h14l-3.5-3.5"/><path d="M20 16H6l3.5 3.5"/>',
  'face-recognition': '<path d="M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2"/><path d="M9.5 10h.01M14.5 10h.01"/><path d="M9 14.5a4 4 0 0 0 6 0"/>',
  'face-capture': '<path d="M4 8h3l2-3h6l2 3h3a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z"/><circle cx="12" cy="13" r="3.5"/>',
  cctv: '<rect x="2" y="6" width="14" height="12" rx="2.5"/><path d="M16 10.5 22 7v10l-6-3.5"/>',
  'urt-reader': '<path d="M4 17a8 8 0 1 1 16 0"/><path d="M12 17l4-5"/><path d="M3 21h18"/>',
  doors: '<path d="M5 21V4a1 1 0 0 1 1-1h12a1 1 0 0 1 1 1v17"/><path d="M3 21h18"/><path d="M15 12h.01"/>',
  swaps: '<rect x="2" y="7" width="17" height="10" rx="2.5"/><path d="M22 10.5v3"/><path d="M11.5 9 9 12.2h3.5L10 15"/>',
  check: '<circle cx="12" cy="12" r="9"/><path d="M8 12.5l2.7 2.7L16 9.6"/>',
  x: '<circle cx="12" cy="12" r="9"/><path d="M9 9l6 6M15 9l-6 6"/>',
  alert: '<path d="M10.3 3.9 2.6 17.5A2 2 0 0 0 4.3 20.5h15.4a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/><path d="M12 9.5v4M12 17h.01"/>',
  signalOff: '<path d="M2 9a14.5 14.5 0 0 1 4.3-2.9M10 4.6A14.5 14.5 0 0 1 22 9"/><path d="M5 12.5a10 10 0 0 1 3.3-2.1M14.8 10.4A10 10 0 0 1 19 12.5"/><path d="M8.5 16a5 5 0 0 1 7 0"/><path d="M3 3l18 18"/>',
  online: '<circle cx="12" cy="12" r="2"/><path d="M8.2 8.2a5.4 5.4 0 0 0 0 7.6M15.8 8.2a5.4 5.4 0 0 1 0 7.6M5.3 5.3a9.5 9.5 0 0 0 0 13.4M18.7 5.3a9.5 9.5 0 0 1 0 13.4"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.2 2"/>',
  restart: '<path d="M3 12a9 9 0 1 0 2.6-6.4L3 8"/><path d="M3 3v5h5"/>',
  health: '<path d="M3 12h4l2.5-6 5 12 2.5-6h4"/>',
  logs: '<path d="M9 6h12M9 12h12M9 18h12"/><path d="M4 6h.01M4 12h.01M4 18h.01"/>',
  wrench: '<path d="M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 0 0 5.4-5.4l-2.5 2.5-2.4-.6-.6-2.4z"/>',
  bulb: '<path d="M9 18h6M10 21h4"/><path d="M12 3a6 6 0 0 0-3.6 10.8c.6.5 1 1.2 1 2V16h5.2v-.2c0-.8.4-1.5 1-2A6 6 0 0 0 12 3z"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  radar: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><path d="M12 12l6-6"/>',
  camera: '<rect x="2" y="6" width="14" height="12" rx="2.5"/><path d="M16 10.5 22 7v10l-6-3.5"/><circle cx="6.5" cy="10" r="1" fill="currentColor"/>',
  share: '<circle cx="18" cy="5" r="2.5"/><circle cx="6" cy="12" r="2.5"/><circle cx="18" cy="19" r="2.5"/><path d="M8.2 10.8l7.6-4.4M8.2 13.2l7.6 4.4"/>',
};
const icon = (name, size = 18) => `<svg class="i" viewBox="0 0 24 24" width="${size}" height="${size}" aria-hidden="true">${P[name] || ''}</svg>`;
const icoBox = (name, color, cls = '') => `<span class="ico ${color} ${cls}">${icon(name)}</span>`;
const MOD_SHORT = { tablet: 'Tablet', app: 'App', 'live-server': 'Live server', 'swap-flow': 'Swap flow', 'face-recognition': 'Face recog.', 'face-capture': 'Face camera', cctv: 'CCTV', 'urt-reader': 'EM4M', doors: 'Doors' };
const MOD_ICON = { tablet: 'tablet', app: 'app', 'live-server': 'live-server', 'swap-flow': 'swap-flow', 'face-recognition': 'face-recognition', 'face-capture': 'face-capture', cctv: 'cctv', 'urt-reader': 'urt-reader', doors: 'doors' };

// ------------------------------------------------------------------------------------------------ formatting

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pad = (n) => String(n).padStart(2, '0');
function fmtTime(ts) { if (!ts) return '-'; const d = new Date(ts); return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`; }
function fmtDate(ts) { if (!ts) return '-'; return new Date(ts).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }); }
function fmtDateTime(ts) {
  if (!ts) return '-';
  const d = new Date(ts);
  return d.toDateString() === new Date().toDateString() ? `Today ${fmtTime(ts)}` : `${fmtDate(ts)} ${fmtTime(ts)}`;
}
function dur(ms) {
  if (ms == null || ms < 0) return '-';
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m ${s % 60 ? `${s % 60}s` : ''}`.trim();
  if (s < 86400) return `${Math.floor(s / 3600)}h ${Math.round((s % 3600) / 60)}m`;
  return `${(s / 86400).toFixed(1)} days`;
}
const ago = (ts) => (ts ? `${dur(Date.now() - ts)} ago` : 'never');
function bytes(n) { if (n == null) return '-'; const u = ['B', 'KB', 'MB', 'GB', 'TB']; let i = 0; while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; } return `${n.toFixed(i > 1 ? 1 : 0)} ${u[i]}`; }

const STATE_LABEL = { ok: 'OK', warn: 'Warning', error: 'Problem', unknown: 'No data' };
const pill = (st, text, cls = '') => `<span class="pill ${st} ${cls}">${esc(text ?? STATE_LABEL[st] ?? st)}</span>`;
const SEV_ICON = { error: 'x', warn: 'alert', info: 'clock' };
const sev = (s) => `<span class="sev ${s}">${icon(SEV_ICON[s] || 'clock', 14)}${{ error: 'Error', warn: 'Warning', info: 'Info' }[s] || s}</span>`;
const LIVE_STATE = { CONNECTED: 'ok', CONNECTING: 'warn', RECONNECTING: 'error', DISCONNECTED: 'error', IDLE: 'unknown' };
const SWAP_STATE = { COMPLETED: 'ok', FAILED: 'error', CANCELLED: 'warn', ACTIVE: 'unknown' };
const SWAP_LABEL = { COMPLETED: 'Completed', FAILED: 'Failed', CANCELLED: 'Cancelled', ACTIVE: 'In progress' };
const RANGES = [['today', 'Today'], ['7d', '7 days'], ['30d', '30 days'], ['all', 'All']];
const rangeName = () => RANGES.find((r) => r[0] === state.range)[1];

function stationState(s) {
  if (!s.online) return 'off';
  if (s.modules.some((m) => m.state === 'error')) return 'error';
  if (s.modules.some((m) => m.state === 'warn')) return 'warn';
  return 'ok';
}
const STATION_PILL = { ok: ['ok', 'All OK'], warn: ['warn', 'Warning'], error: ['error', 'Problem'], off: ['error', 'Offline'] };
const STATE_COLOR = { ok: 'green', warn: 'amber', error: 'red', off: 'gray', unknown: 'gray' };

// ------------------------------------------------------------------------------------------------ data

// Served by server.js itself -> its API is on the same origin. Opened from GitHub Pages -> the API is the portal
// computer on the station Wi-Fi (config.js, or ?portal=http://<ip>:8080). Devices that cannot reach it (not on that
// Wi-Fi, or a browser that blocks an https page from calling a local http address) see the empty layout.
const HOSTED = location.hostname.endsWith('.github.io');
const PORTAL = (() => {
  if (!HOSTED) return '';
  const q = new URLSearchParams(location.search).get('portal');
  let saved = null;
  try { if (q) localStorage.setItem('portal', q); saved = localStorage.getItem('portal'); } catch (e) { /* storage blocked */ }
  return (q || saved || window.PORTAL_URL || '').replace(/\/+$/, '');
})();
const conn = { live: !HOSTED, nextTry: 0 };
const RETRY_MS = 15000; // while unreachable, try the portal again this often

async function api(path, opts) {
  if (!HOSTED) return parse(await fetch(path, opts));
  if (!conn.live && Date.now() < conn.nextTry) return emptyData(path, opts);
  let r;
  try {
    const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 4000);
    // targetAddressSpace: lets Chrome call a local-network http address from this https page (it asks the user once).
    r = await fetch(PORTAL + path, { ...opts, mode: 'cors', signal: ctl.signal, targetAddressSpace: 'local' }).finally(() => clearTimeout(t));
  } catch (e) {
    conn.live = false; conn.nextTry = Date.now() + RETRY_MS; showNetBanner();
    return emptyData(path, opts);
  }
  if (!conn.live) { conn.live = true; showNetBanner(); }
  return parse(r);
}
async function parse(r) {
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(body.error || `HTTP ${r.status}`);
  return body;
}

/** Same shapes as server.js, with nothing in them: the page draws its full layout with no data. */
function emptyData(path, opts) {
  if (opts && opts.method && opts.method !== 'GET') throw new Error('Connect this device to the station Wi-Fi to change tablets.');
  const p = path.split('?')[0];
  const counts = { completed: 0, failed: 0, cancelled: 0, active: 0, total: 0 };
  const scan = { running: false, subnets: [], scanned: 0, total: 0, found: 0, lastRun: 0 };
  if (p === '/api/overview') {
    return { serverTime: Date.now(), portal: { addresses: [], port: 8080, scan },
      totals: { stations: 0, online: 0, swapsToday: { ...counts }, problemsNow: 0, stationsWithProblems: 0, issuesToday: 0, connectionLostToday: 0 }, stations: [] };
  }
  if (p === '/api/swaps') {
    const perDay = [];
    for (let i = 29; i >= 0; i--) { const d = new Date(Date.now() - i * 86400e3); perDay.push({ day: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`, completed: 0, failed: 0, cancelled: 0 }); }
    return { counts, perDay, swaps: [] };
  }
  if (p === '/api/tablets') return { tablets: [], scan, subnets: [] };
  throw new Error('Station data is only available on the station Wi-Fi.');
}

function showNetBanner() {
  const el = $('#netBanner');
  if (!HOSTED || conn.live) { el.hidden = true; el.innerHTML = ''; return; }
  el.hidden = false;
  el.innerHTML = `<div class="callout">${icoBox('signalOff', 'amber', 'sm')}
    <div><b>No live data: this device is not connected to the station Wi-Fi.</b>
      <div class="muted small" style="margin-top:4px">You are seeing the portal layout only. Join the station Wi-Fi and this page fills in by itself.
      If it stays empty on the Wi-Fi (Firefox, Safari), open the portal directly.</div></div>
    <div class="row">${PORTAL ? `<a class="btn primary" href="${esc(PORTAL)}/">Open live portal</a>` : ''}
      <button class="btn" id="setPortal">Portal address</button></div></div>`;
  $('#setPortal').onclick = () => {
    const v = prompt('Address of the portal computer on the station Wi-Fi', PORTAL || 'http://192.168.0.160:8080');
    if (v) { const u = new URL(location.href); u.searchParams.set('portal', v.trim()); location.href = u.toString(); }
  };
}

function setLive(ok, text) {
  $('#live').className = `live ${ok ? 'ok' : 'err'}`;
  $('#liveText').textContent = text;
}
setInterval(() => { if (state.lastOk) setLive(Date.now() - state.lastOk < 10000, `Live · ${fmtTime(state.lastOk)}`); }, 1000);

// Sidebar: every station with its state, refreshed with the page.
const SIDE_STATUS = { ok: 'All OK', warn: 'Warning', error: 'Problem', off: 'Offline' };
function renderSide(stations) {
  const el = $('#sideStations');
  renderHealth(stations);
  if (!stations.length) { el.innerHTML = '<span class="side-empty">No tablets yet</span>'; return; }
  el.innerHTML = stations.map((s) => {
    const st = stationState(s);
    const tip = SIDE_STATUS[st] || st;
    return `<a href="#/station/${encodeURIComponent(s.deviceId)}" class="${state.stationId === s.deviceId ? 'on' : ''}" title="${esc(s.label)}: ${esc(tip)}">
      <span class="sdot ${st}" aria-hidden="true"></span><span class="st-text"><b>${esc(s.label)}</b><small class="${st}">${esc(tip)}</small></span>${s.openProblems ? `<span class="n" title="Open problems">${s.openProblems}</span>` : ''}</a>`;
  }).join('');
}
// Fleet health card: one bar segment per state, sized by how many stations are in it.
function renderHealth(stations) {
  const n = { ok: 0, warn: 0, error: 0, off: 0 };
  stations.forEach((s) => { n[stationState(s)]++; });
  const online = stations.length - n.off;
  $('#healthOnline').innerHTML = `${online}<small> / ${stations.length} online</small>`;
  const order = ['ok', 'warn', 'error', 'off'].filter((k) => n[k]);
  $('#healthBar').innerHTML = order.length ? order.map((k) => `<i class="${k}" style="flex:${n[k]}" title="${n[k]} ${SIDE_STATUS[k]}"></i>`).join('') : '<i style="flex:1"></i>';
  $('#healthLegend').innerHTML = order.length ? order.map((k) => `<span class="${k}">${n[k]} ${SIDE_STATUS[k].toLowerCase()}</span>`).join('') : 'No stations yet';
}
async function overview() { const d = await api('/api/overview'); renderSide(d.stations); return d; }

// Theme switch (auto / light / dark), remembered in this browser.
function applyThemeButtons() {
  let t = 'auto'; try { t = localStorage.getItem('theme') || 'auto'; } catch (e) { /* storage blocked */ }
  document.querySelectorAll('#theme button').forEach((b) => b.classList.toggle('on', b.dataset.t === t));
}
$('#theme').addEventListener('click', (e) => {
  const t = e.target.dataset.t; if (!t) return;
  try { localStorage.setItem('theme', t); } catch (err) { /* storage blocked */ }
  if (t === 'auto') delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = t;
  applyThemeButtons();
});
applyThemeButtons();

// ------------------------------------------------------------------------------------------------ router

function route() {
  const h = location.hash.replace(/^#\/?/, '');
  const [page, id, tab] = h.split('/');
  document.querySelectorAll('.nav a').forEach((a) => a.classList.toggle('on', a.dataset.nav === (page || 'overview')));
  clearInterval(state.timer);
  app.onclick = null;
  state.stationId = page === 'station' ? decodeURIComponent(id || '') : null;
  let view;
  if (page === 'station' && id) { state.tab = tab || 'health'; view = stationView(state.stationId); }
  else if (page === 'swaps') view = swapsView();
  else if (page === 'tablets') view = tabletsView();
  else view = overviewView();
  state.view = view;
  const tick = async () => {
    try {
      await view.refresh();
      if (conn.live) state.lastOk = Date.now(); else { state.lastOk = null; setLive(false, 'Not on station Wi-Fi'); }
    } catch (e) { setLive(false, conn.live ? `Portal error: ${e.message}` : e.message); }
  };
  tick();
  state.timer = setInterval(tick, REFRESH_MS);
  window.scrollTo(0, 0);
}
window.addEventListener('hashchange', route);

function kpi(iconName, color, label, value, foot) {
  return `<div class="kpi">${icoBox(iconName, color)}<div><div class="label">${esc(label)}</div><div class="value">${value}</div>${foot ? `<div class="foot">${esc(foot)}</div>` : ''}</div></div>`;
}

// ------------------------------------------------------------------------------------------------ overview

function overviewView() {
  app.innerHTML = '<div id="ovHero"></div><div id="ovKpis" class="kpis"></div><div class="page-head" style="margin-bottom:14px"><h2>Stations</h2><span class="faint small" id="ovCount"></span></div><div id="ovGrid"></div>';
  return {
    async refresh() {
      const d = await overview();
      const t = d.totals;
      const offline = t.stations - t.online;
      const tone = !t.stations ? '' : offline || d.stations.some((s) => stationState(s) === 'error') ? 'bad' : t.stationsWithProblems ? 'warn' : '';
      const headline = !t.stations ? 'Waiting for the first tablet'
        : offline ? `${offline} station${offline > 1 ? 's' : ''} offline`
          : t.stationsWithProblems ? `${t.stationsWithProblems} station${t.stationsWithProblems > 1 ? 's need' : ' needs'} attention`
            : 'All stations running normally';
      const url = d.portal.addresses[0] ? `http://${d.portal.addresses[0].address}:${d.portal.port}` : '';
      $('#ovHero').innerHTML = `<div class="hero ${tone}">
        <div><div class="eyebrow">Fleet status · ${new Date().toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })}</div>
          <h1>${esc(headline)}</h1>
          <p>${t.online} of ${t.stations} tablets online · ${t.problemsNow} open problem${t.problemsNow === 1 ? '' : 's'} · updates every 3 seconds</p></div>
        <div class="hero-side">
          <div class="hero-chip"><b>${t.swapsToday.completed}</b><span>swaps done today</span></div>
          ${url ? `<div class="hero-chip"><span>Share on this Wi-Fi</span><br><code>${esc(url)}</code></div>` : ''}
        </div></div>`;
      $('#ovKpis').innerHTML = [
        kpi('online', 'blue', 'Stations online', `${t.online}<small> / ${t.stations}</small>`, offline ? `${offline} offline` : 'all reachable'),
        kpi('check', 'green', 'Swaps completed', t.swapsToday.completed, `today · ${t.swapsToday.active} in progress`),
        kpi('x', 'red', 'Swaps failed', t.swapsToday.failed, `today · ${t.swapsToday.cancelled} cancelled`),
        kpi('alert', 'amber', 'Open problems', t.problemsNow, `${t.stationsWithProblems} station(s) affected`),
        kpi('signalOff', 'violet', 'Connection drops', t.connectionLostToday, `today · ${t.issuesToday} issue events`),
      ].join('');
      $('#ovCount').textContent = `${t.stations} total`;
      if (!d.stations.length && !conn.live) {
        $('#ovGrid').innerHTML = `<div class="card empty">${icoBox('signalOff', 'amber')}<h2>Stations appear here on the station Wi-Fi</h2>
          <p>Live tablets, swaps and issues are only visible from a phone or laptop connected to the same Wi-Fi as the portal computer.</p></div>`;
        return;
      }
      if (!d.stations.length) {
        $('#ovGrid').innerHTML = `<div class="card empty">${icoBox('radar', 'blue')}<h2>No tablets connected yet</h2>
          <p>The portal looks for tablets on this Wi-Fi every 10 minutes (port 8789).<br>Make sure the updated Swap Station app is running on the tablet, then
          <a href="#/tablets">scan or add it by IP</a>.</p></div>`;
        return;
      }
      $('#ovGrid').innerHTML = `<div class="grid">${d.stations.map(stationCard).join('')}</div>`;
    },
  };
}

function stationCard(s) {
  const st = stationState(s);
  const [pc, pl] = STATION_PILL[st];
  const first = s.modules.find((m) => m.state === 'error' && m.problems.length) || s.modules.find((m) => m.problems.length);
  const live = s.liveServer ? (LIVE_STATE[s.liveServer] || 'unknown') : 'unknown';
  return `<a class="card station st-${st}" href="#/station/${encodeURIComponent(s.deviceId)}">
    <div class="top">${icoBox('tablet', STATE_COLOR[st])}
      <div style="min-width:0"><div class="name">${esc(s.label)}</div>
      <div class="meta">${esc([s.device.manufacturer, s.device.model].filter(Boolean).join(' ') || 'Tablet')} · ${esc(s.ip)}${s.device.appVersion ? ` · v${esc(s.device.appVersion)}` : ''}</div></div>
      ${pill(pc, pl)}</div>
    <div class="chips">
      <div class="chip"><span>Screen</span><b>${s.screen ? esc(s.screen.name) : '-'}</b></div>
      <div class="chip"><span>Live server</span><b class="${live}">${s.liveServer ? esc(s.liveServer.charAt(0) + s.liveServer.slice(1).toLowerCase()) : '-'}</b></div>
      <div class="chip"><span>Swap</span><b>${s.activeSwap ? esc(s.activeSwap.step) : 'Idle'}</b></div>
    </div>
    ${s.cameras && s.cameras.total ? `<div class="cam-row ${s.cameras.notWorking ? 'bad' : 'good'}">${icon('camera', 15)}<span>Cameras: <b>${s.cameras.working} of ${s.cameras.total} working</b>${s.cameras.notWorking ? ` · ${s.cameras.notWorking} not working` : ''}</span></div>` : ''}
    <div class="modgrid">${s.modules.map((m) => `<div class="mod ${m.state}" title="${esc(m.name)}: ${esc(STATE_LABEL[m.state])}${m.problems.length ? ` - ${esc(m.problems[0])}` : ''}">${icon(MOD_ICON[m.id], 15)}<span>${esc(MOD_SHORT[m.id] || m.name)}</span></div>`).join('')}</div>
    ${!s.online ? `<div class="alert-line">${icon('signalOff', 15)}<span>Not reachable · last seen ${ago(s.lastSeen)}${s.lastError ? ` · ${esc(s.lastError)}` : ''}</span></div>`
      : first ? `<div class="alert-line ${first.state === 'error' ? '' : 'warn'}">${icon(first.state === 'error' ? 'x' : 'alert', 15)}<span><b>${esc(first.name)}:</b> ${esc(first.problems[0])}</span></div>` : ''}
    <div class="stats">
      <div><b class="good">${s.swapsToday.completed}</b><span>swaps done today</span></div>
      <div><b class="${s.swapsToday.failed ? 'bad' : ''}">${s.swapsToday.failed}<small class="faint" style="font-size:13px"> / ${s.swapsToday.cancelled}</small></b><span>failed / cancelled</span></div>
      <div><b>${s.connectionToday.lost + s.connectionToday.disconnected}</b><span>connection drops</span></div>
    </div>
  </a>`;
}

// ------------------------------------------------------------------------------------------------ station

const TABS = [['health', 'Health', 'health'], ['cameras', 'Cameras', 'camera'], ['issues', 'Issues', 'alert'], ['swaps', 'Swaps', 'swaps'], ['connection', 'Connection', 'live-server'], ['logs', 'Flow & logs', 'logs'], ['tablet', 'Tablet info', 'tablet']];

function stationView(id) {
  const base = `#/station/${encodeURIComponent(id)}`;
  app.innerHTML = `
    <div class="crumb"><a href="#/">Overview</a> › Station</div>
    <div class="page-head"><div id="sHead"><h1>Loading…</h1></div>
      <div class="row">${['logs', 'tablet', 'cameras'].includes(state.tab) ? '' : `<div class="seg" id="rangeSeg">${RANGES.map(([k, l]) => `<button data-r="${k}" class="${state.range === k ? 'on' : ''}">${l}</button>`).join('')}</div>`}</div>
    </div>
    <div class="tabs" id="sTabs"></div>
    <div id="sStatic"></div>
    <div id="sBody"></div>`;
  $('#rangeSeg')?.addEventListener('click', (e) => {
    const r = e.target.dataset.r; if (!r) return;
    state.range = r;
    document.querySelectorAll('#rangeSeg button').forEach((b) => b.classList.toggle('on', b.dataset.r === r));
    view.refresh();
  });
  if (state.tab === 'logs') setupLogFilters(id);
  if (state.tab === 'connection') setupMqttLog(id);
  const view = {
    async refresh() {
      const [d] = await Promise.all([api(`/api/stations/${encodeURIComponent(id)}?range=${state.range}`), overview()]);
      const s = d.summary; const t = d.tablet;
      const st = stationState(s);
      document.title = `${s.label} · Swap Station Monitor`;
      $('#sHead').innerHTML = `<div class="station-head">${icoBox('tablet', STATE_COLOR[st])}
        <div><h1>${esc(s.label)} ${s.online ? pill('ok', 'Online', 'lg') : pill('error', 'Offline', 'lg')}</h1>
        <div class="sub">${esc([s.device.manufacturer, s.device.model].filter(Boolean).join(' '))} · IP ${esc(s.ip)} · <span class="mono">${esc(s.stationId || '-')}</span>
        · ${s.online ? `on <b>${esc(s.screen?.name || '-')}</b>` : `last seen ${ago(t.lastSeen)}`}</div></div></div>`;
      const problems = d.modules.reduce((a, m) => a + m.problems.length, 0);
      const counts = { health: problems, issues: d.issueGroups.length, cameras: s.cameras ? s.cameras.notWorking : 0 };
      $('#sTabs').innerHTML = TABS.map(([k, l, ic]) => `<a href="${base}/${k}" class="${state.tab === k ? 'on' : ''}">${icon(ic, 17)}${l}${counts[k] ? `<span class="count">${counts[k]}</span>` : ''}</a>`).join('');
      const body = $('#sBody');
      if (state.tab === 'health') body.innerHTML = healthTab(d);
      else if (state.tab === 'issues') body.innerHTML = issuesTab(d);
      else if (state.tab === 'swaps') body.innerHTML = swapsTab(d);
      else if (state.tab === 'connection') body.innerHTML = connectionTab(d);
      else if (state.tab === 'logs') await refreshLogs(id, d);
      else if (state.tab === 'tablet') body.innerHTML = tabletTab(d);
      else if (state.tab === 'cameras') body.innerHTML = camerasTab(d);
    },
  };
  return view;
}

function problemBlock(p) {
  return `<div class="problem ${p.severity === 'error' ? '' : 'warn'}">
    <div class="ptitle">${esc(p.title)}</div>
    ${p.reason ? `<div class="preason">Reason: ${esc(p.reason)}</div>` : ''}
    ${p.hint ? `<div class="fix">${icon('bulb', 14)}<span>${esc(p.hint)}</span></div>` : ''}
    ${p.at ? `<div class="faint small" style="margin-top:3px">${fmtDateTime(p.at)}</div>` : ''}
  </div>`;
}

function healthTab(d) {
  const okCount = d.modules.filter((m) => m.state === 'ok').length;
  return `${!d.summary.online ? `<div class="err-banner">${icon('signalOff')} This tablet is not answering (${esc(d.tablet.lastError || 'no reply')}). Showing its last known state from ${ago(d.tablet.lastSeen)}.</div>` : ''}
  <div class="kpis">
    ${kpi('check', 'green', 'Modules OK', `${okCount}<small> / ${d.modules.length}</small>`, '')}
    ${kpi('alert', 'amber', 'Open problems', d.modules.reduce((a, m) => a + m.problems.length, 0), `in ${d.modules.filter((m) => m.problems.length).length} module(s)`)}
    ${kpi('clock', 'violet', 'Issue events today', d.modules.reduce((a, m) => a + m.issuesToday, 0), 'warnings and errors logged')}
  </div>
  <div class="modcards">${d.modules.map((m) => `
    <div class="card modcard">
      <div class="mhead">${icoBox(MOD_ICON[m.id], STATE_COLOR[m.state] || 'gray', 'sm')}
        <div style="min-width:0"><div class="mname">${esc(m.name)}</div><div class="mwhat">${esc(m.what)}</div></div>${pill(m.state)}</div>
      <div class="mbody">${m.problems.length ? m.problems.map(problemBlock).join('') : `<div class="okline">${icon('check', 16)}Working normally</div>`}
        ${m.facts.length ? `<div class="facts">${m.facts.map((f) => `<span class="fact">${esc(f)}</span>`).join('')}</div>` : ''}</div>
      <div class="mfoot"><span>${m.issuesToday ? `<b>${m.issuesToday}</b> issue event(s) today` : 'No issues today'}</span><span>${m.lastIssue ? `last at ${fmtTime(m.lastIssue.ts)}` : ''}</span></div>
    </div>`).join('')}</div>`;
}

function issuesTab(d) {
  const mods = Object.fromEntries(d.modules.map((m) => [m.id, m.name]));
  const flows = d.flows.filter((f) => f.issues || f.visits);
  return `<div class="two mb">
    <div class="card"><div class="card-head"><div class="ttl">${icoBox('overview', 'blue', 'sm')}<h2>Issues by module</h2></div><span class="faint small">${rangeName()}</span></div>
      <div class="card-body">${moduleBars(d)}</div></div>
    <div class="card"><div class="card-head"><div class="ttl">${icoBox('logs', 'violet', 'sm')}<h2>Issues by flow (screen)</h2></div></div>
      <div class="table-wrap"><table><thead><tr><th>Flow / screen</th><th class="num">Visits</th><th class="num">Issues</th><th class="num">Errors</th></tr></thead>
      <tbody>${flows.length ? flows.map((f) => `<tr><td><b>${esc(f.flow)}</b></td><td class="num">${f.visits || '-'}</td><td class="num">${f.issues}</td><td class="num">${f.errors ? `<span style="color:var(--bad-text);font-weight:700">${f.errors}</span>` : 0}</td></tr>`).join('') : '<tr><td colspan="4" class="muted">No activity in this period.</td></tr>'}</tbody></table></div></div>
  </div>
  <div class="card"><div class="card-head"><div class="ttl">${icoBox('alert', 'red', 'sm')}<h2>What went wrong</h2></div><span class="faint small">grouped by module and reason · newest first</span></div>
  ${d.issueGroups.length ? d.issueGroups.map((g) => `
    <div class="issue"><div class="rail ${g.severity}"></div>
      <div>
        <div class="ihead">${sev(g.severity)}<span class="tag">${icon(MOD_ICON[g.module] || 'app', 13)}${esc(mods[g.module] || g.module)}</span><span class="ititle">${esc(g.title)}</span></div>
        ${g.reason ? `<div class="preason muted small" style="margin-top:4px">Reason: ${esc(g.reason)}</div>` : ''}
        ${g.hint ? `<div class="fix">${icon('bulb', 14)}<span>${esc(g.hint)}</span></div>` : ''}
        <div class="flowtags"><span class="faint small">In flow:</span>${Object.entries(g.flows).map(([f, n]) => `<span class="tag">${esc(f)} · ${n}</span>`).join('')}<span class="faint small">· first ${fmtDateTime(g.first)}</span></div>
      </div>
      <div class="count"><b>${g.count}×</b><span class="faint small">last ${fmtDateTime(g.last)}</span></div>
    </div>`).join('') : `<div class="empty">${icoBox('check', 'green')}<h2>No issues</h2><p>Nothing went wrong in this period.</p></div>`}</div>`;
}

/** Issue events per module: single series, so no legend. */
function moduleBars(d) {
  const counts = {};
  for (const g of d.issueGroups) counts[g.module] = (counts[g.module] || 0) + g.count;
  const rows = d.modules.map((m) => ({ id: m.id, name: m.name, n: counts[m.id] || 0 })).filter((r) => r.n).sort((a, b) => b.n - a.n);
  if (!rows.length) return '<div class="muted">No issues in this period.</div>';
  const max = Math.max(...rows.map((r) => r.n));
  return `<div class="bars">${rows.map((r) => `<div class="brow" data-tip="${esc(r.name)}: ${r.n} issue event(s)">
    <span class="faint">${icon(MOD_ICON[r.id], 16)}</span><span class="small">${esc(r.name)}</span>
    <span class="track"><span class="fill" style="width:${Math.max(3, (r.n / max) * 100)}%"></span></span>
    <span class="num small" style="text-align:right;font-weight:700">${r.n}</span></div>`).join('')}</div>`;
}

function swapsTab(d) {
  const sw = d.swaps;
  const fin = sw.range.completed + sw.range.failed + sw.range.cancelled;
  return `<div class="kpis">
    ${kpi('check', 'green', 'Completed today', sw.today.completed, `${sw.today.active} in progress`)}
    ${kpi('x', 'red', 'Failed today', sw.today.failed, '')}
    ${kpi('alert', 'amber', 'Cancelled today', sw.today.cancelled, '')}
    ${kpi('swaps', 'blue', `Success rate · ${rangeName()}`, fin ? `${Math.round((100 * sw.range.completed) / fin)}%` : '-', `${sw.range.completed} of ${fin} finished swaps`)}
    ${kpi('clock', 'violet', 'All recorded swaps', sw.all.total, `${sw.all.completed} completed`)}
  </div>
  <div class="card mb"><div class="card-head"><div class="ttl">${icoBox('swaps', 'blue', 'sm')}<h2>Swaps per day</h2></div><span class="faint small">last 14 days</span></div>
    <div class="card-body">${swapChart(sw.perDay)}</div></div>
  ${swapTable(sw.recent, false)}`;
}

function swapTable(list, withStation) {
  if (!list.length) return `<div class="card empty">${icoBox('swaps', 'blue')}<h2>No swaps recorded</h2><p>Each swap and its steps appear here. "START SWAP" on the tablet is not live yet; test swaps from the Live Server page also show up.</p></div>`;
  return `<div class="card"><div class="card-head"><div class="ttl">${icoBox('logs', 'violet', 'sm')}<h2>Swap history</h2></div><span class="faint small">${list.length} shown · click a row for details</span></div>
  <div class="table-wrap scroll"><table><thead><tr><th>Started</th>${withStation ? '<th>Station</th>' : ''}<th>Status</th><th>Last step</th><th>Duration</th><th>Problem</th><th>Swap id</th></tr></thead><tbody>
  ${list.map((s) => {
    const open = state.expanded.has(s.swapId);
    return `<tr class="click" data-toggle="${esc(s.swapId)}"><td class="num" style="white-space:nowrap">${fmtDateTime(s.startedAt)}</td>${withStation ? `<td><b>${esc(s.station)}</b></td>` : ''}
      <td style="white-space:nowrap">${pill(SWAP_STATE[s.status] || 'unknown', SWAP_LABEL[s.status] || s.status)}${s.data && s.data.source === 'test' ? ' <span class="tag">test</span>' : ''}</td>
      <td class="mono">${esc(s.step)}</td><td class="num">${dur(s.updatedAt - s.startedAt)}</td>
      <td>${s.error ? `<span style="color:var(--bad-text);font-weight:550">${esc(s.error)}</span>` : '<span class="faint">-</span>'}</td><td class="mono faint">${esc(s.swapId.slice(0, 8))}</td></tr>
      ${open ? `<tr class="detail"><td colspan="${withStation ? 7 : 6}"><dl class="kv"><dt>Swap id</dt><dd class="mono">${esc(s.swapId)}</dd><dt>Updates (seq)</dt><dd>${s.seq}</dd><dt>Last change</dt><dd>${fmtDateTime(s.updatedAt)}</dd>
        ${Object.entries(s.data || {}).map(([k, v]) => `<dt>${esc(k)}</dt><dd class="mono">${esc(v)}</dd>`).join('')}</dl></td></tr>` : ''}`;
  }).join('')}</tbody></table></div></div>`;
}

/** Stacked bars (completed / failed / cancelled) per day, status colours + legend, hover tooltip per bar. */
function swapChart(perDay) {
  // Drawn at the real pixel width so the axis text stays 11 px on any screen.
  const W = Math.max(300, Math.min(1240, app.clientWidth - 100)); const H = 230; const L = 34; const B = 26; const T = 8;
  const max = Math.max(4, ...perDay.map((d) => d.completed + d.failed + d.cancelled));
  const step = niceStep(max); const top = Math.ceil(max / step) * step;
  const bw = (W - L) / perDay.length; const barW = Math.min(30, bw * 0.6);
  const y = (v) => T + (H - T - B) * (1 - v / top);
  let g = '';
  for (let v = 0; v <= top; v += step) g += `<line x1="${L}" x2="${W}" y1="${y(v)}" y2="${y(v)}" stroke="var(${v ? '--grid' : '--axis'})" stroke-width="1"/><text x="${L - 8}" y="${y(v) + 4}" text-anchor="end">${v}</text>`;
  perDay.forEach((d, i) => {
    const x = L + i * bw + (bw - barW) / 2;
    let acc = 0;
    const parts = [['completed', 'var(--good)'], ['failed', 'var(--bad)'], ['cancelled', 'var(--warn)']].filter(([k]) => d[k] > 0);
    parts.forEach(([k, c], j) => {
      const y1 = y(acc + d[k]); const y0 = y(acc);
      const h = Math.max(1, y0 - y1 - (j > 0 ? 2 : 0)); // 2px gap between stacked segments
      g += j === parts.length - 1 ? `<path d="${roundTop(x, y1, barW, h)}" fill="${c}"/>` : `<rect x="${x}" y="${y1}" width="${barW}" height="${h}" fill="${c}"/>`;
      acc += d[k];
    });
    if (perDay.length <= 16 || i % 2 === 0) g += `<text x="${x + barW / 2}" y="${H - 7}" text-anchor="middle">${d.day.slice(5).replace('-', '/')}</text>`;
    g += `<rect x="${L + i * bw}" y="${T}" width="${bw}" height="${H - T - B}" fill="transparent" data-tip="<b>${fmtDate(new Date(`${d.day}T12:00`).getTime())}</b><br>Completed: ${d.completed}<br>Failed: ${d.failed}<br>Cancelled: ${d.cancelled}"/>`;
  });
  return `<div class="legend"><span><i style="background:var(--good)"></i>Completed</span><span><i style="background:var(--bad)"></i>Failed</span><span><i style="background:var(--warn)"></i>Cancelled</span></div>
    <div class="chart"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Swaps per day">${g}</svg></div>`;
}
function roundTop(x, y, w, h) { const r = Math.min(4, w / 2, h); return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`; }
function niceStep(max) { const raw = max / 4; const p = 10 ** Math.floor(Math.log10(raw)); return [1, 2, 5, 10].map((m) => m * p).find((s) => s >= raw) || p * 10; }

function connectionTab(d) {
  const c = d.connection; const tl = c.timeline24h;
  const total = tl.reduce((a, s) => a + (s.to - s.from), 0) || 1;
  const now = Date.now();
  const upMs = tl.filter((s) => s.state === 'up').reduce((a, s) => a + (s.to - s.from), 0);
  const strip = tl.map((s) => `<div class="${s.state}" style="flex:${(s.to - s.from) / total}" data-tip="<b>${{ up: 'Connected', down: 'Not connected', unknown: 'Unknown (tablet not reachable)' }[s.state]}</b><br>${fmtDateTime(s.from)} → ${fmtDateTime(s.to)}<br>${dur(s.to - s.from)}"></div>`).join('');
  const r = c.range;
  return `<div class="kpis">
    ${kpi('signalOff', 'red', 'Connection lost', r.lost, `${c.today.lost} today · ${c.all.lost} all time`)}
    ${kpi('online', 'green', 'Reconnected', r.connected, `${c.today.connected} today · ${c.all.connected} all time`)}
    ${kpi('clock', 'amber', 'Time not connected', dur(r.offlineMs), `live server down · ${rangeName()}`)}
    ${kpi('live-server', 'violet', 'Tablet network lost', r.netLost, 'Wi-Fi / mobile dropped')}
    ${kpi('tablet', 'gray', 'Unreachable from portal', r.reachLost, 'off / left Wi-Fi / app stopped')}
    ${kpi('restart', 'blue', 'App starts', r.restarts, 'crash, reboot or update')}
  </div>
  <div class="card mb"><div class="card-head"><div class="ttl">${icoBox('live-server', 'green', 'sm')}<h2>Live server connection · last 24 hours</h2></div><span class="small"><b>${Math.round((100 * upMs) / total)}%</b> <span class="faint">connected</span></span></div>
    <div class="card-body">
      <div class="legend"><span><i style="background:var(--good)"></i>Connected</span><span><i style="background:var(--bad)"></i>Not connected</span><span><i style="background:var(--unknown)"></i>Unknown / tablet unreachable</span></div>
      <div class="timeline">${strip}</div>
      <div class="axis-row"><span>${fmtTime(now - 86400e3)}</span><span>${fmtTime(now - 64800e3)}</span><span>${fmtTime(now - 43200e3)}</span><span>${fmtTime(now - 21600e3)}</span><span>now</span></div>
    </div></div>
  <div class="card"><div class="card-head"><div class="ttl">${icoBox('logs', 'violet', 'sm')}<h2>Connect / disconnect events</h2></div><span class="faint small">${c.events.length} shown</span></div>
    <div class="table-wrap scroll"><table><thead><tr><th>Time</th><th>Event</th><th>Reason</th><th>What to check</th></tr></thead><tbody>
    ${c.events.length ? c.events.map((e) => `<tr><td class="num" style="white-space:nowrap">${fmtDateTime(e.ts)}</td><td style="white-space:nowrap">${sev(e.severity)} <b style="margin-left:4px">${esc(e.title)}</b></td><td class="small">${esc(e.reason || '-')}</td><td class="small muted">${e.issue ? esc(e.hint) : ''}</td></tr>`).join('') : '<tr><td colspan="4" class="muted">No connection events in this period.</td></tr>'}
    </tbody></table></div></div>`;
}

function setupMqttLog(id) {
  $('#sStatic').innerHTML = `<div class="callout mb">${icoBox('wrench', 'blue', 'sm')}<div style="flex:1;min-width:0"><b>Live Server activity log from the tablet</b>
    <div class="muted small">The detailed MQTT log of the tablet's Live Server page: DNS, TCP, TLS handshake, CONNACK and publish errors (last 500 lines, kept in memory on the tablet).</div>
    <div id="mqttLog"></div></div><button class="btn" id="mqttBtn">Load log</button></div>`;
  $('#mqttBtn').onclick = async () => {
    $('#mqttLog').innerHTML = '<div class="muted small" style="margin-top:8px">Loading…</div>';
    try {
      const r = await api(`/api/stations/${encodeURIComponent(id)}/mqtt-log`);
      $('#mqttLog').innerHTML = `<div class="card table-wrap scroll" style="margin-top:10px;max-height:320px"><table><tbody>${(r.entries || []).map((e) => `<tr><td class="num" style="white-space:nowrap">${fmtTime(e.time)}</td><td>${e.kind === 'ERROR' ? sev('error') : `<span class="tag">${esc(e.kind)}</span>`}</td><td class="mono">${esc(e.text)}</td></tr>`).join('') || '<tr><td class="muted">Empty.</td></tr>'}</tbody></table></div>`;
    } catch (e) { $('#mqttLog').innerHTML = `<div class="err-banner" style="margin:10px 0 0">${esc(e.message)}</div>`; }
  };
}

const FLOWS = [['', 'All flows'], ['HOME', 'Home (kiosk)'], ['FACE_RECOGNITION', 'Face Recognition'], ['URT_READER', 'EM4M Reader'], ['LIVE_SERVER', 'Live Server page'], ['RECORDER_STATUS', 'Recorder status'], ['BACKGROUND', 'App in background'], ['SERVICE', 'Background service']];

function setupLogFilters(id) {
  const f = state.logs;
  $('#sStatic').innerHTML = `<div class="row mb">
    <select id="lfModule"><option value="">All modules</option></select>
    <select id="lfFlow">${FLOWS.map(([k, l]) => `<option value="${k}" ${f.flow === k ? 'selected' : ''}>${l}</option>`).join('')}</select>
    <select id="lfLevel"><option value="issues" ${f.level === 'issues' ? 'selected' : ''}>Issues only</option><option value="error" ${f.level === 'error' ? 'selected' : ''}>Errors only</option><option value="" ${f.level === '' ? 'selected' : ''}>Everything</option></select>
    <select id="lfRange">${[['today', 'Today'], ['24h', '24 hours'], ['7d', '7 days'], ['30d', '30 days'], ['all', 'All']].map(([k, l]) => `<option value="${k}" ${f.range === k ? 'selected' : ''}>${l}</option>`).join('')}</select>
    <input type="search" id="lfQ" placeholder="Search message, reason…" value="${esc(f.q)}" style="flex:1;min-width:180px">
  </div>`;
  const upd = () => {
    Object.assign(f, { module: $('#lfModule').value, flow: $('#lfFlow').value, level: $('#lfLevel').value, range: $('#lfRange').value, q: $('#lfQ').value });
    refreshLogs(id);
  };
  ['lfModule', 'lfFlow', 'lfLevel', 'lfRange'].forEach((x) => $(`#${x}`).addEventListener('change', upd));
  let deb; $('#lfQ').addEventListener('input', () => { clearTimeout(deb); deb = setTimeout(upd, 300); });
}

async function refreshLogs(id, detail) {
  const f = state.logs;
  const sel = $('#lfModule');
  if (detail && sel && sel.options.length <= 1) for (const m of detail.modules) sel.add(new Option(m.name, m.id, false, f.module === m.id));
  const q = new URLSearchParams({ module: f.module, flow: f.flow, level: f.level, range: f.range, q: f.q, limit: 400 });
  const r = await api(`/api/stations/${encodeURIComponent(id)}/events?${q}`);
  const mods = detail ? Object.fromEntries(detail.modules.map((m) => [m.id, m.name])) : {};
  $('#sBody').innerHTML = `<div class="card"><div class="card-head"><div class="ttl">${icoBox('logs', 'violet', 'sm')}<h2>Event log</h2></div><span class="faint small">${r.events.length} shown · newest first · click a row for details</span></div>
  <div class="table-wrap scroll"><table><thead><tr><th>Time</th><th>Level</th><th>Module</th><th>Flow / screen</th><th>What happened</th><th>Reason</th></tr></thead><tbody>
  ${r.events.length ? r.events.map((e) => {
    const key = `${e.ts}|${e.message}`;
    const open = state.expanded.has(key);
    return `<tr class="click" data-toggle="${esc(key)}"><td class="num" style="white-space:nowrap">${fmtDateTime(e.ts)}</td><td>${sev(e.severity)}</td><td><span class="tag">${icon(MOD_ICON[e.module] || 'app', 13)}${esc(mods[e.module] || e.module)}</span></td>
      <td class="small" style="white-space:nowrap">${esc(e.flowName)}</td><td><b style="font-weight:600">${esc(e.title)}</b></td><td class="small muted">${esc(e.reason || '')}</td></tr>
      ${open ? `<tr class="detail"><td colspan="6">${e.hint ? `<div class="fix" style="margin-bottom:10px">${icon('bulb', 14)}<span>${esc(e.hint)}</span></div>` : ''}
        <dl class="kv"><dt>Raw message</dt><dd class="mono">${esc(e.message)}</dd><dt>Source log</dt><dd>${esc(e.source)} · ${esc(e.category)} · ${esc(e.level)}</dd>
        ${Object.entries(e.fields || {}).map(([k, v]) => `<dt>${esc(k)}</dt><dd class="mono">${esc(v)}</dd>`).join('')}</dl></td></tr>` : ''}`;
  }).join('') : '<tr><td colspan="6" class="empty">Nothing matches these filters.</td></tr>'}
  </tbody></table></div></div>`;
}

// CCTV cameras on this station: how many, which work, which don't and why. Status only (no recording, no live video).
const CAM_STATUS = { CONNECTED: ['ok', 'Working'], CONNECTING: ['warn', 'Connecting'], RECONNECTING: ['warn', 'Reconnecting'] };
function camerasTab(d) {
  const c = d.summary.cameras || { list: [], total: 0, working: 0, notWorking: 0 };
  const online = d.summary.online;
  const head = `<div class="kpis">
    ${kpi('camera', 'blue', 'Cameras on this station', c.total, 'configured on the tablet')}
    ${kpi('check', 'green', 'Working', c.working, 'camera answering')}
    ${kpi('x', c.notWorking ? 'red' : 'gray', 'Not working', c.notWorking, c.notWorking ? 'see the reason below' : 'none')}
  </div>`;
  const note = !online ? `<div class="alert-line warn" style="margin:0 0 18px">${icon('signalOff', 15)}<span>Tablet is not reachable: this is the last status received (${ago(d.tablet.lastSeen)}).</span></div>`
    : c.error ? `<div class="alert-line" style="margin:0 0 18px">${icon('x', 15)}<span><b>Camera status could not be read:</b> ${esc(c.error)}</span></div>`
    : c.serviceRunning === false ? `<div class="alert-line" style="margin:0 0 18px">${icon('x', 15)}<span><b>Camera service is not running on the tablet.</b> Open the app on the tablet to start it.</span></div>` : '';
  if (!c.total) return `${head}${note}<div class="card empty">${icoBox('camera', 'blue')}<h2>No camera configured</h2><p>Add the camera from the Kiosk Technician app.</p></div>`;
  return `${head}${note}<div class="card"><div class="card-head"><div class="ttl">${icoBox('camera', 'blue', 'sm')}<h2>Cameras</h2></div><span class="faint small">updates every few seconds</span></div>
  <div class="table-wrap"><table><thead><tr><th>Camera</th><th>Status</th><th>Address</th><th>Network</th><th>Since</th><th>Last connected</th><th>Reason / last error</th></tr></thead><tbody>
  ${c.list.map((x) => {
    const [st, label] = CAM_STATUS[x.status] || ['error', x.status === 'UNKNOWN' ? 'No data' : 'Not working'];
    const reason = x.working ? '' : [x.lastError, x.detail].filter(Boolean).filter((v, i, a) => a.indexOf(v) === i).join(' · ');
    return `<tr><td><b>${esc(x.name)}</b><div class="faint small mono">${esc(x.id || '')}</div></td>
      <td>${pill(st, label)}${x.working ? '' : `<div class="faint small">${esc(x.status)}</div>`}</td>
      <td class="mono small">${esc(x.address || '-')}</td><td class="small">${esc(x.network || '-')}</td>
      <td class="small" style="white-space:nowrap">${x.since ? `${fmtDateTime(x.since)}<div class="faint">${ago(x.since)}</div>` : '-'}</td>
      <td class="small" style="white-space:nowrap">${x.lastConnected ? ago(x.lastConnected) : '-'}</td>
      <td class="small muted">${reason ? esc(reason) : '<span class="faint">-</span>'}${x.lastErrorAt && !x.working ? `<div class="faint">${fmtDateTime(x.lastErrorAt)}</div>` : ''}</td></tr>`;
  }).join('')}
  </tbody></table></div></div>`;
}

function tabletTab(d) {
  const s = d.tablet.lastStatus || {}; const dv = s.device || {}; const st = s.station || {};
  const row = (k, v) => `<dt>${esc(k)}</dt><dd>${v == null || v === '' ? '<span class="faint">-</span>' : v}</dd>`;
  const meter = (used, total) => (total ? `<div class="meter"><i style="width:${Math.min(100, (100 * used) / total)}%"></i></div>` : '');
  return `<div class="two">
    <div class="card"><div class="card-head"><div class="ttl">${icoBox('tablet', 'blue', 'sm')}<h2>Tablet</h2></div></div><div class="card-body"><dl class="kv">
      ${row('Name on portal', `<b>${esc(d.summary.label)}</b> <a href="#/tablets" class="small">rename</a>`)}
      ${row('Device', esc([dv.manufacturer, dv.model].filter(Boolean).join(' ')))}
      ${row('Android', dv.androidVersion ? `${esc(dv.androidVersion)} (SDK ${dv.sdk})` : '')}
      ${row('App version', dv.appVersion ? `${esc(dv.appVersion)} (${dv.appVersionCode})` : '')}
      ${row('Device id', `<span class="mono">${esc(d.tablet.deviceId)}</span>`)}
      ${row('IP addresses', (dv.ipAddresses || []).map(esc).join('<br>') || esc(d.tablet.ip))}
      ${row('Network', dv.network ? `${esc(dv.network.transport || '-')} · ${dv.network.internet ? '<span style="color:var(--good-text);font-weight:600">internet OK</span>' : '<b style="color:var(--bad-text)">no internet</b>'}${dv.network.signalDbm != null ? ` · ${dv.network.signalDbm} dBm` : ''}` : '')}
      ${row('Battery', dv.battery ? `${dv.battery.percent}%${dv.battery.charging ? ' · charging' : ''} · ${dv.battery.temperatureC} °C${meter(dv.battery.percent, 100)}` : '')}
      ${row('Storage free', dv.storage ? `${bytes(dv.storage.freeBytes)} of ${bytes(dv.storage.totalBytes)}${meter(dv.storage.totalBytes - dv.storage.freeBytes, dv.storage.totalBytes)}` : '')}
      ${row('Memory free', dv.memory ? `${bytes(dv.memory.availBytes)} of ${bytes(dv.memory.totalBytes)}${dv.memory.low ? ' · LOW' : ''}${meter(dv.memory.totalBytes - dv.memory.availBytes, dv.memory.totalBytes)}` : '')}
      ${row('Tablet uptime', dv.uptimeMs != null ? dur(dv.uptimeMs) : '')}
      ${row('App running since', dv.processStartedAt ? `${fmtDateTime(dv.processStartedAt)} (${dur(Date.now() - dv.processStartedAt)})` : '')}
      ${row('Time zone', esc(dv.timeZone))}
      ${row('Clock difference', d.tablet.clockSkewMs != null ? `${Math.round(d.tablet.clockSkewMs / 1000)} s vs. portal` : '')}
      ${row('First / last seen', `${fmtDateTime(d.tablet.firstSeen)} / ${fmtDateTime(d.tablet.lastSeen)}`)}
    </dl></div></div>
    <div>
    <div class="card mb"><div class="card-head"><div class="ttl">${icoBox('swaps', 'green', 'sm')}<h2>Station</h2></div></div><div class="card-body"><dl class="kv">
      ${row('Station id', `<span class="mono">${esc(s.stationId)}</span>`)}
      ${row('Org / type', `${esc(s.org)} / ${esc(s.stationType)}`)}
      ${row('Slots', st.slotCount)}
      ${row('Broker', `<span class="mono">${esc(st.brokerUrl)}</span>`)}
      ${row('MQTT client id', `<span class="mono">${esc(st.clientId)}</span>`)}
      ${row('Topic base', `<span class="mono">${esc(st.topicBase)}</span>`)}
      ${row('Face threshold', st.faceThreshold)}
      ${row('Kiosk full screen', st.fullScreen == null ? '' : st.fullScreen ? 'on' : 'off')}
      ${row('Door states', Object.entries((s.doors || {}).slots || {}).map(([k, v]) => `slot ${esc(k)}: ${esc(v)}`).join(', ') || 'no commands yet')}
    </dl></div></div>
    <div class="card"><div class="card-head"><div class="ttl">${icoBox('app', 'violet', 'sm')}<h2>Screens opened · last 24 h</h2></div></div>
    <div class="table-wrap" style="max-height:300px;overflow:auto"><table><tbody>${(d.screens || []).map((e) => `<tr><td class="num" style="white-space:nowrap">${fmtDateTime(e.ts)}</td><td><b style="font-weight:600">${esc(e.title.replace(/^Screen: /, ''))}</b></td><td class="faint small">${esc(e.reason)}</td></tr>`).join('') || '<tr><td class="muted">No screen changes recorded.</td></tr>'}</tbody></table></div></div>
    </div>
  </div>`;
}

// ------------------------------------------------------------------------------------------------ swaps page

function swapsView() {
  const f = state.swaps;
  app.innerHTML = `<div class="page-head"><div><h1>Swaps</h1><div class="sub">Every swap from every station, kept on this portal (tablets keep only 7 days)</div></div>
    <div class="row">
      <select id="swStation"><option value="">All stations</option></select>
      <select id="swStatus"><option value="">Any status</option>${Object.entries(SWAP_LABEL).map(([k, l]) => `<option value="${k}" ${f.status === k ? 'selected' : ''}>${l}</option>`).join('')}</select>
      <div class="seg" id="swRange">${RANGES.map(([k, l]) => `<button data-r="${k}" class="${f.range === k ? 'on' : ''}">${l}</button>`).join('')}</div>
    </div></div>
    <div id="swKpis" class="kpis"></div>
    <div class="card mb"><div class="card-head"><div class="ttl">${icoBox('swaps', 'blue', 'sm')}<h2>Swaps per day</h2></div><span class="faint small">last 30 days</span></div><div class="card-body" id="swChart"></div></div>
    <div id="swTable"></div>`;
  const view = {
    async refresh() {
      const [d, ov] = await Promise.all([api(`/api/swaps?${new URLSearchParams(f)}`), overview()]);
      const sel = $('#swStation');
      if (sel.options.length <= 1) for (const s of ov.stations) sel.add(new Option(s.label, s.deviceId, false, f.deviceId === s.deviceId));
      const c = d.counts; const fin = c.completed + c.failed + c.cancelled;
      $('#swKpis').innerHTML = [kpi('check', 'green', 'Completed', c.completed, ''), kpi('x', 'red', 'Failed', c.failed, ''), kpi('alert', 'amber', 'Cancelled', c.cancelled, ''),
        kpi('clock', 'gray', 'In progress', c.active, ''), kpi('swaps', 'blue', 'Success rate', fin ? `${Math.round((100 * c.completed) / fin)}%` : '-', 'completed of finished')].join('');
      $('#swChart').innerHTML = swapChart(d.perDay);
      $('#swTable').innerHTML = swapTable(d.swaps, true);
    },
  };
  $('#swRange').addEventListener('click', (e) => { if (!e.target.dataset.r) return; f.range = e.target.dataset.r; document.querySelectorAll('#swRange button').forEach((b) => b.classList.toggle('on', b === e.target)); view.refresh(); });
  $('#swStation').addEventListener('change', (e) => { f.deviceId = e.target.value; view.refresh(); });
  $('#swStatus').addEventListener('change', (e) => { f.status = e.target.value; view.refresh(); });
  return view;
}

// ------------------------------------------------------------------------------------------------ tablets page

function tabletsView() {
  app.innerHTML = `<div class="page-head"><div><h1>Tablets</h1><div class="sub">Tablets this portal watches. They are found automatically on this Wi-Fi, or add one by IP.</div></div></div>
    <div class="two mb">
      <div class="card pad"><div class="row" style="margin-bottom:12px">${icoBox('plus', 'blue', 'sm')}<h2>Add a tablet</h2></div>
        <form id="addForm" class="row"><input type="text" id="addIp" placeholder="Tablet IP, e.g. 192.168.0.21" style="flex:1;min-width:200px" required><button class="btn primary">Add tablet</button></form>
        <div id="addMsg" class="small" style="margin-top:8px"></div>
        <div class="faint small" style="margin-top:8px">On the tablet: Settings › Wi-Fi › (network) shows the IP address.</div></div>
      <div class="card pad"><div class="row" style="margin-bottom:12px">${icoBox('radar', 'violet', 'sm')}<h2>Find tablets on this Wi-Fi</h2></div>
        <div class="row"><button class="btn" id="scanBtn">${icon('search', 15)}Scan network</button><span id="scanMsg" class="small muted"></span></div>
        <div class="faint small" style="margin-top:8px">Checks every address of this computer's network on port 8789. Runs by itself every 10 minutes.</div></div>
    </div>
    <div class="callout mb" id="howto"></div>
    <div id="tabList"></div>`;
  $('#addForm').onsubmit = async (e) => {
    e.preventDefault();
    $('#addMsg').textContent = 'Contacting tablet…';
    try {
      const r = await api('/api/tablets', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ip: $('#addIp').value }) });
      $('#addMsg').innerHTML = r.tablet.online ? '<span style="color:var(--good-text);font-weight:600">Connected.</span>' : `<span style="color:var(--warn-text)">Added, but the tablet does not answer yet (${esc(r.tablet.lastError || 'no reply')}). The portal keeps trying.</span>`;
      $('#addIp').value = ''; view.refresh();
    } catch (err) { $('#addMsg').innerHTML = `<span style="color:var(--bad-text)">${esc(err.message)}</span>`; }
  };
  $('#scanBtn').onclick = async () => { await api('/api/scan', { method: 'POST' }); view.refresh(); };
  app.onclick = async (e) => {
    const b = e.target.closest('[data-act]'); if (!b) return;
    const id = b.dataset.id;
    if (b.dataset.act === 'rename') {
      const name = prompt('Name shown on the portal (e.g. "Koramangala station")', b.dataset.label || '');
      if (name != null) { await api(`/api/tablets/${encodeURIComponent(id)}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ label: name }) }); view.refresh(); }
    } else if (b.dataset.act === 'remove' && confirm('Stop watching this tablet? Its history stays on disk.')) {
      await api(`/api/tablets/${encodeURIComponent(id)}`, { method: 'DELETE' }); view.refresh();
    }
  };
  const view = {
    async refresh() {
      const [d, ov] = await Promise.all([api('/api/tablets'), overview()]);
      const sc = d.scan;
      $('#scanBtn').disabled = sc.running;
      $('#scanMsg').textContent = sc.running ? `Scanning ${sc.subnets.join(', ')}.x … ${sc.scanned}/${sc.total}, ${sc.found} found` : sc.lastRun ? `Last scan ${ago(sc.lastRun)}: ${sc.found} tablet(s) on ${sc.subnets.join(', ')}.x` : 'Not scanned yet';
      $('#howto').innerHTML = `${icoBox('share', 'blue', 'sm')}<div><b>Open this portal from any phone or laptop on the same Wi-Fi:</b> ${ov.portal.addresses.map((a) => `<code>http://${esc(a.address)}:${ov.portal.port}</code>`).join(' ')}
        <div class="muted small" style="margin-top:4px">Tablets answer on port 8789 (Swap Station app with the monitor API). If a tablet is on the Wi-Fi but never found, the router may have "AP / client isolation" on.</div></div>`;
      const tabs = d.tablets.sort((a, b) => (b.online - a.online));
      $('#tabList').innerHTML = tabs.length ? `<div class="card"><div class="table-wrap"><table><thead><tr><th>Name</th><th>Station id</th><th>Address</th><th>Status</th><th>Last seen</th><th></th></tr></thead><tbody>
        ${tabs.map((t) => `<tr><td><div class="row">${icoBox('tablet', t.online ? 'green' : 'gray', 'sm')}${t.online || t.firstSeen ? `<a href="#/station/${encodeURIComponent(t.deviceId)}"><b>${esc(t.label || t.stationId || t.ip)}</b></a>` : `<b>${esc(t.label || t.ip)}</b>`}</div></td>
          <td class="mono">${esc(t.stationId || '-')}</td><td class="mono">${esc(t.ip)}:${t.port || 8789}</td>
          <td>${t.online ? pill('ok', 'Online') : pill('error', 'Offline')} ${t.online ? '' : `<div class="small muted">${esc(t.lastError || '')}</div>`}</td>
          <td class="num">${t.lastSeen ? ago(t.lastSeen) : 'never'}</td>
          <td style="text-align:right;white-space:nowrap"><button class="btn" data-act="rename" data-id="${esc(t.deviceId)}" data-label="${esc(t.label || '')}">Rename</button> <button class="btn danger" data-act="remove" data-id="${esc(t.deviceId)}">Remove</button></td></tr>`).join('')}
        </tbody></table></div></div>` : `<div class="card empty">${icoBox('tablet', 'blue')}<h2>No tablets yet</h2><p>Scan the network or add a tablet by IP.</p></div>`;
    },
  };
  return view;
}

// ------------------------------------------------------------------------------------------------ shared behaviour

// Expand / collapse rows (swap details, log details); kept across the 3 s refresh.
document.addEventListener('click', (e) => {
  const row = e.target.closest('[data-toggle]'); if (!row) return;
  const k = row.dataset.toggle;
  if (state.expanded.has(k)) state.expanded.delete(k); else state.expanded.add(k);
  state.view?.refresh().catch(() => {});
});

// Tooltip for any element with data-tip (chart bars, timeline segments, bars).
const tip = $('#tip');
document.addEventListener('mousemove', (e) => {
  const t = e.target.closest && e.target.closest('[data-tip]');
  if (!t) { tip.hidden = true; return; }
  tip.innerHTML = t.dataset.tip;
  tip.hidden = false;
  const r = tip.getBoundingClientRect();
  let x = e.clientX + 14; let y = e.clientY + 14;
  if (x + r.width > innerWidth - 8) x = e.clientX - r.width - 14;
  if (y + r.height > innerHeight - 8) y = e.clientY - r.height - 14;
  tip.style.left = `${x}px`; tip.style.top = `${y}px`;
});

route();
