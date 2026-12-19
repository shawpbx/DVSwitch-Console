import fs from 'node:fs';
import os from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type {
  NetworkActionResult,
  NetworkBackend,
  NetworkInterfaceInfo,
  NetworkInterfaceType,
  NetworkIpMethod,
  NetworkStatusResponse,
  WifiAccessPoint,
  WifiApBand,
  WifiApFallbackStatus,
  WifiSavedProfile,
} from '../types/dvswitch';

const execFileAsync = promisify(execFile);

const AP_FALLBACK_PROFILE_NAME = 'dvswitch-fallback-ap';
const AP_FALLBACK_DEFAULT_SSID = 'DVSwitch-Console';
const AP_FALLBACK_DEFAULT_SECURITY: 'open' | 'wpa' = 'open';
const AP_FALLBACK_DEFAULT_BAND: WifiApBand = 'bg';
const AP_FALLBACK_DEFAULT_CHANNEL = 6;
const AP_FALLBACK_DEFAULT_PRIORITY = -100;
const CLIENT_WIFI_MIN_PRIORITY = 10;
const AP_FALLBACK_DEFAULT_IP = '10.42.0.1';
const AP_FALLBACK_DEFAULT_PREFIX = 24;
const ALLOWED_5GHZ_CHANNELS = new Set([36, 40, 44, 48, 149, 153, 157, 161, 165]);

const IFACE_NAME_REGEX = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,14}$/;
const IPV4_REGEX =
  /^(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)$/;
const HOSTNAME_REGEX = /^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?$/;
const COUNTRY_CODE_REGEX = /^[A-Z]{2}$/;
const CONTROL_CHAR_REGEX = /[\x00-\x1f\x7f]/;

export function validateInterfaceName(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!IFACE_NAME_REGEX.test(trimmed)) return null;
  if (trimmed === 'lo') return null;
  return trimmed;
}

export function validateIpv4(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!IPV4_REGEX.test(trimmed)) return null;
  return trimmed;
}

export function validatePrefix(raw: unknown): number | null {
  const n = typeof raw === 'number' ? raw : Number(String(raw ?? '').trim());
  if (!Number.isInteger(n) || n < 1 || n > 32) return null;
  return n;
}

export function validateDnsList(raw: unknown): string[] | null {
  if (raw === undefined || raw === null || raw === '') return [];
  const items = Array.isArray(raw)
    ? raw.map((v) => String(v ?? '').trim())
    : typeof raw === 'string'
    ? raw.split(/[\s,;]+/).map((v) => v.trim())
    : null;
  if (!items) return null;
  const result: string[] = [];
  for (const item of items) {
    if (!item) continue;
    const valid = validateIpv4(item);
    if (!valid) return null;
    if (!result.includes(valid)) result.push(valid);
  }
  if (result.length > 4) return null;
  return result;
}

export function validateWifiSsid(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || CONTROL_CHAR_REGEX.test(trimmed)) return null;
  const byteLen = Buffer.byteLength(trimmed, 'utf8');
  if (byteLen < 1 || byteLen > 32) return null;
  return trimmed;
}

export function validateWifiPassphrase(
  raw: unknown,
  security: 'wpa' | 'open'
): { ok: true; value: string } | { ok: false; error: string } {
  if (security === 'open') {
    return { ok: true, value: '' };
  }
  if (typeof raw !== 'string') {
    return { ok: false, error: 'WiFi passphrase is required for secured networks.' };
  }
  if (CONTROL_CHAR_REGEX.test(raw)) {
    return { ok: false, error: 'WiFi passphrase cannot contain control characters.' };
  }
  if (raw.length === 64 && /^[0-9a-fA-F]{64}$/.test(raw)) {
    return { ok: true, value: raw };
  }
  if (raw.length < 8 || raw.length > 63) {
    return {
      ok: false,
      error: 'WPA/WPA2/WPA3 passphrase must be between 8 and 63 characters.',
    };
  }
  return { ok: true, value: raw };
}

export function validateHostname(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!HOSTNAME_REGEX.test(trimmed)) return null;
  return trimmed;
}

export function validateWifiCountry(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const upper = raw.trim().toUpperCase();
  if (!COUNTRY_CODE_REGEX.test(upper)) return null;
  return upper;
}

export function validateProfileName(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 128) return null;
  if (trimmed.startsWith('-') || CONTROL_CHAR_REGEX.test(trimmed)) return null;
  return trimmed;
}

/**
 * Splits a single `nmcli -t` colon-delimited line while respecting `\:` and `\\` escapes.
 */
export function splitNmcliTerseLine(line: string): string[] {
  const fields: string[] = [];
  let current = '';
  let escaping = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (escaping) {
      current += ch;
      escaping = false;
    } else if (ch === '\\') {
      escaping = true;
    } else if (ch === ':') {
      fields.push(current);
      current = '';
    } else {
      current += ch;
    }
  }
  if (escaping) current += '\\';
  fields.push(current);
  return fields;
}

function frequencyToBand(freqMhz: number | null): WifiAccessPoint['band'] {
  if (!freqMhz || !Number.isFinite(freqMhz)) return 'Unknown';
  if (freqMhz >= 2400 && freqMhz <= 2500) return '2.4 GHz';
  if (freqMhz >= 5000 && freqMhz <= 5900) return '5 GHz';
  if (freqMhz >= 5925 && freqMhz <= 7125) return '6 GHz';
  return 'Unknown';
}

function findBinary(candidates: string[]): string | null {
  for (const p of candidates) {
    try {
      if (fs.existsSync(p)) return p;
    } catch {
      // ignore
    }
  }
  return null;
}

async function runCmd(
  binary: string,
  args: string[],
  timeout = 12_000,
  extraEnv?: Record<string, string>
): Promise<{ ok: boolean; stdout: string; stderr: string; error?: string }> {
  try {
    const { stdout, stderr } = await execFileAsync(binary, args, {
      timeout,
      maxBuffer: 2 * 1024 * 1024,
      env: { ...process.env, LC_ALL: 'C', LANG: 'C', ...(extraEnv ?? {}) },
    });
    return {
      ok: true,
      stdout: String(stdout ?? ''),
      stderr: String(stderr ?? ''),
    };
  } catch (err: unknown) {
    const e = err as { stdout?: string; stderr?: string; message?: string };
    return {
      ok: false,
      stdout: String(e?.stdout ?? ''),
      stderr: String(e?.stderr ?? ''),
      error: String(e?.stderr || e?.message || 'Command failed').trim(),
    };
  }
}

async function isNetworkManagerInstalledLive(): Promise<boolean> {
  const nmcliBin = findBinary(['/usr/bin/nmcli', '/bin/nmcli']);
  const dpkgQueryBin = findBinary(['/usr/bin/dpkg-query', '/bin/dpkg-query']);
  if (dpkgQueryBin) {
    const res = await runCmd(
      dpkgQueryBin,
      ['-W', '-f=${Status}', 'network-manager'],
      5000
    );
    if (res.ok && res.stdout.includes('install ok installed')) {
      return true;
    }
  }
  return Boolean(nmcliBin);
}

function parseResolvConfDns(): string[] {
  const servers: string[] = [];
  try {
    if (!fs.existsSync('/etc/resolv.conf')) return servers;
    const content = fs.readFileSync('/etc/resolv.conf', 'utf8');
    for (const line of content.split(/\r?\n/)) {
      const m = line.match(/^\s*nameserver\s+(\S+)/i);
      if (m) {
        const ip = validateIpv4(m[1]);
        if (ip && !servers.includes(ip)) servers.push(ip);
      }
    }
  } catch {
    // ignore
  }
  return servers;
}

function readWifiCountryLive(iwBin: string | null): Promise<string | null> {
  return (async () => {
    if (iwBin) {
      const res = await runCmd(iwBin, ['reg', 'get'], 4000);
      if (res.ok) {
        const m = res.stdout.match(/^\s*country\s+([A-Z]{2}):/m);
        if (m && m[1] !== '00') return m[1];
      }
    }
    try {
      if (fs.existsSync('/etc/wpa_supplicant/wpa_supplicant.conf')) {
        const txt = fs.readFileSync('/etc/wpa_supplicant/wpa_supplicant.conf', 'utf8');
        const m = txt.match(/^\s*country=([A-Z]{2})\b/m);
        if (m) return m[1];
      }
    } catch {
      // ignore
    }
    return null;
  })();
}

// ============================================================================
// Workbench (Non-Live / Preview / Demo) Interactive State
// ============================================================================

interface WorkbenchNetworkState {
  hostname: string;
  wifiRadioEnabled: boolean;
  wifiCountry: string;
  interfaces: NetworkInterfaceInfo[];
  savedWifiProfiles: WifiSavedProfile[];
  availableNetworks: WifiAccessPoint[];
  apFallback: WifiApFallbackStatus;
  lastScannedAt: string | null;
}

let workbenchState: WorkbenchNetworkState | null = null;

function getWorkbenchState(): WorkbenchNetworkState {
  if (workbenchState) return workbenchState;

  let detectedIp = '192.168.1.50';
  let detectedMac = 'dc:a6:32:4b:18:90';
  try {
    const nets = os.networkInterfaces();
    for (const [name, entries] of Object.entries(nets)) {
      if (name === 'lo' || !entries) continue;
      const v4 = entries.find((e) => e.family === 'IPv4' && !e.internal);
      if (v4) {
        detectedIp = v4.address;
        if (v4.mac && v4.mac !== '00:00:00:00:00:00') detectedMac = v4.mac;
        break;
      }
    }
  } catch {
    // ignore
  }

  const hostName = (() => {
    try {
      return validateHostname(os.hostname()) || 'allstar-node';
    } catch {
      return 'allstar-node';
    }
  })();

  const parts = detectedIp.split('.');
  const gw =
    parts.length === 4 ? `${parts[0]}.${parts[1]}.${parts[2]}.1` : '192.168.1.1';

  workbenchState = {
    hostname: hostName,
    wifiRadioEnabled: true,
    wifiCountry: 'US',
    interfaces: [
      {
        name: 'eth0',
        type: 'ethernet',
        state: 'connected',
        macAddress: detectedMac,
        ipv4Address: detectedIp,
        ipv4Prefix: 24,
        ipv4Gateway: gw,
        dnsServers: ['1.1.1.1', '8.8.8.8'],
        ipv6Address: null,
        method: 'dhcp',
        connectionName: 'Wired connection 1',
        ssid: null,
        signal: null,
        frequencyMhz: null,
        speedMbps: 1000,
        autoconnect: true,
      },
      {
        name: 'wlan0',
        type: 'wifi',
        state: 'disconnected',
        macAddress: 'dc:a6:32:4b:18:91',
        ipv4Address: null,
        ipv4Prefix: null,
        ipv4Gateway: null,
        dnsServers: [],
        ipv6Address: null,
        method: 'dhcp',
        connectionName: null,
        ssid: null,
        signal: null,
        frequencyMhz: null,
        speedMbps: null,
        autoconnect: true,
      },
    ],
    savedWifiProfiles: [
      {
        name: 'Shack-5G',
        ssid: 'Shack-5G',
        iface: 'wlan0',
        autoconnect: true,
        priority: 10,
        active: false,
        security: 'WPA2/WPA3',
      },
    ],
    availableNetworks: [
      {
        ssid: 'Shack-5G',
        bssid: 'A4:2B:B0:41:12:9C',
        signal: 88,
        frequencyMhz: 5180,
        channel: 36,
        band: '5 GHz',
        security: 'WPA2/WPA3',
        inUse: false,
        saved: true,
      },
      {
        ssid: 'RepeaterSite-2.4G',
        bssid: '78:8A:20:9C:55:10',
        signal: 74,
        frequencyMhz: 2437,
        channel: 6,
        band: '2.4 GHz',
        security: 'WPA2',
        inUse: false,
        saved: false,
      },
      {
        ssid: 'MobileHotspot',
        bssid: 'C2:56:27:1A:84:02',
        signal: 62,
        frequencyMhz: 2462,
        channel: 11,
        band: '2.4 GHz',
        security: 'WPA2',
        inUse: false,
        saved: false,
      },
      {
        ssid: 'FieldDay-Guest',
        bssid: 'D4:6E:0E:77:31:4A',
        signal: 49,
        frequencyMhz: 2412,
        channel: 1,
        band: '2.4 GHz',
        security: 'Open',
        inUse: false,
        saved: false,
      },
    ],
    apFallback: {
      enabled: true,
      active: false,
      profileExists: true,
      profileName: AP_FALLBACK_PROFILE_NAME,
      ssid: AP_FALLBACK_DEFAULT_SSID,
      security: AP_FALLBACK_DEFAULT_SECURITY,
      hasPassphrase: false,
      band: AP_FALLBACK_DEFAULT_BAND,
      channel: AP_FALLBACK_DEFAULT_CHANNEL,
      ipv4Address: AP_FALLBACK_DEFAULT_IP,
      ipv4Prefix: AP_FALLBACK_DEFAULT_PREFIX,
      iface: 'wlan0',
      apPriority: AP_FALLBACK_DEFAULT_PRIORITY,
      clientMinPriority: CLIENT_WIFI_MIN_PRIORITY,
      higherPriorityWifiCount: 1,
      dnsmasqAvailable: true,
    },
    lastScannedAt: new Date().toISOString(),
  };

  return workbenchState;
}

function buildWorkbenchResponse(): NetworkStatusResponse {
  const wb = getWorkbenchState();
  const connected = wb.interfaces.find((i) => i.state === 'connected') ?? wb.interfaces[0];
  const wifiIface = wb.interfaces.find((i) => i.type === 'wifi') ?? null;

  const higherPriorityWifiCount = wb.savedWifiProfiles.filter(
    (p) => p.autoconnect && p.priority > wb.apFallback.apPriority
  ).length;

  return {
    hostMode: 'workbench',
    canApply: false,
    backend: 'workbench',
    backendVersion: 'Preview Simulation',
    networkManagerInstalled: true,
    networkManagerActive: true,
    hostname: wb.hostname,
    defaultGateway: connected?.ipv4Gateway ?? null,
    primaryIp: connected?.ipv4Address ?? null,
    dnsServers: connected?.dnsServers ?? ['1.1.1.1', '8.8.8.8'],
    wifiSupported: Boolean(wifiIface),
    wifiRadioEnabled: wb.wifiRadioEnabled,
    wifiCountry: wb.wifiCountry,
    wifiInterface: wifiIface?.name ?? null,
    interfaces: wb.interfaces.map((i) => ({ ...i, dnsServers: [...i.dnsServers] })),
    savedWifiProfiles: wb.savedWifiProfiles.map((p) => ({ ...p })),
    availableNetworks: wb.wifiRadioEnabled
      ? wb.availableNetworks.map((n) => ({
          ...n,
          saved: wb.savedWifiProfiles.some((p) => p.ssid === n.ssid),
          inUse: wifiIface?.state === 'connected' && wifiIface.ssid === n.ssid,
        }))
      : [],
    apFallback: {
      ...wb.apFallback,
      iface: wifiIface?.name ?? wb.apFallback.iface,
      higherPriorityWifiCount,
    },
    lastScannedAt: wb.lastScannedAt,
    warning:
      'Running in workbench/preview mode — changes update the local preview state only. On a live Debian 13 / Raspberry Pi host running as root, NetworkManager (nmcli) applies live Ethernet and WiFi settings.',
  };
}

// ============================================================================
// Live Debian Inspection (NetworkManager primary, iproute2/iw fallback)
// ============================================================================

let lastLiveScanAt: string | null = null;
let cachedLiveScanResults: WifiAccessPoint[] = [];

function parseNmcliWifiList(
  stdout: string,
  savedSsids: Set<string>
): WifiAccessPoint[] {
  const byKey = new Map<string, WifiAccessPoint>();

  for (const rawLine of stdout.split(/\r?\n/)) {
    if (!rawLine.trim()) continue;
    const cols = splitNmcliTerseLine(rawLine);
    // Expected fields: IN-USE, SSID, BSSID, SIGNAL, FREQ, CHAN, SECURITY
    if (cols.length < 7) continue;
    const inUse = cols[0].trim() === '*';
    const ssid = cols[1].trim();
    if (!ssid) continue; // skip unnamed hidden beacons in visible scan list
    const bssid = cols[2].trim();
    const signal = Math.max(0, Math.min(100, Number.parseInt(cols[3], 10) || 0));
    const freqMatch = cols[4].match(/(\d+)/);
    const frequencyMhz = freqMatch ? Number.parseInt(freqMatch[1], 10) : null;
    const channelNum = Number.parseInt(cols[5], 10);
    const channel = Number.isFinite(channelNum) && channelNum > 0 ? channelNum : null;
    const rawSec = cols[6].trim();
    const security = !rawSec || rawSec === '--' ? 'Open' : rawSec;

    const ap: WifiAccessPoint = {
      ssid,
      bssid,
      signal,
      frequencyMhz,
      channel,
      band: frequencyToBand(frequencyMhz),
      security,
      inUse,
      saved: savedSsids.has(ssid),
    };

    const existing = byKey.get(ssid);
    if (!existing || (ap.inUse && !existing.inUse) || (!existing.inUse && ap.signal > existing.signal)) {
      byKey.set(ssid, ap);
    }
  }

  return Array.from(byKey.values()).sort((a, b) => {
    if (a.inUse !== b.inUse) return a.inUse ? -1 : 1;
    return b.signal - a.signal;
  });
}

function mapNmcliDeviceType(raw: string): NetworkInterfaceType {
  const t = raw.trim().toLowerCase();
  if (t === 'ethernet') return 'ethernet';
  if (t === 'wifi' || t === '802-11-wireless') return 'wifi';
  if (t === 'bridge') return 'bridge';
  return 'other';
}

function mapNmcliDeviceState(raw: string): NetworkInterfaceInfo['state'] {
  const s = raw.trim().toLowerCase();
  if (s.startsWith('connected')) return 'connected';
  if (s.startsWith('disconnected') || s.startsWith('connecting')) return 'disconnected';
  if (s.startsWith('unmanaged')) return 'unmanaged';
  return 'unavailable';
}

async function inspectLiveNetworkManager(
  nmcliBin: string,
  iwBin: string | null,
  canApply: boolean,
  triggerRescan = false
): Promise<NetworkStatusResponse> {
  const [verRes, radioRes, devRes, connRes, wifiCountry] = await Promise.all([
    runCmd(nmcliBin, ['--version'], 4000),
    runCmd(nmcliBin, ['radio', 'wifi'], 4000),
    runCmd(nmcliBin, ['-t', '-f', 'DEVICE,TYPE,STATE,CONNECTION', 'device', 'status'], 6000),
    runCmd(
      nmcliBin,
      ['-t', '-f', 'NAME,TYPE,AUTOCONNECT,AUTOCONNECT-PRIORITY,ACTIVE,DEVICE', 'connection', 'show'],
      6000
    ),
    readWifiCountryLive(iwBin),
  ]);

  const backendVersion = verRes.ok ? verRes.stdout.trim() : null;
  const wifiRadioEnabled = radioRes.ok && radioRes.stdout.trim().toLowerCase() === 'enabled';

  // Parse saved WiFi connection profiles
  const allWifiProfiles: Array<WifiSavedProfile & { mode?: string }> = [];
  if (connRes.ok) {
    for (const line of connRes.stdout.split(/\r?\n/)) {
      if (!line.trim()) continue;
      const cols = splitNmcliTerseLine(line);
      if (cols.length < 6) continue;
      const [name, type, autoStr, prioStr, activeStr, dev] = cols;
      if (type !== '802-11-wireless' && type !== 'wifi') continue;
      allWifiProfiles.push({
        name,
        ssid: name,
        iface: dev && dev !== '--' ? dev : null,
        autoconnect: autoStr === 'yes',
        priority: Number.parseInt(prioStr, 10) || 0,
        active: activeStr === 'yes',
        security: 'WPA/WPA2/WPA3',
      });
    }
  }

  // Enrich saved profiles with actual SSID, mode, and key-mgmt (NEVER query secrets!)
  for (const prof of allWifiProfiles) {
    const det = await runCmd(
      nmcliBin,
      [
        '-t',
        '-f',
        '802-11-wireless.ssid,802-11-wireless.mode,802-11-wireless-security.key-mgmt',
        'connection',
        'show',
        'id',
        prof.name,
      ],
      4000
    );
    if (det.ok) {
      let km = '';
      for (const line of det.stdout.split(/\r?\n/)) {
        const idx = line.indexOf(':');
        if (idx <= 0) continue;
        const field = line.slice(0, idx).trim();
        const val = line.slice(idx + 1).trim();
        if (field === '802-11-wireless.ssid' && val) {
          prof.ssid = val;
        } else if (field === '802-11-wireless.mode' && val) {
          prof.mode = val.toLowerCase();
        } else if (field === '802-11-wireless-security.key-mgmt') {
          km = val.toLowerCase();
        }
      }
      if (!km || km === '--') prof.security = 'Open';
      else if (km.includes('sae')) prof.security = 'WPA3';
      else if (km.includes('wpa-psk')) prof.security = 'WPA2/WPA3';
      else prof.security = km.toUpperCase();
      if (!prof.mode) prof.mode = 'infrastructure';
    }
  }

  const apFallbackProf = allWifiProfiles.find((p) => p.name === AP_FALLBACK_PROFILE_NAME) ?? null;
  const savedWifiProfiles: WifiSavedProfile[] = allWifiProfiles
    .filter((p) => p.name !== AP_FALLBACK_PROFILE_NAME)
    .map(({ mode: _mode, ...rest }) => rest);

  const savedSsids = new Set(savedWifiProfiles.map((p) => p.ssid));

  // Parse devices & inspect details per device
  const interfaces: NetworkInterfaceInfo[] = [];
  if (devRes.ok) {
    for (const line of devRes.stdout.split(/\r?\n/)) {
      if (!line.trim()) continue;
      const cols = splitNmcliTerseLine(line);
      if (cols.length < 4) continue;
      const [deviceName, rawType, rawState, rawConn] = cols;
      if (!deviceName || deviceName === 'lo' || rawType === 'loopback' || rawType === 'wifi-p2p') {
        continue;
      }
      const type = mapNmcliDeviceType(rawType);
      const state = mapNmcliDeviceState(rawState);
      const connectionName = rawConn && rawConn !== '--' ? rawConn : null;

      let macAddress = '';
      let ipv4Address: string | null = null;
      let ipv4Prefix: number | null = null;
      let ipv4Gateway: string | null = null;
      const dnsServers: string[] = [];
      let ipv6Address: string | null = null;
      let speedMbps: number | null = null;
      let method: NetworkIpMethod = 'dhcp';
      let autoconnect = true;

      const showRes = await runCmd(nmcliBin, ['-t', 'device', 'show', deviceName], 5000);
      if (showRes.ok) {
        for (const sLine of showRes.stdout.split(/\r?\n/)) {
          const sCols = splitNmcliTerseLine(sLine);
          if (sCols.length < 2) continue;
          const key = sCols[0].trim();
          const val = sCols.slice(1).join(':').trim();
          if (!val || val === '--') continue;

          if (key === 'GENERAL.HWADDR') macAddress = val;
          else if (key === 'IP4.ADDRESS[1]') {
            const [ipPart, prefixPart] = val.split('/');
            ipv4Address = validateIpv4(ipPart);
            ipv4Prefix = validatePrefix(prefixPart);
          } else if (key === 'IP4.GATEWAY') {
            ipv4Gateway = validateIpv4(val);
          } else if (key.startsWith('IP4.DNS[')) {
            const validDns = validateIpv4(val);
            if (validDns && !dnsServers.includes(validDns)) dnsServers.push(validDns);
          } else if (key === 'IP6.ADDRESS[1]' && !ipv6Address) {
            ipv6Address = val.split('/')[0] ?? null;
          } else if (key === 'WIRED-PROPERTIES.CARRIER') {
            // handled via sysfs speed below
          }
        }
      }

      if (type === 'ethernet' && validateInterfaceName(deviceName)) {
        try {
          const speedPath = `/sys/class/net/${deviceName}/speed`;
          if (fs.existsSync(speedPath)) {
            const parsed = Number.parseInt(fs.readFileSync(speedPath, 'utf8').trim(), 10);
            if (Number.isFinite(parsed) && parsed > 0) speedMbps = parsed;
          }
        } catch {
          // ignore
        }
      }

      if (connectionName) {
        const cShow = await runCmd(
          nmcliBin,
          ['-t', '-g', 'ipv4.method,connection.autoconnect', 'connection', 'show', 'id', connectionName],
          4000
        );
        if (cShow.ok) {
          const cLines = cShow.stdout.split(/\r?\n/);
          const mVal = cLines[0]?.trim().toLowerCase();
          if (mVal === 'manual') method = 'static';
          else if (mVal === 'disabled') method = 'disabled';
          else method = 'dhcp';
          if (cLines[1]?.trim()) autoconnect = cLines[1].trim() === 'yes';
        }
      }

      interfaces.push({
        name: deviceName,
        type,
        state,
        macAddress,
        ipv4Address,
        ipv4Prefix,
        ipv4Gateway,
        dnsServers,
        ipv6Address,
        method,
        connectionName,
        ssid: null,
        signal: null,
        frequencyMhz: null,
        speedMbps,
        autoconnect,
      });
    }
  }

  const wifiIface = interfaces.find((i) => i.type === 'wifi') ?? null;
  let availableNetworks = cachedLiveScanResults;

  if (wifiIface && wifiRadioEnabled) {
    const wifiArgs = [
      '-t',
      '-f',
      'IN-USE,SSID,BSSID,SIGNAL,FREQ,CHAN,SECURITY',
      'device',
      'wifi',
      'list',
    ];
    if (triggerRescan) {
      wifiArgs.push('--rescan', 'yes');
    } else {
      wifiArgs.push('--rescan', 'auto');
    }
    const scanRes = await runCmd(nmcliBin, wifiArgs, 15_000);
    if (scanRes.ok) {
      availableNetworks = parseNmcliWifiList(scanRes.stdout, savedSsids);
      cachedLiveScanResults = availableNetworks;
      lastLiveScanAt = new Date().toISOString();
    }

    // Populate active WiFi SSID / signal / frequency on the WiFi interface
    const activeAp = availableNetworks.find((ap) => ap.inUse);
    if (activeAp && wifiIface.state === 'connected') {
      wifiIface.ssid = activeAp.ssid;
      wifiIface.signal = activeAp.signal;
      wifiIface.frequencyMhz = activeAp.frequencyMhz;
    } else if (wifiIface.state === 'connected' && wifiIface.connectionName) {
      const matched = savedWifiProfiles.find((p) => p.name === wifiIface.connectionName);
      if (matched) wifiIface.ssid = matched.ssid;
    }
  } else if (!wifiRadioEnabled) {
    availableNetworks = [];
  }

  const connectedPrimary =
    interfaces.find((i) => i.state === 'connected' && i.ipv4Gateway) ??
    interfaces.find((i) => i.state === 'connected' && i.ipv4Address) ??
    interfaces[0] ??
    null;

  const resolvDns = parseResolvConfDns();
  const primaryDns =
    connectedPrimary && connectedPrimary.dnsServers.length > 0
      ? connectedPrimary.dnsServers
      : resolvDns;

  const defaultApSsid = AP_FALLBACK_DEFAULT_SSID;
  const dnsmasqAvailable = Boolean(
    findBinary(['/usr/sbin/dnsmasq', '/sbin/dnsmasq', '/usr/bin/dnsmasq'])
  );

  let apFallback: WifiApFallbackStatus = {
    enabled: false,
    active: false,
    profileExists: false,
    profileName: AP_FALLBACK_PROFILE_NAME,
    ssid: defaultApSsid,
    security: AP_FALLBACK_DEFAULT_SECURITY,
    hasPassphrase: false,
    band: AP_FALLBACK_DEFAULT_BAND,
    channel: AP_FALLBACK_DEFAULT_CHANNEL,
    ipv4Address: AP_FALLBACK_DEFAULT_IP,
    ipv4Prefix: AP_FALLBACK_DEFAULT_PREFIX,
    iface: wifiIface?.name ?? null,
    apPriority: AP_FALLBACK_DEFAULT_PRIORITY,
    clientMinPriority: CLIENT_WIFI_MIN_PRIORITY,
    higherPriorityWifiCount: savedWifiProfiles.filter(
      (p) => p.autoconnect && p.priority > AP_FALLBACK_DEFAULT_PRIORITY
    ).length,
    dnsmasqAvailable,
  };

  if (apFallbackProf) {
    const apDet = await runCmd(
      nmcliBin,
      [
        '-t',
        '-g',
        '802-11-wireless.band,802-11-wireless.channel,ipv4.addresses,connection.interface-name',
        'connection',
        'show',
        'id',
        AP_FALLBACK_PROFILE_NAME,
      ],
      4000
    );
    let band: WifiApBand = 'bg';
    let channel = 6;
    let ipv4Address = AP_FALLBACK_DEFAULT_IP;
    let ipv4Prefix = AP_FALLBACK_DEFAULT_PREFIX;
    let iface = apFallbackProf.iface ?? wifiIface?.name ?? null;

    if (apDet.ok) {
      const lines = apDet.stdout.split(/\r?\n/);
      const rawBand = lines[0]?.trim().toLowerCase();
      if (rawBand === 'a') band = 'a';
      const rawChan = Number.parseInt(lines[1]?.trim() ?? '', 10);
      if (Number.isInteger(rawChan) && rawChan > 0) channel = rawChan;
      const rawAddr = (lines[2]?.trim() ?? '').split(',')[0]?.trim() ?? '';
      if (rawAddr.includes('/')) {
        const [ipPart, prefPart] = rawAddr.split('/');
        const validIp = validateIpv4(ipPart);
        const validPref = validatePrefix(prefPart);
        if (validIp) ipv4Address = validIp;
        if (validPref) ipv4Prefix = validPref;
      }
      if (lines[3]?.trim()) iface = lines[3].trim();
    }

    const apSec: 'wpa' | 'open' = apFallbackProf.security === 'Open' ? 'open' : 'wpa';
    apFallback = {
      enabled: apFallbackProf.autoconnect,
      active: apFallbackProf.active,
      profileExists: true,
      profileName: AP_FALLBACK_PROFILE_NAME,
      ssid: apFallbackProf.ssid || defaultApSsid,
      security: apSec,
      hasPassphrase: apSec === 'wpa',
      band,
      channel,
      ipv4Address,
      ipv4Prefix,
      iface,
      apPriority: apFallbackProf.priority,
      clientMinPriority: CLIENT_WIFI_MIN_PRIORITY,
      higherPriorityWifiCount: savedWifiProfiles.filter(
        (p) => p.autoconnect && p.priority > apFallbackProf.priority
      ).length,
      dnsmasqAvailable,
    };
  }

  return {
    hostMode: 'live-debian',
    canApply,
    backend: 'networkmanager',
    backendVersion,
    networkManagerInstalled: true,
    networkManagerActive: true,
    hostname: os.hostname(),
    defaultGateway: connectedPrimary?.ipv4Gateway ?? null,
    primaryIp: connectedPrimary?.ipv4Address ?? null,
    dnsServers: primaryDns,
    wifiSupported: Boolean(wifiIface),
    wifiRadioEnabled,
    wifiCountry,
    wifiInterface: wifiIface?.name ?? null,
    interfaces,
    savedWifiProfiles,
    availableNetworks,
    apFallback,
    lastScannedAt: lastLiveScanAt,
    warning: canApply
      ? null
      : 'Live Debian detected, but the WebGUI is not running with root privileges (DVSWITCH_LIVE_MODE=true as root is required to apply network changes).',
  };
}

async function inspectLiveFallbackIproute2(
  canApply: boolean,
  iwBin: string | null
): Promise<NetworkStatusResponse> {
  const ipBin = findBinary(['/usr/sbin/ip', '/sbin/ip', '/bin/ip']);
  const interfaces: NetworkInterfaceInfo[] = [];
  let defaultGateway: string | null = null;

  if (ipBin) {
    const routeRes = await runCmd(ipBin, ['-4', 'route', 'show', 'default'], 4000);
    if (routeRes.ok) {
      const m = routeRes.stdout.match(/default\s+via\s+(\d+\.\d+\.\d+\.\d+)/);
      if (m) defaultGateway = validateIpv4(m[1]);
    }

    const addrRes = await runCmd(ipBin, ['-j', 'addr', 'show'], 4000);
    if (addrRes.ok) {
      try {
        const parsed = JSON.parse(addrRes.stdout) as Array<{
          ifname?: string;
          operstate?: string;
          address?: string;
          addr_info?: Array<{ family?: string; local?: string; prefixlen?: number }>;
        }>;
        for (const item of parsed) {
          const name = validateInterfaceName(item.ifname ?? '');
          if (!name) continue;
          const isWifi =
            fs.existsSync(`/sys/class/net/${name}/wireless`) ||
            name.startsWith('wl');
          const type: NetworkInterfaceType = isWifi
            ? 'wifi'
            : name.startsWith('br')
            ? 'bridge'
            : name.startsWith('eth') || name.startsWith('en')
            ? 'ethernet'
            : 'other';
          const v4 = item.addr_info?.find((a) => a.family === 'inet');
          const v6 = item.addr_info?.find((a) => a.family === 'inet6');
          interfaces.push({
            name,
            type,
            state: item.operstate === 'UP' && v4?.local ? 'connected' : 'disconnected',
            macAddress: item.address ?? '',
            ipv4Address: v4?.local ?? null,
            ipv4Prefix: typeof v4?.prefixlen === 'number' ? v4.prefixlen : null,
            ipv4Gateway: v4?.local ? defaultGateway : null,
            dnsServers: parseResolvConfDns(),
            ipv6Address: v6?.local ?? null,
            method: 'dhcp',
            connectionName: null,
            ssid: null,
            signal: null,
            frequencyMhz: null,
            speedMbps: null,
            autoconnect: true,
          });
        }
      } catch {
        // ignore JSON parse errors
      }
    }
  }

  const wifiIface = interfaces.find((i) => i.type === 'wifi') ?? null;
  const wifiCountry = await readWifiCountryLive(iwBin);
  const primary = interfaces.find((i) => i.state === 'connected') ?? interfaces[0] ?? null;

  const nmInstalled = await isNetworkManagerInstalledLive();

  return {
    hostMode: 'live-debian',
    canApply: false,
    backend: 'iproute2',
    backendVersion: 'iproute2 (read-only fallback)',
    networkManagerInstalled: nmInstalled,
    networkManagerActive: false,
    hostname: os.hostname(),
    defaultGateway,
    primaryIp: primary?.ipv4Address ?? null,
    dnsServers: parseResolvConfDns(),
    wifiSupported: Boolean(wifiIface),
    wifiRadioEnabled: Boolean(wifiIface && wifiIface.state !== 'unavailable'),
    wifiCountry,
    wifiInterface: wifiIface?.name ?? null,
    interfaces,
    savedWifiProfiles: [],
    availableNetworks: [],
    lastScannedAt: null,
    warning: nmInstalled
      ? 'NetworkManager is installed, but the NetworkManager service is inactive. Enable and start NetworkManager (`systemctl enable --now NetworkManager`) to manage Ethernet and WiFi settings from the WebGUI.'
      : 'NetworkManager (network-manager) is not installed on this host. Install and enable it (`apt update && apt install -y network-manager && systemctl enable --now NetworkManager`) to manage Ethernet and WiFi settings from the WebGUI.',
  };
}

// ============================================================================
// Public Engine Operations
// ============================================================================

export async function inspectNetworkStatus(
  isLiveHost: boolean,
  canApplyLive: boolean,
  options?: { rescanWifi?: boolean }
): Promise<NetworkStatusResponse> {
  if (!isLiveHost) {
    return buildWorkbenchResponse();
  }

  const nmcliBin = findBinary(['/usr/bin/nmcli', '/bin/nmcli']);
  const iwBin = findBinary(['/usr/sbin/iw', '/sbin/iw', '/usr/bin/iw']);

  if (nmcliBin) {
    // Verify NetworkManager daemon is actually running
    const nmRunning = await runCmd(nmcliBin, ['-t', '-f', 'RUNNING', 'general', 'status'], 4000);
    if (nmRunning.ok && nmRunning.stdout.toLowerCase().includes('running')) {
      return inspectLiveNetworkManager(nmcliBin, iwBin, canApplyLive, Boolean(options?.rescanWifi));
    }
  }

  return inspectLiveFallbackIproute2(canApplyLive, iwBin);
}

export async function installAndEnableNetworkManager(
  isLiveHost: boolean,
  canApplyLive: boolean
): Promise<NetworkActionResult> {
  if (!isLiveHost) {
    return {
      ok: true,
      message: 'NetworkManager is already installed and active [Preview].',
      status: buildWorkbenchResponse(),
    };
  }

  const initialStatus = await inspectNetworkStatus(isLiveHost, canApplyLive);
  if (!canApplyLive) {
    return {
      ok: false,
      message: 'Root privileges are required to install or enable NetworkManager.',
      error: 'Run DVSwitch Console as root with DVSWITCH_LIVE_MODE=true to install network-manager.',
      status: initialStatus,
    };
  }

  const alreadyInstalled = await isNetworkManagerInstalledLive();
  let installedNow = false;

  if (!alreadyInstalled) {
    const aptGetBin = findBinary(['/usr/bin/apt-get', '/bin/apt-get']);
    if (!aptGetBin) {
      return {
        ok: false,
        message: 'apt-get was not found on this host.',
        error: 'Cannot install network-manager automatically without apt-get.',
        status: initialStatus,
      };
    }

    const updateRes = await runCmd(
      aptGetBin,
      ['update'],
      120_000,
      { DEBIAN_FRONTEND: 'noninteractive' }
    );
    if (!updateRes.ok) {
      const updated = await inspectNetworkStatus(isLiveHost, canApplyLive);
      return {
        ok: false,
        message: 'apt-get update failed while preparing to install network-manager.',
        error: updateRes.error || 'apt-get update returned a non-zero exit code.',
        status: updated,
      };
    }

    const installRes = await runCmd(
      aptGetBin,
      ['install', '-y', 'network-manager', 'dnsmasq-base'],
      180_000,
      { DEBIAN_FRONTEND: 'noninteractive' }
    );
    if (!installRes.ok) {
      const updated = await inspectNetworkStatus(isLiveHost, canApplyLive);
      return {
        ok: false,
        message: 'Failed to install the network-manager package.',
        error: installRes.error || 'apt-get install -y network-manager failed.',
        status: updated,
      };
    }
    installedNow = true;
  }

  const systemctlBin = findBinary(['/usr/bin/systemctl', '/bin/systemctl']);
  if (!systemctlBin) {
    const updated = await inspectNetworkStatus(isLiveHost, canApplyLive);
    return {
      ok: false,
      message: installedNow
        ? 'Installed network-manager, but systemctl was not found to enable NetworkManager.'
        : 'systemctl was not found on this host.',
      error: 'Run `systemctl enable --now NetworkManager` manually on the host.',
      status: updated,
    };
  }

  const enableRes = await runCmd(
    systemctlBin,
    ['enable', '--now', 'NetworkManager'],
    30_000
  );

  // Brief pause so NetworkManager finishes initializing its D-Bus interface
  await new Promise((resolve) => setTimeout(resolve, 1200));

  let updated = await inspectNetworkStatus(isLiveHost, canApplyLive);
  if (!enableRes.ok) {
    return {
      ok: false,
      message: installedNow
        ? 'Installed network-manager, but enabling NetworkManager.service failed.'
        : 'Failed to enable and start NetworkManager.service.',
      error: enableRes.error || 'systemctl enable --now NetworkManager failed.',
      status: updated,
    };
  }

  // Provision default open Auto-AP fallback hotspot ("DVSwitch-Console", 2.4 GHz) if WiFi is present and no profile exists yet
  let apProvisioned = false;
  if (updated.backend === 'networkmanager' && updated.wifiSupported && !updated.apFallback?.profileExists) {
    const apRes = await configureApFallback(isLiveHost, canApplyLive, {
      enabled: true,
      ssid: AP_FALLBACK_DEFAULT_SSID,
      security: AP_FALLBACK_DEFAULT_SECURITY,
      band: AP_FALLBACK_DEFAULT_BAND,
      channel: AP_FALLBACK_DEFAULT_CHANNEL,
      ipv4Address: AP_FALLBACK_DEFAULT_IP,
      ipv4Prefix: AP_FALLBACK_DEFAULT_PREFIX,
    });
    if (apRes.ok && apRes.status) {
      updated = apRes.status;
      apProvisioned = true;
    }
  }

  return {
    ok: true,
    message: installedNow
      ? apProvisioned
        ? `Installed network-manager, enabled NetworkManager.service, and armed default open Auto-AP fallback ("${AP_FALLBACK_DEFAULT_SSID}", 2.4 GHz).`
        : 'Installed network-manager and enabled NetworkManager.service.'
      : apProvisioned
      ? `NetworkManager is active and default open Auto-AP fallback ("${AP_FALLBACK_DEFAULT_SSID}", 2.4 GHz) is armed.`
      : 'NetworkManager was already installed and has been enabled and started.',
    status: updated,
  };
}

export async function scanWifiNetworks(
  isLiveHost: boolean,
  canApplyLive: boolean
): Promise<NetworkActionResult> {
  if (!isLiveHost) {
    const wb = getWorkbenchState();
    if (!wb.wifiRadioEnabled) {
      return {
        ok: false,
        message: 'WiFi radio is disabled.',
        error: 'Enable the WiFi radio before scanning for nearby networks.',
        status: buildWorkbenchResponse(),
      };
    }
    wb.lastScannedAt = new Date().toISOString();
    return {
      ok: true,
      message: `Found ${wb.availableNetworks.length} WiFi networks.`,
      status: buildWorkbenchResponse(),
    };
  }

  const nmcliBin = findBinary(['/usr/bin/nmcli', '/bin/nmcli']);
  if (!nmcliBin) {
    const status = await inspectNetworkStatus(isLiveHost, canApplyLive);
    return {
      ok: false,
      message: 'NetworkManager (nmcli) is not available for WiFi scanning.',
      error: 'Install network-manager to scan and connect to WiFi networks.',
      status,
    };
  }

  const status = await inspectNetworkStatus(isLiveHost, canApplyLive, { rescanWifi: true });
  if (!status.wifiSupported) {
    return {
      ok: false,
      message: 'No WiFi adapter detected on this host.',
      error: 'No wireless interface (e.g. wlan0) was found.',
      status,
    };
  }
  if (!status.wifiRadioEnabled) {
    return {
      ok: false,
      message: 'WiFi radio is turned off.',
      error: 'Turn on the WiFi radio first to scan for networks.',
      status,
    };
  }

  return {
    ok: true,
    message: `WiFi scan complete — ${status.availableNetworks.length} network${
      status.availableNetworks.length === 1 ? '' : 's'
    } found.`,
    status,
  };
}

export interface ConnectWifiInput {
  ssid: unknown;
  password?: unknown;
  security?: unknown;
  hidden?: unknown;
  iface?: unknown;
  autoconnect?: unknown;
  priority?: unknown;
  ipMethod?: unknown;
  ipv4Address?: unknown;
  ipv4Prefix?: unknown;
  ipv4Gateway?: unknown;
  dnsServers?: unknown;
}

export async function connectWifiNetwork(
  isLiveHost: boolean,
  canApplyLive: boolean,
  input: ConnectWifiInput
): Promise<NetworkActionResult> {
  const ssid = validateWifiSsid(input.ssid);
  if (!ssid) {
    return { ok: false, message: 'Invalid SSID.', error: 'Enter a valid WiFi SSID (1–32 bytes, no control characters).' };
  }

  const securityMode: 'wpa' | 'open' =
    input.security === 'open' || input.security === 'Open' ? 'open' : 'wpa';
  const hidden = Boolean(input.hidden);
  const autoconnect = input.autoconnect !== false;
  const rawPriority =
    input.priority === undefined || input.priority === null || input.priority === ''
      ? CLIENT_WIFI_MIN_PRIORITY
      : Number(input.priority);
  const priority =
    Number.isInteger(rawPriority) && rawPriority >= -99 && rawPriority <= 100
      ? rawPriority
      : CLIENT_WIFI_MIN_PRIORITY;

  const ipMethod: 'dhcp' | 'static' = input.ipMethod === 'static' ? 'static' : 'dhcp';
  let ipv4Address: string | null = null;
  let ipv4Prefix: number | null = null;
  let ipv4Gateway: string | null = null;
  let dnsServers: string[] = [];

  if (ipMethod === 'static') {
    ipv4Address = validateIpv4(input.ipv4Address);
    ipv4Prefix = validatePrefix(input.ipv4Prefix ?? 24);
    ipv4Gateway = input.ipv4Gateway ? validateIpv4(input.ipv4Gateway) : null;
    const validDns = validateDnsList(input.dnsServers);
    if (!ipv4Address || !ipv4Prefix) {
      return {
        ok: false,
        message: 'Invalid static IPv4 settings.',
        error: 'Provide a valid IPv4 address (e.g. 192.168.1.50) and prefix (1–32).',
      };
    }
    if (input.ipv4Gateway && !ipv4Gateway) {
      return {
        ok: false,
        message: 'Invalid IPv4 gateway.',
        error: 'Provide a valid IPv4 gateway address (e.g. 192.168.1.1).',
      };
    }
    if (!validDns) {
      return {
        ok: false,
        message: 'Invalid DNS server list.',
        error: 'DNS servers must be valid IPv4 addresses (up to 4).',
      };
    }
    dnsServers = validDns;
  }

  const requestedIface = input.iface ? validateInterfaceName(input.iface) : null;
  if (input.iface && !requestedIface) {
    return { ok: false, message: 'Invalid interface name.', error: 'Invalid wireless interface name.' };
  }

  // Check if connecting to an already-saved profile without re-entering a password
  const currentStatus = await inspectNetworkStatus(isLiveHost, canApplyLive);
  const existingProfile = currentStatus.savedWifiProfiles.find(
    (p) => p.ssid === ssid || p.name === ssid
  );
  const passwordSupplied = typeof input.password === 'string' && input.password.length > 0;

  let validatedPassword = '';
  if (securityMode === 'wpa' && (passwordSupplied || !existingProfile)) {
    const passCheck = validateWifiPassphrase(input.password, 'wpa');
    if (!passCheck.ok) {
      return { ok: false, message: passCheck.error, error: passCheck.error };
    }
    validatedPassword = passCheck.value;
  }

  if (!isLiveHost) {
    const wb = getWorkbenchState();
    if (!wb.wifiRadioEnabled) {
      return {
        ok: false,
        message: 'WiFi radio is disabled.',
        error: 'Enable WiFi radio before connecting.',
        status: buildWorkbenchResponse(),
      };
    }
    const wifiIface =
      wb.interfaces.find((i) => i.type === 'wifi' && (!requestedIface || i.name === requestedIface)) ??
      wb.interfaces.find((i) => i.type === 'wifi');
    if (!wifiIface) {
      return {
        ok: false,
        message: 'No WiFi adapter found.',
        error: 'No wireless interface is available.',
        status: buildWorkbenchResponse(),
      };
    }

    const ap = wb.availableNetworks.find((n) => n.ssid === ssid);
    const assignedIp = ipMethod === 'static' && ipv4Address ? ipv4Address : '192.168.1.82';
    const assignedPrefix = ipMethod === 'static' && ipv4Prefix ? ipv4Prefix : 24;
    const assignedGw = ipMethod === 'static' ? ipv4Gateway : '192.168.1.1';
    const assignedDns =
      ipMethod === 'static' && dnsServers.length > 0 ? dnsServers : ['1.1.1.1', '8.8.8.8'];

    wifiIface.state = 'connected';
    wifiIface.connectionName = ssid;
    wifiIface.ssid = ssid;
    wifiIface.signal = ap?.signal ?? 78;
    wifiIface.frequencyMhz = ap?.frequencyMhz ?? 5180;
    wifiIface.method = ipMethod;
    wifiIface.ipv4Address = assignedIp;
    wifiIface.ipv4Prefix = assignedPrefix;
    wifiIface.ipv4Gateway = assignedGw;
    wifiIface.dnsServers = assignedDns;
    wifiIface.autoconnect = autoconnect;

    for (const p of wb.savedWifiProfiles) {
      p.active = false;
    }
    const existingWb = wb.savedWifiProfiles.find((p) => p.ssid === ssid);
    if (existingWb) {
      existingWb.active = true;
      existingWb.autoconnect = autoconnect;
      existingWb.priority = priority;
      existingWb.iface = wifiIface.name;
      existingWb.security = securityMode === 'open' ? 'Open' : 'WPA2/WPA3';
    } else {
      wb.savedWifiProfiles.push({
        name: ssid,
        ssid,
        iface: wifiIface.name,
        autoconnect,
        priority,
        active: true,
        security: securityMode === 'open' ? 'Open' : 'WPA2/WPA3',
      });
    }

    return {
      ok: true,
      message: `Connected to WiFi "${ssid}" on ${wifiIface.name} (${assignedIp}/${assignedPrefix}) [Preview].`,
      status: buildWorkbenchResponse(),
    };
  }

  if (!canApplyLive) {
    return {
      ok: false,
      message: 'Live root privileges are required to modify WiFi settings.',
      error: 'WebGUI must run in live Debian mode as root to configure WiFi.',
      status: currentStatus,
    };
  }

  const nmcliBin = findBinary(['/usr/bin/nmcli', '/bin/nmcli']);
  if (!nmcliBin) {
    return {
      ok: false,
      message: 'NetworkManager (nmcli) is not installed.',
      error: 'Install network-manager to connect to WiFi networks.',
      status: currentStatus,
    };
  }

  const targetIface =
    (requestedIface &&
      currentStatus.interfaces.find((i) => i.name === requestedIface && i.type === 'wifi')?.name) ||
    currentStatus.wifiInterface;
  if (!targetIface) {
    return {
      ok: false,
      message: 'No wireless interface detected.',
      error: 'No WiFi adapter was found on this host.',
      status: currentStatus,
    };
  }

  // Ensure WiFi radio is enabled
  if (!currentStatus.wifiRadioEnabled) {
    await runCmd(nmcliBin, ['radio', 'wifi', 'on'], 6000);
  }

  const profileName = existingProfile?.name ?? (ssid.startsWith('-') ? `wifi_${ssid}` : ssid);

  // If saved profile exists and no password/IP changes were requested, bring it up directly
  if (existingProfile && !passwordSupplied && ipMethod === 'dhcp' && !hidden) {
    await runCmd(
      nmcliBin,
      [
        'connection',
        'modify',
        'id',
        profileName,
        'connection.autoconnect',
        autoconnect ? 'yes' : 'no',
        'connection.autoconnect-priority',
        String(priority),
      ],
      6000
    );
    const upRes = await runCmd(nmcliBin, ['connection', 'up', 'id', profileName], 25_000);
    const updated = await inspectNetworkStatus(isLiveHost, canApplyLive);
    if (!upRes.ok) {
      return {
        ok: false,
        message: `Failed to activate saved WiFi profile "${ssid}".`,
        error: upRes.error || 'Could not connect to WiFi network.',
        status: updated,
      };
    }
    return {
      ok: true,
      message: `Connected to saved WiFi profile "${ssid}" on ${targetIface}.`,
      status: updated,
    };
  }

  // Create or update connection profile cleanly using nmcli argument array (never shell)
  if (!existingProfile) {
    const addArgs = [
      'connection',
      'add',
      'type',
      'wifi',
      'ifname',
      targetIface,
      'con-name',
      profileName,
      'ssid',
      ssid,
    ];
    const addRes = await runCmd(nmcliBin, addArgs, 10_000);
    if (!addRes.ok) {
      const updated = await inspectNetworkStatus(isLiveHost, canApplyLive);
      return {
        ok: false,
        message: `Failed to create WiFi profile for "${ssid}".`,
        error: addRes.error || 'nmcli connection add failed.',
        status: updated,
      };
    }
  }

  const modifyArgs = [
    'connection',
    'modify',
    'id',
    profileName,
    '802-11-wireless.ssid',
    ssid,
    '802-11-wireless.hidden',
    hidden ? 'yes' : 'no',
    'connection.autoconnect',
    autoconnect ? 'yes' : 'no',
    'connection.autoconnect-priority',
    String(priority),
  ];

  if (securityMode === 'wpa') {
    modifyArgs.push('wifi-sec.key-mgmt', 'wpa-psk');
    if (validatedPassword) {
      modifyArgs.push('wifi-sec.psk', validatedPassword);
    }
  } else {
    modifyArgs.push('remove', '802-11-wireless-security');
  }

  if (ipMethod === 'static' && ipv4Address && ipv4Prefix) {
    modifyArgs.push(
      'ipv4.method',
      'manual',
      'ipv4.addresses',
      `${ipv4Address}/${ipv4Prefix}`,
      'ipv4.gateway',
      ipv4Gateway ?? '',
      'ipv4.dns',
      dnsServers.join(' '),
      'ipv4.ignore-auto-dns',
      dnsServers.length > 0 ? 'yes' : 'no'
    );
  } else {
    modifyArgs.push(
      'ipv4.method',
      'auto',
      'ipv4.addresses',
      '',
      'ipv4.gateway',
      '',
      'ipv4.dns',
      '',
      'ipv4.ignore-auto-dns',
      'no'
    );
  }

  const modRes = await runCmd(nmcliBin, modifyArgs, 10_000);
  if (!modRes.ok) {
    const updated = await inspectNetworkStatus(isLiveHost, canApplyLive);
    return {
      ok: false,
      message: `Failed to configure WiFi profile "${ssid}".`,
      error: 'NetworkManager rejected the WiFi profile parameters. Check security mode and IPv4 fields.',
      status: updated,
    };
  }

  const upRes = await runCmd(nmcliBin, ['connection', 'up', 'id', profileName], 30_000);
  const updated = await inspectNetworkStatus(isLiveHost, canApplyLive);
  if (!upRes.ok) {
    return {
      ok: false,
      message: `WiFi profile "${ssid}" was saved, but connecting failed.`,
      error:
        'Could not authenticate or obtain a link on the selected WiFi network. Verify the passphrase and signal range.',
      status: updated,
    };
  }

  return {
    ok: true,
    message: `Connected to WiFi "${ssid}" on ${targetIface}.`,
    status: updated,
  };
}

export async function disconnectWifi(
  isLiveHost: boolean,
  canApplyLive: boolean,
  ifaceRaw?: unknown
): Promise<NetworkActionResult> {
  const requestedIface = ifaceRaw ? validateInterfaceName(ifaceRaw) : null;
  if (ifaceRaw && !requestedIface) {
    return { ok: false, message: 'Invalid interface name.', error: 'Invalid WiFi interface name.' };
  }

  if (!isLiveHost) {
    const wb = getWorkbenchState();
    const wifiIface =
      wb.interfaces.find((i) => i.type === 'wifi' && (!requestedIface || i.name === requestedIface)) ??
      wb.interfaces.find((i) => i.type === 'wifi');
    if (!wifiIface) {
      return { ok: false, message: 'No WiFi adapter found.', error: 'No wireless interface available.', status: buildWorkbenchResponse() };
    }
    wifiIface.state = 'disconnected';
    wifiIface.ssid = null;
    wifiIface.signal = null;
    wifiIface.frequencyMhz = null;
    wifiIface.ipv4Address = null;
    wifiIface.ipv4Prefix = null;
    wifiIface.ipv4Gateway = null;
    wifiIface.connectionName = null;
    for (const p of wb.savedWifiProfiles) p.active = false;
    return {
      ok: true,
      message: `Disconnected WiFi on ${wifiIface.name} [Preview].`,
      status: buildWorkbenchResponse(),
    };
  }

  const currentStatus = await inspectNetworkStatus(isLiveHost, canApplyLive);
  if (!canApplyLive) {
    return { ok: false, message: 'Root privileges required.', error: 'Cannot modify live networking without root.', status: currentStatus };
  }
  const nmcliBin = findBinary(['/usr/bin/nmcli', '/bin/nmcli']);
  const targetIface =
    (requestedIface &&
      currentStatus.interfaces.find((i) => i.name === requestedIface && i.type === 'wifi')?.name) ||
    currentStatus.wifiInterface;

  if (!nmcliBin || !targetIface) {
    return { ok: false, message: 'No managed WiFi interface found.', error: 'Unable to disconnect WiFi.', status: currentStatus };
  }

  const res = await runCmd(nmcliBin, ['device', 'disconnect', targetIface], 10_000);
  const updated = await inspectNetworkStatus(isLiveHost, canApplyLive);
  if (!res.ok) {
    return { ok: false, message: `Failed to disconnect ${targetIface}.`, error: res.error, status: updated };
  }
  return { ok: true, message: `Disconnected WiFi on ${targetIface}.`, status: updated };
}

export async function setWifiRadio(
  isLiveHost: boolean,
  canApplyLive: boolean,
  enabled: boolean
): Promise<NetworkActionResult> {
  if (!isLiveHost) {
    const wb = getWorkbenchState();
    wb.wifiRadioEnabled = enabled;
    if (!enabled) {
      const wifiIface = wb.interfaces.find((i) => i.type === 'wifi');
      if (wifiIface) {
        wifiIface.state = 'unavailable';
        wifiIface.ssid = null;
        wifiIface.signal = null;
        wifiIface.ipv4Address = null;
        wifiIface.ipv4Prefix = null;
        wifiIface.ipv4Gateway = null;
      }
      for (const p of wb.savedWifiProfiles) p.active = false;
    } else {
      const wifiIface = wb.interfaces.find((i) => i.type === 'wifi');
      if (wifiIface && wifiIface.state === 'unavailable') {
        wifiIface.state = 'disconnected';
      }
    }
    return {
      ok: true,
      message: `WiFi radio turned ${enabled ? 'ON' : 'OFF'} [Preview].`,
      status: buildWorkbenchResponse(),
    };
  }

  const currentStatus = await inspectNetworkStatus(isLiveHost, canApplyLive);
  if (!canApplyLive) {
    return { ok: false, message: 'Root privileges required.', error: 'Cannot toggle WiFi radio without root.', status: currentStatus };
  }
  const nmcliBin = findBinary(['/usr/bin/nmcli', '/bin/nmcli']);
  if (!nmcliBin) {
    return { ok: false, message: 'NetworkManager not found.', error: 'Install network-manager to toggle WiFi radio.', status: currentStatus };
  }
  const res = await runCmd(nmcliBin, ['radio', 'wifi', enabled ? 'on' : 'off'], 8000);
  const updated = await inspectNetworkStatus(isLiveHost, canApplyLive);
  if (!res.ok) {
    return { ok: false, message: `Failed to turn WiFi ${enabled ? 'on' : 'off'}.`, error: res.error, status: updated };
  }
  return { ok: true, message: `WiFi radio turned ${enabled ? 'ON' : 'OFF'}.`, status: updated };
}

export async function setWifiCountry(
  isLiveHost: boolean,
  canApplyLive: boolean,
  countryRaw: unknown
): Promise<NetworkActionResult> {
  const country = validateWifiCountry(countryRaw);
  if (!country) {
    return {
      ok: false,
      message: 'Invalid country code.',
      error: 'Enter a 2-letter ISO country code (e.g. US, CA, GB, AU, DE).',
    };
  }

  if (!isLiveHost) {
    const wb = getWorkbenchState();
    wb.wifiCountry = country;
    return {
      ok: true,
      message: `WiFi regulatory domain set to ${country} [Preview].`,
      status: buildWorkbenchResponse(),
    };
  }

  const currentStatus = await inspectNetworkStatus(isLiveHost, canApplyLive);
  if (!canApplyLive) {
    return { ok: false, message: 'Root privileges required.', error: 'Cannot set WiFi country without root.', status: currentStatus };
  }

  const raspiConfigBin = findBinary(['/usr/bin/raspi-config']);
  const iwBin = findBinary(['/usr/sbin/iw', '/sbin/iw', '/usr/bin/iw']);

  let applied = false;
  if (raspiConfigBin) {
    const r = await runCmd(raspiConfigBin, ['nonint', 'do_wifi_country', country], 8000);
    if (r.ok) applied = true;
  }
  if (iwBin) {
    const r = await runCmd(iwBin, ['reg', 'set', country], 6000);
    if (r.ok) applied = true;
  }

  const updated = await inspectNetworkStatus(isLiveHost, canApplyLive);
  if (!applied) {
    return {
      ok: false,
      message: 'Unable to apply WiFi regulatory domain.',
      error: 'Neither iw nor raspi-config succeeded on this host.',
      status: updated,
    };
  }

  return {
    ok: true,
    message: `WiFi regulatory country set to ${country}.`,
    status: updated,
  };
}

export async function deleteWifiProfile(
  isLiveHost: boolean,
  canApplyLive: boolean,
  nameRaw: unknown
): Promise<NetworkActionResult> {
  const name = validateProfileName(nameRaw);
  if (!name) {
    return { ok: false, message: 'Invalid profile name.', error: 'Invalid WiFi profile name.' };
  }

  if (!isLiveHost) {
    const wb = getWorkbenchState();
    const idx = wb.savedWifiProfiles.findIndex((p) => p.name === name);
    if (idx < 0) {
      return { ok: false, message: `Profile "${name}" not found.`, error: 'Saved WiFi profile does not exist.', status: buildWorkbenchResponse() };
    }
    const removed = wb.savedWifiProfiles[idx];
    wb.savedWifiProfiles.splice(idx, 1);
    if (removed.active) {
      const wifiIface = wb.interfaces.find((i) => i.type === 'wifi');
      if (wifiIface) {
        wifiIface.state = 'disconnected';
        wifiIface.ssid = null;
        wifiIface.signal = null;
        wifiIface.ipv4Address = null;
        wifiIface.ipv4Prefix = null;
        wifiIface.ipv4Gateway = null;
        wifiIface.connectionName = null;
      }
    }
    return {
      ok: true,
      message: `Forgot WiFi network "${removed.ssid}" [Preview].`,
      status: buildWorkbenchResponse(),
    };
  }

  const currentStatus = await inspectNetworkStatus(isLiveHost, canApplyLive);
  if (!canApplyLive) {
    return { ok: false, message: 'Root privileges required.', error: 'Cannot delete WiFi profiles without root.', status: currentStatus };
  }

  // Strictly verify the requested profile is a known saved WiFi profile (never allow deleting Ethernet/system connections)
  const targetProfile = currentStatus.savedWifiProfiles.find((p) => p.name === name);
  if (!targetProfile) {
    return {
      ok: false,
      message: `Saved WiFi profile "${name}" was not found.`,
      error: 'Only saved WiFi connection profiles can be forgotten from this screen.',
      status: currentStatus,
    };
  }

  const nmcliBin = findBinary(['/usr/bin/nmcli', '/bin/nmcli']);
  if (!nmcliBin) {
    return { ok: false, message: 'NetworkManager not available.', error: 'nmcli is required.', status: currentStatus };
  }

  const delRes = await runCmd(nmcliBin, ['connection', 'delete', 'id', targetProfile.name], 10_000);
  const updated = await inspectNetworkStatus(isLiveHost, canApplyLive);
  if (!delRes.ok) {
    return { ok: false, message: `Failed to forget "${targetProfile.ssid}".`, error: delRes.error, status: updated };
  }

  return {
    ok: true,
    message: `Forgot WiFi network "${targetProfile.ssid}".`,
    status: updated,
  };
}

export interface ConfigureInterfaceInput {
  iface: unknown;
  method: unknown;
  ipv4Address?: unknown;
  ipv4Prefix?: unknown;
  ipv4Gateway?: unknown;
  dnsServers?: unknown;
  autoconnect?: unknown;
}

export async function configureNetworkInterface(
  isLiveHost: boolean,
  canApplyLive: boolean,
  input: ConfigureInterfaceInput
): Promise<NetworkActionResult> {
  const iface = validateInterfaceName(input.iface);
  if (!iface) {
    return { ok: false, message: 'Invalid interface name.', error: 'Specify a valid network interface (e.g. eth0 or wlan0).' };
  }

  const method: NetworkIpMethod | null =
    input.method === 'dhcp' || input.method === 'static' ? input.method : null;
  if (!method) {
    return { ok: false, message: 'Invalid IPv4 mode.', error: 'IPv4 method must be either dhcp or static.' };
  }

  const autoconnect = input.autoconnect !== false;
  let ipv4Address: string | null = null;
  let ipv4Prefix: number | null = null;
  let ipv4Gateway: string | null = null;
  let dnsServers: string[] = [];

  if (method === 'static') {
    ipv4Address = validateIpv4(input.ipv4Address);
    ipv4Prefix = validatePrefix(input.ipv4Prefix ?? 24);
    ipv4Gateway = input.ipv4Gateway ? validateIpv4(input.ipv4Gateway) : null;
    const validDns = validateDnsList(input.dnsServers);

    if (!ipv4Address || !ipv4Prefix) {
      return {
        ok: false,
        message: 'Invalid static IPv4 address or subnet prefix.',
        error: 'Enter a valid IPv4 address (e.g. 192.168.1.50) and prefix length (1–32).',
      };
    }
    if (input.ipv4Gateway && !ipv4Gateway) {
      return {
        ok: false,
        message: 'Invalid default gateway.',
        error: 'Enter a valid IPv4 gateway address (e.g. 192.168.1.1).',
      };
    }
    if (!validDns) {
      return {
        ok: false,
        message: 'Invalid DNS server address.',
        error: 'DNS servers must be comma- or space-separated IPv4 addresses (up to 4).',
      };
    }
    dnsServers = validDns;
  }

  if (!isLiveHost) {
    const wb = getWorkbenchState();
    const target = wb.interfaces.find((i) => i.name === iface);
    if (!target) {
      return { ok: false, message: `Interface ${iface} not found.`, error: `Unknown interface ${iface}.`, status: buildWorkbenchResponse() };
    }
    target.method = method;
    target.autoconnect = autoconnect;
    if (method === 'static') {
      target.ipv4Address = ipv4Address;
      target.ipv4Prefix = ipv4Prefix;
      target.ipv4Gateway = ipv4Gateway;
      target.dnsServers = dnsServers;
    } else {
      target.ipv4Address = target.type === 'wifi' && target.state !== 'connected' ? null : target.ipv4Address || '192.168.1.50';
      target.ipv4Prefix = target.ipv4Address ? 24 : null;
      target.ipv4Gateway = target.ipv4Address ? '192.168.1.1' : null;
      target.dnsServers = target.ipv4Address ? ['1.1.1.1', '8.8.8.8'] : [];
    }
    return {
      ok: true,
      message:
        method === 'static'
          ? `Configured ${iface} with static IP ${ipv4Address}/${ipv4Prefix} [Preview].`
          : `Configured ${iface} for automatic DHCP [Preview].`,
      status: buildWorkbenchResponse(),
    };
  }

  const currentStatus = await inspectNetworkStatus(isLiveHost, canApplyLive);
  if (!canApplyLive) {
    return { ok: false, message: 'Root privileges required.', error: 'Cannot apply interface settings without root.', status: currentStatus };
  }

  const target = currentStatus.interfaces.find((i) => i.name === iface);
  if (!target) {
    return {
      ok: false,
      message: `Interface "${iface}" was not found on this host.`,
      error: 'Select an existing network interface.',
      status: currentStatus,
    };
  }

  const nmcliBin = findBinary(['/usr/bin/nmcli', '/bin/nmcli']);
  if (!nmcliBin) {
    return {
      ok: false,
      message: 'NetworkManager (nmcli) is not installed.',
      error: 'Install network-manager to configure Ethernet/WiFi IPv4 settings.',
      status: currentStatus,
    };
  }

  let connName = target.connectionName;
  if (!connName) {
    if (target.type === 'wifi') {
      return {
        ok: false,
        message: `${iface} has no active WiFi connection.`,
        error: 'Connect to a WiFi network first or configure static IP while connecting to the SSID.',
        status: currentStatus,
      };
    }
    connName = `Wired-${iface}`;
    const addRes = await runCmd(
      nmcliBin,
      ['connection', 'add', 'type', 'ethernet', 'ifname', iface, 'con-name', connName],
      10_000
    );
    if (!addRes.ok) {
      const updated = await inspectNetworkStatus(isLiveHost, canApplyLive);
      return { ok: false, message: `Failed to create NetworkManager profile for ${iface}.`, error: addRes.error, status: updated };
    }
  }

  const modArgs = [
    'connection',
    'modify',
    'id',
    connName,
    'connection.autoconnect',
    autoconnect ? 'yes' : 'no',
  ];

  if (method === 'static' && ipv4Address && ipv4Prefix) {
    modArgs.push(
      'ipv4.method',
      'manual',
      'ipv4.addresses',
      `${ipv4Address}/${ipv4Prefix}`,
      'ipv4.gateway',
      ipv4Gateway ?? '',
      'ipv4.dns',
      dnsServers.join(' '),
      'ipv4.ignore-auto-dns',
      dnsServers.length > 0 ? 'yes' : 'no'
    );
  } else {
    modArgs.push(
      'ipv4.method',
      'auto',
      'ipv4.addresses',
      '',
      'ipv4.gateway',
      '',
      'ipv4.dns',
      '',
      'ipv4.ignore-auto-dns',
      'no'
    );
  }

  const modRes = await runCmd(nmcliBin, modArgs, 10_000);
  if (!modRes.ok) {
    const updated = await inspectNetworkStatus(isLiveHost, canApplyLive);
    return { ok: false, message: `Failed to update ${iface} settings.`, error: modRes.error, status: updated };
  }

  const upRes = await runCmd(nmcliBin, ['connection', 'up', 'id', connName], 15_000);
  const updated = await inspectNetworkStatus(isLiveHost, canApplyLive);
  if (!upRes.ok) {
    return {
      ok: false,
      message: `Saved settings for ${iface}, but reactivating the link returned an error.`,
      error: upRes.error,
      status: updated,
    };
  }

  return {
    ok: true,
    message:
      method === 'static'
        ? `Applied static IPv4 ${ipv4Address}/${ipv4Prefix} on ${iface}.`
        : `Applied DHCP (automatic IPv4) on ${iface}.`,
    status: updated,
  };
}

export async function setSystemHostname(
  isLiveHost: boolean,
  canApplyLive: boolean,
  hostnameRaw: unknown
): Promise<NetworkActionResult> {
  const hostname = validateHostname(hostnameRaw);
  if (!hostname) {
    return {
      ok: false,
      message: 'Invalid hostname.',
      error: 'Hostname must be 1–63 characters using letters, numbers, and hyphens (cannot start or end with a hyphen).',
    };
  }

  if (!isLiveHost) {
    const wb = getWorkbenchState();
    wb.hostname = hostname;
    return {
      ok: true,
      message: `Hostname updated to "${hostname}" [Preview].`,
      status: buildWorkbenchResponse(),
    };
  }

  const currentStatus = await inspectNetworkStatus(isLiveHost, canApplyLive);
  if (!canApplyLive) {
    return { ok: false, message: 'Root privileges required.', error: 'Cannot update hostname without root.', status: currentStatus };
  }

  const hostnamectlBin = findBinary(['/usr/bin/hostnamectl', '/bin/hostnamectl']);
  if (!hostnamectlBin) {
    return { ok: false, message: 'hostnamectl not available.', error: 'hostnamectl binary was not found.', status: currentStatus };
  }

  const res = await runCmd(hostnamectlBin, ['set-hostname', hostname], 8000);
  const updated = await inspectNetworkStatus(isLiveHost, canApplyLive);
  if (!res.ok) {
    return { ok: false, message: 'Failed to update system hostname.', error: res.error, status: updated };
  }

  return {
    ok: true,
    message: `System hostname updated to "${hostname}".`,
    status: updated,
  };
}

export interface ConfigureApFallbackInput {
  enabled: boolean;
  ssid?: unknown;
  security?: unknown;
  passphrase?: unknown;
  band?: unknown;
  channel?: unknown;
  ipv4Address?: unknown;
  ipv4Prefix?: unknown;
  iface?: unknown;
}

export async function configureApFallback(
  isLiveHost: boolean,
  canApplyLive: boolean,
  input: ConfigureApFallbackInput
): Promise<NetworkActionResult> {
  const enabled = Boolean(input.enabled);
  const currentStatus = await inspectNetworkStatus(isLiveHost, canApplyLive);
  const currentAp = currentStatus.apFallback;

  const fallbackSsid = currentAp?.ssid || AP_FALLBACK_DEFAULT_SSID;
  const ssid =
    input.ssid !== undefined && String(input.ssid).trim() !== ''
      ? validateWifiSsid(input.ssid)
      : fallbackSsid;
  if (!ssid) {
    return {
      ok: false,
      message: 'Invalid Access Point SSID.',
      error: 'AP SSID must be 1–32 UTF-8 bytes without control characters.',
      status: currentStatus,
    };
  }

  const security: 'wpa' | 'open' =
    input.security === 'open'
      ? 'open'
      : input.security === 'wpa'
      ? 'wpa'
      : currentAp?.security ?? AP_FALLBACK_DEFAULT_SECURITY;

  const passphraseSupplied = typeof input.passphrase === 'string' && input.passphrase.length > 0;
  let validatedPassphrase = '';
  if (security === 'wpa' && (passphraseSupplied || (enabled && !currentAp?.hasPassphrase))) {
    const passCheck = validateWifiPassphrase(input.passphrase, 'wpa');
    if (!passCheck.ok) {
      return {
        ok: false,
        message: passCheck.error,
        error: passCheck.error,
        status: currentStatus,
      };
    }
    validatedPassphrase = passCheck.value;
  }

  const band: WifiApBand =
    input.band === 'a' ? 'a' : input.band === 'bg' ? 'bg' : currentAp?.band ?? 'bg';

  const defaultChan = band === 'a' ? 36 : 6;
  const parsedChan =
    input.channel !== undefined && input.channel !== ''
      ? Number.parseInt(String(input.channel), 10)
      : currentAp?.band === band
      ? currentAp.channel
      : defaultChan;
  const channelValid =
    band === 'bg'
      ? Number.isInteger(parsedChan) && parsedChan >= 1 && parsedChan <= 13
      : ALLOWED_5GHZ_CHANNELS.has(parsedChan);
  if (!channelValid) {
    return {
      ok: false,
      message: 'Invalid WiFi channel for selected band.',
      error:
        band === 'bg'
          ? '2.4 GHz (bg) channel must be between 1 and 13.'
          : '5 GHz (a) channel must be 36, 40, 44, 48, 149, 153, 157, 161, or 165.',
      status: currentStatus,
    };
  }

  const ipv4Address =
    input.ipv4Address !== undefined && String(input.ipv4Address).trim() !== ''
      ? validateIpv4(input.ipv4Address)
      : currentAp?.ipv4Address ?? AP_FALLBACK_DEFAULT_IP;
  if (!ipv4Address) {
    return {
      ok: false,
      message: 'Invalid Hotspot Gateway IPv4 address.',
      error: 'Enter a valid private IPv4 address (for example, 10.42.0.1 or 192.168.4.1).',
      status: currentStatus,
    };
  }

  const ipv4Prefix =
    input.ipv4Prefix !== undefined && String(input.ipv4Prefix).trim() !== ''
      ? validatePrefix(input.ipv4Prefix)
      : currentAp?.ipv4Prefix ?? AP_FALLBACK_DEFAULT_PREFIX;
  if (!ipv4Prefix || ipv4Prefix < 16 || ipv4Prefix > 30) {
    return {
      ok: false,
      message: 'Invalid Hotspot CIDR prefix.',
      error: 'Hotspot subnet prefix must be between /16 and /30 (recommended: /24).',
      status: currentStatus,
    };
  }

  const requestedIface = input.iface ? validateInterfaceName(input.iface) : null;
  if (input.iface && !requestedIface) {
    return {
      ok: false,
      message: 'Invalid wireless interface name.',
      error: 'Wireless interface name contains invalid characters.',
      status: currentStatus,
    };
  }

  const targetIface =
    requestedIface ??
    currentAp?.iface ??
    currentStatus.wifiInterface ??
    currentStatus.interfaces.find((i) => i.type === 'wifi')?.name ??
    null;

  if (!targetIface) {
    return {
      ok: false,
      message: 'No WiFi adapter detected.',
      error: 'A wireless interface (such as wlan0) is required for Access Point fallback.',
      status: currentStatus,
    };
  }

  if (!isLiveHost) {
    const wb = getWorkbenchState();
    if (enabled) {
      for (const p of wb.savedWifiProfiles) {
        if (p.autoconnect && p.priority < CLIENT_WIFI_MIN_PRIORITY) {
          p.priority = CLIENT_WIFI_MIN_PRIORITY;
        }
      }
    }
    const wifiIface = wb.interfaces.find((i) => i.type === 'wifi');
    if (!enabled && wb.apFallback.active && wifiIface) {
      wifiIface.state = 'disconnected';
      wifiIface.connectionName = null;
      wifiIface.ssid = null;
      wifiIface.ipv4Address = null;
      wifiIface.ipv4Prefix = null;
    }
    wb.apFallback = {
      ...wb.apFallback,
      enabled,
      active: enabled ? wb.apFallback.active : false,
      profileExists: true,
      ssid,
      security,
      hasPassphrase: security === 'wpa' ? Boolean(validatedPassphrase || wb.apFallback.hasPassphrase) : false,
      band,
      channel: parsedChan,
      ipv4Address,
      ipv4Prefix,
      iface: targetIface,
      apPriority: AP_FALLBACK_DEFAULT_PRIORITY,
      clientMinPriority: CLIENT_WIFI_MIN_PRIORITY,
    };
    return {
      ok: true,
      message: enabled
        ? `Enabled automatic Access Point fallback "${ssid}" (priority ${AP_FALLBACK_DEFAULT_PRIORITY}, gateway ${ipv4Address}/${ipv4Prefix}) [Preview].`
        : `Disabled automatic Access Point fallback "${ssid}" [Preview].`,
      status: buildWorkbenchResponse(),
    };
  }

  if (!canApplyLive) {
    return {
      ok: false,
      message: 'Root privileges are required to configure NetworkManager AP fallback.',
      error: 'Run DVSwitch Console as root with DVSWITCH_LIVE_MODE=true.',
      status: currentStatus,
    };
  }

  const nmcliBin = findBinary(['/usr/bin/nmcli', '/bin/nmcli']);
  if (!nmcliBin || currentStatus.backend !== 'networkmanager') {
    return {
      ok: false,
      message: 'NetworkManager (nmcli) is not active.',
      error: 'Install and enable NetworkManager before configuring automatic Access Point fallback.',
      status: currentStatus,
    };
  }

  const profileExists = Boolean(currentAp?.profileExists);

  if (!enabled) {
    if (profileExists) {
      const modOff = await runCmd(
        nmcliBin,
        [
          'connection',
          'modify',
          'id',
          AP_FALLBACK_PROFILE_NAME,
          'connection.autoconnect',
          'no',
          '802-11-wireless.ssid',
          ssid,
          '802-11-wireless.band',
          band,
          '802-11-wireless.channel',
          String(parsedChan),
          'ipv4.addresses',
          `${ipv4Address}/${ipv4Prefix}`,
        ],
        10_000
      );
      if (!modOff.ok) {
        const updated = await inspectNetworkStatus(isLiveHost, canApplyLive);
        return {
          ok: false,
          message: 'Failed to disable Access Point fallback profile.',
          error: modOff.error,
          status: updated,
        };
      }
      if (currentAp?.active) {
        await runCmd(nmcliBin, ['connection', 'down', 'id', AP_FALLBACK_PROFILE_NAME], 15_000);
      }
    }
    const updated = await inspectNetworkStatus(isLiveHost, canApplyLive);
    return {
      ok: true,
      message: 'Disabled automatic Access Point fallback (autoconnect set to no).',
      status: updated,
    };
  }

  // Ensure all saved client WiFi profiles have higher autoconnect-priority than the AP fallback
  for (const prof of currentStatus.savedWifiProfiles) {
    if (prof.autoconnect && prof.priority < CLIENT_WIFI_MIN_PRIORITY) {
      await runCmd(
        nmcliBin,
        [
          'connection',
          'modify',
          'id',
          prof.name,
          'connection.autoconnect-priority',
          String(CLIENT_WIFI_MIN_PRIORITY),
        ],
        6000
      );
    }
  }

  // Create AP fallback profile if it does not exist yet
  if (!profileExists) {
    const addRes = await runCmd(
      nmcliBin,
      [
        'connection',
        'add',
        'type',
        'wifi',
        'ifname',
        targetIface,
        'con-name',
        AP_FALLBACK_PROFILE_NAME,
        'autoconnect',
        'yes',
        'ssid',
        ssid,
      ],
      10_000
    );
    if (!addRes.ok) {
      const updated = await inspectNetworkStatus(isLiveHost, canApplyLive);
      return {
        ok: false,
        message: 'Failed to create NetworkManager Access Point fallback profile.',
        error: addRes.error,
        status: updated,
      };
    }
  }

  // Configure AP mode, shared DHCP subnet, low fallback priority (-100), and security
  const modifyArgs: string[] = [
    'connection',
    'modify',
    'id',
    AP_FALLBACK_PROFILE_NAME,
    'connection.interface-name',
    targetIface,
    'connection.autoconnect',
    'yes',
    'connection.autoconnect-priority',
    String(AP_FALLBACK_DEFAULT_PRIORITY),
    'connection.autoconnect-retries',
    '0',
    '802-11-wireless.ssid',
    ssid,
    '802-11-wireless.mode',
    'ap',
    '802-11-wireless.band',
    band,
    '802-11-wireless.channel',
    String(parsedChan),
    'ipv4.method',
    'shared',
    'ipv4.addresses',
    `${ipv4Address}/${ipv4Prefix}`,
    'ipv6.method',
    'disabled',
  ];

  if (security === 'wpa') {
    modifyArgs.push(
      '802-11-wireless-security.key-mgmt',
      'wpa-psk',
      '802-11-wireless-security.proto',
      'rsn',
      '802-11-wireless-security.pairwise',
      'ccmp',
      '802-11-wireless-security.group',
      'ccmp'
    );
    if (validatedPassphrase) {
      modifyArgs.push('802-11-wireless-security.psk', validatedPassphrase);
    }
  }

  const modRes = await runCmd(nmcliBin, modifyArgs, 12_000);
  if (!modRes.ok) {
    const updated = await inspectNetworkStatus(isLiveHost, canApplyLive);
    return {
      ok: false,
      message: 'Failed to apply NetworkManager Access Point fallback settings.',
      error: 'NetworkManager rejected the AP profile parameters. Verify SSID, passphrase, channel, and IPv4 subnet.',
      status: updated,
    };
  }

  if (security === 'open') {
    await runCmd(
      nmcliBin,
      ['connection', 'modify', 'id', AP_FALLBACK_PROFILE_NAME, 'remove', '802-11-wireless-security'],
      8000
    );
  }

  // Ensure WiFi radio is enabled so NetworkManager can evaluate priority profiles
  await runCmd(nmcliBin, ['radio', 'wifi', 'on'], 6000);

  const updated = await inspectNetworkStatus(isLiveHost, canApplyLive);
  return {
    ok: true,
    message: `Enabled automatic Access Point fallback "${ssid}" (priority ${AP_FALLBACK_DEFAULT_PRIORITY}, gateway ${ipv4Address}/${ipv4Prefix}). NetworkManager will activate it automatically whenever no saved WiFi network is available.`,
    status: updated,
  };
}

export async function setApFallbackActive(
  isLiveHost: boolean,
  canApplyLive: boolean,
  active: boolean
): Promise<NetworkActionResult> {
  const currentStatus = await inspectNetworkStatus(isLiveHost, canApplyLive);
  const currentAp = currentStatus.apFallback;

  if (!currentAp?.profileExists) {
    return {
      ok: false,
      message: 'Save or enable the Access Point fallback profile first.',
      error: 'The fallback AP profile has not been created yet.',
      status: currentStatus,
    };
  }

  if (!isLiveHost) {
    const wb = getWorkbenchState();
    const wifiIface = wb.interfaces.find((i) => i.type === 'wifi');
    if (active) {
      for (const p of wb.savedWifiProfiles) p.active = false;
      wb.apFallback.active = true;
      if (wifiIface) {
        wifiIface.state = 'connected';
        wifiIface.connectionName = AP_FALLBACK_PROFILE_NAME;
        wifiIface.ssid = wb.apFallback.ssid;
        wifiIface.ipv4Address = wb.apFallback.ipv4Address;
        wifiIface.ipv4Prefix = wb.apFallback.ipv4Prefix;
        wifiIface.ipv4Gateway = null;
        wifiIface.method = 'static';
        wifiIface.signal = 100;
        wifiIface.frequencyMhz = wb.apFallback.band === 'a' ? 5180 : 2437;
      }
      return {
        ok: true,
        message: `Started Access Point "${wb.apFallback.ssid}" on ${wb.apFallback.ipv4Address}/${wb.apFallback.ipv4Prefix} [Preview].`,
        status: buildWorkbenchResponse(),
      };
    }

    wb.apFallback.active = false;
    if (wifiIface) {
      wifiIface.state = 'disconnected';
      wifiIface.connectionName = null;
      wifiIface.ssid = null;
      wifiIface.ipv4Address = null;
      wifiIface.ipv4Prefix = null;
      wifiIface.signal = null;
      wifiIface.frequencyMhz = null;
    }
    return {
      ok: true,
      message: 'Stopped Access Point mode; WiFi adapter returned to client standby [Preview].',
      status: buildWorkbenchResponse(),
    };
  }

  if (!canApplyLive) {
    return {
      ok: false,
      message: 'Root privileges required.',
      error: 'Run DVSwitch Console as root with DVSWITCH_LIVE_MODE=true to toggle AP mode.',
      status: currentStatus,
    };
  }

  const nmcliBin = findBinary(['/usr/bin/nmcli', '/bin/nmcli']);
  if (!nmcliBin || currentStatus.backend !== 'networkmanager') {
    return {
      ok: false,
      message: 'NetworkManager (nmcli) is not active.',
      error: 'NetworkManager must be running to activate or deactivate the fallback AP.',
      status: currentStatus,
    };
  }

  const res = await runCmd(
    nmcliBin,
    ['connection', active ? 'up' : 'down', 'id', AP_FALLBACK_PROFILE_NAME],
    20_000
  );
  const updated = await inspectNetworkStatus(isLiveHost, canApplyLive);
  if (!res.ok) {
    return {
      ok: false,
      message: active
        ? `Failed to start Access Point "${currentAp.ssid}".`
        : 'Failed to stop Access Point mode.',
      error: res.error,
      status: updated,
    };
  }

  return {
    ok: true,
    message: active
      ? `Access Point "${currentAp.ssid}" is now broadcasting on ${currentAp.ipv4Address}/${currentAp.ipv4Prefix}.`
      : 'Stopped Access Point mode; NetworkManager will reconnect to available saved WiFi networks.',
    status: updated,
  };
}
