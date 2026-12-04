import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import zlib from 'node:zlib';
import type express from 'express';
import type {
  BackupCategoryCounts,
  BackupListResponse,
  BackupRecord,
  BackupRestoreResult,
  BackupScope,
  BackupSettings,
  BackupTrigger,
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
const MAX_UPLOAD_COMPRESSED_BYTES = 28 * 1024 * 1024;
const MAX_UNCOMPRESSED_ARCHIVE_BYTES = 80 * 1024 * 1024;
const MAX_SINGLE_FILE_BYTES = 12 * 1024 * 1024;
const USB_TEMP_MOUNT_POINT = '/mnt/dvswitch-usb-backup';
const USB_BACKUP_SUBDIR = 'DVSwitch-Backups';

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
        return {
          autoBackupOnChange: parsed.autoBackupOnChange !== false,
          maxAutoBackups:
            Number.isInteger(maxAuto) && maxAuto >= 3 && maxAuto <= 100 ? maxAuto : 15,
        };
      }
    } catch {
      // Fall through to defaults
    }
    return {
      autoBackupOnChange: true,
      maxAutoBackups: 15,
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
        createBackupNow({
          trigger: 'auto',
          label: 'Auto-Backup (After Changes)',
          reason: uniqueReasons.join('; ') || 'Configuration updated',
          scopes: [...ALL_SCOPES],
        });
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
      return await fn(matched.mountPoint);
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
    settings = {
      autoBackupOnChange:
        typeof body.autoBackupOnChange === 'boolean'
          ? body.autoBackupOnChange
          : settings.autoBackupOnChange,
      maxAutoBackups:
        Number.isInteger(nextMax) && nextMax >= 3 && nextMax <= 100
          ? nextMax
          : settings.maxAutoBackups,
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

  return {
    backupDir,
    scheduleAutoBackup,
    createBackupNow,
  };
}
