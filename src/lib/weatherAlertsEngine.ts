import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Express, Request, Response } from 'express';
import type {
  AllStarConfig,
  AnnouncementPlaybackMode,
  AnnouncementTtsEngine,
  ConsoleUserRole,
  CourtesyToneType,
  NormalizationTarget,
  StationIdentity,
  WeatherAlertItem,
  WeatherAlertLocalNodeOption,
  WeatherAlertLogEntry,
  WeatherAlertLogKind,
  WeatherAlertSeverity,
  WeatherAlertTtsVoiceOption,
  WeatherAlertZone,
  WeatherAlertZoneType,
  WeatherAlertsConfig,
  WeatherAlertsStateResponse,
} from '../types/dvswitch.ts';

const NWS_API_ORIGIN = 'https://api.weather.gov';
const UGC_CODE_RE = /^[A-Z]{2}[CZ]\d{3}$/;
const US_STATE_RE = /^[A-Z]{2}$/;
const SAFE_NODE_RE = /^\d{4,7}$/;
const SAFE_WX_AUDIO_RE = /^wx_[a-zA-Z0-9_-]{2,80}$/;
const HHMM_RE = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const STATUS_JSON_PATH = '/tmp/skywarn_alert_status.json';

const SEVERITY_RANK: Record<WeatherAlertSeverity, number> = {
  Extreme: 4,
  Severe: 3,
  Moderate: 2,
  Minor: 1,
  Unknown: 0,
};

const VALID_COURTESY_TONES: CourtesyToneType[] = [
  'none',
  'soft_two_tone',
  'repeater_beep',
  'nws_weather',
  'custom',
];

const VALID_NORM_TARGETS: NormalizationTarget[] = ['broadcast', '-3dB', '-6dB'];

export const DEFAULT_WEATHER_ALERTS_CONFIG: WeatherAlertsConfig = {
  enabled: false,
  pollIntervalSec: 120,
  zones: [],
  targetNodes: [],
  playbackMode: 'localplay',
  sayAlert: true,
  sayAllClear: true,
  allClearText:
    'Attention all stations. All National Weather Service alerts for our area have expired. Normal operations resumed.',
  alertPrefixText: 'Skywarn weather alert.',
  sayCountyNames: true,
  sayAlertSuffix: true,
  alertSuffixText: 'Monitor local NOAA Weather Radio for updates.',
  tailmessageEnabled: true,
  tailmessageIntervalMin: 15,
  minSeverity: 'Moderate',
  maxAlerts: 5,
  blockedEvents: [
    'Special Weather Statement',
    'Rip Current Statement',
    'Beach Hazards Statement',
    'Air Quality Alert',
    'Marine Weather Statement',
  ],
  priorityEvents: [
    'Tornado Warning',
    'Severe Thunderstorm Warning',
    'Flash Flood Warning',
    'Tsunami Warning',
    'Extreme Wind Warning',
  ],
  quietHoursEnabled: false,
  quietHoursStart: '22:00',
  quietHoursEnd: '07:00',
  overrideQuietHoursForExtreme: true,
  ttsEngine: 'piper',
  voiceModel: 'en_US-lessac-medium',
  lengthScale: 1.0,
  kokoroSpeed: 1.0,
  courtesyTone: 'nws_weather',
  normalized: true,
  normalizationTarget: 'broadcast',
  exportStatusJson: true,
};

interface PersistedWeatherAlertsStore {
  config: WeatherAlertsConfig;
  injectedAlerts: WeatherAlertItem[];
  announcedAlertIds: string[];
  logs: WeatherAlertLogEntry[];
}

export interface WeatherAlertsEngineDeps {
  rootDir: string;
  isLiveMode: () => boolean;
  isDemoMode: () => boolean;
  isModuleEnabled: () => boolean;
  getStationIdentity: () => StationIdentity;
  getLocalAllStarConfig: () => AllStarConfig;
  getLocalBridgeAslNodes: () => WeatherAlertLocalNodeOption[];
  getAnnouncementsDir: () => string;
  synthesizeExternalAudio: (opts: {
    text: string;
    ttsEngine?: AnnouncementTtsEngine;
    voiceModel: string;
    outputBaseName: string;
    normalized: boolean;
    normalizationTarget: NormalizationTarget;
    courtesyTone: CourtesyToneType;
    lengthScale?: number;
    kokoroSpeed?: number;
  }) => Promise<{
    wavPath: string;
    ulawPath: string;
    durationSec: number;
    sizeBytes: number;
    sha256: string;
    engineUsed: string;
  }>;
  executeLocalAsteriskPlayback: (
    nodeNumber: string,
    audioFilename: string,
    playbackMode: AnnouncementPlaybackMode
  ) => Promise<{ command: string; output: string }>;
  getTtsCapabilities: () => Promise<{
    piperReady: boolean;
    kokoroReady: boolean;
    espeakReady: boolean;
    voices: WeatherAlertTtsVoiceOption[];
  }>;
  getSession: (req: Request) => {
    username: string;
    role: ConsoleUserRole;
    allowWeatherAlerts: boolean;
    weatherAllowAllNodes: boolean;
    weatherAllowedNodes: string[];
  } | null;
  appendConsoleLog: (unit: string, level: 'INFO' | 'WARN' | 'ERROR', message: string) => void;
  onConfigChanged?: (reason: string) => void;
}

export interface WeatherAlertsEngineHandle {
  reloadFromDisk: () => void;
  pollNow: (opts?: { manual?: boolean; suppressBroadcast?: boolean }) => Promise<void>;
  getActiveAlertSummary: () => { count: number; highestSeverity: WeatherAlertSeverity | null };
}

function cleanText(raw: unknown, maxLen: number, fallback = ''): string {
  if (typeof raw !== 'string') return fallback;
  return raw.replace(/[\r\n\0]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, maxLen);
}

function normalizeSeverity(raw: unknown): WeatherAlertSeverity {
  if (raw === 'Extreme' || raw === 'Severe' || raw === 'Moderate' || raw === 'Minor') {
    return raw;
  }
  return 'Unknown';
}

function sanitizeZoneType(raw: unknown, code: string): WeatherAlertZoneType {
  if (raw === 'county' || raw === 'forecast' || raw === 'fire') return raw;
  return code[2] === 'C' ? 'county' : 'forecast';
}

function sanitizeZones(raw: unknown, fallback: WeatherAlertZone[]): WeatherAlertZone[] {
  if (!Array.isArray(raw)) return fallback;
  const seen = new Set<string>();
  const result: WeatherAlertZone[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const code = typeof rec.code === 'string' ? rec.code.trim().toUpperCase() : '';
    if (!UGC_CODE_RE.test(code) || seen.has(code)) continue;
    seen.add(code);
    const state =
      typeof rec.state === 'string' && US_STATE_RE.test(rec.state.trim().toUpperCase())
        ? rec.state.trim().toUpperCase()
        : code.slice(0, 2);
    result.push({
      code,
      name: cleanText(rec.name, 96, code),
      state,
      type: sanitizeZoneType(rec.type, code),
      enabled: typeof rec.enabled === 'boolean' ? rec.enabled : true,
    });
    if (result.length >= 25) break;
  }
  return result;
}

function sanitizeStringList(raw: unknown, fallback: string[], maxItems = 40): string[] {
  if (!Array.isArray(raw)) return fallback;
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    const cleaned = cleanText(item, 80);
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(cleaned);
    if (out.length >= maxItems) break;
  }
  return out;
}

function sanitizeWeatherAlertsConfig(
  raw: unknown,
  fallback: WeatherAlertsConfig = DEFAULT_WEATHER_ALERTS_CONFIG
): WeatherAlertsConfig {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const pollRaw =
    typeof obj.pollIntervalSec === 'number' && Number.isFinite(obj.pollIntervalSec)
      ? Math.round(obj.pollIntervalSec)
      : fallback.pollIntervalSec;
  const tailRaw =
    typeof obj.tailmessageIntervalMin === 'number' && Number.isFinite(obj.tailmessageIntervalMin)
      ? Math.round(obj.tailmessageIntervalMin)
      : fallback.tailmessageIntervalMin;
  const maxAlertsRaw =
    typeof obj.maxAlerts === 'number' && Number.isFinite(obj.maxAlerts)
      ? Math.round(obj.maxAlerts)
      : fallback.maxAlerts;
  const lengthRaw =
    typeof obj.lengthScale === 'number' && Number.isFinite(obj.lengthScale)
      ? obj.lengthScale
      : fallback.lengthScale;
  const kokoroRaw =
    typeof obj.kokoroSpeed === 'number' && Number.isFinite(obj.kokoroSpeed)
      ? obj.kokoroSpeed
      : fallback.kokoroSpeed;

  const targetNodes = Array.isArray(obj.targetNodes)
    ? Array.from(
        new Set(
          obj.targetNodes
            .map((n) => (typeof n === 'string' || typeof n === 'number' ? String(n).trim() : ''))
            .filter((n) => SAFE_NODE_RE.test(n))
        )
      ).slice(0, 20)
    : fallback.targetNodes;

  const minSeverity = normalizeSeverity(obj.minSeverity ?? fallback.minSeverity);
  const safeMinSeverity: WeatherAlertSeverity =
    minSeverity === 'Unknown' ? fallback.minSeverity : minSeverity;

  const quietHoursStart =
    typeof obj.quietHoursStart === 'string' && HHMM_RE.test(obj.quietHoursStart.trim())
      ? obj.quietHoursStart.trim()
      : fallback.quietHoursStart;
  const quietHoursEnd =
    typeof obj.quietHoursEnd === 'string' && HHMM_RE.test(obj.quietHoursEnd.trim())
      ? obj.quietHoursEnd.trim()
      : fallback.quietHoursEnd;

  const courtesyTone: CourtesyToneType = VALID_COURTESY_TONES.includes(
    obj.courtesyTone as CourtesyToneType
  )
    ? (obj.courtesyTone as CourtesyToneType)
    : fallback.courtesyTone;
  const normalizationTarget: NormalizationTarget = VALID_NORM_TARGETS.includes(
    obj.normalizationTarget as NormalizationTarget
  )
    ? (obj.normalizationTarget as NormalizationTarget)
    : fallback.normalizationTarget;

  return {
    enabled: typeof obj.enabled === 'boolean' ? obj.enabled : fallback.enabled,
    pollIntervalSec: Math.max(60, Math.min(600, pollRaw)),
    zones: sanitizeZones(obj.zones, fallback.zones),
    targetNodes,
    playbackMode:
      obj.playbackMode === 'playback' || obj.playbackMode === 'localplay'
        ? obj.playbackMode
        : fallback.playbackMode,
    sayAlert: typeof obj.sayAlert === 'boolean' ? obj.sayAlert : fallback.sayAlert,
    sayAllClear: typeof obj.sayAllClear === 'boolean' ? obj.sayAllClear : fallback.sayAllClear,
    allClearText: cleanText(obj.allClearText, 400, fallback.allClearText) || fallback.allClearText,
    alertPrefixText: cleanText(obj.alertPrefixText, 120, fallback.alertPrefixText),
    sayCountyNames:
      typeof obj.sayCountyNames === 'boolean' ? obj.sayCountyNames : fallback.sayCountyNames,
    sayAlertSuffix:
      typeof obj.sayAlertSuffix === 'boolean' ? obj.sayAlertSuffix : fallback.sayAlertSuffix,
    alertSuffixText: cleanText(obj.alertSuffixText, 240, fallback.alertSuffixText),
    tailmessageEnabled:
      typeof obj.tailmessageEnabled === 'boolean'
        ? obj.tailmessageEnabled
        : fallback.tailmessageEnabled,
    tailmessageIntervalMin: Math.max(5, Math.min(60, tailRaw)),
    minSeverity: safeMinSeverity,
    maxAlerts: Math.max(1, Math.min(15, maxAlertsRaw)),
    blockedEvents: sanitizeStringList(obj.blockedEvents, fallback.blockedEvents, 50),
    priorityEvents: sanitizeStringList(obj.priorityEvents, fallback.priorityEvents, 30),
    quietHoursEnabled:
      typeof obj.quietHoursEnabled === 'boolean'
        ? obj.quietHoursEnabled
        : fallback.quietHoursEnabled,
    quietHoursStart,
    quietHoursEnd,
    overrideQuietHoursForExtreme:
      typeof obj.overrideQuietHoursForExtreme === 'boolean'
        ? obj.overrideQuietHoursForExtreme
        : fallback.overrideQuietHoursForExtreme,
    ttsEngine: obj.ttsEngine === 'kokoro' ? 'kokoro' : obj.ttsEngine === 'piper' ? 'piper' : fallback.ttsEngine,
    voiceModel:
      typeof obj.voiceModel === 'string' && /^[a-zA-Z0-9._-]{2,96}$/.test(obj.voiceModel.trim())
        ? obj.voiceModel.trim()
        : fallback.voiceModel,
    lengthScale: Math.round(Math.max(0.6, Math.min(1.6, lengthRaw)) * 100) / 100,
    kokoroSpeed: Math.round(Math.max(0.6, Math.min(1.6, kokoroRaw)) * 100) / 100,
    courtesyTone,
    normalized: typeof obj.normalized === 'boolean' ? obj.normalized : fallback.normalized,
    normalizationTarget,
    exportStatusJson:
      typeof obj.exportStatusJson === 'boolean' ? obj.exportStatusJson : fallback.exportStatusJson,
  };
}

function parseHhMmToMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map((n) => Number.parseInt(n, 10));
  return (Number.isFinite(h) ? h : 0) * 60 + (Number.isFinite(m) ? m : 0);
}

function isInQuietHoursNow(config: WeatherAlertsConfig, now = new Date()): boolean {
  if (!config.quietHoursEnabled) return false;
  const currentMin = now.getHours() * 60 + now.getMinutes();
  const startMin = parseHhMmToMinutes(config.quietHoursStart);
  const endMin = parseHhMmToMinutes(config.quietHoursEnd);
  if (startMin === endMin) return false;
  if (startMin < endMin) {
    return currentMin >= startMin && currentMin < endMin;
  }
  // Wraps across midnight (e.g. 22:00 to 07:00)
  return currentMin >= startMin || currentMin < endMin;
}

function formatSpokenArea(areaDesc: string): string {
  const parts = areaDesc
    .split(';')
    .map((s) => s.trim())
    .filter(Boolean);
  if (parts.length === 0) return '';
  if (parts.length <= 3) return parts.join(', ');
  return `${parts.slice(0, 3).join(', ')}, and ${parts.length - 3} additional areas`;
}

function normalizeSpokenTextForRadio(raw: string): string {
  return raw
    .replace(/\bNWS\b/g, 'National Weather Service')
    .replace(/\bMPH\b/gi, 'miles per hour')
    .replace(/\bEDT\b/g, 'Eastern Daylight Time')
    .replace(/\bEST\b/g, 'Eastern Standard Time')
    .replace(/\bCDT\b/g, 'Central Daylight Time')
    .replace(/\bCST\b/g, 'Central Standard Time')
    .replace(/\bMDT\b/g, 'Mountain Daylight Time')
    .replace(/\bMST\b/g, 'Mountain Standard Time')
    .replace(/\bPDT\b/g, 'Pacific Daylight Time')
    .replace(/\bPST\b/g, 'Pacific Standard Time')
    .replace(/\s+/g, ' ')
    .trim();
}

function buildAlertSpeechScript(
  alerts: WeatherAlertItem[],
  config: WeatherAlertsConfig,
  kind: 'sayalert' | 'tailmessage'
): string {
  if (alerts.length === 0) {
    return normalizeSpokenTextForRadio(config.allClearText);
  }
  const segments: string[] = [];
  if (kind === 'sayalert') {
    if (config.alertPrefixText.trim()) {
      segments.push(config.alertPrefixText.trim());
    }
    const lead = alerts[0];
    if (alerts.length === 1) {
      const testTag = lead.injected ? 'This is a test. ' : '';
      const areaPart =
        config.sayCountyNames && lead.areaDesc
          ? ` for ${formatSpokenArea(lead.areaDesc)}`
          : '';
      segments.push(
        `${testTag}The National Weather Service has issued a ${lead.event}${areaPart}.`
      );
      if (lead.headline && !lead.headline.toLowerCase().includes(lead.event.toLowerCase())) {
        segments.push(lead.headline);
      }
    } else {
      const anyTest = alerts.some((a) => a.injected);
      const testTag = anyTest ? 'This is a test. ' : '';
      const listText = alerts
        .slice(0, 4)
        .map((a) => {
          const areaPart =
            config.sayCountyNames && a.areaDesc
              ? ` for ${formatSpokenArea(a.areaDesc)}`
              : '';
          return `${a.event}${areaPart}`;
        })
        .join('. ');
      segments.push(
        `${testTag}There are ${alerts.length} active National Weather Service alerts. ${listText}.`
      );
    }
    if (config.sayAlertSuffix && config.alertSuffixText.trim()) {
      segments.push(config.alertSuffixText.trim());
    }
  } else {
    // Concise SkywarnPlus-NG Tailmessage format
    const eventList = alerts
      .slice(0, 3)
      .map((a) => a.event)
      .join(', ');
    const anyTest = alerts.some((a) => a.injected);
    segments.push(
      `${anyTest ? 'Test weather alert active. ' : 'Skywarn active weather alert. '}${eventList}.`
    );
  }

  return normalizeSpokenTextForRadio(segments.join(' ')).slice(0, 900);
}

async function fetchNwsJson(apiPath: string, userAgent: string): Promise<unknown> {
  if (!apiPath.startsWith('/')) {
    throw new Error('Invalid NWS API path.');
  }
  const url = new URL(apiPath, NWS_API_ORIGIN);
  if (url.origin !== NWS_API_ORIGIN) {
    throw new Error('Blocked outbound request outside api.weather.gov.');
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12_000);
  try {
    const res = await fetch(url.toString(), {
      method: 'GET',
      headers: {
        'User-Agent': userAgent,
        Accept: 'application/geo+json, application/json',
      },
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`NWS API returned HTTP ${res.status} ${res.statusText}`);
    }
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

export function registerWeatherAlertsRoutes(
  app: Express,
  deps: WeatherAlertsEngineDeps
): WeatherAlertsEngineHandle {
  const storePath = path.join(deps.rootDir, 'dvswitch-weather-alerts.json');

  const createDefaultStore = (): PersistedWeatherAlertsStore => ({
    config: { ...DEFAULT_WEATHER_ALERTS_CONFIG },
    injectedAlerts: [],
    announcedAlertIds: [],
    logs: [],
  });

  const loadStoreFromDisk = (): PersistedWeatherAlertsStore => {
    try {
      if (!fs.existsSync(storePath)) return createDefaultStore();
      const raw = JSON.parse(fs.readFileSync(storePath, 'utf8')) as Partial<PersistedWeatherAlertsStore>;
      const config = sanitizeWeatherAlertsConfig(raw.config, DEFAULT_WEATHER_ALERTS_CONFIG);
      const injectedAlerts = Array.isArray(raw.injectedAlerts)
        ? raw.injectedAlerts.slice(0, 10)
        : [];
      const announcedAlertIds = Array.isArray(raw.announcedAlertIds)
        ? raw.announcedAlertIds.filter((id): id is string => typeof id === 'string').slice(-200)
        : [];
      const logs = Array.isArray(raw.logs) ? raw.logs.slice(0, 120) : [];
      return { config, injectedAlerts, announcedAlertIds, logs };
    } catch {
      return createDefaultStore();
    }
  };

  let store: PersistedWeatherAlertsStore = loadStoreFromDisk();

  // Live runtime state (kept in memory; persisted logs/config saved separately)
  let liveNwsAlerts: WeatherAlertItem[] = [];
  let lastPollAt: string | null = null;
  let nextPollAt: string | null = null;
  let lastPollStatus: 'idle' | 'ok' | 'error' = 'idle';
  let lastPollError: string | null = null;
  let lastTailmessageAt: string | null = null;
  let tailmessageAudioFilename: string | null = null;
  let lastBroadcastAudioFilename: string | null = null;
  let pollInFlight = false;
  let previousTotalAlertCount = store.injectedAlerts.length;
  let pollTimer: NodeJS.Timeout | null = null;
  let tailTimer: NodeJS.Timeout | null = null;

  // In-memory 15-min cache for NWS zones by 2-letter US state code
  const stateZonesCache = new Map<
    string,
    { fetchedAt: number; zones: WeatherAlertZone[] }
  >();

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
        `Weather Alerts store save failed: ${(err as Error).message}`
      );
    }
    if (opts?.triggerAutoBackup) {
      deps.onConfigChanged?.(opts.reason || 'Weather Alerts configuration updated');
    }
  };

  const addLog = (
    level: 'INFO' | 'WARN' | 'ERROR',
    kind: WeatherAlertLogKind,
    message: string,
    extra?: { nodes?: string[]; event?: string; audioFilename?: string }
  ) => {
    const entry: WeatherAlertLogEntry = {
      id: `wxlog-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`,
      timestamp: new Date().toISOString(),
      level,
      kind,
      message,
      ...(extra?.nodes ? { nodes: extra.nodes } : {}),
      ...(extra?.event ? { event: extra.event } : {}),
      ...(extra?.audioFilename ? { audioFilename: extra.audioFilename } : {}),
    };
    store.logs = [entry, ...store.logs].slice(0, 120);
    deps.appendConsoleLog('skywarn-wx', level, message);
  };

  const getUserAgent = (): string => {
    const call = cleanText(deps.getStationIdentity().callsign, 16, 'N0CALL') || 'N0CALL';
    return `DVSwitch-Console-SkywarnPlusNG/1.0 (Amateur Radio Station ${call})`;
  };

  const getAvailableLocalNodes = (): WeatherAlertLocalNodeOption[] => {
    const seen = new Set<string>();
    const list: WeatherAlertLocalNodeOption[] = [];
    const addNode = (nodeNum: string, label: string) => {
      const clean = nodeNum.trim();
      if (!SAFE_NODE_RE.test(clean) || seen.has(clean)) return;
      seen.add(clean);
      list.push({ nodeNumber: clean, label: label.trim() || `ASL3 Node ${clean}` });
    };
    const asl = deps.getLocalAllStarConfig();
    if (Array.isArray(asl.nodes) && asl.nodes.length > 0) {
      for (const n of asl.nodes) {
        if (n.nodeNumber) {
          addNode(n.nodeNumber, n.label || `ASL3 Node ${n.nodeNumber}`);
        }
      }
    } else if (asl.nodeNumber) {
      addNode(asl.nodeNumber, `ASL3 Node ${asl.nodeNumber}`);
    }
    for (const bNode of deps.getLocalBridgeAslNodes()) {
      addNode(bNode.nodeNumber, bNode.label);
    }
    return list;
  };

  const getMergedActiveAlerts = (): WeatherAlertItem[] => {
    const nowMs = Date.now();
    // Prune expired injected alerts automatically
    const validInjected = store.injectedAlerts.filter((a) => {
      if (!a.expires) return true;
      const exp = Date.parse(a.expires);
      return Number.isNaN(exp) || exp > nowMs;
    });
    if (validInjected.length !== store.injectedAlerts.length) {
      store.injectedAlerts = validInjected;
      persistStore({ triggerAutoBackup: false });
    }

    const combined = [...validInjected, ...liveNwsAlerts];
    const blockedLower = new Set(store.config.blockedEvents.map((e) => e.toLowerCase()));
    const minRank = SEVERITY_RANK[store.config.minSeverity] ?? 0;

    const filtered = combined.filter((alert) => {
      if (alert.injected) return true; // Always show manually injected test alerts
      if (blockedLower.has(alert.event.toLowerCase())) return false;
      const rank = SEVERITY_RANK[alert.severity] ?? 0;
      const isPriority = store.config.priorityEvents.some(
        (p) => p.toLowerCase() === alert.event.toLowerCase()
      );
      return isPriority || rank >= minRank;
    });

    filtered.sort((a, b) => {
      if (a.injected !== b.injected) return a.injected ? -1 : 1;
      const sevDiff = (SEVERITY_RANK[b.severity] ?? 0) - (SEVERITY_RANK[a.severity] ?? 0);
      if (sevDiff !== 0) return sevDiff;
      return (Date.parse(b.effective || b.firstSeenAt) || 0) - (Date.parse(a.effective || a.firstSeenAt) || 0);
    });

    return filtered.slice(0, store.config.maxAlerts);
  };

  const writeStatusJsonFile = (alerts: WeatherAlertItem[]) => {
    if (!store.config.exportStatusJson || deps.isDemoMode()) return;
    try {
      const payload = {
        updatedAt: new Date().toISOString(),
        enabled: store.config.enabled,
        activeCount: alerts.length,
        highestSeverity: alerts[0]?.severity ?? null,
        hasAlerts: alerts.length > 0,
        tailmessageAudio: tailmessageAudioFilename,
        alerts: alerts.map((a) => ({
          id: a.id,
          event: a.event,
          severity: a.severity,
          areaDesc: a.areaDesc,
          headline: a.headline,
          expires: a.expires,
          injected: a.injected,
        })),
      };
      fs.writeFileSync(STATUS_JSON_PATH, JSON.stringify(payload, null, 2), {
        encoding: 'utf8',
        mode: 0o644,
      });
    } catch {
      // Non-fatal in sandboxed filesystems
    }
  };

  const canTransmitAlertNow = (alerts: WeatherAlertItem[]): boolean => {
    if (!isInQuietHoursNow(store.config)) return true;
    if (!store.config.overrideQuietHoursForExtreme) return false;
    return alerts.some((a) => {
      if (a.severity === 'Extreme') return true;
      return store.config.priorityEvents.some(
        (p) => p.toLowerCase() === a.event.toLowerCase()
      );
    });
  };

  const synthesizeAndOptionallyPlay = async (opts: {
    text: string;
    outputBaseName: string;
    kind: WeatherAlertLogKind;
    eventLabel?: string;
    playOnNodes: boolean;
    overrideNodes?: string[];
  }): Promise<{
    audioFilename: string;
    durationSec: number;
    engineUsed: string;
    playedNodes: string[];
    errors: string[];
  }> => {
    const safeBase = SAFE_WX_AUDIO_RE.test(opts.outputBaseName)
      ? opts.outputBaseName
      : `wx_alert_${Date.now().toString(36)}`;

    const synth = await deps.synthesizeExternalAudio({
      text: opts.text,
      ttsEngine: store.config.ttsEngine,
      voiceModel: store.config.voiceModel,
      outputBaseName: safeBase,
      normalized: store.config.normalized,
      normalizationTarget: store.config.normalizationTarget,
      courtesyTone: store.config.courtesyTone,
      lengthScale: store.config.lengthScale,
      kokoroSpeed: store.config.kokoroSpeed,
    });

    const playedNodes: string[] = [];
    const errors: string[] = [];
    const targetNodes = (opts.overrideNodes ?? store.config.targetNodes).filter((n) =>
      SAFE_NODE_RE.test(n)
    );

    if (opts.playOnNodes && targetNodes.length > 0 && !deps.isDemoMode()) {
      for (const nodeNum of targetNodes) {
        try {
          await deps.executeLocalAsteriskPlayback(
            nodeNum,
            safeBase,
            store.config.playbackMode
          );
          playedNodes.push(nodeNum);
        } catch (err) {
          errors.push(`Node ${nodeNum}: ${(err as Error).message}`);
        }
      }
    }

    lastBroadcastAudioFilename = safeBase;
    if (safeBase === 'wx_tailmessage') {
      tailmessageAudioFilename = safeBase;
    }

    if (errors.length > 0) {
      addLog(
        'WARN',
        opts.kind,
        `${opts.eventLabel || 'Weather audio'} synthesized (${synth.engineUsed}); played on ${playedNodes.length}/${targetNodes.length} node(s). Errors: ${errors.join('; ')}`,
        { nodes: playedNodes, event: opts.eventLabel, audioFilename: safeBase }
      );
    } else if (opts.playOnNodes && playedNodes.length > 0) {
      addLog(
        'INFO',
        opts.kind,
        `Broadcast ${opts.eventLabel || 'Weather alert'} on ASL3 node(s) ${playedNodes.join(', ')} (${store.config.playbackMode}, ${synth.durationSec.toFixed(1)}s, ${synth.engineUsed}).`,
        { nodes: playedNodes, event: opts.eventLabel, audioFilename: safeBase }
      );
    } else {
      addLog(
        'INFO',
        opts.kind,
        `Generated ${opts.eventLabel || 'Weather alert'} audio preview (${synth.durationSec.toFixed(1)}s, ${synth.engineUsed}).`,
        { event: opts.eventLabel, audioFilename: safeBase }
      );
    }

    return {
      audioFilename: safeBase,
      durationSec: synth.durationSec,
      engineUsed: synth.engineUsed,
      playedNodes,
      errors,
    };
  };

  const refreshTailmessageAudio = async (
    alerts: WeatherAlertItem[],
    playNow: boolean
  ): Promise<void> => {
    if (!store.config.tailmessageEnabled || alerts.length === 0) return;
    if (playNow && !canTransmitAlertNow(alerts)) return;
    const script = buildAlertSpeechScript(alerts, store.config, 'tailmessage');
    try {
      await synthesizeAndOptionallyPlay({
        text: script,
        outputBaseName: 'wx_tailmessage',
        kind: 'tailmessage',
        eventLabel: `Tailmessage (${alerts.length} active)`,
        playOnNodes: playNow && store.config.targetNodes.length > 0,
      });
      if (playNow) {
        lastTailmessageAt = new Date().toISOString();
      }
    } catch (err) {
      addLog(
        'ERROR',
        'tailmessage',
        `Tailmessage generation failed: ${(err as Error).message}`
      );
    }
  };

  const pollNwsAlerts = async (opts?: {
    manual?: boolean;
    suppressBroadcast?: boolean;
    allowedNodesFilter?: Set<string> | null;
  }): Promise<void> => {
    if (pollInFlight) return;
    pollInFlight = true;
    try {
      const enabledZones = store.config.zones.filter(
        (z) => z.enabled && UGC_CODE_RE.test(z.code)
      );
      lastPollAt = new Date().toISOString();
      nextPollAt = store.config.enabled
        ? new Date(Date.now() + store.config.pollIntervalSec * 1000).toISOString()
        : null;

      if (enabledZones.length === 0) {
        liveNwsAlerts = [];
        lastPollStatus = 'ok';
        lastPollError = null;
        if (opts?.manual) {
          addLog('INFO', 'poll', 'Manual poll skipped NWS fetch — no monitored UGC zones configured yet.');
        }
        writeStatusJsonFile(getMergedActiveAlerts());
        return;
      }

      const zoneParam = enabledZones.map((z) => z.code).join(',');
      const data = (await fetchNwsJson(
        `/alerts/active?zone=${encodeURIComponent(zoneParam)}`,
        getUserAgent()
      )) as {
        features?: Array<{
          id?: string;
          properties?: Record<string, unknown>;
        }>;
      };

      const existingMap = new Map(liveNwsAlerts.map((a) => [a.id, a]));
      const seenIds = new Set<string>();
      const parsed: WeatherAlertItem[] = [];

      for (const feature of Array.isArray(data.features) ? data.features : []) {
        const props = feature.properties;
        if (!props || typeof props !== 'object') continue;
        const id = cleanText(props.id || feature.id, 180);
        if (!id || seenIds.has(id)) continue;
        seenIds.add(id);

        const prev = existingMap.get(id);
        const rawZones = Array.isArray(props.affectedZones)
          ? props.affectedZones
              .filter((z): z is string => typeof z === 'string')
              .map((z) => {
                const match = z.match(/([A-Z]{2}[CZ]\d{3})$/);
                return match ? match[1] : z;
              })
          : [];

        parsed.push({
          id,
          event: cleanText(props.event, 120, 'Weather Alert'),
          severity: normalizeSeverity(props.severity),
          urgency: cleanText(props.urgency, 40, 'Unknown'),
          certainty: cleanText(props.certainty, 40, 'Unknown'),
          headline: cleanText(props.headline, 280),
          description:
            typeof props.description === 'string'
              ? props.description.replace(/\0/g, '').trim().slice(0, 3200)
              : '',
          instruction:
            typeof props.instruction === 'string'
              ? props.instruction.replace(/\0/g, '').trim().slice(0, 1600)
              : '',
          areaDesc: cleanText(props.areaDesc, 320),
          affectedZones: rawZones.slice(0, 24),
          senderName: cleanText(props.senderName, 120, 'National Weather Service'),
          onset: typeof props.onset === 'string' ? props.onset : null,
          effective: typeof props.effective === 'string' ? props.effective : null,
          expires: typeof props.expires === 'string' ? props.expires : null,
          ends: typeof props.ends === 'string' ? props.ends : null,
          status: cleanText(props.status, 32, 'Actual'),
          messageType: cleanText(props.messageType, 32, 'Alert'),
          injected: false,
          firstSeenAt: prev?.firstSeenAt ?? new Date().toISOString(),
          lastAnnouncedAt: prev?.lastAnnouncedAt ?? null,
        });
      }

      liveNwsAlerts = parsed;
      lastPollStatus = 'ok';
      lastPollError = null;

      const merged = getMergedActiveAlerts();
      const announcedSet = new Set(store.announcedAlertIds);
      const newlyArrived = merged.filter((a) => !announcedSet.has(a.id));

      if (opts?.manual || newlyArrived.length > 0) {
        addLog(
          'INFO',
          'poll',
          `Polled NWS for ${enabledZones.length} zone(s) (${zoneParam}): ${merged.length} active alert(s), ${newlyArrived.length} new.`
        );
      }

      // Trigger SkywarnPlus-NG SayAlert for newly detected alerts
      if (
        !opts?.suppressBroadcast &&
        !deps.isDemoMode() &&
        newlyArrived.length > 0 &&
        store.config.sayAlert
      ) {
        const nowIso = new Date().toISOString();
        for (const alert of newlyArrived) {
          announcedSet.add(alert.id);
          alert.lastAnnouncedAt = nowIso;
        }
        store.announcedAlertIds = Array.from(announcedSet).slice(-200);

        if (canTransmitAlertNow(newlyArrived)) {
          const script = buildAlertSpeechScript(newlyArrived, store.config, 'sayalert');
          const manualNodes = opts?.allowedNodesFilter
            ? store.config.targetNodes.filter((n) => opts.allowedNodesFilter!.has(n))
            : store.config.targetNodes;
          try {
            await synthesizeAndOptionallyPlay({
              text: script,
              outputBaseName: `wx_sayalert_${Date.now().toString(36)}`,
              kind: 'sayalert',
              eventLabel: newlyArrived.map((a) => a.event).slice(0, 2).join(', '),
              playOnNodes: manualNodes.length > 0,
              overrideNodes: manualNodes,
            });
          } catch (err) {
            addLog('ERROR', 'sayalert', `SayAlert synthesis failed: ${(err as Error).message}`);
          }
        } else {
          addLog(
            'INFO',
            'sayalert',
            `Suppressed on-air SayAlert for "${newlyArrived[0].event}" during Quiet Hours (${store.config.quietHoursStart}–${store.config.quietHoursEnd}).`
          );
        }

        // Refresh tailmessage audio whenever alerts change
        if (store.config.tailmessageEnabled) {
          await refreshTailmessageAudio(merged, false);
        }
      } else if (newlyArrived.length > 0) {
        // Still record seen IDs when SayAlert is off so enabling later doesn't replay stale ones
        for (const alert of newlyArrived) {
          announcedSet.add(alert.id);
        }
        store.announcedAlertIds = Array.from(announcedSet).slice(-200);
      }

      // Trigger SkywarnPlus-NG SayAllClear when transitioning from active alerts -> 0 alerts
      if (
        !opts?.suppressBroadcast &&
        !deps.isDemoMode() &&
        previousTotalAlertCount > 0 &&
        merged.length === 0 &&
        store.config.sayAllClear
      ) {
        if (!isInQuietHoursNow(store.config)) {
          const allClearNodes = opts?.allowedNodesFilter
            ? store.config.targetNodes.filter((n) => opts.allowedNodesFilter!.has(n))
            : store.config.targetNodes;
          try {
            await synthesizeAndOptionallyPlay({
              text: normalizeSpokenTextForRadio(store.config.allClearText),
              outputBaseName: `wx_allclear_${Date.now().toString(36)}`,
              kind: 'allclear',
              eventLabel: 'All Clear',
              playOnNodes: allClearNodes.length > 0,
              overrideNodes: allClearNodes,
            });
          } catch (err) {
            addLog('ERROR', 'allclear', `SayAllClear synthesis failed: ${(err as Error).message}`);
          }
        }
      }

      previousTotalAlertCount = merged.length;
      writeStatusJsonFile(merged);
      // Persist logs/announced IDs silently WITHOUT triggering auto-backup
      persistStore({ triggerAutoBackup: false });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to reach api.weather.gov';
      lastPollStatus = 'error';
      lastPollError = msg;
      addLog('ERROR', 'poll', `NWS poll failed: ${msg}`);
      persistStore({ triggerAutoBackup: false });
    } finally {
      pollInFlight = false;
    }
  };

  const reconcileSchedulers = () => {
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
    if (tailTimer) {
      clearInterval(tailTimer);
      tailTimer = null;
    }

    if (!store.config.enabled || !deps.isModuleEnabled() || deps.isDemoMode()) {
      nextPollAt = null;
      return;
    }

    const pollMs = Math.max(60, store.config.pollIntervalSec) * 1000;
    nextPollAt = new Date(Date.now() + pollMs).toISOString();
    pollTimer = setInterval(() => {
      if (!deps.isModuleEnabled() || !store.config.enabled) return;
      void pollNwsAlerts({ manual: false });
    }, pollMs);

    if (store.config.tailmessageEnabled) {
      const tailMs = Math.max(5, store.config.tailmessageIntervalMin) * 60 * 1000;
      tailTimer = setInterval(() => {
        if (!deps.isModuleEnabled() || !store.config.enabled || !store.config.tailmessageEnabled) {
          return;
        }
        const active = getMergedActiveAlerts();
        if (active.length > 0) {
          void refreshTailmessageAudio(active, true);
        }
      }, tailMs);
    }
  };

  type WeatherAuthSession = NonNullable<ReturnType<WeatherAlertsEngineDeps['getSession']>>;

  const requireWeatherAccess = (req: Request, res: Response): WeatherAuthSession | null => {
    const sess = deps.getSession(req);
    if (!sess) {
      res.status(401).json({ error: 'Authentication required.' });
      return null;
    }
    if (sess.role !== 'admin' && !sess.allowWeatherAlerts) {
      res.status(403).json({
        error: 'Weather Alerts configuration access is not enabled for this user account.',
      });
      return null;
    }
    return sess;
  };

  const getAllowedNodesSet = (sess: WeatherAuthSession): Set<string> | null => {
    if (sess.role === 'admin' || sess.weatherAllowAllNodes) return null;
    return new Set(sess.weatherAllowedNodes.filter((n) => SAFE_NODE_RE.test(n)));
  };

  const buildStatePayload = async (
    sess?: WeatherAuthSession | null
  ): Promise<WeatherAlertsStateResponse> => {
    const station = deps.getStationIdentity();
    const ttsCapabilities = await deps.getTtsCapabilities();
    const activeAlerts = getMergedActiveAlerts();
    const allLocalNodes = getAvailableLocalNodes();
    const allowedSet = sess ? getAllowedNodesSet(sess) : null;
    const visibleLocalNodes = allowedSet
      ? allLocalNodes.filter((n) => allowedSet.has(n.nodeNumber))
      : allLocalNodes;
    const visibleConfig: WeatherAlertsConfig = allowedSet
      ? {
          ...store.config,
          targetNodes: store.config.targetNodes.filter((n) => allowedSet.has(n)),
        }
      : store.config;

    return {
      config: visibleConfig,
      activeAlerts,
      injectedCount: store.injectedAlerts.length,
      lastPollAt,
      nextPollAt,
      lastPollStatus,
      lastPollError,
      lastTailmessageAt,
      tailmessageAudioFilename,
      lastBroadcastAudioFilename,
      inQuietHours: isInQuietHoursNow(store.config),
      hostMode: deps.isLiveMode() ? 'live-debian' : 'workbench',
      demoMode: deps.isDemoMode(),
      stationCallsign: station.callsign || 'N0CALL',
      stationLocation: station.location || '',
      stationLatitude: Number.isFinite(station.latitude) ? station.latitude : 0,
      stationLongitude: Number.isFinite(station.longitude) ? station.longitude : 0,
      localNodes: visibleLocalNodes,
      restrictedToNodes: allowedSet ? Array.from(allowedSet) : null,
      ttsCapabilities,
      logs: store.logs.slice(0, 80),
    };
  };

  // ============================================================================
  // REST Routes (/api/weather-alerts/*)
  // ============================================================================

  app.get('/api/weather-alerts/state', async (req: Request, res: Response) => {
    const sess = requireWeatherAccess(req, res);
    if (!sess) return;
    try {
      res.json(await buildStatePayload(sess));
    } catch (err) {
      res.status(500).json({ error: (err as Error).message || 'Failed to load Weather Alerts state.' });
    }
  });

  app.put('/api/weather-alerts/config', async (req: Request, res: Response) => {
    const sess = requireWeatherAccess(req, res);
    if (!sess) return;
    const prevEnabled = store.config.enabled;
    const nextConfig = sanitizeWeatherAlertsConfig(req.body, store.config);
    const allowedSet = getAllowedNodesSet(sess);

    if (allowedSet) {
      // Strictly reject any attempt by a node-restricted user to add an unauthorized ASL3 node
      const existingNodeSet = new Set(store.config.targetNodes);
      const unauthorizedAdded = nextConfig.targetNodes.filter(
        (n) => !allowedSet.has(n) && !existingNodeSet.has(n)
      );
      if (unauthorizedAdded.length > 0) {
        res.status(403).json({
          error: `Forbidden: Your account is not permitted to target ASL3 node(s): ${unauthorizedAdded.join(', ')}.`,
        });
        return;
      }
      // Preserve admin-assigned out-of-scope targetNodes untouched while applying user's changes to their permitted nodes
      const preservedOutOfScope = store.config.targetNodes.filter((n) => !allowedSet.has(n));
      const permittedSelected = nextConfig.targetNodes.filter((n) => allowedSet.has(n));
      nextConfig.targetNodes = Array.from(new Set([...preservedOutOfScope, ...permittedSelected]));
    }

    store.config = nextConfig;
    addLog(
      'INFO',
      'system',
      `Weather Alerts settings saved by ${sess.username} (${nextConfig.enabled ? 'Enabled' : 'Paused'}, ${nextConfig.zones.filter((z) => z.enabled).length} zone(s), ${nextConfig.targetNodes.length} ASL3 node(s)).`
    );
    // Explicitly trigger auto-backup ONLY when operator saves configuration
    persistStore({ triggerAutoBackup: true, reason: 'Weather Alerts (SkywarnPlus-NG) settings updated' });
    reconcileSchedulers();

    // If newly enabled with zones, run an immediate background poll
    if (!prevEnabled && nextConfig.enabled && nextConfig.zones.some((z) => z.enabled)) {
      void pollNwsAlerts({ manual: false });
    }

    res.json({
      ok: true,
      state: await buildStatePayload(sess),
    });
  });

  app.post('/api/weather-alerts/poll', async (req: Request, res: Response) => {
    const sess = requireWeatherAccess(req, res);
    if (!sess) return;
    const suppressBroadcast = Boolean((req.body as { suppressBroadcast?: unknown })?.suppressBroadcast);
    await pollNwsAlerts({
      manual: true,
      suppressBroadcast,
      allowedNodesFilter: getAllowedNodesSet(sess),
    });
    res.json({
      ok: lastPollStatus !== 'error',
      error: lastPollError,
      state: await buildStatePayload(sess),
    });
  });

  app.get('/api/weather-alerts/zones/search', async (req: Request, res: Response) => {
    const sess = requireWeatherAccess(req, res);
    if (!sess) return;
    const stateCode = String(req.query.state ?? '').trim().toUpperCase();
    const query = cleanText(req.query.q, 64).toLowerCase();
    if (!US_STATE_RE.test(stateCode)) {
      res.status(400).json({ error: 'Provide a valid 2-letter US state/territory code (e.g., CA, TX, OH).' });
      return;
    }

    try {
      const cached = stateZonesCache.get(stateCode);
      let zones: WeatherAlertZone[];
      if (cached && Date.now() - cached.fetchedAt < 15 * 60 * 1000) {
        zones = cached.zones;
      } else {
        const data = (await fetchNwsJson(
          `/zones?area=${encodeURIComponent(stateCode)}`,
          getUserAgent()
        )) as {
          features?: Array<{ properties?: Record<string, unknown> }>;
        };
        const seen = new Set<string>();
        zones = [];
        for (const f of Array.isArray(data.features) ? data.features : []) {
          const p = f.properties;
          if (!p) continue;
          const code = typeof p.id === 'string' ? p.id.trim().toUpperCase() : '';
          if (!UGC_CODE_RE.test(code) || seen.has(code)) continue;
          seen.add(code);
          const rawType = typeof p.type === 'string' ? p.type.toLowerCase() : '';
          const type: WeatherAlertZoneType =
            rawType === 'county'
              ? 'county'
              : rawType === 'fire'
              ? 'fire'
              : code[2] === 'C'
              ? 'county'
              : 'forecast';
          zones.push({
            code,
            name: cleanText(p.name, 96, code),
            state: stateCode,
            type,
            enabled: true,
          });
        }
        zones.sort((a, b) => a.name.localeCompare(b.name));
        stateZonesCache.set(stateCode, { fetchedAt: Date.now(), zones });
      }

      const filtered = query
        ? zones.filter(
            (z) =>
              z.name.toLowerCase().includes(query) || z.code.toLowerCase().includes(query)
          )
        : zones;

      res.json({
        state: stateCode,
        total: filtered.length,
        zones: filtered.slice(0, 80),
      });
    } catch (err) {
      res.status(502).json({
        error: `Unable to load NWS zones for ${stateCode}: ${(err as Error).message}`,
      });
    }
  });

  app.post('/api/weather-alerts/zones/detect', async (req: Request, res: Response) => {
    const sess = requireWeatherAccess(req, res);
    if (!sess) return;
    const station = deps.getStationIdentity();
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const rawLat = typeof body.latitude === 'number' ? body.latitude : station.latitude;
    const rawLon = typeof body.longitude === 'number' ? body.longitude : station.longitude;

    if (
      !Number.isFinite(rawLat) ||
      !Number.isFinite(rawLon) ||
      rawLat < -90 ||
      rawLat > 90 ||
      rawLon < -180 ||
      rawLon > 180 ||
      (rawLat === 0 && rawLon === 0)
    ) {
      res.status(400).json({
        error:
          'Set valid station Latitude and Longitude in Advanced → Station ID first, or search zones by state.',
      });
      return;
    }

    try {
      const latStr = rawLat.toFixed(4);
      const lonStr = rawLon.toFixed(4);
      const pointData = (await fetchNwsJson(`/points/${latStr},${lonStr}`, getUserAgent())) as {
        properties?: Record<string, unknown>;
      };
      const props = pointData.properties ?? {};
      const relLoc =
        props.relativeLocation && typeof props.relativeLocation === 'object'
          ? ((props.relativeLocation as Record<string, unknown>).properties as
              | Record<string, unknown>
              | undefined)
          : undefined;
      const detectedState =
        typeof relLoc?.state === 'string' && US_STATE_RE.test(relLoc.state.toUpperCase())
          ? relLoc.state.toUpperCase()
          : '';
      const cityLabel = cleanText(relLoc?.city, 64);

      const extractZoneRef = (
        urlVal: unknown,
        type: WeatherAlertZoneType
      ): { code: string; apiType: string; type: WeatherAlertZoneType } | null => {
        if (typeof urlVal !== 'string') return null;
        const m = urlVal.match(/\/zones\/([a-z]+)\/([A-Z]{2}[CZ]\d{3})$/i);
        if (!m) return null;
        const code = m[2].toUpperCase();
        if (!UGC_CODE_RE.test(code)) return null;
        return { code, apiType: m[1].toLowerCase(), type };
      };

      const refs = [
        extractZoneRef(props.county, 'county'),
        extractZoneRef(props.forecastZone, 'forecast'),
        extractZoneRef(props.fireWeatherZone, 'fire'),
      ].filter((r): r is NonNullable<typeof r> => r !== null);

      const detectedZones: WeatherAlertZone[] = [];
      const seen = new Set<string>();
      for (const ref of refs) {
        if (seen.has(ref.code)) continue;
        seen.add(ref.code);
        let zoneName = cityLabel ? `${cityLabel} (${ref.type})` : ref.code;
        try {
          const zData = (await fetchNwsJson(
            `/zones/${encodeURIComponent(ref.apiType)}/${encodeURIComponent(ref.code)}`,
            getUserAgent()
          )) as { properties?: Record<string, unknown> };
          if (zData.properties?.name) {
            zoneName = cleanText(zData.properties.name, 96, zoneName);
          }
        } catch {
          // Use fallback zone name if detail lookup fails
        }
        detectedZones.push({
          code: ref.code,
          name: zoneName,
          state: detectedState || ref.code.slice(0, 2),
          type: ref.type,
          enabled: true,
        });
      }

      if (detectedZones.length === 0) {
        res.status(404).json({
          error: `No NOAA/NWS forecast or county zones were returned for ${latStr}, ${lonStr} (NWS covers US territories only).`,
        });
        return;
      }

      res.json({
        ok: true,
        location: cityLabel && detectedState ? `${cityLabel}, ${detectedState}` : `${latStr}, ${lonStr}`,
        zones: detectedZones,
      });
    } catch (err) {
      res.status(502).json({
        error: `NWS point lookup failed: ${(err as Error).message}`,
      });
    }
  });

  app.post('/api/weather-alerts/inject', async (req: Request, res: Response) => {
    const sess = requireWeatherAccess(req, res);
    if (!sess) return;
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const event = cleanText(body.event, 96, 'Tornado Warning') || 'Tornado Warning';
    const severity = normalizeSeverity(body.severity ?? 'Extreme');
    const areaDesc =
      cleanText(body.areaDesc, 160) ||
      store.config.zones[0]?.name ||
      deps.getStationIdentity().location ||
      'Local Repeater Coverage Area';
    const durationMinRaw =
      typeof body.durationMin === 'number' && Number.isFinite(body.durationMin)
        ? Math.round(body.durationMin)
        : 30;
    const durationMin = Math.max(2, Math.min(240, durationMinRaw));
    const headline =
      cleanText(body.headline, 240) ||
      `TEST ${event} issued for ${areaDesc} until ${new Date(Date.now() + durationMin * 60_000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
    const description =
      cleanText(body.description, 1200) ||
      `This is a SkywarnPlus-NG test alert injected from DVSwitch Console to verify NWS alert filtering, TTS synthesis, tailmessage generation, and AllStarLink 3 node playback.`;
    const instruction =
      cleanText(body.instruction, 600) ||
      'This is only a test. No emergency action is required.';
    const broadcastNow = Boolean(body.broadcastNow);

    const allowedSet = getAllowedNodesSet(sess);
    const permittedBroadcastNodes = allowedSet
      ? store.config.targetNodes.filter((n) => allowedSet.has(n))
      : store.config.targetNodes;

    if (broadcastNow && allowedSet && permittedBroadcastNodes.length === 0) {
      res.status(403).json({
        error:
          allowedSet.size === 0
            ? 'Your account does not have any permitted ASL3 nodes assigned for Weather Alerts playback.'
            : `None of your permitted ASL3 node(s) (${Array.from(allowedSet).join(', ')}) are enabled as target nodes.`,
      });
      return;
    }

    const nowIso = new Date().toISOString();
    const expiresIso = new Date(Date.now() + durationMin * 60_000).toISOString();
    const injectedItem: WeatherAlertItem = {
      id: `urn:dvswitch:skywarn:test:${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`,
      event,
      severity: severity === 'Unknown' ? 'Severe' : severity,
      urgency: 'Immediate',
      certainty: 'Observed',
      headline,
      description,
      instruction,
      areaDesc,
      affectedZones: store.config.zones.filter((z) => z.enabled).map((z) => z.code).slice(0, 5),
      senderName: 'SkywarnPlus-NG Test Injector',
      onset: nowIso,
      effective: nowIso,
      expires: expiresIso,
      ends: expiresIso,
      status: 'Test',
      messageType: 'Alert',
      injected: true,
      firstSeenAt: nowIso,
      lastAnnouncedAt: broadcastNow ? nowIso : null,
    };

    store.injectedAlerts = [injectedItem, ...store.injectedAlerts].slice(0, 10);
    store.announcedAlertIds = Array.from(
      new Set([...store.announcedAlertIds, injectedItem.id])
    ).slice(-200);
    previousTotalAlertCount = getMergedActiveAlerts().length;

    addLog('WARN', 'inject', `Injected test alert (${sess.username}): ${injectedItem.event} (${injectedItem.severity}) for ${areaDesc}.`, {
      event: injectedItem.event,
    });

    let playbackResult: {
      audioFilename: string;
      durationSec: number;
      engineUsed: string;
      playedNodes: string[];
      errors: string[];
    } | null = null;

    try {
      const script = buildAlertSpeechScript([injectedItem], store.config, 'sayalert');
      playbackResult = await synthesizeAndOptionallyPlay({
        text: script,
        outputBaseName: `wx_test_${Date.now().toString(36)}`,
        kind: 'inject',
        eventLabel: `TEST ${injectedItem.event}`,
        playOnNodes: broadcastNow && permittedBroadcastNodes.length > 0,
        overrideNodes: permittedBroadcastNodes,
      });
      if (store.config.tailmessageEnabled) {
        await refreshTailmessageAudio(getMergedActiveAlerts(), false);
      }
    } catch (err) {
      addLog('ERROR', 'inject', `Test alert TTS synthesis failed: ${(err as Error).message}`);
    }

    writeStatusJsonFile(getMergedActiveAlerts());
    persistStore({ triggerAutoBackup: false });

    res.json({
      ok: true,
      alert: injectedItem,
      playback: playbackResult,
      state: await buildStatePayload(sess),
    });
  });

  app.delete('/api/weather-alerts/inject', async (req: Request, res: Response) => {
    const sess = requireWeatherAccess(req, res);
    if (!sess) return;
    const count = store.injectedAlerts.length;
    const playAllClear = req.query.allClear === 'true';
    store.injectedAlerts = [];
    const remaining = getMergedActiveAlerts();
    previousTotalAlertCount = remaining.length;

    addLog('INFO', 'inject', `Cleared ${count} injected test alert(s) (${sess.username}).`);

    const allowedSet = getAllowedNodesSet(sess);
    const permittedNodes = allowedSet
      ? store.config.targetNodes.filter((n) => allowedSet.has(n))
      : store.config.targetNodes;

    if (playAllClear && remaining.length === 0 && store.config.sayAllClear && permittedNodes.length > 0) {
      try {
        await synthesizeAndOptionallyPlay({
          text: normalizeSpokenTextForRadio(store.config.allClearText),
          outputBaseName: `wx_allclear_${Date.now().toString(36)}`,
          kind: 'allclear',
          eventLabel: 'All Clear (Test)',
          playOnNodes: true,
          overrideNodes: permittedNodes,
        });
      } catch (err) {
        addLog('ERROR', 'allclear', `All Clear playback failed: ${(err as Error).message}`);
      }
    }

    writeStatusJsonFile(remaining);
    persistStore({ triggerAutoBackup: false });
    res.json({
      ok: true,
      cleared: count,
      state: await buildStatePayload(sess),
    });
  });

  app.post('/api/weather-alerts/broadcast-now', async (req: Request, res: Response) => {
    const sess = requireWeatherAccess(req, res);
    if (!sess) return;
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const alertId = typeof body.alertId === 'string' ? body.alertId.trim() : '';
    const previewOnly = Boolean(body.previewOnly);
    const kindParam = body.kind === 'tailmessage' ? 'tailmessage' : body.kind === 'allclear' ? 'allclear' : 'sayalert';
    const overrideNodes = Array.isArray(body.nodes)
      ? body.nodes.map((n) => String(n).trim()).filter((n) => SAFE_NODE_RE.test(n))
      : undefined;

    const allowedSet = getAllowedNodesSet(sess);
    if (!previewOnly && allowedSet && overrideNodes) {
      const forbidden = overrideNodes.filter((n) => !allowedSet.has(n));
      if (forbidden.length > 0) {
        res.status(403).json({
          error: `Forbidden: Your account is not permitted to broadcast on ASL3 node(s): ${forbidden.join(', ')}.`,
        });
        return;
      }
    }

    const effectiveNodes = allowedSet
      ? (overrideNodes ?? store.config.targetNodes).filter((n) => allowedSet.has(n))
      : (overrideNodes ?? store.config.targetNodes);

    const merged = getMergedActiveAlerts();
    const targetAlerts = alertId
      ? merged.filter((a) => a.id === alertId)
      : merged;

    let script = '';
    let eventLabel = '';
    if (kindParam === 'allclear') {
      script = normalizeSpokenTextForRadio(store.config.allClearText);
      eventLabel = 'All Clear Announcement';
    } else if (targetAlerts.length > 0) {
      script = buildAlertSpeechScript(targetAlerts, store.config, kindParam);
      eventLabel =
        targetAlerts.length === 1
          ? targetAlerts[0].event
          : `${targetAlerts.length} Active Weather Alerts`;
    } else if (previewOnly) {
      // Sample preview when no live alert is active so operator can test TTS voice & courtesy tone
      const sampleZone =
        store.config.zones[0]?.name || deps.getStationIdentity().location || 'Local County';
      const sampleAlert: WeatherAlertItem = {
        id: 'sample-preview',
        event: 'Severe Thunderstorm Warning',
        severity: 'Severe',
        urgency: 'Immediate',
        certainty: 'Observed',
        headline: '',
        description: '',
        instruction: '',
        areaDesc: sampleZone,
        affectedZones: [],
        senderName: 'National Weather Service',
        onset: null,
        effective: null,
        expires: null,
        ends: null,
        status: 'Test',
        messageType: 'Alert',
        injected: true,
        firstSeenAt: new Date().toISOString(),
        lastAnnouncedAt: null,
      };
      script = buildAlertSpeechScript([sampleAlert], store.config, kindParam);
      eventLabel = 'Sample Weather Alert Preview';
    } else {
      res.status(400).json({
        error: 'No active weather alerts to broadcast. Inject a test alert or preview the All Clear announcement.',
      });
      return;
    }

    if (!previewOnly && effectiveNodes.length === 0) {
      res.status(allowedSet ? 403 : 400).json({
        error: allowedSet
          ? allowedSet.size === 0
            ? 'Your account does not have any permitted ASL3 nodes assigned for Weather Alerts playback.'
            : `Select at least one of your permitted ASL3 node(s) (${Array.from(allowedSet).join(', ')}) in Voice & ASL3 Nodes before broadcasting.`
          : 'Select at least one target ASL3 node in Voice & ASL3 Nodes before broadcasting on air.',
      });
      return;
    }

    try {
      const outputBaseName =
        kindParam === 'tailmessage'
          ? 'wx_tailmessage'
          : `wx_manual_${Date.now().toString(36)}`;
      const result = await synthesizeAndOptionallyPlay({
        text: script,
        outputBaseName,
        kind: kindParam === 'allclear' ? 'allclear' : kindParam === 'tailmessage' ? 'tailmessage' : 'broadcast',
        eventLabel,
        playOnNodes: !previewOnly,
        overrideNodes: effectiveNodes,
      });
      if (!previewOnly) {
        const nowIso = new Date().toISOString();
        for (const a of targetAlerts) {
          a.lastAnnouncedAt = nowIso;
        }
      }
      persistStore({ triggerAutoBackup: false });
      res.json({
        ok: true,
        script,
        audioUrl: `/api/weather-alerts/audio/${encodeURIComponent(result.audioFilename)}`,
        ...result,
        state: await buildStatePayload(sess),
      });
    } catch (err) {
      res.status(500).json({
        error: (err as Error).message || 'Failed to synthesize weather alert audio.',
      });
    }
  });

  app.get('/api/weather-alerts/audio/:filename', (req: Request, res: Response) => {
    const sess = requireWeatherAccess(req, res);
    if (!sess) return;
    const rawName = String(req.params.filename ?? '').replace(/\.(wav|ulaw)$/i, '');
    if (!SAFE_WX_AUDIO_RE.test(rawName)) {
      res.status(400).json({ error: 'Invalid weather alert audio filename.' });
      return;
    }
    const baseDir = path.resolve(deps.getAnnouncementsDir());
    const wavPath = path.resolve(baseDir, `${rawName}.wav`);
    if (!wavPath.startsWith(baseDir + path.sep) || !fs.existsSync(wavPath)) {
      res.status(404).json({ error: 'Weather alert audio file not found.' });
      return;
    }
    res.setHeader('Content-Type', 'audio/wav');
    res.setHeader('Cache-Control', 'no-store');
    fs.createReadStream(wavPath).pipe(res);
  });

  // Start background scheduler if enabled
  reconcileSchedulers();
  if (store.config.enabled && deps.isModuleEnabled() && !deps.isDemoMode() && store.config.zones.some((z) => z.enabled)) {
    setTimeout(() => {
      void pollNwsAlerts({ manual: false });
    }, 3000);
  }

  return {
    reloadFromDisk: () => {
      store = loadStoreFromDisk();
      reconcileSchedulers();
    },
    pollNow: (opts) => pollNwsAlerts(opts),
    getActiveAlertSummary: () => {
      const active = getMergedActiveAlerts();
      return {
        count: active.length,
        highestSeverity: active[0]?.severity ?? null,
      };
    },
  };
}
