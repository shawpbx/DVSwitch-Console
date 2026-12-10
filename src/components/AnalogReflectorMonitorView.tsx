import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Clock,
  ExternalLink,
  Headphones,
  Keyboard,
  Link2,
  Lock,
  Mic,
  MicOff,
  PhoneOff,
  Power,
  Radio,
  RefreshCw,
  Search,
  Settings,
  Sliders,
  Unlink,
  Volume2,
  VolumeX,
  Zap,
} from 'lucide-react';
import type {
  AllStarConfig,
  AnalogReflectorConfig,
  AnalogReflectorMode,
  AslConnectionsResponse,
  AudioStreamTelemetry,
  BridgeConfig,
  DigitalMode,
  HeardEntry,
  Qx18bConfig,
  StationIdentity,
  TlsStatusInfo,
} from '../types/dvswitch';
import {
  getAllStarNodes,
  getBridgeInstanceSlug,
  isLocalAslBridge,
  isQx18bManagedNode,
} from '../lib/generators';
import { authFetch } from '../lib/auth';
import {
  createBoostedPlaybackChain,
  createGestureAudioContext,
  startBrowserMicCapture,
  type BrowserMicCaptureHandle,
} from '../lib/browserMicCapture';
import { AudioScopeCanvas } from './AudioScopeCanvas';

interface HostEntry {
  id: string;
  name: string;
  description: string;
  address: string;
  port: number;
  isPrivate?: boolean;
}

interface AnalogReflectorMonitorViewProps {
  config: AnalogReflectorConfig;
  station: StationIdentity;
  allstar: AllStarConfig;
  bridges: BridgeConfig[];
  streams: AudioStreamTelemetry[];
  heard: HeardEntry[];
  qx18b?: Qx18bConfig;
  isLiveHost?: boolean;
  tls?: TlsStatusInfo;
  enabled: boolean;
  togglingEnabled?: boolean;
  isTabVisible?: boolean;
  inactivityRemainingSec?: number | null;
  onToggleEnabled: (nextEnabled: boolean) => Promise<void> | void;
  onUserActivity?: () => void;
  onUpdateBridge: (id: string, patch: Partial<BridgeConfig>) => Promise<void>;
  onTuned: (updated: AnalogReflectorConfig, message: string) => void;
  onOpenAslConfig?: () => void;
  onOpenHttpsSettings?: () => void;
  onOpenReflectorConfig?: () => void;
}

const DIGITAL_MODES: DigitalMode[] = ['STFU', 'DMR', 'YSF', 'P25', 'NXDN', 'DSTAR'];

const MODE_PRESETS: Record<
  DigitalMode,
  { id: string; label: string }[]
> = {
  STFU: [
    { id: '91', label: 'TG 91 Worldwide' },
    { id: '3100', label: 'TG 3100 USA' },
    { id: '31000', label: 'TG 31000' },
    { id: '9990', label: 'TG 9990 Parrot' },
    { id: '4000', label: 'TG 4000 Disconnect' },
  ],
  DMR: [
    { id: '91', label: 'TG 91 Worldwide' },
    { id: '3100', label: 'TG 3100 USA' },
    { id: '31000', label: 'TG 31000' },
    { id: '9990', label: 'TG 9990 Parrot' },
    { id: '4000', label: 'TG 4000 Disconnect' },
  ],
  YSF: [
    { id: '89604', label: 'AmericaLink (89604)' },
    { id: '46375', label: 'YSF-USA (46375)' },
    { id: '00001', label: 'YSF Parrot (00001)' },
  ],
  P25: [
    { id: '10200', label: 'TG 10200 Worldwide' },
    { id: '10100', label: 'TG 10100 North America' },
    { id: '10', label: 'TG 10 Parrot' },
    { id: '9999', label: 'TG 9999 Unlink' },
  ],
  NXDN: [
    { id: '65000', label: 'TG 65000 Worldwide' },
    { id: '65100', label: 'TG 65100 North America' },
    { id: '10', label: 'TG 10 Parrot' },
    { id: '9999', label: 'TG 9999 Unlink' },
  ],
  DSTAR: [
    { id: 'REF001C', label: 'REF001C Mega' },
    { id: 'REF030C', label: 'REF030C USA' },
    { id: 'XRF001C', label: 'XRF001C' },
    { id: 'DCS006A', label: 'DCS006A' },
    { id: 'U', label: 'Unlink (U)' },
  ],
};

function getDisconnectTarget(mode: DigitalMode): { id: string; label: string } {
  switch (mode) {
    case 'DMR':
    case 'STFU':
      return { id: '4000', label: 'Disconnected (4000)' };
    case 'YSF':
      return { id: 'disconnect', label: 'Disconnected' };
    case 'DSTAR':
      return { id: 'U', label: 'Unlinked (U)' };
    case 'P25':
    case 'NXDN':
      return { id: '9999', label: 'Unlinked (9999)' };
  }
}

function getDefaultTgPlaceholder(mode: DigitalMode): string {
  switch (mode) {
    case 'STFU':
    case 'DMR':
      return 'e.g. 91, 3100, 9990, 4000';
    case 'YSF':
      return 'e.g. 89604 or reflector.host:42000';
    case 'P25':
      return 'e.g. 10200, 10100, 9999';
    case 'NXDN':
      return 'e.g. 65000, 65100, 9999';
    case 'DSTAR':
      return 'e.g. REF001C, REF030C, XRF001C, U';
  }
}

function formatTime(iso: string): string {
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

export function AnalogReflectorMonitorView({
  config,
  station,
  allstar,
  bridges,
  streams,
  heard,
  qx18b,
  isLiveHost = false,
  tls,
  enabled,
  togglingEnabled = false,
  isTabVisible = true,
  inactivityRemainingSec = null,
  onToggleEnabled,
  onUserActivity,
  onUpdateBridge,
  onTuned,
  onOpenAslConfig,
  onOpenHttpsSettings,
  onOpenReflectorConfig,
}: AnalogReflectorMonitorViewProps) {
  const activeMode: AnalogReflectorMode = config.activeMode ?? 'DMR';
  const isAslStandalone = activeMode === 'ASL';
  const activeTalkgroup = config.activeTalkgroup ?? '91';
  const activeTalkgroupLabel = config.activeTalkgroupLabel || activeTalkgroup;

  // Any configured AllStarLink node using the USRP driver that is NOT currently used by an Analog_Bridge
  const allAslNodes = useMemo(() => getAllStarNodes(allstar), [allstar]);
  const usedBridgeAslNodes = useMemo(() => {
    const set = new Set<string>();
    for (const b of bridges) {
      if (isLocalAslBridge(b)) {
        const clean = (b.aslNodeNumber ?? '').replace(/\D/g, '').trim();
        if (clean) set.add(clean);
      }
    }
    return set;
  }, [bridges]);

  const unusedUsrpAslNodes = useMemo(
    () =>
      allAslNodes.filter((n) => {
        if (isQx18bManagedNode(n)) return false;
        const clean = n.nodeNumber.replace(/\D/g, '').trim();
        if (!clean || n.rxChannel !== 'usrp') return false;
        return !usedBridgeAslNodes.has(clean);
      }),
    [allAslNodes, usedBridgeAslNodes]
  );

  const defaultUnusedNodeNum =
    unusedUsrpAslNodes[0]?.nodeNumber.replace(/\D/g, '') || '';
  const configuredActiveAslNum = (config.activeAslNode || '').replace(/\D/g, '');
  const activeAslNodeNum =
    (configuredActiveAslNum &&
    unusedUsrpAslNodes.some((n) => n.nodeNumber.replace(/\D/g, '') === configuredActiveAslNum)
      ? configuredActiveAslNum
      : '') || defaultUnusedNodeNum;

  // Match the Analog_Bridge serving the active digital mode (null in ASL Standalone mode)
  const matchedBridge = useMemo(() => {
    if (isAslStandalone) return null;
    return (
      bridges.find((b) => b.enabled && b.mode === activeMode) ??
      bridges.find((b) => b.mode === activeMode) ??
      bridges.find((b) => b.enabled) ??
      bridges[0] ??
      null
    );
  }, [bridges, activeMode, isAslStandalone]);

  const sseTelemetry = useMemo(() => {
    const arStream = streams.find((s) => s.bridgeId === 'analog-reflector');
    const bridgeStream = matchedBridge
      ? streams.find((s) => s.bridgeId === matchedBridge.id)
      : undefined;
    if (isAslStandalone) return arStream;
    if (arStream && arStream.state !== 'idle') return arStream;
    return bridgeStream ?? arStream;
  }, [matchedBridge, streams, isAslStandalone]);

  const [localScope, setLocalScope] = useState<{
    direction: 'rx' | 'tx';
    levelDb: number;
    waveform: number[];
    updatedAt: number;
  } | null>(null);
  const lastLocalScopeAtRef = useRef(0);
  const localScopeClearTimerRef = useRef<number | null>(null);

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

  const activeTelemetry = useMemo<AudioStreamTelemetry | undefined>(() => {
    if (!localScope) return sseTelemetry;
    const base: AudioStreamTelemetry = sseTelemetry ?? {
      bridgeId: 'analog-reflector',
      state: localScope.direction,
      rxLevelDb: -60,
      txLevelDb: -60,
      rxPeakDb: -60,
      txPeakDb: -60,
      clipping: false,
      vocoderLatencyMs: 0,
      jitterMs: 0,
      packetLossPct: 0,
      berPct: 0,
      bitrateKbps: isAslStandalone ? 128 : 3.6,
      sampleRateHz: 8000,
      activeCallsign: null,
      activeDmrId: null,
      activeOperator: null,
      activeTalkgroup: activeTalkgroupLabel,
      activeSlot: 2,
      streamDurationSec: 0,
      codecPipeline: isAslStandalone
        ? 'AllStarLink USRP PCM 8kHz 16-bit ↔ Analog_Reflector'
        : 'USRP PCM 8kHz 16-bit ↔ Analog_Reflector',
      waveform: localScope.waveform,
      updatedAt: localScope.updatedAt,
    };
    const isLocalTx = localScope.direction === 'tx';
    const rxDb = isLocalTx ? base.rxLevelDb : localScope.levelDb;
    const txDb = isLocalTx ? localScope.levelDb : base.txLevelDb;
    return {
      ...base,
      state: localScope.direction,
      rxLevelDb: rxDb,
      txLevelDb: txDb,
      rxPeakDb: Math.max(base.rxPeakDb, rxDb),
      txPeakDb: Math.max(base.txPeakDb, txDb),
      clipping: rxDb > -1.2 || txDb > -1.2,
      waveform: localScope.waveform,
      updatedAt: localScope.updatedAt,
    };
  }, [sseTelemetry, localScope, isAslStandalone, activeTalkgroupLabel]);

  // --------------------------------------------------------------------------
  // Tune Control State (Digital Modes + AllStarLink Standalone Mode)
  // --------------------------------------------------------------------------
  const [selectedMode, setSelectedMode] = useState<AnalogReflectorMode>(activeMode);
  const [selectedAslNode, setSelectedAslNode] = useState<string>(activeAslNodeNum);
  const [tgInput, setTgInput] = useState<string>(activeTalkgroup);
  const [tgLabelInput, setTgLabelInput] = useState<string>(activeTalkgroupLabel);
  const [tuning, setTuning] = useState(false);
  const [tuneFeedback, setTuneFeedback] = useState<string | null>(null);
  const [tuneError, setTuneError] = useState<string | null>(null);

  // AllStarLink Standalone Connection Controls State
  const [aslConnections, setAslConnections] = useState<AslConnectionsResponse | null>(null);
  const [aslConnLoading, setAslConnLoading] = useState(false);
  const [aslTargetNode, setAslTargetNode] = useState('');
  const [aslTargetMode, setAslTargetMode] = useState<'preset' | 'custom'>('preset');
  const [aslActionBusy, setAslActionBusy] = useState<string | null>(null);
  const [aslActionFeedback, setAslActionFeedback] = useState<string | null>(null);
  const [aslActionError, setAslActionError] = useState<string | null>(null);

  // Host Directory for YSF / P25 / NXDN
  const [hostEntries, setHostEntries] = useState<HostEntry[]>([]);
  const [hostSource, setHostSource] = useState<string>('');
  const [hostLoading, setHostLoading] = useState(false);
  const [hostFilter, setHostFilter] = useState('');
  const [selectedHostValue, setSelectedHostValue] = useState('');

  useEffect(() => {
    setSelectedMode(activeMode);
    if (activeMode !== 'ASL') {
      setTgInput(activeTalkgroup);
      setTgLabelInput(activeTalkgroupLabel);
    }
  }, [activeMode, activeTalkgroup, activeTalkgroupLabel]);

  useEffect(() => {
    setSelectedAslNode(activeAslNodeNum);
  }, [activeAslNodeNum]);

  const selectedAslNodeConfig = useMemo(
    () =>
      unusedUsrpAslNodes.find((n) => n.nodeNumber.replace(/\D/g, '') === selectedAslNode) ??
      null,
    [unusedUsrpAslNodes, selectedAslNode]
  );

  const selectedNodeConnectionStatus = useMemo(() => {
    if (!aslConnections?.nodes || !selectedAslNode) return null;
    return (
      aslConnections.nodes.find(
        (n) => n.nodeNumber.replace(/\D/g, '') === selectedAslNode
      ) ?? null
    );
  }, [aslConnections, selectedAslNode]);

  const xmodeTargetOptions = useMemo(() => {
    const cleanSelf = selectedAslNode.replace(/\D/g, '').trim();
    const xmodeBridges = bridges.filter(
      (b) => b.crossModeGroupId || b.endpointType === 'Cross-Mode Bridge'
    );
    const groups = new Map<string, BridgeConfig[]>();
    for (const b of xmodeBridges) {
      const key = b.crossModeGroupId || b.crossModeGroupName || b.id;
      const list = groups.get(key) ?? [];
      list.push(b);
      groups.set(key, list);
    }

    const opts: { nodeNumber: string; label: string }[] = [];
    const seen = new Set<string>();

    for (const [, legs] of groups.entries()) {
      const groupName = legs[0]?.crossModeGroupName || 'Cross-Mode Bridge';
      const modesSummary = legs
        .map((l) => `${l.mode}${l.talkgroup ? ` ${l.talkgroup}` : ''}`)
        .join(' ↔ ');
      const hubNum = (legs[0]?.crossModeHubNode || legs[0]?.aslNodeNumber || '')
        .replace(/\D/g, '')
        .trim();

      if (hubNum && hubNum !== cleanSelf && !seen.has(hubNum)) {
        seen.add(hubNum);
        opts.push({
          nodeNumber: hubNum,
          label: `Node ${hubNum} — XMode Hub · ${groupName} (${modesSummary})`,
        });
      }

      for (const leg of legs) {
        const legNum = (leg.aslNodeNumber || '').replace(/\D/g, '').trim();
        if (legNum && legNum !== cleanSelf && !seen.has(legNum)) {
          seen.add(legNum);
          opts.push({
            nodeNumber: legNum,
            label: `Node ${legNum} — XMode ${leg.mode}${leg.talkgroup ? ` TG ${leg.talkgroup}` : ''} · ${groupName}`,
          });
        }
      }
    }

    return opts;
  }, [bridges, selectedAslNode]);

  const qx18bTargetOptions = useMemo(() => {
    const cleanSelf = selectedAslNode.replace(/\D/g, '').trim();
    return allAslNodes
      .filter((n) => isQx18bManagedNode(n))
      .map((n) => {
        const clean = n.nodeNumber.replace(/\D/g, '').trim();
        if (!clean || clean === cleanSelf) return null;
        return {
          nodeNumber: clean,
          label: `Node ${clean} — ${n.label || 'QX-18B USB Speaker-Mic'}`,
        };
      })
      .filter((item): item is { nodeNumber: string; label: string } => item !== null);
  }, [allAslNodes, selectedAslNode]);

  const localTargetAslOptions = useMemo(() => {
    const cleanSelf = selectedAslNode.replace(/\D/g, '').trim();
    const xmodeNums = new Set(xmodeTargetOptions.map((o) => o.nodeNumber));
    const qxNums = new Set(qx18bTargetOptions.map((o) => o.nodeNumber));
    return allAslNodes
      .map((n) => {
        const clean = n.nodeNumber.replace(/\D/g, '').trim();
        if (!clean || Number(clean) <= 0 || clean === cleanSelf || xmodeNums.has(clean) || qxNums.has(clean)) {
          return null;
        }
        const kind = Number(clean) >= 2000 ? 'Public' : 'Private';
        return {
          nodeNumber: clean,
          label: `Node ${clean} — ${kind} · ${n.rxChannel}${n.label ? ` (${n.label})` : ''}`,
        };
      })
      .filter((item): item is { nodeNumber: string; label: string } => item !== null);
  }, [allAslNodes, selectedAslNode, xmodeTargetOptions, qx18bTargetOptions]);

  const savedRemoteTargetOptions = useMemo(() => {
    const cleanSelf = selectedAslNode.replace(/\D/g, '').trim();
    const existing = new Set([
      ...xmodeTargetOptions.map((o) => o.nodeNumber),
      ...localTargetAslOptions.map((o) => o.nodeNumber),
    ]);
    return (allstar.remoteNodes ?? [])
      .map((rn) => {
        const clean = rn.nodeNumber.replace(/\D/g, '').trim();
        if (!clean || clean === cleanSelf || existing.has(clean)) return null;
        return {
          nodeNumber: clean,
          label: `Node ${clean}${rn.comment ? ` — ${rn.comment}` : ' — Saved Remote Node'}`,
        };
      })
      .filter((item): item is { nodeNumber: string; label: string } => item !== null);
  }, [allstar.remoteNodes, selectedAslNode, xmodeTargetOptions, localTargetAslOptions]);

  const allPresetTargetNumbers = useMemo(
    () =>
      new Set([
        ...qx18bTargetOptions.map((o) => o.nodeNumber),
        ...xmodeTargetOptions.map((o) => o.nodeNumber),
        ...localTargetAslOptions.map((o) => o.nodeNumber),
        ...savedRemoteTargetOptions.map((o) => o.nodeNumber),
      ]),
    [qx18bTargetOptions, xmodeTargetOptions, localTargetAslOptions, savedRemoteTargetOptions]
  );

  const fetchAslConnections = useCallback(async () => {
    setAslConnLoading(true);
    try {
      const res = await authFetch('/api/allstar/connections');
      if (!res.ok) return;
      const data = (await res.json()) as AslConnectionsResponse;
      setAslConnections(data);
    } catch {
      // Keep last known connections
    } finally {
      setAslConnLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!enabled || selectedMode !== 'ASL') return;
    void fetchAslConnections();
    const timer = window.setInterval(() => {
      void fetchAslConnections();
    }, 8000);
    return () => window.clearInterval(timer);
  }, [enabled, selectedMode, fetchAslConnections]);

  const runAslConnectionAction = useCallback(
    async (
      action:
        | 'connect'
        | 'permanent-connect'
        | 'monitor'
        | 'permanent-monitor'
        | 'disconnect'
        | 'permanent-disconnect'
        | 'disconnect-all',
      targetOverride?: string
    ) => {
      const localNode = selectedAslNode.replace(/\D/g, '');
      if (!localNode) {
        setAslActionError('Select an unused USRP AllStarLink node first.');
        return;
      }
      const targetNode = (targetOverride ?? aslTargetNode).replace(/\D/g, '');
      if (action !== 'disconnect-all' && !targetNode) {
        setAslActionError('Enter a target AllStarLink node number.');
        return;
      }

      const busyKey = `${action}:${targetNode || 'all'}`;
      setAslActionBusy(busyKey);
      setAslActionError(null);
      setAslActionFeedback(null);
      try {
        const res = await authFetch('/api/allstar/connections/action', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            localNode,
            ...(action !== 'disconnect-all' ? { targetNode } : {}),
            action,
          }),
        });
        const data = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          message?: string;
          error?: string;
        };
        if (!res.ok || data.ok === false) {
          setAslActionError(data.error || `ASL link command failed (HTTP ${res.status})`);
          return;
        }
        setAslActionFeedback(
          data.message ||
            (action === 'disconnect-all'
              ? `Disconnected all links on node ${localNode}.`
              : `Sent ${action} command for node ${targetNode} on node ${localNode}.`)
        );
        window.setTimeout(() => {
          void fetchAslConnections();
        }, 500);
      } catch (err) {
        setAslActionError((err as Error).message || 'Failed to send ASL node command.');
      } finally {
        setAslActionBusy(null);
      }
    },
    [selectedAslNode, aslTargetNode, fetchAslConnections]
  );

  const supportsHostDirectory =
    selectedMode === 'YSF' || selectedMode === 'P25' || selectedMode === 'NXDN';

  const loadHostDirectory = useCallback(
    async (mode: 'YSF' | 'P25' | 'NXDN', refresh = false) => {
      setHostLoading(true);
      try {
        const res = await authFetch(
          `/api/hosts/${encodeURIComponent(mode)}${refresh ? '?refresh=1' : ''}`
        );
        if (!res.ok) {
          setHostEntries([]);
          setHostSource('');
          return;
        }
        const data = (await res.json()) as {
          entries?: HostEntry[];
          source?: string;
        };
        setHostEntries(Array.isArray(data.entries) ? data.entries : []);
        setHostSource(data.source || '');
      } catch {
        setHostEntries([]);
        setHostSource('');
      } finally {
        setHostLoading(false);
      }
    },
    []
  );

  useEffect(() => {
    if (selectedMode === 'YSF' || selectedMode === 'P25' || selectedMode === 'NXDN') {
      setHostFilter('');
      setSelectedHostValue('');
      void loadHostDirectory(selectedMode, false);
    } else {
      setHostEntries([]);
      setHostSource('');
    }
  }, [selectedMode, loadHostDirectory]);

  const filteredHostEntries = useMemo(() => {
    const q = hostFilter.trim().toLowerCase();
    const list = !q
      ? hostEntries
      : hostEntries.filter(
          (e) =>
            e.id.toLowerCase().includes(q) ||
            e.name.toLowerCase().includes(q) ||
            e.description.toLowerCase().includes(q) ||
            e.address.toLowerCase().includes(q) ||
            (e.isPrivate && (q === '*' || q.includes('private')))
        );
    return list.slice(0, 250);
  }, [hostEntries, hostFilter]);

  const executeTune = useCallback(
    async (
      mode: AnalogReflectorMode,
      talkgroup: string,
      talkgroupLabel?: string,
      aslNode?: string
    ) => {
      const cleanTg = talkgroup.trim();
      setTuning(true);
      setTuneError(null);
      setTuneFeedback(null);
      try {
        const res = await authFetch('/api/analog-reflector/tune', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            mode,
            talkgroup: cleanTg,
            talkgroupLabel: (talkgroupLabel ?? cleanTg).trim(),
            ...(aslNode !== undefined ? { aslNode } : {}),
          }),
        });
        const data = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          analogReflector?: AnalogReflectorConfig;
          message?: string;
          error?: string;
        };
        if (!res.ok || !data.analogReflector) {
          setTuneError(data.error || `Tune request failed (HTTP ${res.status})`);
          return;
        }
        const msg =
          data.message ||
          (mode === 'ASL'
            ? `Switched Analog_Reflector to AllStarLink Standalone${aslNode ? ` · Node ${aslNode}` : ''}`
            : cleanTg
            ? `Tuned Analog_Reflector to ${mode} · ${cleanTg}`
            : `Switched mode to ${mode}`);
        setTuneFeedback(msg);
        onTuned(data.analogReflector, msg);
      } catch (err) {
        setTuneError((err as Error).message || 'Unable to send tune command.');
      } finally {
        setTuning(false);
      }
    },
    [onTuned]
  );

  const handleSelectAslStandalone = (nodeOverride?: string) => {
    const rawCandidate = (nodeOverride ?? selectedAslNode ?? defaultUnusedNodeNum).replace(
      /\D/g,
      ''
    );
    const chosenNode =
      (rawCandidate &&
      unusedUsrpAslNodes.some((n) => n.nodeNumber.replace(/\D/g, '') === rawCandidate)
        ? rawCandidate
        : '') || defaultUnusedNodeNum;
    const nodeCfg =
      unusedUsrpAslNodes.find((n) => n.nodeNumber.replace(/\D/g, '') === chosenNode) ?? null;
    const label = chosenNode
      ? `ASL Node ${chosenNode}${nodeCfg?.label ? ` (${nodeCfg.label})` : ''}`
      : 'AllStarLink Standalone';

    setSelectedMode('ASL');
    setSelectedAslNode(chosenNode);
    setTuneError(null);
    setAslActionError(null);
    void executeTune('ASL', chosenNode, label, chosenNode);
  };

  const handleModeClick = (mode: DigitalMode) => {
    setSelectedMode(mode);
    setTuneError(null);
    // Find existing configured bridge for this mode or first preset as initial TG
    const modeBridge = bridges.find((b) => b.mode === mode);
    const defaultPreset = MODE_PRESETS[mode][0];
    const nextTg =
      mode === activeMode
        ? activeTalkgroup
        : modeBridge?.talkgroup || defaultPreset?.id || '';
    const nextLabel =
      mode === activeMode
        ? activeTalkgroupLabel
        : modeBridge?.talkgroupLabel || defaultPreset?.label || nextTg;
    setTgInput(nextTg);
    setTgLabelInput(nextLabel);
    void executeTune(mode, nextTg, nextLabel);
  };

  const handleHostSelect = (val: string) => {
    setSelectedHostValue(val);
    if (!val || selectedMode === 'ASL') return;
    const entry = hostEntries.find((e) => `${e.id}|${e.address}|${e.port}` === val);
    if (!entry) return;
    const target =
      selectedMode === 'YSF' && entry.address && entry.port
        ? `${entry.address}:${entry.port}`
        : entry.id;
    const label = entry.name
      ? `${entry.name} (${entry.id})`
      : entry.description
      ? `${entry.description} (${entry.id})`
      : entry.id;
    setTgInput(target);
    setTgLabelInput(label);
    void executeTune(selectedMode, target, label);
  };

  // --------------------------------------------------------------------------
  // Live RX Monitor Audio (8 kHz Int16LE PCM from /api/analog-reflector/audio-stream)
  // --------------------------------------------------------------------------
  const [monitorAudioOn, setMonitorAudioOn] = useState(false);
  const [monitorVolume, setMonitorVolume] = useState(2.0);
  const [monitorStatus, setMonitorStatus] = useState<
    'off' | 'connecting' | 'listening' | 'receiving' | 'error'
  >('off');
  const [monitorError, setMonitorError] = useState<string | null>(null);
  const [rxVoiceFrames, setRxVoiceFrames] = useState(0);

  const [localRxGain, setLocalRxGain] = useState(matchedBridge?.rxAudioGain ?? 0);
  const [localTxGain, setLocalTxGain] = useState(matchedBridge?.txAudioGain ?? 0);

  useEffect(() => {
    if (matchedBridge) {
      setLocalRxGain(matchedBridge.rxAudioGain);
      setLocalTxGain(matchedBridge.txAudioGain);
    }
  }, [matchedBridge?.id, matchedBridge?.rxAudioGain, matchedBridge?.txAudioGain]);

  const audioCtxRef = useRef<AudioContext | null>(null);
  const gainNodeRef = useRef<GainNode | null>(null);
  const nextPlayTimeRef = useRef<number>(0);
  const receivingTimerRef = useRef<number | null>(null);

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

  const handleToggleMonitorAudio = () => {
    if (!enabled) return;
    onUserActivity?.();
    if (monitorAudioOn) {
      setMonitorAudioOn(false);
      setMonitorStatus('off');
      setMonitorError(null);
      setRxVoiceFrames(0);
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
    setRxVoiceFrames(0);
    setMonitorAudioOn(true);
  };

  // --------------------------------------------------------------------------
  // Live PTT Transmit (Spacebar = Workstation Mic, F2 = QX18B)
  // --------------------------------------------------------------------------
  const [txSource, setTxSource] = useState<'mic' | 'qx18b'>('mic');
  const [qx18bLocation, setQx18bLocation] = useState<'workstation' | 'host-alsa'>('workstation');
  const [audioInputs, setAudioInputs] = useState<MediaDeviceInfo[]>([]);
  const [workstationMicId, setWorkstationMicId] = useState<string>('');
  const [qx18bMicId, setQx18bMicId] = useState<string>('');
  const [txMicGain, setTxMicGain] = useState<number>(2.0);
  const [pttActive, setPttActive] = useState(false);
  const [pttActiveSource, setPttActiveSource] = useState<'mic' | 'qx18b' | null>(null);
  const [pttElapsedSec, setPttElapsedSec] = useState(0);
  const [txInputLevel, setTxInputLevel] = useState(0);
  const [pttError, setPttError] = useState<string | null>(null);

  useEffect(() => {
    if (gainNodeRef.current && audioCtxRef.current) {
      gainNodeRef.current.gain.setTargetAtTime(
        pttActive ? 0 : monitorVolume,
        audioCtxRef.current.currentTime,
        0.02
      );
    }
  }, [monitorVolume, pttActive]);

  const pttActiveRef = useRef(false);
  const pttSourceRef = useRef<'mic' | 'qx18b'>('mic');
  const pttModeKindRef = useRef<'browser' | 'host-alsa'>('browser');
  const txMicGainRef = useRef(txMicGain);
  const txAudioCtxRef = useRef<AudioContext | null>(null);
  const txCaptureHandleRef = useRef<BrowserMicCaptureHandle | null>(null);
  const txSilenceWarnTimerRef = useRef<number | null>(null);
  const txPcmChunksRef = useRef<Int16Array[]>([]);
  const txPcmSamplesRef = useRef(0);
  const txFlushTimerRef = useRef<number | null>(null);
  const pttTimerRef = useRef<number | null>(null);

  useEffect(() => {
    txMicGainRef.current = txMicGain;
  }, [txMicGain]);

  const refreshBrowserMicrophones = useCallback(async (requestPermission = false) => {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices) return;
    try {
      if (requestPermission) {
        const tempStream = await navigator.mediaDevices.getUserMedia({ audio: true });
        tempStream.getTracks().forEach((t) => t.stop());
      }
      const list = await navigator.mediaDevices.enumerateDevices();
      const mics = list.filter((d) => d.kind === 'audioinput');
      setAudioInputs(mics);
      const likelyQx = mics.find((m) =>
        /qx-?18|c-?media|cm108|cm119|usb.*audio|pnp.*sound|speaker/i.test(m.label || '')
      );
      if (likelyQx) {
        setQx18bMicId((curr) => curr || likelyQx.deviceId);
      }
    } catch (err) {
      if (requestPermission) {
        setPttError(
          `Microphone permission error: ${(err as Error).message || 'Allow microphone access in your browser.'}`
        );
      }
    }
  }, []);

  useEffect(() => {
    void refreshBrowserMicrophones(false);
  }, [refreshBrowserMicrophones]);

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
    const prevKind = pttModeKindRef.current;
    const prevSrc = pttSourceRef.current;
    pttActiveRef.current = false;
    setPttActive(false);
    setPttActiveSource(null);
    setTxInputLevel(0);
    if (pttTimerRef.current !== null) {
      window.clearInterval(pttTimerRef.current);
      pttTimerRef.current = null;
    }
    setPttElapsedSec(0);
    cleanupBrowserTxNodes();

    if (!wasActive) return;
    try {
      if (prevKind === 'host-alsa') {
        await authFetch('/api/analog-reflector/usrp-tx/host-qx18b', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'stop' }),
        });
      } else {
        await authFetch('/api/analog-reflector/usrp-tx', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/octet-stream',
            'X-USRP-PTT': '0',
            'X-USRP-Source': prevSrc,
          },
          body: new Uint8Array(0),
        });
      }
    } catch {
      // Non-fatal
    }
  }, [cleanupBrowserTxNodes]);

  const startPtt = useCallback(
    async (source: 'mic' | 'qx18b') => {
      if (!enabled || pttActiveRef.current) return;
      onUserActivity?.();

      setPttError(null);
      setTxSource(source);
      pttSourceRef.current = source;

      if (source === 'qx18b' && qx18bLocation === 'host-alsa') {
        pttActiveRef.current = true;
        pttModeKindRef.current = 'host-alsa';
        setPttActive(true);
        setPttActiveSource('qx18b');
        const startedAt = Date.now();
        pttTimerRef.current = window.setInterval(() => {
          setPttElapsedSec((Date.now() - startedAt) / 1000);
        }, 100);
        try {
          const res = await authFetch('/api/analog-reflector/usrp-tx/host-qx18b', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'start' }),
          });
          if (!res.ok) {
            const body = (await res.json().catch(() => ({}))) as { error?: string };
            setPttError(body.error || `Host QX18B TX failed (HTTP ${res.status})`);
            void stopPtt();
          }
        } catch (err) {
          setPttError((err as Error).message || 'Failed to key host QX18B TX.');
          void stopPtt();
        }
        return;
      }

      if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
        const httpsPort = tls?.httpsPort || 8443;
        const hostName = typeof window !== 'undefined' ? window.location.hostname : 'localhost';
        const portPart = httpsPort === 443 ? '' : `:${httpsPort}`;
        setPttError(
          `Browser microphone access is blocked on plain HTTP. Switch to HTTPS (https://${hostName}${portPart}) or use localhost.`
        );
        return;
      }

      pttActiveRef.current = true;
      pttModeKindRef.current = 'browser';
      setPttActive(true);
      setPttActiveSource(source);
      const startedAt = Date.now();
      pttTimerRef.current = window.setInterval(() => {
        setPttElapsedSec((Date.now() - startedAt) / 1000);
      }, 100);

      // Create & resume AudioContext SYNCHRONOUSLY inside the user gesture BEFORE awaiting getUserMedia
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
        const pickedDeviceId = source === 'qx18b' ? qx18bMicId : workstationMicId;
        const captureHandle = await startBrowserMicCapture({
          ctx,
          deviceId: pickedDeviceId || undefined,
          getGain: () => txMicGainRef.current,
          isActive: () => pttActiveRef.current,
          onMicListRefresh: () => void refreshBrowserMicrophones(false),
          onPcmFrame: (pcm16, rms) => {
            setTxInputLevel(Math.min(100, Math.round(rms * 240)));
            if (rms > 0.001) {
              setPttError((prev) =>
                prev && prev.startsWith('No microphone signal') ? null : prev
              );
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
                ? 'No microphone signal captured — check browser microphone permissions and reload the page.'
                : 'No microphone signal detected (0% input) — check that the selected PC mic is not muted in OS sound settings and raise Mic Gain.'
            );
          }
        }, 750);

        void authFetch('/api/analog-reflector/usrp-tx', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/octet-stream',
            'X-USRP-PTT': '1',
            'X-USRP-Source': source,
          },
          body: new Uint8Array(0),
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
          void authFetch('/api/analog-reflector/usrp-tx', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/octet-stream',
              'X-USRP-PTT': '1',
              'X-USRP-Source': pttSourceRef.current,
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
    },
    [enabled, onUserActivity, qx18bLocation, qx18bMicId, refreshBrowserMicrophones, stopPtt, tls?.httpsPort, workstationMicId]
  );

  // Immediately disconnect audio & PTT when Analog_Reflector is disabled
  useEffect(() => {
    if (!enabled) {
      setMonitorAudioOn(false);
      setMonitorStatus('off');
      setMonitorError(null);
      setRxVoiceFrames(0);
      if (pttActiveRef.current) {
        void stopPtt();
      }
    }
  }, [enabled, stopPtt]);

  // Safety unkey if user navigates away from the Analog_Reflector tab while holding PTT
  useEffect(() => {
    if (!isTabVisible && pttActiveRef.current) {
      void stopPtt();
    }
  }, [isTabVisible, stopPtt]);

  // Keyboard PTT hotkeys (Spacebar -> Mic, F2 -> QX18B) + safety auto-unkey
  // Only active while Analog_Reflector is enabled AND currently visible so background tabs never transmit on Space/F2
  useEffect(() => {
    if (!enabled || !isTabVisible) {
      return;
    }

    const isEditableTarget = (target: EventTarget | null): boolean => {
      if (!(target instanceof HTMLElement)) return false;
      const tag = target.tagName.toLowerCase();
      return (
        tag === 'input' ||
        tag === 'textarea' ||
        tag === 'select' ||
        target.isContentEditable
      );
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (isEditableTarget(e.target)) return;

      if (e.code === 'F2' || e.key === 'F2') {
        e.preventDefault();
        if (!e.repeat) {
          void startPtt('qx18b');
        }
        return;
      }

      if (e.code === 'Space' || e.key === ' ') {
        e.preventDefault();
        if (!e.repeat) {
          void startPtt('mic');
        }
      }
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'F2' || e.key === 'F2') {
        if (pttActiveRef.current && pttSourceRef.current === 'qx18b') {
          e.preventDefault();
          void stopPtt();
        }
        return;
      }
      if (e.code === 'Space' || e.key === ' ') {
        if (pttActiveRef.current && pttSourceRef.current === 'mic') {
          e.preventDefault();
          void stopPtt();
        }
      }
    };

    const handleSafetyUnkey = () => {
      if (pttActiveRef.current) {
        void stopPtt();
      }
    };

    const handleVisibilityChange = () => {
      if (document.hidden && pttActiveRef.current) {
        void stopPtt();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    window.addEventListener('blur', handleSafetyUnkey);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
      window.removeEventListener('blur', handleSafetyUnkey);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      void stopPtt();
    };
  }, [enabled, isTabVisible, startPtt, stopPtt]);

  // Live RX PCM stream subscription (persists in background across WebGUI tabs while enabled)
  useEffect(() => {
    if (!enabled || !monitorAudioOn) {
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
        const res = await authFetch('/api/analog-reflector/audio-stream', {
          signal: controller.signal,
        });
        if (!res.ok) {
          const payload = (await res.json().catch(() => ({}))) as { error?: string };
          if (!cancelled) {
            setMonitorStatus('error');
            setMonitorError(
              payload.error || `Audio stream unavailable (HTTP ${res.status})`
            );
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

        if (!cancelled) {
          setMonitorStatus('listening');
        }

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
              setMonitorError(
                'Live USRP audio tap stream closed unexpectedly. Verify python3 is installed and dvswitch-webgui.service is running as root.'
              );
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

          setRxVoiceFrames((prev) => prev + 1);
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
          setMonitorError((err as Error).message || 'Audio monitor stream disconnected.');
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
  }, [enabled, monitorAudioOn, activeMode, activeAslNodeNum, pushLocalScope]);

  // --------------------------------------------------------------------------
  // Last Heard Filter State
  // --------------------------------------------------------------------------
  const [searchQuery, setSearchQuery] = useState('');
  const [modeFilter, setModeFilter] = useState<string>('ALL');

  const filteredHeard = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return heard
      .filter((entry) => {
        if (modeFilter !== 'ALL' && entry.mode !== modeFilter) return false;
        if (!q) return true;
        return (
          entry.callsign.toLowerCase().includes(q) ||
          entry.dmrId.includes(q) ||
          entry.talkgroup.toLowerCase().includes(q) ||
          entry.operator.toLowerCase().includes(q)
        );
      })
      .slice(0, 10);
  }, [heard, searchQuery, modeFilter]);

  const streamState = pttActive ? 'tx' : activeTelemetry?.state ?? 'idle';
  const stateLabel =
    streamState === 'tx'
      ? 'TX Keyed'
      : streamState === 'rx'
      ? 'RX Active'
      : streamState === 'transcoding'
      ? 'Cross-Mode Active'
      : 'Standby';

  const stateTextClass =
    streamState === 'tx'
      ? 'text-[#F59E0B]'
      : streamState === 'rx'
      ? 'text-[#22C55E]'
      : streamState === 'transcoding'
      ? 'text-[#38BDF8]'
      : 'text-[#94A3B8]';

  const resolvedAslUsrp = useMemo(() => {
    const matchedArAsl =
      (config.aslBridges ?? []).find(
        (ab) => ab.node.replace(/\D/g, '') === activeAslNodeNum && activeAslNodeNum !== ''
      ) ??
      (config.aslBridges ?? [])[0] ??
      null;
    const anyUsrpNode = allAslNodes.find((n) => n.rxChannel === 'usrp') ?? null;

    let aslListenPort = 0;
    let aslEmitPort = 0;
    if (selectedAslNodeConfig?.rxChannel === 'usrp') {
      aslListenPort = Number(selectedAslNodeConfig.usrpRxPort || 0);
      aslEmitPort = Number(selectedAslNodeConfig.usrpTxPort || 0);
    } else if (matchedArAsl) {
      aslListenPort = Number(matchedArAsl.txPort || 0);
      aslEmitPort = Number(matchedArAsl.rxPort || 0);
    } else if (anyUsrpNode) {
      aslListenPort = Number(anyUsrpNode.usrpRxPort || 0);
      aslEmitPort = Number(anyUsrpNode.usrpTxPort || 0);
    }
    if (!Number.isInteger(aslListenPort) || aslListenPort <= 0) {
      aslListenPort = Number(config.usrpTxPort || 32001);
    }
    if (!Number.isInteger(aslEmitPort) || aslEmitPort <= 0) {
      aslEmitPort = Number(config.usrpRxPort || 34001);
    }
    return { aslListenPort, aslEmitPort };
  }, [allAslNodes, config.aslBridges, config.usrpRxPort, config.usrpTxPort, activeAslNodeNum, selectedAslNodeConfig]);

  const effectiveUsrpTx = isAslStandalone
    ? resolvedAslUsrp.aslEmitPort
    : matchedBridge?.usrpTxPort ?? Number(config.usrpTxPort || 31001);
  const effectiveUsrpRx = isAslStandalone
    ? resolvedAslUsrp.aslListenPort
    : matchedBridge?.usrpRxPort ?? Number(config.usrpRxPort || 31001);
  const disconnectTarget =
    selectedMode === 'ASL' ? null : getDisconnectTarget(selectedMode);
  const activeModeBadge = isAslStandalone ? 'ASL Standalone' : activeMode;

  return (
    <div
      className="space-y-6"
      onPointerDown={() => onUserActivity?.()}
      onKeyDown={() => onUserActivity?.()}
    >
      {/* Monitor Audio Header Controls (Audio Monitor Template) */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#222B38] pb-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="font-mono text-base font-semibold text-[#EEF2F6]">
              Analog_Reflector
            </h2>
            <span
              className={`inline-flex items-center gap-1.5 rounded border px-2 py-0.5 font-mono text-[11px] font-medium ${
                enabled
                  ? 'border-[#22C55E]/40 bg-[#0D2116] text-[#4ADE80]'
                  : 'border-[#334155] bg-[#131922] text-[#94A3B8]'
              }`}
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  enabled ? 'bg-[#22C55E]' : 'bg-[#64748B]'
                }`}
              />
              {enabled ? 'Enabled' : 'Disabled'}
            </span>
            <span className="font-mono text-xs text-[#38BDF8]">{activeModeBadge}</span>
            <span className="text-[#475569]">·</span>
            <span className="font-mono text-xs text-[#CBD5E1]">{activeTalkgroupLabel}</span>
          </div>
          <p className="mt-0.5 text-xs text-[#94A3B8] font-mono tabular-nums">
            {config.nodeName || station.callsign} · USRP {effectiveUsrpTx}/{effectiveUsrpRx}
            {isAslStandalone
              ? ` · Direct AllStarLink Mode (No Digital Mode)${activeAslNodeNum ? ` · ASL Node ${activeAslNodeNum}` : ''}`
              : ` · WS ${config.wsPort || '28888'} · Mobile ${config.mobilePort || '12345'}${matchedBridge ? ` · Analog_Bridge-${getBridgeInstanceSlug(matchedBridge)}` : ''}`}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            disabled={togglingEnabled}
            onClick={() => void onToggleEnabled(!enabled)}
            aria-pressed={enabled}
            className={`inline-flex items-center gap-2 rounded-md border px-3.5 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60 disabled:cursor-wait ${
              enabled
                ? 'border-[#EF4444]/50 bg-[#261216] text-[#FCA5A5] hover:border-[#EF4444] hover:bg-[#33161C]'
                : 'border-[#22C55E]/60 bg-[#0D2116] text-[#4ADE80] hover:border-[#22C55E] hover:bg-[#122D1E]'
            }`}
          >
            <Power className="h-3.5 w-3.5" />
            <span>
              {togglingEnabled
                ? enabled
                  ? 'Disabling...'
                  : 'Enabling...'
                : enabled
                ? 'Disable Analog_Reflector'
                : 'Enable Analog_Reflector'}
            </span>
          </button>

          {onOpenReflectorConfig && (
            <button
              type="button"
              onClick={onOpenReflectorConfig}
              className="inline-flex items-center gap-1.5 rounded-md border border-[#222B38] bg-[#11161D] px-3 py-2 text-xs font-medium text-[#CBD5E1] hover:border-[#38BDF8] hover:text-[#EEF2F6] whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Settings className="h-3.5 w-3.5 text-[#94A3B8]" />
              <span>Configure JSON</span>
            </button>
          )}

          {enabled && monitorAudioOn && (
            <div className="flex items-center gap-2 rounded-md border border-[#222B38] bg-[#11161D] px-2.5 py-1.5">
              <span className="font-mono text-[11px] text-[#94A3B8]">
                {monitorStatus === 'receiving' ? (
                  <span className="text-[#22C55E]">Live PCM ({rxVoiceFrames})</span>
                ) : monitorStatus === 'connecting' ? (
                  'Connecting...'
                ) : (
                  `Listening UDP ${effectiveUsrpRx}/${effectiveUsrpTx}${rxVoiceFrames > 0 ? ` · ${rxVoiceFrames} pkts` : ''}`
                )}
              </span>
              <input
                type="range"
                min={0}
                max={4.0}
                step={0.1}
                value={monitorVolume}
                onChange={(e) => setMonitorVolume(Number(e.target.value))}
                aria-label="Monitor Audio Volume"
                className="console-slider w-20"
              />
              <span className="font-mono text-[11px] text-[#CBD5E1] tabular-nums w-10 text-right">
                {Math.round(monitorVolume * 100)}%
              </span>
            </div>
          )}

          {enabled && (
            <button
              type="button"
              onClick={handleToggleMonitorAudio}
              className={`inline-flex items-center gap-2 rounded-md border px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                monitorAudioOn
                  ? 'border-[#38BDF8] bg-[#0C2438] text-[#EEF2F6]'
                  : 'border-[#222B38] bg-[#11161D] text-[#CBD5E1] hover:border-[#334155]'
              }`}
            >
              {monitorAudioOn ? (
                <Volume2 className="h-3.5 w-3.5 text-[#38BDF8]" />
              ) : (
                <VolumeX className="h-3.5 w-3.5 text-[#94A3B8]" />
              )}
              <span>{monitorAudioOn ? 'Audio Monitor On' : 'Monitor Audio'}</span>
            </button>
          )}
        </div>
      </div>

      {!enabled ? (
        <section className="rounded-md border border-[#222B38] bg-[#11161D] p-8 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full border border-[#222B38] bg-[#0B0F14]">
            <Power className="h-5 w-5 text-[#64748B]" />
          </div>
          <h3 className="mt-4 font-mono text-sm font-semibold text-[#EEF2F6]">
            Analog_Reflector is Disabled
          </h3>
          <p className="mx-auto mt-2 max-w-xl text-xs leading-relaxed text-[#94A3B8]">
            Analog_Reflector stays stopped by default on startup to conserve system resources and prevent orphaned streams. Enable it below to start{' '}
            <span className="font-mono text-[#CBD5E1]">analog_reflector.service</span> and open live USRP audio, PTT, and talkgroup tuning.
          </p>
          <div className="mx-auto mt-4 flex max-w-lg items-center justify-center gap-2 rounded-md border border-[#222B38] bg-[#0B0F14] px-3.5 py-2 text-[11px] text-[#94A3B8]">
            <Clock className="h-3.5 w-3.5 shrink-0 text-[#38BDF8]" />
            <span>
              Stays active in the background when you switch tabs and automatically disconnects after 10 minutes away from this tab.
            </span>
          </div>
          <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              disabled={togglingEnabled}
              onClick={() => void onToggleEnabled(true)}
              className="inline-flex items-center gap-2 rounded-md border border-[#22C55E]/60 bg-[#0D2116] px-4 py-2 text-xs font-semibold text-[#4ADE80] hover:border-[#22C55E] hover:bg-[#122D1E] transition-colors cursor-pointer disabled:opacity-60 disabled:cursor-wait"
            >
              <Power className="h-3.5 w-3.5" />
              <span>{togglingEnabled ? 'Starting Analog_Reflector...' : 'Enable Analog_Reflector'}</span>
            </button>
            {onOpenReflectorConfig && (
              <button
                type="button"
                onClick={onOpenReflectorConfig}
                className="inline-flex items-center gap-1.5 rounded-md border border-[#222B38] bg-[#0B0F14] px-3.5 py-2 text-xs font-medium text-[#CBD5E1] hover:border-[#38BDF8] hover:text-[#EEF2F6] cursor-pointer"
              >
                <Settings className="h-3.5 w-3.5 text-[#94A3B8]" />
                <span>Configure Analog_Reflector.json</span>
              </button>
            )}
          </div>
        </section>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[#222B38] bg-[#0D1219] px-3.5 py-2 text-[11px] text-[#94A3B8]">
            <div className="flex items-center gap-2">
              <Clock className="h-3.5 w-3.5 text-[#38BDF8] shrink-0" />
              <span>
                Background session active across WebGUI tabs · Auto-disconnects after 10 min outside this tab
                {inactivityRemainingSec !== null
                  ? ` (${Math.floor(inactivityRemainingSec / 60)}:${(inactivityRemainingSec % 60)
                      .toString()
                      .padStart(2, '0')} remaining)`
                  : ' (timer reset)'}
              </span>
            </div>
            <span className="font-mono text-[10px] text-[#4ADE80]">
              analog_reflector.service active
            </span>
          </div>

      {monitorError && (
        <div
          role="alert"
          className="rounded-md border border-[#F59E0B]/40 bg-[#1F170A] px-4 py-2.5 text-xs text-[#FCD34D]"
        >
          {monitorError}
        </div>
      )}

      {/* Live PTT & Microphone Transmit Bar (Audio Monitor Template) */}
      <section className="rounded-md border border-[#222B38] bg-[#11161D] p-4 space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            {pttActive ? (
              <Radio className="h-4 w-4 text-[#F59E0B] animate-pulse shrink-0" />
            ) : (
              <Mic className="h-4 w-4 text-[#38BDF8] shrink-0" />
            )}
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-xs font-semibold text-[#EEF2F6]">
                  Live PTT Transmit · Analog_Reflector
                </h3>
                {pttActive ? (
                  <span className="font-mono text-[11px] font-semibold text-[#F59E0B] tabular-nums">
                    ON AIR ({pttActiveSource === 'qx18b' ? 'QX18B · F2' : 'Workstation Mic · Space'}) · {pttElapsedSec.toFixed(1)}s
                  </span>
                ) : (
                  <span className="font-mono text-[11px] text-[#64748B]">
                    Ready · Hold Spacebar (Mic) or F2 (QX18B)
                  </span>
                )}
              </div>
              <p className="mt-0.5 text-[11px] text-[#94A3B8]">
                Transmits 8 kHz USRP voice directly to{' '}
                <span className="font-mono text-[#CBD5E1]">
                  {isAslStandalone ? '127.0.0.1' : config.abAddress || '127.0.0.1'}:{effectiveUsrpRx}
                </span>{' '}
                {isAslStandalone
                  ? `(AllStarLink Node ${activeAslNodeNum || 'USRP'}, auto-mutes local RX speaker during TX).`
                  : '(auto-mutes local RX speaker during TX).'}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-md border border-[#222B38] bg-[#0B0F14] p-0.5">
              <button
                type="button"
                onClick={() => setTxSource('mic')}
                className={`inline-flex items-center gap-1.5 rounded px-2.5 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                  txSource === 'mic'
                    ? 'bg-[#1D2736] text-[#EEF2F6]'
                    : 'text-[#94A3B8] hover:text-[#EEF2F6]'
                }`}
              >
                <Mic className="h-3.5 w-3.5 text-[#38BDF8]" />
                <span>Workstation Mic</span>
                <kbd className="rounded border border-[#334155] bg-[#11161D] px-1.5 py-0.5 font-mono text-[10px] text-[#CBD5E1]">
                  Space
                </kbd>
              </button>
              <button
                type="button"
                onClick={() => setTxSource('qx18b')}
                className={`inline-flex items-center gap-1.5 rounded px-2.5 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                  txSource === 'qx18b'
                    ? 'bg-[#1D2736] text-[#EEF2F6]'
                    : 'text-[#94A3B8] hover:text-[#EEF2F6]'
                }`}
              >
                <Keyboard className="h-3.5 w-3.5 text-[#38BDF8]" />
                <span>QX18B</span>
                <kbd className="rounded border border-[#334155] bg-[#11161D] px-1.5 py-0.5 font-mono text-[10px] text-[#CBD5E1]">
                  F2
                </kbd>
              </button>
            </div>

            <button
              type="button"
              onMouseDown={(e) => {
                e.preventDefault();
                void startPtt(txSource);
              }}
              onMouseUp={() => void stopPtt()}
              onMouseLeave={() => {
                if (pttActiveRef.current) void stopPtt();
              }}
              onTouchStart={(e) => {
                e.preventDefault();
                void startPtt(txSource);
              }}
              onTouchEnd={() => void stopPtt()}
              className={`inline-flex items-center gap-2 rounded-md border px-4 py-2 text-xs font-semibold transition-colors select-none cursor-pointer ${
                pttActive
                  ? 'border-[#F59E0B] bg-[#B45309] text-white'
                  : 'border-[#0284C7] bg-[#0C2438] text-[#EEF2F6] hover:bg-[#0284C7]'
              }`}
            >
              {pttActive ? (
                <>
                  <Mic className="h-3.5 w-3.5" />
                  <span>TRANSMITTING (Release to Unkey)</span>
                </>
              ) : (
                <>
                  <MicOff className="h-3.5 w-3.5 text-[#38BDF8]" />
                  <span>
                    Hold to PTT ({txSource === 'qx18b' ? 'QX18B · F2' : 'Mic · Spacebar'})
                  </span>
                </>
              )}
            </button>
          </div>
        </div>

        {/* Device & Gain Controls Row */}
        <div className="grid grid-cols-1 gap-3 border-t border-[#1E2734] pt-3 md:grid-cols-12 items-end">
          {txSource === 'qx18b' ? (
            <>
              <div className="md:col-span-4">
                <label className="block text-[11px] text-[#94A3B8]">QX18B Audio Connection</label>
                <select
                  value={qx18bLocation}
                  onChange={(e) =>
                    setQx18bLocation(e.target.value as 'workstation' | 'host-alsa')
                  }
                  className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-2.5 py-1.5 text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                >
                  <option value="workstation">Plugged into this Workstation (Browser USB Mic)</option>
                  <option value="host-alsa">
                    Plugged into Debian Server Host ({qx18b?.alsaInputDevice || 'default'})
                  </option>
                </select>
              </div>
              <div className="md:col-span-5">
                {qx18bLocation === 'workstation' ? (
                  <>
                    <div className="flex items-center justify-between">
                      <label className="block text-[11px] text-[#94A3B8]">
                        QX18B USB Microphone (F2 PTT)
                      </label>
                      <button
                        type="button"
                        onClick={() => void refreshBrowserMicrophones(true)}
                        className="inline-flex items-center gap-1 text-[10px] text-[#38BDF8] hover:underline cursor-pointer"
                      >
                        <RefreshCw className="h-2.5 w-2.5" />
                        <span>Detect Mics</span>
                      </button>
                    </div>
                    <select
                      value={qx18bMicId}
                      onChange={(e) => setQx18bMicId(e.target.value)}
                      className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-2.5 py-1.5 text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                    >
                      <option value="">System Default USB Mic</option>
                      {audioInputs.map((dev, idx) => (
                        <option key={dev.deviceId || idx} value={dev.deviceId}>
                          {dev.label || `Audio Input ${idx + 1}`}
                        </option>
                      ))}
                    </select>
                  </>
                ) : (
                  <div className="rounded-md border border-[#1E2734] bg-[#0B0F14] px-3 py-1.5 text-[11px] text-[#94A3B8]">
                    Host ALSA capture:{' '}
                    <span className="font-mono text-[#CBD5E1]">
                      {qx18b?.alsaInputDevice || 'default'}
                    </span>{' '}
                    {isLiveHost ? '(live Debian 13 host)' : '(workbench preview)'}
                  </div>
                )}
              </div>
            </>
          ) : (
            <div className="md:col-span-9">
              <div className="flex items-center justify-between">
                <label className="block text-[11px] text-[#94A3B8]">
                  Workstation Microphone Input (Spacebar PTT)
                </label>
                <button
                  type="button"
                  onClick={() => void refreshBrowserMicrophones(true)}
                  className="inline-flex items-center gap-1 text-[10px] text-[#38BDF8] hover:underline cursor-pointer"
                >
                  <RefreshCw className="h-2.5 w-2.5" />
                  <span>Detect Mics</span>
                </button>
              </div>
              <select
                value={workstationMicId}
                onChange={(e) => setWorkstationMicId(e.target.value)}
                className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-2.5 py-1.5 text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
              >
                <option value="">System Default Workstation Microphone</option>
                {audioInputs.map((dev, idx) => (
                  <option key={dev.deviceId || idx} value={dev.deviceId}>
                    {dev.label || `Audio Input ${idx + 1}`}
                  </option>
                ))}
              </select>
            </div>
          )}

          {/* Live TX Mic Gain & Input VU Bar */}
          <div className="md:col-span-3 space-y-1.5">
            <div className="flex items-center justify-between font-mono text-[11px] tabular-nums">
              <span className="text-[#94A3B8]">Mic Gain</span>
              <span className="text-[#EEF2F6]">{txMicGain.toFixed(2)}×</span>
            </div>
            <input
              type="range"
              min={0.2}
              max={6.0}
              step={0.1}
              value={txMicGain}
              onChange={(e) => setTxMicGain(Number(e.target.value))}
              aria-label="PTT Microphone Gain"
              className="console-slider w-full"
            />
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#0B0F14] border border-[#1E2734]">
              <div
                className={`h-full transition-all duration-75 ${
                  txInputLevel > 85
                    ? 'bg-[#EF4444]'
                    : pttActive
                    ? 'bg-[#F59E0B]'
                    : 'bg-[#334155]'
                }`}
                style={{ width: `${pttActive ? Math.max(6, txInputLevel) : 0}%` }}
              />
            </div>
          </div>
        </div>

        {typeof window !== 'undefined' &&
          (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) &&
          !(txSource === 'qx18b' && qx18bLocation === 'host-alsa') &&
          (() => {
            const httpsPort = tls?.httpsPort || 8443;
            const portSuffix = httpsPort === 443 ? '' : `:${httpsPort}`;
            const httpsTargetUrl = `https://${window.location.hostname}${portSuffix}${window.location.pathname}${window.location.search}`;
            return (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-[#F59E0B]/40 bg-[#231A0B] px-3.5 py-2.5 text-xs text-[#FDE68A]">
                <div className="flex items-start gap-2 min-w-0">
                  <Lock className="mt-0.5 h-4 w-4 shrink-0 text-[#F59E0B]" />
                  <div className="min-w-0">
                    <div className="font-semibold text-[#FEF3C7]">
                      HTTPS Required for Browser Microphone &amp; Workstation USB QX18B
                    </div>
                    <p className="mt-0.5 text-[11px] text-[#FDE68A]/90">
                      Browsers disable <span className="font-mono">navigator.mediaDevices.getUserMedia</span> over plain HTTP.
                      {tls?.active
                        ? ` Your console HTTPS listener is ready on TCP ${httpsPort} — accept the self-signed certificate on first visit (or download & trust it in System Installer).`
                        : ` Enable HTTPS on TCP ${httpsPort} in System Installer (or access via localhost) to use browser microphone PTT.`}
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {(tls?.active || tls?.enabled !== false) && (
                    <a
                      href={httpsTargetUrl}
                      className="inline-flex items-center gap-1.5 rounded-md bg-[#D97706] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#B45309] whitespace-nowrap"
                    >
                      <Lock className="h-3.5 w-3.5" />
                      <span>Switch to HTTPS (:{httpsPort})</span>
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  )}
                  {onOpenHttpsSettings && (
                    <button
                      type="button"
                      onClick={onOpenHttpsSettings}
                      className="inline-flex items-center gap-1.5 rounded-md border border-[#F59E0B]/50 bg-[#0B0F14] px-2.5 py-1.5 text-xs font-medium text-[#FDE68A] hover:border-[#F59E0B] whitespace-nowrap cursor-pointer"
                    >
                      <span>HTTPS Settings</span>
                    </button>
                  )}
                </div>
              </div>
            );
          })()}

        {pttError && (
          <div
            role="alert"
            className="rounded-md border border-[#DC2626]/40 bg-[#261114] px-3 py-2 text-xs text-[#FCA5A5]"
          >
            {pttError}
          </div>
        )}
      </section>

      {/* Mode & Talkgroup / AllStarLink Standalone Tune Control */}
      <section className="rounded-md border border-[#222B38] bg-[#11161D] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-[#EEF2F6]">
              {selectedMode === 'ASL'
                ? 'AllStarLink Standalone Mode · Node Select & Linking'
                : 'Tune Control · Mode & Talkgroup'}
            </h3>
            <p className="mt-0.5 text-xs text-[#94A3B8]">
              {selectedMode === 'ASL'
                ? 'Transmit and monitor directly on any unused USRP-configured AllStarLink node without requiring a digital voice mode.'
                : 'Switch digital voice modes, tune talkgroups/reflectors, or switch to AllStarLink Standalone mode.'}
            </p>
          </div>
          <div className="font-mono text-xs text-[#CBD5E1] tabular-nums">
            Active: <span className="text-[#38BDF8] font-semibold">{activeModeBadge}</span> ·{' '}
            <span className="text-[#EEF2F6]">{activeTalkgroupLabel}</span>
          </div>
        </div>

        {/* Mode Selector Strip (AllStarLink Standalone + Digital Modes) */}
        <div className="flex flex-wrap items-center gap-1.5 rounded-md border border-[#222B38] bg-[#0B0F14] p-1">
          <button
            type="button"
            disabled={tuning}
            onClick={() => handleSelectAslStandalone()}
            className={`inline-flex items-center gap-1.5 rounded px-3.5 py-2 font-mono text-xs font-medium transition-colors cursor-pointer disabled:opacity-50 ${
              selectedMode === 'ASL'
                ? 'bg-[#1D2736] text-[#EEF2F6] border border-[#38BDF8]/50'
                : 'text-[#94A3B8] hover:text-[#EEF2F6] border border-transparent'
            }`}
          >
            <Link2 className="h-3.5 w-3.5 text-[#38BDF8]" />
            <span>AllStarLink (No Digital)</span>
            {activeMode === 'ASL' && (
              <span className="h-1.5 w-1.5 rounded-full bg-[#22C55E]" aria-hidden="true" />
            )}
          </button>

          <span className="mx-1 hidden h-5 w-px bg-[#222B38] sm:inline-block" aria-hidden="true" />

          {DIGITAL_MODES.map((mode) => {
            const isSelected = selectedMode === mode;
            const isLiveMode = activeMode === mode;
            return (
              <button
                key={mode}
                type="button"
                disabled={tuning}
                onClick={() => handleModeClick(mode)}
                className={`inline-flex items-center gap-1.5 rounded px-3.5 py-2 font-mono text-xs font-medium transition-colors cursor-pointer disabled:opacity-50 ${
                  isSelected
                    ? 'bg-[#1D2736] text-[#EEF2F6] border border-[#38BDF8]/50'
                    : 'text-[#94A3B8] hover:text-[#EEF2F6] border border-transparent'
                }`}
              >
                <span>{mode}</span>
                {isLiveMode && (
                  <span className="h-1.5 w-1.5 rounded-full bg-[#22C55E]" aria-hidden="true" />
                )}
              </button>
            );
          })}
        </div>

        {selectedMode === 'ASL' ? (
          <div className="space-y-4">
            {/* Unused USRP-Configured AllStarLink Node Dropdown (No Public/Private Restriction) */}
            <div className="grid grid-cols-1 gap-3 md:grid-cols-12 items-end">
              <div className="md:col-span-6">
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="ar-unused-usrp-asl-node"
                    className="block text-xs font-medium text-[#94A3B8]"
                  >
                    AllStarLink Node #
                  </label>
                  <span className="font-mono text-[10px] text-[#64748B]">
                    Unused USRP Nodes ({unusedUsrpAslNodes.length} available)
                  </span>
                </div>
                <select
                  id="ar-unused-usrp-asl-node"
                  value={selectedAslNode}
                  disabled={tuning || unusedUsrpAslNodes.length === 0}
                  onChange={(e) => {
                    const nextNode = e.target.value;
                    setSelectedAslNode(nextNode);
                    handleSelectAslStandalone(nextNode);
                  }}
                  className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none disabled:opacity-60"
                >
                  {unusedUsrpAslNodes.length === 0 ? (
                    <option value="">
                      — No unused USRP ASL nodes available —
                    </option>
                  ) : (
                    unusedUsrpAslNodes.map((node) => {
                      const cleanNum = node.nodeNumber.replace(/\D/g, '');
                      return (
                        <option key={node.id} value={cleanNum}>
                          Node {cleanNum}
                          {node.label ? ` — ${node.label}` : ''}
                          {` (USRP ${node.usrpRxPort}/${node.usrpTxPort})`}
                        </option>
                      );
                    })
                  )}
                </select>
                {unusedUsrpAslNodes.length === 0 && (
                  <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 rounded-md border border-[#F59E0B]/40 bg-[#1F170A] px-3 py-1.5 text-[11px] text-[#FCD34D]">
                    <span>
                      All configured USRP ASL nodes are currently assigned to Analog_Bridge instances, or none use the{' '}
                      <span className="font-mono text-[#FEF3C7]">USRP</span> driver.
                    </span>
                    {onOpenAslConfig && (
                      <button
                        type="button"
                        onClick={onOpenAslConfig}
                        className="rounded border border-[#F59E0B]/50 bg-[#0B0F14] px-2.5 py-1 text-[11px] font-medium text-[#FDE68A] hover:border-[#F59E0B] cursor-pointer"
                      >
                        Configure ASL Nodes
                      </button>
                    )}
                  </div>
                )}
              </div>

              <div className="md:col-span-6">
                <div className="rounded-md border border-[#1E2734] bg-[#0B0F14] px-3 py-2 font-mono text-[11px] text-[#94A3B8] tabular-nums">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span>
                      Standalone USRP Bus:{' '}
                      <span className="text-[#EEF2F6]">
                        TX → 127.0.0.1:{effectiveUsrpRx} · RX ← {effectiveUsrpTx}
                      </span>
                    </span>
                    <button
                      type="button"
                      disabled={aslConnLoading}
                      onClick={() => void fetchAslConnections()}
                      className="inline-flex items-center gap-1 text-[11px] text-[#38BDF8] hover:underline disabled:opacity-50 cursor-pointer"
                    >
                      <RefreshCw className={`h-3 w-3 ${aslConnLoading ? 'animate-spin' : ''}`} />
                      <span>Refresh Links</span>
                    </button>
                  </div>
                </div>
              </div>
            </div>

            {/* Connect to Other AllStarLink Nodes */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void runAslConnectionAction('connect');
              }}
              className="rounded-md border border-[#1E2734] bg-[#0B0F14] p-3.5 space-y-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[#EEF2F6]">
                  Connect to Other AllStarLink Nodes
                </span>
                <span className="font-mono text-[11px] text-[#64748B]">
                  {selectedAslNode
                    ? `Operating from ASL Node ${selectedAslNode}`
                    : 'Select an unused USRP node above'}
                </span>
              </div>

              <div className="grid grid-cols-1 gap-2.5 lg:grid-cols-12 items-end">
                <div className="lg:col-span-5">
                  <label
                    htmlFor="ar-asl-target-node"
                    className="block text-[11px] text-[#94A3B8]"
                  >
                    Target AllStarLink Node Number
                  </label>
                  <select
                    id="ar-asl-target-node"
                    value={
                      aslTargetMode === 'custom'
                        ? '__custom__'
                        : allPresetTargetNumbers.has(aslTargetNode)
                        ? aslTargetNode
                        : ''
                    }
                    onChange={(e) => {
                      const val = e.target.value;
                      if (val === '__custom__') {
                        setAslTargetMode('custom');
                        if (allPresetTargetNumbers.has(aslTargetNode)) {
                          setAslTargetNode('');
                        }
                      } else {
                        setAslTargetMode('preset');
                        setAslTargetNode(val);
                      }
                    }}
                    className="mt-1 w-full rounded-md border border-[#222B38] bg-[#11161D] px-3 py-2 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                  >
                    <option value="">— Select QX-18B, XMode, or Local ASL Node —</option>
                    {qx18bTargetOptions.length > 0 && (
                      <optgroup label="QX-18B USB Speaker-Mic">
                        {qx18bTargetOptions.map((opt) => (
                          <option key={`qx18b-${opt.nodeNumber}`} value={opt.nodeNumber}>
                            {opt.label}
                          </option>
                        ))}
                      </optgroup>
                    )}
                    {xmodeTargetOptions.length > 0 && (
                      <optgroup label="Cross-Mode (XMode) Bridge Nodes">
                        {xmodeTargetOptions.map((opt) => (
                          <option key={`xmode-${opt.nodeNumber}`} value={opt.nodeNumber}>
                            {opt.label}
                          </option>
                        ))}
                      </optgroup>
                    )}
                    {localTargetAslOptions.length > 0 && (
                      <optgroup label="Local Configured AllStarLink Nodes">
                        {localTargetAslOptions.map((opt) => (
                          <option key={`local-${opt.nodeNumber}`} value={opt.nodeNumber}>
                            {opt.label}
                          </option>
                        ))}
                      </optgroup>
                    )}
                    {savedRemoteTargetOptions.length > 0 && (
                      <optgroup label="Saved Remote / LAN Nodes">
                        {savedRemoteTargetOptions.map((opt) => (
                          <option key={`remote-${opt.nodeNumber}`} value={opt.nodeNumber}>
                            {opt.label}
                          </option>
                        ))}
                      </optgroup>
                    )}
                    <option value="__custom__">Enter Custom / Remote ASL Node #…</option>
                  </select>
                  {aslTargetMode === 'custom' && (
                    <input
                      type="text"
                      inputMode="numeric"
                      aria-label="Custom Target AllStarLink Node Number"
                      value={aslTargetNode}
                      onChange={(e) =>
                        setAslTargetNode(e.target.value.replace(/\D/g, '').slice(0, 7))
                      }
                      placeholder="e.g. 55553, 41223, 2061"
                      className="mt-2 w-full rounded-md border border-[#38BDF8]/50 bg-[#11161D] px-3 py-2 font-mono text-xs text-[#EEF2F6] placeholder-[#64748B] focus:border-[#38BDF8] focus:outline-none"
                    />
                  )}
                </div>

                <div className="lg:col-span-7 flex flex-wrap items-center gap-2">
                  <button
                    type="submit"
                    disabled={Boolean(aslActionBusy) || !selectedAslNode || !aslTargetNode.trim()}
                    className="inline-flex items-center gap-1.5 rounded-md bg-[#0284C7] px-3 py-2 text-xs font-semibold text-white hover:bg-[#0369A1] disabled:opacity-50 whitespace-nowrap cursor-pointer"
                  >
                    <Link2 className="h-3.5 w-3.5" />
                    <span>Connect (*3)</span>
                  </button>
                  <button
                    type="button"
                    disabled={Boolean(aslActionBusy) || !selectedAslNode || !aslTargetNode.trim()}
                    onClick={() => void runAslConnectionAction('permanent-connect')}
                    title="ASL3 Permanent Transceive (*813)"
                    className="inline-flex items-center gap-1.5 rounded-md border border-[#38BDF8]/50 bg-[#0C2438] px-3 py-2 text-xs font-medium text-[#EEF2F6] hover:bg-[#0E324D] disabled:opacity-50 whitespace-nowrap cursor-pointer"
                  >
                    <Zap className="h-3.5 w-3.5 text-[#38BDF8]" />
                    <span>Perm TX (*813)</span>
                  </button>
                  <button
                    type="button"
                    disabled={Boolean(aslActionBusy) || !selectedAslNode || !aslTargetNode.trim()}
                    onClick={() => void runAslConnectionAction('monitor')}
                    className="inline-flex items-center gap-1.5 rounded-md border border-[#222B38] bg-[#11161D] px-3 py-2 text-xs font-medium text-[#CBD5E1] hover:border-[#38BDF8] hover:text-[#EEF2F6] disabled:opacity-50 whitespace-nowrap cursor-pointer"
                  >
                    <Headphones className="h-3.5 w-3.5 text-[#94A3B8]" />
                    <span>Monitor (*2)</span>
                  </button>
                  <button
                    type="button"
                    disabled={Boolean(aslActionBusy) || !selectedAslNode || !aslTargetNode.trim()}
                    onClick={() => void runAslConnectionAction('permanent-monitor')}
                    title="ASL3 Permanent Monitor Only (*812)"
                    className="inline-flex items-center gap-1.5 rounded-md border border-[#222B38] bg-[#11161D] px-3 py-2 text-xs font-medium text-[#CBD5E1] hover:border-[#38BDF8] hover:text-[#EEF2F6] disabled:opacity-50 whitespace-nowrap cursor-pointer"
                  >
                    <Headphones className="h-3.5 w-3.5 text-[#38BDF8]" />
                    <span>Perm Mon (*812)</span>
                  </button>
                  <button
                    type="button"
                    disabled={Boolean(aslActionBusy) || !selectedAslNode || !aslTargetNode.trim()}
                    onClick={() => void runAslConnectionAction('disconnect')}
                    className="inline-flex items-center gap-1.5 rounded-md border border-[#222B38] bg-[#11161D] px-3 py-2 text-xs font-medium text-[#CBD5E1] hover:border-[#F59E0B] hover:text-[#FCD34D] disabled:opacity-50 whitespace-nowrap cursor-pointer"
                  >
                    <Unlink className="h-3.5 w-3.5" />
                    <span>Disconnect (*1)</span>
                  </button>
                  <button
                    type="button"
                    disabled={Boolean(aslActionBusy) || !selectedAslNode || !aslTargetNode.trim()}
                    onClick={() => void runAslConnectionAction('permanent-disconnect')}
                    title="ASL3 Permanent Disconnect (*811)"
                    className="inline-flex items-center gap-1.5 rounded-md border border-[#F59E0B]/40 bg-[#1F1A12] px-3 py-2 text-xs font-medium text-[#FCD34D] hover:border-[#F59E0B] disabled:opacity-50 whitespace-nowrap cursor-pointer"
                  >
                    <Unlink className="h-3.5 w-3.5" />
                    <span>Perm Disc (*811)</span>
                  </button>
                  <button
                    type="button"
                    disabled={Boolean(aslActionBusy) || !selectedAslNode}
                    onClick={() => void runAslConnectionAction('disconnect-all')}
                    className="inline-flex items-center gap-1.5 rounded-md border border-[#DC2626]/40 bg-[#1F1215] px-3 py-2 text-xs font-medium text-[#FCA5A5] hover:border-[#EF4444] disabled:opacity-50 whitespace-nowrap cursor-pointer"
                  >
                    <PhoneOff className="h-3.5 w-3.5" />
                    <span>Drop All (*76)</span>
                  </button>
                </div>
              </div>

              {/* Saved Remote Nodes Quick-Fill (if any configured in ASL Config) */}
              {(allstar.remoteNodes ?? []).length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-[#1E2734]">
                  <span className="text-[11px] font-medium text-[#64748B] mr-1">Saved Nodes:</span>
                  {(allstar.remoteNodes ?? []).map((rn) => (
                    <button
                      key={rn.id}
                      type="button"
                      onClick={() => {
                        const clean = rn.nodeNumber.replace(/\D/g, '');
                        setAslTargetMode(allPresetTargetNumbers.has(clean) ? 'preset' : 'custom');
                        setAslTargetNode(clean);
                      }}
                      className="rounded border border-[#222B38] bg-[#11161D] px-2 py-0.5 font-mono text-[11px] text-[#CBD5E1] hover:border-[#38BDF8] hover:text-[#EEF2F6] cursor-pointer"
                    >
                      {rn.nodeNumber}
                      {rn.comment ? ` · ${rn.comment}` : ''}
                    </button>
                  ))}
                </div>
              )}

              {/* Active Connected ASL Peers for Selected Public Node */}
              <div className="border-t border-[#1E2734] pt-3">
                <div className="flex items-center justify-between text-[11px] text-[#94A3B8] mb-2">
                  <span className="font-medium text-[#CBD5E1]">
                    Connected AllStarLink Nodes ({selectedNodeConnectionStatus?.connectedNodes.length ?? 0})
                  </span>
                  {aslConnections && !aslConnections.available && (
                    <span className="font-mono text-[#64748B]">
                      {aslConnections.error || 'Asterisk rpt status unavailable'}
                    </span>
                  )}
                </div>

                {!selectedNodeConnectionStatus ||
                selectedNodeConnectionStatus.connectedNodes.length === 0 ? (
                  <div className="text-xs text-[#64748B] font-mono">
                    {selectedAslNode
                      ? `No remote AllStarLink nodes currently linked to node ${selectedAslNode}.`
                      : 'Select an unused USRP AllStarLink node to view active connections.'}
                  </div>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    {selectedNodeConnectionStatus.connectedNodes.map((peer) => (
                      <div
                        key={`${selectedAslNode}-${peer.nodeNumber}`}
                        className="inline-flex items-center gap-2 rounded-md border border-[#222B38] bg-[#11161D] px-2.5 py-1.5 font-mono text-xs"
                      >
                        <span className="h-1.5 w-1.5 rounded-full bg-[#22C55E]" aria-hidden="true" />
                        <span className="font-semibold text-[#EEF2F6]">{peer.nodeNumber}</span>
                        <span className="text-[11px] text-[#94A3B8]">{peer.mode}</span>
                        {peer.elapsed && (
                          <span className="text-[11px] text-[#64748B] tabular-nums">
                            {peer.elapsed}
                          </span>
                        )}
                        <button
                          type="button"
                          disabled={Boolean(aslActionBusy)}
                          onClick={() =>
                            void runAslConnectionAction('disconnect', peer.nodeNumber)
                          }
                          title={`Disconnect node ${peer.nodeNumber} (*1)`}
                          className="ml-1 inline-flex items-center gap-1 rounded border border-[#222B38] bg-[#0B0F14] px-1.5 py-0.5 text-[10px] text-[#CBD5E1] hover:border-[#F59E0B] hover:text-[#FCD34D] disabled:opacity-50 cursor-pointer"
                        >
                          <Unlink className="h-2.5 w-2.5" />
                          <span>Drop</span>
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {aslActionFeedback && (
                <div className="rounded-md border border-[#22C55E]/30 bg-[#0D2116] px-3 py-2 font-mono text-xs text-[#86EFAC]">
                  {aslActionFeedback}
                </div>
              )}
              {aslActionError && (
                <div
                  role="alert"
                  className="rounded-md border border-[#DC2626]/40 bg-[#261114] px-3 py-2 text-xs text-[#FCA5A5]"
                >
                  {aslActionError}
                </div>
              )}
            </form>
          </div>
        ) : (
          <>
            {/* Direct Talkgroup / Reflector Tune Form */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const label =
                  tgLabelInput.trim() && tgLabelInput.trim() !== activeTalkgroupLabel
                    ? tgLabelInput.trim()
                    : tgInput.trim();
                void executeTune(selectedMode, tgInput, label);
              }}
              className="grid grid-cols-1 gap-3 md:grid-cols-12 items-end"
            >
              <div className="md:col-span-5">
                <label
                  htmlFor="ar-tune-tg"
                  className="block text-xs font-medium text-[#94A3B8]"
                >
                  {selectedMode === 'YSF'
                    ? 'YSF Reflector ID or Host:Port'
                    : selectedMode === 'DSTAR'
                    ? 'D-STAR Reflector / Module'
                    : `${selectedMode} Talkgroup ID`}
                </label>
                <input
                  id="ar-tune-tg"
                  type="text"
                  value={tgInput}
                  onChange={(e) => {
                    setTgInput(e.target.value);
                    setTgLabelInput(e.target.value);
                  }}
                  placeholder={getDefaultTgPlaceholder(selectedMode)}
                  className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] placeholder-[#64748B] focus:border-[#38BDF8] focus:outline-none"
                />
              </div>

              <div className="md:col-span-4">
                <label
                  htmlFor="ar-tune-label"
                  className="block text-xs font-medium text-[#94A3B8]"
                >
                  Display Label (Optional)
                </label>
                <input
                  id="ar-tune-label"
                  type="text"
                  value={tgLabelInput}
                  onChange={(e) => setTgLabelInput(e.target.value)}
                  placeholder="e.g. Worldwide, AmericaLink"
                  className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 text-xs text-[#EEF2F6] placeholder-[#64748B] focus:border-[#38BDF8] focus:outline-none"
                />
              </div>

              <div className="md:col-span-3 flex items-center gap-2">
                <button
                  type="submit"
                  disabled={tuning || !tgInput.trim()}
                  className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-md bg-[#0284C7] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#0369A1] disabled:opacity-50 transition-colors whitespace-nowrap cursor-pointer"
                >
                  <Radio className={`h-3.5 w-3.5 ${tuning ? 'animate-spin' : ''}`} />
                  <span>{tuning ? 'Tuning...' : 'Tune'}</span>
                </button>
                {disconnectTarget && (
                  <button
                    type="button"
                    disabled={tuning}
                    onClick={() => {
                      setTgInput(disconnectTarget.id);
                      setTgLabelInput(disconnectTarget.label);
                      void executeTune(selectedMode, disconnectTarget.id, disconnectTarget.label);
                    }}
                    title={`Send ${disconnectTarget.id} (${disconnectTarget.label})`}
                    className="inline-flex items-center gap-1.5 rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 text-xs font-medium text-[#CBD5E1] hover:border-[#F59E0B] hover:text-[#FCD34D] disabled:opacity-50 whitespace-nowrap cursor-pointer"
                  >
                    <PhoneOff className="h-3.5 w-3.5" />
                    <span>Unlink</span>
                  </button>
                )}
              </div>
            </form>

            {/* Quick-Tune Presets */}
            <div className="flex flex-wrap items-center gap-1.5 pt-1">
              <span className="text-[11px] font-medium text-[#64748B] mr-1">Quick Tune:</span>
              {MODE_PRESETS[selectedMode].map((preset) => {
                const isCurrent =
                  activeMode === selectedMode &&
                  activeTalkgroup.toLowerCase() === preset.id.toLowerCase();
                return (
                  <button
                    key={preset.id}
                    type="button"
                    disabled={tuning}
                    onClick={() => {
                      setTgInput(preset.id);
                      setTgLabelInput(preset.label);
                      void executeTune(selectedMode, preset.id, preset.label);
                    }}
                    className={`rounded border px-2.5 py-1 font-mono text-[11px] transition-colors cursor-pointer disabled:opacity-50 ${
                      isCurrent
                        ? 'border-[#38BDF8] bg-[#0C2438] text-[#EEF2F6]'
                        : 'border-[#222B38] bg-[#0B0F14] text-[#CBD5E1] hover:border-[#38BDF8] hover:text-[#EEF2F6]'
                    }`}
                  >
                    {preset.label}
                  </button>
                );
              })}
            </div>

            {/* Host Directory Selector for YSFHosts / P25Hosts / NXDNHosts */}
            {supportsHostDirectory && (
              <div className="grid grid-cols-1 gap-3 border-t border-[#1E2734] pt-3.5 md:grid-cols-12 items-end">
                <div className="md:col-span-4">
                  <label
                    htmlFor="ar-host-filter"
                    className="block text-[11px] text-[#94A3B8]"
                  >
                    Search {selectedMode}Hosts ({hostEntries.length.toLocaleString()})
                  </label>
                  <div className="relative mt-1">
                    <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#64748B]" />
                    <input
                      id="ar-host-filter"
                      type="search"
                      value={hostFilter}
                      onChange={(e) => setHostFilter(e.target.value)}
                      placeholder={`Filter ${selectedMode} reflectors...`}
                      className="w-full rounded-md border border-[#222B38] bg-[#0B0F14] py-1.5 pl-8 pr-3 text-xs text-[#EEF2F6] placeholder-[#64748B] focus:border-[#38BDF8] focus:outline-none"
                    />
                  </div>
                </div>

                <div className="md:col-span-6">
                  <div className="flex items-center justify-between">
                    <label
                      htmlFor="ar-host-select"
                      className="block text-[11px] text-[#94A3B8]"
                    >
                      Select from {selectedMode}Hosts Directory
                      {hostSource ? ` (${hostSource})` : ''}
                    </label>
                  </div>
                  <select
                    id="ar-host-select"
                    value={selectedHostValue}
                    onChange={(e) => handleHostSelect(e.target.value)}
                    disabled={hostLoading || tuning}
                    className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-2.5 py-1.5 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none disabled:opacity-50"
                  >
                    <option value="">
                      {hostLoading
                        ? `Loading ${selectedMode}Hosts...`
                        : filteredHostEntries.length === 0
                        ? `No matching ${selectedMode} reflectors`
                        : `Pick a ${selectedMode} reflector to tune (${filteredHostEntries.length} shown)`}
                    </option>
                    {filteredHostEntries.map((entry) => {
                      const key = `${entry.id}|${entry.address}|${entry.port}`;
                      const desc = entry.description || entry.name || entry.address;
                      return (
                        <option key={key} value={key}>
                          {entry.isPrivate ? '* ' : ''}
                          {entry.id} — {desc} ({entry.address}:{entry.port})
                          {entry.isPrivate ? ' [Private]' : ''}
                        </option>
                      );
                    })}
                  </select>
                </div>

                <div className="md:col-span-2">
                  <button
                    type="button"
                    disabled={hostLoading}
                    onClick={() =>
                      void loadHostDirectory(selectedMode as 'YSF' | 'P25' | 'NXDN', true)
                    }
                    className="w-full inline-flex items-center justify-center gap-1.5 rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-1.5 text-xs font-medium text-[#CBD5E1] hover:border-[#38BDF8] hover:text-[#EEF2F6] disabled:opacity-50 cursor-pointer"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${hostLoading ? 'animate-spin' : ''}`} />
                    <span>Refresh</span>
                  </button>
                </div>
              </div>
            )}
          </>
        )}

        {tuneFeedback && (
          <div className="rounded-md border border-[#22C55E]/30 bg-[#0D2116] px-3 py-2 font-mono text-xs text-[#86EFAC]">
            {tuneFeedback}
          </div>
        )}
        {tuneError && (
          <div
            role="alert"
            className="rounded-md border border-[#DC2626]/40 bg-[#261114] px-3 py-2 text-xs text-[#FCA5A5]"
          >
            {tuneError}
          </div>
        )}
      </section>

      {/* Focal Anchor: Real-Time Audio Telemetry & Oscilloscope (Audio Monitor Template) */}
      <section className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-stretch">
        <div className="lg:col-span-8 rounded-md border border-[#222B38] bg-[#11161D] p-5 flex flex-col justify-between">
          <div className="mb-4 flex flex-wrap items-baseline justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold text-[#EEF2F6]">
                Real-Time USRP Audio Scope
              </h3>
              <p className="mt-0.5 text-xs text-[#94A3B8] font-mono tabular-nums">
                {activeModeBadge} · Analog_Reflector ·{' '}
                {isAslStandalone
                  ? 'Direct USRP PCM 8kHz (No Digital Mode)'
                  : activeTelemetry?.codecPipeline ?? 'AMBE+2 ↔ PCM 8kHz'}
              </p>
            </div>
            <div className="flex items-center gap-3 font-mono text-xs tabular-nums">
              {activeTelemetry?.clipping && (
                <span className="font-semibold text-[#EF4444]">CLIPPING</span>
              )}
              <span className={`font-semibold ${stateTextClass}`}>{stateLabel}</span>
              <span className="text-[#475569]">/</span>
              <span className="text-[#CBD5E1]">{activeTalkgroupLabel}</span>
            </div>
          </div>

          <AudioScopeCanvas telemetry={activeTelemetry} />

          {/* Live Numeric Telemetry Strip */}
          <div className="mt-4 grid grid-cols-2 gap-4 border-t border-[#1E2734] pt-4 sm:grid-cols-5">
            <div>
              <div className="text-xs text-[#94A3B8]">Vocoder Latency</div>
              <div className="mt-1 font-mono text-sm font-medium text-[#EEF2F6] tabular-nums">
                {(activeTelemetry?.vocoderLatencyMs ?? 0).toFixed(1)} ms
              </div>
            </div>
            <div>
              <div className="text-xs text-[#94A3B8]">Network Jitter</div>
              <div className="mt-1 font-mono text-sm font-medium text-[#EEF2F6] tabular-nums">
                {(activeTelemetry?.jitterMs ?? 0).toFixed(1)} ms
              </div>
            </div>
            <div>
              <div className="text-xs text-[#94A3B8]">Packet Loss</div>
              <div className="mt-1 font-mono text-sm font-medium text-[#EEF2F6] tabular-nums">
                {(activeTelemetry?.packetLossPct ?? 0).toFixed(2)}%
              </div>
            </div>
            <div>
              <div className="text-xs text-[#94A3B8]">Frame BER</div>
              <div className="mt-1 font-mono text-sm font-medium text-[#EEF2F6] tabular-nums">
                {(activeTelemetry?.berPct ?? 0).toFixed(2)}%
              </div>
            </div>
            <div>
              <div className="text-xs text-[#94A3B8]">Codec Bitrate</div>
              <div className="mt-1 font-mono text-sm font-medium text-[#EEF2F6] tabular-nums">
                {(activeTelemetry?.bitrateKbps ?? 0).toFixed(1)} kbps
              </div>
            </div>
          </div>
        </div>

        {/* Active Transmission & Audio Gain Column */}
        <div className="lg:col-span-4 rounded-md border border-[#222B38] bg-[#11161D] p-5 flex flex-col justify-between gap-5">
          <div>
            <div className="text-xs font-medium text-[#94A3B8]">Active Transmission</div>
            {activeTelemetry?.activeCallsign ? (
              <div className="mt-2">
                <div className="flex items-baseline justify-between">
                  <span className="font-mono text-2xl font-semibold tracking-tight text-[#EEF2F6]">
                    {activeTelemetry.activeCallsign}
                  </span>
                  <span className="font-mono text-xs text-[#94A3B8] tabular-nums">
                    {activeTelemetry.streamDurationSec.toFixed(1)}s
                  </span>
                </div>
                <div className="mt-1 text-xs text-[#94A3B8] font-mono tabular-nums">
                  ID {activeTelemetry.activeDmrId} · {activeTelemetry.activeOperator} · TS{activeTelemetry.activeSlot}
                </div>
              </div>
            ) : (
              <div className="mt-2">
                <div className="font-mono text-xl font-medium text-[#64748B]">Standby</div>
                <div className="mt-1 text-xs text-[#64748B]">
                  {isAslStandalone
                    ? `AllStarLink Standalone · ${activeTalkgroupLabel}`
                    : `Tuned to ${activeMode} · ${activeTalkgroupLabel}`}
                </div>
              </div>
            )}
          </div>

          {/* Calibrated Audio Gain Staging (Bound to Active Mode Analog_Bridge if available) */}
          <div className="border-t border-[#1E2734] pt-4 space-y-3.5">
            {matchedBridge ? (
              <>
                <div className="flex items-center justify-between">
                  <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#94A3B8]">
                    <Sliders className="h-3.5 w-3.5" />
                    Audio Gain Staging
                  </span>
                  <label className="inline-flex items-center gap-2 text-xs text-[#CBD5E1] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={
                        matchedBridge.usrpAudioMode
                          ? matchedBridge.usrpAudioMode === 'AUDIO_USE_AGC'
                          : Boolean(matchedBridge.agcEnabled)
                      }
                      onChange={(e) =>
                        onUpdateBridge(matchedBridge.id, {
                          agcEnabled: e.target.checked,
                          usrpAudioMode: e.target.checked ? 'AUDIO_USE_AGC' : 'AUDIO_USE_GAIN',
                        })
                      }
                      className="h-3.5 w-3.5 accent-[#0284C7]"
                    />
                    <span>USRP AGC</span>
                  </label>
                </div>

                <div>
                  <div className="flex justify-between text-xs font-mono tabular-nums">
                    <span className="text-[#94A3B8]">usrpGain (Digital RX → ASL TX)</span>
                    <span className="text-[#EEF2F6]">
                      {localTxGain >= 0 ? `+${localTxGain.toFixed(1)}` : localTxGain.toFixed(1)} dB · {Math.pow(10, localTxGain / 20).toFixed(2)}x
                    </span>
                  </div>
                  <input
                    type="range"
                    min={-18}
                    max={14}
                    step={0.5}
                    value={localTxGain}
                    onChange={(e) => setLocalTxGain(Number(e.target.value))}
                    onPointerUp={(e) =>
                      onUpdateBridge(matchedBridge.id, {
                        txAudioGain: Number(e.currentTarget.value),
                        usrpAudioMode: 'AUDIO_USE_GAIN',
                        agcEnabled: false,
                      })
                    }
                    onKeyUp={(e) =>
                      onUpdateBridge(matchedBridge.id, {
                        txAudioGain: Number(e.currentTarget.value),
                        usrpAudioMode: 'AUDIO_USE_GAIN',
                        agcEnabled: false,
                      })
                    }
                    className="console-slider mt-1.5 w-full"
                    aria-label="usrpGain (Digital RX to Analog/ASL TX) in decibels"
                  />
                </div>

                <div>
                  <div className="flex justify-between text-xs font-mono tabular-nums">
                    <span className="text-[#94A3B8]">tlvGain (ASL RX → Digital TX)</span>
                    <span className="text-[#EEF2F6]">
                      {localRxGain >= 0 ? `+${localRxGain.toFixed(1)}` : localRxGain.toFixed(1)} dB · {Math.pow(10, localRxGain / 20).toFixed(2)}x
                    </span>
                  </div>
                  <input
                    type="range"
                    min={-18}
                    max={14}
                    step={0.5}
                    value={localRxGain}
                    onChange={(e) => setLocalRxGain(Number(e.target.value))}
                    onPointerUp={(e) =>
                      onUpdateBridge(matchedBridge.id, {
                        rxAudioGain: Number(e.currentTarget.value),
                        tlvAudioMode: 'AUDIO_USE_GAIN',
                      })
                    }
                    onKeyUp={(e) =>
                      onUpdateBridge(matchedBridge.id, {
                        rxAudioGain: Number(e.currentTarget.value),
                        tlvAudioMode: 'AUDIO_USE_GAIN',
                      })
                    }
                    className="console-slider mt-1.5 w-full"
                    aria-label="tlvGain (Analog/ASL RX to Digital TX) in decibels"
                  />
                </div>
              </>
            ) : (
              <div className="space-y-2 text-xs text-[#94A3B8]">
                <div className="font-medium text-[#CBD5E1]">
                  {isAslStandalone ? 'AllStarLink Standalone Runtime' : 'Reflector Runtime'}
                </div>
                <div className="font-mono text-[11px] tabular-nums space-y-1">
                  {isAslStandalone ? (
                    <>
                      <div>ASL USRP Node: {activeAslNodeNum || 'None selected'}</div>
                      <div>
                        Connected Peers: {selectedNodeConnectionStatus?.connectedNodes.length ?? 0}
                      </div>
                      <div>USRP TX/RX: {effectiveUsrpRx} / {effectiveUsrpTx}</div>
                    </>
                  ) : (
                    <>
                      <div>WebRTC WS Port: {config.wsPort || '28888'}</div>
                      <div>DVSwitch Mobile: {config.mobilePort || '12345'}</div>
                      <div>Auto-Mute: {config.autoMute ? 'Enabled' : 'Disabled'}</div>
                    </>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Last Heard / Stream Activity Table (Audio Monitor Template) */}
      <section className="rounded-md border border-[#222B38] bg-[#11161D]">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#222B38] px-5 py-3.5">
          <div>
            <h3 className="text-sm font-semibold text-[#EEF2F6]">
              Last Heard Activity · Analog_Reflector
            </h3>
            <p className="text-xs text-[#94A3B8] font-mono">
              {config.logFileName || '/var/log/dvswitch/Analog_Reflector.log'} · Last 10 lines
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1 rounded-md border border-[#222B38] bg-[#0B0F14] p-0.5">
              {['ALL', 'STFU', 'DMR', 'YSF', 'P25', 'DSTAR', 'NXDN'].map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setModeFilter(mode)}
                  className={`rounded px-2.5 py-1 text-[11px] font-medium transition-colors cursor-pointer ${
                    modeFilter === mode
                      ? 'bg-[#1D2736] text-[#EEF2F6]'
                      : 'text-[#94A3B8] hover:text-[#EEF2F6]'
                  }`}
                >
                  {mode === 'ALL' ? 'All Modes' : mode}
                </button>
              ))}
            </div>
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#64748B]" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Filter callsign or TG"
                className="w-48 rounded-md border border-[#222B38] bg-[#0B0F14] py-1.5 pl-8 pr-3 text-xs text-[#EEF2F6] placeholder-[#64748B] focus:border-[#38BDF8] focus:outline-none"
              />
            </div>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-[#1E2734] text-[#94A3B8]">
                <th className="px-5 py-2.5 font-medium">Time</th>
                <th className="px-4 py-2.5 font-medium">Callsign</th>
                <th className="px-4 py-2.5 font-medium">DMR ID</th>
                <th className="px-4 py-2.5 font-medium">Mode</th>
                <th className="px-4 py-2.5 font-medium">Target</th>
                <th className="px-4 py-2.5 font-medium text-right">Duration</th>
                <th className="px-4 py-2.5 font-medium text-right">Loss</th>
                <th className="px-5 py-2.5 font-medium text-right">BER</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1A222E]">
              {filteredHeard.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-5 py-8 text-center text-[#64748B]">
                    No voice transmissions found matching the current filter.
                  </td>
                </tr>
              ) : (
                filteredHeard.map((item) => (
                  <tr key={item.id} className="hover:bg-[#151C26] transition-colors">
                    <td className="px-5 py-2.5 font-mono text-[#94A3B8] tabular-nums whitespace-nowrap">
                      {formatTime(item.timestamp)}
                    </td>
                    <td className="px-4 py-2.5 font-mono font-semibold text-[#EEF2F6] whitespace-nowrap">
                      {item.callsign}
                      {item.operator && (
                        <span className="ml-2 font-sans font-normal text-[#94A3B8]">
                          {item.operator}
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-[#CBD5E1] tabular-nums">
                      {item.dmrId || '—'}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-[#38BDF8]">{item.mode}</td>
                    <td className="px-4 py-2.5 text-[#CBD5E1] whitespace-nowrap">
                      {item.talkgroup}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono text-[#CBD5E1] tabular-nums">
                      {item.durationSec.toFixed(1)}s
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono text-[#CBD5E1] tabular-nums">
                      {item.lossPct.toFixed(1)}%
                    </td>
                    <td className="px-5 py-2.5 text-right font-mono text-[#CBD5E1] tabular-nums">
                      {item.berPct.toFixed(1)}%
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Signal Path Pipeline Strip (Audio Monitor Template) */}
      <section className="rounded-md border border-[#222B38] bg-[#11161D] p-5">
        <div className="mb-3 flex items-baseline justify-between">
          <h3 className="text-sm font-semibold text-[#EEF2F6]">
            {isAslStandalone ? 'AllStarLink Direct Audio Signal Path' : 'Digital Voice Signal Path'}
          </h3>
          <span className="font-mono text-xs text-[#94A3B8] tabular-nums">
            {isAslStandalone
              ? `No Digital Vocoder · ASL Node ${activeAslNodeNum || '—'}`
              : `DMR ID ${config.dmrID || station.dmrId} · Auto-Mute ${config.autoMute ? 'On' : 'Off'}`}
          </span>
        </div>

        <div className="grid grid-cols-1 gap-3 md:grid-cols-9 items-center">
          <div className="md:col-span-2 border-t border-[#222B38] pt-2.5 md:border-t-0 md:pt-0">
            <div className="text-xs text-[#94A3B8]">1. Analog_Reflector</div>
            <div className="mt-1 font-mono text-xs text-[#EEF2F6] truncate">
              {config.nodeName || station.callsign}
            </div>
            <div className="mt-0.5 font-mono text-[11px] text-[#64748B] tabular-nums">
              WS {config.wsPort || '28888'} · Mobile {config.mobilePort || '12345'}
            </div>
          </div>

          <div className="hidden md:flex justify-center text-[#475569]">
            <ArrowRight className="h-4 w-4" />
          </div>

          <div className="md:col-span-2 border-t border-[#222B38] pt-2.5 md:border-t-0 md:pt-0">
            <div className="text-xs text-[#94A3B8]">2. USRP Audio Bus</div>
            <div className="mt-1 font-mono text-xs text-[#EEF2F6] tabular-nums">
              TX {effectiveUsrpTx} / RX {effectiveUsrpRx}
            </div>
            <div className="mt-0.5 font-mono text-[11px] text-[#64748B]">
              {isAslStandalone ? '127.0.0.1' : config.abAddress || '127.0.0.1'} · 8 kHz PCM
            </div>
          </div>

          <div className="hidden md:flex justify-center text-[#475569]">
            <ArrowRight className="h-4 w-4" />
          </div>

          <div className="md:col-span-1 border-t border-[#222B38] pt-2.5 md:border-t-0 md:pt-0">
            <div className="text-xs text-[#94A3B8]">3. Mode</div>
            <div className="mt-1 font-mono text-xs text-[#38BDF8] font-semibold">
              {activeModeBadge}
            </div>
            <div className="mt-0.5 font-mono text-[11px] text-[#64748B] truncate">
              {isAslStandalone
                ? 'chan_usrp'
                : matchedBridge
                ? matchedBridge.mode === 'P25' && matchedBridge.vocoderEngine === 'md380-emu'
                  ? 'IMBE Software'
                  : matchedBridge.vocoderEngine
                : 'dvswitch.sh'}
            </div>
          </div>

          <div className="hidden md:flex justify-center text-[#475569]">
            <ArrowRight className="h-4 w-4" />
          </div>

          <div className="md:col-span-2 border-t border-[#222B38] pt-2.5 md:border-t-0 md:pt-0">
            <div className="text-xs text-[#94A3B8]">
              {isAslStandalone ? '4. ASL USRP Node' : '4. Tuned Target'}
            </div>
            <div
              className="mt-1 font-mono text-xs text-[#EEF2F6] truncate"
              title={activeTalkgroupLabel}
            >
              {activeTalkgroupLabel}
            </div>
            <div className="mt-0.5 font-mono text-[11px] text-[#64748B] truncate">
              {isAslStandalone
                ? `${selectedNodeConnectionStatus?.connectedNodes.length ?? 0} linked peer(s)`
                : matchedBridge
                ? matchedBridge.masterAddress
                : activeTalkgroup}
            </div>
          </div>
        </div>
      </section>
        </>
      )}
    </div>
  );
}
