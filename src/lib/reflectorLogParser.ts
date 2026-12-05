import fs from 'node:fs';
import path from 'node:path';
import type {
  P25ReflectorClient,
  ReflectorHeardEntry,
  ReflectorInstance,
  ReflectorType,
} from '../types/dvswitch.ts';
import { buildReflectorLogFileRoot } from './generators.ts';

const MAX_TAIL_BYTES = 512 * 1024;
const ACTIVE_TX_STALE_MS = 25_000;
const MAX_HEARD_PER_REFLECTOR = 30;

const REFLECTOR_LOG_FILE_RE =
  /^(YSFReflector|P25Reflector|NXDNReflector)(?:-([A-Za-z0-9_.-]+?))?(?:-(\d{4}-\d{2}-\d{2}))?\.log$/;

const PREFIX_TO_TYPE: Record<string, ReflectorType> = {
  YSFReflector: 'YSF',
  P25Reflector: 'P25',
  NXDNReflector: 'NXDN',
};

function readFileTail(filePath: string, maxBytes: number): string {
  const stat = fs.statSync(filePath);
  if (stat.size <= maxBytes) {
    return fs.readFileSync(filePath, 'utf8');
  }
  const fd = fs.openSync(filePath, 'r');
  try {
    const start = stat.size - maxBytes;
    const buf = Buffer.alloc(maxBytes);
    fs.readSync(fd, buf, 0, maxBytes, start);
    const text = buf.toString('utf8');
    const nl = text.indexOf('\n');
    return nl >= 0 ? text.slice(nl + 1) : text;
  } finally {
    fs.closeSync(fd);
  }
}

function parseLogTimestamp(raw: string): string {
  const trimmed = raw.trim();
  const isoCandidate = trimmed.replace(' ', 'T') + 'Z';
  const parsed = Date.parse(isoCandidate);
  return Number.isNaN(parsed) ? trimmed : new Date(parsed).toISOString();
}

function isConfinedLogDir(rawDir: string): string | null {
  if (!rawDir || rawDir.includes('\0') || rawDir.includes('..')) return null;
  const normalized = path.posix.normalize(rawDir);
  if (normalized !== '/var/log' && !normalized.startsWith('/var/log/')) {
    return null;
  }
  if (!fs.existsSync(normalized)) return null;
  try {
    if (!fs.statSync(normalized).isDirectory()) return null;
  } catch {
    return null;
  }
  return normalized;
}

export interface ParsedReflectorActivity {
  logFile: string | null;
  clients: P25ReflectorClient[];
  activeTransmission: ReflectorHeardEntry | null;
  lastHeard: ReflectorHeardEntry[];
}

interface DiscoveredLogFile {
  dir: string;
  fileName: string;
  fullPath: string;
  type: ReflectorType;
  prefix: 'YSFReflector' | 'P25Reflector' | 'NXDNReflector';
  labelSuffix: string | null;
  logRoot: string;
  datePart: string | null;
  mtimeMs: number;
}

export interface DiscoveredLogGroup {
  type: ReflectorType;
  logRoot: string;
  labelSuffix: string | null;
  dir: string;
  files: DiscoveredLogFile[];
  latestMtimeMs: number;
}

interface ParseContext {
  reflectorId: string;
  reflectorLabel: string;
  reflectorType: ReflectorType;
  port: number;
  defaultTarget: string | null;
}

function parseReflectorFiles(
  orderedFiles: Array<{ dir: string; fileName: string; fullPath: string }>,
  ctx: ParseContext
): ParsedReflectorActivity {
  if (orderedFiles.length === 0) {
    return { logFile: null, clients: [], activeTransmission: null, lastHeard: [] };
  }

  const latestLogPath = orderedFiles[orderedFiles.length - 1].fullPath;
  const connected = new Map<string, P25ReflectorClient>();
  const firstSeenByCall = new Map<string, string>();
  const heardList: ReflectorHeardEntry[] = [];
  let currentTx: ReflectorHeardEntry | null = null;
  let heardSeq = 0;

  let inLinkedBlock = false;
  let pendingBlockMap: Map<string, P25ReflectorClient> | null = null;

  const commitPendingBlock = () => {
    if (!pendingBlockMap) return;
    connected.clear();
    for (const [k, v] of pendingBlockMap.entries()) {
      connected.set(k, v);
    }
    pendingBlockMap = null;
    inLinkedBlock = false;
  };

  const closeCurrentTx = (endTs: string) => {
    if (!currentTx) return;
    const startMs = Date.parse(currentTx.startedAt);
    const endMs = Date.parse(endTs);
    const durationSec =
      Number.isFinite(startMs) && Number.isFinite(endMs) && endMs >= startMs
        ? Math.max(0.1, Math.round(((endMs - startMs) / 1000) * 10) / 10)
        : null;
    currentTx.endedAt = endTs;
    currentTx.durationSec = durationSec;
    currentTx.active = false;
    heardList.push(currentTx);
    if (heardList.length > MAX_HEARD_PER_REFLECTOR * 2) {
      heardList.shift();
    }
    currentTx = null;
  };

  const linePrefixRe = /^[A-Z]:\s+(\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}:\d{2}(?:\.\d+)?)\s+(.*)$/;
  const startupRe = /^(?:YSFReflector-\S+\s+is\s+starting|Starting\s+(?:P25Reflector|NXDNReflector)-\S+)/i;
  const noLinkedRe = /^No\s+repeaters(?:\/gateways|\/nodes)?\s+linked$/i;
  const linkedHeaderRe = /^Currently\s+linked\s+repeaters(?:\/gateways|\/nodes)?:\s*(.*)$/i;
  const addingRe = /^Adding\s+([A-Z0-9/_-]+)\s+\(([^:)\s]+)(?::(\d+))?\)/i;
  const removingRe = /^Removing\s+([A-Z0-9/_-]+)\s+\(([^:)\s]+)(?::(\d+))?\)/i;
  const disappearedRe = /^([A-Z0-9/_-]+)\s+\(([^:)\s]+)(?::(\d+))?\)\s+has\s+disappeared/i;
  const linkedRowRe = /^\s*([A-Z0-9/_-]+)\s*:\s*([^:\s]+)(?::(\d+))?(?:\s+(\d+\/\d+))?/i;

  // YSF: "Received data from W1ABC      to ALL        at W1XYZ     "
  const ysfRxRe =
    /^Received data from\s+([A-Z0-9/_-]+)\s+to\s+([A-Z0-9/_*-]+)(?:\s+at\s+([A-Z0-9/_-]+))?/i;
  // P25 / NXDN: "Transmission from W1ABC at W1XYZ to TG 10100" or "Transmission from W1ABC on Icom Network to TG 65000"
  const p25NxdnTxRe =
    /^(?:Transmission|Voice|Data)\s+from\s+([A-Z0-9/_-]+)(?:\s+at\s+([A-Z0-9/_-]+)|\s+on\s+((?:Icom|Kenwood)\s+Network))?(?:\s+to\s+((?:TG\s*)?[A-Z0-9/_-]+))?/i;
  const endTxRe =
    /^(?:Received end of transmission|Transmission from .+ has ended|Watchdog has expired|Network watchdog has expired|End of transmission)/i;

  for (const fileObj of orderedFiles) {
    const resolvedDir = path.resolve(fileObj.dir);
    const fullPath = path.resolve(resolvedDir, fileObj.fileName);
    if (!fullPath.startsWith(`${resolvedDir}${path.sep}`)) continue;

    let content = '';
    try {
      content = readFileTail(fullPath, MAX_TAIL_BYTES);
    } catch {
      continue;
    }

    for (const rawLine of content.split(/\r?\n/)) {
      const m = rawLine.match(linePrefixRe);
      if (!m) continue;
      const ts = parseLogTimestamp(m[1]);
      const msg = m[2];
      const trimmedMsg = msg.trim();

      if (startupRe.test(trimmedMsg)) {
        commitPendingBlock();
        closeCurrentTx(ts);
        connected.clear();
        firstSeenByCall.clear();
        continue;
      }

      if (noLinkedRe.test(trimmedMsg)) {
        commitPendingBlock();
        connected.clear();
        inLinkedBlock = false;
        pendingBlockMap = null;
        continue;
      }

      const linkedHeaderMatch = trimmedMsg.match(linkedHeaderRe);
      if (linkedHeaderMatch) {
        commitPendingBlock();
        const trailing = (linkedHeaderMatch[1] || '').trim();
        if (/^None$/i.test(trailing)) {
          connected.clear();
          inLinkedBlock = false;
          pendingBlockMap = null;
        } else {
          inLinkedBlock = true;
          pendingBlockMap = new Map<string, P25ReflectorClient>();
        }
        continue;
      }

      if (inLinkedBlock && pendingBlockMap) {
        const rowMatch = msg.match(linkedRowRe);
        if (rowMatch) {
          const callsign = rowMatch[1].trim().toUpperCase();
          const address = rowMatch[2].trim();
          const port = rowMatch[3] ? Number(rowMatch[3]) : null;
          const timer = rowMatch[4] ? rowMatch[4].trim() : null;
          const existing = connected.get(callsign);
          const connectedSince =
            existing?.connectedSince ?? firstSeenByCall.get(callsign) ?? ts;
          firstSeenByCall.set(callsign, connectedSince);
          pendingBlockMap.set(callsign, {
            callsign,
            address,
            port: Number.isFinite(port) ? port : null,
            connectedSince,
            lastSeen: ts,
            timer,
            status: 'connected',
          });
          continue;
        }
        commitPendingBlock();
      }

      const addMatch = trimmedMsg.match(addingRe);
      if (addMatch) {
        const callsign = addMatch[1].trim().toUpperCase();
        const address = addMatch[2].trim();
        const port = addMatch[3] ? Number(addMatch[3]) : null;
        firstSeenByCall.set(callsign, ts);
        connected.set(callsign, {
          callsign,
          address,
          port: Number.isFinite(port) ? port : null,
          connectedSince: ts,
          lastSeen: ts,
          timer: null,
          status: 'connected',
        });
        continue;
      }

      const remMatch = trimmedMsg.match(removingRe) ?? trimmedMsg.match(disappearedRe);
      if (remMatch) {
        const callsign = remMatch[1].trim().toUpperCase();
        connected.delete(callsign);
        firstSeenByCall.delete(callsign);
        continue;
      }

      if (endTxRe.test(trimmedMsg)) {
        closeCurrentTx(ts);
        continue;
      }

      // Skip blocked packets (e.g. "Data from W1ABC at W1XYZ blocked")
      if (/\bblocked$/i.test(trimmedMsg)) {
        continue;
      }

      const ysfMatch = trimmedMsg.match(ysfRxRe);
      const genMatch = !ysfMatch ? trimmedMsg.match(p25NxdnTxRe) : null;
      if (ysfMatch || genMatch) {
        const callsign = (ysfMatch ? ysfMatch[1] : genMatch![1]).trim().toUpperCase();
        const parsedTarget = ysfMatch
          ? ysfMatch[2].trim().toUpperCase()
          : genMatch![4]
          ? genMatch![4].trim().toUpperCase()
          : ctx.defaultTarget;
        const gateway =
          (ysfMatch ? ysfMatch[3] : genMatch![2] || genMatch![3])?.trim().toUpperCase() ?? null;

        if (currentTx && (currentTx.callsign !== callsign || currentTx.gateway !== gateway)) {
          closeCurrentTx(ts);
        }
        if (!currentTx) {
          heardSeq += 1;
          currentTx = {
            id: `${ctx.reflectorId}-${heardSeq}-${ts}`,
            reflectorId: ctx.reflectorId,
            reflectorLabel: ctx.reflectorLabel,
            reflectorType: ctx.reflectorType,
            port: ctx.port,
            callsign,
            gateway,
            target: parsedTarget,
            startedAt: ts,
            endedAt: null,
            durationSec: null,
            active: true,
          };
        }

        const clientKey = gateway || callsign;
        const existingClient = connected.get(clientKey) ?? connected.get(callsign);
        if (existingClient) {
          existingClient.lastSeen = ts;
        }
      }
    }

    commitPendingBlock();
  }

  let activeTransmission: ReflectorHeardEntry | null = null;
  if (currentTx) {
    const ageMs = Date.now() - Date.parse(currentTx.startedAt);
    if (Number.isFinite(ageMs) && ageMs >= 0 && ageMs <= ACTIVE_TX_STALE_MS) {
      activeTransmission = currentTx;
      const clientKey = currentTx.gateway || currentTx.callsign;
      const matchedClient = connected.get(clientKey) ?? connected.get(currentTx.callsign);
      if (matchedClient) {
        matchedClient.status = 'active';
      }
    } else {
      currentTx.active = false;
      heardList.push(currentTx);
    }
  }

  const combinedHeard = [
    ...(activeTransmission ? [activeTransmission] : []),
    ...heardList.reverse(),
  ].slice(0, MAX_HEARD_PER_REFLECTOR);

  const clients = Array.from(connected.values()).sort((a, b) =>
    a.callsign.localeCompare(b.callsign)
  );

  return {
    logFile: latestLogPath,
    clients,
    activeTransmission,
    lastHeard: combinedHeard,
  };
}

function discoverReflectorLogGroups(extraDirs: string[] = []): {
  groups: DiscoveredLogGroup[];
  allFiles: string[];
} {
  const rawDirs = [
    ...extraDirs,
    '/var/log/YSFReflector',
    '/var/log/P25Reflector',
    '/var/log/NXDNReflector',
    '/var/log/mmdvm',
    '/var/log',
  ];

  const safeDirs = Array.from(
    new Set(
      rawDirs
        .map((d) => isConfinedLogDir(d))
        .filter((d): d is string => Boolean(d))
    )
  );

  const byKey = new Map<string, DiscoveredLogGroup>();
  const seenFullPaths = new Set<string>();

  for (const dir of safeDirs) {
    let entries: string[] = [];
    try {
      entries = fs.readdirSync(dir);
    } catch {
      continue;
    }

    for (const fileName of entries) {
      if (fileName.includes('..') || fileName.includes('/') || fileName.includes('\\')) continue;
      const match = fileName.match(REFLECTOR_LOG_FILE_RE);
      if (!match) continue;

      const prefix = match[1] as 'YSFReflector' | 'P25Reflector' | 'NXDNReflector';
      const labelSuffix = match[2] ? match[2] : null;
      const datePart = match[3] ? match[3] : null;
      const type = PREFIX_TO_TYPE[prefix];
      const logRoot = labelSuffix ? `${prefix}-${labelSuffix}` : prefix;

      const resolvedDir = path.resolve(dir);
      const fullPath = path.resolve(resolvedDir, fileName);
      if (!fullPath.startsWith(`${resolvedDir}${path.sep}`)) continue;
      if (seenFullPaths.has(fullPath)) continue;

      let mtimeMs = 0;
      try {
        const stat = fs.statSync(fullPath);
        if (!stat.isFile()) continue;
        mtimeMs = stat.mtimeMs;
      } catch {
        continue;
      }

      seenFullPaths.add(fullPath);
      const fileEntry: DiscoveredLogFile = {
        dir,
        fileName,
        fullPath,
        type,
        prefix,
        labelSuffix,
        logRoot,
        datePart,
        mtimeMs,
      };

      const groupKey = `${type}:${logRoot.toLowerCase()}`;
      const existing = byKey.get(groupKey);
      if (existing) {
        existing.files.push(fileEntry);
        if (mtimeMs > existing.latestMtimeMs) {
          existing.latestMtimeMs = mtimeMs;
          existing.dir = dir;
        }
      } else {
        byKey.set(groupKey, {
          type,
          logRoot,
          labelSuffix,
          dir,
          files: [fileEntry],
          latestMtimeMs: mtimeMs,
        });
      }
    }
  }

  const groups = Array.from(byKey.values()).map((g) => {
    // Sort newest first by datePart (if present), then mtimeMs, then filename
    g.files.sort((a, b) => {
      if (a.datePart && b.datePart && a.datePart !== b.datePart) {
        return b.datePart.localeCompare(a.datePart);
      }
      if (b.mtimeMs !== a.mtimeMs) return b.mtimeMs - a.mtimeMs;
      return b.fileName.localeCompare(a.fileName);
    });
    return g;
  });

  groups.sort((a, b) => b.latestMtimeMs - a.latestMtimeMs);

  const allFiles = Array.from(seenFullPaths).sort();
  return { groups, allFiles };
}

function selectFilesChronologically(groups: DiscoveredLogGroup[], maxFiles = 2): DiscoveredLogFile[] {
  const flat = groups.flatMap((g) => g.files);
  flat.sort((a, b) => {
    if (a.datePart && b.datePart && a.datePart !== b.datePart) {
      return b.datePart.localeCompare(a.datePart);
    }
    if (b.mtimeMs !== a.mtimeMs) return b.mtimeMs - a.mtimeMs;
    return b.fileName.localeCompare(a.fileName);
  });
  return flat.slice(0, maxFiles).reverse();
}

function getDefaultTargetForReflector(ref: ReflectorInstance): string | null {
  if (ref.type === 'P25') return `TG ${ref.localHostNumber || '10100'}`;
  if (ref.type === 'NXDN') return `TG ${ref.nxdnTg || '65000'}`;
  return null;
}

export interface UnmatchedLogSourceActivity {
  type: ReflectorType;
  logRoot: string;
  label: string;
  dir: string;
  activity: ParsedReflectorActivity;
}

export interface DashboardLogScanResult {
  byReflectorId: Map<string, ParsedReflectorActivity>;
  unmatchedSources: UnmatchedLogSourceActivity[];
  scannedLogFiles: string[];
}

export function scanAllReflectorDashboardLogs(
  reflectors: ReflectorInstance[]
): DashboardLogScanResult {
  const extraDirs = reflectors.map((r) => r.filePath).filter(Boolean);
  const { groups, allFiles } = discoverReflectorLogGroups(extraDirs);

  const assignedGroupsByRefId = new Map<string, DiscoveredLogGroup[]>();
  const claimedGroupKeys = new Set<string>();

  const claimGroup = (refId: string, group: DiscoveredLogGroup) => {
    const key = `${group.type}:${group.logRoot.toLowerCase()}`;
    claimedGroupKeys.add(key);
    const list = assignedGroupsByRefId.get(refId) ?? [];
    list.push(group);
    assignedGroupsByRefId.set(refId, list);
  };

  // Pass 1: Exact root match (configured fileRoot, label-derived root, or slug root)
  for (const ref of reflectors) {
    const bin =
      ref.type === 'YSF'
        ? 'YSFReflector'
        : ref.type === 'P25'
        ? 'P25Reflector'
        : 'NXDNReflector';
    const candidateRoots = new Set(
      [
        (ref.fileRoot || '').trim(),
        buildReflectorLogFileRoot(ref.type, ref.label),
        `${bin}-${ref.slug}`,
      ]
        .filter(Boolean)
        .map((r) => r.toLowerCase())
    );

    for (const group of groups) {
      if (group.type !== ref.type) continue;
      const key = `${group.type}:${group.logRoot.toLowerCase()}`;
      if (claimedGroupKeys.has(key)) continue;
      if (candidateRoots.has(group.logRoot.toLowerCase())) {
        claimGroup(ref.id, group);
      }
    }
  }

  // Pass 2: Assign bare root logs (e.g. YSFReflector-2026-12-05.log) to the primary or sole reflector of that type
  for (const group of groups) {
    const key = `${group.type}:${group.logRoot.toLowerCase()}`;
    if (claimedGroupKeys.has(key)) continue;
    if (group.labelSuffix !== null) continue;

    const sameType = reflectors.filter((r) => r.type === group.type);
    if (sameType.length === 0) continue;
    const primary =
      sameType.find((r) => r.slug === `${group.type.toLowerCase()}-primary`) ?? sameType[0];
    claimGroup(primary.id, group);
  }

  // Parse each configured reflector's assigned log files
  const byReflectorId = new Map<string, ParsedReflectorActivity>();
  for (const ref of reflectors) {
    const refGroups = assignedGroupsByRefId.get(ref.id) ?? [];
    const orderedFiles = selectFilesChronologically(refGroups, 2);
    byReflectorId.set(
      ref.id,
      parseReflectorFiles(orderedFiles, {
        reflectorId: ref.id,
        reflectorLabel: ref.label,
        reflectorType: ref.type,
        port: ref.port,
        defaultTarget: getDefaultTargetForReflector(ref),
      })
    );
  }

  // Parse any remaining YSFReflector* / P25Reflector* / NXDNReflector* log roots on disk
  const unmatchedSources: UnmatchedLogSourceActivity[] = [];
  for (const group of groups) {
    const key = `${group.type}:${group.logRoot.toLowerCase()}`;
    if (claimedGroupKeys.has(key)) continue;

    const label = group.labelSuffix
      ? `${group.type} · ${group.labelSuffix}`
      : `${group.logRoot} (Log)`;
    const syntheticId = `log-${group.type.toLowerCase()}-${group.logRoot
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, '-')}`;
    const orderedFiles = selectFilesChronologically([group], 2);
    const activity = parseReflectorFiles(orderedFiles, {
      reflectorId: syntheticId,
      reflectorLabel: label,
      reflectorType: group.type,
      port: 0,
      defaultTarget: null,
    });

    unmatchedSources.push({
      type: group.type,
      logRoot: group.logRoot,
      label,
      dir: group.dir,
      activity,
    });
  }

  return {
    byReflectorId,
    unmatchedSources,
    scannedLogFiles: allFiles,
  };
}

export function parseReflectorActivityLogs(ref: ReflectorInstance): ParsedReflectorActivity {
  const result = scanAllReflectorDashboardLogs([ref]);
  return (
    result.byReflectorId.get(ref.id) ?? {
      logFile: null,
      clients: [],
      activeTransmission: null,
      lastHeard: [],
    }
  );
}
