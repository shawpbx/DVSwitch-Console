import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
  Radio,
  RotateCcw,
  Search,
  Server,
  Square,
  Trash2,
  Unlink,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type {
  AllStarConfig,
  AllStarNodeConfig,
  AslConnectedPeer,
  AslConnectionsResponse,
  AudioStreamTelemetry,
  BridgeConfig,
  DigitalMode,
  HeardEntry,
  StationIdentity,
  TlsStatusInfo,
  WebPyucServiceGroupStatus,
} from '../types/dvswitch';
import {
  getAllStarNodes,
  getBridgeDisplayName,
  getBridgeInstanceSlug,
  isLocalAslBridge,
  isWebPyucManagedNode,
  WEB_PYUC_ASL_NODE_NUMBER,
} from '../lib/generators';
import { authFetch } from '../lib/auth';
import {
  createBoostedPlaybackChain,
  createGestureAudioContext,
  startBrowserMicCapture,
  type BrowserMicCaptureHandle,
} from '../lib/browserMicCapture';
import { AudioScopeCanvas } from './AudioScopeCanvas';

export type PyucModeTab = 'DMR' | 'YSF' | 'P25' | 'NXDN' | 'DSTAR' | 'ASL';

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
  { id: 'DMR', label: 'DMR' },
  { id: 'YSF', label: 'YSF' },
  { id: 'P25', label: 'P25' },
  { id: 'NXDN', label: 'NXDN' },
  { id: 'DSTAR', label: 'D-STAR' },
  { id: 'ASL', label: 'ASL' },
];

const DEFAULT_PRESET_BANK: PresetBank = {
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
  ASL: [
    { id: 'asl-55553', target: '55553', label: 'Node 55553 - Parrot', shortName: 'Parrot' },
    { id: 'asl-2560', target: '2560', label: 'Node 2560 - WIN System', shortName: 'WIN Sys' },
    { id: 'asl-41522', target: '41522', label: 'Node 41522 - East Coast', shortName: 'East Coast' },
    { id: 'asl-27339', target: '27339', label: 'Node 27339 - WAN Repeater', shortName: 'WAN Hub' },
    { id: 'asl-unlink', target: '4000', label: 'Disconnect All Links', shortName: 'Unlink', isUnlink: true },
  ],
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

function bridgeModeToPyucTab(bridge: BridgeConfig | undefined): PyucModeTab {
  if (!bridge) return 'DMR';
  if (bridge.mode === 'STFU') return 'DMR';
  if (
    bridge.mode === 'DMR' ||
    bridge.mode === 'YSF' ||
    bridge.mode === 'P25' ||
    bridge.mode === 'NXDN' ||
    bridge.mode === 'DSTAR'
  ) {
    return bridge.mode;
  }
  return 'DMR';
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

function formatRxChannelLabel(rxChannel: AllStarNodeConfig['rxChannel']): string {
  switch (rxChannel) {
    case 'usrp':
      return 'Local USRP';
    case 'dahdi-pseudo':
      return 'DAHDI Pseudo Hub';
    case 'simpleusb':
      return 'SimpleUSB';
    case 'simpleusb-allscan':
      return 'SimpleUSB (AllScan)';
    case 'simpleusb-cmedia':
      return 'SimpleUSB (C-Media)';
    case 'simpleusb-hotspotradio-duplex':
      return 'HotspotRadio Duplex';
    case 'simpleusb-hotspotradio-pihat':
      return 'HotspotRadio PiHat';
    case 'usbradio':
      return 'USBRadio';
    default:
      return rxChannel;
  }
}

interface UsrpClientViewProps {
  station: StationIdentity;
  allstar?: AllStarConfig;
  bridges: BridgeConfig[];
  streams: AudioStreamTelemetry[];
  heard: HeardEntry[];
  isLiveHost?: boolean;
  tls?: TlsStatusInfo;
  selectedBridgeId: string;
  onSelectBridge: (id: string) => void;
  onUpdateBridge: (id: string, patch: Partial<BridgeConfig>) => Promise<void>;
  onBridgeTuned?: (updated: BridgeConfig) => void;
  onNotice?: (message: string) => void;
  onOpenHttpsSettings?: () => void;
  onOpenBridgeConfig?: () => void;
  onOpenAslConfig?: () => void;
  onRefreshSnapshot?: () => Promise<void> | void;
}

export function UsrpClientView({
  station,
  allstar,
  bridges,
  streams,
  heard,
  isLiveHost = false,
  tls,
  selectedBridgeId,
  onSelectBridge,
  onUpdateBridge,
  onBridgeTuned,
  onNotice,
  onOpenHttpsSettings,
  onOpenBridgeConfig,
  onOpenAslConfig,
  onRefreshSnapshot,
}: UsrpClientViewProps) {
  // Discover local AllStarLink / USRP nodes not bound to any configured Analog_Bridge instance
  const allLocalAslNodes = useMemo(
    () => (allstar ? getAllStarNodes(allstar) : []),
    [allstar]
  );

  const unusedLocalAslNodes = useMemo(() => {
    const usedNodeNumbers = new Set<string>();
    const validBridgeIds = new Set(bridges.map((b) => b.id));
    for (const b of bridges) {
      const clean = (b.aslNodeNumber ?? '').replace(/\D/g, '');
      if (clean) usedNodeNumbers.add(clean);
    }
    return allLocalAslNodes.filter((node) => {
      const clean = (node.nodeNumber ?? '').replace(/\D/g, '');
      if (!clean) return false;
      if (usedNodeNumbers.has(clean)) return false;
      if (node.managedByBridgeId && validBridgeIds.has(node.managedByBridgeId)) return false;
      return true;
    });
  }, [allLocalAslNodes, bridges]);

  const dedicatedWebPyucNode = useMemo(
    () =>
      unusedLocalAslNodes.find((n) => isWebPyucManagedNode(n)) ??
      allLocalAslNodes.find((n) => isWebPyucManagedNode(n)) ??
      null,
    [allLocalAslNodes, unusedLocalAslNodes]
  );

  const otherUnusedLocalAslNodes = useMemo(
    () =>
      unusedLocalAslNodes.filter(
        (n) => !dedicatedWebPyucNode || n.nodeNumber.replace(/\D/g, '') !== dedicatedWebPyucNode.nodeNumber.replace(/\D/g, '')
      ),
    [dedicatedWebPyucNode, unusedLocalAslNodes]
  );

  // Unified selection: null means follow selectedBridgeId; non-null selects a local ASL/USRP node by nodeNumber
  const [selectedLocalAslNodeNum, setSelectedLocalAslNodeNum] = useState<string | null>(() => {
    if (bridges.length === 0 && dedicatedWebPyucNode) {
      return dedicatedWebPyucNode.nodeNumber.replace(/\D/g, '');
    }
    if (bridges.length === 0 && unusedLocalAslNodes.length > 0) {
      return unusedLocalAslNodes[0].nodeNumber.replace(/\D/g, '');
    }
    return null;
  });

  // Keep selection valid if bridges or local ASL nodes change dynamically
  useEffect(() => {
    if (selectedLocalAslNodeNum) {
      const stillExists = unusedLocalAslNodes.some(
        (n) => n.nodeNumber.replace(/\D/g, '') === selectedLocalAslNodeNum
      );
      if (!stillExists) {
        if (bridges.length > 0) {
          setSelectedLocalAslNodeNum(null);
        } else if (unusedLocalAslNodes.length > 0) {
          setSelectedLocalAslNodeNum(unusedLocalAslNodes[0].nodeNumber.replace(/\D/g, ''));
        } else {
          setSelectedLocalAslNodeNum(null);
        }
      }
    } else if (bridges.length === 0 && unusedLocalAslNodes.length > 0) {
      setSelectedLocalAslNodeNum(unusedLocalAslNodes[0].nodeNumber.replace(/\D/g, ''));
    }
  }, [bridges.length, selectedLocalAslNodeNum, unusedLocalAslNodes]);

  const activeLocalAslNode = useMemo<AllStarNodeConfig | null>(() => {
    if (!selectedLocalAslNodeNum) return null;
    return (
      unusedLocalAslNodes.find(
        (n) => n.nodeNumber.replace(/\D/g, '') === selectedLocalAslNodeNum
      ) ?? null
    );
  }, [selectedLocalAslNodeNum, unusedLocalAslNodes]);

  const activeBridge = useMemo<BridgeConfig | null>(() => {
    if (activeLocalAslNode) return null;
    return bridges.find((b) => b.id === selectedBridgeId) ?? bridges[0] ?? null;
  }, [activeLocalAslNode, bridges, selectedBridgeId]);

  const isLocalAslSelection = Boolean(activeLocalAslNode);
  const localAslNodeNumber = activeLocalAslNode?.nodeNumber.replace(/\D/g, '') ?? '';
  const localAslHasUsrp =
    activeLocalAslNode?.rxChannel === 'usrp' &&
    Number(activeLocalAslNode.usrpRxPort || 0) > 0;

  const [activeMode, setActiveMode] = useState<PyucModeTab>(() =>
    activeLocalAslNode ? 'ASL' : bridgeModeToPyucTab(activeBridge ?? undefined)
  );
  const [presetBank, setPresetBank] = useState<PresetBank>(() => loadPresetBank());
  const [tgInput, setTgInput] = useState<string>(activeBridge?.talkgroup ?? '');
  const [tuningTarget, setTuningTarget] = useState<string | null>(null);
  const [tuneError, setTuneError] = useState<string | null>(null);

  // Connected peers for selected standalone local ASL node
  const [aslConnectedPeers, setAslConnectedPeers] = useState<AslConnectedPeer[]>([]);
  const [aslNodeKeyed, setAslNodeKeyed] = useState<boolean>(false);

  // Dedicated Web pyUC Service Group (5 grouped systemd services + ASL3 Node 1801 + 10m inactivity timer)
  const [serviceGroup, setServiceGroup] = useState<WebPyucServiceGroupStatus | null>(null);
  const [serviceGroupBusy, setServiceGroupBusy] = useState<'starting' | 'stopping' | null>(null);
  const [serviceGroupError, setServiceGroupError] = useState<string | null>(null);
  const [localRemainingSec, setLocalRemainingSec] = useState<number | null>(null);
  const prevGroupActiveRef = useRef<boolean>(false);
  const lastActivityPingAtRef = useRef<number>(0);

  const fetchServiceGroup = useCallback(async () => {
    try {
      const res = await authFetch('/api/usrp-client/service-group', { cache: 'no-store' });
      if (!res.ok) return;
      const data = (await res.json()) as WebPyucServiceGroupStatus;
      if (prevGroupActiveRef.current && !data.active && data.lastAutoStoppedAt) {
        onNotice?.('Web pyUC service group auto-stopped after 10 minutes of inactivity.');
      }
      prevGroupActiveRef.current = data.active;
      setServiceGroup(data);
      setLocalRemainingSec(data.active ? data.remainingSec : null);
    } catch {
      // Non-fatal
    }
  }, [onNotice]);

  useEffect(() => {
    void fetchServiceGroup();
    const pollId = window.setInterval(() => {
      void fetchServiceGroup();
    }, 5000);
    return () => window.clearInterval(pollId);
  }, [fetchServiceGroup]);

  // Smooth 1-second local countdown synced to server remainingSec
  useEffect(() => {
    if (!serviceGroup?.active) {
      setLocalRemainingSec(null);
      return;
    }
    const tickId = window.setInterval(() => {
      setLocalRemainingSec((prev) => (prev === null ? null : Math.max(0, prev - 1)));
    }, 1000);
    return () => window.clearInterval(tickId);
  }, [serviceGroup?.active]);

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
        setLocalRemainingSec(data.active ? data.remainingSec : null);
        if (force) {
          onNotice?.('Reset Web pyUC 10-minute inactivity timer.');
        }
      } catch {
        // Non-fatal
      }
    },
    [onNotice, serviceGroup?.active]
  );

  const handleToggleServiceGroup = async () => {
    const currentlyActive = Boolean(serviceGroup?.active);
    setServiceGroupBusy(currentlyActive ? 'stopping' : 'starting');
    setServiceGroupError(null);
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
        setLocalRemainingSec(payload.status.active ? payload.status.remainingSec : null);
      } else {
        await fetchServiceGroup();
      }
      if (currentlyActive) {
        onNotice?.('Stopped Web pyUC service group (5 services) — ports and resources freed.');
      } else {
        const warnSuffix =
          payload.warnings && payload.warnings.length > 0
            ? ` (${payload.warnings.length} warning${payload.warnings.length === 1 ? '' : 's'})`
            : '';
        onNotice?.(
          `Started Web pyUC service group on ASL3 Node ${
            payload.status?.aslNodeNumber || WEB_PYUC_ASL_NODE_NUMBER
          } — auto-stops after 10 min of inactivity${warnSuffix}.`
        );
      }
      await onRefreshSnapshot?.();
    } catch (err) {
      setServiceGroupError((err as Error).message || 'Unable to toggle Web pyUC service group.');
    } finally {
      setServiceGroupBusy(null);
    }
  };

  // Preset editor state
  const [editingPresets, setEditingPresets] = useState(false);
  const [newPresetTarget, setNewPresetTarget] = useState('');
  const [newPresetShortName, setNewPresetShortName] = useState('');

  // Last Heard log filter
  const [heardScope, setHeardScope] = useState<'all' | 'bridge'>('all');
  const [heardSearch, setHeardSearch] = useState('');

  // Audio playback state (8 kHz USRP RX stream)
  const [monitorAudioOn, setMonitorAudioOn] = useState(false);
  const [monitorVolume, setMonitorVolume] = useState(2.0);
  const [monitorStatus, setMonitorStatus] = useState<
    'off' | 'connecting' | 'listening' | 'receiving' | 'error'
  >('off');
  const [monitorError, setMonitorError] = useState<string | null>(null);

  // Microphone & PTT state
  const [audioInputs, setAudioInputs] = useState<MediaDeviceInfo[]>([]);
  const [selectedMicId, setSelectedMicId] = useState<string>('');
  const [txMicGain, setTxMicGain] = useState<number>(2.0);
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

  // Sync active mode & TG input when switching between bridge instances and unused local ASL nodes
  useEffect(() => {
    if (activeLocalAslNode) {
      setActiveMode('ASL');
      setTgInput('');
      setTuneError(null);
      setMonitorError(null);
      setPttError(null);
      return;
    }
    if (!activeBridge) return;
    setActiveMode(bridgeModeToPyucTab(activeBridge));
    setTgInput(activeBridge.talkgroup || '');
    setTuneError(null);
    setMonitorError(null);
    setPttError(null);
  }, [activeLocalAslNode?.nodeNumber, activeBridge?.id, activeBridge?.mode, activeBridge?.talkgroup]);

  // Poll live ASL connections for the selected unused local AllStarLink node
  const fetchLocalAslPeers = useCallback(async () => {
    if (!localAslNodeNumber) return;
    try {
      const res = await authFetch('/api/allstar/connections', { cache: 'no-store' });
      if (!res.ok) return;
      const data = (await res.json()) as AslConnectionsResponse;
      const matched = (data.nodes ?? []).find(
        (n) => !n.isRemoteSite && n.nodeNumber.replace(/\D/g, '') === localAslNodeNumber
      );
      const peers = matched?.connectedNodes ?? [];
      setAslConnectedPeers(peers);
      setAslNodeKeyed(peers.some((peer) => peer.isKeyed));
    } catch {
      // Non-fatal
    }
  }, [localAslNodeNumber]);

  useEffect(() => {
    if (!localAslNodeNumber) {
      setAslConnectedPeers([]);
      setAslNodeKeyed(false);
      return;
    }
    void fetchLocalAslPeers();
    const timer = window.setInterval(() => {
      void fetchLocalAslPeers();
    }, 5000);
    return () => window.clearInterval(timer);
  }, [fetchLocalAslPeers, localAslNodeNumber]);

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

  // Resolve the active audio stream & PTT TX endpoints for either a bridge or an unused local ASL USRP node
  const audioStreamUrl = useMemo(() => {
    if (isLocalAslSelection && localAslNodeNumber) {
      return `/api/allstar/nodes/${encodeURIComponent(localAslNodeNumber)}/audio-stream`;
    }
    if (activeBridge?.id) {
      return `/api/bridges/${encodeURIComponent(activeBridge.id)}/audio-stream`;
    }
    return null;
  }, [isLocalAslSelection, localAslNodeNumber, activeBridge?.id]);

  const usrpTxUrl = useMemo(() => {
    if (isLocalAslSelection && localAslNodeNumber) {
      return `/api/allstar/nodes/${encodeURIComponent(localAslNodeNumber)}/usrp-tx`;
    }
    if (activeBridge?.id) {
      return `/api/bridges/${encodeURIComponent(activeBridge.id)}/usrp-tx`;
    }
    return null;
  }, [isLocalAslSelection, localAslNodeNumber, activeBridge?.id]);

  const handleToggleMonitorAudio = () => {
    if (monitorAudioOn) {
      setMonitorAudioOn(false);
      setMonitorStatus('off');
      setMonitorError(null);
      return;
    }
    if (isLocalAslSelection && activeLocalAslNode && !localAslHasUsrp) {
      setMonitorError(
        `Node ${localAslNodeNumber} uses ${formatRxChannelLabel(activeLocalAslNode.rxChannel)} instead of USRP. Browser RX audio requires rxchannel = USRP on this node.`
      );
      return;
    }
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

  // Live 8kHz PCM USRP RX stream reader (works for both Bridge instances and local USRP ASL nodes)
  useEffect(() => {
    if (!monitorAudioOn || !audioStreamUrl) {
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
              setMonitorError('USRP audio stream closed. Verify the service is running.');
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
  }, [monitorAudioOn, audioStreamUrl, pushLocalScope]);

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

    if (!wasActive || !usrpTxUrl) return;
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
  }, [usrpTxUrl, cleanupBrowserTxNodes]);

  const startPtt = useCallback(async () => {
    if (!usrpTxUrl || pttActiveRef.current) return;

    if (activeBridge && !activeBridge.enabled) {
      setPttError(`${getBridgeDisplayName(activeBridge)} is disabled. Enable it before transmitting.`);
      return;
    }
    if (isLocalAslSelection && activeLocalAslNode && !localAslHasUsrp) {
      setPttError(
        `Node ${localAslNodeNumber} uses ${formatRxChannelLabel(activeLocalAslNode.rxChannel)} instead of USRP. Browser PTT requires rxchannel = USRP on this node.`
      );
      return;
    }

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
  }, [
    activeBridge,
    activeLocalAslNode,
    isLocalAslSelection,
    localAslHasUsrp,
    localAslNodeNumber,
    pushLocalScope,
    refreshBrowserMicrophones,
    selectedMicId,
    stopPtt,
    tls?.httpsPort,
    usrpTxUrl,
  ]);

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

  // Mode button click: switch to matching configured bridge or unused local ASL node
  const handleSelectModeTab = async (modeTab: PyucModeTab) => {
    setActiveMode(modeTab);
    setTuneError(null);
    void reportServiceGroupActivity(`Switched mode to ${modeTab}`);

    if (modeTab === 'ASL') {
      if (isLocalAslSelection) return;
      // Prefer the dedicated Web pyUC ASL3 node 1801 first when switching to ASL
      const preferredUnusedUsrp =
        dedicatedWebPyucNode ??
        unusedLocalAslNodes.find((n) => n.rxChannel === 'usrp') ??
        unusedLocalAslNodes[0] ??
        null;
      if (preferredUnusedUsrp) {
        if (pttActiveRef.current) void stopPtt();
        setMonitorAudioOn(false);
        const cleanNum = preferredUnusedUsrp.nodeNumber.replace(/\D/g, '');
        setSelectedLocalAslNodeNum(cleanNum);
        onNotice?.(`Connected USRP Client to local ASL Node ${cleanNum}`);
        return;
      }
      const aslBridge = bridges.find((b) => isLocalAslBridge(b));
      if (aslBridge && aslBridge.id !== activeBridge?.id) {
        setSelectedLocalAslNodeNum(null);
        onSelectBridge(aslBridge.id);
        onNotice?.(`Switched USRP Client to ${getBridgeDisplayName(aslBridge)} (ASL)`);
      }
      return;
    }

    const matchingBridge = bridges.find((b) =>
      modeTab === 'DMR' ? b.mode === 'DMR' || b.mode === 'STFU' : b.mode === modeTab
    );
    if (matchingBridge) {
      if (pttActiveRef.current) void stopPtt();
      if (isLocalAslSelection || matchingBridge.id !== activeBridge?.id) {
        setMonitorAudioOn(false);
        setSelectedLocalAslNodeNum(null);
        onSelectBridge(matchingBridge.id);
        onNotice?.(`Switched USRP Client to ${getBridgeDisplayName(matchingBridge)} (${modeTab})`);
      }
      return;
    }

    if (activeBridge) {
      const targetDigitalMode: DigitalMode = modeTab;
      try {
        await onUpdateBridge(activeBridge.id, { mode: targetDigitalMode });
      } catch {
        // Error surfaced by parent notice
      }
    }
  };

  // Live talkgroup tune (for bridges) OR AllStarLink node connect (for unused local ASL nodes)
  const handleTuneTarget = async (target: string, label?: string, isUnlinkPreset = false) => {
    const clean = target.trim();
    void reportServiceGroupActivity(`Tuned ${clean || 'target'}`);

    // Direct AllStarLink node link / disconnect when an unused local ASL node is selected
    if (isLocalAslSelection && localAslNodeNumber) {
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
      setTuningTarget(targetNodeDigits);
      try {
        const res = await authFetch('/api/allstar/connections/action', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            siteId: 'local',
            localNode: localAslNodeNumber,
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
          body.message || `Linked ASL Node ${localAslNodeNumber} → ${label || `Node ${targetNodeDigits}`}`
        );
        void fetchLocalAslPeers();
      } catch (err) {
        setTuneError((err as Error).message || 'Unable to execute ASL connect command.');
      } finally {
        setTuningTarget(null);
      }
      return;
    }

    if (!activeBridge) return;
    if (!clean) {
      setTuneError('Enter a talkgroup number or reflector target to tune.');
      return;
    }
    setTuneError(null);
    setTuningTarget(clean);
    try {
      const res = await authFetch(`/api/bridges/${encodeURIComponent(activeBridge.id)}/tune`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          talkgroup: clean,
          talkgroupLabel: label || (activeMode === 'DMR' ? `TG ${clean}` : clean),
        }),
      });
      const body = (await res.json().catch(() => ({}))) as BridgeConfig & { error?: string };
      if (!res.ok) {
        setTuneError(body.error || `Tune failed (HTTP ${res.status})`);
        return;
      }
      setTgInput(body.talkgroup || clean);
      onBridgeTuned?.(body);
      onNotice?.(`Tuned ${getBridgeDisplayName(activeBridge)} → ${body.talkgroupLabel || clean}`);
    } catch (err) {
      setTuneError((err as Error).message || 'Unable to send tune command.');
    } finally {
      setTuningTarget(null);
    }
  };

  const handleDisconnectAslPeer = async (peerNode?: string) => {
    if (!localAslNodeNumber) return;
    const cleanPeer = (peerNode ?? '').replace(/\D/g, '');
    setTuneError(null);
    setTuningTarget(cleanPeer || 'all');
    try {
      const res = await authFetch('/api/allstar/connections/action', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          siteId: 'local',
          localNode: localAslNodeNumber,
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
            ? `Disconnected Node ${cleanPeer} from ASL Node ${localAslNodeNumber}`
            : `Disconnected all links on ASL Node ${localAslNodeNumber}`)
      );
      void fetchLocalAslPeers();
    } catch (err) {
      setTuneError((err as Error).message || 'Unable to disconnect ASL node.');
    } finally {
      setTuningTarget(null);
    }
  };

  const handleUnlink = () => {
    if (isLocalAslSelection && localAslNodeNumber) {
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

  const bridgeTelemetry = useMemo(() => {
    if (isLocalAslSelection && localAslNodeNumber) {
      return (
        streams.find((s) => s.bridgeId === `local-asl-usrp-${localAslNodeNumber}`) ??
        streams.find((s) => s.bridgeId === 'analog-reflector')
      );
    }
    return activeBridge ? streams.find((s) => s.bridgeId === activeBridge.id) : undefined;
  }, [activeBridge, isLocalAslSelection, localAslNodeNumber, streams]);

  // Merge live Web Audio RX/TX PCM waveform & dB meter into telemetry passed to AudioScopeCanvas
  const effectiveTelemetry = useMemo<AudioStreamTelemetry | undefined>(() => {
    if (!localScope) return bridgeTelemetry;
    const base: AudioStreamTelemetry = bridgeTelemetry ?? {
      bridgeId: activeBridge?.id ?? `local-asl-${localAslNodeNumber}`,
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
      activeTalkgroup: isLocalAslSelection
        ? `ASL Node ${localAslNodeNumber}`
        : activeBridge?.talkgroupLabel ?? '',
      activeSlot: activeBridge?.timeslot ?? 2,
      streamDurationSec: 0,
      codecPipeline: '8 kHz USRP PCM',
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
  }, [activeBridge, bridgeTelemetry, isLocalAslSelection, localAslNodeNumber, localScope]);

  const currentPresets = presetBank[activeMode] ?? [];

  const filteredHeard = useMemo(() => {
    const q = heardSearch.trim().toLowerCase();
    return heard.filter((entry) => {
      if (heardScope === 'bridge' && activeBridge && entry.bridgeId !== activeBridge.id) {
        return false;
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
  }, [heard, heardScope, heardSearch, activeBridge]);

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

  const heroCallsign = isLocalAslSelection
    ? isTransmitting
      ? station.callsign || `NODE ${localAslNodeNumber}`
      : `NODE ${localAslNodeNumber}`
    : isTransmitting
    ? activeBridge?.callsignOverride || station.callsign || 'TX ACTIVE'
    : effectiveTelemetry?.activeCallsign ||
      (filteredHeard[0] && isReceiving ? filteredHeard[0].callsign : null) ||
      activeBridge?.callsignOverride ||
      station.callsign ||
      'STANDBY';

  const heroDmrId = isLocalAslSelection
    ? station.callsign || null
    : isTransmitting
    ? activeBridge?.dmrIdOverride || station.dmrId
    : effectiveTelemetry?.activeDmrId || activeBridge?.dmrIdOverride || station.dmrId;

  const heroTalkgroup = isLocalAslSelection
    ? aslConnectedPeers.length > 0
      ? `Linked: ${aslConnectedPeers.map((p) => p.nodeNumber).join(', ')}`
      : activeLocalAslNode?.label?.trim() || 'Local ASL Standby (No Active Links)'
    : effectiveTelemetry?.activeTalkgroup ||
      activeBridge?.talkgroupLabel ||
      (activeBridge?.talkgroup ? `TG ${activeBridge.talkgroup}` : 'Not Tuned');

  const heroTimer = isTransmitting
    ? formatDurationMmSs(pttElapsedSec || effectiveTelemetry?.streamDurationSec || 0)
    : formatDurationMmSs(effectiveTelemetry?.streamDurationSec || 0);

  // Empty state only when BOTH configured bridges AND unused local ASL nodes are empty
  if (!activeBridge && !activeLocalAslNode) {
    return (
      <div className="rounded-md border border-[#222B38] bg-[#11161D] p-10 text-center space-y-3">
        <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-md border border-[#222B38] bg-[#0B0F14] text-[#38BDF8]">
          <Radio className="h-5 w-5" />
        </div>
        <div className="text-sm font-semibold text-[#EEF2F6]">
          No Bridge Instances or Local AllStarLink Nodes Configured
        </div>
        <p className="mx-auto max-w-md text-xs text-[#94A3B8]">
          Create an Analog_Bridge instance or configure a local AllStarLink / USRP node to connect the Web pyUC USRP Client for live RX audio, Spacebar PTT transmit, and talkgroup/node control.
        </p>
        <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
          {onOpenBridgeConfig && (
            <button
              type="button"
              onClick={onOpenBridgeConfig}
              className="inline-flex items-center gap-2 rounded-md bg-[#0284C7] px-4 py-2 text-xs font-medium text-white hover:bg-[#0369A1] cursor-pointer"
            >
              <span>Configure Analog_Bridge</span>
            </button>
          )}
          {onOpenAslConfig && (
            <button
              type="button"
              onClick={onOpenAslConfig}
              className="inline-flex items-center gap-2 rounded-md border border-[#222B38] bg-[#0B0F14] px-4 py-2 text-xs font-medium text-[#CBD5E1] hover:border-[#38BDF8] hover:text-[#EEF2F6] cursor-pointer"
            >
              <span>Configure ASL3 Node</span>
            </button>
          )}
        </div>
      </div>
    );
  }

  const dropdownValue = isLocalAslSelection
    ? `asl:${localAslNodeNumber}`
    : `bridge:${activeBridge?.id ?? ''}`;

  const slug = activeBridge ? getBridgeInstanceSlug(activeBridge) : `asl_${localAslNodeNumber}`;
  const displayName = isLocalAslSelection
    ? activeLocalAslNode?.label?.trim()
      ? `ASL Node ${localAslNodeNumber} — ${activeLocalAslNode.label.trim()}`
      : `ASL Node ${localAslNodeNumber}`
    : activeBridge
    ? getBridgeDisplayName(activeBridge)
    : '';

  const isTargetLinked = isLocalAslSelection ? true : Boolean(activeBridge?.enabled);

  return (
    <div className="space-y-5">
      {/* ===================================================================== */}
      {/* TOP BAR: Title + Bridge/Local Node Selector + Speaker + Link Status   */}
      {/* ===================================================================== */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 rounded-md border border-[#222B38] bg-[#11161D] px-5 py-4">
        <div className="min-w-0 space-y-0.5">
          <h2 className="font-display text-base font-semibold text-[#EEF2F6] tracking-tight">
            DVSwitch USRP Client (Web pyUC)
          </h2>
          <div className="flex flex-wrap items-center gap-2 text-xs text-[#94A3B8] font-mono tabular-nums">
            <span className="text-[#CBD5E1]">
              {activeBridge?.callsignOverride || station.callsign}
            </span>
            <span aria-hidden="true">·</span>
            {isLocalAslSelection && activeLocalAslNode ? (
              <>
                <span>
                  {localAslHasUsrp
                    ? `Local USRP :${activeLocalAslNode.usrpRxPort}/${activeLocalAslNode.usrpTxPort || activeLocalAslNode.usrpRxPort}`
                    : formatRxChannelLabel(activeLocalAslNode.rxChannel)}
                </span>
                <span aria-hidden="true">·</span>
                <span>ASL3 Node {localAslNodeNumber}</span>
              </>
            ) : activeBridge ? (
              <>
                <span>
                  USRP :{activeBridge.usrpRxPort}/{activeBridge.usrpTxPort}
                </span>
                <span aria-hidden="true">·</span>
                <span>
                  {activeBridge.mode} · TS{activeBridge.timeslot}
                </span>
              </>
            ) : null}
            <span aria-hidden="true">·</span>
            <span className="inline-flex items-center gap-1.5">
              <span
                className={`h-2 w-2 rounded-full ${
                  isTransmitting
                    ? 'bg-[#EF4444]'
                    : isReceiving
                    ? 'bg-[#22C55E]'
                    : isTargetLinked
                    ? 'bg-[#22C55E]'
                    : 'bg-[#64748B]'
                }`}
              />
              <span className={isTargetLinked ? 'text-[#22C55E]' : 'text-[#94A3B8]'}>
                {isTransmitting
                  ? 'TX Keyed'
                  : isReceiving
                  ? 'RX Active'
                  : isLocalAslSelection
                  ? localAslHasUsrp
                    ? 'Local USRP Ready'
                    : 'ASL Control Ready'
                  : isTargetLinked
                  ? 'USRP Linked'
                  : 'Bridge Disabled'}
              </span>
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <select
            aria-label="Select Bridge Instance or Local AllStarLink/USRP Node"
            value={dropdownValue}
            onChange={(e) => {
              const val = e.target.value;
              if (pttActiveRef.current) void stopPtt();
              setMonitorAudioOn(false);
              void reportServiceGroupActivity('Changed Web pyUC target');
              if (val.startsWith('asl:')) {
                setSelectedLocalAslNodeNum(val.slice(4));
              } else if (val.startsWith('bridge:')) {
                setSelectedLocalAslNodeNum(null);
                onSelectBridge(val.slice(7));
              }
            }}
            className="h-9 max-w-[320px] rounded-md border border-[#222B38] bg-[#0B0F14] px-3 text-xs font-mono text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none cursor-pointer"
          >
            {dedicatedWebPyucNode && (
              <optgroup label="Dedicated Web pyUC Service Group (ASL3)">
                <option
                  key={`asl-${dedicatedWebPyucNode.nodeNumber.replace(/\D/g, '')}`}
                  value={`asl:${dedicatedWebPyucNode.nodeNumber.replace(/\D/g, '')}`}
                >
                  Node {dedicatedWebPyucNode.nodeNumber.replace(/\D/g, '')} — Web pyUC Exclusive (USRP :
                  {dedicatedWebPyucNode.usrpRxPort || 32801}/{dedicatedWebPyucNode.usrpTxPort || 34801})
                </option>
              </optgroup>
            )}
            {bridges.length > 0 && (
              <optgroup label="Configured Bridge Instances">
                {bridges.map((b) => (
                  <option key={`bridge-${b.id}`} value={`bridge:${b.id}`}>
                    {getBridgeDisplayName(b)} ({b.mode} · USRP :{b.usrpRxPort})
                  </option>
                ))}
              </optgroup>
            )}
            {otherUnusedLocalAslNodes.length > 0 && (
              <optgroup label="Unused Local AllStarLink / USRP Nodes">
                {otherUnusedLocalAslNodes.map((n) => {
                  const cleanNum = n.nodeNumber.replace(/\D/g, '');
                  const title = n.label?.trim() ? `Node ${cleanNum} — ${n.label.trim()}` : `Node ${cleanNum}`;
                  const detail =
                    n.rxChannel === 'usrp'
                      ? `USRP :${n.usrpRxPort || 32001}/${n.usrpTxPort || 34001}`
                      : formatRxChannelLabel(n.rxChannel);
                  return (
                    <option key={`asl-${cleanNum}`} value={`asl:${cleanNum}`}>
                      {title} ({detail})
                    </option>
                  );
                })}
              </optgroup>
            )}
          </select>

          <button
            type="button"
            onClick={() => {
              void reportServiceGroupActivity('Toggled RX speaker');
              void handleToggleMonitorAudio();
            }}
            title={
              isLocalAslSelection && !localAslHasUsrp
                ? 'Live browser RX audio requires rxchannel = USRP on this local node'
                : undefined
            }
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
      {/* DEDICATED WEB pyUC SERVICE GROUP STRIP (5 UNITS + ASL3 1801 + 10m)    */}
      {/* ===================================================================== */}
      <div className="rounded-md border border-[#222B38] bg-[#0F141B] px-4 py-3 space-y-2.5">
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5 min-w-0">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#EEF2F6]">
              <Server className="h-3.5 w-3.5 text-[#38BDF8]" />
              <span>Web pyUC Service Group</span>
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
            <button
              type="button"
              onClick={() => {
                const targetNum = serviceGroup?.aslNodeNumber || WEB_PYUC_ASL_NODE_NUMBER;
                if (pttActiveRef.current) void stopPtt();
                setMonitorAudioOn(false);
                setSelectedLocalAslNodeNum(targetNum);
                void reportServiceGroupActivity(`Selected ASL3 Node ${targetNum}`);
              }}
              title="Switch Web pyUC audio directly to dedicated local ASL3 Node 1801"
              className={`inline-flex items-center gap-1.5 rounded border px-2 py-0.5 font-mono text-[11px] transition-colors cursor-pointer ${
                isLocalAslSelection && localAslNodeNumber === (serviceGroup?.aslNodeNumber || WEB_PYUC_ASL_NODE_NUMBER)
                  ? 'border-[#38BDF8]/60 bg-[#0C2233] text-[#7DD3FC]'
                  : 'border-[#222B38] bg-[#11161D] text-[#CBD5E1] hover:border-[#38BDF8]'
              }`}
            >
              <Link2 className="h-3 w-3 text-[#38BDF8]" />
              <span>
                ASL3 Node {serviceGroup?.aslNodeNumber || WEB_PYUC_ASL_NODE_NUMBER} · USRP :
                {serviceGroup?.aslUsrpRxPort || 32801}/{serviceGroup?.aslUsrpTxPort || 34801}
              </span>
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            {serviceGroup?.active ? (
              <div className="flex items-center gap-2">
                <span
                  className={`inline-flex items-center gap-1.5 rounded border px-2.5 py-1 font-mono text-[11px] tabular-nums ${
                    localRemainingSec !== null && localRemainingSec <= 30
                      ? 'border-[#EF4444]/60 bg-[#2A1215] text-[#FCA5A5]'
                      : localRemainingSec !== null && localRemainingSec <= 120
                      ? 'border-[#F59E0B]/60 bg-[#241B0D] text-[#FCD34D]'
                      : 'border-[#222B38] bg-[#11161D] text-[#CBD5E1]'
                  }`}
                >
                  <Clock className="h-3 w-3" />
                  <span>
                    Auto-stop in {formatDurationMmSs(localRemainingSec ?? serviceGroup.remainingSec ?? 600)}
                  </span>
                </span>
                <button
                  type="button"
                  onClick={() => void reportServiceGroupActivity('Manual 10m timer reset', true)}
                  title="Reset 10-minute inactivity timeout"
                  className="inline-flex items-center gap-1 rounded border border-[#222B38] bg-[#11161D] px-2 py-1 text-[11px] text-[#CBD5E1] hover:border-[#38BDF8] hover:text-[#EEF2F6] cursor-pointer"
                >
                  <RotateCcw className="h-3 w-3" />
                  <span>Reset 10m</span>
                </button>
              </div>
            ) : (
              <span className="inline-flex items-center gap-1.5 font-mono text-[11px] text-[#94A3B8]">
                <Clock className="h-3 w-3 text-[#64748B]" />
                <span>
                  {serviceGroup?.lastAutoStoppedAt
                    ? `Auto-stopped at ${formatClockTime(serviceGroup.lastAutoStoppedAt)} (10m idle)`
                    : 'On-demand stack · 10m inactivity auto-stop'}
                </span>
              </span>
            )}
          </div>
        </div>

        {/* 5 Dedicated Member Services Row */}
        <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
          {(serviceGroup?.units ?? [
            { unit: 'analog_reflector.service', label: 'Analog_Reflector', shortLabel: 'AR', status: 'stopped', uptimeSec: 0, memoryMb: 0 },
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
      {/* MODE SELECTOR & TALKGROUP / ASL NODE TUNE BAR                         */}
      {/* ===================================================================== */}
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3 rounded-md border border-[#222B38] bg-[#11161D] px-4 py-3">
        {/* Digital Mode Selector Buttons */}
        <div
          role="tablist"
          aria-label="Digital Modes"
          className="flex flex-wrap items-center gap-1.5"
        >
          {MODE_TABS.map((m) => {
            const isSelected = activeMode === m.id;
            const hasAvailableTarget =
              m.id === 'ASL'
                ? unusedLocalAslNodes.length > 0 || bridges.some((b) => isLocalAslBridge(b))
                : bridges.some((b) =>
                    m.id === 'DMR' ? b.mode === 'DMR' || b.mode === 'STFU' : b.mode === m.id
                  );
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
                    : hasAvailableTarget
                    ? 'border-[#222B38] bg-[#0B0F14] text-[#CBD5E1] hover:border-[#38BDF8]/60 hover:text-[#EEF2F6]'
                    : 'border-[#1E2734] bg-[#0B0F14]/60 text-[#64748B] hover:border-[#334155] hover:text-[#CBD5E1]'
                }`}
              >
                {m.label}
              </button>
            );
          })}
        </div>

        {/* Talkgroup / Node Favorite Dropdown + Direct Dial + Tune/Link / Unlink */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const matched = currentPresets.find((p) => p.target === tgInput.trim());
            void handleTuneTarget(tgInput, matched?.label, matched?.isUnlink);
          }}
          className="flex flex-wrap items-center gap-2 flex-1 xl:justify-end"
        >
          <select
            aria-label={isLocalAslSelection ? 'Favorite ASL Nodes' : 'Favorite Talkgroups'}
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
              {isLocalAslSelection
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
              isLocalAslSelection
                ? 'Target AllStarLink Node Number'
                : 'Direct Talkgroup or Reflector'
            }
            value={tgInput}
            onChange={(e) => setTgInput(e.target.value)}
            placeholder={
              isLocalAslSelection
                ? 'ASL Node #'
                : activeMode === 'DSTAR'
                ? 'REF030C'
                : 'TG / Node'
            }
            className="h-9 w-28 rounded-md border border-[#222B38] bg-[#0B0F14] px-3 font-mono text-xs text-[#EEF2F6] placeholder:text-[#64748B] focus:border-[#38BDF8] focus:outline-none tabular-nums"
          />

          <button
            type="submit"
            disabled={tuningTarget !== null}
            className="inline-flex h-9 items-center justify-center rounded-md bg-[#0284C7] px-4 text-xs font-semibold text-white hover:bg-[#0369A1] disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
          >
            {tuningTarget !== null
              ? isLocalAslSelection
                ? 'Linking...'
                : 'Tuning...'
              : isLocalAslSelection
              ? 'Link Node'
              : 'Tune'}
          </button>

          <button
            type="button"
            onClick={handleUnlink}
            disabled={tuningTarget !== null}
            title={
              isLocalAslSelection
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

      {/* ===================================================================== */}
      {/* MAIN 2-COLUMN WORKSPACE: Transceiver + Presets (Left) | Last Heard (Right) */}
      {/* ===================================================================== */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        {/* LEFT COLUMN (7 cols): Live QSO Transceiver + Quick-Dial Preset Bank */}
        <div className="lg:col-span-7 flex flex-col gap-5">
          {/* Live QSO Transceiver Card */}
          <section className="rounded-md border border-[#222B38] bg-[#11161D] p-5 space-y-4">
            {/* Transceiver Header + Instance Identifier */}
            <div className="flex items-center justify-between gap-3 border-b border-[#1E2734] pb-3">
              <span className="text-xs font-semibold text-[#94A3B8]">
                Live QSO Transceiver · {displayName}
              </span>
              <span className="font-mono text-xs text-[#64748B] tabular-nums">
                {isLocalAslSelection
                  ? `Local ASL3 · ${formatRxChannelLabel(activeLocalAslNode!.rxChannel)}`
                  : `${isLiveHost ? 'Live Debian USRP' : 'Workbench Telemetry'} · Analog_Bridge-${slug}`}
              </span>
            </div>

            {/* Active Callsign / Local ASL Node Display Well */}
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
                    <span>{isLocalAslSelection ? heroDmrId : `ID ${heroDmrId}`}</span>
                    <span aria-hidden="true">·</span>
                  </>
                )}
                <span className="text-[#38BDF8] font-medium">{heroTalkgroup}</span>
                {isLocalAslSelection && activeLocalAslNode ? (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>
                      {localAslHasUsrp
                        ? `USRP :${activeLocalAslNode.usrpRxPort}/${activeLocalAslNode.usrpTxPort || activeLocalAslNode.usrpRxPort}`
                        : formatRxChannelLabel(activeLocalAslNode.rxChannel)}
                    </span>
                  </>
                ) : activeBridge ? (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>{activeBridge.mode}</span>
                    <span aria-hidden="true">·</span>
                    <span>TS{effectiveTelemetry?.activeSlot ?? activeBridge.timeslot}</span>
                  </>
                ) : null}
                {effectiveTelemetry?.activeOperator && !isTransmitting && !isLocalAslSelection && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="text-[#CBD5E1]">{effectiveTelemetry.activeOperator}</span>
                  </>
                )}
                {effectiveTelemetry && effectiveTelemetry.packetLossPct > 0 && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>Loss {effectiveTelemetry.packetLossPct.toFixed(1)}%</span>
                  </>
                )}
              </div>

              {/* Active Connected ASL Peers strip when connected to an unused local ASL node */}
              {isLocalAslSelection && (
                <div className="border-t border-[#1A222E] pt-2.5 flex flex-wrap items-center gap-2 text-xs">
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[#94A3B8]">
                    <Link2 className="h-3.5 w-3.5 text-[#38BDF8]" />
                    <span>Connected Peers ({aslConnectedPeers.length}):</span>
                  </span>
                  {aslConnectedPeers.length === 0 ? (
                    <span className="text-[11px] font-mono text-[#64748B]">
                      None — dial a node above or pick a preset below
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

            {/* Speaker Volume & Mic Gain Sliders + Mic Picker */}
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
                  min={0.5}
                  max={4}
                  step={0.1}
                  value={txMicGain}
                  onChange={(e) => setTxMicGain(Number(e.target.value))}
                  className="w-full accent-[#38BDF8] cursor-pointer"
                />
              </div>
            </div>

            {/* Optional Browser Microphone Selector */}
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
                Hold <span className="font-mono text-[#94A3B8]">Spacebar</span> anywhere outside text inputs to key up (or toggle Latch TX for hands-free transmit).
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
                const isTuned = isLocalAslSelection
                  ? aslConnectedPeers.some((p) => p.nodeNumber === preset.target)
                  : (activeBridge?.talkgroup ?? '').trim().toLowerCase() ===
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

            {activeBridge && (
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
                  onClick={() => setHeardScope('bridge')}
                  className={`rounded px-2.5 py-1 text-[11px] font-medium transition-colors cursor-pointer ${
                    heardScope === 'bridge'
                      ? 'bg-[#17202D] text-[#EEF2F6]'
                      : 'text-[#94A3B8] hover:text-[#CBD5E1]'
                  }`}
                >
                  This Bridge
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
                    : 'Incoming QSOs from MMDVM_Bridge and Analog_Bridge will appear here in real time.'}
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
