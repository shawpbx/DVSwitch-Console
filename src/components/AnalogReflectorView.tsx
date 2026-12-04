import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Download,
  Eye,
  EyeOff,
  Network,
  Plus,
  Power,
  Radio,
  RefreshCw,
  RotateCcw,
  Save,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react';
import type {
  AllStarConfig,
  AnalogReflectorAbBridge,
  AnalogReflectorAslBridge,
  AnalogReflectorConfig,
  BridgeConfig,
  DeployConfigResult,
  HostEnvironment,
  StationIdentity,
} from '../types/dvswitch';
import { getAllStarNodes, isQx18bManagedNode } from '../lib/generators';

interface AnalogReflectorViewProps {
  host: HostEnvironment;
  station: StationIdentity;
  bridges: BridgeConfig[];
  allstar: AllStarConfig;
  webGuiPort: number;
  config: AnalogReflectorConfig;
  onSaveConfig: (config: AnalogReflectorConfig) => Promise<{ ok: boolean; error?: string }>;
  onDeployConfig: (restartService?: boolean) => Promise<DeployConfigResult | null>;
  onImportFromHost: () => Promise<{ ok: boolean; error?: string }>;
}

const STANDARD_CLIENT_MODES = [
  'Intercom',
  'DMR',
  'STFU',
  'DSTAR|D-Star',
  'NXDN',
  'P25',
  'YSF',
  'ASL|AllStar',
];

const LOG_LEVEL_OPTIONS = [
  { value: '0', label: '0 — Verbose / Debug' },
  { value: '1', label: '1 — Trace' },
  { value: '2', label: '2 — Info (Recommended)' },
  { value: '3', label: '3 — Warning' },
  { value: '4', label: '4 — Error' },
  { value: '5', label: '5 — Fatal' },
];

export function AnalogReflectorView({
  host,
  station,
  bridges,
  allstar,
  webGuiPort,
  config,
  onSaveConfig,
  onDeployConfig,
  onImportFromHost,
}: AnalogReflectorViewProps) {
  const [draft, setDraft] = useState<AnalogReflectorConfig>(config);
  const [selectedLocalAslId, setSelectedLocalAslId] = useState<string>('');
  const [customModeInput, setCustomModeInput] = useState('');
  const [visibleSecrets, setVisibleSecrets] = useState<Record<string, boolean>>({});
  const [saving, setSaving] = useState(false);
  const [deploying, setDeploying] = useState(false);
  const [importing, setImporting] = useState(false);
  const [savedFeedback, setSavedFeedback] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [deployResult, setDeployResult] = useState<DeployConfigResult | null>(null);

  useEffect(() => {
    setDraft(config);
  }, [config]);

  const localAslNodes = useMemo(() => getAllStarNodes(allstar), [allstar]);

  const isDirty = useMemo(
    () => JSON.stringify(draft) !== JSON.stringify(config),
    [draft, config]
  );

  const portWarnings = useMemo(() => {
    const warns: string[] = [];
    const ws = Number(draft.wsPort);
    if (ws === webGuiPort) {
      warns.push(
        `wsPort (${ws}) conflicts with the DVSwitch WebGUI port (${webGuiPort}). Choose another port such as 8082.`
      );
    }
    if (ws === 80 || ws === 443) {
      warns.push(
        `wsPort (${ws}) may conflict with Apache / Allmon3 on Debian 13. Use a dedicated port like 8082 if Allmon3 is installed.`
      );
    }
    if (draft.dmrID.trim() === '1234567' && station.dmrId && station.dmrId !== '1234567') {
      warns.push(
        `dmrID is still set to placeholder 1234567 (your Station Identity DMR ID is ${station.dmrId}).`
      );
    }

    // Detect UDP port collision between Analog_Reflector top-level USRP listen port and local Asterisk chan_usrp nodes
    const arRx = Number(draft.usrpRxPort);
    const arTx = Number(draft.usrpTxPort);
    if (Number.isInteger(arRx) && arRx > 0) {
      const collidingAsl = localAslNodes.find(
        (n) =>
          n.rxChannel === 'usrp' &&
          (n.usrpRxPort === arRx || n.usrpTxPort === arRx)
      );
      if (collidingAsl) {
        warns.push(
          `usrpRxPort (${arRx}) collides with local Asterisk chan_usrp Node ${collidingAsl.nodeNumber} (RX ${collidingAsl.usrpRxPort} / TX ${collidingAsl.usrpTxPort}). Two daemons cannot bind the same UDP port on 127.0.0.1 — create a dedicated Analog_Bridge with target "Analog_Reflector" or assign unique USRP ports.`
        );
      }
    }

    // Detect uncrossed Analog_Bridge <-> Analog_Reflector port mapping (rxPort == AB.usrpRxPort instead of crossed)
    if (Number.isInteger(arRx) && Number.isInteger(arTx) && arRx > 0 && arTx > 0 && arRx !== arTx) {
      const uncrossedBridge = bridges.find(
        (b) => b.enabled && b.usrpRxPort === arRx && b.usrpTxPort === arTx && b.usrpRxPort !== b.usrpTxPort
      );
      if (uncrossedBridge) {
        warns.push(
          `Top-level USRP ports (TX ${arTx} / RX ${arRx}) are identical to "${uncrossedBridge.name}" instead of crossed! Swap them to TX ${uncrossedBridge.usrpRxPort} / RX ${uncrossedBridge.usrpTxPort} (or click "Pull from Analog_Bridge Profiles") so audio passes.`
        );
      }
    }

    const hasUncrossedAbEntry = draft.abBridges.some((ab) =>
      bridges.some(
        (b) =>
          b.usrpRxPort !== b.usrpTxPort &&
          ab.rxPort === String(b.usrpRxPort) &&
          ab.txPort === String(b.usrpTxPort)
      )
    );
    if (hasUncrossedAbEntry) {
      warns.push(
        'One or more Analog_Bridge (AB) entries have uncrossed RX/TX ports (same as Analog_Bridge.ini instead of swapped). Click "Pull from Analog_Bridge Profiles" to automatically cross them.'
      );
    }
    return warns;
  }, [
    draft.wsPort,
    draft.dmrID,
    draft.usrpRxPort,
    draft.usrpTxPort,
    draft.abBridges,
    webGuiPort,
    station.dmrId,
    localAslNodes,
    bridges,
  ]);

  const updateDraft = (patch: Partial<AnalogReflectorConfig>) => {
    setSavedFeedback(false);
    setErrorMessage(null);
    setDraft((prev) => ({ ...prev, ...patch }));
  };

  const toggleClientMode = (modeToken: string) => {
    setSavedFeedback(false);
    setDraft((prev) => {
      const exists = prev.clientModes.includes(modeToken);
      return {
        ...prev,
        clientModes: exists
          ? prev.clientModes.filter((m) => m !== modeToken)
          : [...prev.clientModes, modeToken],
      };
    });
  };

  const handleAddCustomMode = () => {
    const clean = customModeInput.trim();
    if (!clean || draft.clientModes.includes(clean)) return;
    updateDraft({ clientModes: [...draft.clientModes, clean] });
    setCustomModeInput('');
  };

  const qx18bAslNode = useMemo(
    () => localAslNodes.find((n) => isQx18bManagedNode(n)),
    [localAslNodes]
  );

  const defaultAmiSecret = (allstar.managerAdminSecret ?? '').trim() || 'llcgi';

  const addAslNodeEntry = (picked: (typeof localAslNodes)[number]) => {
    const nodeNum = picked.nodeNumber.trim() || '1999';
    const existingIdx = draft.aslBridges.findIndex((b) => b.node.trim() === nodeNum);
    const existingSecret = existingIdx >= 0 ? draft.aslBridges[existingIdx].amiSecret : '';
    const nextEntry: AnalogReflectorAslBridge = {
      id: existingIdx >= 0 ? draft.aslBridges[existingIdx].id : `ar-asl-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      node: nodeNum,
      address: '127.0.0.1',
      rxPort: String(picked.usrpTxPort ?? 34001),
      txPort: String(picked.usrpRxPort ?? 32001),
      rights: existingIdx >= 0 ? draft.aslBridges[existingIdx].rights : 3,
      amiUserName: existingIdx >= 0 ? draft.aslBridges[existingIdx].amiUserName : 'admin',
      amiSecret:
        existingSecret && existingSecret !== 'llcgi' ? existingSecret : defaultAmiSecret,
    };
    if (existingIdx >= 0) {
      updateDraft({
        aslBridges: draft.aslBridges.map((item, i) => (i === existingIdx ? nextEntry : item)),
      });
    } else {
      updateDraft({ aslBridges: [...draft.aslBridges, nextEntry] });
    }
  };

  const handleAddAslFromLocal = () => {
    const picked =
      localAslNodes.find((n) => n.id === selectedLocalAslId) ?? localAslNodes[0];
    if (!picked) return;
    addAslNodeEntry(picked);
  };

  const handleAddBlankAsl = () => {
    const nextEntry: AnalogReflectorAslBridge = {
      id: `ar-asl-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      node: '',
      address: '127.0.0.1',
      rxPort: String(34001 + draft.aslBridges.length * 10),
      txPort: String(32001 + draft.aslBridges.length * 10),
      rights: 3,
      amiUserName: 'admin',
      amiSecret: defaultAmiSecret,
    };
    updateDraft({ aslBridges: [...draft.aslBridges, nextEntry] });
  };

  const updateAslBridge = (id: string, patch: Partial<AnalogReflectorAslBridge>) => {
    updateDraft({
      aslBridges: draft.aslBridges.map((entry) =>
        entry.id === id ? { ...entry, ...patch } : entry
      ),
    });
  };

  const removeAslBridge = (id: string) => {
    updateDraft({
      aslBridges: draft.aslBridges.filter((entry) => entry.id !== id),
    });
  };

  const handleAddBlankAb = () => {
    const basePort = 51100 + draft.abBridges.length * 1000;
    const nextEntry: AnalogReflectorAbBridge = {
      id: `ar-ab-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: 'DMR',
      address: '127.0.0.1',
      rxPort: String(basePort),
      txPort: String(basePort + 3),
      rights: 1,
    };
    updateDraft({ abBridges: [...draft.abBridges, nextEntry] });
  };

  const handleSyncAbFromBridges = () => {
    if (bridges.length === 0) return;
    // Cross USRP ports: Analog_Reflector listens on Analog_Bridge's txPort and transmits to Analog_Bridge's rxPort
    const mapped: AnalogReflectorAbBridge[] = bridges.map((b, idx) => ({
      id: `ar-ab-sync-${idx + 1}`,
      name: b.mode === 'DSTAR' ? 'D-Star' : b.mode,
      address: '127.0.0.1',
      rxPort: String(b.usrpTxPort),
      txPort: String(b.usrpRxPort),
      rights: 1,
    }));
    // Prefer a dedicated Analog_Reflector bridge for top-level usrpTxPort/usrpRxPort, otherwise first enabled bridge
    const primary =
      bridges.find((b) => b.enabled && b.endpointType === 'Analog_Reflector') ??
      bridges.find((b) => b.endpointType === 'Analog_Reflector') ??
      bridges.find((b) => b.enabled) ??
      bridges[0];
    updateDraft({
      abBridges: mapped,
      ...(primary
        ? {
            usrpTxPort: String(primary.usrpRxPort),
            usrpRxPort: String(primary.usrpTxPort),
          }
        : {}),
    });
  };

  const updateAbBridge = (id: string, patch: Partial<AnalogReflectorAbBridge>) => {
    updateDraft({
      abBridges: draft.abBridges.map((entry) =>
        entry.id === id ? { ...entry, ...patch } : entry
      ),
    });
  };

  const removeAbBridge = (id: string) => {
    updateDraft({
      abBridges: draft.abBridges.filter((entry) => entry.id !== id),
    });
  };

  const handleSave = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setErrorMessage(null);
    setSaving(true);
    try {
      const res = await onSaveConfig(draft);
      if (!res.ok) {
        setErrorMessage(res.error ?? 'Unable to save Analog_Reflector configuration.');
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
        setErrorMessage(saveRes.error ?? 'Failed to save Analog_Reflector settings before deploy.');
        return;
      }
      const res = await onDeployConfig(true);
      if (res) {
        setDeployResult(res);
      }
    } finally {
      setDeploying(false);
    }
  };

  const handleDisableAtBoot = async () => {
    setErrorMessage(null);
    setDeploying(true);
    try {
      const nextDraft: AnalogReflectorConfig = { ...draft, enableAtBoot: false };
      setDraft(nextDraft);
      const saveRes = await onSaveConfig(nextDraft);
      if (!saveRes.ok) {
        setErrorMessage(saveRes.error ?? 'Failed to save boot setting.');
        return;
      }
      const res = await onDeployConfig(true);
      if (res) {
        setDeployResult(res);
      }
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
        setErrorMessage(res.error ?? 'Could not import /opt/Analog_Reflector/Analog_Reflector.json.');
      }
    } finally {
      setImporting(false);
    }
  };

  const customClientModes = draft.clientModes.filter((m) => !STANDARD_CLIENT_MODES.includes(m));

  return (
    <div className="space-y-6">
      {/* Top Action & Status Bar */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-md border border-[#222B38] bg-[#11161D] px-5 py-4">
        <div>
          <h2 className="text-sm font-semibold text-[#EEF2F6]">
            Analog_Reflector Configuration (WebRTC / hUC &amp; DVSwitch Mobile)
          </h2>
          <p className="mt-0.5 text-xs text-[#94A3B8]">
            Manage <span className="font-mono text-[#CBD5E1]">/opt/Analog_Reflector/Analog_Reflector.json</span>, WebSocket &amp; DVSwitch Mobile ports, and{' '}
            <span className="font-mono text-[#CBD5E1]">bridges.asl</span> /{' '}
            <span className="font-mono text-[#CBD5E1]">bridges.ab</span> routing tables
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
                ? 'Write JSON & Restart Analog_Reflector'
                : 'Write JSON & Disable at Boot'}
            </span>
          </button>
        </div>
      </div>

      {/* Deploy Confirmation Banner */}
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
              ? `Wrote ${deployResult.writtenFiles.join(', ')} and restarted ${deployResult.restartedServices.join(', ') || 'none'}.`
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

      {/* Port / Placeholder Warnings */}
      {portWarnings.length > 0 && (
        <div className="flex items-start gap-3 rounded-md border border-[#F59E0B]/40 bg-[#231A0B] px-4 py-3 text-xs text-[#FDE68A]">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#F59E0B]" />
          <ul className="space-y-1">
            {portWarnings.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        </div>
      )}

      <form onSubmit={handleSave} className="space-y-6">
        {/* Card 1: Core Identity, Ports & Runtime Options */}
        <section className="rounded-md border border-[#222B38] bg-[#11161D] p-5 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1E2734] pb-3.5">
            <div className="flex items-center gap-2">
              <SlidersHorizontal className="h-4 w-4 text-[#38BDF8]" />
              <div>
                <h3 className="text-sm font-semibold text-[#EEF2F6]">
                  Core Identity, Ports &amp; Runtime
                </h3>
                <p className="text-xs text-[#94A3B8]">
                  Global Analog_Reflector parameters, WebSocket/hUC port, DVSwitch Mobile UDP port, and MQTT broker
                </p>
              </div>
            </div>
            <span className="font-mono text-xs text-[#38BDF8] tabular-nums">
              WS TCP {draft.wsPort || '8082'} · Mobile UDP {draft.mobilePort || '52000'}
            </span>
          </div>

          {/* Boot Startup Policy */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-[#1E2734] bg-[#0B0F14] px-4 py-3">
            <label className="flex items-start gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={Boolean(draft.enableAtBoot)}
                onChange={(e) => updateDraft({ enableAtBoot: e.target.checked })}
                className="mt-0.5 h-3.5 w-3.5 accent-[#38BDF8]"
              />
              <div>
                <div className="flex items-center gap-2 text-xs font-medium text-[#EEF2F6]">
                  <Power className={`h-3.5 w-3.5 ${draft.enableAtBoot ? 'text-[#22C55E]' : 'text-[#94A3B8]'}`} />
                  <span>Start analog_reflector.service automatically at boot</span>
                </div>
                <div className="mt-0.5 text-[11px] text-[#94A3B8]">
                  {draft.enableAtBoot
                    ? 'Enabled: systemd will start Analog_Reflector on Debian 13 boot and restart it on deploy.'
                    : 'Disabled at boot: Analog_Reflector will stay stopped across reboots and will not fault unless you enable it.'}
                </div>
              </div>
            </label>

            <button
              type="button"
              disabled={deploying || saving}
              onClick={() => void handleDisableAtBoot()}
              className="inline-flex items-center gap-1.5 rounded-md border border-[#222B38] bg-[#181F29] px-3 py-1.5 text-xs font-medium text-[#CBD5E1] hover:border-[#F59E0B] hover:text-[#FDE68A] disabled:opacity-40 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Power className="h-3.5 w-3.5" />
              <span>Disable &amp; Stop Now</span>
            </button>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-4">
            <div>
              <label className="block text-xs text-[#94A3B8]">Node Name (nodeName)</label>
              <input
                type="text"
                value={draft.nodeName}
                onChange={(e) => updateDraft({ nodeName: e.target.value })}
                placeholder="DVSwitch"
                className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
              />
            </div>

            <div>
              <div className="flex items-center justify-between gap-2">
                <label className="block text-xs text-[#94A3B8]">DMR ID (dmrID)</label>
                {station.dmrId && draft.dmrID !== station.dmrId && (
                  <button
                    type="button"
                    onClick={() => updateDraft({ dmrID: station.dmrId })}
                    className="font-mono text-[10px] text-[#38BDF8] hover:underline cursor-pointer"
                  >
                    Use {station.dmrId}
                  </button>
                )}
              </div>
              <input
                type="text"
                value={draft.dmrID}
                onChange={(e) =>
                  updateDraft({ dmrID: e.target.value.replace(/\D/g, '').slice(0, 9) })
                }
                placeholder="3100001"
                className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] tabular-nums focus:border-[#38BDF8] focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs text-[#94A3B8]">Analog_Bridge IP (abAddress)</label>
              <input
                type="text"
                value={draft.abAddress}
                onChange={(e) => updateDraft({ abAddress: e.target.value })}
                placeholder="127.0.0.1"
                className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs text-[#94A3B8]">Default Rights Mask (rightsMask)</label>
              <input
                type="text"
                value={draft.rightsMask}
                onChange={(e) =>
                  updateDraft({ rightsMask: e.target.value.replace(/\D/g, '').slice(0, 3) })
                }
                placeholder="4"
                className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] tabular-nums focus:border-[#38BDF8] focus:outline-none"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-4">
            <div>
              <label className="block text-xs text-[#94A3B8]">WebSocket / hUC Port (wsPort)</label>
              <input
                type="text"
                value={draft.wsPort}
                onChange={(e) =>
                  updateDraft({ wsPort: e.target.value.replace(/\D/g, '').slice(0, 5) })
                }
                placeholder="8082"
                className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] tabular-nums focus:border-[#38BDF8] focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs text-[#94A3B8]">DVSwitch Mobile UDP (mobilePort)</label>
              <input
                type="text"
                value={draft.mobilePort}
                onChange={(e) =>
                  updateDraft({ mobilePort: e.target.value.replace(/\D/g, '').slice(0, 5) })
                }
                placeholder="52000"
                className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] tabular-nums focus:border-[#38BDF8] focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs text-[#94A3B8]">USRP TX Port (usrpTxPort)</label>
              <input
                type="text"
                value={draft.usrpTxPort}
                onChange={(e) =>
                  updateDraft({ usrpTxPort: e.target.value.replace(/\D/g, '').slice(0, 5) })
                }
                placeholder="31001"
                className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] tabular-nums focus:border-[#38BDF8] focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs text-[#94A3B8]">USRP RX Port (usrpRxPort)</label>
              <input
                type="text"
                value={draft.usrpRxPort}
                onChange={(e) =>
                  updateDraft({ usrpRxPort: e.target.value.replace(/\D/g, '').slice(0, 5) })
                }
                placeholder="31001"
                className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] tabular-nums focus:border-[#38BDF8] focus:outline-none"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div>
              <label className="block text-xs text-[#94A3B8]">MQTT Broker URL (brokerURL)</label>
              <input
                type="text"
                value={draft.brokerURL}
                onChange={(e) => updateDraft({ brokerURL: e.target.value })}
                placeholder="mqtt://localhost:1883"
                className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs text-[#94A3B8]">Log File Path (logFileName)</label>
              <input
                type="text"
                value={draft.logFileName}
                onChange={(e) => updateDraft({ logFileName: e.target.value })}
                placeholder="/var/log/dvswitch/Analog_Reflector.log"
                className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs text-[#94A3B8]">Log Level (logLevel)</label>
              <select
                value={draft.logLevel}
                onChange={(e) => updateDraft({ logLevel: e.target.value })}
                className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
              >
                {LOG_LEVEL_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="block text-xs text-[#94A3B8]">SSL Key Directory (keyDir)</label>
              <input
                type="text"
                value={draft.keyDir}
                onChange={(e) => updateDraft({ keyDir: e.target.value })}
                placeholder="./ssl/"
                className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs text-[#94A3B8]">Web Root Directory (siteroot)</label>
              <input
                type="text"
                value={draft.siteroot}
                onChange={(e) => updateDraft({ siteroot: e.target.value })}
                placeholder="./arRoot"
                className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
              />
            </div>
          </div>

          {/* Boolean Flags */}
          <div className="grid grid-cols-1 gap-3 border-t border-[#1E2734] pt-4 sm:grid-cols-3">
            <label className="flex items-start gap-2.5 rounded-md border border-[#1E2734] bg-[#0B0F14] p-3 cursor-pointer">
              <input
                type="checkbox"
                checked={draft.autoMute}
                onChange={(e) => updateDraft({ autoMute: e.target.checked })}
                className="mt-0.5 h-3.5 w-3.5 accent-[#38BDF8]"
              />
              <div>
                <div className="text-xs font-medium text-[#EEF2F6]">Auto Mute (autoMute)</div>
                <div className="text-[11px] text-[#94A3B8]">
                  Mute other sources automatically while a client transmits
                </div>
              </div>
            </label>

            <label className="flex items-start gap-2.5 rounded-md border border-[#1E2734] bg-[#0B0F14] p-3 cursor-pointer">
              <input
                type="checkbox"
                checked={draft.disallowUnknownClients}
                onChange={(e) => updateDraft({ disallowUnknownClients: e.target.checked })}
                className="mt-0.5 h-3.5 w-3.5 accent-[#38BDF8]"
              />
              <div>
                <div className="text-xs font-medium text-[#EEF2F6]">Disallow Unknown Clients</div>
                <div className="text-[11px] text-[#94A3B8]">
                  Require clients to be listed in Analog_Reflector users.json
                </div>
              </div>
            </label>

            <label className="flex items-start gap-2.5 rounded-md border border-[#1E2734] bg-[#0B0F14] p-3 cursor-pointer">
              <input
                type="checkbox"
                checked={draft.clientDebugMode}
                onChange={(e) => updateDraft({ clientDebugMode: e.target.checked })}
                className="mt-0.5 h-3.5 w-3.5 accent-[#38BDF8]"
              />
              <div>
                <div className="text-xs font-medium text-[#EEF2F6]">Client Debug Mode</div>
                <div className="text-[11px] text-[#94A3B8]">
                  Emit verbose browser/hUC debug logs in client console
                </div>
              </div>
            </label>
          </div>

          {/* Client Modes Selector */}
          <div className="border-t border-[#1E2734] pt-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="text-xs font-medium text-[#EEF2F6]">
                  Enabled Client Modes (clientModes)
                </div>
                <div className="text-[11px] text-[#94A3B8]">
                  Modes presented in the Analog_Reflector WebRTC (hUC) and DVSwitch Mobile mode switcher
                </div>
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={customModeInput}
                  onChange={(e) => setCustomModeInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleAddCustomMode();
                    }
                  }}
                  placeholder="Custom mode (e.g. M17)"
                  className="w-44 rounded-md border border-[#222B38] bg-[#0B0F14] px-2.5 py-1.5 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                />
                <button
                  type="button"
                  onClick={handleAddCustomMode}
                  className="inline-flex items-center gap-1 rounded-md border border-[#222B38] bg-[#181F29] px-2.5 py-1.5 text-xs font-medium text-[#EEF2F6] hover:border-[#38BDF8] cursor-pointer"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>Add</span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {STANDARD_CLIENT_MODES.map((modeToken) => {
                const checked = draft.clientModes.includes(modeToken);
                return (
                  <label
                    key={modeToken}
                    className={`flex items-center gap-2 rounded-md border px-3 py-2 font-mono text-xs cursor-pointer transition-colors ${
                      checked
                        ? 'border-[#38BDF8]/60 bg-[#0C2438]/50 text-[#EEF2F6]'
                        : 'border-[#1E2734] bg-[#0B0F14] text-[#94A3B8]'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleClientMode(modeToken)}
                      className="h-3.5 w-3.5 accent-[#38BDF8]"
                    />
                    <span className="truncate">{modeToken}</span>
                  </label>
                );
              })}
              {customClientModes.map((modeToken) => (
                <div
                  key={modeToken}
                  className="flex items-center justify-between gap-2 rounded-md border border-[#38BDF8]/60 bg-[#0C2438]/50 px-3 py-2 font-mono text-xs text-[#EEF2F6]"
                >
                  <span className="truncate">{modeToken}</span>
                  <button
                    type="button"
                    onClick={() => toggleClientMode(modeToken)}
                    aria-label={`Remove mode ${modeToken}`}
                    className="text-[#94A3B8] hover:text-[#EF4444] cursor-pointer"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Card 2: bridges.asl — AllStarLink Node Bridges */}
        <section className="rounded-md border border-[#222B38] bg-[#11161D]">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#222B38] px-5 py-3.5">
            <div className="flex items-center gap-2">
              <Radio className="h-4 w-4 text-[#22C55E]" />
              <div>
                <h3 className="text-sm font-semibold text-[#EEF2F6]">
                  AllStarLink Bridges (bridges.asl · {draft.aslBridges.length})
                </h3>
                <p className="text-xs text-[#94A3B8]">
                  Map Analog_Reflector to local or remote AllStarLink nodes and Asterisk Manager Interface (AMI) credentials
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <select
                value={selectedLocalAslId || localAslNodes[0]?.id || ''}
                onChange={(e) => setSelectedLocalAslId(e.target.value)}
                aria-label="Select local ASL3 node to import"
                className="rounded-md border border-[#222B38] bg-[#0B0F14] px-2.5 py-1.5 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
              >
                {localAslNodes.map((n, idx) => (
                  <option key={n.id} value={n.id}>
                    Node {n.nodeNumber || String(1999 + idx)}
                    {n.label ? ` — ${n.label}` : ''} ({n.usrpTxPort ?? 34001}/{n.usrpRxPort ?? 32001})
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={handleAddAslFromLocal}
                className="inline-flex items-center gap-1.5 rounded-md border border-[#222B38] bg-[#181F29] px-3 py-1.5 text-xs font-medium text-[#22C55E] hover:border-[#22C55E] whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Add Local ASL3 Node</span>
              </button>
              {qx18bAslNode &&
                !draft.aslBridges.some(
                  (b) => b.node.trim() === qx18bAslNode.nodeNumber.trim()
                ) && (
                  <button
                    type="button"
                    onClick={() => addAslNodeEntry(qx18bAslNode)}
                    className="inline-flex items-center gap-1.5 rounded-md border border-[#1E3A5F] bg-[#0F1E30] px-3 py-1.5 text-xs font-medium text-[#38BDF8] hover:border-[#38BDF8] whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>Add QX-18B (Node {qx18bAslNode.nodeNumber})</span>
                  </button>
                )}
              <button
                type="button"
                onClick={handleAddBlankAsl}
                className="inline-flex items-center gap-1.5 rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-1.5 text-xs font-medium text-[#CBD5E1] hover:border-[#38BDF8] whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Add Custom Row</span>
              </button>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-[#1E2734] text-[#94A3B8]">
                  <th className="px-4 py-2.5 font-medium">Node #</th>
                  <th className="px-3 py-2.5 font-medium">Address</th>
                  <th className="px-3 py-2.5 font-medium">RX Port</th>
                  <th className="px-3 py-2.5 font-medium">TX Port</th>
                  <th className="px-3 py-2.5 font-medium">Rights</th>
                  <th className="px-3 py-2.5 font-medium">AMI User</th>
                  <th className="px-3 py-2.5 font-medium">AMI Secret</th>
                  <th className="px-4 py-2.5 font-medium text-right">Remove</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1A222E]">
                {draft.aslBridges.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="px-5 py-6 text-center text-xs text-[#64748B]">
                      No AllStarLink bridges configured in Analog_Reflector. Click &ldquo;Add Local ASL3 Node&rdquo; above to add one.
                    </td>
                  </tr>
                ) : (
                  draft.aslBridges.map((entry) => {
                    const showSecret = Boolean(visibleSecrets[entry.id]);
                    return (
                      <tr key={entry.id} className="hover:bg-[#141B25]">
                        <td className="px-4 py-2">
                          <input
                            type="text"
                            value={entry.node}
                            onChange={(e) =>
                              updateAslBridge(entry.id, {
                                node: e.target.value.replace(/\D/g, '').slice(0, 7),
                              })
                            }
                            placeholder="1999"
                            className="w-24 rounded border border-[#222B38] bg-[#0B0F14] px-2.5 py-1.5 font-mono text-xs text-[#38BDF8] tabular-nums focus:border-[#38BDF8] focus:outline-none"
                          />
                        </td>
                        <td className="px-3 py-2">
                          <input
                            type="text"
                            value={entry.address}
                            onChange={(e) => updateAslBridge(entry.id, { address: e.target.value })}
                            placeholder="127.0.0.1"
                            className="w-32 rounded border border-[#222B38] bg-[#0B0F14] px-2.5 py-1.5 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                          />
                        </td>
                        <td className="px-3 py-2">
                          <input
                            type="text"
                            value={entry.rxPort}
                            onChange={(e) =>
                              updateAslBridge(entry.id, {
                                rxPort: e.target.value.replace(/\D/g, '').slice(0, 5),
                              })
                            }
                            placeholder="34001"
                            className="w-20 rounded border border-[#222B38] bg-[#0B0F14] px-2.5 py-1.5 font-mono text-xs text-[#EEF2F6] tabular-nums focus:border-[#38BDF8] focus:outline-none"
                          />
                        </td>
                        <td className="px-3 py-2">
                          <input
                            type="text"
                            value={entry.txPort}
                            onChange={(e) =>
                              updateAslBridge(entry.id, {
                                txPort: e.target.value.replace(/\D/g, '').slice(0, 5),
                              })
                            }
                            placeholder="32001"
                            className="w-20 rounded border border-[#222B38] bg-[#0B0F14] px-2.5 py-1.5 font-mono text-xs text-[#EEF2F6] tabular-nums focus:border-[#38BDF8] focus:outline-none"
                          />
                        </td>
                        <td className="px-3 py-2">
                          <input
                            type="number"
                            min={0}
                            max={15}
                            value={entry.rights}
                            onChange={(e) =>
                              updateAslBridge(entry.id, { rights: Number(e.target.value) })
                            }
                            className="w-16 rounded border border-[#222B38] bg-[#0B0F14] px-2 py-1.5 font-mono text-xs text-[#EEF2F6] tabular-nums focus:border-[#38BDF8] focus:outline-none"
                          />
                        </td>
                        <td className="px-3 py-2">
                          <input
                            type="text"
                            value={entry.amiUserName}
                            onChange={(e) =>
                              updateAslBridge(entry.id, { amiUserName: e.target.value })
                            }
                            placeholder="admin"
                            className="w-24 rounded border border-[#222B38] bg-[#0B0F14] px-2.5 py-1.5 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                          />
                        </td>
                        <td className="px-3 py-2">
                          <div className="flex items-center gap-1">
                            <input
                              type={showSecret ? 'text' : 'password'}
                              value={entry.amiSecret}
                              onChange={(e) =>
                                updateAslBridge(entry.id, { amiSecret: e.target.value })
                              }
                              placeholder="manager.conf secret"
                              className="w-28 rounded border border-[#222B38] bg-[#0B0F14] px-2.5 py-1.5 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                            />
                            <button
                              type="button"
                              onClick={() =>
                                setVisibleSecrets((prev) => ({
                                  ...prev,
                                  [entry.id]: !prev[entry.id],
                                }))
                              }
                              aria-label="Toggle AMI secret visibility"
                              className="rounded border border-[#222B38] bg-[#0B0F14] p-1.5 text-[#94A3B8] hover:border-[#38BDF8] cursor-pointer"
                            >
                              {showSecret ? (
                                <EyeOff className="h-3.5 w-3.5" />
                              ) : (
                                <Eye className="h-3.5 w-3.5" />
                              )}
                            </button>
                          </div>
                        </td>
                        <td className="px-4 py-2 text-right">
                          <button
                            type="button"
                            onClick={() => removeAslBridge(entry.id)}
                            aria-label={`Remove ASL node ${entry.node}`}
                            className="rounded border border-[#222B38] bg-[#0B0F14] p-1.5 text-[#94A3B8] hover:border-[#EF4444] hover:text-[#EF4444] cursor-pointer"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </section>

        {/* Card 3: bridges.ab — Analog_Bridge Mode Routing */}
        <section className="rounded-md border border-[#222B38] bg-[#11161D]">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#222B38] px-5 py-3.5">
            <div className="flex items-center gap-2">
              <Network className="h-4 w-4 text-[#38BDF8]" />
              <div>
                <h3 className="text-sm font-semibold text-[#EEF2F6]">
                  Analog_Bridge Mode Bridges (bridges.ab · {draft.abBridges.length})
                </h3>
                <p className="text-xs text-[#94A3B8]">
                  Digital voice mode endpoints exposed to Analog_Reflector clients (DMR, D-Star, NXDN, P25, YSF)
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleSyncAbFromBridges}
                className="inline-flex items-center gap-1.5 rounded-md border border-[#222B38] bg-[#181F29] px-3 py-1.5 text-xs font-medium text-[#38BDF8] hover:border-[#38BDF8] whitespace-nowrap shrink-0 cursor-pointer"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                <span>Pull from Analog_Bridge Profiles</span>
              </button>
              <button
                type="button"
                onClick={handleAddBlankAb}
                className="inline-flex items-center gap-1.5 rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-1.5 text-xs font-medium text-[#CBD5E1] hover:border-[#38BDF8] whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Add Mode Row</span>
              </button>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-[#1E2734] text-[#94A3B8]">
                  <th className="px-5 py-2.5 font-medium">Mode Name</th>
                  <th className="px-4 py-2.5 font-medium">Address</th>
                  <th className="px-4 py-2.5 font-medium">RX Port</th>
                  <th className="px-4 py-2.5 font-medium">TX Port</th>
                  <th className="px-4 py-2.5 font-medium">Rights</th>
                  <th className="px-5 py-2.5 font-medium text-right">Remove</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1A222E]">
                {draft.abBridges.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-5 py-6 text-center text-xs text-[#64748B]">
                      No Analog_Bridge mode entries configured. Add a row or pull from your Analog_Bridge profiles above.
                    </td>
                  </tr>
                ) : (
                  draft.abBridges.map((entry) => (
                    <tr key={entry.id} className="hover:bg-[#141B25]">
                      <td className="px-5 py-2">
                        <input
                          type="text"
                          value={entry.name}
                          onChange={(e) => updateAbBridge(entry.id, { name: e.target.value })}
                          placeholder="DMR"
                          className="w-32 rounded border border-[#222B38] bg-[#0B0F14] px-2.5 py-1.5 font-mono text-xs text-[#38BDF8] focus:border-[#38BDF8] focus:outline-none"
                        />
                      </td>
                      <td className="px-4 py-2">
                        <input
                          type="text"
                          value={entry.address}
                          onChange={(e) => updateAbBridge(entry.id, { address: e.target.value })}
                          placeholder="127.0.0.1"
                          className="w-36 rounded border border-[#222B38] bg-[#0B0F14] px-2.5 py-1.5 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                        />
                      </td>
                      <td className="px-4 py-2">
                        <input
                          type="text"
                          value={entry.rxPort}
                          onChange={(e) =>
                            updateAbBridge(entry.id, {
                              rxPort: e.target.value.replace(/\D/g, '').slice(0, 5),
                            })
                          }
                          placeholder="51100"
                          className="w-24 rounded border border-[#222B38] bg-[#0B0F14] px-2.5 py-1.5 font-mono text-xs text-[#EEF2F6] tabular-nums focus:border-[#38BDF8] focus:outline-none"
                        />
                      </td>
                      <td className="px-4 py-2">
                        <input
                          type="text"
                          value={entry.txPort}
                          onChange={(e) =>
                            updateAbBridge(entry.id, {
                              txPort: e.target.value.replace(/\D/g, '').slice(0, 5),
                            })
                          }
                          placeholder="51103"
                          className="w-24 rounded border border-[#222B38] bg-[#0B0F14] px-2.5 py-1.5 font-mono text-xs text-[#EEF2F6] tabular-nums focus:border-[#38BDF8] focus:outline-none"
                        />
                      </td>
                      <td className="px-4 py-2">
                        <input
                          type="number"
                          min={0}
                          max={15}
                          value={entry.rights}
                          onChange={(e) =>
                            updateAbBridge(entry.id, { rights: Number(e.target.value) })
                          }
                          className="w-20 rounded border border-[#222B38] bg-[#0B0F14] px-2.5 py-1.5 font-mono text-xs text-[#EEF2F6] tabular-nums focus:border-[#38BDF8] focus:outline-none"
                        />
                      </td>
                      <td className="px-5 py-2 text-right">
                        <button
                          type="button"
                          onClick={() => removeAbBridge(entry.id)}
                          aria-label={`Remove mode ${entry.name}`}
                          className="rounded border border-[#222B38] bg-[#0B0F14] p-1.5 text-[#94A3B8] hover:border-[#EF4444] hover:text-[#EF4444] cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      </form>
    </div>
  );
}
