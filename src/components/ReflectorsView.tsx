import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  FileCode2,
  Play,
  Plus,
  Radio,
  RefreshCw,
  RotateCw,
  Save,
  ShieldAlert,
  ShieldCheck,
  Square,
  TerminalSquare,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import type {
  DeployConfigResult,
  HostEnvironment,
  P25ReflectorClientsResponse,
  ReflectorInstance,
  ReflectorPortCheckResponse,
  ReflectorPortsOverviewResponse,
  ReflectorType,
  ServiceUnit,
} from '../types/dvswitch';
import {
  buildReflectorLogFileRoot,
  generateReflectorIni,
  getReflectorBinaryName,
  getReflectorConfigPath,
  getReflectorServiceUnit,
  REFLECTOR_DEFAULT_PORTS,
} from '../lib/generators';
import { authFetch } from '../lib/auth';

export interface CreateReflectorPayload {
  type: ReflectorType;
  label: string;
  port: number;
  enableAtBoot: boolean;
  ysfName?: string;
  ysfDescription?: string;
  localHostNumber?: string;
  nxdnTg?: string;
}

interface ReflectorsViewProps {
  host: HostEnvironment;
  reflectors: ReflectorInstance[];
  services: ServiceUnit[];
  selectedReflectorId: string;
  dvReflectorsInstalled: boolean;
  openCreateTrigger?: number;
  onSelectReflector: (id: string) => void;
  onCreateReflector: (
    payload: CreateReflectorPayload
  ) => Promise<{ ok: boolean; reflector?: ReflectorInstance; error?: string; portCheck?: ReflectorPortCheckResponse }>;
  onUpdateReflector: (
    id: string,
    payload: Partial<ReflectorInstance>
  ) => Promise<{ ok: boolean; reflector?: ReflectorInstance; error?: string; portCheck?: ReflectorPortCheckResponse }>;
  onDeleteReflector: (id: string) => Promise<{ ok: boolean; error?: string }>;
  onDeployReflector: (
    id: string,
    restartService?: boolean
  ) => Promise<{ ok: boolean; result?: DeployConfigResult; error?: string }>;
  onServiceAction: (unit: string, action: 'start' | 'stop' | 'restart') => Promise<void>;
  onOpenInstaller: () => void;
}

const TYPE_META: Record<
  ReflectorType,
  { title: string; protocol: string; defaultPort: number; accent: string }
> = {
  YSF: {
    title: 'YSF Reflector',
    protocol: 'Yaesu System Fusion (C4FM)',
    defaultPort: REFLECTOR_DEFAULT_PORTS.YSF,
    accent: 'text-[#38BDF8]',
  },
  P25: {
    title: 'P25 Reflector',
    protocol: 'APCO Project 25',
    defaultPort: REFLECTOR_DEFAULT_PORTS.P25,
    accent: 'text-[#A78BFA]',
  },
  NXDN: {
    title: 'NXDN Reflector',
    protocol: 'NXDN Digital Voice',
    defaultPort: REFLECTOR_DEFAULT_PORTS.NXDN,
    accent: 'text-[#34D399]',
  },
};

export function ReflectorsView({
  host,
  reflectors,
  services,
  selectedReflectorId,
  dvReflectorsInstalled,
  openCreateTrigger = 0,
  onSelectReflector,
  onCreateReflector,
  onUpdateReflector,
  onDeleteReflector,
  onDeployReflector,
  onServiceAction,
  onOpenInstaller,
}: ReflectorsViewProps) {
  const activeReflector = useMemo(
    () => reflectors.find((r) => r.id === selectedReflectorId) ?? reflectors[0] ?? null,
    [reflectors, selectedReflectorId]
  );

  const [draft, setDraft] = useState<ReflectorInstance | null>(activeReflector);
  const [portInput, setPortInput] = useState<string>(
    activeReflector ? String(activeReflector.port) : ''
  );
  const [saving, setSaving] = useState(false);
  const [deploying, setDeploying] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [serviceBusy, setServiceBusy] = useState<'start' | 'stop' | 'restart' | null>(null);
  const [copiedIni, setCopiedIni] = useState(false);
  const [banner, setBanner] = useState<{ kind: 'ok' | 'err' | 'warn'; text: string } | null>(null);

  // Port validation for editing active reflector
  const [editPortCheck, setEditPortCheck] = useState<ReflectorPortCheckResponse | null>(null);
  const [checkingEditPort, setCheckingEditPort] = useState(false);

  // Occupied ports overview (shared for both create modal and port guard table)
  const [portsOverview, setPortsOverview] = useState<ReflectorPortsOverviewResponse | null>(null);
  const [loadingPorts, setLoadingPorts] = useState(false);

  // Connected clients log inspection
  const [clientsData, setClientsData] = useState<P25ReflectorClientsResponse | null>(null);
  const [loadingClients, setLoadingClients] = useState(false);

  // Create new reflector drawer/panel state
  const [showCreatePanel, setShowCreatePanel] = useState(false);
  const [newType, setNewType] = useState<ReflectorType>('YSF');
  const [newLabel, setNewLabel] = useState('');
  const [newPortInput, setNewPortInput] = useState(String(REFLECTOR_DEFAULT_PORTS.YSF));
  const [newEnableAtBoot, setNewEnableAtBoot] = useState(true);
  const [newYsfName, setNewYsfName] = useState('');
  const [newYsfDesc, setNewYsfDesc] = useState('Local YSF Room');
  const [newP25HostNum, setNewP25HostNum] = useState('10101');
  const [newNxdnTg, setNewNxdnTg] = useState('65000');
  const [createPortCheck, setCreatePortCheck] = useState<ReflectorPortCheckResponse | null>(null);
  const [checkingCreatePort, setCheckingCreatePort] = useState(false);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  const fetchPortsOverview = useCallback(async (): Promise<ReflectorPortsOverviewResponse | null> => {
    setLoadingPorts(true);
    try {
      const res = await authFetch('/api/reflectors/ports');
      if (!res.ok) return null;
      const data = (await res.json()) as ReflectorPortsOverviewResponse;
      setPortsOverview(data);
      return data;
    } catch {
      return null;
    } finally {
      setLoadingPorts(false);
    }
  }, []);

  const fetchClients = useCallback(async (reflectorId: string) => {
    setLoadingClients(true);
    try {
      const res = await authFetch(`/api/reflectors/${encodeURIComponent(reflectorId)}/clients`);
      if (!res.ok) return;
      const data = (await res.json()) as P25ReflectorClientsResponse;
      setClientsData(data);
    } catch {
      // Non-fatal
    } finally {
      setLoadingClients(false);
    }
  }, []);

  // Sync draft when active reflector changes
  useEffect(() => {
    setDraft(activeReflector);
    setPortInput(activeReflector ? String(activeReflector.port) : '');
    setConfirmDeleteId(null);
    setBanner(null);
    setEditPortCheck(null);
    if (activeReflector) {
      void fetchClients(activeReflector.id);
    } else {
      setClientsData(null);
    }
  }, [activeReflector, fetchClients]);

  // Load occupied ports overview on mount and whenever reflector list changes
  useEffect(() => {
    void fetchPortsOverview();
  }, [fetchPortsOverview, reflectors.length]);

  // Open create panel when triggered from left sidebar "+ New Reflector"
  useEffect(() => {
    if (openCreateTrigger > 0) {
      void openCreateWorkflow('YSF');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openCreateTrigger]);

  const openCreateWorkflow = async (preferredType: ReflectorType) => {
    setNewType(preferredType);
    setCreateError(null);
    setShowCreatePanel(true);
    const countOfType = reflectors.filter((r) => r.type === preferredType).length;
    setNewLabel(`${preferredType} Reflector ${countOfType + 1}`);
    setNewYsfName(`YSF-ROOM-${countOfType + 1}`.slice(0, 16));
    setNewYsfDesc('DVSwitch Room');
    setNewP25HostNum(String(10100 + countOfType));
    setNewNxdnTg(String(10100 + countOfType));
    const overview = (await fetchPortsOverview()) ?? portsOverview;
    const suggested = overview?.suggestedPorts?.[preferredType] ?? REFLECTOR_DEFAULT_PORTS[preferredType];
    setNewPortInput(String(suggested));
  };

  const handleSwitchNewType = (nextType: ReflectorType) => {
    setNewType(nextType);
    setCreateError(null);
    const countOfType = reflectors.filter((r) => r.type === nextType).length;
    setNewLabel(`${nextType} Reflector ${countOfType + 1}`);
    const suggested = portsOverview?.suggestedPorts?.[nextType] ?? REFLECTOR_DEFAULT_PORTS[nextType];
    setNewPortInput(String(suggested));
  };

  // Debounced live port conflict check for Edit form
  useEffect(() => {
    if (!draft) return;
    const parsed = Number(portInput);
    if (!portInput.trim() || !Number.isInteger(parsed)) {
      setEditPortCheck({
        port: Number.isFinite(parsed) ? parsed : 0,
        available: false,
        conflicts: [
          {
            source: 'system',
            port: Number.isFinite(parsed) ? parsed : 0,
            protocol: 'udp',
            owner: 'Port Range Policy',
            detail: 'Enter a valid UDP port between 1024 and 65535.',
          },
        ],
        suggestedPort: portsOverview?.suggestedPorts?.[draft.type] ?? REFLECTOR_DEFAULT_PORTS[draft.type],
      });
      return;
    }

    let cancelled = false;
    const timer = window.setTimeout(async () => {
      setCheckingEditPort(true);
      try {
        const res = await authFetch('/api/reflectors/check-port', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            port: parsed,
            excludeReflectorId: draft.id,
            type: draft.type,
          }),
        });
        if (!res.ok || cancelled) return;
        const data = (await res.json()) as ReflectorPortCheckResponse;
        if (!cancelled) {
          setEditPortCheck(data);
        }
      } catch {
        // Non-fatal
      } finally {
        if (!cancelled) setCheckingEditPort(false);
      }
    }, 200);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [portInput, draft?.id, draft?.type, portsOverview?.suggestedPorts]);

  // Debounced live port conflict check for Create form
  useEffect(() => {
    if (!showCreatePanel) return;
    const parsed = Number(newPortInput);
    if (!newPortInput.trim() || !Number.isInteger(parsed)) {
      setCreatePortCheck({
        port: Number.isFinite(parsed) ? parsed : 0,
        available: false,
        conflicts: [
          {
            source: 'system',
            port: Number.isFinite(parsed) ? parsed : 0,
            protocol: 'udp',
            owner: 'Port Range Policy',
            detail: 'Enter a valid UDP port between 1024 and 65535.',
          },
        ],
        suggestedPort: portsOverview?.suggestedPorts?.[newType] ?? REFLECTOR_DEFAULT_PORTS[newType],
      });
      return;
    }

    let cancelled = false;
    const timer = window.setTimeout(async () => {
      setCheckingCreatePort(true);
      try {
        const res = await authFetch('/api/reflectors/check-port', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            port: parsed,
            type: newType,
          }),
        });
        if (!res.ok || cancelled) return;
        const data = (await res.json()) as ReflectorPortCheckResponse;
        if (!cancelled) {
          setCreatePortCheck(data);
        }
      } catch {
        // Non-fatal
      } finally {
        if (!cancelled) setCheckingCreatePort(false);
      }
    }, 200);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [showCreatePanel, newPortInput, newType, portsOverview?.suggestedPorts]);

  const activeServiceUnit = draft ? getReflectorServiceUnit(draft) : null;
  const activeService = useMemo(
    () => (activeServiceUnit ? services.find((s) => s.unit === activeServiceUnit) ?? null : null),
    [services, activeServiceUnit]
  );

  const effectiveDraftForPreview = useMemo(() => {
    if (!draft) return null;
    const parsed = Number(portInput);
    return {
      ...draft,
      port: Number.isInteger(parsed) && parsed >= 1024 && parsed <= 65535 ? parsed : draft.port,
    };
  }, [draft, portInput]);

  const iniPreview = useMemo(
    () => (effectiveDraftForPreview ? generateReflectorIni(effectiveDraftForPreview) : ''),
    [effectiveDraftForPreview]
  );

  const editHasPortConflict = Boolean(editPortCheck && !editPortCheck.available);
  const createHasPortConflict = Boolean(createPortCheck && !createPortCheck.available);

  const handleSave = async (): Promise<boolean> => {
    if (!draft || editHasPortConflict) return false;
    const parsedPort = Number(portInput);
    if (!Number.isInteger(parsedPort) || parsedPort < 1024 || parsedPort > 65535) {
      setBanner({ kind: 'err', text: 'UDP port must be an integer between 1024 and 65535.' });
      return false;
    }

    if (draft.type === 'NXDN') {
      const cleanedTg = (draft.nxdnTg ?? '').replace(/\D/g, '');
      const parsedTg = Number(cleanedTg);
      if (cleanedTg === '' || !Number.isInteger(parsedTg) || parsedTg < 0 || parsedTg > 65535) {
        setBanner({
          kind: 'err',
          text: 'NXDN Talk Group (TG) must be an integer between 0 and 65535.',
        });
        return false;
      }
    }

    setSaving(true);
    setBanner(null);
    try {
      const res = await onUpdateReflector(draft.id, {
        ...draft,
        port: parsedPort,
        ...(draft.type === 'NXDN'
          ? { nxdnTg: String(Math.min(65535, Number((draft.nxdnTg ?? '65000').replace(/\D/g, '') || '65000'))) }
          : {}),
      });
      if (!res.ok) {
        if (res.portCheck) setEditPortCheck(res.portCheck);
        setBanner({ kind: 'err', text: res.error || 'Failed to save reflector configuration.' });
        return false;
      }
      setBanner({
        kind: 'ok',
        text: `Saved ${draft.type} reflector "${res.reflector?.label ?? draft.label}" (UDP ${parsedPort}${
          draft.type === 'NXDN' ? `, TG=${res.reflector?.nxdnTg ?? draft.nxdnTg}` : ''
        }) to ${getReflectorConfigPath(draft)}.`,
      });
      void fetchPortsOverview();
      return true;
    } finally {
      setSaving(false);
    }
  };

  const handleSaveAndDeploy = async () => {
    if (!draft) return;
    const saved = await handleSave();
    if (!saved) return;

    setDeploying(true);
    try {
      const res = await onDeployReflector(draft.id, true);
      if (!res.ok || !res.result) {
        setBanner({ kind: 'err', text: res.error || 'Failed to write INI and apply service.' });
        return;
      }
      if (res.result.warnings.length > 0) {
        setBanner({ kind: 'warn', text: res.result.warnings.join(' · ') });
      } else {
        setBanner({
          kind: 'ok',
          text: `Wrote ${res.result.writtenFiles.join(', ')} and applied ${getReflectorServiceUnit(draft)}.`,
        });
      }
      void fetchPortsOverview();
      void fetchClients(draft.id);
    } finally {
      setDeploying(false);
    }
  };

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (createHasPortConflict || checkingCreatePort) return;
    const parsedPort = Number(newPortInput);
    if (!Number.isInteger(parsedPort) || parsedPort < 1024 || parsedPort > 65535) {
      setCreateError('UDP port must be between 1024 and 65535.');
      return;
    }

    setCreating(true);
    setCreateError(null);
    try {
      const res = await onCreateReflector({
        type: newType,
        label: newLabel.trim() || `${newType} Reflector`,
        port: parsedPort,
        enableAtBoot: newEnableAtBoot,
        ...(newType === 'YSF'
          ? {
              ysfName: newYsfName.trim() || newLabel.trim().slice(0, 16) || 'YSF-REFLECTOR',
              ysfDescription: newYsfDesc.trim() || 'DVSwitch Room',
            }
          : {}),
        ...(newType === 'P25'
          ? {
              localHostNumber: newP25HostNum.replace(/\D/g, '') || '10100',
            }
          : {}),
        ...(newType === 'NXDN'
          ? {
              nxdnTg: String(
                Math.min(65535, Number(newNxdnTg.replace(/\D/g, '').slice(0, 5) || '65000'))
              ),
            }
          : {}),
      });
      if (!res.ok) {
        if (res.portCheck) setCreatePortCheck(res.portCheck);
        setCreateError(res.error || 'Unable to create reflector.');
        return;
      }
      setShowCreatePanel(false);
      if (res.reflector) {
        onSelectReflector(res.reflector.id);
        setBanner({
          kind: 'ok',
          text: `Created ${res.reflector.type} reflector "${res.reflector.label}" on UDP ${res.reflector.port}. Click "Write INI & Restart" to deploy.`,
        });
      }
      void fetchPortsOverview();
    } finally {
      setCreating(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!draft) return;
    setDeleting(true);
    setBanner(null);
    try {
      const res = await onDeleteReflector(draft.id);
      if (!res.ok) {
        setBanner({ kind: 'err', text: res.error || 'Failed to delete reflector.' });
        return;
      }
      setConfirmDeleteId(null);
      void fetchPortsOverview();
    } finally {
      setDeleting(false);
    }
  };

  const handleRunService = async (action: 'start' | 'stop' | 'restart') => {
    if (!activeServiceUnit) return;
    setServiceBusy(action);
    try {
      await onServiceAction(activeServiceUnit, action);
    } finally {
      setServiceBusy(null);
    }
  };

  const handleCopyIni = async () => {
    if (!iniPreview) return;
    await navigator.clipboard.writeText(iniPreview);
    setCopiedIni(true);
    window.setTimeout(() => setCopiedIni(false), 1800);
  };

  const statusDotClass =
    activeService?.status === 'running'
      ? 'bg-[#22C55E]'
      : activeService?.status === 'error'
      ? 'bg-[#EF4444]'
      : 'bg-[#475569]';

  const statusText =
    activeService?.status === 'running'
      ? 'Running'
      : activeService?.status === 'error'
      ? 'Error'
      : 'Stopped';

  return (
    <div className="space-y-6">
      {/* Not-installed notice */}
      {!dvReflectorsInstalled && (
        <div className="rounded-md border border-[#F59E0B]/40 bg-[#1F170A] px-4 py-3.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 min-w-0">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#F59E0B]" />
            <div className="text-xs text-[#FDE68A]">
              <div className="font-semibold text-[#FEF3C7]">
                DVReflectors Suite (YSF / P25 / NXDN) is not installed on this host yet
              </div>
              <p className="mt-0.5 text-[#FCD34D]/85">
                You can configure reflectors and reserve ports now, then compile &amp; install{' '}
                <span className="font-mono">YSFReflector</span>,{' '}
                <span className="font-mono">P25Reflector</span>, and{' '}
                <span className="font-mono">NXDNReflector</span> together from{' '}
                <span className="font-mono">github.com/nostar/DVReflectors</span> in Systems Installer.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onOpenInstaller}
            className="inline-flex items-center gap-1.5 rounded-md border border-[#F59E0B]/60 bg-[#2A1E0C] px-3 py-1.5 text-xs font-medium text-[#FEF3C7] hover:border-[#F59E0B] whitespace-nowrap shrink-0 cursor-pointer"
          >
            <TerminalSquare className="h-3.5 w-3.5" />
            <span>Open Systems Installer</span>
          </button>
        </div>
      )}

      {/* Top Action Header */}
      <section className="rounded-md border border-[#222B38] bg-[#11161D] p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2.5">
              <Radio className="h-4 w-4 shrink-0 text-[#38BDF8]" />
              <h2 className="text-base font-semibold text-[#EEF2F6] truncate">
                {draft ? draft.label : 'DVReflectors Manager'}
              </h2>
              {draft && (
                <span className="inline-flex items-center gap-1.5 font-mono text-xs text-[#94A3B8]">
                  <span className={`h-2 w-2 rounded-full ${statusDotClass}`} />
                  <span>{statusText}</span>
                </span>
              )}
            </div>
            {draft ? (
              <div className="mt-1.5 font-mono text-xs text-[#94A3B8] tabular-nums">
                <span className={TYPE_META[draft.type].accent}>{draft.type}</span> ·{' '}
                {getReflectorBinaryName(draft.type)} · UDP {draft.port} ·{' '}
                {getReflectorServiceUnit(draft)} · {getReflectorConfigPath(draft)}
              </div>
            ) : (
              <p className="mt-1.5 text-xs text-[#94A3B8]">
                Create and manage YSF, P25, and NXDN reflector servers with automatic UDP port conflict checks.
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void openCreateWorkflow(draft?.type ?? 'YSF')}
              className="inline-flex items-center gap-1.5 rounded-md border border-[#0284C7]/70 bg-[#0C2438] px-3 py-2 text-xs font-medium text-[#38BDF8] hover:border-[#38BDF8] whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>New Reflector</span>
            </button>

            {draft && dvReflectorsInstalled && activeServiceUnit && (
              <div className="inline-flex items-center rounded-md border border-[#222B38] bg-[#0B0F14] divide-x divide-[#222B38]">
                <button
                  type="button"
                  disabled={serviceBusy !== null}
                  onClick={() => void handleRunService('start')}
                  title={`Start ${activeServiceUnit}`}
                  className="inline-flex items-center gap-1 px-2.5 py-2 text-xs text-[#CBD5E1] hover:text-[#22C55E] disabled:opacity-40 whitespace-nowrap cursor-pointer"
                >
                  <Play className="h-3 w-3" />
                  <span>Start</span>
                </button>
                <button
                  type="button"
                  disabled={serviceBusy !== null}
                  onClick={() => void handleRunService('restart')}
                  title={`Restart ${activeServiceUnit}`}
                  className="inline-flex items-center gap-1 px-2.5 py-2 text-xs text-[#CBD5E1] hover:text-[#38BDF8] disabled:opacity-40 whitespace-nowrap cursor-pointer"
                >
                  <RotateCw className={`h-3 w-3 ${serviceBusy === 'restart' ? 'animate-spin' : ''}`} />
                  <span>Restart</span>
                </button>
                <button
                  type="button"
                  disabled={serviceBusy !== null}
                  onClick={() => void handleRunService('stop')}
                  title={`Stop ${activeServiceUnit}`}
                  className="inline-flex items-center gap-1 px-2.5 py-2 text-xs text-[#CBD5E1] hover:text-[#FCA5A5] disabled:opacity-40 whitespace-nowrap cursor-pointer"
                >
                  <Square className="h-3 w-3" />
                  <span>Stop</span>
                </button>
              </div>
            )}

            {draft && (
              <>
                <button
                  type="button"
                  disabled={saving || deploying || checkingEditPort || editHasPortConflict}
                  onClick={() => void handleSave()}
                  className="inline-flex items-center gap-1.5 rounded-md border border-[#222B38] bg-[#181F29] px-3 py-2 text-xs font-medium text-[#EEF2F6] hover:border-[#38BDF8] disabled:opacity-40 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Save className="h-3.5 w-3.5" />
                  <span>{saving ? 'Saving...' : 'Save'}</span>
                </button>
                <button
                  type="button"
                  disabled={saving || deploying || checkingEditPort || editHasPortConflict}
                  onClick={() => void handleSaveAndDeploy()}
                  className="inline-flex items-center gap-1.5 rounded-md bg-[#0284C7] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#0369A1] disabled:opacity-40 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${deploying ? 'animate-spin' : ''}`} />
                  <span>{deploying ? 'Deploying...' : 'Write INI & Restart'}</span>
                </button>
              </>
            )}
          </div>
        </div>

        {banner && (
          <div
            className={`mt-4 rounded-md border px-3.5 py-2.5 text-xs flex items-center justify-between gap-2 ${
              banner.kind === 'ok'
                ? 'border-[#16A34A]/40 bg-[#0D2118] text-[#BBF7D0]'
                : banner.kind === 'warn'
                ? 'border-[#F59E0B]/40 bg-[#1F170A] text-[#FDE68A]'
                : 'border-[#DC2626]/50 bg-[#261114] text-[#FCA5A5]'
            }`}
          >
            <span>{banner.text}</span>
            <button
              type="button"
              onClick={() => setBanner(null)}
              className="text-current opacity-70 hover:opacity-100 cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}
      </section>

      {/* Inline Create New Reflector Panel */}
      {showCreatePanel && (
        <section className="rounded-md border border-[#38BDF8]/50 bg-[#11161D] p-5 space-y-4">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold text-[#EEF2F6]">
                Create New Reflector Instance
              </h3>
              <p className="mt-0.5 text-xs text-[#94A3B8]">
                Adds a dedicated INI configuration and systemd unit. UDP ports are checked against all reflectors, bridges, and active host listeners.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowCreatePanel(false)}
              className="rounded p-1 text-[#94A3B8] hover:text-[#EEF2F6] cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <form onSubmit={(e) => void handleCreateSubmit(e)} className="space-y-4">
            {/* Reflector Type Picker */}
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
              {(['YSF', 'P25', 'NXDN'] as ReflectorType[]).map((t) => {
                const active = newType === t;
                const suggested = portsOverview?.suggestedPorts?.[t] ?? REFLECTOR_DEFAULT_PORTS[t];
                return (
                  <button
                    key={t}
                    type="button"
                    onClick={() => handleSwitchNewType(t)}
                    className={`rounded-md border p-3 text-left transition-colors cursor-pointer ${
                      active
                        ? 'border-[#38BDF8] bg-[#0C2438]/60'
                        : 'border-[#222B38] bg-[#0B0F14] hover:border-[#334155]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className={`font-mono text-xs font-semibold ${TYPE_META[t].accent}`}>
                        {TYPE_META[t].title}
                      </span>
                      <span className="font-mono text-[11px] text-[#94A3B8] tabular-nums">
                        Next free: {suggested}
                      </span>
                    </div>
                    <div className="mt-1 text-[11px] text-[#94A3B8]">{TYPE_META[t].protocol}</div>
                  </button>
                );
              })}
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <label className="block text-xs font-medium text-[#94A3B8]">
                  Display Label
                </label>
                <input
                  type="text"
                  required
                  maxLength={48}
                  value={newLabel}
                  onChange={(e) => setNewLabel(e.target.value)}
                  placeholder={`${newType} Reflector`}
                  className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-[#94A3B8]">
                  Listen UDP Port (1024–65535)
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  required
                  value={newPortInput}
                  onChange={(e) => setNewPortInput(e.target.value.replace(/\D/g, '').slice(0, 5))}
                  className={`mt-1 w-full rounded-md border bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] tabular-nums focus:outline-none ${
                    createHasPortConflict
                      ? 'border-[#EF4444] focus:border-[#EF4444]'
                      : 'border-[#222B38] focus:border-[#38BDF8]'
                  }`}
                />
              </div>

              {newType === 'YSF' && (
                <>
                  <div>
                    <label className="block text-xs font-medium text-[#94A3B8]">
                      Room Name (max 16 chars)
                    </label>
                    <input
                      type="text"
                      maxLength={16}
                      value={newYsfName}
                      onChange={(e) => setNewYsfName(e.target.value)}
                      className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#94A3B8]">
                      Description (max 14 chars)
                    </label>
                    <input
                      type="text"
                      maxLength={14}
                      value={newYsfDesc}
                      onChange={(e) => setNewYsfDesc(e.target.value)}
                      className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                    />
                  </div>
                </>
              )}

              {newType === 'P25' && (
                <div>
                  <label className="block text-xs font-medium text-[#94A3B8]">
                    Local P25 Talkgroup / Host ID
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={8}
                    value={newP25HostNum}
                    onChange={(e) => setNewP25HostNum(e.target.value.replace(/\D/g, ''))}
                    className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] tabular-nums focus:border-[#38BDF8] focus:outline-none"
                  />
                </div>
              )}

              {newType === 'NXDN' && (
                <div>
                  <label className="block text-xs font-medium text-[#94A3B8]">
                    Talk Group (TG · 0–65535)
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={5}
                    placeholder="65000"
                    value={newNxdnTg}
                    onChange={(e) => setNewNxdnTg(e.target.value.replace(/\D/g, '').slice(0, 5))}
                    className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] tabular-nums focus:border-[#38BDF8] focus:outline-none"
                  />
                </div>
              )}
            </div>

            {/* Live Port Validation Feedback for Create */}
            {createPortCheck && (
              <div
                className={`rounded-md border px-3.5 py-2.5 text-xs ${
                  createPortCheck.available
                    ? 'border-[#16A34A]/40 bg-[#0D2118] text-[#86EFAC]'
                    : 'border-[#DC2626]/50 bg-[#261114] text-[#FCA5A5]'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 font-medium">
                    {createPortCheck.available ? (
                      <>
                        <ShieldCheck className="h-4 w-4 shrink-0 text-[#22C55E]" />
                        <span>
                          UDP port <span className="font-mono tabular-nums">{createPortCheck.port}</span> is available (no reflector, service, or host socket conflicts).
                        </span>
                      </>
                    ) : (
                      <>
                        <ShieldAlert className="h-4 w-4 shrink-0 text-[#EF4444]" />
                        <span>
                          Port conflict on UDP <span className="font-mono tabular-nums">{newPortInput || '?'}</span> — choose another port before creating.
                        </span>
                      </>
                    )}
                  </div>
                  {!createPortCheck.available && createPortCheck.suggestedPort && (
                    <button
                      type="button"
                      onClick={() => setNewPortInput(String(createPortCheck.suggestedPort))}
                      className="rounded border border-[#38BDF8]/60 bg-[#0C2438] px-2.5 py-1 font-mono text-[11px] text-[#38BDF8] hover:border-[#38BDF8] whitespace-nowrap cursor-pointer"
                    >
                      Use free port {createPortCheck.suggestedPort}
                    </button>
                  )}
                </div>
                {!createPortCheck.available && createPortCheck.conflicts.length > 0 && (
                  <ul className="mt-1.5 space-y-0.5 pl-6 font-mono text-[11px] text-[#FECACA]">
                    {createPortCheck.conflicts.map((c, idx) => (
                      <li key={`${c.source}-${c.port}-${idx}`}>
                        • {c.owner} — {c.detail}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}

            {createError && (
              <div className="rounded-md border border-[#DC2626]/50 bg-[#261114] px-3.5 py-2 text-xs text-[#FCA5A5]">
                {createError}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <label className="inline-flex items-center gap-2 text-xs text-[#CBD5E1] cursor-pointer">
                <input
                  type="checkbox"
                  checked={newEnableAtBoot}
                  onChange={(e) => setNewEnableAtBoot(e.target.checked)}
                  className="h-4 w-4 accent-[#0284C7]"
                />
                <span>Enable systemd service at boot</span>
              </label>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowCreatePanel(false)}
                  className="rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 text-xs font-medium text-[#94A3B8] hover:text-[#EEF2F6] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={creating || checkingCreatePort || createHasPortConflict}
                  className="inline-flex items-center gap-1.5 rounded-md bg-[#0284C7] px-4 py-2 text-xs font-medium text-white hover:bg-[#0369A1] disabled:opacity-40 whitespace-nowrap cursor-pointer"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>{creating ? 'Creating...' : 'Create Reflector'}</span>
                </button>
              </div>
            </div>
          </form>
        </section>
      )}

      {/* Empty state if user deleted every reflector */}
      {!draft && (
        <section className="rounded-md border border-[#222B38] bg-[#11161D] p-10 text-center space-y-3">
          <Radio className="mx-auto h-7 w-7 text-[#64748B]" />
          <div className="text-sm font-semibold text-[#EEF2F6]">No Reflectors Configured</div>
          <p className="mx-auto max-w-md text-xs text-[#94A3B8]">
            Create a YSF, P25, or NXDN reflector instance to generate its INI file, manage its systemd unit, and monitor connected stations.
          </p>
          <button
            type="button"
            onClick={() => void openCreateWorkflow('YSF')}
            className="inline-flex items-center gap-1.5 rounded-md bg-[#0284C7] px-4 py-2 text-xs font-medium text-white hover:bg-[#0369A1] cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>Create First Reflector</span>
          </button>
        </section>
      )}

      {/* Main Editor + Right Rail Inspector */}
      {draft && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-start">
          {/* Left 7 Columns: Reflector Settings */}
          <div className="lg:col-span-7 space-y-5">
            {/* General & Network Card */}
            <section className="rounded-md border border-[#222B38] bg-[#11161D] p-5 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-[#EEF2F6]">
                  General &amp; Network Settings
                </h3>
                <span className="font-mono text-[11px] text-[#64748B]">
                  {draft.slug === `${draft.type.toLowerCase()}-primary`
                    ? 'Primary instance'
                    : `Instance: ${draft.slug}`}
                </span>
              </div>

              <div
                className={`grid grid-cols-1 gap-4 ${
                  draft.type === 'NXDN' ? 'sm:grid-cols-3' : 'sm:grid-cols-2'
                }`}
              >
                <div>
                  <label className="block text-xs font-medium text-[#94A3B8]">
                    Reflector Label (Sidebar Name)
                  </label>
                  <input
                    type="text"
                    maxLength={48}
                    value={draft.label}
                    onChange={(e) => {
                      const nextLabel = e.target.value;
                      const binName = getReflectorBinaryName(draft.type);
                      const isAutoRoot =
                        !draft.fileRoot ||
                        draft.fileRoot === binName ||
                        draft.fileRoot === `${binName}-${draft.slug}` ||
                        draft.fileRoot === buildReflectorLogFileRoot(draft.type, draft.label);
                      setDraft({
                        ...draft,
                        label: nextLabel,
                        ...(isAutoRoot
                          ? { fileRoot: buildReflectorLogFileRoot(draft.type, nextLabel) }
                          : {}),
                      });
                    }}
                    className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-[#94A3B8]">
                    Listen UDP Port (1024–65535)
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={portInput}
                    onChange={(e) => setPortInput(e.target.value.replace(/\D/g, '').slice(0, 5))}
                    className={`mt-1 w-full rounded-md border bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] tabular-nums focus:outline-none ${
                      editHasPortConflict
                        ? 'border-[#EF4444] focus:border-[#EF4444]'
                        : 'border-[#222B38] focus:border-[#38BDF8]'
                    }`}
                  />
                </div>

                {draft.type === 'NXDN' && (
                  <div>
                    <label className="block text-xs font-medium text-[#94A3B8]">
                      Talk Group (TG)
                    </label>
                    <input
                      type="text"
                      inputMode="numeric"
                      maxLength={5}
                      placeholder="65000"
                      value={draft.nxdnTg ?? '65000'}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          nxdnTg: e.target.value.replace(/\D/g, '').slice(0, 5),
                        })
                      }
                      className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] tabular-nums focus:border-[#38BDF8] focus:outline-none"
                    />
                    <p className="mt-1 font-mono text-[10.5px] text-[#64748B]">
                      Writes TG={draft.nxdnTg || '65000'} to NXDNReflector.ini (0–65535)
                    </p>
                  </div>
                )}
              </div>

              {/* Real-time Port Conflict Guard Banner */}
              {editPortCheck && (
                <div
                  className={`rounded-md border px-3.5 py-2.5 text-xs ${
                    editPortCheck.available
                      ? 'border-[#16A34A]/35 bg-[#0D2118]/80 text-[#86EFAC]'
                      : 'border-[#DC2626]/50 bg-[#261114] text-[#FCA5A5]'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      {editPortCheck.available ? (
                        <>
                          <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#22C55E]" />
                          <span>
                            UDP <span className="font-mono tabular-nums">{editPortCheck.port}</span> verified free across reflectors, services, and host sockets.
                          </span>
                        </>
                      ) : (
                        <>
                          <ShieldAlert className="h-4 w-4 shrink-0 text-[#EF4444]" />
                          <span className="font-medium">
                            Port conflict detected on UDP <span className="font-mono tabular-nums">{portInput || '?'}</span> — saving is blocked until resolved.
                          </span>
                        </>
                      )}
                    </div>
                    {!editPortCheck.available && editPortCheck.suggestedPort && (
                      <button
                        type="button"
                        onClick={() => setPortInput(String(editPortCheck.suggestedPort))}
                        className="rounded border border-[#38BDF8]/60 bg-[#0C2438] px-2.5 py-1 font-mono text-[11px] text-[#38BDF8] hover:border-[#38BDF8] whitespace-nowrap cursor-pointer"
                      >
                        Use free port {editPortCheck.suggestedPort}
                      </button>
                    )}
                  </div>
                  {!editPortCheck.available && editPortCheck.conflicts.length > 0 && (
                    <ul className="mt-1.5 space-y-0.5 pl-6 font-mono text-[11px] text-[#FECACA]">
                      {editPortCheck.conflicts.map((c, idx) => (
                        <li key={`${c.source}-${c.port}-${idx}`}>
                          • {c.owner} — {c.detail}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 pt-1">
                <label className="flex items-center gap-2.5 rounded-md border border-[#1E2734] bg-[#0B0F14] px-3 py-2.5 text-xs text-[#CBD5E1] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={draft.enableAtBoot}
                    onChange={(e) => setDraft({ ...draft, enableAtBoot: e.target.checked })}
                    className="h-4 w-4 accent-[#0284C7]"
                  />
                  <span>Enable at Boot</span>
                </label>

                <label className="flex items-center gap-2.5 rounded-md border border-[#1E2734] bg-[#0B0F14] px-3 py-2.5 text-xs text-[#CBD5E1] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={draft.daemon}
                    onChange={(e) => setDraft({ ...draft, daemon: e.target.checked })}
                    className="h-4 w-4 accent-[#0284C7]"
                  />
                  <span>Daemon Mode (INI)</span>
                </label>

                <label className="flex items-center gap-2.5 rounded-md border border-[#1E2734] bg-[#0B0F14] px-3 py-2.5 text-xs text-[#CBD5E1] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={draft.debug}
                    onChange={(e) => setDraft({ ...draft, debug: e.target.checked })}
                    className="h-4 w-4 accent-[#0284C7]"
                  />
                  <span>Network Debug</span>
                </label>
              </div>
            </section>

            {/* Protocol-Specific Settings */}
            <section className="rounded-md border border-[#222B38] bg-[#11161D] p-5 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-[#EEF2F6]">
                  {TYPE_META[draft.type].title} Parameters
                </h3>
                <span className="font-mono text-[11px] text-[#64748B]">
                  {TYPE_META[draft.type].protocol}
                </span>
              </div>

              {draft.type === 'YSF' && (
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <label className="block text-xs font-medium text-[#94A3B8]">
                      Room Name ([Info] Name · max 16 chars)
                    </label>
                    <input
                      type="text"
                      maxLength={16}
                      value={draft.ysfName ?? ''}
                      onChange={(e) => setDraft({ ...draft, ysfName: e.target.value })}
                      className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#94A3B8]">
                      Description ([Info] Description · max 14 chars)
                    </label>
                    <input
                      type="text"
                      maxLength={14}
                      value={draft.ysfDescription ?? ''}
                      onChange={(e) => setDraft({ ...draft, ysfDescription: e.target.value })}
                      className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#94A3B8]">
                      Block List File (/etc/YSFReflector/...)
                    </label>
                    <input
                      type="text"
                      value={draft.blockListFile ?? '/etc/YSFReflector/deny.db'}
                      onChange={(e) => setDraft({ ...draft, blockListFile: e.target.value })}
                      className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#94A3B8]">
                      Block List Reload Time (minutes)
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={1440}
                      value={draft.blockListTime ?? 5}
                      onChange={(e) =>
                        setDraft({ ...draft, blockListTime: Number(e.target.value) || 5 })
                      }
                      className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] tabular-nums focus:border-[#38BDF8] focus:outline-none"
                    />
                  </div>
                </div>
              )}

              {draft.type === 'P25' && (
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <label className="block text-xs font-medium text-[#94A3B8]">
                      Local P25 Host / TG Number (private_P25Hosts.txt)
                    </label>
                    <input
                      type="text"
                      inputMode="numeric"
                      maxLength={8}
                      value={draft.localHostNumber ?? '10100'}
                      onChange={(e) =>
                        setDraft({ ...draft, localHostNumber: e.target.value.replace(/\D/g, '') })
                      }
                      className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] tabular-nums focus:border-[#38BDF8] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#94A3B8]">
                      ID Lookup Reload Interval (hours)
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={168}
                      value={draft.idLookupTime ?? 24}
                      onChange={(e) =>
                        setDraft({ ...draft, idLookupTime: Number(e.target.value) || 24 })
                      }
                      className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] tabular-nums focus:border-[#38BDF8] focus:outline-none"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-medium text-[#94A3B8]">
                      DMR/P25 ID Lookup File ([Id Lookup] Name)
                    </label>
                    <input
                      type="text"
                      value={draft.idLookupName ?? '/var/lib/mmdvm/DMRIds.dat'}
                      onChange={(e) => setDraft({ ...draft, idLookupName: e.target.value })}
                      className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                    />
                  </div>
                </div>
              )}

              {draft.type === 'NXDN' && (
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <label className="block text-xs font-medium text-[#94A3B8]">
                      NXDN ID Lookup File ([Id Lookup] Name)
                    </label>
                    <input
                      type="text"
                      value={draft.idLookupName ?? '/var/lib/mmdvm/NXDN.csv'}
                      onChange={(e) => setDraft({ ...draft, idLookupName: e.target.value })}
                      className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#94A3B8]">
                      ID Lookup Reload Interval (hours)
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={168}
                      value={draft.idLookupTime ?? 24}
                      onChange={(e) =>
                        setDraft({ ...draft, idLookupTime: Number(e.target.value) || 24 })
                      }
                      className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] tabular-nums focus:border-[#38BDF8] focus:outline-none"
                    />
                  </div>
                </div>
              )}
            </section>

            {/* Logging & Danger Zone */}
            <section className="rounded-md border border-[#222B38] bg-[#11161D] p-5 space-y-4">
              <h3 className="text-sm font-semibold text-[#EEF2F6]">Logging &amp; File Paths</h3>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium text-[#94A3B8]">
                    Log Directory (/var/log/...)
                  </label>
                  <input
                    type="text"
                    value={draft.filePath}
                    onChange={(e) => setDraft({ ...draft, filePath: e.target.value })}
                    className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                  />
                </div>
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <label className="block text-xs font-medium text-[#94A3B8]">
                      Log File Root
                    </label>
                    <button
                      type="button"
                      onClick={() =>
                        setDraft({
                          ...draft,
                          fileRoot: buildReflectorLogFileRoot(draft.type, draft.label),
                        })
                      }
                      className="font-mono text-[10.5px] text-[#38BDF8] hover:text-[#7DD3FC] cursor-pointer"
                    >
                      Use Label ({buildReflectorLogFileRoot(draft.type, draft.label)})
                    </button>
                  </div>
                  <input
                    type="text"
                    maxLength={48}
                    value={draft.fileRoot}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        fileRoot: e.target.value.replace(/[^A-Za-z0-9_.-]/g, '').slice(0, 48),
                      })
                    }
                    className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                  />
                  <p className="mt-1 font-mono text-[10.5px] text-[#64748B] truncate">
                    {draft.filePath}/{draft.fileRoot || getReflectorBinaryName(draft.type)}-YYYY-MM-DD.log
                  </p>
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#94A3B8]">
                    DisplayLevel (0–2)
                  </label>
                  <select
                    value={draft.displayLevel}
                    onChange={(e) => setDraft({ ...draft, displayLevel: Number(e.target.value) })}
                    className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                  >
                    <option value={0}>0 (Off)</option>
                    <option value={1}>1 (Normal)</option>
                    <option value={2}>2 (Verbose)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#94A3B8]">
                    FileLevel (0–2)
                  </label>
                  <select
                    value={draft.fileLevel}
                    onChange={(e) => setDraft({ ...draft, fileLevel: Number(e.target.value) })}
                    className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                  >
                    <option value={0}>0 (Off)</option>
                    <option value={1}>1 (Normal)</option>
                    <option value={2}>2 (Verbose)</option>
                  </select>
                </div>
              </div>

              <div className="border-t border-[#1E2734] pt-4 flex flex-wrap items-center justify-between gap-3">
                <div className="text-xs text-[#94A3B8]">
                  Removing this reflector stops its systemd unit and releases UDP{' '}
                  <span className="font-mono text-[#CBD5E1] tabular-nums">{draft.port}</span>.
                </div>
                {confirmDeleteId === draft.id ? (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(null)}
                      className="rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-1.5 text-xs text-[#94A3B8] hover:text-[#EEF2F6] cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={deleting}
                      onClick={() => void handleConfirmDelete()}
                      className="inline-flex items-center gap-1.5 rounded-md bg-[#DC2626] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#B91C1C] disabled:opacity-50 cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      <span>{deleting ? 'Removing...' : 'Confirm Delete'}</span>
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteId(draft.id)}
                    className="inline-flex items-center gap-1.5 rounded-md border border-[#DC2626]/40 bg-[#261114]/60 px-3 py-1.5 text-xs font-medium text-[#FCA5A5] hover:border-[#EF4444] cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    <span>Delete Reflector</span>
                  </button>
                )}
              </div>
            </section>
          </div>

          {/* Right 5 Columns: Live INI Preview, Occupied Ports & Connected Stations */}
          <div className="lg:col-span-5 space-y-5">
            {/* Live INI Preview */}
            <section className="rounded-md border border-[#222B38] bg-[#11161D] overflow-hidden">
              <div className="flex items-center justify-between gap-2 border-b border-[#222B38] px-4 py-3">
                <div className="flex items-center gap-2 min-w-0">
                  <FileCode2 className="h-4 w-4 shrink-0 text-[#38BDF8]" />
                  <span className="truncate font-mono text-xs font-medium text-[#EEF2F6]">
                    {getReflectorConfigPath(draft)}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => void handleCopyIni()}
                  className="inline-flex items-center gap-1 rounded border border-[#222B38] bg-[#0B0F14] px-2.5 py-1 text-[11px] font-medium text-[#CBD5E1] hover:border-[#38BDF8] whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {copiedIni ? (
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
              <pre className="max-h-64 overflow-auto bg-[#0B0F14] p-4 font-mono text-[11.5px] leading-relaxed text-[#CBD5E1]">
                {iniPreview}
              </pre>
            </section>

            {/* Port Conflict Guard & Occupied Ports Table */}
            <section className="rounded-md border border-[#222B38] bg-[#11161D] overflow-hidden">
              <div className="flex items-center justify-between gap-2 border-b border-[#222B38] px-4 py-3">
                <div className="flex items-center gap-2 min-w-0">
                  <ShieldCheck className="h-4 w-4 shrink-0 text-[#22C55E]" />
                  <h3 className="text-xs font-semibold text-[#EEF2F6] truncate">
                    Occupied Ports Guard ({portsOverview?.usedPorts.length ?? 0})
                  </h3>
                </div>
                <button
                  type="button"
                  disabled={loadingPorts}
                  onClick={() => void fetchPortsOverview()}
                  className="inline-flex items-center gap-1 rounded border border-[#222B38] bg-[#0B0F14] px-2 py-1 text-[11px] text-[#CBD5E1] hover:border-[#38BDF8] disabled:opacity-40 cursor-pointer"
                >
                  <RefreshCw className={`h-3 w-3 ${loadingPorts ? 'animate-spin' : ''}`} />
                  <span>Scan</span>
                </button>
              </div>

              {portsOverview && (
                <div className="border-b border-[#1E2734] bg-[#0B0F14]/60 px-4 py-2 font-mono text-[11px] text-[#94A3B8] tabular-nums">
                  Next Free UDP · YSF {portsOverview.suggestedPorts.YSF} · P25{' '}
                  {portsOverview.suggestedPorts.P25} · NXDN {portsOverview.suggestedPorts.NXDN}
                </div>
              )}

              <div className="max-h-56 overflow-auto divide-y divide-[#1A222E]">
                {portsOverview && portsOverview.usedPorts.length > 0 ? (
                  portsOverview.usedPorts.map((entry, idx) => (
                    <div
                      key={`${entry.source}-${entry.protocol}-${entry.port}-${idx}`}
                      className="flex items-center justify-between gap-3 px-4 py-2 text-xs"
                    >
                      <div
                        className="min-w-0 truncate text-[#CBD5E1]"
                        title={`${entry.owner} — ${entry.detail}`}
                      >
                        <span className="font-medium text-[#EEF2F6]">{entry.owner}</span>
                        <span className="text-[#64748B]"> · {entry.detail}</span>
                      </div>
                      <span className="font-mono text-[11px] text-[#94A3B8] tabular-nums whitespace-nowrap shrink-0">
                        {entry.protocol.toUpperCase()} {entry.port}
                      </span>
                    </div>
                  ))
                ) : (
                  <div className="px-4 py-4 text-xs text-[#64748B]">
                    {loadingPorts ? 'Scanning host sockets & service ports...' : 'No occupied ports reported.'}
                  </div>
                )}
              </div>
            </section>

            {/* Connected Stations */}
            <section className="rounded-md border border-[#222B38] bg-[#11161D] overflow-hidden">
              <div className="flex items-center justify-between gap-2 border-b border-[#222B38] px-4 py-3">
                <div className="flex items-center gap-2 min-w-0">
                  <Users className="h-4 w-4 shrink-0 text-[#94A3B8]" />
                  <h3 className="text-xs font-semibold text-[#EEF2F6]">
                    Connected Stations ({clientsData?.clients.length ?? 0})
                  </h3>
                </div>
                <button
                  type="button"
                  disabled={loadingClients}
                  onClick={() => void fetchClients(draft.id)}
                  className="inline-flex items-center gap-1 rounded border border-[#222B38] bg-[#0B0F14] px-2 py-1 text-[11px] text-[#CBD5E1] hover:border-[#38BDF8] disabled:opacity-40 cursor-pointer"
                >
                  <RefreshCw className={`h-3 w-3 ${loadingClients ? 'animate-spin' : ''}`} />
                  <span>Refresh</span>
                </button>
              </div>

              <div className="max-h-52 overflow-auto">
                {clientsData && clientsData.clients.length > 0 ? (
                  <table className="w-full text-left font-mono text-[11.5px]">
                    <thead className="border-b border-[#1E2734] bg-[#0B0F14] text-[#64748B]">
                      <tr>
                        <th className="px-4 py-2 font-medium">Callsign</th>
                        <th className="px-4 py-2 font-medium">Endpoint</th>
                        <th className="px-4 py-2 font-medium">Connected</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#1A222E] text-[#CBD5E1]">
                      {clientsData.clients.map((c) => (
                        <tr key={`${c.callsign}-${c.address}-${c.port ?? ''}`}>
                          <td className="px-4 py-2 font-semibold text-[#EEF2F6]">{c.callsign}</td>
                          <td className="px-4 py-2 tabular-nums text-[#94A3B8]">
                            {c.address}
                            {c.port ? `:${c.port}` : ''}
                          </td>
                          <td className="px-4 py-2 tabular-nums text-[#64748B]">
                            {c.connectedSince || c.lastSeen || '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : (
                  <div className="px-4 py-4 text-xs text-[#64748B]">
                    {host.mode === 'live-debian'
                      ? clientsData?.logFile
                        ? `No active stations parsed from ${clientsData.logFile}.`
                        : `No reflector log found yet in ${draft.filePath}.`
                      : 'Live connected stations appear automatically when running on Debian 13.'}
                  </div>
                )}
              </div>
            </section>
          </div>
        </div>
      )}
    </div>
  );
}
