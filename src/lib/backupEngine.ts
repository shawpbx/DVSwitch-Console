import crypto from 'node:crypto';
import { execFile, spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import zlib from 'node:zlib';
import type express from 'express';
import type {
  BackupCategoryCounts,
  BackupInstallMissingJob,
  BackupListResponse,
  BackupMissingServicesReport,
  BackupRecord,
  BackupRequiredComponent,
  BackupRequiredVoice,
  BackupRestoreResult,
  BackupScope,
  BackupSettings,
  BackupTrigger,
  GoogleDriveAuthSession,
  GoogleDriveBackupFile,
  GoogleDriveStatusResponse,
  UsbFat32BackupFile,
  UsbFat32Drive,
  UsbScanResponse,
} from '../types/dvswitch.ts';
import type { AnnouncementAuthSession } from './announcementsEngine.ts';

const execFileAsync = promisify(execFile);

const ALL_SCOPES: BackupScope[] = [
  'allstarlink',
  'dvswitch',
  'piper-announcements',
  'dvswitch-console',
];

const SAFE_BACKUP_FILENAME_RE = /^[a-zA-Z0-9._-]{4,96}\.dvsbak\.gz$/;
const SAFE_USB_DEVICE_RE = /^\/dev\/(sd[a-z]\d+|mmcblk\d+p\d+|nvme\d+n\d+p\d+)$/;
const SAFE_RCLONE_REMOTE_RE = /^[a-zA-Z0-9_-]{1,32}$/;
const SAFE_GDRIVE_FOLDER_RE = /^[a-zA-Z0-9._-]{1,64}$/;
const MAX_UPLOAD_COMPRESSED_BYTES = 28 * 1024 * 1024;
const MAX_UNCOMPRESSED_ARCHIVE_BYTES = 80 * 1024 * 1024;
const MAX_SINGLE_FILE_BYTES = 12 * 1024 * 1024;
const USB_TEMP_MOUNT_POINT = '/mnt/dvswitch-usb-backup';
const USB_BACKUP_SUBDIR = 'DVSwitch-Backups';
const DEFAULT_GDRIVE_REMOTE = 'gdrive';
const DEFAULT_GDRIVE_FOLDER = 'DVSwitch-Backups';

interface BackupFileEntry {
  scope: BackupScope;
  /** Logical archive key identifying target root + relative path */
  rootKey: BackupRootKey;
  relPath: string;
  encoding: 'utf8' | 'base64';
  mode: number;
  sizeBytes: number;
  sha256: string;
  content: string;
}

type BackupRootKey =
  | 'console-state'
  | 'console-users'
  | 'console-deployed'
  | 'dvswitch-analog-bridge'
  | 'dvswitch-mmdvm-bridge'
  | 'dvswitch-ysf-gateway'
  | 'dvswitch-p25-gateway'
  | 'dvswitch-nxdn-gateway'
  | 'dvswitch-analog-reflector'
  | 'dvswitch-p25-reflector'
  | 'dvswitch-ysf-reflector'
  | 'dvswitch-qx18b'
  | 'dvswitch-default-env'
  | 'dvswitch-systemd'
  | 'asl-asterisk'
  | 'asl-allmon3'
  | 'piper-state'
  | 'piper-audio'
  | 'piper-cron';

interface BackupArchivePayload {
  format: 'dvswitch-console-backup';
  version: 1;
  createdAt: string;
  trigger: BackupTrigger;
  label: string;
  reason: string;
  stationCallsign: string;
  hostname: string;
  mode: 'live-debian' | 'workbench';
  scopes: BackupScope[];
  categoryCounts: BackupCategoryCounts;
  piperVoiceModels: string[];
  files: BackupFileEntry[];
}

export interface BackupEngineDeps {
  rootDir: string;
  stateFile: string;
  usersFile: string;
  deployedConfigDir: string;
  isLiveMode: () => boolean;
  getStationCallsign: () => string;
  getSession: (req: express.Request) => AnnouncementAuthSession | null;
  appendConsoleLog: (unit: string, level: 'INFO' | 'WARN' | 'ERROR', message: string) => void;
  onStateRestored: (restoredScopes: BackupScope[]) => Promise<{
    reloadedServices: string[];
    warnings: string[];
  }>;
  onAnnouncementsRestored: () => void;
  inspectHostServices?: () => Promise<{
    installedComponentKeys: Set<string>;
    piperInstalled: boolean;
    installedVoices: string[];
    isVoiceInCatalog: (modelName: string) => boolean;
  }>;
  installMissingComponent?: (
    componentKey: string,
    pushLog: (line: string) => void
  ) => Promise<{ ok: boolean; error?: string }>;
  installMissingVoice?: (
    modelName: string,
    pushLog: (line: string) => void
  ) => Promise<{ ok: boolean; error?: string }>;
}

export interface BackupEngineHandle {
  backupDir: string;
  scheduleAutoBackup: (reason: string) => void;
  createBackupNow: (opts: {
    trigger: BackupTrigger;
    label?: string;
    reason?: string;
    scopes?: BackupScope[];
  }) => BackupRecord;
}

const ALLOWED_SYSTEMD_PREFIXES = [
  'analog_bridge',
  'mmdvm_bridge',
  'md380-emu',
  'ysfgateway',
  'p25gateway',
  'nxdngateway',
  'stfu',
  'analog_reflector',
  'p25reflector',
  'ysfreflector',
  'qx18b-usrp',
  'dvswitch-webgui',
];

const ALLOWED_ASTERISK_FILES = new Set([
  'rpt.conf',
  'iax.conf',
  'extensions.conf',
  'echolink.conf',
  'modules.conf',
  'manager.conf',
  'simpleusb.conf',
  'usbradio.conf',
  'nodes.conf',
  'rpt_http_registrations.conf',
]);

function isTextFileExtension(filePath: string): boolean {
  const ext = path.extname(filePath).toLowerCase();
  return [
    '.json',
    '.ini',
    '.conf',
    '.service',
    '.timer',
    '.env',
    '.sh',
    '.py',
    '.txt',
    '.cron',
    '.db',
    '.list',
    '.md',
  ].includes(ext);
}

function sha256Buffer(buf: Buffer): string {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function sanitizeLabel(raw: string | undefined, fallback: string): string {
  const clean = String(raw ?? '')
    .replace(/[\r\n\x00-\x1f\x7f]/g, ' ')
    .trim()
    .slice(0, 80);
  return clean || fallback;
}

function sanitizeReason(raw: string | undefined, fallback: string): string {
  const clean = String(raw ?? '')
    .replace(/[\r\n\x00-\x1f\x7f]/g, ' ')
    .trim()
    .slice(0, 140);
  return clean || fallback;
}

function normalizeScopes(raw: unknown): BackupScope[] {
  if (!Array.isArray(raw) || raw.length === 0) return [...ALL_SCOPES];
  const valid = new Set<BackupScope>();
  for (const item of raw) {
    if (typeof item === 'string' && (ALL_SCOPES as string[]).includes(item)) {
      valid.add(item as BackupScope);
    }
  }
  return valid.size > 0 ? Array.from(valid) : [...ALL_SCOPES];
}

function isSafeRelPath(rel: string): boolean {
  if (!rel || rel.includes('\0') || rel.startsWith('/') || rel.startsWith('\\')) return false;
  const normalized = path.posix.normalize(rel.replace(/\\/g, '/'));
  if (normalized === '.' || normalized === '..' || normalized.startsWith('../')) return false;
  return !normalized.split('/').some((seg) => seg === '..' || seg === '');
}

function resolveConfinedPath(baseDir: string, relPath: string): string | null {
  if (!isSafeRelPath(relPath)) return null;
  const absBase = path.resolve(baseDir);
  const resolved = path.resolve(absBase, relPath);
  if (resolved !== absBase && !resolved.startsWith(absBase + path.sep)) {
    return null;
  }
  return resolved;
}

function formatFat32Timestamp(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}-${pad(
    date.getUTCHours()
  )}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}`;
}

export function registerBackupRoutes(
  app: express.Express,
  deps: BackupEngineDeps
): BackupEngineHandle {
  const resolveBackupDir = (): string => {
    if (deps.isLiveMode()) {
      const systemBackupDir = '/var/backups/dvswitch-console';
      try {
        fs.mkdirSync(systemBackupDir, { recursive: true, mode: 0o750 });
        fs.accessSync(systemBackupDir, fs.constants.W_OK);
        return systemBackupDir;
      } catch {
        // Fall through to app directory
      }
    }
    const localDir = path.join(deps.rootDir, 'backups');
    try {
      fs.mkdirSync(localDir, { recursive: true, mode: 0o750 });
    } catch {
      // Non-fatal in read-only sandbox
    }
    return localDir;
  };

  const backupDir = resolveBackupDir();
  const settingsFile = path.join(backupDir, 'backup-settings.json');

  const loadSettings = (): BackupSettings => {
    try {
      if (fs.existsSync(settingsFile)) {
        const parsed = JSON.parse(fs.readFileSync(settingsFile, 'utf8')) as Partial<BackupSettings>;
        const maxAuto = Number(parsed.maxAutoBackups);
        const rawRemote = String(parsed.googleDriveRemote ?? '').trim();
        const rawFolder = String(parsed.googleDriveFolder ?? '').trim();
        return {
          autoBackupOnChange: parsed.autoBackupOnChange !== false,
          maxAutoBackups:
            Number.isInteger(maxAuto) && maxAuto >= 3 && maxAuto <= 100 ? maxAuto : 15,
          autoCopyToGoogleDrive: Boolean(parsed.autoCopyToGoogleDrive),
          googleDriveRemote: SAFE_RCLONE_REMOTE_RE.test(rawRemote)
            ? rawRemote
            : DEFAULT_GDRIVE_REMOTE,
          googleDriveFolder: SAFE_GDRIVE_FOLDER_RE.test(rawFolder)
            ? rawFolder
            : DEFAULT_GDRIVE_FOLDER,
        };
      }
    } catch {
      // Fall through to defaults
    }
    return {
      autoBackupOnChange: true,
      maxAutoBackups: 15,
      autoCopyToGoogleDrive: false,
      googleDriveRemote: DEFAULT_GDRIVE_REMOTE,
      googleDriveFolder: DEFAULT_GDRIVE_FOLDER,
    };
  };

  let settings: BackupSettings = loadSettings();
  let lastAutoBackupAt: string | null = null;
  let suppressAutoBackup = false;
  let autoBackupTimer: ReturnType<typeof setTimeout> | null = null;
  let pendingAutoReasons: string[] = [];

  const saveSettings = () => {
    try {
      fs.mkdirSync(backupDir, { recursive: true, mode: 0o750 });
      fs.writeFileSync(settingsFile, JSON.stringify(settings, null, 2) + '\n', {
        encoding: 'utf8',
        mode: 0o600,
      });
    } catch {
      // Non-fatal
    }
  };

  const requireAdmin = (
    req: express.Request,
    res: express.Response
  ): AnnouncementAuthSession | null => {
    const session = deps.getSession(req);
    if (!session) {
      res.status(401).json({ error: 'Authentication required.' });
      return null;
    }
    if (session.role !== 'admin') {
      res.status(403).json({ error: 'Administrator privileges required for Backup & Restore.' });
      return null;
    }
    return session;
  };

  const getRootDirectoryMap = (): Record<BackupRootKey, string> => {
    const live = deps.isLiveMode();
    const dataDir = path.join(deps.rootDir, 'data');
    return {
      'console-state': path.dirname(deps.stateFile),
      'console-users': path.dirname(deps.usersFile),
      'console-deployed': deps.deployedConfigDir,
      'dvswitch-analog-bridge': '/opt/Analog_Bridge',
      'dvswitch-mmdvm-bridge': '/opt/MMDVM_Bridge',
      'dvswitch-ysf-gateway': '/opt/YSFGateway',
      'dvswitch-p25-gateway': '/opt/P25Gateway',
      'dvswitch-nxdn-gateway': '/opt/NXDNGateway',
      'dvswitch-analog-reflector': '/opt/Analog_Reflector',
      'dvswitch-p25-reflector': '/opt/P25Reflector',
      'dvswitch-ysf-reflector': '/etc/YSFReflector',
      'dvswitch-qx18b': '/opt/qx18b-usrp',
      'dvswitch-default-env': '/etc/default',
      'dvswitch-systemd': '/etc/systemd/system',
      'asl-asterisk': '/etc/asterisk',
      'asl-allmon3': '/etc/allmon3',
      'piper-state': dataDir,
      'piper-audio': live ? '/etc/asterisk/local/announcements' : path.join(dataDir, 'announcements'),
      'piper-cron': '/etc/cron.d',
    };
  };

  const collectSingleFile = (
    entries: BackupFileEntry[],
    scope: BackupScope,
    rootKey: BackupRootKey,
    baseDir: string,
    relPath: string
  ) => {
    const fullPath = resolveConfinedPath(baseDir, relPath);
    if (!fullPath) return;
    try {
      const stat = fs.lstatSync(fullPath);
      if (!stat.isFile() || stat.isSymbolicLink()) return;
      if (stat.size > MAX_SINGLE_FILE_BYTES) return;
      const buf = fs.readFileSync(fullPath);
      const isText = isTextFileExtension(fullPath);
      entries.push({
        scope,
        rootKey,
        relPath: relPath.replace(/\\/g, '/'),
        encoding: isText ? 'utf8' : 'base64',
        mode: stat.mode & 0o777,
        sizeBytes: buf.length,
        sha256: sha256Buffer(buf),
        content: isText ? buf.toString('utf8') : buf.toString('base64'),
      });
    } catch {
      // Skip unreadable file
    }
  };

  const collectDirectory = (
    entries: BackupFileEntry[],
    scope: BackupScope,
    rootKey: BackupRootKey,
    baseDir: string,
    options?: {
      maxDepth?: number;
      filterRelPath?: (relPath: string, fileName: string) => boolean;
    }
  ) => {
    if (!fs.existsSync(baseDir)) return;
    const maxDepth = options?.maxDepth ?? 3;
    const walk = (currentDir: string, relPrefix: string, depth: number) => {
      if (depth > maxDepth) return;
      let dirItems: fs.Dirent[];
      try {
        dirItems = fs.readdirSync(currentDir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const item of dirItems) {
        if (item.isSymbolicLink()) continue;
        const rel = relPrefix ? `${relPrefix}/${item.name}` : item.name;
        const full = path.join(currentDir, item.name);
        if (item.isDirectory()) {
          // Skip huge Piper voice model folders or git repositories
          if (item.name === '.git' || item.name === 'node_modules' || item.name === 'piper-voices') {
            continue;
          }
          walk(full, rel, depth + 1);
        } else if (item.isFile()) {
          if (options?.filterRelPath && !options.filterRelPath(rel, item.name)) {
            continue;
          }
          collectSingleFile(entries, scope, rootKey, baseDir, rel);
        }
      }
    };
    walk(baseDir, '', 0);
  };

  const detectInstalledPiperVoices = (): string[] => {
    const candidates = deps.isLiveMode()
      ? ['/opt/piper/voices', '/usr/share/piper/voices']
      : [path.join(deps.rootDir, 'data', 'piper-voices')];
    const models = new Set<string>();
    for (const dir of candidates) {
      if (!fs.existsSync(dir)) continue;
      try {
        for (const f of fs.readdirSync(dir)) {
          if (f.endsWith('.onnx')) {
            models.add(f.replace(/\.onnx$/, ''));
          }
        }
      } catch {
        // Non-fatal
      }
    }
    return Array.from(models).sort();
  };

  const buildArchivePayload = (opts: {
    trigger: BackupTrigger;
    label?: string;
    reason?: string;
    scopes?: BackupScope[];
  }): BackupArchivePayload => {
    const scopes = normalizeScopes(opts.scopes);
    const scopeSet = new Set(scopes);
    const rootMap = getRootDirectoryMap();
    const live = deps.isLiveMode();
    const entries: BackupFileEntry[] = [];

    // 1. DVSwitch Console (state, users, deployed staged configs)
    if (scopeSet.has('dvswitch-console')) {
      collectSingleFile(
        entries,
        'dvswitch-console',
        'console-state',
        rootMap['console-state'],
        path.basename(deps.stateFile)
      );
      collectSingleFile(
        entries,
        'dvswitch-console',
        'console-users',
        rootMap['console-users'],
        path.basename(deps.usersFile)
      );
      collectDirectory(
        entries,
        'dvswitch-console',
        'console-deployed',
        rootMap['console-deployed'],
        {
          maxDepth: 3,
          filterRelPath: (_rel, name) => !name.endsWith('.dvsbak.gz'),
        }
      );
    }

    // 2. DVSwitch (live /opt & /etc service configs + systemd units)
    if (scopeSet.has('dvswitch') && live) {
      collectDirectory(entries, 'dvswitch', 'dvswitch-analog-bridge', rootMap['dvswitch-analog-bridge'], {
        maxDepth: 2,
        filterRelPath: (_rel, name) => name.endsWith('.ini') || name.endsWith('.json'),
      });
      collectDirectory(entries, 'dvswitch', 'dvswitch-mmdvm-bridge', rootMap['dvswitch-mmdvm-bridge'], {
        maxDepth: 3,
        filterRelPath: (_rel, name) => name.endsWith('.ini') || name.endsWith('.json') || name.endsWith('.txt'),
      });
      collectDirectory(entries, 'dvswitch', 'dvswitch-ysf-gateway', rootMap['dvswitch-ysf-gateway'], {
        maxDepth: 2,
        filterRelPath: (_rel, name) => name.endsWith('.ini'),
      });
      collectDirectory(entries, 'dvswitch', 'dvswitch-p25-gateway', rootMap['dvswitch-p25-gateway'], {
        maxDepth: 2,
        filterRelPath: (_rel, name) => name.endsWith('.ini'),
      });
      collectDirectory(entries, 'dvswitch', 'dvswitch-nxdn-gateway', rootMap['dvswitch-nxdn-gateway'], {
        maxDepth: 2,
        filterRelPath: (_rel, name) => name.endsWith('.ini'),
      });
      collectDirectory(entries, 'dvswitch', 'dvswitch-analog-reflector', rootMap['dvswitch-analog-reflector'], {
        maxDepth: 2,
        filterRelPath: (_rel, name) => name.endsWith('.json') || name.endsWith('.ini'),
      });
      collectDirectory(entries, 'dvswitch', 'dvswitch-p25-reflector', rootMap['dvswitch-p25-reflector'], {
        maxDepth: 2,
        filterRelPath: (_rel, name) => name.endsWith('.ini') || name.endsWith('.db'),
      });
      collectDirectory(entries, 'dvswitch', 'dvswitch-ysf-reflector', rootMap['dvswitch-ysf-reflector'], {
        maxDepth: 2,
        filterRelPath: (_rel, name) => name.endsWith('.ini') || name.endsWith('.db'),
      });
      collectDirectory(entries, 'dvswitch', 'dvswitch-qx18b', rootMap['dvswitch-qx18b'], {
        maxDepth: 2,
        filterRelPath: (_rel, name) => name.endsWith('.ini') || name.endsWith('.py'),
      });
      collectDirectory(entries, 'dvswitch', 'dvswitch-default-env', rootMap['dvswitch-default-env'], {
        maxDepth: 1,
        filterRelPath: (_rel, name) => name.startsWith('md380-emu'),
      });
      collectDirectory(entries, 'dvswitch', 'dvswitch-systemd', rootMap['dvswitch-systemd'], {
        maxDepth: 1,
        filterRelPath: (_rel, name) =>
          (name.endsWith('.service') || name.endsWith('.timer')) &&
          ALLOWED_SYSTEMD_PREFIXES.some((prefix) => name.startsWith(prefix)),
      });
    }

    // 3. AllStarLink (Asterisk rpt.conf, rpt.d/*, iax/echolink/simpleusb/nodes/manager + allmon3)
    if (scopeSet.has('allstarlink') && live) {
      collectDirectory(entries, 'allstarlink', 'asl-asterisk', rootMap['asl-asterisk'], {
        maxDepth: 2,
        filterRelPath: (rel, name) => {
          if (rel.startsWith('rpt.d/') && name.endsWith('.conf')) return true;
          if (!rel.includes('/') && ALLOWED_ASTERISK_FILES.has(name)) return true;
          if (!rel.includes('/') && name.startsWith('simpleusb_tune_') && name.endsWith('.conf')) {
            return true;
          }
          return false;
        },
      });
      collectDirectory(entries, 'allstarlink', 'asl-allmon3', rootMap['asl-allmon3'], {
        maxDepth: 2,
        filterRelPath: (_rel, name) => name.endsWith('.ini') || name.endsWith('.conf'),
      });
    }

    // 4. Piper Announcements (announcements-state.json + audio clips + custom tones + cron)
    if (scopeSet.has('piper-announcements')) {
      collectSingleFile(
        entries,
        'piper-announcements',
        'piper-state',
        rootMap['piper-state'],
        'announcements-state.json'
      );
      collectDirectory(entries, 'piper-announcements', 'piper-audio', rootMap['piper-audio'], {
        maxDepth: 2,
        filterRelPath: (_rel, name) =>
          /\.(ulaw|ul|wav|mp3|ogg|gsm|cron|json|txt)$/i.test(name),
      });
      if (live) {
        collectSingleFile(
          entries,
          'piper-announcements',
          'piper-cron',
          rootMap['piper-cron'],
          'dvswitch-announcements'
        );
      }
    }

    const categoryCounts: BackupCategoryCounts = {
      allstarlink: 0,
      dvswitch: 0,
      'piper-announcements': 0,
      'dvswitch-console': 0,
    };
    for (const f of entries) {
      categoryCounts[f.scope] += 1;
    }

    const now = new Date();
    const callsign = (deps.getStationCallsign() || 'N0CALL').toUpperCase().replace(/[^A-Z0-9-]/g, '');
    return {
      format: 'dvswitch-console-backup',
      version: 1,
      createdAt: now.toISOString(),
      trigger: opts.trigger,
      label: sanitizeLabel(
        opts.label,
        opts.trigger === 'auto'
          ? 'Automatic Backup'
          : opts.trigger === 'pre-restore'
          ? 'Pre-Restore Safety Snapshot'
          : 'Manual Backup'
      ),
      reason: sanitizeReason(opts.reason, opts.trigger === 'auto' ? 'Configuration changed' : 'User initiated'),
      stationCallsign: callsign || 'N0CALL',
      hostname: os.hostname(),
      mode: live ? 'live-debian' : 'workbench',
      scopes,
      categoryCounts,
      piperVoiceModels: detectInstalledPiperVoices(),
      files: entries,
    };
  };

  const parseArchiveBuffer = (compressed: Buffer): { payload: BackupArchivePayload; sha256: string } => {
    if (compressed.length > MAX_UPLOAD_COMPRESSED_BYTES) {
      throw new Error('Backup archive exceeds maximum allowed size (28 MB).');
    }
    const unzipped = zlib.gunzipSync(compressed, { maxOutputLength: MAX_UNCOMPRESSED_ARCHIVE_BYTES });
    const parsed = JSON.parse(unzipped.toString('utf8')) as Partial<BackupArchivePayload>;
    if (
      parsed.format !== 'dvswitch-console-backup' ||
      parsed.version !== 1 ||
      !Array.isArray(parsed.files)
    ) {
      throw new Error('Invalid or unsupported DVSwitch backup archive format.');
    }
    return {
      payload: parsed as BackupArchivePayload,
      sha256: sha256Buffer(compressed),
    };
  };

  const readBackupRecordFromFile = (filename: string): BackupRecord | null => {
    if (!SAFE_BACKUP_FILENAME_RE.test(filename)) return null;
    const fullPath = resolveConfinedPath(backupDir, filename);
    if (!fullPath || !fs.existsSync(fullPath)) return null;
    try {
      const stat = fs.statSync(fullPath);
      const buf = fs.readFileSync(fullPath);
      const { payload, sha256 } = parseArchiveBuffer(buf);
      return {
        filename,
        createdAt: payload.createdAt || stat.mtime.toISOString(),
        trigger: payload.trigger || 'manual',
        label: payload.label || filename,
        reason: payload.reason || '',
        stationCallsign: payload.stationCallsign || 'N0CALL',
        hostname: payload.hostname || '',
        mode: payload.mode || 'workbench',
        sizeBytes: stat.size,
        fileCount: payload.files.length,
        scopes: normalizeScopes(payload.scopes),
        categoryCounts: payload.categoryCounts ?? {
          allstarlink: 0,
          dvswitch: 0,
          'piper-announcements': 0,
          'dvswitch-console': 0,
        },
        piperVoiceModels: Array.isArray(payload.piperVoiceModels) ? payload.piperVoiceModels : [],
        sha256,
      };
    } catch {
      return null;
    }
  };

  const listBackups = (): BackupRecord[] => {
    if (!fs.existsSync(backupDir)) return [];
    const results: BackupRecord[] = [];
    for (const name of fs.readdirSync(backupDir)) {
      if (!SAFE_BACKUP_FILENAME_RE.test(name)) continue;
      const rec = readBackupRecordFromFile(name);
      if (rec) results.push(rec);
    }
    results.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    return results;
  };

  const pruneAutoBackups = () => {
    const all = listBackups();
    const autoOnly = all.filter((b) => b.trigger === 'auto');
    if (autoOnly.length <= settings.maxAutoBackups) return;
    const toDelete = autoOnly.slice(settings.maxAutoBackups);
    for (const rec of toDelete) {
      const target = resolveConfinedPath(backupDir, rec.filename);
      if (target && fs.existsSync(target)) {
        try {
          fs.unlinkSync(target);
        } catch {
          // Non-fatal
        }
      }
    }
  };

  const createBackupNow = (opts: {
    trigger: BackupTrigger;
    label?: string;
    reason?: string;
    scopes?: BackupScope[];
  }): BackupRecord => {
    fs.mkdirSync(backupDir, { recursive: true, mode: 0o750 });
    const payload = buildArchivePayload(opts);
    const jsonBytes = Buffer.from(JSON.stringify(payload), 'utf8');
    const compressed = zlib.gzipSync(jsonBytes, { level: 6 });
    const callsignSlug = (payload.stationCallsign || 'STATION')
      .toLowerCase()
      .replace(/[^a-z0-9]/g, '')
      .slice(0, 14) || 'station';
    const stamp = formatFat32Timestamp(new Date(payload.createdAt));
    const rand = crypto.randomBytes(2).toString('hex');
    const prefix = opts.trigger === 'auto' ? 'auto' : opts.trigger === 'pre-restore' ? 'prerestore' : 'backup';
    const filename = `dvs-${prefix}-${callsignSlug}-${stamp}-${rand}.dvsbak.gz`;
    const targetPath = resolveConfinedPath(backupDir, filename);
    if (!targetPath) {
      throw new Error('Could not resolve backup destination path.');
    }
    fs.writeFileSync(targetPath, compressed, { mode: 0o600 });
    if (opts.trigger === 'auto') {
      lastAutoBackupAt = payload.createdAt;
      pruneAutoBackups();
    }
    deps.appendConsoleLog(
      'dvswitch-webgui.service',
      'INFO',
      `Created ${opts.trigger} backup ${filename} (${payload.files.length} files, ${(
        compressed.length / 1024
      ).toFixed(1)} KB) — ${payload.reason}`
    );
    return {
      filename,
      createdAt: payload.createdAt,
      trigger: payload.trigger,
      label: payload.label,
      reason: payload.reason,
      stationCallsign: payload.stationCallsign,
      hostname: payload.hostname,
      mode: payload.mode,
      sizeBytes: compressed.length,
      fileCount: payload.files.length,
      scopes: payload.scopes,
      categoryCounts: payload.categoryCounts,
      piperVoiceModels: payload.piperVoiceModels,
      sha256: sha256Buffer(compressed),
    };
  };

  const scheduleAutoBackup = (reason: string) => {
    if (suppressAutoBackup || !settings.autoBackupOnChange) return;
    pendingAutoReasons.push(reason);
    if (autoBackupTimer) clearTimeout(autoBackupTimer);
    autoBackupTimer = setTimeout(() => {
      autoBackupTimer = null;
      const uniqueReasons = Array.from(new Set(pendingAutoReasons)).slice(0, 3);
      pendingAutoReasons = [];
      try {
        const record = createBackupNow({
          trigger: 'auto',
          label: 'Auto-Backup (After Changes)',
          reason: uniqueReasons.join('; ') || 'Configuration updated',
          scopes: [...ALL_SCOPES],
        });
        if (settings.autoCopyToGoogleDrive) {
          void copyBackupsToGoogleDrive([record.filename]).catch((err) => {
            deps.appendConsoleLog(
              'dvswitch-webgui.service',
              'WARN',
              `Auto-copy to Google Drive skipped: ${(err as Error).message}`
            );
          });
        }
      } catch (err) {
        deps.appendConsoleLog(
          'dvswitch-webgui.service',
          'WARN',
          `Auto-backup skipped: ${(err as Error).message}`
        );
      }
    }, 3500);
  };

  const isRestoreFileAllowed = (entry: BackupFileEntry): boolean => {
    if (!isSafeRelPath(entry.relPath)) return false;
    const baseName = path.posix.basename(entry.relPath);
    switch (entry.rootKey) {
      case 'console-state':
        return entry.relPath === path.basename(deps.stateFile);
      case 'console-users':
        return entry.relPath === path.basename(deps.usersFile);
      case 'console-deployed':
        return !entry.relPath.endsWith('.dvsbak.gz');
      case 'dvswitch-analog-bridge':
      case 'dvswitch-mmdvm-bridge':
      case 'dvswitch-ysf-gateway':
      case 'dvswitch-p25-gateway':
      case 'dvswitch-nxdn-gateway':
      case 'dvswitch-analog-reflector':
      case 'dvswitch-p25-reflector':
      case 'dvswitch-ysf-reflector':
        return /\.(ini|json|txt|db)$/i.test(baseName);
      case 'dvswitch-qx18b':
        return /\.(ini|py)$/i.test(baseName);
      case 'dvswitch-default-env':
        return !entry.relPath.includes('/') && baseName.startsWith('md380-emu');
      case 'dvswitch-systemd':
        return (
          !entry.relPath.includes('/') &&
          (baseName.endsWith('.service') || baseName.endsWith('.timer')) &&
          ALLOWED_SYSTEMD_PREFIXES.some((p) => baseName.startsWith(p))
        );
      case 'asl-asterisk':
        if (entry.relPath.startsWith('rpt.d/') && baseName.endsWith('.conf')) return true;
        if (!entry.relPath.includes('/') && ALLOWED_ASTERISK_FILES.has(baseName)) return true;
        if (
          !entry.relPath.includes('/') &&
          baseName.startsWith('simpleusb_tune_') &&
          baseName.endsWith('.conf')
        ) {
          return true;
        }
        return false;
      case 'asl-allmon3':
        return /\.(ini|conf)$/i.test(baseName);
      case 'piper-state':
        return entry.relPath === 'announcements-state.json';
      case 'piper-audio':
        return /\.(ulaw|ul|wav|mp3|ogg|gsm|cron|json|txt)$/i.test(baseName);
      case 'piper-cron':
        return entry.relPath === 'dvswitch-announcements';
      default:
        return false;
    }
  };

  // --------------------------------------------------------------------------
  // FAT32 USB Thumb Drive Helpers (Linux lsblk + safe mount/copy/import)
  // --------------------------------------------------------------------------
  interface LsblkNode {
    name?: string;
    kname?: string;
    path?: string;
    fstype?: string | null;
    label?: string | null;
    uuid?: string | null;
    size?: number | string | null;
    mountpoint?: string | null;
    rm?: boolean | number | string | null;
    tran?: string | null;
    model?: string | null;
    vendor?: string | null;
    children?: LsblkNode[];
  }

  const listUsbBackupFilesInMount = (mountPoint: string): UsbFat32BackupFile[] => {
    const folder = path.join(mountPoint, USB_BACKUP_SUBDIR);
    if (!fs.existsSync(folder)) return [];
    const files: UsbFat32BackupFile[] = [];
    try {
      for (const name of fs.readdirSync(folder)) {
        if (!SAFE_BACKUP_FILENAME_RE.test(name)) continue;
        const full = path.join(folder, name);
        const stat = fs.statSync(full);
        if (!stat.isFile()) continue;
        files.push({
          filename: name,
          sizeBytes: stat.size,
          modifiedAt: stat.mtime.toISOString(),
        });
      }
      files.sort((a, b) => new Date(b.modifiedAt).getTime() - new Date(a.modifiedAt).getTime());
    } catch {
      // Non-fatal
    }
    return files;
  };

  const scanFat32UsbDrives = async (): Promise<UsbScanResponse> => {
    const mode = deps.isLiveMode() ? 'live-debian' : 'workbench';
    const drives: UsbFat32Drive[] = [];

    if (process.platform !== 'linux') {
      return {
        scannedAt: new Date().toISOString(),
        mode,
        drives: [],
        note: 'FAT32 USB drive scanning requires a Linux host (Debian 13 / Raspberry Pi).',
      };
    }

    try {
      const { stdout } = await execFileAsync(
        'lsblk',
        [
          '-J',
          '-b',
          '-o',
          'NAME,KNAME,PATH,FSTYPE,LABEL,UUID,SIZE,MOUNTPOINT,RM,TRAN,MODEL,VENDOR',
        ],
        { timeout: 6000 }
      );
      const parsed = JSON.parse(stdout) as { blockdevices?: LsblkNode[] };
      const devices = Array.isArray(parsed.blockdevices) ? parsed.blockdevices : [];

      const visit = (
        node: LsblkNode,
        inheritedRemovable: boolean,
        inheritedUsb: boolean,
        inheritedModel: string,
        inheritedVendor: string
      ) => {
        const isRm =
          inheritedRemovable || node.rm === true || node.rm === 1 || node.rm === '1';
        const isUsb = inheritedUsb || String(node.tran ?? '').toLowerCase() === 'usb';
        const model = String(node.model ?? '').trim() || inheritedModel;
        const vendor = String(node.vendor ?? '').trim() || inheritedVendor;
        const fsType = String(node.fstype ?? '').toLowerCase().trim();
        const devPath = String(node.path ?? (node.name ? `/dev/${node.name}` : '')).trim();
        const mountPoint = node.mountpoint ? String(node.mountpoint).trim() : null;

        // Linux reports FAT32 thumb drives as fstype "vfat" (or "fat32")
        const isFat32 = fsType === 'vfat' || fsType === 'fat32';
        if (isFat32 && (isRm || isUsb) && SAFE_USB_DEVICE_RE.test(devPath)) {
          // Never include the system boot/EFI partition (typically mounted at /boot or /boot/firmware)
          const isSystemBoot =
            mountPoint !== null &&
            (mountPoint === '/boot' ||
              mountPoint.startsWith('/boot/') ||
              mountPoint === '/efi' ||
              mountPoint === '/');
          if (!isSystemBoot) {
            drives.push({
              device: devPath,
              label: String(node.label ?? '').trim() || 'FAT32 USB Drive',
              uuid: String(node.uuid ?? '').trim(),
              fsType: 'FAT32 (vfat)',
              sizeBytes: Number(node.size ?? 0) || 0,
              model: model || 'USB Mass Storage',
              vendor: vendor || 'USB',
              mountPoint,
              mounted: Boolean(mountPoint),
              backupFolder: mountPoint
                ? path.join(mountPoint, USB_BACKUP_SUBDIR)
                : `/${USB_BACKUP_SUBDIR}`,
              existingBackups: mountPoint ? listUsbBackupFilesInMount(mountPoint) : [],
            });
          }
        }

        if (Array.isArray(node.children)) {
          for (const child of node.children) {
            visit(child, isRm, isUsb, model, vendor);
          }
        }
      };

      for (const dev of devices) {
        visit(dev, false, false, '', '');
      }
    } catch (err) {
      return {
        scannedAt: new Date().toISOString(),
        mode,
        drives: [],
        note:
          mode === 'workbench'
            ? 'No physical FAT32 USB drives attached in preview mode. On your Debian 13 / Raspberry Pi host, Scan USB Drives detects FAT32 thumb drives automatically.'
            : `Unable to scan block devices via lsblk: ${(err as Error).message}`,
      };
    }

    return {
      scannedAt: new Date().toISOString(),
      mode,
      drives,
      note:
        drives.length === 0
          ? mode === 'workbench'
            ? 'No physical FAT32 USB thumb drives detected in preview mode. Insert a FAT32-formatted USB drive on your Debian 13 host and click Scan USB Drives.'
            : 'No removable FAT32 (vfat) USB thumb drives detected. Insert a FAT32-formatted USB drive and click Scan USB Drives again.'
          : undefined,
    };
  };

  const withMountedFat32Drive = async <T>(
    device: string,
    fn: (mountPoint: string) => Promise<T>
  ): Promise<T> => {
    if (!SAFE_USB_DEVICE_RE.test(device)) {
      throw new Error('Invalid USB block device path.');
    }
    const scan = await scanFat32UsbDrives();
    const matched = scan.drives.find((d) => d.device === device);
    if (!matched) {
      throw new Error(
        `Device ${device} is not currently detected as a removable FAT32 USB drive. Re-scan and try again.`
      );
    }

    if (matched.mountPoint) {
      const result = await fn(matched.mountPoint);
      try {
        await execFileAsync('sync', [], { timeout: 10000 });
      } catch {
        // Non-fatal
      }
      return result;
    }

    if (typeof process.getuid !== 'function' || process.getuid() !== 0) {
      throw new Error(
        `USB drive ${device} is not mounted. Mount it manually or run DVSwitch Console as root on Debian 13 to auto-mount FAT32 drives.`
      );
    }

    fs.mkdirSync(USB_TEMP_MOUNT_POINT, { recursive: true, mode: 0o755 });
    await execFileAsync(
      'mount',
      ['-t', 'vfat', '-o', 'rw,nosuid,nodev,noexec,umask=0022', matched.device, USB_TEMP_MOUNT_POINT],
      { timeout: 10000 }
    );
    try {
      const result = await fn(USB_TEMP_MOUNT_POINT);
      try {
        await execFileAsync('sync', [], { timeout: 10000 });
      } catch {
        // Non-fatal
      }
      return result;
    } finally {
      try {
        await execFileAsync('umount', [USB_TEMP_MOUNT_POINT], { timeout: 10000 });
      } catch {
        // Non-fatal
      }
    }
  };

  // --------------------------------------------------------------------------
  // Server-Side Personal Google Drive Helpers (via rclone — no Firebase needed)
  // --------------------------------------------------------------------------
  const getSafeGdriveConfig = () => {
    const remote =
      settings.googleDriveRemote && SAFE_RCLONE_REMOTE_RE.test(settings.googleDriveRemote)
        ? settings.googleDriveRemote
        : DEFAULT_GDRIVE_REMOTE;
    const folder =
      settings.googleDriveFolder && SAFE_GDRIVE_FOLDER_RE.test(settings.googleDriveFolder)
        ? settings.googleDriveFolder
        : DEFAULT_GDRIVE_FOLDER;
    return { remote, folder };
  };

  const inspectRcloneGoogleDrive = async (): Promise<GoogleDriveStatusResponse> => {
    const mode = deps.isLiveMode() ? 'live-debian' : 'workbench';
    const { remote: preferredRemote, folder } = getSafeGdriveConfig();

    let rcloneInstalled = false;
    let rcloneVersion: string | null = null;
    try {
      const { stdout } = await execFileAsync('rclone', ['version'], { timeout: 5000 });
      rcloneInstalled = true;
      const firstLine = stdout.split('\n')[0]?.trim() || 'rclone';
      rcloneVersion = firstLine;
    } catch {
      rcloneInstalled = false;
    }

    if (!rcloneInstalled) {
      return {
        checkedAt: new Date().toISOString(),
        mode,
        rcloneInstalled: false,
        rcloneVersion: null,
        configuredRemotes: [],
        activeRemote: preferredRemote,
        folderName: folder,
        connected: false,
        files: [],
        note:
          mode === 'live-debian'
            ? 'rclone is not installed yet on this Debian/Raspberry Pi host. Click "Install rclone" below (or run: sudo apt-get install -y rclone) to connect your personal Google Drive.'
            : 'On your Raspberry Pi / Debian 13 server, DVSwitch Console uses rclone to back up directly to your personal Google Drive (no Firebase or domain name required).',
      };
    }

    const configuredRemotes: string[] = [];
    try {
      const { stdout } = await execFileAsync('rclone', ['listremotes', '--long'], {
        timeout: 6000,
      });
      for (const rawLine of stdout.split('\n')) {
        const line = rawLine.trim();
        if (!line) continue;
        const match = line.match(/^([a-zA-Z0-9_-]+):\s+(\S+)/);
        if (match && match[2].toLowerCase() === 'drive' && SAFE_RCLONE_REMOTE_RE.test(match[1])) {
          configuredRemotes.push(match[1]);
        }
      }
    } catch {
      // No remotes configured yet
    }

    const activeRemote = configuredRemotes.includes(preferredRemote)
      ? preferredRemote
      : configuredRemotes[0] || preferredRemote;
    const connected = configuredRemotes.includes(activeRemote);

    if (!connected) {
      return {
        checkedAt: new Date().toISOString(),
        mode,
        rcloneInstalled: true,
        rcloneVersion,
        configuredRemotes,
        activeRemote,
        folderName: folder,
        connected: false,
        files: [],
        note: 'rclone is installed. Connect your personal Google Drive below using the 2-step headless authorization.',
      };
    }

    const files: GoogleDriveBackupFile[] = [];
    let note: string | undefined;
    try {
      const { stdout } = await execFileAsync(
        'rclone',
        ['lsjson', `${activeRemote}:${folder}`, '--files-only'],
        { timeout: 25000 }
      );
      const parsed = JSON.parse(stdout || '[]') as {
        Name?: string;
        Size?: number;
        ModTime?: string;
      }[];
      if (Array.isArray(parsed)) {
        for (const item of parsed) {
          const name = String(item.Name ?? '').trim();
          if (!SAFE_BACKUP_FILENAME_RE.test(name)) continue;
          files.push({
            name,
            sizeBytes: Number(item.Size ?? 0) || 0,
            modifiedTime: String(item.ModTime ?? new Date().toISOString()),
          });
        }
        files.sort((a, b) => new Date(b.modifiedTime).getTime() - new Date(a.modifiedTime).getTime());
      }
    } catch (err) {
      const msg = (err as Error).message || '';
      if (!msg.toLowerCase().includes('directory not found') && !msg.toLowerCase().includes('not found')) {
        note = `Google Drive folder check notice: ${msg.slice(0, 180)}`;
      }
    }

    return {
      checkedAt: new Date().toISOString(),
      mode,
      rcloneInstalled: true,
      rcloneVersion,
      configuredRemotes,
      activeRemote,
      folderName: folder,
      connected: true,
      files,
      note,
    };
  };

  const copyBackupsToGoogleDrive = async (
    filenames: string[]
  ): Promise<{ remote: string; folder: string; copiedFiles: string[] }> => {
    const status = await inspectRcloneGoogleDrive();
    if (!status.rcloneInstalled || !status.connected) {
      throw new Error('Personal Google Drive (rclone) is not connected yet.');
    }
    const validFiles = filenames.filter((f) => SAFE_BACKUP_FILENAME_RE.test(f));
    if (validFiles.length === 0) {
      throw new Error('No valid backup files selected.');
    }
    const remoteDir = `${status.activeRemote}:${status.folderName}`;
    await execFileAsync('rclone', ['mkdir', remoteDir], { timeout: 20000 });
    const copiedFiles: string[] = [];
    for (const fname of validFiles) {
      const srcPath = resolveConfinedPath(backupDir, fname);
      if (!srcPath || !fs.existsSync(srcPath)) continue;
      await execFileAsync('rclone', ['copyto', srcPath, `${remoteDir}/${fname}`], {
        timeout: 120000,
      });
      copiedFiles.push(fname);
    }
    deps.appendConsoleLog(
      'dvswitch-webgui.service',
      'INFO',
      `Copied ${copiedFiles.length} backup(s) to Google Drive (${remoteDir})`
    );
    return { remote: status.activeRemote, folder: status.folderName, copiedFiles };
  };

  const extractValidatedRcloneToken = (rawInput: string): string => {
    const trimmed = String(rawInput ?? '').trim();
    if (!trimmed) {
      throw new Error('Paste the JSON token printed by `rclone authorize "drive"`.');
    }
    const startIdx = trimmed.indexOf('{');
    const endIdx = trimmed.lastIndexOf('}');
    if (startIdx === -1 || endIdx === -1 || endIdx <= startIdx) {
      throw new Error(
        'Could not find a valid JSON token block ({ ... }). Copy the entire {...} token output from rclone authorize "drive".'
      );
    }
    const jsonSlice = trimmed.slice(startIdx, endIdx + 1);
    let parsed: Record<string, unknown>;
    try {
      const obj = JSON.parse(jsonSlice);
      if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
        throw new Error('Token must be a JSON object.');
      }
      parsed = obj as Record<string, unknown>;
    } catch {
      throw new Error('Invalid JSON token format. Paste the exact {...} output from rclone authorize.');
    }
    const hasAccess = typeof parsed.access_token === 'string' && parsed.access_token.length > 10;
    const hasRefresh = typeof parsed.refresh_token === 'string' && parsed.refresh_token.length > 10;
    if (!hasAccess && !hasRefresh) {
      throw new Error('Token JSON is missing access_token / refresh_token fields.');
    }
    return JSON.stringify(parsed);
  };

  const sanitizeRcloneError = (err: unknown): string => {
    const execErr = err as { stderr?: string; message?: string };
    const rawDetail = String(execErr?.stderr || execErr?.message || 'Unknown error');
    const redacted = rawDetail
      .replace(/Command failed:[^\n]*/gi, 'rclone command failed')
      .replace(/"(access_token|refresh_token)"\s*:\s*"[^"]*"/gi, '"$1":"[redacted]"')
      .replace(/(code|token)=[^&\s]+/gi, '$1=[redacted]');

    const lines = redacted
      .split(/\r?\n/)
      .map((l) => l.replace(/^<\d+>/, '').trim())
      .filter((l) => l.length > 0);

    // Prefer actual error/failure lines over harmless startup NOTICE lines
    const errorLines = lines.filter((l) =>
      /\b(ERROR|CRITICAL|FATAL|Failed|failed|invalid_grant|invalid_client|unauthorized|access_denied|403|401|400|timed out|refused|in use|denied)\b/i.test(
        l
      )
    );
    const nonNoticeLines = lines.filter((l) => !/^NOTICE\s*:/i.test(l));
    const chosen =
      errorLines.length > 0
        ? errorLines.slice(-3).join(' | ')
        : nonNoticeLines.length > 0
        ? nonNoticeLines.slice(-3).join(' | ')
        : lines.slice(-2).join(' | ');

    const trimmed = chosen.trim();
    if (!trimmed) return 'Check network access and try again.';
    return trimmed.length > 360 ? trimmed.slice(-360) : trimmed;
  };

  const buildCleanRcloneEnv = (): NodeJS.ProcessEnv => {
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      BROWSER: '/bin/true',
      DISPLAY: '',
    };
    delete env.JOURNAL_STREAM;
    return env;
  };

  const ensureRcloneConfigFile = async () => {
    try {
      await execFileAsync('rclone', ['config', 'touch'], {
        timeout: 6000,
        env: buildCleanRcloneEnv(),
      });
    } catch {
      // Non-fatal: rclone will create its config on first write
    }
  };

  const saveRcloneRemoteWithToken = async (
    remoteName: string,
    folderName: string,
    cleanToken: string
  ): Promise<GoogleDriveStatusResponse> => {
    await ensureRcloneConfigFile();
    const env = buildCleanRcloneEnv();
    try {
      await execFileAsync(
        'rclone',
        ['config', 'create', remoteName, 'drive', 'token', cleanToken, 'scope', 'drive', '--non-interactive'],
        { timeout: 15000, env }
      );
    } catch (err) {
      const msg = String((err as Error).message || '').toLowerCase();
      if (msg.includes('unknown flag') && msg.includes('non-interactive')) {
        await execFileAsync(
          'rclone',
          ['config', 'create', remoteName, 'drive', 'token', cleanToken, 'scope', 'drive'],
          { timeout: 15000, env }
        );
      } else {
        throw err;
      }
    }
    await execFileAsync('rclone', ['mkdir', `${remoteName}:${folderName}`], {
      timeout: 25000,
      env,
    });
    settings = {
      ...settings,
      googleDriveRemote: remoteName,
      googleDriveFolder: folderName,
    };
    saveSettings();
    deps.appendConsoleLog(
      'dvswitch-webgui.service',
      'INFO',
      `Connected personal Google Drive remote "${remoteName}" (folder /${folderName})`
    );
    return inspectRcloneGoogleDrive();
  };

  // Hardcoded strictly to 127.0.0.1 loopback for talking only to our local rclone authorize server
  const localLoopbackGet = (
    port: number,
    pathAndQuery: string,
    timeoutMs = 10000
  ): Promise<{ statusCode: number; location: string | null; body: string }> =>
    new Promise((resolve, reject) => {
      if (!Number.isInteger(port) || port < 1024 || port > 65535) {
        reject(new Error('Invalid local rclone auth port.'));
        return;
      }
      const req = http.request(
        {
          hostname: '127.0.0.1',
          port,
          path: pathAndQuery,
          method: 'GET',
          agent: false,
          headers: { Connection: 'close' },
          timeout: timeoutMs,
        },
        (res) => {
          let body = '';
          res.setEncoding('utf8');
          res.on('data', (chunk: string) => {
            if (body.length < 16384) body += chunk;
          });
          res.on('end', () => {
            const loc = res.headers.location;
            resolve({
              statusCode: res.statusCode ?? 0,
              location: typeof loc === 'string' ? loc : null,
              body,
            });
          });
        }
      );
      req.on('timeout', () => {
        req.destroy(new Error('Timed out waiting for local rclone auth server.'));
      });
      req.on('error', (err) => reject(err));
      req.end();
    });

  interface PendingGdriveAuth {
    id: string;
    child: ChildProcess;
    port: number;
    expectedState: string;
    googleAuthUrl: string;
    remoteName: string;
    folderName: string;
    startedAt: number;
    timeoutHandle: NodeJS.Timeout;
    stdoutBuf: string;
    stderrBuf: string;
    exited: boolean;
    exitCode: number | null;
    completed: boolean;
    error: string | null;
    finalizingPromise: Promise<GoogleDriveStatusResponse> | null;
    waiters: Array<() => void>;
  }

  let pendingGdriveAuth: PendingGdriveAuth | null = null;

  const cancelPendingGdriveAuth = (keepCompleted = false) => {
    const current = pendingGdriveAuth;
    if (!current) return;
    if (keepCompleted && current.completed) return;
    clearTimeout(current.timeoutHandle);
    if (!current.exited && !current.child.killed) {
      try {
        current.child.kill('SIGTERM');
      } catch {
        // Non-fatal
      }
    }
    pendingGdriveAuth = null;
  };

  const finalizePendingAuth = (session: PendingGdriveAuth): Promise<GoogleDriveStatusResponse> => {
    if (session.finalizingPromise) return session.finalizingPromise;
    session.finalizingPromise = (async () => {
      const tokenSource = session.stdoutBuf.includes('"access_token"')
        ? session.stdoutBuf
        : `${session.stdoutBuf}\n${session.stderrBuf}`;
      const cleanToken = extractValidatedRcloneToken(tokenSource);
      const status = await saveRcloneRemoteWithToken(
        session.remoteName,
        session.folderName,
        cleanToken
      );
      session.completed = true;
      session.error = null;
      clearTimeout(session.timeoutHandle);
      return status;
    })().catch((err) => {
      session.error = sanitizeRcloneError(err);
      throw err;
    });
    return session.finalizingPromise;
  };

  const spawnRcloneAuthorizeAttempt = (
    remoteName: string,
    folderName: string,
    useNoOpenFlag: boolean
  ): Promise<PendingGdriveAuth> =>
    new Promise((resolve, reject) => {
      const args = useNoOpenFlag
        ? ['authorize', 'drive', '--auth-no-open-browser']
        : ['authorize', 'drive'];
      const child = spawn('rclone', args, {
        env: buildCleanRcloneEnv(),
        stdio: ['ignore', 'pipe', 'pipe'],
      });

      const sessionId = crypto.randomBytes(12).toString('hex');
      let settled = false;
      let stdoutBuf = '';
      let stderrBuf = '';

      const startupTimer = setTimeout(() => {
        if (settled) return;
        settled = true;
        try {
          child.kill('SIGTERM');
        } catch {
          // Non-fatal
        }
        reject(new Error('Timed out waiting for rclone to start Google sign-in server.'));
      }, 15000);

      const handleChunk = (chunk: Buffer, isStdout: boolean) => {
        const text = chunk.toString('utf8');
        if (isStdout) {
          stdoutBuf += text;
        } else {
          stderrBuf += text;
        }
        if (pendingGdriveAuth && pendingGdriveAuth.id === sessionId) {
          pendingGdriveAuth.stdoutBuf = stdoutBuf;
          pendingGdriveAuth.stderrBuf = stderrBuf;
        }
        if (settled) return;

        const combined = `${stdoutBuf}\n${stderrBuf}`;
        const match = combined.match(
          /http:\/\/(?:127\.0\.0\.1|localhost):(\d+)\/auth\?state=([A-Za-z0-9._~%=+-]+)/
        );
        if (!match) return;

        settled = true;
        clearTimeout(startupTimer);
        const port = Number(match[1]);
        const expectedState = decodeURIComponent(match[2]);

        void (async () => {
          try {
            const redirectResp = await localLoopbackGet(
              port,
              `/auth?state=${encodeURIComponent(expectedState)}`,
              8000
            );
            const googleAuthUrl = redirectResp.location || '';
            if (!googleAuthUrl.startsWith('https://accounts.google.com/')) {
              throw new Error(
                'rclone did not return a Google sign-in URL. Ensure rclone is up to date.'
              );
            }

            const timeoutHandle = setTimeout(() => {
              if (pendingGdriveAuth && pendingGdriveAuth.id === sessionId) {
                cancelPendingGdriveAuth(false);
              }
            }, 5 * 60 * 1000);

            const session: PendingGdriveAuth = {
              id: sessionId,
              child,
              port,
              expectedState,
              googleAuthUrl,
              remoteName,
              folderName,
              startedAt: Date.now(),
              timeoutHandle,
              stdoutBuf,
              stderrBuf,
              exited: false,
              exitCode: null,
              completed: false,
              error: null,
              finalizingPromise: null,
              waiters: [],
            };
            pendingGdriveAuth = session;
            resolve(session);
          } catch (err) {
            try {
              child.kill('SIGTERM');
            } catch {
              // Non-fatal
            }
            reject(err);
          }
        })();
      };

      child.stdout.on('data', (c: Buffer) => handleChunk(c, true));
      child.stderr.on('data', (c: Buffer) => handleChunk(c, false));

      child.on('error', (err) => {
        clearTimeout(startupTimer);
        if (!settled) {
          settled = true;
          reject(err);
        }
      });

      child.on('close', (code) => {
        clearTimeout(startupTimer);
        if (!settled) {
          settled = true;
          const detail = stderrBuf.trim() || `rclone exited with code ${code ?? -1}`;
          reject(new Error(detail));
          return;
        }
        const active = pendingGdriveAuth;
        if (active && active.id === sessionId) {
          active.exited = true;
          active.exitCode = code;
          active.stdoutBuf = stdoutBuf;
          active.stderrBuf = stderrBuf;
          const combinedOut = `${stdoutBuf}\n${stderrBuf}`;
          if (code === 0 && combinedOut.includes('"access_token"')) {
            void finalizePendingAuth(active).catch(() => {
              // Error recorded on active.error
            });
          } else if (code !== 0 && !active.completed) {
            const detail = sanitizeRcloneError(
              new Error(stderrBuf.trim() || stdoutBuf.trim() || `rclone authorization exited (code ${code ?? -1}).`)
            );
            active.error = detail;
            deps.appendConsoleLog(
              'dvswitch-webgui.service',
              'WARN',
              `rclone Google Drive auth exited (code ${code ?? -1}): ${detail}`
            );
          }
          const notifyList = active.waiters.splice(0, active.waiters.length);
          for (const wake of notifyList) wake();
        }
      });
    });

  const startRcloneBrowserAuth = async (
    remoteName: string,
    folderName: string
  ): Promise<GoogleDriveAuthSession> => {
    await ensureRcloneConfigFile();
    const hadPrevious = Boolean(pendingGdriveAuth);
    cancelPendingGdriveAuth(false);
    if (hadPrevious) {
      await new Promise((r) => setTimeout(r, 300));
    }

    let session: PendingGdriveAuth;
    try {
      session = await spawnRcloneAuthorizeAttempt(remoteName, folderName, true);
    } catch (err) {
      const msg = String((err as Error).message || '').toLowerCase();
      if (msg.includes('unknown flag') && msg.includes('auth-no-open-browser')) {
        session = await spawnRcloneAuthorizeAttempt(remoteName, folderName, false);
      } else {
        throw err;
      }
    }

    return {
      sessionId: session.id,
      googleAuthUrl: session.googleAuthUrl,
      remoteName: session.remoteName,
      folderName: session.folderName,
      expiresInSeconds: 300,
    };
  };

  // --------------------------------------------------------------------------
  // REST API Routes (/api/backups/*) — Admin-only
  // --------------------------------------------------------------------------
  app.get('/api/backups', (req, res) => {
    if (!requireAdmin(req, res)) return;
    const response: BackupListResponse = {
      backupDir,
      mode: deps.isLiveMode() ? 'live-debian' : 'workbench',
      settings,
      lastAutoBackupAt,
      backups: listBackups(),
    };
    res.json(response);
  });

  app.put('/api/backups/settings', (req, res) => {
    if (!requireAdmin(req, res)) return;
    const body = (req.body ?? {}) as Partial<BackupSettings>;
    const nextMax = Number(body.maxAutoBackups);
    const rawRemote =
      typeof body.googleDriveRemote === 'string' ? body.googleDriveRemote.trim() : '';
    const rawFolder =
      typeof body.googleDriveFolder === 'string' ? body.googleDriveFolder.trim() : '';
    settings = {
      autoBackupOnChange:
        typeof body.autoBackupOnChange === 'boolean'
          ? body.autoBackupOnChange
          : settings.autoBackupOnChange,
      maxAutoBackups:
        Number.isInteger(nextMax) && nextMax >= 3 && nextMax <= 100
          ? nextMax
          : settings.maxAutoBackups,
      autoCopyToGoogleDrive:
        typeof body.autoCopyToGoogleDrive === 'boolean'
          ? body.autoCopyToGoogleDrive
          : Boolean(settings.autoCopyToGoogleDrive),
      googleDriveRemote:
        rawRemote && SAFE_RCLONE_REMOTE_RE.test(rawRemote)
          ? rawRemote
          : settings.googleDriveRemote || DEFAULT_GDRIVE_REMOTE,
      googleDriveFolder:
        rawFolder && SAFE_GDRIVE_FOLDER_RE.test(rawFolder)
          ? rawFolder
          : settings.googleDriveFolder || DEFAULT_GDRIVE_FOLDER,
    };
    saveSettings();
    pruneAutoBackups();
    res.json(settings);
  });

  app.post('/api/backups/create', (req, res) => {
    if (!requireAdmin(req, res)) return;
    const body = (req.body ?? {}) as {
      label?: string;
      reason?: string;
      scopes?: BackupScope[];
    };
    try {
      const record = createBackupNow({
        trigger: 'manual',
        label: body.label || 'Manual Backup',
        reason: body.reason || 'Manual snapshot from Backup & Restore',
        scopes: normalizeScopes(body.scopes),
      });
      res.status(201).json(record);
    } catch (err) {
      res.status(500).json({ error: `Failed to create backup: ${(err as Error).message}` });
    }
  });

  app.get('/api/backups/:filename/download', (req, res) => {
    if (!requireAdmin(req, res)) return;
    const filename = String(req.params.filename ?? '').trim();
    if (!SAFE_BACKUP_FILENAME_RE.test(filename)) {
      res.status(400).json({ error: 'Invalid backup filename.' });
      return;
    }
    const targetPath = resolveConfinedPath(backupDir, filename);
    if (!targetPath || !fs.existsSync(targetPath)) {
      res.status(404).json({ error: 'Backup file not found.' });
      return;
    }
    res.setHeader('Content-Type', 'application/gzip');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    fs.createReadStream(targetPath).pipe(res);
  });

  app.delete('/api/backups/:filename', (req, res) => {
    if (!requireAdmin(req, res)) return;
    const filename = String(req.params.filename ?? '').trim();
    if (!SAFE_BACKUP_FILENAME_RE.test(filename)) {
      res.status(400).json({ error: 'Invalid backup filename.' });
      return;
    }
    const targetPath = resolveConfinedPath(backupDir, filename);
    if (!targetPath || !fs.existsSync(targetPath)) {
      res.status(404).json({ error: 'Backup file not found.' });
      return;
    }
    try {
      fs.unlinkSync(targetPath);
      deps.appendConsoleLog('dvswitch-webgui.service', 'INFO', `Deleted local backup ${filename}`);
      res.json({ ok: true, filename });
    } catch (err) {
      res.status(500).json({ error: `Unable to delete backup: ${(err as Error).message}` });
    }
  });

  app.post(
    '/api/backups/upload',
    (req, res, next) => {
      // Allow up to 36MB base64 JSON upload for backup archives (28MB binary max)
      next();
    },
    (req, res) => {
      if (!requireAdmin(req, res)) return;
      const body = (req.body ?? {}) as {
        filename?: string;
        contentBase64?: string;
        source?: BackupTrigger;
      };
      const rawBase64 = String(body.contentBase64 ?? '').trim();
      if (!rawBase64) {
        res.status(400).json({ error: 'Backup file content is required.' });
        return;
      }
      let compressed: Buffer;
      try {
        compressed = Buffer.from(rawBase64, 'base64');
        parseArchiveBuffer(compressed);
      } catch (err) {
        res.status(400).json({ error: `Invalid backup archive: ${(err as Error).message}` });
        return;
      }

      const requestedName = String(body.filename ?? '').trim();
      const baseSlug = requestedName
        .replace(/\.dvsbak\.gz$/i, '')
        .replace(/[^a-zA-Z0-9._-]/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 64);
      const stamp = formatFat32Timestamp(new Date());
      const sourcePrefix = body.source === 'gdrive' ? 'gdrive' : 'uploaded';
      let finalName =
        SAFE_BACKUP_FILENAME_RE.test(requestedName) && !fs.existsSync(path.join(backupDir, requestedName))
          ? requestedName
          : `dvs-${sourcePrefix}-${baseSlug || 'import'}-${stamp}.dvsbak.gz`;
      if (!SAFE_BACKUP_FILENAME_RE.test(finalName)) {
        finalName = `dvs-${sourcePrefix}-${stamp}-${crypto.randomBytes(2).toString('hex')}.dvsbak.gz`;
      }

      const targetPath = resolveConfinedPath(backupDir, finalName);
      if (!targetPath) {
        res.status(400).json({ error: 'Could not resolve destination path for uploaded backup.' });
        return;
      }
      fs.mkdirSync(backupDir, { recursive: true, mode: 0o750 });
      fs.writeFileSync(targetPath, compressed, { mode: 0o600 });
      const record = readBackupRecordFromFile(finalName);
      if (!record) {
        res.status(500).json({ error: 'Saved backup could not be verified.' });
        return;
      }
      deps.appendConsoleLog(
        'dvswitch-webgui.service',
        'INFO',
        `Imported backup ${finalName} (${record.fileCount} files)`
      );
      res.status(201).json(record);
    }
  );

  app.post('/api/backups/restore', async (req, res) => {
    if (!requireAdmin(req, res)) return;
    const body = (req.body ?? {}) as {
      filename?: string;
      scopes?: BackupScope[];
      createSafetyBackup?: boolean;
    };
    const filename = String(body.filename ?? '').trim();
    if (!SAFE_BACKUP_FILENAME_RE.test(filename)) {
      res.status(400).json({ error: 'Invalid backup filename.' });
      return;
    }
    const targetPath = resolveConfinedPath(backupDir, filename);
    if (!targetPath || !fs.existsSync(targetPath)) {
      res.status(404).json({ error: 'Backup archive not found.' });
      return;
    }

    let payload: BackupArchivePayload;
    try {
      const buf = fs.readFileSync(targetPath);
      payload = parseArchiveBuffer(buf).payload;
    } catch (err) {
      res.status(400).json({ error: `Archive integrity check failed: ${(err as Error).message}` });
      return;
    }

    const requestedScopes = normalizeScopes(body.scopes ?? payload.scopes);
    const scopeSet = new Set(requestedScopes);
    const rootMap = getRootDirectoryMap();
    const live = deps.isLiveMode();

    let safetyBackupFilename: string | null = null;
    if (body.createSafetyBackup !== false) {
      try {
        const safety = createBackupNow({
          trigger: 'pre-restore',
          label: `Pre-Restore Safety Backup`,
          reason: `Automatic snapshot before restoring ${filename}`,
          scopes: [...ALL_SCOPES],
        });
        safetyBackupFilename = safety.filename;
      } catch {
        // Continue restore even if safety snapshot failed
      }
    }

    const restoredFiles: string[] = [];
    const skippedFiles: string[] = [];
    const warnings: string[] = [];

    suppressAutoBackup = true;
    try {
      for (const entry of payload.files) {
        if (!scopeSet.has(entry.scope)) continue;
        if (!isRestoreFileAllowed(entry)) {
          skippedFiles.push(`${entry.rootKey}:${entry.relPath} (disallowed path)`);
          continue;
        }
        // On workbench mode, skip live Linux /opt and /etc system roots safely
        if (
          !live &&
          entry.rootKey !== 'console-state' &&
          entry.rootKey !== 'console-users' &&
          entry.rootKey !== 'console-deployed' &&
          entry.rootKey !== 'piper-state' &&
          entry.rootKey !== 'piper-audio'
        ) {
          skippedFiles.push(`${entry.rootKey}:${entry.relPath} (workbench mode)`);
          continue;
        }

        const baseDir = rootMap[entry.rootKey];
        const destPath = resolveConfinedPath(baseDir, entry.relPath);
        if (!destPath) {
          skippedFiles.push(`${entry.rootKey}:${entry.relPath} (path outside boundary)`);
          continue;
        }

        const fileBuf =
          entry.encoding === 'base64'
            ? Buffer.from(entry.content, 'base64')
            : Buffer.from(entry.content, 'utf8');

        if (entry.sha256 && sha256Buffer(fileBuf) !== entry.sha256) {
          warnings.push(`Checksum mismatch for ${entry.relPath} — skipped for safety.`);
          skippedFiles.push(`${entry.rootKey}:${entry.relPath} (checksum mismatch)`);
          continue;
        }

        try {
          fs.mkdirSync(path.dirname(destPath), { recursive: true, mode: 0o755 });
          const safeMode =
            entry.rootKey === 'console-users'
              ? 0o600
              : entry.mode && entry.mode >= 0o600 && entry.mode <= 0o755
              ? entry.mode
              : 0o644;
          fs.writeFileSync(destPath, fileBuf, { mode: safeMode });
          restoredFiles.push(destPath);
        } catch (err) {
          warnings.push(`Could not restore ${destPath}: ${(err as Error).message}`);
          skippedFiles.push(destPath);
        }
      }

      if (scopeSet.has('piper-announcements')) {
        try {
          deps.onAnnouncementsRestored();
        } catch (err) {
          warnings.push(`Piper Announcements reload warning: ${(err as Error).message}`);
        }
      }

      const hookResult = await deps.onStateRestored(requestedScopes);
      warnings.push(...hookResult.warnings);

      deps.appendConsoleLog(
        'dvswitch-webgui.service',
        'INFO',
        `Restored backup ${filename} (${restoredFiles.length} files across ${requestedScopes.join(', ')})`
      );

      const response: BackupRestoreResult = {
        ok: true,
        filename,
        safetyBackupFilename,
        restoredScopes: requestedScopes,
        restoredFiles,
        skippedFiles,
        warnings,
        reloadedServices: hookResult.reloadedServices,
      };
      res.json(response);
    } finally {
      suppressAutoBackup = false;
    }
  });

  // --------------------------------------------------------------------------
  // FAT32 USB Thumb Drive Endpoints
  // --------------------------------------------------------------------------
  app.get('/api/backups/usb/scan', async (req, res) => {
    if (!requireAdmin(req, res)) return;
    const result = await scanFat32UsbDrives();
    res.json(result);
  });

  app.post('/api/backups/usb/copy', async (req, res) => {
    if (!requireAdmin(req, res)) return;
    const body = (req.body ?? {}) as {
      device?: string;
      filenames?: string[];
    };
    const device = String(body.device ?? '').trim();
    const requestedFiles = Array.isArray(body.filenames)
      ? body.filenames.map((f) => String(f ?? '').trim()).filter((f) => SAFE_BACKUP_FILENAME_RE.test(f))
      : [];

    if (!SAFE_USB_DEVICE_RE.test(device)) {
      res.status(400).json({ error: 'Select a valid scanned FAT32 USB drive.' });
      return;
    }
    if (requestedFiles.length === 0) {
      res.status(400).json({ error: 'Select at least one backup file to copy to the USB drive.' });
      return;
    }

    try {
      const copied = await withMountedFat32Drive(device, async (mountPoint) => {
        const destDir = path.join(mountPoint, USB_BACKUP_SUBDIR);
        fs.mkdirSync(destDir, { recursive: true });
        const written: string[] = [];
        for (const fname of requestedFiles) {
          const srcPath = resolveConfinedPath(backupDir, fname);
          const dstPath = resolveConfinedPath(destDir, fname);
          if (!srcPath || !dstPath || !fs.existsSync(srcPath)) continue;
          fs.copyFileSync(srcPath, dstPath);
          written.push(fname);
        }
        return { destDir, written };
      });

      deps.appendConsoleLog(
        'dvswitch-webgui.service',
        'INFO',
        `Copied ${copied.written.length} backup(s) to FAT32 USB drive ${device} (${copied.destDir})`
      );
      res.json({
        ok: true,
        device,
        destDir: copied.destDir,
        copiedFiles: copied.written,
      });
    } catch (err) {
      res.status(500).json({ error: `USB copy failed: ${(err as Error).message}` });
    }
  });

  app.post('/api/backups/usb/import', async (req, res) => {
    if (!requireAdmin(req, res)) return;
    const body = (req.body ?? {}) as {
      device?: string;
      filename?: string;
    };
    const device = String(body.device ?? '').trim();
    const filename = String(body.filename ?? '').trim();

    if (!SAFE_USB_DEVICE_RE.test(device) || !SAFE_BACKUP_FILENAME_RE.test(filename)) {
      res.status(400).json({ error: 'Invalid USB device or backup filename.' });
      return;
    }

    try {
      const imported = await withMountedFat32Drive(device, async (mountPoint) => {
        const usbFolder = path.join(mountPoint, USB_BACKUP_SUBDIR);
        const srcPath = resolveConfinedPath(usbFolder, filename);
        if (!srcPath || !fs.existsSync(srcPath)) {
          throw new Error(`Backup file ${filename} not found in ${usbFolder}.`);
        }
        const buf = fs.readFileSync(srcPath);
        parseArchiveBuffer(buf); // Validate archive format & size before copying into local backup dir
        const destPath = resolveConfinedPath(backupDir, filename);
        if (!destPath) {
          throw new Error('Could not resolve local backup destination.');
        }
        fs.mkdirSync(backupDir, { recursive: true, mode: 0o750 });
        fs.writeFileSync(destPath, buf, { mode: 0o600 });
        return readBackupRecordFromFile(filename);
      });

      if (!imported) {
        res.status(500).json({ error: 'Imported USB backup could not be verified.' });
        return;
      }
      deps.appendConsoleLog(
        'dvswitch-webgui.service',
        'INFO',
        `Imported backup ${filename} from FAT32 USB drive ${device}`
      );
      res.status(201).json(imported);
    } catch (err) {
      res.status(500).json({ error: `USB import failed: ${(err as Error).message}` });
    }
  });

  app.post('/api/backups/usb/eject', async (req, res) => {
    if (!requireAdmin(req, res)) return;
    const body = (req.body ?? {}) as { device?: string };
    const device = String(body.device ?? '').trim();

    if (!SAFE_USB_DEVICE_RE.test(device)) {
      res.status(400).json({ error: 'Select a valid scanned FAT32 USB drive to unmount/eject.' });
      return;
    }

    const scan = await scanFat32UsbDrives();
    const matched = scan.drives.find((d) => d.device === device);
    if (!matched) {
      res.status(404).json({
        error: `Device ${device} is not currently detected as a removable FAT32 USB drive.`,
      });
      return;
    }

    try {
      try {
        await execFileAsync('sync', [], { timeout: 10000 });
      } catch {
        // Non-fatal
      }

      let wasMounted = Boolean(matched.mounted && matched.mountPoint);
      if (wasMounted) {
        if (typeof process.getuid !== 'function' || process.getuid() !== 0) {
          res.status(403).json({
            error: `Cannot unmount ${matched.device} without root privileges on the Debian host.`,
          });
          return;
        }
        try {
          await execFileAsync('umount', [matched.device], { timeout: 10000 });
        } catch (err) {
          const msg = (err as Error).message || '';
          if (matched.mountPoint && !msg.toLowerCase().includes('busy')) {
            await execFileAsync('umount', [matched.mountPoint], { timeout: 10000 });
          } else {
            throw err;
          }
        }
        try {
          await execFileAsync('sync', [], { timeout: 10000 });
        } catch {
          // Non-fatal
        }
      }

      deps.appendConsoleLog(
        'dvswitch-webgui.service',
        'INFO',
        `Safely unmounted/ejected FAT32 USB drive ${matched.label} (${matched.device})`
      );
      res.json({
        ok: true,
        device: matched.device,
        label: matched.label,
        wasMounted,
        message: wasMounted
          ? `${matched.label} (${matched.device}) flushed and unmounted — safe to unplug.`
          : `${matched.label} (${matched.device}) is already unmounted and flushed — safe to unplug.`,
      });
    } catch (err) {
      const msg = (err as Error).message || 'Unmount failed';
      const isBusy = msg.toLowerCase().includes('busy');
      res.status(isBusy ? 409 : 500).json({
        error: isBusy
          ? `USB drive ${matched.device} is busy (another process or shell is using ${matched.mountPoint}). Close any open files/terminals on the drive and try again.`
          : `Failed to unmount ${matched.device}: ${msg}`,
      });
    }
  });

  // --------------------------------------------------------------------------
  // Server-Side Personal Google Drive (rclone) Endpoints
  // --------------------------------------------------------------------------
  app.get('/api/backups/gdrive/status', async (req, res) => {
    if (!requireAdmin(req, res)) return;
    const status = await inspectRcloneGoogleDrive();
    res.json(status);
  });

  app.post('/api/backups/gdrive/install-rclone', async (req, res) => {
    if (!requireAdmin(req, res)) return;
    if (!deps.isLiveMode() || typeof process.getuid !== 'function' || process.getuid() !== 0) {
      res.status(400).json({
        error:
          'One-click rclone install runs on a live Debian 13 / Raspberry Pi host as root. Manually install with: sudo apt-get update && sudo apt-get install -y rclone',
      });
      return;
    }
    try {
      await execFileAsync('apt-get', ['update', '-qq'], {
        timeout: 60000,
        env: { ...process.env, DEBIAN_FRONTEND: 'noninteractive' },
      });
      await execFileAsync('apt-get', ['install', '-y', '--no-install-recommends', 'rclone'], {
        timeout: 120000,
        env: { ...process.env, DEBIAN_FRONTEND: 'noninteractive' },
      });
      deps.appendConsoleLog(
        'dvswitch-webgui.service',
        'INFO',
        'Installed rclone package for personal Google Drive backups'
      );
      const status = await inspectRcloneGoogleDrive();
      res.json(status);
    } catch (err) {
      res.status(500).json({
        error: `Failed to install rclone: ${(err as Error).message}`,
      });
    }
  });

  app.post('/api/backups/gdrive/connect', async (req, res) => {
    if (!requireAdmin(req, res)) return;
    const body = (req.body ?? {}) as {
      remoteName?: string;
      folderName?: string;
      tokenJson?: string;
    };
    const remoteName = String(body.remoteName ?? DEFAULT_GDRIVE_REMOTE).trim() || DEFAULT_GDRIVE_REMOTE;
    const folderName = String(body.folderName ?? DEFAULT_GDRIVE_FOLDER).trim() || DEFAULT_GDRIVE_FOLDER;

    if (!SAFE_RCLONE_REMOTE_RE.test(remoteName)) {
      res.status(400).json({ error: 'Remote name must be 1–32 letters, numbers, dashes, or underscores.' });
      return;
    }
    if (!SAFE_GDRIVE_FOLDER_RE.test(folderName)) {
      res.status(400).json({ error: 'Google Drive folder name must be 1–64 letters, numbers, dots, dashes, or underscores.' });
      return;
    }

    let cleanToken: string;
    try {
      cleanToken = extractValidatedRcloneToken(String(body.tokenJson ?? ''));
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
      return;
    }

    const preCheck = await inspectRcloneGoogleDrive();
    if (!preCheck.rcloneInstalled) {
      res.status(400).json({ error: 'Install rclone first before connecting Google Drive.' });
      return;
    }

    try {
      const status = await saveRcloneRemoteWithToken(remoteName, folderName, cleanToken);
      res.json(status);
    } catch (err) {
      res.status(500).json({
        error: `Could not connect Google Drive remote: ${sanitizeRcloneError(err)}`,
      });
    }
  });

  app.post('/api/backups/gdrive/auth/start', async (req, res) => {
    if (!requireAdmin(req, res)) return;
    const body = (req.body ?? {}) as {
      remoteName?: string;
      folderName?: string;
    };
    const remoteName = String(body.remoteName ?? DEFAULT_GDRIVE_REMOTE).trim() || DEFAULT_GDRIVE_REMOTE;
    const folderName = String(body.folderName ?? DEFAULT_GDRIVE_FOLDER).trim() || DEFAULT_GDRIVE_FOLDER;

    if (!SAFE_RCLONE_REMOTE_RE.test(remoteName)) {
      res.status(400).json({ error: 'Remote name must be 1–32 letters, numbers, dashes, or underscores.' });
      return;
    }
    if (!SAFE_GDRIVE_FOLDER_RE.test(folderName)) {
      res.status(400).json({ error: 'Google Drive folder name must be 1–64 letters, numbers, dots, dashes, or underscores.' });
      return;
    }

    const preCheck = await inspectRcloneGoogleDrive();
    if (!preCheck.rcloneInstalled) {
      res.status(400).json({ error: 'Install rclone first before signing into Google Drive.' });
      return;
    }

    try {
      const session = await startRcloneBrowserAuth(remoteName, folderName);
      res.json(session);
    } catch (err) {
      res.status(500).json({
        error: `Could not start Google Drive sign-in: ${sanitizeRcloneError(err)}`,
      });
    }
  });

  app.get('/api/backups/gdrive/auth/status', (req, res) => {
    if (!requireAdmin(req, res)) return;
    const active = pendingGdriveAuth;
    if (!active) {
      res.json({ active: false, completed: false, error: null });
      return;
    }
    res.json({
      active: !active.exited || active.completed,
      sessionId: active.id,
      completed: active.completed,
      error: active.error,
    });
  });

  app.post('/api/backups/gdrive/auth/cancel', (req, res) => {
    if (!requireAdmin(req, res)) return;
    cancelPendingGdriveAuth(false);
    res.json({ ok: true });
  });

  app.post('/api/backups/gdrive/auth/complete', async (req, res) => {
    if (!requireAdmin(req, res)) return;
    const body = (req.body ?? {}) as {
      sessionId?: string;
      callbackUrl?: string;
    };
    const sessionId = String(body.sessionId ?? '').trim();
    const rawInput = String(body.callbackUrl ?? '').trim();

    const active = pendingGdriveAuth;
    if (!active || (sessionId && active.id !== sessionId)) {
      res.status(400).json({
        error: 'Google sign-in session expired. Click "Sign in to Personal Google Drive" to start a fresh link.',
      });
      return;
    }

    if (active.completed) {
      const status = await inspectRcloneGoogleDrive();
      cancelPendingGdriveAuth(false);
      res.json(status);
      return;
    }

    if (!rawInput) {
      res.status(400).json({
        error: 'Paste the http://127.0.0.1:53682/?state=...&code=... address from your browser address bar.',
      });
      return;
    }

    // Convenience: if user pasted a raw rclone JSON token directly, accept that too
    if (rawInput.includes('{') && rawInput.includes('"access_token"')) {
      try {
        const cleanToken = extractValidatedRcloneToken(rawInput);
        cancelPendingGdriveAuth(false);
        const status = await saveRcloneRemoteWithToken(
          active.remoteName,
          active.folderName,
          cleanToken
        );
        res.json(status);
        return;
      } catch (err) {
        res.status(400).json({ error: (err as Error).message });
        return;
      }
    }

    let normalizedUrl = rawInput;
    if (/^(127\.0\.0\.1|localhost):\d+/i.test(normalizedUrl)) {
      normalizedUrl = `http://${normalizedUrl}`;
    } else if (normalizedUrl.startsWith('?')) {
      normalizedUrl = `http://127.0.0.1:${active.port}/${normalizedUrl}`;
    }

    let parsedUrl: URL;
    try {
      parsedUrl = new URL(normalizedUrl);
    } catch {
      res.status(400).json({
        error:
          'That does not look like the redirect address. After clicking Allow on Google, copy the entire URL from Chrome’s address bar (it starts with http://127.0.0.1:53682/?state=...&code=...) and paste it here.',
      });
      return;
    }

    const oauthError = parsedUrl.searchParams.get('error');
    if (oauthError) {
      cancelPendingGdriveAuth(false);
      res.status(400).json({
        error: `Google sign-in was not completed (${oauthError.slice(0, 64)}). Please try again.`,
      });
      return;
    }

    const code = parsedUrl.searchParams.get('code')?.trim() || '';
    const state = parsedUrl.searchParams.get('state')?.trim() || active.expectedState;
    if (!code || code.length < 10 || code.length > 1024 || /\s/.test(code)) {
      res.status(400).json({
        error:
          'Missing authorization code in the pasted URL. Make sure you copied the full http://127.0.0.1:53682/?state=...&code=... address after clicking Allow.',
      });
      return;
    }
    if (state !== active.expectedState) {
      res.status(400).json({
        error:
          'That redirect link belongs to an older sign-in attempt. Click "Open Google Sign-In Page" from the current step and paste the new address.',
      });
      return;
    }

    const rawScope = parsedUrl.searchParams.get('scope')?.trim() || '';
    const safeScope = /^[a-zA-Z0-9:\/._\s-]{1,512}$/.test(rawScope) ? rawScope : '';

    try {
      // If rclone already exited before we forwarded the callback, surface why cleanly
      if (active.exited) {
        if (active.exitCode === 0) {
          const status = await finalizePendingAuth(active);
          cancelPendingGdriveAuth(false);
          res.json(status);
          return;
        }
        throw new Error(
          active.error || `rclone authorization exited early (code ${active.exitCode ?? -1}).`
        );
      }

      // Forward ONLY validated code, state & optional scope to our local 127.0.0.1 rclone listener (never user-supplied host)
      const cbQuery =
        `/?code=${encodeURIComponent(code)}&state=${encodeURIComponent(state)}` +
        (safeScope ? `&scope=${encodeURIComponent(safeScope)}` : '');
      const cbResp = await localLoopbackGet(active.port, cbQuery, 15000);
      if (cbResp.statusCode >= 400) {
        const plainBody = cbResp.body.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 200);
        throw new Error(plainBody || `Local rclone callback returned HTTP ${cbResp.statusCode}.`);
      }

      if (!active.exited) {
        await new Promise<void>((resolve, reject) => {
          const timer = setTimeout(() => {
            reject(new Error('Timed out waiting for rclone to finish exchanging Google token.'));
          }, 25000);
          active.waiters.push(() => {
            clearTimeout(timer);
            resolve();
          });
        });
      }

      if (active.exitCode !== 0 && !active.completed) {
        throw new Error(active.error || 'rclone could not exchange the Google authorization code.');
      }

      const status = await finalizePendingAuth(active);
      cancelPendingGdriveAuth(false);
      res.json(status);
    } catch (err) {
      const safeErr = sanitizeRcloneError(err);
      deps.appendConsoleLog(
        'dvswitch-webgui.service',
        'WARN',
        `Google Drive sign-in failed: ${safeErr}`
      );
      cancelPendingGdriveAuth(false);
      res.status(500).json({
        error: `Google Drive sign-in could not be completed: ${safeErr}`,
      });
    }
  });

  app.post('/api/backups/gdrive/copy', async (req, res) => {
    if (!requireAdmin(req, res)) return;
    const body = (req.body ?? {}) as { filenames?: string[] };
    const requested = Array.isArray(body.filenames)
      ? body.filenames.map((f) => String(f ?? '').trim()).filter((f) => SAFE_BACKUP_FILENAME_RE.test(f))
      : [];
    if (requested.length === 0) {
      res.status(400).json({ error: 'Select at least one backup file to copy to Google Drive.' });
      return;
    }
    try {
      const result = await copyBackupsToGoogleDrive(requested);
      res.json({ ok: true, ...result });
    } catch (err) {
      res.status(500).json({ error: `Google Drive copy failed: ${(err as Error).message}` });
    }
  });

  app.post('/api/backups/gdrive/import', async (req, res) => {
    if (!requireAdmin(req, res)) return;
    const body = (req.body ?? {}) as { filename?: string };
    const filename = String(body.filename ?? '').trim();
    if (!SAFE_BACKUP_FILENAME_RE.test(filename)) {
      res.status(400).json({ error: 'Invalid backup filename.' });
      return;
    }

    const status = await inspectRcloneGoogleDrive();
    if (!status.rcloneInstalled || !status.connected) {
      res.status(400).json({ error: 'Personal Google Drive (rclone) is not connected.' });
      return;
    }

    const tmpName = `.import-${Date.now()}-${crypto.randomBytes(3).toString('hex')}.tmp`;
    const tmpPath = path.resolve(backupDir, tmpName);
    const destPath = resolveConfinedPath(backupDir, filename);
    if (!destPath || !tmpPath.startsWith(path.resolve(backupDir) + path.sep)) {
      res.status(400).json({ error: 'Could not resolve local backup path.' });
      return;
    }

    try {
      fs.mkdirSync(backupDir, { recursive: true, mode: 0o750 });
      await execFileAsync(
        'rclone',
        ['copyto', `${status.activeRemote}:${status.folderName}/${filename}`, tmpPath],
        { timeout: 120000 }
      );
      const buf = fs.readFileSync(tmpPath);
      parseArchiveBuffer(buf); // Validate archive format & size limits before keeping
      fs.writeFileSync(destPath, buf, { mode: 0o600 });
      const record = readBackupRecordFromFile(filename);
      if (!record) {
        throw new Error('Downloaded archive could not be verified.');
      }
      deps.appendConsoleLog(
        'dvswitch-webgui.service',
        'INFO',
        `Pulled backup ${filename} from Google Drive (${status.activeRemote}:${status.folderName})`
      );
      res.status(201).json(record);
    } catch (err) {
      res.status(500).json({ error: `Google Drive download failed: ${(err as Error).message}` });
    } finally {
      if (fs.existsSync(tmpPath)) {
        try {
          fs.unlinkSync(tmpPath);
        } catch {
          // Non-fatal
        }
      }
    }
  });

  app.delete('/api/backups/gdrive/files/:filename', async (req, res) => {
    if (!requireAdmin(req, res)) return;
    const filename = String(req.params.filename ?? '').trim();
    if (!SAFE_BACKUP_FILENAME_RE.test(filename)) {
      res.status(400).json({ error: 'Invalid backup filename.' });
      return;
    }
    const status = await inspectRcloneGoogleDrive();
    if (!status.rcloneInstalled || !status.connected) {
      res.status(400).json({ error: 'Personal Google Drive (rclone) is not connected.' });
      return;
    }
    try {
      await execFileAsync(
        'rclone',
        ['deletefile', `${status.activeRemote}:${status.folderName}/${filename}`],
        { timeout: 25000 }
      );
      deps.appendConsoleLog(
        'dvswitch-webgui.service',
        'INFO',
        `Deleted ${filename} from Google Drive (${status.activeRemote}:${status.folderName})`
      );
      res.json({ ok: true, filename });
    } catch (err) {
      res.status(500).json({ error: `Google Drive delete failed: ${(err as Error).message}` });
    }
  });

  app.post('/api/backups/gdrive/disconnect', async (req, res) => {
    if (!requireAdmin(req, res)) return;
    const status = await inspectRcloneGoogleDrive();
    if (!status.rcloneInstalled || !status.connected) {
      res.json({ ok: true });
      return;
    }
    try {
      await execFileAsync('rclone', ['config', 'delete', status.activeRemote], { timeout: 10000 });
      settings = { ...settings, autoCopyToGoogleDrive: false };
      saveSettings();
      deps.appendConsoleLog(
        'dvswitch-webgui.service',
        'INFO',
        `Disconnected Google Drive remote "${status.activeRemote}"`
      );
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: `Failed to disconnect remote: ${(err as Error).message}` });
    }
  });

  // --------------------------------------------------------------------------
  // Check & Install Missing Services (for Bare-Metal Migration / Restore)
  // --------------------------------------------------------------------------
  const RESTORE_COMPONENT_CATALOG: Array<{
    key: string;
    label: string;
    category: BackupScope;
    order: number;
  }> = [
    { key: 'asl3', label: 'AllStarLink 3 (Asterisk)', category: 'allstarlink', order: 1 },
    { key: 'asl3-update-nodelist', label: 'ASL3 Update Nodelist', category: 'allstarlink', order: 2 },
    { key: 'mmdvm-bridge', label: 'MMDVM_Bridge', category: 'dvswitch', order: 3 },
    { key: 'analog-bridge', label: 'Analog_Bridge', category: 'dvswitch', order: 4 },
    { key: 'md380-emu', label: 'md380-emu Vocoder', category: 'dvswitch', order: 5 },
    { key: 'ysfgateway', label: 'YSFGateway', category: 'dvswitch', order: 6 },
    { key: 'p25gateway', label: 'P25Gateway', category: 'dvswitch', order: 7 },
    { key: 'nxdngateway', label: 'NXDNGateway', category: 'dvswitch', order: 8 },
    { key: 'p25reflector', label: 'P25Reflector (DVSwitch)', category: 'dvswitch', order: 9 },
    { key: 'ysfreflector', label: 'YSFReflector (nostar/DVReflectors)', category: 'dvswitch', order: 10 },
    { key: 'analog-reflector', label: 'Analog_Reflector', category: 'dvswitch', order: 11 },
    { key: 'qx18b-usrp', label: 'QX-18B USB Speaker-Mic (Python USRP)', category: 'dvswitch', order: 12 },
    { key: 'piper-tts', label: 'Piper TTS Engine + Audio Tools (sox/ffmpeg)', category: 'piper-announcements', order: 13 },
  ];
  const RESTORE_COMPONENT_MAP = new Map(RESTORE_COMPONENT_CATALOG.map((c) => [c.key, c]));
  const SAFE_VOICE_MODEL_RE = /^[a-zA-Z0-9._-]{3,80}$/;

  let installMissingJob: BackupInstallMissingJob = {
    status: 'idle',
    filename: null,
    startedAt: null,
    finishedAt: null,
    currentStep: 'Idle',
    totalSteps: 0,
    completedSteps: 0,
    installedComponents: [],
    installedVoices: [],
    failedItems: [],
    logs: [],
  };

  const inspectBackupRequiredServices = async (
    filename: string,
    payload: BackupArchivePayload,
    requestedScopes: BackupScope[]
  ): Promise<BackupMissingServicesReport> => {
    const scopeSet = new Set(requestedScopes);
    const hasRoot = (rk: BackupRootKey) => payload.files.some((f) => f.rootKey === rk);

    // Parse backed-up console state (if present in archive) to see installer options & active features
    let backedUpState: Record<string, unknown> | null = null;
    const stateEntry = payload.files.find((f) => f.rootKey === 'console-state');
    if (stateEntry) {
      try {
        const rawText =
          stateEntry.encoding === 'base64'
            ? Buffer.from(stateEntry.content, 'base64').toString('utf8')
            : stateEntry.content;
        const parsed = JSON.parse(rawText);
        if (parsed && typeof parsed === 'object') {
          backedUpState = parsed as Record<string, unknown>;
        }
      } catch {
        backedUpState = null;
      }
    }

    const installerCfg = (backedUpState?.installer ?? {}) as Record<string, unknown>;
    const bridgesCfg = Array.isArray(backedUpState?.bridges)
      ? (backedUpState?.bridges as Array<Record<string, unknown>>)
      : [];
    const analogReflectorCfg = (backedUpState?.analogReflector ?? {}) as Record<string, unknown>;
    const p25ReflectorCfg = (backedUpState?.p25Reflector ?? {}) as Record<string, unknown>;
    const ysfReflectorCfg = (backedUpState?.ysfReflector ?? {}) as Record<string, unknown>;
    const qx18bCfg = (backedUpState?.qx18b ?? {}) as Record<string, unknown>;
    const allstarCfg = (backedUpState?.allstar ?? {}) as Record<string, unknown>;

    const enabledModes = new Set(
      bridgesCfg
        .filter((b) => b && b.enabled !== false)
        .map((b) => String(b.mode ?? '').toUpperCase())
    );

    // Also parse backed-up Piper announcements state to detect any referenced voice models
    const voiceNames = new Set<string>(
      Array.isArray(payload.piperVoiceModels)
        ? payload.piperVoiceModels.filter((v) => typeof v === 'string' && SAFE_VOICE_MODEL_RE.test(v))
        : []
    );
    let hasAnnouncementsData = hasRoot('piper-audio') || hasRoot('piper-cron');
    const annStateEntry = payload.files.find((f) => f.rootKey === 'piper-state');
    if (annStateEntry) {
      try {
        const rawText =
          annStateEntry.encoding === 'base64'
            ? Buffer.from(annStateEntry.content, 'base64').toString('utf8')
            : annStateEntry.content;
        const parsedAnn = JSON.parse(rawText) as {
          announcements?: Array<{ voiceModel?: string }>;
          schedules?: unknown[];
        };
        if (Array.isArray(parsedAnn.announcements) && parsedAnn.announcements.length > 0) {
          hasAnnouncementsData = true;
          for (const item of parsedAnn.announcements) {
            if (item?.voiceModel && SAFE_VOICE_MODEL_RE.test(item.voiceModel)) {
              voiceNames.add(item.voiceModel);
            }
          }
        }
        if (Array.isArray(parsedAnn.schedules) && parsedAnn.schedules.length > 0) {
          hasAnnouncementsData = true;
        }
      } catch {
        // Non-fatal
      }
    }

    const hostServices = deps.inspectHostServices
      ? await deps.inspectHostServices()
      : {
          installedComponentKeys: new Set<string>(),
          piperInstalled: false,
          installedVoices: detectInstalledPiperVoices(),
          isVoiceInCatalog: () => false,
        };

    const requiredMap = new Map<string, string>();
    const addReq = (key: string, reason: string) => {
      if (!requiredMap.has(key)) requiredMap.set(key, reason);
    };

    // 1. AllStarLink requirements
    if (scopeSet.has('allstarlink') || scopeSet.has('dvswitch-console')) {
      const hasAslNodes =
        Array.isArray(allstarCfg.nodes) && allstarCfg.nodes.length > 0;
      const needsAsl3 =
        Boolean(installerCfg.installLocalAllStarLink) ||
        hasRoot('asl-asterisk') ||
        (scopeSet.has('allstarlink') && hasAslNodes);
      if (needsAsl3 && scopeSet.has('allstarlink')) {
        addReq(
          'asl3',
          hasRoot('asl-asterisk')
            ? 'AllStarLink /etc/asterisk configuration files in backup'
            : 'Enabled in backed-up System Installer options'
        );
        if (installerCfg.installAsl3UpdateNodelist) {
          addReq('asl3-update-nodelist', 'Enabled in backed-up AllStarLink options');
        }
      }
    }

    // 2. DVSwitch requirements
    if (scopeSet.has('dvswitch')) {
      if (
        installerCfg.installMmdvmBridge ||
        hasRoot('dvswitch-mmdvm-bridge') ||
        bridgesCfg.length > 0
      ) {
        addReq('mmdvm-bridge', 'Required for DVSwitch digital bridges');
      }
      if (
        installerCfg.installAnalogBridge ||
        hasRoot('dvswitch-analog-bridge') ||
        bridgesCfg.length > 0
      ) {
        addReq('analog-bridge', 'Required for Analog_Bridge USRP instances');
      }
      if (installerCfg.installMd380Emu || hasRoot('dvswitch-default-env')) {
        addReq('md380-emu', 'Software AMBE vocoder enabled in backup');
      }
      if (installerCfg.installYsfGateway || hasRoot('dvswitch-ysf-gateway') || enabledModes.has('YSF')) {
        addReq('ysfgateway', 'YSF bridge or gateway config in backup');
      }
      if (installerCfg.installP25Gateway || hasRoot('dvswitch-p25-gateway') || enabledModes.has('P25')) {
        addReq('p25gateway', 'P25 bridge or gateway config in backup');
      }
      if (installerCfg.installNxdnGateway || hasRoot('dvswitch-nxdn-gateway') || enabledModes.has('NXDN')) {
        addReq('nxdngateway', 'NXDN bridge or gateway config in backup');
      }
      if (
        installerCfg.installP25Reflector ||
        p25ReflectorCfg.enableAtBoot ||
        hasRoot('dvswitch-p25-reflector')
      ) {
        addReq('p25reflector', 'P25Reflector enabled or configured in backup');
      }
      if (
        installerCfg.installYsfReflector ||
        ysfReflectorCfg.enableAtBoot ||
        hasRoot('dvswitch-ysf-reflector')
      ) {
        addReq('ysfreflector', 'YSFReflector enabled or configured in backup');
      }
      if (
        installerCfg.installAnalogReflector ||
        analogReflectorCfg.enableAtBoot ||
        hasRoot('dvswitch-analog-reflector')
      ) {
        addReq('analog-reflector', 'Analog_Reflector enabled or configured in backup');
      }
      if (installerCfg.installQx18b || qx18bCfg.enabled || hasRoot('dvswitch-qx18b')) {
        addReq('qx18b-usrp', 'QX-18B USB Speaker-Mic client enabled in backup');
      }
    }

    // 3. Piper Announcements requirements
    if (scopeSet.has('piper-announcements')) {
      if (hasAnnouncementsData || voiceNames.size > 0) {
        addReq(
          'piper-tts',
          voiceNames.size > 0
            ? `Announcements & ${voiceNames.size} Piper voice model(s) in backup`
            : 'Piper Announcements clips/schedules in backup'
        );
      }
    }

    const requiredComponents: BackupRequiredComponent[] = [];
    for (const def of RESTORE_COMPONENT_CATALOG) {
      const reason = requiredMap.get(def.key);
      if (!reason) continue;
      const installed =
        def.key === 'piper-tts'
          ? hostServices.piperInstalled
          : hostServices.installedComponentKeys.has(def.key);
      requiredComponents.push({
        key: def.key,
        label: def.label,
        category: def.category,
        installed,
        reason,
      });
    }

    const installedVoiceSet = new Set(hostServices.installedVoices);
    const requiredVoices: BackupRequiredVoice[] = scopeSet.has('piper-announcements')
      ? Array.from(voiceNames)
          .sort()
          .map((modelName) => ({
            modelName,
            installed: installedVoiceSet.has(modelName),
            inOfficialCatalog: hostServices.isVoiceInCatalog(modelName),
          }))
      : [];

    const missingComponents = requiredComponents.filter((c) => !c.installed);
    const missingVoices = requiredVoices.filter((v) => !v.installed);

    return {
      filename,
      checkedAt: new Date().toISOString(),
      mode: deps.isLiveMode() ? 'live-debian' : 'workbench',
      requiredComponents,
      missingComponents,
      requiredVoices,
      missingVoices,
      allInstalled: missingComponents.length === 0 && missingVoices.length === 0,
    };
  };

  app.get('/api/backups/:filename/inspect-services', async (req, res) => {
    if (!requireAdmin(req, res)) return;
    const filename = String(req.params.filename ?? '').trim();
    if (!SAFE_BACKUP_FILENAME_RE.test(filename)) {
      res.status(400).json({ error: 'Invalid backup filename.' });
      return;
    }
    const targetPath = resolveConfinedPath(backupDir, filename);
    if (!targetPath || !fs.existsSync(targetPath)) {
      res.status(404).json({ error: 'Backup archive not found.' });
      return;
    }

    try {
      const buf = fs.readFileSync(targetPath);
      const { payload } = parseArchiveBuffer(buf);
      const rawScopes = typeof req.query.scopes === 'string' ? req.query.scopes.split(',') : payload.scopes;
      const requestedScopes = normalizeScopes(rawScopes);
      const report = await inspectBackupRequiredServices(filename, payload, requestedScopes);
      res.json(report);
    } catch (err) {
      res.status(400).json({
        error: `Could not inspect backup services: ${(err as Error).message}`,
      });
    }
  });

  app.get('/api/backups/install-missing/status', (req, res) => {
    if (!requireAdmin(req, res)) return;
    res.json(installMissingJob);
  });

  app.post('/api/backups/install-missing', async (req, res) => {
    if (!requireAdmin(req, res)) return;
    if (installMissingJob.status === 'running') {
      res.status(409).json({
        error: 'A missing-services installation job is already running.',
        job: installMissingJob,
      });
      return;
    }

    const body = (req.body ?? {}) as {
      filename?: string;
      componentKeys?: string[];
      voiceModels?: string[];
    };
    const filename = String(body.filename ?? '').trim();
    if (!SAFE_BACKUP_FILENAME_RE.test(filename)) {
      res.status(400).json({ error: 'Invalid backup filename.' });
      return;
    }
    const targetPath = resolveConfinedPath(backupDir, filename);
    if (!targetPath || !fs.existsSync(targetPath)) {
      res.status(404).json({ error: 'Backup archive not found.' });
      return;
    }

    const requestedComponents = Array.isArray(body.componentKeys)
      ? Array.from(
          new Set(
            body.componentKeys
              .map((k) => String(k ?? '').trim())
              .filter((k) => RESTORE_COMPONENT_MAP.has(k))
          )
        ).sort(
          (a, b) =>
            (RESTORE_COMPONENT_MAP.get(a)?.order ?? 99) -
            (RESTORE_COMPONENT_MAP.get(b)?.order ?? 99)
        )
      : [];

    const requestedVoices = Array.isArray(body.voiceModels)
      ? Array.from(
          new Set(
            body.voiceModels
              .map((v) => String(v ?? '').trim())
              .filter((v) => SAFE_VOICE_MODEL_RE.test(v))
          )
        )
      : [];

    const totalSteps = requestedComponents.length + requestedVoices.length;
    if (totalSteps === 0) {
      res.status(400).json({ error: 'Select at least one missing service or Piper voice to install.' });
      return;
    }

    installMissingJob = {
      status: 'running',
      filename,
      startedAt: new Date().toISOString(),
      finishedAt: null,
      currentStep: `Preparing to install ${totalSteps} missing item(s)...`,
      totalSteps,
      completedSteps: 0,
      installedComponents: [],
      installedVoices: [],
      failedItems: [],
      logs: [
        `[${new Date().toISOString()}] Starting missing-service installation for backup ${filename} (${requestedComponents.length} service(s), ${requestedVoices.length} Piper voice(s))`,
      ],
    };

    const pushLog = (line: string) => {
      const clean = String(line ?? '').replace(/\r/g, '').trimEnd();
      if (!clean) return;
      installMissingJob.logs.push(clean);
      if (installMissingJob.logs.length > 400) {
        installMissingJob.logs.shift();
      }
    };

    void (async () => {
      for (const compKey of requestedComponents) {
        const meta = RESTORE_COMPONENT_MAP.get(compKey);
        const label = meta?.label ?? compKey;
        installMissingJob.currentStep = `Installing ${label}...`;
        pushLog(`==> Installing ${label} (${compKey})...`);
        try {
          if (!deps.installMissingComponent) {
            throw new Error('Component installer hook is not configured.');
          }
          const result = await deps.installMissingComponent(compKey, pushLog);
          if (result.ok) {
            installMissingJob.installedComponents.push(compKey);
            pushLog(`    [OK] Installed ${label}.`);
          } else {
            installMissingJob.failedItems.push(`${label}: ${result.error || 'Install failed'}`);
            pushLog(`    [ERROR] Failed to install ${label}: ${result.error || 'Unknown error'}`);
          }
        } catch (err) {
          installMissingJob.failedItems.push(`${label}: ${(err as Error).message}`);
          pushLog(`    [ERROR] Failed to install ${label}: ${(err as Error).message}`);
        }
        installMissingJob.completedSteps += 1;
      }

      for (const voiceName of requestedVoices) {
        installMissingJob.currentStep = `Downloading Piper voice ${voiceName}...`;
        pushLog(`==> Installing Piper voice model ${voiceName}...`);
        try {
          if (!deps.installMissingVoice) {
            throw new Error('Voice installer hook is not configured.');
          }
          const result = await deps.installMissingVoice(voiceName, pushLog);
          if (result.ok) {
            installMissingJob.installedVoices.push(voiceName);
            pushLog(`    [OK] Installed Piper voice ${voiceName}.`);
          } else {
            installMissingJob.failedItems.push(`Voice ${voiceName}: ${result.error || 'Download failed'}`);
            pushLog(`    [ERROR] Voice ${voiceName}: ${result.error || 'Download failed'}`);
          }
        } catch (err) {
          installMissingJob.failedItems.push(`Voice ${voiceName}: ${(err as Error).message}`);
          pushLog(`    [ERROR] Voice ${voiceName}: ${(err as Error).message}`);
        }
        installMissingJob.completedSteps += 1;
      }

      installMissingJob.finishedAt = new Date().toISOString();
      if (installMissingJob.failedItems.length === 0) {
        installMissingJob.status = 'completed';
        installMissingJob.currentStep = `Installed all ${totalSteps} missing item(s) — ready to restore`;
        deps.appendConsoleLog(
          'dvswitch-webgui.service',
          'INFO',
          `Installed ${installMissingJob.installedComponents.length} missing service(s) and ${installMissingJob.installedVoices.length} Piper voice(s) before restoring ${filename}`
        );
      } else {
        installMissingJob.status = 'failed';
        installMissingJob.currentStep = `Completed with ${installMissingJob.failedItems.length} error(s)`;
        deps.appendConsoleLog(
          'dvswitch-webgui.service',
          'WARN',
          `Missing-services install for ${filename} finished with errors: ${installMissingJob.failedItems.join('; ')}`
        );
      }
    })();

    res.status(202).json(installMissingJob);
  });

  return {
    backupDir,
    scheduleAutoBackup,
    createBackupNow,
  };
}
