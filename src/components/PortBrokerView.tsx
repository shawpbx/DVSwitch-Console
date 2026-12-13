import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import type {
  PortBrokerAllocateResult,
  PortBrokerCheckResult,
  PortBrokerPoolSummary,
  PortBrokerSnapshot,
  PortOwnerCategory,
  PortProtocol,
} from '../types/dvswitch';
import { authFetch } from '../lib/auth';

interface PortBrokerViewProps {
  onNotice?: (message: string) => void;
  onRefreshSnapshot?: () => void;
}

const CATEGORY_LABELS: Record<PortOwnerCategory, string> = {
  bridge: 'Cross-Mode Bridge',
  'web-pyuc': 'Web pyUC',
  gateway: 'Digital Gateway',
  reflector: 'DVReflector',
  'analog-reflector': 'Analog_Reflector',
  allstar: 'AllStarLink 3',
  pbx: 'Internal PBX',
  console: 'Console & Proxy',
  plugin: 'Plugin',
  custom: 'Custom Lease',
  system: 'Host System',
};

const LEASE_CATEGORIES: Array<{ value: Exclude<PortOwnerCategory, 'system'>; label: string }> = [
  { value: 'plugin', label: 'Plugin' },
  { value: 'custom', label: 'Custom Service' },
  { value: 'web-pyuc', label: 'Web pyUC' },
  { value: 'bridge', label: 'Bridge' },
  { value: 'gateway', label: 'Digital Gateway' },
  { value: 'reflector', label: 'DVReflector' },
  { value: 'allstar', label: 'AllStarLink 3' },
  { value: 'console', label: 'Console / Proxy' },
];

export function PortBrokerView({ onNotice, onRefreshSnapshot }: PortBrokerViewProps) {
  const [snapshot, setSnapshot] = useState<PortBrokerSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Filters
  const [searchQuery, setSearchQuery] = useState('');
  const [protocolFilter, setProtocolFilter] = useState<'ALL' | PortProtocol>('ALL');
  const [categoryFilter, setCategoryFilter] = useState<'ALL' | PortOwnerCategory>('ALL');
  const [viewFilter, setViewFilter] = useState<'all' | 'conflicts' | 'leases' | 'bound'>('all');
  const [showDisabled, setShowDisabled] = useState(false);
  const [showExternal, setShowExternal] = useState(false);

  // Port Checker Drawer
  const [showChecker, setShowChecker] = useState(false);
  const [checkPortInput, setCheckPortInput] = useState('2479');
  const [checkProtocol, setCheckProtocol] = useState<PortProtocol>('UDP');
  const [checking, setChecking] = useState(false);
  const [checkResult, setCheckResult] = useState<PortBrokerCheckResult | null>(null);

  // Reserve / Allocate Drawer
  const [showAllocator, setShowAllocator] = useState(false);
  const [allocOwnerId, setAllocOwnerId] = useState('');
  const [allocOwnerName, setAllocOwnerName] = useState('');
  const [allocCategory, setAllocCategory] = useState<Exclude<PortOwnerCategory, 'system'>>('plugin');
  const [allocRole, setAllocRole] = useState('');
  const [allocProtocol, setAllocProtocol] = useState<PortProtocol>('UDP');
  const [allocPreferredPort, setAllocPreferredPort] = useState('');
  const [allocRangeStart, setAllocRangeStart] = useState('45000');
  const [allocRangeEnd, setAllocRangeEnd] = useState('49999');
  const [allocUnit, setAllocUnit] = useState('');
  const [allocNotes, setAllocNotes] = useState('');
  const [allocating, setAllocating] = useState(false);
  const [allocError, setAllocError] = useState<string | null>(null);
  const [releasingId, setReleasingId] = useState<string | null>(null);

  const fetchBroker = useCallback(async (forceRefresh = false) => {
    if (forceRefresh) {
      setRefreshing(true);
    } else {
      setLoading(true);
    }
    setError(null);
    try {
      const url = forceRefresh ? '/api/port-broker?refresh=1' : '/api/port-broker';
      const res = await authFetch(url);
      const data = (await res.json().catch(() => ({}))) as PortBrokerSnapshot & { error?: string };
      if (!res.ok) {
        throw new Error(data.error || `HTTP ${res.status}`);
      }
      setSnapshot(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load Port Broker registry.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void fetchBroker(false);
  }, [fetchBroker]);

  const handleCheckPort = async (e: React.FormEvent) => {
    e.preventDefault();
    const portNum = Number(checkPortInput.trim());
    if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) {
      setError('Enter a valid port number between 1 and 65535.');
      return;
    }
    setChecking(true);
    setError(null);
    try {
      const res = await authFetch('/api/port-broker/check', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ port: portNum, protocol: checkProtocol }),
      });
      const data = (await res.json().catch(() => ({}))) as PortBrokerCheckResult & { error?: string };
      if (!res.ok) {
        throw new Error(data.error || `HTTP ${res.status}`);
      }
      setCheckResult(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Port availability check failed.');
    } finally {
      setChecking(false);
    }
  };

  const openReserveForPool = (pool: PortBrokerPoolSummary) => {
    setShowChecker(false);
    setShowAllocator(true);
    setAllocError(null);
    setAllocProtocol(pool.protocol);
    setAllocPreferredPort(pool.nextAvailablePort ? String(pool.nextAvailablePort) : '');
    setAllocRangeStart(String(pool.rangeStart));
    setAllocRangeEnd(String(pool.rangeEnd));
    if (pool.id === 'md380-emu') {
      setAllocCategory('web-pyuc');
      setAllocOwnerId('md380-emu:custom');
      setAllocOwnerName('md380-emu Instance');
      setAllocRole('AMBE Vocoder UDP');
      setAllocUnit('md380-emu@custom.service');
    } else if (!allocOwnerId) {
      setAllocCategory('plugin');
      setAllocOwnerId('plugin:custom');
      setAllocOwnerName('Custom Plugin');
      setAllocRole(`${pool.label} Port`);
      setAllocUnit('');
    }
  };

  const handleAllocate = async (e: React.FormEvent) => {
    e.preventDefault();
    setAllocError(null);
    if (!allocOwnerId.trim() || !allocRole.trim()) {
      setAllocError('Owner ID and Port Role are required.');
      return;
    }

    setAllocating(true);
    try {
      const preferred = allocPreferredPort.trim() ? Number(allocPreferredPort.trim()) : undefined;
      const rangeStart = allocRangeStart.trim() ? Number(allocRangeStart.trim()) : undefined;
      const rangeEnd = allocRangeEnd.trim() ? Number(allocRangeEnd.trim()) : undefined;

      const res = await authFetch('/api/port-broker/allocate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ownerId: allocOwnerId.trim(),
          ownerName: (allocOwnerName.trim() || allocOwnerId.trim()),
          ownerCategory: allocCategory,
          role: allocRole.trim(),
          protocol: allocProtocol,
          preferredPort: preferred,
          rangeStart,
          rangeEnd,
          unit: allocUnit.trim() || undefined,
          notes: allocNotes.trim() || undefined,
          persist: true,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as PortBrokerAllocateResult & {
        snapshot?: PortBrokerSnapshot;
      };
      if (!res.ok || !data.ok) {
        setAllocError(data.error || data.message || `Allocation failed (HTTP ${res.status}).`);
        return;
      }
      if (data.snapshot) {
        setSnapshot(data.snapshot);
      } else {
        void fetchBroker(false);
      }
      onNotice?.(data.message);
      onRefreshSnapshot?.();
      setShowAllocator(false);
      setAllocOwnerId('');
      setAllocOwnerName('');
      setAllocRole('');
      setAllocPreferredPort('');
      setAllocUnit('');
      setAllocNotes('');
    } catch (err) {
      setAllocError(err instanceof Error ? err.message : 'Failed to reserve port.');
    } finally {
      setAllocating(false);
    }
  };

  const handleReleaseReservation = async (reservationId: string, label: string) => {
    setReleasingId(reservationId);
    setError(null);
    try {
      const res = await authFetch(`/api/port-broker/reservations/${encodeURIComponent(reservationId)}`, {
        method: 'DELETE',
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        snapshot?: PortBrokerSnapshot;
      };
      if (!res.ok || !data.ok) {
        throw new Error(data.error || `HTTP ${res.status}`);
      }
      if (data.snapshot) {
        setSnapshot(data.snapshot);
      } else {
        void fetchBroker(false);
      }
      onNotice?.(`Released port lease: ${label}`);
      onRefreshSnapshot?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to release port lease.');
    } finally {
      setReleasingId(null);
    }
  };

  const filteredAllocations = useMemo(() => {
    if (!snapshot) return [];
    const q = searchQuery.trim().toLowerCase();
    return snapshot.allocations.filter((item) => {
      if (!showDisabled && !item.enabled) return false;
      if (protocolFilter !== 'ALL' && item.protocol !== protocolFilter) return false;
      if (categoryFilter !== 'ALL' && item.ownerCategory !== categoryFilter) return false;
      if (viewFilter === 'conflicts' && !item.conflict) return false;
      if (viewFilter === 'leases' && item.source !== 'reservation') return false;
      if (viewFilter === 'bound' && !item.hostBound) return false;
      if (q) {
        const haystack = [
          String(item.port),
          item.protocol,
          item.ownerName,
          item.ownerId,
          item.role,
          item.unit || '',
          item.hostProcess || '',
          item.notes || '',
          CATEGORY_LABELS[item.ownerCategory] || '',
        ]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  }, [snapshot, searchQuery, protocolFilter, categoryFilter, viewFilter, showDisabled]);

  const summary = snapshot?.summary;

  return (
    <div className="space-y-5">
      {/* Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#222B38] pb-4">
        <div>
          <h2 className="text-lg font-semibold tracking-tight text-slate-100">
            Central Port Broker
          </h2>
          <p className="mt-0.5 text-xs text-slate-400">
            Unified UDP/TCP port allocation registry across bridges, gateways, reflectors, Web pyUC, AllStarLink, and plugin leases.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setShowAllocator(false);
              setShowChecker((v) => !v);
            }}
            className={`inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-md border px-3 py-1.5 text-xs font-medium transition-colors ${
              showChecker
                ? 'border-cyan-500/60 bg-cyan-500/15 text-cyan-200'
                : 'border-[#2B3748] bg-[#131A24] text-slate-200 hover:bg-[#192331]'
            }`}
          >
            <Search className="h-3.5 w-3.5" />
            Check Port
          </button>
          <button
            type="button"
            onClick={() => {
              setShowChecker(false);
              setAllocError(null);
              setShowAllocator((v) => !v);
            }}
            className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-md border border-cyan-500/50 bg-cyan-600/20 px-3 py-1.5 text-xs font-medium text-cyan-200 transition-colors hover:bg-cyan-600/30"
          >
            <Plus className="h-3.5 w-3.5" />
            Reserve Port
          </button>
          <button
            type="button"
            disabled={refreshing}
            onClick={() => void fetchBroker(true)}
            className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-md border border-[#2B3748] bg-[#131A24] px-3 py-1.5 text-xs font-medium text-slate-300 transition-colors hover:bg-[#192331] disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            Scan Host
          </button>
        </div>
      </div>

      {error && (
        <div className="flex items-center justify-between gap-3 rounded-md border border-rose-500/40 bg-rose-950/30 px-3.5 py-2.5 text-xs text-rose-200">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0 text-rose-400" />
            <span>{error}</span>
          </div>
          <button
            type="button"
            onClick={() => setError(null)}
            className="text-rose-300 hover:text-rose-100"
            aria-label="Dismiss error"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Summary Metric Strip (Single-Elevation Hairline Grid) */}
      <div className="grid grid-cols-2 divide-y divide-[#222B38] rounded-md border border-[#222B38] bg-[#0F141B] sm:grid-cols-4 sm:divide-x sm:divide-y-0">
        <div className="px-4 py-3">
          <div className="text-[11px] font-medium uppercase tracking-wider text-slate-400">
            Allocated Ports
          </div>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="font-mono text-xl font-semibold tabular-nums text-slate-100">
              {loading ? '—' : summary?.enabledAllocations ?? 0}
            </span>
            {!loading && summary && (
              <span className="font-mono text-[11px] tabular-nums text-slate-400">
                {summary.udpCount} UDP · {summary.tcpCount} TCP
              </span>
            )}
          </div>
        </div>

        <div className="px-4 py-3">
          <div className="text-[11px] font-medium uppercase tracking-wider text-slate-400">
            Active Conflicts
          </div>
          <div className="mt-1 flex items-baseline gap-2">
            <span
              className={`font-mono text-xl font-semibold tabular-nums ${
                (summary?.conflictCount ?? 0) > 0 ? 'text-rose-400' : 'text-emerald-400'
              }`}
            >
              {loading ? '—' : summary?.conflictCount ?? 0}
            </span>
            {!loading && (
              <span className="text-[11px] text-slate-400">
                {(summary?.conflictCount ?? 0) === 0 ? 'Zero collisions' : 'Action needed'}
              </span>
            )}
          </div>
        </div>

        <div className="px-4 py-3">
          <div className="text-[11px] font-medium uppercase tracking-wider text-slate-400">
            Host Sockets Bound
          </div>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="font-mono text-xl font-semibold tabular-nums text-slate-100">
              {loading ? '—' : snapshot?.mode === 'live-debian' ? summary?.hostBoundCount ?? 0 : 'N/A'}
            </span>
            <span className="text-[11px] text-slate-400">
              {snapshot?.mode === 'live-debian'
                ? `${summary?.externalListenerCount ?? 0} external`
                : 'Workbench preview'}
            </span>
          </div>
        </div>

        <div className="px-4 py-3">
          <div className="text-[11px] font-medium uppercase tracking-wider text-slate-400">
            Plugin / Custom Leases
          </div>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="font-mono text-xl font-semibold tabular-nums text-cyan-300">
              {loading ? '—' : summary?.reservationCount ?? 0}
            </span>
            <span className="text-[11px] text-slate-400">Persisted leases</span>
          </div>
        </div>
      </div>

      {/* Inline Port Availability Checker */}
      {showChecker && (
        <form
          onSubmit={handleCheckPort}
          className="rounded-md border border-[#222B38] bg-[#0F141B] p-4 space-y-3"
        >
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-200">
              Check Port Availability
            </h3>
            <button
              type="button"
              onClick={() => setShowChecker(false)}
              className="text-slate-400 hover:text-slate-200"
              aria-label="Close checker"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <div className="flex flex-wrap items-end gap-3">
            <div>
              <label className="block text-[11px] font-medium text-slate-400 mb-1">
                Port Number
              </label>
              <input
                type="number"
                min={1}
                max={65535}
                value={checkPortInput}
                onChange={(e) => setCheckPortInput(e.target.value)}
                className="w-32 rounded-md border border-[#2B3748] bg-[#0B0F14] px-2.5 py-1.5 font-mono text-xs tabular-nums text-slate-100 focus:border-cyan-500 focus:outline-none"
                placeholder="2479"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-400 mb-1">
                Protocol
              </label>
              <div className="inline-flex rounded-md border border-[#2B3748] bg-[#0B0F14] p-0.5">
                {(['UDP', 'TCP'] as const).map((proto) => (
                  <button
                    key={proto}
                    type="button"
                    onClick={() => setCheckProtocol(proto)}
                    className={`rounded px-3 py-1 font-mono text-xs font-medium transition-colors ${
                      checkProtocol === proto
                        ? 'bg-[#1D2736] text-cyan-300'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {proto}
                  </button>
                ))}
              </div>
            </div>
            <button
              type="submit"
              disabled={checking}
              className="rounded-md border border-cyan-500/50 bg-cyan-600/20 px-3.5 py-1.5 text-xs font-medium text-cyan-200 hover:bg-cyan-600/30 disabled:opacity-50"
            >
              {checking ? 'Checking…' : 'Check Now'}
            </button>
          </div>

          {checkResult && (
            <div
              className={`rounded-md border px-3.5 py-2.5 text-xs ${
                checkResult.available
                  ? 'border-emerald-500/40 bg-emerald-950/20 text-emerald-200'
                  : 'border-amber-500/40 bg-amber-950/20 text-amber-200'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 font-medium">
                  {checkResult.available ? (
                    <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />
                  ) : (
                    <AlertTriangle className="h-4 w-4 text-amber-400 shrink-0" />
                  )}
                  <span className="font-mono tabular-nums">
                    {checkResult.protocol} {checkResult.port}
                  </span>
                  <span>
                    {checkResult.available
                      ? 'is free across the registry and host OS.'
                      : `is occupied (${checkResult.conflicts.length} conflict${checkResult.conflicts.length === 1 ? '' : 's'}).`}
                  </span>
                </div>
                {!checkResult.available && checkResult.suggestedPort && (
                  <span className="font-mono text-[11px] tabular-nums text-cyan-300">
                    Next free: {checkResult.protocol} {checkResult.suggestedPort}
                  </span>
                )}
              </div>
              {checkResult.conflicts.length > 0 && (
                <ul className="mt-2 space-y-1 text-[11px] text-amber-100/90">
                  {checkResult.conflicts.map((c, idx) => (
                    <li key={`${c.ownerId}-${idx}`} className="font-mono">
                      • {c.detail}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </form>
      )}

      {/* Inline Port Reservation / Auto-Allocator Form */}
      {showAllocator && (
        <form
          onSubmit={handleAllocate}
          className="rounded-md border border-[#222B38] bg-[#0F141B] p-4 space-y-3"
        >
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-200">
                Reserve or Auto-Allocate Port Lease
              </h3>
              <p className="text-[11px] text-slate-400 mt-0.5">
                Leave Preferred Port empty (or provide a scan range) to automatically assign the next collision-free port.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowAllocator(false)}
              className="text-slate-400 hover:text-slate-200"
              aria-label="Close allocator"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {allocError && (
            <div className="rounded-md border border-rose-500/40 bg-rose-950/30 px-3 py-2 text-xs text-rose-200">
              {allocError}
            </div>
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div>
              <label className="block text-[11px] font-medium text-slate-400 mb-1">
                Owner ID *
              </label>
              <input
                type="text"
                required
                value={allocOwnerId}
                onChange={(e) => setAllocOwnerId(e.target.value)}
                placeholder="plugin:webpyuc"
                className="w-full rounded-md border border-[#2B3748] bg-[#0B0F14] px-2.5 py-1.5 font-mono text-xs text-slate-100 focus:border-cyan-500 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-400 mb-1">
                Display Name
              </label>
              <input
                type="text"
                value={allocOwnerName}
                onChange={(e) => setAllocOwnerName(e.target.value)}
                placeholder="Web pyUC Vocoder"
                className="w-full rounded-md border border-[#2B3748] bg-[#0B0F14] px-2.5 py-1.5 text-xs text-slate-100 focus:border-cyan-500 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-400 mb-1">
                Category
              </label>
              <select
                value={allocCategory}
                onChange={(e) => setAllocCategory(e.target.value as Exclude<PortOwnerCategory, 'system'>)}
                className="w-full rounded-md border border-[#2B3748] bg-[#0B0F14] px-2.5 py-1.5 text-xs text-slate-100 focus:border-cyan-500 focus:outline-none"
              >
                {LEASE_CATEGORIES.map((c) => (
                  <option key={c.value} value={c.value}>
                    {c.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-400 mb-1">
                Port Role *
              </label>
              <input
                type="text"
                required
                value={allocRole}
                onChange={(e) => setAllocRole(e.target.value)}
                placeholder="md380-emu Vocoder"
                className="w-full rounded-md border border-[#2B3748] bg-[#0B0F14] px-2.5 py-1.5 text-xs text-slate-100 focus:border-cyan-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-400 mb-1">
                Protocol
              </label>
              <select
                value={allocProtocol}
                onChange={(e) => setAllocProtocol(e.target.value as PortProtocol)}
                className="w-full rounded-md border border-[#2B3748] bg-[#0B0F14] px-2.5 py-1.5 font-mono text-xs text-slate-100 focus:border-cyan-500 focus:outline-none"
              >
                <option value="UDP">UDP</option>
                <option value="TCP">TCP</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-400 mb-1">
                Preferred Port (optional)
              </label>
              <input
                type="number"
                min={1024}
                max={65535}
                value={allocPreferredPort}
                onChange={(e) => setAllocPreferredPort(e.target.value)}
                placeholder="Auto-scan"
                className="w-full rounded-md border border-[#2B3748] bg-[#0B0F14] px-2.5 py-1.5 font-mono text-xs tabular-nums text-slate-100 focus:border-cyan-500 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-400 mb-1">
                Auto-Scan Range Start
              </label>
              <input
                type="number"
                min={1024}
                max={65535}
                value={allocRangeStart}
                onChange={(e) => setAllocRangeStart(e.target.value)}
                className="w-full rounded-md border border-[#2B3748] bg-[#0B0F14] px-2.5 py-1.5 font-mono text-xs tabular-nums text-slate-100 focus:border-cyan-500 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-400 mb-1">
                Auto-Scan Range End
              </label>
              <input
                type="number"
                min={1024}
                max={65535}
                value={allocRangeEnd}
                onChange={(e) => setAllocRangeEnd(e.target.value)}
                className="w-full rounded-md border border-[#2B3748] bg-[#0B0F14] px-2.5 py-1.5 font-mono text-xs tabular-nums text-slate-100 focus:border-cyan-500 focus:outline-none"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="block text-[11px] font-medium text-slate-400 mb-1">
                Systemd Unit (optional)
              </label>
              <input
                type="text"
                value={allocUnit}
                onChange={(e) => setAllocUnit(e.target.value)}
                placeholder="md380-emu@webpyuc.service"
                className="w-full rounded-md border border-[#2B3748] bg-[#0B0F14] px-2.5 py-1.5 font-mono text-xs text-slate-100 focus:border-cyan-500 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-400 mb-1">
                Notes (optional)
              </label>
              <input
                type="text"
                value={allocNotes}
                onChange={(e) => setAllocNotes(e.target.value)}
                placeholder="Reserved for isolated plugin instance"
                className="w-full rounded-md border border-[#2B3748] bg-[#0B0F14] px-2.5 py-1.5 text-xs text-slate-100 focus:border-cyan-500 focus:outline-none"
              />
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => setShowAllocator(false)}
              className="rounded-md border border-[#2B3748] bg-[#131A24] px-3 py-1.5 text-xs font-medium text-slate-300 hover:bg-[#192331]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={allocating}
              className="rounded-md border border-cyan-500/50 bg-cyan-600/20 px-4 py-1.5 text-xs font-medium text-cyan-200 hover:bg-cyan-600/30 disabled:opacity-50"
            >
              {allocating ? 'Allocating…' : 'Allocate & Persist Lease'}
            </button>
          </div>
        </form>
      )}

      {/* Active Conflict Banner */}
      {snapshot && snapshot.conflicts.length > 0 && (
        <div className="rounded-md border border-rose-500/40 bg-rose-950/20 p-4 space-y-2.5">
          <div className="flex items-center gap-2 text-xs font-semibold text-rose-300">
            <AlertTriangle className="h-4 w-4 text-rose-400 shrink-0" />
            <span>
              {snapshot.conflicts.length} Port Collision{snapshot.conflicts.length === 1 ? '' : 's'} Detected
            </span>
          </div>
          <div className="divide-y divide-rose-500/20">
            {snapshot.conflicts.map((conflict) => (
              <div
                key={`${conflict.protocol}:${conflict.port}`}
                className="py-2 first:pt-0 last:pb-0 flex flex-wrap items-baseline justify-between gap-2 text-xs"
              >
                <div className="space-y-0.5">
                  <div className="font-medium text-rose-200">
                    <span className="font-mono tabular-nums mr-2 text-rose-300">
                      {conflict.protocol} {conflict.port}
                    </span>
                    {conflict.reason}
                  </div>
                  <div className="text-[11px] text-rose-200/75">
                    {conflict.allocations.map((a) => `${a.ownerName} (${a.role})`).join('  ·  ')}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Managed Port Pools Table */}
      {snapshot && snapshot.pools.length > 0 && (
        <div className="rounded-md border border-[#222B38] bg-[#0F141B] overflow-hidden">
          <div className="flex items-center justify-between border-b border-[#222B38] px-4 py-2.5">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
              Standard Port Pools & Next Available
            </h3>
            <span className="font-mono text-[11px] text-slate-500">
              Auto-scanned against registry + host OS
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-[#1A222E] text-[11px] font-medium uppercase tracking-wider text-slate-400">
                  <th className="px-4 py-2">Pool</th>
                  <th className="px-3 py-2">Proto</th>
                  <th className="px-3 py-2 text-right">Range</th>
                  <th className="px-3 py-2 text-right">In Use</th>
                  <th className="px-3 py-2 text-right">Next Free</th>
                  <th className="px-4 py-2 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1A222E]">
                {snapshot.pools.map((pool) => (
                  <tr key={pool.id} className="hover:bg-[#131A24] transition-colors">
                    <td className="px-4 py-2">
                      <div className="font-medium text-slate-200">{pool.label}</div>
                      <div className="text-[11px] text-slate-500">{pool.description}</div>
                    </td>
                    <td className="px-3 py-2 font-mono text-[11px] font-medium">
                      <span className={pool.protocol === 'UDP' ? 'text-cyan-400' : 'text-amber-400'}>
                        {pool.protocol}
                      </span>
                    </td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-300">
                      {pool.rangeStart}–{pool.rangeEnd}
                    </td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-300">
                      {pool.usedCount}
                    </td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums font-semibold text-emerald-400">
                      {pool.nextAvailablePort ?? 'Full'}
                    </td>
                    <td className="px-4 py-2 text-right">
                      <button
                        type="button"
                        disabled={!pool.nextAvailablePort}
                        onClick={() => openReserveForPool(pool)}
                        className="text-[11px] font-medium text-cyan-400 hover:text-cyan-300 disabled:text-slate-600"
                      >
                        Reserve Next
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Global Allocation Registry Table */}
      <div className="rounded-md border border-[#222B38] bg-[#0F141B] overflow-hidden">
        {/* Filter Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-[#222B38] px-4 py-3">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search port, module, unit, role…"
                className="w-60 rounded-md border border-[#2B3748] bg-[#0B0F14] pl-8 pr-3 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-cyan-500 focus:outline-none"
              />
            </div>

            <div className="inline-flex rounded-md border border-[#2B3748] bg-[#0B0F14] p-0.5">
              {(['ALL', 'UDP', 'TCP'] as const).map((proto) => (
                <button
                  key={proto}
                  type="button"
                  onClick={() => setProtocolFilter(proto)}
                  className={`rounded px-2.5 py-1 font-mono text-[11px] font-medium transition-colors ${
                    protocolFilter === proto
                      ? 'bg-[#1D2736] text-slate-100'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {proto}
                </button>
              ))}
            </div>

            <select
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value as 'ALL' | PortOwnerCategory)}
              className="rounded-md border border-[#2B3748] bg-[#0B0F14] px-2.5 py-1.5 text-xs text-slate-200 focus:border-cyan-500 focus:outline-none"
            >
              <option value="ALL">All Modules</option>
              {(Object.keys(CATEGORY_LABELS) as PortOwnerCategory[])
                .filter((k) => k !== 'system')
                .map((cat) => (
                  <option key={cat} value={cat}>
                    {CATEGORY_LABELS[cat]}
                  </option>
                ))}
            </select>

            <div className="inline-flex rounded-md border border-[#2B3748] bg-[#0B0F14] p-0.5">
              {(
                [
                  ['all', 'All'],
                  ['conflicts', 'Conflicts'],
                  ['leases', 'Leases'],
                  ['bound', 'Host Bound'],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setViewFilter(id)}
                  className={`rounded px-2.5 py-1 text-[11px] font-medium transition-colors ${
                    viewFilter === id
                      ? 'bg-[#1D2736] text-slate-100'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-400 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={showDisabled}
              onChange={(e) => setShowDisabled(e.target.checked)}
              className="rounded border-[#2B3748] bg-[#0B0F14] text-cyan-500"
            />
            Include disabled modules
          </label>
        </div>

        {/* High-Density Registry Table */}
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-[#1A222E] text-[11px] font-medium uppercase tracking-wider text-slate-400">
                <th className="px-4 py-2.5 text-right w-20">Port</th>
                <th className="px-3 py-2.5 w-16">Proto</th>
                <th className="px-3 py-2.5">Module / Owner</th>
                <th className="px-3 py-2.5">Role & Unit</th>
                <th className="px-3 py-2.5">Source</th>
                <th className="px-3 py-2.5">Host Socket</th>
                <th className="px-4 py-2.5 text-right w-20">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1A222E]">
              {loading ? (
                Array.from({ length: 6 }).map((_, idx) => (
                  <tr key={`skeleton-${idx}`}>
                    <td className="px-4 py-3 text-right">
                      <div className="ml-auto h-3.5 w-12 rounded bg-[#1A222E] animate-pulse" />
                    </td>
                    <td className="px-3 py-3">
                      <div className="h-3.5 w-8 rounded bg-[#1A222E] animate-pulse" />
                    </td>
                    <td className="px-3 py-3">
                      <div className="h-3.5 w-36 rounded bg-[#1A222E] animate-pulse" />
                    </td>
                    <td className="px-3 py-3">
                      <div className="h-3.5 w-44 rounded bg-[#1A222E] animate-pulse" />
                    </td>
                    <td className="px-3 py-3">
                      <div className="h-3.5 w-16 rounded bg-[#1A222E] animate-pulse" />
                    </td>
                    <td className="px-3 py-3">
                      <div className="h-3.5 w-24 rounded bg-[#1A222E] animate-pulse" />
                    </td>
                    <td className="px-4 py-3" />
                  </tr>
                ))
              ) : filteredAllocations.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-xs text-slate-400">
                    No port allocations match the current filters.
                  </td>
                </tr>
              ) : (
                filteredAllocations.map((item) => (
                  <tr
                    key={item.id}
                    className={`transition-colors ${
                      item.conflict
                        ? 'bg-rose-950/20 hover:bg-rose-950/30'
                        : !item.enabled
                        ? 'opacity-55 hover:bg-[#131A24]'
                        : 'hover:bg-[#131A24]'
                    }`}
                  >
                    <td className="px-4 py-2.5 text-right font-mono font-semibold tabular-nums">
                      <span className={item.conflict ? 'text-rose-300' : 'text-slate-100'}>
                        {item.port}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 font-mono text-[11px] font-medium">
                      <span className={item.protocol === 'UDP' ? 'text-cyan-400' : 'text-amber-400'}>
                        {item.protocol}
                      </span>
                    </td>
                    <td className="px-3 py-2.5">
                      <div className="font-medium text-slate-200">{item.ownerName}</div>
                      <div className="text-[11px] text-slate-500">
                        {CATEGORY_LABELS[item.ownerCategory]}
                        {!item.enabled && ' · Disabled'}
                      </div>
                    </td>
                    <td className="px-3 py-2.5">
                      <div className="text-slate-200">{item.role}</div>
                      {(item.unit || item.notes) && (
                        <div className="font-mono text-[11px] text-slate-500">
                          {item.unit || item.notes}
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-2.5 text-[11px]">
                      {item.source === 'reservation' ? (
                        <span className="font-medium text-cyan-300">Plugin Lease</span>
                      ) : (
                        <span className="text-slate-400">System Config</span>
                      )}
                    </td>
                    <td className="px-3 py-2.5 text-[11px]">
                      {item.conflict ? (
                        <span className="inline-flex items-center gap-1.5 font-medium text-rose-400">
                          <span className="h-1.5 w-1.5 rounded-full bg-rose-400" />
                          Collision
                        </span>
                      ) : snapshot?.mode !== 'live-debian' ? (
                        <span className="text-slate-500">Workbench</span>
                      ) : item.hostBound ? (
                        <span className="inline-flex items-center gap-1.5 text-emerald-400">
                          <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                          <span className="font-mono">
                            {item.hostProcess || 'bound'}
                            {item.hostPid ? ` (${item.hostPid})` : ''}
                          </span>
                        </span>
                      ) : (
                        <span className="text-slate-500">Standby</span>
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      {item.source === 'reservation' && item.reservationId ? (
                        <button
                          type="button"
                          disabled={releasingId === item.reservationId}
                          onClick={() =>
                            void handleReleaseReservation(
                              item.reservationId!,
                              `${item.protocol} ${item.port} (${item.ownerName})`
                            )
                          }
                          className="inline-flex items-center gap-1 text-[11px] font-medium text-rose-400 hover:text-rose-300 disabled:opacity-50"
                          title="Release this custom/plugin port reservation"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          Release
                        </button>
                      ) : (
                        <span className="text-[11px] text-slate-600">—</span>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Footer Count */}
        {!loading && snapshot && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#222B38] px-4 py-2 text-[11px] text-slate-500">
            <span className="font-mono tabular-nums">
              Showing {filteredAllocations.length} of {snapshot.allocations.length} tracked port entries
            </span>
            <span className="font-mono tabular-nums">
              Last scanned: {new Date(snapshot.checkedAt).toLocaleTimeString()}
            </span>
          </div>
        )}
      </div>

      {/* Unregistered Host Listeners (Live Debian Only) */}
      {snapshot && snapshot.externalListeners.length > 0 && (
        <div className="rounded-md border border-[#222B38] bg-[#0F141B] overflow-hidden">
          <button
            type="button"
            onClick={() => setShowExternal((v) => !v)}
            className="flex w-full items-center justify-between px-4 py-2.5 text-left hover:bg-[#131A24] transition-colors"
          >
            <div>
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-300">
                External / OS Listening Sockets ({snapshot.externalListeners.length})
              </span>
              <span className="ml-2 text-[11px] text-slate-500">
                Active processes on this host outside the console registry — automatically avoided during auto-allocation.
              </span>
            </div>
            <span className="text-xs text-cyan-400">{showExternal ? 'Hide' : 'Show'}</span>
          </button>

          {showExternal && (
            <div className="border-t border-[#222B38] overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-[#1A222E] text-[11px] font-medium uppercase tracking-wider text-slate-400">
                    <th className="px-4 py-2 text-right w-20">Port</th>
                    <th className="px-3 py-2 w-16">Proto</th>
                    <th className="px-3 py-2">Process</th>
                    <th className="px-3 py-2 text-right">PID</th>
                    <th className="px-4 py-2">Local Address</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1A222E]">
                  {snapshot.externalListeners.map((sock, idx) => (
                    <tr key={`${sock.protocol}:${sock.port}:${idx}`} className="hover:bg-[#131A24]">
                      <td className="px-4 py-2 text-right font-mono tabular-nums text-slate-200">
                        {sock.port}
                      </td>
                      <td className="px-3 py-2 font-mono text-[11px]">
                        <span className={sock.protocol === 'UDP' ? 'text-cyan-400' : 'text-amber-400'}>
                          {sock.protocol}
                        </span>
                      </td>
                      <td className="px-3 py-2 font-mono text-slate-200">{sock.processName}</td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-400">
                        {sock.pid ?? '—'}
                      </td>
                      <td className="px-4 py-2 font-mono text-slate-400">{sock.localAddress}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
