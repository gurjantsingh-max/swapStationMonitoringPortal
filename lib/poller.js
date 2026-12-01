'use strict';
/**
 * Pulls data from every known tablet's monitor API (http://<ip>:8789/monitor/v1/...):
 *   status every 3 s, new log entries every 5 s, swaps every 10 s.
 * Three failed status calls in a row = the tablet is offline (recorded as a portal event, so the
 * outage shows in the tablet's history and in "connection lost" counts).
 */
const os = require('os');

const STATUS_MS = 3000;
const LOGS_MS = 5000;
const SWAPS_MS = 10000;
const FAILS_FOR_OFFLINE = 3;
const PAGE = 1000;

async function getJson(url, timeoutMs = 4000) {
  const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

function base(t) { return `http://${t.ip}:${t.port || 8789}/monitor/v1`; }

function errText(e) {
  const c = e && e.cause;
  if (e && e.name === 'TimeoutError') return 'no answer (timeout)';
  if (c && c.code) return `${c.code}${c.code === 'ECONNREFUSED' ? ' (tablet on, but the app / monitor API is not running)' : ''}`;
  return (e && e.message) || String(e);
}

function eventKey(e) { return `${e.ts}|${e.source}|${e.category}|${e.message}|${JSON.stringify(e.fields || {})}`; }

class Poller {
  constructor(store) {
    this.store = store;
    this.busy = new Set();
    this.scan = { running: false, lastRun: null, found: 0, scanned: 0, subnets: [] };
  }

  start() {
    setInterval(() => this.each('status', (t) => this.pollStatus(t)), STATUS_MS);
    setInterval(() => this.each('logs', (t) => t.online && this.pollLogs(t)), LOGS_MS);
    setInterval(() => this.each('swaps', (t) => t.online && this.pollSwaps(t)), SWAPS_MS);
    this.each('status', (t) => this.pollStatus(t));
  }

  /** Runs [fn] for every tablet, never two of the same kind at once for one tablet. */
  each(kind, fn) {
    for (const t of Object.values(this.store.tablets)) {
      const key = `${kind}:${t.deviceId}`;
      if (this.busy.has(key)) continue;
      this.busy.add(key);
      Promise.resolve(fn(t)).catch(() => {}).finally(() => this.busy.delete(key));
    }
  }

  /** Adds a tablet by IP; resolves to its record once it answered (or a pending record if it did not). */
  async add(ip, port = 8789) {
    ip = String(ip).trim();
    const existing = Object.values(this.store.tablets).find((t) => t.ip === ip && (t.port || 8789) === port);
    if (existing) return existing;
    let rec = { deviceId: `ip:${ip}:${port}`, ip, port, addedAt: Date.now(), online: false, fails: 0 };
    this.store.saveTablet(rec);
    await this.pollStatus(rec).catch(() => {});
    return Object.values(this.store.tablets).find((t) => t.ip === ip && (t.port || 8789) === port) || rec;
  }

  async pollStatus(t) {
    let s;
    try {
      s = await getJson(`${base(t)}/status`);
    } catch (e) {
      t = this.store.tablets[t.deviceId] || t;
      t.fails = (t.fails || 0) + 1;
      t.lastError = errText(e);
      if (t.online && t.fails >= FAILS_FOR_OFFLINE) {
        t.online = false;
        t.offlineSince = Date.now();
        this.store.addPortalEvent(t.deviceId, 'ERROR', 'REACH', 'Tablet not reachable from portal', { reason: t.lastError, ip: t.ip });
      }
      this.store.saveTablet(t);
      return;
    }
    if (t.deviceId !== s.deviceId) t = this.store.rekey(t.deviceId, s.deviceId);
    t = this.store.tablets[s.deviceId];
    const wasOffline = !t.online;
    if (wasOffline && t.firstSeen) {
      const offFor = t.offlineSince ? Math.round((Date.now() - t.offlineSince) / 1000) : null;
      this.store.addPortalEvent(t.deviceId, 'INFO', 'REACH', 'Tablet reachable again', offFor != null ? { offlineFor: fmtDur(offFor) } : {});
    }
    Object.assign(t, {
      online: true, fails: 0, lastError: null, offlineSince: null,
      lastSeen: Date.now(), firstSeen: t.firstSeen || Date.now(),
      stationId: s.stationId, stationType: s.stationType, org: s.org,
      lastStatus: s,
      clockSkewMs: s.serverTime ? s.serverTime - Date.now() : null,
    });
    this.store.saveTablet(t);
    if (wasOffline) { this.pollLogs(t).catch(() => {}); this.pollSwaps(t).catch(() => {}); }
  }

  async pollLogs(t) {
    for (let page = 0; page < 20; page++) {
      const cursor = t.logCursor || 0;
      const seen = new Set(t.logSeen || []);
      const r = await getJson(`${base(t)}/logs?sinceMs=${cursor}&limit=${PAGE}`, 15000);
      const fresh = [];
      for (const e of r.entries || []) {
        const k = eventKey(e);
        if (e.ts < cursor || (e.ts === cursor && seen.has(k))) continue;
        fresh.push(e);
      }
      this.store.addEvents(t.deviceId, fresh);
      const entries = r.entries || [];
      if (entries.length) {
        const last = entries[entries.length - 1].ts;
        let next = last;
        // A full page of entries with the same millisecond would never move on: step past it.
        if (r.more && last === cursor && fresh.length === 0) next = cursor + 1;
        t.logCursor = next;
        t.logSeen = entries.filter((e) => e.ts === next).map(eventKey);
      }
      this.store.saveTablet(t);
      if (!r.more) break;
    }
  }

  async pollSwaps(t) {
    // Re-read a little before the cursor: a swap updated in the same millisecond is not missed (seq de-duplicates).
    const since = Math.max(0, (t.swapCursor || 0) - 60_000);
    const r = await getJson(`${base(t)}/swaps?sinceMs=${since}`, 10000);
    const list = r.swaps || [];
    this.store.upsertSwaps(t.deviceId, t.stationId, list);
    if (list.length) t.swapCursor = Math.max(t.swapCursor || 0, ...list.map((s) => s.updatedAt));
    this.store.saveTablet(t);
  }

  async mqttLog(t) { return getJson(`${base(t)}/mqtt-log?limit=300`); }

  // ---------------------------------------------------------------- network scan

  /** Probes every address of this computer's /24 networks on port 8789 and adds the tablets that answer. */
  async scanNetwork(port = 8789) {
    if (this.scan.running) return this.scan;
    const subnets = localSubnets();
    this.scan = { running: true, startedAt: Date.now(), lastRun: this.scan.lastRun, found: 0, scanned: 0, subnets, total: subnets.length * 254 };
    const targets = [];
    for (const sn of subnets) for (let i = 1; i <= 254; i++) targets.push(`${sn}.${i}`);
    const known = new Set(Object.values(this.store.tablets).map((t) => t.ip));
    let idx = 0;
    const worker = async () => {
      while (idx < targets.length) {
        const ip = targets[idx++];
        try {
          const h = await getJson(`http://${ip}:${port}/monitor/v1/health`, 1500);
          if (h && h.deviceId) {
            this.scan.found++;
            const byId = this.store.tablets[h.deviceId];
            if (byId) { if (byId.ip !== ip) { byId.ip = ip; this.store.saveTablet(byId); } } // DHCP gave it a new IP
            else if (!known.has(ip)) await this.add(ip, port);
          }
        } catch { /* nothing there */ }
        this.scan.scanned++;
      }
    };
    await Promise.all(Array.from({ length: 64 }, worker));
    this.scan.running = false;
    this.scan.lastRun = Date.now();
    return this.scan;
  }
}

function localSubnets() {
  const out = new Set();
  for (const list of Object.values(os.networkInterfaces())) {
    for (const a of list || []) {
      if (a.family !== 'IPv4' && a.family !== 4) continue;
      if (a.internal) continue;
      if (/^(10|172\.(1[6-9]|2\d|3[01])|192\.168)\./.test(a.address)) out.add(a.address.split('.').slice(0, 3).join('.'));
    }
  }
  return [...out];
}

function fmtDur(s) {
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.round(s / 60)} min`;
  return `${(s / 3600).toFixed(1)} h`;
}

module.exports = { Poller, localSubnets };
