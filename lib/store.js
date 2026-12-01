'use strict';
/**
 * Portal storage, plain files under data/ (no database to install):
 *   data/tablets.json            known tablets, their last status and sync cursors
 *   data/events/<deviceId>.jsonl every log entry ever pulled from that tablet (+ portal events), append-only
 *   data/swaps.json              latest snapshot of every swap, by swapId
 * Everything is also held in memory for fast queries.
 */
const fs = require('fs');
const path = require('path');
const { classify } = require('./analyze');

const MAX_EVENTS_IN_MEMORY = 200_000; // per tablet; older ones stay on disk

class Store {
  constructor(dir) {
    this.dir = dir;
    fs.mkdirSync(path.join(dir, 'events'), { recursive: true });
    this.tablets = readJson(path.join(dir, 'tablets.json'), {});
    this.swaps = readJson(path.join(dir, 'swaps.json'), {});
    this.events = {}; // deviceId -> [entry with .c = classification]
    for (const id of Object.keys(this.tablets)) this.loadEvents(id);
    this.dirty = { tablets: false, swaps: false };
    setInterval(() => this.flush(), 2000).unref();
  }

  // ---------------------------------------------------------------- tablets

  saveTablet(t) { this.tablets[t.deviceId] = t; this.dirty.tablets = true; }

  removeTablet(id) {
    delete this.tablets[id];
    delete this.events[id];
    this.dirty.tablets = true;
  }

  /** A tablet added by IP gets its real id on first contact; move its record. */
  rekey(oldId, newId) {
    if (oldId === newId) return;
    const t = this.tablets[oldId];
    if (!t) return this.tablets[newId];
    delete this.tablets[oldId];
    const existing = this.tablets[newId];
    this.tablets[newId] = existing ? { ...existing, ip: t.ip, port: t.port } : { ...t, deviceId: newId };
    if (!this.events[newId]) this.loadEvents(newId);
    this.dirty.tablets = true;
    return this.tablets[newId];
  }

  // ---------------------------------------------------------------- events

  loadEvents(id) {
    const file = this.eventsFile(id);
    const list = [];
    if (fs.existsSync(file)) {
      for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
        if (!line) continue;
        try { const e = JSON.parse(line); e.c = classify(e); list.push(e); } catch { /* skip a torn line */ }
      }
    }
    list.sort((a, b) => a.ts - b.ts);
    this.events[id] = list.slice(-MAX_EVENTS_IN_MEMORY);
  }

  eventsFile(id) { return path.join(this.dir, 'events', `${id.replace(/[^\w.-]/g, '_')}.jsonl`); }

  /** Appends new entries (already de-duplicated by the caller). */
  addEvents(id, entries) {
    if (!entries.length) return;
    const list = this.events[id] || (this.events[id] = []);
    const lines = [];
    for (const e of entries) {
      const clean = { ts: e.ts, time: e.time, source: e.source, level: e.level, category: e.category, message: e.message, fields: e.fields || {} };
      lines.push(JSON.stringify(clean));
      clean.c = classify(clean);
      list.push(clean);
    }
    // Usually already in order; keep it sorted when a page arrives out of order.
    if (list.length > entries.length && list[list.length - entries.length - 1].ts > entries[0].ts) list.sort((a, b) => a.ts - b.ts);
    if (list.length > MAX_EVENTS_IN_MEMORY) list.splice(0, list.length - MAX_EVENTS_IN_MEMORY);
    fs.appendFileSync(this.eventsFile(id), lines.join('\n') + '\n');
  }

  /** An event the portal itself observed (e.g. the tablet stopped answering). */
  addPortalEvent(id, level, category, message, fields = {}) {
    const ts = Date.now();
    this.addEvents(id, [{ ts, time: new Date(ts).toISOString(), source: 'portal', level, category, message, fields }]);
  }

  // ---------------------------------------------------------------- swaps

  /** Keeps the snapshot with the highest seq per swap. @return number of new/changed swaps */
  upsertSwaps(deviceId, stationId, swaps) {
    let changed = 0;
    for (const s of swaps) {
      const cur = this.swaps[s.swapId];
      if (cur && cur.seq >= s.seq) continue;
      this.swaps[s.swapId] = { ...s, deviceId, stationId: s.stationId || stationId };
      changed++;
    }
    if (changed) this.dirty.swaps = true;
    return changed;
  }

  flush() {
    if (this.dirty.tablets) { writeJson(path.join(this.dir, 'tablets.json'), this.tablets); this.dirty.tablets = false; }
    if (this.dirty.swaps) { writeJson(path.join(this.dir, 'swaps.json'), this.swaps); this.dirty.swaps = false; }
  }
}

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}

function writeJson(file, value) {
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(value, null, 1));
  fs.renameSync(tmp, file);
}

module.exports = { Store };
