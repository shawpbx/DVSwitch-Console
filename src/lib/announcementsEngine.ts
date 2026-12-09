import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import path from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';
import type express from 'express';
import type {
  AllStarConfig,
  AnnouncementAudioItem,
  AnnouncementEngineStatus,
  AnnouncementExpirationAction,
  AnnouncementPlaybackMode,
  AnnouncementPlaybackResult,
  AnnouncementSchedule,
  AnnouncementStateResponse,
  AnnouncementSyncConfig,
  AnnouncementTtsEngine,
  AslConnectedPeer,
  AslConnectionActionType,
  AslScheduledConnection,
  CompositeNodeTarget,
  CourtesyToneType,
  DiscoveredAslNode,
  KokoroVoiceOption,
  NormalizationTarget,
  PendingRemoteAslCommand,
  PiperCatalogVoice,
  PiperInstalledVoice,
  RemoteSiteRegistration,
  SatelliteAslNodeStatusReport,
  SatelliteSyncConfig,
  SyncActivityLogEntry,
} from '../types/dvswitch.ts';
import {
  addUser,
  deleteUser,
  loadUsersFile,
  normalizeRole,
  normalizeStatus,
  sanitizeAllowedNodes,
  sanitizeWeatherAllowedNodes,
  toSafeUserSummary,
  updateUserRecord,
  type ConsoleUserRole,
} from './userStore.ts';

const execFileAsync = promisify(execFile);

export interface AnnouncementAuthSession {
  username: string;
  role: ConsoleUserRole;
  allowedNodes: string[];
  allowAllNodes: boolean;
  authSource: 'env' | 'store' | 'demo';
}

export interface PendingRemoteCommand {
  id: string;
  siteId: string;
  nodeNumber: string;
  audioFilename: string;
  playbackMode: AnnouncementPlaybackMode;
  createdAt: string;
  requestedBy: string;
}

interface PersistedAnnouncementStore {
  version: 1;
  piperVoicesDir: string;
  announcements: AnnouncementAudioItem[];
  schedules: AnnouncementSchedule[];
  customTones: string[];
  sync: AnnouncementSyncConfig;
  pendingCommands: PendingRemoteCommand[];
  pendingAslCommands: PendingRemoteAslCommand[];
  mockInstalledVoices?: PiperInstalledVoice[];
}

export interface AnnouncementEngineDeps {
  rootDir: string;
  usersFile: string;
  isLiveMode: () => boolean;
  getLocalAllStarConfig: () => AllStarConfig;
  getLocalBridgeAslNodes?: () => Array<{ nodeNumber: string; label?: string }>;
  getHostLocalIp: () => string;
  getWebGuiPort: () => number;
  getTlsInfo?: () => { enabled: boolean; active: boolean; httpsPort: number };
  getSession: (req: express.Request) => AnnouncementAuthSession | null;
  revokeUserSessions: (username: string) => void;
  appendConsoleLog: (unit: string, level: 'INFO' | 'WARN' | 'ERROR', message: string) => void;
  onStoreChanged?: (reason: string) => void;
  onSyncConfigChanged?: () => void;
  collectLocalAslStatus?: (nodeNumbers: string[]) => Promise<SatelliteAslNodeStatusReport[]>;
  executeLocalAslAction?: (
    localNode: string,
    action: AslConnectionActionType,
    targetNode?: string
  ) => Promise<{ ok: boolean; command?: string; output?: string; error?: string }>;
  getAslSchedulesForSite?: (siteId: string) => AslScheduledConnection[];
  applySyncedAslSchedules?: (
    siteId: string,
    siteName: string,
    schedules: AslScheduledConnection[]
  ) => Promise<{ changed: boolean; count: number }>;
}

const ALLOWED_ASL_ACTIONS = new Set<AslConnectionActionType>([
  'connect',
  'permanent-connect',
  'monitor',
  'permanent-monitor',
  'disconnect',
  'permanent-disconnect',
  'disconnect-all',
  'lat-enable',
  'lat-disable',
]);

const ASL_ACTIONS_REQUIRING_TARGET = new Set<AslConnectionActionType>([
  'connect',
  'permanent-connect',
  'monitor',
  'permanent-monitor',
  'disconnect',
  'permanent-disconnect',
]);

const SAFE_FILENAME_RE = /^[a-zA-Z0-9_-]{1,64}$/;
const SAFE_MODEL_NAME_RE = /^[a-zA-Z0-9._-]{3,96}$/;
const SAFE_KOKORO_VOICE_RE = /^[a-z]{2}_[a-z0-9_]{1,32}$/;
const SAFE_SITE_ID_RE = /^[a-z0-9_-]{2,40}$/;
const SAFE_NODE_RE = /^\d{1,7}$/;
const COMPOSITE_NODE_RE = /^([a-zA-Z0-9_-]{1,48}):(\d{1,7})$/;
const MAX_UPLOAD_BYTES = 15 * 1024 * 1024;
const MAX_VOICE_BYTES = 250 * 1024 * 1024;

const KOKORO_MODEL_URL =
  'https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/kokoro-v1.0.onnx';
const KOKORO_VOICES_URL =
  'https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/voices-v1.0.bin';

export const KOKORO_VOICE_CATALOG: KokoroVoiceOption[] = [
  // American English — Female
  { id: 'af_heart', name: 'Heart', locale: 'en-US', langCode: 'en-us', gender: 'Female', grade: 'A' },
  { id: 'af_bella', name: 'Bella', locale: 'en-US', langCode: 'en-us', gender: 'Female', grade: 'A-' },
  { id: 'af_nicole', name: 'Nicole', locale: 'en-US', langCode: 'en-us', gender: 'Female', grade: 'B-' },
  { id: 'af_sarah', name: 'Sarah', locale: 'en-US', langCode: 'en-us', gender: 'Female', grade: 'C+' },
  { id: 'af_aoede', name: 'Aoede', locale: 'en-US', langCode: 'en-us', gender: 'Female', grade: 'C+' },
  { id: 'af_kore', name: 'Kore', locale: 'en-US', langCode: 'en-us', gender: 'Female', grade: 'C+' },
  { id: 'af_nova', name: 'Nova', locale: 'en-US', langCode: 'en-us', gender: 'Female', grade: 'C' },
  { id: 'af_sky', name: 'Sky', locale: 'en-US', langCode: 'en-us', gender: 'Female', grade: 'C-' },
  { id: 'af_alloy', name: 'Alloy', locale: 'en-US', langCode: 'en-us', gender: 'Female', grade: 'C' },
  { id: 'af_jessica', name: 'Jessica', locale: 'en-US', langCode: 'en-us', gender: 'Female', grade: 'D' },
  { id: 'af_river', name: 'River', locale: 'en-US', langCode: 'en-us', gender: 'Female', grade: 'D' },
  // American English — Male
  { id: 'am_michael', name: 'Michael', locale: 'en-US', langCode: 'en-us', gender: 'Male', grade: 'C+' },
  { id: 'am_fenrir', name: 'Fenrir', locale: 'en-US', langCode: 'en-us', gender: 'Male', grade: 'C+' },
  { id: 'am_puck', name: 'Puck', locale: 'en-US', langCode: 'en-us', gender: 'Male', grade: 'C+' },
  { id: 'am_adam', name: 'Adam', locale: 'en-US', langCode: 'en-us', gender: 'Male', grade: 'F+' },
  { id: 'am_echo', name: 'Echo', locale: 'en-US', langCode: 'en-us', gender: 'Male', grade: 'D' },
  { id: 'am_eric', name: 'Eric', locale: 'en-US', langCode: 'en-us', gender: 'Male', grade: 'D' },
  { id: 'am_liam', name: 'Liam', locale: 'en-US', langCode: 'en-us', gender: 'Male', grade: 'D' },
  { id: 'am_onyx', name: 'Onyx', locale: 'en-US', langCode: 'en-us', gender: 'Male', grade: 'D' },
  // British English — Female
  { id: 'bf_emma', name: 'Emma', locale: 'en-GB', langCode: 'en-gb', gender: 'Female', grade: 'B-' },
  { id: 'bf_isabella', name: 'Isabella', locale: 'en-GB', langCode: 'en-gb', gender: 'Female', grade: 'C' },
  { id: 'bf_alice', name: 'Alice', locale: 'en-GB', langCode: 'en-gb', gender: 'Female', grade: 'D' },
  { id: 'bf_lily', name: 'Lily', locale: 'en-GB', langCode: 'en-gb', gender: 'Female', grade: 'D' },
  // British English — Male
  { id: 'bm_george', name: 'George', locale: 'en-GB', langCode: 'en-gb', gender: 'Male', grade: 'C' },
  { id: 'bm_fable', name: 'Fable', locale: 'en-GB', langCode: 'en-gb', gender: 'Male', grade: 'C' },
  { id: 'bm_daniel', name: 'Daniel', locale: 'en-GB', langCode: 'en-gb', gender: 'Male', grade: 'D' },
  { id: 'bm_lewis', name: 'Lewis', locale: 'en-GB', langCode: 'en-gb', gender: 'Male', grade: 'D+' },
  // Additional Languages
  { id: 'ef_dora', name: 'Dora (Spanish)', locale: 'es', langCode: 'es', gender: 'Female' },
  { id: 'em_alex', name: 'Alex (Spanish)', locale: 'es', langCode: 'es', gender: 'Male' },
  { id: 'ff_siwis', name: 'Siwis (French)', locale: 'fr-FR', langCode: 'fr-fr', gender: 'Female' },
  { id: 'if_sara', name: 'Sara (Italian)', locale: 'it', langCode: 'it', gender: 'Female' },
  { id: 'im_nicola', name: 'Nicola (Italian)', locale: 'it', langCode: 'it', gender: 'Male' },
  { id: 'pf_dora', name: 'Dora (Portuguese)', locale: 'pt-BR', langCode: 'pt-br', gender: 'Female' },
  { id: 'pm_alex', name: 'Alex (Portuguese)', locale: 'pt-BR', langCode: 'pt-br', gender: 'Male' },
];

function resolveKokoroLangCode(voiceId: string): string {
  const catalogMatch = KOKORO_VOICE_CATALOG.find((v) => v.id === voiceId);
  if (catalogMatch) return catalogMatch.langCode;
  if (voiceId.startsWith('bf_') || voiceId.startsWith('bm_')) return 'en-gb';
  if (voiceId.startsWith('ef_') || voiceId.startsWith('em_')) return 'es';
  if (voiceId.startsWith('ff_') || voiceId.startsWith('fm_')) return 'fr-fr';
  if (voiceId.startsWith('if_') || voiceId.startsWith('im_')) return 'it';
  if (voiceId.startsWith('pf_') || voiceId.startsWith('pm_')) return 'pt-br';
  return 'en-us';
}

// Official rhasspy/piper-voices catalog on Hugging Face
export const PIPER_OFFICIAL_CATALOG: PiperCatalogVoice[] = [
  {
    modelName: 'en_US-lessac-medium',
    language: 'en',
    locale: 'en_US',
    languageLabel: 'English (US)',
    voiceName: 'Lessac',
    quality: 'medium',
    sizeMb: 63.2,
    onnxUrl: 'https://huggingface.co/rhasspy/piper-voices/resolve/main/en/en_US/lessac/medium/en_US-lessac-medium.onnx',
    jsonUrl: 'https://huggingface.co/rhasspy/piper-voices/resolve/main/en/en_US/lessac/medium/en_US-lessac-medium.onnx.json',
  },
  {
    modelName: 'en_US-lessac-high',
    language: 'en',
    locale: 'en_US',
    languageLabel: 'English (US)',
    voiceName: 'Lessac',
    quality: 'high',
    sizeMb: 114.0,
    onnxUrl: 'https://huggingface.co/rhasspy/piper-voices/resolve/main/en/en_US/lessac/high/en_US-lessac-high.onnx',
    jsonUrl: 'https://huggingface.co/rhasspy/piper-voices/resolve/main/en/en_US/lessac/high/en_US-lessac-high.onnx.json',
  },
  {
    modelName: 'en_US-ryan-medium',
    language: 'en',
    locale: 'en_US',
    languageLabel: 'English (US)',
    voiceName: 'Ryan',
    quality: 'medium',
    sizeMb: 63.2,
    onnxUrl: 'https://huggingface.co/rhasspy/piper-voices/resolve/main/en/en_US/ryan/medium/en_US-ryan-medium.onnx',
    jsonUrl: 'https://huggingface.co/rhasspy/piper-voices/resolve/main/en/en_US/ryan/medium/en_US-ryan-medium.onnx.json',
  },
  {
    modelName: 'en_US-ryan-high',
    language: 'en',
    locale: 'en_US',
    languageLabel: 'English (US)',
    voiceName: 'Ryan',
    quality: 'high',
    sizeMb: 121.0,
    onnxUrl: 'https://huggingface.co/rhasspy/piper-voices/resolve/main/en/en_US/ryan/high/en_US-ryan-high.onnx',
    jsonUrl: 'https://huggingface.co/rhasspy/piper-voices/resolve/main/en/en_US/ryan/high/en_US-ryan-high.onnx.json',
  },
  {
    modelName: 'en_US-amy-medium',
    language: 'en',
    locale: 'en_US',
    languageLabel: 'English (US)',
    voiceName: 'Amy',
    quality: 'medium',
    sizeMb: 63.2,
    onnxUrl: 'https://huggingface.co/rhasspy/piper-voices/resolve/main/en/en_US/amy/medium/en_US-amy-medium.onnx',
    jsonUrl: 'https://huggingface.co/rhasspy/piper-voices/resolve/main/en/en_US/amy/medium/en_US-amy-medium.onnx.json',
  },
  {
    modelName: 'en_US-joe-medium',
    language: 'en',
    locale: 'en_US',
    languageLabel: 'English (US)',
    voiceName: 'Joe',
    quality: 'medium',
    sizeMb: 63.2,
    onnxUrl: 'https://huggingface.co/rhasspy/piper-voices/resolve/main/en/en_US/joe/medium/en_US-joe-medium.onnx',
    jsonUrl: 'https://huggingface.co/rhasspy/piper-voices/resolve/main/en/en_US/joe/medium/en_US-joe-medium.onnx.json',
  },
  {
    modelName: 'en_US-kristin-medium',
    language: 'en',
    locale: 'en_US',
    languageLabel: 'English (US)',
    voiceName: 'Kristin',
    quality: 'medium',
    sizeMb: 63.2,
    onnxUrl: 'https://huggingface.co/rhasspy/piper-voices/resolve/main/en/en_US/kristin/medium/en_US-kristin-medium.onnx',
    jsonUrl: 'https://huggingface.co/rhasspy/piper-voices/resolve/main/en/en_US/kristin/medium/en_US-kristin-medium.onnx.json',
  },
  {
    modelName: 'en_US-bryce-medium',
    language: 'en',
    locale: 'en_US',
    languageLabel: 'English (US)',
    voiceName: 'Bryce',
    quality: 'medium',
    sizeMb: 63.2,
    onnxUrl: 'https://huggingface.co/rhasspy/piper-voices/resolve/main/en/en_US/bryce/medium/en_US-bryce-medium.onnx',
    jsonUrl: 'https://huggingface.co/rhasspy/piper-voices/resolve/main/en/en_US/bryce/medium/en_US-bryce-medium.onnx.json',
  },
  {
    modelName: 'en_US-danny-low',
    language: 'en',
    locale: 'en_US',
    languageLabel: 'English (US)',
    voiceName: 'Danny',
    quality: 'low',
    sizeMb: 63.2,
    onnxUrl: 'https://huggingface.co/rhasspy/piper-voices/resolve/main/en/en_US/danny/low/en_US-danny-low.onnx',
    jsonUrl: 'https://huggingface.co/rhasspy/piper-voices/resolve/main/en/en_US/danny/low/en_US-danny-low.onnx.json',
  },
  {
    modelName: 'en_GB-alan-medium',
    language: 'en',
    locale: 'en_GB',
    languageLabel: 'English (UK)',
    voiceName: 'Alan',
    quality: 'medium',
    sizeMb: 63.2,
    onnxUrl: 'https://huggingface.co/rhasspy/piper-voices/resolve/main/en/en_GB/alan/medium/en_GB-alan-medium.onnx',
    jsonUrl: 'https://huggingface.co/rhasspy/piper-voices/resolve/main/en/en_GB/alan/medium/en_GB-alan-medium.onnx.json',
  },
  {
    modelName: 'en_GB-alba-medium',
    language: 'en',
    locale: 'en_GB',
    languageLabel: 'English (UK)',
    voiceName: 'Alba',
    quality: 'medium',
    sizeMb: 63.2,
    onnxUrl: 'https://huggingface.co/rhasspy/piper-voices/resolve/main/en/en_GB/alba/medium/en_GB-alba-medium.onnx',
    jsonUrl: 'https://huggingface.co/rhasspy/piper-voices/resolve/main/en/en_GB/alba/medium/en_GB-alba-medium.onnx.json',
  },
  {
    modelName: 'en_GB-cori-high',
    language: 'en',
    locale: 'en_GB',
    languageLabel: 'English (UK)',
    voiceName: 'Cori',
    quality: 'high',
    sizeMb: 114.0,
    onnxUrl: 'https://huggingface.co/rhasspy/piper-voices/resolve/main/en/en_GB/cori/high/en_GB-cori-high.onnx',
    jsonUrl: 'https://huggingface.co/rhasspy/piper-voices/resolve/main/en/en_GB/cori/high/en_GB-cori-high.onnx.json',
  },
  {
    modelName: 'es_ES-davefx-medium',
    language: 'es',
    locale: 'es_ES',
    languageLabel: 'Spanish (Spain)',
    voiceName: 'DaveFX',
    quality: 'medium',
    sizeMb: 63.2,
    onnxUrl: 'https://huggingface.co/rhasspy/piper-voices/resolve/main/es/es_ES/davefx/medium/es_ES-davefx-medium.onnx',
    jsonUrl: 'https://huggingface.co/rhasspy/piper-voices/resolve/main/es/es_ES/davefx/medium/es_ES-davefx-medium.onnx.json',
  },
  {
    modelName: 'es_MX-ald-medium',
    language: 'es',
    locale: 'es_MX',
    languageLabel: 'Spanish (Mexico)',
    voiceName: 'Ald',
    quality: 'medium',
    sizeMb: 63.2,
    onnxUrl: 'https://huggingface.co/rhasspy/piper-voices/resolve/main/es/es_MX/ald/medium/es_MX-ald-medium.onnx',
    jsonUrl: 'https://huggingface.co/rhasspy/piper-voices/resolve/main/es/es_MX/ald/medium/es_MX-ald-medium.onnx.json',
  },
  {
    modelName: 'de_DE-thorsten-medium',
    language: 'de',
    locale: 'de_DE',
    languageLabel: 'German (Germany)',
    voiceName: 'Thorsten',
    quality: 'medium',
    sizeMb: 63.2,
    onnxUrl: 'https://huggingface.co/rhasspy/piper-voices/resolve/main/de/de_DE/thorsten/medium/de_DE-thorsten-medium.onnx',
    jsonUrl: 'https://huggingface.co/rhasspy/piper-voices/resolve/main/de/de_DE/thorsten/medium/de_DE-thorsten-medium.onnx.json',
  },
  {
    modelName: 'fr_FR-siwis-medium',
    language: 'fr',
    locale: 'fr_FR',
    languageLabel: 'French (France)',
    voiceName: 'Siwis',
    quality: 'medium',
    sizeMb: 63.2,
    onnxUrl: 'https://huggingface.co/rhasspy/piper-voices/resolve/main/fr/fr_FR/siwis/medium/fr_FR-siwis-medium.onnx',
    jsonUrl: 'https://huggingface.co/rhasspy/piper-voices/resolve/main/fr/fr_FR/siwis/medium/fr_FR-siwis-medium.onnx.json',
  },
  {
    modelName: 'it_IT-riccardo-x_low',
    language: 'it',
    locale: 'it_IT',
    languageLabel: 'Italian (Italy)',
    voiceName: 'Riccardo',
    quality: 'x_low',
    sizeMb: 28.4,
    onnxUrl: 'https://huggingface.co/rhasspy/piper-voices/resolve/main/it/it_IT/riccardo/x_low/it_IT-riccardo-x_low.onnx',
    jsonUrl: 'https://huggingface.co/rhasspy/piper-voices/resolve/main/it/it_IT/riccardo/x_low/it_IT-riccardo-x_low.onnx.json',
  },
  {
    modelName: 'pt_BR-faber-medium',
    language: 'pt',
    locale: 'pt_BR',
    languageLabel: 'Portuguese (Brazil)',
    voiceName: 'Faber',
    quality: 'medium',
    sizeMb: 63.2,
    onnxUrl: 'https://huggingface.co/rhasspy/piper-voices/resolve/main/pt/pt_BR/faber/medium/pt_BR-faber-medium.onnx',
    jsonUrl: 'https://huggingface.co/rhasspy/piper-voices/resolve/main/pt/pt_BR/faber/medium/pt_BR-faber-medium.onnx.json',
  },
];

// ============================================================================
// Sanitization & Path Confinement Helpers
// ============================================================================

export function sanitizeAnnouncementFilename(raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/\.(wav|mp3|ulaw|gsm|pcm)$/i, '')
    .replace(/[^a-z0-9_-]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^[_-]+|[_-]+$/g, '')
    .slice(0, 64);
  return cleaned || `announcement_${Date.now().toString(36)}`;
}

export function sanitizeSiteId(raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^[_-]+|[_-]+$/g, '')
    .slice(0, 32);
  if (!cleaned || cleaned === 'local') {
    return `site_${crypto.randomBytes(3).toString('hex')}`;
  }
  return cleaned.startsWith('site_') ? cleaned : `site_${cleaned}`;
}

export function resolveSafeChildPath(baseDir: string, fileName: string): string | null {
  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(resolvedBase, fileName);
  if (!resolvedTarget.startsWith(resolvedBase + path.sep)) {
    return null;
  }
  return resolvedTarget;
}

function isPrivateOrReservedIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const parts = ip.split('.').map(Number);
    if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n))) return true;
    const [a, b] = parts;
    if (a === 10) return true; // 10.0.0.0/8
    if (a === 127) return true; // 127.0.0.0/8 loopback
    if (a === 0) return true; // 0.0.0.0/8
    if (a === 169 && b === 254) return true; // link-local & cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
    if (a === 192 && b === 168) return true; // 192.168.0.0/16
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
    if (a >= 224) return true; // multicast/reserved
    return false;
  }
  if (net.isIPv6(ip)) {
    const lower = ip.toLowerCase();
    if (
      lower === '::1' ||
      lower === '::' ||
      lower.startsWith('fe80:') ||
      lower.startsWith('fc') ||
      lower.startsWith('fd') ||
      lower.startsWith('::ffff:127.') ||
      lower.startsWith('::ffff:10.') ||
      lower.startsWith('::ffff:192.168.') ||
      lower.startsWith('::ffff:169.254.')
    ) {
      return true;
    }
    return false;
  }
  return true;
}

async function validateExternalPublicUrl(rawUrl: string): Promise<{ ok: true; url: URL } | { ok: false; error: string }> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return { ok: false, error: 'Invalid URL format.' };
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { ok: false, error: 'Only http:// and https:// URLs are permitted.' };
  }
  const host = parsed.hostname.toLowerCase();
  if (
    !host ||
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host === 'metadata.google.internal' ||
    host === '169.254.169.254'
  ) {
    return { ok: false, error: 'Loopback, local, and metadata hosts are blocked.' };
  }
  if (net.isIP(host)) {
    if (isPrivateOrReservedIp(host)) {
      return { ok: false, error: 'Private or loopback IP addresses are not permitted for voice downloads.' };
    }
    return { ok: true, url: parsed };
  }
  try {
    const records = await dns.lookup(host, { all: true });
    if (records.length === 0) {
      return { ok: false, error: `Could not resolve hostname "${host}".` };
    }
    for (const rec of records) {
      if (isPrivateOrReservedIp(rec.address)) {
        return { ok: false, error: `Hostname "${host}" resolves to a private or loopback IP address.` };
      }
    }
  } catch {
    // Allow hostname when DNS is unavailable in isolated sandbox if it is an official huggingface URL
    if (host !== 'huggingface.co' && !host.endsWith('.huggingface.co')) {
      return { ok: false, error: `Unable to resolve hostname "${host}".` };
    }
  }
  return { ok: true, url: parsed };
}

function validateSatellitePrimaryUrl(rawUrl: string): { ok: true; url: URL } | { ok: false; error: string } {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return { ok: false, error: 'Enter a valid Primary Console URL (e.g. https://hub.example.org:8443).' };
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { ok: false, error: 'Primary Console URL must use https:// or http://.' };
  }
  const host = parsed.hostname.toLowerCase();
  if (host === '169.254.169.254' || host === 'metadata.google.internal' || host === '169.254.170.2') {
    return { ok: false, error: 'Cloud metadata addresses are not allowed.' };
  }
  return { ok: true, url: parsed };
}

function extractPairingToken(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  const dvsMatch = trimmed.match(/\bdvs_pair_[a-zA-Z0-9_-]{8,96}\b/);
  if (dvsMatch) {
    return dvsMatch[0];
  }
  const labelMatch = trimmed.match(/Pairing\s*Token\s*:\s*([^\s]+)/i);
  if (labelMatch?.[1]) {
    return labelMatch[1].trim().slice(0, 128);
  }
  return trimmed.replace(/^Bearer\s+/i, '').trim().slice(0, 128);
}

function constantTimeTokenEquals(a: string, b: string): boolean {
  if (!a || !b) return false;
  const da = crypto.createHash('sha256').update(a, 'utf8').digest();
  const db = crypto.createHash('sha256').update(b, 'utf8').digest();
  return crypto.timingSafeEqual(da, db);
}

// ============================================================================
// Pure Node 8kHz Mono PCM WAV + G.711 u-Law Audio Synthesizer (Chimes + Fallback)
// ============================================================================

function linear16ToUlawByte(sample: number): number {
  const BIAS = 0x84;
  const CLIP = 32635;
  let sign = 0;
  let pcm = sample;
  if (pcm < 0) {
    sign = 0x80;
    pcm = -pcm;
  }
  if (pcm > CLIP) pcm = CLIP;
  pcm += BIAS;
  let exponent = 7;
  for (let expMask = 0x4000; (pcm & expMask) === 0 && exponent > 0; expMask >>= 1) {
    exponent -= 1;
  }
  const mantissa = (pcm >> (exponent + 3)) & 0x0f;
  return (~(sign | (exponent << 4) | mantissa)) & 0xff;
}

function encodePcm16Mono8kWav(samples: Int16Array): Buffer {
  const sampleRate = 8000;
  const numChannels = 1;
  const bitsPerSample = 16;
  const byteRate = (sampleRate * numChannels * bitsPerSample) / 8;
  const blockAlign = (numChannels * bitsPerSample) / 8;
  const dataSize = samples.length * 2;
  const buf = Buffer.alloc(44 + dataSize);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + dataSize, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20); // PCM
  buf.writeUInt16LE(numChannels, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(byteRate, 28);
  buf.writeUInt16LE(blockAlign, 32);
  buf.writeUInt16LE(bitsPerSample, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(dataSize, 40);
  for (let i = 0; i < samples.length; i++) {
    buf.writeInt16LE(samples[i], 44 + i * 2);
  }
  return buf;
}

function encodeUlawFromPcm16(samples: Int16Array): Buffer {
  const out = Buffer.alloc(samples.length);
  for (let i = 0; i < samples.length; i++) {
    out[i] = linear16ToUlawByte(samples[i]);
  }
  return out;
}

function generateCourtesyToneSamples(tone: CourtesyToneType, sampleRate = 8000): Int16Array {
  if (tone === 'none' || tone === 'custom') return new Int16Array(0);

  const appendTone = (
    target: number[],
    freqHz: number,
    durationMs: number,
    amplitude = 0.42,
    freq2Hz?: number
  ) => {
    const count = Math.round((sampleRate * durationMs) / 1000);
    const fadeSamples = Math.min(Math.round(sampleRate * 0.012), Math.floor(count / 3));
    for (let i = 0; i < count; i++) {
      const t = i / sampleRate;
      let env = 1;
      if (i < fadeSamples) env = i / fadeSamples;
      else if (i > count - fadeSamples) env = (count - i) / fadeSamples;
      let val = Math.sin(2 * Math.PI * freqHz * t);
      if (freq2Hz) {
        val = (val + Math.sin(2 * Math.PI * freq2Hz * t)) * 0.5;
      }
      target.push(Math.round(val * env * amplitude * 32767));
    }
  };

  const appendSilence = (target: number[], durationMs: number) => {
    const count = Math.round((sampleRate * durationMs) / 1000);
    for (let i = 0; i < count; i++) target.push(0);
  };

  const out: number[] = [];
  if (tone === 'soft_two_tone') {
    appendTone(out, 660, 180, 0.36);
    appendSilence(out, 45);
    appendTone(out, 880, 240, 0.36);
  } else if (tone === 'repeater_beep') {
    appendTone(out, 1000, 110, 0.42);
    appendSilence(out, 60);
    appendTone(out, 1480, 140, 0.38);
  } else if (tone === 'nws_weather') {
    // Classic 1050 Hz NWS SAME alert burst
    appendTone(out, 1050, 420, 0.45);
    appendSilence(out, 80);
    appendTone(out, 853, 350, 0.42, 960);
  }
  // 0.5 second silence padding before announcement audio
  appendSilence(out, 500);
  return Int16Array.from(out);
}

function clampVolumeDb(raw: unknown, fallback = 0): number {
  const num = typeof raw === 'number' ? raw : typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : Number.NaN;
  if (!Number.isFinite(num)) return fallback;
  const clamped = Math.max(-18, Math.min(6, num));
  return Math.round(clamped * 2) / 2;
}

function applyPcmGainDb(pcm: Int16Array, gainDb: number): Int16Array {
  if (!Number.isFinite(gainDb) || Math.abs(gainDb) < 0.05) return pcm;
  const scalar = Math.pow(10, Math.max(-24, Math.min(24, gainDb)) / 20);
  const out = new Int16Array(pcm.length);
  for (let i = 0; i < pcm.length; i++) {
    const scaled = Math.round(pcm[i] * scalar);
    out[i] = scaled > 32767 ? 32767 : scaled < -32767 ? -32767 : scaled;
  }
  return out;
}

function synthesizeFallbackAnnouncementPcm(
  text: string,
  tone: CourtesyToneType,
  normalized: boolean,
  normTarget: NormalizationTarget,
  volumeDb = 0
): Int16Array {
  const sampleRate = 8000;
  const chime = generateCourtesyToneSamples(tone, sampleRate);
  const words = Math.max(3, Math.min(40, text.trim().split(/\s+/).filter(Boolean).length || 6));
  const speechSamplesCount = Math.min(sampleRate * 8, Math.round(words * 0.24 * sampleRate));
  const speech = new Int16Array(speechSamplesCount);

  // Warm multi-harmonic cadence tones for interactive browser preview in sandbox mode
  const targetPeak = !normalized ? 0.55 : normTarget === '-6dB' ? 0.5 : normTarget === '-3dB' ? 0.71 : 0.63;
  const freqs = [330, 392, 440, 392, 493.88, 440, 349.23, 392];
  const syllableLen = Math.max(400, Math.floor(speechSamplesCount / Math.max(4, words)));

  for (let i = 0; i < speechSamplesCount; i++) {
    const sylIdx = Math.floor(i / syllableLen);
    const localIdx = i % syllableLen;
    const progress = localIdx / syllableLen;
    if (progress > 0.82) {
      speech[i] = 0;
      continue;
    }
    const baseFreq = freqs[sylIdx % freqs.length];
    const t = i / sampleRate;
    const env = Math.sin(Math.PI * (progress / 0.82));
    const wave =
      0.65 * Math.sin(2 * Math.PI * baseFreq * t) +
      0.25 * Math.sin(2 * Math.PI * baseFreq * 2 * t) +
      0.1 * Math.sin(2 * Math.PI * (baseFreq * 1.5) * t);
    speech[i] = Math.round(wave * env * targetPeak * 28000);
  }

  const combined = new Int16Array(chime.length + speech.length);
  combined.set(chime, 0);
  combined.set(speech, chime.length);
  return applyPcmGainDb(combined, clampVolumeDb(volumeDb, 0));
}

function parseWavDurationSec(buf: Buffer): number {
  if (buf.length < 44) return 1;
  if (buf.toString('ascii', 0, 4) !== 'RIFF') return Math.max(1, Math.round(buf.length / 16000));
  const byteRate = buf.readUInt32LE(28);
  const dataSize = buf.length - 44;
  if (!byteRate || byteRate <= 0) return 1;
  return Math.max(0.5, Math.round((dataSize / byteRate) * 10) / 10);
}

// ============================================================================
// Local /etc/asterisk/rpt.d/*.conf Discovery
// ============================================================================

export function parseRptConfDiscoveredNodes(
  content: string,
  slug: string,
  sourceFile: string
): DiscoveredAslNode[] {
  const discovered: DiscoveredAslNode[] = [];
  const seen = new Set<string>();
  const lines = content.split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.split(';')[0].trim();
    if (!line.startsWith('[')) continue;
    // Ignore template stanzas like [node-main](!) or non-numeric sections like [functions] / [nodes]
    if (/\(!\)/.test(line)) continue;
    const match = line.match(/^\[(\d{1,7})\](?:\([^)]*\))?$/);
    if (!match) continue;
    const node = match[1];
    if (seen.has(node)) continue;
    seen.add(node);
    discovered.push({
      node,
      slug,
      sourceFile,
    });
  }
  return discovered;
}

function discoverLocalAsteriskRptNodes(
  allstar: AllStarConfig,
  isLive: boolean,
  bridgeNodes?: Array<{ nodeNumber: string; label?: string }>
): DiscoveredAslNode[] {
  const byNode = new Map<string, DiscoveredAslNode>();

  // 1. Scan /etc/asterisk/rpt.d/*.conf on live host
  const rptDDir = '/etc/asterisk/rpt.d';
  if (fs.existsSync(rptDDir)) {
    try {
      const files = fs.readdirSync(rptDDir).filter((f) => f.endsWith('.conf')).sort();
      for (const file of files) {
        const fullPath = path.join(rptDDir, file);
        try {
          const stat = fs.statSync(fullPath);
          if (!stat.isFile()) continue;
          const raw = fs.readFileSync(fullPath, 'utf8');
          const slug = file.replace(/\.conf$/i, '');
          for (const found of parseRptConfDiscoveredNodes(raw, slug, fullPath)) {
            if (!byNode.has(found.node)) {
              byNode.set(found.node, found);
            }
          }
        } catch {
          // Skip unreadable file
        }
      }
    } catch {
      // Non-fatal
    }
  }

  // 2. Optionally parse /etc/asterisk/rpt.conf for numeric stanzas not already found
  const rptConf = '/etc/asterisk/rpt.conf';
  if (fs.existsSync(rptConf)) {
    try {
      const raw = fs.readFileSync(rptConf, 'utf8');
      for (const found of parseRptConfDiscoveredNodes(raw, 'rpt', rptConf)) {
        if (!byNode.has(found.node)) {
          byNode.set(found.node, found);
        }
      }
    } catch {
      // Non-fatal
    }
  }

  // 3. Merge configured local ASL nodes from DVSwitch Console state (including legacy single nodeNumber)
  const configuredNodes = Array.isArray(allstar.nodes) ? allstar.nodes : [];
  for (const cfg of configuredNodes) {
    const clean = String(cfg.nodeNumber ?? '').replace(/\D/g, '').trim();
    if (!SAFE_NODE_RE.test(clean)) continue;
    const existing = byNode.get(clean);
    const derivedSlug =
      existing?.slug ||
      (cfg.label
        ? cfg.label
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '_')
            .replace(/^_|_$/g, '')
            .slice(0, 28)
        : `node_${clean}`);
    byNode.set(clean, {
      node: clean,
      slug: derivedSlug || `node_${clean}`,
      label: cfg.label?.trim() || undefined,
      sourceFile: existing?.sourceFile || `/etc/asterisk/rpt.d/dvswitch-asl-${clean}.conf`,
    });
  }

  if (configuredNodes.length === 0 && allstar.nodeNumber) {
    const legacyClean = String(allstar.nodeNumber).replace(/\D/g, '').trim();
    if (SAFE_NODE_RE.test(legacyClean) && !byNode.has(legacyClean)) {
      byNode.set(legacyClean, {
        node: legacyClean,
        slug: `node_${legacyClean}`,
        label: `Node ${legacyClean}`,
        sourceFile: `/etc/asterisk/rpt.d/dvswitch-asl-${legacyClean}.conf`,
      });
    }
  }

  // 4. Include local Analog_Bridge USRP ASL nodes if present
  if (Array.isArray(bridgeNodes)) {
    for (const bn of bridgeNodes) {
      const clean = String(bn?.nodeNumber ?? '').replace(/\D/g, '').trim();
      if (!SAFE_NODE_RE.test(clean)) continue;
      if (!byNode.has(clean)) {
        const derivedSlug = bn.label
          ? bn.label
              .toLowerCase()
              .replace(/[^a-z0-9]+/g, '_')
              .replace(/^_|_$/g, '')
              .slice(0, 28)
          : `node_${clean}`;
        byNode.set(clean, {
          node: clean,
          slug: derivedSlug || `node_${clean}`,
          label: bn.label?.trim() || `Node ${clean}`,
        });
      }
    }
  }

  void isLive;
  return Array.from(byNode.values()).sort((a, b) => Number(a.node) - Number(b.node));
}

// ============================================================================
// Cron & Expiration Wrapper Generator
// ============================================================================

function generateRunAnnouncementWrapperScript(announcementsDir: string): string {
  return `#!/usr/bin/env bash
# Auto-generated by DVSwitch Console Announcement Manager
# Supports both:
#   1) Direct CLI: run_announcement.sh <NODE[,NODE]> <AUDIO_NAME> [localplay|playback]
#   2) Cron mode:  run_announcement.sh <ANN_ID> <AUDIO_NAME> <PLAY_MODE> <EXPIRES_EPOCH> <EXPIRE_ACTION> <NODES_CSV>
set -euo pipefail

# Debian cron runs with a minimal PATH (/usr/bin:/bin) that omits /usr/sbin where asterisk lives.
export PATH="/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"

ANN_DIR="${announcementsDir}"
LOG_FILE="\${ANN_DIR}/scheduler.log"

log_msg() {
  local ts
  ts="\$(date '+%Y-%m-%d %H:%M:%S %Z')"
  printf '[%s] %s\\n' "\$ts" "\$1" >> "\$LOG_FILE" 2>/dev/null || true
}

IS_DIRECT_CLI=0
ANN_ID=""
AUDIO_NAME=""
PLAY_MODE="localplay"
EXPIRES_EPOCH="0"
EXPIRE_ACTION="none"
NODES_CSV=""

if [[ "\$#" -ge 2 && "\$#" -le 3 && "\${1:-}" =~ ^[0-9]{1,7}(,[0-9]{1,7})*$ ]]; then
  # Direct CLI mode: run_announcement.sh <node[,node]> <audio_name> [localplay|playback]
  IS_DIRECT_CLI=1
  ANN_ID="cli"
  NODES_CSV="\${1}"
  AUDIO_NAME="\${2}"
  PLAY_MODE="\${3:-localplay}"
elif [[ "\$#" -ge 6 ]]; then
  # Cron mode: run_announcement.sh <ANN_ID> <AUDIO_NAME> <PLAY_MODE> <EXPIRES_EPOCH> <EXPIRE_ACTION> <NODES_CSV>
  ANN_ID="\${1:-}"
  AUDIO_NAME="\${2:-}"
  PLAY_MODE="\${3:-localplay}"
  EXPIRES_EPOCH="\${4:-0}"
  EXPIRE_ACTION="\${5:-none}"
  NODES_CSV="\${6:-}"
else
  echo "Usage: \$0 <node[,node]> <audio_name> [localplay|playback]" >&2
  echo "   or: \$0 <ann_id> <audio_name> <localplay|playback> <expires_epoch> <expire_action> <nodes_csv>" >&2
  exit 1
fi

# Allow passing either bare filename (club_call), filename with extension (club_call.ulaw), or full path inside ANN_DIR
AUDIO_NAME="\${AUDIO_NAME#\${ANN_DIR}/}"
AUDIO_NAME="\${AUDIO_NAME%.ulaw}"
AUDIO_NAME="\${AUDIO_NAME%.wav}"

if [[ -z "\$ANN_ID" || -z "\$AUDIO_NAME" || -z "\$NODES_CSV" ]]; then
  [[ "\$IS_DIRECT_CLI" -eq 1 ]] && echo "Error: Missing required node number or audio name." >&2
  exit 1
fi

if [[ ! "\$AUDIO_NAME" =~ ^[a-zA-Z0-9_-]{1,64}$ ]]; then
  log_msg "ERROR [\${ANN_ID}] Rejected unsafe audio filename: \${AUDIO_NAME}"
  [[ "\$IS_DIRECT_CLI" -eq 1 ]] && echo "Error: Invalid audio filename '\${AUDIO_NAME}'." >&2
  exit 1
fi

case "\$PLAY_MODE" in
  playback|global) RPT_CMD="playback" ;;
  localplay|local|"") RPT_CMD="localplay" ;;
  *)
    log_msg "ERROR [\${ANN_ID}] Invalid playback mode: \${PLAY_MODE}"
    [[ "\$IS_DIRECT_CLI" -eq 1 ]] && echo "Error: Playback mode must be 'localplay' or 'playback' (got '\${PLAY_MODE}')." >&2
    exit 1
    ;;
esac

if [[ "\$IS_DIRECT_CLI" -eq 0 ]]; then
  NOW_EPOCH="\$(date +%s)"
  if [[ "\$EXPIRES_EPOCH" =~ ^[0-9]+$ && "\$EXPIRES_EPOCH" -gt 0 && "\$NOW_EPOCH" -ge "\$EXPIRES_EPOCH" ]]; then
    TAG="# DVSWITCH_ANN_\${ANN_ID}"
    if [[ "\$EXPIRE_ACTION" == "disable" ]]; then
      (crontab -l 2>/dev/null || true) | sed "s|^\\([^#].*\${TAG}\\)|# EXPIRED \\1|" | crontab - || true
      log_msg "INFO [\${ANN_ID}] Schedule expired and disabled."
      exit 0
    elif [[ "\$EXPIRE_ACTION" == "delete" ]]; then
      (crontab -l 2>/dev/null || true) | grep -vF "\$TAG" | crontab - || true
      rm -f "\${ANN_DIR}/\${AUDIO_NAME}.wav" "\${ANN_DIR}/\${AUDIO_NAME}.ulaw"
      log_msg "INFO [\${ANN_ID}] Schedule expired and audio deleted."
      exit 0
    fi
  fi

  # Atomic per-schedule per-minute lock shared with the DVSwitch Console Node.js fallback scheduler
  MINUTE_KEY="\$(date +%Y%m%d%H%M)"
  LOCK_DIR="/tmp/dvswitch_ann_lock_\${ANN_ID}_\${MINUTE_KEY}"
  if ! mkdir "\$LOCK_DIR" 2>/dev/null; then
    exit 0
  fi
  find /tmp -maxdepth 1 -type d -name 'dvswitch_ann_lock_*' -mmin +180 -exec rm -rf {} + 2>/dev/null || true
fi

AUDIO_BASE="\${ANN_DIR}/\${AUDIO_NAME}"
if [[ ! -f "\${AUDIO_BASE}.ulaw" && ! -f "\${AUDIO_BASE}.wav" ]]; then
  log_msg "ERROR [\${ANN_ID}] Audio file missing: \${AUDIO_BASE}.ulaw/.wav"
  [[ "\$IS_DIRECT_CLI" -eq 1 ]] && echo "Error: Audio file not found at \${AUDIO_BASE}.ulaw or \${AUDIO_BASE}.wav" >&2
  exit 1
fi

ASTERISK_BIN=""
for cand in /usr/sbin/asterisk /usr/bin/asterisk "\$(command -v asterisk 2>/dev/null || true)"; do
  if [[ -n "\$cand" && -x "\$cand" ]]; then
    ASTERISK_BIN="\$cand"
    break
  fi
done

if [[ -z "\$ASTERISK_BIN" ]]; then
  log_msg "ERROR [\${ANN_ID}] asterisk binary not found in /usr/sbin or PATH"
  [[ "\$IS_DIRECT_CLI" -eq 1 ]] && echo "Error: asterisk binary not found in /usr/sbin or PATH." >&2
  exit 1
fi

run_asterisk_rpt() {
  local node="\$1"
  local cmd="rpt \${RPT_CMD} \${node} \${AUDIO_BASE}"
  local out=""
  local rc=0

  set +e
  out="\$("\$ASTERISK_BIN" -rx "\$cmd" 2>&1)"
  rc=\$?
  set -e

  if [[ "\$rc" -ne 0 ]] || printf '%s' "\$out" | grep -qiE 'Unable to connect|Permission denied|Privilege'; then
    if [[ "\${EUID:-\$(id -u)}" -ne 0 ]] && command -v sudo >/dev/null 2>&1; then
      set +e
      out="\$(sudo -n "\$ASTERISK_BIN" -rx "\$cmd" 2>&1)"
      rc=\$?
      set -e
    fi
  fi

  if [[ "\$rc" -ne 0 ]] || printf '%s' "\$out" | grep -qiE 'Unable to connect|Permission denied|No such command|Privilege'; then
    log_msg "ERROR [\${ANN_ID}] Failed \${cmd}: \${out:-exit \$rc}"
    if [[ "\$IS_DIRECT_CLI" -eq 1 ]]; then
      echo "Failed: \${ASTERISK_BIN} -rx \"\${cmd}\" -> \${out:-exit \$rc}" >&2
    fi
    return 1
  fi

  log_msg "INFO [\${ANN_ID}] Played (\${RPT_CMD}): \${cmd}\${out:+ (\${out})}"
  if [[ "\$IS_DIRECT_CLI" -eq 1 ]]; then
    echo "Played (\${RPT_CMD}) on node \${node}: \${AUDIO_BASE}\${out:+ — \${out}}"
  fi
  return 0
}

ANY_FAILED=0
IFS=',' read -ra NODE_LIST <<< "\$NODES_CSV"
for NODE in "\${NODE_LIST[@]}"; do
  NODE="\${NODE// /}"
  if [[ "\$NODE" =~ ^[0-9]{1,7}$ ]]; then
    if ! run_asterisk_rpt "\$NODE"; then
      ANY_FAILED=1
    fi
  fi
done

# Trim scheduler log so it stays compact
if [[ -f "\$LOG_FILE" ]]; then
  LINE_COUNT="\$(wc -l < "\$LOG_FILE" 2>/dev/null || echo 0)"
  if [[ "\$LINE_COUNT" -gt 400 ]]; then
    tail -n 250 "\$LOG_FILE" > "\${LOG_FILE}.tmp" 2>/dev/null && mv "\${LOG_FILE}.tmp" "\$LOG_FILE" 2>/dev/null || true
  fi
fi

exit "\$ANY_FAILED"
`;
}

// ============================================================================
// Main Registration Entry Point
// ============================================================================

export function registerAnnouncementAndUserRoutes(
  app: express.Express,
  deps: AnnouncementEngineDeps
): {
  canAccessAnnouncementRoute: (req: express.Request, session: AnnouncementAuthSession) => boolean;
  reloadFromDisk: () => void;
  getEngineStatus: () => Promise<AnnouncementEngineStatus>;
  getInstalledVoiceNames: () => string[];
  isVoiceInOfficialCatalog: (modelName: string) => boolean;
  installPiperEngine: (pushLog?: (line: string) => void) => Promise<{ ok: boolean; steps: string[]; error?: string }>;
  installOfficialVoice: (modelName: string, pushLog?: (line: string) => void) => Promise<{ ok: boolean; error?: string }>;
  getSyncOverviewForAsl: () => {
    mode: 'primary' | 'satellite';
    satelliteConnectionStatus: 'connected' | 'disconnected' | 'error';
    satelliteAssignedSiteName: string | null;
    sites: Array<{
      siteId: string;
      siteName: string;
      online: boolean;
      lastSeen: string | null;
      pollIntervalSec?: number;
      discoveredNodes: DiscoveredAslNode[];
      manualNodes: DiscoveredAslNode[];
      aslStatus: SatelliteAslNodeStatusReport[];
      reportedAt: string | null;
      pendingAslCommandsCount: number;
    }>;
  };
  queueRemoteAslCommand: (opts: {
    siteId: string;
    localNode: string;
    targetNode?: string;
    action: AslConnectionActionType;
    requestedBy: string;
  }) =>
    | {
        ok: true;
        command: PendingRemoteAslCommand;
        siteName: string;
        siteOnline: boolean;
        pollIntervalSec?: number;
      }
    | { ok: false; status: number; error: string };
  markSitePendingAslSync: (siteId: string) => void;
  authenticateSatelliteToken: (token: string) => { siteId: string; siteName: string } | null;
  getRemoteControlSyncInfo: () => {
    mode: 'primary' | 'satellite';
    primaryUrl: string;
    pairingToken: string;
    allowSelfSignedTls: boolean;
    assignedSiteId: string | null;
    assignedSiteName: string | null;
    sites: Array<{
      siteId: string;
      siteName: string;
      online: boolean;
      lastSeen: string | null;
      discoveredNodes: DiscoveredAslNode[];
      manualNodes: DiscoveredAslNode[];
    }>;
  };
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
    voices: Array<{
      id: string;
      label: string;
      engine: AnnouncementTtsEngine;
      installed: boolean;
    }>;
  }>;
} {
  const dataDir = path.join(deps.rootDir, 'data');
  const storePath = path.join(dataDir, 'announcements-state.json');
  const remoteAslStatusBySite = new Map<
    string,
    { reportedAt: string; nodes: SatelliteAslNodeStatusReport[] }
  >();

  const getAnnouncementsDir = (): string => {
    if (deps.isLiveMode()) {
      return '/etc/asterisk/local/announcements';
    }
    return path.join(dataDir, 'announcements');
  };

  const getCustomTonesDir = (): string => path.join(getAnnouncementsDir(), 'custom-tones');

  const getDefaultPiperVoicesDir = (): string => {
    if (deps.isLiveMode()) {
      if (fs.existsSync('/opt/piper/voices')) return '/opt/piper/voices';
      if (fs.existsSync('/usr/share/piper/voices')) return '/usr/share/piper/voices';
      return '/opt/piper/voices';
    }
    return path.join(dataDir, 'piper-voices');
  };

  const ensureDir = (dirPath: string) => {
    fs.mkdirSync(dirPath, { recursive: true, mode: 0o755 });
    try {
      fs.chmodSync(dirPath, 0o755);
      // Ensure /etc/asterisk/local is traversable by the asterisk service user
      if (dirPath === '/etc/asterisk/local/announcements') {
        fs.chmodSync('/etc/asterisk/local', 0o755);
      }
    } catch {
      // Best-effort permissions
    }
  };

  const getDefaultPrimaryPublicUrl = (): string => {
    const localIp = deps.getHostLocalIp() || '127.0.0.1';
    const tls = deps.getTlsInfo?.();
    if (tls && (tls.active || tls.enabled)) {
      const httpsPort = tls.httpsPort || 8443;
      const portSuffix = httpsPort === 443 ? '' : `:${httpsPort}`;
      return `https://${localIp}${portSuffix}`;
    }
    const port = deps.getWebGuiPort() || 3000;
    const portSuffix = port === 80 ? '' : `:${port}`;
    return `http://${localIp}${portSuffix}`;
  };

  const maybeUpgradeLegacyPrimaryPublicUrl = (sync: AnnouncementSyncConfig): boolean => {
    const tls = deps.getTlsInfo?.();
    if (!tls || (!tls.active && !tls.enabled)) return false;
    const recommended = getDefaultPrimaryPublicUrl();
    const current = (sync.primaryPublicUrl || '').trim();
    if (!current) {
      sync.primaryPublicUrl = recommended;
      return true;
    }
    try {
      const parsed = new URL(current);
      const localIp = (deps.getHostLocalIp() || '127.0.0.1').toLowerCase();
      const webPort = String(deps.getWebGuiPort() || 3000);
      const hostLower = parsed.hostname.toLowerCase();
      const isLocalHostMatch =
        hostLower === localIp || hostLower === '127.0.0.1' || hostLower === 'localhost';
      const isLegacyHttpPort =
        parsed.port === webPort || parsed.port === '8081' || parsed.port === '3000' || parsed.port === '';
      if (
        parsed.protocol === 'http:' &&
        isLocalHostMatch &&
        isLegacyHttpPort &&
        (parsed.pathname === '/' || parsed.pathname === '')
      ) {
        if (sync.primaryPublicUrl !== recommended) {
          sync.primaryPublicUrl = recommended;
          return true;
        }
      }
    } catch {
      // Leave custom/unparseable value alone
    }
    return false;
  };

  const createDefaultStore = (): PersistedAnnouncementStore => {
    return {
      version: 1,
      piperVoicesDir: getDefaultPiperVoicesDir(),
      announcements: [],
      schedules: [],
      customTones: [],
      sync: {
        mode: 'primary',
        primaryPublicUrl: getDefaultPrimaryPublicUrl(),
        sites: [],
        satellite: {
          primaryUrl: '',
          pairingToken: '',
          selectedLocalNodes: [],
          pollIntervalSec: 10,
          allowSelfSignedTls: true,
          lastHeartbeatAt: null,
          lastManifestSyncAt: null,
          connectionStatus: 'disconnected',
          lastError: null,
          assignedSiteId: null,
          assignedSiteName: null,
        },
        activityLog: [],
      },
      pendingCommands: [],
      pendingAslCommands: [],
      mockInstalledVoices: undefined,
    };
  };

  let store: PersistedAnnouncementStore;
  const loadStore = (): PersistedAnnouncementStore => {
    try {
      if (fs.existsSync(storePath)) {
        const parsed = JSON.parse(fs.readFileSync(storePath, 'utf8')) as Partial<PersistedAnnouncementStore>;
        const defaults = createDefaultStore();
        const loaded: PersistedAnnouncementStore = {
          ...defaults,
          ...parsed,
          sync: {
            ...defaults.sync,
            ...(parsed.sync ?? {}),
            satellite: {
              ...defaults.sync.satellite,
              ...(parsed.sync?.satellite ?? {}),
              allowSelfSignedTls: parsed.sync?.satellite?.allowSelfSignedTls ?? true,
            },
            sites: Array.isArray(parsed.sync?.sites) ? parsed.sync!.sites : defaults.sync.sites,
            activityLog: Array.isArray(parsed.sync?.activityLog)
              ? parsed.sync!.activityLog
              : defaults.sync.activityLog,
          },
          announcements: Array.isArray(parsed.announcements) ? parsed.announcements : [],
          schedules: Array.isArray(parsed.schedules) ? parsed.schedules : [],
          customTones: Array.isArray(parsed.customTones) ? parsed.customTones : [],
          pendingCommands: Array.isArray(parsed.pendingCommands) ? parsed.pendingCommands : [],
          pendingAslCommands: Array.isArray(parsed.pendingAslCommands) ? parsed.pendingAslCommands : [],
        };
        maybeUpgradeLegacyPrimaryPublicUrl(loaded.sync);
        return loaded;
      }
    } catch {
      // Fallback to fresh store
    }
    return createDefaultStore();
  };

  const persistStore = (options?: { triggerAutoBackup?: boolean; reason?: string }) => {
    try {
      ensureDir(path.dirname(storePath));
      const tmp = `${storePath}.${process.pid}.${Date.now()}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(store, null, 2) + '\n', { encoding: 'utf8', mode: 0o600 });
      fs.renameSync(tmp, storePath);
      if (options?.triggerAutoBackup !== false) {
        deps.onStoreChanged?.(options?.reason || 'Piper Announcements updated');
      }
    } catch {
      // Non-fatal in read-only sandbox
    }
  };

  const appendSyncLog = (level: 'INFO' | 'WARN' | 'ERROR', message: string) => {
    const entry: SyncActivityLogEntry = {
      id: `sync-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`,
      timestamp: new Date().toISOString(),
      level,
      message: message.slice(0, 300),
    };
    store.sync.activityLog = [entry, ...store.sync.activityLog].slice(0, 80);
  };

  store = loadStore();

  // ==========================================================================
  // Composite Multi-Site Node Catalog & Permission Filtering
  // ==========================================================================

  const normalizeNodeEntry = (
    raw: unknown,
    isManual: boolean
  ): DiscoveredAslNode | null => {
    if (typeof raw === 'string' || typeof raw === 'number') {
      const clean = String(raw).replace(/\D/g, '').trim();
      if (!SAFE_NODE_RE.test(clean)) return null;
      return { node: clean, slug: `node_${clean}`, label: `Node ${clean}`, manual: isManual || undefined };
    }
    if (!raw || typeof raw !== 'object') return null;
    const obj = raw as Record<string, unknown>;
    const rawNum = obj.node ?? obj.nodeNumber;
    const clean = String(rawNum ?? '').replace(/\D/g, '').trim();
    if (!SAFE_NODE_RE.test(clean)) return null;
    const slug =
      typeof obj.slug === 'string' && obj.slug.trim()
        ? obj.slug.trim()
        : `node_${clean}`;
    const label =
      typeof obj.label === 'string' && obj.label.trim()
        ? obj.label.trim()
        : undefined;
    const sourceFile =
      typeof obj.sourceFile === 'string' && obj.sourceFile.trim()
        ? obj.sourceFile.trim()
        : undefined;
    return {
      node: clean,
      slug,
      label,
      sourceFile,
      manual: isManual || Boolean(obj.manual) || undefined,
    };
  };

  const refreshSiteOnlineStatus = (
    site: RemoteSiteRegistration,
    isLive: boolean,
    nowMs: number
  ): boolean => {
    // Refresh online status using Satellite's reported pollIntervalSec (at least 2.5x interval + 15s, min 90s)
    const lastSeenMs = site.lastSeen ? Date.parse(site.lastSeen) : 0;
    const reportedPollSec =
      typeof site.pollIntervalSec === 'number' && Number.isFinite(site.pollIntervalSec)
        ? Math.max(5, Math.min(300, site.pollIntervalSec))
        : 120;
    const onlineGraceMs = Math.max(90_000, Math.round((reportedPollSec * 2.5 + 15) * 1000));
    const isOnline = isLive
      ? Boolean(lastSeenMs && nowMs - lastSeenMs < onlineGraceMs)
      : Boolean(site.online);
    site.online = isOnline;
    if (!isOnline) site.syncState = 'offline';
    return isOnline;
  };

  const mergeNormalizedSiteNodes = (site: RemoteSiteRegistration): DiscoveredAslNode[] => {
    const mergedByNode = new Map<string, DiscoveredAslNode>();
    for (const raw of Array.isArray(site.discoveredNodes) ? site.discoveredNodes : []) {
      const normalized = normalizeNodeEntry(raw, false);
      if (normalized) mergedByNode.set(normalized.node, normalized);
    }
    for (const raw of Array.isArray(site.manualNodes) ? site.manualNodes : []) {
      const normalized = normalizeNodeEntry(raw, true);
      if (normalized) {
        const prev = mergedByNode.get(normalized.node);
        mergedByNode.set(normalized.node, {
          ...prev,
          ...normalized,
          slug: normalized.slug || prev?.slug || `node_${normalized.node}`,
          label: normalized.label || prev?.label,
          manual: true,
        });
      }
    }
    return Array.from(mergedByNode.values()).sort((a, b) => Number(a.node) - Number(b.node));
  };

  const buildAllCompositeNodes = (): {
    nodes: CompositeNodeTarget[];
    localDiscovered: DiscoveredAslNode[];
  } => {
    const isLive = deps.isLiveMode();
    const localDiscovered = discoverLocalAsteriskRptNodes(
      deps.getLocalAllStarConfig(),
      isLive,
      deps.getLocalBridgeAslNodes?.()
    );
    const nodes: CompositeNodeTarget[] = [];

    for (const loc of localDiscovered) {
      nodes.push({
        key: `local:${loc.node}`,
        siteId: 'local',
        siteName: 'Primary',
        isLocal: true,
        nodeNumber: loc.node,
        slug: loc.slug,
        label: loc.label || loc.slug,
        online: true,
        lastSeen: new Date().toISOString(),
        sourceFile: loc.sourceFile,
      });
    }

    const nowMs = Date.now();
    for (const site of store.sync.sites) {
      const isOnline = refreshSiteOnlineStatus(site, isLive, nowMs);
      const sortedSiteNodes = mergeNormalizedSiteNodes(site);
      for (const sn of sortedSiteNodes) {
        nodes.push({
          key: `${site.siteId}:${sn.node}`,
          siteId: site.siteId,
          siteName: site.siteName,
          isLocal: false,
          nodeNumber: sn.node,
          slug: sn.slug || `node_${sn.node}`,
          label: sn.label || sn.slug || `Node ${sn.node}`,
          online: isOnline,
          lastSeen: site.lastSeen,
          sourceFile: sn.sourceFile,
        });
      }
    }

    return { nodes, localDiscovered };
  };

  const canSessionAccessCompositeNode = (
    session: AnnouncementAuthSession,
    compositeKey: string
  ): boolean => {
    if (session.role === 'admin' || session.allowAllNodes) return true;
    return session.allowedNodes.includes(compositeKey);
  };

  const filterNodesForSession = (
    session: AnnouncementAuthSession,
    nodes: CompositeNodeTarget[]
  ): CompositeNodeTarget[] => {
    if (session.role === 'admin' || session.allowAllNodes) return nodes;
    const allowed = new Set(session.allowedNodes);
    return nodes.filter((n) => allowed.has(n.key));
  };

  const filterSitesForSession = (
    session: AnnouncementAuthSession,
    sites: RemoteSiteRegistration[]
  ): RemoteSiteRegistration[] => {
    if (session.role === 'admin') return sites;
    if (session.allowAllNodes) {
      // Redact pairing tokens for non-admins
      return sites.map((s) => ({ ...s, pairingToken: '••••••••••••••••' }));
    }
    const allowed = new Set(session.allowedNodes);
    return sites
      .map((s) => {
        const discovered = (s.discoveredNodes ?? []).filter((n) =>
          allowed.has(`${s.siteId}:${n.node}`)
        );
        const manual = (s.manualNodes ?? []).filter((n) =>
          allowed.has(`${s.siteId}:${n.node}`)
        );
        if (discovered.length === 0 && manual.length === 0) return null;
        return {
          ...s,
          pairingToken: '••••••••••••••••',
          discoveredNodes: discovered,
          manualNodes: manual,
        };
      })
      .filter((s): s is RemoteSiteRegistration => s !== null);
  };

  // ==========================================================================
  // Piper Voice Scanning & Audio Pipeline
  // ==========================================================================

  const parseVoiceFilenameMeta = (
    modelName: string
  ): { language: string; locale: string; voiceName: string; quality: PiperInstalledVoice['quality'] } => {
    const catalogMatch = PIPER_OFFICIAL_CATALOG.find((c) => c.modelName === modelName);
    if (catalogMatch) {
      return {
        language: catalogMatch.language,
        locale: catalogMatch.locale,
        voiceName: catalogMatch.voiceName,
        quality: catalogMatch.quality,
      };
    }
    const m = modelName.match(/^([a-z]{2})_([A-Z]{2})-([a-zA-Z0-9_]+)-(x_low|low|medium|high)$/);
    if (m) {
      return {
        language: m[1],
        locale: `${m[1]}_${m[2]}`,
        voiceName: m[3].charAt(0).toUpperCase() + m[3].slice(1),
        quality: m[4] as PiperInstalledVoice['quality'],
      };
    }
    return {
      language: 'en',
      locale: 'custom',
      voiceName: modelName,
      quality: 'medium',
    };
  };

  const scanInstalledPiperVoices = (): PiperInstalledVoice[] => {
    const voicesDir = store.piperVoicesDir || getDefaultPiperVoicesDir();
    const found: PiperInstalledVoice[] = [];
    const seen = new Set<string>();

    if (fs.existsSync(voicesDir)) {
      try {
        const entries = fs.readdirSync(voicesDir);
        for (const entry of entries) {
          if (!entry.endsWith('.onnx')) continue;
          const modelName = entry.slice(0, -5);
          if (!SAFE_MODEL_NAME_RE.test(modelName)) continue;
          const onnxPath = path.join(voicesDir, entry);
          const jsonPath = path.join(voicesDir, `${modelName}.onnx.json`);
          try {
            const stat = fs.statSync(onnxPath);
            if (!stat.isFile()) continue;
            const meta = parseVoiceFilenameMeta(modelName);
            seen.add(modelName);
            found.push({
              modelName,
              ...meta,
              sizeBytes: stat.size,
              onnxPath,
              jsonPath,
              installedAt: stat.mtime.toISOString(),
            });
          } catch {
            // Skip unreadable entry
          }
        }
      } catch {
        // Non-fatal
      }
    }

    if (!deps.isLiveMode() && Array.isArray(store.mockInstalledVoices)) {
      for (const mv of store.mockInstalledVoices) {
        if (!seen.has(mv.modelName)) {
          seen.add(mv.modelName);
          found.push(mv);
        }
      }
    }

    return found.sort((a, b) => a.modelName.localeCompare(b.modelName));
  };

  const findBinary = async (candidates: string[]): Promise<string | null> => {
    for (const c of candidates) {
      if (c.startsWith('/')) {
        try {
          if (fs.existsSync(c)) {
            fs.accessSync(c, fs.constants.X_OK);
            return c;
          }
        } catch {
          // Not executable
        }
      } else {
        try {
          const { stdout } = await execFileAsync('which', [c], { timeout: 2500 });
          const p = stdout.trim();
          if (p) return p;
        } catch {
          // Not in PATH
        }
      }
    }
    return null;
  };

  const detectPiperRuntime = async (): Promise<{
    method: 'binary' | 'python-module' | 'none';
    commandPath: string | null;
  }> => {
    const bin = await findBinary([
      '/opt/piper/piper',
      '/opt/piper/venv/bin/piper',
      '/usr/local/bin/piper',
      '/usr/bin/piper',
      '/root/.local/bin/piper',
      '/opt/piper-tts/piper',
      'piper',
    ]);
    if (bin) {
      return { method: 'binary', commandPath: bin };
    }
    const pyBin = await findBinary(['/opt/piper/venv/bin/python3', '/usr/bin/python3', 'python3']);
    if (pyBin) {
      try {
        await execFileAsync(pyBin, ['-m', 'piper', '--help'], { timeout: 4000 });
        return { method: 'python-module', commandPath: pyBin };
      } catch {
        // piper python module not installed
      }
    }
    return { method: 'none', commandPath: null };
  };

  const getDefaultKokoroDir = (): string => {
    if (deps.isLiveMode()) {
      return '/opt/kokoro';
    }
    return path.join(dataDir, 'kokoro');
  };

  let cachedKokoroPython: { path: string; verifiedAt: number } | null = null;
  const KOKORO_CACHE_TTL_MS = 60_000;

  interface KokoroCpuCheckResult {
    supported: boolean;
    source: 'lscpu' | 'cpuinfo' | 'arch';
    arch: string;
    modelName: string | null;
    hypervisor: string | null;
    flagsText: string;
    missingAvxOnX64: boolean;
    warning: string | null;
  }

  let cachedKokoroCpuCheck: KokoroCpuCheckResult | null = null;

  const parseLscpuOutput = (raw: string): {
    arch: string | null;
    modelName: string | null;
    hypervisor: string | null;
    flags: Set<string>;
  } => {
    let arch: string | null = null;
    let modelName: string | null = null;
    let hypervisor: string | null = null;
    const flags = new Set<string>();
    for (const line of raw.split(/\r?\n/)) {
      const idx = line.indexOf(':');
      if (idx === -1) continue;
      const key = line.slice(0, idx).trim().toLowerCase();
      const val = line.slice(idx + 1).trim();
      if (!val) continue;
      if (key === 'architecture' && !arch) arch = val;
      else if (key === 'model name' && !modelName) modelName = val;
      else if (key === 'hypervisor vendor' && !hypervisor) hypervisor = val;
      else if (key === 'flags' || key === 'features') {
        for (const f of val.toLowerCase().split(/\s+/)) {
          if (f) flags.add(f);
        }
      }
    }
    return { arch, modelName, hypervisor, flags };
  };

  const checkKokoroCpuSupport = async (opts?: {
    bypassCache?: boolean;
  }): Promise<KokoroCpuCheckResult> => {
    if (!opts?.bypassCache && cachedKokoroCpuCheck) {
      return cachedKokoroCpuCheck;
    }

    let source: 'lscpu' | 'cpuinfo' | 'arch' = 'arch';
    let arch = String(process.arch);
    let modelName: string | null = null;
    let hypervisor: string | null = null;
    let flagSet = new Set<string>();

    // Primary check: lscpu (standard util-linux tool on Debian)
    try {
      const lscpuBin = (await findBinary(['/usr/bin/lscpu', '/bin/lscpu', 'lscpu'])) || 'lscpu';
      const { stdout } = await execFileAsync(lscpuBin, [], {
        timeout: 4000,
        env: { ...process.env, LC_ALL: 'C', LANG: 'C' },
      });
      if (stdout && stdout.trim().length > 0) {
        const parsed = parseLscpuOutput(stdout);
        source = 'lscpu';
        if (parsed.arch) arch = parsed.arch;
        if (parsed.modelName) modelName = parsed.modelName;
        if (parsed.hypervisor) hypervisor = parsed.hypervisor;
        if (parsed.flags.size > 0) flagSet = parsed.flags;
      }
    } catch {
      // Fall back to /proc/cpuinfo below
    }

    // Fallback or supplement flags/model from /proc/cpuinfo if lscpu didn't expose them
    if (flagSet.size === 0 || !modelName) {
      try {
        const cpuinfo = fs.readFileSync('/proc/cpuinfo', 'utf8');
        if (source === 'arch') source = 'cpuinfo';
        for (const line of cpuinfo.split(/\r?\n/)) {
          const idx = line.indexOf(':');
          if (idx === -1) continue;
          const key = line.slice(0, idx).trim().toLowerCase();
          const val = line.slice(idx + 1).trim();
          if (!modelName && (key === 'model name' || key === 'hardware' || key === 'model')) {
            modelName = val;
          }
          if (flagSet.size === 0 && (key === 'flags' || key === 'features')) {
            for (const f of val.toLowerCase().split(/\s+/)) {
              if (f) flagSet.add(f);
            }
          }
        }
      } catch {
        // Non-Linux or unreadable /proc/cpuinfo
      }
    }

    const normArch = arch.toLowerCase();
    const isX64 = normArch === 'x86_64' || normArch === 'x64' || normArch === 'amd64';
    const isArm64 = normArch === 'aarch64' || normArch === 'arm64';
    const is32Bit =
      normArch === 'i386' ||
      normArch === 'i686' ||
      normArch === 'ia32' ||
      normArch.startsWith('armv7') ||
      normArch.startsWith('armv6') ||
      normArch === 'arm';

    let supported = true;
    let missingAvxOnX64 = false;
    let flagsText = arch;
    let warning: string | null = null;
    const cpuLabel = modelName ? `${modelName} (${arch})` : arch;

    if (isX64) {
      const sse42 = flagSet.has('sse4_2');
      const avx = flagSet.has('avx');
      const avx2 = flagSet.has('avx2');
      flagsText = `x86_64 (sse4_2=${sse42 ? 'yes' : 'no'}, avx=${avx ? 'yes' : 'no'}, avx2=${avx2 ? 'yes' : 'no'})`;
      if (flagSet.size > 0 && (!avx || !avx2)) {
        missingAvxOnX64 = true;
        supported = false;
        const missingList = [!avx ? 'AVX' : null, !avx2 ? 'AVX2' : null].filter(Boolean).join('/');
        const vmHint = hypervisor
          ? ` Hypervisor "${hypervisor}" detected — if your physical host supports AVX2, change the VM CPU type to "host" (or x86-64-v3) and reboot.`
          : '';
        warning = `CPU "${cpuLabel}" does not support ${missingList} (checked via ${source}). Prebuilt Kokoro-82M (onnxruntime) wheels require AVX2 on x86_64 and crash with SIGILL on CPUs without it (such as Intel Celeron J4105 / Pentium Silver J5005).${vmHint} Use Piper TTS instead.`;
      }
    } else if (isArm64) {
      const asimd = flagSet.has('asimd');
      const dotprod = flagSet.has('asimddp');
      const i8mm = flagSet.has('i8mm');
      flagsText = `arm64 (asimd=${asimd ? 'yes' : 'no'}, dotprod=${dotprod ? 'yes' : 'no'}, i8mm=${i8mm ? 'yes' : 'no'})`;
    } else if (is32Bit) {
      supported = false;
      warning = `CPU "${cpuLabel}" is 32-bit (checked via ${source}). Kokoro-82M (onnxruntime) requires a 64-bit CPU (x86_64 with AVX2 or ARM64). Use Piper TTS instead.`;
    }

    const result: KokoroCpuCheckResult = {
      supported,
      source,
      arch,
      modelName,
      hypervisor,
      flagsText,
      missingAvxOnX64,
      warning,
    };
    cachedKokoroCpuCheck = result;
    return result;
  };

  const getCpuFeatureSummary = (): {
    arch: string;
    flagsText: string;
    missingAvxOnX64: boolean;
  } => {
    if (cachedKokoroCpuCheck) {
      return {
        arch: cachedKokoroCpuCheck.arch,
        flagsText: cachedKokoroCpuCheck.flagsText,
        missingAvxOnX64: cachedKokoroCpuCheck.missingAvxOnX64,
      };
    }
    const arch = process.arch;
    try {
      const cpuinfo = fs.readFileSync('/proc/cpuinfo', 'utf8');
      const flagLine =
        cpuinfo
          .split(/\r?\n/)
          .find((l) => /^(flags|Features)\s*:/i.test(l))
          ?.split(':')[1] ?? '';
      const flagSet = new Set(flagLine.trim().toLowerCase().split(/\s+/).filter(Boolean));
      if (arch === 'x64') {
        const sse42 = flagSet.has('sse4_2');
        const avx = flagSet.has('avx');
        const avx2 = flagSet.has('avx2');
        return {
          arch,
          flagsText: `x64 (sse4_2=${sse42 ? 'yes' : 'no'}, avx=${avx ? 'yes' : 'no'}, avx2=${avx2 ? 'yes' : 'no'})`,
          missingAvxOnX64: !avx || !avx2,
        };
      }
      if (arch === 'arm64') {
        const asimd = flagSet.has('asimd');
        const dotprod = flagSet.has('asimddp');
        const i8mm = flagSet.has('i8mm');
        return {
          arch,
          flagsText: `arm64 (asimd=${asimd ? 'yes' : 'no'}, dotprod=${dotprod ? 'yes' : 'no'}, i8mm=${i8mm ? 'yes' : 'no'})`,
          missingAvxOnX64: false,
        };
      }
      return { arch, flagsText: arch, missingAvxOnX64: false };
    } catch {
      return { arch, flagsText: arch, missingAvxOnX64: false };
    }
  };

  const formatPythonProbeError = (err: unknown): {
    summary: string;
    signal: string | null;
  } => {
    const e = err as {
      stderr?: string;
      stdout?: string;
      killed?: boolean;
      signal?: string | null;
      code?: number | string | null;
      message?: string;
    };
    const signal = typeof e?.signal === 'string' && e.signal ? e.signal : null;
    if (e?.killed && (!signal || signal === 'SIGTERM')) {
      return {
        summary: 'Timed out importing Python runtime (>25s).',
        signal: signal || 'SIGTERM',
      };
    }

    const rawOut = (e?.stderr || e?.stdout || '').trim();
    const lines = rawOut
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    const tail = lines.length > 0 ? lines.slice(-2).join(' — ').slice(0, 220) : '';

    if (signal === 'SIGILL') {
      return {
        summary: `Killed by SIGILL (Illegal Instruction)${tail ? `: ${tail}` : ''}`,
        signal,
      };
    }
    if (signal === 'SIGKILL') {
      return {
        summary: `Killed by SIGKILL (likely out of memory / OOM)${tail ? `: ${tail}` : ''}`,
        signal,
      };
    }
    if (signal === 'SIGSEGV') {
      return {
        summary: `Killed by SIGSEGV (Segmentation fault)${tail ? `: ${tail}` : ''}`,
        signal,
      };
    }
    if (signal) {
      return {
        summary: `Terminated by signal ${signal}${tail ? `: ${tail}` : ''}`,
        signal,
      };
    }
    if (tail) {
      return { summary: tail, signal: null };
    }
    const codePart = e?.code !== undefined && e?.code !== null ? `exit code ${String(e.code)}` : 'unknown error';
    return {
      summary: `${(e?.message || 'Python import failed').slice(0, 180)} (${codePart})`,
      signal: null,
    };
  };

  const diagnoseKokoroPython = async (
    pythonBin: string
  ): Promise<{
    ok: boolean;
    failedModule: 'numpy' | 'onnxruntime' | 'kokoro_onnx' | null;
    signal: string | null;
    detail: string | null;
  }> => {
    const checks: Array<{ mod: 'numpy' | 'onnxruntime' | 'kokoro_onnx'; code: string; timeout: number }> = [
      { mod: 'numpy', code: 'import numpy', timeout: 15_000 },
      { mod: 'onnxruntime', code: 'import onnxruntime', timeout: 20_000 },
      { mod: 'kokoro_onnx', code: 'from kokoro_onnx import Kokoro', timeout: 25_000 },
    ];
    for (const check of checks) {
      try {
        await execFileAsync(pythonBin, ['-c', check.code], { timeout: check.timeout });
      } catch (err) {
        const parsed = formatPythonProbeError(err);
        const cpu = getCpuFeatureSummary();
        let hint = '';
        if (parsed.signal === 'SIGILL') {
          if (cpu.arch === 'x64' && cpu.missingAvxOnX64) {
            hint =
              ' Your CPU/VM does not expose AVX/AVX2. On Proxmox/KVM, set VM CPU type to "host" (or x86-64-v3) and reboot, or use Piper TTS.';
          } else if (cpu.arch === 'arm64') {
            hint =
              ' Newer onnxruntime wheels can crash on older ARM64 cores (e.g. Raspberry Pi 4). Click Install Kokoro-82M to apply the onnxruntime 1.20.1 compatibility fallback, or use Piper TTS.';
          } else {
            hint = ' Prebuilt binary uses CPU instructions unsupported by this processor. Use Piper TTS instead.';
          }
        }
        return {
          ok: false,
          failedModule: check.mod,
          signal: parsed.signal,
          detail: `import ${check.mod} failed [${cpu.flagsText}]: ${parsed.summary}.${hint}`,
        };
      }
    }
    return { ok: true, failedModule: null, signal: null, detail: null };
  };

  const detectKokoroRuntime = async (opts?: {
    bypassCache?: boolean;
  }): Promise<{
    kokoroDir: string;
    pythonPath: string | null;
    modelPath: string | null;
    voicesPath: string | null;
    installed: boolean;
    ready: boolean;
    runtimeError: string | null;
  }> => {
    const kokoroDir = getDefaultKokoroDir();
    const modelCandidates = [
      path.join(kokoroDir, 'kokoro-v1.0.onnx'),
      path.join(kokoroDir, 'kokoro-v1.0.int8.onnx'),
      path.join(kokoroDir, 'kokoro-v1.0.fp16.onnx'),
    ];
    const modelPath =
      modelCandidates.find((p) => {
        try {
          return fs.existsSync(p) && fs.statSync(p).size > 5 * 1024 * 1024;
        } catch {
          return false;
        }
      }) ?? null;

    const voicesCandidate = path.join(kokoroDir, 'voices-v1.0.bin');
    let voicesPath: string | null = null;
    try {
      if (fs.existsSync(voicesCandidate) && fs.statSync(voicesCandidate).size > 512 * 1024) {
        voicesPath = voicesCandidate;
      }
    } catch {
      voicesPath = null;
    }

    let pythonPath: string | null = null;
    let runtimeError: string | null = null;

    if (
      !opts?.bypassCache &&
      cachedKokoroPython &&
      Date.now() - cachedKokoroPython.verifiedAt < KOKORO_CACHE_TTL_MS &&
      fs.existsSync(cachedKokoroPython.path)
    ) {
      pythonPath = cachedKokoroPython.path;
    } else {
      const venvPy3 = path.join(kokoroDir, 'venv', 'bin', 'python3');
      const venvPy = path.join(kokoroDir, 'venv', 'bin', 'python');
      const pyCandidates = [venvPy3, venvPy, '/usr/bin/python3', 'python3'];
      const seenResolved = new Set<string>();

      for (const candidate of pyCandidates) {
        const resolved = await findBinary([candidate]);
        if (!resolved || seenResolved.has(resolved)) continue;
        seenResolved.add(resolved);
        try {
          await execFileAsync(resolved, ['-c', 'from kokoro_onnx import Kokoro; import numpy'], {
            timeout: 25_000,
          });
          pythonPath = resolved;
          cachedKokoroPython = { path: resolved, verifiedAt: Date.now() };
          runtimeError = null;
          break;
        } catch {
          // Run per-module diagnostic on the dedicated venv interpreter if it exists
          if ((candidate === venvPy3 || candidate === venvPy) && !runtimeError) {
            const diag = await diagnoseKokoroPython(resolved);
            runtimeError = diag.detail;
          }
        }
      }
    }

    const installed = Boolean(pythonPath);
    const ready = Boolean(pythonPath && modelPath && voicesPath);
    return {
      kokoroDir,
      pythonPath,
      modelPath,
      voicesPath,
      installed,
      ready,
      runtimeError: installed ? null : runtimeError,
    };
  };

  const ensureKokoroSynthScript = (kokoroDir: string): string => {
    ensureDir(kokoroDir);
    const scriptPath = path.join(kokoroDir, 'synthesize_kokoro.py');
    const scriptBody = `#!/usr/bin/env python3
"""DVSwitch Console Kokoro-82M ONNX TTS runner (writes 16-bit mono WAV without libsndfile)."""
import argparse
import sys
import wave
import numpy as np
from kokoro_onnx import Kokoro


def main() -> int:
    parser = argparse.ArgumentParser(description="Synthesize speech with Kokoro-82M ONNX.")
    parser.add_argument("--model", required=True)
    parser.add_argument("--voices", required=True)
    parser.add_argument("--voice", default="af_heart")
    parser.add_argument("--speed", type=float, default=1.0)
    parser.add_argument("--lang", default="en-us")
    parser.add_argument("--output", required=True)
    args = parser.parse_args()

    text = sys.stdin.read().strip()
    if not text:
        sys.stderr.write("No input text provided on stdin.\\n")
        return 2

    speed = max(0.5, min(2.0, float(args.speed)))
    kokoro = Kokoro(args.model, args.voices)
    samples, sample_rate = kokoro.create(
        text,
        voice=args.voice,
        speed=speed,
        lang=args.lang,
    )
    arr = np.asarray(samples, dtype=np.float32)
    pcm16 = (np.clip(arr, -1.0, 1.0) * 32767.0).astype("<i2")
    with wave.open(args.output, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(int(sample_rate))
        wf.writeframes(pcm16.tobytes())
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
`;
    fs.writeFileSync(scriptPath, scriptBody, { encoding: 'utf8', mode: 0o755 });
    return scriptPath;
  };

  const probeTtsEngineStatus = async (): Promise<AnnouncementEngineStatus> => {
    const isLive = deps.isLiveMode();
    const annDir = getAnnouncementsDir();
    let annDirWritable = false;
    try {
      ensureDir(annDir);
      fs.accessSync(annDir, fs.constants.W_OK);
      annDirWritable = true;
    } catch {
      annDirWritable = false;
    }

    const [piper, kokoro, cpuCheck, espeakPath, ffmpegPath, soxPath] = await Promise.all([
      detectPiperRuntime(),
      detectKokoroRuntime(),
      checkKokoroCpuSupport(),
      findBinary(['/usr/bin/espeak-ng', 'espeak-ng', '/usr/bin/espeak', 'espeak']),
      findBinary(['/usr/bin/ffmpeg', 'ffmpeg']),
      findBinary(['/usr/bin/sox', 'sox']),
    ]);

    const installedVoices = scanInstalledPiperVoices();
    const piperInstalled = piper.method !== 'none';
    const readyForLiveTts =
      !isLive ||
      (piperInstalled && installedVoices.length > 0) ||
      kokoro.ready ||
      Boolean(espeakPath);

    return {
      isLiveMode: isLive,
      piperInstalled,
      piperPath: piper.commandPath,
      piperMethod: piper.method,
      kokoroInstalled: kokoro.installed,
      kokoroPythonPath: kokoro.pythonPath,
      kokoroModelPath: kokoro.modelPath,
      kokoroVoicesPath: kokoro.voicesPath,
      kokoroDir: kokoro.kokoroDir,
      kokoroReady: kokoro.ready,
      kokoroRuntimeError: kokoro.runtimeError,
      kokoroCpuSupported: isLive ? cpuCheck.supported : true,
      kokoroCpuModel: cpuCheck.modelName,
      kokoroCpuFlags: cpuCheck.flagsText,
      kokoroCpuWarning: isLive ? cpuCheck.warning : null,
      espeakInstalled: Boolean(espeakPath),
      espeakPath,
      ffmpegInstalled: Boolean(ffmpegPath),
      soxInstalled: Boolean(soxPath),
      announcementsDir: annDir,
      announcementsDirWritable: annDirWritable,
      installedVoicesCount: installedVoices.length,
      readyForLiveTts,
    };
  };

  const processRawAudioToAsterisk = async (opts: {
    inputFilePath: string | null;
    fallbackText?: string;
    outputBaseName: string;
    normalized: boolean;
    normalizationTarget: NormalizationTarget;
    volumeDb?: number;
    courtesyTone: CourtesyToneType;
    customToneFilename?: string;
  }): Promise<{ wavPath: string; ulawPath: string; durationSec: number; sizeBytes: number; sha256: string }> => {
    const safeVolumeDb = clampVolumeDb(opts.volumeDb, 0);
    const annDir = getAnnouncementsDir();
    ensureDir(annDir);
    const wavPath = resolveSafeChildPath(annDir, `${opts.outputBaseName}.wav`);
    const ulawPath = resolveSafeChildPath(annDir, `${opts.outputBaseName}.ulaw`);
    if (!wavPath || !ulawPath) {
      throw new Error('Invalid announcement output filename.');
    }

    const soxBin = await findBinary(['/usr/bin/sox', 'sox']);
    const ffmpegBin = await findBinary(['/usr/bin/ffmpeg', 'ffmpeg']);

    // Live audio processing with sox or ffmpeg when an input file exists and tools are available
    if (opts.inputFilePath && fs.existsSync(opts.inputFilePath) && (soxBin || ffmpegBin)) {
      const tmpPrefix = path.join(annDir, `.tmp_${opts.outputBaseName}_${Date.now()}`);
      const tmpSpeechWav = `${tmpPrefix}_speech.wav`;
      const tmpChimeWav = `${tmpPrefix}_chime.wav`;
      const tmpMergedWav = `${tmpPrefix}_merged.wav`;
      const tmpGainedWav = `${tmpPrefix}_gained.wav`;

      try {
        // Step 1: Convert input speech/upload to 8000Hz mono 16-bit PCM WAV (+ optional normalization)
        const isMp3Input = opts.inputFilePath.toLowerCase().endsWith('.mp3');
        let speechConverted = false;

        if (soxBin && !isMp3Input) {
          try {
            const args = [
              opts.inputFilePath,
              '-r',
              '8000',
              '-c',
              '1',
              '-b',
              '16',
              '-e',
              'signed-integer',
              tmpSpeechWav,
            ];
            if (opts.normalized) {
              const db =
                opts.normalizationTarget === '-6dB'
                  ? '-6'
                  : opts.normalizationTarget === '-3dB'
                  ? '-3'
                  : '-2';
              args.push('gain', '-n', db);
            }
            await execFileAsync(soxBin, args, { timeout: 60_000 });
            if (fs.existsSync(tmpSpeechWav) && fs.statSync(tmpSpeechWav).size > 44) {
              speechConverted = true;
            }
          } catch {
            speechConverted = false;
          }
        }

        if (!speechConverted && ffmpegBin) {
          const runFfmpegSpeech = async (filter: string | null) => {
            const args = ['-y', '-i', opts.inputFilePath!, '-ar', '8000', '-ac', '1', '-c:a', 'pcm_s16le'];
            if (filter) {
              args.push('-af', filter);
            }
            args.push(tmpSpeechWav);
            await execFileAsync(ffmpegBin, args, { timeout: 60_000 });
          };

          if (opts.normalized) {
            const peakFilter =
              opts.normalizationTarget === '-6dB'
                ? 'dynaudnorm=p=0.50:m=10'
                : opts.normalizationTarget === '-3dB'
                ? 'dynaudnorm=p=0.71:m=10'
                : 'dynaudnorm=p=0.80:m=10';
            try {
              await runFfmpegSpeech(peakFilter);
            } catch {
              await runFfmpegSpeech(null);
            }
          } else {
            await runFfmpegSpeech(null);
          }
          speechConverted = fs.existsSync(tmpSpeechWav) && fs.statSync(tmpSpeechWav).size > 44;
        }

        if (!speechConverted && soxBin) {
          const args = [opts.inputFilePath, '-r', '8000', '-c', '1', '-b', '16', '-e', 'signed-integer', tmpSpeechWav];
          await execFileAsync(soxBin, args, { timeout: 60_000 });
          speechConverted = fs.existsSync(tmpSpeechWav) && fs.statSync(tmpSpeechWav).size > 44;
        }

        if (!speechConverted) {
          throw new Error('Audio conversion failed to produce a valid 8 kHz WAV file.');
        }

        // Step 2: Optional courtesy chime + 0.5s silence prepended
        let finalSourceWav = tmpSpeechWav;
        if (opts.courtesyTone !== 'none') {
          let hasChime = false;
          if (opts.courtesyTone === 'custom' && opts.customToneFilename) {
            const safeCustom = resolveSafeChildPath(getCustomTonesDir(), opts.customToneFilename);
            if (safeCustom && fs.existsSync(safeCustom)) {
              if (ffmpegBin) {
                await execFileAsync(
                  ffmpegBin,
                  ['-y', '-i', safeCustom, '-af', 'apad=pad_dur=0.5', '-ar', '8000', '-ac', '1', '-c:a', 'pcm_s16le', tmpChimeWav],
                  { timeout: 30_000 }
                );
                hasChime = true;
              } else if (soxBin) {
                await execFileAsync(
                  soxBin,
                  [safeCustom, '-r', '8000', '-c', '1', '-b', '16', '-e', 'signed-integer', tmpChimeWav, 'pad', '0', '0.5'],
                  { timeout: 30_000 }
                );
                hasChime = true;
              }
            }
          } else {
            const chimeSamples = generateCourtesyToneSamples(opts.courtesyTone, 8000);
            if (chimeSamples.length > 0) {
              fs.writeFileSync(tmpChimeWav, encodePcm16Mono8kWav(chimeSamples));
              hasChime = true;
            }
          }

          if (hasChime && fs.existsSync(tmpChimeWav)) {
            if (soxBin) {
              await execFileAsync(soxBin, [tmpChimeWav, tmpSpeechWav, tmpMergedWav], { timeout: 30_000 });
              finalSourceWav = tmpMergedWav;
            } else if (ffmpegBin) {
              await execFileAsync(
                ffmpegBin,
                [
                  '-y',
                  '-i',
                  tmpChimeWav,
                  '-i',
                  tmpSpeechWav,
                  '-filter_complex',
                  '[0:a][1:a]concat=n=2:v=0:a=1[out]',
                  '-map',
                  '[out]',
                  '-ar',
                  '8000',
                  '-ac',
                  '1',
                  '-c:a',
                  'pcm_s16le',
                  tmpMergedWav,
                ],
                { timeout: 45_000 }
              );
              finalSourceWav = tmpMergedWav;
            }
          }
        }

        // Step 2b: Apply custom output volume/gain (dB) with soft peak limiting so boosting never clips on RF
        if (Math.abs(safeVolumeDb) >= 0.05) {
          let gainedOk = false;
          if (soxBin) {
            try {
              await execFileAsync(
                soxBin,
                [
                  finalSourceWav,
                  '-r',
                  '8000',
                  '-c',
                  '1',
                  '-b',
                  '16',
                  '-e',
                  'signed-integer',
                  tmpGainedWav,
                  'gain',
                  '-l',
                  String(safeVolumeDb),
                ],
                { timeout: 30_000 }
              );
              if (fs.existsSync(tmpGainedWav) && fs.statSync(tmpGainedWav).size > 44) {
                finalSourceWav = tmpGainedWav;
                gainedOk = true;
              }
            } catch {
              gainedOk = false;
            }
          }
          if (!gainedOk && ffmpegBin) {
            try {
              await execFileAsync(
                ffmpegBin,
                [
                  '-y',
                  '-i',
                  finalSourceWav,
                  '-af',
                  `volume=${safeVolumeDb}dB,alimiter=limit=0.95`,
                  '-ar',
                  '8000',
                  '-ac',
                  '1',
                  '-c:a',
                  'pcm_s16le',
                  tmpGainedWav,
                ],
                { timeout: 30_000 }
              );
              if (fs.existsSync(tmpGainedWav) && fs.statSync(tmpGainedWav).size > 44) {
                finalSourceWav = tmpGainedWav;
                gainedOk = true;
              }
            } catch {
              gainedOk = false;
            }
          }
          if (!gainedOk) {
            // Pure-Node PCM gain fallback
            const srcBuf = fs.readFileSync(finalSourceWav);
            if (srcBuf.length > 44 && srcBuf.toString('ascii', 0, 4) === 'RIFF') {
              const pcmCount = Math.floor((srcBuf.length - 44) / 2);
              const pcm = new Int16Array(pcmCount);
              for (let i = 0; i < pcmCount; i++) {
                pcm[i] = srcBuf.readInt16LE(44 + i * 2);
              }
              fs.writeFileSync(tmpGainedWav, encodePcm16Mono8kWav(applyPcmGainDb(pcm, safeVolumeDb)));
              finalSourceWav = tmpGainedWav;
            }
          }
        }

        fs.copyFileSync(finalSourceWav, wavPath);

        // Step 3: Encode 8kHz mono G.711 u-law (.ulaw) for Asterisk app_rpt
        let encodedUlaw = false;
        if (soxBin) {
          try {
            await execFileAsync(
              soxBin,
              [wavPath, '-t', 'raw', '-r', '8000', '-c', '1', '-e', 'mu-law', ulawPath],
              { timeout: 30_000 }
            );
            encodedUlaw = fs.existsSync(ulawPath) && fs.statSync(ulawPath).size > 0;
          } catch {
            encodedUlaw = false;
          }
        }
        if (!encodedUlaw && ffmpegBin) {
          await execFileAsync(
            ffmpegBin,
            ['-y', '-i', wavPath, '-ar', '8000', '-ac', '1', '-f', 'mulaw', '-c:a', 'pcm_mulaw', ulawPath],
            { timeout: 30_000 }
          );
          encodedUlaw = fs.existsSync(ulawPath) && fs.statSync(ulawPath).size > 0;
        }

        const wavBuf = fs.readFileSync(wavPath);
        if (!encodedUlaw && wavBuf.length > 44) {
          const pcmCount = Math.floor((wavBuf.length - 44) / 2);
          const pcm = new Int16Array(pcmCount);
          for (let i = 0; i < pcmCount; i++) {
            pcm[i] = wavBuf.readInt16LE(44 + i * 2);
          }
          fs.writeFileSync(ulawPath, encodeUlawFromPcm16(pcm));
        }

        try {
          fs.chmodSync(wavPath, 0o644);
          fs.chmodSync(ulawPath, 0o644);
        } catch {
          // Non-fatal
        }

        const sha256 = crypto.createHash('sha256').update(wavBuf).digest('hex');
        return {
          wavPath,
          ulawPath,
          durationSec: parseWavDurationSec(wavBuf),
          sizeBytes: wavBuf.length,
          sha256,
        };
      } finally {
        for (const f of [tmpSpeechWav, tmpChimeWav, tmpMergedWav, tmpGainedWav]) {
          try {
            if (fs.existsSync(f)) fs.unlinkSync(f);
          } catch {
            // Ignore cleanup failure
          }
        }
      }
    }

    // Pure Node fallback (used in preview sandbox or if ffmpeg/sox not yet installed)
    let wavBuf: Buffer;
    let ulawBuf: Buffer;
    if (opts.inputFilePath && fs.existsSync(opts.inputFilePath)) {
      const rawIn = fs.readFileSync(opts.inputFilePath);
      if (rawIn.length >= 44 && rawIn.toString('ascii', 0, 4) === 'RIFF') {
        const pcmCount = Math.floor((rawIn.length - 44) / 2);
        const pcm = new Int16Array(pcmCount);
        for (let i = 0; i < pcmCount; i++) {
          pcm[i] = rawIn.readInt16LE(44 + i * 2);
        }
        const scaledPcm = applyPcmGainDb(pcm, safeVolumeDb);
        wavBuf = Math.abs(safeVolumeDb) >= 0.05 ? encodePcm16Mono8kWav(scaledPcm) : rawIn;
        ulawBuf = encodeUlawFromPcm16(scaledPcm);
      } else {
        const pcm = synthesizeFallbackAnnouncementPcm(
          opts.fallbackText || opts.outputBaseName,
          opts.courtesyTone,
          opts.normalized,
          opts.normalizationTarget,
          safeVolumeDb
        );
        wavBuf = encodePcm16Mono8kWav(pcm);
        ulawBuf = encodeUlawFromPcm16(pcm);
      }
    } else {
      const pcm = synthesizeFallbackAnnouncementPcm(
        opts.fallbackText || opts.outputBaseName,
        opts.courtesyTone,
        opts.normalized,
        opts.normalizationTarget,
        safeVolumeDb
      );
      wavBuf = encodePcm16Mono8kWav(pcm);
      ulawBuf = encodeUlawFromPcm16(pcm);
    }

    fs.writeFileSync(wavPath, wavBuf);
    fs.writeFileSync(ulawPath, ulawBuf);
    try {
      fs.chmodSync(wavPath, 0o644);
      fs.chmodSync(ulawPath, 0o644);
    } catch {
      // Non-fatal
    }
    const sha256 = crypto.createHash('sha256').update(wavBuf).digest('hex');
    return {
      wavPath,
      ulawPath,
      durationSec: parseWavDurationSec(wavBuf),
      sizeBytes: wavBuf.length,
      sha256,
    };
  };

  class TtsSetupRequiredError extends Error {
    constructor(message: string) {
      super(message);
      this.name = 'TtsSetupRequiredError';
    }
  }

  const synthesizeTtsAudio = async (opts: {
    text: string;
    ttsEngine?: AnnouncementTtsEngine;
    voiceModel: string;
    outputBaseName: string;
    normalized: boolean;
    normalizationTarget: NormalizationTarget;
    volumeDb?: number;
    courtesyTone: CourtesyToneType;
    customToneFilename?: string;
    lengthScale?: number;
    kokoroSpeed?: number;
  }): Promise<{
    wavPath: string;
    ulawPath: string;
    durationSec: number;
    sizeBytes: number;
    sha256: string;
    engineUsed: string;
  }> => {
    const engine: AnnouncementTtsEngine = opts.ttsEngine === 'kokoro' ? 'kokoro' : 'piper';
    const rawScale =
      typeof opts.lengthScale === 'number' && Number.isFinite(opts.lengthScale)
        ? opts.lengthScale
        : 1.0;
    const safeLengthScale = Math.round(Math.max(0.5, Math.min(2.0, rawScale)) * 100) / 100;
    const rawSpeed =
      typeof opts.kokoroSpeed === 'number' && Number.isFinite(opts.kokoroSpeed)
        ? opts.kokoroSpeed
        : 1.0;
    const safeKokoroSpeed = Math.round(Math.max(0.5, Math.min(2.0, rawSpeed)) * 100) / 100;
    const isLive = deps.isLiveMode();

    let rawSpeechWav: string | null = null;
    let engineUsed = 'Sandbox Preview';

    if (engine === 'kokoro') {
      const voiceId = SAFE_KOKORO_VOICE_RE.test(opts.voiceModel) ? opts.voiceModel : 'af_heart';
      const langCode = resolveKokoroLangCode(voiceId);
      const kokoro = await detectKokoroRuntime();

      if (kokoro.ready && kokoro.pythonPath && kokoro.modelPath && kokoro.voicesPath) {
        const annDir = getAnnouncementsDir();
        ensureDir(annDir);
        rawSpeechWav = path.join(annDir, `.tmp_kokoro_${opts.outputBaseName}_${Date.now()}.wav`);
        const scriptPath = ensureKokoroSynthScript(kokoro.kokoroDir);

        await new Promise<void>((resolve, reject) => {
          const child = spawn(
            kokoro.pythonPath!,
            [
              scriptPath,
              '--model',
              kokoro.modelPath!,
              '--voices',
              kokoro.voicesPath!,
              '--voice',
              voiceId,
              '--speed',
              safeKokoroSpeed.toFixed(2),
              '--lang',
              langCode,
              '--output',
              rawSpeechWav!,
            ],
            {
              shell: false,
              cwd: fs.existsSync(kokoro.kokoroDir) ? kokoro.kokoroDir : undefined,
              stdio: ['pipe', 'ignore', 'pipe'],
            }
          );
          let stderr = '';
          const timer = setTimeout(() => {
            child.kill('SIGKILL');
            reject(new Error('Kokoro-82M synthesis timed out after 180 seconds.'));
          }, 180_000);
          child.stderr?.on('data', (chunk: Buffer) => {
            stderr += chunk.toString('utf8');
          });
          child.on('error', (err) => {
            clearTimeout(timer);
            reject(err);
          });
          child.on('close', (code) => {
            clearTimeout(timer);
            if (code === 0) resolve();
            else reject(new Error(`Kokoro-82M exited with code ${code}: ${stderr.slice(0, 350)}`));
          });
          child.stdin?.write(opts.text + '\n');
          child.stdin?.end();
        });

        if (!fs.existsSync(rawSpeechWav) || fs.statSync(rawSpeechWav).size <= 44) {
          throw new Error(
            'Kokoro-82M completed without writing valid WAV audio. Verify kokoro-v1.0.onnx and voices-v1.0.bin in /opt/kokoro.'
          );
        }
        engineUsed = `Kokoro-82M (${voiceId}, speed=${safeKokoroSpeed.toFixed(2)}×)`;
      } else if (isLive) {
        throw new TtsSetupRequiredError(
          `Kokoro-82M is not installed on this server yet (${kokoro.kokoroDir}). Click "Install Kokoro-82M" above (or in Tab 4) to install kokoro-onnx and the v1.0 model files automatically, or switch back to Piper TTS.`
        );
      } else {
        engineUsed = `Kokoro-82M Sandbox Preview (${voiceId}, speed=${safeKokoroSpeed.toFixed(2)}×)`;
      }
    } else {
      const piper = await detectPiperRuntime();
      const installed = scanInstalledPiperVoices();
      const voice =
        installed.find((v) => v.modelName === opts.voiceModel) ??
        installed.find((v) => fs.existsSync(v.onnxPath));

      if (piper.method !== 'none' && piper.commandPath && voice && fs.existsSync(voice.onnxPath)) {
        const annDir = getAnnouncementsDir();
        ensureDir(annDir);
        rawSpeechWav = path.join(annDir, `.tmp_piper_${opts.outputBaseName}_${Date.now()}.wav`);

        const piperDir = path.dirname(piper.commandPath);
        const piperArgs: string[] = [];
        if (piper.method === 'python-module') {
          piperArgs.push('-m', 'piper');
        }
        piperArgs.push('--model', voice.onnxPath);
        if (voice.jsonPath && fs.existsSync(voice.jsonPath)) {
          piperArgs.push('--config', voice.jsonPath);
        }
        const espeakDataDir = path.join(piperDir, 'espeak-ng-data');
        if (fs.existsSync(espeakDataDir)) {
          piperArgs.push('--espeak_data', espeakDataDir);
        }
        piperArgs.push('--length_scale', safeLengthScale.toFixed(2));
        piperArgs.push('--output_file', rawSpeechWav);

        const ldPath = [piperDir, '/opt/piper', process.env.LD_LIBRARY_PATH]
          .filter(Boolean)
          .join(':');

        await new Promise<void>((resolve, reject) => {
          const child = spawn(piper.commandPath!, piperArgs, {
            shell: false,
            cwd: fs.existsSync(piperDir) ? piperDir : undefined,
            env: {
              ...process.env,
              LD_LIBRARY_PATH: ldPath,
            },
            stdio: ['pipe', 'ignore', 'pipe'],
          });
          let stderr = '';
          child.stderr?.on('data', (chunk: Buffer) => {
            stderr += chunk.toString('utf8');
          });
          child.on('error', reject);
          child.on('close', (code) => {
            if (code === 0) resolve();
            else reject(new Error(`piper exited with code ${code}: ${stderr.slice(0, 300)}`));
          });
          child.stdin?.write(opts.text + '\n');
          child.stdin?.end();
        });

        if (!fs.existsSync(rawSpeechWav) || fs.statSync(rawSpeechWav).size <= 44) {
          throw new Error('Piper completed without writing valid WAV audio. Verify the selected .onnx voice model and .onnx.json config file.');
        }
        engineUsed = `Piper TTS (${voice.modelName})`;
      } else if (isLive) {
        const espeakBin = await findBinary(['/usr/bin/espeak-ng', 'espeak-ng', '/usr/bin/espeak', 'espeak']);
        if (espeakBin) {
          const annDir = getAnnouncementsDir();
          ensureDir(annDir);
          rawSpeechWav = path.join(annDir, `.tmp_espeak_${opts.outputBaseName}_${Date.now()}.wav`);
          const espeakWpm = Math.max(80, Math.min(320, Math.round(155 / safeLengthScale)));
          await execFileAsync(espeakBin, ['-s', String(espeakWpm), '-w', rawSpeechWav, opts.text], {
            timeout: 30_000,
          });
          if (!fs.existsSync(rawSpeechWav) || fs.statSync(rawSpeechWav).size <= 44) {
            throw new Error('espeak-ng failed to synthesize audio output.');
          }
          engineUsed =
            piper.method !== 'none'
              ? 'espeak-ng fallback (download a Piper voice in Tab 4 for neural voices)'
              : 'espeak-ng fallback (click Install Piper TTS for neural voices)';
        } else if (piper.method === 'none') {
          throw new TtsSetupRequiredError(
            'Piper TTS is not installed on this server yet. Click "Install Piper TTS + Default Voice" above to install Piper, sox/ffmpeg, and a voice model automatically.'
          );
        } else {
          throw new TtsSetupRequiredError(
            `Piper TTS is installed, but no voice model (.onnx) was found in ${store.piperVoicesDir || getDefaultPiperVoicesDir()}. Open Tab 4 (Voice Manager) to download a voice.`
          );
        }
      }
    }

    try {
      const processed = await processRawAudioToAsterisk({
        inputFilePath: rawSpeechWav,
        fallbackText: opts.text,
        outputBaseName: opts.outputBaseName,
        normalized: opts.normalized,
        normalizationTarget: opts.normalizationTarget,
        volumeDb: clampVolumeDb(opts.volumeDb, 0),
        courtesyTone: opts.courtesyTone,
        customToneFilename: opts.customToneFilename,
      });
      return {
        ...processed,
        engineUsed,
      };
    } finally {
      if (rawSpeechWav) {
        try {
          if (fs.existsSync(rawSpeechWav)) fs.unlinkSync(rawSpeechWav);
        } catch {
          // Ignore cleanup failure
        }
      }
    }
  };

  // ==========================================================================
  // Local Asterisk Playback & Crontab Sync
  // ==========================================================================

  const executeLocalAsteriskPlayback = async (
    nodeNumber: string,
    audioFilename: string,
    playbackMode: AnnouncementPlaybackMode
  ): Promise<{ command: string; output: string }> => {
    if (!SAFE_NODE_RE.test(nodeNumber)) {
      throw new Error(`Invalid local ASL node number "${nodeNumber}".`);
    }
    if (!SAFE_FILENAME_RE.test(audioFilename)) {
      throw new Error(`Invalid audio filename "${audioFilename}".`);
    }

    const annDir = getAnnouncementsDir();
    const audioBase = resolveSafeChildPath(annDir, audioFilename);
    if (!audioBase) {
      throw new Error('Invalid audio file path.');
    }

    const rptVerb = playbackMode === 'playback' ? 'playback' : 'localplay';
    const cmdArg = `rpt ${rptVerb} ${nodeNumber} ${audioBase}`;
    const displayCmd = `asterisk -rx "${cmdArg}"`;

    if (!deps.isLiveMode()) {
      deps.appendConsoleLog('asterisk.service', 'INFO', `[Workbench] ${displayCmd}`);
      return {
        command: displayCmd,
        output: `Simulated ${rptVerb} of "${audioFilename}" on local ASL node ${nodeNumber}`,
      };
    }

    if (!fs.existsSync(`${audioBase}.ulaw`) && !fs.existsSync(`${audioBase}.wav`)) {
      throw new Error(`Announcement audio file not found at ${audioBase}.ulaw/.wav.`);
    }

    const asteriskBin =
      (await findBinary(['/usr/sbin/asterisk', '/usr/bin/asterisk', 'asterisk'])) || '/usr/sbin/asterisk';

    const runAsteriskCmd = async (
      bin: string,
      args: string[]
    ): Promise<{ ok: boolean; output: string }> => {
      try {
        const { stdout, stderr } = await execFileAsync(bin, args, { timeout: 10_000 });
        const combined = [stdout, stderr].map((s) => (s || '').trim()).filter(Boolean).join(' ').trim();
        const hasSocketOrPermErr = /Unable to connect|Permission denied|No such command|Privilege/i.test(combined);
        return { ok: !hasSocketOrPermErr, output: combined || 'OK' };
      } catch (err) {
        const e = err as { stdout?: string; stderr?: string; message?: string };
        const combined = [e.stdout, e.stderr, e.message].map((s) => (s || '').trim()).filter(Boolean).join(' ').trim();
        return { ok: false, output: combined || 'Asterisk command failed.' };
      }
    };

    let result = await runAsteriskCmd(asteriskBin, ['-rx', cmdArg]);
    const isNonRoot = typeof process.getuid === 'function' && process.getuid() !== 0;
    if (!result.ok && isNonRoot && /Unable to connect|Permission denied|Privilege/i.test(result.output)) {
      const sudoBin = await findBinary(['/usr/bin/sudo', 'sudo']);
      if (sudoBin) {
        const sudoResult = await runAsteriskCmd(sudoBin, ['-n', asteriskBin, '-rx', cmdArg]);
        if (sudoResult.ok || !/password is required/i.test(sudoResult.output)) {
          result = sudoResult;
        }
      }
    }

    if (!result.ok) {
      const hint = /Unable to connect|Permission denied/i.test(result.output)
        ? ' (Check that Asterisk is running and the console user is in the "asterisk" group or has passwordless sudo for /usr/sbin/asterisk.)'
        : '';
      deps.appendConsoleLog('asterisk.service', 'ERROR', `Failed ${displayCmd}: ${result.output.slice(0, 200)}`);
      throw new Error(`${result.output}${hint}`);
    }

    deps.appendConsoleLog(
      'asterisk.service',
      'INFO',
      `Executed ${displayCmd}${result.output && result.output !== 'OK' ? ` (${result.output.slice(0, 160)})` : ''}`
    );
    return {
      command: displayCmd,
      output: result.output,
    };
  };

  const validateCronField = (
    raw: unknown,
    min: number,
    max: number
  ): { ok: true; value: string } | { ok: false; error: string } => {
    const str = typeof raw === 'number' ? String(Math.floor(raw)) : typeof raw === 'string' ? raw.trim() : '';
    if (!str || str.length > 48 || /\s/.test(str)) {
      return { ok: false, error: `Cron expression must be 1–48 characters with no spaces (range ${min}–${max}).` };
    }
    if (!/^[0-9*,/-]+$/.test(str)) {
      return { ok: false, error: `Invalid characters in "${str}". Use only digits, *, /, -, and commas.` };
    }
    const parts = str.split(',');
    if (parts.length > 16) {
      return { ok: false, error: `Too many comma-separated entries in "${str}" (max 16).` };
    }
    const maxStep = max - min + 1;
    for (const part of parts) {
      if (!part) {
        return { ok: false, error: `Empty segment in cron field "${str}".` };
      }
      const stepSplit = part.split('/');
      if (stepSplit.length > 2) {
        return { ok: false, error: `Invalid step syntax in "${part}".` };
      }
      const [base, stepStr] = stepSplit;
      if (stepStr !== undefined) {
        if (!/^\d{1,2}$/.test(stepStr)) {
          return { ok: false, error: `Invalid step value "/${stepStr}" in "${part}".` };
        }
        const step = Number(stepStr);
        if (!Number.isInteger(step) || step < 1 || step > maxStep) {
          return { ok: false, error: `Step "/${stepStr}" must be between 1 and ${maxStep}.` };
        }
      }
      if (base === '*') {
        continue;
      }
      if (base.includes('-')) {
        const rangeParts = base.split('-');
        if (rangeParts.length !== 2 || !/^\d{1,2}$/.test(rangeParts[0]) || !/^\d{1,2}$/.test(rangeParts[1])) {
          return { ok: false, error: `Invalid range "${base}". Expected start-end (e.g. 7-21).` };
        }
        const start = Number(rangeParts[0]);
        const end = Number(rangeParts[1]);
        if (start < min || start > max || end < min || end > max || start > end) {
          return { ok: false, error: `Range "${base}" must satisfy ${min} <= start <= end <= ${max}.` };
        }
      } else {
        if (!/^\d{1,2}$/.test(base)) {
          return { ok: false, error: `Invalid value "${base}". Expected ${min}–${max}, *, range, or step.` };
        }
        const val = Number(base);
        if (val < min || val > max) {
          return { ok: false, error: `Value "${base}" out of range (${min}–${max}).` };
        }
      }
    }
    return { ok: true, value: str };
  };

  const extractFirstCronNumber = (expr: string, fallback: number, min: number, max: number): number => {
    const match = expr.match(/\d{1,2}/);
    if (!match) return fallback;
    const n = Number(match[0]);
    if (!Number.isFinite(n)) return fallback;
    return Math.max(min, Math.min(max, Math.floor(n)));
  };

  const syncLocalCrontabForSchedules = async (
    schedulesToApply: AnnouncementSchedule[],
    localSiteScope: 'local' | string
  ): Promise<void> => {
    const annDir = getAnnouncementsDir();
    ensureDir(annDir);
    const wrapperPath = path.join(annDir, 'run_announcement.sh');
    try {
      fs.writeFileSync(wrapperPath, generateRunAnnouncementWrapperScript(annDir), {
        encoding: 'utf8',
        mode: 0o755,
      });
      fs.chmodSync(wrapperPath, 0o755);
    } catch {
      // Non-fatal in sandbox
    }

    const extractLocalNodes = (targetNodes: string[]): string[] =>
      Array.from(
        new Set(
          targetNodes
            .map((k) => {
              const trimmed = k.trim();
              if (localSiteScope === 'local' && SAFE_NODE_RE.test(trimmed)) {
                return trimmed;
              }
              const m = trimmed.match(COMPOSITE_NODE_RE);
              if (!m) return null;
              return m[1] === localSiteScope ? m[2] : null;
            })
            .filter((n): n is string => Boolean(n && SAFE_NODE_RE.test(n)))
        )
      );

    const cronLines: string[] = [];
    for (const sched of schedulesToApply) {
      const localNodes = extractLocalNodes(sched.targetNodes);
      if (localNodes.length === 0) continue;

      const safeId = sched.id.replace(/[^a-zA-Z0-9_-]/g, '');
      const safeFile = sanitizeAnnouncementFilename(sched.audioFilename);
      const modeArg = sched.playbackMode === 'playback' ? 'playback' : 'localplay';
      const expiresEpoch = sched.expiresAt ? Math.floor(Date.parse(sched.expiresAt) / 1000) || 0 : 0;
      const expireAction =
        sched.expirationAction === 'disable' || sched.expirationAction === 'delete'
          ? sched.expirationAction
          : 'none';

      let cronExpr = '';
      if (sched.scheduleType === 'onetime' && sched.oneTimeAt) {
        const dt = new Date(sched.oneTimeAt);
        if (Number.isFinite(dt.getTime())) {
          cronExpr = `${dt.getMinutes()} ${dt.getHours()} ${dt.getDate()} ${dt.getMonth() + 1} *`;
        }
      } else {
        const minRes = validateCronField(
          sched.cronMinute ?? String(Math.max(0, Math.min(59, Math.floor(sched.minute || 0)))),
          0,
          59
        );
        const hrRes = validateCronField(
          sched.cronHour ?? String(Math.max(0, Math.min(23, Math.floor(sched.hour || 0)))),
          0,
          23
        );
        const domRes = validateCronField(sched.cronDayOfMonth ?? '*', 1, 31);
        const monRes = validateCronField(sched.cronMonth ?? '*', 1, 12);
        const minExpr = minRes.ok ? minRes.value : String(Math.max(0, Math.min(59, Math.floor(sched.minute || 0))));
        const hrExpr = hrRes.ok ? hrRes.value : String(Math.max(0, Math.min(23, Math.floor(sched.hour || 0))));
        const domExpr = domRes.ok ? domRes.value : '*';
        const monExpr = monRes.ok ? monRes.value : '*';
        const dowList = Array.from(
          new Set((sched.daysOfWeek ?? []).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))
        ).sort((a, b) => a - b);
        const dowExpr = dowList.length === 0 || dowList.length === 7 ? '*' : dowList.join(',');
        cronExpr = `${minExpr} ${hrExpr} ${domExpr} ${monExpr} ${dowExpr}`;
      }

      if (!cronExpr) continue;
      const disabledPrefix = sched.status !== 'active' ? '# DISABLED ' : '';
      cronLines.push(
        `${disabledPrefix}${cronExpr} ${wrapperPath} ${safeId} ${safeFile} ${modeArg} ${expiresEpoch} ${expireAction} ${localNodes.join(',')} # DVSWITCH_ANN_${safeId}`
      );
    }

    if (!deps.isLiveMode()) {
      // Write preview crontab file in workbench mode for inspection
      try {
        fs.writeFileSync(
          path.join(annDir, 'dvswitch-announcements.cron'),
          cronLines.join('\n') + (cronLines.length > 0 ? '\n' : ''),
          'utf8'
        );
      } catch {
        // Non-fatal
      }
      return;
    }

    // Live Debian crontab update preserving all non-DVSWITCH_ANN_ entries
    try {
      let existing = '';
      try {
        const { stdout } = await execFileAsync('crontab', ['-l'], { timeout: 5000 });
        existing = stdout;
      } catch {
        existing = '';
      }
      const preserved = existing
        .split(/\r?\n/)
        .filter((line) => line.trim() !== '' && !line.includes('# DVSWITCH_ANN_'));
      const nextContent = [...preserved, ...cronLines].join('\n') + '\n';
      await new Promise<void>((resolve, reject) => {
        const child = spawn('crontab', ['-'], { shell: false, stdio: ['pipe', 'ignore', 'pipe'] });
        let settled = false;
        let errOut = '';
        const timer = setTimeout(() => {
          if (settled) return;
          settled = true;
          try {
            child.kill('SIGKILL');
          } catch {
            // Ignore
          }
          reject(new Error('crontab update timed out after 10s'));
        }, 10_000);
        child.stderr?.on('data', (d: Buffer) => {
          errOut += d.toString('utf8');
        });
        child.on('error', (err) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          reject(err);
        });
        child.on('close', (code) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          if (code === 0) resolve();
          else reject(new Error(errOut || `crontab exited ${code}`));
        });
        child.stdin?.write(nextContent);
        child.stdin?.end();
      });
      deps.appendConsoleLog(
        'asterisk.service',
        'INFO',
        `Synced ${cronLines.length} announcement schedule(s) to crontab and updated ${wrapperPath}.`
      );
    } catch (err) {
      deps.appendConsoleLog(
        'asterisk.service',
        'WARN',
        `Crontab update warning (built-in scheduler remains active): ${(err as Error).message}`
      );
    }
  };

  // Periodic expiration sweep (handles disable/delete rules cleanly)
  const runExpirationSweep = async () => {
    const nowMs = Date.now();
    let changed = false;
    const audioIdsToDelete = new Set<string>();
    const remainingSchedules: AnnouncementSchedule[] = [];

    for (const sched of store.schedules) {
      const expMs = sched.expiresAt ? Date.parse(sched.expiresAt) : NaN;
      if (
        sched.status === 'active' &&
        sched.expirationAction !== 'none' &&
        Number.isFinite(expMs) &&
        nowMs >= expMs
      ) {
        changed = true;
        if (sched.expirationAction === 'disable') {
          sched.status = 'expired_disabled';
          sched.updatedAt = new Date().toISOString();
          const audio = store.announcements.find((a) => a.id === sched.audioId);
          if (audio) {
            audio.status = 'disabled';
            audio.updatedAt = new Date().toISOString();
          }
          remainingSchedules.push(sched);
        } else if (sched.expirationAction === 'delete') {
          audioIdsToDelete.add(sched.audioId);
        }
      } else {
        remainingSchedules.push(sched);
      }
    }

    if (audioIdsToDelete.size > 0) {
      const annDir = getAnnouncementsDir();
      for (const audioId of audioIdsToDelete) {
        const idx = store.announcements.findIndex((a) => a.id === audioId);
        if (idx !== -1) {
          const [removed] = store.announcements.splice(idx, 1);
          for (const ext of ['.wav', '.ulaw']) {
            const p = resolveSafeChildPath(annDir, `${removed.filename}${ext}`);
            if (p && fs.existsSync(p)) {
              try {
                fs.unlinkSync(p);
              } catch {
                // Ignore
              }
            }
          }
        }
      }
    }

    if (changed) {
      store.schedules = remainingSchedules;
      persistStore();
      const cronScope =
        store.sync.mode === 'satellite' && store.sync.satellite.assignedSiteId
          ? store.sync.satellite.assignedSiteId
          : 'local';
      await syncLocalCrontabForSchedules(store.schedules, cronScope);
    }
  };

  setInterval(() => {
    void runExpirationSweep();
  }, 30_000);

  // ==========================================================================
  // Built-in In-Process Cron Scheduler (Atomic-Locked Fallback for cron.service)
  // ==========================================================================
  // Shares /tmp/dvswitch_ann_lock_<safeId>_<YYYYMMDDHHMM> with run_announcement.sh
  // so announcements STILL play reliably if Debian cron is missing/stopped, while
  // guaranteeing zero duplicate playback when cron IS running.

  const matchesCronField = (expr: string, value: number, min: number, max: number): boolean => {
    const clean = expr.trim();
    if (!clean || clean === '*') return true;
    const parts = clean.split(',');
    for (const rawPart of parts) {
      const part = rawPart.trim();
      if (!part) continue;
      const [base, stepStr] = part.split('/');
      const step = stepStr !== undefined ? Number(stepStr) : 1;
      if (!Number.isInteger(step) || step < 1) continue;

      if (base === '*') {
        if ((value - min) % step === 0) return true;
        continue;
      }
      if (base.includes('-')) {
        const [startStr, endStr] = base.split('-');
        const start = Number(startStr);
        const end = Number(endStr);
        if (
          Number.isInteger(start) &&
          Number.isInteger(end) &&
          value >= start &&
          value <= Math.min(end, max) &&
          (value - start) % step === 0
        ) {
          return true;
        }
      } else {
        const single = Number(base);
        if (Number.isInteger(single)) {
          if (stepStr !== undefined) {
            if (value >= single && value <= max && (value - single) % step === 0) return true;
          } else if (value === single) {
            return true;
          }
        }
      }
    }
    return false;
  };

  const matchesScheduleAtMinute = (sched: AnnouncementSchedule, now: Date): boolean => {
    if (sched.status !== 'active') return false;
    if (sched.expiresAt && sched.expirationAction !== 'none') {
      const expMs = Date.parse(sched.expiresAt);
      if (Number.isFinite(expMs) && now.getTime() >= expMs) return false;
    }

    if (sched.scheduleType === 'onetime') {
      if (!sched.oneTimeAt) return false;
      const dt = new Date(sched.oneTimeAt);
      if (!Number.isFinite(dt.getTime())) return false;
      return (
        dt.getFullYear() === now.getFullYear() &&
        dt.getMonth() === now.getMonth() &&
        dt.getDate() === now.getDate() &&
        dt.getHours() === now.getHours() &&
        dt.getMinutes() === now.getMinutes()
      );
    }

    const minExpr = sched.cronMinute ?? String(Math.max(0, Math.min(59, Math.floor(sched.minute || 0))));
    const hrExpr = sched.cronHour ?? String(Math.max(0, Math.min(23, Math.floor(sched.hour || 0))));
    const domExpr = (sched.cronDayOfMonth ?? '*').trim() || '*';
    const monExpr = (sched.cronMonth ?? '*').trim() || '*';
    const dowList = Array.from(
      new Set((sched.daysOfWeek ?? []).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))
    );
    const dowExpr = dowList.length === 0 || dowList.length === 7 ? '*' : dowList.join(',');

    if (!matchesCronField(minExpr, now.getMinutes(), 0, 59)) return false;
    if (!matchesCronField(hrExpr, now.getHours(), 0, 23)) return false;
    if (!matchesCronField(monExpr, now.getMonth() + 1, 1, 12)) return false;

    const domMatches = matchesCronField(domExpr, now.getDate(), 1, 31);
    const dowMatches = matchesCronField(dowExpr, now.getDay(), 0, 6);
    // Standard Vixie cron semantics: if both DOM and DOW are restricted, either matching triggers
    if (domExpr !== '*' && dowExpr !== '*') {
      return domMatches || dowMatches;
    }
    return domMatches && dowMatches;
  };

  const formatLocalMinuteKey = (d: Date): string => {
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}${pad(d.getHours())}${pad(d.getMinutes())}`;
  };

  const seenScheduleMinutes = new Map<string, string>();
  let localSchedulerBusy = false;

  const runLocalScheduledAnnouncementsTick = async () => {
    if (!deps.isLiveMode() || localSchedulerBusy) return;
    const now = new Date();
    // Give system cron ~5 seconds at the top of the minute to fire first; if cron did not run, fire here.
    if (now.getSeconds() < 5) return;

    localSchedulerBusy = true;
    try {
      const minuteKey = formatLocalMinuteKey(now);
      const localSiteScope =
        store.sync.mode === 'satellite' && store.sync.satellite.assignedSiteId
          ? store.sync.satellite.assignedSiteId
          : 'local';

      let storeDirty = false;
      for (const sched of store.schedules) {
        if (seenScheduleMinutes.get(sched.id) === minuteKey) continue;
        if (!matchesScheduleAtMinute(sched, now)) continue;

        const localNodes = Array.from(
          new Set(
            sched.targetNodes
              .map((k) => {
                const trimmed = k.trim();
                if (localSiteScope === 'local' && SAFE_NODE_RE.test(trimmed)) {
                  return trimmed;
                }
                const m = trimmed.match(COMPOSITE_NODE_RE);
                if (!m) return null;
                return m[1] === localSiteScope ? m[2] : null;
              })
              .filter((n): n is string => Boolean(n && SAFE_NODE_RE.test(n)))
          )
        );
        if (localNodes.length === 0) continue;

        const safeId = sched.id.replace(/[^a-zA-Z0-9_-]/g, '');
        const lockDir = `/tmp/dvswitch_ann_lock_${safeId}_${minuteKey}`;
        let acquiredLock = false;
        try {
          fs.mkdirSync(lockDir);
          acquiredLock = true;
        } catch (err) {
          const code = (err as NodeJS.ErrnoException)?.code;
          if (code === 'EEXIST') {
            // Cron wrapper already acquired this minute's lock and played the announcement
            seenScheduleMinutes.set(sched.id, minuteKey);
            sched.lastRunAt = now.toISOString();
            storeDirty = true;
            continue;
          }
          continue;
        }

        if (!acquiredLock) continue;
        seenScheduleMinutes.set(sched.id, minuteKey);

        for (const nodeNum of localNodes) {
          try {
            await executeLocalAsteriskPlayback(nodeNum, sched.audioFilename, sched.playbackMode);
            deps.appendConsoleLog(
              'asterisk.service',
              'INFO',
              `Scheduled announcement "${sched.audioFilename}" played (${sched.playbackMode}) on ASL node ${nodeNum}`
            );
          } catch (err) {
            deps.appendConsoleLog(
              'asterisk.service',
              'ERROR',
              `Scheduled announcement "${sched.audioFilename}" failed on ASL node ${nodeNum}: ${(err as Error).message}`
            );
          }
        }
        sched.lastRunAt = now.toISOString();
        storeDirty = true;
      }

      if (storeDirty) {
        persistStore({ triggerAutoBackup: false });
      }
      // Keep seenScheduleMinutes bounded
      if (seenScheduleMinutes.size > 200) {
        for (const [k, v] of seenScheduleMinutes.entries()) {
          if (v !== minuteKey) seenScheduleMinutes.delete(k);
        }
      }
    } finally {
      localSchedulerBusy = false;
    }
  };

  setInterval(() => {
    void runLocalScheduledAnnouncementsTick();
  }, 10_000);

  // Sync run_announcement.sh and crontab immediately on startup in live mode so wrapper upgrades apply automatically
  if (deps.isLiveMode()) {
    const initialCronScope =
      store.sync.mode === 'satellite' && store.sync.satellite.assignedSiteId
        ? store.sync.satellite.assignedSiteId
        : 'local';
    void syncLocalCrontabForSchedules(store.schedules, initialCronScope);
  }

  // ==========================================================================
  // Satellite Background Pull Worker
  // ==========================================================================

  interface SatelliteHttpResponse {
    status: number;
    ok: boolean;
    headers: http.IncomingHttpHeaders;
    body: Buffer;
    json: <T = unknown>() => T;
  }

  const MAX_SATELLITE_RESPONSE_BYTES = 25 * 1024 * 1024;

  const satelliteHttpRequest = async (
    targetUrl: string,
    opts: {
      method?: 'GET' | 'POST';
      headers?: Record<string, string>;
      body?: string;
      timeoutMs?: number;
      allowSelfSignedTls?: boolean;
      maxRedirects?: number;
    } = {}
  ): Promise<SatelliteHttpResponse> => {
    const maxRedirects = opts.maxRedirects ?? 3;
    const allowSelfSignedTls = opts.allowSelfSignedTls !== false;
    const timeoutMs = opts.timeoutMs ?? 10_000;

    let currentUrl = targetUrl;
    let currentMethod: 'GET' | 'POST' = opts.method ?? 'GET';
    let currentBody = opts.body;
    let currentHeaders: Record<string, string> = { ...(opts.headers ?? {}) };

    for (let hop = 0; hop <= maxRedirects; hop += 1) {
      const check = validateSatellitePrimaryUrl(currentUrl);
      if (!check.ok) {
        throw new Error(check.error);
      }
      const parsed = check.url;
      const isHttps = parsed.protocol === 'https:';
      const reqHeaders: Record<string, string> = { ...currentHeaders };
      const bodyBuf = currentBody !== undefined ? Buffer.from(currentBody, 'utf8') : undefined;
      if (bodyBuf) {
        reqHeaders['Content-Length'] = String(bodyBuf.length);
      }

      const response = await new Promise<SatelliteHttpResponse>((resolve, reject) => {
        const transport = isHttps ? https : http;
        const reqOptions: https.RequestOptions = {
          protocol: parsed.protocol,
          hostname: parsed.hostname,
          port: parsed.port ? Number(parsed.port) : isHttps ? 443 : 80,
          path: `${parsed.pathname}${parsed.search}`,
          method: currentMethod,
          headers: reqHeaders,
          timeout: timeoutMs,
          ...(isHttps ? { rejectUnauthorized: !allowSelfSignedTls } : {}),
        };

        let settled = false;
        const finishResolve = (val: SatelliteHttpResponse) => {
          if (settled) return;
          settled = true;
          clearTimeout(hardTimer);
          resolve(val);
        };
        const finishReject = (err: Error) => {
          if (settled) return;
          settled = true;
          clearTimeout(hardTimer);
          reject(err);
        };

        const req = transport.request(reqOptions, (res) => {
          const chunks: Buffer[] = [];
          let totalBytes = 0;
          res.on('data', (chunk: Buffer) => {
            totalBytes += chunk.length;
            if (totalBytes > MAX_SATELLITE_RESPONSE_BYTES) {
              req.destroy(new Error('Primary response exceeded 25 MB safety limit.'));
              return;
            }
            chunks.push(chunk);
          });
          res.on('end', () => {
            const body = Buffer.concat(chunks);
            const status = res.statusCode ?? 0;
            finishResolve({
              status,
              ok: status >= 200 && status < 300,
              headers: res.headers,
              body,
              json: <T = unknown>() => JSON.parse(body.toString('utf8')) as T,
            });
          });
          res.on('error', finishReject);
        });

        const hardTimer = setTimeout(() => {
          req.destroy(new Error(`Connection timed out after ${Math.round(timeoutMs / 1000)}s (${parsed.host})`));
        }, timeoutMs + 2000);

        req.on('timeout', () => {
          req.destroy(new Error(`Connection timed out after ${Math.round(timeoutMs / 1000)}s (${parsed.host})`));
        });

        req.on('error', (err: NodeJS.ErrnoException) => {
          const code = err.code ? `[${err.code}] ` : '';
          const tlsCertErr =
            err.code === 'DEPTH_ZERO_SELF_SIGNED_CERT' ||
            err.code === 'SELF_SIGNED_CERT_IN_CHAIN' ||
            err.code === 'UNABLE_TO_VERIFY_LEAF_SIGNATURE' ||
            err.code === 'ERR_TLS_CERT_ALTNAME_INVALID';
          const hint =
            tlsCertErr && !allowSelfSignedTls
              ? ' — Enable "Allow self-signed HTTPS certificate" for DVSwitch Console (:8443).'
              : '';
          finishReject(new Error(`${code}${err.message}${hint}`));
        });

        if (bodyBuf) {
          req.write(bodyBuf);
        }
        req.end();
      });

      const isRedirect =
        (response.status === 301 ||
          response.status === 302 ||
          response.status === 303 ||
          response.status === 307 ||
          response.status === 308) &&
        typeof response.headers.location === 'string' &&
        response.headers.location.trim().length > 0;

      if (!isRedirect) {
        return response;
      }

      if (hop === maxRedirects) {
        throw new Error('Too many HTTP redirects from Primary Console.');
      }

      const nextUrl = new URL(response.headers.location!, parsed);
      const sameHost = nextUrl.hostname.toLowerCase() === parsed.hostname.toLowerCase();
      if (!sameHost) {
        delete currentHeaders.Authorization;
        delete currentHeaders.authorization;
      }
      // Preserve POST method & body on 307/308 or same-host HTTP -> HTTPS upgrade
      const isSameHostHttpsUpgrade =
        sameHost && parsed.protocol === 'http:' && nextUrl.protocol === 'https:';
      if (
        response.status !== 307 &&
        response.status !== 308 &&
        !isSameHostHttpsUpgrade
      ) {
        currentMethod = 'GET';
        currentBody = undefined;
        delete currentHeaders['Content-Type'];
      }
      currentUrl = nextUrl.toString();
    }

    throw new Error('Satellite sync request failed.');
  };

  let satelliteTimer: ReturnType<typeof setTimeout> | null = null;
  let satelliteBusy = false;
  let satelliteBusySinceMs = 0;
  let nextSatellitePollAtMs = 0;

  const getSatelliteIntervalMs = (): number =>
    Math.max(5, Math.min(300, store.sync.satellite.pollIntervalSec || 10)) * 1000;

  const setNextSatellitePollTarget = (delayMs?: number) => {
    if (store.sync.mode !== 'satellite') {
      nextSatellitePollAtMs = 0;
      store.sync.satellite.nextPollAt = null;
      return;
    }
    const ms = Math.max(1000, delayMs ?? getSatelliteIntervalMs());
    nextSatellitePollAtMs = Date.now() + ms;
    store.sync.satellite.nextPollAt = new Date(nextSatellitePollAtMs).toISOString();
  };

  const runSatelliteSyncCycle = async (): Promise<{ ok: boolean; error?: string }> => {
    if (satelliteBusy) {
      // Safety reset if a previous cycle somehow exceeded 90s
      if (Date.now() - satelliteBusySinceMs < 90_000) {
        return { ok: true };
      }
      satelliteBusy = false;
    }
    if (store.sync.mode !== 'satellite') return { ok: true };
    const sat = store.sync.satellite;
    const normalizedToken = extractPairingToken(sat.pairingToken || '');
    if (normalizedToken && normalizedToken !== sat.pairingToken) {
      sat.pairingToken = normalizedToken;
      persistStore({ triggerAutoBackup: false });
    }
    if (!sat.primaryUrl || !sat.pairingToken) {
      return { ok: false, error: 'Primary Console URL and Pairing Token are required.' };
    }
    const urlCheck = validateSatellitePrimaryUrl(sat.primaryUrl);
    if (!urlCheck.ok) {
      sat.connectionStatus = 'error';
      sat.lastError = urlCheck.error;
      return { ok: false, error: urlCheck.error };
    }

    satelliteBusy = true;
    satelliteBusySinceMs = Date.now();
    try {
      const baseUrl = urlCheck.url.toString().replace(/\/+$/, '');
      const allowSelfSignedTls = sat.allowSelfSignedTls !== false;
      const localNodes = discoverLocalAsteriskRptNodes(
        deps.getLocalAllStarConfig(),
        deps.isLiveMode(),
        deps.getLocalBridgeAslNodes?.()
      );
      let nodesToReport: DiscoveredAslNode[];
      if (sat.selectedLocalNodes.length > 0) {
        const localByNum = new Map(localNodes.map((n) => [n.node, n]));
        nodesToReport = [];
        for (const rawSel of sat.selectedLocalNodes) {
          const cleanSel = String(rawSel).replace(/\D/g, '').trim();
          if (!SAFE_NODE_RE.test(cleanSel)) continue;
          nodesToReport.push(
            localByNum.get(cleanSel) ?? {
              node: cleanSel,
              slug: `node_${cleanSel}`,
              label: `Node ${cleanSel}`,
            }
          );
        }
      } else {
        nodesToReport = localNodes;
      }

      // 1. Collect live local ASL link status (rpt lstats) and send Heartbeat
      let aslStatus: SatelliteAslNodeStatusReport[] | undefined;
      if (deps.collectLocalAslStatus) {
        try {
          aslStatus = await deps.collectLocalAslStatus(nodesToReport.map((n) => n.node));
        } catch {
          aslStatus = undefined;
        }
      }

      const hbRes = await satelliteHttpRequest(`${baseUrl}/api/announcements/sync/heartbeat`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${sat.pairingToken}`,
        },
        body: JSON.stringify({
          nodes: nodesToReport,
          hostname: deps.getHostLocalIp(),
          pollIntervalSec: Math.max(5, Math.min(300, sat.pollIntervalSec || 10)),
          ...(aslStatus ? { aslStatus } : {}),
        }),
        timeoutMs: 8000,
        allowSelfSignedTls,
      });

      if (!hbRes.ok) {
        let errBody: { error?: string } = {};
        try {
          errBody = hbRes.json<{ error?: string }>();
        } catch {
          // Non-JSON error body
        }
        const msg = errBody.error || `Primary returned HTTP ${hbRes.status}`;
        sat.connectionStatus = 'error';
        sat.lastError = msg;
        appendSyncLog('ERROR', `Satellite heartbeat failed: ${msg}`);
        setNextSatellitePollTarget();
        persistStore({ triggerAutoBackup: false });
        return { ok: false, error: msg };
      }

      const hbData = hbRes.json<{
        ok: boolean;
        siteId: string;
        siteName: string;
        pendingCommands?: PendingRemoteCommand[];
        pendingAslCommands?: PendingRemoteAslCommand[];
      }>();

      const wasDisconnected = sat.connectionStatus !== 'connected';
      sat.connectionStatus = 'connected';
      sat.lastError = null;
      sat.lastHeartbeatAt = new Date().toISOString();
      sat.assignedSiteId = hbData.siteId;
      sat.assignedSiteName = hbData.siteName;

      // 2. Execute any pending instant "Play Now" commands for this Satellite locally
      const pending = Array.isArray(hbData.pendingCommands) ? hbData.pendingCommands : [];
      for (const cmd of pending) {
        try {
          await executeLocalAsteriskPlayback(cmd.nodeNumber, cmd.audioFilename, cmd.playbackMode);
          appendSyncLog(
            'INFO',
            `Executed remote Play Now (${cmd.playbackMode}) "${cmd.audioFilename}" on local node ${cmd.nodeNumber}`
          );
        } catch (err) {
          appendSyncLog(
            'ERROR',
            `Failed remote Play Now "${cmd.audioFilename}" on node ${cmd.nodeNumber}: ${(err as Error).message}`
          );
        }
      }

      // 2b. Execute any pending instant ASL Connection commands pushed from Primary
      const pendingAsl = Array.isArray(hbData.pendingAslCommands) ? hbData.pendingAslCommands : [];
      if (pendingAsl.length > 0 && deps.executeLocalAslAction) {
        for (const cmd of pendingAsl) {
          const cleanLocal = String(cmd?.localNode ?? '').replace(/\D/g, '').slice(0, 7);
          const cleanTarget = cmd?.targetNode ? String(cmd.targetNode).replace(/\D/g, '').slice(0, 7) : undefined;
          if (!SAFE_NODE_RE.test(cleanLocal) || !ALLOWED_ASL_ACTIONS.has(cmd?.action)) {
            appendSyncLog('WARN', `Ignored invalid remote ASL command from Primary (node=${cleanLocal}, action=${String(cmd?.action)}).`);
            continue;
          }
          if (ASL_ACTIONS_REQUIRING_TARGET.has(cmd.action) && (!cleanTarget || !SAFE_NODE_RE.test(cleanTarget))) {
            appendSyncLog('WARN', `Ignored remote ASL command missing target node (node=${cleanLocal}, action=${cmd.action}).`);
            continue;
          }
          try {
            const result = await deps.executeLocalAslAction(cleanLocal, cmd.action, cleanTarget);
            if (result.ok) {
              appendSyncLog(
                'INFO',
                `Executed Primary ASL command "${cmd.action}" on local node ${cleanLocal}${cleanTarget ? ` → ${cleanTarget}` : ''}`
              );
            } else {
              appendSyncLog(
                'ERROR',
                `Failed Primary ASL command "${cmd.action}" on node ${cleanLocal}: ${result.error || 'Unknown error'}`
              );
            }
          } catch (err) {
            appendSyncLog(
              'ERROR',
              `Failed Primary ASL command "${cmd.action}" on node ${cleanLocal}: ${(err as Error).message}`
            );
          }
        }
      }

      // 3. Pull Manifest (scoped strictly to this Satellite siteId)
      const manifestRes = await satelliteHttpRequest(`${baseUrl}/api/announcements/sync/manifest`, {
        method: 'GET',
        headers: { Authorization: `Bearer ${sat.pairingToken}` },
        timeoutMs: 10_000,
        allowSelfSignedTls,
      });

      let syncedContentChanged = false;
      if (manifestRes.ok) {
        const manifest = manifestRes.json<{
          siteId: string;
          siteName?: string;
          audioFiles: AnnouncementAudioItem[];
          schedules: AnnouncementSchedule[];
          aslSchedules?: AslScheduledConnection[];
        }>();

        const prevSchedulesSig = JSON.stringify(store.schedules);
        const prevAudioSig = JSON.stringify(
          store.announcements.map((a) => `${a.id}:${a.sha256 || ''}:${a.status}`)
        );

        const annDir = getAnnouncementsDir();
        ensureDir(annDir);
        try {
          fs.chmodSync(annDir, 0o755);
        } catch {
          // Best-effort permissions for Asterisk
        }
        let downloadedCount = 0;

        for (const item of manifest.audioFiles ?? []) {
          if (!SAFE_FILENAME_RE.test(item.filename)) continue;
          const localWav = resolveSafeChildPath(annDir, `${item.filename}.wav`);
          const localUlaw = resolveSafeChildPath(annDir, `${item.filename}.ulaw`);
          if (!localWav || !localUlaw) continue;

          let needsDownload = !fs.existsSync(localWav) || !fs.existsSync(localUlaw);
          if (!needsDownload && item.sha256) {
            const curHash = crypto.createHash('sha256').update(fs.readFileSync(localWav)).digest('hex');
            if (curHash !== item.sha256) needsDownload = true;
          }

          if (needsDownload) {
            let itemDownloaded = false;
            for (const ext of ['wav', 'ulaw'] as const) {
              const dlRes = await satelliteHttpRequest(
                `${baseUrl}/api/announcements/sync/audio/${encodeURIComponent(`${item.filename}.${ext}`)}`,
                {
                  method: 'GET',
                  headers: { Authorization: `Bearer ${sat.pairingToken}` },
                  timeoutMs: 15_000,
                  allowSelfSignedTls,
                }
              );
              if (dlRes.ok) {
                const target = ext === 'wav' ? localWav : localUlaw;
                fs.writeFileSync(target, dlRes.body);
                try {
                  fs.chmodSync(target, 0o644);
                } catch {
                  // Best-effort permissions for Asterisk
                }
                itemDownloaded = true;
              } else {
                appendSyncLog(
                  'WARN',
                  `Failed to download "${item.filename}.${ext}" from Primary (HTTP ${dlRes.status}).`
                );
              }
            }
            if (itemDownloaded) {
              downloadedCount += 1;
            }
          }
        }

        // Mirror synced audio items & schedules locally so schedules survive internet drops
        if (Array.isArray(manifest.audioFiles)) {
          store.announcements = manifest.audioFiles;
        }
        if (Array.isArray(manifest.schedules)) {
          store.schedules = manifest.schedules;
          await syncLocalCrontabForSchedules(manifest.schedules, manifest.siteId);
        }

        // Mirror synced ASL scheduled connections into local crontab
        let aslSchedulesChanged = false;
        let aslSchedulesCount = 0;
        if (Array.isArray(manifest.aslSchedules) && deps.applySyncedAslSchedules) {
          try {
            const aslSyncRes = await deps.applySyncedAslSchedules(
              manifest.siteId,
              manifest.siteName || hbData.siteName,
              manifest.aslSchedules
            );
            aslSchedulesChanged = aslSyncRes.changed;
            aslSchedulesCount = aslSyncRes.count;
          } catch (err) {
            appendSyncLog(
              'ERROR',
              `Failed to apply synced ASL connection schedules from Primary: ${(err as Error).message}`
            );
          }
        }

        const nextSchedulesSig = JSON.stringify(store.schedules);
        const nextAudioSig = JSON.stringify(
          store.announcements.map((a) => `${a.id}:${a.sha256 || ''}:${a.status}`)
        );
        const schedulesChanged = nextSchedulesSig !== prevSchedulesSig;
        const audioListChanged = nextAudioSig !== prevAudioSig;
        syncedContentChanged = downloadedCount > 0 || schedulesChanged || audioListChanged || aslSchedulesChanged;

        sat.lastManifestSyncAt = new Date().toISOString();
        if (syncedContentChanged || wasDisconnected) {
          appendSyncLog(
            'INFO',
            `Synced ${downloadedCount} new/updated audio file(s), ${manifest.schedules?.length ?? 0} announcement schedule(s), & ${aslSchedulesCount} ASL connection schedule(s) from Primary (${hbData.siteName}) — local crontab updated.`
          );
        }
      } else {
        appendSyncLog('WARN', `Primary manifest pull returned HTTP ${manifestRes.status}.`);
      }

      setNextSatellitePollTarget();
      persistStore({
        triggerAutoBackup: syncedContentChanged,
        reason: syncedContentChanged ? 'Node Sync content updated from Primary' : undefined,
      });
      return { ok: true };
    } catch (err) {
      const e = err as Error & { cause?: Error };
      const msg = e.message || e.cause?.message || 'Network error reaching Primary Console';
      sat.connectionStatus = 'error';
      sat.lastError = msg;
      appendSyncLog('ERROR', `Satellite sync error: ${msg}`);
      setNextSatellitePollTarget();
      persistStore({ triggerAutoBackup: false });
      return { ok: false, error: msg };
    } finally {
      satelliteBusy = false;
      satelliteBusySinceMs = 0;
    }
  };

  const scheduleNextSatellitePoll = (delayMs?: number) => {
    if (satelliteTimer) {
      clearTimeout(satelliteTimer);
      satelliteTimer = null;
    }
    if (store.sync.mode !== 'satellite') {
      nextSatellitePollAtMs = 0;
      store.sync.satellite.nextPollAt = null;
      return;
    }
    setNextSatellitePollTarget(delayMs);
    const waitMs = Math.max(1000, nextSatellitePollAtMs - Date.now());
    satelliteTimer = setTimeout(() => {
      satelliteTimer = null;
      void runSatelliteSyncCycle().finally(() => scheduleNextSatellitePoll());
    }, waitMs);
  };

  // Monotonic 5-second watchdog guarantees Satellite background polling never stalls or misses its schedule
  setInterval(() => {
    if (store.sync.mode !== 'satellite') return;
    if (!store.sync.satellite.primaryUrl || !store.sync.satellite.pairingToken) return;
    if (satelliteBusy) {
      if (Date.now() - satelliteBusySinceMs >= 90_000) {
        satelliteBusy = false;
        satelliteBusySinceMs = 0;
      } else {
        return;
      }
    }
    if (nextSatellitePollAtMs === 0) {
      scheduleNextSatellitePoll(3000);
      return;
    }
    if (Date.now() >= nextSatellitePollAtMs) {
      if (satelliteTimer) {
        clearTimeout(satelliteTimer);
        satelliteTimer = null;
      }
      void runSatelliteSyncCycle().finally(() => scheduleNextSatellitePoll());
    }
  }, 5000);

  if (store.sync.mode === 'satellite') {
    // Run an initial background sync shortly after server boot, then every pollIntervalSec
    scheduleNextSatellitePoll(3000);
  }

  // ==========================================================================
  // 1. Satellite Pairing-Token Authenticated Endpoints (NO user Bearer required)
  // ==========================================================================

  const authenticateSatelliteByToken = (req: express.Request): RemoteSiteRegistration | null => {
    const authHeader = typeof req.headers.authorization === 'string' ? req.headers.authorization : '';
    const bearerMatch = authHeader.match(/^Bearer\s+(.+)$/i);
    const headerToken = typeof req.headers['x-pairing-token'] === 'string' ? req.headers['x-pairing-token'] : '';
    const candidate = (bearerMatch?.[1] || headerToken || '').trim();
    if (!candidate) return null;
    for (const site of store.sync.sites) {
      if (constantTimeTokenEquals(candidate, site.pairingToken)) {
        return site;
      }
    }
    return null;
  };

  app.post('/api/announcements/sync/heartbeat', (req, res) => {
    const site = authenticateSatelliteByToken(req);
    if (!site) {
      res.status(401).json({ error: 'Invalid or missing Satellite Pairing Token.' });
      return;
    }

    const body = req.body as {
      nodes?: unknown[];
      hostname?: string;
      pollIntervalSec?: unknown;
      aslStatus?: unknown[];
    };
    const reportedNodes: DiscoveredAslNode[] = [];
    const seen = new Set<string>();
    if (Array.isArray(body?.nodes)) {
      for (const raw of body.nodes.slice(0, 64)) {
        if (!raw || typeof raw !== 'object') continue;
        const obj = raw as Record<string, unknown>;
        const node = String(obj.node ?? '').replace(/\D/g, '').trim();
        if (!SAFE_NODE_RE.test(node) || seen.has(node)) continue;
        seen.add(node);
        const slug = String(obj.slug ?? `node_${node}`)
          .replace(/[^a-zA-Z0-9_-]/g, '_')
          .slice(0, 48);
        const label = typeof obj.label === 'string' ? obj.label.slice(0, 64) : undefined;
        const sourceFile = typeof obj.sourceFile === 'string' ? obj.sourceFile.slice(0, 128) : undefined;
        reportedNodes.push({ node, slug: slug || `node_${node}`, label, sourceFile });
      }
    }

    if (body?.pollIntervalSec !== undefined) {
      const parsedPoll = Number(body.pollIntervalSec);
      if (Number.isFinite(parsedPoll)) {
        site.pollIntervalSec = Math.max(5, Math.min(300, Math.floor(parsedPoll)));
      }
    }

    const nowIso = new Date().toISOString();

    // Sanitize & store live ASL link status snapshot reported by this Satellite
    if (Array.isArray(body?.aslStatus)) {
      const sanitizedReports: SatelliteAslNodeStatusReport[] = [];
      const seenReportNodes = new Set<string>();
      for (const raw of body.aslStatus.slice(0, 64)) {
        if (!raw || typeof raw !== 'object') continue;
        const obj = raw as Record<string, unknown>;
        const nodeNum = String(obj.nodeNumber ?? '').replace(/\D/g, '').trim();
        if (!SAFE_NODE_RE.test(nodeNum) || seenReportNodes.has(nodeNum)) continue;
        seenReportNodes.add(nodeNum);

        const peers: AslConnectedPeer[] = [];
        const seenPeers = new Set<string>();
        if (Array.isArray(obj.connectedNodes)) {
          for (const rawPeer of obj.connectedNodes.slice(0, 256)) {
            if (!rawPeer || typeof rawPeer !== 'object') continue;
            const pObj = rawPeer as Record<string, unknown>;
            const pNode = String(pObj.nodeNumber ?? '').replace(/\D/g, '').trim();
            if (!SAFE_NODE_RE.test(pNode) || seenPeers.has(pNode)) continue;
            seenPeers.add(pNode);
            const rawDir = String(pObj.direction ?? 'UNKNOWN').toUpperCase();
            const direction: AslConnectedPeer['direction'] =
              rawDir === 'IN' || rawDir === 'OUT' || rawDir === 'LOCAL' ? rawDir : 'UNKNOWN';
            const rawLinkType = String(pObj.linkType ?? 'AllStar');
            const linkType: AslConnectedPeer['linkType'] =
              rawLinkType === 'EchoLink' || rawLinkType === 'USRP' || rawLinkType === 'Private'
                ? rawLinkType
                : 'AllStar';
            peers.push({
              nodeNumber: pNode,
              ipAddress:
                typeof pObj.ipAddress === 'string'
                  ? pObj.ipAddress.replace(/[^\d.:a-fA-F-]/g, '').slice(0, 48)
                  : '',
              direction,
              mode:
                typeof pObj.mode === 'string'
                  ? pObj.mode.replace(/[\r\n\x00-\x1f\x7f]/g, '').slice(0, 32)
                  : 'Unknown',
              elapsed:
                typeof pObj.elapsed === 'string'
                  ? pObj.elapsed.replace(/[^0-9:dhms ]/gi, '').slice(0, 24)
                  : '',
              isKeyed: Boolean(pObj.isKeyed),
              linkType,
            });
          }
        }

        sanitizedReports.push({
          nodeNumber: nodeNum,
          label:
            typeof obj.label === 'string'
              ? obj.label.replace(/[\r\n\x00-\x1f\x7f]/g, '').trim().slice(0, 64)
              : undefined,
          connectedNodes: peers,
          queryError:
            typeof obj.queryError === 'string'
              ? obj.queryError.replace(/[\r\n\x00-\x1f\x7f]/g, ' ').trim().slice(0, 180)
              : undefined,
          polledAt:
            typeof obj.polledAt === 'string' && !Number.isNaN(Date.parse(obj.polledAt))
              ? obj.polledAt
              : nowIso,
        });
      }
      remoteAslStatusBySite.set(site.siteId, {
        reportedAt: nowIso,
        nodes: sanitizedReports,
      });
    }

    if (Array.isArray(body?.nodes)) {
      site.discoveredNodes = reportedNodes;
    }
    site.online = true;
    site.lastSeen = nowIso;
    site.syncState = 'synced';

    // Drain pending instant playback commands scoped exclusively to this siteId
    const matchedCommands: PendingRemoteCommand[] = [];
    const remainingCommands: PendingRemoteCommand[] = [];
    for (const cmd of store.pendingCommands) {
      if (cmd.siteId === site.siteId) matchedCommands.push(cmd);
      else remainingCommands.push(cmd);
    }
    store.pendingCommands = remainingCommands;

    // Drain pending instant ASL Connection commands scoped exclusively to this siteId
    const matchedAslCommands: PendingRemoteAslCommand[] = [];
    const remainingAslCommands: PendingRemoteAslCommand[] = [];
    for (const cmd of store.pendingAslCommands) {
      if (cmd.siteId === site.siteId) matchedAslCommands.push(cmd);
      else remainingAslCommands.push(cmd);
    }
    store.pendingAslCommands = remainingAslCommands;

    site.pendingCommandsCount = 0;

    appendSyncLog(
      'INFO',
      `Heartbeat from ${site.siteName} (${site.siteId}) — ${reportedNodes.length} node(s)${
        matchedCommands.length > 0 ? `, dispatched ${matchedCommands.length} instant playback command(s)` : ''
      }${
        matchedAslCommands.length > 0 ? `, dispatched ${matchedAslCommands.length} ASL link command(s)` : ''
      }.`
    );
    persistStore({ triggerAutoBackup: false });

    res.json({
      ok: true,
      siteId: site.siteId,
      siteName: site.siteName,
      serverTime: nowIso,
      pendingCommands: matchedCommands,
      pendingAslCommands: matchedAslCommands,
    });
  });

  app.get('/api/announcements/sync/manifest', (req, res) => {
    const site = authenticateSatelliteByToken(req);
    if (!site) {
      res.status(401).json({ error: 'Invalid or missing Satellite Pairing Token.' });
      return;
    }

    const prefix = `${site.siteId}:`;
    const siteSchedules = store.schedules.filter((s) =>
      s.targetNodes.some((key) => key.startsWith(prefix))
    );
    const neededAudioIds = new Set(siteSchedules.map((s) => s.audioId));
    // Also include active announcements referenced by pending commands or schedules (or all active audio so Play Now is instant!)
    const siteAudio = store.announcements.filter(
      (a) => a.status === 'active' || neededAudioIds.has(a.id)
    );
    const siteAslSchedules = deps.getAslSchedulesForSite
      ? deps.getAslSchedulesForSite(site.siteId)
      : [];

    site.lastSyncAt = new Date().toISOString();
    site.syncState = 'synced';
    persistStore({ triggerAutoBackup: false });

    res.json({
      ok: true,
      siteId: site.siteId,
      siteName: site.siteName,
      generatedAt: new Date().toISOString(),
      audioFiles: siteAudio,
      schedules: siteSchedules,
      aslSchedules: siteAslSchedules,
    });
  });

  app.get('/api/announcements/sync/audio/:filename', (req, res) => {
    const site = authenticateSatelliteByToken(req);
    if (!site) {
      res.status(401).json({ error: 'Invalid or missing Satellite Pairing Token.' });
      return;
    }

    const rawParam = String(req.params.filename ?? '').trim();
    const match = rawParam.match(/^([a-zA-Z0-9_-]{1,64})\.(wav|ulaw)$/);
    if (!match) {
      res.status(400).json({ error: 'Invalid audio filename.' });
      return;
    }
    const targetPath = resolveSafeChildPath(getAnnouncementsDir(), rawParam);
    if (!targetPath || !fs.existsSync(targetPath)) {
      res.status(404).json({ error: 'Audio file not found.' });
      return;
    }

    res.setHeader('Content-Type', match[2] === 'wav' ? 'audio/wav' : 'application/octet-stream');
    res.sendFile(targetPath);
  });

  // ==========================================================================
  // Helper: Require Admin or Authenticated Announcement Session
  // ==========================================================================

  const requireAdmin = (req: express.Request, res: express.Response): AnnouncementAuthSession | null => {
    const session = deps.getSession(req);
    if (!session) {
      res.status(401).json({ error: 'Authentication required.' });
      return null;
    }
    if (session.role !== 'admin') {
      res.status(403).json({ error: 'Administrator privileges are required for this action.' });
      return null;
    }
    return session;
  };

  const requireAnnouncementUser = (
    req: express.Request,
    res: express.Response
  ): AnnouncementAuthSession | null => {
    const session = deps.getSession(req);
    if (!session) {
      res.status(401).json({ error: 'Authentication required.' });
      return null;
    }
    return session;
  };

  // ==========================================================================
  // 2. Admin-Only User Management Endpoints (/api/users/*)
  // ==========================================================================

  app.get('/api/users', (req, res) => {
    if (!requireAdmin(req, res)) return;
    const users = loadUsersFile(deps.usersFile).map(toSafeUserSummary);
    const { nodes } = buildAllCompositeNodes();
    res.json({ users, availableNodes: nodes });
  });

  app.post('/api/users', (req, res) => {
    const admin = requireAdmin(req, res);
    if (!admin) return;
    const body = req.body as {
      username?: unknown;
      password?: unknown;
      role?: unknown;
      status?: unknown;
      allowedNodes?: unknown;
      allowAllNodes?: unknown;
      allowWeatherAlerts?: unknown;
      weatherAllowAllNodes?: unknown;
      weatherAllowedNodes?: unknown;
    };
    const username = typeof body?.username === 'string' ? body.username.trim() : '';
    const password = typeof body?.password === 'string' ? body.password : '';
    const role = normalizeRole(body?.role);
    const status = normalizeStatus(body?.status);
    const allowedNodes = sanitizeAllowedNodes(body?.allowedNodes);
    const allowAllNodes = Boolean(body?.allowAllNodes);
    const allowWeatherAlerts = Boolean(body?.allowWeatherAlerts);
    const weatherAllowAllNodes = Boolean(body?.weatherAllowAllNodes);
    const weatherAllowedNodes = sanitizeWeatherAllowedNodes(body?.weatherAllowedNodes);

    try {
      const created = addUser(deps.usersFile, username, password, role, {
        status,
        allowedNodes,
        allowAllNodes,
        allowWeatherAlerts,
        weatherAllowAllNodes,
        weatherAllowedNodes,
      });
      deps.appendConsoleLog(
        'mmdvm_bridge.service',
        'INFO',
        `Admin ${admin.username} created user "${created.username}" (${created.role}, ${
          created.allowAllNodes ? 'all nodes' : `${created.allowedNodes.length} allowed node(s)`
        }${
          created.allowWeatherAlerts
            ? `, Weather Alerts: ${
                created.weatherAllowAllNodes
                  ? 'all local ASL3 nodes'
                  : `${created.weatherAllowedNodes.length} restricted ASL3 node(s)`
              }`
            : ''
        })`
      );
      res.status(201).json({ user: toSafeUserSummary(created) });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message || 'Unable to create user.' });
    }
  });

  app.put('/api/users/:username', (req, res) => {
    const admin = requireAdmin(req, res);
    if (!admin) return;
    const targetUsername = String(req.params.username ?? '').trim();
    const body = req.body as {
      role?: unknown;
      status?: unknown;
      allowedNodes?: unknown;
      allowAllNodes?: unknown;
      allowWeatherAlerts?: unknown;
      weatherAllowAllNodes?: unknown;
      weatherAllowedNodes?: unknown;
      password?: unknown;
    };

    try {
      const updated = updateUserRecord(deps.usersFile, targetUsername, {
        role: body?.role !== undefined ? normalizeRole(body.role) : undefined,
        status: body?.status !== undefined ? normalizeStatus(body.status) : undefined,
        allowedNodes:
          body?.allowedNodes !== undefined ? sanitizeAllowedNodes(body.allowedNodes) : undefined,
        allowAllNodes:
          body?.allowAllNodes !== undefined ? Boolean(body.allowAllNodes) : undefined,
        allowWeatherAlerts:
          body?.allowWeatherAlerts !== undefined ? Boolean(body.allowWeatherAlerts) : undefined,
        weatherAllowAllNodes:
          body?.weatherAllowAllNodes !== undefined ? Boolean(body.weatherAllowAllNodes) : undefined,
        weatherAllowedNodes:
          body?.weatherAllowedNodes !== undefined
            ? sanitizeWeatherAllowedNodes(body.weatherAllowedNodes)
            : undefined,
        password: typeof body?.password === 'string' && body.password.length > 0 ? body.password : undefined,
      });
      // Immediately revoke sessions if disabled or password reset
      if (updated.status === 'disabled' || (typeof body?.password === 'string' && body.password.length > 0)) {
        deps.revokeUserSessions(updated.username);
      }
      deps.appendConsoleLog(
        'mmdvm_bridge.service',
        'INFO',
        `Admin ${admin.username} updated user "${updated.username}" (${updated.role}, ${updated.status})`
      );
      res.json({ user: toSafeUserSummary(updated) });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message || 'Unable to update user.' });
    }
  });

  app.delete('/api/users/:username', (req, res) => {
    const admin = requireAdmin(req, res);
    if (!admin) return;
    const targetUsername = String(req.params.username ?? '').trim();
    if (targetUsername.toLowerCase() === admin.username.toLowerCase()) {
      res.status(400).json({ error: 'You cannot delete your own active account.' });
      return;
    }

    try {
      const removed = deleteUser(deps.usersFile, targetUsername);
      deps.revokeUserSessions(removed.username);
      deps.appendConsoleLog(
        'mmdvm_bridge.service',
        'INFO',
        `Admin ${admin.username} deleted user "${removed.username}"`
      );
      res.json({ ok: true, deleted: removed.username });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message || 'Unable to delete user.' });
    }
  });

  // ==========================================================================
  // 3. Announcement Manager State, Nodes, Library & Audio Endpoints
  // ==========================================================================

  app.get('/api/announcements/state', async (req, res) => {
    const session = requireAnnouncementUser(req, res);
    if (!session) return;

    const { nodes, localDiscovered } = buildAllCompositeNodes();
    const scopedNodes = filterNodesForSession(session, nodes);
    const allowedSet = new Set(scopedNodes.map((n) => n.key));

    // Scope schedules so Announcement Managers only see schedules targeting their permitted nodes
    const scopedSchedules =
      session.role === 'admin' || session.allowAllNodes
        ? store.schedules
        : store.schedules.filter((s) => s.targetNodes.some((k) => allowedSet.has(k)));

    if (maybeUpgradeLegacyPrimaryPublicUrl(store.sync)) {
      persistStore({ triggerAutoBackup: false });
    }

    const engineStatus = await probeTtsEngineStatus();

    const payload: AnnouncementStateResponse = {
      mode: deps.isLiveMode() ? 'live-debian' : 'workbench',
      announcementsDir: getAnnouncementsDir(),
      piperVoicesDir: store.piperVoicesDir || getDefaultPiperVoicesDir(),
      nodes: scopedNodes,
      localDiscoveredNodes:
        session.role === 'admin' || session.allowAllNodes
          ? localDiscovered
          : localDiscovered.filter((n) => allowedSet.has(`local:${n.node}`)),
      announcements: store.announcements,
      schedules: scopedSchedules,
      customTones: store.customTones,
      sync: {
        mode: store.sync.mode,
        primaryPublicUrl: store.sync.primaryPublicUrl,
        sites: filterSitesForSession(session, store.sync.sites),
        satellite:
          session.role === 'admin'
            ? store.sync.satellite
            : {
                ...store.sync.satellite,
                pairingToken: store.sync.satellite.pairingToken ? '••••••••••••••••' : '',
              },
        activityLog: store.sync.activityLog,
      },
      canManageSync: session.role === 'admin',
      canUseCustomNode: session.role === 'admin' || session.allowAllNodes,
      engineStatus,
    };

    res.json(payload);
  });

  app.get('/api/announcements/nodes', (req, res) => {
    const session = requireAnnouncementUser(req, res);
    if (!session) return;

    const { nodes } = buildAllCompositeNodes();
    const requestedKey = typeof req.query.key === 'string' ? req.query.key.trim() : '';
    if (requestedKey && !canSessionAccessCompositeNode(session, requestedKey)) {
      res.status(403).json({
        error: `Forbidden: you do not have permission to access ASL node target "${requestedKey}".`,
      });
      return;
    }

    const scopedNodes = filterNodesForSession(session, nodes);
    res.json({ nodes: scopedNodes });
  });

  // Create Announcement via Piper TTS or Kokoro-82M
  app.post('/api/announcements/tts', async (req, res) => {
    const session = requireAnnouncementUser(req, res);
    if (!session) return;

    const body = req.body as {
      text?: unknown;
      filename?: unknown;
      title?: unknown;
      ttsEngine?: unknown;
      voiceModel?: unknown;
      lengthScale?: unknown;
      length_scale?: unknown;
      kokoroSpeed?: unknown;
      speed?: unknown;
      normalized?: unknown;
      normalizationTarget?: unknown;
      volumeDb?: unknown;
      courtesyTone?: unknown;
      customToneFilename?: unknown;
    };

    const text = typeof body?.text === 'string' ? body.text.trim() : '';
    if (!text || text.length > 4000) {
      res.status(400).json({ error: 'Announcement script text must be between 1 and 4000 characters.' });
      return;
    }

    const ttsEngine: AnnouncementTtsEngine = body?.ttsEngine === 'kokoro' ? 'kokoro' : 'piper';

    const filename = sanitizeAnnouncementFilename(
      typeof body?.filename === 'string' && body.filename.trim() ? body.filename : text.slice(0, 32)
    );
    const title =
      typeof body?.title === 'string' && body.title.trim()
        ? body.title.trim().slice(0, 80)
        : filename.replace(/_/g, ' ');

    let voiceModel: string;
    if (ttsEngine === 'kokoro') {
      const candidate = typeof body?.voiceModel === 'string' ? body.voiceModel.trim() : '';
      voiceModel = SAFE_KOKORO_VOICE_RE.test(candidate) ? candidate : 'af_heart';
    } else {
      const installedVoices = scanInstalledPiperVoices();
      voiceModel =
        typeof body?.voiceModel === 'string' && SAFE_MODEL_NAME_RE.test(body.voiceModel.trim())
          ? body.voiceModel.trim()
          : installedVoices[0]?.modelName || 'en_US-lessac-medium';
    }

    const rawLengthScaleInput = body?.lengthScale ?? body?.length_scale;
    const parsedLengthScale =
      rawLengthScaleInput === undefined || rawLengthScaleInput === null || rawLengthScaleInput === ''
        ? 1.0
        : Number(rawLengthScaleInput);
    if (!Number.isFinite(parsedLengthScale) || parsedLengthScale < 0.5 || parsedLengthScale > 2.0) {
      res.status(400).json({ error: 'length_scale must be a number between 0.50 and 2.00.' });
      return;
    }
    const lengthScale = Math.round(parsedLengthScale * 100) / 100;

    const rawSpeedInput = body?.kokoroSpeed ?? body?.speed;
    const parsedKokoroSpeed =
      rawSpeedInput === undefined || rawSpeedInput === null || rawSpeedInput === ''
        ? 1.0
        : Number(rawSpeedInput);
    if (!Number.isFinite(parsedKokoroSpeed) || parsedKokoroSpeed < 0.5 || parsedKokoroSpeed > 2.0) {
      res.status(400).json({ error: 'Kokoro speed must be a number between 0.50 and 2.00.' });
      return;
    }
    const kokoroSpeed = Math.round(parsedKokoroSpeed * 100) / 100;

    const rawVolumeInput = body?.volumeDb;
    const parsedVolumeDb =
      rawVolumeInput === undefined || rawVolumeInput === null || rawVolumeInput === ''
        ? 0
        : Number(rawVolumeInput);
    if (!Number.isFinite(parsedVolumeDb) || parsedVolumeDb < -18 || parsedVolumeDb > 6) {
      res.status(400).json({ error: 'volumeDb must be a number between -18 and +6 dB.' });
      return;
    }
    const volumeDb = clampVolumeDb(parsedVolumeDb, 0);

    const normalized = body?.normalized !== false;
    const normalizationTarget: NormalizationTarget =
      body?.normalizationTarget === '-3dB' || body?.normalizationTarget === '-6dB'
        ? body.normalizationTarget
        : 'broadcast';
    const courtesyTone: CourtesyToneType =
      body?.courtesyTone === 'soft_two_tone' ||
      body?.courtesyTone === 'repeater_beep' ||
      body?.courtesyTone === 'nws_weather' ||
      body?.courtesyTone === 'custom'
        ? body.courtesyTone
        : 'none';
    const customToneFilename =
      courtesyTone === 'custom' && typeof body?.customToneFilename === 'string'
        ? path.basename(body.customToneFilename.trim())
        : undefined;

    try {
      const processed = await synthesizeTtsAudio({
        text,
        ttsEngine,
        voiceModel,
        outputBaseName: filename,
        normalized,
        normalizationTarget,
        volumeDb,
        courtesyTone,
        customToneFilename,
        lengthScale: ttsEngine === 'piper' ? lengthScale : undefined,
        kokoroSpeed: ttsEngine === 'kokoro' ? kokoroSpeed : undefined,
      });

      const nowIso = new Date().toISOString();
      const existingIdx = store.announcements.findIndex((a) => a.filename === filename);
      const record: AnnouncementAudioItem = {
        id: existingIdx !== -1 ? store.announcements[existingIdx].id : `ann-${crypto.randomBytes(4).toString('hex')}`,
        filename,
        title,
        sourceType: 'tts',
        ttsEngine,
        text,
        voiceModel,
        lengthScale: ttsEngine === 'piper' ? lengthScale : undefined,
        kokoroSpeed: ttsEngine === 'kokoro' ? kokoroSpeed : undefined,
        durationSec: processed.durationSec,
        sizeBytes: processed.sizeBytes,
        createdAt: existingIdx !== -1 ? store.announcements[existingIdx].createdAt : nowIso,
        updatedAt: nowIso,
        createdBy: session.username,
        normalized,
        normalizationTarget,
        volumeDb,
        courtesyTone,
        customToneFilename,
        status: 'active',
        sha256: processed.sha256,
        hasWav: fs.existsSync(processed.wavPath),
        hasUlaw: fs.existsSync(processed.ulawPath),
      };

      if (existingIdx !== -1) store.announcements[existingIdx] = record;
      else store.announcements.unshift(record);
      persistStore();

      res.status(201).json({ announcement: record, engineUsed: processed.engineUsed });
    } catch (err) {
      if (err instanceof TtsSetupRequiredError) {
        res.status(400).json({ error: err.message, setupRequired: true });
        return;
      }
      res.status(500).json({ error: `TTS generation failed: ${(err as Error).message}` });
    }
  });

  const installOfficialVoiceCore = async (
    modelName: string,
    pushLog?: (line: string) => void
  ): Promise<{ ok: boolean; error?: string }> => {
    const entry = PIPER_OFFICIAL_CATALOG.find((v) => v.modelName === modelName);
    if (!entry) {
      return { ok: false, error: `Voice model "${modelName}" is not in the official Piper voice catalog.` };
    }
    const voicesDir = store.piperVoicesDir || getDefaultPiperVoicesDir();
    if (!deps.isLiveMode()) {
      pushLog?.(`[workbench] Simulated Piper voice download: ${entry.modelName}`);
      return { ok: true };
    }
    try {
      ensureDir(voicesDir);
      const onnxTarget = resolveSafeChildPath(voicesDir, `${entry.modelName}.onnx`);
      const jsonTarget = resolveSafeChildPath(voicesDir, `${entry.modelName}.onnx.json`);
      if (!onnxTarget || !jsonTarget) {
        return { ok: false, error: 'Invalid voice model destination path.' };
      }
      if (fs.existsSync(onnxTarget) && fs.existsSync(jsonTarget)) {
        pushLog?.(`Piper voice model ${entry.modelName} is already installed.`);
        return { ok: true };
      }
      const fetchTo = async (urlStr: string, dest: string) => {
        const r = await fetch(urlStr, { redirect: 'follow', signal: AbortSignal.timeout(180_000) });
        if (!r.ok) throw new Error(`HTTP ${r.status} downloading ${path.basename(dest)}`);
        const ab = await r.arrayBuffer();
        const tmp = `${dest}.${Date.now()}.tmp`;
        fs.writeFileSync(tmp, Buffer.from(ab));
        fs.renameSync(tmp, dest);
      };
      pushLog?.(`Downloading Piper voice model ${entry.modelName} (${entry.sizeMb} MB)...`);
      await fetchTo(entry.jsonUrl, jsonTarget);
      await fetchTo(entry.onnxUrl, onnxTarget);
      pushLog?.(`Installed Piper voice model ${entry.modelName} into ${voicesDir}.`);
      return { ok: true };
    } catch (err) {
      return { ok: false, error: (err as Error).message };
    }
  };

  const installPiperEngineCore = async (
    pushLog?: (line: string) => void
  ): Promise<{ ok: boolean; steps: string[]; error?: string }> => {
    const steps: string[] = [];
    const logStep = (msg: string) => {
      steps.push(msg);
      pushLog?.(msg);
    };
    const voicesDir = store.piperVoicesDir || getDefaultPiperVoicesDir();
    const annDir = getAnnouncementsDir();

    if (!deps.isLiveMode()) {
      logStep('Workbench preview synthesis active (no Debian packages required).');
      return { ok: true, steps };
    }

    try {
      ensureDir(annDir);
      ensureDir(voicesDir);
      try {
        fs.chmodSync(annDir, 0o755);
      } catch {
        // Non-fatal
      }

      // Step 1: Ensure sox, ffmpeg, espeak-ng are available
      const needApt: string[] = [];
      if (!(await findBinary(['/usr/bin/sox', 'sox']))) needApt.push('sox');
      if (!(await findBinary(['/usr/bin/ffmpeg', 'ffmpeg']))) needApt.push('ffmpeg');
      if (!(await findBinary(['/usr/bin/espeak-ng', 'espeak-ng']))) needApt.push('espeak-ng');
      if (needApt.length > 0) {
        logStep(`Installing Debian audio packages: ${needApt.join(', ')}...`);
        await execFileAsync('apt-get', ['update', '-qq'], {
          timeout: 90_000,
          env: { ...process.env, DEBIAN_FRONTEND: 'noninteractive' },
        }).catch(() => {});
        await execFileAsync('apt-get', ['install', '-y', '-qq', ...needApt], {
          timeout: 180_000,
          env: { ...process.env, DEBIAN_FRONTEND: 'noninteractive' },
        });
        logStep(`Installed ${needApt.join(', ')}.`);
      }

      // Step 2: Install Piper binary if not already present
      let piper = await detectPiperRuntime();
      if (piper.method === 'none') {
        const archMap: Record<string, string> = {
          x64: 'x86_64',
          arm64: 'aarch64',
          arm: 'armv7l',
        };
        const piperArch = archMap[process.arch];

        if (piperArch) {
          const releaseUrl = `https://github.com/rhasspy/piper/releases/download/2023.11.14-2/piper_linux_${piperArch}.tar.gz`;
          const tmpTar = path.join('/tmp', `piper_${piperArch}_${Date.now()}.tar.gz`);
          try {
            logStep(`Downloading official Piper TTS binary (${piperArch})...`);
            const dl = await fetch(releaseUrl, {
              redirect: 'follow',
              signal: AbortSignal.timeout(180_000),
            });
            if (!dl.ok) {
              throw new Error(`HTTP ${dl.status} downloading Piper release tarball`);
            }
            const buf = Buffer.from(await dl.arrayBuffer());
            if (buf.byteLength < 1024 * 100) {
              throw new Error('Downloaded Piper archive was unexpectedly small.');
            }
            fs.writeFileSync(tmpTar, buf);
            ensureDir('/opt');
            await execFileAsync('tar', ['-xzf', tmpTar, '-C', '/opt'], { timeout: 60_000 });
            if (fs.existsSync('/opt/piper/piper')) {
              fs.chmodSync('/opt/piper/piper', 0o755);
              const wrapper = `#!/usr/bin/env bash\nexport LD_LIBRARY_PATH="/opt/piper:\${LD_LIBRARY_PATH:-}"\nexec /opt/piper/piper "$@"\n`;
              fs.writeFileSync('/usr/local/bin/piper', wrapper, { mode: 0o755 });
              logStep('Installed Piper TTS into /opt/piper/piper and /usr/local/bin/piper.');
            }
          } catch (tarErr) {
            logStep(`Official Piper tarball install failed (${(tarErr as Error).message}); trying Python venv fallback...`);
            await execFileAsync('apt-get', ['install', '-y', '-qq', 'python3-venv', 'python3-pip'], {
              timeout: 120_000,
              env: { ...process.env, DEBIAN_FRONTEND: 'noninteractive' },
            }).catch(() => {});
            ensureDir('/opt/piper');
            await execFileAsync('python3', ['-m', 'venv', '/opt/piper/venv'], { timeout: 60_000 });
            await execFileAsync('/opt/piper/venv/bin/pip', ['install', '--no-cache-dir', 'piper-tts'], {
              timeout: 240_000,
            });
            if (fs.existsSync('/opt/piper/venv/bin/piper')) {
              const wrapper = `#!/usr/bin/env bash\nexec /opt/piper/venv/bin/piper "$@"\n`;
              fs.writeFileSync('/usr/local/bin/piper', wrapper, { mode: 0o755 });
              logStep('Installed piper-tts into /opt/piper/venv/bin/piper.');
            }
          } finally {
            try {
              if (fs.existsSync(tmpTar)) fs.unlinkSync(tmpTar);
            } catch {
              // Ignore
            }
          }
        }
        piper = await detectPiperRuntime();
      } else {
        logStep(`Piper TTS already installed at ${piper.commandPath}.`);
      }

      // Step 3: Download default en_US-lessac-medium voice if no voice models are installed yet
      if (scanInstalledPiperVoices().length === 0) {
        await installOfficialVoiceCore('en_US-lessac-medium', logStep);
      }

      const status = await probeTtsEngineStatus();
      return { ok: status.readyForLiveTts, steps };
    } catch (err) {
      return { ok: false, steps, error: (err as Error).message };
    }
  };

  // Admin-only 1-Click Piper TTS Engine + Audio Tools + Default Voice Installer (Live Debian 13)
  app.post('/api/announcements/tts/install-engine', async (req, res) => {
    const admin = requireAdmin(req, res);
    if (!admin) return;

    if (!deps.isLiveMode()) {
      const engineStatus = await probeTtsEngineStatus();
      res.json({
        ok: true,
        message: 'Workbench sandbox mode already includes interactive TTS audio synthesis.',
        steps: ['Workbench preview synthesis active (no Debian packages required).'],
        engineStatus,
      });
      return;
    }

    const result = await installPiperEngineCore();
    const engineStatus = await probeTtsEngineStatus();
    if (!result.ok && result.error) {
      res.status(500).json({
        ok: false,
        error: `Piper TTS installation failed: ${result.error}`,
        steps: result.steps,
        engineStatus,
      });
      return;
    }

    deps.appendConsoleLog(
      'dvswitch-webgui.service',
      'INFO',
      `Admin "${admin.username}" ran Piper TTS Engine installer (${engineStatus.piperInstalled ? engineStatus.piperPath : 'espeak-ng fallback'}, ${engineStatus.installedVoicesCount} voice(s)).`
    );
    res.json({
      ok: engineStatus.readyForLiveTts,
      message: engineStatus.piperInstalled
        ? `Piper TTS is ready (${engineStatus.installedVoicesCount} voice model(s) installed).`
        : 'Audio packages installed; espeak-ng fallback is active.',
      steps: result.steps,
      engineStatus,
    });
  });

  const streamUrlToFile = async (
    url: string,
    destPath: string,
    minBytes: number,
    maxBytes: number,
    timeoutMs: number
  ): Promise<number> => {
    const tmpPath = `${destPath}.${process.pid}.${Date.now()}.tmp`;
    let writtenBytes = 0;
    try {
      const resp = await fetch(url, {
        redirect: 'follow',
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!resp.ok || !resp.body) {
        throw new Error(`HTTP ${resp.status} downloading ${path.basename(destPath)}`);
      }
      const limiter = new Transform({
        transform(chunk: Buffer, _enc, cb) {
          writtenBytes += chunk.length;
          if (writtenBytes > maxBytes) {
            cb(new Error(`Download exceeded maximum allowed size (${Math.round(maxBytes / (1024 * 1024))} MB).`));
            return;
          }
          cb(null, chunk);
        },
      });
      await pipeline(
        Readable.fromWeb(resp.body as unknown as Parameters<typeof Readable.fromWeb>[0]),
        limiter,
        fs.createWriteStream(tmpPath, { mode: 0o644 })
      );
      if (writtenBytes < minBytes) {
        throw new Error(`Downloaded file ${path.basename(destPath)} was unexpectedly small (${writtenBytes} bytes).`);
      }
      fs.renameSync(tmpPath, destPath);
      return writtenBytes;
    } catch (err) {
      try {
        if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
      } catch {
        // Ignore cleanup failure
      }
      throw err;
    }
  };

  const installKokoroEngineCore = async (
    pushLog?: (line: string) => void
  ): Promise<{ ok: boolean; steps: string[]; error?: string; unsupportedCpu?: boolean }> => {
    const steps: string[] = [];
    const logStep = (msg: string) => {
      steps.push(msg);
      pushLog?.(msg);
    };
    const kokoroDir = getDefaultKokoroDir();
    const annDir = getAnnouncementsDir();

    if (!deps.isLiveMode()) {
      logStep('Workbench preview mode already includes Kokoro-82M preview synthesis.');
      return { ok: true, steps };
    }

    try {
      cachedKokoroPython = null;

      // Step 0: Run lscpu preflight check before downloading models or installing Python packages
      logStep('Running lscpu CPU compatibility check...');
      const cpuCheck = await checkKokoroCpuSupport({ bypassCache: true });
      const cpuDesc = cpuCheck.modelName
        ? `${cpuCheck.modelName} — ${cpuCheck.flagsText}`
        : cpuCheck.flagsText;
      logStep(`Detected CPU (${cpuCheck.source}): ${cpuDesc}`);
      if (!cpuCheck.supported) {
        const msg =
          cpuCheck.warning ||
          'This CPU does not support the instruction set required by Kokoro-82M (onnxruntime). Use Piper TTS instead.';
        logStep(`Preflight check stopped installation: ${msg}`);
        return { ok: false, steps, error: msg, unsupportedCpu: true };
      }

      ensureDir(annDir);
      ensureDir(kokoroDir);

      // Step 1: Ensure Debian audio, native Kokoro/ONNX shared libraries, and Python venv tools are installed
      const needApt: string[] = [];
      if (!(await findBinary(['/usr/bin/sox', 'sox']))) needApt.push('sox');
      if (!(await findBinary(['/usr/bin/ffmpeg', 'ffmpeg']))) needApt.push('ffmpeg');
      if (!(await findBinary(['/usr/bin/python3', 'python3']))) needApt.push('python3');
      needApt.push('python3-venv', 'python3-pip', 'espeak-ng', 'libsndfile1', 'libgomp1');
      logStep(`Ensuring system prerequisites (${needApt.join(', ')})...`);
      await execFileAsync('apt-get', ['update', '-qq'], {
        timeout: 90_000,
        env: { ...process.env, DEBIAN_FRONTEND: 'noninteractive' },
      }).catch(() => {});
      await execFileAsync('apt-get', ['install', '-y', '-qq', ...needApt], {
        timeout: 180_000,
        env: { ...process.env, DEBIAN_FRONTEND: 'noninteractive' },
      });

      // Step 2: Create isolated Python venv in /opt/kokoro/venv & install kokoro-onnx
      const venvDir = path.join(kokoroDir, 'venv');
      const venvPy = path.join(venvDir, 'bin', 'python3');
      const venvPip = path.join(venvDir, 'bin', 'pip');
      if (!fs.existsSync(venvPy)) {
        logStep(`Creating isolated Python virtual environment in ${venvDir}...`);
        await execFileAsync('python3', ['-m', 'venv', venvDir], { timeout: 90_000 });
      }

      let hasKokoroPkg = false;
      try {
        await execFileAsync(venvPy, ['-c', 'from kokoro_onnx import Kokoro; import numpy'], {
          timeout: 25_000,
        });
        hasKokoroPkg = true;
      } catch {
        hasKokoroPkg = false;
      }
      if (!hasKokoroPkg) {
        logStep('Installing kokoro-onnx, onnxruntime & numpy into /opt/kokoro/venv (this may take 1–2 minutes)...');
        await execFileAsync(
          venvPip,
          ['install', '--upgrade', '--no-cache-dir', 'pip', 'setuptools', 'wheel'],
          { timeout: 120_000 }
        ).catch(() => {});
        await execFileAsync(
          venvPip,
          ['install', '--no-cache-dir', '--upgrade', 'kokoro-onnx', 'onnxruntime', 'numpy'],
          { timeout: 420_000 }
        );
        logStep('Installed kokoro-onnx runtime.');
      } else {
        logStep('kokoro-onnx Python runtime already installed and verified.');
      }

      // Step 2b: Verify Python runtime imports cleanly; auto-fallback to onnxruntime==1.20.1 on SIGILL / compatibility issues
      let verifiedOk = false;
      try {
        await execFileAsync(venvPy, ['-c', 'from kokoro_onnx import Kokoro; import numpy'], {
          timeout: 30_000,
        });
        cachedKokoroPython = { path: venvPy, verifiedAt: Date.now() };
        logStep('Verified kokoro_onnx Python runtime import.');
        verifiedOk = true;
      } catch {
        const firstDiag = await diagnoseKokoroPython(venvPy);
        logStep(`Initial runtime check failed: ${firstDiag.detail || 'Unknown error'}`);

        // onnxruntime >= 1.21 triggers SIGILL on older ARM64 cores (e.g. Raspberry Pi 4) and some baseline x86-64 CPUs;
        // try pinning onnxruntime==1.20.1 (Python 3.13 compatible) automatically before failing.
        if (
          firstDiag.failedModule === 'onnxruntime' ||
          firstDiag.failedModule === 'kokoro_onnx' ||
          firstDiag.signal === 'SIGILL'
        ) {
          logStep('Attempting compatibility fallback: installing onnxruntime==1.20.1...');
          try {
            await execFileAsync(
              venvPip,
              ['install', '--no-cache-dir', '--force-reinstall', '--no-deps', 'onnxruntime==1.20.1'],
              { timeout: 300_000 }
            );
            await execFileAsync(venvPy, ['-c', 'from kokoro_onnx import Kokoro; import numpy'], {
              timeout: 30_000,
            });
            cachedKokoroPython = { path: venvPy, verifiedAt: Date.now() };
            logStep('Verified kokoro_onnx runtime with onnxruntime==1.20.1 compatibility build.');
            verifiedOk = true;
          } catch {
            const fallbackDiag = await diagnoseKokoroPython(venvPy);
            const finalReason = fallbackDiag.detail || firstDiag.detail || 'Runtime check failed.';
            logStep(`Compatibility fallback also failed: ${finalReason}`);
            return {
              ok: false,
              steps,
              error: finalReason,
            };
          }
        } else {
          const finalReason = firstDiag.detail || 'Runtime check failed.';
          return {
            ok: false,
            steps,
            error: finalReason,
          };
        }
      }
      if (!verifiedOk) {
        return { ok: false, steps, error: 'kokoro_onnx runtime verification failed.' };
      }

      // Step 3: Download Kokoro-82M v1.0 ONNX model (~310 MB) & voices pack (~27 MB)
      const modelPath = path.join(kokoroDir, 'kokoro-v1.0.onnx');
      const voicesPath = path.join(kokoroDir, 'voices-v1.0.bin');

      if (!fs.existsSync(voicesPath) || fs.statSync(voicesPath).size < 1024 * 1024) {
        logStep('Downloading Kokoro-82M v1.0 voice pack (voices-v1.0.bin, ~27 MB)...');
        const bytes = await streamUrlToFile(
          KOKORO_VOICES_URL,
          voicesPath,
          1024 * 1024,
          120 * 1024 * 1024,
          300_000
        );
        logStep(`Downloaded voices-v1.0.bin (${(bytes / (1024 * 1024)).toFixed(1)} MB).`);
      } else {
        logStep('voices-v1.0.bin already present.');
      }

      if (!fs.existsSync(modelPath) || fs.statSync(modelPath).size < 20 * 1024 * 1024) {
        logStep('Downloading Kokoro-82M v1.0 ONNX model (kokoro-v1.0.onnx, ~310 MB)...');
        const bytes = await streamUrlToFile(
          KOKORO_MODEL_URL,
          modelPath,
          20 * 1024 * 1024,
          500 * 1024 * 1024,
          600_000
        );
        logStep(`Downloaded kokoro-v1.0.onnx (${(bytes / (1024 * 1024)).toFixed(1)} MB).`);
      } else {
        logStep('kokoro-v1.0.onnx already present.');
      }

      // Step 4: Write runner script
      ensureKokoroSynthScript(kokoroDir);
      logStep(`Wrote Kokoro-82M runner script to ${path.join(kokoroDir, 'synthesize_kokoro.py')}.`);

      const status = await probeTtsEngineStatus();
      if (!status.kokoroReady) {
        const diag =
          status.kokoroRuntimeError ||
          (!status.kokoroModelPath
            ? 'kokoro-v1.0.onnx is missing or incomplete.'
            : !status.kokoroVoicesPath
            ? 'voices-v1.0.bin is missing or incomplete.'
            : 'Runtime check did not pass.');
        logStep(`Final readiness check failed: ${diag}`);
        return { ok: false, steps, error: diag };
      }
      return { ok: true, steps };
    } catch (err) {
      return { ok: false, steps, error: (err as Error).message };
    }
  };

  // Admin-only 1-Click Kokoro-82M Runtime + Model Installer (Live Debian 13)
  app.post('/api/announcements/tts/install-kokoro', async (req, res) => {
    const admin = requireAdmin(req, res);
    if (!admin) return;

    if (!deps.isLiveMode()) {
      const engineStatus = await probeTtsEngineStatus();
      res.json({
        ok: true,
        message: 'Workbench sandbox mode already includes interactive Kokoro-82M preview synthesis.',
        steps: ['Workbench preview synthesis active (no Debian packages required).'],
        engineStatus,
      });
      return;
    }

    const result = await installKokoroEngineCore();
    const engineStatus = await probeTtsEngineStatus();
    if (!result.ok) {
      res.status(result.unsupportedCpu ? 400 : 500).json({
        ok: false,
        error: result.unsupportedCpu
          ? result.error || 'CPU is not supported by Kokoro-82M. Use Piper TTS instead.'
          : `Kokoro-82M installation failed: ${result.error || 'Runtime check did not pass.'}`,
        steps: result.steps,
        engineStatus,
      });
      return;
    }

    deps.appendConsoleLog(
      'dvswitch-webgui.service',
      'INFO',
      `Admin "${admin.username}" installed Kokoro-82M TTS runtime & models in ${engineStatus.kokoroDir}.`
    );
    res.json({
      ok: engineStatus.kokoroReady,
      message: `Kokoro-82M is ready in ${engineStatus.kokoroDir} (${KOKORO_VOICE_CATALOG.length} voices available).`,
      steps: result.steps,
      engineStatus,
    });
  });

  app.get('/api/announcements/kokoro/voices', (req, res) => {
    const session = requireAnnouncementUser(req, res);
    if (!session) return;
    res.json({ voices: KOKORO_VOICE_CATALOG });
  });

  // Upload Custom Audio (.wav / .mp3 base64 payload)
  app.post('/api/announcements/upload', async (req, res) => {
    const session = requireAnnouncementUser(req, res);
    if (!session) return;

    const body = req.body as {
      filename?: unknown;
      originalName?: unknown;
      title?: unknown;
      dataBase64?: unknown;
      normalized?: unknown;
      normalizationTarget?: unknown;
      volumeDb?: unknown;
      courtesyTone?: unknown;
      customToneFilename?: unknown;
    };

    const rawBase64 = typeof body?.dataBase64 === 'string' ? body.dataBase64.trim() : '';
    const originalName = typeof body?.originalName === 'string' ? body.originalName.trim() : 'upload.wav';
    const extMatch = originalName.toLowerCase().match(/\.(wav|mp3)$/);
    if (!extMatch) {
      res.status(400).json({ error: 'Only .wav and .mp3 audio files are supported.' });
      return;
    }

    const stripped = rawBase64.replace(/^data:[^;]+;base64,/, '');
    const buffer = Buffer.from(stripped, 'base64');
    if (buffer.length === 0 || buffer.length > MAX_UPLOAD_BYTES) {
      res.status(400).json({ error: 'Audio file must be non-empty and under 15 MB.' });
      return;
    }

    const filename = sanitizeAnnouncementFilename(
      typeof body?.filename === 'string' && body.filename.trim() ? body.filename : originalName
    );
    const title =
      typeof body?.title === 'string' && body.title.trim()
        ? body.title.trim().slice(0, 80)
        : filename.replace(/_/g, ' ');
    const rawUploadVol = body?.volumeDb;
    const parsedUploadVol =
      rawUploadVol === undefined || rawUploadVol === null || rawUploadVol === ''
        ? 0
        : Number(rawUploadVol);
    if (!Number.isFinite(parsedUploadVol) || parsedUploadVol < -18 || parsedUploadVol > 6) {
      res.status(400).json({ error: 'volumeDb must be a number between -18 and +6 dB.' });
      return;
    }
    const volumeDb = clampVolumeDb(parsedUploadVol, 0);
    const normalized = body?.normalized !== false;
    const normalizationTarget: NormalizationTarget =
      body?.normalizationTarget === '-3dB' || body?.normalizationTarget === '-6dB'
        ? body.normalizationTarget
        : 'broadcast';
    const courtesyTone: CourtesyToneType =
      body?.courtesyTone === 'soft_two_tone' ||
      body?.courtesyTone === 'repeater_beep' ||
      body?.courtesyTone === 'nws_weather' ||
      body?.courtesyTone === 'custom'
        ? body.courtesyTone
        : 'none';
    const customToneFilename =
      courtesyTone === 'custom' && typeof body?.customToneFilename === 'string'
        ? path.basename(body.customToneFilename.trim())
        : undefined;

    const annDir = getAnnouncementsDir();
    ensureDir(annDir);
    const tmpUploadPath = path.join(annDir, `.tmp_upload_${filename}_${Date.now()}.${extMatch[1]}`);

    try {
      fs.writeFileSync(tmpUploadPath, buffer);
      const processed = await processRawAudioToAsterisk({
        inputFilePath: tmpUploadPath,
        fallbackText: title,
        outputBaseName: filename,
        normalized,
        normalizationTarget,
        volumeDb,
        courtesyTone,
        customToneFilename,
      });

      const nowIso = new Date().toISOString();
      const existingIdx = store.announcements.findIndex((a) => a.filename === filename);
      const record: AnnouncementAudioItem = {
        id: existingIdx !== -1 ? store.announcements[existingIdx].id : `ann-${crypto.randomBytes(4).toString('hex')}`,
        filename,
        title,
        sourceType: 'upload',
        durationSec: processed.durationSec,
        sizeBytes: processed.sizeBytes,
        createdAt: existingIdx !== -1 ? store.announcements[existingIdx].createdAt : nowIso,
        updatedAt: nowIso,
        createdBy: session.username,
        normalized,
        normalizationTarget,
        volumeDb,
        courtesyTone,
        customToneFilename,
        status: 'active',
        sha256: processed.sha256,
        hasWav: fs.existsSync(processed.wavPath),
        hasUlaw: fs.existsSync(processed.ulawPath),
      };

      if (existingIdx !== -1) store.announcements[existingIdx] = record;
      else store.announcements.unshift(record);
      persistStore();

      res.status(201).json({ announcement: record });
    } catch (err) {
      res.status(500).json({ error: `Audio upload processing failed: ${(err as Error).message}` });
    } finally {
      try {
        if (fs.existsSync(tmpUploadPath)) fs.unlinkSync(tmpUploadPath);
      } catch {
        // Ignore cleanup failure
      }
    }
  });

  // Upload Custom Courtesy Tone (.wav / .mp3)
  app.post('/api/announcements/custom-tones', (req, res) => {
    const session = requireAnnouncementUser(req, res);
    if (!session) return;

    const body = req.body as { originalName?: unknown; dataBase64?: unknown };
    const originalName = typeof body?.originalName === 'string' ? body.originalName.trim() : '';
    const extMatch = originalName.toLowerCase().match(/\.(wav|mp3)$/);
    if (!extMatch) {
      res.status(400).json({ error: 'Custom tone must be a .wav or .mp3 file.' });
      return;
    }
    const stripped = (typeof body?.dataBase64 === 'string' ? body.dataBase64 : '').replace(
      /^data:[^;]+;base64,/,
      ''
    );
    const buf = Buffer.from(stripped, 'base64');
    if (buf.length === 0 || buf.length > 2 * 1024 * 1024) {
      res.status(400).json({ error: 'Custom tone file must be non-empty and under 2 MB.' });
      return;
    }

    const baseName = sanitizeAnnouncementFilename(originalName);
    const finalName = `${baseName}.${extMatch[1]}`;
    const tonesDir = getCustomTonesDir();
    ensureDir(tonesDir);
    const targetPath = resolveSafeChildPath(tonesDir, finalName);
    if (!targetPath) {
      res.status(400).json({ error: 'Invalid custom tone filename.' });
      return;
    }
    fs.writeFileSync(targetPath, buf);
    if (!store.customTones.includes(finalName)) {
      store.customTones.push(finalName);
      persistStore();
    }
    res.status(201).json({ filename: finalName, customTones: store.customTones });
  });

  // Stream saved audio .wav for browser preview
  app.get('/api/announcements/audio/:filename', (req, res) => {
    const session = requireAnnouncementUser(req, res);
    if (!session) return;

    const raw = String(req.params.filename ?? '').trim().replace(/\.wav$/i, '');
    if (!SAFE_FILENAME_RE.test(raw)) {
      res.status(400).json({ error: 'Invalid audio filename.' });
      return;
    }
    const wavPath = resolveSafeChildPath(getAnnouncementsDir(), `${raw}.wav`);
    if (!wavPath || !fs.existsSync(wavPath)) {
      res.status(404).json({ error: 'Audio file not found.' });
      return;
    }
    res.setHeader('Content-Type', 'audio/wav');
    res.sendFile(wavPath);
  });

  // Toggle announcement Active / Disabled
  app.put('/api/announcements/:id', (req, res) => {
    const session = requireAnnouncementUser(req, res);
    if (!session) return;

    const id = String(req.params.id ?? '').trim();
    const item = store.announcements.find((a) => a.id === id);
    if (!item) {
      res.status(404).json({ error: 'Announcement not found.' });
      return;
    }
    const body = req.body as { status?: unknown; title?: unknown };
    if (body?.status === 'active' || body?.status === 'disabled') {
      item.status = body.status;
    }
    if (typeof body?.title === 'string' && body.title.trim()) {
      item.title = body.title.trim().slice(0, 80);
    }
    item.updatedAt = new Date().toISOString();
    persistStore();
    res.json({ announcement: item });
  });

  // Adjust output volume/gain (dB) on an existing announcement in the library
  app.post('/api/announcements/:id/volume', async (req, res) => {
    const session = requireAnnouncementUser(req, res);
    if (!session) return;

    const id = String(req.params.id ?? '').trim();
    const item = store.announcements.find((a) => a.id === id);
    if (!item) {
      res.status(404).json({ error: 'Announcement not found.' });
      return;
    }

    const rawVol = (req.body as { volumeDb?: unknown })?.volumeDb;
    const parsedVol =
      rawVol === undefined || rawVol === null || rawVol === '' ? Number.NaN : Number(rawVol);
    if (!Number.isFinite(parsedVol) || parsedVol < -18 || parsedVol > 6) {
      res.status(400).json({ error: 'volumeDb must be a number between -18 and +6 dB.' });
      return;
    }
    const nextVolumeDb = clampVolumeDb(parsedVol, 0);
    const prevVolumeDb = clampVolumeDb(item.volumeDb, 0);

    try {
      if (item.sourceType === 'tts' && item.text && item.text.trim()) {
        // Re-synthesize TTS cleanly from source text so there is zero cumulative quality degradation
        const processed = await synthesizeTtsAudio({
          text: item.text,
          ttsEngine: item.ttsEngine,
          voiceModel: item.voiceModel || (item.ttsEngine === 'kokoro' ? 'af_heart' : 'en_US-lessac-medium'),
          outputBaseName: item.filename,
          normalized: item.normalized,
          normalizationTarget: item.normalizationTarget,
          volumeDb: nextVolumeDb,
          courtesyTone: item.courtesyTone,
          customToneFilename: item.customToneFilename,
          lengthScale: item.lengthScale,
          kokoroSpeed: item.kokoroSpeed,
        });
        item.volumeDb = nextVolumeDb;
        item.durationSec = processed.durationSec;
        item.sizeBytes = processed.sizeBytes;
        item.sha256 = processed.sha256;
        item.hasWav = fs.existsSync(processed.wavPath);
        item.hasUlaw = fs.existsSync(processed.ulawPath);
        item.updatedAt = new Date().toISOString();
        persistStore();
        res.json({ announcement: item });
        return;
      }

      // Uploaded audio (or TTS without saved text): apply relative gain delta cleanly to existing WAV and re-encode u-law
      const annDir = getAnnouncementsDir();
      const wavPath = resolveSafeChildPath(annDir, `${item.filename}.wav`);
      const ulawPath = resolveSafeChildPath(annDir, `${item.filename}.ulaw`);
      if (!wavPath || !ulawPath || !fs.existsSync(wavPath)) {
        res.status(404).json({ error: 'Audio WAV file not found on disk.' });
        return;
      }

      const deltaDb = Math.round(Math.max(-24, Math.min(24, nextVolumeDb - prevVolumeDb)) * 2) / 2;
      if (Math.abs(deltaDb) >= 0.05) {
        const tmpIn = path.join(annDir, `.tmp_vol_in_${item.filename}_${Date.now()}.wav`);
        try {
          fs.copyFileSync(wavPath, tmpIn);
          const processed = await processRawAudioToAsterisk({
            inputFilePath: tmpIn,
            fallbackText: item.title,
            outputBaseName: item.filename,
            normalized: false,
            normalizationTarget: item.normalizationTarget,
            volumeDb: Math.max(-18, Math.min(6, deltaDb)),
            courtesyTone: 'none',
          });
          // If delta exceeded single-pass clamp (e.g. -18 -> +6 = +24 dB), apply remaining delta cleanly
          const remainder = deltaDb - Math.max(-18, Math.min(6, deltaDb));
          let finalProcessed = processed;
          if (Math.abs(remainder) >= 0.05) {
            fs.copyFileSync(wavPath, tmpIn);
            finalProcessed = await processRawAudioToAsterisk({
              inputFilePath: tmpIn,
              fallbackText: item.title,
              outputBaseName: item.filename,
              normalized: false,
              normalizationTarget: item.normalizationTarget,
              volumeDb: clampVolumeDb(remainder, 0),
              courtesyTone: 'none',
            });
          }
          item.durationSec = finalProcessed.durationSec;
          item.sizeBytes = finalProcessed.sizeBytes;
          item.sha256 = finalProcessed.sha256;
          item.hasWav = fs.existsSync(finalProcessed.wavPath);
          item.hasUlaw = fs.existsSync(finalProcessed.ulawPath);
        } finally {
          try {
            if (fs.existsSync(tmpIn)) fs.unlinkSync(tmpIn);
          } catch {
            // Ignore cleanup failure
          }
        }
      }

      item.volumeDb = nextVolumeDb;
      item.updatedAt = new Date().toISOString();
      persistStore();
      res.json({ announcement: item });
    } catch (err) {
      res.status(500).json({ error: `Failed to adjust announcement volume: ${(err as Error).message}` });
    }
  });

  // Delete announcement & any linked schedules
  app.delete('/api/announcements/:id', async (req, res) => {
    const session = requireAnnouncementUser(req, res);
    if (!session) return;

    const id = String(req.params.id ?? '').trim();
    const idx = store.announcements.findIndex((a) => a.id === id);
    if (idx === -1) {
      res.status(404).json({ error: 'Announcement not found.' });
      return;
    }

    const [removed] = store.announcements.splice(idx, 1);
    const annDir = getAnnouncementsDir();
    for (const ext of ['.wav', '.ulaw']) {
      const p = resolveSafeChildPath(annDir, `${removed.filename}${ext}`);
      if (p && fs.existsSync(p)) {
        try {
          fs.unlinkSync(p);
        } catch {
          // Ignore
        }
      }
    }

    const removedSchedules = store.schedules.filter((s) => s.audioId === removed.id).length;
    store.schedules = store.schedules.filter((s) => s.audioId !== removed.id);
    persistStore();
    await syncLocalCrontabForSchedules(store.schedules, 'local');

    res.json({ ok: true, deleted: removed.filename, removedSchedules });
  });

  // Multi-Node / Multi-Site Instant Broadcast ("Play Now")
  app.post('/api/announcements/play', async (req, res) => {
    const session = requireAnnouncementUser(req, res);
    if (!session) return;

    const body = req.body as {
      audioId?: unknown;
      audioFilename?: unknown;
      targetNodes?: unknown;
      customLocalNode?: unknown;
      playbackMode?: unknown;
    };

    const audio =
      (typeof body?.audioId === 'string' &&
        store.announcements.find((a) => a.id === body.audioId)) ||
      (typeof body?.audioFilename === 'string' &&
        store.announcements.find((a) => a.filename === body.audioFilename));

    if (!audio) {
      res.status(404).json({ error: 'Selected announcement audio was not found.' });
      return;
    }
    if (audio.status === 'disabled') {
      res.status(400).json({ error: 'This announcement is currently disabled. Enable it before playing.' });
      return;
    }

    const playbackMode: AnnouncementPlaybackMode =
      body?.playbackMode === 'playback' ? 'playback' : 'localplay';

    const targets = sanitizeAllowedNodes(body?.targetNodes);
    const customLocal =
      typeof body?.customLocalNode === 'string'
        ? body.customLocalNode.replace(/\D/g, '').trim()
        : '';

    if (customLocal) {
      if (session.role !== 'admin' && !session.allowAllNodes) {
        res.status(403).json({
          error: 'Forbidden: custom local node entry is restricted to Admins or users with All Nodes access.',
        });
        return;
      }
      if (SAFE_NODE_RE.test(customLocal)) {
        const key = `local:${customLocal}`;
        if (!targets.includes(key)) targets.push(key);
      }
    }

    if (targets.length === 0) {
      res.status(400).json({ error: 'Select at least one target ASL node.' });
      return;
    }

    // Strict per-node RBAC check on EVERY composite key
    for (const key of targets) {
      if (!canSessionAccessCompositeNode(session, key)) {
        res.status(403).json({
          error: `Forbidden: you are not authorized to broadcast to node target "${key}".`,
        });
        return;
      }
    }

    const result: AnnouncementPlaybackResult = {
      ok: true,
      audioFilename: audio.filename,
      playbackMode,
      executedLocal: [],
      queuedRemote: [],
      errors: [],
    };

    for (const key of targets) {
      const m = key.match(COMPOSITE_NODE_RE);
      if (!m) continue;
      const [, siteId, nodeNum] = m;

      if (siteId === 'local') {
        try {
          const execRes = await executeLocalAsteriskPlayback(nodeNum, audio.filename, playbackMode);
          result.executedLocal.push({
            key,
            node: nodeNum,
            command: execRes.command,
            output: execRes.output,
          });
        } catch (err) {
          result.errors.push(`${key}: ${(err as Error).message}`);
        }
      } else {
        const site = store.sync.sites.find((s) => s.siteId === siteId);
        if (!site) {
          result.errors.push(`${key}: Remote site "${siteId}" is not registered.`);
          continue;
        }
        const cmd: PendingRemoteCommand = {
          id: `cmd-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`,
          siteId: site.siteId,
          nodeNumber: nodeNum,
          audioFilename: audio.filename,
          playbackMode,
          createdAt: new Date().toISOString(),
          requestedBy: session.username,
        };
        store.pendingCommands.push(cmd);
        site.pendingCommandsCount = store.pendingCommands.filter((c) => c.siteId === site.siteId).length;
        appendSyncLog(
          'INFO',
          `Queued Play Now (${playbackMode}) "${audio.filename}" for ${site.siteName} (${site.siteId}:${nodeNum}) by ${session.username}`
        );
        result.queuedRemote.push({
          key,
          siteId: site.siteId,
          siteName: site.siteName,
          node: nodeNum,
          commandId: cmd.id,
        });
      }
    }

    if (result.errors.length > 0 && result.executedLocal.length === 0 && result.queuedRemote.length === 0) {
      result.ok = false;
    }
    persistStore({ triggerAutoBackup: false });
    res.json(result);
  });

  // ==========================================================================
  // 4. Scheduled Playback & Expiration Endpoints
  // ==========================================================================

  app.post('/api/announcements/schedules', async (req, res) => {
    const session = requireAnnouncementUser(req, res);
    if (!session) return;

    const body = req.body as Partial<AnnouncementSchedule>;
    const audio = store.announcements.find((a) => a.id === body?.audioId);
    if (!audio) {
      res.status(400).json({ error: 'Select a valid saved announcement audio file.' });
      return;
    }

    const targetNodes = sanitizeAllowedNodes(body?.targetNodes);
    if (targetNodes.length === 0) {
      res.status(400).json({ error: 'Select at least one target ASL node.' });
      return;
    }

    for (const key of targetNodes) {
      if (!canSessionAccessCompositeNode(session, key)) {
        res.status(403).json({
          error: `Forbidden: you are not authorized to schedule announcements on "${key}".`,
        });
        return;
      }
    }

    const scheduleType = body?.scheduleType === 'onetime' ? 'onetime' : 'recurring';
    const daysOfWeek = Array.isArray(body?.daysOfWeek)
      ? Array.from(new Set(body.daysOfWeek.filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))).sort(
          (a, b) => a - b
        )
      : [0, 1, 2, 3, 4, 5, 6];

    const rawCronMin = body?.cronMinute !== undefined ? body.cronMinute : body?.minute ?? '0';
    const rawCronHr = body?.cronHour !== undefined ? body.cronHour : body?.hour ?? '12';
    const rawCronDom = body?.cronDayOfMonth !== undefined && String(body.cronDayOfMonth).trim() ? body.cronDayOfMonth : '*';
    const rawCronMon = body?.cronMonth !== undefined && String(body.cronMonth).trim() ? body.cronMonth : '*';

    const minVal = validateCronField(rawCronMin, 0, 59);
    if (scheduleType === 'recurring' && !minVal.ok) {
      res.status(400).json({ error: `Minute field: ${minVal.error}` });
      return;
    }
    const hrVal = validateCronField(rawCronHr, 0, 23);
    if (scheduleType === 'recurring' && !hrVal.ok) {
      res.status(400).json({ error: `Hour field: ${hrVal.error}` });
      return;
    }
    const domVal = validateCronField(rawCronDom, 1, 31);
    if (scheduleType === 'recurring' && !domVal.ok) {
      res.status(400).json({ error: `Day of Month field: ${domVal.error}` });
      return;
    }
    const monVal = validateCronField(rawCronMon, 1, 12);
    if (scheduleType === 'recurring' && !monVal.ok) {
      res.status(400).json({ error: `Month field: ${monVal.error}` });
      return;
    }

    const cronMinute = minVal.ok ? minVal.value : '0';
    const cronHour = hrVal.ok ? hrVal.value : '12';
    const cronDayOfMonth = domVal.ok ? domVal.value : '*';
    const cronMonth = monVal.ok ? monVal.value : '*';
    const hour = extractFirstCronNumber(cronHour, 12, 0, 23);
    const minute = extractFirstCronNumber(cronMinute, 0, 0, 59);

    const oneTimeAt =
      scheduleType === 'onetime' && typeof body?.oneTimeAt === 'string' && body.oneTimeAt.trim()
        ? body.oneTimeAt.trim()
        : null;
    if (scheduleType === 'onetime' && (!oneTimeAt || !Number.isFinite(Date.parse(oneTimeAt)))) {
      res.status(400).json({ error: 'Enter a valid one-time Date/Time.' });
      return;
    }

    const expirationAction: AnnouncementExpirationAction =
      body?.expirationAction === 'disable' || body?.expirationAction === 'delete'
        ? body.expirationAction
        : 'none';
    const expiresAt =
      expirationAction !== 'none' && typeof body?.expiresAt === 'string' && body.expiresAt.trim()
        ? body.expiresAt.trim()
        : null;
    if (expirationAction !== 'none' && (!expiresAt || !Number.isFinite(Date.parse(expiresAt)))) {
      res.status(400).json({ error: 'Select a valid Expires At date and time for this expiration rule.' });
      return;
    }

    const nowIso = new Date().toISOString();
    const created: AnnouncementSchedule = {
      id: `sched-${crypto.randomBytes(4).toString('hex')}`,
      audioId: audio.id,
      audioFilename: audio.filename,
      audioTitle: audio.title,
      targetNodes,
      playbackMode: body?.playbackMode === 'playback' ? 'playback' : 'localplay',
      scheduleType,
      daysOfWeek,
      hour,
      minute,
      cronMinute,
      cronHour,
      cronDayOfMonth,
      cronMonth,
      oneTimeAt,
      expiresAt,
      expirationAction,
      status: 'active',
      lastRunAt: null,
      createdBy: session.username,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    store.schedules.unshift(created);
    for (const key of created.targetNodes) {
      const m = key.match(COMPOSITE_NODE_RE);
      if (m && m[1] !== 'local') {
        const remoteSite = store.sync.sites.find((s) => s.siteId === m[1]);
        if (remoteSite && remoteSite.online) remoteSite.syncState = 'pending';
      }
    }
    persistStore();
    await syncLocalCrontabForSchedules(store.schedules, 'local');

    res.status(201).json({ schedule: created });
  });

  app.put('/api/announcements/schedules/:id', async (req, res) => {
    const session = requireAnnouncementUser(req, res);
    if (!session) return;

    const id = String(req.params.id ?? '').trim();
    const sched = store.schedules.find((s) => s.id === id);
    if (!sched) {
      res.status(404).json({ error: 'Schedule not found.' });
      return;
    }

    // Verify existing schedule targets are permitted
    if (
      session.role !== 'admin' &&
      !session.allowAllNodes &&
      !sched.targetNodes.every((k) => canSessionAccessCompositeNode(session, k))
    ) {
      res.status(403).json({
        error: 'Forbidden: this schedule includes nodes outside your assigned permissions.',
      });
      return;
    }

    const body = req.body as Partial<AnnouncementSchedule>;
    if (body?.targetNodes !== undefined) {
      const nextTargets = sanitizeAllowedNodes(body.targetNodes);
      if (nextTargets.length === 0) {
        res.status(400).json({ error: 'Select at least one target ASL node.' });
        return;
      }
      for (const key of nextTargets) {
        if (!canSessionAccessCompositeNode(session, key)) {
          res.status(403).json({
            error: `Forbidden: you are not authorized to schedule announcements on "${key}".`,
          });
          return;
        }
      }
      sched.targetNodes = nextTargets;
    }

    if (body?.audioId) {
      const audio = store.announcements.find((a) => a.id === body.audioId);
      if (!audio) {
        res.status(400).json({ error: 'Selected audio file not found.' });
        return;
      }
      sched.audioId = audio.id;
      sched.audioFilename = audio.filename;
      sched.audioTitle = audio.title;
    }

    if (body?.playbackMode === 'localplay' || body?.playbackMode === 'playback') {
      sched.playbackMode = body.playbackMode;
    }
    if (body?.scheduleType === 'recurring' || body?.scheduleType === 'onetime') {
      sched.scheduleType = body.scheduleType;
    }
    if (Array.isArray(body?.daysOfWeek)) {
      sched.daysOfWeek = Array.from(
        new Set(body.daysOfWeek.filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))
      ).sort((a, b) => a - b);
    }
    if (body?.cronMinute !== undefined) {
      const check = validateCronField(body.cronMinute, 0, 59);
      if (!check.ok) {
        res.status(400).json({ error: `Minute field: ${check.error}` });
        return;
      }
      sched.cronMinute = check.value;
      sched.minute = extractFirstCronNumber(check.value, 0, 0, 59);
    } else if (body?.minute !== undefined) {
      const m = Math.max(0, Math.min(59, Math.floor(Number(body.minute))));
      sched.minute = m;
      sched.cronMinute = String(m);
    }
    if (body?.cronHour !== undefined) {
      const check = validateCronField(body.cronHour, 0, 23);
      if (!check.ok) {
        res.status(400).json({ error: `Hour field: ${check.error}` });
        return;
      }
      sched.cronHour = check.value;
      sched.hour = extractFirstCronNumber(check.value, 0, 0, 23);
    } else if (body?.hour !== undefined) {
      const h = Math.max(0, Math.min(23, Math.floor(Number(body.hour))));
      sched.hour = h;
      sched.cronHour = String(h);
    }
    if (body?.cronDayOfMonth !== undefined) {
      const check = validateCronField(String(body.cronDayOfMonth).trim() || '*', 1, 31);
      if (!check.ok) {
        res.status(400).json({ error: `Day of Month field: ${check.error}` });
        return;
      }
      sched.cronDayOfMonth = check.value;
    }
    if (body?.cronMonth !== undefined) {
      const check = validateCronField(String(body.cronMonth).trim() || '*', 1, 12);
      if (!check.ok) {
        res.status(400).json({ error: `Month field: ${check.error}` });
        return;
      }
      sched.cronMonth = check.value;
    }
    if (body?.oneTimeAt !== undefined) {
      sched.oneTimeAt = body.oneTimeAt || null;
    }
    if (
      body?.expirationAction === 'none' ||
      body?.expirationAction === 'disable' ||
      body?.expirationAction === 'delete'
    ) {
      sched.expirationAction = body.expirationAction;
    }
    if (body?.expiresAt !== undefined) {
      sched.expiresAt = body.expiresAt || null;
    }
    if (body?.status === 'active' || body?.status === 'disabled') {
      sched.status = body.status;
    }

    sched.updatedAt = new Date().toISOString();
    for (const key of sched.targetNodes) {
      const m = key.match(COMPOSITE_NODE_RE);
      if (m && m[1] !== 'local') {
        const remoteSite = store.sync.sites.find((s) => s.siteId === m[1]);
        if (remoteSite && remoteSite.online) remoteSite.syncState = 'pending';
      }
    }
    persistStore();
    await syncLocalCrontabForSchedules(store.schedules, 'local');

    res.json({ schedule: sched });
  });

  app.delete('/api/announcements/schedules/:id', async (req, res) => {
    const session = requireAnnouncementUser(req, res);
    if (!session) return;

    const id = String(req.params.id ?? '').trim();
    const idx = store.schedules.findIndex((s) => s.id === id);
    if (idx === -1) {
      res.status(404).json({ error: 'Schedule not found.' });
      return;
    }

    const target = store.schedules[idx];
    if (
      session.role !== 'admin' &&
      !session.allowAllNodes &&
      !target.targetNodes.every((k) => canSessionAccessCompositeNode(session, k))
    ) {
      res.status(403).json({
        error: 'Forbidden: cannot delete a schedule containing nodes outside your assigned permissions.',
      });
      return;
    }

    for (const key of target.targetNodes) {
      const m = key.match(COMPOSITE_NODE_RE);
      if (m && m[1] !== 'local') {
        const remoteSite = store.sync.sites.find((s) => s.siteId === m[1]);
        if (remoteSite && remoteSite.online) remoteSite.syncState = 'pending';
      }
    }
    store.schedules.splice(idx, 1);
    persistStore();
    await syncLocalCrontabForSchedules(store.schedules, 'local');

    res.json({ ok: true, deletedId: id });
  });

  // ==========================================================================
  // 5. Piper Voice Manager Endpoints (/api/announcements/voices/*)
  // ==========================================================================

  app.get('/api/announcements/voices', (req, res) => {
    const session = requireAnnouncementUser(req, res);
    if (!session) return;

    const installed = scanInstalledPiperVoices();
    const installedSet = new Set(installed.map((v) => v.modelName));
    const catalog = PIPER_OFFICIAL_CATALOG.map((c) => ({
      ...c,
      installed: installedSet.has(c.modelName),
    }));

    res.json({
      voicesDir: store.piperVoicesDir || getDefaultPiperVoicesDir(),
      installed,
      catalog,
    });
  });

  app.put('/api/announcements/voices/config', (req, res) => {
    if (!requireAdmin(req, res)) return;
    const body = req.body as { voicesDir?: unknown };
    const rawDir = typeof body?.voicesDir === 'string' ? body.voicesDir.trim() : '';
    if (!rawDir || !/^\/[a-zA-Z0-9/_.-]{1,180}$/.test(rawDir) || rawDir.includes('..')) {
      res.status(400).json({ error: 'Enter a valid absolute directory path (e.g. /opt/piper/voices).' });
      return;
    }
    store.piperVoicesDir = path.resolve(rawDir);
    persistStore();
    res.json({
      voicesDir: store.piperVoicesDir,
      installed: scanInstalledPiperVoices(),
    });
  });

  app.post('/api/announcements/voices/download', async (req, res) => {
    const session = requireAnnouncementUser(req, res);
    if (!session) return;

    // Allow up to 10 minutes for large (63–121 MB) Piper voice models on slow links
    req.setTimeout(600_000);
    res.setTimeout(600_000);

    const body = req.body as {
      modelName?: unknown;
      onnxUrl?: unknown;
      jsonUrl?: unknown;
    };

    // Auto-convert Hugging Face browser /blob/ links to direct /resolve/ download links
    const normalizeHuggingFaceUrl = (raw: string): string => {
      const trimmed = raw.trim();
      if (!trimmed) return '';
      try {
        const u = new URL(trimmed);
        if (u.hostname.toLowerCase() === 'huggingface.co' && u.pathname.includes('/blob/')) {
          u.pathname = u.pathname.replace('/blob/', '/resolve/');
          return u.toString();
        }
      } catch {
        // Leave for validateExternalPublicUrl to report invalid URL
      }
      return trimmed;
    };

    const requestedModel = typeof body?.modelName === 'string' ? body.modelName.trim() : '';
    const catalogEntry = PIPER_OFFICIAL_CATALOG.find((c) => c.modelName === requestedModel);

    const onnxUrlStr = catalogEntry?.onnxUrl || normalizeHuggingFaceUrl(typeof body?.onnxUrl === 'string' ? body.onnxUrl : '');
    let jsonUrlStr = catalogEntry?.jsonUrl || normalizeHuggingFaceUrl(typeof body?.jsonUrl === 'string' ? body.jsonUrl : '');
    let modelName = catalogEntry?.modelName || requestedModel;

    if (!onnxUrlStr) {
      res.status(400).json({ error: 'Select a Piper catalog voice or provide an .onnx URL.' });
      return;
    }
    if (!jsonUrlStr) {
      try {
        const parsedOnnx = new URL(onnxUrlStr);
        if (parsedOnnx.pathname.toLowerCase().endsWith('.onnx')) {
          parsedOnnx.pathname = `${parsedOnnx.pathname}.json`;
          jsonUrlStr = parsedOnnx.toString();
        }
      } catch {
        // Handled by validateExternalPublicUrl below
      }
    }
    if (!jsonUrlStr) {
      res.status(400).json({ error: 'Provide both the .onnx model URL and .onnx.json config URL.' });
      return;
    }

    // Strict SSRF validation on both URLs
    const onnxCheck = await validateExternalPublicUrl(onnxUrlStr);
    if (!onnxCheck.ok) {
      res.status(400).json({ error: `Invalid .onnx URL: ${onnxCheck.error}` });
      return;
    }
    const jsonCheck = await validateExternalPublicUrl(jsonUrlStr);
    if (!jsonCheck.ok) {
      res.status(400).json({ error: `Invalid .onnx.json URL: ${jsonCheck.error}` });
      return;
    }

    if (!modelName) {
      const base = path.basename(onnxCheck.url.pathname).replace(/\.onnx$/i, '');
      modelName = base.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 96);
    }
    if (!SAFE_MODEL_NAME_RE.test(modelName)) {
      res.status(400).json({ error: 'Invalid Piper voice model name.' });
      return;
    }

    const voicesDir = store.piperVoicesDir || getDefaultPiperVoicesDir();
    const onnxTarget = resolveSafeChildPath(voicesDir, `${modelName}.onnx`);
    const jsonTarget = resolveSafeChildPath(voicesDir, `${modelName}.onnx.json`);
    if (!onnxTarget || !jsonTarget) {
      res.status(400).json({ error: 'Invalid target voice path.' });
      return;
    }

    // In workbench sandbox mode, install lightweight verified placeholder metadata immediately if offline/sandboxed
    if (!deps.isLiveMode()) {
      ensureDir(voicesDir);
      const meta = parseVoiceFilenameMeta(modelName);
      const estimatedBytes = Math.round((catalogEntry?.sizeMb ?? 63.2) * 1024 * 1024);
      fs.writeFileSync(
        jsonTarget,
        JSON.stringify(
          {
            audio: { sample_rate: 22050 },
            language: { code: meta.locale },
            model_name: modelName,
            source: onnxUrlStr,
          },
          null,
          2
        )
      );
      fs.writeFileSync(onnxTarget, Buffer.from(`PIPER_ONNX_SANDBOX_MODEL:${modelName}\n`));
      const entry: PiperInstalledVoice = {
        modelName,
        ...meta,
        sizeBytes: estimatedBytes,
        onnxPath: onnxTarget,
        jsonPath: jsonTarget,
        installedAt: new Date().toISOString(),
      };
      store.mockInstalledVoices = [
        ...(store.mockInstalledVoices ?? []).filter((v) => v.modelName !== modelName),
        entry,
      ];
      persistStore();
      res.status(201).json({ ok: true, voice: entry, installed: scanInstalledPiperVoices() });
      return;
    }

    // Live Debian host: stream .onnx.json and .onnx directly to disk (constant ~1 MB RAM usage even for 121 MB models)
    const jsonExistedBefore = fs.existsSync(jsonTarget);
    const fetchWithValidatedRedirects = async (initialUrl: URL, timeoutMs: number): Promise<Response> => {
      let currentUrl = initialUrl;
      for (let hop = 0; hop < 6; hop++) {
        const resp = await fetch(currentUrl.toString(), {
          redirect: 'manual',
          headers: {
            'User-Agent': 'DVSwitch-Console/1.0',
            Accept: '*/*',
          },
          signal: AbortSignal.timeout(timeoutMs),
        });
        if (resp.status >= 300 && resp.status < 400) {
          const location = resp.headers.get('location');
          if (!location) {
            throw new Error(`HTTP ${resp.status} redirect without Location header.`);
          }
          // Cancel redirect body cleanly
          try {
            await resp.body?.cancel();
          } catch {
            // Ignore
          }
          const resolvedNext = new URL(location, currentUrl).toString();
          const hopCheck = await validateExternalPublicUrl(resolvedNext);
          if (!hopCheck.ok) {
            throw new Error(`Blocked redirect target: ${hopCheck.error}`);
          }
          currentUrl = hopCheck.url;
          continue;
        }
        return resp;
      }
      throw new Error('Too many redirects while downloading voice file.');
    };

    const streamDownloadToFile = async (
      url: URL,
      destPath: string,
      kind: 'json' | 'onnx'
    ): Promise<number> => {
      const maxAttempts = 2;
      let lastError: Error | null = null;
      const baseName = path.basename(destPath);

      for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        const tmpPath = `${destPath}.${Date.now()}.${attempt}.tmp`;
        try {
          const response = await fetchWithValidatedRedirects(url, 600_000);
          if (!response.ok) {
            const retryable = response.status >= 500 || response.status === 429;
            const err = new Error(
              `HTTP ${response.status} downloading ${baseName}${response.status === 404 ? ' (file not found at URL)' : ''}`
            );
            if (retryable && attempt < maxAttempts) {
              lastError = err;
              await new Promise((r) => setTimeout(r, 1500));
              continue;
            }
            throw err;
          }

          const contentLen = Number(response.headers.get('content-length') || '0');
          if (contentLen > MAX_VOICE_BYTES) {
            throw new Error(`Voice file ${baseName} exceeds maximum allowed size (${Math.round(MAX_VOICE_BYTES / (1024 * 1024))} MB).`);
          }
          if (!response.body) {
            throw new Error(`Empty response stream while downloading ${baseName}.`);
          }

          let downloadedBytes = 0;
          const headerChunks: Buffer[] = [];
          let headerBytes = 0;
          const byteLimiter = new Transform({
            transform(chunk: Buffer, _enc, cb) {
              downloadedBytes += chunk.length;
              if (headerBytes < 128) {
                headerChunks.push(chunk.subarray(0, Math.min(chunk.length, 128 - headerBytes)));
                headerBytes += Math.min(chunk.length, 128 - headerBytes);
              }
              if (downloadedBytes > MAX_VOICE_BYTES) {
                cb(new Error(`Voice file ${baseName} exceeded ${Math.round(MAX_VOICE_BYTES / (1024 * 1024))} MB limit.`));
                return;
              }
              cb(null, chunk);
            },
          });

          const nodeStream = Readable.fromWeb(response.body as import('node:stream/web').ReadableStream);
          const outStream = fs.createWriteStream(tmpPath, { mode: 0o644 });
          await pipeline(nodeStream, byteLimiter, outStream);

          if (downloadedBytes === 0) {
            throw new Error(`Downloaded ${baseName} was empty (0 bytes).`);
          }

          const headText = Buffer.concat(headerChunks).toString('utf8').trimStart();
          if (/^(<!doctype\s+html|<html\b)/i.test(headText)) {
            throw new Error(
              `Server returned an HTML webpage instead of ${baseName}. Use a direct /resolve/main/... file URL rather than a /blob/ page URL.`
            );
          }
          if (/^version\s+https:\/\/git-lfs\.github\.com\/spec/i.test(headText)) {
            throw new Error(
              `Downloaded ${baseName} is a Git LFS pointer text file instead of the actual binary model. Use the /resolve/main/... URL.`
            );
          }

          if (kind === 'json') {
            if (downloadedBytes > 5 * 1024 * 1024) {
              throw new Error(`Config file ${baseName} is unexpectedly large (${Math.round(downloadedBytes / 1024)} KB).`);
            }
            const rawJson = fs.readFileSync(tmpPath, 'utf8');
            let parsed: unknown;
            try {
              parsed = JSON.parse(rawJson);
            } catch {
              throw new Error(`Downloaded ${baseName} is not valid JSON.`);
            }
            if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
              throw new Error(`Downloaded ${baseName} is not a valid Piper voice config JSON object.`);
            }
          } else if (downloadedBytes < 500 * 1024) {
            throw new Error(
              `Downloaded ${baseName} is too small (${Math.round(downloadedBytes / 1024)} KB) to be a valid Piper .onnx model.`
            );
          }

          fs.chmodSync(tmpPath, 0o644);
          fs.renameSync(tmpPath, destPath);
          return downloadedBytes;
        } catch (err) {
          try {
            if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
          } catch {
            // Ignore cleanup failure
          }
          const e = err as NodeJS.ErrnoException;
          const isTransientNet =
            e?.name === 'TimeoutError' ||
            e?.name === 'AbortError' ||
            e?.code === 'ECONNRESET' ||
            e?.code === 'ETIMEDOUT' ||
            e?.code === 'EAI_AGAIN' ||
            /fetch failed|socket|ECONNRESET|ETIMEDOUT|UND_ERR/i.test(e?.message || '');
          if (isTransientNet && attempt < maxAttempts) {
            lastError = e;
            await new Promise((r) => setTimeout(r, 1500));
            continue;
          }
          throw e;
        }
      }

      throw lastError || new Error(`Failed to download ${baseName}.`);
    };

    try {
      ensureDir(voicesDir);
      await streamDownloadToFile(jsonCheck.url, jsonTarget, 'json');
      try {
        await streamDownloadToFile(onnxCheck.url, onnxTarget, 'onnx');
      } catch (onnxErr) {
        // Avoid leaving an orphaned .onnx.json if .onnx failed on a fresh install
        if (!jsonExistedBefore && fs.existsSync(jsonTarget)) {
          try {
            fs.unlinkSync(jsonTarget);
          } catch {
            // Ignore
          }
        }
        throw onnxErr;
      }

      if (!fs.existsSync(onnxTarget) || !fs.existsSync(jsonTarget)) {
        throw new Error('Verification failed: both .onnx and .onnx.json files must exist.');
      }

      const installed = scanInstalledPiperVoices();
      const voice = installed.find((v) => v.modelName === modelName);
      deps.appendConsoleLog('asterisk.service', 'INFO', `Downloaded & verified Piper voice "${modelName}" in ${voicesDir}.`);
      res.status(201).json({ ok: true, voice, installed });
    } catch (err) {
      const e = err as NodeJS.ErrnoException;
      let friendly = e?.message || 'Unknown download error.';
      if (e?.code === 'ENOSPC') {
        friendly = `No disk space left in ${voicesDir}. Free up storage before downloading this voice model.`;
      } else if (e?.code === 'EACCES' || e?.code === 'EROFS') {
        friendly = `Permission denied writing to ${voicesDir}. Check directory ownership and write permissions.`;
      } else if (e?.name === 'TimeoutError' || e?.name === 'AbortError') {
        friendly = `Download timed out after 10 minutes. Check your internet connection or try a smaller medium/low voice model.`;
      }
      deps.appendConsoleLog('asterisk.service', 'ERROR', `Piper voice download failed (${modelName}): ${friendly}`);
      res.status(502).json({ error: `Voice download failed: ${friendly}` });
    }
  });

  app.post('/api/announcements/voices/test', async (req, res) => {
    const session = requireAnnouncementUser(req, res);
    if (!session) return;

    const body = req.body as {
      modelName?: unknown;
      ttsEngine?: unknown;
      lengthScale?: unknown;
      kokoroSpeed?: unknown;
      speed?: unknown;
    };
    const ttsEngine: AnnouncementTtsEngine = body?.ttsEngine === 'kokoro' ? 'kokoro' : 'piper';
    const modelName = typeof body?.modelName === 'string' ? body.modelName.trim() : '';

    if (ttsEngine === 'kokoro') {
      if (!SAFE_KOKORO_VOICE_RE.test(modelName)) {
        res.status(400).json({ error: 'Invalid Kokoro voice ID.' });
        return;
      }
    } else if (!SAFE_MODEL_NAME_RE.test(modelName)) {
      res.status(400).json({ error: 'Invalid voice model name.' });
      return;
    }

    const rawScale = Number(body?.lengthScale ?? 1.0);
    const lengthScale = Number.isFinite(rawScale) ? Math.max(0.5, Math.min(2.0, rawScale)) : 1.0;
    const rawSpeed = Number(body?.kokoroSpeed ?? body?.speed ?? 1.0);
    const kokoroSpeed = Number.isFinite(rawSpeed) ? Math.max(0.5, Math.min(2.0, rawSpeed)) : 1.0;

    try {
      const voiceLabel =
        ttsEngine === 'kokoro'
          ? KOKORO_VOICE_CATALOG.find((v) => v.id === modelName)?.name || modelName.replace(/_/g, ' ')
          : modelName.replace(/[-_]/g, ' ');
      const sampleText =
        ttsEngine === 'kokoro'
          ? `This is a Kokoro 82M voice test of ${voiceLabel} on AllStarLink 3.`
          : `This is a voice test of ${voiceLabel} on AllStarLink 3.`;
      const processed = await synthesizeTtsAudio({
        text: sampleText,
        ttsEngine,
        voiceModel: modelName,
        outputBaseName: `voice_sample_${sanitizeAnnouncementFilename(modelName).slice(0, 40)}`,
        normalized: true,
        normalizationTarget: 'broadcast',
        courtesyTone: 'soft_two_tone',
        lengthScale,
        kokoroSpeed,
      });
      const wavBuf = fs.readFileSync(processed.wavPath);
      // Clean up temporary sample files after reading into response buffer
      try {
        fs.unlinkSync(processed.wavPath);
        if (fs.existsSync(processed.ulawPath)) fs.unlinkSync(processed.ulawPath);
      } catch {
        // Ignore
      }
      res.setHeader('Content-Type', 'audio/wav');
      res.send(wavBuf);
    } catch (err) {
      if (err instanceof TtsSetupRequiredError) {
        res.status(400).json({ error: err.message, setupRequired: true });
        return;
      }
      res.status(500).json({ error: `Unable to generate voice sample: ${(err as Error).message}` });
    }
  });

  app.delete('/api/announcements/voices/:modelName', (req, res) => {
    const session = requireAnnouncementUser(req, res);
    if (!session) return;

    const modelName = String(req.params.modelName ?? '').trim();
    if (!SAFE_MODEL_NAME_RE.test(modelName)) {
      res.status(400).json({ error: 'Invalid voice model name.' });
      return;
    }

    const voicesDir = store.piperVoicesDir || getDefaultPiperVoicesDir();
    for (const ext of ['.onnx', '.onnx.json']) {
      const target = resolveSafeChildPath(voicesDir, `${modelName}${ext}`);
      if (target && fs.existsSync(target)) {
        try {
          fs.unlinkSync(target);
        } catch {
          // Ignore
        }
      }
    }

    if (Array.isArray(store.mockInstalledVoices)) {
      store.mockInstalledVoices = store.mockInstalledVoices.filter((v) => v.modelName !== modelName);
      persistStore();
    }

    res.json({ ok: true, deleted: modelName, installed: scanInstalledPiperVoices() });
  });

  // ==========================================================================
  // 6. Admin-Only Multi-Site Sync Configuration Endpoints
  // ==========================================================================

  app.put('/api/announcements/sync/config', (req, res) => {
    if (!requireAdmin(req, res)) return;

    const body = req.body as {
      mode?: unknown;
      primaryPublicUrl?: unknown;
      satellite?: Partial<SatelliteSyncConfig>;
    };

    if (body?.mode === 'primary' || body?.mode === 'satellite') {
      store.sync.mode = body.mode;
    }
    if (typeof body?.primaryPublicUrl === 'string' && body.primaryPublicUrl.trim()) {
      const check = validateSatellitePrimaryUrl(body.primaryPublicUrl);
      if (!check.ok) {
        res.status(400).json({ error: check.error });
        return;
      }
      store.sync.primaryPublicUrl = check.url.toString().replace(/\/+$/, '');
    }
    if (body?.satellite && typeof body.satellite === 'object') {
      const s = body.satellite;
      if (typeof s.primaryUrl === 'string') {
        if (s.primaryUrl.trim()) {
          const check = validateSatellitePrimaryUrl(s.primaryUrl);
          if (!check.ok) {
            res.status(400).json({ error: check.error });
            return;
          }
          store.sync.satellite.primaryUrl = check.url.toString().replace(/\/+$/, '');
        } else {
          store.sync.satellite.primaryUrl = '';
        }
      }
      if (typeof s.pairingToken === 'string') {
        store.sync.satellite.pairingToken = extractPairingToken(s.pairingToken);
      }
      if (Array.isArray(s.selectedLocalNodes)) {
        store.sync.satellite.selectedLocalNodes = s.selectedLocalNodes
          .map((n) => String(n).replace(/\D/g, '').trim())
          .filter((n) => SAFE_NODE_RE.test(n));
      }
      if (s.pollIntervalSec !== undefined) {
        const sec = Math.max(5, Math.min(300, Math.floor(Number(s.pollIntervalSec) || 10)));
        store.sync.satellite.pollIntervalSec = sec;
      }
      if (typeof s.allowSelfSignedTls === 'boolean') {
        store.sync.satellite.allowSelfSignedTls = s.allowSelfSignedTls;
      }
    }

    appendSyncLog('INFO', `Sync mode updated to ${store.sync.mode.toUpperCase()}.`);
    persistStore();
    scheduleNextSatellitePoll();
    deps.onSyncConfigChanged?.();
    res.json({ sync: store.sync });
  });

  app.post('/api/announcements/sync/test-connection', async (req, res) => {
    if (!requireAdmin(req, res)) return;

    const body = req.body as Partial<SatelliteSyncConfig>;
    if (typeof body?.primaryUrl === 'string' && body.primaryUrl.trim()) {
      const check = validateSatellitePrimaryUrl(body.primaryUrl);
      if (!check.ok) {
        res.status(400).json({ error: check.error });
        return;
      }
      store.sync.satellite.primaryUrl = check.url.toString().replace(/\/+$/, '');
    }
    if (typeof body?.pairingToken === 'string') {
      store.sync.satellite.pairingToken = extractPairingToken(body.pairingToken);
    }
    if (Array.isArray(body?.selectedLocalNodes)) {
      store.sync.satellite.selectedLocalNodes = body.selectedLocalNodes
        .map((n) => String(n).replace(/\D/g, '').trim())
        .filter((n) => SAFE_NODE_RE.test(n));
    }
    if (body?.pollIntervalSec !== undefined) {
      store.sync.satellite.pollIntervalSec = Math.max(
        5,
        Math.min(300, Math.floor(Number(body.pollIntervalSec) || 10))
      );
    }
    if (typeof body?.allowSelfSignedTls === 'boolean') {
      store.sync.satellite.allowSelfSignedTls = body.allowSelfSignedTls;
    }
    store.sync.mode = 'satellite';
    persistStore();

    const cycleRes = await runSatelliteSyncCycle();
    scheduleNextSatellitePoll();
    deps.onSyncConfigChanged?.();
    if (!cycleRes.ok) {
      res.status(502).json({ ok: false, error: cycleRes.error, sync: store.sync });
      return;
    }
    res.json({ ok: true, sync: store.sync });
  });

  app.post('/api/announcements/sync/sites', (req, res) => {
    if (!requireAdmin(req, res)) return;

    const body = req.body as {
      siteName?: unknown;
      siteId?: unknown;
      manualNodes?: Array<{ node?: unknown; slug?: unknown; label?: unknown }>;
    };

    const siteName = typeof body?.siteName === 'string' ? body.siteName.trim().slice(0, 64) : '';
    if (!siteName) {
      res.status(400).json({ error: 'Enter a friendly Site Name (e.g. "Elsinore Peak").' });
      return;
    }

    let siteId = sanitizeSiteId(
      typeof body?.siteId === 'string' && body.siteId.trim() ? body.siteId : siteName
    );
    let suffix = 2;
    while (store.sync.sites.some((s) => s.siteId === siteId)) {
      siteId = `${siteId.slice(0, 28)}_${suffix}`;
      suffix += 1;
    }

    const manualNodes: DiscoveredAslNode[] = [];
    if (Array.isArray(body?.manualNodes)) {
      for (const mn of body.manualNodes) {
        const node = String(mn?.node ?? '').replace(/\D/g, '').trim();
        if (!SAFE_NODE_RE.test(node)) continue;
        const slug = String(mn?.slug ?? `node_${node}`)
          .replace(/[^a-zA-Z0-9_-]/g, '_')
          .slice(0, 48);
        manualNodes.push({
          node,
          slug: slug || `node_${node}`,
          label: typeof mn?.label === 'string' ? mn.label.trim().slice(0, 64) : undefined,
          manual: true,
        });
      }
    }

    const created: RemoteSiteRegistration = {
      siteId,
      siteName,
      pairingToken: `dvs_pair_${crypto.randomBytes(18).toString('hex')}`,
      manualNodes,
      discoveredNodes: [],
      online: false,
      lastSeen: null,
      lastSyncAt: null,
      syncState: 'offline',
      pendingCommandsCount: 0,
      createdAt: new Date().toISOString(),
    };

    store.sync.sites.push(created);
    appendSyncLog('INFO', `Registered remote site "${siteName}" (${siteId}).`);
    persistStore();
    res.status(201).json({ site: created });
  });

  app.put('/api/announcements/sync/sites/:siteId', (req, res) => {
    if (!requireAdmin(req, res)) return;

    const siteId = String(req.params.siteId ?? '').trim();
    if (!SAFE_SITE_ID_RE.test(siteId)) {
      res.status(400).json({ error: 'Invalid siteId.' });
      return;
    }
    const site = store.sync.sites.find((s) => s.siteId === siteId);
    if (!site) {
      res.status(404).json({ error: 'Remote site not found.' });
      return;
    }

    const body = req.body as {
      siteName?: unknown;
      manualNodes?: Array<{ node?: unknown; slug?: unknown; label?: unknown }>;
    };
    if (typeof body?.siteName === 'string' && body.siteName.trim()) {
      site.siteName = body.siteName.trim().slice(0, 64);
    }
    if (Array.isArray(body?.manualNodes)) {
      const nextManual: DiscoveredAslNode[] = [];
      for (const mn of body.manualNodes) {
        const node = String(mn?.node ?? '').replace(/\D/g, '').trim();
        if (!SAFE_NODE_RE.test(node)) continue;
        const slug = String(mn?.slug ?? `node_${node}`)
          .replace(/[^a-zA-Z0-9_-]/g, '_')
          .slice(0, 48);
        nextManual.push({
          node,
          slug: slug || `node_${node}`,
          label: typeof mn?.label === 'string' ? mn.label.trim().slice(0, 64) : undefined,
          manual: true,
        });
      }
      site.manualNodes = nextManual;
    }

    appendSyncLog('INFO', `Updated remote site "${site.siteName}" (${site.siteId}).`);
    persistStore();
    res.json({ site });
  });

  app.post('/api/announcements/sync/sites/:siteId/rotate-token', (req, res) => {
    if (!requireAdmin(req, res)) return;
    const siteId = String(req.params.siteId ?? '').trim();
    const site = store.sync.sites.find((s) => s.siteId === siteId);
    if (!site) {
      res.status(404).json({ error: 'Remote site not found.' });
      return;
    }
    site.pairingToken = `dvs_pair_${crypto.randomBytes(18).toString('hex')}`;
    appendSyncLog('WARN', `Rotated Pairing Token for "${site.siteName}" (${site.siteId}).`);
    persistStore();
    res.json({ site });
  });

  app.delete('/api/announcements/sync/sites/:siteId', (req, res) => {
    if (!requireAdmin(req, res)) return;
    const siteId = String(req.params.siteId ?? '').trim();
    const idx = store.sync.sites.findIndex((s) => s.siteId === siteId);
    if (idx === -1) {
      res.status(404).json({ error: 'Remote site not found.' });
      return;
    }
    const [removed] = store.sync.sites.splice(idx, 1);
    store.pendingCommands = store.pendingCommands.filter((c) => c.siteId !== siteId);
    store.pendingAslCommands = store.pendingAslCommands.filter((c) => c.siteId !== siteId);
    remoteAslStatusBySite.delete(siteId);
    appendSyncLog('WARN', `Removed remote site "${removed.siteName}" (${removed.siteId}).`);
    persistStore();
    deps.onSyncConfigChanged?.();
    res.json({ ok: true, deletedSiteId: siteId });
  });

  return {
    canAccessAnnouncementRoute: (req: express.Request, session: AnnouncementAuthSession) => {
      if (session.role === 'admin') return true;
      const p = req.path || '';
      // Announcement Manager role is strictly scoped to /api/announcements/* and /api/auth/*
      if (p.startsWith('/auth/')) return true;
      if (p.startsWith('/announcements/')) return true;
      return false;
    },
    reloadFromDisk: () => {
      store = loadStore();
      const scope =
        store.sync.mode === 'satellite' && store.sync.satellite.assignedSiteId
          ? store.sync.satellite.assignedSiteId
          : 'local';
      void syncLocalCrontabForSchedules(store.schedules, scope);
    },
    getEngineStatus: () => probeTtsEngineStatus(),
    getInstalledVoiceNames: () => scanInstalledPiperVoices().map((v) => v.modelName),
    isVoiceInOfficialCatalog: (modelName: string) =>
      PIPER_OFFICIAL_CATALOG.some((v) => v.modelName === modelName),
    installPiperEngine: (pushLog?: (line: string) => void) => installPiperEngineCore(pushLog),
    installOfficialVoice: (modelName: string, pushLog?: (line: string) => void) =>
      installOfficialVoiceCore(modelName, pushLog),
    getSyncOverviewForAsl: () => {
      const nowMs = Date.now();
      const isLive = deps.isLiveMode();
      const sites = store.sync.sites.map((site) => {
        const isOnline = refreshSiteOnlineStatus(site, isLive, nowMs);
        const normalizedDiscovered = (Array.isArray(site.discoveredNodes) ? site.discoveredNodes : [])
          .map((raw) => normalizeNodeEntry(raw, false))
          .filter((n): n is DiscoveredAslNode => n !== null);
        const normalizedManual = (Array.isArray(site.manualNodes) ? site.manualNodes : [])
          .map((raw) => normalizeNodeEntry(raw, true))
          .filter((n): n is DiscoveredAslNode => n !== null);
        const report = remoteAslStatusBySite.get(site.siteId);
        const pendingAslCommandsCount = store.pendingAslCommands.filter(
          (c) => c.siteId === site.siteId
        ).length;
        return {
          siteId: site.siteId,
          siteName: site.siteName,
          online: isOnline,
          lastSeen: site.lastSeen,
          pollIntervalSec: site.pollIntervalSec,
          discoveredNodes: normalizedDiscovered,
          manualNodes: normalizedManual,
          aslStatus: report?.nodes ?? [],
          reportedAt: report?.reportedAt ?? null,
          pendingAslCommandsCount,
        };
      });
      return {
        mode: store.sync.mode === 'satellite' ? 'satellite' : 'primary',
        satelliteConnectionStatus: store.sync.satellite.connectionStatus,
        satelliteAssignedSiteName: store.sync.satellite.assignedSiteName ?? null,
        sites,
      };
    },
    queueRemoteAslCommand: (opts) => {
      const cleanSiteId = String(opts.siteId ?? '').trim();
      if (!SAFE_SITE_ID_RE.test(cleanSiteId)) {
        return { ok: false, status: 400, error: 'Invalid remote site ID.' };
      }
      const site = store.sync.sites.find((s) => s.siteId === cleanSiteId);
      if (!site) {
        return { ok: false, status: 404, error: `Remote site "${cleanSiteId}" is not registered.` };
      }
      const cleanLocal = String(opts.localNode ?? '').replace(/\D/g, '').slice(0, 7);
      const cleanTarget = opts.targetNode ? String(opts.targetNode).replace(/\D/g, '').slice(0, 7) : undefined;
      if (!SAFE_NODE_RE.test(cleanLocal)) {
        return { ok: false, status: 400, error: 'Valid numeric remote ASL node number is required.' };
      }
      if (!ALLOWED_ASL_ACTIONS.has(opts.action)) {
        return { ok: false, status: 400, error: 'Invalid ASL connection action.' };
      }
      if (ASL_ACTIONS_REQUIRING_TARGET.has(opts.action) && (!cleanTarget || !SAFE_NODE_RE.test(cleanTarget))) {
        return { ok: false, status: 400, error: 'Valid numeric target ASL node number is required.' };
      }

      const cmd: PendingRemoteAslCommand = {
        id: `aslcmd_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`,
        siteId: site.siteId,
        localNode: cleanLocal,
        targetNode: ASL_ACTIONS_REQUIRING_TARGET.has(opts.action) ? cleanTarget : undefined,
        action: opts.action,
        createdAt: new Date().toISOString(),
        requestedBy: opts.requestedBy,
      };
      store.pendingAslCommands.push(cmd);
      // Cap per-site queue length to prevent runaway growth if a site is offline for a long time
      const maxPerSite = 50;
      const forSite = store.pendingAslCommands.filter((c) => c.siteId === site.siteId);
      if (forSite.length > maxPerSite) {
        const dropIds = new Set(forSite.slice(0, forSite.length - maxPerSite).map((c) => c.id));
        store.pendingAslCommands = store.pendingAslCommands.filter((c) => !dropIds.has(c.id));
      }
      site.pendingCommandsCount =
        store.pendingCommands.filter((c) => c.siteId === site.siteId).length +
        store.pendingAslCommands.filter((c) => c.siteId === site.siteId).length;
      site.syncState = 'pending';
      appendSyncLog(
        'INFO',
        `Queued ASL "${cmd.action}" for ${site.siteName} Node ${cmd.localNode}${cmd.targetNode ? ` → ${cmd.targetNode}` : ''} (by ${opts.requestedBy}).`
      );
      persistStore({ triggerAutoBackup: false });
      return {
        ok: true,
        command: cmd,
        siteName: site.siteName,
        siteOnline: site.online,
        pollIntervalSec: site.pollIntervalSec,
      };
    },
    markSitePendingAslSync: (siteId: string) => {
      const site = store.sync.sites.find((s) => s.siteId === siteId);
      if (site) {
        site.syncState = 'pending';
        persistStore({ triggerAutoBackup: false });
      }
    },
    authenticateSatelliteToken: (token: string) => {
      const candidate = String(token ?? '').trim();
      if (!candidate) return null;
      for (const site of store.sync.sites) {
        if (constantTimeTokenEquals(candidate, site.pairingToken)) {
          return { siteId: site.siteId, siteName: site.siteName };
        }
      }
      return null;
    },
    getRemoteControlSyncInfo: () => {
      const nowMs = Date.now();
      const isLive = deps.isLiveMode();
      const sites = store.sync.sites.map((site) => {
        const isOnline = refreshSiteOnlineStatus(site, isLive, nowMs);
        const normalizedDiscovered = (Array.isArray(site.discoveredNodes) ? site.discoveredNodes : [])
          .map((raw) => normalizeNodeEntry(raw, false))
          .filter((n): n is DiscoveredAslNode => n !== null);
        const normalizedManual = (Array.isArray(site.manualNodes) ? site.manualNodes : [])
          .map((raw) => normalizeNodeEntry(raw, true))
          .filter((n): n is DiscoveredAslNode => n !== null);
        return {
          siteId: site.siteId,
          siteName: site.siteName,
          online: isOnline,
          lastSeen: site.lastSeen,
          discoveredNodes: normalizedDiscovered,
          manualNodes: normalizedManual,
        };
      });
      return {
        mode: store.sync.mode === 'satellite' ? 'satellite' : 'primary',
        primaryUrl: store.sync.satellite.primaryUrl || '',
        pairingToken: store.sync.satellite.pairingToken || '',
        allowSelfSignedTls: store.sync.satellite.allowSelfSignedTls !== false,
        assignedSiteId: store.sync.satellite.assignedSiteId ?? null,
        assignedSiteName: store.sync.satellite.assignedSiteName ?? null,
        sites,
      };
    },
    getAnnouncementsDir: () => getAnnouncementsDir(),
    synthesizeExternalAudio: (opts: {
      text: string;
      ttsEngine?: AnnouncementTtsEngine;
      voiceModel: string;
      outputBaseName: string;
      normalized: boolean;
      normalizationTarget: NormalizationTarget;
      volumeDb?: number;
      courtesyTone: CourtesyToneType;
      lengthScale?: number;
      kokoroSpeed?: number;
    }) => synthesizeTtsAudio(opts),
    executeLocalAsteriskPlayback: (
      nodeNumber: string,
      audioFilename: string,
      playbackMode: AnnouncementPlaybackMode
    ) => executeLocalAsteriskPlayback(nodeNumber, audioFilename, playbackMode),
    getTtsCapabilities: async () => {
      const [piper, kokoro, espeakBin] = await Promise.all([
        detectPiperRuntime(),
        detectKokoroRuntime(),
        findBinary(['/usr/bin/espeak-ng', 'espeak-ng', '/usr/bin/espeak', 'espeak']),
      ]);
      const installedPiper = scanInstalledPiperVoices();
      const voices: Array<{
        id: string;
        label: string;
        engine: AnnouncementTtsEngine;
        installed: boolean;
      }> = [];
      for (const v of installedPiper) {
        voices.push({
          id: v.modelName,
          label: `${v.modelName} (Piper)`,
          engine: 'piper',
          installed: true,
        });
      }
      if (voices.length === 0) {
        voices.push(
          { id: 'en_US-lessac-medium', label: 'en_US-lessac-medium (Piper Default)', engine: 'piper', installed: false },
          { id: 'en_US-ryan-medium', label: 'en_US-ryan-medium (Piper Male)', engine: 'piper', installed: false },
          { id: 'en_US-amy-medium', label: 'en_US-amy-medium (Piper Female)', engine: 'piper', installed: false }
        );
      }
      const kokoroVoices = [
        { id: 'af_heart', label: 'af_heart — American Female (Kokoro-82M)' },
        { id: 'af_bella', label: 'af_bella — American Female (Kokoro-82M)' },
        { id: 'af_sarah', label: 'af_sarah — American Female (Kokoro-82M)' },
        { id: 'am_michael', label: 'am_michael — American Male (Kokoro-82M)' },
        { id: 'am_adam', label: 'am_adam — American Male (Kokoro-82M)' },
        { id: 'bf_emma', label: 'bf_emma — British Female (Kokoro-82M)' },
        { id: 'bm_george', label: 'bm_george — British Male (Kokoro-82M)' },
      ];
      for (const kv of kokoroVoices) {
        voices.push({
          id: kv.id,
          label: kv.label,
          engine: 'kokoro',
          installed: kokoro.ready,
        });
      }
      return {
        piperReady: piper.method !== 'none' && installedPiper.length > 0,
        kokoroReady: kokoro.ready,
        espeakReady: Boolean(espeakBin),
        voices,
      };
    },
  };
}

