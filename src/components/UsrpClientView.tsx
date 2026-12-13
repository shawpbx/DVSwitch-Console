import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ExternalLink,
  Headphones,
  Lock,
  Mic,
  MicOff,
  Plus,
  Power,
  Radio,
  RefreshCw,
  Search,
  Settings,
  ShieldAlert,
  Shuffle,
  Square,
  Trash2,
  Volume2,
  VolumeX,
  Wifi,
  X,
} from 'lucide-react';
import { authFetch } from '../lib/auth';
import {
  createBoostedPlaybackChain,
  createGestureAudioContext,
  startBrowserMicCapture,
  type BrowserMicCaptureHandle,
  type PlaybackChain,
} from '../lib/browserMicCapture';
import {
  WEB_PYUC_DEFAULT_VOCODER_PORT,
  WEB_PYUC_INSTANCE_SLUG,
  WEB_PYUC_SERVICE_GROUP_META,
  WEB_PYUC_USRP_RX_PORT,
  WEB_PYUC_USRP_TX_PORT,
  resolveWebPyucDmrId,
  resolveWebPyucFrequencies,
  resolveWebPyucRepeaterId,
} from '../lib/generators';
import type {
  AllStarConfig,
  AudioStreamTelemetry,
  BridgeConfig,
  HeardEntry,
  StationIdentity,
  TlsStatusInfo,
  WebPyucConfig,
  WebPyucMode,
  WebPyucServiceGroupStatus,
} from '../types/dvswitch';

// ============================================================================
// Types mirrored from /api/web-pyuc/events (standalone Web pyUC engine)
// ============================================================================

type DigitalTabMode = 'DMR' | 'YSF' | 'P25' | 'NXDN' | 'DSTAR';
type TransceiverState = 'standby' | 'rx' | 'tx';
type BmStatus = 'offline' | 'connecting' | 'connected' | 'auth_failed';
type TunePhase = 'idle' | 'starting' | 'connecting_bm' | 'linking' | 'linked' | 'error';

interface WebPyucActiveCall {
  callsign: string | null;
  dmrId: string | null;
  operator: string | null;
  talkgroup: string;
  slot: 1 | 2;
  mode: WebPyucMode;
  durationSec: number;
}

interface WebPyucLiveSnapshot {
  transceiverState: TransceiverState;
  rxDb: number;
  txDb: number;
  waveform: number[];
  activeCall: WebPyucActiveCall | null;
  bmStatus: BmStatus;
  bmDetail: string;
  tunePhase: TunePhase;
  tuneMessage: string;
  udpBoundPort: number | null;
  udpTargetPort: number;
  rxPacketCount: number;
  txPacketCount: number;
  serviceGroup: WebPyucServiceGroupStatus;
  webPyuc: WebPyucConfig;
  lastHeard: HeardEntry[];
  updatedAt: number;
}

export interface UsrpClientViewProps {
  station: StationIdentity;
  bridges: BridgeConfig[];
  allstar: AllStarConfig;
  webPyuc?: WebPyucConfig;
  streams: AudioStreamTelemetry[];
  heard: HeardEntry[];
  isLiveHost: boolean;
  tls?: TlsStatusInfo;
  onWebPyucUpdated: (updated: WebPyucConfig) => void;
  onNotice: (message: string) => void;
  onOpenHttpsSettings?: () => void;
  onOpenServices?: () => void;
  onOpenAslConfig?: () => void;
  onRefreshSnapshot?: () => void | Promise<void>;
}

interface TalkgroupPreset {
  tg: string;
  label: string;
  custom?: boolean;
}

const DIGITAL_MODES: DigitalTabMode[] = ['DMR', 'YSF', 'P25', 'NXDN', 'DSTAR'];

const MODE_LABELS: Record<DigitalTabMode, string> = {
  DMR: 'DMR',
  YSF: 'YSF',
  P25: 'P25',
  NXDN: 'NXDN',
  DSTAR: 'D-STAR',
};

const UNLINK_SPEC_BY_MODE: Record<
  DigitalTabMode,
  { tg: string; buttonLabel: string; statusLabel: string }
> = {
  DMR: { tg: '4000', buttonLabel: 'Unlink (4000)', statusLabel: 'Unlinked (TG 4000)' },
  YSF: { tg: 'unlink', buttonLabel: 'Unlink', statusLabel: 'Unlinked' },
  P25: { tg: '9999', buttonLabel: 'Unlink (9999)', statusLabel: 'Unlinked (TG 9999)' },
  NXDN: { tg: '9999', buttonLabel: 'Unlink (9999)', statusLabel: 'Unlinked (TG 9999)' },
  DSTAR: { tg: 'U', buttonLabel: 'Unlink (U)', statusLabel: 'Unlinked (U)' },
};

function isUnlinkedTarget(mode: DigitalTabMode, tg: string): boolean {
  const clean = (tg || '').trim().toLowerCase();
  if (!clean || clean === 'unlink' || clean === 'disconnect') return true;
  if (mode === 'DMR' && clean === '4000') return true;
  if ((mode === 'P25' || mode === 'NXDN') && clean === '9999') return true;
  if (mode === 'DSTAR' && clean === 'u') return true;
  return false;
}

const DEFAULT_PRESETS: Record<DigitalTabMode, TalkgroupPreset[]> = {
  DMR: [
    { tg: '4000', label: 'Unlink' },
    { tg: '91', label: 'Worldwide' },
    { tg: '3100', label: 'USA Nationwide' },
    { tg: '3106', label: 'California' },
    { tg: '93', label: 'North America' },
    { tg: '9990', label: 'Parrot Echo' },
  ],
  YSF: [
    { tg: 'unlink', label: 'Unlink' },
    { tg: 'ysf.americalink.net:42000', label: 'AmericaLink' },
    { tg: '21493', label: 'US America-Link' },
    { tg: '89604', label: 'US Parrot' },
  ],
  P25: [
    { tg: '9999', label: 'Unlink' },
    { tg: '10200', label: 'WW Reflector' },
    { tg: '10100', label: 'North America' },
    { tg: '10', label: 'Parrot' },
  ],
  NXDN: [
    { tg: '9999', label: 'Unlink' },
    { tg: '65000', label: 'WW NXDN' },
    { tg: '10', label: 'Parrot' },
  ],
  DSTAR: [
    { tg: 'U', label: 'Unlink' },
    { tg: 'REF001C', label: 'REF001C Mega' },
    { tg: 'REF030C', label: 'REF030C US' },
    { tg: 'XRF001C', label: 'XRF001C' },
  ],
};

const CUSTOM_PRESETS_KEY = 'dvswitch.webPyuc.customPresets.v2';
const AUDIO_PREFS_KEY = 'dvswitch.webPyuc.audioPrefs.v2';

function normalizeMode(mode?: string): DigitalTabMode {
  const upper = (mode || 'DMR').toUpperCase();
  if (upper === 'YSF' || upper === 'P25' || upper === 'NXDN' || upper === 'DSTAR') {
    return upper;
  }
  return 'DMR';
}

function loadCustomPresets(): Record<DigitalTabMode, TalkgroupPreset[]> {
  try {
    const raw = localStorage.getItem(CUSTOM_PRESETS_KEY);
    if (!raw) return { DMR: [], YSF: [], P25: [], NXDN: [], DSTAR: [] };
    const parsed = JSON.parse(raw) as Partial<Record<DigitalTabMode, TalkgroupPreset[]>>;
    return {
      DMR: Array.isArray(parsed.DMR) ? parsed.DMR : [],
      YSF: Array.isArray(parsed.YSF) ? parsed.YSF : [],
      P25: Array.isArray(parsed.P25) ? parsed.P25 : [],
      NXDN: Array.isArray(parsed.NXDN) ? parsed.NXDN : [],
      DSTAR: Array.isArray(parsed.DSTAR) ? parsed.DSTAR : [],
    };
  } catch {
    return { DMR: [], YSF: [], P25: [], NXDN: [], DSTAR: [] };
  }
}

function saveCustomPresets(presets: Record<DigitalTabMode, TalkgroupPreset[]>) {
  try {
    localStorage.setItem(CUSTOM_PRESETS_KEY, JSON.stringify(presets));
  } catch {
    // Ignore storage quota errors
  }
}

function formatDuration(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
}

function formatClockTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '--:--:--';
  return d.toLocaleTimeString([], { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function formatFrequencyMHz(hz: number): string {
  return (hz / 1_000_000).toFixed(4);
}

function formatShortUnit(unit: string): string {
  const meta = WEB_PYUC_SERVICE_GROUP_META[unit as keyof typeof WEB_PYUC_SERVICE_GROUP_META];
  if (meta) return meta.label;
  return unit.replace(/\.service$/i, '');
}

// ============================================================================
// Isolated 1-second timer components (prevents whole-view re-renders)
// ============================================================================

const InactivityCountdown: React.FC<{
  active: boolean;
  lastActivityAt: string | null;
  timeoutSec: number;
}> = ({ active, lastActivityAt, timeoutSec }) => {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!active || !lastActivityAt) return;
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [active, lastActivityAt]);

  if (!active || !lastActivityAt) {
    return <span className="text-slate-500">Boot-disabled · Auto-stop {Math.round(timeoutSec / 60)}m idle</span>;
  }
  const elapsed = Math.max(0, Math.floor((now - new Date(lastActivityAt).getTime()) / 1000));
  const remaining = Math.max(0, timeoutSec - elapsed);
  return (
    <span className="text-slate-400 tabular-nums">
      Auto-stop in <span className="text-slate-200 font-medium">{formatDuration(remaining)}</span>
    </span>
  );
};

// ============================================================================
// Lightweight Canvas Audio Scope
// ============================================================================

const AudioScopeCanvas: React.FC<{
  waveform: number[];
  state: TransceiverState;
  rxDb: number;
  txDb: number;
}> = ({ waveform, state, rxDb, txDb }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    const rect = canvas.getBoundingClientRect();
    const width = Math.max(240, Math.floor(rect.width));
    const height = Math.max(72, Math.floor(rect.height));

    if (canvas.width !== width * dpr || canvas.height !== height * dpr) {
      canvas.width = width * dpr;
      canvas.height = height * dpr;
    }

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);

    // Subtle baseline & grid lines
    const midY = height / 2;
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.12)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, midY);
    ctx.lineTo(width, midY);
    ctx.moveTo(0, height * 0.25);
    ctx.lineTo(width, height * 0.25);
    ctx.moveTo(0, height * 0.75);
    ctx.lineTo(width, height * 0.75);
    ctx.stroke();

    const strokeColor =
      state === 'tx' ? '#f43f5e' : state === 'rx' ? '#10b981' : '#334155';
    const fillColor =
      state === 'tx'
        ? 'rgba(244, 63, 94, 0.14)'
        : state === 'rx'
          ? 'rgba(16, 185, 129, 0.14)'
          : 'rgba(51, 65, 85, 0.08)';

    const pts = waveform.length > 1 ? waveform : Array(48).fill(0);
    const stepX = width / (pts.length - 1);

    ctx.beginPath();
    pts.forEach((v, i) => {
      const clamped = Math.max(-1, Math.min(1, v));
      const x = i * stepX;
      const y = midY - clamped * (height * 0.42);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.strokeStyle = strokeColor;
    ctx.lineWidth = state === 'standby' ? 1.25 : 2;
    ctx.lineJoin = 'round';
    ctx.stroke();

    // Soft area fill toward baseline
    ctx.lineTo(width, midY);
    ctx.lineTo(0, midY);
    ctx.closePath();
    ctx.fillStyle = fillColor;
    ctx.fill();
  }, [waveform, state]);

  const activeDb = state === 'tx' ? txDb : rxDb;
  const meterPct = Math.max(0, Math.min(100, Math.round(((activeDb + 60) / 60) * 100)));
  const meterBarClass =
    state === 'tx'
      ? 'bg-rose-500'
      : state === 'rx'
        ? 'bg-emerald-500'
        : 'bg-slate-600';

  return (
    <div className="space-y-2">
      <div className="h-[78px] w-full rounded-md bg-[#080C10] border border-[#1E2733] overflow-hidden">
        <canvas ref={canvasRef} className="w-full h-full block" />
      </div>
      <div className="flex items-center gap-3 text-xs text-slate-400">
        <span className="w-12 uppercase tracking-wider text-[11px] font-medium text-slate-500">
          {state === 'tx' ? 'TX Mic' : 'RX AF'}
        </span>
        <div className="flex-1 h-1.5 rounded-full bg-[#151C26] overflow-hidden">
          <div
            className={`h-full transition-all duration-75 ${meterBarClass}`}
            style={{ width: `${state === 'standby' ? 0 : meterPct}%` }}
          />
        </div>
        <span className="w-16 text-right font-mono tabular-nums text-[11px] text-slate-300">
          {state === 'standby' ? '-∞ dB' : `${activeDb.toFixed(1)} dB`}
        </span>
      </div>
    </div>
  );
};

// ============================================================================
// Standalone Settings Modal
// ============================================================================

interface SettingsModalProps {
  open: boolean;
  onClose: () => void;
  station: StationIdentity;
  bridges: BridgeConfig[];
  currentConfig: WebPyucConfig;
  onSaved: (updated: WebPyucConfig, snapshot?: WebPyucLiveSnapshot) => void;
  onNotice: (msg: string) => void;
}

const WebPyucSettingsModal: React.FC<SettingsModalProps> = ({
  open,
  onClose,
  station,
  bridges,
  currentConfig,
  onSaved,
  onNotice,
}) => {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showPassword, setShowPassword] = useState(false);

  const initialFreqs = useMemo(
    () => resolveWebPyucFrequencies(currentConfig, bridges, station),
    [currentConfig, bridges, station]
  );

  const [dmrMasterAddress, setDmrMasterAddress] = useState(currentConfig.dmrMasterAddress);
  const [dmrMasterPort, setDmrMasterPort] = useState(String(currentConfig.dmrMasterPort || 62031));
  const [dmrMasterPassword, setDmrMasterPassword] = useState(currentConfig.dmrMasterPassword || '');
  const [dmrTimeslot, setDmrTimeslot] = useState<1 | 2>(currentConfig.dmrTimeslot === 1 ? 1 : 2);
  const [dmrColorCode, setDmrColorCode] = useState(String(currentConfig.dmrColorCode || 1));
  const [rxFreqMhz, setRxFreqMhz] = useState((initialFreqs.rxFrequency / 1_000_000).toFixed(4));
  const [txFreqMhz, setTxFreqMhz] = useState((initialFreqs.txFrequency / 1_000_000).toFixed(4));
  const [usrpRxPort, setUsrpRxPort] = useState(String(currentConfig.usrpRxPort || WEB_PYUC_USRP_RX_PORT));
  const [usrpTxPort, setUsrpTxPort] = useState(String(currentConfig.usrpTxPort || WEB_PYUC_USRP_TX_PORT));
  const [vocoderPort, setVocoderPort] = useState(String(currentConfig.vocoderPort || WEB_PYUC_DEFAULT_VOCODER_PORT));
  const [callsignOverride, setCallsignOverride] = useState(currentConfig.callsignOverride || '');
  const [dmrIdOverride, setDmrIdOverride] = useState(currentConfig.dmrIdOverride || '');
  const [rxAudioGain, setRxAudioGain] = useState(String(currentConfig.rxAudioGain ?? 0));
  const [txAudioGain, setTxAudioGain] = useState(String(currentConfig.txAudioGain ?? 0));

  useEffect(() => {
    if (!open) return;
    setError(null);
    const freqs = resolveWebPyucFrequencies(currentConfig, bridges, station);
    setDmrMasterAddress(currentConfig.dmrMasterAddress || '3102.master.brandmeister.network');
    setDmrMasterPort(String(currentConfig.dmrMasterPort || 62031));
    setDmrMasterPassword(currentConfig.dmrMasterPassword || '');
    setDmrTimeslot(currentConfig.dmrTimeslot === 1 ? 1 : 2);
    setDmrColorCode(String(currentConfig.dmrColorCode || 1));
    setRxFreqMhz((freqs.rxFrequency / 1_000_000).toFixed(4));
    setTxFreqMhz((freqs.txFrequency / 1_000_000).toFixed(4));
    setUsrpRxPort(String(currentConfig.usrpRxPort || WEB_PYUC_USRP_RX_PORT));
    setUsrpTxPort(String(currentConfig.usrpTxPort || WEB_PYUC_USRP_TX_PORT));
    setVocoderPort(String(currentConfig.vocoderPort || WEB_PYUC_DEFAULT_VOCODER_PORT));
    setCallsignOverride(currentConfig.callsignOverride || '');
    setDmrIdOverride(currentConfig.dmrIdOverride || '');
    setRxAudioGain(String(currentConfig.rxAudioGain ?? 0));
    setTxAudioGain(String(currentConfig.txAudioGain ?? 0));
  }, [open, currentConfig, bridges, station]);

  if (!open) return null;

  const randomizeUniqueFrequencies = () => {
    const used = new Set<number>();
    for (const b of bridges) {
      if (b.rxFrequency) used.add(b.rxFrequency);
      if (b.txFrequency) used.add(b.txFrequency);
    }
    // Pick a clean 12.5 kHz step UHF simplex frequency in 434.0000 – 446.5000 MHz
    for (let attempt = 0; attempt < 100; attempt++) {
      const step = Math.floor(Math.random() * 1000);
      const hz = 434_000_000 + step * 12_500;
      if (!used.has(hz)) {
        const mhz = (hz / 1_000_000).toFixed(4);
        setRxFreqMhz(mhz);
        setTxFreqMhz(mhz);
        return;
      }
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSaving(true);
    try {
      const rxHz = Math.round(parseFloat(rxFreqMhz) * 1_000_000);
      const txHz = Math.round(parseFloat(txFreqMhz) * 1_000_000);
      const res = await authFetch('/api/web-pyuc/config', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          dmrMasterAddress: dmrMasterAddress.trim(),
          dmrMasterPort: Number(dmrMasterPort),
          dmrMasterPassword,
          dmrTimeslot,
          dmrColorCode: Number(dmrColorCode),
          rxFrequency: rxHz,
          txFrequency: txHz,
          usrpRxPort: Number(usrpRxPort),
          usrpTxPort: Number(usrpTxPort),
          vocoderPort: Number(vocoderPort),
          callsignOverride: callsignOverride.trim().toUpperCase(),
          dmrIdOverride: dmrIdOverride.replace(/\D/g, '').slice(0, 7),
          rxAudioGain: Number(rxAudioGain),
          txAudioGain: Number(txAudioGain),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || `Failed to save settings (HTTP ${res.status})`);
        return;
      }
      onSaved(data.webPyuc as WebPyucConfig, data.snapshot as WebPyucLiveSnapshot | undefined);
      onNotice(`Web pyUC @${WEB_PYUC_INSTANCE_SLUG} settings saved.`);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Network error saving settings.');
    } finally {
      setSaving(false);
    }
  };

  const previewDmrId = resolveWebPyucDmrId(station, { ...currentConfig, dmrIdOverride });
  const previewRepeaterId = resolveWebPyucRepeaterId(station, { ...currentConfig, dmrIdOverride });

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="web-pyuc-settings-title"
    >
      <div className="w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-lg bg-[#0F141B] border border-[#222B38] shadow-2xl">
        <div className="flex items-center justify-between px-5 py-4 border-b border-[#222B38]">
          <div>
            <h2 id="web-pyuc-settings-title" className="text-base font-semibold text-slate-100">
              Web pyUC (@{WEB_PYUC_INSTANCE_SLUG}) Settings
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Isolated configuration under /opt/dvswitch/instances/{WEB_PYUC_INSTANCE_SLUG} with Port-Broker-managed md380-emu.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-md text-slate-400 hover:text-slate-200 hover:bg-[#19222E]"
            aria-label="Close settings"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSave} className="p-5 space-y-5">
          {error && (
            <div className="rounded-md bg-rose-500/10 border border-rose-500/30 px-3.5 py-2.5 text-xs text-rose-300">
              {error}
            </div>
          )}

          {/* BrandMeister Network */}
          <div className="space-y-3">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
              BrandMeister / DMR Master
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="sm:col-span-2">
                <label className="block text-xs text-slate-400 mb-1">Master Server</label>
                <input
                  type="text"
                  value={dmrMasterAddress}
                  onChange={(e) => setDmrMasterAddress(e.target.value)}
                  className="w-full rounded-md bg-[#0B0F14] border border-[#222B38] px-3 py-2 text-sm text-slate-100 font-mono focus:outline-none focus:border-cyan-500"
                  placeholder="3102.master.brandmeister.network"
                  required
                />
              </div>
              <div>
                <label className="block text-xs text-slate-400 mb-1">Port</label>
                <input
                  type="number"
                  value={dmrMasterPort}
                  onChange={(e) => setDmrMasterPort(e.target.value)}
                  className="w-full rounded-md bg-[#0B0F14] border border-[#222B38] px-3 py-2 text-sm text-slate-100 font-mono tabular-nums focus:outline-none focus:border-cyan-500"
                  min={1024}
                  max={65535}
                  required
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs text-slate-400 mb-1">Hotspot Password</label>
                <div className="relative">
                  <input
                    type={showPassword ? 'text' : 'password'}
                    value={dmrMasterPassword}
                    onChange={(e) => setDmrMasterPassword(e.target.value)}
                    className="w-full rounded-md bg-[#0B0F14] border border-[#222B38] px-3 py-2 pr-12 text-sm text-slate-100 font-mono focus:outline-none focus:border-cyan-500"
                    placeholder="BrandMeister SelfCare password"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((p) => !p)}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-[11px] text-slate-400 hover:text-slate-200 px-1"
                  >
                    {showPassword ? 'Hide' : 'Show'}
                  </button>
                </div>
              </div>
              <div>
                <label className="block text-xs text-slate-400 mb-1">Timeslot</label>
                <select
                  value={dmrTimeslot}
                  onChange={(e) => setDmrTimeslot(Number(e.target.value) === 1 ? 1 : 2)}
                  className="w-full rounded-md bg-[#0B0F14] border border-[#222B38] px-3 py-2 text-sm text-slate-100 focus:outline-none focus:border-cyan-500"
                >
                  <option value={2}>Slot 2 (Standard)</option>
                  <option value={1}>Slot 1</option>
                </select>
              </div>
              <div>
                <label className="block text-xs text-slate-400 mb-1">Color Code</label>
                <input
                  type="number"
                  value={dmrColorCode}
                  onChange={(e) => setDmrColorCode(e.target.value)}
                  min={1}
                  max={15}
                  className="w-full rounded-md bg-[#0B0F14] border border-[#222B38] px-3 py-2 text-sm text-slate-100 font-mono tabular-nums focus:outline-none focus:border-cyan-500"
                />
              </div>
            </div>
          </div>

          {/* Unique BrandMeister Frequencies */}
          <div className="space-y-3 pt-3 border-t border-[#1C2430]">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                Unique BrandMeister Frequencies (MHz)
              </h3>
              <button
                type="button"
                onClick={randomizeUniqueFrequencies}
                className="inline-flex items-center gap-1.5 text-xs text-cyan-400 hover:text-cyan-300"
              >
                <Shuffle className="w-3.5 h-3.5" />
                Randomize Unique Pair
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs text-slate-400 mb-1">RX Frequency (MHz)</label>
                <input
                  type="number"
                  step="0.0001"
                  value={rxFreqMhz}
                  onChange={(e) => setRxFreqMhz(e.target.value)}
                  className="w-full rounded-md bg-[#0B0F14] border border-[#222B38] px-3 py-2 text-sm text-slate-100 font-mono tabular-nums focus:outline-none focus:border-cyan-500"
                  required
                />
              </div>
              <div>
                <label className="block text-xs text-slate-400 mb-1">TX Frequency (MHz)</label>
                <input
                  type="number"
                  step="0.0001"
                  value={txFreqMhz}
                  onChange={(e) => setTxFreqMhz(e.target.value)}
                  className="w-full rounded-md bg-[#0B0F14] border border-[#222B38] px-3 py-2 text-sm text-slate-100 font-mono tabular-nums focus:outline-none focus:border-cyan-500"
                  required
                />
              </div>
            </div>
          </div>

          {/* Direct Loopback USRP, md380-emu Vocoder & Identity */}
          <div className="space-y-3 pt-3 border-t border-[#1C2430]">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
              Direct USRP, md380-emu Vocoder & Station Identity
            </h3>
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
              <div>
                <label className="block text-xs text-slate-400 mb-1">USRP RX Port</label>
                <input
                  type="number"
                  value={usrpRxPort}
                  onChange={(e) => setUsrpRxPort(e.target.value)}
                  min={1024}
                  max={65535}
                  className="w-full rounded-md bg-[#0B0F14] border border-[#222B38] px-3 py-2 text-sm text-slate-100 font-mono tabular-nums focus:outline-none focus:border-cyan-500"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-400 mb-1">USRP TX Port</label>
                <input
                  type="number"
                  value={usrpTxPort}
                  onChange={(e) => setUsrpTxPort(e.target.value)}
                  min={1024}
                  max={65535}
                  className="w-full rounded-md bg-[#0B0F14] border border-[#222B38] px-3 py-2 text-sm text-slate-100 font-mono tabular-nums focus:outline-none focus:border-cyan-500"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-400 mb-1">md380-emu Port</label>
                <input
                  type="number"
                  value={vocoderPort}
                  onChange={(e) => setVocoderPort(e.target.value)}
                  min={1024}
                  max={65535}
                  placeholder={String(WEB_PYUC_DEFAULT_VOCODER_PORT)}
                  className="w-full rounded-md bg-[#0B0F14] border border-[#222B38] px-3 py-2 text-sm text-slate-100 font-mono tabular-nums focus:outline-none focus:border-cyan-500"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-400 mb-1">Callsign Override</label>
                <input
                  type="text"
                  value={callsignOverride}
                  onChange={(e) => setCallsignOverride(e.target.value.toUpperCase())}
                  placeholder={station.callsign}
                  maxLength={12}
                  className="w-full rounded-md bg-[#0B0F14] border border-[#222B38] px-3 py-2 text-sm text-slate-100 font-mono uppercase focus:outline-none focus:border-cyan-500"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-400 mb-1">7-Digit DMR ID</label>
                <input
                  type="text"
                  value={dmrIdOverride}
                  onChange={(e) => setDmrIdOverride(e.target.value.replace(/\D/g, '').slice(0, 7))}
                  placeholder={station.dmrId}
                  maxLength={7}
                  className="w-full rounded-md bg-[#0B0F14] border border-[#222B38] px-3 py-2 text-sm text-slate-100 font-mono tabular-nums focus:outline-none focus:border-cyan-500"
                />
              </div>
            </div>
            <p className="text-xs text-slate-500 font-mono tabular-nums">
              Resolved DMR ID: {previewDmrId} · BrandMeister Hotspot SSID: {previewRepeaterId} · Port Broker auto-scans 2470–2499 if md380-emu port is busy
            </p>
          </div>

          {/* Analog_Bridge Gains */}
          <div className="space-y-3 pt-3 border-t border-[#1C2430]">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
              Analog_Bridge Audio Levels (dB)
            </h3>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs text-slate-400 mb-1">RX Gain (-18 to +14 dB)</label>
                <input
                  type="number"
                  step="0.5"
                  min={-18}
                  max={14}
                  value={rxAudioGain}
                  onChange={(e) => setRxAudioGain(e.target.value)}
                  className="w-full rounded-md bg-[#0B0F14] border border-[#222B38] px-3 py-2 text-sm text-slate-100 font-mono tabular-nums focus:outline-none focus:border-cyan-500"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-400 mb-1">TX Gain (-18 to +14 dB)</label>
                <input
                  type="number"
                  step="0.5"
                  min={-18}
                  max={14}
                  value={txAudioGain}
                  onChange={(e) => setTxAudioGain(e.target.value)}
                  className="w-full rounded-md bg-[#0B0F14] border border-[#222B38] px-3 py-2 text-sm text-slate-100 font-mono tabular-nums focus:outline-none focus:border-cyan-500"
                />
              </div>
            </div>
          </div>

          <div className="flex items-center justify-end gap-2.5 pt-4 border-t border-[#222B38]">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-2 rounded-md text-xs font-medium text-slate-300 bg-[#151C26] border border-[#263140] hover:bg-[#1C2532]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 rounded-md text-xs font-semibold text-slate-950 bg-cyan-400 hover:bg-cyan-300 disabled:opacity-50"
            >
              {saving ? 'Saving...' : 'Save & Apply'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

// ============================================================================
// Main Standalone Web pyUC Transceiver View
// ============================================================================

export const UsrpClientView: React.FC<UsrpClientViewProps> = ({
  station,
  bridges,
  webPyuc: propWebPyuc,
  isLiveHost,
  tls,
  onWebPyucUpdated,
  onNotice,
  onOpenHttpsSettings,
  onOpenServices,
  onRefreshSnapshot,
}) => {
  // Live state strictly from /api/web-pyuc/events
  const [snapshot, setSnapshot] = useState<WebPyucLiveSnapshot | null>(null);
  const [sseConnected, setSseConnected] = useState(false);

  // Service group & tuning controls
  const [groupBusy, setGroupBusy] = useState<'starting' | 'stopping' | null>(null);
  const [tuneBusy, setTuneBusy] = useState(false);
  const [selectedMode, setSelectedMode] = useState<DigitalTabMode>(() =>
    normalizeMode(propWebPyuc?.activeMode || 'DMR')
  );
  const [tgInput, setTgInput] = useState(propWebPyuc?.activeTalkgroup || '4000');
  const [customPresets, setCustomPresets] = useState<Record<DigitalTabMode, TalkgroupPreset[]>>(() =>
    loadCustomPresets()
  );
  const [addingPreset, setAddingPreset] = useState(false);
  const [newPresetTg, setNewPresetTg] = useState('');
  const [newPresetLabel, setNewPresetLabel] = useState('');

  // Audio playback & mic capture state
  const [speakerEnabled, setSpeakerEnabled] = useState(false);
  const [speakerVolume, setSpeakerVolume] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(AUDIO_PREFS_KEY) || '{}') as { vol?: number };
      return typeof saved.vol === 'number' ? Math.max(0, Math.min(3, saved.vol)) : 1.5;
    } catch {
      return 1.5;
    }
  });
  const [micGain, setMicGain] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(AUDIO_PREFS_KEY) || '{}') as { mic?: number };
      return typeof saved.mic === 'number' ? Math.max(0.25, Math.min(4, saved.mic)) : 1.4;
    } catch {
      return 1.4;
    }
  });
  const [micDevices, setMicDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedMicId, setSelectedMicId] = useState<string>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(AUDIO_PREFS_KEY) || '{}') as { micId?: string };
      return typeof saved.micId === 'string' ? saved.micId : '';
    } catch {
      return '';
    }
  });
  const [pttActive, setPttActive] = useState(false);
  const [pttLatched, setPttLatched] = useState(false);
  const [localTxDb, setLocalTxDb] = useState(-60);
  const [localTxWaveform, setLocalTxWaveform] = useState<number[]>(() => Array(48).fill(0));
  const [audioError, setAudioError] = useState<string | null>(null);

  // QSO log filters & settings modal
  const [logSearch, setLogSearch] = useState('');
  const [logModeFilter, setLogModeFilter] = useState<'ALL' | DigitalTabMode>('ALL');
  const [settingsOpen, setSettingsOpen] = useState(false);

  // Refs for audio pipelines
  const userMutedSpeakerRef = useRef(false);
  const rxAbortRef = useRef<AbortController | null>(null);
  const rxCtxRef = useRef<AudioContext | null>(null);
  const rxChainRef = useRef<PlaybackChain | null>(null);
  const rxNextPlayTimeRef = useRef(0);
  const speakerVolumeRef = useRef(speakerVolume);

  const txActiveRef = useRef(false);
  const txCtxRef = useRef<AudioContext | null>(null);
  const txCaptureRef = useRef<BrowserMicCaptureHandle | null>(null);
  const txQueueRef = useRef<Int16Array[]>([]);
  const txFlushTimerRef = useRef<number | null>(null);
  const txInFlightRef = useRef(false);
  const micGainRef = useRef(micGain);
  const lastConfigSigRef = useRef<string>('');

  const micAvailable = typeof navigator !== 'undefined' && Boolean(navigator.mediaDevices?.getUserMedia);

  useEffect(() => {
    speakerVolumeRef.current = speakerVolume;
    if (rxChainRef.current && !txActiveRef.current) {
      rxChainRef.current.gainNode.gain.value = speakerVolume;
    }
    try {
      localStorage.setItem(
        AUDIO_PREFS_KEY,
        JSON.stringify({ vol: speakerVolume, mic: micGain, micId: selectedMicId })
      );
    } catch {
      // Ignore
    }
  }, [speakerVolume, micGain, selectedMicId]);

  useEffect(() => {
    micGainRef.current = micGain;
  }, [micGain]);

  // --------------------------------------------------------------------------
  // Enumerate microphone devices when secure context allows
  // --------------------------------------------------------------------------
  const refreshMicDevices = useCallback(async () => {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const inputs = devices.filter((d) => d.kind === 'audioinput');
      setMicDevices(inputs);
    } catch {
      // Ignore permission restrictions until first PTT
    }
  }, []);

  useEffect(() => {
    void refreshMicDevices();
  }, [refreshMicDevices]);

  // --------------------------------------------------------------------------
  // Subscribe strictly to /api/web-pyuc/events + initial /api/web-pyuc/status
  // --------------------------------------------------------------------------
  const applyIncomingSnapshot = useCallback(
    (next: WebPyucLiveSnapshot) => {
      setSnapshot(next);
      const cfg = next.webPyuc;
      if (cfg) {
        const sig = JSON.stringify([
          cfg.activeMode,
          cfg.activeTalkgroup,
          cfg.activeTalkgroupLabel,
          cfg.usrpRxPort,
          cfg.usrpTxPort,
          cfg.dmrMasterAddress,
          cfg.dmrTimeslot,
          cfg.rxFrequency,
          cfg.txFrequency,
        ]);
        if (sig !== lastConfigSigRef.current) {
          lastConfigSigRef.current = sig;
          onWebPyucUpdated(cfg);
        }
      }
    },
    [onWebPyucUpdated]
  );

  useEffect(() => {
    let cancelled = false;
    let activeController: AbortController | null = null;
    let reconnectTimer: number | null = null;

    authFetch('/api/web-pyuc/status', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((data: WebPyucLiveSnapshot | null) => {
        if (!cancelled && data) {
          applyIncomingSnapshot(data);
          setSelectedMode(normalizeMode(data.webPyuc?.activeMode));
          if (data.webPyuc?.activeTalkgroup) {
            setTgInput(data.webPyuc.activeTalkgroup);
          }
        }
      })
      .catch(() => undefined);

    const connectSse = async () => {
      if (cancelled) return;
      const controller = new AbortController();
      activeController = controller;

      try {
        const res = await authFetch('/api/web-pyuc/events', {
          headers: { Accept: 'text/event-stream' },
          cache: 'no-store',
          signal: controller.signal,
        });
        if (!res.ok || !res.body) {
          if (!cancelled) setSseConnected(false);
          if (res.status !== 401 && !cancelled) {
            reconnectTimer = window.setTimeout(() => void connectSse(), 2500);
          }
          return;
        }

        if (!cancelled) setSseConnected(true);
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';

        while (!cancelled && !controller.signal.aborted) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });

          let splitIdx = buffer.indexOf('\n\n');
          while (splitIdx !== -1) {
            const rawEvent = buffer.slice(0, splitIdx);
            buffer = buffer.slice(splitIdx + 2);
            const dataLines = rawEvent
              .split(/\r?\n/)
              .filter((line) => line.startsWith('data:'))
              .map((line) => line.slice(5).trimStart());
            if (dataLines.length > 0) {
              try {
                const parsed = JSON.parse(dataLines.join('\n')) as WebPyucLiveSnapshot;
                if (!cancelled) applyIncomingSnapshot(parsed);
              } catch {
                // Ignore malformed SSE payload
              }
            }
            splitIdx = buffer.indexOf('\n\n');
          }
        }
      } catch {
        // Handled by reconnect below unless cancelled
      }

      if (!cancelled) {
        setSseConnected(false);
        reconnectTimer = window.setTimeout(() => void connectSse(), 2000);
      }
    };

    void connectSse();

    return () => {
      cancelled = true;
      if (reconnectTimer !== null) {
        window.clearTimeout(reconnectTimer);
      }
      if (activeController) {
        activeController.abort();
      }
    };
  }, [applyIncomingSnapshot]);

  // --------------------------------------------------------------------------
  // RX Speaker Audio Stream (8 kHz s16le PCM from GET /api/web-pyuc/audio)
  // --------------------------------------------------------------------------
  const stopSpeakerStream = useCallback(() => {
    if (rxAbortRef.current) {
      rxAbortRef.current.abort();
      rxAbortRef.current = null;
    }
    if (rxCtxRef.current) {
      void rxCtxRef.current.close().catch(() => {});
      rxCtxRef.current = null;
      rxChainRef.current = null;
    }
    rxNextPlayTimeRef.current = 0;
    setSpeakerEnabled(false);
  }, []);

  const startSpeakerStream = useCallback(async () => {
    setAudioError(null);
    if (rxAbortRef.current) {
      if (rxCtxRef.current && rxCtxRef.current.state === 'suspended') {
        await rxCtxRef.current.resume().catch(() => {});
      }
      return;
    }

    const ctx = createGestureAudioContext();
    // Unlock Web Audio playback synchronously inside the user gesture across Chrome/Safari/Firefox
    try {
      const unlockBuf = ctx.createBuffer(1, 1, 8000);
      const unlockSrc = ctx.createBufferSource();
      unlockSrc.buffer = unlockBuf;
      unlockSrc.connect(ctx.destination);
      unlockSrc.start(0);
    } catch {
      // Non-fatal unlock helper
    }
    const chain = createBoostedPlaybackChain(ctx, txActiveRef.current ? 0 : speakerVolumeRef.current);
    rxCtxRef.current = ctx;
    rxChainRef.current = chain;
    rxNextPlayTimeRef.current = ctx.currentTime + 0.06;

    const controller = new AbortController();
    rxAbortRef.current = controller;
    setSpeakerEnabled(true);

    try {
      if (ctx.state === 'suspended') {
        await ctx.resume().catch(() => {});
      }
      const res = await authFetch('/api/web-pyuc/audio', {
        signal: controller.signal,
        cache: 'no-store',
      });
      if (!res.ok || !res.body) {
        throw new Error(`RX audio stream unavailable (HTTP ${res.status})`);
      }

      const reader = res.body.getReader();
      let leftover: Uint8Array | null = null;

      while (!controller.signal.aborted) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value || value.length === 0) continue;

        let chunk: Uint8Array;
        if (leftover && leftover.length > 0) {
          chunk = new Uint8Array(leftover.length + value.length);
          chunk.set(leftover, 0);
          chunk.set(value, leftover.length);
          leftover = null;
        } else {
          chunk = value;
        }

        const evenLen = chunk.length - (chunk.length % 2);
        if (evenLen < chunk.length) {
          leftover = chunk.slice(evenLen);
        }
        if (evenLen === 0) continue;

        const sampleCount = evenLen / 2;
        const floatBuf = new Float32Array(sampleCount);
        const view = new DataView(chunk.buffer, chunk.byteOffset, evenLen);
        for (let i = 0; i < sampleCount; i++) {
          floatBuf[i] = view.getInt16(i * 2, true) / 32768;
        }

        if (!rxCtxRef.current || !rxChainRef.current) break;
        if (rxCtxRef.current.state === 'suspended') {
          void rxCtxRef.current.resume().catch(() => {});
        }

        const audioBuf = rxCtxRef.current.createBuffer(1, sampleCount, 8000);
        audioBuf.getChannelData(0).set(floatBuf);
        const src = rxCtxRef.current.createBufferSource();
        src.buffer = audioBuf;
        src.connect(rxChainRef.current.gainNode);

        const now = rxCtxRef.current.currentTime;
        if (rxNextPlayTimeRef.current < now || rxNextPlayTimeRef.current > now + 0.35) {
          rxNextPlayTimeRef.current = now + 0.04;
        }
        src.start(rxNextPlayTimeRef.current);
        rxNextPlayTimeRef.current += audioBuf.duration;
      }
      if (!controller.signal.aborted && !userMutedSpeakerRef.current) {
        // Stream ended cleanly (e.g., reverse-proxy idle timeout) — reopen seamlessly while user wants RX audio on
        rxAbortRef.current = null;
        window.setTimeout(() => {
          if (!userMutedSpeakerRef.current && !rxAbortRef.current) {
            void startSpeakerStream();
          }
        }, 1200);
      }
    } catch (err) {
      if (!controller.signal.aborted) {
        setAudioError(err instanceof Error ? err.message : 'RX audio interrupted');
        stopSpeakerStream();
      }
    }
  }, [stopSpeakerStream]);

  const toggleSpeaker = () => {
    if (speakerEnabled) {
      userMutedSpeakerRef.current = true;
      stopSpeakerStream();
    } else {
      userMutedSpeakerRef.current = false;
      void startSpeakerStream();
    }
  };

  // --------------------------------------------------------------------------
  // Operator Push-To-Talk (POST /api/web-pyuc/tx with X-USRP-PTT: 1 / 0)
  // --------------------------------------------------------------------------
  const flushTxQueue = useCallback(async () => {
    if (txInFlightRef.current || txQueueRef.current.length === 0) return;
    txInFlightRef.current = true;
    try {
      const batch = txQueueRef.current.splice(0, txQueueRef.current.length);
      const totalSamples = batch.reduce((acc, a) => acc + a.length, 0);
      if (totalSamples === 0) return;
      const merged = new Int16Array(totalSamples);
      let offset = 0;
      for (const part of batch) {
        merged.set(part, offset);
        offset += part.length;
      }
      await authFetch('/api/web-pyuc/tx', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/octet-stream',
          'X-USRP-PTT': txActiveRef.current ? '1' : '0',
        },
        body: merged.buffer,
      });
    } catch {
      // Non-fatal network drop during TX
    } finally {
      txInFlightRef.current = false;
    }
  }, []);

  const stopPtt = useCallback(() => {
    if (!txActiveRef.current) return;
    txActiveRef.current = false;
    setPttActive(false);
    setPttLatched(false);
    setLocalTxDb(-60);
    setLocalTxWaveform(Array(48).fill(0));

    if (txFlushTimerRef.current !== null) {
      window.clearInterval(txFlushTimerRef.current);
      txFlushTimerRef.current = null;
    }
    if (txCaptureRef.current) {
      txCaptureRef.current.stop();
      txCaptureRef.current = null;
    }
    if (txCtxRef.current) {
      void txCtxRef.current.close().catch(() => {});
      txCtxRef.current = null;
    }
    txQueueRef.current = [];

    // Restore RX speaker volume
    if (rxChainRef.current) {
      rxChainRef.current.gainNode.gain.value = speakerVolumeRef.current;
    }

    // Explicitly send unkey packet to backend
    void authFetch('/api/web-pyuc/tx', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/octet-stream',
        'X-USRP-PTT': '0',
      },
      body: new ArrayBuffer(0),
    }).catch(() => undefined);
  }, []);

  const startPtt = useCallback(async () => {
    if (txActiveRef.current) return;
    if (!snapshot?.serviceGroup?.active) {
      setAudioError('Start the Web pyUC service group before transmitting.');
      return;
    }
    if (!micAvailable) {
      setAudioError('Microphone access requires HTTPS on LAN connections.');
      return;
    }

    setAudioError(null);
    txActiveRef.current = true;
    setPttActive(true);

    // Duck RX speaker while transmitting
    if (rxChainRef.current) {
      rxChainRef.current.gainNode.gain.value = 0;
    }

    // Create AudioContext synchronously inside user gesture
    const ctx = createGestureAudioContext();
    txCtxRef.current = ctx;

    try {
      const handle = await startBrowserMicCapture({
        ctx,
        deviceId: selectedMicId || undefined,
        getGain: () => micGainRef.current,
        isActive: () => txActiveRef.current,
        onMicListRefresh: () => void refreshMicDevices(),
        onPcmFrame: (pcm16, rms) => {
          if (!txActiveRef.current) return;
          txQueueRef.current.push(pcm16);
          const db = rms > 0.0005 ? Math.max(-60, Math.min(0, 20 * Math.log10(rms))) : -60;
          setLocalTxDb(db);
          // Sample 48 points for live TX waveform display
          const wave = new Array<number>(48);
          const stride = Math.max(1, Math.floor(pcm16.length / 48));
          for (let i = 0; i < 48; i++) {
            const idx = Math.min(pcm16.length - 1, i * stride);
            wave[i] = pcm16[idx] / 32768;
          }
          setLocalTxWaveform(wave);
        },
      });

      if (!handle || !txActiveRef.current) {
        stopPtt();
        return;
      }

      txCaptureRef.current = handle;
      txFlushTimerRef.current = window.setInterval(() => {
        void flushTxQueue();
      }, 60);
    } catch (err) {
      setAudioError(err instanceof Error ? err.message : 'Unable to open microphone');
      stopPtt();
    }
  }, [snapshot?.serviceGroup?.active, micAvailable, selectedMicId, refreshMicDevices, flushTxQueue, stopPtt]);

  // Safety release on blur / tab hide / unmount
  useEffect(() => {
    const handleSafetyRelease = () => {
      if (txActiveRef.current) stopPtt();
    };
    const handleVisibility = () => {
      if (document.hidden && txActiveRef.current) stopPtt();
    };
    window.addEventListener('blur', handleSafetyRelease);
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      window.removeEventListener('blur', handleSafetyRelease);
      document.removeEventListener('visibilitychange', handleVisibility);
      stopPtt();
      stopSpeakerStream();
    };
  }, [stopPtt, stopSpeakerStream]);

  // Spacebar Push-To-Talk hotkey: always prevent page scroll & accidental button activation
  // (including OS key-repeat events while holding Spacebar) whenever not typing in an input/text field.
  useEffect(() => {
    const isEditableFocused = () => {
      const el = document.activeElement as HTMLElement | null;
      if (!el) return false;
      const tag = el.tagName;
      return (
        tag === 'INPUT' ||
        tag === 'TEXTAREA' ||
        tag === 'SELECT' ||
        el.isContentEditable
      );
    };

    const isSpaceEvent = (e: KeyboardEvent) =>
      e.code === 'Space' || e.key === ' ' || e.key === 'Spacebar';

    const onKeyDown = (e: KeyboardEvent) => {
      if (!isSpaceEvent(e) || settingsOpen || isEditableFocused()) return;
      // Always block page scroll and focused-button click, including on key repeats while holding PTT
      e.preventDefault();
      e.stopPropagation();
      if (document.activeElement instanceof HTMLButtonElement) {
        document.activeElement.blur();
      }
      if (e.repeat) return;
      if (!snapshot?.serviceGroup?.active) return;
      void startPtt();
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (!isSpaceEvent(e) || settingsOpen || isEditableFocused()) return;
      e.preventDefault();
      e.stopPropagation();
      if (pttLatched) return;
      if (txActiveRef.current) {
        stopPtt();
      }
    };

    window.addEventListener('keydown', onKeyDown, { passive: false });
    window.addEventListener('keyup', onKeyUp, { passive: false });
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [settingsOpen, snapshot?.serviceGroup?.active, pttLatched, startPtt, stopPtt]);

  // --------------------------------------------------------------------------
  // Service Group Start / Stop (Strictly Scoped to 6 Dedicated Services)
  // --------------------------------------------------------------------------
  const handleStartGroup = async () => {
    setGroupBusy('starting');
    setAudioError(null);
    if (!userMutedSpeakerRef.current && !speakerEnabled) {
      void startSpeakerStream();
    }
    try {
      const res = await authFetch('/api/web-pyuc/service-group/start', { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        onNotice(data.error || 'Failed to start Web pyUC service group.');
        return;
      }
      if (data.snapshot) {
        const snap = data.snapshot as WebPyucLiveSnapshot;
        applyIncomingSnapshot(snap);
        setSelectedMode(normalizeMode(snap.webPyuc?.activeMode || 'DMR'));
        setTgInput(snap.webPyuc?.activeTalkgroup || '4000');
      }
      onNotice(`Started the 6 isolated @${WEB_PYUC_INSTANCE_SLUG} Web pyUC services (DMR · Unlinked).`);
      if (onRefreshSnapshot) void onRefreshSnapshot();
    } catch (err) {
      onNotice(err instanceof Error ? err.message : 'Network error starting service group.');
    } finally {
      setGroupBusy(null);
    }
  };

  const handleStopGroup = async () => {
    stopPtt();
    stopSpeakerStream();
    setGroupBusy('stopping');
    try {
      const res = await authFetch('/api/web-pyuc/service-group/stop', { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        onNotice(data.error || 'Failed to stop Web pyUC service group.');
        return;
      }
      if (data.snapshot) applyIncomingSnapshot(data.snapshot as WebPyucLiveSnapshot);
      onNotice(`Stopped the 6 isolated @${WEB_PYUC_INSTANCE_SLUG} Web pyUC services.`);
      if (onRefreshSnapshot) void onRefreshSnapshot();
    } catch (err) {
      onNotice(err instanceof Error ? err.message : 'Network error stopping service group.');
    } finally {
      setGroupBusy(null);
    }
  };

  // --------------------------------------------------------------------------
  // Tune Talkgroup / Unlink / Switch Mode
  // --------------------------------------------------------------------------
  const handleTune = async (mode: DigitalTabMode, talkgroup: string, label?: string, modeOnly = false) => {
    const cleanTg = talkgroup.trim();
    if (!modeOnly && !cleanTg) return;
    setTuneBusy(true);
    setAudioError(null);
    if (!userMutedSpeakerRef.current && !speakerEnabled) {
      void startSpeakerStream();
    }
    try {
      const res = await authFetch('/api/web-pyuc/tune', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode,
          talkgroup: cleanTg,
          talkgroupLabel: label,
          modeOnly,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        onNotice(data.error || 'Failed to tune talkgroup.');
        return;
      }
      if (data.snapshot) applyIncomingSnapshot(data.snapshot as WebPyucLiveSnapshot);
      if (data.message) onNotice(String(data.message));
    } catch (err) {
      onNotice(err instanceof Error ? err.message : 'Network error tuning Web pyUC.');
    } finally {
      setTuneBusy(false);
    }
  };

  const handleUnlink = async (mode: DigitalTabMode) => {
    const spec = UNLINK_SPEC_BY_MODE[mode];
    setTgInput(spec.tg);
    setTuneBusy(true);
    setAudioError(null);
    try {
      const res = await authFetch('/api/web-pyuc/unlink', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        onNotice(data.error || `Failed to unlink ${MODE_LABELS[mode]}.`);
        return;
      }
      if (data.snapshot) applyIncomingSnapshot(data.snapshot as WebPyucLiveSnapshot);
      onNotice(data.message ? String(data.message) : `Unlinked ${MODE_LABELS[mode]}.`);
    } catch (err) {
      onNotice(err instanceof Error ? err.message : 'Network error unlinking Web pyUC.');
    } finally {
      setTuneBusy(false);
    }
  };

  const handleSelectModeTab = (mode: DigitalTabMode) => {
    setSelectedMode(mode);
    if (mode === normalizeMode(activeConfig.activeMode)) {
      setTgInput(activeConfig.activeTalkgroup || UNLINK_SPEC_BY_MODE[mode].tg);
    } else {
      setTgInput(UNLINK_SPEC_BY_MODE[mode].tg);
    }
  };

  const handleAddPreset = (e: React.FormEvent) => {
    e.preventDefault();
    const tg = newPresetTg.trim();
    const label = newPresetLabel.trim() || tg;
    if (!tg) return;
    const next = {
      ...customPresets,
      [selectedMode]: [...customPresets[selectedMode].filter((p) => p.tg !== tg), { tg, label, custom: true }],
    };
    setCustomPresets(next);
    saveCustomPresets(next);
    setNewPresetTg('');
    setNewPresetLabel('');
    setAddingPreset(false);
  };

  const handleRemovePreset = (tg: string) => {
    const next = {
      ...customPresets,
      [selectedMode]: customPresets[selectedMode].filter((p) => p.tg !== tg),
    };
    setCustomPresets(next);
    saveCustomPresets(next);
  };

  // --------------------------------------------------------------------------
  // Derived View State
  // --------------------------------------------------------------------------
  const activeConfig: WebPyucConfig = snapshot?.webPyuc ?? propWebPyuc ?? {
    enabled: true,
    aslNodeNumber: '1801',
    usrpRxPort: WEB_PYUC_USRP_RX_PORT,
    usrpTxPort: WEB_PYUC_USRP_TX_PORT,
    activeMode: 'DMR',
    activeTalkgroup: '4000',
    activeTalkgroupLabel: 'Unlinked (TG 4000)',
    dmrMasterAddress: '3102.master.brandmeister.network',
    dmrMasterPort: 62031,
    dmrMasterPassword: '',
    dmrTimeslot: 2,
    dmrColorCode: 1,
    vocoderEngine: 'md380-emu',
    vocoderPort: WEB_PYUC_DEFAULT_VOCODER_PORT,
    rxAudioGain: 0,
    txAudioGain: 0,
  };

  const serviceGroup = snapshot?.serviceGroup;
  const groupActive = Boolean(serviceGroup?.active);
  const units = serviceGroup?.units ?? [];
  const runningCount = serviceGroup?.runningCount ?? 0;
  const totalCount = serviceGroup?.totalCount ?? 6;

  // Deterministic transceiver state: TX only when operator PTT is actively held
  const effectiveState: TransceiverState = pttActive
    ? 'tx'
    : snapshot?.transceiverState === 'tx'
      ? 'tx'
      : snapshot?.transceiverState === 'rx'
        ? 'rx'
        : 'standby';

  const effectiveWaveform = pttActive ? localTxWaveform : (snapshot?.waveform ?? Array(48).fill(0));
  const effectiveTxDb = pttActive ? localTxDb : (snapshot?.txDb ?? -60);
  const effectiveRxDb = snapshot?.rxDb ?? -60;

  const resolvedCallsign = (activeConfig.callsignOverride || station.callsign || 'N0CALL').toUpperCase();
  const resolvedDmrId = resolveWebPyucDmrId(station, activeConfig);
  const resolvedRepeaterId = resolveWebPyucRepeaterId(station, activeConfig);
  const resolvedFreqs = useMemo(
    () => resolveWebPyucFrequencies(activeConfig, bridges, station),
    [activeConfig, bridges, station]
  );

  const bmStatus: BmStatus = snapshot?.bmStatus ?? 'offline';
  const bmLabel =
    bmStatus === 'connected'
      ? 'BrandMeister Connected'
      : bmStatus === 'connecting'
        ? 'Connecting to BrandMeister'
        : bmStatus === 'auth_failed'
          ? 'BrandMeister Auth Failed'
          : 'BrandMeister Offline';

  const bmColorClass =
    bmStatus === 'connected'
      ? 'text-emerald-400'
      : bmStatus === 'connecting'
        ? 'text-amber-400'
        : bmStatus === 'auth_failed'
          ? 'text-rose-400'
          : 'text-slate-500';

  const modePresets = useMemo(
    () => [...DEFAULT_PRESETS[selectedMode], ...customPresets[selectedMode]],
    [selectedMode, customPresets]
  );

  const filteredHeard = useMemo(() => {
    const entries = snapshot?.lastHeard ?? [];
    const q = logSearch.trim().toLowerCase();
    return entries.filter((item) => {
      if (logModeFilter !== 'ALL' && item.mode.toUpperCase() !== logModeFilter) return false;
      if (!q) return true;
      return (
        item.callsign.toLowerCase().includes(q) ||
        item.dmrId.toLowerCase().includes(q) ||
        item.talkgroup.toLowerCase().includes(q) ||
        item.mode.toLowerCase().includes(q)
      );
    });
  }, [snapshot?.lastHeard, logSearch, logModeFilter]);

  const activeCall = snapshot?.activeCall ?? null;

  return (
    <div className="space-y-4">
      {/* ================================================================== */}
      {/* Header & Strictly Scoped 6-Service Group Bar                       */}
      {/* ================================================================== */}
      <section className="rounded-lg bg-[#0F141B] border border-[#222B38] p-4 sm:p-5">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2.5">
              <Radio className="w-5 h-5 text-cyan-400 shrink-0" />
              <h1 className="text-lg font-semibold text-slate-100 tracking-tight">
                DVSwitch USRP Client
              </h1>
              {!isLiveHost && (
                <span className="text-xs font-medium text-amber-400">Preview</span>
              )}
            </div>
            <p className="mt-1 text-xs text-slate-400 font-mono tabular-nums flex flex-wrap items-center gap-x-2 gap-y-0.5">
              <span className="text-slate-200 font-semibold">{resolvedCallsign}</span>
              <span className="text-slate-600">·</span>
              <span>DMR {resolvedDmrId}</span>
              <span className="text-slate-600">·</span>
              <span>SSID {resolvedRepeaterId}</span>
              <span className="text-slate-600">·</span>
              <span>{formatFrequencyMHz(resolvedFreqs.rxFrequency)} MHz</span>
              <span className="text-slate-600">·</span>
              <span>
                Direct USRP :{activeConfig.usrpRxPort || WEB_PYUC_USRP_RX_PORT}/
                {activeConfig.usrpTxPort || WEB_PYUC_USRP_TX_PORT}
              </span>
              <span className="text-slate-600">·</span>
              <span>
                @{WEB_PYUC_INSTANCE_SLUG} · md380-emu :{activeConfig.vocoderPort || WEB_PYUC_DEFAULT_VOCODER_PORT}
              </span>
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {groupActive ? (
              <button
                type="button"
                onClick={handleStopGroup}
                disabled={groupBusy !== null}
                className="inline-flex items-center gap-2 px-3.5 py-2 rounded-md text-xs font-semibold text-rose-200 bg-rose-500/15 border border-rose-500/35 hover:bg-rose-500/25 disabled:opacity-50 transition-colors"
              >
                <Square className="w-3.5 h-3.5 fill-current" />
                {groupBusy === 'stopping' ? 'Stopping 6 Services...' : 'Stop Service Group'}
              </button>
            ) : (
              <button
                type="button"
                onClick={handleStartGroup}
                disabled={groupBusy !== null}
                className="inline-flex items-center gap-2 px-3.5 py-2 rounded-md text-xs font-semibold text-slate-950 bg-emerald-400 hover:bg-emerald-300 disabled:opacity-50 transition-colors"
              >
                <Power className="w-3.5 h-3.5" />
                {groupBusy === 'starting' ? 'Starting 6 Services...' : 'Start Service Group'}
              </button>
            )}

            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-md text-xs font-medium text-slate-200 bg-[#151C26] border border-[#263140] hover:bg-[#1C2532] transition-colors"
            >
              <Settings className="w-3.5 h-3.5 text-slate-400" />
              Settings
            </button>

            {onOpenServices && (
              <button
                type="button"
                onClick={onOpenServices}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-md text-xs font-medium text-slate-300 bg-[#151C26] border border-[#263140] hover:bg-[#1C2532] transition-colors"
              >
                <ExternalLink className="w-3.5 h-3.5 text-slate-400" />
                Services
              </button>
            )}
          </div>
        </div>

        {/* Strictly Scoped 6-Service Status Row */}
        <div className="mt-4 pt-3.5 border-t border-[#1C2430] flex flex-col xl:flex-row xl:items-center xl:justify-between gap-3">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs">
            <span className="text-slate-500 font-medium tabular-nums">
              Stack {runningCount}/{totalCount}
            </span>
            {units.length > 0 ? (
              units.map((u) => {
                const isUp = u.status === 'running';
                const isStarting = u.status === 'restarting';
                const isFailed = u.status === 'error';
                return (
                  <span key={u.unit} className="inline-flex items-center gap-1.5 text-slate-300">
                    <span
                      className={`w-1.5 h-1.5 rounded-full ${
                        isUp
                          ? 'bg-emerald-400'
                          : isStarting
                            ? 'bg-amber-400'
                            : isFailed
                              ? 'bg-rose-400'
                              : 'bg-slate-600'
                      }`}
                    />
                    <span className={isUp ? 'text-slate-200' : 'text-slate-500'}>
                      {formatShortUnit(u.unit)}
                    </span>
                  </span>
                );
              })
            ) : (
              <span className="text-slate-500">
                Analog_Reflector · Analog_Bridge · MMDVM_Bridge · YSF · P25 · NXDN
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
            <span className={`inline-flex items-center gap-1.5 font-medium ${bmColorClass}`}>
              <Wifi className="w-3.5 h-3.5" />
              {bmLabel}
            </span>
            <span className="text-slate-700">·</span>
            <InactivityCountdown
              active={groupActive}
              lastActivityAt={serviceGroup?.lastActivityAt ?? null}
              timeoutSec={serviceGroup?.timeoutSec ?? 600}
            />
            {!sseConnected && (
              <>
                <span className="text-slate-700">·</span>
                <span className="text-amber-400">Reconnecting telemetry...</span>
              </>
            )}
          </div>
        </div>
      </section>

      {/* Plain HTTP LAN Mic Warning (if needed) */}
      {!micAvailable && (
        <div className="rounded-lg bg-amber-500/10 border border-amber-500/30 px-4 py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="flex items-start gap-2.5 text-xs text-amber-200">
            <Lock className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
            <span>
              Browser microphone capture requires HTTPS on LAN connections. RX monitoring works over HTTP,
              but enable HTTPS to transmit via Push-To-Talk.
              {tls?.active ? ` HTTPS is active on port ${tls.httpsPort}.` : ''}
            </span>
          </div>
          {onOpenHttpsSettings && (
            <button
              type="button"
              onClick={onOpenHttpsSettings}
              className="shrink-0 px-3 py-1.5 rounded-md text-xs font-semibold text-slate-950 bg-amber-400 hover:bg-amber-300"
            >
              Open HTTPS Settings
            </button>
          )}
        </div>
      )}

      {/* ================================================================== */}
      {/* Mode & Talkgroup Tuning Bar                                        */}
      {/* ================================================================== */}
      <section className="rounded-lg bg-[#0F141B] border border-[#222B38] p-4 space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center gap-3">
          {/* Segmented Mode Selector */}
          <div
            className="inline-flex rounded-md bg-[#0B0F14] border border-[#222B38] p-0.5 self-start"
            role="tablist"
            aria-label="Digital Voice Mode"
          >
            {DIGITAL_MODES.map((m) => {
              const isSelected = selectedMode === m;
              const isTuned = normalizeMode(activeConfig.activeMode) === m && groupActive;
              return (
                <button
                  key={m}
                  type="button"
                  role="tab"
                  aria-selected={isSelected}
                  onClick={() => handleSelectModeTab(m)}
                  className={`px-3 py-1.5 rounded text-xs font-semibold transition-colors ${
                    isSelected
                      ? 'bg-[#1D2735] text-cyan-300'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {MODE_LABELS[m]}
                  {isTuned && <span className="ml-1 text-emerald-400">•</span>}
                </button>
              );
            })}
          </div>

          {/* Direct Talkgroup / Reflector Input */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleTune(selectedMode, tgInput);
            }}
            className="flex-1 flex flex-wrap sm:flex-nowrap items-center gap-2"
          >
            <input
              type="text"
              value={tgInput}
              onChange={(e) => setTgInput(e.target.value)}
              placeholder={
                selectedMode === 'DMR'
                  ? 'Enter DMR Talkgroup (e.g. 91, 3100)'
                  : selectedMode === 'YSF'
                    ? 'YSF Reflector host:port or ID'
                    : selectedMode === 'DSTAR'
                      ? 'Reflector module (e.g. REF001C)'
                      : 'Talkgroup / Reflector ID'
              }
              className="flex-1 min-w-[180px] rounded-md bg-[#0B0F14] border border-[#222B38] px-3 py-2 text-sm text-slate-100 font-mono focus:outline-none focus:border-cyan-500"
            />
            <button
              type="submit"
              disabled={tuneBusy || !tgInput.trim()}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-md text-xs font-semibold text-slate-950 bg-cyan-400 hover:bg-cyan-300 disabled:opacity-50 transition-colors"
            >
              {tuneBusy ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : null}
              {tuneBusy ? 'Tuning...' : 'Tune'}
            </button>
            <button
              type="button"
              disabled={tuneBusy}
              onClick={() => void handleUnlink(selectedMode)}
              className="px-3 py-2 rounded-md text-xs font-medium text-slate-300 bg-[#151C26] border border-[#263140] hover:bg-[#1C2532] hover:text-slate-100 disabled:opacity-50 transition-colors whitespace-nowrap"
            >
              {UNLINK_SPEC_BY_MODE[selectedMode].buttonLabel}
            </button>
          </form>
        </div>

        {/* One-Click Presets */}
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <span className="text-[11px] uppercase tracking-wider font-medium text-slate-500 mr-1">
            Quick Tune
          </span>
          {modePresets.map((preset) => {
            const isCurrent =
              normalizeMode(activeConfig.activeMode) === selectedMode &&
              activeConfig.activeTalkgroup === preset.tg;
            return (
              <div key={`${selectedMode}-${preset.tg}`} className="inline-flex items-center">
                <button
                  type="button"
                  disabled={tuneBusy}
                  onClick={() => {
                    if (isUnlinkedTarget(selectedMode, preset.tg)) {
                      void handleUnlink(selectedMode);
                    } else {
                      setTgInput(preset.tg);
                      void handleTune(selectedMode, preset.tg, `${preset.label} (${preset.tg})`);
                    }
                  }}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md border transition-colors ${
                    isCurrent
                      ? 'bg-cyan-500/15 border-cyan-500/40 text-cyan-200'
                      : 'bg-[#131922] border-[#222B38] text-slate-300 hover:border-slate-500 hover:text-slate-100'
                  }`}
                >
                  <span className="font-mono tabular-nums">{preset.tg}</span>
                  <span className="text-slate-500 mx-1.5">·</span>
                  <span>{preset.label}</span>
                </button>
                {preset.custom && (
                  <button
                    type="button"
                    onClick={() => handleRemovePreset(preset.tg)}
                    className="ml-1 p-1 text-slate-500 hover:text-rose-400"
                    title="Remove custom preset"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                )}
              </div>
            );
          })}

          {!addingPreset ? (
            <button
              type="button"
              onClick={() => setAddingPreset(true)}
              className="inline-flex items-center gap-1 px-2 py-1 text-xs text-slate-400 hover:text-slate-200 rounded-md border border-dashed border-[#2A3646] hover:border-slate-500"
            >
              <Plus className="w-3 h-3" />
              Add Preset
            </button>
          ) : (
            <form onSubmit={handleAddPreset} className="inline-flex items-center gap-1.5">
              <input
                type="text"
                value={newPresetTg}
                onChange={(e) => setNewPresetTg(e.target.value)}
                placeholder="TG / ID"
                className="w-24 rounded bg-[#0B0F14] border border-[#222B38] px-2 py-1 text-xs font-mono text-slate-100 focus:outline-none focus:border-cyan-500"
                autoFocus
              />
              <input
                type="text"
                value={newPresetLabel}
                onChange={(e) => setNewPresetLabel(e.target.value)}
                placeholder="Label"
                className="w-28 rounded bg-[#0B0F14] border border-[#222B38] px-2 py-1 text-xs text-slate-100 focus:outline-none focus:border-cyan-500"
              />
              <button
                type="submit"
                className="px-2 py-1 rounded text-xs font-semibold text-slate-950 bg-cyan-400 hover:bg-cyan-300"
              >
                Save
              </button>
              <button
                type="button"
                onClick={() => setAddingPreset(false)}
                className="p-1 text-slate-400 hover:text-slate-200"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </form>
          )}
        </div>
      </section>

      {/* ================================================================== */}
      {/* 2-Column Transceiver Workspace                                     */}
      {/* ================================================================== */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-stretch">
        {/* LEFT COLUMN (5 cols): LCD Readout, Scope/RX AF Meter, and PTT + Audio Controls directly underneath */}
        <section className="xl:col-span-5 rounded-lg bg-[#0F141B] border border-[#222B38] p-4 sm:p-5 flex flex-col gap-3.5">
          {/* Transceiver LCD Readout */}
          <div className="rounded-lg bg-[#080C10] border border-[#1E2733] p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span
                  className={`w-2 h-2 rounded-full ${
                    effectiveState === 'tx'
                      ? 'bg-rose-500'
                      : effectiveState === 'rx'
                        ? 'bg-emerald-400'
                        : 'bg-slate-600'
                  }`}
                />
                <span
                  className={`text-xs font-bold tracking-wider uppercase ${
                    effectiveState === 'tx'
                      ? 'text-rose-400'
                      : effectiveState === 'rx'
                        ? 'text-emerald-400'
                        : 'text-slate-400'
                  }`}
                >
                  {effectiveState === 'tx'
                    ? 'TX ACTIVE'
                    : effectiveState === 'rx'
                      ? 'RX ACTIVE'
                      : 'STANDBY'}
                </span>
              </div>

              <div className="text-xs font-mono tabular-nums text-slate-400">
                {MODE_LABELS[normalizeMode(activeConfig.activeMode)]}
                {normalizeMode(activeConfig.activeMode) === 'DMR'
                  ? ` · TS${activeConfig.dmrTimeslot || 2} · CC${activeConfig.dmrColorCode || 1}`
                  : ''}
              </div>
            </div>

            {/* Primary Callsign / Talkgroup Readout */}
            <div className="flex items-baseline justify-between gap-3">
              <div className="min-w-0">
                <div className="text-2xl sm:text-3xl font-bold font-mono tracking-tight text-slate-100 truncate">
                  {effectiveState === 'tx'
                    ? resolvedCallsign
                    : effectiveState === 'rx' && activeCall?.callsign
                      ? activeCall.callsign
                      : isUnlinkedTarget(
                            normalizeMode(activeConfig.activeMode),
                            activeConfig.activeTalkgroup
                          )
                        ? 'UNLINKED'
                        : normalizeMode(activeConfig.activeMode) === 'DMR' ||
                            normalizeMode(activeConfig.activeMode) === 'P25' ||
                            normalizeMode(activeConfig.activeMode) === 'NXDN'
                          ? `TG ${activeConfig.activeTalkgroup}`
                          : activeConfig.activeTalkgroup}
                </div>
                <div className="text-xs text-slate-400 mt-0.5 truncate font-mono tabular-nums">
                  {effectiveState === 'tx'
                    ? `Transmitting on ${activeConfig.activeTalkgroupLabel || `TG ${activeConfig.activeTalkgroup}`}`
                    : effectiveState === 'rx' && activeCall
                      ? `${activeCall.dmrId ? `ID ${activeCall.dmrId} · ` : ''}${activeCall.talkgroup}`
                      : activeConfig.activeTalkgroupLabel ||
                        `${MODE_LABELS[normalizeMode(activeConfig.activeMode)]} · ${activeConfig.activeTalkgroup}`}
                </div>
              </div>

              <div className="text-right shrink-0">
                <div className="text-lg font-mono tabular-nums text-slate-200">
                  {effectiveState !== 'standby' && activeCall
                    ? formatDuration(activeCall.durationSec)
                    : '00:00'}
                </div>
                <div className="text-[11px] font-mono tabular-nums text-slate-500">
                  RX {snapshot?.rxPacketCount ?? 0} · TX {snapshot?.txPacketCount ?? 0}
                </div>
              </div>
            </div>

            {/* Real-time Link / Tune Status Line */}
            <div className="pt-2.5 border-t border-[#18202B] flex items-center justify-between gap-2 text-xs">
              <span className="text-slate-400 truncate">
                {snapshot?.tuneMessage ||
                  (groupActive
                    ? snapshot?.bmDetail || 'Direct USRP connected — listening for traffic'
                    : 'Service group stopped — click Start Service Group to connect')}
              </span>
              {snapshot?.udpBoundPort && (
                <span className="shrink-0 font-mono tabular-nums text-[11px] text-slate-500">
                  UDP :{snapshot.udpBoundPort}
                </span>
              )}
            </div>
          </div>

          {/* Audio Scope & RX AF Meter */}
          <AudioScopeCanvas
            waveform={effectiveWaveform}
            state={effectiveState}
            rxDb={effectiveRxDb}
            txDb={effectiveTxDb}
          />

          {/* Relocated directly underneath RX AF meter: PTT, RX Audio, Microphone Input & Mic Gain */}
          <div className="space-y-3 pt-1">
            {audioError && (
              <div className="flex items-start gap-2 rounded-md bg-rose-500/10 border border-rose-500/30 px-3 py-2 text-xs text-rose-300">
                <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5 text-rose-400" />
                <span>{audioError}</span>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
              <button
                type="button"
                disabled={!groupActive || !micAvailable}
                onPointerDown={(e) => {
                  if (pttLatched) {
                    stopPtt();
                    return;
                  }
                  e.currentTarget.setPointerCapture(e.pointerId);
                  void startPtt();
                }}
                onPointerUp={() => {
                  if (!pttLatched) stopPtt();
                }}
                onPointerCancel={() => {
                  if (!pttLatched) stopPtt();
                }}
                className={`sm:col-span-3 select-none touch-none py-3.5 px-4 rounded-md font-semibold text-sm flex items-center justify-center gap-2.5 border transition-colors ${
                  pttActive
                    ? 'bg-rose-600 border-rose-400 text-white'
                    : groupActive && micAvailable
                      ? 'bg-[#16202C] border-[#2B3B4E] text-slate-100 hover:bg-[#1D2A3A] hover:border-cyan-500/50'
                      : 'bg-[#11161D] border-[#1E2631] text-slate-500 cursor-not-allowed'
                }`}
              >
                {pttActive ? <Mic className="w-4 h-4" /> : <MicOff className="w-4 h-4 text-slate-400" />}
                <span>
                  {pttActive
                    ? pttLatched
                      ? 'TX LATCHED — Click to Release'
                      : 'TRANSMITTING — Release to Stop'
                    : 'Hold to Talk (Space)'}
                </span>
              </button>

              <button
                type="button"
                disabled={!groupActive || !micAvailable}
                onClick={() => {
                  if (pttActive) {
                    stopPtt();
                  } else {
                    setPttLatched(true);
                    void startPtt();
                  }
                }}
                className={`py-3.5 px-3 rounded-md text-xs font-semibold border transition-colors ${
                  pttLatched && pttActive
                    ? 'bg-rose-500/20 border-rose-500/50 text-rose-200'
                    : 'bg-[#131922] border-[#222B38] text-slate-300 hover:bg-[#1A2330] disabled:opacity-40'
                }`}
              >
                {pttLatched && pttActive ? 'Unlatch' : 'Latch TX'}
              </button>
            </div>

            {/* RX Speaker & Mic Controls */}
            <div className="pt-3 border-t border-[#1C2430] space-y-3">
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={toggleSpeaker}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium border shrink-0 transition-colors ${
                    speakerEnabled
                      ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300'
                      : 'bg-[#151C26] border-[#263140] text-slate-300 hover:bg-[#1C2532]'
                  }`}
                >
                  {speakerEnabled ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
                  {speakerEnabled ? 'RX Audio On' : 'RX Audio Off'}
                </button>

                <input
                  type="range"
                  min={0}
                  max={3}
                  step={0.05}
                  value={speakerVolume}
                  onChange={(e) => setSpeakerVolume(parseFloat(e.target.value))}
                  aria-label="RX speaker volume"
                  className="flex-1 accent-cyan-400"
                />
                <span className="w-11 text-right text-xs font-mono tabular-nums text-slate-300">
                  {Math.round(speakerVolume * 100)}%
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">Microphone Input</label>
                  <select
                    value={selectedMicId}
                    onChange={(e) => setSelectedMicId(e.target.value)}
                    disabled={!micAvailable}
                    className="w-full rounded-md bg-[#0B0F14] border border-[#222B38] px-2.5 py-1.5 text-xs text-slate-200 focus:outline-none focus:border-cyan-500 disabled:opacity-50"
                  >
                    <option value="">System Default Microphone</option>
                    {micDevices.map((d, idx) => (
                      <option key={d.deviceId || idx} value={d.deviceId}>
                        {d.label || `Microphone ${idx + 1}`}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <div className="flex items-center justify-between text-[11px] text-slate-500 mb-1">
                    <span>Mic Gain</span>
                    <span className="font-mono tabular-nums text-slate-300">
                      {Math.round(micGain * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0.25}
                    max={4}
                    step={0.05}
                    value={micGain}
                    onChange={(e) => setMicGain(parseFloat(e.target.value))}
                    aria-label="Microphone gain"
                    className="w-full accent-rose-400 mt-1.5"
                  />
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* RIGHT COLUMN (7 cols): Standalone Live Last Heard QSO Log */}
        <section className="xl:col-span-7 rounded-lg bg-[#0F141B] border border-[#222B38] flex flex-col overflow-hidden min-h-[420px]">
          <div className="px-4 py-3.5 border-b border-[#222B38] flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div className="flex items-center gap-2">
              <Activity className="w-4 h-4 text-cyan-400" />
              <h2 className="text-sm font-semibold text-slate-100">Last Heard QSO Log</h2>
              <span className="text-xs font-mono tabular-nums text-slate-500">
                {filteredHeard.length}
              </span>
            </div>

            <div className="flex items-center gap-2">
              <div className="relative flex-1 sm:w-48">
                <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={logSearch}
                  onChange={(e) => setLogSearch(e.target.value)}
                  placeholder="Filter callsign or TG"
                  className="w-full rounded-md bg-[#0B0F14] border border-[#222B38] pl-8 pr-2.5 py-1.5 text-xs text-slate-200 focus:outline-none focus:border-cyan-500"
                />
              </div>
              <select
                value={logModeFilter}
                onChange={(e) => setLogModeFilter(e.target.value as 'ALL' | DigitalTabMode)}
                aria-label="Filter QSO log by mode"
                className="rounded-md bg-[#0B0F14] border border-[#222B38] px-2.5 py-1.5 text-xs text-slate-200 focus:outline-none focus:border-cyan-500"
              >
                <option value="ALL">All Modes</option>
                {DIGITAL_MODES.map((m) => (
                  <option key={m} value={m}>
                    {MODE_LABELS[m]}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="flex-1 overflow-auto">
            {filteredHeard.length === 0 ? (
              <div className="h-full min-h-[320px] flex flex-col items-center justify-center text-center px-6 py-10">
                <Headphones className="w-8 h-8 text-slate-600 mb-3" />
                <p className="text-sm font-medium text-slate-300">
                  {!groupActive
                    ? 'Web pyUC Service Group is Stopped'
                    : bmStatus === 'auth_failed'
                      ? 'BrandMeister Login Rejected'
                      : bmStatus === 'connecting'
                        ? 'Connecting to BrandMeister...'
                        : 'Waiting for Digital Voice Traffic'}
                </p>
                <p className="text-xs text-slate-500 mt-1 max-w-sm">
                  {!groupActive
                    ? 'Click Start Service Group above to start the 6 standalone services and begin monitoring live QSOs.'
                    : bmStatus === 'auth_failed'
                      ? 'Open Settings to verify your BrandMeister Hotspot Password and unique RX/TX frequencies.'
                      : `Listening on ${MODE_LABELS[normalizeMode(activeConfig.activeMode)]} ${activeConfig.activeTalkgroup}. Tune an active talkgroup like DMR TG 91 to hear live traffic.`}
                </p>
              </div>
            ) : (
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#1E2733] text-[11px] uppercase tracking-wider text-slate-500 bg-[#0C1117]">
                    <th className="py-2.5 pl-4 pr-3 font-medium">Time</th>
                    <th className="py-2.5 px-3 font-medium">Callsign</th>
                    <th className="py-2.5 px-3 font-medium">Mode</th>
                    <th className="py-2.5 px-3 font-medium">Talkgroup</th>
                    <th className="py-2.5 pl-3 pr-4 font-medium text-right">Duration</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#18202B] text-xs">
                  {filteredHeard.map((entry) => {
                    const isLive =
                      effectiveState === 'rx' &&
                      Boolean(activeCall?.callsign) &&
                      activeCall?.callsign?.toUpperCase() === entry.callsign.toUpperCase() &&
                      entry.id.startsWith('usrp-live-');
                    const tgDigits = entry.talkgroup.replace(/^TG\s*/i, '').trim();
                    const entryMode = normalizeMode(entry.mode);
                    return (
                      <tr
                        key={entry.id}
                        className={isLive ? 'bg-emerald-500/10' : 'hover:bg-[#131A24] transition-colors'}
                      >
                        <td className="py-2.5 pl-4 pr-3 font-mono tabular-nums text-slate-400 whitespace-nowrap">
                          {formatClockTime(entry.timestamp)}
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <div className="flex items-center gap-2">
                            {isLive && <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0" />}
                            <span className="font-mono font-semibold text-slate-100">
                              {entry.callsign}
                            </span>
                            {entry.dmrId && entry.dmrId !== '—' && (
                              <span className="font-mono tabular-nums text-[11px] text-slate-500">
                                {entry.dmrId}
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-2.5 px-3 font-mono text-slate-300 whitespace-nowrap">
                          {entry.mode}
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedMode(entryMode);
                              setTgInput(tgDigits);
                              void handleTune(entryMode, tgDigits, entry.talkgroup);
                            }}
                            title={`Tune ${entryMode} ${tgDigits}`}
                            className="font-mono text-cyan-300 hover:text-cyan-200 hover:underline"
                          >
                            {entry.talkgroup}
                          </button>
                        </td>
                        <td className="py-2.5 pl-3 pr-4 font-mono tabular-nums text-right text-slate-300 whitespace-nowrap">
                          {isLive ? (
                            <span className="text-emerald-400 font-medium">
                              Live {entry.durationSec > 0 ? formatDuration(entry.durationSec) : ''}
                            </span>
                          ) : (
                            `${entry.durationSec.toFixed(1)}s`
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        </section>
      </div>

      {/* Settings Modal */}
      <WebPyucSettingsModal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        station={station}
        bridges={bridges}
        currentConfig={activeConfig}
        onSaved={(updated, nextSnap) => {
          onWebPyucUpdated(updated);
          if (nextSnap) applyIncomingSnapshot(nextSnap);
        }}
        onNotice={onNotice}
      />
    </div>
  );
};

export default UsrpClientView;
