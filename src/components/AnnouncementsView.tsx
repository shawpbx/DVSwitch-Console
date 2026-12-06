import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CalendarClock,
  Check,
  Copy,
  Download,
  Edit3,
  FileAudio,
  FolderOpen,
  Globe,
  Megaphone,
  Mic,
  Pause,
  Play,
  Plus,
  Radio,
  RefreshCw,
  RotateCw,
  Save,
  Search,
  Server,
  ShieldCheck,
  Sliders,
  Trash2,
  Upload,
  Volume2,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import type {
  AnnouncementAudioItem,
  AnnouncementExpirationAction,
  AnnouncementPlaybackMode,
  AnnouncementPlaybackResult,
  AnnouncementSchedule,
  AnnouncementStateResponse,
  AnnouncementTtsEngine,
  CompositeNodeTarget,
  CourtesyToneType,
  KokoroVoiceOption,
  NormalizationTarget,
  PiperCatalogVoice,
  PiperInstalledVoice,
  RemoteSiteRegistration,
} from '../types/dvswitch';
import { authFetch } from '../lib/auth';

const DEFAULT_KOKORO_VOICES: KokoroVoiceOption[] = [
  { id: 'af_heart', name: 'Heart', locale: 'en-US', langCode: 'en-us', gender: 'Female', grade: 'A' },
  { id: 'af_bella', name: 'Bella', locale: 'en-US', langCode: 'en-us', gender: 'Female', grade: 'A-' },
  { id: 'af_nicole', name: 'Nicole', locale: 'en-US', langCode: 'en-us', gender: 'Female', grade: 'B-' },
  { id: 'af_sarah', name: 'Sarah', locale: 'en-US', langCode: 'en-us', gender: 'Female', grade: 'C+' },
  { id: 'am_michael', name: 'Michael', locale: 'en-US', langCode: 'en-us', gender: 'Male', grade: 'C+' },
  { id: 'am_fenrir', name: 'Fenrir', locale: 'en-US', langCode: 'en-us', gender: 'Male', grade: 'C+' },
  { id: 'am_puck', name: 'Puck', locale: 'en-US', langCode: 'en-us', gender: 'Male', grade: 'C+' },
  { id: 'am_adam', name: 'Adam', locale: 'en-US', langCode: 'en-us', gender: 'Male', grade: 'F+' },
  { id: 'bf_emma', name: 'Emma', locale: 'en-GB', langCode: 'en-gb', gender: 'Female', grade: 'B-' },
  { id: 'bf_isabella', name: 'Isabella', locale: 'en-GB', langCode: 'en-gb', gender: 'Female', grade: 'C' },
  { id: 'bm_george', name: 'George', locale: 'en-GB', langCode: 'en-gb', gender: 'Male', grade: 'C' },
  { id: 'bm_fable', name: 'Fable', locale: 'en-GB', langCode: 'en-gb', gender: 'Male', grade: 'C' },
];

type AnnouncementTab = 'create' | 'library' | 'schedules' | 'voices' | 'sync';

interface AnnouncementsViewProps {
  username: string | null;
  role: 'admin' | 'announcement_manager';
  ttsEnabled?: boolean;
  syncEnabled?: boolean;
  onNotice?: (message: string) => void;
}

const DAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

const CRON_QUICK_PRESETS: Array<{
  label: string;
  minute: string;
  hour: string;
  dom: string;
  month: string;
  days: number[];
}> = [
  { label: 'Top of Hour', minute: '0', hour: '*', dom: '*', month: '*', days: [0, 1, 2, 3, 4, 5, 6] },
  { label: 'Every 30 min', minute: '*/30', hour: '*', dom: '*', month: '*', days: [0, 1, 2, 3, 4, 5, 6] },
  { label: 'Daytime Every 2h (7–21)', minute: '0', hour: '7-21/2', dom: '*', month: '*', days: [0, 1, 2, 3, 4, 5, 6] },
  { label: 'Daytime Every 30m (7–21)', minute: '*/30', hour: '7-21', dom: '*', month: '*', days: [0, 1, 2, 3, 4, 5, 6] },
  { label: 'Every 15m (8–20)', minute: '*/15', hour: '8-20', dom: '*', month: '*', days: [0, 1, 2, 3, 4, 5, 6] },
  { label: 'Morning & Evening (8,20)', minute: '0', hour: '8,20', dom: '*', month: '*', days: [0, 1, 2, 3, 4, 5, 6] },
  { label: 'Weekdays Noon', minute: '0', hour: '12', dom: '*', month: '*', days: [1, 2, 3, 4, 5] },
];

const MINUTE_CRON_OPTIONS: Array<{ value: string; label: string }> = [
  { value: '0', label: '0 — Top of the hour (:00)' },
  { value: '30', label: '30 — Half past (:30)' },
  { value: '*/5', label: '*/5 — Every 5 minutes' },
  { value: '*/10', label: '*/10 — Every 10 minutes' },
  { value: '*/15', label: '*/15 — Every 15 minutes' },
  { value: '*/20', label: '*/20 — Every 20 minutes' },
  { value: '*/30', label: '*/30 — Every 30 minutes' },
  { value: '0,30', label: '0,30 — At :00 and :30' },
  { value: '0,15,30,45', label: '0,15,30,45 — Quarter hours' },
  { value: '5-55/10', label: '5-55/10 — Every 10m offset :05' },
  { value: '*', label: '* — Every minute' },
];

const HOUR_CRON_OPTIONS: Array<{ value: string; label: string }> = [
  { value: '*', label: '* — Every hour (00–23)' },
  { value: '*/2', label: '*/2 — Every 2 hours' },
  { value: '*/3', label: '*/3 — Every 3 hours' },
  { value: '*/4', label: '*/4 — Every 4 hours' },
  { value: '*/6', label: '*/6 — Every 6 hours' },
  { value: '7-21', label: '7-21 — Daytime (07:00–21:00)' },
  { value: '7-21/2', label: '7-21/2 — Daytime every 2 hours' },
  { value: '7-21/3', label: '7-21/3 — Daytime every 3 hours' },
  { value: '8-20', label: '8-20 — Daytime (08:00–20:00)' },
  { value: '8-20/2', label: '8-20/2 — 08:00–20:00 every 2h' },
  { value: '8-18', label: '8-18 — Business hours (08–18)' },
  { value: '6-22/2', label: '6-22/2 — 06:00–22:00 every 2h' },
  { value: '8,12,18,20', label: '8,12,18,20 — 08, 12, 18, 20' },
  { value: '8,20', label: '8,20 — Morning & Evening' },
  { value: '12', label: '12 — Noon (12:00)' },
  { value: '19', label: '19 — Evening (19:00)' },
];

const DOM_CRON_OPTIONS: Array<{ value: string; label: string }> = [
  { value: '*', label: '* — Every day of month' },
  { value: '1', label: '1 — 1st of month' },
  { value: '1,15', label: '1,15 — 1st & 15th' },
  { value: '1-7', label: '1-7 — First week of month' },
  { value: '*/2', label: '*/2 — Every other day' },
];

const MONTH_CRON_OPTIONS: Array<{ value: string; label: string }> = [
  { value: '*', label: '* — Every month' },
  { value: '1,4,7,10', label: '1,4,7,10 — Quarterly' },
  { value: '6-11', label: '6-11 — Jun–Nov (Storm Season)' },
  { value: '6-8', label: '6-8 — Summer (Jun–Aug)' },
  { value: '11,12,1,2', label: '11,12,1,2 — Winter' },
];

function validateClientCronField(raw: string, min: number, max: number): string | null {
  const str = raw.trim();
  if (!str || str.length > 48 || /\s/.test(str)) {
    return `Enter 1–48 chars with no spaces (${min}–${max})`;
  }
  if (!/^[0-9*,/-]+$/.test(str)) {
    return 'Use only digits, *, /, -, and commas';
  }
  const parts = str.split(',');
  if (parts.length > 16) return 'Max 16 comma-separated entries';
  const maxStep = max - min + 1;
  for (const part of parts) {
    if (!part) return 'Empty item in list';
    const stepSplit = part.split('/');
    if (stepSplit.length > 2) return `Invalid step "${part}"`;
    const [base, stepStr] = stepSplit;
    if (stepStr !== undefined) {
      if (!/^\d{1,2}$/.test(stepStr)) return `Invalid step "/${stepStr}"`;
      const step = Number(stepStr);
      if (step < 1 || step > maxStep) return `Step must be 1–${maxStep}`;
    }
    if (base === '*') continue;
    if (base.includes('-')) {
      const rp = base.split('-');
      if (rp.length !== 2 || !/^\d{1,2}$/.test(rp[0]) || !/^\d{1,2}$/.test(rp[1])) {
        return `Invalid range "${base}"`;
      }
      const s = Number(rp[0]);
      const e = Number(rp[1]);
      if (s < min || s > max || e < min || e > max || s > e) {
        return `Range "${base}" must be within ${min}–${max}`;
      }
    } else {
      if (!/^\d{1,2}$/.test(base)) return `Invalid value "${base}"`;
      const v = Number(base);
      if (v < min || v > max) return `Value ${v} out of range (${min}–${max})`;
    }
  }
  return null;
}

function describeCronField(expr: string, unit: 'minute' | 'hour'): string {
  const t = expr.trim();
  if (t === '*') return unit === 'minute' ? 'Every minute' : 'Every hour';
  const everyStep = t.match(/^\*\/(\d{1,2})$/);
  if (everyStep) return `Every ${everyStep[1]} ${unit}s`;
  const rangeStep = t.match(/^(\d{1,2})-(\d{1,2})\/(\d{1,2})$/);
  if (rangeStep) {
    return unit === 'hour'
      ? `Hours ${rangeStep[1].padStart(2, '0')}–${rangeStep[2].padStart(2, '0')} every ${rangeStep[3]}h`
      : `Min :${rangeStep[1].padStart(2, '0')}–:${rangeStep[2].padStart(2, '0')} every ${rangeStep[3]}m`;
  }
  const rangeOnly = t.match(/^(\d{1,2})-(\d{1,2})$/);
  if (rangeOnly) {
    return unit === 'hour'
      ? `Hours ${rangeOnly[1].padStart(2, '0')}–${rangeOnly[2].padStart(2, '0')}`
      : `Min :${rangeOnly[1].padStart(2, '0')}–:${rangeOnly[2].padStart(2, '0')}`;
  }
  if (/^\d{1,2}$/.test(t)) {
    return unit === 'hour' ? `At ${t.padStart(2, '0')}:xx` : `At :${t.padStart(2, '0')}`;
  }
  return unit === 'hour' ? `Hours ${t}` : `Min ${t}`;
}

function formatScheduleSummary(sched: AnnouncementSchedule): { primary: string; cronLine: string } {
  if (sched.scheduleType === 'onetime' && sched.oneTimeAt) {
    const dt = new Date(sched.oneTimeAt);
    const cronLine = Number.isFinite(dt.getTime())
      ? `${dt.getMinutes()} ${dt.getHours()} ${dt.getDate()} ${dt.getMonth() + 1} *`
      : 'one-time';
    return { primary: `Once: ${dt.toLocaleString()}`, cronLine };
  }
  const minExpr = sched.cronMinute ?? String(sched.minute);
  const hrExpr = sched.cronHour ?? String(sched.hour);
  const domExpr = sched.cronDayOfMonth ?? '*';
  const monExpr = sched.cronMonth ?? '*';
  const dowExpr =
    sched.daysOfWeek.length === 0 || sched.daysOfWeek.length === 7
      ? '*'
      : sched.daysOfWeek.join(',');
  const cronLine = `${minExpr} ${hrExpr} ${domExpr} ${monExpr} ${dowExpr}`;

  const daysText =
    sched.daysOfWeek.length === 7 || sched.daysOfWeek.length === 0
      ? 'Daily'
      : sched.daysOfWeek.join(',') === '1,2,3,4,5'
      ? 'Weekdays'
      : sched.daysOfWeek.join(',') === '0,6'
      ? 'Weekends'
      : sched.daysOfWeek.map((d) => DAY_LABELS[d]).join(', ');

  if (/^\d{1,2}$/.test(hrExpr) && /^\d{1,2}$/.test(minExpr) && domExpr === '*' && monExpr === '*') {
    return {
      primary: `${daysText} @ ${hrExpr.padStart(2, '0')}:${minExpr.padStart(2, '0')}`,
      cronLine,
    };
  }
  return {
    primary: `${describeCronField(minExpr, 'minute')} · ${describeCronField(hrExpr, 'hour')} · ${daysText}`,
    cronLine,
  };
}

const COURTESY_TONE_LABELS: Record<CourtesyToneType, string> = {
  none: 'None',
  soft_two_tone: 'Soft Two-Tone Chime',
  repeater_beep: 'Repeater Alert Beep',
  nws_weather: 'NWS Weather Alert Tone',
  custom: 'Custom Tone File',
};

const NORM_LABELS: Record<NormalizationTarget, string> = {
  broadcast: 'Standard Broadcast',
  '-3dB': '-3 dB Peak',
  '-6dB': '-6 dB Peak',
};

function sanitizeClientFilename(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/\.(wav|mp3|ulaw)$/i, '')
    .replace(/[^a-z0-9_-]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^[_-]+|[_-]+$/g, '')
    .slice(0, 64);
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(new Error('Failed to read selected file.'));
    reader.readAsDataURL(file);
  });
}

export function AnnouncementsView({
  username,
  role,
  ttsEnabled = true,
  syncEnabled = true,
  onNotice,
}: AnnouncementsViewProps) {
  const [activeTab, setActiveTab] = useState<AnnouncementTab>(
    !ttsEnabled && syncEnabled ? 'sync' : 'create'
  );
  const [stateData, setStateData] = useState<AnnouncementStateResponse | null>(null);
  const [installedVoices, setInstalledVoices] = useState<PiperInstalledVoice[]>([]);
  const [catalogVoices, setCatalogVoices] = useState<PiperCatalogVoice[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Audio browser preview player
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const previewUrlRef = useRef<string | null>(null);
  const [playingAudioKey, setPlayingAudioKey] = useState<string | null>(null);

  // Tab 1: Create / Upload state
  const [createMode, setCreateMode] = useState<'tts' | 'upload'>('tts');
  const [ttsEngine, setTtsEngine] = useState<AnnouncementTtsEngine>('piper');
  const [ttsText, setTtsText] = useState('');
  const [outputFilename, setOutputFilename] = useState('');
  const [outputTitle, setOutputTitle] = useState('');
  const [selectedVoice, setSelectedVoice] = useState('');
  const [lengthScale, setLengthScale] = useState<number>(1.0);
  const [kokoroVoices, setKokoroVoices] = useState<KokoroVoiceOption[]>(DEFAULT_KOKORO_VOICES);
  const [selectedKokoroVoice, setSelectedKokoroVoice] = useState<string>('af_heart');
  const [kokoroSpeed, setKokoroSpeed] = useState<number>(1.0);
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const [normalizeEnabled, setNormalizeEnabled] = useState(true);
  const [normTarget, setNormTarget] = useState<NormalizationTarget>('broadcast');
  const [courtesyTone, setCourtesyTone] = useState<CourtesyToneType>('soft_two_tone');
  const [customToneFile, setCustomToneFile] = useState('');
  const [uploadingTone, setUploadingTone] = useState(false);
  const [creatingAudio, setCreatingAudio] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [lastCreatedAudio, setLastCreatedAudio] = useState<AnnouncementAudioItem | null>(null);
  const [lastCreatedEngine, setLastCreatedEngine] = useState<string | null>(null);
  const [installingEngine, setInstallingEngine] = useState(false);
  const [engineInstallSteps, setEngineInstallSteps] = useState<string[]>([]);
  const [installingKokoro, setInstallingKokoro] = useState(false);
  const [kokoroInstallSteps, setKokoroInstallSteps] = useState<string[]>([]);
  const [testingKokoroVoice, setTestingKokoroVoice] = useState(false);

  // Tab 2: Broadcast & Library state
  const [broadcastSelectedNodes, setBroadcastSelectedNodes] = useState<string[]>([]);
  const [broadcastCustomNode, setBroadcastCustomNode] = useState('');
  const [broadcastPlaybackMode, setBroadcastPlaybackMode] = useState<AnnouncementPlaybackMode>('localplay');
  const [playingId, setPlayingId] = useState<string | null>(null);
  const [lastPlaybackResult, setLastPlaybackResult] = useState<AnnouncementPlaybackResult | null>(null);
  const [confirmDeleteAnnId, setConfirmDeleteAnnId] = useState<string | null>(null);

  // Tab 3: Schedules & Expirations state
  const [editingScheduleId, setEditingScheduleId] = useState<string | null>(null);
  const [schedAudioId, setSchedAudioId] = useState('');
  const [schedTargetNodes, setSchedTargetNodes] = useState<string[]>([]);
  const [schedPlaybackMode, setSchedPlaybackMode] = useState<AnnouncementPlaybackMode>('localplay');
  const [schedType, setSchedType] = useState<'recurring' | 'onetime'>('recurring');
  const [schedDays, setSchedDays] = useState<number[]>([0, 1, 2, 3, 4, 5, 6]);
  const [schedCronMinute, setSchedCronMinute] = useState('0');
  const [schedCronHour, setSchedCronHour] = useState('19');
  const [schedCronDom, setSchedCronDom] = useState('*');
  const [schedCronMonth, setSchedCronMonth] = useState('*');
  const [schedOneTimeAt, setSchedOneTimeAt] = useState('');
  const [schedExpirationAction, setSchedExpirationAction] = useState<AnnouncementExpirationAction>('none');
  const [schedExpiresAt, setSchedExpiresAt] = useState('');
  const [schedError, setSchedError] = useState<string | null>(null);
  const [savingSchedule, setSavingSchedule] = useState(false);
  const [runningScheduleId, setRunningScheduleId] = useState<string | null>(null);

  // Tab 4: Piper Voice Manager state
  const [voicesDirInput, setVoicesDirInput] = useState('');
  const [voiceSearch, setVoiceSearch] = useState('');
  const [voiceLocaleFilter, setVoiceLocaleFilter] = useState('all');
  const [downloadingModel, setDownloadingModel] = useState<string | null>(null);
  const [downloadProgress, setDownloadProgress] = useState(0);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [customOnnxUrl, setCustomOnnxUrl] = useState('');
  const [customJsonUrl, setCustomJsonUrl] = useState('');
  const [customModelName, setCustomModelName] = useState('');
  const [testingVoiceModel, setTestingVoiceModel] = useState<string | null>(null);

  // Tab 5: Node Sync state
  const [primaryUrlDraft, setPrimaryUrlDraft] = useState('');
  const [newSiteName, setNewSiteName] = useState('');
  const [newSiteManualNodesText, setNewSiteManualNodesText] = useState('');
  const [addingSite, setAddingSite] = useState(false);
  const [editingSite, setEditingSite] = useState<RemoteSiteRegistration | null>(null);
  const [editSiteName, setEditSiteName] = useState('');
  const [editSiteNodesText, setEditSiteNodesText] = useState('');
  const [copiedSiteId, setCopiedSiteId] = useState<string | null>(null);

  // Satellite form state
  const [satPrimaryUrl, setSatPrimaryUrl] = useState('');
  const [satPairingToken, setSatPairingToken] = useState('');
  const [satSelectedLocalNodes, setSatSelectedLocalNodes] = useState<string[]>([]);
  const [satPollInterval, setSatPollInterval] = useState(10);
  const [satAllowSelfSigned, setSatAllowSelfSigned] = useState(true);
  const [testingSatSync, setTestingSatSync] = useState(false);
  const satFormInitRef = useRef(false);

  const loadAll = useCallback(async (silent = false, syncSatForm = false) => {
    if (!silent) setLoading(true);
    if (!silent) setError(null);
    try {
      const [stateRes, voicesRes, kokoroRes] = await Promise.all([
        authFetch('/api/announcements/state', { cache: 'no-store' }),
        authFetch('/api/announcements/voices', { cache: 'no-store' }),
        authFetch('/api/announcements/kokoro/voices', { cache: 'no-store' }),
      ]);
      const stateBody = (await stateRes.json().catch(() => ({}))) as AnnouncementStateResponse & {
        error?: string;
      };
      if (!stateRes.ok) {
        throw new Error(stateBody.error || `HTTP ${stateRes.status}`);
      }
      setStateData(stateBody);
      setPrimaryUrlDraft((prev) => prev || stateBody.sync.primaryPublicUrl || '');
      setVoicesDirInput((prev) => prev || stateBody.piperVoicesDir || '');
      if (!satFormInitRef.current || syncSatForm) {
        satFormInitRef.current = true;
        setSatPrimaryUrl(stateBody.sync.satellite.primaryUrl || '');
        setSatPairingToken(stateBody.sync.satellite.pairingToken || '');
        setSatPollInterval(stateBody.sync.satellite.pollIntervalSec || 10);
        setSatAllowSelfSigned(stateBody.sync.satellite.allowSelfSignedTls !== false);
        setSatSelectedLocalNodes(
          stateBody.sync.satellite.selectedLocalNodes.length > 0
            ? stateBody.sync.satellite.selectedLocalNodes
            : stateBody.localDiscoveredNodes.map((n) => n.node)
        );
      }

      // Keep selected broadcast nodes valid
      const allowedKeys = new Set(stateBody.nodes.map((n) => n.key));
      setBroadcastSelectedNodes((prev) => {
        const kept = prev.filter((k) => allowedKeys.has(k));
        return kept.length > 0 ? kept : stateBody.nodes.slice(0, 1).map((n) => n.key);
      });
      setSchedAudioId((prev) =>
        prev && stateBody.announcements.some((a) => a.id === prev)
          ? prev
          : stateBody.announcements[0]?.id ?? ''
      );

      if (voicesRes.ok) {
        const vBody = (await voicesRes.json()) as {
          voicesDir: string;
          installed: PiperInstalledVoice[];
          catalog: PiperCatalogVoice[];
        };
        setInstalledVoices(vBody.installed ?? []);
        setCatalogVoices(vBody.catalog ?? []);
        setSelectedVoice((prev) =>
          prev && (vBody.installed ?? []).some((v) => v.modelName === prev)
            ? prev
            : vBody.installed?.[0]?.modelName ?? ''
        );
      }
      if (kokoroRes.ok) {
        const kBody = (await kokoroRes.json().catch(() => ({}))) as {
          voices?: KokoroVoiceOption[];
        };
        if (Array.isArray(kBody.voices) && kBody.voices.length > 0) {
          setKokoroVoices(kBody.voices);
        }
      }
    } catch (err) {
      if (!silent) {
        setError((err as Error).message || 'Unable to load Announcement Manager.');
      }
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll(false, true);
    return () => {
      if (previewUrlRef.current) {
        URL.revokeObjectURL(previewUrlRef.current);
      }
    };
  }, [loadAll]);

  // Periodically refresh synced state, schedules, audio library, and Sync Activity Log in the background
  useEffect(() => {
    const timer = window.setInterval(() => {
      void loadAll(true, false);
    }, 10_000);
    return () => window.clearInterval(timer);
  }, [loadAll]);

  const nodesBySite = useMemo(() => {
    const groups = new Map<
      string,
      { siteId: string; siteName: string; isLocal: boolean; online: boolean; lastSeen?: string | null; nodes: CompositeNodeTarget[] }
    >();
    for (const node of stateData?.nodes ?? []) {
      let g = groups.get(node.siteId);
      if (!g) {
        g = {
          siteId: node.siteId,
          siteName: node.siteName,
          isLocal: node.isLocal,
          online: node.online,
          lastSeen: node.lastSeen,
          nodes: [],
        };
        groups.set(node.siteId, g);
      }
      g.nodes.push(node);
    }
    return Array.from(groups.values());
  }, [stateData?.nodes]);

  const nodeLookup = useMemo(() => {
    const map = new Map<string, CompositeNodeTarget>();
    for (const n of stateData?.nodes ?? []) map.set(n.key, n);
    return map;
  }, [stateData?.nodes]);

  const formatNodeBadge = (key: string): string => {
    const n = nodeLookup.get(key);
    if (n) return `${n.nodeNumber} (${n.slug}) — [${n.siteName}]`;
    return key;
  };

  // Browser audio preview helper (uses authenticated Bearer fetch -> Blob URL)
  const playPreviewAudio = async (key: string, url: string, postBody?: Record<string, unknown>) => {
    if (playingAudioKey === key) {
      audioRef.current?.pause();
      setPlayingAudioKey(null);
      return;
    }
    try {
      const res = await authFetch(url, {
        method: postBody ? 'POST' : 'GET',
        headers: postBody ? { 'Content-Type': 'application/json' } : undefined,
        body: postBody ? JSON.stringify(postBody) : undefined,
      });
      if (!res.ok) {
        const errBody = (await res.json().catch(() => ({}))) as { error?: string };
        onNotice?.(errBody.error || 'Unable to preview audio file.');
        return;
      }
      const blob = await res.blob();
      if (previewUrlRef.current) {
        URL.revokeObjectURL(previewUrlRef.current);
      }
      const objUrl = URL.createObjectURL(blob);
      previewUrlRef.current = objUrl;
      if (!audioRef.current) {
        audioRef.current = new Audio();
      }
      audioRef.current.src = objUrl;
      audioRef.current.onended = () => setPlayingAudioKey(null);
      audioRef.current.onerror = () => setPlayingAudioKey(null);
      setPlayingAudioKey(key);
      await audioRef.current.play();
    } catch {
      setPlayingAudioKey(null);
      onNotice?.('Browser audio playback failed.');
    }
  };

  // ==========================================================================
  // Tab 1 Handlers: Create TTS / Upload Audio / Custom Chime
  // ==========================================================================

  const handleUploadCustomTone = async (file: File) => {
    setUploadingTone(true);
    try {
      const dataBase64 = await fileToBase64(file);
      const res = await authFetch('/api/announcements/custom-tones', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ originalName: file.name, dataBase64 }),
      });
      const data = (await res.json().catch(() => ({}))) as { filename?: string; error?: string };
      if (!res.ok || !data.filename) {
        onNotice?.(data.error || 'Failed to upload custom tone.');
        return;
      }
      setCustomToneFile(data.filename);
      setCourtesyTone('custom');
      onNotice?.(`Uploaded custom courtesy tone "${data.filename}".`);
      await loadAll(true);
    } finally {
      setUploadingTone(false);
    }
  };

  const handleInstallTtsEngine = async () => {
    setInstallingEngine(true);
    setError(null);
    setCreateError(null);
    setEngineInstallSteps(['Installing Piper TTS engine, sox/ffmpeg, and default voice model…']);
    try {
      const res = await authFetch('/api/announcements/tts/install-engine', {
        method: 'POST',
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        message?: string;
        error?: string;
        steps?: string[];
      };
      if (Array.isArray(data.steps) && data.steps.length > 0) {
        setEngineInstallSteps(data.steps);
      }
      if (!res.ok || !data.ok) {
        const msg = data.error || data.message || 'Piper TTS engine installation failed.';
        setError(msg);
        setCreateError(msg);
        return;
      }
      onNotice?.(data.message || 'Piper TTS engine installed and ready.');
      await loadAll(true);
    } catch (err) {
      const msg = (err as Error).message || 'Unable to reach backend to install Piper TTS.';
      setError(msg);
      setCreateError(msg);
    } finally {
      setInstallingEngine(false);
    }
  };

  const handleInstallKokoroEngine = async () => {
    setInstallingKokoro(true);
    setError(null);
    setCreateError(null);
    setKokoroInstallSteps([
      'Installing Kokoro-82M runtime (/opt/kokoro/venv) and v1.0 model files (~340 MB)… this may take 2–4 minutes.',
    ]);
    try {
      const res = await authFetch('/api/announcements/tts/install-kokoro', {
        method: 'POST',
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        message?: string;
        error?: string;
        steps?: string[];
      };
      if (Array.isArray(data.steps) && data.steps.length > 0) {
        setKokoroInstallSteps(data.steps);
      }
      if (!res.ok || !data.ok) {
        const msg = data.error || data.message || 'Kokoro-82M installation failed.';
        setError(msg);
        setCreateError(msg);
        return;
      }
      onNotice?.(data.message || 'Kokoro-82M installed and ready.');
      await loadAll(true);
    } catch (err) {
      const msg = (err as Error).message || 'Unable to reach backend to install Kokoro-82M.';
      setError(msg);
      setCreateError(msg);
    } finally {
      setInstallingKokoro(false);
    }
  };

  const handleCreateOrUpload = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreatingAudio(true);
    setError(null);
    setCreateError(null);
    try {
      if (createMode === 'tts') {
        if (!ttsText.trim()) {
          const msg = 'Enter the announcement script text to synthesize.';
          setError(msg);
          setCreateError(msg);
          return;
        }
        const res = await authFetch('/api/announcements/tts', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            text: ttsText.trim(),
            filename: outputFilename.trim() || undefined,
            title: outputTitle.trim() || undefined,
            ttsEngine,
            voiceModel:
              ttsEngine === 'kokoro'
                ? selectedKokoroVoice || 'af_heart'
                : selectedVoice || undefined,
            lengthScale: ttsEngine === 'piper' ? lengthScale : undefined,
            kokoroSpeed: ttsEngine === 'kokoro' ? kokoroSpeed : undefined,
            normalized: normalizeEnabled,
            normalizationTarget: normTarget,
            courtesyTone,
            customToneFilename: courtesyTone === 'custom' ? customToneFile : undefined,
          }),
        });
        const data = (await res.json().catch(() => ({}))) as {
          announcement?: AnnouncementAudioItem;
          engineUsed?: string;
          error?: string;
        };
        if (!res.ok || !data.announcement) {
          const msg = data.error || 'Failed to generate TTS announcement.';
          setError(msg);
          setCreateError(msg);
          return;
        }
        setLastCreatedAudio(data.announcement);
        setLastCreatedEngine(data.engineUsed || null);
        setTtsText('');
        setOutputFilename('');
        setOutputTitle('');
        onNotice?.(`Generated "${data.announcement.filename}.wav" & ".ulaw" (8 kHz mono).`);
        await loadAll(true);
      } else {
        if (!uploadFile) {
          const msg = 'Select a .wav or .mp3 audio file to upload.';
          setError(msg);
          setCreateError(msg);
          return;
        }
        const dataBase64 = await fileToBase64(uploadFile);
        const res = await authFetch('/api/announcements/upload', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            originalName: uploadFile.name,
            filename: outputFilename.trim() || undefined,
            title: outputTitle.trim() || undefined,
            dataBase64,
            normalized: normalizeEnabled,
            normalizationTarget: normTarget,
            courtesyTone,
            customToneFilename: courtesyTone === 'custom' ? customToneFile : undefined,
          }),
        });
        const data = (await res.json().catch(() => ({}))) as {
          announcement?: AnnouncementAudioItem;
          error?: string;
        };
        if (!res.ok || !data.announcement) {
          const msg = data.error || 'Failed to process uploaded audio.';
          setError(msg);
          setCreateError(msg);
          return;
        }
        setLastCreatedAudio(data.announcement);
        setLastCreatedEngine('Uploaded Audio');
        setUploadFile(null);
        setOutputFilename('');
        setOutputTitle('');
        onNotice?.(`Processed & saved "${data.announcement.filename}.wav" & ".ulaw".`);
        await loadAll(true);
      }
    } catch (err) {
      const msg = (err as Error).message || 'Unexpected error saving announcement.';
      setError(msg);
      setCreateError(msg);
    } finally {
      setCreatingAudio(false);
    }
  };

  // ==========================================================================
  // Tab 2 Handlers: Play Now, Toggle Status, Delete
  // ==========================================================================

  const handlePlayNow = async (
    item: AnnouncementAudioItem,
    modeOverride?: AnnouncementPlaybackMode,
    targetNodesOverride?: string[]
  ) => {
    const modeToUse: AnnouncementPlaybackMode = modeOverride ?? broadcastPlaybackMode;
    const nodesToUse =
      targetNodesOverride ??
      (broadcastSelectedNodes.length > 0
        ? broadcastSelectedNodes
        : broadcastCustomNode.trim()
        ? []
        : stateData?.nodes.slice(0, 1).map((n) => n.key) ?? []);

    if (nodesToUse.length === 0 && !broadcastCustomNode.trim()) {
      onNotice?.('Select at least one target ASL node above before broadcasting.');
      return;
    }
    setPlayingId(`${item.id}:${modeToUse}`);
    setLastPlaybackResult(null);
    try {
      const res = await authFetch('/api/announcements/play', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          audioId: item.id,
          targetNodes: nodesToUse,
          customLocalNode:
            !targetNodesOverride && stateData?.canUseCustomNode
              ? broadcastCustomNode.trim()
              : undefined,
          playbackMode: modeToUse,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as AnnouncementPlaybackResult & {
        error?: string;
      };
      if (!res.ok) {
        onNotice?.(data.error || 'Broadcast failed.');
        return;
      }
      setLastPlaybackResult(data);
      const localCount = data.executedLocal.length;
      const remoteCount = data.queuedRemote.length;
      const modeLabel = modeToUse === 'playback' ? 'Global · rpt playback' : 'Local · rpt localplay';
      const errSuffix = data.errors.length > 0 ? ` (${data.errors.length} error: ${data.errors[0]})` : '';
      onNotice?.(
        `Broadcast "${item.filename}" (${modeLabel}): ${localCount} local node(s) played, ${remoteCount} remote Satellite node(s) queued.${errSuffix}`
      );
      await loadAll(true);
    } catch (err) {
      onNotice?.(`Broadcast failed: ${(err as Error).message || 'Network error'}`);
    } finally {
      setPlayingId(null);
    }
  };

  const handleToggleAnnouncementStatus = async (item: AnnouncementAudioItem) => {
    const nextStatus = item.status === 'active' ? 'disabled' : 'active';
    const res = await authFetch(`/api/announcements/${encodeURIComponent(item.id)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: nextStatus }),
    });
    if (res.ok) {
      onNotice?.(`${nextStatus === 'active' ? 'Enabled' : 'Disabled'} "${item.filename}".`);
      await loadAll(true);
    }
  };

  const handleDeleteAnnouncement = async (item: AnnouncementAudioItem) => {
    const res = await authFetch(`/api/announcements/${encodeURIComponent(item.id)}`, {
      method: 'DELETE',
    });
    if (res.ok) {
      setConfirmDeleteAnnId(null);
      onNotice?.(`Deleted "${item.filename}" and any linked schedules.`);
      await loadAll(true);
    }
  };

  // ==========================================================================
  // Tab 3 Handlers: Schedule CRUD
  // ==========================================================================

  const resetScheduleForm = () => {
    setEditingScheduleId(null);
    setSchedAudioId(stateData?.announcements[0]?.id ?? '');
    setSchedTargetNodes([]);
    setSchedPlaybackMode('localplay');
    setSchedType('recurring');
    setSchedDays([0, 1, 2, 3, 4, 5, 6]);
    setSchedCronMinute('0');
    setSchedCronHour('19');
    setSchedCronDom('*');
    setSchedCronMonth('*');
    setSchedOneTimeAt('');
    setSchedExpirationAction('none');
    setSchedExpiresAt('');
    setSchedError(null);
  };

  const toLocalDateTimeInput = (iso: string | null | undefined): string => {
    if (!iso) return '';
    const d = new Date(iso);
    if (!Number.isFinite(d.getTime())) return '';
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  };

  const startEditSchedule = (sched: AnnouncementSchedule) => {
    setEditingScheduleId(sched.id);
    setSchedAudioId(sched.audioId);
    setSchedTargetNodes([...sched.targetNodes]);
    setSchedPlaybackMode(sched.playbackMode);
    setSchedType(sched.scheduleType);
    setSchedDays([...sched.daysOfWeek]);
    setSchedCronMinute(sched.cronMinute ?? String(sched.minute));
    setSchedCronHour(sched.cronHour ?? String(sched.hour));
    setSchedCronDom(sched.cronDayOfMonth ?? '*');
    setSchedCronMonth(sched.cronMonth ?? '*');
    setSchedOneTimeAt(toLocalDateTimeInput(sched.oneTimeAt));
    setSchedExpirationAction(sched.expirationAction);
    setSchedExpiresAt(toLocalDateTimeInput(sched.expiresAt));
    setSchedError(null);
  };

  const handleSaveSchedule = async (e: React.FormEvent) => {
    e.preventDefault();
    setSchedError(null);
    if (!schedAudioId) {
      const msg = 'Select a saved announcement audio file.';
      setSchedError(msg);
      onNotice?.(msg);
      return;
    }
    if (schedTargetNodes.length === 0) {
      const msg = 'Select at least one target ASL node.';
      setSchedError(msg);
      onNotice?.(msg);
      return;
    }
    if (schedType === 'recurring') {
      const minErr = validateClientCronField(schedCronMinute, 0, 59);
      if (minErr) {
        setSchedError(`Minute field: ${minErr}`);
        return;
      }
      const hrErr = validateClientCronField(schedCronHour, 0, 23);
      if (hrErr) {
        setSchedError(`Hour field: ${hrErr}`);
        return;
      }
      const domErr = validateClientCronField(schedCronDom || '*', 1, 31);
      if (domErr) {
        setSchedError(`Day of Month field: ${domErr}`);
        return;
      }
      const monErr = validateClientCronField(schedCronMonth || '*', 1, 12);
      if (monErr) {
        setSchedError(`Month field: ${monErr}`);
        return;
      }
    }

    setSavingSchedule(true);
    try {
      const endpoint = editingScheduleId
        ? `/api/announcements/schedules/${encodeURIComponent(editingScheduleId)}`
        : '/api/announcements/schedules';
      const method = editingScheduleId ? 'PUT' : 'POST';
      const firstHr = Number(schedCronHour.match(/\d{1,2}/)?.[0] ?? '0');
      const firstMin = Number(schedCronMinute.match(/\d{1,2}/)?.[0] ?? '0');
      const res = await authFetch(endpoint, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          audioId: schedAudioId,
          targetNodes: schedTargetNodes,
          playbackMode: schedPlaybackMode,
          scheduleType: schedType,
          daysOfWeek: schedDays,
          hour: Number.isFinite(firstHr) ? firstHr : 0,
          minute: Number.isFinite(firstMin) ? firstMin : 0,
          cronMinute: schedCronMinute.trim() || '0',
          cronHour: schedCronHour.trim() || '*',
          cronDayOfMonth: schedCronDom.trim() || '*',
          cronMonth: schedCronMonth.trim() || '*',
          oneTimeAt: schedType === 'onetime' && schedOneTimeAt ? new Date(schedOneTimeAt).toISOString() : null,
          expirationAction: schedExpirationAction,
          expiresAt:
            schedExpirationAction !== 'none' && schedExpiresAt
              ? new Date(schedExpiresAt).toISOString()
              : null,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        const msg = data.error || 'Unable to save schedule.';
        setSchedError(msg);
        onNotice?.(msg);
        return;
      }
      onNotice?.(editingScheduleId ? 'Updated scheduled announcement.' : 'Created scheduled announcement & updated crontab.');
      resetScheduleForm();
      await loadAll(true);
    } finally {
      setSavingSchedule(false);
    }
  };

  const handleToggleScheduleStatus = async (sched: AnnouncementSchedule) => {
    const nextStatus = sched.status === 'active' ? 'disabled' : 'active';
    const res = await authFetch(`/api/announcements/schedules/${encodeURIComponent(sched.id)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: nextStatus }),
    });
    if (res.ok) {
      onNotice?.(`${nextStatus === 'active' ? 'Enabled' : 'Disabled'} schedule for "${sched.audioTitle}".`);
      await loadAll(true);
    }
  };

  const handleToggleSchedulePlaybackMode = async (sched: AnnouncementSchedule) => {
    const nextMode: AnnouncementPlaybackMode =
      sched.playbackMode === 'playback' ? 'localplay' : 'playback';
    const res = await authFetch(`/api/announcements/schedules/${encodeURIComponent(sched.id)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ playbackMode: nextMode }),
    });
    if (res.ok) {
      onNotice?.(
        `Switched "${sched.audioTitle}" schedule to ${
          nextMode === 'playback' ? 'Global Playback (rpt playback)' : 'Local Playback (rpt localplay)'
        } & synced crontab.`
      );
      await loadAll(true);
    } else {
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      onNotice?.(data.error || 'Unable to update schedule playback mode.');
    }
  };

  const handleRunScheduleNow = async (sched: AnnouncementSchedule) => {
    if (sched.targetNodes.length === 0) {
      onNotice?.('This schedule has no target ASL nodes configured.');
      return;
    }
    setRunningScheduleId(sched.id);
    try {
      const res = await authFetch('/api/announcements/play', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          audioId: sched.audioId,
          targetNodes: sched.targetNodes,
          playbackMode: sched.playbackMode,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as AnnouncementPlaybackResult & {
        error?: string;
      };
      if (!res.ok) {
        onNotice?.(data.error || 'Failed to trigger scheduled announcement.');
        return;
      }
      const modeLabel =
        sched.playbackMode === 'playback' ? 'Global · rpt playback' : 'Local · rpt localplay';
      const errSuffix =
        data.errors.length > 0 ? ` (${data.errors.length} error: ${data.errors[0]})` : '';
      onNotice?.(
        `Ran "${sched.audioFilename}" (${modeLabel}): ${data.executedLocal.length} local played, ${data.queuedRemote.length} remote queued.${errSuffix}`
      );
      await loadAll(true);
    } catch (err) {
      onNotice?.(`Failed to trigger announcement: ${(err as Error).message || 'Network error'}`);
    } finally {
      setRunningScheduleId(null);
    }
  };

  const handleDeleteSchedule = async (sched: AnnouncementSchedule) => {
    const res = await authFetch(`/api/announcements/schedules/${encodeURIComponent(sched.id)}`, {
      method: 'DELETE',
    });
    if (res.ok) {
      onNotice?.(`Deleted schedule for "${sched.audioTitle}".`);
      await loadAll(true);
    }
  };

  // ==========================================================================
  // Tab 4 Handlers: Piper Voice Manager
  // ==========================================================================

  const handleDownloadVoice = async (opts: {
    modelName?: string;
    onnxUrl?: string;
    jsonUrl?: string;
  }) => {
    const label = opts.modelName || 'custom';
    setVoiceError(null);
    setDownloadingModel(label);
    setDownloadProgress(10);
    const timer = window.setInterval(() => {
      setDownloadProgress((p) => (p < 92 ? Math.min(92, p + (p < 50 ? 6 : 2)) : p));
    }, 900);
    try {
      const res = await authFetch('/api/announcements/voices/download', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(opts),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string; installed?: PiperInstalledVoice[] };
      if (!res.ok) {
        const msg = data.error || `Voice download failed (HTTP ${res.status}).`;
        setVoiceError(msg);
        onNotice?.(msg);
        return;
      }
      setDownloadProgress(100);
      setCustomOnnxUrl('');
      setCustomJsonUrl('');
      setCustomModelName('');
      onNotice?.(`Downloaded & verified Piper voice "${label}" (.onnx + .onnx.json).`);
      await loadAll(true);
    } catch (err) {
      const msg = `Voice download failed for "${label}": ${(err as Error).message || 'Connection interrupted or timed out.'}`;
      setVoiceError(msg);
      onNotice?.(msg);
    } finally {
      window.clearInterval(timer);
      window.setTimeout(() => {
        setDownloadingModel(null);
        setDownloadProgress(0);
      }, 450);
    }
  };

  const handleDeleteVoice = async (modelName: string) => {
    const res = await authFetch(`/api/announcements/voices/${encodeURIComponent(modelName)}`, {
      method: 'DELETE',
    });
    if (res.ok) {
      onNotice?.(`Removed Piper voice "${modelName}".`);
      await loadAll(true);
    }
  };

  const handleSaveVoicesDir = async () => {
    const res = await authFetch('/api/announcements/voices/config', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ voicesDir: voicesDirInput.trim() }),
    });
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    if (!res.ok) {
      onNotice?.(data.error || 'Unable to update Piper voices directory.');
      return;
    }
    onNotice?.('Updated Piper voices directory path.');
    await loadAll(true);
  };

  const filteredCatalog = useMemo(() => {
    const q = voiceSearch.trim().toLowerCase();
    return catalogVoices.filter((v) => {
      if (voiceLocaleFilter !== 'all' && v.locale !== voiceLocaleFilter) return false;
      if (!q) return true;
      return (
        v.modelName.toLowerCase().includes(q) ||
        v.voiceName.toLowerCase().includes(q) ||
        v.languageLabel.toLowerCase().includes(q) ||
        v.quality.toLowerCase().includes(q)
      );
    });
  }, [catalogVoices, voiceLocaleFilter, voiceSearch]);

  const availableLocales = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of catalogVoices) map.set(c.locale, c.languageLabel);
    return Array.from(map.entries());
  }, [catalogVoices]);

  // ==========================================================================
  // Tab 5 Handlers: Primary / Satellite Multi-Site Sync
  // ==========================================================================

  const parseManualNodesText = (raw: string) => {
    return raw
      .split(/[\n,]+/)
      .map((entry) => entry.trim())
      .filter(Boolean)
      .map((entry) => {
        const [nodePart, slugPart] = entry.split(/[:/|\s]+/);
        const node = (nodePart ?? '').replace(/\D/g, '');
        const slug = (slugPart ?? `node_${node}`).replace(/[^a-zA-Z0-9_-]/g, '_');
        return { node, slug };
      })
      .filter((x) => x.node.length > 0);
  };

  const handleSwitchSyncMode = async (mode: 'primary' | 'satellite') => {
    const res = await authFetch('/api/announcements/sync/config', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode, primaryPublicUrl: primaryUrlDraft.trim() || undefined }),
    });
    if (res.ok) {
      onNotice?.(`Switched Console Sync to ${mode === 'primary' ? 'Primary (Hub)' : 'Satellite (Pull)'} mode.`);
      await loadAll(true);
    }
  };

  const handleSavePrimaryUrl = async () => {
    const res = await authFetch('/api/announcements/sync/config', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ primaryPublicUrl: primaryUrlDraft.trim() }),
    });
    const data = (await res.json().catch(() => ({}))) as {
      sync?: { primaryPublicUrl?: string };
      error?: string;
    };
    if (!res.ok) {
      onNotice?.(data.error || 'Invalid Primary URL.');
      return;
    }
    if (data.sync?.primaryPublicUrl) {
      setPrimaryUrlDraft(data.sync.primaryPublicUrl);
    }
    onNotice?.('Saved Primary Console URL for Satellite pairing.');
    await loadAll(true);
  };

  const handleAddSite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newSiteName.trim()) {
      onNotice?.('Enter a friendly Site Name (e.g. "Elsinore Peak").');
      return;
    }
    setAddingSite(true);
    try {
      const manualNodes = parseManualNodesText(newSiteManualNodesText);
      const res = await authFetch('/api/announcements/sync/sites', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ siteName: newSiteName.trim(), manualNodes }),
      });
      const data = (await res.json().catch(() => ({}))) as { site?: RemoteSiteRegistration; error?: string };
      if (!res.ok || !data.site) {
        onNotice?.(data.error || 'Unable to register remote site.');
        return;
      }
      setNewSiteName('');
      setNewSiteManualNodesText('');
      onNotice?.(`Registered site "${data.site.siteName}" (${data.site.siteId}) with fresh Pairing Token.`);
      await loadAll(true);
    } finally {
      setAddingSite(false);
    }
  };

  const handleSaveEditedSite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingSite) return;
    const manualNodes = parseManualNodesText(editSiteNodesText);
    const res = await authFetch(`/api/announcements/sync/sites/${encodeURIComponent(editingSite.siteId)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ siteName: editSiteName.trim(), manualNodes }),
    });
    if (res.ok) {
      setEditingSite(null);
      onNotice?.(`Updated site "${editSiteName.trim()}".`);
      await loadAll(true);
    }
  };

  const handleRotateSiteToken = async (site: RemoteSiteRegistration) => {
    const res = await authFetch(
      `/api/announcements/sync/sites/${encodeURIComponent(site.siteId)}/rotate-token`,
      { method: 'POST' }
    );
    if (res.ok) {
      onNotice?.(`Rotated Pairing Token for "${site.siteName}".`);
      await loadAll(true);
    }
  };

  const handleDeleteSite = async (site: RemoteSiteRegistration) => {
    const res = await authFetch(`/api/announcements/sync/sites/${encodeURIComponent(site.siteId)}`, {
      method: 'DELETE',
    });
    if (res.ok) {
      onNotice?.(`Removed remote site "${site.siteName}".`);
      await loadAll(true);
    }
  };

  const copyPairingToken = async (site: RemoteSiteRegistration) => {
    try {
      await navigator.clipboard.writeText(site.pairingToken);
      setCopiedSiteId(`${site.siteId}:token`);
      onNotice?.(`Copied Pairing Token for "${site.siteName}".`);
      window.setTimeout(() => setCopiedSiteId(null), 2000);
    } catch {
      onNotice?.('Copy failed — select and copy manually.');
    }
  };

  const copyPairingBundle = async (site: RemoteSiteRegistration) => {
    const primaryUrl = stateData?.sync.primaryPublicUrl || window.location.origin;
    const text = `Primary URL: ${primaryUrl}\nSite ID: ${site.siteId}\nPairing Token: ${site.pairingToken}`;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedSiteId(`${site.siteId}:bundle`);
      onNotice?.(`Copied Primary URL & Pairing Token bundle for "${site.siteName}".`);
      window.setTimeout(() => setCopiedSiteId(null), 2000);
    } catch {
      onNotice?.('Copy failed — select and copy manually.');
    }
  };

  const handleSatelliteTokenChange = (raw: string) => {
    const urlMatch = raw.match(/Primary\s*URL\s*:\s*(https?:\/\/[^\s]+)/i);
    const tokenMatch =
      raw.match(/\bdvs_pair_[a-zA-Z0-9_-]{8,96}\b/) ||
      raw.match(/Pairing\s*Token\s*:\s*([^\s]+)/i);

    if (urlMatch?.[1] && !satPrimaryUrl.trim()) {
      setSatPrimaryUrl(urlMatch[1].trim());
    }

    if (tokenMatch) {
      const extracted = (tokenMatch[1] ?? tokenMatch[0]).trim();
      setSatPairingToken(extracted);
      if (raw.trim() !== extracted) {
        onNotice?.(
          urlMatch?.[1]
            ? 'Extracted Pairing Token and Primary URL from pasted bundle.'
            : 'Extracted Pairing Token from pasted text.'
        );
      }
      return;
    }

    setSatPairingToken(raw.replace(/^Bearer\s+/i, ''));
  };

  const handleTestAndSaveSatellite = async (e: React.FormEvent) => {
    e.preventDefault();
    setTestingSatSync(true);
    try {
      const res = await authFetch('/api/announcements/sync/test-connection', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          primaryUrl: satPrimaryUrl.trim(),
          pairingToken: satPairingToken.trim(),
          selectedLocalNodes: satSelectedLocalNodes,
          pollIntervalSec: satPollInterval,
          allowSelfSignedTls: satAllowSelfSigned,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) {
        onNotice?.(data.error || 'Satellite connection test failed.');
      } else {
        onNotice?.('Satellite connected to Primary Console and synced successfully.');
      }
      await loadAll(true, true);
    } finally {
      setTestingSatSync(false);
    }
  };

  // ==========================================================================
  // Reusable Site-Grouped Multi-Node Checkbox Selector
  // ==========================================================================

  const renderGroupedNodeSelector = (
    selectedKeys: string[],
    onChange: (next: string[]) => void,
    label: string
  ) => {
    const allKeys = (stateData?.nodes ?? []).map((n) => n.key);
    const allSelected = allKeys.length > 0 && allKeys.every((k) => selectedKeys.includes(k));

    const toggleKey = (key: string) => {
      onChange(
        selectedKeys.includes(key)
          ? selectedKeys.filter((k) => k !== key)
          : [...selectedKeys, key]
      );
    };

    const toggleSite = (nodes: CompositeNodeTarget[]) => {
      const keys = nodes.map((n) => n.key);
      const siteAll = keys.every((k) => selectedKeys.includes(k));
      if (siteAll) {
        onChange(selectedKeys.filter((k) => !keys.includes(k)));
      } else {
        onChange(Array.from(new Set([...selectedKeys, ...keys])));
      }
    };

    return (
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-semibold text-[#EEF2F6]">
            {label}{' '}
            <span className="font-mono font-normal text-[#38BDF8]">
              ({selectedKeys.length}/{allKeys.length} selected)
            </span>
          </span>
          {allKeys.length > 0 && (
            <button
              type="button"
              onClick={() => onChange(allSelected ? [] : allKeys)}
              className="rounded border border-[#222B38] bg-[#0B0F14] px-2.5 py-1 text-[11px] font-medium text-[#38BDF8] hover:border-[#38BDF8] cursor-pointer"
            >
              {allSelected ? 'Clear All' : 'Select All Allowed Nodes'}
            </button>
          )}
        </div>

        {nodesBySite.length === 0 ? (
          <div className="rounded-md border border-dashed border-[#2A3544] bg-[#0B0F14] px-4 py-4 text-xs text-[#94A3B8]">
            No ASL nodes are currently assigned to your account. Contact a console administrator to assign allowed nodes.
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-2.5 lg:grid-cols-2">
            {nodesBySite.map((group) => {
              const siteAll = group.nodes.every((n) => selectedKeys.includes(n.key));
              return (
                <div
                  key={group.siteId}
                  className="rounded-md border border-[#222B38] bg-[#0B0F14] p-3 space-y-2"
                >
                  <div className="flex items-center justify-between gap-2 border-b border-[#1E2734] pb-1.5">
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className={`h-2 w-2 shrink-0 rounded-full ${
                          group.online ? 'bg-[#22C55E]' : 'bg-[#EF4444]'
                        }`}
                      />
                      <span className="text-xs font-semibold text-[#EEF2F6] truncate">
                        {group.siteName}
                      </span>
                      <span
                        className={`rounded px-1.5 py-0.5 font-mono text-[10px] ${
                          group.online
                            ? 'bg-[#0D2118] text-[#86EFAC]'
                            : 'bg-[#2A1418] text-[#FCA5A5]'
                        }`}
                      >
                        {group.isLocal ? 'Primary' : group.online ? 'Online' : 'Offline'}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => toggleSite(group.nodes)}
                      className="text-[11px] text-[#38BDF8] hover:underline shrink-0 cursor-pointer"
                    >
                      {siteAll ? 'Clear' : 'All'}
                    </button>
                  </div>

                  <div className="space-y-1.5">
                    {group.nodes.map((node) => {
                      const checked = selectedKeys.includes(node.key);
                      return (
                        <button
                          key={node.key}
                          type="button"
                          onClick={() => toggleKey(node.key)}
                          className={`flex w-full items-center justify-between gap-2 rounded border px-2.5 py-1.5 text-left transition-colors cursor-pointer ${
                            checked
                              ? 'border-[#38BDF8] bg-[#0F2436] text-[#EEF2F6]'
                              : 'border-[#1E2734] bg-[#11161D] text-[#94A3B8] hover:border-[#334155]'
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="font-mono text-xs font-medium truncate">
                              {node.nodeNumber} ({node.slug}) — [{node.siteName}]
                            </div>
                            <div className="font-mono text-[10px] text-[#64748B] truncate">
                              Key: {node.key}
                            </div>
                          </div>
                          <span
                            className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border ${
                              checked
                                ? 'border-[#38BDF8] bg-[#38BDF8] text-[#0B0F14]'
                                : 'border-[#334155] bg-[#0B0F14]'
                            }`}
                          >
                            {checked && <Check className="h-3 w-3 stroke-[3]" />}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    );
  };

  // ==========================================================================
  // Main Render
  // ==========================================================================

  const TABS: { id: AnnouncementTab; label: string; icon: typeof Megaphone }[] = [
    ...(ttsEnabled
      ? [
          { id: 'create' as const, label: '1. Create / Upload', icon: Mic },
          { id: 'library' as const, label: '2. Library & Broadcast', icon: Volume2 },
          { id: 'schedules' as const, label: '3. Schedules & Expirations', icon: CalendarClock },
          { id: 'voices' as const, label: '4. Voice Manager', icon: Sliders },
        ]
      : []),
    ...(syncEnabled
      ? [{ id: 'sync' as const, label: ttsEnabled ? '5. Node Sync' : 'Master & Remote Sync', icon: Globe }]
      : []),
  ];

  useEffect(() => {
    if (TABS.length > 0 && !TABS.some((t) => t.id === activeTab)) {
      setActiveTab(TABS[0].id);
    }
  }, [activeTab, ttsEnabled, syncEnabled]);

  const previewFilename = sanitizeClientFilename(
    outputFilename || (createMode === 'tts' ? ttsText.slice(0, 32) : uploadFile?.name || '')
  );

  return (
    <div className="space-y-5">
      {/* Header Banner */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-[#222B38] bg-[#11161D] px-5 py-4">
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-md border border-[#38BDF8]/30 bg-[#0F2436] text-[#38BDF8]">
            <Megaphone className="h-4.5 w-4.5" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-semibold text-[#EEF2F6]">
                {ttsEnabled ? 'Announcement Manager (AllStarLink 3)' : 'Master & Remote Multi-Site Sync'}
              </h2>
              {syncEnabled && (
                <span className="rounded border border-[#222B38] bg-[#0B0F14] px-2 py-0.5 font-mono text-[10px] text-[#38BDF8]">
                  {stateData?.sync.mode === 'satellite' ? 'Satellite (Pull) Mode' : 'Primary (Hub) Mode'}
                </span>
              )}
              <span className="rounded border border-[#222B38] bg-[#0B0F14] px-2 py-0.5 font-mono text-[10px] text-[#94A3B8]">
                {role === 'admin' ? 'Admin' : `Scoped Operator (${username ?? ''})`}
              </span>
            </div>
            <p className="mt-0.5 text-xs text-[#94A3B8]">
              {ttsEnabled
                ? 'Piper & Kokoro-82M TTS synthesis, audio normalization, courtesy chimes, and cron scheduling with auto-expiration.'
                : 'Pair Master (Primary) and Remote (Satellite) consoles to sync announcements, schedules, and ASL node links.'}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => void loadAll(false)}
          className="inline-flex items-center gap-1.5 rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-1.5 text-xs font-medium text-[#CBD5E1] hover:border-[#38BDF8] hover:text-[#EEF2F6] cursor-pointer"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>Refresh</span>
        </button>
      </div>

      {/* Satellite Mode Status Banner */}
      {stateData?.sync.mode === 'satellite' && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-[#F59E0B]/40 bg-[#231B0E] px-4 py-3 text-xs text-[#FDE68A]">
          <div className="flex items-center gap-2.5">
            <Wifi className="h-4 w-4 shrink-0 text-[#F59E0B]" />
            <span>
              <strong>Satellite Mode Active:</strong> Announcements and schedules are automatically synced from{' '}
              <span className="font-mono text-[#FEF3C7]">
                {stateData.sync.satellite.primaryUrl || 'Primary Console'}
              </span>{' '}
              into local crontab so scheduled playback survives internet outages. Local manual playback tests remain available.
            </span>
          </div>
          <span className="font-mono text-[11px] uppercase">
            {stateData.sync.satellite.connectionStatus}
          </span>
        </div>
      )}

      {error && (
        <div className="flex items-center gap-2 rounded-md border border-[#EF4444]/40 bg-[#2A1418] px-4 py-3 text-xs text-[#FCA5A5]">
          <AlertTriangle className="h-4 w-4 shrink-0 text-[#EF4444]" />
          <span>{error}</span>
        </div>
      )}

      {/* 5-Tab Navigation Bar */}
      <div className="flex flex-wrap items-center gap-1.5 border-b border-[#222B38] pb-3">
        {TABS.map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                setActiveTab(tab.id);
                setError(null);
              }}
              className={`inline-flex items-center gap-2 rounded-md px-3.5 py-2 text-xs font-medium transition-colors cursor-pointer ${
                active
                  ? 'border border-[#38BDF8]/50 bg-[#0F2436] text-[#EEF2F6]'
                  : 'border border-transparent bg-[#11161D] text-[#94A3B8] hover:border-[#222B38] hover:text-[#EEF2F6]'
              }`}
            >
              <Icon className={`h-3.5 w-3.5 ${active ? 'text-[#38BDF8]' : 'text-[#64748B]'}`} />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* ====================================================================
          TAB 1: CREATE / UPLOAD ANNOUNCEMENT
         ==================================================================== */}
      {activeTab === 'create' && (
        <form onSubmit={(e) => void handleCreateOrUpload(e)} className="space-y-5">
          {/* Live Debian TTS Engine Readiness Banner (Piper) */}
          {createMode === 'tts' &&
            ttsEngine === 'piper' &&
            stateData?.engineStatus?.isLiveMode &&
            (!stateData.engineStatus.piperInstalled ||
              stateData.engineStatus.installedVoicesCount === 0 ||
              (!stateData.engineStatus.soxInstalled && !stateData.engineStatus.ffmpegInstalled)) && (
              <div className="rounded-md border border-[#F59E0B]/40 bg-[#231B0E] p-4 space-y-2.5 text-xs text-[#FDE68A]">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-start gap-2.5">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#F59E0B]" />
                    <div className="space-y-1">
                      <div className="font-semibold text-[#FEF3C7]">
                        {!stateData.engineStatus.piperInstalled
                          ? 'Piper TTS Engine Is Not Installed on This Server Yet'
                          : stateData.engineStatus.installedVoicesCount === 0
                          ? 'No Piper Voice Model Installed Yet'
                          : 'Audio Conversion Tools (sox / ffmpeg) Recommended'}
                      </div>
                      <p className="text-[11px] text-[#FDE68A]/90">
                        Piper: <strong>{stateData.engineStatus.piperInstalled ? stateData.engineStatus.piperPath : 'Not Found'}</strong> ·
                        Voices: <strong>{stateData.engineStatus.installedVoicesCount}</strong> ·
                        sox: <strong>{stateData.engineStatus.soxInstalled ? 'OK' : 'Missing'}</strong> ·
                        ffmpeg: <strong>{stateData.engineStatus.ffmpegInstalled ? 'OK' : 'Missing'}</strong> ·
                        espeak-ng fallback: <strong>{stateData.engineStatus.espeakInstalled ? 'Available' : 'Not Installed'}</strong>
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {role === 'admin' && (
                      <button
                        type="button"
                        disabled={installingEngine}
                        onClick={() => void handleInstallTtsEngine()}
                        className="inline-flex items-center gap-1.5 rounded-md bg-[#F59E0B] px-3 py-1.5 text-xs font-semibold text-[#0B0F14] hover:bg-[#D97706] disabled:opacity-50 cursor-pointer"
                      >
                        <Download className="h-3.5 w-3.5" />
                        <span>
                          {installingEngine
                            ? 'Installing Piper TTS…'
                            : 'Install Piper TTS + Default Voice'}
                        </span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setActiveTab('voices')}
                      className="inline-flex items-center gap-1.5 rounded-md border border-[#F59E0B]/50 bg-[#0B0F14] px-3 py-1.5 text-xs font-medium text-[#FEF3C7] hover:border-[#F59E0B] cursor-pointer"
                    >
                      <span>Open Voice Manager</span>
                    </button>
                  </div>
                </div>
                {engineInstallSteps.length > 0 && (
                  <div className="rounded border border-[#F59E0B]/20 bg-[#0B0F14] px-3 py-2 font-mono text-[11px] text-[#CBD5E1] space-y-0.5">
                    {engineInstallSteps.map((line, i) => (
                      <div key={i}>{line}</div>
                    ))}
                  </div>
                )}
              </div>
            )}

          {/* Live Debian TTS Engine Readiness Banner (Kokoro-82M) */}
          {createMode === 'tts' &&
            ttsEngine === 'kokoro' &&
            stateData?.engineStatus?.isLiveMode &&
            !stateData.engineStatus.kokoroReady && (
              <div className="rounded-md border border-[#F59E0B]/40 bg-[#231B0E] p-4 space-y-2.5 text-xs text-[#FDE68A]">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-start gap-2.5">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#F59E0B]" />
                    <div className="space-y-1">
                      <div className="font-semibold text-[#FEF3C7]">
                        Kokoro-82M Is Not Installed on This Server Yet
                      </div>
                      <p className="text-[11px] text-[#FDE68A]/90">
                        Runtime: <strong>{stateData.engineStatus.kokoroInstalled ? 'Installed' : 'Not Installed'}</strong> ·
                        Model: <strong>{stateData.engineStatus.kokoroModelPath ? 'Present' : 'Missing (~310 MB)'}</strong> ·
                        Voices Pack: <strong>{stateData.engineStatus.kokoroVoicesPath ? 'Present' : 'Missing (~27 MB)'}</strong> ·
                        Dir: <code className="font-mono">{stateData.engineStatus.kokoroDir}</code>
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {role === 'admin' && (
                      <button
                        type="button"
                        disabled={installingKokoro}
                        onClick={() => void handleInstallKokoroEngine()}
                        className="inline-flex items-center gap-1.5 rounded-md bg-[#F59E0B] px-3 py-1.5 text-xs font-semibold text-[#0B0F14] hover:bg-[#D97706] disabled:opacity-50 cursor-pointer"
                      >
                        <Download className="h-3.5 w-3.5" />
                        <span>
                          {installingKokoro
                            ? 'Installing Kokoro-82M…'
                            : 'Install Kokoro-82M (~340 MB)'}
                        </span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setTtsEngine('piper')}
                      className="inline-flex items-center gap-1.5 rounded-md border border-[#F59E0B]/50 bg-[#0B0F14] px-3 py-1.5 text-xs font-medium text-[#FEF3C7] hover:border-[#F59E0B] cursor-pointer"
                    >
                      <span>Use Piper TTS Instead</span>
                    </button>
                  </div>
                </div>
                {kokoroInstallSteps.length > 0 && (
                  <div className="rounded border border-[#F59E0B]/20 bg-[#0B0F14] px-3 py-2 font-mono text-[11px] text-[#CBD5E1] space-y-0.5">
                    {kokoroInstallSteps.map((line, i) => (
                      <div key={i}>{line}</div>
                    ))}
                  </div>
                )}
              </div>
            )}

          {/* Source Selector */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <button
              type="button"
              onClick={() => setCreateMode('tts')}
              className={`flex items-center gap-3 rounded-md border p-4 text-left transition-colors cursor-pointer ${
                createMode === 'tts'
                  ? 'border-[#38BDF8] bg-[#0F2436] text-[#EEF2F6]'
                  : 'border-[#222B38] bg-[#11161D] text-[#94A3B8] hover:border-[#334155]'
              }`}
            >
              <Mic className="h-5 w-5 shrink-0 text-[#38BDF8]" />
              <div>
                <div className="text-xs font-semibold">Option A — Create via Text-to-Speech (Piper / Kokoro-82M)</div>
                <div className="text-[11px] text-[#94A3B8]">
                  Synthesize spoken repeater announcements using local Piper or Kokoro-82M neural voices
                </div>
              </div>
            </button>

            <button
              type="button"
              onClick={() => setCreateMode('upload')}
              className={`flex items-center gap-3 rounded-md border p-4 text-left transition-colors cursor-pointer ${
                createMode === 'upload'
                  ? 'border-[#38BDF8] bg-[#0F2436] text-[#EEF2F6]'
                  : 'border-[#222B38] bg-[#11161D] text-[#94A3B8] hover:border-[#334155]'
              }`}
            >
              <Upload className="h-5 w-5 shrink-0 text-[#38BDF8]" />
              <div>
                <div className="text-xs font-semibold">Option B — Upload Custom Audio (.mp3 / .wav)</div>
                <div className="text-[11px] text-[#94A3B8]">
                  Convert recorded audio into 8 kHz mono 16-bit PCM .wav &amp; .ulaw for ASL3
                </div>
              </div>
            </button>
          </div>

          <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
            {/* Primary Input Card */}
            <div className="lg:col-span-2 rounded-md border border-[#222B38] bg-[#11161D] p-5 space-y-4">
              {createMode === 'tts' ? (
                <>
                  {/* TTS Engine Picker: Piper TTS vs Kokoro-82M */}
                  <div>
                    <label className="block text-xs font-medium text-[#CBD5E1]">
                      TTS Engine
                    </label>
                    <div className="mt-1.5 grid grid-cols-1 gap-2 sm:grid-cols-2">
                      <button
                        type="button"
                        onClick={() => setTtsEngine('piper')}
                        className={`flex items-center justify-between gap-2 rounded-md border px-3 py-2.5 text-left transition-colors cursor-pointer ${
                          ttsEngine === 'piper'
                            ? 'border-[#38BDF8] bg-[#0F2436] text-[#EEF2F6]'
                            : 'border-[#222B38] bg-[#0B0F14] text-[#94A3B8] hover:border-[#334155]'
                        }`}
                      >
                        <div>
                          <div className="text-xs font-semibold">Piper TTS</div>
                          <div className="text-[10px] text-[#94A3B8]">
                            Ultra-fast · Low RAM · <code className="font-mono">length_scale</code>
                          </div>
                        </div>
                        <span
                          className={`rounded border px-1.5 py-0.5 font-mono text-[10px] ${
                            !stateData?.engineStatus?.isLiveMode ||
                            (stateData.engineStatus.piperInstalled &&
                              stateData.engineStatus.installedVoicesCount > 0)
                              ? 'border-[#22C55E]/40 bg-[#0D2318] text-[#86EFAC]'
                              : 'border-[#F59E0B]/40 bg-[#231B0E] text-[#FDE68A]'
                          }`}
                        >
                          {!stateData?.engineStatus?.isLiveMode
                            ? 'Ready'
                            : stateData.engineStatus.piperInstalled &&
                              stateData.engineStatus.installedVoicesCount > 0
                            ? `${stateData.engineStatus.installedVoicesCount} voice${
                                stateData.engineStatus.installedVoicesCount === 1 ? '' : 's'
                              }`
                            : 'Setup'}
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={() => setTtsEngine('kokoro')}
                        className={`flex items-center justify-between gap-2 rounded-md border px-3 py-2.5 text-left transition-colors cursor-pointer ${
                          ttsEngine === 'kokoro'
                            ? 'border-[#38BDF8] bg-[#0F2436] text-[#EEF2F6]'
                            : 'border-[#222B38] bg-[#0B0F14] text-[#94A3B8] hover:border-[#334155]'
                        }`}
                      >
                        <div>
                          <div className="text-xs font-semibold">Kokoro-82M (ONNX)</div>
                          <div className="text-[10px] text-[#94A3B8]">
                            Broadcast natural cadence · {kokoroVoices.length} voices
                          </div>
                        </div>
                        <span
                          className={`rounded border px-1.5 py-0.5 font-mono text-[10px] ${
                            !stateData?.engineStatus?.isLiveMode ||
                            stateData.engineStatus.kokoroReady
                              ? 'border-[#22C55E]/40 bg-[#0D2318] text-[#86EFAC]'
                              : 'border-[#F59E0B]/40 bg-[#231B0E] text-[#FDE68A]'
                          }`}
                        >
                          {!stateData?.engineStatus?.isLiveMode ||
                          stateData.engineStatus.kokoroReady
                            ? 'Ready'
                            : 'Install'}
                        </span>
                      </button>
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-[#CBD5E1]">
                      Announcement Script
                    </label>
                    <textarea
                      rows={5}
                      value={ttsText}
                      onChange={(e) => setTtsText(e.target.value)}
                      placeholder="Attention all stations. The weekly club net begins tonight at 1900 local time..."
                      className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2.5 text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                    />
                  </div>

                  {ttsEngine === 'piper' ? (
                    <>
                      <div>
                        <div className="flex items-center justify-between gap-2">
                          <label className="block text-xs font-medium text-[#CBD5E1]">
                            Piper TTS Voice Model
                          </label>
                          <button
                            type="button"
                            onClick={() => setActiveTab('voices')}
                            className="text-[11px] font-medium text-[#38BDF8] hover:underline cursor-pointer"
                          >
                            + Download More Voices
                          </button>
                        </div>
                        <select
                          value={selectedVoice}
                          onChange={(e) => setSelectedVoice(e.target.value)}
                          className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                        >
                          {installedVoices.length === 0 ? (
                            <option value="">No local voices installed — open Tab 4 to download</option>
                          ) : (
                            installedVoices.map((v) => (
                              <option key={v.modelName} value={v.modelName}>
                                {v.voiceName} ({v.locale} · {v.quality}) — {v.modelName}
                              </option>
                            ))
                          )}
                        </select>
                      </div>

                      {/* Piper TTS length_scale (Speech Pace) */}
                      <div className="rounded-md border border-[#1E2734] bg-[#0B0F14] p-3.5 space-y-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <label
                              htmlFor="piper-length-scale-input"
                              className="block text-xs font-medium text-[#CBD5E1]"
                            >
                              Speaking Pace (<code className="font-mono text-[#38BDF8]">length_scale</code>)
                            </label>
                            <p className="text-[11px] text-[#64748B] mt-0.5">
                              Lower values speak faster (&lt; 1.00); higher values speak slower (&gt; 1.00).
                            </p>
                          </div>
                          <div className="flex items-center gap-2">
                            <input
                              id="piper-length-scale-input"
                              type="number"
                              min={0.5}
                              max={2.0}
                              step={0.05}
                              value={lengthScale}
                              onChange={(e) => {
                                const v = Number(e.target.value);
                                if (Number.isFinite(v)) {
                                  setLengthScale(Math.round(Math.max(0.5, Math.min(2.0, v)) * 100) / 100);
                                }
                              }}
                              className="w-20 rounded-md border border-[#222B38] bg-[#11161D] px-2 py-1 text-right font-mono text-xs text-[#EEF2F6] tabular-nums focus:border-[#38BDF8] focus:outline-none"
                            />
                            <span className="font-mono text-[11px] text-[#94A3B8]">×</span>
                          </div>
                        </div>
                        <input
                          type="range"
                          min={0.5}
                          max={2.0}
                          step={0.05}
                          value={lengthScale}
                          onChange={(e) =>
                            setLengthScale(Math.round(Number(e.target.value) * 100) / 100)
                          }
                          aria-label="Piper TTS length_scale"
                          className="w-full accent-[#38BDF8] cursor-pointer"
                        />
                        <div className="flex flex-wrap items-center justify-between gap-1.5 text-[10px] font-mono text-[#64748B]">
                          <span>0.50 (Fast)</span>
                          <div className="flex flex-wrap items-center gap-1.5">
                            {[
                              { val: 0.8, label: '0.80 Faster' },
                              { val: 1.0, label: '1.00 Default' },
                              { val: 1.15, label: '1.15 Slower' },
                              { val: 1.3, label: '1.30 Deliberate' },
                            ].map((preset) => (
                              <button
                                key={preset.val}
                                type="button"
                                onClick={() => setLengthScale(preset.val)}
                                className={`rounded border px-2 py-0.5 text-[10px] font-mono transition-colors cursor-pointer ${
                                  Math.abs(lengthScale - preset.val) < 0.001
                                    ? 'border-[#38BDF8] bg-[#0F2436] text-[#EEF2F6]'
                                    : 'border-[#222B38] bg-[#11161D] text-[#94A3B8] hover:border-[#334155] hover:text-[#CBD5E1]'
                                }`}
                              >
                                {preset.label}
                              </button>
                            ))}
                          </div>
                          <span>2.00 (Slow)</span>
                        </div>
                      </div>
                    </>
                  ) : (
                    <>
                      <div>
                        <div className="flex items-center justify-between gap-2">
                          <label className="block text-xs font-medium text-[#CBD5E1]">
                            Kokoro-82M Voice
                          </label>
                          <button
                            type="button"
                            disabled={testingKokoroVoice}
                            onClick={async () => {
                              setTestingKokoroVoice(true);
                              await playPreviewAudio(
                                `kokoro-${selectedKokoroVoice}`,
                                '/api/announcements/voices/test',
                                {
                                  ttsEngine: 'kokoro',
                                  modelName: selectedKokoroVoice,
                                  kokoroSpeed,
                                }
                              );
                              setTestingKokoroVoice(false);
                            }}
                            className="inline-flex items-center gap-1 text-[11px] font-medium text-[#38BDF8] hover:underline disabled:opacity-50 cursor-pointer"
                          >
                            {playingAudioKey === `kokoro-${selectedKokoroVoice}` ? (
                              <Pause className="h-3 w-3" />
                            ) : (
                              <Play className="h-3 w-3" />
                            )}
                            <span>
                              {testingKokoroVoice
                                ? 'Generating Sample…'
                                : playingAudioKey === `kokoro-${selectedKokoroVoice}`
                                ? 'Stop Sample'
                                : 'Test Voice Sample'}
                            </span>
                          </button>
                        </div>
                        <select
                          value={selectedKokoroVoice}
                          onChange={(e) => setSelectedKokoroVoice(e.target.value)}
                          className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                        >
                          <optgroup label="American English — Female (en-US)">
                            {kokoroVoices
                              .filter((v) => v.locale === 'en-US' && v.gender === 'Female')
                              .map((v) => (
                                <option key={v.id} value={v.id}>
                                  {v.name} ({v.id}){v.grade ? ` · Grade ${v.grade}` : ''}
                                </option>
                              ))}
                          </optgroup>
                          <optgroup label="American English — Male (en-US)">
                            {kokoroVoices
                              .filter((v) => v.locale === 'en-US' && v.gender === 'Male')
                              .map((v) => (
                                <option key={v.id} value={v.id}>
                                  {v.name} ({v.id}){v.grade ? ` · Grade ${v.grade}` : ''}
                                </option>
                              ))}
                          </optgroup>
                          <optgroup label="British English — Female (en-GB)">
                            {kokoroVoices
                              .filter((v) => v.locale === 'en-GB' && v.gender === 'Female')
                              .map((v) => (
                                <option key={v.id} value={v.id}>
                                  {v.name} ({v.id}){v.grade ? ` · Grade ${v.grade}` : ''}
                                </option>
                              ))}
                          </optgroup>
                          <optgroup label="British English — Male (en-GB)">
                            {kokoroVoices
                              .filter((v) => v.locale === 'en-GB' && v.gender === 'Male')
                              .map((v) => (
                                <option key={v.id} value={v.id}>
                                  {v.name} ({v.id}){v.grade ? ` · Grade ${v.grade}` : ''}
                                </option>
                              ))}
                          </optgroup>
                          {kokoroVoices.some((v) => v.locale !== 'en-US' && v.locale !== 'en-GB') && (
                            <optgroup label="Other Languages">
                              {kokoroVoices
                                .filter((v) => v.locale !== 'en-US' && v.locale !== 'en-GB')
                                .map((v) => (
                                  <option key={v.id} value={v.id}>
                                    {v.name} ({v.id} · {v.locale})
                                  </option>
                                ))}
                            </optgroup>
                          )}
                        </select>
                      </div>

                      {/* Kokoro-82M Speaking Speed */}
                      <div className="rounded-md border border-[#1E2734] bg-[#0B0F14] p-3.5 space-y-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <label
                              htmlFor="kokoro-speed-input"
                              className="block text-xs font-medium text-[#CBD5E1]"
                            >
                              Speaking Speed (<code className="font-mono text-[#38BDF8]">speed</code>)
                            </label>
                            <p className="text-[11px] text-[#64748B] mt-0.5">
                              Lower values speak slower (&lt; 1.00); higher values speak faster (&gt; 1.00).
                            </p>
                          </div>
                          <div className="flex items-center gap-2">
                            <input
                              id="kokoro-speed-input"
                              type="number"
                              min={0.5}
                              max={2.0}
                              step={0.05}
                              value={kokoroSpeed}
                              onChange={(e) => {
                                const v = Number(e.target.value);
                                if (Number.isFinite(v)) {
                                  setKokoroSpeed(Math.round(Math.max(0.5, Math.min(2.0, v)) * 100) / 100);
                                }
                              }}
                              className="w-20 rounded-md border border-[#222B38] bg-[#11161D] px-2 py-1 text-right font-mono text-xs text-[#EEF2F6] tabular-nums focus:border-[#38BDF8] focus:outline-none"
                            />
                            <span className="font-mono text-[11px] text-[#94A3B8]">×</span>
                          </div>
                        </div>
                        <input
                          type="range"
                          min={0.5}
                          max={2.0}
                          step={0.05}
                          value={kokoroSpeed}
                          onChange={(e) =>
                            setKokoroSpeed(Math.round(Number(e.target.value) * 100) / 100)
                          }
                          aria-label="Kokoro-82M speaking speed"
                          className="w-full accent-[#38BDF8] cursor-pointer"
                        />
                        <div className="flex flex-wrap items-center justify-between gap-1.5 text-[10px] font-mono text-[#64748B]">
                          <span>0.50 (Slow)</span>
                          <div className="flex flex-wrap items-center gap-1.5">
                            {[
                              { val: 0.85, label: '0.85 Deliberate' },
                              { val: 0.95, label: '0.95 Broadcast' },
                              { val: 1.0, label: '1.00 Default' },
                              { val: 1.15, label: '1.15 Faster' },
                            ].map((preset) => (
                              <button
                                key={preset.val}
                                type="button"
                                onClick={() => setKokoroSpeed(preset.val)}
                                className={`rounded border px-2 py-0.5 text-[10px] font-mono transition-colors cursor-pointer ${
                                  Math.abs(kokoroSpeed - preset.val) < 0.001
                                    ? 'border-[#38BDF8] bg-[#0F2436] text-[#EEF2F6]'
                                    : 'border-[#222B38] bg-[#11161D] text-[#94A3B8] hover:border-[#334155] hover:text-[#CBD5E1]'
                                }`}
                              >
                                {preset.label}
                              </button>
                            ))}
                          </div>
                          <span>2.00 (Fast)</span>
                        </div>
                      </div>
                    </>
                  )}
                </>
              ) : (
                <div>
                  <label className="block text-xs font-medium text-[#CBD5E1]">
                    Upload Custom Audio File (.mp3 or .wav, max 15 MB)
                  </label>
                  <div
                    onDragOver={(e) => {
                      e.preventDefault();
                      setIsDraggingFile(true);
                    }}
                    onDragLeave={() => setIsDraggingFile(false)}
                    onDrop={(e) => {
                      e.preventDefault();
                      setIsDraggingFile(false);
                      const f = e.dataTransfer.files?.[0];
                      if (f) {
                        setUploadFile(f);
                        if (!outputFilename) setOutputFilename(sanitizeClientFilename(f.name));
                      }
                    }}
                    className={`mt-1.5 flex flex-col items-center justify-center rounded-md border-2 border-dashed p-8 text-center transition-colors ${
                      isDraggingFile
                        ? 'border-[#38BDF8] bg-[#0F2436]'
                        : 'border-[#2A3544] bg-[#0B0F14]'
                    }`}
                  >
                    <FileAudio className="h-8 w-8 text-[#38BDF8]" />
                    <p className="mt-2 text-xs text-[#EEF2F6]">
                      {uploadFile
                        ? `${uploadFile.name} (${formatBytes(uploadFile.size)})`
                        : 'Drag & drop a .mp3 or .wav file here, or click to browse'}
                    </p>
                    <label className="mt-3 inline-flex items-center gap-1.5 rounded-md border border-[#222B38] bg-[#11161D] px-3 py-1.5 text-xs font-medium text-[#38BDF8] hover:border-[#38BDF8] cursor-pointer">
                      <FolderOpen className="h-3.5 w-3.5" />
                      <span>Choose Audio File</span>
                      <input
                        type="file"
                        accept=".wav,.mp3,audio/wav,audio/mpeg"
                        className="hidden"
                        onChange={(e) => {
                          const f = e.target.files?.[0] ?? null;
                          setUploadFile(f);
                          if (f && !outputFilename) setOutputFilename(sanitizeClientFilename(f.name));
                        }}
                      />
                    </label>
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium text-[#CBD5E1]">
                    Output Filename (Auto-Sanitized)
                  </label>
                  <input
                    type="text"
                    value={outputFilename}
                    onChange={(e) => setOutputFilename(e.target.value)}
                    placeholder="e.g. weekly_club_net"
                    className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                  />
                  <p className="mt-1 font-mono text-[10px] text-[#64748B]">
                    Output: /etc/asterisk/local/announcements/
                    <span className="text-[#38BDF8]">{previewFilename || 'announcement'}</span>
                    .&#123;wav,ulaw&#125;
                  </p>
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#CBD5E1]">
                    Display Title (Optional)
                  </label>
                  <input
                    type="text"
                    value={outputTitle}
                    onChange={(e) => setOutputTitle(e.target.value)}
                    placeholder="e.g. Weekly Club Net Reminder"
                    className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                  />
                </div>
              </div>
            </div>

            {/* Shared Audio Processing Pipeline Card */}
            <div className="rounded-md border border-[#222B38] bg-[#11161D] p-5 space-y-4">
              <div className="flex items-center gap-2 border-b border-[#1E2734] pb-2.5 text-xs font-semibold text-[#EEF2F6]">
                <Sliders className="h-4 w-4 text-[#38BDF8]" />
                <span>Audio Processing Pipeline</span>
              </div>

              <div className="space-y-2.5">
                <label className="flex items-start gap-2.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={normalizeEnabled}
                    onChange={(e) => setNormalizeEnabled(e.target.checked)}
                    className="mt-0.5 h-4 w-4 accent-[#0284C7]"
                  />
                  <div className="text-xs">
                    <div className="font-medium text-[#EEF2F6]">Volume Normalization</div>
                    <div className="text-[11px] text-[#94A3B8]">
                      Match repeater audio levels automatically without clipping
                    </div>
                  </div>
                </label>

                {normalizeEnabled && (
                  <div>
                    <label className="block text-[11px] text-[#94A3B8]">
                      Target Level / Gain
                    </label>
                    <select
                      value={normTarget}
                      onChange={(e) => setNormTarget(e.target.value as NormalizationTarget)}
                      className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-2.5 py-1.5 text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                    >
                      <option value="broadcast">Standard Broadcast (-16 LUFS)</option>
                      <option value="-3dB">-3 dB Peak Normalization</option>
                      <option value="-6dB">-6 dB Peak Normalization</option>
                    </select>
                  </div>
                )}
              </div>

              <div className="border-t border-[#1E2734] pt-3 space-y-2.5">
                <label className="block text-xs font-medium text-[#CBD5E1]">
                  Pre-Announcement Courtesy Tone / Chime
                </label>
                <select
                  value={courtesyTone}
                  onChange={(e) => setCourtesyTone(e.target.value as CourtesyToneType)}
                  className="w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-2.5 py-2 text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                >
                  <option value="none">None</option>
                  <option value="soft_two_tone">Soft Two-Tone Chime (+ 0.5s pause)</option>
                  <option value="repeater_beep">Repeater Alert Beep (+ 0.5s pause)</option>
                  <option value="nws_weather">NWS Weather Alert Tone (+ 0.5s pause)</option>
                  <option value="custom">Custom Tone File</option>
                </select>

                {courtesyTone === 'custom' && (
                  <div className="space-y-2 rounded border border-[#1E2734] bg-[#0B0F14] p-2.5">
                    {(stateData?.customTones?.length ?? 0) > 0 && (
                      <select
                        value={customToneFile}
                        onChange={(e) => setCustomToneFile(e.target.value)}
                        className="w-full rounded border border-[#222B38] bg-[#11161D] px-2 py-1.5 font-mono text-[11px] text-[#EEF2F6]"
                      >
                        <option value="">Select uploaded tone…</option>
                        {stateData?.customTones.map((t) => (
                          <option key={t} value={t}>
                            {t}
                          </option>
                        ))}
                      </select>
                    )}
                    <label className="flex items-center justify-center gap-1.5 rounded border border-dashed border-[#334155] py-1.5 text-[11px] text-[#38BDF8] hover:border-[#38BDF8] cursor-pointer">
                      <Upload className="h-3 w-3" />
                      <span>{uploadingTone ? 'Uploading Tone…' : 'Upload Custom .wav/.mp3 Tone'}</span>
                      <input
                        type="file"
                        accept=".wav,.mp3"
                        className="hidden"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) void handleUploadCustomTone(f);
                        }}
                      />
                    </label>
                  </div>
                )}
              </div>

              <div className="border-t border-[#1E2734] pt-3 text-[11px] text-[#64748B] font-mono">
                Format: 8000 Hz · Mono · 16-bit PCM .wav + .ulaw
              </div>

              {createError && (
                <div className="rounded-md border border-[#EF4444]/40 bg-[#2A1418] px-3 py-2 text-[11px] text-[#FCA5A5]">
                  {createError}
                </div>
              )}

              <button
                type="submit"
                disabled={creatingAudio || installingEngine}
                className="flex w-full items-center justify-center gap-2 rounded-md bg-[#0284C7] px-4 py-2.5 text-xs font-semibold text-white hover:bg-[#0369A1] disabled:opacity-50 cursor-pointer"
              >
                <Save className="h-3.5 w-3.5" />
                <span>
                  {creatingAudio
                    ? 'Processing Audio…'
                    : createMode === 'tts'
                    ? 'Generate & Save Announcement'
                    : 'Upload, Convert & Save Audio'}
                </span>
              </button>
            </div>
          </div>

          {lastCreatedAudio && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-[#22C55E]/40 bg-[#0D2118] px-4 py-3 text-xs text-[#86EFAC]">
              <div>
                Saved <span className="font-mono font-semibold text-[#EEF2F6]">{lastCreatedAudio.filename}.wav</span>{' '}
                &amp; <span className="font-mono">{lastCreatedAudio.filename}.ulaw</span> ({lastCreatedAudio.durationSec}s ·{' '}
                {formatBytes(lastCreatedAudio.sizeBytes)})
                {lastCreatedEngine && (
                  <span className="ml-2 font-mono text-[11px] text-[#A7F3D0]">
                    via {lastCreatedEngine}
                  </span>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    void playPreviewAudio(
                      `ann-${lastCreatedAudio.id}`,
                      `/api/announcements/audio/${encodeURIComponent(lastCreatedAudio.filename)}`
                    )
                  }
                  className="inline-flex items-center gap-1 rounded border border-[#22C55E]/50 bg-[#0B0F14] px-2.5 py-1 text-xs font-medium text-[#EEF2F6] cursor-pointer"
                >
                  {playingAudioKey === `ann-${lastCreatedAudio.id}` ? (
                    <Pause className="h-3 w-3" />
                  ) : (
                    <Play className="h-3 w-3" />
                  )}
                  <span>Preview</span>
                </button>
                {(stateData?.nodes.length ?? 0) > 0 && (
                  <>
                    <button
                      type="button"
                      disabled={Boolean(playingId)}
                      onClick={() => void handlePlayNow(lastCreatedAudio, 'localplay')}
                      title="Play on selected node only (rpt localplay)"
                      className="inline-flex items-center gap-1 rounded border border-[#38BDF8]/50 bg-[#0F2436] px-2.5 py-1 text-xs font-medium text-[#38BDF8] hover:bg-[#0284C7] hover:text-white disabled:opacity-40 cursor-pointer"
                    >
                      <Radio className="h-3 w-3" />
                      <span>
                        {playingId === `${lastCreatedAudio.id}:localplay` ? 'Sending…' : 'Play Local'}
                      </span>
                    </button>
                    <button
                      type="button"
                      disabled={Boolean(playingId)}
                      onClick={() => void handlePlayNow(lastCreatedAudio, 'playback')}
                      title="Play on selected node and all linked nodes (rpt playback)"
                      className="inline-flex items-center gap-1 rounded border border-[#A855F7]/50 bg-[#231438] px-2.5 py-1 text-xs font-medium text-[#D8B4FE] hover:bg-[#7E22CE] hover:text-white disabled:opacity-40 cursor-pointer"
                    >
                      <Radio className="h-3 w-3" />
                      <span>
                        {playingId === `${lastCreatedAudio.id}:playback` ? 'Sending…' : 'Play Global'}
                      </span>
                    </button>
                  </>
                )}
                <button
                  type="button"
                  onClick={() => setActiveTab('library')}
                  className="inline-flex items-center gap-1 rounded bg-[#22C55E] px-2.5 py-1 text-xs font-semibold text-[#0B0F14] cursor-pointer"
                >
                  <span>Go to Broadcast Library</span>
                </button>
              </div>
            </div>
          )}
        </form>
      )}

      {/* ====================================================================
          TAB 2: SAVED LIBRARY & MULTI-NODE BROADCAST
         ==================================================================== */}
      {activeTab === 'library' && (
        <div className="space-y-5">
          {/* Multi-Node Broadcast Target Selector & Playback Mode */}
          <div className="rounded-md border border-[#222B38] bg-[#11161D] p-5 space-y-4">
            {renderGroupedNodeSelector(
              broadcastSelectedNodes,
              setBroadcastSelectedNodes,
              'Multi-Node Broadcast Target Selector (Composite siteId:nodeNumber)'
            )}

            <div className="grid grid-cols-1 gap-3 border-t border-[#1E2734] pt-4 md:grid-cols-2">
              <div>
                <div className="text-xs font-medium text-[#CBD5E1]">Default Playback Mode</div>
                <div className="mt-1.5 grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setBroadcastPlaybackMode('localplay')}
                    className={`rounded-md border px-3 py-2 text-left text-xs transition-colors cursor-pointer ${
                      broadcastPlaybackMode === 'localplay'
                        ? 'border-[#38BDF8] bg-[#0F2436] text-[#EEF2F6]'
                        : 'border-[#222B38] bg-[#0B0F14] text-[#94A3B8]'
                    }`}
                  >
                    <div className="font-semibold">Local Playback</div>
                    <div className="font-mono text-[10px] text-[#94A3B8]">rpt localplay · this node only</div>
                  </button>
                  <button
                    type="button"
                    onClick={() => setBroadcastPlaybackMode('playback')}
                    className={`rounded-md border px-3 py-2 text-left text-xs transition-colors cursor-pointer ${
                      broadcastPlaybackMode === 'playback'
                        ? 'border-[#A855F7] bg-[#231438] text-[#EEF2F6]'
                        : 'border-[#222B38] bg-[#0B0F14] text-[#94A3B8]'
                    }`}
                  >
                    <div className="font-semibold">Global Playback</div>
                    <div className="font-mono text-[10px] text-[#94A3B8]">rpt playback · node + linked</div>
                  </button>
                </div>
              </div>

              {stateData?.canUseCustomNode && (
                <div>
                  <label className="block text-xs font-medium text-[#CBD5E1]">
                    Custom Local ASL Node # (Optional · Admin / All-Nodes)
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={broadcastCustomNode}
                    onChange={(e) => setBroadcastCustomNode(e.target.value.replace(/\D/g, '').slice(0, 7))}
                    placeholder="e.g. 20803 (adds local:20803 to broadcast)"
                    className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                  />
                </div>
              )}
            </div>

            {lastPlaybackResult && (
              <div className="rounded-md border border-[#38BDF8]/30 bg-[#0B0F14] p-3 text-xs space-y-1.5">
                <div className="font-semibold text-[#38BDF8]">
                  Broadcast Dispatch Summary — {lastPlaybackResult.audioFilename} ({lastPlaybackResult.playbackMode})
                </div>
                {lastPlaybackResult.executedLocal.map((loc) => (
                  <div key={loc.key} className="font-mono text-[11px] text-[#86EFAC]">
                    ✓ Local [{loc.key}]: {loc.output}
                  </div>
                ))}
                {lastPlaybackResult.queuedRemote.map((rem) => (
                  <div key={rem.commandId} className="font-mono text-[11px] text-[#38BDF8]">
                    ⇢ Queued for Satellite {rem.siteName} ({rem.key}) — will execute on next heartbeat
                  </div>
                ))}
                {lastPlaybackResult.errors.map((errMsg, i) => (
                  <div key={i} className="font-mono text-[11px] text-[#FCA5A5]">
                    ✕ {errMsg}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Saved Announcements Table */}
          <div className="overflow-hidden rounded-md border border-[#222B38] bg-[#11161D]">
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-[#222B38] bg-[#0E131A] text-[#94A3B8]">
                    <th className="px-4 py-3 font-medium">Announcement / Filename</th>
                    <th className="px-4 py-3 font-medium">Duration</th>
                    <th className="px-4 py-3 font-medium">Processing</th>
                    <th className="px-4 py-3 font-medium">Created</th>
                    <th className="px-4 py-3 font-medium">Status</th>
                    <th className="px-4 py-3 text-right font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1E2734]">
                  {(stateData?.announcements ?? []).length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-8 text-center text-[#94A3B8]">
                        No saved announcements yet. Use Tab 1 to create a Piper TTS announcement or upload custom audio.
                      </td>
                    </tr>
                  ) : (
                    (stateData?.announcements ?? []).map((item) => {
                      const isPreviewing = playingAudioKey === `ann-${item.id}`;
                      return (
                        <tr key={item.id} className="hover:bg-[#151C26]">
                          <td className="px-4 py-3">
                            <div className="font-semibold text-[#EEF2F6]">{item.title}</div>
                            <div className="font-mono text-[11px] text-[#64748B]">
                              {item.filename}.&#123;wav,ulaw&#125; · {formatBytes(item.sizeBytes)}
                              {item.sourceType === 'tts'
                                ? ` · ${item.ttsEngine === 'kokoro' ? 'Kokoro-82M' : 'Piper'}${
                                    item.voiceModel ? ` (${item.voiceModel})` : ''
                                  }`
                                : ' · upload'}
                              {item.ttsEngine === 'kokoro' &&
                              typeof item.kokoroSpeed === 'number' &&
                              item.kokoroSpeed !== 1
                                ? ` · speed=${item.kokoroSpeed.toFixed(2)}×`
                                : ''}
                              {item.ttsEngine !== 'kokoro' &&
                              typeof item.lengthScale === 'number' &&
                              item.lengthScale !== 1
                                ? ` · length_scale=${item.lengthScale.toFixed(2)}`
                                : ''}
                            </div>
                          </td>
                          <td className="px-4 py-3 font-mono text-[#CBD5E1] tabular-nums">
                            {item.durationSec.toFixed(1)}s
                          </td>
                          <td className="px-4 py-3">
                            <div className="flex flex-wrap gap-1">
                              {item.normalized && (
                                <span className="rounded border border-[#38BDF8]/30 bg-[#0F2436] px-1.5 py-0.5 font-mono text-[10px] text-[#38BDF8]">
                                  Normalized ({NORM_LABELS[item.normalizationTarget]})
                                </span>
                              )}
                              {item.courtesyTone !== 'none' && (
                                <span className="rounded border border-[#22C55E]/30 bg-[#0D2118] px-1.5 py-0.5 font-mono text-[10px] text-[#86EFAC]">
                                  Chime: {COURTESY_TONE_LABELS[item.courtesyTone]}
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="px-4 py-3 font-mono text-[11px] text-[#64748B] whitespace-nowrap">
                            {new Date(item.createdAt).toLocaleDateString()}
                          </td>
                          <td className="px-4 py-3">
                            {item.status === 'active' ? (
                              <span className="inline-flex items-center gap-1.5 rounded border border-[#22C55E]/30 bg-[#0D2118] px-2 py-0.5 font-mono text-[10px] text-[#86EFAC]">
                                Active
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1.5 rounded border border-[#64748B]/40 bg-[#1A222E] px-2 py-0.5 font-mono text-[10px] text-[#94A3B8]">
                                Disabled
                              </span>
                            )}
                          </td>
                          <td className="px-4 py-3 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                disabled={item.status !== 'active' || Boolean(playingId)}
                                onClick={() => void handlePlayNow(item, 'localplay')}
                                title="Local Playback: rpt localplay (plays on targeted node only)"
                                className={`inline-flex items-center gap-1 rounded px-2.5 py-1 text-[11px] font-semibold disabled:opacity-40 cursor-pointer transition-colors ${
                                  broadcastPlaybackMode === 'localplay'
                                    ? 'bg-[#0284C7] text-white hover:bg-[#0369A1]'
                                    : 'border border-[#38BDF8]/40 bg-[#0F2436] text-[#38BDF8] hover:bg-[#0284C7] hover:text-white'
                                }`}
                              >
                                <Radio className="h-3 w-3" />
                                <span>
                                  {playingId === `${item.id}:localplay` ? 'Sending…' : 'Play Local'}
                                </span>
                              </button>
                              <button
                                type="button"
                                disabled={item.status !== 'active' || Boolean(playingId)}
                                onClick={() => void handlePlayNow(item, 'playback')}
                                title="Global Playback: rpt playback (plays on targeted node + all connected nodes)"
                                className={`inline-flex items-center gap-1 rounded px-2.5 py-1 text-[11px] font-semibold disabled:opacity-40 cursor-pointer transition-colors ${
                                  broadcastPlaybackMode === 'playback'
                                    ? 'bg-[#7E22CE] text-white hover:bg-[#6B21A8]'
                                    : 'border border-[#A855F7]/40 bg-[#231438] text-[#D8B4FE] hover:bg-[#7E22CE] hover:text-white'
                                }`}
                              >
                                <Radio className="h-3 w-3" />
                                <span>
                                  {playingId === `${item.id}:playback` ? 'Sending…' : 'Play Global'}
                                </span>
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  void playPreviewAudio(
                                    `ann-${item.id}`,
                                    `/api/announcements/audio/${encodeURIComponent(item.filename)}`
                                  )
                                }
                                title="Preview in Browser"
                                className="inline-flex items-center gap-1 rounded border border-[#222B38] bg-[#0B0F14] px-2 py-1 text-[11px] text-[#CBD5E1] hover:border-[#38BDF8] cursor-pointer"
                              >
                                {isPreviewing ? (
                                  <Pause className="h-3 w-3 text-[#38BDF8]" />
                                ) : (
                                  <Play className="h-3 w-3 text-[#38BDF8]" />
                                )}
                                <span>{isPreviewing ? 'Stop' : 'Preview'}</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleToggleAnnouncementStatus(item)}
                                className="rounded border border-[#222B38] bg-[#0B0F14] px-2 py-1 text-[11px] text-[#CBD5E1] hover:border-[#F59E0B] cursor-pointer"
                              >
                                {item.status === 'active' ? 'Disable' : 'Enable'}
                              </button>
                              {confirmDeleteAnnId === item.id ? (
                                <button
                                  type="button"
                                  onClick={() => void handleDeleteAnnouncement(item)}
                                  className="rounded bg-[#DC2626] px-2 py-1 text-[11px] font-semibold text-white cursor-pointer"
                                >
                                  Confirm
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteAnnId(item.id)}
                                  title="Delete announcement & linked schedules"
                                  className="rounded border border-[#222B38] bg-[#0B0F14] p-1 text-[#94A3B8] hover:border-[#EF4444] hover:text-[#FCA5A5] cursor-pointer"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ====================================================================
          TAB 3: SCHEDULED PLAYBACK & EXPIRATIONS (CRON)
         ==================================================================== */}
      {activeTab === 'schedules' && (
        <div className="space-y-5">
          <form
            onSubmit={(e) => void handleSaveSchedule(e)}
            className="rounded-md border border-[#222B38] bg-[#11161D] p-5 space-y-4"
          >
            <div className="flex items-center justify-between gap-2 border-b border-[#1E2734] pb-2.5">
              <div className="text-xs font-semibold text-[#EEF2F6]">
                {editingScheduleId ? 'Edit Scheduled Playback Job' : 'Create Scheduled Announcement (Cron)'}
              </div>
              {editingScheduleId && (
                <button
                  type="button"
                  onClick={resetScheduleForm}
                  className="text-xs text-[#94A3B8] hover:text-[#EEF2F6] cursor-pointer"
                >
                  Cancel Edit
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2">
              <div>
                <label className="block text-xs text-[#94A3B8]">Saved Audio File</label>
                <select
                  value={schedAudioId}
                  onChange={(e) => setSchedAudioId(e.target.value)}
                  className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                >
                  {(stateData?.announcements ?? []).map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.title} ({a.filename})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs text-[#94A3B8]">Schedule Type</label>
                <select
                  value={schedType}
                  onChange={(e) => setSchedType(e.target.value as 'recurring' | 'onetime')}
                  className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                >
                  <option value="recurring">Recurring (Days of Week + Time)</option>
                  <option value="onetime">One-Time Date / Time</option>
                </select>
              </div>
            </div>

            <div>
              <div className="text-xs text-[#94A3B8]">Playback Mode</div>
              <div className="mt-1.5 grid grid-cols-1 gap-2 sm:grid-cols-2">
                <button
                  type="button"
                  onClick={() => setSchedPlaybackMode('localplay')}
                  className={`rounded-md border px-3 py-2 text-left text-xs transition-colors cursor-pointer ${
                    schedPlaybackMode === 'localplay'
                      ? 'border-[#38BDF8] bg-[#0F2436] text-[#EEF2F6]'
                      : 'border-[#222B38] bg-[#0B0F14] text-[#94A3B8] hover:border-[#334155]'
                  }`}
                >
                  <div className="font-semibold">Local Playback</div>
                  <div className="font-mono text-[10px] text-[#94A3B8]">
                    rpt localplay — plays on the selected node only
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => setSchedPlaybackMode('playback')}
                  className={`rounded-md border px-3 py-2 text-left text-xs transition-colors cursor-pointer ${
                    schedPlaybackMode === 'playback'
                      ? 'border-[#A855F7] bg-[#231438] text-[#EEF2F6]'
                      : 'border-[#222B38] bg-[#0B0F14] text-[#94A3B8] hover:border-[#334155]'
                  }`}
                >
                  <div className="font-semibold">Global Playback</div>
                  <div className="font-mono text-[10px] text-[#94A3B8]">
                    rpt playback — plays on the selected node + all connected nodes
                  </div>
                </button>
              </div>
            </div>

            {schedType === 'recurring' ? (
              <div className="space-y-4 rounded-md border border-[#1E2734] bg-[#0B0F14]/70 p-4">
                {/* Quick Repeater Cron Presets */}
                <div className="space-y-1.5">
                  <div className="text-[11px] font-medium text-[#94A3B8]">
                    Quick Cron Presets
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {CRON_QUICK_PRESETS.map((preset) => (
                      <button
                        key={preset.label}
                        type="button"
                        onClick={() => {
                          setSchedCronMinute(preset.minute);
                          setSchedCronHour(preset.hour);
                          setSchedCronDom(preset.dom);
                          setSchedCronMonth(preset.month);
                          setSchedDays([...preset.days]);
                          setSchedError(null);
                        }}
                        className="rounded border border-[#222B38] bg-[#11161D] px-2.5 py-1 text-[11px] text-[#CBD5E1] hover:border-[#38BDF8] hover:text-[#EEF2F6] transition-colors cursor-pointer"
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Cron Fields Grid: Minute, Hour, Day of Month, Month */}
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  {/* Minute (0-59) */}
                  <div className="space-y-1.5">
                    <label className="flex items-center justify-between text-xs text-[#CBD5E1]">
                      <span>Minute (0–59)</span>
                      <span className="font-mono text-[10px] text-[#64748B]">e.g. */30, 0,30</span>
                    </label>
                    <input
                      type="text"
                      value={schedCronMinute}
                      onChange={(e) => {
                        setSchedCronMinute(e.target.value);
                        setSchedError(null);
                      }}
                      placeholder="0, */15, */30"
                      className="w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                    />
                    <select
                      aria-label="Quick pick minute cron expression"
                      value={MINUTE_CRON_OPTIONS.some((o) => o.value === schedCronMinute) ? schedCronMinute : ''}
                      onChange={(e) => {
                        if (e.target.value) {
                          setSchedCronMinute(e.target.value);
                          setSchedError(null);
                        }
                      }}
                      className="w-full rounded border border-[#1E2734] bg-[#11161D] px-2 py-1 text-[11px] text-[#94A3B8] focus:border-[#38BDF8] focus:outline-none"
                    >
                      <option value="">Quick pick minute…</option>
                      {MINUTE_CRON_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* Hour (0-23) */}
                  <div className="space-y-1.5">
                    <label className="flex items-center justify-between text-xs text-[#CBD5E1]">
                      <span>Hour (0–23)</span>
                      <span className="font-mono text-[10px] text-[#64748B]">e.g. 7-21/2, *</span>
                    </label>
                    <input
                      type="text"
                      value={schedCronHour}
                      onChange={(e) => {
                        setSchedCronHour(e.target.value);
                        setSchedError(null);
                      }}
                      placeholder="*, 7-21/2, 8,20"
                      className="w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                    />
                    <select
                      aria-label="Quick pick hour cron expression"
                      value={HOUR_CRON_OPTIONS.some((o) => o.value === schedCronHour) ? schedCronHour : ''}
                      onChange={(e) => {
                        if (e.target.value) {
                          setSchedCronHour(e.target.value);
                          setSchedError(null);
                        }
                      }}
                      className="w-full rounded border border-[#1E2734] bg-[#11161D] px-2 py-1 text-[11px] text-[#94A3B8] focus:border-[#38BDF8] focus:outline-none"
                    >
                      <option value="">Quick pick hour…</option>
                      {HOUR_CRON_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* Day of Month (1-31) */}
                  <div className="space-y-1.5">
                    <label className="flex items-center justify-between text-xs text-[#CBD5E1]">
                      <span>Day of Month (1–31)</span>
                      <span className="font-mono text-[10px] text-[#64748B]">default *</span>
                    </label>
                    <input
                      type="text"
                      value={schedCronDom}
                      onChange={(e) => {
                        setSchedCronDom(e.target.value);
                        setSchedError(null);
                      }}
                      placeholder="*, 1, 1,15"
                      className="w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                    />
                    <select
                      aria-label="Quick pick day of month cron expression"
                      value={DOM_CRON_OPTIONS.some((o) => o.value === schedCronDom) ? schedCronDom : ''}
                      onChange={(e) => {
                        if (e.target.value) {
                          setSchedCronDom(e.target.value);
                          setSchedError(null);
                        }
                      }}
                      className="w-full rounded border border-[#1E2734] bg-[#11161D] px-2 py-1 text-[11px] text-[#94A3B8] focus:border-[#38BDF8] focus:outline-none"
                    >
                      <option value="">Quick pick day…</option>
                      {DOM_CRON_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* Month (1-12) */}
                  <div className="space-y-1.5">
                    <label className="flex items-center justify-between text-xs text-[#CBD5E1]">
                      <span>Month (1–12)</span>
                      <span className="font-mono text-[10px] text-[#64748B]">default *</span>
                    </label>
                    <input
                      type="text"
                      value={schedCronMonth}
                      onChange={(e) => {
                        setSchedCronMonth(e.target.value);
                        setSchedError(null);
                      }}
                      placeholder="*, 6-11"
                      className="w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                    />
                    <select
                      aria-label="Quick pick month cron expression"
                      value={MONTH_CRON_OPTIONS.some((o) => o.value === schedCronMonth) ? schedCronMonth : ''}
                      onChange={(e) => {
                        if (e.target.value) {
                          setSchedCronMonth(e.target.value);
                          setSchedError(null);
                        }
                      }}
                      className="w-full rounded border border-[#1E2734] bg-[#11161D] px-2 py-1 text-[11px] text-[#94A3B8] focus:border-[#38BDF8] focus:outline-none"
                    >
                      <option value="">Quick pick month…</option>
                      {MONTH_CRON_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {/* Days of the Week */}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <div className="space-y-1.5">
                    <label className="block text-xs text-[#CBD5E1]">Days of the Week (0=Sun … 6=Sat)</label>
                    <div className="flex flex-wrap gap-1.5">
                      {DAY_LABELS.map((day, idx) => {
                        const picked = schedDays.includes(idx);
                        return (
                          <button
                            key={day}
                            type="button"
                            onClick={() =>
                              setSchedDays((prev) =>
                                prev.includes(idx)
                                  ? prev.filter((d) => d !== idx)
                                  : [...prev, idx].sort((a, b) => a - b)
                              )
                            }
                            className={`rounded border px-2.5 py-1 font-mono text-xs cursor-pointer ${
                              picked
                                ? 'border-[#38BDF8] bg-[#0F2436] text-[#EEF2F6]'
                                : 'border-[#222B38] bg-[#11161D] text-[#94A3B8]'
                            }`}
                          >
                            {day}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setSchedDays([0, 1, 2, 3, 4, 5, 6])}
                      className="rounded border border-[#222B38] bg-[#11161D] px-2 py-1 text-[11px] text-[#94A3B8] hover:border-[#38BDF8] hover:text-[#EEF2F6] cursor-pointer"
                    >
                      Every Day
                    </button>
                    <button
                      type="button"
                      onClick={() => setSchedDays([1, 2, 3, 4, 5])}
                      className="rounded border border-[#222B38] bg-[#11161D] px-2 py-1 text-[11px] text-[#94A3B8] hover:border-[#38BDF8] hover:text-[#EEF2F6] cursor-pointer"
                    >
                      Weekdays
                    </button>
                    <button
                      type="button"
                      onClick={() => setSchedDays([0, 6])}
                      className="rounded border border-[#222B38] bg-[#11161D] px-2 py-1 text-[11px] text-[#94A3B8] hover:border-[#38BDF8] hover:text-[#EEF2F6] cursor-pointer"
                    >
                      Weekends
                    </button>
                  </div>
                </div>

                {/* Live 5-Field Crontab Expression Preview */}
                {(() => {
                  const minV = schedCronMinute.trim() || '0';
                  const hrV = schedCronHour.trim() || '*';
                  const domV = schedCronDom.trim() || '*';
                  const monV = schedCronMonth.trim() || '*';
                  const dowV =
                    schedDays.length === 0 || schedDays.length === 7 ? '*' : schedDays.join(',');
                  const liveErr =
                    validateClientCronField(minV, 0, 59) ||
                    validateClientCronField(hrV, 0, 23) ||
                    validateClientCronField(domV, 1, 31) ||
                    validateClientCronField(monV, 1, 12);
                  return (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-[#222B38] bg-[#11161D] px-3 py-2 text-xs">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-[11px] text-[#94A3B8]">Crontab:</span>
                        <code className="rounded bg-[#0B0F14] px-2 py-0.5 font-mono text-xs font-semibold text-[#38BDF8]">
                          {`${minV} ${hrV} ${domV} ${monV} ${dowV}`}
                        </code>
                        <span className="font-mono text-[10px] text-[#64748B]">
                          (min hr dom mon dow)
                        </span>
                      </div>
                      {liveErr ? (
                        <span className="text-[11px] text-[#FCA5A5]">{liveErr}</span>
                      ) : (
                        <span className="text-[11px] text-[#86EFAC]">
                          {describeCronField(minV, 'minute')} · {describeCronField(hrV, 'hour')}
                        </span>
                      )}
                    </div>
                  );
                })()}
              </div>
            ) : (
              <div>
                <label className="block text-xs text-[#94A3B8]">One-Time Play Date &amp; Time</label>
                <input
                  type="datetime-local"
                  value={schedOneTimeAt}
                  onChange={(e) => setSchedOneTimeAt(e.target.value)}
                  className="mt-1 w-full max-w-xs rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6]"
                />
              </div>
            )}

            {/* Target ASL Nodes */}
            <div className="border-t border-[#1E2734] pt-4">
              {renderGroupedNodeSelector(
                schedTargetNodes,
                setSchedTargetNodes,
                'Target ASL Nodes for Schedule'
              )}
            </div>

            {/* Expiration Rules */}
            <div className="grid grid-cols-1 gap-3.5 border-t border-[#1E2734] pt-4 md:grid-cols-2">
              <div>
                <label className="block text-xs text-[#94A3B8]">
                  Expiration Rule (Optional)
                </label>
                <select
                  value={schedExpirationAction}
                  onChange={(e) =>
                    setSchedExpirationAction(e.target.value as AnnouncementExpirationAction)
                  }
                  className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 text-xs text-[#EEF2F6]"
                >
                  <option value="none">None (Keep Active)</option>
                  <option value="disable">Disable Schedule &amp; Audio After Date/Time</option>
                  <option value="delete">Delete Schedule &amp; Audio File After Date/Time</option>
                </select>
              </div>
              {schedExpirationAction !== 'none' && (
                <div>
                  <label className="block text-xs text-[#94A3B8]">Expires At</label>
                  <input
                    type="datetime-local"
                    value={schedExpiresAt}
                    onChange={(e) => setSchedExpiresAt(e.target.value)}
                    required
                    className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6]"
                  />
                </div>
              )}
            </div>

            {schedError && (
              <div className="rounded-md border border-[#EF4444]/40 bg-[#2A1418] px-3 py-2 text-xs text-[#FCA5A5]">
                {schedError}
              </div>
            )}

            <div className="flex justify-end pt-2">
              <button
                type="submit"
                disabled={savingSchedule}
                className="inline-flex items-center gap-1.5 rounded-md bg-[#0284C7] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0369A1] disabled:opacity-50 cursor-pointer"
              >
                <CalendarClock className="h-3.5 w-3.5" />
                <span>
                  {savingSchedule
                    ? 'Saving Schedule…'
                    : editingScheduleId
                    ? 'Update Schedule'
                    : 'Create Schedule'}
                </span>
              </button>
            </div>
          </form>

          {/* Scheduled Jobs Table */}
          <div className="overflow-hidden rounded-md border border-[#222B38] bg-[#11161D]">
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-[#222B38] bg-[#0E131A] text-[#94A3B8]">
                    <th className="px-4 py-3 font-medium">Audio</th>
                    <th className="px-4 py-3 font-medium">Target Nodes</th>
                    <th className="px-4 py-3 font-medium">Mode</th>
                    <th className="px-4 py-3 font-medium">Schedule</th>
                    <th className="px-4 py-3 font-medium">Expiration</th>
                    <th className="px-4 py-3 font-medium">Status</th>
                    <th className="px-4 py-3 text-right font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1E2734]">
                  {(stateData?.schedules ?? []).length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-4 py-8 text-center text-[#94A3B8]">
                        No scheduled announcements configured for your allowed nodes.
                      </td>
                    </tr>
                  ) : (
                    (stateData?.schedules ?? []).map((sched) => (
                      <tr key={sched.id} className="hover:bg-[#151C26]">
                        <td className="px-4 py-3">
                          <div className="font-semibold text-[#EEF2F6]">{sched.audioTitle}</div>
                          <div className="font-mono text-[10px] text-[#64748B]">{sched.audioFilename}</div>
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex flex-wrap gap-1">
                            {sched.targetNodes.map((k) => (
                              <span
                                key={k}
                                className="rounded border border-[#222B38] bg-[#0B0F14] px-2 py-0.5 font-mono text-[10px] text-[#CBD5E1]"
                              >
                                {formatNodeBadge(k)}
                              </span>
                            ))}
                          </div>
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => void handleToggleSchedulePlaybackMode(sched)}
                            title="Click to toggle between Local Playback (rpt localplay) and Global Playback (rpt playback)"
                            className={`rounded border px-2 py-0.5 font-mono text-[10px] transition-colors cursor-pointer ${
                              sched.playbackMode === 'playback'
                                ? 'border-[#A855F7]/50 bg-[#231438] text-[#D8B4FE] hover:border-[#A855F7]'
                                : 'border-[#38BDF8]/40 bg-[#0F2436] text-[#38BDF8] hover:border-[#38BDF8]'
                            }`}
                          >
                            {sched.playbackMode === 'playback'
                              ? 'Global · rpt playback'
                              : 'Local · rpt localplay'}
                          </button>
                        </td>
                        <td className="px-4 py-3 text-[11px] text-[#CBD5E1]">
                          {(() => {
                            const summary = formatScheduleSummary(sched);
                            return (
                              <div>
                                <div className="whitespace-nowrap">{summary.primary}</div>
                                <div className="mt-0.5 font-mono text-[10px] text-[#38BDF8]">
                                  {summary.cronLine}
                                </div>
                              </div>
                            );
                          })()}
                        </td>
                        <td className="px-4 py-3 text-[11px] text-[#94A3B8]">
                          {sched.expirationAction === 'none' || !sched.expiresAt ? (
                            'None'
                          ) : (
                            <div>
                              <div className="font-mono text-[#FDE68A]">
                                {sched.expirationAction === 'delete' ? 'Delete' : 'Disable'} after
                              </div>
                              <div className="font-mono text-[10px]">
                                {new Date(sched.expiresAt).toLocaleString()}
                              </div>
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          {sched.status === 'active' ? (
                            <span className="rounded border border-[#22C55E]/30 bg-[#0D2118] px-2 py-0.5 font-mono text-[10px] text-[#86EFAC]">
                              Active
                            </span>
                          ) : sched.status === 'expired_disabled' ? (
                            <span className="rounded border border-[#F59E0B]/40 bg-[#231B0E] px-2 py-0.5 font-mono text-[10px] text-[#FDE68A]">
                              Expired-Disabled
                            </span>
                          ) : (
                            <span className="rounded border border-[#64748B]/40 bg-[#1A222E] px-2 py-0.5 font-mono text-[10px] text-[#94A3B8]">
                              Disabled
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={runningScheduleId === sched.id}
                              onClick={() => void handleRunScheduleNow(sched)}
                              title={`Play now using ${
                                sched.playbackMode === 'playback' ? 'rpt playback' : 'rpt localplay'
                              }`}
                              className="inline-flex items-center gap-1 rounded bg-[#0284C7] px-2 py-1 text-[11px] font-semibold text-white hover:bg-[#0369A1] disabled:opacity-40 cursor-pointer"
                            >
                              <Radio className="h-3 w-3" />
                              <span>{runningScheduleId === sched.id ? 'Sending…' : 'Run Now'}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => startEditSchedule(sched)}
                              className="rounded border border-[#222B38] bg-[#0B0F14] px-2 py-1 text-[11px] text-[#CBD5E1] hover:border-[#38BDF8] cursor-pointer"
                            >
                              Edit
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleToggleScheduleStatus(sched)}
                              className="rounded border border-[#222B38] bg-[#0B0F14] px-2 py-1 text-[11px] text-[#CBD5E1] hover:border-[#F59E0B] cursor-pointer"
                            >
                              {sched.status === 'active' ? 'Disable' : 'Enable'}
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleDeleteSchedule(sched)}
                              className="rounded border border-[#222B38] bg-[#0B0F14] p-1 text-[#94A3B8] hover:border-[#EF4444] hover:text-[#FCA5A5] cursor-pointer"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ====================================================================
          TAB 4: VOICE MANAGER (KOKORO-82M & PIPER)
         ==================================================================== */}
      {activeTab === 'voices' && (
        <div className="space-y-5">
          {/* Kokoro-82M Neural TTS Engine Management Card */}
          <div className="rounded-md border border-[#1E3A5F] bg-[#11161D] p-4 space-y-3">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-semibold text-[#EEF2F6]">
                    Kokoro-82M Neural TTS (ONNX)
                  </span>
                  <span
                    className={`rounded border px-2 py-0.5 font-mono text-[10px] ${
                      !stateData?.engineStatus?.isLiveMode || stateData.engineStatus.kokoroReady
                        ? 'border-[#22C55E]/40 bg-[#0D2318] text-[#86EFAC]'
                        : 'border-[#F59E0B]/40 bg-[#231B0E] text-[#FDE68A]'
                    }`}
                  >
                    {!stateData?.engineStatus?.isLiveMode
                      ? 'Workbench Preview Ready'
                      : stateData.engineStatus.kokoroReady
                      ? 'Installed & Ready'
                      : 'Not Installed'}
                  </span>
                </div>
                <p className="text-[11px] text-[#94A3B8]">
                  High-naturalness Apache 2.0 neural voice engine with {kokoroVoices.length} built-in voices in a single install (<code className="font-mono text-[#CBD5E1]">{stateData?.engineStatus?.kokoroDir || '/opt/kokoro'}</code>).
                  Runs alongside Piper TTS—pick either engine per announcement in Tab 1.
                </p>
                {stateData?.engineStatus?.isLiveMode && (
                  <p className="font-mono text-[10px] text-[#64748B]">
                    Python runtime: {stateData.engineStatus.kokoroPythonPath || 'Not installed'} ·
                    Model: {stateData.engineStatus.kokoroModelPath ? 'kokoro-v1.0.onnx' : 'Missing'} ·
                    Voices pack: {stateData.engineStatus.kokoroVoicesPath ? 'voices-v1.0.bin' : 'Missing'}
                  </p>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {role === 'admin' && (
                  <button
                    type="button"
                    disabled={installingKokoro}
                    onClick={() => void handleInstallKokoroEngine()}
                    className="inline-flex items-center gap-1.5 rounded-md bg-[#0284C7] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#0369A1] disabled:opacity-50 cursor-pointer"
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>
                      {installingKokoro
                        ? 'Installing Kokoro-82M…'
                        : stateData?.engineStatus?.kokoroReady
                        ? 'Verify / Reinstall Kokoro-82M'
                        : 'Install Kokoro-82M (~340 MB)'}
                    </span>
                  </button>
                )}
              </div>
            </div>
            {kokoroInstallSteps.length > 0 && (
              <div className="rounded border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-[11px] text-[#CBD5E1] space-y-0.5">
                {kokoroInstallSteps.map((line, i) => (
                  <div key={i}>{line}</div>
                ))}
              </div>
            )}
          </div>

          {/* Local Voices Directory Path */}
          <div className="rounded-md border border-[#222B38] bg-[#11161D] p-4 flex flex-wrap items-end justify-between gap-3">
            <div className="min-w-0 flex-1">
              <label className="block text-xs text-[#94A3B8]">
                Local Piper Voices Directory (.onnx &amp; .onnx.json models)
              </label>
              <input
                type="text"
                value={voicesDirInput}
                disabled={role !== 'admin'}
                onChange={(e) => setVoicesDirInput(e.target.value)}
                placeholder="/opt/piper/voices"
                className="mt-1 w-full max-w-lg rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-1.5 font-mono text-xs text-[#EEF2F6] disabled:opacity-60"
              />
            </div>
            {role === 'admin' && (
              <button
                type="button"
                onClick={() => void handleSaveVoicesDir()}
                className="rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-1.5 text-xs font-medium text-[#38BDF8] hover:border-[#38BDF8] cursor-pointer"
              >
                Save Directory Path
              </button>
            )}
          </div>

          {/* Installed Voices Table */}
          <div className="rounded-md border border-[#222B38] bg-[#11161D] overflow-hidden">
            <div className="border-b border-[#222B38] bg-[#0E131A] px-4 py-3 text-xs font-semibold text-[#EEF2F6]">
              Installed Local Piper Voices ({installedVoices.length})
            </div>
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-[#1E2734] text-[#94A3B8]">
                    <th className="px-4 py-2.5 font-medium">Voice Name</th>
                    <th className="px-4 py-2.5 font-medium">Locale</th>
                    <th className="px-4 py-2.5 font-medium">Quality</th>
                    <th className="px-4 py-2.5 font-medium">File Size</th>
                    <th className="px-4 py-2.5 text-right font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1E2734]">
                  {installedVoices.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-4 py-6 text-center text-[#94A3B8]">
                        No Piper .onnx voice models found in this directory. Download one below.
                      </td>
                    </tr>
                  ) : (
                    installedVoices.map((v) => {
                      const isTesting = playingAudioKey === `voice-${v.modelName}`;
                      return (
                        <tr key={v.modelName} className="hover:bg-[#151C26]">
                          <td className="px-4 py-2.5">
                            <div className="font-semibold text-[#EEF2F6]">{v.voiceName}</div>
                            <div className="font-mono text-[10px] text-[#64748B]">{v.modelName}</div>
                          </td>
                          <td className="px-4 py-2.5 font-mono text-[#CBD5E1]">{v.locale}</td>
                          <td className="px-4 py-2.5">
                            <span className="rounded border border-[#222B38] bg-[#0B0F14] px-2 py-0.5 font-mono text-[10px] text-[#38BDF8]">
                              {v.quality}
                            </span>
                          </td>
                          <td className="px-4 py-2.5 font-mono text-[#94A3B8] tabular-nums">
                            {formatBytes(v.sizeBytes)}
                          </td>
                          <td className="px-4 py-2.5 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                disabled={testingVoiceModel === v.modelName}
                                onClick={async () => {
                                  setTestingVoiceModel(v.modelName);
                                  await playPreviewAudio(
                                    `voice-${v.modelName}`,
                                    '/api/announcements/voices/test',
                                    { modelName: v.modelName }
                                  );
                                  setTestingVoiceModel(null);
                                }}
                                className="inline-flex items-center gap-1 rounded border border-[#222B38] bg-[#0B0F14] px-2.5 py-1 text-[11px] text-[#CBD5E1] hover:border-[#38BDF8] cursor-pointer"
                              >
                                {isTesting ? (
                                  <Pause className="h-3 w-3 text-[#38BDF8]" />
                                ) : (
                                  <Play className="h-3 w-3 text-[#38BDF8]" />
                                )}
                                <span>{isTesting ? 'Stop' : 'Test Sample'}</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleDeleteVoice(v.modelName)}
                                className="rounded border border-[#222B38] bg-[#0B0F14] p-1 text-[#94A3B8] hover:border-[#EF4444] hover:text-[#FCA5A5] cursor-pointer"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Voice Download Error Banner */}
          {voiceError && (
            <div className="flex items-start justify-between gap-3 rounded-md border border-[#EF4444]/40 bg-[#2A1418] px-4 py-3 text-xs text-[#FCA5A5]">
              <div>{voiceError}</div>
              <button
                type="button"
                onClick={() => setVoiceError(null)}
                className="shrink-0 font-mono text-[11px] text-[#FCA5A5] hover:text-white cursor-pointer"
              >
                Dismiss
              </button>
            </div>
          )}

          {/* Download Progress Bar */}
          {downloadingModel && (
            <div className="rounded-md border border-[#38BDF8]/40 bg-[#0F2436] p-4 space-y-2">
              <div className="flex items-center justify-between text-xs text-[#EEF2F6]">
                <span>Streaming &amp; verifying {downloadingModel} (.onnx + .onnx.json) to disk…</span>
                <span className="font-mono text-[#38BDF8]">{downloadProgress}%</span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-[#0B0F14]">
                <div
                  className="h-full bg-[#38BDF8] transition-all duration-300"
                  style={{ width: `${downloadProgress}%` }}
                />
              </div>
            </div>
          )}

          {/* Download Official Piper Voices Catalog */}
          <div className="rounded-md border border-[#222B38] bg-[#11161D] p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="text-xs font-semibold text-[#EEF2F6]">
                  Download New Piper Voices (Official Hugging Face rhasspy/piper-voices)
                </div>
                <div className="text-[11px] text-[#94A3B8]">
                  Downloads both the .onnx model and .onnx.json config directly into your Piper voices directory.
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#64748B]" />
                  <input
                    type="text"
                    value={voiceSearch}
                    onChange={(e) => setVoiceSearch(e.target.value)}
                    placeholder="Search voices…"
                    className="rounded-md border border-[#222B38] bg-[#0B0F14] py-1.5 pl-8 pr-3 text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                  />
                </div>
                <select
                  value={voiceLocaleFilter}
                  onChange={(e) => setVoiceLocaleFilter(e.target.value)}
                  className="rounded-md border border-[#222B38] bg-[#0B0F14] px-2.5 py-1.5 text-xs text-[#EEF2F6]"
                >
                  <option value="all">All Languages / Accents</option>
                  {availableLocales.map(([loc, lbl]) => (
                    <option key={loc} value={loc}>
                      {lbl} ({loc})
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
              {filteredCatalog.map((c) => (
                <div
                  key={c.modelName}
                  className="flex flex-col justify-between rounded-md border border-[#1E2734] bg-[#0B0F14] p-3.5 space-y-2.5"
                >
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-[#EEF2F6]">{c.voiceName}</span>
                      <span className="rounded border border-[#222B38] bg-[#11161D] px-1.5 py-0.5 font-mono text-[10px] text-[#38BDF8]">
                        {c.quality}
                      </span>
                    </div>
                    <div className="mt-0.5 text-[11px] text-[#94A3B8]">
                      {c.languageLabel} · {c.sizeMb.toFixed(1)} MB
                      {c.quality === 'high' ? ' · Higher RAM/CPU' : ''}
                    </div>
                    <div className="mt-1 font-mono text-[10px] text-[#64748B] truncate">
                      {c.modelName}
                    </div>
                  </div>
                  {c.installed ? (
                    <div className="inline-flex items-center gap-1 text-[11px] font-medium text-[#22C55E]">
                      <Check className="h-3.5 w-3.5" />
                      <span>Installed</span>
                    </div>
                  ) : (
                    <button
                      type="button"
                      disabled={Boolean(downloadingModel)}
                      onClick={() => void handleDownloadVoice({ modelName: c.modelName })}
                      className="inline-flex items-center justify-center gap-1.5 rounded-md border border-[#38BDF8]/40 bg-[#0F2436] px-3 py-1.5 text-xs font-medium text-[#38BDF8] hover:bg-[#0284C7] hover:text-white disabled:opacity-40 cursor-pointer"
                    >
                      <Download className="h-3.5 w-3.5" />
                      <span>Download</span>
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>

          {/* Custom Voice URL Pair Downloader */}
          <div className="rounded-md border border-[#222B38] bg-[#11161D] p-5 space-y-3">
            <div>
              <div className="text-xs font-semibold text-[#EEF2F6]">
                Custom Voice URL (Community / Custom Piper .onnx + .onnx.json)
              </div>
              <div className="text-[11px] text-[#94A3B8]">
                Hugging Face /blob/ links are converted to /resolve/ automatically, and .onnx.json is auto-derived if left blank.
              </div>
            </div>
            <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
              <div>
                <label className="block text-[11px] text-[#94A3B8]">.onnx Model URL</label>
                <input
                  type="url"
                  value={customOnnxUrl}
                  onChange={(e) => setCustomOnnxUrl(e.target.value)}
                  placeholder="https://huggingface.co/.../model.onnx"
                  className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-1.5 font-mono text-xs text-[#EEF2F6]"
                />
              </div>
              <div>
                <label className="block text-[11px] text-[#94A3B8]">.onnx.json Config URL</label>
                <input
                  type="url"
                  value={customJsonUrl}
                  onChange={(e) => setCustomJsonUrl(e.target.value)}
                  placeholder="https://huggingface.co/.../model.onnx.json"
                  className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-1.5 font-mono text-xs text-[#EEF2F6]"
                />
              </div>
              <div>
                <label className="block text-[11px] text-[#94A3B8]">Model Name (Optional)</label>
                <input
                  type="text"
                  value={customModelName}
                  onChange={(e) => setCustomModelName(e.target.value)}
                  placeholder="e.g. en_US-custom-medium"
                  className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-1.5 font-mono text-xs text-[#EEF2F6]"
                />
              </div>
            </div>
            <div className="flex justify-end">
              <button
                type="button"
                disabled={Boolean(downloadingModel) || !customOnnxUrl.trim()}
                onClick={() =>
                  void handleDownloadVoice({
                    modelName: customModelName.trim() || undefined,
                    onnxUrl: customOnnxUrl.trim(),
                    jsonUrl: customJsonUrl.trim() || undefined,
                  })
                }
                className="inline-flex items-center gap-1.5 rounded-md bg-[#0284C7] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#0369A1] disabled:opacity-40 cursor-pointer"
              >
                <Download className="h-3.5 w-3.5" />
                <span>Download Custom Voice Pair</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ====================================================================
          TAB 5: NODE SYNC (PRIMARY HUB / SATELLITE PULL)
         ==================================================================== */}
      {activeTab === 'sync' && stateData && (
        <div className="space-y-5">
          {!stateData.canManageSync ? (
            /* Announcement Manager Read-Only Sync Status View */
            <div className="space-y-4">
              <div className="rounded-md border border-[#222B38] bg-[#11161D] p-4 flex items-center gap-3 text-xs text-[#94A3B8]">
                <ShieldCheck className="h-4 w-4 shrink-0 text-[#38BDF8]" />
                <span>
                  Read-only multi-site sync status for your assigned sites and nodes. Only Admin accounts can modify pairing tokens, site registrations, or Primary/Satellite sync modes.
                </span>
              </div>

              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                {stateData.sync.sites.length === 0 ? (
                  <div className="rounded-md border border-[#222B38] bg-[#11161D] p-5 text-xs text-[#94A3B8]">
                    No remote Satellite sites are assigned to your account.
                  </div>
                ) : (
                  stateData.sync.sites.map((site) => (
                    <div
                      key={site.siteId}
                      className="rounded-md border border-[#222B38] bg-[#11161D] p-4 space-y-2.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div>
                          <div className="text-xs font-semibold text-[#EEF2F6]">{site.siteName}</div>
                          <div className="font-mono text-[10px] text-[#64748B]">{site.siteId}</div>
                        </div>
                        <span
                          className={`inline-flex items-center gap-1 rounded px-2 py-0.5 font-mono text-[10px] ${
                            site.online
                              ? 'bg-[#0D2118] text-[#86EFAC]'
                              : 'bg-[#2A1418] text-[#FCA5A5]'
                          }`}
                        >
                          {site.online ? <Wifi className="h-3 w-3" /> : <WifiOff className="h-3 w-3" />}
                          {site.online ? 'Online' : 'Offline'}
                        </span>
                      </div>
                      <div className="text-[11px] text-[#94A3B8]">
                        Last Seen: <span className="font-mono text-[#CBD5E1]">{site.lastSeen ? new Date(site.lastSeen).toLocaleString() : 'Never'}</span>
                      </div>
                      <div className="flex flex-wrap gap-1">
                        {[...site.discoveredNodes, ...site.manualNodes].map((n) => (
                          <span
                            key={`${site.siteId}-${n.node}`}
                            className="rounded border border-[#222B38] bg-[#0B0F14] px-2 py-0.5 font-mono text-[10px] text-[#CBD5E1]"
                          >
                            {n.node} ({n.slug})
                          </span>
                        ))}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          ) : (
            /* Admin Full Primary Hub / Satellite Mode Controls */
            <>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <button
                  type="button"
                  onClick={() => void handleSwitchSyncMode('primary')}
                  className={`flex items-center gap-3 rounded-md border p-4 text-left cursor-pointer ${
                    stateData.sync.mode === 'primary'
                      ? 'border-[#38BDF8] bg-[#0F2436] text-[#EEF2F6]'
                      : 'border-[#222B38] bg-[#11161D] text-[#94A3B8]'
                  }`}
                >
                  <Server className="h-5 w-5 shrink-0 text-[#38BDF8]" />
                  <div>
                    <div className="text-xs font-semibold">Primary (Hub) Mode</div>
                    <div className="text-[11px] text-[#94A3B8]">
                      Register firewalled Satellite sites, issue Pairing Tokens, and dispatch multi-site broadcasts
                    </div>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => void handleSwitchSyncMode('satellite')}
                  className={`flex items-center gap-3 rounded-md border p-4 text-left cursor-pointer ${
                    stateData.sync.mode === 'satellite'
                      ? 'border-[#38BDF8] bg-[#0F2436] text-[#EEF2F6]'
                      : 'border-[#222B38] bg-[#11161D] text-[#94A3B8]'
                  }`}
                >
                  <Globe className="h-5 w-5 shrink-0 text-[#38BDF8]" />
                  <div>
                    <div className="text-xs font-semibold">Satellite (Pull) Mode</div>
                    <div className="text-[11px] text-[#94A3B8]">
                      For servers behind NAT/firewalls — polls Primary over outbound HTTPS (no port forwarding)
                    </div>
                  </div>
                </button>
              </div>

              {stateData.sync.mode === 'primary' ? (
                <div className="space-y-5">
                  {/* Primary Public URL + Register New Site */}
                  <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
                    <div className="rounded-md border border-[#222B38] bg-[#11161D] p-5 space-y-3">
                      <div className="text-xs font-semibold text-[#EEF2F6]">
                        Primary Console Reachable URL (for Satellite Pairing)
                      </div>
                      <p className="text-[11px] text-[#94A3B8]">
                        Defaults to this console&apos;s HTTPS endpoint (port 8443) and is included in one-click Pairing Bundles for remote Satellites.
                      </p>
                      <div className="flex gap-2">
                        <input
                          type="url"
                          value={primaryUrlDraft}
                          onChange={(e) => setPrimaryUrlDraft(e.target.value)}
                          placeholder="https://192.168.1.251:8443"
                          className="min-w-0 flex-1 rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6]"
                        />
                        <button
                          type="button"
                          onClick={() => void handleSavePrimaryUrl()}
                          className="rounded-md bg-[#0284C7] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#0369A1] cursor-pointer"
                        >
                          Save URL
                        </button>
                      </div>
                    </div>

                    <form
                      onSubmit={(e) => void handleAddSite(e)}
                      className="rounded-md border border-[#222B38] bg-[#11161D] p-5 space-y-3"
                    >
                      <div className="text-xs font-semibold text-[#EEF2F6]">
                        Register New Remote Satellite Site
                      </div>
                      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                        <div>
                          <label className="block text-[11px] text-[#94A3B8]">Friendly Site Name</label>
                          <input
                            type="text"
                            value={newSiteName}
                            onChange={(e) => setNewSiteName(e.target.value)}
                            placeholder="e.g. Santiago Peak"
                            className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-1.5 text-xs text-[#EEF2F6]"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] text-[#94A3B8]">
                            Optional Nodes (node:slug, comma-separated)
                          </label>
                          <input
                            type="text"
                            value={newSiteManualNodesText}
                            onChange={(e) => setNewSiteManualNodesText(e.target.value)}
                            placeholder="1999:dmr_bridge, 1001:p25_link"
                            className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-1.5 font-mono text-xs text-[#EEF2F6]"
                          />
                        </div>
                      </div>
                      <div className="flex justify-end">
                        <button
                          type="submit"
                          disabled={addingSite}
                          className="inline-flex items-center gap-1.5 rounded-md bg-[#0284C7] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#0369A1] disabled:opacity-50 cursor-pointer"
                        >
                          <Plus className="h-3.5 w-3.5" />
                          <span>{addingSite ? 'Registering…' : 'Register Site & Generate Token'}</span>
                        </button>
                      </div>
                    </form>
                  </div>

                  {/* Registered Satellite Sites Live Status Table */}
                  <div className="overflow-hidden rounded-md border border-[#222B38] bg-[#11161D]">
                    <div className="border-b border-[#222B38] bg-[#0E131A] px-4 py-3 text-xs font-semibold text-[#EEF2F6]">
                      Registered Remote Satellite Sites ({stateData.sync.sites.length})
                    </div>
                    <div className="overflow-x-auto">
                      <table className="w-full border-collapse text-left text-xs">
                        <thead>
                          <tr className="border-b border-[#1E2734] text-[#94A3B8]">
                            <th className="px-4 py-2.5 font-medium">Site Name &amp; ID</th>
                            <th className="px-4 py-2.5 font-medium">Status / Last Seen</th>
                            <th className="px-4 py-2.5 font-medium">Discovered &amp; Manual Nodes</th>
                            <th className="px-4 py-2.5 font-medium">Pairing Token</th>
                            <th className="px-4 py-2.5 text-right font-medium">Actions</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#1E2734]">
                          {stateData.sync.sites.length === 0 ? (
                            <tr>
                              <td colSpan={5} className="px-4 py-6 text-center text-[#94A3B8]">
                                No remote Satellite sites registered yet.
                              </td>
                            </tr>
                          ) : (
                            stateData.sync.sites.map((site) => {
                              const allSiteNodes = [...site.discoveredNodes, ...site.manualNodes];
                              return (
                                <tr key={site.siteId} className="hover:bg-[#151C26]">
                                  <td className="px-4 py-3">
                                    <div className="font-semibold text-[#EEF2F6]">{site.siteName}</div>
                                    <div className="font-mono text-[10px] text-[#64748B]">{site.siteId}</div>
                                  </td>
                                  <td className="px-4 py-3 whitespace-nowrap">
                                    <div className="flex items-center gap-1.5">
                                      <span
                                        className={`h-2 w-2 rounded-full ${
                                          site.online ? 'bg-[#22C55E]' : 'bg-[#EF4444]'
                                        }`}
                                      />
                                      <span className={site.online ? 'text-[#86EFAC]' : 'text-[#FCA5A5]'}>
                                        {site.online ? 'Online' : 'Offline'} ({site.syncState})
                                      </span>
                                    </div>
                                    <div className="mt-0.5 font-mono text-[10px] text-[#64748B]">
                                      {site.lastSeen ? new Date(site.lastSeen).toLocaleString() : 'Awaiting heartbeat'}
                                    </div>
                                  </td>
                                  <td className="px-4 py-3">
                                    {allSiteNodes.length === 0 ? (
                                      <span className="text-[11px] text-[#64748B]">
                                        Auto-populates on first heartbeat
                                      </span>
                                    ) : (
                                      <div className="flex flex-wrap gap-1">
                                        {allSiteNodes.map((n, idx) => (
                                          <span
                                            key={`${site.siteId}-${n.node}-${idx}`}
                                            className="rounded border border-[#222B38] bg-[#0B0F14] px-2 py-0.5 font-mono text-[10px] text-[#CBD5E1]"
                                          >
                                            {n.node} ({n.slug})
                                          </span>
                                        ))}
                                      </div>
                                    )}
                                  </td>
                                  <td className="px-4 py-3">
                                    <div className="flex flex-wrap items-center gap-1.5">
                                      <code className="rounded bg-[#0B0F14] px-2 py-0.5 font-mono text-[10px] text-[#38BDF8]">
                                        {site.pairingToken.slice(0, 14)}…
                                      </code>
                                      <button
                                        type="button"
                                        onClick={() => void copyPairingToken(site)}
                                        title="Copy only the Pairing Token (dvs_pair_...)"
                                        className="inline-flex items-center gap-1 rounded border border-[#222B38] bg-[#0B0F14] px-2 py-0.5 text-[10px] text-[#CBD5E1] hover:border-[#38BDF8] cursor-pointer"
                                      >
                                        {copiedSiteId === `${site.siteId}:token` ? (
                                          <Check className="h-3 w-3 text-[#22C55E]" />
                                        ) : (
                                          <Copy className="h-3 w-3" />
                                        )}
                                        <span>{copiedSiteId === `${site.siteId}:token` ? 'Copied' : 'Copy Token'}</span>
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => void copyPairingBundle(site)}
                                        title="Copy Primary URL, Site ID, and Pairing Token"
                                        className="inline-flex items-center gap-1 rounded border border-[#222B38] bg-[#0B0F14] px-2 py-0.5 text-[10px] text-[#94A3B8] hover:border-[#38BDF8] hover:text-[#CBD5E1] cursor-pointer"
                                      >
                                        {copiedSiteId === `${site.siteId}:bundle` ? (
                                          <Check className="h-3 w-3 text-[#22C55E]" />
                                        ) : (
                                          <Copy className="h-3 w-3" />
                                        )}
                                        <span>{copiedSiteId === `${site.siteId}:bundle` ? 'Copied' : 'Bundle'}</span>
                                      </button>
                                    </div>
                                  </td>
                                  <td className="px-4 py-3 text-right whitespace-nowrap">
                                    <div className="inline-flex items-center gap-1">
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setEditingSite(site);
                                          setEditSiteName(site.siteName);
                                          setEditSiteNodesText(
                                            site.manualNodes.map((n) => `${n.node}:${n.slug}`).join(', ')
                                          );
                                        }}
                                        title="Edit Site & Manual Nodes"
                                        className="rounded border border-[#222B38] bg-[#0B0F14] p-1 text-[#CBD5E1] hover:border-[#38BDF8] cursor-pointer"
                                      >
                                        <Edit3 className="h-3.5 w-3.5" />
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => void handleRotateSiteToken(site)}
                                        title="Rotate Pairing Token"
                                        className="rounded border border-[#222B38] bg-[#0B0F14] p-1 text-[#CBD5E1] hover:border-[#F59E0B] cursor-pointer"
                                      >
                                        <RotateCw className="h-3.5 w-3.5" />
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => void handleDeleteSite(site)}
                                        title="Delete Site"
                                        className="rounded border border-[#222B38] bg-[#0B0F14] p-1 text-[#94A3B8] hover:border-[#EF4444] hover:text-[#FCA5A5] cursor-pointer"
                                      >
                                        <Trash2 className="h-3.5 w-3.5" />
                                      </button>
                                    </div>
                                  </td>
                                </tr>
                              );
                            })
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>
              ) : (
                /* Satellite (Pull) Mode Configuration Form */
                <form
                  onSubmit={(e) => void handleTestAndSaveSatellite(e)}
                  className="rounded-md border border-[#222B38] bg-[#11161D] p-5 space-y-4"
                >
                  <div className="text-xs font-semibold text-[#EEF2F6]">
                    Satellite Pull Configuration (Outbound HTTPS — No Router Port Forwarding)
                  </div>

                  <div className="grid grid-cols-1 gap-3.5 md:grid-cols-3">
                    <div>
                      <label className="block text-xs text-[#94A3B8]">Primary Console URL</label>
                      <input
                        type="url"
                        required
                        value={satPrimaryUrl}
                        onChange={(e) => setSatPrimaryUrl(e.target.value)}
                        placeholder="https://192.168.1.251:8443"
                        className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6]"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-[#94A3B8]">Pairing Token</label>
                      <input
                        type="text"
                        required
                        value={satPairingToken}
                        onChange={(e) => handleSatelliteTokenChange(e.target.value)}
                        placeholder="dvs_pair_..."
                        className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6]"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-[#94A3B8]">Poll Interval (Seconds)</label>
                      <input
                        type="number"
                        min={5}
                        max={300}
                        value={satPollInterval}
                        onChange={(e) => setSatPollInterval(Math.max(5, Number(e.target.value) || 10))}
                        className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6]"
                      />
                    </div>
                  </div>

                  <label className="flex items-start gap-2.5 rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={satAllowSelfSigned}
                      onChange={(e) => setSatAllowSelfSigned(e.target.checked)}
                      className="mt-0.5 h-3.5 w-3.5 accent-[#38BDF8]"
                    />
                    <span className="text-[11px] leading-relaxed text-[#CBD5E1]">
                      <span className="font-semibold text-[#EEF2F6]">
                        Allow self-signed HTTPS certificate (for DVSwitch Console :8443)
                      </span>
                      <span className="block text-[#94A3B8]">
                        Keep enabled when syncing to a Primary console using its built-in self-signed TLS certificate. Uncheck if using a public CA certificate (e.g. Let&apos;s Encrypt).
                      </span>
                    </span>
                  </label>

                  <div>
                    <div className="text-xs text-[#94A3B8]">
                      Local ASL Nodes to Report &amp; Sync (Auto-discovered from /etc/asterisk/rpt.d/*.conf)
                    </div>
                    <div className="mt-1.5 flex flex-wrap gap-2">
                      {stateData.localDiscoveredNodes.map((n) => {
                        const checked = satSelectedLocalNodes.includes(n.node);
                        return (
                          <button
                            key={n.node}
                            type="button"
                            onClick={() =>
                              setSatSelectedLocalNodes((prev) =>
                                prev.includes(n.node)
                                  ? prev.filter((x) => x !== n.node)
                                  : [...prev, n.node]
                              )
                            }
                            className={`rounded border px-3 py-1.5 font-mono text-xs cursor-pointer ${
                              checked
                                ? 'border-[#38BDF8] bg-[#0F2436] text-[#EEF2F6]'
                                : 'border-[#222B38] bg-[#0B0F14] text-[#94A3B8]'
                            }`}
                          >
                            {n.node} ({n.slug})
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#1E2734] pt-3">
                    <div className="font-mono text-[11px] text-[#94A3B8]">
                      Status:{' '}
                      <span
                        className={
                          stateData.sync.satellite.connectionStatus === 'connected'
                            ? 'text-[#22C55E]'
                            : stateData.sync.satellite.connectionStatus === 'error'
                            ? 'text-[#EF4444]'
                            : 'text-[#94A3B8]'
                        }
                      >
                        {stateData.sync.satellite.connectionStatus.toUpperCase()}
                      </span>
                      {stateData.sync.satellite.assignedSiteName && (
                        <> · Paired as {stateData.sync.satellite.assignedSiteName}</>
                      )}
                      {stateData.sync.satellite.lastManifestSyncAt && (
                        <> · Last Sync {new Date(stateData.sync.satellite.lastManifestSyncAt).toLocaleTimeString()}</>
                      )}
                      {stateData.sync.satellite.nextPollAt && (
                        <> · Next Poll {new Date(stateData.sync.satellite.nextPollAt).toLocaleTimeString()}</>
                      )}
                      {stateData.sync.satellite.lastError && (
                        <span className="ml-2 text-[#FCA5A5]">({stateData.sync.satellite.lastError})</span>
                      )}
                    </div>
                    <button
                      type="submit"
                      disabled={testingSatSync}
                      className="inline-flex items-center gap-1.5 rounded-md bg-[#0284C7] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0369A1] disabled:opacity-50 cursor-pointer"
                    >
                      <Wifi className="h-3.5 w-3.5" />
                      <span>{testingSatSync ? 'Testing & Syncing…' : 'Test & Save Connection'}</span>
                    </button>
                  </div>
                </form>
              )}

              {/* Live Sync Activity Log */}
              <div className="rounded-md border border-[#222B38] bg-[#11161D] overflow-hidden">
                <div className="border-b border-[#222B38] bg-[#0E131A] px-4 py-2.5 text-xs font-semibold text-[#EEF2F6]">
                  Live Sync Activity Log
                </div>
                <div className="max-h-56 overflow-y-auto divide-y divide-[#1A222E] font-mono text-[11px]">
                  {stateData.sync.activityLog.length === 0 ? (
                    <div className="px-4 py-4 text-[#64748B]">No sync events recorded yet.</div>
                  ) : (
                    stateData.sync.activityLog.map((entry) => (
                      <div key={entry.id} className="flex items-start gap-2.5 px-4 py-2">
                        <span className="text-[#64748B] shrink-0">
                          {new Date(entry.timestamp).toLocaleTimeString()}
                        </span>
                        <span
                          className={`shrink-0 ${
                            entry.level === 'ERROR'
                              ? 'text-[#EF4444]'
                              : entry.level === 'WARN'
                              ? 'text-[#F59E0B]'
                              : 'text-[#38BDF8]'
                          }`}
                        >
                          [{entry.level}]
                        </span>
                        <span className="text-[#CBD5E1]">{entry.message}</span>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </>
          )}
        </div>
      )}

      {/* Edit Remote Site Modal */}
      {editingSite && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={(e) => void handleSaveEditedSite(e)}
            className="w-full max-w-md rounded-lg border border-[#2A3544] bg-[#11161D] p-5 space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-[#222B38] pb-3">
              <span className="text-sm font-semibold text-[#EEF2F6]">
                Edit Site — {editingSite.siteId}
              </span>
              <button
                type="button"
                onClick={() => setEditingSite(null)}
                className="text-[#94A3B8] hover:text-[#EEF2F6] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div>
              <label className="block text-xs text-[#94A3B8]">Friendly Site Name</label>
              <input
                type="text"
                value={editSiteName}
                onChange={(e) => setEditSiteName(e.target.value)}
                required
                className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 text-xs text-[#EEF2F6]"
              />
            </div>
            <div>
              <label className="block text-xs text-[#94A3B8]">
                Manual Nodes (node:slug, comma-separated)
              </label>
              <input
                type="text"
                value={editSiteNodesText}
                onChange={(e) => setEditSiteNodesText(e.target.value)}
                placeholder="1999:dmr_bridge, 1001:p25_link"
                className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6]"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditingSite(null)}
                className="rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-1.5 text-xs text-[#CBD5E1] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-md bg-[#0284C7] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#0369A1] cursor-pointer"
              >
                Save Site
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
