import { useEffect, useMemo, useState } from 'react';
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
  ShieldAlert,
} from 'lucide-react';
import type {
  DeployConfigResult,
  HostEnvironment,
  YsfReflectorConfig,
} from '../types/dvswitch';
import { generateYsfReflectorIni } from '../lib/generators';

interface YsfReflectorViewProps {
  host: HostEnvironment;
  config: YsfReflectorConfig;
  onSaveConfig: (config: YsfReflectorConfig) => Promise<{ ok: boolean; error?: string }>;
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

export function YsfReflectorView({
  host,
  config,
  onSaveConfig,
  onDeployConfig,
  onImportFromHost,
}: YsfReflectorViewProps) {
  const [draft, setDraft] = useState<YsfReflectorConfig>(config);
  const [saving, setSaving] = useState(false);
  const [deploying, setDeploying] = useState(false);
  const [importing, setImporting] = useState(false);
  const [copied, setCopied] = useState(false);
  const [savedFeedback, setSavedFeedback] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [deployResult, setDeployResult] = useState<DeployConfigResult | null>(null);

  useEffect(() => {
    setDraft(config);
  }, [config]);

  const isDirty = useMemo(
    () => JSON.stringify(draft) !== JSON.stringify(config),
    [draft, config]
  );

  const previewIni = useMemo(() => generateYsfReflectorIni(draft), [draft]);

  const updateDraft = (patch: Partial<YsfReflectorConfig>) => {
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
        setErrorMessage(res.error ?? 'Failed to save YSFReflector configuration.');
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
        setErrorMessage(saveRes.error ?? 'Failed to save YSFReflector configuration.');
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
        setErrorMessage(res.error ?? 'Unable to read /etc/YSFReflector/YSFReflector.ini.');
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
            YSFReflector Configuration (nostar/DVReflectors)
          </h2>
          <p className="mt-0.5 text-xs text-[#94A3B8]">
            Manage <span className="font-mono text-[#CBD5E1]">/etc/YSFReflector/YSFReflector.ini</span>, room Name &amp; Description, UDP port, Block List, and{' '}
            <span className="font-mono text-[#CBD5E1]">ysfreflector.service</span>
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
                ? 'Write INI & Restart YSFReflector'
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
        {/* Left: Configuration Form */}
        <form onSubmit={handleSave} className="lg:col-span-7 space-y-5">
          {/* Room Identity & Network */}
          <section className="rounded-md border border-[#222B38] bg-[#11161D] p-5 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1E2734] pb-3.5">
              <div className="flex items-center gap-2">
                <Radio className="h-4 w-4 text-[#38BDF8]" />
                <div>
                  <h3 className="text-sm font-semibold text-[#EEF2F6]">
                    Reflector Identity &amp; Network
                  </h3>
                  <p className="text-xs text-[#94A3B8]">
                    C4FM room broadcast metadata and listen port for YSFGateway clients
                  </p>
                </div>
              </div>
              <span className="font-mono text-xs text-[#38BDF8] tabular-nums">
                UDP {draft.port || 42000}
              </span>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <div className="flex items-center justify-between">
                  <label className="block text-xs text-[#94A3B8]">Reflector Name ([Info] Name)</label>
                  <span className="font-mono text-[10px] text-[#64748B] tabular-nums">
                    {draft.name.length}/16
                  </span>
                </div>
                <input
                  type="text"
                  maxLength={16}
                  value={draft.name}
                  onChange={(e) => updateDraft({ name: e.target.value.slice(0, 16) })}
                  placeholder="US-DVSWITCH"
                  className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                />
                <p className="mt-1 text-[11px] text-[#64748B]">
                  Maximum 16 characters shown on Yaesu Fusion radios.
                </p>
              </div>

              <div>
                <div className="flex items-center justify-between">
                  <label className="block text-xs text-[#94A3B8]">Description ([Info] Description)</label>
                  <span className="font-mono text-[10px] text-[#64748B] tabular-nums">
                    {draft.description.length}/14
                  </span>
                </div>
                <input
                  type="text"
                  maxLength={14}
                  value={draft.description}
                  onChange={(e) => updateDraft({ description: e.target.value.slice(0, 14) })}
                  placeholder="DVSwitch Room"
                  className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                />
                <p className="mt-1 text-[11px] text-[#64748B]">
                  Maximum 14 characters per YSFReflector protocol limit.
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="block text-xs text-[#94A3B8]">Reflector UDP Port (Port)</label>
                <input
                  type="number"
                  min={1}
                  max={65535}
                  value={draft.port}
                  onChange={(e) =>
                    updateDraft({ port: Math.max(1, Math.min(65535, Number(e.target.value) || 42000)) })
                  }
                  className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] tabular-nums focus:border-[#38BDF8] focus:outline-none"
                />
                <p className="mt-1 text-[11px] text-[#64748B]">
                  Default YSFReflector port is UDP 42000.
                </p>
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
                    <span>Start ysfreflector.service at Boot</span>
                  </div>
                  <div className="text-[11px] text-[#94A3B8]">
                    Enables and starts the service automatically on Debian 13 boot
                  </div>
                </div>
              </label>
            </div>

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
                    Log raw YSF UDP frames for diagnostics
                  </div>
                </div>
              </label>
            </div>
          </section>

          {/* Block List & Logging */}
          <section className="rounded-md border border-[#222B38] bg-[#11161D] p-5 space-y-5">
            <div className="flex items-center gap-2 border-b border-[#1E2734] pb-3">
              <ShieldAlert className="h-4 w-4 text-[#F59E0B]" />
              <div>
                <h3 className="text-sm font-semibold text-[#EEF2F6]">
                  Block List &amp; Logging
                </h3>
                <p className="text-xs text-[#94A3B8]">
                  Callsign block list file and log output settings
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div className="sm:col-span-2">
                <label className="block text-xs text-[#94A3B8]">Block List File ([Block List] File)</label>
                <input
                  type="text"
                  value={draft.blockListFile}
                  onChange={(e) => updateDraft({ blockListFile: e.target.value })}
                  placeholder="/etc/YSFReflector/deny.db"
                  className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs text-[#94A3B8]">Refresh Interval (Minutes)</label>
                <input
                  type="number"
                  min={1}
                  max={1440}
                  value={draft.blockListTime}
                  onChange={(e) =>
                    updateDraft({
                      blockListTime: Math.max(1, Math.min(1440, Number(e.target.value) || 5)),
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
                  placeholder="/var/log/YSFReflector"
                  className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs text-[#94A3B8]">Log Filename Prefix (FileRoot)</label>
                <input
                  type="text"
                  value={draft.fileRoot}
                  onChange={(e) => updateDraft({ fileRoot: e.target.value })}
                  placeholder="YSFReflector"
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
              <span>/etc/YSFReflector/YSFReflector.ini</span>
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
        </section>
      </div>
    </div>
  );
}
