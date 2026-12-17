import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  BEACON_DEFAULT_MULTICAST_GROUP,
  BEACON_DEFAULT_UDP_PORT,
  createBeaconDaemon,
} from '../src/lib/fleet/beaconDaemon.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

const HTTP_PORT = (() => {
  const raw = Number(process.env.BEACON_HTTP_PORT || 3099);
  return Number.isInteger(raw) && raw >= 1 && raw <= 65535 ? raw : 3099;
})();

const DATA_DIR = process.env.BEACON_DATA_DIR
  ? path.resolve(process.env.BEACON_DATA_DIR)
  : ROOT_DIR;

const app = express();
app.use(express.json({ limit: '128kb' }));

const daemon = createBeaconDaemon({
  dataDir: DATA_DIR,
  multicastGroup: process.env.BEACON_MULTICAST_GROUP || BEACON_DEFAULT_MULTICAST_GROUP,
  udpPort: Number(process.env.BEACON_PORT || BEACON_DEFAULT_UDP_PORT),
  useBroadcast: String(process.env.BEACON_USE_BROADCAST || '').toLowerCase() === 'true',
  webUiPort: HTTP_PORT,
  appendLog: (_unit, level, message) => {
    const tag = level.toUpperCase();
    console.log(`[${new Date().toISOString()}] [radio-beacon] [${tag}] ${message}`);
  },
});

app.use('/api/fleet', daemon.router);

// Lightweight self-contained fallback status dashboard (uses pure DOM textContent — zero innerHTML)
const FALLBACK_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>Local Ham Radio Fleet Status</title>
  <style>
    :root { color-scheme: dark; }
    * { box-sizing: border-box; }
    body { margin: 0; font-family: system-ui, -apple-system, sans-serif; background: #0B0F14; color: #EEF2F6; }
    .wrap { max-width: 1180px; margin: 0 auto; padding: 24px 18px; }
    .card { background: #11161D; border: 1px solid #222B38; border-radius: 6px; margin-bottom: 16px; overflow: hidden; }
    .head { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 12px; padding: 14px 18px; border-bottom: 1px solid #222B38; }
    .mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-variant-numeric: tabular-nums; }
    .muted { color: #94A3B8; font-size: 12px; }
    .alert { border-radius: 6px; padding: 12px 16px; margin-bottom: 10px; border: 1px solid #F59E0B66; background: #1F170A; }
    .alert.critical { border-color: #DC262688; background: #261114; }
    table { width: 100%; border-collapse: collapse; font-size: 13px; }
    th, td { padding: 10px 14px; text-align: left; border-bottom: 1px solid #1C2430; vertical-align: top; }
    th { font-size: 11px; text-transform: uppercase; letter-spacing: .06em; color: #64748B; background: #0E131A; }
    .dot { display: inline-block; width: 8px; height: 8px; border-radius: 99px; margin-right: 6px; }
    .active { background: #22C55E; } .delayed { background: #F59E0B; } .stale { background: #DC2626; }
    a { color: #38BDF8; text-decoration: none; } a:hover { text-decoration: underline; }
    button { background: #171F2A; color: #EEF2F6; border: 1px solid #222B38; border-radius: 5px; padding: 6px 12px; font-size: 12px; cursor: pointer; }
    button:hover { border-color: #38BDF8; }
  </style>
</head>
<body>
  <div class="wrap">
    <div id="alerts"></div>
    <div class="card">
      <div class="head">
        <div>
          <div class="mono muted" id="net-line">Connecting to UDP multicast beacon...</div>
          <h1 class="mono" style="margin:4px 0 0;font-size:22px" id="local-title">Loading...</h1>
          <div class="muted" id="local-sub"></div>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <button id="btn-sim">Simulate Collision</button>
          <button id="btn-clear">Clear Simulated</button>
          <button id="btn-rescan">Rescan</button>
        </div>
      </div>
      <div style="padding:12px 18px" class="mono muted" id="local-ports"></div>
    </div>
    <div class="card">
      <div class="head"><strong>Discovered Network Peers</strong><span class="mono muted" id="peer-count"></span></div>
      <div style="overflow-x:auto">
        <table>
          <thead><tr><th>Status</th><th>Node / Host</th><th>Software</th><th>RF / Tone</th><th>Ports</th></tr></thead>
          <tbody id="peer-rows"></tbody>
        </table>
      </div>
    </div>
  </div>
  <script>
    function safeUrl(u) {
      try { const p = new URL(u); return (p.protocol === 'http:' || p.protocol === 'https:') ? p.toString() : ''; }
      catch { return ''; }
    }
    function el(tag, cls, text) {
      const n = document.createElement(tag);
      if (cls) n.className = cls;
      if (text !== undefined) n.textContent = String(text);
      return n;
    }
    function render(snap) {
      const net = snap.network;
      const local = snap.localNode;
      document.getElementById('net-line').textContent =
        'UDP ' + (net.transport === 'broadcast' ? '255.255.255.255' : net.multicastGroup) + ':' + net.udpPort +
        ' · TX ' + net.packetsSent + ' / RX ' + net.packetsReceived;
      document.getElementById('local-title').textContent = local.callsign + '  #' + local.nodeId;
      document.getElementById('local-sub').textContent =
        local.hostname + ' · ' + local.ipAddress +
        (local.rf.rxFreqMhz ? ' · RF ' + local.rf.rxFreqMhz.toFixed(4) + ' MHz ' + (local.rf.toneOrCc || '') : '') +
        (local.activeModes.length ? ' · Modes: ' + local.activeModes.join(', ') : '');
      const portStr = Object.entries(local.ports).map(([k, v]) => k + ':' + v).join('  ');
      document.getElementById('local-ports').textContent = 'Bound Ports: ' + (portStr || 'None');

      const alertsEl = document.getElementById('alerts');
      alertsEl.replaceChildren();
      for (const c of snap.conflicts) {
        const box = el('div', 'alert ' + (c.severity === 'critical' ? 'critical' : ''));
        box.append(el('div', 'mono', c.severity.toUpperCase() + ' · ' + c.title));
        box.append(el('div', '', c.summary));
        box.append(el('div', 'muted', 'Fix: ' + c.fixHint));
        alertsEl.append(box);
      }

      document.getElementById('peer-count').textContent = snap.peers.length + ' nodes';
      const tbody = document.getElementById('peer-rows');
      tbody.replaceChildren();
      for (const p of snap.peers) {
        const tr = document.createElement('tr');
        const tdSt = document.createElement('td');
        tdSt.append(el('span', 'dot ' + p.health), el('span', 'mono', (p.isSelf ? 'Local' : p.health) + ' (' + p.ageSec + 's)'));
        const tdNode = document.createElement('td');
        tdNode.append(el('div', 'mono', p.callsign + ' #' + p.nodeId));
        const href = safeUrl(p.webUiUrl);
        if (href) {
          const a = el('a', 'mono muted', p.hostname + ' · ' + p.ipAddress);
          a.href = href; a.target = '_blank'; a.rel = 'noopener noreferrer';
          tdNode.append(a);
        } else {
          tdNode.append(el('div', 'mono muted', p.hostname + ' · ' + p.ipAddress));
        }
        const tdSw = el('td', 'mono', (p.software || []).join(', '));
        const tdRf = el('td', 'mono', p.rf && p.rf.rxFreqMhz ? p.rf.rxFreqMhz.toFixed(4) + ' MHz ' + (p.rf.toneOrCc || '') : '—');
        const tdPorts = el('td', 'mono', Object.entries(p.ports || {}).map(([k, v]) => k + ':' + v).join(', ') || '—');
        tr.append(tdSt, tdNode, tdSw, tdRf, tdPorts);
        tbody.append(tr);
      }
    }
    const es = new EventSource('/api/fleet/stream');
    es.addEventListener('fleet', (ev) => { try { render(JSON.parse(ev.data)); } catch {} });
    fetch('/api/fleet/status').then((r) => r.json()).then(render).catch(() => {});
    document.getElementById('btn-sim').onclick = () => fetch('/api/fleet/simulate', { method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify({ preset: 'host-port' }) });
    document.getElementById('btn-clear').onclick = () => fetch('/api/fleet/simulate', { method: 'DELETE' });
    document.getElementById('btn-rescan').onclick = () => fetch('/api/fleet/rescan', { method: 'POST' });
  </script>
</body>
</html>`;

const distDir = path.join(ROOT_DIR, 'dist');
if (fs.existsSync(path.join(distDir, 'index.html'))) {
  app.use(express.static(distDir));
}

app.get('/', (_req, res) => {
  res.type('html').send(FALLBACK_HTML);
});

const server = app.listen(HTTP_PORT, '0.0.0.0', () => {
  console.log(
    `[radio-beacon] Local Fleet Status Page listening on http://0.0.0.0:${HTTP_PORT} (API: /api/fleet/status, SSE: /api/fleet/stream)`
  );
});

const shutdown = () => {
  daemon.shutdown();
  server.close(() => process.exit(0));
};

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
