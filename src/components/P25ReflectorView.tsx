import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  Download,
  FileCode2,
  Power,
  Radio,
  RefreshCw,
  RotateCcw,
  Save,
  Users,
} from 'lucide-react';
import type {
  DeployConfigResult,
  HostEnvironment,
  P25ReflectorClient,
  P25ReflectorClientsResponse,
  P25ReflectorConfig,
} from '../types/dvswitch';
import {
  generateP25ReflectorIni,
  generatePrivateP25HostsLine,
  getLocalP25HostNumber,
} from '../lib/generators';
import { authFetch } from '../lib/auth';

const CONNECTED_NODES_REFRESH_SEC = 120;

interface P25ReflectorViewProps {
  host: HostEnvironment;
  config: P25ReflectorConfig;
  onSaveConfig: (config: P25ReflectorConfig) => Promise<{ ok: boolean; error?: string }>;
  onDeployConfig: (restartService?: boolean) => Promise<DeployConfigResult | null>;
  onImportFromHost: () => Promise<{ ok: boolean; error?: string }>;
}

const LOG_LEVELS = [
  { value: 0, label: '0 — No logging' },
  { value: 1, label: '1 — Debug' },
  { value: 2, label: '2 — Message' },
  { value: 3, label: '3 — Info' },
  { value: 4, label: '4 — Warning' },
  { value: 5, label: '5 — Error' },
  { value: 6, label: '6 — Fatal' },
];

export function P25ReflectorView({
  host,
  config,
  onSaveConfig,
  onDeployConfig,
  onImportFromHost,
}: P25ReflectorViewProps) {
  const [draft, setDraft] = useState<P25ReflectorConfig>(config);
  const [saving, setSaving] = useState(false);
  const [deploying, setDeploying] = useState(false);
  const [importing, setImporting] = useState(false);
  const [copied, setCopied] = useState(false);
  const [savedFeedback, setSavedFeedback] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [deployResult, setDeployResult] = useState<DeployConfigResult | null>(null);
  const [connectedNodes, setConnectedNodes] = useState<P25ReflectorClient[]>([]);
  const [nodesCheckedAt, setNodesCheckedAt] = useState<string | null>(null);
  const [nodesLogFile, setNodesLogFile] = useState<string | null>(null);
  const [loadingNodes, setLoadingNodes] = useState(false);
  const [secondsUntilRefresh, setSecondsUntilRefresh] = useState(CONNECTED_NODES_REFRESH_SEC);

  const fetchConnectedNodes = useCallback(async () => {
    setLoadingNodes(true);
    try {
      const res = await authFetch('/api/p25-reflector/clients', { cache: 'no-store' });
      if (!res.ok) return;
      const data = (await res.json()) as P25ReflectorClientsResponse;
      setConnectedNodes(data.clients ?? []);
      setNodesCheckedAt(data.checkedAt);
      setNodesLogFile(data.logFile);
      setSecondsUntilRefresh(CONNECTED_NODES_REFRESH_SEC);
    } catch {
      // Keep last known node list on transient error
    } finally {
      setLoadingNodes(false);
    }
  }, []);

  useEffect(() => {
    void fetchConnectedNodes();
    const pollInterval = window.setInterval(() => {
      void fetchConnectedNodes();
    }, CONNECTED_NODES_REFRESH_SEC * 1000);
    const tickInterval = window.setInterval(() => {
      setSecondsUntilRefresh((prev) => (prev > 1 ? prev - 1 : CONNECTED_NODES_REFRESH_SEC));
    }, 1000);
    return () => {
      window.clearInterval(pollInterval);
      window.clearInterval(tickInterval);
    };
  }, [fetchConnectedNodes]);

  useEffect(() => {
    setDraft(config);
  }, [config]);

  const isDirty = useMemo(
    () => JSON.stringify(draft) !== JSON.stringify(config),
    [draft, config]
  );

  const previewIni = useMemo(() => generateP25ReflectorIni(draft), [draft]);
  const previewHostLine = useMemo(() => generatePrivateP25HostsLine(draft), [draft]);
  const effectiveLocalHostNum = useMemo(() => getLocalP25HostNumber(draft), [draft]);

  const updateDraft = (patch: Partial<P25ReflectorConfig>) => {
    setSavedFeedback(false);
    setErrorMessage(null);
    setDraft((prev) => ({ ...prev, ...patch }));
  };

  const handleSave = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setErrorMessage(null);
    setSaving(true);
    try {
      const res = await onSaveConfig(draft);
      if (!res.ok) {
        setErrorMessage(res.error ?? 'Failed to save P25Reflector configuration.');
        return;
      }
      setSavedFeedback(true);
      window.setTimeout(() => setSavedFeedback(false), 2400);
    } finally {
      setSaving(false);
    }
  };

  const handleDeploy = async () => {
    setErrorMessage(null);
    setDeploying(true);
    try {
      const saveRes = await onSaveConfig(draft);
      if (!saveRes.ok) {
        setErrorMessage(saveRes.error ?? 'Failed to save P25Reflector configuration.');
        return;
      }
      const res = await onDeployConfig(true);
      if (res) setDeployResult(res);
      void fetchConnectedNodes();
    } finally {
      setDeploying(false);
    }
  };

  const handleImport = async () => {
    setErrorMessage(null);
    setImporting(true);
    try {
      const res = await onImportFromHost();
      if (!res.ok) {
        setErrorMessage(res.error ?? 'Unable to read /opt/P25Reflector/P25Reflector.ini.');
      }
    } finally {
      setImporting(false);
    }
  };

  const handleCopyIni = async () => {
    await navigator.clipboard.writeText(previewIni);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div className="space-y-6">
      {/* Header / Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-md border border-[#222B38] bg-[#11161D] px-5 py-4">
        <div>
          <h2 className="text-sm font-semibold text-[#EEF2F6]">
            P25Reflector Configuration (DVSwitch)
          </h2>
          <p className="mt-0.5 text-xs text-[#94A3B8]">
            Manage <span className="font-mono text-[#CBD5E1]">/opt/P25Reflector/P25Reflector.ini</span>, UDP reflector port, DMR/P25 ID lookup file, and{' '}
            <span className="font-mono text-[#CBD5E1]">p25reflector.service</span> boot behavior
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isDirty && (
            <span className="font-mono text-[11px] text-[#F59E0B] whitespace-nowrap">
              Unsaved edits
            </span>
          )}
          {savedFeedback && !isDirty && (
            <span className="font-mono text-[11px] text-[#22C55E] whitespace-nowrap">
              Saved
            </span>
          )}
          {host.mode === 'live-debian' && (
            <button
              type="button"
              disabled={importing || saving || deploying}
              onClick={() => void handleImport()}
              className="inline-flex items-center gap-1.5 rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 text-xs font-medium text-[#CBD5E1] hover:border-[#38BDF8] disabled:opacity-40 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="h-3.5 w-3.5" />
              <span>{importing ? 'Importing...' : 'Import from Host'}</span>
            </button>
          )}
          <button
            type="button"
            disabled={!isDirty || saving || deploying}
            onClick={() => {
              setDraft(config);
              setErrorMessage(null);
              setSavedFeedback(false);
            }}
            className="inline-flex items-center gap-1.5 rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 text-xs font-medium text-[#CBD5E1] hover:border-[#334155] disabled:opacity-40 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>Revert</span>
          </button>
          <button
            type="button"
            disabled={saving || deploying}
            onClick={() => void handleSave()}
            className="inline-flex items-center gap-1.5 rounded-md border border-[#222B38] bg-[#181F29] px-3.5 py-2 text-xs font-medium text-[#EEF2F6] hover:border-[#38BDF8] disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Save className="h-3.5 w-3.5" />
            <span>{saving ? 'Saving...' : 'Save Settings'}</span>
          </button>
          <button
            type="button"
            disabled={deploying || saving}
            onClick={() => void handleDeploy()}
            className="inline-flex items-center gap-1.5 rounded-md bg-[#0284C7] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#0369A1] disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${deploying ? 'animate-spin' : ''}`} />
            <span>
              {deploying
                ? 'Applying...'
                : draft.enableAtBoot
                ? 'Write INI & Restart P25Reflector'
                : 'Write INI & Apply Boot State'}
            </span>
          </button>
        </div>
      </div>

      {/* Deploy Confirmation */}
      {deployResult && (
        <div
          className={`rounded-md border px-4 py-3 text-xs ${
            deployResult.warnings.length > 0
              ? 'border-[#F59E0B]/40 bg-[#1F170A] text-[#FCD34D]'
              : 'border-[#22C55E]/40 bg-[#0D2115] text-[#86EFAC]'
          }`}
        >
          <div className="font-medium">
            {deployResult.mode === 'live-debian'
              ? `Wrote ${deployResult.writtenFiles.join(', ')} (${deployResult.restartedServices.join(', ') || 'service disabled at boot'}).`
              : `Staged ${deployResult.writtenFiles.join(', ')} (workbench preview).`}
          </div>
          {deployResult.warnings.length > 0 && (
            <div className="mt-1 font-mono text-[11px] text-[#FCA5A5]">
              {deployResult.warnings.join(' | ')}
            </div>
          )}
        </div>
      )}

      {/* Error Alert */}
      {errorMessage && (
        <div
          role="alert"
          className="flex items-start gap-3 rounded-md border border-[#DC2626]/50 bg-[#261114] px-4 py-3 text-xs text-[#FCA5A5]"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#EF4444]" />
          <div>{errorMessage}</div>
        </div>
      )}

      {/* Connected Nodes Panel (Auto-refreshes every 2 minutes) */}
      <section className="rounded-md border border-[#222B38] bg-[#11161D]">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#222B38] px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <Users className="h-4 w-4 text-[#38BDF8]" />
            <div>
              <h3 className="text-sm font-semibold text-[#EEF2F6]">
                Connected Nodes ({connectedNodes.length})
              </h3>
              <p className="text-xs text-[#94A3B8]">
                {nodesLogFile
                  ? `Parsed from ${nodesLogFile} · auto-updates every 2 minutes`
                  : `Monitoring ${draft.filePath || '/var/log/mmdvm'}/${draft.fileRoot || 'P25Reflector'}-*.log · auto-updates every 2 minutes`}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <span className="font-mono text-[11px] text-[#94A3B8] tabular-nums">
              {nodesCheckedAt ? `Updated ${new Date(nodesCheckedAt).toLocaleTimeString()}` : 'Not checked yet'}
              {' · '}
              Next in {Math.floor(secondsUntilRefresh / 60)}:
              {String(secondsUntilRefresh % 60).padStart(2, '0')}
            </span>
            <button
              type="button"
              disabled={loadingNodes}
              onClick={() => void fetchConnectedNodes()}
              className="inline-flex items-center gap-1.5 rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-1.5 text-xs font-medium text-[#CBD5E1] hover:border-[#38BDF8] disabled:opacity-40 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loadingNodes ? 'animate-spin text-[#38BDF8]' : ''}`} />
              <span>{loadingNodes ? 'Refreshing...' : 'Refresh Now'}</span>
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-[#1E2734] text-[#94A3B8]">
                <th className="px-5 py-2.5 font-medium">Callsign / Node</th>
                <th className="px-4 py-2.5 font-medium">IP Address</th>
                <th className="px-4 py-2.5 font-medium">Connected Since</th>
                <th className="px-4 py-2.5 font-medium">Last Activity</th>
                <th className="px-4 py-2.5 font-medium">Keepalive</th>
                <th className="px-5 py-2.5 font-medium text-right">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1A222E]">
              {connectedNodes.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-5 py-6 text-center text-xs text-[#64748B]">
                    {nodesLogFile
                      ? 'No repeaters or nodes are currently linked to P25Reflector.'
                      : 'No P25Reflector log file found yet. Start p25reflector.service to monitor linked nodes.'}
                  </td>
                </tr>
              ) : (
                connectedNodes.map((node) => (
                  <tr key={`${node.callsign}-${node.address}`} className="hover:bg-[#141B25]">
                    <td className="px-5 py-2.5 font-mono font-semibold text-[#38BDF8]">
                      {node.callsign}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-[#CBD5E1] tabular-nums">
                      {node.address}
                      {node.port ? `:${node.port}` : ''}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-[#94A3B8] tabular-nums">
                      {node.connectedSince
                        ? new Date(node.connectedSince).toLocaleTimeString()
                        : '—'}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-[#94A3B8] tabular-nums">
                      {node.lastSeen ? new Date(node.lastSeen).toLocaleTimeString() : '—'}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-[#94A3B8] tabular-nums">
                      {node.timer ?? '—'}
                    </td>
                    <td className="px-5 py-2.5 text-right font-mono">
                      <span
                        className={`inline-flex items-center gap-1.5 ${
                          node.status === 'active' ? 'text-[#F59E0B]' : 'text-[#22C55E]'
                        }`}
                      >
                        <span
                          className={`h-1.5 w-1.5 rounded-full ${
                            node.status === 'active' ? 'bg-[#F59E0B]' : 'bg-[#22C55E]'
                          }`}
                        />
                        {node.status === 'active' ? 'Transmitting' : 'Linked'}
                      </span>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-start">
        {/* Left: Configuration Form */}
        <form onSubmit={handleSave} className="lg:col-span-7 space-y-5">
          {/* Boot & Network */}
          <section className="rounded-md border border-[#222B38] bg-[#11161D] p-5 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1E2734] pb-3.5">
              <div className="flex items-center gap-2">
                <Radio className="h-4 w-4 text-[#38BDF8]" />
                <div>
                  <h3 className="text-sm font-semibold text-[#EEF2F6]">
                    Network &amp; Service Startup
                  </h3>
                  <p className="text-xs text-[#94A3B8]">
                    Listen port for P25Gateway clients and systemd boot configuration
                  </p>
                </div>
              </div>
              <span className="font-mono text-xs text-[#38BDF8] tabular-nums">
                {effectiveLocalHostNum} · 127.0.0.1:{draft.port || 41000}
              </span>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="block text-xs text-[#94A3B8]">
                  Local Host Number (P25 TG / Reflector ID)
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  value={draft.localHostNumber ?? ''}
                  onChange={(e) =>
                    updateDraft({
                      localHostNumber: e.target.value.replace(/[^0-9]/g, '').slice(0, 8),
                    })
                  }
                  placeholder="10100"
                  className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] tabular-nums focus:border-[#38BDF8] focus:outline-none"
                />
                <p className="mt-1 font-mono text-[11px] text-[#38BDF8]">
                  Local P25Reflector {effectiveLocalHostNum} 127.0.0.1 {draft.port || 41000}
                </p>
              </div>

              <div>
                <label className="block text-xs text-[#94A3B8]">Reflector UDP Port (Port)</label>
                <input
                  type="number"
                  min={1}
                  max={65535}
                  value={draft.port}
                  onChange={(e) =>
                    updateDraft({ port: Math.max(1, Math.min(65535, Number(e.target.value) || 41000)) })
                  }
                  className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] tabular-nums focus:border-[#38BDF8] focus:outline-none"
                />
                <p className="mt-1 text-[11px] text-[#64748B]">
                  Standard DVSwitch P25Reflector port is UDP 41000.
                </p>
              </div>
            </div>

            <label className="flex items-start gap-2.5 rounded-md border border-[#1E2734] bg-[#0B0F14] p-3 cursor-pointer">
              <input
                type="checkbox"
                checked={draft.enableAtBoot}
                onChange={(e) => updateDraft({ enableAtBoot: e.target.checked })}
                className="mt-0.5 h-3.5 w-3.5 accent-[#38BDF8]"
              />
              <div>
                <div className="flex items-center gap-1.5 text-xs font-medium text-[#EEF2F6]">
                  <Power className="h-3 w-3 text-[#22C55E]" />
                  <span>Start p25reflector.service at Boot</span>
                </div>
                <div className="text-[11px] text-[#94A3B8]">
                  Enables and starts the service on Debian 13 boot and syncs{' '}
                  <span className="font-mono">/var/lib/mmdvm/private_P25Hosts.txt</span>
                </div>
              </div>
            </label>

            <div className="grid grid-cols-1 gap-3 border-t border-[#1E2734] pt-4 sm:grid-cols-2">
              <label className="flex items-start gap-2.5 rounded-md border border-[#1E2734] bg-[#0B0F14] p-3 cursor-pointer">
                <input
                  type="checkbox"
                  checked={draft.daemon}
                  onChange={(e) => updateDraft({ daemon: e.target.checked })}
                  className="mt-0.5 h-3.5 w-3.5 accent-[#38BDF8]"
                />
                <div>
                  <div className="text-xs font-medium text-[#EEF2F6]">Fork Daemon Mode (Daemon)</div>
                  <div className="text-[11px] text-[#94A3B8]">
                    Keep unchecked (0) when supervised by systemd
                  </div>
                </div>
              </label>

              <label className="flex items-start gap-2.5 rounded-md border border-[#1E2734] bg-[#0B0F14] p-3 cursor-pointer">
                <input
                  type="checkbox"
                  checked={draft.debug}
                  onChange={(e) => updateDraft({ debug: e.target.checked })}
                  className="mt-0.5 h-3.5 w-3.5 accent-[#38BDF8]"
                />
                <div>
                  <div className="text-xs font-medium text-[#EEF2F6]">Network Packet Debug (Debug)</div>
                  <div className="text-[11px] text-[#94A3B8]">
                    Log raw P25 UDP frames for troubleshooting
                  </div>
                </div>
              </label>
            </div>
          </section>

          {/* ID Lookup & Logging */}
          <section className="rounded-md border border-[#222B38] bg-[#11161D] p-5 space-y-5">
            <div className="border-b border-[#1E2734] pb-3">
              <h3 className="text-sm font-semibold text-[#EEF2F6]">
                ID Lookup &amp; Logging
              </h3>
              <p className="text-xs text-[#94A3B8]">
                Configure subscriber ID database refresh and log file rotation under <span className="font-mono">/var/log/mmdvm</span>
              </p>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div className="sm:col-span-2">
                <label className="block text-xs text-[#94A3B8]">ID Lookup File ([Id Lookup] Name)</label>
                <input
                  type="text"
                  value={draft.idLookupName}
                  onChange={(e) => updateDraft({ idLookupName: e.target.value })}
                  placeholder="/var/lib/mmdvm/DMRIds.dat"
                  className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs text-[#94A3B8]">Reload Interval (Hours)</label>
                <input
                  type="number"
                  min={1}
                  max={168}
                  value={draft.idLookupTime}
                  onChange={(e) =>
                    updateDraft({
                      idLookupTime: Math.max(1, Math.min(168, Number(e.target.value) || 24)),
                    })
                  }
                  className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] tabular-nums focus:border-[#38BDF8] focus:outline-none"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="block text-xs text-[#94A3B8]">Display Log Level (DisplayLevel)</label>
                <select
                  value={draft.displayLevel}
                  onChange={(e) => updateDraft({ displayLevel: Number(e.target.value) })}
                  className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                >
                  {LOG_LEVELS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs text-[#94A3B8]">File Log Level (FileLevel)</label>
                <select
                  value={draft.fileLevel}
                  onChange={(e) => updateDraft({ fileLevel: Number(e.target.value) })}
                  className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                >
                  {LOG_LEVELS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs text-[#94A3B8]">Log Directory (FilePath)</label>
                <input
                  type="text"
                  value={draft.filePath}
                  onChange={(e) => updateDraft({ filePath: e.target.value })}
                  placeholder="/var/log/mmdvm"
                  className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs text-[#94A3B8]">Log Filename Prefix (FileRoot)</label>
                <input
                  type="text"
                  value={draft.fileRoot}
                  onChange={(e) => updateDraft({ fileRoot: e.target.value })}
                  placeholder="P25Reflector"
                  className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                />
              </div>
            </div>
          </section>
        </form>

        {/* Right: Live INI Preview */}
        <section className="lg:col-span-5 rounded-md border border-[#222B38] bg-[#11161D]">
          <div className="flex items-center justify-between gap-2 border-b border-[#222B38] px-4 py-3">
            <div className="flex items-center gap-2 font-mono text-xs text-[#CBD5E1]">
              <FileCode2 className="h-3.5 w-3.5 text-[#38BDF8]" />
              <span>/opt/P25Reflector/P25Reflector.ini</span>
            </div>
            <button
              type="button"
              onClick={() => void handleCopyIni()}
              className="inline-flex items-center gap-1.5 rounded border border-[#222B38] bg-[#0B0F14] px-2.5 py-1 text-[11px] font-medium text-[#CBD5E1] hover:border-[#38BDF8] cursor-pointer"
            >
              {copied ? (
                <>
                  <Check className="h-3 w-3 text-[#22C55E]" />
                  <span>Copied</span>
                </>
              ) : (
                <>
                  <Copy className="h-3 w-3" />
                  <span>Copy INI</span>
                </>
              )}
            </button>
          </div>
          <pre className="overflow-auto bg-[#0D1219] p-4 font-mono text-[11.5px] leading-relaxed text-[#CBD5E1]">
            <code>{previewIni}</code>
          </pre>
          <div className="border-t border-[#222B38] px-4 py-3">
            <div className="font-mono text-[11px] text-[#94A3B8]">
              /var/lib/mmdvm/private_P25Hosts.txt
            </div>
            <pre className="mt-1.5 overflow-auto rounded border border-[#1E2734] bg-[#0B0F14] px-3 py-2 font-mono text-[11.5px] text-[#38BDF8]">
              <code>{`# DVSwitch WebGUI Local P25Reflector\n${previewHostLine}`}</code>
            </pre>
          </div>
        </section>
      </div>
    </div>
  );
}
