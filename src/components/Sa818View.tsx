import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  Cpu,
  Plus,
  Radio,
  RefreshCw,
  RotateCcw,
  Save,
  SlidersHorizontal,
  Terminal,
  Trash2,
  Usb,
  Volume2,
  X,
} from 'lucide-react';
import type {
  AllStarConfig,
  HostEnvironment,
  Sa818CommandResult,
  Sa818DcsPolarity,
  Sa818RadioConfig,
  Sa818SerialPort,
  Sa818ToneMode,
} from '../types/dvswitch';
import {
  buildSa818CliArgs,
  DEFAULT_SA818_CONFIG,
  getAllStarNodes,
  SA818_CTCSS_TONES,
  SA818_DCS_CODES,
} from '../lib/generators';
import { authFetch } from '../lib/auth';

interface Sa818ViewProps {
  host: HostEnvironment;
  allstar: AllStarConfig;
  radios: Sa818RadioConfig[];
  onAddRadio: (
    radio: Omit<Sa818RadioConfig, 'id'>
  ) => Promise<{ ok: boolean; radio?: Sa818RadioConfig; error?: string }>;
  onUpdateRadio: (
    id: string,
    radio: Partial<Sa818RadioConfig>
  ) => Promise<{ ok: boolean; radio?: Sa818RadioConfig; error?: string }>;
  onDeleteRadio: (id: string) => Promise<{ ok: boolean; error?: string }>;
  onSyncRadios: (radios: Sa818RadioConfig[]) => void;
}

type Sa818RadioDraft = Omit<Sa818RadioConfig, 'id'>;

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

function formatPlToneSummary(radio: Sa818RadioDraft): string {
  if (radio.toneMode === 'none') return 'None (CSQ)';
  if (radio.toneMode === 'ctcss') {
    if (radio.txCtcss === radio.rxCtcss) return `PL ${radio.txCtcss} Hz`;
    return `TX ${radio.txCtcss} / RX ${radio.rxCtcss} Hz`;
  }
  const txDcs = `D${radio.txDcsCode}${radio.txDcsPolarity}`;
  const rxDcs = `D${radio.rxDcsCode}${radio.rxDcsPolarity}`;
  return txDcs === rxDcs ? `DCS ${txDcs}` : `TX ${txDcs} / RX ${rxDcs}`;
}

function toDraft(radio: Sa818RadioConfig): Sa818RadioDraft {
  const { id: _id, ...rest } = radio;
  return { ...rest };
}

function hasMatchedTxRxTone(cfg: Sa818RadioDraft): boolean {
  if (cfg.toneMode === 'ctcss') return cfg.rxCtcss === cfg.txCtcss;
  if (cfg.toneMode === 'dcs') {
    return cfg.rxDcsCode === cfg.txDcsCode && cfg.rxDcsPolarity === cfg.txDcsPolarity;
  }
  return true;
}

export function Sa818View({
  host,
  allstar,
  radios,
  onAddRadio,
  onUpdateRadio,
  onDeleteRadio,
  onSyncRadios,
}: Sa818ViewProps) {
  const aslNodes = useMemo(() => getAllStarNodes(allstar), [allstar]);
  const aslNodeMap = useMemo(
    () => new Map(aslNodes.map((n) => [n.nodeNumber, n])),
    [aslNodes]
  );

  const [selectedId, setSelectedId] = useState<string | null>(() => radios[0]?.id ?? null);
  const [isAddingNew, setIsAddingNew] = useState<boolean>(() => radios.length === 0);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const selectedRadio = useMemo(
    () => (isAddingNew ? null : radios.find((r) => r.id === selectedId) ?? radios[0] ?? null),
    [isAddingNew, radios, selectedId]
  );

  const buildNewRadioDraft = useCallback(
    (detectedPorts: Sa818SerialPort[]): Sa818RadioDraft => {
      const usedPorts = new Set(radios.map((r) => r.port));
      const freePort =
        detectedPorts.find((p) => !usedPorts.has(p.path))?.path ??
        (usedPorts.has('/dev/ttyUSB0') ? `/dev/ttyUSB${radios.length}` : DEFAULT_SA818_CONFIG.port);

      const usedNodes = new Set(radios.map((r) => r.aslNodeNumber).filter(Boolean));
      const freeSimpleUsb = aslNodes.find(
        (n) => n.rxChannel === 'simpleusb' && !usedNodes.has(n.nodeNumber)
      );
      const freeAnyNode = aslNodes.find((n) => !usedNodes.has(n.nodeNumber));
      const defaultNode = freeSimpleUsb?.nodeNumber ?? freeAnyNode?.nodeNumber ?? '';

      return {
        ...DEFAULT_SA818_CONFIG,
        port: freePort,
        label: defaultNode
          ? `SHARI Radio Node ${defaultNode}`
          : `SHARI SA818 Radio ${radios.length + 1}`,
        aslNodeNumber: defaultNode,
        firmwareVersion: null,
        lastProgrammedAt: null,
      };
    },
    [radios, aslNodes]
  );

  const [draft, setDraft] = useState<Sa818RadioDraft>(() =>
    selectedRadio ? toDraft(selectedRadio) : buildNewRadioDraft([])
  );
  const [sameTxRxTone, setSameTxRxTone] = useState<boolean>(() => hasMatchedTxRxTone(draft));
  const [useCustomAslNode, setUseCustomAslNode] = useState<boolean>(false);

  const [ports, setPorts] = useState<Sa818SerialPort[]>([]);
  const [sa818Available, setSa818Available] = useState<boolean | null>(null);
  const [portsMessage, setPortsMessage] = useState<string | null>(null);
  const [isRaspberryPi, setIsRaspberryPi] = useState<boolean>(false);
  const [piModel, setPiModel] = useState<string | null>(null);
  const [lastScannedAt, setLastScannedAt] = useState<string | null>(null);
  const [scanningPorts, setScanningPorts] = useState(false);

  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const [checkingVersion, setCheckingVersion] = useState(false);
  const [programmingId, setProgrammingId] = useState<string | null>(null);
  const [lastResult, setLastResult] = useState<Sa818CommandResult | null>(null);
  const [copiedCmds, setCopiedCmds] = useState(false);

  const [showRaspiModal, setShowRaspiModal] = useState(false);
  const [applyingRaspiUart, setApplyingRaspiUart] = useState(false);
  const [raspiSetupResult, setRaspiSetupResult] = useState<{
    ok: boolean;
    mode?: string;
    rebootScheduled?: boolean;
    message: string;
    changes?: string[];
  } | null>(null);

  // Sync draft when switching selected radio or when backend updates selected radio
  useEffect(() => {
    if (isAddingNew) return;
    if (selectedRadio) {
      if (selectedId !== selectedRadio.id) {
        setSelectedId(selectedRadio.id);
      }
      const next = toDraft(selectedRadio);
      setDraft(next);
      setSameTxRxTone(hasMatchedTxRxTone(next));
      setUseCustomAslNode(Boolean(next.aslNodeNumber && !aslNodeMap.has(next.aslNodeNumber)));
    } else {
      setIsAddingNew(true);
      const next = buildNewRadioDraft(ports);
      setDraft(next);
      setSameTxRxTone(hasMatchedTxRxTone(next));
      setUseCustomAslNode(false);
    }
  }, [selectedRadio, isAddingNew, selectedId, aslNodeMap, buildNewRadioDraft, ports]);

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
        isRaspberryPi?: boolean;
        piModel?: string | null;
        message?: string;
      };
      setSa818Available(Boolean(data.available));
      setPorts(Array.isArray(data.ports) ? data.ports : []);
      setIsRaspberryPi(Boolean(data.isRaspberryPi));
      setPiModel(typeof data.piModel === 'string' ? data.piModel : null);
      setLastScannedAt(new Date().toLocaleTimeString());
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

  const isDirty = useMemo(() => {
    if (isAddingNew || !selectedRadio) return true;
    return JSON.stringify(draft) !== JSON.stringify(toDraft(selectedRadio));
  }, [draft, isAddingNew, selectedRadio]);

  const txCalc = useMemo(
    () => computeTxFrequency(draft.rxFrequency, draft.offset),
    [draft.rxFrequency, draft.offset]
  );

  const validationError = useMemo(() => {
    if (!draft.label.trim()) {
      return 'Enter a Radio Label (e.g. SHARI UHF Node 1999).';
    }
    if (draft.aslNodeNumber.trim() && !/^\d{1,7}$/.test(draft.aslNodeNumber.trim())) {
      return 'Associated ASL Node must be numeric (1–7 digits) or left unassigned.';
    }
    if (!/^\/dev\/(ttyUSB\d+|ttyACM\d+|ttyAMA\d+|ttyS\d+|serial\d+)$/.test(draft.port.trim())) {
      return 'Serial port must be a valid device path (e.g. /dev/ttyUSB0, /dev/ttyACM0, /dev/serial0, /dev/ttyAMA0, /dev/ttyS0).';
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

  const updateDraft = (patch: Partial<Sa818RadioDraft>) => {
    setSavedNotice(false);
    setSaveError(null);
    setDraft((prev) => ({ ...prev, ...patch }));
  };

  const handleSelectRadio = (radio: Sa818RadioConfig) => {
    setIsAddingNew(false);
    setSelectedId(radio.id);
    setConfirmDeleteId(null);
    setSaveError(null);
    setSavedNotice(false);
  };

  const handleStartAddNew = () => {
    const next = buildNewRadioDraft(ports);
    setIsAddingNew(true);
    setConfirmDeleteId(null);
    setDraft(next);
    setSameTxRxTone(hasMatchedTxRxTone(next));
    setUseCustomAslNode(false);
    setSaveError(null);
    setSavedNotice(false);
  };

  const handleCancelAddNew = () => {
    if (radios.length === 0) return;
    setIsAddingNew(false);
    const target = radios.find((r) => r.id === selectedId) ?? radios[0];
    setSelectedId(target.id);
    setSaveError(null);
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
    setDraft((prev) => ({
      ...DEFAULT_SA818_CONFIG,
      port: prev.port || DEFAULT_SA818_CONFIG.port,
      label: prev.label,
      aslNodeNumber: prev.aslNodeNumber,
      firmwareVersion: prev.firmwareVersion ?? null,
      lastProgrammedAt: prev.lastProgrammedAt ?? null,
    }));
    setSameTxRxTone(true);
    setSavedNotice(false);
    setSaveError(null);
  };

  const handleSave = async (): Promise<Sa818RadioConfig | null> => {
    if (validationError) {
      setSaveError(validationError);
      return null;
    }
    setSaving(true);
    setSaveError(null);
    try {
      if (isAddingNew || !selectedRadio) {
        const res = await onAddRadio(draft);
        if (!res.ok || !res.radio) {
          setSaveError(res.error ?? 'Failed to add SA818 radio.');
          return null;
        }
        setIsAddingNew(false);
        setSelectedId(res.radio.id);
        setSavedNotice(true);
        window.setTimeout(() => setSavedNotice(false), 2400);
        return res.radio;
      }

      const res = await onUpdateRadio(selectedRadio.id, draft);
      if (!res.ok || !res.radio) {
        setSaveError(res.error ?? 'Failed to save SA818 radio settings.');
        return null;
      }
      setSavedNotice(true);
      window.setTimeout(() => setSavedNotice(false), 2400);
      return res.radio;
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    setDeletingId(id);
    setSaveError(null);
    try {
      const res = await onDeleteRadio(id);
      if (!res.ok) {
        setSaveError(res.error ?? 'Failed to delete SA818 radio.');
        return;
      }
      setConfirmDeleteId(null);
      if (selectedId === id) {
        const remaining = radios.filter((r) => r.id !== id);
        if (remaining.length > 0) {
          setSelectedId(remaining[0].id);
          setIsAddingNew(false);
        } else {
          setSelectedId(null);
          setIsAddingNew(true);
        }
      }
    } finally {
      setDeletingId(null);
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
        body: JSON.stringify({
          radioId: selectedRadio?.id,
          port: draft.port,
          speed: draft.speed,
        }),
      });
      const data = (await res.json()) as Sa818CommandResult & {
        radios?: Sa818RadioConfig[];
        error?: string;
      };
      setLastResult(data);
      if (data.version) {
        setDraft((prev) => ({ ...prev, firmwareVersion: data.version }));
      }
      if (Array.isArray(data.radios)) {
        onSyncRadios(data.radios);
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

  const runProgramRequest = async (target: Sa818RadioConfig) => {
    setProgrammingId(target.id);
    setSaveError(null);
    try {
      const res = await authFetch('/api/sa818/program', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(target),
      });
      const data = (await res.json()) as Sa818CommandResult & {
        radio?: Sa818RadioConfig;
        radios?: Sa818RadioConfig[];
        error?: string;
      };
      setLastResult(data);
      if (Array.isArray(data.radios)) {
        onSyncRadios(data.radios);
      }
      if (!res.ok || !data.ok) {
        setSaveError(data.error ?? 'SA818 programming returned an error.');
      }
    } catch (err) {
      setSaveError(`SA818 programming failed: ${(err as Error).message}`);
    } finally {
      setProgrammingId(null);
    }
  };

  const handleProgramEditorRadio = async () => {
    if (validationError) {
      setSaveError(validationError);
      return;
    }
    let targetRadio: Sa818RadioConfig | null = selectedRadio;
    if (isAddingNew || !targetRadio) {
      targetRadio = await handleSave();
      if (!targetRadio) return;
    } else {
      targetRadio = { ...draft, id: targetRadio.id };
    }
    await runProgramRequest(targetRadio);
  };

  const handleProgramRowRadio = async (radio: Sa818RadioConfig) => {
    handleSelectRadio(radio);
    await runProgramRequest(radio);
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

  const handleConfirmRaspiUartSetup = async () => {
    setApplyingRaspiUart(true);
    setRaspiSetupResult(null);
    try {
      const res = await authFetch('/api/sa818/raspi-uart-setup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reboot: true }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        mode?: string;
        rebootScheduled?: boolean;
        message?: string;
        changes?: string[];
        error?: string;
      };
      if (!res.ok || data.ok === false) {
        setRaspiSetupResult({
          ok: false,
          message: data.error || 'Failed to configure Raspberry Pi GPIO UART.',
        });
        return;
      }
      setRaspiSetupResult({
        ok: true,
        mode: data.mode,
        rebootScheduled: Boolean(data.rebootScheduled),
        message:
          data.message ||
          'Raspberry Pi GPIO UART configured for SA818. Reboot the system to apply changes.',
        changes: Array.isArray(data.changes) ? data.changes : [],
      });
      // Pre-select canonical Raspberry Pi GPIO UART path for convenience
      updateDraft({ port: '/dev/serial0' });
      setShowRaspiModal(false);
    } catch (err) {
      setRaspiSetupResult({
        ok: false,
        message: (err as Error).message || 'Network error while configuring Raspberry Pi UART.',
      });
    } finally {
      setApplyingRaspiUart(false);
    }
  };

  const detectedPortSet = useMemo(() => new Set(ports.map((p) => p.path)), [ports]);

  const usbPorts = useMemo(
    () =>
      ports.filter(
        (p) =>
          p.kind === 'usb-serial' ||
          p.path.startsWith('/dev/ttyUSB') ||
          p.path.startsWith('/dev/ttyACM')
      ),
    [ports]
  );

  const gpioUartPorts = useMemo(
    () =>
      ports.filter(
        (p) =>
          p.kind === 'gpio-uart' ||
          p.kind === 'hardware-serial' ||
          (!p.kind &&
            (p.path.startsWith('/dev/ttyAMA') ||
              p.path.startsWith('/dev/ttyS') ||
              p.path.startsWith('/dev/serial')))
      ),
    [ports]
  );

  const selectedDetectedPort = useMemo(
    () => ports.find((p) => p.path === draft.port) ?? null,
    [ports, draft.port]
  );

  const hasCustomConfiguredPort = Boolean(draft.port && !detectedPortSet.has(draft.port));

  const programming = programmingId !== null;
  const activeFirmware = draft.firmwareVersion ?? selectedRadio?.firmwareVersion ?? null;

  return (
    <div className="space-y-6">
      {/* SA818 Radios Directory Table */}
      <section className="rounded-md border border-[#222B38] bg-[#11161D] overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#222B38] px-5 py-3.5">
          <div>
            <h2 className="text-sm font-semibold text-[#EEF2F6]">SA818 Radios</h2>
            <p className="mt-0.5 text-xs text-[#94A3B8] font-mono tabular-nums">
              {radios.length} configured radio{radios.length === 1 ? '' : 's'} ·{' '}
              {sa818Available === null
                ? 'Checking sa818 CLI...'
                : sa818Available
                ? 'sa818 CLI detected'
                : host.mode === 'live-debian'
                ? 'sa818 CLI not found (install sa818 package)'
                : 'Workbench preview'}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void scanSerialPorts()}
              disabled={scanningPorts}
              className="inline-flex items-center gap-1.5 rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-1.5 text-xs font-medium text-[#CBD5E1] hover:border-[#38BDF8] disabled:opacity-50 whitespace-nowrap cursor-pointer"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${scanningPorts ? 'animate-spin' : ''}`} />
              <span>{scanningPorts ? 'Scanning Ports...' : 'Scan Serial Ports'}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setRaspiSetupResult(null);
                setShowRaspiModal(true);
              }}
              disabled={applyingRaspiUart || programming}
              className="inline-flex items-center gap-1.5 rounded-md border border-[#22C55E]/40 bg-[#0D2118] px-3 py-1.5 text-xs font-medium text-[#BBF7D0] hover:border-[#22C55E] disabled:opacity-50 whitespace-nowrap cursor-pointer"
            >
              <Cpu className="h-3.5 w-3.5 text-[#22C55E]" />
              <span>Add SA818 to RasPi</span>
            </button>
            <button
              type="button"
              onClick={handleStartAddNew}
              disabled={saving || programming}
              className="inline-flex items-center gap-1.5 rounded-md bg-[#0284C7] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[#0369A1] disabled:opacity-50 whitespace-nowrap cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Add SA818 Radio</span>
            </button>
          </div>
        </div>

        {raspiSetupResult && (
          <div
            className={`border-b px-5 py-3 text-xs space-y-1.5 ${
              raspiSetupResult.ok
                ? raspiSetupResult.rebootScheduled
                  ? 'border-[#F59E0B]/30 bg-[#241B0D] text-[#FDE68A]'
                  : 'border-[#16A34A]/30 bg-[#0D2118] text-[#BBF7D0]'
                : 'border-[#DC2626]/30 bg-[#261114] text-[#FCA5A5]'
            }`}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="font-medium">{raspiSetupResult.message}</div>
              <button
                type="button"
                onClick={() => setRaspiSetupResult(null)}
                className="text-current opacity-70 hover:opacity-100 cursor-pointer"
                aria-label="Dismiss Raspberry Pi UART setup notice"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
            {raspiSetupResult.changes && raspiSetupResult.changes.length > 0 && (
              <ul className="list-disc pl-4 font-mono text-[11px] opacity-90 space-y-0.5">
                {raspiSetupResult.changes.map((item, idx) => (
                  <li key={`${idx}-${item.slice(0, 24)}`}>{item}</li>
                ))}
              </ul>
            )}
          </div>
        )}

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#222B38] bg-[#0E131A] font-mono text-[11px] uppercase tracking-wider text-[#64748B]">
                <th className="px-4 py-2.5 font-medium">Radio</th>
                <th className="px-4 py-2.5 font-medium">Frequency</th>
                <th className="px-4 py-2.5 font-medium">PL Tone</th>
                <th className="px-4 py-2.5 font-medium">Serial Port</th>
                <th className="px-4 py-2.5 font-medium">ASL Node</th>
                <th className="px-4 py-2.5 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1E2734] text-xs">
              {radios.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-5 py-6 text-center text-[#94A3B8]">
                    No SA818 radios saved yet. Configure the form below and click{' '}
                    <span className="font-medium text-[#EEF2F6]">Add Radio</span> to add your first
                    SA818 / SHARI transceiver.
                  </td>
                </tr>
              ) : (
                radios.map((radio) => {
                  const isSelected = !isAddingNew && selectedRadio?.id === radio.id;
                  const rowTx = computeTxFrequency(radio.rxFrequency, radio.offset);
                  const isSimplex = Math.abs(Number(radio.offset)) < 0.0001;
                  const matchedNode = radio.aslNodeNumber
                    ? aslNodeMap.get(radio.aslNodeNumber)
                    : undefined;
                  const portDetected = detectedPortSet.has(radio.port);
                  const isRowProgramming = programmingId === radio.id;

                  return (
                    <tr
                      key={radio.id}
                      onClick={() => handleSelectRadio(radio)}
                      className={`transition-colors cursor-pointer ${
                        isSelected
                          ? 'bg-[#16202C] border-l-2 border-l-[#38BDF8]'
                          : 'hover:bg-[#141B24]'
                      }`}
                    >
                      <td className="px-4 py-3 align-middle">
                        <div className="font-medium text-[#EEF2F6]">{radio.label}</div>
                        <div className="font-mono text-[11px] text-[#64748B]">
                          {radio.band} · {radio.bandwidth === 0 ? '12.5 kHz' : '25 kHz'}
                          {radio.firmwareVersion ? ` · ${radio.firmwareVersion}` : ''}
                        </div>
                      </td>
                      <td className="px-4 py-3 align-middle font-mono tabular-nums">
                        <div className="text-[#EEF2F6]">{radio.rxFrequency} MHz</div>
                        <div className="text-[11px] text-[#94A3B8]">
                          {isSimplex
                            ? 'Simplex'
                            : `TX ${rowTx.txLabel} (${Number(radio.offset) > 0 ? '+' : ''}${radio.offset})`}
                        </div>
                      </td>
                      <td className="px-4 py-3 align-middle font-mono text-[#CBD5E1] tabular-nums">
                        {formatPlToneSummary(radio)}
                      </td>
                      <td className="px-4 py-3 align-middle font-mono">
                        <div className="text-[#EEF2F6]">{radio.port}</div>
                        <div className="text-[11px] text-[#94A3B8] tabular-nums">
                          {radio.speed} bps
                          {ports.length > 0 && (
                            <span
                              className={
                                portDetected ? 'ml-1.5 text-[#22C55E]' : 'ml-1.5 text-[#64748B]'
                              }
                            >
                              · {portDetected ? 'Detected' : 'Not present'}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-3 align-middle font-mono">
                        {radio.aslNodeNumber ? (
                          <>
                            <div className="text-[#38BDF8] tabular-nums">
                              Node {radio.aslNodeNumber}
                            </div>
                            <div className="text-[11px] text-[#94A3B8]">
                              {matchedNode
                                ? `${
                                    matchedNode.rxChannel === 'simpleusb'
                                      ? 'SimpleUSB'
                                      : matchedNode.rxChannel === 'usbradio'
                                      ? 'USBRadio'
                                      : matchedNode.rxChannel === 'dahdi-pseudo'
                                      ? 'DAHDI Pseudo'
                                      : 'USRP'
                                  }${matchedNode.label ? ` · ${matchedNode.label}` : ''}`
                                : 'Custom ASL Node'}
                            </div>
                          </>
                        ) : (
                          <span className="text-[#64748B]">Unassigned</span>
                        )}
                      </td>
                      <td
                        className="px-4 py-3 align-middle text-right whitespace-nowrap"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleSelectRadio(radio)}
                            className={`rounded border px-2.5 py-1 text-[11px] font-medium cursor-pointer ${
                              isSelected
                                ? 'border-[#38BDF8] bg-[#17202D] text-[#38BDF8]'
                                : 'border-[#222B38] bg-[#0B0F14] text-[#CBD5E1] hover:border-[#38BDF8]'
                            }`}
                          >
                            {isSelected ? 'Editing' : 'Edit'}
                          </button>
                          <button
                            type="button"
                            disabled={programming || checkingVersion}
                            onClick={() => void handleProgramRowRadio(radio)}
                            className="inline-flex items-center gap-1 rounded border border-[#0284C7]/60 bg-[#0C2438] px-2.5 py-1 text-[11px] font-medium text-[#38BDF8] hover:border-[#38BDF8] disabled:opacity-40 cursor-pointer"
                          >
                            <Radio
                              className={`h-3 w-3 ${isRowProgramming ? 'animate-pulse' : ''}`}
                            />
                            <span>{isRowProgramming ? 'Programming...' : 'Program'}</span>
                          </button>
                          {confirmDeleteId === radio.id ? (
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                disabled={deletingId === radio.id}
                                onClick={() => void handleDelete(radio.id)}
                                className="rounded border border-[#DC2626] bg-[#261114] px-2 py-1 text-[11px] font-medium text-[#FCA5A5] hover:bg-[#DC2626]/30 disabled:opacity-50 cursor-pointer"
                              >
                                {deletingId === radio.id ? '...' : 'Confirm'}
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(null)}
                                className="rounded border border-[#222B38] bg-[#0B0F14] px-1.5 py-1 text-[11px] text-[#94A3B8] hover:text-[#EEF2F6] cursor-pointer"
                                aria-label="Cancel delete"
                              >
                                <X className="h-3 w-3" />
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              disabled={programming}
                              onClick={() => setConfirmDeleteId(radio.id)}
                              title={`Delete ${radio.label}`}
                              aria-label={`Delete ${radio.label}`}
                              className="rounded border border-[#222B38] bg-[#0B0F14] p-1.5 text-[#94A3B8] hover:border-[#EF4444] hover:text-[#FCA5A5] disabled:opacity-40 cursor-pointer"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Active Radio Programmer Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-md border border-[#222B38] bg-[#11161D] px-5 py-4">
        <div>
          <h3 className="text-sm font-semibold text-[#EEF2F6]">
            {isAddingNew
              ? 'New SA818 Radio Profile'
              : `Editing: ${selectedRadio?.label ?? draft.label}`}
          </h3>
          <p className="mt-0.5 text-xs text-[#94A3B8]">
            Graphical programmer modeled on{' '}
            <span className="font-mono text-[#CBD5E1]">sa818-menu</span> using the ASL3{' '}
            <span className="font-mono text-[#CBD5E1]">sa818</span> CLI utility.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isAddingNew && radios.length > 0 && (
            <button
              type="button"
              onClick={handleCancelAddNew}
              disabled={saving || programming}
              className="inline-flex items-center gap-1.5 rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 text-xs font-medium text-[#94A3B8] hover:text-[#EEF2F6] disabled:opacity-40 whitespace-nowrap cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
              <span>Cancel</span>
            </button>
          )}
          {!isAddingNew && isDirty && (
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
            <span>
              {saving ? 'Saving...' : isAddingNew ? 'Add Radio' : 'Save Settings'}
            </span>
          </button>
          <button
            type="button"
            onClick={() => void handleProgramEditorRadio()}
            disabled={programming || checkingVersion || Boolean(validationError)}
            className="inline-flex items-center gap-1.5 rounded-md bg-[#0284C7] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#0369A1] disabled:opacity-50 whitespace-nowrap cursor-pointer"
          >
            <Radio className={`h-3.5 w-3.5 ${programming ? 'animate-pulse' : ''}`} />
            <span>
              {programming
                ? 'Programming SA818...'
                : isAddingNew
                ? 'Add & Program SA818'
                : 'Program SA818 Radio'}
            </span>
          </button>
        </div>
      </div>

      {/* Write-Only Notice */}
      <div className="flex flex-wrap items-start justify-between gap-3 rounded-md border border-[#222B38] bg-[#0E141C] px-4 py-3 text-xs text-[#94A3B8]">
        <div className="flex items-start gap-2.5 min-w-0">
          <Cpu className="mt-0.5 h-4 w-4 shrink-0 text-[#38BDF8]" />
          <div>
            <span className="font-medium text-[#EEF2F6]">SA818 modules are write-only:</span>{' '}
            The NiceRF SA818-V / SA818-U transceiver cannot be read back over UART. Saved profiles
            in the table above represent the exact configuration written to each module.
          </div>
        </div>
        {selectedRadio?.lastProgrammedAt && !isAddingNew && (
          <span className="font-mono text-[11px] text-[#CBD5E1] shrink-0">
            Last programmed: {new Date(selectedRadio.lastProgrammedAt).toLocaleString()}
          </span>
        )}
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
          {/* Radio Identity & Serial Connection Card */}
          <section className="rounded-md border border-[#222B38] bg-[#11161D] p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1E2734] pb-3">
              <div className="flex items-center gap-2">
                <Usb className="h-4 w-4 text-[#38BDF8]" />
                <h3 className="text-sm font-semibold text-[#EEF2F6]">
                  Radio Identity, ASL Node &amp; Serial Interface
                </h3>
              </div>
              <div className="flex items-center gap-2">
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

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="block text-xs text-[#94A3B8]">Radio Name / Label</label>
                <input
                  type="text"
                  value={draft.label}
                  onChange={(e) => updateDraft({ label: e.target.value.slice(0, 48) })}
                  placeholder="e.g. SHARI UHF Node 1999"
                  className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs text-[#94A3B8]">Associated ASL Node</label>
                <select
                  value={
                    useCustomAslNode
                      ? '__custom__'
                      : draft.aslNodeNumber && aslNodeMap.has(draft.aslNodeNumber)
                      ? draft.aslNodeNumber
                      : draft.aslNodeNumber
                      ? '__custom__'
                      : ''
                  }
                  onChange={(e) => {
                    const val = e.target.value;
                    if (val === '__custom__') {
                      setUseCustomAslNode(true);
                    } else {
                      setUseCustomAslNode(false);
                      updateDraft({ aslNodeNumber: val });
                    }
                  }}
                  className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                >
                  <option value="">Unassigned</option>
                  {aslNodes.map((node) => (
                    <option key={node.nodeNumber} value={node.nodeNumber}>
                      Node {node.nodeNumber} —{' '}
                      {node.rxChannel === 'simpleusb'
                        ? 'SimpleUSB (SHARI)'
                        : node.rxChannel === 'usbradio'
                        ? 'USBRadio'
                        : node.rxChannel === 'dahdi-pseudo'
                        ? 'DAHDI Pseudo'
                        : 'USRP'}
                      {node.label ? ` (${node.label})` : ''}
                    </option>
                  ))}
                  <option value="__custom__">Custom ASL Node Number...</option>
                </select>
                {(useCustomAslNode ||
                  (draft.aslNodeNumber && !aslNodeMap.has(draft.aslNodeNumber))) && (
                  <input
                    type="text"
                    value={draft.aslNodeNumber}
                    onChange={(e) =>
                      updateDraft({
                        aslNodeNumber: e.target.value.replace(/[^0-9]/g, '').slice(0, 7),
                      })
                    }
                    placeholder="Enter ASL node # (e.g. 1999)"
                    className="mt-2 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] tabular-nums focus:border-[#38BDF8] focus:outline-none"
                  />
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div className="sm:col-span-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="block text-xs text-[#94A3B8]">
                    Detected Serial Port (USB-Serial &amp; Raspberry Pi GPIO UART)
                  </label>
                  <span className="font-mono text-[10.5px] text-[#64748B] tabular-nums">
                    {usbPorts.length} USB · {gpioUartPorts.length} GPIO/UART
                    {lastScannedAt ? ` · ${lastScannedAt}` : ''}
                  </span>
                </div>
                <select
                  value={draft.port}
                  onChange={(e) => updateDraft({ port: e.target.value })}
                  className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                >
                  {usbPorts.length > 0 && (
                    <optgroup label="USB-to-Serial Adapters (/dev/ttyUSB*, /dev/ttyACM*)">
                      {usbPorts.map((p) => (
                        <option key={p.path} value={p.path}>
                          {p.label}
                        </option>
                      ))}
                    </optgroup>
                  )}
                  {gpioUartPorts.length > 0 && (
                    <optgroup label="Raspberry Pi GPIO / Hardware UART (/dev/serial0, /dev/ttyAMA*, /dev/ttyS0)">
                      {gpioUartPorts.map((p) => (
                        <option key={p.path} value={p.path}>
                          {p.label}
                        </option>
                      ))}
                    </optgroup>
                  )}
                  {hasCustomConfiguredPort && (
                    <optgroup label="Configured / Manual Device">
                      <option value={draft.port}>{draft.port} (Configured)</option>
                    </optgroup>
                  )}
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

            {/* Scanned Ports Quick-Select List */}
            {ports.length > 0 ? (
              <div className="rounded-md border border-[#1E2734] bg-[#0B0F14] p-3 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <span className="font-medium text-[#CBD5E1]">
                    Detected Serial Devices{piModel ? ` · ${piModel}` : ''}
                  </span>
                  <button
                    type="button"
                    onClick={() => void scanSerialPorts()}
                    disabled={scanningPorts}
                    className="inline-flex items-center gap-1 font-mono text-[11px] text-[#38BDF8] hover:text-[#7DD3FC] disabled:opacity-50 cursor-pointer"
                  >
                    <RefreshCw className={`h-3 w-3 ${scanningPorts ? 'animate-spin' : ''}`} />
                    <span>{scanningPorts ? 'Scanning...' : 'Rescan'}</span>
                  </button>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {ports.map((p) => {
                    const active = draft.port === p.path;
                    const isGpio = p.kind === 'gpio-uart' || p.kind === 'hardware-serial';
                    return (
                      <button
                        key={p.path}
                        type="button"
                        onClick={() => updateDraft({ port: p.path })}
                        title={p.label}
                        className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 font-mono text-[11px] transition-colors cursor-pointer ${
                          active
                            ? 'border-[#38BDF8] bg-[#0C2438] text-[#EEF2F6]'
                            : 'border-[#222B38] bg-[#11161D] text-[#CBD5E1] hover:border-[#334155]'
                        }`}
                      >
                        <span
                          className={`text-[10px] font-semibold uppercase ${
                            isGpio ? 'text-[#22C55E]' : 'text-[#38BDF8]'
                          }`}
                        >
                          {isGpio ? 'GPIO UART' : 'USB'}
                        </span>
                        <span>{p.path}</span>
                        {p.target && p.path.startsWith('/dev/serial') && (
                          <span className="text-[10px] text-[#64748B]">→ {p.target.replace('/dev/', '')}</span>
                        )}
                        {p.consoleConflict && (
                          <span className="text-[10px] text-[#F59E0B]">!Console</span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : (
              <div className="rounded-md border border-[#1E2734] bg-[#0B0F14] px-3 py-2.5 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <span className="text-[#94A3B8]">
                    Quick-pick common Raspberry Pi GPIO UART &amp; USB paths:
                  </span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {[
                    { path: '/dev/serial0', tag: 'GPIO UART' },
                    { path: '/dev/ttyAMA0', tag: 'GPIO UART' },
                    { path: '/dev/ttyS0', tag: 'GPIO UART' },
                    { path: '/dev/ttyUSB0', tag: 'USB' },
                    { path: '/dev/ttyACM0', tag: 'USB' },
                  ].map((preset) => (
                    <button
                      key={preset.path}
                      type="button"
                      onClick={() => updateDraft({ port: preset.path })}
                      className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 font-mono text-[11px] transition-colors cursor-pointer ${
                        draft.port === preset.path
                          ? 'border-[#38BDF8] bg-[#0C2438] text-[#EEF2F6]'
                          : 'border-[#222B38] bg-[#11161D] text-[#94A3B8] hover:border-[#334155] hover:text-[#EEF2F6]'
                      }`}
                    >
                      <span
                        className={`text-[10px] font-semibold uppercase ${
                          preset.tag === 'GPIO UART' ? 'text-[#22C55E]' : 'text-[#38BDF8]'
                        }`}
                      >
                        {preset.tag}
                      </span>
                      <span>{preset.path}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {selectedDetectedPort?.consoleConflict && (
              <div className="flex items-start gap-2 rounded-md border border-[#F59E0B]/40 bg-[#241B0D] px-3 py-2 text-xs text-[#FDE68A]">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#F59E0B]" />
                <div>
                  <span className="font-semibold">Serial Console Conflict on {selectedDetectedPort.path}:</span>{' '}
                  Linux kernel boot arguments currently bind a serial console to this GPIO UART. Run{' '}
                  <span className="font-mono text-[#FEF3C7]">sudo raspi-config</span> →{' '}
                  <span className="font-medium">Interface Options → Serial Port</span>, disable the login shell over serial, keep serial hardware enabled, and reboot so the SA818 module has exclusive UART access.
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 items-end">
              <div>
                <label className="block text-xs text-[#94A3B8]">
                  Manual Device Path Override
                </label>
                <input
                  type="text"
                  value={draft.port}
                  onChange={(e) => updateDraft({ port: e.target.value.trim() })}
                  placeholder="/dev/serial0, /dev/ttyAMA0, /dev/ttyS0, or /dev/ttyUSB0"
                  className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                />
              </div>
              <div className="rounded-md border border-[#1E2734] bg-[#0B0F14] px-3 py-2 font-mono text-[11px] text-[#94A3B8]">
                <span className="text-[#64748B]">Detected Firmware: </span>
                <span className={activeFirmware ? 'text-[#22C55E]' : 'text-[#CBD5E1]'}>
                  {activeFirmware ?? 'Not queried yet'}
                </span>
              </div>
            </div>

            {portsMessage && (
              <div className="font-mono text-[11px] text-[#94A3B8]">
                {portsMessage}
                {isRaspberryPi && gpioUartPorts.length === 0
                  ? ' (Ensure enable_uart=1 or dtparam=uart0=on on Pi 5 is set in /boot/firmware/config.txt.)'
                  : ''}
              </div>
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
                For <span className="font-mono text-[#CBD5E1]">Raspberry Pi GPIO Header / SHARI PiHat</span>{' '}
                (Pins 8 TXD / 10 RXD), select{' '}
                <span className="font-mono text-[#CBD5E1]">/dev/serial0</span>,{' '}
                <span className="font-mono text-[#CBD5E1]">/dev/ttyAMA0</span>, or{' '}
                <span className="font-mono text-[#CBD5E1]">/dev/ttyS0</span> (disable the serial
                login shell in <span className="font-mono text-[#CBD5E1]">raspi-config</span> while
                keeping hardware serial enabled; on Pi 5 set{' '}
                <span className="font-mono text-[#CBD5E1]">dtparam=uart0=on</span>). For USB models
                (<span className="font-mono text-[#CBD5E1]">SHARI Pi3U / Pi4U</span>), select{' '}
                <span className="font-mono text-[#CBD5E1]">/dev/ttyUSB0</span> or{' '}
                <span className="font-mono text-[#CBD5E1]">/dev/ttyACM0</span>.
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

      {/* Add SA818 to RasPi Confirmation Modal */}
      {showRaspiModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="raspi-uart-modal-title"
        >
          <div className="w-full max-w-lg rounded-md border border-[#222B38] bg-[#11161D] shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between gap-3 border-b border-[#222B38] px-5 py-3.5">
              <div className="flex items-center gap-2">
                <AlertTriangle className="h-4 w-4 text-[#F59E0B]" />
                <h3
                  id="raspi-uart-modal-title"
                  className="text-sm font-semibold text-[#EEF2F6]"
                >
                  Configure Raspberry Pi GPIO UART for SA818
                </h3>
              </div>
              <button
                type="button"
                disabled={applyingRaspiUart}
                onClick={() => setShowRaspiModal(false)}
                className="text-[#64748B] hover:text-[#EEF2F6] disabled:opacity-40 cursor-pointer"
                aria-label="Close modal"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="p-5 space-y-3.5 text-xs text-[#CBD5E1]">
              <div className="rounded-md border border-[#F59E0B]/40 bg-[#241B0D] px-3.5 py-2.5 text-[#FDE68A]">
                <span className="font-semibold">System Reboot Required:</span> Configuring the
                Raspberry Pi GPIO hardware UART for an SA818 radio module requires a system reboot
                to take effect. Active AllStarLink, DVSwitch, and WebUI sessions will briefly
                disconnect while the Raspberry Pi restarts.
              </div>

              <div className="space-y-1.5">
                <div className="font-medium text-[#EEF2F6]">
                  Selecting Continue will apply the following changes:
                </div>
                <ul className="list-disc pl-4 space-y-1 text-[11.5px] text-[#94A3B8]">
                  <li>
                    Enable hardware UART (<span className="font-mono text-[#CBD5E1]">enable_uart=1</span>
                    , plus <span className="font-mono text-[#CBD5E1]">dtparam=uart0=on</span> on
                    Raspberry Pi 5) in <span className="font-mono text-[#CBD5E1]">config.txt</span>{' '}
                    with a timestamped backup.
                  </li>
                  <li>
                    Disable the Linux serial login console in{' '}
                    <span className="font-mono text-[#CBD5E1]">cmdline.txt</span> and stop{' '}
                    <span className="font-mono text-[#CBD5E1]">serial-getty</span> so{' '}
                    <span className="font-mono text-[#CBD5E1]">/dev/serial0</span> /{' '}
                    <span className="font-mono text-[#CBD5E1]">/dev/ttyAMA0</span> /{' '}
                    <span className="font-mono text-[#CBD5E1]">/dev/ttyS0</span> is dedicated to
                    your SA818 module.
                  </li>
                  <li>Reboot the Raspberry Pi automatically so the UART becomes ready.</li>
                </ul>
              </div>

              {raspiSetupResult && !raspiSetupResult.ok && (
                <div className="rounded-md border border-[#DC2626]/40 bg-[#261114] px-3 py-2 text-[#FCA5A5]">
                  {raspiSetupResult.message}
                </div>
              )}
            </div>

            <div className="flex items-center justify-end gap-2 border-t border-[#222B38] bg-[#0E131A] px-5 py-3">
              <button
                type="button"
                disabled={applyingRaspiUart}
                onClick={() => setShowRaspiModal(false)}
                className="rounded-md border border-[#222B38] bg-[#0B0F14] px-3.5 py-1.5 text-xs font-medium text-[#CBD5E1] hover:border-[#334155] disabled:opacity-40 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={applyingRaspiUart}
                onClick={() => void handleConfirmRaspiUartSetup()}
                className="inline-flex items-center gap-1.5 rounded-md bg-[#0284C7] px-4 py-1.5 text-xs font-medium text-white hover:bg-[#0369A1] disabled:opacity-50 cursor-pointer"
              >
                {applyingRaspiUart ? (
                  <>
                    <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                    <span>Configuring UART...</span>
                  </>
                ) : (
                  <span>Continue</span>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
