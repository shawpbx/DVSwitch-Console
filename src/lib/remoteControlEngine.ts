import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { Duplex } from 'node:stream';
import type express from 'express';
import WebSocket, { WebSocketServer } from 'ws';
import { Client as SshClient, type ClientChannel, type ConnectConfig } from 'ssh2';
import type {
  DiscoveredAslNode,
  RemoteControlAuditEntry,
  RemoteControlSatelliteSettings,
  RemoteControlSiteEntry,
  RemoteControlStatusResponse,
} from '../types/dvswitch.ts';

const SAFE_SITE_ID_RE = /^[a-z0-9_-]{2,40}$/;
const MAX_HTTP_BODY_BYTES = 20 * 1024 * 1024; // 20 MB
const MAX_HTTP_CHANNELS_PER_SITE = 32;
const MAX_SSH_CHANNELS_PER_SITE = 4;
const ONE_TIME_TICKET_TTL_MS = 30_000;
const PROXY_SESSION_TTL_MS = 8 * 60 * 60 * 1000; // 8 hours
const HTTP_PROXY_TIMEOUT_MS = 45_000;
const CHUNK_SIZE_BYTES = 48 * 1024;

const HOP_BY_HOP_HEADERS = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
  'host',
  'content-length',
]);

export interface RemoteControlAuthSession {
  username: string;
  role: 'admin' | 'announcement_manager';
  token?: string;
}

export interface RemoteControlSyncInfo {
  mode: 'primary' | 'satellite';
  primaryUrl: string;
  pairingToken: string;
  allowSelfSignedTls: boolean;
  assignedSiteId: string | null;
  assignedSiteName: string | null;
  sites: Array<{
    siteId: string;
    siteName: string;
    online: boolean;
    lastSeen: string | null;
    discoveredNodes: DiscoveredAslNode[];
    manualNodes: DiscoveredAslNode[];
  }>;
}

export interface RemoteControlDeps {
  rootDir: string;
  isLiveMode: () => boolean;
  isModuleEnabled: () => boolean;
  getLocalConsoleTarget: () => { protocol: 'http' | 'https'; port: number };
  getSession: (req: express.Request) => RemoteControlAuthSession | null;
  getSessionToken: (req: express.Request) => string | null;
  isSessionActive: (token: string) => boolean;
  authenticateSatelliteToken: (token: string) => { siteId: string; siteName: string } | null;
  getSyncInfo: () => RemoteControlSyncInfo;
  appendConsoleLog: (unit: string, level: 'INFO' | 'WARN' | 'ERROR', message: string) => void;
}

export interface RemoteControlHandle {
  attachToServer: (server: http.Server | https.Server) => void;
  reconcileTunnelClient: () => void;
  revokeSessionsForAdminToken: (adminToken: string) => void;
  shutdown: () => void;
}

interface PersistedRemoteControlState {
  version: 1;
  satelliteSettings: RemoteControlSatelliteSettings;
}

interface PendingHttpResponse {
  chId: string;
  siteId: string;
  req: express.Request;
  res: express.Response;
  prefix: string;
  startedAt: number;
  timer: NodeJS.Timeout;
  headersSent: boolean;
  isHtml: boolean;
  isJs: boolean;
  isSse: boolean;
  statusCode: number;
  responseHeaders: Record<string, string | string[]>;
  bufferedChunks: Buffer[];
  bufferedBytes: number;
  ended: boolean;
}

interface PrimaryTunnelSession {
  siteId: string;
  siteName: string;
  ws: WebSocket;
  connectedAt: string;
  hostname: string | null;
  platform: string | null;
  allowRemoteHttps: boolean;
  allowRemoteSsh: boolean;
  sshPort: number;
  localConsolePort: number | null;
  lastPongAt: number;
  httpChannels: Map<string, PendingHttpResponse>;
  tcpChannels: Map<string, { duplex: Duplex; onReady?: () => void; onError?: (err: Error) => void }>;
}

interface OneTimeTicket {
  kind: 'https' | 'ssh';
  siteId: string;
  siteName: string;
  adminToken: string;
  adminUsername: string;
  expiresAt: number;
}

interface ProxyCookieSession {
  cookieId: string;
  siteId: string;
  adminToken: string;
  adminUsername: string;
  createdAt: number;
  expiresAt: number;
}

function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) {
      try {
        out[key] = decodeURIComponent(val);
      } catch {
        out[key] = val;
      }
    }
  }
  return out;
}

function sendJsonFrame(ws: WebSocket, payload: Record<string, unknown>): boolean {
  if (ws.readyState !== WebSocket.OPEN) return false;
  try {
    ws.send(JSON.stringify(payload));
    return true;
  } catch {
    return false;
  }
}

function normalizeSshPort(raw: unknown, fallback = 22): number {
  const n = Number(raw);
  if (Number.isInteger(n) && n >= 1 && n <= 65535) return n;
  return fallback;
}

function toWebSocketUrl(rawPrimaryUrl: string): string | null {
  try {
    const parsed = new URL(rawPrimaryUrl.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    parsed.protocol = parsed.protocol === 'https:' ? 'wss:' : 'ws:';
    const basePath = parsed.pathname.replace(/\/+$/, '');
    parsed.pathname = `${basePath}/ws/remote-tunnel`;
    parsed.search = '';
    parsed.hash = '';
    return parsed.toString();
  } catch {
    return null;
  }
}

function buildRemoteProxyInjectionScript(prefix: string): string {
  const safePrefix = JSON.stringify(prefix);
  return `<script data-rc-proxy-shim="1">(function(){var P=${safePrefix};function rw(u){if(typeof u!=='string')return u;if(!u.startsWith('/')||u.startsWith('//')||u===P||u.startsWith(P+'/'))return u;return P+u;}var oF=window.fetch;if(typeof oF==='function'){window.fetch=function(i,n){if(typeof i==='string'){i=rw(i);}else if(i&&typeof Request!=='undefined'&&i instanceof Request){try{var p=new URL(i.url,window.location.href);if(p.origin===window.location.origin&&p.pathname.startsWith('/')&&!p.pathname.startsWith(P+'/')){i=new Request(P+p.pathname+p.search,i);}}catch(e){}}return oF.call(this,i,n);};}var oX=window.XMLHttpRequest&&window.XMLHttpRequest.prototype&&window.XMLHttpRequest.prototype.open;if(typeof oX==='function'){window.XMLHttpRequest.prototype.open=function(m,u){var a=Array.prototype.slice.call(arguments);if(typeof u==='string')a[1]=rw(u);return oX.apply(this,a);};}var oE=window.EventSource;if(typeof oE==='function'){var PE=function(u,c){return new oE(typeof u==='string'?rw(u):u,c);};PE.prototype=oE.prototype;PE.CONNECTING=oE.CONNECTING;PE.OPEN=oE.OPEN;PE.CLOSED=oE.CLOSED;window.EventSource=PE;}var oW=window.WebSocket;if(typeof oW==='function'){var PW=function(u,pr){if(typeof u==='string'){try{var wu=new URL(u,window.location.href);if(wu.host===window.location.host&&wu.pathname.startsWith('/')&&!wu.pathname.startsWith(P+'/')){wu.pathname=P+wu.pathname;u=wu.toString();}}catch(e){}}return pr!==undefined?new oW(u,pr):new oW(u);};PW.prototype=oW.prototype;PW.CONNECTING=oW.CONNECTING;PW.OPEN=oW.OPEN;PW.CLOSING=oW.CLOSING;PW.CLOSED=oW.CLOSED;window.WebSocket=PW;}})();</script>`;
}

function rewriteHtmlForProxy(html: string, prefix: string): string {
  const escapedPrefix = prefix;
  let out = html.replace(
    /\b(src|href|action)=(["'])\/(?!\/)/gi,
    (_m, attr: string, quote: string) => `${attr}=${quote}${escapedPrefix}/`
  );
  const shim = buildRemoteProxyInjectionScript(prefix);
  if (/<head(\s[^>]*)?>/i.test(out)) {
    out = out.replace(/<head(\s[^>]*)?>/i, (m) => `${m}\n${shim}`);
  } else {
    out = `${shim}\n${out}`;
  }
  return out;
}

function rewriteJsForProxy(jsText: string, prefix: string): string {
  return jsText.replace(
    /(["'`])\/(assets|@vite|@react-refresh|@id|@fs|src|node_modules)\//g,
    (_m, q: string, seg: string) => `${q}${prefix}/${seg}/`
  );
}

function collectRequestBody(req: express.Request, maxBytes: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    // If Express body-parser already consumed JSON/text body, serialize it cleanly
    if (req.readableEnded) {
      if (req.body === undefined || req.body === null) {
        resolve(Buffer.alloc(0));
        return;
      }
      if (Buffer.isBuffer(req.body)) {
        resolve(req.body.length <= maxBytes ? req.body : req.body.subarray(0, maxBytes));
        return;
      }
      if (typeof req.body === 'string') {
        resolve(Buffer.from(req.body, 'utf8'));
        return;
      }
      if (typeof req.body === 'object' && Object.keys(req.body).length > 0) {
        resolve(Buffer.from(JSON.stringify(req.body), 'utf8'));
        return;
      }
      resolve(Buffer.alloc(0));
      return;
    }

    const chunks: Buffer[] = [];
    let total = 0;
    req.on('data', (chunk: Buffer | string) => {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      total += buf.length;
      if (total > maxBytes) {
        reject(new Error('Request payload too large.'));
        req.destroy();
        return;
      }
      chunks.push(buf);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

export function registerRemoteControlRoutes(
  app: express.Express,
  deps: RemoteControlDeps
): RemoteControlHandle {
  const dataDir = path.join(deps.rootDir, 'data');
  const statePath = path.join(dataDir, 'remote-control.json');

  const defaultSettings: RemoteControlSatelliteSettings = {
    allowRemoteHttps: true,
    allowRemoteSsh: true,
    sshPort: 22,
  };

  let persisted: PersistedRemoteControlState = {
    version: 1,
    satelliteSettings: { ...defaultSettings },
  };

  const loadState = () => {
    try {
      if (fs.existsSync(statePath)) {
        const raw = JSON.parse(fs.readFileSync(statePath, 'utf8')) as Partial<PersistedRemoteControlState>;
        const s = raw.satelliteSettings;
        persisted = {
          version: 1,
          satelliteSettings: {
            allowRemoteHttps: typeof s?.allowRemoteHttps === 'boolean' ? s.allowRemoteHttps : true,
            allowRemoteSsh: typeof s?.allowRemoteSsh === 'boolean' ? s.allowRemoteSsh : true,
            sshPort: normalizeSshPort(s?.sshPort, 22),
          },
        };
      }
    } catch {
      persisted = { version: 1, satelliteSettings: { ...defaultSettings } };
    }
  };

  const saveState = () => {
    try {
      fs.mkdirSync(dataDir, { recursive: true });
      fs.writeFileSync(statePath, JSON.stringify(persisted, null, 2), { mode: 0o600 });
    } catch {
      // Ignore write failures in read-only sandboxes
    }
  };

  loadState();

  const auditLog: RemoteControlAuditEntry[] = [];
  const pushAudit = (
    level: 'INFO' | 'WARN' | 'ERROR',
    message: string,
    site?: { siteId?: string; siteName?: string }
  ) => {
    auditLog.unshift({
      id: `rc_${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}`,
      timestamp: new Date().toISOString(),
      level,
      siteId: site?.siteId,
      siteName: site?.siteName,
      message,
    });
    if (auditLog.length > 80) auditLog.length = 80;
    deps.appendConsoleLog('remote-control', level, message);
  };

  // ============================================================================
  // Primary-side State: Active Reverse Tunnels, Tickets, Proxy Cookie Sessions
  // ============================================================================
  const activeTunnels = new Map<string, PrimaryTunnelSession>();
  const oneTimeTickets = new Map<string, OneTimeTicket>();
  const proxySessions = new Map<string, ProxyCookieSession>();

  const tunnelWss = new WebSocketServer({ noServer: true, maxPayload: 32 * 1024 * 1024 });
  const sshBrowserWss = new WebSocketServer({ noServer: true, maxPayload: 1024 * 1024 });
  const attachedServers = new WeakSet<http.Server | https.Server>();

  const sendProxyError = (
    req: express.Request,
    res: express.Response,
    statusCode: number,
    message: string
  ) => {
    if (res.headersSent || res.writableEnded) return;
    const urlPath = req.url || '';
    const accept = String(req.headers.accept || '').toLowerCase();
    const wantsJson =
      urlPath.startsWith('/api/') ||
      urlPath === '/api' ||
      accept.includes('application/json') ||
      String(req.headers['x-requested-with'] || '').toLowerCase() === 'xmlhttprequest';
    if (wantsJson) {
      res.status(statusCode).json({ error: message });
    } else {
      res.status(statusCode).type('text/plain').send(message);
    }
  };

  const cleanupTunnelSession = (siteId: string, expectedWs?: WebSocket, reason = 'Disconnected') => {
    const existing = activeTunnels.get(siteId);
    if (!existing) return;
    if (expectedWs && existing.ws !== expectedWs) return;
    activeTunnels.delete(siteId);

    for (const pending of existing.httpChannels.values()) {
      clearTimeout(pending.timer);
      if (!pending.ended && !pending.res.writableEnded) {
        if (!pending.headersSent) {
          sendProxyError(pending.req, pending.res, 502, 'Satellite reverse tunnel disconnected.');
        } else {
          pending.res.end();
        }
      }
      pending.ended = true;
    }
    existing.httpChannels.clear();

    for (const tcp of existing.tcpChannels.values()) {
      tcp.onError?.(new Error('Satellite reverse tunnel disconnected.'));
      tcp.duplex.destroy(new Error('Satellite reverse tunnel disconnected.'));
    }
    existing.tcpChannels.clear();

    pushAudit('WARN', `Reverse tunnel closed for "${existing.siteName}" (${reason}).`, {
      siteId: existing.siteId,
      siteName: existing.siteName,
    });
  };

  const handlePrimaryTunnelMessage = (session: PrimaryTunnelSession, rawData: WebSocket.RawData) => {
    let msg: Record<string, unknown>;
    try {
      const text = typeof rawData === 'string' ? rawData : rawData.toString('utf8');
      msg = JSON.parse(text) as Record<string, unknown>;
    } catch {
      return;
    }
    const type = typeof msg.type === 'string' ? msg.type : '';

    if (type === 'hello' || type === 'caps') {
      if (typeof msg.hostname === 'string') session.hostname = msg.hostname.slice(0, 96);
      if (typeof msg.platform === 'string') session.platform = msg.platform.slice(0, 64);
      if (typeof msg.allowRemoteHttps === 'boolean') session.allowRemoteHttps = msg.allowRemoteHttps;
      if (typeof msg.allowRemoteSsh === 'boolean') session.allowRemoteSsh = msg.allowRemoteSsh;
      if (msg.sshPort !== undefined) session.sshPort = normalizeSshPort(msg.sshPort, 22);
      if (msg.localConsolePort !== undefined) {
        const p = Number(msg.localConsolePort);
        if (Number.isInteger(p) && p >= 1 && p <= 65535) session.localConsolePort = p;
      }
      return;
    }

    if (type === 'pong') {
      session.lastPongAt = Date.now();
      return;
    }

    if (type === 'http:head') {
      const chId = typeof msg.chId === 'string' ? msg.chId : '';
      const pending = session.httpChannels.get(chId);
      if (!pending || pending.ended) return;

      const statusCode =
        typeof msg.statusCode === 'number' && msg.statusCode >= 100 && msg.statusCode <= 599
          ? msg.statusCode
          : 502;
      const rawHeaders =
        msg.headers && typeof msg.headers === 'object'
          ? (msg.headers as Record<string, string | string[]>)
          : {};

      const ctRaw = rawHeaders['content-type'] ?? rawHeaders['Content-Type'] ?? '';
      const contentType = Array.isArray(ctRaw) ? ctRaw.join('; ') : String(ctRaw);
      const lowCt = contentType.toLowerCase();

      pending.statusCode = statusCode;
      pending.responseHeaders = rawHeaders;
      pending.isHtml = lowCt.includes('text/html');
      pending.isJs =
        lowCt.includes('javascript') || lowCt.includes('ecmascript') || pending.req.path.endsWith('.js');
      pending.isSse = lowCt.includes('text/event-stream');

      // SSE / streaming / binary responses stream immediately without waiting for http:end
      if (!pending.isHtml && !pending.isJs) {
        applyProxyResponseHeaders(pending.res, statusCode, rawHeaders, pending.prefix);
        pending.headersSent = true;
        if (pending.isSse) {
          clearTimeout(pending.timer);
          pending.res.flushHeaders?.();
        }
      }
      return;
    }

    if (type === 'http:chunk') {
      const chId = typeof msg.chId === 'string' ? msg.chId : '';
      const pending = session.httpChannels.get(chId);
      if (!pending || pending.ended) return;
      const dataB64 = typeof msg.data === 'string' ? msg.data : '';
      if (!dataB64) return;
      const buf = Buffer.from(dataB64, 'base64');

      if (pending.isHtml || pending.isJs) {
        pending.bufferedBytes += buf.length;
        if (pending.bufferedBytes <= 4 * 1024 * 1024) {
          pending.bufferedChunks.push(buf);
        } else {
          // Spill over to streaming if unusually large
          if (!pending.headersSent) {
            applyProxyResponseHeaders(pending.res, pending.statusCode, pending.responseHeaders, pending.prefix);
            pending.headersSent = true;
          }
          for (const c of pending.bufferedChunks) pending.res.write(c);
          pending.bufferedChunks = [];
          pending.isHtml = false;
          pending.isJs = false;
          pending.res.write(buf);
        }
      } else {
        if (!pending.headersSent) {
          applyProxyResponseHeaders(pending.res, pending.statusCode, pending.responseHeaders, pending.prefix);
          pending.headersSent = true;
        }
        if (!pending.res.writableEnded) {
          pending.res.write(buf);
        }
      }
      return;
    }

    if (type === 'http:end') {
      const chId = typeof msg.chId === 'string' ? msg.chId : '';
      const pending = session.httpChannels.get(chId);
      if (!pending || pending.ended) return;
      pending.ended = true;
      clearTimeout(pending.timer);
      session.httpChannels.delete(chId);

      if (pending.isHtml || pending.isJs) {
        const rawText = Buffer.concat(pending.bufferedChunks).toString('utf8');
        const rewritten = pending.isHtml
          ? rewriteHtmlForProxy(rawText, pending.prefix)
          : rewriteJsForProxy(rawText, pending.prefix);
        const outBuf = Buffer.from(rewritten, 'utf8');
        applyProxyResponseHeaders(pending.res, pending.statusCode, pending.responseHeaders, pending.prefix, outBuf.length);
        pending.headersSent = true;
        pending.res.end(outBuf);
      } else if (!pending.res.writableEnded) {
        if (!pending.headersSent) {
          applyProxyResponseHeaders(pending.res, pending.statusCode, pending.responseHeaders, pending.prefix, 0);
          pending.headersSent = true;
        }
        pending.res.end();
      }
      return;
    }

    if (type === 'http:err') {
      const chId = typeof msg.chId === 'string' ? msg.chId : '';
      const pending = session.httpChannels.get(chId);
      if (!pending || pending.ended) return;
      pending.ended = true;
      clearTimeout(pending.timer);
      session.httpChannels.delete(chId);
      const errMsg = typeof msg.message === 'string' ? msg.message : 'Remote Satellite proxy error.';
      if (!pending.headersSent && !pending.res.writableEnded) {
        sendProxyError(pending.req, pending.res, 502, errMsg);
      } else if (!pending.res.writableEnded) {
        pending.res.end();
      }
      return;
    }

    if (type === 'tcp:ready') {
      const chId = typeof msg.chId === 'string' ? msg.chId : '';
      const tcp = session.tcpChannels.get(chId);
      if (tcp?.onReady) {
        const cb = tcp.onReady;
        tcp.onReady = undefined;
        cb();
      }
      return;
    }

    if (type === 'tcp:data') {
      const chId = typeof msg.chId === 'string' ? msg.chId : '';
      const tcp = session.tcpChannels.get(chId);
      if (!tcp) return;
      const dataB64 = typeof msg.data === 'string' ? msg.data : '';
      if (!dataB64) return;
      tcp.duplex.push(Buffer.from(dataB64, 'base64'));
      return;
    }

    if (type === 'tcp:close') {
      const chId = typeof msg.chId === 'string' ? msg.chId : '';
      const tcp = session.tcpChannels.get(chId);
      if (!tcp) return;
      session.tcpChannels.delete(chId);
      const reason = typeof msg.reason === 'string' ? msg.reason : '';
      if (reason && tcp.onError) {
        const cb = tcp.onError;
        tcp.onError = undefined;
        cb(new Error(reason));
      }
      tcp.duplex.push(null);
      if (!tcp.duplex.destroyed) tcp.duplex.destroy();
    }
  };

  function applyProxyResponseHeaders(
    res: express.Response,
    statusCode: number,
    rawHeaders: Record<string, string | string[]>,
    prefix: string,
    overrideContentLength?: number
  ) {
    res.status(statusCode);
    for (const [key, value] of Object.entries(rawHeaders)) {
      const low = key.toLowerCase();
      if (HOP_BY_HOP_HEADERS.has(low)) continue;
      if (low === 'x-frame-options' || low === 'content-security-policy') continue;
      if (low === 'content-encoding') continue;
      if (low === 'location') {
        const loc = Array.isArray(value) ? value[0] : value;
        if (typeof loc === 'string' && loc.startsWith('/') && !loc.startsWith('//') && !loc.startsWith(`${prefix}/`)) {
          res.setHeader('Location', `${prefix}${loc}`);
        } else if (typeof loc === 'string') {
          res.setHeader('Location', loc);
        }
        continue;
      }
      if (low === 'set-cookie') {
        const list = Array.isArray(value) ? value : [value];
        const rewrittenCookies = list.map((cookie) =>
          cookie.replace(/;\s*Path=\/([^;]*)/i, `; Path=${prefix}/$1`)
        );
        res.setHeader('Set-Cookie', rewrittenCookies);
        continue;
      }
      res.setHeader(key, value);
    }
    if (overrideContentLength !== undefined) {
      res.setHeader('Content-Length', String(overrideContentLength));
    }
  }

  // Primary incoming Satellite reverse tunnel WS handler
  tunnelWss.on('connection', (ws, req) => {
    const authSite = (req as unknown as { __rcSite?: { siteId: string; siteName: string } }).__rcSite;
    if (!authSite) {
      ws.close(1008, 'Unauthorized');
      return;
    }

    // Replace any stale tunnel for the same siteId cleanly
    const prev = activeTunnels.get(authSite.siteId);
    if (prev && prev.ws !== ws) {
      try {
        prev.ws.close(1001, 'Replaced by newer Satellite tunnel connection');
      } catch {
        // ignore
      }
      cleanupTunnelSession(authSite.siteId, prev.ws, 'Replaced by reconnect');
    }

    const session: PrimaryTunnelSession = {
      siteId: authSite.siteId,
      siteName: authSite.siteName,
      ws,
      connectedAt: new Date().toISOString(),
      hostname: null,
      platform: null,
      allowRemoteHttps: true,
      allowRemoteSsh: true,
      sshPort: 22,
      localConsolePort: null,
      lastPongAt: Date.now(),
      httpChannels: new Map(),
      tcpChannels: new Map(),
    };
    activeTunnels.set(authSite.siteId, session);
    pushAudit('INFO', `Satellite "${authSite.siteName}" connected reverse tunnel.`, authSite);

    ws.on('message', (data) => handlePrimaryTunnelMessage(session, data));
    ws.on('close', (code) => cleanupTunnelSession(authSite.siteId, ws, `WS close ${code}`));
    ws.on('error', (err) => cleanupTunnelSession(authSite.siteId, ws, err.message));
  });

  // Periodic keepalive ping + ticket/session GC
  const heartbeatTimer = setInterval(() => {
    const now = Date.now();
    for (const [k, ticket] of oneTimeTickets.entries()) {
      if (ticket.expiresAt <= now) oneTimeTickets.delete(k);
    }
    for (const [k, ps] of proxySessions.entries()) {
      if (ps.expiresAt <= now || !deps.isSessionActive(ps.adminToken)) {
        proxySessions.delete(k);
      }
    }
    for (const [siteId, session] of activeTunnels.entries()) {
      if (now - session.lastPongAt > 75_000) {
        try {
          session.ws.terminate();
        } catch {
          // ignore
        }
        cleanupTunnelSession(siteId, session.ws, 'Keepalive timeout');
        continue;
      }
      sendJsonFrame(session.ws, { type: 'ping', ts: now });
    }
  }, 20_000);
  heartbeatTimer.unref?.();

  // ============================================================================
  // Primary-side Browser SSH WebSocket Bridge (/ws/remote-ssh)
  // ============================================================================
  sshBrowserWss.on('connection', (browserWs, req) => {
    const ticket = (req as unknown as { __rcTicket?: OneTimeTicket }).__rcTicket;
    if (!ticket) {
      browserWs.close(1008, 'Unauthorized');
      return;
    }

    const tunnel = activeTunnels.get(ticket.siteId);
    if (!tunnel || tunnel.ws.readyState !== WebSocket.OPEN) {
      sendJsonFrame(browserWs, { type: 'error', message: `Satellite "${ticket.siteName}" reverse tunnel is offline.` });
      browserWs.close(1011, 'Tunnel offline');
      return;
    }
    if (!tunnel.allowRemoteSsh) {
      sendJsonFrame(browserWs, { type: 'error', message: `Remote SSH is disabled on Satellite "${ticket.siteName}".` });
      browserWs.close(1008, 'Remote SSH disabled');
      return;
    }
    if (tunnel.tcpChannels.size >= MAX_SSH_CHANNELS_PER_SITE) {
      sendJsonFrame(browserWs, { type: 'error', message: 'Maximum concurrent SSH sessions reached for this Satellite.' });
      browserWs.close(1013, 'Too many sessions');
      return;
    }

    let sshClient: SshClient | null = null;
    let sshStream: ClientChannel | null = null;
    let chId: string | null = null;
    let sshStarted = false;
    let sshUsernameLogged = '';

    const teardown = (reason?: string) => {
      if (sshStream) {
        try {
          sshStream.end();
        } catch {
          // ignore
        }
        sshStream = null;
      }
      if (sshClient) {
        try {
          sshClient.end();
        } catch {
          // ignore
        }
        sshClient = null;
      }
      if (chId) {
        const active = activeTunnels.get(ticket.siteId);
        if (active && active.tcpChannels.has(chId)) {
          active.tcpChannels.delete(chId);
          sendJsonFrame(active.ws, { type: 'tcp:close', chId });
        }
        chId = null;
      }
      if (sshUsernameLogged) {
        pushAudit(
          'INFO',
          `Closed remote SSH session (${sshUsernameLogged}@${ticket.siteName}) by ${ticket.adminUsername}${reason ? ` (${reason})` : ''}.`,
          { siteId: ticket.siteId, siteName: ticket.siteName }
        );
        sshUsernameLogged = '';
      }
    };

    browserWs.on('message', (rawData) => {
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(typeof rawData === 'string' ? rawData : rawData.toString('utf8')) as Record<string, unknown>;
      } catch {
        return;
      }
      const type = typeof msg.type === 'string' ? msg.type : '';

      if (type === 'auth') {
        if (sshStarted) return;
        if (!deps.isSessionActive(ticket.adminToken)) {
          sendJsonFrame(browserWs, { type: 'error', message: 'Admin session expired. Sign in again.' });
          browserWs.close(1008, 'Session expired');
          return;
        }
        const liveTunnel = activeTunnels.get(ticket.siteId);
        if (!liveTunnel || liveTunnel.ws.readyState !== WebSocket.OPEN || !liveTunnel.allowRemoteSsh) {
          sendJsonFrame(browserWs, { type: 'error', message: 'Satellite SSH tunnel is unavailable.' });
          browserWs.close(1011, 'Tunnel unavailable');
          return;
        }

        const sshUser = typeof msg.sshUser === 'string' ? msg.sshUser.trim().slice(0, 64) : '';
        const authMethod = msg.authMethod === 'privateKey' ? 'privateKey' : 'password';
        const password = typeof msg.password === 'string' ? msg.password : '';
        const privateKey = typeof msg.privateKey === 'string' ? msg.privateKey : '';
        const passphrase = typeof msg.passphrase === 'string' ? msg.passphrase : undefined;
        const cols = Math.max(20, Math.min(400, Math.floor(Number(msg.cols) || 100)));
        const rows = Math.max(8, Math.min(120, Math.floor(Number(msg.rows) || 30)));

        if (!sshUser || !/^[a-zA-Z0-9._-]+$/.test(sshUser)) {
          sendJsonFrame(browserWs, { type: 'error', message: 'Enter a valid Linux SSH username.' });
          return;
        }
        if (authMethod === 'password' && !password) {
          sendJsonFrame(browserWs, { type: 'error', message: 'SSH password is required.' });
          return;
        }
        if (authMethod === 'privateKey' && !privateKey.trim()) {
          sendJsonFrame(browserWs, { type: 'error', message: 'SSH private key (PEM) is required.' });
          return;
        }

        sshStarted = true;
        sshUsernameLogged = sshUser;
        chId = `ssh_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
        const localChId = chId;

        const tunnelDuplex = new Duplex({
          read() {
            // Data is pushed asynchronously by tcp:data frames
          },
          write(chunk, _encoding, callback) {
            const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
            const t = activeTunnels.get(ticket.siteId);
            if (!t || t.ws.readyState !== WebSocket.OPEN) {
              callback(new Error('Satellite tunnel closed'));
              return;
            }
            for (let offset = 0; offset < buf.length; offset += CHUNK_SIZE_BYTES) {
              const slice = buf.subarray(offset, offset + CHUNK_SIZE_BYTES);
              sendJsonFrame(t.ws, {
                type: 'tcp:data',
                chId: localChId,
                data: slice.toString('base64'),
              });
            }
            callback();
          },
          final(callback) {
            const t = activeTunnels.get(ticket.siteId);
            if (t) {
              sendJsonFrame(t.ws, { type: 'tcp:close', chId: localChId });
            }
            callback();
          },
        });

        const connectTimeout = setTimeout(() => {
          sendJsonFrame(browserWs, {
            type: 'error',
            message: 'Timed out waiting for Satellite local sshd connection.',
          });
          teardown('SSH tunnel timeout');
          browserWs.close(1011, 'Timeout');
        }, 15_000);

        liveTunnel.tcpChannels.set(localChId, {
          duplex: tunnelDuplex,
          onError: (err) => {
            clearTimeout(connectTimeout);
            sendJsonFrame(browserWs, { type: 'error', message: err.message });
            teardown(err.message);
            if (browserWs.readyState === WebSocket.OPEN) browserWs.close(1011, 'TCP error');
          },
          onReady: () => {
            clearTimeout(connectTimeout);
            const client = new SshClient();
            sshClient = client;

            client.on('ready', () => {
              pushAudit(
                'INFO',
                `Opened remote SSH session (${sshUser}@${ticket.siteName}) by ${ticket.adminUsername}.`,
                { siteId: ticket.siteId, siteName: ticket.siteName }
              );
              client.shell({ term: 'xterm-256color', cols, rows }, (err, stream) => {
                if (err || !stream) {
                  sendJsonFrame(browserWs, {
                    type: 'error',
                    message: err ? `Failed to open remote shell: ${err.message}` : 'Failed to open shell.',
                  });
                  teardown('shell error');
                  browserWs.close(1011, 'Shell error');
                  return;
                }
                sshStream = stream;
                sendJsonFrame(browserWs, { type: 'ready', sshUser, siteName: ticket.siteName });

                stream.on('data', (chunk: Buffer) => {
                  sendJsonFrame(browserWs, { type: 'data', data: chunk.toString('utf8') });
                });
                stream.stderr.on('data', (chunk: Buffer) => {
                  sendJsonFrame(browserWs, { type: 'data', data: chunk.toString('utf8') });
                });
                stream.on('close', () => {
                  sendJsonFrame(browserWs, { type: 'exit', message: 'Remote shell exited.' });
                  teardown('shell exit');
                  if (browserWs.readyState === WebSocket.OPEN) browserWs.close(1000, 'Shell exited');
                });
              });
            });

            client.on('error', (err) => {
              sendJsonFrame(browserWs, {
                type: 'error',
                message: `SSH authentication/connection failed: ${err.message}`,
              });
              teardown(err.message);
              if (browserWs.readyState === WebSocket.OPEN) browserWs.close(1011, 'SSH error');
            });

            client.on('end', () => {
              teardown('SSH ended');
              if (browserWs.readyState === WebSocket.OPEN) browserWs.close(1000, 'SSH ended');
            });

            const cfg: ConnectConfig = {
              sock: tunnelDuplex,
              username: sshUser,
              readyTimeout: 15_000,
              keepaliveInterval: 15_000,
              keepaliveCountMax: 3,
              ...(authMethod === 'privateKey'
                ? { privateKey, ...(passphrase ? { passphrase } : {}) }
                : { password }),
            };
            try {
              client.connect(cfg);
            } catch (err) {
              sendJsonFrame(browserWs, {
                type: 'error',
                message: err instanceof Error ? err.message : 'Unable to start SSH handshake.',
              });
              teardown('connect throw');
              browserWs.close(1011, 'SSH connect error');
            }
          },
        });

        sendJsonFrame(browserWs, { type: 'status', message: `Opening reverse tunnel to ${ticket.siteName} sshd...` });
        sendJsonFrame(liveTunnel.ws, { type: 'tcp:open', chId: localChId, service: 'ssh' });
        return;
      }

      if (type === 'input' && sshStream) {
        const data = typeof msg.data === 'string' ? msg.data : '';
        if (data) sshStream.write(data);
        return;
      }

      if (type === 'resize' && sshStream) {
        const cols = Math.max(20, Math.min(400, Math.floor(Number(msg.cols) || 100)));
        const rows = Math.max(8, Math.min(120, Math.floor(Number(msg.rows) || 30)));
        sshStream.setWindow(rows, cols, 0, 0);
      }
    });

    browserWs.on('close', () => teardown('browser closed'));
    browserWs.on('error', () => teardown('browser ws error'));
  });

  // ============================================================================
  // Satellite-side Outbound Reverse Tunnel Client
  // ============================================================================
  let satWs: WebSocket | null = null;
  let satStatus: 'connected' | 'connecting' | 'disconnected' | 'error' | 'disabled' = 'disconnected';
  let satConnectedAt: string | null = null;
  let satLastError: string | null = null;
  let satReconnectTimer: NodeJS.Timeout | null = null;
  let satReconnectAttempt = 0;
  let satCurrentKey = '';
  const satActiveHttpReqs = new Map<string, http.ClientRequest>();
  const satActiveTcpSockets = new Map<string, net.Socket>();

  const cleanupSatelliteChannels = () => {
    for (const req of satActiveHttpReqs.values()) {
      try {
        req.destroy();
      } catch {
        // ignore
      }
    }
    satActiveHttpReqs.clear();
    for (const sock of satActiveTcpSockets.values()) {
      try {
        sock.destroy();
      } catch {
        // ignore
      }
    }
    satActiveTcpSockets.clear();
  };

  const sendSatelliteCaps = (ws: WebSocket) => {
    const target = deps.getLocalConsoleTarget();
    sendJsonFrame(ws, {
      type: 'caps',
      hostname: os.hostname(),
      platform: `${os.platform()}/${os.arch()}`,
      allowRemoteHttps: persisted.satelliteSettings.allowRemoteHttps,
      allowRemoteSsh: persisted.satelliteSettings.allowRemoteSsh,
      sshPort: persisted.satelliteSettings.sshPort,
      localConsolePort: target.port,
    });
  };

  const handleSatelliteInboundMessage = (ws: WebSocket, rawData: WebSocket.RawData) => {
    let msg: Record<string, unknown>;
    try {
      const text = typeof rawData === 'string' ? rawData : rawData.toString('utf8');
      msg = JSON.parse(text) as Record<string, unknown>;
    } catch {
      return;
    }
    const type = typeof msg.type === 'string' ? msg.type : '';

    if (type === 'ping') {
      sendJsonFrame(ws, { type: 'pong', ts: msg.ts ?? Date.now() });
      return;
    }

    if (type === 'http:req') {
      const chId = typeof msg.chId === 'string' ? msg.chId : '';
      if (!chId) return;
      if (!persisted.satelliteSettings.allowRemoteHttps || !deps.isModuleEnabled()) {
        sendJsonFrame(ws, {
          type: 'http:err',
          chId,
          message: 'Remote HTTPS Web Console access is disabled on this Satellite.',
        });
        return;
      }
      if (satActiveHttpReqs.size >= MAX_HTTP_CHANNELS_PER_SITE) {
        sendJsonFrame(ws, {
          type: 'http:err',
          chId,
          message: 'Satellite concurrent proxy limit reached.',
        });
        return;
      }

      const method =
        typeof msg.method === 'string' && /^[A-Z]{3,10}$/.test(msg.method) ? msg.method : 'GET';
      const reqPath =
        typeof msg.path === 'string' && msg.path.startsWith('/') ? msg.path : '/';
      const incomingHeaders =
        msg.headers && typeof msg.headers === 'object'
          ? (msg.headers as Record<string, string | string[]>)
          : {};
      const bodyBuf =
        typeof msg.body === 'string' && msg.body.length > 0
          ? Buffer.from(msg.body, 'base64')
          : Buffer.alloc(0);

      // Strictly target loopback 127.0.0.1 on this Satellite's own DVSwitch Console port (never external hosts)
      const localTarget = deps.getLocalConsoleTarget();
      const headers: Record<string, string | string[]> = {};
      for (const [k, v] of Object.entries(incomingHeaders)) {
        const low = k.toLowerCase();
        if (HOP_BY_HOP_HEADERS.has(low) || low === 'accept-encoding') continue;
        headers[k] = v;
      }
      headers['host'] = `127.0.0.1:${localTarget.port}`;
      headers['accept-encoding'] = 'identity';
      if (bodyBuf.length > 0) {
        headers['content-length'] = String(bodyBuf.length);
      }

      const requestFn = localTarget.protocol === 'https' ? https.request : http.request;
      const localReq = requestFn(
        {
          hostname: '127.0.0.1',
          port: localTarget.port,
          path: reqPath,
          method,
          headers,
          ...(localTarget.protocol === 'https' ? { rejectUnauthorized: false } : {}),
        },
        (localRes) => {
          sendJsonFrame(ws, {
            type: 'http:head',
            chId,
            statusCode: localRes.statusCode ?? 200,
            headers: localRes.headers,
          });
          localRes.on('data', (chunk: Buffer) => {
            for (let offset = 0; offset < chunk.length; offset += CHUNK_SIZE_BYTES) {
              const slice = chunk.subarray(offset, offset + CHUNK_SIZE_BYTES);
              sendJsonFrame(ws, {
                type: 'http:chunk',
                chId,
                data: slice.toString('base64'),
              });
            }
          });
          localRes.on('end', () => {
            satActiveHttpReqs.delete(chId);
            sendJsonFrame(ws, { type: 'http:end', chId });
          });
          localRes.on('error', (err) => {
            satActiveHttpReqs.delete(chId);
            sendJsonFrame(ws, { type: 'http:err', chId, message: err.message });
          });
        }
      );

      localReq.on('error', (err) => {
        satActiveHttpReqs.delete(chId);
        sendJsonFrame(ws, {
          type: 'http:err',
          chId,
          message: `Local console unreachable on 127.0.0.1:${localTarget.port}: ${err.message}`,
        });
      });

      satActiveHttpReqs.set(chId, localReq);
      if (bodyBuf.length > 0) localReq.write(bodyBuf);
      localReq.end();
      return;
    }

    if (type === 'http:abort') {
      const chId = typeof msg.chId === 'string' ? msg.chId : '';
      const req = satActiveHttpReqs.get(chId);
      if (req) {
        satActiveHttpReqs.delete(chId);
        req.destroy();
      }
      return;
    }

    if (type === 'tcp:open') {
      const chId = typeof msg.chId === 'string' ? msg.chId : '';
      if (!chId) return;
      if (msg.service !== 'ssh' || !persisted.satelliteSettings.allowRemoteSsh || !deps.isModuleEnabled()) {
        sendJsonFrame(ws, {
          type: 'tcp:close',
          chId,
          reason: 'Remote SSH access is disabled on this Satellite.',
        });
        return;
      }
      if (satActiveTcpSockets.size >= MAX_SSH_CHANNELS_PER_SITE) {
        sendJsonFrame(ws, {
          type: 'tcp:close',
          chId,
          reason: 'Satellite concurrent SSH limit reached.',
        });
        return;
      }

      // Strictly connect ONLY to loopback 127.0.0.1:<configured sshPort> (prevents network pivoting/SSRF)
      const sshPort = normalizeSshPort(persisted.satelliteSettings.sshPort, 22);
      const sock = net.createConnection({ host: '127.0.0.1', port: sshPort });
      satActiveTcpSockets.set(chId, sock);

      sock.on('connect', () => {
        sendJsonFrame(ws, { type: 'tcp:ready', chId });
      });
      sock.on('data', (chunk: Buffer) => {
        for (let offset = 0; offset < chunk.length; offset += CHUNK_SIZE_BYTES) {
          const slice = chunk.subarray(offset, offset + CHUNK_SIZE_BYTES);
          sendJsonFrame(ws, {
            type: 'tcp:data',
            chId,
            data: slice.toString('base64'),
          });
        }
      });
      sock.on('error', (err) => {
        satActiveTcpSockets.delete(chId);
        sendJsonFrame(ws, {
          type: 'tcp:close',
          chId,
          reason: `Local sshd (127.0.0.1:${sshPort}) error: ${err.message}`,
        });
      });
      sock.on('close', () => {
        if (satActiveTcpSockets.has(chId)) {
          satActiveTcpSockets.delete(chId);
          sendJsonFrame(ws, { type: 'tcp:close', chId });
        }
      });
      return;
    }

    if (type === 'tcp:data') {
      const chId = typeof msg.chId === 'string' ? msg.chId : '';
      const sock = satActiveTcpSockets.get(chId);
      if (!sock || sock.destroyed) return;
      const dataB64 = typeof msg.data === 'string' ? msg.data : '';
      if (dataB64) sock.write(Buffer.from(dataB64, 'base64'));
      return;
    }

    if (type === 'tcp:close') {
      const chId = typeof msg.chId === 'string' ? msg.chId : '';
      const sock = satActiveTcpSockets.get(chId);
      if (sock) {
        satActiveTcpSockets.delete(chId);
        sock.destroy();
      }
    }
  };

  const disconnectSatelliteTunnel = (nextStatus: typeof satStatus = 'disconnected') => {
    if (satReconnectTimer) {
      clearTimeout(satReconnectTimer);
      satReconnectTimer = null;
    }
    satCurrentKey = '';
    if (satWs) {
      const old = satWs;
      satWs = null;
      try {
        old.close(1000, 'Reconfiguring');
      } catch {
        // ignore
      }
    }
    cleanupSatelliteChannels();
    satStatus = nextStatus;
    satConnectedAt = null;
  };

  const reconcileTunnelClient = () => {
    const syncInfo = deps.getSyncInfo();
    if (!deps.isModuleEnabled()) {
      disconnectSatelliteTunnel('disabled');
      return;
    }
    if (syncInfo.mode !== 'satellite') {
      disconnectSatelliteTunnel('disconnected');
      return;
    }
    if (!syncInfo.primaryUrl || !syncInfo.pairingToken) {
      disconnectSatelliteTunnel('disconnected');
      satLastError = 'Configure Primary Console URL and Pairing Token in Master & Remote Sync.';
      return;
    }

    const wsUrl = toWebSocketUrl(syncInfo.primaryUrl);
    if (!wsUrl) {
      disconnectSatelliteTunnel('error');
      satLastError = 'Invalid Primary Console URL.';
      return;
    }

    const targetKey = `${wsUrl}|${syncInfo.pairingToken}|${syncInfo.allowSelfSignedTls}`;
    if (satWs && satCurrentKey === targetKey && (satWs.readyState === WebSocket.OPEN || satWs.readyState === WebSocket.CONNECTING)) {
      if (satWs.readyState === WebSocket.OPEN) {
        sendSatelliteCaps(satWs);
      }
      return;
    }

    disconnectSatelliteTunnel('connecting');
    satCurrentKey = targetKey;
    satLastError = null;

    try {
      const ws = new WebSocket(wsUrl, {
        headers: {
          Authorization: `Bearer ${syncInfo.pairingToken}`,
        },
        rejectUnauthorized: !syncInfo.allowSelfSignedTls,
        handshakeTimeout: 12_000,
      });
      satWs = ws;

      ws.on('open', () => {
        if (satWs !== ws) return;
        satStatus = 'connected';
        satConnectedAt = new Date().toISOString();
        satLastError = null;
        satReconnectAttempt = 0;
        const localTarget = deps.getLocalConsoleTarget();
        sendJsonFrame(ws, {
          type: 'hello',
          hostname: os.hostname(),
          platform: `${os.platform()}/${os.arch()}`,
          allowRemoteHttps: persisted.satelliteSettings.allowRemoteHttps,
          allowRemoteSsh: persisted.satelliteSettings.allowRemoteSsh,
          sshPort: persisted.satelliteSettings.sshPort,
          localConsolePort: localTarget.port,
        });
        pushAudit('INFO', `Connected outbound reverse tunnel to Primary (${syncInfo.primaryUrl}).`);
      });

      ws.on('message', (data) => {
        if (satWs !== ws) return;
        handleSatelliteInboundMessage(ws, data);
      });

      ws.on('error', (err) => {
        if (satWs !== ws) return;
        satLastError = err.message;
        satStatus = 'error';
      });

      ws.on('close', (code, reasonBuf) => {
        if (satWs !== ws) return;
        satWs = null;
        satConnectedAt = null;
        cleanupSatelliteChannels();
        const reasonText = reasonBuf?.toString('utf8') || `code ${code}`;
        satStatus = code === 1008 ? 'error' : 'disconnected';
        if (code === 1008) {
          satLastError = `Primary rejected reverse tunnel (${reasonText}). Verify Pairing Token.`;
        }
        const delayMs = Math.min(30_000, 3_000 * Math.pow(1.6, Math.min(satReconnectAttempt, 6)));
        satReconnectAttempt += 1;
        satReconnectTimer = setTimeout(() => {
          satReconnectTimer = null;
          reconcileTunnelClient();
        }, delayMs);
        satReconnectTimer.unref?.();
      });
    } catch (err) {
      satStatus = 'error';
      satLastError = err instanceof Error ? err.message : 'Unable to connect reverse tunnel.';
    }
  };

  // ============================================================================
  // Admin REST API Routes (/api/remote-control/*)
  // ============================================================================
  const requireAdmin = (req: express.Request, res: express.Response): RemoteControlAuthSession | null => {
    const session = deps.getSession(req);
    if (!session) {
      res.status(401).json({ error: 'Authentication required.' });
      return null;
    }
    if (session.role !== 'admin') {
      res.status(403).json({ error: 'Administrator access required for Remote Control.' });
      return null;
    }
    return session;
  };

  app.get('/api/remote-control/status', (req, res) => {
    if (!requireAdmin(req, res)) return;
    const syncInfo = deps.getSyncInfo();
    const sites: RemoteControlSiteEntry[] = syncInfo.sites.map((site) => {
      const tunnel = activeTunnels.get(site.siteId);
      const nodeNumbers = Array.from(
        new Set([
          ...site.discoveredNodes.map((n) => n.node),
          ...site.manualNodes.map((n) => n.node),
        ])
      ).filter(Boolean);
      return {
        siteId: site.siteId,
        siteName: site.siteName,
        syncOnline: site.online,
        tunnelConnected: Boolean(tunnel && tunnel.ws.readyState === WebSocket.OPEN),
        tunnelConnectedAt: tunnel?.connectedAt ?? null,
        lastHeartbeatAt: site.lastSeen,
        remoteHostname: tunnel?.hostname ?? null,
        remotePlatform: tunnel?.platform ?? null,
        allowRemoteHttps: tunnel ? tunnel.allowRemoteHttps : false,
        allowRemoteSsh: tunnel ? tunnel.allowRemoteSsh : false,
        sshPort: tunnel?.sshPort ?? 22,
        localConsolePort: tunnel?.localConsolePort ?? null,
        activeHttpChannels: tunnel?.httpChannels.size ?? 0,
        activeSshSessions: tunnel?.tcpChannels.size ?? 0,
        nodeCount: nodeNumbers.length,
        nodeNumbers,
      };
    });

    const response: RemoteControlStatusResponse = {
      mode: syncInfo.mode,
      moduleEnabled: deps.isModuleEnabled(),
      hostMode: deps.isLiveMode() ? 'live-debian' : 'workbench',
      sites,
      satelliteTunnel: {
        status: satStatus,
        primaryUrl: syncInfo.primaryUrl,
        assignedSiteName: syncInfo.assignedSiteName,
        connectedAt: satConnectedAt,
        lastError: satLastError,
        activeHttpChannels: satActiveHttpReqs.size,
        activeSshSessions: satActiveTcpSockets.size,
        settings: { ...persisted.satelliteSettings },
      },
      auditLog: auditLog.slice(0, 40),
    };
    res.json(response);
  });

  app.put('/api/remote-control/satellite-settings', (req, res) => {
    const admin = requireAdmin(req, res);
    if (!admin) return;
    const body = req.body as Partial<RemoteControlSatelliteSettings>;
    if (typeof body.allowRemoteHttps === 'boolean') {
      persisted.satelliteSettings.allowRemoteHttps = body.allowRemoteHttps;
    }
    if (typeof body.allowRemoteSsh === 'boolean') {
      persisted.satelliteSettings.allowRemoteSsh = body.allowRemoteSsh;
    }
    if (body.sshPort !== undefined) {
      const p = Number(body.sshPort);
      if (!Number.isInteger(p) || p < 1 || p > 65535) {
        res.status(400).json({ error: 'SSH port must be a valid TCP port (1–65535).' });
        return;
      }
      persisted.satelliteSettings.sshPort = p;
    }
    saveState();
    pushAudit(
      'INFO',
      `Updated Satellite remote access settings by ${admin.username} (HTTPS: ${
        persisted.satelliteSettings.allowRemoteHttps ? 'on' : 'off'
      }, SSH: ${persisted.satelliteSettings.allowRemoteSsh ? 'on' : 'off'}, sshd port ${
        persisted.satelliteSettings.sshPort
      }).`
    );
    if (satWs && satWs.readyState === WebSocket.OPEN) {
      sendSatelliteCaps(satWs);
    }
    res.json({ ok: true, settings: persisted.satelliteSettings });
  });

  app.post('/api/remote-control/satellite/reconnect', (req, res) => {
    if (!requireAdmin(req, res)) return;
    disconnectSatelliteTunnel('connecting');
    satReconnectAttempt = 0;
    reconcileTunnelClient();
    res.json({ ok: true, status: satStatus });
  });

  app.post('/api/remote-control/sites/:siteId/https-session', (req, res) => {
    const admin = requireAdmin(req, res);
    if (!admin) return;
    if (!deps.isModuleEnabled()) {
      res.status(403).json({ error: 'Remote Control module is disabled.' });
      return;
    }
    const siteId = String(req.params.siteId ?? '').trim();
    if (!SAFE_SITE_ID_RE.test(siteId)) {
      res.status(400).json({ error: 'Invalid Satellite site ID.' });
      return;
    }
    const tunnel = activeTunnels.get(siteId);
    if (!tunnel || tunnel.ws.readyState !== WebSocket.OPEN) {
      res.status(503).json({ error: 'Satellite reverse tunnel is not currently connected.' });
      return;
    }
    if (!tunnel.allowRemoteHttps) {
      res.status(403).json({ error: `Remote HTTPS Web Console is disabled on "${tunnel.siteName}".` });
      return;
    }
    const adminToken = deps.getSessionToken(req);
    if (!adminToken) {
      res.status(401).json({ error: 'Missing active admin session token.' });
      return;
    }

    const ticket = crypto.randomBytes(24).toString('hex');
    oneTimeTickets.set(ticket, {
      kind: 'https',
      siteId: tunnel.siteId,
      siteName: tunnel.siteName,
      adminToken,
      adminUsername: admin.username,
      expiresAt: Date.now() + ONE_TIME_TICKET_TTL_MS,
    });

    const proxyPath = `/remote-proxy/${encodeURIComponent(tunnel.siteId)}/`;
    pushAudit('INFO', `Issued remote HTTPS console ticket for "${tunnel.siteName}" to ${admin.username}.`, {
      siteId: tunnel.siteId,
      siteName: tunnel.siteName,
    });
    res.json({
      ok: true,
      siteId: tunnel.siteId,
      siteName: tunnel.siteName,
      proxyPath,
      launchUrl: `${proxyPath}?rc_ticket=${encodeURIComponent(ticket)}`,
      expiresInSec: Math.round(ONE_TIME_TICKET_TTL_MS / 1000),
    });
  });

  app.post('/api/remote-control/sites/:siteId/ssh-ticket', (req, res) => {
    const admin = requireAdmin(req, res);
    if (!admin) return;
    if (!deps.isModuleEnabled()) {
      res.status(403).json({ error: 'Remote Control module is disabled.' });
      return;
    }
    const siteId = String(req.params.siteId ?? '').trim();
    if (!SAFE_SITE_ID_RE.test(siteId)) {
      res.status(400).json({ error: 'Invalid Satellite site ID.' });
      return;
    }
    const tunnel = activeTunnels.get(siteId);
    if (!tunnel || tunnel.ws.readyState !== WebSocket.OPEN) {
      res.status(503).json({ error: 'Satellite reverse tunnel is not currently connected.' });
      return;
    }
    if (!tunnel.allowRemoteSsh) {
      res.status(403).json({ error: `Remote SSH is disabled on "${tunnel.siteName}".` });
      return;
    }
    const adminToken = deps.getSessionToken(req);
    if (!adminToken) {
      res.status(401).json({ error: 'Missing active admin session token.' });
      return;
    }

    const ticket = crypto.randomBytes(24).toString('hex');
    oneTimeTickets.set(ticket, {
      kind: 'ssh',
      siteId: tunnel.siteId,
      siteName: tunnel.siteName,
      adminToken,
      adminUsername: admin.username,
      expiresAt: Date.now() + ONE_TIME_TICKET_TTL_MS,
    });

    res.json({
      ok: true,
      siteId: tunnel.siteId,
      siteName: tunnel.siteName,
      ticket,
      wsPath: `/ws/remote-ssh?ticket=${encodeURIComponent(ticket)}`,
      expiresInSec: Math.round(ONE_TIME_TICKET_TTL_MS / 1000),
    });
  });

  app.post('/api/remote-control/sites/:siteId/disconnect', (req, res) => {
    const admin = requireAdmin(req, res);
    if (!admin) return;
    const siteId = String(req.params.siteId ?? '').trim();
    const tunnel = activeTunnels.get(siteId);
    if (!tunnel) {
      res.json({ ok: true, disconnected: false });
      return;
    }
    try {
      tunnel.ws.close(1000, 'Disconnected by Primary Admin');
    } catch {
      // ignore
    }
    cleanupTunnelSession(siteId, tunnel.ws, `Closed by ${admin.username}`);
    res.json({ ok: true, disconnected: true });
  });

  // ============================================================================
  // Reverse HTTPS Proxy Middleware (/remote-proxy/:siteId/*)
  // ============================================================================
  app.use('/remote-proxy/:siteId', async (req, res) => {
    if (!deps.isModuleEnabled()) {
      res.status(403).type('text/plain').send('Remote Control module is disabled.');
      return;
    }
    const siteId = String(req.params.siteId ?? '').trim();
    if (!SAFE_SITE_ID_RE.test(siteId)) {
      sendProxyError(req, res, 400, 'Invalid Satellite site ID.');
      return;
    }

    const prefix = `/remote-proxy/${siteId}`;
    const cookieName = `dvswitch_rc_${siteId}`;

    // Handle one-time ticket exchange -> HttpOnly scoped proxy cookie -> clean 302 redirect
    const rawTicket = typeof req.query.rc_ticket === 'string' ? req.query.rc_ticket.trim() : '';
    if (rawTicket) {
      const ticketObj = oneTimeTickets.get(rawTicket);
      oneTimeTickets.delete(rawTicket);
      if (
        !ticketObj ||
        ticketObj.kind !== 'https' ||
        ticketObj.siteId !== siteId ||
        ticketObj.expiresAt <= Date.now() ||
        !deps.isSessionActive(ticketObj.adminToken)
      ) {
        sendProxyError(req, res, 401, 'Remote Console launch ticket is invalid or expired.');
        return;
      }

      const cookieId = crypto.randomBytes(24).toString('hex');
      proxySessions.set(cookieId, {
        cookieId,
        siteId,
        adminToken: ticketObj.adminToken,
        adminUsername: ticketObj.adminUsername,
        createdAt: Date.now(),
        expiresAt: Date.now() + PROXY_SESSION_TTL_MS,
      });

      const isSecure = req.secure || req.headers['x-forwarded-proto'] === 'https';
      const cookieParts = [
        `${cookieName}=${cookieId}`,
        `Path=${prefix}`,
        'HttpOnly',
        `Max-Age=${Math.floor(PROXY_SESSION_TTL_MS / 1000)}`,
      ];
      if (isSecure) {
        cookieParts.push('Secure', 'SameSite=None', 'Partitioned');
      } else {
        cookieParts.push('SameSite=Lax');
      }
      res.setHeader('Set-Cookie', cookieParts.join('; '));
      res.redirect(302, `${prefix}/`);
      return;
    }

    // Verify scoped proxy session cookie
    const cookies = parseCookies(req.headers.cookie);
    const cookieVal = cookies[cookieName];
    const proxySession = cookieVal ? proxySessions.get(cookieVal) : undefined;
    if (
      !proxySession ||
      proxySession.siteId !== siteId ||
      proxySession.expiresAt <= Date.now() ||
      !deps.isSessionActive(proxySession.adminToken)
    ) {
      sendProxyError(
        req,
        res,
        401,
        'Remote Console session expired or unauthorized. Relaunch from the Remote Control tab.'
      );
      return;
    }

    // Enforce same-origin check on cookie-authenticated state-changing requests
    if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method.toUpperCase())) {
      const originHeader = typeof req.headers.origin === 'string' ? req.headers.origin.trim() : '';
      if (originHeader) {
        const expectedHost = String(req.headers['x-forwarded-host'] || req.headers.host || '')
          .split(',')[0]
          .trim()
          .toLowerCase();
        let originHost = '';
        try {
          originHost = new URL(originHeader).host.toLowerCase();
        } catch {
          originHost = '';
        }
        if (!originHost || !expectedHost || originHost !== expectedHost) {
          sendProxyError(req, res, 403, 'Cross-origin request rejected.');
          return;
        }
      }
    }

    const tunnel = activeTunnels.get(siteId);
    if (!tunnel || tunnel.ws.readyState !== WebSocket.OPEN) {
      sendProxyError(req, res, 503, 'Satellite reverse tunnel is currently offline.');
      return;
    }
    if (!tunnel.allowRemoteHttps) {
      sendProxyError(req, res, 403, 'Remote HTTPS Web Console is disabled on this Satellite.');
      return;
    }
    if (tunnel.httpChannels.size >= MAX_HTTP_CHANNELS_PER_SITE) {
      sendProxyError(req, res, 503, 'Too many concurrent proxy requests to this Satellite.');
      return;
    }

    let bodyBuf: Buffer;
    try {
      bodyBuf = await collectRequestBody(req, MAX_HTTP_BODY_BYTES);
    } catch (err) {
      sendProxyError(req, res, 413, err instanceof Error ? err.message : 'Payload too large.');
      return;
    }

    const chId = `http_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
    const forwardPath = req.url && req.url.startsWith('/') ? req.url : `/${req.url || ''}`;

    // Strip the Primary's internal proxy cookie before forwarding to Satellite
    const fwdHeaders: Record<string, string | string[]> = {};
    for (const [k, v] of Object.entries(req.headers)) {
      if (v === undefined) continue;
      const low = k.toLowerCase();
      if (HOP_BY_HOP_HEADERS.has(low)) continue;
      if (low === 'cookie') {
        const cleaned = String(v)
          .split(';')
          .map((c) => c.trim())
          .filter((c) => c && !c.startsWith(`${cookieName}=`))
          .join('; ');
        if (cleaned) fwdHeaders['cookie'] = cleaned;
        continue;
      }
      fwdHeaders[k] = v;
    }

    const timer = setTimeout(() => {
      const pending = tunnel.httpChannels.get(chId);
      if (!pending || pending.ended) return;
      pending.ended = true;
      tunnel.httpChannels.delete(chId);
      sendJsonFrame(tunnel.ws, { type: 'http:abort', chId });
      if (!res.headersSent && !res.writableEnded) {
        sendProxyError(req, res, 504, 'Satellite proxy request timed out.');
      } else if (!res.writableEnded) {
        res.end();
      }
    }, HTTP_PROXY_TIMEOUT_MS);

    const pending: PendingHttpResponse = {
      chId,
      siteId,
      req,
      res,
      prefix,
      startedAt: Date.now(),
      timer,
      headersSent: false,
      isHtml: false,
      isJs: false,
      isSse: false,
      statusCode: 200,
      responseHeaders: {},
      bufferedChunks: [],
      bufferedBytes: 0,
      ended: false,
    };

    tunnel.httpChannels.set(chId, pending);

    req.on('close', () => {
      if (!pending.ended) {
        pending.ended = true;
        clearTimeout(pending.timer);
        tunnel.httpChannels.delete(chId);
        sendJsonFrame(tunnel.ws, { type: 'http:abort', chId });
      }
    });

    const sent = sendJsonFrame(tunnel.ws, {
      type: 'http:req',
      chId,
      method: req.method,
      path: forwardPath,
      headers: fwdHeaders,
      ...(bodyBuf.length > 0 ? { body: bodyBuf.toString('base64') } : {}),
    });

    if (!sent) {
      pending.ended = true;
      clearTimeout(pending.timer);
      tunnel.httpChannels.delete(chId);
      sendProxyError(req, res, 503, 'Failed to transmit request over Satellite reverse tunnel.');
    }
  });

  // ============================================================================
  // HTTP/HTTPS Upgrade Dispatcher (Shares Port 3000 & Custom HTTPS Port)
  // ============================================================================
  const attachToServer = (server: http.Server | https.Server) => {
    if (attachedServers.has(server)) return;
    attachedServers.add(server);

    server.on('upgrade', (req, socket, head) => {
      let pathname = '';
      let searchParams: URLSearchParams;
      try {
        const parsed = new URL(req.url || '/', 'http://127.0.0.1');
        pathname = parsed.pathname;
        searchParams = parsed.searchParams;
      } catch {
        return;
      }

      if (pathname === '/ws/remote-tunnel') {
        if (!deps.isModuleEnabled()) {
          socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
          socket.destroy();
          return;
        }
        const authHeader = typeof req.headers.authorization === 'string' ? req.headers.authorization : '';
        const match = authHeader.match(/^Bearer\s+(.+)$/i);
        const token = (match?.[1] || '').trim();
        const site = token ? deps.authenticateSatelliteToken(token) : null;
        if (!site) {
          socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
          socket.destroy();
          return;
        }
        (req as unknown as { __rcSite?: { siteId: string; siteName: string } }).__rcSite = site;
        tunnelWss.handleUpgrade(req, socket, head, (ws) => {
          tunnelWss.emit('connection', ws, req);
        });
        return;
      }

      if (pathname === '/ws/remote-ssh') {
        if (!deps.isModuleEnabled()) {
          socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
          socket.destroy();
          return;
        }
        const rawTicket = (searchParams.get('ticket') || '').trim();
        const ticketObj = rawTicket ? oneTimeTickets.get(rawTicket) : undefined;
        if (rawTicket) oneTimeTickets.delete(rawTicket);
        if (
          !ticketObj ||
          ticketObj.kind !== 'ssh' ||
          ticketObj.expiresAt <= Date.now() ||
          !deps.isSessionActive(ticketObj.adminToken)
        ) {
          socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
          socket.destroy();
          return;
        }
        (req as unknown as { __rcTicket?: OneTimeTicket }).__rcTicket = ticketObj;
        sshBrowserWss.handleUpgrade(req, socket, head, (ws) => {
          sshBrowserWss.emit('connection', ws, req);
        });
      }
    });
  };

  // Start outbound Satellite tunnel automatically shortly after boot if in Satellite mode
  const bootTimer = setTimeout(() => {
    reconcileTunnelClient();
  }, 2500);
  bootTimer.unref?.();

  return {
    attachToServer,
    reconcileTunnelClient,
    revokeSessionsForAdminToken: (adminToken: string) => {
      for (const [k, ps] of proxySessions.entries()) {
        if (ps.adminToken === adminToken) proxySessions.delete(k);
      }
      for (const [k, t] of oneTimeTickets.entries()) {
        if (t.adminToken === adminToken) oneTimeTickets.delete(k);
      }
    },
    shutdown: () => {
      clearInterval(heartbeatTimer);
      disconnectSatelliteTunnel('disconnected');
      for (const [siteId, session] of activeTunnels.entries()) {
        try {
          session.ws.close(1001, 'Server shutting down');
        } catch {
          // ignore
        }
        cleanupTunnelSession(siteId, session.ws, 'Server shutting down');
      }
      tunnelWss.close();
      sshBrowserWss.close();
    },
  };
}
