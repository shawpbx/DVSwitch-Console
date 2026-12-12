import { useEffect, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Clock,
  Cpu,
  HardDrive,
  MemoryStick,
  Network,
  Thermometer,
} from 'lucide-react';
import type { SystemHealthMetrics } from '../types/dvswitch';
import { authFetch } from '../lib/auth';

const POLL_INTERVAL_MS = 3000;

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let value = bytes;
  let unitIndex = 0;
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }
  const decimals = unitIndex >= 3 ? 1 : unitIndex === 2 ? 0 : 0;
  return `${value.toFixed(decimals)} ${units[unitIndex]}`;
}

function formatRate(bytesPerSec: number): string {
  if (!Number.isFinite(bytesPerSec) || bytesPerSec <= 0) return '0 B/s';
  if (bytesPerSec < 1024) return `${Math.round(bytesPerSec)} B/s`;
  const kb = bytesPerSec / 1024;
  if (kb < 1024) return `${kb >= 100 ? kb.toFixed(0) : kb.toFixed(1)} KB/s`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb >= 100 ? mb.toFixed(0) : mb.toFixed(1)} MB/s`;
  const gb = mb / 1024;
  return `${gb.toFixed(2)} GB/s`;
}

function formatUptime(uptimeSec: number): string {
  if (!Number.isFinite(uptimeSec) || uptimeSec < 0) return '0m';
  const totalSec = Math.floor(uptimeSec);
  const days = Math.floor(totalSec / 86400);
  const hours = Math.floor((totalSec % 86400) / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  if (days > 0) return `${days}d ${hours}h ${mins}m`;
  if (hours > 0) return `${hours}h ${mins}m`;
  return `${mins}m`;
}

function getUsageTextClass(pct: number): string {
  if (pct >= 90) return 'text-[#F87171]';
  if (pct >= 75) return 'text-[#FBBF24]';
  return 'text-[#EEF2F6]';
}

function getUsageBarClass(pct: number): string {
  if (pct >= 90) return 'bg-[#EF4444]';
  if (pct >= 75) return 'bg-[#F59E0B]';
  return 'bg-[#38BDF8]';
}

function getTempTextClass(tempC: number | null): string {
  if (tempC === null) return 'text-[#64748B]';
  if (tempC >= 80) return 'text-[#F87171]';
  if (tempC >= 65) return 'text-[#FBBF24]';
  return 'text-[#4ADE80]';
}

function MiniBar({ pct }: { pct: number }) {
  const clamped = Math.min(100, Math.max(0, pct));
  return (
    <span
      aria-hidden="true"
      className="hidden sm:inline-block h-1.5 w-10 overflow-hidden rounded-full bg-[#1C2430] shrink-0"
    >
      <span
        className={`block h-full rounded-full transition-all duration-500 ${getUsageBarClass(clamped)}`}
        style={{ width: `${clamped}%` }}
      />
    </span>
  );
}

export function SystemHealthBar() {
  const [metrics, setMetrics] = useState<SystemHealthMetrics | null>(null);

  useEffect(() => {
    let active = true;
    let inFlight = false;

    const poll = async () => {
      if (!active || inFlight) return;
      if (typeof document !== 'undefined' && document.hidden) return;
      inFlight = true;
      try {
        const res = await authFetch('/api/system/health');
        if (!res.ok) return;
        const data = (await res.json()) as SystemHealthMetrics;
        if (active) {
          setMetrics(data);
        }
      } catch {
        // Keep last valid sample silently on transient network hiccup
      } finally {
        inFlight = false;
      }
    };

    void poll();
    const timer = window.setInterval(() => {
      void poll();
    }, POLL_INTERVAL_MS);

    const handleVisibility = () => {
      if (!document.hidden) {
        void poll();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      active = false;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, []);

  if (!metrics) {
    return (
      <div
        aria-label="System health"
        className="flex items-center gap-6 border-b border-[#1A222E] bg-[#0D1219]/80 px-6 py-1.5 text-[11px] font-mono text-[#64748B]"
      >
        <span>Loading host telemetry…</span>
      </div>
    );
  }

  const tempF =
    metrics.cpu.tempC !== null ? ((metrics.cpu.tempC * 9) / 5 + 32).toFixed(1) : null;

  const cpuTitle = [
    `CPU Load: ${metrics.cpu.usagePct.toFixed(1)}% (${metrics.cpu.cores} ${metrics.cpu.cores === 1 ? 'core' : 'cores'})`,
    `Load Avg (1m / 5m / 15m): ${metrics.cpu.loadAvg1m.toFixed(2)} / ${metrics.cpu.loadAvg5m.toFixed(2)} / ${metrics.cpu.loadAvg15m.toFixed(2)}`,
    metrics.cpu.tempC !== null
      ? `CPU Temp: ${metrics.cpu.tempC.toFixed(1)}°C (${tempF}°F)${metrics.cpu.tempSource ? ` [${metrics.cpu.tempSource}]` : ''}`
      : 'CPU Temp: Unavailable (no host thermal sensor exposed)',
  ].join('\n');

  const memTitle = [
    `Memory Used: ${formatBytes(metrics.memory.usedBytes)} (${metrics.memory.usedPct.toFixed(1)}%)`,
    `Memory Free (Available): ${formatBytes(metrics.memory.freeBytes)}`,
    `Memory Total: ${formatBytes(metrics.memory.totalBytes)}`,
  ].join('\n');

  const diskTitle = [
    `Disk (${metrics.disk.mountPoint}) Used: ${formatBytes(metrics.disk.usedBytes)} (${metrics.disk.usedPct.toFixed(1)}%)`,
    `Disk Free: ${formatBytes(metrics.disk.freeBytes)}`,
    `Disk Total: ${formatBytes(metrics.disk.totalBytes)}`,
  ].join('\n');

  const netTitle = [
    `Interface: ${metrics.network.interfaceName ?? 'None'}`,
    `Download (RX): ${formatRate(metrics.network.rxBytesPerSec)} (Total ${formatBytes(metrics.network.totalRxBytes)})`,
    `Upload (TX): ${formatRate(metrics.network.txBytesPerSec)} (Total ${formatBytes(metrics.network.totalTxBytes)})`,
  ].join('\n');

  const uptimeLabel = formatUptime(metrics.uptimeSec);

  return (
    <div
      aria-label="System health metrics"
      className="flex flex-wrap items-center justify-between gap-x-5 gap-y-1.5 border-b border-[#1A222E] bg-[#0D1219]/80 px-6 py-1.5 text-[11px] leading-none"
    >
      <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5">
        {/* CPU Load & Temperature */}
        <div
          title={cpuTitle}
          className="flex items-center gap-2 whitespace-nowrap cursor-default"
        >
          <Cpu className="h-3.5 w-3.5 text-[#38BDF8] shrink-0" />
          <span className="font-semibold uppercase tracking-wider text-[#64748B]">CPU</span>
          <span className={`font-mono font-medium tabular-nums ${getUsageTextClass(metrics.cpu.usagePct)}`}>
            {metrics.cpu.usagePct.toFixed(0)}%
          </span>
          <MiniBar pct={metrics.cpu.usagePct} />
          <span className="hidden xl:inline font-mono tabular-nums text-[#64748B]">
            ({metrics.cpu.loadAvg1m.toFixed(2)})
          </span>
          <span className="text-[#263141]" aria-hidden="true">|</span>
          <Thermometer className={`h-3.5 w-3.5 shrink-0 ${getTempTextClass(metrics.cpu.tempC)}`} />
          <span className={`font-mono font-medium tabular-nums ${getTempTextClass(metrics.cpu.tempC)}`}>
            {metrics.cpu.tempC !== null ? `${metrics.cpu.tempC.toFixed(1)}°C` : 'N/A'}
          </span>
        </div>

        {/* Memory Used / Free */}
        <div
          title={memTitle}
          className="flex items-center gap-2 whitespace-nowrap cursor-default"
        >
          <MemoryStick className="h-3.5 w-3.5 text-[#38BDF8] shrink-0" />
          <span className="font-semibold uppercase tracking-wider text-[#64748B]">RAM</span>
          <span className={`font-mono font-medium tabular-nums ${getUsageTextClass(metrics.memory.usedPct)}`}>
            {formatBytes(metrics.memory.usedBytes)}
          </span>
          <span className="font-mono text-[#64748B]">/</span>
          <span className="font-mono tabular-nums text-[#94A3B8]">
            {formatBytes(metrics.memory.freeBytes)} free
          </span>
          <MiniBar pct={metrics.memory.usedPct} />
          <span className={`font-mono tabular-nums text-[10px] ${getUsageTextClass(metrics.memory.usedPct)}`}>
            {metrics.memory.usedPct.toFixed(0)}%
          </span>
        </div>

        {/* Hard Drive Space */}
        <div
          title={diskTitle}
          className="flex items-center gap-2 whitespace-nowrap cursor-default"
        >
          <HardDrive className="h-3.5 w-3.5 text-[#38BDF8] shrink-0" />
          <span className="font-semibold uppercase tracking-wider text-[#64748B]">DISK</span>
          <span className={`font-mono font-medium tabular-nums ${getUsageTextClass(metrics.disk.usedPct)}`}>
            {formatBytes(metrics.disk.usedBytes)}
          </span>
          <span className="font-mono text-[#64748B]">/</span>
          <span className="font-mono tabular-nums text-[#94A3B8]">
            {formatBytes(metrics.disk.freeBytes)} free
          </span>
          <MiniBar pct={metrics.disk.usedPct} />
          <span className={`font-mono tabular-nums text-[10px] ${getUsageTextClass(metrics.disk.usedPct)}`}>
            {metrics.disk.usedPct.toFixed(0)}%
          </span>
        </div>

        {/* Network Load */}
        <div
          title={netTitle}
          className="flex items-center gap-2 whitespace-nowrap cursor-default"
        >
          <Network className="h-3.5 w-3.5 text-[#38BDF8] shrink-0" />
          <span className="font-semibold uppercase tracking-wider text-[#64748B]">NET</span>
          {metrics.network.interfaceName && (
            <span className="hidden xl:inline font-mono text-[10px] text-[#64748B]">
              {metrics.network.interfaceName}
            </span>
          )}
          <span className="inline-flex items-center gap-0.5 font-mono tabular-nums text-[#38BDF8]">
            <ArrowDown className="h-3 w-3" />
            {formatRate(metrics.network.rxBytesPerSec)}
          </span>
          <span className="inline-flex items-center gap-0.5 font-mono tabular-nums text-[#4ADE80]">
            <ArrowUp className="h-3 w-3" />
            {formatRate(metrics.network.txBytesPerSec)}
          </span>
        </div>

        {/* Host Uptime */}
        <div
          title={`System Uptime: ${uptimeLabel} (${Math.floor(metrics.uptimeSec).toLocaleString()}s)`}
          className="flex items-center gap-1.5 whitespace-nowrap cursor-default"
        >
          <Clock className="h-3.5 w-3.5 text-[#38BDF8] shrink-0" />
          <span className="font-semibold uppercase tracking-wider text-[#64748B]">UPTIME</span>
          <span className="font-mono font-medium tabular-nums text-[#CBD5E1]">
            {uptimeLabel}
          </span>
        </div>
      </div>
    </div>
  );
}
