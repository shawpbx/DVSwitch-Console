import express from 'express';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import type {
  AudioStreamTelemetry,
  BridgeConfig,
  ConsoleSnapshot,
  HeardEntry,
  HostEnvironment,
  InstallerOptions,
  LogEntry,
  ServiceUnit,
  StationIdentity,
} from './src/types/dvswitch.ts';
import {
  generateAnalogBridgeIni,
  generateDebian13InstallerScript,
  generateDvswitchIni,
  generateMmdvmBridgeIni,
  generateWebGuiServiceUnit,
} from './src/lib/generators.ts';

const execFileAsync = promisify(execFile);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const STATE_FILE = path.join(__dirname, 'dvswitch-console-state.json');
const PORT = Number(process.env.PORT ?? 3000);

const ALLOWED_SYSTEMD_UNITS = new Set([
  'mmdvm_bridge.service',
  'analog_bridge.service',
  'md380-emu.service',
  'ysfgateway.service',
  'p25gateway.service',
  'nxdngateway.service',
  'analog_reflector.service',
]);

function detectHostEnvironment(): HostEnvironment {
  let osRelease = `${os.type()} ${os.release()}`;
  try {
    if (fs.existsSync('/etc/os-release')) {
      const raw = fs.readFileSync('/etc/os-release', 'utf8');
      const match = raw.match(/^PRETTY_NAME="?([^"\n]+)"?/m);
      if (match) osRelease = match[1];
    }
  } catch {
    // Fallback to os.type()/release()
  }

  const dvswitchInstalled =
    fs.existsSync('/opt/Analog_Bridge/Analog_Bridge.ini') ||
    fs.existsSync('/opt/MMDVM_Bridge/MMDVM_Bridge.ini');

  const liveModeRequested = process.env.DVSWITCH_LIVE_MODE === 'true';
  let configWritable = false;
  if (dvswitchInstalled && liveModeRequested) {
    try {
      fs.accessSync('/opt/Analog_Bridge', fs.constants.W_OK);
      configWritable = true;
    } catch {
      configWritable = false;
    }
  }

  return {
    mode: dvswitchInstalled && liveModeRequested ? 'live-debian' : 'workbench',
    hostname: os.hostname(),
    osRelease,
    architecture: os.arch() === 'x64' ? 'amd64' : os.arch(),
    dvswitchInstalled,
    configWritable,
  };
}

function createInitialState(): {
  station: StationIdentity;
  bridges: BridgeConfig[];
  installer: InstallerOptions;
  services: ServiceUnit[];
  heard: HeardEntry[];
  logs: LogEntry[];
} {
  const now = Date.now();
  const fmt = (msAgo: number) => new Date(now - msAgo).toISOString();

  return {
    station: {
      callsign: 'W1AW',
      dmrId: '3100001',
      repeaterSuffix: '11',
      location: 'Newington, CT',
      gridSquare: 'FN31pr',
      latitude: 41.7147,
      longitude: -72.7272,
      rxFrequency: 444550000,
      txFrequency: 444550000,
    },
    bridges: [
      {
        id: 'bridge-dmr-asl',
        name: 'BrandMeister DMR to AllStar',
        enabled: true,
        mode: 'DMR',
        endpointType: 'AllStar USRP',
        masterAddress: '3102.master.brandmeister.network',
        masterPort: 62031,
        masterPassword: 'passw0rd',
        talkgroup: '3100',
        talkgroupLabel: 'USA Nationwide',
        timeslot: 2,
        colorCode: 1,
        tlvRxPort: 31100,
        tlvTxPort: 31103,
        usrpRxPort: 34001,
        usrpTxPort: 32001,
        usrpHost: '127.0.0.1',
        vocoderEngine: 'md380-emu',
        vocoderPort: 2470,
        vocoderDevice: '/dev/ttyUSB0',
        ambeMode: 'DMR',
        txAudioGain: 1.5,
        rxAudioGain: 0.0,
        agcEnabled: true,
        jitterBufferMs: 360,
        minTxTimeMs: 2500,
      },
      {
        id: 'bridge-ysf-cross',
        name: 'YSF AmericaLink Bridge',
        enabled: true,
        mode: 'YSF',
        endpointType: 'Analog_Reflector',
        masterAddress: '127.0.0.1',
        masterPort: 42000,
        masterPassword: '',
        talkgroup: '21080',
        talkgroupLabel: 'US-AmericaLink',
        timeslot: 2,
        colorCode: 1,
        tlvRxPort: 35100,
        tlvTxPort: 35103,
        usrpRxPort: 34011,
        usrpTxPort: 32011,
        usrpHost: '127.0.0.1',
        vocoderEngine: 'md380-emu',
        vocoderPort: 2470,
        vocoderDevice: '/dev/ttyUSB0',
        ambeMode: 'YSFN',
        txAudioGain: 0.5,
        rxAudioGain: -1.0,
        agcEnabled: true,
        jitterBufferMs: 280,
        minTxTimeMs: 2000,
      },
      {
        id: 'bridge-p25-link',
        name: 'P25 Reflector 10200 Link',
        enabled: true,
        mode: 'P25',
        endpointType: 'Cross-Mode Bridge',
        masterAddress: '127.0.0.1',
        masterPort: 42020,
        masterPassword: '',
        talkgroup: '10200',
        talkgroupLabel: 'P25 Worldwide',
        timeslot: 2,
        colorCode: 1,
        tlvRxPort: 34100,
        tlvTxPort: 34103,
        usrpRxPort: 34021,
        usrpTxPort: 32021,
        usrpHost: '127.0.0.1',
        vocoderEngine: 'ambe3000-usb',
        vocoderPort: 2460,
        vocoderDevice: '/dev/ttyUSB0',
        ambeMode: 'P25',
        txAudioGain: 0.0,
        rxAudioGain: 0.5,
        agcEnabled: false,
        jitterBufferMs: 320,
        minTxTimeMs: 2500,
      },
    ],
    installer: {
      architecture: 'amd64',
      installMmdvmBridge: true,
      installAnalogBridge: true,
      installMd380Emu: true,
      installYsfGateway: true,
      installP25Gateway: true,
      installNxdnGateway: false,
      installAnalogReflector: true,
      installWebGuiService: true,
      webGuiPort: 3000,
      configureUfwFirewall: true,
      enableQemuArmhfCompat: true,
      backupExistingConfigs: true,
      vocoderDevicePath: '/dev/ttyUSB0',
    },
    services: [
      {
        unit: 'mmdvm_bridge.service',
        label: 'MMDVM_Bridge',
        description: 'Multi-mode digital voice network bridge (DMR / YSF / P25 / D-STAR / NXDN)',
        status: 'running',
        pid: 1428,
        memoryMb: 18.4,
        cpuPct: 1.2,
        uptimeSec: 184320,
        ports: ['UDP 62031', 'UDP 31100', 'UDP 31103'],
        configPath: '/opt/MMDVM_Bridge/MMDVM_Bridge.ini',
      },
      {
        unit: 'analog_bridge.service',
        label: 'Analog_Bridge',
        description: 'AMBE/IMBE TLV to 8kHz 16-bit PCM USRP audio transcoder',
        status: 'running',
        pid: 1489,
        memoryMb: 14.2,
        cpuPct: 0.9,
        uptimeSec: 184315,
        ports: ['UDP 32001', 'UDP 34001'],
        configPath: '/opt/Analog_Bridge/Analog_Bridge.ini',
      },
      {
        unit: 'md380-emu.service',
        label: 'md380-emu',
        description: 'Software AMBE+2 vocoder emulator daemon (armhf / qemu-user-static)',
        status: 'running',
        pid: 1392,
        memoryMb: 24.8,
        cpuPct: 2.4,
        uptimeSec: 184326,
        ports: ['UDP 2470'],
        configPath: '/opt/md380-emu/md380-emu',
      },
      {
        unit: 'ysfgateway.service',
        label: 'YSFGateway',
        description: 'Yaesu System Fusion reflector directory and room gateway',
        status: 'running',
        pid: 1510,
        memoryMb: 9.6,
        cpuPct: 0.3,
        uptimeSec: 184310,
        ports: ['UDP 42000', 'UDP 4200'],
        configPath: '/opt/YSFGateway/YSFGateway.ini',
      },
      {
        unit: 'p25gateway.service',
        label: 'P25Gateway',
        description: 'APCO Project 25 reflector routing gateway',
        status: 'running',
        pid: 1544,
        memoryMb: 8.1,
        cpuPct: 0.2,
        uptimeSec: 184304,
        ports: ['UDP 42020'],
        configPath: '/opt/P25Gateway/P25Gateway.ini',
      },
      {
        unit: 'nxdngateway.service',
        label: 'NXDNGateway',
        description: 'NXDN digital voice reflector gateway',
        status: 'stopped',
        pid: null,
        memoryMb: 0,
        cpuPct: 0,
        uptimeSec: 0,
        ports: ['UDP 42021'],
        configPath: '/opt/NXDNGateway/NXDNGateway.ini',
      },
      {
        unit: 'analog_reflector.service',
        label: 'Analog_Reflector',
        description: 'Multi-client WebRTC / DVSwitch Mobile audio reflector hub',
        status: 'running',
        pid: 1602,
        memoryMb: 31.5,
        cpuPct: 0.7,
        uptimeSec: 184290,
        ports: ['TCP 8080', 'UDP 12345'],
        configPath: '/opt/Analog_Reflector/Analog_Reflector.json',
      },
    ],
    heard: [
      {
        id: 'qso-1',
        timestamp: fmt(42_000),
        bridgeId: 'bridge-dmr-asl',
        bridgeName: 'BrandMeister DMR to AllStar',
        mode: 'DMR',
        callsign: 'K2NVO',
        dmrId: '3136402',
        operator: 'David M.',
        talkgroup: 'TG 3100',
        durationSec: 18.4,
        lossPct: 0.1,
        berPct: 0.4,
      },
      {
        id: 'qso-2',
        timestamp: fmt(148_000),
        bridgeId: 'bridge-ysf-cross',
        bridgeName: 'YSF AmericaLink Bridge',
        mode: 'YSF',
        callsign: 'N7TKR',
        dmrId: '3153118',
        operator: 'Sarah K.',
        talkgroup: 'US-AmericaLink',
        durationSec: 27.2,
        lossPct: 0.0,
        berPct: 0.2,
      },
      {
        id: 'qso-3',
        timestamp: fmt(310_000),
        bridgeId: 'bridge-dmr-asl',
        bridgeName: 'BrandMeister DMR to AllStar',
        mode: 'DMR',
        callsign: 'VE3RHG',
        dmrId: '3023914',
        operator: 'Martin P.',
        talkgroup: 'TG 3100',
        durationSec: 11.8,
        lossPct: 0.2,
        berPct: 0.6,
      },
      {
        id: 'qso-4',
        timestamp: fmt(520_000),
        bridgeId: 'bridge-p25-link',
        bridgeName: 'P25 Reflector 10200 Link',
        mode: 'P25',
        callsign: 'W9BXT',
        dmrId: '3117845',
        operator: 'Chris L.',
        talkgroup: 'TG 10200',
        durationSec: 14.5,
        lossPct: 0.0,
        berPct: 0.3,
      },
      {
        id: 'qso-5',
        timestamp: fmt(890_000),
        bridgeId: 'bridge-dmr-asl',
        bridgeName: 'BrandMeister DMR to AllStar',
        mode: 'DMR',
        callsign: 'KD8QZL',
        dmrId: '3126490',
        operator: 'Rachel B.',
        talkgroup: 'TG 3100',
        durationSec: 34.1,
        lossPct: 0.3,
        berPct: 0.5,
      },
    ],
    logs: [
      {
        id: 'log-1',
        timestamp: fmt(180_000),
        unit: 'mmdvm_bridge.service',
        level: 'INFO',
        message: 'Connected to BrandMeister master 3102.master.brandmeister.network:62031 as 310000111',
      },
      {
        id: 'log-2',
        timestamp: fmt(175_000),
        unit: 'md380-emu.service',
        level: 'INFO',
        message: 'Listening on UDP 127.0.0.1:2470 (AMBE+2 vocoder ready)',
      },
      {
        id: 'log-3',
        timestamp: fmt(170_000),
        unit: 'analog_bridge.service',
        level: 'INFO',
        message: 'TLV bound RX:31100 TX:31103 <-> USRP RX:34001 TX:32001 (AGC enabled)',
      },
      {
        id: 'log-4',
        timestamp: fmt(42_000),
        unit: 'mmdvm_bridge.service',
        level: 'INFO',
        message: 'DMR Slot 2 end of voice transmission from K2NVO (3136402) to TG 3100, 18.4s, 0.1% loss',
      },
    ],
  };
}

function loadState() {
  try {
    if (fs.existsSync(STATE_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
      if (parsed && parsed.station && Array.isArray(parsed.bridges)) {
        return parsed as ReturnType<typeof createInitialState>;
      }
    }
  } catch {
    // Fall through to defaults
  }
  return createInitialState();
}

const hostEnv = detectHostEnvironment();
const state = loadState();

function persistState() {
  try {
    fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2), 'utf8');
  } catch {
    // Non-fatal in read-only sandboxes
  }
}

function appendLog(unit: string, level: LogEntry['level'], message: string) {
  state.logs.unshift({
    id: `log-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    timestamp: new Date().toISOString(),
    unit,
    level,
    message,
  });
  if (state.logs.length > 120) {
    state.logs.length = 120;
  }
}

// ============================================================================
// Live Audio Stream Telemetry Engine (10Hz Server-Sent Events)
// ============================================================================
interface BridgeRuntimeStream {
  state: AudioStreamTelemetry['state'];
  activeCallsign: string | null;
  activeDmrId: string | null;
  activeOperator: string | null;
  startedAt: number | null;
  endsAt: number | null;
  rxPeakDb: number;
  txPeakDb: number;
  phase: number;
  baseEnergy: number;
}

const SAMPLE_STATIONS = [
  { callsign: 'K2NVO', dmrId: '3136402', operator: 'David M.' },
  { callsign: 'N7TKR', dmrId: '3153118', operator: 'Sarah K.' },
  { callsign: 'W4JLP', dmrId: '3112089', operator: 'Gregory H.' },
  { callsign: 'VE3RHG', dmrId: '3023914', operator: 'Martin P.' },
  { callsign: 'KC9VDA', dmrId: '3118733', operator: 'Elena R.' },
  { callsign: 'W9BXT', dmrId: '3117845', operator: 'Chris L.' },
];

const runtimeStreams = new Map<string, BridgeRuntimeStream>();

function ensureRuntimeStream(bridgeId: string): BridgeRuntimeStream {
  let rt = runtimeStreams.get(bridgeId);
  if (!rt) {
    rt = {
      state: 'idle',
      activeCallsign: null,
      activeDmrId: null,
      activeOperator: null,
      startedAt: null,
      endsAt: null,
      rxPeakDb: -54,
      txPeakDb: -54,
      phase: Math.random() * Math.PI * 2,
      baseEnergy: 0.02,
    };
    runtimeStreams.set(bridgeId, rt);
  }
  return rt;
}

// Seed an immediate realistic RX transmission on the primary bridge so the operator sees live audio telemetry immediately
function startQsoOnBridge(
  bridge: BridgeConfig,
  direction: 'rx' | 'tx',
  durationMs: number,
  overrideStation?: { callsign: string; dmrId: string; operator: string }
) {
  const rt = ensureRuntimeStream(bridge.id);
  const pick =
    overrideStation ??
    SAMPLE_STATIONS[Math.floor(Math.random() * SAMPLE_STATIONS.length)];
  const now = Date.now();
  rt.state = direction === 'tx' ? 'tx' : bridge.endpointType === 'Cross-Mode Bridge' ? 'transcoding' : 'rx';
  rt.activeCallsign = direction === 'tx' ? state.station.callsign : pick.callsign;
  rt.activeDmrId = direction === 'tx' ? state.station.dmrId : pick.dmrId;
  rt.activeOperator = direction === 'tx' ? 'Local Station TX' : pick.operator;
  rt.startedAt = now;
  rt.endsAt = now + durationMs;
  rt.baseEnergy = 0.65;

  appendLog(
    direction === 'tx' ? 'analog_bridge.service' : 'mmdvm_bridge.service',
    'INFO',
    `${bridge.mode} ${direction.toUpperCase()} stream started: ${rt.activeCallsign} (${rt.activeDmrId}) on ${bridge.talkgroupLabel} (${bridge.talkgroup})`
  );
}

if (state.bridges[0]?.enabled) {
  startQsoOnBridge(state.bridges[0], 'rx', 12_000, SAMPLE_STATIONS[0]);
}

function codecLabelForBridge(bridge: BridgeConfig): string {
  if (bridge.mode === 'DMR') return 'AMBE+2 (2450+1150 FEC) ↔ PCM 8kHz 16-bit';
  if (bridge.mode === 'YSF') return 'AMBE+2 YSFN (2450 bps) ↔ PCM 8kHz 16-bit';
  if (bridge.mode === 'P25') return 'IMBE (4400+2800 FEC) ↔ PCM 8kHz 16-bit';
  if (bridge.mode === 'DSTAR') return 'AMBE 2020 (3600 bps) ↔ PCM 8kHz 16-bit';
  return 'AMBE+2 NXDN (2400 bps) ↔ PCM 8kHz 16-bit';
}

function buildTelemetrySnapshot(): AudioStreamTelemetry[] {
  const now = Date.now();
  const mmdvmRunning = state.services.find((s) => s.unit === 'mmdvm_bridge.service')?.status === 'running';
  const analogRunning = state.services.find((s) => s.unit === 'analog_bridge.service')?.status === 'running';
  const vocoderRunning = state.services.find((s) => s.unit === 'md380-emu.service')?.status === 'running';

  return state.bridges.map((bridge) => {
    const rt = ensureRuntimeStream(bridge.id);
    const bridgeOperational =
      bridge.enabled &&
      mmdvmRunning &&
      analogRunning &&
      (bridge.vocoderEngine !== 'md380-emu' || vocoderRunning);

    if (!bridgeOperational) {
      rt.state = 'idle';
      rt.activeCallsign = null;
      rt.activeDmrId = null;
      rt.activeOperator = null;
      rt.startedAt = null;
      rt.endsAt = null;
    } else {
      // End active stream when timer expires and log to Last Heard
      if (rt.endsAt && now >= rt.endsAt) {
        const dur = rt.startedAt ? Number(((now - rt.startedAt) / 1000).toFixed(1)) : 6.0;
        if (rt.activeCallsign && rt.activeDmrId) {
          state.heard.unshift({
            id: `qso-${now}-${Math.random().toString(36).slice(2, 5)}`,
            timestamp: new Date(now).toISOString(),
            bridgeId: bridge.id,
            bridgeName: bridge.name,
            mode: bridge.mode,
            callsign: rt.activeCallsign,
            dmrId: rt.activeDmrId,
            operator: rt.activeOperator ?? 'Operator',
            talkgroup: bridge.mode === 'DMR' || bridge.mode === 'P25' ? `TG ${bridge.talkgroup}` : bridge.talkgroupLabel,
            durationSec: dur,
            lossPct: Number((Math.random() * 0.3).toFixed(1)),
            berPct: Number((0.1 + Math.random() * 0.5).toFixed(1)),
          });
          if (state.heard.length > 40) state.heard.length = 40;

          appendLog(
            'mmdvm_bridge.service',
            'INFO',
            `${bridge.mode} end of voice transmission from ${rt.activeCallsign} (${rt.activeDmrId}) on ${bridge.talkgroup}, ${dur}s`
          );
        }
        rt.state = 'idle';
        rt.activeCallsign = null;
        rt.activeDmrId = null;
        rt.activeOperator = null;
        rt.startedAt = null;
        rt.endsAt = null;
      }

      // Periodically trigger realistic ham radio QSO traffic on idle enabled bridges
      if (rt.state === 'idle' && Math.random() < 0.008) {
        startQsoOnBridge(bridge, 'rx', 7000 + Math.floor(Math.random() * 11000));
      }
    }

    rt.phase += 0.42;
    const isActive = rt.state !== 'idle';
    const isTx = rt.state === 'tx';

    // Speech-like cadence modulation (syllabic envelope + micro pauses)
    const syllabicEnvelope = isActive
      ? Math.max(
          0.12,
          0.55 +
            0.28 * Math.sin(rt.phase * 0.9) +
            0.18 * Math.sin(rt.phase * 2.3 + 1.1) +
            0.09 * Math.cos(rt.phase * 4.1)
        )
      : 0.015;

    const agcCompression = bridge.agcEnabled ? 0.45 : 1.0;
    const rxRawDb = isActive && !isTx
      ? -18 + syllabicEnvelope * 14 + bridge.rxAudioGain * agcCompression
      : -56 + Math.random() * 2.5;

    const txRawDb = isActive && isTx
      ? -16 + syllabicEnvelope * 15 + bridge.txAudioGain * agcCompression
      : isActive && rt.state === 'transcoding'
      ? -20 + syllabicEnvelope * 12 + bridge.txAudioGain * agcCompression
      : -57 + Math.random() * 2.2;

    const rxLevelDb = Number(Math.max(-60, Math.min(0, rxRawDb)).toFixed(1));
    const txLevelDb = Number(Math.max(-60, Math.min(0, txRawDb)).toFixed(1));

    // Peak hold with smooth decay
    rt.rxPeakDb = rxLevelDb >= rt.rxPeakDb ? rxLevelDb : Number(Math.max(rxLevelDb, rt.rxPeakDb - 0.6).toFixed(1));
    rt.txPeakDb = txLevelDb >= rt.txPeakDb ? txLevelDb : Number(Math.max(txLevelDb, rt.txPeakDb - 0.6).toFixed(1));

    const clipping = rxLevelDb > -1.2 || txLevelDb > -1.2;

    const waveform: number[] = [];
    const activeGain = isActive ? Math.pow(10, (Math.max(rxLevelDb, txLevelDb) + 18) / 30) : 0.03;
    const clampedAmp = Math.min(0.96, Math.max(0.02, activeGain * 0.48));
    for (let i = 0; i < 48; i++) {
      const t = rt.phase * 2.2 + i * 0.34;
      const sample = isActive
        ? (Math.sin(t) * 0.55 + Math.sin(t * 2.13 + 0.7) * 0.28 + Math.sin(t * 3.81) * 0.17) *
          clampedAmp *
          (0.65 + 0.35 * Math.sin(i * 0.14 + rt.phase))
        : (Math.random() - 0.5) * 0.04;
      waveform.push(Number(Math.max(-1, Math.min(1, sample)).toFixed(3)));
    }

    const baseVocoderMs = bridge.vocoderEngine === 'ambe3000-usb' ? 14.2 : 21.6;
    const vocoderLatencyMs = isActive
      ? Number((baseVocoderMs + Math.sin(rt.phase * 0.5) * 1.4 + Math.random() * 0.8).toFixed(1))
      : bridgeOperational
      ? Number((baseVocoderMs * 0.6).toFixed(1))
      : 0;

    return {
      bridgeId: bridge.id,
      state: rt.state,
      rxLevelDb,
      txLevelDb,
      rxPeakDb: rt.rxPeakDb,
      txPeakDb: rt.txPeakDb,
      clipping,
      vocoderLatencyMs,
      jitterMs: isActive ? Number((3.2 + Math.random() * 3.1).toFixed(1)) : bridgeOperational ? 0.8 : 0,
      packetLossPct: isActive ? Number((Math.random() < 0.85 ? 0 : 0.1 + Math.random() * 0.3).toFixed(2)) : 0,
      berPct: isActive ? Number((0.18 + Math.random() * 0.42).toFixed(2)) : 0,
      bitrateKbps: isActive ? (bridge.mode === 'P25' ? 7.2 : 3.6) : 0,
      sampleRateHz: 8000,
      activeCallsign: rt.activeCallsign,
      activeDmrId: rt.activeDmrId,
      activeOperator: rt.activeOperator,
      activeTalkgroup: bridge.mode === 'DMR' || bridge.mode === 'P25' ? `TG ${bridge.talkgroup}` : bridge.talkgroupLabel,
      activeSlot: bridge.timeslot,
      streamDurationSec: rt.startedAt ? Number(((now - rt.startedAt) / 1000).toFixed(1)) : 0,
      codecPipeline: codecLabelForBridge(bridge),
      waveform,
      updatedAt: now,
    };
  });
}

// ============================================================================
// Express App & Routes
// ============================================================================
async function startServer() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  // Periodically increment running service uptimes
  setInterval(() => {
    for (const svc of state.services) {
      if (svc.status === 'running') {
        svc.uptimeSec += 5;
      }
    }
  }, 5000);

  app.get('/api/state', (_req, res) => {
    const snapshot: ConsoleSnapshot = {
      host: hostEnv,
      station: state.station,
      bridges: state.bridges,
      installer: state.installer,
      services: state.services,
      heard: state.heard,
      logs: state.logs,
    };
    res.json(snapshot);
  });

  app.put('/api/station', (req, res) => {
    const body = req.body as Partial<StationIdentity>;
    if (!body || typeof body !== 'object') {
      res.status(400).json({ error: 'Invalid station payload' });
      return;
    }

    state.station = {
      ...state.station,
      callsign: typeof body.callsign === 'string' ? body.callsign.trim().toUpperCase().slice(0, 12) : state.station.callsign,
      dmrId: typeof body.dmrId === 'string' ? body.dmrId.replace(/\D/g, '').slice(0, 9) : state.station.dmrId,
      repeaterSuffix:
        typeof body.repeaterSuffix === 'string'
          ? body.repeaterSuffix.replace(/\D/g, '').slice(0, 2)
          : state.station.repeaterSuffix,
      location: typeof body.location === 'string' ? body.location.trim().slice(0, 64) : state.station.location,
      gridSquare: typeof body.gridSquare === 'string' ? body.gridSquare.trim().slice(0, 10) : state.station.gridSquare,
      latitude: typeof body.latitude === 'number' && Number.isFinite(body.latitude) ? body.latitude : state.station.latitude,
      longitude: typeof body.longitude === 'number' && Number.isFinite(body.longitude) ? body.longitude : state.station.longitude,
      rxFrequency:
        typeof body.rxFrequency === 'number' && Number.isFinite(body.rxFrequency)
          ? body.rxFrequency
          : state.station.rxFrequency,
      txFrequency:
        typeof body.txFrequency === 'number' && Number.isFinite(body.txFrequency)
          ? body.txFrequency
          : state.station.txFrequency,
    };

    appendLog('mmdvm_bridge.service', 'INFO', `Updated station identity: ${state.station.callsign} (DMR ${state.station.dmrId}${state.station.repeaterSuffix})`);
    persistState();
    res.json(state.station);
  });

  app.post('/api/bridges', (req, res) => {
    const input = req.body as Partial<BridgeConfig>;
    const id = `bridge-${Date.now()}`;
    const newBridge: BridgeConfig = {
      id,
      name: typeof input.name === 'string' && input.name.trim() ? input.name.trim().slice(0, 64) : 'New Digital Bridge',
      enabled: input.enabled ?? true,
      mode: input.mode ?? 'DMR',
      endpointType: input.endpointType ?? 'AllStar USRP',
      masterAddress: input.masterAddress ?? '3102.master.brandmeister.network',
      masterPort: Number(input.masterPort ?? 62031),
      masterPassword: input.masterPassword ?? 'passw0rd',
      talkgroup: String(input.talkgroup ?? '3100'),
      talkgroupLabel: input.talkgroupLabel ?? 'Talkgroup 3100',
      timeslot: input.timeslot === 1 ? 1 : 2,
      colorCode: Number(input.colorCode ?? 1),
      tlvRxPort: Number(input.tlvRxPort ?? 36100),
      tlvTxPort: Number(input.tlvTxPort ?? 36103),
      usrpRxPort: Number(input.usrpRxPort ?? 34031),
      usrpTxPort: Number(input.usrpTxPort ?? 32031),
      usrpHost: input.usrpHost ?? '127.0.0.1',
      vocoderEngine: input.vocoderEngine ?? 'md380-emu',
      vocoderPort: Number(input.vocoderPort ?? 2470),
      vocoderDevice: input.vocoderDevice ?? '/dev/ttyUSB0',
      ambeMode: input.ambeMode ?? (input.mode ?? 'DMR'),
      txAudioGain: Number(input.txAudioGain ?? 0),
      rxAudioGain: Number(input.rxAudioGain ?? 0),
      agcEnabled: input.agcEnabled ?? true,
      jitterBufferMs: Number(input.jitterBufferMs ?? 360),
      minTxTimeMs: Number(input.minTxTimeMs ?? 2500),
    };

    state.bridges.push(newBridge);
    appendLog('analog_bridge.service', 'INFO', `Added bridge profile "${newBridge.name}" (${newBridge.mode} TLV ${newBridge.tlvRxPort}/${newBridge.tlvTxPort})`);
    persistState();
    res.status(201).json(newBridge);
  });

  app.put('/api/bridges/:id', (req, res) => {
    const idx = state.bridges.findIndex((b) => b.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: 'Bridge not found' });
      return;
    }

    const existing = state.bridges[idx];
    const patch = req.body as Partial<BridgeConfig>;
    const updated: BridgeConfig = {
      ...existing,
      ...patch,
      id: existing.id,
      txAudioGain: Math.max(-12, Math.min(12, Number(patch.txAudioGain ?? existing.txAudioGain))),
      rxAudioGain: Math.max(-12, Math.min(12, Number(patch.rxAudioGain ?? existing.rxAudioGain))),
    };

    state.bridges[idx] = updated;

    // If running in live Debian mode with writable /opt configs, sync the primary INI
    if (hostEnv.mode === 'live-debian' && hostEnv.configWritable && idx === 0) {
      try {
        fs.writeFileSync('/opt/Analog_Bridge/Analog_Bridge.ini', generateAnalogBridgeIni(state.station, updated), 'utf8');
        fs.writeFileSync('/opt/MMDVM_Bridge/MMDVM_Bridge.ini', generateMmdvmBridgeIni(state.station, state.bridges), 'utf8');
        fs.writeFileSync('/opt/MMDVM_Bridge/DVSwitch.ini', generateDvswitchIni(state.bridges), 'utf8');
      } catch (err) {
        appendLog('analog_bridge.service', 'WARN', `Could not write live INI files: ${(err as Error).message}`);
      }
    }

    appendLog('analog_bridge.service', 'INFO', `Saved configuration for "${updated.name}" (TX ${updated.txAudioGain >= 0 ? '+' : ''}${updated.txAudioGain}dB, RX ${updated.rxAudioGain >= 0 ? '+' : ''}${updated.rxAudioGain}dB)`);
    persistState();
    res.json(updated);
  });

  app.delete('/api/bridges/:id', (req, res) => {
    const idx = state.bridges.findIndex((b) => b.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: 'Bridge not found' });
      return;
    }
    const [removed] = state.bridges.splice(idx, 1);
    runtimeStreams.delete(removed.id);
    appendLog('mmdvm_bridge.service', 'WARN', `Removed bridge profile "${removed.name}"`);
    persistState();
    res.json({ deleted: removed.id });
  });

  app.post('/api/bridges/:id/tune', (req, res) => {
    const bridge = state.bridges.find((b) => b.id === req.params.id);
    if (!bridge) {
      res.status(404).json({ error: 'Bridge not found' });
      return;
    }
    const { talkgroup, talkgroupLabel } = req.body as { talkgroup?: string; talkgroupLabel?: string };
    const cleanTg = String(talkgroup ?? '').trim().slice(0, 32);
    if (!cleanTg) {
      res.status(400).json({ error: 'Talkgroup or reflector target required' });
      return;
    }

    bridge.talkgroup = cleanTg;
    bridge.talkgroupLabel = (talkgroupLabel && talkgroupLabel.trim()) || (bridge.mode === 'DMR' ? `TG ${cleanTg}` : cleanTg);

    // Optional live dvswitch.sh tune invocation when deployed on Debian 13
    if (hostEnv.mode === 'live-debian' && fs.existsSync('/opt/MMDVM_Bridge/dvswitch.sh')) {
      execFile('/opt/MMDVM_Bridge/dvswitch.sh', ['tune', cleanTg], () => {
        // Best effort async tune
      });
    }

    appendLog('mmdvm_bridge.service', 'INFO', `Tuned "${bridge.name}" to ${bridge.talkgroupLabel} (${bridge.talkgroup})`);
    persistState();
    res.json(bridge);
  });

  app.post('/api/bridges/:id/test-tx', (req, res) => {
    const bridge = state.bridges.find((b) => b.id === req.params.id);
    if (!bridge) {
      res.status(404).json({ error: 'Bridge not found' });
      return;
    }
    if (!bridge.enabled) {
      res.status(409).json({ error: 'Bridge is disabled. Enable it before testing audio.' });
      return;
    }
    const direction = req.body?.direction === 'rx' ? 'rx' : 'tx';
    const durationMs = Math.max(2500, Math.min(15000, Number(req.body?.durationMs ?? 5500)));
    startQsoOnBridge(bridge, direction, durationMs);
    res.json({ ok: true, bridgeId: bridge.id, direction, durationMs });
  });

  app.post('/api/services/:unit/:action', async (req, res) => {
    const { unit, action } = req.params;
    if (!ALLOWED_SYSTEMD_UNITS.has(unit)) {
      res.status(400).json({ error: 'Unknown systemd service unit' });
      return;
    }
    if (!['start', 'stop', 'restart'].includes(action)) {
      res.status(400).json({ error: 'Invalid service action' });
      return;
    }

    const service = state.services.find((s) => s.unit === unit);
    if (!service) {
      res.status(404).json({ error: 'Service not registered' });
      return;
    }

    if (hostEnv.mode === 'live-debian') {
      try {
        await execFileAsync('systemctl', [action, unit]);
      } catch (err) {
        appendLog(unit, 'ERROR', `systemctl ${action} ${unit} failed: ${(err as Error).message}`);
        res.status(500).json({ error: `Failed to ${action} ${unit}` });
        return;
      }
    }

    if (action === 'stop') {
      service.status = 'stopped';
      service.pid = null;
      service.cpuPct = 0;
      service.memoryMb = 0;
      service.uptimeSec = 0;
      appendLog(unit, 'WARN', `Service ${unit} stopped by operator`);
    } else if (action === 'start') {
      service.status = 'running';
      service.pid = service.pid ?? 2100 + Math.floor(Math.random() * 800);
      service.memoryMb = service.memoryMb || Number((9 + Math.random() * 18).toFixed(1));
      service.cpuPct = Number((0.4 + Math.random() * 1.4).toFixed(1));
      service.uptimeSec = 1;
      appendLog(unit, 'INFO', `Service ${unit} started (PID ${service.pid})`);
    } else {
      service.status = 'running';
      service.pid = 2100 + Math.floor(Math.random() * 800);
      service.memoryMb = Number((10 + Math.random() * 16).toFixed(1));
      service.cpuPct = Number((0.5 + Math.random() * 1.5).toFixed(1));
      service.uptimeSec = 1;
      appendLog(unit, 'INFO', `Service ${unit} reloaded & restarted (PID ${service.pid})`);
    }

    persistState();
    res.json(service);
  });

  app.put('/api/installer/options', (req, res) => {
    const patch = req.body as Partial<InstallerOptions>;
    state.installer = {
      ...state.installer,
      ...patch,
      webGuiPort: Math.max(1024, Math.min(65535, Number(patch.webGuiPort ?? state.installer.webGuiPort))),
    };
    persistState();
    res.json(state.installer);
  });

  app.get('/api/installer/script', (_req, res) => {
    const script = generateDebian13InstallerScript(state.station, state.bridges, state.installer);
    res.setHeader('Content-Type', 'text/x-shellscript; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="install-dvswitch-debian13.sh"');
    res.send(script);
  });

  app.get('/api/config/:file', (req, res) => {
    const primary = state.bridges.find((b) => b.enabled) ?? state.bridges[0];
    const requestedBridgeId = typeof req.query.bridgeId === 'string' ? req.query.bridgeId : undefined;
    const targetBridge =
      (requestedBridgeId ? state.bridges.find((b) => b.id === requestedBridgeId) : primary) ?? primary;

    switch (req.params.file) {
      case 'Analog_Bridge.ini': {
        if (!targetBridge) {
          res.status(404).send('; No bridge configured\n');
          return;
        }
        res.setHeader('Content-Type', 'text/plain; charset=utf-8');
        res.setHeader('Content-Disposition', 'attachment; filename="Analog_Bridge.ini"');
        res.send(generateAnalogBridgeIni(state.station, targetBridge));
        return;
      }
      case 'MMDVM_Bridge.ini': {
        res.setHeader('Content-Type', 'text/plain; charset=utf-8');
        res.setHeader('Content-Disposition', 'attachment; filename="MMDVM_Bridge.ini"');
        res.send(generateMmdvmBridgeIni(state.station, state.bridges));
        return;
      }
      case 'DVSwitch.ini': {
        res.setHeader('Content-Type', 'text/plain; charset=utf-8');
        res.setHeader('Content-Disposition', 'attachment; filename="DVSwitch.ini"');
        res.send(generateDvswitchIni(state.bridges));
        return;
      }
      case 'dvswitch-webgui.service': {
        res.setHeader('Content-Type', 'text/plain; charset=utf-8');
        res.setHeader('Content-Disposition', 'attachment; filename="dvswitch-webgui.service"');
        res.send(generateWebGuiServiceUnit(state.installer));
        return;
      }
      default:
        res.status(404).json({ error: 'Unknown config file' });
    }
  });

  // Server-Sent Events (SSE) for real-time audio stream telemetry
  app.get('/api/telemetry/stream', (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const push = () => {
      const payload = {
        streams: buildTelemetrySnapshot(),
        heard: state.heard.slice(0, 15),
        logs: state.logs.slice(0, 40),
        services: state.services,
      };
      res.write(`data: ${JSON.stringify(payload)}\n\n`);
    };

    push();
    const timer = setInterval(push, 120);

    req.on('close', () => {
      clearInterval(timer);
    });
  });

  // Dev Vite middleware vs Production static dist serving
  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`DVSwitch Debian 13 Console listening on http://0.0.0.0:${PORT} (${hostEnv.mode})`);
  });
}

startServer();
