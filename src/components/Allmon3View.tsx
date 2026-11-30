import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FileCode2,
  Globe,
  Plus,
  Power,
  RefreshCw,
  RotateCcw,
  Save,
  Trash2,
} from 'lucide-react';
import type {
  Allmon3Config,
  Allmon3NodeEntry,
  AllStarConfig,
  DeployConfigResult,
  HostEnvironment,
} from '../types/dvswitch';
import {
  buildAllmon3Url,
  generateAllmon3Ini,
  generateAllmon3WebIni,
  getAllStarNodes,
} from '../lib/generators';

interface Allmon3ViewProps {
  host: HostEnvironment;
  allstar: AllStarConfig;
  config: Allmon3Config;
  onSaveConfig: (config: Allmon3Config) => Promise<{ ok: boolean; error?: string }>;
  onDeployConfig: (restartService?: boolean) => Promise<DeployConfigResult | null>;
  onImportFromHost: () => Promise<{ ok: boolean; error?: string }>;
}

export function Allmon3View({
  host,
  allstar,
  config,
  onSaveConfig,
  onDeployConfig,
  onImportFromHost,
}: Allmon3ViewProps) {
  const [draft, setDraft] = useState<Allmon3Config>(config);
  const [saving, setSaving] = useState(false);
  const [deploying, setDeploying] = useState(false);
  const [importing, setImporting] = useState(false);
  const [copiedFile, setCopiedFile] = useState<'allmon3' | 'web' | null>(null);
  const [previewTab, setPreviewTab] = useState<'allmon3' | 'web'>('allmon3');
  const [savedFeedback, setSavedFeedback] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [deployResult, setDeployResult] = useState<DeployConfigResult | null>(null);
  const [visiblePasswords, setVisiblePasswords] = useState<Record<string, boolean>>({});

  useEffect(() => {
    setDraft(config);
  }, [config]);

  const isDirty = useMemo(
    () => JSON.stringify(draft) !== JSON.stringify(config),
    [draft, config]
  );

  const previewAllmonIni = useMemo(() => generateAllmon3Ini(draft), [draft]);
  const previewWebIni = useMemo(() => generateAllmon3WebIni(draft), [draft]);

  const resolvedUrl = useMemo(
    () =>
      buildAllmon3Url(
        draft,
        host.localIp,
        typeof window !== 'undefined' ? window.location.hostname : '127.0.0.1'
      ),
    [draft, host.localIp]
  );

  const updateDraft = (patch: Partial<Allmon3Config>) => {
    setSavedFeedback(false);
    setErrorMessage(null);
    setDraft((prev) => ({ ...prev, ...patch }));
  };

  const updateNode = (id: string, patch: Partial<Allmon3NodeEntry>) => {
    setSavedFeedback(false);
    setErrorMessage(null);
    setDraft((prev) => ({
      ...prev,
      nodes: prev.nodes.map((node) => (node.id === id ? { ...node, ...patch } : node)),
    }));
  };

  const aslManagerSecret = (allstar.managerAdminSecret ?? '').trim() || 'llcgi';

  const handleAddNode = () => {
    const nextIdx = draft.nodes.length + 1;
    const newNode: Allmon3NodeEntry = {
      id: `allmon-node-${Date.now()}`,
      nodeNumber: String(1999 + nextIdx - 1),
      host: '127.0.0.1',
      port: 5038,
      user: 'admin',
      pass: aslManagerSecret,
      pollInterval: 1,
      retryInterval: 15,
      multinodes: '',
      voters: '',
      overrideLabel: '',
    };
    updateDraft({ nodes: [...draft.nodes, newNode] });
  };

  const handleRemoveNode = (id: string) => {
    updateDraft({ nodes: draft.nodes.filter((n) => n.id !== id) });
  };

  const handleSyncFromAsl = () => {
    const aslNodes = getAllStarNodes(allstar);
    if (aslNodes.length === 0) return;
    const existingByNum = new Map(draft.nodes.map((n) => [n.nodeNumber.trim(), n]));
    const synced: Allmon3NodeEntry[] = aslNodes.map((asl, idx) => {
      const num = asl.nodeNumber.trim() || String(1999 + idx);
      const existing = existingByNum.get(num);
      const hostVal = existing?.host ?? '127.0.0.1';
      const userVal = existing?.user ?? 'admin';
      const isLocalAdmin =
        userVal.trim().toLowerCase() === 'admin' &&
        (hostVal.trim() === '127.0.0.1' || hostVal.trim().toLowerCase() === 'localhost');
      return {
        id: existing?.id ?? `allmon-asl-${num}-${idx}`,
        nodeNumber: num,
        host: hostVal,
        port: existing?.port ?? 5038,
        user: userVal,
        pass: isLocalAdmin ? aslManagerSecret : existing?.pass ?? aslManagerSecret,
        pollInterval: existing?.pollInterval ?? 1,
        retryInterval: existing?.retryInterval ?? 15,
        multinodes: existing?.multinodes ?? '',
        voters: existing?.voters ?? '',
        overrideLabel: existing?.overrideLabel || asl.label || `ASL3 Node ${num}`,
      };
    });
    updateDraft({ nodes: synced });
  };

  const handleSave = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setErrorMessage(null);
    setSaving(true);
    try {
      const res = await onSaveConfig(draft);
      if (!res.ok) {
        setErrorMessage(res.error ?? 'Failed to save Allmon3 configuration.');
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
        setErrorMessage(saveRes.error ?? 'Failed to save Allmon3 configuration.');
        return;
      }
      const res = await onDeployConfig(true);
      if (res) setDeployResult(res);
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
        setErrorMessage(res.error ?? 'Unable to read /etc/allmon3/allmon3.ini.');
      }
    } finally {
      setImporting(false);
    }
  };

  const handleCopy = async (kind: 'allmon3' | 'web') => {
    await navigator.clipboard.writeText(kind === 'allmon3' ? previewAllmonIni : previewWebIni);
    setCopiedFile(kind);
    window.setTimeout(() => setCopiedFile(null), 1800);
  };

  return (
    <div className="space-y-6">
      {/* Header / Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-md border border-[#222B38] bg-[#11161D] px-5 py-4">
        <div>
          <h2 className="text-sm font-semibold text-[#EEF2F6]">
            Allmon3 Configuration (AllStarLink 3 Web Dashboard)
          </h2>
          <p className="mt-0.5 text-xs text-[#94A3B8]">
            Manage <span className="font-mono text-[#CBD5E1]">/etc/allmon3/allmon3.ini</span>,{' '}
            <span className="font-mono text-[#CBD5E1]">/etc/allmon3/web.ini</span>, local dashboard URL, and{' '}
            <span className="font-mono text-[#CBD5E1]">allmon3.service</span>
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
          <a
            href={resolvedUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 rounded-md border border-[#38BDF8]/50 bg-[#0C2438]/60 px-3 py-2 text-xs font-medium text-[#7DD3FC] hover:border-[#38BDF8] hover:text-[#EEF2F6] whitespace-nowrap shrink-0"
          >
            <ExternalLink className="h-3.5 w-3.5" />
            <span>Open Allmon3</span>
          </a>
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
                ? 'Write INI & Restart Allmon3'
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

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-start">
        {/* Left: Configuration Forms */}
        <form onSubmit={handleSave} className="lg:col-span-7 space-y-5">
          {/* Dashboard Link & Service Startup */}
          <section className="rounded-md border border-[#222B38] bg-[#11161D] p-5 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1E2734] pb-3.5">
              <div className="flex items-center gap-2">
                <Globe className="h-4 w-4 text-[#38BDF8]" />
                <div>
                  <h3 className="text-sm font-semibold text-[#EEF2F6]">
                    Web Link &amp; Service Startup
                  </h3>
                  <p className="text-xs text-[#94A3B8]">
                    Controls the sidebar Allmon3 button URL and <span className="font-mono">allmon3.service</span> boot state
                  </p>
                </div>
              </div>
              <span className="font-mono text-xs text-[#38BDF8] tabular-nums">
                Local IP: {host.localIp || '127.0.0.1'}
              </span>
            </div>

            <div className="rounded-md border border-[#1E2734] bg-[#0D1219] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="text-[#94A3B8]">Sidebar Allmon3 Link Target:</span>
              <a
                href={resolvedUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 font-mono text-[#38BDF8] hover:underline break-all"
              >
                <span>{resolvedUrl}</span>
                <ExternalLink className="h-3 w-3 shrink-0" />
              </a>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-12">
              <div className="sm:col-span-3">
                <label className="block text-xs text-[#94A3B8]">Protocol</label>
                <select
                  value={draft.webProtocol}
                  onChange={(e) =>
                    updateDraft({ webProtocol: e.target.value === 'https' ? 'https' : 'http' })
                  }
                  className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                >
                  <option value="http">http</option>
                  <option value="https">https</option>
                </select>
              </div>

              <div className="sm:col-span-4">
                <label className="block text-xs text-[#94A3B8]">Host IP / FQDN Override</label>
                <input
                  type="text"
                  value={draft.webHost}
                  onChange={(e) =>
                    updateDraft({ webHost: e.target.value.replace(/[^a-zA-Z0-9.-]/g, '') })
                  }
                  placeholder={host.localIp || 'Auto (Local IP)'}
                  className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] placeholder-[#64748B] focus:border-[#38BDF8] focus:outline-none"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="block text-xs text-[#94A3B8]">Port</label>
                <input
                  type="number"
                  min={1}
                  max={65535}
                  value={draft.webPort}
                  onChange={(e) =>
                    updateDraft({
                      webPort: Math.max(1, Math.min(65535, Number(e.target.value) || 80)),
                    })
                  }
                  className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] tabular-nums focus:border-[#38BDF8] focus:outline-none"
                />
              </div>

              <div className="sm:col-span-3">
                <label className="block text-xs text-[#94A3B8]">URL Path</label>
                <input
                  type="text"
                  value={draft.webPath}
                  onChange={(e) => updateDraft({ webPath: e.target.value })}
                  placeholder="/allmon3/"
                  className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 border-t border-[#1E2734] pt-4">
              <div>
                <label className="block text-xs text-[#94A3B8]">
                  Header Title (<span className="font-mono">CONFIG_HEADER_TITLE</span>)
                </label>
                <input
                  type="text"
                  value={draft.headerTitle}
                  onChange={(e) => updateDraft({ headerTitle: e.target.value })}
                  placeholder="AllStarLink 3 — Allmon3 Dashboard"
                  className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs text-[#94A3B8]">
                  Footer Text (<span className="font-mono">CONFIG_FOOTER</span>)
                </label>
                <input
                  type="text"
                  value={draft.footerText}
                  onChange={(e) => updateDraft({ footerText: e.target.value })}
                  placeholder="Managed by DVSwitch Console"
                  className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                />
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
                  <span>Start allmon3.service at Boot</span>
                </div>
                <div className="text-[11px] text-[#94A3B8]">
                  Enables and starts the Allmon3 backend daemon on Debian 13 boot
                </div>
              </div>
            </label>
          </section>

          {/* Monitored AMI Nodes */}
          <section className="rounded-md border border-[#222B38] bg-[#11161D] p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1E2734] pb-3.5">
              <div>
                <h3 className="text-sm font-semibold text-[#EEF2F6]">
                  Monitored ASL3 Nodes ({draft.nodes.length})
                </h3>
                <p className="text-xs text-[#94A3B8]">
                  AMI connections written as <span className="font-mono">[NodeNumber]</span> sections in{' '}
                  <span className="font-mono">/etc/allmon3/allmon3.ini</span>
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleSyncFromAsl}
                  className="inline-flex items-center gap-1.5 rounded-md border border-[#222B38] bg-[#0B0F14] px-2.5 py-1.5 text-xs font-medium text-[#CBD5E1] hover:border-[#38BDF8] cursor-pointer"
                >
                  <RefreshCw className="h-3 w-3 text-[#38BDF8]" />
                  <span>Sync from ASL3 Nodes</span>
                </button>
                <button
                  type="button"
                  onClick={handleAddNode}
                  className="inline-flex items-center gap-1.5 rounded-md border border-[#222B38] bg-[#181F29] px-2.5 py-1.5 text-xs font-medium text-[#EEF2F6] hover:border-[#38BDF8] cursor-pointer"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>Add Node</span>
                </button>
              </div>
            </div>

            {draft.nodes.length === 0 ? (
              <div className="rounded-md border border-[#1E2734] bg-[#0B0F14] px-4 py-6 text-center text-xs text-[#64748B]">
                No Allmon3 nodes configured. Click <strong>Sync from ASL3 Nodes</strong> or{' '}
                <strong>Add Node</strong> to add an Asterisk Manager connection.
              </div>
            ) : (
              <div className="space-y-4">
                {draft.nodes.map((node, index) => {
                  const showPass = Boolean(visiblePasswords[node.id]);
                  return (
                    <div
                      key={node.id}
                      className="rounded-md border border-[#1E2734] bg-[#0D1219] p-4 space-y-3"
                    >
                      <div className="flex items-center justify-between gap-2 border-b border-[#1A222E] pb-2">
                        <span className="font-mono text-xs font-semibold text-[#38BDF8]">
                          [{node.nodeNumber || `Node ${index + 1}`}]
                        </span>
                        <button
                          type="button"
                          onClick={() => handleRemoveNode(node.id)}
                          title="Remove node from Allmon3"
                          className="inline-flex items-center gap-1 rounded border border-[#222B38] bg-[#0B0F14] px-2 py-1 text-[11px] text-[#94A3B8] hover:border-[#EF4444] hover:text-[#FCA5A5] cursor-pointer"
                        >
                          <Trash2 className="h-3 w-3" />
                          <span>Remove</span>
                        </button>
                      </div>

                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                        <div>
                          <label className="block text-[11px] text-[#94A3B8]">Node Number</label>
                          <input
                            type="text"
                            value={node.nodeNumber}
                            onChange={(e) =>
                              updateNode(node.id, {
                                nodeNumber: e.target.value.replace(/[^0-9]/g, '').slice(0, 8),
                              })
                            }
                            placeholder="1999"
                            className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-2.5 py-1.5 font-mono text-xs text-[#EEF2F6] tabular-nums focus:border-[#38BDF8] focus:outline-none"
                          />
                        </div>

                        <div>
                          <label className="block text-[11px] text-[#94A3B8]">AMI Host (host)</label>
                          <input
                            type="text"
                            value={node.host}
                            onChange={(e) =>
                              updateNode(node.id, {
                                host: e.target.value.replace(/[^a-zA-Z0-9.-]/g, ''),
                              })
                            }
                            placeholder="127.0.0.1"
                            className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-2.5 py-1.5 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                          />
                        </div>

                        <div>
                          <label className="block text-[11px] text-[#94A3B8]">AMI Port (port)</label>
                          <input
                            type="number"
                            min={1}
                            max={65535}
                            value={node.port}
                            onChange={(e) =>
                              updateNode(node.id, {
                                port: Math.max(1, Math.min(65535, Number(e.target.value) || 5038)),
                              })
                            }
                            className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-2.5 py-1.5 font-mono text-xs text-[#EEF2F6] tabular-nums focus:border-[#38BDF8] focus:outline-none"
                          />
                        </div>

                        <div>
                          <label className="block text-[11px] text-[#94A3B8]">AMI User (user)</label>
                          <input
                            type="text"
                            value={node.user}
                            onChange={(e) => updateNode(node.id, { user: e.target.value })}
                            placeholder="admin"
                            className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-2.5 py-1.5 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                          />
                        </div>

                        <div>
                          <div className="flex items-center justify-between gap-2">
                            <label className="block text-[11px] text-[#94A3B8]">AMI Password (pass)</label>
                            {node.pass === aslManagerSecret ? (
                              <span className="font-mono text-[10px] text-[#22C55E]">
                                Matches manager.conf
                              </span>
                            ) : (
                              <button
                                type="button"
                                onClick={() => updateNode(node.id, { pass: aslManagerSecret })}
                                className="font-mono text-[10px] text-[#38BDF8] hover:underline cursor-pointer"
                              >
                                Use ASL Secret
                              </button>
                            )}
                          </div>
                          <div className="mt-1 flex items-center gap-1">
                            <input
                              type={showPass ? 'text' : 'password'}
                              value={node.pass}
                              onChange={(e) => updateNode(node.id, { pass: e.target.value })}
                              placeholder={aslManagerSecret}
                              className="w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-2.5 py-1.5 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                            />
                            <button
                              type="button"
                              onClick={() =>
                                setVisiblePasswords((prev) => ({
                                  ...prev,
                                  [node.id]: !prev[node.id],
                                }))
                              }
                              aria-label={showPass ? 'Hide AMI password' : 'Show AMI password'}
                              className="rounded-md border border-[#222B38] bg-[#0B0F14] p-1.5 text-[#94A3B8] hover:text-[#EEF2F6] cursor-pointer"
                            >
                              {showPass ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                            </button>
                          </div>
                        </div>

                        <div>
                          <label className="block text-[11px] text-[#94A3B8]">
                            Node Label (<span className="font-mono">node-overrides</span>)
                          </label>
                          <input
                            type="text"
                            value={node.overrideLabel}
                            onChange={(e) => updateNode(node.id, { overrideLabel: e.target.value })}
                            placeholder="Local ASL3 Hub"
                            className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-2.5 py-1.5 text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                          />
                        </div>

                        <div>
                          <label className="block text-[11px] text-[#94A3B8]">Poll Interval (sec)</label>
                          <input
                            type="number"
                            step="0.25"
                            min={0.25}
                            max={60}
                            value={node.pollInterval}
                            onChange={(e) =>
                              updateNode(node.id, {
                                pollInterval: Math.max(0.25, Math.min(60, Number(e.target.value) || 1)),
                              })
                            }
                            className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-2.5 py-1.5 font-mono text-xs text-[#EEF2F6] tabular-nums focus:border-[#38BDF8] focus:outline-none"
                          />
                        </div>

                        <div>
                          <label className="block text-[11px] text-[#94A3B8]">Retry Interval (sec)</label>
                          <input
                            type="number"
                            min={1}
                            max={300}
                            value={node.retryInterval}
                            onChange={(e) =>
                              updateNode(node.id, {
                                retryInterval: Math.max(1, Math.min(300, Number(e.target.value) || 15)),
                              })
                            }
                            className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-2.5 py-1.5 font-mono text-xs text-[#EEF2F6] tabular-nums focus:border-[#38BDF8] focus:outline-none"
                          />
                        </div>

                        <div>
                          <label className="block text-[11px] text-[#94A3B8]">
                            Multi-Nodes (optional)
                          </label>
                          <input
                            type="text"
                            value={node.multinodes}
                            onChange={(e) =>
                              updateNode(node.id, {
                                multinodes: e.target.value.replace(/[^0-9,\s]/g, ''),
                              })
                            }
                            placeholder="e.g. 50001, 50002"
                            className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-2.5 py-1.5 font-mono text-xs text-[#EEF2F6] placeholder-[#64748B] focus:border-[#38BDF8] focus:outline-none"
                          />
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </form>

        {/* Right: Live INI Preview */}
        <section className="lg:col-span-5 rounded-md border border-[#222B38] bg-[#11161D]">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#222B38] px-4 py-3">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setPreviewTab('allmon3')}
                className={`inline-flex items-center gap-1.5 rounded px-2.5 py-1 font-mono text-xs cursor-pointer ${
                  previewTab === 'allmon3'
                    ? 'bg-[#17202D] text-[#38BDF8]'
                    : 'text-[#94A3B8] hover:text-[#EEF2F6]'
                }`}
              >
                <FileCode2 className="h-3.5 w-3.5" />
                <span>allmon3.ini</span>
              </button>
              <button
                type="button"
                onClick={() => setPreviewTab('web')}
                className={`inline-flex items-center gap-1.5 rounded px-2.5 py-1 font-mono text-xs cursor-pointer ${
                  previewTab === 'web'
                    ? 'bg-[#17202D] text-[#38BDF8]'
                    : 'text-[#94A3B8] hover:text-[#EEF2F6]'
                }`}
              >
                <FileCode2 className="h-3.5 w-3.5" />
                <span>web.ini</span>
              </button>
            </div>
            <button
              type="button"
              onClick={() => void handleCopy(previewTab)}
              className="inline-flex items-center gap-1.5 rounded border border-[#222B38] bg-[#0B0F14] px-2.5 py-1 text-[11px] font-medium text-[#CBD5E1] hover:border-[#38BDF8] cursor-pointer"
            >
              {copiedFile === previewTab ? (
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
            <code>{previewTab === 'allmon3' ? previewAllmonIni : previewWebIni}</code>
          </pre>
        </section>
      </div>
    </div>
  );
}
