import { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  Eye,
  EyeOff,
  PhoneCall,
  Radio,
  RefreshCw,
  RotateCcw,
  Save,
  Shield,
} from 'lucide-react';
import type {
  AllStarConfig,
  AslDuplexMode,
  AslRxChannelType,
  BridgeConfig,
  DeployConfigResult,
  EchoLinkAnnounceMode,
  StationIdentity,
} from '../types/dvswitch';
import {
  generateAslHttpRegistrationsConf,
  generateAslNodeRptConf,
  generateEchoLinkConf,
  generateEchoLinkModulesSnippet,
} from '../lib/generators';

interface AslConfigViewProps {
  station: StationIdentity;
  bridges: BridgeConfig[];
  allstar: AllStarConfig;
  onSaveAllStar: (config: AllStarConfig) => Promise<void>;
  onDeployAllStar: (restartAsterisk?: boolean) => Promise<DeployConfigResult | null>;
}

type AslPreviewTab =
  | 'echolink.conf'
  | 'dvswitch-asl-node.conf'
  | 'rpt_http_registrations.conf'
  | 'modules-echolink.conf';

const DUPLEX_OPTIONS: { value: AslDuplexMode; label: string }[] = [
  { value: 0, label: '0 — Half duplex, no telemetry / no hang time (DVSwitch / Hub)' },
  { value: 1, label: '1 — Half duplex with telemetry & hang time (Simplex radio)' },
  { value: 2, label: '2 — Full duplex with telemetry & repeater tones' },
  { value: 3, label: '3 — Full duplex, no repeated audio' },
  { value: 4, label: '4 — Full duplex, repeated audio only when keyed' },
];

const RX_CHANNEL_OPTIONS: { value: AslRxChannelType; label: string }[] = [
  { value: 'usrp', label: 'USRP (DVSwitch Analog_Bridge Loopback)' },
  { value: 'dahdi-pseudo', label: 'DAHDI/pseudo (Hub / Audio-less Node)' },
  { value: 'simpleusb', label: 'SimpleUSB (USB Radio Interface)' },
  { value: 'usbradio', label: 'USBRadio (DSP Squelch / CTCSS)' },
];

const EANN_OPTIONS: { value: EchoLinkAnnounceMode; label: string }[] = [
  { value: 1, label: '1 — Node Number Only' },
  { value: 2, label: '2 — Phonetic Callsign Only' },
  { value: 3, label: '3 — Phonetic Callsign + Node Number' },
];

export function AslConfigView({
  station,
  bridges,
  allstar,
  onSaveAllStar,
  onDeployAllStar,
}: AslConfigViewProps) {
  const [draft, setDraft] = useState<AllStarConfig>(allstar);
  const [activeTab, setActiveTab] = useState<AslPreviewTab>('echolink.conf');
  const [showAslPwd, setShowAslPwd] = useState(false);
  const [showEchoPwd, setShowEchoPwd] = useState(false);
  const [saving, setSaving] = useState(false);
  const [deploying, setDeploying] = useState(false);
  const [savedFeedback, setSavedFeedback] = useState(false);
  const [copiedFile, setCopiedFile] = useState<string | null>(null);
  const [deployResult, setDeployResult] = useState<DeployConfigResult | null>(null);

  useEffect(() => {
    setDraft(allstar);
  }, [allstar]);

  const isDirty = useMemo(
    () => JSON.stringify(draft) !== JSON.stringify(allstar),
    [draft, allstar]
  );

  const previewContent = useMemo(() => {
    switch (activeTab) {
      case 'echolink.conf':
        return generateEchoLinkConf(station, draft);
      case 'dvswitch-asl-node.conf':
        return generateAslNodeRptConf(station, draft, bridges);
      case 'rpt_http_registrations.conf':
        return generateAslHttpRegistrationsConf(draft);
      case 'modules-echolink.conf':
        return generateEchoLinkModulesSnippet(draft);
    }
  }, [activeTab, station, draft, bridges]);

  const updateEchoLink = (patch: Partial<AllStarConfig['echolink']>) => {
    setSavedFeedback(false);
    setDraft((prev) => ({
      ...prev,
      echolink: {
        ...prev.echolink,
        ...patch,
      },
    }));
  };

  const handleSave = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setSaving(true);
    try {
      await onSaveAllStar(draft);
      setSavedFeedback(true);
      window.setTimeout(() => setSavedFeedback(false), 2400);
    } finally {
      setSaving(false);
    }
  };

  const handleDeploy = async () => {
    setDeploying(true);
    try {
      if (isDirty) {
        await onSaveAllStar(draft);
      }
      const result = await onDeployAllStar(true);
      if (result) {
        setDeployResult(result);
      }
    } finally {
      setDeploying(false);
    }
  };

  const handleCopy = async () => {
    await navigator.clipboard.writeText(previewContent);
    setCopiedFile(activeTab);
    window.setTimeout(() => setCopiedFile(null), 1800);
  };

  return (
    <div className="space-y-6">
      {/* Top Action & Status Bar */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-md border border-[#222B38] bg-[#11161D] px-5 py-4">
        <div>
          <h2 className="text-sm font-semibold text-[#EEF2F6]">
            AllStarLink 3 (ASL3) &amp; EchoLink Configuration
          </h2>
          <p className="mt-0.5 text-xs text-[#94A3B8]">
            Manage local ASL3 node parameters, HTTP registration, IAX2 port, and EchoLink (
            <span className="font-mono text-[#CBD5E1]">chan_echolink.so</span>) integration in{' '}
            <span className="font-mono text-[#CBD5E1]">/etc/asterisk/</span>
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
          <button
            type="button"
            disabled={!isDirty || saving || deploying}
            onClick={() => {
              setDraft(allstar);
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
            <span>{deploying ? 'Deploying...' : 'Write Configs & Restart Asterisk'}</span>
          </button>
        </div>
      </div>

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
              ? `Wrote ${deployResult.writtenFiles.length} Asterisk config file(s) to ${deployResult.targetDir} and restarted ${deployResult.restartedServices.join(', ') || 'none'}.`
              : `Staged ${deployResult.writtenFiles.length} Asterisk config file(s) in ${deployResult.targetDir} (workbench preview).`}
          </div>
          {deployResult.writtenFiles.length > 0 && (
            <div className="mt-1 font-mono text-[11px] opacity-90">
              {deployResult.writtenFiles.join(' · ')}
            </div>
          )}
          {deployResult.warnings.length > 0 && (
            <div className="mt-1 font-mono text-[11px] text-[#FCA5A5]">
              {deployResult.warnings.join(' | ')}
            </div>
          )}
        </div>
      )}

      {/* Main Split: ASL3 + EchoLink Form (Left 7) & Live Asterisk Config Preview (Right 5) */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-start">
        <form onSubmit={handleSave} className="lg:col-span-7 space-y-6">
          {/* Card 1: AllStarLink 3 Core Node Configuration */}
          <section className="rounded-md border border-[#222B38] bg-[#11161D] p-5 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1E2734] pb-3.5">
              <div className="flex items-center gap-2">
                <Radio className="h-4 w-4 text-[#38BDF8]" />
                <div>
                  <h3 className="text-sm font-semibold text-[#EEF2F6]">
                    AllStarLink 3 Node Configuration
                  </h3>
                  <p className="text-xs text-[#94A3B8]">
                    Primary node stanza, HTTP registration (<span className="font-mono">rpt_http_registrations.conf</span>), and IAX2 listener
                  </p>
                </div>
              </div>
              <span className="font-mono text-xs text-[#38BDF8] tabular-nums">
                Node {draft.nodeNumber || '1999'} · UDP {draft.iaxPort}
              </span>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div>
                <label className="block text-xs text-[#94A3B8]">AllStarLink Node #</label>
                <input
                  type="text"
                  value={draft.nodeNumber}
                  onChange={(e) => {
                    const num = e.target.value.replace(/\D/g, '').slice(0, 7);
                    setSavedFeedback(false);
                    setDraft((prev) => ({
                      ...prev,
                      nodeNumber: num,
                      echolink:
                        !prev.echolink.astNode || prev.echolink.astNode === prev.nodeNumber
                          ? { ...prev.echolink, astNode: num }
                          : prev.echolink,
                    }));
                  }}
                  placeholder="e.g. 50001 or 1999"
                  className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] tabular-nums focus:border-[#38BDF8] focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs text-[#94A3B8]">IAX2 UDP Bind Port</label>
                <input
                  type="number"
                  min={1024}
                  max={65535}
                  value={draft.iaxPort}
                  onChange={(e) => {
                    setSavedFeedback(false);
                    setDraft({ ...draft, iaxPort: Number(e.target.value) });
                  }}
                  className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] tabular-nums focus:border-[#38BDF8] focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs text-[#94A3B8]">CW / Voice ID String</label>
                <input
                  type="text"
                  value={draft.idRecording}
                  onChange={(e) => {
                    setSavedFeedback(false);
                    setDraft({ ...draft, idRecording: e.target.value });
                  }}
                  placeholder={`|i${station.callsign}/R`}
                  className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="block text-xs text-[#94A3B8]">RX Channel Driver</label>
                <select
                  value={draft.rxChannel}
                  onChange={(e) => {
                    setSavedFeedback(false);
                    setDraft({ ...draft, rxChannel: e.target.value as AslRxChannelType });
                  }}
                  className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                >
                  {RX_CHANNEL_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs text-[#94A3B8]">Duplex Mode</label>
                <select
                  value={draft.duplex}
                  onChange={(e) => {
                    setSavedFeedback(false);
                    setDraft({ ...draft, duplex: Number(e.target.value) as AslDuplexMode });
                  }}
                  className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                >
                  {DUPLEX_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* HTTP Registration Block */}
            <div className="rounded-md border border-[#1E2734] bg-[#0B0F14]/70 p-4 space-y-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="inline-flex items-center gap-2.5 text-xs font-medium text-[#EEF2F6] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={draft.enableHttpRegistration}
                    onChange={(e) => {
                      setSavedFeedback(false);
                      setDraft({ ...draft, enableHttpRegistration: e.target.checked });
                    }}
                    className="h-4 w-4 accent-[#0284C7]"
                  />
                  <span>Enable ASL3 HTTP Node Registration</span>
                </label>
                <span className="font-mono text-[11px] text-[#94A3B8]">
                  /etc/asterisk/rpt_http_registrations.conf
                </span>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs text-[#94A3B8]">ASL Node Password</label>
                  <div className="relative mt-1.5">
                    <input
                      type={showAslPwd ? 'text' : 'password'}
                      value={draft.nodePassword}
                      disabled={!draft.enableHttpRegistration}
                      onChange={(e) => {
                        setSavedFeedback(false);
                        setDraft({ ...draft, nodePassword: e.target.value });
                      }}
                      placeholder="AllStarLink portal node password"
                      className="w-full rounded-md border border-[#222B38] bg-[#0B0F14] py-2 pl-3 pr-9 font-mono text-xs text-[#EEF2F6] disabled:opacity-40 focus:border-[#38BDF8] focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setShowAslPwd((prev) => !prev)}
                      aria-label={showAslPwd ? 'Hide ASL node password' : 'Show ASL node password'}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#94A3B8] hover:text-[#EEF2F6] cursor-pointer"
                    >
                      {showAslPwd ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                    </button>
                  </div>
                </div>
                <div>
                  <label className="block text-xs text-[#94A3B8]">Registration Server</label>
                  <input
                    type="text"
                    value={draft.registrationServer}
                    disabled={!draft.enableHttpRegistration}
                    onChange={(e) => {
                      setSavedFeedback(false);
                      setDraft({ ...draft, registrationServer: e.target.value });
                    }}
                    className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] disabled:opacity-40 focus:border-[#38BDF8] focus:outline-none"
                  />
                </div>
              </div>
            </div>

            {/* Timers & Statpost */}
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
              <div>
                <label className="block text-xs text-[#94A3B8]">ID Interval (sec)</label>
                <input
                  type="number"
                  min={60}
                  max={3600}
                  value={draft.idTimeSec}
                  onChange={(e) => {
                    setSavedFeedback(false);
                    setDraft({ ...draft, idTimeSec: Number(e.target.value) });
                  }}
                  className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] tabular-nums focus:border-[#38BDF8] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs text-[#94A3B8]">Polite ID (ms)</label>
                <input
                  type="number"
                  min={0}
                  max={120000}
                  step={1000}
                  value={draft.politeIdMs}
                  onChange={(e) => {
                    setSavedFeedback(false);
                    setDraft({ ...draft, politeIdMs: Number(e.target.value) });
                  }}
                  className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] tabular-nums focus:border-[#38BDF8] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs text-[#94A3B8]">Hang Time (ms)</label>
                <input
                  type="number"
                  min={0}
                  max={10000}
                  step={50}
                  value={draft.hangTimeMs}
                  onChange={(e) => {
                    setSavedFeedback(false);
                    setDraft({ ...draft, hangTimeMs: Number(e.target.value) });
                  }}
                  className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] tabular-nums focus:border-[#38BDF8] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs text-[#94A3B8]">TX Timeout (sec)</label>
                <input
                  type="number"
                  min={30}
                  max={1800}
                  value={draft.txTimeoutSec}
                  onChange={(e) => {
                    setSavedFeedback(false);
                    setDraft({ ...draft, txTimeoutSec: Number(e.target.value) });
                  }}
                  className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] tabular-nums focus:border-[#38BDF8] focus:outline-none"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#1E2734] pt-3.5">
              <label className="inline-flex items-center gap-2.5 text-xs text-[#CBD5E1] cursor-pointer">
                <input
                  type="checkbox"
                  checked={draft.statpostEnabled}
                  onChange={(e) => {
                    setSavedFeedback(false);
                    setDraft({ ...draft, statpostEnabled: e.target.checked });
                  }}
                  className="h-3.5 w-3.5 accent-[#0284C7]"
                />
                <span>Report node status to AllStarLink Stats (statpost)</span>
              </label>
              <input
                type="text"
                value={draft.statpostUrl}
                disabled={!draft.statpostEnabled}
                onChange={(e) => {
                  setSavedFeedback(false);
                  setDraft({ ...draft, statpostUrl: e.target.value });
                }}
                className="w-full sm:w-72 rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-1.5 font-mono text-[11px] text-[#CBD5E1] disabled:opacity-40 focus:border-[#38BDF8] focus:outline-none"
              />
            </div>
          </section>

          {/* Card 2: EchoLink Integration (chan_echolink.so) */}
          <section className="rounded-md border border-[#222B38] bg-[#11161D] p-5 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#1E2734] pb-3.5">
              <div className="flex items-center gap-2">
                <PhoneCall className="h-4 w-4 text-[#22C55E]" />
                <div>
                  <h3 className="text-sm font-semibold text-[#EEF2F6]">
                    EchoLink Integration (<span className="font-mono">chan_echolink.so</span>)
                  </h3>
                  <p className="text-xs text-[#94A3B8]">
                    Links an EchoLink <span className="font-mono">-L</span> or{' '}
                    <span className="font-mono">-R</span> sysop station directly into your local AllStarLink 3 node
                  </p>
                </div>
              </div>

              <label className="inline-flex items-center gap-2.5 rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 text-xs font-medium text-[#EEF2F6] cursor-pointer">
                <input
                  type="checkbox"
                  checked={draft.echolink.enabled}
                  onChange={(e) => updateEchoLink({ enabled: e.target.checked })}
                  className="h-4 w-4 accent-[#22C55E]"
                />
                <span>{draft.echolink.enabled ? 'EchoLink Enabled' : 'Enable EchoLink'}</span>
              </label>
            </div>

            <div className={draft.echolink.enabled ? 'space-y-4' : 'space-y-4 opacity-55'}>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <div>
                  <label className="block text-xs text-[#94A3B8]">
                    EchoLink Callsign (-L or -R)
                  </label>
                  <input
                    type="text"
                    value={draft.echolink.callsign}
                    onChange={(e) =>
                      updateEchoLink({
                        callsign: e.target.value.toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 12),
                      })
                    }
                    placeholder={`${station.callsign}-L`}
                    className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-xs text-[#94A3B8]">EchoLink Password</label>
                  <div className="relative mt-1.5">
                    <input
                      type={showEchoPwd ? 'text' : 'password'}
                      value={draft.echolink.password}
                      onChange={(e) => updateEchoLink({ password: e.target.value })}
                      placeholder="EchoLink sysop password"
                      className="w-full rounded-md border border-[#222B38] bg-[#0B0F14] py-2 pl-3 pr-9 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setShowEchoPwd((prev) => !prev)}
                      aria-label={showEchoPwd ? 'Hide EchoLink password' : 'Show EchoLink password'}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#94A3B8] hover:text-[#EEF2F6] cursor-pointer"
                    >
                      {showEchoPwd ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                    </button>
                  </div>
                </div>

                <div>
                  <label className="block text-xs text-[#94A3B8]">EchoLink Node Number</label>
                  <input
                    type="text"
                    value={draft.echolink.nodeNumber}
                    onChange={(e) =>
                      updateEchoLink({
                        nodeNumber: e.target.value.replace(/\D/g, '').slice(0, 7),
                      })
                    }
                    placeholder="e.g. 123456"
                    className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] tabular-nums focus:border-[#38BDF8] focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-4">
                <div>
                  <label className="block text-xs text-[#94A3B8]">Target ASL Node (astnode)</label>
                  <input
                    type="text"
                    value={draft.echolink.astNode}
                    onChange={(e) =>
                      updateEchoLink({
                        astNode: e.target.value.replace(/\D/g, '').slice(0, 7),
                      })
                    }
                    placeholder={draft.nodeNumber || '1999'}
                    className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] tabular-nums focus:border-[#38BDF8] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[#94A3B8]">Sysop Name</label>
                  <input
                    type="text"
                    value={draft.echolink.sysopName}
                    onChange={(e) => updateEchoLink({ sysopName: e.target.value })}
                    placeholder="Operator Name"
                    className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[#94A3B8]">QTH / Location</label>
                  <input
                    type="text"
                    value={draft.echolink.qth}
                    onChange={(e) => updateEchoLink({ qth: e.target.value })}
                    placeholder={station.location}
                    className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[#94A3B8]">Registered Email</label>
                  <input
                    type="email"
                    value={draft.echolink.email}
                    onChange={(e) => updateEchoLink({ email: e.target.value })}
                    placeholder="sysop@example.com"
                    className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                  />
                </div>
              </div>

              {/* EchoLink Audio Gains & Announcements (written to rpt.conf node stanza) */}
              <div className="border-t border-[#1E2734] pt-4 space-y-3.5">
                <div className="text-xs font-medium text-[#CBD5E1]">
                  EchoLink Audio Levels &amp; Connection Behavior
                </div>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                  <div>
                    <div className="flex justify-between text-xs font-mono tabular-nums">
                      <span className="text-[#94A3B8]">erxgain (EchoLink → ASL)</span>
                      <span className="text-[#EEF2F6]">
                        {draft.echolink.erxGain >= 0
                          ? `+${draft.echolink.erxGain.toFixed(1)}`
                          : draft.echolink.erxGain.toFixed(1)}{' '}
                        dB
                      </span>
                    </div>
                    <input
                      type="range"
                      min={-12}
                      max={12}
                      step={0.5}
                      value={draft.echolink.erxGain}
                      onChange={(e) => updateEchoLink({ erxGain: Number(e.target.value) })}
                      className="console-slider mt-2 w-full"
                    />
                  </div>
                  <div>
                    <div className="flex justify-between text-xs font-mono tabular-nums">
                      <span className="text-[#94A3B8]">etxgain (ASL → EchoLink)</span>
                      <span className="text-[#EEF2F6]">
                        {draft.echolink.etxGain >= 0
                          ? `+${draft.echolink.etxGain.toFixed(1)}`
                          : draft.echolink.etxGain.toFixed(1)}{' '}
                        dB
                      </span>
                    </div>
                    <input
                      type="range"
                      min={-12}
                      max={12}
                      step={0.5}
                      value={draft.echolink.etxGain}
                      onChange={(e) => updateEchoLink({ etxGain: Number(e.target.value) })}
                      className="console-slider mt-2 w-full"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-[#94A3B8]">Connect Announcement (eannmode)</label>
                    <select
                      value={draft.echolink.eannMode}
                      onChange={(e) =>
                        updateEchoLink({ eannMode: Number(e.target.value) as EchoLinkAnnounceMode })
                      }
                      className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                    >
                      {EANN_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                  <div>
                    <label className="block text-xs text-[#94A3B8]">Max Stations (maxstns)</label>
                    <input
                      type="number"
                      min={1}
                      max={200}
                      value={draft.echolink.maxStations}
                      onChange={(e) => updateEchoLink({ maxStations: Number(e.target.value) })}
                      className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] tabular-nums focus:border-[#38BDF8] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-[#94A3B8]">RTCP Timeout (rtcptimeout)</label>
                    <input
                      type="number"
                      min={5}
                      max={60}
                      value={draft.echolink.rtcpTimeout}
                      onChange={(e) => updateEchoLink({ rtcpTimeout: Number(e.target.value) })}
                      className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] tabular-nums focus:border-[#38BDF8] focus:outline-none"
                    />
                  </div>
                  <div className="flex items-end pb-2">
                    <label className="inline-flex items-center gap-2 text-xs text-[#CBD5E1] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={draft.echolink.confMode}
                        onChange={(e) => updateEchoLink({ confMode: e.target.checked })}
                        className="h-3.5 w-3.5 accent-[#0284C7]"
                      />
                      <span>Conference Mode (confmode=yes)</span>
                    </label>
                  </div>
                </div>
              </div>

              {/* EchoLink Directory Servers & Callsign Filters */}
              <div className="border-t border-[#1E2734] pt-4 space-y-3.5">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div>
                    <label className="block text-xs text-[#94A3B8]">Directory Server 1</label>
                    <input
                      type="text"
                      value={draft.echolink.server1}
                      onChange={(e) => updateEchoLink({ server1: e.target.value })}
                      className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-[#94A3B8]">Directory Server 2</label>
                    <input
                      type="text"
                      value={draft.echolink.server2}
                      onChange={(e) => updateEchoLink({ server2: e.target.value })}
                      className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-[#94A3B8]">Directory Server 3</label>
                    <input
                      type="text"
                      value={draft.echolink.server3}
                      onChange={(e) => updateEchoLink({ server3: e.target.value })}
                      className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="block text-xs text-[#94A3B8]">
                      Permit Callsigns (optional, comma-separated)
                    </label>
                    <input
                      type="text"
                      value={draft.echolink.permit}
                      onChange={(e) => updateEchoLink({ permit: e.target.value.toUpperCase() })}
                      placeholder="Leave blank to allow all validated stations"
                      className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] placeholder-[#64748B] focus:border-[#38BDF8] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-[#94A3B8]">
                      Deny Callsigns (optional, comma-separated)
                    </label>
                    <input
                      type="text"
                      value={draft.echolink.deny}
                      onChange={(e) => updateEchoLink({ deny: e.target.value.toUpperCase() })}
                      placeholder="e.g. N0CALL"
                      className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] placeholder-[#64748B] focus:border-[#38BDF8] focus:outline-none"
                    />
                  </div>
                </div>
              </div>

              {/* Port Forwarding / Firewall Reference */}
              <div className="flex items-start gap-2.5 rounded-md border border-[#1E2734] bg-[#0B0F14] px-3.5 py-3 text-xs text-[#94A3B8]">
                <Shield className="mt-0.5 h-4 w-4 shrink-0 text-[#38BDF8]" />
                <div>
                  <span className="font-medium text-[#EEF2F6]">Required Router / Firewall Ports:</span>{' '}
                  Forward <span className="font-mono text-[#CBD5E1]">UDP {draft.iaxPort}</span> (ASL3 IAX2) and, for EchoLink,{' '}
                  <span className="font-mono text-[#CBD5E1]">UDP 5198–5199</span> (RTP/RTCP audio) + allow outbound{' '}
                  <span className="font-mono text-[#CBD5E1]">TCP 5200</span> (directory server).
                </div>
              </div>
            </div>
          </section>
        </form>

        {/* Right: Live Generated Asterisk Config Preview */}
        <div className="lg:col-span-5 space-y-4">
          <div className="rounded-md border border-[#222B38] bg-[#11161D] flex flex-col">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#222B38] px-4 py-3">
              <div className="flex flex-wrap items-center gap-1 rounded bg-[#0B0F14] p-0.5 border border-[#1E2734]">
                {(
                  [
                    'echolink.conf',
                    'dvswitch-asl-node.conf',
                    'rpt_http_registrations.conf',
                    'modules-echolink.conf',
                  ] as AslPreviewTab[]
                ).map((tab) => (
                  <button
                    key={tab}
                    type="button"
                    onClick={() => setActiveTab(tab)}
                    className={`rounded px-2 py-1 font-mono text-[11px] transition-colors cursor-pointer ${
                      activeTab === tab
                        ? 'bg-[#1D2736] text-[#EEF2F6]'
                        : 'text-[#94A3B8] hover:text-[#EEF2F6]'
                    }`}
                  >
                    {tab === 'modules-echolink.conf' ? 'modules.conf' : tab}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleCopy}
                  className="inline-flex items-center gap-1.5 rounded border border-[#222B38] bg-[#0B0F14] px-2.5 py-1.5 text-[11px] font-medium text-[#CBD5E1] hover:border-[#38BDF8] cursor-pointer"
                >
                  {copiedFile === activeTab ? (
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
                <a
                  href={`/api/config/${activeTab}`}
                  download={activeTab}
                  className="inline-flex items-center gap-1.5 rounded border border-[#222B38] bg-[#0B0F14] px-2.5 py-1.5 text-[11px] font-medium text-[#CBD5E1] hover:border-[#38BDF8]"
                >
                  <Download className="h-3 w-3" />
                  <span>Download</span>
                </a>
              </div>
            </div>

            <pre className="max-h-[560px] overflow-auto bg-[#0D1219] p-4 font-mono text-[11.5px] leading-relaxed text-[#CBD5E1]">
              <code>{previewContent}</code>
            </pre>
          </div>

          <div className="rounded-md border border-[#222B38] bg-[#11161D] p-4 space-y-2">
            <div className="text-xs font-semibold text-[#EEF2F6]">
              Verify EchoLink &amp; ASL3 in Asterisk CLI
            </div>
            <pre className="overflow-x-auto rounded bg-[#0B0F14] p-3 font-mono text-[11px] text-[#94A3B8] leading-relaxed">
{`sudo asterisk -rx "module show like echolink"
sudo asterisk -rx "echolink dbdump" | head -n 10
sudo asterisk -rx "rpt nodes ${draft.nodeNumber || '1999'}"`}
            </pre>
          </div>
        </div>
      </div>
    </div>
  );
}
