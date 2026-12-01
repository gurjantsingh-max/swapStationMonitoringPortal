'use strict';
/**
 * Turns raw tablet data into answers: which MODULE has the problem, in which FLOW (screen), WHY, and what to do.
 *
 * Inputs come from the tablet's monitor API (port 8789):
 *  - log entries from station.log (source "station"), recorder.log ("recorder"), capture.log ("face-capture"),
 *    plus events the portal itself records (source "portal", e.g. tablet not reachable);
 *  - the live status snapshot (/monitor/v1/status);
 *  - swap sessions (/monitor/v1/swaps).
 */

const MODULES = [
  { id: 'tablet', name: 'Tablet & Wi-Fi', what: 'The tablet itself: reachable from this portal, Wi-Fi / internet, battery, storage, memory.' },
  { id: 'app', name: 'Swap Station App', what: 'The kiosk app process: restarts, screen orientation, configuration, monitor API.' },
  { id: 'live-server', name: 'Live Server (MQTT)', what: 'TLS connection to the HW1 broker, heartbeat every few seconds and the offline outbox.' },
  { id: 'swap-flow', name: 'Swap Flow', what: 'The swap journal: each swap, its steps, and whether it completed, failed or was cancelled.' },
  { id: 'face-recognition', name: 'Face Recognition', what: 'Tablet camera + on-device model that gives PASS / FAIL for a registered person.' },
  { id: 'face-capture', name: 'Face Capture (USB camera)', what: 'USB face camera that takes the still picture for a swap.' },
  { id: 'cctv', name: 'IP Camera Recorder', what: 'RTSP/ONVIF CCTV cameras recorded continuously to tablet storage.' },
  { id: 'urt-reader', name: 'EM4M Reader (URT)', what: 'Energy meter read over the FTDI USB-UART (Modbus RTU).' },
  { id: 'doors', name: 'Door Commands', what: 'Door open/close commands received from the server on the RPC topic.' },
];
const MODULE_IDS = new Set(MODULES.map((m) => m.id));

const SCREENS = {
  HOME: 'Home (kiosk)',
  FACE_RECOGNITION: 'Face Recognition',
  URT_READER: 'EM4M Reader',
  LIVE_SERVER: 'Live Server page',
  RECORDER_STATUS: 'Recorder status',
  BACKGROUND: 'App in background',
  SERVICE: 'Background service',
};

// ------------------------------------------------------------------------------------------------ reasons & hints

function mqttHint(reason) {
  const t = String(reason || '').toLowerCase();
  if (!t) return 'See the Live Server activity log on this page for the exact step that failed.';
  if (t.includes('unknownhost') || t.includes('unable to resolve') || t.includes('dns'))
    return 'DNS failed: the tablet has no internet (Wi-Fi connected but no internet, or captive portal). Check the router / SIM.';
  if (t.includes('timed out') || t.includes('timeout') || t.includes('connecttimeout'))
    return 'TCP timed out: the broker port is blocked from this network (firewall, IP not whitelisted, or VPN needed), or the internet is very slow.';
  if (t.includes('refused')) return 'The server refused the connection: wrong port or the broker is down.';
  if (t.includes('certificate_unknown') || t.includes('bad_certificate') || t.includes('unknown_ca'))
    return 'The broker rejected the tablet\'s client certificate: client.crt / client.key are not the ones the broker expects.';
  if (t.includes('certpath') || t.includes('trust anchor')) return 'The broker certificate does not chain to ca.crt: wrong CA file in the app.';
  if (t.includes('not yet valid') || t.includes('expired')) return 'Certificate date problem: check the tablet\'s date and time (automatic time on).';
  if (t.includes('handshake') || t.includes('ssl')) return 'TLS handshake failed: certificate or network interference. See the Live Server activity log.';
  if (t.includes('not authorized') || t.includes('identifier rejected') || t.includes('connack'))
    return 'The broker rejected the MQTT login (client id / authorisation).';
  if (t.includes('keep alive') || t.includes('keepalive') || t.includes('connection reset') || t.includes('broken pipe') || t.includes('closed'))
    return 'The link dropped after it was up: Wi-Fi signal weak / router dropped the tablet, or the broker closed it. Messages wait in the outbox.';
  if (t.includes('certificate error')) return 'The certificate files in the app could not be loaded (assets/hw1). Rebuild the app with valid certificates.';
  if (t.includes('by user')) return 'Someone tapped Disconnect on the Live Server page. Tap Connect there to resume.';
  return 'See the Live Server activity log on this page for the exact step that failed.';
}

const FACE_FAIL = {
  NO_FACE: ['No face found in the picture', 'The person was not in front of the camera, or the light is too dark / backlit.'],
  MULTIPLE_FACES: ['More than one face in the picture', 'Only one person should stand in front of the tablet.'],
  FACE_TOO_SMALL: ['Face too far from the camera', 'The person must come closer to the tablet.'],
  FACE_NOT_FRONTAL: ['Face turned away', 'The person must look straight at the tablet.'],
  NOTHING_REGISTERED: ['Nobody is registered on this tablet', 'Register people on the Face Recognition screen (PIN) - every attempt fails until then.'],
  NO_MATCH: ['Face not recognised', 'Not a registered person, or the match threshold is too strict / registration photos were poor. Re-register in good light.'],
  ERROR: ['Camera capture failed', 'The tablet camera could not take a picture (camera busy, permission removed, or the camera crashed). Reopen the screen.'],
};

function urtReason(message, detail) {
  const m = `${message} ${detail || ''}`.toLowerCase();
  if (m.includes('usb host is not available')) return ['Tablet has no USB host (OTG) support', 'This tablet cannot talk to USB devices. Use a tablet with USB OTG.'];
  if (m.includes('not found on usb')) return ['URT USB-UART cable not detected', 'The FTDI USB-UART is unplugged, the OTG adapter is loose, or the cable is faulty.'];
  if (m.includes('permission')) return ['USB permission not granted', 'Android asked to allow the URT and it was denied. Replug the cable and tap Allow (tick "always").'];
  if (m.includes('failed to send')) return ['Could not send the command to the meter', 'Writing to the USB-UART failed: loose cable or the adapter reset.'];
  if (m.includes('timeout')) return ['EM4M meter did not answer', 'Meter powered off, RS-485 A/B wires swapped or loose, or wrong Modbus address / baud rate.'];
  if (m.includes('invalid')) return ['Invalid answer from the meter', 'Noise on the RS-485 line (CRC error), or another device answered. Check wiring and termination.'];
  if (m.includes('unable to read')) return ['Meter data could not be decoded', 'The meter answered but the register data was not what the app expects (different meter model / firmware).'];
  if (m.includes('not connected')) return ['EM4M device not connected', 'Check the URT cable and the OTG adapter.'];
  return [message.replace(/^URT Reader:\s*/, ''), detail || 'See the log details.'];
}

function fieldText(f) {
  if (!f) return '';
  return f.error || f.reason || f.detail || f.problem || '';
}

// ------------------------------------------------------------------------------------------------ classify one entry

/**
 * @returns {{module, flow, severity:'info'|'warn'|'error', issue:boolean, title, reason, hint, tag?}}
 *   tag marks events the stats use: 'mqtt-connected' | 'mqtt-lost' | 'mqtt-disconnected' | 'net-lost' | 'net-up'
 *   | 'restart' | 'screen' | 'reach-lost' | 'reach-up' | 'face-pass' | 'face-fail' | 'urt-ok' | 'urt-fail'
 */
function classify(e) {
  const f = e.fields || {};
  const msg = e.message || '';
  const lvl = e.level === 'ERROR' ? 'error' : e.level === 'WARN' ? 'warn' : 'info';
  const base = { severity: lvl, issue: lvl !== 'info', title: msg, reason: fieldText(f), hint: '' };
  let r;

  if (e.source === 'portal') {
    if (e.category === 'REACH' && msg.startsWith('Tablet not reachable'))
      r = { module: 'tablet', severity: 'error', issue: true, title: 'Tablet not reachable from the portal', reason: f.reason || '',
        hint: 'Tablet is off, left the Wi-Fi, the app was killed, or the router isolates Wi-Fi clients (AP isolation).', tag: 'reach-lost' };
    else if (e.category === 'REACH') r = { module: 'tablet', severity: 'info', issue: false, title: 'Tablet reachable again', reason: f.offlineFor ? `offline for ${f.offlineFor}` : '', hint: '', tag: 'reach-up' };
    else r = { module: 'tablet', ...base };
  } else if (e.source === 'recorder') {
    r = { module: 'cctv', ...base, reason: base.reason || (f.cameraId ? `camera ${f.cameraId}` : ''),
      hint: base.issue ? recorderHint(e.category, msg) : '' };
  } else if (e.source === 'face-capture') {
    r = { module: 'face-capture', ...base, hint: base.issue ? faceCaptureHint(e.category, msg) : '' };
  } else {
    r = classifyStation(e, f, msg, lvl, base);
  }
  r.flow = (e.source === 'station' && f.screen) || defaultFlow(r.module);
  r.flowName = SCREENS[r.flow] || r.flow;
  return r;
}

function classifyStation(e, f, msg, lvl, base) {
  switch (e.category) {
    case 'MQTT':
      if (msg === 'Live server connected') return { module: 'live-server', severity: 'info', issue: false, title: 'Connected to live server', reason: f.pending && f.pending !== '0' ? `${f.pending} queued message(s) to send` : '', hint: '', tag: 'mqtt-connected' };
      if (msg.startsWith('Live server connection lost'))
        return { module: 'live-server', severity: 'warn', issue: true, title: 'Live server connection lost', reason: f.reason || '', hint: mqttHint(f.reason), tag: 'mqtt-lost' };
      if (msg.startsWith('Live server disconnected')) {
        const manual = /by user/i.test(f.reason || '');
        return { module: 'live-server', severity: manual ? 'info' : 'warn', issue: !manual, title: manual ? 'Disconnected by user' : 'Live server disconnected', reason: f.reason || '', hint: mqttHint(f.reason), tag: 'mqtt-disconnected' };
      }
      if (msg === 'Network lost') return { module: 'tablet', severity: 'warn', issue: true, title: 'Tablet lost its network', reason: 'Android reported the Wi-Fi / mobile network went away', hint: 'Weak Wi-Fi signal, router restart, or the tablet roamed. Data is queued locally until it is back.', tag: 'net-lost' };
      if (msg === 'Network available') return { module: 'tablet', severity: 'info', issue: false, title: 'Tablet network available', reason: '', hint: '', tag: 'net-up' };
      if (msg.startsWith('Outbox: gave up')) return { module: 'live-server', severity: 'error', issue: true, title: 'Message dropped after 20 failed sends', reason: msg, hint: 'The broker kept refusing this message (too big or topic not allowed). The server never received it.' };
      if (msg.startsWith('Outbox full')) return { module: 'live-server', severity: 'error', issue: true, title: 'Offline outbox full, old messages dropped', reason: msg, hint: 'The tablet was offline for a long time. Swap snapshots are kept, other messages were dropped.' };
      return { module: 'live-server', ...base };
    case 'SWAP': {
      if (/restored at step/.test(msg)) return { module: 'swap-flow', severity: 'warn', issue: true, title: 'Swap resumed after app restart', reason: `at step ${(msg.match(/at step (\S+)/) || [])[1] || '?'}`, hint: 'The app stopped (crash, power cut or reboot) in the middle of a swap and continued from the saved step.' };
      const m = msg.match(/: (FAILED|CANCELLED) step=(\S+)/);
      if (m) return { module: 'swap-flow', severity: m[1] === 'FAILED' ? 'error' : 'warn', issue: true, title: `Swap ${m[1].toLowerCase()} at step ${m[2]}`, reason: '', hint: 'Open the Swaps tab for the error text of each swap.' };
      return { module: 'swap-flow', ...base };
    }
    case 'CAMERA':
      if (msg === 'Face recognition attempt') {
        if (f.result === 'PASS') return { module: 'face-recognition', severity: 'info', issue: false, title: 'Face recognised (PASS)', reason: '', hint: '', tag: 'face-pass' };
        const [title, hint] = FACE_FAIL[f.reason] || ['Face recognition failed', 'See the reason code.'];
        return { module: 'face-recognition', severity: f.reason === 'ERROR' || f.reason === 'NOTHING_REGISTERED' ? 'error' : 'warn', issue: true, title: `Face FAIL: ${title}`, reason: f.reason || '', hint, tag: 'face-fail' };
      }
      if (msg === 'Face registration sample') return f.saved === 'true'
        ? { module: 'face-recognition', severity: 'info', issue: false, title: 'Face registration picture saved', reason: '', hint: '' }
        : { module: 'face-recognition', severity: 'warn', issue: true, title: 'Face registration picture rejected', reason: 'No usable face in the picture', hint: 'Register in good light, one person, looking straight at the tablet.' };
      if (msg.startsWith('Face Capturing status unavailable')) return { module: 'face-capture', severity: 'error', issue: true, title: 'Face capture module not responding', reason: f.reason || '', hint: 'The face-capture service inside the app failed to start or crashed. Restart the app.' };
      if (msg.startsWith('Face Capturing status available')) return { module: 'face-capture', severity: 'info', issue: false, title: msg, reason: '', hint: '' };
      if (msg.startsWith('IPC Camera Recording status unavailable')) return { module: 'cctv', severity: 'error', issue: true, title: 'Camera recorder not responding', reason: f.reason || '', hint: 'The recorder service failed to start or crashed. Open the app (Live Cameras) to restart it.' };
      if (msg.startsWith('IPC Camera Recording status available')) return { module: 'cctv', severity: 'info', issue: false, title: msg, reason: '', hint: '' };
      if (msg.startsWith('Recording service start refused')) return { module: 'cctv', severity: 'error', issue: true, title: 'Android refused to start the recording service', reason: f.reason || '', hint: 'Background start blocked: allow Autostart (Xiaomi/HyperOS) and disable battery optimisation for Swap Station.' };
      return { module: 'app', ...base };
    case 'URT':
      if (msg === 'URT Reader: Read Data clicked') return { module: 'urt-reader', severity: 'info', issue: false, title: 'EM4M read requested', reason: '', hint: '' };
      if (msg === 'URT Reader: EM4M read') return { module: 'urt-reader', severity: 'info', issue: false, title: 'EM4M read OK', reason: f.values ? `${f.values} values` : '', hint: '', tag: 'urt-ok' };
      if (lvl !== 'info') {
        const [title, hint] = urtReason(msg, f.detail);
        return { module: 'urt-reader', severity: lvl, issue: true, title: `EM4M: ${title}`, reason: f.detail || msg, hint, tag: 'urt-fail' };
      }
      return { module: 'urt-reader', ...base };
    case 'KIOSK':
      if (msg === 'Screen opened') return { module: 'app', severity: 'info', issue: false, title: `Screen: ${SCREENS[f.screen] || f.screen}`, reason: f.from ? `from ${SCREENS[f.from] || f.from}` : '', hint: '', tag: 'screen' };
      if (msg.startsWith('Tablet is in portrait')) return { module: 'app', severity: 'warn', issue: true, title: 'Cannot lock landscape', reason: 'Modify-system-settings permission missing', hint: 'Run: adb shell appops set com.intellicar.swapstation WRITE_SETTINGS allow' };
      return { module: 'app', ...base };
    case 'SERVICE':
      if (msg === 'Process started') return { module: 'app', severity: 'info', issue: false, title: 'App started', reason: f.version ? `version ${f.version}` : '', hint: 'A start not caused by a reboot or update usually means the app crashed or Android killed it.', tag: 'restart' };
      if (msg.startsWith('Monitor API')) return { module: 'app', ...base, hint: base.issue ? 'Port 8789 is busy (old app build running?). It retries every 30 s.' : '' };
      return { module: 'app', ...base };
    case 'CONFIG':
      return { module: 'app', ...base, hint: base.issue ? 'station-config.json was damaged; defaults are used (face threshold 0.60, PIN 1234).' : '' };
    default:
      return { module: 'app', ...base };
  }
}

function recorderHint(category, msg) {
  const m = msg.toLowerCase();
  if (category === 'STORAGE' || m.includes('storage') || m.includes('space')) return 'Recording storage problem: SD card removed / full, or clips deleted from outside.';
  if (category === 'RTSP' || category === 'CAMERA' || category === 'NETWORK') return 'Camera unreachable or rejected the stream: camera powered off, LAN cable, wrong IP / password, or tablet on a different network than the camera.';
  if (category === 'BOOT') return 'Recording did not start after reboot: allow Autostart (Xiaomi) for Swap Station.';
  return '';
}

function faceCaptureHint(category, msg) {
  if (category === 'USB') return 'USB face camera unplugged, OTG adapter loose, or USB permission not granted.';
  if (category === 'STORAGE') return 'Storage for face pictures is full or the SD card was removed.';
  if (category === 'FACE') return 'Taking the picture failed: camera busy or disconnected during capture.';
  return '';
}

function defaultFlow(module) {
  return { 'face-recognition': 'FACE_RECOGNITION', 'urt-reader': 'URT_READER' }[module] || 'SERVICE';
}

// ------------------------------------------------------------------------------------------------ live status → module health

function ago(ms) {
  if (ms == null) return '';
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.round(s / 60)} min`;
  if (s < 86400) return `${(s / 3600).toFixed(1)} h`;
  return `${(s / 86400).toFixed(1)} days`;
}

/**
 * Health of every module right now, with the reason when it is not OK.
 * @param tablet portal record { online, lastSeen, offlineSince, lastStatus }
 */
function moduleHealth(tablet, now = Date.now()) {
  const s = tablet.lastStatus;
  const out = {};
  const set = (id, state, problems = [], facts = []) => { out[id] = { state, problems, facts }; };
  const P = (title, reason, hint, severity = 'error') => ({ title, reason, hint, severity });

  // Tablet
  const tp = []; const tf = [];
  if (!tablet.online) tp.push(P('Tablet not reachable from the portal', tablet.offlineSince ? `for ${ago(now - tablet.offlineSince)}` : 'never reached',
    'Tablet off / out of Wi-Fi / app killed, or the router blocks Wi-Fi clients from talking to each other.'));
  if (s) {
    const d = s.device || {};
    if (d.network && d.network.connected === false) tp.push(P('Tablet has no network', '', 'Wi-Fi disconnected on the tablet.'));
    else if (d.network && d.network.internet === false) tp.push(P('Wi-Fi has no internet', `on ${d.network.transport}`, 'The router has no internet or needs a login page. The live server cannot connect.', 'warn'));
    if (d.battery && d.battery.percent != null && d.battery.percent < 20 && !d.battery.charging) tp.push(P('Battery low and not charging', `${d.battery.percent}%`, 'Check the tablet charger / power supply.', 'warn'));
    if (d.battery && d.battery.temperatureC > 45) tp.push(P('Tablet is hot', `${d.battery.temperatureC} °C`, 'Check ventilation / direct sun.', 'warn'));
    if (d.storage && d.storage.freeBytes != null && d.storage.freeBytes < 1e9) tp.push(P('Tablet storage almost full', `${(d.storage.freeBytes / 1e9).toFixed(2)} GB free`, 'Recordings may stop; free space.', 'warn'));
    if (d.memory && d.memory.low) tp.push(P('Tablet low on memory', '', 'Android may kill the app.', 'warn'));
    if (d.network) tf.push(`${d.network.transport || 'network'}${d.network.signalDbm != null ? ` ${d.network.signalDbm} dBm` : ''}${d.network.internet ? ', internet OK' : ''}`);
    if (d.battery && d.battery.percent != null) tf.push(`battery ${d.battery.percent}%${d.battery.charging ? ' (charging)' : ''}`);
  }
  set('tablet', worst(tp), tp, tf);
  if (!s) {
    for (const m of MODULES) if (m.id !== 'tablet') set(m.id, 'unknown', [], ['no data yet']);
    return out;
  }
  const stale = !tablet.online; // the rest is the last known state

  // App
  const ap = []; const af = [];
  if (s.screen) af.push(`screen: ${SCREENS[s.screen.current] || s.screen.current} for ${ago(now - s.screen.sinceMillis)}`);
  if (s.device && s.device.processStartedAt) af.push(`app running for ${ago(now - s.device.processStartedAt)}`);
  if (s.screen && ['FACE_RECOGNITION', 'URT_READER', 'LIVE_SERVER'].includes(s.screen.current) && now - s.screen.sinceMillis > 15 * 60e3)
    ap.push(P(`${SCREENS[s.screen.current]} screen left open`, `for ${ago(now - s.screen.sinceMillis)}`, 'A technician screen is open on a public kiosk; go back to Home.', 'warn'));
  if (s.screen && s.screen.current === 'BACKGROUND' && now - s.screen.sinceMillis > 5 * 60e3)
    ap.push(P('Kiosk screen not visible', `for ${ago(now - s.screen.sinceMillis)}`, 'Another app is on top or the tablet screen is off. Users cannot start a swap.', 'warn'));
  set('app', worst(ap), ap, af);

  // Live server
  const lp = []; const lf = [];
  const ls = s.liveServer || {};
  if (ls.state !== 'CONNECTED') {
    const reason = ls.reason || (ls.recentErrors && ls.recentErrors[0] && ls.recentErrors[0].text) || '';
    lp.push(P(`Live server ${String(ls.state || 'unknown').toLowerCase()}${ls.attempt ? ` (attempt #${ls.attempt})` : ''}`, reason,
      ls.userStopped ? mqttHint('by user') : mqttHint(reason)));
  }
  const hb = s.heartbeat || {};
  if (ls.state === 'CONNECTED' && hb.lastError) lp.push(P('Heartbeat publish failing', hb.lastError, 'Connected but the broker does not acknowledge: network very slow or broker overloaded.', 'warn'));
  if (ls.state === 'CONNECTED' && hb.lastSentAt && now - hb.lastSentAt > Math.max(60e3, hb.intervalSeconds * 3e3))
    lp.push(P('Heartbeat late', `last one ${ago(now - hb.lastSentAt)} ago`, 'The heartbeat loop stalled; the connection may be half-open.', 'warn'));
  const ob = s.outbox || {};
  if (ob.pending > 0) lp.push(P(`${ob.pending} message(s) waiting in the offline outbox`, ob.lastError || '', ls.state === 'CONNECTED' ? 'Sending now; if the number does not go down the broker is refusing them.' : 'Will be sent when the connection is back.', ob.pending > 50 ? 'error' : 'warn'));
  lf.push(`heartbeats sent: ${hb.sentCount ?? 0}${hb.lastSentAt ? `, last ${ago(now - hb.lastSentAt)} ago` : ''}`);
  lf.push(`outbox sent: ${ob.sentTotal ?? 0}`);
  set('live-server', worst(lp), lp, lf);

  // Swap flow
  const sp = []; const sf = [];
  const sw = s.activeSwap;
  if (sw) {
    sf.push(`swap ${sw.swapId.slice(0, 8)} at step ${sw.step}`);
    if (now - sw.updatedAt > 10 * 60e3) sp.push(P(`Swap stuck at step ${sw.step}`, `no progress for ${ago(now - sw.updatedAt)}`, 'The user may have walked away or hardware did not respond. Check the slot doors.', 'error'));
  } else sf.push('no swap in progress');
  set('swap-flow', worst(sp), sp, sf);

  // Face recognition: health is from history only (it has no service)
  set('face-recognition', 'ok', [], [`threshold ${s.station?.faceThreshold ?? '-'}`]);

  // Face capture
  const fp = []; const ff = [];
  const fc = s.faceCapture || {};
  if (fc.error) fp.push(P('Face capture status could not be read', fc.error, 'The module failed to initialise. Restart the app.'));
  else {
    if (fc.camera && fc.camera.status !== 'CONNECTED') fp.push(P(`USB face camera ${fc.camera.status}`, fc.camera.detail || '',
      fc.camera.status === 'PERMISSION_REQUIRED' ? 'Open the app and tap Allow on the USB/camera permission dialog.' : 'USB face camera unplugged or OTG adapter loose.'));
    if (fc.storage && ['FULL', 'ERROR'].includes(fc.storage.status)) fp.push(P(`Face storage ${fc.storage.status}`, fc.storage.detail || '', 'Free space or check the SD card.'));
    if (fc.capture && fc.capture.lastResult === 'FAILED') fp.push(P('Last face capture failed', fc.capture.lastError || '', 'Camera busy or disconnected during capture.', 'warn'));
    if (fc.service && fc.service.healthy === false) for (const p of fc.service.problems || []) if (!fp.some((x) => p.includes(x.title))) fp.push(P(p, '', '', 'warn'));
    if (fc.storage) ff.push(`${fc.storage.captureCount ?? 0} pictures stored`);
  }
  set('face-capture', worst(fp), fp, ff);

  // CCTV recorder
  const cp = []; const cf = [];
  const rc = s.recorder || {};
  if (rc.error) cp.push(P('Recorder status could not be read', rc.error, 'The recording module failed to initialise. Restart the app.'));
  else {
    const cams = rc.cameras && rc.cameras.length ? rc.cameras : rc.camera ? [{ name: 'Camera', status: rc.camera, recording: rc.recording }] : [];
    if (!cams.length || (rc.camera && rc.camera.configured === false && !(rc.cameras || []).length)) cp.push(P('No CCTV camera configured', '', 'Add the camera from the Kiosk Technician app.', 'warn'));
    for (const c of cams) {
      const st = c.status || {};
      if (st.configured === false) continue;
      if (st.status && st.status !== 'CONNECTED') cp.push(P(`${c.name || c.id}: camera ${st.status}`, st.lastError || st.detail || '', recorderHint('CAMERA', '')));
      const rec = c.recording || {};
      if (rec.enabled && rec.status && rec.status !== 'RECORDING') cp.push(P(`${c.name || c.id}: recording ${rec.status}`, rec.detail || '', 'Recording is enabled but not running.'));
      cf.push(`${c.name || c.id}: ${st.status || '?'}${rec.status ? ` / ${rec.status}` : ''}`);
    }
    if (rc.storage && ['FULL', 'ERROR'].includes(rc.storage.status)) cp.push(P(`Recording storage ${rc.storage.status}`, rc.storage.detail || '', recorderHint('STORAGE', '')));
    if (rc.service && rc.service.running === false) cp.push(P('Recording service not running', rc.service.apiError || '', 'Allow Autostart / disable battery optimisation, then open the app.'));
  }
  set('cctv', worst(cp), cp, cf);

  // URT reader: on-demand only; health comes from the last reads (filled by the caller)
  set('urt-reader', 'ok', [], []);

  // Doors
  const dp = []; const df = [];
  const doors = s.doors || {};
  if (doors.lastRejected) dp.push(P('Invalid command received from server', doors.lastRejected, 'The server sent an RPC the tablet could not read (wrong JSON / slotId / state). Check with the server team.', 'warn'));
  const open = Object.entries(doors.slots || {}).filter(([, v]) => v === 'OPEN').map(([k]) => k);
  df.push(open.length ? `last commanded OPEN: slot ${open.join(', ')}` : 'no door open');
  set('doors', worst(dp), dp, df);

  if (stale) for (const id of Object.keys(out)) if (id !== 'tablet') { out[id].stale = true; if (out[id].state === 'ok') out[id].state = 'unknown'; }
  return out;
}

function worst(problems) {
  if (problems.some((p) => p.severity === 'error')) return 'error';
  if (problems.length) return 'warn';
  return 'ok';
}

module.exports = { MODULES, MODULE_IDS, SCREENS, classify, moduleHealth, mqttHint, ago };
