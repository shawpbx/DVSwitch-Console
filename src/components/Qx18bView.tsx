import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Cpu,
  Download,
  FileCode2,
  Mic,
  Play,
  RefreshCw,
  Save,
  Square,
  Usb,
  Volume2,
} from 'lucide-react';
import type {
  AllStarConfig,
  BridgeConfig,
  DeployConfigResult,
  Qx18bConfig,
  Qx18bDevicesResponse,
  Qx18bPttMode,
  ServiceUnit,
  StationIdentity,
} from '../types/dvswitch';
import { authFetch } from '../lib/auth';
import {
  generateQx18bPyUcIni,
  generateQx18bPythonScript,
  generateQx18bSystemdUnit,
  getAllStarNodes,
  getBridgeInstanceSlug,
} from '../lib/generators';

interface Qx18bViewProps {
  station: StationIdentity;
  allstar: AllStarConfig;
  bridges: BridgeConfig[];
  qx18b: Qx18bConfig;
  services: ServiceUnit[];
  isLiveHost: boolean;
  onSave: (next: Qx18bConfig) => Promise<void>;
  onDeploy: () => Promise<DeployConfigResult | null>;
  onServiceAction: (unit: string, action: 'start' | 'stop' | 'restart') => Promise<void>;
}

const PTT_MODE_OPTIONS: { value: Qx18bPttMode; label: string; hint: string }[] = [
  {
    value: 'hid-evdev',
    label: 'USB HID PTT (Linux evdev)',
    hint: 'Recommended for QX-18B / C-Media USB speaker-mic PTT button via /dev/input/by-id/*-event-*',
  },
  {
    value: 'hidraw',
    label: 'USB HID Raw (/dev/hidraw*)',
    hint: 'Direct HID report polling for speaker-mics exposing raw HID PTT bit',
  },
  {
    value: 'cm108-gpio',
    label: 'CM108 / CM119 GPIO PTT',
    hint: 'Reads GPIO/HID button state on C-Media CM108/CM119 USB audio controllers',
  },
  {
    value: 'vox',
    label: 'VOX (Voice Operated)',
    hint: 'Hands-free RMS audio threshold keying when hardware PTT button is not mapped',
  },
];

const KEYCODE_PRESETS = ['KEY_F1', 'KEY_VOLUMEUP', 'KEY_VOLUMEDOWN', 'KEY_MUTE', 'KEY_SPACE', 'BTN_TRIGGER', 'KEY_F12'];

export const Qx18bView: React.FC<Qx18bViewProps> = ({
  station,
  allstar,
  bridges,
  qx18b,
  services,
  isLiveHost,
  onSave,
  onDeploy,
  onServiceAction,
}) => {
  const [form, setForm] = useState<Qx18bConfig>(qx18b);
  const [saving, setSaving] = useState(false);
  const [deploying, setDeploying] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [devices, setDevices] = useState<Qx18bDevicesResponse | null>(null);
  const [previewTab, setPreviewTab] = useState<'pyUC.ini' | 'qx18b_usrp.py' | 'qx18b-usrp.service'>('pyUC.ini');
  const [deployBanner, setDeployBanner] = useState<string | null>(null);

  React.useEffect(() => {
    setForm(qx18b);
  }, [qx18b]);

  const qxService = services.find((s) => s.unit === 'qx18b-usrp.service');
  const aslUsrpNodes = useMemo(
    () => getAllStarNodes(allstar).filter((n) => n.rxChannel === 'usrp'),
    [allstar]
  );

  const previewText = useMemo(() => {
    if (previewTab === 'pyUC.ini') return generateQx18bPyUcIni(station, form);
    if (previewTab === 'qx18b_usrp.py') return generateQx18bPythonScript(station, form);
    return generateQx18bSystemdUnit();
  }, [previewTab, station, form]);

  const handleScanDevices = async () => {
    setScanning(true);
    try {
      const res = await authFetch('/api/qx18b/devices');
      const data = (await res.json()) as Qx18bDevicesResponse;
      setDevices(data);
      // Auto-select likely QX-18B USB devices if user still has default values
      const likelyIn = data.audioInputs.find((d) => d.isLikelyQx18b);
      const likelyOut = data.audioOutputs.find((d) => d.isLikelyQx18b);
      const likelyHid = data.inputDevices.find((d) => d.isLikelyQx18b);
      if (likelyIn || likelyOut || likelyHid) {
        setForm((prev) => ({
          ...prev,
          alsaInputDevice:
            prev.alsaInputDevice === 'default' && likelyIn ? likelyIn.alsaId : prev.alsaInputDevice,
          alsaOutputDevice:
            prev.alsaOutputDevice === 'default' && likelyOut ? likelyOut.alsaId : prev.alsaOutputDevice,
          hidDevicePath: !prev.hidDevicePath && likelyHid ? likelyHid.path : prev.hidDevicePath,
        }));
      }
    } finally {
      setScanning(false);
    }
  };

  const applyAslNodePreset = (nodeNumber: string) => {
    const node = aslUsrpNodes.find((n) => n.nodeNumber === nodeNumber);
    if (!node) return;
    // Crossed USRP ports: QX18b TX -> ASL Node RX; QX18b RX <- ASL Node TX
    setForm((prev) => ({
      ...prev,
      targetType: 'asl-usrp',
      targetNodeNumber: node.nodeNumber,
      usrpHost: '127.0.0.1',
      usrpTxPort: node.usrpRxPort ?? prev.usrpTxPort,
      usrpRxPort: node.usrpTxPort ?? prev.usrpRxPort,
    }));
  };

  const applyBridgePreset = (bridgeId: string) => {
    const bridge = bridges.find((b) => b.id === bridgeId);
    if (!bridge) return;
    // Crossed USRP ports with Analog_Bridge
    setForm((prev) => ({
      ...prev,
      targetType: 'analog-bridge',
      targetBridgeId: bridge.id,
      targetNodeNumber: bridge.aslNodeNumber || prev.targetNodeNumber,
      usrpHost: '127.0.0.1',
      usrpTxPort: bridge.usrpRxPort,
      usrpRxPort: bridge.usrpTxPort,
    }));
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      await onSave(form);
    } finally {
      setSaving(false);
    }
  };

  const handleSaveAndDeploy = async () => {
    setDeploying(true);
    setDeployBanner(null);
    try {
      await onSave(form);
      const res = await onDeploy();
      if (res) {
        setDeployBanner(
          res.warnings.length > 0
            ? `Deployed ${res.writtenFiles.length} file(s) to ${res.targetDir} with ${res.warnings.length} warning(s): ${res.warnings[0]}`
            : `Deployed ${res.writtenFiles.length} file(s) to ${res.targetDir}${res.restartedServices.length > 0 ? ` and restarted ${res.restartedServices.join(', ')}` : ''}.`
        );
      }
    } finally {
      setDeploying(false);
    }
  };

  const handleDownload = (filename: string, content: string) => {
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-5">
      {/* Header Card */}
      <div className="bg-[#11161D] border border-[#222B38] rounded-xl p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex items-center gap-2.5">
              <Mic className="w-5 h-5 text-[#38BDF8]" />
              <h2 className="text-base font-semibold text-[#E6EDF3]">
                QX18b (Python USRP Client)
              </h2>
            </div>
            <p className="text-xs text-[#8B98A5] mt-1 max-w-2xl">
              Configure a QX-18B USB handheld speaker-microphone (USB audio + USB HID PTT) to operate directly against a local AllStarLink 3{' '}
              <code className="font-mono text-[#E6EDF3]">chan_usrp</code> node or DVSwitch{' '}
              <code className="font-mono text-[#E6EDF3]">Analog_Bridge</code> via Python USRP (<code className="font-mono text-[#E6EDF3]">qx18b_usrp.py</code> &amp; <code className="font-mono text-[#E6EDF3]">pyUC.ini</code>).
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void handleScanDevices()}
              disabled={scanning}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#1A222D] hover:bg-[#222B38] border border-[#2D3848] text-xs font-medium text-[#E6EDF3] disabled:opacity-50"
            >
              <Usb className={`w-3.5 h-3.5 text-[#38BDF8] ${scanning ? 'animate-pulse' : ''}`} />
              {scanning ? 'Scanning USB…' : 'Scan USB Devices'}
            </button>
            <button
              type="button"
              onClick={() => void handleSave()}
              disabled={saving || deploying}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#1A222D] hover:bg-[#222B38] border border-[#2D3848] text-xs font-medium text-[#E6EDF3] disabled:opacity-50"
            >
              <Save className="w-3.5 h-3.5" />
              {saving ? 'Saving…' : 'Save'}
            </button>
            <button
              type="button"
              onClick={() => void handleSaveAndDeploy()}
              disabled={saving || deploying}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#38BDF8] hover:bg-[#0EA5E9] text-xs font-semibold text-[#0B0F14] disabled:opacity-50"
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              {deploying ? 'Deploying…' : 'Save & Deploy Service'}
            </button>
          </div>
        </div>

        {/* Enable / Boot / Service Control Strip */}
        <div className="mt-4 pt-4 border-t border-[#222B38] flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-4">
            <label className="inline-flex items-center gap-2 text-xs text-[#E6EDF3] cursor-pointer">
              <input
                type="checkbox"
                checked={form.enabled}
                onChange={(e) => setForm({ ...form, enabled: e.target.checked })}
                className="accent-[#38BDF8]"
              />
              Enable QX18b Python USRP Client
            </label>
            <label className="inline-flex items-center gap-2 text-xs text-[#E6EDF3] cursor-pointer">
              <input
                type="checkbox"
                checked={form.enableAtBoot}
                onChange={(e) => setForm({ ...form, enableAtBoot: e.target.checked })}
                className="accent-[#38BDF8]"
              />
              Start <code className="font-mono text-[#38BDF8]">qx18b-usrp.service</code> on boot
            </label>
          </div>

          <div className="flex items-center gap-2">
            <span className="text-xs font-mono text-[#8B98A5]">
              Service:{' '}
              <span
                className={
                  qxService?.status === 'running'
                    ? 'text-[#22C55E] font-semibold'
                    : 'text-[#8B98A5]'
                }
              >
                {qxService?.status ?? 'stopped'}
              </span>
            </span>
            <button
              type="button"
              onClick={() => void onServiceAction('qx18b-usrp.service', 'start')}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[#1A222D] hover:bg-[#222B38] border border-[#2D3848] text-[11px] text-[#E6EDF3]"
            >
              <Play className="w-3 h-3 text-[#22C55E]" />
              Start
            </button>
            <button
              type="button"
              onClick={() => void onServiceAction('qx18b-usrp.service', 'restart')}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[#1A222D] hover:bg-[#222B38] border border-[#2D3848] text-[11px] text-[#E6EDF3]"
            >
              <RefreshCw className="w-3 h-3 text-[#38BDF8]" />
              Restart
            </button>
            <button
              type="button"
              onClick={() => void onServiceAction('qx18b-usrp.service', 'stop')}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[#1A222D] hover:bg-[#2A1519] border border-[#2D3848] text-[11px] text-[#FCA5A5]"
            >
              <Square className="w-3 h-3" />
              Stop
            </button>
          </div>
        </div>

        {deployBanner && (
          <div className="mt-3 text-xs text-[#22C55E] bg-[#10261A] border border-[#1E4D33] rounded-lg px-3 py-2">
            {deployBanner}
          </div>
        )}
        {devices && (
          <div className="mt-3 text-xs text-[#8B98A5] bg-[#0B0F14] border border-[#222B38] rounded-lg px-3 py-2">
            {devices.message}
          </div>
        )}
      </div>

      {/* Main 2-Column Configuration Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* USRP Network Target */}
        <div className="bg-[#11161D] border border-[#222B38] rounded-xl p-5 space-y-4">
          <div className="flex items-center gap-2 border-b border-[#222B38] pb-3">
            <Cpu className="w-4 h-4 text-[#38BDF8]" />
            <h3 className="text-sm font-semibold text-[#E6EDF3]">USRP Target &amp; Identity</h3>
          </div>

          {/* Quick Presets */}
          {(aslUsrpNodes.length > 0 || bridges.length > 0) && (
            <div className="space-y-2 bg-[#0B0F14] border border-[#1E2631] rounded-lg p-3">
              <div className="text-[11px] text-[#8B98A5] font-medium">
                Auto-fill crossed USRP ports from local endpoint:
              </div>
              <div className="flex flex-wrap gap-1.5">
                {aslUsrpNodes.map((n) => (
                  <button
                    key={n.id}
                    type="button"
                    onClick={() => applyAslNodePreset(n.nodeNumber)}
                    className="px-2 py-1 rounded bg-[#1A222D] hover:bg-[#222B38] border border-[#2D3848] text-[11px] font-mono text-[#E6EDF3]"
                  >
                    ASL {n.nodeNumber} (TX {n.usrpRxPort}/RX {n.usrpTxPort})
                  </button>
                ))}
                {bridges.map((b) => (
                  <button
                    key={b.id}
                    type="button"
                    onClick={() => applyBridgePreset(b.id)}
                    className="px-2 py-1 rounded bg-[#1A222D] hover:bg-[#222B38] border border-[#2D3848] text-[11px] font-mono text-[#38BDF8]"
                  >
                    AB-{getBridgeInstanceSlug(b)} (TX {b.usrpRxPort}/RX {b.usrpTxPort})
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] text-[#8B98A5] mb-1">
                Callsign Override (optional)
              </label>
              <input
                type="text"
                value={form.callsign}
                onChange={(e) => setForm({ ...form, callsign: e.target.value.toUpperCase() })}
                placeholder={station.callsign || 'N0CALL'}
                className="w-full px-3 py-2 rounded-lg bg-[#0B0F14] border border-[#222B38] text-xs font-mono text-[#E6EDF3] placeholder:text-[#64748B] focus:outline-none focus:border-[#38BDF8]"
              />
            </div>
            <div>
              <label className="block text-[11px] text-[#8B98A5] mb-1">
                DMR ID Override (optional)
              </label>
              <input
                type="text"
                value={form.dmrId}
                onChange={(e) =>
                  setForm({ ...form, dmrId: e.target.value.replace(/\D/g, '').slice(0, 9) })
                }
                placeholder={station.dmrId || '3100000'}
                className="w-full px-3 py-2 rounded-lg bg-[#0B0F14] border border-[#222B38] text-xs font-mono text-[#E6EDF3] placeholder:text-[#64748B] focus:outline-none focus:border-[#38BDF8]"
              />
            </div>
            <div>
              <label className="block text-[11px] text-[#8B98A5] mb-1">USRP Host IP</label>
              <input
                type="text"
                value={form.usrpHost}
                onChange={(e) => setForm({ ...form, usrpHost: e.target.value })}
                className="w-full px-3 py-2 rounded-lg bg-[#0B0F14] border border-[#222B38] text-xs font-mono text-[#E6EDF3] focus:outline-none focus:border-[#38BDF8]"
              />
            </div>
            <div>
              <label className="block text-[11px] text-[#8B98A5] mb-1">Target ASL Node</label>
              <input
                type="text"
                value={form.targetNodeNumber}
                onChange={(e) =>
                  setForm({ ...form, targetNodeNumber: e.target.value.replace(/\D/g, '').slice(0, 7) })
                }
                placeholder="e.g. 1001"
                className="w-full px-3 py-2 rounded-lg bg-[#0B0F14] border border-[#222B38] text-xs font-mono text-[#E6EDF3] focus:outline-none focus:border-[#38BDF8]"
              />
            </div>
            <div>
              <label className="block text-[11px] text-[#8B98A5] mb-1">
                USRP TX Port (QX18b → Host)
              </label>
              <input
                type="number"
                value={form.usrpTxPort}
                onChange={(e) => setForm({ ...form, usrpTxPort: Number(e.target.value) || 32001 })}
                className="w-full px-3 py-2 rounded-lg bg-[#0B0F14] border border-[#222B38] text-xs font-mono text-[#E6EDF3] tabular-nums focus:outline-none focus:border-[#38BDF8]"
              />
            </div>
            <div>
              <label className="block text-[11px] text-[#8B98A5] mb-1">
                USRP RX Port (Host → QX18b)
              </label>
              <input
                type="number"
                value={form.usrpRxPort}
                onChange={(e) => setForm({ ...form, usrpRxPort: Number(e.target.value) || 34001 })}
                className="w-full px-3 py-2 rounded-lg bg-[#0B0F14] border border-[#222B38] text-xs font-mono text-[#E6EDF3] tabular-nums focus:outline-none focus:border-[#38BDF8]"
              />
            </div>
          </div>
        </div>

        {/* USB Audio & Hardware PTT */}
        <div className="bg-[#11161D] border border-[#222B38] rounded-xl p-5 space-y-4">
          <div className="flex items-center gap-2 border-b border-[#222B38] pb-3">
            <Volume2 className="w-4 h-4 text-[#38BDF8]" />
            <h3 className="text-sm font-semibold text-[#E6EDF3]">USB Audio &amp; QX-18B PTT</h3>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] text-[#8B98A5] mb-1">
                ALSA Mic Input Device
              </label>
              {devices && devices.audioInputs.length > 0 ? (
                <select
                  value={form.alsaInputDevice}
                  onChange={(e) => setForm({ ...form, alsaInputDevice: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg bg-[#0B0F14] border border-[#222B38] text-xs font-mono text-[#E6EDF3] focus:outline-none focus:border-[#38BDF8]"
                >
                  <option value="default">default</option>
                  {devices.audioInputs.map((d) => (
                    <option key={d.alsaId} value={d.alsaId}>
                      {d.alsaId} — {d.name}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  type="text"
                  value={form.alsaInputDevice}
                  onChange={(e) => setForm({ ...form, alsaInputDevice: e.target.value })}
                  placeholder="plughw:1,0 or default"
                  className="w-full px-3 py-2 rounded-lg bg-[#0B0F14] border border-[#222B38] text-xs font-mono text-[#E6EDF3] focus:outline-none focus:border-[#38BDF8]"
                />
              )}
            </div>
            <div>
              <label className="block text-[11px] text-[#8B98A5] mb-1">
                ALSA Speaker Output Device
              </label>
              {devices && devices.audioOutputs.length > 0 ? (
                <select
                  value={form.alsaOutputDevice}
                  onChange={(e) => setForm({ ...form, alsaOutputDevice: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg bg-[#0B0F14] border border-[#222B38] text-xs font-mono text-[#E6EDF3] focus:outline-none focus:border-[#38BDF8]"
                >
                  <option value="default">default</option>
                  {devices.audioOutputs.map((d) => (
                    <option key={d.alsaId} value={d.alsaId}>
                      {d.alsaId} — {d.name}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  type="text"
                  value={form.alsaOutputDevice}
                  onChange={(e) => setForm({ ...form, alsaOutputDevice: e.target.value })}
                  placeholder="plughw:1,0 or default"
                  className="w-full px-3 py-2 rounded-lg bg-[#0B0F14] border border-[#222B38] text-xs font-mono text-[#E6EDF3] focus:outline-none focus:border-[#38BDF8]"
                />
              )}
            </div>

            <div>
              <label className="block text-[11px] text-[#8B98A5] mb-1">PTT Trigger Mode</label>
              <select
                value={form.pttMode}
                onChange={(e) => setForm({ ...form, pttMode: e.target.value as Qx18bPttMode })}
                className="w-full px-3 py-2 rounded-lg bg-[#0B0F14] border border-[#222B38] text-xs text-[#E6EDF3] focus:outline-none focus:border-[#38BDF8]"
              >
                {PTT_MODE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] text-[#8B98A5] mb-1">Sample Rate (Hz)</label>
              <select
                value={form.sampleRate}
                onChange={(e) => setForm({ ...form, sampleRate: Number(e.target.value) as 8000 | 16000 | 48000 })}
                className="w-full px-3 py-2 rounded-lg bg-[#0B0F14] border border-[#222B38] text-xs font-mono text-[#E6EDF3] focus:outline-none focus:border-[#38BDF8]"
              >
                <option value={48000}>48000 Hz (Native USB Audio)</option>
                <option value={16000}>16000 Hz</option>
                <option value={8000}>8000 Hz (Direct USRP)</option>
              </select>
            </div>

            {form.pttMode !== 'vox' ? (
              <>
                <div>
                  <label className="block text-[11px] text-[#8B98A5] mb-1">
                    USB HID Input Device Path
                  </label>
                  {devices && devices.inputDevices.length > 0 ? (
                    <select
                      value={form.hidDevicePath}
                      onChange={(e) => setForm({ ...form, hidDevicePath: e.target.value })}
                      className="w-full px-3 py-2 rounded-lg bg-[#0B0F14] border border-[#222B38] text-xs font-mono text-[#E6EDF3] focus:outline-none focus:border-[#38BDF8]"
                    >
                      <option value="">Auto-detect QX-18B / USB Audio HID</option>
                      {devices.inputDevices.map((d) => (
                        <option key={d.path} value={d.path}>
                          {d.path} ({d.type})
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input
                      type="text"
                      value={form.hidDevicePath}
                      onChange={(e) => setForm({ ...form, hidDevicePath: e.target.value })}
                      placeholder="/dev/input/by-id/...-event-if03 (blank = auto)"
                      className="w-full px-3 py-2 rounded-lg bg-[#0B0F14] border border-[#222B38] text-xs font-mono text-[#E6EDF3] placeholder:text-[#64748B] focus:outline-none focus:border-[#38BDF8]"
                    />
                  )}
                </div>
                <div>
                  <label className="block text-[11px] text-[#8B98A5] mb-1">HID PTT Keycode</label>
                  <select
                    value={form.pttKeyCode}
                    onChange={(e) => setForm({ ...form, pttKeyCode: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg bg-[#0B0F14] border border-[#222B38] text-xs font-mono text-[#E6EDF3] focus:outline-none focus:border-[#38BDF8]"
                  >
                    {KEYCODE_PRESETS.map((k) => (
                      <option key={k} value={k}>
                        {k}
                      </option>
                    ))}
                  </select>
                </div>
              </>
            ) : (
              <div>
                <label className="block text-[11px] text-[#8B98A5] mb-1">
                  VOX Threshold ({form.voxThreshold})
                </label>
                <input
                  type="range"
                  min={100}
                  max={8000}
                  step={50}
                  value={form.voxThreshold}
                  onChange={(e) => setForm({ ...form, voxThreshold: Number(e.target.value) })}
                  className="w-full accent-[#38BDF8] mt-1.5"
                />
              </div>
            )}

            <div>
              <label className="block text-[11px] text-[#8B98A5] mb-1">
                TX Mic Gain ({form.txGain.toFixed(2)}×)
              </label>
              <input
                type="range"
                min={0.1}
                max={3.0}
                step={0.05}
                value={form.txGain}
                onChange={(e) => setForm({ ...form, txGain: Number(e.target.value) })}
                className="w-full accent-[#38BDF8]"
              />
            </div>
            <div>
              <label className="block text-[11px] text-[#8B98A5] mb-1">
                RX Speaker Gain ({form.rxGain.toFixed(2)}×)
              </label>
              <input
                type="range"
                min={0.1}
                max={3.0}
                step={0.05}
                value={form.rxGain}
                onChange={(e) => setForm({ ...form, rxGain: Number(e.target.value) })}
                className="w-full accent-[#38BDF8]"
              />
            </div>

            <div>
              <label className="block text-[11px] text-[#8B98A5] mb-1">TX Timeout (sec)</label>
              <input
                type="number"
                min={15}
                max={600}
                value={form.txTimeoutSec}
                onChange={(e) => setForm({ ...form, txTimeoutSec: Number(e.target.value) || 180 })}
                className="w-full px-3 py-2 rounded-lg bg-[#0B0F14] border border-[#222B38] text-xs font-mono text-[#E6EDF3] tabular-nums focus:outline-none focus:border-[#38BDF8]"
              />
            </div>
            <div>
              <label className="block text-[11px] text-[#8B98A5] mb-1">PTT Hang Time (ms)</label>
              <input
                type="number"
                min={0}
                max={3000}
                step={50}
                value={form.hangTimeMs}
                onChange={(e) => setForm({ ...form, hangTimeMs: Number(e.target.value) || 0 })}
                className="w-full px-3 py-2 rounded-lg bg-[#0B0F14] border border-[#222B38] text-xs font-mono text-[#E6EDF3] tabular-nums focus:outline-none focus:border-[#38BDF8]"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#1E2631]">
            <label className="inline-flex items-center gap-2 text-xs text-[#E6EDF3] cursor-pointer">
              <input
                type="checkbox"
                checked={form.invertPtt}
                onChange={(e) => setForm({ ...form, invertPtt: e.target.checked })}
                className="accent-[#38BDF8]"
              />
              Invert PTT Polarity
            </label>
            <span className="text-[11px] text-[#8B98A5]">
              {isLiveHost
                ? 'Requires: python3-pyaudio python3-evdev (Debian 13)'
                : 'Deploys to /opt/qx18b-usrp/ on Debian 13'}
            </span>
          </div>
        </div>
      </div>

      {/* Generated Files Preview */}
      <div className="bg-[#11161D] border border-[#222B38] rounded-xl overflow-hidden">
        <div className="px-5 py-3 border-b border-[#222B38] flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <FileCode2 className="w-4 h-4 text-[#38BDF8]" />
            <div className="flex items-center gap-1">
              {(['pyUC.ini', 'qx18b_usrp.py', 'qx18b-usrp.service'] as const).map((tab) => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setPreviewTab(tab)}
                  className={`px-2.5 py-1 rounded-md text-xs font-mono transition-colors ${
                    previewTab === tab
                      ? 'bg-[#1D2838] text-[#38BDF8] border border-[#38BDF8]/40'
                      : 'text-[#8B98A5] hover:text-[#E6EDF3]'
                  }`}
                >
                  {tab}
                </button>
              ))}
            </div>
          </div>
          <button
            type="button"
            onClick={() => handleDownload(previewTab, previewText)}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[#1A222D] hover:bg-[#222B38] border border-[#2D3848] text-xs text-[#E6EDF3]"
          >
            <Download className="w-3.5 h-3.5" />
            Download {previewTab}
          </button>
        </div>
        <pre className="p-4 text-[11px] leading-relaxed font-mono text-[#CBD5E1] bg-[#0B0F14] overflow-x-auto max-h-96">
          {previewText}
        </pre>
      </div>
    </div>
  );
};
