import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Code2,
  Copy,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FileCode2,
  Globe,
  ListTree,
  Plus,
  Power,
  RefreshCw,
  RotateCcw,
  Save,
  ShieldCheck,
  Sliders,
  Trash2,
  UserPlus,
  Users,
  Wand2,
} from 'lucide-react';
import type {
  Allmon3Config,
  Allmon3MenuItem,
  Allmon3MenuSection,
  Allmon3NodeEntry,
  Allmon3SysCmd,
  Allmon3UserSummary,
  Allmon3VoterTitle,
  AllStarConfig,
  DeployConfigResult,
  HostEnvironment,
  StationIdentity,
} from '../types/dvswitch';
import {
  buildAllmon3Url,
  buildAutoAllmon3MenuSections,
  DEFAULT_ALLMON3_SYSCMDS,
  generateAllmon3Ini,
  generateAllmon3MenuIni,
  generateAllmon3WebIni,
  generateAllmon3WebIniStructured,
  getAllStarNodes,
} from '../lib/generators';
import { authFetch } from '../lib/auth';

interface Allmon3ViewProps {
  host: HostEnvironment;
  station: StationIdentity;
  allstar: AllStarConfig;
  webGuiPort: number;
  config: Allmon3Config;
  onSaveConfig: (config: Allmon3Config) => Promise<{ ok: boolean; error?: string }>;
  onDeployConfig: (restartService?: boolean) => Promise<DeployConfigResult | null>;
  onImportFromHost: () => Promise<{ ok: boolean; error?: string }>;
}

type EditorTab = 'nodes' | 'web' | 'menu' | 'users';
type PreviewTab = 'allmon3' | 'web' | 'menu';

interface Allmon3UsersResponse {
  users: Allmon3UserSummary[];
  usersFilePath: string;
  mode: 'live-debian' | 'workbench';
  hasAllmon3Passwd: boolean;
  hasDefaultAllmon3User: boolean;
}

export function Allmon3View({
  host,
  station,
  allstar,
  webGuiPort,
  config,
  onSaveConfig,
  onDeployConfig,
  onImportFromHost,
}: Allmon3ViewProps) {
  const [draft, setDraft] = useState<Allmon3Config>(config);
  const [editorTab, setEditorTab] = useState<EditorTab>('nodes');
  const [previewTab, setPreviewTab] = useState<PreviewTab>('allmon3');
  const [saving, setSaving] = useState(false);
  const [deploying, setDeploying] = useState(false);
  const [importing, setImporting] = useState(false);
  const [copiedFile, setCopiedFile] = useState<PreviewTab | null>(null);
  const [savedFeedback, setSavedFeedback] = useState(false);
  const [autoNotice, setAutoNotice] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [deployResult, setDeployResult] = useState<DeployConfigResult | null>(null);
  const [visiblePasswords, setVisiblePasswords] = useState<Record<string, boolean>>({});

  // Allmon3 Users (/etc/allmon3/users) state
  const [usersList, setUsersList] = useState<Allmon3UserSummary[]>([]);
  const [usersFilePath, setUsersFilePath] = useState<string>('/etc/allmon3/users');
  const [hasAllmon3Passwd, setHasAllmon3Passwd] = useState(false);
  const [hasDefaultUser, setHasDefaultUser] = useState(false);
  const [loadingUsers, setLoadingUsers] = useState(false);
  const [newUsername, setNewUsername] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [savingUser, setSavingUser] = useState(false);
  const [deletingUser, setDeletingUser] = useState<string | null>(null);
  const [confirmDeleteUser, setConfirmDeleteUser] = useState<string | null>(null);
  const [usersFeedback, setUsersFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(
    null
  );

  useEffect(() => {
    setDraft(config);
  }, [config]);

  const fetchAllmonUsers = useCallback(async () => {
    setLoadingUsers(true);
    try {
      const res = await authFetch('/api/allmon3/users', { cache: 'no-store' });
      if (!res.ok) return;
      const data = (await res.json()) as Allmon3UsersResponse;
      setUsersList(Array.isArray(data.users) ? data.users : []);
      if (data.usersFilePath) setUsersFilePath(data.usersFilePath);
      setHasAllmon3Passwd(Boolean(data.hasAllmon3Passwd));
      setHasDefaultUser(Boolean(data.hasDefaultAllmon3User));
    } catch {
      // Non-fatal
    } finally {
      setLoadingUsers(false);
    }
  }, []);

  useEffect(() => {
    void fetchAllmonUsers();
  }, [fetchAllmonUsers]);

  const isDirty = useMemo(
    () => JSON.stringify(draft) !== JSON.stringify(config),
    [draft, config]
  );

  const previewAllmonIni = useMemo(() => generateAllmon3Ini(draft), [draft]);
  const previewWebIni = useMemo(() => generateAllmon3WebIni(draft), [draft]);
  const previewMenuIni = useMemo(() => generateAllmon3MenuIni(draft), [draft]);

  const resolvedUrl = useMemo(
    () =>
      buildAllmon3Url(
        draft,
        host.localIp,
        typeof window !== 'undefined' ? window.location.hostname : '127.0.0.1'
      ),
    [draft, host.localIp]
  );

  const webGuiLocalUrl = useMemo(() => {
    const ip =
      host.localIp ||
      (typeof window !== 'undefined' ? window.location.hostname : '127.0.0.1') ||
      '127.0.0.1';
    return `http://${ip}:${webGuiPort || 3000}`;
  }, [host.localIp, webGuiPort]);

  const aslManagerSecret = (allstar.managerAdminSecret ?? '').trim() || 'llcgi';

  const selectEditorTab = (tab: EditorTab) => {
    setEditorTab(tab);
    if (tab === 'nodes') setPreviewTab('allmon3');
    else if (tab === 'web') setPreviewTab('web');
    else if (tab === 'menu') setPreviewTab('menu');
  };

  const updateDraft = (patch: Partial<Allmon3Config>) => {
    setSavedFeedback(false);
    setAutoNotice(null);
    setErrorMessage(null);
    setDraft((prev) => ({ ...prev, ...patch }));
  };

  const updateNode = (id: string, patch: Partial<Allmon3NodeEntry>) => {
    setSavedFeedback(false);
    setAutoNotice(null);
    setErrorMessage(null);
    setDraft((prev) => ({
      ...prev,
      nodes: prev.nodes.map((node) => (node.id === id ? { ...node, ...patch } : node)),
    }));
  };

  const buildSyncedNodesFromAsl = (): Allmon3NodeEntry[] => {
    const aslNodes = getAllStarNodes(allstar);
    if (aslNodes.length === 0) return draft.nodes;
    const existingByNum = new Map(draft.nodes.map((n) => [n.nodeNumber.trim(), n]));
    return aslNodes.map((asl, idx) => {
      const num = asl.nodeNumber.trim() || String(1999 + idx);
      const existing = existingByNum.get(num);
      const hostVal = existing?.host ?? '127.0.0.1';
      const userVal = existing?.user ?? 'admin';
      const isLocalAdmin =
        userVal.trim().toLowerCase() === 'admin' &&
        (hostVal.trim() === '127.0.0.1' || hostVal.trim().toLowerCase() === 'localhost');
      return {
        id: existing?.id ?? `allmon-asl-${num}-${idx}`,
        nodeNumber: num,
        host: hostVal,
        port: existing?.port ?? 5038,
        user: userVal,
        pass: isLocalAdmin ? aslManagerSecret : existing?.pass ?? aslManagerSecret,
        pollInterval: existing?.pollInterval ?? 1,
        retryInterval: existing?.retryInterval ?? 15,
        multinodes: existing?.multinodes ?? '',
        voters: existing?.voters ?? '',
        overrideLabel:
          existing?.overrideLabel ||
          asl.label ||
          (station.callsign ? `${station.callsign} Node ${num}` : `ASL3 Node ${num}`),
      };
    });
  };

  const handleAddNode = () => {
    const nextIdx = draft.nodes.length + 1;
    const newNode: Allmon3NodeEntry = {
      id: `allmon-node-${Date.now()}`,
      nodeNumber: String(1999 + nextIdx - 1),
      host: '127.0.0.1',
      port: 5038,
      user: 'admin',
      pass: aslManagerSecret,
      pollInterval: 1,
      retryInterval: 15,
      multinodes: '',
      voters: '',
      overrideLabel: '',
    };
    updateDraft({ nodes: [...draft.nodes, newNode] });
  };

  const handleRemoveNode = (id: string) => {
    updateDraft({ nodes: draft.nodes.filter((n) => n.id !== id) });
  };

  const handleSyncFromAsl = () => {
    const synced = buildSyncedNodesFromAsl();
    updateDraft({ nodes: synced });
  };

  const handleAutoConfigureAll = () => {
    const syncedNodes = buildSyncedNodesFromAsl();
    const call = station.callsign?.trim().toUpperCase();
    const loc = station.location?.trim();
    const nextHeader = call
      ? `${call} — AllStarLink 3 Allmon3`
      : 'AllStarLink 3 — Allmon3 Dashboard';
    const nextFooter = [call, loc, 'Managed by DVSwitch Console'].filter(Boolean).join(' · ');
    const nextSyscmds =
      draft.syscmds && draft.syscmds.length > 0
        ? draft.syscmds
        : DEFAULT_ALLMON3_SYSCMDS.map((c) => ({ ...c }));
    const nextMenu = buildAutoAllmon3MenuSections(syncedNodes, station, webGuiLocalUrl);

    setSavedFeedback(false);
    setErrorMessage(null);
    setDraft((prev) => ({
      ...prev,
      headerTitle: nextHeader,
      footerText: nextFooter,
      syscmds: nextSyscmds,
      webUseRaw: false,
      menuEnabled: true,
      menuSections: nextMenu,
      nodes: syncedNodes,
    }));
    setAutoNotice(
      `Auto-configured allmon3.ini (${syncedNodes.length} node(s)), web.ini (${nextHeader}), and menu.ini (${nextMenu.length} section(s)). Review and click Write Configs & Restart Allmon3 to apply.`
    );
  };

  // web.ini helpers
  const syscmds = draft.syscmds ?? [];
  const voterTitles = draft.voterTitles ?? [];
  const menuSections = draft.menuSections ?? [];

  const handleAddSysCmd = () => {
    const next: Allmon3SysCmd = {
      id: `syscmd-${Date.now()}`,
      label: 'Custom Command',
      command: 'rpt fun @ *81',
    };
    updateDraft({ syscmds: [...syscmds, next] });
  };

  const handleUpdateSysCmd = (id: string, patch: Partial<Allmon3SysCmd>) => {
    updateDraft({
      syscmds: syscmds.map((c) => (c.id === id ? { ...c, ...patch } : c)),
    });
  };

  const handleRemoveSysCmd = (id: string) => {
    updateDraft({ syscmds: syscmds.filter((c) => c.id !== id) });
  };

  const handleLoadSysCmdPresets = () => {
    const presets: Allmon3SysCmd[] = [
      ...DEFAULT_ALLMON3_SYSCMDS.map((c) => ({ ...c })),
      { id: 'syscmd-id', label: 'Force Local ID (*80)', command: 'rpt fun @ *80' },
      { id: 'syscmd-restart', label: 'Restart Asterisk', command: 'asterisk -rx "core restart now"' },
    ];
    updateDraft({ syscmds: presets });
  };

  const handleAddVoterTitle = () => {
    const next: Allmon3VoterTitle = {
      id: `voter-${Date.now()}`,
      nodeNumber: draft.nodes[0]?.nodeNumber || '1999',
      title: 'Main Repeater Site',
    };
    updateDraft({ voterTitles: [...voterTitles, next] });
  };

  const handleUpdateVoterTitle = (id: string, patch: Partial<Allmon3VoterTitle>) => {
    updateDraft({
      voterTitles: voterTitles.map((v) => (v.id === id ? { ...v, ...patch } : v)),
    });
  };

  const handleRemoveVoterTitle = (id: string) => {
    updateDraft({ voterTitles: voterTitles.filter((v) => v.id !== id) });
  };

  const handleToggleWebRawMode = (useRaw: boolean) => {
    if (useRaw && !draft.webCustomRaw?.trim()) {
      updateDraft({
        webUseRaw: true,
        webCustomRaw: generateAllmon3WebIniStructured(draft),
      });
      return;
    }
    updateDraft({ webUseRaw: useRaw });
  };

  // menu.ini helpers
  const handleAutoBuildMenu = () => {
    const generated = buildAutoAllmon3MenuSections(draft.nodes, station, webGuiLocalUrl);
    updateDraft({ menuEnabled: true, menuSections: generated });
  };

  const handleAddMenuSection = () => {
    const idx = menuSections.length + 1;
    const nextSec: Allmon3MenuSection = {
      id: `menu-sec-${Date.now()}`,
      name: `Menu-${idx}`,
      type: 'menu',
      heading: `Group ${idx}`,
      items: [
        {
          id: `menu-item-${Date.now()}`,
          label: draft.nodes[0]?.nodeNumber || '1999',
          target: draft.nodes[0]?.overrideLabel || 'Local Node',
        },
      ],
    };
    updateDraft({ menuEnabled: true, menuSections: [...menuSections, nextSec] });
  };

  const handleUpdateMenuSection = (id: string, patch: Partial<Allmon3MenuSection>) => {
    updateDraft({
      menuSections: menuSections.map((sec) => (sec.id === id ? { ...sec, ...patch } : sec)),
    });
  };

  const handleRemoveMenuSection = (id: string) => {
    updateDraft({ menuSections: menuSections.filter((sec) => sec.id !== id) });
  };

  const handleAddMenuItem = (sectionId: string) => {
    const newItem: Allmon3MenuItem = {
      id: `menu-item-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      label: '',
      target: '',
    };
    updateDraft({
      menuSections: menuSections.map((sec) =>
        sec.id === sectionId ? { ...sec, items: [...sec.items, newItem] } : sec
      ),
    });
  };

  const handleUpdateMenuItem = (
    sectionId: string,
    itemId: string,
    patch: Partial<Allmon3MenuItem>
  ) => {
    updateDraft({
      menuSections: menuSections.map((sec) =>
        sec.id === sectionId
          ? {
              ...sec,
              items: sec.items.map((it) => (it.id === itemId ? { ...it, ...patch } : it)),
            }
          : sec
      ),
    });
  };

  const handleRemoveMenuItem = (sectionId: string, itemId: string) => {
    updateDraft({
      menuSections: menuSections.map((sec) =>
        sec.id === sectionId
          ? { ...sec, items: sec.items.filter((it) => it.id !== itemId) }
          : sec
      ),
    });
  };

  // Users CRUD handlers
  const handleAddOrUpdateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setUsersFeedback(null);
    const cleanUser = newUsername.trim();
    if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,31}$/.test(cleanUser)) {
      setUsersFeedback({
        kind: 'err',
        text: 'Username must start with a letter or number and use only letters, numbers, dots, underscores, or hyphens.',
      });
      return;
    }
    if (newPassword.length < 4) {
      setUsersFeedback({ kind: 'err', text: 'Password must be at least 4 characters.' });
      return;
    }
    if (newPassword !== confirmPassword) {
      setUsersFeedback({ kind: 'err', text: 'Passwords do not match.' });
      return;
    }

    setSavingUser(true);
    try {
      const res = await authFetch('/api/allmon3/users', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: cleanUser, password: newPassword }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        method?: string;
        users?: Allmon3UserSummary[];
        usersFilePath?: string;
        hasDefaultAllmon3User?: boolean;
      };
      if (!res.ok) {
        setUsersFeedback({ kind: 'err', text: data.error || 'Failed to save Allmon3 user.' });
        return;
      }
      if (Array.isArray(data.users)) setUsersList(data.users);
      if (data.usersFilePath) setUsersFilePath(data.usersFilePath);
      setHasDefaultUser(Boolean(data.hasDefaultAllmon3User));
      setNewUsername('');
      setNewPassword('');
      setConfirmPassword('');
      setUsersFeedback({
        kind: 'ok',
        text: `Saved Allmon3 user "${cleanUser}" (${data.method ?? 'hashed'}) and reloaded Allmon3.`,
      });
    } catch {
      setUsersFeedback({ kind: 'err', text: 'Network error updating Allmon3 users file.' });
    } finally {
      setSavingUser(false);
    }
  };

  const handleDeleteUser = async (username: string) => {
    setUsersFeedback(null);
    setDeletingUser(username);
    try {
      const res = await authFetch(`/api/allmon3/users/${encodeURIComponent(username)}`, {
        method: 'DELETE',
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        users?: Allmon3UserSummary[];
        hasDefaultAllmon3User?: boolean;
      };
      if (!res.ok) {
        setUsersFeedback({ kind: 'err', text: data.error || `Failed to delete "${username}".` });
        return;
      }
      if (Array.isArray(data.users)) setUsersList(data.users);
      setHasDefaultUser(Boolean(data.hasDefaultAllmon3User));
      setConfirmDeleteUser(null);
      setUsersFeedback({
        kind: 'ok',
        text: `Removed Allmon3 user "${username}" from ${usersFilePath}.`,
      });
    } catch {
      setUsersFeedback({ kind: 'err', text: 'Network error removing Allmon3 user.' });
    } finally {
      setDeletingUser(null);
    }
  };

  // Save / Deploy / Import / Copy
  const handleSave = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setErrorMessage(null);
    setSaving(true);
    try {
      const res = await onSaveConfig(draft);
      if (!res.ok) {
        setErrorMessage(res.error ?? 'Failed to save Allmon3 configuration.');
        return;
      }
      setAutoNotice(null);
      setSavedFeedback(true);
      window.setTimeout(() => setSavedFeedback(false), 2400);
    } finally {
      setSaving(false);
    }
  };

  const handleDeploy = async () => {
    setErrorMessage(null);
    setDeploying(true);
    try {
      const saveRes = await onSaveConfig(draft);
      if (!saveRes.ok) {
        setErrorMessage(saveRes.error ?? 'Failed to save Allmon3 configuration.');
        return;
      }
      const res = await onDeployConfig(true);
      if (res) {
        setDeployResult(res);
        setAutoNotice(null);
      }
    } finally {
      setDeploying(false);
    }
  };

  const handleImport = async () => {
    setErrorMessage(null);
    setImporting(true);
    try {
      const res = await onImportFromHost();
      if (!res.ok) {
        setErrorMessage(res.error ?? 'Unable to read /etc/allmon3/allmon3.ini.');
      }
    } finally {
      setImporting(false);
    }
  };

  const handleCopy = async (kind: PreviewTab) => {
    const content =
      kind === 'allmon3' ? previewAllmonIni : kind === 'web' ? previewWebIni : previewMenuIni;
    await navigator.clipboard.writeText(content);
    setCopiedFile(kind);
    window.setTimeout(() => setCopiedFile(null), 1800);
  };

  return (
    <div className="space-y-6">
      {/* Header / Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-md border border-[#222B38] bg-[#11161D] px-5 py-4">
        <div>
          <h2 className="text-sm font-semibold text-[#EEF2F6]">
            Allmon3 Configuration (AllStarLink 3 Web Dashboard)
          </h2>
          <p className="mt-0.5 text-xs text-[#94A3B8]">
            Manage <span className="font-mono text-[#CBD5E1]">allmon3.ini</span>,{' '}
            <span className="font-mono text-[#CBD5E1]">web.ini</span>,{' '}
            <span className="font-mono text-[#CBD5E1]">menu.ini</span>, and{' '}
            <span className="font-mono text-[#CBD5E1]">/etc/allmon3/users</span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isDirty && (
            <span className="font-mono text-[11px] text-[#F59E0B] whitespace-nowrap">
              Unsaved edits
            </span>
          )}
          {savedFeedback && !isDirty && (
            <span className="font-mono text-[11px] text-[#22C55E] whitespace-nowrap">
              Saved
            </span>
          )}
          <button
            type="button"
            onClick={handleAutoConfigureAll}
            className="inline-flex items-center gap-1.5 rounded-md border border-[#22C55E]/40 bg-[#0D2115] px-3 py-2 text-xs font-medium text-[#86EFAC] hover:border-[#22C55E] whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Wand2 className="h-3.5 w-3.5" />
            <span>Auto-Configure</span>
          </button>
          <a
            href={resolvedUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 rounded-md border border-[#38BDF8]/50 bg-[#0C2438]/60 px-3 py-2 text-xs font-medium text-[#7DD3FC] hover:border-[#38BDF8] hover:text-[#EEF2F6] whitespace-nowrap shrink-0"
          >
            <ExternalLink className="h-3.5 w-3.5" />
            <span>Open Allmon3</span>
          </a>
          {host.mode === 'live-debian' && (
            <button
              type="button"
              disabled={importing || saving || deploying}
              onClick={() => void handleImport()}
              className="inline-flex items-center gap-1.5 rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 text-xs font-medium text-[#CBD5E1] hover:border-[#38BDF8] disabled:opacity-40 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="h-3.5 w-3.5" />
              <span>{importing ? 'Importing...' : 'Import from Host'}</span>
            </button>
          )}
          <button
            type="button"
            disabled={!isDirty || saving || deploying}
            onClick={() => {
              setDraft(config);
              setErrorMessage(null);
              setAutoNotice(null);
              setSavedFeedback(false);
            }}
            className="inline-flex items-center gap-1.5 rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 text-xs font-medium text-[#CBD5E1] hover:border-[#334155] disabled:opacity-40 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>Revert</span>
          </button>
          <button
            type="button"
            disabled={saving || deploying}
            onClick={() => void handleSave()}
            className="inline-flex items-center gap-1.5 rounded-md border border-[#222B38] bg-[#181F29] px-3.5 py-2 text-xs font-medium text-[#EEF2F6] hover:border-[#38BDF8] disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Save className="h-3.5 w-3.5" />
            <span>{saving ? 'Saving...' : 'Save Settings'}</span>
          </button>
          <button
            type="button"
            disabled={deploying || saving}
            onClick={() => void handleDeploy()}
            className="inline-flex items-center gap-1.5 rounded-md bg-[#0284C7] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#0369A1] disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${deploying ? 'animate-spin' : ''}`} />
            <span>
              {deploying
                ? 'Applying...'
                : draft.enableAtBoot
                ? 'Write Configs & Restart Allmon3'
                : 'Write Configs & Apply Boot State'}
            </span>
          </button>
        </div>
      </div>

      {/* Auto-Configure Notice */}
      {autoNotice && (
        <div className="flex items-start gap-2.5 rounded-md border border-[#38BDF8]/40 bg-[#0C2438]/50 px-4 py-3 text-xs text-[#BAE6FD]">
          <Wand2 className="mt-0.5 h-4 w-4 shrink-0 text-[#38BDF8]" />
          <div>{autoNotice}</div>
        </div>
      )}

      {/* Deploy Confirmation */}
      {deployResult && (
        <div
          className={`rounded-md border px-4 py-3 text-xs ${
            deployResult.warnings.length > 0
              ? 'border-[#F59E0B]/40 bg-[#1F170A] text-[#FCD34D]'
              : 'border-[#22C55E]/40 bg-[#0D2115] text-[#86EFAC]'
          }`}
        >
          <div className="font-medium">
            {deployResult.mode === 'live-debian'
              ? `Wrote ${deployResult.writtenFiles.join(', ')} (${deployResult.restartedServices.join(', ') || 'service disabled at boot'}).`
              : `Staged ${deployResult.writtenFiles.join(', ')} (workbench preview).`}
          </div>
          {deployResult.warnings.length > 0 && (
            <div className="mt-1 font-mono text-[11px] text-[#FCA5A5]">
              {deployResult.warnings.join(' | ')}
            </div>
          )}
        </div>
      )}

      {/* Error Alert */}
      {errorMessage && (
        <div
          role="alert"
          className="flex items-start gap-3 rounded-md border border-[#DC2626]/50 bg-[#261114] px-4 py-3 text-xs text-[#FCA5A5]"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#EF4444]" />
          <div>{errorMessage}</div>
        </div>
      )}

      {/* Sub-navigation bar */}
      <div className="flex flex-wrap items-center gap-2 border-b border-[#222B38] pb-2">
        {(
          [
            { id: 'nodes', label: `Nodes & Link (${draft.nodes.length})`, icon: Globe },
            { id: 'web', label: 'web.ini Editor', icon: Sliders },
            { id: 'menu', label: `menu.ini (${menuSections.length})`, icon: ListTree },
            { id: 'users', label: `Users (${usersList.length})`, icon: Users },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          const active = editorTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => selectEditorTab(tab.id)}
              className={`inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                active
                  ? 'border-[#38BDF8] bg-[#17202D] text-[#EEF2F6]'
                  : 'border-[#222B38] bg-[#11161D] text-[#94A3B8] hover:text-[#EEF2F6]'
              }`}
            >
              <Icon className={`h-3.5 w-3.5 ${active ? 'text-[#38BDF8]' : 'text-[#64748B]'}`} />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-start">
        {/* Left: Active Editor Tab */}
        <div className="lg:col-span-7 space-y-5">
          {/* TAB 1: Nodes & Web Link */}
          {editorTab === 'nodes' && (
            <form onSubmit={handleSave} className="space-y-5">
              {/* Dashboard Link & Service Startup */}
              <section className="rounded-md border border-[#222B38] bg-[#11161D] p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1E2734] pb-3.5">
                  <div className="flex items-center gap-2">
                    <Globe className="h-4 w-4 text-[#38BDF8]" />
                    <div>
                      <h3 className="text-sm font-semibold text-[#EEF2F6]">
                        Web Link &amp; Service Startup
                      </h3>
                      <p className="text-xs text-[#94A3B8]">
                        Controls the sidebar Allmon3 button URL and{' '}
                        <span className="font-mono">allmon3.service</span> boot state
                      </p>
                    </div>
                  </div>
                  <span className="font-mono text-xs text-[#38BDF8] tabular-nums">
                    Local IP: {host.localIp || '127.0.0.1'}
                  </span>
                </div>

                <div className="rounded-md border border-[#1E2734] bg-[#0D1219] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="text-[#94A3B8]">Sidebar Allmon3 Link Target:</span>
                  <a
                    href={resolvedUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 font-mono text-[#38BDF8] hover:underline break-all"
                  >
                    <span>{resolvedUrl}</span>
                    <ExternalLink className="h-3 w-3 shrink-0" />
                  </a>
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-12">
                  <div className="sm:col-span-3">
                    <label className="block text-xs text-[#94A3B8]">Protocol</label>
                    <select
                      value={draft.webProtocol}
                      onChange={(e) =>
                        updateDraft({ webProtocol: e.target.value === 'https' ? 'https' : 'http' })
                      }
                      className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                    >
                      <option value="http">http</option>
                      <option value="https">https</option>
                    </select>
                  </div>

                  <div className="sm:col-span-4">
                    <label className="block text-xs text-[#94A3B8]">Host IP / FQDN Override</label>
                    <input
                      type="text"
                      value={draft.webHost}
                      onChange={(e) =>
                        updateDraft({ webHost: e.target.value.replace(/[^a-zA-Z0-9.-]/g, '') })
                      }
                      placeholder={host.localIp || 'Auto (Local IP)'}
                      className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] placeholder-[#64748B] focus:border-[#38BDF8] focus:outline-none"
                    />
                  </div>

                  <div className="sm:col-span-2">
                    <label className="block text-xs text-[#94A3B8]">Port</label>
                    <input
                      type="number"
                      min={1}
                      max={65535}
                      value={draft.webPort}
                      onChange={(e) =>
                        updateDraft({
                          webPort: Math.max(1, Math.min(65535, Number(e.target.value) || 80)),
                        })
                      }
                      className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] tabular-nums focus:border-[#38BDF8] focus:outline-none"
                    />
                  </div>

                  <div className="sm:col-span-3">
                    <label className="block text-xs text-[#94A3B8]">URL Path</label>
                    <input
                      type="text"
                      value={draft.webPath}
                      onChange={(e) => updateDraft({ webPath: e.target.value })}
                      placeholder="/allmon3/"
                      className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                    />
                  </div>
                </div>

                <label className="flex items-start gap-2.5 rounded-md border border-[#1E2734] bg-[#0B0F14] p-3 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={draft.enableAtBoot}
                    onChange={(e) => updateDraft({ enableAtBoot: e.target.checked })}
                    className="mt-0.5 h-3.5 w-3.5 accent-[#38BDF8]"
                  />
                  <div>
                    <div className="flex items-center gap-1.5 text-xs font-medium text-[#EEF2F6]">
                      <Power className="h-3 w-3 text-[#22C55E]" />
                      <span>Start allmon3.service at Boot</span>
                    </div>
                    <div className="text-[11px] text-[#94A3B8]">
                      Enables and starts the Allmon3 backend daemon on Debian 13 boot
                    </div>
                  </div>
                </label>
              </section>

              {/* Monitored AMI Nodes */}
              <section className="rounded-md border border-[#222B38] bg-[#11161D] p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1E2734] pb-3.5">
                  <div>
                    <h3 className="text-sm font-semibold text-[#EEF2F6]">
                      Monitored ASL3 Nodes ({draft.nodes.length})
                    </h3>
                    <p className="text-xs text-[#94A3B8]">
                      AMI connections written as <span className="font-mono">[NodeNumber]</span>{' '}
                      sections in <span className="font-mono">/etc/allmon3/allmon3.ini</span>
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={handleSyncFromAsl}
                      className="inline-flex items-center gap-1.5 rounded-md border border-[#222B38] bg-[#0B0F14] px-2.5 py-1.5 text-xs font-medium text-[#CBD5E1] hover:border-[#38BDF8] cursor-pointer"
                    >
                      <RefreshCw className="h-3 w-3 text-[#38BDF8]" />
                      <span>Sync from ASL3 Nodes</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleAddNode}
                      className="inline-flex items-center gap-1.5 rounded-md border border-[#222B38] bg-[#181F29] px-2.5 py-1.5 text-xs font-medium text-[#EEF2F6] hover:border-[#38BDF8] cursor-pointer"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      <span>Add Node</span>
                    </button>
                  </div>
                </div>

                {draft.nodes.length === 0 ? (
                  <div className="rounded-md border border-[#1E2734] bg-[#0B0F14] px-4 py-6 text-center text-xs text-[#64748B]">
                    No Allmon3 nodes configured. Click <strong>Sync from ASL3 Nodes</strong> or{' '}
                    <strong>Add Node</strong> to add an Asterisk Manager connection.
                  </div>
                ) : (
                  <div className="space-y-4">
                    {draft.nodes.map((node, index) => {
                      const showPass = Boolean(visiblePasswords[node.id]);
                      return (
                        <div
                          key={node.id}
                          className="rounded-md border border-[#1E2734] bg-[#0D1219] p-4 space-y-3"
                        >
                          <div className="flex items-center justify-between gap-2 border-b border-[#1A222E] pb-2">
                            <span className="font-mono text-xs font-semibold text-[#38BDF8]">
                              [{node.nodeNumber || `Node ${index + 1}`}]
                            </span>
                            <button
                              type="button"
                              onClick={() => handleRemoveNode(node.id)}
                              title="Remove node from Allmon3"
                              className="inline-flex items-center gap-1 rounded border border-[#222B38] bg-[#0B0F14] px-2 py-1 text-[11px] text-[#94A3B8] hover:border-[#EF4444] hover:text-[#FCA5A5] cursor-pointer"
                            >
                              <Trash2 className="h-3 w-3" />
                              <span>Remove</span>
                            </button>
                          </div>

                          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                            <div>
                              <label className="block text-[11px] text-[#94A3B8]">Node Number</label>
                              <input
                                type="text"
                                value={node.nodeNumber}
                                onChange={(e) =>
                                  updateNode(node.id, {
                                    nodeNumber: e.target.value.replace(/[^0-9]/g, '').slice(0, 8),
                                  })
                                }
                                placeholder="1999"
                                className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-2.5 py-1.5 font-mono text-xs text-[#EEF2F6] tabular-nums focus:border-[#38BDF8] focus:outline-none"
                              />
                            </div>

                            <div>
                              <label className="block text-[11px] text-[#94A3B8]">
                                AMI Host (host)
                              </label>
                              <input
                                type="text"
                                value={node.host}
                                onChange={(e) =>
                                  updateNode(node.id, {
                                    host: e.target.value.replace(/[^a-zA-Z0-9.-]/g, ''),
                                  })
                                }
                                placeholder="127.0.0.1"
                                className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-2.5 py-1.5 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                              />
                            </div>

                            <div>
                              <label className="block text-[11px] text-[#94A3B8]">
                                AMI Port (port)
                              </label>
                              <input
                                type="number"
                                min={1}
                                max={65535}
                                value={node.port}
                                onChange={(e) =>
                                  updateNode(node.id, {
                                    port: Math.max(1, Math.min(65535, Number(e.target.value) || 5038)),
                                  })
                                }
                                className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-2.5 py-1.5 font-mono text-xs text-[#EEF2F6] tabular-nums focus:border-[#38BDF8] focus:outline-none"
                              />
                            </div>

                            <div>
                              <label className="block text-[11px] text-[#94A3B8]">
                                AMI User (user)
                              </label>
                              <input
                                type="text"
                                value={node.user}
                                onChange={(e) => updateNode(node.id, { user: e.target.value })}
                                placeholder="admin"
                                className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-2.5 py-1.5 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                              />
                            </div>

                            <div>
                              <div className="flex items-center justify-between gap-2">
                                <label className="block text-[11px] text-[#94A3B8]">
                                  AMI Password (pass)
                                </label>
                                {node.pass === aslManagerSecret ? (
                                  <span className="font-mono text-[10px] text-[#22C55E]">
                                    Matches manager.conf
                                  </span>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => updateNode(node.id, { pass: aslManagerSecret })}
                                    className="font-mono text-[10px] text-[#38BDF8] hover:underline cursor-pointer"
                                  >
                                    Use ASL Secret
                                  </button>
                                )}
                              </div>
                              <div className="mt-1 flex items-center gap-1">
                                <input
                                  type={showPass ? 'text' : 'password'}
                                  value={node.pass}
                                  onChange={(e) => updateNode(node.id, { pass: e.target.value })}
                                  placeholder={aslManagerSecret}
                                  className="w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-2.5 py-1.5 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                                />
                                <button
                                  type="button"
                                  onClick={() =>
                                    setVisiblePasswords((prev) => ({
                                      ...prev,
                                      [node.id]: !prev[node.id],
                                    }))
                                  }
                                  aria-label={showPass ? 'Hide AMI password' : 'Show AMI password'}
                                  className="rounded-md border border-[#222B38] bg-[#0B0F14] p-1.5 text-[#94A3B8] hover:text-[#EEF2F6] cursor-pointer"
                                >
                                  {showPass ? (
                                    <EyeOff className="h-3.5 w-3.5" />
                                  ) : (
                                    <Eye className="h-3.5 w-3.5" />
                                  )}
                                </button>
                              </div>
                            </div>

                            <div>
                              <label className="block text-[11px] text-[#94A3B8]">
                                Node Label (<span className="font-mono">node-overrides</span>)
                              </label>
                              <input
                                type="text"
                                value={node.overrideLabel}
                                onChange={(e) =>
                                  updateNode(node.id, { overrideLabel: e.target.value })
                                }
                                placeholder="Local ASL3 Hub"
                                className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-2.5 py-1.5 text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                              />
                            </div>

                            <div>
                              <label className="block text-[11px] text-[#94A3B8]">
                                Poll Interval (sec)
                              </label>
                              <input
                                type="number"
                                step="0.25"
                                min={0.25}
                                max={60}
                                value={node.pollInterval}
                                onChange={(e) =>
                                  updateNode(node.id, {
                                    pollInterval: Math.max(
                                      0.25,
                                      Math.min(60, Number(e.target.value) || 1)
                                    ),
                                  })
                                }
                                className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-2.5 py-1.5 font-mono text-xs text-[#EEF2F6] tabular-nums focus:border-[#38BDF8] focus:outline-none"
                              />
                            </div>

                            <div>
                              <label className="block text-[11px] text-[#94A3B8]">
                                Retry Interval (sec)
                              </label>
                              <input
                                type="number"
                                min={1}
                                max={300}
                                value={node.retryInterval}
                                onChange={(e) =>
                                  updateNode(node.id, {
                                    retryInterval: Math.max(
                                      1,
                                      Math.min(300, Number(e.target.value) || 15)
                                    ),
                                  })
                                }
                                className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-2.5 py-1.5 font-mono text-xs text-[#EEF2F6] tabular-nums focus:border-[#38BDF8] focus:outline-none"
                              />
                            </div>

                            <div>
                              <label className="block text-[11px] text-[#94A3B8]">
                                Multi-Nodes (optional)
                              </label>
                              <input
                                type="text"
                                value={node.multinodes}
                                onChange={(e) =>
                                  updateNode(node.id, {
                                    multinodes: e.target.value.replace(/[^0-9,\s]/g, ''),
                                  })
                                }
                                placeholder="e.g. 50001, 50002"
                                className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-2.5 py-1.5 font-mono text-xs text-[#EEF2F6] placeholder-[#64748B] focus:border-[#38BDF8] focus:outline-none"
                              />
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
            </form>
          )}

          {/* TAB 2: web.ini Editor */}
          {editorTab === 'web' && (
            <section className="rounded-md border border-[#222B38] bg-[#11161D] p-5 space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1E2734] pb-3.5">
                <div className="flex items-center gap-2">
                  <Sliders className="h-4 w-4 text-[#38BDF8]" />
                  <div>
                    <h3 className="text-sm font-semibold text-[#EEF2F6]">
                      Web Interface Configuration (
                      <span className="font-mono text-[#38BDF8]">/etc/allmon3/web.ini</span>)
                    </h3>
                    <p className="text-xs text-[#94A3B8]">
                      Customize <span className="font-mono">[web]</span>,{' '}
                      <span className="font-mono">[syscmds]</span>,{' '}
                      <span className="font-mono">[node-overrides]</span>, and{' '}
                      <span className="font-mono">[voter-titles]</span> or edit raw INI directly
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-1 rounded-md border border-[#222B38] bg-[#0B0F14] p-0.5">
                  <button
                    type="button"
                    onClick={() => handleToggleWebRawMode(false)}
                    className={`rounded px-2.5 py-1 text-[11px] font-medium cursor-pointer ${
                      !draft.webUseRaw
                        ? 'bg-[#17202D] text-[#38BDF8]'
                        : 'text-[#94A3B8] hover:text-[#EEF2F6]'
                    }`}
                  >
                    Structured Form
                  </button>
                  <button
                    type="button"
                    onClick={() => handleToggleWebRawMode(true)}
                    className={`inline-flex items-center gap-1 rounded px-2.5 py-1 text-[11px] font-medium cursor-pointer ${
                      draft.webUseRaw
                        ? 'bg-[#17202D] text-[#38BDF8]'
                        : 'text-[#94A3B8] hover:text-[#EEF2F6]'
                    }`}
                  >
                    <Code2 className="h-3 w-3" />
                    <span>Raw web.ini</span>
                  </button>
                </div>
              </div>

              {draft.webUseRaw ? (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-xs text-[#94A3B8]">
                      Direct editor mode — content below is written verbatim to{' '}
                      <span className="font-mono text-[#CBD5E1]">/etc/allmon3/web.ini</span> on
                      deploy.
                    </p>
                    <button
                      type="button"
                      onClick={() =>
                        updateDraft({ webCustomRaw: generateAllmon3WebIniStructured(draft) })
                      }
                      className="inline-flex items-center gap-1.5 rounded border border-[#222B38] bg-[#0B0F14] px-2.5 py-1 text-[11px] text-[#CBD5E1] hover:border-[#38BDF8] cursor-pointer"
                    >
                      <RefreshCw className="h-3 w-3 text-[#38BDF8]" />
                      <span>Regenerate from Form</span>
                    </button>
                  </div>
                  <textarea
                    rows={16}
                    value={draft.webCustomRaw ?? ''}
                    onChange={(e) => updateDraft({ webCustomRaw: e.target.value })}
                    spellCheck={false}
                    className="w-full rounded-md border border-[#222B38] bg-[#0B0F14] p-3 font-mono text-xs leading-relaxed text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                  />
                </div>
              ) : (
                <div className="space-y-5">
                  {/* [web] section */}
                  <div className="space-y-3">
                    <div className="font-mono text-xs font-semibold text-[#38BDF8]">[web]</div>
                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                      <div>
                        <label className="block text-xs text-[#94A3B8]">
                          Header Title (<span className="font-mono">CONFIG_HEADER_TITLE</span>)
                        </label>
                        <input
                          type="text"
                          value={draft.headerTitle}
                          onChange={(e) => updateDraft({ headerTitle: e.target.value })}
                          placeholder="AllStarLink 3 — Allmon3 Dashboard"
                          className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                        />
                      </div>

                      <div>
                        <label className="block text-xs text-[#94A3B8]">
                          Footer Text (<span className="font-mono">CONFIG_FOOTER</span>)
                        </label>
                        <input
                          type="text"
                          value={draft.footerText}
                          onChange={(e) => updateDraft({ footerText: e.target.value })}
                          placeholder="Managed by DVSwitch Console"
                          className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                        />
                      </div>

                      <div>
                        <label className="block text-xs text-[#94A3B8]">
                          Logo Image Path / URL (<span className="font-mono">CONFIG_LOGO_IMG</span>,
                          optional)
                        </label>
                        <input
                          type="text"
                          value={draft.logoImg ?? ''}
                          onChange={(e) => updateDraft({ logoImg: e.target.value })}
                          placeholder="e.g. /allmon3/custom/logo.png"
                          className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] placeholder-[#64748B] focus:border-[#38BDF8] focus:outline-none"
                        />
                      </div>

                      <div>
                        <label className="block text-xs text-[#94A3B8]">
                          WebSocket Bind Address (<span className="font-mono">WS_BIND_ADDR</span>,
                          optional)
                        </label>
                        <input
                          type="text"
                          value={draft.wsBindAddr ?? ''}
                          onChange={(e) =>
                            updateDraft({
                              wsBindAddr: e.target.value.replace(/[^a-zA-Z0-9.:-]/g, ''),
                            })
                          }
                          placeholder="Leave blank for default (all interfaces)"
                          className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] placeholder-[#64748B] focus:border-[#38BDF8] focus:outline-none"
                        />
                      </div>
                    </div>
                  </div>

                  {/* [syscmds] section */}
                  <div className="space-y-3 border-t border-[#1E2734] pt-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="font-mono text-xs font-semibold text-[#38BDF8]">
                          [syscmds]
                        </div>
                        <p className="text-[11px] text-[#94A3B8]">
                          System commands shown in the node dropdown. Use{' '}
                          <span className="font-mono text-[#CBD5E1]">@</span> to expand the active
                          node number.
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={handleLoadSysCmdPresets}
                          className="inline-flex items-center gap-1 rounded border border-[#222B38] bg-[#0B0F14] px-2.5 py-1 text-[11px] text-[#CBD5E1] hover:border-[#38BDF8] cursor-pointer"
                        >
                          <Wand2 className="h-3 w-3 text-[#22C55E]" />
                          <span>Load ASL3 Presets</span>
                        </button>
                        <button
                          type="button"
                          onClick={handleAddSysCmd}
                          className="inline-flex items-center gap-1 rounded border border-[#222B38] bg-[#181F29] px-2.5 py-1 text-[11px] text-[#EEF2F6] hover:border-[#38BDF8] cursor-pointer"
                        >
                          <Plus className="h-3 w-3" />
                          <span>Add Command</span>
                        </button>
                      </div>
                    </div>

                    {syscmds.length === 0 ? (
                      <div className="rounded-md border border-[#1E2734] bg-[#0B0F14] px-3 py-4 text-center text-xs text-[#64748B]">
                        No custom system commands configured. Click{' '}
                        <strong>Load ASL3 Presets</strong> or <strong>Add Command</strong>.
                      </div>
                    ) : (
                      <div className="space-y-2">
                        {syscmds.map((cmd) => (
                          <div
                            key={cmd.id}
                            className="grid grid-cols-1 gap-2 rounded-md border border-[#1E2734] bg-[#0D1219] p-2.5 sm:grid-cols-12 items-center"
                          >
                            <div className="sm:col-span-4">
                              <input
                                type="text"
                                value={cmd.label}
                                onChange={(e) =>
                                  handleUpdateSysCmd(cmd.id, { label: e.target.value })
                                }
                                placeholder="Label (e.g. Say Time)"
                                className="w-full rounded border border-[#222B38] bg-[#0B0F14] px-2.5 py-1.5 text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                              />
                            </div>
                            <div className="sm:col-span-7">
                              <input
                                type="text"
                                value={cmd.command}
                                onChange={(e) =>
                                  handleUpdateSysCmd(cmd.id, { command: e.target.value })
                                }
                                placeholder="rpt fun @ *81"
                                className="w-full rounded border border-[#222B38] bg-[#0B0F14] px-2.5 py-1.5 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                              />
                            </div>
                            <div className="sm:col-span-1 flex justify-end">
                              <button
                                type="button"
                                onClick={() => handleRemoveSysCmd(cmd.id)}
                                aria-label="Remove command"
                                className="rounded border border-[#222B38] bg-[#0B0F14] p-1.5 text-[#94A3B8] hover:border-[#EF4444] hover:text-[#FCA5A5] cursor-pointer"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* [voter-titles] section */}
                  <div className="space-y-3 border-t border-[#1E2734] pt-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="font-mono text-xs font-semibold text-[#38BDF8]">
                          [voter-titles]
                        </div>
                        <p className="text-[11px] text-[#94A3B8]">
                          Optional custom display titles for RTCM / Voter nodes. (
                          <span className="font-mono">[node-overrides]</span> is automatically
                          populated from each node&apos;s Label in the Nodes tab.)
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={handleAddVoterTitle}
                        className="inline-flex items-center gap-1 rounded border border-[#222B38] bg-[#181F29] px-2.5 py-1 text-[11px] text-[#EEF2F6] hover:border-[#38BDF8] cursor-pointer"
                      >
                        <Plus className="h-3 w-3" />
                        <span>Add Voter Title</span>
                      </button>
                    </div>

                    {voterTitles.length > 0 && (
                      <div className="space-y-2">
                        {voterTitles.map((vt) => (
                          <div
                            key={vt.id}
                            className="grid grid-cols-1 gap-2 rounded-md border border-[#1E2734] bg-[#0D1219] p-2.5 sm:grid-cols-12 items-center"
                          >
                            <div className="sm:col-span-3">
                              <input
                                type="text"
                                value={vt.nodeNumber}
                                onChange={(e) =>
                                  handleUpdateVoterTitle(vt.id, {
                                    nodeNumber: e.target.value.replace(/[^0-9]/g, '').slice(0, 8),
                                  })
                                }
                                placeholder="Node #"
                                className="w-full rounded border border-[#222B38] bg-[#0B0F14] px-2.5 py-1.5 font-mono text-xs text-[#EEF2F6] tabular-nums focus:border-[#38BDF8] focus:outline-none"
                              />
                            </div>
                            <div className="sm:col-span-8">
                              <input
                                type="text"
                                value={vt.title}
                                onChange={(e) =>
                                  handleUpdateVoterTitle(vt.id, { title: e.target.value })
                                }
                                placeholder="Voter Display Title"
                                className="w-full rounded border border-[#222B38] bg-[#0B0F14] px-2.5 py-1.5 text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                              />
                            </div>
                            <div className="sm:col-span-1 flex justify-end">
                              <button
                                type="button"
                                onClick={() => handleRemoveVoterTitle(vt.id)}
                                aria-label="Remove voter title"
                                className="rounded border border-[#222B38] bg-[#0B0F14] p-1.5 text-[#94A3B8] hover:border-[#EF4444] hover:text-[#FCA5A5] cursor-pointer"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </section>
          )}

          {/* TAB 3: menu.ini Builder */}
          {editorTab === 'menu' && (
            <section className="rounded-md border border-[#222B38] bg-[#11161D] p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1E2734] pb-3.5">
                <div className="flex items-center gap-2">
                  <ListTree className="h-4 w-4 text-[#38BDF8]" />
                  <div>
                    <h3 className="text-sm font-semibold text-[#EEF2F6]">
                      Menu Configuration (
                      <span className="font-mono text-[#38BDF8]">/etc/allmon3/menu.ini</span>)
                    </h3>
                    <p className="text-xs text-[#94A3B8]">
                      Organize nodes into single items, dropdown groups, and external links in the
                      Allmon3 navigation bar
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={handleAutoBuildMenu}
                    className="inline-flex items-center gap-1.5 rounded-md border border-[#222B38] bg-[#0B0F14] px-2.5 py-1.5 text-xs font-medium text-[#CBD5E1] hover:border-[#38BDF8] cursor-pointer"
                  >
                    <Wand2 className="h-3 w-3 text-[#22C55E]" />
                    <span>Auto-Build from Nodes</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleAddMenuSection}
                    className="inline-flex items-center gap-1.5 rounded-md border border-[#222B38] bg-[#181F29] px-2.5 py-1.5 text-xs font-medium text-[#EEF2F6] hover:border-[#38BDF8] cursor-pointer"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>Add Section</span>
                  </button>
                </div>
              </div>

              <label className="flex items-start gap-2.5 rounded-md border border-[#1E2734] bg-[#0B0F14] p-3 cursor-pointer">
                <input
                  type="checkbox"
                  checked={draft.menuEnabled !== false}
                  onChange={(e) => updateDraft({ menuEnabled: e.target.checked })}
                  className="mt-0.5 h-3.5 w-3.5 accent-[#38BDF8]"
                />
                <div>
                  <div className="text-xs font-medium text-[#EEF2F6]">
                    Write <span className="font-mono">/etc/allmon3/menu.ini</span> on Deploy
                  </div>
                  <div className="text-[11px] text-[#94A3B8]">
                    Disable if you want Allmon3 to fall back to its built-in flat node list without
                    writing a custom menu file
                  </div>
                </div>
              </label>

              {menuSections.length === 0 ? (
                <div className="rounded-md border border-[#1E2734] bg-[#0B0F14] px-4 py-6 text-center text-xs text-[#64748B]">
                  No menu sections configured. Click <strong>Auto-Build from Nodes</strong> or{' '}
                  <strong>Add Section</strong> to create your Allmon3 menu.
                </div>
              ) : (
                <div className="space-y-4">
                  {menuSections.map((sec, sIdx) => (
                    <div
                      key={sec.id}
                      className="rounded-md border border-[#1E2734] bg-[#0D1219] p-4 space-y-3"
                    >
                      <div className="flex items-center justify-between gap-2 border-b border-[#1A222E] pb-2">
                        <span className="font-mono text-xs font-semibold text-[#38BDF8]">
                          [{sec.name || `Section-${sIdx + 1}`}]
                        </span>
                        <button
                          type="button"
                          onClick={() => handleRemoveMenuSection(sec.id)}
                          className="inline-flex items-center gap-1 rounded border border-[#222B38] bg-[#0B0F14] px-2 py-1 text-[11px] text-[#94A3B8] hover:border-[#EF4444] hover:text-[#FCA5A5] cursor-pointer"
                        >
                          <Trash2 className="h-3 w-3" />
                          <span>Remove Section</span>
                        </button>
                      </div>

                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                        <div>
                          <label className="block text-[11px] text-[#94A3B8]">
                            Section Stanza Name
                          </label>
                          <input
                            type="text"
                            value={sec.name}
                            onChange={(e) =>
                              handleUpdateMenuSection(sec.id, {
                                name: e.target.value.replace(/[[\]\r\n]/g, ''),
                              })
                            }
                            placeholder="Local-Nodes"
                            className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-2.5 py-1.5 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                          />
                        </div>

                        <div>
                          <label className="block text-[11px] text-[#94A3B8]">
                            Section Type (<span className="font-mono">type</span>)
                          </label>
                          <select
                            value={sec.type}
                            onChange={(e) =>
                              handleUpdateMenuSection(sec.id, {
                                type: e.target.value === 'single' ? 'single' : 'menu',
                              })
                            }
                            className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-2.5 py-1.5 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                          >
                            <option value="menu">menu (Dropdown Group / Links)</option>
                            <option value="single">single (Individual Node)</option>
                          </select>
                        </div>

                        <div>
                          <label className="block text-[11px] text-[#94A3B8]">
                            Menu Heading (<span className="font-mono">heading</span>)
                          </label>
                          <input
                            type="text"
                            disabled={sec.type === 'single'}
                            value={sec.heading}
                            onChange={(e) =>
                              handleUpdateMenuSection(sec.id, { heading: e.target.value })
                            }
                            placeholder={sec.type === 'single' ? 'N/A for single' : 'Local Nodes'}
                            className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-2.5 py-1.5 text-xs text-[#EEF2F6] disabled:opacity-40 focus:border-[#38BDF8] focus:outline-none"
                          />
                        </div>
                      </div>

                      <div className="space-y-2 pt-1">
                        <div className="flex items-center justify-between">
                          <span className="text-[11px] font-medium text-[#94A3B8]">
                            Menu Entries (Key = Node # or URL)
                          </span>
                          <button
                            type="button"
                            onClick={() => handleAddMenuItem(sec.id)}
                            className="inline-flex items-center gap-1 rounded border border-[#222B38] bg-[#11161D] px-2 py-1 text-[11px] text-[#CBD5E1] hover:border-[#38BDF8] cursor-pointer"
                          >
                            <Plus className="h-3 w-3" />
                            <span>Add Item</span>
                          </button>
                        </div>

                        {sec.items.map((item) => (
                          <div
                            key={item.id}
                            className="grid grid-cols-1 gap-2 sm:grid-cols-12 items-center"
                          >
                            <div className="sm:col-span-4">
                              <input
                                type="text"
                                value={item.label}
                                onChange={(e) =>
                                  handleUpdateMenuItem(sec.id, item.id, {
                                    label: e.target.value.replace(/[=[\]\r\n]/g, ''),
                                  })
                                }
                                placeholder="Node # or Link Name"
                                className="w-full rounded border border-[#222B38] bg-[#0B0F14] px-2.5 py-1.5 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                              />
                            </div>
                            <div className="sm:col-span-7">
                              <input
                                type="text"
                                value={item.target}
                                onChange={(e) =>
                                  handleUpdateMenuItem(sec.id, item.id, { target: e.target.value })
                                }
                                placeholder="Display Label, Node #, or https://..."
                                className="w-full rounded border border-[#222B38] bg-[#0B0F14] px-2.5 py-1.5 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                              />
                            </div>
                            <div className="sm:col-span-1 flex justify-end">
                              <button
                                type="button"
                                onClick={() => handleRemoveMenuItem(sec.id, item.id)}
                                aria-label="Remove menu item"
                                className="rounded border border-[#222B38] bg-[#0B0F14] p-1.5 text-[#94A3B8] hover:border-[#EF4444] hover:text-[#FCA5A5] cursor-pointer"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}

          {/* TAB 4: Allmon3 Web Users (/etc/allmon3/users) */}
          {editorTab === 'users' && (
            <section className="rounded-md border border-[#222B38] bg-[#11161D] p-5 space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1E2734] pb-3.5">
                <div className="flex items-center gap-2">
                  <Users className="h-4 w-4 text-[#38BDF8]" />
                  <div>
                    <h3 className="text-sm font-semibold text-[#EEF2F6]">
                      Allmon3 Web Users (
                      <span className="font-mono text-[#38BDF8]">{usersFilePath}</span>)
                    </h3>
                    <p className="text-xs text-[#94A3B8]">
                      Add, update passwords, or remove Allmon3 dashboard login accounts (
                      <span className="font-mono">allmon3-passwd</span> / Argon2)
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={loadingUsers}
                  onClick={() => void fetchAllmonUsers()}
                  className="inline-flex items-center gap-1.5 rounded border border-[#222B38] bg-[#0B0F14] px-2.5 py-1.5 text-xs text-[#CBD5E1] hover:border-[#38BDF8] cursor-pointer"
                >
                  <RefreshCw className={`h-3 w-3 ${loadingUsers ? 'animate-spin' : ''}`} />
                  <span>Refresh</span>
                </button>
              </div>

              {hasDefaultUser && (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-[#F59E0B]/40 bg-[#1F170A] px-3.5 py-2.5 text-xs text-[#FCD34D]">
                  <div className="flex items-center gap-2">
                    <AlertTriangle className="h-4 w-4 shrink-0 text-[#F59E0B]" />
                    <span>
                      Default <span className="font-mono font-semibold">allmon3</span> user account
                      is present. Create your own admin user and remove the default account.
                    </span>
                  </div>
                  <button
                    type="button"
                    disabled={deletingUser === 'allmon3'}
                    onClick={() => void handleDeleteUser('allmon3')}
                    className="rounded border border-[#F59E0B]/50 bg-[#0B0F14] px-2.5 py-1 text-[11px] font-medium text-[#FCD34D] hover:border-[#EF4444] hover:text-[#FCA5A5] cursor-pointer"
                  >
                    {deletingUser === 'allmon3' ? 'Removing...' : 'Delete default allmon3 user'}
                  </button>
                </div>
              )}

              {usersFeedback && (
                <div
                  className={`flex items-start gap-2 rounded-md border px-3.5 py-2.5 text-xs ${
                    usersFeedback.kind === 'ok'
                      ? 'border-[#22C55E]/40 bg-[#0D2115] text-[#86EFAC]'
                      : 'border-[#DC2626]/50 bg-[#261114] text-[#FCA5A5]'
                  }`}
                >
                  {usersFeedback.kind === 'ok' ? (
                    <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[#22C55E]" />
                  ) : (
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#EF4444]" />
                  )}
                  <div>{usersFeedback.text}</div>
                </div>
              )}

              {/* Add / Update User Form */}
              <form
                onSubmit={(e) => void handleAddOrUpdateUser(e)}
                className="rounded-md border border-[#1E2734] bg-[#0D1219] p-4 space-y-3"
              >
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-[#EEF2F6]">
                    <UserPlus className="h-3.5 w-3.5 text-[#38BDF8]" />
                    <span>Add or Update Allmon3 User</span>
                  </div>
                  <span className="font-mono text-[10px] text-[#64748B]">
                    {host.mode === 'live-debian'
                      ? hasAllmon3Passwd
                        ? 'Using allmon3-passwd'
                        : 'Using Argon2 writer'
                      : 'Workbench preview'}
                  </span>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div>
                    <label className="block text-[11px] text-[#94A3B8]">Username</label>
                    <input
                      type="text"
                      value={newUsername}
                      onChange={(e) =>
                        setNewUsername(e.target.value.replace(/[^a-zA-Z0-9._-]/g, '').slice(0, 32))
                      }
                      placeholder="admin"
                      autoComplete="off"
                      className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-2.5 py-1.5 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] text-[#94A3B8]">Password</label>
                    <div className="mt-1 flex items-center gap-1">
                      <input
                        type={showNewPassword ? 'text' : 'password'}
                        value={newPassword}
                        onChange={(e) => setNewPassword(e.target.value)}
                        placeholder="Min 4 chars"
                        autoComplete="new-password"
                        className="w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-2.5 py-1.5 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => setShowNewPassword((v) => !v)}
                        aria-label={showNewPassword ? 'Hide password' : 'Show password'}
                        className="rounded-md border border-[#222B38] bg-[#0B0F14] p-1.5 text-[#94A3B8] hover:text-[#EEF2F6] cursor-pointer"
                      >
                        {showNewPassword ? (
                          <EyeOff className="h-3.5 w-3.5" />
                        ) : (
                          <Eye className="h-3.5 w-3.5" />
                        )}
                      </button>
                    </div>
                  </div>

                  <div>
                    <label className="block text-[11px] text-[#94A3B8]">Confirm Password</label>
                    <input
                      type={showNewPassword ? 'text' : 'password'}
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder="Re-enter password"
                      autoComplete="new-password"
                      className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-2.5 py-1.5 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                    />
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2 pt-1">
                  <span className="text-[11px] text-[#64748B]">
                    Entering an existing username updates its password hash in place.
                  </span>
                  <button
                    type="submit"
                    disabled={savingUser || !newUsername.trim() || !newPassword}
                    className="inline-flex items-center gap-1.5 rounded-md bg-[#0284C7] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#0369A1] disabled:opacity-50 cursor-pointer"
                  >
                    <UserPlus className="h-3.5 w-3.5" />
                    <span>{savingUser ? 'Saving...' : 'Add / Update User'}</span>
                  </button>
                </div>
              </form>

              {/* Current Users Table */}
              <div className="space-y-2">
                <div className="text-xs font-medium text-[#CBD5E1]">
                  Configured Allmon3 Users ({usersList.length})
                </div>
                {usersList.length === 0 ? (
                  <div className="rounded-md border border-[#1E2734] bg-[#0B0F14] px-4 py-5 text-center text-xs text-[#64748B]">
                    No users found in <span className="font-mono">{usersFilePath}</span> yet. Add an
                    admin account above to sign into Allmon3.
                  </div>
                ) : (
                  <div className="divide-y divide-[#1A222E] rounded-md border border-[#1E2734] bg-[#0D1219]">
                    {usersList.map((u) => (
                      <div
                        key={u.username}
                        className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 text-xs"
                      >
                        <div className="flex items-center gap-2.5">
                          <span className="font-mono font-semibold text-[#EEF2F6]">
                            {u.username}
                          </span>
                          <span className="font-mono text-[10px] text-[#64748B]">
                            ({u.hashScheme})
                          </span>
                        </div>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              setNewUsername(u.username);
                              setNewPassword('');
                              setConfirmPassword('');
                              setUsersFeedback(null);
                            }}
                            className="rounded border border-[#222B38] bg-[#11161D] px-2 py-1 text-[11px] text-[#CBD5E1] hover:border-[#38BDF8] cursor-pointer"
                          >
                            Reset Password
                          </button>
                          {confirmDeleteUser === u.username ? (
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                disabled={deletingUser === u.username}
                                onClick={() => void handleDeleteUser(u.username)}
                                className="rounded bg-[#DC2626] px-2 py-1 text-[11px] font-medium text-white hover:bg-[#B91C1C] cursor-pointer"
                              >
                                {deletingUser === u.username ? 'Deleting...' : 'Confirm'}
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteUser(null)}
                                className="rounded border border-[#222B38] bg-[#0B0F14] px-2 py-1 text-[11px] text-[#94A3B8] cursor-pointer"
                              >
                                Cancel
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteUser(u.username)}
                              className="inline-flex items-center gap-1 rounded border border-[#222B38] bg-[#0B0F14] px-2 py-1 text-[11px] text-[#94A3B8] hover:border-[#EF4444] hover:text-[#FCA5A5] cursor-pointer"
                            >
                              <Trash2 className="h-3 w-3" />
                              <span>Delete</span>
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </section>
          )}
        </div>

        {/* Right: Live INI Preview */}
        <section className="lg:col-span-5 rounded-md border border-[#222B38] bg-[#11161D]">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#222B38] px-4 py-3">
            <div className="flex items-center gap-1">
              {(
                [
                  { id: 'allmon3', label: 'allmon3.ini' },
                  { id: 'web', label: 'web.ini' },
                  { id: 'menu', label: 'menu.ini' },
                ] as const
              ).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setPreviewTab(t.id)}
                  className={`inline-flex items-center gap-1.5 rounded px-2.5 py-1 font-mono text-xs cursor-pointer ${
                    previewTab === t.id
                      ? 'bg-[#17202D] text-[#38BDF8]'
                      : 'text-[#94A3B8] hover:text-[#EEF2F6]'
                  }`}
                >
                  <FileCode2 className="h-3.5 w-3.5" />
                  <span>{t.label}</span>
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => void handleCopy(previewTab)}
              className="inline-flex items-center gap-1.5 rounded border border-[#222B38] bg-[#0B0F14] px-2.5 py-1 text-[11px] font-medium text-[#CBD5E1] hover:border-[#38BDF8] cursor-pointer"
            >
              {copiedFile === previewTab ? (
                <>
                  <Check className="h-3 w-3 text-[#22C55E]" />
                  <span>Copied</span>
                </>
              ) : (
                <>
                  <Copy className="h-3 w-3" />
                  <span>Copy INI</span>
                </>
              )}
            </button>
          </div>
          <pre className="max-h-[680px] overflow-auto bg-[#0D1219] p-4 font-mono text-[11.5px] leading-relaxed text-[#CBD5E1]">
            <code>
              {previewTab === 'allmon3'
                ? previewAllmonIni
                : previewTab === 'web'
                ? previewWebIni
                : previewMenuIni}
            </code>
          </pre>
        </section>
      </div>
    </div>
  );
}
