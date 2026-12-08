import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { Express, Request, Response } from 'express';
import type {
  PbxConfig,
  PbxExtension,
  PbxExtensionRegistration,
  PbxStateResponse,
  PbxTransport,
  PbxUfwPortStatus,
  UfwStatusResponse,
} from '../types/dvswitch.ts';
import {
  addCustomUfwRule,
  inspectUfwStatus,
  validateUfwFrom,
  type UfwStateInput,
} from './ufwEngine.ts';

const execFileAsync = promisify(execFile);

const EXTENSION_RE = /^\d{3,5}$/;
const RESERVED_EXTENSIONS = new Set(['000', '112', '911', '999', '988', '411', '611']);
const CALLSIGN_RE = /^[A-Z0-9/-]{0,16}$/;
const SECRET_ALLOWED_RE = /^[A-Za-z0-9!@#$%^&*_+-]{8,64}$/;
const SAFE_HOST_RE = /^[A-Za-z0-9.-]{0,128}$/;
const IPV4_CIDR_RE =
  /^(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)(?:\/(?:3[0-2]|[12]?\d))?$/;
const ALLOWED_CODECS = new Set(['ulaw', 'alaw', 'g722', 'gsm', 'opus']);

export const DEFAULT_PBX_CONFIG: PbxConfig = {
  enabled: true,
  sipPort: 5060,
  enableTcp: false,
  rtpStartPort: 10000,
  rtpEndPort: 20000,
  ringTimeoutSec: 30,
  allowSourceCidr: 'any',
  externalAddress: '',
  localNet: '192.168.0.0/16,10.0.0.0/8,172.16.0.0/12',
  outboundTrunksDisabled: true,
};

interface PersistedPbxStore {
  config: PbxConfig;
  extensions: PbxExtension[];
  lastAppliedAt: string | null;
  lastApplyError: string | null;
}

export interface PbxEngineDeps {
  rootDir: string;
  deployedConfigDir: string;
  isLiveMode: () => boolean;
  canRunLiveUfw: () => boolean;
  isDemoMode: () => boolean;
  isModuleEnabled: () => boolean;
  getHostLocalIp: () => string;
  buildUfwStateInput: () => UfwStateInput;
  requireAdminSession: (req: Request, res: Response) => boolean;
  appendConsoleLog: (unit: string, level: 'INFO' | 'WARN' | 'ERROR', message: string) => void;
  onConfigChanged?: (reason: string) => void;
}

export interface PbxEngineHandle {
  getConfig: () => PbxConfig;
  reloadFromDisk: () => void;
}

function generateSipSecret(length = 16): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
  const bytes = crypto.randomBytes(length);
  let out = '';
  for (let i = 0; i < length; i++) {
    out += alphabet[bytes[i] % alphabet.length];
  }
  return out;
}

/** Strip any character that could break or inject into Asterisk INI / CallerID syntax */
function sanitizeIniText(raw: unknown, maxLen: number): string {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/[\r\n\0;"'`\\[\]<>]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function sanitizeCallsign(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const cleaned = raw.trim().toUpperCase().replace(/[^A-Z0-9/-]/g, '').slice(0, 16);
  return CALLSIGN_RE.test(cleaned) ? cleaned : '';
}

function sanitizeLocalNetList(raw: unknown, fallback: string): string {
  if (typeof raw !== 'string') return fallback;
  const parts = raw
    .split(',')
    .map((s) => s.trim())
    .filter((s) => IPV4_CIDR_RE.test(s));
  if (parts.length === 0) return fallback;
  return Array.from(new Set(parts)).slice(0, 8).join(',');
}

function sanitizeCodecs(raw: unknown): string[] {
  if (!Array.isArray(raw)) return ['ulaw', 'alaw', 'g722'];
  const list = raw
    .map((c) => (typeof c === 'string' ? c.trim().toLowerCase() : ''))
    .filter((c) => ALLOWED_CODECS.has(c));
  return list.length > 0 ? Array.from(new Set(list)) : ['ulaw', 'alaw', 'g722'];
}

export function sanitizePbxConfig(
  raw: unknown,
  fallback: PbxConfig = DEFAULT_PBX_CONFIG
): PbxConfig {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const sipPortRaw =
    typeof obj.sipPort === 'number' && Number.isFinite(obj.sipPort)
      ? Math.round(obj.sipPort)
      : fallback.sipPort;
  const rtpStartRaw =
    typeof obj.rtpStartPort === 'number' && Number.isFinite(obj.rtpStartPort)
      ? Math.round(obj.rtpStartPort)
      : fallback.rtpStartPort;
  const rtpEndRaw =
    typeof obj.rtpEndPort === 'number' && Number.isFinite(obj.rtpEndPort)
      ? Math.round(obj.rtpEndPort)
      : fallback.rtpEndPort;
  const ringRaw =
    typeof obj.ringTimeoutSec === 'number' && Number.isFinite(obj.ringTimeoutSec)
      ? Math.round(obj.ringTimeoutSec)
      : fallback.ringTimeoutSec;

  const sipPort = Math.max(1024, Math.min(65535, sipPortRaw));
  const rtpStartPort = Math.max(1024, Math.min(65400, rtpStartRaw));
  const rtpEndPort = Math.max(rtpStartPort + 20, Math.min(65535, rtpEndRaw));
  const ringTimeoutSec = Math.max(10, Math.min(120, ringRaw));

  const validatedFrom = validateUfwFrom(obj.allowSourceCidr);
  const allowSourceCidr = validatedFrom ?? fallback.allowSourceCidr ?? 'any';

  const extAddrRaw =
    typeof obj.externalAddress === 'string' ? obj.externalAddress.trim().slice(0, 128) : fallback.externalAddress;
  const externalAddress = SAFE_HOST_RE.test(extAddrRaw) ? extAddrRaw : fallback.externalAddress;

  return {
    enabled: typeof obj.enabled === 'boolean' ? obj.enabled : fallback.enabled,
    sipPort,
    enableTcp: typeof obj.enableTcp === 'boolean' ? obj.enableTcp : fallback.enableTcp,
    rtpStartPort,
    rtpEndPort,
    ringTimeoutSec,
    allowSourceCidr,
    externalAddress,
    localNet: sanitizeLocalNetList(obj.localNet, fallback.localNet),
    outboundTrunksDisabled: true,
  };
}

function formatCallerId(ext: PbxExtension): string {
  const call = sanitizeCallsign(ext.callsign);
  const name = sanitizeIniText(ext.name, 48);
  let label = '';
  if (call && name) {
    label = `${call} - ${name}`;
  } else if (call) {
    label = call;
  } else if (name) {
    label = name;
  } else {
    label = `Extension ${ext.extension}`;
  }
  return `"${label}" <${ext.extension}>`;
}

export function generatePjsipPbxConf(config: PbxConfig, extensions: PbxExtension[]): string {
  const localNets = config.localNet
    .split(',')
    .map((s) => s.trim())
    .filter((s) => IPV4_CIDR_RE.test(s));

  const lines: string[] = [
    '; ============================================================================',
    '; DVSwitch Console — Internal PBX (Asterisk PJSIP)',
    '; STRICTLY INTERNAL: Local extensions only — NO PSTN / NO OUTSIDE TRUNKS',
    '; Managed automatically via /etc/asterisk/pjsip.d/dvswitch-pbx.conf',
    '; ============================================================================',
    '',
  ];

  if (!config.enabled) {
    lines.push('; Internal PBX is currently disabled in DVSwitch Console.');
    return lines.join('\n') + '\n';
  }

  lines.push('[dvswitch-pbx-udp]');
  lines.push('type=transport');
  lines.push('protocol=udp');
  lines.push(`bind=0.0.0.0:${config.sipPort}`);
  for (const net of localNets) {
    lines.push(`local_net=${net}`);
  }
  if (config.externalAddress) {
    lines.push(`external_media_address=${config.externalAddress}`);
    lines.push(`external_signaling_address=${config.externalAddress}`);
  }
  lines.push('');

  if (config.enableTcp) {
    lines.push('[dvswitch-pbx-tcp]');
    lines.push('type=transport');
    lines.push('protocol=tcp');
    lines.push(`bind=0.0.0.0:${config.sipPort}`);
    for (const net of localNets) {
      lines.push(`local_net=${net}`);
    }
    if (config.externalAddress) {
      lines.push(`external_media_address=${config.externalAddress}`);
      lines.push(`external_signaling_address=${config.externalAddress}`);
    }
    lines.push('');
  }

  const enabledExts = extensions
    .filter((e) => e.enabled && EXTENSION_RE.test(e.extension))
    .sort((a, b) => Number(a.extension) - Number(b.extension));

  if (enabledExts.length === 0) {
    lines.push('; No enabled phone extensions configured yet.');
    return lines.join('\n') + '\n';
  }

  for (const ext of enabledExts) {
    const transportName =
      ext.transport === 'tcp' && config.enableTcp ? 'dvswitch-pbx-tcp' : 'dvswitch-pbx-udp';
    const allowCodecs = sanitizeCodecs(ext.codecs).join(',');
    const callerid = formatCallerId(ext);
    const maxContacts = Math.max(1, Math.min(5, Math.round(ext.maxContacts || 2)));

    lines.push(`; --- Extension ${ext.extension}: ${ext.callsign || 'N/A'} ${ext.name || ''} ---`.trim());
    lines.push(`[${ext.extension}]`);
    lines.push('type=endpoint');
    lines.push(`transport=${transportName}`);
    lines.push('context=dvswitch-pbx-internal');
    lines.push('disallow=all');
    lines.push(`allow=${allowCodecs}`);
    lines.push(`auth=${ext.extension}-auth`);
    lines.push(`aors=${ext.extension}`);
    lines.push(`callerid=${callerid}`);
    lines.push('direct_media=no');
    lines.push('rtp_symmetric=yes');
    lines.push('force_rport=yes');
    lines.push('rewrite_contact=yes');
    lines.push('dtmf_mode=rfc4733');
    lines.push('');
    lines.push(`[${ext.extension}-auth]`);
    lines.push('type=auth');
    lines.push('auth_type=userpass');
    lines.push(`username=${ext.extension}`);
    lines.push(`password=${ext.secret}`);
    lines.push('');
    lines.push(`[${ext.extension}]`);
    lines.push('type=aor');
    lines.push(`max_contacts=${maxContacts}`);
    lines.push('remove_existing=yes');
    lines.push('qualify_frequency=60');
    lines.push('');
  }

  return lines.join('\n');
}

export function generateExtensionsPbxConf(config: PbxConfig, extensions: PbxExtension[]): string {
  const lines: string[] = [
    '; ============================================================================',
    '; DVSwitch Console — Internal PBX Dialplan',
    '; STRICTLY INTERNAL: Extension-to-extension calling only — NO PSTN / NO TRUNKS',
    '; Managed automatically via /etc/asterisk/extensions.d/dvswitch-pbx.conf',
    '; ============================================================================',
    '',
    '[dvswitch-pbx-internal]',
  ];

  if (!config.enabled) {
    lines.push('; Internal PBX is currently disabled in DVSwitch Console.');
    return lines.join('\n') + '\n';
  }

  const enabledExts = extensions
    .filter((e) => e.enabled && EXTENSION_RE.test(e.extension))
    .sort((a, b) => Number(a.extension) - Number(b.extension));

  const timeout = Math.max(10, Math.min(120, Math.round(config.ringTimeoutSec || 30)));

  if (enabledExts.length === 0) {
    lines.push('; Add extensions in DVSwitch Console -> PBX to populate internal dialing.');
  } else {
    for (const ext of enabledExts) {
      const label = sanitizeIniText(`${ext.callsign} ${ext.name}`.trim(), 64) || `Ext ${ext.extension}`;
      lines.push(`; ${label}`);
      lines.push(`exten => ${ext.extension},1,NoOp(Internal PBX call to ${ext.extension} - ${label})`);
      lines.push(` same => n,Dial(PJSIP/${ext.extension},${timeout})`);
      lines.push(' same => n,Congestion(5)');
      lines.push(' same => n,Hangup()');
      lines.push('');
    }
  }

  lines.push('; --- Internal Utility Codes ---');
  lines.push('; *43 = Audio Echo Test');
  lines.push('exten => *43,1,Answer()');
  lines.push(' same => n,Wait(1)');
  lines.push(' same => n,Playback(demo-echotest)');
  lines.push(' same => n,Echo()');
  lines.push(' same => n,Hangup()');
  lines.push('');
  lines.push('; *65 = Speak Your Extension Number');
  lines.push('exten => *65,1,Answer()');
  lines.push(' same => n,Wait(1)');
  lines.push(' same => n,SayDigits(${CALLERID(num)})');
  lines.push(' same => n,Hangup()');
  lines.push('');
  lines.push('; --- Hard Block: No Outside Line / PSTN / External Trunks ---');
  lines.push('exten => _9.,1,NoOp(Blocked outbound PSTN dial attempt: ${EXTEN})');
  lines.push(' same => n,Answer()');
  lines.push(' same => n,Playback(ss-noservice)');
  lines.push(' same => n,Hangup()');
  lines.push('exten => _1NXXNXXXXXX,1,NoOp(Blocked NANP outbound dial attempt: ${EXTEN})');
  lines.push(' same => n,Answer()');
  lines.push(' same => n,Playback(ss-noservice)');
  lines.push(' same => n,Hangup()');
  lines.push('exten => _NXXNXXXXXX,1,NoOp(Blocked 10-digit outbound dial attempt: ${EXTEN})');
  lines.push(' same => n,Answer()');
  lines.push(' same => n,Playback(ss-noservice)');
  lines.push(' same => n,Hangup()');
  lines.push('exten => _011.,1,NoOp(Blocked international dial attempt: ${EXTEN})');
  lines.push(' same => n,Answer()');
  lines.push(' same => n,Playback(ss-noservice)');
  lines.push(' same => n,Hangup()');
  lines.push('');

  return lines.join('\n');
}

export function generateRtpPbxPreview(config: PbxConfig): string {
  return [
    '; /etc/asterisk/rtp.conf [general] RTP media range',
    '[general]',
    `rtpstart=${config.rtpStartPort}`,
    `rtpend=${config.rtpEndPort}`,
    '',
  ].join('\n');
}

function ensureTryIncludeLine(filePath: string, includeLine: string): boolean {
  const backupPath = `${filePath}.dvswitch.bak`;
  let current = '';
  if (fs.existsSync(filePath)) {
    current = fs.readFileSync(filePath, 'utf8');
    if (!fs.existsSync(backupPath)) {
      fs.copyFileSync(filePath, backupPath);
    }
  }
  const hasLine = current
    .split(/\r?\n/)
    .some((line) => line.trim().toLowerCase() === includeLine.toLowerCase());
  if (hasLine) return false;
  const suffix = current.endsWith('\n') || current.length === 0 ? '' : '\n';
  const next = `${current}${suffix}\n; Added by DVSwitch Console Internal PBX\n${includeLine}\n`;
  fs.writeFileSync(filePath, next, { encoding: 'utf8', mode: 0o640 });
  return true;
}

function patchRtpConf(filePath: string, rtpStart: number, rtpEnd: number): void {
  const backupPath = `${filePath}.dvswitch.bak`;
  if (!fs.existsSync(filePath)) {
    fs.writeFileSync(filePath, generateRtpPbxPreview({ ...DEFAULT_PBX_CONFIG, rtpStartPort: rtpStart, rtpEndPort: rtpEnd }), {
      encoding: 'utf8',
      mode: 0o640,
    });
    return;
  }
  const current = fs.readFileSync(filePath, 'utf8');
  if (!fs.existsSync(backupPath)) {
    fs.copyFileSync(filePath, backupPath);
  }
  let updated = current;
  if (/^\s*rtpstart\s*=/im.test(updated)) {
    updated = updated.replace(/^\s*rtpstart\s*=.*$/im, `rtpstart=${rtpStart}`);
  } else if (/^\s*\[general\]/im.test(updated)) {
    updated = updated.replace(/^\s*\[general\]\s*$/im, `[general]\nrtpstart=${rtpStart}`);
  } else {
    updated += `\n[general]\nrtpstart=${rtpStart}\n`;
  }

  if (/^\s*rtpend\s*=/im.test(updated)) {
    updated = updated.replace(/^\s*rtpend\s*=.*$/im, `rtpend=${rtpEnd}`);
  } else {
    updated = updated.replace(/^\s*rtpstart\s*=.*$/im, (m) => `${m}\nrtpend=${rtpEnd}`);
  }

  if (updated !== current) {
    fs.writeFileSync(filePath, updated, { encoding: 'utf8', mode: 0o640 });
  }
}

export function registerPbxRoutes(app: Express, deps: PbxEngineDeps): PbxEngineHandle {
  const storePath = path.join(deps.rootDir, 'dvswitch-pbx.json');

  const createDefaultStore = (): PersistedPbxStore => ({
    config: { ...DEFAULT_PBX_CONFIG },
    extensions: [],
    lastAppliedAt: null,
    lastApplyError: null,
  });

  const loadStoreFromDisk = (): PersistedPbxStore => {
    try {
      if (!fs.existsSync(storePath)) return createDefaultStore();
      const raw = JSON.parse(fs.readFileSync(storePath, 'utf8')) as Partial<PersistedPbxStore>;
      const config = sanitizePbxConfig(raw.config, DEFAULT_PBX_CONFIG);
      const seenExt = new Set<string>();
      const extensions: PbxExtension[] = [];
      if (Array.isArray(raw.extensions)) {
        for (const item of raw.extensions) {
          if (!item || typeof item !== 'object') continue;
          const rec = item as unknown as Record<string, unknown>;
          const extNum = typeof rec.extension === 'string' ? rec.extension.trim() : '';
          if (!EXTENSION_RE.test(extNum) || RESERVED_EXTENSIONS.has(extNum) || seenExt.has(extNum)) {
            continue;
          }
          seenExt.add(extNum);
          const rawSecret = typeof rec.secret === 'string' ? rec.secret.trim() : '';
          extensions.push({
            id:
              typeof rec.id === 'string' && rec.id.trim()
                ? rec.id.trim().slice(0, 64)
                : `pbx-ext-${extNum}`,
            extension: extNum,
            callsign: sanitizeCallsign(rec.callsign),
            name: sanitizeIniText(rec.name, 48),
            secret: SECRET_ALLOWED_RE.test(rawSecret) ? rawSecret : generateSipSecret(),
            transport: rec.transport === 'tcp' ? 'tcp' : 'udp',
            codecs: sanitizeCodecs(rec.codecs),
            maxContacts:
              typeof rec.maxContacts === 'number' && Number.isFinite(rec.maxContacts)
                ? Math.max(1, Math.min(5, Math.round(rec.maxContacts)))
                : 2,
            enabled: typeof rec.enabled === 'boolean' ? rec.enabled : true,
            notes: sanitizeIniText(rec.notes, 96),
            createdAt:
              typeof rec.createdAt === 'string' ? rec.createdAt : new Date().toISOString(),
            updatedAt:
              typeof rec.updatedAt === 'string' ? rec.updatedAt : new Date().toISOString(),
          });
          if (extensions.length >= 200) break;
        }
      }
      extensions.sort((a, b) => Number(a.extension) - Number(b.extension));
      return {
        config,
        extensions,
        lastAppliedAt: typeof raw.lastAppliedAt === 'string' ? raw.lastAppliedAt : null,
        lastApplyError: typeof raw.lastApplyError === 'string' ? raw.lastApplyError : null,
      };
    } catch {
      return createDefaultStore();
    }
  };

  let store: PersistedPbxStore = loadStoreFromDisk();

  const persistStore = (opts?: { triggerAutoBackup?: boolean; reason?: string }) => {
    try {
      fs.mkdirSync(path.dirname(storePath), { recursive: true });
      const tmpPath = `${storePath}.tmp.${process.pid}`;
      fs.writeFileSync(tmpPath, JSON.stringify(store, null, 2), { encoding: 'utf8', mode: 0o600 });
      fs.renameSync(tmpPath, storePath);
    } catch (err) {
      deps.appendConsoleLog(
        'dvswitch-webgui',
        'WARN',
        `PBX store save failed: ${(err as Error).message}`
      );
    }
    if (opts?.triggerAutoBackup) {
      deps.onConfigChanged?.(opts.reason || 'Internal PBX configuration updated');
    }
  };

  const queryAsteriskPjsipStatus = async (): Promise<{
    asteriskRunning: boolean;
    pjsipLoaded: boolean;
    registrations: Record<string, PbxExtensionRegistration>;
  }> => {
    const registrations: Record<string, PbxExtensionRegistration> = {};
    for (const ext of store.extensions) {
      registrations[ext.extension] = {
        extension: ext.extension,
        status: deps.isLiveMode() ? 'offline' : 'unknown',
        contactUri: null,
        rttMs: null,
        userAgent: null,
      };
    }

    if (!deps.isLiveMode() || deps.isDemoMode()) {
      return { asteriskRunning: false, pjsipLoaded: false, registrations };
    }

    let asteriskRunning = false;
    let pjsipLoaded = false;
    try {
      await execFileAsync('asterisk', ['-rx', 'core show uptime'], { timeout: 5000 });
      asteriskRunning = true;
    } catch {
      return { asteriskRunning: false, pjsipLoaded: false, registrations };
    }

    try {
      const { stdout: modOut } = await execFileAsync(
        'asterisk',
        ['-rx', 'module show like res_pjsip.so'],
        { timeout: 5000 }
      );
      pjsipLoaded = /res_pjsip\.so/i.test(modOut) && !/\b0 modules loaded\b/i.test(modOut);
    } catch {
      pjsipLoaded = false;
    }

    if (!pjsipLoaded) {
      return { asteriskRunning, pjsipLoaded, registrations };
    }

    try {
      const { stdout } = await execFileAsync('asterisk', ['-rx', 'pjsip show contacts'], {
        timeout: 6000,
      });
      // Typical Asterisk line:
      // Contact:  1001/sip:1001@192.168.1.42:5060  abc123  Avail  12.345
      for (const rawLine of stdout.split(/\r?\n/)) {
        const m = rawLine.match(
          /^\s*Contact:\s*(\d{3,5})\/(\S+)\s+\S+\s+(Avail|Unavail|NonQual|Created)\s+([\d.]+|nan)/i
        );
        if (!m) continue;
        const extNum = m[1];
        if (!registrations[extNum]) continue;
        const contactUri = m[2];
        const stateStr = m[3].toLowerCase();
        const rttNum = Number.parseFloat(m[4]);
        registrations[extNum] = {
          extension: extNum,
          status: stateStr === 'avail' || stateStr === 'nonqual' ? 'registered' : 'offline',
          contactUri,
          rttMs: Number.isFinite(rttNum) ? Math.round(rttNum * 10) / 10 : null,
          userAgent: null,
        };
      }
    } catch {
      // Non-fatal
    }

    return { asteriskRunning, pjsipLoaded, registrations };
  };

  const buildPbxUfwSummary = (ufwStatus: UfwStatusResponse): PbxStateResponse['ufw'] => {
    const pbxExpected = ufwStatus.expectedRules.filter((r) => r.category === 'pbx');
    const ports: PbxUfwPortStatus[] = pbxExpected.map((r) => {
      const matchedActive =
        r.matchedRuleNum !== null
          ? ufwStatus.activeRules.find((ar) => ar.num === r.matchedRuleNum)
          : undefined;
      return {
        portSpec: r.portSpec,
        proto: r.proto,
        label: r.service,
        comment: r.comment,
        open: r.status === 'open',
        matchedRuleNum: r.matchedRuleNum,
        from: matchedActive?.from ?? store.config.allowSourceCidr,
      };
    });
    return {
      installed: ufwStatus.installed,
      active: ufwStatus.active,
      ports,
      missingCount: ports.filter((p) => !p.open).length,
    };
  };

  const buildStatePayload = async (): Promise<PbxStateResponse> => {
    const [ast, ufwStatus] = await Promise.all([
      queryAsteriskPjsipStatus(),
      inspectUfwStatus(deps.buildUfwStateInput(), deps.canRunLiveUfw()),
    ]);

    return {
      config: { ...store.config, outboundTrunksDisabled: true },
      extensions: [...store.extensions].sort((a, b) => Number(a.extension) - Number(b.extension)),
      registrations: ast.registrations,
      hostMode: deps.isLiveMode() ? 'live-debian' : 'workbench',
      demoMode: deps.isDemoMode(),
      hostIp: deps.getHostLocalIp(),
      asteriskRunning: ast.asteriskRunning,
      pjsipLoaded: ast.pjsipLoaded,
      lastAppliedAt: store.lastAppliedAt,
      lastApplyError: store.lastApplyError,
      ufw: buildPbxUfwSummary(ufwStatus),
      generatedFiles: {
        pjsipConf: generatePjsipPbxConf(store.config, store.extensions),
        extensionsConf: generateExtensionsPbxConf(store.config, store.extensions),
        rtpConf: generateRtpPbxPreview(store.config),
      },
    };
  };

  const applyPbxConfigToAsterisk = async (): Promise<{
    ok: boolean;
    message: string;
    writtenFiles: string[];
    warnings: string[];
  }> => {
    const pjsipContent = generatePjsipPbxConf(store.config, store.extensions);
    const extContent = generateExtensionsPbxConf(store.config, store.extensions);
    const rtpPreview = generateRtpPbxPreview(store.config);
    const writtenFiles: string[] = [];
    const warnings: string[] = [];

    const isRootLive =
      deps.isLiveMode() &&
      !deps.isDemoMode() &&
      typeof process.getuid === 'function' &&
      process.getuid() === 0 &&
      fs.existsSync('/etc/asterisk');

    if (!isRootLive) {
      const pbxPreviewDir = path.join(deps.deployedConfigDir, 'pbx');
      fs.mkdirSync(pbxPreviewDir, { recursive: true });
      const pjsipOut = path.join(pbxPreviewDir, 'dvswitch-pbx-pjsip.conf');
      const extOut = path.join(pbxPreviewDir, 'dvswitch-pbx-extensions.conf');
      const rtpOut = path.join(pbxPreviewDir, 'rtp.conf');
      fs.writeFileSync(pjsipOut, pjsipContent, { encoding: 'utf8', mode: 0o600 });
      fs.writeFileSync(extOut, extContent, { encoding: 'utf8', mode: 0o600 });
      fs.writeFileSync(rtpOut, rtpPreview, { encoding: 'utf8', mode: 0o600 });
      writtenFiles.push(pjsipOut, extOut, rtpOut);
      store.lastAppliedAt = new Date().toISOString();
      store.lastApplyError = null;
      persistStore({ triggerAutoBackup: false });
      return {
        ok: true,
        message: 'Generated Internal PBX Asterisk configs in workbench preview directory.',
        writtenFiles,
        warnings,
      };
    }

    try {
      const pjsipDir = '/etc/asterisk/pjsip.d';
      const extDir = '/etc/asterisk/extensions.d';
      fs.mkdirSync(pjsipDir, { recursive: true, mode: 0o750 });
      fs.mkdirSync(extDir, { recursive: true, mode: 0o750 });

      const pjsipTarget = path.join(pjsipDir, 'dvswitch-pbx.conf');
      const extTarget = path.join(extDir, 'dvswitch-pbx.conf');

      fs.writeFileSync(pjsipTarget, pjsipContent, { encoding: 'utf8', mode: 0o640 });
      fs.writeFileSync(extTarget, extContent, { encoding: 'utf8', mode: 0o640 });
      writtenFiles.push(pjsipTarget, extTarget);

      if (ensureTryIncludeLine('/etc/asterisk/pjsip.conf', '#tryinclude pjsip.d/*.conf')) {
        writtenFiles.push('/etc/asterisk/pjsip.conf');
      }
      if (ensureTryIncludeLine('/etc/asterisk/extensions.conf', '#tryinclude extensions.d/*.conf')) {
        writtenFiles.push('/etc/asterisk/extensions.conf');
      }

      patchRtpConf('/etc/asterisk/rtp.conf', store.config.rtpStartPort, store.config.rtpEndPort);
      writtenFiles.push('/etc/asterisk/rtp.conf');

      try {
        await execFileAsync('chown', [
          '-R',
          'asterisk:asterisk',
          pjsipDir,
          extDir,
          '/etc/asterisk/pjsip.conf',
          '/etc/asterisk/extensions.conf',
          '/etc/asterisk/rtp.conf',
        ]);
      } catch (err) {
        warnings.push(`chown asterisk:asterisk warning: ${(err as Error).message}`);
      }

      // Reload Asterisk PJSIP, RTP, and dialplan cleanly
      for (const cmd of [
        'module reload res_rtp_asterisk.so',
        'module reload res_pjsip.so',
        'dialplan reload',
      ]) {
        try {
          await execFileAsync('asterisk', ['-rx', cmd], { timeout: 8000 });
        } catch (err) {
          warnings.push(`asterisk -rx "${cmd}" warning: ${(err as Error).message}`);
        }
      }

      store.lastAppliedAt = new Date().toISOString();
      store.lastApplyError = null;
      persistStore({ triggerAutoBackup: false });

      deps.appendConsoleLog(
        'asterisk.service',
        'INFO',
        `Applied Internal PBX config (${store.extensions.filter((e) => e.enabled).length} enabled extension(s), SIP ${store.config.sipPort}, RTP ${store.config.rtpStartPort}-${store.config.rtpEndPort}, no PSTN trunks).`
      );

      return {
        ok: true,
        message: `Applied Internal PBX config to Asterisk (${store.extensions.filter((e) => e.enabled).length} active extension(s)) and reloaded PJSIP & dialplan.`,
        writtenFiles,
        warnings,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to apply Internal PBX config to Asterisk.';
      store.lastApplyError = msg;
      persistStore({ triggerAutoBackup: false });
      deps.appendConsoleLog('asterisk.service', 'ERROR', `Internal PBX apply failed: ${msg}`);
      return {
        ok: false,
        message: msg,
        writtenFiles,
        warnings,
      };
    }
  };

  // ============================================================================
  // REST API Routes (/api/pbx/*) — Admin Authenticated Only
  // ============================================================================

  app.get('/api/pbx/state', async (req: Request, res: Response) => {
    if (!deps.requireAdminSession(req, res)) return;
    try {
      res.json(await buildStatePayload());
    } catch (err) {
      res.status(500).json({ error: (err as Error).message || 'Failed to load PBX state.' });
    }
  });

  app.post('/api/pbx/refresh-status', async (req: Request, res: Response) => {
    if (!deps.requireAdminSession(req, res)) return;
    try {
      res.json(await buildStatePayload());
    } catch (err) {
      res.status(500).json({ error: (err as Error).message || 'Failed to refresh PBX status.' });
    }
  });

  app.put('/api/pbx/config', async (req: Request, res: Response) => {
    if (!deps.requireAdminSession(req, res)) return;
    const nextConfig = sanitizePbxConfig(req.body, store.config);
    store.config = nextConfig;
    persistStore({ triggerAutoBackup: true, reason: 'Internal PBX server settings updated' });
    deps.appendConsoleLog(
      'dvswitch-webgui',
      'INFO',
      `Internal PBX settings saved (SIP ${nextConfig.sipPort}/${nextConfig.enableTcp ? 'UDP+TCP' : 'UDP'}, RTP ${nextConfig.rtpStartPort}:${nextConfig.rtpEndPort}, no PSTN).`
    );
    res.json({
      ok: true,
      state: await buildStatePayload(),
    });
  });

  app.post('/api/pbx/extensions', async (req: Request, res: Response) => {
    if (!deps.requireAdminSession(req, res)) return;
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const extNum = typeof body.extension === 'string' || typeof body.extension === 'number'
      ? String(body.extension).trim()
      : '';

    if (!EXTENSION_RE.test(extNum)) {
      res.status(400).json({ error: 'Extension number must be 3 to 5 digits (e.g., 1001).' });
      return;
    }
    if (RESERVED_EXTENSIONS.has(extNum)) {
      res.status(400).json({
        error: `Extension ${extNum} is reserved and cannot be assigned on an internal-only PBX.`,
      });
      return;
    }
    if (store.extensions.some((e) => e.extension === extNum)) {
      res.status(409).json({ error: `Extension ${extNum} already exists.` });
      return;
    }
    if (store.extensions.length >= 200) {
      res.status(400).json({ error: 'Maximum of 200 internal extensions reached.' });
      return;
    }

    const callsign = sanitizeCallsign(body.callsign);
    const name = sanitizeIniText(body.name, 48);
    if (!callsign && !name) {
      res.status(400).json({ error: 'Enter at least an operator Callsign or Name.' });
      return;
    }

    const rawSecret = typeof body.secret === 'string' ? body.secret.trim() : '';
    const secret = rawSecret ? rawSecret : generateSipSecret(16);
    if (!SECRET_ALLOWED_RE.test(secret)) {
      res.status(400).json({
        error:
          'SIP password must be 8–64 characters using letters, numbers, or !@#$%^&*_+- (no spaces or quotes).',
      });
      return;
    }

    const transport: PbxTransport = body.transport === 'tcp' ? 'tcp' : 'udp';
    const maxContacts =
      typeof body.maxContacts === 'number' && Number.isFinite(body.maxContacts)
        ? Math.max(1, Math.min(5, Math.round(body.maxContacts)))
        : 2;
    const nowIso = new Date().toISOString();

    const item: PbxExtension = {
      id: `pbx-ext-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`,
      extension: extNum,
      callsign,
      name,
      secret,
      transport,
      codecs: sanitizeCodecs(body.codecs),
      maxContacts,
      enabled: typeof body.enabled === 'boolean' ? body.enabled : true,
      notes: sanitizeIniText(body.notes, 96),
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    store.extensions = [...store.extensions, item].sort(
      (a, b) => Number(a.extension) - Number(b.extension)
    );
    persistStore({ triggerAutoBackup: true, reason: `Added PBX extension ${extNum}` });
    deps.appendConsoleLog(
      'dvswitch-webgui',
      'INFO',
      `Added Internal PBX extension ${extNum} (${[callsign, name].filter(Boolean).join(' - ')}).`
    );

    res.status(201).json({
      ok: true,
      extension: item,
      state: await buildStatePayload(),
    });
  });

  app.put('/api/pbx/extensions/:id', async (req: Request, res: Response) => {
    if (!deps.requireAdminSession(req, res)) return;
    const targetId = String(req.params.id ?? '').trim();
    const idx = store.extensions.findIndex((e) => e.id === targetId);
    if (idx < 0) {
      res.status(404).json({ error: 'PBX extension not found.' });
      return;
    }

    const existing = store.extensions[idx];
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const extNum =
      body.extension !== undefined ? String(body.extension).trim() : existing.extension;

    if (!EXTENSION_RE.test(extNum)) {
      res.status(400).json({ error: 'Extension number must be 3 to 5 digits (e.g., 1001).' });
      return;
    }
    if (RESERVED_EXTENSIONS.has(extNum)) {
      res.status(400).json({
        error: `Extension ${extNum} is reserved and cannot be assigned on an internal-only PBX.`,
      });
      return;
    }
    if (store.extensions.some((e) => e.id !== targetId && e.extension === extNum)) {
      res.status(409).json({ error: `Extension ${extNum} is already assigned.` });
      return;
    }

    const callsign = body.callsign !== undefined ? sanitizeCallsign(body.callsign) : existing.callsign;
    const name = body.name !== undefined ? sanitizeIniText(body.name, 48) : existing.name;
    if (!callsign && !name) {
      res.status(400).json({ error: 'Enter at least an operator Callsign or Name.' });
      return;
    }

    const secret =
      typeof body.secret === 'string' && body.secret.trim()
        ? body.secret.trim()
        : existing.secret;
    if (!SECRET_ALLOWED_RE.test(secret)) {
      res.status(400).json({
        error:
          'SIP password must be 8–64 characters using letters, numbers, or !@#$%^&*_+- (no spaces or quotes).',
      });
      return;
    }

    const updated: PbxExtension = {
      ...existing,
      extension: extNum,
      callsign,
      name,
      secret,
      transport:
        body.transport === 'tcp'
          ? 'tcp'
          : body.transport === 'udp'
          ? 'udp'
          : existing.transport,
      codecs: body.codecs !== undefined ? sanitizeCodecs(body.codecs) : existing.codecs,
      maxContacts:
        typeof body.maxContacts === 'number' && Number.isFinite(body.maxContacts)
          ? Math.max(1, Math.min(5, Math.round(body.maxContacts)))
          : existing.maxContacts,
      enabled: typeof body.enabled === 'boolean' ? body.enabled : existing.enabled,
      notes: body.notes !== undefined ? sanitizeIniText(body.notes, 96) : existing.notes,
      updatedAt: new Date().toISOString(),
    };

    const nextList = [...store.extensions];
    nextList[idx] = updated;
    nextList.sort((a, b) => Number(a.extension) - Number(b.extension));
    store.extensions = nextList;

    persistStore({ triggerAutoBackup: true, reason: `Updated PBX extension ${extNum}` });
    res.json({
      ok: true,
      extension: updated,
      state: await buildStatePayload(),
    });
  });

  app.delete('/api/pbx/extensions/:id', async (req: Request, res: Response) => {
    if (!deps.requireAdminSession(req, res)) return;
    const targetId = String(req.params.id ?? '').trim();
    const existing = store.extensions.find((e) => e.id === targetId);
    if (!existing) {
      res.status(404).json({ error: 'PBX extension not found.' });
      return;
    }
    store.extensions = store.extensions.filter((e) => e.id !== targetId);
    persistStore({ triggerAutoBackup: true, reason: `Deleted PBX extension ${existing.extension}` });
    deps.appendConsoleLog(
      'dvswitch-webgui',
      'INFO',
      `Removed Internal PBX extension ${existing.extension}.`
    );
    res.json({
      ok: true,
      state: await buildStatePayload(),
    });
  });

  app.post('/api/pbx/apply', async (req: Request, res: Response) => {
    if (!deps.requireAdminSession(req, res)) return;
    const result = await applyPbxConfigToAsterisk();
    res.status(result.ok ? 200 : 500).json({
      ...result,
      state: await buildStatePayload(),
    });
  });

  app.post('/api/pbx/ufw/open', async (req: Request, res: Response) => {
    if (!deps.requireAdminSession(req, res)) return;
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const sourceFrom = validateUfwFrom(body.from ?? store.config.allowSourceCidr);
    if (!sourceFrom) {
      res.status(400).json({
        error: 'Invalid source IP/CIDR filter. Use "any" or IPv4/CIDR (e.g., 192.168.1.0/24).',
      });
      return;
    }

    const rulesToOpen: Array<{ portSpec: string; proto: 'udp' | 'tcp'; comment: string }> = [
      {
        portSpec: String(store.config.sipPort),
        proto: 'udp',
        comment: 'DVSwitch PBX SIP UDP',
      },
      {
        portSpec: `${store.config.rtpStartPort}:${store.config.rtpEndPort}`,
        proto: 'udp',
        comment: 'DVSwitch PBX RTP Media',
      },
    ];
    if (store.config.enableTcp) {
      rulesToOpen.splice(1, 0, {
        portSpec: String(store.config.sipPort),
        proto: 'tcp',
        comment: 'DVSwitch PBX SIP TCP',
      });
    }

    const steps: string[] = [];
    const errors: string[] = [];
    const ufwInput = deps.buildUfwStateInput();
    const isLiveUfw = deps.canRunLiveUfw();

    for (const rule of rulesToOpen) {
      const r = await addCustomUfwRule(ufwInput, isLiveUfw, {
        portSpec: rule.portSpec,
        proto: rule.proto,
        action: 'allow',
        from: sourceFrom,
        comment: rule.comment,
      });
      steps.push(...r.steps);
      if (!r.ok) {
        errors.push(r.error || r.message);
      }
    }

    deps.appendConsoleLog(
      'dvswitch-webgui',
      errors.length > 0 ? 'WARN' : 'INFO',
      `UFW PBX ports (${rulesToOpen.map((r) => `${r.portSpec}/${r.proto}`).join(', ')} from ${sourceFrom}): ${
        errors.length > 0 ? errors.join('; ') : 'opened'
      }`
    );

    res.status(errors.length > 0 ? 400 : 200).json({
      ok: errors.length === 0,
      message:
        errors.length === 0
          ? `Opened ${rulesToOpen.length} Internal PBX port rule(s) in UFW (source: ${sourceFrom}).`
          : `Some UFW PBX rules failed: ${errors.join('; ')}`,
      steps,
      state: await buildStatePayload(),
    });
  });

  return {
    getConfig: () => ({ ...store.config, outboundTrunksDisabled: true }),
    reloadFromDisk: () => {
      store = loadStoreFromDisk();
    },
  };
}
