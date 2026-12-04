import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Cpu,
  Download,
  FileCode2,
  Keyboard,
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
  DEFAULT_QX18B_ASL_NODE,
  generateQx18bPyUcIni,
  generateQx18bPythonScript,
  generateQx18bSystemdUnit,
  getAllStarNodes,
  getBridgeInstanceSlug,
  isQx18bManagedNode,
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

const KEYCODE_PRESETS = [
  'KEY_F2',
  'KEY_F1',
  'KEY_F3',
  'KEY_F4',
  'KEY_VOLUMEUP',
  'KEY_VOLUMEDOWN',
  'KEY_MUTE',
  'KEY_SPACE',
  'BTN_TRIGGER',
  'KEY_F12',
];

function mapBrowserEventToEvdevKey(code: string, key: string): string | null {
  if (/^F([1-9]|1[0-9]|2[0-4])$/.test(code)) return `KEY_${code}`;
  if (/^Key([A-Z])$/.test(code)) return `KEY_${code.slice(3)}`;
  if (/^Digit([0-9])$/.test(code)) return `KEY_${code.slice(5)}`;
  const explicit: Record<string, string> = {
    Space: 'KEY_SPACE',
    Enter: 'KEY_ENTER',
    NumpadEnter: 'KEY_KPENTER',
    Escape: 'KEY_ESC',
    Tab: 'KEY_TAB',
    Backspace: 'KEY_BACKSPACE',
    ControlLeft: 'KEY_LEFTCTRL',
    ControlRight: 'KEY_RIGHTCTRL',
    ShiftLeft: 'KEY_LEFTSHIFT',
    ShiftRight: 'KEY_RIGHTSHIFT',
    AltLeft: 'KEY_LEFTALT',
    AltRight: 'KEY_RIGHTALT',
    AudioVolumeUp: 'KEY_VOLUMEUP',
    VolumeUp: 'KEY_VOLUMEUP',
    AudioVolumeDown: 'KEY_VOLUMEDOWN',
    VolumeDown: 'KEY_VOLUMEDOWN',
    AudioVolumeMute: 'KEY_MUTE',
    VolumeMute: 'KEY_MUTE',
    MediaPlayPause: 'KEY_PLAYPAUSE',
    Pause: 'KEY_PAUSE',
    ScrollLock: 'KEY_SCROLLLOCK',
    Insert: 'KEY_INSERT',
    Delete: 'KEY_DELETE',
    Home: 'KEY_HOME',
    End: 'KEY_END',
    PageUp: 'KEY_PAGEUP',
    PageDown: 'KEY_PAGEDOWN',
  };
  if (explicit[code]) return explicit[code];
  if (explicit[key]) return explicit[key];
  if (/^F([1-9]|1[0-9]|2[0-4])$/i.test(key)) return `KEY_${key.toUpperCase()}`;
  return null;
}

interface DetectedPttEvent {
  source: 'browser' | 'host-evdev';
  state: 'down' | 'up';
  browserKey?: string;
  browserCode?: string;
  legacyKeyCode?: number;
  evdevKeyCode: string | null;
  numericCode?: number;
  devicePath?: string;
  deviceName?: string;
  timestamp: string;
}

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

  // Live PTT Key Detector state
  const [browserListening, setBrowserListening] = useState(false);
  const [hostListening, setHostListening] = useState(false);
  const [detectedPtt, setDetectedPtt] = useState<DetectedPttEvent | null>(null);
  const [detectorNote, setDetectorNote] = useState<string | null>(null);

  React.useEffect(() => {
    setForm(qx18b);
  }, [qx18b]);

  // Browser-side real-time keydown/keyup PTT detector
  React.useEffect(() => {
    if (!browserListening) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.repeat) return;
      const mapped = mapBrowserEventToEvdevKey(e.code, e.key);
      setDetectedPtt({
        source: 'browser',
        state: 'down',
        browserKey: e.key,
        browserCode: e.code,
        legacyKeyCode: e.keyCode,
        evdevKeyCode: mapped,
        timestamp: new Date().toLocaleTimeString(),
      });
      setDetectorNote(null);
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      const mapped = mapBrowserEventToEvdevKey(e.code, e.key);
      setDetectedPtt({
        source: 'browser',
        state: 'up',
        browserKey: e.key,
        browserCode: e.code,
        legacyKeyCode: e.keyCode,
        evdevKeyCode: mapped,
        timestamp: new Date().toLocaleTimeString(),
      });
    };

    window.addEventListener('keydown', handleKeyDown, true);
    window.addEventListener('keyup', handleKeyUp, true);
    return () => {
      window.removeEventListener('keydown', handleKeyDown, true);
      window.removeEventListener('keyup', handleKeyUp, true);
    };
  }, [browserListening]);

  const handleHostEvdevDetect = async () => {
    setBrowserListening(false);
    setHostListening(true);
    setDetectorNote('Press and release the QX18B PTT button on your Debian/Pi host within 6 seconds...');
    try {
      const res = await authFetch('/api/qx18b/detect-ptt', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ devicePath: form.hidDevicePath || '' }),
      });
      const payload = (await res.json()) as {
        ok?: boolean;
        keyCode?: string;
        numericCode?: number;
        devicePath?: string;
        deviceName?: string;
        error?: string;
      };
      if (payload.ok && payload.keyCode) {
        setDetectedPtt({
          source: 'host-evdev',
          state: 'down',
          evdevKeyCode: payload.keyCode,
          numericCode: payload.numericCode,
          devicePath: payload.devicePath,
          deviceName: payload.deviceName,
          timestamp: new Date().toLocaleTimeString(),
        });
        setDetectorNote(null);
      } else {
        setDetectorNote(payload.error || 'No PTT key event detected on host.');
      }
    } catch (err) {
      setDetectorNote((err as Error).message || 'Host PTT capture request failed.');
    } finally {
      setHostListening(false);
    }
  };

  const keycodeOptions = useMemo(() => {
    const list = [...KEYCODE_PRESETS];
    if (form.pttKeyCode && !list.includes(form.pttKeyCode)) {
      list.unshift(form.pttKeyCode);
    }
    if (detectedPtt?.evdevKeyCode && !list.includes(detectedPtt.evdevKeyCode)) {
      list.unshift(detectedPtt.evdevKeyCode);
    }
    return list;
  }, [form.pttKeyCode, detectedPtt?.evdevKeyCode]);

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
          hidDevicePath:
            (!prev.hidDevicePath || prev.hidDevicePath === '/dev/input/by-id/usb-QX18B-event-kbd') && likelyHid
              ? likelyHid.path
              : prev.hidDevicePath,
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
        {/* Assigned ASL Node & USRP Identity */}
        <div className="bg-[#11161D] border border-[#222B38] rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between gap-2 border-b border-[#222B38] pb-3">
            <div className="flex items-center gap-2">
              <Cpu className="w-4 h-4 text-[#38BDF8]" />
              <h3 className="text-sm font-semibold text-[#E6EDF3]">
                QX-18B ASL Node &amp; Identity
              </h3>
            </div>
            <span className="text-[11px] font-mono text-[#22C55E]">
              Node {form.targetNodeNumber || DEFAULT_QX18B_ASL_NODE}
            </span>
          </div>

          {/* Dedicated QX-18B ASL Node Assignment */}
          <div className="rounded-lg border border-[#222B38] bg-[#0B0F14] p-3.5 space-y-2">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div className="flex-1 min-w-[180px]">
                <label className="block text-[11px] font-medium text-[#E6EDF3] mb-1">
                  Assigned QX-18B Local ASL Node # (default {DEFAULT_QX18B_ASL_NODE})
                </label>
                <input
                  type="text"
                  value={form.targetNodeNumber}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      targetType: 'asl-usrp',
                      usrpHost: '127.0.0.1',
                      targetNodeNumber: e.target.value.replace(/\D/g, '').slice(0, 7),
                    })
                  }
                  placeholder={DEFAULT_QX18B_ASL_NODE}
                  className="w-full px-3 py-2 rounded-lg bg-[#11161D] border border-[#2D3848] text-sm font-mono font-semibold text-[#38BDF8] tabular-nums focus:outline-none focus:border-[#38BDF8]"
                />
              </div>
              {form.targetNodeNumber !== DEFAULT_QX18B_ASL_NODE && (
                <button
                  type="button"
                  onClick={() =>
                    setForm((prev) => ({
                      ...prev,
                      targetType: 'asl-usrp',
                      usrpHost: '127.0.0.1',
                      targetNodeNumber: DEFAULT_QX18B_ASL_NODE,
                      usrpTxPort: 34801,
                      usrpRxPort: 32801,
                    }))
                  }
                  className="px-2.5 py-2 rounded-lg bg-[#1A222D] hover:bg-[#222B38] border border-[#2D3848] text-[11px] font-mono text-[#CBD5E1] cursor-pointer"
                >
                  Reset to {DEFAULT_QX18B_ASL_NODE}
                </button>
              )}
            </div>
            <p className="text-[11px] text-[#8B98A5] leading-relaxed">
              Automatically provisions private local <code className="font-mono text-[#CBD5E1]">chan_usrp</code>{' '}
              node <span className="font-mono text-[#E6EDF3]">{form.targetNodeNumber || DEFAULT_QX18B_ASL_NODE}</span>{' '}
              in Asterisk (<code className="font-mono text-[#CBD5E1]">rpt_{form.targetNodeNumber || DEFAULT_QX18B_ASL_NODE}.conf</code>)
              with crossed USRP ports. Once saved, you can pick{' '}
              <span className="text-[#E6EDF3]">QX-18B USB Speaker-Mic (Node {form.targetNodeNumber || DEFAULT_QX18B_ASL_NODE})</span>{' '}
              when creating Analog_Bridges, configuring Analog_Reflector, or linking nodes in ASL Connections.
            </p>
          </div>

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
              <label className="block text-[11px] text-[#8B98A5] mb-1">
                USRP TX Port (QX-18B → ASL)
              </label>
              <input
                type="number"
                value={form.usrpTxPort}
                onChange={(e) => setForm({ ...form, usrpTxPort: Number(e.target.value) || 34801 })}
                className="w-full px-3 py-2 rounded-lg bg-[#0B0F14] border border-[#222B38] text-xs font-mono text-[#E6EDF3] tabular-nums focus:outline-none focus:border-[#38BDF8]"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-[11px] text-[#8B98A5] mb-1">
                USRP RX Port (ASL → QX-18B)
              </label>
              <input
                type="number"
                value={form.usrpRxPort}
                onChange={(e) => setForm({ ...form, usrpRxPort: Number(e.target.value) || 32801 })}
                className="w-full px-3 py-2 rounded-lg bg-[#0B0F14] border border-[#222B38] text-xs font-mono text-[#E6EDF3] tabular-nums focus:outline-none focus:border-[#38BDF8]"
              />
            </div>
          </div>

          {/* Optional direct USRP override presets */}
          {(aslUsrpNodes.filter((n) => !isQx18bManagedNode(n)).length > 0 || bridges.length > 0) && (
            <div className="space-y-2 bg-[#0B0F14] border border-[#1E2631] rounded-lg p-3">
              <div className="text-[11px] text-[#8B98A5] font-medium">
                Advanced: bind directly to another existing USRP endpoint instead of Node{' '}
                {form.targetNodeNumber || DEFAULT_QX18B_ASL_NODE}:
              </div>
              <div className="flex flex-wrap gap-1.5">
                {aslUsrpNodes
                  .filter((n) => !isQx18bManagedNode(n))
                  .map((n) => (
                    <button
                      key={n.id}
                      type="button"
                      onClick={() => applyAslNodePreset(n.nodeNumber)}
                      className="px-2 py-1 rounded bg-[#1A222D] hover:bg-[#222B38] border border-[#2D3848] text-[11px] font-mono text-[#E6EDF3] cursor-pointer"
                    >
                      ASL {n.nodeNumber} (TX {n.usrpRxPort}/RX {n.usrpTxPort})
                    </button>
                  ))}
                {bridges.map((b) => (
                  <button
                    key={b.id}
                    type="button"
                    onClick={() => applyBridgePreset(b.id)}
                    className="px-2 py-1 rounded bg-[#1A222D] hover:bg-[#222B38] border border-[#2D3848] text-[11px] font-mono text-[#38BDF8] cursor-pointer"
                  >
                    AB-{getBridgeInstanceSlug(b)} (TX {b.usrpRxPort}/RX {b.usrpTxPort})
                  </button>
                ))}
              </div>
            </div>
          )}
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
                          {d.isLikelyQx18b ? '★ ' : ''}
                          {d.type === 'hidraw' ? d.name : `${d.path}`} ({d.type})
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
                    {keycodeOptions.map((k) => (
                      <option key={k} value={k}>
                        {k}
                      </option>
                    ))}
                  </select>
                </div>

                {/* Live PTT Key Detector */}
                <div className="md:col-span-2 rounded-lg border border-[#222B38] bg-[#0B0F14] p-3.5 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Keyboard className="w-4 h-4 text-[#38BDF8]" />
                      <span className="text-xs font-semibold text-[#E6EDF3]">
                        Live PTT Key Detector
                      </span>
                      {browserListening && (
                        <span className="text-[11px] font-mono text-[#38BDF8]">
                          Listening — press &amp; release PTT now...
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={hostListening}
                        onClick={() => {
                          setDetectorNote(null);
                          setBrowserListening((prev) => !prev);
                        }}
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border text-xs font-medium transition-colors cursor-pointer ${
                          browserListening
                            ? 'bg-[#0284C7] border-[#38BDF8] text-white'
                            : 'bg-[#1A222D] hover:bg-[#222B38] border-[#2D3848] text-[#E6EDF3]'
                        }`}
                      >
                        <Keyboard className="w-3.5 h-3.5" />
                        {browserListening ? 'Stop Browser Detector' : 'Detect PTT Key (Browser)'}
                      </button>
                      <button
                        type="button"
                        disabled={hostListening}
                        onClick={() => void handleHostEvdevDetect()}
                        title="Listen directly on the Debian / Raspberry Pi host via Linux evdev for 6 seconds"
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-[#1A222D] hover:bg-[#222B38] border border-[#2D3848] text-xs font-medium text-[#CBD5E1] disabled:opacity-50 cursor-pointer"
                      >
                        <Usb className={`w-3.5 h-3.5 ${hostListening ? 'animate-pulse text-[#38BDF8]' : ''}`} />
                        {hostListening ? 'Listening on Host (6s)...' : 'Detect on Pi / Host (evdev)'}
                      </button>
                    </div>
                  </div>

                  {detectorNote && (
                    <p className="text-[11px] text-[#FBBF24]">{detectorNote}</p>
                  )}

                  {detectedPtt ? (
                    <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-[#1E2631] bg-[#11161D] px-3 py-2 text-xs">
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono">
                        <span
                          className={`font-semibold ${
                            detectedPtt.state === 'down' ? 'text-[#22C55E]' : 'text-[#94A3B8]'
                          }`}
                        >
                          {detectedPtt.state === 'down' ? 'PTT DOWN' : 'PTT UP'}
                        </span>
                        {detectedPtt.evdevKeyCode ? (
                          <span className="text-[#38BDF8] font-semibold">
                            {detectedPtt.evdevKeyCode}
                          </span>
                        ) : (
                          <span className="text-[#F59E0B]">Unmapped key</span>
                        )}
                        {detectedPtt.source === 'browser' ? (
                          <span className="text-[11px] text-[#8B98A5]">
                            key={detectedPtt.browserKey} · code={detectedPtt.browserCode} · keyCode={detectedPtt.legacyKeyCode}
                          </span>
                        ) : (
                          <span className="text-[11px] text-[#8B98A5]">
                            {detectedPtt.devicePath} ({detectedPtt.deviceName || 'evdev'}, code {detectedPtt.numericCode})
                          </span>
                        )}
                        <span className="text-[10px] text-[#64748B]">{detectedPtt.timestamp}</span>
                      </div>

                      {detectedPtt.evdevKeyCode && (
                        <button
                          type="button"
                          onClick={() => {
                            setForm((prev) => ({
                              ...prev,
                              pttKeyCode: detectedPtt.evdevKeyCode!,
                              ...(detectedPtt.devicePath ? { hidDevicePath: detectedPtt.devicePath } : {}),
                            }));
                            setBrowserListening(false);
                          }}
                          className="px-2.5 py-1 rounded bg-[#0284C7] hover:bg-[#0369A1] text-white text-[11px] font-medium cursor-pointer"
                        >
                          Apply {detectedPtt.evdevKeyCode}
                        </button>
                      )}
                    </div>
                  ) : (
                    <p className="text-[11px] text-[#8B98A5]">
                      Click <span className="text-[#CBD5E1]">Detect PTT Key (Browser)</span> if the QX18B is plugged into this computer (defaults to <span className="font-mono text-[#38BDF8]">KEY_F2</span>), or <span className="text-[#CBD5E1]">Detect on Pi / Host (evdev)</span> when plugged directly into your Raspberry Pi / Debian server.
                    </p>
                  )}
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
