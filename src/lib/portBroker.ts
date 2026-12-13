import crypto from 'node:crypto';
import fs from 'node:fs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import express, { type Request, type Response, type Router } from 'express';
import type {
  AllStarConfig,
  AnalogReflectorConfig,
  BridgeConfig,
  DemoServerConfig,
  EnabledModulesConfig,
  InstallerOptions,
  PbxConfig,
  PortBrokerAllocateRequest,
  PortBrokerAllocateResult,
  PortBrokerAllocation,
  PortBrokerCheckResult,
  PortBrokerConflict,
  PortBrokerExternalSocket,
  PortBrokerPoolSummary,
  PortBrokerReservation,
  PortBrokerSnapshot,
  PortOwnerCategory,
  PortProtocol,
  Qx18bConfig,
  ReflectorInstance,
  ServiceUnit,
  SslProxyConfig,
  WebPyucConfig,
} from '../types/dvswitch.ts';
import {
  getAnalogBridgeUnitName,
  getBridgeInstanceSlug,
  getDmrLocalPort,
  getNxdnGatewayUnitName,
  getNxdnInstancePorts,
  getP25GatewayUnitName,
  getP25InstancePorts,
  getReflectorServiceUnit,
  getWebPyucStackPorts,
  getYsfGatewayUnitName,
  getYsfInstancePorts,
} from './generators.ts';

const execFileAsync = promisify(execFile);

const MAX_PERSISTED_RESERVATIONS = 256;
const HOST_SCAN_CACHE_TTL_MS = 2_000;

const VALID_CATEGORIES = new Set<Exclude<PortOwnerCategory, 'system'>>([
  'bridge',
  'web-pyuc',
  'gateway',
  'reflector',
  'analog-reflector',
  'allstar',
  'pbx',
  'console',
  'plugin',
  'custom',
]);

export interface PortBrokerPoolDefinition {
  id: string;
  label: string;
  protocol: PortProtocol;
  rangeStart: number;
  rangeEnd: number;
  description: string;
}

export const PORT_BROKER_POOLS: readonly PortBrokerPoolDefinition[] = [
  {
    id: 'md380-emu',
    label: 'md380-emu Vocoders',
    protocol: 'UDP',
    rangeStart: 2470,
    rangeEnd: 2499,
    description: 'Dedicated per-instance md380-emu AMBE vocoder UDP ports (2470–2499).',
  },
  {
    id: 'usrp',
    label: 'USRP Audio Links',
    protocol: 'UDP',
    rangeStart: 32000,
    rangeEnd: 35999,
    description: 'AllStarLink chan_usrp, Analog_Bridge, and Web pyUC USRP TX/RX pairs.',
  },
  {
    id: 'tlv',
    label: 'DVSwitch TLV Streams',
    protocol: 'UDP',
    rangeStart: 31000,
    rangeEnd: 39999,
    description: 'Analog_Bridge <-> MMDVM_Bridge / STFU internal TLV voice & metadata ports.',
  },
  {
    id: 'reflectors',
    label: 'DVReflectors (YSF/P25/NXDN)',
    protocol: 'UDP',
    rangeStart: 41000,
    rangeEnd: 42999,
    description: 'Hosted YSFReflector, P25Reflector, and NXDNReflector public listener ports.',
  },
  {
    id: 'plugins-udp',
    label: 'Plugin & Custom UDP Pool',
    protocol: 'UDP',
    rangeStart: 45000,
    rangeEnd: 49999,
    description: 'Collision-free dynamic UDP pool for plugins, gateways, and custom modules.',
  },
  {
    id: 'web-tcp',
    label: 'Web, Proxy & API TCP Pool',
    protocol: 'TCP',
    rangeStart: 8080,
    rangeEnd: 8999,
    description: 'Console HTTP/HTTPS, Analog_Reflector WebRTC/hUC, Demo Server, and plugin TCP services.',
  },
];

export interface PortBrokerStateDeps {
  isLiveHost: () => boolean;
  isDemoMode: () => boolean;
  getBridges: () => BridgeConfig[];
  getWebPyuc: () => WebPyucConfig | undefined;
  getAllstar: () => AllStarConfig;
  getAnalogReflector: () => AnalogReflectorConfig;
  getReflectors: () => ReflectorInstance[];
  getInstaller: () => InstallerOptions;
  getModules: () => EnabledModulesConfig;
  getSslProxy: () => SslProxyConfig;
  getDemoServer: () => DemoServerConfig;
  getQx18b: () => Qx18bConfig | undefined;
  getPbxConfig?: () => PbxConfig | null;
  getServices: () => ServiceUnit[];
  getReservations: () => PortBrokerReservation[];
  setReservations: (next: PortBrokerReservation[]) => void;
  persistState: (reason: string) => void;
  appendLog: (unit: string, level: 'INFO' | 'WARN' | 'ERROR', message: string) => void;
  requireAdminSession: (req: Request, res: Response) => boolean;
  getSessionUsername: (req: Request) => string;
}

export interface PortBrokerHandle {
  router: Router;
  getSnapshot: (opts?: { forceHostScan?: boolean }) => Promise<PortBrokerSnapshot>;
  checkPort: (opts: {
    port: number;
    protocol: PortProtocol;
    ignoreOwnerId?: string;
    includeHostScan?: boolean;
  }) => Promise<PortBrokerCheckResult>;
  allocatePort: (
    req: PortBrokerAllocateRequest,
    requestedBy?: string
  ) => Promise<PortBrokerAllocateResult>;
  findNextFreePort: (opts: {
    protocol: PortProtocol;
    startPort: number;
    endPort?: number;
    step?: number;
    ignoreOwnerId?: string;
    includeHostScan?: boolean;
  }) => Promise<number | null>;
  releaseReservation: (id: string) => boolean;
  releaseOwner: (ownerId: string, role?: string) => number;
  getOccupiedPorts: (protocol: PortProtocol, ignoreOwnerId?: string) => Set<number>;
}

function cleanText(val: unknown, maxLen: number, fallback = ''): string {
  if (typeof val !== 'string') return fallback;
  return val
    .replace(/[\r\n\x00-\x1f\x7f]/g, '')
    .trim()
    .slice(0, maxLen);
}

function cleanOwnerId(val: unknown): string {
  if (typeof val !== 'string') return '';
  return val
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._:@/-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
}

function parseProtocol(val: unknown): PortProtocol | null {
  const s = typeof val === 'string' ? val.trim().toUpperCase() : '';
  if (s === 'UDP' || s === 'TCP') return s;
  return null;
}

function parseCategory(val: unknown): Exclude<PortOwnerCategory, 'system'> {
  const s = typeof val === 'string' ? val.trim().toLowerCase() : '';
  if (VALID_CATEGORIES.has(s as Exclude<PortOwnerCategory, 'system'>)) {
    return s as Exclude<PortOwnerCategory, 'system'>;
  }
  return 'plugin';
}

function parseValidPort(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === '') return null;
  const n = typeof raw === 'number' ? raw : Number(String(raw).trim());
  if (!Number.isInteger(n) || n < 1 || n > 65535) return null;
  return n;
}

export function sanitizePortReservations(raw: unknown): PortBrokerReservation[] {
  if (!Array.isArray(raw)) return [];
  const result: PortBrokerReservation[] = [];
  const seenIds = new Set<string>();

  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const port = parseValidPort(obj.port);
    const protocol = parseProtocol(obj.protocol);
    const ownerId = cleanOwnerId(obj.ownerId);
    const role = cleanText(obj.role, 80);
    if (!port || !protocol || !ownerId || !role) continue;

    const rawId = cleanText(obj.id, 64);
    const id = rawId && !seenIds.has(rawId) ? rawId : `lease-${crypto.randomBytes(6).toString('hex')}`;
    seenIds.add(id);

    result.push({
      id,
      port,
      protocol,
      ownerId,
      ownerName: cleanText(obj.ownerName, 80, ownerId) || ownerId,
      ownerCategory: parseCategory(obj.ownerCategory),
      role,
      unit: cleanText(obj.unit, 80) || undefined,
      notes: cleanText(obj.notes, 200) || undefined,
      createdAt:
        typeof obj.createdAt === 'string' && !Number.isNaN(Date.parse(obj.createdAt))
          ? obj.createdAt
          : new Date().toISOString(),
      createdBy: cleanText(obj.createdBy, 64) || undefined,
    });

    if (result.length >= MAX_PERSISTED_RESERVATIONS) break;
  }

  return result;
}

function parseSsOutput(raw: string, protocol: PortProtocol): PortBrokerExternalSocket[] {
  const entries: PortBrokerExternalSocket[] = [];
  for (const rawLine of raw.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const cols = line.split(/\s+/);
    const localField = cols[3];
    if (!localField) continue;
    const lastColon = localField.lastIndexOf(':');
    if (lastColon < 0) continue;
    const portStr = localField.slice(lastColon + 1).trim();
    if (!/^\d+$/.test(portStr)) continue;
    const port = Number(portStr);
    if (!Number.isInteger(port) || port < 1 || port > 65535) continue;

    const rest = cols.slice(5).join(' ');
    const procMatch = rest.match(/\("([^"]+)",pid=(\d+)/);
    const processName = procMatch ? procMatch[1] : 'system';
    const pid = procMatch ? Number(procMatch[2]) : null;
    entries.push({
      port,
      protocol,
      processName,
      pid: Number.isFinite(pid) ? pid : null,
      localAddress: localField,
    });
  }
  return entries;
}

function scanProcNetSockets(protocol: PortProtocol): PortBrokerExternalSocket[] {
  const files =
    protocol === 'UDP'
      ? ['/proc/net/udp', '/proc/net/udp6']
      : ['/proc/net/tcp', '/proc/net/tcp6'];
  const found: PortBrokerExternalSocket[] = [];
  for (const filePath of files) {
    try {
      if (!fs.existsSync(filePath)) continue;
      const content = fs.readFileSync(filePath, 'utf8');
      const lines = content.split(/\r?\n/).slice(1);
      for (const rawLine of lines) {
        const cols = rawLine.trim().split(/\s+/);
        if (cols.length < 4) continue;
        // For TCP, only include LISTEN sockets (state 0x0A)
        if (protocol === 'TCP' && cols[3]?.toUpperCase() !== '0A') continue;
        const localAddr = cols[1];
        const colonIdx = localAddr.lastIndexOf(':');
        if (colonIdx < 0) continue;
        const port = parseInt(localAddr.slice(colonIdx + 1), 16);
        if (!Number.isInteger(port) || port < 1 || port > 65535) continue;
        found.push({
          port,
          protocol,
          processName: 'host socket',
          pid: null,
          localAddress: filePath.endsWith('6') ? `[::]:${port}` : `0.0.0.0:${port}`,
        });
      }
    } catch {
      // Non-fatal on restricted environments
    }
  }
  return found;
}

export function createPortBroker(deps: PortBrokerStateDeps): PortBrokerHandle {
  let hostSocketCache: { scannedAt: number; sockets: PortBrokerExternalSocket[] } | null = null;

  async function scanHostSockets(force = false): Promise<PortBrokerExternalSocket[]> {
    if (!deps.isLiveHost()) return [];
    const now = Date.now();
    if (!force && hostSocketCache && now - hostSocketCache.scannedAt < HOST_SCAN_CACHE_TTL_MS) {
      return hostSocketCache.sockets;
    }

    const byKey = new Map<string, PortBrokerExternalSocket>();

    // 1. Prefer `ss` with fixed arguments for process name + PID attribution
    for (const [flag, proto] of [
      ['-ulnp', 'UDP'],
      ['-tlnp', 'TCP'],
    ] as const) {
      try {
        const { stdout } = await execFileAsync('ss', ['-H', flag], { timeout: 3_500 });
        for (const sock of parseSsOutput(stdout, proto)) {
          const key = `${sock.protocol}:${sock.port}`;
          const existing = byKey.get(key);
          if (!existing || (existing.processName === 'system' && sock.processName !== 'system')) {
            byKey.set(key, sock);
          }
        }
      } catch {
        // Fall through to /proc/net fallback below
      }
    }

    // 2. Supplement with /proc/net/* so bound sockets are still detected if `ss` is absent
    for (const proto of ['UDP', 'TCP'] as const) {
      for (const sock of scanProcNetSockets(proto)) {
        const key = `${sock.protocol}:${sock.port}`;
        if (!byKey.has(key)) {
          byKey.set(key, sock);
        }
      }
    }

    const sockets = Array.from(byKey.values()).sort((a, b) => a.port - b.port || a.protocol.localeCompare(b.protocol));
    hostSocketCache = { scannedAt: now, sockets };
    return sockets;
  }

  function collectDerivedAllocations(): Array<Omit<PortBrokerAllocation, 'hostBound' | 'hostProcess' | 'hostPid' | 'hostAddress' | 'conflict'>> {
    const items: Array<Omit<PortBrokerAllocation, 'hostBound' | 'hostProcess' | 'hostPid' | 'hostAddress' | 'conflict'>> = [];
    const seenExact = new Set<string>();

    const push = (entry: {
      port: unknown;
      protocol: PortProtocol;
      ownerId: string;
      ownerName: string;
      ownerCategory: PortOwnerCategory;
      role: string;
      unit?: string;
      enabled: boolean;
      notes?: string;
    }) => {
      const port = parseValidPort(entry.port);
      if (!port) return;
      const dedupeKey = `${entry.ownerId}:${entry.protocol}:${port}:${entry.role}`;
      if (seenExact.has(dedupeKey)) return;
      seenExact.add(dedupeKey);
      items.push({
        id: `sys:${entry.ownerId}:${entry.protocol}:${port}:${entry.role.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
        port,
        protocol: entry.protocol,
        ownerId: entry.ownerId,
        ownerName: entry.ownerName,
        ownerCategory: entry.ownerCategory,
        role: entry.role,
        unit: entry.unit,
        source: 'derived',
        enabled: entry.enabled,
        notes: entry.notes,
      });
    };

    const bridges = deps.getBridges() || [];
    const webPyuc = deps.getWebPyuc();
    const allstar = deps.getAllstar();
    const analogReflector = deps.getAnalogReflector();
    const reflectors = deps.getReflectors() || [];
    const installer = deps.getInstaller();
    const modules = deps.getModules();
    const sslProxy = deps.getSslProxy();
    const demoServer = deps.getDemoServer();
    const qx18b = deps.getQx18b();
    const pbx = deps.getPbxConfig?.() ?? null;
    const services = deps.getServices() || [];

    // 1. Cross-Mode Bridges (Analog_Bridge @<slug>, MMDVM_Bridge @<slug>, md380-emu @<slug>, Gateways)
    for (const b of bridges) {
      const slug = getBridgeInstanceSlug(b);
      const ownerId = `bridge:${b.id}`;
      const ownerName = b.name || `Bridge ${slug}`;
      const abUnit = getAnalogBridgeUnitName(b);
      const enabled = b.enabled !== false;

      push({
        port: b.tlvRxPort,
        protocol: 'UDP',
        ownerId,
        ownerName,
        ownerCategory: 'bridge',
        role: 'TLV RX (Analog_Bridge)',
        unit: abUnit,
        enabled,
      });
      push({
        port: b.tlvTxPort,
        protocol: 'UDP',
        ownerId,
        ownerName,
        ownerCategory: 'bridge',
        role: 'TLV TX (MMDVM_Bridge)',
        unit: abUnit,
        enabled,
      });
      if (b.usrpRxPort && b.usrpTxPort && b.usrpRxPort === b.usrpTxPort) {
        push({
          port: b.usrpRxPort,
          protocol: 'UDP',
          ownerId,
          ownerName,
          ownerCategory: 'bridge',
          role: 'USRP TX/RX (Symmetric)',
          unit: abUnit,
          enabled,
        });
      } else {
        push({
          port: b.usrpRxPort,
          protocol: 'UDP',
          ownerId,
          ownerName,
          ownerCategory: 'bridge',
          role: 'USRP RX',
          unit: abUnit,
          enabled,
        });
        push({
          port: b.usrpTxPort,
          protocol: 'UDP',
          ownerId,
          ownerName,
          ownerCategory: 'bridge',
          role: 'USRP TX',
          unit: abUnit,
          enabled,
        });
      }

      if (b.mode !== 'P25' && b.vocoderEngine === 'md380-emu') {
        push({
          port: b.vocoderPort,
          protocol: 'UDP',
          ownerId,
          ownerName,
          ownerCategory: 'bridge',
          role: 'md380-emu Vocoder',
          unit: `md380-emu@${slug}.service`,
          enabled,
        });
      } else if (b.mode !== 'P25' && b.vocoderEngine === 'ambe3000-server') {
        push({
          port: b.vocoderPort,
          protocol: 'UDP',
          ownerId,
          ownerName,
          ownerCategory: 'bridge',
          role: 'AMBEserver Vocoder',
          unit: abUnit,
          enabled,
        });
      }

      if (b.mode === 'DMR') {
        push({
          port: getDmrLocalPort(b, bridges),
          protocol: 'UDP',
          ownerId,
          ownerName,
          ownerCategory: 'gateway',
          role: 'DMR Network Local Port',
          unit: `mmdvm_bridge@${slug}.service`,
          enabled,
        });
      } else if (b.mode === 'YSF') {
        const ysf = getYsfInstancePorts(b, bridges);
        const ysfUnit = getYsfGatewayUnitName(b);
        push({ port: ysf.rptPort, protocol: 'UDP', ownerId, ownerName, ownerCategory: 'gateway', role: 'YSFGateway RptPort', unit: ysfUnit, enabled });
        push({ port: ysf.localPort, protocol: 'UDP', ownerId, ownerName, ownerCategory: 'gateway', role: 'YSFGateway LocalPort', unit: ysfUnit, enabled });
        push({ port: ysf.networkPort, protocol: 'UDP', ownerId, ownerName, ownerCategory: 'gateway', role: 'YSFGateway Network Port', unit: ysfUnit, enabled });
        push({ port: ysf.remotePort, protocol: 'UDP', ownerId, ownerName, ownerCategory: 'gateway', role: 'YSFGateway Remote Cmd', unit: ysfUnit, enabled });
      } else if (b.mode === 'P25') {
        const p25 = getP25InstancePorts(b, bridges);
        const p25Unit = getP25GatewayUnitName(b);
        push({ port: p25.rptPort, protocol: 'UDP', ownerId, ownerName, ownerCategory: 'gateway', role: 'P25Gateway RptPort', unit: p25Unit, enabled });
        push({ port: p25.localPort, protocol: 'UDP', ownerId, ownerName, ownerCategory: 'gateway', role: 'P25Gateway LocalPort', unit: p25Unit, enabled });
        push({ port: p25.networkPort, protocol: 'UDP', ownerId, ownerName, ownerCategory: 'gateway', role: 'P25Gateway Network Port', unit: p25Unit, enabled });
        push({ port: p25.remotePort, protocol: 'UDP', ownerId, ownerName, ownerCategory: 'gateway', role: 'P25Gateway Remote Cmd', unit: p25Unit, enabled });
      } else if (b.mode === 'NXDN') {
        const nxdn = getNxdnInstancePorts(b, bridges);
        const nxdnUnit = getNxdnGatewayUnitName(b);
        push({ port: nxdn.rptPort, protocol: 'UDP', ownerId, ownerName, ownerCategory: 'gateway', role: 'NXDNGateway RptPort', unit: nxdnUnit, enabled });
        push({ port: nxdn.localPort, protocol: 'UDP', ownerId, ownerName, ownerCategory: 'gateway', role: 'NXDNGateway LocalPort', unit: nxdnUnit, enabled });
        push({ port: nxdn.networkPort, protocol: 'UDP', ownerId, ownerName, ownerCategory: 'gateway', role: 'NXDNGateway Network Port', unit: nxdnUnit, enabled });
        push({ port: nxdn.remotePort, protocol: 'UDP', ownerId, ownerName, ownerCategory: 'gateway', role: 'NXDNGateway Remote Cmd', unit: nxdnUnit, enabled });
      }
    }

    // 2. Isolated Web pyUC (@webpyuc) Service Group
    if (webPyuc) {
      const pyucEnabled = modules.webPyuc !== false && webPyuc.enabled !== false;
      const pyucOwnerId = 'web-pyuc:webpyuc';
      const pyucOwnerName = 'Web pyUC (@webpyuc)';
      const abUnit = 'analog_bridge@webpyuc.service';
      const mmdvmUnit = 'mmdvm_bridge@webpyuc.service';
      const emuUnit = 'md380-emu@webpyuc.service';
      const ysfUnit = 'ysfgateway@webpyuc.service';
      const p25Unit = 'p25gateway@webpyuc.service';
      const nxdnUnit = 'nxdngateway@webpyuc.service';

      push({
        port: webPyuc.usrpRxPort,
        protocol: 'UDP',
        ownerId: pyucOwnerId,
        ownerName: pyucOwnerName,
        ownerCategory: 'web-pyuc',
        role: 'Direct USRP RX (Console -> AB)',
        unit: abUnit,
        enabled: pyucEnabled,
      });
      push({
        port: webPyuc.usrpTxPort,
        protocol: 'UDP',
        ownerId: pyucOwnerId,
        ownerName: pyucOwnerName,
        ownerCategory: 'web-pyuc',
        role: 'Direct USRP TX (AB -> Console)',
        unit: abUnit,
        enabled: pyucEnabled,
      });
      if (webPyuc.vocoderEngine === 'md380-emu' || webPyuc.vocoderEngine === 'ambe-server') {
        push({
          port: webPyuc.vocoderPort,
          protocol: 'UDP',
          ownerId: pyucOwnerId,
          ownerName: pyucOwnerName,
          ownerCategory: 'web-pyuc',
          role: webPyuc.vocoderEngine === 'md380-emu' ? 'md380-emu@webpyuc Vocoder' : 'AMBEserver Vocoder',
          unit: webPyuc.vocoderEngine === 'md380-emu' ? emuUnit : abUnit,
          enabled: pyucEnabled,
        });
      }

      const stackPorts = getWebPyucStackPorts(bridges);
      push({ port: stackPorts.dmr.tlvTx, protocol: 'UDP', ownerId: pyucOwnerId, ownerName: pyucOwnerName, ownerCategory: 'web-pyuc', role: 'DMR TLV TX', unit: mmdvmUnit, enabled: pyucEnabled });
      push({ port: stackPorts.dmr.tlvRx, protocol: 'UDP', ownerId: pyucOwnerId, ownerName: pyucOwnerName, ownerCategory: 'web-pyuc', role: 'DMR TLV RX', unit: mmdvmUnit, enabled: pyucEnabled });
      push({ port: stackPorts.dmr.localPort, protocol: 'UDP', ownerId: pyucOwnerId, ownerName: pyucOwnerName, ownerCategory: 'web-pyuc', role: 'DMR Local Port', unit: mmdvmUnit, enabled: pyucEnabled });

      push({ port: stackPorts.dstar.tlvTx, protocol: 'UDP', ownerId: pyucOwnerId, ownerName: pyucOwnerName, ownerCategory: 'web-pyuc', role: 'D-STAR TLV TX', unit: mmdvmUnit, enabled: pyucEnabled });
      push({ port: stackPorts.dstar.tlvRx, protocol: 'UDP', ownerId: pyucOwnerId, ownerName: pyucOwnerName, ownerCategory: 'web-pyuc', role: 'D-STAR TLV RX', unit: mmdvmUnit, enabled: pyucEnabled });
      push({ port: stackPorts.dstar.gatewayPort, protocol: 'UDP', ownerId: pyucOwnerId, ownerName: pyucOwnerName, ownerCategory: 'web-pyuc', role: 'D-STAR Gateway Port', unit: mmdvmUnit, enabled: pyucEnabled });
      push({ port: stackPorts.dstar.localPort, protocol: 'UDP', ownerId: pyucOwnerId, ownerName: pyucOwnerName, ownerCategory: 'web-pyuc', role: 'D-STAR Local Port', unit: mmdvmUnit, enabled: pyucEnabled });

      push({ port: stackPorts.ysf.tlvTx, protocol: 'UDP', ownerId: pyucOwnerId, ownerName: pyucOwnerName, ownerCategory: 'web-pyuc', role: 'YSF TLV TX', unit: ysfUnit, enabled: pyucEnabled });
      push({ port: stackPorts.ysf.tlvRx, protocol: 'UDP', ownerId: pyucOwnerId, ownerName: pyucOwnerName, ownerCategory: 'web-pyuc', role: 'YSF TLV RX', unit: ysfUnit, enabled: pyucEnabled });
      push({ port: stackPorts.ysf.rptPort, protocol: 'UDP', ownerId: pyucOwnerId, ownerName: pyucOwnerName, ownerCategory: 'web-pyuc', role: 'YSFGateway RptPort', unit: ysfUnit, enabled: pyucEnabled });
      push({ port: stackPorts.ysf.localPort, protocol: 'UDP', ownerId: pyucOwnerId, ownerName: pyucOwnerName, ownerCategory: 'web-pyuc', role: 'YSFGateway LocalPort', unit: ysfUnit, enabled: pyucEnabled });
      push({ port: stackPorts.ysf.networkPort, protocol: 'UDP', ownerId: pyucOwnerId, ownerName: pyucOwnerName, ownerCategory: 'web-pyuc', role: 'YSFGateway Network Port', unit: ysfUnit, enabled: pyucEnabled });
      push({ port: stackPorts.ysf.remotePort, protocol: 'UDP', ownerId: pyucOwnerId, ownerName: pyucOwnerName, ownerCategory: 'web-pyuc', role: 'YSFGateway Remote Cmd', unit: ysfUnit, enabled: pyucEnabled });

      push({ port: stackPorts.p25.tlvTx, protocol: 'UDP', ownerId: pyucOwnerId, ownerName: pyucOwnerName, ownerCategory: 'web-pyuc', role: 'P25 TLV TX', unit: p25Unit, enabled: pyucEnabled });
      push({ port: stackPorts.p25.tlvRx, protocol: 'UDP', ownerId: pyucOwnerId, ownerName: pyucOwnerName, ownerCategory: 'web-pyuc', role: 'P25 TLV RX', unit: p25Unit, enabled: pyucEnabled });
      push({ port: stackPorts.p25.rptPort, protocol: 'UDP', ownerId: pyucOwnerId, ownerName: pyucOwnerName, ownerCategory: 'web-pyuc', role: 'P25Gateway RptPort', unit: p25Unit, enabled: pyucEnabled });
      push({ port: stackPorts.p25.localPort, protocol: 'UDP', ownerId: pyucOwnerId, ownerName: pyucOwnerName, ownerCategory: 'web-pyuc', role: 'P25Gateway LocalPort', unit: p25Unit, enabled: pyucEnabled });
      push({ port: stackPorts.p25.networkPort, protocol: 'UDP', ownerId: pyucOwnerId, ownerName: pyucOwnerName, ownerCategory: 'web-pyuc', role: 'P25Gateway Network Port', unit: p25Unit, enabled: pyucEnabled });
      push({ port: stackPorts.p25.remotePort, protocol: 'UDP', ownerId: pyucOwnerId, ownerName: pyucOwnerName, ownerCategory: 'web-pyuc', role: 'P25Gateway Remote Cmd', unit: p25Unit, enabled: pyucEnabled });

      push({ port: stackPorts.nxdn.tlvTx, protocol: 'UDP', ownerId: pyucOwnerId, ownerName: pyucOwnerName, ownerCategory: 'web-pyuc', role: 'NXDN TLV TX', unit: nxdnUnit, enabled: pyucEnabled });
      push({ port: stackPorts.nxdn.tlvRx, protocol: 'UDP', ownerId: pyucOwnerId, ownerName: pyucOwnerName, ownerCategory: 'web-pyuc', role: 'NXDN TLV RX', unit: nxdnUnit, enabled: pyucEnabled });
      push({ port: stackPorts.nxdn.rptPort, protocol: 'UDP', ownerId: pyucOwnerId, ownerName: pyucOwnerName, ownerCategory: 'web-pyuc', role: 'NXDNGateway RptPort', unit: nxdnUnit, enabled: pyucEnabled });
      push({ port: stackPorts.nxdn.localPort, protocol: 'UDP', ownerId: pyucOwnerId, ownerName: pyucOwnerName, ownerCategory: 'web-pyuc', role: 'NXDNGateway LocalPort', unit: nxdnUnit, enabled: pyucEnabled });
      push({ port: stackPorts.nxdn.networkPort, protocol: 'UDP', ownerId: pyucOwnerId, ownerName: pyucOwnerName, ownerCategory: 'web-pyuc', role: 'NXDNGateway Network Port', unit: nxdnUnit, enabled: pyucEnabled });
      push({ port: stackPorts.nxdn.remotePort, protocol: 'UDP', ownerId: pyucOwnerId, ownerName: pyucOwnerName, ownerCategory: 'web-pyuc', role: 'NXDNGateway Remote Cmd', unit: nxdnUnit, enabled: pyucEnabled });

      push({ port: stackPorts.stfu.tlvTx, protocol: 'UDP', ownerId: pyucOwnerId, ownerName: pyucOwnerName, ownerCategory: 'web-pyuc', role: 'STFU TLV TX', unit: mmdvmUnit, enabled: pyucEnabled });
      push({ port: stackPorts.stfu.tlvRx, protocol: 'UDP', ownerId: pyucOwnerId, ownerName: pyucOwnerName, ownerCategory: 'web-pyuc', role: 'STFU TLV RX', unit: mmdvmUnit, enabled: pyucEnabled });
    }

    // 3. Analog_Reflector
    if (analogReflector) {
      const arSvc = services.find((s) => s.unit === 'analog_reflector.service');
      const arEnabled = Boolean(analogReflector.enableAtBoot) || arSvc?.status === 'running';
      const arOwnerId = 'analog-reflector:main';
      const arWs = parseValidPort(String(analogReflector.wsPort ?? '').replace(/\D/g, ''));
      const arMob = parseValidPort(String(analogReflector.mobilePort ?? '').replace(/\D/g, ''));
      const arTx = parseValidPort(analogReflector.usrpTxPort);
      const arRx = parseValidPort(analogReflector.usrpRxPort);

      if (arWs) {
        push({ port: arWs, protocol: 'TCP', ownerId: arOwnerId, ownerName: 'Analog_Reflector', ownerCategory: 'analog-reflector', role: 'WebRTC / hUC HTTPS', unit: 'analog_reflector.service', enabled: arEnabled });
      }
      if (arMob) {
        push({ port: arMob, protocol: 'UDP', ownerId: arOwnerId, ownerName: 'Analog_Reflector', ownerCategory: 'analog-reflector', role: 'DVSwitch Mobile UDP', unit: 'analog_reflector.service', enabled: arEnabled });
      }
      if (arTx && arRx && arTx === arRx) {
        push({ port: arTx, protocol: 'UDP', ownerId: arOwnerId, ownerName: 'Analog_Reflector', ownerCategory: 'analog-reflector', role: 'USRP TX/RX (Symmetric)', unit: 'analog_reflector.service', enabled: arEnabled });
      } else {
        if (arTx) {
          push({ port: arTx, protocol: 'UDP', ownerId: arOwnerId, ownerName: 'Analog_Reflector', ownerCategory: 'analog-reflector', role: 'USRP TX', unit: 'analog_reflector.service', enabled: arEnabled });
        }
        if (arRx) {
          push({ port: arRx, protocol: 'UDP', ownerId: arOwnerId, ownerName: 'Analog_Reflector', ownerCategory: 'analog-reflector', role: 'USRP RX', unit: 'analog_reflector.service', enabled: arEnabled });
        }
      }
    }

    // 4. DVReflectors (YSF / P25 / NXDN)
    for (const ref of reflectors) {
      push({
        port: ref.port,
        protocol: 'UDP',
        ownerId: `reflector:${ref.id}`,
        ownerName: `${ref.type}Reflector · ${ref.label}`,
        ownerCategory: 'reflector',
        role: `${ref.type} Reflector Listener`,
        unit: getReflectorServiceUnit(ref),
        enabled: true,
        notes: `Slug: ${ref.slug}`,
      });
    }

    // 5. AllStarLink 3, EchoLink & Unmanaged USRP Nodes
    if (allstar) {
      const aslEnabled = modules.asl3 !== false;
      push({
        port: allstar.iaxPort || installer?.aslIaxPort || 4569,
        protocol: 'UDP',
        ownerId: 'allstar:asterisk',
        ownerName: 'AllStarLink 3 (Asterisk)',
        ownerCategory: 'allstar',
        role: 'IAX2 Node Signaling',
        unit: 'asterisk.service',
        enabled: aslEnabled,
      });
      push({
        port: 5038,
        protocol: 'TCP',
        ownerId: 'allstar:asterisk',
        ownerName: 'AllStarLink 3 (Asterisk)',
        ownerCategory: 'allstar',
        role: 'Asterisk Manager (AMI)',
        unit: 'asterisk.service',
        enabled: aslEnabled,
      });

      if (allstar.echolink?.enabled) {
        push({ port: 5198, protocol: 'UDP', ownerId: 'allstar:echolink', ownerName: 'EchoLink (chan_echolink)', ownerCategory: 'allstar', role: 'EchoLink RTP Audio', unit: 'asterisk.service', enabled: aslEnabled });
        push({ port: 5199, protocol: 'UDP', ownerId: 'allstar:echolink', ownerName: 'EchoLink (chan_echolink)', ownerCategory: 'allstar', role: 'EchoLink RTCP Control', unit: 'asterisk.service', enabled: aslEnabled });
      }

      // Only register standalone (unmanaged) ASL3 USRP nodes so managed bridge USRP pairs don't double-report
      for (const node of allstar.nodes || []) {
        if (node.rxChannel !== 'usrp' || node.managedByBridgeId) continue;
        const nodeOwnerId = `allstar:node-${node.nodeNumber}`;
        const nodeLabel = node.label ? `ASL Node ${node.nodeNumber} (${node.label})` : `ASL Node ${node.nodeNumber}`;
        if (node.usrpTxPort && node.usrpRxPort && node.usrpTxPort === node.usrpRxPort) {
          push({ port: node.usrpTxPort, protocol: 'UDP', ownerId: nodeOwnerId, ownerName: nodeLabel, ownerCategory: 'allstar', role: 'chan_usrp TX/RX', unit: 'asterisk.service', enabled: aslEnabled });
        } else {
          if (node.usrpTxPort) {
            push({ port: node.usrpTxPort, protocol: 'UDP', ownerId: nodeOwnerId, ownerName: nodeLabel, ownerCategory: 'allstar', role: 'chan_usrp TX', unit: 'asterisk.service', enabled: aslEnabled });
          }
          if (node.usrpRxPort) {
            push({ port: node.usrpRxPort, protocol: 'UDP', ownerId: nodeOwnerId, ownerName: nodeLabel, ownerCategory: 'allstar', role: 'chan_usrp RX', unit: 'asterisk.service', enabled: aslEnabled });
          }
        }
      }
    }

    // 6. QX-18B USB Speaker-Mic USRP Client
    if (qx18b?.enabled) {
      push({ port: qx18b.usrpTxPort, protocol: 'UDP', ownerId: 'allstar:qx18b', ownerName: 'QX-18B USRP Client', ownerCategory: 'allstar', role: 'USRP TX', unit: 'qx18b-usrp.service', enabled: true });
      push({ port: qx18b.usrpRxPort, protocol: 'UDP', ownerId: 'allstar:qx18b', ownerName: 'QX-18B USRP Client', ownerCategory: 'allstar', role: 'USRP RX', unit: 'qx18b-usrp.service', enabled: true });
    }

    // 7. Internal PBX (Asterisk PJSIP)
    if (pbx?.enabled) {
      push({ port: pbx.sipPort || 5060, protocol: 'UDP', ownerId: 'pbx:pjsip', ownerName: 'Internal PBX (PJSIP)', ownerCategory: 'pbx', role: 'SIP Signaling (UDP)', unit: 'asterisk.service', enabled: true });
      if (pbx.enableTcp) {
        push({ port: pbx.sipPort || 5060, protocol: 'TCP', ownerId: 'pbx:pjsip', ownerName: 'Internal PBX (PJSIP)', ownerCategory: 'pbx', role: 'SIP Signaling (TCP)', unit: 'asterisk.service', enabled: true });
      }
    }

    // 8. Console WebUI, Caddy SSL Proxy & Demo Server
    if (installer) {
      push({
        port: installer.webGuiPort || 8081,
        protocol: 'TCP',
        ownerId: 'console:webgui',
        ownerName: 'DVSwitch Console',
        ownerCategory: 'console',
        role: 'WebGUI HTTP',
        unit: 'dvswitch-console.service',
        enabled: true,
      });
      if (installer.webGuiHttpsEnabled !== false && installer.webGuiHttpsPort) {
        push({
          port: installer.webGuiHttpsPort,
          protocol: 'TCP',
          ownerId: 'console:webgui',
          ownerName: 'DVSwitch Console',
          ownerCategory: 'console',
          role: 'WebGUI HTTPS',
          unit: 'dvswitch-console.service',
          enabled: true,
        });
      }
    }

    if (sslProxy?.enabled) {
      push({ port: 443, protocol: 'TCP', ownerId: 'console:caddy', ownerName: 'Caddy SSL Proxy', ownerCategory: 'console', role: 'HTTPS Port 443', unit: 'caddy.service', enabled: true });
      if (sslProxy.httpRedirect !== false) {
        push({ port: 80, protocol: 'TCP', ownerId: 'console:caddy', ownerName: 'Caddy SSL Proxy', ownerCategory: 'console', role: 'HTTP Redirect Port 80', unit: 'caddy.service', enabled: true });
      }
    }

    if (demoServer?.enabled && demoServer.port) {
      push({
        port: demoServer.port,
        protocol: 'TCP',
        ownerId: 'console:demo',
        ownerName: 'Live Demo Server',
        ownerCategory: 'console',
        role: 'Demo HTTP Listener',
        unit: 'dvswitch-console-demo.service',
        enabled: true,
      });
    }

    return items;
  }

  function buildAllocationList(hostSockets: PortBrokerExternalSocket[]): {
    allocations: PortBrokerAllocation[];
    conflicts: PortBrokerConflict[];
    externalListeners: PortBrokerExternalSocket[];
    pools: PortBrokerPoolSummary[];
  } {
    const derived = collectDerivedAllocations();
    const reservations = deps.getReservations() || [];

    const hostMap = new Map<string, PortBrokerExternalSocket>();
    for (const sock of hostSockets) {
      hostMap.set(`${sock.protocol}:${sock.port}`, sock);
    }

    const combined: PortBrokerAllocation[] = [
      ...derived.map((item) => {
        const sock = hostMap.get(`${item.protocol}:${item.port}`) ?? null;
        return {
          ...item,
          hostBound: Boolean(sock),
          hostProcess: sock?.processName ?? null,
          hostPid: sock?.pid ?? null,
          hostAddress: sock?.localAddress ?? null,
          conflict: false,
        };
      }),
      ...reservations.map((resv): PortBrokerAllocation => {
        const sock = hostMap.get(`${resv.protocol}:${resv.port}`) ?? null;
        return {
          id: `resv:${resv.id}`,
          port: resv.port,
          protocol: resv.protocol,
          ownerId: resv.ownerId,
          ownerName: resv.ownerName,
          ownerCategory: resv.ownerCategory,
          role: resv.role,
          unit: resv.unit,
          source: 'reservation',
          enabled: true,
          reservationId: resv.id,
          notes: resv.notes,
          hostBound: Boolean(sock),
          hostProcess: sock?.processName ?? null,
          hostPid: sock?.pid ?? null,
          hostAddress: sock?.localAddress ?? null,
          conflict: false,
        };
      }),
    ];

    // Group active/enabled allocations by protocol:port to detect cross-module collisions
    const activeByKey = new Map<string, PortBrokerAllocation[]>();
    const allKnownKeys = new Set<string>();

    for (const alloc of combined) {
      const key = `${alloc.protocol}:${alloc.port}`;
      allKnownKeys.add(key);
      if (!alloc.enabled) continue;
      const list = activeByKey.get(key) ?? [];
      list.push(alloc);
      activeByKey.set(key, list);
    }

    const conflicts: PortBrokerConflict[] = [];
    for (const [, list] of activeByKey.entries()) {
      if (list.length < 2) continue;
      // Only flag as conflict if multiple distinct allocations collide on the same proto:port
      const distinctOwners = new Set(list.map((a) => a.ownerId));
      const sameOwnerDuplicate = distinctOwners.size === 1;
      for (const item of list) {
        item.conflict = true;
      }
      conflicts.push({
        port: list[0].port,
        protocol: list[0].protocol,
        severity: sameOwnerDuplicate ? 'warning' : 'error',
        reason: sameOwnerDuplicate
          ? `Multiple roles under "${list[0].ownerName}" reference ${list[0].protocol} ${list[0].port}.`
          : `Port ${list[0].protocol} ${list[0].port} is claimed by ${distinctOwners.size} modules (${Array.from(new Set(list.map((a) => a.ownerName))).join(', ')}).`,
        allocations: list.map((a) => ({
          id: a.id,
          ownerId: a.ownerId,
          ownerName: a.ownerName,
          ownerCategory: a.ownerCategory,
          role: a.role,
          source: a.source,
        })),
      });
    }

    conflicts.sort((a, b) => a.port - b.port || a.protocol.localeCompare(b.protocol));

    // Identify live host sockets not accounted for by any configured module or reservation
    const externalListeners = hostSockets.filter(
      (sock) => !allKnownKeys.has(`${sock.protocol}:${sock.port}`)
    );

    // Compute pool utilization & next available port per well-known pool
    const occupiedByProto: Record<PortProtocol, Set<number>> = {
      UDP: new Set<number>(),
      TCP: new Set<number>(),
    };
    for (const alloc of combined) {
      if (alloc.enabled) occupiedByProto[alloc.protocol].add(alloc.port);
    }
    for (const sock of hostSockets) {
      occupiedByProto[sock.protocol].add(sock.port);
    }

    const pools: PortBrokerPoolSummary[] = PORT_BROKER_POOLS.map((pool) => {
      const usedSet = occupiedByProto[pool.protocol];
      let usedCount = 0;
      let nextAvailablePort: number | null = null;
      for (let p = pool.rangeStart; p <= pool.rangeEnd; p += 1) {
        if (usedSet.has(p)) {
          usedCount += 1;
        } else if (nextAvailablePort === null) {
          nextAvailablePort = p;
        }
      }
      return {
        ...pool,
        usedCount,
        nextAvailablePort,
      };
    });

    combined.sort(
      (a, b) =>
        a.port - b.port ||
        a.protocol.localeCompare(b.protocol) ||
        a.ownerName.localeCompare(b.ownerName)
    );

    return { allocations: combined, conflicts, externalListeners, pools };
  }

  async function getSnapshot(opts?: { forceHostScan?: boolean }): Promise<PortBrokerSnapshot> {
    const hostSockets = await scanHostSockets(Boolean(opts?.forceHostScan));
    const { allocations, conflicts, externalListeners, pools } = buildAllocationList(hostSockets);
    const reservations = deps.getReservations() || [];

    return {
      checkedAt: new Date().toISOString(),
      mode: deps.isLiveHost() ? 'live-debian' : 'workbench',
      summary: {
        totalAllocations: allocations.length,
        enabledAllocations: allocations.filter((a) => a.enabled).length,
        udpCount: allocations.filter((a) => a.protocol === 'UDP').length,
        tcpCount: allocations.filter((a) => a.protocol === 'TCP').length,
        conflictCount: conflicts.length,
        hostBoundCount: allocations.filter((a) => a.hostBound).length,
        reservationCount: reservations.length,
        externalListenerCount: externalListeners.length,
      },
      allocations,
      conflicts,
      externalListeners,
      reservations,
      pools,
    };
  }

  function getOccupiedPorts(protocol: PortProtocol, ignoreOwnerId?: string): Set<number> {
    const derived = collectDerivedAllocations();
    const reservations = deps.getReservations() || [];
    const occupied = new Set<number>();
    const normalizedIgnore = ignoreOwnerId ? cleanOwnerId(ignoreOwnerId) : '';

    for (const item of derived) {
      if (!item.enabled || item.protocol !== protocol) continue;
      if (normalizedIgnore && item.ownerId === normalizedIgnore) continue;
      occupied.add(item.port);
    }
    for (const resv of reservations) {
      if (resv.protocol !== protocol) continue;
      if (normalizedIgnore && resv.ownerId === normalizedIgnore) continue;
      occupied.add(resv.port);
    }
    return occupied;
  }

  async function findNextFreePort(opts: {
    protocol: PortProtocol;
    startPort: number;
    endPort?: number;
    step?: number;
    ignoreOwnerId?: string;
    includeHostScan?: boolean;
  }): Promise<number | null> {
    const occupied = getOccupiedPorts(opts.protocol, opts.ignoreOwnerId);
    if (opts.includeHostScan !== false && deps.isLiveHost()) {
      const hostSockets = await scanHostSockets(false);
      for (const sock of hostSockets) {
        if (sock.protocol === opts.protocol) occupied.add(sock.port);
      }
    }

    const start = Math.max(1024, Math.min(65535, Math.floor(opts.startPort)));
    const end = Math.max(start, Math.min(65535, Math.floor(opts.endPort ?? 65535)));
    const step = Math.max(1, Math.min(100, Math.floor(opts.step ?? 1)));

    for (let p = start; p <= end; p += step) {
      if (!occupied.has(p)) return p;
    }
    return null;
  }

  async function checkPort(opts: {
    port: number;
    protocol: PortProtocol;
    ignoreOwnerId?: string;
    includeHostScan?: boolean;
  }): Promise<PortBrokerCheckResult> {
    const port = parseValidPort(opts.port);
    const protocol = opts.protocol;
    const normalizedIgnore = opts.ignoreOwnerId ? cleanOwnerId(opts.ignoreOwnerId) : '';
    const conflicts: PortBrokerCheckResult['conflicts'] = [];

    if (!port) {
      return {
        port: 0,
        protocol,
        available: false,
        conflicts: [
          {
            ownerId: 'system:policy',
            ownerName: 'Port Policy',
            ownerCategory: 'system',
            role: 'Validation',
            source: 'derived',
            detail: 'Port must be an integer between 1 and 65535.',
          },
        ],
        hostListener: null,
        suggestedPort: await findNextFreePort({
          protocol,
          startPort: protocol === 'UDP' ? 45000 : 8090,
          endPort: 65000,
          ignoreOwnerId: normalizedIgnore || undefined,
          includeHostScan: opts.includeHostScan,
        }),
      };
    }

    const hostSockets = opts.includeHostScan !== false ? await scanHostSockets(false) : [];
    const { allocations } = buildAllocationList(hostSockets);
    const hostListener =
      hostSockets.find((s) => s.protocol === protocol && s.port === port) ?? null;

    for (const alloc of allocations) {
      if (!alloc.enabled) continue;
      if (alloc.protocol !== protocol || alloc.port !== port) continue;
      if (normalizedIgnore && alloc.ownerId === normalizedIgnore) continue;
      conflicts.push({
        ownerId: alloc.ownerId,
        ownerName: alloc.ownerName,
        ownerCategory: alloc.ownerCategory,
        role: alloc.role,
        source: alloc.source,
        detail: `${alloc.ownerName} (${alloc.role}${alloc.unit ? `, ${alloc.unit}` : ''})`,
      });
    }

    // If a live host process is already bound to this port and not owned by the ignored owner, flag it
    if (hostListener && conflicts.length === 0) {
      const ownedByIgnored = Boolean(
        normalizedIgnore &&
          allocations.some(
            (a) =>
              a.enabled &&
              a.protocol === protocol &&
              a.port === port &&
              a.ownerId === normalizedIgnore
          )
      );
      if (!ownedByIgnored) {
        conflicts.push({
          ownerId: 'host:socket',
          ownerName: hostListener.processName || 'Host Process',
          ownerCategory: 'system',
          role: 'Active OS Listener',
          source: 'host-socket',
          detail: `Bound on ${hostListener.localAddress}${hostListener.pid ? ` (PID ${hostListener.pid})` : ''}`,
        });
      }
    }

    const suggestedPort =
      conflicts.length === 0
        ? port
        : await findNextFreePort({
            protocol,
            startPort: Math.max(1024, port + 1),
            endPort: 65535,
            ignoreOwnerId: normalizedIgnore || undefined,
            includeHostScan: opts.includeHostScan,
          });

    return {
      port,
      protocol,
      available: conflicts.length === 0,
      conflicts,
      hostListener,
      suggestedPort,
    };
  }

  async function allocatePort(
    req: PortBrokerAllocateRequest,
    requestedBy = 'system'
  ): Promise<PortBrokerAllocateResult> {
    const protocol = parseProtocol(req.protocol);
    if (!protocol) {
      return {
        ok: false,
        port: null,
        protocol: 'UDP',
        autoScanned: false,
        reservation: null,
        message: 'Protocol must be UDP or TCP.',
        error: 'Protocol must be UDP or TCP.',
      };
    }

    const ownerId = cleanOwnerId(req.ownerId);
    const ownerName = cleanText(req.ownerName, 80, ownerId) || ownerId;
    const role = cleanText(req.role, 80);
    const ownerCategory = parseCategory(req.ownerCategory);
    const unit = cleanText(req.unit, 80) || undefined;
    const notes = cleanText(req.notes, 200) || undefined;

    if (!ownerId || !role) {
      return {
        ok: false,
        port: null,
        protocol,
        autoScanned: false,
        reservation: null,
        message: 'ownerId and role are required to reserve a port.',
        error: 'ownerId and role are required to reserve a port.',
      };
    }

    const existingReservations = deps.getReservations() || [];
    if (existingReservations.length >= MAX_PERSISTED_RESERVATIONS && !req.replaceExistingForRole) {
      return {
        ok: false,
        port: null,
        protocol,
        autoScanned: false,
        reservation: null,
        message: `Maximum reservation limit (${MAX_PERSISTED_RESERVATIONS}) reached.`,
        error: `Maximum reservation limit (${MAX_PERSISTED_RESERVATIONS}) reached.`,
      };
    }

    const ignoreOwnerId = req.replaceExistingForRole ? ownerId : undefined;
    const preferred = parseValidPort(req.preferredPort);
    const rangeStart = parseValidPort(req.rangeStart);
    const rangeEnd = parseValidPort(req.rangeEnd);
    const step = Math.max(1, Math.min(100, Math.floor(Number(req.step) || 1)));

    let chosenPort: number | null = null;
    let autoScanned = false;
    let lastConflicts: PortBrokerCheckResult['conflicts'] = [];

    if (preferred !== null) {
      const check = await checkPort({
        port: preferred,
        protocol,
        ignoreOwnerId,
        includeHostScan: true,
      });
      if (check.available) {
        chosenPort = preferred;
      } else {
        lastConflicts = check.conflicts;
      }
    }

    // If preferred port was omitted or busy and a range was provided, scan for next free port
    if (chosenPort === null && (rangeStart !== null || preferred === null)) {
      const effectiveStart =
        rangeStart ?? (preferred !== null ? Math.max(1024, preferred + step) : protocol === 'UDP' ? 45000 : 8090);
      const effectiveEnd =
        rangeEnd ?? (rangeStart !== null ? Math.min(65535, effectiveStart + 500) : 65000);
      const scanned = await findNextFreePort({
        protocol,
        startPort: effectiveStart,
        endPort: effectiveEnd,
        step,
        ignoreOwnerId,
        includeHostScan: true,
      });
      if (scanned !== null) {
        chosenPort = scanned;
        autoScanned = preferred !== null || rangeStart !== null;
      }
    }

    if (chosenPort === null) {
      const detail =
        lastConflicts.length > 0
          ? `Port ${protocol} ${preferred} is already in use by ${lastConflicts[0].detail}.`
          : `No free ${protocol} port available in requested range.`;
      return {
        ok: false,
        port: null,
        protocol,
        autoScanned: false,
        reservation: null,
        message: detail,
        error: detail,
        conflicts: lastConflicts,
      };
    }

    const reservation: PortBrokerReservation = {
      id: `lease-${crypto.randomBytes(6).toString('hex')}`,
      port: chosenPort,
      protocol,
      ownerId,
      ownerName,
      ownerCategory,
      role,
      unit,
      notes,
      createdAt: new Date().toISOString(),
      createdBy: cleanText(requestedBy, 64) || 'admin',
    };

    if (req.persist !== false) {
      let nextList = existingReservations;
      if (req.replaceExistingForRole) {
        nextList = existingReservations.filter(
          (r) => !(r.ownerId === ownerId && r.role === role && r.protocol === protocol)
        );
      }
      deps.setReservations([...nextList, reservation]);
      deps.persistState(`Port Broker reserved ${protocol} ${chosenPort} for ${ownerName} (${role})`);
      deps.appendLog(
        'port-broker',
        'INFO',
        `Reserved ${protocol} port ${chosenPort} for ${ownerName} [${role}]${autoScanned ? ' (auto-scanned)' : ''}`
      );
    }

    return {
      ok: true,
      port: chosenPort,
      protocol,
      autoScanned,
      reservation: req.persist !== false ? reservation : null,
      message: autoScanned
        ? `Auto-allocated collision-free ${protocol} port ${chosenPort} for ${ownerName}.`
        : `Reserved ${protocol} port ${chosenPort} for ${ownerName}.`,
    };
  }

  function releaseReservation(id: string): boolean {
    const cleanId = cleanText(id, 64);
    if (!cleanId) return false;
    const current = deps.getReservations() || [];
    const target = current.find((r) => r.id === cleanId);
    if (!target) return false;
    deps.setReservations(current.filter((r) => r.id !== cleanId));
    deps.persistState(`Port Broker released ${target.protocol} ${target.port} (${target.ownerName})`);
    deps.appendLog(
      'port-broker',
      'INFO',
      `Released ${target.protocol} port ${target.port} from ${target.ownerName} [${target.role}]`
    );
    return true;
  }

  function releaseOwner(ownerId: string, role?: string): number {
    const cleanOwner = cleanOwnerId(ownerId);
    const cleanRole = role ? cleanText(role, 80) : '';
    if (!cleanOwner) return 0;
    const current = deps.getReservations() || [];
    const next = current.filter((r) => {
      if (r.ownerId !== cleanOwner) return true;
      if (cleanRole && r.role !== cleanRole) return true;
      return false;
    });
    const removed = current.length - next.length;
    if (removed > 0) {
      deps.setReservations(next);
      deps.persistState(`Port Broker released ${removed} lease(s) for ${cleanOwner}`);
      deps.appendLog('port-broker', 'INFO', `Released ${removed} port lease(s) for owner ${cleanOwner}`);
    }
    return removed;
  }

  // ============================================================================
  // Express REST API (/api/port-broker)
  // ============================================================================
  const router = express.Router();

  router.get('/', async (req, res) => {
    try {
      const forceHostScan = req.query.refresh === '1' || req.query.refresh === 'true';
      const snapshot = await getSnapshot({ forceHostScan });
      res.json(snapshot);
    } catch (err) {
      res.status(500).json({ error: `Failed to inspect Port Broker registry: ${(err as Error).message}` });
    }
  });

  router.post('/check', async (req, res) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const protocol = parseProtocol(body.protocol) ?? 'UDP';
    const port = parseValidPort(body.port);
    const ignoreOwnerId = cleanOwnerId(body.ignoreOwnerId) || undefined;

    if (!port) {
      res.status(400).json({ error: 'Provide a valid integer port between 1 and 65535.' });
      return;
    }

    try {
      const result = await checkPort({
        port,
        protocol,
        ignoreOwnerId,
        includeHostScan: true,
      });
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: `Port availability check failed: ${(err as Error).message}` });
    }
  });

  router.post('/allocate', async (req, res) => {
    if (!deps.requireAdminSession(req, res)) return;
    if (deps.isDemoMode()) {
      res.status(403).json({ error: 'Port reservations are read-only in Demo Mode.' });
      return;
    }

    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const protocol = parseProtocol(body.protocol);
    if (!protocol) {
      res.status(400).json({ error: 'Protocol must be "UDP" or "TCP".' });
      return;
    }

    const allocReq: PortBrokerAllocateRequest = {
      ownerId: cleanOwnerId(body.ownerId),
      ownerName: cleanText(body.ownerName, 80),
      ownerCategory: parseCategory(body.ownerCategory),
      role: cleanText(body.role, 80),
      protocol,
      preferredPort: parseValidPort(body.preferredPort) ?? undefined,
      rangeStart: parseValidPort(body.rangeStart) ?? undefined,
      rangeEnd: parseValidPort(body.rangeEnd) ?? undefined,
      step: Number.isFinite(Number(body.step)) ? Number(body.step) : undefined,
      unit: cleanText(body.unit, 80) || undefined,
      notes: cleanText(body.notes, 200) || undefined,
      persist: body.persist !== false,
      replaceExistingForRole: Boolean(body.replaceExistingForRole),
    };

    try {
      const result = await allocatePort(allocReq, deps.getSessionUsername(req));
      if (!result.ok) {
        res.status(409).json(result);
        return;
      }
      const snapshot = await getSnapshot({ forceHostScan: false });
      res.status(201).json({ ...result, snapshot });
    } catch (err) {
      res.status(500).json({ error: `Port allocation failed: ${(err as Error).message}` });
    }
  });

  router.delete('/reservations/:id', async (req, res) => {
    if (!deps.requireAdminSession(req, res)) return;
    if (deps.isDemoMode()) {
      res.status(403).json({ error: 'Port reservations are read-only in Demo Mode.' });
      return;
    }

    const released = releaseReservation(req.params.id);
    if (!released) {
      res.status(404).json({ error: 'Port reservation not found.' });
      return;
    }

    const snapshot = await getSnapshot({ forceHostScan: false });
    res.json({ ok: true, releasedId: req.params.id, snapshot });
  });

  router.delete('/owners/:ownerId', async (req, res) => {
    if (!deps.requireAdminSession(req, res)) return;
    if (deps.isDemoMode()) {
      res.status(403).json({ error: 'Port reservations are read-only in Demo Mode.' });
      return;
    }

    const role = typeof req.query.role === 'string' ? req.query.role : undefined;
    const count = releaseOwner(req.params.ownerId, role);
    const snapshot = await getSnapshot({ forceHostScan: false });
    res.json({ ok: true, releasedCount: count, snapshot });
  });

  return {
    router,
    getSnapshot,
    checkPort,
    allocatePort,
    findNextFreePort,
    releaseReservation,
    releaseOwner,
    getOccupiedPorts,
  };
}
