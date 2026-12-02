# Swap Station Monitor (LAN portal)

A web portal that shows what is happening on every Swap Station tablet on the same Wi-Fi:

- **Overview:** every station with its tablet, IP, current screen, live-server state, swaps today, and any module with a problem.
- **Health:** all 9 modules of the tablet app, each with its state, the **reason** and **what to check**.
- **Issues:** what went wrong, grouped by module and reason, with the **flow (screen)** it happened in, a count and first/last time.
- **Swaps:** completed / failed / cancelled today and per day, plus a full history with the failing step and error.
- **Connection:** how many times the live server (MQTT) connection was lost and came back, total time not connected,
  the tablet's network drops, app restarts, a 24-hour timeline, and the tablet's own detailed MQTT log.
- **Flow & logs:** every log line from the tablet, filterable by module, flow, level and text.
- **Tablet info:** model, Android, app version, IP, Wi-Fi/internet, battery, storage, memory, station id, broker.
- **Live cameras:** a button on each station card (when the tablet is online) and at the top of the station page
  opens the tablet's live camera page in a new tab (see [Live cameras](#live-cameras)).

Nothing to install except Node.js 18+. No internet needed. The portal keeps history on its own disk, so you still
see it after the tablet rotates its logs (tablets keep about 10 MB of logs and 7 days of swaps).

## How it works

```
 Tablet (Swap Station app)                          Portal computer (this folder)              Any phone / laptop
 ┌───────────────────────────────┐   HTTP, same    ┌──────────────────────────────┐   HTTP    ┌───────────────┐
 │ Monitor API :8789 (read-only) │ ◄── Wi-Fi ───── │ server.js polls every tablet │ ◄──────── │ browser       │
 │  station.log  recorder.log    │   every 3-10 s  │ data/ keeps all history      │  :8080    │ http://<pc>:8080
 │  capture.log  swaps (SQLite)  │                 │ lib/analyze.js finds causes  │           └───────────────┘
 │  live status of every module  │                 └──────────────────────────────┘
 └───────────────────────────────┘
```

The tablet app (`../TabletUIApp`) now serves a small read-only **Monitor API on port 8789**
(`app/src/main/java/com/intellicar/swapstation/monitor/`). The portal pulls from it; tablets do not need to know
where the portal is. Later, the same data can be pushed to a central server instead.

## Run it

1. **Install the updated tablet app** (it has the monitor API):
   ```bash
   cd ../TabletUIApp && ./gradlew :app:assembleDebug   # then install app/build/outputs/apk/debug/app-debug.apk
   ```
   Open the app once. From then on the API starts with the app (also after a reboot, with the recorder service).
2. **Start the portal** on any computer on the same Wi-Fi:
   ```bash
   cd SwapStationTabletLoging
   npm start                     # or: node server.js
   ```
   It prints the address to share, e.g. `http://192.168.0.160:8080`. Anyone on the Wi-Fi can open it.
3. **Tablets are found automatically** (it scans this computer's network for port 8789 at start and every 10 minutes).
   Or add one by IP on the **Tablets** page, or at start: `TABLETS=192.168.0.21,192.168.0.22 npm start`.

Options: `PORT=9000` (portal port), `DATA_DIR=/path` (where history is kept), `NO_SCAN=1` (no automatic scan).

**Try it without a tablet:** `npm run demo` starts two simulated tablets with 3 days of history and opens the portal
on port 8080 (`tools/mock-tablet.js`, same API as the real app).

### Public link (GitHub Pages)
`public/` is also published to **https://gurjantsingh-max.github.io/swapStationMonitoringPortal/**
(`.github/workflows/pages.yml`, on every push to `main`).

- **Anyone, anywhere** opening that link sees the portal's layout with **no data** (empty overview, swaps, tablets).
- A device **on the station Wi-Fi** sees **live data**: the page calls the portal computer set in `public/config.js`
  (`http://192.168.0.160:8080`). Chrome / Edge ask once to *"access devices on your local network"*: choose Allow.
  Firefox and Safari block this, so there the page shows an **Open live portal** button (goes to the portal directly).
- The portal computer must be running `npm start`. Its IP should not change: reserve it in the router, or edit
  `config.js` and push (a visitor can also use **Portal address** in the banner, or `?portal=http://<ip>:8080`).
- `server.js` only lets that GitHub Pages site read its API (`ALLOW_ORIGINS=` to change). Data never goes to GitHub.

### If a tablet is not found
- The tablet and the portal computer must be on the **same Wi-Fi / subnet**. Guest Wi-Fi and many routers with
  **"AP isolation" / "client isolation"** block devices from talking to each other: turn it off.
- Check from the portal computer: `curl http://<tablet-ip>:8789/monitor/v1/health`.
  `Connection refused` = tablet reachable but the app is not running / old app version. Timeout = network blocks it.
- The portal computer's firewall must allow incoming port 8080 for other people to open the page
  (Ubuntu: `sudo ufw allow 8080/tcp`).

### Live cameras
The **Live cameras** button opens the same page as the **Live Cameras** button in the tablet app: the IP camera
recorder's own page on the tablet, on its Live tab (camera picker when there are several):

```
http://<tablet-ip>:<recorder port>/#live        e.g. http://192.168.0.77:8787/#live
```

- The port is the recorder's `apiPort` from the tablet's status (`recorder.service.apiPort`), else **8787**.
- The video goes straight from the tablet to your browser, not through the portal. So the phone / laptop opening
  it must itself be on the **same Wi-Fi** as the tablet (the recorder only accepts LAN devices).
- If it does not open: check `curl http://<tablet-ip>:8787/` from that device, and that the **CCTV** module on the
  Health tab shows the recorder service running.

## Monitor API on the tablet (port 8789, GET only, LAN clients only)

| Path | Returns |
|---|---|
| `/monitor/v1/health` | `deviceId` (Android ID), `stationId`, `stationType`, `org` - used by the network scan |
| `/monitor/v1/status` | live snapshot: `device` (model, Android, app version, IPs, network/internet, battery, storage, memory, uptime), `station`, `screen` (current flow), `liveServer` (state, reason, attempt, recent errors), `heartbeat`, `outbox`, `activeSwap`, `doors`, `recorder` and `faceCapture` (their full status DTOs) |
| `/monitor/v1/logs?sinceMs=&limit=` | log entries of `station.log`, `recorder.log`, `capture.log` with `ts` and `source`, oldest first; `more=true` → ask again with the last `ts` |
| `/monitor/v1/swaps?sinceMs=` | swap sessions changed since (status, step, seq, error, data) |
| `/monitor/v1/mqtt-log?limit=` | the Live Server page's in-memory activity log (DNS/TCP/TLS/CONNACK details) |

No passwords (logs are already redacted), no face pictures, no names of registered people.

## Changes made in the tablet app (`../TabletUIApp`)

| File | Change |
|---|---|
| `app/.../monitor/MonitorServer.kt` | **new** - the API above, on the recorder's existing `HttpServer` (LAN-only), retries if port 8789 is busy |
| `app/.../monitor/ScreenTracker.kt` | **new** - knows the visible screen; logs `Screen opened` and tags every log line with `screen` (= the flow) |
| `app/.../monitor/DeviceInfo.kt` | **new** - tablet facts, no extra permissions |
| `app/.../monitor/LogReader.kt` | **new** - reads the JSON-lines logs since a time, skipping old files (unit test: `LogReaderTest`) |
| `SwapStationApp.kt` | starts the screen tracker and the monitor API |
| `logging/StationLog.kt` | `screen` field on every entry, `logFiles()` |
| `mqtt/LiveMqtt.kt` | "Network lost" / "Network available" now also go to the file log (they were only in memory); exposes `swapStore` |
| `mqtt/store/StationDb.kt` | `SqliteSwapStore.changedSince()` |
| `IpcRecorderModule.kt`, `FaceCaptureModule.kt`, `CaptureLog.kt` | `logFiles()` so the monitor can read their logs |

## How issues are attributed (lib/analyze.js)

| Module | Detected from | Typical reasons shown |
|---|---|---|
| Tablet & Wi-Fi | portal cannot reach the tablet (3 misses = offline), `Network lost`, status (internet, battery, storage, memory) | tablet off / left Wi-Fi / app killed / AP isolation; Wi-Fi without internet; low battery |
| Swap Station App | `Process started` (restarts), `Screen opened`, landscape warning, config errors | frequent restarts = crash / battery optimisation; kiosk not visible; technician screen left open |
| Live Server (MQTT) | `Live server connection lost / disconnected / connected`, status state + reason, heartbeat, outbox | DNS (no internet), TCP timeout (firewall/whitelist), refused, certificate rejected/expired, clock wrong, user tapped Disconnect, outbox backlog / dropped messages |
| Swap Flow | swap journal: FAILED / CANCELLED with step and error, swap restored after restart, swap stuck > 10 min | failing step and its error text |
| Face Recognition | `Face recognition attempt` result + reason | NO_FACE, MULTIPLE_FACES, FACE_TOO_SMALL, FACE_NOT_FRONTAL, NOTHING_REGISTERED, NO_MATCH, ERROR (camera) |
| Face Capture (USB) | `capture.log` warnings, face-capture status | USB camera disconnected / permission required, storage full, capture failed |
| IP Camera Recorder | `recorder.log` warnings, recorder status per camera | camera unreachable / RTSP error, recording stopped, storage full, service blocked (Autostart) |
| EM4M Reader (URT) | `URT Reader:` results | no USB host, FTDI cable not found, USB permission denied, send failed, meter timeout (power / RS-485 A-B / address / baud), invalid answer, decode error |
| Door Commands | status `lastRejected` | invalid RPC JSON / slotId / state from the server |

Each event's **flow** is the screen the tablet showed at that moment (Home, Face Recognition, EM4M Reader,
Live Server page, Recorder status, App in background), or "Background service" for the recorder and face-capture services.

## Files

```
server.js            HTTP server + JSON API for the browser
lib/poller.js        polls tablets, offline detection, network scan
lib/store.js         data/tablets.json, data/swaps.json, data/events/<deviceId>.jsonl
lib/analyze.js       module / flow / reason / hint for every event, live module health
public/              the web page (no external libraries or fonts); public/config.js = portal address for the Pages copy
tools/mock-tablet.js simulated tablet for testing
```
