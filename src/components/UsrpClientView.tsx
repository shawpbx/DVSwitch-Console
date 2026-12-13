import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Clock,
  Headphones,
  Keyboard,
  Link2,
  Lock,
  Mic,
  MicOff,
  Pencil,
  Play,
  Plus,
  Power,
  RotateCcw,
  Save,
  Search,
  Server,
  Settings2,
  Shuffle,
  Square,
  Trash2,
  Unlink,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type {
  AllStarConfig,
  AslConnectedPeer,
  AslConnectionsResponse,
  AudioStreamTelemetry,
  BridgeConfig,
  HeardEntry,
  StationIdentity,
  TlsStatusInfo,
  WebPyucConfig,
  WebPyucMode,
  WebPyucServiceGroupStatus,
} from '../types/dvswitch';
import {
  getAllStarNodes,
  isWebPyucManagedNode,
  pickRandomBridgeFrequencyHz,
  resolveBridgeFrequencies,
  resolveWebPyucFrequencies,
  resolveWebPyucRepeaterId,
  WEB_PYUC_ASL_NODE_NUMBER,
  WEB_PYUC_USRP_RX_PORT,
  WEB_PYUC_USRP_TX_PORT,
} from '../lib/generators';
import { authFetch } from '../lib/auth';
import {
  createBoostedPlaybackChain,
  createGestureAudioContext,
  startBrowserMicCapture,
  type BrowserMicCaptureHandle,
} from '../lib/browserMicCapture';
import { AudioScopeCanvas } from './AudioScopeCanvas';

export type PyucModeTab = WebPyucMode;

interface PresetTarget {
  id: string;
  target: string;
  label: string;
  shortName: string;
  isUnlink?: boolean;
}

type PresetBank = Record<PyucModeTab, PresetTarget[]>;

const PRESETS_STORAGE_KEY = 'dvswitch_pyuc_presets_v1';

const MODE_TABS: { id: PyucModeTab; label: string }[] = [
  { id: 'ASL', label: 'ASL' },
  { id: 'DMR', label: 'DMR' },
  { id: 'YSF', label: 'YSF' },
  { id: 'P25', label: 'P25' },
  { id: 'NXDN', label: 'NXDN' },
  { id: 'DSTAR', label: 'D-STAR' },
];

const DEFAULT_PRESET_BANK: PresetBank = {
  ASL: [
    { id: 'asl-55553', target: '55553', label: 'Node 55553 - Parrot', shortName: 'Parrot' },
    { id: 'asl-2560', target: '2560', label: 'Node 2560 - WIN System', shortName: 'WIN Sys' },
    { id: 'asl-41522', target: '41522', label: 'Node 41522 - East Coast', shortName: 'East Coast' },
    { id: 'asl-27339', target: '27339', label: 'Node 27339 - WAN Repeater', shortName: 'WAN Hub' },
    { id: 'asl-unlink', target: '4000', label: 'Disconnect All Links', shortName: 'Unlink', isUnlink: true },
  ],
  DMR: [
    { id: 'dmr-91', target: '91', label: 'TG 91 - Worldwide', shortName: 'Worldwide' },
    { id: 'dmr-3100', target: '3100', label: 'TG 3100 - USA Nationwide', shortName: 'USA' },
    { id: 'dmr-3106', target: '3106', label: 'TG 3106 - California', shortName: 'California' },
    { id: 'dmr-9990', target: '9990', label: 'TG 9990 - Parrot Echo', shortName: 'Parrot' },
    { id: 'dmr-4000', target: '4000', label: 'TG 4000 - Unlink', shortName: 'Unlink', isUnlink: true },
  ],
  YSF: [
    { id: 'ysf-americalink', target: '21493', label: 'AmericaLink (21493)', shortName: 'AmericaLink' },
    { id: 'ysf-us-ca', target: '89604', label: 'US-California (89604)', shortName: 'California' },
    { id: 'ysf-tx', target: '36630', label: 'Texas-Nexus (36630)', shortName: 'TX Nexus' },
    { id: 'ysf-parrot', target: '00001', label: 'YSF Parrot (00001)', shortName: 'Parrot' },
    { id: 'ysf-unlink', target: '99999', label: 'Disconnect (99999)', shortName: 'Unlink', isUnlink: true },
  ],
  P25: [
    { id: 'p25-10200', target: '10200', label: 'TG 10200 - Worldwide', shortName: 'Worldwide' },
    { id: 'p25-10210', target: '10210', label: 'TG 10210 - North America', shortName: 'North Am' },
    { id: 'p25-3106', target: '3106', label: 'TG 3106 - California', shortName: 'California' },
    { id: 'p25-10', target: '10', label: 'TG 10 - Parrot Echo', shortName: 'Parrot' },
    { id: 'p25-9999', target: '9999', label: 'TG 9999 - Unlink', shortName: 'Unlink', isUnlink: true },
  ],
  NXDN: [
    { id: 'nxdn-65000', target: '65000', label: 'TG 65000 - Worldwide', shortName: 'Worldwide' },
    { id: 'nxdn-3100', target: '3100', label: 'TG 3100 - USA Bridge', shortName: 'USA' },
    { id: 'nxdn-3106', target: '3106', label: 'TG 3106 - California', shortName: 'California' },
    { id: 'nxdn-10', target: '10', label: 'TG 10 - Parrot Echo', shortName: 'Parrot' },
    { id: 'nxdn-9999', target: '9999', label: 'TG 9999 - Unlink', shortName: 'Unlink', isUnlink: true },
  ],
  DSTAR: [
    { id: 'dstar-ref001c', target: 'REF001C', label: 'REF001 C - Mega', shortName: 'REF001C' },
    { id: 'dstar-ref030c', target: 'REF030C', label: 'REF030 C - USA', shortName: 'REF030C' },
    { id: 'dstar-ref014c', target: 'REF014C', label: 'REF014 C - West Coast', shortName: 'REF014C' },
    { id: 'dstar-echo', target: 'REF001E', label: 'REF001 E - Echo Test', shortName: 'Echo' },
    { id: 'dstar-unlink', target: 'UNLINK', label: 'Unlink Reflector', shortName: 'Unlink', isUnlink: true },
  ],
};

const DEFAULT_WEB_PYUC_CONFIG: WebPyucConfig = {
  enabled: true,
  aslNodeNumber: WEB_PYUC_ASL_NODE_NUMBER,
  usrpTxPort: WEB_PYUC_USRP_TX_PORT,
  usrpRxPort: WEB_PYUC_USRP_RX_PORT,
  activeMode: 'ASL',
  activeTalkgroup: WEB_PYUC_ASL_NODE_NUMBER,
  activeTalkgroupLabel: `ASL3 Node ${WEB_PYUC_ASL_NODE_NUMBER} (Web pyUC)`,
  dmrMasterAddress: '3102.master.brandmeister.network',
  dmrMasterPort: 62031,
  dmrMasterPassword: '',
  dmrTimeslot: 2,
  dmrColorCode: 1,
  vocoderEngine: 'md380-emu',
  vocoderPort: 2480,
  rxFrequency: 438_212_500,
  txFrequency: 438_212_500,
  callsignOverride: '',
  dmrIdOverride: '',
  rxAudioGain: 0,
  txAudioGain: 0,
};

function loadPresetBank(): PresetBank {
  try {
    const raw = window.localStorage.getItem(PRESETS_STORAGE_KEY);
    if (!raw) return DEFAULT_PRESET_BANK;
    const parsed = JSON.parse(raw) as Partial<PresetBank>;
    const merged: PresetBank = { ...DEFAULT_PRESET_BANK };
    for (const tab of MODE_TABS) {
      if (Array.isArray(parsed[tab.id]) && parsed[tab.id]!.length > 0) {
        merged[tab.id] = parsed[tab.id]!;
      }
    }
    return merged;
  } catch {
    return DEFAULT_PRESET_BANK;
  }
}

function formatClockTime(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: true,
    });
  } catch {
    return iso;
  }
}

function formatDurationMmSs(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds || 0));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
}

// Isolated 1-second countdown badge so ticking does NOT re-render the entire 2,600-line UsrpClientView
const InactivityCountdownBadge = memo(function InactivityCountdownBadge({
  remainingSec,
  syncKey,
  onReset,
}: {
  remainingSec: number;
  syncKey: string;
  onReset: () => void;
}) {
  const [displaySec, setDisplaySec] = useState<number>(remainingSec);

  useEffect(() => {
    setDisplaySec(remainingSec);
  }, [remainingSec, syncKey]);

  useEffect(() => {
    const id = window.setInterval(() => {
      setDisplaySec((prev) => Math.max(0, prev - 1));
    }, 1000);
    return () => window.clearInterval(id);
  }, []);

  return (
    <div className="flex items-center gap-2">
      <span
        className={`inline-flex items-center gap-1.5 rounded border px-2.5 py-1 font-mono text-[11px] tabular-nums ${
          displaySec <= 30
            ? 'border-[#EF4444]/60 bg-[#2A1215] text-[#FCA5A5]'
            : displaySec <= 120
            ? 'border-[#F59E0B]/60 bg-[#241B0D] text-[#FCD34D]'
            : 'border-[#222B38] bg-[#11161D] text-[#CBD5E1]'
        }`}
      >
        <Clock className="h-3 w-3" />
        <span>Auto-stop in {formatDurationMmSs(displaySec)}</span>
      </span>
      <button
        type="button"
        onClick={onReset}
        title="Reset 10-minute inactivity timeout"
        className="inline-flex items-center gap-1 rounded border border-[#222B38] bg-[#11161D] px-2 py-1 text-[11px] text-[#CBD5E1] hover:border-[#38BDF8] hover:text-[#EEF2F6] cursor-pointer"
      >
        <RotateCcw className="h-3 w-3" />
        <span>Reset 10m</span>
      </button>
    </div>
  );
});

interface UsrpClientViewProps {
  station: StationIdentity;
  bridges?: BridgeConfig[];
  allstar?: AllStarConfig;
  webPyuc?: WebPyucConfig;
  streams: AudioStreamTelemetry[];
  heard: HeardEntry[];
  isLiveHost?: boolean;
  tls?: TlsStatusInfo;
  onWebPyucUpdated?: (updated: WebPyucConfig) => void;
  onNotice?: (message: string) => void;
  onOpenHttpsSettings?: () => void;
  onOpenServices?: () => void;
  onOpenAslConfig?: () => void;
  onRefreshSnapshot?: () => Promise<void> | void;
}

export function UsrpClientView({
  station,
  bridges = [],
  allstar,
  webPyuc,
  streams,
  heard,
  isLiveHost = false,
  tls,
  onWebPyucUpdated,
  onNotice,
  onOpenHttpsSettings,
  onOpenServices,
  onOpenAslConfig,
  onRefreshSnapshot,
}: UsrpClientViewProps) {
  const config: WebPyucConfig = webPyuc ?? DEFAULT_WEB_PYUC_CONFIG;
  const assignedAslNodeNumber = (config.aslNodeNumber || WEB_PYUC_ASL_NODE_NUMBER).replace(/\D/g, '') || WEB_PYUC_ASL_NODE_NUMBER;
  const [optimisticMode, setOptimisticMode] = useState<PyucModeTab | null>(null);
  const modeSwitchSeqRef = useRef<number>(0);
  const activeMode: PyucModeTab = optimisticMode ?? config.activeMode ?? 'ASL';

  // Dedicated ASL3 node entry for Web pyUC (completely independent of cross-mode bridges)
  const assignedAslNode = useMemo(() => {
    const nodes = allstar ? getAllStarNodes(allstar) : [];
    return (
      nodes.find((n) => isWebPyucManagedNode(n, assignedAslNodeNumber)) ??
      nodes.find((n) => n.nodeNumber.replace(/\D/g, '') === assignedAslNodeNumber) ??
      null
    );
  }, [allstar, assignedAslNodeNumber]);

  const effectiveUsrpTxPort = Number(assignedAslNode?.usrpTxPort || config.usrpTxPort || WEB_PYUC_USRP_TX_PORT);
  const effectiveUsrpRxPort = Number(assignedAslNode?.usrpRxPort || config.usrpRxPort || WEB_PYUC_USRP_RX_PORT);

  const [presetBank, setPresetBank] = useState<PresetBank>(() => loadPresetBank());
  const [tgInput, setTgInput] = useState<string>(
    activeMode === 'ASL' ? '' : config.activeTalkgroup || ''
  );
  const [tuningTarget, setTuningTarget] = useState<string | null>(null);
  const [tuneError, setTuneError] = useState<string | null>(null);
  const [tuneWarning, setTuneWarning] = useState<string | null>(null);

  // Connected peers for Web pyUC's assigned ASL3 node
  const [aslConnectedPeers, setAslConnectedPeers] = useState<AslConnectedPeer[]>([]);
  const [aslNodeKeyed, setAslNodeKeyed] = useState<boolean>(false);

  // Dedicated Web pyUC Service Group (isolated systemd services + assigned ASL3 node + 10m inactivity timer)
  const [serviceGroup, setServiceGroup] = useState<WebPyucServiceGroupStatus | null>(null);
  const [serviceGroupBusy, setServiceGroupBusy] = useState<'starting' | 'stopping' | null>(null);
  const [serviceGroupError, setServiceGroupError] = useState<string | null>(null);
  const prevGroupActiveRef = useRef<boolean>(false);
  const lastActivityPingAtRef = useRef<number>(0);
  const serviceGroupInFlightRef = useRef<boolean>(false);
  const aslPeersInFlightRef = useRef<boolean>(false);

  // Standalone Web pyUC Settings drawer state
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [savingSettings, setSavingSettings] = useState(false);
  const [settingsError, setSettingsError] = useState<string | null>(null);
  const [draftConfig, setDraftConfig] = useState<WebPyucConfig>(config);

  useEffect(() => {
    setDraftConfig(config);
  }, [
    config.aslNodeNumber,
    config.usrpTxPort,
    config.usrpRxPort,
    config.dmrMasterAddress,
    config.dmrMasterPort,
    config.dmrMasterPassword,
    config.dmrTimeslot,
    config.dmrColorCode,
    config.vocoderEngine,
    config.vocoderPort,
    config.rxFrequency,
    config.txFrequency,
    config.callsignOverride,
    config.dmrIdOverride,
  ]);

  useEffect(() => {
    if (activeMode === 'ASL') {
      setTgInput('');
    } else if (activeMode === config.activeMode) {
      setTgInput(config.activeTalkgroup || '');
    } else {
      const firstPreset = presetBank[activeMode]?.find((p) => !p.isUnlink);
      setTgInput(firstPreset?.target || '');
    }
    setTuneError(null);
  }, [activeMode, config.activeMode, config.activeTalkgroup, presetBank]);

  const fetchServiceGroup = useCallback(async (force = false) => {
    if (!force && document.hidden) return;
    if (serviceGroupInFlightRef.current) return;
    serviceGroupInFlightRef.current = true;
    try {
      const res = await authFetch('/api/usrp-client/service-group', { cache: 'no-store' });
      if (!res.ok) return;
      const data = (await res.json()) as WebPyucServiceGroupStatus;
      if (prevGroupActiveRef.current && !data.active && data.lastAutoStoppedAt) {
        onNotice?.('Web pyUC service group auto-stopped after 10 minutes of inactivity.');
      }
      prevGroupActiveRef.current = data.active;
      setServiceGroup(data);
    } catch {
      // Non-fatal
    } finally {
      serviceGroupInFlightRef.current = false;
    }
  }, [onNotice]);

  useEffect(() => {
    void fetchServiceGroup(true);
    const pollId = window.setInterval(() => {
      void fetchServiceGroup(false);
    }, 8000);
    const onVisible = () => {
      if (!document.hidden) void fetchServiceGroup(true);
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearInterval(pollId);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [fetchServiceGroup]);

  const reportServiceGroupActivity = useCallback(
    async (reason: string, force = false) => {
      if (!serviceGroup?.active) return;
      const now = Date.now();
      if (!force && now - lastActivityPingAtRef.current < 15_000) return;
      lastActivityPingAtRef.current = now;
      try {
        const res = await authFetch('/api/usrp-client/service-group/activity', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ reason }),
        });
        if (!res.ok) return;
        const data = (await res.json()) as WebPyucServiceGroupStatus;
        setServiceGroup(data);
        if (force) {
          onNotice?.('Reset Web pyUC 10-minute inactivity timer.');
        }
      } catch {
        // Non-fatal
      }
    },
    [onNotice, serviceGroup?.active]
  );

  const handleManualResetTimer = useCallback(() => {
    void reportServiceGroupActivity('Manual 10m timer reset', true);
  }, [reportServiceGroupActivity]);

  // Preset editor state
  const [editingPresets, setEditingPresets] = useState(false);
  const [newPresetTarget, setNewPresetTarget] = useState('');
  const [newPresetShortName, setNewPresetShortName] = useState('');

  // Last Heard log filter
  const [heardScope, setHeardScope] = useState<'all' | 'mode'>('all');
  const [heardSearch, setHeardSearch] = useState('');

  // Audio playback state (8 kHz USRP RX stream from standalone /api/usrp-client/audio-stream)
  const [monitorAudioOn, setMonitorAudioOn] = useState(false);
  const [monitorVolume, setMonitorVolume] = useState(2.0);
  const [monitorStatus, setMonitorStatus] = useState<
    'off' | 'connecting' | 'listening' | 'receiving' | 'error'
  >('off');
  const [monitorError, setMonitorError] = useState<string | null>(null);

  // Microphone & PTT state (standalone /api/usrp-client/usrp-tx)
  const [audioInputs, setAudioInputs] = useState<MediaDeviceInfo[]>([]);
  const [selectedMicId, setSelectedMicId] = useState<string>('');
  const [txMicGain, setTxMicGain] = useState<number>(0.5);
  const [latchTx, setLatchTx] = useState<boolean>(false);
  const [pttActive, setPttActive] = useState<boolean>(false);
  const [pttElapsedSec, setPttElapsedSec] = useState<number>(0);
  const [txInputLevel, setTxInputLevel] = useState<number>(0);
  const [pttError, setPttError] = useState<string | null>(null);

  // Local 60fps scope override from live Web Audio RX/TX PCM frames
  const [localScope, setLocalScope] = useState<{
    direction: 'rx' | 'tx';
    levelDb: number;
    waveform: number[];
    updatedAt: number;
  } | null>(null);

  const audioCtxRef = useRef<AudioContext | null>(null);
  const gainNodeRef = useRef<GainNode | null>(null);
  const nextPlayTimeRef = useRef<number>(0);
  const receivingTimerRef = useRef<number | null>(null);
  const userMutedAudioRef = useRef<boolean>(false);

  const pttActiveRef = useRef(false);
  const latchTxRef = useRef(false);
  const txMicGainRef = useRef(txMicGain);
  const txAudioCtxRef = useRef<AudioContext | null>(null);
  const txCaptureHandleRef = useRef<BrowserMicCaptureHandle | null>(null);
  const txSilenceWarnTimerRef = useRef<number | null>(null);
  const txPcmChunksRef = useRef<Int16Array[]>([]);
  const txPcmSamplesRef = useRef(0);
  const txFlushTimerRef = useRef<number | null>(null);
  const pttTimerRef = useRef<number | null>(null);
  const lastLocalScopeAtRef = useRef(0);
  const localScopeClearTimerRef = useRef<number | null>(null);

  useEffect(() => {
    latchTxRef.current = latchTx;
  }, [latchTx]);

  useEffect(() => {
    txMicGainRef.current = txMicGain;
  }, [txMicGain]);

  // Poll live ASL connections ONLY when ASL mode is active (avoids running asterisk -rx in digital modes)
  const fetchAssignedAslPeers = useCallback(async (force = false) => {
    if (!assignedAslNodeNumber) return;
    if (!force && document.hidden) return;
    if (aslPeersInFlightRef.current) return;
    aslPeersInFlightRef.current = true;
    try {
      const res = await authFetch('/api/allstar/connections', { cache: 'no-store' });
      if (!res.ok) return;
      const data = (await res.json()) as AslConnectionsResponse;
      const matched = (data.nodes ?? []).find(
        (n) => !n.isRemoteSite && n.nodeNumber.replace(/\D/g, '') === assignedAslNodeNumber
      );
      const peers = matched?.connectedNodes ?? [];
      setAslConnectedPeers(peers);
      setAslNodeKeyed(peers.some((peer) => peer.isKeyed));
    } catch {
      // Non-fatal
    } finally {
      aslPeersInFlightRef.current = false;
    }
  }, [assignedAslNodeNumber]);

  useEffect(() => {
    if (activeMode !== 'ASL') return;
    void fetchAssignedAslPeers(true);
    const timer = window.setInterval(() => {
      void fetchAssignedAslPeers(false);
    }, 6000);
    return () => window.clearInterval(timer);
  }, [activeMode, fetchAssignedAslPeers]);

  // Persist customized pyUC presets to localStorage
  useEffect(() => {
    try {
      window.localStorage.setItem(PRESETS_STORAGE_KEY, JSON.stringify(presetBank));
    } catch {
      // Non-fatal
    }
  }, [presetBank]);

  // Mute speaker playback while keyed up to prevent feedback loop
  useEffect(() => {
    if (gainNodeRef.current && audioCtxRef.current) {
      gainNodeRef.current.gain.setTargetAtTime(
        pttActive ? 0 : monitorVolume,
        audioCtxRef.current.currentTime,
        0.02
      );
    }
  }, [monitorVolume, pttActive]);

  const pushLocalScope = useCallback(
    (direction: 'rx' | 'tx', samples: ArrayLike<number>, rms: number, scale = 1) => {
      const now = Date.now();
      if (now - lastLocalScopeAtRef.current < 65) return;
      lastLocalScopeAtRef.current = now;
      const n = samples.length;
      if (n === 0) return;
      const db = rms > 1e-5 ? Math.max(-60, Math.min(0, 20 * Math.log10(rms))) : -60;
      const waveform: number[] = [];
      for (let i = 0; i < 48; i++) {
        const idx = Math.min(n - 1, Math.floor((i * n) / 48));
        const val = Math.max(-1, Math.min(1, samples[idx] * scale));
        waveform.push(Number(val.toFixed(3)));
      }
      setLocalScope({
        direction,
        levelDb: Number(db.toFixed(1)),
        waveform,
        updatedAt: now,
      });
      if (localScopeClearTimerRef.current !== null) {
        window.clearTimeout(localScopeClearTimerRef.current);
      }
      localScopeClearTimerRef.current = window.setTimeout(() => {
        localScopeClearTimerRef.current = null;
        setLocalScope(null);
      }, 650);
    },
    []
  );

  useEffect(() => {
    return () => {
      if (localScopeClearTimerRef.current !== null) {
        window.clearTimeout(localScopeClearTimerRef.current);
        localScopeClearTimerRef.current = null;
      }
    };
  }, []);

  const refreshBrowserMicrophones = useCallback(async () => {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices) return;
    try {
      const list = await navigator.mediaDevices.enumerateDevices();
      const mics = list.filter((d) => d.kind === 'audioinput');
      setAudioInputs(mics);
    } catch {
      // Ignore permission errors before first PTT press
    }
  }, []);

  useEffect(() => {
    void refreshBrowserMicrophones();
  }, [refreshBrowserMicrophones]);

  const ensureAudioContext = () => {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;

    if (!audioCtxRef.current || audioCtxRef.current.state === 'closed') {
      const ctx = new AudioCtx();
      const { gainNode } = createBoostedPlaybackChain(ctx, monitorVolume);
      audioCtxRef.current = ctx;
      gainNodeRef.current = gainNode;
      nextPlayTimeRef.current = ctx.currentTime + 0.06;
    }
    if (audioCtxRef.current.state === 'suspended') {
      audioCtxRef.current.resume().catch(() => {});
    }
    return audioCtxRef.current;
  };

  // Dedicated standalone Web pyUC audio stream & PTT TX endpoints (never coupled to /api/bridges/*)
  const audioModeParam = activeMode === 'ASL' ? 'ASL' : 'DIGITAL';
  const audioStreamUrl = `/api/usrp-client/audio-stream?mode=${audioModeParam}`;
  const usrpTxUrl = '/api/usrp-client/usrp-tx';

  const enableMonitorAudioFromGesture = useCallback(() => {
    if (monitorAudioOn || userMutedAudioRef.current) return;
    const ctx = ensureAudioContext();
    if (!ctx) return;
    try {
      const unlockBuf = ctx.createBuffer(1, 1, ctx.sampleRate);
      const unlockSrc = ctx.createBufferSource();
      unlockSrc.buffer = unlockBuf;
      unlockSrc.connect(ctx.destination);
      unlockSrc.start(0);
    } catch {
      // Non-fatal
    }
    setMonitorError(null);
    setMonitorAudioOn(true);
  }, [monitorAudioOn]);

  const handleToggleMonitorAudio = () => {
    if (monitorAudioOn) {
      userMutedAudioRef.current = true;
      setMonitorAudioOn(false);
      setMonitorStatus('off');
      setMonitorError(null);
      return;
    }
    userMutedAudioRef.current = false;
    const ctx = ensureAudioContext();
    if (!ctx) {
      setMonitorStatus('error');
      setMonitorError('Web Audio API is not supported in this browser.');
      return;
    }
    try {
      const unlockBuf = ctx.createBuffer(1, 1, ctx.sampleRate);
      const unlockSrc = ctx.createBufferSource();
      unlockSrc.buffer = unlockBuf;
      unlockSrc.connect(ctx.destination);
      unlockSrc.start(0);
    } catch {
      // Non-fatal
    }
    setMonitorError(null);
    setMonitorAudioOn(true);
  };

  // Live 8kHz PCM USRP RX stream reader (standalone Web pyUC service group tap)
  useEffect(() => {
    if (!monitorAudioOn) {
      if (receivingTimerRef.current !== null) {
        window.clearTimeout(receivingTimerRef.current);
        receivingTimerRef.current = null;
      }
      if (audioCtxRef.current) {
        audioCtxRef.current.close().catch(() => {});
        audioCtxRef.current = null;
      }
      gainNodeRef.current = null;
      setMonitorStatus('off');
      return;
    }

    const controller = new AbortController();
    let cancelled = false;

    const startLivePcmStream = async () => {
      setMonitorStatus('connecting');
      setMonitorError(null);
      const ctx = ensureAudioContext();
      if (!ctx || !gainNodeRef.current) {
        setMonitorStatus('error');
        setMonitorError('Unable to initialize browser AudioContext.');
        return;
      }

      try {
        const res = await authFetch(audioStreamUrl, { signal: controller.signal });
        if (!res.ok) {
          const payload = (await res.json().catch(() => ({}))) as { error?: string };
          if (!cancelled) {
            setMonitorStatus('error');
            setMonitorError(payload.error || `Audio stream unavailable (HTTP ${res.status})`);
            setMonitorAudioOn(false);
          }
          return;
        }
        if (!res.body) {
          if (!cancelled) {
            setMonitorStatus('error');
            setMonitorError('Browser does not support streaming audio response bodies.');
            setMonitorAudioOn(false);
          }
          return;
        }

        if (!cancelled) setMonitorStatus('listening');

        const reader = res.body.getReader();
        let carryByte: number | null = null;
        let pendingChunks: Float32Array[] = [];
        let pendingSamples = 0;
        let flushTimer: number | null = null;
        nextPlayTimeRef.current = ctx.currentTime + 0.05;

        const schedulePcmSamples = (merged: Float32Array) => {
          if (cancelled || !gainNodeRef.current || merged.length === 0) return;
          if (ctx.state === 'suspended') {
            void ctx.resume().catch(() => {});
          }
          const ratio = ctx.sampleRate / 8000;
          const outLen = Math.max(1, Math.round(merged.length * ratio));
          const audioBuffer = ctx.createBuffer(1, outLen, ctx.sampleRate);
          const outCh = audioBuffer.getChannelData(0);
          if (Math.abs(ratio - 1) < 0.001) {
            outCh.set(merged);
          } else {
            for (let i = 0; i < outLen; i++) {
              const srcPos = i / ratio;
              const idx0 = Math.min(merged.length - 1, Math.floor(srcPos));
              const idx1 = Math.min(merged.length - 1, idx0 + 1);
              const frac = srcPos - idx0;
              outCh[i] = merged[idx0] * (1 - frac) + merged[idx1] * frac;
            }
          }

          const now = ctx.currentTime;
          if (nextPlayTimeRef.current < now + 0.005 || nextPlayTimeRef.current > now + 0.5) {
            nextPlayTimeRef.current = now + 0.05;
          }

          const source = ctx.createBufferSource();
          source.buffer = audioBuffer;
          source.connect(gainNodeRef.current);
          source.start(nextPlayTimeRef.current);
          nextPlayTimeRef.current += audioBuffer.duration;
        };

        const flushPending = () => {
          if (flushTimer !== null) {
            window.clearTimeout(flushTimer);
            flushTimer = null;
          }
          if (pendingSamples === 0) return;
          const merged = new Float32Array(pendingSamples);
          let offset = 0;
          for (const chunk of pendingChunks) {
            merged.set(chunk, offset);
            offset += chunk.length;
          }
          pendingChunks = [];
          pendingSamples = 0;
          schedulePcmSamples(merged);
        };

        while (!cancelled) {
          const { done, value } = await reader.read();
          if (done) {
            flushPending();
            if (!cancelled) {
              setMonitorStatus('error');
              setMonitorError('Web pyUC USRP audio stream closed. Verify the Service Group is running.');
              setMonitorAudioOn(false);
            }
            break;
          }
          if (!value || value.byteLength === 0) continue;

          let bytes: Uint8Array;
          if (carryByte !== null) {
            bytes = new Uint8Array(value.byteLength + 1);
            bytes[0] = carryByte;
            bytes.set(value, 1);
            carryByte = null;
          } else {
            bytes = value;
          }

          let usableLen = bytes.byteLength;
          if (usableLen % 2 === 1) {
            carryByte = bytes[usableLen - 1];
            usableLen -= 1;
          }
          const sampleCount = usableLen / 2;
          if (sampleCount === 0) continue;

          const samples = new Float32Array(sampleCount);
          const view = new DataView(bytes.buffer, bytes.byteOffset, usableLen);
          let sumSq = 0;
          for (let i = 0; i < sampleCount; i++) {
            const s = view.getInt16(i * 2, true) / 32768;
            samples[i] = s;
            sumSq += s * s;
          }
          const rms = Math.sqrt(sumSq / sampleCount);
          if (rms < 1e-6) continue;

          pushLocalScope('rx', samples, rms, 1);
          pendingChunks.push(samples);
          pendingSamples += sampleCount;

          if (pendingSamples >= 320) {
            flushPending();
          } else if (flushTimer === null) {
            flushTimer = window.setTimeout(() => {
              flushTimer = null;
              flushPending();
            }, 45);
          }

          setMonitorStatus('receiving');
          if (receivingTimerRef.current !== null) {
            window.clearTimeout(receivingTimerRef.current);
          }
          receivingTimerRef.current = window.setTimeout(() => {
            if (!cancelled) setMonitorStatus('listening');
          }, 500);
        }
        if (flushTimer !== null) {
          window.clearTimeout(flushTimer);
          flushTimer = null;
        }
      } catch (err) {
        if (!cancelled && (err as Error).name !== 'AbortError') {
          setMonitorStatus('error');
          setMonitorError((err as Error).message || 'Audio stream disconnected.');
          setMonitorAudioOn(false);
        }
      }
    };

    void startLivePcmStream();

    return () => {
      cancelled = true;
      controller.abort();
      if (receivingTimerRef.current !== null) {
        window.clearTimeout(receivingTimerRef.current);
        receivingTimerRef.current = null;
      }
    };
  }, [audioStreamUrl, monitorAudioOn, pushLocalScope]);

  // Browser Microphone TX capture & USRP PTT
  const cleanupBrowserTxNodes = useCallback(() => {
    if (txFlushTimerRef.current !== null) {
      window.clearInterval(txFlushTimerRef.current);
      txFlushTimerRef.current = null;
    }
    if (txSilenceWarnTimerRef.current !== null) {
      window.clearTimeout(txSilenceWarnTimerRef.current);
      txSilenceWarnTimerRef.current = null;
    }
    if (txCaptureHandleRef.current) {
      try {
        txCaptureHandleRef.current.stop();
      } catch {
        // Ignore
      }
      txCaptureHandleRef.current = null;
    }
    if (txAudioCtxRef.current) {
      txAudioCtxRef.current.close().catch(() => {});
      txAudioCtxRef.current = null;
    }
    txPcmChunksRef.current = [];
    txPcmSamplesRef.current = 0;
  }, []);

  const stopPtt = useCallback(async () => {
    const wasActive = pttActiveRef.current;
    pttActiveRef.current = false;
    setPttActive(false);
    setTxInputLevel(0);
    if (pttTimerRef.current !== null) {
      window.clearInterval(pttTimerRef.current);
      pttTimerRef.current = null;
    }
    setPttElapsedSec(0);
    cleanupBrowserTxNodes();

    if (!wasActive) return;
    try {
      await authFetch(usrpTxUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/octet-stream',
          'X-USRP-PTT': '0',
          'X-USRP-Source': 'mic',
        },
        body: new Uint8Array(0),
      });
    } catch {
      // Non-fatal
    }
  }, [cleanupBrowserTxNodes]);

  const startPtt = useCallback(async () => {
    if (pttActiveRef.current) return;
    setPttError(null);

    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      const httpsPort = tls?.httpsPort || 8443;
      const hostName = typeof window !== 'undefined' ? window.location.hostname : 'localhost';
      const portPart = httpsPort === 443 ? '' : `:${httpsPort}`;
      setPttError(
        `Browser microphone access requires HTTPS (https://${hostName}${portPart}) or localhost.`
      );
      return;
    }

    pttActiveRef.current = true;
    setPttActive(true);
    const startedAt = Date.now();
    pttTimerRef.current = window.setInterval(() => {
      setPttElapsedSec((Date.now() - startedAt) / 1000);
    }, 100);

    let ctx: AudioContext;
    try {
      ctx = createGestureAudioContext();
      txAudioCtxRef.current = ctx;
    } catch (err) {
      setPttError(`Unable to initialize microphone AudioContext: ${(err as Error).message}`);
      void stopPtt();
      return;
    }

    try {
      const captureHandle = await startBrowserMicCapture({
        ctx,
        deviceId: selectedMicId || undefined,
        getGain: () => txMicGainRef.current,
        isActive: () => pttActiveRef.current,
        onMicListRefresh: () => void refreshBrowserMicrophones(),
        onPcmFrame: (pcm16, rms) => {
          setTxInputLevel(Math.min(100, Math.round(rms * 240)));
          if (rms > 0.001) {
            setPttError((prev) => (prev && prev.startsWith('No microphone signal') ? null : prev));
          }
          pushLocalScope('tx', pcm16, rms, 1 / 32768);
          txPcmChunksRef.current.push(pcm16);
          txPcmSamplesRef.current += pcm16.length;
        },
      });
      if (!captureHandle || !pttActiveRef.current) {
        captureHandle?.stop();
        return;
      }
      txCaptureHandleRef.current = captureHandle;

      txSilenceWarnTimerRef.current = window.setTimeout(() => {
        txSilenceWarnTimerRef.current = null;
        if (!pttActiveRef.current || !txCaptureHandleRef.current) return;
        const stats = txCaptureHandleRef.current.getStats();
        if (stats.samples === 0 || stats.maxRms < 0.0004) {
          setPttError(
            stats.samples === 0
              ? 'No microphone signal captured — check browser microphone permissions.'
              : 'No microphone signal detected — check that your mic is unmuted and raise Mic Gain.'
          );
        }
      }, 750);

      void authFetch(usrpTxUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/octet-stream',
          'X-USRP-PTT': '1',
          'X-USRP-Source': 'mic',
        },
        body: new Uint8Array(0),
      }).then(async (res) => {
        if (!res.ok && pttActiveRef.current) {
          const body = (await res.json().catch(() => ({}))) as { error?: string };
          setPttError(body.error || `USRP TX unavailable (HTTP ${res.status})`);
          void stopPtt();
        }
      });

      txFlushTimerRef.current = window.setInterval(() => {
        if (!pttActiveRef.current || txPcmSamplesRef.current === 0) return;
        const totalSamples = txPcmSamplesRef.current;
        const merged = new Int16Array(totalSamples);
        let offset = 0;
        for (const chunk of txPcmChunksRef.current) {
          merged.set(chunk, offset);
          offset += chunk.length;
        }
        txPcmChunksRef.current = [];
        txPcmSamplesRef.current = 0;

        const bytes = new Uint8Array(merged.buffer, merged.byteOffset, merged.byteLength);
        void authFetch(usrpTxUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/octet-stream',
            'X-USRP-PTT': '1',
            'X-USRP-Source': 'mic',
          },
          body: bytes,
        }).then(async (res) => {
          if (!res.ok && pttActiveRef.current) {
            const body = (await res.json().catch(() => ({}))) as { error?: string };
            setPttError(body.error || `USRP TX error (HTTP ${res.status})`);
            void stopPtt();
          }
        });
      }, 60);
    } catch (err) {
      setPttError(
        `Microphone capture failed: ${(err as Error).message || 'Check browser microphone permissions.'}`
      );
      void stopPtt();
    }
  }, [pushLocalScope, refreshBrowserMicrophones, selectedMicId, stopPtt, tls?.httpsPort]);

  const handleToggleServiceGroup = async () => {
    const currentlyActive = Boolean(serviceGroup?.active);
    setServiceGroupBusy(currentlyActive ? 'stopping' : 'starting');
    setServiceGroupError(null);
    if (!currentlyActive && isLiveHost) {
      // Starting the stack is a user gesture — unlock & connect RX audio automatically unless manually muted
      enableMonitorAudioFromGesture();
    }
    try {
      if (currentlyActive && pttActiveRef.current) {
        await stopPtt();
      }
      if (currentlyActive) {
        setMonitorAudioOn(false);
      }
      const endpoint = currentlyActive
        ? '/api/usrp-client/service-group/stop'
        : '/api/usrp-client/service-group/start';
      const res = await authFetch(endpoint, { method: 'POST' });
      const payload = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        status?: WebPyucServiceGroupStatus;
        startedUnits?: string[];
        stoppedUnits?: string[];
        warnings?: string[];
        error?: string;
      };
      if (!res.ok) {
        setServiceGroupError(
          payload.error || `Failed to ${currentlyActive ? 'stop' : 'start'} service group (HTTP ${res.status})`
        );
        return;
      }
      if (payload.status) {
        prevGroupActiveRef.current = payload.status.active;
        setServiceGroup(payload.status);
      } else {
        await fetchServiceGroup(true);
      }
      if (currentlyActive) {
        setTuneWarning(null);
        onNotice?.('Stopped Web pyUC Service Group — isolated services and ports freed.');
      } else {
        if (payload.warnings && payload.warnings.length > 0) {
          setTuneWarning(payload.warnings.join(' · '));
        } else {
          setTuneWarning(null);
        }
        const warnSuffix =
          payload.warnings && payload.warnings.length > 0
            ? ` (${payload.warnings.length} warning${payload.warnings.length === 1 ? '' : 's'})`
            : '';
        onNotice?.(
          `Started Web pyUC Service Group on ASL3 Node ${
            payload.status?.aslNodeNumber || assignedAslNodeNumber
          } — auto-stops after 10 min of inactivity${warnSuffix}.`
        );
        // Refresh unit badges smoothly after non-blocking systemd startup settles
        window.setTimeout(() => void fetchServiceGroup(true), 1500);
        window.setTimeout(() => void fetchServiceGroup(true), 4500);
      }
      void onRefreshSnapshot?.();
    } catch (err) {
      setServiceGroupError((err as Error).message || 'Unable to toggle Web pyUC Service Group.');
    } finally {
      setServiceGroupBusy(null);
    }
  };

  // Spacebar PTT hotkey (supports both Hold-to-Talk and Latch TX)
  useEffect(() => {
    const isEditable = (target: EventTarget | null): boolean => {
      if (!(target instanceof HTMLElement)) return false;
      const tag = target.tagName.toLowerCase();
      return tag === 'input' || tag === 'textarea' || tag === 'select' || target.isContentEditable;
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (isEditable(e.target)) return;
      if (e.code === 'Space' || e.key === ' ') {
        e.preventDefault();
        if (e.repeat) return;
        if (latchTxRef.current) {
          if (pttActiveRef.current) void stopPtt();
          else void startPtt();
        } else {
          void startPtt();
        }
      }
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space' || e.key === ' ') {
        if (!latchTxRef.current && pttActiveRef.current) {
          e.preventDefault();
          void stopPtt();
        }
      }
    };

    const handleSafetyUnkey = () => {
      if (pttActiveRef.current) void stopPtt();
    };

    const handleVisibility = () => {
      if (document.hidden && pttActiveRef.current) void stopPtt();
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    window.addEventListener('blur', handleSafetyUnkey);
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
      window.removeEventListener('blur', handleSafetyUnkey);
      document.removeEventListener('visibilitychange', handleVisibility);
      void stopPtt();
    };
  }, [startPtt, stopPtt]);

  // Save standalone Web pyUC module settings (isolated ASL3 node, USRP ports, DMR master, vocoder)
  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingSettings(true);
    setSettingsError(null);
    try {
      const res = await authFetch('/api/usrp-client/config', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(draftConfig),
      });
      const payload = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        webPyuc?: WebPyucConfig;
        serviceGroup?: WebPyucServiceGroupStatus;
        error?: string;
      };
      if (!res.ok || !payload.webPyuc) {
        setSettingsError(payload.error || `Failed to save Web pyUC settings (HTTP ${res.status})`);
        return;
      }
      onWebPyucUpdated?.(payload.webPyuc);
      if (payload.serviceGroup) {
        setServiceGroup(payload.serviceGroup);
      }
      setSettingsOpen(false);
      onNotice?.(
        `Saved standalone Web pyUC settings (ASL3 Node ${payload.webPyuc.aslNodeNumber} · USRP ${payload.webPyuc.usrpTxPort}/${payload.webPyuc.usrpRxPort}).`
      );
      await onRefreshSnapshot?.();
    } catch (err) {
      setSettingsError((err as Error).message || 'Unable to save Web pyUC settings.');
    } finally {
      setSavingSettings(false);
    }
  };

  // Switch standalone Web pyUC mode (instant optimistic UI switch, non-blocking modeOnly API call)
  const handleSelectModeTab = async (modeTab: PyucModeTab) => {
    const seq = ++modeSwitchSeqRef.current;
    setOptimisticMode(modeTab);
    setTuneError(null);
    setTuneWarning(null);
    void reportServiceGroupActivity(`Switched Web pyUC mode to ${modeTab}`);
    try {
      const res = await authFetch('/api/usrp-client/tune', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: modeTab, modeOnly: true }),
      });
      const payload = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        webPyuc?: WebPyucConfig;
        serviceGroup?: WebPyucServiceGroupStatus;
        warnings?: string[];
        message?: string;
        error?: string;
      };
      if (seq !== modeSwitchSeqRef.current) return;
      if (!res.ok || !payload.webPyuc) {
        setOptimisticMode(null);
        setTuneError(payload.error || `Failed to switch mode to ${modeTab}`);
        return;
      }
      onWebPyucUpdated?.(payload.webPyuc);
      setOptimisticMode(null);
      if (payload.serviceGroup) {
        prevGroupActiveRef.current = payload.serviceGroup.active;
        setServiceGroup(payload.serviceGroup);
      }
      if (payload.warnings && payload.warnings.length > 0) {
        setTuneWarning(payload.warnings.join(' · '));
      }
      onNotice?.(payload.message || `Switched Web pyUC to ${modeTab} mode.`);
    } catch (err) {
      if (seq !== modeSwitchSeqRef.current) return;
      setOptimisticMode(null);
      setTuneError((err as Error).message || `Unable to switch mode to ${modeTab}.`);
    }
  };

  // Standalone tune: AllStarLink node connect in ASL mode, or Web pyUC isolated digital tune in DMR/YSF/P25/NXDN/D-STAR
  const handleTuneTarget = async (target: string, label?: string, isUnlinkPreset = false) => {
    const clean = target.trim();
    void reportServiceGroupActivity(`Tuned Web pyUC ${clean || 'target'}`);
    if (isLiveHost && !isUnlinkPreset) {
      // Tuning a target is a user gesture — unlock & connect RX audio automatically unless manually muted
      enableMonitorAudioFromGesture();
    }

    if (activeMode === 'ASL') {
      if (isUnlinkPreset) {
        void handleUnlink();
        return;
      }
      const targetNodeDigits = clean.replace(/\D/g, '');
      if (!targetNodeDigits) {
        setTuneError('Enter a numeric AllStarLink node number to link.');
        return;
      }
      setTuneError(null);
      setTuneWarning(null);
      setTuningTarget(targetNodeDigits);
      try {
        const res = await authFetch('/api/allstar/connections/action', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            siteId: 'local',
            localNode: assignedAslNodeNumber,
            targetNode: targetNodeDigits,
            action: 'connect',
          }),
        });
        const body = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          message?: string;
          error?: string;
        };
        if (!res.ok || body.ok === false) {
          setTuneError(body.error || `Unable to link Node ${targetNodeDigits} (HTTP ${res.status})`);
          return;
        }
        setTgInput(targetNodeDigits);
        onNotice?.(
          body.message || `Linked Web pyUC ASL3 Node ${assignedAslNodeNumber} → ${label || `Node ${targetNodeDigits}`}`
        );
        void fetchAssignedAslPeers(true);
      } catch (err) {
        setTuneError((err as Error).message || 'Unable to execute ASL connect command.');
      } finally {
        setTuningTarget(null);
      }
      return;
    }

    if (!clean) {
      setTuneError('Enter a talkgroup number or reflector target to tune.');
      return;
    }
    setTuneError(null);
    setTuneWarning(null);
    setTuningTarget(clean);
    try {
      const res = await authFetch('/api/usrp-client/tune', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: activeMode,
          talkgroup: clean,
          talkgroupLabel: label || (activeMode === 'DMR' || activeMode === 'P25' || activeMode === 'NXDN' ? `TG ${clean}` : clean),
        }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        webPyuc?: WebPyucConfig;
        serviceGroup?: WebPyucServiceGroupStatus;
        warnings?: string[];
        message?: string;
        error?: string;
      };
      if (!res.ok || !body.webPyuc) {
        setTuneError(body.error || `Tune failed (HTTP ${res.status})`);
        return;
      }
      setTgInput(body.webPyuc.activeTalkgroup || clean);
      onWebPyucUpdated?.(body.webPyuc);
      if (body.serviceGroup) {
        prevGroupActiveRef.current = body.serviceGroup.active;
        setServiceGroup(body.serviceGroup);
      }
      if (body.warnings && body.warnings.length > 0) {
        setTuneWarning(body.warnings.join(' · '));
      }
      onNotice?.(body.message || `Tuned Web pyUC → ${body.webPyuc.activeTalkgroupLabel || clean}`);
      window.setTimeout(() => void fetchServiceGroup(true), 1500);
    } catch (err) {
      setTuneError((err as Error).message || 'Unable to send Web pyUC tune command.');
    } finally {
      setTuningTarget(null);
    }
  };

  const handleDisconnectAslPeer = async (peerNode?: string) => {
    if (!assignedAslNodeNumber) return;
    const cleanPeer = (peerNode ?? '').replace(/\D/g, '');
    setTuneError(null);
    setTuningTarget(cleanPeer || 'all');
    try {
      const res = await authFetch('/api/allstar/connections/action', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          siteId: 'local',
          localNode: assignedAslNodeNumber,
          targetNode: cleanPeer || undefined,
          action: cleanPeer ? 'disconnect' : 'disconnect-all',
        }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        message?: string;
        error?: string;
      };
      if (!res.ok || body.ok === false) {
        setTuneError(body.error || `Disconnect failed (HTTP ${res.status})`);
        return;
      }
      onNotice?.(
        body.message ||
          (cleanPeer
            ? `Disconnected Node ${cleanPeer} from Web pyUC ASL3 Node ${assignedAslNodeNumber}`
            : `Disconnected all links on Web pyUC ASL3 Node ${assignedAslNodeNumber}`)
      );
      void fetchAssignedAslPeers(true);
    } catch (err) {
      setTuneError((err as Error).message || 'Unable to disconnect ASL node.');
    } finally {
      setTuningTarget(null);
    }
  };

  const handleUnlink = () => {
    if (activeMode === 'ASL') {
      const typedTarget = tgInput.trim().replace(/\D/g, '');
      void handleDisconnectAslPeer(typedTarget || undefined);
      return;
    }
    const modePresets = presetBank[activeMode] ?? [];
    const unlinkPreset = modePresets.find((p) => p.isUnlink);
    const unlinkCode =
      unlinkPreset?.target ??
      (activeMode === 'DMR'
        ? '4000'
        : activeMode === 'YSF'
        ? '99999'
        : activeMode === 'DSTAR'
        ? 'UNLINK'
        : '9999');
    void handleTuneTarget(unlinkCode, unlinkPreset?.label ?? `Unlink (${unlinkCode})`);
  };

  // Preset editor handlers
  const handleAddPreset = (e: React.FormEvent) => {
    e.preventDefault();
    const target = newPresetTarget.trim();
    const shortName = newPresetShortName.trim();
    if (!target) return;
    const label = shortName
      ? activeMode === 'DMR' || activeMode === 'P25' || activeMode === 'NXDN'
        ? `TG ${target} - ${shortName}`
        : activeMode === 'ASL'
        ? `Node ${target} - ${shortName}`
        : `${shortName} (${target})`
      : activeMode === 'DMR'
      ? `TG ${target}`
      : activeMode === 'ASL'
      ? `Node ${target}`
      : target;
    const nextItem: PresetTarget = {
      id: `${activeMode.toLowerCase()}-${Date.now()}`,
      target,
      label,
      shortName: shortName || target,
    };
    setPresetBank((prev) => ({
      ...prev,
      [activeMode]: [...(prev[activeMode] ?? []), nextItem],
    }));
    setNewPresetTarget('');
    setNewPresetShortName('');
  };

  const handleRemovePreset = (presetId: string) => {
    setPresetBank((prev) => ({
      ...prev,
      [activeMode]: (prev[activeMode] ?? []).filter((p) => p.id !== presetId),
    }));
  };

  const handleResetModePresets = () => {
    setPresetBank((prev) => ({
      ...prev,
      [activeMode]: DEFAULT_PRESET_BANK[activeMode],
    }));
    onNotice?.(`Restored default ${activeMode} quick-dial presets.`);
  };

  // Dedicated standalone Web pyUC telemetry stream (never binds to cross-mode bridges)
  const pyucTelemetry = useMemo(() => {
    return (
      streams.find((s) => s.bridgeId === 'web-pyuc') ??
      streams.find((s) => s.bridgeId === `local-asl-usrp-${assignedAslNodeNumber}`)
    );
  }, [assignedAslNodeNumber, streams]);

  // Merge live Web Audio RX/TX PCM waveform & dB meter into telemetry passed to AudioScopeCanvas
  const effectiveTelemetry = useMemo<AudioStreamTelemetry | undefined>(() => {
    if (!localScope) return pyucTelemetry;
    const base: AudioStreamTelemetry = pyucTelemetry ?? {
      bridgeId: 'web-pyuc',
      state: 'idle',
      rxLevelDb: -60,
      txLevelDb: -60,
      rxPeakDb: -60,
      txPeakDb: -60,
      clipping: false,
      vocoderLatencyMs: 0,
      jitterMs: 0,
      packetLossPct: 0,
      berPct: 0,
      bitrateKbps: 128,
      sampleRateHz: 8000,
      activeCallsign: null,
      activeDmrId: null,
      activeOperator: null,
      activeTalkgroup:
        activeMode === 'ASL'
          ? `ASL3 Node ${assignedAslNodeNumber}`
          : config.activeTalkgroupLabel || config.activeTalkgroup,
      activeSlot: config.dmrTimeslot,
      streamDurationSec: 0,
      codecPipeline: `Web pyUC Standalone · ASL3 Node ${assignedAslNodeNumber}`,
      waveform: new Array<number>(48).fill(0),
      updatedAt: localScope.updatedAt,
    };

    if (localScope.direction === 'tx') {
      return {
        ...base,
        state: 'tx',
        txLevelDb: localScope.levelDb,
        txPeakDb: Math.max(base.txPeakDb, localScope.levelDb),
        waveform: localScope.waveform,
        updatedAt: localScope.updatedAt,
      };
    }

    return {
      ...base,
      state: base.state === 'tx' ? 'tx' : 'rx',
      rxLevelDb: localScope.levelDb,
      rxPeakDb: Math.max(base.rxPeakDb, localScope.levelDb),
      waveform: localScope.waveform,
      updatedAt: localScope.updatedAt,
    };
  }, [
    activeMode,
    assignedAslNodeNumber,
    config.activeTalkgroup,
    config.activeTalkgroupLabel,
    config.dmrTimeslot,
    localScope,
    pyucTelemetry,
  ]);

  const currentPresets = presetBank[activeMode] ?? [];

  const filteredHeard = useMemo(() => {
    const q = heardSearch.trim().toLowerCase();
    return heard.filter((entry) => {
      if (heardScope === 'mode' && activeMode !== 'ASL') {
        const entryMode = entry.mode.toUpperCase();
        if (activeMode === 'DMR' ? entryMode !== 'DMR' && entryMode !== 'STFU' : entryMode !== activeMode) {
          return false;
        }
      }
      if (!q) return true;
      return (
        entry.callsign.toLowerCase().includes(q) ||
        entry.talkgroup.toLowerCase().includes(q) ||
        entry.mode.toLowerCase().includes(q) ||
        (entry.operator || '').toLowerCase().includes(q) ||
        (entry.dmrId || '').toLowerCase().includes(q)
      );
    });
  }, [activeMode, heard, heardScope, heardSearch]);

  const isReceiving =
    !pttActive &&
    (effectiveTelemetry?.state === 'rx' || monitorStatus === 'receiving' || aslNodeKeyed);
  const isTransmitting = pttActive || effectiveTelemetry?.state === 'tx';

  // Keep server 10-minute inactivity timer fresh while live RX or TX traffic is active
  useEffect(() => {
    if (!serviceGroup?.active) return;
    if (isTransmitting) {
      void reportServiceGroupActivity('Active Web pyUC TX');
    } else if (isReceiving) {
      void reportServiceGroupActivity('Active Web pyUC RX');
    }
  }, [isReceiving, isTransmitting, reportServiceGroupActivity, serviceGroup?.active]);

  const displayCallsign = (config.callsignOverride?.trim() || station.callsign || 'N0CALL').toUpperCase();
  const displayDmrId = config.dmrIdOverride?.replace(/\D/g, '') || station.dmrId || '';

  const heroCallsign =
    activeMode === 'ASL'
      ? isTransmitting
        ? displayCallsign
        : `NODE ${assignedAslNodeNumber}`
      : isTransmitting
      ? displayCallsign
      : effectiveTelemetry?.activeCallsign ||
        (filteredHeard[0] && isReceiving ? filteredHeard[0].callsign : null) ||
        displayCallsign;

  const heroDmrId =
    activeMode === 'ASL'
      ? displayCallsign
      : isTransmitting
      ? displayDmrId
      : effectiveTelemetry?.activeDmrId || displayDmrId;

  const heroTalkgroup =
    activeMode === 'ASL'
      ? aslConnectedPeers.length > 0
        ? `Linked: ${aslConnectedPeers.map((p) => p.nodeNumber).join(', ')}`
        : `ASL3 Node ${assignedAslNodeNumber} Standby (No Active Links)`
      : config.activeTalkgroupLabel ||
        (config.activeTalkgroup ? `TG ${config.activeTalkgroup}` : 'Not Tuned');

  const heroTimer = isTransmitting
    ? formatDurationMmSs(pttElapsedSec || effectiveTelemetry?.streamDurationSec || 0)
    : formatDurationMmSs(effectiveTelemetry?.streamDurationSec || 0);

  return (
    <div className="space-y-5">
      {/* ===================================================================== */}
      {/* TOP BAR: Standalone Web pyUC Module + Speaker + Service Group Control */}
      {/* ===================================================================== */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 rounded-md border border-[#222B38] bg-[#11161D] px-5 py-4">
        <div className="min-w-0 space-y-0.5">
          <div className="flex flex-wrap items-center gap-2.5">
            <h2 className="font-display text-base font-semibold text-[#EEF2F6] tracking-tight">
              DVSwitch USRP Client (Web pyUC)
            </h2>
            <span className="rounded border border-[#38BDF8]/35 bg-[#0C2233] px-2 py-0.5 font-mono text-[10px] font-medium text-[#7DD3FC]">
              Standalone Service Group
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs text-[#94A3B8] font-mono tabular-nums">
            <span className="text-[#CBD5E1]">{displayCallsign}</span>
            <span aria-hidden="true">·</span>
            <span>ASL3 Node {assignedAslNodeNumber}</span>
            <span aria-hidden="true">·</span>
            <span>
              USRP RX :{effectiveUsrpRxPort} / TX :{effectiveUsrpTxPort}
            </span>
            <span aria-hidden="true">·</span>
            <span>Mode {activeMode}</span>
            <span aria-hidden="true">·</span>
            <span className="inline-flex items-center gap-1.5">
              <span
                className={`h-2 w-2 rounded-full ${
                  isTransmitting
                    ? 'bg-[#EF4444]'
                    : isReceiving
                    ? 'bg-[#22C55E]'
                    : serviceGroup?.active
                    ? 'bg-[#22C55E]'
                    : 'bg-[#64748B]'
                }`}
              />
              <span className={serviceGroup?.active ? 'text-[#22C55E]' : 'text-[#94A3B8]'}>
                {isTransmitting
                  ? 'TX Keyed'
                  : isReceiving
                  ? 'RX Active'
                  : serviceGroup?.active
                  ? 'Isolated Stack Ready'
                  : 'Standby (Stopped)'}
              </span>
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => {
              setSettingsError(null);
              setSettingsOpen((v) => !v);
            }}
            className={`inline-flex h-9 items-center gap-2 rounded-md border px-3 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              settingsOpen
                ? 'border-[#38BDF8] bg-[#0F2436] text-[#EEF2F6]'
                : 'border-[#222B38] bg-[#0B0F14] text-[#CBD5E1] hover:border-[#38BDF8] hover:text-[#EEF2F6]'
            }`}
          >
            <Settings2 className="h-3.5 w-3.5 text-[#38BDF8]" />
            <span>Module Settings</span>
          </button>

          <button
            type="button"
            onClick={() => {
              void reportServiceGroupActivity('Toggled RX speaker');
              void handleToggleMonitorAudio();
            }}
            className={`inline-flex h-9 items-center gap-2 rounded-md border px-3.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              monitorAudioOn
                ? 'border-[#22C55E]/60 bg-[#0D2118] text-[#86EFAC] hover:bg-[#122D21]'
                : 'border-[#222B38] bg-[#0B0F14] text-[#CBD5E1] hover:border-[#38BDF8] hover:text-[#EEF2F6]'
            }`}
          >
            {monitorAudioOn ? (
              <Volume2 className="h-3.5 w-3.5 text-[#22C55E]" />
            ) : (
              <VolumeX className="h-3.5 w-3.5 text-[#94A3B8]" />
            )}
            <span>
              {monitorStatus === 'connecting'
                ? 'Connecting Audio...'
                : monitorAudioOn
                ? 'Speaker On'
                : 'Listen RX Audio'}
            </span>
          </button>

          <button
            type="button"
            disabled={serviceGroupBusy !== null}
            onClick={() => void handleToggleServiceGroup()}
            className={`inline-flex h-9 items-center gap-2 rounded-md border px-3.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60 ${
              serviceGroup?.active
                ? 'border-[#DC2626]/70 bg-[#2A1215] text-[#FCA5A5] hover:bg-[#3A161B]'
                : 'border-[#16A34A]/70 bg-[#0D2318] text-[#86EFAC] hover:bg-[#123022]'
            }`}
          >
            {serviceGroupBusy === 'starting' ? (
              <>
                <Power className="h-3.5 w-3.5 animate-pulse" />
                <span>Starting Stack...</span>
              </>
            ) : serviceGroupBusy === 'stopping' ? (
              <>
                <Power className="h-3.5 w-3.5 animate-pulse" />
                <span>Stopping Stack...</span>
              </>
            ) : serviceGroup?.active ? (
              <>
                <Square className="h-3.5 w-3.5 fill-current" />
                <span>Stop Service Group</span>
              </>
            ) : (
              <>
                <Play className="h-3.5 w-3.5 fill-current" />
                <span>Start Service Group</span>
              </>
            )}
          </button>
        </div>
      </div>

      {/* ===================================================================== */}
      {/* COLLAPSIBLE STANDALONE WEB pyUC MODULE SETTINGS (DECOUPLED CONFIG)    */}
      {/* ===================================================================== */}
      {settingsOpen && (
        <form
          onSubmit={(e) => void handleSaveSettings(e)}
          className="rounded-md border border-[#38BDF8]/40 bg-[#0F151E] p-5 space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1E2734] pb-3">
            <div>
              <h3 className="text-sm font-semibold text-[#EEF2F6]">
                Standalone Web pyUC Service Group Settings
              </h3>
              <p className="text-xs text-[#94A3B8]">
                Assign an isolated ASL3 USRP node and digital network credentials exclusively for Web pyUC. Cross-mode <code className="font-mono text-[#CBD5E1]">Analog_Bridge@&lt;slug&gt;</code> instances are never linked or modified.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setSettingsOpen(false)}
              className="rounded border border-[#222B38] bg-[#0B0F14] p-1.5 text-[#94A3B8] hover:text-[#EEF2F6] cursor-pointer"
              aria-label="Close settings"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          {settingsError && (
            <div className="rounded border border-[#DC2626]/50 bg-[#261114] px-3 py-2 text-xs text-[#FCA5A5]">
              {settingsError}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
            <div>
              <label className="block text-[11px] font-medium text-[#94A3B8]">
                Assigned ASL3 Node #
              </label>
              <input
                type="text"
                required
                value={draftConfig.aslNodeNumber}
                onChange={(e) =>
                  setDraftConfig((prev) => ({
                    ...prev,
                    aslNodeNumber: e.target.value.replace(/\D/g, '').slice(0, 7),
                  }))
                }
                placeholder="1801"
                className="mt-1 h-9 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 font-mono text-xs text-[#EEF2F6]"
              />
            </div>

            <div>
              <label className="block text-[11px] font-medium text-[#94A3B8]">
                ASL USRP TX Port (Listen)
              </label>
              <input
                type="number"
                required
                min={1024}
                max={65535}
                value={draftConfig.usrpTxPort}
                onChange={(e) =>
                  setDraftConfig((prev) => ({ ...prev, usrpTxPort: Number(e.target.value) }))
                }
                className="mt-1 h-9 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 font-mono text-xs text-[#EEF2F6]"
              />
            </div>

            <div>
              <label className="block text-[11px] font-medium text-[#94A3B8]">
                ASL USRP RX Port (Transmit)
              </label>
              <input
                type="number"
                required
                min={1024}
                max={65535}
                value={draftConfig.usrpRxPort}
                onChange={(e) =>
                  setDraftConfig((prev) => ({ ...prev, usrpRxPort: Number(e.target.value) }))
                }
                className="mt-1 h-9 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 font-mono text-xs text-[#EEF2F6]"
              />
            </div>

            <div>
              <label className="block text-[11px] font-medium text-[#94A3B8]">
                Vocoder Engine / Port
              </label>
              <div className="mt-1 flex gap-1.5">
                <select
                  value={draftConfig.vocoderEngine}
                  onChange={(e) =>
                    setDraftConfig((prev) => ({
                      ...prev,
                      vocoderEngine: e.target.value as WebPyucConfig['vocoderEngine'],
                    }))
                  }
                  className="h-9 flex-1 rounded-md border border-[#222B38] bg-[#0B0F14] px-2 text-xs text-[#EEF2F6]"
                >
                  <option value="md380-emu">md380-emu</option>
                  <option value="ambe3000-usb">AMBE3000 USB</option>
                  <option value="ambe-server">AMBEserver</option>
                </select>
                <input
                  type="number"
                  min={1024}
                  max={65535}
                  value={draftConfig.vocoderPort}
                  onChange={(e) =>
                    setDraftConfig((prev) => ({ ...prev, vocoderPort: Number(e.target.value) }))
                  }
                  className="h-9 w-20 rounded-md border border-[#222B38] bg-[#0B0F14] px-2 font-mono text-xs text-[#EEF2F6]"
                />
              </div>
            </div>

            <div className="sm:col-span-2">
              <label className="block text-[11px] font-medium text-[#94A3B8]">
                Standalone DMR Master Address
              </label>
              <input
                type="text"
                value={draftConfig.dmrMasterAddress}
                onChange={(e) =>
                  setDraftConfig((prev) => ({ ...prev, dmrMasterAddress: e.target.value }))
                }
                placeholder="3102.master.brandmeister.network"
                className="mt-1 h-9 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 font-mono text-xs text-[#EEF2F6]"
              />
            </div>

            <div>
              <label className="block text-[11px] font-medium text-[#94A3B8]">
                DMR Master Port
              </label>
              <input
                type="number"
                min={1024}
                max={65535}
                value={draftConfig.dmrMasterPort}
                onChange={(e) =>
                  setDraftConfig((prev) => ({ ...prev, dmrMasterPort: Number(e.target.value) }))
                }
                className="mt-1 h-9 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 font-mono text-xs text-[#EEF2F6]"
              />
            </div>

            <div>
              <label className="block text-[11px] font-medium text-[#94A3B8]">
                DMR Hotspot Password
              </label>
              <input
                type="password"
                value={draftConfig.dmrMasterPassword}
                onChange={(e) =>
                  setDraftConfig((prev) => ({ ...prev, dmrMasterPassword: e.target.value }))
                }
                placeholder="Defaults to Station BM password"
                className="mt-1 h-9 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 font-mono text-xs text-[#EEF2F6]"
              />
            </div>

            <div>
              <label className="block text-[11px] font-medium text-[#94A3B8]">
                DMR Timeslot / Color Code
              </label>
              <div className="mt-1 flex gap-1.5">
                <select
                  value={draftConfig.dmrTimeslot}
                  onChange={(e) =>
                    setDraftConfig((prev) => ({
                      ...prev,
                      dmrTimeslot: Number(e.target.value) === 1 ? 1 : 2,
                    }))
                  }
                  className="h-9 flex-1 rounded-md border border-[#222B38] bg-[#0B0F14] px-2 text-xs font-mono text-[#EEF2F6]"
                >
                  <option value={1}>TS 1</option>
                  <option value={2}>TS 2</option>
                </select>
                <input
                  type="number"
                  min={1}
                  max={15}
                  value={draftConfig.dmrColorCode}
                  onChange={(e) =>
                    setDraftConfig((prev) => ({ ...prev, dmrColorCode: Number(e.target.value) }))
                  }
                  className="h-9 w-16 rounded-md border border-[#222B38] bg-[#0B0F14] px-2 font-mono text-xs text-[#EEF2F6]"
                  title="Color Code (1-15)"
                />
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-medium text-[#94A3B8]">
                Callsign Override (Optional)
              </label>
              <input
                type="text"
                value={draftConfig.callsignOverride || ''}
                onChange={(e) =>
                  setDraftConfig((prev) => ({
                    ...prev,
                    callsignOverride: e.target.value.toUpperCase().slice(0, 16),
                  }))
                }
                placeholder={station.callsign || 'N0CALL'}
                className="mt-1 h-9 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 font-mono text-xs text-[#EEF2F6]"
              />
            </div>

            <div>
              <label className="block text-[11px] font-medium text-[#94A3B8]">
                DMR ID Override (Optional)
              </label>
              <input
                type="text"
                value={draftConfig.dmrIdOverride || ''}
                onChange={(e) =>
                  setDraftConfig((prev) => ({
                    ...prev,
                    dmrIdOverride: e.target.value.replace(/\D/g, '').slice(0, 7),
                  }))
                }
                placeholder={station.dmrId || '3100000'}
                className="mt-1 h-9 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 font-mono text-xs text-[#EEF2F6]"
              />
              <p className="mt-1 font-mono text-[10px] text-[#64748B] tabular-nums">
                BM SSID ID: <span className="text-[#38BDF8]">{resolveWebPyucRepeaterId(station, draftConfig)}</span>
                {station.brandmeisterSsid ? ' (Station Identity)' : ' (Node Suffix fallback)'}
              </p>
            </div>

            {(() => {
              const effectiveFreqs = resolveWebPyucFrequencies(draftConfig, bridges, station);
              const rxVal = draftConfig.rxFrequency ?? effectiveFreqs.rxFrequency;
              const txVal = draftConfig.txFrequency ?? effectiveFreqs.txFrequency;
              return (
                <div className="sm:col-span-2 lg:col-span-4 rounded-md border border-[#1E2734] bg-[#0B0F14] px-3.5 py-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
                    <div className="text-[11px] text-[#94A3B8]">
                      BrandMeister Registration Frequencies (
                      <span className="font-mono text-[#CBD5E1]">[Info] RXFrequency / TXFrequency</span>
                      ){' '}
                      <span className="text-[#64748B]">
                        — unique amateur simplex/duplex pair (144–148 / 222–225 / 430–449 MHz)
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        const used = new Set<number>();
                        if (station.rxFrequency) used.add(Math.round(station.rxFrequency));
                        if (station.txFrequency) used.add(Math.round(station.txFrequency));
                        for (const b of bridges) {
                          const bf = resolveBridgeFrequencies(b, station);
                          used.add(bf.rxFrequency);
                          used.add(bf.txFrequency);
                        }
                        used.add(rxVal);
                        used.add(txVal);
                        const nextFreq = pickRandomBridgeFrequencyHz(used);
                        setDraftConfig((prev) => ({
                          ...prev,
                          rxFrequency: nextFreq,
                          txFrequency: nextFreq,
                        }));
                      }}
                      className="inline-flex items-center gap-1.5 rounded-md border border-[#222B38] bg-[#181F29] px-2.5 py-1 text-[11px] font-medium text-[#CBD5E1] hover:border-[#38BDF8] cursor-pointer"
                    >
                      <Shuffle className="h-3 w-3" />
                      <span>Randomize Freq</span>
                    </button>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="flex items-center justify-between text-[11px] font-medium text-[#94A3B8]">
                        <span>RX Frequency (Hz)</span>
                        <span className="font-mono text-[#38BDF8] tabular-nums">
                          {(rxVal / 1_000_000).toFixed(4)} MHz
                        </span>
                      </label>
                      <input
                        type="number"
                        step={12500}
                        value={rxVal}
                        onChange={(e) => {
                          const val = Number(e.target.value);
                          setDraftConfig((prev) => ({
                            ...prev,
                            rxFrequency: Number.isFinite(val) ? Math.round(val) : prev.rxFrequency,
                          }));
                        }}
                        className="mt-1 h-9 w-full rounded-md border border-[#222B38] bg-[#11161D] px-3 font-mono text-xs text-[#EEF2F6] tabular-nums"
                      />
                    </div>
                    <div>
                      <label className="flex items-center justify-between text-[11px] font-medium text-[#94A3B8]">
                        <span>TX Frequency (Hz)</span>
                        <span className="font-mono text-[#38BDF8] tabular-nums">
                          {(txVal / 1_000_000).toFixed(4)} MHz
                        </span>
                      </label>
                      <input
                        type="number"
                        step={12500}
                        value={txVal}
                        onChange={(e) => {
                          const val = Number(e.target.value);
                          setDraftConfig((prev) => ({
                            ...prev,
                            txFrequency: Number.isFinite(val) ? Math.round(val) : prev.txFrequency,
                          }));
                        }}
                        className="mt-1 h-9 w-full rounded-md border border-[#222B38] bg-[#11161D] px-3 font-mono text-xs text-[#EEF2F6] tabular-nums"
                      />
                    </div>
                  </div>
                </div>
              );
            })()}

            <div className="sm:col-span-2 lg:col-span-4 flex items-center justify-end gap-2">
              {onOpenAslConfig && (
                <button
                  type="button"
                  onClick={onOpenAslConfig}
                  className="h-9 rounded-md border border-[#222B38] bg-[#0B0F14] px-3 text-xs text-[#CBD5E1] hover:border-[#38BDF8] cursor-pointer"
                >
                  ASL3 Nodes
                </button>
              )}
              <button
                type="submit"
                disabled={savingSettings}
                className="inline-flex h-9 items-center gap-1.5 rounded-md bg-[#0284C7] px-4 text-xs font-semibold text-white hover:bg-[#0369A1] disabled:opacity-60 cursor-pointer"
              >
                <Save className="h-3.5 w-3.5" />
                <span>{savingSettings ? 'Saving...' : 'Save Settings'}</span>
              </button>
            </div>
          </div>
        </form>
      )}

      {/* ===================================================================== */}
      {/* DEDICATED WEB pyUC SERVICE GROUP STRIP (7 ISOLATED UNITS + ASL3 NODE) */}
      {/* ===================================================================== */}
      <div className="rounded-md border border-[#222B38] bg-[#0F141B] px-4 py-3 space-y-2.5">
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5 min-w-0">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#EEF2F6]">
              <Server className="h-3.5 w-3.5 text-[#38BDF8]" />
              <span>DVSwitch USRP Client (Web pyUC) Service Group</span>
            </span>
            <span className="font-mono text-[11px] text-[#64748B]">
              {serviceGroup?.targetUnit || 'dvswitch-web-pyuc.target'}
            </span>
            <span
              className={`inline-flex items-center gap-1.5 rounded border px-2 py-0.5 font-mono text-[11px] ${
                serviceGroup?.active
                  ? 'border-[#22C55E]/40 bg-[#0D2118] text-[#86EFAC]'
                  : 'border-[#222B38] bg-[#11161D] text-[#94A3B8]'
              }`}
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  serviceGroup?.active ? 'bg-[#22C55E]' : 'bg-[#64748B]'
                }`}
              />
              {serviceGroup
                ? serviceGroup.active
                  ? `${serviceGroup.runningCount}/${serviceGroup.totalCount} Running`
                  : `Stopped (0/${serviceGroup.totalCount})`
                : 'Checking...'}
            </span>
            <span className="inline-flex items-center gap-1.5 rounded border border-[#38BDF8]/40 bg-[#0C2233] px-2 py-0.5 font-mono text-[11px] text-[#7DD3FC]">
              <Link2 className="h-3 w-3 text-[#38BDF8]" />
              <span>
                Assigned ASL3 Node {serviceGroup?.aslNodeNumber || assignedAslNodeNumber} · USRP :
                {serviceGroup?.aslUsrpRxPort || effectiveUsrpRxPort}/
                {serviceGroup?.aslUsrpTxPort || effectiveUsrpTxPort}
              </span>
            </span>
            {onOpenServices && (
              <button
                type="button"
                onClick={onOpenServices}
                className="text-[11px] text-[#94A3B8] hover:text-[#38BDF8] underline underline-offset-2 cursor-pointer"
              >
                View in Services
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            {serviceGroup?.active ? (
              <InactivityCountdownBadge
                remainingSec={serviceGroup.remainingSec ?? 600}
                syncKey={`${serviceGroup.lastActivityAt || ''}:${serviceGroup.remainingSec}`}
                onReset={handleManualResetTimer}
              />
            ) : (
              <span className="inline-flex items-center gap-1.5 font-mono text-[11px] text-[#94A3B8]">
                <Clock className="h-3 w-3 text-[#64748B]" />
                <span>
                  {serviceGroup?.lastAutoStoppedAt
                    ? `Auto-stopped at ${formatClockTime(serviceGroup.lastAutoStoppedAt)} (10m idle)`
                    : 'Isolated on-demand stack · 10m inactivity auto-stop'}
                </span>
              </span>
            )}
          </div>
        </div>

        {/* Dedicated Isolated Member Services Row */}
        <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
          {(serviceGroup?.units ?? [
            { unit: 'md380-emu@web_pyuc.service', label: 'MD380 Vocoder (Web pyUC)', shortLabel: 'EMU', status: 'stopped', uptimeSec: 0, memoryMb: 0 },
            { unit: 'analog_reflector.service', label: 'Analog_Reflector', shortLabel: 'AR', status: 'stopped', uptimeSec: 0, memoryMb: 0 },
            { unit: 'analog_bridge.service', label: 'Analog_Bridge (Web pyUC)', shortLabel: 'AB', status: 'stopped', uptimeSec: 0, memoryMb: 0 },
            { unit: 'mmdvm_bridge.service', label: 'MMDVM_Bridge', shortLabel: 'MMDVM', status: 'stopped', uptimeSec: 0, memoryMb: 0 },
            { unit: 'ysfgateway.service', label: 'YSFGateway', shortLabel: 'YSF', status: 'stopped', uptimeSec: 0, memoryMb: 0 },
            { unit: 'p25gateway.service', label: 'P25Gateway', shortLabel: 'P25', status: 'stopped', uptimeSec: 0, memoryMb: 0 },
            { unit: 'nxdngateway.service', label: 'NXDNGateway', shortLabel: 'NXDN', status: 'stopped', uptimeSec: 0, memoryMb: 0 },
          ]).map((u) => {
            const notFound = u.loadState === 'not-found';
            const running = !notFound && u.status === 'running';
            const errored = !notFound && u.status === 'error';
            return (
              <span
                key={u.unit}
                title={`${u.unit} — ${notFound ? 'Not installed' : running ? `Running (${u.memoryMb} MB)` : errored ? 'Fault' : 'Stopped'}`}
                className={`inline-flex items-center gap-1.5 rounded border px-2 py-0.5 font-mono text-[11px] ${
                  notFound
                    ? 'border-[#1E2734] bg-[#0B0F14] text-[#475569]'
                    : running
                    ? 'border-[#22C55E]/35 bg-[#0D2118]/70 text-[#BBF7D0]'
                    : errored
                    ? 'border-[#EF4444]/40 bg-[#2A1215]/70 text-[#FCA5A5]'
                    : 'border-[#1E2734] bg-[#0B0F14] text-[#94A3B8]'
                }`}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    notFound
                      ? 'bg-[#334155]'
                      : running
                      ? 'bg-[#22C55E]'
                      : errored
                      ? 'bg-[#EF4444]'
                      : 'bg-[#475569]'
                  }`}
                />
                <span>{u.unit}</span>
              </span>
            );
          })}
        </div>

        {serviceGroupError && (
          <div className="flex items-center justify-between gap-2 rounded border border-[#DC2626]/40 bg-[#261114] px-3 py-1.5 text-xs text-[#FCA5A5]">
            <span className="inline-flex items-center gap-1.5">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
              <span>{serviceGroupError}</span>
            </span>
            <button
              type="button"
              onClick={() => setServiceGroupError(null)}
              className="opacity-75 hover:opacity-100 cursor-pointer"
              aria-label="Dismiss service group error"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}
      </div>

      {/* ===================================================================== */}
      {/* STANDALONE MODE SELECTOR & TALKGROUP / ASL NODE TUNE BAR              */}
      {/* ===================================================================== */}
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3 rounded-md border border-[#222B38] bg-[#11161D] px-4 py-3">
        <div
          role="tablist"
          aria-label="Web pyUC Standalone Modes"
          className="flex flex-wrap items-center gap-1.5"
        >
          {MODE_TABS.map((m) => {
            const isSelected = activeMode === m.id;
            return (
              <button
                key={m.id}
                type="button"
                role="tab"
                aria-selected={isSelected}
                onClick={() => void handleSelectModeTab(m.id)}
                className={`h-9 rounded-md border px-3.5 text-xs font-mono font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  isSelected
                    ? 'border-[#38BDF8] bg-[#0F2436] text-[#EEF2F6]'
                    : 'border-[#222B38] bg-[#0B0F14] text-[#CBD5E1] hover:border-[#38BDF8]/60 hover:text-[#EEF2F6]'
                }`}
              >
                {m.label}
              </button>
            );
          })}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            const matched = currentPresets.find((p) => p.target === tgInput.trim());
            void handleTuneTarget(tgInput, matched?.label, matched?.isUnlink);
          }}
          className="flex flex-wrap items-center gap-2 flex-1 xl:justify-end"
        >
          <select
            aria-label={activeMode === 'ASL' ? 'Favorite ASL Nodes' : 'Favorite Talkgroups'}
            value={
              currentPresets.some((p) => p.target === tgInput.trim()) ? tgInput.trim() : ''
            }
            onChange={(e) => {
              const val = e.target.value;
              if (!val) return;
              const matched = currentPresets.find((p) => p.target === val);
              setTgInput(val);
              void handleTuneTarget(val, matched?.label, matched?.isUnlink);
            }}
            className="h-9 min-w-[190px] flex-1 sm:flex-none rounded-md border border-[#222B38] bg-[#0B0F14] px-3 text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none cursor-pointer"
          >
            <option value="">
              {activeMode === 'ASL'
                ? 'Select Favorite ASL Node...'
                : `Select ${activeMode} Talkgroup...`}
            </option>
            {currentPresets.map((p) => (
              <option key={p.id} value={p.target}>
                {p.label}
              </option>
            ))}
          </select>

          <input
            type="text"
            aria-label={
              activeMode === 'ASL'
                ? 'Target AllStarLink Node Number'
                : 'Direct Talkgroup or Reflector'
            }
            value={tgInput}
            onChange={(e) => setTgInput(e.target.value)}
            placeholder={
              activeMode === 'ASL'
                ? 'ASL Node #'
                : activeMode === 'DSTAR'
                ? 'REF030C'
                : 'TG / Target'
            }
            className="h-9 w-28 rounded-md border border-[#222B38] bg-[#0B0F14] px-3 font-mono text-xs text-[#EEF2F6] placeholder:text-[#64748B] focus:border-[#38BDF8] focus:outline-none tabular-nums"
          />

          <button
            type="submit"
            disabled={tuningTarget !== null}
            className="inline-flex h-9 items-center justify-center rounded-md bg-[#0284C7] px-4 text-xs font-semibold text-white hover:bg-[#0369A1] disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
          >
            {tuningTarget !== null
              ? activeMode === 'ASL'
                ? 'Linking...'
                : 'Tuning...'
              : activeMode === 'ASL'
              ? 'Link Node'
              : 'Tune'}
          </button>

          <button
            type="button"
            onClick={handleUnlink}
            disabled={tuningTarget !== null}
            title={
              activeMode === 'ASL'
                ? 'Disconnect typed node (or all links if blank)'
                : 'Disconnect / Unlink current talkgroup or reflector'
            }
            className="inline-flex h-9 items-center gap-1.5 rounded-md border border-[#DC2626]/60 bg-[#261114]/70 px-3.5 text-xs font-medium text-[#FCA5A5] hover:bg-[#261114] hover:border-[#EF4444] disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Unlink className="h-3.5 w-3.5" />
            <span>Unlink</span>
          </button>
        </form>
      </div>

      {/* Inline errors (Tune / Audio RX / Mic PTT) */}
      {(tuneError || monitorError || pttError) && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-[#DC2626]/50 bg-[#261114] px-4 py-2.5 text-xs text-[#FCA5A5]"
        >
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0 text-[#F87171]" />
            <span>{pttError || tuneError || monitorError}</span>
          </div>
          {pttError?.includes('HTTPS') && onOpenHttpsSettings && (
            <button
              type="button"
              onClick={onOpenHttpsSettings}
              className="inline-flex items-center gap-1.5 rounded border border-[#DC2626]/60 bg-[#0B0F14] px-2.5 py-1 text-[11px] font-medium text-[#FEE2E2] hover:border-[#F87171] cursor-pointer"
            >
              <Lock className="h-3 w-3" />
              <span>Open HTTPS Settings</span>
            </button>
          )}
        </div>
      )}

      {/* Non-fatal warnings (e.g., missing BrandMeister hotspot password or dvswitch.sh fallback) */}
      {tuneWarning && !tuneError && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-[#F59E0B]/50 bg-[#241B0D] px-4 py-2.5 text-xs text-[#FCD34D]"
        >
          <div className="flex items-center gap-2 min-w-0">
            <AlertTriangle className="h-4 w-4 shrink-0 text-[#F59E0B]" />
            <span>{tuneWarning}</span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {tuneWarning.toLowerCase().includes('password') && (
              <button
                type="button"
                onClick={() => setSettingsOpen(true)}
                className="inline-flex items-center gap-1.5 rounded border border-[#F59E0B]/60 bg-[#0B0F14] px-2.5 py-1 text-[11px] font-medium text-[#FEF3C7] hover:border-[#FBBF24] cursor-pointer"
              >
                <Settings2 className="h-3 w-3" />
                <span>Open Module Settings</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setTuneWarning(null)}
              className="opacity-75 hover:opacity-100 cursor-pointer"
              aria-label="Dismiss warning"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* MAIN 2-COLUMN WORKSPACE: Transceiver + Presets (Left) | Last Heard (Right) */}
      {/* ===================================================================== */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        {/* LEFT COLUMN (7 cols): Live QSO Transceiver + Quick-Dial Preset Bank */}
        <div className="lg:col-span-7 flex flex-col gap-5">
          {/* Live QSO Transceiver Card */}
          <section className="rounded-md border border-[#222B38] bg-[#11161D] p-5 space-y-4">
            {/* Transceiver Header */}
            <div className="flex items-center justify-between gap-3 border-b border-[#1E2734] pb-3">
              <span className="text-xs font-semibold text-[#94A3B8]">
                Live QSO Transceiver · Web pyUC Standalone (ASL3 Node {assignedAslNodeNumber})
              </span>
              <span className="font-mono text-xs text-[#64748B] tabular-nums">
                {isLiveHost ? 'Isolated Service Group USRP' : 'Workbench Telemetry'} · {activeMode}
              </span>
            </div>

            {/* Active Callsign / Node Display Well */}
            <div className="rounded-md border border-[#1E2734] bg-[#0B0F14] px-5 py-4 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <span
                    className={`inline-flex items-center gap-1.5 rounded px-2.5 py-1 font-mono text-[11px] font-semibold tracking-wide shrink-0 ${
                      isTransmitting
                        ? 'border border-[#EF4444]/60 bg-[#2A1215] text-[#FCA5A5]'
                        : isReceiving
                        ? 'border border-[#22C55E]/50 bg-[#0D2118] text-[#86EFAC]'
                        : 'border border-[#222B38] bg-[#11161D] text-[#94A3B8]'
                    }`}
                  >
                    <span
                      className={`h-2 w-2 rounded-full ${
                        isTransmitting
                          ? 'bg-[#EF4444]'
                          : isReceiving
                          ? 'bg-[#22C55E]'
                          : 'bg-[#475569]'
                      }`}
                    />
                    {isTransmitting ? 'TX ACTIVE' : isReceiving ? 'RX ACTIVE' : 'STANDBY'}
                  </span>

                  <div className="font-mono text-3xl sm:text-4xl font-bold tracking-wider text-[#EEF2F6] truncate">
                    {heroCallsign}
                  </div>
                </div>

                <div className="text-right shrink-0">
                  <div className="font-mono text-xl font-semibold text-[#CBD5E1] tabular-nums">
                    {heroTimer}
                  </div>
                  <div className="font-mono text-[11px] text-[#64748B]">
                    {isTransmitting ? 'TX Duration' : isReceiving ? 'QSO Timer' : 'Idle'}
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 font-mono text-xs text-[#94A3B8] tabular-nums pt-0.5">
                {heroDmrId && (
                  <>
                    <span>{activeMode === 'ASL' ? heroDmrId : `ID ${heroDmrId}`}</span>
                    <span aria-hidden="true">·</span>
                  </>
                )}
                <span className="text-[#38BDF8] font-medium">{heroTalkgroup}</span>
                <span aria-hidden="true">·</span>
                <span>
                  USRP :{effectiveUsrpRxPort}/{effectiveUsrpTxPort}
                </span>
                {activeMode !== 'ASL' && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>{activeMode}</span>
                    {activeMode === 'DMR' && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>TS{config.dmrTimeslot}</span>
                        <span aria-hidden="true">·</span>
                        <span>BM {resolveWebPyucRepeaterId(station, config)}</span>
                        <span aria-hidden="true">·</span>
                        <span>
                          {(resolveWebPyucFrequencies(config, bridges, station).rxFrequency / 1_000_000).toFixed(4)} MHz
                        </span>
                      </>
                    )}
                  </>
                )}
              </div>

              {/* Active Connected ASL Peers strip for Web pyUC's assigned ASL3 node */}
              {activeMode === 'ASL' && (
                <div className="border-t border-[#1A222E] pt-2.5 flex flex-wrap items-center gap-2 text-xs">
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[#94A3B8]">
                    <Link2 className="h-3.5 w-3.5 text-[#38BDF8]" />
                    <span>ASL3 Node {assignedAslNodeNumber} Connected Peers ({aslConnectedPeers.length}):</span>
                  </span>
                  {aslConnectedPeers.length === 0 ? (
                    <span className="text-[11px] font-mono text-[#64748B]">
                      None — dial an ASL node above or pick a preset below
                    </span>
                  ) : (
                    aslConnectedPeers.map((peer) => (
                      <span
                        key={peer.nodeNumber}
                        className="inline-flex items-center gap-1.5 rounded border border-[#222B38] bg-[#11161D] px-2 py-0.5 font-mono text-[11px] text-[#CBD5E1]"
                      >
                        <span
                          className={`h-1.5 w-1.5 rounded-full ${
                            peer.isKeyed ? 'bg-[#22C55E]' : 'bg-[#38BDF8]'
                          }`}
                        />
                        <span>{peer.nodeNumber}</span>
                        <span className="text-[10px] text-[#64748B]">{peer.mode}</span>
                        <button
                          type="button"
                          title={`Disconnect Node ${peer.nodeNumber}`}
                          onClick={() => void handleDisconnectAslPeer(peer.nodeNumber)}
                          className="ml-0.5 text-[#94A3B8] hover:text-[#FCA5A5] cursor-pointer"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </span>
                    ))
                  )}
                </div>
              )}
            </div>

            {/* Real-Time Dual RX/TX VU Meter & Oscilloscope */}
            <AudioScopeCanvas telemetry={effectiveTelemetry} />

            {/* Speaker Volume & Mic Gain Sliders */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-1">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <label htmlFor="pyuc-speaker-vol" className="text-[#94A3B8] flex items-center gap-1.5">
                    <Headphones className="h-3.5 w-3.5 text-[#38BDF8]" />
                    <span>Speaker Volume</span>
                  </label>
                  <span className="font-mono text-[#CBD5E1] tabular-nums">
                    {Math.round(monitorVolume * 100)}%
                  </span>
                </div>
                <input
                  id="pyuc-speaker-vol"
                  type="range"
                  min={0}
                  max={4}
                  step={0.1}
                  value={monitorVolume}
                  onChange={(e) => setMonitorVolume(Number(e.target.value))}
                  className="w-full accent-[#38BDF8] cursor-pointer"
                />
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <label htmlFor="pyuc-mic-gain" className="text-[#94A3B8] flex items-center gap-1.5">
                    <Mic className="h-3.5 w-3.5 text-[#38BDF8]" />
                    <span>Mic Gain</span>
                  </label>
                  <span className="font-mono text-[#CBD5E1] tabular-nums">
                    {Math.round(txMicGain * 100)}%
                    {pttActive && ` · Input ${txInputLevel}%`}
                  </span>
                </div>
                <input
                  id="pyuc-mic-gain"
                  type="range"
                  min={0.1}
                  max={4}
                  step={0.1}
                  value={txMicGain}
                  onChange={(e) => setTxMicGain(Number(e.target.value))}
                  className="w-full accent-[#38BDF8] cursor-pointer"
                />
              </div>
            </div>

            {/* Browser Microphone Selector */}
            {audioInputs.length > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <label htmlFor="pyuc-mic-device" className="text-[#94A3B8]">
                  Microphone Input
                </label>
                <select
                  id="pyuc-mic-device"
                  value={selectedMicId}
                  onChange={(e) => setSelectedMicId(e.target.value)}
                  className="h-8 max-w-xs flex-1 rounded-md border border-[#222B38] bg-[#0B0F14] px-2.5 text-xs text-[#CBD5E1] focus:border-[#38BDF8] focus:outline-none cursor-pointer"
                >
                  <option value="">System Default Microphone</option>
                  {audioInputs.map((d, idx) => (
                    <option key={d.deviceId || idx} value={d.deviceId}>
                      {d.label || `Microphone ${idx + 1}`}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {/* Tactile PTT Button + Latch TX Switch */}
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 pt-1">
              <button
                type="button"
                onMouseDown={(e) => {
                  if (e.button !== 0) return;
                  if (latchTx) {
                    if (pttActiveRef.current) void stopPtt();
                    else void startPtt();
                  } else {
                    void startPtt();
                  }
                }}
                onMouseUp={() => {
                  if (!latchTx && pttActiveRef.current) void stopPtt();
                }}
                onMouseLeave={() => {
                  if (!latchTx && pttActiveRef.current) void stopPtt();
                }}
                onTouchStart={(e) => {
                  e.preventDefault();
                  if (latchTx) {
                    if (pttActiveRef.current) void stopPtt();
                    else void startPtt();
                  } else {
                    void startPtt();
                  }
                }}
                onTouchEnd={(e) => {
                  e.preventDefault();
                  if (!latchTx && pttActiveRef.current) void stopPtt();
                }}
                className={`flex-1 flex items-center justify-center gap-2.5 h-12 rounded-md border-2 px-5 font-mono text-xs sm:text-sm font-semibold tracking-wide transition-colors select-none cursor-pointer ${
                  pttActive
                    ? 'border-[#EF4444] bg-[#DC2626] text-white shadow-sm'
                    : 'border-[#DC2626]/70 bg-[#1B1418] text-[#EEF2F6] hover:border-[#EF4444] hover:bg-[#2A1418]'
                }`}
              >
                {pttActive ? (
                  <Mic className="h-4 w-4 text-white" />
                ) : (
                  <MicOff className="h-4 w-4 text-[#F87171]" />
                )}
                <span className="whitespace-nowrap">
                  {pttActive
                    ? `TRANSMITTING · ${pttElapsedSec.toFixed(1)}s${latchTx ? ' (CLICK OR SPACE TO UNKEY)' : ''}`
                    : latchTx
                    ? 'PTT — CLICK OR PRESS SPACE TO LATCH TX'
                    : 'PTT — PRESS & HOLD (SPACE)'}
                </span>
              </button>

              <label className="inline-flex h-12 items-center justify-between sm:justify-center gap-3 rounded-md border border-[#222B38] bg-[#0B0F14] px-4 text-xs text-[#CBD5E1] whitespace-nowrap shrink-0 cursor-pointer hover:border-[#334155]">
                <span className="font-medium">Latch TX</span>
                <input
                  type="checkbox"
                  checked={latchTx}
                  onChange={(e) => {
                    const next = e.target.checked;
                    setLatchTx(next);
                    if (!next && pttActiveRef.current) {
                      void stopPtt();
                    }
                  }}
                  className="h-4 w-4 accent-[#EF4444] cursor-pointer"
                />
              </label>
            </div>

            <div className="flex items-center gap-2 text-[11px] text-[#64748B]">
              <Keyboard className="h-3.5 w-3.5 shrink-0" />
              <span>
                Hold <span className="font-mono text-[#94A3B8]">Spacebar</span> anywhere outside text inputs to key up on isolated ASL3 Node {assignedAslNodeNumber} (or toggle Latch TX).
              </span>
            </div>
          </section>

          {/* Quick-Dial Favorite Talkgroups & Macros */}
          <section className="rounded-md border border-[#222B38] bg-[#11161D] p-5 space-y-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-semibold text-[#EEF2F6]">
                Quick-Dial Presets ({activeMode})
              </div>
              <div className="flex items-center gap-2">
                {editingPresets && (
                  <button
                    type="button"
                    onClick={handleResetModePresets}
                    className="inline-flex items-center gap-1 rounded border border-[#222B38] bg-[#0B0F14] px-2.5 py-1 text-[11px] text-[#94A3B8] hover:border-[#38BDF8] hover:text-[#EEF2F6] cursor-pointer"
                  >
                    <RotateCcw className="h-3 w-3" />
                    <span>Reset Defaults</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setEditingPresets((v) => !v)}
                  className={`inline-flex items-center gap-1 rounded border px-2.5 py-1 text-[11px] font-medium cursor-pointer ${
                    editingPresets
                      ? 'border-[#38BDF8] bg-[#0F2436] text-[#EEF2F6]'
                      : 'border-[#222B38] bg-[#0B0F14] text-[#CBD5E1] hover:border-[#38BDF8]'
                  }`}
                >
                  {editingPresets ? <X className="h-3 w-3" /> : <Pencil className="h-3 w-3" />}
                  <span>{editingPresets ? 'Done Editing' : 'Edit Presets'}</span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-2.5">
              {currentPresets.map((preset) => {
                const isTuned =
                  activeMode === 'ASL'
                    ? aslConnectedPeers.some((p) => p.nodeNumber === preset.target)
                    : (config.activeTalkgroup ?? '').trim().toLowerCase() ===
                      preset.target.trim().toLowerCase();
                return (
                  <div key={preset.id} className="relative group">
                    <button
                      type="button"
                      disabled={tuningTarget !== null}
                      onClick={() => {
                        setTgInput(preset.isUnlink ? '' : preset.target);
                        void handleTuneTarget(preset.target, preset.label, preset.isUnlink);
                      }}
                      className={`w-full rounded-md border px-2.5 py-2.5 text-center transition-colors cursor-pointer disabled:opacity-50 ${
                        preset.isUnlink
                          ? 'border-[#DC2626]/50 bg-[#261114]/50 text-[#FCA5A5] hover:border-[#EF4444] hover:bg-[#261114]'
                          : isTuned
                          ? 'border-[#38BDF8] bg-[#0F2436] text-[#EEF2F6]'
                          : 'border-[#222B38] bg-[#0B0F14] text-[#CBD5E1] hover:border-[#38BDF8]/60 hover:text-[#EEF2F6]'
                      }`}
                    >
                      <div className="font-mono text-xs font-semibold tabular-nums truncate">
                        {activeMode === 'DMR' || activeMode === 'P25' || activeMode === 'NXDN'
                          ? `TG ${preset.target}`
                          : activeMode === 'ASL' && !preset.isUnlink
                          ? `Node ${preset.target}`
                          : preset.isUnlink && activeMode === 'ASL'
                          ? 'Disconnect'
                          : preset.target}
                      </div>
                      <div
                        className={`mt-0.5 text-[11px] truncate ${
                          preset.isUnlink
                            ? 'text-[#F87171]'
                            : isTuned
                            ? 'text-[#38BDF8]'
                            : 'text-[#94A3B8]'
                        }`}
                      >
                        {preset.shortName}
                      </div>
                    </button>

                    {editingPresets && (
                      <button
                        type="button"
                        aria-label={`Remove preset ${preset.label}`}
                        onClick={() => handleRemovePreset(preset.id)}
                        className="absolute -top-1.5 -right-1.5 flex h-5 w-5 items-center justify-center rounded-full border border-[#DC2626]/60 bg-[#261114] text-[#FCA5A5] hover:bg-[#DC2626] hover:text-white cursor-pointer"
                      >
                        <Trash2 className="h-2.5 w-2.5" />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>

            {editingPresets && (
              <form
                onSubmit={handleAddPreset}
                className="flex flex-wrap items-end gap-2 border-t border-[#1E2734] pt-3"
              >
                <div className="w-28">
                  <label className="block text-[11px] text-[#94A3B8]">
                    {activeMode === 'ASL' ? 'Node #' : 'TG / Target'}
                  </label>
                  <input
                    type="text"
                    required
                    value={newPresetTarget}
                    onChange={(e) => setNewPresetTarget(e.target.value)}
                    placeholder={
                      activeMode === 'ASL'
                        ? '55553'
                        : activeMode === 'DSTAR'
                        ? 'REF030C'
                        : '3106'
                    }
                    className="mt-1 h-8 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-2.5 font-mono text-xs text-[#EEF2F6]"
                  />
                </div>
                <div className="flex-1 min-w-[140px]">
                  <label className="block text-[11px] text-[#94A3B8]">Short Label</label>
                  <input
                    type="text"
                    required
                    value={newPresetShortName}
                    onChange={(e) => setNewPresetShortName(e.target.value)}
                    placeholder="e.g. SoCal Net"
                    className="mt-1 h-8 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-2.5 text-xs text-[#EEF2F6]"
                  />
                </div>
                <button
                  type="submit"
                  className="inline-flex h-8 items-center gap-1 rounded-md bg-[#0284C7] px-3 text-xs font-medium text-white hover:bg-[#0369A1] cursor-pointer"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>Add Preset</span>
                </button>
              </form>
            )}
          </section>
        </div>

        {/* RIGHT COLUMN (5 cols): Last Heard QSO Log */}
        <section className="lg:col-span-5 flex flex-col rounded-md border border-[#222B38] bg-[#11161D] overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1E2734] px-4 py-3.5">
            <div>
              <h3 className="text-sm font-semibold text-[#EEF2F6]">Last Heard QSO Log</h3>
              <div className="text-[11px] text-[#64748B] font-mono tabular-nums">
                {filteredHeard.length} {filteredHeard.length === 1 ? 'entry' : 'entries'} · Click any row to load TG
              </div>
            </div>

            {activeMode !== 'ASL' && (
              <div className="flex items-center gap-1 rounded-md border border-[#222B38] bg-[#0B0F14] p-0.5">
                <button
                  type="button"
                  onClick={() => setHeardScope('all')}
                  className={`rounded px-2.5 py-1 text-[11px] font-medium transition-colors cursor-pointer ${
                    heardScope === 'all'
                      ? 'bg-[#17202D] text-[#EEF2F6]'
                      : 'text-[#94A3B8] hover:text-[#CBD5E1]'
                  }`}
                >
                  All
                </button>
                <button
                  type="button"
                  onClick={() => setHeardScope('mode')}
                  className={`rounded px-2.5 py-1 text-[11px] font-medium transition-colors cursor-pointer ${
                    heardScope === 'mode'
                      ? 'bg-[#17202D] text-[#EEF2F6]'
                      : 'text-[#94A3B8] hover:text-[#CBD5E1]'
                  }`}
                >
                  {activeMode} Only
                </button>
              </div>
            )}
          </div>

          <div className="border-b border-[#1E2734] px-4 py-2.5 bg-[#0E131A]">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#64748B]" />
              <input
                type="text"
                value={heardSearch}
                onChange={(e) => setHeardSearch(e.target.value)}
                placeholder="Filter by callsign, mode, or talkgroup..."
                className="h-8 w-full rounded-md border border-[#222B38] bg-[#0B0F14] pl-8 pr-3 text-xs text-[#EEF2F6] placeholder:text-[#64748B] focus:border-[#38BDF8] focus:outline-none"
              />
            </div>
          </div>

          <div className="flex-1 overflow-auto max-h-[540px]">
            {filteredHeard.length === 0 ? (
              <div className="px-5 py-12 text-center space-y-1.5">
                <div className="text-xs font-medium text-[#CBD5E1]">No Stations Heard Yet</div>
                <p className="text-[11px] text-[#64748B]">
                  {heardSearch
                    ? 'No matching entries found for your search filter.'
                    : 'Incoming digital QSOs from MMDVM_Bridge will appear here in real time.'}
                </p>
              </div>
            ) : (
              <table className="w-full border-collapse text-left font-mono text-xs tabular-nums">
                <thead className="sticky top-0 bg-[#0E131A] text-[11px] text-[#94A3B8] border-b border-[#1E2734]">
                  <tr>
                    <th className="py-2 pl-4 pr-2 font-medium">Time</th>
                    <th className="py-2 px-2 font-medium">Callsign</th>
                    <th className="py-2 px-2 font-medium">Mode</th>
                    <th className="py-2 px-2 font-medium">Talkgroup</th>
                    <th className="py-2 pl-2 pr-4 text-right font-medium">Dur</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1A222E]">
                  {filteredHeard.slice(0, 50).map((entry) => {
                    const cleanTg = entry.talkgroup.replace(/^TG\s+/i, '').split(/\s+/)[0] || '';
                    return (
                      <tr
                        key={entry.id}
                        title={`Click to load ${entry.talkgroup} into Tune box`}
                        onClick={() => {
                          if (cleanTg) setTgInput(cleanTg);
                        }}
                        className="hover:bg-[#161E29] transition-colors cursor-pointer"
                      >
                        <td className="py-2.5 pl-4 pr-2 text-[11px] text-[#94A3B8] whitespace-nowrap">
                          {formatClockTime(entry.timestamp)}
                        </td>
                        <td className="py-2.5 px-2 font-semibold text-[#EEF2F6] whitespace-nowrap">
                          {entry.callsign}
                        </td>
                        <td className="py-2.5 px-2 text-[11px] text-[#38BDF8] whitespace-nowrap">
                          {entry.mode}
                        </td>
                        <td className="py-2.5 px-2 text-[11px] text-[#CBD5E1] truncate max-w-[120px]">
                          {entry.talkgroup}
                        </td>
                        <td className="py-2.5 pl-2 pr-4 text-right text-[11px] text-[#94A3B8] whitespace-nowrap">
                          {formatDurationMmSs(entry.durationSec)}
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
    </div>
  );
}
