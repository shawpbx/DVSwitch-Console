import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  Download,
  Plus,
  Save,
  Trash2,
} from 'lucide-react';
import type {
  BridgeConfig,
  DigitalMode,
  StationIdentity,
  VocoderEngine,
} from '../types/dvswitch';
import {
  detectPortConflicts,
  generateAnalogBridgeIni,
  generateDvswitchIni,
  generateMmdvmBridgeIni,
} from '../lib/generators';

interface BridgeConfigViewProps {
  station: StationIdentity;
  bridges: BridgeConfig[];
  onSaveStation: (station: StationIdentity) => Promise<void>;
  onAddBridge: (bridge: Partial<BridgeConfig>) => Promise<void>;
  onUpdateBridge: (id: string, patch: Partial<BridgeConfig>) => Promise<void>;
  onDeleteBridge: (id: string) => Promise<void>;
}

type IniTab = 'Analog_Bridge.ini' | 'MMDVM_Bridge.ini' | 'DVSwitch.ini';

export function BridgeConfigView({
  station,
  bridges,
  onSaveStation,
  onAddBridge,
  onUpdateBridge,
  onDeleteBridge,
}: BridgeConfigViewProps) {
  const [stationDraft, setStationDraft] = useState<StationIdentity>(station);
  const [selectedId, setSelectedId] = useState<string>(bridges[0]?.id ?? '');
  const [activeIniTab, setActiveIniTab] = useState<IniTab>('Analog_Bridge.ini');
  const [copiedFile, setCopiedFile] = useState<string | null>(null);
  const [savingStation, setSavingStation] = useState(false);

  const selectedBridge = bridges.find((b) => b.id === selectedId) ?? bridges[0];
  const [bridgeDraft, setBridgeDraft] = useState<BridgeConfig | null>(selectedBridge ?? null);

  const handleSelectBridge = (bridge: BridgeConfig) => {
    setSelectedId(bridge.id);
    setBridgeDraft(bridge);
  };

  // Keep draft synced when a new bridge is added or deleted
  const effectiveDraft =
    bridgeDraft && bridgeDraft.id === selectedBridge?.id ? bridgeDraft : selectedBridge ?? null;

  const conflicts = useMemo(() => {
    const simulatedList = effectiveDraft
      ? bridges.map((b) => (b.id === effectiveDraft.id ? effectiveDraft : b))
      : bridges;
    return detectPortConflicts(simulatedList);
  }, [bridges, effectiveDraft]);

  const previewIniContent = useMemo(() => {
    const activeBridges = effectiveDraft
      ? bridges.map((b) => (b.id === effectiveDraft.id ? effectiveDraft : b))
      : bridges;
    const primary = effectiveDraft ?? activeBridges[0];
    if (activeIniTab === 'Analog_Bridge.ini') {
      return primary ? generateAnalogBridgeIni(stationDraft, primary) : '; No bridge selected';
    }
    if (activeIniTab === 'MMDVM_Bridge.ini') {
      return generateMmdvmBridgeIni(stationDraft, activeBridges);
    }
    return generateDvswitchIni(activeBridges);
  }, [activeIniTab, bridges, effectiveDraft, stationDraft]);

  const handleStationSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingStation(true);
    try {
      await onSaveStation(stationDraft);
    } finally {
      setSavingStation(false);
    }
  };

  const handleBridgeSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!effectiveDraft) return;
    await onUpdateBridge(effectiveDraft.id, effectiveDraft);
  };

  const handleCreateBridge = async () => {
    const nextPortOffset = bridges.length * 10;
    await onAddBridge({
      name: `Bridge ${bridges.length + 1} (DMR)`,
      mode: 'DMR',
      endpointType: 'AllStar USRP',
      masterAddress: '3102.master.brandmeister.network',
      masterPort: 62031,
      talkgroup: '3100',
      talkgroupLabel: 'USA Nationwide',
      tlvRxPort: 31100 + nextPortOffset * 100,
      tlvTxPort: 31103 + nextPortOffset * 100,
      usrpRxPort: 34001 + nextPortOffset,
      usrpTxPort: 32001 + nextPortOffset,
      vocoderEngine: 'md380-emu',
      vocoderPort: 2470,
    });
  };

  const handleCopyIni = async () => {
    await navigator.clipboard.writeText(previewIniContent);
    setCopiedFile(activeIniTab);
    setTimeout(() => setCopiedFile(null), 1800);
  };

  return (
    <div className="space-y-6">
      {/* Station Identity Strip */}
      <form
        onSubmit={handleStationSubmit}
        className="rounded-md border border-[#222B38] bg-[#11161D] p-5"
      >
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-[#EEF2F6]">Station Identity</h2>
            <p className="text-xs text-[#94A3B8]">
              Shared callsign, CCS7 DMR ID, and RF metadata written into MMDVM_Bridge.ini and Analog_Bridge.ini
            </p>
          </div>
          <button
            type="submit"
            disabled={savingStation}
            className="inline-flex items-center gap-2 rounded-md bg-[#0284C7] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#0369A1] disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Save className="h-3.5 w-3.5" />
            <span>{savingStation ? 'Saving...' : 'Save Station'}</span>
          </button>
        </div>

        <div className="grid grid-cols-2 gap-4 md:grid-cols-6">
          <div>
            <label className="block text-xs text-[#94A3B8]">Callsign</label>
            <input
              type="text"
              value={stationDraft.callsign}
              onChange={(e) => setStationDraft({ ...stationDraft, callsign: e.target.value.toUpperCase() })}
              className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-xs text-[#94A3B8]">DMR / CCS7 ID</label>
            <input
              type="text"
              value={stationDraft.dmrId}
              onChange={(e) => setStationDraft({ ...stationDraft, dmrId: e.target.value.replace(/\D/g, '') })}
              className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] tabular-nums focus:border-[#38BDF8] focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-xs text-[#94A3B8]">Node Suffix</label>
            <input
              type="text"
              maxLength={2}
              value={stationDraft.repeaterSuffix}
              onChange={(e) => setStationDraft({ ...stationDraft, repeaterSuffix: e.target.value.replace(/\D/g, '') })}
              className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] tabular-nums focus:border-[#38BDF8] focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-xs text-[#94A3B8]">Grid Square</label>
            <input
              type="text"
              value={stationDraft.gridSquare}
              onChange={(e) => setStationDraft({ ...stationDraft, gridSquare: e.target.value })}
              className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
            />
          </div>
          <div className="col-span-2">
            <label className="block text-xs text-[#94A3B8]">Location</label>
            <input
              type="text"
              value={stationDraft.location}
              onChange={(e) => setStationDraft({ ...stationDraft, location: e.target.value })}
              className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
            />
          </div>
        </div>
      </form>

      {/* Port Conflict Alert (only when real UDP port collision exists) */}
      {conflicts.length > 0 && (
        <div
          role="alert"
          className="flex items-start gap-3 rounded-md border border-[#DC2626]/50 bg-[#261114] px-4 py-3 text-xs text-[#FCA5A5]"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#EF4444]" />
          <div>
            <div className="font-semibold text-[#FEE2E2]">UDP Port Conflict Detected</div>
            <ul className="mt-1 space-y-0.5 font-mono">
              {conflicts.map((conflict) => (
                <li key={conflict.port}>
                  Port {conflict.port}:{' '}
                  {conflict.usages.map((u) => `${u.bridgeName} (${u.role})`).join(' collides with ')}
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}

      {/* Main Split: Bridge List & Editor + Live INI Preview */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-start">
        {/* Left: Bridge Profiles & Form */}
        <div className="lg:col-span-7 space-y-5">
          {/* Profile Selector List */}
          <div className="rounded-md border border-[#222B38] bg-[#11161D]">
            <div className="flex items-center justify-between border-b border-[#222B38] px-5 py-3.5">
              <h3 className="text-sm font-semibold text-[#EEF2F6]">Configured Bridges</h3>
              <button
                type="button"
                onClick={handleCreateBridge}
                className="inline-flex items-center gap-1.5 rounded-md border border-[#222B38] bg-[#181F29] px-3 py-1.5 text-xs font-medium text-[#EEF2F6] hover:border-[#38BDF8] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Add Bridge</span>
              </button>
            </div>
            <div className="divide-y divide-[#1A222E]">
              {bridges.map((bridge) => {
                const isSelected = bridge.id === effectiveDraft?.id;
                return (
                  <div
                    key={bridge.id}
                    className={`flex items-center justify-between gap-4 px-5 py-3 transition-colors ${
                      isSelected ? 'bg-[#17202D]' : 'hover:bg-[#141B25]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => handleSelectBridge(bridge)}
                      className="min-w-0 flex-1 text-left cursor-pointer"
                    >
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-xs font-semibold text-[#38BDF8]">
                          {bridge.mode}
                        </span>
                        <span className="truncate text-sm font-medium text-[#EEF2F6]">
                          {bridge.name}
                        </span>
                      </div>
                      <div className="mt-0.5 font-mono text-[11px] text-[#94A3B8] tabular-nums">
                        {bridge.endpointType} · TLV {bridge.tlvRxPort}/{bridge.tlvTxPort} · USRP {bridge.usrpRxPort}/{bridge.usrpTxPort} ·{' '}
                        <span className={bridge.enabled ? 'text-[#22C55E]' : 'text-[#64748B]'}>
                          {bridge.enabled ? 'Enabled' : 'Disabled'}
                        </span>
                      </div>
                    </button>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => onUpdateBridge(bridge.id, { enabled: !bridge.enabled })}
                        className="rounded border border-[#222B38] bg-[#0B0F14] px-2.5 py-1 text-[11px] font-medium text-[#CBD5E1] hover:border-[#38BDF8] cursor-pointer"
                      >
                        {bridge.enabled ? 'Disable' : 'Enable'}
                      </button>
                      {bridges.length > 1 && (
                        <button
                          type="button"
                          onClick={() => onDeleteBridge(bridge.id)}
                          aria-label={`Delete ${bridge.name}`}
                          className="rounded border border-[#222B38] bg-[#0B0F14] p-1.5 text-[#94A3B8] hover:border-[#EF4444] hover:text-[#EF4444] cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Selected Bridge Editor */}
          {effectiveDraft && (
            <form
              onSubmit={handleBridgeSave}
              className="rounded-md border border-[#222B38] bg-[#11161D] p-5 space-y-5"
            >
              <div className="flex items-center justify-between border-b border-[#1E2734] pb-3.5">
                <div>
                  <h3 className="text-sm font-semibold text-[#EEF2F6]">Bridge Parameters</h3>
                  <p className="text-xs text-[#94A3B8]">
                    Modify protocol master, UDP port bindings, and vocoder engine
                  </p>
                </div>
                <button
                  type="submit"
                  className="inline-flex items-center gap-1.5 rounded-md bg-[#0284C7] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#0369A1] whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Save className="h-3.5 w-3.5" />
                  <span>Apply Changes</span>
                </button>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <div className="sm:col-span-2">
                  <label className="block text-xs text-[#94A3B8]">Bridge Profile Name</label>
                  <input
                    type="text"
                    value={effectiveDraft.name}
                    onChange={(e) => setBridgeDraft({ ...effectiveDraft, name: e.target.value })}
                    className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[#94A3B8]">Digital Mode</label>
                  <select
                    value={effectiveDraft.mode}
                    onChange={(e) => {
                      const mode = e.target.value as DigitalMode;
                      setBridgeDraft({
                        ...effectiveDraft,
                        mode,
                        ambeMode: mode === 'YSF' ? 'YSFN' : mode,
                      });
                    }}
                    className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                  >
                    <option value="DMR">DMR</option>
                    <option value="YSF">YSF (System Fusion)</option>
                    <option value="P25">P25</option>
                    <option value="DSTAR">D-STAR</option>
                    <option value="NXDN">NXDN</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <div className="sm:col-span-2">
                  <label className="block text-xs text-[#94A3B8]">Master / Gateway Host</label>
                  <input
                    type="text"
                    value={effectiveDraft.masterAddress}
                    onChange={(e) => setBridgeDraft({ ...effectiveDraft, masterAddress: e.target.value })}
                    className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[#94A3B8]">Master UDP Port</label>
                  <input
                    type="number"
                    value={effectiveDraft.masterPort}
                    onChange={(e) => setBridgeDraft({ ...effectiveDraft, masterPort: Number(e.target.value) })}
                    className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] tabular-nums focus:border-[#38BDF8] focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
                <div>
                  <label className="block text-xs text-[#94A3B8]">Default TG / Room</label>
                  <input
                    type="text"
                    value={effectiveDraft.talkgroup}
                    onChange={(e) => setBridgeDraft({ ...effectiveDraft, talkgroup: e.target.value })}
                    className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[#94A3B8]">Label</label>
                  <input
                    type="text"
                    value={effectiveDraft.talkgroupLabel}
                    onChange={(e) => setBridgeDraft({ ...effectiveDraft, talkgroupLabel: e.target.value })}
                    className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[#94A3B8]">Timeslot</label>
                  <select
                    value={effectiveDraft.timeslot}
                    onChange={(e) => setBridgeDraft({ ...effectiveDraft, timeslot: Number(e.target.value) as 1 | 2 })}
                    className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                  >
                    <option value={1}>Slot 1</option>
                    <option value={2}>Slot 2</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs text-[#94A3B8]">Color Code</label>
                  <input
                    type="number"
                    min={0}
                    max={15}
                    value={effectiveDraft.colorCode}
                    onChange={(e) => setBridgeDraft({ ...effectiveDraft, colorCode: Number(e.target.value) })}
                    className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] tabular-nums focus:border-[#38BDF8] focus:outline-none"
                  />
                </div>
              </div>

              {/* UDP Port Matrix */}
              <div className="border-t border-[#1E2734] pt-4">
                <div className="mb-3 text-xs font-medium text-[#CBD5E1]">UDP Port Bindings (TLV ↔ USRP)</div>
                <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
                  <div>
                    <label className="block text-xs text-[#94A3B8]">TLV RX Port</label>
                    <input
                      type="number"
                      value={effectiveDraft.tlvRxPort}
                      onChange={(e) => setBridgeDraft({ ...effectiveDraft, tlvRxPort: Number(e.target.value) })}
                      className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] tabular-nums focus:border-[#38BDF8] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-[#94A3B8]">TLV TX Port</label>
                    <input
                      type="number"
                      value={effectiveDraft.tlvTxPort}
                      onChange={(e) => setBridgeDraft({ ...effectiveDraft, tlvTxPort: Number(e.target.value) })}
                      className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] tabular-nums focus:border-[#38BDF8] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-[#94A3B8]">USRP RX Port</label>
                    <input
                      type="number"
                      value={effectiveDraft.usrpRxPort}
                      onChange={(e) => setBridgeDraft({ ...effectiveDraft, usrpRxPort: Number(e.target.value) })}
                      className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] tabular-nums focus:border-[#38BDF8] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-[#94A3B8]">USRP TX Port</label>
                    <input
                      type="number"
                      value={effectiveDraft.usrpTxPort}
                      onChange={(e) => setBridgeDraft({ ...effectiveDraft, usrpTxPort: Number(e.target.value) })}
                      className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] tabular-nums focus:border-[#38BDF8] focus:outline-none"
                    />
                  </div>
                </div>
              </div>

              {/* Vocoder & Endpoint Configuration */}
              <div className="border-t border-[#1E2734] pt-4">
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                  <div>
                    <label className="block text-xs text-[#94A3B8]">Vocoder Engine</label>
                    <select
                      value={effectiveDraft.vocoderEngine}
                      onChange={(e) =>
                        setBridgeDraft({
                          ...effectiveDraft,
                          vocoderEngine: e.target.value as VocoderEngine,
                        })
                      }
                      className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                    >
                      <option value="md380-emu">md380-emu (Software)</option>
                      <option value="ambe3000-usb">ThumbDV / AMBE3000 USB</option>
                      <option value="ambe3000-server">AMBEserver UDP</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs text-[#94A3B8]">
                      {effectiveDraft.vocoderEngine === 'ambe3000-usb' ? 'Serial Device' : 'Vocoder UDP Port'}
                    </label>
                    {effectiveDraft.vocoderEngine === 'ambe3000-usb' ? (
                      <input
                        type="text"
                        value={effectiveDraft.vocoderDevice}
                        onChange={(e) => setBridgeDraft({ ...effectiveDraft, vocoderDevice: e.target.value })}
                        className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                      />
                    ) : (
                      <input
                        type="number"
                        value={effectiveDraft.vocoderPort}
                        onChange={(e) => setBridgeDraft({ ...effectiveDraft, vocoderPort: Number(e.target.value) })}
                        className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] tabular-nums focus:border-[#38BDF8] focus:outline-none"
                      />
                    )}
                  </div>
                  <div>
                    <label className="block text-xs text-[#94A3B8]">USRP Destination Host</label>
                    <input
                      type="text"
                      value={effectiveDraft.usrpHost}
                      onChange={(e) => setBridgeDraft({ ...effectiveDraft, usrpHost: e.target.value })}
                      className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                    />
                  </div>
                </div>
              </div>
            </form>
          )}
        </div>

        {/* Right: Live Generated INI Preview */}
        <div className="lg:col-span-5 rounded-md border border-[#222B38] bg-[#11161D] flex flex-col">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#222B38] px-4 py-3">
            <div className="flex items-center gap-1 rounded bg-[#0B0F14] p-0.5 border border-[#1E2734]">
              {(['Analog_Bridge.ini', 'MMDVM_Bridge.ini', 'DVSwitch.ini'] as IniTab[]).map((tab) => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setActiveIniTab(tab)}
                  className={`rounded px-2.5 py-1 font-mono text-[11px] transition-colors cursor-pointer ${
                    activeIniTab === tab
                      ? 'bg-[#1D2736] text-[#EEF2F6]'
                      : 'text-[#94A3B8] hover:text-[#EEF2F6]'
                  }`}
                >
                  {tab}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={handleCopyIni}
                className="inline-flex items-center gap-1.5 rounded border border-[#222B38] bg-[#0B0F14] px-2.5 py-1.5 text-[11px] font-medium text-[#CBD5E1] hover:border-[#38BDF8] cursor-pointer"
              >
                {copiedFile === activeIniTab ? (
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
                href={`/api/config/${activeIniTab}${effectiveDraft ? `?bridgeId=${encodeURIComponent(effectiveDraft.id)}` : ''}`}
                download={activeIniTab}
                className="inline-flex items-center gap-1.5 rounded border border-[#222B38] bg-[#0B0F14] px-2.5 py-1.5 text-[11px] font-medium text-[#CBD5E1] hover:border-[#38BDF8]"
              >
                <Download className="h-3 w-3" />
                <span>Download</span>
              </a>
            </div>
          </div>

          <pre className="max-h-[600px] overflow-auto bg-[#0D1219] p-4 font-mono text-[11.5px] leading-relaxed text-[#CBD5E1]">
            <code>{previewIniContent}</code>
          </pre>
        </div>
      </div>
    </div>
  );
}
