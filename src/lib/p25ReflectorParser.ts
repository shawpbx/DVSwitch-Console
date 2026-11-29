import fs from 'node:fs';
import path from 'node:path';
import type { P25ReflectorClient } from '../types/dvswitch.ts';

const MAX_TAIL_BYTES = 512 * 1024;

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
  // Format in G4KLX / DVSwitch logs: YYYY-MM-DD HH:MM:SS.mmm (UTC)
  const trimmed = raw.trim();
  const isoCandidate = trimmed.replace(' ', 'T') + 'Z';
  const parsed = Date.parse(isoCandidate);
  return Number.isNaN(parsed) ? trimmed : new Date(parsed).toISOString();
}

export interface ParsedP25ReflectorLogs {
  logFile: string | null;
  clients: P25ReflectorClient[];
}

export function parseP25ReflectorConnectedNodes(
  rawDir: string,
  rawFileRoot: string
): ParsedP25ReflectorLogs {
  const safeRoot =
    (rawFileRoot || 'P25Reflector').replace(/[^a-zA-Z0-9._-]/g, '') || 'P25Reflector';
  const normalizedDir = path.posix.normalize(rawDir || '/var/log/mmdvm');
  if (
    !normalizedDir.startsWith('/var/log') ||
    normalizedDir.includes('..') ||
    !fs.existsSync(normalizedDir)
  ) {
    return { logFile: null, clients: [] };
  }

  let candidateFiles: string[] = [];
  try {
    const entries = fs.readdirSync(normalizedDir);
    candidateFiles = entries
      .filter(
        (name) =>
          (name === `${safeRoot}.log` ||
            (name.startsWith(`${safeRoot}-`) && name.endsWith('.log'))) &&
          !name.includes('..')
      )
      .sort()
      .reverse()
      .slice(0, 2);
  } catch {
    return { logFile: null, clients: [] };
  }

  if (candidateFiles.length === 0) {
    return { logFile: null, clients: [] };
  }

  // Process chronologically (older of the 2 files first, then newest)
  const orderedFiles = [...candidateFiles].reverse();
  const latestLogPath = path.join(normalizedDir, candidateFiles[0]);

  const connected = new Map<string, P25ReflectorClient>();
  const firstSeenByCall = new Map<string, string>();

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

  // Standard G4KLX P25Reflector log line prefix: "M: 2026-11-29 13:10:00.123 <message>"
  const linePrefixRe = /^[A-Z]:\s+(\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}:\d{2}(?:\.\d+)?)\s+(.*)$/;
  const addingRe = /^Adding\s+([A-Z0-9/_-]+)\s+\(([^:)\s]+)(?::(\d+))?\)/i;
  const removingRe = /^Removing\s+([A-Z0-9/_-]+)\s+\(([^:)\s]+)(?::(\d+))?\)/i;
  const linkedRowRe = /^\s*([A-Z0-9/_-]+)\s*:\s*([^:\s]+)(?::(\d+))?(?:\s+(\d+\/\d+))?/i;
  const txRe = /^(?:Transmission from|Received data from)\s+([A-Z0-9/_-]+)/i;

  for (const fileName of orderedFiles) {
    const fullPath = path.join(normalizedDir, fileName);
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

      // Check for "Currently linked repeaters/nodes:" header
      if (/^Currently linked repeaters\/nodes:/i.test(trimmedMsg)) {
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
        // Any non-matching line closes the summary block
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

      const remMatch = trimmedMsg.match(removingRe);
      if (remMatch) {
        const callsign = remMatch[1].trim().toUpperCase();
        connected.delete(callsign);
        firstSeenByCall.delete(callsign);
        continue;
      }

      const txMatch = trimmedMsg.match(txRe);
      if (txMatch) {
        const callsign = txMatch[1].trim().toUpperCase();
        const existing = connected.get(callsign);
        if (existing) {
          existing.lastSeen = ts;
          const ageMs = Date.now() - Date.parse(ts);
          if (Number.isFinite(ageMs) && ageMs >= 0 && ageMs <= 20_000) {
            existing.status = 'active';
          }
        }
      }
    }

    commitPendingBlock();
  }

  const clients = Array.from(connected.values()).sort((a, b) =>
    a.callsign.localeCompare(b.callsign)
  );

  return {
    logFile: latestLogPath,
    clients,
  };
}
