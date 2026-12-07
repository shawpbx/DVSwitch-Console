import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export type HostDirectoryMode = 'DMR' | 'YSF' | 'P25' | 'NXDN';
export type PrivateHostMode = 'YSF' | 'P25' | 'NXDN';

export interface HostDirectoryEntry {
  id: string;
  name: string;
  description: string;
  address: string;
  port: number;
  password?: string;
  count?: string;
  isPrivate?: boolean;
  mode: HostDirectoryMode;
}

export interface PrivateYsfHostEntry {
  id: string; // 5-digit Reflector ID (e.g. "95100")
  name: string;
  description: string;
  address: string;
  port: number;
  count: string; // Active count / status (e.g. "001")
}

export interface PrivateSimpleHostEntry {
  id: string; // Talkgroup / Reflector ID (e.g. "10100")
  address: string;
  port: number;
  label?: string;
}

export interface PrivateHostsStore {
  ysf: PrivateYsfHostEntry[];
  p25: PrivateSimpleHostEntry[];
  nxdn: PrivateSimpleHostEntry[];
}

export interface HostSyncItemSummary {
  mode: HostDirectoryMode;
  fileName: string;
  source: string;
  updatedAt: string;
  count: number;
  privateCount: number;
  livePath: string;
  writtenToHost: boolean;
  writtenPaths: string[];
}

export interface HostSyncStatus {
  intervalHours: number;
  lastSyncAt: string | null;
  nextSyncAt: string | null;
  lastTrigger: 'scheduled' | 'manual' | 'startup' | null;
  results: HostSyncItemSummary[];
}

export interface HostDirectoryResult {
  mode: HostDirectoryMode;
  fileName: string;
  source: string;
  updatedAt: string;
  count: number;
  privateCount: number;
  entries: HostDirectoryEntry[];
  rawText: string;
  livePath: string;
  writtenToHost: boolean;
  writtenPaths: string[];
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const CACHE_DIR = path.resolve(__dirname, '../../host-cache');
const PRIVATE_DATA_DIR = path.resolve(__dirname, '../../data');
const SYNC_META_FILE = path.join(CACHE_DIR, 'host-sync-meta.json');

export const PUBLIC_HOST_SYNC_INTERVAL_HOURS = 12;
export const PUBLIC_HOST_SYNC_INTERVAL_MS = PUBLIC_HOST_SYNC_INTERVAL_HOURS * 60 * 60 * 1000;

const PRIVATE_JSON_FILES: Record<PrivateHostMode, string> = {
  YSF: path.join(PRIVATE_DATA_DIR, 'private-ysfhosts.json'),
  P25: path.join(PRIVATE_DATA_DIR, 'private-p25hosts.json'),
  NXDN: path.join(PRIVATE_DATA_DIR, 'private-nxdnhosts.json'),
};

const HOST_SOURCES: Record<
  HostDirectoryMode,
  {
    fileName: string;
    urls: string[];
    livePath: string;
    gatewayMirrorPaths: string[];
    privatePaths?: string[];
  }
> = {
  DMR: {
    fileName: 'DMR_Hosts.txt',
    urls: [
      'https://www.pistar.uk/downloads/DMR_Hosts.txt',
      'https://raw.githubusercontent.com/DVSwitch/MMDVM_Bridge/master/DMR_Hosts.txt',
    ],
    livePath: '/var/lib/mmdvm/DMR_Hosts.txt',
    gatewayMirrorPaths: ['/var/lib/dvswitch/DMR_Hosts.txt'],
  },
  YSF: {
    fileName: 'YSFHosts.txt',
    urls: [
      'https://www.pistar.uk/downloads/YSF_Hosts.txt',
      'https://register.ysfreflector.de/export_csv.php',
      'https://raw.githubusercontent.com/g4klx/YSFClients/master/YSFGateway/YSFHosts.txt',
    ],
    livePath: '/var/lib/mmdvm/YSFHosts.txt',
    gatewayMirrorPaths: [
      '/opt/YSFGateway/YSFHosts.txt',
      '/var/lib/dvswitch/YSFHosts.txt',
    ],
    privatePaths: [
      '/var/lib/mmdvm/private_YSFHosts.txt',
      '/var/lib/mmdvm/private_YSFHost.txt',
    ],
  },
  P25: {
    fileName: 'P25Hosts.txt',
    urls: [
      'https://www.pistar.uk/downloads/P25_Hosts.txt',
      'https://raw.githubusercontent.com/g4klx/P25Clients/master/P25Gateway/P25Hosts.txt',
    ],
    livePath: '/var/lib/mmdvm/P25Hosts.txt',
    gatewayMirrorPaths: [
      '/opt/P25Gateway/P25Hosts.txt',
      '/var/lib/dvswitch/P25Hosts.txt',
    ],
    privatePaths: ['/var/lib/mmdvm/private_P25Hosts.txt'],
  },
  NXDN: {
    fileName: 'NXDNHosts.txt',
    urls: [
      'https://www.pistar.uk/downloads/NXDN_Hosts.txt',
      'https://raw.githubusercontent.com/g4klx/NXDNClients/master/NXDNGateway/NXDNHosts.txt',
    ],
    livePath: '/var/lib/mmdvm/NXDNHosts.txt',
    gatewayMirrorPaths: [
      '/opt/NXDNGateway/NXDNHosts.txt',
      '/var/lib/dvswitch/NXDNHosts.txt',
    ],
    privatePaths: ['/var/lib/mmdvm/private_NXDNHosts.txt'],
  },
};

const FALLBACK_RAW: Record<HostDirectoryMode, string> = {
  DMR: `# DMR_Hosts.txt (Built-in Fallback)
BM_3101_United_States\t0000\t3101.master.brandmeister.network\tpassw0rd\t62031
BM_3102_United_States\t0000\t3102.master.brandmeister.network\tpassw0rd\t62031
BM_3103_United_States\t0000\t3103.master.brandmeister.network\tpassw0rd\t62031
BM_3104_United_States\t0000\t3104.master.brandmeister.network\tpassw0rd\t62031
BM_3108_United_States\t0000\t3108.master.brandmeister.network\tpassw0rd\t62031
BM_3021_Canada\t0000\t3021.master.brandmeister.network\tpassw0rd\t62031
BM_2341_United_Kingdom\t0000\t2341.master.brandmeister.network\tpassw0rd\t62031
BM_2621_Germany\t0000\t2621.master.brandmeister.network\tpassw0rd\t62031
BM_2622_Germany\t0000\t2622.master.brandmeister.network\tpassw0rd\t62031
BM_2081_France\t0000\t2081.master.brandmeister.network\tpassw0rd\t62031
BM_2042_Netherlands\t0000\t2042.master.brandmeister.network\tpassw0rd\t62031
BM_2222_Italy\t0000\t2222.master.brandmeister.network\tpassw0rd\t62031
BM_2141_Spain\t0000\t2141.master.brandmeister.network\tpassw0rd\t62031
BM_2281_Switzerland\t0000\t2281.master.brandmeister.network\tpassw0rd\t62031
BM_2401_Sweden\t0000\t2401.master.brandmeister.network\tpassw0rd\t62031
BM_5051_Australia\t0000\t5051.master.brandmeister.network\tpassw0rd\t62031
BM_5301_New_Zealand\t0000\t5301.master.brandmeister.network\tpassw0rd\t62031
BM_4401_Japan\t0000\t4401.master.brandmeister.network\tpassw0rd\t62031
BM_7242_Brazil\t0000\t7242.master.brandmeister.network\tpassw0rd\t62031
TGIF_Network\t0000\ttgif.network\tpassw0rd\t62031
FreeDMR_US_East\t0000\tus-east.freedmr.uk\tpassw0rd\t62031
FreeDMR_US_West\t0000\tus-west.freedmr.uk\tpassw0rd\t62031
FreeDMR_UK\t0000\tuk.freedmr.uk\tpassw0rd\t62031
QuadNet_Array\t0000\tdmr.openquad.net\tpassw0rd\t62031
`,
  YSF: `# YSFHosts.txt (Built-in Fallback)
21080;US-AmericaLink;America Link Fusion Room;americalink.xreflector.net;42000;001
89604;US-AlabamaLink;Alabama Link Multi-Mode;alabamalink.info;42000;001
22296;US-FCS00390;FCS003-90 America;fcs003.xreflector.net;42000;001
46624;GB-CQ-UK;CQ UK Fusion Reflector;ysf.cquk.co.uk;42000;001
73602;US-KansasCityWide;Kansas City Wide Room;ysf.kansascitywide.com;42000;001
44723;US-Texas-Nexus;Texas Nexus YSF;texasnexus.org;42000;001
28226;US-MNWis;Minnesota Wisconsin Fusion;mnwis.org;42000;001
00001;YSF-Parrot;YSF Echo Test Reflector;127.0.0.1;42012;001
`,
  P25: `# P25Hosts.txt (Built-in Fallback)
10\t127.0.0.1\t42011
10200\t192.184.82.77\t41000
10201\t104.200.16.197\t41000
10310\t104.236.224.209\t41000
10400\t158.69.203.112\t41000
10505\t45.32.244.186\t41000
31665\tp25.tgif.network\t41000
`,
  NXDN: `# NXDNHosts.txt (Built-in Fallback)
10\t127.0.0.1\t42021
65000\t192.184.82.77\t41400
65001\t104.200.16.197\t41400
28299\tnxdn.mnwis.org\t41400
3100\tnxdn.americalink.org\t41400
23400\tnxdn.cquk.co.uk\t41400
`,
};

// ---------------------------------------------------------------------------
// Input Sanitization & Validation Helpers (Host File Injection Protection)
// ---------------------------------------------------------------------------

const HOSTNAME_OR_IP_RE = /^[a-zA-Z0-9._:-]{1,253}$/;

export function sanitizeHostFieldText(raw: unknown, maxLen = 64): string {
  return String(raw ?? '')
    .replace(/[\r\n\t;\x00-\x1f\x7f#]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

export function validatePrivateYsfEntry(
  input: Record<string, unknown>
): { ok: true; entry: PrivateYsfHostEntry } | { ok: false; error: string } {
  const rawId = String(input.id ?? '').replace(/\D/g, '').trim();
  if (!rawId || rawId.length > 5) {
    return { ok: false, error: 'YSF Reflector ID must be a 1 to 5 digit number (e.g. 95100).' };
  }
  const id = rawId.padStart(5, '0');
  const name = sanitizeHostFieldText(input.name, 24);
  if (!name) {
    return { ok: false, error: 'YSF Reflector Name is required.' };
  }
  const description = sanitizeHostFieldText(input.description, 64) || name;
  const address = String(input.address ?? '').trim();
  if (!address || !HOSTNAME_OR_IP_RE.test(address) || address.startsWith('-')) {
    return { ok: false, error: 'Enter a valid Hostname or IP address (no spaces or special characters).' };
  }
  const port = Number(input.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    return { ok: false, error: 'Port must be an integer between 1 and 65535.' };
  }
  const rawCount = sanitizeHostFieldText(input.count ?? '001', 12) || '001';
  const count = /^\d+$/.test(rawCount) ? rawCount.padStart(3, '0') : rawCount;
  return {
    ok: true,
    entry: { id, name, description, address, port, count },
  };
}

export function validatePrivateSimpleEntry(
  mode: 'P25' | 'NXDN',
  input: Record<string, unknown>
): { ok: true; entry: PrivateSimpleHostEntry } | { ok: false; error: string } {
  const id = String(input.id ?? '').replace(/\D/g, '').trim();
  if (!id || id.length > 7 || Number(id) <= 0) {
    return {
      ok: false,
      error: `${mode} Talkgroup / Reflector ID must be a positive number (e.g. ${mode === 'P25' ? '10100' : '65100'}).`,
    };
  }
  const address = String(input.address ?? '').trim();
  if (!address || !HOSTNAME_OR_IP_RE.test(address) || address.startsWith('-')) {
    return { ok: false, error: 'Enter a valid Hostname or IP address (no spaces or special characters).' };
  }
  const port = Number(input.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    return { ok: false, error: 'Port must be an integer between 1 and 65535.' };
  }
  const label = sanitizeHostFieldText(input.label ?? '', 48);
  return {
    ok: true,
    entry: label ? { id, address, port, label } : { id, address, port },
  };
}

// ---------------------------------------------------------------------------
// Parsers
// ---------------------------------------------------------------------------

function parseDmrHosts(raw: string): HostDirectoryEntry[] {
  const entries: HostDirectoryEntry[] = [];
  const seen = new Set<string>();
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith(';')) continue;
    const cols = trimmed.split(/\s+/);
    if (cols.length < 5) continue;
    const [name, hostIdCol, address, password, portStr] = cols;
    const port = Number(portStr);
    if (!name || !address || !Number.isInteger(port) || port <= 0 || port > 65535) continue;

    const dedupeKey = `${name.toLowerCase()}|${address.toLowerCase()}|${port}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    const isBrandMeister =
      name.toUpperCase().startsWith('BM_') ||
      address.toLowerCase().includes('brandmeister');
    const idMatch = isBrandMeister
      ? name.match(/BM_(\d+)/i) || address.match(/^(\d+)\./)
      : null;
    const id = idMatch
      ? idMatch[1]
      : hostIdCol && hostIdCol !== '0000' && hostIdCol !== '0'
      ? hostIdCol
      : name;
    const cleanLabel = isBrandMeister
      ? name.replace(/^BM_\d+_?/i, '').replace(/_/g, ' ').trim()
      : name.replace(/_/g, ' ').trim();
    entries.push({
      id,
      name,
      description: isBrandMeister
        ? cleanLabel
          ? `BrandMeister ${id} — ${cleanLabel}`
          : `BrandMeister ${id}`
        : cleanLabel || name,
      address,
      port,
      password: password || 'passw0rd',
      mode: 'DMR',
      isPrivate: false,
    });
  }
  return entries.sort((a, b) => {
    const aBm = a.name.toUpperCase().startsWith('BM_') || a.address.toLowerCase().includes('brandmeister');
    const bBm = b.name.toUpperCase().startsWith('BM_') || b.address.toLowerCase().includes('brandmeister');
    if (aBm !== bBm) return aBm ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
}

function parseYsfHosts(raw: string, isPrivate = false): HostDirectoryEntry[] {
  const entries: HostDirectoryEntry[] = [];
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith(';')) continue;
    if (trimmed.includes(';')) {
      const cols = trimmed.split(';');
      if (cols.length < 5) continue;
      const id = cols[0].trim();
      const name = cols[1].trim();
      const description = cols[2].trim();
      const address = cols[3].trim();
      const port = Number(cols[4].trim());
      const count = (cols[5] ?? '001').trim() || '001';
      if (!id || !address || !Number.isInteger(port) || port <= 0) continue;
      const baseDesc = description || name || `YSF Reflector ${id}`;
      entries.push({
        id,
        name: name || `YSF ${id}`,
        description: baseDesc,
        address,
        port,
        count,
        isPrivate,
        mode: 'YSF',
      });
    } else if (isPrivate) {
      // Also support whitespace/tab-delimited private YSF lines: ID Address Port [Name]
      const cols = trimmed.split(/\s+/);
      if (cols.length < 3) continue;
      const id = cols[0].trim();
      const address = cols[1].trim();
      const port = Number(cols[2].trim());
      if (!id || !address || !Number.isInteger(port) || port <= 0) continue;
      const label = cols.slice(3).join(' ').replace(/^#+\s*/, '').trim();
      entries.push({
        id,
        name: label || `Private YSF ${id}`,
        description: `${address}:${port}`,
        address,
        port,
        count: '001',
        isPrivate: true,
        mode: 'YSF',
      });
    }
  }
  return entries;
}

function parseSimpleTgHosts(
  raw: string,
  mode: 'P25' | 'NXDN',
  isPrivate = false
): HostDirectoryEntry[] {
  const entries: HostDirectoryEntry[] = [];
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith(';')) continue;
    const [mainPart, commentPart] = trimmed.split('#');
    const cols = mainPart.trim().split(/\s+/);
    if (cols.length < 3) continue;
    const id = cols[0].trim();
    const address = cols[1].trim();
    const port = Number(cols[2].trim());
    if (!id || !address || !Number.isInteger(port) || port <= 0) continue;
    const commentLabel = (commentPart ?? '').trim();
    entries.push({
      id,
      name: commentLabel || (isPrivate ? `Private ${mode} ${id}` : `${mode} TG ${id}`),
      description: commentLabel ? `${commentLabel} · ${address}:${port}` : `${address}:${port}`,
      address,
      port,
      isPrivate,
      mode,
    });
  }
  return entries.sort((a, b) => Number(a.id) - Number(b.id));
}

function parseHostFile(
  mode: HostDirectoryMode,
  raw: string,
  isPrivate = false
): HostDirectoryEntry[] {
  if (mode === 'DMR') return parseDmrHosts(raw);
  if (mode === 'YSF') return parseYsfHosts(raw, isPrivate);
  return parseSimpleTgHosts(raw, mode, isPrivate);
}

// ---------------------------------------------------------------------------
// Persistent JSON Store for Private YSF / P25 / NXDN Hosts
// ---------------------------------------------------------------------------

function ensurePrivateDataDir(): void {
  try {
    fs.mkdirSync(PRIVATE_DATA_DIR, { recursive: true });
  } catch {
    // Non-fatal
  }
}

function readJsonArray<T>(filePath: string): T[] | null {
  try {
    if (!fs.existsSync(filePath)) return null;
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as unknown;
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return null;
  }
}

function writeJsonArray<T>(filePath: string, items: T[]): void {
  ensurePrivateDataDir();
  fs.writeFileSync(filePath, JSON.stringify(items, null, 2) + '\n', 'utf8');
}

export function getPrivateJsonPaths(): Record<PrivateHostMode, string> {
  return { ...PRIVATE_JSON_FILES };
}

function readLegacyPrivateTxtEntries(mode: PrivateHostMode): HostDirectoryEntry[] {
  const paths = HOST_SOURCES[mode].privatePaths ?? [];
  const entries: HostDirectoryEntry[] = [];
  const seenIds = new Set<string>();
  for (const filePath of paths) {
    try {
      if (!fs.existsSync(filePath)) continue;
      const raw = fs.readFileSync(filePath, 'utf8');
      const parsed = parseHostFile(mode, raw, true);
      for (const entry of parsed) {
        if (!seenIds.has(entry.id)) {
          seenIds.add(entry.id);
          entries.push(entry);
        }
      }
    } catch {
      // Ignore unreadable or missing private host file
    }
  }
  return entries;
}

export function loadPrivateYsfHosts(): PrivateYsfHostEntry[] {
  const saved = readJsonArray<PrivateYsfHostEntry>(PRIVATE_JSON_FILES.YSF);
  if (saved !== null) {
    return saved
      .map((item) => validatePrivateYsfEntry(item as unknown as Record<string, unknown>))
      .filter((r): r is { ok: true; entry: PrivateYsfHostEntry } => r.ok)
      .map((r) => r.entry);
  }
  // One-time import from existing /var/lib/mmdvm/private_YSFHosts.txt if present
  const legacy = readLegacyPrivateTxtEntries('YSF');
  if (legacy.length > 0) {
    const imported: PrivateYsfHostEntry[] = legacy.map((e) => ({
      id: e.id.replace(/\D/g, '').padStart(5, '0').slice(0, 5),
      name: sanitizeHostFieldText(e.name, 24) || `YSF-${e.id}`,
      description: sanitizeHostFieldText(e.description, 64) || e.name,
      address: e.address,
      port: e.port,
      count: e.count || '001',
    }));
    try {
      writeJsonArray(PRIVATE_JSON_FILES.YSF, imported);
    } catch {
      // Non-fatal
    }
    return imported;
  }
  return [];
}

export function loadPrivateSimpleHosts(mode: 'P25' | 'NXDN'): PrivateSimpleHostEntry[] {
  const saved = readJsonArray<PrivateSimpleHostEntry>(PRIVATE_JSON_FILES[mode]);
  if (saved !== null) {
    return saved
      .map((item) => validatePrivateSimpleEntry(mode, item as unknown as Record<string, unknown>))
      .filter((r): r is { ok: true; entry: PrivateSimpleHostEntry } => r.ok)
      .map((r) => r.entry);
  }
  const legacy = readLegacyPrivateTxtEntries(mode);
  if (legacy.length > 0) {
    const imported: PrivateSimpleHostEntry[] = legacy.map((e) => ({
      id: e.id,
      address: e.address,
      port: e.port,
      ...(e.name && !e.name.startsWith(`Private ${mode} `) ? { label: sanitizeHostFieldText(e.name, 48) } : {}),
    }));
    try {
      writeJsonArray(PRIVATE_JSON_FILES[mode], imported);
    } catch {
      // Non-fatal
    }
    return imported;
  }
  return [];
}

export function loadAllPrivateHosts(): PrivateHostsStore {
  return {
    ysf: loadPrivateYsfHosts(),
    p25: loadPrivateSimpleHosts('P25'),
    nxdn: loadPrivateSimpleHosts('NXDN'),
  };
}

export function savePrivateYsfHosts(entries: PrivateYsfHostEntry[]): PrivateYsfHostEntry[] {
  const deduped = new Map<string, PrivateYsfHostEntry>();
  for (const e of entries) {
    deduped.set(e.id, e);
  }
  const sorted = Array.from(deduped.values()).sort((a, b) => Number(a.id) - Number(b.id));
  writeJsonArray(PRIVATE_JSON_FILES.YSF, sorted);
  return sorted;
}

export function savePrivateSimpleHosts(
  mode: 'P25' | 'NXDN',
  entries: PrivateSimpleHostEntry[]
): PrivateSimpleHostEntry[] {
  const deduped = new Map<string, PrivateSimpleHostEntry>();
  for (const e of entries) {
    deduped.set(e.id, e);
  }
  const sorted = Array.from(deduped.values()).sort((a, b) => Number(a.id) - Number(b.id));
  writeJsonArray(PRIVATE_JSON_FILES[mode], sorted);
  return sorted;
}

export function formatPrivateHostLines(mode: PrivateHostMode): string[] {
  if (mode === 'YSF') {
    return loadPrivateYsfHosts().map(
      (e) => `${e.id};${e.name};${e.description};${e.address};${e.port};${e.count}`
    );
  }
  return loadPrivateSimpleHosts(mode).map((e) =>
    e.label ? `${e.id}\t${e.address}\t${e.port}\t# ${e.label}` : `${e.id}\t${e.address}\t${e.port}`
  );
}

export function readPrivateHostEntries(mode: HostDirectoryMode): HostDirectoryEntry[] {
  if (mode === 'DMR') return [];

  const entries: HostDirectoryEntry[] = [];
  const seenIds = new Set<string>();

  if (mode === 'YSF') {
    for (const e of loadPrivateYsfHosts()) {
      seenIds.add(e.id);
      entries.push({
        id: e.id,
        name: e.name,
        description: e.description,
        address: e.address,
        port: e.port,
        count: e.count,
        isPrivate: true,
        mode: 'YSF',
      });
    }
  } else {
    for (const e of loadPrivateSimpleHosts(mode)) {
      seenIds.add(e.id);
      entries.push({
        id: e.id,
        name: e.label || `Private ${mode} ${e.id}`,
        description: e.label ? `${e.label} · ${e.address}:${e.port}` : `${e.address}:${e.port}`,
        address: e.address,
        port: e.port,
        isPrivate: true,
        mode,
      });
    }
  }

  // Also include any external entries manually placed in /var/lib/mmdvm/private_*.txt not yet in JSON
  for (const legacy of readLegacyPrivateTxtEntries(mode)) {
    if (!seenIds.has(legacy.id)) {
      seenIds.add(legacy.id);
      entries.push({ ...legacy, isPrivate: true });
    }
  }

  return entries;
}

// ---------------------------------------------------------------------------
// Non-Destructive Public + Private Merge & Host File Writing
// ---------------------------------------------------------------------------

function extractLineId(mode: PrivateHostMode, line: string): string | null {
  const trimmed = line.trim();
  if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith(';')) return null;
  if (mode === 'YSF') {
    if (trimmed.includes(';')) {
      return trimmed.split(';')[0].trim() || null;
    }
    return trimmed.split(/\s+/)[0]?.trim() || null;
  }
  const [mainPart] = trimmed.split('#');
  return mainPart.trim().split(/\s+/)[0]?.trim() || null;
}

export function buildMergedHostFileText(mode: HostDirectoryMode, publicRaw: string): string {
  if (mode === 'DMR') return publicRaw;

  const privateEntries = readPrivateHostEntries(mode);
  const privateIds = new Set(privateEntries.map((e) => e.id));
  const privateLines = privateEntries.map((e) => {
    if (mode === 'YSF') {
      return `${e.id};${e.name};${e.description};${e.address};${e.port};${e.count || '001'}`;
    }
    const cleanLabel =
      e.name && !e.name.startsWith(`Private ${mode} `) ? sanitizeHostFieldText(e.name, 48) : '';
    return cleanLabel
      ? `${e.id}\t${e.address}\t${e.port}\t# ${cleanLabel}`
      : `${e.id}\t${e.address}\t${e.port}`;
  });

  // Strip any previously injected private block and any public line whose ID collides with a private entry
  const filteredPublicLines: string[] = [];
  let inInjectedPrivateBlock = false;
  for (const line of publicRaw.split(/\r?\n/)) {
    if (line.trim().startsWith('# === DVSwitch Console Private ')) {
      inInjectedPrivateBlock = true;
      continue;
    }
    if (line.trim().startsWith('# === End DVSwitch Console Private ')) {
      inInjectedPrivateBlock = false;
      continue;
    }
    if (inInjectedPrivateBlock) continue;

    const lineId = extractLineId(mode, line);
    if (lineId && privateIds.has(lineId)) {
      continue; // Private entry takes precedence on ID collision
    }
    filteredPublicLines.push(line);
  }

  const publicBody = filteredPublicLines.join('\n').trimEnd();
  if (privateLines.length === 0) {
    return publicBody ? `${publicBody}\n` : '';
  }

  const privateBlock = [
    `# === DVSwitch Console Private ${mode}Hosts (Takes precedence over public entries) ===`,
    ...privateLines,
    `# === End DVSwitch Console Private ${mode}Hosts ===`,
  ].join('\n');

  return `${privateBlock}\n\n${publicBody}\n`;
}

const memoryCache = new Map<HostDirectoryMode, HostDirectoryResult>();

function writePrivateTxtCompanion(mode: PrivateHostMode): string[] {
  const written: string[] = [];
  const meta = HOST_SOURCES[mode];
  const primaryPrivatePath = meta.privatePaths?.[0];
  if (!primaryPrivatePath) return written;

  const lines = formatPrivateHostLines(mode);
  const content = [
    `# private_${mode}Hosts.txt — Managed by DVSwitch Console`,
    `# Persistent source: ${PRIVATE_JSON_FILES[mode]}`,
    ...lines,
    '',
  ].join('\n');

  try {
    fs.mkdirSync(CACHE_DIR, { recursive: true });
    fs.writeFileSync(path.join(CACHE_DIR, `private_${mode}Hosts.txt`), content, 'utf8');
  } catch {
    // Non-fatal
  }

  try {
    const dir = path.dirname(primaryPrivatePath);
    const shouldWriteLive =
      process.env.DVSWITCH_LIVE_MODE === 'true' ||
      fs.existsSync('/opt/MMDVM_Bridge') ||
      fs.existsSync(dir);
    if (shouldWriteLive) {
      if (!fs.existsSync(dir) && process.env.DVSWITCH_LIVE_MODE === 'true') {
        fs.mkdirSync(dir, { recursive: true });
      }
      if (fs.existsSync(dir)) {
        fs.writeFileSync(primaryPrivatePath, content, 'utf8');
        written.push(primaryPrivatePath);
      }
    }
  } catch {
    // Ignore if non-root or read-only
  }
  return written;
}

function writeCacheFiles(
  mode: HostDirectoryMode,
  publicRawText: string
): { mergedRawText: string; writtenToHost: boolean; writtenPaths: string[] } {
  const meta = HOST_SOURCES[mode];
  const mergedRawText = buildMergedHostFileText(mode, publicRawText);

  try {
    fs.mkdirSync(CACHE_DIR, { recursive: true });
    // Store pure public snapshot separately so future private CRUD can re-merge cleanly without re-fetching
    fs.writeFileSync(path.join(CACHE_DIR, `public-${meta.fileName}`), publicRawText, 'utf8');
    fs.writeFileSync(path.join(CACHE_DIR, meta.fileName), mergedRawText, 'utf8');
  } catch {
    // Non-fatal in read-only directories
  }

  const writtenPaths: string[] = [];
  if (mode !== 'DMR') {
    writtenPaths.push(...writePrivateTxtCompanion(mode));
  }

  // Sync merged file directly to /var/lib/mmdvm/ and any existing gateway host directories on live Debian hosts
  let writtenToHost = false;
  const candidateTargets = [meta.livePath, ...meta.gatewayMirrorPaths];
  for (const targetPath of candidateTargets) {
    try {
      const dir = path.dirname(targetPath);
      const isPrimaryLive = targetPath === meta.livePath;
      const shouldWrite = isPrimaryLive
        ? process.env.DVSWITCH_LIVE_MODE === 'true' ||
          fs.existsSync('/opt/MMDVM_Bridge') ||
          fs.existsSync(dir)
        : fs.existsSync(dir);
      if (shouldWrite) {
        if (isPrimaryLive && !fs.existsSync(dir) && process.env.DVSWITCH_LIVE_MODE === 'true') {
          fs.mkdirSync(dir, { recursive: true });
        }
        if (fs.existsSync(dir)) {
          fs.writeFileSync(targetPath, mergedRawText, 'utf8');
          writtenPaths.push(targetPath);
          if (isPrimaryLive) writtenToHost = true;
        }
      }
    } catch {
      // Ignore if non-root or read-only
    }
  }

  return { mergedRawText, writtenToHost, writtenPaths };
}

function readPublicDiskCache(mode: HostDirectoryMode): { rawText: string; mtime: string } | null {
  const meta = HOST_SOURCES[mode];
  const candidates = [
    path.join(CACHE_DIR, `public-${meta.fileName}`),
    path.join(CACHE_DIR, meta.fileName),
  ];
  for (const filePath of candidates) {
    try {
      if (fs.existsSync(filePath)) {
        const stat = fs.statSync(filePath);
        const rawText = fs.readFileSync(filePath, 'utf8');
        if (rawText.trim().length > 0) {
          return { rawText, mtime: stat.mtime.toISOString() };
        }
      }
    } catch {
      // Ignore
    }
  }
  return null;
}

function mergeEntriesWithPrivate(
  mode: HostDirectoryMode,
  publicEntries: HostDirectoryEntry[]
): { entries: HostDirectoryEntry[]; privateCount: number } {
  const privateEntries = readPrivateHostEntries(mode);
  if (privateEntries.length === 0) {
    return { entries: publicEntries, privateCount: 0 };
  }
  const privateIds = new Set(privateEntries.map((e) => e.id));
  const merged = [
    ...privateEntries,
    ...publicEntries.filter((e) => !privateIds.has(e.id)),
  ];
  return { entries: merged, privateCount: privateEntries.length };
}

export function rebuildMergedHostFileForMode(mode: PrivateHostMode): {
  writtenToHost: boolean;
  writtenPaths: string[];
  privateCount: number;
  totalCount: number;
} {
  const onDisk = readPublicDiskCache(mode);
  const publicRaw = onDisk?.rawText ?? FALLBACK_RAW[mode];
  const { mergedRawText, writtenToHost, writtenPaths } = writeCacheFiles(mode, publicRaw);
  const publicEntries = parseHostFile(mode, publicRaw, false);
  const { entries, privateCount } = mergeEntriesWithPrivate(mode, publicEntries);
  const meta = HOST_SOURCES[mode];

  memoryCache.set(mode, {
    mode,
    fileName: meta.fileName,
    source: memoryCache.get(mode)?.source ?? `Cached ${meta.fileName}`,
    updatedAt: new Date().toISOString(),
    count: entries.length,
    privateCount,
    entries,
    rawText: mergedRawText,
    livePath: meta.livePath,
    writtenToHost,
    writtenPaths,
  });

  return {
    writtenToHost,
    writtenPaths,
    privateCount,
    totalCount: entries.length,
  };
}

export async function getHostDirectory(
  mode: HostDirectoryMode,
  forceRefresh = false
): Promise<HostDirectoryResult> {
  const meta = HOST_SOURCES[mode];

  if (!forceRefresh) {
    const cached = memoryCache.get(mode);
    if (cached) {
      const publicOnly = cached.entries.filter((e) => !e.isPrivate);
      const { entries, privateCount } = mergeEntriesWithPrivate(mode, publicOnly);
      return {
        ...cached,
        count: entries.length,
        privateCount,
        entries,
      };
    }

    const onDisk = readPublicDiskCache(mode);
    if (onDisk) {
      const publicEntries = parseHostFile(mode, onDisk.rawText, false);
      if (publicEntries.length > 0) {
        const { entries, privateCount } = mergeEntriesWithPrivate(mode, publicEntries);
        const mergedRaw = buildMergedHostFileText(mode, onDisk.rawText);
        const result: HostDirectoryResult = {
          mode,
          fileName: meta.fileName,
          source: `Cached ${meta.fileName}`,
          updatedAt: onDisk.mtime,
          count: entries.length,
          privateCount,
          entries,
          rawText: mergedRaw,
          livePath: meta.livePath,
          writtenToHost: fs.existsSync(meta.livePath),
          writtenPaths: fs.existsSync(meta.livePath) ? [meta.livePath] : [],
        };
        memoryCache.set(mode, result);
        return result;
      }
    }
  }

  // Attempt live download from official upstream host file mirrors
  for (const url of meta.urls) {
    try {
      const response = await fetch(url, {
        headers: { 'User-Agent': 'DVSwitch-Debian13-Console/1.0' },
        signal: AbortSignal.timeout(10000),
      });
      if (!response.ok) continue;
      const publicRawText = await response.text();
      const publicEntries = parseHostFile(mode, publicRawText, false);
      if (publicEntries.length > 0) {
        const { mergedRawText, writtenToHost, writtenPaths } = writeCacheFiles(mode, publicRawText);
        const { entries, privateCount } = mergeEntriesWithPrivate(mode, publicEntries);
        const result: HostDirectoryResult = {
          mode,
          fileName: meta.fileName,
          source: new URL(url).hostname,
          updatedAt: new Date().toISOString(),
          count: entries.length,
          privateCount,
          entries,
          rawText: mergedRawText,
          livePath: meta.livePath,
          writtenToHost,
          writtenPaths,
        };
        memoryCache.set(mode, result);
        return result;
      }
    } catch {
      // Try next mirror
    }
  }

  // Resilient fallback if offline or upstream mirrors are unreachable
  const fallbackRaw = FALLBACK_RAW[mode];
  const fallbackPublicEntries = parseHostFile(mode, fallbackRaw, false);
  const { mergedRawText, writtenToHost, writtenPaths } = writeCacheFiles(mode, fallbackRaw);
  const { entries, privateCount } = mergeEntriesWithPrivate(mode, fallbackPublicEntries);
  const fallbackResult: HostDirectoryResult = {
    mode,
    fileName: meta.fileName,
    source: 'Built-in snapshot (upstream unreachable)',
    updatedAt: new Date().toISOString(),
    count: entries.length,
    privateCount,
    entries,
    rawText: mergedRawText,
    livePath: meta.livePath,
    writtenToHost,
    writtenPaths,
  };
  memoryCache.set(mode, fallbackResult);
  return fallbackResult;
}

// ---------------------------------------------------------------------------
// Automated 12-Hour Public Host Sync Scheduler & Sync Metadata
// ---------------------------------------------------------------------------

let syncStatusState: HostSyncStatus = {
  intervalHours: PUBLIC_HOST_SYNC_INTERVAL_HOURS,
  lastSyncAt: null,
  nextSyncAt: null,
  lastTrigger: null,
  results: [],
};

let schedulerTimer: NodeJS.Timeout | null = null;
let syncInFlight: Promise<HostSyncStatus> | null = null;

function loadSyncMetaFromDisk(): void {
  try {
    if (!fs.existsSync(SYNC_META_FILE)) return;
    const raw = JSON.parse(fs.readFileSync(SYNC_META_FILE, 'utf8')) as Partial<HostSyncStatus>;
    if (raw && typeof raw === 'object') {
      syncStatusState = {
        intervalHours: PUBLIC_HOST_SYNC_INTERVAL_HOURS,
        lastSyncAt: typeof raw.lastSyncAt === 'string' ? raw.lastSyncAt : null,
        nextSyncAt: typeof raw.nextSyncAt === 'string' ? raw.nextSyncAt : null,
        lastTrigger:
          raw.lastTrigger === 'scheduled' ||
          raw.lastTrigger === 'manual' ||
          raw.lastTrigger === 'startup'
            ? raw.lastTrigger
            : null,
        results: Array.isArray(raw.results) ? raw.results : [],
      };
    }
  } catch {
    // Non-fatal
  }
}

function persistSyncMetaToDisk(): void {
  try {
    fs.mkdirSync(CACHE_DIR, { recursive: true });
    fs.writeFileSync(SYNC_META_FILE, JSON.stringify(syncStatusState, null, 2) + '\n', 'utf8');
  } catch {
    // Non-fatal
  }
}

loadSyncMetaFromDisk();

export function getHostSyncStatus(): HostSyncStatus {
  return {
    ...syncStatusState,
    results: [...syncStatusState.results],
  };
}

export async function syncAllPublicHostFiles(
  trigger: 'scheduled' | 'manual' | 'startup' = 'manual'
): Promise<HostSyncStatus> {
  if (syncInFlight) return syncInFlight;

  syncInFlight = (async () => {
    const modes: HostDirectoryMode[] = ['DMR', 'YSF', 'P25', 'NXDN'];
    const results: HostSyncItemSummary[] = await Promise.all(
      modes.map(async (mode) => {
        const dir = await getHostDirectory(mode, true);
        return {
          mode: dir.mode,
          fileName: dir.fileName,
          source: dir.source,
          updatedAt: dir.updatedAt,
          count: dir.count,
          privateCount: dir.privateCount,
          livePath: dir.livePath,
          writtenToHost: dir.writtenToHost,
          writtenPaths: dir.writtenPaths,
        };
      })
    );

    const now = Date.now();
    syncStatusState = {
      intervalHours: PUBLIC_HOST_SYNC_INTERVAL_HOURS,
      lastSyncAt: new Date(now).toISOString(),
      nextSyncAt: new Date(now + PUBLIC_HOST_SYNC_INTERVAL_MS).toISOString(),
      lastTrigger: trigger,
      results,
    };
    persistSyncMetaToDisk();
    return getHostSyncStatus();
  })();

  try {
    return await syncInFlight;
  } finally {
    syncInFlight = null;
  }
}

export function startPublicHostSyncScheduler(
  onSyncComplete?: (status: HostSyncStatus) => void
): void {
  if (schedulerTimer) return;

  const scheduleNextTimestamp = () => {
    const now = Date.now();
    const lastMs = syncStatusState.lastSyncAt ? Date.parse(syncStatusState.lastSyncAt) : 0;
    const dueMs =
      Number.isFinite(lastMs) && lastMs > 0
        ? Math.max(now + 60_000, lastMs + PUBLIC_HOST_SYNC_INTERVAL_MS)
        : now + PUBLIC_HOST_SYNC_INTERVAL_MS;
    if (!syncStatusState.nextSyncAt || Date.parse(syncStatusState.nextSyncAt) <= now) {
      syncStatusState.nextSyncAt = new Date(dueMs).toISOString();
      persistSyncMetaToDisk();
    }
  };

  scheduleNextTimestamp();

  // If never synced or last sync was >= 12 hours ago, kick off a background sync 15s after server startup
  const lastMs = syncStatusState.lastSyncAt ? Date.parse(syncStatusState.lastSyncAt) : 0;
  const isStale = !Number.isFinite(lastMs) || lastMs <= 0 || Date.now() - lastMs >= PUBLIC_HOST_SYNC_INTERVAL_MS;
  if (isStale) {
    setTimeout(() => {
      void syncAllPublicHostFiles('startup')
        .then((status) => onSyncComplete?.(status))
        .catch(() => {
          // Non-fatal
        });
    }, 15_000).unref();
  }

  schedulerTimer = setInterval(() => {
    void syncAllPublicHostFiles('scheduled')
      .then((status) => onSyncComplete?.(status))
      .catch(() => {
        // Non-fatal
      });
  }, PUBLIC_HOST_SYNC_INTERVAL_MS);
  schedulerTimer.unref();
}
