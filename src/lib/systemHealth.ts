import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import type { SystemHealthMetrics } from '../types/dvswitch.ts';

interface CpuTimesSample {
  idle: number;
  total: number;
}

interface NetBytesSample {
  rxBytes: number;
  txBytes: number;
  interfaceName: string | null;
}

const VIRTUAL_IFACE_RE = /^(lo|docker\d*|br-[a-f0-9]+|veth[a-z0-9@_-]*|virbr\d*|cni\d*|flannel\.\d*|calico.*)$/i;
const PREFERRED_THERMAL_RE = /cpu|x86_pkg_temp|soc|coretemp|k10temp|zenpower|bcm|arm|tctl|tdie|package/i;

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function readCpuTimes(): CpuTimesSample | null {
  try {
    const content = fs.readFileSync('/proc/stat', 'utf8');
    const firstLine = content.split('\n')[0];
    if (!firstLine || !firstLine.startsWith('cpu ')) return null;
    const parts = firstLine
      .trim()
      .split(/\s+/)
      .slice(1)
      .map((n) => Number.parseInt(n, 10))
      .filter((n) => Number.isFinite(n));
    if (parts.length < 4) return null;
    const idle = (parts[3] ?? 0) + (parts[4] ?? 0); // idle + iowait
    const total = parts.reduce((acc, v) => acc + v, 0);
    return { idle, total };
  } catch {
    return null;
  }
}

function parseTempRaw(raw: string): number | null {
  const num = Number.parseFloat(raw.trim());
  if (!Number.isFinite(num) || num <= 0) return null;
  const celsius = num > 200 ? num / 1000 : num;
  if (celsius <= 0 || celsius > 130) return null;
  return round1(celsius);
}

function readCpuTemperature(): { tempC: number | null; source: string | null } {
  const candidates: Array<{ tempC: number; source: string; priority: number }> = [];

  // 1. /sys/class/thermal/thermal_zone*
  try {
    const thermalRoot = '/sys/class/thermal';
    if (fs.existsSync(thermalRoot)) {
      const entries = fs.readdirSync(thermalRoot).filter((name) => name.startsWith('thermal_zone'));
      for (const entry of entries) {
        try {
          const zoneDir = path.join(thermalRoot, entry);
          const tempRaw = fs.readFileSync(path.join(zoneDir, 'temp'), 'utf8');
          const tempC = parseTempRaw(tempRaw);
          if (tempC === null) continue;
          let zoneType = entry;
          try {
            zoneType = fs.readFileSync(path.join(zoneDir, 'type'), 'utf8').trim() || entry;
          } catch {
            // keep default
          }
          const priority = PREFERRED_THERMAL_RE.test(zoneType) ? 1 : 3;
          candidates.push({ tempC, source: zoneType, priority });
        } catch {
          // zone unreadable
        }
      }
    }
  } catch {
    // ignore
  }

  // 2. /sys/class/hwmon/hwmon*
  try {
    const hwmonRoot = '/sys/class/hwmon';
    if (fs.existsSync(hwmonRoot)) {
      const entries = fs.readdirSync(hwmonRoot).filter((name) => name.startsWith('hwmon'));
      for (const entry of entries) {
        try {
          const dir = path.join(hwmonRoot, entry);
          let chipName = entry;
          try {
            chipName = fs.readFileSync(path.join(dir, 'name'), 'utf8').trim() || entry;
          } catch {
            // keep default
          }
          const files = fs.readdirSync(dir).filter((f) => /^temp\d+_input$/.test(f)).sort();
          for (const file of files) {
            try {
              const tempRaw = fs.readFileSync(path.join(dir, file), 'utf8');
              const tempC = parseTempRaw(tempRaw);
              if (tempC === null) continue;
              const idx = file.replace(/^temp(\d+)_input$/, '$1');
              let label = chipName;
              try {
                const lbl = fs.readFileSync(path.join(dir, `temp${idx}_label`), 'utf8').trim();
                if (lbl) label = `${chipName}:${lbl}`;
              } catch {
                // optional label
              }
              const priority = PREFERRED_THERMAL_RE.test(label) ? 0 : 2;
              candidates.push({ tempC, source: label, priority });
              break;
            } catch {
              // unreadable sensor
            }
          }
        } catch {
          // ignore
        }
      }
    }
  } catch {
    // ignore
  }

  if (candidates.length > 0) {
    candidates.sort((a, b) => a.priority - b.priority);
    return { tempC: candidates[0].tempC, source: candidates[0].source };
  }

  // 3. Raspberry Pi vcgencmd fallback (only if binary exists)
  for (const bin of ['/usr/bin/vcgencmd', '/opt/vc/bin/vcgencmd']) {
    if (fs.existsSync(bin)) {
      try {
        const out = execFileSync(bin, ['measure_temp'], {
          encoding: 'utf8',
          timeout: 1000,
          stdio: ['ignore', 'pipe', 'ignore'],
        });
        const match = out.match(/temp=([0-9.]+)'C/i);
        if (match) {
          const tempC = parseTempRaw(match[1]);
          if (tempC !== null) {
            return { tempC, source: 'vcgencmd' };
          }
        }
      } catch {
        // ignore
      }
    }
  }

  return { tempC: null, source: null };
}

function readMemoryMetrics(): SystemHealthMetrics['memory'] {
  try {
    const content = fs.readFileSync('/proc/meminfo', 'utf8');
    const values = new Map<string, number>();
    for (const line of content.split('\n')) {
      const match = line.match(/^([A-Za-z0-9_()]+):\s+(\d+)\s*kB/);
      if (match) {
        values.set(match[1], Number.parseInt(match[2], 10) * 1024);
      }
    }
    const totalBytes = values.get('MemTotal') ?? os.totalmem();
    const availableBytes =
      values.get('MemAvailable') ??
      ((values.get('MemFree') ?? 0) +
        (values.get('Buffers') ?? 0) +
        (values.get('Cached') ?? 0) +
        (values.get('SReclaimable') ?? 0));
    const freeBytes = Math.min(totalBytes, Math.max(0, availableBytes));
    const usedBytes = Math.max(0, totalBytes - freeBytes);
    const usedPct = totalBytes > 0 ? round1((usedBytes / totalBytes) * 100) : 0;
    return { totalBytes, usedBytes, freeBytes, usedPct };
  } catch {
    const totalBytes = os.totalmem();
    const freeBytes = os.freemem();
    const usedBytes = Math.max(0, totalBytes - freeBytes);
    const usedPct = totalBytes > 0 ? round1((usedBytes / totalBytes) * 100) : 0;
    return { totalBytes, usedBytes, freeBytes, usedPct };
  }
}

function readDiskMetrics(mountPoint = '/'): SystemHealthMetrics['disk'] {
  try {
    if (typeof fs.statfsSync === 'function') {
      const stat = fs.statfsSync(mountPoint);
      const blockSize = Number(stat.bsize) || 4096;
      const totalBytes = Number(stat.blocks) * blockSize;
      const freeBytes = Number(stat.bavail) * blockSize;
      const bfreeBytes = Number(stat.bfree) * blockSize;
      const usedBytes = Math.max(0, totalBytes - bfreeBytes);
      const effectiveTotal = usedBytes + freeBytes;
      const usedPct = effectiveTotal > 0 ? round1((usedBytes / effectiveTotal) * 100) : 0;
      return {
        mountPoint,
        totalBytes,
        usedBytes,
        freeBytes,
        usedPct,
      };
    }
  } catch {
    // fallback to df below
  }

  try {
    const out = execFileSync('df', ['-B1', '--output=size,used,avail', mountPoint], {
      encoding: 'utf8',
      timeout: 2000,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const lines = out.trim().split('\n');
    const dataLine = lines[lines.length - 1]?.trim();
    if (dataLine) {
      const [sizeStr, usedStr, availStr] = dataLine.split(/\s+/);
      const totalBytes = Number.parseInt(sizeStr ?? '0', 10) || 0;
      const usedBytes = Number.parseInt(usedStr ?? '0', 10) || 0;
      const freeBytes = Number.parseInt(availStr ?? '0', 10) || 0;
      const denom = usedBytes + freeBytes || totalBytes;
      const usedPct = denom > 0 ? round1((usedBytes / denom) * 100) : 0;
      return { mountPoint, totalBytes, usedBytes, freeBytes, usedPct };
    }
  } catch {
    // ignore
  }

  return {
    mountPoint,
    totalBytes: 0,
    usedBytes: 0,
    freeBytes: 0,
    usedPct: 0,
  };
}

function readNetworkTotals(): NetBytesSample {
  try {
    const content = fs.readFileSync('/proc/net/dev', 'utf8');
    const lines = content.split('\n').slice(2);
    const parsed: Array<{ iface: string; rx: number; tx: number; isVirtual: boolean }> = [];

    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line || !line.includes(':')) continue;
      const [ifaceRaw, rest] = line.split(':');
      const iface = ifaceRaw.trim();
      if (!iface || iface === 'lo') continue;
      const cols = rest.trim().split(/\s+/);
      if (cols.length < 10) continue;
      const rx = Number.parseFloat(cols[0] ?? '0');
      const tx = Number.parseFloat(cols[8] ?? '0');
      if (!Number.isFinite(rx) || !Number.isFinite(tx)) continue;
      parsed.push({
        iface,
        rx,
        tx,
        isVirtual: VIRTUAL_IFACE_RE.test(iface),
      });
    }

    const physical = parsed.filter((entry) => !entry.isVirtual);
    const selected = physical.length > 0 ? physical : parsed;
    if (selected.length === 0) {
      return { rxBytes: 0, txBytes: 0, interfaceName: null };
    }

    let rxBytes = 0;
    let txBytes = 0;
    let primary = selected[0];
    for (const entry of selected) {
      rxBytes += entry.rx;
      txBytes += entry.tx;
      if (entry.rx + entry.tx > primary.rx + primary.tx) {
        primary = entry;
      }
    }

    return {
      rxBytes,
      txBytes,
      interfaceName: primary.iface,
    };
  } catch {
    return { rxBytes: 0, txBytes: 0, interfaceName: null };
  }
}

// Module-level delta state seeded on startup so the first HTTP request already has a real sample delta
let prevCpuSample: CpuTimesSample | null = readCpuTimes();
let prevNetSample: NetBytesSample = readNetworkTotals();
let prevSampleTs: number = Date.now();
let cachedMetrics: SystemHealthMetrics | null = null;
let cachedAtTs = 0;

const MIN_SAMPLE_INTERVAL_MS = 1000;

export function collectSystemHealth(): SystemHealthMetrics {
  const now = Date.now();
  if (cachedMetrics && now - cachedAtTs < MIN_SAMPLE_INTERVAL_MS) {
    return cachedMetrics;
  }

  const elapsedSec = Math.max(0.25, (now - prevSampleTs) / 1000);
  const cores = Math.max(1, os.cpus().length || 1);
  const [load1, load5, load15] = os.loadavg();

  // CPU utilization from /proc/stat delta
  const currCpu = readCpuTimes();
  let usagePct = round1(Math.min(100, Math.max(0, (load1 / cores) * 100)));
  if (currCpu && prevCpuSample) {
    const deltaTotal = currCpu.total - prevCpuSample.total;
    const deltaIdle = currCpu.idle - prevCpuSample.idle;
    if (deltaTotal > 0) {
      usagePct = round1(Math.min(100, Math.max(0, ((deltaTotal - deltaIdle) / deltaTotal) * 100)));
    }
  }
  if (currCpu) {
    prevCpuSample = currCpu;
  }

  const { tempC, source: tempSource } = readCpuTemperature();
  const memory = readMemoryMetrics();
  const disk = readDiskMetrics('/');

  // Network throughput from /proc/net/dev delta
  const currNet = readNetworkTotals();
  const deltaRx = Math.max(0, currNet.rxBytes - prevNetSample.rxBytes);
  const deltaTx = Math.max(0, currNet.txBytes - prevNetSample.txBytes);
  const rxBytesPerSec = Math.round(deltaRx / elapsedSec);
  const txBytesPerSec = Math.round(deltaTx / elapsedSec);
  prevNetSample = currNet;
  prevSampleTs = now;

  cachedMetrics = {
    sampledAt: new Date(now).toISOString(),
    uptimeSec: Math.floor(os.uptime()),
    cpu: {
      usagePct,
      loadAvg1m: round2(load1),
      loadAvg5m: round2(load5),
      loadAvg15m: round2(load15),
      cores,
      tempC,
      tempSource,
    },
    memory,
    disk,
    network: {
      interfaceName: currNet.interfaceName,
      rxBytesPerSec,
      txBytesPerSec,
      totalBytesPerSec: rxBytesPerSec + txBytesPerSec,
      totalRxBytes: currNet.rxBytes,
      totalTxBytes: currNet.txBytes,
    },
  };
  cachedAtTs = now;
  return cachedMetrics;
}
