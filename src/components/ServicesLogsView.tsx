import { Fragment, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Clock,
  Copy,
  Download,
  Pause,
  Play,
  Power,
  RefreshCw,
  RotateCw,
  Search,
  Square,
  Terminal,
  X,
} from 'lucide-react';
import type { BridgeConfig, HostEnvironment, LogEntry, ServiceUnit, WebPyucConfig } from '../types/dvswitch';
import {
  getBridgeInstanceSlug,
  WEB_PYUC_ASL_NODE_NUMBER,
  WEB_PYUC_SERVICE_GROUP_UNITS,
  WEB_PYUC_TARGET_UNIT,
  WEB_PYUC_USRP_RX_PORT,
  WEB_PYUC_USRP_TX_PORT,
} from '../lib/generators';
import { authFetch } from '../lib/auth';
import {
  GitHubUpdateBanner,
  GitHubUpdateButton,
  useGitHubUpdate,
} from './GitHubUpdateControl';

interface HostSyncItem {
  mode: string;
  fileName: string;
  source: string;
  updatedAt: string;
  count: number;
  privateCount?: number;
  livePath?: string;
  writtenToHost?: boolean;
}

interface HostSyncMeta {
  intervalHours: number;
  lastSyncAt: string | null;
  nextSyncAt: string | null;
  lastTrigger: 'scheduled' | 'manual' | 'startup' | null;
  results?: HostSyncItem[];
}

interface AsteriskCoreModuleStatus {
  module: string;
  loaded: boolean;
  configuredInModulesConf: boolean;
}

interface AsteriskModulesResult {
  ok: boolean;
  available: boolean;
  mode: string;
  command: string;
  checkedAt: string;
  output?: string;
  error?: string;
  coreModules?: AsteriskCoreModuleStatus[];
}

interface ServicesLogsViewProps {
  host: HostEnvironment;
  services: ServiceUnit[];
  bridges?: BridgeConfig[];
  webPyuc?: WebPyucConfig;
  logs: LogEntry[];
  githubCheckTrigger?: number;
  onServiceAction: (unit: string, action: 'start' | 'stop' | 'restart') => Promise<void>;
  onRefreshSnapshot?: () => Promise<void> | void;
  onNotice?: (message: string) => void;
}

const TEMPLATE_DAEMON_ORDER: Record<string, number> = {
  analog_bridge: 0,
  mmdvm_bridge: 1,
  stfu: 2,
  ysfgateway: 3,
  p25gateway: 4,
  nxdngateway: 5,
  'md380-emu': 6,
};

function parseTemplateUnit(unit: string): { template: string; slug: string } | null {
  const match = /^([^@]+)@(.+)\.service$/i.exec(unit.trim());
  if (!match) return null;
  return {
    template: match[1].toLowerCase(),
    slug: match[2],
  };
}

function compareTemplateUnits(a: ServiceUnit, b: ServiceUnit): number {
  const pa = parseTemplateUnit(a.unit);
  const pb = parseTemplateUnit(b.unit);
  const orderA = pa ? TEMPLATE_DAEMON_ORDER[pa.template] ?? 99 : 99;
  const orderB = pb ? TEMPLATE_DAEMON_ORDER[pb.template] ?? 99 : 99;
  if (orderA !== orderB) return orderA - orderB;
  return a.unit.localeCompare(b.unit, undefined, { numeric: true, sensitivity: 'base' });
}

function formatUptime(seconds: number): string {
  if (!seconds || seconds <= 0) return '—';
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${mins}m`;
  return `${mins}m ${seconds % 60}s`;
}

function formatLogTime(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    });
  } catch {
    return iso;
  }
}

export function ServicesLogsView({
  host,
  services,
  bridges = [],
  webPyuc,
  logs,
  githubCheckTrigger,
  onServiceAction,
  onRefreshSnapshot,
  onNotice,
}: ServicesLogsViewProps) {
  const [busyUnit, setBusyUnit] = useState<string | null>(null);
  const [webPyucGroupBusy, setWebPyucGroupBusy] = useState<'start' | 'stop' | null>(null);
  const [provisioningUnits, setProvisioningUnits] = useState(false);
  const [provisionSummary, setProvisionSummary] = useState<{
    message: string;
    warnings: string[];
  } | null>(null);
  const [unitFilter, setUnitFilter] = useState<string>('ALL');
  const [levelFilter, setLevelFilter] = useState<string>('ALL');
  const [searchTerm, setSearchTerm] = useState('');
  const [paused, setPaused] = useState(false);
  const [frozenLogs, setFrozenLogs] = useState<LogEntry[]>([]);
  const [copiedLogs, setCopiedLogs] = useState(false);
  const [syncingHosts, setSyncingHosts] = useState(false);
  const [hostSyncResults, setHostSyncResults] = useState<HostSyncItem[] | null>(null);
  const [hostSyncMeta, setHostSyncMeta] = useState<HostSyncMeta | null>(null);
  const [hostSyncError, setHostSyncError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const res = await authFetch('/api/hosts/sync-status');
        if (!res.ok || !active) return;
        const meta = (await res.json()) as HostSyncMeta;
        if (active && meta && typeof meta === 'object') {
          setHostSyncMeta(meta);
        }
      } catch {
        // Non-fatal
      }
    })();
    return () => {
      active = false;
    };
  }, []);
  const [loadingModules, setLoadingModules] = useState(false);
  const [asteriskModules, setAsteriskModules] = useState<AsteriskModulesResult | null>(null);
  const [asteriskModulesError, setAsteriskModulesError] = useState<string | null>(null);
  const [copiedModules, setCopiedModules] = useState(false);
  const [confirmPowerAction, setConfirmPowerAction] = useState<'reboot' | 'shutdown' | null>(null);
  const [executingPowerAction, setExecutingPowerAction] = useState<'reboot' | 'shutdown' | null>(null);
  const [powerNotice, setPowerNotice] = useState<{
    kind: 'info' | 'warn' | 'error';
    message: string;
  } | null>(null);
  const githubUpdate = useGitHubUpdate(githubCheckTrigger);

  const visibleLogsSource = paused ? frozenLogs : logs;

  const filteredLogs = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return visibleLogsSource.filter((log) => {
      if (unitFilter !== 'ALL' && log.unit !== unitFilter) return false;
      if (levelFilter !== 'ALL' && log.level !== levelFilter) return false;
      if (!q) return true;
      return (
        log.message.toLowerCase().includes(q) ||
        log.unit.toLowerCase().includes(q)
      );
    });
  }, [visibleLogsSource, unitFilter, levelFilter, searchTerm]);

  const handleAction = async (unit: string, action: 'start' | 'stop' | 'restart') => {
    setBusyUnit(`${unit}:${action}`);
    try {
      await onServiceAction(unit, action);
    } finally {
      setBusyUnit(null);
    }
  };

  const togglePause = () => {
    if (!paused) {
      setFrozenLogs(logs);
      setPaused(true);
    } else {
      setPaused(false);
    }
  };

  const handleCopyLogs = async () => {
    const text = filteredLogs
      .map((l) => `${l.timestamp} [${l.level}] ${l.unit}: ${l.message}`)
      .join('\n');
    await navigator.clipboard.writeText(text);
    setCopiedLogs(true);
    setTimeout(() => setCopiedLogs(false), 1800);
  };

  const handleSyncAllHostFiles = async () => {
    setSyncingHosts(true);
    setHostSyncError(null);
    try {
      const res = await authFetch('/api/hosts/sync-all', { method: 'POST' });
      const payload = (await res.json().catch(() => ({}))) as {
        results?: HostSyncItem[];
        syncStatus?: HostSyncMeta;
        error?: string;
      };
      if (!res.ok || !Array.isArray(payload.results)) {
        setHostSyncError(payload.error ?? `Host file sync failed (HTTP ${res.status}).`);
        return;
      }
      setHostSyncResults(payload.results);
      if (payload.syncStatus) {
        setHostSyncMeta(payload.syncStatus);
      }
    } catch (err) {
      setHostSyncError(
        err instanceof Error ? err.message : 'Unable to reach DVSwitch backend for host sync.'
      );
    } finally {
      setSyncingHosts(false);
    }
  };

  const handleShowLoadedModules = async () => {
    setLoadingModules(true);
    setAsteriskModulesError(null);
    try {
      const res = await authFetch('/api/asterisk/modules');
      const payload = (await res.json().catch(() => ({}))) as AsteriskModulesResult;
      if (!res.ok) {
        setAsteriskModulesError(
          payload.error ?? `Failed to query Asterisk modules (HTTP ${res.status}).`
        );
        if (payload.command) {
          setAsteriskModules(payload);
        }
        return;
      }
      setAsteriskModules(payload);
    } catch (err) {
      setAsteriskModulesError(
        err instanceof Error
          ? err.message
          : 'Unable to reach backend to inspect loaded Asterisk modules.'
      );
    } finally {
      setLoadingModules(false);
    }
  };

  const handleCopyModulesOutput = async () => {
    if (!asteriskModules?.output) return;
    await navigator.clipboard.writeText(asteriskModules.output);
    setCopiedModules(true);
    setTimeout(() => setCopiedModules(false), 1800);
  };

  const handleProvisionAllUnits = async () => {
    setProvisioningUnits(true);
    setProvisionSummary(null);
    try {
      const res = await authFetch('/api/services/provision-all', { method: 'POST' });
      const payload = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        writtenCount?: number;
        restartedServices?: string[];
        warnings?: string[];
        error?: string;
      };
      if (!res.ok) {
        setProvisionSummary({
          message: payload.error ?? `Provisioning failed (HTTP ${res.status}).`,
          warnings: payload.warnings ?? [],
        });
        return;
      }
      const msg = `Synced ${payload.writtenCount ?? 0} config/unit file(s) and refreshed ${
        (payload.restartedServices ?? []).length
      } systemd service(s).`;
      setProvisionSummary({
        message: msg,
        warnings: payload.warnings ?? [],
      });
      onNotice?.(msg);
      await onRefreshSnapshot?.();
    } catch (err) {
      setProvisionSummary({
        message:
          err instanceof Error ? err.message : 'Unable to reach backend to provision systemd units.',
        warnings: [],
      });
    } finally {
      setProvisioningUnits(false);
    }
  };

  const handleConfirmPowerAction = async () => {
    if (!confirmPowerAction) return;
    const action = confirmPowerAction;
    setExecutingPowerAction(action);
    setPowerNotice(null);
    try {
      const res = await authFetch('/api/system/power', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, confirm: true }),
      });
      const payload = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        simulated?: boolean;
        message?: string;
        error?: string;
      };
      if (!res.ok) {
        setPowerNotice({
          kind: 'error',
          message: payload.error ?? `Host ${action} failed (HTTP ${res.status}).`,
        });
        return;
      }
      const msg =
        payload.message ??
        (action === 'reboot'
          ? 'System reboot initiated.'
          : 'System shutdown initiated.');
      setPowerNotice({
        kind: payload.simulated ? 'info' : 'warn',
        message: msg,
      });
      onNotice?.(msg);
      if (payload.simulated) {
        await onRefreshSnapshot?.();
      }
    } catch (err) {
      setPowerNotice({
        kind: 'error',
        message:
          err instanceof Error
            ? err.message
            : `Unable to reach backend to ${action} host.`,
      });
    } finally {
      setExecutingPowerAction(null);
      setConfirmPowerAction(null);
    }
  };

  const runningCount = services.filter((s) => s.status === 'running').length;

  const handleWebPyucGroupAction = async (action: 'start' | 'stop') => {
    setWebPyucGroupBusy(action);
    try {
      const res = await authFetch(`/api/usrp-client/service-group/${action}`, {
        method: 'POST',
      });
      const payload = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        onNotice?.(payload.error || `Failed to ${action} Web pyUC service group (HTTP ${res.status})`);
        return;
      }
      onNotice?.(
        action === 'start'
          ? `Started Web pyUC service group (${WEB_PYUC_TARGET_UNIT} · ASL3 Node ${WEB_PYUC_ASL_NODE_NUMBER}) — 10m auto-stop armed.`
          : `Stopped Web pyUC service group (${WEB_PYUC_TARGET_UNIT}).`
      );
      await onRefreshSnapshot?.();
    } catch (err) {
      onNotice?.(err instanceof Error ? err.message : `Unable to ${action} Web pyUC service group.`);
    } finally {
      setWebPyucGroupBusy(null);
    }
  };

  const { slugGroups, webPyucGroupServices, coreServices } = useMemo(() => {
    const bridgeBySlug = new Map<string, BridgeConfig>();
    for (const b of bridges) {
      const slug = getBridgeInstanceSlug(b);
      if (slug) bridgeBySlug.set(slug, b);
    }

    const webPyucUnitSet = new Set<string>(WEB_PYUC_SERVICE_GROUP_UNITS);
    const bySlug = new Map<string, ServiceUnit[]>();
    const webPyucUnits: ServiceUnit[] = [];
    const standalone: ServiceUnit[] = [];

    for (const svc of services) {
      const parsed = parseTemplateUnit(svc.unit);
      if (parsed && parsed.slug) {
        const list = bySlug.get(parsed.slug) ?? [];
        list.push(svc);
        bySlug.set(parsed.slug, list);
      } else if (webPyucUnitSet.has(svc.unit)) {
        webPyucUnits.push(svc);
      } else {
        standalone.push(svc);
      }
    }

    webPyucUnits.sort(
      (a, b) =>
        WEB_PYUC_SERVICE_GROUP_UNITS.indexOf(a.unit as (typeof WEB_PYUC_SERVICE_GROUP_UNITS)[number]) -
        WEB_PYUC_SERVICE_GROUP_UNITS.indexOf(b.unit as (typeof WEB_PYUC_SERVICE_GROUP_UNITS)[number])
    );

    const groups = Array.from(bySlug.entries())
      .sort(([slugA], [slugB]) =>
        slugA.localeCompare(slugB, undefined, { numeric: true, sensitivity: 'base' })
      )
      .map(([slug, units]) => {
        const sortedUnits = [...units].sort(compareTemplateUnits);
        const bridge = bridgeBySlug.get(slug);
        return {
          slug,
          bridgeName: bridge?.name,
          bridgeMode: bridge?.mode,
          bridgeNode: bridge?.aslNodeNumber?.trim() || undefined,
          units: sortedUnits,
        };
      });

    return { slugGroups: groups, webPyucGroupServices: webPyucUnits, coreServices: standalone };
  }, [services, bridges]);

  const renderServiceRow = (svc: ServiceUnit) => {
    const isNotInstalled = svc.loadState === 'not-found';
    const isRunning = !isNotInstalled && svc.status === 'running';
    const statusClass = isNotInstalled
      ? 'text-[#64748B]'
      : svc.status === 'running'
      ? 'text-[#22C55E]'
      : svc.status === 'error'
      ? 'text-[#EF4444]'
      : 'text-[#94A3B8]';
    const statusLabel = isNotInstalled
      ? 'Not Installed'
      : svc.status === 'running'
      ? 'Running'
      : svc.status === 'error'
      ? 'Fault'
      : 'Stopped';

    return (
      <tr
        key={svc.unit}
        className={`transition-colors ${
          isNotInstalled ? 'opacity-50 bg-[#0D1117]' : 'hover:bg-[#151C26]'
        }`}
      >
        <td className="px-5 py-3">
          <div className="flex flex-wrap items-baseline gap-2">
            <span
              className={`font-mono font-semibold ${
                isNotInstalled ? 'text-[#64748B]' : 'text-[#EEF2F6]'
              }`}
            >
              {svc.label}
            </span>
            <span
              className={`font-mono text-[11px] ${
                isNotInstalled ? 'text-[#475569]' : 'text-[#38BDF8]'
              }`}
            >
              {svc.unit}
            </span>
          </div>
          <div className="mt-0.5 text-[11px] text-[#94A3B8]">{svc.description}</div>
        </td>
        <td className={`px-4 py-3 font-mono font-medium whitespace-nowrap ${statusClass}`}>
          <div>{statusLabel}</div>
          {!isNotInstalled &&
          svc.subState &&
          svc.subState !== 'running' &&
          svc.subState !== 'dead' ? (
            <div className="text-[10px] text-[#94A3B8]">{svc.subState}</div>
          ) : null}
        </td>
        <td className="px-4 py-3 font-mono text-[11px] text-[#CBD5E1] tabular-nums">
          {svc.ports.join(' · ')}
        </td>
        <td className="px-4 py-3 text-right font-mono text-[#CBD5E1] tabular-nums">
          {svc.pid ?? '—'}
        </td>
        <td className="px-4 py-3 text-right font-mono text-[#CBD5E1] tabular-nums">
          {isRunning ? `${svc.memoryMb.toFixed(1)} MB` : '—'}
        </td>
        <td className="px-4 py-3 text-right font-mono text-[#CBD5E1] tabular-nums whitespace-nowrap">
          {formatUptime(svc.uptimeSec)}
        </td>
        <td className="px-5 py-3 text-right whitespace-nowrap">
          <div className="inline-flex items-center gap-1.5">
            <button
              type="button"
              disabled={busyUnit !== null || isRunning || isNotInstalled}
              onClick={() => handleAction(svc.unit, 'start')}
              className="inline-flex items-center gap-1 rounded border border-[#222B38] bg-[#0B0F14] px-2.5 py-1.5 text-[11px] font-medium text-[#22C55E] hover:border-[#22C55E] disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer"
            >
              <Play className="h-3 w-3" />
              <span>Start</span>
            </button>
            <button
              type="button"
              disabled={busyUnit !== null || isNotInstalled}
              onClick={() => handleAction(svc.unit, 'restart')}
              className="inline-flex items-center gap-1 rounded border border-[#222B38] bg-[#0B0F14] px-2.5 py-1.5 text-[11px] font-medium text-[#CBD5E1] hover:border-[#38BDF8] disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer"
            >
              <RotateCw className="h-3 w-3" />
              <span>Restart</span>
            </button>
            <button
              type="button"
              disabled={busyUnit !== null || !isRunning || isNotInstalled}
              onClick={() => handleAction(svc.unit, 'stop')}
              className="inline-flex items-center gap-1 rounded border border-[#222B38] bg-[#0B0F14] px-2.5 py-1.5 text-[11px] font-medium text-[#FCA5A5] hover:border-[#EF4444] disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer"
            >
              <Square className="h-3 w-3" />
              <span>Stop</span>
            </button>
          </div>
        </td>
      </tr>
    );
  };

  return (
    <div className="space-y-6">
      {/* Systemd Services Table */}
      <section className="rounded-md border border-[#222B38] bg-[#11161D]">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#222B38] px-5 py-3.5">
          <div>
            <h2 className="text-sm font-semibold text-[#EEF2F6]">Systemd Daemons</h2>
            <p className="text-xs text-[#94A3B8] font-mono tabular-nums">
              {runningCount} of {services.length} active · Host {host.hostname} ({host.osRelease})
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="text-xs text-[#94A3B8] font-mono">
              {host.mode === 'live-debian'
                ? 'Live systemctl control active'
                : 'Workbench simulation · Deploy to Debian 13 for live systemctl'}
            </span>
            <button
              type="button"
              disabled={provisioningUnits || busyUnit !== null}
              onClick={() => void handleProvisionAllUnits()}
              className="inline-flex items-center gap-1.5 rounded-md border border-[#22C55E]/50 bg-[#0F241A] px-3 py-1.5 text-xs font-medium text-[#EEF2F6] hover:border-[#22C55E] hover:bg-[#143022] disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 text-[#22C55E] ${provisioningUnits ? 'animate-spin' : ''}`}
              />
              <span>{provisioningUnits ? 'Syncing Units...' : 'Sync & Provision Units'}</span>
            </button>
            <GitHubUpdateButton
              checking={githubUpdate.checking}
              applying={githubUpdate.applying}
              updateAvailable={githubUpdate.status?.updateAvailable}
              canApply={githubUpdate.status?.canApplyInWebUi}
              behindBy={githubUpdate.status?.behindBy}
              onClick={() => void githubUpdate.checkForUpdates()}
              onApply={() => void githubUpdate.applyUpdate()}
            />
            <button
              type="button"
              disabled={loadingModules}
              onClick={() => void handleShowLoadedModules()}
              className="inline-flex items-center gap-1.5 rounded-md border border-[#222B38] bg-[#181F29] px-3 py-1.5 text-xs font-medium text-[#EEF2F6] hover:border-[#38BDF8] disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {loadingModules ? (
                <RefreshCw className="h-3.5 w-3.5 text-[#38BDF8] animate-spin" />
              ) : (
                <Terminal className="h-3.5 w-3.5 text-[#38BDF8]" />
              )}
              <span>{loadingModules ? 'Checking Modules...' : 'Show Loaded Modules'}</span>
            </button>
            <button
              type="button"
              disabled={syncingHosts}
              onClick={() => void handleSyncAllHostFiles()}
              className="inline-flex items-center gap-1.5 rounded-md border border-[#0284C7]/60 bg-[#0C2438] px-3 py-1.5 text-xs font-medium text-[#EEF2F6] hover:border-[#38BDF8] hover:bg-[#10304B] disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {syncingHosts ? (
                <RefreshCw className="h-3.5 w-3.5 text-[#38BDF8] animate-spin" />
              ) : (
                <Download className="h-3.5 w-3.5 text-[#38BDF8]" />
              )}
              <span>{syncingHosts ? 'Updating Host Files...' : 'Update All Host Files'}</span>
            </button>
            <div className="flex items-center gap-2 border-l border-[#222B38] pl-2.5">
              <button
                type="button"
                disabled={executingPowerAction !== null}
                onClick={() => setConfirmPowerAction('reboot')}
                title={`Reboot ${host.hostname}`}
                className="inline-flex items-center gap-1.5 rounded-md border border-[#F59E0B]/50 bg-[#231A0B] px-3 py-1.5 text-xs font-medium text-[#FCD34D] hover:border-[#F59E0B] hover:bg-[#2F220E] disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <RotateCw
                  className={`h-3.5 w-3.5 text-[#F59E0B] ${
                    executingPowerAction === 'reboot' ? 'animate-spin' : ''
                  }`}
                />
                <span>{executingPowerAction === 'reboot' ? 'Rebooting...' : 'Reboot System'}</span>
              </button>
              <button
                type="button"
                disabled={executingPowerAction !== null}
                onClick={() => setConfirmPowerAction('shutdown')}
                title={`Shut down ${host.hostname}`}
                className="inline-flex items-center gap-1.5 rounded-md border border-[#EF4444]/50 bg-[#261114] px-3 py-1.5 text-xs font-medium text-[#FCA5A5] hover:border-[#EF4444] hover:bg-[#35161B] disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Power className="h-3.5 w-3.5 text-[#EF4444]" />
                <span>
                  {executingPowerAction === 'shutdown' ? 'Shutting Down...' : 'Shutdown System'}
                </span>
              </button>
            </div>
          </div>
        </div>

        {powerNotice && (
          <div
            role="status"
            className={`flex items-center justify-between gap-3 border-b px-5 py-2.5 text-xs ${
              powerNotice.kind === 'error'
                ? 'border-[#DC2626]/40 bg-[#261114] text-[#FCA5A5]'
                : powerNotice.kind === 'warn'
                ? 'border-[#F59E0B]/40 bg-[#231A0B] text-[#FCD34D]'
                : 'border-[#0284C7]/40 bg-[#0C2438] text-[#BAE6FD]'
            }`}
          >
            <div className="flex items-center gap-2">
              <Power className="h-3.5 w-3.5 shrink-0" />
              <span>{powerNotice.message}</span>
            </div>
            <button
              type="button"
              onClick={() => setPowerNotice(null)}
              aria-label="Dismiss system power notice"
              className="opacity-75 hover:opacity-100 cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {provisionSummary && (
          <div className="border-b border-[#222B38] bg-[#0D131B] px-5 py-3 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="font-medium text-[#EEF2F6]">{provisionSummary.message}</span>
              <button
                type="button"
                onClick={() => setProvisionSummary(null)}
                aria-label="Dismiss provision status"
                className="text-[#64748B] hover:text-[#CBD5E1] cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
            {provisionSummary.warnings.length > 0 && (
              <ul className="mt-1.5 space-y-0.5 font-mono text-[11px] text-[#F59E0B]">
                {provisionSummary.warnings.map((w, idx) => (
                  <li key={idx}>• {w}</li>
                ))}
              </ul>
            )}
          </div>
        )}

        <GitHubUpdateBanner
          status={githubUpdate.status}
          applyResult={githubUpdate.applyResult}
          error={githubUpdate.error}
          errorOutput={githubUpdate.errorOutput}
          applying={githubUpdate.applying}
          checking={githubUpdate.checking}
          reloadingAfterRestart={githubUpdate.reloadingAfterRestart}
          onApply={() => void githubUpdate.applyUpdate()}
          onRecheck={() => void githubUpdate.checkForUpdates()}
          onDismiss={githubUpdate.dismiss}
          borderBottomOnly
        />

        {hostSyncError && (
          <div
            role="alert"
            className="flex items-center justify-between gap-3 border-b border-[#DC2626]/40 bg-[#261114] px-5 py-2.5 text-xs text-[#FCA5A5]"
          >
            <span>{hostSyncError}</span>
            <button
              type="button"
              onClick={() => setHostSyncError(null)}
              aria-label="Dismiss error"
              className="text-[#FCA5A5] hover:text-white cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {hostSyncMeta && !hostSyncResults && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#222B38] bg-[#0D131B] px-5 py-2 text-[11px] text-[#94A3B8]">
            <div className="flex flex-wrap items-center gap-3">
              <span className="inline-flex items-center gap-1.5 font-mono text-[#CBD5E1]">
                <Clock className="h-3 w-3 text-[#38BDF8]" />
                Auto Host Sync: every {hostSyncMeta.intervalHours}h
              </span>
              <span className="font-mono">
                Last Sync:{' '}
                <span className="text-[#EEF2F6]">
                  {hostSyncMeta.lastSyncAt
                    ? new Date(hostSyncMeta.lastSyncAt).toLocaleString()
                    : 'Pending initial sync'}
                </span>
                {hostSyncMeta.lastTrigger ? ` (${hostSyncMeta.lastTrigger})` : ''}
              </span>
              {hostSyncMeta.nextSyncAt && (
                <span className="font-mono">
                  Next:{' '}
                  <span className="text-[#CBD5E1]">
                    {new Date(hostSyncMeta.nextSyncAt).toLocaleString()}
                  </span>
                </span>
              )}
            </div>
            <span className="font-mono text-[10px] text-[#64748B]">
              Private YSF/P25/NXDN hosts auto-merged on every sync
            </span>
          </div>
        )}

        {hostSyncResults && (
          <div className="border-b border-[#222B38] bg-[#0D141C] px-5 py-3">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
              <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-[#EEF2F6]">
                <Check className="h-3.5 w-3.5 text-[#22C55E]" />
                <span>Host Files Updated (DMR, YSF, P25, NXDN)</span>
                {hostSyncMeta?.lastSyncAt && (
                  <span className="font-mono text-[11px] text-[#94A3B8]">
                    · Synced {new Date(hostSyncMeta.lastSyncAt).toLocaleString()} (Next 12h auto-sync:{' '}
                    {hostSyncMeta.nextSyncAt
                      ? new Date(hostSyncMeta.nextSyncAt).toLocaleString()
                      : 'scheduled'}
                    )
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={() => setHostSyncResults(null)}
                aria-label="Dismiss host update summary"
                className="text-[#64748B] hover:text-[#CBD5E1] cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
              {hostSyncResults.map((item) => (
                <div
                  key={item.mode}
                  className="rounded border border-[#1E2734] bg-[#11161D] px-3 py-2 font-mono text-[11px]"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-[#EEF2F6]">{item.fileName}</span>
                    <span className="text-[#38BDF8] tabular-nums">{item.count} hosts</span>
                  </div>
                  <div className="mt-1 flex items-center justify-between gap-2 text-[#94A3B8]">
                    <span className="truncate" title={item.source}>
                      Source: {item.source}
                    </span>
                    {item.privateCount && item.privateCount > 0 ? (
                      <span className="text-[#F59E0B] shrink-0">* {item.privateCount} private</span>
                    ) : null}
                  </div>
                  <div className="mt-0.5 text-[10px] text-[#64748B] truncate">
                    {item.writtenToHost
                      ? `Merged & synced to ${item.livePath}`
                      : 'Cached locally (host-cache/)'}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {asteriskModulesError && (
          <div
            role="alert"
            className="flex items-center justify-between gap-3 border-b border-[#DC2626]/40 bg-[#261114] px-5 py-2.5 text-xs text-[#FCA5A5]"
          >
            <span>{asteriskModulesError}</span>
            <button
              type="button"
              onClick={() => setAsteriskModulesError(null)}
              aria-label="Dismiss Asterisk modules error"
              className="text-[#FCA5A5] hover:text-white cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {asteriskModules && (
          <div className="border-b border-[#222B38] bg-[#0D141C] px-5 py-3.5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <Terminal className="h-3.5 w-3.5 text-[#38BDF8]" />
                <span className="font-semibold text-[#EEF2F6]">Asterisk Loaded Modules</span>
                <code className="rounded border border-[#1E2734] bg-[#0B0F14] px-2 py-0.5 font-mono text-[11px] text-[#38BDF8]">
                  {asteriskModules.command}
                </code>
                <span className="font-mono text-[11px] text-[#64748B] tabular-nums">
                  Checked {formatLogTime(asteriskModules.checkedAt)}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={loadingModules}
                  onClick={() => void handleShowLoadedModules()}
                  className="inline-flex items-center gap-1 rounded border border-[#222B38] bg-[#11161D] px-2.5 py-1 text-[11px] text-[#CBD5E1] hover:border-[#38BDF8] disabled:opacity-50 cursor-pointer"
                >
                  <RefreshCw className={`h-3 w-3 ${loadingModules ? 'animate-spin' : ''}`} />
                  <span>Refresh</span>
                </button>
                {asteriskModules.output && (
                  <button
                    type="button"
                    onClick={() => void handleCopyModulesOutput()}
                    className="inline-flex items-center gap-1 rounded border border-[#222B38] bg-[#11161D] px-2.5 py-1 text-[11px] text-[#CBD5E1] hover:border-[#38BDF8] cursor-pointer"
                  >
                    {copiedModules ? (
                      <>
                        <Check className="h-3 w-3 text-[#22C55E]" />
                        <span>Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-3 w-3" />
                        <span>Copy</span>
                      </>
                    )}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setAsteriskModules(null);
                    setAsteriskModulesError(null);
                  }}
                  aria-label="Close loaded modules output"
                  className="text-[#64748B] hover:text-[#CBD5E1] cursor-pointer"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            {asteriskModules.coreModules && asteriskModules.coreModules.length > 0 && (
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
                {asteriskModules.coreModules.map((mod) => (
                  <div
                    key={mod.module}
                    className="rounded border border-[#1E2734] bg-[#11161D] px-3 py-2 font-mono text-[11px]"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-[#EEF2F6]">{mod.module}</span>
                      <span
                        className={
                          !asteriskModules.available
                            ? 'text-[#94A3B8]'
                            : mod.loaded
                            ? 'text-[#22C55E]'
                            : 'text-[#EF4444]'
                        }
                      >
                        {!asteriskModules.available
                          ? 'Preview'
                          : mod.loaded
                          ? 'Loaded'
                          : 'Not Loaded'}
                      </span>
                    </div>
                    <div className="mt-1 text-[10px] text-[#64748B]">
                      {mod.module === 'app_rpt.so'
                        ? 'Core ASL3 app_rpt module'
                        : mod.configuredInModulesConf
                        ? 'modules.conf: load => enabled'
                        : 'modules.conf: load => pending deploy'}
                    </div>
                  </div>
                ))}
              </div>
            )}

            <pre className="max-h-56 overflow-auto rounded-md border border-[#1E2734] bg-[#0B0F14] p-3 font-mono text-[11.5px] leading-relaxed text-[#CBD5E1] whitespace-pre-wrap">
              {asteriskModules.output || '(no output returned)'}
            </pre>
          </div>
        )}

        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-[#1E2734] text-[#94A3B8]">
                <th className="px-5 py-2.5 font-medium">Service Unit</th>
                <th className="px-4 py-2.5 font-medium">State</th>
                <th className="px-4 py-2.5 font-medium">Bound Sockets</th>
                <th className="px-4 py-2.5 font-medium text-right">PID</th>
                <th className="px-4 py-2.5 font-medium text-right">Memory</th>
                <th className="px-4 py-2.5 font-medium text-right">Uptime</th>
                <th className="px-5 py-2.5 font-medium text-right">Controls</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1A222E]">
              {slugGroups.map((group) => {
                const groupRunning = group.units.filter(
                  (u) => u.loadState !== 'not-found' && u.status === 'running'
                ).length;
                const countColor =
                  groupRunning === group.units.length
                    ? 'text-[#22C55E]'
                    : groupRunning > 0
                    ? 'text-[#F59E0B]'
                    : 'text-[#64748B]';
                return (
                  <Fragment key={`slug-group-${group.slug}`}>
                    <tr className="bg-[#0D131B] border-t border-[#222B38]">
                      <td colSpan={7} className="px-5 py-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2 text-[11px]">
                            <span className="font-mono font-semibold text-[#38BDF8]">
                              @{group.slug}
                            </span>
                            {group.bridgeName && (
                              <span className="font-medium text-[#EEF2F6]">
                                {group.bridgeName}
                              </span>
                            )}
                            {group.bridgeMode && (
                              <span className="font-mono text-[#94A3B8]">
                                · {group.bridgeMode}
                              </span>
                            )}
                            {group.bridgeNode && (
                              <span className="font-mono text-[#94A3B8]">
                                · Node {group.bridgeNode}
                              </span>
                            )}
                          </div>
                          <span className={`font-mono text-[11px] tabular-nums ${countColor}`}>
                            {groupRunning}/{group.units.length} active
                          </span>
                        </div>
                      </td>
                    </tr>
                    {group.units.map(renderServiceRow)}
                  </Fragment>
                );
              })}

              {webPyucGroupServices.length > 0 && (() => {
                const webPyucRunning = webPyucGroupServices.filter(
                  (u) => u.loadState !== 'not-found' && u.status === 'running'
                ).length;
                const webPyucCountColor =
                  webPyucRunning === webPyucGroupServices.length
                    ? 'text-[#22C55E]'
                    : webPyucRunning > 0
                    ? 'text-[#F59E0B]'
                    : 'text-[#64748B]';
                return (
                  <Fragment key="web-pyuc-service-group">
                    <tr className="bg-[#0D141E] border-t border-[#222B38]">
                      <td colSpan={7} className="px-5 py-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2 text-[11px]">
                            <span className="font-semibold text-[#EEF2F6]">
                              DVSwitch USRP Client (Web pyUC) Service Group
                            </span>
                            <span className="font-mono text-[#38BDF8]">
                              {WEB_PYUC_TARGET_UNIT}
                            </span>
                            <span className="font-mono text-[#94A3B8]">
                              · Standalone Module · Exclusive ASL3 Node {webPyuc?.aslNodeNumber || WEB_PYUC_ASL_NODE_NUMBER} (USRP {webPyuc?.usrpTxPort || WEB_PYUC_USRP_TX_PORT}/{webPyuc?.usrpRxPort || WEB_PYUC_USRP_RX_PORT}) · 10m Auto-Stop
                            </span>
                          </div>
                          <div className="flex items-center gap-2.5">
                            <span className={`font-mono text-[11px] tabular-nums ${webPyucCountColor}`}>
                              {webPyucRunning}/{webPyucGroupServices.length} active
                            </span>
                            <button
                              type="button"
                              disabled={webPyucGroupBusy !== null}
                              onClick={() =>
                                void handleWebPyucGroupAction(webPyucRunning > 0 ? 'stop' : 'start')
                              }
                              className={`inline-flex items-center gap-1 rounded border px-2.5 py-0.5 text-[11px] font-medium transition-colors cursor-pointer disabled:opacity-50 ${
                                webPyucRunning > 0
                                  ? 'border-[#DC2626]/60 bg-[#2A1215] text-[#FCA5A5] hover:bg-[#3A161B]'
                                  : 'border-[#16A34A]/60 bg-[#0D2318] text-[#86EFAC] hover:bg-[#123022]'
                              }`}
                            >
                              {webPyucRunning > 0 ? (
                                <>
                                  <Square className="h-2.5 w-2.5 fill-current" />
                                  <span>{webPyucGroupBusy === 'stop' ? 'Stopping...' : 'Stop Group'}</span>
                                </>
                              ) : (
                                <>
                                  <Play className="h-2.5 w-2.5 fill-current" />
                                  <span>{webPyucGroupBusy === 'start' ? 'Starting...' : 'Start Group'}</span>
                                </>
                              )}
                            </button>
                          </div>
                        </div>
                      </td>
                    </tr>
                    {webPyucGroupServices.map(renderServiceRow)}
                  </Fragment>
                );
              })()}

              {coreServices.length > 0 && (
                <>
                  {(slugGroups.length > 0 || webPyucGroupServices.length > 0) && (
                    <tr className="bg-[#0D131B] border-t border-[#222B38]">
                      <td colSpan={7} className="px-5 py-2">
                        <div className="flex items-center justify-between gap-2 text-[11px]">
                          <span className="font-semibold uppercase tracking-wider text-[#94A3B8]">
                            Core &amp; Host Services
                          </span>
                          <span className="font-mono text-[#94A3B8] tabular-nums">
                            {
                              coreServices.filter(
                                (u) => u.loadState !== 'not-found' && u.status === 'running'
                              ).length
                            }
                            /{coreServices.length} active
                          </span>
                        </div>
                      </td>
                    </tr>
                  )}
                  {coreServices.map(renderServiceRow)}
                </>
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Live Journal / Bridge Log Stream */}
      <section className="rounded-md border border-[#222B38] bg-[#11161D]">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#222B38] px-5 py-3.5">
          <div>
            <h3 className="text-sm font-semibold text-[#EEF2F6]">Bridge & Vocoder Journal</h3>
            <p className="text-xs text-[#94A3B8] font-mono tabular-nums">
              {filteredLogs.length} entries {paused ? '· Stream paused' : '· Live stream'}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={unitFilter}
              onChange={(e) => setUnitFilter(e.target.value)}
              aria-label="Filter logs by service unit"
              className="rounded-md border border-[#222B38] bg-[#0B0F14] px-2.5 py-1.5 font-mono text-xs text-[#CBD5E1] focus:border-[#38BDF8] focus:outline-none"
            >
              <option value="ALL">All Units</option>
              {slugGroups.length > 0 ? (
                <>
                  {slugGroups.map((group) => (
                    <optgroup
                      key={`opt-${group.slug}`}
                      label={
                        group.bridgeName
                          ? `@${group.slug} — ${group.bridgeName}`
                          : `@${group.slug}`
                      }
                    >
                      {group.units.map((s) => (
                        <option key={s.unit} value={s.unit}>
                          {s.label}
                        </option>
                      ))}
                    </optgroup>
                  ))}
                  {coreServices.length > 0 && (
                    <optgroup label="Core & Host Services">
                      {coreServices.map((s) => (
                        <option key={s.unit} value={s.unit}>
                          {s.label}
                        </option>
                      ))}
                    </optgroup>
                  )}
                </>
              ) : (
                services.map((s) => (
                  <option key={s.unit} value={s.unit}>
                    {s.label}
                  </option>
                ))
              )}
            </select>

            <select
              value={levelFilter}
              onChange={(e) => setLevelFilter(e.target.value)}
              aria-label="Filter logs by severity"
              className="rounded-md border border-[#222B38] bg-[#0B0F14] px-2.5 py-1.5 font-mono text-xs text-[#CBD5E1] focus:border-[#38BDF8] focus:outline-none"
            >
              <option value="ALL">All Levels</option>
              <option value="INFO">INFO</option>
              <option value="WARN">WARN</option>
              <option value="ERROR">ERROR</option>
            </select>

            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#64748B]" />
              <input
                type="search"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Search journal"
                className="w-44 rounded-md border border-[#222B38] bg-[#0B0F14] py-1.5 pl-8 pr-3 text-xs text-[#EEF2F6] placeholder-[#64748B] focus:border-[#38BDF8] focus:outline-none"
              />
            </div>

            <button
              type="button"
              onClick={togglePause}
              className="inline-flex items-center gap-1.5 rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-1.5 text-xs font-medium text-[#CBD5E1] hover:border-[#38BDF8] whitespace-nowrap shrink-0 cursor-pointer"
            >
              {paused ? <Play className="h-3.5 w-3.5 text-[#22C55E]" /> : <Pause className="h-3.5 w-3.5" />}
              <span>{paused ? 'Resume' : 'Pause'}</span>
            </button>

            <button
              type="button"
              onClick={handleCopyLogs}
              className="inline-flex items-center gap-1.5 rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-1.5 text-xs font-medium text-[#CBD5E1] hover:border-[#38BDF8] whitespace-nowrap shrink-0 cursor-pointer"
            >
              {copiedLogs ? (
                <>
                  <Check className="h-3.5 w-3.5 text-[#22C55E]" />
                  <span>Copied</span>
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" />
                  <span>Copy</span>
                </>
              )}
            </button>
          </div>
        </div>

        <div className="max-h-[380px] overflow-auto bg-[#0D1219] p-4 font-mono text-[11.5px] leading-relaxed">
          {filteredLogs.length === 0 ? (
            <div className="py-8 text-center text-[#64748B]">
              No journal entries match the selected filters.
            </div>
          ) : (
            <div className="space-y-1">
              {filteredLogs.map((entry) => {
                const levelColor =
                  entry.level === 'ERROR'
                    ? 'text-[#EF4444]'
                    : entry.level === 'WARN'
                    ? 'text-[#F59E0B]'
                    : 'text-[#38BDF8]';
                return (
                  <div key={entry.id} className="flex gap-3 hover:bg-[#141B25] px-2 py-0.5 rounded">
                    <span className="shrink-0 text-[#64748B] tabular-nums">
                      {formatLogTime(entry.timestamp)}
                    </span>
                    <span className={`w-11 shrink-0 font-semibold ${levelColor}`}>
                      {entry.level}
                    </span>
                    <span className="w-40 shrink-0 truncate text-[#94A3B8]">
                      {entry.unit.replace('.service', '')}
                    </span>
                    <span className="min-w-0 flex-1 text-[#CBD5E1] break-words">
                      {entry.message}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </section>

      {confirmPowerAction && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="host-power-modal-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
        >
          <div className="w-full max-w-md rounded-md border border-[#222B38] bg-[#11161D] shadow-2xl">
            <div className="flex items-center justify-between border-b border-[#222B38] px-5 py-3.5">
              <div className="flex items-center gap-2">
                <AlertTriangle
                  className={`h-4 w-4 ${
                    confirmPowerAction === 'shutdown' ? 'text-[#EF4444]' : 'text-[#F59E0B]'
                  }`}
                />
                <h3 id="host-power-modal-title" className="text-sm font-semibold text-[#EEF2F6]">
                  {confirmPowerAction === 'reboot'
                    ? `Reboot ${host.hostname}?`
                    : `Shut Down ${host.hostname}?`}
                </h3>
              </div>
              <button
                type="button"
                disabled={executingPowerAction !== null}
                onClick={() => setConfirmPowerAction(null)}
                aria-label="Cancel power action"
                className="text-[#64748B] hover:text-[#CBD5E1] disabled:opacity-40 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-3 px-5 py-4 text-xs text-[#CBD5E1]">
              <p className="leading-relaxed">
                {confirmPowerAction === 'reboot'
                  ? `This will immediately reboot the Debian host (${host.hostname}). Active AllStarLink, Analog_Bridge, MMDVM_Bridge, and WebGUI connections will disconnect for 30–60 seconds while the machine restarts.`
                  : `This will safely stop all DVSwitch and AllStarLink services and power off the Debian host (${host.hostname}). You will need physical power or Wake-on-LAN access to turn the machine back on.`}
              </p>
              {host.mode !== 'live-debian' && (
                <div className="rounded border border-[#0284C7]/40 bg-[#0C2438] px-3 py-2 text-[11px] text-[#BAE6FD]">
                  Workbench preview mode detected — confirming will record a simulated{' '}
                  {confirmPowerAction} event without shutting down this preview container.
                </div>
              )}
            </div>

            <div className="flex items-center justify-end gap-2 border-t border-[#222B38] px-5 py-3">
              <button
                type="button"
                disabled={executingPowerAction !== null}
                onClick={() => setConfirmPowerAction(null)}
                className="rounded-md border border-[#222B38] bg-[#0B0F14] px-3.5 py-1.5 text-xs font-medium text-[#CBD5E1] hover:border-[#334155] disabled:opacity-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={executingPowerAction !== null}
                onClick={() => void handleConfirmPowerAction()}
                className={`inline-flex items-center gap-1.5 rounded-md px-3.5 py-1.5 text-xs font-semibold text-white disabled:opacity-50 cursor-pointer ${
                  confirmPowerAction === 'shutdown'
                    ? 'bg-[#DC2626] hover:bg-[#B91C1C]'
                    : 'bg-[#D97706] hover:bg-[#B45309]'
                }`}
              >
                {confirmPowerAction === 'reboot' ? (
                  <RotateCw
                    className={`h-3.5 w-3.5 ${
                      executingPowerAction === 'reboot' ? 'animate-spin' : ''
                    }`}
                  />
                ) : (
                  <Power className="h-3.5 w-3.5" />
                )}
                <span>
                  {executingPowerAction === 'reboot'
                    ? 'Rebooting...'
                    : executingPowerAction === 'shutdown'
                    ? 'Shutting Down...'
                    : confirmPowerAction === 'reboot'
                    ? 'Confirm Reboot'
                    : 'Confirm Shutdown'}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
