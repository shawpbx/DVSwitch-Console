import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  CloudLightning,
  Compass,
  Flame,
  FlaskConical,
  Headphones,
  History,
  MapPin,
  Megaphone,
  Pause,
  Play,
  Plus,
  Radio,
  RefreshCw,
  Save,
  Search,
  SlidersHorizontal,
  Sun,
  Trash2,
  Volume2,
  X,
} from 'lucide-react';
import type {
  AnnouncementPlaybackMode,
  AnnouncementTtsEngine,
  CourtesyToneType,
  DailyForecastPeriodSummary,
  DailyForecastTarget,
  DailyWeatherForecastConfig,
  NormalizationTarget,
  WeatherAlertItem,
  WeatherAlertLogKind,
  WeatherAlertSeverity,
  WeatherAlertSource,
  WeatherAlertZone,
  WeatherAlertsConfig,
  WeatherAlertsStateResponse,
} from '../types/dvswitch';
import { authFetch } from '../lib/auth';

const FORECAST_WEEKDAYS: Array<{ day: number; short: string; label: string }> = [
  { day: 0, short: 'Sun', label: 'Sunday' },
  { day: 1, short: 'Mon', label: 'Monday' },
  { day: 2, short: 'Tue', label: 'Tuesday' },
  { day: 3, short: 'Wed', label: 'Wednesday' },
  { day: 4, short: 'Thu', label: 'Thursday' },
  { day: 5, short: 'Fri', label: 'Friday' },
  { day: 6, short: 'Sat', label: 'Saturday' },
];

const FALLBACK_DAILY_FORECAST: DailyWeatherForecastConfig = {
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

type WeatherSubTab = 'alerts' | 'zones' | 'audio' | 'logs';

interface WeatherAlertsViewProps {
  onNotice?: (message: string) => void;
}

const US_STATES = [
  'AL', 'AK', 'AZ', 'AR', 'CA', 'CO', 'CT', 'DE', 'FL', 'GA',
  'HI', 'ID', 'IL', 'IN', 'IA', 'KS', 'KY', 'LA', 'ME', 'MD',
  'MA', 'MI', 'MN', 'MS', 'MO', 'MT', 'NE', 'NV', 'NH', 'NJ',
  'NM', 'NY', 'NC', 'ND', 'OH', 'OK', 'OR', 'PA', 'RI', 'SC',
  'SD', 'TN', 'TX', 'UT', 'VT', 'VA', 'WA', 'WV', 'WI', 'WY',
  'DC', 'PR', 'VI', 'GU', 'AS',
];

const TEST_ALERT_PRESETS: Array<{
  source: WeatherAlertSource;
  event: string;
  severity: WeatherAlertSeverity;
  headline: string;
  magnitude?: number;
  depthKm?: number;
  distanceMiles?: number;
  acres?: number;
  percentContained?: number;
}> = [
  {
    source: 'nws',
    event: 'Tornado Warning',
    severity: 'Extreme',
    headline: 'TEST Tornado Warning — Doppler radar indicated rotation moving northeast at 35 MPH.',
  },
  {
    source: 'nws',
    event: 'Severe Thunderstorm Warning',
    severity: 'Severe',
    headline: 'TEST Severe Thunderstorm Warning — 65 MPH wind gusts and quarter-size hail.',
  },
  {
    source: 'nws',
    event: 'Flash Flood Warning',
    severity: 'Severe',
    headline: 'TEST Flash Flood Warning — Heavy rainfall causing rapid creek and roadway flooding.',
  },
  {
    source: 'usgs',
    event: 'Earthquake M5.2',
    severity: 'Severe',
    headline: 'TEST Magnitude 5.2 Earthquake — 14 miles from station, depth 9.4 km.',
    magnitude: 5.2,
    depthKm: 9.4,
    distanceMiles: 14,
  },
  {
    source: 'nifc',
    event: 'Wildfire Incident — Canyon Fire',
    severity: 'Severe',
    headline: 'TEST Canyon Fire (Active Fire Perimeter) — 420 acres, 15% contained (12 mi from station).',
    acres: 420,
    percentContained: 15,
    distanceMiles: 12,
  },
  {
    source: 'nws',
    event: 'Winter Storm Warning',
    severity: 'Severe',
    headline: 'TEST Winter Storm Warning — Heavy snow accumulations and hazardous travel conditions.',
  },
];

function sourceTagLabel(source?: WeatherAlertSource): { label: string; colorClass: string } {
  switch (source) {
    case 'usgs':
      return { label: 'USGS QUAKE', colorClass: 'text-[#FACC15]' };
    case 'nifc':
      return { label: 'NIFC FIRE', colorClass: 'text-[#FB923C]' };
    default:
      return { label: 'NWS', colorClass: 'text-[#38BDF8]' };
  }
}

function severityColorClass(severity: WeatherAlertSeverity): string {
  switch (severity) {
    case 'Extreme':
      return 'text-[#F87171]';
    case 'Severe':
      return 'text-[#FB923C]';
    case 'Moderate':
      return 'text-[#FACC15]';
    case 'Minor':
      return 'text-[#38BDF8]';
    default:
      return 'text-[#94A3B8]';
  }
}

function severityBorderClass(severity: WeatherAlertSeverity): string {
  switch (severity) {
    case 'Extreme':
      return 'border-[#DC2626]/50 bg-[#1B1014]';
    case 'Severe':
      return 'border-[#EA580C]/45 bg-[#1A130F]';
    case 'Moderate':
      return 'border-[#CA8A04]/40 bg-[#18160F]';
    case 'Minor':
      return 'border-[#0284C7]/40 bg-[#0F1722]';
    default:
      return 'border-[#222B38] bg-[#11161D]';
  }
}

function formatTimeShort(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function formatExpiryRemaining(iso: string | null): string {
  if (!iso) return 'No expiry';
  const ms = Date.parse(iso) - Date.now();
  if (Number.isNaN(ms)) return '—';
  if (ms <= 0) return 'Expired';
  const totalMin = Math.round(ms / 60_000);
  if (totalMin < 60) return `Expires in ${totalMin}m`;
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return `Expires in ${h}h ${m}m`;
}

export function WeatherAlertsView({ onNotice }: WeatherAlertsViewProps) {
  const [subTab, setSubTab] = useState<WeatherSubTab>('alerts');
  const [data, setData] = useState<WeatherAlertsStateResponse | null>(null);
  const [draft, setDraft] = useState<WeatherAlertsConfig | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  const [saving, setSaving] = useState(false);
  const [polling, setPolling] = useState(false);
  const [broadcasting, setBroadcasting] = useState(false);
  const [dismissingAlertId, setDismissingAlertId] = useState<string | null>(null);
  const [expandedAlertIds, setExpandedAlertIds] = useState<Record<string, boolean>>({});

  // Test injector state
  const [showInjector, setShowInjector] = useState(false);
  const [injectSource, setInjectSource] = useState<WeatherAlertSource>('nws');
  const [injectEvent, setInjectEvent] = useState('Tornado Warning');
  const [injectSeverity, setInjectSeverity] = useState<WeatherAlertSeverity>('Extreme');
  const [injectArea, setInjectArea] = useState('');
  const [injectHeadline, setInjectHeadline] = useState(TEST_ALERT_PRESETS[0].headline);
  const [injectDurationMin, setInjectDurationMin] = useState(30);
  const [injectBroadcastNow, setInjectBroadcastNow] = useState(false);
  const [injectBusy, setInjectBusy] = useState(false);

  // Active alerts source filter
  const [sourceFilter, setSourceFilter] = useState<'all' | WeatherAlertSource>('all');

  // Zone search & detect state
  const [detectingZones, setDetectingZones] = useState(false);
  const [searchState, setSearchState] = useState('CA');
  const [searchQuery, setSearchQuery] = useState('');
  const [searchingZones, setSearchingZones] = useState(false);
  const [searchResults, setSearchResults] = useState<WeatherAlertZone[]>([]);
  const [manualZoneCode, setManualZoneCode] = useState('');
  const [manualZoneName, setManualZoneName] = useState('');

  // Blocked / Priority event input state
  const [newBlockedEvent, setNewBlockedEvent] = useState('');
  const [newPriorityEvent, setNewPriorityEvent] = useState('');

  // Log filter
  const [logFilter, setLogFilter] = useState<'all' | WeatherAlertLogKind>('all');

  // Scheduled Daily Forecast controls & preview state
  const [forecastLatInput, setForecastLatInput] = useState('');
  const [forecastLonInput, setForecastLonInput] = useState('');
  const [forecastLookupBusy, setForecastLookupBusy] = useState(false);
  const [forecastTestBusy, setForecastTestBusy] = useState(false);
  const [forecastPreview, setForecastPreview] = useState<{
    gridLabel: string;
    locationLabel: string;
    forecastUrl?: string;
    periods: DailyForecastPeriodSummary[];
    script: string;
  } | null>(null);

  // Authenticated browser audio preview player
  const [previewAudioUrl, setPreviewAudioUrl] = useState<string | null>(null);
  const [previewLabel, setPreviewLabel] = useState<string | null>(null);
  const [previewScript, setPreviewScript] = useState<string | null>(null);
  const [previewBusy, setPreviewBusy] = useState(false);
  const previewObjectUrlRef = useRef<string | null>(null);
  const audioElRef = useRef<HTMLAudioElement | null>(null);

  const dirtyRef = useRef(false);

  const fetchState = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true);
    try {
      const res = await authFetch('/api/weather-alerts/state');
      const body = (await res.json().catch(() => ({}))) as WeatherAlertsStateResponse & {
        error?: string;
      };
      if (!res.ok) {
        throw new Error(body.error ?? `HTTP ${res.status}`);
      }
      setData(body);
      if (!dirtyRef.current) {
        setDraft(body.config);
        const df = body.config.dailyForecast ?? FALLBACK_DAILY_FORECAST;
        setForecastLatInput(df.latitude !== null && df.latitude !== undefined ? String(df.latitude) : '');
        setForecastLonInput(df.longitude !== null && df.longitude !== undefined ? String(df.longitude) : '');
      }
      setErrorBanner(null);
    } catch (err) {
      if (!quiet) {
        setErrorBanner(err instanceof Error ? err.message : 'Failed to load Weather Alerts state.');
      }
    } finally {
      if (!quiet) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchState(false);
    const timer = window.setInterval(() => {
      void fetchState(true);
    }, 15_000);
    return () => window.clearInterval(timer);
  }, [fetchState]);

  useEffect(() => {
    return () => {
      if (previewObjectUrlRef.current) {
        URL.revokeObjectURL(previewObjectUrlRef.current);
        previewObjectUrlRef.current = null;
      }
    };
  }, []);

  const updateDraft = (updater: (prev: WeatherAlertsConfig) => WeatherAlertsConfig) => {
    dirtyRef.current = true;
    setDraft((prev) => (prev ? updater(prev) : prev));
  };

  const updateDailyForecast = (
    updater: (prev: DailyWeatherForecastConfig) => DailyWeatherForecastConfig
  ) => {
    updateDraft((prev) => ({
      ...prev,
      dailyForecast: updater(prev.dailyForecast ?? FALLBACK_DAILY_FORECAST),
    }));
  };

  const parseForecastInputs = (): { lat: number | null; lon: number | null } => {
    const latTrim = forecastLatInput.trim();
    const lonTrim = forecastLonInput.trim();
    const latNum = latTrim === '' ? null : Number.parseFloat(latTrim);
    const lonNum = lonTrim === '' ? null : Number.parseFloat(lonTrim);
    return {
      lat: latNum !== null && Number.isFinite(latNum) ? latNum : null,
      lon: lonNum !== null && Number.isFinite(lonNum) ? lonNum : null,
    };
  };

  const handleForecastLatChange = (rawValue: string) => {
    // Allow pasting "33.4936, -117.1484" into the Latitude input to populate both fields
    if (rawValue.includes(',')) {
      const [partA, partB] = rawValue.split(',').map((s) => s.trim());
      setForecastLatInput(partA);
      if (partB !== undefined) setForecastLonInput(partB);
      const latNum = Number.parseFloat(partA);
      const lonNum = Number.parseFloat(partB ?? '');
      updateDailyForecast((prev) => ({
        ...prev,
        latitude: Number.isFinite(latNum) ? latNum : null,
        longitude: Number.isFinite(lonNum) ? lonNum : prev.longitude,
        cachedForecastUrl: null,
        cachedGridId: null,
        cachedGridX: null,
        cachedGridY: null,
        cachedCoordsKey: null,
      }));
      return;
    }
    setForecastLatInput(rawValue);
    const parsed = rawValue.trim() === '' ? null : Number.parseFloat(rawValue.trim());
    updateDailyForecast((prev) => ({
      ...prev,
      latitude: parsed !== null && Number.isFinite(parsed) ? parsed : null,
      cachedForecastUrl: null,
      cachedGridId: null,
      cachedGridX: null,
      cachedGridY: null,
      cachedCoordsKey: null,
    }));
  };

  const handleForecastLonChange = (rawValue: string) => {
    setForecastLonInput(rawValue);
    const parsed = rawValue.trim() === '' ? null : Number.parseFloat(rawValue.trim());
    updateDailyForecast((prev) => ({
      ...prev,
      longitude: parsed !== null && Number.isFinite(parsed) ? parsed : null,
      cachedForecastUrl: null,
      cachedGridId: null,
      cachedGridX: null,
      cachedGridY: null,
      cachedCoordsKey: null,
    }));
  };

  const handleLookupForecastGrid = async () => {
    if (!draft) return;
    setForecastLookupBusy(true);
    setErrorBanner(null);
    try {
      const df = draft.dailyForecast ?? FALLBACK_DAILY_FORECAST;
      const { lat, lon } = parseForecastInputs();
      const res = await authFetch('/api/weather-alerts/forecast/lookup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          latitude: lat ?? df.latitude,
          longitude: lon ?? df.longitude,
          target: df.target,
          prefixText: df.prefixText ?? '',
        }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        latitude?: number;
        longitude?: number;
        coordsKey?: string;
        gridId?: string;
        gridX?: number;
        gridY?: number;
        gridLabel?: string;
        forecastUrl?: string;
        locationLabel?: string;
        periods?: DailyForecastPeriodSummary[];
        script?: string;
        state?: WeatherAlertsStateResponse;
        error?: string;
      };
      if (!res.ok) {
        throw new Error(body.error ?? `HTTP ${res.status}`);
      }
      if (body.state) {
        setData(body.state);
      }
      if (typeof body.latitude === 'number' && typeof body.longitude === 'number') {
        setForecastLatInput(String(body.latitude));
        setForecastLonInput(String(body.longitude));
      }
      updateDailyForecast((prev) => ({
        ...prev,
        latitude: typeof body.latitude === 'number' ? body.latitude : prev.latitude,
        longitude: typeof body.longitude === 'number' ? body.longitude : prev.longitude,
        locationLabel: body.locationLabel || prev.locationLabel,
        cachedGridId: body.gridId || null,
        cachedGridX: typeof body.gridX === 'number' ? body.gridX : null,
        cachedGridY: typeof body.gridY === 'number' ? body.gridY : null,
        cachedForecastUrl: body.forecastUrl || null,
        cachedCoordsKey: body.coordsKey || null,
      }));
      setForecastPreview({
        gridLabel: body.gridLabel || `${body.gridId}/${body.gridX},${body.gridY}`,
        locationLabel: body.locationLabel || 'Forecast Location',
        forecastUrl: body.forecastUrl,
        periods: body.periods ?? [],
        script: body.script ?? '',
      });
      onNotice?.(
        `Resolved NWS Grid ${body.gridLabel} (${body.locationLabel}). Click Save Settings to cache and apply.`
      );
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'NWS grid lookup failed.');
    } finally {
      setForecastLookupBusy(false);
    }
  };

  const handleTestForecastNow = async (previewOnly: boolean) => {
    if (!draft) return;
    setForecastTestBusy(true);
    setErrorBanner(null);
    try {
      const df = draft.dailyForecast ?? FALLBACK_DAILY_FORECAST;
      const { lat, lon } = parseForecastInputs();
      const res = await authFetch('/api/weather-alerts/forecast/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          previewOnly,
          latitude: lat ?? df.latitude,
          longitude: lon ?? df.longitude,
          target: df.target,
          prefixText: df.prefixText ?? '',
          courtesyToneEnabled: df.courtesyToneEnabled,
          courtesyTone: df.courtesyTone,
          nodes: draft.targetNodes,
        }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        gridLabel?: string;
        locationLabel?: string;
        periods?: DailyForecastPeriodSummary[];
        script?: string;
        audioFilename?: string;
        durationSec?: number;
        playedNodes?: string[];
        errors?: string[];
        state?: WeatherAlertsStateResponse;
        error?: string;
      };
      if (!res.ok) {
        throw new Error(body.error ?? `HTTP ${res.status}`);
      }
      if (body.state) {
        setData(body.state);
      }
      setForecastPreview({
        gridLabel: body.gridLabel || 'NWS Grid',
        locationLabel: body.locationLabel || df.locationLabel || 'Forecast Location',
        periods: body.periods ?? [],
        script: body.script ?? '',
      });
      if (body.audioFilename) {
        await loadAudioPreviewByFilename(
          body.audioFilename,
          `Daily Forecast — ${body.locationLabel || 'Tomorrow'}`,
          body.script
        );
      }
      if (previewOnly) {
        onNotice?.(
          `Synthesized wx_daily_forecast.ulaw for ${body.locationLabel || 'tomorrow'} — playing preview in browser.`
        );
      } else {
        const nodesText = body.playedNodes?.length
          ? ` on ASL3 node(s) ${body.playedNodes.join(', ')} (${draft.playbackMode})`
          : '';
        if (body.errors && body.errors.length > 0) {
          setErrorBanner(`Forecast played with errors: ${body.errors.join('; ')}`);
        } else {
          onNotice?.(
            `Broadcast tomorrow's forecast for ${body.locationLabel || 'station'}${nodesText}.`
          );
        }
      }
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to test daily weather forecast.');
    } finally {
      setForecastTestBusy(false);
    }
  };

  const hasUnsavedChanges = useMemo(() => {
    if (!data || !draft) return false;
    return JSON.stringify(data.config) !== JSON.stringify(draft);
  }, [data, draft]);

  const loadAudioPreviewByFilename = async (
    filename: string,
    label: string,
    scriptText?: string
  ) => {
    setPreviewBusy(true);
    setErrorBanner(null);
    try {
      const res = await authFetch(`/api/weather-alerts/audio/${encodeURIComponent(filename)}`);
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error ?? `Audio preview unavailable (HTTP ${res.status})`);
      }
      const blob = await res.blob();
      if (previewObjectUrlRef.current) {
        URL.revokeObjectURL(previewObjectUrlRef.current);
      }
      const url = URL.createObjectURL(blob);
      previewObjectUrlRef.current = url;
      setPreviewAudioUrl(url);
      setPreviewLabel(label);
      setPreviewScript(scriptText ?? null);
      window.setTimeout(() => {
        audioElRef.current?.play().catch(() => {
          // Browser autoplay may require manual click
        });
      }, 60);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to load audio preview.');
    } finally {
      setPreviewBusy(false);
    }
  };

  const handleSaveConfig = async (overrideConfig?: WeatherAlertsConfig) => {
    const configToSave = overrideConfig ?? draft;
    if (!configToSave) return;
    setSaving(true);
    setErrorBanner(null);
    try {
      const res = await authFetch('/api/weather-alerts/config', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(configToSave),
      });
      const body = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        state?: WeatherAlertsStateResponse;
        error?: string;
      };
      if (!res.ok || !body.state) {
        throw new Error(body.error ?? `HTTP ${res.status}`);
      }
      dirtyRef.current = false;
      setData(body.state);
      setDraft(body.state.config);
      const savedDf = body.state.config.dailyForecast ?? FALLBACK_DAILY_FORECAST;
      setForecastLatInput(savedDf.latitude !== null && savedDf.latitude !== undefined ? String(savedDf.latitude) : '');
      setForecastLonInput(savedDf.longitude !== null && savedDf.longitude !== undefined ? String(savedDf.longitude) : '');
      onNotice?.('Weather Alerts (SkywarnPlus-NG) settings saved.');
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to save Weather Alerts settings.');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleMonitorEnabled = async () => {
    if (!draft) return;
    const next = { ...draft, enabled: !draft.enabled };
    setDraft(next);
    await handleSaveConfig(next);
  };

  const handlePollNow = async () => {
    setPolling(true);
    setErrorBanner(null);
    try {
      const res = await authFetch('/api/weather-alerts/poll', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const body = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string | null;
        state?: WeatherAlertsStateResponse;
      };
      if (!res.ok) {
        throw new Error(body.error ?? `HTTP ${res.status}`);
      }
      if (body.state) {
        setData(body.state);
        if (!dirtyRef.current) setDraft(body.state.config);
      }
      if (body.error) {
        setErrorBanner(body.error);
      } else {
        onNotice?.(
          `Polled hazard feeds: ${body.state?.activeAlerts.length ?? 0} active alert(s).`
        );
      }
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Hazard feed poll failed.');
    } finally {
      setPolling(false);
    }
  };

  const handleBroadcastOrPreview = async (opts: {
    alertId?: string;
    kind?: 'sayalert' | 'tailmessage' | 'allclear';
    previewOnly: boolean;
    label: string;
  }) => {
    if (opts.previewOnly) setPreviewBusy(true);
    else setBroadcasting(true);
    setErrorBanner(null);
    try {
      const res = await authFetch('/api/weather-alerts/broadcast-now', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          alertId: opts.alertId,
          kind: opts.kind ?? 'sayalert',
          previewOnly: opts.previewOnly,
        }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        audioFilename?: string;
        script?: string;
        playedNodes?: string[];
        errors?: string[];
        state?: WeatherAlertsStateResponse;
        error?: string;
      };
      if (!res.ok) {
        throw new Error(body.error ?? `HTTP ${res.status}`);
      }
      if (body.state) {
        setData(body.state);
      }
      if (body.audioFilename) {
        await loadAudioPreviewByFilename(body.audioFilename, opts.label, body.script);
      }
      if (!opts.previewOnly) {
        const nodesText = body.playedNodes?.length
          ? ` on ASL3 node(s) ${body.playedNodes.join(', ')}`
          : '';
        onNotice?.(`Broadcast "${opts.label}"${nodesText}.`);
      } else {
        onNotice?.(`Generated browser audio preview for "${opts.label}".`);
      }
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Weather audio action failed.');
    } finally {
      setBroadcasting(false);
      setPreviewBusy(false);
    }
  };

  const handleInjectTestAlert = async () => {
    setInjectBusy(true);
    setErrorBanner(null);
    try {
      const matchingPreset = TEST_ALERT_PRESETS.find((p) => p.event === injectEvent);
      const res = await authFetch('/api/weather-alerts/inject', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          source: injectSource,
          event: injectEvent,
          severity: injectSeverity,
          areaDesc: injectArea.trim() || undefined,
          headline: injectHeadline.trim() || undefined,
          durationMin: injectDurationMin,
          broadcastNow: injectBroadcastNow,
          ...(matchingPreset?.magnitude != null ? { magnitude: matchingPreset.magnitude } : {}),
          ...(matchingPreset?.depthKm != null ? { depthKm: matchingPreset.depthKm } : {}),
          ...(matchingPreset?.distanceMiles != null
            ? { distanceMiles: matchingPreset.distanceMiles }
            : {}),
          ...(matchingPreset?.acres != null ? { acres: matchingPreset.acres } : {}),
          ...(matchingPreset?.percentContained != null
            ? { percentContained: matchingPreset.percentContained }
            : {}),
        }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        alert?: WeatherAlertItem;
        playback?: { audioFilename?: string; playedNodes?: string[] } | null;
        state?: WeatherAlertsStateResponse;
        error?: string;
      };
      if (!res.ok || !body.state) {
        throw new Error(body.error ?? `HTTP ${res.status}`);
      }
      setData(body.state);
      setShowInjector(false);
      if (body.playback?.audioFilename) {
        await loadAudioPreviewByFilename(
          body.playback.audioFilename,
          `TEST ${injectEvent}`
        );
      }
      onNotice?.(
        `Injected test alert "${injectEvent}"${
          body.playback?.playedNodes?.length
            ? ` and transmitted on ASL3 node(s) ${body.playback.playedNodes.join(', ')}`
            : ''
        }.`
      );
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to inject test alert.');
    } finally {
      setInjectBusy(false);
    }
  };

  const handleClearInjected = async (playAllClear = false) => {
    setInjectBusy(true);
    setErrorBanner(null);
    try {
      const res = await authFetch(
        `/api/weather-alerts/inject${playAllClear ? '?allClear=true' : ''}`,
        { method: 'DELETE' }
      );
      const body = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        cleared?: number;
        state?: WeatherAlertsStateResponse;
        error?: string;
      };
      if (!res.ok || !body.state) {
        throw new Error(body.error ?? `HTTP ${res.status}`);
      }
      setData(body.state);
      onNotice?.(`Cleared ${body.cleared ?? 0} injected test alert(s).`);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to clear test alerts.');
    } finally {
      setInjectBusy(false);
    }
  };

  const handleForceRemoveAlert = async (alert: WeatherAlertItem) => {
    setDismissingAlertId(alert.id);
    setErrorBanner(null);
    try {
      const res = await authFetch('/api/weather-alerts/dismiss', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ alertId: alert.id }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        dismissedId?: string;
        remainingCount?: number;
        tailmessageAction?: 'regenerated' | 'cleared';
        state?: WeatherAlertsStateResponse;
        error?: string;
      };
      if (!res.ok || !body.state) {
        throw new Error(body.error ?? `HTTP ${res.status}`);
      }
      setData(body.state);
      setExpandedAlertIds((prev) => {
        if (!prev[alert.id]) return prev;
        const next = { ...prev };
        delete next[alert.id];
        return next;
      });
      const tailSummary =
        body.tailmessageAction === 'regenerated'
          ? 'wx_tailmessage.ulaw regenerated for remaining alerts'
          : 'wx_tailmessage.ulaw cleared';
      onNotice?.(
        `Force-removed "${alert.event}" (${tailSummary}; suppressed from future polls).`
      );
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to force-remove alert.');
    } finally {
      setDismissingAlertId(null);
    }
  };

  const handleAutoDetectZones = async () => {
    setDetectingZones(true);
    setErrorBanner(null);
    try {
      const res = await authFetch('/api/weather-alerts/zones/detect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const body = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        location?: string;
        zones?: WeatherAlertZone[];
        error?: string;
      };
      if (!res.ok || !body.zones) {
        throw new Error(body.error ?? `HTTP ${res.status}`);
      }
      updateDraft((prev) => {
        const existingCodes = new Set(prev.zones.map((z) => z.code));
        const additions = body.zones!.filter((z) => !existingCodes.has(z.code));
        return {
          ...prev,
          zones: [...prev.zones, ...additions],
        };
      });
      onNotice?.(
        `Detected ${body.zones.length} NWS zone(s) for ${body.location || 'station coordinates'}. Click Save Settings to apply.`
      );
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'NWS coordinate lookup failed.');
    } finally {
      setDetectingZones(false);
    }
  };

  const handleSearchZones = async () => {
    setSearchingZones(true);
    setErrorBanner(null);
    try {
      const params = new URLSearchParams({
        state: searchState,
        q: searchQuery.trim(),
      });
      const res = await authFetch(`/api/weather-alerts/zones/search?${params.toString()}`);
      const body = (await res.json().catch(() => ({}))) as {
        zones?: WeatherAlertZone[];
        error?: string;
      };
      if (!res.ok) {
        throw new Error(body.error ?? `HTTP ${res.status}`);
      }
      setSearchResults(body.zones ?? []);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Zone search failed.');
    } finally {
      setSearchingZones(false);
    }
  };

  const handleAddZone = (zone: WeatherAlertZone) => {
    updateDraft((prev) => {
      if (prev.zones.some((z) => z.code === zone.code)) return prev;
      return {
        ...prev,
        zones: [...prev.zones, { ...zone, enabled: true }],
      };
    });
  };

  const handleAddManualZone = () => {
    const code = manualZoneCode.trim().toUpperCase();
    if (!/^[A-Z]{2}[CZ]\d{3}$/.test(code)) {
      setErrorBanner('Enter a valid 6-character NWS UGC code (for example, CAC065 or CAZ048).');
      return;
    }
    setErrorBanner(null);
    handleAddZone({
      code,
      name: manualZoneName.trim() || code,
      state: code.slice(0, 2),
      type: code[2] === 'C' ? 'county' : 'forecast',
      enabled: true,
    });
    setManualZoneCode('');
    setManualZoneName('');
  };

  const filteredLogs = useMemo(() => {
    const logs = data?.logs ?? [];
    if (logFilter === 'all') return logs;
    return logs.filter((l) => l.kind === logFilter);
  }, [data?.logs, logFilter]);

  const availableVoicesForEngine = useMemo(() => {
    if (!data || !draft) return [];
    return data.ttsCapabilities.voices.filter((v) => v.engine === draft.ttsEngine);
  }, [data, draft]);

  if (loading && !data) {
    return (
      <div className="space-y-4">
        <div className="h-16 rounded-md border border-[#222B38] bg-[#11161D] animate-pulse" />
        <div className="h-64 rounded-md border border-[#222B38] bg-[#11161D] animate-pulse" />
      </div>
    );
  }

  const activeAlerts = data?.activeAlerts ?? [];
  const filteredActiveAlerts =
    sourceFilter === 'all'
      ? activeAlerts
      : activeAlerts.filter((a) => (a.source ?? 'nws') === sourceFilter);
  const enabledZonesCount = (draft?.zones ?? []).filter((z) => z.enabled).length;
  const activeFeedLabels = [
    enabledZonesCount > 0 ? `${enabledZonesCount} NWS` : null,
    draft?.earthquakesEnabled ? 'USGS' : null,
    draft?.wildfiresEnabled ? 'NIFC' : null,
  ].filter((x): x is string => Boolean(x));
  const configuredFeedsCount =
    enabledZonesCount + (draft?.earthquakesEnabled ? 1 : 0) + (draft?.wildfiresEnabled ? 1 : 0);
  const stationHasCoords = Boolean(
    data &&
      Number.isFinite(data.stationLatitude) &&
      Number.isFinite(data.stationLongitude) &&
      !(data.stationLatitude === 0 && data.stationLongitude === 0)
  );
  const targetNodesCount = draft?.targetNodes.length ?? 0;

  return (
    <div className="space-y-5">
      {/* Top Operational Header & Primary Controls */}
      <div className="rounded-md border border-[#222B38] bg-[#11161D]">
        <div className="flex flex-wrap items-center justify-between gap-4 px-5 py-4 border-b border-[#1E2734]">
          <div className="space-y-1">
            <div className="flex items-center gap-2.5">
              <CloudLightning className="h-4 w-4 text-[#38BDF8]" />
              <h2 className="text-sm font-semibold text-[#EEF2F6]">
                Weather &amp; Hazard Alerts (SkywarnPlus-NG)
              </h2>
              <span className="font-mono text-xs text-[#64748B]">·</span>
              <span
                className={`font-mono text-xs font-medium ${
                  draft?.enabled ? 'text-[#22C55E]' : 'text-[#94A3B8]'
                }`}
              >
                {draft?.enabled ? 'MONITORING ACTIVE' : 'MONITOR PAUSED'}
              </span>
              {data?.inQuietHours && (
                <>
                  <span className="font-mono text-xs text-[#64748B]">·</span>
                  <span className="font-mono text-xs text-[#FACC15]">QUIET HOURS</span>
                </>
              )}
            </div>
            <p className="text-xs text-[#94A3B8]">
              Live NOAA/NWS weather alerts, USGS earthquakes, and NIFC WFIGS active wildfire perimeters with automated SayAlert, SayAllClear, and Tailmessage TTS playback on AllStarLink 3.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleToggleMonitorEnabled}
              disabled={saving || data?.demoMode}
              className={`inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50 ${
                draft?.enabled
                  ? 'border-[#22C55E]/40 bg-[#0D2117] text-[#86EFAC] hover:bg-[#122D1F]'
                  : 'border-[#334155] bg-[#171F2A] text-[#CBD5E1] hover:border-[#475569] hover:text-[#EEF2F6]'
              }`}
            >
              {draft?.enabled ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
              <span>{draft?.enabled ? 'Pause Monitor' : 'Enable Monitor'}</span>
            </button>

            <button
              type="button"
              onClick={handlePollNow}
              disabled={polling || data?.demoMode}
              className="inline-flex items-center gap-1.5 rounded-md border border-[#222B38] bg-[#171F2A] px-3 py-1.5 text-xs font-medium text-[#CBD5E1] hover:border-[#38BDF8]/50 hover:text-[#EEF2F6] transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${polling ? 'animate-spin' : ''}`} />
              <span>{polling ? 'Polling Feeds...' : 'Poll Feeds Now'}</span>
            </button>

            <button
              type="button"
              onClick={() => setShowInjector((v) => !v)}
              disabled={data?.demoMode}
              className="inline-flex items-center gap-1.5 rounded-md border border-[#0284C7]/50 bg-[#0C2133] px-3 py-1.5 text-xs font-medium text-[#7DD3FC] hover:bg-[#102B42] transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
            >
              <FlaskConical className="h-3.5 w-3.5" />
              <span>Inject Test Alert</span>
            </button>
          </div>
        </div>

        {/* Tabular Operational Telemetry Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-[#1E2734] text-xs">
          <div className="px-5 py-3">
            <div className="text-[11px] text-[#64748B] uppercase tracking-wider">Active Alerts</div>
            <div className="mt-1 flex items-baseline gap-2 font-mono tabular-nums">
              <span
                className={`text-lg font-semibold ${
                  activeAlerts.length > 0
                    ? severityColorClass(activeAlerts[0].severity)
                    : 'text-[#22C55E]'
                }`}
              >
                {activeAlerts.length}
              </span>
              <span className="text-[11px] text-[#94A3B8]">
                {activeAlerts.length === 0
                  ? 'All Clear'
                  : `${activeAlerts[0].severity}${
                      (data?.injectedCount ?? 0) > 0 ? ` · ${data?.injectedCount} test` : ''
                    }`}
              </span>
            </div>
          </div>

          <div className="px-5 py-3">
            <div className="text-[11px] text-[#64748B] uppercase tracking-wider">Monitored Feeds</div>
            <div className="mt-1 flex items-baseline gap-2 font-mono tabular-nums">
              <span className="text-lg font-semibold text-[#EEF2F6]">{activeFeedLabels.length}</span>
              <span className="text-[11px] text-[#94A3B8] truncate">
                {activeFeedLabels.length > 0 ? activeFeedLabels.join(' · ') : 'None configured'}
              </span>
            </div>
          </div>

          <div className="px-5 py-3">
            <div className="text-[11px] text-[#64748B] uppercase tracking-wider">ASL3 Target Nodes</div>
            <div className="mt-1 flex items-baseline gap-2 font-mono tabular-nums">
              <span className="text-lg font-semibold text-[#EEF2F6]">{targetNodesCount}</span>
              <span className="text-[11px] text-[#94A3B8] truncate">
                {targetNodesCount > 0
                  ? `${draft?.targetNodes.slice(0, 3).join(', ')} (${draft?.playbackMode})`
                  : 'Audio preview only'}
              </span>
            </div>
          </div>

          <div className="px-5 py-3">
            <div className="text-[11px] text-[#64748B] uppercase tracking-wider">Last Feed Poll</div>
            <div className="mt-1 flex items-baseline gap-2 font-mono tabular-nums">
              <span className="text-sm font-semibold text-[#EEF2F6]">
                {formatTimeShort(data?.lastPollAt ?? null)}
              </span>
              <span
                className={`text-[11px] ${
                  data?.lastPollStatus === 'error'
                    ? 'text-[#F87171]'
                    : data?.lastPollStatus === 'ok'
                    ? 'text-[#22C55E]'
                    : 'text-[#64748B]'
                }`}
              >
                {data?.lastPollStatus === 'error'
                  ? 'Error'
                  : data?.lastPollStatus === 'ok'
                  ? `Every ${draft?.pollIntervalSec ?? 120}s`
                  : 'Idle'}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Error Banner */}
      {errorBanner && (
        <div className="flex items-start justify-between gap-3 rounded-md border border-[#DC2626]/50 bg-[#261114] px-4 py-3 text-xs text-[#FCA5A5]">
          <div className="flex items-start gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0 text-[#F87171] mt-0.5" />
            <span>{errorBanner}</span>
          </div>
          <button
            type="button"
            onClick={() => setErrorBanner(null)}
            className="text-[#FCA5A5] hover:text-white cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Unsaved Settings Bar */}
      {hasUnsavedChanges && draft && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-[#0284C7]/50 bg-[#0B1C2C] px-4 py-2.5 text-xs">
          <span className="text-[#BAE6FD]">
            You have unsaved Weather Alerts configuration changes.
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                dirtyRef.current = false;
                if (data) setDraft(data.config);
              }}
              className="rounded border border-[#334155] px-2.5 py-1 text-[#CBD5E1] hover:text-white cursor-pointer"
            >
              Discard
            </button>
            <button
              type="button"
              onClick={() => void handleSaveConfig()}
              disabled={saving || data?.demoMode}
              className="inline-flex items-center gap-1.5 rounded bg-[#0284C7] px-3 py-1 font-medium text-white hover:bg-[#0369A1] cursor-pointer disabled:opacity-50"
            >
              <Save className="h-3.5 w-3.5" />
              <span>{saving ? 'Saving...' : 'Save Settings'}</span>
            </button>
          </div>
        </div>
      )}

      {/* Browser Audio Preview Bar */}
      {previewAudioUrl && (
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-md border border-[#222B38] bg-[#0F1620] px-4 py-3">
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex items-center gap-2 text-xs font-medium text-[#EEF2F6]">
              <Volume2 className="h-3.5 w-3.5 text-[#38BDF8] shrink-0" />
              <span className="truncate">Audio Preview: {previewLabel}</span>
            </div>
            {previewScript && (
              <p className="text-[11px] text-[#94A3B8] line-clamp-2">{previewScript}</p>
            )}
          </div>
          <div className="flex items-center gap-3">
            <audio
              ref={audioElRef}
              controls
              src={previewAudioUrl}
              className="h-8 max-w-[260px]"
            />
            <button
              type="button"
              onClick={() => {
                setPreviewAudioUrl(null);
                setPreviewLabel(null);
                setPreviewScript(null);
              }}
              className="text-[#64748B] hover:text-[#EEF2F6] cursor-pointer"
              aria-label="Close audio preview"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {/* Collapsible Inject Test Alert Drawer */}
      {showInjector && (
        <div className="rounded-md border border-[#0284C7]/45 bg-[#11161D] p-5 space-y-4">
          <div className="flex items-center justify-between border-b border-[#1E2734] pb-3">
            <div className="flex items-center gap-2 text-xs font-semibold text-[#EEF2F6]">
              <FlaskConical className="h-4 w-4 text-[#38BDF8]" />
              <span>SkywarnPlus-NG Test Alert Injector</span>
            </div>
            <button
              type="button"
              onClick={() => setShowInjector(false)}
              className="text-[#94A3B8] hover:text-[#EEF2F6] cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {TEST_ALERT_PRESETS.map((preset) => (
              <button
                key={preset.event}
                type="button"
                onClick={() => {
                  setInjectSource(preset.source);
                  setInjectEvent(preset.event);
                  setInjectSeverity(preset.severity);
                  setInjectHeadline(preset.headline);
                }}
                className={`rounded border px-2.5 py-1 text-[11px] font-medium transition-colors cursor-pointer ${
                  injectEvent === preset.event
                    ? 'border-[#38BDF8] bg-[#0C2133] text-[#EEF2F6]'
                    : 'border-[#222B38] bg-[#0B0F14] text-[#94A3B8] hover:border-[#334155] hover:text-[#EEF2F6]'
                }`}
              >
                {preset.event}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 text-xs">
            <label className="space-y-1">
              <span className="text-[#94A3B8]">Feed Source</span>
              <select
                value={injectSource}
                onChange={(e) => setInjectSource(e.target.value as WeatherAlertSource)}
                className="w-full rounded border border-[#222B38] bg-[#0B0F14] px-3 py-1.5 text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
              >
                <option value="nws">NWS Weather</option>
                <option value="usgs">USGS Earthquake</option>
                <option value="nifc">NIFC Wildfire Perimeter</option>
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-[#94A3B8]">Alert Event</span>
              <input
                type="text"
                value={injectEvent}
                onChange={(e) => setInjectEvent(e.target.value)}
                className="w-full rounded border border-[#222B38] bg-[#0B0F14] px-3 py-1.5 text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[#94A3B8]">Severity</span>
              <select
                value={injectSeverity}
                onChange={(e) => setInjectSeverity(e.target.value as WeatherAlertSeverity)}
                className="w-full rounded border border-[#222B38] bg-[#0B0F14] px-3 py-1.5 text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
              >
                <option value="Extreme">Extreme</option>
                <option value="Severe">Severe</option>
                <option value="Moderate">Moderate</option>
                <option value="Minor">Minor</option>
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-[#94A3B8]">County / Area Description</span>
              <input
                type="text"
                value={injectArea}
                onChange={(e) => setInjectArea(e.target.value)}
                placeholder={draft?.zones[0]?.name || data?.stationLocation || 'Local County'}
                className="w-full rounded border border-[#222B38] bg-[#0B0F14] px-3 py-1.5 text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
              />
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 text-xs">
            <label className="sm:col-span-3 space-y-1">
              <span className="text-[#94A3B8]">Headline</span>
              <input
                type="text"
                value={injectHeadline}
                onChange={(e) => setInjectHeadline(e.target.value)}
                className="w-full rounded border border-[#222B38] bg-[#0B0F14] px-3 py-1.5 text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[#94A3B8]">Duration (minutes)</span>
              <input
                type="number"
                min={2}
                max={240}
                value={injectDurationMin}
                onChange={(e) => setInjectDurationMin(Number(e.target.value) || 30)}
                className="w-full rounded border border-[#222B38] bg-[#0B0F14] px-3 py-1.5 font-mono text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
              />
            </label>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <label className="inline-flex items-center gap-2 text-xs text-[#CBD5E1] cursor-pointer">
              <input
                type="checkbox"
                checked={injectBroadcastNow}
                onChange={(e) => setInjectBroadcastNow(e.target.checked)}
                className="h-3.5 w-3.5 accent-[#0284C7]"
              />
              <span>
                Transmit immediately on selected ASL3 node(s) ({targetNodesCount} selected)
              </span>
            </label>

            <button
              type="button"
              onClick={handleInjectTestAlert}
              disabled={injectBusy || !injectEvent.trim()}
              className="inline-flex items-center gap-1.5 rounded-md bg-[#0284C7] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[#0369A1] cursor-pointer disabled:opacity-50"
            >
              <FlaskConical className="h-3.5 w-3.5" />
              <span>{injectBusy ? 'Injecting...' : 'Inject Test Alert'}</span>
            </button>
          </div>
        </div>
      )}

      {/* Sub-Navigation Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#222B38]">
        <div role="tablist" aria-label="Weather Alerts Sections" className="flex flex-wrap items-center gap-1">
          {[
            { id: 'alerts' as WeatherSubTab, label: `Active Alerts (${activeAlerts.length})`, icon: CloudLightning },
            { id: 'zones' as WeatherSubTab, label: `Feeds, Zones & Filters (${configuredFeedsCount})`, icon: MapPin },
            { id: 'audio' as WeatherSubTab, label: 'Voice, Tailmessage & ASL3', icon: Megaphone },
            { id: 'logs' as WeatherSubTab, label: 'Broadcast Log', icon: History },
          ].map((tab) => {
            const Icon = tab.icon;
            const active = subTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setSubTab(tab.id)}
                className={`inline-flex items-center gap-2 border-b-2 px-4 py-2.5 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer -mb-px ${
                  active
                    ? 'border-[#38BDF8] bg-[#11161D] text-[#EEF2F6]'
                    : 'border-transparent text-[#94A3B8] hover:border-[#334155] hover:text-[#EEF2F6]'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-2 pb-1.5">
          {(data?.injectedCount ?? 0) > 0 && (
            <button
              type="button"
              onClick={() => void handleClearInjected(false)}
              disabled={injectBusy || data?.demoMode}
              className="inline-flex items-center gap-1.5 rounded border border-[#334155] bg-[#171F2A] px-2.5 py-1 text-[11px] font-medium text-[#CBD5E1] hover:border-[#DC2626]/60 hover:text-[#FCA5A5] cursor-pointer disabled:opacity-50"
            >
              <Trash2 className="h-3 w-3" />
              <span>Clear Test Alerts ({data?.injectedCount})</span>
            </button>
          )}
          {activeAlerts.length > 0 && (
            <button
              type="button"
              onClick={() =>
                void handleBroadcastOrPreview({
                  kind: 'sayalert',
                  previewOnly: false,
                  label: `${activeAlerts.length} Active Alert(s)`,
                })
              }
              disabled={broadcasting || data?.demoMode || targetNodesCount === 0}
              className="inline-flex items-center gap-1.5 rounded border border-[#EA580C]/50 bg-[#26140D] px-2.5 py-1 text-[11px] font-medium text-[#FDBA74] hover:bg-[#331B11] cursor-pointer disabled:opacity-50"
            >
              <Radio className="h-3 w-3" />
              <span>{broadcasting ? 'Transmitting...' : 'Broadcast Active on ASL3'}</span>
            </button>
          )}
        </div>
      </div>

      {/* ==================================================================== */}
      {/* TAB 1: ACTIVE WEATHER & HAZARD ALERTS                                */}
      {/* ==================================================================== */}
      {subTab === 'alerts' && (
        <div className="space-y-4">
          {/* Feed Filter Strip when alerts exist */}
          {activeAlerts.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5 font-mono text-[11px]">
                {(
                  [
                    { id: 'all', label: `All (${activeAlerts.length})` },
                    { id: 'nws', label: `NWS (${data?.sourceCounts?.nws ?? 0})` },
                    { id: 'usgs', label: `USGS Quakes (${data?.sourceCounts?.usgs ?? 0})` },
                    { id: 'nifc', label: `NIFC Fires (${data?.sourceCounts?.nifc ?? 0})` },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setSourceFilter(item.id)}
                    className={`rounded border px-2.5 py-1 transition-colors cursor-pointer ${
                      sourceFilter === item.id
                        ? 'border-[#38BDF8] bg-[#0C2133] text-[#EEF2F6]'
                        : 'border-[#222B38] bg-[#11161D] text-[#94A3B8] hover:text-[#EEF2F6]'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {activeAlerts.length === 0 ? (
            <div className="rounded-md border border-[#222B38] bg-[#11161D] px-6 py-10 text-center space-y-3">
              <CheckCircle2 className="mx-auto h-7 w-7 text-[#22C55E]" />
              <div className="text-sm font-semibold text-[#EEF2F6]">
                All Clear — No Active Weather, Earthquake, or Wildfire Alerts
              </div>
              <p className="mx-auto max-w-lg text-xs text-[#94A3B8]">
                {activeFeedLabels.length === 0
                  ? 'No hazard feeds are enabled yet. Open Feeds, Zones & Filters to configure NOAA/NWS zones, USGS Earthquake magnitude/distance limits, or NIFC WFIGS active wildfire perimeters.'
                  : `Monitoring ${activeFeedLabels.join(' · ')}. Matching alerts will appear here and trigger automatic SayAlert playback on your selected ASL3 nodes.`}
              </p>
              <div className="flex flex-wrap items-center justify-center gap-2 pt-2">
                {activeFeedLabels.length === 0 ? (
                  <button
                    type="button"
                    onClick={() => setSubTab('zones')}
                    className="inline-flex items-center gap-1.5 rounded-md bg-[#0284C7] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[#0369A1] cursor-pointer"
                  >
                    <MapPin className="h-3.5 w-3.5" />
                    <span>Configure Hazard Feeds</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={handlePollNow}
                    disabled={polling || data?.demoMode}
                    className="inline-flex items-center gap-1.5 rounded-md border border-[#334155] bg-[#171F2A] px-3.5 py-1.5 text-xs font-medium text-[#EEF2F6] hover:border-[#38BDF8]/50 cursor-pointer disabled:opacity-50"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${polling ? 'animate-spin' : ''}`} />
                    <span>Poll Feeds Now</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setShowInjector(true)}
                  disabled={data?.demoMode}
                  className="inline-flex items-center gap-1.5 rounded-md border border-[#0284C7]/50 bg-[#0C2133] px-3.5 py-1.5 text-xs font-medium text-[#7DD3FC] hover:bg-[#102B42] cursor-pointer disabled:opacity-50"
                >
                  <FlaskConical className="h-3.5 w-3.5" />
                  <span>Inject Test Alert</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    void handleBroadcastOrPreview({
                      kind: 'sayalert',
                      previewOnly: true,
                      label: 'Sample Weather Alert Voice Preview',
                    })
                  }
                  disabled={previewBusy || data?.demoMode}
                  className="inline-flex items-center gap-1.5 rounded-md border border-[#222B38] bg-[#0B0F14] px-3.5 py-1.5 text-xs font-medium text-[#CBD5E1] hover:border-[#334155] hover:text-[#EEF2F6] cursor-pointer disabled:opacity-50"
                >
                  <Headphones className="h-3.5 w-3.5" />
                  <span>Audition Sample Voice</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              {filteredActiveAlerts.map((alert) => {
                const expanded = Boolean(expandedAlertIds[alert.id]);
                const srcTag = sourceTagLabel(alert.source);
                return (
                  <div
                    key={alert.id}
                    className={`rounded-md border p-4 transition-colors ${severityBorderClass(
                      alert.severity
                    )}`}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="space-y-1 min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          <span className={`font-mono text-[11px] font-semibold ${srcTag.colorClass}`}>
                            {srcTag.label}
                          </span>
                          <span className="text-[#475569]">·</span>
                          <span
                            className={`font-mono font-semibold uppercase tracking-wide ${severityColorClass(
                              alert.severity
                            )}`}
                          >
                            {alert.severity}
                          </span>
                          <span className="text-[#475569]">·</span>
                          <span className="text-sm font-semibold text-[#EEF2F6]">
                            {alert.event}
                          </span>
                          {alert.injected && (
                            <>
                              <span className="text-[#475569]">·</span>
                              <span className="font-mono text-[11px] font-semibold text-[#38BDF8]">
                                INJECTED TEST
                              </span>
                            </>
                          )}
                        </div>

                        <div className="text-xs text-[#CBD5E1]">
                          {alert.headline || alert.areaDesc}
                        </div>

                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-[11px] text-[#94A3B8] tabular-nums">
                          <span>{alert.areaDesc}</span>
                          {alert.source === 'usgs' && (
                            <>
                              {typeof alert.magnitude === 'number' && (
                                <>
                                  <span>·</span>
                                  <span className="text-[#FACC15]">M{alert.magnitude.toFixed(1)}</span>
                                </>
                              )}
                              {typeof alert.distanceMiles === 'number' && (
                                <>
                                  <span>·</span>
                                  <span>{alert.distanceMiles.toFixed(1)} mi away</span>
                                </>
                              )}
                              {typeof alert.depthKm === 'number' && (
                                <>
                                  <span>·</span>
                                  <span>Depth {alert.depthKm.toFixed(1)} km</span>
                                </>
                              )}
                            </>
                          )}
                          {alert.source === 'nifc' && (
                            <>
                              {typeof alert.acres === 'number' && (
                                <>
                                  <span>·</span>
                                  <span className="text-[#FB923C]">
                                    {Math.round(alert.acres).toLocaleString()} acres
                                  </span>
                                </>
                              )}
                              {typeof alert.percentContained === 'number' && (
                                <>
                                  <span>·</span>
                                  <span>{alert.percentContained}% contained</span>
                                </>
                              )}
                              {typeof alert.distanceMiles === 'number' && (
                                <>
                                  <span>·</span>
                                  <span>{alert.distanceMiles.toFixed(1)} mi away</span>
                                </>
                              )}
                            </>
                          )}
                          <span>·</span>
                          <span>
                            {alert.source === 'nifc' && !alert.expires
                              ? 'Active perimeter'
                              : formatExpiryRemaining(alert.expires)}
                          </span>
                          <span>·</span>
                          <span>{alert.senderName}</span>
                          {(() => {
                            const sent = alert.broadcastCount ?? 0;
                            const maxSend = draft?.maxBroadcastsPerAlert ?? 5;
                            const limitReached = maxSend > 0 && sent >= maxSend;
                            if (sent > 0) {
                              return (
                                <>
                                  <span>·</span>
                                  <span className={limitReached ? 'text-[#94A3B8]' : 'text-[#86EFAC]'}>
                                    Sent {maxSend > 0 ? `${sent}/${maxSend}` : sent}
                                    {limitReached ? ' (limit reached)' : ''}
                                  </span>
                                  {alert.lastAnnouncedAt && (
                                    <>
                                      <span>·</span>
                                      <span className="text-[#86EFAC]">
                                        Last {formatTimeShort(alert.lastAnnouncedAt)}
                                      </span>
                                    </>
                                  )}
                                </>
                              );
                            }
                            if (alert.lastAnnouncedAt) {
                              return (
                                <>
                                  <span>·</span>
                                  <span className="text-[#86EFAC]">
                                    Announced {formatTimeShort(alert.lastAnnouncedAt)}
                                  </span>
                                </>
                              );
                            }
                            return null;
                          })()}
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() =>
                            void handleBroadcastOrPreview({
                              alertId: alert.id,
                              kind: 'sayalert',
                              previewOnly: true,
                              label: alert.event,
                            })
                          }
                          disabled={previewBusy || data?.demoMode}
                          className="inline-flex items-center gap-1 rounded border border-[#334155] bg-[#0B0F14] px-2.5 py-1.5 text-[11px] font-medium text-[#CBD5E1] hover:border-[#38BDF8]/50 hover:text-[#EEF2F6] cursor-pointer disabled:opacity-50"
                        >
                          <Headphones className="h-3 w-3" />
                          <span>Preview</span>
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            void handleBroadcastOrPreview({
                              alertId: alert.id,
                              kind: 'sayalert',
                              previewOnly: false,
                              label: alert.event,
                            })
                          }
                          disabled={broadcasting || data?.demoMode || targetNodesCount === 0}
                          className="inline-flex items-center gap-1 rounded border border-[#0284C7]/50 bg-[#0C2133] px-2.5 py-1.5 text-[11px] font-medium text-[#7DD3FC] hover:bg-[#102B42] cursor-pointer disabled:opacity-50"
                        >
                          <Radio className="h-3 w-3" />
                          <span>Play on ASL3</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleForceRemoveAlert(alert)}
                          disabled={dismissingAlertId !== null || data?.demoMode}
                          title="Immediately remove alert, update or clear wx_tailmessage.ulaw, and suppress re-announcement on future NWS polls"
                          className="inline-flex items-center gap-1 rounded border border-[#5B212A] bg-[#2A1519] px-2.5 py-1.5 text-[11px] font-medium text-[#FCA5A5] hover:bg-[#3A1C22] hover:border-[#EF4444]/60 cursor-pointer disabled:opacity-50"
                        >
                          <Trash2 className="h-3 w-3" />
                          <span>{dismissingAlertId === alert.id ? 'Removing…' : 'Force Remove'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedAlertIds((prev) => ({
                              ...prev,
                              [alert.id]: !prev[alert.id],
                            }))
                          }
                          className="inline-flex items-center rounded border border-[#222B38] bg-[#0B0F14] p-1.5 text-[#94A3B8] hover:text-[#EEF2F6] cursor-pointer"
                          aria-label={expanded ? 'Collapse alert details' : 'Expand alert details'}
                        >
                          {expanded ? (
                            <ChevronUp className="h-3.5 w-3.5" />
                          ) : (
                            <ChevronDown className="h-3.5 w-3.5" />
                          )}
                        </button>
                      </div>
                    </div>

                    {expanded && (
                      <div className="mt-3 pt-3 border-t border-[#222B38]/80 space-y-2.5 text-xs">
                        {alert.description && (
                          <div>
                            <div className="text-[11px] font-medium uppercase tracking-wider text-[#64748B] mb-1">
                              NWS Description
                            </div>
                            <pre className="whitespace-pre-wrap font-sans text-xs text-[#CBD5E1] leading-relaxed">
                              {alert.description}
                            </pre>
                          </div>
                        )}
                        {alert.instruction && (
                          <div>
                            <div className="text-[11px] font-medium uppercase tracking-wider text-[#FACC15] mb-1">
                              Precautionary / Preparedness Actions
                            </div>
                            <p className="text-xs text-[#E2E8F0] leading-relaxed">
                              {alert.instruction}
                            </p>
                          </div>
                        )}
                        <div className="flex flex-wrap gap-x-4 gap-y-1 font-mono text-[11px] text-[#64748B]">
                          <span>Urgency: {alert.urgency}</span>
                          <span>Certainty: {alert.certainty}</span>
                          {alert.affectedZones.length > 0 && (
                            <span>UGC: {alert.affectedZones.join(', ')}</span>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ==================================================================== */}
      {/* TAB 2: MONITORED ZONES & FILTERING                                   */}
      {/* ==================================================================== */}
      {subTab === 'zones' && draft && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Left 7 cols: Monitored Zones + NWS Lookup */}
          <div className="lg:col-span-7 space-y-5">
            <div className="rounded-md border border-[#222B38] bg-[#11161D] p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#1E2734] pb-3">
                <div>
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-[#EEF2F6]">
                    Monitored NWS County &amp; Forecast Zones (UGC)
                  </h3>
                  <p className="mt-0.5 text-[11px] text-[#94A3B8]">
                    Add your County (<code className="font-mono text-[#CBD5E1]">CAC065</code>) and Public Forecast Zone (<code className="font-mono text-[#CBD5E1]">CAZ048</code>) for complete NOAA coverage.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleAutoDetectZones}
                  disabled={detectingZones || data?.demoMode}
                  className="inline-flex items-center gap-1.5 rounded-md border border-[#0284C7]/50 bg-[#0C2133] px-3 py-1.5 text-xs font-medium text-[#7DD3FC] hover:bg-[#102B42] whitespace-nowrap cursor-pointer disabled:opacity-50"
                >
                  <Compass className={`h-3.5 w-3.5 ${detectingZones ? 'animate-spin' : ''}`} />
                  <span>{detectingZones ? 'Detecting...' : 'Auto-Detect from Station Lat/Lon'}</span>
                </button>
              </div>

              {draft.zones.length === 0 ? (
                <div className="rounded border border-dashed border-[#2A3544] bg-[#0B0F14] px-4 py-6 text-center text-xs text-[#94A3B8]">
                  No zones configured yet. Click <span className="text-[#EEF2F6]">Auto-Detect</span> above (using Station coordinates{' '}
                  <span className="font-mono text-[#CBD5E1]">
                    {data?.stationLatitude?.toFixed(3) ?? '0.000'}, {data?.stationLongitude?.toFixed(3) ?? '0.000'}
                  </span>
                  ) or search by state below.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-[#1E2734] text-[11px] uppercase tracking-wider text-[#64748B]">
                        <th className="py-2 pr-3 font-medium">Active</th>
                        <th className="py-2 pr-3 font-medium">UGC Code</th>
                        <th className="py-2 pr-3 font-medium">Area Name</th>
                        <th className="py-2 pr-3 font-medium">Type</th>
                        <th className="py-2 text-right font-medium">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#1E2734]">
                      {draft.zones.map((zone) => (
                        <tr key={zone.code} className="hover:bg-[#151C25]">
                          <td className="py-2.5 pr-3">
                            <input
                              type="checkbox"
                              checked={zone.enabled}
                              onChange={(e) =>
                                updateDraft((prev) => ({
                                  ...prev,
                                  zones: prev.zones.map((z) =>
                                    z.code === zone.code ? { ...z, enabled: e.target.checked } : z
                                  ),
                                }))
                              }
                              className="h-3.5 w-3.5 accent-[#0284C7] cursor-pointer"
                            />
                          </td>
                          <td className="py-2.5 pr-3 font-mono font-medium text-[#38BDF8]">
                            {zone.code}
                          </td>
                          <td className="py-2.5 pr-3 text-[#EEF2F6]">
                            {zone.name}{' '}
                            <span className="font-mono text-[11px] text-[#64748B]">
                              ({zone.state})
                            </span>
                          </td>
                          <td className="py-2.5 pr-3 font-mono text-[11px] uppercase text-[#94A3B8]">
                            {zone.type}
                          </td>
                          <td className="py-2.5 text-right">
                            <button
                              type="button"
                              onClick={() =>
                                updateDraft((prev) => ({
                                  ...prev,
                                  zones: prev.zones.filter((z) => z.code !== zone.code),
                                }))
                              }
                              className="text-[#64748B] hover:text-[#F87171] cursor-pointer"
                              aria-label={`Remove ${zone.code}`}
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {/* Live NWS State/County Search */}
              <div className="pt-3 border-t border-[#1E2734] space-y-3">
                <div className="text-[11px] font-medium uppercase tracking-wider text-[#94A3B8]">
                  Lookup NWS Zones by State
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={searchState}
                    onChange={(e) => setSearchState(e.target.value)}
                    className="rounded border border-[#222B38] bg-[#0B0F14] px-2.5 py-1.5 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                  >
                    {US_STATES.map((st) => (
                      <option key={st} value={st}>
                        {st}
                      </option>
                    ))}
                  </select>
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') void handleSearchZones();
                    }}
                    placeholder="County or zone name (e.g. Riverside, Orange)..."
                    className="flex-1 min-w-[180px] rounded border border-[#222B38] bg-[#0B0F14] px-3 py-1.5 text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={handleSearchZones}
                    disabled={searchingZones}
                    className="inline-flex items-center gap-1.5 rounded border border-[#334155] bg-[#171F2A] px-3 py-1.5 text-xs font-medium text-[#EEF2F6] hover:border-[#38BDF8]/50 cursor-pointer disabled:opacity-50"
                  >
                    <Search className="h-3.5 w-3.5" />
                    <span>{searchingZones ? 'Searching...' : 'Search NWS'}</span>
                  </button>
                </div>

                {searchResults.length > 0 && (
                  <div className="max-h-52 overflow-y-auto rounded border border-[#222B38] bg-[#0B0F14] divide-y divide-[#1E2734]">
                    {searchResults.map((z) => {
                      const alreadyAdded = draft.zones.some((ex) => ex.code === z.code);
                      return (
                        <div
                          key={z.code}
                          className="flex items-center justify-between gap-3 px-3 py-2 text-xs"
                        >
                          <div className="min-w-0">
                            <span className="font-mono font-medium text-[#38BDF8]">{z.code}</span>
                            <span className="mx-2 text-[#475569]">·</span>
                            <span className="text-[#EEF2F6]">{z.name}</span>
                            <span className="ml-2 font-mono text-[10px] uppercase text-[#64748B]">
                              {z.type}
                            </span>
                          </div>
                          <button
                            type="button"
                            disabled={alreadyAdded}
                            onClick={() => handleAddZone(z)}
                            className="shrink-0 rounded border border-[#334155] bg-[#171F2A] px-2 py-0.5 text-[11px] font-medium text-[#CBD5E1] hover:border-[#38BDF8] hover:text-white disabled:opacity-40 cursor-pointer"
                          >
                            {alreadyAdded ? 'Added' : 'Add'}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* Manual UGC Entry */}
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <input
                    type="text"
                    value={manualZoneCode}
                    onChange={(e) => setManualZoneCode(e.target.value.toUpperCase())}
                    placeholder="Manual UGC (e.g. CAC065)"
                    maxLength={6}
                    className="w-40 rounded border border-[#222B38] bg-[#0B0F14] px-3 py-1.5 font-mono text-xs uppercase text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                  />
                  <input
                    type="text"
                    value={manualZoneName}
                    onChange={(e) => setManualZoneName(e.target.value)}
                    placeholder="Label (optional)"
                    className="flex-1 min-w-[140px] rounded border border-[#222B38] bg-[#0B0F14] px-3 py-1.5 text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={handleAddManualZone}
                    className="inline-flex items-center gap-1 rounded border border-[#334155] bg-[#171F2A] px-3 py-1.5 text-xs font-medium text-[#CBD5E1] hover:border-[#38BDF8]/50 hover:text-white cursor-pointer"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>Add UGC</span>
                  </button>
                </div>
              </div>
            </div>

            {/* USGS Earthquakes Configuration Card */}
            <div className="rounded-md border border-[#222B38] bg-[#11161D] p-5 space-y-4 text-xs">
              <div className="flex items-start justify-between gap-3 border-b border-[#1E2734] pb-3">
                <div className="space-y-0.5">
                  <div className="flex items-center gap-2">
                    <Activity className="h-3.5 w-3.5 text-[#FACC15]" />
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-[#EEF2F6]">
                      USGS Earthquakes (Magnitude &amp; Distance Limits)
                    </h3>
                  </div>
                  <p className="text-[11px] text-[#94A3B8]">
                    Alerts on live USGS seismic events above your magnitude threshold and within radius of your Station ID coordinates.
                  </p>
                </div>
                <label className="inline-flex items-center gap-2 shrink-0 cursor-pointer">
                  <span className="font-mono text-[11px] text-[#94A3B8]">
                    {draft.earthquakesEnabled ? 'ON' : 'OFF'}
                  </span>
                  <input
                    type="checkbox"
                    checked={draft.earthquakesEnabled}
                    onChange={(e) =>
                      updateDraft((prev) => ({ ...prev, earthquakesEnabled: e.target.checked }))
                    }
                    className="h-4 w-4 accent-[#0284C7]"
                  />
                </label>
              </div>

              {!stationHasCoords && (
                <div className="rounded border border-[#CA8A04]/40 bg-[#18160F] px-3 py-2 text-[11px] text-[#FDE047]">
                  Station Latitude &amp; Longitude are currently unset (0.000, 0.000). Set your coordinates under Advanced → Station ID so USGS radius filtering can locate nearby quakes.
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <label className="space-y-1">
                  <span className="text-[#94A3B8]">Min Magnitude (1.0–9.0)</span>
                  <input
                    type="number"
                    min={1.0}
                    max={9.0}
                    step={0.1}
                    value={draft.earthquakeMinMagnitude}
                    onChange={(e) => {
                      const val = Number.parseFloat(e.target.value);
                      updateDraft((prev) => ({
                        ...prev,
                        earthquakeMinMagnitude: Number.isNaN(val)
                          ? 3.5
                          : Math.round(Math.max(1.0, Math.min(9.0, val)) * 10) / 10,
                      }));
                    }}
                    className="w-full rounded border border-[#222B38] bg-[#0B0F14] px-3 py-1.5 font-mono tabular-nums text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                  />
                </label>

                <label className="space-y-1">
                  <span className="text-[#94A3B8]">Max Distance (miles)</span>
                  <input
                    type="number"
                    min={5}
                    max={500}
                    step={5}
                    value={draft.earthquakeMaxRadiusMiles}
                    onChange={(e) => {
                      const val = Number.parseInt(e.target.value, 10);
                      updateDraft((prev) => ({
                        ...prev,
                        earthquakeMaxRadiusMiles: Number.isNaN(val)
                          ? 100
                          : Math.max(5, Math.min(500, val)),
                      }));
                    }}
                    className="w-full rounded border border-[#222B38] bg-[#0B0F14] px-3 py-1.5 font-mono tabular-nums text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                  />
                </label>

                <label className="space-y-1">
                  <span className="text-[#94A3B8]">Lookback Window (hrs)</span>
                  <input
                    type="number"
                    min={1}
                    max={72}
                    value={draft.earthquakeLookbackHours}
                    onChange={(e) => {
                      const val = Number.parseInt(e.target.value, 10);
                      updateDraft((prev) => ({
                        ...prev,
                        earthquakeLookbackHours: Number.isNaN(val)
                          ? 6
                          : Math.max(1, Math.min(72, val)),
                      }));
                    }}
                    className="w-full rounded border border-[#222B38] bg-[#0B0F14] px-3 py-1.5 font-mono tabular-nums text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                  />
                </label>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                <div className="flex flex-wrap items-center gap-1.5">
                  {[
                    { label: 'M3.5+ · 100 mi', mag: 3.5, mi: 100 },
                    { label: 'M4.5+ · 150 mi', mag: 4.5, mi: 150 },
                    { label: 'M5.0+ · 250 mi', mag: 5.0, mi: 250 },
                  ].map((p) => (
                    <button
                      key={p.label}
                      type="button"
                      onClick={() =>
                        updateDraft((prev) => ({
                          ...prev,
                          earthquakesEnabled: true,
                          earthquakeMinMagnitude: p.mag,
                          earthquakeMaxRadiusMiles: p.mi,
                        }))
                      }
                      className={`rounded border px-2 py-0.5 font-mono text-[11px] cursor-pointer ${
                        draft.earthquakeMinMagnitude === p.mag &&
                        draft.earthquakeMaxRadiusMiles === p.mi
                          ? 'border-[#FACC15]/70 bg-[#18160F] text-[#FDE047]'
                          : 'border-[#222B38] bg-[#0B0F14] text-[#94A3B8] hover:text-[#EEF2F6]'
                      }`}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
                <span className="font-mono text-[11px] text-[#64748B] tabular-nums">
                  Anchor: {data?.stationLatitude?.toFixed(3) ?? '0.000'},{' '}
                  {data?.stationLongitude?.toFixed(3) ?? '0.000'}
                </span>
              </div>
            </div>

            {/* NIFC WFIGS Active Wildfire Perimeters Configuration Card */}
            <div className="rounded-md border border-[#222B38] bg-[#11161D] p-5 space-y-4 text-xs">
              <div className="flex items-start justify-between gap-3 border-b border-[#1E2734] pb-3">
                <div className="space-y-0.5">
                  <div className="flex items-center gap-2">
                    <Flame className="h-3.5 w-3.5 text-[#FB923C]" />
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-[#EEF2F6]">
                      NIFC WFIGS Wildfire Incidents (Active Fire Perimeters)
                    </h3>
                  </div>
                  <p className="text-[11px] text-[#94A3B8]">
                    Tracks verified active wildland fire perimeters from NIFC WFIGS — distinct from NWS Red Flag weather warnings.
                  </p>
                </div>
                <label className="inline-flex items-center gap-2 shrink-0 cursor-pointer">
                  <span className="font-mono text-[11px] text-[#94A3B8]">
                    {draft.wildfiresEnabled ? 'ON' : 'OFF'}
                  </span>
                  <input
                    type="checkbox"
                    checked={draft.wildfiresEnabled}
                    onChange={(e) =>
                      updateDraft((prev) => ({ ...prev, wildfiresEnabled: e.target.checked }))
                    }
                    className="h-4 w-4 accent-[#0284C7]"
                  />
                </label>
              </div>

              {!stationHasCoords && (
                <div className="rounded border border-[#CA8A04]/40 bg-[#18160F] px-3 py-2 text-[11px] text-[#FDE047]">
                  Station Latitude &amp; Longitude are currently unset (0.000, 0.000). Set your coordinates under Advanced → Station ID so NIFC WFIGS radius filtering can locate nearby fire perimeters.
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <label className="space-y-1">
                  <span className="text-[#94A3B8]">Max Distance (miles)</span>
                  <input
                    type="number"
                    min={5}
                    max={500}
                    step={5}
                    value={draft.wildfireMaxRadiusMiles}
                    onChange={(e) => {
                      const val = Number.parseInt(e.target.value, 10);
                      updateDraft((prev) => ({
                        ...prev,
                        wildfireMaxRadiusMiles: Number.isNaN(val)
                          ? 50
                          : Math.max(5, Math.min(500, val)),
                      }));
                    }}
                    className="w-full rounded border border-[#222B38] bg-[#0B0F14] px-3 py-1.5 font-mono tabular-nums text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                  />
                </label>

                <label className="space-y-1">
                  <span className="text-[#94A3B8]">Min Fire Size (acres)</span>
                  <input
                    type="number"
                    min={0}
                    max={50000}
                    step={10}
                    value={draft.wildfireMinAcres}
                    onChange={(e) => {
                      const val = Number.parseInt(e.target.value, 10);
                      updateDraft((prev) => ({
                        ...prev,
                        wildfireMinAcres: Number.isNaN(val)
                          ? 0
                          : Math.max(0, Math.min(50000, val)),
                      }));
                    }}
                    className="w-full rounded border border-[#222B38] bg-[#0B0F14] px-3 py-1.5 font-mono tabular-nums text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                  />
                </label>

                <label className="space-y-1">
                  <span className="text-[#94A3B8]">Max Containment (%)</span>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    step={5}
                    value={draft.wildfireMaxContainmentPct}
                    onChange={(e) => {
                      const val = Number.parseInt(e.target.value, 10);
                      updateDraft((prev) => ({
                        ...prev,
                        wildfireMaxContainmentPct: Number.isNaN(val)
                          ? 95
                          : Math.max(0, Math.min(100, val)),
                      }));
                    }}
                    className="w-full rounded border border-[#222B38] bg-[#0B0F14] px-3 py-1.5 font-mono tabular-nums text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                  />
                </label>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-0.5">
                <div className="flex flex-wrap items-center gap-1.5">
                  {[
                    { label: '25 mi · 10+ ac', mi: 25, ac: 10 },
                    { label: '50 mi · 10+ ac', mi: 50, ac: 10 },
                    { label: '100 mi · 100+ ac', mi: 100, ac: 100 },
                  ].map((p) => (
                    <button
                      key={p.label}
                      type="button"
                      onClick={() =>
                        updateDraft((prev) => ({
                          ...prev,
                          wildfiresEnabled: true,
                          wildfireMaxRadiusMiles: p.mi,
                          wildfireMinAcres: p.ac,
                        }))
                      }
                      className={`rounded border px-2 py-0.5 font-mono text-[11px] cursor-pointer ${
                        draft.wildfireMaxRadiusMiles === p.mi && draft.wildfireMinAcres === p.ac
                          ? 'border-[#FB923C]/70 bg-[#1A130F] text-[#FDBA74]'
                          : 'border-[#222B38] bg-[#0B0F14] text-[#94A3B8] hover:text-[#EEF2F6]'
                      }`}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>

                <div className="flex flex-wrap items-center gap-3">
                  <label className="inline-flex items-center gap-2 text-[11px] text-[#CBD5E1] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={draft.wildfireIncludePrescribed}
                      onChange={(e) =>
                        updateDraft((prev) => ({
                          ...prev,
                          wildfireIncludePrescribed: e.target.checked,
                        }))
                      }
                      className="h-3.5 w-3.5 accent-[#0284C7]"
                    />
                    <span>Include Prescribed Burns (RX)</span>
                  </label>
                  <span className="font-mono text-[11px] text-[#64748B] tabular-nums">
                    Anchor: {data?.stationLatitude?.toFixed(3) ?? '0.000'},{' '}
                    {data?.stationLongitude?.toFixed(3) ?? '0.000'}
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* Right 5 cols: Filtering, Quiet Hours & Event Lists */}
          <div className="lg:col-span-5 space-y-5">
            <div className="rounded-md border border-[#222B38] bg-[#11161D] p-5 space-y-4 text-xs">
              <div className="flex items-center gap-2 border-b border-[#1E2734] pb-3 text-xs font-semibold uppercase tracking-wider text-[#EEF2F6]">
                <SlidersHorizontal className="h-3.5 w-3.5 text-[#38BDF8]" />
                <span>Polling &amp; Severity Thresholds</span>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <label className="space-y-1">
                  <span className="text-[#94A3B8]">Poll Interval (sec)</span>
                  <input
                    type="number"
                    min={60}
                    max={600}
                    step={30}
                    value={draft.pollIntervalSec}
                    onChange={(e) =>
                      updateDraft((prev) => ({
                        ...prev,
                        pollIntervalSec: Math.max(60, Math.min(600, Number(e.target.value) || 120)),
                      }))
                    }
                    className="w-full rounded border border-[#222B38] bg-[#0B0F14] px-3 py-1.5 font-mono text-[#EEF2F6]"
                  />
                </label>

                <label className="space-y-1">
                  <span className="text-[#94A3B8]">Minimum Severity</span>
                  <select
                    value={draft.minSeverity}
                    onChange={(e) =>
                      updateDraft((prev) => ({
                        ...prev,
                        minSeverity: e.target.value as WeatherAlertSeverity,
                      }))
                    }
                    className="w-full rounded border border-[#222B38] bg-[#0B0F14] px-3 py-1.5 text-[#EEF2F6]"
                  >
                    <option value="Minor">Minor &amp; Above</option>
                    <option value="Moderate">Moderate &amp; Above</option>
                    <option value="Severe">Severe &amp; Extreme</option>
                    <option value="Extreme">Extreme Only</option>
                  </select>
                </label>
              </div>

              <label className="block space-y-1">
                <span className="text-[#94A3B8]">Max Simultaneous Active Alerts (1–15)</span>
                <input
                  type="number"
                  min={1}
                  max={15}
                  value={draft.maxAlerts}
                  onChange={(e) =>
                    updateDraft((prev) => ({
                      ...prev,
                      maxAlerts: Math.max(1, Math.min(15, Number(e.target.value) || 5)),
                    }))
                  }
                  className="w-full rounded border border-[#222B38] bg-[#0B0F14] px-3 py-1.5 font-mono text-[#EEF2F6]"
                />
              </label>

              {/* Public Dashboard Visibility */}
              <div className="pt-3 border-t border-[#1E2734]">
                <label className="flex items-start justify-between gap-3 cursor-pointer">
                  <div>
                    <div className="font-medium text-[#EEF2F6]">Show active alerts on Public Dashboard</div>
                    <div className="text-[11px] text-[#64748B]">
                      Displays active NWS weather, USGS earthquake, and NIFC wildfire alerts from the last 24 hours on your public live dashboard.
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={draft.showOnPublicDashboard}
                    onChange={(e) =>
                      updateDraft((prev) => ({ ...prev, showOnPublicDashboard: e.target.checked }))
                    }
                    className="mt-0.5 h-4 w-4 accent-[#0284C7] shrink-0"
                  />
                </label>
              </div>

              {/* Quiet Hours */}
              <div className="pt-3 border-t border-[#1E2734] space-y-3">
                <label className="flex items-center justify-between gap-2 cursor-pointer">
                  <span className="font-medium text-[#EEF2F6]">Enable Quiet Hours</span>
                  <input
                    type="checkbox"
                    checked={draft.quietHoursEnabled}
                    onChange={(e) =>
                      updateDraft((prev) => ({ ...prev, quietHoursEnabled: e.target.checked }))
                    }
                    className="h-4 w-4 accent-[#0284C7]"
                  />
                </label>

                {draft.quietHoursEnabled && (
                  <div className="space-y-2.5">
                    <div className="grid grid-cols-2 gap-3">
                      <label className="space-y-1">
                        <span className="text-[#94A3B8]">Start (24h)</span>
                        <input
                          type="time"
                          value={draft.quietHoursStart}
                          onChange={(e) =>
                            updateDraft((prev) => ({ ...prev, quietHoursStart: e.target.value }))
                          }
                          className="w-full rounded border border-[#222B38] bg-[#0B0F14] px-3 py-1.5 font-mono text-[#EEF2F6]"
                        />
                      </label>
                      <label className="space-y-1">
                        <span className="text-[#94A3B8]">End (24h)</span>
                        <input
                          type="time"
                          value={draft.quietHoursEnd}
                          onChange={(e) =>
                            updateDraft((prev) => ({ ...prev, quietHoursEnd: e.target.value }))
                          }
                          className="w-full rounded border border-[#222B38] bg-[#0B0F14] px-3 py-1.5 font-mono text-[#EEF2F6]"
                        />
                      </label>
                    </div>

                    <label className="flex items-center gap-2 text-[#CBD5E1] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={draft.overrideQuietHoursForExtreme}
                        onChange={(e) =>
                          updateDraft((prev) => ({
                            ...prev,
                            overrideQuietHoursForExtreme: e.target.checked,
                          }))
                        }
                        className="h-3.5 w-3.5 accent-[#0284C7]"
                      />
                      <span>Always break through Quiet Hours for Extreme / Priority alerts</span>
                    </label>
                  </div>
                )}
              </div>

              {/* Blocked Events */}
              <div className="pt-3 border-t border-[#1E2734] space-y-2">
                <div className="font-medium text-[#EEF2F6]">Blocked Events (Ignored)</div>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={newBlockedEvent}
                    onChange={(e) => setNewBlockedEvent(e.target.value)}
                    placeholder="e.g. Heat Advisory"
                    className="flex-1 rounded border border-[#222B38] bg-[#0B0F14] px-2.5 py-1 text-xs text-[#EEF2F6]"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const val = newBlockedEvent.trim();
                      if (!val) return;
                      updateDraft((prev) => ({
                        ...prev,
                        blockedEvents: Array.from(new Set([...prev.blockedEvents, val])),
                      }));
                      setNewBlockedEvent('');
                    }}
                    className="rounded border border-[#334155] bg-[#171F2A] px-2.5 py-1 text-xs text-[#EEF2F6] hover:border-[#38BDF8] cursor-pointer"
                  >
                    Add
                  </button>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {draft.blockedEvents.map((ev) => (
                    <button
                      key={ev}
                      type="button"
                      onClick={() =>
                        updateDraft((prev) => ({
                          ...prev,
                          blockedEvents: prev.blockedEvents.filter((item) => item !== ev),
                        }))
                      }
                      className="inline-flex items-center gap-1 rounded border border-[#222B38] bg-[#0B0F14] px-2 py-0.5 text-[11px] text-[#94A3B8] hover:border-[#DC2626]/50 hover:text-[#FCA5A5] cursor-pointer"
                    >
                      <span>{ev}</span>
                      <X className="h-3 w-3" />
                    </button>
                  ))}
                </div>
              </div>

              {/* Priority Override Events */}
              <div className="pt-3 border-t border-[#1E2734] space-y-2">
                <div className="font-medium text-[#EEF2F6]">Priority Events (Always Announce)</div>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={newPriorityEvent}
                    onChange={(e) => setNewPriorityEvent(e.target.value)}
                    placeholder="e.g. Tornado Warning"
                    className="flex-1 rounded border border-[#222B38] bg-[#0B0F14] px-2.5 py-1 text-xs text-[#EEF2F6]"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const val = newPriorityEvent.trim();
                      if (!val) return;
                      updateDraft((prev) => ({
                        ...prev,
                        priorityEvents: Array.from(new Set([...prev.priorityEvents, val])),
                      }));
                      setNewPriorityEvent('');
                    }}
                    className="rounded border border-[#334155] bg-[#171F2A] px-2.5 py-1 text-xs text-[#EEF2F6] hover:border-[#38BDF8] cursor-pointer"
                  >
                    Add
                  </button>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {draft.priorityEvents.map((ev) => (
                    <button
                      key={ev}
                      type="button"
                      onClick={() =>
                        updateDraft((prev) => ({
                          ...prev,
                          priorityEvents: prev.priorityEvents.filter((item) => item !== ev),
                        }))
                      }
                      className="inline-flex items-center gap-1 rounded border border-[#EA580C]/40 bg-[#1A130F] px-2 py-0.5 text-[11px] text-[#FDBA74] hover:border-[#DC2626] cursor-pointer"
                    >
                      <span>{ev}</span>
                      <X className="h-3 w-3" />
                    </button>
                  ))}
                </div>
              </div>

              <div className="pt-2">
                <button
                  type="button"
                  onClick={() => void handleSaveConfig()}
                  disabled={saving || data?.demoMode}
                  className="inline-flex w-full items-center justify-center gap-1.5 rounded-md bg-[#0284C7] px-4 py-2 text-xs font-medium text-white hover:bg-[#0369A1] cursor-pointer disabled:opacity-50"
                >
                  <Save className="h-3.5 w-3.5" />
                  <span>{saving ? 'Saving...' : 'Save Zones & Filter Settings'}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ==================================================================== */}
      {/* TAB 3: VOICE, TAILMESSAGE & ASL3 NODES                               */}
      {/* ==================================================================== */}
      {subTab === 'audio' && draft && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Left 6 cols: ASL3 Nodes & SkywarnPlus-NG Behavior */}
          <div className="lg:col-span-6 rounded-md border border-[#222B38] bg-[#11161D] p-5 space-y-4 text-xs">
            <div className="border-b border-[#1E2734] pb-3">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-[#EEF2F6]">
                AllStarLink 3 Node Routing &amp; Skywarn Behavior
              </h3>
              <p className="mt-0.5 text-[11px] text-[#94A3B8]">
                Choose which local ASL3 nodes broadcast automated weather alerts and how tailmessages rotate while alerts remain active.
              </p>
            </div>

            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="font-medium text-[#CBD5E1]">Target Local ASL3 Nodes</div>
                {data?.restrictedToNodes !== null && data?.restrictedToNodes !== undefined && (
                  <span className="font-mono text-[11px] text-[#38BDF8]">
                    Restricted to ASL3:{' '}
                    {data.restrictedToNodes.length > 0
                      ? data.restrictedToNodes.join(', ')
                      : 'None assigned'}
                  </span>
                )}
              </div>
              {(data?.localNodes ?? []).length === 0 ? (
                <div className="rounded border border-[#222B38] bg-[#0B0F14] px-3 py-2.5 text-[11px] text-[#94A3B8]">
                  {data?.restrictedToNodes !== null && data?.restrictedToNodes !== undefined
                    ? 'No local ASL3 nodes are currently assigned to your account for Weather Alerts. Audio previews remain available in the browser.'
                    : 'No local ASL3 nodes detected in ASL Configuration. Audio previews will still work in the browser.'}
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {(data?.localNodes ?? []).map((node) => {
                    const checked = draft.targetNodes.includes(node.nodeNumber);
                    return (
                      <label
                        key={node.nodeNumber}
                        className={`flex items-center justify-between gap-2 rounded border px-3 py-2 cursor-pointer ${
                          checked
                            ? 'border-[#38BDF8]/60 bg-[#0C2133]/60 text-[#EEF2F6]'
                            : 'border-[#222B38] bg-[#0B0F14] text-[#94A3B8] hover:border-[#334155]'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="font-mono font-semibold text-xs">{node.nodeNumber}</div>
                          <div className="truncate text-[11px] text-[#94A3B8]">{node.label}</div>
                        </div>
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) => {
                            updateDraft((prev) => ({
                              ...prev,
                              targetNodes: e.target.checked
                                ? Array.from(new Set([...prev.targetNodes, node.nodeNumber]))
                                : prev.targetNodes.filter((n) => n !== node.nodeNumber),
                            }));
                          }}
                          className="h-4 w-4 accent-[#0284C7]"
                        />
                      </label>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="pt-1">
              <label className="block space-y-1">
                <span className="text-[#94A3B8]">Asterisk Playback Mode</span>
                <select
                  value={draft.playbackMode}
                  onChange={(e) =>
                    updateDraft((prev) => ({
                      ...prev,
                      playbackMode: e.target.value as AnnouncementPlaybackMode,
                    }))
                  }
                  className="w-full rounded border border-[#222B38] bg-[#0B0F14] px-3 py-1.5 text-[#EEF2F6]"
                >
                  <option value="localplay">localplay (Local Node Only)</option>
                  <option value="playback">playback (Global Linked Nodes)</option>
                </select>
              </label>
            </div>

            {/* Alert Repeat Schedule & Send Limit */}
            <div className="rounded border border-[#1E2734] bg-[#0B0F14]/70 p-3.5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="font-medium text-[#EEF2F6]">
                    Alert Repeat Schedule &amp; Send Limit
                  </div>
                  <div className="text-[11px] text-[#64748B]">
                    Control how often an active alert repeats on air and the maximum number of times it is sent.
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <label className="space-y-1">
                  <span className="text-[#94A3B8]">Send Alert Every (min)</span>
                  <input
                    type="number"
                    min={1}
                    max={60}
                    value={draft.alertRepeatIntervalMin}
                    onChange={(e) => {
                      const parsed = Number.parseInt(e.target.value, 10);
                      updateDraft((prev) => ({
                        ...prev,
                        alertRepeatIntervalMin: Number.isNaN(parsed)
                          ? 1
                          : Math.max(1, Math.min(60, parsed)),
                      }));
                    }}
                    className="w-full rounded border border-[#222B38] bg-[#0B0F14] px-3 py-1.5 font-mono tabular-nums text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                  />
                </label>

                <label className="space-y-1">
                  <span className="text-[#94A3B8]">Max Alerts to Send (0 = unlimited)</span>
                  <input
                    type="number"
                    min={0}
                    max={50}
                    value={draft.maxBroadcastsPerAlert}
                    onChange={(e) => {
                      const parsed = Number.parseInt(e.target.value, 10);
                      updateDraft((prev) => ({
                        ...prev,
                        maxBroadcastsPerAlert: Number.isNaN(parsed)
                          ? 0
                          : Math.max(0, Math.min(50, parsed)),
                      }));
                    }}
                    className="w-full rounded border border-[#222B38] bg-[#0B0F14] px-3 py-1.5 font-mono tabular-nums text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                  />
                </label>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {[
                  { label: 'Every 5m · Max 5', interval: 5, max: 5 },
                  { label: 'Every 10m · Max 3', interval: 10, max: 3 },
                  { label: 'Once Only', interval: draft.alertRepeatIntervalMin, max: 1 },
                  { label: 'Unlimited', interval: draft.alertRepeatIntervalMin, max: 0 },
                ].map((preset) => {
                  const isActive =
                    draft.alertRepeatIntervalMin === preset.interval &&
                    draft.maxBroadcastsPerAlert === preset.max;
                  return (
                    <button
                      key={preset.label}
                      type="button"
                      onClick={() =>
                        updateDraft((prev) => ({
                          ...prev,
                          alertRepeatIntervalMin: preset.interval,
                          maxBroadcastsPerAlert: preset.max,
                        }))
                      }
                      className={`rounded border px-2 py-0.5 font-mono text-[11px] transition-colors cursor-pointer ${
                        isActive
                          ? 'border-[#38BDF8] bg-[#0C2133] text-[#EEF2F6]'
                          : 'border-[#222B38] bg-[#11161D] text-[#94A3B8] hover:border-[#334155] hover:text-[#EEF2F6]'
                      }`}
                    >
                      {preset.label}
                    </button>
                  );
                })}
              </div>

              <div className="font-mono text-[11px] text-[#7DD3FC] tabular-nums">
                {draft.maxBroadcastsPerAlert === 1
                  ? 'Sends 1 alert on initial detection only (no automatic repeats).'
                  : draft.maxBroadcastsPerAlert === 0
                  ? `Repeats every ${draft.alertRepeatIntervalMin} min while active until the alert expires.`
                  : `Sends up to ${draft.maxBroadcastsPerAlert} alerts per active warning, spaced ${draft.alertRepeatIntervalMin} min apart (~${
                      (draft.maxBroadcastsPerAlert - 1) * draft.alertRepeatIntervalMin
                    } min total span).`}
              </div>
            </div>

            <div className="space-y-2.5 pt-2 border-t border-[#1E2734]">
              {[
                {
                  key: 'sayAlert' as const,
                  title: 'SayAlert — Announce new alerts immediately on arrival',
                  desc: 'Speaks newly issued NWS alerts upon detection and repeats per the schedule above.',
                },
                {
                  key: 'groupAlertsByArea' as const,
                  title: 'Group multiple alerts for the same area into one announcement',
                  desc: 'Combines newly detected alerts for the same zone/area into a single severity-ordered broadcast with one attention tone.',
                },
                {
                  key: 'sayAllClear' as const,
                  title: 'SayAllClear — Announce when all alerts expire',
                  desc: 'Transmits the All-Clear message once active alert count returns to 0.',
                },
                {
                  key: 'tailmessageEnabled' as const,
                  title: 'Tailmessage — Periodic active-alert reminder & audio file',
                  desc: 'Keeps wx_tailmessage.ulaw updated with all active alerts per area and plays reminders at the configured interval.',
                },
                {
                  key: 'sayCountyNames' as const,
                  title: 'Include affected county / area names in spoken alerts',
                  desc: 'Reads up to 3 affected counties from NWS areaDesc.',
                },
                {
                  key: 'sayAlertSuffix' as const,
                  title: 'Append closing advisory suffix',
                  desc: 'Appends the Skywarn suffix text after active alert headlines.',
                },
                {
                  key: 'showOnPublicDashboard' as const,
                  title: 'Show active alerts on Public Live Dashboard',
                  desc: 'Publishes active NWS weather, USGS earthquake, and NIFC wildfire alerts from the last 24 hours to visitors on the Public Dashboard.',
                },
                {
                  key: 'exportStatusJson' as const,
                  title: 'Export live status JSON (/tmp/skywarn_alert_status.json)',
                  desc: 'Allows external Asterisk scripts or Allmon3 widgets to read active alert state.',
                },
              ].map((item) => {
                if (item.key === 'groupAlertsByArea') {
                  const groupEnabled = draft.groupAlertsByArea !== false;
                  const includeFullDesc = Boolean(draft.includeFullDescriptionsInGrouped);
                  const debounceSec =
                    typeof draft.groupDebounceSec === 'number' ? draft.groupDebounceSec : 15;
                  const standardDebounces = [0, 15, 30];
                  const isCustomDebounce = !standardDebounces.includes(debounceSec);
                  return (
                    <div key={item.key} className="space-y-2.5">
                      <div className="flex items-start justify-between gap-3">
                        <label htmlFor="wx-group-alerts-by-area" className="cursor-pointer flex-1">
                          <div className="font-medium text-[#EEF2F6]">{item.title}</div>
                          <div className="text-[11px] text-[#64748B]">{item.desc}</div>
                        </label>
                        <div className="flex items-center gap-2 shrink-0 mt-0.5">
                          <select
                            aria-label="Staggered CAP alert debounce buffer"
                            value={debounceSec}
                            disabled={!groupEnabled}
                            onChange={(e) =>
                              updateDraft((prev) => ({
                                ...prev,
                                groupDebounceSec: Math.max(
                                  0,
                                  Math.min(60, Number(e.target.value) || 0)
                                ),
                              }))
                            }
                            className={`rounded border border-[#222B38] bg-[#0B0F14] px-2 py-1 text-[11px] text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none ${
                              groupEnabled ? '' : 'opacity-60'
                            }`}
                          >
                            {isCustomDebounce && (
                              <option value={debounceSec}>{debounceSec}s debounce</option>
                            )}
                            <option value={0}>No wait (0s)</option>
                            <option value={15}>15s CAP buffer</option>
                            <option value={30}>30s CAP buffer</option>
                          </select>
                          <input
                            id="wx-group-alerts-by-area"
                            type="checkbox"
                            checked={groupEnabled}
                            onChange={(e) =>
                              updateDraft((prev) => ({
                                ...prev,
                                groupAlertsByArea: e.target.checked,
                              }))
                            }
                            className="h-4 w-4 accent-[#0284C7] shrink-0 cursor-pointer"
                          />
                        </div>
                      </div>

                      <div
                        className={`rounded border border-[#1E2734] bg-[#0B0F14]/80 px-3 py-2.5 space-y-1.5 ${
                          groupEnabled ? '' : 'opacity-60'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-3">
                          <label
                            htmlFor="wx-group-full-descriptions"
                            className="cursor-pointer flex-1"
                          >
                            <div className="font-medium text-[#CBD5E1]">
                              Include full descriptions in grouped alerts
                            </div>
                            <div className="text-[11px] text-[#64748B]">
                              {includeFullDesc
                                ? 'Reads each grouped alert sequentially with its full description (sorted Extreme → Severe → Moderate → Minor).'
                                : 'Concise mode: on 2+ grouped alerts, reads each alert’s event title, severity, and expiration time.'}
                            </div>
                          </label>
                          <input
                            id="wx-group-full-descriptions"
                            type="checkbox"
                            disabled={!groupEnabled}
                            checked={includeFullDesc}
                            onChange={(e) =>
                              updateDraft((prev) => ({
                                ...prev,
                                includeFullDescriptionsInGrouped: e.target.checked,
                              }))
                            }
                            className="mt-0.5 h-4 w-4 accent-[#0284C7] shrink-0 cursor-pointer disabled:cursor-not-allowed"
                          />
                        </div>
                      </div>
                    </div>
                  );
                }

                if (item.key === 'tailmessageEnabled') {
                  const standardIntervals = [15, 30, 60];
                  const isCustomInterval = !standardIntervals.includes(draft.tailmessageIntervalMin);
                  const tailQuietEnabled = Boolean(draft.tailmessageQuietHoursEnabled);
                  const tailQuietStart = draft.tailmessageQuietHoursStart || '22:00';
                  const tailQuietEnd = draft.tailmessageQuietHoursEnd || '07:00';
                  const tailQuietCrossesMidnight = tailQuietStart > tailQuietEnd;
                  return (
                    <div
                      key={item.key}
                      className="space-y-2.5"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <label
                          htmlFor="wx-tailmessage-enabled"
                          className="cursor-pointer flex-1"
                        >
                          <div className="font-medium text-[#EEF2F6]">{item.title}</div>
                          <div className="text-[11px] text-[#64748B]">{item.desc}</div>
                        </label>
                        <div className="flex items-center gap-2 shrink-0 mt-0.5">
                          <select
                            aria-label="Tailmessage playback interval"
                            value={draft.tailmessageIntervalMin}
                            onChange={(e) =>
                              updateDraft((prev) => ({
                                ...prev,
                                tailmessageIntervalMin: Math.max(
                                  1,
                                  Math.min(60, Number(e.target.value) || 15)
                                ),
                              }))
                            }
                            className={`rounded border border-[#222B38] bg-[#0B0F14] px-2 py-1 text-[11px] text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none ${
                              draft.tailmessageEnabled ? '' : 'opacity-60'
                            }`}
                          >
                            {isCustomInterval && (
                              <option value={draft.tailmessageIntervalMin}>
                                Every {draft.tailmessageIntervalMin} min
                              </option>
                            )}
                            <option value={15}>Every 15 minutes</option>
                            <option value={30}>Every 30 minutes</option>
                            <option value={60}>Once an hour</option>
                          </select>
                          <input
                            id="wx-tailmessage-enabled"
                            type="checkbox"
                            checked={draft.tailmessageEnabled}
                            onChange={(e) =>
                              updateDraft((prev) => ({
                                ...prev,
                                tailmessageEnabled: e.target.checked,
                              }))
                            }
                            className="h-4 w-4 accent-[#0284C7] shrink-0 cursor-pointer"
                          />
                        </div>
                      </div>

                      {/* Tailmessage Quiet Hours */}
                      <div
                        className={`rounded border border-[#1E2734] bg-[#0B0F14]/80 px-3 py-2.5 space-y-2 ${
                          draft.tailmessageEnabled ? '' : 'opacity-60'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-3">
                          <label
                            htmlFor="wx-tailmessage-quiet-enabled"
                            className="cursor-pointer flex-1"
                          >
                            <div className="flex items-center gap-2">
                              <span className="font-medium text-[#CBD5E1]">Quiet Hours</span>
                              {data?.inTailmessageQuietHours && tailQuietEnabled && (
                                <span className="font-mono text-[10px] text-[#F59E0B]">
                                  Active now ({tailQuietStart}–{tailQuietEnd})
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] text-[#64748B]">
                              Suppress periodic tailmessage audio playback during the configured window (supports overnight spans across midnight).
                            </div>
                          </label>
                          <input
                            id="wx-tailmessage-quiet-enabled"
                            type="checkbox"
                            checked={tailQuietEnabled}
                            onChange={(e) =>
                              updateDraft((prev) => ({
                                ...prev,
                                tailmessageQuietHoursEnabled: e.target.checked,
                                tailmessageQuietHoursStart:
                                  prev.tailmessageQuietHoursStart || '22:00',
                                tailmessageQuietHoursEnd:
                                  prev.tailmessageQuietHoursEnd || '07:00',
                              }))
                            }
                            className="h-4 w-4 accent-[#0284C7] shrink-0 cursor-pointer"
                          />
                        </div>

                        {tailQuietEnabled && (
                          <div className="pt-1 space-y-1.5">
                            <div className="grid grid-cols-2 gap-3">
                              <label className="space-y-1">
                                <span className="text-[11px] text-[#94A3B8]">Quiet Start</span>
                                <input
                                  type="time"
                                  aria-label="Tailmessage quiet hours start"
                                  value={tailQuietStart}
                                  onChange={(e) =>
                                    updateDraft((prev) => ({
                                      ...prev,
                                      tailmessageQuietHoursStart: e.target.value,
                                    }))
                                  }
                                  className="w-full rounded border border-[#222B38] bg-[#11161D] px-2.5 py-1.5 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                                />
                              </label>
                              <label className="space-y-1">
                                <span className="text-[11px] text-[#94A3B8]">Quiet End</span>
                                <input
                                  type="time"
                                  aria-label="Tailmessage quiet hours end"
                                  value={tailQuietEnd}
                                  onChange={(e) =>
                                    updateDraft((prev) => ({
                                      ...prev,
                                      tailmessageQuietHoursEnd: e.target.value,
                                    }))
                                  }
                                  className="w-full rounded border border-[#222B38] bg-[#11161D] px-2.5 py-1.5 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                                />
                              </label>
                            </div>
                            <div className="text-[11px] text-[#64748B]">
                              {tailQuietStart === tailQuietEnd
                                ? 'Start and end times are identical — quiet window is inactive until different times are set.'
                                : tailQuietCrossesMidnight
                                ? `Overnight window: periodic tailmessages are silenced from ${tailQuietStart} until ${tailQuietEnd} the next morning.`
                                : `Same-day window: periodic tailmessages are silenced from ${tailQuietStart} until ${tailQuietEnd}.`}
                            </div>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                }

                return (
                  <label
                    key={item.key}
                    className="flex items-start justify-between gap-3 cursor-pointer"
                  >
                    <div>
                      <div className="font-medium text-[#EEF2F6]">{item.title}</div>
                      <div className="text-[11px] text-[#64748B]">{item.desc}</div>
                    </div>
                    <input
                      type="checkbox"
                      checked={draft[item.key]}
                      onChange={(e) =>
                        updateDraft((prev) => ({ ...prev, [item.key]: e.target.checked }))
                      }
                      className="mt-0.5 h-4 w-4 accent-[#0284C7] shrink-0"
                    />
                  </label>
                );
              })}
            </div>

            <div className="space-y-3 pt-2 border-t border-[#1E2734]">
              <label className="block space-y-1">
                <span className="text-[#94A3B8]">Alert Prefix Text</span>
                <input
                  type="text"
                  value={draft.alertPrefixText}
                  onChange={(e) =>
                    updateDraft((prev) => ({ ...prev, alertPrefixText: e.target.value }))
                  }
                  className="w-full rounded border border-[#222B38] bg-[#0B0F14] px-3 py-1.5 text-[#EEF2F6]"
                />
              </label>

              <label className="block space-y-1">
                <span className="text-[#94A3B8]">Alert Suffix Text</span>
                <input
                  type="text"
                  value={draft.alertSuffixText}
                  onChange={(e) =>
                    updateDraft((prev) => ({ ...prev, alertSuffixText: e.target.value }))
                  }
                  className="w-full rounded border border-[#222B38] bg-[#0B0F14] px-3 py-1.5 text-[#EEF2F6]"
                />
              </label>

              <label className="block space-y-1">
                <span className="text-[#94A3B8]">All-Clear Announcement Script</span>
                <textarea
                  rows={2}
                  value={draft.allClearText}
                  onChange={(e) =>
                    updateDraft((prev) => ({ ...prev, allClearText: e.target.value }))
                  }
                  className="w-full rounded border border-[#222B38] bg-[#0B0F14] px-3 py-1.5 text-[#EEF2F6]"
                />
              </label>
            </div>
          </div>

          {/* Right 6 cols: TTS Engine, Voice & Audio Audition */}
          <div className="lg:col-span-6 rounded-md border border-[#222B38] bg-[#11161D] p-5 space-y-4 text-xs">
            <div className="border-b border-[#1E2734] pb-3">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-[#EEF2F6]">
                TTS Voice Synthesis &amp; Pre-Alert Chime
              </h3>
              <p className="mt-0.5 text-[11px] text-[#94A3B8]">
                Reuses your installed Piper TTS / Kokoro-82M neural voices and Asterisk 8 kHz u-law audio pipeline from Announcement Manager.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[11px] text-[#94A3B8]">
              <span>
                Piper:{' '}
                <span
                  className={
                    data?.ttsCapabilities.piperReady ? 'text-[#22C55E]' : 'text-[#64748B]'
                  }
                >
                  {data?.ttsCapabilities.piperReady ? 'Ready' : 'Not installed'}
                </span>
              </span>
              <span>·</span>
              <span>
                Kokoro-82M:{' '}
                <span
                  className={
                    data?.ttsCapabilities.kokoroReady ? 'text-[#22C55E]' : 'text-[#64748B]'
                  }
                >
                  {data?.ttsCapabilities.kokoroReady ? 'Ready' : 'Not installed'}
                </span>
              </span>
              <span>·</span>
              <span>
                eSpeak-ng:{' '}
                <span
                  className={
                    data?.ttsCapabilities.espeakReady ? 'text-[#22C55E]' : 'text-[#64748B]'
                  }
                >
                  {data?.ttsCapabilities.espeakReady ? 'Fallback available' : 'Not installed'}
                </span>
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="space-y-1">
                <span className="text-[#94A3B8]">TTS Engine</span>
                <select
                  value={draft.ttsEngine}
                  onChange={(e) => {
                    const nextEngine = e.target.value as AnnouncementTtsEngine;
                    const firstVoice = data?.ttsCapabilities.voices.find(
                      (v) => v.engine === nextEngine
                    );
                    updateDraft((prev) => ({
                      ...prev,
                      ttsEngine: nextEngine,
                      voiceModel: firstVoice?.id ?? prev.voiceModel,
                    }));
                  }}
                  className="w-full rounded border border-[#222B38] bg-[#0B0F14] px-3 py-1.5 text-[#EEF2F6]"
                >
                  <option value="piper">Piper TTS (Local Neural)</option>
                  <option value="kokoro">Kokoro-82M (Local Neural)</option>
                </select>
              </label>

              <label className="space-y-1">
                <span className="text-[#94A3B8]">Voice Model</span>
                <select
                  value={draft.voiceModel}
                  onChange={(e) =>
                    updateDraft((prev) => ({ ...prev, voiceModel: e.target.value }))
                  }
                  className="w-full rounded border border-[#222B38] bg-[#0B0F14] px-3 py-1.5 text-[#EEF2F6]"
                >
                  {availableVoicesForEngine.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.label}
                      {v.installed ? '' : ' [install in Announcements]'}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="space-y-1">
                <span className="text-[#94A3B8]">Pre-Alert Attention Tone</span>
                <select
                  value={draft.courtesyTone}
                  onChange={(e) =>
                    updateDraft((prev) => ({
                      ...prev,
                      courtesyTone: e.target.value as CourtesyToneType,
                    }))
                  }
                  className="w-full rounded border border-[#222B38] bg-[#0B0F14] px-3 py-1.5 text-[#EEF2F6]"
                >
                  <option value="nws_weather">NWS Weather Attention Tone</option>
                  <option value="soft_two_tone">Soft Two-Tone Chime</option>
                  <option value="repeater_beep">Repeater Courtesy Beep</option>
                  <option value="none">None (Speech Only)</option>
                </select>
              </label>

              <label className="space-y-1">
                <span className="text-[#94A3B8]">Loudness Target</span>
                <select
                  value={draft.normalizationTarget}
                  onChange={(e) =>
                    updateDraft((prev) => ({
                      ...prev,
                      normalizationTarget: e.target.value as NormalizationTarget,
                    }))
                  }
                  className="w-full rounded border border-[#222B38] bg-[#0B0F14] px-3 py-1.5 text-[#EEF2F6]"
                >
                  <option value="broadcast">Broadcast Standard (-16 LUFS)</option>
                  <option value="-3dB">Peak Normalize (-3 dB)</option>
                  <option value="-6dB">Conservative Peak (-6 dB)</option>
                </select>
              </label>
            </div>

            <div className="space-y-2 rounded-md border border-[#1E2734] bg-[#0B0F14]/70 p-3">
              <div className="flex items-center justify-between gap-2 text-[#94A3B8]">
                <span className="font-medium text-[#CBD5E1]">Alert Audio Volume / Gain</span>
                <div className="flex items-center gap-2">
                  <span className="font-mono text-[#EEF2F6]">
                    {`${(draft.volumeDb ?? 0) > 0 ? '+' : ''}${(draft.volumeDb ?? 0).toFixed(1)} dB`}
                    <span className="ml-1 text-[#94A3B8]">
                      ({Math.round(Math.pow(10, (draft.volumeDb ?? 0) / 20) * 100)}%)
                    </span>
                  </span>
                  <button
                    type="button"
                    disabled={Math.abs(draft.volumeDb ?? 0) < 0.05}
                    onClick={() =>
                      updateDraft((prev) => ({
                        ...prev,
                        volumeDb: 0,
                      }))
                    }
                    className="rounded border border-[#222B38] bg-[#11161D] px-1.5 py-0.5 text-[10px] text-[#94A3B8] hover:border-[#38BDF8] hover:text-[#EEF2F6] disabled:opacity-40 cursor-pointer"
                  >
                    Reset 0 dB
                  </button>
                </div>
              </div>
              <input
                type="range"
                min={-18}
                max={6}
                step={0.5}
                value={draft.volumeDb ?? 0}
                onChange={(e) => {
                  const val = Math.round(Number(e.target.value) * 2) / 2;
                  updateDraft((prev) => ({ ...prev, volumeDb: val }));
                }}
                className="w-full accent-[#38BDF8]"
              />
              <div className="flex items-center justify-between text-[10px] text-[#64748B] font-mono">
                <span>-18 dB (Quieter)</span>
                <span>0 dB (Default)</span>
                <span>+6 dB (Louder, soft-limited)</span>
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between text-[#94A3B8]">
                <span>
                  {draft.ttsEngine === 'kokoro' ? 'Kokoro Speech Speed' : 'Piper Length Scale (Pace)'}
                </span>
                <span className="font-mono text-[#EEF2F6]">
                  {draft.ttsEngine === 'kokoro'
                    ? `${draft.kokoroSpeed.toFixed(2)}×`
                    : draft.lengthScale.toFixed(2)}
                </span>
              </div>
              <input
                type="range"
                min={0.7}
                max={1.4}
                step={0.05}
                value={draft.ttsEngine === 'kokoro' ? draft.kokoroSpeed : draft.lengthScale}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  updateDraft((prev) =>
                    prev.ttsEngine === 'kokoro'
                      ? { ...prev, kokoroSpeed: val }
                      : { ...prev, lengthScale: val }
                  );
                }}
                className="w-full accent-[#38BDF8]"
              />
            </div>

            <label className="flex items-center justify-between gap-2 cursor-pointer pt-1">
              <span className="text-[#CBD5E1]">Normalize audio levels for FM repeater modulation</span>
              <input
                type="checkbox"
                checked={draft.normalized}
                onChange={(e) =>
                  updateDraft((prev) => ({ ...prev, normalized: e.target.checked }))
                }
                className="h-4 w-4 accent-[#0284C7]"
              />
            </label>

            <div className="pt-3 border-t border-[#1E2734] space-y-2.5">
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() =>
                    void handleBroadcastOrPreview({
                      kind: 'sayalert',
                      previewOnly: true,
                      label: 'SayAlert Voice Audition',
                    })
                  }
                  disabled={previewBusy || data?.demoMode}
                  className="inline-flex flex-1 items-center justify-center gap-1.5 rounded border border-[#334155] bg-[#171F2A] px-3 py-2 text-xs font-medium text-[#EEF2F6] hover:border-[#38BDF8]/50 cursor-pointer disabled:opacity-50"
                >
                  <Headphones className="h-3.5 w-3.5" />
                  <span>{previewBusy ? 'Synthesizing...' : 'Audition SayAlert'}</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    void handleBroadcastOrPreview({
                      kind: 'allclear',
                      previewOnly: true,
                      label: 'All Clear Voice Audition',
                    })
                  }
                  disabled={previewBusy || data?.demoMode}
                  className="inline-flex flex-1 items-center justify-center gap-1.5 rounded border border-[#334155] bg-[#171F2A] px-3 py-2 text-xs font-medium text-[#EEF2F6] hover:border-[#38BDF8]/50 cursor-pointer disabled:opacity-50"
                >
                  <Volume2 className="h-3.5 w-3.5" />
                  <span>Audition All-Clear</span>
                </button>
              </div>

              <button
                type="button"
                onClick={() => void handleSaveConfig()}
                disabled={saving || data?.demoMode}
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-md bg-[#0284C7] px-4 py-2 text-xs font-medium text-white hover:bg-[#0369A1] cursor-pointer disabled:opacity-50"
              >
                <Save className="h-3.5 w-3.5" />
                <span>{saving ? 'Saving...' : 'Save Voice & ASL3 Settings'}</span>
              </button>
            </div>
          </div>

          {/* Full-width subsection: Scheduled Daily Weather Forecast */}
          {(() => {
            const df = draft.dailyForecast ?? FALLBACK_DAILY_FORECAST;
            const dfStatus = data?.dailyForecastStatus;
            const activeGridLabel =
              df.cachedGridId && df.cachedGridX !== null && df.cachedGridY !== null
                ? `${df.cachedGridId}/${df.cachedGridX},${df.cachedGridY}`
                : dfStatus?.lastGridLabel ?? null;
            const activeLocLabel = df.locationLabel || dfStatus?.lastLocationLabel || '';
            const hasStationCoords =
              typeof data?.stationLatitude === 'number' &&
              typeof data?.stationLongitude === 'number' &&
              !(data.stationLatitude === 0 && data.stationLongitude === 0);
            const activePreview =
              forecastPreview ??
              (dfStatus && (dfStatus.lastPeriods?.length > 0 || dfStatus.lastScript)
                ? {
                    gridLabel: dfStatus.lastGridLabel || activeGridLabel || 'NWS Grid',
                    locationLabel: dfStatus.lastLocationLabel || activeLocLabel || 'Station',
                    forecastUrl: df.cachedForecastUrl ?? undefined,
                    periods: dfStatus.lastPeriods ?? [],
                    script: dfStatus.lastScript ?? '',
                  }
                : null);

            return (
              <div className="lg:col-span-12 rounded-md border border-[#222B38] bg-[#11161D] p-5 space-y-5 text-xs">
                {/* Header + Enable Toggle Switch */}
                <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#1E2734] pb-3.5">
                  <div className="space-y-0.5">
                    <div className="flex items-center gap-2">
                      <Sun className="h-4 w-4 text-[#38BDF8]" />
                      <h3 className="text-xs font-semibold uppercase tracking-wider text-[#EEF2F6]">
                        Scheduled Daily Forecast
                      </h3>
                      <span
                        className={`font-mono text-[10px] uppercase px-1.5 py-0.5 rounded border ${
                          df.enabled
                            ? 'border-[#22C55E]/40 bg-[#0F2417] text-[#4ADE80]'
                            : 'border-[#334155] bg-[#0B0F14] text-[#94A3B8]'
                        }`}
                      >
                        {df.enabled ? `Scheduled ${df.time}` : 'Disabled'}
                      </span>
                    </div>
                    <p className="text-[11px] text-[#94A3B8]">
                      Automatically fetch tomorrow&apos;s National Weather Service forecast, synthesize{' '}
                      <span className="font-mono text-[#CBD5E1]">wx_daily_forecast.ulaw</span> using your voice settings above, and broadcast on your selected ASL3 nodes without affecting hazard alerts or{' '}
                      <span className="font-mono text-[#CBD5E1]">wx_tailmessage.ulaw</span>.
                    </p>
                  </div>

                  <div className="flex items-center gap-3 shrink-0">
                    <span className="text-xs font-medium text-[#CBD5E1]">
                      Enable Daily Forecast Announcement
                    </span>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={df.enabled}
                      aria-label="Enable Daily Forecast Announcement"
                      onClick={() =>
                        updateDailyForecast((prev) => ({
                          ...prev,
                          enabled: !prev.enabled,
                        }))
                      }
                      className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors cursor-pointer ${
                        df.enabled
                          ? 'border-[#38BDF8] bg-[#0284C7]'
                          : 'border-[#334155] bg-[#0B0F14]'
                      }`}
                    >
                      <span
                        className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                          df.enabled ? 'translate-x-5' : 'translate-x-1'
                        }`}
                      />
                    </button>
                  </div>
                </div>

                {/* 2-Column Configuration Grid */}
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
                  {/* Left 6 cols: Location, Grid Lookup, Target & Intro Chime */}
                  <div className="lg:col-span-6 space-y-4">
                    <div className="rounded border border-[#1E2734] bg-[#0B0F14]/70 p-3.5 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="font-medium text-[#EEF2F6] flex items-center gap-1.5">
                          <MapPin className="h-3.5 w-3.5 text-[#38BDF8]" />
                          <span>Forecast Location (Latitude, Longitude)</span>
                        </div>
                        {hasStationCoords && (
                          <button
                            type="button"
                            onClick={() => {
                              const sLat = Number(data!.stationLatitude.toFixed(4));
                              const sLon = Number(data!.stationLongitude.toFixed(4));
                              setForecastLatInput(String(sLat));
                              setForecastLonInput(String(sLon));
                              updateDailyForecast((prev) => ({
                                ...prev,
                                latitude: sLat,
                                longitude: sLon,
                                cachedForecastUrl: null,
                                cachedGridId: null,
                                cachedGridX: null,
                                cachedGridY: null,
                                cachedCoordsKey: null,
                              }));
                            }}
                            className="rounded border border-[#334155] bg-[#11161D] px-2 py-0.5 text-[11px] text-[#7DD3FC] hover:border-[#38BDF8] cursor-pointer"
                          >
                            Use Station Coords ({data!.stationLatitude.toFixed(4)},{' '}
                            {data!.stationLongitude.toFixed(4)})
                          </button>
                        )}
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end">
                        <label className="sm:col-span-4 space-y-1">
                          <span className="text-[11px] text-[#94A3B8]">Latitude</span>
                          <input
                            type="text"
                            inputMode="decimal"
                            value={forecastLatInput}
                            onChange={(e) => handleForecastLatChange(e.target.value)}
                            placeholder="33.4936"
                            className="w-full rounded border border-[#222B38] bg-[#11161D] px-2.5 py-1.5 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                          />
                        </label>
                        <label className="sm:col-span-4 space-y-1">
                          <span className="text-[11px] text-[#94A3B8]">Longitude</span>
                          <input
                            type="text"
                            inputMode="decimal"
                            value={forecastLonInput}
                            onChange={(e) => handleForecastLonChange(e.target.value)}
                            placeholder="-117.1484"
                            className="w-full rounded border border-[#222B38] bg-[#11161D] px-2.5 py-1.5 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                          />
                        </label>
                        <div className="sm:col-span-4">
                          <button
                            type="button"
                            onClick={() => void handleLookupForecastGrid()}
                            disabled={forecastLookupBusy}
                            className="inline-flex w-full items-center justify-center gap-1.5 rounded border border-[#0284C7]/60 bg-[#0C2133] px-3 py-1.5 text-xs font-medium text-[#7DD3FC] hover:bg-[#102B42] cursor-pointer disabled:opacity-50"
                          >
                            <Compass className={`h-3.5 w-3.5 ${forecastLookupBusy ? 'animate-spin' : ''}`} />
                            <span>{forecastLookupBusy ? 'Looking up…' : 'Lookup NWS Grid'}</span>
                          </button>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] pt-0.5">
                        {activeGridLabel ? (
                          <div className="font-mono text-[#CBD5E1] space-x-2">
                            <span className="text-[#4ADE80]">NWS Grid: {activeGridLabel}</span>
                            {activeLocLabel && (
                              <>
                                <span className="text-[#475569]">·</span>
                                <span>{activeLocLabel}</span>
                              </>
                            )}
                          </div>
                        ) : (
                          <span className="text-[#64748B]">
                            Enter coordinates and click Lookup NWS Grid to cache the NWS gridpoint endpoint.
                          </span>
                        )}
                        {df.cachedForecastUrl && (
                          <span className="font-mono text-[10px] text-[#64748B]">
                            Grid URL cached
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <label className="space-y-1">
                        <span className="text-[#94A3B8]">Forecast Target</span>
                        <select
                          value={df.target}
                          onChange={(e) =>
                            updateDailyForecast((prev) => ({
                              ...prev,
                              target: e.target.value as DailyForecastTarget,
                            }))
                          }
                          className="w-full rounded border border-[#222B38] bg-[#0B0F14] px-3 py-1.5 text-[#EEF2F6]"
                        >
                          <option value="next_day_full">
                            Next Day (Tomorrow Daytime + Night)
                          </option>
                          <option value="next_day_daytime">Next Day Daytime Only</option>
                        </select>
                      </label>

                      <div className="space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[#94A3B8]">Pre-Forecast Courtesy Tone</span>
                          <label className="inline-flex items-center gap-1.5 text-[11px] text-[#CBD5E1] cursor-pointer">
                            <input
                              type="checkbox"
                              checked={df.courtesyToneEnabled}
                              onChange={(e) =>
                                updateDailyForecast((prev) => ({
                                  ...prev,
                                  courtesyToneEnabled: e.target.checked,
                                }))
                              }
                              className="h-3.5 w-3.5 accent-[#0284C7]"
                            />
                            <span>Enable</span>
                          </label>
                        </div>
                        <select
                          value={df.courtesyTone}
                          disabled={!df.courtesyToneEnabled}
                          onChange={(e) =>
                            updateDailyForecast((prev) => ({
                              ...prev,
                              courtesyTone: e.target.value as
                                | 'soft_two_tone'
                                | 'repeater_beep'
                                | 'none',
                            }))
                          }
                          className="w-full rounded border border-[#222B38] bg-[#0B0F14] px-3 py-1.5 text-[#EEF2F6] disabled:opacity-50"
                        >
                          <option value="soft_two_tone">Soft Two-Tone Intro Chime</option>
                          <option value="repeater_beep">Repeater Courtesy Beep</option>
                          <option value="none">None (Speech Only)</option>
                        </select>
                        <div className="text-[10px] text-[#64748B]">
                          Distinct from the severe weather emergency attention tone above.
                        </div>
                      </div>
                    </div>

                    <label className="block space-y-1">
                      <span className="text-[#94A3B8]">Forecast Prefix Text (Optional)</span>
                      <input
                        type="text"
                        maxLength={240}
                        value={df.prefixText ?? ''}
                        onChange={(e) =>
                          updateDailyForecast((prev) => ({
                            ...prev,
                            prefixText: e.target.value,
                          }))
                        }
                        placeholder="e.g. This is the W6XYZ repeater with your daily weather update."
                        className="w-full rounded border border-[#222B38] bg-[#0B0F14] px-3 py-1.5 text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                      />
                      <span className="block text-[10px] text-[#64748B]">
                        Spoken at the very beginning before &ldquo;Here is tomorrow&apos;s weather forecast for…&rdquo;
                      </span>
                    </label>
                  </div>

                  {/* Right 6 cols: Schedule Time, Days of Week, ASL3 Routing Summary & Actions */}
                  <div className="lg:col-span-6 space-y-4">
                    <div className="rounded border border-[#1E2734] bg-[#0B0F14]/70 p-3.5 space-y-3">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
                        <label className="space-y-1">
                          <span className="text-[#94A3B8] flex items-center gap-1.5">
                            <Clock className="h-3.5 w-3.5 text-[#38BDF8]" />
                            <span>Scheduled Broadcast Time</span>
                          </span>
                          <input
                            type="time"
                            value={df.time || '19:05'}
                            onChange={(e) =>
                              updateDailyForecast((prev) => ({
                                ...prev,
                                time: e.target.value || '19:05',
                              }))
                            }
                            className="w-full rounded border border-[#222B38] bg-[#11161D] px-3 py-1.5 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                          />
                        </label>
                        <div className="space-y-1 text-[11px] font-mono">
                          <div className="text-[#94A3B8]">
                            Timezone:{' '}
                            <span className="text-[#EEF2F6]">
                              {data?.effectiveTimeZone || 'Station Local'}
                            </span>
                          </div>
                          <div className="text-[#64748B]">
                            {dfStatus?.nextScheduledAt
                              ? `Next run: ${new Date(dfStatus.nextScheduledAt).toLocaleString([], {
                                  weekday: 'short',
                                  month: 'short',
                                  day: 'numeric',
                                  hour: 'numeric',
                                  minute: '2-digit',
                                })}`
                              : df.enabled
                              ? 'Save settings to activate schedule'
                              : 'Scheduler inactive (disabled)'}
                          </div>
                        </div>
                      </div>

                      <div className="space-y-1.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-[11px] text-[#94A3B8] flex items-center gap-1.5">
                            <Calendar className="h-3.5 w-3.5 text-[#38BDF8]" />
                            <span>Days of Week</span>
                          </span>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() =>
                                updateDailyForecast((prev) => ({
                                  ...prev,
                                  daysOfWeek: [0, 1, 2, 3, 4, 5, 6],
                                }))
                              }
                              className="rounded border border-[#222B38] bg-[#11161D] px-1.5 py-0.5 text-[10px] text-[#94A3B8] hover:border-[#38BDF8] hover:text-[#EEF2F6] cursor-pointer"
                            >
                              All 7 Days
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                updateDailyForecast((prev) => ({
                                  ...prev,
                                  daysOfWeek: [1, 2, 3, 4, 5],
                                }))
                              }
                              className="rounded border border-[#222B38] bg-[#11161D] px-1.5 py-0.5 text-[10px] text-[#94A3B8] hover:border-[#38BDF8] hover:text-[#EEF2F6] cursor-pointer"
                            >
                              Weekdays
                            </button>
                          </div>
                        </div>

                        <div className="grid grid-cols-7 gap-1.5">
                          {FORECAST_WEEKDAYS.map((wd) => {
                            const checked = df.daysOfWeek.includes(wd.day);
                            return (
                              <label
                                key={wd.day}
                                title={wd.label}
                                className={`flex flex-col items-center justify-center gap-1 rounded border py-1.5 text-[11px] font-medium cursor-pointer transition-colors ${
                                  checked
                                    ? 'border-[#38BDF8]/60 bg-[#0C2133] text-[#EEF2F6]'
                                    : 'border-[#222B38] bg-[#11161D] text-[#64748B] hover:border-[#334155]'
                                }`}
                              >
                                <span>{wd.short}</span>
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={(e) =>
                                    updateDailyForecast((prev) => ({
                                      ...prev,
                                      daysOfWeek: e.target.checked
                                        ? Array.from(new Set([...prev.daysOfWeek, wd.day])).sort(
                                            (a, b) => a - b
                                          )
                                        : prev.daysOfWeek.filter((d) => d !== wd.day),
                                    }))
                                  }
                                  className="h-3.5 w-3.5 accent-[#0284C7]"
                                />
                              </label>
                            );
                          })}
                        </div>
                      </div>
                    </div>

                    {/* Reused Target Nodes & Playback Mode Summary + Action Buttons */}
                    <div className="rounded border border-[#1E2734] bg-[#0B0F14]/70 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                      <div className="text-[#94A3B8]">
                        Target ASL3 Nodes:{' '}
                        <span className="font-mono text-[#EEF2F6]">
                          {draft.targetNodes.length > 0
                            ? draft.targetNodes.join(', ')
                            : 'None selected (choose above)'}
                        </span>
                      </div>
                      <div className="font-mono text-[#7DD3FC]">
                        Mode: {draft.playbackMode}
                      </div>
                    </div>

                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => void handleTestForecastNow(false)}
                        disabled={
                          forecastTestBusy ||
                          data?.demoMode ||
                          draft.targetNodes.length === 0
                        }
                        title={
                          draft.targetNodes.length === 0
                            ? 'Select at least one Target Local ASL3 Node above first'
                            : 'Fetch tomorrow’s NWS forecast, synthesize wx_daily_forecast.ulaw, and play immediately on selected ASL3 node(s)'
                        }
                        className="inline-flex flex-1 items-center justify-center gap-1.5 rounded border border-[#0284C7]/60 bg-[#0C2133] px-3 py-2 text-xs font-medium text-[#7DD3FC] hover:bg-[#102B42] cursor-pointer disabled:opacity-50"
                      >
                        <Radio className="h-3.5 w-3.5" />
                        <span>
                          {forecastTestBusy ? 'Synthesizing & Playing…' : 'Test Forecast Now'}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleTestForecastNow(true)}
                        disabled={forecastTestBusy || data?.demoMode}
                        className="inline-flex items-center justify-center gap-1.5 rounded border border-[#334155] bg-[#171F2A] px-3 py-2 text-xs font-medium text-[#EEF2F6] hover:border-[#38BDF8]/50 cursor-pointer disabled:opacity-50"
                      >
                        <Headphones className="h-3.5 w-3.5" />
                        <span>Preview Audio</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleSaveConfig()}
                        disabled={saving || data?.demoMode}
                        className="inline-flex items-center justify-center gap-1.5 rounded-md bg-[#0284C7] px-4 py-2 text-xs font-medium text-white hover:bg-[#0369A1] cursor-pointer disabled:opacity-50"
                      >
                        <Save className="h-3.5 w-3.5" />
                        <span>{saving ? 'Saving…' : 'Save Schedule'}</span>
                      </button>
                    </div>

                    {dfStatus && (dfStatus.lastRunAt || dfStatus.lastError) && (
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono">
                        <span className="text-[#64748B]">
                          Last broadcast:{' '}
                          <span className="text-[#CBD5E1]">
                            {dfStatus.lastRunAt ? formatTimeShort(dfStatus.lastRunAt) : 'Never'}
                          </span>
                          {' · '}
                          <span
                            className={
                              dfStatus.lastStatus === 'ok'
                                ? 'text-[#4ADE80]'
                                : dfStatus.lastStatus === 'retrying'
                                ? 'text-[#FACC15]'
                                : dfStatus.lastStatus === 'error'
                                ? 'text-[#F87171]'
                                : 'text-[#94A3B8]'
                            }
                          >
                            {dfStatus.lastStatus.toUpperCase()}
                          </span>
                        </span>
                        {dfStatus.lastError && (
                          <span className="text-[#F87171] truncate max-w-full">
                            {dfStatus.lastError}
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                </div>

                {/* On-demand Tomorrow Forecast Preview Panel */}
                {activePreview && (
                  <div className="rounded border border-[#1E2734] bg-[#0B0F14] p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1E2734] pb-2">
                      <div className="font-semibold text-[#EEF2F6] text-xs">
                        Tomorrow&apos;s NWS Forecast Preview — {activePreview.locationLabel}
                      </div>
                      <div className="font-mono text-[11px] text-[#38BDF8]">
                        {activePreview.gridLabel}
                      </div>
                    </div>

                    {activePreview.periods.length > 0 && (
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                        {activePreview.periods.map((period) => (
                          <div
                            key={`${period.name}-${period.startTime}`}
                            className="rounded border border-[#222B38] bg-[#11161D] p-3 space-y-1.5"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-semibold text-[#EEF2F6]">{period.name}</span>
                              {period.temperature !== null && (
                                <span className="font-mono text-[#7DD3FC]">
                                  {period.temperature}°{period.temperatureUnit}
                                  {period.windSpeed ? ` · ${period.windDirection} ${period.windSpeed}` : ''}
                                </span>
                              )}
                            </div>
                            <p className="text-[11px] text-[#CBD5E1] leading-relaxed">
                              {period.detailedForecast || period.shortForecast}
                            </p>
                          </div>
                        ))}
                      </div>
                    )}

                    {activePreview.script && (
                      <div className="space-y-1">
                        <div className="text-[10px] font-semibold uppercase tracking-wider text-[#64748B]">
                          Formatted Piper TTS Script (wx_daily_forecast.ulaw)
                        </div>
                        <div className="rounded border border-[#1E2734] bg-[#11161D]/80 px-3 py-2 text-[11px] text-[#CBD5E1] leading-relaxed">
                          {activePreview.script}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })()}
        </div>
      )}

      {/* ==================================================================== */}
      {/* TAB 4: BROADCAST LOG & HISTORY                                       */}
      {/* ==================================================================== */}
      {subTab === 'logs' && (
        <div className="rounded-md border border-[#222B38] bg-[#11161D]">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#1E2734] px-5 py-3">
            <div className="text-xs font-semibold uppercase tracking-wider text-[#EEF2F6]">
              SkywarnPlus-NG Activity &amp; Broadcast Log
            </div>
            <div className="flex flex-wrap items-center gap-1">
              {(
                [
                  { id: 'all', label: 'All' },
                  { id: 'sayalert', label: 'SayAlert' },
                  { id: 'tailmessage', label: 'Tailmessage' },
                  { id: 'allclear', label: 'All Clear' },
                  { id: 'forecast', label: 'Daily Forecast' },
                  { id: 'inject', label: 'Tests' },
                  { id: 'poll', label: 'NWS Polls' },
                ] as const
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setLogFilter(f.id)}
                  className={`rounded border px-2 py-1 text-[11px] font-medium cursor-pointer ${
                    logFilter === f.id
                      ? 'border-[#38BDF8] bg-[#0C2133] text-[#EEF2F6]'
                      : 'border-[#222B38] bg-[#0B0F14] text-[#94A3B8] hover:text-[#EEF2F6]'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
          </div>

          {filteredLogs.length === 0 ? (
            <div className="px-5 py-10 text-center text-xs text-[#64748B]">
              No matching Weather Alerts log entries yet.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-[#1E2734] text-[11px] uppercase tracking-wider text-[#64748B]">
                    <th className="py-2.5 pl-5 pr-3 font-medium">Time</th>
                    <th className="py-2.5 pr-3 font-medium">Type</th>
                    <th className="py-2.5 pr-3 font-medium">Message</th>
                    <th className="py-2.5 pr-5 text-right font-medium">Audio</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1E2734]">
                  {filteredLogs.map((entry) => (
                    <tr key={entry.id} className="hover:bg-[#151C25]">
                      <td className="py-2.5 pl-5 pr-3 font-mono text-[11px] text-[#94A3B8] whitespace-nowrap tabular-nums">
                        {formatTimeShort(entry.timestamp)}
                      </td>
                      <td className="py-2.5 pr-3 font-mono text-[11px] uppercase whitespace-nowrap">
                        <span
                          className={
                            entry.level === 'ERROR'
                              ? 'text-[#F87171]'
                              : entry.level === 'WARN'
                              ? 'text-[#FACC15]'
                              : 'text-[#38BDF8]'
                          }
                        >
                          {entry.kind}
                        </span>
                      </td>
                      <td className="py-2.5 pr-3 text-[#CBD5E1]">{entry.message}</td>
                      <td className="py-2.5 pr-5 text-right whitespace-nowrap">
                        {entry.audioFilename ? (
                          <button
                            type="button"
                            onClick={() =>
                              void loadAudioPreviewByFilename(
                                entry.audioFilename!,
                                entry.event || entry.kind
                              )
                            }
                            className="inline-flex items-center gap-1 rounded border border-[#334155] bg-[#0B0F14] px-2 py-0.5 text-[11px] text-[#7DD3FC] hover:border-[#38BDF8] cursor-pointer"
                          >
                            <Play className="h-3 w-3" />
                            <span>Play</span>
                          </button>
                        ) : (
                          <span className="text-[#475569]">—</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
