import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export type HostDirectoryMode = 'DMR' | 'YSF' | 'P25' | 'NXDN';

export interface HostDirectoryEntry {
  id: string;
  name: string;
  description: string;
  address: string;
  port: number;
  password?: string;
  mode: HostDirectoryMode;
}

export interface HostDirectoryResult {
  mode: HostDirectoryMode;
  fileName: string;
  source: string;
  updatedAt: string;
  count: number;
  entries: HostDirectoryEntry[];
  rawText: string;
  livePath: string;
  writtenToHost: boolean;
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const CACHE_DIR = path.resolve(__dirname, '../../host-cache');

const HOST_SOURCES: Record<
  HostDirectoryMode,
  { fileName: string; urls: string[]; livePath: string; privatePaths?: string[] }
> = {
  DMR: {
    fileName: 'DMR_Hosts.txt',
    urls: [
      'https://www.pistar.uk/downloads/DMR_Hosts.txt',
      'https://raw.githubusercontent.com/DVSwitch/MMDVM_Bridge/master/DMR_Hosts.txt',
    ],
    livePath: '/var/lib/mmdvm/DMR_Hosts.txt',
  },
  YSF: {
    fileName: 'YSFHosts.txt',
    urls: [
      'https://www.pistar.uk/downloads/YSF_Hosts.txt',
      'https://register.ysfreflector.de/export_csv.php',
      'https://raw.githubusercontent.com/g4klx/YSFClients/master/YSFGateway/YSFHosts.txt',
    ],
    livePath: '/var/lib/mmdvm/YSFHosts.txt',
    privatePaths: [
      '/var/lib/mmdvm/private_YSFHost.txt',
      '/var/lib/mmdvm/private_YSFHosts.txt',
    ],
  },
  P25: {
    fileName: 'P25Hosts.txt',
    urls: [
      'https://www.pistar.uk/downloads/P25_Hosts.txt',
      'https://raw.githubusercontent.com/g4klx/P25Clients/master/P25Gateway/P25Hosts.txt',
    ],
    livePath: '/var/lib/mmdvm/P25Hosts.txt',
    privatePaths: ['/var/lib/mmdvm/private_P25Hosts.txt'],
  },
  NXDN: {
    fileName: 'NXDNHosts.txt',
    urls: [
      'https://www.pistar.uk/downloads/NXDN_Hosts.txt',
      'https://raw.githubusercontent.com/g4klx/NXDNClients/master/NXDNGateway/NXDNHosts.txt',
    ],
    livePath: '/var/lib/mmdvm/NXDNHosts.txt',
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
      if (!id || !address || !Number.isInteger(port) || port <= 0) continue;
      const baseDesc = description || name || `YSF Reflector ${id}`;
      entries.push({
        id,
        name: name || `YSF ${id}`,
        description: isPrivate ? `${baseDesc} (Private)` : baseDesc,
        address,
        port,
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
        description: `${address}:${port} (Private)`,
        address,
        port,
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
      name: isPrivate
        ? commentLabel || `Private ${mode} ${id}`
        : `${mode} TG ${id}`,
      description: isPrivate ? `${address}:${port} (Private)` : `${address}:${port}`,
      address,
      port,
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

export function readPrivateHostEntries(mode: HostDirectoryMode): HostDirectoryEntry[] {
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

function mergeWithPrivateEntries(result: HostDirectoryResult): HostDirectoryResult {
  const privateEntries = readPrivateHostEntries(result.mode);
  if (privateEntries.length === 0) return result;
  const privateIds = new Set(privateEntries.map((e) => e.id));
  const merged = [
    ...privateEntries,
    ...result.entries.filter((e) => !privateIds.has(e.id)),
  ];
  return {
    ...result,
    count: merged.length,
    entries: merged,
  };
}

const memoryCache = new Map<HostDirectoryMode, HostDirectoryResult>();

function writeCacheFiles(mode: HostDirectoryMode, rawText: string): boolean {
  const meta = HOST_SOURCES[mode];
  try {
    fs.mkdirSync(CACHE_DIR, { recursive: true });
    fs.writeFileSync(path.join(CACHE_DIR, meta.fileName), rawText, 'utf8');
  } catch {
    // Non-fatal in read-only directories
  }

  // Also sync directly to /var/lib/mmdvm/ (and /var/lib/dvswitch/ if present) on live Debian hosts
  let writtenToHost = false;
  try {
    const dir = path.dirname(meta.livePath);
    const shouldWriteLive =
      process.env.DVSWITCH_LIVE_MODE === 'true' ||
      fs.existsSync('/opt/MMDVM_Bridge') ||
      fs.existsSync(dir);
    if (shouldWriteLive) {
      if (!fs.existsSync(dir) && process.env.DVSWITCH_LIVE_MODE === 'true') {
        fs.mkdirSync(dir, { recursive: true });
      }
      if (fs.existsSync(dir)) {
        fs.writeFileSync(meta.livePath, rawText, 'utf8');
        writtenToHost = true;
      }
    }
  } catch {
    // Ignore if non-root or read-only
  }
  return writtenToHost;
}

function readDiskCache(mode: HostDirectoryMode): { rawText: string; mtime: string } | null {
  const meta = HOST_SOURCES[mode];
  const filePath = path.join(CACHE_DIR, meta.fileName);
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
  return null;
}

export async function getHostDirectory(
  mode: HostDirectoryMode,
  forceRefresh = false
): Promise<HostDirectoryResult> {
  const meta = HOST_SOURCES[mode];

  if (!forceRefresh) {
    const cached = memoryCache.get(mode);
    if (cached) return mergeWithPrivateEntries(cached);

    const onDisk = readDiskCache(mode);
    if (onDisk) {
      const entries = parseHostFile(mode, onDisk.rawText);
      if (entries.length > 0) {
        const result: HostDirectoryResult = {
          mode,
          fileName: meta.fileName,
          source: `Cached ${meta.fileName}`,
          updatedAt: onDisk.mtime,
          count: entries.length,
          entries,
          rawText: onDisk.rawText,
          livePath: meta.livePath,
          writtenToHost: fs.existsSync(meta.livePath),
        };
        memoryCache.set(mode, result);
        return mergeWithPrivateEntries(result);
      }
    }
  }

  // Attempt live download from official upstream host file mirrors
  for (const url of meta.urls) {
    try {
      const response = await fetch(url, {
        headers: { 'User-Agent': 'DVSwitch-Debian13-Console/1.0' },
        signal: AbortSignal.timeout(8000),
      });
      if (!response.ok) continue;
      const rawText = await response.text();
      const entries = parseHostFile(mode, rawText);
      if (entries.length > 0) {
        const writtenToHost = writeCacheFiles(mode, rawText);
        const result: HostDirectoryResult = {
          mode,
          fileName: meta.fileName,
          source: new URL(url).hostname,
          updatedAt: new Date().toISOString(),
          count: entries.length,
          entries,
          rawText,
          livePath: meta.livePath,
          writtenToHost,
        };
        memoryCache.set(mode, result);
        return mergeWithPrivateEntries(result);
      }
    } catch {
      // Try next mirror
    }
  }

  // Resilient fallback if offline or upstream mirrors are unreachable
  const fallbackRaw = FALLBACK_RAW[mode];
  const fallbackEntries = parseHostFile(mode, fallbackRaw);
  const writtenToHost = writeCacheFiles(mode, fallbackRaw);
  const fallbackResult: HostDirectoryResult = {
    mode,
    fileName: meta.fileName,
    source: 'Built-in snapshot (upstream unreachable)',
    updatedAt: new Date().toISOString(),
    count: fallbackEntries.length,
    entries: fallbackEntries,
    rawText: fallbackRaw,
    livePath: meta.livePath,
    writtenToHost,
  };
  memoryCache.set(mode, fallbackResult);
  return mergeWithPrivateEntries(fallbackResult);
}
