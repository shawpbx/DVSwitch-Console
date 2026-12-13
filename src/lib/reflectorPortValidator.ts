import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type {
  AllStarConfig,
  AnalogReflectorConfig,
  BridgeConfig,
  InstallerOptions,
  PortBrokerReservation,
  Qx18bConfig,
  ReflectorInstance,
  ReflectorPortConflict,
  ReflectorType,
  WebPyucConfig,
} from '../types/dvswitch.ts';
import {
  getDmrLocalPort,
  getNxdnInstancePorts,
  getP25InstancePorts,
  getReflectorBinaryName,
  getWebPyucStackPorts,
  getYsfInstancePorts,
  REFLECTOR_DEFAULT_PORTS,
} from './generators.ts';

const execFileAsync = promisify(execFile);

export interface PortValidationStateInput {
  reflectors: ReflectorInstance[];
  bridges: BridgeConfig[];
  allstar: AllStarConfig;
  analogReflector: AnalogReflectorConfig;
  installer: InstallerOptions;
  qx18b?: Qx18bConfig;
  webPyuc?: WebPyucConfig;
  portReservations?: PortBrokerReservation[];
}

interface LiveSocketEntry {
  port: number;
  protocol: 'udp' | 'tcp';
  processName: string;
  pid: number | null;
  localAddress: string;
}

function parseSsOutput(raw: string, protocol: 'udp' | 'tcp'): LiveSocketEntry[] {
  const entries: LiveSocketEntry[] = [];
  for (const rawLine of raw.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const cols = line.split(/\s+/);
    // `ss -H -ulnp` / `ss -H -tlnp` columns:
    // [0]=State [1]=Recv-Q [2]=Send-Q [3]=LocalAddress:Port [4]=PeerAddress:Port [5..]=users:(("proc",pid=123,fd=4))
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
    const processName = procMatch ? procMatch[1] : 'system process';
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

export async function scanLiveSystemListeningPorts(isLiveMode: boolean): Promise<LiveSocketEntry[]> {
  if (!isLiveMode) return [];
  const results: LiveSocketEntry[] = [];
  const seen = new Set<string>();

  for (const [flag, proto] of [
    ['-ulnp', 'udp'],
    ['-tlnp', 'tcp'],
  ] as const) {
    try {
      const { stdout } = await execFileAsync('ss', ['-H', flag], { timeout: 4000 });
      for (const entry of parseSsOutput(stdout, proto)) {
        const key = `${entry.protocol}:${entry.port}:${entry.processName}`;
        if (seen.has(key)) continue;
        seen.add(key);
        results.push(entry);
      }
    } catch {
      // Fallback gracefully if ss is unavailable in container/workbench
    }
  }
  return results;
}

export function collectConfiguredServicePorts(
  state: PortValidationStateInput,
  excludeReflectorId?: string
): ReflectorPortConflict[] {
  const conflicts: ReflectorPortConflict[] = [];
  const add = (
    rawPort: unknown,
    protocol: 'udp' | 'tcp',
    source: 'reflector' | 'dvswitch',
    owner: string,
    detail: string,
    reflectorId?: string
  ) => {
    const port = Number(rawPort);
    if (!Number.isInteger(port) || port < 1 || port > 65535) return;
    conflicts.push({ port, protocol, source, owner, detail, reflectorId });
  };

  // 1. All configured reflectors (excluding the one currently being edited)
  for (const ref of state.reflectors || []) {
    if (excludeReflectorId && ref.id === excludeReflectorId) continue;
    add(
      ref.port,
      'udp',
      'reflector',
      `${ref.type}Reflector · ${ref.label}`,
      `Assigned to reflector "${ref.label}" (${ref.type}, slug ${ref.slug})`,
      ref.id
    );
  }

  // 2. All configured DVSwitch bridges
  for (const b of state.bridges || []) {
    const bName = b.name || b.id;
    add(b.tlvRxPort, 'udp', 'dvswitch', `Bridge ${bName}`, 'Analog_Bridge TLV RX port');
    add(b.tlvTxPort, 'udp', 'dvswitch', `Bridge ${bName}`, 'Analog_Bridge TLV TX port');
    add(b.usrpRxPort, 'udp', 'dvswitch', `Bridge ${bName}`, 'AllStar USRP RX port');
    add(b.usrpTxPort, 'udp', 'dvswitch', `Bridge ${bName}`, 'AllStar USRP TX port');
    if (b.mode !== 'P25' && b.vocoderEngine === 'md380-emu') {
      add(b.vocoderPort, 'udp', 'dvswitch', `Bridge ${bName}`, 'md380-emu vocoder port');
    }
    if (b.mode === 'YSF') {
      const ysfPorts = getYsfInstancePorts(b, state.bridges);
      add(ysfPorts.networkPort, 'udp', 'dvswitch', `YSFGateway (${bName})`, 'YSFGateway [YSF Network] Port');
      add(ysfPorts.rptPort, 'udp', 'dvswitch', `YSFGateway (${bName})`, 'YSFGateway RptPort');
      add(ysfPorts.localPort, 'udp', 'dvswitch', `YSFGateway (${bName})`, 'YSFGateway LocalPort');
      add(ysfPorts.remotePort, 'udp', 'dvswitch', `YSFGateway (${bName})`, 'YSFGateway Remote Commands');
    }
    if (b.mode === 'DMR') {
      add(getDmrLocalPort(b, state.bridges), 'udp', 'dvswitch', `MMDVM_Bridge (${bName})`, 'DMR Network Local port');
    }
    if (b.mode === 'P25') {
      const p25Ports = getP25InstancePorts(b, state.bridges);
      add(p25Ports.networkPort, 'udp', 'dvswitch', `P25Gateway (${bName})`, 'P25Gateway [Network] Port');
      add(p25Ports.rptPort, 'udp', 'dvswitch', `P25Gateway (${bName})`, 'P25Gateway RptPort');
      add(p25Ports.localPort, 'udp', 'dvswitch', `P25Gateway (${bName})`, 'P25Gateway LocalPort');
      add(p25Ports.remotePort, 'udp', 'dvswitch', `P25Gateway (${bName})`, 'P25Gateway Remote Commands');
    }
    if (b.mode === 'NXDN') {
      const nxdnPorts = getNxdnInstancePorts(b, state.bridges);
      add(nxdnPorts.networkPort, 'udp', 'dvswitch', `NXDNGateway (${bName})`, 'NXDNGateway [Network] Port');
      add(nxdnPorts.rptPort, 'udp', 'dvswitch', `NXDNGateway (${bName})`, 'NXDNGateway RptPort');
      add(nxdnPorts.localPort, 'udp', 'dvswitch', `NXDNGateway (${bName})`, 'NXDNGateway LocalPort');
      add(nxdnPorts.remotePort, 'udp', 'dvswitch', `NXDNGateway (${bName})`, 'NXDNGateway Remote Commands');
    }
  }

  // 2b. Standalone Web pyUC stack
  if (state.webPyuc && state.webPyuc.enabled !== false) {
    add(state.webPyuc.usrpRxPort, 'udp', 'dvswitch', 'Web pyUC', 'Web pyUC Direct USRP RX');
    add(state.webPyuc.usrpTxPort, 'udp', 'dvswitch', 'Web pyUC', 'Web pyUC Direct USRP TX');
    if (state.webPyuc.vocoderPort) {
      add(state.webPyuc.vocoderPort, 'udp', 'dvswitch', 'Web pyUC', 'Web pyUC Vocoder port');
    }
    const stack = getWebPyucStackPorts(state.bridges || []);
    for (const p of [
      stack.dmr.tlvTx, stack.dmr.tlvRx, stack.dmr.localPort,
      stack.dstar.tlvTx, stack.dstar.tlvRx, stack.dstar.gatewayPort, stack.dstar.localPort,
      stack.ysf.tlvTx, stack.ysf.tlvRx, stack.ysf.rptPort, stack.ysf.localPort, stack.ysf.networkPort, stack.ysf.remotePort,
      stack.p25.tlvTx, stack.p25.tlvRx, stack.p25.rptPort, stack.p25.localPort, stack.p25.networkPort, stack.p25.remotePort,
      stack.nxdn.tlvTx, stack.nxdn.tlvRx, stack.nxdn.rptPort, stack.nxdn.localPort, stack.nxdn.networkPort, stack.nxdn.remotePort,
      stack.stfu.tlvTx, stack.stfu.tlvRx,
    ]) {
      add(p, 'udp', 'dvswitch', 'Web pyUC', 'Web pyUC isolated stack UDP port');
    }
  }

  // 3. Analog_Reflector
  if (state.analogReflector) {
    const arWs = Number(String(state.analogReflector.wsPort || '').replace(/\D/g, ''));
    const arMobile = Number(String(state.analogReflector.mobilePort || '').replace(/\D/g, ''));
    add(arWs, 'tcp', 'dvswitch', 'Analog_Reflector', 'WebRTC / hUC HTTPS port');
    add(arMobile, 'udp', 'dvswitch', 'Analog_Reflector', 'DVSwitch Mobile UDP port');
    add(state.analogReflector.usrpTxPort, 'udp', 'dvswitch', 'Analog_Reflector', 'USRP TX port');
    add(state.analogReflector.usrpRxPort, 'udp', 'dvswitch', 'Analog_Reflector', 'USRP RX port');
  }

  // 4. AllStarLink 3 & EchoLink
  if (state.allstar) {
    add(state.allstar.iaxPort || state.installer?.aslIaxPort || 4569, 'udp', 'dvswitch', 'AllStarLink 3 (Asterisk)', 'IAX2 signaling port');
    add(5038, 'tcp', 'dvswitch', 'AllStarLink 3 (Asterisk)', 'Asterisk Manager Interface (AMI)');
    if (state.allstar.echolink?.enabled) {
      add(5198, 'udp', 'dvswitch', 'EchoLink (chan_echolink)', 'EchoLink RTP audio port');
      add(5199, 'udp', 'dvswitch', 'EchoLink (chan_echolink)', 'EchoLink RTCP control port');
    }
  }

  // 5. WebGUI HTTP / HTTPS
  if (state.installer) {
    add(state.installer.webGuiPort, 'tcp', 'dvswitch', 'DVSwitch WebGUI', 'WebGUI HTTP port');
    if (state.installer.webGuiHttpsEnabled !== false && state.installer.webGuiHttpsPort) {
      add(state.installer.webGuiHttpsPort, 'tcp', 'dvswitch', 'DVSwitch WebGUI', 'WebGUI HTTPS port');
    }
  }

  // 6. QX-18B USRP client
  if (state.qx18b?.enabled) {
    add(state.qx18b.usrpTxPort, 'udp', 'dvswitch', 'QX-18B USRP', 'QX-18B USRP TX port');
    add(state.qx18b.usrpRxPort, 'udp', 'dvswitch', 'QX-18B USRP', 'QX-18B USRP RX port');
  }

  // 7. Central Port Broker explicit leases / plugin reservations
  for (const resv of state.portReservations || []) {
    add(
      resv.port,
      resv.protocol.toLowerCase() as 'udp' | 'tcp',
      'dvswitch',
      resv.ownerName,
      `Port Broker lease (${resv.role})`
    );
  }

  return conflicts;
}

export async function collectAllOccupiedPorts(
  state: PortValidationStateInput,
  isLiveMode: boolean,
  excludeReflectorId?: string
): Promise<ReflectorPortConflict[]> {
  const configured = collectConfiguredServicePorts(state, excludeReflectorId);
  const liveSockets = await scanLiveSystemListeningPorts(isLiveMode);

  const editingRef = excludeReflectorId
    ? (state.reflectors || []).find((r) => r.id === excludeReflectorId)
    : undefined;
  const editingBinary = editingRef ? getReflectorBinaryName(editingRef.type).toLowerCase() : null;

  const combined: ReflectorPortConflict[] = [...configured];
  const configuredPortSet = new Set(configured.map((c) => `${c.protocol}:${c.port}`));

  for (const sock of liveSockets) {
    // Allow an existing reflector to keep its own currently bound UDP port while running
    if (
      editingRef &&
      sock.protocol === 'udp' &&
      sock.port === editingRef.port &&
      editingBinary &&
      sock.processName.toLowerCase().includes(editingBinary)
    ) {
      continue;
    }

    // Don't double-report if already matched by an exact configured service on same proto+port
    const key = `${sock.protocol}:${sock.port}`;
    if (configuredPortSet.has(key)) continue;

    combined.push({
      port: sock.port,
      protocol: sock.protocol,
      source: 'system',
      owner: sock.processName,
      detail: `Active system listener on ${sock.localAddress} (${sock.protocol.toUpperCase()}${sock.pid ? `, PID ${sock.pid}` : ''})`,
    });
  }

  return combined;
}

export function findNextAvailableReflectorPort(
  type: ReflectorType,
  occupied: ReflectorPortConflict[],
  preferredStart?: number
): number {
  const usedUdp = new Set(occupied.filter((c) => c.protocol === 'udp').map((c) => c.port));
  const start = Math.max(1024, Math.min(65000, preferredStart || REFLECTOR_DEFAULT_PORTS[type]));
  for (let p = start; p <= 65535; p += 1) {
    if (!usedUdp.has(p)) return p;
  }
  for (let p = 40000; p < start; p += 1) {
    if (!usedUdp.has(p)) return p;
  }
  return start;
}

export async function validateReflectorPort(opts: {
  port: number;
  type: ReflectorType;
  state: PortValidationStateInput;
  isLiveMode: boolean;
  excludeReflectorId?: string;
}): Promise<{
  available: boolean;
  conflicts: ReflectorPortConflict[];
  suggestedPort: number;
}> {
  const { port, type, state, isLiveMode, excludeReflectorId } = opts;
  const occupied = await collectAllOccupiedPorts(state, isLiveMode, excludeReflectorId);
  const conflicts: ReflectorPortConflict[] = [];

  if (!Number.isInteger(port) || port < 1024 || port > 65535) {
    conflicts.push({
      port: Number.isFinite(port) ? Math.round(port) : 0,
      protocol: 'udp',
      source: 'system',
      owner: 'Port Range Policy',
      detail: 'Reflector UDP port must be an unprivileged port between 1024 and 65535.',
    });
  } else {
    // Reflectors bind UDP; block any UDP conflict across reflectors, DVSwitch services, and live OS listeners
    for (const item of occupied) {
      if (item.port === port && item.protocol === 'udp') {
        conflicts.push(item);
      }
    }
  }

  const suggestedPort = findNextAvailableReflectorPort(type, occupied);
  return {
    available: conflicts.length === 0,
    conflicts,
    suggestedPort,
  };
}
