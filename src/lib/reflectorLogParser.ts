import fs from 'node:fs';
import path from 'node:path';
import type {
  P25ReflectorClient,
  ReflectorHeardEntry,
  ReflectorInstance,
} from '../types/dvswitch.ts';

const MAX_TAIL_BYTES = 512 * 1024;
const ACTIVE_TX_STALE_MS = 25_000;
const MAX_HEARD_PER_REFLECTOR = 30;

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

export interface ParsedReflectorActivity {
  logFile: string | null;
  clients: P25ReflectorClient[];
  activeTransmission: ReflectorHeardEntry | null;
  lastHeard: ReflectorHeardEntry[];
}

export function parseReflectorActivityLogs(ref: ReflectorInstance): ParsedReflectorActivity {
  const defaultRoot =
    ref.type === 'YSF'
      ? 'YSFReflector'
      : ref.type === 'P25'
      ? 'P25Reflector'
      : 'NXDNReflector';
  const safeRoot =
    (ref.fileRoot || defaultRoot).replace(/[^a-zA-Z0-9._-]/g, '') || defaultRoot;
  const rawDir = ref.filePath || `/var/log/${defaultRoot}`;
  const candidateDirs = Array.from(
    new Set([rawDir, `/var/log/${defaultRoot}`, '/var/log/mmdvm'])
  )
    .map((dir) => path.posix.normalize(dir))
    .filter(
      (dir) =>
        (dir === '/var/log' || dir.startsWith('/var/log/')) &&
        !dir.includes('..') &&
        fs.existsSync(dir)
    );

  if (candidateDirs.length === 0) {
    return { logFile: null, clients: [], activeTransmission: null, lastHeard: [] };
  }

  let matchedDir = '';
  let candidateFiles: string[] = [];
  for (const dir of candidateDirs) {
    try {
      const entries = fs.readdirSync(dir);
      const found = entries
        .filter(
          (name) =>
            (name === `${safeRoot}.log` ||
              (name.startsWith(`${safeRoot}-`) && name.endsWith('.log'))) &&
            !name.includes('..') &&
            !name.includes('/') &&
            !name.includes('\\')
        )
        .sort()
        .reverse()
        .slice(0, 2);
      if (found.length > 0) {
        matchedDir = dir;
        candidateFiles = found;
        break;
      }
    } catch {
      // Ignore unreadable directory and try next fallback
    }
  }

  if (!matchedDir || candidateFiles.length === 0) {
    return { logFile: null, clients: [], activeTransmission: null, lastHeard: [] };
  }

  const normalizedDir = matchedDir;
  const orderedFiles = [...candidateFiles].reverse();
  const latestLogPath = path.join(normalizedDir, candidateFiles[0]);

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
  const addingRe = /^Adding\s+([A-Z0-9/_-]+)\s+\(([^:)\s]+)(?::(\d+))?\)/i;
  const removingRe = /^Removing\s+([A-Z0-9/_-]+)\s+\(([^:)\s]+)(?::(\d+))?\)/i;
  const disappearedRe = /^([A-Z0-9/_-]+)\s+\(([^:)\s]+)(?::(\d+))?\)\s+has\s+disappeared/i;
  const linkedRowRe = /^\s*([A-Z0-9/_-]+)\s*:\s*([^:\s]+)(?::(\d+))?(?:\s+(\d+\/\d+))?/i;

  // YSF: "Received data from W1ABC      to ALL        at W1XYZ"
  const ysfRxRe = /^Received data from\s+([A-Z0-9/_-]+)\s+to\s+([A-Z0-9/_*-]+)(?:\s+at\s+([A-Z0-9/_-]+))?/i;
  // P25 / NXDN: "Transmission from W1ABC at W1XYZ" or "Data from W1ABC at W1XYZ"
  const genericTxRe = /^(?:Transmission|Voice|Data)\s+from\s+([A-Z0-9/_-]+)(?:\s+at\s+([A-Z0-9/_-]+))?/i;
  const endTxRe = /^(?:Received end of transmission|Transmission from .+ has ended|Watchdog has expired|Network watchdog has expired|End of transmission)/i;

  for (const fileName of orderedFiles) {
    const resolvedDir = path.resolve(normalizedDir);
    const fullPath = path.resolve(resolvedDir, fileName);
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

      if (/^Currently linked repeaters(?:\/nodes)?:/i.test(trimmedMsg)) {
        commitPendingBlock();
        if (/None$/i.test(trimmedMsg)) {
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

      const ysfMatch = trimmedMsg.match(ysfRxRe);
      const genMatch = !ysfMatch ? trimmedMsg.match(genericTxRe) : null;
      if (ysfMatch || genMatch) {
        const callsign = (ysfMatch ? ysfMatch[1] : genMatch![1]).trim().toUpperCase();
        const target = ysfMatch
          ? ysfMatch[2].trim().toUpperCase()
          : ref.type === 'P25'
          ? `TG ${ref.localHostNumber || '10100'}`
          : ref.type === 'NXDN'
          ? `TG ${ref.nxdnTg || '10100'}`
          : null;
        const gateway = (ysfMatch ? ysfMatch[3] : genMatch![2])?.trim().toUpperCase() ?? null;

        if (currentTx && (currentTx.callsign !== callsign || currentTx.gateway !== gateway)) {
          closeCurrentTx(ts);
        }
        if (!currentTx) {
          heardSeq += 1;
          currentTx = {
            id: `${ref.id}-${heardSeq}-${ts}`,
            reflectorId: ref.id,
            reflectorLabel: ref.label,
            reflectorType: ref.type,
            port: ref.port,
            callsign,
            gateway,
            target,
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
      // Stale unclosed TX (e.g. from older log line without explicit end)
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
