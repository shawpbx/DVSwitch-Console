import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  Check,
  CheckCircle2,
  Cloud,
  CloudUpload,
  Copy,
  Download,
  ExternalLink,
  HardDrive,
  Package,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Terminal,
  Trash2,
  Unplug,
  Upload,
  Usb,
  X,
} from 'lucide-react';
import type {
  BackupInstallMissingJob,
  BackupListResponse,
  BackupMissingServicesReport,
  BackupRecord,
  BackupRestoreResult,
  BackupScope,
  GoogleDriveAuthSession,
  GoogleDriveBackupFile,
  GoogleDriveStatusResponse,
  HostEnvironment,
  UsbScanResponse,
} from '../types/dvswitch';
import { authFetch, downloadAuthenticatedFile } from '../lib/auth';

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
const RCLONE_AUTH_CMD = 'rclone authorize "drive"';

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
    }
  | {
      kind: 'gdrive-disconnect';
      remoteName: string;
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
  const [usbStatusMsg, setUsbStatusMsg] = useState<string | null>(null);

  // Personal Google Drive (server-side rclone) state
  const [driveStatus, setDriveStatus] = useState<GoogleDriveStatusResponse | null>(null);
  const [driveLoading, setDriveLoading] = useState(false);
  const [installingRclone, setInstallingRclone] = useState(false);
  const [startingDriveAuth, setStartingDriveAuth] = useState(false);
  const [driveAuthSession, setDriveAuthSession] = useState<GoogleDriveAuthSession | null>(null);
  const [callbackUrlInput, setCallbackUrlInput] = useState('');
  const [connectingDrive, setConnectingDrive] = useState(false);
  const [driveBusy, setDriveBusy] = useState(false);
  const [driveStatusMsg, setDriveStatusMsg] = useState<string | null>(null);
  const [remoteNameInput, setRemoteNameInput] = useState('gdrive');
  const [folderNameInput, setFolderNameInput] = useState('DVSwitch-Backups');
  const [tokenJsonInput, setTokenJsonInput] = useState('');
  const [copiedAuthCmd, setCopiedAuthCmd] = useState(false);

  // Confirmation modal state
  const [confirmModal, setConfirmModal] = useState<PendingConfirmModal | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);

  // Check & Install Missing Services (for Restore / Bare-Metal Migration)
  const [serviceReport, setServiceReport] = useState<BackupMissingServicesReport | null>(null);
  const [checkingServices, setCheckingServices] = useState(false);
  const [serviceCheckError, setServiceCheckError] = useState<string | null>(null);
  const [selectedMissingComponents, setSelectedMissingComponents] = useState<string[]>([]);
  const [selectedMissingVoices, setSelectedMissingVoices] = useState<string[]>([]);
  const [installJob, setInstallJob] = useState<BackupInstallMissingJob | null>(null);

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
      if (parsed.settings.googleDriveRemote) {
        setRemoteNameInput(parsed.settings.googleDriveRemote);
      }
      if (parsed.settings.googleDriveFolder) {
        setFolderNameInput(parsed.settings.googleDriveFolder);
      }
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

  const fetchDriveStatus = useCallback(async () => {
    setDriveLoading(true);
    try {
      const res = await authFetch('/api/backups/gdrive/status');
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        setDriveStatusMsg(body.error || 'Unable to check Google Drive status.');
        return;
      }
      const parsed = (await res.json()) as GoogleDriveStatusResponse;
      setDriveStatus(parsed);
    } catch (err) {
      setDriveStatusMsg((err as Error).message || 'Failed to check Google Drive status.');
    } finally {
      setDriveLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchBackups();
    void handleScanUsb();
    void fetchDriveStatus();
  }, [fetchBackups, handleScanUsb, fetchDriveStatus]);

  // Auto-detect direct completion when the browser runs directly on the Raspberry Pi / Debian host
  useEffect(() => {
    if (!driveAuthSession) return;
    let stopped = false;
    const timer = window.setInterval(() => {
      void (async () => {
        try {
          const res = await authFetch('/api/backups/gdrive/auth/status');
          if (!res.ok || stopped) return;
          const body = (await res.json()) as {
            active?: boolean;
            completed?: boolean;
            error?: string | null;
          };
          if (stopped) return;
          if (body.completed) {
            setDriveAuthSession(null);
            setCallbackUrlInput('');
            await fetchBackups();
            await fetchDriveStatus();
            onNotice('Connected personal Google Drive automatically');
          } else if (body.error) {
            setDriveStatusMsg(body.error);
          }
        } catch {
          // Ignore transient poll errors
        }
      })();
    }, 2500);
    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
  }, [driveAuthSession, fetchBackups, fetchDriveStatus, onNotice]);

  const inspectBackupServices = useCallback(async (filename: string, scopes: BackupScope[]) => {
    setCheckingServices(true);
    setServiceCheckError(null);
    try {
      const qs = encodeURIComponent(scopes.join(','));
      const res = await authFetch(
        `/api/backups/${encodeURIComponent(filename)}/inspect-services?scopes=${qs}`
      );
      const body = (await res.json()) as BackupMissingServicesReport & { error?: string };
      if (!res.ok) {
        setServiceCheckError(body.error || 'Could not inspect services required by this backup.');
        return;
      }
      setServiceReport(body);
      setSelectedMissingComponents(body.missingComponents.map((c) => c.key));
      setSelectedMissingVoices(
        body.missingVoices.filter((v) => v.inOfficialCatalog).map((v) => v.modelName)
      );
    } catch (err) {
      setServiceCheckError((err as Error).message || 'Service check failed.');
    } finally {
      setCheckingServices(false);
    }
  }, []);

  const restoreModalFilename =
    confirmModal?.kind === 'restore' ? confirmModal.backup.filename : null;
  const restoreModalScopesKey =
    confirmModal?.kind === 'restore' ? confirmModal.selectedScopes.join(',') : '';

  useEffect(() => {
    if (!restoreModalFilename || !restoreModalScopesKey) {
      setServiceReport(null);
      setServiceCheckError(null);
      setSelectedMissingComponents([]);
      setSelectedMissingVoices([]);
      return;
    }
    void inspectBackupServices(
      restoreModalFilename,
      restoreModalScopesKey.split(',') as BackupScope[]
    );
  }, [restoreModalFilename, restoreModalScopesKey, inspectBackupServices]);

  useEffect(() => {
    if (installJob?.status !== 'running') return;
    let stopped = false;
    const timer = window.setInterval(() => {
      void (async () => {
        try {
          const res = await authFetch('/api/backups/install-missing/status');
          if (!res.ok || stopped) return;
          const nextJob = (await res.json()) as BackupInstallMissingJob;
          if (stopped) return;
          setInstallJob(nextJob);
          if (nextJob.status !== 'running') {
            if (restoreModalFilename && restoreModalScopesKey) {
              void inspectBackupServices(
                restoreModalFilename,
                restoreModalScopesKey.split(',') as BackupScope[]
              );
            }
            void onRefreshSnapshot();
            if (nextJob.status === 'completed') {
              onNotice(
                `Installed ${nextJob.installedComponents.length} service(s) and ${nextJob.installedVoices.length} Piper voice(s) — ready to restore`
              );
            }
          }
        } catch {
          // Ignore transient poll errors
        }
      })();
    }, 1500);
    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
  }, [
    installJob?.status,
    inspectBackupServices,
    onNotice,
    onRefreshSnapshot,
    restoreModalFilename,
    restoreModalScopesKey,
  ]);

  const handleInstallMissingServices = async () => {
    if (confirmModal?.kind !== 'restore') return;
    if (selectedMissingComponents.length === 0 && selectedMissingVoices.length === 0) return;
    setServiceCheckError(null);
    try {
      const res = await authFetch('/api/backups/install-missing', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          filename: confirmModal.backup.filename,
          componentKeys: selectedMissingComponents,
          voiceModels: selectedMissingVoices,
        }),
      });
      const body = (await res.json()) as BackupInstallMissingJob & { error?: string };
      if (!res.ok) {
        setServiceCheckError(body.error || 'Could not start missing-services installation.');
        return;
      }
      setInstallJob(body);
    } catch (err) {
      setServiceCheckError((err as Error).message || 'Failed to start installation.');
    }
  };

  const toggleScope = (scope: BackupScope) => {
    setSelectedScopes((prev) => {
      if (prev.includes(scope)) {
        if (prev.length === 1) return prev;
        return prev.filter((s) => s !== scope);
      }
      return [...prev, scope];
    });
  };

  const updateBackupSettings = async (patch: Record<string, unknown>, notice?: string) => {
    setSavingSettings(true);
    try {
      const res = await authFetch('/api/backups/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
      if (res.ok) {
        const updated = await res.json();
        setData((prev) => (prev ? { ...prev, settings: updated } : prev));
        if (notice) onNotice(notice);
        await fetchBackups();
        await fetchDriveStatus();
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
    setUsbStatusMsg(null);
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
      const msg = `Copied ${body.copiedFiles?.length ?? filenames.length} backup(s) to FAT32 USB (${body.destDir ?? '/DVSwitch-Backups'})`;
      setUsbStatusMsg(msg);
      onNotice(msg);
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

  const handleEjectUsb = async (device: string) => {
    setUsbBusy(true);
    setErrorMsg(null);
    setUsbStatusMsg(null);
    try {
      const res = await authFetch('/api/backups/usb/eject', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ device }),
      });
      const body = (await res.json()) as {
        ok?: boolean;
        message?: string;
        error?: string;
      };
      if (!res.ok) {
        setErrorMsg(body.error || 'Failed to unmount/eject USB drive.');
        return;
      }
      const msg = body.message || `Safely unmounted ${device} — safe to remove.`;
      setUsbStatusMsg(msg);
      onNotice(msg);
      await handleScanUsb();
    } catch (err) {
      setErrorMsg((err as Error).message || 'USB unmount/eject failed.');
    } finally {
      setUsbBusy(false);
    }
  };

  const handleInstallRclone = async () => {
    setInstallingRclone(true);
    setDriveStatusMsg(null);
    try {
      const res = await authFetch('/api/backups/gdrive/install-rclone', {
        method: 'POST',
      });
      const body = (await res.json()) as GoogleDriveStatusResponse & { error?: string };
      if (!res.ok) {
        setDriveStatusMsg(body.error || 'Unable to install rclone.');
        return;
      }
      setDriveStatus(body);
      onNotice('Installed rclone on host — ready to connect your personal Google Drive');
    } catch (err) {
      setDriveStatusMsg((err as Error).message || 'Failed to install rclone.');
    } finally {
      setInstallingRclone(false);
    }
  };

  const handleStartGoogleSignIn = async () => {
    setStartingDriveAuth(true);
    setDriveStatusMsg(null);
    try {
      const res = await authFetch('/api/backups/gdrive/auth/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          remoteName: remoteNameInput.trim() || 'gdrive',
          folderName: folderNameInput.trim() || 'DVSwitch-Backups',
        }),
      });
      const body = (await res.json()) as GoogleDriveAuthSession & { error?: string };
      if (!res.ok) {
        setDriveStatusMsg(body.error || 'Could not start Google Drive sign-in.');
        return;
      }
      setDriveAuthSession(body);
      setCallbackUrlInput('');
    } catch (err) {
      setDriveStatusMsg((err as Error).message || 'Failed to start Google Drive sign-in.');
    } finally {
      setStartingDriveAuth(false);
    }
  };

  const handleCompleteGoogleSignIn = async () => {
    if (!driveAuthSession) return;
    setConnectingDrive(true);
    setDriveStatusMsg(null);
    try {
      const res = await authFetch('/api/backups/gdrive/auth/complete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId: driveAuthSession.sessionId,
          callbackUrl: callbackUrlInput,
        }),
      });
      const body = (await res.json()) as GoogleDriveStatusResponse & { error?: string };
      if (!res.ok) {
        setDriveStatusMsg(body.error || 'Could not finish Google Drive sign-in.');
        if (res.status >= 500) {
          setDriveAuthSession(null);
          setCallbackUrlInput('');
        }
        return;
      }
      setDriveAuthSession(null);
      setCallbackUrlInput('');
      setDriveStatus(body);
      await fetchBackups();
      onNotice(`Connected personal Google Drive (${body.activeRemote}:${body.folderName})`);
    } catch (err) {
      setDriveStatusMsg((err as Error).message || 'Failed to finish Google Drive sign-in.');
    } finally {
      setConnectingDrive(false);
    }
  };

  const handleCancelGoogleSignIn = async () => {
    setDriveAuthSession(null);
    setCallbackUrlInput('');
    try {
      await authFetch('/api/backups/gdrive/auth/cancel', { method: 'POST' });
    } catch {
      // Non-fatal
    }
  };

  const handleConnectGoogleDrive = async () => {
    setConnectingDrive(true);
    setDriveStatusMsg(null);
    try {
      const res = await authFetch('/api/backups/gdrive/connect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          remoteName: remoteNameInput.trim() || 'gdrive',
          folderName: folderNameInput.trim() || 'DVSwitch-Backups',
          tokenJson: tokenJsonInput,
        }),
      });
      const body = (await res.json()) as GoogleDriveStatusResponse & { error?: string };
      if (!res.ok) {
        setDriveStatusMsg(body.error || 'Could not connect Google Drive.');
        return;
      }
      setTokenJsonInput('');
      setDriveAuthSession(null);
      setDriveStatus(body);
      await fetchBackups();
      onNotice(`Connected personal Google Drive (${body.activeRemote}:${body.folderName})`);
    } catch (err) {
      setDriveStatusMsg((err as Error).message || 'Failed to connect Google Drive.');
    } finally {
      setConnectingDrive(false);
    }
  };

  const handleImportFromGoogleDrive = async (file: GoogleDriveBackupFile) => {
    setDriveBusy(true);
    setDriveStatusMsg(null);
    try {
      const res = await authFetch('/api/backups/gdrive/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ filename: file.name }),
      });
      const body = (await res.json()) as BackupRecord & { error?: string };
      if (!res.ok) {
        setDriveStatusMsg(body.error || 'Failed to pull backup from Google Drive.');
        return;
      }
      await fetchBackups();
      onNotice(`Pulled ${body.filename} from Google Drive into local backup folder`);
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
        onNotice(`Restored ${body.restoredFiles.length} file(s) from ${body.filename}`);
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
        setDriveBusy(true);
        const res = await authFetch('/api/backups/gdrive/copy', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            filenames: confirmModal.backups.map((b) => b.filename),
          }),
        });
        const body = (await res.json()) as {
          ok?: boolean;
          copiedFiles?: string[];
          folder?: string;
          error?: string;
        };
        if (!res.ok) {
          setDriveStatusMsg(body.error || 'Google Drive upload failed.');
          setConfirmModal(null);
          return;
        }
        setConfirmModal(null);
        await fetchDriveStatus();
        onNotice(
          `Copied ${body.copiedFiles?.length ?? confirmModal.backups.length} backup(s) to Google Drive /${body.folder ?? driveStatus?.folderName ?? 'DVSwitch-Backups'}`
        );
        return;
      }

      if (confirmModal.kind === 'gdrive-delete') {
        setDriveBusy(true);
        const res = await authFetch(
          `/api/backups/gdrive/files/${encodeURIComponent(confirmModal.file.name)}`,
          { method: 'DELETE' }
        );
        if (!res.ok) {
          const body = (await res.json().catch(() => ({}))) as { error?: string };
          setDriveStatusMsg(body.error || 'Google Drive delete failed.');
          setConfirmModal(null);
          return;
        }
        const deletedName = confirmModal.file.name;
        setConfirmModal(null);
        await fetchDriveStatus();
        onNotice(`Deleted ${deletedName} from Google Drive`);
        return;
      }

      if (confirmModal.kind === 'gdrive-disconnect') {
        setDriveBusy(true);
        const res = await authFetch('/api/backups/gdrive/disconnect', {
          method: 'POST',
        });
        if (!res.ok) {
          const body = (await res.json().catch(() => ({}))) as { error?: string };
          setDriveStatusMsg(body.error || 'Failed to disconnect Google Drive.');
          setConfirmModal(null);
          return;
        }
        setConfirmModal(null);
        await fetchBackups();
        await fetchDriveStatus();
        onNotice('Disconnected personal Google Drive remote');
      }
    } catch (err) {
      const msg = (err as Error).message || 'Action failed.';
      setErrorMsg(msg);
      if (confirmModal.kind.startsWith('gdrive-')) {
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
  const driveConnected = Boolean(driveStatus?.rcloneInstalled && driveStatus?.connected);
  const driveFolderLabel = driveStatus?.folderName || data?.settings.googleDriveFolder || 'DVSwitch-Backups';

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
              Automatically snapshots AllStarLink, DVSwitch, Piper Announcements, and DVSwitch Console settings to local disk after changes, with FAT32 USB thumb drive and personal Google Drive (via rclone) copy/restore support.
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
                onChange={(e) =>
                  void updateBackupSettings(
                    { autoBackupOnChange: e.target.checked },
                    e.target.checked
                      ? 'Automatic backups after configuration changes enabled'
                      : 'Automatic backups after configuration changes paused'
                  )
                }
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
                onChange={(e) =>
                  void updateBackupSettings({ maxAutoBackups: Number(e.target.value) })
                }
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

      {/* External Destinations: FAT32 USB Thumb Drive & Personal Google Drive (rclone) */}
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

          {usbStatusMsg && (
            <div className="flex items-start justify-between gap-2 rounded-md border border-[#16A34A]/50 bg-[#0D2118] px-3 py-2 text-xs text-[#BBF7D0]">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#22C55E]" />
                <span>{usbStatusMsg}</span>
              </div>
              <button
                type="button"
                onClick={() => setUsbStatusMsg(null)}
                className="text-[#86EFAC] hover:text-white cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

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
                          : 'Unmounted (auto-mounts safely during copy/import · safe to unplug)'}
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
                  <span>{usbBusy ? 'Working...' : 'Copy Latest to USB'}</span>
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
                <button
                  type="button"
                  disabled={usbBusy || !activeUsbDrive}
                  onClick={() =>
                    activeUsbDrive && void handleEjectUsb(activeUsbDrive.device)
                  }
                  title="Flush pending writes and unmount the selected USB drive so it is safe to unplug"
                  className="inline-flex items-center gap-1.5 rounded-md border border-[#F59E0B]/50 bg-[#271C0B] px-3 py-1.5 text-xs font-medium text-[#FDE68A] hover:border-[#F59E0B] hover:bg-[#3A290F] disabled:opacity-50 cursor-pointer"
                >
                  <Unplug className="h-3.5 w-3.5" />
                  <span>Unmount / Eject</span>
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

        {/* Personal Google Drive Panel (Server-side rclone — Raspberry Pi & Debian 13) */}
        <section className="rounded-md border border-[#222B38] bg-[#11161D] p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Cloud className="h-4 w-4 text-[#38BDF8]" />
              <h3 className="text-sm font-semibold text-[#EEF2F6]">
                Personal Google Drive (via rclone)
              </h3>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={driveLoading || driveBusy}
                onClick={() => void fetchDriveStatus()}
                className="inline-flex items-center gap-1.5 rounded-md border border-[#222B38] bg-[#181F29] px-2.5 py-1 text-[11px] font-medium text-[#CBD5E1] hover:border-[#38BDF8] cursor-pointer"
              >
                <RefreshCw
                  className={`h-3 w-3 ${driveLoading || driveBusy ? 'animate-spin text-[#38BDF8]' : ''}`}
                />
                <span>Refresh</span>
              </button>
              {driveConnected && driveStatus && (
                <button
                  type="button"
                  disabled={driveBusy}
                  onClick={() =>
                    setConfirmModal({
                      kind: 'gdrive-disconnect',
                      remoteName: driveStatus.activeRemote,
                    })
                  }
                  className="rounded-md border border-[#222B38] bg-[#181F29] px-2.5 py-1 text-[11px] font-medium text-[#94A3B8] hover:border-[#EF4444] hover:text-[#FCA5A5] cursor-pointer"
                >
                  Disconnect
                </button>
              )}
            </div>
          </div>

          <p className="text-xs text-[#94A3B8]">
            Uses Debian&apos;s native <span className="font-mono text-[#CBD5E1]">rclone</span> directly on your Raspberry Pi or Debian server to copy backups to your personal Google Drive{' '}
            <span className="font-mono text-[#CBD5E1]">/{driveFolderLabel}</span> folder—no Firebase project, API keys, or public domain needed.
          </p>

          {driveStatusMsg && (
            <div className="flex items-start justify-between gap-2 rounded-md border border-[#F59E0B]/40 bg-[#271C0B] px-3 py-2 text-xs text-[#FDE68A]">
              <span>{driveStatusMsg}</span>
              <button
                type="button"
                onClick={() => setDriveStatusMsg(null)}
                className="text-[#FDE68A] hover:text-white cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {!driveStatus?.rcloneInstalled ? (
            <div className="rounded-md border border-[#1E2734] bg-[#0B0F14] p-4 space-y-3">
              <div className="text-xs text-[#CBD5E1]">
                {driveStatus?.note ||
                  'Install rclone on your Raspberry Pi or Debian 13 server to connect your personal Google Drive.'}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {host.mode === 'live-debian' && (
                  <button
                    type="button"
                    disabled={installingRclone}
                    onClick={() => void handleInstallRclone()}
                    className="inline-flex items-center gap-1.5 rounded-md bg-[#0284C7] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[#0369A1] disabled:opacity-50 cursor-pointer"
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>{installingRclone ? 'Installing rclone...' : 'Install rclone'}</span>
                  </button>
                )}
                <code className="rounded border border-[#222B38] bg-[#11161D] px-2.5 py-1 font-mono text-[11px] text-[#94A3B8]">
                  sudo apt-get update &amp;&amp; sudo apt-get install -y rclone
                </code>
              </div>
            </div>
          ) : !driveConnected ? (
            <div className="rounded-md border border-[#1E2734] bg-[#0B0F14] p-4 space-y-3.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[#EEF2F6]">
                  Connect Your Personal Google Drive
                </span>
                <span className="font-mono text-[10px] text-[#22C55E]">
                  {driveStatus.rcloneVersion || 'rclone installed'}
                </span>
              </div>

              {!driveAuthSession ? (
                <div className="space-y-3 text-xs">
                  <p className="text-[#94A3B8]">
                    Sign into your personal Google account directly from this browser—no terminal commands or extra software needed on your computer.
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[11px] text-[#94A3B8] mb-1">
                        Remote Name
                      </label>
                      <input
                        type="text"
                        value={remoteNameInput}
                        onChange={(e) => setRemoteNameInput(e.target.value)}
                        placeholder="gdrive"
                        className="w-full rounded border border-[#222B38] bg-[#11161D] px-2.5 py-1.5 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-[#94A3B8] mb-1">
                        Google Drive Folder Name
                      </label>
                      <input
                        type="text"
                        value={folderNameInput}
                        onChange={(e) => setFolderNameInput(e.target.value)}
                        placeholder="DVSwitch-Backups"
                        className="w-full rounded border border-[#222B38] bg-[#11161D] px-2.5 py-1.5 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                      />
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={startingDriveAuth}
                      onClick={() => void handleStartGoogleSignIn()}
                      className="inline-flex items-center gap-2 rounded-md bg-[#0284C7] px-4 py-2 text-xs font-medium text-white hover:bg-[#0369A1] disabled:opacity-50 cursor-pointer"
                    >
                      <Cloud className="h-3.5 w-3.5" />
                      <span>
                        {startingDriveAuth
                          ? 'Preparing Google Sign-In...'
                          : 'Sign in with Personal Google Account'}
                      </span>
                    </button>
                  </div>
                </div>
              ) : (
                <div className="space-y-3.5 text-xs">
                  {/* Step 1: Clickable Google Sign-In Link */}
                  <div className="rounded-md border border-[#38BDF8]/30 bg-[#0C2438]/40 p-3 space-y-2">
                    <div className="font-semibold text-[#EEF2F6]">
                      <span className="text-[#38BDF8]">Step 1:</span> Open Google Sign-In and click Allow
                    </div>
                    <a
                      href={driveAuthSession.googleAuthUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-2 rounded-md bg-[#0284C7] px-4 py-2 text-xs font-medium text-white hover:bg-[#0369A1]"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                      <span>Open Google Sign-In Page</span>
                    </a>
                    <p className="text-[11px] text-[#CBD5E1] leading-relaxed">
                      Sign into your personal Google account, make sure the Google Drive permission checkbox is checked, and click{' '}
                      <span className="font-semibold text-white">Continue / Allow</span>. After clicking Allow, Chrome will jump to a{' '}
                      <span className="font-mono text-[#38BDF8]">http://127.0.0.1:53682/...</span>{' '}
                      page that says <span className="font-semibold text-[#FDE68A]">&ldquo;This site can&apos;t be reached&rdquo;</span> —{' '}
                      <span className="font-semibold text-[#86EFAC]">that is completely normal!</span>
                    </p>
                  </div>

                  {/* Step 2: Paste the Chrome address bar URL */}
                  <div className="space-y-2">
                    <div className="font-semibold text-[#EEF2F6]">
                      <span className="text-[#38BDF8]">Step 2:</span> Copy the address from Chrome&apos;s address bar and paste it here
                    </div>
                    <p className="text-[11px] text-[#94A3B8]">
                      Click the address bar of that <span className="font-mono text-[#CBD5E1]">127.0.0.1:53682</span> tab, press{' '}
                      <span className="font-mono text-[#CBD5E1]">Ctrl+C</span> (or right-click → Copy), and paste the full address below:
                    </p>
                    <input
                      type="text"
                      value={callbackUrlInput}
                      onChange={(e) => setCallbackUrlInput(e.target.value)}
                      placeholder="http://127.0.0.1:53682/?state=...&code=..."
                      className="w-full rounded border border-[#222B38] bg-[#11161D] px-3 py-2 font-mono text-[11px] text-[#EEF2F6] placeholder-[#64748B] focus:border-[#38BDF8] focus:outline-none"
                    />
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={connectingDrive || !callbackUrlInput.trim()}
                        onClick={() => void handleCompleteGoogleSignIn()}
                        className="inline-flex items-center gap-2 rounded-md bg-[#16A34A] px-4 py-1.5 text-xs font-medium text-white hover:bg-[#15803D] disabled:opacity-50 cursor-pointer"
                      >
                        <Check className="h-3.5 w-3.5" />
                        <span>{connectingDrive ? 'Connecting...' : 'Finish Connecting'}</span>
                      </button>
                      <button
                        type="button"
                        disabled={connectingDrive}
                        onClick={() => void handleCancelGoogleSignIn()}
                        className="rounded-md border border-[#222B38] bg-[#181F29] px-3 py-1.5 text-xs font-medium text-[#CBD5E1] hover:border-[#38BDF8] cursor-pointer"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {/* Optional power-user manual token fallback */}
              <details className="border-t border-[#1E2734] pt-3 text-xs">
                <summary className="cursor-pointer text-[11px] text-[#94A3B8] hover:text-[#CBD5E1] select-none">
                  Advanced: Paste rclone token JSON from a command line (optional)
                </summary>
                <div className="mt-2.5 space-y-2">
                  <div className="text-[11px] text-[#94A3B8]">
                    Only needed if you prefer running <span className="font-mono text-[#CBD5E1]">rclone authorize &quot;drive&quot;</span> in a terminal (PowerShell / Command Prompt / Terminal—not Chrome&apos;s address bar) or <span className="font-mono text-[#CBD5E1]">sudo rclone config</span> on this server:
                  </div>
                  <div className="flex items-center justify-between gap-2 rounded border border-[#222B38] bg-[#11161D] px-2.5 py-1.5">
                    <div className="flex items-center gap-2 min-w-0">
                      <Terminal className="h-3 w-3 shrink-0 text-[#38BDF8]" />
                      <code className="font-mono text-[11px] text-[#EEF2F6] truncate">
                        {RCLONE_AUTH_CMD}
                      </code>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        void navigator.clipboard?.writeText(RCLONE_AUTH_CMD);
                        setCopiedAuthCmd(true);
                        window.setTimeout(() => setCopiedAuthCmd(false), 1800);
                      }}
                      className="inline-flex items-center gap-1 rounded border border-[#222B38] bg-[#181F29] px-2 py-0.5 text-[10px] text-[#CBD5E1] hover:border-[#38BDF8] shrink-0 cursor-pointer"
                    >
                      {copiedAuthCmd ? (
                        <>
                          <Check className="h-3 w-3 text-[#22C55E]" />
                          <span>Copied</span>
                        </>
                      ) : (
                        <>
                          <Copy className="h-3 w-3" />
                          <span>Copy</span>
                        </>
                      )}
                    </button>
                  </div>
                  <textarea
                    rows={2}
                    value={tokenJsonInput}
                    onChange={(e) => setTokenJsonInput(e.target.value)}
                    placeholder='Paste {"access_token":"...","refresh_token":"..."} JSON here'
                    className="w-full rounded border border-[#222B38] bg-[#11161D] px-2.5 py-1.5 font-mono text-[11px] text-[#EEF2F6] placeholder-[#64748B] focus:border-[#38BDF8] focus:outline-none"
                  />
                  <button
                    type="button"
                    disabled={connectingDrive || !tokenJsonInput.trim()}
                    onClick={() => void handleConnectGoogleDrive()}
                    className="inline-flex items-center gap-1.5 rounded-md border border-[#222B38] bg-[#181F29] px-3 py-1 text-[11px] font-medium text-[#EEF2F6] hover:border-[#38BDF8] disabled:opacity-50 cursor-pointer"
                  >
                    <span>{connectingDrive ? 'Connecting...' : 'Connect Using Token JSON'}</span>
                  </button>
                </div>
              </details>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="rounded-md border border-[#16A34A]/40 bg-[#0D2118]/70 px-3 py-2.5 space-y-2 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-[#DCFCE7]">
                    <CheckCircle2 className="h-3.5 w-3.5 text-[#22C55E]" />
                    <span>
                      Connected:{' '}
                      <span className="font-mono text-[#86EFAC]">
                        {driveStatus.activeRemote}:{driveStatus.folderName}
                      </span>
                    </span>
                  </div>
                  {driveStatus.configuredRemotes.length > 1 && (
                    <select
                      value={driveStatus.activeRemote}
                      disabled={savingSettings}
                      onChange={(e) =>
                        void updateBackupSettings(
                          { googleDriveRemote: e.target.value },
                          `Switched Google Drive remote to ${e.target.value}`
                        )
                      }
                      className="rounded border border-[#222B38] bg-[#11161D] px-2 py-0.5 font-mono text-[11px] text-[#EEF2F6]"
                    >
                      {driveStatus.configuredRemotes.map((r) => (
                        <option key={r} value={r}>
                          {r}:
                        </option>
                      ))}
                    </select>
                  )}
                </div>

                <label className="flex items-center gap-2 text-[11px] text-[#BBF7D0] cursor-pointer">
                  <input
                    type="checkbox"
                    disabled={savingSettings}
                    checked={Boolean(data?.settings.autoCopyToGoogleDrive)}
                    onChange={(e) =>
                      void updateBackupSettings(
                        { autoCopyToGoogleDrive: e.target.checked },
                        e.target.checked
                          ? 'Auto-copy to Google Drive after changes enabled'
                          : 'Auto-copy to Google Drive disabled'
                      )
                    }
                    className="h-3.5 w-3.5 accent-[#16A34A]"
                  />
                  <span>
                    Automatically copy new auto-backups to Google Drive in the background after changes
                  </span>
                </label>
              </div>

              <div className="flex flex-wrap items-center gap-2">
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
                <button
                  type="button"
                  disabled={driveBusy || backups.length === 0}
                  onClick={() =>
                    setConfirmModal({
                      kind: 'gdrive-upload',
                      backups,
                    })
                  }
                  className="inline-flex items-center gap-1.5 rounded-md border border-[#222B38] bg-[#181F29] px-3 py-1.5 text-xs font-medium text-[#EEF2F6] hover:border-[#38BDF8] disabled:opacity-50 cursor-pointer"
                >
                  <span>Copy All ({backups.length}) to Drive</span>
                </button>
              </div>

              {driveStatus.files.length === 0 ? (
                <div className="rounded-md border border-dashed border-[#222B38] bg-[#0B0F14] p-4 text-xs text-[#94A3B8]">
                  No backups uploaded to{' '}
                  <span className="font-mono">
                    {driveStatus.activeRemote}:{driveStatus.folderName}
                  </span>{' '}
                  yet. Use <span className="text-[#EEF2F6]">Copy Latest to Drive</span> or the cloud upload icon next to any local backup below.
                </div>
              ) : (
                <div className="rounded-md border border-[#1E2734] bg-[#0B0F14] divide-y divide-[#1A222E] max-h-60 overflow-y-auto">
                  {driveStatus.files.map((file) => (
                    <div
                      key={file.name}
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
                          onClick={() => {
                            setInstallJob(null);
                            setConfirmModal({
                              kind: 'restore',
                              backup: b,
                              selectedScopes: [...b.scopes],
                              createSafetyBackup: true,
                            });
                          }}
                          className="inline-flex items-center gap-1 rounded border border-[#0284C7]/60 bg-[#0C2438]/70 px-2.5 py-1 text-[11px] font-medium text-[#38BDF8] hover:bg-[#0284C7] hover:text-white cursor-pointer"
                        >
                          <RotateCcw className="h-3 w-3" />
                          <span>Check &amp; Restore</span>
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
                        {driveConnected && (
                          <button
                            type="button"
                            disabled={driveBusy}
                            onClick={() =>
                              setConfirmModal({ kind: 'gdrive-upload', backups: [b] })
                            }
                            title={`Copy to Google Drive /${driveFolderLabel}`}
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

      {/* Explicit Confirmation Modal */}
      {confirmModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 px-4 py-6">
          <div
            className={`w-full ${
              confirmModal.kind === 'restore' ? 'max-w-2xl' : 'max-w-lg'
            } max-h-[90vh] overflow-y-auto rounded-lg border border-[#222B38] bg-[#11161D] p-5 shadow-2xl space-y-4`}
          >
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
                    ? 'Check Services & Restore Backup'
                    : confirmModal.kind === 'delete-local'
                    ? 'Delete Local Backup?'
                    : confirmModal.kind === 'gdrive-upload'
                    ? 'Copy Backup to Google Drive?'
                    : confirmModal.kind === 'gdrive-disconnect'
                    ? 'Disconnect Google Drive Remote?'
                    : 'Delete Backup from Google Drive?'}
                </h4>
              </div>
              <button
                type="button"
                disabled={confirmBusy || installJob?.status === 'running'}
                onClick={() => setConfirmModal(null)}
                className="text-[#94A3B8] hover:text-white disabled:opacity-40 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {confirmModal.kind === 'restore' && (
              <div className="space-y-3.5 text-xs text-[#CBD5E1]">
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
                          disabled={installJob?.status === 'running'}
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

                {/* Check & Install Missing Services Panel */}
                <div className="rounded-md border border-[#1E2734] bg-[#0B0F14] p-3.5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 font-semibold text-[#EEF2F6]">
                      <Package className="h-3.5 w-3.5 text-[#38BDF8]" />
                      <span>Check &amp; Install Missing Services (New Pi / Debian 13 Host)</span>
                    </div>
                    <button
                      type="button"
                      disabled={checkingServices || installJob?.status === 'running'}
                      onClick={() =>
                        void inspectBackupServices(
                          confirmModal.backup.filename,
                          confirmModal.selectedScopes
                        )
                      }
                      className="inline-flex items-center gap-1 rounded border border-[#222B38] bg-[#181F29] px-2 py-1 text-[11px] text-[#CBD5E1] hover:border-[#38BDF8] disabled:opacity-50 cursor-pointer"
                    >
                      <RefreshCw
                        className={`h-3 w-3 ${checkingServices ? 'animate-spin text-[#38BDF8]' : ''}`}
                      />
                      <span>{checkingServices ? 'Checking...' : 'Re-check'}</span>
                    </button>
                  </div>

                  {serviceCheckError && (
                    <div className="rounded border border-[#DC2626]/50 bg-[#2A1215] px-3 py-2 text-[11px] text-[#FCA5A5]">
                      {serviceCheckError}
                    </div>
                  )}

                  {checkingServices && !serviceReport ? (
                    <div className="text-[11px] text-[#94A3B8]">
                      Scanning backup requirements against installed services on this host...
                    </div>
                  ) : serviceReport ? (
                    serviceReport.allInstalled ? (
                      <div className="space-y-2">
                        <div className="flex items-center gap-2 rounded border border-[#16A34A]/40 bg-[#0D2118] px-3 py-2 text-[11px] text-[#BBF7D0]">
                          <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#22C55E]" />
                          <span>
                            All required services ({serviceReport.requiredComponents.length}) and Piper voices ({serviceReport.requiredVoices.length}) are installed on this host.
                          </span>
                        </div>
                        {serviceReport.requiredComponents.length > 0 && (
                          <div className="flex flex-wrap gap-1.5">
                            {serviceReport.requiredComponents.map((c) => (
                              <span
                                key={c.key}
                                className="inline-flex items-center gap-1 rounded border border-[#1E2734] bg-[#11161D] px-2 py-0.5 font-mono text-[10px] text-[#86EFAC]"
                              >
                                <Check className="h-2.5 w-2.5" />
                                {c.label}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    ) : (
                      <div className="space-y-2.5">
                        <div className="rounded border border-[#F59E0B]/40 bg-[#271C0B] px-3 py-2 text-[11px] text-[#FDE68A]">
                          Detected{' '}
                          <span className="font-semibold text-white">
                            {serviceReport.missingComponents.length} missing service(s)
                          </span>
                          {serviceReport.missingVoices.length > 0
                            ? ` and ${serviceReport.missingVoices.length} missing Piper voice(s)`
                            : ''}{' '}
                          referenced by this backup. Install them below before restoring so your services start cleanly on this Debian 13 host.
                        </div>

                        {serviceReport.missingComponents.length > 0 && (
                          <div className="space-y-1">
                            <div className="text-[10px] uppercase tracking-wider text-[#64748B] font-semibold">
                              Missing Services &amp; Packages
                            </div>
                            <div className="space-y-1 max-h-40 overflow-y-auto">
                              {serviceReport.missingComponents.map((comp) => {
                                const checked = selectedMissingComponents.includes(comp.key);
                                return (
                                  <label
                                    key={comp.key}
                                    className="flex items-start gap-2 rounded border border-[#1E2734] bg-[#11161D] px-2.5 py-1.5 cursor-pointer"
                                  >
                                    <input
                                      type="checkbox"
                                      disabled={installJob?.status === 'running'}
                                      checked={checked}
                                      onChange={(e) =>
                                        setSelectedMissingComponents((prev) =>
                                          e.target.checked
                                            ? [...prev, comp.key]
                                            : prev.filter((k) => k !== comp.key)
                                        )
                                      }
                                      className="mt-0.5 h-3.5 w-3.5 accent-[#0284C7]"
                                    />
                                    <div className="min-w-0">
                                      <div className="text-[11px] font-medium text-[#EEF2F6]">
                                        {comp.label}
                                      </div>
                                      <div className="text-[10px] text-[#94A3B8]">
                                        {comp.reason}
                                      </div>
                                    </div>
                                  </label>
                                );
                              })}
                            </div>
                          </div>
                        )}

                        {serviceReport.missingVoices.length > 0 && (
                          <div className="space-y-1">
                            <div className="text-[10px] uppercase tracking-wider text-[#64748B] font-semibold">
                              Missing Piper Voice Models
                            </div>
                            <div className="space-y-1 max-h-28 overflow-y-auto">
                              {serviceReport.missingVoices.map((voice) => {
                                const checked = selectedMissingVoices.includes(voice.modelName);
                                return (
                                  <label
                                    key={voice.modelName}
                                    className={`flex items-center justify-between gap-2 rounded border border-[#1E2734] bg-[#11161D] px-2.5 py-1.5 ${
                                      voice.inOfficialCatalog ? 'cursor-pointer' : 'opacity-60'
                                    }`}
                                  >
                                    <div className="flex items-center gap-2 min-w-0">
                                      <input
                                        type="checkbox"
                                        disabled={
                                          !voice.inOfficialCatalog ||
                                          installJob?.status === 'running'
                                        }
                                        checked={checked}
                                        onChange={(e) =>
                                          setSelectedMissingVoices((prev) =>
                                            e.target.checked
                                              ? [...prev, voice.modelName]
                                              : prev.filter((v) => v !== voice.modelName)
                                          )
                                        }
                                        className="h-3.5 w-3.5 accent-[#0284C7]"
                                      />
                                      <span className="font-mono text-[11px] text-[#EEF2F6] truncate">
                                        {voice.modelName}
                                      </span>
                                    </div>
                                    <span className="text-[10px] text-[#94A3B8] shrink-0">
                                      {voice.inOfficialCatalog
                                        ? 'Official catalog'
                                        : 'Custom voice (install manually)'}
                                    </span>
                                  </label>
                                );
                              })}
                            </div>
                          </div>
                        )}

                        <div className="flex flex-wrap items-center gap-2 pt-1">
                          <button
                            type="button"
                            disabled={
                              installJob?.status === 'running' ||
                              (selectedMissingComponents.length === 0 &&
                                selectedMissingVoices.length === 0)
                            }
                            onClick={() => void handleInstallMissingServices()}
                            className="inline-flex items-center gap-1.5 rounded-md bg-[#0284C7] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[#0369A1] disabled:opacity-50 cursor-pointer"
                          >
                            <Download className="h-3.5 w-3.5" />
                            <span>
                              {installJob?.status === 'running'
                                ? 'Installing Missing Services...'
                                : `Install Missing Services (${
                                    selectedMissingComponents.length + selectedMissingVoices.length
                                  })`}
                            </span>
                          </button>
                          <span className="text-[10px] text-[#64748B]">
                            Auto-configures DVSwitch &amp; ASL3 APT repos on fresh Debian 13 hosts.
                          </span>
                        </div>
                      </div>
                    )
                  ) : null}

                  {/* Live Missing-Service Install Progress & Logs */}
                  {installJob && installJob.status !== 'idle' && (
                    <div className="space-y-2 border-t border-[#1E2734] pt-2.5">
                      <div className="flex items-center justify-between gap-2 text-[11px]">
                        <span
                          className={`font-medium ${
                            installJob.status === 'completed'
                              ? 'text-[#4ADE80]'
                              : installJob.status === 'failed'
                              ? 'text-[#FCA5A5]'
                              : 'text-[#38BDF8]'
                          }`}
                        >
                          {installJob.currentStep}
                        </span>
                        <span className="font-mono text-[10px] text-[#94A3B8]">
                          {installJob.completedSteps}/{installJob.totalSteps}
                        </span>
                      </div>
                      <div className="h-1.5 w-full overflow-hidden rounded bg-[#181F29]">
                        <div
                          className={`h-full transition-all ${
                            installJob.status === 'completed'
                              ? 'bg-[#22C55E]'
                              : installJob.status === 'failed'
                              ? 'bg-[#EF4444]'
                              : 'bg-[#0284C7]'
                          }`}
                          style={{
                            width: `${
                              installJob.totalSteps > 0
                                ? Math.min(
                                    100,
                                    Math.round(
                                      (installJob.completedSteps / installJob.totalSteps) * 100
                                    )
                                  )
                                : 100
                            }%`,
                          }}
                        />
                      </div>
                      {installJob.logs.length > 0 && (
                        <pre className="max-h-36 overflow-y-auto rounded border border-[#1E2734] bg-[#070A0E] p-2.5 font-mono text-[10px] leading-relaxed text-[#CBD5E1] whitespace-pre-wrap">
                          {installJob.logs.slice(-60).join('\n')}
                        </pre>
                      )}
                    </div>
                  )}
                </div>

                <label className="flex items-center gap-2 rounded border border-[#16A34A]/40 bg-[#0D2118] px-3 py-2 text-[#BBF7D0] cursor-pointer">
                  <input
                    type="checkbox"
                    disabled={installJob?.status === 'running'}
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
                  Copy {confirmModal.backups.length} backup file(s) to your personal Google Drive folder{' '}
                  <span className="font-mono text-[#38BDF8]">/{driveFolderLabel}</span>:
                </p>
                <ul className="max-h-40 overflow-y-auto rounded border border-[#1E2734] bg-[#0B0F14] p-2.5 font-mono text-[11px] text-[#EEF2F6] space-y-1">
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
                <span className="font-mono text-[#38BDF8]">/{driveFolderLabel}</span> folder? This action cannot be undone.
              </p>
            )}

            {confirmModal.kind === 'gdrive-disconnect' && (
              <p className="text-xs text-[#CBD5E1]">
                Remove the <span className="font-mono text-[#EEF2F6]">{confirmModal.remoteName}:</span> rclone remote from this server? Your existing backup files already saved in Google Drive will not be deleted.
              </p>
            )}

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#1E2734]">
              <button
                type="button"
                disabled={confirmBusy || installJob?.status === 'running'}
                onClick={() => setConfirmModal(null)}
                className="rounded-md border border-[#222B38] bg-[#181F29] px-3.5 py-1.5 text-xs font-medium text-[#CBD5E1] hover:border-[#334155] disabled:opacity-40 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={confirmBusy || installJob?.status === 'running'}
                onClick={() => void handleConfirmModalAction()}
                className={`rounded-md px-4 py-1.5 text-xs font-medium text-white disabled:opacity-50 cursor-pointer ${
                  confirmModal.kind === 'delete-local' ||
                  confirmModal.kind === 'gdrive-delete' ||
                  confirmModal.kind === 'gdrive-disconnect'
                    ? 'bg-[#DC2626] hover:bg-[#B91C1C]'
                    : 'bg-[#0284C7] hover:bg-[#0369A1]'
                }`}
              >
                {confirmBusy
                  ? 'Working...'
                  : confirmModal.kind === 'restore'
                  ? 'Confirm Restore'
                  : confirmModal.kind === 'gdrive-upload'
                  ? 'Confirm Copy to Drive'
                  : confirmModal.kind === 'gdrive-disconnect'
                  ? 'Confirm Disconnect'
                  : 'Confirm Delete'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
