import fs from 'fs';
import path from 'path';
import type { BridgeConfig, DigitalMode, HeardEntry, StationIdentity } from '../types/dvswitch';
import { getBridgeInstanceLogDir, getBridgeInstanceSlug } from './generators';

export interface LiveLogActiveStream {
  bridgeId: string;
  mode: DigitalMode;
  direction: 'rx' | 'tx';
  callsign: string;
  dmrId: string;
  operator: string;
  talkgroup: string;
  slot: 1 | 2;
  startedAtMs: number;
}

export interface MmdvmLogParseResult {
  logDir: string;
  filesScanned: string[];
  heard: HeardEntry[];
  activeStreams: Map<string, LiveLogActiveStream>;
}

interface ActiveSession {
  mode: DigitalMode;
  slot: 1 | 2;
  direction: 'rx' | 'tx';
  rawSource: string;
  rawTarget: string;
  startedAtMs: number;
}

interface ParsedFileCache {
  mtimeMs: number;
  size: number;
  rawText: string;
}

interface RadioIdRecord {
  id: string;
  callsign: string;
  operator: string;
}

interface RadioIdDirectoryCache {
  filePath: string;
  mtimeMs: number;
  byId: Map<string, RadioIdRecord>;
  byCallsign: Map<string, RadioIdRecord>;
}

const MAX_TAIL_BYTES = 256 * 1024;
const ACTIVE_SESSION_MAX_AGE_MS = 180_000;
const MAX_FILES_PER_GROUP = 4;

const fileReadCache = new Map<string, ParsedFileCache>();
let dmrIdDirCache: RadioIdDirectoryCache | null = null;
let lastDmrIdCheckMs = 0;
let nxdnIdDirCache: RadioIdDirectoryCache | null = null;
let lastNxdnIdCheckMs = 0;

const DMR_ID_PATHS = [
  '/var/lib/mmdvm/DMRIds.dat',
  '/var/lib/dvswitch/DMRIds.dat',
  '/opt/MMDVM_Bridge/DMRIds.dat',
];

const NXDN_ID_PATHS = [
  '/var/lib/mmdvm/NXDN.csv',
  '/var/lib/mmdvm/NXDNIds.dat',
  '/var/lib/dvswitch/NXDN.csv',
  '/var/lib/dvswitch/NXDNIds.dat',
  '/opt/MMDVM_Bridge/NXDN.csv',
];

function parseRadioIdFile(candidate: string, mtimeMs: number): RadioIdDirectoryCache {
  const content = fs.readFileSync(candidate, 'utf8');
  const byId = new Map<string, RadioIdRecord>();
  const byCallsign = new Map<string, RadioIdRecord>();

  for (const line of content.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    // Format: <ID><tab|comma|space><CALLSIGN>[<tab|comma|space><NAME>]
    const parts = trimmed.split(/[\t,;]+|\s{2,}/);
    let id = '';
    let callsign = '';
    let operator = '';
    if (parts.length >= 2) {
      id = parts[0].trim();
      callsign = parts[1].trim().toUpperCase();
      operator = parts.slice(2).join(' ').trim();
    } else {
      const ws = trimmed.split(/\s+/);
      if (ws.length < 2) continue;
      id = ws[0].trim();
      callsign = ws[1].trim().toUpperCase();
      operator = ws.slice(2).join(' ').trim();
    }
    if (!id || !callsign || !/^\d+$/.test(id)) continue;
    const rec: RadioIdRecord = { id, callsign, operator };
    byId.set(id, rec);
    if (!byCallsign.has(callsign)) {
      byCallsign.set(callsign, rec);
    }
  }

  return {
    filePath: candidate,
    mtimeMs,
    byId,
    byCallsign,
  };
}

function loadDmrIdsDirectory(): RadioIdDirectoryCache | null {
  const now = Date.now();
  // Re-check file stat at most once every 60 seconds
  if (dmrIdDirCache && now - lastDmrIdCheckMs < 60_000) {
    return dmrIdDirCache;
  }
  lastDmrIdCheckMs = now;

  for (const candidate of DMR_ID_PATHS) {
    try {
      const stat = fs.statSync(candidate);
      if (!stat.isFile()) continue;
      if (
        dmrIdDirCache &&
        dmrIdDirCache.filePath === candidate &&
        dmrIdDirCache.mtimeMs === stat.mtimeMs
      ) {
        return dmrIdDirCache;
      }

      dmrIdDirCache = parseRadioIdFile(candidate, stat.mtimeMs);
      return dmrIdDirCache;
    } catch {
      // Ignore missing or unreadable DMRIds.dat candidate
    }
  }
  return dmrIdDirCache;
}

function loadNxdnIdsDirectory(): RadioIdDirectoryCache | null {
  const now = Date.now();
  if (nxdnIdDirCache && now - lastNxdnIdCheckMs < 60_000) {
    return nxdnIdDirCache;
  }
  lastNxdnIdCheckMs = now;

  for (const candidate of NXDN_ID_PATHS) {
    try {
      const stat = fs.statSync(candidate);
      if (!stat.isFile()) continue;
      if (
        nxdnIdDirCache &&
        nxdnIdDirCache.filePath === candidate &&
        nxdnIdDirCache.mtimeMs === stat.mtimeMs
      ) {
        return nxdnIdDirCache;
      }

      nxdnIdDirCache = parseRadioIdFile(candidate, stat.mtimeMs);
      return nxdnIdDirCache;
    } catch {
      // Ignore missing or unreadable NXDN lookup candidate
    }
  }
  return nxdnIdDirCache;
}

function readTailText(filePath: string): string {
  const stat = fs.statSync(filePath);
  const cached = fileReadCache.get(filePath);
  if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) {
    return cached.rawText;
  }

  let rawText = '';
  if (stat.size <= MAX_TAIL_BYTES) {
    rawText = fs.readFileSync(filePath, 'utf8');
  } else {
    const startOffset = stat.size - MAX_TAIL_BYTES;
    const buffer = Buffer.alloc(MAX_TAIL_BYTES);
    const fd = fs.openSync(filePath, 'r');
    try {
      const bytesRead = fs.readSync(fd, buffer, 0, MAX_TAIL_BYTES, startOffset);
      rawText = buffer.subarray(0, bytesRead).toString('utf8');
      const firstNewline = rawText.indexOf('\n');
      if (firstNewline !== -1) {
        rawText = rawText.slice(firstNewline + 1);
      }
    } finally {
      fs.closeSync(fd);
    }
  }

  fileReadCache.set(filePath, {
    mtimeMs: stat.mtimeMs,
    size: stat.size,
    rawText,
  });

  // Prevent unbounded cache growth over weeks of rotated logs
  if (fileReadCache.size > 64) {
    const oldestKey = fileReadCache.keys().next().value;
    if (oldestKey) fileReadCache.delete(oldestKey);
  }

  return rawText;
}

function parseMmdvmTimestampMs(datePart: string, timePart: string, msPart?: string): number {
  const ms = (msPart ?? '000').padEnd(3, '0').slice(0, 3);
  const parsed = Date.parse(`${datePart}T${timePart}.${ms}Z`);
  return Number.isFinite(parsed) ? parsed : Date.now();
}

function normalizeSource(raw: string): string {
  return raw
    .trim()
    .replace(/\s+\/\s*/g, '/')
    .replace(/\s+/g, ' ');
}

function extractBaseCallsign(source: string): string {
  return source
    .trim()
    .toUpperCase()
    .split(/[\/\-\s]/)[0]
    .replace(/[^A-Z0-9]/g, '');
}

function resolveStationDetails(
  rawSource: string,
  station: StationIdentity,
  dir: RadioIdDirectoryCache | null,
  options?: {
    mode?: DigitalMode;
    bridge?: BridgeConfig;
    nxdnDir?: RadioIdDirectoryCache | null;
  }
): { callsign: string; dmrId: string; operator: string } {
  const cleaned = normalizeSource(rawSource);
  const isNumericId = /^\d{1,10}$/.test(cleaned);
  const mode = options?.mode;
  const bridge = options?.bridge;
  const nxdnDir = options?.nxdnDir ?? null;
  const localCallsign = (bridge?.callsignOverride?.trim() || station.callsign || '').trim().toUpperCase();
  const localDmrId = (
    bridge?.dmrIdOverride?.replace(/\D/g, '') ||
    station.dmrId?.replace(/\D/g, '') ||
    ''
  ).slice(0, 7);
  const localNxdnId = (station.nxdnId ?? '').replace(/\D/g, '').slice(0, 5);
  const preferredLocalId = mode === 'NXDN' ? localNxdnId || localDmrId : localDmrId;

  if (isNumericId) {
    // P25Gateway uses hardcoded Source ID 10999 for local voice announcements ("Linked to ...", etc.)
    if (mode === 'P25' && cleaned === '10999') {
      return {
        callsign: 'P25 Voice',
        dmrId: '10999',
        operator: 'P25Gateway Announcement',
      };
    }
    if (mode === 'NXDN' && localNxdnId && cleaned === localNxdnId) {
      return {
        callsign: localCallsign || cleaned,
        dmrId: localNxdnId,
        operator: 'Local Station',
      };
    }
    if (localDmrId && (cleaned === localDmrId || cleaned.startsWith(localDmrId))) {
      return {
        callsign: localCallsign || cleaned,
        dmrId: preferredLocalId || cleaned,
        operator: 'Local Station',
      };
    }
    const found =
      mode === 'NXDN'
        ? nxdnDir?.byId.get(cleaned) ?? dir?.byId.get(cleaned)
        : dir?.byId.get(cleaned);
    if (found) {
      return {
        callsign: found.callsign,
        dmrId: found.id,
        operator: found.operator,
      };
    }
    return { callsign: cleaned, dmrId: cleaned, operator: '' };
  }

  const baseCall = extractBaseCallsign(cleaned);
  const displayCall = cleaned.toUpperCase();

  if (localCallsign && baseCall === extractBaseCallsign(localCallsign)) {
    return {
      callsign: displayCall,
      dmrId: preferredLocalId || '—',
      operator: 'Local Station',
    };
  }

  const found =
    mode === 'NXDN'
      ? nxdnDir?.byCallsign.get(baseCall) ??
        nxdnDir?.byCallsign.get(displayCall) ??
        dir?.byCallsign.get(baseCall) ??
        dir?.byCallsign.get(displayCall)
      : dir?.byCallsign.get(baseCall) ?? dir?.byCallsign.get(displayCall);
  if (found) {
    return {
      callsign: displayCall,
      dmrId: found.id,
      operator: found.operator,
    };
  }

  return {
    callsign: displayCall || 'UNKNOWN',
    dmrId: '—',
    operator: '',
  };
}

function formatTargetLabel(
  mode: DigitalMode,
  rawTarget: string,
  bridge?: BridgeConfig
): string {
  const cleaned = rawTarget.trim().replace(/\s+/g, ' ');
  if (mode === 'YSF') {
    if (!cleaned || cleaned.toUpperCase() === 'ALL') {
      return bridge?.talkgroupLabel || bridge?.talkgroup || 'YSF ALL';
    }
    return cleaned;
  }
  if ((mode === 'DMR' || mode === 'STFU' || mode === 'P25' || mode === 'NXDN') && /^\d+$/.test(cleaned)) {
    return `TG ${cleaned}`;
  }
  if (!cleaned) {
    return bridge?.talkgroupLabel || bridge?.talkgroup || mode;
  }
  return cleaned;
}

function resolveBridgeForEvent(
  slugFromFile: string | null,
  mode: DigitalMode,
  bridges: BridgeConfig[]
): BridgeConfig | undefined {
  if (slugFromFile) {
    const targetSlug = slugFromFile.toLowerCase();
    const bySlug = bridges.find(
      (b) => getBridgeInstanceSlug(b).toLowerCase() === targetSlug
    );
    if (bySlug) return bySlug;
  }
  return (
    bridges.find((b) => b.enabled && b.mode === mode) ??
    bridges.find((b) => b.mode === mode) ??
    bridges[0]
  );
}

// Match lines like: M: 2026-11-29 19:42:15.123 <message> (also tolerates journalctl/syslog prefix)
const LOG_LINE_RE =
  /(?:^|\s)[MIWED]:\s+(\d{4}-\d{2}-\d{2})\s+(\d{2}:\d{2}:\d{2})(?:\.(\d{1,3}))?\s+(.*)$/;

// DMR patterns (MMDVMHost / MMDVM_Bridge RX + local TX + Analog_Bridge Begin TX / End TX)
const DMR_START_RE =
  /^DMR(?:\s+Slot\s+([12]))?,\s*received (network|RF) (?:voice header|late entry) from (.+?)\s+to\s+(TG\s+\d+|[^\s,.]+)/i;
const DMR_END_RE =
  /^DMR(?:\s+Slot\s+([12]))?,\s*(?:received (network|RF) end of voice transmission|(network) watchdog has expired|(RF) voice transmission lost)(?: from (.+?)\s+to\s+(TG\s+\d+|[^\s,.]+))?,\s*([\d.]+)\s*seconds?(?:,\s*([\d.]+)%\s*packet loss)?(?:,\s*BER:\s*([\d.]+)%)?/i;
const DMR_LOCAL_TX_BEGIN_RE =
  /^(?:DMR,\s*)?Begin\s+TX:\s*(.+)$/i;
const DMR_LOCAL_TX_END_RE =
  /^(?:(?:DMR,\s*)?TX\s+state\s*=\s*OFF(?:,\s*DMR\s+frame\s+count\s+was\s+(\d+)\s+frames)?|End\s+TX\b.*)/i;

function parseBeginTxFields(detail: string): {
  src: string;
  dst: string;
  slot: 1 | 2;
  metadata: string;
} {
  const srcMatch = /\bsrc\s*=\s*([^\s,;]+)/i.exec(detail);
  const dstMatch = /\bdst\s*=\s*([^\s,;]+)/i.exec(detail);
  const slotMatch = /\bslot\s*=\s*([12])\b/i.exec(detail);
  const metaMatch = /\b(?:metadata|call)\s*=\s*([^\s,;]+)/i.exec(detail);
  return {
    src: srcMatch ? srcMatch[1].trim() : '',
    dst: dstMatch ? dstMatch[1].replace(/[^\dA-Za-z_-]/g, '').trim() : '',
    slot: slotMatch?.[1] === '1' ? 1 : 2,
    metadata: metaMatch ? metaMatch[1].trim() : '',
  };
}

// YSF patterns
const YSF_START_RE =
  /^YSF, received (network|RF) (?:data|header|late entry) from (.+?)\s+to\s+(.+?)(?:\s+at\s+(.+))?$/i;
const YSF_END_RE =
  /^YSF, (?:received (network|RF) end of transmission|(network) watchdog has expired|(RF) transmission lost)(?: from (.+?)\s+to\s+(.+?))?,\s*([\d.]+)\s*seconds?(?:,\s*([\d.]+)%\s*packet loss)?(?:,\s*BER:\s*([\d.]+)%)?/i;

// P25 patterns
const P25_START_RE =
  /^P25, received (network|RF) (?:transmission|voice header|late entry) from ([^\s,]+) to (TG\s+\d+|[^\s,]+)/i;
const P25_END_RE =
  /^P25, (?:received )?(?:(network|RF) end of transmission|(network) watchdog has expired|(RF) transmission lost)(?: from ([^\s,]+) to (TG\s+\d+|[^\s,]+))?,\s*([\d.]+)\s*seconds?(?:,\s*([\d.]+)%\s*packet loss)?(?:,\s*BER:\s*([\d.]+)%)?/i;

// D-Star patterns
const DSTAR_START_RE =
  /^D-Star, received (network|RF) (?:header|late entry) from (.+?)\s+to\s+([^\s,]+)(?:\s+via\s+(.+))?$/i;
const DSTAR_END_RE =
  /^D-Star, (?:received )?(?:(network|RF) end of transmission|(network) watchdog has expired|(RF) transmission lost)(?: from (.+?)\s+to\s+([^\s,]+))?,\s*([\d.]+)\s*seconds?(?:,\s*([\d.]+)%\s*packet loss)?(?:,\s*BER:\s*([\d.]+)%)?/i;

// NXDN patterns
const NXDN_START_RE =
  /^NXDN, received (network|RF) (?:transmission|voice header|late entry) from ([^\s,]+) to (TG\s+\d+|[^\s,]+)/i;
const NXDN_END_RE =
  /^NXDN, (?:received )?(?:(network|RF) end of transmission|(network) watchdog has expired|(RF) transmission lost)(?: from ([^\s,]+) to (TG\s+\d+|[^\s,]+))?,\s*([\d.]+)\s*seconds?(?:,\s*([\d.]+)%\s*packet loss)?(?:,\s*BER:\s*([\d.]+)%)?/i;

// File name patterns in /var/log/mmdvm/, /var/log/dvswitch/, and /opt/dvswitch/instances/<slug>/logs/
const DEFAULT_LOG_FILE_RE = /^MMDVM_Bridge(?:-(\d{4}-\d{2}-\d{2}))?\.log$/i;
const INSTANCE_LOG_FILE_RE = /^MMDVM_Bridge[_-](.+?)(?:-(\d{4}-\d{2}-\d{2}))?\.log$/i;

function discoverInstanceLogDirs(): string[] {
  const discovered: string[] = [];
  const instancesRoot = '/opt/dvswitch/instances';
  try {
    if (!fs.existsSync(instancesRoot)) return discovered;
    for (const entry of fs.readdirSync(instancesRoot, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const logSubDir = path.join(instancesRoot, entry.name, 'logs');
      try {
        if (fs.existsSync(logSubDir)) {
          discovered.push(logSubDir);
        }
      } catch {
        // Ignore unreadable subdirectory
      }
    }
  } catch {
    // Non-fatal if /opt/dvswitch/instances does not exist
  }
  return discovered;
}

export function parseMmdvmLogDirectory(
  logDir: string,
  bridges: BridgeConfig[],
  station: StationIdentity,
  options?: { standaloneOnly?: boolean }
): MmdvmLogParseResult {
  const standaloneOnly = Boolean(options?.standaloneOnly);
  const result: MmdvmLogParseResult = {
    logDir,
    filesScanned: [],
    heard: [],
    activeStreams: new Map(),
  };

  // When standaloneOnly is true, scan ONLY Web pyUC's isolated @webpyuc log directory (plus legacy fallbacks)
  // so busy cross-mode @<slug> bridges never evict or pollute Web pyUC Last Heard entries.
  const dirsToScan = standaloneOnly
    ? Array.from(
        new Set([
          '/opt/dvswitch/instances/webpyuc/logs',
          logDir,
          '/var/log/mmdvm',
          '/var/log/dvswitch',
          '/opt/MMDVM_Bridge',
        ])
      )
    : Array.from(
        new Set([
          logDir,
          '/var/log/mmdvm',
          '/var/log/dvswitch',
          '/opt/MMDVM_Bridge',
          ...bridges.map((b) => getBridgeInstanceLogDir(b)),
          ...discoverInstanceLogDirs(),
        ])
      );

  // Group daily logs by instance slug (or __default__ for MMDVM_Bridge-YYYY-MM-DD.log)
  const grouped = new Map<
    string,
    { slug: string | null; fullPath: string; dateStr: string; mtimeMs: number }[]
  >();
  const seenPaths = new Set<string>();

  for (const dir of dirsToScan) {
    let entries: string[];
    try {
      entries = fs.readdirSync(dir);
    } catch {
      continue;
    }

    // Extract folder slug if this directory is /opt/dvswitch/instances/<slug>/logs
    const folderSlugMatch = dir.replace(/\\/g, '/').match(/\/instances\/([^/]+)\/logs\/?$/i);
    const folderSlug = folderSlugMatch ? folderSlugMatch[1] : null;

    for (const fileName of entries) {
      if (!/\.log$/i.test(fileName)) continue;
      let slug: string | null = null;
      let dateStr: string | null = null;

      const defaultMatch = DEFAULT_LOG_FILE_RE.exec(fileName);
      if (defaultMatch) {
        slug = folderSlug;
        dateStr = defaultMatch[1] ?? '9999-99-99';
      } else {
        const instMatch = INSTANCE_LOG_FILE_RE.exec(fileName);
        if (instMatch) {
          slug = instMatch[1] || folderSlug;
          dateStr = instMatch[2] ?? '9999-99-99';
        }
      }

      if (!dateStr) continue;
      const isWebPyucSlug = Boolean(slug && slug.toLowerCase() === 'webpyuc');
      if (standaloneOnly && slug && !isWebPyucSlug) continue;
      const fullPath = path.join(dir, fileName);
      if (seenPaths.has(fullPath)) continue;
      seenPaths.add(fullPath);

      let mtimeMs = 0;
      try {
        mtimeMs = fs.statSync(fullPath).mtimeMs;
      } catch {
        continue;
      }

      const key = slug ? slug.toLowerCase() : '__default__';
      const list = grouped.get(key) ?? [];
      list.push({ slug, fullPath, dateStr, mtimeMs });
      grouped.set(key, list);
    }
  }

  if (grouped.size === 0) {
    return result;
  }

  const dmrDir = loadDmrIdsDirectory();
  const nxdnDir = loadNxdnIdsDirectory();
  const allHeard: HeardEntry[] = [];
  const seenIds = new Set<string>();
  const nowMs = Date.now();

  for (const [groupKey, files] of grouped.entries()) {
    // Keep the most recently updated N log files (by real mtimeMs, then dateStr), then scan oldest -> newest
    const recentFiles = files
      .sort((a, b) => (b.mtimeMs - a.mtimeMs) || b.dateStr.localeCompare(a.dateStr))
      .slice(0, MAX_FILES_PER_GROUP)
      .reverse();

    const activeSessions = new Map<string, ActiveSession>();
    const groupSlug = recentFiles[0]?.slug ?? null;

    const recordCompletedQso = (
      tsMs: number,
      mode: DigitalMode,
      slot: 1 | 2,
      explicitSource: string | undefined,
      explicitTarget: string | undefined,
      durationSec: number,
      lossPct: number,
      berPct: number
    ) => {
      const sessionKey = `${mode}:${slot}`;
      const prev = activeSessions.get(sessionKey);
      activeSessions.delete(sessionKey);

      const rawSource = explicitSource?.trim() || prev?.rawSource || '';
      if (!rawSource) return;

      const isStandaloneWebPyucLog =
        (groupKey === '__default__' && !groupSlug) ||
        groupKey === 'webpyuc' ||
        groupSlug?.toLowerCase() === 'webpyuc';
      const bridge = isStandaloneWebPyucLog
        ? undefined
        : resolveBridgeForEvent(groupSlug, mode, bridges);
      const explicitTargetClean = explicitTarget?.trim() ?? '';
      const rawTarget =
        mode === 'YSF' &&
        (!explicitTargetClean || explicitTargetClean.toUpperCase() === 'ALL') &&
        prev?.rawTarget
          ? prev.rawTarget
          : explicitTargetClean || prev?.rawTarget || '';
      const talkgroup = formatTargetLabel(mode, rawTarget, bridge);
      const resolved = resolveStationDetails(rawSource, station, dmrDir, {
        mode,
        bridge,
        nxdnDir,
      });

      const bridgeId = isStandaloneWebPyucLog
        ? 'web-pyuc'
        : bridge?.id ?? `mmdvm-${groupKey}`;
      const bridgeName = isStandaloneWebPyucLog
        ? `Web pyUC (${mode})`
        : bridge?.name ?? (groupSlug ? `Analog_Bridge-${groupSlug}` : `MMDVM_Bridge (${mode})`);
      const id = `mmdvm-${groupKey}-${tsMs}-${mode}-${resolved.callsign}-${talkgroup}`;
      if (seenIds.has(id)) return;
      seenIds.add(id);

      allHeard.push({
        id,
        timestamp: new Date(tsMs).toISOString(),
        bridgeId,
        bridgeName,
        mode,
        callsign: resolved.callsign,
        dmrId: resolved.dmrId,
        operator: resolved.operator,
        talkgroup,
        durationSec: Number.isFinite(durationSec) ? Number(durationSec.toFixed(1)) : 0,
        lossPct: Number.isFinite(lossPct) ? Number(lossPct.toFixed(1)) : 0,
        berPct: Number.isFinite(berPct) ? Number(berPct.toFixed(1)) : 0,
      });
    };

    for (const fileInfo of recentFiles) {
      const fullPath = fileInfo.fullPath;
      let rawText: string;
      try {
        rawText = readTailText(fullPath);
      } catch {
        continue;
      }
      result.filesScanned.push(fullPath);

      const lines = rawText.split(/\r?\n/);
      for (const line of lines) {
        if (!line) continue;
        const headerMatch = LOG_LINE_RE.exec(line);
        if (!headerMatch) continue;
        const tsMs = parseMmdvmTimestampMs(headerMatch[1], headerMatch[2], headerMatch[3]);
        const msg = headerMatch[4];

        // 1. DMR (network/RF RX + MMDVM_Bridge local TX)
        let m = DMR_START_RE.exec(msg);
        if (m) {
          const slot = m[1] === '1' ? 1 : 2;
          activeSessions.set(`DMR:${slot}`, {
            mode: 'DMR',
            slot,
            direction: m[2].toLowerCase() === 'rf' ? 'tx' : 'rx',
            rawSource: m[3],
            rawTarget: m[4],
            startedAtMs: tsMs,
          });
          continue;
        }
        m = DMR_END_RE.exec(msg);
        if (m) {
          const slot = m[1] === '1' ? 1 : 2;
          recordCompletedQso(
            tsMs,
            'DMR',
            slot,
            m[5],
            m[6],
            parseFloat(m[7] ?? '0'),
            parseFloat(m[8] ?? '0'),
            parseFloat(m[9] ?? '0')
          );
          continue;
        }
        m = DMR_LOCAL_TX_BEGIN_RE.exec(msg);
        if (m) {
          const fields = parseBeginTxFields(m[1]);
          const rawSrc = fields.metadata || fields.src;
          if (rawSrc) {
            activeSessions.set(`DMR_TX:${fields.slot}`, {
              mode: 'DMR',
              slot: fields.slot,
              direction: 'tx',
              rawSource: rawSrc,
              rawTarget: fields.dst,
              startedAtMs: tsMs,
            });
          }
          continue;
        }
        m = DMR_LOCAL_TX_END_RE.exec(msg);
        if (m) {
          const txSession = activeSessions.get('DMR_TX:2') ?? activeSessions.get('DMR_TX:1');
          if (txSession) {
            activeSessions.delete(`DMR_TX:${txSession.slot}`);
            const frames = m[1] ? Number.parseInt(m[1], 10) : 0;
            const elapsedSec =
              tsMs >= txSession.startedAtMs && tsMs - txSession.startedAtMs < 600_000
                ? (tsMs - txSession.startedAtMs) / 1000
                : 0;
            const durationSec = elapsedSec > 0 ? elapsedSec : frames > 0 ? frames * 0.06 : 0;
            recordCompletedQso(
              tsMs,
              'DMR',
              txSession.slot,
              txSession.rawSource,
              txSession.rawTarget,
              durationSec,
              0,
              0
            );
          }
          continue;
        }

        // 2. YSF
        m = YSF_START_RE.exec(msg);
        if (m) {
          const dest = m[3].trim();
          const atField = m[4]?.trim();
          const chosenTarget =
            dest.toUpperCase() === 'ALL' && atField && atField.toUpperCase() !== m[2].trim().toUpperCase()
              ? atField
              : dest;
          activeSessions.set('YSF:1', {
            mode: 'YSF',
            slot: 1,
            direction: m[1].toLowerCase() === 'rf' ? 'tx' : 'rx',
            rawSource: m[2],
            rawTarget: chosenTarget,
            startedAtMs: tsMs,
          });
          continue;
        }
        m = YSF_END_RE.exec(msg);
        if (m) {
          recordCompletedQso(
            tsMs,
            'YSF',
            1,
            m[4],
            m[5],
            parseFloat(m[6] ?? '0'),
            parseFloat(m[7] ?? '0'),
            parseFloat(m[8] ?? '0')
          );
          continue;
        }

        // 3. P25
        m = P25_START_RE.exec(msg);
        if (m) {
          activeSessions.set('P25:1', {
            mode: 'P25',
            slot: 1,
            direction: m[1].toLowerCase() === 'rf' ? 'tx' : 'rx',
            rawSource: m[2],
            rawTarget: m[3],
            startedAtMs: tsMs,
          });
          continue;
        }
        m = P25_END_RE.exec(msg);
        if (m) {
          recordCompletedQso(
            tsMs,
            'P25',
            1,
            m[4],
            m[5],
            parseFloat(m[6] ?? '0'),
            parseFloat(m[7] ?? '0'),
            parseFloat(m[8] ?? '0')
          );
          continue;
        }

        // 4. D-Star
        m = DSTAR_START_RE.exec(msg);
        if (m) {
          activeSessions.set('DSTAR:1', {
            mode: 'DSTAR',
            slot: 1,
            direction: m[1].toLowerCase() === 'rf' ? 'tx' : 'rx',
            rawSource: m[2],
            rawTarget: m[4]?.trim() || m[3].trim(),
            startedAtMs: tsMs,
          });
          continue;
        }
        m = DSTAR_END_RE.exec(msg);
        if (m) {
          recordCompletedQso(
            tsMs,
            'DSTAR',
            1,
            m[4],
            m[5],
            parseFloat(m[6] ?? '0'),
            parseFloat(m[7] ?? '0'),
            parseFloat(m[8] ?? '0')
          );
          continue;
        }

        // 5. NXDN
        m = NXDN_START_RE.exec(msg);
        if (m) {
          activeSessions.set('NXDN:1', {
            mode: 'NXDN',
            slot: 1,
            direction: m[1].toLowerCase() === 'rf' ? 'tx' : 'rx',
            rawSource: m[2],
            rawTarget: m[3],
            startedAtMs: tsMs,
          });
          continue;
        }
        m = NXDN_END_RE.exec(msg);
        if (m) {
          recordCompletedQso(
            tsMs,
            'NXDN',
            1,
            m[4],
            m[5],
            parseFloat(m[6] ?? '0'),
            parseFloat(m[7] ?? '0'),
            parseFloat(m[8] ?? '0')
          );
          continue;
        }
      }
    }

    // Any still-open session within the last 180s represents an active live QSO
    // (Also tolerate hosts where MMDVM_Bridge logs local time instead of UTC)
    for (const session of activeSessions.values()) {
      const ageMs = nowMs - session.startedAtMs;
      if (ageMs > ACTIVE_SESSION_MAX_AGE_MS || ageMs < -60_000) {
        continue;
      }
      const isStandaloneWebPyucLog =
        (groupKey === '__default__' && !groupSlug) ||
        groupKey === 'webpyuc' ||
        groupSlug?.toLowerCase() === 'webpyuc';
      const bridge = isStandaloneWebPyucLog
        ? undefined
        : resolveBridgeForEvent(groupSlug, session.mode, bridges);
      if (!isStandaloneWebPyucLog && (!bridge || !bridge.enabled)) continue;
      const targetBridgeId = isStandaloneWebPyucLog ? 'web-pyuc' : bridge!.id;
      const resolved = resolveStationDetails(session.rawSource, station, dmrDir, {
        mode: session.mode,
        bridge,
        nxdnDir,
      });
      const existing = result.activeStreams.get(targetBridgeId);
      if (!existing || session.startedAtMs > existing.startedAtMs) {
        result.activeStreams.set(targetBridgeId, {
          bridgeId: targetBridgeId,
          mode: session.mode,
          direction: session.direction,
          callsign: resolved.callsign,
          dmrId: resolved.dmrId,
          operator: resolved.operator,
          talkgroup: formatTargetLabel(session.mode, session.rawTarget, bridge),
          slot: session.slot,
          startedAtMs: session.startedAtMs,
        });
      }
    }
  }

  allHeard.sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp));
  result.heard = allHeard.slice(0, 100);

  return result;
}

/**
 * Parses raw log text from standalone `mmdvm_bridge.service` (file or journalctl)
 * or `/var/log/dvswitch/Analog_Bridge.log` into Web pyUC Last Heard entries + active live stream.
 */
export function parseStandaloneWebPyucLogText(
  rawText: string,
  station: StationIdentity,
  sourceTag = 'standalone',
  defaultMode: DigitalMode = 'DMR'
): { heard: HeardEntry[]; activeStream?: LiveLogActiveStream } {
  const heard: HeardEntry[] = [];
  if (!rawText) return { heard };

  const dmrDir = loadDmrIdsDirectory();
  const nxdnDir = loadNxdnIdsDirectory();
  const activeSessions = new Map<string, ActiveSession>();
  const seenIds = new Set<string>();
  const nowMs = Date.now();

  const recordCompleted = (
    tsMs: number,
    mode: DigitalMode,
    slot: 1 | 2,
    explicitSource: string | undefined,
    explicitTarget: string | undefined,
    durationSec: number,
    lossPct: number,
    berPct: number
  ) => {
    const sessionKey = `${mode}:${slot}`;
    const prev = activeSessions.get(sessionKey);
    activeSessions.delete(sessionKey);

    const rawSource = explicitSource?.trim() || prev?.rawSource || '';
    if (!rawSource) return;
    const rawTarget = explicitTarget?.trim() || prev?.rawTarget || '';
    const talkgroup = formatTargetLabel(mode, rawTarget, undefined);
    const resolved = resolveStationDetails(rawSource, station, dmrDir, {
      mode,
      nxdnDir,
    });
    const id = `pyuc-${sourceTag}-${tsMs}-${mode}-${resolved.callsign}-${talkgroup}`;
    if (seenIds.has(id)) return;
    seenIds.add(id);

    heard.push({
      id,
      timestamp: new Date(tsMs).toISOString(),
      bridgeId: 'web-pyuc',
      bridgeName: `Web pyUC (${mode})`,
      mode,
      callsign: resolved.callsign,
      dmrId: resolved.dmrId,
      operator: resolved.operator,
      talkgroup,
      durationSec: Number.isFinite(durationSec) ? Number(Math.max(0.1, durationSec).toFixed(1)) : 0,
      lossPct: Number.isFinite(lossPct) ? Number(lossPct.toFixed(1)) : 0,
      berPct: Number.isFinite(berPct) ? Number(berPct.toFixed(1)) : 0,
    });
  };

  for (const line of rawText.split(/\r?\n/)) {
    if (!line) continue;
    const headerMatch = LOG_LINE_RE.exec(line);
    if (!headerMatch) continue;
    const tsMs = parseMmdvmTimestampMs(headerMatch[1], headerMatch[2], headerMatch[3]);
    const msg = headerMatch[4].trim();

    let m = DMR_START_RE.exec(msg);
    if (m) {
      const slot = m[1] === '1' ? 1 : 2;
      activeSessions.set(`DMR:${slot}`, {
        mode: 'DMR',
        slot,
        direction: m[2].toLowerCase() === 'rf' ? 'tx' : 'rx',
        rawSource: m[3],
        rawTarget: m[4],
        startedAtMs: tsMs,
      });
      continue;
    }
    m = DMR_END_RE.exec(msg);
    if (m) {
      const slot = m[1] === '1' ? 1 : 2;
      recordCompleted(
        tsMs,
        'DMR',
        slot,
        m[5],
        m[6],
        parseFloat(m[7] ?? '0'),
        parseFloat(m[8] ?? '0'),
        parseFloat(m[9] ?? '0')
      );
      continue;
    }
    m = DMR_LOCAL_TX_BEGIN_RE.exec(msg);
    if (m) {
      const fields = parseBeginTxFields(m[1]);
      const rawSrc = fields.metadata || fields.src;
      if (rawSrc) {
        activeSessions.set(`DMR_TX:${fields.slot}`, {
          mode: defaultMode,
          slot: fields.slot,
          direction: 'tx',
          rawSource: rawSrc,
          rawTarget: fields.dst,
          startedAtMs: tsMs,
        });
      }
      continue;
    }
    m = DMR_LOCAL_TX_END_RE.exec(msg);
    if (m) {
      const txSession = activeSessions.get('DMR_TX:2') ?? activeSessions.get('DMR_TX:1');
      if (txSession) {
        activeSessions.delete(`DMR_TX:${txSession.slot}`);
        const frames = m[1] ? Number.parseInt(m[1], 10) : 0;
        const elapsedSec =
          tsMs >= txSession.startedAtMs && tsMs - txSession.startedAtMs < 600_000
            ? (tsMs - txSession.startedAtMs) / 1000
            : 0;
        const durationSec = elapsedSec > 0 ? elapsedSec : frames > 0 ? frames * 0.06 : 0.2;
        recordCompleted(
          tsMs,
          txSession.mode,
          txSession.slot,
          txSession.rawSource,
          txSession.rawTarget,
          durationSec,
          0,
          0
        );
      }
      continue;
    }
    m = YSF_START_RE.exec(msg);
    if (m) {
      const dest = m[3].trim();
      const atField = m[4]?.trim();
      const chosenTarget =
        dest.toUpperCase() === 'ALL' && atField && atField.toUpperCase() !== m[2].trim().toUpperCase()
          ? atField
          : dest;
      activeSessions.set('YSF:1', {
        mode: 'YSF',
        slot: 1,
        direction: m[1].toLowerCase() === 'rf' ? 'tx' : 'rx',
        rawSource: m[2],
        rawTarget: chosenTarget,
        startedAtMs: tsMs,
      });
      continue;
    }
    m = YSF_END_RE.exec(msg);
    if (m) {
      recordCompleted(
        tsMs,
        'YSF',
        1,
        m[4],
        m[5],
        parseFloat(m[6] ?? '0'),
        parseFloat(m[7] ?? '0'),
        parseFloat(m[8] ?? '0')
      );
      continue;
    }
    m = P25_START_RE.exec(msg);
    if (m) {
      activeSessions.set('P25:1', {
        mode: 'P25',
        slot: 1,
        direction: m[1].toLowerCase() === 'rf' ? 'tx' : 'rx',
        rawSource: m[2],
        rawTarget: m[3],
        startedAtMs: tsMs,
      });
      continue;
    }
    m = P25_END_RE.exec(msg);
    if (m) {
      recordCompleted(
        tsMs,
        'P25',
        1,
        m[4],
        m[5],
        parseFloat(m[6] ?? '0'),
        parseFloat(m[7] ?? '0'),
        parseFloat(m[8] ?? '0')
      );
      continue;
    }
    m = DSTAR_START_RE.exec(msg);
    if (m) {
      activeSessions.set('DSTAR:1', {
        mode: 'DSTAR',
        slot: 1,
        direction: m[1].toLowerCase() === 'rf' ? 'tx' : 'rx',
        rawSource: m[2],
        rawTarget: m[4]?.trim() || m[3].trim(),
        startedAtMs: tsMs,
      });
      continue;
    }
    m = DSTAR_END_RE.exec(msg);
    if (m) {
      recordCompleted(
        tsMs,
        'DSTAR',
        1,
        m[4],
        m[5],
        parseFloat(m[6] ?? '0'),
        parseFloat(m[7] ?? '0'),
        parseFloat(m[8] ?? '0')
      );
      continue;
    }
    m = NXDN_START_RE.exec(msg);
    if (m) {
      activeSessions.set('NXDN:1', {
        mode: 'NXDN',
        slot: 1,
        direction: m[1].toLowerCase() === 'rf' ? 'tx' : 'rx',
        rawSource: m[2],
        rawTarget: m[3],
        startedAtMs: tsMs,
      });
      continue;
    }
    m = NXDN_END_RE.exec(msg);
    if (m) {
      recordCompleted(
        tsMs,
        'NXDN',
        1,
        m[4],
        m[5],
        parseFloat(m[6] ?? '0'),
        parseFloat(m[7] ?? '0'),
        parseFloat(m[8] ?? '0')
      );
      continue;
    }
  }

  let activeStream: LiveLogActiveStream | undefined;
  for (const session of activeSessions.values()) {
    const ageMs = nowMs - session.startedAtMs;
    if (ageMs > ACTIVE_SESSION_MAX_AGE_MS || ageMs < -60_000) continue;
    const resolved = resolveStationDetails(session.rawSource, station, dmrDir, {
      mode: session.mode,
      nxdnDir,
    });
    if (!activeStream || session.startedAtMs > activeStream.startedAtMs) {
      activeStream = {
        bridgeId: 'web-pyuc',
        mode: session.mode,
        direction: session.direction,
        callsign: resolved.callsign,
        dmrId: resolved.dmrId,
        operator: resolved.operator,
        talkgroup: formatTargetLabel(session.mode, session.rawTarget, undefined),
        slot: session.slot,
        startedAtMs: session.startedAtMs,
      };
    }
  }

  heard.sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp));
  return { heard: heard.slice(0, 60), activeStream };
}

// Match STFU log lines from either journalctl (with or without syslog prefix) or log files:
// e.g. "I: 2026-12-01 22:54:46.384 DMR, ODMR Begin Tx: src = 2680222, dst = 91 (GROUP)"
const STFU_LOG_LINE_RE =
  /(?:^|\s)[MIWED]:\s+(\d{4}-\d{2}-\d{2})\s+(\d{2}:\d{2}:\d{2})(?:\.(\d{1,3}))?\s+(.*)$/;
const STFU_ODMR_BEGIN_RE =
  /^DMR,\s*ODMR\s+Begin\s+Tx:\s*src\s*=\s*([^\s,]+)\s*,\s*dst\s*=\s*(\d+)/i;
const STFU_ODMR_END_RE =
  /^DMR,\s*ODMR\s+End\s+Tx:(?:\s*DMR\s+frame\s+count\s+was\s+(\d+)\s+frames)?/i;
const STFU_LOCAL_BEGIN_RE =
  /^DMR,\s*Begin\s+TX:\s*src\s*=\s*([^\s,]+).*?\bdst\s*=\s*(\d+)/i;
const STFU_LOCAL_END_RE =
  /^DMR,\s*TX\s+state\s*=\s*OFF(?:,\s*DMR\s+frame\s+count\s+was\s+(\d+)\s+frames)?/i;

export interface StfuLogParseResult {
  heard: HeardEntry[];
  activeStream?: LiveLogActiveStream;
}

/**
 * Parses STFU (BrandMeister ODMRTP) output lines captured from `journalctl -u stfu@<slug>.service`
 * or `/var/log/dvswitch/STFU*.log` into Last Heard entries and an optional active live stream.
 */
export function parseStfuLogLines(
  rawText: string,
  bridge: BridgeConfig,
  station: StationIdentity
): StfuLogParseResult {
  const heard: HeardEntry[] = [];
  if (!rawText) return { heard };

  const dmrDir = loadDmrIdsDirectory();
  const slug = getBridgeInstanceSlug(bridge);
  const localDmrId = station.dmrId.trim();
  const seenIds = new Set<string>();
  const nowMs = Date.now();

  let activeSession: ActiveSession | null = null;

  const finalizeSession = (tsMs: number, frameCount?: number) => {
    if (!activeSession) return;
    const prev = activeSession;
    activeSession = null;

    const resolved = resolveStationDetails(prev.rawSource, station, dmrDir, {
      mode: 'STFU',
      bridge,
    });
    const talkgroup = formatTargetLabel('STFU', prev.rawTarget, bridge);
    const elapsedSec =
      tsMs >= prev.startedAtMs && tsMs - prev.startedAtMs < 600_000
        ? (tsMs - prev.startedAtMs) / 1000
        : 0;
    const frameSec = frameCount && Number.isFinite(frameCount) ? frameCount * 0.06 : 0;
    const durationSec = elapsedSec > 0 ? elapsedSec : frameSec;

    const id = `stfu-${slug}-${tsMs}-${resolved.callsign}-${talkgroup}`;
    if (seenIds.has(id)) return;
    seenIds.add(id);

    heard.push({
      id,
      timestamp: new Date(tsMs).toISOString(),
      bridgeId: bridge.id,
      bridgeName: bridge.name,
      mode: 'STFU',
      callsign: resolved.callsign,
      dmrId: resolved.dmrId,
      operator: resolved.operator,
      talkgroup,
      durationSec: Number(Math.max(0.1, durationSec).toFixed(1)),
      lossPct: 0,
      berPct: 0,
    });
  };

  for (const line of rawText.split(/\r?\n/)) {
    if (!line) continue;
    const headerMatch = STFU_LOG_LINE_RE.exec(line);
    if (!headerMatch) continue;
    const tsMs = parseMmdvmTimestampMs(headerMatch[1], headerMatch[2], headerMatch[3]);
    const msg = headerMatch[4].trim();

    let m = STFU_ODMR_BEGIN_RE.exec(msg);
    if (m) {
      const rawSource = m[1].trim();
      const rawTarget = m[2].trim();
      activeSession = {
        mode: 'STFU',
        slot: 2,
        direction: localDmrId && rawSource === localDmrId ? 'tx' : 'rx',
        rawSource,
        rawTarget,
        startedAtMs: tsMs,
      };
      continue;
    }

    m = STFU_ODMR_END_RE.exec(msg);
    if (m) {
      finalizeSession(tsMs, m[1] ? Number.parseInt(m[1], 10) : undefined);
      continue;
    }

    m = STFU_LOCAL_BEGIN_RE.exec(msg);
    if (m) {
      activeSession = {
        mode: 'STFU',
        slot: 2,
        direction: 'tx',
        rawSource: m[1].trim(),
        rawTarget: m[2].trim(),
        startedAtMs: tsMs,
      };
      continue;
    }

    m = STFU_LOCAL_END_RE.exec(msg);
    if (m) {
      finalizeSession(tsMs, m[1] ? Number.parseInt(m[1], 10) : undefined);
      continue;
    }
  }

  heard.sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp));

  let activeStream: LiveLogActiveStream | undefined;
  if (
    activeSession &&
    bridge.enabled &&
    nowMs - activeSession.startedAtMs <= ACTIVE_SESSION_MAX_AGE_MS &&
    activeSession.startedAtMs <= nowMs + 60_000
  ) {
    const resolved = resolveStationDetails(activeSession.rawSource, station, dmrDir, {
      mode: 'STFU',
      bridge,
    });
    activeStream = {
      bridgeId: bridge.id,
      mode: 'STFU',
      direction: activeSession.direction,
      callsign: resolved.callsign,
      dmrId: resolved.dmrId,
      operator: resolved.operator,
      talkgroup: formatTargetLabel('STFU', activeSession.rawTarget, bridge),
      slot: activeSession.slot,
      startedAtMs: activeSession.startedAtMs,
    };
  }

  return { heard: heard.slice(0, 100), activeStream };
}

