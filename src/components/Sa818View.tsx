import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  Cpu,
  Radio,
  RefreshCw,
  RotateCcw,
  Save,
  SlidersHorizontal,
  Terminal,
  Usb,
  Volume2,
} from 'lucide-react';
import type {
  HostEnvironment,
  Sa818CommandResult,
  Sa818Config,
  Sa818DcsPolarity,
  Sa818SerialPort,
  Sa818ToneMode,
} from '../types/dvswitch';
import {
  buildSa818CliArgs,
  DEFAULT_SA818_CONFIG,
  SA818_CTCSS_TONES,
  SA818_DCS_CODES,
} from '../lib/generators';
import { authFetch } from '../lib/auth';

interface Sa818ViewProps {
  host: HostEnvironment;
  config: Sa818Config;
  onSaveConfig: (config: Sa818Config) => Promise<{ ok: boolean; error?: string }>;
}

const BAUD_RATES = [9600, 19200, 38400, 57600, 115200];

const OFFSET_PRESETS: { label: string; value: string }[] = [
  { label: 'Simplex (0.0)', value: '0.0000' },
  { label: 'VHF -0.6', value: '-0.6000' },
  { label: 'VHF +0.6', value: '0.6000' },
  { label: 'UHF -5.0', value: '-5.0000' },
  { label: 'UHF +5.0', value: '5.0000' },
];

function computeTxFrequency(rxFreq: string, offset: string): {
  valid: boolean;
  rxNum: number;
  txNum: number;
  txLabel: string;
} {
  const rxNum = Number(rxFreq);
  const offNum = Number(offset);
  if (!Number.isFinite(rxNum) || !Number.isFinite(offNum)) {
    return { valid: false, rxNum: 0, txNum: 0, txLabel: 'Invalid' };
  }
  const txNum = rxNum + offNum;
  return {
    valid: true,
    rxNum,
    txNum,
    txLabel: `${txNum.toFixed(4)} MHz`,
  };
}

export function Sa818View({ host, config, onSaveConfig }: Sa818ViewProps) {
  const [draft, setDraft] = useState<Sa818Config>(config);
  const [sameTxRxTone, setSameTxRxTone] = useState<boolean>(
    config.toneMode === 'ctcss'
      ? config.rxCtcss === config.txCtcss
      : config.toneMode === 'dcs'
      ? config.rxDcsCode === config.txDcsCode && config.rxDcsPolarity === config.txDcsPolarity
      : true
  );

  const [ports, setPorts] = useState<Sa818SerialPort[]>([]);
  const [sa818Available, setSa818Available] = useState<boolean | null>(null);
  const [portsMessage, setPortsMessage] = useState<string | null>(null);
  const [scanningPorts, setScanningPorts] = useState(false);

  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const [checkingVersion, setCheckingVersion] = useState(false);
  const [programming, setProgramming] = useState(false);
  const [lastResult, setLastResult] = useState<Sa818CommandResult | null>(null);
  const [firmwareVersion, setFirmwareVersion] = useState<string | null>(null);
  const [copiedCmds, setCopiedCmds] = useState(false);

  useEffect(() => {
    setDraft(config);
    setSameTxRxTone(
      config.toneMode === 'ctcss'
        ? config.rxCtcss === config.txCtcss
        : config.toneMode === 'dcs'
        ? config.rxDcsCode === config.txDcsCode && config.rxDcsPolarity === config.txDcsPolarity
        : true
    );
  }, [config]);

  const scanSerialPorts = useCallback(async () => {
    setScanningPorts(true);
    setPortsMessage(null);
    try {
      const res = await authFetch('/api/sa818/ports', { cache: 'no-store' });
      if (!res.ok) {
        setPortsMessage('Unable to scan serial ports.');
        return;
      }
      const data = (await res.json()) as {
        available: boolean;
        ports: Sa818SerialPort[];
        message?: string;
      };
      setSa818Available(Boolean(data.available));
      setPorts(Array.isArray(data.ports) ? data.ports : []);
      if (data.message) setPortsMessage(data.message);
    } catch {
      setPortsMessage('Failed to query serial ports from backend.');
    } finally {
      setScanningPorts(false);
    }
  }, []);

  useEffect(() => {
    void scanSerialPorts();
  }, [scanSerialPorts]);

  const isDirty = useMemo(
    () => JSON.stringify(draft) !== JSON.stringify(config),
    [draft, config]
  );

  const txCalc = useMemo(
    () => computeTxFrequency(draft.rxFrequency, draft.offset),
    [draft.rxFrequency, draft.offset]
  );

  const validationError = useMemo(() => {
    if (!/^\/dev\/(ttyUSB\d+|ttyACM\d+|ttyAMA\d+|ttyS\d+|serial\d+)$/.test(draft.port.trim())) {
      return 'Serial port must be a valid device path (e.g. /dev/ttyUSB0, /dev/ttyAMA0, /dev/ttyS0).';
    }
    if (!txCalc.valid) {
      return 'Enter valid numeric RX frequency and TX offset in MHz.';
    }
    const [minMhz, maxMhz] = draft.band === 'VHF' ? [134, 174] : [400, 480];
    if (txCalc.rxNum < minMhz || txCalc.rxNum > maxMhz) {
      return `RX frequency must be between ${minMhz}.0000 and ${maxMhz}.0000 MHz for ${draft.band}.`;
    }
    if (txCalc.txNum < minMhz || txCalc.txNum > maxMhz) {
      return `Computed TX frequency (${txCalc.txLabel}) falls outside ${draft.band} range (${minMhz}–${maxMhz} MHz).`;
    }
    if (draft.squelch < 0 || draft.squelch > 8) {
      return 'Squelch must be between 0 and 8.';
    }
    if (draft.volume < 1 || draft.volume > 8) {
      return 'Volume level must be between 1 and 8.';
    }
    return null;
  }, [draft, txCalc]);

  const cliPlan = useMemo(() => buildSa818CliArgs(draft), [draft]);

  const updateDraft = (patch: Partial<Sa818Config>) => {
    setSavedNotice(false);
    setSaveError(null);
    setDraft((prev) => ({ ...prev, ...patch }));
  };

  const handleBandSwitch = (nextBand: 'UHF' | 'VHF') => {
    const rxNum = Number(draft.rxFrequency);
    let nextFreq = draft.rxFrequency;
    if (nextBand === 'VHF' && (!Number.isFinite(rxNum) || rxNum < 134 || rxNum > 174)) {
      nextFreq = '146.5500';
    } else if (nextBand === 'UHF' && (!Number.isFinite(rxNum) || rxNum < 400 || rxNum > 480)) {
      nextFreq = '446.1000';
    }
    updateDraft({ band: nextBand, rxFrequency: nextFreq, offset: '0.0000' });
  };

  const handleApplyShariDefaults = () => {
    const currentPort = draft.port || DEFAULT_SA818_CONFIG.port;
    setDraft({
      ...DEFAULT_SA818_CONFIG,
      port: currentPort,
    });
    setSameTxRxTone(true);
    setSavedNotice(false);
    setSaveError(null);
  };

  const handleSave = async () => {
    if (validationError) {
      setSaveError(validationError);
      return;
    }
    setSaving(true);
    setSaveError(null);
    try {
      const res = await onSaveConfig(draft);
      if (!res.ok) {
        setSaveError(res.error ?? 'Failed to save SA818 settings.');
        return;
      }
      setSavedNotice(true);
      window.setTimeout(() => setSavedNotice(false), 2400);
    } finally {
      setSaving(false);
    }
  };

  const handleCheckVersion = async () => {
    if (validationError) {
      setSaveError(validationError);
      return;
    }
    setCheckingVersion(true);
    setSaveError(null);
    try {
      const res = await authFetch('/api/sa818/version', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ port: draft.port, speed: draft.speed }),
      });
      const data = (await res.json()) as Sa818CommandResult & { error?: string };
      setLastResult(data);
      if (data.version) {
        setFirmwareVersion(data.version);
      }
      if (!res.ok && data.error) {
        setSaveError(data.error);
      }
    } catch (err) {
      setSaveError(`Version check failed: ${(err as Error).message}`);
    } finally {
      setCheckingVersion(false);
    }
  };

  const handleProgramRadio = async () => {
    if (validationError) {
      setSaveError(validationError);
      return;
    }
    setProgramming(true);
    setSaveError(null);
    try {
      const res = await authFetch('/api/sa818/program', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(draft),
      });
      const data = (await res.json()) as Sa818CommandResult & { config?: Sa818Config; error?: string };
      setLastResult(data);
      if (data.config) {
        await onSaveConfig(data.config);
      }
      if (!res.ok || !data.ok) {
        setSaveError(data.error ?? 'SA818 programming returned an error.');
      }
    } catch (err) {
      setSaveError(`SA818 programming failed: ${(err as Error).message}`);
    } finally {
      setProgramming(false);
    }
  };

  const handleCopyCommands = async () => {
    try {
      await navigator.clipboard.writeText(cliPlan.previewCommands.join('\n'));
      setCopiedCmds(true);
      window.setTimeout(() => setCopiedCmds(false), 1800);
    } catch {
      // Clipboard unavailable
    }
  };

  const portOptions = useMemo(() => {
    const map = new Map<string, Sa818SerialPort>();
    for (const p of ports) {
      map.set(p.path, p);
    }
    if (draft.port && !map.has(draft.port)) {
      map.set(draft.port, { path: draft.port, label: `${draft.port} (Configured)` });
    }
    return Array.from(map.values());
  }, [ports, draft.port]);

  return (
    <div className="space-y-6">
      {/* Header Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-md border border-[#222B38] bg-[#11161D] px-5 py-4">
        <div>
          <h2 className="text-sm font-semibold text-[#EEF2F6]">
            SA818 Radio Programmer (SHARI / AllStarLink 3)
          </h2>
          <p className="mt-0.5 text-xs text-[#94A3B8]">
            Graphical programmer modeled on{' '}
            <span className="font-mono text-[#CBD5E1]">sa818-menu</span> using the ASL3{' '}
            <span className="font-mono text-[#CBD5E1]">sa818</span> CLI utility.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isDirty && (
            <span className="font-mono text-[11px] text-[#F59E0B] whitespace-nowrap">
              Unsaved edits
            </span>
          )}
          {savedNotice && !isDirty && (
            <span className="font-mono text-[11px] text-[#22C55E] whitespace-nowrap">
              Saved
            </span>
          )}
          <button
            type="button"
            onClick={handleApplyShariDefaults}
            disabled={saving || programming}
            className="inline-flex items-center gap-1.5 rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 text-xs font-medium text-[#CBD5E1] hover:border-[#38BDF8] disabled:opacity-40 whitespace-nowrap cursor-pointer"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>SHARI Defaults</span>
          </button>
          <button
            type="button"
            onClick={() => void handleSave()}
            disabled={saving || programming || Boolean(validationError)}
            className="inline-flex items-center gap-1.5 rounded-md border border-[#222B38] bg-[#181F29] px-3.5 py-2 text-xs font-medium text-[#EEF2F6] hover:border-[#38BDF8] disabled:opacity-50 whitespace-nowrap cursor-pointer"
          >
            <Save className="h-3.5 w-3.5" />
            <span>{saving ? 'Saving...' : 'Save Settings'}</span>
          </button>
          <button
            type="button"
            onClick={() => void handleProgramRadio()}
            disabled={programming || checkingVersion || Boolean(validationError)}
            className="inline-flex items-center gap-1.5 rounded-md bg-[#0284C7] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#0369A1] disabled:opacity-50 whitespace-nowrap cursor-pointer"
          >
            <Radio className={`h-3.5 w-3.5 ${programming ? 'animate-pulse' : ''}`} />
            <span>{programming ? 'Programming SA818...' : 'Program SA818 Radio'}</span>
          </button>
        </div>
      </div>

      {/* Write-Only & Environment Notice */}
      <div className="flex flex-wrap items-start justify-between gap-3 rounded-md border border-[#222B38] bg-[#0E141C] px-4 py-3 text-xs text-[#94A3B8]">
        <div className="flex items-start gap-2.5 min-w-0">
          <Cpu className="mt-0.5 h-4 w-4 shrink-0 text-[#38BDF8]" />
          <div>
            <span className="font-medium text-[#EEF2F6]">SA818 modules are write-only:</span>{' '}
            The NiceRF SA818-V / SA818-U transceiver cannot be read back over UART. Saved settings
            below represent the profile that will be written to the module when you click{' '}
            <span className="font-medium text-[#CBD5E1]">Program SA818 Radio</span>.
          </div>
        </div>
        <span className="font-mono text-[11px] text-[#CBD5E1] shrink-0">
          CLI:{' '}
          {sa818Available === null
            ? 'Checking...'
            : sa818Available
            ? 'sa818 detected'
            : host.mode === 'live-debian'
            ? 'sa818 not found (install sa818 package)'
            : 'Workbench preview'}
        </span>
      </div>

      {(validationError || saveError) && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-md border border-[#DC2626]/50 bg-[#261114] px-4 py-3 text-xs text-[#FCA5A5]"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#EF4444]" />
          <div className="font-mono">{saveError || validationError}</div>
        </div>
      )}

      {/* Main Two-Column Grid */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left Column: Radio Programming Form (7 cols) */}
        <div className="space-y-6 lg:col-span-7">
          {/* Serial Connection Card */}
          <section className="rounded-md border border-[#222B38] bg-[#11161D] p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1E2734] pb-3">
              <div className="flex items-center gap-2">
                <Usb className="h-4 w-4 text-[#38BDF8]" />
                <h3 className="text-sm font-semibold text-[#EEF2F6]">
                  Serial Interface &amp; Module Handshake
                </h3>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void scanSerialPorts()}
                  disabled={scanningPorts}
                  className="inline-flex items-center gap-1.5 rounded border border-[#222B38] bg-[#0B0F14] px-2.5 py-1.5 text-[11px] font-medium text-[#CBD5E1] hover:border-[#38BDF8] disabled:opacity-50 cursor-pointer"
                >
                  <RefreshCw className={`h-3 w-3 ${scanningPorts ? 'animate-spin' : ''}`} />
                  <span>{scanningPorts ? 'Scanning...' : 'Scan Serial Ports'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleCheckVersion()}
                  disabled={checkingVersion || programming || Boolean(validationError)}
                  className="inline-flex items-center gap-1.5 rounded border border-[#222B38] bg-[#181F29] px-2.5 py-1.5 text-[11px] font-medium text-[#38BDF8] hover:border-[#38BDF8] disabled:opacity-50 cursor-pointer"
                >
                  <Cpu className="h-3 w-3" />
                  <span>{checkingVersion ? 'Checking...' : 'Check Firmware'}</span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div className="sm:col-span-2">
                <label className="block text-xs text-[#94A3B8]">
                  Detected Serial Port (SHARI USB-UART / Pi GPIO UART)
                </label>
                <select
                  value={draft.port}
                  onChange={(e) => updateDraft({ port: e.target.value })}
                  className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                >
                  {portOptions.map((p) => (
                    <option key={p.path} value={p.path}>
                      {p.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs text-[#94A3B8]">Baud Rate</label>
                <select
                  value={draft.speed}
                  onChange={(e) => updateDraft({ speed: Number(e.target.value) })}
                  className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] tabular-nums focus:border-[#38BDF8] focus:outline-none"
                >
                  {BAUD_RATES.map((rate) => (
                    <option key={rate} value={rate}>
                      {rate} bps
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 items-end">
              <div>
                <label className="block text-xs text-[#94A3B8]">
                  Manual Device Path Override
                </label>
                <input
                  type="text"
                  value={draft.port}
                  onChange={(e) => updateDraft({ port: e.target.value.trim() })}
                  placeholder="/dev/ttyUSB0 or /dev/ttyAMA0"
                  className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                />
              </div>
              <div className="rounded-md border border-[#1E2734] bg-[#0B0F14] px-3 py-2 font-mono text-[11px] text-[#94A3B8]">
                <span className="text-[#64748B]">Detected Firmware: </span>
                <span className={firmwareVersion ? 'text-[#22C55E]' : 'text-[#CBD5E1]'}>
                  {firmwareVersion ?? 'Not queried yet'}
                </span>
              </div>
            </div>

            {portsMessage && (
              <div className="font-mono text-[11px] text-[#94A3B8]">{portsMessage}</div>
            )}
          </section>

          {/* RF Channel, Frequency & Squelch Card */}
          <section className="rounded-md border border-[#222B38] bg-[#11161D] p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1E2734] pb-3">
              <div className="flex items-center gap-2">
                <Radio className="h-4 w-4 text-[#38BDF8]" />
                <h3 className="text-sm font-semibold text-[#EEF2F6]">
                  RF Frequency, Bandwidth &amp; Squelch
                </h3>
              </div>
              <span className="font-mono text-xs text-[#38BDF8] tabular-nums">
                RX {txCalc.valid ? `${txCalc.rxNum.toFixed(4)} MHz` : '—'} · TX {txCalc.txLabel}
              </span>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="block text-xs text-[#94A3B8]">SA818 Module Band</label>
                <div className="mt-1.5 grid grid-cols-2 gap-2">
                  {(['UHF', 'VHF'] as const).map((band) => (
                    <button
                      key={band}
                      type="button"
                      onClick={() => handleBandSwitch(band)}
                      className={`rounded-md border px-3 py-2 text-xs font-medium cursor-pointer transition-colors ${
                        draft.band === band
                          ? 'border-[#38BDF8] bg-[#17202D] text-[#EEF2F6]'
                          : 'border-[#222B38] bg-[#0B0F14] text-[#94A3B8] hover:text-[#EEF2F6]'
                      }`}
                    >
                      {band === 'UHF' ? 'UHF (400–480 MHz)' : 'VHF (134–174 MHz)'}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="block text-xs text-[#94A3B8]">Channel Bandwidth</label>
                <div className="mt-1.5 grid grid-cols-2 gap-2">
                  {[
                    { value: 0 as const, label: 'Narrow (12.5 kHz)' },
                    { value: 1 as const, label: 'Wide (25 kHz)' },
                  ].map((bw) => (
                    <button
                      key={bw.value}
                      type="button"
                      onClick={() => updateDraft({ bandwidth: bw.value })}
                      className={`rounded-md border px-3 py-2 text-xs font-medium cursor-pointer transition-colors ${
                        draft.bandwidth === bw.value
                          ? 'border-[#38BDF8] bg-[#17202D] text-[#EEF2F6]'
                          : 'border-[#222B38] bg-[#0B0F14] text-[#94A3B8] hover:text-[#EEF2F6]'
                      }`}
                    >
                      {bw.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div>
                <label className="block text-xs text-[#94A3B8]">RX Frequency (MHz)</label>
                <input
                  type="text"
                  value={draft.rxFrequency}
                  onChange={(e) =>
                    updateDraft({ rxFrequency: e.target.value.replace(/[^0-9.]/g, '').slice(0, 10) })
                  }
                  placeholder={draft.band === 'UHF' ? '446.1000' : '146.5500'}
                  className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] tabular-nums focus:border-[#38BDF8] focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs text-[#94A3B8]">TX Offset (MHz)</label>
                <input
                  type="text"
                  value={draft.offset}
                  onChange={(e) =>
                    updateDraft({ offset: e.target.value.replace(/[^0-9.+-]/g, '').slice(0, 10) })
                  }
                  placeholder="0.0000"
                  className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] tabular-nums focus:border-[#38BDF8] focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs text-[#94A3B8]">
                  Squelch Level ({draft.squelch === 0 ? '0 — Open' : `${draft.squelch} / 8`})
                </label>
                <div className="mt-2.5 flex items-center gap-3">
                  <input
                    type="range"
                    min={0}
                    max={8}
                    step={1}
                    value={draft.squelch}
                    onChange={(e) => updateDraft({ squelch: Number(e.target.value) })}
                    className="w-full accent-[#0284C7] cursor-pointer"
                  />
                  <span className="w-5 text-right font-mono text-xs text-[#EEF2F6] tabular-nums">
                    {draft.squelch}
                  </span>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] text-[#64748B] mr-1">Offset presets:</span>
              {OFFSET_PRESETS.map((preset) => (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() => updateDraft({ offset: preset.value })}
                  className={`rounded border px-2 py-1 font-mono text-[11px] cursor-pointer ${
                    Number(draft.offset) === Number(preset.value)
                      ? 'border-[#38BDF8] bg-[#17202D] text-[#38BDF8]'
                      : 'border-[#222B38] bg-[#0B0F14] text-[#94A3B8] hover:text-[#EEF2F6]'
                  }`}
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </section>

          {/* CTCSS / DCS Sub-Audible Squelch Card */}
          <section className="rounded-md border border-[#222B38] bg-[#11161D] p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1E2734] pb-3">
              <div className="flex items-center gap-2">
                <SlidersHorizontal className="h-4 w-4 text-[#38BDF8]" />
                <h3 className="text-sm font-semibold text-[#EEF2F6]">
                  CTCSS / DCS Sub-Audible Tone &amp; Tail
                </h3>
              </div>
              {draft.toneMode !== 'none' && (
                <label className="inline-flex items-center gap-2 text-xs text-[#CBD5E1] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={sameTxRxTone}
                    onChange={(e) => {
                      const checked = e.target.checked;
                      setSameTxRxTone(checked);
                      if (checked) {
                        if (draft.toneMode === 'ctcss') {
                          updateDraft({ rxCtcss: draft.txCtcss });
                        } else if (draft.toneMode === 'dcs') {
                          updateDraft({
                            rxDcsCode: draft.txDcsCode,
                            rxDcsPolarity: draft.txDcsPolarity,
                          });
                        }
                      }
                    }}
                    className="h-3.5 w-3.5 accent-[#0284C7]"
                  />
                  <span>Match RX &amp; TX tone</span>
                </label>
              )}
            </div>

            <div className="grid grid-cols-3 gap-2">
              {(
                [
                  { value: 'none', label: 'None (Carrier Squelch)' },
                  { value: 'ctcss', label: 'CTCSS (PL Tone)' },
                  { value: 'dcs', label: 'DCS (Digital Coded)' },
                ] as { value: Sa818ToneMode; label: string }[]
              ).map((mode) => (
                <button
                  key={mode.value}
                  type="button"
                  onClick={() => updateDraft({ toneMode: mode.value })}
                  className={`rounded-md border px-3 py-2 text-xs font-medium cursor-pointer transition-colors ${
                    draft.toneMode === mode.value
                      ? 'border-[#38BDF8] bg-[#17202D] text-[#EEF2F6]'
                      : 'border-[#222B38] bg-[#0B0F14] text-[#94A3B8] hover:text-[#EEF2F6]'
                  }`}
                >
                  {mode.label}
                </button>
              ))}
            </div>

            {draft.toneMode === 'ctcss' && (
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="block text-xs text-[#94A3B8]">
                    {sameTxRxTone ? 'TX & RX CTCSS Tone (Hz)' : 'TX CTCSS Tone (Hz)'}
                  </label>
                  <select
                    value={draft.txCtcss}
                    onChange={(e) => {
                      const tone = e.target.value;
                      updateDraft(
                        sameTxRxTone ? { txCtcss: tone, rxCtcss: tone } : { txCtcss: tone }
                      );
                    }}
                    className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] tabular-nums focus:border-[#38BDF8] focus:outline-none"
                  >
                    {SA818_CTCSS_TONES.map((t) => (
                      <option key={t} value={t}>
                        {t} Hz
                      </option>
                    ))}
                  </select>
                </div>

                {!sameTxRxTone && (
                  <div>
                    <label className="block text-xs text-[#94A3B8]">RX CTCSS Tone (Hz)</label>
                    <select
                      value={draft.rxCtcss}
                      onChange={(e) => updateDraft({ rxCtcss: e.target.value })}
                      className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] tabular-nums focus:border-[#38BDF8] focus:outline-none"
                    >
                      {SA818_CTCSS_TONES.map((t) => (
                        <option key={t} value={t}>
                          {t} Hz
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>
            )}

            {draft.toneMode === 'dcs' && (
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="grid grid-cols-3 gap-2">
                  <div className="col-span-2">
                    <label className="block text-xs text-[#94A3B8]">
                      {sameTxRxTone ? 'TX & RX DCS Code' : 'TX DCS Code'}
                    </label>
                    <select
                      value={draft.txDcsCode}
                      onChange={(e) => {
                        const code = e.target.value;
                        updateDraft(
                          sameTxRxTone ? { txDcsCode: code, rxDcsCode: code } : { txDcsCode: code }
                        );
                      }}
                      className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] tabular-nums focus:border-[#38BDF8] focus:outline-none"
                    >
                      {SA818_DCS_CODES.map((code) => (
                        <option key={code} value={code}>
                          D{code}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs text-[#94A3B8]">Polarity</label>
                    <select
                      value={draft.txDcsPolarity}
                      onChange={(e) => {
                        const pol = e.target.value as Sa818DcsPolarity;
                        updateDraft(
                          sameTxRxTone
                            ? { txDcsPolarity: pol, rxDcsPolarity: pol }
                            : { txDcsPolarity: pol }
                        );
                      }}
                      className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-2.5 py-2 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                    >
                      <option value="N">N (Normal)</option>
                      <option value="I">I (Inverted)</option>
                    </select>
                  </div>
                </div>

                {!sameTxRxTone && (
                  <div className="grid grid-cols-3 gap-2">
                    <div className="col-span-2">
                      <label className="block text-xs text-[#94A3B8]">RX DCS Code</label>
                      <select
                        value={draft.rxDcsCode}
                        onChange={(e) => updateDraft({ rxDcsCode: e.target.value })}
                        className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] tabular-nums focus:border-[#38BDF8] focus:outline-none"
                      >
                        {SA818_DCS_CODES.map((code) => (
                          <option key={code} value={code}>
                            D{code}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs text-[#94A3B8]">Polarity</label>
                      <select
                        value={draft.rxDcsPolarity}
                        onChange={(e) =>
                          updateDraft({ rxDcsPolarity: e.target.value as Sa818DcsPolarity })
                        }
                        className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-2.5 py-2 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                      >
                        <option value="N">N (Normal)</option>
                        <option value="I">I (Inverted)</option>
                      </select>
                    </div>
                  </div>
                )}
              </div>
            )}

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 pt-1">
              <div>
                <label className="block text-xs text-[#94A3B8]">
                  CTCSS Squelch Tail Elimination (Reverse Burst)
                </label>
                <select
                  value={draft.tail}
                  onChange={(e) => updateDraft({ tail: e.target.value as 'open' | 'close' })}
                  className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                >
                  <option value="close">Close (Recommended — eliminate squelch tail)</option>
                  <option value="open">Open (Send CTCSS tail burst)</option>
                </select>
              </div>
            </div>
          </section>

          {/* Audio Volume & Internal Filters Card */}
          <section className="rounded-md border border-[#222B38] bg-[#11161D] p-5 space-y-4">
            <div className="flex items-center gap-2 border-b border-[#1E2734] pb-3">
              <Volume2 className="h-4 w-4 text-[#38BDF8]" />
              <h3 className="text-sm font-semibold text-[#EEF2F6]">
                Audio Volume &amp; Internal DSP Filters
              </h3>
            </div>

            <div>
              <div className="flex items-center justify-between text-xs">
                <span className="text-[#94A3B8]">SA818 Receiver Audio Output Volume (1–8)</span>
                <span className="font-mono font-semibold text-[#38BDF8] tabular-nums">
                  Level {draft.volume} / 8
                </span>
              </div>
              <input
                type="range"
                min={1}
                max={8}
                step={1}
                value={draft.volume}
                onChange={(e) => updateDraft({ volume: Number(e.target.value) })}
                className="mt-2 w-full accent-[#0284C7] cursor-pointer"
              />
              <div className="mt-1 flex justify-between font-mono text-[10px] text-[#64748B]">
                <span>1 (Low)</span>
                <span>4 (SHARI Default)</span>
                <span>8 (Max)</span>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 pt-1">
              <label className="flex items-start gap-2.5 rounded-md border border-[#1E2734] bg-[#0B0F14] p-3 cursor-pointer">
                <input
                  type="checkbox"
                  checked={draft.filterEmphasis}
                  onChange={(e) => updateDraft({ filterEmphasis: e.target.checked })}
                  className="mt-0.5 h-4 w-4 accent-[#0284C7]"
                />
                <span className="text-xs">
                  <span className="block font-medium text-[#EEF2F6]">Pre/De-Emphasis</span>
                  <span className="block text-[11px] text-[#64748B]">
                    SHARI default: Disabled
                  </span>
                </span>
              </label>

              <label className="flex items-start gap-2.5 rounded-md border border-[#1E2734] bg-[#0B0F14] p-3 cursor-pointer">
                <input
                  type="checkbox"
                  checked={draft.filterHighpass}
                  onChange={(e) => updateDraft({ filterHighpass: e.target.checked })}
                  className="mt-0.5 h-4 w-4 accent-[#0284C7]"
                />
                <span className="text-xs">
                  <span className="block font-medium text-[#EEF2F6]">Highpass Filter</span>
                  <span className="block text-[11px] text-[#64748B]">
                    SHARI default: Disabled
                  </span>
                </span>
              </label>

              <label className="flex items-start gap-2.5 rounded-md border border-[#1E2734] bg-[#0B0F14] p-3 cursor-pointer">
                <input
                  type="checkbox"
                  checked={draft.filterLowpass}
                  onChange={(e) => updateDraft({ filterLowpass: e.target.checked })}
                  className="mt-0.5 h-4 w-4 accent-[#0284C7]"
                />
                <span className="text-xs">
                  <span className="block font-medium text-[#EEF2F6]">Lowpass Filter</span>
                  <span className="block text-[11px] text-[#64748B]">
                    SHARI default: Disabled
                  </span>
                </span>
              </label>
            </div>
          </section>
        </div>

        {/* Right Column: CLI Preview & Live Output (5 cols) */}
        <div className="space-y-6 lg:col-span-5">
          {/* Generated sa818 CLI Commands */}
          <section className="rounded-md border border-[#222B38] bg-[#11161D] overflow-hidden">
            <div className="flex items-center justify-between gap-2 border-b border-[#222B38] px-4 py-3">
              <div className="flex items-center gap-2">
                <Terminal className="h-4 w-4 text-[#38BDF8]" />
                <h3 className="text-xs font-semibold text-[#EEF2F6]">
                  sa818 Command Sequence
                </h3>
              </div>
              <button
                type="button"
                onClick={() => void handleCopyCommands()}
                className="inline-flex items-center gap-1 rounded border border-[#222B38] bg-[#0B0F14] px-2 py-1 text-[11px] text-[#CBD5E1] hover:border-[#38BDF8] cursor-pointer"
              >
                {copiedCmds ? (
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
            </div>
            <pre className="overflow-x-auto bg-[#0B0F14] p-4 font-mono text-[11px] leading-relaxed text-[#CBD5E1]">
              {cliPlan.previewCommands.join('\n')}
            </pre>
          </section>

          {/* Programming Output Terminal */}
          <section className="rounded-md border border-[#222B38] bg-[#11161D] overflow-hidden">
            <div className="flex items-center justify-between gap-2 border-b border-[#222B38] px-4 py-3">
              <div className="text-xs font-semibold text-[#EEF2F6]">
                SA818 Execution Log
              </div>
              {lastResult && (
                <span
                  className={`font-mono text-[11px] ${
                    lastResult.ok ? 'text-[#22C55E]' : 'text-[#EF4444]'
                  }`}
                >
                  {lastResult.ok ? 'OK' : 'ERROR'} ·{' '}
                  {new Date(lastResult.executedAt).toLocaleTimeString()}
                </span>
              )}
            </div>
            <div className="bg-[#0B0F14] p-4 font-mono text-[11px] leading-relaxed min-h-[220px] max-h-[420px] overflow-y-auto space-y-1.5">
              {!lastResult ? (
                <div className="text-[#64748B]">
                  Click &quot;Check Firmware&quot; to test the serial link or &quot;Program SA818
                  Radio&quot; to write frequency, tone, volume, and filter settings to your SA818
                  module.
                </div>
              ) : (
                <>
                  {lastResult.output.map((line, i) => (
                    <div
                      key={`${i}-${line.slice(0, 24)}`}
                      className={
                        line.startsWith('$ ')
                          ? 'text-[#38BDF8]'
                          : line.toLowerCase().includes('error') || line.toLowerCase().includes('fail')
                          ? 'text-[#FCA5A5]'
                          : 'text-[#CBD5E1]'
                      }
                    >
                      {line}
                    </div>
                  ))}
                  {lastResult.error && (
                    <div className="pt-1 text-[#FCA5A5]">{lastResult.error}</div>
                  )}
                </>
              )}
            </div>
          </section>

          {/* Quick Reference Box */}
          <section className="rounded-md border border-[#222B38] bg-[#11161D] p-4 text-xs text-[#94A3B8] space-y-2">
            <div className="font-semibold text-[#EEF2F6]">SHARI Programming Checklist</div>
            <ul className="list-disc pl-4 space-y-1 text-[11px]">
              <li>
                For <span className="font-mono text-[#CBD5E1]">SHARI PiHat</span>, select{' '}
                <span className="font-mono text-[#CBD5E1]">/dev/ttyAMA0</span> or{' '}
                <span className="font-mono text-[#CBD5E1]">/dev/ttyS0</span>; for{' '}
                <span className="font-mono text-[#CBD5E1]">SHARI Pi3U / Pi4U</span> USB models,
                select <span className="font-mono text-[#CBD5E1]">/dev/ttyUSB0</span>.
              </li>
              <li>
                Standard SHARI simplex setup uses{' '}
                <span className="font-mono text-[#CBD5E1]">0.0000 MHz</span> offset,{' '}
                <span className="font-mono text-[#CBD5E1]">Narrow (12.5 kHz)</span> bandwidth,
                volume <span className="font-mono text-[#CBD5E1]">4</span>, and all three internal
                filters disabled.
              </li>
              <li>
                After programming the SA818 module, select{' '}
                <span className="font-mono text-[#CBD5E1]">SimpleUSB (SHARI Node)</span> under{' '}
                <span className="font-medium text-[#CBD5E1]">ASL Configuration</span> and scan for
                your USB sound card with <span className="font-mono text-[#CBD5E1]">asl-find-sound</span>.
              </li>
            </ul>
          </section>
        </div>
      </div>
    </div>
  );
}
