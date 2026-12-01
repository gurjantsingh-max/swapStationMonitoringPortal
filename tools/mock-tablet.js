'use strict';
/**
 * Fake tablet for testing the portal without hardware. Serves the same monitor API as the real app
 * (port 8789 by default) with 3 days of generated history and new events every few seconds.
 *
 *   node tools/mock-tablet.js                         -> station "demoStation_01" on :8789
 *   node tools/mock-tablet.js 8790 demoStation_02     -> a second one
 * Then add 127.0.0.1:8789 on the portal's Tablets page (or start the portal with TABLETS=127.0.0.1).
 */
const http = require('http');

const PORT = Number(process.argv[2] || 8789);
const STATION = process.argv[3] || 'demoStation_01';
const DEVICE = `mock-${STATION}`;
const logs = [];
const swaps = new Map();
const started = Date.now();
let screen = { current: 'HOME', sinceMillis: Date.now() };
let mqtt = { state: 'CONNECTED' };
let hbCount = 0; let camOk = true;

function iso(ts) { const d = new Date(ts); const off = 330; const l = new Date(ts + off * 60e3); return l.toISOString().replace('Z', '+05:30'); }
function log(ts, level, category, message, fields = {}, source = 'station') {
  logs.push({ time: iso(ts), level, category, message, fields: { ...(source === 'station' ? { screen: screen.current } : {}), ...fields }, ts, source });
}
function rnd(a) { return a[Math.floor(Math.random() * a.length)]; }

const STEPS = ['STARTED', 'USER_VERIFIED', 'EMPTY_SLOT_OPENED', 'OLD_BATTERY_INSERTED', 'CHARGED_SLOT_OPENED', 'NEW_BATTERY_TAKEN'];

function simulate(ts) {
  const r = Math.random();
  if (r < 0.25) { // a swap
    const id = `${Math.random().toString(16).slice(2, 10)}-${Date.now().toString(16)}`;
    screen = { current: 'FACE_RECOGNITION', sinceMillis: ts }; log(ts, 'INFO', 'KIOSK', 'Screen opened', { screen: 'FACE_RECOGNITION', from: 'HOME' });
    const pass = Math.random() < 0.8;
    log(ts + 4000, 'INFO', 'CAMERA', 'Face recognition attempt', { result: pass ? 'PASS' : 'FAIL', reason: pass ? 'null' : rnd(['NO_MATCH', 'NO_FACE', 'FACE_TOO_SMALL', 'FACE_NOT_FRONTAL']) });
    screen = { current: 'HOME', sinceMillis: ts + 6000 }; log(ts + 6000, 'INFO', 'KIOSK', 'Screen opened', { screen: 'HOME', from: 'FACE_RECOGNITION' });
    if (!pass) return;
    const fail = Math.random() < 0.12; const cancel = !fail && Math.random() < 0.08;
    const stopAt = fail || cancel ? 2 + Math.floor(Math.random() * 3) : STEPS.length;
    let seq = 0; let t = ts + 7000;
    const base = { swapId: id, stationId: STATION, startedAt: t, data: { source: 'test' } };
    for (let i = 0; i < stopAt; i++, t += 15000) { seq++; swaps.set(id, { ...base, status: 'ACTIVE', step: STEPS[i], seq, updatedAt: t }); log(t, 'INFO', 'SWAP', `Swap ${id.slice(0, 8)}: ACTIVE step=${STEPS[i]} seq=${seq}`); }
    seq++;
    if (fail) { const s = { ...swaps.get(id), status: 'FAILED', seq, updatedAt: t, error: rnd(['Slot 3 door did not open', 'Old battery not detected in slot', 'Charged battery not removed in 60 s']) }; swaps.set(id, s); log(t, 'INFO', 'SWAP', `Swap ${id.slice(0, 8)}: FAILED step=${s.step} seq=${seq}`); }
    else if (cancel) { const s = { ...swaps.get(id), status: 'CANCELLED', seq, updatedAt: t, error: 'User walked away' }; swaps.set(id, s); log(t, 'INFO', 'SWAP', `Swap ${id.slice(0, 8)}: CANCELLED step=${s.step} seq=${seq}`); }
    else { swaps.set(id, { ...swaps.get(id), status: 'COMPLETED', step: 'COMPLETED', seq, updatedAt: t }); log(t, 'INFO', 'SWAP', `Swap ${id.slice(0, 8)}: COMPLETED step=COMPLETED seq=${seq}`); }
  } else if (r < 0.33) {
    log(ts, 'WARN', 'MQTT', 'Network lost');
    log(ts + 1000, 'WARN', 'MQTT', 'Live server connection lost, reconnecting', { reason: rnd(['Connection reset by peer', 'connect timed out', 'Unable to resolve host "hw1.buzzenergy.in"']) });
    mqtt = { state: 'RECONNECTING', attempt: 1, reason: 'connect timed out' };
    log(ts + 40000, 'INFO', 'MQTT', 'Network available');
    log(ts + 45000, 'INFO', 'MQTT', 'Live server connected', { pending: '3' });
    if (ts + 45000 < Date.now()) mqtt = { state: 'CONNECTED' };
  } else if (r < 0.40) {
    screen = { current: 'URT_READER', sinceMillis: ts }; log(ts, 'INFO', 'KIOSK', 'Screen opened', { screen: 'URT_READER', from: 'HOME' });
    log(ts + 1000, 'INFO', 'URT', 'URT Reader: Read Data clicked');
    if (Math.random() < 0.5) log(ts + 3000, 'INFO', 'URT', 'URT Reader: EM4M read', { values: '24' });
    else log(ts + 3000, 'WARN', 'URT', `URT Reader: ${rnd(['Timeout waiting for EM4M response.', 'EM4M device is not connected.'])}`, { detail: rnd(['No reply in 1000 ms', 'URT (FTDI USB-UART) not found on USB']) });
    screen = { current: 'HOME', sinceMillis: ts + 8000 }; log(ts + 8000, 'INFO', 'KIOSK', 'Screen opened', { screen: 'HOME', from: 'URT_READER' });
  } else if (r < 0.45) {
    log(ts, 'WARN', 'RTSP', 'Camera connection lost', { cameraId: 'ipcam-1', error: 'Read timed out' }, 'recorder');
    log(ts + 20000, 'INFO', 'CAMERA', 'Camera connected', { cameraId: 'ipcam-1' }, 'recorder');
  } else if (r < 0.47) {
    log(ts, 'WARN', 'USB', 'USB face camera disconnected', {}, 'face-capture');
  } else if (r < 0.48) {
    log(ts, 'INFO', 'SERVICE', 'Process started', { version: '0.1.0' });
  }
}

// 3 days of history
for (let ts = Date.now() - 3 * 86400e3; ts < Date.now() - 120e3; ts += 4 * 60e3 + Math.random() * 10 * 60e3) simulate(ts);
setInterval(() => { simulate(Date.now()); if (Math.random() < 0.15) camOk = !camOk; }, 8000);
setInterval(() => { if (mqtt.state === 'CONNECTED') hbCount++; }, 20000);
logs.sort((a, b) => a.ts - b.ts);

function status() {
  const active = [...swaps.values()].find((s) => s.status === 'ACTIVE') || null;
  return {
    deviceId: DEVICE, stationId: STATION, stationType: 'testingStation', org: 'ITPL', apiVersion: 1, serverTime: Date.now(),
    device: { deviceId: DEVICE, manufacturer: 'Xiaomi', brand: 'Redmi', model: 'Redmi Pad SE', androidVersion: '14', sdk: 34, appVersion: '0.1.0', appVersionCode: 1,
      timeZone: 'Asia/Kolkata', uptimeMs: Date.now() - started + 86400e3, processStartedAt: started, screenOn: true, ipAddresses: [`127.0.0.1 (wlan0)`],
      network: { connected: true, transport: 'WIFI', internet: mqtt.state === 'CONNECTED', signalDbm: -58 }, battery: { percent: 87, charging: true, temperatureC: 34.5 },
      storage: { freeBytes: 21e9, totalBytes: 64e9 }, memory: { availBytes: 1.6e9, totalBytes: 4e9, low: false } },
    station: { slotCount: 9, brokerUrl: 'ssl://hw1.buzzenergy.in:11883', clientId: 'android-abc123-hw1', topicBase: `ITPL/testingStation/500.0.0/${STATION}`, faceThreshold: 0.6, fullScreen: true },
    screen, liveServer: { ...mqtt, userStopped: false, autoConnect: true, autoReconnect: true, recentErrors: [] },
    heartbeat: { running: mqtt.state === 'CONNECTED', intervalSeconds: 20, sentCount: hbCount, lastSentAt: Date.now() - 5000, lastError: null },
    outbox: { pending: mqtt.state === 'CONNECTED' ? 0 : 4, sentTotal: 120, lastSentAt: Date.now() - 5000, lastError: null },
    activeSwap: active, doors: { slots: { 3: 'CLOSED' }, lastRejected: null, recent: [] },
    recorder: { apiVersion: 2, appVersion: '0.1.0', serverId: 'x', serverTime: Date.now(),
      service: { running: true, healthy: camOk, problems: camOk ? [] : ['IP camera RECONNECTING: Read timed out'] },
      camera: { status: camOk ? 'CONNECTED' : 'RECONNECTING', detail: camOk ? 'Streaming' : 'Read timed out', sinceMillis: Date.now(), configured: true, address: '192.168.0.50', lastError: camOk ? null : 'Read timed out' },
      recording: { status: camOk ? 'RECORDING' : 'STOPPED', detail: '', sinceMillis: Date.now(), enabled: true, segmentMinutes: 5, segmentsCompleted: 830 },
      storage: { status: 'AVAILABLE', detail: '', sinceMillis: Date.now(), usedBytes: 12e9, limitBytes: 30e9 },
      cameras: [{ id: 'ipcam-1', name: 'Entrance', config: {}, status: { status: camOk ? 'CONNECTED' : 'RECONNECTING', detail: '', sinceMillis: Date.now(), configured: true, address: '192.168.0.50', lastError: camOk ? null : 'Read timed out' },
        recording: { status: camOk ? 'RECORDING' : 'STOPPED', detail: camOk ? '' : 'camera offline', sinceMillis: Date.now(), enabled: true, segmentMinutes: 5, segmentsCompleted: 830 } }] },
    faceCapture: { apiVersion: 1, appVersion: '0.1.0', serverId: 'y', serverTime: Date.now(), service: { running: true, healthy: true, problems: [] },
      camera: { status: 'CONNECTED', detail: 'USB camera 1', sinceMillis: Date.now(), selection: 'EXTERNAL_ONLY', external: true },
      storage: { status: 'AVAILABLE', detail: '', sinceMillis: Date.now(), usedBytes: 5e6, limitBytes: 2e8, captureCount: 41 }, capture: { capturing: false, lastResult: 'SAVED' } },
  };
}

http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  const since = Number(u.searchParams.get('sinceMs') || 0);
  const id = { deviceId: DEVICE, stationId: STATION, stationType: 'testingStation', org: 'ITPL', apiVersion: 1, serverTime: Date.now() };
  let body;
  if (u.pathname === '/monitor/v1/health') body = id;
  else if (u.pathname === '/monitor/v1/status') body = status();
  else if (u.pathname === '/monitor/v1/logs') {
    const limit = Number(u.searchParams.get('limit') || 500);
    logs.sort((a, b) => a.ts - b.ts);
    const all = logs.filter((e) => e.ts >= since && e.ts <= Date.now());
    body = { ...id, more: all.length > limit, entries: all.slice(0, limit) };
  } else if (u.pathname === '/monitor/v1/swaps') body = { ...id, swaps: [...swaps.values()].filter((s) => s.updatedAt >= since && s.updatedAt <= Date.now()) };
  else if (u.pathname === '/monitor/v1/mqtt-log') body = { ...id, entries: [{ time: Date.now(), kind: 'SYSTEM', text: 'Connected to ssl://hw1.buzzenergy.in:11883 (TLS 1.2, client cert)' }] };
  else { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
}).listen(PORT, () => console.log(`Mock tablet ${STATION} on http://127.0.0.1:${PORT}/monitor/v1/status`));
