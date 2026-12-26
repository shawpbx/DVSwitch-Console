import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  Check,
  CheckCircle2,
  Download,
  Eye,
  EyeOff,
  Info,
  Loader2,
  Network,
  Pencil,
  PhoneCall,
  Plus,
  Radio,
  RefreshCw,
  RotateCcw,
  Save,
  Shield,
  ShieldCheck,
  Trash2,
  Usb,
  X,
} from 'lucide-react';
import type {
  AllStarConfig,
  AllStarNodeConfig,
  AslDuplexMode,
  AslImportApplyResponse,
  AslImportScanResult,
  AslRxChannelType,
  AslSoundCard,
  BridgeConfig,
  DeployConfigResult,
  EchoLinkAnnounceMode,
  RemoteAslNodeEntry,
  SimpleUsbChipModel,
  SimpleUsbNodeSettings,
  StationIdentity,
} from '../types/dvswitch';
import {
  DEFAULT_ALLSCAN_UCI_SIMPLEUSB,
  DEFAULT_CMEDIA_SIMPLEUSB,
  DEFAULT_HOTSPOTRADIO_DUPLEX_SIMPLEUSB,
  DEFAULT_HOTSPOTRADIO_PIHAT_SIMPLEUSB,
  DEFAULT_RIM_LITE_RT97L_SIMPLEUSB,
  DEFAULT_SHARI_SIMPLEUSB,
  detectAslUsrpPortConflicts,
  generateAslRemoteNodesConf,
  generateSimpleUsbConf,
  getAllStarNodes,
  getAslNodeFileName,
  getSimpleUsbProfile,
  isSimpleUsbChannel,
  normalizeSimpleUsbSettings,
  SIMPLEUSB_CHIP_PRESETS,
  suggestNextFreeUsrpPorts,
} from '../lib/generators';
import { authFetch } from '../lib/auth';
import { SimpleUsbTunePanel } from './SimpleUsbTunePanel';

export type AslConfigSection = 'nodes' | 'echolink' | 'remote-lan';

interface AslConfigViewProps {
  station: StationIdentity;
  bridges: BridgeConfig[];
  allstar: AllStarConfig;
  activeSection?: AslConfigSection;
  autoAddNodeTrigger?: number;
  onSaveAllStar: (config: AllStarConfig) => Promise<{ ok: boolean; error?: string }>;
  onDeployAllStar: (restartAsterisk?: boolean) => Promise<DeployConfigResult | null>;
  onImportComplete?: () => void;
}

function classifyAslNodeNumber(raw: string): {
  clean: string;
  numeric: number;
  kind: 'placeholder' | 'private' | 'public';
} {
  const clean = raw.replace(/\D/g, '').trim();
  const numeric = clean ? Number(clean) : 0;
  if (!clean || !Number.isInteger(numeric) || numeric <= 0) {
    return { clean: clean || '0000', numeric: 0, kind: 'placeholder' };
  }
  if (numeric < 2000) {
    return { clean, numeric, kind: 'private' };
  }
  return { clean, numeric, kind: 'public' };
}

const DUPLEX_OPTIONS: { value: AslDuplexMode; label: string }[] = [
  { value: 0, label: '0 — Half duplex, no telemetry / no hang time (USRP / DVSwitch with linktolink = yes)' },
  { value: 1, label: '1 — Half duplex with telemetry & hang time (Simplex radio)' },
  { value: 2, label: '2 — Full duplex (Repeater / DAHDI Pseudo Hub — bridges linked digital nodes)' },
  { value: 3, label: '3 — Full duplex, no repeated audio' },
  { value: 4, label: '4 — Full duplex, repeated audio only when keyed' },
];

const SIMPLEUSB_HARDWARE_PRESETS: { value: AslRxChannelType; label: string }[] = [
  { value: 'simpleusb-cmedia', label: 'C-Media CM108 / CM108AH / CM108B / CM119A / CM119B' },
  { value: 'simpleusb', label: 'SHARI Node' },
  { value: 'simpleusb-allscan', label: 'AllScan UCI Node' },
  { value: 'simpleusb-hotspotradio-duplex', label: 'HotSpotRadio USB Duplex Repeater' },
  { value: 'simpleusb-hotspotradio-pihat', label: 'HotSpotRadio Pi Hat' },
  { value: 'simpleusb-rim-lite-rt97l', label: 'RIM-Lite (Retevis RT97L GMRS Repeater)' },
];

const RX_CHANNEL_OPTIONS: { value: AslRxChannelType; label: string }[] = [
  { value: 'simpleusb-cmedia', label: 'SimpleUSB (CM108 / CM108AH / CM108B / CM119A / CM119B)' },
  { value: 'simpleusb', label: 'SimpleUSB (SHARI Node)' },
  { value: 'simpleusb-allscan', label: 'SimpleUSB (AllScan UCI Node)' },
  {
    value: 'simpleusb-hotspotradio-duplex',
    label: 'SimpleUSB (HotSpotRadio USB Duplex Repeater)',
  },
  {
    value: 'simpleusb-hotspotradio-pihat',
    label: 'SimpleUSB (HotSpotRadio Pi Hat)',
  },
  {
    value: 'simpleusb-rim-lite-rt97l',
    label: 'SimpleUSB — RIM-Lite (Retevis RT97L GMRS Repeater)',
  },
  { value: 'usrp', label: 'USRP (DVSwitch Analog_Bridge Loopback)' },
  { value: 'dahdi-pseudo', label: 'DAHDI/pseudo (Hub / Audio-less Node)' },
  { value: 'usbradio', label: 'USBRadio (DSP Squelch / CTCSS)' },
];

const EANN_OPTIONS: { value: EchoLinkAnnounceMode; label: string }[] = [
  { value: 1, label: '1 — Node Number Only' },
  { value: 2, label: '2 — Phonetic Callsign Only' },
  { value: 3, label: '3 — Phonetic Callsign + Node Number' },
];

function rxChannelShortLabel(node: AllStarNodeConfig): string {
  if (node.rxChannel === 'usrp') {
    return `USRP ${node.usrpTxPort ?? 34001}/${node.usrpRxPort ?? 32001}`;
  }
  if (node.rxChannel === 'simpleusb-cmedia') {
    const chip = node.simpleusb?.chipModel || 'CM108';
    const mode = node.simpleusb?.operatingMode === 'duplex' || Boolean(node.simpleusb?.duplex) ? 'Duplex' : 'Simplex';
    return node.simpleusb?.devstr
      ? `SimpleUSB ${chip} ${mode} (${node.simpleusb.devstr})`
      : `SimpleUSB ${chip} (${mode})`;
  }
  if (node.rxChannel === 'simpleusb') {
    return node.simpleusb?.devstr
      ? `SimpleUSB SHARI (${node.simpleusb.devstr})`
      : 'SimpleUSB (SHARI)';
  }
  if (node.rxChannel === 'simpleusb-allscan') {
    return node.simpleusb?.devstr
      ? `SimpleUSB AllScan UCI (${node.simpleusb.devstr})`
      : 'SimpleUSB (AllScan UCI)';
  }
  if (node.rxChannel === 'simpleusb-hotspotradio-duplex') {
    return node.simpleusb?.devstr
      ? `SimpleUSB HotSpotRadio Duplex (${node.simpleusb.devstr})`
      : 'SimpleUSB (HotSpotRadio Duplex)';
  }
  if (node.rxChannel === 'simpleusb-hotspotradio-pihat') {
    return node.simpleusb?.devstr
      ? `SimpleUSB HotSpotRadio Pi Hat (${node.simpleusb.devstr})`
      : 'SimpleUSB (HotSpotRadio Pi Hat)';
  }
  if (node.rxChannel === 'simpleusb-rim-lite-rt97l') {
    return node.simpleusb?.devstr
      ? `SimpleUSB RIM-Lite RT97L (${node.simpleusb.devstr})`
      : 'SimpleUSB (RIM-Lite RT97L)';
  }
  if (node.rxChannel === 'usbradio') return 'USBRadio';
  return 'DAHDI/pseudo';
}

function normalizeDraft(config: AllStarConfig): AllStarConfig {
  const nodes = getAllStarNodes(config);
  const primary = nodes[0];
  return {
    ...config,
    nodeNumber: primary?.nodeNumber ?? '',
    nodePassword: primary?.nodePassword ?? '',
    registrationServer: primary?.registrationServer ?? config.registrationServer ?? 'register.allstarlink.org',
    enableHttpRegistration: primary?.enableHttpRegistration ?? false,
    rxChannel: primary?.rxChannel ?? config.rxChannel ?? 'usrp',
    usrpTxPort: primary?.usrpTxPort ?? config.usrpTxPort ?? 34001,
    usrpRxPort: primary?.usrpRxPort ?? config.usrpRxPort ?? 32001,
    duplex: primary?.duplex ?? config.duplex ?? 0,
    idRecording: primary?.idRecording ?? '',
    disableId: Boolean(primary?.disableId),
    idTimeSec: primary?.idTimeSec ?? config.idTimeSec ?? 540,
    politeIdMs: primary?.politeIdMs ?? config.politeIdMs ?? 30000,
    hangTimeMs: primary?.hangTimeMs ?? config.hangTimeMs ?? 100,
    txTimeoutSec: primary?.txTimeoutSec ?? config.txTimeoutSec ?? 180,
    statpostEnabled: primary?.statpostEnabled ?? false,
    statpostUrl: primary?.statpostUrl ?? config.statpostUrl ?? 'http://stats.allstarlink.org/uhandler',
    startupMacro: primary?.startupMacro ?? '',
    managerAdminSecret: config.managerAdminSecret ?? 'llcgi',
    nodes,
    remoteNodes: Array.isArray(config.remoteNodes) ? config.remoteNodes : [],
  };
}

export function AslConfigView({
  station,
  bridges,
  allstar,
  activeSection = 'nodes',
  autoAddNodeTrigger = 0,
  onSaveAllStar,
  onDeployAllStar,
  onImportComplete,
}: AslConfigViewProps) {
  const normalizedInitial = useMemo(() => normalizeDraft(allstar), [allstar]);
  const [draft, setDraft] = useState<AllStarConfig>(normalizedInitial);
  const draftRef = useRef<AllStarConfig>(normalizedInitial);
  draftRef.current = draft;
  const [selectedNodeId, setSelectedNodeId] = useState<string>(
    normalizedInitial.nodes?.[0]?.id ?? 'asl-node-1'
  );
  const [nodeModalOpen, setNodeModalOpen] = useState(false);
  const [nodeModalIsNew, setNodeModalIsNew] = useState(false);
  const nodeModalSnapshotRef = useRef<AllStarConfig | null>(null);
  const [showAslPwd, setShowAslPwd] = useState(false);
  const [showEchoPwd, setShowEchoPwd] = useState(false);
  const [showManagerSecret, setShowManagerSecret] = useState(false);
  const [saving, setSaving] = useState(false);
  const [deploying, setDeploying] = useState(false);
  const [savedFeedback, setSavedFeedback] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [deployResult, setDeployResult] = useState<DeployConfigResult | null>(null);
  const [verifyingNode, setVerifyingNode] = useState(false);
  const [verifyFeedback, setVerifyFeedback] = useState<{
    key: string;
    verified: boolean;
    message: string;
  } | null>(null);
  const [soundCards, setSoundCards] = useState<AslSoundCard[]>([]);
  const [soundCardsScanned, setSoundCardsScanned] = useState(false);
  const [scanningSoundCards, setScanningSoundCards] = useState(false);
  const [soundCardsMessage, setSoundCardsMessage] = useState<string | null>(null);
  const [soundCardsRaw, setSoundCardsRaw] = useState<string>('');
  const [rt97lModalState, setRt97lModalState] = useState<{ mode: 'apply' | 'info' } | null>(null);
  const lastAutoAddTriggerRef = useRef(0);

  // Import Existing ASL3 Nodes modal state
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [scanningImport, setScanningImport] = useState(false);
  const [applyingImport, setApplyingImport] = useState(false);
  const [importScan, setImportScan] = useState<AslImportScanResult | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const [importSelectedNodes, setImportSelectedNodes] = useState<string[]>([]);
  const [importReplacePlaceholders, setImportReplacePlaceholders] = useState(true);
  const [importOverwriteExisting, setImportOverwriteExisting] = useState(false);
  const [importIaxPortOpt, setImportIaxPortOpt] = useState(true);
  const [importRemoteNodesOpt, setImportRemoteNodesOpt] = useState(true);
  const [importManagerSecretOpt, setImportManagerSecretOpt] = useState(true);
  const [importConvertAndDeploy, setImportConvertAndDeploy] = useState(false);
  const [importResultBanner, setImportResultBanner] = useState<AslImportApplyResponse | null>(null);
  const [repairingBridge, setRepairingBridge] = useState(false);
  const [repairBanner, setRepairBanner] = useState<{
    message: string;
    repairs: string[];
    warnings: string[];
    linkedPairs: Array<{ spoke: string; hub: string; linked: boolean; error?: string }>;
  } | null>(null);

  const handleRepairCrossModeBridging = async () => {
    setRepairingBridge(true);
    setSaveError(null);
    setRepairBanner(null);
    try {
      const res = await authFetch('/api/allstar/repair-crossmode-bridging', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || `Repair failed (${res.status})`);
      }
      if (data.allstar) {
        setDraft(normalizeDraft(data.allstar));
      }
      setRepairBanner({
        message: data.message || 'Cross-mode bridging audit complete.',
        repairs: Array.isArray(data.repairs) ? data.repairs : [],
        warnings: Array.isArray(data.warnings) ? data.warnings : [],
        linkedPairs: Array.isArray(data.linkedPairs) ? data.linkedPairs : [],
      });
      onImportComplete?.();
    } catch (err) {
      setSaveError((err as Error).message);
    } finally {
      setRepairingBridge(false);
    }
  };

  useEffect(() => {
    if (nodeModalOpen) return;
    const next = normalizeDraft(allstar);
    draftRef.current = next;
    setDraft(next);
    setSelectedNodeId((curr) =>
      next.nodes?.some((n) => n.id === curr) ? curr : next.nodes?.[0]?.id ?? 'asl-node-1'
    );
  }, [allstar, nodeModalOpen]);

  useEffect(() => {
    if (!autoAddNodeTrigger || autoAddNodeTrigger <= lastAutoAddTriggerRef.current) {
      return;
    }
    lastAutoAddTriggerRef.current = autoAddNodeTrigger;
    const currentNodes = getAllStarNodes(draft);
    const existingPlaceholder = currentNodes.find(
      (n) => classifyAslNodeNumber(n.nodeNumber).kind === 'placeholder'
    );
    if (existingPlaceholder) {
      nodeModalSnapshotRef.current = JSON.parse(JSON.stringify(draft)) as AllStarConfig;
      setSelectedNodeId(existingPlaceholder.id);
      setNodeModalIsNew(false);
      setNodeModalOpen(true);
      setSaveError(null);
      setVerifyFeedback(null);
      return;
    }
    const newId = `asl-node-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const freePorts = suggestNextFreeUsrpPorts(bridges, currentNodes);
    const newNode: AllStarNodeConfig = {
      id: newId,
      label: 'New ASL Node',
      nodeNumber: '0000',
      nodePassword: '',
      registrationServer: currentNodes[0]?.registrationServer || 'register.allstarlink.org',
      enableHttpRegistration: false,
      rxChannel: 'usrp',
      usrpTxPort: freePorts.usrpTxPort,
      usrpRxPort: freePorts.usrpRxPort,
      duplex: 0,
      linkToLink: false,
      idRecording: `|i${station.callsign}/R`,
      idTimeSec: 540,
      politeIdMs: 30000,
      hangTimeMs: 100,
      txTimeoutSec: 180,
      statpostEnabled: true,
      statpostUrl: 'http://stats.allstarlink.org/uhandler',
      startupMacro: '',
    };
    nodeModalSnapshotRef.current = JSON.parse(JSON.stringify(draft)) as AllStarConfig;
    setDraft((prev) => {
      const prevNodes = getAllStarNodes(prev);
      if (prevNodes.some((n) => classifyAslNodeNumber(n.nodeNumber).kind === 'placeholder')) {
        return prev;
      }
      return normalizeDraft({
        ...prev,
        nodes: [...prevNodes, newNode],
      });
    });
    setSelectedNodeId(newId);
    setNodeModalIsNew(true);
    setNodeModalOpen(true);
    setSaveError(null);
    setVerifyFeedback(null);
  }, [autoAddNodeTrigger, bridges, draft, station.callsign]);

  const nodes = useMemo(() => getAllStarNodes(draft), [draft]);
  const selectedNode = useMemo(
    () => nodes.find((n) => n.id === selectedNodeId) ?? nodes[0] ?? null,
    [nodes, selectedNodeId]
  );
  const selectedNodeClass = useMemo(
    () => classifyAslNodeNumber(selectedNode?.nodeNumber ?? ''),
    [selectedNode?.nodeNumber]
  );

  const isDirty = useMemo(
    () => JSON.stringify(normalizeDraft(draft)) !== JSON.stringify(normalizedInitial),
    [draft, normalizedInitial]
  );

  const duplicateNodeNumbers = useMemo(() => {
    const counts = new Map<string, number>();
    for (const n of nodes) {
      const clean = n.nodeNumber.replace(/\D/g, '').trim();
      const numeric = clean ? Number(clean) : 0;
      if (clean && Number.isInteger(numeric) && numeric > 0) {
        const canonical = String(numeric);
        counts.set(canonical, (counts.get(canonical) ?? 0) + 1);
      }
    }
    return new Set(
      Array.from(counts.entries())
        .filter(([, count]) => count > 1)
        .map(([num]) => num)
    );
  }, [nodes]);

  const managerSecretInvalid = useMemo(() => {
    const trimmed = (draft.managerAdminSecret ?? '').trim();
    return !trimmed || /[\r\n;[\]]/.test(trimmed);
  }, [draft.managerAdminSecret]);

  const usrpConflicts = useMemo(
    () => detectAslUsrpPortConflicts(bridges, nodes),
    [bridges, nodes]
  );

  const selectedNodeConflicts = useMemo(
    () => (selectedNode ? usrpConflicts.filter((c) => c.nodeId === selectedNode.id) : []),
    [usrpConflicts, selectedNode]
  );

  const suggestedFreePorts = useMemo(
    () => suggestNextFreeUsrpPorts(bridges, nodes, selectedNode?.id),
    [bridges, nodes, selectedNode?.id]
  );

  const applyNodesUpdate = (
    updater: (current: AllStarNodeConfig[]) => AllStarNodeConfig[],
    alsoUpdateEchoAstNode?: { from: string; to: string }
  ) => {
    setSavedFeedback(false);
    setSaveError(null);
    setDraft((prev) => {
      const currentNodes = getAllStarNodes(prev);
      const nextNodes = updater(currentNodes);
      const primary = nextNodes[0];
      const nextEchoAst =
        alsoUpdateEchoAstNode &&
        (!prev.echolink.astNode || prev.echolink.astNode === alsoUpdateEchoAstNode.from)
          ? alsoUpdateEchoAstNode.to
          : prev.echolink.astNode;
      const nextDraft = normalizeDraft({
        ...prev,
        nodes: nextNodes,
        nodeNumber: primary?.nodeNumber ?? '',
        echolink: {
          ...prev.echolink,
          astNode: nextEchoAst,
        },
      });
      draftRef.current = nextDraft;
      return nextDraft;
    });
  };

  const updateSelectedNode = (patch: Partial<AllStarNodeConfig>) => {
    if (!selectedNode) return;
    const prevNum = selectedNode.nodeNumber;
    const echoSync =
      patch.nodeNumber !== undefined && selectedNode.id === nodes[0]?.id
        ? { from: prevNum, to: patch.nodeNumber }
        : undefined;
    applyNodesUpdate(
      (curr) => curr.map((n) => (n.id === selectedNode.id ? { ...n, ...patch } : n)),
      echoSync
    );
  };

  const remoteNodes: RemoteAslNodeEntry[] = Array.isArray(draft.remoteNodes)
    ? draft.remoteNodes
    : [];

  const handleAddRemoteNode = () => {
    setSavedFeedback(false);
    setSaveError(null);
    const nextEntry: RemoteAslNodeEntry = {
      id: `remote-node-${Date.now().toString(36)}`,
      nodeNumber: '',
      host: '',
      port: 4569,
      remoteNodeNumber: '',
      context: 'radio',
      password: '',
      comment: '',
      enabled: true,
    };
    setDraft((prev) => ({
      ...prev,
      remoteNodes: [...(prev.remoteNodes ?? []), nextEntry],
    }));
  };

  const handleUpdateRemoteNode = (id: string, patch: Partial<RemoteAslNodeEntry>) => {
    setSavedFeedback(false);
    setSaveError(null);
    setDraft((prev) => ({
      ...prev,
      remoteNodes: (prev.remoteNodes ?? []).map((entry) =>
        entry.id === id ? { ...entry, ...patch } : entry
      ),
    }));
  };

  const handleRemoveRemoteNode = (id: string) => {
    setSavedFeedback(false);
    setSaveError(null);
    setDraft((prev) => ({
      ...prev,
      remoteNodes: (prev.remoteNodes ?? []).filter((entry) => entry.id !== id),
    }));
  };

  const selectedVerifyKey = selectedNode
    ? `${selectedNode.id}|${selectedNode.nodeNumber.trim()}|${selectedNode.nodePassword}|${selectedNode.registrationServer.trim()}|${draft.iaxPort}`
    : '';
  const activeVerifyFeedback =
    verifyFeedback && verifyFeedback.key === selectedVerifyKey ? verifyFeedback : null;

  const handleVerifySelectedNode = async () => {
    if (!selectedNode || selectedNodeClass.kind !== 'public') return;
    if (!selectedNode.nodePassword.trim()) {
      setVerifyFeedback({
        key: selectedVerifyKey,
        verified: false,
        message: 'Enter your AllStarLink portal node password before verifying.',
      });
      return;
    }
    setVerifyingNode(true);
    setSaveError(null);
    try {
      const res = await authFetch('/api/allstar/verify-node', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          nodeNumber: selectedNode.nodeNumber,
          nodePassword: selectedNode.nodePassword,
          registrationServer: selectedNode.registrationServer,
          iaxPort: draft.iaxPort,
        }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        verified?: boolean;
        message?: string;
        error?: string;
      };
      setVerifyFeedback({
        key: selectedVerifyKey,
        verified: Boolean(res.ok && body.verified),
        message:
          body.message ??
          body.error ??
          (res.ok
            ? `Node ${selectedNodeClass.clean} verified with AllStarLink registration server.`
            : 'AllStarLink node verification failed.'),
      });
    } catch {
      setVerifyFeedback({
        key: selectedVerifyKey,
        verified: false,
        message: 'Unable to reach backend verification endpoint.',
      });
    } finally {
      setVerifyingNode(false);
    }
  };

  const handleScanSoundCards = async () => {
    setScanningSoundCards(true);
    setSoundCardsMessage(null);
    try {
      const res = await authFetch('/api/allstar/sound-cards', { cache: 'no-store' });
      if (!res.ok) {
        setSoundCardsMessage('Unable to run asl-find-sound on host.');
        return;
      }
      const data = (await res.json()) as {
        available: boolean;
        cards: AslSoundCard[];
        rawOutput?: string;
        message?: string;
      };
      setSoundCards(Array.isArray(data.cards) ? data.cards : []);
      setSoundCardsRaw(data.rawOutput ?? '');
      setSoundCardsScanned(true);
      if (data.message) {
        setSoundCardsMessage(data.message);
      } else if (data.cards.length === 0) {
        setSoundCardsMessage('asl-find-sound completed with no USB sound cards detected.');
      }
    } catch {
      setSoundCardsMessage('Failed to query USB sound cards from backend.');
    } finally {
      setScanningSoundCards(false);
    }
  };

  const isSelectedAllScan = selectedNode?.rxChannel === 'simpleusb-allscan';
  const isSelectedCmedia = selectedNode?.rxChannel === 'simpleusb-cmedia';
  const isSelectedHotSpotRadioDuplex =
    selectedNode?.rxChannel === 'simpleusb-hotspotradio-duplex';
  const isSelectedHotSpotRadioPiHat =
    selectedNode?.rxChannel === 'simpleusb-hotspotradio-pihat';
  const isSelectedRimLiteRt97l =
    selectedNode?.rxChannel === 'simpleusb-rim-lite-rt97l';
  const selectedSimpleUsbProfile = getSimpleUsbProfile(selectedNode?.rxChannel);

  const selectedSimpleUsb = useMemo(
    () => normalizeSimpleUsbSettings(selectedNode?.simpleusb, selectedSimpleUsbProfile),
    [selectedNode?.simpleusb, selectedSimpleUsbProfile]
  );

  // Map USB sound card devstr -> existing ASL node numbers (excluding the node currently being edited)
  const soundCardOtherNodesMap = useMemo(() => {
    const map = new Map<string, Set<string>>();
    const add = (dev: string, nodeNum: string) => {
      const cleanDev = dev.trim();
      const cleanNode = nodeNum.trim();
      if (!cleanDev || !cleanNode || cleanNode === '0000') return;
      let set = map.get(cleanDev);
      if (!set) {
        set = new Set<string>();
        map.set(cleanDev, set);
      }
      set.add(cleanNode);
    };

    const currentNodeId = selectedNode?.id ?? '';
    const currentNodeNum = (selectedNode?.nodeNumber ?? '').trim();

    // 1. Existing nodes in the Console ASL configuration
    for (const node of nodes) {
      if (node.id === currentNodeId) continue;
      if (node.rxChannel?.startsWith('simpleusb') && node.simpleusb?.devstr) {
        add(node.simpleusb.devstr, node.nodeNumber || node.label || node.id);
      }
    }

    // 2. Backend-detected assignments from /etc/asterisk/simpleusb.conf
    for (const card of soundCards) {
      if (!Array.isArray(card.assignedNodes)) continue;
      for (const assignedNum of card.assignedNodes) {
        if (!nodeModalIsNew && currentNodeNum && assignedNum === currentNodeNum) continue;
        add(card.devstr, assignedNum);
      }
    }

    const result = new Map<string, string[]>();
    for (const [dev, set] of map.entries()) {
      result.set(
        dev,
        Array.from(set).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
      );
    }
    return result;
  }, [nodes, selectedNode?.id, selectedNode?.nodeNumber, soundCards, nodeModalIsNew]);

  const updateSelectedSimpleUsb = (patch: Partial<SimpleUsbNodeSettings>) => {
    updateSelectedNode({
      simpleusb: normalizeSimpleUsbSettings(
        {
          ...selectedSimpleUsb,
          ...patch,
        },
        selectedSimpleUsbProfile
      ),
    });
  };

  const handleSelectSimpleUsbChip = (chipModel: SimpleUsbChipModel) => {
    const preset = SIMPLEUSB_CHIP_PRESETS[chipModel];
    updateSelectedSimpleUsb({
      chipModel,
      hdwtype: preset.hdwtype,
      carrierfrom: preset.carrierfrom,
      invertptt: preset.invertptt,
      rxmixerset: preset.rxmixerset,
      txmixaset: preset.txmixaset,
    });
  };

  const handleSelectSimpleUsbOperatingMode = (operatingMode: 'simplex' | 'duplex') => {
    const nextRptDuplex: AslDuplexMode = operatingMode === 'duplex' ? 2 : 1;
    const nextUsbDuplex = operatingMode === 'duplex';
    updateSelectedNode({
      duplex: nextRptDuplex,
      simpleusb: normalizeSimpleUsbSettings(
        {
          ...selectedSimpleUsb,
          operatingMode,
          duplex: nextUsbDuplex,
        },
        selectedSimpleUsbProfile
      ),
    });
  };

  const handleSelectSoundCard = (card: AslSoundCard) => {
    const label = [card.usbId, card.description].filter(Boolean).join(' ').trim();
    const targetRx: AslRxChannelType = isSelectedRimLiteRt97l
      ? 'simpleusb-rim-lite-rt97l'
      : isSelectedHotSpotRadioDuplex
      ? 'simpleusb-hotspotradio-duplex'
      : isSelectedHotSpotRadioPiHat
      ? 'simpleusb-hotspotradio-pihat'
      : isSelectedAllScan
      ? 'simpleusb-allscan'
      : isSelectedCmedia
      ? 'simpleusb-cmedia'
      : 'simpleusb';
    updateSelectedNode({
      rxChannel: targetRx,
      simpleusb: normalizeSimpleUsbSettings(
        {
          ...selectedSimpleUsb,
          devstr: card.devstr,
          soundCardLabel: label,
        },
        selectedSimpleUsbProfile
      ),
    });
  };

  const applyRimLiteRt97lPreset = () => {
    if (!selectedNode) return;
    const nextUsb: SimpleUsbNodeSettings = {
      ...DEFAULT_RIM_LITE_RT97L_SIMPLEUSB,
      devstr: selectedNode.simpleusb?.devstr ?? '',
      soundCardLabel: selectedNode.simpleusb?.soundCardLabel ?? '',
    };
    updateSelectedNode({
      rxChannel: 'simpleusb-rim-lite-rt97l',
      duplex: nextUsb.duplex ? 2 : 1,
      simpleusb: nextUsb,
    });
    if (!soundCardsScanned && !scanningSoundCards) {
      void handleScanSoundCards();
    }
  };

  const handleResetSimpleUsbDefaults = () => {
    const defaults = isSelectedRimLiteRt97l
      ? DEFAULT_RIM_LITE_RT97L_SIMPLEUSB
      : isSelectedHotSpotRadioDuplex
      ? DEFAULT_HOTSPOTRADIO_DUPLEX_SIMPLEUSB
      : isSelectedHotSpotRadioPiHat
      ? DEFAULT_HOTSPOTRADIO_PIHAT_SIMPLEUSB
      : isSelectedAllScan
      ? DEFAULT_ALLSCAN_UCI_SIMPLEUSB
      : isSelectedCmedia
      ? DEFAULT_CMEDIA_SIMPLEUSB
      : DEFAULT_SHARI_SIMPLEUSB;
    const targetRx: AslRxChannelType = isSelectedRimLiteRt97l
      ? 'simpleusb-rim-lite-rt97l'
      : isSelectedHotSpotRadioDuplex
      ? 'simpleusb-hotspotradio-duplex'
      : isSelectedHotSpotRadioPiHat
      ? 'simpleusb-hotspotradio-pihat'
      : isSelectedAllScan
      ? 'simpleusb-allscan'
      : isSelectedCmedia
      ? 'simpleusb-cmedia'
      : 'simpleusb';
    updateSelectedNode({
      rxChannel: targetRx,
      duplex: defaults.duplex ? 2 : 1,
      ...(isSelectedHotSpotRadioDuplex ? { hangTimeMs: 1000 } : {}),
      simpleusb: {
        ...defaults,
        devstr: selectedSimpleUsb.devstr,
        soundCardLabel: selectedSimpleUsb.soundCardLabel,
      },
    });
  };

  const handleRxChannelChange = (nextChannel: AslRxChannelType) => {
    if (!selectedNode) return;
    if (nextChannel === 'simpleusb-rim-lite-rt97l') {
      setRt97lModalState({ mode: 'apply' });
      return;
    }
    if (nextChannel === 'usrp') {
      const currentTx = selectedNode.usrpTxPort;
      const currentRx = selectedNode.usrpRxPort;
      const candidateNode: AllStarNodeConfig = {
        ...selectedNode,
        rxChannel: 'usrp',
        usrpTxPort: currentTx,
        usrpRxPort: currentRx,
      };
      const testNodes = nodes.map((n) => (n.id === selectedNode.id ? candidateNode : n));
      const hasMissingOrConflict =
        !currentTx ||
        !currentRx ||
        detectAslUsrpPortConflicts(bridges, testNodes).some((c) => c.nodeId === selectedNode.id);

      if (hasMissingOrConflict) {
        const free = suggestNextFreeUsrpPorts(bridges, nodes, selectedNode.id);
        updateSelectedNode({
          rxChannel: 'usrp',
          duplex: 0,
          linkToLink: selectedNode.linkToLink ?? false,
          usrpTxPort: free.usrpTxPort,
          usrpRxPort: free.usrpRxPort,
        });
        return;
      }
      updateSelectedNode({
        rxChannel: 'usrp',
        duplex: 0,
        linkToLink: selectedNode.linkToLink ?? false,
      });
      return;
    } else if (nextChannel === 'dahdi-pseudo') {
      updateSelectedNode({
        rxChannel: 'dahdi-pseudo',
        duplex: selectedNode.duplex === 0 && !selectedNode.linkToLink ? 2 : selectedNode.duplex,
      });
      return;
    } else if (isSimpleUsbChannel(nextChannel)) {
      const targetProfile = getSimpleUsbProfile(nextChannel);
      const baseDefaults =
        nextChannel === 'simpleusb-hotspotradio-duplex'
          ? DEFAULT_HOTSPOTRADIO_DUPLEX_SIMPLEUSB
          : nextChannel === 'simpleusb-hotspotradio-pihat'
          ? DEFAULT_HOTSPOTRADIO_PIHAT_SIMPLEUSB
          : nextChannel === 'simpleusb-allscan'
          ? DEFAULT_ALLSCAN_UCI_SIMPLEUSB
          : nextChannel === 'simpleusb-cmedia'
          ? DEFAULT_CMEDIA_SIMPLEUSB
          : DEFAULT_SHARI_SIMPLEUSB;
      const applyPresetDefaults =
        !isSimpleUsbChannel(selectedNode.rxChannel) || selectedNode.rxChannel !== nextChannel;
      const nextUsb =
        selectedNode.simpleusb && !applyPresetDefaults
          ? normalizeSimpleUsbSettings(selectedNode.simpleusb, targetProfile)
          : {
              ...baseDefaults,
              devstr: selectedNode.simpleusb?.devstr ?? '',
              soundCardLabel: selectedNode.simpleusb?.soundCardLabel ?? '',
            };
      updateSelectedNode({
        rxChannel: nextChannel,
        duplex: nextUsb.duplex ? 2 : 1,
        ...(nextChannel === 'simpleusb-hotspotradio-duplex' && applyPresetDefaults
          ? { hangTimeMs: 1000 }
          : {}),
        simpleusb: nextUsb,
      });
      if (!soundCardsScanned && !scanningSoundCards) {
        void handleScanSoundCards();
      }
      return;
    }
    updateSelectedNode({ rxChannel: nextChannel });
  };

  const handleOpenEditNode = (nodeId: string) => {
    nodeModalSnapshotRef.current = JSON.parse(JSON.stringify(draft)) as AllStarConfig;
    setSelectedNodeId(nodeId);
    setNodeModalIsNew(false);
    setSaveError(null);
    setVerifyFeedback(null);
    setNodeModalOpen(true);
  };

  const handleCancelNodeModal = () => {
    if (saving) return;
    if (nodeModalSnapshotRef.current) {
      const restored = normalizeDraft(nodeModalSnapshotRef.current);
      setDraft(restored);
      setSelectedNodeId((curr) =>
        restored.nodes?.some((n) => n.id === curr) ? curr : restored.nodes?.[0]?.id ?? ''
      );
      nodeModalSnapshotRef.current = null;
    }
    setSaveError(null);
    setNodeModalOpen(false);
    setNodeModalIsNew(false);
  };

  useEffect(() => {
    if (!nodeModalOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !saving) {
        if (rt97lModalState) {
          setRt97lModalState(null);
          return;
        }
        if (nodeModalSnapshotRef.current) {
          const restored = normalizeDraft(nodeModalSnapshotRef.current);
          setDraft(restored);
          setSelectedNodeId((curr) =>
            restored.nodes?.some((n) => n.id === curr) ? curr : restored.nodes?.[0]?.id ?? ''
          );
          nodeModalSnapshotRef.current = null;
        }
        setSaveError(null);
        setNodeModalOpen(false);
        setNodeModalIsNew(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [nodeModalOpen, saving, rt97lModalState]);

  const handleAddNode = () => {
    const freePorts = suggestNextFreeUsrpPorts(bridges, nodes);
    const newId = `asl-node-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const newNode: AllStarNodeConfig = {
      id: newId,
      label: 'ASL3 Node',
      nodeNumber: '',
      nodePassword: '',
      registrationServer: selectedNode?.registrationServer || 'register.allstarlink.org',
      enableHttpRegistration: false,
      rxChannel: 'usrp',
      usrpTxPort: freePorts.usrpTxPort,
      usrpRxPort: freePorts.usrpRxPort,
      duplex: 0,
      linkToLink: false,
      idRecording: station.callsign ? `|i${station.callsign}/R` : '',
      idTimeSec: 540,
      politeIdMs: 30000,
      hangTimeMs: 100,
      txTimeoutSec: 180,
      statpostEnabled: true,
      statpostUrl: 'http://stats.allstarlink.org/uhandler',
      startupMacro: '',
    };

    nodeModalSnapshotRef.current = JSON.parse(JSON.stringify(draft)) as AllStarConfig;
    setSaveError(null);
    setVerifyFeedback(null);
    applyNodesUpdate((curr) => [...curr, newNode]);
    setSelectedNodeId(newId);
    setNodeModalIsNew(true);
    setNodeModalOpen(true);
  };

  const handleDeleteNode = (nodeId: string) => {
    const remaining = nodes.filter((n) => n.id !== nodeId);
    applyNodesUpdate(() => remaining);
    if (selectedNodeId === nodeId) {
      setSelectedNodeId(remaining[0]?.id ?? '');
      if (nodeModalOpen) {
        setNodeModalOpen(false);
        setNodeModalIsNew(false);
        nodeModalSnapshotRef.current = null;
      }
    }
  };

  const handleSwapSelectedUsrpPorts = () => {
    if (!selectedNode) return;
    updateSelectedNode({
      usrpTxPort: selectedNode.usrpRxPort ?? 32001,
      usrpRxPort: selectedNode.usrpTxPort ?? 34001,
    });
  };

  const handleApplySuggestedPorts = () => {
    updateSelectedNode({
      usrpTxPort: suggestedFreePorts.usrpTxPort,
      usrpRxPort: suggestedFreePorts.usrpRxPort,
    });
  };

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

  const sanitizeDraftForSave = (source: AllStarConfig): AllStarConfig => {
    const normalized = normalizeDraft(source);
    const cleanedNodes = (normalized.nodes ?? []).map((n) => ({
      ...n,
      startupMacro: (n.startupMacro ?? '')
        .replace(/[\r\n;[\]]/g, '')
        .replace(/^\s*startup_macro\s*=\s*/i, '')
        .trim()
        .slice(0, 128),
    }));
    return normalizeDraft({
      ...normalized,
      nodes: cleanedNodes,
    });
  };

  const handleSave = async (e?: React.FormEvent): Promise<boolean> => {
    if (e) e.preventDefault();
    setSaveError(null);
    setSaving(true);
    try {
      const payload = sanitizeDraftForSave(draftRef.current);
      draftRef.current = payload;
      setDraft(payload);
      const res = await onSaveAllStar(payload);
      if (!res.ok) {
        setSaveError(res.error ?? 'Failed to save AllStarLink settings.');
        return false;
      }
      setSavedFeedback(true);
      window.setTimeout(() => setSavedFeedback(false), 2400);
      return true;
    } finally {
      setSaving(false);
    }
  };

  const handleSaveNodeModal = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const ok = await handleSave();
    if (ok) {
      nodeModalSnapshotRef.current = null;
      setNodeModalOpen(false);
      setNodeModalIsNew(false);
    }
  };

  const handleSaveAndDeployNodeModal = async () => {
    setSaveError(null);
    setDeploying(true);
    try {
      const ok = await handleSave();
      if (!ok) return;
      const result = await onDeployAllStar(true);
      if (result) {
        setDeployResult(result);
      }
      nodeModalSnapshotRef.current = null;
      setNodeModalOpen(false);
      setNodeModalIsNew(false);
    } finally {
      setDeploying(false);
    }
  };

  const handleDeploy = async () => {
    setSaveError(null);
    setDeploying(true);
    try {
      const payload = sanitizeDraftForSave(draftRef.current);
      draftRef.current = payload;
      setDraft(payload);
      const saveRes = await onSaveAllStar(payload);
      if (!saveRes.ok) {
        setSaveError(saveRes.error ?? 'Failed to save AllStarLink settings before deploy.');
        return;
      }
      const result = await onDeployAllStar(true);
      if (result) {
        setDeployResult(result);
      }
    } finally {
      setDeploying(false);
    }
  };

  const handleOpenImportScan = async () => {
    setImportModalOpen(true);
    setScanningImport(true);
    setImportError(null);
    setImportScan(null);
    try {
      const res = await authFetch('/api/allstar/import/scan', { cache: 'no-store' });
      const data = (await res.json().catch(() => ({}))) as AslImportScanResult & { error?: string };
      if (!res.ok) {
        setImportError(data.error || `Scan failed (HTTP ${res.status}).`);
        return;
      }
      setImportScan(data);
      // Auto-check all non-placeholder nodes that aren't already in the console
      const defaultChecked = (data.nodes ?? [])
        .filter((c) => !c.isFactoryPlaceholder && !c.alreadyInConsole)
        .map((c) => c.node.nodeNumber);
      setImportSelectedNodes(
        defaultChecked.length > 0
          ? defaultChecked
          : (data.nodes ?? []).filter((c) => !c.isFactoryPlaceholder).map((c) => c.node.nodeNumber)
      );
      setImportOverwriteExisting(
        defaultChecked.length === 0 && (data.nodes ?? []).some((c) => c.alreadyInConsole)
      );
      setImportIaxPortOpt(data.iaxPort !== null);
      setImportRemoteNodesOpt((data.remoteNodes?.length ?? 0) > 0);
      setImportManagerSecretOpt(Boolean(data.managerAdminSecretFound));
      setImportConvertAndDeploy(false);
    } catch {
      setImportError('Unable to scan /etc/asterisk/ on the backend.');
    } finally {
      setScanningImport(false);
    }
  };

  const handleApplyImport = async () => {
    setApplyingImport(true);
    setImportError(null);
    try {
      const res = await authFetch('/api/allstar/import/apply', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          selectedNodeNumbers: importSelectedNodes,
          replacePlaceholderNodes: importReplacePlaceholders,
          overwriteExisting: importOverwriteExisting,
          importIaxPort: importIaxPortOpt,
          importRemoteNodes: importRemoteNodesOpt,
          importManagerSecret: importManagerSecretOpt,
          convertAndDeployNow: importConvertAndDeploy,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as AslImportApplyResponse & { error?: string };
      if (!res.ok || !data.ok) {
        setImportError(data.error || `Import failed (HTTP ${res.status}).`);
        return;
      }
      const next = normalizeDraft(data.allstar);
      setDraft(next);
      setSelectedNodeId(next.nodes?.[0]?.id ?? 'asl-node-1');
      setImportResultBanner(data);
      if (data.deployResult) {
        setDeployResult(data.deployResult);
      }
      setImportModalOpen(false);
      onImportComplete?.();
    } catch {
      setImportError('Failed to apply imported ASL3 configuration.');
    } finally {
      setApplyingImport(false);
    }
  };

  const isUsingSuggested =
    Boolean(selectedNode) &&
    selectedNode?.usrpTxPort === suggestedFreePorts.usrpTxPort &&
    selectedNode?.usrpRxPort === suggestedFreePorts.usrpRxPort;

  return (
    <div className="space-y-6">
      {/* Top Action & Status Bar */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-md border border-[#222B38] bg-[#11161D] px-5 py-4">
        <div>
          <h2 className="text-sm font-semibold text-[#EEF2F6]">
            {activeSection === 'echolink'
              ? 'EchoLink Integration (chan_echolink.so)'
              : activeSection === 'remote-lan'
              ? 'Remote / LAN Nodes (/etc/asterisk/rpt.d/nodes.conf)'
              : 'AllStarLink 3 (ASL3) Node Configuration'}
          </h2>
          <p className="mt-0.5 text-xs text-[#94A3B8]">
            {activeSection === 'echolink' ? (
              <>
                Configure <span className="font-mono text-[#CBD5E1]">/etc/asterisk/echolink.conf</span> and link your EchoLink sysop station into a local ASL3 node
              </>
            ) : activeSection === 'remote-lan' ? (
              <>
                Map remote or local LAN AllStarLink nodes inside <span className="font-mono text-[#CBD5E1]">/etc/asterisk/rpt.d/nodes.conf</span>
              </>
            ) : (
              <>
                Configure ASL3 nodes, USRP / SimpleUSB drivers (CM108 / CM119, SHARI, AllScan UCI), per-node SimpleUSB Tune, and IAX2/AMI settings in{' '}
                <span className="font-mono text-[#CBD5E1]">/etc/asterisk/</span>
              </>
            )}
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
              setDraft(normalizedInitial);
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

      {/* Save Error Banner */}
      {saveError && (
        <div
          role="alert"
          className="flex items-start gap-3 rounded-md border border-[#DC2626]/50 bg-[#261114] px-4 py-3 text-xs text-[#FCA5A5]"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#EF4444]" />
          <div className="font-mono text-[11px]">{saveError}</div>
        </div>
      )}

      {/* Global USRP Port Conflict Alert */}
      {usrpConflicts.length > 0 && (
        <div
          role="alert"
          className="flex items-start gap-3 rounded-md border border-[#DC2626]/50 bg-[#261114] px-4 py-3 text-xs text-[#FCA5A5]"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#EF4444]" />
          <div>
            <div className="font-semibold text-[#FEE2E2]">USRP Port Conflict Detected</div>
            <ul className="mt-1 space-y-0.5 font-mono text-[11px]">
              {Array.from(new Set(usrpConflicts.map((c) => c.reason))).map((reason) => (
                <li key={reason}>{reason}</li>
              ))}
            </ul>
          </div>
        </div>
      )}

      {importResultBanner && (
        <div className="rounded-md border border-[#22C55E]/40 bg-[#0D2115] px-4 py-3 text-xs text-[#86EFAC]">
          <div className="flex items-start justify-between gap-3">
            <div>
              <div className="font-semibold">
                Imported Existing ASL3 Configuration — {importResultBanner.importedCount} node(s) added
                {importResultBanner.updatedCount > 0 ? `, ${importResultBanner.updatedCount} updated` : ''}
                {importResultBanner.importedRemoteCount > 0
                  ? `, ${importResultBanner.importedRemoteCount} LAN/remote node(s)`
                  : ''}
                {importResultBanner.iaxPortApplied ? ` · IAX2 UDP ${importResultBanner.iaxPortApplied}` : ''}
                {importResultBanner.managerSecretApplied ? ' · Preserved AMI [admin] secret' : ''}.
              </div>
              {importResultBanner.backupDir && (
                <div className="mt-1 font-mono text-[11px] opacity-90">
                  Backup created at {importResultBanner.backupDir}
                  {importResultBanner.cleanedFiles && importResultBanner.cleanedFiles.length > 0
                    ? ` · Cleaned: ${importResultBanner.cleanedFiles.join(', ')}`
                    : ''}
                </div>
              )}
              {!importResultBanner.deployResult && (
                <div className="mt-1 text-[11px] text-[#BBF7D0]">
                  Review the imported nodes below, then click <strong>Write Configs &amp; Restart Asterisk</strong> when ready to convert them to managed{' '}
                  <span className="font-mono">/etc/asterisk/rpt.d/dvswitch-asl-&lt;node&gt;.conf</span> files.
                </div>
              )}
            </div>
            <button
              type="button"
              onClick={() => setImportResultBanner(null)}
              className="text-[#86EFAC]/70 hover:text-[#86EFAC] cursor-pointer"
              aria-label="Dismiss import notice"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {repairBanner && (
        <div
          className={`rounded-md border px-4 py-3 text-xs ${
            repairBanner.warnings.length > 0
              ? 'border-[#F59E0B]/40 bg-[#1F170A] text-[#FCD34D]'
              : 'border-[#22C55E]/40 bg-[#0D2115] text-[#86EFAC]'
          }`}
        >
          <div className="flex items-start justify-between gap-3">
            <div className="space-y-1.5">
              <div className="font-semibold">{repairBanner.message}</div>
              {repairBanner.repairs.length > 0 && (
                <ul className="list-disc pl-4 space-y-0.5 text-[11px] opacity-95">
                  {repairBanner.repairs.map((item, idx) => (
                    <li key={idx}>{item}</li>
                  ))}
                </ul>
              )}
              {repairBanner.linkedPairs.length > 0 && (
                <div className="font-mono text-[11px] opacity-90">
                  *813 Links:{' '}
                  {repairBanner.linkedPairs
                    .map((p) => `${p.spoke}↔${p.hub} (${p.linked ? 'OK' : 'pending'})`)
                    .join(' · ')}
                </div>
              )}
              {repairBanner.warnings.length > 0 && (
                <div className="font-mono text-[11px] text-[#FCA5A5]">
                  {repairBanner.warnings.join(' | ')}
                </div>
              )}
            </div>
            <button
              type="button"
              onClick={() => setRepairBanner(null)}
              className="opacity-70 hover:opacity-100 cursor-pointer"
              aria-label="Dismiss bridging audit notice"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {activeSection === 'nodes' && (
      <section className="rounded-md border border-[#222B38] bg-[#11161D]">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#222B38] px-5 py-3.5">
          <div className="flex items-center gap-2">
            <Radio className="h-4 w-4 text-[#38BDF8]" />
            <div>
              <h3 className="text-sm font-semibold text-[#EEF2F6]">
                Configured AllStarLink 3 Nodes ({nodes.length})
              </h3>
              <p className="text-xs text-[#94A3B8]">
                Manage public and private ASL3 nodes, USRP loopback ports, and SimpleUSB radio interfaces.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void handleRepairCrossModeBridging()}
              disabled={repairingBridge || saving || deploying}
              title="Audits hub duplex mode, linktolink = yes on USRP nodes, crossed USRP ports, gateway port collisions, and *813 links"
              className="inline-flex items-center gap-1.5 rounded-md border border-[#22C55E]/40 bg-[#0D2115] px-3 py-1.5 text-xs font-medium text-[#86EFAC] hover:border-[#22C55E] hover:text-[#DCFCE7] disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
            >
              {repairingBridge ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <ShieldCheck className="h-3.5 w-3.5" />
              )}
              <span>{repairingBridge ? 'Auditing...' : 'Audit & Fix Bridging'}</span>
            </button>
            <button
              type="button"
              onClick={() => void handleOpenImportScan()}
              disabled={scanningImport || saving || deploying}
              className="inline-flex items-center gap-1.5 rounded-md border border-[#38BDF8]/40 bg-[#0F2436] px-3 py-1.5 text-xs font-medium text-[#7DD3FC] hover:border-[#38BDF8] hover:text-[#E0F2FE] disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Import Existing ASL3 Nodes</span>
            </button>
            <button
              type="button"
              onClick={handleAddNode}
              className="inline-flex items-center gap-1.5 rounded-md border border-[#222B38] bg-[#181F29] px-3 py-1.5 text-xs font-medium text-[#EEF2F6] hover:border-[#38BDF8] whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Add Node</span>
            </button>
          </div>
        </div>

        {/* Global Asterisk Host Settings (iax.conf, rpt.conf [general], & manager.conf) */}
        <div className="grid grid-cols-1 gap-4 border-b border-[#222B38] bg-[#0E131A] px-5 py-3.5 md:grid-cols-3">
          <div>
            <label
              htmlFor="asl-global-iax-port"
              className="block text-xs font-medium text-[#CBD5E1]"
            >
              IAX2 UDP Port (<span className="font-mono text-[#94A3B8]">/etc/asterisk/iax.conf</span>)
            </label>
            <div className="mt-1.5 flex items-center gap-2.5">
              <input
                id="asl-global-iax-port"
                type="number"
                min={1024}
                max={65535}
                value={draft.iaxPort}
                onChange={(e) => {
                  setSavedFeedback(false);
                  setSaveError(null);
                  setDraft({ ...draft, iaxPort: Number(e.target.value) });
                }}
                className="w-28 rounded-md border border-[#222B38] bg-[#0B0F14] px-2.5 py-1.5 font-mono text-xs text-[#EEF2F6] tabular-nums focus:border-[#38BDF8] focus:outline-none"
              />
              <span className="text-[11px] text-[#94A3B8]">
                Shared IAX2 UDP port
              </span>
            </div>
          </div>

          <div>
            <label
              htmlFor="asl-node-lookup-method"
              className="block text-xs font-medium text-[#CBD5E1]"
            >
              <span className="font-mono text-[#38BDF8]">node_lookup_method</span> (
              <span className="font-mono text-[#94A3B8]">rpt.conf [general]</span>)
            </label>
            <select
              id="asl-node-lookup-method"
              value={draft.nodeLookupMethod ?? 'both'}
              onChange={(e) => {
                const val = e.target.value;
                const next = val === 'dns' || val === 'both' || val === 'file' ? val : 'both';
                setSavedFeedback(false);
                setSaveError(null);
                setDraft({ ...draft, nodeLookupMethod: next });
              }}
              className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-2.5 py-1.5 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
            >
              <option value="both">both — DNS + local rpt_extnodes file</option>
              <option value="dns">dns — AllStarLink DNS lookup only</option>
              <option value="file">file — local rpt_extnodes file only</option>
            </select>
            <p className="mt-1 text-[11px] text-[#94A3B8]">
              Written under <span className="font-mono text-[#CBD5E1]">[general]</span> in{' '}
              <span className="font-mono text-[#CBD5E1]">/etc/asterisk/rpt.conf</span>.
            </p>
          </div>

          <div>
            <label
              htmlFor="asl-manager-admin-secret"
              className="block text-xs font-medium text-[#CBD5E1]"
            >
              AMI <span className="font-mono text-[#38BDF8]">[admin]</span> Secret (
              <span className="font-mono text-[#94A3B8]">/etc/asterisk/manager.conf</span>)
            </label>
            <div className="mt-1.5 flex items-center gap-1.5">
              <input
                id="asl-manager-admin-secret"
                type={showManagerSecret ? 'text' : 'password'}
                maxLength={64}
                value={draft.managerAdminSecret ?? ''}
                onChange={(e) => {
                  const cleaned = e.target.value.replace(/[\r\n;[\]]/g, '');
                  setSavedFeedback(false);
                  setSaveError(null);
                  setDraft({ ...draft, managerAdminSecret: cleaned });
                }}
                placeholder="llcgi"
                autoComplete="new-password"
                className={`w-full rounded-md border bg-[#0B0F14] px-2.5 py-1.5 font-mono text-xs text-[#EEF2F6] focus:outline-none ${
                  managerSecretInvalid
                    ? 'border-[#DC2626] focus:border-[#EF4444]'
                    : 'border-[#222B38] focus:border-[#38BDF8]'
                }`}
              />
              <button
                type="button"
                onClick={() => setShowManagerSecret((v) => !v)}
                aria-label={showManagerSecret ? 'Hide manager.conf secret' : 'Show manager.conf secret'}
                className="rounded-md border border-[#222B38] bg-[#0B0F14] p-1.5 text-[#94A3B8] hover:text-[#EEF2F6] cursor-pointer"
              >
                {showManagerSecret ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
              </button>
            </div>
            <p className="mt-1 text-[11px] text-[#94A3B8]">
              Sets <span className="font-mono text-[#CBD5E1]">secret =</span> under{' '}
              <span className="font-mono text-[#CBD5E1]">[admin]</span> in{' '}
              <span className="font-mono text-[#CBD5E1]">manager.conf</span> for Asterisk AMI access.
            </p>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-[#1E2734] text-[#94A3B8]">
                <th className="px-5 py-2.5 font-medium">Node #</th>
                <th className="px-4 py-2.5 font-medium">Label</th>
                <th className="px-4 py-2.5 font-medium">rpt.d Config File</th>
                <th className="px-4 py-2.5 font-medium">RX Channel / USRP Ports</th>
                <th className="px-4 py-2.5 font-medium">Duplex</th>
                <th className="px-4 py-2.5 font-medium">HTTP Registration</th>
                <th className="px-5 py-2.5 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1A222E]">
              {nodes.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-5 py-6 text-center text-xs text-[#94A3B8]">
                    No AllStarLink 3 nodes configured yet. Click{' '}
                    <span className="font-medium text-[#EEF2F6]">Add Node</span> or{' '}
                    <span className="font-medium text-[#EEF2F6]">Import Existing ASL3 Nodes</span> above to get started.
                  </td>
                </tr>
              ) : (
                nodes.map((node, index) => {
                  const isEditingThis = nodeModalOpen && node.id === selectedNode?.id;
                  const nodeInfo = classifyAslNodeNumber(node.nodeNumber);
                  const cleanNum = node.nodeNumber.replace(/\D/g, '').trim();
                  const canonicalNum = nodeInfo.numeric > 0 ? String(nodeInfo.numeric) : '';
                  const isDuplicate =
                    canonicalNum !== '' && duplicateNodeNumbers.has(canonicalNum);
                  const nodeHasConflict = usrpConflicts.some((c) => c.nodeId === node.id);
                  return (
                    <tr
                      key={node.id}
                      className={`transition-colors ${
                        isEditingThis ? 'bg-[#17202D]' : 'hover:bg-[#141B25]'
                      }`}
                    >
                      <td
                        className={`px-5 py-2.5 font-mono font-semibold tabular-nums ${
                          isDuplicate ? 'text-[#FCA5A5]' : 'text-[#38BDF8]'
                        }`}
                      >
                        {cleanNum || 'New'}
                      </td>
                      <td className="px-4 py-2.5 text-[#EEF2F6]">
                        <div>
                          {node.label?.trim() || (index === 0 ? 'Primary Node' : `Node ${index + 1}`)}
                        </div>
                        {node.startupMacro?.trim() && (
                          <div className="mt-0.5 font-mono text-[10px] text-[#38BDF8]">
                            startup_macro = {node.startupMacro.trim()}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-2.5 font-mono text-[11px] tabular-nums">
                        {nodeInfo.kind === 'placeholder' ? (
                          <span className="text-[#94A3B8]">Enter node #</span>
                        ) : (
                          <span className={isDuplicate ? 'text-[#EF4444]' : 'text-[#94A3B8]'}>
                            {getAslNodeFileName(cleanNum)}
                            {isDuplicate ? ' (Duplicate)' : ''}
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-2.5 font-mono tabular-nums">
                        <span className={nodeHasConflict ? 'text-[#FCA5A5]' : 'text-[#CBD5E1]'}>
                          {rxChannelShortLabel(node)}
                        </span>
                        {nodeHasConflict && (
                          <span className="ml-2 text-[11px] text-[#EF4444]">Conflict</span>
                        )}
                      </td>
                      <td className="px-4 py-2.5 font-mono text-[#94A3B8] tabular-nums">
                        Mode {node.duplex}
                      </td>
                      <td className="px-4 py-2.5 font-mono text-[11px]">
                        {nodeInfo.kind === 'placeholder' ? (
                          <span className="text-[#64748B]">Unassigned</span>
                        ) : nodeInfo.kind === 'private' ? (
                          <span className="text-[#64748B]">Private (0001–1999)</span>
                        ) : node.nodePassword.trim() ? (
                          <span className="text-[#22C55E]">Public · HTTP Registration</span>
                        ) : (
                          <span className="text-[#94A3B8]">Public · No password set</span>
                        )}
                      </td>
                      <td className="px-5 py-2.5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleOpenEditNode(node.id)}
                            aria-label={`Edit node ${node.nodeNumber || 'New'}`}
                            className="inline-flex items-center gap-1 rounded border border-[#222B38] bg-[#181F29] px-2.5 py-1.5 text-xs font-medium text-[#CBD5E1] hover:border-[#38BDF8] hover:text-[#EEF2F6] cursor-pointer"
                          >
                            <Pencil className="h-3.5 w-3.5 text-[#38BDF8]" />
                            <span>Edit</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteNode(node.id)}
                            aria-label={`Remove node ${node.nodeNumber}`}
                            className="rounded border border-[#222B38] bg-[#0B0F14] p-1.5 text-[#94A3B8] hover:border-[#EF4444] hover:text-[#EF4444] cursor-pointer"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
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
      )}

      {/* Node Configuration Pop-Up Modal Dialog */}
      {nodeModalOpen && selectedNode && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="asl-node-modal-title"
        >
          <form
            noValidate
            onSubmit={(e) => void handleSaveNodeModal(e)}
            className="flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-md border border-[#222B38] bg-[#11161D] shadow-2xl"
          >
            {/* Modal Header */}
            <div className="flex items-start justify-between gap-3 border-b border-[#222B38] bg-[#0E131A] px-5 py-3.5">
              <div className="flex items-center gap-2.5 min-w-0">
                <Radio className="h-4 w-4 shrink-0 text-[#38BDF8]" />
                <div className="min-w-0">
                  <h3 id="asl-node-modal-title" className="text-sm font-semibold text-[#EEF2F6]">
                    {nodeModalIsNew
                      ? 'Add AllStarLink 3 Node'
                      : `Node ${selectedNode.nodeNumber || 'New'} Configuration`}
                  </h3>
                  <p className="mt-0.5 text-xs text-[#94A3B8]">
                    Written to{' '}
                    <span className="font-mono text-[#CBD5E1]">
                      /etc/asterisk/rpt.d/dvswitch-asl-{selectedNode.nodeNumber || '1999'}.conf
                    </span>{' '}
                    ·{' '}
                    <span className="font-mono text-[#38BDF8] tabular-nums">
                      [{selectedNode.nodeNumber || '1999'}] · {rxChannelShortLabel(selectedNode)}
                    </span>
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={handleCancelNodeModal}
                disabled={saving}
                className="rounded p-1 text-[#94A3B8] hover:text-[#EEF2F6] disabled:opacity-40 cursor-pointer"
                aria-label="Close node configuration modal"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Modal Scrollable Body */}
            <div className="flex-1 overflow-y-auto p-5 space-y-5">
              {saveError && (
                <div
                  role="alert"
                  className="flex items-start gap-2.5 rounded-md border border-[#DC2626]/50 bg-[#261114] px-3.5 py-2.5 text-xs text-[#FCA5A5]"
                >
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#EF4444]" />
                  <div className="font-mono text-[11px]">{saveError}</div>
                </div>
              )}

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div>
              <label className="block text-xs text-[#94A3B8]">AllStarLink Node #</label>
              <input
                type="text"
                value={selectedNode.nodeNumber}
                onChange={(e) => {
                  const num = e.target.value.replace(/\D/g, '').slice(0, 7);
                  const numericVal = num ? Number(num) : 0;
                  updateSelectedNode({
                    nodeNumber: num,
                    enableHttpRegistration:
                      numericVal >= 2000
                        ? true
                        : numericVal > 0 && numericVal < 2000
                        ? false
                        : selectedNode.enableHttpRegistration,
                  });
                }}
                placeholder="e.g. 54321 or 1999"
                className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] tabular-nums focus:border-[#38BDF8] focus:outline-none"
              />
              <p
                className={`mt-1 text-[11px] ${
                  selectedNodeClass.kind === 'public' ? 'text-[#38BDF8]' : 'text-[#94A3B8]'
                }`}
              >
                {selectedNodeClass.kind === 'placeholder'
                  ? 'Enter any private (0001–1999) or public (2000+) AllStarLink node number.'
                  : selectedNodeClass.kind === 'private'
                  ? 'Private node (0001–1999): ASL HTTP registration & status reporting (statpost) are automatically disabled.'
                  : 'Public node (2000+): optionally configure your AllStarLink portal password below for HTTP registration.'}
              </p>
            </div>

            <div>
              <label className="block text-xs text-[#94A3B8]">Node Label (Optional)</label>
              <input
                type="text"
                value={selectedNode.label ?? ''}
                onChange={(e) => updateSelectedNode({ label: e.target.value })}
                placeholder="e.g. DMR Bridge / YSF Hub"
                className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
              />
            </div>

            <div>
              <div className="flex items-center justify-between gap-2">
                <label className="block text-xs text-[#94A3B8]">CW / Voice ID String</label>
                <label className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[#CBD5E1] cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={Boolean(selectedNode.disableId)}
                    onChange={(e) => updateSelectedNode({ disableId: e.target.checked })}
                    className="h-3.5 w-3.5 accent-[#0284C7]"
                  />
                  <span>Disable IDer</span>
                </label>
              </div>
              <input
                type="text"
                value={selectedNode.idRecording}
                disabled={Boolean(selectedNode.disableId)}
                onChange={(e) => updateSelectedNode({ idRecording: e.target.value })}
                placeholder={`|i${station.callsign}/R`}
                className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] disabled:opacity-45 disabled:cursor-not-allowed focus:border-[#38BDF8] focus:outline-none"
              />
              <p className="mt-1 text-[11px] text-[#94A3B8]">
                {selectedNode.disableId ? (
                  <>
                    IDer disabled: comments out <span className="font-mono text-[#CBD5E1]">idrecording</span> and{' '}
                    <span className="font-mono text-[#CBD5E1]">idtalkover</span> in{' '}
                    <span className="font-mono text-[#CBD5E1]">rpt.conf</span>.
                  </>
                ) : (
                  <>
                    Sets both <span className="font-mono text-[#CBD5E1]">idrecording</span> and{' '}
                    <span className="font-mono text-[#CBD5E1]">idtalkover</span>. Check{' '}
                    <span className="text-[#CBD5E1]">Disable IDer</span> to comment both out.
                  </>
                )}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="block text-xs text-[#94A3B8]">RX Channel Driver</label>
              <select
                value={selectedNode.rxChannel}
                onChange={(e) => handleRxChannelChange(e.target.value as AslRxChannelType)}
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
              <div className="flex items-center justify-between gap-2">
                <label className="block text-xs text-[#94A3B8]">Duplex Mode</label>
                <label className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[#CBD5E1] cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={Boolean(selectedNode.linkToLink)}
                    onChange={(e) => updateSelectedNode({ linkToLink: e.target.checked })}
                    className="h-3.5 w-3.5 accent-[#0284C7]"
                  />
                  <span>
                    Enable{' '}
                    <code className="font-mono text-[#38BDF8]">
                      linktolink = {selectedNode.linkToLink ? 'yes' : 'no'}
                    </code>
                  </span>
                </label>
              </div>
              <select
                value={selectedNode.duplex}
                onChange={(e) =>
                  updateSelectedNode({ duplex: Number(e.target.value) as AslDuplexMode })
                }
                className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
              >
                {DUPLEX_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
              {selectedNode.linkToLink && (
                <p className="mt-1 text-[11px] text-[#94A3B8]">
                  Writes <span className="font-mono text-[#CBD5E1]">linktolink = yes</span> alongside{' '}
                  <span className="font-mono text-[#CBD5E1]">
                    duplex = {selectedNode.rxChannel === 'usrp' ? 0 : selectedNode.duplex}
                  </span>{' '}
                  so linked private USRP nodes pass telemetry and key-up frames without loop suppression.
                </p>
              )}
            </div>
          </div>

          {/* USRP Loopback Port Assignment (when RX Channel === 'usrp') */}
          {selectedNode.rxChannel === 'usrp' && (
            <div className="rounded-md border border-[#1E2734] bg-[#0B0F14]/80 p-4 space-y-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-xs font-semibold text-[#EEF2F6]">
                    USRP Loopback Ports (DVSwitch Analog_Bridge)
                  </div>
                  <div className="mt-0.5 text-[11px] text-[#94A3B8]">
                    Use the suggested non-conflicting port pair or enter custom UDP ports manually
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-[11px] text-[#94A3B8] tabular-nums">
                    Suggested free: TX {suggestedFreePorts.usrpTxPort} / RX {suggestedFreePorts.usrpRxPort}
                  </span>
                  <button
                    type="button"
                    disabled={isUsingSuggested}
                    onClick={handleApplySuggestedPorts}
                    className="inline-flex items-center gap-1.5 rounded border border-[#222B38] bg-[#181F29] px-2.5 py-1.5 text-[11px] font-medium text-[#38BDF8] hover:border-[#38BDF8] disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer"
                  >
                    <RefreshCw className="h-3 w-3" />
                    <span>{isUsingSuggested ? 'Using Suggested' : 'Use Suggested Ports'}</span>
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3 items-end">
                <div>
                  <label className="block text-xs text-[#94A3B8]">
                    USRP TX Port (ASL → Analog_Bridge rxPort)
                  </label>
                  <input
                    type="number"
                    min={1024}
                    max={65535}
                    value={selectedNode.usrpTxPort ?? 34001}
                    onChange={(e) =>
                      updateSelectedNode({ usrpTxPort: Number(e.target.value) })
                    }
                    className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] tabular-nums focus:border-[#38BDF8] focus:outline-none"
                  />
                </div>

                <div className="flex items-end gap-2">
                  <div className="min-w-0 flex-1">
                    <label className="block text-xs text-[#94A3B8]">
                      USRP RX Port (ASL ← Analog_Bridge txPort)
                    </label>
                    <input
                      type="number"
                      min={1024}
                      max={65535}
                      value={selectedNode.usrpRxPort ?? 32001}
                      onChange={(e) =>
                        updateSelectedNode({ usrpRxPort: Number(e.target.value) })
                      }
                      className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] tabular-nums focus:border-[#38BDF8] focus:outline-none"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={handleSwapSelectedUsrpPorts}
                    title="Swap USRP TX and RX ports"
                    className="inline-flex h-[34px] items-center justify-center rounded-md border border-[#222B38] bg-[#181F29] px-2.5 text-[#CBD5E1] hover:border-[#38BDF8] cursor-pointer"
                  >
                    <ArrowLeftRight className="h-3.5 w-3.5" />
                  </button>
                </div>

                <div className="rounded-md border border-[#1E2734] bg-[#11161D] px-3 py-2 font-mono text-[11px] text-[#CBD5E1] tabular-nums">
                  <div className="text-[10px] text-[#64748B]">Generated rpt.conf line</div>
                  <div className="mt-0.5 text-[#38BDF8] truncate">
                    rxchannel = USRP/127.0.0.1:{selectedNode.usrpTxPort ?? 34001}:{selectedNode.usrpRxPort ?? 32001}
                  </div>
                </div>
              </div>

              {selectedNodeConflicts.length > 0 && (
                <div className="flex items-start gap-2 rounded border border-[#DC2626]/40 bg-[#261114]/80 px-3 py-2 text-[11px] text-[#FCA5A5]">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#EF4444]" />
                  <div className="space-y-0.5 font-mono">
                    {Array.from(new Set(selectedNodeConflicts.map((c) => c.reason))).map((msg) => (
                      <div key={msg}>{msg}</div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* SimpleUSB (C-Media CM108/CM119, SHARI, or AllScan UCI) Sound Card & simpleusb.conf Assignment */}
          {isSimpleUsbChannel(selectedNode.rxChannel) && (
            <div className="rounded-md border border-[#1E2734] bg-[#0B0F14]/80 p-4 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Usb className="h-4 w-4 text-[#38BDF8]" />
                  <div>
                    <div className="text-xs font-semibold text-[#EEF2F6]">
                      {isSelectedRimLiteRt97l
                        ? 'SimpleUSB — RIM-Lite (Retevis RT97L GMRS Repeater) — CM108AH ASL3'
                        : isSelectedHotSpotRadioDuplex
                        ? 'SimpleUSB (HotSpotRadio USB Duplex Repeater) — CM119B Full-Duplex ASL3'
                        : isSelectedHotSpotRadioPiHat
                        ? 'SimpleUSB (HotSpotRadio Pi Hat) — CM119B Simplex ASL3'
                        : isSelectedCmedia
                        ? `SimpleUSB (${selectedSimpleUsb.chipModel || 'CM108'} USB Audio Interface) — Simplex & Duplex`
                        : isSelectedAllScan
                        ? 'SimpleUSB (AllScan UCI Node) — USB Sound Card & simpleusb.conf'
                        : 'SimpleUSB (SHARI Node) — USB Sound Card & simpleusb.conf'}
                    </div>
                    <div className="mt-0.5 text-[11px] text-[#94A3B8]">
                      Detect attached C-Media USB audio interfaces with{' '}
                      <span className="font-mono text-[#CBD5E1]">asl-find-sound</span> and bind the
                      selected card to node{' '}
                      <span className="font-mono text-[#CBD5E1]">
                        {selectedNode.nodeNumber || '2000'}
                      </span>{' '}
                      in <span className="font-mono text-[#CBD5E1]">rpt.conf</span> and{' '}
                      <span className="font-mono text-[#CBD5E1]">/etc/asterisk/simpleusb.conf</span>
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {isSelectedRimLiteRt97l && (
                    <button
                      type="button"
                      onClick={() => setRt97lModalState({ mode: 'info' })}
                      className="inline-flex items-center gap-1.5 rounded border border-[#F59E0B]/40 bg-[#241B0D] px-2.5 py-1.5 text-[11px] font-medium text-[#FDE68A] hover:border-[#F59E0B] cursor-pointer"
                    >
                      <Info className="h-3 w-3 text-[#F59E0B]" />
                      <span>RT97L Setup Notes</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handleResetSimpleUsbDefaults}
                    className="inline-flex items-center gap-1.5 rounded border border-[#222B38] bg-[#11161D] px-2.5 py-1.5 text-[11px] font-medium text-[#CBD5E1] hover:border-[#38BDF8] cursor-pointer"
                  >
                    <RotateCcw className="h-3 w-3" />
                    <span>
                      {isSelectedRimLiteRt97l
                        ? 'RIM-Lite RT97L Defaults'
                        : isSelectedHotSpotRadioDuplex
                        ? 'HotSpotRadio Duplex Defaults'
                        : isSelectedHotSpotRadioPiHat
                        ? 'HotSpotRadio Pi Hat Defaults'
                        : isSelectedCmedia
                        ? 'CM108/CM119 Defaults'
                        : isSelectedAllScan
                        ? 'AllScan UCI Defaults'
                        : 'SHARI Defaults'}
                    </span>
                  </button>
                  <button
                    type="button"
                    disabled={scanningSoundCards}
                    onClick={() => void handleScanSoundCards()}
                    className="inline-flex items-center gap-1.5 rounded border border-[#222B38] bg-[#181F29] px-2.5 py-1.5 text-[11px] font-medium text-[#38BDF8] hover:border-[#38BDF8] disabled:opacity-50 cursor-pointer"
                  >
                    <RefreshCw className={`h-3 w-3 ${scanningSoundCards ? 'animate-spin' : ''}`} />
                    <span>
                      {scanningSoundCards ? 'Scanning...' : 'Scan USB Sound Cards (asl-find-sound)'}
                    </span>
                  </button>
                </div>
              </div>

              {/* SimpleUSB Hardware Preset Quick-Load, C-Media Chipset Model & Simplex / Duplex Selector */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 rounded-md border border-[#1E2734] bg-[#11161D] p-3">
                <div>
                  <label className="block text-[11px] text-[#94A3B8]">
                    SimpleUSB Hardware Preset (Quick-Load)
                  </label>
                  <select
                    value={selectedNode.rxChannel}
                    onChange={(e) => handleRxChannelChange(e.target.value as AslRxChannelType)}
                    className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-2.5 py-1.5 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                  >
                    {SIMPLEUSB_HARDWARE_PRESETS.map((preset) => (
                      <option key={preset.value} value={preset.value}>
                        {preset.label}
                      </option>
                    ))}
                  </select>
                  <p className="mt-1 text-[10px] text-[#64748B]">
                    Pre-fills recommended COS, PTT, filter, and emphasis defaults for the selected interface.
                  </p>
                </div>

                <div>
                  <label className="block text-[11px] text-[#94A3B8]">
                    SimpleUSB Chipset Model (C-Media)
                  </label>
                  <select
                    value={selectedSimpleUsb.chipModel ?? 'CM108'}
                    onChange={(e) => handleSelectSimpleUsbChip(e.target.value as SimpleUsbChipModel)}
                    className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-2.5 py-1.5 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                  >
                    {(Object.keys(SIMPLEUSB_CHIP_PRESETS) as SimpleUsbChipModel[]).map((chip) => (
                      <option key={chip} value={chip}>
                        {SIMPLEUSB_CHIP_PRESETS[chip].label}
                      </option>
                    ))}
                  </select>
                  <p className="mt-1 text-[10px] text-[#64748B]">
                    {SIMPLEUSB_CHIP_PRESETS[selectedSimpleUsb.chipModel ?? 'CM108'].notes}
                  </p>
                </div>

                <div>
                  <label className="block text-[11px] text-[#94A3B8]">
                    Radio Node Operating Mode (Simplex / Duplex)
                  </label>
                  <div className="mt-1 grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => handleSelectSimpleUsbOperatingMode('simplex')}
                      className={`rounded-md border px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                        (selectedSimpleUsb.operatingMode ?? (selectedSimpleUsb.duplex ? 'duplex' : 'simplex')) === 'simplex'
                          ? 'border-[#38BDF8] bg-[#17202D] text-[#38BDF8]'
                          : 'border-[#222B38] bg-[#0B0F14] text-[#94A3B8] hover:text-[#EEF2F6]'
                      }`}
                    >
                      Simplex Node
                    </button>
                    <button
                      type="button"
                      onClick={() => handleSelectSimpleUsbOperatingMode('duplex')}
                      className={`rounded-md border px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                        (selectedSimpleUsb.operatingMode ?? (selectedSimpleUsb.duplex ? 'duplex' : 'simplex')) === 'duplex'
                          ? 'border-[#38BDF8] bg-[#17202D] text-[#38BDF8]'
                          : 'border-[#222B38] bg-[#0B0F14] text-[#94A3B8] hover:text-[#EEF2F6]'
                      }`}
                    >
                      Duplex / Repeater
                    </button>
                  </div>
                  <p className="mt-1 text-[10px] text-[#64748B]">
                    {(selectedSimpleUsb.operatingMode ?? (selectedSimpleUsb.duplex ? 'duplex' : 'simplex')) === 'duplex'
                      ? 'Sets rpt.conf duplex=2 & simpleusb.conf duplex=1 (full-duplex repeater / simultaneous TX+RX).'
                      : 'Sets rpt.conf duplex=1 & simpleusb.conf duplex=0 (half-duplex simplex hotspot / transceiver).'}
                  </p>
                </div>
              </div>

              {isSelectedRimLiteRt97l && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[#F59E0B]/35 bg-[#241B0D]/80 px-3 py-2 text-[11px] text-[#FDE68A]">
                  <div className="flex items-start gap-2">
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#F59E0B]" />
                    <span>
                      <strong className="font-semibold text-[#FEF3C7]">Retevis RT97L Programming Required:</strong>{' '}
                      In RT97L software (<span className="font-mono">Edit &gt; Optional Features</span>), set{' '}
                      <span className="font-mono font-semibold text-[#FEF3C7]">Relay: OFF</span>,{' '}
                      <span className="font-mono font-semibold text-[#FEF3C7]">Audio Output: 7</span>, and{' '}
                      <span className="font-mono font-semibold text-[#FEF3C7]">Mic Gain: 2</span>.
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setRt97lModalState({ mode: 'info' })}
                    className="shrink-0 rounded border border-[#F59E0B]/40 bg-[#1B140A] px-2 py-1 text-[10px] font-medium text-[#FEF3C7] hover:border-[#F59E0B] cursor-pointer"
                  >
                    View Setup &amp; Pinout
                  </button>
                </div>
              )}

              {/* Detected USB Sound Cards List */}
              <div className="space-y-2">
                <div className="text-[11px] font-medium text-[#94A3B8]">
                  Detected USB Sound Cards ({soundCards.length})
                </div>
                {soundCards.length > 0 ? (
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    {soundCards.map((card) => {
                      const isPicked = selectedSimpleUsb.devstr === card.devstr;
                      const otherNodes = soundCardOtherNodesMap.get(card.devstr) ?? [];
                      const inUseByOther = otherNodes.length > 0;
                      const otherNodesLabel =
                        otherNodes.length === 1
                          ? `Node ${otherNodes[0]}`
                          : `Nodes ${otherNodes.join(', ')}`;
                      const currentNodeNum =
                        !nodeModalIsNew &&
                        isPicked &&
                        selectedNode?.nodeNumber &&
                        selectedNode.nodeNumber !== '0000'
                          ? selectedNode.nodeNumber
                          : null;

                      return (
                        <button
                          key={`${card.devstr}-${card.usbId}`}
                          type="button"
                          onClick={() => handleSelectSoundCard(card)}
                          className={`flex items-start justify-between gap-3 rounded-md border px-3 py-2.5 text-left transition-colors cursor-pointer ${
                            isPicked
                              ? inUseByOther
                                ? 'border-[#F59E0B] bg-[#241B0D]'
                                : 'border-[#38BDF8] bg-[#17202D]'
                              : inUseByOther
                              ? 'border-[#F59E0B]/40 bg-[#1A1610] hover:border-[#F59E0B]/70'
                              : 'border-[#222B38] bg-[#11161D] hover:border-[#334155]'
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-baseline gap-1.5 font-mono text-xs font-semibold">
                              <span className={inUseByOther ? 'text-[#FCD34D]' : 'text-[#38BDF8]'}>
                                {card.devstr}
                              </span>
                              {inUseByOther ? (
                                <span className="text-[11px] font-medium text-[#F59E0B]">
                                  — Active ({otherNodesLabel})
                                </span>
                              ) : currentNodeNum ? (
                                <span className="text-[11px] font-medium text-[#22C55E]">
                                  — Active (Node {currentNodeNum})
                                </span>
                              ) : null}
                            </div>
                            <div className="mt-0.5 truncate text-xs text-[#EEF2F6]">
                              {card.description || 'USB Audio Device'}
                            </div>
                            {card.usbId && (
                              <div className="font-mono text-[10px] text-[#64748B]">
                                USB ID: {card.usbId}
                              </div>
                            )}
                            {inUseByOther && (
                              <div className="mt-1 font-mono text-[10px] text-[#FDE68A]">
                                In use by {otherNodesLabel}
                              </div>
                            )}
                          </div>
                          {isPicked ? (
                            <span
                              className={`inline-flex items-center gap-1 font-mono text-[10px] shrink-0 ${
                                inUseByOther ? 'text-[#F59E0B]' : 'text-[#22C55E]'
                              }`}
                            >
                              <Check className="h-3.5 w-3.5" />
                              Selected
                            </span>
                          ) : inUseByOther ? (
                            <span className="font-mono text-[10px] text-[#F59E0B] shrink-0">
                              In Use
                            </span>
                          ) : (
                            <span className="font-mono text-[10px] text-[#64748B] shrink-0">
                              Available
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                ) : (
                  <div className="rounded-md border border-[#1E2734] bg-[#11161D] px-3 py-2.5 font-mono text-[11px] text-[#94A3B8]">
                    {soundCardsMessage ||
                      (isSelectedRimLiteRt97l
                        ? 'Click "Scan USB Sound Cards (asl-find-sound)" to detect the RIM-Lite CM108AH USB interface for your Retevis RT97L repeater, or enter devstr manually below.'
                        : isSelectedHotSpotRadioDuplex
                        ? 'Click "Scan USB Sound Cards (asl-find-sound)" to detect the HotSpotRadio USB Duplex CM119B audio interface, or enter devstr manually below.'
                        : isSelectedHotSpotRadioPiHat
                        ? 'Click "Scan USB Sound Cards (asl-find-sound)" to detect the HotSpotRadio Pi Hat CM119B audio interface, or enter devstr manually below.'
                        : isSelectedAllScan
                        ? 'Click "Scan USB Sound Cards (asl-find-sound)" to detect connected AllScan UCI / C-Media USB sound cards, or enter devstr manually below.'
                        : 'Click "Scan USB Sound Cards (asl-find-sound)" to detect connected SHARI / C-Media USB sound cards, or enter devstr manually below.')}
                  </div>
                )}
                {selectedSimpleUsb.devstr &&
                  (soundCardOtherNodesMap.get(selectedSimpleUsb.devstr)?.length ?? 0) > 0 && (
                    <div className="flex items-start gap-2 rounded-md border border-[#F59E0B]/40 bg-[#241B0D] px-3 py-2 text-[11px] text-[#FDE68A]">
                      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#F59E0B]" />
                      <span>
                        USB interface{' '}
                        <span className="font-mono font-semibold text-[#FEF3C7]">
                          {selectedSimpleUsb.devstr}
                        </span>{' '}
                        is already assigned to{' '}
                        <span className="font-mono font-semibold text-[#FEF3C7]">
                          {soundCardOtherNodesMap.get(selectedSimpleUsb.devstr)!.length === 1
                            ? `Node ${soundCardOtherNodesMap.get(selectedSimpleUsb.devstr)![0]}`
                            : `Nodes ${soundCardOtherNodesMap.get(selectedSimpleUsb.devstr)!.join(', ')}`}
                        </span>
                        . Assigning two active nodes to the same USB sound card will cause an audio conflict.
                      </span>
                    </div>
                  )}
                {soundCardsRaw && soundCards.length === 0 && (
                  <pre className="rounded border border-[#1E2734] bg-[#0B0F14] p-2.5 font-mono text-[10px] text-[#64748B] overflow-x-auto">
                    {soundCardsRaw}
                  </pre>
                )}
              </div>

              {/* Assigned devstr + Generated rpt.conf line */}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 items-end">
                <div>
                  <label className="block text-xs text-[#94A3B8]">
                    Assigned USB Sound Card Device String (<span className="font-mono">devstr</span>)
                  </label>
                  <input
                    type="text"
                    value={selectedSimpleUsb.devstr}
                    onChange={(e) =>
                      updateSelectedSimpleUsb({
                        devstr: e.target.value.replace(/[^a-zA-Z0-9._:-]/g, '').slice(0, 64),
                      })
                    }
                    placeholder="e.g. 1-1.4:1.0"
                    className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                  />
                </div>

                <div className="rounded-md border border-[#1E2734] bg-[#11161D] px-3 py-2 font-mono text-[11px] text-[#CBD5E1]">
                  <div className="text-[10px] text-[#64748B]">Generated rpt.conf channel binding</div>
                  <div className="mt-0.5 text-[#38BDF8] truncate">
                    rxchannel = SimpleUSB/{selectedNode.nodeNumber || '1999'}
                  </div>
                  {selectedSimpleUsb.devstr && (
                    <div className="mt-0.5 text-[10px] text-[#94A3B8] truncate">
                      simpleusb.conf [{selectedNode.nodeNumber || '1999'}] → devstr ={' '}
                      {selectedSimpleUsb.devstr}
                    </div>
                  )}
                </div>
              </div>

              {/* SimpleUSB Default Settings */}
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div>
                  <label className="block text-[11px] text-[#94A3B8]">carrierfrom (COS)</label>
                  <select
                    value={selectedSimpleUsb.carrierfrom}
                    onChange={(e) =>
                      updateSelectedSimpleUsb({
                        carrierfrom: e.target.value as SimpleUsbNodeSettings['carrierfrom'],
                      })
                    }
                    className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-2.5 py-1.5 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                  >
                    <option value="no">no</option>
                    <option value="usb">usb</option>
                    <option value="usbinvert">
                      usbinvert
                      {isSelectedRimLiteRt97l
                        ? ' (RIM-Lite RT97L)'
                        : isSelectedHotSpotRadioDuplex
                        ? ' (HotSpotRadio Duplex)'
                        : isSelectedHotSpotRadioPiHat
                        ? ' (HotSpotRadio Pi Hat)'
                        : isSelectedAllScan
                        ? ' (AllScan UCI)'
                        : ' (SHARI / C-Media)'}
                    </option>
                    <option value="pp">pp</option>
                    <option value="ppinvert">ppinvert</option>
                    {selectedSimpleUsb.carrierfrom === 'vox' && <option value="vox">vox</option>}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] text-[#94A3B8]">ctcssfrom</label>
                  <select
                    value={selectedSimpleUsb.ctcssfrom}
                    onChange={(e) =>
                      updateSelectedSimpleUsb({
                        ctcssfrom: e.target.value as SimpleUsbNodeSettings['ctcssfrom'],
                      })
                    }
                    className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-2.5 py-1.5 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                  >
                    <option value="no">no (Default)</option>
                    <option value="usb">usb</option>
                    <option value="usbinvert">usbinvert</option>
                    <option value="pp">pp</option>
                    <option value="ppinvert">ppinvert</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] text-[#94A3B8]">txmixa</label>
                  <select
                    value={selectedSimpleUsb.txmixa}
                    onChange={(e) =>
                      updateSelectedSimpleUsb({
                        txmixa: e.target.value as SimpleUsbNodeSettings['txmixa'],
                      })
                    }
                    className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-2.5 py-1.5 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                  >
                    <option value="voice">
                      voice (
                      {isSelectedRimLiteRt97l
                        ? 'RIM-Lite RT97L'
                        : isSelectedAllScan
                        ? 'AllScan UCI'
                        : 'SHARI'}
                      )
                    </option>
                    <option value="no">no</option>
                    <option value="tone">tone</option>
                    <option value="composite">composite</option>
                    <option value="auxvoice">auxvoice</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] text-[#94A3B8]">txmixb</label>
                  <select
                    value={selectedSimpleUsb.txmixb}
                    onChange={(e) =>
                      updateSelectedSimpleUsb({
                        txmixb: e.target.value as SimpleUsbNodeSettings['txmixb'],
                      })
                    }
                    className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-2.5 py-1.5 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                  >
                    <option value="no">
                      no (
                      {isSelectedRimLiteRt97l
                        ? 'RIM-Lite RT97L'
                        : isSelectedAllScan
                        ? 'AllScan UCI'
                        : 'SHARI'}
                      )
                    </option>
                    <option value="voice">voice</option>
                    <option value="tone">tone</option>
                    <option value="composite">composite</option>
                    <option value="auxvoice">auxvoice</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div>
                  <label className="block text-[11px] text-[#94A3B8]">rxmixerset (0–999)</label>
                  <input
                    type="number"
                    min={0}
                    max={999}
                    value={selectedSimpleUsb.rxmixerset}
                    onChange={(e) =>
                      updateSelectedSimpleUsb({ rxmixerset: Number(e.target.value) })
                    }
                    className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-2.5 py-1.5 font-mono text-xs text-[#EEF2F6] tabular-nums focus:border-[#38BDF8] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-[#94A3B8]">txmixaset (0–999)</label>
                  <input
                    type="number"
                    min={0}
                    max={999}
                    value={selectedSimpleUsb.txmixaset}
                    onChange={(e) =>
                      updateSelectedSimpleUsb({ txmixaset: Number(e.target.value) })
                    }
                    className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-2.5 py-1.5 font-mono text-xs text-[#EEF2F6] tabular-nums focus:border-[#38BDF8] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-[#94A3B8]">txmixbset (0–999)</label>
                  <input
                    type="number"
                    min={0}
                    max={999}
                    value={selectedSimpleUsb.txmixbset}
                    onChange={(e) =>
                      updateSelectedSimpleUsb({ txmixbset: Number(e.target.value) })
                    }
                    className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-2.5 py-1.5 font-mono text-xs text-[#EEF2F6] tabular-nums focus:border-[#38BDF8] focus:outline-none"
                  />
                </div>
              </div>

              {/* Key-Up Loop Prevention & Turnaround Timing (simpleusb.conf + rpt.conf) */}
              <div className="rounded-md border border-[#1E2734] bg-[#11161D]/70 p-3.5 space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="text-xs font-semibold text-[#EEF2F6]">
                      Key-Up Loop Prevention &amp; Turnaround Timing
                    </div>
                    <p className="text-[11px] text-[#64748B]">
                      Stops simplex/repeater-link ping-ponging, squelch-tail re-keying, and courtesy-tone loops. Delays are in 20 ms increments.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() =>
                        updateSelectedNode({
                          simpleusb: normalizeSimpleUsbSettings(
                            {
                              ...selectedSimpleUsb,
                              rxondelay: 0,
                              txoffdelay: 0,
                              rxaudiodelay: 0,
                            },
                            selectedSimpleUsbProfile
                          ),
                          noUnkeyCt: false,
                          holdoffTelem: false,
                          telemDefault: 1,
                        })
                      }
                      className="rounded border border-[#222B38] bg-[#0B0F14] px-2 py-1 text-[10px] font-medium text-[#94A3B8] hover:border-[#38BDF8] hover:text-[#EEF2F6] cursor-pointer"
                    >
                      Reset (0 / Repeater)
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        updateSelectedNode({
                          simpleusb: normalizeSimpleUsbSettings(
                            {
                              ...selectedSimpleUsb,
                              rxondelay: 10,
                              txoffdelay: 10,
                              rxaudiodelay: 5,
                            },
                            selectedSimpleUsbProfile
                          ),
                          noUnkeyCt: true,
                          holdoffTelem: true,
                          telemDefault: 2,
                        })
                      }
                      className="rounded border border-[#38BDF8]/40 bg-[#0C2133] px-2 py-1 text-[10px] font-medium text-[#7DD3FC] hover:bg-[#0284C7] hover:text-white cursor-pointer"
                    >
                      Simplex Anti-Loop (200 ms)
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        updateSelectedNode({
                          simpleusb: normalizeSimpleUsbSettings(
                            {
                              ...selectedSimpleUsb,
                              rxondelay: 25,
                              txoffdelay: 25,
                              rxaudiodelay: 8,
                            },
                            selectedSimpleUsbProfile
                          ),
                          noUnkeyCt: true,
                          holdoffTelem: true,
                          telemDefault: 0,
                          hangTimeMs: 0,
                        })
                      }
                      className="rounded border border-[#F59E0B]/40 bg-[#231B0E] px-2 py-1 text-[10px] font-medium text-[#FDE68A] hover:bg-[#D97706] hover:text-[#0B0F14] cursor-pointer"
                    >
                      Linked Repeater / Heavy Tail (500 ms)
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div>
                    <div className="flex items-center justify-between gap-1">
                      <label className="text-[11px] font-mono text-[#CBD5E1]">
                        rxondelay = <span className="text-[#64748B]">(0–250)</span>
                      </label>
                      <span className="font-mono text-[10px] text-[#38BDF8] tabular-nums">
                        {(selectedSimpleUsb.rxondelay ?? 0) * 20} ms
                      </span>
                    </div>
                    <input
                      type="number"
                      min={0}
                      max={250}
                      value={selectedSimpleUsb.rxondelay ?? 0}
                      onChange={(e) =>
                        updateSelectedSimpleUsb({
                          rxondelay: Math.max(0, Math.min(250, Number(e.target.value) || 0)),
                        })
                      }
                      className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-2.5 py-1.5 font-mono text-xs text-[#EEF2F6] tabular-nums focus:border-[#38BDF8] focus:outline-none"
                    />
                    <p className="mt-1 text-[10px] text-[#64748B]">
                      Delays COS assertion after RX opens to ignore kerchunks &amp; bounce.
                    </p>
                  </div>

                  <div>
                    <div className="flex items-center justify-between gap-1">
                      <label className="text-[11px] font-mono text-[#CBD5E1]">
                        txoffdelay = <span className="text-[#64748B]">(0–250)</span>
                      </label>
                      <span className="font-mono text-[10px] text-[#38BDF8] tabular-nums">
                        {(selectedSimpleUsb.txoffdelay ?? 0) * 20} ms
                      </span>
                    </div>
                    <input
                      type="number"
                      min={0}
                      max={250}
                      value={selectedSimpleUsb.txoffdelay ?? 0}
                      onChange={(e) =>
                        updateSelectedSimpleUsb({
                          txoffdelay: Math.max(0, Math.min(250, Number(e.target.value) || 0)),
                        })
                      }
                      className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-2.5 py-1.5 font-mono text-xs text-[#EEF2F6] tabular-nums focus:border-[#38BDF8] focus:outline-none"
                    />
                    <p className="mt-1 text-[10px] text-[#64748B]">
                      Ignores COS right after local TX drops PTT to stop squelch-tail loops.
                    </p>
                  </div>

                  <div>
                    <div className="flex items-center justify-between gap-1">
                      <label className="text-[11px] font-mono text-[#CBD5E1]">
                        rxaudiodelay = <span className="text-[#64748B]">(0–24)</span>
                      </label>
                      <span className="font-mono text-[10px] text-[#38BDF8] tabular-nums">
                        {(selectedSimpleUsb.rxaudiodelay ?? 0) * 20} ms
                      </span>
                    </div>
                    <input
                      type="number"
                      min={0}
                      max={24}
                      value={selectedSimpleUsb.rxaudiodelay}
                      onChange={(e) =>
                        updateSelectedSimpleUsb({
                          rxaudiodelay: Math.max(0, Math.min(24, Number(e.target.value) || 0)),
                        })
                      }
                      className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-2.5 py-1.5 font-mono text-xs text-[#EEF2F6] tabular-nums focus:border-[#38BDF8] focus:outline-none"
                    />
                    <p className="mt-1 text-[10px] text-[#64748B]">
                      Squelch-tail eliminator: delays RX audio so noise bursts are muted.
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3 border-t border-[#1E2734] pt-3 sm:grid-cols-3">
                  <label className="flex items-start gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(selectedNode.noUnkeyCt)}
                      onChange={(e) => updateSelectedNode({ noUnkeyCt: e.target.checked })}
                      className="mt-0.5 h-3.5 w-3.5 accent-[#0284C7] shrink-0"
                    />
                    <span className="text-[11px]">
                      <span className="block font-mono text-[#EEF2F6]">nounkeyct = 1</span>
                      <span className="text-[10px] text-[#64748B]">
                        Disable courtesy tone after unkey (stops CT ping-pong)
                      </span>
                    </span>
                  </label>

                  <label className="flex items-start gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(selectedNode.holdoffTelem)}
                      onChange={(e) => updateSelectedNode({ holdoffTelem: e.target.checked })}
                      className="mt-0.5 h-3.5 w-3.5 accent-[#0284C7] shrink-0"
                    />
                    <span className="text-[11px]">
                      <span className="block font-mono text-[#EEF2F6]">holdofftelem = 1</span>
                      <span className="text-[10px] text-[#64748B]">
                        Hold off telemetry while RX / remote links are active
                      </span>
                    </span>
                  </label>

                  <div>
                    <label className="block font-mono text-[11px] text-[#CBD5E1]">
                      telemdefault <span className="text-[#64748B]">(rpt.conf)</span>
                    </label>
                    <select
                      value={selectedNode.telemDefault ?? 1}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        updateSelectedNode({
                          telemDefault: v === 0 || v === 2 ? v : 1,
                        });
                      }}
                      className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-2 py-1 font-mono text-[11px] text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                    >
                      <option value={1}>1 — Telemetry On (Default)</option>
                      <option value={2}>2 — Local Timed Only (Anti-Loop)</option>
                      <option value={0}>0 — Telemetry Off (Silent)</option>
                    </select>
                  </div>
                </div>

                {selectedSimpleUsb.duplex &&
                  ((selectedSimpleUsb.rxondelay ?? 0) > 0 ||
                    (selectedSimpleUsb.txoffdelay ?? 0) > 0) && (
                    <p className="rounded border border-[#F59E0B]/30 bg-[#231B0E] px-2.5 py-1.5 text-[11px] text-[#FDE68A]">
                      Note: <code className="font-mono">rxondelay</code> and{' '}
                      <code className="font-mono">txoffdelay</code> are intended for simplex or half-duplex links. On full-duplex repeaters, leave both at <code className="font-mono">0</code> unless intentionally blanking receiver turnaround.
                    </p>
                  )}
              </div>

              {isSelectedAllScan && (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 rounded-md border border-[#1E2734] bg-[#11161D]/70 p-3">
                  <div>
                    <label className="block text-[11px] text-[#94A3B8]">
                      clipledgpio (AllScan UCI Clip LED)
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={8}
                      value={selectedSimpleUsb.clipledgpio ?? 1}
                      onChange={(e) =>
                        updateSelectedSimpleUsb({ clipledgpio: Number(e.target.value) })
                      }
                      className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-2.5 py-1.5 font-mono text-xs text-[#EEF2F6] tabular-nums focus:border-[#38BDF8] focus:outline-none"
                    />
                  </div>
                  <div className="flex items-end pb-1.5">
                    <label className="inline-flex items-center gap-2 text-xs text-[#CBD5E1] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={Boolean(selectedSimpleUsb.legacyaudioscaling)}
                        onChange={(e) =>
                          updateSelectedSimpleUsb({ legacyaudioscaling: e.target.checked })
                        }
                        className="h-3.5 w-3.5 accent-[#0284C7]"
                      />
                      <span className="font-mono text-[11px]">legacyaudioscaling (no)</span>
                    </label>
                  </div>
                </div>
              )}

              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                <div>
                  <label className="block text-[11px] text-[#94A3B8]">rxboost</label>
                  <select
                    value={selectedSimpleUsb.rxboost ? '1' : '0'}
                    onChange={(e) =>
                      updateSelectedSimpleUsb({ rxboost: e.target.value === '1' })
                    }
                    className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-2.5 py-1.5 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                  >
                    <option value="0">0 (Disabled)</option>
                    <option value="1">1 (Enabled)</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] text-[#94A3B8]">invertptt</label>
                  <select
                    value={selectedSimpleUsb.invertptt ? '1' : '0'}
                    onChange={(e) =>
                      updateSelectedSimpleUsb({ invertptt: e.target.value === '1' })
                    }
                    className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-2.5 py-1.5 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                  >
                    <option value="0">0 (Ground / Active-Low)</option>
                    <option value="1">1 (Open / Active-High)</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] text-[#94A3B8]">duplex</label>
                  <select
                    value={selectedSimpleUsb.duplex ? '1' : '0'}
                    onChange={(e) =>
                      handleSelectSimpleUsbOperatingMode(
                        e.target.value === '1' ? 'duplex' : 'simplex'
                      )
                    }
                    className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-2.5 py-1.5 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                  >
                    <option value="0">0 (Half Duplex)</option>
                    <option value="1">1 (Full Duplex)</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] text-[#94A3B8]">plfilter</label>
                  <select
                    value={selectedSimpleUsb.plfilter ? '1' : '0'}
                    onChange={(e) =>
                      updateSelectedSimpleUsb({ plfilter: e.target.value === '1' })
                    }
                    className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-2.5 py-1.5 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                  >
                    <option value="0">0 (Disabled)</option>
                    <option value="1">1 (Enabled)</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] text-[#94A3B8]">deemphasis</label>
                  <select
                    value={selectedSimpleUsb.deemphasis ? '1' : '0'}
                    onChange={(e) =>
                      updateSelectedSimpleUsb({ deemphasis: e.target.value === '1' })
                    }
                    className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-2.5 py-1.5 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                  >
                    <option value="0">0 (Disabled)</option>
                    <option value="1">1 (Enabled)</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] text-[#94A3B8]">preemphasis</label>
                  <select
                    value={selectedSimpleUsb.preemphasis ? '1' : '0'}
                    onChange={(e) =>
                      updateSelectedSimpleUsb({ preemphasis: e.target.value === '1' })
                    }
                    className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-2.5 py-1.5 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                  >
                    <option value="0">0 (Disabled)</option>
                    <option value="1">1 (Enabled)</option>
                  </select>
                </div>
              </div>

              {/* Per-Node Contextual SimpleUSB Tune Panel */}
              <SimpleUsbTunePanel
                key={selectedNode.id}
                nodeNumber={selectedNode.nodeNumber}
                currentSettings={selectedSimpleUsb}
                onSyncSettings={updateSelectedSimpleUsb}
                initialExpanded={false}
              />

              {/* Live /etc/asterisk/simpleusb.conf Preview */}
              <div className="rounded-md border border-[#1E2734] bg-[#0B0F14] overflow-hidden">
                <div className="border-b border-[#1E2734] bg-[#11161D] px-3 py-1.5 font-mono text-[11px] text-[#94A3B8]">
                  Preview: /etc/asterisk/simpleusb.conf
                </div>
                <pre className="max-h-52 overflow-auto p-3 font-mono text-[11px] leading-relaxed text-[#CBD5E1]">
                  {generateSimpleUsbConf(draft)}
                </pre>
              </div>
            </div>
          )}

          {/* HTTP Registration Block */}
          <div className="rounded-md border border-[#1E2734] bg-[#0B0F14]/70 p-4 space-y-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="inline-flex items-center gap-2.5 text-xs font-medium text-[#EEF2F6] cursor-pointer">
                <input
                  type="checkbox"
                  checked={selectedNodeClass.kind === 'public' ? true : selectedNode.enableHttpRegistration}
                  disabled={selectedNodeClass.kind === 'public'}
                  onChange={(e) =>
                    updateSelectedNode({ enableHttpRegistration: e.target.checked })
                  }
                  className="h-4 w-4 accent-[#0284C7]"
                />
                <span>
                  Enable ASL3 HTTP Node Registration for Node {selectedNode.nodeNumber || '0000'}
                  {selectedNodeClass.kind === 'public' ? ' (Required for Public Nodes 2000+)' : ''}
                </span>
              </label>
              <span className="font-mono text-[11px] text-[#94A3B8]">
                /etc/asterisk/rpt_http_registrations.conf
              </span>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="block text-xs text-[#94A3B8]">
                  ASL Node Password
                  {selectedNodeClass.kind === 'public' && (
                    <span className="ml-1 text-[#38BDF8]">*</span>
                  )}
                </label>
                <div className="relative mt-1.5">
                  <input
                    type={showAslPwd ? 'text' : 'password'}
                    autoComplete="new-password"
                    value={selectedNode.nodePassword}
                    disabled={
                      selectedNodeClass.kind !== 'public' && !selectedNode.enableHttpRegistration
                    }
                    onChange={(e) => updateSelectedNode({ nodePassword: e.target.value })}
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
                  value={selectedNode.registrationServer}
                  disabled={
                    selectedNodeClass.kind !== 'public' && !selectedNode.enableHttpRegistration
                  }
                  onChange={(e) => updateSelectedNode({ registrationServer: e.target.value })}
                  className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] disabled:opacity-40 focus:border-[#38BDF8] focus:outline-none"
                />
              </div>
            </div>

            {selectedNodeClass.kind === 'public' && (
              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#1E2734] pt-3">
                <div className="text-[11px] text-[#94A3B8]">
                  Public nodes (2000+) are verified with{' '}
                  <span className="font-mono text-[#CBD5E1]">
                    {selectedNode.registrationServer || 'register.allstarlink.org'}
                  </span>{' '}
                  to confirm ownership before saving.
                </div>
                <button
                  type="button"
                  disabled={verifyingNode || !selectedNode.nodePassword.trim()}
                  onClick={() => void handleVerifySelectedNode()}
                  className="inline-flex items-center gap-1.5 rounded-md border border-[#222B38] bg-[#181F29] px-3 py-1.5 text-xs font-medium text-[#38BDF8] hover:border-[#38BDF8] disabled:opacity-45 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {verifyingNode ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <ShieldCheck className="h-3.5 w-3.5" />
                  )}
                  <span>{verifyingNode ? 'Verifying...' : 'Verify Node Ownership'}</span>
                </button>
              </div>
            )}

            {activeVerifyFeedback && (
              <div
                className={`flex items-center gap-2 rounded-md border px-3 py-2 text-xs font-mono ${
                  activeVerifyFeedback.verified
                    ? 'border-[#22C55E]/40 bg-[#0D2115] text-[#86EFAC]'
                    : 'border-[#DC2626]/50 bg-[#261114] text-[#FCA5A5]'
                }`}
              >
                {activeVerifyFeedback.verified ? (
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-[#22C55E]" />
                ) : (
                  <AlertTriangle className="h-4 w-4 shrink-0 text-[#EF4444]" />
                )}
                <span>{activeVerifyFeedback.message}</span>
              </div>
            )}
          </div>

          {/* Timers & Statpost */}
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
            <div>
              <label className="block text-xs text-[#94A3B8]">ID Interval (sec)</label>
              <input
                type="number"
                min={60}
                max={3600}
                disabled={Boolean(selectedNode.disableId)}
                value={selectedNode.idTimeSec}
                onChange={(e) => updateSelectedNode({ idTimeSec: Number(e.target.value) })}
                className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] tabular-nums disabled:opacity-45 disabled:cursor-not-allowed focus:border-[#38BDF8] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs text-[#94A3B8]">Polite ID (ms)</label>
              <input
                type="number"
                min={0}
                max={120000}
                step={1000}
                disabled={Boolean(selectedNode.disableId)}
                value={selectedNode.politeIdMs}
                onChange={(e) => updateSelectedNode({ politeIdMs: Number(e.target.value) })}
                className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] tabular-nums disabled:opacity-45 disabled:cursor-not-allowed focus:border-[#38BDF8] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs text-[#94A3B8]">Hang Time (ms)</label>
              <input
                type="number"
                min={0}
                max={10000}
                step={50}
                value={selectedNode.hangTimeMs}
                onChange={(e) => updateSelectedNode({ hangTimeMs: Number(e.target.value) })}
                className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] tabular-nums focus:border-[#38BDF8] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs text-[#94A3B8]">TX Timeout (sec)</label>
              <input
                type="number"
                min={30}
                max={1800}
                value={selectedNode.txTimeoutSec}
                onChange={(e) => updateSelectedNode({ txTimeoutSec: Number(e.target.value) })}
                className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] tabular-nums focus:border-[#38BDF8] focus:outline-none"
              />
            </div>
          </div>

          {/* Startup Macro */}
          <div className="rounded-md border border-[#1E2734] bg-[#0B0F14]/70 p-3.5 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="text-xs font-medium text-[#EEF2F6]">
                Startup Macro (<span className="font-mono text-[#38BDF8]">startup_macro =</span>)
              </label>
              <span className="font-mono text-[11px] text-[#94A3B8]">
                /etc/asterisk/rpt.d/{getAslNodeFileName(selectedNode.nodeNumber || '0000')}
              </span>
            </div>
            <input
              type="text"
              value={selectedNode.startupMacro ?? ''}
              onChange={(e) =>
                updateSelectedNode({
                  startupMacro: e.target.value
                    .replace(/[\r\n;[\]]/g, '')
                    .replace(/^\s*startup_macro\s*=\s*/i, '')
                    .slice(0, 128),
                })
              }
              onBlur={(e) =>
                updateSelectedNode({
                  startupMacro: e.target.value
                    .replace(/[\r\n;[\]]/g, '')
                    .replace(/^\s*startup_macro\s*=\s*/i, '')
                    .trim()
                    .slice(0, 128),
                })
              }
              placeholder="e.g. *31998 or *8131998 (optional DTMF macro run when Asterisk starts)"
              className="w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
            />
            {selectedNode.startupMacro?.trim() && (
              <div className="rounded border border-[#1E2734] bg-[#11161D] px-2.5 py-1.5 font-mono text-[11px] text-[#38BDF8]">
                startup_macro = {selectedNode.startupMacro.trim()}
              </div>
            )}
            <p className="text-[11px] text-[#94A3B8]">
              Optional DTMF command sequence executed automatically on node startup (for example{' '}
              <span className="font-mono text-[#CBD5E1]">*31998</span> or{' '}
              <span className="font-mono text-[#CBD5E1]">*8131998</span> to auto-connect to a local bridge node). Leave blank to omit.
            </p>
          </div>

          {/* Link Activity Timer (rpt.conf) */}
          <div className="rounded-md border border-[#1E2734] bg-[#0B0F14]/70 p-3.5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-medium text-[#EEF2F6]">
                Link Activity Timer (<span className="font-mono text-[#38BDF8]">lnkact*</span>)
              </div>
              <label className="inline-flex items-center gap-2 text-xs text-[#CBD5E1] cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={Boolean(selectedNode.lnkActEnable)}
                  onChange={(e) => updateSelectedNode({ lnkActEnable: e.target.checked })}
                  className="h-3.5 w-3.5 accent-[#0284C7]"
                />
                <span>
                  <span className="font-mono text-[#38BDF8]">lnkactenable</span> ={' '}
                  {selectedNode.lnkActEnable ? '1' : '0'}
                </span>
              </label>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div>
                <label className="block text-[11px] font-mono text-[#94A3B8]">
                  lnkacttime (sec)
                </label>
                <input
                  type="number"
                  min={60}
                  max={86400}
                  step={60}
                  value={selectedNode.lnkActTime ?? 1800}
                  onChange={(e) =>
                    updateSelectedNode({
                      lnkActTime: Math.max(60, Math.min(86400, Number(e.target.value) || 60)),
                    })
                  }
                  className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-1.5 font-mono text-xs text-[#EEF2F6] tabular-nums focus:border-[#38BDF8] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-[11px] font-mono text-[#94A3B8]">
                  lnkactmacro
                </label>
                <input
                  type="text"
                  value={selectedNode.lnkActMacro ?? ''}
                  onChange={(e) =>
                    updateSelectedNode({
                      lnkActMacro: e.target.value.replace(/[\r\n;[\]]/g, '').slice(0, 64),
                    })
                  }
                  placeholder="e.g. *52 or *76"
                  className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-1.5 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-[11px] font-mono text-[#94A3B8]">
                  lnkacttimerwarn
                </label>
                <input
                  type="text"
                  value={selectedNode.lnkActTimerWarn ?? ''}
                  onChange={(e) =>
                    updateSelectedNode({
                      lnkActTimerWarn: e.target.value.replace(/[\r\n;[\]]/g, '').slice(0, 160),
                    })
                  }
                  placeholder="e.g. 30seconds"
                  className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-1.5 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                />
              </div>
            </div>
            <p className="text-[11px] text-[#94A3B8]">
              Time in seconds before executing <span className="font-mono text-[#CBD5E1]">lnkactmacro</span> when no local RF activity is heard. Can also be toggled dynamically via scheduled crontab entries (<span className="font-mono text-[#CBD5E1]">cop 45</span> / <span className="font-mono text-[#CBD5E1]">cop 46</span>).
            </p>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#1E2734] pt-3.5">
            <label className="inline-flex items-center gap-2.5 text-xs text-[#CBD5E1] cursor-pointer">
              <input
                type="checkbox"
                checked={selectedNodeClass.kind === 'private' ? false : selectedNode.statpostEnabled}
                disabled={selectedNodeClass.kind === 'private'}
                onChange={(e) => updateSelectedNode({ statpostEnabled: e.target.checked })}
                className="h-3.5 w-3.5 accent-[#0284C7] disabled:opacity-40"
              />
              <span>
                {selectedNodeClass.kind === 'private'
                  ? 'Status reporting (statpost) disabled for private nodes'
                  : 'Report node status to AllStarLink Stats (statpost)'}
              </span>
            </label>
            <input
              type="text"
              value={selectedNode.statpostUrl}
              disabled={selectedNodeClass.kind === 'private' || !selectedNode.statpostEnabled}
              onChange={(e) => updateSelectedNode({ statpostUrl: e.target.value })}
              className="w-full sm:w-72 rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-1.5 font-mono text-[11px] text-[#CBD5E1] disabled:opacity-40 focus:border-[#38BDF8] focus:outline-none"
            />
          </div>
            </div>

            {/* Modal Footer */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#222B38] bg-[#0E131A] px-5 py-3">
              <span className={`font-mono text-[11px] ${saveError ? 'text-[#FCA5A5]' : 'text-[#94A3B8]'}`}>
                {saveError
                  ? saveError
                  : nodeModalIsNew
                  ? 'New node — click Save to add to your ASL3 configuration'
                  : `Editing node [${selectedNode.nodeNumber || 'New'}]`}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleCancelNodeModal}
                  disabled={saving || deploying}
                  className="rounded-md border border-[#222B38] bg-[#0B0F14] px-3.5 py-1.5 text-xs font-medium text-[#CBD5E1] hover:border-[#334155] disabled:opacity-40 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving || deploying}
                  className="inline-flex items-center gap-1.5 rounded-md border border-[#0284C7]/60 bg-[#0B1F30] px-3.5 py-1.5 text-xs font-semibold text-[#38BDF8] hover:bg-[#0F2C44] disabled:opacity-50 cursor-pointer"
                >
                  {saving && !deploying ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Save className="h-3.5 w-3.5" />
                  )}
                  <span>{saving && !deploying ? 'Saving…' : 'Save'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleSaveAndDeployNodeModal()}
                  disabled={saving || deploying}
                  className="inline-flex items-center gap-1.5 rounded-md bg-[#0284C7] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#0369A1] disabled:opacity-50 cursor-pointer"
                  title="Save node configuration, write /etc/asterisk/rpt.d files, and restart Asterisk"
                >
                  {deploying ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <RefreshCw className="h-3.5 w-3.5" />
                  )}
                  <span>{deploying ? 'Applying…' : 'Save & Restart Asterisk'}</span>
                </button>
              </div>
            </div>
          </form>
        </div>
      )}

      {/* Remote-LAN / EchoLink Configuration Form */}
      {activeSection !== 'nodes' && (
      <form noValidate onSubmit={handleSave} className="space-y-6">
        {/* Card 1B: Remote / LAN AllStarLink [nodes] (/etc/asterisk/rpt.d/nodes.conf) */}
        {activeSection === 'remote-lan' && (
        <section className="rounded-md border border-[#222B38] bg-[#11161D] p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#1E2734] pb-3.5">
            <div className="flex items-center gap-2">
              <Network className="h-4 w-4 text-[#38BDF8]" />
              <div>
                <h3 className="text-sm font-semibold text-[#EEF2F6]">
                  Remote / LAN <span className="font-mono text-[#38BDF8]">[nodes]</span> (
                  <span className="font-mono text-[#CBD5E1]">/etc/asterisk/rpt.d/nodes.conf</span>)
                </h3>
                <p className="text-xs text-[#94A3B8]">
                  Map remote or LAN AllStarLink servers using Asterisk{' '}
                  <span className="font-mono text-[#CBD5E1]">[nodes](+)</span> so this ASL3 host can connect directly to private or local LAN nodes.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={handleAddRemoteNode}
              className="inline-flex items-center gap-1.5 rounded-md border border-[#0284C7] bg-[#0284C7]/15 px-3 py-1.5 text-xs font-medium text-[#38BDF8] hover:bg-[#0284C7]/25 cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" />
              Add Remote Node
            </button>
          </div>

          {remoteNodes.length === 0 ? (
            <div className="rounded-md border border-dashed border-[#222B38] bg-[#0B0F14]/60 px-4 py-5 text-center text-xs text-[#94A3B8]">
              No remote <span className="font-mono text-[#CBD5E1]">[nodes]</span> entries configured yet. Click{' '}
              <span className="font-medium text-[#EEF2F6]">Add Remote Node</span> to route a private or LAN node (e.g.{' '}
              <span className="font-mono text-[#CBD5E1]">1995 = radio@192.168.1.50:4569/1995,NONE</span>) into{' '}
              <span className="font-mono text-[#CBD5E1]">/etc/asterisk/rpt.d/nodes.conf</span>.
            </div>
          ) : (
            <div className="space-y-2.5">
              {remoteNodes.map((entry) => (
                <div
                  key={entry.id}
                  className={`rounded-md border border-[#1E2734] bg-[#0B0F14] p-3 space-y-2.5 ${
                    entry.enabled === false ? 'opacity-60' : ''
                  }`}
                >
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-12 items-end">
                    <div className="sm:col-span-2">
                      <label className="block text-[11px] text-[#94A3B8]">Node #</label>
                      <input
                        type="text"
                        value={entry.nodeNumber}
                        onChange={(e) =>
                          handleUpdateRemoteNode(entry.id, {
                            nodeNumber: e.target.value.replace(/\D/g, '').slice(0, 7),
                          })
                        }
                        placeholder="1995"
                        className="mt-1 w-full rounded border border-[#222B38] bg-[#11161D] px-2.5 py-1.5 font-mono text-xs text-[#EEF2F6] tabular-nums focus:border-[#38BDF8] focus:outline-none"
                      />
                    </div>
                    <div className="sm:col-span-3">
                      <label className="block text-[11px] text-[#94A3B8]">Remote Host / LAN IP</label>
                      <input
                        type="text"
                        value={entry.host}
                        onChange={(e) =>
                          handleUpdateRemoteNode(entry.id, {
                            host: e.target.value.replace(/[\r\n;[\]@:/,\s]+/g, '').slice(0, 128),
                          })
                        }
                        placeholder="192.168.1.50"
                        className="mt-1 w-full rounded border border-[#222B38] bg-[#11161D] px-2.5 py-1.5 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label className="block text-[11px] text-[#94A3B8]">IAX2 Port</label>
                      <input
                        type="number"
                        min={1}
                        max={65535}
                        value={entry.port}
                        onChange={(e) =>
                          handleUpdateRemoteNode(entry.id, {
                            port: Number(e.target.value) || 4569,
                          })
                        }
                        className="mt-1 w-full rounded border border-[#222B38] bg-[#11161D] px-2.5 py-1.5 font-mono text-xs text-[#EEF2F6] tabular-nums focus:border-[#38BDF8] focus:outline-none"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label className="block text-[11px] text-[#94A3B8]">Password (optional)</label>
                      <input
                        type="text"
                        value={entry.password ?? ''}
                        onChange={(e) =>
                          handleUpdateRemoteNode(entry.id, {
                            password: e.target.value.replace(/[\r\n;[\]@:/,\s]+/g, '').slice(0, 64),
                          })
                        }
                        placeholder="None"
                        className="mt-1 w-full rounded border border-[#222B38] bg-[#11161D] px-2.5 py-1.5 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label className="block text-[11px] text-[#94A3B8]">Label / Note</label>
                      <input
                        type="text"
                        value={entry.comment ?? ''}
                        onChange={(e) =>
                          handleUpdateRemoteNode(entry.id, {
                            comment: e.target.value.replace(/[\r\n]+/g, ' ').slice(0, 80),
                          })
                        }
                        placeholder="Shack ASL Hub"
                        className="mt-1 w-full rounded border border-[#222B38] bg-[#11161D] px-2.5 py-1.5 text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                      />
                    </div>
                    <div className="sm:col-span-1 flex items-center justify-end gap-2 pb-0.5">
                      <label
                        title={entry.enabled === false ? 'Enable entry' : 'Disable entry'}
                        className="inline-flex items-center cursor-pointer"
                      >
                        <input
                          type="checkbox"
                          checked={entry.enabled !== false}
                          onChange={(e) =>
                            handleUpdateRemoteNode(entry.id, { enabled: e.target.checked })
                          }
                          className="h-3.5 w-3.5 accent-[#22C55E]"
                        />
                      </label>
                      <button
                        type="button"
                        onClick={() => handleRemoveRemoteNode(entry.id)}
                        aria-label={`Delete remote node ${entry.nodeNumber || 'entry'}`}
                        className="rounded border border-[#222B38] bg-[#11161D] p-1.5 text-[#94A3B8] hover:border-[#EF4444] hover:text-[#EF4444] cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}

          <div className="rounded-md border border-[#1E2734] bg-[#0B0F14] p-3">
            <div className="mb-1.5 flex items-center justify-between text-[11px] font-mono text-[#94A3B8]">
              <span>Preview: /etc/asterisk/rpt.d/nodes.conf</span>
              <span>{remoteNodes.filter((r) => r.enabled !== false && r.nodeNumber && r.host).length} active</span>
            </div>
            <pre className="overflow-x-auto font-mono text-[11px] text-[#CBD5E1] leading-relaxed">
              {generateAslRemoteNodesConf(draft).trimEnd()}
            </pre>
          </div>
        </section>
        )}

        {/* Card 2: EchoLink Integration (chan_echolink.so) */}
        {activeSection === 'echolink' && (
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
                  <span className="font-mono">-R</span> sysop station directly into one of your local AllStarLink 3 nodes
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
                {nodes.length > 1 ? (
                  <select
                    value={draft.echolink.astNode || nodes[0].nodeNumber}
                    onChange={(e) => updateEchoLink({ astNode: e.target.value })}
                    className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] tabular-nums focus:border-[#38BDF8] focus:outline-none"
                  >
                    {nodes.map((n, idx) => (
                      <option key={n.id} value={n.nodeNumber}>
                        {n.nodeNumber} — {n.label?.trim() || (idx === 0 ? 'Primary Node' : `Node ${idx + 1}`)}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    type="text"
                    value={draft.echolink.astNode}
                    onChange={(e) =>
                      updateEchoLink({
                        astNode: e.target.value.replace(/\D/g, '').slice(0, 7),
                      })
                    }
                    placeholder={nodes[0]?.nodeNumber || '1999'}
                    className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] tabular-nums focus:border-[#38BDF8] focus:outline-none"
                  />
                )}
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

            {/* EchoLink Audio Gains & Announcements */}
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
        )}
      </form>
      )}

      {activeSection === 'echolink' && (
      <div className="rounded-md border border-[#222B38] bg-[#11161D] p-4 space-y-2">
        <div className="text-xs font-semibold text-[#EEF2F6]">
          Verify EchoLink &amp; ASL3 in Asterisk CLI
        </div>
        <pre className="overflow-x-auto rounded bg-[#0B0F14] p-3 font-mono text-[11px] text-[#94A3B8] leading-relaxed">
{`sudo asterisk -rx "module show like echolink"
sudo asterisk -rx "echolink dbdump" | head -n 10
sudo asterisk -rx "rpt nodes ${selectedNode?.nodeNumber || '1999'}"`}
        </pre>
      </div>
      )}

      {importModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div className="flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-md border border-[#222B38] bg-[#11161D] shadow-2xl">
            <div className="flex items-center justify-between border-b border-[#222B38] bg-[#0E131A] px-5 py-3.5">
              <div>
                <h3 className="text-sm font-semibold text-[#EEF2F6]">
                  Import Existing AllStarLink 3 Nodes
                </h3>
                <p className="mt-0.5 text-[11px] text-[#94A3B8]">
                  Scans <span className="font-mono text-[#CBD5E1]">rpt.conf</span>,{' '}
                  <span className="font-mono text-[#CBD5E1]">rpt.d/*.conf</span>,{' '}
                  <span className="font-mono text-[#CBD5E1]">rpt_http_registrations.conf</span>,{' '}
                  <span className="font-mono text-[#CBD5E1]">iax.conf</span>, and{' '}
                  <span className="font-mono text-[#CBD5E1]">simpleusb.conf</span>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setImportModalOpen(false)}
                className="rounded p-1 text-[#94A3B8] hover:text-[#EEF2F6] cursor-pointer"
                aria-label="Close import modal"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-4">
              {scanningImport ? (
                <div className="flex items-center justify-center gap-2.5 py-10 text-xs text-[#94A3B8]">
                  <Loader2 className="h-4 w-4 animate-spin text-[#38BDF8]" />
                  <span>Scanning /etc/asterisk/ configuration files…</span>
                </div>
              ) : (
                <>
                  {importError && (
                    <div className="flex items-start gap-2 rounded-md border border-[#DC2626]/50 bg-[#261114] px-3.5 py-2.5 text-xs text-[#FCA5A5]">
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#EF4444]" />
                      <span>{importError}</span>
                    </div>
                  )}

                  {importScan && (
                    <>
                      {importScan.warnings.length > 0 && (
                        <div className="rounded-md border border-[#F59E0B]/40 bg-[#1F170A] px-3.5 py-2.5 text-[11px] text-[#FCD34D] space-y-1">
                          {importScan.warnings.map((w, i) => (
                            <div key={i}>{w}</div>
                          ))}
                        </div>
                      )}

                      <div>
                        <div className="text-[11px] font-semibold uppercase tracking-wide text-[#94A3B8]">
                          Scanned Config Files ({importScan.filesFound.length})
                        </div>
                        {importScan.filesFound.length === 0 ? (
                          <div className="mt-1.5 rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2.5 text-xs text-[#94A3B8]">
                            No AllStarLink 3 config files were found under <span className="font-mono">/etc/asterisk/</span>.
                          </div>
                        ) : (
                          <div className="mt-1.5 flex flex-wrap gap-1.5">
                            {importScan.filesFound.map((f) => (
                              <span
                                key={f}
                                className="rounded border border-[#222B38] bg-[#0B0F14] px-2 py-0.5 font-mono text-[10px] text-[#CBD5E1]"
                              >
                                {f}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>

                      <div>
                        <div className="flex items-center justify-between">
                          <div className="text-[11px] font-semibold uppercase tracking-wide text-[#94A3B8]">
                            Discovered ASL3 Nodes ({importScan.nodes.length})
                          </div>
                          {importScan.nodes.length > 0 && (
                            <div className="flex items-center gap-2 text-[11px]">
                              <button
                                type="button"
                                onClick={() =>
                                  setImportSelectedNodes(importScan.nodes.map((c) => c.node.nodeNumber))
                                }
                                className="text-[#38BDF8] hover:underline cursor-pointer"
                              >
                                Select All
                              </button>
                              <span className="text-[#475569]">·</span>
                              <button
                                type="button"
                                onClick={() => setImportSelectedNodes([])}
                                className="text-[#94A3B8] hover:text-[#EEF2F6] cursor-pointer"
                              >
                                Clear
                              </button>
                            </div>
                          )}
                        </div>

                        {importScan.nodes.length === 0 ? (
                          <div className="mt-2 rounded-md border border-[#222B38] bg-[#0B0F14] px-3.5 py-4 text-xs text-[#94A3B8]">
                            No numeric ASL3 node stanzas were discovered in <span className="font-mono">rpt.conf</span> or{' '}
                            <span className="font-mono">rpt.d/*.conf</span>.
                          </div>
                        ) : (
                          <div className="mt-2 space-y-2">
                            {importScan.nodes.map((cand) => {
                              const num = cand.node.nodeNumber;
                              const checked = importSelectedNodes.includes(num);
                              return (
                                <label
                                  key={num}
                                  className={`flex items-start gap-3 rounded-md border px-3.5 py-2.5 cursor-pointer ${
                                    checked
                                      ? 'border-[#38BDF8]/60 bg-[#0F2436]/50'
                                      : 'border-[#222B38] bg-[#0B0F14]'
                                  }`}
                                >
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    onChange={() =>
                                      setImportSelectedNodes((prev) =>
                                        prev.includes(num) ? prev.filter((x) => x !== num) : [...prev, num]
                                      )
                                    }
                                    className="mt-0.5 h-3.5 w-3.5 accent-[#38BDF8]"
                                  />
                                  <div className="min-w-0 flex-1 text-xs">
                                    <div className="flex flex-wrap items-center gap-2">
                                      <span className="font-mono font-semibold text-[#EEF2F6]">Node {num}</span>
                                      <span className="rounded border border-[#222B38] bg-[#11161D] px-1.5 py-0.5 font-mono text-[10px] text-[#7DD3FC]">
                                        {rxChannelShortLabel(cand.node)}
                                      </span>
                                      <span className="rounded border border-[#222B38] bg-[#11161D] px-1.5 py-0.5 font-mono text-[10px] text-[#CBD5E1]">
                                        duplex={cand.node.duplex}
                                      </span>
                                      {cand.hasPassword && (
                                        <span className="rounded border border-[#22C55E]/40 bg-[#0D2115] px-1.5 py-0.5 font-mono text-[10px] text-[#86EFAC]">
                                          {cand.node.enableHttpRegistration ? 'HTTP Reg + Password' : 'IAX Reg + Password'}
                                        </span>
                                      )}
                                      {cand.simpleUsbMatchedStanza && (
                                        <span className="rounded border border-[#38BDF8]/40 bg-[#0F2436] px-1.5 py-0.5 font-mono text-[10px] text-[#7DD3FC]">
                                          simpleusb [{cand.simpleUsbMatchedStanza}]
                                        </span>
                                      )}
                                      {cand.alreadyInConsole && (
                                        <span className="rounded border border-[#F59E0B]/40 bg-[#1F170A] px-1.5 py-0.5 font-mono text-[10px] text-[#FCD34D]">
                                          Already in Console
                                        </span>
                                      )}
                                      {cand.isFactoryPlaceholder && (
                                        <span className="rounded border border-[#475569] bg-[#1E293B] px-1.5 py-0.5 font-mono text-[10px] text-[#94A3B8]">
                                          Factory Default Placeholder
                                        </span>
                                      )}
                                    </div>
                                    <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 font-mono text-[10px] text-[#94A3B8]">
                                      <span>ID: {cand.node.idRecording}</span>
                                      {cand.node.startupMacro && <span>Startup: {cand.node.startupMacro}</span>}
                                      <span>Source: {cand.sourceFiles.join(', ')}</span>
                                    </div>
                                  </div>
                                </label>
                              );
                            })}
                          </div>
                        )}
                      </div>

                      {/* Discovered Global & Conversion Options */}
                      <div className="rounded-md border border-[#222B38] bg-[#0B0F14] p-3.5 space-y-2.5 text-xs">
                        <div className="text-[11px] font-semibold uppercase tracking-wide text-[#94A3B8]">
                          Import &amp; Conversion Options
                        </div>

                        {importScan.iaxPort !== null && (
                          <label className="flex items-center gap-2 text-[#CBD5E1] cursor-pointer">
                            <input
                              type="checkbox"
                              checked={importIaxPortOpt}
                              onChange={(e) => setImportIaxPortOpt(e.target.checked)}
                              className="h-3.5 w-3.5 accent-[#38BDF8]"
                            />
                            <span>
                              Import IAX2 UDP port <span className="font-mono text-[#7DD3FC]">{importScan.iaxPort}</span> from{' '}
                              <span className="font-mono">/etc/asterisk/iax.conf</span>
                            </span>
                          </label>
                        )}

                        {importScan.remoteNodes.length > 0 && (
                          <label className="flex items-center gap-2 text-[#CBD5E1] cursor-pointer">
                            <input
                              type="checkbox"
                              checked={importRemoteNodesOpt}
                              onChange={(e) => setImportRemoteNodesOpt(e.target.checked)}
                              className="h-3.5 w-3.5 accent-[#38BDF8]"
                            />
                            <span>
                              Import {importScan.remoteNodes.length} remote / LAN node mapping(s) from{' '}
                              <span className="font-mono">[nodes]</span> ({importScan.remoteNodes.map((r) => r.nodeNumber).join(', ')})
                            </span>
                          </label>
                        )}

                        {importScan.managerAdminSecretFound && (
                          <label className="flex items-center gap-2 text-[#CBD5E1] cursor-pointer">
                            <input
                              type="checkbox"
                              checked={importManagerSecretOpt}
                              onChange={(e) => setImportManagerSecretOpt(e.target.checked)}
                              className="h-3.5 w-3.5 accent-[#38BDF8]"
                            />
                            <span>
                              Preserve existing AMI <span className="font-mono">[admin]</span> secret from{' '}
                              <span className="font-mono">/etc/asterisk/manager.conf</span>
                            </span>
                          </label>
                        )}

                        <label className="flex items-center gap-2 text-[#CBD5E1] cursor-pointer">
                          <input
                            type="checkbox"
                            checked={importReplacePlaceholders}
                            onChange={(e) => setImportReplacePlaceholders(e.target.checked)}
                            className="h-3.5 w-3.5 accent-[#38BDF8]"
                          />
                          <span>
                            Remove unconfigured console placeholder nodes (<span className="font-mono">0000</span> / default{' '}
                            <span className="font-mono">1999</span>)
                          </span>
                        </label>

                        {importScan.nodes.some((c) => c.alreadyInConsole) && (
                          <label className="flex items-center gap-2 text-[#CBD5E1] cursor-pointer">
                            <input
                              type="checkbox"
                              checked={importOverwriteExisting}
                              onChange={(e) => setImportOverwriteExisting(e.target.checked)}
                              className="h-3.5 w-3.5 accent-[#38BDF8]"
                            />
                            <span>Overwrite existing console node entries with live /etc/asterisk settings</span>
                          </label>
                        )}

                        <div className="border-t border-[#1E2734] pt-2.5">
                          <label className="flex items-start gap-2 text-[#CBD5E1] cursor-pointer">
                            <input
                              type="checkbox"
                              checked={importConvertAndDeploy}
                              onChange={(e) => setImportConvertAndDeploy(e.target.checked)}
                              className="mt-0.5 h-3.5 w-3.5 accent-[#38BDF8]"
                            />
                            <span>
                              <span className="font-semibold text-[#EEF2F6]">
                                Immediately convert &amp; write managed config files and restart Asterisk
                              </span>
                              <span className="block text-[11px] text-[#94A3B8]">
                                Creates a timestamped backup under <span className="font-mono">/etc/asterisk/dvswitch-import-backup-…/</span>, archives any duplicate third-party{' '}
                                <span className="font-mono">rpt.d/*.conf</span> stanzas, writes{' '}
                                <span className="font-mono">dvswitch-asl-&lt;node&gt;.conf</span>, and restarts Asterisk. Leave unchecked to review imported settings in the console first.
                              </span>
                            </span>
                          </label>
                        </div>
                      </div>
                    </>
                  )}
                </>
              )}
            </div>

            <div className="flex items-center justify-between gap-3 border-t border-[#222B38] bg-[#0E131A] px-5 py-3">
              <button
                type="button"
                onClick={() => void handleOpenImportScan()}
                disabled={scanningImport || applyingImport}
                className="inline-flex items-center gap-1.5 rounded-md border border-[#222B38] bg-[#11161D] px-3 py-1.5 text-xs text-[#CBD5E1] hover:border-[#38BDF8] disabled:opacity-50 cursor-pointer"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${scanningImport ? 'animate-spin' : ''}`} />
                <span>Rescan</span>
              </button>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setImportModalOpen(false)}
                  disabled={applyingImport}
                  className="rounded-md border border-[#222B38] bg-[#0B0F14] px-3.5 py-1.5 text-xs text-[#CBD5E1] hover:border-[#334155] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => void handleApplyImport()}
                  disabled={
                    scanningImport ||
                    applyingImport ||
                    !importScan ||
                    (importSelectedNodes.length === 0 &&
                      !(importIaxPortOpt && importScan.iaxPort !== null) &&
                      !(importRemoteNodesOpt && importScan.remoteNodes.length > 0) &&
                      !(importManagerSecretOpt && importScan.managerAdminSecretFound))
                  }
                  className="inline-flex items-center gap-1.5 rounded-md bg-[#0284C7] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#0369A1] disabled:opacity-50 cursor-pointer"
                >
                  {applyingImport ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Download className="h-3.5 w-3.5" />
                  )}
                  <span>
                    {applyingImport
                      ? 'Importing…'
                      : importConvertAndDeploy
                      ? 'Import, Convert & Restart Asterisk'
                      : 'Import into Console'}
                  </span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Retevis RT97L Repeater Setup Required Modal */}
      {rt97lModalState && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-black/75 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-labelledby="rt97l-setup-modal-title"
          onClick={() => setRt97lModalState(null)}
        >
          <div
            className="w-full max-w-lg rounded-lg border border-[#F59E0B]/40 bg-[#11161D] shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3 border-b border-[#222B38] bg-[#1A150B] px-5 py-4">
              <div className="flex items-center gap-2.5">
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-[#F59E0B]/40 bg-[#2A1E0B] text-[#F59E0B]">
                  <AlertTriangle className="h-4 w-4" />
                </div>
                <div>
                  <h3
                    id="rt97l-setup-modal-title"
                    className="text-sm font-semibold text-[#FEF3C7]"
                  >
                    Retevis RT97L Repeater Setup Required
                  </h3>
                  <p className="mt-0.5 text-[11px] text-[#FDE68A]/80">
                    RIM-Lite (Retevis RT97L GMRS Repeater) SimpleUSB Preset
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setRt97lModalState(null)}
                aria-label="Close setup notice"
                className="rounded p-1 text-[#94A3B8] hover:bg-[#1E2734] hover:text-[#EEF2F6] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-4 px-5 py-4 text-xs text-[#CBD5E1]">
              <div className="rounded-md border border-[#F59E0B]/30 bg-[#0B0F14] p-3.5 space-y-2.5">
                <p className="text-xs text-[#EEF2F6]">
                  In the RT97L programming software, go to{' '}
                  <span className="font-mono font-semibold text-[#38BDF8]">
                    Edit &gt; Optional Features
                  </span>{' '}
                  and configure:
                </p>
                <ul className="space-y-1.5 pl-1 font-mono text-xs">
                  <li className="flex items-center justify-between rounded border border-[#1E2734] bg-[#11161D] px-3 py-1.5">
                    <span className="text-[#94A3B8]">Relay</span>
                    <span className="font-semibold text-[#FDE68A]">OFF</span>
                  </li>
                  <li className="flex items-center justify-between rounded border border-[#1E2734] bg-[#11161D] px-3 py-1.5">
                    <span className="text-[#94A3B8]">Audio Output</span>
                    <span className="font-semibold text-[#38BDF8]">7</span>
                  </li>
                  <li className="flex items-center justify-between rounded border border-[#1E2734] bg-[#11161D] px-3 py-1.5">
                    <span className="text-[#94A3B8]">Mic Gain</span>
                    <span className="font-semibold text-[#38BDF8]">2</span>
                  </li>
                </ul>
              </div>

              <div className="rounded-md border border-[#1E2734] bg-[#0B0F14]/80 p-3 space-y-2">
                <div className="text-[11px] font-semibold text-[#EEF2F6]">
                  SimpleUSB Preset Values ({rt97lModalState.mode === 'apply' ? 'Will Be Applied' : 'Applied Defaults'})
                </div>
                <div className="grid grid-cols-2 gap-x-4 gap-y-1 font-mono text-[11px] text-[#94A3B8]">
                  <div>
                    rxboost = <span className="text-[#EEF2F6]">0</span>
                  </div>
                  <div>
                    carrierfrom = <span className="text-[#EEF2F6]">usbinvert</span>
                  </div>
                  <div>
                    ctcssfrom = <span className="text-[#EEF2F6]">no</span>
                  </div>
                  <div>
                    plfilter = <span className="text-[#EEF2F6]">yes</span>
                  </div>
                  <div>
                    txmixa = <span className="text-[#EEF2F6]">voice</span>
                  </div>
                  <div>
                    preemphasis = <span className="text-[#EEF2F6]">0</span>
                  </div>
                  <div>
                    deemphasis = <span className="text-[#EEF2F6]">0</span>
                  </div>
                  <div>
                    invertptt = <span className="text-[#EEF2F6]">0</span>
                  </div>
                </div>
                <p className="text-[10px] text-[#64748B]">
                  RT97L provides de-emphasized RX audio (Pin 5 → RIM-Lite Pin 6) and uses Active Low COS (Pin 3 → Pin 3) &amp; Active Low PTT (Pin 9 ← Pin 5).
                </p>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 border-t border-[#222B38] bg-[#0E131A] px-5 py-3">
              {rt97lModalState.mode === 'apply' && (
                <button
                  type="button"
                  onClick={() => setRt97lModalState(null)}
                  className="rounded-md border border-[#222B38] bg-[#0B0F14] px-3.5 py-1.5 text-xs text-[#CBD5E1] hover:border-[#334155] cursor-pointer"
                >
                  Cancel
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  const shouldApply = rt97lModalState.mode === 'apply';
                  setRt97lModalState(null);
                  if (shouldApply) {
                    applyRimLiteRt97lPreset();
                  }
                }}
                className="inline-flex items-center gap-1.5 rounded-md bg-[#0284C7] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#0369A1] cursor-pointer"
              >
                <Check className="h-3.5 w-3.5" />
                <span>OK / Acknowledge</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
