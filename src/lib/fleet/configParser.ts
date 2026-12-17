import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { BeaconRfConfig } from './types';

export interface ScrapedHostConfig {
  callsign: string | null;
  nodeIds: string[];
  dmrId: string | null;
  dmrSsid: string | null;
  software: string[];
  activeModes: string[];
  rf: BeaconRfConfig;
  ports: Record<string, number>;
  scrapedSources: string[];
}

export interface DockerRadioContainer {
  containerId: string;
  containerName: string;
  image: string;
  callsign: string | null;
  nodeId: string | null;
  dmrId: string | null;
  dmrSsid: string | null;
  software: string[];
  activeModes: string[];
  rf: BeaconRfConfig;
  ports: Record<string, number>;
  webUiUrl: string | null;
  siteNote: string | null;
}

async function readTextSafe(filePath: string): Promise<string | null> {
  try {
    const stat = await fs.stat(filePath);
    if (!stat.isFile() || stat.size > 512 * 1024) return null;
    return await fs.readFile(filePath, 'utf8');
  } catch {
    return null;
  }
}

async function listDirSafe(dirPath: string): Promise<string[]> {
  try {
    return await fs.readdir(dirPath);
  } catch {
    return [];
  }
}

function parseIniSections(content: string): Map<string, Map<string, string>> {
  const sections = new Map<string, Map<string, string>>();
  let current = 'DEFAULT';
  sections.set(current, new Map());

  for (const rawLine of content.split(/\r?\n/)) {
    const stripped = rawLine.replace(/[;#].*$/, '').trim();
    if (!stripped) continue;

    const secMatch = /^\[([^\]]+)\]$/.exec(stripped);
    if (secMatch) {
      current = secMatch[1].trim();
      if (!sections.has(current)) sections.set(current, new Map());
      continue;
    }

    const eqIdx = stripped.indexOf('=');
    if (eqIdx > 0) {
      const key = stripped.slice(0, eqIdx).trim().toLowerCase();
      const val = stripped.slice(eqIdx + 1).trim();
      sections.get(current)!.set(key, val);
    }
  }
  return sections;
}

function parsePortNumber(raw: string | undefined): number | null {
  if (!raw) return null;
  const cleaned = raw.trim().replace(/^:/, '');
  const n = Number(cleaned);
  return Number.isInteger(n) && n >= 1 && n <= 65535 ? n : null;
}

function parseFreqMhz(raw: string | undefined): number | null {
  if (!raw) return null;
  const n = Number(raw.trim());
  if (!Number.isFinite(n) || n <= 0) return null;
  // MMDVM.ini stores frequencies in Hz (e.g., 438800000); overrides/labels may use MHz (438.8)
  const mhz = n >= 1_000_000 ? n / 1_000_000 : n;
  if (mhz < 1 || mhz > 10_000) return null;
  return Number(mhz.toFixed(5));
}

function parseAsteriskRpt(
  content: string,
  result: { nodeIds: Set<string>; ports: Record<string, number>; modes: Set<string> }
) {
  let currentNode: string | null = null;
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.replace(/;.*$/, '').trim();
    if (!line) continue;

    const secMatch = /^\[(\d{4,7})(?:\([^)]*\))?\]$/.exec(line);
    if (secMatch) {
      currentNode = secMatch[1];
      result.nodeIds.add(currentNode);
      continue;
    }
    if (line.startsWith('[')) {
      currentNode = null;
      continue;
    }

    // rxchannel = USRP/127.0.0.1:34001:32001  (txPort:rxPort)
    const usrpMatch = /^rxchannel\s*=\s*USRP\/[^:\s]+:(\d{2,5}):(\d{2,5})/i.exec(line);
    if (usrpMatch) {
      const txPort = parsePortNumber(usrpMatch[1]);
      const rxPort = parsePortNumber(usrpMatch[2]);
      const prefix = currentNode ? `asl_${currentNode}_usrp` : 'asl_usrp';
      if (txPort) result.ports[`${prefix}_tx`] = txPort;
      if (rxPort) result.ports[`${prefix}_rx`] = rxPort;
      continue;
    }

    if (/^rxchannel\s*=\s*(SimpleUSB|Radio\/usb|DAHDI)/i.test(line)) {
      result.modes.add('FM');
    }
  }
}

function parseAsteriskIax(content: string): number | null {
  const sections = parseIniSections(content);
  const general = sections.get('general') ?? sections.get('GENERAL') ?? sections.get('DEFAULT');
  const bindPort = parsePortNumber(general?.get('bindport'));
  return bindPort;
}

function parseMmdvmIni(
  content: string,
  target: {
    callsign: string | null;
    dmrId: string | null;
    dmrSsid: string | null;
    rf: BeaconRfConfig;
    modes: Set<string>;
    ports: Record<string, number>;
    software: Set<string>;
  },
  isBridge = false
) {
  const sections = parseIniSections(content);
  const general = sections.get('General') ?? sections.get('GENERAL');
  const info = sections.get('Info') ?? sections.get('INFO');
  const dmr = sections.get('DMR');
  const dmrNet = sections.get('DMR Network');
  const ysf = sections.get('System Fusion');
  const ysfNet = sections.get('System Fusion Network');
  const p25 = sections.get('P25');
  const p25Net = sections.get('P25 Network');
  const nxdn = sections.get('NXDN');
  const nxdnNet = sections.get('NXDN Network');
  const dstar = sections.get('D-Star') ?? sections.get('D-STAR');
  const dstarNet = sections.get('D-Star Network') ?? sections.get('D-STAR Network');

  target.software.add(isBridge ? 'DVSwitch' : 'MMDVMHost');

  const callsign = general?.get('callsign')?.toUpperCase();
  if (callsign && !target.callsign) {
    target.callsign = callsign;
  }

  const rawId = (dmr?.get('id') ?? general?.get('id') ?? '').replace(/\D/g, '');
  if (rawId.length >= 7 && !target.dmrId) {
    target.dmrId = rawId.slice(0, 7);
    if (rawId.length > 7) {
      target.dmrSsid = rawId.slice(7, 9);
    }
  }

  const rxMhz = parseFreqMhz(info?.get('rxfrequency'));
  const txMhz = parseFreqMhz(info?.get('txfrequency'));
  if (rxMhz && target.rf.rxFreqMhz === null) target.rf.rxFreqMhz = rxMhz;
  if (txMhz && target.rf.txFreqMhz === null) target.rf.txFreqMhz = txMhz;

  const cc = dmr?.get('colorcode');
  if (cc && !target.rf.toneOrCc) {
    target.rf.toneOrCc = `CC ${cc}`;
  }

  if (dmr?.get('enable') === '1') target.modes.add('DMR');
  if (ysf?.get('enable') === '1') target.modes.add('YSF');
  if (p25?.get('enable') === '1') target.modes.add('P25');
  if (nxdn?.get('enable') === '1') target.modes.add('NXDN');
  if (dstar?.get('enable') === '1') target.modes.add('D-STAR');

  const dmrPort = parsePortNumber(dmrNet?.get('port'));
  const dmrLocal = parsePortNumber(dmrNet?.get('local'));
  if (dmrPort) target.ports.dmr_master = dmrPort;
  if (dmrLocal) target.ports.dmr_local = dmrLocal;

  const ysfLocal = parsePortNumber(ysfNet?.get('localport'));
  const ysfGateway = parsePortNumber(ysfNet?.get('gatewayport'));
  if (ysfLocal) target.ports.ysf_local = ysfLocal;
  if (ysfGateway) target.ports.ysf_gateway = ysfGateway;

  const p25Local = parsePortNumber(p25Net?.get('localport'));
  const p25Gateway = parsePortNumber(p25Net?.get('gatewayport'));
  if (p25Local) target.ports.p25_local = p25Local;
  if (p25Gateway) target.ports.p25_gateway = p25Gateway;

  const nxdnLocal = parsePortNumber(nxdnNet?.get('localport'));
  const nxdnGateway = parsePortNumber(nxdnNet?.get('gatewayport'));
  if (nxdnLocal) target.ports.nxdn_local = nxdnLocal;
  if (nxdnGateway) target.ports.nxdn_gateway = nxdnGateway;

  const dstarLocal = parsePortNumber(dstarNet?.get('localport'));
  const dstarGateway = parsePortNumber(dstarNet?.get('gatewayport'));
  if (dstarLocal) target.ports.dstar_local = dstarLocal;
  if (dstarGateway) target.ports.dstar_gateway = dstarGateway;
}

function parseAnalogBridgeIni(
  content: string,
  ports: Record<string, number>,
  prefix = 'ab'
) {
  const sections = parseIniSections(content);
  const usrp = sections.get('USRP');
  const ambe = sections.get('AMBE_AUDIO');
  const general = sections.get('GENERAL');

  const usrpTx = parsePortNumber(usrp?.get('txport'));
  const usrpRx = parsePortNumber(usrp?.get('rxport'));
  const tlvTx = parsePortNumber(ambe?.get('txport'));
  const tlvRx = parsePortNumber(ambe?.get('rxport'));

  if (usrpTx) ports[`${prefix}_usrp_tx`] = usrpTx;
  if (usrpRx) ports[`${prefix}_usrp_rx`] = usrpRx;
  if (tlvTx) ports[`${prefix}_tlv_tx`] = tlvTx;
  if (tlvRx) ports[`${prefix}_tlv_rx`] = tlvRx;

  const emuAddr = general?.get('emulatoraddress');
  if (emuAddr) {
    const colon = emuAddr.lastIndexOf(':');
    const emuPort = colon >= 0 ? parsePortNumber(emuAddr.slice(colon + 1)) : null;
    if (emuPort) ports[`${prefix}_md380_emu`] = emuPort;
  }
}

export async function scrapeLocalHostConfigs(): Promise<ScrapedHostConfig> {
  const nodeIds = new Set<string>();
  const software = new Set<string>();
  const activeModes = new Set<string>();
  const ports: Record<string, number> = {};
  const scrapedSources: string[] = [];
  const rf: BeaconRfConfig = { rxFreqMhz: null, txFreqMhz: null, toneOrCc: null };

  let callsign: string | null = null;
  let dmrId: string | null = null;
  let dmrSsid: string | null = null;

  // 1. AllStarLink (/etc/asterisk/rpt.conf, /etc/asterisk/rpt.d/*.conf, /etc/asterisk/iax.conf)
  const [rptContent, iaxContent, rptDFiles] = await Promise.all([
    readTextSafe('/etc/asterisk/rpt.conf'),
    readTextSafe('/etc/asterisk/iax.conf'),
    listDirSafe('/etc/asterisk/rpt.d'),
  ]);

  if (rptContent) {
    software.add('ASL3');
    activeModes.add('ASL3');
    scrapedSources.push('/etc/asterisk/rpt.conf');
    parseAsteriskRpt(rptContent, { nodeIds, ports, modes: activeModes });
  }

  for (const fileName of rptDFiles) {
    if (!fileName.endsWith('.conf')) continue;
    const fullPath = path.join('/etc/asterisk/rpt.d', fileName);
    const subContent = await readTextSafe(fullPath);
    if (subContent) {
      software.add('ASL3');
      activeModes.add('ASL3');
      scrapedSources.push(fullPath);
      parseAsteriskRpt(subContent, { nodeIds, ports, modes: activeModes });
    }
  }

  if (iaxContent) {
    software.add('ASL3');
    scrapedSources.push('/etc/asterisk/iax.conf');
    const iaxBindPort = parseAsteriskIax(iaxContent);
    if (iaxBindPort) ports.iax2 = iaxBindPort;
  }

  // 2. MMDVMHost (/etc/MMDVM.ini) & DVSwitch MMDVM_Bridge
  const mmdvmPaths: Array<{ path: string; isBridge: boolean }> = [
    { path: '/etc/MMDVM.ini', isBridge: false },
    { path: '/opt/MMDVM_Bridge/MMDVM_Bridge.ini', isBridge: true },
  ];

  for (const candidate of mmdvmPaths) {
    const content = await readTextSafe(candidate.path);
    if (!content) continue;
    scrapedSources.push(candidate.path);
    const stateRef: {
      callsign: string | null;
      dmrId: string | null;
      dmrSsid: string | null;
      rf: BeaconRfConfig;
      modes: Set<string>;
      ports: Record<string, number>;
      software: Set<string>;
    } = { callsign, dmrId, dmrSsid, rf, modes: activeModes, ports, software };
    parseMmdvmIni(content, stateRef, candidate.isBridge);
    callsign = stateRef.callsign;
    dmrId = stateRef.dmrId;
    dmrSsid = stateRef.dmrSsid;
  }

  // 3. Analog_Bridge (/opt/Analog_Bridge/Analog_Bridge.ini + isolated /opt/dvswitch/instances/*)
  const abPrimary = await readTextSafe('/opt/Analog_Bridge/Analog_Bridge.ini');
  if (abPrimary) {
    software.add('DVSwitch');
    scrapedSources.push('/opt/Analog_Bridge/Analog_Bridge.ini');
    parseAnalogBridgeIni(abPrimary, ports, 'ab');
  }

  const instanceDirs = await listDirSafe('/opt/dvswitch/instances');
  for (const slug of instanceDirs.slice(0, 16)) {
    if (!/^[a-z0-9._-]+$/i.test(slug)) continue;
    const instDir = path.join('/opt/dvswitch/instances', slug);
    const abInstPath = path.join(instDir, `Analog_Bridge_${slug}.ini`);
    const mmdvmInstPath = path.join(instDir, `mmdvm_bridge-${slug}.ini`);
    const [abInst, mmdvmInst] = await Promise.all([
      readTextSafe(abInstPath),
      readTextSafe(mmdvmInstPath),
    ]);
    if (abInst) {
      software.add('DVSwitch');
      scrapedSources.push(abInstPath);
      parseAnalogBridgeIni(abInst, ports, `ab_${slug}`);
    }
    if (mmdvmInst) {
      software.add('DVSwitch');
      scrapedSources.push(mmdvmInstPath);
      const stateRef: {
        callsign: string | null;
        dmrId: string | null;
        dmrSsid: string | null;
        rf: BeaconRfConfig;
        modes: Set<string>;
        ports: Record<string, number>;
        software: Set<string>;
      } = { callsign, dmrId, dmrSsid, rf, modes: activeModes, ports, software };
      parseMmdvmIni(mmdvmInst, stateRef, true);
      callsign = stateRef.callsign;
      dmrId = stateRef.dmrId;
      dmrSsid = stateRef.dmrSsid;
    }
  }

  return {
    callsign,
    nodeIds: Array.from(nodeIds),
    dmrId,
    dmrSsid,
    software: Array.from(software),
    activeModes: Array.from(activeModes),
    rf,
    ports,
    scrapedSources,
  };
}

interface RawDockerContainer {
  Id?: string;
  Names?: string[];
  Image?: string;
  State?: string;
  Labels?: Record<string, string>;
  Ports?: Array<{
    IP?: string;
    PrivatePort?: number;
    PublicPort?: number;
    Type?: string;
  }>;
}

const RADIO_CONTAINER_HINT =
  /(dockstar|allstar|asl3|asterisk|dvswitch|mmdvm|analog[_-]?bridge|ysf|p25|nxdn|xlx|svxlink|echolink|ham|radio)/i;

function queryDockerSocket(socketPath = '/var/run/docker.sock'): Promise<RawDockerContainer[] | null> {
  return new Promise((resolve) => {
    const req = http.request(
      {
        socketPath,
        path: '/containers/json',
        method: 'GET',
        timeout: 1500,
      },
      (res) => {
        if (!res.statusCode || res.statusCode < 200 || res.statusCode >= 300) {
          res.resume();
          resolve(null);
          return;
        }
        const chunks: Buffer[] = [];
        let total = 0;
        res.on('data', (chunk: Buffer) => {
          total += chunk.length;
          if (total <= 2 * 1024 * 1024) {
            chunks.push(chunk);
          }
        });
        res.on('end', () => {
          try {
            const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
            resolve(Array.isArray(parsed) ? (parsed as RawDockerContainer[]) : []);
          } catch {
            resolve(null);
          }
        });
      }
    );

    req.on('timeout', () => {
      req.destroy();
      resolve(null);
    });
    req.on('error', () => {
      resolve(null);
    });
    req.end();
  });
}

function sanitizeHttpUrl(raw: string | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
  } catch {
    // Reject malformed URLs
  }
  return null;
}

export async function scrapeDockerRadioContainers(
  localIp: string,
  socketPath = '/var/run/docker.sock'
): Promise<{ available: boolean; containers: DockerRadioContainer[] }> {
  try {
    await fs.access(socketPath);
  } catch {
    return { available: false, containers: [] };
  }

  const rawList = await queryDockerSocket(socketPath);
  if (rawList === null) {
    return { available: false, containers: [] };
  }

  const containers: DockerRadioContainer[] = [];

  for (const c of rawList) {
    if (c.State && c.State.toLowerCase() !== 'running') continue;
    const labels = c.Labels ?? {};
    const containerName = (c.Names?.[0] ?? c.Id?.slice(0, 12) ?? 'container').replace(/^\//, '');
    const image = c.Image ?? '';
    const hasRadioLabel = Object.keys(labels).some((k) => k.startsWith('com.radio.'));
    const looksLikeRadio =
      hasRadioLabel || RADIO_CONTAINER_HINT.test(containerName) || RADIO_CONTAINER_HINT.test(image);
    if (!looksLikeRadio) continue;

    const ports: Record<string, number> = {};
    let inferredWebPort: number | null = null;
    for (const p of c.Ports ?? []) {
      const hostPort = p.PublicPort ?? p.PrivatePort;
      if (!hostPort || hostPort < 1 || hostPort > 65535) continue;
      const proto = (p.Type || 'tcp').toLowerCase();
      const key =
        p.PrivatePort === 4569
          ? 'iax2'
          : p.PrivatePort === 62031 || p.PrivatePort === 62030
            ? 'dmr_master'
            : p.PrivatePort === 42000
              ? 'ysf_reflector'
              : `${proto}_${p.PrivatePort ?? hostPort}`;
      ports[key] = hostPort;
      if (
        proto === 'tcp' &&
        p.PublicPort &&
        (p.PrivatePort === 80 || p.PrivatePort === 443 || p.PrivatePort === 8080 || p.PrivatePort === 3000 || p.PrivatePort === 3099)
      ) {
        inferredWebPort = p.PublicPort;
      }
    }

    const software = new Set<string>(['DockStar']);
    if (labels['com.radio.software']) {
      for (const s of labels['com.radio.software'].split(',')) {
        const clean = s.trim();
        if (clean) software.add(clean);
      }
    } else {
      if (/asl|allstar|asterisk/i.test(image + containerName)) software.add('ASL3');
      if (/dvswitch|analog[_-]?bridge/i.test(image + containerName)) software.add('DVSwitch');
      if (/mmdvm/i.test(image + containerName)) software.add('MMDVMHost');
    }

    const activeModes = new Set<string>();
    if (labels['com.radio.modes']) {
      for (const m of labels['com.radio.modes'].split(',')) {
        const clean = m.trim().toUpperCase();
        if (clean) activeModes.add(clean);
      }
    } else if (software.has('ASL3')) {
      activeModes.add('ASL3');
    }

    const rf: BeaconRfConfig = {
      rxFreqMhz: parseFreqMhz(labels['com.radio.rx_freq']),
      txFreqMhz: parseFreqMhz(labels['com.radio.tx_freq'] ?? labels['com.radio.rx_freq']),
      toneOrCc: labels['com.radio.tone_or_cc']?.trim() || null,
    };

    const webUiUrl =
      sanitizeHttpUrl(labels['com.radio.webui_url']) ??
      (inferredWebPort ? `http://${localIp}:${inferredWebPort}` : null);

    containers.push({
      containerId: (c.Id ?? containerName).slice(0, 16),
      containerName,
      image,
      callsign: labels['com.radio.callsign']?.trim().toUpperCase() || null,
      nodeId: labels['com.radio.node_id']?.trim() || null,
      dmrId: labels['com.radio.dmr_id']?.replace(/\D/g, '').slice(0, 7) || null,
      dmrSsid: labels['com.radio.dmr_ssid']?.replace(/\D/g, '').slice(0, 2) || null,
      software: Array.from(software),
      activeModes: Array.from(activeModes),
      rf,
      ports,
      webUiUrl,
      siteNote: labels['com.radio.site_note']?.trim().slice(0, 160) || null,
    });
  }

  return { available: true, containers };
}

export function detectPrimaryLocalIp(): string {
  const ifaces = os.networkInterfaces();
  let fallback: string | null = null;
  for (const [name, addrs] of Object.entries(ifaces)) {
    if (!addrs) continue;
    for (const addr of addrs) {
      if (addr.family !== 'IPv4' || addr.internal) continue;
      if (/^(docker|br-|veth|virbr|tun|tailscale)/i.test(name)) {
        if (!fallback) fallback = addr.address;
        continue;
      }
      return addr.address;
    }
  }
  return fallback ?? '127.0.0.1';
}
