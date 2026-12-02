'use strict';
/**
 * Swap Station Monitor portal.
 *   node server.js            -> http://<this-computer-ip>:8080 for anyone on the same Wi-Fi
 *   PORT=9000 node server.js  -> another port
 *   TABLETS=192.168.0.21,192.168.0.22 node server.js   -> add tablets by IP at start (they are also found by scan)
 * No npm install needed (Node 18+, no dependencies).
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { Store } = require('./lib/store');
const { Poller, localSubnets } = require('./lib/poller');
const { MODULES, SCREENS, moduleHealth, ago } = require('./lib/analyze');

const PORT = Number(process.env.PORT || 8080);
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const PUBLIC = path.join(__dirname, 'public');
const DAY = 86400e3;
// Web pages on other sites allowed to read this portal's API (the GitHub Pages copy of public/).
const ALLOW_ORIGINS = (process.env.ALLOW_ORIGINS || 'https://gurjantsingh-max.github.io').split(',').map((s) => s.trim()).filter(Boolean);

const store = new Store(DATA_DIR);
const poller = new Poller(store);

// ------------------------------------------------------------------------------------------------ helpers

function startOfDay(ts = Date.now()) { const d = new Date(ts); d.setHours(0, 0, 0, 0); return d.getTime(); }
function dayKey(ts) { const d = new Date(ts); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }
function rangeStart(range) {
  if (range === 'all') return 0;
  if (range === '7d') return startOfDay() - 6 * DAY;
  if (range === '30d') return startOfDay() - 29 * DAY;
  if (range === '24h') return Date.now() - DAY;
  return startOfDay(); // today
}
function eventsOf(id) { return store.events[id] || []; }

/** Index of the first event with ts >= from (events are sorted). */
function firstIndex(list, from) {
  let lo = 0; let hi = list.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (list[mid].ts < from) lo = mid + 1; else hi = mid; }
  return lo;
}
function eventsSince(id, from) { const l = eventsOf(id); return l.slice(firstIndex(l, from)); }

function label(t) { return t.label || t.stationId || t.ip; }

function swapsOf(deviceId) { return Object.values(store.swaps).filter((s) => !deviceId || s.deviceId === deviceId); }

function swapCounts(list) {
  const c = { completed: 0, failed: 0, cancelled: 0, active: 0, total: list.length };
  for (const s of list) c[String(s.status).toLowerCase()] = (c[String(s.status).toLowerCase()] || 0) + 1;
  return c;
}

/** Swaps that finished (or are active) in the window, by their last change. */
function swapsIn(deviceId, from, to = Infinity) { return swapsOf(deviceId).filter((s) => s.updatedAt >= from && s.updatedAt < to); }

function connectionStats(id, from) {
  const c = { connected: 0, lost: 0, disconnected: 0, netLost: 0, reachLost: 0, restarts: 0, offlineMs: 0 };
  for (const e of eventsSince(id, from)) {
    switch (e.c.tag) {
      case 'mqtt-connected': c.connected++; break;
      case 'mqtt-lost': c.lost++; break;
      case 'mqtt-disconnected': c.disconnected++; break;
      case 'net-lost': c.netLost++; break;
      case 'reach-lost': c.reachLost++; break;
      case 'restart': c.restarts++; break;
      default:
    }
  }
  const segs = mqttSegments(id, from, Date.now());
  c.offlineMs = segs.filter((s) => s.state === 'down').reduce((a, s) => a + (s.to - s.from), 0);
  return c;
}

/**
 * Live-server up/down segments between [from, to], from the connect / lost / disconnect events.
 * The state before the window is the last such event before it. Portal "not reachable" periods become "unknown".
 */
function mqttSegments(id, from, to) {
  const list = eventsOf(id);
  let state = 'unknown';
  for (let i = firstIndex(list, from) - 1; i >= 0; i--) {
    const tag = list[i].c.tag;
    if (tag === 'mqtt-connected') { state = 'up'; break; }
    if (tag === 'mqtt-lost' || tag === 'mqtt-disconnected') { state = 'down'; break; }
    if (tag === 'restart') { state = 'down'; break; }
  }
  const segs = [];
  let cur = { from, state };
  const flip = (ts, s) => { if (s === cur.state) return; cur.to = ts; if (cur.to > cur.from) segs.push(cur); cur = { from: ts, state: s }; };
  let unreachable = false; let beforeReach = state;
  for (const e of eventsSince(id, from)) {
    if (e.ts > to) break;
    const tag = e.c.tag;
    if (tag === 'reach-lost') { unreachable = true; beforeReach = cur.state; flip(e.ts, 'unknown'); continue; }
    if (tag === 'reach-up') { unreachable = false; flip(e.ts, beforeReach); continue; }
    let next = null;
    if (tag === 'mqtt-connected') next = 'up';
    else if (tag === 'mqtt-lost' || tag === 'mqtt-disconnected' || tag === 'restart') next = 'down';
    if (next) { if (unreachable) beforeReach = next; else flip(e.ts, next); }
  }
  const t = store.tablets[id];
  if (t && t.online && t.lastStatus && t.lastStatus.liveServer) flip(Math.min(to, Date.now()), t.lastStatus.liveServer.state === 'CONNECTED' ? 'up' : 'down');
  cur.to = to;
  if (cur.to > cur.from) segs.push(cur);
  return segs;
}

function issueGroups(id, from) {
  const groups = new Map();
  for (const e of eventsSince(id, from)) {
    if (!e.c.issue) continue;
    const key = `${e.c.module}|${e.c.title}|${e.c.reason}`;
    let g = groups.get(key);
    if (!g) groups.set(key, g = { module: e.c.module, title: e.c.title, reason: e.c.reason, hint: e.c.hint, severity: e.c.severity, count: 0, first: e.ts, last: e.ts, flows: {} });
    g.count++; g.last = e.ts;
    if (e.c.severity === 'error') g.severity = 'error';
    g.flows[e.c.flowName] = (g.flows[e.c.flowName] || 0) + 1;
  }
  return [...groups.values()].sort((a, b) => (b.severity === 'error') - (a.severity === 'error') || b.last - a.last);
}

/** Module health = live status + what the recent history says (for modules without live status). */
function healthWithHistory(t) {
  const h = moduleHealth(t);
  const today = eventsSince(t.deviceId, startOfDay());
  // EM4M reader: last read result decides.
  const urt = today.filter((e) => e.c.tag === 'urt-ok' || e.c.tag === 'urt-fail');
  const lastUrt = urt[urt.length - 1];
  if (lastUrt && lastUrt.c.tag === 'urt-fail' && h['urt-reader']) {
    h['urt-reader'].state = 'warn';
    h['urt-reader'].problems.push({ title: `Last read failed: ${lastUrt.c.title.replace(/^EM4M: /, '')}`, reason: lastUrt.c.reason, hint: lastUrt.c.hint, severity: 'warn', at: lastUrt.ts });
  }
  if (h['urt-reader']) h['urt-reader'].facts.push(urt.length ? `${urt.filter((e) => e.c.tag === 'urt-ok').length}/${urt.length} reads OK today` : 'no reads today');
  // Face recognition: today's pass rate; error if nobody is registered or the camera failed last time.
  const face = today.filter((e) => e.c.tag === 'face-pass' || e.c.tag === 'face-fail');
  const lastFace = face[face.length - 1];
  if (h['face-recognition']) {
    h['face-recognition'].facts.push(face.length ? `${face.filter((e) => e.c.tag === 'face-pass').length}/${face.length} PASS today` : 'no attempts today');
    if (lastFace && lastFace.c.tag === 'face-fail' && ['ERROR', 'NOTHING_REGISTERED'].includes(lastFace.fields.reason)) {
      h['face-recognition'].state = 'error';
      h['face-recognition'].problems.push({ title: lastFace.c.title, reason: lastFace.c.reason, hint: lastFace.c.hint, severity: 'error', at: lastFace.ts });
    }
  }
  // App restarts today.
  const restarts = today.filter((e) => e.c.tag === 'restart').length;
  if (h.app) {
    h.app.facts.push(`${restarts} start(s) today`);
    if (restarts >= 3) { h.app.state = h.app.state === 'error' ? 'error' : 'warn'; h.app.problems.push({ title: `App started ${restarts} times today`, reason: '', hint: 'Frequent restarts usually mean crashes, Android killing the app (battery optimisation), or power cuts.', severity: 'warn' }); }
  }
  return MODULES.map((m) => {
    const x = h[m.id] || { state: 'unknown', problems: [], facts: [] };
    const issuesToday = today.filter((e) => e.c.issue && e.c.module === m.id);
    return { ...m, ...x, issuesToday: issuesToday.length, lastIssue: issuesToday.length ? pick(issuesToday[issuesToday.length - 1]) : null };
  });
}

function pick(e) {
  return { ts: e.ts, source: e.source, level: e.level, category: e.category, message: e.message, fields: e.fields,
    module: e.c.module, flow: e.c.flow, flowName: e.c.flowName, severity: e.c.severity, issue: e.c.issue, title: e.c.title, reason: e.c.reason, hint: e.c.hint, tag: e.c.tag };
}

// CCTV cameras configured on the tablet and whether each one answers. Status only: no recording, no live video.
function cameraStatus(t) {
  const rc = (t.lastStatus || {}).recorder || {};
  const raw = rc.cameras && rc.cameras.length ? rc.cameras.map((c) => ({ id: c.id, name: c.name, config: c.config || {}, status: c.status || {} }))
    : rc.camera && rc.camera.configured !== false ? [{ id: rc.camera.id, name: rc.camera.name, config: {}, status: rc.camera }] : [];
  const list = raw.filter((c) => c.status.configured !== false).map((c) => {
    const st = c.status;
    return {
      id: c.id, name: c.name || c.id || 'Camera',
      address: st.address || (c.config.host ? `${c.config.host}:${c.config.port || 554}` : null),
      network: st.networkInterface || null,
      status: st.status || 'UNKNOWN', working: st.status === 'CONNECTED',
      detail: st.detail || null, since: st.sinceMillis || null, lastConnected: st.lastConnectedMillis || null,
      lastError: st.lastError || null, lastErrorAt: st.lastErrorMillis || null,
    };
  });
  return {
    known: !!t.lastStatus && !rc.error, error: rc.error || null,
    serviceRunning: rc.service ? rc.service.running !== false : null,
    total: list.length, working: list.filter((c) => c.working).length, notWorking: list.filter((c) => !c.working).length,
    list,
  };
}

function summary(t) {
  const s = t.lastStatus || {};
  const d = s.device || {};
  const mods = healthWithHistory(t);
  const today = startOfDay();
  const conn = connectionStats(t.deviceId, today);
  return {
    deviceId: t.deviceId, label: label(t), stationId: t.stationId, ip: t.ip, online: !!t.online, lastSeen: t.lastSeen, offlineSince: t.offlineSince, lastError: t.lastError,
    device: { manufacturer: d.manufacturer, model: d.model, androidVersion: d.androidVersion, appVersion: d.appVersion, battery: d.battery, network: d.network },
    screen: s.screen ? { id: s.screen.current, name: SCREENS[s.screen.current] || s.screen.current, since: s.screen.sinceMillis } : null,
    liveServer: s.liveServer ? s.liveServer.state : null,
    cameras: cameraStatus(t),
    activeSwap: s.activeSwap ? { step: s.activeSwap.step, swapId: s.activeSwap.swapId } : null,
    modules: mods.map((m) => ({ id: m.id, name: m.name, state: m.state, problems: m.problems.map((p) => p.title) })),
    openProblems: mods.reduce((a, m) => a + m.problems.length, 0),
    issuesToday: eventsSince(t.deviceId, today).filter((e) => e.c.issue).length,
    swapsToday: swapCounts(swapsIn(t.deviceId, today)),
    connectionToday: conn,
  };
}

function perDay(list, days) {
  const out = [];
  const start = startOfDay() - (days - 1) * DAY;
  for (let i = 0; i < days; i++) {
    const from = start + i * DAY;
    // DST-safe enough for India; next local midnight.
    const to = startOfDay(from + DAY + 3600e3);
    out.push({ day: dayKey(from), ...swapCounts(list.filter((s) => s.updatedAt >= from && s.updatedAt < to && s.status !== 'ACTIVE')) });
  }
  return out;
}

// ------------------------------------------------------------------------------------------------ API

const routes = [];
function route(method, pattern, fn) { routes.push({ method, re: new RegExp(`^${pattern.replace(/:(\w+)/g, '(?<$1>[^/]+)')}$`), fn }); }

route('GET', '/api/overview', () => {
  const tablets = Object.values(store.tablets);
  const stations = tablets.map(summary).sort((a, b) => (b.online - a.online) || a.label.localeCompare(b.label));
  const today = startOfDay();
  return {
    serverTime: Date.now(), today: dayKey(today),
    portal: { addresses: portalAddresses(), port: PORT, scan: poller.scan },
    totals: {
      stations: stations.length, online: stations.filter((s) => s.online).length,
      swapsToday: swapCounts(swapsIn(null, today)),
      problemsNow: stations.reduce((a, s) => a + s.openProblems, 0),
      stationsWithProblems: stations.filter((s) => s.openProblems > 0).length,
      issuesToday: stations.reduce((a, s) => a + s.issuesToday, 0),
      connectionLostToday: stations.reduce((a, s) => a + s.connectionToday.lost + s.connectionToday.disconnected, 0),
    },
    stations,
  };
});

route('GET', '/api/stations/:id', (req, p) => {
  const t = store.tablets[p.id];
  if (!t) throw httpError(404, 'Unknown tablet');
  const range = req.query.get('range') || 'today';
  const from = rangeStart(range);
  const { logSeen, ...tablet } = t;
  const swaps = swapsOf(t.deviceId).sort((a, b) => b.updatedAt - a.updatedAt);
  const screens = eventsSince(t.deviceId, Date.now() - DAY).filter((e) => e.c.tag === 'screen').slice(-30).reverse().map(pick);
  const flowStats = {};
  for (const e of eventsSince(t.deviceId, from)) {
    const f = e.c.flowName;
    const x = flowStats[f] || (flowStats[f] = { flow: f, visits: 0, issues: 0, errors: 0 });
    if (e.c.tag === 'screen' && SCREENS[e.fields.screen] === f) x.visits++;
    if (e.c.issue) { x.issues++; if (e.c.severity === 'error') x.errors++; }
  }
  return {
    serverTime: Date.now(), range, tablet, summary: summary(t),
    modules: healthWithHistory(t),
    issueGroups: issueGroups(t.deviceId, from),
    flows: Object.values(flowStats).sort((a, b) => b.issues - a.issues),
    connection: {
      range: connectionStats(t.deviceId, from),
      today: connectionStats(t.deviceId, startOfDay()),
      all: connectionStats(t.deviceId, 0),
      timeline24h: mqttSegments(t.deviceId, Date.now() - DAY, Date.now()),
      events: eventsSince(t.deviceId, from).filter((e) => ['mqtt-connected', 'mqtt-lost', 'mqtt-disconnected', 'net-lost', 'net-up', 'reach-lost', 'reach-up', 'restart'].includes(e.c.tag)).slice(-200).reverse().map(pick),
    },
    swaps: { today: swapCounts(swapsIn(t.deviceId, startOfDay())), range: swapCounts(swapsIn(t.deviceId, from)), all: swapCounts(swaps), perDay: perDay(swaps, 14), recent: swaps.slice(0, 100) },
    screens,
  };
});

route('GET', '/api/stations/:id/events', (req, p) => {
  const q = req.query;
  const from = rangeStart(q.get('range') || '7d');
  const module = q.get('module'); const flow = q.get('flow'); const level = q.get('level'); const text = (q.get('q') || '').toLowerCase();
  const limit = Math.min(Number(q.get('limit')) || 300, 2000);
  const out = [];
  const list = eventsSince(p.id, from);
  for (let i = list.length - 1; i >= 0 && out.length < limit; i--) {
    const e = list[i];
    if (module && e.c.module !== module) continue;
    if (flow && e.c.flow !== flow) continue;
    if (level === 'issues' && !e.c.issue) continue;
    if (level === 'error' && e.c.severity !== 'error') continue;
    if (text && !`${e.message} ${e.c.title} ${e.c.reason} ${JSON.stringify(e.fields)}`.toLowerCase().includes(text)) continue;
    out.push(pick(e));
  }
  return { total: list.length, events: out };
});

route('GET', '/api/stations/:id/mqtt-log', async (req, p) => {
  const t = store.tablets[p.id];
  if (!t) throw httpError(404, 'Unknown tablet');
  try { return await poller.mqttLog(t); } catch (e) { throw httpError(502, `Tablet did not answer: ${e.message}`); }
});

route('GET', '/api/swaps', (req) => {
  const q = req.query;
  const from = rangeStart(q.get('range') || '7d');
  const dev = q.get('deviceId') || null;
  const status = q.get('status');
  const list = swapsIn(dev, from).filter((s) => !status || s.status === status).sort((a, b) => b.updatedAt - a.updatedAt);
  const names = Object.fromEntries(Object.values(store.tablets).map((t) => [t.deviceId, label(t)]));
  return {
    counts: swapCounts(list), perDay: perDay(swapsOf(dev), 30),
    swaps: list.slice(0, 1000).map((s) => ({ ...s, station: names[s.deviceId] || s.stationId })),
  };
});

route('GET', '/api/tablets', () => ({ tablets: Object.values(store.tablets).map(({ logSeen, lastStatus, ...t }) => t), scan: poller.scan, subnets: localSubnets() }));

route('POST', '/api/tablets', async (req) => {
  const body = await readBody(req);
  if (!body.ip || !/^[\w.-]+$/.test(body.ip)) throw httpError(400, 'Give the tablet IP address, e.g. 192.168.0.21');
  const t = await poller.add(body.ip, Number(body.port) || 8789);
  return { tablet: { deviceId: t.deviceId, ip: t.ip, online: t.online, lastError: t.lastError } };
});

route('PATCH', '/api/tablets/:id', async (req, p) => {
  const t = store.tablets[p.id];
  if (!t) throw httpError(404, 'Unknown tablet');
  const body = await readBody(req);
  if (typeof body.label === 'string') t.label = body.label.trim().slice(0, 60) || undefined;
  store.saveTablet(t);
  return { ok: true };
});

route('DELETE', '/api/tablets/:id', (req, p) => { store.removeTablet(p.id); return { ok: true }; });

route('POST', '/api/scan', () => { poller.scanNetwork().catch(() => {}); return poller.scan; });

function httpError(status, message) { const e = new Error(message); e.status = status; return e; }

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (c) => { data += c; if (data.length > 1e5) req.destroy(); });
    req.on('end', () => { try { resolve(data ? JSON.parse(data) : {}); } catch { reject(httpError(400, 'Bad JSON')); } });
  });
}

function portalAddresses() {
  const out = [];
  for (const [name, list] of Object.entries(os.networkInterfaces())) for (const a of list || []) if ((a.family === 'IPv4' || a.family === 4) && !a.internal) out.push({ name, address: a.address });
  return out;
}

// ------------------------------------------------------------------------------------------------ HTTP server

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.png': 'image/png' };

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  req.query = url.searchParams;
  if (url.pathname.startsWith('/api/')) {
    const origin = req.headers.origin;
    if (origin && ALLOW_ORIGINS.includes(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Private-Network', 'true'); // Chrome: public https page -> LAN address
    }
    if (req.method === 'OPTIONS') {
      res.writeHead(204, { 'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE', 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Max-Age': '600' });
      return res.end();
    }
    const r = routes.find((x) => x.method === req.method && x.re.test(url.pathname));
    if (!r) return send(res, 404, { error: 'Not found' });
    try {
      const params = Object.fromEntries(Object.entries(url.pathname.match(r.re).groups || {}).map(([k, v]) => [k, decodeURIComponent(v)]));
      send(res, 200, await r.fn(req, params));
    } catch (e) {
      send(res, e.status || 500, { error: e.message });
      if (!e.status) console.error(e);
    }
    return;
  }
  let file = path.normalize(path.join(PUBLIC, url.pathname === '/' ? 'index.html' : url.pathname));
  if (!file.startsWith(PUBLIC) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(PUBLIC, 'index.html');
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
  fs.createReadStream(file).pipe(res);
});

function send(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}

server.listen(PORT, '0.0.0.0', () => {
  console.log(`Swap Station Monitor running. Open on any device on this Wi-Fi:`);
  for (const a of portalAddresses()) console.log(`   http://${a.address}:${PORT}   (${a.name})`);
  console.log(`Data folder: ${DATA_DIR}`);
  for (const item of (process.env.TABLETS || '').split(',').map((s) => s.trim()).filter(Boolean)) {
    const [ip, port] = item.split(':');
    poller.add(ip, Number(port) || 8789).catch(() => {});
  }
  poller.start();
  if (process.env.NO_SCAN !== '1') {
    poller.scanNetwork().then((s) => console.log(`Network scan: ${s.found} tablet(s) found on ${s.subnets.join(', ') || 'no LAN'}`)).catch(() => {});
    setInterval(() => poller.scanNetwork().catch(() => {}), 10 * 60e3).unref();
  }
});

for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { store.flush(); process.exit(0); });

module.exports = { ago };
