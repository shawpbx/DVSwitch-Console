import crypto from 'node:crypto';
import dgram from 'node:dgram';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import express, { type Request, type Response, type Router } from 'express';
import {
  detectPrimaryLocalIp,
  scrapeDockerRadioContainers,
  scrapeLocalHostConfigs,
  type DockerRadioContainer,
  type ScrapedHostConfig,
} from './configParser';
import { detectFleetConflicts } from './conflictEngine';
import type {
  BeaconNetworkStatus,
  BeaconRfConfig,
  FleetSnapshot,
  ManualBeaconOverride,
  NodeBeacon,
  PeerHealthState,
} from './types';

export const BEACON_DEFAULT_MULTICAST_GROUP = '239.255.42.99';
export const BEACON_DEFAULT_UDP_PORT = 49888;
export const BEACON_BROADCAST_INTERVAL_MS = 10_000;
export const BEACON_DELAYED_AFTER_MS = 20_000;
export const BEACON_STALE_AFTER_MS = 30_000;
export const BEACON_EXPIRE_AFTER_MS = 60_000;
export const BEACON_RESCRAPE_INTERVAL_MS = 30_000;

const MAX_UDP_PACKET_BYTES = 16_384;
const MAX_TRACKED_PEERS = 256;
const MAX_SSE_CLIENTS = 64;
const BEACON_OVERRIDE_FILENAME = 'node-beacon.json';

export interface HostEnrichmentData {
  callsign?: string;
  nodeId?: string;
  dmrId?: string;
  dmrSsid?: string;
  software?: string[];
  activeModes?: string[];
  rf?: Partial<BeaconRfConfig>;
  ports?: Record<string, number | string>;
  webUiUrl?: string;
  siteNote?: string;
  ipAddress?: string;
}

export interface BeaconDaemonOptions {
  dataDir: string;
  multicastGroup?: string;
  udpPort?: number;
  useBroadcast?: boolean;
  webUiPort?: number;
  requireAuth?: (req: Request, res: Response) => boolean;
  isDemoMode?: () => boolean;
  getHostEnrichment?: () => HostEnrichmentData | null;
  appendLog?: (unit: string, level: 'info' | 'warn' | 'error', message: string) => void;
}

export interface BeaconDaemonController {
  router: Router;
  getSnapshot: () => FleetSnapshot;
  rescanNow: () => Promise<FleetSnapshot>;
  shutdown: () => void;
}

export function sanitizeHttpUrl(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 240) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
    return parsed.toString().replace(/\/$/, '');
  } catch {
    return '';
  }
}

function sanitizeShortString(raw: unknown, maxLen: number): string {
  if (typeof raw !== 'string') return '';
  return raw.replace(/[\r\n\t\0]/g, ' ').trim().slice(0, maxLen);
}

function sanitizeFreq(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === '') return null;
  const n = typeof raw === 'number' ? raw : Number(String(raw).trim());
  if (!Number.isFinite(n) || n <= 0) return null;
  const mhz = n >= 1_000_000 ? n / 1_000_000 : n;
  if (mhz < 1 || mhz > 10_000) return null;
  return Number(mhz.toFixed(5));
}

function sanitizePortsMap(raw: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  let count = 0;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (count >= 48) break;
    const key = sanitizeShortString(k, 40).replace(/[^a-zA-Z0-9._-]/g, '_');
    const port = typeof v === 'number' ? v : Number(String(v).trim());
    if (key && Number.isInteger(port) && port >= 1 && port <= 65535) {
      out[key] = port;
      count += 1;
    }
  }
  return out;
}

function sanitizeStringArray(raw: unknown, maxItems: number, maxLen: number): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    if (out.length >= maxItems) break;
    const clean = sanitizeShortString(item, maxLen);
    if (clean && !seen.has(clean)) {
      seen.add(clean);
      out.push(clean);
    }
  }
  return out;
}

function sanitizeOverride(raw: unknown): ManualBeaconOverride {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const obj = raw as Record<string, unknown>;
  const override: ManualBeaconOverride = {};
  if (typeof obj.enabled === 'boolean') override.enabled = obj.enabled;
  const callsign = sanitizeShortString(obj.callsign, 16).toUpperCase();
  if (callsign) override.callsign = callsign;
  const nodeId = sanitizeShortString(obj.nodeId, 24);
  if (nodeId) override.nodeId = nodeId;
  const dmrId = sanitizeShortString(obj.dmrId, 10).replace(/\D/g, '').slice(0, 7);
  if (dmrId) override.dmrId = dmrId;
  const dmrSsid = sanitizeShortString(obj.dmrSsid, 4).replace(/\D/g, '').slice(0, 2);
  if (dmrSsid) override.dmrSsid = dmrSsid;
  if ('rxFreqMhz' in obj) override.rxFreqMhz = sanitizeFreq(obj.rxFreqMhz);
  if ('txFreqMhz' in obj) override.txFreqMhz = sanitizeFreq(obj.txFreqMhz);
  const toneOrCc = sanitizeShortString(obj.toneOrCc, 24);
  if (toneOrCc) override.toneOrCc = toneOrCc;
  if (Array.isArray(obj.activeModes)) {
    override.activeModes = sanitizeStringArray(obj.activeModes, 12, 16).map((m) => m.toUpperCase());
  }
  if (obj.extraPorts && typeof obj.extraPorts === 'object') {
    override.extraPorts = sanitizePortsMap(obj.extraPorts);
  }
  const webUiUrl = sanitizeHttpUrl(obj.webUiUrl);
  if (webUiUrl) override.webUiUrl = webUiUrl;
  const siteNote = sanitizeShortString(obj.siteNote, 160);
  if (siteNote) override.siteNote = siteNote;
  override.updatedAt = new Date().toISOString();
  return override;
}

function sanitizeIncomingBeacon(raw: unknown, rinfoAddress: string): NodeBeacon | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const instanceId = sanitizeShortString(obj.instanceId, 64);
  if (!instanceId) return null;

  const rfObj = obj.rf && typeof obj.rf === 'object' ? (obj.rf as Record<string, unknown>) : {};
  const rxFreqMhz = sanitizeFreq(rfObj.rxFreqMhz);
  const txFreqMhz = sanitizeFreq(rfObj.txFreqMhz);
  const toneOrCc = sanitizeShortString(rfObj.toneOrCc, 24) || null;

  const ipCandidate = sanitizeShortString(obj.ipAddress, 64);
  const ipAddress = /^(\d{1,3}\.){3}\d{1,3}$/.test(ipCandidate) ? ipCandidate : rinfoAddress;

  const uptimeRaw = Number(obj.uptimeSec);
  const uptimeSec = Number.isFinite(uptimeRaw) && uptimeRaw >= 0 ? Math.floor(uptimeRaw) : 0;

  return {
    instanceId,
    nodeId: sanitizeShortString(obj.nodeId, 24) || 'UNASSIGNED',
    callsign: (sanitizeShortString(obj.callsign, 16) || 'NOCALL').toUpperCase(),
    dmrId: sanitizeShortString(obj.dmrId, 10).replace(/\D/g, '').slice(0, 7) || undefined,
    dmrSsid: sanitizeShortString(obj.dmrSsid, 4).replace(/\D/g, '').slice(0, 2) || undefined,
    hostname: sanitizeShortString(obj.hostname, 64) || ipAddress,
    ipAddress,
    software: sanitizeStringArray(obj.software, 12, 32),
    rf: { rxFreqMhz, txFreqMhz, toneOrCc },
    activeModes: sanitizeStringArray(obj.activeModes, 12, 16).map((m) => m.toUpperCase()),
    ports: sanitizePortsMap(obj.ports),
    webUiUrl: sanitizeHttpUrl(obj.webUiUrl),
    siteNote: sanitizeShortString(obj.siteNote, 160) || undefined,
    containerName: sanitizeShortString(obj.containerName, 64) || undefined,
    uptimeSec,
    lastSeen: Date.now(),
    source: 'multicast',
  };
}

function resolveConfinedOverridePath(dataDir: string): string {
  const baseDir = path.resolve(dataDir);
  const target = path.resolve(baseDir, BEACON_OVERRIDE_FILENAME);
  if (!target.startsWith(baseDir + path.sep)) {
    throw new Error('Override config path escaped base data directory');
  }
  return target;
}

function computePeerHealth(ageMs: number): PeerHealthState {
  if (ageMs > BEACON_STALE_AFTER_MS) return 'stale';
  if (ageMs > BEACON_DELAYED_AFTER_MS) return 'delayed';
  return 'active';
}

export function createBeaconDaemon(options: BeaconDaemonOptions): BeaconDaemonController {
  const multicastGroup =
    options.multicastGroup?.trim() ||
    process.env.BEACON_MULTICAST_GROUP?.trim() ||
    BEACON_DEFAULT_MULTICAST_GROUP;

  const udpPort = (() => {
    const raw = options.udpPort ?? Number(process.env.BEACON_PORT || BEACON_DEFAULT_UDP_PORT);
    return Number.isInteger(raw) && raw >= 1024 && raw <= 65535 ? raw : BEACON_DEFAULT_UDP_PORT;
  })();

  const useBroadcast =
    options.useBroadcast ??
    String(process.env.BEACON_USE_BROADCAST || '').toLowerCase() === 'true';

  const webUiPort = options.webUiPort ?? (Number(process.env.BEACON_HTTP_PORT || process.env.PORT) || 3099);
  const overridePath = resolveConfinedOverridePath(options.dataDir);
  const selfInstanceId = crypto.randomUUID();
  const startedAtMs = Date.now();

  let overrideConfig: ManualBeaconOverride = {};
  let lastScrapedHost: ScrapedHostConfig = {
    callsign: null,
    nodeIds: [],
    dmrId: null,
    dmrSsid: null,
    software: [],
    activeModes: [],
    rf: { rxFreqMhz: null, txFreqMhz: null, toneOrCc: null },
    ports: {},
    scrapedSources: [],
  };
  let lastDockerState: { available: boolean; containers: DockerRadioContainer[] } = {
    available: false,
    containers: [],
  };
  const localContainerIds = new Set<string>();

  const peers = new Map<string, NodeBeacon>();
  const sseClients = new Set<Response>();

  const networkStatus: BeaconNetworkStatus = {
    transport: useBroadcast ? 'broadcast' : 'multicast',
    multicastGroup,
    udpPort,
    bound: false,
    localIp: detectPrimaryLocalIp(),
    broadcastIntervalSec: Math.round(BEACON_BROADCAST_INTERVAL_MS / 1000),
    staleAfterSec: Math.round(BEACON_STALE_AFTER_MS / 1000),
    expireAfterSec: Math.round(BEACON_EXPIRE_AFTER_MS / 1000),
    packetsSent: 0,
    packetsReceived: 0,
    dockerSocketAvailable: false,
    dockerContainersDetected: 0,
    scrapedSources: [],
    lastError: null,
  };

  let lastSseSignature = '';
  let socket: dgram.Socket | null = null;
  let closed = false;

  const log = (level: 'info' | 'warn' | 'error', msg: string) => {
    options.appendLog?.('radio-beacon', level, msg);
  };

  async function loadOverrideFromDisk(): Promise<void> {
    try {
      const raw = await fs.readFile(overridePath, 'utf8');
      const parsed = JSON.parse(raw);
      overrideConfig = sanitizeOverride(parsed);
    } catch {
      overrideConfig = {};
    }
  }

  async function saveOverrideToDisk(next: ManualBeaconOverride): Promise<void> {
    const tmpPath = `${overridePath}.tmp.${process.pid}`;
    await fs.mkdir(path.dirname(overridePath), { recursive: true });
    await fs.writeFile(tmpPath, JSON.stringify(next, null, 2) + '\n', 'utf8');
    await fs.rename(tmpPath, overridePath);
  }

  function buildLocalBeacon(): NodeBeacon {
    const enrichment = options.getHostEnrichment?.() ?? null;
    const localIp = enrichment?.ipAddress || detectPrimaryLocalIp();
    networkStatus.localIp = localIp;

    const softwareSet = new Set<string>([
      ...lastScrapedHost.software,
      ...(enrichment?.software ?? []),
    ]);
    if (softwareSet.size === 0) softwareSet.add('Radio-Beacon');

    const modesSet = new Set<string>([
      ...lastScrapedHost.activeModes,
      ...(enrichment?.activeModes ?? []),
    ]);

    const ports: Record<string, number> = {
      ...lastScrapedHost.ports,
    };
    if (enrichment?.ports) {
      for (const [k, v] of Object.entries(enrichment.ports)) {
        const num = typeof v === 'number' ? v : Number(v);
        if (Number.isInteger(num) && num >= 1 && num <= 65535) {
          ports[k] = num;
        }
      }
    }
    if (overrideConfig.extraPorts) {
      Object.assign(ports, overrideConfig.extraPorts);
    }

    const callsign =
      overrideConfig.callsign ||
      lastScrapedHost.callsign ||
      enrichment?.callsign ||
      os.hostname().toUpperCase().slice(0, 12);

    const nodeId =
      overrideConfig.nodeId ||
      lastScrapedHost.nodeIds[0] ||
      enrichment?.nodeId ||
      'LOCAL';

    const dmrId = overrideConfig.dmrId || lastScrapedHost.dmrId || enrichment?.dmrId || undefined;
    const dmrSsid = overrideConfig.dmrSsid || lastScrapedHost.dmrSsid || enrichment?.dmrSsid || undefined;

    const rxFreqMhz =
      overrideConfig.rxFreqMhz !== undefined
        ? overrideConfig.rxFreqMhz
        : lastScrapedHost.rf.rxFreqMhz ?? enrichment?.rf?.rxFreqMhz ?? null;

    const txFreqMhz =
      overrideConfig.txFreqMhz !== undefined
        ? overrideConfig.txFreqMhz
        : lastScrapedHost.rf.txFreqMhz ?? enrichment?.rf?.txFreqMhz ?? rxFreqMhz;

    const toneOrCc =
      overrideConfig.toneOrCc ||
      lastScrapedHost.rf.toneOrCc ||
      enrichment?.rf?.toneOrCc ||
      null;

    const activeModes =
      overrideConfig.activeModes && overrideConfig.activeModes.length > 0
        ? overrideConfig.activeModes
        : Array.from(modesSet);

    const webUiUrl =
      overrideConfig.webUiUrl ||
      sanitizeHttpUrl(enrichment?.webUiUrl) ||
      `http://${localIp}:${webUiPort}`;

    const siteNote = overrideConfig.siteNote || enrichment?.siteNote || undefined;

    return {
      instanceId: selfInstanceId,
      nodeId,
      callsign,
      dmrId,
      dmrSsid,
      hostname: os.hostname(),
      ipAddress: localIp,
      software: Array.from(softwareSet),
      rf: { rxFreqMhz, txFreqMhz, toneOrCc },
      activeModes,
      ports,
      webUiUrl,
      siteNote,
      uptimeSec: Math.floor((Date.now() - startedAtMs) / 1000),
      lastSeen: Date.now(),
      source: 'local',
    };
  }

  function buildContainerBeacons(localBeacon: NodeBeacon): NodeBeacon[] {
    const out: NodeBeacon[] = [];
    const seenIds = new Set<string>();

    for (const c of lastDockerState.containers) {
      const containerInstanceId = `docker-${selfInstanceId.slice(0, 8)}-${c.containerId}`;
      seenIds.add(containerInstanceId);
      out.push({
        instanceId: containerInstanceId,
        nodeId: c.nodeId || c.containerName,
        callsign: c.callsign || localBeacon.callsign,
        dmrId: c.dmrId || undefined,
        dmrSsid: c.dmrSsid || undefined,
        hostname: `${os.hostname()} (${c.containerName})`,
        ipAddress: localBeacon.ipAddress,
        software: c.software,
        rf: c.rf,
        activeModes: c.activeModes,
        ports: c.ports,
        webUiUrl: c.webUiUrl || localBeacon.webUiUrl,
        siteNote: c.siteNote || `DockStar container: ${c.image}`,
        containerName: c.containerName,
        uptimeSec: localBeacon.uptimeSec,
        lastSeen: Date.now(),
        source: 'docker',
      });
    }

    // Remove stale local container beacons that stopped running
    for (const prevId of localContainerIds) {
      if (!seenIds.has(prevId)) {
        peers.delete(prevId);
      }
    }
    localContainerIds.clear();
    for (const id of seenIds) localContainerIds.add(id);

    return out;
  }

  function getSnapshot(): FleetSnapshot {
    const now = Date.now();
    const localNode = peers.get(selfInstanceId) ?? buildLocalBeacon();
    if (!peers.has(selfInstanceId)) {
      peers.set(selfInstanceId, localNode);
    }

    const peerList = Array.from(peers.values())
      .map((p) => {
        const isSelf = p.instanceId === selfInstanceId;
        const ageMs = isSelf ? 0 : Math.max(0, now - p.lastSeen);
        return {
          ...p,
          health: isSelf ? ('active' as PeerHealthState) : computePeerHealth(ageMs),
          ageSec: Math.round(ageMs / 1000),
          isSelf,
        };
      })
      .sort((a, b) => {
        if (a.isSelf !== b.isSelf) return a.isSelf ? -1 : 1;
        return a.hostname.localeCompare(b.hostname) || a.nodeId.localeCompare(b.nodeId);
      });

    const conflicts = detectFleetConflicts(peerList);

    return {
      localNode,
      peers: peerList,
      conflicts,
      override: overrideConfig,
      network: { ...networkStatus },
      updatedAt: now,
    };
  }

  function pushSseUpdate(force = false): void {
    if (sseClients.size === 0) return;
    const snap = getSnapshot();
    const sig = JSON.stringify({
      peers: snap.peers.map((p) => [
        p.instanceId,
        p.nodeId,
        p.callsign,
        p.ipAddress,
        p.health,
        p.rf,
        p.ports,
        p.activeModes,
        p.software,
        p.siteNote,
        p.webUiUrl,
        p.simulated,
      ]),
      conflicts: snap.conflicts.map((c) => c.id),
      net: [snap.network.transport, snap.network.bound, snap.network.packetsSent, snap.network.packetsReceived],
    });
    if (!force && sig === lastSseSignature) return;
    lastSseSignature = sig;

    const payload = `event: fleet\ndata: ${JSON.stringify(snap)}\n\n`;
    for (const client of sseClients) {
      try {
        client.write(payload);
      } catch {
        sseClients.delete(client);
      }
    }
  }

  function sendBeaconPacket(beacon: NodeBeacon): void {
    if (!socket || !networkStatus.bound || closed) return;
    const wire = {
      instanceId: beacon.instanceId,
      nodeId: beacon.nodeId,
      callsign: beacon.callsign,
      dmrId: beacon.dmrId,
      dmrSsid: beacon.dmrSsid,
      hostname: beacon.hostname,
      ipAddress: beacon.ipAddress,
      software: beacon.software,
      rf: beacon.rf,
      activeModes: beacon.activeModes,
      ports: beacon.ports,
      webUiUrl: beacon.webUiUrl,
      siteNote: beacon.siteNote,
      containerName: beacon.containerName,
      uptimeSec: beacon.uptimeSec,
      lastSeen: beacon.lastSeen,
    };
    const buf = Buffer.from(JSON.stringify(wire), 'utf8');
    if (buf.byteLength > MAX_UDP_PACKET_BYTES) return;

    const targetAddr =
      networkStatus.transport === 'broadcast' ? '255.255.255.255' : multicastGroup;

    socket.send(buf, 0, buf.byteLength, udpPort, targetAddr, (err) => {
      if (err) {
        networkStatus.lastError = `UDP send failed (${targetAddr}:${udpPort}): ${err.message}`;
      } else {
        networkStatus.packetsSent += 1;
        if (networkStatus.lastError?.startsWith('UDP send failed')) {
          networkStatus.lastError = null;
        }
      }
    });
  }

  async function refreshScrapedConfigs(): Promise<void> {
    const [hostCfg, dockerRes] = await Promise.all([
      scrapeLocalHostConfigs(),
      scrapeDockerRadioContainers(networkStatus.localIp),
    ]);
    lastScrapedHost = hostCfg;
    lastDockerState = dockerRes;
    networkStatus.scrapedSources = hostCfg.scrapedSources;
    networkStatus.dockerSocketAvailable = dockerRes.available;
    networkStatus.dockerContainersDetected = dockerRes.containers.length;
  }

  function updateLocalAndBroadcast(): void {
    const localBeacon = buildLocalBeacon();
    peers.set(selfInstanceId, localBeacon);
    sendBeaconPacket(localBeacon);

    const containerBeacons = buildContainerBeacons(localBeacon);
    for (const cb of containerBeacons) {
      peers.set(cb.instanceId, cb);
      sendBeaconPacket(cb);
    }

    // Keep healthy simulated peers fresh unless explicitly simulating delay/stale
    const now = Date.now();
    for (const peer of peers.values()) {
      if (peer.simulated && now - peer.lastSeen < BEACON_DELAYED_AFTER_MS) {
        peer.lastSeen = now;
        peer.uptimeSec += Math.round(BEACON_BROADCAST_INTERVAL_MS / 1000);
      }
    }

    pushSseUpdate();
  }

  function prunePeers(): void {
    const now = Date.now();
    let changed = false;

    for (const [id, peer] of peers.entries()) {
      if (id === selfInstanceId || localContainerIds.has(id) || peer.simulated) continue;
      if (now - peer.lastSeen > BEACON_EXPIRE_AFTER_MS) {
        peers.delete(id);
        changed = true;
      }
    }

    pushSseUpdate(changed);
  }

  function initUdpSocket(): void {
    try {
      const sock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
      socket = sock;

      sock.on('error', (err) => {
        networkStatus.lastError = err.message;
        networkStatus.bound = false;
        networkStatus.transport = 'local-only';
        log('warn', `UDP beacon socket error on port ${udpPort}: ${err.message}`);
      });

      sock.on('message', (msg, rinfo) => {
        if (msg.byteLength > MAX_UDP_PACKET_BYTES) return;
        let parsed: unknown;
        try {
          parsed = JSON.parse(msg.toString('utf8'));
        } catch {
          return;
        }
        const incoming = sanitizeIncomingBeacon(parsed, rinfo.address);
        if (!incoming) return;
        if (incoming.instanceId === selfInstanceId || localContainerIds.has(incoming.instanceId)) {
          return;
        }
        if (!peers.has(incoming.instanceId) && peers.size >= MAX_TRACKED_PEERS) {
          return;
        }
        peers.set(incoming.instanceId, incoming);
        networkStatus.packetsReceived += 1;
        pushSseUpdate(true);
      });

      sock.on('listening', () => {
        networkStatus.bound = true;
        networkStatus.lastError = null;
        try {
          sock.setBroadcast(true);
        } catch {
          // Ignore broadcast socket option failures on restricted kernels
        }

        if (!useBroadcast) {
          try {
            sock.setMulticastTTL(1);
            sock.setMulticastLoopback(true);
            sock.addMembership(multicastGroup);
            networkStatus.transport = 'multicast';
            log('info', `UDP beacon listening on multicast ${multicastGroup}:${udpPort}`);
          } catch (err) {
            networkStatus.transport = 'broadcast';
            networkStatus.lastError = `Multicast join failed; using subnet broadcast (${(err as Error).message})`;
            log('warn', networkStatus.lastError);
          }
        } else {
          networkStatus.transport = 'broadcast';
          log('info', `UDP beacon listening in subnet broadcast mode on port ${udpPort}`);
        }

        updateLocalAndBroadcast();
      });

      sock.bind(udpPort);
    } catch (err) {
      networkStatus.bound = false;
      networkStatus.transport = 'local-only';
      networkStatus.lastError = `UDP bind failed: ${(err as Error).message}`;
      log('warn', networkStatus.lastError);
    }
  }

  function createSimulatedPeer(body: Record<string, unknown>): NodeBeacon {
    const local = getSnapshot().localNode;
    const preset = sanitizeShortString(body.preset, 32).toLowerCase();
    const now = Date.now();
    const ageOffsetSec = Math.max(0, Math.min(55, Number(body.ageSec) || 0));
    const simId = `sim-${crypto.randomUUID().slice(0, 8)}`;

    // Derive a sibling LAN IP for remote peer presets
    const ipParts = local.ipAddress.split('.');
    const lastOctet = Number(ipParts[3]) || 50;
    const siblingOctet = lastOctet >= 240 ? 42 : lastOctet + 7 + (peers.size % 15);
    const siblingIp =
      ipParts.length === 4 ? `${ipParts[0]}.${ipParts[1]}.${ipParts[2]}.${siblingOctet}` : '192.168.1.57';

    const localPortEntries = Object.entries(local.ports);
    const primaryLocalPort =
      Number(local.ports.iax2) ||
      (localPortEntries.length > 0 ? Number(localPortEntries[0][1]) : 4569) ||
      4569;

    const baseRx = local.rf.rxFreqMhz ?? 438.8;
    const baseTx = local.rf.txFreqMhz ?? baseRx;
    const baseTone = local.rf.toneOrCc ?? 'CC1';

    let peer: NodeBeacon;

    if (preset === 'host-port') {
      peer = {
        instanceId: simId,
        nodeId: '20802',
        callsign: `${local.callsign.replace(/[^A-Z0-9]/g, '').slice(0, 6) || 'W1AW'}-DOCK`,
        hostname: `${local.hostname} (dockstar-node2)`,
        ipAddress: local.ipAddress, // Same host IP -> Critical host port collision
        software: ['DockStar', 'ASL3'],
        rf: { rxFreqMhz: 446.5, txFreqMhz: 446.5, toneOrCc: 'PL 100.0' },
        activeModes: ['ASL3', 'FM'],
        ports: { iax2: primaryLocalPort, usrp_rx: 34001 },
        webUiUrl: `http://${local.ipAddress}:3099`,
        siteNote: 'Simulated DockStar container colliding on host port',
        containerName: 'dockstar-asl-20802',
        uptimeSec: 1842,
        lastSeen: now - ageOffsetSec * 1000,
        source: 'simulated',
        simulated: true,
      };
    } else if (preset === 'lan-nat') {
      peer = {
        instanceId: simId,
        nodeId: '54120',
        callsign: 'K1LAB',
        hostname: 'pi-shack-hotspot',
        ipAddress: siblingIp,
        software: ['ASL3', 'DVSwitch'],
        rf: { rxFreqMhz: 441.25, txFreqMhz: 446.25, toneOrCc: 'CC3' },
        activeModes: ['ASL3', 'DMR'],
        ports: { iax2: 4569, dmr_master: 62031 },
        webUiUrl: `http://${siblingIp}:3099`,
        siteNote: 'Simulated shack node overlapping external NAT port 4569',
        uptimeSec: 14210,
        lastSeen: now - ageOffsetSec * 1000,
        source: 'simulated',
        simulated: true,
      };
    } else if (preset === 'rf-proximity') {
      const samePair = Boolean(body.exactRfMatch);
      const offsetMhz = samePair ? 0 : 0.0125; // +12.5 kHz adjacent-channel splatter
      peer = {
        instanceId: simId,
        nodeId: '58910',
        callsign: 'N0HOT',
        hostname: 'mmdvm-bench-pi',
        ipAddress: siblingIp,
        software: ['MMDVMHost'],
        rf: {
          rxFreqMhz: Number((baseRx + offsetMhz).toFixed(5)),
          txFreqMhz: Number((baseTx + offsetMhz).toFixed(5)),
          toneOrCc: baseTone,
        },
        activeModes: ['DMR', 'YSF'],
        ports: { mmdvm_dmr: 62032 },
        webUiUrl: `http://${siblingIp}:8080`,
        siteNote: samePair
          ? 'Simulated co-channel hotspot with matching frequency & Color Code'
          : 'Simulated bench hotspot +12.5 kHz adjacent to local RF channel',
        uptimeSec: 6320,
        lastSeen: now - ageOffsetSec * 1000,
        source: 'simulated',
        simulated: true,
      };
    } else if (preset === 'duplicate-node') {
      peer = {
        instanceId: simId,
        nodeId: local.nodeId !== 'LOCAL' && local.nodeId !== 'UNASSIGNED' ? local.nodeId : '20801',
        callsign: local.callsign,
        dmrId: local.dmrId || '3100001',
        dmrSsid: local.dmrSsid || '01',
        hostname: 'pi-portable-backup',
        ipAddress: siblingIp,
        software: ['ASL3', 'DVSwitch'],
        rf: { rxFreqMhz: 433.45, txFreqMhz: 433.45, toneOrCc: 'CC7' },
        activeModes: ['ASL3', 'DMR'],
        ports: { iax2: 4570 },
        webUiUrl: `http://${siblingIp}:3099`,
        siteNote: 'Simulated backup SD card booting duplicate Node ID / DMR SSID',
        uptimeSec: 420,
        lastSeen: now - ageOffsetSec * 1000,
        source: 'simulated',
        simulated: true,
      };
    } else if (preset === 'delayed') {
      peer = {
        instanceId: simId,
        nodeId: '61204',
        callsign: 'W7GTR',
        hostname: 'garage-uhf-node',
        ipAddress: siblingIp,
        software: ['ASL3'],
        rf: { rxFreqMhz: 446.1, txFreqMhz: 446.1, toneOrCc: 'PL 123.0' },
        activeModes: ['ASL3', 'FM'],
        ports: { iax2: 4571, webui: 3099 },
        webUiUrl: `http://${siblingIp}:3099`,
        siteNote: 'Simulated Wi-Fi edge node with >20s heartbeat delay',
        uptimeSec: 92400,
        lastSeen: now - 24_000,
        source: 'simulated',
        simulated: true,
      };
    } else {
      // Custom or clean peer
      const customPorts = sanitizePortsMap(body.ports);
      const cleanIp = sanitizeShortString(body.ipAddress, 64);
      const validIp = /^(\d{1,3}\.){3}\d{1,3}$/.test(cleanIp) ? cleanIp : siblingIp;
      peer = {
        instanceId: simId,
        nodeId: sanitizeShortString(body.nodeId, 24) || String(51000 + (peers.size % 899)),
        callsign: (sanitizeShortString(body.callsign, 16) || 'W2SIM').toUpperCase(),
        dmrId: sanitizeShortString(body.dmrId, 10).replace(/\D/g, '').slice(0, 7) || undefined,
        dmrSsid: sanitizeShortString(body.dmrSsid, 4).replace(/\D/g, '').slice(0, 2) || undefined,
        hostname: sanitizeShortString(body.hostname, 64) || `sim-node-${peers.size + 1}`,
        ipAddress: validIp,
        software:
          Array.isArray(body.software) && body.software.length > 0
            ? sanitizeStringArray(body.software, 8, 24)
            : ['MMDVMHost', 'DVSwitch'],
        rf: {
          rxFreqMhz: sanitizeFreq(body.rxFreqMhz) ?? 446.525,
          txFreqMhz: sanitizeFreq(body.txFreqMhz) ?? sanitizeFreq(body.rxFreqMhz) ?? 446.525,
          toneOrCc: sanitizeShortString(body.toneOrCc, 24) || 'CC2',
        },
        activeModes:
          Array.isArray(body.activeModes) && body.activeModes.length > 0
            ? sanitizeStringArray(body.activeModes, 8, 16).map((m) => m.toUpperCase())
            : ['DMR', 'YSF'],
        ports: Object.keys(customPorts).length > 0 ? customPorts : { dmr_rx: 62035, webui: 3099 },
        webUiUrl: sanitizeHttpUrl(body.webUiUrl) || `http://${validIp}:3099`,
        siteNote: sanitizeShortString(body.siteNote, 160) || 'Simulated LAN peer',
        uptimeSec: 3600,
        lastSeen: now - ageOffsetSec * 1000,
        source: 'simulated',
        simulated: true,
      };
    }

    peers.set(peer.instanceId, peer);
    pushSseUpdate(true);
    return peer;
  }

  // Bootstrap initial state
  void (async () => {
    await loadOverrideFromDisk();
    await refreshScrapedConfigs();
    const localBeacon = buildLocalBeacon();
    peers.set(selfInstanceId, localBeacon);
    for (const cb of buildContainerBeacons(localBeacon)) {
      peers.set(cb.instanceId, cb);
    }
    initUdpSocket();
  })();

  const heartbeatTimer = setInterval(() => {
    updateLocalAndBroadcast();
  }, BEACON_BROADCAST_INTERVAL_MS);

  const rescrapeTimer = setInterval(() => {
    void refreshScrapedConfigs().then(() => updateLocalAndBroadcast());
  }, BEACON_RESCRAPE_INTERVAL_MS);

  const pruneTimer = setInterval(() => {
    prunePeers();
  }, 2_000);

  const sseKeepaliveTimer = setInterval(() => {
    for (const client of sseClients) {
      try {
        client.write(': keepalive\n\n');
      } catch {
        sseClients.delete(client);
      }
    }
  }, 15_000);

  // Express Router
  const router = express.Router();

  const checkMutationAuth = (req: Request, res: Response): boolean => {
    if (options.requireAuth && !options.requireAuth(req, res)) return false;
    return true;
  };

  router.get('/status', (_req, res) => {
    res.json(getSnapshot());
  });

  router.get('/stream', (req, res) => {
    if (sseClients.size >= MAX_SSE_CLIENTS) {
      res.status(503).json({ error: 'Too many active fleet telemetry stream clients' });
      return;
    }

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    sseClients.add(res);
    const snap = getSnapshot();
    res.write(`event: fleet\ndata: ${JSON.stringify(snap)}\n\n`);

    req.on('close', () => {
      sseClients.delete(res);
    });
  });

  router.get('/override', (_req, res) => {
    res.json({ override: overrideConfig, path: BEACON_OVERRIDE_FILENAME });
  });

  router.put('/override', async (req, res) => {
    if (!checkMutationAuth(req, res)) return;
    if (options.isDemoMode?.()) {
      res.status(403).json({ error: 'Manual beacon overrides are disabled in read-only demo mode.' });
      return;
    }
    try {
      const next = sanitizeOverride(req.body);
      await saveOverrideToDisk(next);
      overrideConfig = next;
      updateLocalAndBroadcast();
      log('info', `Updated local beacon override (${BEACON_OVERRIDE_FILENAME})`);
      res.json({ ok: true, override: overrideConfig, snapshot: getSnapshot() });
    } catch (err) {
      res.status(500).json({ error: `Failed to save ${BEACON_OVERRIDE_FILENAME}: ${(err as Error).message}` });
    }
  });

  router.delete('/override', async (req, res) => {
    if (!checkMutationAuth(req, res)) return;
    if (options.isDemoMode?.()) {
      res.status(403).json({ error: 'Manual beacon overrides are disabled in read-only demo mode.' });
      return;
    }
    try {
      overrideConfig = {};
      await fs.unlink(overridePath).catch(() => undefined);
      updateLocalAndBroadcast();
      log('info', `Cleared local beacon override (${BEACON_OVERRIDE_FILENAME})`);
      res.json({ ok: true, snapshot: getSnapshot() });
    } catch (err) {
      res.status(500).json({ error: `Failed to clear override: ${(err as Error).message}` });
    }
  });

  router.post('/rescan', async (req, res) => {
    if (!checkMutationAuth(req, res)) return;
    await refreshScrapedConfigs();
    updateLocalAndBroadcast();
    res.json({ ok: true, snapshot: getSnapshot() });
  });

  router.post('/simulate', (req, res) => {
    if (!checkMutationAuth(req, res)) return;
    if (peers.size >= MAX_TRACKED_PEERS) {
      res.status(400).json({ error: 'Maximum tracked peer capacity reached' });
      return;
    }
    const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const peer = createSimulatedPeer(body);
    log('info', `Injected simulated fleet peer ${peer.callsign} (${peer.nodeId}) @ ${peer.ipAddress}`);
    res.json({ ok: true, peer, snapshot: getSnapshot() });
  });

  router.delete('/simulate/:instanceId', (req, res) => {
    if (!checkMutationAuth(req, res)) return;
    const id = sanitizeShortString(req.params.instanceId, 64);
    const existing = peers.get(id);
    if (!existing || !existing.simulated) {
      res.status(404).json({ error: 'Simulated peer not found' });
      return;
    }
    peers.delete(id);
    pushSseUpdate(true);
    res.json({ ok: true, snapshot: getSnapshot() });
  });

  router.delete('/simulate', (req, res) => {
    if (!checkMutationAuth(req, res)) return;
    let removed = 0;
    for (const [id, peer] of peers.entries()) {
      if (peer.simulated) {
        peers.delete(id);
        removed += 1;
      }
    }
    pushSseUpdate(true);
    res.json({ ok: true, removed, snapshot: getSnapshot() });
  });

  const rescanNow = async (): Promise<FleetSnapshot> => {
    await refreshScrapedConfigs();
    updateLocalAndBroadcast();
    return getSnapshot();
  };

  const shutdown = () => {
    closed = true;
    clearInterval(heartbeatTimer);
    clearInterval(rescrapeTimer);
    clearInterval(pruneTimer);
    clearInterval(sseKeepaliveTimer);
    for (const client of sseClients) {
      try {
        client.end();
      } catch {
        // ignore
      }
    }
    sseClients.clear();
    if (socket) {
      try {
        socket.close();
      } catch {
        // ignore
      }
      socket = null;
    }
  };

  return {
    router,
    getSnapshot,
    rescanNow,
    shutdown,
  };
}
