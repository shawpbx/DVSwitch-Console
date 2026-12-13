import dgram from 'node:dgram';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import express, { type Request, type Response, type Router } from 'express';
import {
  WEB_PYUC_INACTIVITY_TIMEOUT_SEC,
  WEB_PYUC_SERVICE_GROUP_META,
  WEB_PYUC_SERVICE_GROUP_UNITS,
  WEB_PYUC_TARGET_UNIT,
  WEB_PYUC_USRP_RX_PORT,
  WEB_PYUC_USRP_TX_PORT,
  generateDvswitchIni,
  generateMmdvmBridgeIni,
  generateNxdnGatewayIni,
  generateP25GatewayIni,
  generateWebPyucAnalogBridgeIni,
  generateWebPyucMemberDropIn,
  generateWebPyucTargetUnit,
  generateYsfGatewayIni,
  getWebPyucStackPorts,
  isValidBridgeFrequencyHz,
  resolveBridgeFrequencies,
  resolveWebPyucDmrId,
  resolveWebPyucFrequencies,
  resolveWebPyucRepeaterId,
} from './generators';
import { parseMmdvmLogDirectory } from './mmdvmLogParser';
import type {
  BridgeConfig,
  DigitalMode,
  HeardEntry,
  ServiceStatus,
  StationIdentity,
  WebPyucConfig,
  WebPyucMode,
  WebPyucServiceGroupStatus,
  WebPyucServiceGroupUnitStatus,
} from '../types/dvswitch';

const execFileAsync = promisify(execFile);

// ============================================================================
// Standalone DVSwitch USRP Client (Web pyUC) Engine
// 100% decoupled from cross-mode @<slug> bridges and Asterisk chan_usrp.
// Speaks native USRP directly to standalone analog_bridge.service over a
// dedicated loopback UDP port pair (default 50001 RX / 50002 TX).
// ============================================================================

export const WEB_PYUC_DIGITAL_MODES = ['DMR', 'YSF', 'P25', 'NXDN', 'DSTAR'] as const;
export type WebPyucDigitalMode = (typeof WEB_PYUC_DIGITAL_MODES)[number];

/** Strictly scoped to ONLY these 6 dedicated system units (never touches @<slug> instances) */
export const WEB_PYUC_START_ORDER = [
  'ysfgateway.service',
  'p25gateway.service',
  'nxdngateway.service',
  'mmdvm_bridge.service',
  'analog_bridge.service',
  'analog_reflector.service',
] as const;

export const WEB_PYUC_STOP_ORDER = [
  'analog_reflector.service',
  'analog_bridge.service',
  'mmdvm_bridge.service',
  'ysfgateway.service',
  'p25gateway.service',
  'nxdngateway.service',
] as const;

const USRP_MAGIC = Buffer.from('USRP', 'ascii');
const USRP_TYPE_VOICE = 0;
const USRP_TYPE_DTMF = 1;
const USRP_TYPE_TEXT = 2;
const USRP_TYPE_VOICE_ULAW = 6;
const USRP_FRAME_SAMPLES = 160;
const USRP_FRAME_BYTES = USRP_FRAME_SAMPLES * 2; // 320 bytes = 20ms @ 8kHz s16le

export type WebPyucTransceiverState = 'standby' | 'rx' | 'tx';
export type WebPyucBmStatus = 'offline' | 'connecting' | 'connected' | 'auth_failed';
export type WebPyucTunePhase = 'idle' | 'starting' | 'connecting_bm' | 'linking' | 'linked' | 'error';

export interface WebPyucActiveCall {
  callsign: string | null;
  dmrId: string | null;
  operator: string | null;
  talkgroup: string;
  slot: 1 | 2;
  mode: WebPyucMode;
  durationSec: number;
}

export interface WebPyucLiveSnapshot {
  transceiverState: WebPyucTransceiverState;
  rxDb: number;
  txDb: number;
  waveform: number[];
  activeCall: WebPyucActiveCall | null;
  bmStatus: WebPyucBmStatus;
  bmDetail: string;
  tunePhase: WebPyucTunePhase;
  tuneMessage: string;
  udpBoundPort: number | null;
  udpTargetPort: number;
  rxPacketCount: number;
  txPacketCount: number;
  serviceGroup: WebPyucServiceGroupStatus;
  webPyuc: WebPyucConfig;
  lastHeard: HeardEntry[];
  updatedAt: number;
}

export interface WebPyucEngineDeps {
  isLiveHost: () => boolean;
  isDemoMode: () => boolean;
  getStation: () => StationIdentity;
  getBridges: () => BridgeConfig[];
  getConfig: () => WebPyucConfig;
  setConfig: (next: WebPyucConfig) => void;
  persistState: (reason: string) => void;
  appendLog: (unit: string, level: 'INFO' | 'WARN' | 'ERROR', message: string) => void;
  requireAdminSession: (req: Request, res: Response) => boolean;
  getSessionUsername: (req: Request) => string;
  getDeployedConfigDir: () => string;
  getMmdvmLogDir: () => string;
  onServicesUpdated?: (units: WebPyucServiceGroupUnitStatus[]) => void;
}

// μ-law decode table (ITU G.711) for USRP_TYPE_VOICE_ULAW compatibility
const ULAW_DECODE_TABLE = new Int16Array(256);
for (let i = 0; i < 256; i++) {
  const u = ~i & 0xff;
  const sign = u & 0x80;
  const exponent = (u >> 4) & 0x07;
  const mantissa = u & 0x0f;
  let sample = ((mantissa << 3) + 0x84) << exponent;
  sample -= 0x84;
  ULAW_DECODE_TABLE[i] = sign ? -sample : sample;
}

function buildUsrpVoicePacket(
  seq: number,
  keyup: boolean,
  _talkgroup: number,
  pcmFrame: Buffer
): Buffer {
  const pkt = Buffer.alloc(32 + USRP_FRAME_BYTES);
  USRP_MAGIC.copy(pkt, 0);
  pkt.writeUInt32BE(seq >>> 0, 4);
  pkt.writeUInt32BE(0, 8); // memory
  pkt.writeUInt32BE(keyup ? 1 : 0, 12);
  pkt.writeUInt32BE(0, 16); // match chan_usrp/pyUC: let Analog_Bridge apply its active txTg
  pkt.writeUInt32BE(USRP_TYPE_VOICE, 20);
  pkt.writeUInt32BE(0, 24); // mpxid
  pkt.writeUInt32BE(0, 28); // reserved
  if (pcmFrame.length > 0) {
    pcmFrame.copy(pkt, 32, 0, Math.min(USRP_FRAME_BYTES, pcmFrame.length));
  }
  return pkt;
}

function buildUsrpTextPacket(
  seq: number,
  callsign: string,
  dmrIdNum: number,
  _talkgroupNum: number,
  _timeslot: 1 | 2
): Buffer {
  // Exact DVSwitch pyUC.py / Analog_Bridge USRP_TYPE_TEXT (TLV_TAG_SET_INFO = 0x08) wire format
  const cleanCall = callsign.replace(/[^A-Z0-9/-]/gi, '').toUpperCase().slice(0, 10) || 'N0CALL';
  const callBytes = Buffer.from(cleanCall, 'ascii');
  // TLV value length: 3 (srcId) + 4 (rptId) + 3 (tg) + 1 (cc) + 1 (ts) + call + 1 (NUL)
  const tlvLen = 12 + callBytes.length + 1;
  const pkt = Buffer.alloc(32 + 14 + callBytes.length + 1);
  USRP_MAGIC.copy(pkt, 0);
  pkt.writeUInt32BE(seq >>> 0, 4);
  pkt.writeUInt32BE(0, 8);
  pkt.writeUInt32BE(0, 12); // keyup=0 for metadata packet
  pkt.writeUInt32BE(0, 16); // talkgroup=0 so Analog_Bridge preserves active txTg
  // Little-endian type=2 (bytes 02 00 00 00), matching pyUC.py `USRP_TYPE_TEXT << 24` in big-endian `>i`
  pkt.writeUInt32LE(USRP_TYPE_TEXT, 20);
  pkt.writeUInt32BE(0, 24);
  pkt.writeUInt32BE(0, 28);

  const safeId = Math.max(0, Math.min(0xffffff, Math.floor(dmrIdNum)));
  pkt[32] = 0x08; // TLV_TAG_SET_INFO
  pkt[33] = tlvLen & 0xff;
  // 3-byte source DMR ID (big-endian, matching Analog_Bridge / pyUC)
  pkt[34] = (safeId >>> 16) & 0xff;
  pkt[35] = (safeId >>> 8) & 0xff;
  pkt[36] = safeId & 0xff;
  // Bytes 37..45 remain 0 so Analog_Bridge preserves its configured repeaterID, txTg, txTs, and colorCode
  callBytes.copy(pkt, 46);
  pkt[46 + callBytes.length] = 0;
  return pkt;
}

function parseUsrpTextMetadata(pkt: Buffer): {
  callsign?: string;
  dmrId?: string;
  talkgroup?: string;
  slot?: 1 | 2;
} | null {
  if (pkt.length < 36) return null;
  const tag = pkt[32];
  // TLV_TAG_SET_INFO = 0x08
  if (tag === 0x08 && pkt.length >= 47) {
    // 3-byte big-endian DMR source ID & talkgroup (standard Analog_Bridge TLV format)
    const srcIdBe = (pkt[34] << 16) | (pkt[35] << 8) | pkt[36];
    const srcIdLe = pkt[34] | (pkt[35] << 8) | (pkt[36] << 16);
    const srcId = srcIdBe >= 100_000 && srcIdBe <= 9_999_999 ? srcIdBe : srcIdLe >= 100_000 && srcIdLe <= 9_999_999 ? srcIdLe : srcIdBe;
    const dstTgBe = (pkt[41] << 16) | (pkt[42] << 8) | pkt[43];
    const dstTgLe = pkt[41] | (pkt[42] << 8) | (pkt[43] << 16);
    const dstTg = dstTgBe > 0 && dstTgBe < 16_000_000 ? dstTgBe : dstTgLe;
    const ts = pkt[45] === 1 ? 1 : 2;
    let endIdx = 46;
    while (endIdx < pkt.length && pkt[endIdx] !== 0 && endIdx < 64) {
      endIdx++;
    }
    const callRaw = pkt
      .subarray(46, endIdx)
      .toString('ascii')
      .replace(/[^A-Z0-9/-]/gi, '')
      .toUpperCase()
      .trim();
    return {
      callsign: callRaw.length >= 3 ? callRaw : undefined,
      dmrId: srcId > 0 ? String(srcId) : undefined,
      talkgroup: dstTg > 0 ? String(dstTg) : undefined,
      slot: ts,
    };
  }
  // Fallback ASCII scan inside USRP_TYPE_TEXT payload
  const text = pkt
    .subarray(32)
    .toString('ascii')
    .replace(/[^\x20-\x7e]/g, ' ')
    .trim();
  const callMatch = /\b([A-Z0-9]{1,2}\d[A-Z]{1,4}(?:-[A-Z0-9]{1,4})?)\b/i.exec(text);
  const idMatch = /\b(\d{6,7})\b/.exec(text);
  if (callMatch || idMatch) {
    return {
      callsign: callMatch ? callMatch[1].toUpperCase() : undefined,
      dmrId: idMatch ? idMatch[1] : undefined,
    };
  }
  return null;
}

function computePcmMetrics(pcm: Buffer): { db: number; waveform: number[] } {
  const nSamples = Math.floor(pcm.length / 2);
  if (nSamples <= 0) {
    return { db: -60, waveform: new Array<number>(48).fill(0) };
  }
  let sumSq = 0;
  for (let i = 0; i < nSamples; i++) {
    const s = pcm.readInt16LE(i * 2) / 32768;
    sumSq += s * s;
  }
  const rms = Math.sqrt(sumSq / nSamples);
  const db = rms > 1e-5 ? Math.max(-60, Math.min(0, Number((20 * Math.log10(rms)).toFixed(1)))) : -60;
  const waveform: number[] = new Array<number>(48);
  const step = nSamples / 48;
  for (let i = 0; i < 48; i++) {
    const idx = Math.min(nSamples - 1, Math.floor(i * step));
    waveform[i] = Number((pcm.readInt16LE(idx * 2) / 32768).toFixed(3));
  }
  return { db, waveform };
}

function findDvswitchScript(): string | null {
  const candidates = [
    '/opt/MMDVM_Bridge/dvswitch.sh',
    '/usr/local/bin/dvswitch.sh',
    '/opt/Analog_Bridge/dvswitch.sh',
  ];
  for (const p of candidates) {
    try {
      if (fs.existsSync(p)) return p;
    } catch {
      // Ignore
    }
  }
  return null;
}

function writeFileIfChanged(
  dir: string,
  fileName: string,
  content: string,
  writtenFiles: string[],
  warnings: string[]
): boolean {
  const fullPath = path.join(dir, fileName);
  try {
    if (fs.existsSync(fullPath) && fs.readFileSync(fullPath, 'utf8') === content) {
      return false;
    }
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(fullPath, content, 'utf8');
    writtenFiles.push(fullPath);
    return true;
  } catch (err) {
    warnings.push(`Failed writing ${fullPath}: ${(err as Error).message}`);
    return false;
  }
}

function parseMmdvmTimestampMs(line: string): number | null {
  const m = /^[A-Z]:\s+(\d{4}-\d{2}-\d{2})\s+(\d{2}:\d{2}:\d{2})(?:\.(\d{1,3}))?/.exec(line);
  if (!m) return null;
  const ms = (m[3] || '000').padEnd(3, '0');
  const parsed = Date.parse(`${m[1]}T${m[2]}.${ms}Z`);
  return Number.isFinite(parsed) ? parsed : null;
}

function lookupYsfHostCommand(target: string): { command: string | null; fallbackTuneArg: string | null } {
  const trimmed = target.trim();
  if (!trimmed) return { command: null, fallbackTuneArg: null };
  if (/^disconnect$|^unlink$/i.test(trimmed)) {
    return { command: 'UnLink', fallbackTuneArg: null };
  }
  if (/^[^:\s]+:\d+$/.test(trimmed)) {
    return { command: null, fallbackTuneArg: trimmed };
  }
  // Search YSFHosts.txt for numeric ID or reflector name
  const hostFiles = ['/var/lib/mmdvm/YSFHosts.txt', '/var/lib/mmdvm/FCSRooms.txt'];
  const qLower = trimmed.toLowerCase();
  for (const file of hostFiles) {
    try {
      if (!fs.existsSync(file)) continue;
      const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
      for (const raw of lines) {
        const line = raw.trim();
        if (!line || line.startsWith('#')) continue;
        const parts = line.split(';');
        if (parts.length < 5) continue;
        const id = parts[0].trim();
        const name = parts[1].trim();
        const host = parts[3].trim();
        const port = parts[4].trim();
        if (id === trimmed || name.toLowerCase() === qLower) {
          if (host && /^\d+$/.test(port)) {
            return { command: `Link${id}`, fallbackTuneArg: `${host}:${port}` };
          }
          return { command: `Link${id}`, fallbackTuneArg: null };
        }
      }
    } catch {
      // Ignore
    }
  }
  if (/^\d{4,6}$/.test(trimmed)) {
    return { command: `Link${trimmed}`, fallbackTuneArg: null };
  }
  return { command: null, fallbackTuneArg: trimmed };
}

function sendLocalUdpString(port: number, payload: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const sock = dgram.createSocket('udp4');
    const buf = Buffer.from(payload, 'utf8');
    sock.send(buf, port, '127.0.0.1', (err) => {
      try {
        sock.close();
      } catch {
        // Ignore
      }
      if (err) reject(err);
      else resolve();
    });
  });
}

// ============================================================================
// Standalone Web pyUC Engine Factory
// ============================================================================

export function createWebPyucEngine(deps: WebPyucEngineDeps): {
  router: Router;
  getServiceGroupStatus: () => WebPyucServiceGroupStatus;
  enforceBootDisabled: () => Promise<void>;
  shutdown: () => void;
} {
  const router = express.Router();

  // ---- Isolated Service Group State (Strictly the 6 dedicated units) ----
  const unitStatuses = new Map<string, WebPyucServiceGroupUnitStatus>();
  for (const unit of WEB_PYUC_SERVICE_GROUP_UNITS) {
    const meta = WEB_PYUC_SERVICE_GROUP_META[unit];
    unitStatuses.set(unit, {
      unit,
      label: meta.label,
      shortLabel: meta.shortLabel,
      status: 'stopped',
      uptimeSec: 0,
      memoryMb: 0,
    });
  }

  let groupActive = false;
  let groupManagedByWatchdog = false;
  let groupStartedAtMs: number | null = null;
  let groupLastActivityMs: number | null = null;
  let groupLastActivityReason: string | null = null;
  let groupLastAutoStoppedAt: string | null = null;
  let groupLastStopReason: string | null = null;
  let groupTransitioning = false;
  let bootDisableApplied = false;
  let lastUnitRefreshMs = 0;
  let unitRefreshInFlight: Promise<void> | null = null;

  // ---- Direct Native USRP UDP Socket State ----
  let usrpSocket: dgram.Socket | null = null;
  let usrpBoundPort: number | null = null;
  let rxPacketCount = 0;
  let txPacketCount = 0;
  let usrpTxSeq = 1;

  // Deterministic RX state (driven ONLY by incoming USRP packets with keyup != 0 on our dedicated port)
  let rxActive = false;
  let rxLastPacketMs = 0;
  let rxStartedAtMs = 0;
  let rxLevelDb = -60;
  let rxWaveform = new Array<number>(48).fill(0);
  let rxMetaCallsign: string | null = null;
  let rxMetaDmrId: string | null = null;
  let rxMetaTalkgroup: string | null = null;
  let rxMetaSlot: 1 | 2 | null = null;

  // Deterministic TX state (driven ONLY by explicit browser operator PTT via POST /api/web-pyuc/tx)
  let txKeyed = false;
  let txStartedAtMs = 0;
  let txLevelDb = -60;
  let txWaveform = new Array<number>(48).fill(0);
  let txPcmQueue: Buffer[] = [];
  let txRemainder = Buffer.alloc(0);
  let txPacerTimer: ReturnType<typeof setInterval> | null = null;
  let txWatchdogTimer: ReturnType<typeof setTimeout> | null = null;

  // Background tune & BrandMeister status
  let tuneJobSeq = 0;
  let tunePhase: WebPyucTunePhase = 'idle';
  let tuneMessage = 'Ready';
  let bmStatus: WebPyucBmStatus = 'offline';
  let bmDetail = 'Service group stopped';

  // Standalone Last Heard cache (parsed from standalone MMDVM_Bridge log + live USRP RX)
  let lastHeardCache: HeardEntry[] = [];
  let lastHeardRefreshedMs = 0;
  const usrpLocalHeard: HeardEntry[] = [];

  // Connected SSE clients & raw PCM audio stream listeners
  const sseClients = new Set<Response>();
  const audioListeners = new Set<Response>();
  let lastBroadcastMs = 0;

  // ---- Config & Port Helpers ----
  function getPorts(): { clientRxPort: number; clientTxPort: number } {
    const cfg = deps.getConfig();
    const rx =
      Number.isInteger(cfg.usrpRxPort) && cfg.usrpRxPort >= 1024 && cfg.usrpRxPort <= 65535
        ? cfg.usrpRxPort
        : WEB_PYUC_USRP_RX_PORT;
    const tx =
      Number.isInteger(cfg.usrpTxPort) && cfg.usrpTxPort >= 1024 && cfg.usrpTxPort <= 65535
        ? cfg.usrpTxPort
        : WEB_PYUC_USRP_TX_PORT;
    return { clientRxPort: rx, clientTxPort: tx === rx ? rx + 1 : tx };
  }

  function recordActivity(reason: string) {
    if (deps.isDemoMode() || !groupActive || !groupManagedByWatchdog) return;
    groupLastActivityMs = Date.now();
    groupLastActivityReason = reason.slice(0, 120);
  }

  function resetTransceiverRuntimeState() {
    releaseOperatorPtt(false);
    rxActive = false;
    rxLastPacketMs = 0;
    rxStartedAtMs = 0;
    rxLevelDb = -60;
    rxWaveform = new Array<number>(48).fill(0);
    rxMetaCallsign = null;
    rxMetaDmrId = null;
    rxMetaTalkgroup = null;
    rxMetaSlot = null;
    txLevelDb = -60;
    txWaveform = new Array<number>(48).fill(0);
  }

  // ---- Native Node.js USRP UDP Socket Management ----
  function closeUsrpSocket() {
    if (usrpSocket) {
      try {
        usrpSocket.close();
      } catch {
        // Ignore
      }
      usrpSocket = null;
    }
    usrpBoundPort = null;
  }

  function ensureUsrpSocketBound(): boolean {
    const { clientRxPort } = getPorts();
    if (usrpSocket && usrpBoundPort === clientRxPort) return true;
    closeUsrpSocket();
    try {
      const sock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
      sock.on('error', (err) => {
        deps.appendLog('analog_bridge.service', 'WARN', `Web pyUC UDP :${clientRxPort} socket error: ${err.message}`);
        if (usrpSocket === sock) {
          closeUsrpSocket();
        }
      });
      sock.on('message', (msg) => {
        handleIncomingUsrpPacket(msg);
      });
      sock.bind(clientRxPort, '127.0.0.1', () => {
        usrpBoundPort = clientRxPort;
      });
      usrpSocket = sock;
      usrpBoundPort = clientRxPort;
      return true;
    } catch (err) {
      deps.appendLog('analog_bridge.service', 'WARN', `Web pyUC could not bind UDP 127.0.0.1:${clientRxPort}: ${(err as Error).message}`);
      closeUsrpSocket();
      return false;
    }
  }

  function recordUsrpHeardEntry(callsign: string, dmrId: string | null, talkgroup: string, durationSec: number) {
    const cfg = deps.getConfig();
    const resolvedMode: DigitalMode =
      cfg.activeMode === 'YSF' || cfg.activeMode === 'P25' || cfg.activeMode === 'NXDN' || cfg.activeMode === 'DSTAR'
        ? cfg.activeMode
        : 'DMR';
    const entry: HeardEntry = {
      id: `pyuc-usrp-${Date.now()}-${callsign}`,
      timestamp: new Date().toISOString(),
      callsign,
      dmrId: dmrId || '',
      operator: '',
      mode: resolvedMode,
      talkgroup,
      durationSec: Math.max(0.2, Number(durationSec.toFixed(1))),
      berPct: 0,
      lossPct: 0,
      bridgeId: 'web-pyuc',
      bridgeName: 'DVSwitch USRP Client (Web pyUC)',
    };
    usrpLocalHeard.unshift(entry);
    if (usrpLocalHeard.length > 40) usrpLocalHeard.length = 40;
  }

  function handleIncomingUsrpPacket(pkt: Buffer) {
    if (pkt.length < 32 || !pkt.subarray(0, 4).equals(USRP_MAGIC)) return;

    const keyupBe = pkt.readUInt32BE(12);
    const keyupLe = pkt.readUInt32LE(12);
    const keyup = keyupBe !== 0 || keyupLe !== 0;

    const ptypeBe = pkt.readUInt32BE(20);
    const ptypeLe = pkt.readUInt32LE(20);
    const ptype = ptypeBe <= 10 ? ptypeBe : ptypeLe;

    if (ptype === USRP_TYPE_TEXT) {
      const meta = parseUsrpTextMetadata(pkt);
      if (meta) {
        if (meta.callsign) rxMetaCallsign = meta.callsign;
        if (meta.dmrId) rxMetaDmrId = meta.dmrId;
        if (meta.talkgroup) rxMetaTalkgroup = meta.talkgroup;
        if (meta.slot) rxMetaSlot = meta.slot;
        broadcastSnapshot(false);
      }
      return;
    }

    if (ptype !== USRP_TYPE_VOICE && ptype !== USRP_TYPE_VOICE_ULAW) {
      return;
    }

    // Unkeyed packet -> end RX cleanly immediately (NEVER triggers TX!)
    if (!keyup) {
      if (rxActive) {
        const dur = rxStartedAtMs > 0 ? (Date.now() - rxStartedAtMs) / 1000 : 0;
        if (rxMetaCallsign && dur >= 0.4) {
          const cfg = deps.getConfig();
          recordUsrpHeardEntry(
            rxMetaCallsign,
            rxMetaDmrId,
            rxMetaTalkgroup || cfg.activeTalkgroupLabel || cfg.activeTalkgroup,
            dur
          );
        }
        rxActive = false;
        rxLevelDb = -60;
        rxWaveform = new Array<number>(48).fill(0);
        broadcastSnapshot(true);
      }
      return;
    }

    // Decode voice payload to 8kHz s16le PCM
    let pcm: Buffer;
    if (ptype === USRP_TYPE_VOICE) {
      const available = Math.min(USRP_FRAME_BYTES, pkt.length - 32);
      if (available < 16) return;
      pcm = pkt.subarray(32, 32 + available);
    } else {
      const ulawLen = Math.min(USRP_FRAME_SAMPLES, pkt.length - 32);
      if (ulawLen < 8) return;
      pcm = Buffer.allocUnsafe(ulawLen * 2);
      for (let i = 0; i < ulawLen; i++) {
        pcm.writeInt16LE(ULAW_DECODE_TABLE[pkt[32 + i]], i * 2);
      }
    }

    const now = Date.now();
    rxPacketCount += 1;
    if (!rxActive) {
      rxActive = true;
      rxStartedAtMs = now;
    }
    rxLastPacketMs = now;

    // Stream raw 8kHz s16le PCM directly to all browser audio listeners (unless operator is transmitting)
    if (!txKeyed && audioListeners.size > 0) {
      for (const listener of audioListeners) {
        if (!listener.writableEnded) {
          try {
            listener.write(pcm);
          } catch {
            audioListeners.delete(listener);
          }
        } else {
          audioListeners.delete(listener);
        }
      }
    }

    const { db, waveform } = computePcmMetrics(pcm);
    rxLevelDb = db;
    rxWaveform = waveform;
    recordActivity('Active Web pyUC USRP RX');
    broadcastSnapshot(false);
  }

  // ---- Direct Native USRP TX Pacing (Operator PTT ONLY) ----
  function sendRawUsrpPacket(pkt: Buffer) {
    if (!usrpSocket) ensureUsrpSocketBound();
    if (!usrpSocket) return;
    const { clientTxPort } = getPorts();
    usrpSocket.send(pkt, clientTxPort, '127.0.0.1', () => {
      txPacketCount += 1;
    });
  }

  function startOperatorPttIfNeeded() {
    if (txKeyed) return;
    ensureUsrpSocketBound();
    txKeyed = true;
    txStartedAtMs = Date.now();
    txPcmQueue = [];
    txRemainder = Buffer.alloc(0);

    const station = deps.getStation();
    const cfg = deps.getConfig();
    const callsign = (cfg.callsignOverride || station.callsign || 'N0CALL').toUpperCase();
    const dmrIdNum = Number(resolveWebPyucDmrId(station, cfg).replace(/\D/g, '')) || 0;
    const tgNum = Number((cfg.activeTalkgroup || '91').replace(/\D/g, '')) || 91;

    // Send USRP_TYPE_TEXT operator identification header right on PTT key-down
    sendRawUsrpPacket(buildUsrpTextPacket(usrpTxSeq++, callsign, dmrIdNum, tgNum, cfg.dmrTimeslot));

    if (txPacerTimer) clearInterval(txPacerTimer);
    txPacerTimer = setInterval(() => {
      if (!txKeyed) return;
      const frame = txPcmQueue.shift() ?? Buffer.alloc(USRP_FRAME_BYTES);
      const { db, waveform } = computePcmMetrics(frame);
      txLevelDb = db;
      txWaveform = waveform;
      sendRawUsrpPacket(buildUsrpVoicePacket(usrpTxSeq++, true, tgNum, frame));
      broadcastSnapshot(false);
    }, 20);

    recordActivity('Web pyUC operator PTT');
    broadcastSnapshot(true);
  }

  function enqueueOperatorPcm(rawPcm: Buffer) {
    if (rawPcm.length === 0) return;
    const combined = txRemainder.length > 0 ? Buffer.concat([txRemainder, rawPcm]) : rawPcm;
    let offset = 0;
    while (offset + USRP_FRAME_BYTES <= combined.length) {
      txPcmQueue.push(Buffer.from(combined.subarray(offset, offset + USRP_FRAME_BYTES)));
      offset += USRP_FRAME_BYTES;
    }
    txRemainder = offset < combined.length ? Buffer.from(combined.subarray(offset)) : Buffer.alloc(0);
    // Cap queue at ~400ms (20 frames) to stay low-latency
    if (txPcmQueue.length > 20) {
      txPcmQueue.splice(0, txPcmQueue.length - 20);
    }
  }

  function releaseOperatorPtt(sendUnkeyFrames = true) {
    if (txWatchdogTimer) {
      clearTimeout(txWatchdogTimer);
      txWatchdogTimer = null;
    }
    if (txPacerTimer) {
      clearInterval(txPacerTimer);
      txPacerTimer = null;
    }
    const wasKeyed = txKeyed;
    txKeyed = false;
    txPcmQueue = [];
    txRemainder = Buffer.alloc(0);
    txLevelDb = -60;
    txWaveform = new Array<number>(48).fill(0);

    if (wasKeyed && sendUnkeyFrames) {
      const cfg = deps.getConfig();
      const tgNum = Number((cfg.activeTalkgroup || '91').replace(/\D/g, '')) || 91;
      const silence = Buffer.alloc(USRP_FRAME_BYTES);
      // Send 3 clean unkey frames (keyup = 0) so Analog_Bridge drops PTT promptly
      for (let i = 0; i < 3; i++) {
        sendRawUsrpPacket(buildUsrpVoicePacket(usrpTxSeq++, false, tgNum, silence));
      }
      broadcastSnapshot(true);
    }
  }

  /**
   * Sends a 1.2s low-level (-60 dBFS, 400 Hz in-band comfort tone) USRP voice burst directly
   * to Analog_Bridge so BrandMeister registers (or unlinks on TG 4000) a dynamic DMR talkgroup.
   * Intentionally does NOT flip `txKeyed`, so the operator UI stays in Standby while linking.
   */
  async function sendDmrActivationPulse(targetTg: string, isCancelled: () => boolean): Promise<void> {
    if (!ensureUsrpSocketBound()) return;
    const station = deps.getStation();
    const cfg = deps.getConfig();
    const callsign = (cfg.callsignOverride || station.callsign || 'N0CALL').toUpperCase();
    const dmrIdNum = Number(resolveWebPyucDmrId(station, cfg).replace(/\D/g, '')) || 0;
    const tgNum = Number(targetTg.replace(/\D/g, '')) || 4000;
    const silence = Buffer.alloc(USRP_FRAME_BYTES);

    if (dmrIdNum > 0) {
      sendRawUsrpPacket(buildUsrpTextPacket(usrpTxSeq++, callsign, dmrIdNum, tgNum, cfg.dmrTimeslot));
    }
    // 60 frames (1200ms) with subtle -60 dBFS 400 Hz in-band tone so voice bandpass + md380-emu
    // encode valid AMBE frames and MMDVM_Bridge transmits a full DMR Group Call header + terminator.
    for (let i = 0; i < 60; i++) {
      if (isCancelled() || txKeyed) return;
      const frame = Buffer.alloc(USRP_FRAME_BYTES);
      const baseSample = i * USRP_FRAME_SAMPLES;
      for (let s = 0; s < USRP_FRAME_SAMPLES; s++) {
        const sample = Math.round(Math.sin((2 * Math.PI * 400 * (baseSample + s)) / 8000) * 32);
        frame.writeInt16LE(sample, s * 2);
      }
      sendRawUsrpPacket(buildUsrpVoicePacket(usrpTxSeq++, true, 0, frame));
      await new Promise((r) => setTimeout(r, 20));
    }
    for (let i = 0; i < 5; i++) {
      sendRawUsrpPacket(buildUsrpVoicePacket(usrpTxSeq++, false, 0, silence));
      await new Promise((r) => setTimeout(r, 20));
    }
  }

  // ---- Standalone MMDVM_Bridge Log Inspection (BrandMeister status + Last Heard) ----
  function readLatestStandaloneMmdvmLogTail(maxBytes = 32768): string {
    const todayUtc = new Date().toISOString().slice(0, 10);
    const yesterdayUtc = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
    const mmdvmLogDir = deps.getMmdvmLogDir();
    const candidates = Array.from(
      new Set([
        path.join(mmdvmLogDir, `MMDVM_Bridge-${todayUtc}.log`),
        `/var/log/mmdvm/MMDVM_Bridge-${todayUtc}.log`,
        path.join(mmdvmLogDir, `MMDVM_Bridge-${yesterdayUtc}.log`),
        `/var/log/mmdvm/MMDVM_Bridge-${yesterdayUtc}.log`,
        '/var/log/mmdvm/MMDVM_Bridge.log',
      ])
    );
    for (const filePath of candidates) {
      try {
        if (!fs.existsSync(filePath)) continue;
        const st = fs.statSync(filePath);
        if (st.size === 0) continue;
        const len = Math.min(st.size, maxBytes);
        const fd = fs.openSync(filePath, 'r');
        try {
          const buf = Buffer.alloc(len);
          fs.readSync(fd, buf, 0, len, Math.max(0, st.size - len));
          return buf.toString('utf8');
        } finally {
          fs.closeSync(fd);
        }
      } catch {
        // Try next file
      }
    }
    return '';
  }

  function refreshBrandMeisterStatusFromLog(): { status: WebPyucBmStatus; detail: string } {
    if (!deps.isLiveHost()) {
      bmStatus = groupActive ? 'connected' : 'offline';
      bmDetail = groupActive
        ? `Workbench preview · ${deps.getConfig().dmrMasterAddress}`
        : 'Service group stopped';
      return { status: bmStatus, detail: bmDetail };
    }

    const mmdvmSvc = unitStatuses.get('mmdvm_bridge.service');
    if (!mmdvmSvc || (mmdvmSvc.status !== 'running' && mmdvmSvc.status !== 'restarting')) {
      bmStatus = 'offline';
      bmDetail = 'mmdvm_bridge.service stopped';
      return { status: bmStatus, detail: bmDetail };
    }

    const raw = readLatestStandaloneMmdvmLogTail(32768);
    if (!raw) {
      bmStatus = 'connecting';
      bmDetail = 'Waiting for MMDVM_Bridge log...';
      return { status: bmStatus, detail: bmDetail };
    }

    const lines = raw.split(/\r?\n/);
    let startIdx = 0;
    for (let i = lines.length - 1; i >= 0; i--) {
      if (/Opening DMR Network|MMDVM_Bridge-\d|Starting MMDVM_Bridge/i.test(lines[i])) {
        startIdx = i;
        break;
      }
    }

    let nextStatus: WebPyucBmStatus = 'connecting';
    let nextDetail = `Connecting to ${deps.getConfig().dmrMasterAddress}...`;
    for (let i = startIdx; i < lines.length; i++) {
      const line = lines[i];
      if (/Logged into the master successfully/i.test(line)) {
        nextStatus = 'connected';
        nextDetail = `Connected to ${deps.getConfig().dmrMasterAddress}`;
      } else if (/Login to the master has failed/i.test(line)) {
        nextStatus = 'auth_failed';
        nextDetail = 'BrandMeister login failed — check Hotspot Password & unique BrandMeister SSID';
      } else if (/Closing DMR Network/i.test(line)) {
        nextStatus = 'offline';
        nextDetail = 'DMR Network closed';
      }
    }

    bmStatus = nextStatus;
    bmDetail = nextDetail;
    return { status: bmStatus, detail: bmDetail };
  }

  function hasDmrTxCompletedSince(sinceMs: number, targetTg: string): boolean {
    const raw = readLatestStandaloneMmdvmLogTail(24576);
    if (!raw) return false;
    const numericTg = targetTg.replace(/\D/g, '');
    const threshold = sinceMs - 2500;
    let sawBegin = false;
    let sawOff = false;
    for (const line of raw.split(/\r?\n/)) {
      const ts = parseMmdvmTimestampMs(line);
      if (ts === null || ts < threshold) continue;
      if (
        /DMR,\s*Begin\s+TX:/i.test(line) &&
        (!numericTg || new RegExp(`\\bdst\\s*=\\s*${numericTg}\\b`).test(line))
      ) {
        sawBegin = true;
      }
      if (/DMR,\s*TX\s+state\s*=\s*OFF/i.test(line) && sawBegin) {
        sawOff = true;
      }
    }
    return sawBegin && sawOff;
  }

  function refreshStandaloneLastHeard(force = false): HeardEntry[] {
    const now = Date.now();
    if (!force && now - lastHeardRefreshedMs < 1500) {
      return lastHeardCache;
    }
    lastHeardRefreshedMs = now;

    let parsedEntries: HeardEntry[] = [];
    let activeLogStream: {
      callsign: string;
      dmrId: string;
      operator: string;
      mode: DigitalMode;
      talkgroup: string;
      slot: 1 | 2;
      startedAtMs: number;
    } | null = null;

    if (deps.isLiveHost()) {
      try {
        const parsed = parseMmdvmLogDirectory(deps.getMmdvmLogDir(), [], deps.getStation());
        // Keep ONLY standalone Web pyUC MMDVM_Bridge entries (never mix in cross-mode @<slug> bridges)
        parsedEntries = parsed.heard.filter((e) => e.bridgeId === 'web-pyuc');
        const live = parsed.activeStreams.get('web-pyuc');
        if (live) {
          activeLogStream = live;
          // Backfill USRP RX metadata from live MMDVM_Bridge log if USRP_TYPE_TEXT hasn't arrived yet
          if (rxActive && !rxMetaCallsign && live.callsign) {
            rxMetaCallsign = live.callsign;
            if (live.dmrId && live.dmrId !== '—') rxMetaDmrId = live.dmrId;
            if (live.talkgroup) rxMetaTalkgroup = live.talkgroup;
            rxMetaSlot = live.slot;
          }
        }
      } catch {
        // Non-fatal
      }
    }

    // Merge direct USRP RX heard entries (deduped within 6s by callsign)
    const merged: HeardEntry[] = [...parsedEntries];
    for (const u of usrpLocalHeard) {
      const uTs = Date.parse(u.timestamp);
      const dup = merged.some(
        (m) =>
          m.callsign === u.callsign &&
          Math.abs(Date.parse(m.timestamp) - uTs) < 6_000
      );
      if (!dup) merged.push(u);
    }

    // Surface an in-progress live QSO immediately at the top of Last Heard
    if (activeLogStream) {
      const liveDur = Math.max(0.1, Number(((now - activeLogStream.startedAtMs) / 1000).toFixed(1)));
      const liveEntry: HeardEntry = {
        id: `usrp-live-mmdvm-${activeLogStream.startedAtMs}-${activeLogStream.callsign}`,
        timestamp: new Date(activeLogStream.startedAtMs).toISOString(),
        bridgeId: 'web-pyuc',
        bridgeName: `Web pyUC (${activeLogStream.mode})`,
        mode: activeLogStream.mode,
        callsign: activeLogStream.callsign,
        dmrId: activeLogStream.dmrId,
        operator: activeLogStream.operator,
        talkgroup: activeLogStream.talkgroup,
        durationSec: liveDur,
        lossPct: 0,
        berPct: 0,
      };
      const dupLive = merged.some(
        (m) =>
          m.callsign === liveEntry.callsign &&
          Math.abs(Date.parse(m.timestamp) - activeLogStream!.startedAtMs) < 3_000
      );
      if (!dupLive) merged.unshift(liveEntry);
    } else if (rxActive && rxMetaCallsign) {
      const cfg = deps.getConfig();
      const mode: DigitalMode =
        cfg.activeMode === 'YSF' || cfg.activeMode === 'P25' || cfg.activeMode === 'NXDN' || cfg.activeMode === 'DSTAR'
          ? cfg.activeMode
          : 'DMR';
      const liveDur = rxStartedAtMs > 0 ? Math.max(0.1, Number(((now - rxStartedAtMs) / 1000).toFixed(1))) : 0.1;
      merged.unshift({
        id: `usrp-live-udp-${rxStartedAtMs || now}-${rxMetaCallsign}`,
        timestamp: new Date(rxStartedAtMs || now).toISOString(),
        bridgeId: 'web-pyuc',
        bridgeName: `Web pyUC (${mode})`,
        mode,
        callsign: rxMetaCallsign,
        dmrId: rxMetaDmrId || '—',
        operator: '',
        talkgroup: rxMetaTalkgroup || cfg.activeTalkgroupLabel || cfg.activeTalkgroup,
        durationSec: liveDur,
        lossPct: 0,
        berPct: 0,
      });
    }

    merged.sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp));
    lastHeardCache = merged.slice(0, 60);
    return lastHeardCache;
  }

  // ---- Strictly Scoped 6-Unit Systemd Management ----
  async function enforceBootDisabled(): Promise<void> {
    if (!deps.isLiveHost()) return;
    try {
      const staleMd380DropIn = '/etc/systemd/system/md380-emu@web_pyuc.service.d/10-dvswitch-web-pyuc.conf';
      if (fs.existsSync(staleMd380DropIn)) {
        fs.unlinkSync(staleMd380DropIn);
        await execFileAsync('systemctl', ['daemon-reload'], { timeout: 10_000 }).catch(() => undefined);
      }
      await execFileAsync('systemctl', ['disable', ...WEB_PYUC_SERVICE_GROUP_UNITS], { timeout: 10_000 }).catch(
        () => undefined
      );
      bootDisableApplied = true;
    } catch {
      // Non-fatal
    }
  }

  async function refreshUnitStatuses(force = false): Promise<void> {
    if (!deps.isLiveHost()) return;
    const now = Date.now();
    if (!force && now - lastUnitRefreshMs < 2000) return;
    if (unitRefreshInFlight) {
      await unitRefreshInFlight;
      return;
    }
    unitRefreshInFlight = (async () => {
      try {
        const { stdout } = await execFileAsync(
          'systemctl',
          [
            'show',
            '--property=Id,LoadState,ActiveState,SubState,MainPID,MemoryCurrent,ActiveEnterTimestampMonotonic',
            ...WEB_PYUC_SERVICE_GROUP_UNITS,
          ],
          { timeout: 4000 }
        );
        const blocks = stdout.trim().split(/\n\n+/);
        const monoNowSec = os.uptime();
        for (const block of blocks) {
          const props = new Map<string, string>();
          for (const line of block.split('\n')) {
            const idx = line.indexOf('=');
            if (idx > 0) props.set(line.slice(0, idx), line.slice(idx + 1));
          }
          const id = props.get('Id');
          if (!id || !unitStatuses.has(id)) continue;
          const prev = unitStatuses.get(id)!;
          const loadState = props.get('LoadState') ?? '';
          const subState = props.get('SubState') ?? '';
          const activeState = props.get('ActiveState') ?? 'inactive';
          const pid = Number(props.get('MainPID') ?? 0);
          const validPid = Number.isFinite(pid) && pid > 0 ? pid : undefined;

          let status: ServiceStatus = 'stopped';
          let memoryMb = 0;
          let uptimeSec = 0;

          if (
            (activeState === 'active' && subState !== 'exited' && subState !== 'dead') ||
            activeState === 'reloading'
          ) {
            status = 'running';
            const memBytes = Number(props.get('MemoryCurrent') ?? 0);
            memoryMb =
              Number.isFinite(memBytes) && memBytes > 0 && memBytes < 1e14
                ? Number((memBytes / (1024 * 1024)).toFixed(1))
                : 0;
            const enterUsec = Number(props.get('ActiveEnterTimestampMonotonic') ?? 0);
            uptimeSec =
              Number.isFinite(enterUsec) && enterUsec > 0
                ? Math.max(1, Math.floor(monoNowSec - enterUsec / 1_000_000))
                : 0;
          } else if (
            activeState === 'failed' ||
            (activeState === 'activating' && subState === 'auto-restart')
          ) {
            status = 'error';
          } else if (activeState === 'activating') {
            status = 'restarting';
          }

          unitStatuses.set(id, {
            ...prev,
            status,
            loadState: loadState || undefined,
            pid: status === 'running' || status === 'restarting' ? validPid : undefined,
            memoryMb,
            uptimeSec,
          });
        }
        lastUnitRefreshMs = Date.now();
        if (deps.onServicesUpdated) {
          deps.onServicesUpdated(Array.from(unitStatuses.values()));
        }
      } catch {
        // Ignore transient systemctl errors
      } finally {
        unitRefreshInFlight = null;
      }
    })();
    await unitRefreshInFlight;
  }

  function getServiceGroupStatus(): WebPyucServiceGroupStatus {
    const units = WEB_PYUC_SERVICE_GROUP_UNITS.map((u) => unitStatuses.get(u)!);
    const installedUnits = units.filter((u) => u.loadState !== 'not-found');
    const runningCount = installedUnits.filter((u) => u.status === 'running').length;
    const isRunning = groupActive || runningCount > 0;

    if (runningCount === 0 && groupActive && !groupTransitioning) {
      groupActive = false;
      groupManagedByWatchdog = false;
      groupStartedAtMs = null;
      groupLastActivityMs = null;
    }

    const remainingSec =
      groupManagedByWatchdog && groupActive && groupLastActivityMs !== null
        ? Math.max(
            0,
            Math.ceil((groupLastActivityMs + WEB_PYUC_INACTIVITY_TIMEOUT_SEC * 1000 - Date.now()) / 1000)
          )
        : null;

    const { clientRxPort, clientTxPort } = getPorts();
    return {
      targetUnit: WEB_PYUC_TARGET_UNIT,
      aslNodeNumber: 'direct',
      aslNodeConfigured: true,
      aslUsrpTxPort: clientTxPort,
      aslUsrpRxPort: clientRxPort,
      active: isRunning,
      runningCount,
      totalCount: WEB_PYUC_SERVICE_GROUP_UNITS.length,
      installedCount: installedUnits.length,
      timeoutSec: WEB_PYUC_INACTIVITY_TIMEOUT_SEC,
      remainingSec,
      lastActivityAt: groupLastActivityMs ? new Date(groupLastActivityMs).toISOString() : null,
      lastActivityReason: groupLastActivityReason,
      startedAt: groupStartedAtMs ? new Date(groupStartedAtMs).toISOString() : null,
      lastAutoStoppedAt: groupLastAutoStoppedAt,
      lastStopReason: groupLastStopReason,
      units,
    };
  }

  async function provisionStandaloneConfigs(): Promise<{
    writtenFiles: string[];
    changedUnits: Set<string>;
    warnings: string[];
  }> {
    const writtenFiles: string[] = [];
    const changedUnits = new Set<string>();
    const warnings: string[] = [];
    const cfg = deps.getConfig();
    const station = deps.getStation();
    const bridges = deps.getBridges();

    if (deps.isLiveHost()) {
      let systemdChanged = false;
      const targetContent = generateWebPyucTargetUnit(cfg);
      if (writeFileIfChanged('/etc/systemd/system', WEB_PYUC_TARGET_UNIT, targetContent, writtenFiles, warnings)) {
        systemdChanged = true;
      }

      // Clean up legacy md380-emu@web_pyuc drop-in if left over from earlier versions
      try {
        const stale = '/etc/systemd/system/md380-emu@web_pyuc.service.d/10-dvswitch-web-pyuc.conf';
        if (fs.existsSync(stale)) {
          fs.unlinkSync(stale);
          systemdChanged = true;
        }
      } catch {
        // Non-fatal
      }

      for (const unit of WEB_PYUC_SERVICE_GROUP_UNITS) {
        if (
          writeFileIfChanged(
            `/etc/systemd/system/${unit}.d`,
            '10-dvswitch-web-pyuc.conf',
            generateWebPyucMemberDropIn(unit),
            writtenFiles,
            warnings
          )
        ) {
          systemdChanged = true;
        }
      }

      if (fs.existsSync('/opt/Analog_Bridge')) {
        if (
          writeFileIfChanged(
            '/opt/Analog_Bridge',
            'Analog_Bridge.ini',
            generateWebPyucAnalogBridgeIni(station, cfg, bridges),
            writtenFiles,
            warnings
          )
        ) {
          changedUnits.add('analog_bridge.service');
        }
      }

      if (fs.existsSync('/opt/MMDVM_Bridge')) {
        if (
          writeFileIfChanged(
            '/opt/MMDVM_Bridge',
            'MMDVM_Bridge.ini',
            generateMmdvmBridgeIni(station, bridges, cfg),
            writtenFiles,
            warnings
          )
        ) {
          changedUnits.add('mmdvm_bridge.service');
        }
        if (
          writeFileIfChanged(
            '/opt/MMDVM_Bridge',
            'DVSwitch.ini',
            generateDvswitchIni(bridges, station, cfg),
            writtenFiles,
            warnings
          )
        ) {
          changedUnits.add('mmdvm_bridge.service');
        }
      }

      if (fs.existsSync('/opt/YSFGateway')) {
        if (
          writeFileIfChanged(
            '/opt/YSFGateway',
            'YSFGateway.ini',
            generateYsfGatewayIni(station, bridges),
            writtenFiles,
            warnings
          )
        ) {
          changedUnits.add('ysfgateway.service');
        }
      }

      if (fs.existsSync('/opt/P25Gateway')) {
        if (
          writeFileIfChanged(
            '/opt/P25Gateway',
            'P25Gateway.ini',
            generateP25GatewayIni(station, bridges),
            writtenFiles,
            warnings
          )
        ) {
          changedUnits.add('p25gateway.service');
        }
      }

      if (fs.existsSync('/opt/NXDNGateway')) {
        if (
          writeFileIfChanged(
            '/opt/NXDNGateway',
            'NXDNGateway.ini',
            generateNxdnGatewayIni(station, bridges),
            writtenFiles,
            warnings
          )
        ) {
          changedUnits.add('nxdngateway.service');
        }
      }

      if (systemdChanged) {
        await execFileAsync('systemctl', ['daemon-reload'], { timeout: 10_000 }).catch((err) =>
          warnings.push(`systemctl daemon-reload: ${(err as Error).message}`)
        );
      }

      // Always keep all 6 dedicated units disabled at boot by default
      if (systemdChanged || !bootDisableApplied) {
        await execFileAsync('systemctl', ['disable', ...WEB_PYUC_SERVICE_GROUP_UNITS], { timeout: 10_000 }).catch(
          () => undefined
        );
        bootDisableApplied = true;
      }
    } else {
      // Workbench dry-run staging
      const dir = deps.getDeployedConfigDir();
      writeFileIfChanged(
        dir,
        'WebPyuc_Analog_Bridge.ini',
        generateWebPyucAnalogBridgeIni(station, cfg, bridges),
        writtenFiles,
        warnings
      );
    }

    return { writtenFiles, changedUnits, warnings };
  }

  async function startServiceGroup(
    requestedBy = 'Web pyUC',
    options?: { resetToDmrUnlink?: boolean }
  ): Promise<{
    status: WebPyucServiceGroupStatus;
    startedUnits: string[];
    skippedUnits: string[];
    warnings: string[];
  }> {
    groupTransitioning = true;
    const startedUnits: string[] = [];
    const skippedUnits: string[] = [];
    const warnings: string[] = [];
    try {
      // Default startup state: DMR -> Unlink (disconnected) so it never auto-connects on startup
      if (options?.resetToDmrUnlink) {
        const current = deps.getConfig();
        deps.setConfig({
          ...current,
          activeMode: 'DMR',
          activeTalkgroup: '4000',
          activeTalkgroupLabel: 'Unlinked (TG 4000)',
        });
      }

      // Guarantee clean Standby state before starting services
      resetTransceiverRuntimeState();
      tunePhase = 'starting';
      tuneMessage = 'Starting 6 dedicated Web pyUC services...';
      broadcastSnapshot(true);

      const prov = await provisionStandaloneConfigs();
      warnings.push(...prov.warnings);

      if (deps.isLiveHost()) {
        // Bind our native USRP UDP listener BEFORE starting Analog_Bridge so we never miss initial metadata
        ensureUsrpSocketBound();
        await refreshUnitStatuses(true);

        const failedToReset: string[] = [];
        const unitsToStart: string[] = [];
        const unitsToRestart: string[] = [];

        // Strictly ONLY the 6 dedicated units — never touch @<slug> cross-mode instances or unrelated services
        for (const unit of WEB_PYUC_START_ORDER) {
          const svc = unitStatuses.get(unit);
          if (svc?.loadState === 'not-found') {
            skippedUnits.push(unit);
            continue;
          }
          if (svc?.status === 'error') {
            failedToReset.push(unit);
          }
          const isRunning = svc?.status === 'running';
          const needsRestart = isRunning && prov.changedUnits.has(unit);
          if (needsRestart) unitsToRestart.push(unit);
          else if (!isRunning) unitsToStart.push(unit);
          startedUnits.push(unit);
        }

        if (failedToReset.length > 0) {
          await execFileAsync('systemctl', ['reset-failed', ...failedToReset], { timeout: 4_000 }).catch(
            () => undefined
          );
        }

        await Promise.all([
          unitsToStart.length > 0
            ? execFileAsync('systemctl', ['start', '--no-block', ...unitsToStart], { timeout: 5_000 }).catch(
                (err) => warnings.push(`systemctl start: ${(err as Error).message}`)
              )
            : Promise.resolve(),
          unitsToRestart.length > 0
            ? execFileAsync('systemctl', ['restart', '--no-block', ...unitsToRestart], { timeout: 5_000 }).catch(
                (err) => warnings.push(`systemctl restart: ${(err as Error).message}`)
              )
            : Promise.resolve(),
        ]);

        await new Promise((r) => setTimeout(r, 350));
        await refreshUnitStatuses(true);
      } else {
        for (const unit of WEB_PYUC_START_ORDER) {
          const prev = unitStatuses.get(unit)!;
          unitStatuses.set(unit, {
            ...prev,
            status: 'running',
            pid: prev.pid ?? 5100 + Math.floor(Math.random() * 600),
            memoryMb: prev.memoryMb || 16.4,
            uptimeSec: Math.max(1, prev.uptimeSec || 1),
          });
          startedUnits.push(unit);
        }
        if (deps.onServicesUpdated) {
          deps.onServicesUpdated(Array.from(unitStatuses.values()));
        }
      }

      const now = Date.now();
      groupActive = true;
      groupManagedByWatchdog = true;
      groupStartedAtMs = now;
      groupLastActivityMs = now;
      groupLastActivityReason = `Started by ${requestedBy}`;
      groupLastStopReason = null;

      // Keep transceiver cleanly in Standby (never TX Active) on startup
      resetTransceiverRuntimeState();
      refreshBrandMeisterStatusFromLog();
      tunePhase = 'idle';
      tuneMessage = options?.resetToDmrUnlink
        ? 'Service group active · DMR Unlinked (Standby)'
        : 'Service group active · Standby';
      broadcastSnapshot(true);

      deps.appendLog(
        'analog_reflector.service',
        'INFO',
        `Started Web pyUC Service Group (6 units): ${startedUnits.join(', ') || 'none'}`
      );
      return {
        status: getServiceGroupStatus(),
        startedUnits,
        skippedUnits,
        warnings,
      };
    } finally {
      groupTransitioning = false;
    }
  }

  async function stopServiceGroup(
    reason = 'Stopped by operator',
    isAutoStop = false
  ): Promise<{
    status: WebPyucServiceGroupStatus;
    stoppedUnits: string[];
    warnings: string[];
  }> {
    groupTransitioning = true;
    tuneJobSeq += 1; // Cancel any pending tune job
    const stoppedUnits: string[] = [];
    const warnings: string[] = [];
    try {
      resetTransceiverRuntimeState();
      if (deps.isLiveHost()) {
        await refreshUnitStatuses(true);
        // Strictly ONLY the installed subset of the 6 dedicated units
        const installedUnitsToStop = WEB_PYUC_STOP_ORDER.filter((unit) => {
          const svc = unitStatuses.get(unit);
          return svc?.loadState !== 'not-found';
        });
        if (installedUnitsToStop.length > 0) {
          try {
            await execFileAsync('systemctl', ['stop', '--no-block', ...installedUnitsToStop], { timeout: 6_000 });
            stoppedUnits.push(...installedUnitsToStop);
          } catch {
            await Promise.all(
              installedUnitsToStop.map(async (unit) => {
                try {
                  await execFileAsync('systemctl', ['stop', '--no-block', unit], { timeout: 4_000 });
                  stoppedUnits.push(unit);
                } catch (err) {
                  const msg = (err as Error).message || '';
                  if (!/not loaded|not found/i.test(msg)) {
                    warnings.push(`${unit}: ${msg}`);
                  }
                }
              })
            );
          }
          // Poll up to 1.2s for prompt confirmation without hanging
          for (let i = 0; i < 4; i++) {
            await new Promise((r) => setTimeout(r, 300));
            await refreshUnitStatuses(true);
            const anyRunning = installedUnitsToStop.some((unit) => {
              const svc = unitStatuses.get(unit);
              return svc && (svc.status === 'running' || svc.status === 'restarting');
            });
            if (!anyRunning) break;
          }
        }
        closeUsrpSocket();
      } else {
        for (const unit of WEB_PYUC_STOP_ORDER) {
          const prev = unitStatuses.get(unit)!;
          unitStatuses.set(unit, {
            ...prev,
            status: 'stopped',
            pid: undefined,
            memoryMb: 0,
            uptimeSec: 0,
          });
          stoppedUnits.push(unit);
        }
        if (deps.onServicesUpdated) {
          deps.onServicesUpdated(Array.from(unitStatuses.values()));
        }
      }

      groupActive = false;
      groupManagedByWatchdog = false;
      groupStartedAtMs = null;
      groupLastActivityMs = null;
      groupLastActivityReason = null;
      groupLastStopReason = reason;
      if (isAutoStop) {
        groupLastAutoStoppedAt = new Date().toISOString();
      }
      bmStatus = 'offline';
      bmDetail = 'Service group stopped';
      tunePhase = 'idle';
      tuneMessage = 'Service group stopped';
      broadcastSnapshot(true);

      deps.appendLog('analog_reflector.service', 'INFO', `Stopped Web pyUC Service Group (6 units): ${reason}`);
      return {
        status: getServiceGroupStatus(),
        stoppedUnits,
        warnings,
      };
    } finally {
      groupTransitioning = false;
    }
  }

  // ---- Locate standalone Analog_Bridge /tmp/ABInfo_*.json ----
  function findStandaloneAbInfoFile(): string | null {
    const { clientRxPort, clientTxPort } = getPorts();
    const pyucPorts = getWebPyucStackPorts(deps.getBridges());
    const directCandidates = [
      `/tmp/ABInfo_${clientRxPort}.json`,
      `/tmp/ABInfo_${clientTxPort}.json`,
      `/tmp/ABInfo_${pyucPorts.dmr.tlvRx}.json`,
      `/tmp/ABInfo_${pyucPorts.dmr.tlvTx}.json`,
    ];
    for (const c of directCandidates) {
      if (fs.existsSync(c)) return c;
    }
    try {
      const files = fs.readdirSync('/tmp').filter((f) => /^ABInfo_.*\.json$/i.test(f));
      for (const f of files) {
        const full = path.join('/tmp', f);
        try {
          const parsed = JSON.parse(fs.readFileSync(full, 'utf8')) as {
            usrp?: { tx_port?: number | string; rx_port?: number | string };
            tlv?: { tx_port?: number | string; rx_port?: number | string };
          };
          const uTx = Number(parsed?.usrp?.tx_port);
          const uRx = Number(parsed?.usrp?.rx_port);
          if (uTx === clientRxPort || uRx === clientTxPort) {
            return full;
          }
        } catch {
          // Ignore
        }
      }
    } catch {
      // Ignore
    }
    return null;
  }

  // ---- Single-Flight Cancellable Digital Tune + BrandMeister Activation ----
  async function runDigitalTuneJob(
    seq: number,
    mode: WebPyucDigitalMode,
    targetTg: string,
    modeOnly: boolean
  ): Promise<void> {
    const isCancelled = () => seq !== tuneJobSeq;
    const dvswitchBin = findDvswitchScript();
    const pyucPorts = getWebPyucStackPorts(deps.getBridges());

    // 1. Wait up to 8s for standalone Analog_Bridge to publish /tmp/ABInfo_*.json
    tunePhase = 'starting';
    tuneMessage = 'Waiting for Analog_Bridge...';
    broadcastSnapshot(true);

    let abInfo = findStandaloneAbInfoFile();
    if (!abInfo) {
      const deadline = Date.now() + 8_000;
      while (!abInfo && Date.now() < deadline) {
        if (isCancelled()) return;
        await new Promise((r) => setTimeout(r, 200));
        abInfo = findStandaloneAbInfoFile();
      }
    }
    if (isCancelled()) return;

    if (!dvswitchBin || !abInfo) {
      tunePhase = 'error';
      tuneMessage = !dvswitchBin
        ? 'dvswitch.sh not found in /opt/MMDVM_Bridge'
        : 'Analog_Bridge did not publish ABInfo — verify analog_bridge.service is running';
      broadcastSnapshot(true);
      return;
    }

    const env: NodeJS.ProcessEnv = {
      ...process.env,
      ABINFO: abInfo,
      DVSWITCH: '/opt/MMDVM_Bridge/DVSwitch.ini',
    };

    // 2. Switch Analog_Bridge AMBE mode if needed
    let currentAbMode = '';
    try {
      const parsed = JSON.parse(fs.readFileSync(abInfo, 'utf8')) as { tlv?: { ambe_mode?: string } };
      currentAbMode = String(parsed?.tlv?.ambe_mode || '').toUpperCase();
    } catch {
      // Ignore
    }
    if (!currentAbMode || !currentAbMode.startsWith(mode)) {
      try {
        await execFileAsync(dvswitchBin, ['mode', mode], { env, timeout: 4000 });
        deps.appendLog('analog_bridge.service', 'INFO', `Web pyUC switched Analog_Bridge mode -> ${mode}`);
      } catch (err) {
        deps.appendLog('analog_bridge.service', 'WARN', `Web pyUC mode switch ${mode} failed: ${(err as Error).message}`);
      }
    }
    if (isCancelled()) return;
    if (modeOnly) {
      tunePhase = 'linked';
      tuneMessage = `Mode set to ${mode}`;
      broadcastSnapshot(true);
      return;
    }

    // 3. For DMR: wait for BrandMeister login before sending TG activation
    if (mode === 'DMR' && /^\d+$/.test(targetTg)) {
      let bm = refreshBrandMeisterStatusFromLog();
      if (bm.status !== 'connected' && bm.status !== 'auth_failed') {
        tunePhase = 'connecting_bm';
        tuneMessage = `Waiting for BrandMeister login (${deps.getConfig().dmrMasterAddress})...`;
        broadcastSnapshot(true);

        const bmDeadline = Date.now() + 25_000;
        while (Date.now() < bmDeadline) {
          if (isCancelled()) return;
          await new Promise((r) => setTimeout(r, 400));
          bm = refreshBrandMeisterStatusFromLog();
          if (bm.status === 'connected' || bm.status === 'auth_failed') break;
        }
      }
      if (isCancelled()) return;
      if (bm.status === 'auth_failed') {
        tunePhase = 'error';
        tuneMessage = 'BrandMeister authentication failed — verify Hotspot Password & BrandMeister SSID';
        broadcastSnapshot(true);
        return;
      }
      if (bm.status !== 'connected') {
        tunePhase = 'error';
        tuneMessage = 'Timed out waiting for MMDVM_Bridge BrandMeister login';
        broadcastSnapshot(true);
        return;
      }
      await new Promise((r) => setTimeout(r, 600));
      if (isCancelled()) return;
    }

    // 4. Issue talkgroup / reflector tune or unlink command
    const isUnlinkTarget =
      (mode === 'DMR' && (targetTg === '4000' || /^unlink$/i.test(targetTg))) ||
      (mode === 'YSF' && /^(unlink|disconnect)$/i.test(targetTg)) ||
      ((mode === 'P25' || mode === 'NXDN') && (targetTg === '9999' || /^unlink$/i.test(targetTg))) ||
      (mode === 'DSTAR' && /^(u|unlink)$/i.test(targetTg));

    tunePhase = 'linking';
    tuneMessage = isUnlinkTarget
      ? `Unlinking ${mode}...`
      : `Linking ${mode} ${targetTg}...`;
    broadcastSnapshot(true);

    if (mode === 'YSF') {
      if (isUnlinkTarget) {
        await sendLocalUdpString(pyucPorts.ysf.remotePort, 'UnLink').catch((err) =>
          deps.appendLog('ysfgateway.service', 'WARN', `YSFGateway UnLink failed: ${(err as Error).message}`)
        );
        await execFileAsync(dvswitchBin, ['tune', 'disconnect'], { env, timeout: 4000 }).catch(() => undefined);
      } else {
        const { command, fallbackTuneArg } = lookupYsfHostCommand(targetTg);
        if (command) {
          await sendLocalUdpString(pyucPorts.ysf.remotePort, command).catch((err) =>
            deps.appendLog('ysfgateway.service', 'WARN', `YSFGateway ${command} failed: ${(err as Error).message}`)
          );
        } else if (fallbackTuneArg) {
          await execFileAsync(dvswitchBin, ['tune', fallbackTuneArg], { env, timeout: 4000 }).catch(() => undefined);
        }
      }
      if (!isCancelled()) {
        tunePhase = 'linked';
        tuneMessage = isUnlinkTarget ? 'Unlinked YSF reflector' : `Tuned YSF ${targetTg}`;
        broadcastSnapshot(true);
      }
      return;
    }

    if (isUnlinkTarget && (mode === 'P25' || mode === 'NXDN')) {
      const remotePort = mode === 'P25' ? pyucPorts.p25.remotePort : pyucPorts.nxdn.remotePort;
      await sendLocalUdpString(remotePort, 'unlink').catch(() => undefined);
      await execFileAsync(dvswitchBin, ['tune', '9999'], { env, timeout: 4000 }).catch(() => undefined);
      if (!isCancelled()) {
        tunePhase = 'linked';
        tuneMessage = `Unlinked ${mode} (TG 9999)`;
        broadcastSnapshot(true);
      }
      return;
    }

    if (isUnlinkTarget && mode === 'DSTAR') {
      await execFileAsync(dvswitchBin, ['tune', 'U'], { env, timeout: 4000 }).catch(() => undefined);
      if (!isCancelled()) {
        tunePhase = 'linked';
        tuneMessage = 'Unlinked D-STAR reflector';
        broadcastSnapshot(true);
      }
      return;
    }

    const tuneArg = mode === 'DMR' && isUnlinkTarget ? '4000' : targetTg;
    try {
      await execFileAsync(dvswitchBin, ['tune', tuneArg], { env, timeout: 4000 });
      deps.appendLog('analog_bridge.service', 'INFO', `Web pyUC dvswitch.sh tune ${tuneArg}`);
    } catch (err) {
      deps.appendLog('analog_bridge.service', 'WARN', `Web pyUC dvswitch.sh tune ${tuneArg} failed: ${(err as Error).message}`);
    }
    if (isCancelled()) return;

    // 5. For DMR: send verified native USRP activation pulse on our direct UDP socket
    if (mode === 'DMR' && /^\d+$/.test(tuneArg)) {
      for (let attempt = 1; attempt <= 2; attempt++) {
        if (isCancelled()) return;
        await new Promise((r) => setTimeout(r, attempt === 1 ? 350 : 3200));
        if (isCancelled()) return;
        if (attempt === 2) {
          await execFileAsync(dvswitchBin, ['tune', tuneArg], { env, timeout: 4000 }).catch(() => undefined);
          await new Promise((r) => setTimeout(r, 350));
          if (isCancelled()) return;
        }
        const pulseStart = Date.now();
        await sendDmrActivationPulse(tuneArg, isCancelled);
        if (isCancelled()) return;
        await new Promise((r) => setTimeout(r, 2700));
        if (isCancelled()) return;
        refreshStandaloneLastHeard(true);
        if (hasDmrTxCompletedSince(pulseStart, tuneArg)) {
          tunePhase = 'linked';
          tuneMessage =
            tuneArg === '4000'
              ? 'Unlinked dynamic DMR talkgroups (TG 4000)'
              : `Linked BrandMeister DMR TG ${tuneArg}`;
          broadcastSnapshot(true);
          return;
        }
      }
      if (!isCancelled()) {
        tunePhase = 'linked';
        tuneMessage = tuneArg === '4000' ? 'Unlinked DMR (TG 4000)' : `Tuned DMR TG ${tuneArg} (ready)`;
        broadcastSnapshot(true);
      }
    } else if (!isCancelled()) {
      tunePhase = 'linked';
      tuneMessage = `Tuned ${mode} ${tuneArg}`;
      broadcastSnapshot(true);
    }
  }

  // ---- Snapshot Builder & SSE Broadcaster ----
  function buildLiveSnapshot(): WebPyucLiveSnapshot {
    const now = Date.now();
    // Auto-expire RX state cleanly if no USRP voice packets arrived for 450ms
    if (rxActive && now - rxLastPacketMs > 450) {
      const dur = rxStartedAtMs > 0 ? (rxLastPacketMs - rxStartedAtMs) / 1000 : 0;
      if (rxMetaCallsign && dur >= 0.4) {
        const cfg = deps.getConfig();
        recordUsrpHeardEntry(
          rxMetaCallsign,
          rxMetaDmrId,
          rxMetaTalkgroup || cfg.activeTalkgroupLabel || cfg.activeTalkgroup,
          dur
        );
      }
      rxActive = false;
      rxLevelDb = -60;
      rxWaveform = new Array<number>(48).fill(0);
    }

    const cfg = deps.getConfig();
    const station = deps.getStation();
    const { clientTxPort } = getPorts();
    const transceiverState: WebPyucTransceiverState = txKeyed ? 'tx' : rxActive ? 'rx' : 'standby';

    let activeCall: WebPyucActiveCall | null = null;
    if (transceiverState === 'tx') {
      activeCall = {
        callsign: (cfg.callsignOverride || station.callsign || 'N0CALL').toUpperCase(),
        dmrId: resolveWebPyucDmrId(station, cfg),
        operator: 'Operator PTT',
        talkgroup: cfg.activeTalkgroupLabel || cfg.activeTalkgroup,
        slot: cfg.dmrTimeslot,
        mode: cfg.activeMode,
        durationSec: Number(Math.max(0, (now - txStartedAtMs) / 1000).toFixed(1)),
      };
    } else if (transceiverState === 'rx') {
      activeCall = {
        callsign: rxMetaCallsign,
        dmrId: rxMetaDmrId,
        operator: null,
        talkgroup: rxMetaTalkgroup || cfg.activeTalkgroupLabel || cfg.activeTalkgroup,
        slot: rxMetaSlot ?? cfg.dmrTimeslot,
        mode: cfg.activeMode,
        durationSec: Number(Math.max(0, (now - rxStartedAtMs) / 1000).toFixed(1)),
      };
    }

    return {
      transceiverState,
      rxDb: transceiverState === 'rx' ? rxLevelDb : -60,
      txDb: transceiverState === 'tx' ? txLevelDb : -60,
      waveform:
        transceiverState === 'tx'
          ? txWaveform
          : transceiverState === 'rx'
          ? rxWaveform
          : new Array<number>(48).fill(0),
      activeCall,
      bmStatus,
      bmDetail,
      tunePhase,
      tuneMessage,
      udpBoundPort: usrpBoundPort,
      udpTargetPort: clientTxPort,
      rxPacketCount,
      txPacketCount,
      serviceGroup: getServiceGroupStatus(),
      webPyuc: cfg,
      lastHeard: refreshStandaloneLastHeard(false),
      updatedAt: now,
    };
  }

  function broadcastSnapshot(force: boolean) {
    if (sseClients.size === 0) return;
    const now = Date.now();
    if (!force && now - lastBroadcastMs < 80) return;
    lastBroadcastMs = now;
    const payload = `data: ${JSON.stringify(buildLiveSnapshot())}\n\n`;
    for (const res of sseClients) {
      if (!res.writableEnded) {
        try {
          res.write(payload);
        } catch {
          sseClients.delete(res);
        }
      } else {
        sseClients.delete(res);
      }
    }
  }

  // ---- Background Maintenance Loop (2s heartbeat + 10m inactivity watchdog) ----
  const maintenanceTimer = setInterval(() => {
    if (sseClients.size > 0 || groupActive) {
      if (deps.isLiveHost()) {
        void refreshUnitStatuses(false).then(() => {
          const ab = unitStatuses.get('analog_bridge.service');
          if (ab?.status === 'running' && !usrpSocket) {
            ensureUsrpSocketBound();
          }
          refreshBrandMeisterStatusFromLog();
          refreshStandaloneLastHeard(false);
          broadcastSnapshot(true);
        });
      } else {
        refreshBrandMeisterStatusFromLog();
        broadcastSnapshot(true);
      }
    }

    // 10-minute inactivity auto-stop watchdog (strictly scoped to our 6 units)
    if (!deps.isDemoMode() && !groupTransitioning && groupActive && groupManagedByWatchdog) {
      const now = Date.now();
      if (txKeyed || rxActive) {
        groupLastActivityMs = now;
        return;
      }
      if (groupLastActivityMs === null) {
        groupLastActivityMs = now;
        return;
      }
      if (now - groupLastActivityMs >= WEB_PYUC_INACTIVITY_TIMEOUT_SEC * 1000) {
        void stopServiceGroup('Auto-stopped after 10 minutes of inactivity', true);
      }
    }
  }, 2000);

  // ============================================================================
  // Isolated Express Routes (/api/web-pyuc/*)
  // ============================================================================

  router.get('/status', async (_req, res) => {
    if (deps.isLiveHost()) {
      await refreshUnitStatuses(false);
      refreshBrandMeisterStatusFromLog();
    }
    res.json(buildLiveSnapshot());
  });

  router.get('/events', async (req, res) => {
    req.setTimeout(0);
    res.setTimeout(0);
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders();

    if (deps.isLiveHost()) {
      await refreshUnitStatuses(false);
      refreshBrandMeisterStatusFromLog();
    }
    sseClients.add(res);
    res.write(`data: ${JSON.stringify(buildLiveSnapshot())}\n\n`);

    req.on('close', () => {
      sseClients.delete(res);
    });
  });

  router.get('/audio', (req, res) => {
    req.setTimeout(0);
    res.setTimeout(0);
    req.socket?.setNoDelay(true);
    res.socket?.setNoDelay(true);

    if (deps.isLiveHost()) {
      ensureUsrpSocketBound();
    }

    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Encoding', 'identity');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('X-Accel-Buffering', 'no');
    res.setHeader('X-Audio-Format', 'pcm_s16le');
    res.setHeader('X-Audio-Sample-Rate', '8000');
    res.flushHeaders();
    // Write 1 silent 20ms frame immediately so browser fetch().body reader resolves without stalling
    res.write(Buffer.alloc(USRP_FRAME_BYTES));

    audioListeners.add(res);
    const keepalive = setInterval(() => {
      if (res.writableEnded) {
        clearInterval(keepalive);
        audioListeners.delete(res);
        return;
      }
      // Periodic 20ms silent keepalive frame when idle keeps reverse proxies & browser streams hot
      if (!rxActive) {
        try {
          res.write(Buffer.alloc(USRP_FRAME_BYTES));
        } catch {
          clearInterval(keepalive);
          audioListeners.delete(res);
        }
      }
    }, 4_000);

    req.on('close', () => {
      clearInterval(keepalive);
      audioListeners.delete(res);
    });
  });

  router.post(
    '/tx',
    express.raw({ type: () => true, limit: '256kb' }),
    (req, res) => {
      const pttHeader = String(req.headers['x-usrp-ptt'] ?? '1').trim();
      if (pttHeader === '0' || pttHeader === 'false') {
        releaseOperatorPtt(true);
        res.json({ ok: true, keyed: false });
        return;
      }

      startOperatorPttIfNeeded();
      const rawBuf = Buffer.isBuffer(req.body)
        ? req.body
        : req.body instanceof Uint8Array
        ? Buffer.from(req.body)
        : Buffer.alloc(0);
      if (rawBuf.length > 0) {
        enqueueOperatorPcm(rawBuf);
      }

      // Safety watchdog: automatically release PTT if browser stops posting frames for 1.2s
      if (txWatchdogTimer) clearTimeout(txWatchdogTimer);
      txWatchdogTimer = setTimeout(() => {
        releaseOperatorPtt(true);
      }, 1200);

      recordActivity('Web pyUC operator TX');
      res.json({
        ok: true,
        keyed: true,
        queuedFrames: txPcmQueue.length,
        txPacketCount,
      });
    }
  );

  router.post('/service-group/start', async (req, res) => {
    const result = await startServiceGroup(deps.getSessionUsername(req), { resetToDmrUnlink: true });
    res.json({ ok: true, ...result, snapshot: buildLiveSnapshot() });
  });

  router.post('/service-group/stop', async (req, res) => {
    const result = await stopServiceGroup(`Stopped by ${deps.getSessionUsername(req)}`, false);
    res.json({ ok: true, ...result, snapshot: buildLiveSnapshot() });
  });

  router.post('/service-group/activity', (req, res) => {
    const reason =
      typeof req.body?.reason === 'string'
        ? req.body.reason.replace(/[\r\n\x00-\x1f\x7f]/g, ' ').trim().slice(0, 80)
        : 'Operator activity';
    recordActivity(reason || 'Operator activity');
    res.json({ ok: true, serviceGroup: getServiceGroupStatus() });
  });

  router.post('/unlink', async (req, res) => {
    const prev = deps.getConfig();
    const rawMode = typeof req.body?.mode === 'string' ? req.body.mode.trim().toUpperCase() : '';
    const nextMode: WebPyucDigitalMode = (WEB_PYUC_DIGITAL_MODES as readonly string[]).includes(rawMode)
      ? (rawMode as WebPyucDigitalMode)
      : (WEB_PYUC_DIGITAL_MODES as readonly string[]).includes(prev.activeMode)
      ? (prev.activeMode as WebPyucDigitalMode)
      : 'DMR';

    const unlinkTargetByMode: Record<WebPyucDigitalMode, { tg: string; label: string }> = {
      DMR: { tg: '4000', label: 'Unlinked (TG 4000)' },
      YSF: { tg: 'unlink', label: 'Unlinked' },
      P25: { tg: '9999', label: 'Unlinked (TG 9999)' },
      NXDN: { tg: '9999', label: 'Unlinked (TG 9999)' },
      DSTAR: { tg: 'U', label: 'Unlinked (U)' },
    };
    const unlinkSpec = unlinkTargetByMode[nextMode];
    const updatedCfg: WebPyucConfig = {
      ...prev,
      activeMode: nextMode,
      activeTalkgroup: unlinkSpec.tg,
      activeTalkgroupLabel: unlinkSpec.label,
    };
    deps.setConfig(updatedCfg);

    if (deps.isLiveHost() && groupActive) {
      const seq = ++tuneJobSeq;
      void runDigitalTuneJob(seq, nextMode, unlinkSpec.tg, false);
    } else {
      tunePhase = 'linked';
      tuneMessage = `Unlinked ${nextMode}`;
    }

    recordActivity(`Unlinked ${nextMode}`);
    deps.persistState(`Web pyUC unlinked ${nextMode}`);
    broadcastSnapshot(true);
    res.json({
      ok: true,
      webPyuc: updatedCfg,
      snapshot: buildLiveSnapshot(),
      message: `Unlinking ${nextMode}...`,
    });
  });

  router.post('/tune', async (req, res) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
      mode?: string;
      talkgroup?: string;
      talkgroupLabel?: string;
      modeOnly?: boolean;
    };
    const prev = deps.getConfig();
    const rawMode = typeof body.mode === 'string' ? body.mode.trim().toUpperCase() : '';
    const nextMode: WebPyucDigitalMode = (WEB_PYUC_DIGITAL_MODES as readonly string[]).includes(rawMode)
      ? (rawMode as WebPyucDigitalMode)
      : (WEB_PYUC_DIGITAL_MODES as readonly string[]).includes(prev.activeMode)
      ? (prev.activeMode as WebPyucDigitalMode)
      : 'DMR';

    const isModeOnly = Boolean(body.modeOnly);
    const cleanTg =
      typeof body.talkgroup === 'string'
        ? body.talkgroup.replace(/[^A-Za-z0-9._:@/*#-]/g, '').trim().slice(0, 64)
        : '';
    const cleanLabel =
      typeof body.talkgroupLabel === 'string'
        ? body.talkgroupLabel.replace(/[\r\n\x00-\x1f\x7f]/g, '').trim().slice(0, 80)
        : '';

    const defaultTgByMode: Record<WebPyucDigitalMode, string> = {
      DMR: '4000',
      YSF: 'unlink',
      P25: '9999',
      NXDN: '9999',
      DSTAR: 'U',
    };
    const nextTg =
      cleanTg || (nextMode !== prev.activeMode ? defaultTgByMode[nextMode] : prev.activeTalkgroup) || defaultTgByMode[nextMode];
    const nextLabel =
      cleanLabel ||
      (nextMode === 'DMR' && nextTg === '4000'
        ? 'Unlinked (TG 4000)'
        : nextMode === 'YSF' && /^(unlink|disconnect)$/i.test(nextTg)
        ? 'Unlinked'
        : (nextMode === 'P25' || nextMode === 'NXDN') && nextTg === '9999'
        ? 'Unlinked (TG 9999)'
        : nextMode === 'DSTAR' && /^(u|unlink)$/i.test(nextTg)
        ? 'Unlinked (U)'
        : nextMode === 'DMR' || nextMode === 'P25' || nextMode === 'NXDN'
        ? `TG ${nextTg}`
        : nextTg);

    const updatedCfg: WebPyucConfig = {
      ...prev,
      activeMode: nextMode,
      activeTalkgroup: nextTg,
      activeTalkgroupLabel: nextLabel,
    };
    deps.setConfig(updatedCfg);

    const warnings: string[] = [];
    if (nextMode === 'DMR' && deps.isLiveHost()) {
      const station = deps.getStation();
      const bridges = deps.getBridges();
      const hasPw = Boolean(
        updatedCfg.dmrMasterPassword?.trim() ||
          station.brandmeisterPassword?.trim() ||
          bridges.some((b) => b.mode === 'DMR' && b.masterPassword?.trim())
      );
      if (!hasPw) {
        warnings.push('No BrandMeister Hotspot Password is set. Open Settings to enter your DMR Hotspot Password.');
      }
    }

    if (deps.isLiveHost()) {
      if (!isModeOnly) {
        await refreshUnitStatuses(false);
        const ab = unitStatuses.get('analog_bridge.service');
        const mmdvm = unitStatuses.get('mmdvm_bridge.service');
        const coreRunning =
          (ab?.status === 'running' || ab?.status === 'restarting') &&
          (mmdvm?.status === 'running' || mmdvm?.status === 'restarting');
        if (!coreRunning) {
          const started = await startServiceGroup(`Tune ${nextMode} ${nextTg}`);
          warnings.push(...started.warnings);
        }
      }
      if (!isModeOnly || groupActive) {
        const seq = ++tuneJobSeq;
        void runDigitalTuneJob(seq, nextMode, nextTg, isModeOnly);
      }
    } else {
      tunePhase = 'linked';
      tuneMessage = `Tuned ${nextMode} · ${nextLabel}`;
    }

    recordActivity(`Tuned ${nextMode} · ${nextLabel}`);
    deps.persistState(`Web pyUC tuned to ${nextMode} ${nextLabel}`);
    broadcastSnapshot(true);

    res.json({
      ok: true,
      webPyuc: updatedCfg,
      warnings,
      snapshot: buildLiveSnapshot(),
      message: isModeOnly ? `Switched mode to ${nextMode}` : `Tuning ${nextMode} · ${nextLabel}`,
    });
  });

  router.get('/config', (_req, res) => {
    const cfg = deps.getConfig();
    const station = deps.getStation();
    const bridges = deps.getBridges();
    res.json({
      webPyuc: cfg,
      resolvedDmrId: resolveWebPyucDmrId(station, cfg),
      resolvedRepeaterId: resolveWebPyucRepeaterId(station, cfg),
      resolvedFrequencies: resolveWebPyucFrequencies(cfg, bridges, station),
      isolatedPorts: getWebPyucStackPorts(bridges),
      serviceGroup: getServiceGroupStatus(),
    });
  });

  router.put('/config', async (req, res) => {
    if (!deps.requireAdminSession(req, res)) return;
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const prev = deps.getConfig();
    const station = deps.getStation();
    const bridges = deps.getBridges();

    const cleanStr = (val: unknown, maxLen: number, fb: string) =>
      typeof val === 'string'
        ? val.replace(/[\r\n\x00-\x1f\x7f]/g, '').trim().slice(0, maxLen)
        : fb;
    const cleanPort = (val: unknown, fb: number) => {
      const n = Number(val);
      return Number.isInteger(n) && n >= 1024 && n <= 65535 ? n : fb;
    };
    const cleanGain = (val: unknown, fb: number) => {
      const n = Number(val);
      return Number.isFinite(n) ? Math.max(-18, Math.min(14, Math.round(n * 10) / 10)) : fb;
    };

    const nextRxPort = cleanPort(body.usrpRxPort, prev.usrpRxPort || WEB_PYUC_USRP_RX_PORT);
    const nextTxPort = cleanPort(body.usrpTxPort, prev.usrpTxPort || WEB_PYUC_USRP_TX_PORT);
    if (nextRxPort === nextTxPort) {
      res.status(400).json({ error: 'Direct USRP RX port and TX port must be distinct.' });
      return;
    }

    for (const b of bridges) {
      if (
        nextRxPort === b.usrpRxPort ||
        nextRxPort === b.usrpTxPort ||
        nextTxPort === b.usrpRxPort ||
        nextTxPort === b.usrpTxPort
      ) {
        res.status(400).json({
          error: `USRP ports ${nextRxPort}/${nextTxPort} conflict with cross-mode bridge "${b.name}".`,
        });
        return;
      }
    }

    if (body.rxFrequency !== undefined && !isValidBridgeFrequencyHz(Number(body.rxFrequency))) {
      res.status(400).json({ error: 'RX Frequency must be a valid amateur frequency in Hz (144–148, 222–225, or 430–449 MHz).' });
      return;
    }
    if (body.txFrequency !== undefined && !isValidBridgeFrequencyHz(Number(body.txFrequency))) {
      res.status(400).json({ error: 'TX Frequency must be a valid amateur frequency in Hz (144–148, 222–225, or 430–449 MHz).' });
      return;
    }

    const nextRxFreq = body.rxFrequency !== undefined ? Math.round(Number(body.rxFrequency)) : prev.rxFrequency;
    const nextTxFreq = body.txFrequency !== undefined ? Math.round(Number(body.txFrequency)) : prev.txFrequency;
    for (const b of bridges) {
      const bf = resolveBridgeFrequencies(b, station);
      if (
        nextRxFreq === bf.rxFrequency ||
        nextRxFreq === bf.txFrequency ||
        nextTxFreq === bf.rxFrequency ||
        nextTxFreq === bf.txFrequency
      ) {
        res.status(400).json({
          error: `BrandMeister frequency conflicts with cross-mode bridge "${b.name}". Pick a unique frequency.`,
        });
        return;
      }
    }

    const rawCc = Number(body.dmrColorCode);
    const next: WebPyucConfig = {
      ...prev,
      usrpRxPort: nextRxPort,
      usrpTxPort: nextTxPort,
      dmrMasterAddress: cleanStr(body.dmrMasterAddress, 128, prev.dmrMasterAddress) || '3102.master.brandmeister.network',
      dmrMasterPort: cleanPort(body.dmrMasterPort, prev.dmrMasterPort || 62031),
      dmrMasterPassword: cleanStr(body.dmrMasterPassword, 128, prev.dmrMasterPassword),
      dmrTimeslot: Number(body.dmrTimeslot) === 1 ? 1 : Number(body.dmrTimeslot) === 2 ? 2 : prev.dmrTimeslot,
      dmrColorCode: Number.isInteger(rawCc) && rawCc >= 1 && rawCc <= 15 ? rawCc : prev.dmrColorCode,
      rxFrequency: nextRxFreq,
      txFrequency: nextTxFreq,
      callsignOverride: cleanStr(body.callsignOverride, 16, prev.callsignOverride ?? '').toUpperCase(),
      dmrIdOverride:
        typeof body.dmrIdOverride === 'string'
          ? body.dmrIdOverride.replace(/\D/g, '').slice(0, 7)
          : (prev.dmrIdOverride ?? ''),
      rxAudioGain: cleanGain(body.rxAudioGain, prev.rxAudioGain),
      txAudioGain: cleanGain(body.txAudioGain, prev.txAudioGain),
    };

    deps.setConfig(next);
    const prov = await provisionStandaloneConfigs();
    if (deps.isLiveHost() && groupActive) {
      // Rebind UDP socket if ports changed, and restart only the changed units
      ensureUsrpSocketBound();
      if (prov.changedUnits.size > 0) {
        const restartList = Array.from(prov.changedUnits).filter((u) =>
          (WEB_PYUC_SERVICE_GROUP_UNITS as readonly string[]).includes(u)
        );
        if (restartList.length > 0) {
          await execFileAsync('systemctl', ['restart', '--no-block', ...restartList], { timeout: 5_000 }).catch(
            () => undefined
          );
        }
      }
    }

    deps.persistState('Updated standalone Web pyUC settings');
    broadcastSnapshot(true);
    res.json({
      ok: true,
      webPyuc: next,
      writtenFiles: prov.writtenFiles,
      warnings: prov.warnings,
      snapshot: buildLiveSnapshot(),
    });
  });

  // Backwards-compatible aliases if any external bookmark calls /service-group
  router.get('/service-group', async (_req, res) => {
    if (deps.isLiveHost()) await refreshUnitStatuses(false);
    res.json(getServiceGroupStatus());
  });

  function shutdown() {
    clearInterval(maintenanceTimer);
    releaseOperatorPtt(false);
    closeUsrpSocket();
    for (const r of sseClients) {
      try {
        r.end();
      } catch {
        // Ignore
      }
    }
    sseClients.clear();
    for (const r of audioListeners) {
      try {
        r.end();
      } catch {
        // Ignore
      }
    }
    audioListeners.clear();
  }

  return {
    router,
    getServiceGroupStatus,
    enforceBootDisabled,
    shutdown,
  };
}
