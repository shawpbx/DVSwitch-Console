import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Clock,
  Play,
  Plus,
  Radio,
  RefreshCw,
  RotateCw,
  Settings2,
  Square,
  TerminalSquare,
  Users,
} from 'lucide-react';
import type {
  HostEnvironment,
  ReflectorDashboardItem,
  ReflectorDashboardResponse,
  ReflectorInstance,
  ReflectorType,
  ServiceUnit,
} from '../types/dvswitch';
import { getReflectorServiceUnit } from '../lib/generators';
import { authFetch } from '../lib/auth';

interface ReflectorsDashboardViewProps {
  host: HostEnvironment;
  reflectors: ReflectorInstance[];
  services: ServiceUnit[];
  dvReflectorsInstalled: boolean;
  onSelectReflector: (id: string) => void;
  onCreateNewReflector: () => void;
  onServiceAction: (unit: string, action: 'start' | 'stop' | 'restart') => Promise<void>;
  onOpenInstaller: () => void;
}

const TYPE_ACCENT: Record<ReflectorType, string> = {
  YSF: 'text-[#38BDF8]',
  P25: 'text-[#A78BFA]',
  NXDN: 'text-[#34D399]',
};

function formatUptime(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) return '—';
  const d = Math.floor(sec / 86400);
  const h = Math.floor((sec % 86400) / 3600);
  const m = Math.floor((sec % 3600) / 60);
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m}m`;
  return `${Math.max(1, m)}m`;
}

function formatClock(iso: string | null): string {
  if (!iso) return '—';
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return iso;
  return new Date(ms).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function getReflectorDetailText(ref: ReflectorInstance): string {
  if (ref.type === 'YSF') {
    return ref.ysfName ? ref.ysfName : 'YSF Room';
  }
  if (ref.type === 'P25') {
    return `TG ${ref.localHostNumber || '10100'}`;
  }
  return `TG ${ref.nxdnTg || '65000'}`;
}

export function ReflectorsDashboardView({
  host,
  reflectors,
  services,
  dvReflectorsInstalled,
  onSelectReflector,
  onCreateNewReflector,
  onServiceAction,
  onOpenInstaller,
}: ReflectorsDashboardViewProps) {
  const [dashboard, setDashboard] = useState<ReflectorDashboardResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [typeFilter, setTypeFilter] = useState<'ALL' | ReflectorType>('ALL');
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [busyUnit, setBusyUnit] = useState<string | null>(null);

  const fetchDashboard = useCallback(async (isInitial = false) => {
    if (isInitial) setLoading(true);
    else setRefreshing(true);
    try {
      const res = await authFetch('/api/reflectors/dashboard', { cache: 'no-store' });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const data = (await res.json()) as ReflectorDashboardResponse;
      setDashboard(data);
      setError(null);
    } catch (err) {
      setError(`Unable to load reflectors dashboard: ${(err as Error).message}`);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void fetchDashboard(true);
  }, [fetchDashboard, reflectors.length]);

  useEffect(() => {
    if (!autoRefresh) return;
    const timer = window.setInterval(() => {
      void fetchDashboard(false);
    }, 5000);
    return () => window.clearInterval(timer);
  }, [autoRefresh, fetchDashboard]);

  // Fallback items constructed from snapshot if initial fetch is still in flight
  const items: ReflectorDashboardItem[] = useMemo(() => {
    if (dashboard) return dashboard.items;
    return reflectors.map((ref) => {
      const unit = getReflectorServiceUnit(ref);
      const svc = services.find((s) => s.unit === unit);
      return {
        reflector: ref,
        serviceUnit: unit,
        serviceStatus: svc?.status ?? 'stopped',
        subState: svc?.subState,
        pid: svc?.pid ?? null,
        binaryInstalled: dvReflectorsInstalled,
        diagnostic: null,
        uptimeSec: svc?.uptimeSec ?? 0,
        logFile: null,
        connectedClients: [],
        activeTransmission: null,
        lastHeard: [],
      };
    });
  }, [dashboard, reflectors, services, dvReflectorsInstalled]);

  const filteredItems = useMemo(
    () =>
      typeFilter === 'ALL'
        ? items
        : items.filter((item) => item.reflector.type === typeFilter),
    [items, typeFilter]
  );

  const connectedRows = useMemo(() => {
    return filteredItems.flatMap((item) =>
      item.connectedClients.map((client) => ({
        key: `${item.reflector.id}-${client.callsign}-${client.address}-${client.port ?? ''}`,
        reflector: item.reflector,
        client,
      }))
    );
  }, [filteredItems]);

  const filteredHeard = useMemo(() => {
    const base = dashboard?.recentHeard ?? [];
    return typeFilter === 'ALL'
      ? base
      : base.filter((entry) => entry.reflectorType === typeFilter);
  }, [dashboard, typeFilter]);

  const counts = useMemo(() => {
    const ysf = items.filter((i) => i.reflector.type === 'YSF').length;
    const p25 = items.filter((i) => i.reflector.type === 'P25').length;
    const nxdn = items.filter((i) => i.reflector.type === 'NXDN').length;
    const running = filteredItems.filter((i) => i.serviceStatus === 'running').length;
    const activeTx = filteredItems.filter((i) => Boolean(i.activeTransmission)).length;
    return {
      ysf,
      p25,
      nxdn,
      total: filteredItems.length,
      running,
      connected: connectedRows.length,
      activeTx,
    };
  }, [items, filteredItems, connectedRows.length]);

  const handleCardServiceAction = async (
    unit: string,
    action: 'start' | 'stop' | 'restart'
  ) => {
    setBusyUnit(`${unit}:${action}`);
    try {
      await onServiceAction(unit, action);
      await fetchDashboard(false);
    } finally {
      setBusyUnit(null);
    }
  };

  return (
    <div className="space-y-6">
      {!dvReflectorsInstalled && (
        <div className="rounded-md border border-[#F59E0B]/40 bg-[#1F170A] px-4 py-3.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 min-w-0">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#F59E0B]" />
            <div className="text-xs text-[#FDE68A]">
              <div className="font-semibold text-[#FEF3C7]">
                DVReflectors Suite (YSF / P25 / NXDN) is not installed on this host yet
              </div>
              <p className="mt-0.5 text-[#FCD34D]/85">
                Install the grouped <span className="font-mono">DVReflectors Suite</span> from{' '}
                <span className="font-mono">Systems Installer</span> to start reflector services and monitor live stations.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onOpenInstaller}
            className="inline-flex items-center gap-1.5 rounded-md border border-[#F59E0B]/60 bg-[#2A1E0C] px-3 py-1.5 text-xs font-medium text-[#FEF3C7] hover:border-[#F59E0B] whitespace-nowrap shrink-0 cursor-pointer"
          >
            <TerminalSquare className="h-3.5 w-3.5" />
            <span>Open Systems Installer</span>
          </button>
        </div>
      )}

      {/* Top Controls Bar */}
      <section className="rounded-md border border-[#222B38] bg-[#11161D] p-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2.5">
              <Activity className="h-4 w-4 shrink-0 text-[#38BDF8]" />
              <h2 className="text-base font-semibold text-[#EEF2F6]">Reflectors Dashboard</h2>
            </div>
            <div className="mt-1 font-mono text-xs text-[#94A3B8] tabular-nums">
              {host.mode === 'live-debian' ? 'Live Host Telemetry' : 'Workbench Mode'} ·{' '}
              Updated {dashboard ? formatClock(dashboard.checkedAt) : '—'} ·{' '}
              {autoRefresh ? 'Auto-refresh 5s' : 'Auto-refresh paused'}
              {dashboard?.scannedLogFiles ? ` · ${dashboard.scannedLogFiles.length} log files scanned` : ''}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {/* Protocol Filter */}
            <div className="inline-flex items-center rounded-md border border-[#222B38] bg-[#0B0F14] divide-x divide-[#222B38]">
              {(['ALL', 'YSF', 'P25', 'NXDN'] as const).map((tab) => {
                const active = typeFilter === tab;
                return (
                  <button
                    key={tab}
                    type="button"
                    onClick={() => setTypeFilter(tab)}
                    className={`px-2.5 py-1.5 font-mono text-[11px] font-medium transition-colors cursor-pointer ${
                      active
                        ? 'bg-[#17202D] text-[#38BDF8]'
                        : 'text-[#94A3B8] hover:text-[#EEF2F6]'
                    }`}
                  >
                    {tab === 'ALL' ? 'All' : tab}
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              onClick={() => setAutoRefresh((v) => !v)}
              className={`rounded-md border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                autoRefresh
                  ? 'border-[#22C55E]/40 bg-[#0D2118] text-[#86EFAC]'
                  : 'border-[#222B38] bg-[#0B0F14] text-[#94A3B8] hover:text-[#EEF2F6]'
              }`}
            >
              {autoRefresh ? 'Live 5s' : 'Paused'}
            </button>

            <button
              type="button"
              disabled={refreshing}
              onClick={() => void fetchDashboard(false)}
              className="inline-flex items-center gap-1.5 rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-1.5 text-xs font-medium text-[#CBD5E1] hover:border-[#38BDF8] disabled:opacity-40 whitespace-nowrap cursor-pointer"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin text-[#38BDF8]' : ''}`} />
              <span>Refresh</span>
            </button>

            <button
              type="button"
              onClick={onCreateNewReflector}
              className="inline-flex items-center gap-1.5 rounded-md bg-[#0284C7] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#0369A1] whitespace-nowrap cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>New Reflector</span>
            </button>
          </div>
        </div>

        {error && (
          <div className="mt-4 rounded-md border border-[#DC2626]/50 bg-[#261114] px-3.5 py-2 text-xs text-[#FCA5A5]">
            {error}
          </div>
        )}
      </section>

      {/* KPI Summary Strip */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <div className="rounded-md border border-[#222B38] bg-[#11161D] p-4">
          <div className="text-[11px] font-medium uppercase tracking-wider text-[#64748B]">
            Configured Reflectors
          </div>
          <div className="mt-2 font-mono text-2xl font-semibold text-[#EEF2F6] tabular-nums">
            {counts.total}
          </div>
          <div className="mt-1 font-mono text-[11px] text-[#94A3B8] tabular-nums">
            YSF {counts.ysf} · P25 {counts.p25} · NXDN {counts.nxdn}
          </div>
        </div>

        <div className="rounded-md border border-[#222B38] bg-[#11161D] p-4">
          <div className="text-[11px] font-medium uppercase tracking-wider text-[#64748B]">
            Running Daemons
          </div>
          <div className="mt-2 flex items-baseline gap-1.5 font-mono tabular-nums">
            <span
              className={`text-2xl font-semibold ${
                counts.running > 0 ? 'text-[#22C55E]' : 'text-[#94A3B8]'
              }`}
            >
              {counts.running}
            </span>
            <span className="text-xs text-[#64748B]">/ {counts.total}</span>
          </div>
          <div className="mt-1 font-mono text-[11px] text-[#94A3B8]">
            {counts.running === counts.total && counts.total > 0
              ? 'All instances online'
              : `${counts.total - counts.running} stopped`}
          </div>
        </div>

        <div className="rounded-md border border-[#222B38] bg-[#11161D] p-4">
          <div className="text-[11px] font-medium uppercase tracking-wider text-[#64748B]">
            Connected Stations
          </div>
          <div className="mt-2 font-mono text-2xl font-semibold text-[#38BDF8] tabular-nums">
            {counts.connected}
          </div>
          <div className="mt-1 font-mono text-[11px] text-[#94A3B8]">
            Linked repeaters &amp; hotspots
          </div>
        </div>

        <div className="rounded-md border border-[#222B38] bg-[#11161D] p-4">
          <div className="text-[11px] font-medium uppercase tracking-wider text-[#64748B]">
            Active Voice Streams
          </div>
          <div
            className={`mt-2 font-mono text-2xl font-semibold tabular-nums ${
              counts.activeTx > 0 ? 'text-[#22C55E]' : 'text-[#94A3B8]'
            }`}
          >
            {counts.activeTx}
          </div>
          <div className="mt-1 font-mono text-[11px] text-[#94A3B8] truncate">
            {counts.activeTx > 0
              ? filteredItems
                  .filter((i) => i.activeTransmission)
                  .map((i) => i.activeTransmission!.callsign)
                  .join(', ')
              : 'All channels idle'}
          </div>
        </div>
      </div>

      {/* Reflector Fleet Cards */}
      <section className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-[#94A3B8]">
            Reflector Instances ({filteredItems.length})
          </h3>
          {loading && <span className="font-mono text-[11px] text-[#64748B]">Loading...</span>}
        </div>

        {filteredItems.length === 0 ? (
          <div className="rounded-md border border-[#222B38] bg-[#11161D] p-8 text-center space-y-3">
            <Radio className="mx-auto h-6 w-6 text-[#64748B]" />
            <div className="text-sm font-medium text-[#EEF2F6]">
              No {typeFilter === 'ALL' ? '' : `${typeFilter} `}Reflectors Configured
            </div>
            <p className="text-xs text-[#94A3B8]">
              Create a reflector instance to start hosting YSF, P25, or NXDN stations on this server.
            </p>
            <button
              type="button"
              onClick={onCreateNewReflector}
              className="inline-flex items-center gap-1.5 rounded-md bg-[#0284C7] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[#0369A1] cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Add Reflector</span>
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
            {filteredItems.map((item) => {
              const {
                reflector: ref,
                serviceStatus,
                subState,
                pid,
                binaryInstalled,
                diagnostic,
                serviceUnit,
                uptimeSec,
                logFile,
                connectedClients,
                activeTransmission,
              } = item;
              const isBinInstalled = binaryInstalled !== false && dvReflectorsInstalled;
              const dotClass =
                serviceStatus === 'running'
                  ? 'bg-[#22C55E]'
                  : serviceStatus === 'restarting'
                  ? 'bg-[#F59E0B]'
                  : serviceStatus === 'error'
                  ? 'bg-[#EF4444]'
                  : 'bg-[#475569]';
              const statusLabel =
                serviceStatus === 'running'
                  ? 'Running'
                  : serviceStatus === 'restarting'
                  ? 'Restarting'
                  : serviceStatus === 'error'
                  ? subState === 'auto-restart'
                    ? 'Crash Loop'
                    : 'Error'
                  : 'Stopped';

              return (
                <div
                  key={ref.id}
                  className={`rounded-md border bg-[#11161D] p-4 flex flex-col justify-between gap-3 ${
                    activeTransmission
                      ? 'border-[#22C55E]/60'
                      : serviceStatus === 'error'
                      ? 'border-[#EF4444]/40'
                      : 'border-[#222B38]'
                  }`}
                >
                  <div className="space-y-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <button
                        type="button"
                        disabled={Boolean(item.logOnly)}
                        onClick={() => {
                          if (!item.logOnly) onSelectReflector(ref.id);
                        }}
                        className={`min-w-0 text-left ${item.logOnly ? 'cursor-default' : 'group cursor-pointer'}`}
                      >
                        <div className="text-sm font-semibold text-[#EEF2F6] group-hover:text-[#38BDF8] truncate">
                          {ref.label}
                        </div>
                        <div className="mt-0.5 font-mono text-[11px] text-[#94A3B8] tabular-nums truncate">
                          <span className={TYPE_ACCENT[ref.type]}>{ref.type}</span>
                          {item.logOnly ? (
                            <> · {ref.fileRoot}</>
                          ) : (
                            <>
                              {' '}· UDP {ref.port} · {getReflectorDetailText(ref)}
                            </>
                          )}
                        </div>
                      </button>

                      <span className="inline-flex items-center gap-1.5 font-mono text-[11px] text-[#CBD5E1] whitespace-nowrap shrink-0">
                        <span className={`h-2 w-2 rounded-full ${dotClass}`} />
                        <span>{statusLabel}</span>
                      </span>
                    </div>

                    {/* Live Activity / Stats Row */}
                    <div
                      className={`rounded border px-3 py-2 font-mono text-[11px] tabular-nums ${
                        activeTransmission
                          ? 'border-[#22C55E]/40 bg-[#0D2118] text-[#86EFAC]'
                          : 'border-[#1E2734] bg-[#0B0F14] text-[#94A3B8]'
                      }`}
                    >
                      {activeTransmission ? (
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-[#DCFCE7] truncate">
                            TX · {activeTransmission.callsign}
                            {activeTransmission.gateway ? ` via ${activeTransmission.gateway}` : ''}
                          </span>
                          <span className="text-[#86EFAC] shrink-0">ACTIVE</span>
                        </div>
                      ) : (
                        <div className="flex items-center justify-between gap-2">
                          <span>
                            {connectedClients.length}{' '}
                            {connectedClients.length === 1 ? 'station' : 'stations'}
                          </span>
                          <span>
                            {serviceStatus === 'running' && pid
                              ? `PID ${pid} · ${formatUptime(uptimeSec)}`
                              : `Uptime ${formatUptime(uptimeSec)}`}
                          </span>
                        </div>
                      )}
                    </div>

                    {diagnostic && (
                      <div
                        title={diagnostic}
                        className="rounded border border-[#EF4444]/35 bg-[#261114] px-2.5 py-1.5 font-mono text-[10.5px] text-[#FCA5A5] break-words"
                      >
                        {diagnostic}
                      </div>
                    )}

                    <div className="space-y-0.5 font-mono text-[10.5px] text-[#64748B]">
                      <div className="truncate">
                        {item.logOnly
                          ? `Discovered log source · ${ref.fileRoot}`
                          : `${serviceUnit} · Boot ${ref.enableAtBoot ? 'enabled' : 'disabled'}`}
                      </div>
                      <div
                        className="truncate"
                        title={logFile || `No log file found in ${ref.filePath}`}
                      >
                        {logFile ? `Log: ${logFile}` : `No log file yet (${ref.filePath})`}
                      </div>
                    </div>
                  </div>

                  {/* Card Footer Controls */}
                  <div className="flex items-center justify-between gap-2 border-t border-[#1E2734] pt-3">
                    {item.logOnly ? (
                      <span className="font-mono text-[10.5px] text-[#64748B]">
                        Read-only log monitor
                      </span>
                    ) : isBinInstalled ? (
                      <div className="inline-flex items-center rounded border border-[#222B38] bg-[#0B0F14] divide-x divide-[#222B38]">
                        <button
                          type="button"
                          disabled={busyUnit !== null}
                          title={`Start ${serviceUnit}`}
                          onClick={() => void handleCardServiceAction(serviceUnit, 'start')}
                          className="px-2 py-1 text-[11px] text-[#CBD5E1] hover:text-[#22C55E] disabled:opacity-40 cursor-pointer"
                        >
                          <Play className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          disabled={busyUnit !== null}
                          title={`Restart ${serviceUnit}`}
                          onClick={() => void handleCardServiceAction(serviceUnit, 'restart')}
                          className="px-2 py-1 text-[11px] text-[#CBD5E1] hover:text-[#38BDF8] disabled:opacity-40 cursor-pointer"
                        >
                          <RotateCw
                            className={`h-3 w-3 ${
                              busyUnit === `${serviceUnit}:restart` ? 'animate-spin' : ''
                            }`}
                          />
                        </button>
                        <button
                          type="button"
                          disabled={busyUnit !== null}
                          title={`Stop ${serviceUnit}`}
                          onClick={() => void handleCardServiceAction(serviceUnit, 'stop')}
                          className="px-2 py-1 text-[11px] text-[#CBD5E1] hover:text-[#FCA5A5] disabled:opacity-40 cursor-pointer"
                        >
                          <Square className="h-3 w-3" />
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={onOpenInstaller}
                        className="font-mono text-[10.5px] text-[#F59E0B] hover:text-[#FDE68A] cursor-pointer"
                      >
                        Binary not installed · Install
                      </button>
                    )}

                    {!item.logOnly && (
                      <button
                        type="button"
                        onClick={() => onSelectReflector(ref.id)}
                        className="inline-flex items-center gap-1.5 rounded border border-[#222B38] bg-[#181F29] px-2.5 py-1 text-[11px] font-medium text-[#EEF2F6] hover:border-[#38BDF8] whitespace-nowrap cursor-pointer"
                      >
                        <Settings2 className="h-3 w-3 text-[#38BDF8]" />
                        <span>Configure</span>
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Bottom Split: Connected Stations & Last Heard */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12 items-start">
        {/* Connected Stations Table */}
        <section className="xl:col-span-5 rounded-md border border-[#222B38] bg-[#11161D] overflow-hidden">
          <div className="flex items-center justify-between gap-2 border-b border-[#222B38] px-4 py-3">
            <div className="flex items-center gap-2 min-w-0">
              <Users className="h-4 w-4 shrink-0 text-[#38BDF8]" />
              <h3 className="text-xs font-semibold text-[#EEF2F6] truncate">
                Connected Stations ({connectedRows.length})
              </h3>
            </div>
            <span className="font-mono text-[11px] text-[#64748B]">
              {typeFilter === 'ALL' ? 'All reflectors' : `${typeFilter} only`}
            </span>
          </div>

          <div className="max-h-80 overflow-auto">
            {connectedRows.length > 0 ? (
              <table className="w-full text-left font-mono text-[11.5px]">
                <thead className="border-b border-[#1E2734] bg-[#0B0F14] text-[#64748B]">
                  <tr>
                    <th className="px-4 py-2 font-medium">Station</th>
                    <th className="px-4 py-2 font-medium">Reflector</th>
                    <th className="px-4 py-2 font-medium">Endpoint</th>
                    <th className="px-4 py-2 font-medium">Since</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1A222E] text-[#CBD5E1]">
                  {connectedRows.map(({ key, reflector, client }) => (
                    <tr key={key} className="hover:bg-[#141B24]">
                      <td className="px-4 py-2 font-semibold text-[#EEF2F6] whitespace-nowrap">
                        <span className="inline-flex items-center gap-1.5">
                          <span
                            className={`h-1.5 w-1.5 rounded-full ${
                              client.status === 'active' ? 'bg-[#22C55E]' : 'bg-[#38BDF8]'
                            }`}
                          />
                          <span>{client.callsign}</span>
                        </span>
                      </td>
                      <td className="px-4 py-2 truncate max-w-[140px]">
                        <button
                          type="button"
                          onClick={() => onSelectReflector(reflector.id)}
                          className="text-left hover:text-[#38BDF8] cursor-pointer truncate"
                        >
                          <span className={TYPE_ACCENT[reflector.type]}>{reflector.type}</span>{' '}
                          <span className="text-[#94A3B8]">{reflector.port}</span>
                        </button>
                      </td>
                      <td className="px-4 py-2 tabular-nums text-[#94A3B8] whitespace-nowrap">
                        {client.address}
                        {client.port ? `:${client.port}` : ''}
                      </td>
                      <td className="px-4 py-2 tabular-nums text-[#64748B] whitespace-nowrap">
                        {formatClock(client.connectedSince || client.lastSeen)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <div className="px-4 py-8 text-center text-xs text-[#64748B]">
                {host.mode === 'live-debian'
                  ? 'No repeaters or hotspots are currently linked to the selected reflectors.'
                  : 'Connected repeaters and hotspots appear automatically on live Debian 13 hosts.'}
              </div>
            )}
          </div>
        </section>

        {/* Last Heard Activity Table */}
        <section className="xl:col-span-7 rounded-md border border-[#222B38] bg-[#11161D] overflow-hidden">
          <div className="flex items-center justify-between gap-2 border-b border-[#222B38] px-4 py-3">
            <div className="flex items-center gap-2 min-w-0">
              <Clock className="h-4 w-4 shrink-0 text-[#94A3B8]" />
              <h3 className="text-xs font-semibold text-[#EEF2F6] truncate">
                Last Heard Activity ({filteredHeard.length})
              </h3>
            </div>
            <span className="font-mono text-[11px] text-[#64748B]">
              Most recent transmissions
            </span>
          </div>

          <div className="max-h-80 overflow-auto">
            {filteredHeard.length > 0 ? (
              <table className="w-full text-left font-mono text-[11.5px]">
                <thead className="border-b border-[#1E2734] bg-[#0B0F14] text-[#64748B]">
                  <tr>
                    <th className="px-4 py-2 font-medium">Time</th>
                    <th className="px-4 py-2 font-medium">Callsign</th>
                    <th className="px-4 py-2 font-medium">Gateway</th>
                    <th className="px-4 py-2 font-medium">Reflector</th>
                    <th className="px-4 py-2 font-medium text-right">Duration</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1A222E] text-[#CBD5E1]">
                  {filteredHeard.map((entry) => (
                    <tr
                      key={entry.id}
                      className={entry.active ? 'bg-[#0D2118]/70' : 'hover:bg-[#141B24]'}
                    >
                      <td className="px-4 py-2 tabular-nums text-[#94A3B8] whitespace-nowrap">
                        {formatClock(entry.startedAt)}
                      </td>
                      <td className="px-4 py-2 font-semibold text-[#EEF2F6] whitespace-nowrap">
                        {entry.callsign}
                      </td>
                      <td className="px-4 py-2 text-[#94A3B8] whitespace-nowrap">
                        {entry.gateway || '—'}
                      </td>
                      <td className="px-4 py-2 truncate max-w-[180px]">
                        <button
                          type="button"
                          onClick={() => onSelectReflector(entry.reflectorId)}
                          className="hover:text-[#38BDF8] cursor-pointer truncate"
                        >
                          <span className={TYPE_ACCENT[entry.reflectorType]}>
                            {entry.reflectorType}
                          </span>{' '}
                          <span className="text-[#CBD5E1]">{entry.reflectorLabel}</span>
                        </button>
                      </td>
                      <td className="px-4 py-2 text-right tabular-nums whitespace-nowrap">
                        {entry.active ? (
                          <span className="font-semibold text-[#22C55E]">TX LIVE</span>
                        ) : entry.durationSec !== null ? (
                          <span className="text-[#94A3B8]">{entry.durationSec.toFixed(1)}s</span>
                        ) : (
                          <span className="text-[#64748B]">—</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <div className="px-4 py-8 text-center text-xs text-[#64748B]">
                {host.mode === 'live-debian'
                  ? 'No recent transmissions parsed from reflector logs yet.'
                  : 'Last heard reflector transmissions appear automatically from /var/log/*Reflector logs on Debian 13.'}
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
