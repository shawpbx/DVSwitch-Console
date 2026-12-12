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
  DailyForecastPeriodSummary,
  DailyForecastStatusSummary,
  DailyForecastTarget,
  DailyWeatherForecastConfig,
  NormalizationTarget,
  PublicDashboardWeatherAlert,
  StationIdentity,
  WeatherAlertItem,
  WeatherAlertLocalNodeOption,
  WeatherAlertLogEntry,
  WeatherAlertLogKind,
  WeatherAlertSeverity,
  WeatherAlertSource,
  WeatherAlertTtsVoiceOption,
  WeatherAlertZone,
  WeatherAlertZoneType,
  WeatherAlertsConfig,
  WeatherAlertsStateResponse,
} from '../types/dvswitch.ts';
import { getHourMinuteInTimezone, resolveEffectiveTimezone } from './timezone.ts';

const NWS_API_ORIGIN = 'https://api.weather.gov';
const USGS_API_ORIGIN = 'https://earthquake.usgs.gov';
const NIFC_API_ORIGIN = 'https://services3.arcgis.com';
const NIFC_WFIGS_QUERY_PATH =
  '/T4QMspbfLg3qTGWY/arcgis/rest/services/WFIGS_Interagency_Perimeters_Current/FeatureServer/0/query';
const UGC_CODE_RE = /^[A-Z]{2}[CZ]\d{3}$/;
const US_STATE_RE = /^[A-Z]{2}$/;
const SAFE_NODE_RE = /^\d{4,7}$/;
const SAFE_WX_AUDIO_RE = /^wx_[a-zA-Z0-9_-]{2,80}$/;
const SAFE_NWS_FORECAST_PATH_RE = /^\/gridpoints\/[A-Z0-9]{2,6}\/\d{1,4},\d{1,4}\/forecast$/i;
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

const VALID_FORECAST_TONES: Array<'soft_two_tone' | 'repeater_beep' | 'none'> = [
  'soft_two_tone',
  'repeater_beep',
  'none',
];

const VALID_NORM_TARGETS: NormalizationTarget[] = ['broadcast', '-3dB', '-6dB'];

export const DEFAULT_DAILY_FORECAST_CONFIG: DailyWeatherForecastConfig = {
  enabled: false,
  latitude: null,
  longitude: null,
  locationLabel: '',
  cachedGridId: null,
  cachedGridX: null,
  cachedGridY: null,
  cachedForecastUrl: null,
  cachedCoordsKey: null,
  target: 'next_day_full',
  time: '19:05',
  daysOfWeek: [0, 1, 2, 3, 4, 5, 6],
  courtesyToneEnabled: true,
  courtesyTone: 'soft_two_tone',
  prefixText: '',
};

export const DEFAULT_WEATHER_ALERTS_CONFIG: WeatherAlertsConfig = {
  enabled: false,
  pollIntervalSec: 120,
  zones: [],
  earthquakesEnabled: false,
  earthquakeMinMagnitude: 3.5,
  earthquakeMaxRadiusMiles: 100,
  earthquakeLookbackHours: 6,
  wildfiresEnabled: false,
  wildfireMaxRadiusMiles: 50,
  wildfireMinAcres: 10,
  wildfireMaxContainmentPct: 95,
  wildfireIncludePrescribed: false,
  targetNodes: [],
  playbackMode: 'localplay',
  sayAlert: true,
  alertRepeatIntervalMin: 5,
  maxBroadcastsPerAlert: 5,
  sayAllClear: true,
  allClearText:
    'Attention all stations. All National Weather Service alerts for our area have expired. Normal operations resumed.',
  alertPrefixText: 'Skywarn weather alert.',
  sayCountyNames: true,
  sayAlertSuffix: true,
  alertSuffixText: 'Monitor local NOAA Weather Radio for updates.',
  groupAlertsByArea: true,
  includeFullDescriptionsInGrouped: false,
  groupDebounceSec: 15,
  tailmessageEnabled: true,
  tailmessageIntervalMin: 15,
  tailmessageQuietHoursEnabled: false,
  tailmessageQuietHoursStart: '22:00',
  tailmessageQuietHoursEnd: '07:00',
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
  volumeDb: 0,
  exportStatusJson: true,
  showOnPublicDashboard: true,
  dailyForecast: { ...DEFAULT_DAILY_FORECAST_CONFIG },
};

interface AlertBroadcastTracker {
  count: number;
  lastSentAt: string;
}

interface PersistedWeatherAlertsStore {
  config: WeatherAlertsConfig;
  injectedAlerts: WeatherAlertItem[];
  announcedAlertIds: string[];
  announcedAlertVersions?: Record<string, string>;
  dismissedAlertIds: string[];
  alertBroadcastState: Record<string, AlertBroadcastTracker>;
  logs: WeatherAlertLogEntry[];
}

export interface WeatherAlertsEngineDeps {
  rootDir: string;
  isLiveMode: () => boolean;
  isDemoMode: () => boolean;
  isModuleEnabled: () => boolean;
  getStationIdentity: () => StationIdentity;
  getHostSystemTimezone?: () => string;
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
    volumeDb?: number;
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
  getPublicDashboardAlerts: () => PublicDashboardWeatherAlert[];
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
  const eqMagRaw =
    typeof obj.earthquakeMinMagnitude === 'number' && Number.isFinite(obj.earthquakeMinMagnitude)
      ? obj.earthquakeMinMagnitude
      : (fallback.earthquakeMinMagnitude ?? DEFAULT_WEATHER_ALERTS_CONFIG.earthquakeMinMagnitude);
  const eqRadiusRaw =
    typeof obj.earthquakeMaxRadiusMiles === 'number' && Number.isFinite(obj.earthquakeMaxRadiusMiles)
      ? Math.round(obj.earthquakeMaxRadiusMiles)
      : (fallback.earthquakeMaxRadiusMiles ?? DEFAULT_WEATHER_ALERTS_CONFIG.earthquakeMaxRadiusMiles);
  const eqLookbackRaw =
    typeof obj.earthquakeLookbackHours === 'number' && Number.isFinite(obj.earthquakeLookbackHours)
      ? Math.round(obj.earthquakeLookbackHours)
      : (fallback.earthquakeLookbackHours ?? DEFAULT_WEATHER_ALERTS_CONFIG.earthquakeLookbackHours);
  const wfRadiusRaw =
    typeof obj.wildfireMaxRadiusMiles === 'number' && Number.isFinite(obj.wildfireMaxRadiusMiles)
      ? Math.round(obj.wildfireMaxRadiusMiles)
      : (fallback.wildfireMaxRadiusMiles ?? DEFAULT_WEATHER_ALERTS_CONFIG.wildfireMaxRadiusMiles);
  const wfMinAcresRaw =
    typeof obj.wildfireMinAcres === 'number' && Number.isFinite(obj.wildfireMinAcres)
      ? Math.round(obj.wildfireMinAcres)
      : (fallback.wildfireMinAcres ?? DEFAULT_WEATHER_ALERTS_CONFIG.wildfireMinAcres);
  const wfMaxContainRaw =
    typeof obj.wildfireMaxContainmentPct === 'number' &&
    Number.isFinite(obj.wildfireMaxContainmentPct)
      ? Math.round(obj.wildfireMaxContainmentPct)
      : (fallback.wildfireMaxContainmentPct ??
        DEFAULT_WEATHER_ALERTS_CONFIG.wildfireMaxContainmentPct);
  const repeatIntervalRaw =
    typeof obj.alertRepeatIntervalMin === 'number' && Number.isFinite(obj.alertRepeatIntervalMin)
      ? Math.round(obj.alertRepeatIntervalMin)
      : (fallback.alertRepeatIntervalMin ?? DEFAULT_WEATHER_ALERTS_CONFIG.alertRepeatIntervalMin);
  const maxBroadcastsRaw =
    typeof obj.maxBroadcastsPerAlert === 'number' && Number.isFinite(obj.maxBroadcastsPerAlert)
      ? Math.round(obj.maxBroadcastsPerAlert)
      : (fallback.maxBroadcastsPerAlert ?? DEFAULT_WEATHER_ALERTS_CONFIG.maxBroadcastsPerAlert);
  const tailRaw =
    typeof obj.tailmessageIntervalMin === 'number' && Number.isFinite(obj.tailmessageIntervalMin)
      ? Math.round(obj.tailmessageIntervalMin)
      : fallback.tailmessageIntervalMin;
  const groupDebounceRaw =
    typeof obj.groupDebounceSec === 'number' && Number.isFinite(obj.groupDebounceSec)
      ? Math.round(obj.groupDebounceSec)
      : (fallback.groupDebounceSec ?? DEFAULT_WEATHER_ALERTS_CONFIG.groupDebounceSec);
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
  const tailmessageQuietHoursStart =
    typeof obj.tailmessageQuietHoursStart === 'string' &&
    HHMM_RE.test(obj.tailmessageQuietHoursStart.trim())
      ? obj.tailmessageQuietHoursStart.trim()
      : (fallback.tailmessageQuietHoursStart ?? DEFAULT_WEATHER_ALERTS_CONFIG.tailmessageQuietHoursStart ?? '22:00');
  const tailmessageQuietHoursEnd =
    typeof obj.tailmessageQuietHoursEnd === 'string' &&
    HHMM_RE.test(obj.tailmessageQuietHoursEnd.trim())
      ? obj.tailmessageQuietHoursEnd.trim()
      : (fallback.tailmessageQuietHoursEnd ?? DEFAULT_WEATHER_ALERTS_CONFIG.tailmessageQuietHoursEnd ?? '07:00');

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
  const volumeDbRaw =
    typeof obj.volumeDb === 'number' && Number.isFinite(obj.volumeDb)
      ? obj.volumeDb
      : Number.parseFloat(String(obj.volumeDb ?? ''));
  const volumeDb = Number.isFinite(volumeDbRaw)
    ? Math.round(Math.max(-18, Math.min(6, volumeDbRaw)) * 2) / 2
    : (fallback.volumeDb ?? 0);

  return {
    enabled: typeof obj.enabled === 'boolean' ? obj.enabled : fallback.enabled,
    pollIntervalSec: Math.max(60, Math.min(600, pollRaw)),
    zones: sanitizeZones(obj.zones, fallback.zones),
    earthquakesEnabled:
      typeof obj.earthquakesEnabled === 'boolean'
        ? obj.earthquakesEnabled
        : (fallback.earthquakesEnabled ?? false),
    earthquakeMinMagnitude: Math.round(Math.max(1.0, Math.min(9.0, eqMagRaw)) * 10) / 10,
    earthquakeMaxRadiusMiles: Math.max(5, Math.min(500, eqRadiusRaw)),
    earthquakeLookbackHours: Math.max(1, Math.min(72, eqLookbackRaw)),
    wildfiresEnabled:
      typeof obj.wildfiresEnabled === 'boolean'
        ? obj.wildfiresEnabled
        : (fallback.wildfiresEnabled ?? false),
    wildfireMaxRadiusMiles: Math.max(5, Math.min(500, wfRadiusRaw)),
    wildfireMinAcres: Math.max(0, Math.min(50000, wfMinAcresRaw)),
    wildfireMaxContainmentPct: Math.max(0, Math.min(100, wfMaxContainRaw)),
    wildfireIncludePrescribed:
      typeof obj.wildfireIncludePrescribed === 'boolean'
        ? obj.wildfireIncludePrescribed
        : (fallback.wildfireIncludePrescribed ?? false),
    targetNodes,
    playbackMode:
      obj.playbackMode === 'playback' || obj.playbackMode === 'localplay'
        ? obj.playbackMode
        : fallback.playbackMode,
    sayAlert: typeof obj.sayAlert === 'boolean' ? obj.sayAlert : fallback.sayAlert,
    alertRepeatIntervalMin: Math.max(1, Math.min(60, repeatIntervalRaw)),
    maxBroadcastsPerAlert: Math.max(0, Math.min(50, maxBroadcastsRaw)),
    sayAllClear: typeof obj.sayAllClear === 'boolean' ? obj.sayAllClear : fallback.sayAllClear,
    allClearText: cleanText(obj.allClearText, 400, fallback.allClearText) || fallback.allClearText,
    alertPrefixText: cleanText(obj.alertPrefixText, 120, fallback.alertPrefixText),
    sayCountyNames:
      typeof obj.sayCountyNames === 'boolean' ? obj.sayCountyNames : fallback.sayCountyNames,
    sayAlertSuffix:
      typeof obj.sayAlertSuffix === 'boolean' ? obj.sayAlertSuffix : fallback.sayAlertSuffix,
    alertSuffixText: cleanText(obj.alertSuffixText, 240, fallback.alertSuffixText),
    groupAlertsByArea:
      typeof obj.groupAlertsByArea === 'boolean'
        ? obj.groupAlertsByArea
        : (fallback.groupAlertsByArea ?? true),
    includeFullDescriptionsInGrouped:
      typeof obj.includeFullDescriptionsInGrouped === 'boolean'
        ? obj.includeFullDescriptionsInGrouped
        : (fallback.includeFullDescriptionsInGrouped ?? false),
    groupDebounceSec: Math.max(0, Math.min(60, groupDebounceRaw)),
    tailmessageEnabled:
      typeof obj.tailmessageEnabled === 'boolean'
        ? obj.tailmessageEnabled
        : fallback.tailmessageEnabled,
    tailmessageIntervalMin: Math.max(1, Math.min(60, tailRaw)),
    tailmessageQuietHoursEnabled:
      typeof obj.tailmessageQuietHoursEnabled === 'boolean'
        ? obj.tailmessageQuietHoursEnabled
        : (fallback.tailmessageQuietHoursEnabled ?? false),
    tailmessageQuietHoursStart,
    tailmessageQuietHoursEnd,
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
    volumeDb,
    exportStatusJson:
      typeof obj.exportStatusJson === 'boolean' ? obj.exportStatusJson : fallback.exportStatusJson,
    showOnPublicDashboard:
      typeof obj.showOnPublicDashboard === 'boolean'
        ? obj.showOnPublicDashboard
        : (fallback.showOnPublicDashboard ?? true),
    dailyForecast: sanitizeDailyForecastConfig(
      obj.dailyForecast,
      fallback.dailyForecast ?? DEFAULT_DAILY_FORECAST_CONFIG
    ),
  };
}

function validateAndNormalizeNwsForecastUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 256) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.origin !== NWS_API_ORIGIN) return null;
    if (parsed.search || parsed.hash) return null;
    if (!SAFE_NWS_FORECAST_PATH_RE.test(parsed.pathname)) return null;
    return `${NWS_API_ORIGIN}${parsed.pathname}`;
  } catch {
    return null;
  }
}

function parseFiniteCoord(raw: unknown, min: number, max: number): number | null {
  if (raw === null || raw === undefined || raw === '') return null;
  const num =
    typeof raw === 'number'
      ? raw
      : typeof raw === 'string'
      ? Number.parseFloat(raw.trim())
      : NaN;
  if (!Number.isFinite(num) || num < min || num > max) return null;
  return Math.round(num * 10000) / 10000;
}

function sanitizeDailyForecastConfig(
  raw: unknown,
  fallback: DailyWeatherForecastConfig = DEFAULT_DAILY_FORECAST_CONFIG
): DailyWeatherForecastConfig {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const hasLatField = Object.prototype.hasOwnProperty.call(obj, 'latitude');
  const hasLonField = Object.prototype.hasOwnProperty.call(obj, 'longitude');
  const latitude = hasLatField
    ? parseFiniteCoord(obj.latitude, -90, 90)
    : (fallback.latitude ?? null);
  const longitude = hasLonField
    ? parseFiniteCoord(obj.longitude, -180, 180)
    : (fallback.longitude ?? null);

  const coordsKey =
    latitude !== null && longitude !== null && !(latitude === 0 && longitude === 0)
      ? `${latitude.toFixed(4)},${longitude.toFixed(4)}`
      : null;

  const rawCachedCoordsKey =
    typeof obj.cachedCoordsKey === 'string'
      ? obj.cachedCoordsKey.trim()
      : (fallback.cachedCoordsKey ?? null);
  const cacheStillValid = Boolean(coordsKey && rawCachedCoordsKey && coordsKey === rawCachedCoordsKey);

  const rawGridId =
    typeof obj.cachedGridId === 'string' ? obj.cachedGridId.trim().toUpperCase() : fallback.cachedGridId;
  const validGridId = rawGridId && /^[A-Z0-9]{2,6}$/.test(rawGridId) ? rawGridId : null;
  const rawGridX =
    typeof obj.cachedGridX === 'number' && Number.isInteger(obj.cachedGridX) && obj.cachedGridX >= 0 && obj.cachedGridX <= 9999
      ? obj.cachedGridX
      : fallback.cachedGridX;
  const rawGridY =
    typeof obj.cachedGridY === 'number' && Number.isInteger(obj.cachedGridY) && obj.cachedGridY >= 0 && obj.cachedGridY <= 9999
      ? obj.cachedGridY
      : fallback.cachedGridY;
  const validForecastUrl = validateAndNormalizeNwsForecastUrl(
    Object.prototype.hasOwnProperty.call(obj, 'cachedForecastUrl')
      ? obj.cachedForecastUrl
      : fallback.cachedForecastUrl
  );

  const target: DailyForecastTarget =
    obj.target === 'next_day_daytime'
      ? 'next_day_daytime'
      : obj.target === 'next_day_full'
      ? 'next_day_full'
      : fallback.target;

  const time =
    typeof obj.time === 'string' && HHMM_RE.test(obj.time.trim())
      ? obj.time.trim()
      : HHMM_RE.test(fallback.time)
      ? fallback.time
      : '19:05';

  const daysOfWeek = Array.isArray(obj.daysOfWeek)
    ? Array.from(
        new Set(
          obj.daysOfWeek
            .map((d) => (typeof d === 'number' ? Math.trunc(d) : Number.parseInt(String(d), 10)))
            .filter((d) => Number.isInteger(d) && d >= 0 && d <= 6)
        )
      ).sort((a, b) => a - b)
    : Array.isArray(fallback.daysOfWeek)
    ? [...fallback.daysOfWeek]
    : [0, 1, 2, 3, 4, 5, 6];

  const courtesyToneEnabled =
    typeof obj.courtesyToneEnabled === 'boolean'
      ? obj.courtesyToneEnabled
      : (fallback.courtesyToneEnabled ?? true);

  const courtesyTone: 'soft_two_tone' | 'repeater_beep' | 'none' = VALID_FORECAST_TONES.includes(
    obj.courtesyTone as 'soft_two_tone' | 'repeater_beep' | 'none'
  )
    ? (obj.courtesyTone as 'soft_two_tone' | 'repeater_beep' | 'none')
    : (fallback.courtesyTone ?? 'soft_two_tone');

  const locationLabel = cleanText(
    Object.prototype.hasOwnProperty.call(obj, 'locationLabel')
      ? obj.locationLabel
      : fallback.locationLabel,
    96,
    ''
  );

  const prefixText = cleanText(
    Object.prototype.hasOwnProperty.call(obj, 'prefixText')
      ? obj.prefixText
      : fallback.prefixText,
    240,
    ''
  );

  return {
    enabled: typeof obj.enabled === 'boolean' ? obj.enabled : (fallback.enabled ?? false),
    latitude,
    longitude,
    locationLabel,
    cachedGridId: cacheStillValid && validForecastUrl ? validGridId : null,
    cachedGridX: cacheStillValid && validForecastUrl ? (rawGridX ?? null) : null,
    cachedGridY: cacheStillValid && validForecastUrl ? (rawGridY ?? null) : null,
    cachedForecastUrl: cacheStillValid ? validForecastUrl : null,
    cachedCoordsKey: cacheStillValid && validForecastUrl ? coordsKey : null,
    target,
    time,
    daysOfWeek,
    courtesyToneEnabled,
    courtesyTone,
    prefixText,
  };
}

const WEEKDAY_SHORT_MAP: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

function getLocalCalendarParts(
  date: Date,
  timeZone?: string | null
): {
  year: number;
  month: number;
  day: number;
  dateKey: string;
  dayOfWeek: number;
  hour: number;
  minute: number;
  hhmm: string;
} {
  try {
    const tzOpt = timeZone ? { timeZone } : {};
    const parts = new Intl.DateTimeFormat('en-US', {
      ...tzOpt,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(date);
    const year = Number.parseInt(parts.find((p) => p.type === 'year')?.value ?? '', 10);
    const month = Number.parseInt(parts.find((p) => p.type === 'month')?.value ?? '', 10);
    const day = Number.parseInt(parts.find((p) => p.type === 'day')?.value ?? '', 10);
    const wdStr = parts.find((p) => p.type === 'weekday')?.value ?? '';
    const hour = Number.parseInt(parts.find((p) => p.type === 'hour')?.value ?? '', 10) % 24;
    const minute = Number.parseInt(parts.find((p) => p.type === 'minute')?.value ?? '', 10);
    if (
      Number.isFinite(year) &&
      Number.isFinite(month) &&
      Number.isFinite(day) &&
      Number.isFinite(hour) &&
      Number.isFinite(minute)
    ) {
      const dateKey = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      const hhmm = `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
      const dayOfWeek =
        wdStr in WEEKDAY_SHORT_MAP ? WEEKDAY_SHORT_MAP[wdStr] : new Date(Date.UTC(year, month - 1, day)).getUTCDay();
      return { year, month, day, dateKey, dayOfWeek, hour, minute, hhmm };
    }
  } catch {
    // fallback to system local
  }
  const year = date.getFullYear();
  const month = date.getMonth() + 1;
  const day = date.getDate();
  const hour = date.getHours();
  const minute = date.getMinutes();
  return {
    year,
    month,
    day,
    dateKey: `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
    dayOfWeek: date.getDay(),
    hour,
    minute,
    hhmm: `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`,
  };
}

function getTomorrowDateKey(now: Date, timeZone?: string | null): string {
  const today = getLocalCalendarParts(now, timeZone);
  const nextUtc = new Date(Date.UTC(today.year, today.month - 1, today.day + 1));
  return `${String(nextUtc.getUTCFullYear()).padStart(4, '0')}-${String(
    nextUtc.getUTCMonth() + 1
  ).padStart(2, '0')}-${String(nextUtc.getUTCDate()).padStart(2, '0')}`;
}

function computeNextDailyForecastIso(
  cfg: DailyWeatherForecastConfig,
  timeZone?: string | null,
  now = new Date()
): string | null {
  if (!cfg.enabled || !HHMM_RE.test(cfg.time) || !Array.isArray(cfg.daysOfWeek) || cfg.daysOfWeek.length === 0) {
    return null;
  }
  const [targetH, targetM] = cfg.time.split(':').map((n) => Number.parseInt(n, 10));
  const allowedDays = new Set(cfg.daysOfWeek);
  // Start checking from the next minute boundary, stepping smartly day-by-day using local calendar checks
  const baseParts = getLocalCalendarParts(now, timeZone);
  const nowMinutes = baseParts.hour * 60 + baseParts.minute;
  const targetMinutes = targetH * 60 + targetM;

  for (let dayOffset = 0; dayOffset <= 7; dayOffset += 1) {
    const candidateDay = (baseParts.dayOfWeek + dayOffset) % 7;
    if (!allowedDays.has(candidateDay)) continue;
    if (dayOffset === 0 && targetMinutes <= nowMinutes) continue;
    // Approximate epoch for target day/time then refine to exact local minute (handles DST transitions)
    const roughDeltaMin = dayOffset * 1440 + (targetMinutes - nowMinutes);
    let candidateMs = Math.floor(now.getTime() / 60_000) * 60_000 + roughDeltaMin * 60_000;
    for (let iter = 0; iter < 3; iter += 1) {
      const p = getLocalCalendarParts(new Date(candidateMs), timeZone);
      const diffMin = targetMinutes - (p.hour * 60 + p.minute);
      if (diffMin === 0) break;
      candidateMs += diffMin * 60_000;
    }
    const finalParts = getLocalCalendarParts(new Date(candidateMs), timeZone);
    if (
      allowedDays.has(finalParts.dayOfWeek) &&
      finalParts.hour === targetH &&
      finalParts.minute === targetM &&
      candidateMs > now.getTime()
    ) {
      return new Date(candidateMs).toISOString();
    }
  }
  return null;
}

export function normalizeForecastTextForSpeech(raw: string): string {
  if (!raw) return '';
  return raw
    .replace(/https?:\/\/\S+/gi, '')
    .replace(/[\r\n]+/g, ' ')
    .replace(/\*/g, ' ')
    .replace(/(\d+(?:\.\d+)?)\s*°\s*F\b/gi, '$1 degrees Fahrenheit')
    .replace(/(\d+(?:\.\d+)?)\s*°\s*C\b/gi, '$1 degrees Celsius')
    .replace(/(\d+(?:\.\d+)?)\s*°/g, '$1 degrees')
    .replace(/(\d+(?:\.\d+)?)\s*%/g, '$1 percent')
    .replace(/%/g, ' percent')
    .replace(/(\d+(?:\.\d+)?)\s*[-–]\s*(\d+(?:\.\d+)?)/g, '$1 to $2')
    .replace(/\bmph\b/gi, 'miles per hour')
    .replace(/\bkts?\b/gi, 'knots')
    .replace(/(\d+(?:\.\d+)?)\s+in\.(?=\s|$|[.,;])/gi, '$1 inches')
    .replace(/(\d+(?:\.\d+)?)\s+ft\.(?=\s|$|[.,;])/gi, '$1 feet')
    .replace(/\bNWS\b/g, 'National Weather Service')
    .replace(/\bNNE\b/g, 'north-northeast')
    .replace(/\bENE\b/g, 'east-northeast')
    .replace(/\bESE\b/g, 'east-southeast')
    .replace(/\bSSE\b/g, 'south-southeast')
    .replace(/\bSSW\b/g, 'south-southwest')
    .replace(/\bWSW\b/g, 'west-southwest')
    .replace(/\bWNW\b/g, 'west-northwest')
    .replace(/\bNNW\b/g, 'north-northwest')
    .replace(/\bNE\b/g, 'northeast')
    .replace(/\bNW\b/g, 'northwest')
    .replace(/\bSE\b/g, 'southeast')
    .replace(/\bSW\b/g, 'southwest')
    .replace(/\s*&\s*/g, ' and ')
    .replace(/([a-zA-Z])\/([a-zA-Z])/g, '$1 or $2')
    .replace(/\s+([.,!?;:])/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

export function selectNextDayForecastPeriods(
  periods: DailyForecastPeriodSummary[],
  target: DailyForecastTarget,
  timeZone?: string | null,
  now = new Date()
): DailyForecastPeriodSummary[] {
  if (!Array.isArray(periods) || periods.length === 0) return [];
  const tomorrowKey = getTomorrowDateKey(now, timeZone);

  const extractDateKey = (startTime: string): string => {
    const isoPrefix = typeof startTime === 'string' ? startTime.slice(0, 10) : '';
    if (/^\d{4}-\d{2}-\d{2}$/.test(isoPrefix)) return isoPrefix;
    const parsed = new Date(startTime);
    if (!Number.isNaN(parsed.getTime())) {
      return getLocalCalendarParts(parsed, timeZone).dateKey;
    }
    return '';
  };

  let dayIdx = periods.findIndex(
    (p) => p.isDaytime === true && extractDateKey(p.startTime) === tomorrowKey
  );
  if (dayIdx === -1) {
    dayIdx = periods.findIndex(
      (p) => p.isDaytime === true && extractDateKey(p.startTime) >= tomorrowKey
    );
  }
  if (dayIdx === -1) {
    dayIdx = periods.findIndex((p, idx) => idx > 0 && p.isDaytime === true);
  }
  if (dayIdx === -1) {
    dayIdx = periods.findIndex((p) => p.isDaytime === true);
  }
  if (dayIdx === -1) return [periods[0]];

  const selected: DailyForecastPeriodSummary[] = [periods[dayIdx]];
  if (target === 'next_day_full') {
    const nextPeriod = periods[dayIdx + 1];
    if (nextPeriod && nextPeriod.isDaytime === false) {
      selected.push(nextPeriod);
    } else {
      const matchingNight = periods.find(
        (p, idx) =>
          idx > dayIdx &&
          p.isDaytime === false &&
          extractDateKey(p.startTime) === extractDateKey(periods[dayIdx].startTime)
      );
      if (matchingNight) selected.push(matchingNight);
    }
  }
  return selected;
}

export function buildDailyForecastSpeechScript(
  locationName: string,
  periods: DailyForecastPeriodSummary[],
  prefixText?: string
): string {
  const cleanLoc = cleanText(locationName, 80, 'your area') || 'your area';
  const cleanPrefix = normalizeForecastTextForSpeech(cleanText(prefixText, 240, ''));
  const prefixSegment = cleanPrefix
    ? `${/[.!?]$/.test(cleanPrefix) ? cleanPrefix : `${cleanPrefix}.`} `
    : '';
  const periodSentences = periods
    .map((p) => {
      const rawBody = p.detailedForecast?.trim() || p.shortForecast?.trim() || '';
      const spokenBody = normalizeForecastTextForSpeech(rawBody);
      if (!spokenBody) return '';
      const withPunctuation = /[.!?]$/.test(spokenBody) ? spokenBody : `${spokenBody}.`;
      return `${cleanText(p.name, 48, 'Tomorrow')}: ${withPunctuation}`;
    })
    .filter(Boolean);

  if (periodSentences.length === 0) {
    return `${prefixSegment}Here is tomorrow's weather forecast for ${cleanLoc}. Forecast details are currently unavailable.`;
  }

  return normalizeForecastTextForSpeech(
    `${prefixSegment}Here is tomorrow's weather forecast for ${cleanLoc}. ${periodSentences.join(' ')}`
  ).slice(0, 2600);
}

function parseHhMmToMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map((n) => Number.parseInt(n, 10));
  return (Number.isFinite(h) ? h : 0) * 60 + (Number.isFinite(m) ? m : 0);
}

export function isTimeInQuietWindow(
  startHhMm: string,
  endHhMm: string,
  now = new Date(),
  timeZone?: string | null
): boolean {
  if (!HHMM_RE.test(startHhMm) || !HHMM_RE.test(endHhMm)) return false;
  const { hour, minute } = getHourMinuteInTimezone(now, timeZone);
  const currentMin = hour * 60 + minute;
  const startMin = parseHhMmToMinutes(startHhMm);
  const endMin = parseHhMmToMinutes(endHhMm);
  if (startMin === endMin) return false;
  if (startMin < endMin) {
    return currentMin >= startMin && currentMin < endMin;
  }
  // Overnight span crossing midnight (e.g. 22:00 to 07:00)
  return currentMin >= startMin || currentMin < endMin;
}

function isInQuietHoursNow(
  config: WeatherAlertsConfig,
  now = new Date(),
  timeZone?: string | null
): boolean {
  if (!config.quietHoursEnabled) return false;
  return isTimeInQuietWindow(config.quietHoursStart, config.quietHoursEnd, now, timeZone);
}

export function isInTailmessageQuietHoursNow(
  config: WeatherAlertsConfig,
  now = new Date(),
  timeZone?: string | null
): boolean {
  if (!config.tailmessageQuietHoursEnabled) return false;
  return isTimeInQuietWindow(
    config.tailmessageQuietHoursStart || '22:00',
    config.tailmessageQuietHoursEnd || '07:00',
    now,
    timeZone
  );
}

export interface AlertAreaGroup {
  areaKey: string;
  areaLabel: string;
  alerts: WeatherAlertItem[];
  highestSeverityRank: number;
}

export function buildAlertVersionSignature(alert: WeatherAlertItem): string {
  return [
    alert.severity,
    alert.messageType || 'Alert',
    alert.effective || '',
    alert.expires || '',
  ].join('|');
}

export function sortAlertsBySeverity(
  alerts: WeatherAlertItem[],
  priorityEvents: string[] = []
): WeatherAlertItem[] {
  const priorityLower = new Set(priorityEvents.map((p) => p.toLowerCase()));
  return [...alerts].sort((a, b) => {
    const sevDiff = (SEVERITY_RANK[b.severity] ?? 0) - (SEVERITY_RANK[a.severity] ?? 0);
    if (sevDiff !== 0) return sevDiff;
    const aPri = priorityLower.has(a.event.toLowerCase()) ? 1 : 0;
    const bPri = priorityLower.has(b.event.toLowerCase()) ? 1 : 0;
    if (aPri !== bPri) return bPri - aPri;
    return (
      (Date.parse(b.effective || b.firstSeenAt) || 0) -
      (Date.parse(a.effective || a.firstSeenAt) || 0)
    );
  });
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

export function formatSpokenExpiry(
  iso: string | null | undefined,
  timeZone?: string | null,
  now = new Date()
): string {
  if (!iso) return '';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return '';
  try {
    const tzOpt = timeZone ? { timeZone } : {};
    const timeStr = new Intl.DateTimeFormat('en-US', {
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
      ...tzOpt,
    }).format(dt);
    const dayKeyFmt = new Intl.DateTimeFormat('en-US', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      ...tzOpt,
    });
    if (dayKeyFmt.format(dt) !== dayKeyFmt.format(now)) {
      const weekday = new Intl.DateTimeFormat('en-US', {
        weekday: 'long',
        ...tzOpt,
      }).format(dt);
      return `${weekday} at ${timeStr}`;
    }
    return timeStr;
  } catch {
    return dt.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true });
  }
}

export function cleanDescriptionForSpeech(raw: string, maxLen = 450): string {
  if (!raw) return '';
  const cleaned = raw
    .replace(/https?:\/\/\S+/gi, '')
    .replace(/^\s*\*\s*/gm, '')
    .replace(/\.{2,}/g, '. ')
    .replace(/[\r\n]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (cleaned.length <= maxLen) return cleaned;
  const slice = cleaned.slice(0, maxLen);
  const lastPeriod = slice.lastIndexOf('.');
  if (lastPeriod > maxLen * 0.55) {
    return slice.slice(0, lastPeriod + 1).trim();
  }
  return `${slice.trim()}...`;
}

function joinNaturalList(items: string[], separator = ', ', finalConjunction = 'and '): string {
  if (items.length === 0) return '';
  if (items.length === 1) return items[0];
  if (items.length === 2) {
    return separator.includes(';')
      ? `${items[0]}; ${finalConjunction}${items[1]}`
      : `${items[0]} ${finalConjunction}${items[1]}`;
  }
  return `${items.slice(0, -1).join(separator)}${separator}${finalConjunction}${items[items.length - 1]}`;
}

export function groupAlertsByTargetArea(
  alerts: WeatherAlertItem[],
  configuredZones: WeatherAlertZone[] = [],
  priorityEvents: string[] = []
): AlertAreaGroup[] {
  const enabledZoneMap = new Map<string, WeatherAlertZone>();
  for (const z of configuredZones) {
    if (z.enabled) {
      enabledZoneMap.set(z.code.toUpperCase(), z);
    }
  }

  const buckets = new Map<string, { areaLabel: string; alerts: WeatherAlertItem[] }>();

  for (const alert of alerts) {
    const src = alert.source ?? 'nws';
    let areaKey = '';
    let areaLabel = '';

    if (!alert.injected && src === 'nws' && Array.isArray(alert.affectedZones) && alert.affectedZones.length > 0) {
      const matchedCodes = Array.from(
        new Set(
          alert.affectedZones
            .map((code) => code.trim().toUpperCase())
            .filter((code) => enabledZoneMap.has(code))
        )
      ).sort();

      if (matchedCodes.length > 0) {
        areaKey = `zones:${matchedCodes.join(',')}`;
        const uniqueZoneNames = Array.from(
          new Set(
            matchedCodes
              .map((code) => enabledZoneMap.get(code)?.name?.trim() || '')
              .filter(Boolean)
          )
        );
        areaLabel =
          uniqueZoneNames.length > 0
            ? formatSpokenArea(uniqueZoneNames.join('; '))
            : formatSpokenArea(alert.areaDesc);
      }
    }

    if (!areaKey) {
      const spokenArea = formatSpokenArea(alert.areaDesc || '');
      const normalized = spokenArea.toLowerCase().replace(/\s+/g, ' ').trim();
      areaKey = normalized ? `area:${normalized}` : 'area:default';
      areaLabel = spokenArea || 'our coverage area';
    }

    const existing = buckets.get(areaKey);
    if (existing) {
      existing.alerts.push(alert);
    } else {
      buckets.set(areaKey, { areaLabel, alerts: [alert] });
    }
  }

  const groups: AlertAreaGroup[] = [];
  for (const [areaKey, bucket] of buckets.entries()) {
    const sortedAlerts = sortAlertsBySeverity(bucket.alerts, priorityEvents);
    const highestSeverityRank = sortedAlerts.reduce(
      (max, a) => Math.max(max, SEVERITY_RANK[a.severity] ?? 0),
      0
    );
    groups.push({
      areaKey,
      areaLabel: bucket.areaLabel,
      alerts: sortedAlerts,
      highestSeverityRank,
    });
  }

  groups.sort((a, b) => {
    if (b.highestSeverityRank !== a.highestSeverityRank) {
      return b.highestSeverityRank - a.highestSeverityRank;
    }
    return a.areaLabel.localeCompare(b.areaLabel);
  });

  return groups;
}

function normalizeSpokenTextForRadio(raw: string): string {
  return raw
    .replace(/\bNWS\b/g, 'National Weather Service')
    .replace(/\bUSGS\b/g, 'United States Geological Survey')
    .replace(/\bNIFC\b/g, 'National Interagency Fire Center')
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

function describeSingleAlertForSpeech(
  alert: WeatherAlertItem,
  config: WeatherAlertsConfig,
  timeZone?: string | null
): string {
  const src = alert.source ?? 'nws';
  if (src === 'usgs') {
    const magStr =
      typeof alert.magnitude === 'number' && Number.isFinite(alert.magnitude)
        ? `magnitude ${alert.magnitude.toFixed(1)}`
        : alert.event;
    const distStr =
      typeof alert.distanceMiles === 'number' && Number.isFinite(alert.distanceMiles)
        ? `, ${Math.round(alert.distanceMiles)} miles from station`
        : '';
    const areaStr = alert.areaDesc ? `, ${alert.areaDesc}` : '';
    const depthStr =
      typeof alert.depthKm === 'number' && Number.isFinite(alert.depthKm)
        ? `, depth ${Math.round(alert.depthKm)} kilometers`
        : '';
    return `The United States Geological Survey reports a ${magStr} earthquake${distStr}${areaStr}${depthStr}.`;
  }
  if (src === 'nifc') {
    const areaStr = config.sayCountyNames && alert.areaDesc ? ` in ${alert.areaDesc}` : '';
    const distStr =
      typeof alert.distanceMiles === 'number' && Number.isFinite(alert.distanceMiles)
        ? `, ${Math.round(alert.distanceMiles)} miles from station`
        : '';
    const sizeParts: string[] = [];
    if (typeof alert.acres === 'number' && Number.isFinite(alert.acres) && alert.acres > 0) {
      sizeParts.push(`${Math.round(alert.acres).toLocaleString()} acres`);
    }
    if (
      typeof alert.percentContained === 'number' &&
      Number.isFinite(alert.percentContained)
    ) {
      sizeParts.push(`${Math.round(alert.percentContained)} percent contained`);
    }
    const sizeSuffix = sizeParts.length > 0 ? `. Current perimeter size is ${sizeParts.join(', ')}` : '';
    return `Active wildfire perimeter reported for ${alert.event.replace(/^Wildfire Incident\s*[—-]\s*/i, '')}${areaStr}${distStr}${sizeSuffix}.`;
  }
  const areaPart =
    config.sayCountyNames && alert.areaDesc
      ? ` for ${formatSpokenArea(alert.areaDesc)}`
      : '';
  const spokenExp = formatSpokenExpiry(alert.expires, timeZone);
  const expPart = spokenExp ? ` until ${spokenExp}` : '';
  return `The National Weather Service has issued a ${alert.event}${areaPart}${expPart}.`;
}

function formatConciseGroupedAlertItem(
  alert: WeatherAlertItem,
  timeZone?: string | null
): string {
  const src = alert.source ?? 'nws';
  const severityPart =
    alert.severity && alert.severity !== 'Unknown' ? `, ${alert.severity} severity` : '';
  const spokenExp = formatSpokenExpiry(alert.expires, timeZone);
  const expPart = spokenExp ? `, until ${spokenExp}` : '';

  if (src === 'usgs') {
    const dist =
      typeof alert.distanceMiles === 'number' && Number.isFinite(alert.distanceMiles)
        ? `, ${Math.round(alert.distanceMiles)} miles from station`
        : '';
    return `${alert.event}${severityPart}${dist}${expPart}`;
  }
  if (src === 'nifc') {
    const acres =
      typeof alert.acres === 'number' && Number.isFinite(alert.acres) && alert.acres > 0
        ? `, ${Math.round(alert.acres).toLocaleString()} acres`
        : '';
    return `${alert.event}${severityPart}${acres}${expPart}`;
  }
  return `${alert.event}${severityPart}${expPart}`;
}

function formatGroupedAreaSection(
  group: AlertAreaGroup,
  config: WeatherAlertsConfig,
  timeZone?: string | null
): string {
  const anyTest = group.alerts.some((a) => a.injected);
  const testTag = anyTest ? 'This is a test. ' : '';
  const areaPhrase =
    config.sayCountyNames && group.areaLabel && group.areaLabel !== 'our coverage area'
      ? `for ${group.areaLabel}`
      : 'for our area';

  if (group.alerts.length === 1) {
    const single = group.alerts[0];
    const parts = [`${testTag}${describeSingleAlertForSpeech(single, config, timeZone)}`];
    if (
      (single.source ?? 'nws') === 'nws' &&
      single.headline &&
      !single.headline.toLowerCase().includes(single.event.toLowerCase())
    ) {
      parts.push(single.headline);
    }
    return parts.join(' ');
  }

  if (config.includeFullDescriptionsInGrouped) {
    const header = `${testTag}Multiple weather alerts are in effect ${areaPhrase}.`;
    const details = group.alerts.map((alert, idx) => {
      const summary = formatConciseGroupedAlertItem(alert, timeZone);
      const rawBody = alert.description?.trim() || alert.headline?.trim() || '';
      const cleanedBody = cleanDescriptionForSpeech(rawBody, 420);
      return cleanedBody
        ? `Alert ${idx + 1}: ${summary}. ${cleanedBody}`
        : `Alert ${idx + 1}: ${summary}.`;
    });
    return `${header} ${details.join(' ')}`;
  }

  const conciseItems = group.alerts.map((alert) => formatConciseGroupedAlertItem(alert, timeZone));
  return `${testTag}Multiple weather alerts are in effect ${areaPhrase}: ${joinNaturalList(conciseItems, '; ', 'and ')}.`;
}

export function buildAlertSpeechScript(
  alerts: WeatherAlertItem[],
  config: WeatherAlertsConfig,
  kind: 'sayalert' | 'tailmessage',
  opts?: { timeZone?: string | null; areaLabel?: string | null }
): string {
  if (alerts.length === 0) {
    return normalizeSpokenTextForRadio(config.allClearText);
  }
  const sorted = sortAlertsBySeverity(alerts, config.priorityEvents);
  const timeZone = opts?.timeZone ?? null;
  const segments: string[] = [];

  if (kind === 'sayalert') {
    if (config.alertPrefixText.trim()) {
      segments.push(config.alertPrefixText.trim());
    }

    if (sorted.length === 1) {
      const lead = sorted[0];
      const testTag = lead.injected ? 'This is a test. ' : '';
      segments.push(`${testTag}${describeSingleAlertForSpeech(lead, config, timeZone)}`);
      if (
        (lead.source ?? 'nws') === 'nws' &&
        lead.headline &&
        !lead.headline.toLowerCase().includes(lead.event.toLowerCase())
      ) {
        segments.push(lead.headline);
      }
    } else if (opts?.areaLabel) {
      segments.push(
        formatGroupedAreaSection(
          {
            areaKey: 'explicit',
            areaLabel: opts.areaLabel,
            alerts: sorted,
            highestSeverityRank: SEVERITY_RANK[sorted[0].severity] ?? 0,
          },
          config,
          timeZone
        )
      );
    } else {
      const groups = groupAlertsByTargetArea(sorted, config.zones, config.priorityEvents);
      for (const group of groups) {
        segments.push(formatGroupedAreaSection(group, config, timeZone));
      }
    }

    if (config.sayAlertSuffix && config.alertSuffixText.trim()) {
      segments.push(config.alertSuffixText.trim());
    }
  } else {
    // Combined SkywarnPlus-NG Tailmessage summarizing ALL active alerts per area in one reminder
    const anyTest = sorted.some((a) => a.injected);
    const groups = groupAlertsByTargetArea(sorted, config.zones, config.priorityEvents);

    if (!config.sayCountyNames) {
      const uniqueEvents = Array.from(new Set(sorted.map((a) => a.event)));
      const leadLabel = anyTest
        ? uniqueEvents.length > 1
          ? 'Test weather alerts active'
          : 'Test weather alert active'
        : uniqueEvents.length > 1
        ? 'Skywarn active alerts'
        : 'Skywarn active alert';
      segments.push(`${leadLabel}: ${joinNaturalList(uniqueEvents, ', ', 'and ')}.`);
    } else if (groups.length === 1) {
      const group = groups[0];
      const areaPhrase =
        group.areaLabel && group.areaLabel !== 'our coverage area'
          ? ` for ${group.areaLabel}`
          : '';
      const uniqueEvents = Array.from(new Set(group.alerts.map((a) => a.event)));
      const leadLabel = anyTest
        ? uniqueEvents.length > 1
          ? 'Test weather alerts active'
          : 'Test weather alert active'
        : uniqueEvents.length > 1
        ? 'Skywarn active alerts'
        : 'Skywarn active alert';
      if (group.alerts.length === 1) {
        const exp = formatSpokenExpiry(group.alerts[0].expires, timeZone);
        segments.push(
          `${leadLabel}${areaPhrase}: ${group.alerts[0].event}${exp ? ` until ${exp}` : ''}.`
        );
      } else {
        segments.push(
          `${leadLabel}${areaPhrase}: ${joinNaturalList(uniqueEvents, ', ', 'and ')}.`
        );
      }
    } else {
      const leadLabel = anyTest ? 'Test weather alerts active' : 'Skywarn active alerts';
      const areaSummaries = groups.map((group) => {
        const uniqueEvents = Array.from(new Set(group.alerts.map((a) => a.event)));
        const areaText =
          group.areaLabel && group.areaLabel !== 'our coverage area'
            ? `for ${group.areaLabel}, `
            : '';
        return `${areaText}${joinNaturalList(uniqueEvents, ', ', 'and ')}`;
      });
      segments.push(`${leadLabel}: ${areaSummaries.join('; ')}.`);
    }
  }

  const maxChars =
    kind === 'sayalert' && sorted.length >= 2 && config.includeFullDescriptionsInGrouped
      ? 3200
      : 1400;
  return normalizeSpokenTextForRadio(segments.join(' ')).slice(0, maxChars);
}

function distanceMilesBetween(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return 3958.7613 * c;
}

function hasValidStationCoords(station: StationIdentity): boolean {
  const lat = station.latitude;
  const lon = station.longitude;
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lon) &&
    lat >= -90 &&
    lat <= 90 &&
    lon >= -180 &&
    lon <= 180 &&
    !(lat === 0 && lon === 0)
  );
}

class OutboundApiError extends Error {
  statusCode: number | null;
  retriable: boolean;

  constructor(message: string, statusCode: number | null, retriable: boolean) {
    super(message);
    this.name = 'OutboundApiError';
    this.statusCode = statusCode;
    this.retriable = retriable;
  }
}

async function fetchAllowedJson(
  expectedOrigin: string,
  apiPath: string,
  userAgent: string,
  acceptHeader = 'application/geo+json, application/json'
): Promise<unknown> {
  if (!apiPath.startsWith('/')) {
    throw new OutboundApiError('Invalid outbound API path.', null, false);
  }
  const url = new URL(apiPath, expectedOrigin);
  if (url.origin !== expectedOrigin) {
    throw new OutboundApiError(`Blocked outbound request outside ${expectedOrigin}.`, null, false);
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12_000);
  try {
    const res = await fetch(url.toString(), {
      method: 'GET',
      headers: {
        'User-Agent': userAgent,
        Accept: acceptHeader,
      },
      signal: controller.signal,
    });
    if (res.url) {
      const finalUrl = new URL(res.url);
      if (finalUrl.origin !== expectedOrigin) {
        throw new OutboundApiError(
          `Blocked redirected response outside ${expectedOrigin}.`,
          null,
          false
        );
      }
    }
    if (!res.ok) {
      const retriable =
        res.status === 503 || res.status === 502 || res.status === 504 || res.status === 429;
      throw new OutboundApiError(
        `HTTP ${res.status} ${res.statusText}`,
        res.status,
        retriable
      );
    }
    return await res.json();
  } catch (err) {
    if (err instanceof OutboundApiError) throw err;
    if (err instanceof Error && err.name === 'AbortError') {
      throw new OutboundApiError('NWS API request timed out after 12 seconds.', null, true);
    }
    throw new OutboundApiError(
      err instanceof Error ? err.message : 'Network error contacting remote API.',
      null,
      true
    );
  } finally {
    clearTimeout(timer);
  }
}

async function fetchNwsJson(apiPath: string, userAgent: string): Promise<unknown> {
  return fetchAllowedJson(NWS_API_ORIGIN, apiPath, userAgent);
}

async function fetchUsgsJson(apiPath: string, userAgent: string): Promise<unknown> {
  return fetchAllowedJson(USGS_API_ORIGIN, apiPath, userAgent, 'application/json');
}

async function fetchNifcJson(apiPath: string, userAgent: string): Promise<unknown> {
  return fetchAllowedJson(NIFC_API_ORIGIN, apiPath, userAgent, 'application/json');
}

export function registerWeatherAlertsRoutes(
  app: Express,
  deps: WeatherAlertsEngineDeps
): WeatherAlertsEngineHandle {
  const storePath = path.join(deps.rootDir, 'dvswitch-weather-alerts.json');

  const createDefaultStore = (): PersistedWeatherAlertsStore => ({
    config: {
      ...DEFAULT_WEATHER_ALERTS_CONFIG,
      dailyForecast: { ...DEFAULT_DAILY_FORECAST_CONFIG, daysOfWeek: [...DEFAULT_DAILY_FORECAST_CONFIG.daysOfWeek] },
    },
    injectedAlerts: [],
    announcedAlertIds: [],
    announcedAlertVersions: {},
    dismissedAlertIds: [],
    alertBroadcastState: {},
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
        ? raw.announcedAlertIds.filter((id): id is string => typeof id === 'string').slice(-250)
        : [];
      const announcedAlertVersions: Record<string, string> = {};
      if (raw.announcedAlertVersions && typeof raw.announcedAlertVersions === 'object') {
        for (const [id, sig] of Object.entries(raw.announcedAlertVersions)) {
          if (typeof id === 'string' && typeof sig === 'string') {
            announcedAlertVersions[id] = sig;
          }
        }
      }
      const dismissedAlertIds = Array.isArray(raw.dismissedAlertIds)
        ? Array.from(
            new Set(
              raw.dismissedAlertIds
                .filter((id): id is string => typeof id === 'string')
                .map((id) => id.trim())
                .filter((id) => id.length > 0 && id.length <= 512)
            )
          ).slice(-500)
        : [];
      const alertBroadcastState: Record<string, AlertBroadcastTracker> = {};
      if (raw.alertBroadcastState && typeof raw.alertBroadcastState === 'object') {
        for (const [id, entry] of Object.entries(raw.alertBroadcastState)) {
          if (
            typeof id === 'string' &&
            entry &&
            typeof entry === 'object' &&
            typeof entry.count === 'number' &&
            Number.isFinite(entry.count) &&
            entry.count >= 0 &&
            typeof entry.lastSentAt === 'string'
          ) {
            alertBroadcastState[id] = {
              count: Math.round(entry.count),
              lastSentAt: entry.lastSentAt,
            };
          }
        }
      }
      const logs = Array.isArray(raw.logs) ? raw.logs.slice(0, 120) : [];
      return {
        config,
        injectedAlerts,
        announcedAlertIds,
        announcedAlertVersions,
        dismissedAlertIds,
        alertBroadcastState,
        logs,
      };
    } catch {
      return createDefaultStore();
    }
  };

  let store: PersistedWeatherAlertsStore = loadStoreFromDisk();

  // Live runtime state (kept in memory; persisted logs/config saved separately)
  let liveNwsAlerts: WeatherAlertItem[] = [];
  let liveUsgsAlerts: WeatherAlertItem[] = [];
  let liveNifcAlerts: WeatherAlertItem[] = [];
  let feedErrors: { nws: string | null; usgs: string | null; nifc: string | null } = {
    nws: null,
    usgs: null,
    nifc: null,
  };
  let lastPollAt: string | null = null;
  let nextPollAt: string | null = null;
  let lastPollStatus: 'idle' | 'ok' | 'error' = 'idle';
  let lastPollError: string | null = null;
  let lastTailmessageAt: string | null = null;
  let tailmessageAudioFilename: string | null = null;
  let lastBroadcastAudioFilename: string | null = null;
  let pollInFlight = false;
  let repeatInFlight = false;
  let previousTotalAlertCount = store.injectedAlerts.length;
  let pollTimer: NodeJS.Timeout | null = null;
  let repeatTimer: NodeJS.Timeout | null = null;
  let tailTimer: NodeJS.Timeout | null = null;
  let forecastCheckTimer: NodeJS.Timeout | null = null;
  let forecastRetryTimer: NodeJS.Timeout | null = null;
  let forecastInFlight = false;
  let lastForecastScheduledRunKey: string | null = null;
  let dailyForecastLastRunAt: string | null = null;
  let dailyForecastLastStatus: 'idle' | 'ok' | 'error' | 'retrying' = 'idle';
  let dailyForecastLastError: string | null = null;
  let dailyForecastLastAudioFilename: string | null = null;
  let dailyForecastLastScript: string | null = null;
  let dailyForecastLastGridLabel: string | null = null;
  let dailyForecastLastLocationLabel: string | null = null;
  let dailyForecastLastPeriods: DailyForecastPeriodSummary[] = [];
  const pendingDebounceAlerts = new Map<string, WeatherAlertItem>();
  let debounceTimer: NodeJS.Timeout | null = null;
  let pendingDebounceAllowedNodes: Set<string> | null = null;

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

  const getForecastUserAgent = (): string => {
    const call = cleanText(deps.getStationIdentity().callsign, 16, 'N0CALL') || 'N0CALL';
    return `DVSwitch-Console-WX/1.0 (Amateur Radio Station ${call})`;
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

  const recordAlertBroadcasts = (alerts: WeatherAlertItem[], nowIso: string) => {
    for (const alert of alerts) {
      const prev = store.alertBroadcastState[alert.id];
      const nextCount = (prev?.count ?? 0) + 1;
      store.alertBroadcastState[alert.id] = {
        count: nextCount,
        lastSentAt: nowIso,
      };
      alert.lastAnnouncedAt = nowIso;
      alert.broadcastCount = nextCount;
    }
  };

  const pruneAlertBroadcastState = () => {
    const activeIds = new Set<string>([
      ...store.injectedAlerts.map((a) => a.id),
      ...liveNwsAlerts.map((a) => a.id),
      ...liveUsgsAlerts.map((a) => a.id),
      ...liveNifcAlerts.map((a) => a.id),
    ]);
    for (const id of Object.keys(store.alertBroadcastState)) {
      if (!activeIds.has(id)) {
        delete store.alertBroadcastState[id];
      }
    }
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
      pruneAlertBroadcastState();
      persistStore({ triggerAutoBackup: false });
    }

    const activeUsgs = store.config.earthquakesEnabled
      ? liveUsgsAlerts.filter((a) => {
          if (!a.expires) return true;
          const exp = Date.parse(a.expires);
          return Number.isNaN(exp) || exp > nowMs;
        })
      : [];
    const activeNifc = store.config.wildfiresEnabled ? liveNifcAlerts : [];

    const combined = [...validInjected, ...liveNwsAlerts, ...activeUsgs, ...activeNifc];
    const dismissedSet = new Set(store.dismissedAlertIds ?? []);
    const blockedLower = new Set(store.config.blockedEvents.map((e) => e.toLowerCase()));
    const minRank = SEVERITY_RANK[store.config.minSeverity] ?? 0;

    const filtered = combined.filter((alert) => {
      if (dismissedSet.has(alert.id)) return false;
      if (alert.injected) return true; // Always show manually injected test alerts
      if (blockedLower.has(alert.event.toLowerCase())) return false;
      const src = alert.source ?? 'nws';
      // USGS & NIFC items already passed dedicated magnitude/radius/acres/containment filters
      if (src === 'usgs' || src === 'nifc') return true;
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

    return filtered.slice(0, store.config.maxAlerts).map((alert) => {
      const tracked = store.alertBroadcastState[alert.id];
      return {
        ...alert,
        source: alert.source ?? 'nws',
        lastAnnouncedAt: tracked?.lastSentAt ?? alert.lastAnnouncedAt ?? null,
        broadcastCount: tracked?.count ?? 0,
      };
    });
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
        alertRepeatIntervalMin: store.config.alertRepeatIntervalMin,
        maxBroadcastsPerAlert: store.config.maxBroadcastsPerAlert,
        tailmessageAudio: tailmessageAudioFilename,
        alerts: alerts.map((a) => ({
          id: a.id,
          source: a.source ?? 'nws',
          event: a.event,
          severity: a.severity,
          areaDesc: a.areaDesc,
          headline: a.headline,
          expires: a.expires,
          injected: a.injected,
          broadcastCount: a.broadcastCount ?? 0,
          magnitude: a.magnitude ?? null,
          distanceMiles: a.distanceMiles ?? null,
          acres: a.acres ?? null,
          percentContained: a.percentContained ?? null,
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

  const getActiveTimeZone = (): string =>
    resolveEffectiveTimezone(deps.getStationIdentity(), deps.getHostSystemTimezone?.()).timeZone;

  const canTransmitAlertNow = (alerts: WeatherAlertItem[]): boolean => {
    if (!isInQuietHoursNow(store.config, new Date(), getActiveTimeZone())) return true;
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
    courtesyToneOverride?: CourtesyToneType;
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
      courtesyTone: opts.courtesyToneOverride ?? store.config.courtesyTone,
      lengthScale: store.config.lengthScale,
      kokoroSpeed: store.config.kokoroSpeed,
      volumeDb: store.config.volumeDb,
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

  let lastTailmessageQuietSuppressedKey: string | null = null;

  const clearTailmessageAudioFile = (): boolean => {
    let removedAny = false;
    try {
      const baseDir = path.resolve(deps.getAnnouncementsDir());
      for (const ext of ['ulaw', 'wav']) {
        const target = path.resolve(baseDir, `wx_tailmessage.${ext}`);
        if (target.startsWith(baseDir + path.sep) && fs.existsSync(target)) {
          fs.unlinkSync(target);
          removedAny = true;
        }
      }
    } catch (err) {
      addLog(
        'WARN',
        'tailmessage',
        `Could not remove wx_tailmessage audio file: ${(err as Error).message}`
      );
    }
    tailmessageAudioFilename = null;
    if (lastBroadcastAudioFilename === 'wx_tailmessage') {
      lastBroadcastAudioFilename = null;
    }
    return removedAny;
  };

  const refreshTailmessageAudio = async (
    alerts: WeatherAlertItem[],
    playNow: boolean
  ): Promise<void> => {
    if (!store.config.tailmessageEnabled || alerts.length === 0) return;
    if (playNow && isInTailmessageQuietHoursNow(store.config, new Date(), getActiveTimeZone())) {
      const start = store.config.tailmessageQuietHoursStart || '22:00';
      const end = store.config.tailmessageQuietHoursEnd || '07:00';
      const now = new Date();
      const windowKey = `${now.getFullYear()}-${now.getMonth() + 1}-${now.getDate()}-${start}-${end}`;
      if (lastTailmessageQuietSuppressedKey !== windowKey) {
        lastTailmessageQuietSuppressedKey = windowKey;
        addLog(
          'INFO',
          'tailmessage',
          `Suppressed periodic tailmessage playback during Tailmessage Quiet Hours (${start}–${end}).`
        );
      }
      return;
    }
    if (playNow && !canTransmitAlertNow(alerts)) return;
    const script = buildAlertSpeechScript(alerts, store.config, 'tailmessage', {
      timeZone: getActiveTimeZone(),
    });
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

  const fetchUsgsEarthquakes = async (station: StationIdentity): Promise<WeatherAlertItem[]> => {
    const radiusKm = Math.round(store.config.earthquakeMaxRadiusMiles * 1.60934);
    const lookbackMs = store.config.earthquakeLookbackHours * 3600_000;
    const startIso = new Date(Date.now() - lookbackMs).toISOString();
    const params = new URLSearchParams({
      format: 'geojson',
      latitude: station.latitude.toFixed(4),
      longitude: station.longitude.toFixed(4),
      maxradiuskm: String(radiusKm),
      minmagnitude: store.config.earthquakeMinMagnitude.toFixed(1),
      starttime: startIso,
      orderby: 'time',
      limit: '25',
    });

    const data = (await fetchUsgsJson(
      `/fdsnws/event/1/query?${params.toString()}`,
      getUserAgent()
    )) as {
      features?: Array<{
        id?: string;
        properties?: Record<string, unknown>;
        geometry?: { coordinates?: unknown[] };
      }>;
    };

    const existingMap = new Map(liveUsgsAlerts.map((a) => [a.id, a]));
    const results: WeatherAlertItem[] = [];

    for (const feature of Array.isArray(data.features) ? data.features : []) {
      const props = feature.properties;
      if (!props || typeof props !== 'object') continue;
      const rawId = cleanText(feature.id, 96);
      if (!rawId) continue;
      const id = `usgs:${rawId}`;

      const mag =
        typeof props.mag === 'number' && Number.isFinite(props.mag) ? props.mag : null;
      if (mag === null || mag < store.config.earthquakeMinMagnitude) continue;

      const coords = Array.isArray(feature.geometry?.coordinates)
        ? feature.geometry.coordinates
        : [];
      const eqLon = typeof coords[0] === 'number' && Number.isFinite(coords[0]) ? coords[0] : null;
      const eqLat = typeof coords[1] === 'number' && Number.isFinite(coords[1]) ? coords[1] : null;
      const depthKm = typeof coords[2] === 'number' && Number.isFinite(coords[2]) ? coords[2] : null;

      const distMiles =
        eqLat !== null && eqLon !== null
          ? Math.round(distanceMilesBetween(station.latitude, station.longitude, eqLat, eqLon) * 10) /
            10
          : null;
      if (distMiles !== null && distMiles > store.config.earthquakeMaxRadiusMiles + 0.5) continue;

      const eventTimeMs =
        typeof props.time === 'number' && Number.isFinite(props.time) ? props.time : Date.now();
      const effectiveIso = new Date(eventTimeMs).toISOString();
      const expiresIso = new Date(eventTimeMs + lookbackMs).toISOString();
      const place = cleanText(props.place, 180, 'Near station');
      const severity: WeatherAlertSeverity =
        mag >= 6.0 ? 'Extreme' : mag >= 5.0 ? 'Severe' : mag >= 4.0 ? 'Moderate' : 'Minor';
      const rawUrl = typeof props.url === 'string' ? props.url.trim() : '';
      const safeDetailUrl = rawUrl.startsWith('https://earthquake.usgs.gov/') ? rawUrl : null;
      const tsunamiNote = props.tsunami === 1 ? ' Tsunami advisory flag set by USGS.' : '';

      const prev = existingMap.get(id);
      results.push({
        id,
        source: 'usgs',
        event: `Earthquake M${mag.toFixed(1)}`,
        severity,
        urgency: 'Immediate',
        certainty: 'Observed',
        headline: `Magnitude ${mag.toFixed(1)} Earthquake — ${place}${
          distMiles !== null ? ` (${distMiles.toFixed(1)} mi from station)` : ''
        }`,
        description: `USGS reported a magnitude ${mag.toFixed(1)} earthquake ${place}.${
          distMiles !== null ? ` Distance from station: ${distMiles.toFixed(1)} miles.` : ''
        }${depthKm !== null ? ` Depth: ${depthKm.toFixed(1)} km.` : ''}${
          eqLat !== null && eqLon !== null
            ? ` Epicenter: ${eqLat.toFixed(3)}, ${eqLon.toFixed(3)}.`
            : ''
        }${tsunamiNote}`,
        instruction:
          mag >= 5.0
            ? 'Expect possible aftershocks. Check emergency nets, local repeaters, and infrastructure.'
            : 'Monitor local ARES/RACES and USGS updates for aftershocks.',
        areaDesc: place,
        affectedZones: [],
        senderName: 'USGS Earthquake Hazards Program',
        onset: effectiveIso,
        effective: effectiveIso,
        expires: expiresIso,
        ends: expiresIso,
        status: cleanText(props.status, 32, 'Reviewed'),
        messageType: 'Alert',
        injected: false,
        firstSeenAt: prev?.firstSeenAt ?? new Date().toISOString(),
        lastAnnouncedAt: prev?.lastAnnouncedAt ?? null,
        magnitude: Math.round(mag * 10) / 10,
        depthKm: depthKm !== null ? Math.round(depthKm * 10) / 10 : null,
        distanceMiles: distMiles,
        detailUrl: safeDetailUrl,
      });
    }

    return results;
  };

  const fetchNifcWildfires = async (station: StationIdentity): Promise<WeatherAlertItem[]> => {
    const whereClause = store.config.wildfireIncludePrescribed
      ? "attr_IncidentTypeCategory IN ('WF','RX')"
      : "attr_IncidentTypeCategory='WF'";
    const outFields = [
      'OBJECTID',
      'poly_IncidentName',
      'poly_GISAcres',
      'poly_DateCurrent',
      'attr_UniqueFireIdentifier',
      'attr_IncidentName',
      'attr_IncidentTypeCategory',
      'attr_IncidentSize',
      'attr_PercentContained',
      'attr_POOState',
      'attr_POOCounty',
      'attr_POOCity',
      'attr_InitialLatitude',
      'attr_InitialLongitude',
      'attr_FireDiscoveryDateTime',
      'attr_FireCause',
      'attr_IncidentShortDescription',
    ].join(',');

    const params = new URLSearchParams({
      where: whereClause,
      geometry: `${station.longitude.toFixed(5)},${station.latitude.toFixed(5)}`,
      geometryType: 'esriGeometryPoint',
      inSR: '4326',
      spatialRel: 'esriSpatialRelIntersects',
      distance: String(store.config.wildfireMaxRadiusMiles),
      units: 'esriSRUnit_StatuteMile',
      returnGeometry: 'false',
      outFields,
      orderByFields: 'poly_GISAcres DESC',
      resultRecordCount: '25',
      f: 'json',
    });

    const data = (await fetchNifcJson(
      `${NIFC_WFIGS_QUERY_PATH}?${params.toString()}`,
      getUserAgent()
    )) as {
      error?: { message?: string };
      features?: Array<{ attributes?: Record<string, unknown> }>;
    };

    if (data.error?.message) {
      throw new Error(`NIFC WFIGS API error: ${data.error.message}`);
    }

    const existingMap = new Map(liveNifcAlerts.map((a) => [a.id, a]));
    const seenIds = new Set<string>();
    const results: WeatherAlertItem[] = [];

    for (const feature of Array.isArray(data.features) ? data.features : []) {
      const attr = feature.attributes;
      if (!attr || typeof attr !== 'object') continue;

      const uniqueId = cleanText(
        attr.attr_UniqueFireIdentifier || (attr.OBJECTID != null ? String(attr.OBJECTID) : ''),
        120
      );
      if (!uniqueId) continue;
      const id = `nifc:${uniqueId}`;
      if (seenIds.has(id)) continue;
      seenIds.add(id);

      const gisAcres =
        typeof attr.poly_GISAcres === 'number' && Number.isFinite(attr.poly_GISAcres)
          ? attr.poly_GISAcres
          : null;
      const reportedAcres =
        typeof attr.attr_IncidentSize === 'number' && Number.isFinite(attr.attr_IncidentSize)
          ? attr.attr_IncidentSize
          : null;
      const acres = gisAcres ?? reportedAcres ?? 0;
      if (acres < store.config.wildfireMinAcres) continue;

      const percentContained =
        typeof attr.attr_PercentContained === 'number' &&
        Number.isFinite(attr.attr_PercentContained)
          ? Math.max(0, Math.min(100, Math.round(attr.attr_PercentContained)))
          : null;
      if (
        percentContained !== null &&
        store.config.wildfireMaxContainmentPct < 100 &&
        percentContained > store.config.wildfireMaxContainmentPct
      ) {
        continue;
      }

      const fireLat =
        typeof attr.attr_InitialLatitude === 'number' && Number.isFinite(attr.attr_InitialLatitude)
          ? attr.attr_InitialLatitude
          : null;
      const fireLon =
        typeof attr.attr_InitialLongitude === 'number' &&
        Number.isFinite(attr.attr_InitialLongitude)
          ? attr.attr_InitialLongitude
          : null;
      const distMiles =
        fireLat !== null && fireLon !== null
          ? Math.round(
              distanceMilesBetween(station.latitude, station.longitude, fireLat, fireLon) * 10
            ) / 10
          : null;

      const fireName =
        cleanText(attr.poly_IncidentName || attr.attr_IncidentName, 96, 'Unnamed Wildfire') ||
        'Unnamed Wildfire';
      const category = cleanText(attr.attr_IncidentTypeCategory, 16, 'WF').toUpperCase();
      const county = cleanText(attr.attr_POOCounty, 64);
      const city = cleanText(attr.attr_POOCity, 64);
      const stateRaw = cleanText(attr.attr_POOState, 16).replace(/^US-/i, '');
      const areaParts = [
        county ? `${county} County` : city ? `Near ${city}` : '',
        stateRaw,
      ].filter(Boolean);
      const areaDesc = areaParts.join(', ') || 'Active Fire Perimeter Area';

      const containVal = percentContained ?? 0;
      let severity: WeatherAlertSeverity = 'Moderate';
      if (category === 'RX') {
        severity = 'Minor';
      } else if (
        (distMiles !== null && distMiles <= 10 && acres >= 100 && containVal < 50) ||
        (distMiles !== null && distMiles <= 5 && containVal < 75) ||
        acres >= 10_000
      ) {
        severity = 'Extreme';
      } else if (
        (distMiles !== null && distMiles <= 25 && acres >= 50) ||
        acres >= 1000
      ) {
        severity = 'Severe';
      } else if (acres >= 10 || (distMiles !== null && distMiles <= 35)) {
        severity = 'Moderate';
      } else {
        severity = 'Minor';
      }

      const discMs =
        typeof attr.attr_FireDiscoveryDateTime === 'number' &&
        Number.isFinite(attr.attr_FireDiscoveryDateTime)
          ? attr.attr_FireDiscoveryDateTime
          : null;
      const updatedMs =
        typeof attr.poly_DateCurrent === 'number' && Number.isFinite(attr.poly_DateCurrent)
          ? attr.poly_DateCurrent
          : discMs;
      const prev = existingMap.get(id);
      const effectiveIso = updatedMs
        ? new Date(updatedMs).toISOString()
        : prev?.effective ?? prev?.firstSeenAt ?? new Date().toISOString();
      const cause = cleanText(attr.attr_FireCause, 64);
      const shortDesc = cleanText(attr.attr_IncidentShortDescription, 400);
      const containText =
        percentContained !== null ? `${percentContained}% contained` : 'containment unreported';
      results.push({
        id,
        source: 'nifc',
        event:
          category === 'RX'
            ? `Prescribed Fire — ${fireName}`
            : `Wildfire Incident — ${fireName}`,
        severity,
        urgency: severity === 'Extreme' || severity === 'Severe' ? 'Immediate' : 'Expected',
        certainty: 'Observed',
        headline: `${fireName} (${category === 'RX' ? 'Prescribed Burn' : 'Active Fire Perimeter'}) — ${Math.round(acres).toLocaleString()} acres, ${containText}${
          distMiles !== null ? ` (${distMiles.toFixed(1)} mi from station)` : ''
        }`,
        description: `NIFC WFIGS active fire perimeter for ${fireName} in ${areaDesc}. Perimeter area: ${Math.round(acres).toLocaleString()} acres (${containText}).${
          distMiles !== null ? ` Distance from station: ${distMiles.toFixed(1)} miles.` : ''
        }${cause ? ` Cause: ${cause}.` : ''}${shortDesc ? ` ${shortDesc}` : ''}`,
        instruction:
          'Monitor local fire department, evacuation orders, and regional emergency radio nets.',
        areaDesc,
        affectedZones: [],
        senderName: 'NIFC WFIGS Active Fire Perimeters',
        onset: discMs ? new Date(discMs).toISOString() : effectiveIso,
        effective: effectiveIso,
        expires: null,
        ends: null,
        status: 'Active',
        messageType: 'Alert',
        injected: false,
        firstSeenAt: prev?.firstSeenAt ?? new Date().toISOString(),
        lastAnnouncedAt: prev?.lastAnnouncedAt ?? null,
        acres: Math.round(acres * 10) / 10,
        percentContained,
        distanceMiles: distMiles,
      });
    }

    return results;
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
      const eqEnabled = store.config.earthquakesEnabled;
      const wfEnabled = store.config.wildfiresEnabled;
      const station = deps.getStationIdentity();
      const hasCoords = hasValidStationCoords(station);

      lastPollAt = new Date().toISOString();
      nextPollAt = store.config.enabled
        ? new Date(Date.now() + store.config.pollIntervalSec * 1000).toISOString()
        : null;

      if (enabledZones.length === 0 && !eqEnabled && !wfEnabled) {
        liveNwsAlerts = [];
        liveUsgsAlerts = [];
        liveNifcAlerts = [];
        feedErrors = { nws: null, usgs: null, nifc: null };
        lastPollStatus = 'ok';
        lastPollError = null;
        if (opts?.manual) {
          addLog(
            'INFO',
            'poll',
            'Manual poll skipped — no NWS zones, USGS Earthquakes, or NIFC Wildfires configured yet.'
          );
        }
        writeStatusJsonFile(getMergedActiveAlerts());
        return;
      }

      const nextErrors: { nws: string | null; usgs: string | null; nifc: string | null } = {
        nws: null,
        usgs: null,
        nifc: null,
      };
      const feedSummaryParts: string[] = [];

      // 1. Poll NOAA/NWS zones
      const nwsPromise = (async () => {
        if (enabledZones.length === 0) {
          liveNwsAlerts = [];
          return;
        }
        const zoneParam = enabledZones.map((z) => z.code).join(',');
        try {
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
              source: 'nws',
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
          feedSummaryParts.push(`NWS(${enabledZones.length}z): ${parsed.length}`);
        } catch (err) {
          nextErrors.nws = err instanceof Error ? err.message : 'NWS fetch failed';
          addLog('ERROR', 'poll', `NWS poll failed: ${nextErrors.nws}`);
        }
      })();

      // 2. Poll USGS Earthquakes
      const usgsPromise = (async () => {
        if (!eqEnabled) {
          liveUsgsAlerts = [];
          return;
        }
        if (!hasCoords) {
          liveUsgsAlerts = [];
          nextErrors.usgs =
            'Set Station Latitude & Longitude in Advanced → Station ID to enable USGS Earthquake radius monitoring.';
          if (opts?.manual) addLog('WARN', 'poll', nextErrors.usgs);
          return;
        }
        try {
          const parsed = await fetchUsgsEarthquakes(station);
          liveUsgsAlerts = parsed;
          feedSummaryParts.push(
            `USGS(M${store.config.earthquakeMinMagnitude.toFixed(1)}+/${store.config.earthquakeMaxRadiusMiles}mi): ${parsed.length}`
          );
        } catch (err) {
          nextErrors.usgs = err instanceof Error ? err.message : 'USGS Earthquake fetch failed';
          addLog('ERROR', 'poll', `USGS Earthquake poll failed: ${nextErrors.usgs}`);
        }
      })();

      // 3. Poll NIFC WFIGS Active Fire Perimeters
      const nifcPromise = (async () => {
        if (!wfEnabled) {
          liveNifcAlerts = [];
          return;
        }
        if (!hasCoords) {
          liveNifcAlerts = [];
          nextErrors.nifc =
            'Set Station Latitude & Longitude in Advanced → Station ID to enable NIFC WFIGS Wildfire perimeter monitoring.';
          if (opts?.manual) addLog('WARN', 'poll', nextErrors.nifc);
          return;
        }
        try {
          const parsed = await fetchNifcWildfires(station);
          liveNifcAlerts = parsed;
          feedSummaryParts.push(
            `NIFC(${store.config.wildfireMaxRadiusMiles}mi/${store.config.wildfireMinAcres}ac+): ${parsed.length}`
          );
        } catch (err) {
          nextErrors.nifc = err instanceof Error ? err.message : 'NIFC WFIGS Wildfire fetch failed';
          addLog('ERROR', 'poll', `NIFC WFIGS Wildfire poll failed: ${nextErrors.nifc}`);
        }
      })();

      await Promise.all([nwsPromise, usgsPromise, nifcPromise]);

      feedErrors = nextErrors;
      pruneAlertBroadcastState();

      const errorMessages = [
        nextErrors.nws ? `NWS: ${nextErrors.nws}` : null,
        nextErrors.usgs ? `USGS: ${nextErrors.usgs}` : null,
        nextErrors.nifc ? `NIFC: ${nextErrors.nifc}` : null,
      ].filter((e): e is string => Boolean(e));

      lastPollStatus = errorMessages.length > 0 && feedSummaryParts.length === 0 ? 'error' : 'ok';
      lastPollError = errorMessages.length > 0 ? errorMessages.join(' | ') : null;

      const isAlertUnannouncedOrUpgraded = (alert: WeatherAlertItem): boolean => {
        if (store.dismissedAlertIds.includes(alert.id)) return false;
        if (!store.announcedAlertIds.includes(alert.id)) return true;
        const prevSig = store.announcedAlertVersions?.[alert.id];
        if (!prevSig) return false;
        return prevSig !== buildAlertVersionSignature(alert);
      };

      const markAlertsAnnounced = (alertsToMark: WeatherAlertItem[]) => {
        if (alertsToMark.length === 0) return;
        const announcedSet = new Set(store.announcedAlertIds);
        const versions: Record<string, string> = { ...(store.announcedAlertVersions ?? {}) };
        for (const alert of alertsToMark) {
          announcedSet.add(alert.id);
          versions[alert.id] = buildAlertVersionSignature(alert);
        }
        const trimmedIds = Array.from(announcedSet).slice(-250);
        const trimmedSet = new Set(trimmedIds);
        for (const id of Object.keys(versions)) {
          if (!trimmedSet.has(id)) {
            delete versions[id];
          }
        }
        store.announcedAlertIds = trimmedIds;
        store.announcedAlertVersions = versions;
      };

      const broadcastPerAreaBatches = async (
        alertsBatch: WeatherAlertItem[],
        batchOpts: {
          allowedNodesFilter?: Set<string> | null;
          markAnnounced: boolean;
          isRepeat?: boolean;
        }
      ) => {
        if (alertsBatch.length === 0) return;
        const activeTz = getActiveTimeZone();
        const manualNodes = batchOpts.allowedNodesFilter
          ? store.config.targetNodes.filter((n) => batchOpts.allowedNodesFilter!.has(n))
          : store.config.targetNodes;
        const maxCap = store.config.maxBroadcastsPerAlert;

        const groups: AlertAreaGroup[] = store.config.groupAlertsByArea
          ? groupAlertsByTargetArea(alertsBatch, store.config.zones, store.config.priorityEvents)
          : sortAlertsBySeverity(alertsBatch, store.config.priorityEvents).map((single) => ({
              areaKey: `single:${single.id}`,
              areaLabel: formatSpokenArea(single.areaDesc || '') || 'our coverage area',
              alerts: [single],
              highestSeverityRank: SEVERITY_RANK[single.severity] ?? 0,
            }));

        for (const group of groups) {
          if (!canTransmitAlertNow(group.alerts)) {
            addLog(
              'INFO',
              'sayalert',
              `Suppressed on-air SayAlert for "${group.alerts[0].event}"${
                group.alerts.length > 1 ? ` (+${group.alerts.length - 1} grouped for ${group.areaLabel})` : ''
              } during Quiet Hours (${store.config.quietHoursStart}–${store.config.quietHoursEnd}).`
            );
            if (batchOpts.markAnnounced) {
              markAlertsAnnounced(group.alerts);
            }
            continue;
          }

          const script = buildAlertSpeechScript(group.alerts, store.config, 'sayalert', {
            timeZone: activeTz,
            areaLabel: group.areaLabel,
          });
          const lead = group.alerts[0];
          const nextCount = (store.alertBroadcastState[lead.id]?.count ?? 0) + 1;
          const countTag = batchOpts.isRepeat
            ? group.alerts.length === 1
              ? ` (alert ${nextCount}${maxCap > 0 ? ` of ${maxCap}` : ''})`
              : ` (${group.alerts.length} grouped for ${group.areaLabel}, scheduled repeat)`
            : group.alerts.length === 1
            ? maxCap > 0
              ? ` (alert 1 of ${maxCap})`
              : ' (alert 1)'
            : ` (${group.alerts.length} grouped for ${group.areaLabel})`;
          const baseLabel =
            group.alerts.length === 1
              ? lead.event
              : `${group.alerts.map((a) => a.event).slice(0, 2).join(', ')}`;

          try {
            const synthResult = await synthesizeAndOptionallyPlay({
              text: script,
              outputBaseName: `${batchOpts.isRepeat ? 'wx_repeat' : 'wx_sayalert'}_${Date.now().toString(36)}`,
              kind: 'sayalert',
              eventLabel: `${baseLabel}${countTag}`,
              playOnNodes: manualNodes.length > 0,
              overrideNodes: manualNodes,
            });
            // Mark every individual alert ID in the batch as announced ONLY once the combined broadcast finishes
            if (batchOpts.markAnnounced) {
              markAlertsAnnounced(group.alerts);
            }
            if (synthResult.playedNodes.length > 0) {
              recordAlertBroadcasts(group.alerts, new Date().toISOString());
            }
          } catch (err) {
            addLog('ERROR', 'sayalert', `SayAlert synthesis failed: ${(err as Error).message}`);
          }
        }
      };

      const flushPendingDebouncedAlerts = async () => {
        if (debounceTimer) {
          clearTimeout(debounceTimer);
          debounceTimer = null;
        }
        const queued = Array.from(pendingDebounceAlerts.values());
        const allowedNodes = pendingDebounceAllowedNodes;
        pendingDebounceAlerts.clear();
        pendingDebounceAllowedNodes = null;
        if (queued.length === 0 || deps.isDemoMode() || !store.config.sayAlert) return;

        // Refresh queued alerts against latest merged active alerts so any updated CAP fields are used
        const activeById = new Map(getMergedActiveAlerts().map((a) => [a.id, a]));
        const readyAlerts: WeatherAlertItem[] = [];
        for (const item of queued) {
          const latest = activeById.get(item.id) ?? item;
          if (isAlertUnannouncedOrUpgraded(latest)) {
            readyAlerts.push(latest);
          }
        }
        if (readyAlerts.length === 0) return;

        await broadcastPerAreaBatches(readyAlerts, {
          allowedNodesFilter: allowedNodes,
          markAnnounced: true,
        });

        if (store.config.tailmessageEnabled) {
          await refreshTailmessageAudio(getMergedActiveAlerts(), false);
        }
        writeStatusJsonFile(getMergedActiveAlerts());
        persistStore({ triggerAutoBackup: false });
      };

      const merged = getMergedActiveAlerts();
      const newlyArrived = merged.filter((a) => isAlertUnannouncedOrUpgraded(a));

      if (opts?.manual || newlyArrived.length > 0) {
        addLog(
          'INFO',
          'poll',
          `Polled hazard feeds (${feedSummaryParts.join(', ') || 'none'}): ${merged.length} active alert(s), ${newlyArrived.length} new.`
        );
      }

      // Trigger SkywarnPlus-NG SayAlert for newly detected alerts
      if (
        !opts?.suppressBroadcast &&
        !deps.isDemoMode() &&
        newlyArrived.length > 0 &&
        store.config.sayAlert
      ) {
        const debounceSec = store.config.groupAlertsByArea ? store.config.groupDebounceSec : 0;
        if (!opts?.manual && debounceSec > 0) {
          let newlyQueuedCount = 0;
          for (const alert of newlyArrived) {
            if (!pendingDebounceAlerts.has(alert.id)) {
              newlyQueuedCount += 1;
            }
            pendingDebounceAlerts.set(alert.id, alert);
          }
          if (opts?.allowedNodesFilter) {
            pendingDebounceAllowedNodes = opts.allowedNodesFilter;
          }
          if (!debounceTimer) {
            addLog(
              'INFO',
              'sayalert',
              `Holding ${pendingDebounceAlerts.size} new alert(s) for ${debounceSec}s debounce buffer to batch staggered updates by area.`
            );
            debounceTimer = setTimeout(() => {
              void flushPendingDebouncedAlerts();
            }, debounceSec * 1000);
          } else if (newlyQueuedCount > 0) {
            addLog(
              'INFO',
              'sayalert',
              `Added ${newlyQueuedCount} staggered alert(s) into active ${debounceSec}s area-grouping batch (${pendingDebounceAlerts.size} total).`
            );
          }
        } else {
          // Immediate broadcast (manual poll, debounce=0, or grouping disabled): include any pending debounced items too
          if (debounceTimer) {
            clearTimeout(debounceTimer);
            debounceTimer = null;
          }
          const combinedById = new Map<string, WeatherAlertItem>();
          for (const item of pendingDebounceAlerts.values()) {
            combinedById.set(item.id, item);
          }
          pendingDebounceAlerts.clear();
          pendingDebounceAllowedNodes = null;
          for (const alert of newlyArrived) {
            combinedById.set(alert.id, alert);
          }

          await broadcastPerAreaBatches(Array.from(combinedById.values()), {
            allowedNodesFilter: opts?.allowedNodesFilter,
            markAnnounced: true,
          });
        }

        // Refresh combined tailmessage audio whenever alerts change
        if (store.config.tailmessageEnabled) {
          await refreshTailmessageAudio(merged, false);
        }
      } else if (newlyArrived.length > 0) {
        // Still record seen IDs when SayAlert is off so enabling later doesn't replay stale ones
        markAlertsAnnounced(newlyArrived);
      }

      // Trigger SkywarnPlus-NG SayAllClear when transitioning from active alerts -> 0 alerts
      if (
        !opts?.suppressBroadcast &&
        !deps.isDemoMode() &&
        previousTotalAlertCount > 0 &&
        merged.length === 0 &&
        store.config.sayAllClear
      ) {
        if (!isInQuietHoursNow(store.config, new Date(), getActiveTimeZone())) {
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
      writeStatusJsonFile(getMergedActiveAlerts());
      // Persist logs/announced IDs silently WITHOUT triggering auto-backup
      persistStore({ triggerAutoBackup: false });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Hazard feed poll failed';
      lastPollStatus = 'error';
      lastPollError = msg;
      addLog('ERROR', 'poll', `Hazard poll failed: ${msg}`);
      persistStore({ triggerAutoBackup: false });
    } finally {
      pollInFlight = false;
    }
  };

  const runScheduledAlertRepeats = async (): Promise<void> => {
    if (
      repeatInFlight ||
      pollInFlight ||
      !deps.isModuleEnabled() ||
      !store.config.enabled ||
      deps.isDemoMode() ||
      !store.config.sayAlert ||
      store.config.targetNodes.length === 0
    ) {
      return;
    }

    const maxLimit = store.config.maxBroadcastsPerAlert; // 0 = unlimited, 1 = once only
    const intervalMs = Math.max(1, store.config.alertRepeatIntervalMin) * 60 * 1000;
    const nowMs = Date.now();
    const active = getMergedActiveAlerts();
    if (active.length === 0) return;

    const dueAlerts = active.filter((alert) => {
      const tracked = store.alertBroadcastState[alert.id];
      const sentCount = tracked?.count ?? 0;
      if (maxLimit > 0 && sentCount >= maxLimit) return false;
      const refIso = tracked?.lastSentAt ?? alert.firstSeenAt;
      const refMs = Date.parse(refIso);
      if (!Number.isFinite(refMs)) return false;
      return nowMs - refMs >= intervalMs;
    });

    if (dueAlerts.length === 0) return;
    if (!canTransmitAlertNow(dueAlerts)) return;

    repeatInFlight = true;
    try {
      const activeTz = getActiveTimeZone();
      const groups: AlertAreaGroup[] = store.config.groupAlertsByArea
        ? groupAlertsByTargetArea(dueAlerts, store.config.zones, store.config.priorityEvents)
        : sortAlertsBySeverity(dueAlerts, store.config.priorityEvents).map((single) => ({
            areaKey: `single:${single.id}`,
            areaLabel: formatSpokenArea(single.areaDesc || '') || 'our coverage area',
            alerts: [single],
            highestSeverityRank: SEVERITY_RANK[single.severity] ?? 0,
          }));

      let anyPlayed = false;
      for (const group of groups) {
        if (!canTransmitAlertNow(group.alerts)) continue;
        const script = buildAlertSpeechScript(group.alerts, store.config, 'sayalert', {
          timeZone: activeTz,
          areaLabel: group.areaLabel,
        });
        const lead = group.alerts[0];
        const nextCount = (store.alertBroadcastState[lead.id]?.count ?? 0) + 1;
        const eventLabel =
          group.alerts.length === 1
            ? `${lead.event} (alert ${nextCount}${maxLimit > 0 ? ` of ${maxLimit}` : ''})`
            : `${group.alerts.length} Active Weather Alerts for ${group.areaLabel} (scheduled repeat)`;

        const result = await synthesizeAndOptionallyPlay({
          text: script,
          outputBaseName: `wx_repeat_${Date.now().toString(36)}`,
          kind: 'sayalert',
          eventLabel,
          playOnNodes: true,
        });

        if (result.playedNodes.length > 0) {
          recordAlertBroadcasts(group.alerts, new Date().toISOString());
          anyPlayed = true;
        }
      }

      if (anyPlayed) {
        writeStatusJsonFile(getMergedActiveAlerts());
        persistStore({ triggerAutoBackup: false });
      }
    } catch (err) {
      addLog('ERROR', 'sayalert', `Scheduled repeat broadcast failed: ${(err as Error).message}`);
      persistStore({ triggerAutoBackup: false });
    } finally {
      repeatInFlight = false;
    }
  };

  const resolveAndFetchDailyForecast = async (opts: {
    latitude: number;
    longitude: number;
    target: DailyForecastTarget;
    overridePrefixText?: string;
    forcePointLookup?: boolean;
    persistCache?: boolean;
  }): Promise<{
    gridId: string;
    gridX: number;
    gridY: number;
    gridLabel: string;
    forecastUrl: string;
    locationLabel: string;
    periods: DailyForecastPeriodSummary[];
    script: string;
    usedCachedPoint: boolean;
  }> => {
    const latStr = opts.latitude.toFixed(4);
    const lonStr = opts.longitude.toFixed(4);
    const coordsKey = `${latStr},${lonStr}`;
    const df = store.config.dailyForecast;
    const ua = getForecastUserAgent();

    let forecastUrl: string | null = null;
    let gridId = df.cachedGridId ?? '';
    let gridX = df.cachedGridX ?? 0;
    let gridY = df.cachedGridY ?? 0;
    let locationLabel = df.locationLabel || '';
    let usedCachedPoint = false;

    if (
      !opts.forcePointLookup &&
      df.cachedCoordsKey === coordsKey &&
      df.cachedForecastUrl &&
      df.cachedGridId &&
      df.cachedGridX !== null &&
      df.cachedGridY !== null
    ) {
      const validated = validateAndNormalizeNwsForecastUrl(df.cachedForecastUrl);
      if (validated) {
        forecastUrl = validated;
        usedCachedPoint = true;
      }
    }

    if (!forecastUrl) {
      const pointData = (await fetchNwsJson(`/points/${latStr},${lonStr}`, ua)) as {
        properties?: Record<string, unknown>;
      };
      const props = pointData.properties ?? {};
      const resolvedUrl = validateAndNormalizeNwsForecastUrl(props.forecast);
      if (!resolvedUrl) {
        throw new OutboundApiError(
          `NWS did not return a valid gridpoint forecast URL for ${latStr}, ${lonStr} (NWS forecasts cover US territories only).`,
          404,
          false
        );
      }
      forecastUrl = resolvedUrl;
      gridId =
        typeof props.gridId === 'string' && /^[A-Z0-9]{2,6}$/i.test(props.gridId.trim())
          ? props.gridId.trim().toUpperCase()
          : '';
      gridX = typeof props.gridX === 'number' && Number.isFinite(props.gridX) ? Math.round(props.gridX) : 0;
      gridY = typeof props.gridY === 'number' && Number.isFinite(props.gridY) ? Math.round(props.gridY) : 0;

      if (!gridId) {
        const pathMatch = new URL(forecastUrl).pathname.match(/^\/gridpoints\/([A-Z0-9]{2,6})\/(\d+),(\d+)\/forecast$/i);
        if (pathMatch) {
          gridId = pathMatch[1].toUpperCase();
          gridX = Number.parseInt(pathMatch[2], 10);
          gridY = Number.parseInt(pathMatch[3], 10);
        }
      }

      const relLoc =
        props.relativeLocation && typeof props.relativeLocation === 'object'
          ? ((props.relativeLocation as Record<string, unknown>).properties as
              | Record<string, unknown>
              | undefined)
          : undefined;
      const city = cleanText(relLoc?.city, 64);
      const state =
        typeof relLoc?.state === 'string' && US_STATE_RE.test(relLoc.state.trim().toUpperCase())
          ? relLoc.state.trim().toUpperCase()
          : '';
      locationLabel =
        city && state
          ? `${city}, ${state}`
          : city || deps.getStationIdentity().location || `${latStr}, ${lonStr}`;

      // Persist resolved gridpoint URL into module config cache when coords match saved config (or requested)
      const savedCoordsKey =
        df.latitude !== null && df.longitude !== null
          ? `${df.latitude.toFixed(4)},${df.longitude.toFixed(4)}`
          : null;
      if (opts.persistCache || savedCoordsKey === coordsKey) {
        store.config.dailyForecast = {
          ...store.config.dailyForecast,
          locationLabel,
          cachedGridId: gridId || null,
          cachedGridX: gridX,
          cachedGridY: gridY,
          cachedForecastUrl: forecastUrl,
          cachedCoordsKey: coordsKey,
        };
        persistStore({ triggerAutoBackup: false });
      }
    }

    const forecastPath = new URL(forecastUrl).pathname;
    const forecastJson = (await fetchNwsJson(forecastPath, ua)) as {
      properties?: { periods?: Array<Record<string, unknown>> };
    };
    const rawPeriods = Array.isArray(forecastJson.properties?.periods)
      ? forecastJson.properties!.periods!
      : [];
    const parsedPeriods: DailyForecastPeriodSummary[] = rawPeriods
      .filter((p) => p && typeof p === 'object')
      .map((p) => ({
        name: cleanText(p.name, 48, 'Forecast'),
        startTime: typeof p.startTime === 'string' ? p.startTime : '',
        isDaytime: Boolean(p.isDaytime),
        temperature:
          typeof p.temperature === 'number' && Number.isFinite(p.temperature)
            ? Math.round(p.temperature)
            : null,
        temperatureUnit: cleanText(p.temperatureUnit, 8, 'F'),
        windSpeed: cleanText(p.windSpeed, 32),
        windDirection: cleanText(p.windDirection, 16),
        shortForecast: cleanText(p.shortForecast, 160),
        detailedForecast:
          typeof p.detailedForecast === 'string'
            ? p.detailedForecast.replace(/\0/g, '').trim().slice(0, 1200)
            : '',
      }));

    if (parsedPeriods.length === 0) {
      throw new OutboundApiError('NWS forecast endpoint returned no forecast periods.', 502, true);
    }

    const activeTz = getActiveTimeZone();
    const selectedPeriods = selectNextDayForecastPeriods(parsedPeriods, opts.target, activeTz);
    const effectiveLoc =
      locationLabel || deps.getStationIdentity().location || `${latStr}, ${lonStr}`;
    const effectivePrefix =
      opts.overridePrefixText !== undefined ? opts.overridePrefixText : df.prefixText;
    const script = buildDailyForecastSpeechScript(effectiveLoc, selectedPeriods, effectivePrefix);
    const gridLabel = gridId ? `${gridId}/${gridX},${gridY}` : forecastPath;

    dailyForecastLastGridLabel = gridLabel;
    dailyForecastLastLocationLabel = effectiveLoc;
    dailyForecastLastPeriods = selectedPeriods;
    dailyForecastLastScript = script;

    return {
      gridId,
      gridX,
      gridY,
      gridLabel,
      forecastUrl,
      locationLabel: effectiveLoc,
      periods: selectedPeriods,
      script,
      usedCachedPoint,
    };
  };

  const runDailyForecastBroadcast = async (opts: {
    trigger: 'scheduled' | 'manual';
    previewOnly?: boolean;
    overrideLatitude?: number;
    overrideLongitude?: number;
    overrideTarget?: DailyForecastTarget;
    overridePrefixText?: string;
    overrideCourtesyTone?: CourtesyToneType;
    overrideNodes?: string[];
    isRetry?: boolean;
  }): Promise<{
    gridLabel: string;
    locationLabel: string;
    periods: DailyForecastPeriodSummary[];
    script: string;
    audioFilename: string;
    durationSec: number;
    engineUsed: string;
    playedNodes: string[];
    errors: string[];
  }> => {
    if (forecastInFlight && opts.trigger === 'scheduled') {
      throw new Error('Daily forecast broadcast is already in progress.');
    }
    forecastInFlight = true;
    const df = store.config.dailyForecast;
    const station = deps.getStationIdentity();
    const lat =
      opts.overrideLatitude ??
      df.latitude ??
      (hasValidStationCoords(station) ? station.latitude : null);
    const lon =
      opts.overrideLongitude ??
      df.longitude ??
      (hasValidStationCoords(station) ? station.longitude : null);

    if (
      lat === null ||
      lon === null ||
      !Number.isFinite(lat) ||
      !Number.isFinite(lon) ||
      lat < -90 ||
      lat > 90 ||
      lon < -180 ||
      lon > 180 ||
      (lat === 0 && lon === 0)
    ) {
      forecastInFlight = false;
      const msg =
        'Daily forecast skipped — set valid Latitude & Longitude in Scheduled Daily Forecast (or Station ID) first.';
      dailyForecastLastStatus = 'error';
      dailyForecastLastError = msg;
      addLog('WARN', 'forecast', msg);
      persistStore({ triggerAutoBackup: false });
      throw new Error(msg);
    }

    const target: DailyForecastTarget = opts.overrideTarget ?? df.target;
    const courtesyTone: CourtesyToneType =
      opts.overrideCourtesyTone ?? (df.courtesyToneEnabled ? df.courtesyTone : 'none');

    try {
      const fetched = await resolveAndFetchDailyForecast({
        latitude: lat,
        longitude: lon,
        target,
        overridePrefixText: opts.overridePrefixText,
        persistCache: opts.trigger === 'scheduled',
      });

      addLog(
        'INFO',
        'forecast',
        `Fetched tomorrow's NWS forecast for ${fetched.locationLabel} (${fetched.gridLabel}${
          fetched.usedCachedPoint ? ', cached grid' : ', /points resolved'
        }): ${fetched.periods.map((p) => p.name).join(' + ')}.`
      );

      const targetNodes = (opts.overrideNodes ?? store.config.targetNodes).filter((n) =>
        SAFE_NODE_RE.test(n)
      );
      const shouldPlay = !opts.previewOnly && targetNodes.length > 0 && !deps.isDemoMode();

      const synthResult = await synthesizeAndOptionallyPlay({
        text: fetched.script,
        outputBaseName: 'wx_daily_forecast',
        kind: 'forecast',
        eventLabel: `Daily Forecast (${fetched.locationLabel})`,
        playOnNodes: shouldPlay,
        overrideNodes: targetNodes,
        courtesyToneOverride: courtesyTone,
      });

      dailyForecastLastRunAt = new Date().toISOString();
      dailyForecastLastStatus = synthResult.errors.length > 0 ? 'error' : 'ok';
      dailyForecastLastError = synthResult.errors.length > 0 ? synthResult.errors.join('; ') : null;
      dailyForecastLastAudioFilename = synthResult.audioFilename;
      persistStore({ triggerAutoBackup: false });

      return {
        gridLabel: fetched.gridLabel,
        locationLabel: fetched.locationLabel,
        periods: fetched.periods,
        script: fetched.script,
        ...synthResult,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Daily forecast fetch or synthesis failed';
      const isRetriable =
        err instanceof OutboundApiError
          ? err.retriable
          : /503|timed?\s*out|timeout|abort|ECONNRESET|ETIMEDOUT/i.test(msg);

      if (opts.trigger === 'scheduled' && isRetriable && !opts.isRetry && store.config.dailyForecast.enabled) {
        dailyForecastLastStatus = 'retrying';
        dailyForecastLastError = `${msg} (retrying once in 60s)`;
        addLog(
          'WARN',
          'forecast',
          `Scheduled daily forecast NWS fetch failed (${msg}). Scheduling one automatic retry in 60 seconds.`
        );
        if (forecastRetryTimer) clearTimeout(forecastRetryTimer);
        forecastRetryTimer = setTimeout(() => {
          forecastRetryTimer = null;
          if (!store.config.dailyForecast.enabled || !deps.isModuleEnabled() || deps.isDemoMode()) {
            return;
          }
          void runDailyForecastBroadcast({ trigger: 'scheduled', isRetry: true }).catch(() => {
            // Already logged inside runDailyForecastBroadcast
          });
        }, 60_000);
      } else {
        dailyForecastLastRunAt = new Date().toISOString();
        dailyForecastLastStatus = 'error';
        dailyForecastLastError = msg;
        addLog(
          'ERROR',
          'forecast',
          `Daily forecast ${opts.isRetry ? 'retry ' : ''}failed: ${msg}`
        );
      }
      persistStore({ triggerAutoBackup: false });
      throw err;
    } finally {
      forecastInFlight = false;
    }
  };

  const checkScheduledDailyForecast = () => {
    if (!deps.isModuleEnabled() || deps.isDemoMode()) return;
    const df = store.config.dailyForecast;
    if (!df.enabled || !HHMM_RE.test(df.time) || df.daysOfWeek.length === 0) return;

    const parts = getLocalCalendarParts(new Date(), getActiveTimeZone());
    if (!df.daysOfWeek.includes(parts.dayOfWeek)) return;
    if (parts.hhmm !== df.time) return;

    const runKey = `${parts.dateKey}T${parts.hhmm}`;
    if (lastForecastScheduledRunKey === runKey) return;
    lastForecastScheduledRunKey = runKey;

    void runDailyForecastBroadcast({ trigger: 'scheduled' }).catch(() => {
      // Errors & retries already logged in runDailyForecastBroadcast
    });
  };

  const reconcileSchedulers = () => {
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
    if (repeatTimer) {
      clearInterval(repeatTimer);
      repeatTimer = null;
    }
    if (tailTimer) {
      clearInterval(tailTimer);
      tailTimer = null;
    }
    if (forecastCheckTimer) {
      clearInterval(forecastCheckTimer);
      forecastCheckTimer = null;
    }

    // Daily Weather Forecast scheduler runs independently of NWS hazard alert polling
    if (
      deps.isModuleEnabled() &&
      !deps.isDemoMode() &&
      store.config.dailyForecast.enabled &&
      store.config.dailyForecast.daysOfWeek.length > 0
    ) {
      forecastCheckTimer = setInterval(() => {
        checkScheduledDailyForecast();
      }, 20_000);
      forecastCheckTimer.unref?.();
    } else if (forecastRetryTimer) {
      clearTimeout(forecastRetryTimer);
      forecastRetryTimer = null;
    }

    if (!store.config.enabled || !deps.isModuleEnabled() || deps.isDemoMode()) {
      if (debounceTimer) {
        clearTimeout(debounceTimer);
        debounceTimer = null;
      }
      pendingDebounceAlerts.clear();
      pendingDebounceAllowedNodes = null;
      nextPollAt = null;
      return;
    }

    const pollMs = Math.max(60, store.config.pollIntervalSec) * 1000;
    nextPollAt = new Date(Date.now() + pollMs).toISOString();
    pollTimer = setInterval(() => {
      if (!deps.isModuleEnabled() || !store.config.enabled) return;
      void pollNwsAlerts({ manual: false });
    }, pollMs);

    if (store.config.sayAlert) {
      repeatTimer = setInterval(() => {
        if (!deps.isModuleEnabled() || !store.config.enabled || !store.config.sayAlert) return;
        void runScheduledAlertRepeats();
      }, 30_000);
    }

    if (store.config.tailmessageEnabled) {
      const tailMs = Math.max(1, store.config.tailmessageIntervalMin) * 60 * 1000;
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

    const sourceCounts = {
      nws: activeAlerts.filter((a) => (a.source ?? 'nws') === 'nws').length,
      usgs: activeAlerts.filter((a) => a.source === 'usgs').length,
      nifc: activeAlerts.filter((a) => a.source === 'nifc').length,
    };

    return {
      config: visibleConfig,
      activeAlerts,
      sourceCounts,
      feedErrors: { ...feedErrors },
      injectedCount: store.injectedAlerts.length,
      lastPollAt,
      nextPollAt,
      lastPollStatus,
      lastPollError,
      lastTailmessageAt,
      tailmessageAudioFilename,
      lastBroadcastAudioFilename,
      inQuietHours: isInQuietHoursNow(store.config, new Date(), getActiveTimeZone()),
      inTailmessageQuietHours: isInTailmessageQuietHoursNow(store.config, new Date(), getActiveTimeZone()),
      effectiveTimeZone: getActiveTimeZone(),
      dailyForecastStatus: {
        lastRunAt: dailyForecastLastRunAt,
        lastStatus: dailyForecastLastStatus,
        lastError: dailyForecastLastError,
        nextScheduledAt: computeNextDailyForecastIso(store.config.dailyForecast, getActiveTimeZone()),
        lastAudioFilename: dailyForecastLastAudioFilename,
        lastScript: dailyForecastLastScript,
        lastGridLabel:
          dailyForecastLastGridLabel ??
          (store.config.dailyForecast.cachedGridId &&
          store.config.dailyForecast.cachedGridX !== null &&
          store.config.dailyForecast.cachedGridY !== null
            ? `${store.config.dailyForecast.cachedGridId}/${store.config.dailyForecast.cachedGridX},${store.config.dailyForecast.cachedGridY}`
            : null),
        lastLocationLabel:
          dailyForecastLastLocationLabel ?? (store.config.dailyForecast.locationLabel || null),
        lastPeriods: dailyForecastLastPeriods,
      } satisfies DailyForecastStatusSummary,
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
    const prevEq = store.config.earthquakesEnabled;
    const prevWf = store.config.wildfiresEnabled;
    const prevForecastEnabled = store.config.dailyForecast.enabled;
    const prevForecastTime = store.config.dailyForecast.time;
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
    if (
      prevForecastTime !== nextConfig.dailyForecast.time ||
      prevForecastEnabled !== nextConfig.dailyForecast.enabled
    ) {
      lastForecastScheduledRunKey = null;
      if (forecastRetryTimer) {
        clearTimeout(forecastRetryTimer);
        forecastRetryTimer = null;
      }
    }
    if (!nextConfig.earthquakesEnabled) {
      liveUsgsAlerts = [];
      feedErrors.usgs = null;
    }
    if (!nextConfig.wildfiresEnabled) {
      liveNifcAlerts = [];
      feedErrors.nifc = null;
    }
    const feedTags = [
      `${nextConfig.zones.filter((z) => z.enabled).length} NWS zone(s)`,
      nextConfig.earthquakesEnabled
        ? `USGS M${nextConfig.earthquakeMinMagnitude.toFixed(1)}+/${nextConfig.earthquakeMaxRadiusMiles}mi`
        : null,
      nextConfig.wildfiresEnabled
        ? `NIFC ${nextConfig.wildfireMaxRadiusMiles}mi/${nextConfig.wildfireMinAcres}ac+`
        : null,
      nextConfig.dailyForecast.enabled
        ? `Daily Forecast ${nextConfig.dailyForecast.time}`
        : null,
    ].filter(Boolean);
    addLog(
      'INFO',
      'system',
      `Weather Alerts settings saved by ${sess.username} (${nextConfig.enabled ? 'Enabled' : 'Paused'}, ${feedTags.join(', ')}, ${nextConfig.targetNodes.length} ASL3 node(s)).`
    );
    // Explicitly trigger auto-backup ONLY when operator saves configuration
    persistStore({ triggerAutoBackup: true, reason: 'Weather Alerts (SkywarnPlus-NG) settings updated' });
    reconcileSchedulers();

    const hasAnyFeed =
      nextConfig.zones.some((z) => z.enabled) ||
      nextConfig.earthquakesEnabled ||
      nextConfig.wildfiresEnabled;
    if (
      nextConfig.enabled &&
      hasAnyFeed &&
      (!prevEnabled || (!prevEq && nextConfig.earthquakesEnabled) || (!prevWf && nextConfig.wildfiresEnabled))
    ) {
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
    const rawSource = body.source;
    const source: WeatherAlertSource =
      rawSource === 'usgs' || rawSource === 'nifc' ? rawSource : 'nws';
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
    const magnitude =
      typeof body.magnitude === 'number' && Number.isFinite(body.magnitude)
        ? Math.round(Math.max(1, Math.min(9.9, body.magnitude)) * 10) / 10
        : source === 'usgs'
        ? 5.2
        : null;
    const depthKm =
      typeof body.depthKm === 'number' && Number.isFinite(body.depthKm)
        ? Math.round(Math.max(0, Math.min(700, body.depthKm)) * 10) / 10
        : source === 'usgs'
        ? 9.4
        : null;
    const distanceMiles =
      typeof body.distanceMiles === 'number' && Number.isFinite(body.distanceMiles)
        ? Math.round(Math.max(0, Math.min(500, body.distanceMiles)) * 10) / 10
        : source === 'usgs' || source === 'nifc'
        ? 14
        : null;
    const acres =
      typeof body.acres === 'number' && Number.isFinite(body.acres)
        ? Math.round(Math.max(0, Math.min(500000, body.acres)) * 10) / 10
        : source === 'nifc'
        ? 420
        : null;
    const percentContained =
      typeof body.percentContained === 'number' && Number.isFinite(body.percentContained)
        ? Math.round(Math.max(0, Math.min(100, body.percentContained)))
        : source === 'nifc'
        ? 15
        : null;

    const headline =
      cleanText(body.headline, 240) ||
      `TEST ${event} issued for ${areaDesc} until ${new Date(Date.now() + durationMin * 60_000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
    const description =
      cleanText(body.description, 1200) ||
      `This is a SkywarnPlus-NG test alert injected from DVSwitch Console to verify alert filtering, TTS synthesis, tailmessage generation, and AllStarLink 3 node playback.`;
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
    const senderLabel =
      source === 'usgs'
        ? 'USGS Test Injector'
        : source === 'nifc'
        ? 'NIFC WFIGS Test Injector'
        : 'SkywarnPlus-NG Test Injector';
    const injectedItem: WeatherAlertItem = {
      id: `urn:dvswitch:skywarn:test:${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`,
      source,
      event,
      severity: severity === 'Unknown' ? 'Severe' : severity,
      urgency: 'Immediate',
      certainty: 'Observed',
      headline,
      description,
      instruction,
      areaDesc,
      affectedZones:
        source === 'nws'
          ? store.config.zones.filter((z) => z.enabled).map((z) => z.code).slice(0, 5)
          : [],
      senderName: senderLabel,
      onset: nowIso,
      effective: nowIso,
      expires: expiresIso,
      ends: expiresIso,
      status: 'Test',
      messageType: 'Alert',
      injected: true,
      firstSeenAt: nowIso,
      lastAnnouncedAt: null,
      broadcastCount: 0,
      magnitude,
      depthKm,
      distanceMiles,
      acres,
      percentContained,
    };

    store.injectedAlerts = [injectedItem, ...store.injectedAlerts].slice(0, 10);
    store.announcedAlertIds = Array.from(
      new Set([...store.announcedAlertIds, injectedItem.id])
    ).slice(-250);
    store.announcedAlertVersions = {
      ...(store.announcedAlertVersions ?? {}),
      [injectedItem.id]: buildAlertVersionSignature(injectedItem),
    };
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
      const script = buildAlertSpeechScript([injectedItem], store.config, 'sayalert', {
        timeZone: getActiveTimeZone(),
      });
      const maxCap = store.config.maxBroadcastsPerAlert;
      const countSuffix = broadcastNow
        ? maxCap > 0
          ? ` (alert 1 of ${maxCap})`
          : ' (alert 1)'
        : '';
      playbackResult = await synthesizeAndOptionallyPlay({
        text: script,
        outputBaseName: `wx_test_${Date.now().toString(36)}`,
        kind: 'inject',
        eventLabel: `TEST ${injectedItem.event}${countSuffix}`,
        playOnNodes: broadcastNow && permittedBroadcastNodes.length > 0,
        overrideNodes: permittedBroadcastNodes,
      });
      if (playbackResult.playedNodes.length > 0) {
        recordAlertBroadcasts([injectedItem], new Date().toISOString());
      }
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
    pruneAlertBroadcastState();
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

    if (remaining.length === 0) {
      clearTailmessageAudioFile();
    } else if (store.config.tailmessageEnabled) {
      await refreshTailmessageAudio(remaining, false);
    }

    writeStatusJsonFile(remaining);
    persistStore({ triggerAutoBackup: false });
    res.json({
      ok: true,
      cleared: count,
      state: await buildStatePayload(sess),
    });
  });

  app.post('/api/weather-alerts/dismiss', async (req: Request, res: Response) => {
    const sess = requireWeatherAccess(req, res);
    if (!sess) return;
    if (deps.isDemoMode()) {
      res.status(403).json({ error: 'Dismissing alerts is disabled in Live Demo mode.' });
      return;
    }
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const rawId = typeof body.alertId === 'string' ? body.alertId.trim() : '';
    if (!rawId || rawId.length > 512 || /[\x00-\x1f\x7f]/.test(rawId)) {
      res.status(400).json({ error: 'A valid alertId is required.' });
      return;
    }

    const currentActive = getMergedActiveAlerts();
    const targetAlert = currentActive.find((a) => a.id === rawId);
    const eventLabel = targetAlert?.event || rawId;

    // Immediately remove from all in-memory & persisted active lists and debounce queue
    store.injectedAlerts = store.injectedAlerts.filter((a) => a.id !== rawId);
    liveNwsAlerts = liveNwsAlerts.filter((a) => a.id !== rawId);
    liveUsgsAlerts = liveUsgsAlerts.filter((a) => a.id !== rawId);
    liveNifcAlerts = liveNifcAlerts.filter((a) => a.id !== rawId);
    pendingDebounceAlerts.delete(rawId);
    delete store.alertBroadcastState[rawId];

    // Record alert ID (properties.id) as dismissed & announced so the poller never re-announces it
    if (!targetAlert?.injected) {
      const dismissedSet = new Set(store.dismissedAlertIds ?? []);
      dismissedSet.add(rawId);
      store.dismissedAlertIds = Array.from(dismissedSet).slice(-500);
    }
    const announcedSet = new Set(store.announcedAlertIds ?? []);
    announcedSet.add(rawId);
    store.announcedAlertIds = Array.from(announcedSet).slice(-250);
    if (targetAlert) {
      store.announcedAlertVersions = {
        ...(store.announcedAlertVersions ?? {}),
        [rawId]: buildAlertVersionSignature(targetAlert),
      };
    }

    pruneAlertBroadcastState();
    const remaining = getMergedActiveAlerts();
    previousTotalAlertCount = remaining.length;

    let tailmessageAction: 'regenerated' | 'cleared' = 'cleared';
    if (remaining.length > 0 && store.config.tailmessageEnabled) {
      await refreshTailmessageAudio(remaining, false);
      tailmessageAction = 'regenerated';
    } else {
      clearTailmessageAudioFile();
      tailmessageAction = 'cleared';
    }

    addLog(
      'INFO',
      'tailmessage',
      `Force-removed active alert "${eventLabel}" (${rawId}) by ${sess.username}; ${
        tailmessageAction === 'regenerated'
          ? `regenerated wx_tailmessage.ulaw for ${remaining.length} remaining alert(s)`
          : 'cleared wx_tailmessage.ulaw (no active alerts remaining)'
      }.`,
      { event: eventLabel }
    );

    writeStatusJsonFile(remaining);
    persistStore({ triggerAutoBackup: false });

    res.json({
      ok: true,
      dismissedId: rawId,
      remainingCount: remaining.length,
      tailmessageAction,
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

    const activeTz = getActiveTimeZone();
    let script = '';
    let eventLabel = '';
    if (kindParam === 'allclear') {
      script = normalizeSpokenTextForRadio(store.config.allClearText);
      eventLabel = 'All Clear Announcement';
    } else if (targetAlerts.length > 0) {
      script = buildAlertSpeechScript(targetAlerts, store.config, kindParam, {
        timeZone: activeTz,
      });
      eventLabel =
        targetAlerts.length === 1
          ? targetAlerts[0].event
          : `${targetAlerts.length} Active Weather Alerts`;
    } else if (previewOnly) {
      // Sample preview when no live alert is active so operator can test TTS voice & courtesy tone
      const sampleZone =
        store.config.zones[0]?.name || deps.getStationIdentity().location || 'Local County';
      const nowMs = Date.now();
      const sampleAlerts: WeatherAlertItem[] = store.config.groupAlertsByArea
        ? [
            {
              id: 'sample-preview-1',
              event: 'Tornado Warning',
              severity: 'Extreme',
              urgency: 'Immediate',
              certainty: 'Observed',
              headline: 'Doppler radar indicated a severe thunderstorm capable of producing a tornado.',
              description:
                'A severe thunderstorm capable of producing a tornado was located near the station moving northeast at 35 miles per hour. Take cover now in an interior room on the lowest floor.',
              instruction: 'Take cover now.',
              areaDesc: sampleZone,
              affectedZones: [],
              senderName: 'National Weather Service',
              onset: new Date(nowMs).toISOString(),
              effective: new Date(nowMs).toISOString(),
              expires: new Date(nowMs + 45 * 60_000).toISOString(),
              ends: new Date(nowMs + 45 * 60_000).toISOString(),
              status: 'Test',
              messageType: 'Alert',
              injected: true,
              firstSeenAt: new Date(nowMs).toISOString(),
              lastAnnouncedAt: null,
            },
            {
              id: 'sample-preview-2',
              event: 'Flash Flood Warning',
              severity: 'Severe',
              urgency: 'Immediate',
              certainty: 'Observed',
              headline: 'Heavy rainfall is causing rapid creek and roadway flooding.',
              description:
                'Between 1.5 and 2.5 inches of rain have fallen. Flash flooding is ongoing or expected to begin shortly across low-lying roads and small streams.',
              instruction: 'Turn around, do not drown.',
              areaDesc: sampleZone,
              affectedZones: [],
              senderName: 'National Weather Service',
              onset: new Date(nowMs).toISOString(),
              effective: new Date(nowMs).toISOString(),
              expires: new Date(nowMs + 90 * 60_000).toISOString(),
              ends: new Date(nowMs + 90 * 60_000).toISOString(),
              status: 'Test',
              messageType: 'Alert',
              injected: true,
              firstSeenAt: new Date(nowMs).toISOString(),
              lastAnnouncedAt: null,
            },
          ]
        : [
            {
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
              expires: new Date(nowMs + 45 * 60_000).toISOString(),
              ends: null,
              status: 'Test',
              messageType: 'Alert',
              injected: true,
              firstSeenAt: new Date(nowMs).toISOString(),
              lastAnnouncedAt: null,
            },
          ];
      script = buildAlertSpeechScript(sampleAlerts, store.config, kindParam, {
        timeZone: activeTz,
      });
      eventLabel = store.config.groupAlertsByArea
        ? 'Sample Grouped Weather Alerts Preview'
        : 'Sample Weather Alert Preview';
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
      let result: Awaited<ReturnType<typeof synthesizeAndOptionallyPlay>>;

      if (!previewOnly && kindParam === 'sayalert' && !alertId && targetAlerts.length > 1) {
        const groups: AlertAreaGroup[] = store.config.groupAlertsByArea
          ? groupAlertsByTargetArea(targetAlerts, store.config.zones, store.config.priorityEvents)
          : sortAlertsBySeverity(targetAlerts, store.config.priorityEvents).map((single) => ({
              areaKey: `single:${single.id}`,
              areaLabel: formatSpokenArea(single.areaDesc || '') || 'our coverage area',
              alerts: [single],
              highestSeverityRank: SEVERITY_RANK[single.severity] ?? 0,
            }));

        const scripts: string[] = [];
        let lastResult: Awaited<ReturnType<typeof synthesizeAndOptionallyPlay>> | null = null;
        for (let i = 0; i < groups.length; i += 1) {
          const group = groups[i];
          const groupScript = buildAlertSpeechScript(group.alerts, store.config, 'sayalert', {
            timeZone: activeTz,
            areaLabel: group.areaLabel,
          });
          scripts.push(groupScript);
          lastResult = await synthesizeAndOptionallyPlay({
            text: groupScript,
            outputBaseName:
              groups.length === 1
                ? outputBaseName
                : `wx_manual_${Date.now().toString(36)}_${i + 1}`,
            kind: 'broadcast',
            eventLabel:
              group.alerts.length === 1
                ? group.alerts[0].event
                : `${group.alerts.length} Grouped Alerts (${group.areaLabel})`,
            playOnNodes: true,
            overrideNodes: effectiveNodes,
          });
          if (lastResult.playedNodes.length > 0) {
            recordAlertBroadcasts(group.alerts, new Date().toISOString());
          }
        }
        script = scripts.join('\n\n');
        result = lastResult!;
        writeStatusJsonFile(getMergedActiveAlerts());
      } else {
        result = await synthesizeAndOptionallyPlay({
          text: script,
          outputBaseName,
          kind: kindParam === 'allclear' ? 'allclear' : kindParam === 'tailmessage' ? 'tailmessage' : 'broadcast',
          eventLabel,
          playOnNodes: !previewOnly,
          overrideNodes: effectiveNodes,
        });
        if (!previewOnly && result.playedNodes.length > 0 && kindParam !== 'allclear') {
          recordAlertBroadcasts(targetAlerts, new Date().toISOString());
          writeStatusJsonFile(getMergedActiveAlerts());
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

  app.post('/api/weather-alerts/forecast/lookup', async (req: Request, res: Response) => {
    const sess = requireWeatherAccess(req, res);
    if (!sess) return;
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const station = deps.getStationIdentity();
    const df = store.config.dailyForecast;

    const lat =
      parseFiniteCoord(body.latitude, -90, 90) ??
      df.latitude ??
      (hasValidStationCoords(station) ? station.latitude : null);
    const lon =
      parseFiniteCoord(body.longitude, -180, 180) ??
      df.longitude ??
      (hasValidStationCoords(station) ? station.longitude : null);

    if (lat === null || lon === null || (lat === 0 && lon === 0)) {
      res.status(400).json({
        error: 'Enter valid Latitude and Longitude coordinates (e.g., 33.4936, -117.1484) before looking up the NWS grid.',
      });
      return;
    }

    const target: DailyForecastTarget =
      body.target === 'next_day_daytime'
        ? 'next_day_daytime'
        : body.target === 'next_day_full'
        ? 'next_day_full'
        : df.target;
    const overridePrefixText =
      typeof body.prefixText === 'string' ? cleanText(body.prefixText, 240, '') : undefined;

    try {
      const result = await resolveAndFetchDailyForecast({
        latitude: lat,
        longitude: lon,
        target,
        overridePrefixText,
        forcePointLookup: true,
        persistCache: false,
      });
      addLog(
        'INFO',
        'forecast',
        `NWS grid lookup by ${sess.username}: ${lat.toFixed(4)}, ${lon.toFixed(4)} -> ${result.gridLabel} (${result.locationLabel}).`
      );
      persistStore({ triggerAutoBackup: false });
      res.json({
        ok: true,
        latitude: lat,
        longitude: lon,
        coordsKey: `${lat.toFixed(4)},${lon.toFixed(4)}`,
        ...result,
        state: await buildStatePayload(sess),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'NWS grid lookup failed.';
      addLog('ERROR', 'forecast', `NWS grid lookup failed for ${lat.toFixed(4)}, ${lon.toFixed(4)}: ${msg}`);
      persistStore({ triggerAutoBackup: false });
      res.status(502).json({ error: msg });
    }
  });

  app.post('/api/weather-alerts/forecast/test', async (req: Request, res: Response) => {
    const sess = requireWeatherAccess(req, res);
    if (!sess) return;
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const previewOnly = Boolean(body.previewOnly);
    if (!previewOnly && deps.isDemoMode()) {
      res.status(403).json({ error: 'On-air forecast playback is disabled in Live Demo mode.' });
      return;
    }

    const lat = parseFiniteCoord(body.latitude, -90, 90) ?? undefined;
    const lon = parseFiniteCoord(body.longitude, -180, 180) ?? undefined;
    const target: DailyForecastTarget | undefined =
      body.target === 'next_day_daytime'
        ? 'next_day_daytime'
        : body.target === 'next_day_full'
        ? 'next_day_full'
        : undefined;

    let courtesyToneOverride: CourtesyToneType | undefined;
    if (typeof body.courtesyToneEnabled === 'boolean') {
      if (!body.courtesyToneEnabled) {
        courtesyToneOverride = 'none';
      } else if (
        VALID_FORECAST_TONES.includes(
          body.courtesyTone as 'soft_two_tone' | 'repeater_beep' | 'none'
        )
      ) {
        courtesyToneOverride = body.courtesyTone as CourtesyToneType;
      } else {
        courtesyToneOverride = store.config.dailyForecast.courtesyTone;
      }
    }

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

    if (!previewOnly && effectiveNodes.length === 0) {
      res.status(allowedSet ? 403 : 400).json({
        error: allowedSet
          ? allowedSet.size === 0
            ? 'Your account does not have any permitted ASL3 nodes assigned for Weather Alerts playback.'
            : `Select at least one of your permitted ASL3 node(s) (${Array.from(allowedSet).join(', ')}) above before playing on air.`
          : 'Select at least one Target Local ASL3 Node above before running Test Forecast Now.',
      });
      return;
    }

    const overridePrefixText =
      typeof body.prefixText === 'string' ? cleanText(body.prefixText, 240, '') : undefined;

    try {
      const result = await runDailyForecastBroadcast({
        trigger: 'manual',
        previewOnly,
        overrideLatitude: lat,
        overrideLongitude: lon,
        overrideTarget: target,
        overridePrefixText,
        overrideCourtesyTone: courtesyToneOverride,
        overrideNodes: effectiveNodes,
      });
      res.json({
        ok: true,
        audioUrl: `/api/weather-alerts/audio/${encodeURIComponent(result.audioFilename)}`,
        ...result,
        state: await buildStatePayload(sess),
      });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Failed to run daily weather forecast test.',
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
  const hasAnyConfiguredFeed =
    store.config.zones.some((z) => z.enabled) ||
    store.config.earthquakesEnabled ||
    store.config.wildfiresEnabled;
  if (store.config.enabled && deps.isModuleEnabled() && !deps.isDemoMode() && hasAnyConfiguredFeed) {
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
    getPublicDashboardAlerts: () => {
      if (!deps.isModuleEnabled() || !store.config.showOnPublicDashboard) {
        return [];
      }
      const nowMs = Date.now();
      const windowMs = 24 * 60 * 60 * 1000;
      return getMergedActiveAlerts()
        .filter((a) => {
          if (a.expires) {
            const expMs = Date.parse(a.expires);
            if (Number.isFinite(expMs) && expMs <= nowMs) return false;
          }
          const refIso = a.effective || a.onset || a.firstSeenAt;
          const refMs = refIso ? Date.parse(refIso) : NaN;
          if (!Number.isFinite(refMs)) return false;
          return nowMs - refMs <= windowMs;
        })
        .map((a) => ({
          id: a.id,
          source: a.source ?? 'nws',
          event: a.event,
          severity: a.severity,
          headline: a.headline,
          description: a.description,
          instruction: a.instruction,
          areaDesc: a.areaDesc,
          senderName: a.senderName,
          effective: a.effective ?? a.onset ?? a.firstSeenAt,
          expires: a.expires,
          injected: a.injected,
          magnitude: a.magnitude ?? null,
          depthKm: a.depthKm ?? null,
          distanceMiles: a.distanceMiles ?? null,
          acres: a.acres ?? null,
          percentContained: a.percentContained ?? null,
        }));
    },
  };
}
