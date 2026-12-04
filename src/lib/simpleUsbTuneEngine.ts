import type express from 'express';
import fs from 'node:fs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type {
  AllStarConfig,
  SimpleUsbNodeSettings,
  SimpleUsbSignalState,
  SimpleUsbTuneActionResponse,
  SimpleUsbTuneMeterResponse,
  SimpleUsbTuneParamKey,
  SimpleUsbTuneRxLevel,
  SimpleUsbTuneSignals,
  SimpleUsbTuneStatusResponse,
} from '../types/dvswitch.ts';
import { getAllStarNodes, normalizeSimpleUsbSettings } from './generators.ts';

const execFileAsync = promisify(execFile);

const DEVICE_NAME_RE = /^[0-9A-Za-z_-]{1,32}$/;
const TX_SAFETY_TIMEOUT_MS = 15_000;
const SIMPLEUSB_CONF_PATH = '/etc/asterisk/simpleusb.conf';

export interface SimpleUsbTuneSession {
  username: string;
  role: string;
}

export interface RegisterSimpleUsbTuneDeps {
  isLiveMode: () => boolean;
  getAllStarConfig: () => AllStarConfig;
  getSession: (req: express.Request) => SimpleUsbTuneSession | null;
  onSyncNodeSimpleUsb: (nodeNumber: string, patch: Partial<SimpleUsbNodeSettings>) => SimpleUsbNodeSettings | null;
  writeSimpleUsbConf: () => Promise<{ ok: boolean; warning?: string }>;
  appendConsoleLog: (unit: string, level: 'INFO' | 'WARN' | 'ERROR', message: string) => void;
}

interface ActiveTxSafetyState {
  device: string;
  mode: 'flash' | 'ptt';
  expiresAt: number;
  timer: NodeJS.Timeout;
}

interface DetectedSusbCapabilities {
  checkedAt: number;
  helpText: string;
  hasTune: boolean;
  hasMenuSupport: boolean;
  hasRxDisplay: boolean;
  hasSave: boolean;
  hasKeyUnkey: boolean;
}

const DEFAULT_SIGNALS: SimpleUsbTuneSignals = {
  cosInput: 'UNKNOWN',
  cosComposite: 'UNKNOWN',
  ctcssInput: 'UNKNOWN',
  ptt: 'UNKNOWN',
};

const DEFAULT_RX_LEVEL: SimpleUsbTuneRxLevel = {
  raw: 0,
  deviationKhz: 0,
  percent: 0,
  zone: 'idle',
};

function sanitizeDeviceName(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || !DEVICE_NAME_RE.test(trimmed)) return null;
  return trimmed;
}

function parseBoolLoose(val: string | boolean | number | undefined, fallback: boolean): boolean {
  if (typeof val === 'boolean') return val;
  if (typeof val === 'number') return val !== 0;
  if (typeof val !== 'string') return fallback;
  const low = val.trim().toLowerCase();
  if (['1', 'yes', 'true', 'on', 'enabled', 'enable'].includes(low)) return true;
  if (['0', 'no', 'false', 'off', 'disabled', 'disable'].includes(low)) return false;
  return fallback;
}

function parseIntClamped(val: unknown, fallback: number, min: number, max: number): number {
  const n = typeof val === 'number' ? val : Number(String(val ?? '').trim());
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

function parseSignalState(raw: string | undefined): SimpleUsbSignalState {
  if (!raw) return 'UNKNOWN';
  const upper = raw.trim().toUpperCase();
  if (upper.includes('KEYED') || upper.includes('ACTIVE') || upper === '1' || upper === 'HIGH' || upper === 'TRUE') {
    return 'KEYED';
  }
  if (upper.includes('CLEAR') || upper.includes('IDLE') || upper === '0' || upper === 'LOW' || upper === 'FALSE') {
    return 'CLEAR';
  }
  return 'UNKNOWN';
}

function normalizeRxLevel(rawValue: number): SimpleUsbTuneRxLevel {
  const clamped = Math.max(0, Math.min(8000, Math.round(rawValue)));
  // In chan_simpleusb, 3000 = 3.0 kHz nominal, 5000 = 5.0 kHz peak, 8000 = full scale/clip
  const deviationKhz = Number((clamped / 1000).toFixed(2));
  const percent = Math.min(100, Math.round((clamped / 8000) * 100));
  let zone: SimpleUsbTuneRxLevel['zone'] = 'idle';
  if (clamped >= 5600) {
    zone = 'clip';
  } else if (clamped >= 4400) {
    zone = 'hot';
  } else if (clamped >= 2200) {
    zone = 'nominal';
  } else if (clamped >= 250) {
    zone = 'low';
  }
  return { raw: clamped, deviationKhz, percent, zone };
}

function parseRxLevelOutput(rawText: string): SimpleUsbTuneRxLevel {
  const text = rawText.replace(/\x1b\[[0-9;]*[A-Za-z]/g, '').trim();
  if (!text) return { ...DEFAULT_RX_LEVEL };

  // 1) Look for explicit numeric kHz or integer level (e.g. "3250", "rxvoice=3250", "Level: 3250")
  const kvMatch = text.match(/(?:level|rxvoice|voice|peak|meter)\s*[:=]\s*(\d+(?:\.\d+)?)/i);
  if (kvMatch) {
    const val = Number(kvMatch[1]);
    if (Number.isFinite(val)) {
      // Handle 0-32767 PCM scale vs 0-8000 Hz scale
      return normalizeRxLevel(val > 8500 ? Math.round((val / 32767) * 8000) : val);
    }
  }

  // 2) Single integer on its own line (standard `susb tune menu-support 1` / `rxdisplay` numeric mode)
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (/^\d{1,5}$/.test(trimmed)) {
      const val = Number(trimmed);
      if (Number.isFinite(val)) {
        return normalizeRxLevel(val > 8500 ? Math.round((val / 32767) * 8000) : val);
      }
    }
  }

  // 3) ASCII bargraph form: "|=================>            |" (typically ~40-60 chars wide = 0..8 kHz)
  const barMatch = text.match(/\|([=>#\-\s]{8,80})\|/);
  if (barMatch) {
    const inner = barMatch[1];
    const filled = (inner.match(/[=>#]/g) ?? []).length;
    const total = Math.max(1, inner.length);
    return normalizeRxLevel(Math.round((filled / total) * 8000));
  }

  return { ...DEFAULT_RX_LEVEL };
}

function parseSignalsOutput(rawText: string): SimpleUsbTuneSignals {
  const signals: SimpleUsbTuneSignals = { ...DEFAULT_SIGNALS };
  const text = rawText.replace(/\x1b\[[0-9;]*[A-Za-z]/g, '');

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;

    // Key-value format: "COS INPUT : CLEAR" or "COS (Composite): KEYED"
    const cosIn = line.match(/COS\s*(?:\(?\s*INPUT\s*\)?|IN)\s*[:=]\s*([A-Za-z0-9]+)/i);
    if (cosIn) {
      signals.cosInput = parseSignalState(cosIn[1]);
      continue;
    }
    const cosComp = line.match(/COS\s*(?:\(?\s*COMPOSITE\s*\)?|COMP)\s*[:=]\s*([A-Za-z0-9]+)/i);
    if (cosComp) {
      signals.cosComposite = parseSignalState(cosComp[1]);
      continue;
    }
    const ctcss = line.match(/CTCSS\s*(?:\(?\s*INPUT\s*\)?|IN)?\s*[:=]\s*([A-Za-z0-9]+)/i);
    if (ctcss) {
      signals.ctcssInput = parseSignalState(ctcss[1]);
      continue;
    }
    const ptt = line.match(/\bPTT\s*(?:OUT(?:PUT)?)?\s*[:=]\s*([A-Za-z0-9]+)/i);
    if (ptt) {
      signals.ptt = parseSignalState(ptt[1]);
      continue;
    }

    // Tabular format from `simpleusb-tune-menu` Option V:
    // "   KEYED          KEYED          CLEAR          CLEAR"
    const cols = line.split(/\s+/);
    if (
      cols.length >= 4 &&
      cols.slice(0, 4).every((c) => /^(CLEAR|KEYED|ACTIVE|IDLE)$/i.test(c))
    ) {
      signals.cosInput = parseSignalState(cols[0]);
      signals.cosComposite = parseSignalState(cols[1]);
      signals.ctcssInput = parseSignalState(cols[2]);
      signals.ptt = parseSignalState(cols[3]);
    }
  }

  return signals;
}

function parseSimpleUsbConfStanza(device: string): Partial<SimpleUsbNodeSettings> {
  try {
    if (!fs.existsSync(SIMPLEUSB_CONF_PATH)) return {};
    const content = fs.readFileSync(SIMPLEUSB_CONF_PATH, 'utf8');
    const lines = content.split(/\r?\n/);
    let inTarget = false;
    const kv: Record<string, string> = {};

    for (const rawLine of lines) {
      const noComment = rawLine.replace(/;.*$/, '').trim();
      if (!noComment) continue;
      const secMatch = noComment.match(/^\[([^\]]+)\]/);
      if (secMatch) {
        const secName = secMatch[1].trim();
        inTarget = secName === device;
        continue;
      }
      if (!inTarget) continue;
      const eqIdx = noComment.indexOf('=');
      if (eqIdx <= 0) continue;
      const key = noComment.slice(0, eqIdx).trim().toLowerCase();
      const val = noComment.slice(eqIdx + 1).trim();
      if (key) kv[key] = val;
    }

    const parsed: Partial<SimpleUsbNodeSettings> = {};
    if (kv.devstr !== undefined) parsed.devstr = kv.devstr;
    if (kv.rxmixerset !== undefined) parsed.rxmixerset = parseIntClamped(kv.rxmixerset, 500, 0, 999);
    if (kv.txmixaset !== undefined) parsed.txmixaset = parseIntClamped(kv.txmixaset, 500, 0, 999);
    if (kv.txmixbset !== undefined) parsed.txmixbset = parseIntClamped(kv.txmixbset, 500, 0, 999);
    if (kv.rxboost !== undefined) parsed.rxboost = parseBoolLoose(kv.rxboost, false);
    if (kv.preemphasis !== undefined) parsed.preemphasis = parseBoolLoose(kv.preemphasis, false);
    if (kv.deemphasis !== undefined) parsed.deemphasis = parseBoolLoose(kv.deemphasis, false);
    if (kv.plfilter !== undefined) parsed.plfilter = parseBoolLoose(kv.plfilter, true);
    if (kv.invertptt !== undefined) parsed.invertptt = parseBoolLoose(kv.invertptt, false);
    if (kv.duplex !== undefined) parsed.duplex = parseBoolLoose(kv.duplex, false);
    if (kv.rxaudiodelay !== undefined) parsed.rxaudiodelay = parseIntClamped(kv.rxaudiodelay, 0, 0, 24);
    if (kv.rxondelay !== undefined) parsed.rxondelay = parseIntClamped(kv.rxondelay, 0, 0, 100);
    if (kv.carrierfrom && ['no', 'usb', 'usbinvert', 'vox'].includes(kv.carrierfrom.toLowerCase())) {
      parsed.carrierfrom = kv.carrierfrom.toLowerCase() as SimpleUsbNodeSettings['carrierfrom'];
    }
    if (kv.ctcssfrom && ['no', 'usb', 'usbinvert'].includes(kv.ctcssfrom.toLowerCase())) {
      parsed.ctcssfrom = kv.ctcssfrom.toLowerCase() as SimpleUsbNodeSettings['ctcssfrom'];
    }
    if (kv.txmixa && ['no', 'voice', 'tone', 'composite', 'auxvoice'].includes(kv.txmixa.toLowerCase())) {
      parsed.txmixa = kv.txmixa.toLowerCase() as SimpleUsbNodeSettings['txmixa'];
    }
    if (kv.txmixb && ['no', 'voice', 'tone', 'composite', 'auxvoice'].includes(kv.txmixb.toLowerCase())) {
      parsed.txmixb = kv.txmixb.toLowerCase() as SimpleUsbNodeSettings['txmixb'];
    }
    return parsed;
  } catch {
    return {};
  }
}

function parseSusbStatusOutput(
  rawText: string,
  base: SimpleUsbNodeSettings
): { settings: SimpleUsbNodeSettings; echoMode: boolean } {
  const next: SimpleUsbNodeSettings = { ...base };
  let echoMode = false;
  const text = rawText.replace(/\x1b\[[0-9;]*[A-Za-z]/g, '');

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;

    // Support both "key=value" and "Label : value" lines
    const sepMatch = line.match(/^([^:=]+?)\s*[:=]\s*(.+)$/);
    if (!sepMatch) continue;
    const key = sepMatch[1].trim().toLowerCase().replace(/[\s_-]+/g, '');
    const val = sepMatch[2].trim();

    if (key === 'rxmixerset' || key === 'rxvoicelevel' || key === 'rxlevel') {
      next.rxmixerset = parseIntClamped(val, next.rxmixerset, 0, 999);
    } else if (key === 'txmixaset' || key === 'txalevel' || key === 'txmixalevel') {
      next.txmixaset = parseIntClamped(val, next.txmixaset, 0, 999);
    } else if (key === 'txmixbset' || key === 'txblevel' || key === 'txmixblevel') {
      next.txmixbset = parseIntClamped(val, next.txmixbset, 0, 999);
    } else if (key === 'rxboost' || key === 'rxboost20db') {
      next.rxboost = parseBoolLoose(val, next.rxboost);
    } else if (key === 'preemphasis') {
      next.preemphasis = parseBoolLoose(val, next.preemphasis);
    } else if (key === 'deemphasis') {
      next.deemphasis = parseBoolLoose(val, next.deemphasis);
    } else if (key === 'plfilter') {
      next.plfilter = parseBoolLoose(val, next.plfilter);
    } else if (key === 'invertptt') {
      next.invertptt = parseBoolLoose(val, next.invertptt);
    } else if (key === 'duplex') {
      next.duplex = parseBoolLoose(val, next.duplex);
    } else if (key === 'rxaudiodelay') {
      next.rxaudiodelay = parseIntClamped(val, next.rxaudiodelay, 0, 24);
    } else if (key === 'rxondelay') {
      next.rxondelay = parseIntClamped(val, next.rxondelay ?? 0, 0, 100);
    } else if (key === 'carrierfrom' || key === 'cosfrom') {
      const low = val.toLowerCase();
      if (low === 'no' || low === 'usb' || low === 'usbinvert' || low === 'vox') {
        next.carrierfrom = low;
      }
    } else if (key === 'ctcssfrom') {
      const low = val.toLowerCase();
      if (low === 'no' || low === 'usb' || low === 'usbinvert') {
        next.ctcssfrom = low;
      }
    } else if (key === 'txmixa') {
      const low = val.toLowerCase();
      if (['no', 'voice', 'tone', 'composite', 'auxvoice'].includes(low)) {
        next.txmixa = low as SimpleUsbNodeSettings['txmixa'];
      }
    } else if (key === 'txmixb') {
      const low = val.toLowerCase();
      if (['no', 'voice', 'tone', 'composite', 'auxvoice'].includes(low)) {
        next.txmixb = low as SimpleUsbNodeSettings['txmixb'];
      }
    } else if (key === 'devstr' || key === 'devicestring') {
      if (val && val.toLowerCase() !== 'none') {
        next.devstr = val.slice(0, 128);
      }
    } else if (key === 'echomode' || key === 'echo') {
      echoMode = parseBoolLoose(val, false);
    }
  }

  return { settings: next, echoMode };
}

function isCliCommandError(output: string): boolean {
  const low = output.toLowerCase();
  return (
    low.includes('no such command') ||
    low.includes('usage:') ||
    low.includes('unable to connect to remote asterisk') ||
    low.includes('invalid')
  );
}

export function registerSimpleUsbTuneRoutes(
  app: express.Express,
  deps: RegisterSimpleUsbTuneDeps
): { cleanup: () => void } {
  let cachedCapabilities: DetectedSusbCapabilities | null = null;
  let lastSelectedDevice: string | null = null;
  let activeTxSafety: ActiveTxSafetyState | null = null;
  let lastEchoMode = false;

  const requireAdmin = (req: express.Request, res: express.Response): SimpleUsbTuneSession | null => {
    const session = deps.getSession(req);
    if (!session) {
      res.status(401).json({ error: 'Authentication required' });
      return null;
    }
    if (session.role !== 'admin') {
      res.status(403).json({ error: 'Administrator privileges required for SimpleUSB tuning.' });
      return null;
    }
    return session;
  };

  async function runAsteriskRx(cmd: string, timeoutMs = 4500): Promise<{ ok: boolean; output: string; error?: string }> {
    try {
      const { stdout, stderr } = await execFileAsync('asterisk', ['-rx', cmd], { timeout: timeoutMs });
      const combined = `${stdout || ''}${stderr ? `\n${stderr}` : ''}`.trim();
      return { ok: true, output: combined };
    } catch (err) {
      const e = err as NodeJS.ErrnoException & { stdout?: string; stderr?: string };
      const combined = `${e.stdout || ''}${e.stderr ? `\n${e.stderr}` : ''}`.trim();
      return { ok: false, output: combined, error: e.message };
    }
  }

  async function clearTxSafety(sendUnkey: boolean): Promise<void> {
    if (!activeTxSafety) return;
    const prev = activeTxSafety;
    clearTimeout(prev.timer);
    activeTxSafety = null;
    if (sendUnkey && deps.isLiveMode()) {
      await runAsteriskRx(`susb active ${prev.device}`, 3000).catch(() => undefined);
      if (prev.mode === 'flash') {
        await runAsteriskRx('susb tune menu-support f', 3000).catch(() => undefined);
      }
      await runAsteriskRx('susb unkey', 3000).catch(() => undefined);
    }
  }

  function armTxSafety(device: string, mode: 'flash' | 'ptt'): void {
    if (activeTxSafety) {
      clearTimeout(activeTxSafety.timer);
    }
    const expiresAt = Date.now() + TX_SAFETY_TIMEOUT_MS;
    const timer = setTimeout(() => {
      deps.appendConsoleLog(
        'asterisk.service',
        'WARN',
        `SimpleUSB Tune safety auto-unkey triggered after ${TX_SAFETY_TIMEOUT_MS / 1000}s for device [${device}].`
      );
      void clearTxSafety(true);
    }, TX_SAFETY_TIMEOUT_MS);
    activeTxSafety = { device, mode, expiresAt, timer };
  }

  function getTxSafetyRemainingSec(): number {
    if (!activeTxSafety) return 0;
    return Math.max(0, Math.ceil((activeTxSafety.expiresAt - Date.now()) / 1000));
  }

  async function probeCapabilities(force = false): Promise<DetectedSusbCapabilities> {
    if (!force && cachedCapabilities && Date.now() - cachedCapabilities.checkedAt < 60_000) {
      return cachedCapabilities;
    }
    const res = await runAsteriskRx('core show help susb', 4000);
    const helpText = res.output;
    const low = helpText.toLowerCase();
    cachedCapabilities = {
      checkedAt: Date.now(),
      helpText,
      hasTune: low.includes('susb tune'),
      hasMenuSupport: low.includes('menu-support'),
      hasRxDisplay: low.includes('rxdisplay'),
      hasSave: low.includes('susb tune save') || low.includes('save'),
      hasKeyUnkey: low.includes('susb key') || low.includes('susb unkey'),
    };
    return cachedCapabilities;
  }

  async function ensureActiveDevice(requestedDevice: string | null): Promise<{
    activeDevice: string | null;
    devices: string[];
    raw: string;
  }> {
    const activeRes = await runAsteriskRx('susb active', 3500);
    const devices = new Set<string>();
    let activeDevice: string | null = null;

    for (const line of activeRes.output.split(/\r?\n/)) {
      const activeMatch = line.match(/set to \[([0-9A-Za-z_-]+)\]/i);
      if (activeMatch) {
        activeDevice = activeMatch[1];
        devices.add(activeMatch[1]);
      }
      const bracketMatches = line.matchAll(/\[([0-9A-Za-z_-]{1,32})\]/g);
      for (const m of bracketMatches) {
        if (m[1] && m[1].toLowerCase() !== 'general' && m[1].toLowerCase() !== 'node-main') {
          devices.add(m[1]);
        }
      }
    }

    // Also include configured SimpleUSB nodes from console state
    for (const node of getAllStarNodes(deps.getAllStarConfig())) {
      if (
        node.rxChannel === 'simpleusb' ||
        node.rxChannel === 'simpleusb-allscan' ||
        node.rxChannel === 'simpleusb-cmedia'
      ) {
        const clean = node.nodeNumber.replace(/\D/g, '').trim();
        if (clean && DEVICE_NAME_RE.test(clean)) {
          devices.add(clean);
        }
      }
    }

    let raw = activeRes.output;
    if (requestedDevice && requestedDevice !== activeDevice) {
      const switchRes = await runAsteriskRx(`susb active ${requestedDevice}`, 3500);
      raw = `${raw}\n${switchRes.output}`.trim();
      if (switchRes.ok && !isCliCommandError(switchRes.output)) {
        const switchedMatch = switchRes.output.match(/set to \[([0-9A-Za-z_-]+)\]/i);
        activeDevice = switchedMatch ? switchedMatch[1] : requestedDevice;
        devices.add(activeDevice);
      }
    }
    lastSelectedDevice = activeDevice;
    return { activeDevice, devices: Array.from(devices), raw };
  }

  function getConsoleBaseSettings(device: string | null): SimpleUsbNodeSettings {
    const allstar = deps.getAllStarConfig();
    const match = device
      ? getAllStarNodes(allstar).find((n) => n.nodeNumber.replace(/\D/g, '') === device.replace(/\D/g, ''))
      : undefined;
    const profile =
      match?.rxChannel === 'simpleusb-allscan'
        ? 'allscan-uci'
        : match?.rxChannel === 'simpleusb-cmedia'
        ? 'cmedia'
        : 'shari';
    const base = normalizeSimpleUsbSettings(match?.simpleusb, profile);
    if (!device) return base;
    const fromConf = parseSimpleUsbConfStanza(device);
    return normalizeSimpleUsbSettings({ ...base, ...fromConf }, profile);
  }

  async function readLiveParameters(device: string | null): Promise<{
    settings: SimpleUsbNodeSettings;
    echoMode: boolean;
    raw: string;
  }> {
    const base = getConsoleBaseSettings(device);
    const pRes = await runAsteriskRx('susb tune menu-support p', 3500);
    const zRes = await runAsteriskRx('susb tune menu-support 0', 3500);
    const combined = [pRes.output, zRes.output].filter(Boolean).join('\n').trim();
    const parsed = parseSusbStatusOutput(combined, base);
    lastEchoMode = parsed.echoMode;
    return { settings: parsed.settings, echoMode: parsed.echoMode, raw: combined };
  }

  async function readLiveSignals(): Promise<{ signals: SimpleUsbTuneSignals; raw: string }> {
    const vRes = await runAsteriskRx('susb tune menu-support v', 2500);
    let parsed = parseSignalsOutput(vRes.output);
    let raw = vRes.output;
    if (
      parsed.cosInput === 'UNKNOWN' &&
      parsed.cosComposite === 'UNKNOWN' &&
      parsed.ptt === 'UNKNOWN'
    ) {
      const cRes = await runAsteriskRx('susb tune menu-support c', 2500);
      parsed = parseSignalsOutput(cRes.output);
      raw = cRes.output || raw;
    }
    return { signals: parsed, raw };
  }

  async function readLiveRxMeter(): Promise<{ rxLevel: SimpleUsbTuneRxLevel; raw: string }> {
    const caps = await probeCapabilities();
    const candidates: string[] = [];
    if (caps.hasRxDisplay) candidates.push('susb tune rxdisplay');
    candidates.push('susb tune menu-support 1');
    candidates.push('susb tune menu-support 2');

    let lastOut = '';
    for (const cmd of candidates) {
      const res = await runAsteriskRx(cmd, 2000);
      lastOut = res.output;
      if (res.ok && res.output && !isCliCommandError(res.output)) {
        const level = parseRxLevelOutput(res.output);
        if (level.raw > 0 || /\d|[\|=]/.test(res.output)) {
          return { rxLevel: level, raw: res.output };
        }
      }
    }
    return { rxLevel: { ...DEFAULT_RX_LEVEL }, raw: lastOut };
  }

  async function tryAsteriskCommands(commands: string[]): Promise<{
    applied: boolean;
    output: string;
  }> {
    let lastOutput = '';
    for (const cmd of commands) {
      const res = await runAsteriskRx(cmd, 3500);
      lastOutput = res.output || res.error || '';
      if (res.ok && !isCliCommandError(res.output)) {
        return { applied: true, output: res.output || `Executed: ${cmd}` };
      }
    }
    return { applied: false, output: lastOutput };
  }

  // ---------------------------------------------------------------------------
  // GET /api/allstar/simpleusb-tune/status?node=54321
  // ---------------------------------------------------------------------------
  app.get('/api/allstar/simpleusb-tune/status', async (req, res) => {
    if (!requireAdmin(req, res)) return;

    const requestedNode = sanitizeDeviceName(req.query.node);

    if (!deps.isLiveMode()) {
      const payload: SimpleUsbTuneStatusResponse = {
        available: false,
        mode: 'workbench',
        asteriskRunning: false,
        moduleLoaded: false,
        devices: [],
        activeDevice: requestedNode,
        settings: requestedNode ? getConsoleBaseSettings(requestedNode) : null,
        signals: { ...DEFAULT_SIGNALS },
        echoMode: false,
        flashActive: false,
        pttKeyed: false,
        txSafetyRemainingSec: 0,
        rawOutput: '',
        message:
          'Workbench preview mode: Live SimpleUSB Tune Menu connects directly to Asterisk chan_simpleusb.so on your Debian 13 ASL3 host.',
      };
      res.json(payload);
      return;
    }

    const modCheck = await runAsteriskRx('module show like chan_simpleusb', 4000);
    if (!modCheck.ok || modCheck.output.toLowerCase().includes('unable to connect')) {
      const payload: SimpleUsbTuneStatusResponse = {
        available: false,
        mode: 'live-debian',
        asteriskRunning: false,
        moduleLoaded: false,
        devices: [],
        activeDevice: requestedNode,
        settings: requestedNode ? getConsoleBaseSettings(requestedNode) : null,
        signals: { ...DEFAULT_SIGNALS },
        echoMode: false,
        flashActive: false,
        pttKeyed: false,
        txSafetyRemainingSec: 0,
        rawOutput: modCheck.output || modCheck.error || '',
        message: 'Asterisk is not reachable. Ensure asterisk.service is running before opening SimpleUSB Tune Menu.',
      };
      res.json(payload);
      return;
    }

    const moduleLoaded = /chan_simpleusb\.so/i.test(modCheck.output) && !/0 modules loaded/i.test(modCheck.output);
    if (!moduleLoaded) {
      const payload: SimpleUsbTuneStatusResponse = {
        available: false,
        mode: 'live-debian',
        asteriskRunning: true,
        moduleLoaded: false,
        devices: [],
        activeDevice: requestedNode,
        settings: requestedNode ? getConsoleBaseSettings(requestedNode) : null,
        signals: { ...DEFAULT_SIGNALS },
        echoMode: false,
        flashActive: false,
        pttKeyed: false,
        txSafetyRemainingSec: 0,
        rawOutput: modCheck.output,
        message:
          'chan_simpleusb.so is not currently loaded in Asterisk. Deploy your SimpleUSB node configuration and restart Asterisk to enable live tuning.',
      };
      res.json(payload);
      return;
    }

    await probeCapabilities(true);
    const devInfo = await ensureActiveDevice(requestedNode);
    const effectiveDevice = devInfo.activeDevice || requestedNode;
    const [paramRes, sigRes] = await Promise.all([
      readLiveParameters(effectiveDevice),
      readLiveSignals(),
    ]);

    const payload: SimpleUsbTuneStatusResponse = {
      available: true,
      mode: 'live-debian',
      asteriskRunning: true,
      moduleLoaded: true,
      devices: devInfo.devices,
      activeDevice: effectiveDevice,
      settings: paramRes.settings,
      signals: sigRes.signals,
      echoMode: paramRes.echoMode,
      flashActive: activeTxSafety?.mode === 'flash',
      pttKeyed: activeTxSafety !== null || sigRes.signals.ptt === 'KEYED',
      txSafetyRemainingSec: getTxSafetyRemainingSec(),
      rawOutput: [devInfo.raw, paramRes.raw, sigRes.raw].filter(Boolean).join('\n').slice(0, 4000),
      message: effectiveDevice
        ? `Connected to live chan_simpleusb.so — active device [${effectiveDevice}].`
        : 'Connected to chan_simpleusb.so (no active SimpleUSB stanza selected yet).',
    };
    res.json(payload);
  });

  // ---------------------------------------------------------------------------
  // GET /api/allstar/simpleusb-tune/meter?node=54321
  // ---------------------------------------------------------------------------
  app.get('/api/allstar/simpleusb-tune/meter', async (req, res) => {
    if (!requireAdmin(req, res)) return;

    const requestedNode = sanitizeDeviceName(req.query.node);
    if (!deps.isLiveMode()) {
      const payload: SimpleUsbTuneMeterResponse = {
        available: false,
        polledAt: new Date().toISOString(),
        activeDevice: requestedNode,
        rxLevel: { ...DEFAULT_RX_LEVEL },
        signals: { ...DEFAULT_SIGNALS },
        flashActive: false,
        pttKeyed: false,
        txSafetyRemainingSec: 0,
        message: 'Live RX meter requires a live Debian 13 ASL3 host.',
      };
      res.json(payload);
      return;
    }

    if (requestedNode && requestedNode !== lastSelectedDevice) {
      await ensureActiveDevice(requestedNode);
    }

    const [meterRes, sigRes] = await Promise.all([readLiveRxMeter(), readLiveSignals()]);

    const payload: SimpleUsbTuneMeterResponse = {
      available: true,
      polledAt: new Date().toISOString(),
      activeDevice: lastSelectedDevice || requestedNode,
      rxLevel: meterRes.rxLevel,
      signals: sigRes.signals,
      flashActive: activeTxSafety?.mode === 'flash',
      pttKeyed: activeTxSafety !== null || sigRes.signals.ptt === 'KEYED',
      txSafetyRemainingSec: getTxSafetyRemainingSec(),
      rawMeterLine: meterRes.raw.split(/\r?\n/)[0]?.slice(0, 140),
    };
    res.json(payload);
  });

  // ---------------------------------------------------------------------------
  // POST /api/allstar/simpleusb-tune/set
  // ---------------------------------------------------------------------------
  app.post('/api/allstar/simpleusb-tune/set', async (req, res) => {
    if (!requireAdmin(req, res)) return;

    const body = (req.body ?? {}) as { node?: unknown; param?: unknown; value?: unknown };
    const device = sanitizeDeviceName(body.node);
    if (!device) {
      res.status(400).json({ ok: false, error: 'Invalid or missing SimpleUSB node/device name.' });
      return;
    }

    const allowedParams: SimpleUsbTuneParamKey[] = [
      'rxmixerset',
      'txmixaset',
      'txmixbset',
      'rxboost',
      'preemphasis',
      'deemphasis',
      'plfilter',
      'carrierfrom',
      'ctcssfrom',
      'invertptt',
      'duplex',
      'rxaudiodelay',
      'rxondelay',
      'txmixa',
      'txmixb',
    ];
    const param = typeof body.param === 'string' ? (body.param.trim() as SimpleUsbTuneParamKey) : null;
    if (!param || !allowedParams.includes(param)) {
      res.status(400).json({ ok: false, error: 'Unsupported SimpleUSB tune parameter.' });
      return;
    }

    // Validate & normalize value strictly by parameter type
    const patch: Partial<SimpleUsbNodeSettings> = {};
    let cliCandidates: string[] = [];

    if (param === 'rxmixerset') {
      const v = parseIntClamped(body.value, 500, 0, 999);
      patch.rxmixerset = v;
      cliCandidates = [
        `susb tune rxvoice ${v}`,
        `susb tune rxmixerset ${v}`,
        `susb tune menu-support a${v}`,
      ];
    } else if (param === 'txmixaset') {
      const v = parseIntClamped(body.value, 500, 0, 999);
      patch.txmixaset = v;
      cliCandidates = [
        `susb tune txa ${v}`,
        `susb tune txmixaset ${v}`,
        `susb tune menu-support b${v}`,
      ];
    } else if (param === 'txmixbset') {
      const v = parseIntClamped(body.value, 500, 0, 999);
      patch.txmixbset = v;
      cliCandidates = [
        `susb tune txb ${v}`,
        `susb tune txmixbset ${v}`,
        `susb tune menu-support c${v}`,
      ];
    } else if (param === 'rxaudiodelay') {
      const v = parseIntClamped(body.value, 0, 0, 24);
      patch.rxaudiodelay = v;
      cliCandidates = [`susb tune rxaudiodelay ${v}`];
    } else if (param === 'rxondelay') {
      const v = parseIntClamped(body.value, 0, 0, 100);
      patch.rxondelay = v;
      cliCandidates = [`susb tune rxondelay ${v}`];
    } else if (
      param === 'rxboost' ||
      param === 'preemphasis' ||
      param === 'deemphasis' ||
      param === 'plfilter' ||
      param === 'invertptt' ||
      param === 'duplex'
    ) {
      const b = parseBoolLoose(body.value as boolean | string | number, false);
      patch[param] = b;
      const yn = b ? 'yes' : 'no';
      const numFlag = b ? '1' : '0';
      cliCandidates = [
        `susb tune ${param} ${yn}`,
        `susb tune ${param} ${numFlag}`,
      ];
    } else if (param === 'carrierfrom') {
      const s = String(body.value ?? '').trim().toLowerCase();
      if (!['no', 'usb', 'usbinvert', 'vox'].includes(s)) {
        res.status(400).json({ ok: false, error: 'Invalid carrierfrom value.' });
        return;
      }
      patch.carrierfrom = s as SimpleUsbNodeSettings['carrierfrom'];
      cliCandidates = [`susb tune carrierfrom ${s}`];
    } else if (param === 'ctcssfrom') {
      const s = String(body.value ?? '').trim().toLowerCase();
      if (!['no', 'usb', 'usbinvert'].includes(s)) {
        res.status(400).json({ ok: false, error: 'Invalid ctcssfrom value.' });
        return;
      }
      patch.ctcssfrom = s as SimpleUsbNodeSettings['ctcssfrom'];
      cliCandidates = [`susb tune ctcssfrom ${s}`];
    } else if (param === 'txmixa' || param === 'txmixb') {
      const s = String(body.value ?? '').trim().toLowerCase();
      if (!['no', 'voice', 'tone', 'composite', 'auxvoice'].includes(s)) {
        res.status(400).json({ ok: false, error: `Invalid ${param} value.` });
        return;
      }
      patch[param] = s as SimpleUsbNodeSettings['txmixa'];
      cliCandidates = [`susb tune ${param} ${s}`];
    }

    if (!deps.isLiveMode()) {
      res.status(409).json({
        ok: false,
        error: 'Live SimpleUSB parameter tuning requires a live Debian 13 ASL3 host.',
      });
      return;
    }

    await ensureActiveDevice(device);
    const cliAttempt = await tryAsteriskCommands(cliCandidates);

    if (cliAttempt.applied) {
      const updated = deps.onSyncNodeSimpleUsb(device, patch);
      const payload: SimpleUsbTuneActionResponse = {
        ok: true,
        param,
        appliedVia: 'susb-cli',
        activeDevice: device,
        settings: updated ?? { ...getConsoleBaseSettings(device), ...patch },
        rawOutput: cliAttempt.output,
        message: `Applied ${param} = ${String(patch[param])} live via Asterisk chan_simpleusb.`,
      };
      res.json(payload);
      return;
    }

    // Fallback: persist to simpleusb.conf and reload chan_simpleusb.so cleanly
    const updated = deps.onSyncNodeSimpleUsb(device, patch);
    const writeRes = await deps.writeSimpleUsbConf();
    const reloadRes = await runAsteriskRx('module reload chan_simpleusb.so', 5000);
    const payload: SimpleUsbTuneActionResponse = {
      ok: writeRes.ok && reloadRes.ok,
      param,
      appliedVia: 'simpleusb-reload',
      activeDevice: device,
      settings: updated ?? { ...getConsoleBaseSettings(device), ...patch },
      rawOutput: [cliAttempt.output, reloadRes.output].filter(Boolean).join('\n').trim(),
      message: writeRes.ok
        ? `Updated ${param} = ${String(patch[param])} in /etc/asterisk/simpleusb.conf and reloaded chan_simpleusb.so.`
        : writeRes.warning || 'Failed to update /etc/asterisk/simpleusb.conf.',
    };
    res.json(payload);
  });

  // ---------------------------------------------------------------------------
  // POST /api/allstar/simpleusb-tune/action
  // ---------------------------------------------------------------------------
  app.post('/api/allstar/simpleusb-tune/action', async (req, res) => {
    if (!requireAdmin(req, res)) return;

    const body = (req.body ?? {}) as { node?: unknown; action?: unknown };
    const device = sanitizeDeviceName(body.node);
    const action = typeof body.action === 'string' ? body.action.trim() : '';
    const allowedActions = [
      'select',
      'flash-start',
      'flash-stop',
      'key',
      'unkey',
      'echo-toggle',
      'save',
      'reload',
    ];
    if (!device) {
      res.status(400).json({ ok: false, error: 'Invalid or missing SimpleUSB node/device name.' });
      return;
    }
    if (!allowedActions.includes(action)) {
      res.status(400).json({ ok: false, error: 'Unsupported SimpleUSB tune action.' });
      return;
    }

    if (!deps.isLiveMode()) {
      res.status(409).json({
        ok: false,
        error: 'Live SimpleUSB actions require a live Debian 13 ASL3 host.',
      });
      return;
    }

    await ensureActiveDevice(device);

    if (action === 'select') {
      const [paramRes, sigRes] = await Promise.all([
        readLiveParameters(device),
        readLiveSignals(),
      ]);
      const payload: SimpleUsbTuneActionResponse = {
        ok: true,
        action,
        appliedVia: 'susb-cli',
        activeDevice: device,
        settings: paramRes.settings,
        signals: sigRes.signals,
        echoMode: paramRes.echoMode,
        flashActive: activeTxSafety?.mode === 'flash',
        pttKeyed: activeTxSafety !== null || sigRes.signals.ptt === 'KEYED',
        txSafetyRemainingSec: getTxSafetyRemainingSec(),
        rawOutput: paramRes.raw,
        message: `Selected active SimpleUSB device [${device}].`,
      };
      res.json(payload);
      return;
    }

    if (action === 'flash-start') {
      const attempt = await tryAsteriskCommands(['susb tune menu-support f', 'susb tune flash', 'susb key']);
      if (attempt.applied) {
        armTxSafety(device, 'flash');
        deps.appendConsoleLog(
          'asterisk.service',
          'INFO',
          `SimpleUSB Tune: Started Flash/PTT test on device [${device}] (${TX_SAFETY_TIMEOUT_MS / 1000}s auto-unkey safety).`
        );
      }
      const sigRes = await readLiveSignals();
      const payload: SimpleUsbTuneActionResponse = {
        ok: attempt.applied,
        action,
        appliedVia: 'susb-cli',
        activeDevice: device,
        settings: null,
        signals: sigRes.signals,
        flashActive: activeTxSafety?.mode === 'flash',
        pttKeyed: activeTxSafety !== null,
        txSafetyRemainingSec: getTxSafetyRemainingSec(),
        rawOutput: attempt.output,
        message: attempt.applied
          ? `Flash / PTT test active on [${device}] (auto-unkeys in ${TX_SAFETY_TIMEOUT_MS / 1000}s).`
          : `Could not start Flash test: ${attempt.output || 'command rejected by chan_simpleusb'}`,
      };
      res.json(payload);
      return;
    }

    if (action === 'flash-stop' || action === 'unkey') {
      await clearTxSafety(true);
      const unkeyRes = await runAsteriskRx('susb unkey', 3000);
      const sigRes = await readLiveSignals();
      const payload: SimpleUsbTuneActionResponse = {
        ok: true,
        action,
        appliedVia: 'susb-cli',
        activeDevice: device,
        settings: null,
        signals: sigRes.signals,
        flashActive: false,
        pttKeyed: false,
        txSafetyRemainingSec: 0,
        rawOutput: unkeyRes.output,
        message: `PTT unkeyed on SimpleUSB device [${device}].`,
      };
      res.json(payload);
      return;
    }

    if (action === 'key') {
      const attempt = await tryAsteriskCommands(['susb key']);
      if (attempt.applied) {
        armTxSafety(device, 'ptt');
        deps.appendConsoleLog(
          'asterisk.service',
          'INFO',
          `SimpleUSB Tune: Keyed PTT on device [${device}] (${TX_SAFETY_TIMEOUT_MS / 1000}s auto-unkey safety).`
        );
      }
      const sigRes = await readLiveSignals();
      const payload: SimpleUsbTuneActionResponse = {
        ok: attempt.applied,
        action,
        appliedVia: 'susb-cli',
        activeDevice: device,
        settings: null,
        signals: sigRes.signals,
        flashActive: false,
        pttKeyed: activeTxSafety !== null,
        txSafetyRemainingSec: getTxSafetyRemainingSec(),
        rawOutput: attempt.output,
        message: attempt.applied
          ? `PTT keyed on [${device}] (auto-unkeys in ${TX_SAFETY_TIMEOUT_MS / 1000}s).`
          : `Could not key PTT: ${attempt.output || 'susb key failed'}`,
      };
      res.json(payload);
      return;
    }

    if (action === 'echo-toggle') {
      const attempt = await tryAsteriskCommands(['susb tune menu-support e', 'susb tune echo']);
      if (attempt.applied) {
        lastEchoMode = !lastEchoMode;
        if (/enabled|on|\b1\b/i.test(attempt.output)) lastEchoMode = true;
        else if (/disabled|off|\b0\b/i.test(attempt.output)) lastEchoMode = false;
      }
      const payload: SimpleUsbTuneActionResponse = {
        ok: attempt.applied,
        action,
        appliedVia: 'susb-cli',
        activeDevice: device,
        settings: null,
        echoMode: lastEchoMode,
        rawOutput: attempt.output,
        message: attempt.applied
          ? `Echo Test Mode ${lastEchoMode ? 'ENABLED' : 'DISABLED'} on [${device}].`
          : `Could not toggle Echo Test Mode: ${attempt.output || 'command unsupported'}`,
      };
      res.json(payload);
      return;
    }

    if (action === 'save') {
      // 1) Read live settings from Asterisk first
      const liveParams = await readLiveParameters(device);
      // 2) Run `susb tune save` so Asterisk writes live tune settings
      const saveAttempt = await tryAsteriskCommands(['susb tune save', 'susb tune menu-support w']);
      // 3) Sync tuned values back into WebGUI Node Configuration state + write simpleusb.conf so future deploys keep them
      const synced = deps.onSyncNodeSimpleUsb(device, liveParams.settings);
      const writeRes = await deps.writeSimpleUsbConf();

      deps.appendConsoleLog(
        'asterisk.service',
        'INFO',
        `SimpleUSB Tune saved for device [${device}] (rxmixerset=${liveParams.settings.rxmixerset}, txmixaset=${liveParams.settings.txmixaset}, txmixbset=${liveParams.settings.txmixbset}).`
      );

      const payload: SimpleUsbTuneActionResponse = {
        ok: saveAttempt.applied || writeRes.ok,
        action,
        appliedVia: saveAttempt.applied ? 'susb-cli' : 'console-sync',
        activeDevice: device,
        settings: synced ?? liveParams.settings,
        syncedToConsole: Boolean(synced),
        rawOutput: saveAttempt.output,
        message: saveAttempt.applied
          ? `Saved live SimpleUSB tuning via "susb tune save" and synced levels back to Node ${device} configuration.`
          : writeRes.ok
          ? `Synced SimpleUSB levels to /etc/asterisk/simpleusb.conf and Node ${device} configuration.`
          : `Could not save SimpleUSB tuning: ${saveAttempt.output || writeRes.warning || 'unknown error'}`,
      };
      res.json(payload);
      return;
    }

    if (action === 'reload') {
      const reloadRes = await runAsteriskRx('module reload chan_simpleusb.so', 5000);
      const paramRes = await readLiveParameters(device);
      const payload: SimpleUsbTuneActionResponse = {
        ok: reloadRes.ok,
        action,
        appliedVia: 'simpleusb-reload',
        activeDevice: device,
        settings: paramRes.settings,
        echoMode: paramRes.echoMode,
        rawOutput: reloadRes.output,
        message: reloadRes.ok
          ? `Reloaded chan_simpleusb.so for device [${device}].`
          : `Failed to reload chan_simpleusb.so: ${reloadRes.error || reloadRes.output}`,
      };
      res.json(payload);
      return;
    }
  });

  return {
    cleanup: () => {
      void clearTxSafety(true);
    },
  };
}
