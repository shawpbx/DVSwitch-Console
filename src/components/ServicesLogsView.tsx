import { useMemo, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  Pause,
  Play,
  RefreshCw,
  RotateCw,
  Search,
  Square,
  Terminal,
  X,
} from 'lucide-react';
import type { HostEnvironment, LogEntry, ServiceUnit } from '../types/dvswitch';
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
  livePath?: string;
  writtenToHost?: boolean;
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
  logs: LogEntry[];
  githubCheckTrigger?: number;
  onServiceAction: (unit: string, action: 'start' | 'stop' | 'restart') => Promise<void>;
  onRefreshSnapshot?: () => Promise<void> | void;
  onNotice?: (message: string) => void;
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
  logs,
  githubCheckTrigger,
  onServiceAction,
  onRefreshSnapshot,
  onNotice,
}: ServicesLogsViewProps) {
  const [busyUnit, setBusyUnit] = useState<string | null>(null);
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
  const [hostSyncError, setHostSyncError] = useState<string | null>(null);
  const [loadingModules, setLoadingModules] = useState(false);
  const [asteriskModules, setAsteriskModules] = useState<AsteriskModulesResult | null>(null);
  const [asteriskModulesError, setAsteriskModulesError] = useState<string | null>(null);
  const [copiedModules, setCopiedModules] = useState(false);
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
        error?: string;
      };
      if (!res.ok || !Array.isArray(payload.results)) {
        setHostSyncError(payload.error ?? `Host file sync failed (HTTP ${res.status}).`);
        return;
      }
      setHostSyncResults(payload.results);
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

  const runningCount = services.filter((s) => s.status === 'running').length;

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
          </div>
        </div>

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

        {hostSyncResults && (
          <div className="border-b border-[#222B38] bg-[#0D141C] px-5 py-3">
            <div className="flex items-center justify-between gap-2 mb-2">
              <div className="flex items-center gap-2 text-xs font-medium text-[#EEF2F6]">
                <Check className="h-3.5 w-3.5 text-[#22C55E]" />
                <span>Host Files Updated (DMR, YSF, P25, NXDN)</span>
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
                  <div className="mt-1 text-[#94A3B8] truncate" title={item.source}>
                    Source: {item.source}
                  </div>
                  <div className="mt-0.5 text-[10px] text-[#64748B] truncate">
                    {item.writtenToHost
                      ? `Synced to ${item.livePath}`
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
              {services.map((svc) => {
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
              })}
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
              {services.map((s) => (
                <option key={s.unit} value={s.unit}>
                  {s.label}
                </option>
              ))}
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
    </div>
  );
}
