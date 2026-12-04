import { useCallback, useEffect, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  Cloud,
  CloudUpload,
  Download,
  HardDrive,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Trash2,
  Upload,
  Usb,
  X,
} from 'lucide-react';
import type {
  BackupListResponse,
  BackupRecord,
  BackupRestoreResult,
  BackupScope,
  GoogleDriveBackupFile,
  HostEnvironment,
  UsbScanResponse,
} from '../types/dvswitch';
import { authFetch, downloadAuthenticatedFile } from '../lib/auth';
import {
  getGoogleDriveAccessToken,
  googleDriveSignIn,
  googleDriveSignOut,
  initGoogleDriveAuth,
} from '../lib/googleDriveAuth';
import {
  deleteGoogleDriveBackup,
  downloadGoogleDriveBackup,
  GOOGLE_DRIVE_BACKUP_FOLDER,
  listGoogleDriveBackups,
  uploadBackupBlobToGoogleDrive,
} from '../lib/googleDriveBackup';

interface BackupRestoreViewProps {
  host: HostEnvironment;
  onRefreshSnapshot: () => Promise<void>;
  onNotice: (message: string) => void;
}

const SCOPE_META: {
  id: BackupScope;
  label: string;
  description: string;
}[] = [
  {
    id: 'allstarlink',
    label: 'AllStarLink',
    description: 'rpt.conf, rpt.d nodes, iax.conf, EchoLink, SimpleUSB, nodes.conf, Allmon3',
  },
  {
    id: 'dvswitch',
    label: 'DVSwitch',
    description: 'Analog_Bridge, MMDVM_Bridge, gateways, reflectors, QX-18B, systemd units',
  },
  {
    id: 'piper-announcements',
    label: 'Piper Announcements',
    description: 'Announcements library, audio clips, custom tones, schedules & cron',
  },
  {
    id: 'dvswitch-console',
    label: 'DVSwitch Console',
    description: 'Console state, bridge instances, station identity, users & roles',
  },
];

const ALL_SCOPES: BackupScope[] = SCOPE_META.map((s) => s.id);

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let val = bytes;
  let idx = 0;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx += 1;
  }
  return `${val >= 10 || idx === 0 ? val.toFixed(0) : val.toFixed(1)} ${units[idx]}`;
}

function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return 'Never';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString();
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

type PendingConfirmModal =
  | {
      kind: 'restore';
      backup: BackupRecord;
      selectedScopes: BackupScope[];
      createSafetyBackup: boolean;
    }
  | {
      kind: 'delete-local';
      backup: BackupRecord;
    }
  | {
      kind: 'gdrive-upload';
      backups: BackupRecord[];
    }
  | {
      kind: 'gdrive-delete';
      file: GoogleDriveBackupFile;
    };

export function BackupRestoreView({
  host,
  onRefreshSnapshot,
  onNotice,
}: BackupRestoreViewProps) {
  const [data, setData] = useState<BackupListResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [uploadingLocal, setUploadingLocal] = useState(false);
  const [savingSettings, setSavingSettings] = useState(false);
  const [backupLabel, setBackupLabel] = useState('');
  const [selectedScopes, setSelectedScopes] = useState<BackupScope[]>([...ALL_SCOPES]);
  const [restoreResult, setRestoreResult] = useState<BackupRestoreResult | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // FAT32 USB state
  const [usbScan, setUsbScan] = useState<UsbScanResponse | null>(null);
  const [scanningUsb, setScanningUsb] = useState(false);
  const [selectedUsbDevice, setSelectedUsbDevice] = useState<string>('');
  const [usbBusy, setUsbBusy] = useState(false);

  // Google Drive state
  const [driveUser, setDriveUser] = useState<User | null>(null);
  const [driveToken, setDriveToken] = useState<string | null>(() => getGoogleDriveAccessToken());
  const [driveNeedsAuth, setDriveNeedsAuth] = useState<boolean>(() => !getGoogleDriveAccessToken());
  const [driveSigningIn, setDriveSigningIn] = useState(false);
  const [driveFolderId, setDriveFolderId] = useState<string | null>(null);
  const [driveFiles, setDriveFiles] = useState<GoogleDriveBackupFile[]>([]);
  const [driveBusy, setDriveBusy] = useState(false);
  const [driveStatusMsg, setDriveStatusMsg] = useState<string | null>(null);

  // Confirmation modal state
  const [confirmModal, setConfirmModal] = useState<PendingConfirmModal | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const fetchBackups = useCallback(async () => {
    try {
      const res = await authFetch('/api/backups');
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        setErrorMsg(body.error || 'Unable to load backup list.');
        return;
      }
      const parsed = (await res.json()) as BackupListResponse;
      setData(parsed);
      setErrorMsg(null);
    } catch (err) {
      setErrorMsg((err as Error).message || 'Failed to load backups.');
    } finally {
      setLoading(false);
    }
  }, []);

  const handleScanUsb = useCallback(async () => {
    setScanningUsb(true);
    try {
      const res = await authFetch('/api/backups/usb/scan');
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        setErrorMsg(body.error || 'USB drive scan failed.');
        return;
      }
      const parsed = (await res.json()) as UsbScanResponse;
      setUsbScan(parsed);
      if (parsed.drives.length > 0) {
        setSelectedUsbDevice((prev) =>
          parsed.drives.some((d) => d.device === prev) ? prev : parsed.drives[0].device
        );
      } else {
        setSelectedUsbDevice('');
      }
    } catch (err) {
      setErrorMsg((err as Error).message || 'USB drive scan failed.');
    } finally {
      setScanningUsb(false);
    }
  }, []);

  const refreshDriveBackups = useCallback(async (tokenOverride?: string | null) => {
    const token = tokenOverride ?? getGoogleDriveAccessToken();
    if (!token) {
      setDriveNeedsAuth(true);
      setDriveToken(null);
      return;
    }
    setDriveBusy(true);
    setDriveStatusMsg(null);
    try {
      const { folderId, files } = await listGoogleDriveBackups(token);
      setDriveFolderId(folderId);
      setDriveFiles(files);
      setDriveNeedsAuth(false);
    } catch (err) {
      const msg = (err as Error).message || 'Unable to connect to Google Drive.';
      setDriveStatusMsg(msg);
      if (msg.toLowerCase().includes('expired') || msg.toLowerCase().includes('sign in')) {
        setDriveNeedsAuth(true);
        setDriveToken(null);
      }
    } finally {
      setDriveBusy(false);
    }
  }, []);

  useEffect(() => {
    void fetchBackups();
    void handleScanUsb();
  }, [fetchBackups, handleScanUsb]);

  useEffect(() => {
    const unsubscribe = initGoogleDriveAuth(
      (user, token) => {
        setDriveUser(user);
        setDriveToken(token);
        setDriveNeedsAuth(false);
        void refreshDriveBackups(token);
      },
      () => {
        setDriveToken(null);
        setDriveNeedsAuth(true);
      }
    );
    return unsubscribe;
  }, [refreshDriveBackups]);

  const toggleScope = (scope: BackupScope) => {
    setSelectedScopes((prev) => {
      if (prev.includes(scope)) {
        if (prev.length === 1) return prev; // Keep at least one scope selected
        return prev.filter((s) => s !== scope);
      }
      return [...prev, scope];
    });
  };

  const handleToggleAutoBackup = async (enabled: boolean) => {
    setSavingSettings(true);
    try {
      const res = await authFetch('/api/backups/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ autoBackupOnChange: enabled }),
      });
      if (res.ok) {
        const updated = await res.json();
        setData((prev) => (prev ? { ...prev, settings: updated } : prev));
        onNotice(
          enabled
            ? 'Automatic backups after configuration changes enabled'
            : 'Automatic backups after configuration changes paused'
        );
      }
    } finally {
      setSavingSettings(false);
    }
  };

  const handleUpdateMaxAutoBackups = async (count: number) => {
    setSavingSettings(true);
    try {
      const res = await authFetch('/api/backups/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ maxAutoBackups: count }),
      });
      if (res.ok) {
        const updated = await res.json();
        setData((prev) => (prev ? { ...prev, settings: updated } : prev));
        await fetchBackups();
      }
    } finally {
      setSavingSettings(false);
    }
  };

  const handleCreateBackup = async () => {
    setCreating(true);
    setErrorMsg(null);
    try {
      const res = await authFetch('/api/backups/create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          label: backupLabel.trim() || 'Manual Backup',
          reason: 'Manual backup created from Backup & Restore',
          scopes: selectedScopes,
        }),
      });
      const body = (await res.json()) as BackupRecord & { error?: string };
      if (!res.ok) {
        setErrorMsg(body.error || 'Failed to create backup.');
        return;
      }
      setBackupLabel('');
      await fetchBackups();
      onNotice(`Created local backup ${body.filename} (${body.fileCount} files)`);
    } catch (err) {
      setErrorMsg((err as Error).message || 'Failed to create backup.');
    } finally {
      setCreating(false);
    }
  };

  const handleLocalFileUpload = async (file: File) => {
    if (!file.name.endsWith('.dvsbak.gz')) {
      setErrorMsg('Please select a valid .dvsbak.gz backup archive.');
      return;
    }
    setUploadingLocal(true);
    setErrorMsg(null);
    try {
      const buffer = await file.arrayBuffer();
      const contentBase64 = arrayBufferToBase64(buffer);
      const res = await authFetch('/api/backups/upload', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          filename: file.name,
          contentBase64,
          source: 'uploaded',
        }),
      });
      const body = (await res.json()) as BackupRecord & { error?: string };
      if (!res.ok) {
        setErrorMsg(body.error || 'Failed to import backup file.');
        return;
      }
      await fetchBackups();
      onNotice(`Imported backup ${body.filename} — ready to restore`);
    } catch (err) {
      setErrorMsg((err as Error).message || 'Failed to import backup file.');
    } finally {
      setUploadingLocal(false);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  const handleCopyToUsb = async (filenames: string[]) => {
    if (!selectedUsbDevice) {
      setErrorMsg('Scan and select a FAT32 USB thumb drive first.');
      return;
    }
    setUsbBusy(true);
    setErrorMsg(null);
    try {
      const res = await authFetch('/api/backups/usb/copy', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          device: selectedUsbDevice,
          filenames,
        }),
      });
      const body = (await res.json()) as {
        ok?: boolean;
        destDir?: string;
        copiedFiles?: string[];
        error?: string;
      };
      if (!res.ok) {
        setErrorMsg(body.error || 'Failed to copy backup to FAT32 USB drive.');
        return;
      }
      onNotice(
        `Copied ${body.copiedFiles?.length ?? filenames.length} backup(s) to FAT32 USB (${body.destDir ?? '/DVSwitch-Backups'})`
      );
      await handleScanUsb();
    } catch (err) {
      setErrorMsg((err as Error).message || 'USB copy failed.');
    } finally {
      setUsbBusy(false);
    }
  };

  const handleImportFromUsb = async (device: string, filename: string) => {
    setUsbBusy(true);
    setErrorMsg(null);
    try {
      const res = await authFetch('/api/backups/usb/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ device, filename }),
      });
      const body = (await res.json()) as BackupRecord & { error?: string };
      if (!res.ok) {
        setErrorMsg(body.error || 'Failed to import backup from USB drive.');
        return;
      }
      await fetchBackups();
      onNotice(`Imported ${body.filename} from USB drive into local backup folder`);
    } catch (err) {
      setErrorMsg((err as Error).message || 'USB import failed.');
    } finally {
      setUsbBusy(false);
    }
  };

  const handleGoogleSignIn = async () => {
    setDriveSigningIn(true);
    setDriveStatusMsg(null);
    try {
      const { user, accessToken } = await googleDriveSignIn();
      setDriveUser(user);
      setDriveToken(accessToken);
      setDriveNeedsAuth(false);
      await refreshDriveBackups(accessToken);
      onNotice(`Connected Google Drive as ${user.email || user.displayName || 'Google user'}`);
    } catch (err) {
      setDriveStatusMsg((err as Error).message || 'Google Sign-In was cancelled or failed.');
    } finally {
      setDriveSigningIn(false);
    }
  };

  const handleGoogleSignOut = async () => {
    await googleDriveSignOut();
    setDriveUser(null);
    setDriveToken(null);
    setDriveFolderId(null);
    setDriveFiles([]);
    setDriveNeedsAuth(true);
    setDriveStatusMsg(null);
    onNotice('Disconnected Google Drive');
  };

  const handleImportFromGoogleDrive = async (file: GoogleDriveBackupFile) => {
    const token = getGoogleDriveAccessToken() ?? driveToken;
    if (!token) {
      setDriveNeedsAuth(true);
      return;
    }
    setDriveBusy(true);
    setDriveStatusMsg(null);
    try {
      const buf = await downloadGoogleDriveBackup(token, file.id);
      const contentBase64 = arrayBufferToBase64(buf);
      const res = await authFetch('/api/backups/upload', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          filename: file.name,
          contentBase64,
          source: 'gdrive',
        }),
      });
      const body = (await res.json()) as BackupRecord & { error?: string };
      if (!res.ok) {
        setDriveStatusMsg(body.error || 'Failed to import downloaded Drive backup.');
        return;
      }
      await fetchBackups();
      onNotice(`Imported ${body.filename} from Google Drive into local backup folder`);
    } catch (err) {
      setDriveStatusMsg((err as Error).message || 'Google Drive download failed.');
    } finally {
      setDriveBusy(false);
    }
  };

  const handleConfirmModalAction = async () => {
    if (!confirmModal) return;
    setConfirmBusy(true);
    setErrorMsg(null);
    try {
      if (confirmModal.kind === 'restore') {
        const res = await authFetch('/api/backups/restore', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            filename: confirmModal.backup.filename,
            scopes: confirmModal.selectedScopes,
            createSafetyBackup: confirmModal.createSafetyBackup,
          }),
        });
        const body = (await res.json()) as BackupRestoreResult & { error?: string };
        if (!res.ok) {
          setErrorMsg(body.error || 'Restore failed.');
          return;
        }
        setRestoreResult(body);
        setConfirmModal(null);
        await fetchBackups();
        await onRefreshSnapshot();
        onNotice(
          `Restored ${body.restoredFiles.length} file(s) from ${body.filename}`
        );
        return;
      }

      if (confirmModal.kind === 'delete-local') {
        const res = await authFetch(
          `/api/backups/${encodeURIComponent(confirmModal.backup.filename)}`,
          { method: 'DELETE' }
        );
        if (!res.ok) {
          const body = (await res.json().catch(() => ({}))) as { error?: string };
          setErrorMsg(body.error || 'Delete failed.');
          return;
        }
        const deletedName = confirmModal.backup.filename;
        setConfirmModal(null);
        await fetchBackups();
        onNotice(`Deleted local backup ${deletedName}`);
        return;
      }

      if (confirmModal.kind === 'gdrive-upload') {
        const token = getGoogleDriveAccessToken() ?? driveToken;
        if (!token) {
          setDriveNeedsAuth(true);
          setConfirmModal(null);
          return;
        }
        setDriveBusy(true);
        let folderId = driveFolderId;
        if (!folderId) {
          const refreshed = await listGoogleDriveBackups(token);
          folderId = refreshed.folderId;
          setDriveFolderId(folderId);
        }
        let uploadedCount = 0;
        for (const rec of confirmModal.backups) {
          const dlRes = await authFetch(
            `/api/backups/${encodeURIComponent(rec.filename)}/download`
          );
          if (!dlRes.ok) {
            throw new Error(`Could not read local backup ${rec.filename}.`);
          }
          const blob = await dlRes.blob();
          const desc = `${rec.label} (${rec.stationCallsign}) — Scopes: ${rec.scopes.join(', ')}`;
          await uploadBackupBlobToGoogleDrive(token, folderId, rec.filename, blob, desc);
          uploadedCount += 1;
        }
        setConfirmModal(null);
        await refreshDriveBackups(token);
        onNotice(
          `Copied ${uploadedCount} backup(s) to Google Drive /${GOOGLE_DRIVE_BACKUP_FOLDER}`
        );
        return;
      }

      if (confirmModal.kind === 'gdrive-delete') {
        const token = getGoogleDriveAccessToken() ?? driveToken;
        if (!token) {
          setDriveNeedsAuth(true);
          setConfirmModal(null);
          return;
        }
        setDriveBusy(true);
        await deleteGoogleDriveBackup(token, confirmModal.file.id);
        const deletedName = confirmModal.file.name;
        setConfirmModal(null);
        await refreshDriveBackups(token);
        onNotice(`Deleted ${deletedName} from Google Drive`);
      }
    } catch (err) {
      const msg = (err as Error).message || 'Action failed.';
      setErrorMsg(msg);
      if (confirmModal.kind === 'gdrive-upload' || confirmModal.kind === 'gdrive-delete') {
        setDriveStatusMsg(msg);
      }
    } finally {
      setConfirmBusy(false);
      setDriveBusy(false);
    }
  };

  const backups = data?.backups ?? [];
  const latestBackup = backups[0] ?? null;
  const activeUsbDrive =
    usbScan?.drives.find((d) => d.device === selectedUsbDevice) ?? usbScan?.drives[0] ?? null;

  return (
    <div className="space-y-6">
      {/* Header & Local Backup Settings */}
      <section className="rounded-md border border-[#222B38] bg-[#11161D] p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Archive className="h-4 w-4 text-[#38BDF8]" />
              <h2 className="text-base font-semibold text-[#EEF2F6]">
                Backup &amp; Restore
              </h2>
            </div>
            <p className="text-xs text-[#94A3B8]">
              Automatically snapshots AllStarLink, DVSwitch, Piper Announcements, and DVSwitch Console settings to local disk after changes, with FAT32 USB thumb drive and Google Drive copy/restore support.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void fetchBackups()}
              className="inline-flex items-center gap-1.5 rounded-md border border-[#222B38] bg-[#181F29] px-3 py-1.5 text-xs font-medium text-[#CBD5E1] hover:border-[#38BDF8] cursor-pointer"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              <span>Refresh</span>
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept=".gz,.dvsbak.gz"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void handleLocalFileUpload(f);
              }}
            />
            <button
              type="button"
              disabled={uploadingLocal}
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 rounded-md border border-[#222B38] bg-[#181F29] px-3 py-1.5 text-xs font-medium text-[#EEF2F6] hover:border-[#38BDF8] disabled:opacity-50 cursor-pointer"
            >
              <Upload className="h-3.5 w-3.5 text-[#38BDF8]" />
              <span>{uploadingLocal ? 'Importing...' : 'Import .dvsbak.gz'}</span>
            </button>
          </div>
        </div>

        {/* Local Folder + Auto-Backup Controls */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
          <div className="rounded-md border border-[#1E2734] bg-[#0B0F14] p-3.5 space-y-1">
            <div className="flex items-center gap-2 text-[11px] uppercase tracking-wider text-[#64748B]">
              <HardDrive className="h-3.5 w-3.5 text-[#38BDF8]" />
              <span>Local Backup Folder</span>
            </div>
            <div className="font-mono text-xs text-[#EEF2F6] break-all">
              {data?.backupDir ?? 'Loading...'}
            </div>
            <div className="text-[11px] text-[#94A3B8]">
              {backups.length} backup{backups.length === 1 ? '' : 's'} stored locally (
              {host.mode === 'live-debian' ? 'Live Debian 13 Host' : 'Workbench Mode'})
            </div>
          </div>

          <div className="rounded-md border border-[#1E2734] bg-[#0B0F14] p-3.5 flex flex-col justify-between gap-2">
            <label className="flex items-start gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                disabled={savingSettings}
                checked={data?.settings.autoBackupOnChange ?? true}
                onChange={(e) => void handleToggleAutoBackup(e.target.checked)}
                className="mt-0.5 h-4 w-4 accent-[#0284C7]"
              />
              <div className="text-xs">
                <div className="font-medium text-[#EEF2F6]">
                  Auto-Backup After Changes
                </div>
                <p className="text-[11px] text-[#94A3B8]">
                  Saves a fresh local snapshot whenever AllStarLink, DVSwitch, Piper Announcements, or Console settings change.
                </p>
              </div>
            </label>
            <div className="text-[11px] font-mono text-[#64748B]">
              Last auto-backup: {formatDateTime(data?.lastAutoBackupAt)}
            </div>
          </div>

          <div className="rounded-md border border-[#1E2734] bg-[#0B0F14] p-3.5 flex flex-col justify-between gap-2">
            <div className="text-xs font-medium text-[#EEF2F6]">
              Auto-Backup Retention
            </div>
            <div className="flex items-center gap-2">
              <label htmlFor="max-auto-backups" className="text-[11px] text-[#94A3B8]">
                Keep latest:
              </label>
              <select
                id="max-auto-backups"
                disabled={savingSettings}
                value={data?.settings.maxAutoBackups ?? 15}
                onChange={(e) => void handleUpdateMaxAutoBackups(Number(e.target.value))}
                className="rounded border border-[#222B38] bg-[#11161D] px-2.5 py-1 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
              >
                {[5, 10, 15, 25, 50].map((n) => (
                  <option key={n} value={n}>
                    {n} auto snapshots
                  </option>
                ))}
              </select>
            </div>
            <div className="text-[11px] text-[#64748B]">
              Manual &amp; pre-restore backups are never auto-pruned.
            </div>
          </div>
        </div>

        {/* Create Manual Backup Panel */}
        <div className="rounded-md border border-[#1E2734] bg-[#0B0F14]/90 p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs font-semibold text-[#EEF2F6]">
              Create Manual Backup Snapshot
            </div>
            <span className="font-mono text-[11px] text-[#64748B]">
              Format: gzip JSON archive (.dvsbak.gz, FAT32-safe filename)
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
            {SCOPE_META.map((scope) => {
              const checked = selectedScopes.includes(scope.id);
              return (
                <label
                  key={scope.id}
                  className={`flex items-start gap-2.5 rounded-md border p-2.5 cursor-pointer transition-colors ${
                    checked
                      ? 'border-[#38BDF8]/60 bg-[#0C2438]/40'
                      : 'border-[#222B38] bg-[#11161D]'
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => toggleScope(scope.id)}
                    className="mt-0.5 h-3.5 w-3.5 accent-[#0284C7]"
                  />
                  <div className="min-w-0">
                    <div className="text-xs font-medium text-[#EEF2F6]">{scope.label}</div>
                    <div className="mt-0.5 text-[11px] text-[#94A3B8] leading-snug">
                      {scope.description}
                    </div>
                  </div>
                </label>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <input
              type="text"
              value={backupLabel}
              onChange={(e) => setBackupLabel(e.target.value)}
              placeholder="Optional backup label (e.g. Before Repeater Retune)"
              maxLength={80}
              className="flex-1 min-w-[220px] rounded-md border border-[#222B38] bg-[#11161D] px-3 py-2 text-xs text-[#EEF2F6] placeholder-[#64748B] focus:border-[#38BDF8] focus:outline-none"
            />
            <button
              type="button"
              disabled={creating}
              onClick={() => void handleCreateBackup()}
              className="inline-flex items-center gap-2 rounded-md bg-[#0284C7] px-4 py-2 text-xs font-medium text-white hover:bg-[#0369A1] disabled:opacity-50 whitespace-nowrap cursor-pointer"
            >
              <Archive className="h-3.5 w-3.5" />
              <span>{creating ? 'Creating Backup...' : 'Create Backup Now'}</span>
            </button>
          </div>
        </div>

        {/* Error / Restore Banners */}
        {errorMsg && (
          <div className="flex items-start justify-between gap-3 rounded-md border border-[#DC2626]/50 bg-[#2A1215] px-4 py-3 text-xs text-[#FCA5A5]">
            <div className="flex items-start gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-[#EF4444]" />
              <span>{errorMsg}</span>
            </div>
            <button
              type="button"
              onClick={() => setErrorMsg(null)}
              className="text-[#FCA5A5] hover:text-white cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {restoreResult && (
          <div className="rounded-md border border-[#16A34A]/50 bg-[#0D2118] px-4 py-3 text-xs text-[#BBF7D0] space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 font-semibold text-[#DCFCE7]">
                <CheckCircle2 className="h-4 w-4 text-[#22C55E]" />
                <span>
                  Restored {restoreResult.restoredFiles.length} file(s) from {restoreResult.filename}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setRestoreResult(null)}
                className="text-[#86EFAC] hover:text-white cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
            <div className="font-mono text-[11px] text-[#86EFAC]">
              Restored sections: {restoreResult.restoredScopes.join(', ')}
              {restoreResult.safetyBackupFilename
                ? ` · Safety backup: ${restoreResult.safetyBackupFilename}`
                : ''}
              {restoreResult.reloadedServices.length > 0
                ? ` · Reloaded: ${restoreResult.reloadedServices.join(', ')}`
                : ''}
            </div>
            {restoreResult.warnings.length > 0 && (
              <ul className="list-disc pl-5 text-[11px] text-[#FDE68A] space-y-0.5">
                {restoreResult.warnings.map((w, idx) => (
                  <li key={idx}>{w}</li>
                ))}
              </ul>
            )}
          </div>
        )}
      </section>

      {/* External Destinations: FAT32 USB Thumb Drive & Google Drive */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        {/* FAT32 USB Thumb Drive Panel */}
        <section className="rounded-md border border-[#222B38] bg-[#11161D] p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Usb className="h-4 w-4 text-[#38BDF8]" />
              <h3 className="text-sm font-semibold text-[#EEF2F6]">
                FAT32 USB Thumb Drive
              </h3>
            </div>
            <button
              type="button"
              disabled={scanningUsb}
              onClick={() => void handleScanUsb()}
              className="inline-flex items-center gap-1.5 rounded-md border border-[#222B38] bg-[#181F29] px-3 py-1.5 text-xs font-medium text-[#EEF2F6] hover:border-[#38BDF8] disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${scanningUsb ? 'animate-spin text-[#38BDF8]' : ''}`} />
              <span>{scanningUsb ? 'Scanning...' : 'Scan USB Drives'}</span>
            </button>
          </div>

          <p className="text-xs text-[#94A3B8]">
            Scans for removable FAT32 (<span className="font-mono text-[#CBD5E1]">vfat</span>) USB flash drives and copies backups into{' '}
            <span className="font-mono text-[#CBD5E1]">/DVSwitch-Backups</span>.
          </p>

          {usbScan && usbScan.drives.length > 0 ? (
            <div className="space-y-3">
              <div className="space-y-2">
                {usbScan.drives.map((drive) => {
                  const selected = drive.device === (activeUsbDrive?.device ?? '');
                  return (
                    <button
                      key={drive.device}
                      type="button"
                      onClick={() => setSelectedUsbDevice(drive.device)}
                      className={`w-full text-left rounded-md border p-3 transition-colors cursor-pointer ${
                        selected
                          ? 'border-[#38BDF8] bg-[#0C2438]/60'
                          : 'border-[#222B38] bg-[#0B0F14] hover:border-[#334155]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-[#EEF2F6]">
                          {drive.label} ({drive.device})
                        </span>
                        <span className="font-mono text-[11px] text-[#38BDF8]">
                          {drive.fsType} · {formatBytes(drive.sizeBytes)}
                        </span>
                      </div>
                      <div className="mt-1 font-mono text-[11px] text-[#94A3B8]">
                        {drive.vendor} {drive.model} ·{' '}
                        {drive.mounted
                          ? `Mounted at ${drive.mountPoint}`
                          : 'Auto-mounted safely during copy/import'}
                      </div>
                    </button>
                  );
                })}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={usbBusy || !latestBackup || !activeUsbDrive}
                  onClick={() =>
                    latestBackup && void handleCopyToUsb([latestBackup.filename])
                  }
                  className="inline-flex items-center gap-1.5 rounded-md bg-[#0284C7] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#0369A1] disabled:opacity-50 cursor-pointer"
                >
                  <Usb className="h-3.5 w-3.5" />
                  <span>{usbBusy ? 'Copying...' : 'Copy Latest to USB'}</span>
                </button>
                <button
                  type="button"
                  disabled={usbBusy || backups.length === 0 || !activeUsbDrive}
                  onClick={() =>
                    void handleCopyToUsb(backups.map((b) => b.filename))
                  }
                  className="inline-flex items-center gap-1.5 rounded-md border border-[#222B38] bg-[#181F29] px-3 py-1.5 text-xs font-medium text-[#EEF2F6] hover:border-[#38BDF8] disabled:opacity-50 cursor-pointer"
                >
                  <span>Copy All ({backups.length}) to USB</span>
                </button>
              </div>

              {activeUsbDrive && activeUsbDrive.existingBackups.length > 0 && (
                <div className="rounded-md border border-[#1E2734] bg-[#0B0F14] p-3 space-y-2">
                  <div className="text-[11px] font-medium text-[#CBD5E1]">
                    Backups found on {activeUsbDrive.label} ({activeUsbDrive.backupFolder})
                  </div>
                  <div className="divide-y divide-[#1A222E]">
                    {activeUsbDrive.existingBackups.map((uf) => (
                      <div
                        key={uf.filename}
                        className="py-1.5 flex items-center justify-between gap-2 text-xs"
                      >
                        <div className="min-w-0">
                          <div className="font-mono text-[11px] text-[#EEF2F6] truncate">
                            {uf.filename}
                          </div>
                          <div className="text-[10px] text-[#64748B]">
                            {formatBytes(uf.sizeBytes)} · {formatDateTime(uf.modifiedAt)}
                          </div>
                        </div>
                        <button
                          type="button"
                          disabled={usbBusy}
                          onClick={() =>
                            void handleImportFromUsb(activeUsbDrive.device, uf.filename)
                          }
                          className="inline-flex items-center gap-1 rounded border border-[#222B38] bg-[#11161D] px-2.5 py-1 text-[11px] text-[#38BDF8] hover:border-[#38BDF8] shrink-0 cursor-pointer"
                        >
                          <Download className="h-3 w-3" />
                          <span>Import</span>
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="rounded-md border border-dashed border-[#222B38] bg-[#0B0F14] p-4 text-xs text-[#94A3B8]">
              {usbScan?.note ||
                'No FAT32 USB thumb drive detected yet. Plug in a FAT32-formatted USB drive and click Scan USB Drives.'}
            </div>
          )}
        </section>

        {/* Google Drive Backup Sync Panel */}
        <section className="rounded-md border border-[#222B38] bg-[#11161D] p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Cloud className="h-4 w-4 text-[#38BDF8]" />
              <h3 className="text-sm font-semibold text-[#EEF2F6]">
                Google Drive Backups
              </h3>
            </div>
            {!driveNeedsAuth && driveToken && (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={driveBusy}
                  onClick={() => void refreshDriveBackups()}
                  className="inline-flex items-center gap-1.5 rounded-md border border-[#222B38] bg-[#181F29] px-2.5 py-1 text-[11px] font-medium text-[#CBD5E1] hover:border-[#38BDF8] cursor-pointer"
                >
                  <RefreshCw className={`h-3 w-3 ${driveBusy ? 'animate-spin text-[#38BDF8]' : ''}`} />
                  <span>Refresh</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleGoogleSignOut()}
                  className="rounded-md border border-[#222B38] bg-[#181F29] px-2.5 py-1 text-[11px] font-medium text-[#94A3B8] hover:border-[#EF4444] hover:text-[#FCA5A5] cursor-pointer"
                >
                  Sign Out
                </button>
              </div>
            )}
          </div>

          <p className="text-xs text-[#94A3B8]">
            Copy backups into your Google Drive{' '}
            <span className="font-mono text-[#CBD5E1]">{GOOGLE_DRIVE_BACKUP_FOLDER}</span> folder or pull a previous backup back onto this server.
          </p>

          {driveStatusMsg && (
            <div className="rounded-md border border-[#F59E0B]/40 bg-[#271C0B] px-3 py-2 text-xs text-[#FDE68A]">
              {driveStatusMsg}
            </div>
          )}

          {driveNeedsAuth || !driveToken ? (
            <div className="rounded-md border border-[#1E2734] bg-[#0B0F14] p-4 flex flex-col items-start gap-3">
              <div className="text-xs text-[#CBD5E1]">
                Sign in with your Google account to copy backups to Google Drive and browse backups stored by this app.
              </div>
              <button
                type="button"
                disabled={driveSigningIn}
                onClick={() => void handleGoogleSignIn()}
                className="inline-flex items-center gap-3 rounded-md border border-[#CBD5E1] bg-white px-4 py-2 text-xs font-medium text-[#1F2937] shadow-sm hover:bg-[#F8FAFC] disabled:opacity-60 cursor-pointer"
              >
                <svg
                  version="1.1"
                  xmlns="http://www.w3.org/2000/svg"
                  viewBox="0 0 48 48"
                  className="h-4 w-4 shrink-0"
                >
                  <path
                    fill="#EA4335"
                    d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
                  />
                  <path
                    fill="#4285F4"
                    d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
                  />
                  <path
                    fill="#FBBC05"
                    d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
                  />
                  <path
                    fill="#34A853"
                    d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
                  />
                  <path fill="none" d="M0 0h48v48H0z" />
                </svg>
                <span>{driveSigningIn ? 'Signing in...' : 'Sign in with Google'}</span>
              </button>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[#1E2734] bg-[#0B0F14] px-3 py-2 text-xs">
                <div className="text-[#CBD5E1]">
                  Connected as{' '}
                  <span className="font-mono text-[#38BDF8]">
                    {driveUser?.email || driveUser?.displayName || 'Google Drive User'}
                  </span>
                </div>
                <button
                  type="button"
                  disabled={driveBusy || !latestBackup}
                  onClick={() =>
                    latestBackup &&
                    setConfirmModal({
                      kind: 'gdrive-upload',
                      backups: [latestBackup],
                    })
                  }
                  className="inline-flex items-center gap-1.5 rounded-md bg-[#0284C7] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#0369A1] disabled:opacity-50 cursor-pointer"
                >
                  <CloudUpload className="h-3.5 w-3.5" />
                  <span>Copy Latest to Drive</span>
                </button>
              </div>

              {driveFiles.length === 0 ? (
                <div className="rounded-md border border-dashed border-[#222B38] bg-[#0B0F14] p-4 text-xs text-[#94A3B8]">
                  No backups uploaded to <span className="font-mono">{GOOGLE_DRIVE_BACKUP_FOLDER}</span> yet. Use{' '}
                  <span className="text-[#EEF2F6]">Copy Latest to Drive</span> or the Drive icon next to any local backup below.
                </div>
              ) : (
                <div className="rounded-md border border-[#1E2734] bg-[#0B0F14] divide-y divide-[#1A222E] max-h-60 overflow-y-auto">
                  {driveFiles.map((file) => (
                    <div
                      key={file.id}
                      className="px-3 py-2.5 flex items-center justify-between gap-2 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="font-mono text-[11px] text-[#EEF2F6] truncate">
                          {file.name}
                        </div>
                        <div className="text-[10px] text-[#64748B]">
                          {formatBytes(file.sizeBytes)} · {formatDateTime(file.modifiedTime)}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          disabled={driveBusy}
                          onClick={() => void handleImportFromGoogleDrive(file)}
                          className="inline-flex items-center gap-1 rounded border border-[#222B38] bg-[#11161D] px-2 py-1 text-[11px] text-[#38BDF8] hover:border-[#38BDF8] cursor-pointer"
                        >
                          <Download className="h-3 w-3" />
                          <span>Pull to Local</span>
                        </button>
                        <button
                          type="button"
                          disabled={driveBusy}
                          onClick={() => setConfirmModal({ kind: 'gdrive-delete', file })}
                          title="Delete from Google Drive"
                          className="inline-flex items-center rounded border border-[#222B38] bg-[#11161D] p-1 text-[#94A3B8] hover:border-[#EF4444] hover:text-[#FCA5A5] cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </section>
      </div>

      {/* Local Disk Backups Table */}
      <section className="rounded-md border border-[#222B38] bg-[#11161D] overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#222B38] px-5 py-3.5">
          <div>
            <h3 className="text-sm font-semibold text-[#EEF2F6]">
              Local Disk Backups
            </h3>
            <p className="text-[11px] text-[#94A3B8]">
              Restore any snapshot (select all or specific sections), download a local copy, or copy to FAT32 USB / Google Drive.
            </p>
          </div>
          <span className="font-mono text-[11px] text-[#64748B]">
            {backups.length} snapshot{backups.length === 1 ? '' : 's'}
          </span>
        </div>

        {loading ? (
          <div className="p-6 text-xs text-[#94A3B8]">Loading local backups...</div>
        ) : backups.length === 0 ? (
          <div className="p-6 text-xs text-[#94A3B8]">
            No local backups yet. Click <span className="text-[#EEF2F6] font-medium">Create Backup Now</span> above, or make any configuration change to trigger an automatic backup.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-[#1E2734] bg-[#0B0F14] text-[11px] uppercase tracking-wider text-[#64748B]">
                  <th className="px-4 py-2.5 font-medium">Backup</th>
                  <th className="px-4 py-2.5 font-medium">Type</th>
                  <th className="px-4 py-2.5 font-medium">Included Sections</th>
                  <th className="px-4 py-2.5 font-medium">Size / Files</th>
                  <th className="px-4 py-2.5 font-medium">Created</th>
                  <th className="px-4 py-2.5 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1A222E]">
                {backups.map((b) => (
                  <tr key={b.filename} className="hover:bg-[#141B24]">
                    <td className="px-4 py-3 align-top">
                      <div className="font-medium text-[#EEF2F6]">{b.label}</div>
                      <div className="font-mono text-[11px] text-[#64748B]">{b.filename}</div>
                      {b.reason && (
                        <div className="mt-0.5 text-[11px] text-[#94A3B8]">{b.reason}</div>
                      )}
                    </td>
                    <td className="px-4 py-3 align-top whitespace-nowrap">
                      <span
                        className={`inline-block rounded px-2 py-0.5 font-mono text-[10px] uppercase border ${
                          b.trigger === 'auto'
                            ? 'border-[#38BDF8]/40 bg-[#0C2438]/60 text-[#38BDF8]'
                            : b.trigger === 'pre-restore'
                            ? 'border-[#F59E0B]/40 bg-[#271C0B] text-[#FBBF24]'
                            : 'border-[#22C55E]/40 bg-[#0D2118] text-[#4ADE80]'
                        }`}
                      >
                        {b.trigger}
                      </span>
                    </td>
                    <td className="px-4 py-3 align-top">
                      <div className="flex flex-wrap gap-1">
                        {b.scopes.map((s) => (
                          <span
                            key={s}
                            className="rounded border border-[#222B38] bg-[#0B0F14] px-1.5 py-0.5 font-mono text-[10px] text-[#CBD5E1]"
                          >
                            {s}
                          </span>
                        ))}
                      </div>
                    </td>
                    <td className="px-4 py-3 align-top whitespace-nowrap font-mono text-[11px] text-[#CBD5E1]">
                      <div>{formatBytes(b.sizeBytes)}</div>
                      <div className="text-[#64748B]">{b.fileCount} files</div>
                    </td>
                    <td className="px-4 py-3 align-top whitespace-nowrap text-[11px] text-[#94A3B8]">
                      {formatDateTime(b.createdAt)}
                    </td>
                    <td className="px-4 py-3 align-top whitespace-nowrap">
                      <div className="flex items-center justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            setConfirmModal({
                              kind: 'restore',
                              backup: b,
                              selectedScopes: [...b.scopes],
                              createSafetyBackup: true,
                            })
                          }
                          className="inline-flex items-center gap-1 rounded border border-[#0284C7]/60 bg-[#0C2438]/70 px-2.5 py-1 text-[11px] font-medium text-[#38BDF8] hover:bg-[#0284C7] hover:text-white cursor-pointer"
                        >
                          <RotateCcw className="h-3 w-3" />
                          <span>Restore</span>
                        </button>
                        {activeUsbDrive && (
                          <button
                            type="button"
                            disabled={usbBusy}
                            onClick={() => void handleCopyToUsb([b.filename])}
                            title={`Copy to FAT32 USB (${activeUsbDrive.label})`}
                            className="inline-flex items-center rounded border border-[#222B38] bg-[#181F29] p-1.5 text-[#CBD5E1] hover:border-[#38BDF8] hover:text-[#38BDF8] cursor-pointer"
                          >
                            <Usb className="h-3.5 w-3.5" />
                          </button>
                        )}
                        {!driveNeedsAuth && driveToken && (
                          <button
                            type="button"
                            disabled={driveBusy}
                            onClick={() =>
                              setConfirmModal({ kind: 'gdrive-upload', backups: [b] })
                            }
                            title={`Copy to Google Drive /${GOOGLE_DRIVE_BACKUP_FOLDER}`}
                            className="inline-flex items-center rounded border border-[#222B38] bg-[#181F29] p-1.5 text-[#CBD5E1] hover:border-[#38BDF8] hover:text-[#38BDF8] cursor-pointer"
                          >
                            <CloudUpload className="h-3.5 w-3.5" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() =>
                            void downloadAuthenticatedFile(
                              `/api/backups/${encodeURIComponent(b.filename)}/download`,
                              b.filename
                            )
                          }
                          title="Download backup archive"
                          className="inline-flex items-center rounded border border-[#222B38] bg-[#181F29] p-1.5 text-[#CBD5E1] hover:border-[#38BDF8] cursor-pointer"
                        >
                          <Download className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmModal({ kind: 'delete-local', backup: b })}
                          title="Delete local backup"
                          className="inline-flex items-center rounded border border-[#222B38] bg-[#181F29] p-1.5 text-[#94A3B8] hover:border-[#EF4444] hover:text-[#FCA5A5] cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Explicit Confirmation Modal (Restore, Local Delete, Google Drive Upload/Delete) */}
      {confirmModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 px-4">
          <div className="w-full max-w-lg rounded-lg border border-[#222B38] bg-[#11161D] p-5 shadow-2xl space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2">
                {confirmModal.kind === 'restore' ? (
                  <RotateCcw className="h-4 w-4 text-[#38BDF8]" />
                ) : confirmModal.kind === 'gdrive-upload' ? (
                  <CloudUpload className="h-4 w-4 text-[#38BDF8]" />
                ) : (
                  <AlertTriangle className="h-4 w-4 text-[#EF4444]" />
                )}
                <h4 className="text-sm font-semibold text-[#EEF2F6]">
                  {confirmModal.kind === 'restore'
                    ? 'Confirm Configuration Restore'
                    : confirmModal.kind === 'delete-local'
                    ? 'Delete Local Backup?'
                    : confirmModal.kind === 'gdrive-upload'
                    ? 'Copy Backup to Google Drive?'
                    : 'Delete Backup from Google Drive?'}
                </h4>
              </div>
              <button
                type="button"
                disabled={confirmBusy}
                onClick={() => setConfirmModal(null)}
                className="text-[#94A3B8] hover:text-white cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {confirmModal.kind === 'restore' && (
              <div className="space-y-3 text-xs text-[#CBD5E1]">
                <p>
                  Restore configuration and files from{' '}
                  <span className="font-mono text-[#EEF2F6]">{confirmModal.backup.filename}</span>{' '}
                  (created {formatDateTime(confirmModal.backup.createdAt)}). Select which sections to restore:
                </p>
                <div className="space-y-1.5">
                  {SCOPE_META.filter((s) => confirmModal.backup.scopes.includes(s.id)).map((s) => {
                    const checked = confirmModal.selectedScopes.includes(s.id);
                    return (
                      <label
                        key={s.id}
                        className="flex items-center gap-2.5 rounded border border-[#1E2734] bg-[#0B0F14] px-3 py-2 cursor-pointer"
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => {
                            const next = checked
                              ? confirmModal.selectedScopes.filter((x) => x !== s.id)
                              : [...confirmModal.selectedScopes, s.id];
                            if (next.length === 0) return;
                            setConfirmModal({ ...confirmModal, selectedScopes: next });
                          }}
                          className="h-3.5 w-3.5 accent-[#0284C7]"
                        />
                        <span className="font-medium text-[#EEF2F6]">{s.label}</span>
                        <span className="text-[11px] text-[#64748B] truncate">
                          — {s.description}
                        </span>
                      </label>
                    );
                  })}
                </div>
                <label className="flex items-center gap-2 rounded border border-[#16A34A]/40 bg-[#0D2118] px-3 py-2 text-[#BBF7D0] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={confirmModal.createSafetyBackup}
                    onChange={(e) =>
                      setConfirmModal({
                        ...confirmModal,
                        createSafetyBackup: e.target.checked,
                      })
                    }
                    className="h-3.5 w-3.5 accent-[#16A34A]"
                  />
                  <ShieldCheck className="h-3.5 w-3.5 text-[#22C55E] shrink-0" />
                  <span>Create a pre-restore safety backup before applying changes (Recommended)</span>
                </label>
              </div>
            )}

            {confirmModal.kind === 'delete-local' && (
              <p className="text-xs text-[#CBD5E1]">
                Permanently delete local backup{' '}
                <span className="font-mono text-[#EEF2F6]">{confirmModal.backup.filename}</span>{' '}
                ({formatBytes(confirmModal.backup.sizeBytes)}) from local disk? This action cannot be undone.
              </p>
            )}

            {confirmModal.kind === 'gdrive-upload' && (
              <div className="space-y-2 text-xs text-[#CBD5E1]">
                <p>
                  Upload {confirmModal.backups.length} backup file(s) to your Google Drive folder{' '}
                  <span className="font-mono text-[#38BDF8]">{GOOGLE_DRIVE_BACKUP_FOLDER}</span>:
                </p>
                <ul className="rounded border border-[#1E2734] bg-[#0B0F14] p-2.5 font-mono text-[11px] text-[#EEF2F6] space-y-1">
                  {confirmModal.backups.map((b) => (
                    <li key={b.filename}>
                      {b.filename} ({formatBytes(b.sizeBytes)})
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {confirmModal.kind === 'gdrive-delete' && (
              <p className="text-xs text-[#CBD5E1]">
                Permanently delete{' '}
                <span className="font-mono text-[#EEF2F6]">{confirmModal.file.name}</span> from your Google Drive{' '}
                <span className="font-mono text-[#38BDF8]">{GOOGLE_DRIVE_BACKUP_FOLDER}</span> folder? This action cannot be undone.
              </p>
            )}

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#1E2734]">
              <button
                type="button"
                disabled={confirmBusy}
                onClick={() => setConfirmModal(null)}
                className="rounded-md border border-[#222B38] bg-[#181F29] px-3.5 py-1.5 text-xs font-medium text-[#CBD5E1] hover:border-[#334155] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={confirmBusy}
                onClick={() => void handleConfirmModalAction()}
                className={`rounded-md px-4 py-1.5 text-xs font-medium text-white disabled:opacity-50 cursor-pointer ${
                  confirmModal.kind === 'delete-local' || confirmModal.kind === 'gdrive-delete'
                    ? 'bg-[#DC2626] hover:bg-[#B91C1C]'
                    : 'bg-[#0284C7] hover:bg-[#0369A1]'
                }`}
              >
                {confirmBusy
                  ? 'Working...'
                  : confirmModal.kind === 'restore'
                  ? 'Confirm Restore'
                  : confirmModal.kind === 'gdrive-upload'
                  ? 'Confirm Upload to Drive'
                  : 'Confirm Delete'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
