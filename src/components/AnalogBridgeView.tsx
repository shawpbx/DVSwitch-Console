import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  Check,
  Eye,
  EyeOff,
  FolderOpen,
  Globe,
  Link2,
  Pencil,
  Plus,
  Power,
  PowerOff,
  RefreshCw,
  Save,
  Server,
  Shield,
  Shuffle,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import type {
  AllStarConfig,
  AllStarNodeConfig,
  AnalogAudioMode,
  AslTargetMode,
  BridgeConfig,
  DeployConfigResult,
  DigitalMode,
  StationIdentity,
  VocoderEngine,
} from '../types/dvswitch';
import {
  collectBridgeGatewayPorts,
  detectPortConflicts,
  bridgeUsesMd380Emu,
  findNextFreeVocoderPort,
  getAllStarNodes,
  getAnalogBridgeFileName,
  getAnalogBridgeUnitName,
  getAslNodeFileName,
  getBridgeDisplayName,
  getBridgeInstanceDir,
  getBridgeInstanceLogDir,
  getBridgeInstanceSlug,
  getMd380EmuEnvFileName,
  getMd380EmuUnitName,
  getNxdnGatewayFileName,
  getNxdnGatewayUnitName,
  getNxdnStartupTalkgroup,
  getP25GatewayFileName,
  getP25GatewayUnitName,
  getP25StartupTalkgroup,
  getYsfGatewayFileName,
  getYsfGatewayUnitName,
  getYsfStartupReflector,
  isLocalAslBridge,
  isQx18bManagedNode,
  isReservedDigitalGatewayPort,
  pickRandomBridgeFrequencyHz,
  resolveBridgeFrequencies,
  suggestNextPrivateAslNode,
} from '../lib/generators';
import { authFetch } from '../lib/auth';

interface ReflectorOption {
  id: string;
  name: string;
  description: string;
  startupValue: string;
  address?: string;
  port?: number;
  password?: string;
  isPrivate?: boolean;
}

const STATIC_MODE_REFLECTORS: Partial<Record<DigitalMode, ReflectorOption[]>> = {
  DMR: [
    { id: '3100', name: 'USA Nationwide', description: 'BrandMeister TG 3100', startupValue: '3100' },
    { id: '91', name: 'Worldwide', description: 'BrandMeister TG 91', startupValue: '91' },
    { id: '93', name: 'North America', description: 'BrandMeister TG 93', startupValue: '93' },
    { id: '310', name: 'TAC 310', description: 'BrandMeister TG 310', startupValue: '310' },
    { id: '31665', name: 'TGIF Main', description: 'TGIF Network TG 31665', startupValue: '31665' },
    { id: '9990', name: 'Parrot Echo Test', description: 'Private/Echo Test TG 9990', startupValue: '9990' },
  ],
  STFU: [
    { id: '91', name: 'Worldwide', description: 'BrandMeister TG 91 (ODMRTP)', startupValue: '91' },
    { id: '3100', name: 'USA Nationwide', description: 'BrandMeister TG 3100', startupValue: '3100' },
    { id: '93', name: 'North America', description: 'BrandMeister TG 93', startupValue: '93' },
    { id: '310', name: 'TAC 310', description: 'BrandMeister TG 310', startupValue: '310' },
    { id: '3106', name: 'California', description: 'BrandMeister TG 3106', startupValue: '3106' },
    { id: '9990', name: 'Parrot Echo Test', description: 'BrandMeister Echo Test TG 9990', startupValue: '9990' },
  ],
  DSTAR: [
    { id: 'REF001C', name: 'REF001C', description: 'Worldwide Mega-Reflector Module C', startupValue: 'REF001C' },
    { id: 'REF030C', name: 'REF030C', description: 'USA Nationwide Module C', startupValue: 'REF030C' },
    { id: 'REF004C', name: 'REF004C', description: 'International Module C', startupValue: 'REF004C' },
    { id: 'REF014C', name: 'REF014C', description: 'Western USA Module C', startupValue: 'REF014C' },
    { id: 'XRF002A', name: 'XRF002A', description: 'XRF002 Module A', startupValue: 'XRF002A' },
    { id: 'XLX020C', name: 'XLX020C', description: 'XLX020 Multi-Protocol Module C', startupValue: 'XLX020C' },
    { id: 'DCS006C', name: 'DCS006C', description: 'DCS006 USA Module C', startupValue: 'DCS006C' },
  ],
};

interface BrandMeisterServerOption {
  id: string;
  name: string;
  address: string;
  port: number;
}

const FALLBACK_BM_SERVERS: BrandMeisterServerOption[] = [
  { id: '3102', name: 'BM_3102_United_States', address: '3102.master.brandmeister.network', port: 62031 },
  { id: '3103', name: 'BM_3103_United_States', address: '3103.master.brandmeister.network', port: 62031 },
  { id: '3104', name: 'BM_3104_United_States', address: '3104.master.brandmeister.network', port: 62031 },
  { id: '3101', name: 'BM_3101_United_States', address: '3101.master.brandmeister.network', port: 62031 },
  { id: '3021', name: 'BM_3021_Canada', address: '3021.master.brandmeister.network', port: 62031 },
  { id: '2341', name: 'BM_2341_United_Kingdom', address: '2341.master.brandmeister.network', port: 62031 },
  { id: '2621', name: 'BM_2621_Germany', address: '2621.master.brandmeister.network', port: 62031 },
  { id: '2622', name: 'BM_2622_Germany', address: '2622.master.brandmeister.network', port: 62031 },
  { id: '2081', name: 'BM_2081_France', address: '2081.master.brandmeister.network', port: 62031 },
  { id: '5051', name: 'BM_5051_Australia', address: '5051.master.brandmeister.network', port: 62031 },
];

const STFU_BM_SERVERS: BrandMeisterServerOption[] = [
  { id: '3102', name: 'BM 3102 United States (West/Central)', address: '3102.repeater.net', port: 54006 },
  { id: '3103', name: 'BM 3103 United States', address: '3103.repeater.net', port: 54006 },
  { id: '3104', name: 'BM 3104 United States', address: '3104.repeater.net', port: 54006 },
  { id: '3101', name: 'BM 3101 United States', address: '3101.repeater.net', port: 54006 },
  { id: '3021', name: 'BM 3021 Canada', address: '3021.repeater.net', port: 54006 },
  { id: '2341', name: 'BM 2341 United Kingdom', address: '2341.repeater.net', port: 54006 },
  { id: '2621', name: 'BM 2621 Germany', address: '2621.repeater.net', port: 54006 },
  { id: '2622', name: 'BM 2622 Germany', address: '2622.repeater.net', port: 54006 },
  { id: '2081', name: 'BM 2081 France', address: '2081.repeater.net', port: 54006 },
  { id: '5051', name: 'BM 5051 Australia', address: '5051.repeater.net', port: 54006 },
];

export type AddBridgePayload = Partial<BridgeConfig> & {
  aslNodeSetup?: {
    nodeNumber?: string;
    useTemporaryNode?: boolean;
    connectToAslNode?: string;
    connectMode?: 'permanent' | 'transceive' | 'monitor';
    startupMacro?: string;
    linkToLink?: boolean;
  };
};

interface AnalogBridgeViewProps {
  station: StationIdentity;
  bridges: BridgeConfig[];
  allstar: AllStarConfig;
  selectedBridgeId: string;
  localAslEnabled?: boolean;
  analogReflectorInstalled?: boolean;
  onSelectBridge: (id: string) => void;
  onAddBridge: (bridge: AddBridgePayload) => Promise<void>;
  onUpdateBridge: (id: string, patch: Partial<BridgeConfig>) => Promise<void>;
  onDeleteBridge: (id: string) => Promise<void>;
  onStopDisabledInstances?: () => Promise<void>;
  onDeployConfigs: () => Promise<DeployConfigResult | null>;
  onCrossModeCreated?: (firstBridgeId: string, message: string) => void;
  onNavigateToAddAslNode?: () => void;
  onRegisterBeforeDeploy?: (fn: (() => Promise<void>) | null) => void;
}

const CROSS_MODE_OPTIONS: { mode: DigitalMode; label: string; subtitle: string }[] = [
  { mode: 'STFU', label: 'STFU', subtitle: 'BrandMeister ODMRTP' },
  { mode: 'DMR', label: 'DMR', subtitle: 'MMDVM DMR Master' },
  { mode: 'YSF', label: 'YSF', subtitle: 'System Fusion' },
  { mode: 'P25', label: 'P25', subtitle: 'APCO Project 25' },
  { mode: 'NXDN', label: 'NXDN', subtitle: 'NXDN Reflector' },
  { mode: 'DSTAR', label: 'D-STAR', subtitle: 'ircDDB / REF / XLX' },
];

interface CrossModeLegDraft {
  talkgroup: string;
  talkgroupLabel: string;
  masterAddress: string;
  masterPort: number;
  masterPassword: string;
  selectedHostId: string;
  hostFilter: string;
  p25VoiceEnabled?: boolean;
}

const USRP_AUDIO_MODES: AnalogAudioMode[] = [
  'AUDIO_USE_AGC',
  'AUDIO_USE_GAIN',
  'AUDIO_UNITY',
];

const TLV_AUDIO_MODES: AnalogAudioMode[] = [
  'AUDIO_UNITY',
  'AUDIO_USE_GAIN',
];

function getAllowedAmbeModes(mode: DigitalMode): string[] {
  switch (mode) {
    case 'DMR':
      return ['DMR', 'DMR_IPSC'];
    case 'STFU':
      return ['STFU'];
    case 'YSF':
      return ['YSFN', 'YSFW'];
    case 'P25':
      return ['P25'];
    case 'NXDN':
      return ['NXDN'];
    case 'DSTAR':
      return ['DSTAR'];
  }
}

const MODE_PORT_DEFAULTS: Record<DigitalMode, { tlvBase: number; masterPort: number; tg: string; label: string }> = {
  DMR: { tlvBase: 31100, masterPort: 62031, tg: '3100', label: 'USA Nationwide' },
  STFU: { tlvBase: 36100, masterPort: 54006, tg: '91', label: 'Worldwide' },
  YSF: { tlvBase: 35100, masterPort: 42000, tg: '21080', label: 'US-AmericaLink' },
  P25: { tlvBase: 34100, masterPort: 42020, tg: '10200', label: 'P25 Worldwide' },
  DSTAR: { tlvBase: 32100, masterPort: 20010, tg: 'REF001C', label: 'REF001 C' },
  NXDN: { tlvBase: 33100, masterPort: 42021, tg: '65000', label: 'NXDN Worldwide' },
};

function dbToScalarLabel(db: number): string {
  const scalar = Math.pow(10, db / 20);
  return Math.max(0.05, Math.min(4.0, scalar)).toFixed(2);
}

function findNextFreePortPair(usedPorts: Set<number>, startBase: number, step: number): [number, number] {
  let candidate = startBase;
  while (usedPorts.has(candidate) || usedPorts.has(candidate + 3)) {
    candidate += step;
  }
  return [candidate, candidate + 3];
}

export function AnalogBridgeView({
  station,
  bridges,
  allstar,
  selectedBridgeId,
  localAslEnabled = true,
  analogReflectorInstalled = false,
  onSelectBridge,
  onAddBridge,
  onUpdateBridge,
  onDeleteBridge,
  onStopDisabledInstances,
  onDeployConfigs,
  onCrossModeCreated,
  onRegisterBeforeDeploy,
}: AnalogBridgeViewProps) {
  const selectedBridge =
    bridges.find((b) => b.id === selectedBridgeId) ?? bridges[0];

  const [draft, setDraft] = useState<BridgeConfig | null>(selectedBridge ?? null);
  const [newInstanceMode, setNewInstanceMode] = useState<DigitalMode>('STFU');
  const [newInstanceTarget, setNewInstanceTarget] = useState<
    AslTargetMode | 'analog_reflector'
  >(localAslEnabled ? 'local' : 'remote');
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [createNodeNumber, setCreateNodeNumber] = useState('');
  const [createConnectTargetMode, setCreateConnectTargetMode] = useState('');
  const [createConnectCustomNode, setCreateConnectCustomNode] = useState('');
  const [createConnectLinkMode, setCreateConnectLinkMode] = useState<
    'permanent' | 'transceive' | 'monitor'
  >('permanent');
  const [createLinkToLink, setCreateLinkToLink] = useState(true);
  const [createName, setCreateName] = useState('');
  const [createNameTouched, setCreateNameTouched] = useState(false);
  const [createSlug, setCreateSlug] = useState('');
  const [createSlugTouched, setCreateSlugTouched] = useState(false);
  const [createTalkgroup, setCreateTalkgroup] = useState('');
  const [createTalkgroupLabel, setCreateTalkgroupLabel] = useState('');
  const [createMasterAddress, setCreateMasterAddress] = useState('');
  const [createMasterPort, setCreateMasterPort] = useState<number>(54006);
  const [createMasterPassword, setCreateMasterPassword] = useState('');
  const [createHostFilter, setCreateHostFilter] = useState('');
  const [createSelectedHostId, setCreateSelectedHostId] = useState('');
  const [createRemoteHost, setCreateRemoteHost] = useState('192.168.1.50');
  const [createP25VoiceEnabled, setCreateP25VoiceEnabled] = useState(true);
  const [createError, setCreateError] = useState<string | null>(null);
  const [creatingBridge, setCreatingBridge] = useState(false);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [renamingSaving, setRenamingSaving] = useState(false);
  const [saving, setSaving] = useState(false);
  const [deploying, setDeploying] = useState(false);
  const [deployReport, setDeployReport] = useState<DeployConfigResult | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [stoppingDisabled, setStoppingDisabled] = useState(false);
  const [reflectorsByMode, setReflectorsByMode] = useState<
    Partial<Record<DigitalMode, { source: string; entries: ReflectorOption[] }>>
  >({});
  const [loadingReflectors, setLoadingReflectors] = useState(false);
  const [reflectorFilter, setReflectorFilter] = useState('');
  const [bmServers, setBmServers] = useState<BrandMeisterServerOption[]>(FALLBACK_BM_SERVERS);
  const [loadingBmServers, setLoadingBmServers] = useState(false);
  const [bmServersLoaded, setBmServersLoaded] = useState(false);
  const [showBmPassword, setShowBmPassword] = useState(false);
  const [customBmMode, setCustomBmMode] = useState(false);

  // Multi-mode cross-bridging modal state
  const [showCrossModeModal, setShowCrossModeModal] = useState(false);
  const [crossSelectedModes, setCrossSelectedModes] = useState<DigitalMode[]>(['DMR', 'YSF']);
  const [crossGroupName, setCrossGroupName] = useState('');
  const [crossLinkType, setCrossLinkType] = useState<'asl-hub' | 'direct-usrp'>('asl-hub');
  const [crossBridgeToAsl, setCrossBridgeToAsl] = useState(false);
  const [crossAslNodeSelection, setCrossAslNodeSelection] = useState('');
  const [crossCustomAslNode, setCrossCustomAslNode] = useState('');
  const [crossOutboundPublicNode, setCrossOutboundPublicNode] = useState('');
  const [crossLinkToLink, setCrossLinkToLink] = useState(true);
  const [crossLegDrafts, setCrossLegDrafts] = useState<Record<DigitalMode, CrossModeLegDraft>>(() => {
    const bmPass = station.brandmeisterPassword?.trim() || 'passw0rd';
    return {
      STFU: {
        talkgroup: MODE_PORT_DEFAULTS.STFU.tg,
        talkgroupLabel: MODE_PORT_DEFAULTS.STFU.label,
        masterAddress: '3102.repeater.net',
        masterPort: 54006,
        masterPassword: bmPass,
        selectedHostId: '3102',
        hostFilter: '',
      },
      DMR: {
        talkgroup: MODE_PORT_DEFAULTS.DMR.tg,
        talkgroupLabel: MODE_PORT_DEFAULTS.DMR.label,
        masterAddress: '3102.master.brandmeister.network',
        masterPort: 62031,
        masterPassword: bmPass,
        selectedHostId: '3102',
        hostFilter: '',
      },
      YSF: {
        talkgroup: MODE_PORT_DEFAULTS.YSF.tg,
        talkgroupLabel: MODE_PORT_DEFAULTS.YSF.label,
        masterAddress: '127.0.0.1',
        masterPort: MODE_PORT_DEFAULTS.YSF.masterPort,
        masterPassword: '',
        selectedHostId: '',
        hostFilter: '',
      },
      P25: {
        talkgroup: MODE_PORT_DEFAULTS.P25.tg,
        talkgroupLabel: MODE_PORT_DEFAULTS.P25.label,
        masterAddress: '127.0.0.1',
        masterPort: MODE_PORT_DEFAULTS.P25.masterPort,
        masterPassword: '',
        selectedHostId: '',
        hostFilter: '',
        p25VoiceEnabled: true,
      },
      NXDN: {
        talkgroup: MODE_PORT_DEFAULTS.NXDN.tg,
        talkgroupLabel: MODE_PORT_DEFAULTS.NXDN.label,
        masterAddress: '127.0.0.1',
        masterPort: MODE_PORT_DEFAULTS.NXDN.masterPort,
        masterPassword: '',
        selectedHostId: '',
        hostFilter: '',
      },
      DSTAR: {
        talkgroup: MODE_PORT_DEFAULTS.DSTAR.tg,
        talkgroupLabel: MODE_PORT_DEFAULTS.DSTAR.label,
        masterAddress: '127.0.0.1',
        masterPort: MODE_PORT_DEFAULTS.DSTAR.masterPort,
        masterPassword: '',
        selectedHostId: 'REF001C',
        hostFilter: '',
      },
    };
  });
  const [creatingCrossMode, setCreatingCrossMode] = useState(false);
  const [crossModeError, setCrossModeError] = useState<string | null>(null);
  const [savingAudioGain, setSavingAudioGain] = useState(false);
  const [audioGainSavedNote, setAudioGainSavedNote] = useState<string | null>(null);

  const lastSyncedBridgeJsonRef = useRef<string>('');
  const latestDraftRef = useRef<BridgeConfig | null>(null);
  const latestSelectedRef = useRef<BridgeConfig | undefined>(selectedBridge);
  const onUpdateBridgeRef = useRef(onUpdateBridge);

  useEffect(() => {
    onUpdateBridgeRef.current = onUpdateBridge;
  }, [onUpdateBridge]);

  useEffect(() => {
    latestSelectedRef.current = selectedBridge;
    if (!selectedBridge) return;
    const serialized = JSON.stringify(selectedBridge);
    const idChanged = !draft || draft.id !== selectedBridge.id;
    if (idChanged || serialized !== lastSyncedBridgeJsonRef.current) {
      lastSyncedBridgeJsonRef.current = serialized;
      setDraft(selectedBridge);
      if (idChanged) {
        setConfirmDeleteId(null);
        setCustomBmMode(false);
        setAudioGainSavedNote(null);
      }
    }
  }, [selectedBridge]);

  const effectiveDraft =
    draft && draft.id === selectedBridge?.id ? draft : selectedBridge ?? null;

  useEffect(() => {
    latestDraftRef.current = effectiveDraft;
  }, [effectiveDraft]);

  useEffect(() => {
    if (!onRegisterBeforeDeploy) return;
    const flushPendingDraft = async () => {
      const currentDraft = latestDraftRef.current;
      const currentSaved = latestSelectedRef.current;
      if (!currentDraft || !currentSaved || currentDraft.id !== currentSaved.id) return;
      if (JSON.stringify(currentDraft) !== JSON.stringify(currentSaved)) {
        await onUpdateBridgeRef.current(currentDraft.id, currentDraft);
      }
    };
    onRegisterBeforeDeploy(flushPendingDraft);
    return () => {
      onRegisterBeforeDeploy(null);
    };
  }, [onRegisterBeforeDeploy]);

  const handleApplyAudioGain = async (overridePatch?: Partial<BridgeConfig>) => {
    if (!effectiveDraft) return;
    const nextDraft: BridgeConfig = { ...effectiveDraft, ...overridePatch };
    setDraft(nextDraft);
    setSavingAudioGain(true);
    try {
      const nextUsrpMode =
        overridePatch?.usrpAudioMode ?? nextDraft.usrpAudioMode ?? 'AUDIO_USE_GAIN';
      const nextTlvMode =
        overridePatch?.tlvAudioMode ?? nextDraft.tlvAudioMode ?? 'AUDIO_USE_GAIN';
      await onUpdateBridge(nextDraft.id, {
        txAudioGain: nextDraft.txAudioGain,
        rxAudioGain: nextDraft.rxAudioGain,
        usrpAudioMode: nextUsrpMode,
        tlvAudioMode: nextTlvMode,
        agcEnabled: nextUsrpMode === 'AUDIO_USE_AGC',
        usrpAgc: nextDraft.usrpAgc,
      });
      const fileName = getAnalogBridgeFileName(nextDraft);
      setAudioGainSavedNote(
        `Saved to ${fileName}: usrpGain = ${dbToScalarLabel(nextDraft.txAudioGain)}, tlvGain = ${dbToScalarLabel(nextDraft.rxAudioGain)}`
      );
    } finally {
      setSavingAudioGain(false);
    }
  };

  const activeMode = effectiveDraft?.mode;

  const loadBmServers = async (refresh = false) => {
    setLoadingBmServers(true);
    try {
      const res = await authFetch(`/api/hosts/DMR${refresh ? '?refresh=1' : ''}`);
      if (!res.ok) return;
      const data = (await res.json()) as {
        entries?: { id: string; name: string; address?: string; port?: number }[];
      };
      const entries = (data.entries ?? [])
        .filter((e) => Boolean(e.address))
        .map((e) => ({
          id: e.id,
          name: e.name,
          address: e.address!.trim(),
          port: e.port || 62031,
        }));
      if (entries.length > 0) {
        setBmServers(entries);
      }
      setBmServersLoaded(true);
    } catch {
      // Keep fallback list
    } finally {
      setLoadingBmServers(false);
    }
  };

  const loadModeReflectors = async (mode: DigitalMode, refresh = false) => {
    if (mode === 'STFU' || mode === 'DSTAR') return;
    setLoadingReflectors(true);
    try {
      const res = await authFetch(`/api/hosts/${mode}${refresh ? '?refresh=1' : ''}`);
      if (!res.ok) return;
      const data = (await res.json()) as {
        source: string;
        entries: {
          id: string;
          name: string;
          description: string;
          address?: string;
          port?: number;
          password?: string;
          isPrivate?: boolean;
        }[];
      };
      const mapped: ReflectorOption[] = data.entries.map((e) => ({
        id: e.id,
        name: e.name,
        description: e.description,
        startupValue: mode === 'YSF' ? e.name || e.id : e.id,
        address: e.address,
        port: e.port,
        password: e.password,
        isPrivate: Boolean(e.isPrivate),
      }));
      setReflectorsByMode((prev) => ({
        ...prev,
        [mode]: { source: data.source, entries: mapped },
      }));
    } catch {
      // Keep any cached entries
    } finally {
      setLoadingReflectors(false);
    }
  };

  useEffect(() => {
    if (!activeMode) return;
    if (activeMode === 'DMR') {
      if (!bmServersLoaded) {
        void loadBmServers(false);
      }
      return;
    }
    if (activeMode === 'STFU' || activeMode === 'DSTAR') return;
    if (!reflectorsByMode[activeMode]) {
      void loadModeReflectors(activeMode, false);
    }
  }, [activeMode, reflectorsByMode, bmServersLoaded]);

  const modeReflectorList = useMemo<ReflectorOption[]>(() => {
    if (!activeMode) return [];
    if (activeMode === 'DMR' || activeMode === 'STFU' || activeMode === 'DSTAR') {
      return STATIC_MODE_REFLECTORS[activeMode] ?? [];
    }
    return reflectorsByMode[activeMode]?.entries ?? [];
  }, [activeMode, reflectorsByMode]);

  const filteredReflectors = useMemo<ReflectorOption[]>(() => {
    const q = reflectorFilter.trim().toLowerCase();
    if (!q) return modeReflectorList.slice(0, 400);
    return modeReflectorList
      .filter(
        (r) =>
          r.id.toLowerCase().includes(q) ||
          r.name.toLowerCase().includes(q) ||
          r.description.toLowerCase().includes(q) ||
          (r.address ?? '').toLowerCase().includes(q) ||
          (r.isPrivate && (q === '*' || q.includes('private')))
      )
      .slice(0, 400);
  }, [modeReflectorList, reflectorFilter]);

  const applySelectedReflector = (picked: ReflectorOption) => {
    if (!effectiveDraft) return;
    setDraft({
      ...effectiveDraft,
      talkgroup: picked.id,
      talkgroupLabel: picked.name,
    });
  };

  const handleConfirmDelete = async (bridgeId: string) => {
    setDeletingId(bridgeId);
    try {
      await onDeleteBridge(bridgeId);
      setConfirmDeleteId(null);
    } finally {
      setDeletingId(null);
    }
  };

  const localAslNodes = useMemo(() => getAllStarNodes(allstar), [allstar]);

  const bridgeUsedNodeNumbers = useMemo(
    () =>
      new Set(
        bridges
          .map((b) => (b.aslNodeNumber ?? '').replace(/\D/g, '').trim())
          .filter((num) => num !== '' && Number(num) > 0)
      ),
    [bridges]
  );

  // Existing unassigned temporary/private ASL nodes (1001-1999, e.g. default node 1999), excluding QX-18B's dedicated node
  const unassignedTemporaryAslNodes = useMemo(
    () =>
      localAslNodes.filter((n) => {
        if (isQx18bManagedNode(n)) return false;
        const clean = n.nodeNumber.replace(/\D/g, '').trim();
        const val = Number(clean);
        return (
          clean !== '' &&
          Number.isInteger(val) &&
          val >= 1001 &&
          val <= 1999 &&
          !bridgeUsedNodeNumbers.has(clean)
        );
      }),
    [localAslNodes, bridgeUsedNodeNumbers]
  );

  const remoteAslNodeNumbers = useMemo(
    () =>
      new Set(
        (allstar.remoteNodes ?? [])
          .map((r) => r.nodeNumber.replace(/\D/g, '').trim())
          .filter(Boolean)
      ),
    [allstar.remoteNodes]
  );

  const matchedLocalAslNode = useMemo<AllStarNodeConfig | undefined>(() => {
    if (!effectiveDraft) return undefined;
    const draftNode = (effectiveDraft.aslNodeNumber ?? '').trim();
    if (!draftNode) return undefined;
    return localAslNodes.find((n) => n.nodeNumber.trim() === draftNode);
  }, [effectiveDraft, localAslNodes]);

  const simulatedBridges = useMemo(() => {
    if (!effectiveDraft) return bridges;
    return bridges.map((b) => (b.id === effectiveDraft.id ? effectiveDraft : b));
  }, [bridges, effectiveDraft]);

  const conflicts = useMemo(() => detectPortConflicts(simulatedBridges), [simulatedBridges]);

  const isLocalTarget = useMemo(() => {
    if (!effectiveDraft) return true;
    return isLocalAslBridge(effectiveDraft);
  }, [effectiveDraft]);

  const instanceFileName = effectiveDraft ? getAnalogBridgeFileName(effectiveDraft) : 'Analog_Bridge.ini';
  const instanceUnitName = effectiveDraft ? getAnalogBridgeUnitName(effectiveDraft) : 'analog_bridge.service';

  const buildUsedPortSet = (excludeBridgeId?: string, excludeAslNodeNum?: string): Set<number> => {
    const used = new Set<number>();
    for (const b of bridges) {
      if (excludeBridgeId && b.id === excludeBridgeId) continue;
      if (b.tlvRxPort > 0) used.add(b.tlvRxPort);
      if (b.tlvTxPort > 0) used.add(b.tlvTxPort);
      if (b.usrpRxPort > 0) used.add(b.usrpRxPort);
      if (b.usrpTxPort > 0) used.add(b.usrpTxPort);
    }
    for (const gwPort of collectBridgeGatewayPorts(bridges)) {
      used.add(gwPort);
    }
    for (const node of localAslNodes) {
      if (excludeAslNodeNum && node.nodeNumber.trim() === excludeAslNodeNum.trim()) continue;
      if (node.rxChannel !== 'usrp') continue;
      if (node.usrpTxPort && node.usrpTxPort > 0) used.add(node.usrpTxPort);
      if (node.usrpRxPort && node.usrpRxPort > 0) used.add(node.usrpRxPort);
    }
    return used;
  };

  const generateFreeTlvPorts = (mode: DigitalMode, excludeBridgeId?: string) => {
    const used = buildUsedPortSet(excludeBridgeId);
    const defaults = MODE_PORT_DEFAULTS[mode];
    const [tlvRxPort, tlvTxPort] = findNextFreePortPair(used, defaults.tlvBase, 10);
    return { tlvRxPort, tlvTxPort };
  };

  const generateFreeUsrpPorts = (excludeBridgeId?: string, excludeAslNodeNum?: string) => {
    const used = buildUsedPortSet(excludeBridgeId, excludeAslNodeNum);
    const isBlocked = (p: number) => used.has(p) || isReservedDigitalGatewayPort(p);
    let usrpTxPort = 32001;
    let usrpRxPort = 34001;
    let attempts = 0;
    while ((isBlocked(usrpTxPort) || isBlocked(usrpRxPort) || usrpTxPort === usrpRxPort) && attempts < 500) {
      usrpTxPort += 10;
      usrpRxPort += 10;
      attempts++;
    }
    if (isBlocked(usrpTxPort) || isBlocked(usrpRxPort) || usrpTxPort === usrpRxPort) {
      usrpTxPort = 32101;
      usrpRxPort = 34101;
      while (isBlocked(usrpTxPort) || isBlocked(usrpRxPort) || usrpTxPort === usrpRxPort) {
        usrpTxPort += 1;
        usrpRxPort += 1;
      }
    }
    return { usrpTxPort, usrpRxPort };
  };

  const handleAutoGenerateUsrpPorts = () => {
    if (!effectiveDraft) return;
    const { usrpTxPort, usrpRxPort } = generateFreeUsrpPorts(
      effectiveDraft.id,
      effectiveDraft.aslNodeNumber
    );
    setDraft({
      ...effectiveDraft,
      usrpTxPort,
      usrpRxPort,
    });
  };

  const handleAutoGenerateTlvPorts = () => {
    if (!effectiveDraft) return;
    const { tlvRxPort, tlvTxPort } = generateFreeTlvPorts(effectiveDraft.mode, effectiveDraft.id);
    setDraft({
      ...effectiveDraft,
      tlvRxPort,
      tlvTxPort,
    });
  };

  const handleSelectLocalAslNodeByNumber = (nodeNum: string) => {
    if (!effectiveDraft) return;
    const cleanNum = nodeNum.trim();
    const node = localAslNodes.find((n) => n.nodeNumber.trim() === cleanNum);
    if (!node) {
      setDraft({
        ...effectiveDraft,
        aslTargetMode: 'local',
        usrpHost: '127.0.0.1',
        aslNodeNumber: cleanNum,
      });
      return;
    }

    // Cross USRP ports between Local ASL3 (rxchannel = USRP/127.0.0.1:aslTx:aslRx) and Analog_Bridge:
    //   Analog_Bridge txPort (To Local ASL3)   = ASL3 node.usrpRxPort
    //   Analog_Bridge rxPort (From Local ASL3) = ASL3 node.usrpTxPort
    let nextUsrpTxPort = effectiveDraft.usrpTxPort;
    let nextUsrpRxPort = effectiveDraft.usrpRxPort;
    if (
      node.rxChannel === 'usrp' &&
      typeof node.usrpRxPort === 'number' &&
      node.usrpRxPort > 0 &&
      typeof node.usrpTxPort === 'number' &&
      node.usrpTxPort > 0
    ) {
      nextUsrpTxPort = node.usrpRxPort;
      nextUsrpRxPort = node.usrpTxPort;
    } else {
      const free = generateFreeUsrpPorts(effectiveDraft.id, cleanNum);
      nextUsrpTxPort = free.usrpTxPort;
      nextUsrpRxPort = free.usrpRxPort;
    }

    // Keep slug synced if it currently follows <mode>_<oldNode>
    const prevNode = (effectiveDraft.aslNodeNumber ?? '').trim();
    const currSlug = effectiveDraft.instanceSlug?.trim() || '';
    const modePrefix = `${effectiveDraft.mode.toLowerCase()}_`;
    const nextSlug =
      currSlug && prevNode && currSlug === `${modePrefix}${prevNode}`
        ? `${modePrefix}${cleanNum}`
        : effectiveDraft.instanceSlug;

    setDraft({
      ...effectiveDraft,
      aslTargetMode: 'local',
      usrpHost: '127.0.0.1',
      aslNodeNumber: cleanNum,
      instanceSlug: nextSlug,
      usrpTxPort: nextUsrpTxPort,
      usrpRxPort: nextUsrpRxPort,
    });
  };

  const handleSetTargetMode = (mode: AslTargetMode) => {
    if (!effectiveDraft) return;
    if (mode === 'local') {
      setDraft({
        ...effectiveDraft,
        aslTargetMode: 'local',
        usrpHost: '127.0.0.1',
      });
    } else {
      const currentHost = effectiveDraft.usrpHost.trim().toLowerCase();
      const nextHost =
        !currentHost || currentHost === '127.0.0.1' || currentHost === 'localhost'
          ? '192.168.1.50'
          : effectiveDraft.usrpHost;
      setDraft({
        ...effectiveDraft,
        aslTargetMode: 'remote',
        usrpHost: nextHost,
      });
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!effectiveDraft) return;
    setSaving(true);
    try {
      await onUpdateBridge(effectiveDraft.id, effectiveDraft);
    } finally {
      setSaving(false);
    }
  };

  const handleSaveAndDeploy = async () => {
    setDeploying(true);
    try {
      if (effectiveDraft) {
        await onUpdateBridge(effectiveDraft.id, effectiveDraft);
      }
      const res = await onDeployConfigs();
      if (res) setDeployReport(res);
    } finally {
      setDeploying(false);
    }
  };

  const handleStartRename = (bridge: BridgeConfig) => {
    setRenamingId(bridge.id);
    setRenameValue(getBridgeDisplayName(bridge));
  };

  const handleCancelRename = () => {
    setRenamingId(null);
    setRenameValue('');
  };

  const handleCommitRename = async (bridge: BridgeConfig) => {
    const trimmed = renameValue.replace(/[\r\n\x00-\x1f\x7f]/g, '').trim().slice(0, 64);
    if (!trimmed) {
      handleCancelRename();
      return;
    }
    if (trimmed === bridge.name) {
      handleCancelRename();
      return;
    }
    setRenamingSaving(true);
    try {
      await onUpdateBridge(bridge.id, { name: trimmed });
      setRenamingId(null);
      setRenameValue('');
    } finally {
      setRenamingSaving(false);
    }
  };

  const getDefaultMasterForMode = (mode: DigitalMode) => {
    const defaults = MODE_PORT_DEFAULTS[mode];
    if (mode === 'STFU') {
      return {
        address: '3102.repeater.net',
        port: defaults.masterPort,
        password: station.brandmeisterPassword?.trim() || 'passw0rd',
      };
    }
    if (mode === 'DMR') {
      return {
        address: '3102.master.brandmeister.network',
        port: defaults.masterPort,
        password: station.brandmeisterPassword?.trim() || 'passw0rd',
      };
    }
    return {
      address: '127.0.0.1',
      port: defaults.masterPort,
      password: 'passw0rd',
    };
  };

  const openCreateModal = () => {
    // Prefer an existing unassigned temporary ASL node (e.g. 1999) if available, otherwise suggest next free 1001-1999
    const existingTempNode =
      unassignedTemporaryAslNodes.find((n) => n.nodeNumber.trim() === '1999')?.nodeNumber.trim() ??
      unassignedTemporaryAslNodes[0]?.nodeNumber.trim() ??
      '';
    const suggestedNode =
      existingTempNode || suggestNextPrivateAslNode(allstar, bridges, 1001, 1999);
    const defaults = MODE_PORT_DEFAULTS[newInstanceMode];
    const masterDefaults = getDefaultMasterForMode(newInstanceMode);
    const defaultName = `${newInstanceMode} Bridge ${suggestedNode}`;
    const defaultSlug = `${newInstanceMode.toLowerCase()}_${suggestedNode}`;
    setCreateNodeNumber(suggestedNode);
    setCreateConnectTargetMode('');
    setCreateConnectCustomNode('');
    setCreateConnectLinkMode('permanent');
    setCreateLinkToLink(true);
    setCreateP25VoiceEnabled(true);
    setCreateName(defaultName);
    setCreateNameTouched(false);
    setCreateSlug(defaultSlug);
    setCreateSlugTouched(false);
    setCreateTalkgroup(defaults.tg);
    setCreateTalkgroupLabel(defaults.label);
    setCreateMasterAddress(masterDefaults.address);
    setCreateMasterPort(masterDefaults.port);
    setCreateMasterPassword(masterDefaults.password);
    setCreateHostFilter('');
    setCreateSelectedHostId('');
    setCreateError(null);
    setShowCreateModal(true);
    // Preload DMR_Hosts, YSFHosts, P25Hosts, and NXDNHosts if not yet cached
    for (const hostMode of ['DMR', 'YSF', 'P25', 'NXDN'] as const) {
      if (!reflectorsByMode[hostMode]) {
        void loadModeReflectors(hostMode, false);
      }
    }
  };

  const createModeHostFileLabel = useMemo(() => {
    switch (newInstanceMode) {
      case 'DMR':
        return 'DMR_Hosts.txt';
      case 'YSF':
        return 'YSFHosts.txt';
      case 'P25':
        return 'P25Hosts.txt';
      case 'NXDN':
        return 'NXDNHosts.txt';
      case 'STFU':
        return 'STFU BrandMeister Servers';
      case 'DSTAR':
        return 'D-STAR Reflectors';
    }
  }, [newInstanceMode]);

  const createModeAllHosts = useMemo<ReflectorOption[]>(() => {
    if (newInstanceMode === 'STFU') {
      return STFU_BM_SERVERS.map((s) => ({
        id: s.id,
        name: s.name,
        description: `${s.address}:${s.port}`,
        startupValue: s.address,
        address: s.address,
        port: s.port,
      }));
    }
    if (newInstanceMode === 'DSTAR') {
      return STATIC_MODE_REFLECTORS.DSTAR ?? [];
    }
    return reflectorsByMode[newInstanceMode]?.entries ?? [];
  }, [newInstanceMode, reflectorsByMode]);

  const createHostEntries = useMemo<ReflectorOption[]>(() => {
    const q = createHostFilter.trim().toLowerCase();
    if (!q) return createModeAllHosts.slice(0, 500);
    return createModeAllHosts
      .filter(
        (r) =>
          r.id.toLowerCase().includes(q) ||
          r.name.toLowerCase().includes(q) ||
          r.description.toLowerCase().includes(q) ||
          (r.address ?? '').toLowerCase().includes(q)
      )
      .slice(0, 500);
  }, [createModeAllHosts, createHostFilter]);

  const getCreateHostOptionKey = (host: ReflectorOption) =>
    `${host.id}|${host.name}|${host.address ?? ''}|${host.port ?? ''}`;

  const handleSelectCreateHost = (hostKey: string) => {
    setCreateSelectedHostId(hostKey);
    if (!hostKey) return;
    const picked = createModeAllHosts.find((r) => getCreateHostOptionKey(r) === hostKey);
    if (!picked) return;

    if (newInstanceMode === 'DMR' || newInstanceMode === 'STFU') {
      if (picked.address) {
        setCreateMasterAddress(picked.address);
      }
      if (picked.port) {
        setCreateMasterPort(picked.port);
      }
      if (newInstanceMode === 'DMR') {
        const isBm = picked.name.toUpperCase().startsWith('BM_');
        setCreateMasterPassword(
          isBm
            ? station.brandmeisterPassword?.trim() || picked.password || 'passw0rd'
            : picked.password || 'passw0rd'
        );
      }
      if (!createNameTouched) {
        setCreateName(`${newInstanceMode} ${picked.name || picked.id}`);
      }
      return;
    }

    // YSF / P25 / NXDN / DSTAR: host maps directly to talkgroup/reflector target
    setCreateTalkgroup(picked.id);
    setCreateTalkgroupLabel(picked.name || picked.description || picked.id);
    if (!createNameTouched) {
      setCreateName(`${newInstanceMode} ${picked.name || picked.id}`);
    }
  };

  const derivedCreateSlug = useMemo(() => {
    const raw = createSlugTouched
      ? createSlug
      : `${newInstanceMode.toLowerCase()}_${createNodeNumber || '1001'}`;
    return raw
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 32) || `${newInstanceMode.toLowerCase()}_1001`;
  }, [createSlug, createSlugTouched, newInstanceMode, createNodeNumber]);

  const handleSubmitCreateInstance = async (e: React.FormEvent) => {
    e.preventDefault();
    const isLocal = newInstanceTarget === 'local';
    const isAnalogReflector = newInstanceTarget === 'analog_reflector';
    const cleanNode = isAnalogReflector
      ? ''
      : createNodeNumber.replace(/\D/g, '').slice(0, 7);
    const nodeNumInt = Number(cleanNode);

    if (isLocal) {
      if (!cleanNode || !Number.isInteger(nodeNumInt) || nodeNumInt < 1001 || nodeNumInt > 1999) {
        setCreateError(
          'Temporary / private USRP ASL node number must be between 1001 and 1999 (including temporary node 1999).'
        );
        return;
      }
      if (bridgeUsedNodeNumbers.has(cleanNode) || remoteAslNodeNumbers.has(cleanNode)) {
        const nextAvail = suggestNextPrivateAslNode(allstar, bridges, 1001, 1999);
        setCreateError(
          `ASL node ${cleanNode} is already assigned to another bridge or remote node. Suggested available node: ${nextAvail}.`
        );
        return;
      }
    } else if (!isAnalogReflector && !cleanNode) {
      setCreateError('Enter a target Remote ASL node number.');
      return;
    }

    const resolvedConnectTarget = isLocal
      ? (createConnectTargetMode === '__custom__'
          ? createConnectCustomNode
          : createConnectTargetMode
        )
          .replace(/\D/g, '')
          .slice(0, 7)
      : '';

    if (isLocal && createConnectTargetMode === '__custom__' && !resolvedConnectTarget) {
      setCreateError('Enter a target ASL node number to connect to, or select "None (Standalone)".');
      return;
    }
    if (isLocal && resolvedConnectTarget && resolvedConnectTarget === cleanNode) {
      setCreateError('Target ASL node to connect to cannot be the same as this bridge\'s own USRP node.');
      return;
    }

    const connectPrefix =
      createConnectLinkMode === 'monitor'
        ? '*2'
        : createConnectLinkMode === 'transceive'
        ? '*3'
        : '*813';

    const customName =
      createName.trim() ||
      (isAnalogReflector
        ? `${newInstanceMode} → Analog_Reflector`
        : `${newInstanceMode} Bridge ${cleanNode}`);
    const existingSlugs = new Set(bridges.map((b) => getBridgeInstanceSlug(b)));
    const baseSlug =
      isAnalogReflector && !createSlugTouched
        ? `${newInstanceMode.toLowerCase()}_ar`
        : derivedCreateSlug;
    let slug = baseSlug;
    let suffix = 2;
    while (existingSlugs.has(slug)) {
      slug = `${baseSlug.slice(0, 28)}_${suffix}`;
      suffix += 1;
    }

    const defaults = MODE_PORT_DEFAULTS[newInstanceMode];
    const { tlvRxPort, tlvTxPort } = generateFreeTlvPorts(newInstanceMode);
    const freeUsrp = generateFreeUsrpPorts(undefined, cleanNode || undefined);

    setCreateError(null);
    setCreatingBridge(true);
    try {
      await onAddBridge({
        name: customName,
        instanceSlug: slug,
        mode: newInstanceMode,
        endpointType: isAnalogReflector ? 'Analog_Reflector' : 'AllStar USRP',
        aslTargetMode: isAnalogReflector ? 'local' : newInstanceTarget,
        masterAddress:
          createMasterAddress.trim() ||
          (newInstanceMode === 'STFU'
            ? '3102.repeater.net'
            : newInstanceMode === 'DMR'
            ? '3102.master.brandmeister.network'
            : '127.0.0.1'),
        masterPort:
          Number.isInteger(createMasterPort) && createMasterPort > 0
            ? createMasterPort
            : defaults.masterPort,
        masterPassword:
          createMasterPassword.trim() ||
          (newInstanceMode === 'DMR' || newInstanceMode === 'STFU'
            ? station.brandmeisterPassword?.trim() || 'passw0rd'
            : 'passw0rd'),
        talkgroup: createTalkgroup.trim() || defaults.tg,
        talkgroupLabel: createTalkgroupLabel.trim() || createTalkgroup.trim() || defaults.label,
        tlvRxPort,
        tlvTxPort,
        usrpHost: isLocal || isAnalogReflector ? '127.0.0.1' : createRemoteHost.trim() || '192.168.1.50',
        usrpTxPort: freeUsrp.usrpTxPort,
        usrpRxPort: freeUsrp.usrpRxPort,
        aslNodeNumber: cleanNode,
        linkToLink: !isAnalogReflector && createLinkToLink,
        ...(newInstanceMode === 'P25' ? { p25VoiceEnabled: createP25VoiceEnabled } : {}),
        dvswitchPublicIp:
          isLocal || isAnalogReflector
            ? ''
            : bridges.find((b) => b.dvswitchPublicIp)?.dvswitchPublicIp || '192.168.1.25',
        usrpAudioMode: 'AUDIO_USE_GAIN',
        tlvAudioMode: 'AUDIO_USE_GAIN',
        usrpAgc: '-20,10,100',
        logLevel: newInstanceMode === 'STFU' ? 3 : 2,
        exportMetadata: true,
        vocoderEngine: 'md380-emu',
        vocoderPort: newInstanceMode === 'P25' ? 2460 : findNextFreeVocoderPort(bridges),
        vocoderBaud: 460800,
        ambeMode: newInstanceMode === 'YSF' ? 'YSFN' : newInstanceMode,
        ...(isLocal
          ? {
              aslNodeSetup: {
                nodeNumber: cleanNode,
                useTemporaryNode: true,
                linkToLink: createLinkToLink,
                ...(resolvedConnectTarget
                  ? {
                      connectToAslNode: resolvedConnectTarget,
                      connectMode: createConnectLinkMode,
                      startupMacro: `${connectPrefix}${resolvedConnectTarget}`,
                    }
                  : {}),
              },
            }
          : {}),
      });
      setShowCreateModal(false);
    } catch (err) {
      setCreateError((err as Error).message || 'Failed to create Analog_Bridge instance.');
    } finally {
      setCreatingBridge(false);
    }
  };

  const handleSwapPorts = () => {
    if (!effectiveDraft) return;
    setDraft({
      ...effectiveDraft,
      usrpTxPort: effectiveDraft.usrpRxPort,
      usrpRxPort: effectiveDraft.usrpTxPort,
    });
  };

  const renderCreateModal = () => {
    if (!showCreateModal) return null;
    const isLocal = newInstanceTarget === 'local';
    const isAnalogReflector = newInstanceTarget === 'analog_reflector';
    const suggestedAvail = suggestNextPrivateAslNode(allstar, bridges, 1001, 1999);
    const existingTempNode =
      unassignedTemporaryAslNodes.find((n) => n.nodeNumber.trim() === '1999') ??
      unassignedTemporaryAslNodes[0];
    const cleanCreateNode = createNodeNumber.replace(/\D/g, '').trim();
    const isReusingExistingTempNode = Boolean(
      isLocal &&
        cleanCreateNode &&
        unassignedTemporaryAslNodes.some((n) => n.nodeNumber.trim() === cleanCreateNode)
    );
    const qx18bTargets = localAslNodes.filter((n) => {
      const clean = n.nodeNumber.replace(/\D/g, '').trim();
      return isQx18bManagedNode(n) && clean !== '' && clean !== cleanCreateNode;
    });
    const localPublicTargets = localAslNodes.filter((n) => {
      if (isQx18bManagedNode(n)) return false;
      const clean = n.nodeNumber.replace(/\D/g, '').trim();
      return clean !== '' && Number(clean) >= 2000 && clean !== cleanCreateNode;
    });
    const localPrivateTargets = localAslNodes.filter((n) => {
      if (isQx18bManagedNode(n)) return false;
      const clean = n.nodeNumber.replace(/\D/g, '').trim();
      const val = Number(clean);
      return clean !== '' && val > 0 && val < 2000 && clean !== cleanCreateNode;
    });
    const remoteTargets = (allstar.remoteNodes ?? []).filter(
      (r) => r.enabled && r.nodeNumber.replace(/\D/g, '').trim() !== '' && r.nodeNumber.replace(/\D/g, '').trim() !== cleanCreateNode
    );
    const previewConnectTarget = (
      createConnectTargetMode === '__custom__' ? createConnectCustomNode : createConnectTargetMode
    )
      .replace(/\D/g, '')
      .slice(0, 7);
    const previewConnectPrefix =
      createConnectLinkMode === 'monitor'
        ? '*2'
        : createConnectLinkMode === 'transceive'
        ? '*3'
        : '*813';

    return (
      <div
        className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
        onClick={() => !creatingBridge && setShowCreateModal(false)}
      >
        <div
          className="w-full max-w-2xl rounded-xl border border-[#222B38] bg-[#11161D] shadow-2xl overflow-hidden"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="flex items-center justify-between border-b border-[#222B38] bg-[#151C25] px-5 py-4">
            <div>
              <h3 className="text-sm font-semibold text-[#EEF2F6]">
                Add New Analog_Bridge Instance
              </h3>
              <p className="text-xs text-[#94A3B8] mt-0.5">
                Step 1: Temporary / Private USRP ASL Node (1001–1999) &amp; Optional Target ASL Link · Step 2: Name &amp; Digital Mode
              </p>
            </div>
            <button
              type="button"
              disabled={creatingBridge}
              onClick={() => setShowCreateModal(false)}
              className="rounded-md border border-[#222B38] bg-[#0B0F14] p-1.5 text-[#94A3B8] hover:text-[#EEF2F6] cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <form onSubmit={(e) => void handleSubmitCreateInstance(e)} className="p-5 space-y-5 max-h-[82vh] overflow-y-auto">
            {createError && (
              <div className="flex items-start gap-2.5 rounded-md border border-[#DC2626]/50 bg-[#261114] px-3.5 py-2.5 text-xs text-[#FCA5A5]">
                <AlertTriangle className="h-4 w-4 shrink-0 text-[#EF4444] mt-0.5" />
                <span>{createError}</span>
              </div>
            )}

            {/* Step 1: USRP ASL Node Setup & Optional Target ASL Connection */}
            <div className="rounded-lg border border-[#1E2734] bg-[#0B0F14] p-4 space-y-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1E2734] pb-2.5">
                <div className="flex items-center gap-2">
                  <Server className="h-4 w-4 text-[#38BDF8]" />
                  <span className="text-xs font-semibold text-[#EEF2F6]">
                    1. USRP AllStarLink Node Setup
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setNewInstanceTarget('local')}
                    className={`px-2.5 py-1 rounded text-[11px] font-medium border cursor-pointer ${
                      isLocal
                        ? 'border-[#38BDF8] bg-[#17202D] text-[#38BDF8]'
                        : 'border-[#222B38] bg-[#11161D] text-[#94A3B8]'
                    }`}
                  >
                    Local ASL3 (1001–1999)
                  </button>
                  <button
                    type="button"
                    disabled={!analogReflectorInstalled}
                    title={
                      !analogReflectorInstalled
                        ? 'Analog_Reflector is not installed. Install it from Systems Installer first.'
                        : undefined
                    }
                    onClick={() => {
                      if (!analogReflectorInstalled) return;
                      setNewInstanceTarget('analog_reflector');
                      if (!createSlugTouched) {
                        setCreateSlug(`${newInstanceMode.toLowerCase()}_ar`);
                      }
                      if (!createNameTouched) {
                        setCreateName(`${newInstanceMode} → Analog_Reflector`);
                      }
                    }}
                    className={`px-2.5 py-1 rounded text-[11px] font-medium border ${
                      !analogReflectorInstalled
                        ? 'border-[#1E2734] bg-[#0D1117] text-[#475569] opacity-50 cursor-not-allowed'
                        : isAnalogReflector
                        ? 'border-[#22C55E] bg-[#0F241A] text-[#22C55E] cursor-pointer'
                        : 'border-[#222B38] bg-[#11161D] text-[#94A3B8] cursor-pointer'
                    }`}
                  >
                    Analog_Reflector (Direct USRP)
                    {!analogReflectorInstalled ? ' · Not installed' : ''}
                  </button>
                  <button
                    type="button"
                    onClick={() => setNewInstanceTarget('remote')}
                    className={`px-2.5 py-1 rounded text-[11px] font-medium border cursor-pointer ${
                      !isLocal && !isAnalogReflector
                        ? 'border-[#38BDF8] bg-[#17202D] text-[#38BDF8]'
                        : 'border-[#222B38] bg-[#11161D] text-[#94A3B8]'
                    }`}
                  >
                    Remote ASL Server
                  </button>
                </div>
              </div>

              {isAnalogReflector ? (
                <div className="rounded-md border border-[#22C55E]/35 bg-[#0E1E17] px-3.5 py-2.5 text-xs text-[#CBD5E1]">
                  Creates a dedicated <span className="font-mono text-[#EEF2F6]">Analog_Bridge</span> instance linked directly to{' '}
                  <span className="font-mono text-[#22C55E]">Analog_Reflector</span> over loopback USRP (<span className="font-mono">127.0.0.1</span>). Skips Asterisk <span className="font-mono">chan_usrp</span> so UDP ports never collide, and automatically crosses Analog_Reflector&apos;s <span className="font-mono">usrpTxPort / usrpRxPort</span>.
                </div>
              ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <label className="text-xs text-[#94A3B8]">
                      {isLocal ? 'Temporary / Private USRP ASL Node #' : 'Remote ASL Node #'}
                    </label>
                    {isLocal && (
                      <div className="flex items-center gap-2">
                        {existingTempNode && (
                          <button
                            type="button"
                            onClick={() => {
                              const num = existingTempNode.nodeNumber.trim();
                              setCreateNodeNumber(num);
                              if (!createSlugTouched) {
                                setCreateSlug(`${newInstanceMode.toLowerCase()}_${num}`);
                              }
                              if (!createNameTouched) {
                                setCreateName(`${newInstanceMode} Bridge ${num}`);
                              }
                            }}
                            className="text-[11px] font-mono text-[#22C55E] hover:underline cursor-pointer"
                          >
                            Use temp ({existingTempNode.nodeNumber.trim()})
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            setCreateNodeNumber(suggestedAvail);
                            if (!createSlugTouched) {
                              setCreateSlug(`${newInstanceMode.toLowerCase()}_${suggestedAvail}`);
                            }
                            if (!createNameTouched) {
                              setCreateName(`${newInstanceMode} Bridge ${suggestedAvail}`);
                            }
                          }}
                          className="text-[11px] font-mono text-[#38BDF8] hover:underline cursor-pointer"
                        >
                          Next free ({suggestedAvail})
                        </button>
                      </div>
                    )}
                  </div>
                  <input
                    type="text"
                    value={createNodeNumber}
                    onChange={(e) => {
                      const val = e.target.value.replace(/\D/g, '').slice(0, isLocal ? 4 : 7);
                      setCreateNodeNumber(val);
                      if (!createSlugTouched && val) {
                        setCreateSlug(`${newInstanceMode.toLowerCase()}_${val}`);
                      }
                      if (!createNameTouched && val) {
                        setCreateName(`${newInstanceMode} Bridge ${val}`);
                      }
                    }}
                    placeholder={existingTempNode?.nodeNumber.trim() || suggestedAvail}
                    className="mt-1 w-full rounded-md border border-[#222B38] bg-[#11161D] px-3 py-2 font-mono text-xs text-[#EEF2F6] tabular-nums focus:border-[#38BDF8] focus:outline-none"
                  />
                  {isLocal && (
                    <p className="mt-1 text-[11px] text-[#64748B]">
                      {isReusingExistingTempNode
                        ? `Reusing existing unassigned temporary ASL node ${cleanCreateNode} (USRP ports will be synced automatically).`
                        : 'Accepts private/temporary nodes 1001–1999 (including 1999). New nodes are created automatically with registration & statpost disabled.'}
                    </p>
                  )}
                </div>

                {isLocal ? (
                  <div>
                    <label className="block text-xs text-[#94A3B8]">
                      Connect to Target ASL Node <span className="text-[#64748B]">(Optional)</span>
                    </label>
                    <select
                      value={createConnectTargetMode}
                      onChange={(e) => {
                        setCreateConnectTargetMode(e.target.value);
                        if (e.target.value !== '__custom__') {
                          setCreateConnectCustomNode('');
                        }
                      }}
                      className="mt-1 w-full rounded-md border border-[#222B38] bg-[#11161D] px-2.5 py-2 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                    >
                      <option value="">None (Standalone — do not auto-connect)</option>
                      {qx18bTargets.length > 0 && (
                        <optgroup label="QX-18B USB Speaker-Mic">
                          {qx18bTargets.map((n) => {
                            const num = n.nodeNumber.replace(/\D/g, '').trim();
                            return (
                              <option key={`qx-${n.id}`} value={num}>
                                {num} — {n.label?.trim() || 'QX-18B USB Speaker-Mic'}
                              </option>
                            );
                          })}
                        </optgroup>
                      )}
                      {localPublicTargets.length > 0 && (
                        <optgroup label="Local Public ASL3 Nodes (2000+)">
                          {localPublicTargets.map((n) => {
                            const num = n.nodeNumber.replace(/\D/g, '').trim();
                            return (
                              <option key={`pub-${n.id}`} value={num}>
                                {num} — {n.label?.trim() || 'Public Node'}
                              </option>
                            );
                          })}
                        </optgroup>
                      )}
                      {localPrivateTargets.length > 0 && (
                        <optgroup label="Local Private ASL3 Nodes (0001–1999)">
                          {localPrivateTargets.map((n) => {
                            const num = n.nodeNumber.replace(/\D/g, '').trim();
                            return (
                              <option key={`priv-${n.id}`} value={num}>
                                {num} — {n.label?.trim() || 'Private Node'}
                              </option>
                            );
                          })}
                        </optgroup>
                      )}
                      {remoteTargets.length > 0 && (
                        <optgroup label="Remote / LAN Nodes (nodes.conf)">
                          {remoteTargets.map((r) => {
                            const num = r.nodeNumber.replace(/\D/g, '').trim();
                            return (
                              <option key={`rem-${r.id}`} value={num}>
                                {num} — {r.comment?.trim() || r.host}
                              </option>
                            );
                          })}
                        </optgroup>
                      )}
                      <option value="__custom__">Enter Custom ASL Node #...</option>
                    </select>
                    <p className="mt-1 text-[11px] text-[#64748B]">
                      Optionally auto-link this bridge&apos;s USRP node to an ASL node on startup &amp; immediately after creation.
                    </p>
                  </div>
                ) : (
                  <div>
                    <label className="block text-xs text-[#94A3B8]">Remote ASL Host / IP</label>
                    <input
                      type="text"
                      value={createRemoteHost}
                      onChange={(e) => setCreateRemoteHost(e.target.value)}
                      placeholder="192.168.1.50"
                      className="mt-1 w-full rounded-md border border-[#222B38] bg-[#11161D] px-3 py-2 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                    />
                  </div>
                )}
              </div>
              )}

              {isLocal && createConnectTargetMode !== '' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 rounded-md border border-[#1E2734] bg-[#11161D] p-3">
                  {createConnectTargetMode === '__custom__' && (
                    <div>
                      <label className="block text-[11px] text-[#94A3B8]">
                        Custom Target ASL Node #
                      </label>
                      <input
                        type="text"
                        value={createConnectCustomNode}
                        onChange={(e) =>
                          setCreateConnectCustomNode(e.target.value.replace(/\D/g, '').slice(0, 7))
                        }
                        placeholder="e.g. 20801 or 54321"
                        className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-1.5 font-mono text-xs text-[#EEF2F6] tabular-nums focus:border-[#38BDF8] focus:outline-none"
                      />
                    </div>
                  )}
                  <div className={createConnectTargetMode === '__custom__' ? '' : 'sm:col-span-2'}>
                    <label className="block text-[11px] text-[#94A3B8]">
                      ASL Link Mode
                    </label>
                    <div className="mt-1 flex flex-wrap items-center gap-1.5">
                      {(
                        [
                          { id: 'permanent', label: '*813 Permanent Transceive' },
                          { id: 'transceive', label: '*3 Transceive' },
                          { id: 'monitor', label: '*2 Monitor Only' },
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setCreateConnectLinkMode(opt.id)}
                          className={`rounded border px-2.5 py-1 font-mono text-[11px] transition-colors cursor-pointer ${
                            createConnectLinkMode === opt.id
                              ? 'border-[#38BDF8] bg-[#17202D] text-[#38BDF8]'
                              : 'border-[#222B38] bg-[#0B0F14] text-[#94A3B8] hover:text-[#EEF2F6]'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                    {previewConnectTarget && (
                      <p className="mt-1.5 font-mono text-[11px] text-[#22C55E]">
                        Sets startup_macro = {previewConnectPrefix}
                        {previewConnectTarget} and links Node {cleanCreateNode || suggestedAvail} → Node{' '}
                        {previewConnectTarget} automatically.
                      </p>
                    )}
                  </div>
                </div>
              )}

              {!isAnalogReflector && (
                <label className="flex items-start gap-2.5 rounded-md border border-[#1E2734] bg-[#11161D] px-3 py-2.5 cursor-pointer hover:border-[#2E3A4C]">
                  <input
                    type="checkbox"
                    checked={createLinkToLink}
                    onChange={(e) => setCreateLinkToLink(e.target.checked)}
                    className="mt-0.5 h-4 w-4 shrink-0 rounded border-[#334155] bg-[#0B0F14] accent-[#38BDF8]"
                  />
                  <span className="min-w-0">
                    <span className="flex flex-wrap items-center gap-2 text-xs font-medium text-[#EEF2F6]">
                      <span>
                        Enable <code className="font-mono text-[#38BDF8]">linktolink = yes</code>
                      </span>
                      <span className="font-mono text-[10px] text-[#94A3B8]">
                        (with <code className="text-[#CBD5E1]">duplex = 0</code> in <code className="text-[#CBD5E1]">rpt.conf</code>)
                      </span>
                    </span>
                    <span className="mt-0.5 block text-[11px] text-[#94A3B8]">
                      Required by <span className="font-mono text-[#CBD5E1]">app_rpt</span> when bridging two private USRP nodes (e.g. <span className="font-mono text-[#CBD5E1]">1001 ↔ 1002</span>) without physical radio COS/PTT hardware so telemetry and key-up frames pass cleanly without loop suppression.
                    </span>
                  </span>
                </label>
              )}

              {isLocal && (
                <div className="flex items-start gap-2 rounded-md border border-[#1E2734] bg-[#11161D] px-3 py-2 text-[11px] text-[#94A3B8]">
                  <Shield className="h-3.5 w-3.5 shrink-0 text-[#22C55E] mt-0.5" />
                  <span>
                    Private &amp; temporary nodes (<span className="font-mono text-[#CBD5E1]">1001–1999</span>) keep ASL HTTP registration and <span className="font-mono text-[#CBD5E1]">statpost</span> disabled. Disabling this bridge disconnects linked ASL nodes; deleting a bridge removes any auto-created private node automatically.
                  </span>
                </div>
              )}
            </div>

            {/* Step 2: Custom Name, Mode & Dedicated <slug> Folder */}
            <div className="rounded-lg border border-[#1E2734] bg-[#0B0F14] p-4 space-y-3.5">
              <div className="flex items-center gap-2 border-b border-[#1E2734] pb-2.5">
                <FolderOpen className="h-4 w-4 text-[#38BDF8]" />
                <span className="text-xs font-semibold text-[#EEF2F6]">
                  2. Analog_Bridge Name, Mode &amp; Dedicated Instance Folder
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2">
                  <label className="block text-xs text-[#94A3B8]">Custom Display Name</label>
                  <input
                    type="text"
                    maxLength={64}
                    value={createName}
                    onChange={(e) => {
                      setCreateNameTouched(true);
                      setCreateName(e.target.value);
                    }}
                    placeholder="e.g. YSF to P25 or BrandMeister Worldwide"
                    className="mt-1 w-full rounded-md border border-[#222B38] bg-[#11161D] px-3 py-2 text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[#94A3B8]">Digital Mode</label>
                  <select
                    value={newInstanceMode}
                    onChange={(e) => {
                      const nextMode = e.target.value as DigitalMode;
                      const nextDefaults = MODE_PORT_DEFAULTS[nextMode];
                      const nextMaster = getDefaultMasterForMode(nextMode);
                      setNewInstanceMode(nextMode);
                      setCreateTalkgroup(nextDefaults.tg);
                      setCreateTalkgroupLabel(nextDefaults.label);
                      setCreateMasterAddress(nextMaster.address);
                      setCreateMasterPort(nextMaster.port);
                      setCreateMasterPassword(nextMaster.password);
                      setCreateHostFilter('');
                      setCreateSelectedHostId('');
                      if (
                        (nextMode === 'DMR' ||
                          nextMode === 'YSF' ||
                          nextMode === 'P25' ||
                          nextMode === 'NXDN') &&
                        !reflectorsByMode[nextMode]
                      ) {
                        void loadModeReflectors(nextMode, false);
                      }
                      if (!createSlugTouched) {
                        setCreateSlug(`${nextMode.toLowerCase()}_${createNodeNumber || '1001'}`);
                      }
                      if (!createNameTouched) {
                        setCreateName(`${nextMode} Bridge ${createNodeNumber || '1001'}`);
                      }
                    }}
                    className="mt-1 w-full rounded-md border border-[#222B38] bg-[#11161D] px-3 py-2 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                  >
                    <option value="STFU">STFU (BrandMeister ODMRTP)</option>
                    <option value="DMR">DMR (MMDVM_Bridge)</option>
                    <option value="YSF">YSF</option>
                    <option value="P25">P25</option>
                    <option value="NXDN">NXDN</option>
                    <option value="DSTAR">D-STAR</option>
                  </select>
                </div>
              </div>

              {/* Talkgroup & Mode-Filtered Host Directory (DMR_Hosts / YSFHosts / P25Hosts / NXDNHosts) */}
              <div className="rounded-md border border-[#1E2734] bg-[#11161D] p-3.5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[#EEF2F6]">
                    Talkgroup &amp; {newInstanceMode} Host Directory ({createModeHostFileLabel})
                  </span>
                  {(newInstanceMode === 'DMR' ||
                    newInstanceMode === 'YSF' ||
                    newInstanceMode === 'P25' ||
                    newInstanceMode === 'NXDN') && (
                    <button
                      type="button"
                      disabled={loadingReflectors}
                      onClick={() => void loadModeReflectors(newInstanceMode, true)}
                      className="inline-flex items-center gap-1 rounded border border-[#222B38] bg-[#0B0F14] px-2 py-1 text-[11px] text-[#94A3B8] hover:border-[#38BDF8] hover:text-[#EEF2F6] disabled:opacity-50 cursor-pointer"
                    >
                      <RefreshCw className={`h-3 w-3 ${loadingReflectors ? 'animate-spin' : ''}`} />
                      <span>Refresh {createModeHostFileLabel}</span>
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] text-[#94A3B8]">
                      Talkgroup / Reflector ID
                    </label>
                    <input
                      type="text"
                      value={createTalkgroup}
                      onChange={(e) => {
                        setCreateTalkgroup(e.target.value);
                        if (newInstanceMode !== 'DMR' && newInstanceMode !== 'STFU') {
                          setCreateSelectedHostId('');
                        }
                      }}
                      placeholder={MODE_PORT_DEFAULTS[newInstanceMode].tg}
                      className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-[#94A3B8]">
                      Talkgroup / Host Label (optional)
                    </label>
                    <input
                      type="text"
                      value={createTalkgroupLabel}
                      onChange={(e) => setCreateTalkgroupLabel(e.target.value)}
                      placeholder={MODE_PORT_DEFAULTS[newInstanceMode].label}
                      className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end">
                  <div className="sm:col-span-4">
                    <label className="block text-[11px] text-[#94A3B8]">
                      Host List (Filtered by {newInstanceMode})
                    </label>
                    <div className="mt-1 rounded-md border border-[#222B38] bg-[#0B0F14] px-2.5 py-2 font-mono text-xs text-[#38BDF8] truncate">
                      {createModeHostFileLabel}
                    </div>
                  </div>
                  <div className="sm:col-span-8">
                    <label className="block text-[11px] text-[#94A3B8]">
                      Filter {newInstanceMode} Hosts ({createModeAllHosts.length.toLocaleString()} loaded)
                    </label>
                    <input
                      type="text"
                      value={createHostFilter}
                      onChange={(e) => setCreateHostFilter(e.target.value)}
                      placeholder={
                        newInstanceMode === 'DMR'
                          ? 'Search DMR master (e.g. BM_3102, TGIF, FreeDMR)...'
                          : newInstanceMode === 'STFU'
                          ? 'Search STFU BrandMeister server...'
                          : `Search ${newInstanceMode} TG, name, or hostname...`
                      }
                      className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 text-xs text-[#EEF2F6] placeholder-[#64748B] focus:border-[#38BDF8] focus:outline-none"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] text-[#94A3B8]">
                    {newInstanceMode === 'DMR'
                      ? 'Select DMR Master Host (DMR_Hosts.txt)'
                      : newInstanceMode === 'STFU'
                      ? 'Select STFU BrandMeister Server'
                      : `Select from ${createModeHostFileLabel}`}
                  </label>
                  <select
                    value={createSelectedHostId}
                    onChange={(e) => handleSelectCreateHost(e.target.value)}
                    className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                  >
                    <option value="">
                      {loadingReflectors && createHostEntries.length === 0
                        ? `Loading ${createModeHostFileLabel}...`
                        : createHostEntries.length === 0
                        ? `No ${newInstanceMode} hosts match filter`
                        : newInstanceMode === 'DMR'
                        ? `— Choose a DMR host (${createHostEntries.length} shown · default ${createMasterAddress}:${createMasterPort}) —`
                        : newInstanceMode === 'STFU'
                        ? `— Choose an STFU server (${createHostEntries.length} shown · default ${createMasterAddress}:${createMasterPort}) —`
                        : `— Choose a ${newInstanceMode} reflector / talkgroup (${createHostEntries.length} shown) —`}
                    </option>
                    {createHostEntries.map((host) => {
                      const optKey = getCreateHostOptionKey(host);
                      const privPrefix = host.isPrivate ? '* ' : '';
                      const privSuffix = host.isPrivate ? ' [Private]' : '';
                      return (
                        <option key={optKey} value={optKey}>
                          {newInstanceMode === 'DMR'
                            ? `${privPrefix}${host.name}${host.address ? ` — ${host.address}${host.port ? `:${host.port}` : ''}` : ''}${privSuffix}`
                            : `${privPrefix}${host.id} — ${host.name}${host.address ? ` (${host.address}${host.port ? `:${host.port}` : ''})` : ''}${privSuffix}`}
                        </option>
                      );
                    })}
                  </select>
                  {(newInstanceMode === 'DMR' || newInstanceMode === 'STFU') && (
                    <div className="mt-1.5 font-mono text-[11px] text-[#94A3B8]">
                      Selected Master Server:{' '}
                      <span className="text-[#CBD5E1]">
                        {createMasterAddress}:{createMasterPort}
                      </span>
                    </div>
                  )}
                  {newInstanceMode === 'P25' && (
                    <label className="mt-2.5 flex items-start gap-2.5 rounded-md border border-[#1E2734] bg-[#11161D] px-3 py-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={createP25VoiceEnabled}
                        onChange={(e) => setCreateP25VoiceEnabled(e.target.checked)}
                        className="mt-0.5 h-3.5 w-3.5 rounded border-[#334155] bg-[#0B0F14] accent-[#38BDF8] cursor-pointer"
                      />
                      <span className="min-w-0 flex-1">
                        <span className="block text-xs font-medium text-[#EEF2F6]">
                          Enable P25Gateway Voice Announcements{' '}
                          <span className="font-mono text-[11px] text-[#38BDF8]">
                            ([Voice] Enabled={createP25VoiceEnabled ? '1' : '0'})
                          </span>
                        </span>
                        <span className="mt-0.5 block text-[11px] text-[#94A3B8]">
                          Disable to silence P25Gateway link/unlink voice prompts on bridged AllStarLink systems.
                        </span>
                      </span>
                    </label>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
                <div>
                  <label className="block text-xs text-[#94A3B8]">
                    Instance Folder &amp; File Slug (<span className="font-mono">&lt;slug&gt;</span>)
                  </label>
                  <input
                    type="text"
                    value={createSlug}
                    onChange={(e) => {
                      setCreateSlugTouched(true);
                      setCreateSlug(e.target.value.toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 32));
                    }}
                    placeholder="stfu_1001"
                    className="mt-1 w-full rounded-md border border-[#222B38] bg-[#11161D] px-3 py-2 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                  />
                </div>
                <div className="rounded-md border border-[#1E2734] bg-[#11161D] px-3 py-2 font-mono text-[11px] text-[#94A3B8]">
                  <div>
                    Configs: <span className="text-[#38BDF8]">{getBridgeInstanceDir(derivedCreateSlug)}/</span>
                  </div>
                  <div className="mt-0.5">
                    Logs: <span className="text-[#CBD5E1]">{getBridgeInstanceLogDir(derivedCreateSlug)}/</span>
                  </div>
                </div>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#222B38]">
              <button
                type="button"
                disabled={creatingBridge}
                onClick={() => setShowCreateModal(false)}
                className="rounded-md border border-[#222B38] bg-[#0B0F14] px-3.5 py-2 text-xs font-medium text-[#CBD5E1] hover:border-[#334155] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={creatingBridge}
                className="inline-flex items-center gap-1.5 rounded-md bg-[#0284C7] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0369A1] disabled:opacity-50 cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>{creatingBridge ? 'Creating Bridge & ASL Node…' : 'Create Analog_Bridge & USRP Node'}</span>
              </button>
            </div>
          </form>
        </div>
      </div>
    );
  };

  const configuredAslNodeCandidates = useMemo(() => {
    const valid = localAslNodes.filter((n) => {
      const num = Number(n.nodeNumber.replace(/\D/g, ''));
      return Number.isInteger(num) && num > 0;
    });
    return [...valid].sort((a, b) => {
      const numA = Number(a.nodeNumber.replace(/\D/g, ''));
      const numB = Number(b.nodeNumber.replace(/\D/g, ''));
      const pubA = numA >= 2000 ? 0 : 1;
      const pubB = numB >= 2000 ? 0 : 1;
      if (pubA !== pubB) return pubA - pubB;
      return numA - numB;
    });
  }, [localAslNodes]);

  const configuredPublicAslNodes = useMemo(
    () =>
      configuredAslNodeCandidates.filter(
        (n) => Number(n.nodeNumber.replace(/\D/g, '')) >= 2000
      ),
    [configuredAslNodeCandidates]
  );

  const configuredPrivateAslNodes = useMemo(
    () =>
      configuredAslNodeCandidates.filter((n) => {
        const num = Number(n.nodeNumber.replace(/\D/g, ''));
        return num > 0 && num < 2000;
      }),
    [configuredAslNodeCandidates]
  );

  const openCrossModeModal = () => {
    const bmPass = station.brandmeisterPassword?.trim() || 'passw0rd';
    const initialModes: DigitalMode[] = ['DMR', 'YSF'];
    setCrossSelectedModes(initialModes);
    setCrossGroupName('');
    setCrossLinkType(localAslEnabled ? 'asl-hub' : 'direct-usrp');
    setCrossBridgeToAsl(false);
    const preferredNode = configuredPublicAslNodes[0] ?? configuredAslNodeCandidates[0];
    setCrossAslNodeSelection(
      preferredNode ? preferredNode.nodeNumber.replace(/\D/g, '').trim() : '__custom__'
    );
    setCrossOutboundPublicNode(
      configuredPublicAslNodes[0]
        ? configuredPublicAslNodes[0].nodeNumber.replace(/\D/g, '').trim()
        : ''
    );
    setCrossCustomAslNode('');
    setCrossLinkToLink(true);
    setCrossModeError(null);
    setCrossLegDrafts((prev) => ({
      ...prev,
      STFU: { ...prev.STFU, masterPassword: prev.STFU.masterPassword || bmPass },
      DMR: { ...prev.DMR, masterPassword: prev.DMR.masterPassword || bmPass },
    }));
    setShowCrossModeModal(true);
    if (!bmServersLoaded) {
      void loadBmServers(false);
    }
    if (!reflectorsByMode.YSF) {
      void loadModeReflectors('YSF', false);
    }
  };

  const toggleCrossMode = (mode: DigitalMode) => {
    setCrossModeError(null);
    setCrossSelectedModes((prev) => {
      const exists = prev.includes(mode);
      const next = exists ? prev.filter((m) => m !== mode) : [...prev, mode];
      if (next.length > 2 && crossLinkType === 'direct-usrp') {
        setCrossLinkType('asl-hub');
      }
      if (!exists) {
        if (mode === 'DMR' && !bmServersLoaded) {
          void loadBmServers(false);
        } else if ((mode === 'YSF' || mode === 'P25' || mode === 'NXDN') && !reflectorsByMode[mode]) {
          void loadModeReflectors(mode, false);
        }
      }
      return next;
    });
  };

  const toggleCrossBridgeToAsl = () => {
    setCrossModeError(null);
    setCrossBridgeToAsl((prev) => {
      const next = !prev;
      if (next) {
        setCrossLinkType('asl-hub');
        const hasValidSelection =
          crossAslNodeSelection === '__custom__' ||
          configuredAslNodeCandidates.some(
            (n) => n.nodeNumber.replace(/\D/g, '').trim() === crossAslNodeSelection
          );
        if (!hasValidSelection) {
          const preferred = configuredPublicAslNodes[0] ?? configuredAslNodeCandidates[0];
          setCrossAslNodeSelection(
            preferred ? preferred.nodeNumber.replace(/\D/g, '').trim() : '__custom__'
          );
        }
        if (!crossOutboundPublicNode && configuredPublicAslNodes[0]) {
          setCrossOutboundPublicNode(
            configuredPublicAslNodes[0].nodeNumber.replace(/\D/g, '').trim()
          );
        }
      }
      return next;
    });
  };

  const updateCrossLegDraft = (mode: DigitalMode, patch: Partial<CrossModeLegDraft>) => {
    setCrossLegDrafts((prev) => ({
      ...prev,
      [mode]: {
        ...prev[mode],
        ...patch,
      },
    }));
  };

  const effectiveCrossAslSelection =
    crossAslNodeSelection === '__custom__'
      ? '__custom__'
      : configuredAslNodeCandidates.some(
          (n) => n.nodeNumber.replace(/\D/g, '').trim() === crossAslNodeSelection
        )
      ? crossAslNodeSelection
      : configuredPublicAslNodes[0]
      ? configuredPublicAslNodes[0].nodeNumber.replace(/\D/g, '').trim()
      : configuredAslNodeCandidates[0]
      ? configuredAslNodeCandidates[0].nodeNumber.replace(/\D/g, '').trim()
      : '__custom__';

  const resolvedCrossAslNode = crossBridgeToAsl
    ? (effectiveCrossAslSelection === '__custom__'
        ? crossCustomAslNode
        : effectiveCrossAslSelection
      )
        .replace(/\D/g, '')
        .trim()
    : '';

  const isTargetLocalAslNode = Boolean(
    resolvedCrossAslNode &&
      configuredAslNodeCandidates.some(
        (n) => n.nodeNumber.replace(/\D/g, '').trim() === resolvedCrossAslNode
      )
  );

  const effectiveOutboundPublicNode =
    crossBridgeToAsl && resolvedCrossAslNode && !isTargetLocalAslNode && configuredPublicAslNodes.length > 0
      ? configuredPublicAslNodes.some(
          (n) => n.nodeNumber.replace(/\D/g, '').trim() === crossOutboundPublicNode
        )
        ? crossOutboundPublicNode
        : configuredPublicAslNodes[0].nodeNumber.replace(/\D/g, '').trim()
      : '';

  const handleSubmitCrossMode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (crossSelectedModes.length === 0 || (!crossBridgeToAsl && crossSelectedModes.length < 2)) {
      setCrossModeError(
        crossBridgeToAsl
          ? 'Select at least 1 digital mode to bridge with your AllStarLink node.'
          : 'Select at least 2 digital modes (or 1 digital mode + AllStarLink) to bridge together.'
      );
      return;
    }
    if (crossBridgeToAsl && !resolvedCrossAslNode) {
      setCrossModeError('Select a configured AllStarLink node or enter a public/remote ASL node number.');
      return;
    }
    if (!crossBridgeToAsl && crossLinkType === 'direct-usrp' && crossSelectedModes.length !== 2) {
      setCrossModeError(
        'Direct USRP Loopback links exactly 2 digital modes. Switch to Local ASL3 Conference Hub to bridge 3 or more modes.'
      );
      return;
    }

    setCreatingCrossMode(true);
    setCrossModeError(null);
    try {
      const effectiveLinkType: 'asl-hub' | 'direct-usrp' = crossBridgeToAsl
        ? 'asl-hub'
        : crossLinkType;
      const payload = {
        groupName: crossGroupName.trim() || undefined,
        linkType: effectiveLinkType,
        linkAslNode: resolvedCrossAslNode || undefined,
        outboundPublicAslNode: effectiveOutboundPublicNode || undefined,
        linkToLink: effectiveLinkType === 'asl-hub' ? crossLinkToLink : false,
        legs: crossSelectedModes.map((mode) => {
          const leg = crossLegDrafts[mode];
          const defaults = MODE_PORT_DEFAULTS[mode];
          return {
            mode,
            talkgroup: leg.talkgroup.trim() || defaults.tg,
            talkgroupLabel: leg.talkgroupLabel.trim() || leg.talkgroup.trim() || defaults.label,
            masterAddress: leg.masterAddress.trim() || undefined,
            masterPort:
              Number.isInteger(leg.masterPort) && leg.masterPort > 0
                ? leg.masterPort
                : defaults.masterPort,
            masterPassword: leg.masterPassword.trim() || undefined,
            ...(mode === 'P25' ? { p25VoiceEnabled: leg.p25VoiceEnabled !== false } : {}),
          };
        }),
      };

      const res = await authFetch('/api/bridges/cross-mode', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        message?: string;
        bridges?: BridgeConfig[];
      };
      if (!res.ok) {
        setCrossModeError(data.error || 'Failed to create multi-mode cross-bridge.');
        return;
      }

      setShowCrossModeModal(false);
      const firstId = data.bridges?.[0]?.id || '';
      onCrossModeCreated?.(
        firstId,
        data.message || `Created cross-mode bridge (${crossSelectedModes.join(' ↔ ')})`
      );
    } catch (err) {
      setCrossModeError((err as Error).message || 'Network error while creating cross-mode bridge.');
    } finally {
      setCreatingCrossMode(false);
    }
  };

  const renderCrossModeModal = () => {
    if (!showCrossModeModal) return null;

    const summaryEndpoints = [
      ...crossSelectedModes,
      ...(resolvedCrossAslNode ? [`ASL ${resolvedCrossAslNode}`] : crossBridgeToAsl ? ['ASL'] : []),
    ];
    const totalEndpointCount = crossSelectedModes.length + (crossBridgeToAsl ? 1 : 0);
    const hasEnoughEndpoints = crossSelectedModes.length >= 1 && totalEndpointCount >= 2;
    const autoGroupLabel = hasEnoughEndpoints
      ? `Cross-Mode ${summaryEndpoints.join(' ↔ ')}`
      : 'Cross-Mode Bridge';

    const targetHubDisplay =
      crossBridgeToAsl && isTargetLocalAslNode
        ? resolvedCrossAslNode
        : crossBridgeToAsl && effectiveOutboundPublicNode
        ? effectiveOutboundPublicNode
        : '';

    return (
      <div
        className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
        role="dialog"
        aria-modal="true"
        aria-labelledby="cross-mode-modal-title"
      >
        <div className="max-h-[92vh] w-full max-w-3xl overflow-y-auto rounded-lg border border-[#2A3544] bg-[#11161D] shadow-2xl">
          <div className="flex items-center justify-between border-b border-[#222B38] px-5 py-4">
            <div className="flex items-center gap-2.5">
              <div className="flex h-8 w-8 items-center justify-center rounded-md border border-[#38BDF8]/30 bg-[#0F2436] text-[#38BDF8]">
                <Link2 className="h-4 w-4" />
              </div>
              <div>
                <h2 id="cross-mode-modal-title" className="text-sm font-semibold text-[#EEF2F6]">
                  Bridge Multiple Digital Modes Together
                </h2>
                <p className="text-xs text-[#94A3B8]">
                  Select 2 to 6 digital modes — or 1+ digital mode with an AllStarLink (ASL) node — to link into a single transcoding cross-mode bridge group.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => !creatingCrossMode && setShowCrossModeModal(false)}
              className="rounded-md p-1 text-[#94A3B8] hover:bg-[#1A222E] hover:text-[#EEF2F6] cursor-pointer"
              aria-label="Close multi-mode bridge dialog"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <form onSubmit={(e) => void handleSubmitCrossMode(e)} className="space-y-5 p-5">
            {crossModeError && (
              <div className="flex items-start gap-2 rounded-md border border-[#EF4444]/40 bg-[#2A1418] px-3.5 py-2.5 text-xs text-[#FCA5A5]">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#EF4444]" />
                <span>{crossModeError}</span>
              </div>
            )}

            {/* Step 1: Select Digital Modes & Optional ASL Node */}
            <div className="rounded-md border border-[#222B38] bg-[#0B0F14] p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-xs font-semibold text-[#EEF2F6]">
                    Step 1 — Pick Digital Modes &amp; AllStarLink Node to Bridge Together
                  </div>
                  <div className="text-[11px] text-[#94A3B8]">
                    Choose 2 or more digital modes, or pick 1+ digital mode and include an AllStarLink (ASL) node.
                  </div>
                </div>
                <span className="font-mono text-[11px] text-[#38BDF8]">
                  {crossSelectedModes.length} digital{crossBridgeToAsl ? ' + ASL' : ''}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {CROSS_MODE_OPTIONS.map((opt) => {
                  const isPicked = crossSelectedModes.includes(opt.mode);
                  return (
                    <button
                      key={opt.mode}
                      type="button"
                      onClick={() => toggleCrossMode(opt.mode)}
                      className={`flex items-center justify-between rounded-md border px-3 py-2.5 text-left transition-colors cursor-pointer ${
                        isPicked
                          ? 'border-[#38BDF8] bg-[#0F2436] text-[#EEF2F6]'
                          : 'border-[#222B38] bg-[#11161D] text-[#94A3B8] hover:border-[#334155] hover:text-[#CBD5E1]'
                      }`}
                    >
                      <div>
                        <div className="font-mono text-xs font-semibold">{opt.label}</div>
                        <div className="text-[11px] text-[#94A3B8]">{opt.subtitle}</div>
                      </div>
                      <span
                        className={`flex h-4 w-4 items-center justify-center rounded border ${
                          isPicked
                            ? 'border-[#38BDF8] bg-[#38BDF8] text-[#0B0F14]'
                            : 'border-[#334155] bg-[#0B0F14]'
                        }`}
                      >
                        {isPicked && <Check className="h-3 w-3 stroke-[3]" />}
                      </span>
                    </button>
                  );
                })}

                <button
                  type="button"
                  onClick={toggleCrossBridgeToAsl}
                  className={`flex items-center justify-between rounded-md border px-3 py-2.5 text-left transition-colors cursor-pointer sm:col-span-3 ${
                    crossBridgeToAsl
                      ? 'border-[#22C55E] bg-[#0D2118] text-[#EEF2F6]'
                      : 'border-[#222B38] bg-[#11161D] text-[#94A3B8] hover:border-[#334155] hover:text-[#CBD5E1]'
                  }`}
                >
                  <div>
                    <div className="font-mono text-xs font-semibold">
                      AllStarLink (ASL) Node
                      {resolvedCrossAslNode ? ` · Node ${resolvedCrossAslNode}` : ''}
                    </div>
                    <div className="text-[11px] text-[#94A3B8]">
                      Bridge all selected digital modes directly to a local or remote AllStarLink node
                    </div>
                  </div>
                  <span
                    className={`flex h-4 w-4 items-center justify-center rounded border ${
                      crossBridgeToAsl
                        ? 'border-[#22C55E] bg-[#22C55E] text-[#0B0F14]'
                        : 'border-[#334155] bg-[#0B0F14]'
                    }`}
                  >
                    {crossBridgeToAsl && <Check className="h-3 w-3 stroke-[3]" />}
                  </span>
                </button>
              </div>
            </div>

            {/* Step 2: Cross-Mode Linking Architecture */}
            <div className="rounded-md border border-[#222B38] bg-[#0B0F14] p-4 space-y-3">
              <div className="text-xs font-semibold text-[#EEF2F6]">
                Step 2 — Group Name, ASL Node Target &amp; Inter-Mode Audio Linking
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-[11px] text-[#94A3B8]">
                    Cross-Mode Group Name (Optional)
                  </label>
                  <input
                    type="text"
                    value={crossGroupName}
                    onChange={(e) => setCrossGroupName(e.target.value)}
                    placeholder={autoGroupLabel}
                    className="mt-1 w-full rounded-md border border-[#222B38] bg-[#11161D] px-3 py-2 text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-[#94A3B8]">Audio Linking Method</label>
                  <select
                    value={crossBridgeToAsl ? 'asl-hub' : crossLinkType}
                    onChange={(e) =>
                      setCrossLinkType(e.target.value as 'asl-hub' | 'direct-usrp')
                    }
                    className="mt-1 w-full rounded-md border border-[#222B38] bg-[#11161D] px-3 py-2 text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                  >
                    <option value="asl-hub">
                      Local ASL3 Conference Hub (1–6 modes + ASL, or 2–6 digital modes · auto *813 link)
                    </option>
                    <option
                      value="direct-usrp"
                      disabled={crossSelectedModes.length !== 2 || crossBridgeToAsl}
                    >
                      Direct USRP Loopback (2 digital modes only · no ASL node)
                    </option>
                  </select>
                </div>
              </div>

              {crossBridgeToAsl && (
                <div className="rounded-md border border-[#22C55E]/35 bg-[#0D1A15] p-3.5 space-y-3">
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label className="block text-[11px] text-[#86EFAC]">
                        Target AllStarLink (ASL) Node
                      </label>
                      <select
                        value={effectiveCrossAslSelection}
                        onChange={(e) => {
                          setCrossAslNodeSelection(e.target.value);
                          setCrossModeError(null);
                        }}
                        className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] focus:border-[#22C55E] focus:outline-none"
                      >
                        {configuredPublicAslNodes.length > 0 && (
                          <optgroup label="Configured Public AllStarLink Nodes (2000+)">
                            {configuredPublicAslNodes.map((n) => {
                              const clean = n.nodeNumber.replace(/\D/g, '').trim();
                              return (
                                <option key={n.id} value={clean}>
                                  Node {clean} (Public · {n.rxChannel})
                                  {n.label ? ` — ${n.label}` : ''}
                                </option>
                              );
                            })}
                          </optgroup>
                        )}
                        {configuredPrivateAslNodes.length > 0 && (
                          <optgroup label="Configured Private AllStarLink Nodes (0001–1999)">
                            {configuredPrivateAslNodes.map((n) => {
                              const clean = n.nodeNumber.replace(/\D/g, '').trim();
                              return (
                                <option key={n.id} value={clean}>
                                  Node {clean} (Private · {n.rxChannel})
                                  {n.label ? ` — ${n.label}` : ''}
                                </option>
                              );
                            })}
                          </optgroup>
                        )}
                        <optgroup label="Any Public / Remote AllStarLink Node">
                          <option value="__custom__">
                            Enter Public / Remote ASL Node #…
                          </option>
                        </optgroup>
                      </select>
                    </div>

                    {effectiveCrossAslSelection === '__custom__' ? (
                      <div>
                        <label className="block text-[11px] text-[#86EFAC]">
                          Public / Remote ASL Node #
                        </label>
                        <input
                          type="text"
                          inputMode="numeric"
                          value={crossCustomAslNode}
                          onChange={(e) => {
                            setCrossCustomAslNode(e.target.value.replace(/\D/g, '').slice(0, 7));
                            setCrossModeError(null);
                          }}
                          placeholder="e.g. 20803, 2061, or 55553"
                          className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] focus:border-[#22C55E] focus:outline-none"
                        />
                      </div>
                    ) : (
                      <div className="flex items-end">
                        <div className="w-full rounded-md border border-[#1E2734] bg-[#0B0F14] px-3 py-2 text-[11px] text-[#94A3B8]">
                          {Number(resolvedCrossAslNode) >= 2000 ? 'Public' : 'Local'} ASL node{' '}
                          <span className="font-mono text-[#86EFAC]">{resolvedCrossAslNode}</span>{' '}
                          acts directly as the conference hub — every digital leg writes permanent{' '}
                          <span className="font-mono text-[#38BDF8]">startup_macro = *813{resolvedCrossAslNode}</span>{' '}
                          and auto-reconnects via <span className="font-mono text-[#CBD5E1]">ilink 13</span> after server reboots.
                        </div>
                      </div>
                    )}
                  </div>

                  {effectiveCrossAslSelection === '__custom__' &&
                    resolvedCrossAslNode &&
                    !isTargetLocalAslNode &&
                    configuredPublicAslNodes.length > 0 && (
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 border-t border-[#22C55E]/20 pt-2.5">
                        <div>
                          <label className="block text-[11px] text-[#86EFAC]">
                            Outbound Local Public ASL Node (Gateway)
                          </label>
                          <select
                            value={effectiveOutboundPublicNode}
                            onChange={(e) => setCrossOutboundPublicNode(e.target.value)}
                            className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] focus:border-[#22C55E] focus:outline-none"
                          >
                            {configuredPublicAslNodes.map((n) => {
                              const clean = n.nodeNumber.replace(/\D/g, '').trim();
                              return (
                                <option key={n.id} value={clean}>
                                  Node {clean} (Public · {n.rxChannel})
                                  {n.label ? ` — ${n.label}` : ''}
                                </option>
                              );
                            })}
                          </select>
                        </div>
                        <div className="flex items-end">
                          <div className="w-full rounded-md border border-[#1E2734] bg-[#0B0F14] px-3 py-2 text-[11px] text-[#94A3B8]">
                            Digital legs permanently link to local public node{' '}
                            <span className="font-mono text-[#86EFAC]">{effectiveOutboundPublicNode}</span>{' '}
                            (<span className="font-mono text-[#38BDF8]">*813{effectiveOutboundPublicNode}</span>), and{' '}
                            <span className="font-mono text-[#86EFAC]">{effectiveOutboundPublicNode}</span> saves permanent{' '}
                            <span className="font-mono text-[#38BDF8]">startup_macro = *813{resolvedCrossAslNode}</span>{' '}
                            so remote ASL node <span className="font-mono text-[#86EFAC]">{resolvedCrossAslNode}</span>{' '}
                            reconnects automatically after a server reboot.
                          </div>
                        </div>
                      </div>
                    )}

                  {effectiveCrossAslSelection === '__custom__' && resolvedCrossAslNode && (
                    <div className="text-[11px] text-[#94A3B8]">
                      {isTargetLocalAslNode ? (
                        <>
                          Local {Number(resolvedCrossAslNode) >= 2000 ? 'public ' : ''}ASL node{' '}
                          <span className="font-mono text-[#86EFAC]">{resolvedCrossAslNode}</span>{' '}
                          will act directly as the permanent conference hub for all selected digital modes (
                          <span className="font-mono text-[#38BDF8]">startup_macro = *813{resolvedCrossAslNode}</span>{' '}
                          with automatic reconnect on reboot).
                        </>
                      ) : effectiveOutboundPublicNode ? null : (
                        <>
                          Leg 1&apos;s private ASL hub will permanently link to remote ASL node{' '}
                          <span className="font-mono text-[#86EFAC]">{resolvedCrossAslNode}</span>{' '}
                          via <span className="font-mono text-[#38BDF8]">startup_macro = *813{resolvedCrossAslNode}</span>{' '}
                          (auto-reconnects on reboot). Note: linking to external public AllStarLink nodes requires a registered local public node (2000+) configured under ASL Configuration.
                        </>
                      )}
                    </div>
                  )}
                </div>
              )}

              {!crossBridgeToAsl && crossLinkType === 'asl-hub' && (
                <div className="rounded-md border border-[#1E2734] bg-[#11161D] px-3 py-2 text-[11px] text-[#94A3B8]">
                  Creates one private USRP ASL node per digital mode and saves permanent transceive links (<span className="font-mono text-[#38BDF8]">startup_macro = *813</span> + <span className="font-mono text-[#CBD5E1]">ilink 13</span>) from every spoke leg to the hub leg so all nodes automatically reconnect after a server reboot. Toggle <span className="text-[#CBD5E1]">AllStarLink (ASL) Node</span> in Step 1 if you also want to bridge into an ASL node.
                </div>
              )}

              {(crossBridgeToAsl || crossLinkType === 'asl-hub') && (
                <label className="flex items-start gap-2.5 rounded-md border border-[#1E2734] bg-[#11161D] px-3 py-2.5 cursor-pointer hover:border-[#2E3A4C]">
                  <input
                    type="checkbox"
                    checked={crossLinkToLink}
                    onChange={(e) => setCrossLinkToLink(e.target.checked)}
                    className="mt-0.5 h-4 w-4 shrink-0 rounded border-[#334155] bg-[#0B0F14] accent-[#38BDF8]"
                  />
                  <span className="min-w-0">
                    <span className="flex flex-wrap items-center gap-2 text-xs font-medium text-[#EEF2F6]">
                      <span>
                        Enable <code className="font-mono text-[#38BDF8]">linktolink = yes</code> on all created USRP nodes
                      </span>
                      <span className="font-mono text-[10px] text-[#94A3B8]">
                        (writes <code className="text-[#CBD5E1]">duplex = 0</code> &amp; <code className="text-[#CBD5E1]">linktolink = yes</code> in <code className="text-[#CBD5E1]">rpt.conf</code>)
                      </span>
                    </span>
                    <span className="mt-0.5 block text-[11px] text-[#94A3B8]">
                      Recommended when bridging two or more private USRP nodes (e.g. <span className="font-mono text-[#CBD5E1]">1001 ↔ 1002</span>) without physical radio COS/PTT hardware so telemetry and key-up frames pass cleanly without loop suppression.
                    </span>
                  </span>
                </label>
              )}

              {!crossBridgeToAsl && crossLinkType === 'direct-usrp' && (
                <div className="rounded-md border border-[#1E2734] bg-[#11161D] px-3 py-2 text-[11px] text-[#94A3B8]">
                  Crosses USRP TX/RX UDP ports directly between{' '}
                  <span className="font-mono text-[#38BDF8]">{crossSelectedModes[0]}</span> and{' '}
                  <span className="font-mono text-[#38BDF8]">{crossSelectedModes[1]}</span> on{' '}
                  <span className="font-mono text-[#CBD5E1]">127.0.0.1</span> without using an AllStarLink node.
                </div>
              )}
            </div>

            {/* Step 3: Per-Mode Target & Host Configuration */}
            <div className="rounded-md border border-[#222B38] bg-[#0B0F14] p-4 space-y-3">
              <div className="text-xs font-semibold text-[#EEF2F6]">
                Step 3 — Target Talkgroup / Reflector &amp; Host Per Mode
              </div>

              {crossSelectedModes.length === 0 ? (
                <div className="rounded-md border border-dashed border-[#222B38] py-4 text-center text-xs text-[#94A3B8]">
                  {crossBridgeToAsl
                    ? 'Pick at least one digital mode in Step 1 above to bridge with AllStarLink.'
                    : 'Pick at least two digital modes (or one digital mode + AllStarLink) in Step 1 above.'}
                </div>
              ) : (
                <div className="space-y-3">
                  {crossSelectedModes.map((mode, idx) => {
                    const leg = crossLegDrafts[mode];
                    const defaults = MODE_PORT_DEFAULTS[mode];
                    const q = leg.hostFilter.trim().toLowerCase();
                    const hostOptions: ReflectorOption[] =
                      mode === 'DMR'
                        ? bmServers.map((s) => ({
                            id: s.id,
                            name: s.name,
                            description: `${s.address}:${s.port}`,
                            startupValue: s.id,
                            address: s.address,
                            port: s.port,
                          }))
                        : mode === 'STFU'
                        ? STFU_BM_SERVERS.map((s) => ({
                            id: s.id,
                            name: s.name,
                            description: `${s.address}:${s.port}`,
                            startupValue: s.id,
                            address: s.address,
                            port: s.port,
                          }))
                        : mode === 'DSTAR'
                        ? STATIC_MODE_REFLECTORS.DSTAR ?? []
                        : reflectorsByMode[mode]?.entries ?? [];

                    const filteredHosts = q
                      ? hostOptions
                          .filter(
                            (h) =>
                              h.id.toLowerCase().includes(q) ||
                              h.name.toLowerCase().includes(q) ||
                              h.description.toLowerCase().includes(q) ||
                              (h.address ?? '').toLowerCase().includes(q)
                          )
                          .slice(0, 250)
                      : hostOptions.slice(0, 250);

                    const hostFileLabel =
                      mode === 'DMR'
                        ? 'DMR Hosts'
                        : mode === 'STFU'
                        ? 'BrandMeister ODMRTP Servers'
                        : mode === 'YSF'
                        ? 'YSFHosts'
                        : mode === 'P25'
                        ? 'P25Hosts'
                        : mode === 'NXDN'
                        ? 'NXDNHosts'
                        : 'D-STAR Reflectors';

                    return (
                      <div
                        key={mode}
                        className="rounded-md border border-[#1E2734] bg-[#11161D] p-3.5 space-y-2.5"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <span className="font-mono text-xs font-semibold text-[#38BDF8]">
                              {mode}
                            </span>
                            <span className="text-[11px] text-[#94A3B8]">
                              Leg {idx + 1}
                              {targetHubDisplay
                                ? ` · Auto-Linked Spoke (*813${targetHubDisplay})`
                                : crossLinkType === 'asl-hub'
                                ? idx === 0
                                  ? ' · Conference Hub'
                                  : ' · Auto-Linked Spoke (*813)'
                                : ' · Direct USRP Peer'}
                            </span>
                          </div>
                          {(mode === 'DMR' || mode === 'YSF' || mode === 'P25' || mode === 'NXDN') && (
                            <button
                              type="button"
                              onClick={() =>
                                mode === 'DMR'
                                  ? void loadBmServers(true)
                                  : void loadModeReflectors(mode, true)
                              }
                              className="inline-flex items-center gap-1 rounded border border-[#222B38] bg-[#0B0F14] px-2 py-0.5 text-[10px] text-[#94A3B8] hover:border-[#38BDF8] hover:text-[#EEF2F6] cursor-pointer"
                            >
                              <RefreshCw className="h-2.5 w-2.5" />
                              <span>Refresh {hostFileLabel}</span>
                            </button>
                          )}
                        </div>

                        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                          <div>
                            <label className="block text-[11px] text-[#94A3B8]">
                              {mode === 'DSTAR'
                                ? 'Reflector Module'
                                : mode === 'YSF'
                                ? 'YSF Room / ID'
                                : 'Talkgroup / Room #'}
                            </label>
                            <input
                              type="text"
                              value={leg.talkgroup}
                              onChange={(e) =>
                                updateCrossLegDraft(mode, { talkgroup: e.target.value })
                              }
                              placeholder={defaults.tg}
                              className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-2.5 py-1.5 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                            />
                          </div>

                          <div>
                            <label className="block text-[11px] text-[#94A3B8]">Label</label>
                            <input
                              type="text"
                              value={leg.talkgroupLabel}
                              onChange={(e) =>
                                updateCrossLegDraft(mode, { talkgroupLabel: e.target.value })
                              }
                              placeholder={defaults.label}
                              className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-2.5 py-1.5 text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                            />
                          </div>

                          <div>
                            <label className="block text-[11px] text-[#94A3B8]">
                              Filter {hostFileLabel}
                            </label>
                            <input
                              type="text"
                              value={leg.hostFilter}
                              onChange={(e) =>
                                updateCrossLegDraft(mode, { hostFilter: e.target.value })
                              }
                              placeholder={`Search ${hostFileLabel}…`}
                              className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-2.5 py-1.5 text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                            />
                          </div>
                        </div>

                        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                          <div>
                            <label className="block text-[11px] text-[#94A3B8]">
                              {hostFileLabel} Directory ({hostOptions.length} entries)
                            </label>
                            <select
                              value={leg.selectedHostId}
                              onChange={(e) => {
                                const pickedId = e.target.value;
                                const picked = hostOptions.find((h) => h.id === pickedId);
                                if (!picked) {
                                  updateCrossLegDraft(mode, { selectedHostId: '' });
                                  return;
                                }
                                if (mode === 'DMR' || mode === 'STFU') {
                                  updateCrossLegDraft(mode, {
                                    selectedHostId: picked.id,
                                    masterAddress: picked.address || leg.masterAddress,
                                    masterPort: picked.port || defaults.masterPort,
                                  });
                                } else {
                                  updateCrossLegDraft(mode, {
                                    selectedHostId: picked.id,
                                    talkgroup: picked.startupValue || picked.id,
                                    talkgroupLabel: picked.name || picked.id,
                                    ...(picked.address ? { masterAddress: picked.address } : {}),
                                    ...(picked.port ? { masterPort: picked.port } : {}),
                                  });
                                }
                              }}
                              className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-2.5 py-1.5 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                            >
                              <option value="">— Select from {hostFileLabel} —</option>
                              {filteredHosts.map((h) => (
                                <option key={`${mode}-${h.id}-${h.name}`} value={h.id}>
                                  {h.isPrivate ? '* ' : ''}
                                  {h.id} — {h.name}
                                  {h.address ? ` (${h.address}${h.port ? `:${h.port}` : ''})` : ''}
                                  {h.isPrivate ? ' [Private]' : ''}
                                </option>
                              ))}
                            </select>
                          </div>

                          {(mode === 'DMR' || mode === 'STFU') ? (
                            <div>
                              <label className="block text-[11px] text-[#94A3B8]">
                                Master Server Host &amp; Port
                              </label>
                              <div className="mt-1 flex gap-1.5">
                                <input
                                  type="text"
                                  value={leg.masterAddress}
                                  onChange={(e) =>
                                    updateCrossLegDraft(mode, { masterAddress: e.target.value })
                                  }
                                  className="min-w-0 flex-1 rounded-md border border-[#222B38] bg-[#0B0F14] px-2.5 py-1.5 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                                />
                                <input
                                  type="number"
                                  value={leg.masterPort}
                                  onChange={(e) =>
                                    updateCrossLegDraft(mode, {
                                      masterPort: Number(e.target.value) || defaults.masterPort,
                                    })
                                  }
                                  className="w-20 rounded-md border border-[#222B38] bg-[#0B0F14] px-2 py-1.5 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                                />
                              </div>
                            </div>
                          ) : (
                            <div className="flex items-end">
                              <div className="w-full rounded-md border border-[#1E2734] bg-[#0B0F14] px-2.5 py-1.5 font-mono text-[11px] text-[#94A3B8]">
                                Startup target:{' '}
                                <span className="text-[#CBD5E1]">
                                  {leg.talkgroup || defaults.tg}
                                </span>
                                {leg.talkgroupLabel ? ` (${leg.talkgroupLabel})` : ''}
                              </div>
                            </div>
                          )}
                        </div>

                        {mode === 'P25' && (
                          <label className="flex items-center gap-2 pt-1 text-[11px] text-[#CBD5E1] cursor-pointer">
                            <input
                              type="checkbox"
                              checked={leg.p25VoiceEnabled !== false}
                              onChange={(e) =>
                                updateCrossLegDraft(mode, { p25VoiceEnabled: e.target.checked })
                              }
                              className="h-3.5 w-3.5 rounded border-[#334155] bg-[#0B0F14] accent-[#38BDF8] cursor-pointer"
                            />
                            <span>
                              P25Gateway Voice Announcements{' '}
                              <span className="font-mono text-[#38BDF8]">
                                ([Voice] Enabled={leg.p25VoiceEnabled !== false ? '1' : '0'})
                              </span>
                            </span>
                          </label>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {crossModeError && (
              <div className="flex items-start gap-2 rounded-md border border-[#EF4444]/40 bg-[#2A1418] px-3.5 py-2.5 text-xs text-[#FCA5A5]">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#EF4444]" />
                <span>{crossModeError}</span>
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#222B38]">
              <button
                type="button"
                disabled={creatingCrossMode}
                onClick={() => setShowCrossModeModal(false)}
                className="rounded-md border border-[#222B38] bg-[#0B0F14] px-3.5 py-2 text-xs font-medium text-[#CBD5E1] hover:border-[#334155] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={creatingCrossMode || !hasEnoughEndpoints}
                className="inline-flex items-center gap-1.5 rounded-md bg-[#0284C7] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0369A1] disabled:opacity-50 cursor-pointer"
              >
                <Link2 className="h-3.5 w-3.5" />
                <span>
                  {creatingCrossMode
                    ? 'Creating Cross-Mode Bridge…'
                    : `Create Cross-Mode Bridge (${summaryEndpoints.join(' ↔ ') || 'Pick 2+'})`}
                </span>
              </button>
            </div>
          </form>
        </div>
      </div>
    );
  };

  if (!effectiveDraft) {
    return (
      <>
        {renderCreateModal()}
        {renderCrossModeModal()}
        <div className="rounded-md border border-[#222B38] bg-[#11161D] p-8 text-center">
          <h2 className="text-base font-semibold text-[#EEF2F6]">No Analog_Bridge Instances</h2>
          <p className="mt-2 text-sm text-[#94A3B8]">
            Create a single Analog_Bridge instance or bridge multiple digital modes together in one step.
          </p>
          <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
            <select
              value={newInstanceMode}
              onChange={(e) => setNewInstanceMode(e.target.value as DigitalMode)}
              aria-label="Digital mode for first Analog_Bridge instance"
              className="rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
            >
              <option value="STFU">STFU (BrandMeister ODMRTP)</option>
              <option value="DMR">DMR (MMDVM_Bridge)</option>
              <option value="YSF">YSF</option>
              <option value="P25">P25</option>
              <option value="NXDN">NXDN</option>
              <option value="DSTAR">D-STAR</option>
            </select>
            <button
              type="button"
              onClick={openCreateModal}
              className="inline-flex items-center gap-2 rounded-md bg-[#0284C7] px-4 py-2 text-xs font-medium text-white hover:bg-[#0369A1] cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Create First Analog_Bridge Instance</span>
            </button>
            <button
              type="button"
              onClick={openCrossModeModal}
              className="inline-flex items-center gap-2 rounded-md border border-[#38BDF8]/40 bg-[#0F2436] px-4 py-2 text-xs font-medium text-[#7DD3FC] hover:border-[#38BDF8] cursor-pointer"
            >
              <Link2 className="h-3.5 w-3.5" />
              <span>Bridge Multiple Modes</span>
            </button>
          </div>
        </div>
      </>
    );
  }

  const defaultUsrpAudioMode: AnalogAudioMode =
    effectiveDraft.agcEnabled && effectiveDraft.txAudioGain === 0
      ? 'AUDIO_USE_AGC'
      : 'AUDIO_USE_GAIN';
  const usrpAudioMode =
    effectiveDraft.usrpAudioMode === 'AUDIO_BPF'
      ? 'AUDIO_UNITY'
      : effectiveDraft.usrpAudioMode ?? defaultUsrpAudioMode;
  const rawTlvAudioMode = effectiveDraft.tlvAudioMode ?? 'AUDIO_USE_GAIN';
  const tlvAudioMode =
    rawTlvAudioMode === 'AUDIO_BPF'
      ? 'AUDIO_UNITY'
      : rawTlvAudioMode === 'AUDIO_USE_AGC'
      ? 'AUDIO_USE_GAIN'
      : rawTlvAudioMode;

  const enabledCount = bridges.filter((b) => b.enabled).length;
  const disabledCount = bridges.length - enabledCount;

  const handleToggleEnabled = async (bridge: BridgeConfig) => {
    setTogglingId(bridge.id);
    try {
      await onUpdateBridge(bridge.id, { enabled: !bridge.enabled });
    } finally {
      setTogglingId(null);
    }
  };

  const handleStopDisabled = async () => {
    if (!onStopDisabledInstances) return;
    setStoppingDisabled(true);
    try {
      await onStopDisabledInstances();
    } finally {
      setStoppingDisabled(false);
    }
  };

  return (
    <div className="space-y-6">
      {renderCreateModal()}
      {renderCrossModeModal()}
      {/* Multi-Instance Analog_Bridge Directory Bar */}
      <section className="rounded-md border border-[#222B38] bg-[#11161D]">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#222B38] px-5 py-3.5">
          <div>
            <h2 className="text-sm font-semibold text-[#EEF2F6]">
              Multi-Instance Analog_Bridge Profiles ({bridges.length})
              <span className="ml-2 font-mono text-[11px] font-normal text-[#94A3B8]">
                {enabledCount} enabled · {disabledCount} disabled
              </span>
            </h2>
            <p className="text-xs text-[#94A3B8]">
              Each instance stores all configs and logs under{' '}
              <span className="font-mono text-[#CBD5E1]">/opt/dvswitch/instances/&lt;slug&gt;/</span>. Disabling disconnects linked ASL nodes &amp; stops services; deleting removes the associated private ASL node.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={newInstanceMode}
              onChange={(e) => setNewInstanceMode(e.target.value as DigitalMode)}
              aria-label="Digital mode for new Analog_Bridge instance"
              className="rounded-md border border-[#222B38] bg-[#0B0F14] px-2.5 py-1.5 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
            >
              <option value="STFU">STFU (BrandMeister)</option>
              <option value="DMR">DMR (MMDVM)</option>
              <option value="YSF">YSF</option>
              <option value="P25">P25</option>
              <option value="NXDN">NXDN</option>
              <option value="DSTAR">D-STAR</option>
            </select>
            <button
              type="button"
              onClick={openCreateModal}
              className="inline-flex items-center gap-1.5 rounded-md border border-[#222B38] bg-[#181F29] px-3 py-1.5 text-xs font-medium text-[#EEF2F6] hover:border-[#38BDF8] whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Add Analog_Bridge Instance</span>
            </button>
            <button
              type="button"
              onClick={openCrossModeModal}
              className="inline-flex items-center gap-1.5 rounded-md border border-[#38BDF8]/40 bg-[#0F2436] px-3 py-1.5 text-xs font-medium text-[#7DD3FC] hover:border-[#38BDF8] whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Link2 className="h-3.5 w-3.5" />
              <span>Bridge Multiple Modes</span>
            </button>
            {disabledCount > 0 && onStopDisabledInstances && (
              <button
                type="button"
                disabled={stoppingDisabled}
                onClick={() => void handleStopDisabled()}
                className="inline-flex items-center gap-1.5 rounded-md border border-[#F59E0B]/40 bg-[#231A0B] px-3 py-1.5 text-xs font-medium text-[#FDE68A] hover:border-[#F59E0B] disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Square className="h-3 w-3" />
                <span>
                  {stoppingDisabled
                    ? 'Stopping...'
                    : `Stop Disabled (${disabledCount})`}
                </span>
              </button>
            )}
            <button
              type="button"
              disabled={deploying}
              onClick={handleSaveAndDeploy}
              className="inline-flex items-center gap-1.5 rounded-md bg-[#0284C7] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[#0369A1] disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${deploying ? 'animate-spin' : ''}`} />
              <span>{deploying ? 'Deploying...' : 'Save & Reload Without Reinstalling'}</span>
            </button>
          </div>
        </div>

        {/* High-density Instance Table */}
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-[#1E2734] text-[#94A3B8]">
                <th className="px-5 py-2.5 font-medium">Instance &amp; Folder</th>
                <th className="px-4 py-2.5 font-medium">Status</th>
                <th className="px-4 py-2.5 font-medium">Mode</th>
                <th className="px-4 py-2.5 font-medium">AllStarLink Target</th>
                <th className="px-4 py-2.5 font-medium">ASL Node</th>
                <th className="px-4 py-2.5 font-medium">USRP TX / RX</th>
                <th className="px-4 py-2.5 font-medium">TLV RX / TX</th>
                <th className="px-5 py-2.5 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1A222E]">
              {bridges.map((bridge) => {
                const isSelected = bridge.id === effectiveDraft.id;
                const slug = getBridgeInstanceSlug(bridge);
                const displayName = getBridgeDisplayName(bridge);
                const fileName = getAnalogBridgeFileName(bridge);
                const unitName = getAnalogBridgeUnitName(bridge);
                const bridgeLocal = isLocalAslBridge(bridge);
                const isToggling = togglingId === bridge.id;
                const isRenaming = renamingId === bridge.id;
                return (
                  <tr
                    key={bridge.id}
                    onClick={() => !isRenaming && onSelectBridge(bridge.id)}
                    className={`cursor-pointer transition-colors ${
                      isSelected ? 'bg-[#17202D]' : 'hover:bg-[#141B25]'
                    } ${!bridge.enabled ? 'opacity-70' : ''}`}
                  >
                    <td className="px-5 py-2.5">
                      {isRenaming ? (
                        <div
                          className="flex items-center gap-1.5"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <input
                            type="text"
                            autoFocus
                            maxLength={64}
                            value={renameValue}
                            onChange={(e) => setRenameValue(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                void handleCommitRename(bridge);
                              } else if (e.key === 'Escape') {
                                handleCancelRename();
                              }
                            }}
                            placeholder="e.g. YSF to P25"
                            className="w-56 rounded border border-[#38BDF8] bg-[#0B0F14] px-2 py-1 text-xs font-medium text-[#EEF2F6] focus:outline-none"
                          />
                          <button
                            type="button"
                            disabled={renamingSaving}
                            onClick={() => void handleCommitRename(bridge)}
                            title="Save display name"
                            className="inline-flex items-center gap-1 rounded border border-[#22C55E]/50 bg-[#0D2118] px-2 py-1 text-[11px] font-medium text-[#86EFAC] hover:border-[#22C55E] disabled:opacity-50 cursor-pointer"
                          >
                            <Check className="h-3 w-3" />
                            <span>{renamingSaving ? 'Saving...' : 'Save'}</span>
                          </button>
                          <button
                            type="button"
                            disabled={renamingSaving}
                            onClick={handleCancelRename}
                            title="Cancel rename"
                            className="rounded border border-[#222B38] bg-[#0B0F14] p-1 text-[#94A3B8] hover:text-[#EEF2F6] cursor-pointer"
                          >
                            <X className="h-3 w-3" />
                          </button>
                        </div>
                      ) : (
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-semibold text-[#EEF2F6]">{displayName}</span>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleStartRename(bridge);
                            }}
                            title={`Rename "${displayName}"`}
                            aria-label={`Rename ${displayName}`}
                            className="rounded p-0.5 text-[#64748B] hover:bg-[#1E2734] hover:text-[#38BDF8] cursor-pointer"
                          >
                            <Pencil className="h-3 w-3" />
                          </button>
                          {(bridge.crossModeGroupId || bridge.endpointType === 'Cross-Mode Bridge') && (
                            <span className="inline-flex items-center gap-1 rounded border border-[#38BDF8]/30 bg-[#0F2436] px-1.5 py-0.5 font-mono text-[10px] text-[#7DD3FC]">
                              <Link2 className="h-2.5 w-2.5" />
                              <span>
                                {bridge.crossModeLinkType === 'direct-usrp'
                                  ? 'Cross-Mode · Direct USRP'
                                  : bridge.crossModeHubNode
                                  ? `Cross-Mode · Perm *813 → ${bridge.crossModeHubNode}${
                                      bridge.crossModeRemoteAslNode
                                        ? ` → ${bridge.crossModeRemoteAslNode}`
                                        : ''
                                    }`
                                  : 'Cross-Mode'}
                              </span>
                            </span>
                          )}
                        </div>
                      )}
                      <div className="font-mono text-[11px] text-[#64748B]">
                        Analog_Bridge-{slug} · {getBridgeInstanceDir(slug)}/{fileName} · {unitName}
                        {bridge.crossModeGroupName ? ` · ${bridge.crossModeGroupName}` : ''}
                      </div>
                    </td>
                    <td className="px-4 py-2.5 font-mono whitespace-nowrap">
                      {bridge.enabled ? (
                        <span className="inline-flex items-center gap-1.5 text-[#22C55E]">
                          <span className="h-1.5 w-1.5 rounded-full bg-[#22C55E]" />
                          Enabled
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 text-[#94A3B8]">
                          <span className="h-1.5 w-1.5 rounded-full bg-[#64748B]" />
                          Disabled (Stopped)
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-[#38BDF8]">{bridge.mode}</td>
                    <td className="px-4 py-2.5 font-mono">
                      {bridge.crossModeLinkType === 'direct-usrp' ? (
                        <span className="text-[#7DD3FC]">Direct USRP · 127.0.0.1</span>
                      ) : bridgeLocal ? (
                        <span className="text-[#22C55E]">Local ASL3 · 127.0.0.1</span>
                      ) : (
                        <span className="text-[#CBD5E1]">Remote · {bridge.usrpHost}</span>
                      )}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-[#EEF2F6] tabular-nums">
                      {bridge.crossModeLinkType === 'direct-usrp'
                        ? 'Direct USRP'
                        : bridge.aslNodeNumber?.trim() || '1999'}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-[#CBD5E1] tabular-nums">
                      {bridge.usrpTxPort} / {bridge.usrpRxPort}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-[#94A3B8] tabular-nums">
                      {bridge.tlvRxPort} / {bridge.tlvTxPort}
                    </td>
                    <td
                      className="px-5 py-2.5 text-right whitespace-nowrap"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleStartRename(bridge)}
                          title={`Rename ${displayName}`}
                          aria-label={`Rename ${displayName}`}
                          className="rounded border border-[#222B38] bg-[#0B0F14] p-1 text-[#94A3B8] hover:border-[#38BDF8] hover:text-[#38BDF8] cursor-pointer"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={isToggling}
                          onClick={() => void handleToggleEnabled(bridge)}
                          title={
                            bridge.enabled
                              ? `Disable ${displayName} and stop its services`
                              : `Enable ${displayName} and start its services`
                          }
                          className={`inline-flex items-center gap-1 rounded border px-2.5 py-1 text-[11px] font-medium disabled:opacity-50 cursor-pointer ${
                            bridge.enabled
                              ? 'border-[#F59E0B]/40 bg-[#231A0B] text-[#FDE68A] hover:border-[#F59E0B]'
                              : 'border-[#22C55E]/40 bg-[#0D2118] text-[#86EFAC] hover:border-[#22C55E]'
                          }`}
                        >
                          {bridge.enabled ? (
                            <>
                              <PowerOff className="h-3 w-3" />
                              <span>{isToggling ? 'Stopping...' : 'Disable'}</span>
                            </>
                          ) : (
                            <>
                              <Power className="h-3 w-3" />
                              <span>{isToggling ? 'Starting...' : 'Enable'}</span>
                            </>
                          )}
                        </button>
                        {confirmDeleteId === bridge.id ? (
                          <>
                            <button
                              type="button"
                              disabled={deletingId === bridge.id}
                              onClick={() => void handleConfirmDelete(bridge.id)}
                              className="rounded border border-[#DC2626] bg-[#7F1D1D] px-2 py-1 text-[11px] font-medium text-[#FEE2E2] hover:bg-[#991B1B] disabled:opacity-50 cursor-pointer"
                            >
                              {deletingId === bridge.id ? 'Deleting...' : 'Confirm Delete'}
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="rounded border border-[#222B38] bg-[#0B0F14] px-2 py-1 text-[11px] text-[#94A3B8] hover:text-[#EEF2F6] cursor-pointer"
                            >
                              Cancel
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(bridge.id)}
                            aria-label={`Delete ${displayName} and stop its service`}
                            title={`Delete ${displayName} and stop/remove its services`}
                            className="rounded border border-[#222B38] bg-[#0B0F14] p-1 text-[#94A3B8] hover:border-[#EF4444] hover:text-[#EF4444] cursor-pointer"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* Live Deploy Confirmation Banner */}
      {deployReport && (
        <div className="rounded-md border border-[#16A34A]/40 bg-[#0D2118] px-4 py-3 text-xs text-[#BBF7D0]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold text-[#DCFCE7]">
              Configs Saved & Reloaded Without Reinstalling ({deployReport.writtenFiles.length} files written to {deployReport.targetDir})
            </span>
            <span className="font-mono text-[11px] text-[#86EFAC]">
              Reloaded: {deployReport.restartedServices.join(', ')}
            </span>
          </div>
          {deployReport.warnings.length > 0 && (
            <div className="mt-1 font-mono text-[11px] text-[#FDE68A]">
              {deployReport.warnings.join(' · ')}
            </div>
          )}
        </div>
      )}

      {/* Multi-Instance Port Conflict Alert */}
      {conflicts.length > 0 && (
        <div
          role="alert"
          className="flex items-start gap-3 rounded-md border border-[#DC2626]/50 bg-[#261114] px-4 py-3 text-xs text-[#FCA5A5]"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#EF4444]" />
          <div>
            <div className="font-semibold text-[#FEE2E2]">
              Port Collision Across Analog_Bridge Instances
            </div>
            <ul className="mt-1 space-y-0.5 font-mono">
              {conflicts.map((conflict) => (
                <li key={conflict.port}>
                  UDP {conflict.port}:{' '}
                  {conflict.usages.map((u) => `${u.bridgeName} (${u.role})`).join(' collides with ')}
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}

      {/* USRP Port Crossover Overview */}
      <section className="rounded-md border border-[#222B38] bg-[#11161D] p-5">
        <div className="flex flex-wrap items-baseline justify-between gap-3">
          <div className="flex items-center gap-2">
            {isLocalTarget ? (
              <Server className="h-4 w-4 text-[#22C55E]" />
            ) : (
              <Globe className="h-4 w-4 text-[#38BDF8]" />
            )}
            <h3 className="text-sm font-semibold text-[#EEF2F6]">
              {getBridgeDisplayName(effectiveDraft)}{' '}
              <span className="font-mono text-xs font-normal text-[#94A3B8]">
                ({instanceFileName})
              </span>{' '}
              · USRP Routing Topology
            </h3>
          </div>
          <span className="font-mono text-xs tabular-nums">
            <span
              className={
                effectiveDraft.crossModeLinkType === 'direct-usrp'
                  ? 'text-[#7DD3FC]'
                  : isLocalTarget
                  ? 'text-[#22C55E]'
                  : 'text-[#38BDF8]'
              }
            >
              {effectiveDraft.crossModeLinkType === 'direct-usrp'
                ? 'Direct USRP Cross-Mode Loopback'
                : isLocalTarget
                ? 'Local AllStarLink 3 (asterisk.service)'
                : 'Remote AllStarLink Server'}
            </span>
            <span className="mx-2 text-[#475569]">·</span>
            <span className="text-[#94A3B8]">{instanceUnitName}</span>
          </span>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-7 items-center rounded-md border border-[#1E2734] bg-[#0D1219] p-4">
          <div className="md:col-span-2">
            <div className="text-xs text-[#94A3B8]">Debian 13 Instance ({effectiveDraft.mode})</div>
            <div className="mt-1 font-mono text-xs font-semibold text-[#EEF2F6]">
              {isLocalTarget || effectiveDraft.crossModeLinkType === 'direct-usrp'
                ? '127.0.0.1 (Local Loopback)'
                : effectiveDraft.dvswitchPublicIp?.trim() || '<DEBIAN13_DVSWITCH_IP>'}
            </div>
            <div className="mt-0.5 font-mono text-[11px] text-[#64748B] tabular-nums">
              RX UDP {effectiveDraft.usrpRxPort} · TX UDP {effectiveDraft.usrpTxPort}
            </div>
          </div>

          <div className="md:col-span-3 flex flex-col items-center justify-center text-center font-mono text-[11px] tabular-nums">
            <div className="text-[#38BDF8]">
              TX PCM → {isLocalTarget || effectiveDraft.crossModeLinkType === 'direct-usrp' ? '127.0.0.1' : effectiveDraft.usrpHost}:{effectiveDraft.usrpTxPort}
            </div>
            <div className="my-1 text-[#475569]">USRP 8kHz Signed Linear PCM (UDP)</div>
            <div className="text-[#22C55E]">
              ← RX PCM on :{effectiveDraft.usrpRxPort} from {isLocalTarget || effectiveDraft.crossModeLinkType === 'direct-usrp' ? '127.0.0.1' : effectiveDraft.usrpHost}
            </div>
          </div>

          <div className="md:col-span-2 md:text-right">
            {effectiveDraft.crossModeLinkType === 'direct-usrp' ? (
              <>
                <div className="text-xs text-[#94A3B8]">Paired Cross-Mode Peer</div>
                <div className="mt-1 font-mono text-xs font-semibold text-[#7DD3FC]">
                  127.0.0.1 · Direct USRP
                </div>
                <div className="mt-0.5 font-mono text-[11px] text-[#64748B] tabular-nums">
                  Peer TX {effectiveDraft.usrpRxPort} ↔ Peer RX {effectiveDraft.usrpTxPort}
                </div>
              </>
            ) : (
              <>
                <div className="text-xs text-[#94A3B8]">
                  {isLocalTarget ? 'Local ASL3' : 'Remote AllStarLink'} (Node {effectiveDraft.aslNodeNumber?.trim() || '1999'})
                </div>
                <div className="mt-1 font-mono text-xs font-semibold text-[#EEF2F6]">
                  {isLocalTarget ? '127.0.0.1 · asterisk.service' : effectiveDraft.usrpHost}
                </div>
                <div className="mt-0.5 font-mono text-[11px] text-[#64748B] tabular-nums">
                  rxchannel = USRP/{isLocalTarget ? '127.0.0.1' : effectiveDraft.dvswitchPublicIp?.trim() || '<IP>'}:{effectiveDraft.usrpRxPort}:{effectiveDraft.usrpTxPort}
                </div>
              </>
            )}
          </div>
        </div>
      </section>

      {/* Sectioned Analog_Bridge.ini Editor */}
      <form onSubmit={handleSave} className="space-y-5">
          {/* Instance Identity & [USRP] AllStarLink Target Section */}
          <section className="rounded-md border border-[#222B38] bg-[#11161D] p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#1E2734] pb-3.5">
              <div>
                <h3 className="text-sm font-semibold text-[#EEF2F6]">
                  [USRP] AllStarLink Connection
                </h3>
                <p className="text-xs text-[#94A3B8]">
                  Choose local AllStarLink 3 (asterisk.service) or a remote AllStarLink server per instance
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={togglingId === effectiveDraft.id}
                  onClick={() => void handleToggleEnabled(effectiveDraft)}
                  className={`inline-flex items-center gap-1.5 rounded-md border px-3 py-2 text-xs font-medium disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer ${
                    effectiveDraft.enabled
                      ? 'border-[#F59E0B]/40 bg-[#231A0B] text-[#FDE68A] hover:border-[#F59E0B]'
                      : 'border-[#22C55E]/40 bg-[#0D2118] text-[#86EFAC] hover:border-[#22C55E]'
                  }`}
                >
                  {effectiveDraft.enabled ? (
                    <>
                      <PowerOff className="h-3.5 w-3.5" />
                      <span>
                        {togglingId === effectiveDraft.id
                          ? 'Stopping...'
                          : 'Disable Instance'}
                      </span>
                    </>
                  ) : (
                    <>
                      <Power className="h-3.5 w-3.5" />
                      <span>
                        {togglingId === effectiveDraft.id
                          ? 'Starting...'
                          : 'Enable Instance'}
                      </span>
                    </>
                  )}
                </button>
                {confirmDeleteId === effectiveDraft.id ? (
                  <>
                    <button
                      type="button"
                      disabled={deletingId === effectiveDraft.id}
                      onClick={() => void handleConfirmDelete(effectiveDraft.id)}
                      className="inline-flex items-center gap-1.5 rounded-md border border-[#DC2626] bg-[#7F1D1D] px-3 py-2 text-xs font-medium text-[#FEE2E2] hover:bg-[#991B1B] disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      <span>
                        {deletingId === effectiveDraft.id
                          ? 'Stopping & Removing...'
                          : `Confirm Delete Analog_Bridge-${getBridgeInstanceSlug(effectiveDraft)}`}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(null)}
                      className="rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 text-xs font-medium text-[#94A3B8] hover:text-[#EEF2F6] whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      Cancel
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteId(effectiveDraft.id)}
                    className="inline-flex items-center gap-1.5 rounded-md border border-[#222B38] bg-[#181F29] px-3 py-2 text-xs font-medium text-[#FCA5A5] hover:border-[#EF4444] hover:text-[#FEE2E2] whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    <span>Delete Instance</span>
                  </button>
                )}
                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex items-center gap-1.5 rounded-md bg-[#0284C7] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#0369A1] disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Save className="h-3.5 w-3.5" />
                  <span>{saving ? 'Saving...' : 'Save Instance'}</span>
                </button>
              </div>
            </div>

            {!effectiveDraft.enabled && (
              <div className="rounded-md border border-[#F59E0B]/40 bg-[#231A0B] px-3.5 py-2.5 text-xs text-[#FDE68A]">
                <span className="font-mono font-semibold">
                  Analog_Bridge-{getBridgeInstanceSlug(effectiveDraft)}
                </span>{' '}
                is currently disabled and its managed systemd services are stopped. Click{' '}
                <strong>Enable Instance</strong> to start it again.
              </div>
            )}

            {/* Local vs Remote AllStarLink Target Selector (hidden for Direct USRP cross-mode peers) */}
            {effectiveDraft.crossModeLinkType === 'direct-usrp' ? (
              <div className="flex items-start gap-2.5 rounded-md border border-[#38BDF8]/35 bg-[#0C2438]/40 px-3.5 py-2.5 text-xs text-[#BAE6FD]">
                <Link2 className="mt-0.5 h-4 w-4 shrink-0 text-[#38BDF8]" />
                <div>
                  <div className="font-semibold text-[#EEF2F6]">
                    Direct USRP Cross-Mode Bridge ({effectiveDraft.crossModeGroupName || 'Paired Peer'})
                  </div>
                  <div className="mt-0.5 text-[11px] text-[#94A3B8]">
                    Routes 8 kHz USRP audio directly to its paired <span className="font-mono text-[#CBD5E1]">Analog_Bridge</span> over <span className="font-mono text-[#CBD5E1]">127.0.0.1</span> without using an AllStarLink node.
                  </div>
                </div>
              </div>
            ) : (
              <>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <button
                    type="button"
                    onClick={() => handleSetTargetMode('local')}
                    className={`flex items-start gap-2.5 rounded-md border p-3 text-left transition-colors cursor-pointer ${
                      isLocalTarget
                        ? 'border-[#22C55E] bg-[#0D2118]/70'
                        : 'border-[#222B38] bg-[#0B0F14] hover:border-[#334155]'
                    }`}
                  >
                    <Server
                      className={`mt-0.5 h-4 w-4 shrink-0 ${
                        isLocalTarget ? 'text-[#22C55E]' : 'text-[#64748B]'
                      }`}
                    />
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-[#EEF2F6]">
                        Local AllStarLink 3 Service
                      </div>
                      <div className="mt-0.5 text-[11px] text-[#94A3B8]">
                        Loopback USRP on 127.0.0.1 to local asterisk.service
                      </div>
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleSetTargetMode('remote')}
                    className={`flex items-start gap-2.5 rounded-md border p-3 text-left transition-colors cursor-pointer ${
                      !isLocalTarget
                        ? 'border-[#38BDF8] bg-[#0C2438]/60'
                        : 'border-[#222B38] bg-[#0B0F14] hover:border-[#334155]'
                    }`}
                  >
                    <Globe
                      className={`mt-0.5 h-4 w-4 shrink-0 ${
                        !isLocalTarget ? 'text-[#38BDF8]' : 'text-[#64748B]'
                      }`}
                    />
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-[#EEF2F6]">
                        Remote AllStarLink Server
                      </div>
                      <div className="mt-0.5 text-[11px] text-[#94A3B8]">
                        Route USRP over LAN/VPN/WAN to an external ASL node
                      </div>
                    </div>
                  </button>
                </div>

                {isLocalTarget && !localAslEnabled && (
                  <div className="rounded-md border border-[#F59E0B]/40 bg-[#231A0B] px-3.5 py-2.5 text-xs text-[#FDE68A]">
                    Local AllStarLink 3 installation is currently disabled in the Systems Installer tab. Enable it there to install <span className="font-mono">asl3</span> and auto-deploy <span className="font-mono">/etc/asterisk/rpt.d/dvswitch-usrp.conf</span>.
                  </div>
                )}
              </>
            )}

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div>
                <label className="block text-xs text-[#94A3B8]">
                  Display Name <span className="text-[#64748B]">(Shown in Sidebar &amp; Monitors)</span>
                </label>
                <input
                  type="text"
                  maxLength={64}
                  value={effectiveDraft.name}
                  onChange={(e) => setDraft({ ...effectiveDraft, name: e.target.value })}
                  placeholder="e.g. YSF to P25"
                  className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                />
                <p className="mt-1 text-[11px] text-[#64748B]">
                  Safe to rename anytime without restarting services.
                </p>
              </div>
              <div>
                <label className="block text-xs text-[#94A3B8]">Digital Mode</label>
                <select
                  value={effectiveDraft.mode}
                  onChange={(e) => {
                    const mode = e.target.value as DigitalMode;
                    const modeDefaults = MODE_PORT_DEFAULTS[mode];
                    const { tlvRxPort, tlvTxPort } = generateFreeTlvPorts(mode, effectiveDraft.id);
                    const prevPrefix = `${effectiveDraft.mode.toLowerCase()}_`;
                    const currSlug = effectiveDraft.instanceSlug?.trim() || '';
                    const nextSlug =
                      currSlug && currSlug.toLowerCase().startsWith(prevPrefix)
                        ? `${mode.toLowerCase()}_${currSlug.slice(prevPrefix.length)}`
                        : effectiveDraft.instanceSlug;
                    setReflectorFilter('');
                    setCustomBmMode(false);
                    const nextMasterAddress =
                      mode === 'STFU'
                        ? !effectiveDraft.masterAddress?.trim() ||
                          effectiveDraft.masterAddress.trim() === '127.0.0.1'
                          ? '3102.repeater.net'
                          : effectiveDraft.masterAddress
                              .trim()
                              .replace(/\.master\.brandmeister\.network$/i, '.repeater.net')
                        : mode === 'DMR'
                        ? !effectiveDraft.masterAddress?.trim() ||
                          effectiveDraft.masterAddress.trim() === '127.0.0.1'
                          ? '3102.master.brandmeister.network'
                          : effectiveDraft.masterAddress
                              .trim()
                              .replace(/\.repeater\.net$/i, '.master.brandmeister.network')
                        : '127.0.0.1';
                    setDraft({
                      ...effectiveDraft,
                      mode,
                      instanceSlug: nextSlug,
                      ambeMode: mode === 'YSF' ? 'YSFN' : mode,
                      masterAddress: nextMasterAddress,
                      masterPort: modeDefaults.masterPort,
                      talkgroup:
                        (effectiveDraft.mode === 'DMR' && mode === 'STFU') ||
                        (effectiveDraft.mode === 'STFU' && mode === 'DMR')
                          ? effectiveDraft.talkgroup || modeDefaults.tg
                          : modeDefaults.tg,
                      talkgroupLabel:
                        (effectiveDraft.mode === 'DMR' && mode === 'STFU') ||
                        (effectiveDraft.mode === 'STFU' && mode === 'DMR')
                          ? effectiveDraft.talkgroupLabel || modeDefaults.label
                          : modeDefaults.label,
                      tlvRxPort,
                      tlvTxPort,
                    });
                  }}
                  className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-2.5 py-2 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                >
                  <option value="STFU">STFU (BrandMeister ODMRTP)</option>
                  <option value="DMR">DMR (MMDVM_Bridge)</option>
                  <option value="YSF">YSF</option>
                  <option value="P25">P25</option>
                  <option value="NXDN">NXDN</option>
                  <option value="DSTAR">D-STAR</option>
                </select>
              </div>
              <div>
                <label className="block text-xs text-[#94A3B8]">
                  Instance Folder Slug <span className="text-[#64748B]">(Service / INI ID)</span>
                </label>
                <input
                  type="text"
                  value={effectiveDraft.instanceSlug ?? getBridgeInstanceSlug(effectiveDraft)}
                  onChange={(e) =>
                    setDraft({
                      ...effectiveDraft,
                      instanceSlug: e.target.value.toLowerCase().replace(/[^a-z0-9_-]+/g, '_'),
                    })
                  }
                  placeholder="dmr_1001"
                  className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                />
                <p className="mt-1 text-[11px] text-[#64748B]">
                  Controls <span className="font-mono">/opt/dvswitch/instances/&lt;slug&gt;</span> &amp; systemd unit name.
                </p>
              </div>
            </div>

            {/* BrandMeister DMR Server & Password (Shown ONLY when Digital Mode === DMR) */}
            {effectiveDraft.mode === 'DMR' && (() => {
              const currentAddr = (effectiveDraft.masterAddress ?? '').trim();
              const matchedBm = bmServers.find(
                (s) => s.address.toLowerCase() === currentAddr.toLowerCase()
              );
              const showCustomInputs = customBmMode || (!matchedBm && Boolean(currentAddr));
              const bmSelectValue = showCustomInputs
                ? '__custom__'
                : matchedBm?.address ?? '3102.master.brandmeister.network';

              return (
                <div className="rounded-md border border-[#38BDF8]/30 bg-[#0D141D] p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="text-xs font-semibold text-[#EEF2F6]">
                        BrandMeister DMR Network (<span className="font-mono text-[#38BDF8]">MMDVM_Bridge.ini [DMR Network]</span>)
                      </div>
                      <div className="text-[11px] text-[#94A3B8]">
                        Select your BrandMeister master server and enter your SelfCare Hotspot Security password for this DMR bridge
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={loadingBmServers}
                      onClick={() => void loadBmServers(true)}
                      className="inline-flex items-center gap-1.5 rounded-md border border-[#222B38] bg-[#181F29] px-2.5 py-1 text-[11px] font-medium text-[#CBD5E1] hover:border-[#38BDF8] disabled:opacity-50 cursor-pointer"
                    >
                      <RefreshCw className={`h-3 w-3 ${loadingBmServers ? 'animate-spin' : ''}`} />
                      <span>
                        {loadingBmServers
                          ? 'Refreshing...'
                          : `Refresh BM Servers (${bmServers.length})`}
                      </span>
                    </button>
                  </div>

                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                    <div>
                      <label htmlFor="bm-server-select" className="block text-xs text-[#94A3B8]">
                        BrandMeister Server (<span className="font-mono text-[#CBD5E1]">Address=</span>)
                      </label>
                      <select
                        id="bm-server-select"
                        value={bmSelectValue}
                        onChange={(e) => {
                          const val = e.target.value;
                          if (val === '__custom__') {
                            setCustomBmMode(true);
                            return;
                          }
                          setCustomBmMode(false);
                          const picked = bmServers.find((s) => s.address === val);
                          setDraft({
                            ...effectiveDraft,
                            masterAddress: val,
                            masterPort: picked?.port ?? 62031,
                          });
                        }}
                        className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-2.5 py-2 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                      >
                        {bmServers.map((s) => (
                          <option key={`${s.id}-${s.address}`} value={s.address}>
                            {s.name} — {s.address}:{s.port}
                          </option>
                        ))}
                        <option value="__custom__">Custom DMR Master Server...</option>
                      </select>

                      {showCustomInputs && (
                        <div className="mt-2 grid grid-cols-3 gap-2">
                          <div className="col-span-2">
                            <input
                              type="text"
                              value={effectiveDraft.masterAddress}
                              onChange={(e) =>
                                setDraft({
                                  ...effectiveDraft,
                                  masterAddress: e.target.value.replace(/[\r\n\s]/g, ''),
                                })
                              }
                              placeholder="3102.master.brandmeister.network"
                              className="w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-2.5 py-1.5 font-mono text-xs text-[#EEF2F6] placeholder-[#64748B] focus:border-[#38BDF8] focus:outline-none"
                            />
                          </div>
                          <div>
                            <input
                              type="number"
                              min={1}
                              max={65535}
                              value={effectiveDraft.masterPort}
                              onChange={(e) =>
                                setDraft({
                                  ...effectiveDraft,
                                  masterPort: Number(e.target.value) || 62031,
                                })
                              }
                              placeholder="62031"
                              className="w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-2.5 py-1.5 font-mono text-xs text-[#EEF2F6] placeholder-[#64748B] focus:border-[#38BDF8] focus:outline-none"
                            />
                          </div>
                        </div>
                      )}
                    </div>

                    <div>
                      <label htmlFor="bridge-bm-password" className="block text-xs text-[#94A3B8]">
                        BrandMeister Password (<span className="font-mono text-[#CBD5E1]">Password=</span>)
                      </label>
                      <div className="relative mt-1.5">
                        <input
                          id="bridge-bm-password"
                          type={showBmPassword ? 'text' : 'password'}
                          autoComplete="new-password"
                          value={effectiveDraft.masterPassword ?? ''}
                          onChange={(e) =>
                            setDraft({
                              ...effectiveDraft,
                              masterPassword: e.target.value.replace(/[\r\n]/g, '').slice(0, 128),
                            })
                          }
                          placeholder="SelfCare Hotspot Security password"
                          className="w-full rounded-md border border-[#222B38] bg-[#0B0F14] py-2 pl-3 pr-9 font-mono text-xs text-[#EEF2F6] placeholder-[#64748B] focus:border-[#38BDF8] focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => setShowBmPassword((prev) => !prev)}
                          aria-label={showBmPassword ? 'Hide BrandMeister password' : 'Show BrandMeister password'}
                          className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#94A3B8] hover:text-[#EEF2F6] cursor-pointer"
                        >
                          {showBmPassword ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                        </button>
                      </div>
                      <p className="mt-1 text-[11px] text-[#64748B]">
                        Written to <span className="font-mono text-[#94A3B8]">[DMR Network] Password=</span>. Leave blank for <span className="font-mono">passw0rd</span>.
                      </p>
                    </div>

                    <div>
                      <label htmlFor="bridge-bm-node-suffix" className="block text-xs text-[#94A3B8]">
                        Node Suffix (<span className="font-mono text-[#CBD5E1]">ESSID 01–99</span>)
                      </label>
                      <div className="mt-1.5 flex items-center gap-2">
                        <input
                          id="bridge-bm-node-suffix"
                          type="text"
                          inputMode="numeric"
                          maxLength={2}
                          value={effectiveDraft.repeaterSuffixOverride ?? ''}
                          placeholder={station.repeaterSuffix || '01'}
                          onChange={(e) =>
                            setDraft({
                              ...effectiveDraft,
                              repeaterSuffixOverride:
                                e.target.value.replace(/\D/g, '').slice(0, 2) || undefined,
                            })
                          }
                          className="w-20 rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] placeholder-[#64748B] tabular-nums focus:border-[#38BDF8] focus:outline-none"
                        />
                        <div className="flex-1 rounded-md border border-[#1E2734] bg-[#0B0F14] px-2.5 py-2 font-mono text-xs text-[#38BDF8] tabular-nums">
                          Id={(effectiveDraft.dmrIdOverride || station.dmrId || '1234567').replace(/\D/g, '').slice(0, 7)}
                          {(effectiveDraft.repeaterSuffixOverride || station.repeaterSuffix || '01').padStart(2, '0')}
                        </div>
                      </div>
                      <p className="mt-1 text-[11px] text-[#64748B]">
                        Must be unique per BrandMeister connection (blank uses Station ID suffix <span className="font-mono text-[#94A3B8]">{station.repeaterSuffix || '01'}</span>).
                      </p>
                    </div>
                  </div>

                  {(() => {
                    const freqs = resolveBridgeFrequencies(effectiveDraft, station);
                    const freqMhz = (freqs.rxFrequency / 1_000_000).toFixed(4);
                    return (
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[#1E2734] bg-[#0B0F14] px-3 py-2">
                        <div className="text-[11px] text-[#94A3B8]">
                          Instance Frequency (<span className="font-mono text-[#CBD5E1]">[Info] RXFrequency / TXFrequency</span>):{' '}
                          <span className="font-mono font-semibold text-[#38BDF8] tabular-nums">
                            {freqMhz} MHz
                          </span>{' '}
                          <span className="text-[#64748B]">(unique per slug · 144–148 / 222–225 / 430–449 MHz)</span>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            const used = new Set<number>(
                              bridges
                                .filter((b) => b.id !== effectiveDraft.id)
                                .map((b) => resolveBridgeFrequencies(b, station).rxFrequency)
                            );
                            used.add(freqs.rxFrequency);
                            const nextFreq = pickRandomBridgeFrequencyHz(used);
                            setDraft({
                              ...effectiveDraft,
                              rxFrequency: nextFreq,
                              txFrequency: nextFreq,
                            });
                          }}
                          className="inline-flex items-center gap-1.5 rounded-md border border-[#222B38] bg-[#181F29] px-2.5 py-1 text-[11px] font-medium text-[#CBD5E1] hover:border-[#38BDF8] cursor-pointer"
                        >
                          <Shuffle className="h-3 w-3" />
                          <span>Randomize Freq</span>
                        </button>
                      </div>
                    );
                  })()}

                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[#10B981]/30 bg-[#0A1914] px-3 py-2">
                    <div className="text-[11px] text-[#A7F3D0]">
                      Connecting to BrandMeister worldwide TGs (like TG 91)? BrandMeister restricts high-traffic TGs on <span className="font-mono">MMDVM_Bridge</span> — use <span className="font-semibold text-[#EEF2F6]">STFU (ODMRTP · Port 54006)</span> for silent TG subscription, mid-QSO switching, and no ESSID.
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        const { tlvRxPort, tlvTxPort } = generateFreeTlvPorts('STFU', effectiveDraft.id);
                        const currSlug = effectiveDraft.instanceSlug?.trim() || '';
                        const nextSlug = currSlug.toLowerCase().startsWith('dmr_')
                          ? `stfu_${currSlug.slice(4)}`
                          : effectiveDraft.instanceSlug;
                        const nextAddr = (effectiveDraft.masterAddress || '3102.repeater.net')
                          .trim()
                          .replace(/\.master\.brandmeister\.network$/i, '.repeater.net');
                        setCustomBmMode(false);
                        setDraft({
                          ...effectiveDraft,
                          mode: 'STFU',
                          ambeMode: 'STFU',
                          instanceSlug: nextSlug,
                          masterAddress: nextAddr || '3102.repeater.net',
                          masterPort: 54006,
                          tlvRxPort,
                          tlvTxPort,
                          logLevel: 3,
                        });
                      }}
                      className="inline-flex items-center gap-1.5 rounded-md border border-[#10B981]/50 bg-[#064E3B] px-2.5 py-1 text-[11px] font-medium text-[#ECFDF5] hover:bg-[#047857] cursor-pointer"
                    >
                      <span>Switch to STFU (ODMRTP)</span>
                    </button>
                  </div>
                </div>
              );
            })()}

            {/* BrandMeister STFU ODMRTP Network (Shown ONLY when Digital Mode === STFU) */}
            {effectiveDraft.mode === 'STFU' && (() => {
              const currentAddr = (effectiveDraft.masterAddress ?? '').trim();
              const matchedStfu = STFU_BM_SERVERS.find(
                (s) => s.address.toLowerCase() === currentAddr.toLowerCase()
              );
              const showCustomInputs = customBmMode || (!matchedStfu && Boolean(currentAddr));
              const stfuSelectValue = showCustomInputs
                ? '__custom__'
                : matchedStfu?.address ?? '3102.repeater.net';
              const cleanUserId = (effectiveDraft.dmrIdOverride || station.dmrId || '1234567')
                .replace(/\D/g, '')
                .slice(0, 7);
              const defaultAlias = `${(effectiveDraft.callsignOverride || station.callsign || 'N0CALL').toUpperCase()}${
                station.location ? ` ${station.location}` : ''
              }`.slice(0, 27);

              return (
                <div className="rounded-md border border-[#10B981]/35 bg-[#0A1714] p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="text-xs font-semibold text-[#EEF2F6]">
                        BrandMeister STFU — Open DMR Terminal Protocol (
                        <span className="font-mono text-[#34D399]">DVSwitch.ini [STFU]</span>)
                      </div>
                      <div className="text-[11px] text-[#94A3B8]">
                        Connects directly via BrandMeister ODMRTP (port 54006) — silent TG subscription, instant mid-QSO switching, no TG 4000 unlink, and no ESSID required.
                      </div>
                    </div>
                    <span className="rounded border border-[#10B981]/40 bg-[#064E3B]/60 px-2 py-0.5 font-mono text-[10px] text-[#6EE7B7]">
                      stfu@{getBridgeInstanceSlug(effectiveDraft)}.service · TLV {effectiveDraft.tlvRxPort}/{effectiveDraft.tlvTxPort}
                    </span>
                  </div>

                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                    <div>
                      <label htmlFor="stfu-server-select" className="block text-xs text-[#94A3B8]">
                        BrandMeister Master (<span className="font-mono text-[#CBD5E1]">BMAddress=</span>)
                      </label>
                      <select
                        id="stfu-server-select"
                        value={stfuSelectValue}
                        onChange={(e) => {
                          const val = e.target.value;
                          if (val === '__custom__') {
                            setCustomBmMode(true);
                            return;
                          }
                          setCustomBmMode(false);
                          const picked = STFU_BM_SERVERS.find((s) => s.address === val);
                          setDraft({
                            ...effectiveDraft,
                            masterAddress: val,
                            masterPort: picked?.port ?? 54006,
                          });
                        }}
                        className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-2.5 py-2 font-mono text-xs text-[#EEF2F6] focus:border-[#10B981] focus:outline-none"
                      >
                        {STFU_BM_SERVERS.map((s) => (
                          <option key={s.address} value={s.address}>
                            {s.name} — {s.address}:{s.port}
                          </option>
                        ))}
                        <option value="__custom__">Custom BrandMeister ODMRTP Host...</option>
                      </select>

                      {showCustomInputs && (
                        <div className="mt-2 grid grid-cols-3 gap-2">
                          <div className="col-span-2">
                            <input
                              type="text"
                              value={effectiveDraft.masterAddress}
                              onChange={(e) =>
                                setDraft({
                                  ...effectiveDraft,
                                  masterAddress: e.target.value.replace(/[\r\n\s]/g, ''),
                                })
                              }
                              placeholder="3102.repeater.net"
                              className="w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-2.5 py-1.5 font-mono text-xs text-[#EEF2F6] placeholder-[#64748B] focus:border-[#10B981] focus:outline-none"
                            />
                          </div>
                          <div>
                            <input
                              type="number"
                              min={1}
                              max={65535}
                              value={effectiveDraft.masterPort || 54006}
                              onChange={(e) =>
                                setDraft({
                                  ...effectiveDraft,
                                  masterPort: Number(e.target.value) || 54006,
                                })
                              }
                              placeholder="54006"
                              className="w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-2.5 py-1.5 font-mono text-xs text-[#EEF2F6] placeholder-[#64748B] focus:border-[#10B981] focus:outline-none"
                            />
                          </div>
                        </div>
                      )}
                    </div>

                    <div>
                      <label htmlFor="stfu-bm-password" className="block text-xs text-[#94A3B8]">
                        BrandMeister Password (<span className="font-mono text-[#CBD5E1]">BMPassword=</span>)
                      </label>
                      <div className="relative mt-1.5">
                        <input
                          id="stfu-bm-password"
                          type={showBmPassword ? 'text' : 'password'}
                          autoComplete="new-password"
                          value={effectiveDraft.masterPassword ?? ''}
                          onChange={(e) =>
                            setDraft({
                              ...effectiveDraft,
                              masterPassword: e.target.value.replace(/[\r\n]/g, '').slice(0, 128),
                            })
                          }
                          placeholder="SelfCare Hotspot Security password"
                          className="w-full rounded-md border border-[#222B38] bg-[#0B0F14] py-2 pl-3 pr-9 font-mono text-xs text-[#EEF2F6] placeholder-[#64748B] focus:border-[#10B981] focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => setShowBmPassword((prev) => !prev)}
                          aria-label={showBmPassword ? 'Hide BrandMeister password' : 'Show BrandMeister password'}
                          className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#94A3B8] hover:text-[#EEF2F6] cursor-pointer"
                        >
                          {showBmPassword ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                        </button>
                      </div>
                      <p className="mt-1 text-[11px] text-[#64748B]">
                        Your BrandMeister SelfCare Hotspot Security password.
                      </p>
                    </div>

                    <div>
                      <label htmlFor="stfu-talker-alias" className="block text-xs text-[#94A3B8]">
                        Talker Alias (<span className="font-mono text-[#CBD5E1]">TalkerAlias=</span> · max 27 chars)
                      </label>
                      <input
                        id="stfu-talker-alias"
                        type="text"
                        maxLength={27}
                        value={effectiveDraft.stfuTalkerAlias ?? ''}
                        placeholder={defaultAlias}
                        onChange={(e) =>
                          setDraft({
                            ...effectiveDraft,
                            stfuTalkerAlias: e.target.value.replace(/[\r\n]/g, '').slice(0, 27) || undefined,
                          })
                        }
                        className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] placeholder-[#64748B] focus:border-[#10B981] focus:outline-none"
                      />
                      <p className="mt-1 text-[11px] text-[#64748B]">
                        Authenticates as 7-digit <span className="font-mono text-[#34D399]">UserID={cleanUserId}</span> (no ESSID needed).
                      </p>
                    </div>
                  </div>
                </div>
              );
            })()}

            {/* Mode Reflector / Startup Target Selector */}
            <div className="rounded-md border border-[#1E2734] bg-[#0D1219] p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-xs font-semibold text-[#EEF2F6]">
                    {effectiveDraft.mode === 'YSF'
                      ? 'YSF Reflector (YSFGateway Startup=)'
                      : effectiveDraft.mode === 'STFU'
                      ? 'BrandMeister STFU Startup Talkgroup (StartTG=)'
                      : effectiveDraft.mode === 'DMR'
                      ? 'DMR Default Talkgroup'
                      : `${effectiveDraft.mode} Reflector / Room`}
                  </div>
                  <div className="text-[11px] text-[#94A3B8]">
                    Select a reflector from the {effectiveDraft.mode} list or enter a custom reflector/TG ID
                  </div>
                </div>
                {(effectiveDraft.mode === 'YSF' ||
                  effectiveDraft.mode === 'P25' ||
                  effectiveDraft.mode === 'NXDN') && (
                  <button
                    type="button"
                    disabled={loadingReflectors}
                    onClick={() => void loadModeReflectors(effectiveDraft.mode, true)}
                    className="inline-flex items-center gap-1.5 rounded-md border border-[#222B38] bg-[#181F29] px-2.5 py-1 text-[11px] font-medium text-[#CBD5E1] hover:border-[#38BDF8] disabled:opacity-50 cursor-pointer"
                  >
                    <RefreshCw className={`h-3 w-3 ${loadingReflectors ? 'animate-spin' : ''}`} />
                    <span>
                      {loadingReflectors
                        ? 'Refreshing...'
                        : `Refresh ${effectiveDraft.mode} List (${modeReflectorList.length})`}
                    </span>
                  </button>
                )}
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-12 items-end">
                <div className="sm:col-span-3">
                  <label
                    htmlFor="reflector-filter-input"
                    className="block text-[11px] text-[#94A3B8]"
                  >
                    Search {effectiveDraft.mode} Reflector
                  </label>
                  <input
                    id="reflector-filter-input"
                    type="text"
                    value={reflectorFilter}
                    onChange={(e) => setReflectorFilter(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        if (filteredReflectors.length > 0) {
                          applySelectedReflector(filteredReflectors[0]);
                        }
                      }
                    }}
                    placeholder="ID, name, or IP..."
                    className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-2.5 py-2 font-mono text-xs text-[#EEF2F6] placeholder-[#64748B] focus:border-[#38BDF8] focus:outline-none"
                  />
                </div>
                <div className="sm:col-span-6">
                  <label
                    htmlFor="mode-reflector-select"
                    className="block text-[11px] text-[#94A3B8]"
                  >
                    {effectiveDraft.mode} Reflector List
                  </label>
                  {(() => {
                    const matchedInFiltered = filteredReflectors.find(
                      (r) =>
                        r.id === effectiveDraft.talkgroup ||
                        (effectiveDraft.mode === 'YSF' && r.name === effectiveDraft.talkgroupLabel)
                    );
                    const selectValue = matchedInFiltered ? matchedInFiltered.id : '__select__';
                    return (
                      <select
                        id="mode-reflector-select"
                        value={selectValue}
                        onChange={(e) => {
                          const val = e.target.value;
                          if (val === '__select__') return;
                          const picked =
                            filteredReflectors.find((r) => r.id === val) ??
                            modeReflectorList.find((r) => r.id === val);
                          if (!picked) return;
                          applySelectedReflector(picked);
                        }}
                        className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-2.5 py-2 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                      >
                        {!matchedInFiltered && (
                          <option value="__select__">
                            {reflectorFilter.trim()
                              ? `Select from ${filteredReflectors.length} match(es)...`
                              : `Custom: ${effectiveDraft.talkgroupLabel || effectiveDraft.talkgroup || 'None'}`}
                          </option>
                        )}
                        {filteredReflectors.map((r) => (
                          <option key={`${r.id}-${r.name}`} value={r.id}>
                            {r.isPrivate ? '* ' : ''}
                            {effectiveDraft.mode === 'YSF'
                              ? `${r.id} — ${r.name}${r.description && r.description !== r.name ? ` (${r.description})` : ''}`
                              : `${r.id} — ${r.name}${r.description ? ` (${r.description})` : ''}`}
                            {r.isPrivate ? ' [Private]' : ''}
                          </option>
                        ))}
                      </select>
                    );
                  })()}
                </div>
                <div className="sm:col-span-3">
                  <label
                    htmlFor="custom-reflector-input"
                    className="block text-[11px] text-[#94A3B8]"
                  >
                    {effectiveDraft.mode === 'YSF' ? 'Startup Reflector / ID' : 'Target TG / Reflector'}
                  </label>
                  <input
                    id="custom-reflector-input"
                    type="text"
                    value={
                      effectiveDraft.mode === 'YSF'
                        ? effectiveDraft.talkgroupLabel || effectiveDraft.talkgroup
                        : effectiveDraft.talkgroup
                    }
                    onChange={(e) => {
                      const raw = e.target.value;
                      if (effectiveDraft.mode === 'YSF') {
                        const match = modeReflectorList.find(
                          (r) =>
                            r.id === raw.trim() ||
                            r.name.toLowerCase() === raw.trim().toLowerCase()
                        );
                        setDraft({
                          ...effectiveDraft,
                          talkgroup: match ? match.id : raw.trim(),
                          talkgroupLabel: match ? match.name : raw,
                        });
                      } else {
                        setDraft({
                          ...effectiveDraft,
                          talkgroup: raw.trim(),
                          talkgroupLabel: raw.trim()
                            ? effectiveDraft.mode === 'DMR' || effectiveDraft.mode === 'STFU'
                              ? `TG ${raw.trim()}`
                              : raw.trim()
                            : '',
                        });
                      }
                    }}
                    placeholder={effectiveDraft.mode === 'YSF' ? 'e.g. 95100 or US-AmericaLink' : 'e.g. 10100 or 10200'}
                    className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-2.5 py-2 font-mono text-xs text-[#EEF2F6] placeholder-[#64748B] focus:border-[#38BDF8] focus:outline-none"
                  />
                </div>
              </div>

              {reflectorFilter.trim().length > 0 && (
                <div className="rounded-md border border-[#222B38] bg-[#0B0F14]">
                  <div className="flex items-center justify-between border-b border-[#1E2734] px-3 py-1.5 text-[11px]">
                    <span className="font-mono text-[#94A3B8]">
                      Search results ({filteredReflectors.length}) — click to set Target TG / Reflector
                    </span>
                    <button
                      type="button"
                      onClick={() => setReflectorFilter('')}
                      className="font-mono text-[#64748B] hover:text-[#EEF2F6] cursor-pointer"
                    >
                      Clear
                    </button>
                  </div>
                  {filteredReflectors.length === 0 ? (
                    <div className="px-3 py-2.5 text-xs text-[#64748B]">
                      No {effectiveDraft.mode} reflectors match &ldquo;{reflectorFilter.trim()}&rdquo;.
                    </div>
                  ) : (
                    <div className="max-h-40 divide-y divide-[#1A222E] overflow-y-auto">
                      {filteredReflectors.slice(0, 20).map((r) => {
                        const isPicked =
                          r.id === effectiveDraft.talkgroup ||
                          (effectiveDraft.mode === 'YSF' && r.name === effectiveDraft.talkgroupLabel);
                        return (
                          <button
                            key={`search-${r.id}-${r.name}`}
                            type="button"
                            onClick={() => {
                              applySelectedReflector(r);
                              setReflectorFilter('');
                            }}
                            className={`flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-xs transition-colors cursor-pointer ${
                              isPicked
                                ? 'bg-[#0C2438]/70 text-[#EEF2F6]'
                                : 'text-[#CBD5E1] hover:bg-[#141B25]'
                            }`}
                          >
                            <div className="min-w-0 flex items-center gap-2 font-mono">
                              <span
                                className={`font-semibold shrink-0 ${
                                  r.isPrivate ? 'text-[#F59E0B]' : 'text-[#38BDF8]'
                                }`}
                              >
                                {r.isPrivate ? `* ${r.id}` : r.id}
                              </span>
                              <span className="truncate text-[#EEF2F6]">{r.name}</span>
                              {r.isPrivate && (
                                <span className="shrink-0 rounded border border-[#F59E0B]/40 bg-[#231A0B] px-1.5 py-0.5 text-[10px] font-semibold text-[#FCD34D]">
                                  * Private
                                </span>
                              )}
                              {r.description && r.description !== r.name && (
                                <span className="truncate text-[11px] text-[#64748B]">
                                  {r.description}
                                </span>
                              )}
                            </div>
                            <span
                              className={`font-mono text-[11px] shrink-0 ${
                                isPicked ? 'text-[#22C55E]' : 'text-[#38BDF8]'
                              }`}
                            >
                              {isPicked ? 'Selected' : 'Use'}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {effectiveDraft.mode === 'YSF' && (
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#1E2734] pt-2.5 font-mono text-[11px]">
                  <span className="text-[#94A3B8]">
                    Writes{' '}
                    <span className="text-[#38BDF8]">
                      /opt/YSFGateway/{getYsfGatewayFileName(effectiveDraft)}
                    </span>{' '}
                    with{' '}
                    <span className="text-[#22C55E]">
                      Startup={getYsfStartupReflector(effectiveDraft) || '<none>'}
                    </span>
                  </span>
                  <span className="text-[#64748B]">
                    {getYsfGatewayUnitName(effectiveDraft)}
                  </span>
                </div>
              )}

              {effectiveDraft.mode === 'P25' && (
                <div className="space-y-2.5 border-t border-[#1E2734] pt-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-[#1E2734] bg-[#0B0F14] px-3 py-2">
                    <label className="flex items-start gap-2.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={effectiveDraft.p25VoiceEnabled !== false}
                        onChange={(e) =>
                          setDraft({
                            ...effectiveDraft,
                            p25VoiceEnabled: e.target.checked,
                          })
                        }
                        className="mt-0.5 h-3.5 w-3.5 rounded border-[#334155] bg-[#11161D] accent-[#38BDF8] cursor-pointer"
                      />
                      <span>
                        <span className="block text-xs font-medium text-[#EEF2F6]">
                          P25Gateway Voice Announcements
                        </span>
                        <span className="mt-0.5 block text-[11px] text-[#94A3B8]">
                          Enable or disable spoken link/unlink prompts in{' '}
                          <code className="font-mono text-[#CBD5E1]">
                            {getP25GatewayFileName(effectiveDraft)}
                          </code>
                          .
                        </span>
                      </span>
                    </label>
                    <span className="font-mono text-[11px] text-[#38BDF8]">
                      [Voice] Enabled={effectiveDraft.p25VoiceEnabled !== false ? '1' : '0'}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[11px]">
                    <span className="text-[#94A3B8]">
                      Writes{' '}
                      <span className="text-[#38BDF8]">
                        /opt/P25Gateway/{getP25GatewayFileName(effectiveDraft)}
                      </span>{' '}
                      with{' '}
                      <span className="text-[#22C55E]">
                        Startup={getP25StartupTalkgroup(effectiveDraft) || '<none>'}
                      </span>{' '}
                      ·{' '}
                      <span className="text-[#CBD5E1]">
                        [Voice] Enabled={effectiveDraft.p25VoiceEnabled !== false ? '1' : '0'}
                      </span>
                    </span>
                    <span className="text-[#64748B]">
                      {getP25GatewayUnitName(effectiveDraft)}
                    </span>
                  </div>
                </div>
              )}

              {effectiveDraft.mode === 'NXDN' && (
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#1E2734] pt-2.5 font-mono text-[11px]">
                  <span className="text-[#94A3B8]">
                    Writes{' '}
                    <span className="text-[#38BDF8]">
                      /opt/NXDNGateway/{getNxdnGatewayFileName(effectiveDraft)}
                    </span>{' '}
                    with{' '}
                    <span className="text-[#22C55E]">
                      Startup={getNxdnStartupTalkgroup(effectiveDraft) || '<none>'}
                    </span>
                  </span>
                  <span className="text-[#64748B]">
                    {getNxdnGatewayUnitName(effectiveDraft)}
                  </span>
                </div>
              )}
            </div>

            {effectiveDraft.crossModeLinkType === 'direct-usrp' ? (
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 items-end">
                <div>
                  <label className="block text-xs text-[#94A3B8]">
                    USRP txPort (To Paired Cross-Mode Peer)
                  </label>
                  <input
                    type="number"
                    value={effectiveDraft.usrpTxPort}
                    onChange={(e) =>
                      setDraft({ ...effectiveDraft, usrpTxPort: Number(e.target.value) })
                    }
                    className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] tabular-nums focus:border-[#38BDF8] focus:outline-none"
                  />
                </div>
                <div className="flex items-end gap-1.5">
                  <div className="min-w-0 flex-1">
                    <label className="block text-xs text-[#94A3B8]">
                      USRP rxPort (From Paired Cross-Mode Peer)
                    </label>
                    <input
                      type="number"
                      value={effectiveDraft.usrpRxPort}
                      onChange={(e) =>
                        setDraft({ ...effectiveDraft, usrpRxPort: Number(e.target.value) })
                      }
                      className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] tabular-nums focus:border-[#38BDF8] focus:outline-none"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={handleSwapPorts}
                    title="Swap USRP txPort and rxPort"
                    className="inline-flex h-[34px] items-center justify-center rounded-md border border-[#222B38] bg-[#181F29] px-2 text-[#CBD5E1] hover:border-[#38BDF8] cursor-pointer"
                  >
                    <ArrowLeftRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ) : isLocalTarget ? (
              <div className="space-y-3">
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-3 items-end">
                  <div>
                    <label htmlFor="local-asl-node-select" className="block text-xs text-[#94A3B8]">
                      Local ASL3 Node #
                    </label>
                    <select
                      id="local-asl-node-select"
                      value={effectiveDraft.aslNodeNumber?.trim() || ''}
                      onChange={(e) => handleSelectLocalAslNodeByNumber(e.target.value)}
                      className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] tabular-nums focus:border-[#38BDF8] focus:outline-none"
                    >
                      {!matchedLocalAslNode && (effectiveDraft.aslNodeNumber ?? '').trim() && (
                        <option value={effectiveDraft.aslNodeNumber?.trim()}>
                          Node {effectiveDraft.aslNodeNumber?.trim()} (Not in ASL Configuration)
                        </option>
                      )}
                      {localAslNodes.map((node, index) => {
                        const num = node.nodeNumber.trim() || String(1999 + index);
                        const label =
                          node.label?.trim() || (index === 0 ? 'Primary Node' : `Node ${index + 1}`);
                        const portInfo =
                          node.rxChannel === 'usrp'
                            ? `USRP ${node.usrpRxPort ?? 32001}/${node.usrpTxPort ?? 34001}`
                            : node.rxChannel.toUpperCase();
                        return (
                          <option key={node.id} value={num}>
                            {num} — {label} ({portInfo})
                          </option>
                        );
                      })}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs text-[#94A3B8]">
                      USRP txPort (To Local ASL3)
                    </label>
                    <input
                      type="number"
                      value={effectiveDraft.usrpTxPort}
                      onChange={(e) =>
                        setDraft({ ...effectiveDraft, usrpTxPort: Number(e.target.value) })
                      }
                      className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] tabular-nums focus:border-[#38BDF8] focus:outline-none"
                    />
                  </div>
                  <div className="flex items-end gap-1.5">
                    <div className="min-w-0 flex-1">
                      <label className="block text-xs text-[#94A3B8]">
                        USRP rxPort (From Local ASL3)
                      </label>
                      <input
                        type="number"
                        value={effectiveDraft.usrpRxPort}
                        onChange={(e) =>
                          setDraft({ ...effectiveDraft, usrpRxPort: Number(e.target.value) })
                        }
                        className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] tabular-nums focus:border-[#38BDF8] focus:outline-none"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={handleAutoGenerateUsrpPorts}
                      title="Auto-generate next free USRP TX / RX port pair"
                      className="inline-flex h-[34px] items-center gap-1 rounded-md border border-[#222B38] bg-[#181F29] px-2.5 text-[11px] font-medium text-[#CBD5E1] hover:border-[#38BDF8] whitespace-nowrap cursor-pointer"
                    >
                      <Shuffle className="h-3.5 w-3.5 text-[#38BDF8]" />
                      <span>Auto</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleSwapPorts}
                      title="Swap USRP txPort and rxPort"
                      className="inline-flex h-[34px] items-center justify-center rounded-md border border-[#222B38] bg-[#181F29] px-2 text-[#CBD5E1] hover:border-[#38BDF8] cursor-pointer"
                    >
                      <ArrowLeftRight className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                {matchedLocalAslNode ? (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[#1E2734] bg-[#0B0F14]/80 px-3.5 py-2 font-mono text-[11px]">
                    <span className="text-[#94A3B8]">
                      Linked to{' '}
                      <span className="text-[#CBD5E1]">
                        /etc/asterisk/rpt.d/{getAslNodeFileName(matchedLocalAslNode.nodeNumber)}
                      </span>
                    </span>
                    {matchedLocalAslNode.rxChannel !== 'usrp' ? (
                      <span className="text-[#F59E0B]">
                        ASL3 node driver is {matchedLocalAslNode.rxChannel} — switch to USRP in ASL Configuration for audio
                      </span>
                    ) : effectiveDraft.usrpTxPort !== (matchedLocalAslNode.usrpRxPort ?? 32001) ||
                      effectiveDraft.usrpRxPort !== (matchedLocalAslNode.usrpTxPort ?? 34001) ? (
                      <span className="inline-flex items-center gap-2 text-[#F59E0B]">
                        <span>
                          ASL3 expects Bridge TX {matchedLocalAslNode.usrpRxPort ?? 32001} / RX{' '}
                          {matchedLocalAslNode.usrpTxPort ?? 34001}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            handleSelectLocalAslNodeByNumber(matchedLocalAslNode.nodeNumber)
                          }
                          className="rounded border border-[#F59E0B]/50 bg-[#231A0B] px-2 py-0.5 text-[11px] text-[#FDE68A] hover:border-[#F59E0B] cursor-pointer"
                        >
                          Sync Ports
                        </button>
                      </span>
                    ) : (
                      <span className="text-[#22C55E]">
                        USRP ports crossed automatically with ASL3 node {matchedLocalAslNode.nodeNumber}
                      </span>
                    )}
                  </div>
                ) : (
                  <p className="text-[11px] text-[#64748B]">
                    Select any configured ASL3 node from the dropdown above to populate the node number and crossed USRP TX/RX ports.
                  </p>
                )}

                <label className="flex items-start gap-2.5 rounded-md border border-[#1E2734] bg-[#0B0F14]/80 px-3.5 py-2.5 cursor-pointer hover:border-[#2E3A4C]">
                  <input
                    type="checkbox"
                    checked={Boolean(effectiveDraft.linkToLink ?? matchedLocalAslNode?.linkToLink)}
                    onChange={(e) =>
                      setDraft({ ...effectiveDraft, linkToLink: e.target.checked })
                    }
                    className="mt-0.5 h-4 w-4 shrink-0 rounded border-[#334155] bg-[#0B0F14] accent-[#38BDF8]"
                  />
                  <span className="min-w-0">
                    <span className="flex flex-wrap items-center gap-2 text-xs font-medium text-[#EEF2F6]">
                      <span>
                        Enable <code className="font-mono text-[#38BDF8]">linktolink = yes</code>
                      </span>
                      <span className="font-mono text-[11px] text-[#94A3B8]">
                        ([<span className="text-[#CBD5E1]">{effectiveDraft.aslNodeNumber?.trim() || '1999'}</span>] · <span className="text-[#22C55E]">duplex = 0</span>
                        {Boolean(effectiveDraft.linkToLink ?? matchedLocalAslNode?.linkToLink)
                          ? ' · linktolink = yes'
                          : ''}
                        )
                      </span>
                    </span>
                    <span className="mt-0.5 block text-[11px] text-[#94A3B8]">
                      Required in <span className="font-mono text-[#CBD5E1]">rpt.conf</span> when bridging two private USRP nodes (e.g. <span className="font-mono text-[#CBD5E1]">1001 ↔ 1002</span>) without physical radio COS/PTT hardware so telemetry and key-up frames pass cleanly without loop suppression.
                    </span>
                  </span>
                </label>
              </div>
            ) : (
              <>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                  <div className="sm:col-span-2">
                    <label className="block text-xs text-[#94A3B8]">
                      Remote AllStarLink Server IP / FQDN (address)
                    </label>
                    <input
                      type="text"
                      value={effectiveDraft.usrpHost}
                      onChange={(e) => setDraft({ ...effectiveDraft, usrpHost: e.target.value })}
                      placeholder="e.g. 192.168.1.50 or asl.example.org"
                      className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-[#94A3B8]">Remote ASL Node #</label>
                    <input
                      type="text"
                      value={effectiveDraft.aslNodeNumber ?? '1999'}
                      onChange={(e) =>
                        setDraft({
                          ...effectiveDraft,
                          aslNodeNumber: e.target.value.replace(/\D/g, '').slice(0, 7),
                        })
                      }
                      placeholder="54321"
                      className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] tabular-nums focus:border-[#38BDF8] focus:outline-none"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-3 items-end">
                  <div>
                    <label className="block text-xs text-[#94A3B8]">
                      Local Debian 13 IP (for rpt.conf)
                    </label>
                    <input
                      type="text"
                      value={effectiveDraft.dvswitchPublicIp ?? ''}
                      onChange={(e) =>
                        setDraft({ ...effectiveDraft, dvswitchPublicIp: e.target.value })
                      }
                      placeholder="e.g. 192.168.1.25"
                      className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-[#94A3B8]">
                      USRP txPort (To Remote ASL)
                    </label>
                    <input
                      type="number"
                      value={effectiveDraft.usrpTxPort}
                      onChange={(e) =>
                        setDraft({ ...effectiveDraft, usrpTxPort: Number(e.target.value) })
                      }
                      className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] tabular-nums focus:border-[#38BDF8] focus:outline-none"
                    />
                  </div>
                  <div className="flex items-end gap-1.5">
                    <div className="min-w-0 flex-1">
                      <label className="block text-xs text-[#94A3B8]">
                        USRP rxPort (From Remote ASL)
                      </label>
                      <input
                        type="number"
                        value={effectiveDraft.usrpRxPort}
                        onChange={(e) =>
                          setDraft({ ...effectiveDraft, usrpRxPort: Number(e.target.value) })
                        }
                        className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] tabular-nums focus:border-[#38BDF8] focus:outline-none"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={handleAutoGenerateUsrpPorts}
                      title="Auto-generate next free USRP TX / RX port pair"
                      className="inline-flex h-[34px] items-center gap-1 rounded-md border border-[#222B38] bg-[#181F29] px-2.5 text-[11px] font-medium text-[#CBD5E1] hover:border-[#38BDF8] whitespace-nowrap cursor-pointer"
                    >
                      <Shuffle className="h-3.5 w-3.5 text-[#38BDF8]" />
                      <span>Auto</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleSwapPorts}
                      title="Swap USRP txPort and rxPort"
                      className="inline-flex h-[34px] items-center justify-center rounded-md border border-[#222B38] bg-[#181F29] px-2 text-[#CBD5E1] hover:border-[#38BDF8] cursor-pointer"
                    >
                      <ArrowLeftRight className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                <label className="flex items-start gap-2.5 rounded-md border border-[#1E2734] bg-[#0B0F14]/80 px-3.5 py-2.5 cursor-pointer hover:border-[#2E3A4C]">
                  <input
                    type="checkbox"
                    checked={Boolean(effectiveDraft.linkToLink)}
                    onChange={(e) =>
                      setDraft({ ...effectiveDraft, linkToLink: e.target.checked })
                    }
                    className="mt-0.5 h-4 w-4 shrink-0 rounded border-[#334155] bg-[#0B0F14] accent-[#38BDF8]"
                  />
                  <span className="min-w-0">
                    <span className="flex flex-wrap items-center gap-2 text-xs font-medium text-[#EEF2F6]">
                      <span>
                        Enable <code className="font-mono text-[#38BDF8]">linktolink = yes</code> in generated <code className="font-mono text-[#CBD5E1]">rpt.conf</code> snippet
                      </span>
                      <span className="font-mono text-[11px] text-[#94A3B8]">
                        (with <span className="text-[#22C55E]">duplex = 0</span>)
                      </span>
                    </span>
                    <span className="mt-0.5 block text-[11px] text-[#94A3B8]">
                      Required when bridging two private USRP nodes (e.g. <span className="font-mono text-[#CBD5E1]">1001 ↔ 1002</span>) without physical radio COS/PTT hardware so telemetry and key-up frames pass cleanly without loop suppression.
                    </span>
                  </span>
                </label>
              </>
            )}

            {/* Audio Processing Modes & AGC */}
            <div className="border-t border-[#1E2734] pt-4 grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div>
                <label className="block text-xs text-[#94A3B8]">
                  usrpAudio (Digital RX → Analog/ASL TX)
                </label>
                <select
                  value={usrpAudioMode}
                  onChange={(e) => {
                    const nextMode = e.target.value as AnalogAudioMode;
                    setDraft({
                      ...effectiveDraft,
                      usrpAudioMode: nextMode,
                      agcEnabled: nextMode === 'AUDIO_USE_AGC',
                    });
                  }}
                  className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-2.5 py-2 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                >
                  {USRP_AUDIO_MODES.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs text-[#94A3B8]">
                  tlvAudio (Analog/ASL RX → Digital TX)
                </label>
                <select
                  value={tlvAudioMode}
                  onChange={(e) =>
                    setDraft({
                      ...effectiveDraft,
                      tlvAudioMode: e.target.value as AnalogAudioMode,
                    })
                  }
                  className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-2.5 py-2 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                >
                  {TLV_AUDIO_MODES.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs text-[#94A3B8]">
                  usrpAGC (Threshold, Slope, Decay)
                </label>
                <input
                  type="text"
                  disabled={usrpAudioMode !== 'AUDIO_USE_AGC'}
                  value={effectiveDraft.usrpAgc ?? '-20,10,100'}
                  onChange={(e) => setDraft({ ...effectiveDraft, usrpAgc: e.target.value })}
                  className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] disabled:opacity-45 disabled:cursor-not-allowed focus:border-[#38BDF8] focus:outline-none"
                />
                {usrpAudioMode !== 'AUDIO_USE_AGC' && (
                  <p className="mt-1 text-[11px] text-[#64748B]">
                    Active only when <span className="font-mono">usrpAudio = AUDIO_USE_AGC</span>.
                  </p>
                )}
              </div>
            </div>

            <div className="space-y-3">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <div className="flex justify-between font-mono text-xs tabular-nums">
                    <span className="text-[#94A3B8]">usrpGain (Digital RX → Analog/ASL TX)</span>
                    <span className="text-[#EEF2F6]">
                      {effectiveDraft.txAudioGain >= 0 ? `+${effectiveDraft.txAudioGain}` : effectiveDraft.txAudioGain} dB · {dbToScalarLabel(effectiveDraft.txAudioGain)}x
                    </span>
                  </div>
                  <input
                    type="range"
                    min={-18}
                    max={14}
                    step={0.5}
                    value={effectiveDraft.txAudioGain}
                    onChange={(e) => {
                      setAudioGainSavedNote(null);
                      setDraft({
                        ...effectiveDraft,
                        txAudioGain: Number(e.target.value),
                        usrpAudioMode: 'AUDIO_USE_GAIN',
                        agcEnabled: false,
                      });
                    }}
                    onPointerUp={(e) => {
                      const val = Number(e.currentTarget.value);
                      void handleApplyAudioGain({
                        txAudioGain: val,
                        usrpAudioMode: 'AUDIO_USE_GAIN',
                        agcEnabled: false,
                      });
                    }}
                    onKeyUp={(e) => {
                      const val = Number(e.currentTarget.value);
                      void handleApplyAudioGain({
                        txAudioGain: val,
                        usrpAudioMode: 'AUDIO_USE_GAIN',
                        agcEnabled: false,
                      });
                    }}
                    className="console-slider mt-2 w-full"
                  />
                  {usrpAudioMode !== 'AUDIO_USE_GAIN' && (
                    <p className="mt-1 text-[11px] text-[#F59E0B]">
                      Currently set to <span className="font-mono">{usrpAudioMode}</span> — move slider or select{' '}
                      <span className="font-mono">AUDIO_USE_GAIN</span> to apply usrpGain.
                    </p>
                  )}
                </div>
                <div>
                  <div className="flex justify-between font-mono text-xs tabular-nums">
                    <span className="text-[#94A3B8]">tlvGain (Analog/ASL RX → Digital TX)</span>
                    <span className="text-[#EEF2F6]">
                      {effectiveDraft.rxAudioGain >= 0 ? `+${effectiveDraft.rxAudioGain}` : effectiveDraft.rxAudioGain} dB · {dbToScalarLabel(effectiveDraft.rxAudioGain)}x
                    </span>
                  </div>
                  <input
                    type="range"
                    min={-18}
                    max={14}
                    step={0.5}
                    value={effectiveDraft.rxAudioGain}
                    onChange={(e) => {
                      setAudioGainSavedNote(null);
                      setDraft({
                        ...effectiveDraft,
                        rxAudioGain: Number(e.target.value),
                        tlvAudioMode: 'AUDIO_USE_GAIN',
                      });
                    }}
                    onPointerUp={(e) => {
                      const val = Number(e.currentTarget.value);
                      void handleApplyAudioGain({
                        rxAudioGain: val,
                        tlvAudioMode: 'AUDIO_USE_GAIN',
                      });
                    }}
                    onKeyUp={(e) => {
                      const val = Number(e.currentTarget.value);
                      void handleApplyAudioGain({
                        rxAudioGain: val,
                        tlvAudioMode: 'AUDIO_USE_GAIN',
                      });
                    }}
                    className="console-slider mt-2 w-full"
                  />
                  {tlvAudioMode !== 'AUDIO_USE_GAIN' && (
                    <p className="mt-1 text-[11px] text-[#F59E0B]">
                      Currently set to <span className="font-mono">{tlvAudioMode}</span> — move slider or select{' '}
                      <span className="font-mono">AUDIO_USE_GAIN</span> to apply tlvGain.
                    </p>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-[#1E2734] bg-[#0B0F14] px-3 py-2">
                <div className="font-mono text-[11px] text-[#94A3B8] tabular-nums">
                  {audioGainSavedNote ? (
                    <span className="text-[#22C55E]">{audioGainSavedNote}</span>
                  ) : (
                    <>
                      <span>{getAnalogBridgeFileName(effectiveDraft)}</span>
                      <span className="mx-1.5 text-[#475569]">·</span>
                      <span>usrpAudio = {usrpAudioMode}</span>
                      <span className="mx-1.5 text-[#475569]">·</span>
                      <span className="text-[#EEF2F6]">
                        usrpGain = {dbToScalarLabel(effectiveDraft.txAudioGain)}
                      </span>
                      <span className="mx-1.5 text-[#475569]">·</span>
                      <span>tlvAudio = {tlvAudioMode}</span>
                      <span className="mx-1.5 text-[#475569]">·</span>
                      <span className="text-[#EEF2F6]">
                        tlvGain = {dbToScalarLabel(effectiveDraft.rxAudioGain)}
                      </span>
                    </>
                  )}
                </div>
                <button
                  type="button"
                  disabled={savingAudioGain || saving}
                  onClick={() => void handleApplyAudioGain()}
                  className="inline-flex items-center gap-1.5 rounded border border-[#38BDF8]/40 bg-[#0F2436] px-2.5 py-1 text-[11px] font-medium text-[#7DD3FC] hover:border-[#38BDF8] hover:text-white disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Save className="h-3 w-3" />
                  <span>{savingAudioGain ? 'Applying Gain...' : 'Apply Audio Gain'}</span>
                </button>
              </div>
            </div>
          </section>

          {/* [AMBE_AUDIO], [GENERAL] & [DV3000] Section */}
          <section className="rounded-md border border-[#222B38] bg-[#11161D] p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1E2734] pb-3">
              <div>
                <h3 className="text-sm font-semibold text-[#EEF2F6]">
                  [GENERAL], [AMBE_AUDIO] & [DV3000]
                </h3>
                <p className="text-xs text-[#94A3B8]">
                  Local MMDVM_Bridge TLV ports, vocoder selection, and logging options
                </p>
              </div>
              <button
                type="button"
                onClick={handleAutoGenerateTlvPorts}
                title="Auto-generate next free TLV TX / RX port pair for this mode"
                className="inline-flex items-center gap-1.5 rounded-md border border-[#222B38] bg-[#181F29] px-3 py-1.5 text-xs font-medium text-[#CBD5E1] hover:border-[#38BDF8] whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Shuffle className="h-3.5 w-3.5 text-[#38BDF8]" />
                <span>Auto-Generate TLV Ports</span>
              </button>
            </div>

            <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
              <div>
                <label className="block text-xs text-[#94A3B8]">ambeMode</label>
                {(() => {
                  const allowedAmbe = getAllowedAmbeModes(effectiveDraft.mode);
                  const currentAmbe = allowedAmbe.includes(effectiveDraft.ambeMode)
                    ? effectiveDraft.ambeMode
                    : allowedAmbe[0];
                  return (
                    <select
                      value={currentAmbe}
                      disabled={allowedAmbe.length <= 1}
                      onChange={(e) => setDraft({ ...effectiveDraft, ambeMode: e.target.value })}
                      className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-2.5 py-2 font-mono text-xs text-[#EEF2F6] disabled:opacity-70 focus:border-[#38BDF8] focus:outline-none"
                    >
                      {allowedAmbe.map((mode) => (
                        <option key={mode} value={mode}>
                          {mode}
                        </option>
                      ))}
                    </select>
                  );
                })()}
              </div>
              <div>
                <label className="block text-xs text-[#94A3B8]">TLV txPort</label>
                <input
                  type="number"
                  value={effectiveDraft.tlvTxPort}
                  onChange={(e) => setDraft({ ...effectiveDraft, tlvTxPort: Number(e.target.value) })}
                  className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] tabular-nums focus:border-[#38BDF8] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs text-[#94A3B8]">TLV rxPort</label>
                <input
                  type="number"
                  value={effectiveDraft.tlvRxPort}
                  onChange={(e) => setDraft({ ...effectiveDraft, tlvRxPort: Number(e.target.value) })}
                  className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] tabular-nums focus:border-[#38BDF8] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs text-[#94A3B8]">minTxTimeMS</label>
                <input
                  type="number"
                  value={effectiveDraft.minTxTimeMs}
                  onChange={(e) =>
                    setDraft({ ...effectiveDraft, minTxTimeMs: Number(e.target.value) })
                  }
                  className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] tabular-nums focus:border-[#38BDF8] focus:outline-none"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="block text-xs text-[#94A3B8]">
                  gatewayDmrId <span className="text-[#64748B]">(Blank = Station ID {station.dmrId})</span>
                </label>
                <input
                  type="text"
                  value={effectiveDraft.dmrIdOverride ?? ''}
                  placeholder={`Default: ${station.dmrId}`}
                  onChange={(e) =>
                    setDraft({
                      ...effectiveDraft,
                      dmrIdOverride: e.target.value.replace(/\D/g, '').slice(0, 9) || undefined,
                    })
                  }
                  className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] placeholder-[#64748B] tabular-nums focus:border-[#38BDF8] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs text-[#94A3B8]">
                  {effectiveDraft.mode === 'STFU' ? 'Effective STFU UserID' : 'Effective repeaterID'}
                </label>
                <div className="mt-1.5 rounded-md border border-[#1E2734] bg-[#0D1219] px-3 py-2 font-mono text-xs text-[#38BDF8] tabular-nums">
                  {effectiveDraft.mode === 'STFU'
                    ? (effectiveDraft.dmrIdOverride || station.dmrId || '1234567').replace(/\D/g, '').slice(0, 7)
                    : `${(effectiveDraft.dmrIdOverride || station.dmrId || '1234567').replace(/\D/g, '').slice(0, 7)}${(effectiveDraft.repeaterSuffixOverride || station.repeaterSuffix || '01').padStart(2, '0')}`}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div>
                <label className="block text-xs text-[#94A3B8]">Vocoder Engine</label>
                <select
                  value={effectiveDraft.vocoderEngine}
                  onChange={(e) => {
                    const nextEngine = e.target.value as VocoderEngine;
                    let nextPort = effectiveDraft.vocoderPort;
                    if (effectiveDraft.mode !== 'P25' && nextEngine === 'md380-emu') {
                      const otherPorts = new Set(
                        bridges
                          .filter((b) => b.id !== effectiveDraft.id && bridgeUsesMd380Emu(b))
                          .map((b) => b.vocoderPort)
                      );
                      if (
                        !Number.isInteger(nextPort) ||
                        nextPort < 1024 ||
                        nextPort > 65535 ||
                        otherPorts.has(nextPort)
                      ) {
                        nextPort = findNextFreeVocoderPort(bridges, effectiveDraft.id);
                      }
                    }
                    setDraft({
                      ...effectiveDraft,
                      vocoderEngine: nextEngine,
                      vocoderPort: nextPort,
                    });
                  }}
                  className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-2.5 py-2 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                >
                  <option value="md380-emu">
                    {effectiveDraft.mode === 'P25'
                      ? 'Built-in IMBE Software (No md380-emu)'
                      : 'md380-emu (Dedicated Per-Instance)'}
                  </option>
                  <option value="ambe3000-usb">DV3000 / ThumbDV USB</option>
                  <option value="ambe3000-server">AMBEserver UDP</option>
                </select>
              </div>
              {effectiveDraft.mode === 'P25' && effectiveDraft.vocoderEngine === 'md380-emu' ? (
                <div>
                  <label className="block text-xs text-[#94A3B8]">P25 Software Vocoder</label>
                  <div className="mt-1.5 rounded-md border border-[#1E2734] bg-[#0D1219] px-3 py-2 font-mono text-xs text-[#22C55E]">
                    Built-in IMBE (useEmulator = false)
                  </div>
                </div>
              ) : (
                <div>
                  <label className="block text-xs text-[#94A3B8]">
                    {effectiveDraft.vocoderEngine === 'ambe3000-usb'
                      ? '[DV3000] address (USB Device)'
                      : 'emulatorAddress / rxPort'}
                  </label>
                  {effectiveDraft.vocoderEngine === 'ambe3000-usb' ? (
                    <input
                      type="text"
                      value={effectiveDraft.vocoderDevice}
                      onChange={(e) => setDraft({ ...effectiveDraft, vocoderDevice: e.target.value })}
                      className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                    />
                  ) : (
                    <div className="mt-1.5 flex items-center gap-1.5">
                      <input
                        type="number"
                        value={effectiveDraft.vocoderPort}
                        onChange={(e) =>
                          setDraft({ ...effectiveDraft, vocoderPort: Number(e.target.value) })
                        }
                        className="w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] tabular-nums focus:border-[#38BDF8] focus:outline-none"
                      />
                      {bridgeUsesMd380Emu(effectiveDraft) && (
                        <button
                          type="button"
                          onClick={() =>
                            setDraft({
                              ...effectiveDraft,
                              vocoderPort: findNextFreeVocoderPort(bridges, effectiveDraft.id),
                            })
                          }
                          title="Assign next free md380-emu UDP port"
                          className="inline-flex items-center gap-1 rounded-md border border-[#222B38] bg-[#181F29] px-2.5 py-2 text-[11px] font-medium text-[#CBD5E1] hover:border-[#38BDF8] shrink-0 cursor-pointer"
                        >
                          <Shuffle className="h-3 w-3 text-[#38BDF8]" />
                          <span>Auto</span>
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}
              <div>
                <label className="block text-xs text-[#94A3B8]">
                  {effectiveDraft.vocoderEngine === 'ambe3000-usb' ? 'Serial Baud' : 'logLevel'}
                </label>
                {effectiveDraft.vocoderEngine === 'ambe3000-usb' ? (
                  <select
                    value={effectiveDraft.vocoderBaud ?? 460800}
                    onChange={(e) =>
                      setDraft({ ...effectiveDraft, vocoderBaud: Number(e.target.value) })
                    }
                    className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-2.5 py-2 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                  >
                    <option value={460800}>460800 (ThumbDV / AMBE3000R)</option>
                    <option value={230400}>230400 (Legacy DV3000)</option>
                  </select>
                ) : (
                  <select
                    value={effectiveDraft.logLevel ?? 2}
                    onChange={(e) =>
                      setDraft({ ...effectiveDraft, logLevel: Number(e.target.value) })
                    }
                    className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-2.5 py-2 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                  >
                    <option value={1}>1 — Debug</option>
                    <option value={2}>2 — Info (Recommended)</option>
                    <option value={3}>3 — Message</option>
                    <option value={4}>4 — Warning</option>
                    <option value={5}>5 — Error</option>
                  </select>
                )}
              </div>
            </div>

            {bridgeUsesMd380Emu(effectiveDraft) ? (
              <div className="rounded border border-[#1E2734] bg-[#0D1219] px-3 py-2 font-mono text-[11px] text-[#94A3B8]">
                Dedicated Vocoder Service:{' '}
                <span className="text-[#38BDF8]">{getMd380EmuUnitName(effectiveDraft)}</span> ·{' '}
                <span className="text-[#CBD5E1]">/etc/default/{getMd380EmuEnvFileName(effectiveDraft)}</span>{' '}
                (UDP 127.0.0.1:{effectiveDraft.vocoderPort}) — automatically removed when this instance is deleted.
              </div>
            ) : effectiveDraft.mode === 'P25' && effectiveDraft.vocoderEngine === 'md380-emu' ? (
              <div className="rounded border border-[#1E2734] bg-[#0D1219] px-3 py-2 font-mono text-[11px] text-[#94A3B8]">
                P25 IMBE Mode:{' '}
                <span className="text-[#22C55E]">decoderFallBack = true · useEmulator = false</span> — no{' '}
                <span className="text-[#CBD5E1]">md380-emu</span> service is created or started for P25 instances.
              </div>
            ) : null}

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#1E2734] pt-4">
              <label className="inline-flex items-center gap-2.5 text-xs text-[#CBD5E1] cursor-pointer">
                <input
                  type="checkbox"
                  checked={effectiveDraft.exportMetadata ?? true}
                  onChange={(e) =>
                    setDraft({ ...effectiveDraft, exportMetadata: e.target.checked })
                  }
                  className="h-4 w-4 accent-[#0284C7]"
                />
                <span>Export callsign &amp; talkgroup metadata over USRP (exportMetadata = true)</span>
              </label>
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-1.5 rounded-md bg-[#0284C7] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#0369A1] disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Save className="h-3.5 w-3.5" />
                <span>{saving ? 'Saving...' : 'Save Instance'}</span>
              </button>
            </div>
          </section>
        </form>
    </div>
  );
}
