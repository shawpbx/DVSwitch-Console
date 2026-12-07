import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  BookMarked,
  Check,
  Clock,
  Download,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  Save,
  Trash2,
  X,
} from 'lucide-react';
import { authFetch } from '../lib/auth';

type PrivateHostMode = 'YSF' | 'P25' | 'NXDN';

interface PrivateYsfHostEntry {
  id: string;
  name: string;
  description: string;
  address: string;
  port: number;
  count: string;
}

interface PrivateSimpleHostEntry {
  id: string;
  address: string;
  port: number;
  label?: string;
}

interface HostSyncItemSummary {
  mode: 'DMR' | 'YSF' | 'P25' | 'NXDN';
  fileName: string;
  source: string;
  updatedAt: string;
  count: number;
  privateCount: number;
  livePath: string;
  writtenToHost: boolean;
  writtenPaths: string[];
}

interface HostSyncStatus {
  intervalHours: number;
  lastSyncAt: string | null;
  nextSyncAt: string | null;
  lastTrigger: 'scheduled' | 'manual' | 'startup' | null;
  results: HostSyncItemSummary[];
}

interface PrivateHostsApiResponse {
  ysf: PrivateYsfHostEntry[];
  p25: PrivateSimpleHostEntry[];
  nxdn: PrivateSimpleHostEntry[];
  paths?: Record<PrivateHostMode, string>;
  syncStatus?: HostSyncStatus;
}

interface PrivateHostsViewProps {
  onNotice?: (message: string) => void;
}

interface EditorState {
  mode: PrivateHostMode;
  editingOriginalId: string | null;
  id: string;
  name: string;
  description: string;
  address: string;
  port: string;
  count: string;
  label: string;
}

function formatTimestamp(iso: string | null | undefined): string {
  if (!iso) return 'Not yet synced';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export function PrivateHostsView({ onNotice }: PrivateHostsViewProps) {
  const [ysfHosts, setYsfHosts] = useState<PrivateYsfHostEntry[]>([]);
  const [p25Hosts, setP25Hosts] = useState<PrivateSimpleHostEntry[]>([]);
  const [nxdnHosts, setNxdnHosts] = useState<PrivateSimpleHostEntry[]>([]);
  const [paths, setPaths] = useState<Record<PrivateHostMode, string>>({
    YSF: 'data/private-ysfhosts.json',
    P25: 'data/private-p25hosts.json',
    NXDN: 'data/private-nxdnhosts.json',
  });
  const [syncStatus, setSyncStatus] = useState<HostSyncStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [syncingAll, setSyncingAll] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [editor, setEditor] = useState<EditorState | null>(null);
  const [savingEntry, setSavingEntry] = useState(false);
  const [editorError, setEditorError] = useState<string | null>(null);
  const [confirmDeleteKey, setConfirmDeleteKey] = useState<string | null>(null);
  const [deletingKey, setDeletingKey] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await authFetch('/api/private-hosts');
      const data = (await res.json().catch(() => ({}))) as Partial<PrivateHostsApiResponse> & {
        error?: string;
      };
      if (!res.ok) {
        throw new Error(data.error || `Failed to load private hosts (HTTP ${res.status}).`);
      }
      setYsfHosts(Array.isArray(data.ysf) ? data.ysf : []);
      setP25Hosts(Array.isArray(data.p25) ? data.p25 : []);
      setNxdnHosts(Array.isArray(data.nxdn) ? data.nxdn : []);
      if (data.paths) setPaths(data.paths);
      if (data.syncStatus) setSyncStatus(data.syncStatus);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load private hosts.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleSyncAllPublicHosts = async () => {
    setSyncingAll(true);
    setError(null);
    try {
      const res = await authFetch('/api/hosts/sync-all', { method: 'POST' });
      const data = (await res.json().catch(() => ({}))) as {
        syncStatus?: HostSyncStatus;
        error?: string;
      };
      if (!res.ok) {
        throw new Error(data.error || `Host file sync failed (HTTP ${res.status}).`);
      }
      if (data.syncStatus) {
        setSyncStatus(data.syncStatus);
      }
      onNotice?.('Downloaded public host files and merged all private host entries.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to sync public host files.');
    } finally {
      setSyncingAll(false);
    }
  };

  const openAddModal = (mode: PrivateHostMode) => {
    setEditorError(null);
    setEditor({
      mode,
      editingOriginalId: null,
      id: mode === 'YSF' ? '95100' : mode === 'P25' ? '10100' : '65100',
      name: '',
      description: '',
      address: '',
      port: mode === 'YSF' ? '42000' : mode === 'P25' ? '41000' : '41400',
      count: '001',
      label: '',
    });
  };

  const openEditYsf = (entry: PrivateYsfHostEntry) => {
    setEditorError(null);
    setEditor({
      mode: 'YSF',
      editingOriginalId: entry.id,
      id: entry.id,
      name: entry.name,
      description: entry.description,
      address: entry.address,
      port: String(entry.port),
      count: entry.count || '001',
      label: '',
    });
  };

  const openEditSimple = (mode: 'P25' | 'NXDN', entry: PrivateSimpleHostEntry) => {
    setEditorError(null);
    setEditor({
      mode,
      editingOriginalId: entry.id,
      id: entry.id,
      name: '',
      description: '',
      address: entry.address,
      port: String(entry.port),
      count: '001',
      label: entry.label ?? '',
    });
  };

  const handleSaveEntry = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editor) return;
    setSavingEntry(true);
    setEditorError(null);

    try {
      const origId = editor.editingOriginalId;
      const isEdit = origId !== null;
      const endpoint =
        origId !== null
          ? `/api/private-hosts/${editor.mode.toLowerCase()}/${encodeURIComponent(origId)}`
          : `/api/private-hosts/${editor.mode.toLowerCase()}`;
      const body =
        editor.mode === 'YSF'
          ? {
              id: editor.id.trim(),
              name: editor.name.trim(),
              description: editor.description.trim(),
              address: editor.address.trim(),
              port: Number(editor.port),
              count: editor.count.trim() || '001',
            }
          : {
              id: editor.id.trim(),
              address: editor.address.trim(),
              port: Number(editor.port),
              label: editor.label.trim(),
            };

      const res = await authFetch(endpoint, {
        method: isEdit ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = (await res.json().catch(() => ({}))) as {
        entries?: PrivateYsfHostEntry[] | PrivateSimpleHostEntry[];
        error?: string;
      };
      if (!res.ok) {
        throw new Error(data.error || `Save failed (HTTP ${res.status}).`);
      }
      if (editor.mode === 'YSF' && Array.isArray(data.entries)) {
        setYsfHosts(data.entries as PrivateYsfHostEntry[]);
      } else if (editor.mode === 'P25' && Array.isArray(data.entries)) {
        setP25Hosts(data.entries as PrivateSimpleHostEntry[]);
      } else if (editor.mode === 'NXDN' && Array.isArray(data.entries)) {
        setNxdnHosts(data.entries as PrivateSimpleHostEntry[]);
      }
      onNotice?.(
        `${isEdit ? 'Updated' : 'Added'} Private ${editor.mode}Host ${editor.id.trim()} and merged ${editor.mode}Hosts.txt.`
      );
      setEditor(null);
    } catch (err) {
      setEditorError(err instanceof Error ? err.message : 'Unable to save private host entry.');
    } finally {
      setSavingEntry(false);
    }
  };

  const handleDeleteEntry = async (mode: PrivateHostMode, id: string) => {
    const key = `${mode}:${id}`;
    setDeletingKey(key);
    setError(null);
    try {
      const res = await authFetch(
        `/api/private-hosts/${mode.toLowerCase()}/${encodeURIComponent(id)}`,
        { method: 'DELETE' }
      );
      const data = (await res.json().catch(() => ({}))) as {
        entries?: PrivateYsfHostEntry[] | PrivateSimpleHostEntry[];
        error?: string;
      };
      if (!res.ok) {
        throw new Error(data.error || `Delete failed (HTTP ${res.status}).`);
      }
      if (mode === 'YSF' && Array.isArray(data.entries)) {
        setYsfHosts(data.entries as PrivateYsfHostEntry[]);
      } else if (mode === 'P25' && Array.isArray(data.entries)) {
        setP25Hosts(data.entries as PrivateSimpleHostEntry[]);
      } else if (mode === 'NXDN' && Array.isArray(data.entries)) {
        setNxdnHosts(data.entries as PrivateSimpleHostEntry[]);
      }
      setConfirmDeleteKey(null);
      onNotice?.(`Deleted Private ${mode}Host ${id} and re-merged ${mode}Hosts.txt.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete private host entry.');
    } finally {
      setDeletingKey(null);
    }
  };

  const totalPrivateCount = ysfHosts.length + p25Hosts.length + nxdnHosts.length;

  return (
    <div className="space-y-6">
      {/* Header & Automated 12-Hour Public Host Sync Banner */}
      <section className="rounded-md border border-[#222B38] bg-[#11161D]">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#222B38] px-5 py-4">
          <div className="flex items-start gap-3">
            <BookMarked className="mt-0.5 h-5 w-5 text-[#38BDF8] shrink-0" />
            <div>
              <h2 className="text-base font-semibold text-[#EEF2F6]">
                Private Host Lists &amp; 12-Hour Public Host Sync
              </h2>
              <p className="mt-0.5 text-xs text-[#94A3B8]">
                Manage persistent private reflectors for YSF, P25, and NXDN. Entries are stored in
                dedicated JSON files, take precedence over colliding public IDs, appear with an{' '}
                <span className="font-mono font-semibold text-[#F59E0B]">*</span> indicator in all
                reflector search selectors, and stay intact across every 12-hour public host update.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={loading}
              onClick={() => void loadData()}
              className="inline-flex items-center gap-1.5 rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 text-xs font-medium text-[#CBD5E1] hover:border-[#38BDF8] hover:text-[#EEF2F6] disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Reload</span>
            </button>
            <button
              type="button"
              disabled={syncingAll}
              onClick={() => void handleSyncAllPublicHosts()}
              className="inline-flex items-center gap-1.5 rounded-md bg-[#0284C7] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#0369A1] disabled:opacity-50 cursor-pointer"
            >
              {syncingAll ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Download className="h-3.5 w-3.5" />
              )}
              <span>{syncingAll ? 'Syncing & Merging...' : 'Update All Host Files'}</span>
            </button>
          </div>
        </div>

        {/* 12-Hour Scheduler Status Strip */}
        <div className="grid grid-cols-1 gap-3 border-b border-[#222B38] bg-[#0D131B] px-5 py-3.5 sm:grid-cols-4">
          <div>
            <div className="text-[11px] uppercase tracking-wider text-[#64748B]">Auto-Sync Schedule</div>
            <div className="mt-1 flex items-center gap-1.5 font-mono text-xs text-[#22C55E]">
              <Clock className="h-3.5 w-3.5 shrink-0" />
              <span>Every {syncStatus?.intervalHours ?? 12} hours</span>
            </div>
          </div>
          <div>
            <div className="text-[11px] uppercase tracking-wider text-[#64748B]">Last Public Sync</div>
            <div className="mt-1 font-mono text-xs text-[#EEF2F6]">
              {formatTimestamp(syncStatus?.lastSyncAt)}
              {syncStatus?.lastTrigger && (
                <span className="ml-1.5 text-[10px] text-[#94A3B8]">
                  ({syncStatus.lastTrigger})
                </span>
              )}
            </div>
          </div>
          <div>
            <div className="text-[11px] uppercase tracking-wider text-[#64748B]">Next Scheduled Sync</div>
            <div className="mt-1 font-mono text-xs text-[#CBD5E1]">
              {formatTimestamp(syncStatus?.nextSyncAt)}
            </div>
          </div>
          <div>
            <div className="text-[11px] uppercase tracking-wider text-[#64748B]">Saved Private Entries</div>
            <div className="mt-1 font-mono text-xs text-[#F59E0B]">
              * {totalPrivateCount} total ({ysfHosts.length} YSF · {p25Hosts.length} P25 · {nxdnHosts.length} NXDN)
            </div>
          </div>
        </div>

        {syncStatus?.results && syncStatus.results.length > 0 && (
          <div className="grid grid-cols-1 gap-2.5 px-5 py-3 sm:grid-cols-2 lg:grid-cols-4">
            {syncStatus.results.map((item) => (
              <div
                key={item.mode}
                className="rounded border border-[#1E2734] bg-[#0B0F14] px-3 py-2 text-[11px]"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono font-semibold text-[#38BDF8]">{item.fileName}</span>
                  <span className="font-mono text-[#22C55E] tabular-nums">
                    {item.count.toLocaleString()} hosts
                  </span>
                </div>
                <div className="mt-1 flex items-center justify-between gap-2 text-[#94A3B8]">
                  <span className="truncate">{item.source}</span>
                  {item.privateCount > 0 && (
                    <span className="font-mono text-[#F59E0B] shrink-0">
                      * {item.privateCount} private
                    </span>
                  )}
                </div>
                <div className="mt-0.5 truncate font-mono text-[10px] text-[#64748B]">
                  {item.writtenToHost ? `Merged → ${item.livePath}` : 'Staged in host-cache'}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {error && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-md border border-[#DC2626]/50 bg-[#261114] px-4 py-3 text-xs text-[#FCA5A5]"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#EF4444]" />
          <span>{error}</span>
        </div>
      )}

      {/* Section 1: Private YSFHosts */}
      <section className="rounded-md border border-[#222B38] bg-[#11161D]">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#222B38] px-5 py-3.5">
          <div>
            <div className="flex items-center gap-2">
              <h3 className="text-sm font-semibold text-[#EEF2F6]">
                Private YSFHosts ({ysfHosts.length})
              </h3>
              <span className="font-mono text-[11px] text-[#64748B]">{paths.YSF}</span>
            </div>
            <p className="mt-0.5 text-xs text-[#94A3B8]">
              5-digit Reflector ID, Name, Description, Hostname/IP, Port, and Active Count/Status merged into{' '}
              <span className="font-mono text-[#CBD5E1]">/var/lib/mmdvm/YSFHosts.txt</span>.
            </p>
          </div>
          <button
            type="button"
            onClick={() => openAddModal('YSF')}
            className="inline-flex items-center gap-1.5 rounded-md border border-[#38BDF8]/50 bg-[#0C2438] px-3 py-1.5 text-xs font-medium text-[#7DD3FC] hover:border-[#38BDF8] hover:text-white cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>Add Private YSFHost</span>
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-[#1E2734] bg-[#0D131B] text-[11px] uppercase tracking-wider text-[#64748B]">
                <th className="px-4 py-2.5 font-medium">Reflector ID</th>
                <th className="px-4 py-2.5 font-medium">Name</th>
                <th className="px-4 py-2.5 font-medium">Description</th>
                <th className="px-4 py-2.5 font-medium">Hostname / IP</th>
                <th className="px-4 py-2.5 font-medium">Port</th>
                <th className="px-4 py-2.5 font-medium">Count / Status</th>
                <th className="px-4 py-2.5 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1A222E]">
              {ysfHosts.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-6 text-center text-xs text-[#64748B]">
                    No Private YSFHost entries yet. Click &ldquo;Add Private YSFHost&rdquo; to add a custom YSF reflector.
                  </td>
                </tr>
              ) : (
                ysfHosts.map((entry) => {
                  const delKey = `YSF:${entry.id}`;
                  const isConfirming = confirmDeleteKey === delKey;
                  const isDeleting = deletingKey === delKey;
                  return (
                    <tr key={entry.id} className="hover:bg-[#141B25]/70">
                      <td className="px-4 py-2.5 font-mono font-semibold text-[#F59E0B] tabular-nums whitespace-nowrap">
                        * {entry.id}
                      </td>
                      <td className="px-4 py-2.5 font-mono text-[#EEF2F6] whitespace-nowrap">
                        {entry.name}
                      </td>
                      <td className="px-4 py-2.5 text-[#CBD5E1]">{entry.description}</td>
                      <td className="px-4 py-2.5 font-mono text-[#38BDF8] whitespace-nowrap">
                        {entry.address}
                      </td>
                      <td className="px-4 py-2.5 font-mono text-[#CBD5E1] tabular-nums">
                        {entry.port}
                      </td>
                      <td className="px-4 py-2.5 font-mono text-[#94A3B8] tabular-nums">
                        {entry.count}
                      </td>
                      <td className="px-4 py-2.5 text-right whitespace-nowrap">
                        {isConfirming ? (
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={isDeleting}
                              onClick={() => void handleDeleteEntry('YSF', entry.id)}
                              className="inline-flex items-center gap-1 rounded border border-[#EF4444]/60 bg-[#261114] px-2 py-1 text-[11px] font-medium text-[#FCA5A5] hover:bg-[#3B171C] cursor-pointer"
                            >
                              {isDeleting ? <Loader2 className="h-3 w-3 animate-spin" /> : <Check className="h-3 w-3" />}
                              <span>Confirm</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteKey(null)}
                              className="rounded border border-[#222B38] bg-[#0B0F14] px-2 py-1 text-[11px] text-[#94A3B8] hover:text-[#EEF2F6] cursor-pointer"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => openEditYsf(entry)}
                              className="inline-flex items-center gap-1 rounded border border-[#222B38] bg-[#0B0F14] px-2 py-1 text-[11px] text-[#CBD5E1] hover:border-[#38BDF8] hover:text-[#EEF2F6] cursor-pointer"
                            >
                              <Pencil className="h-3 w-3" />
                              <span>Edit</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteKey(delKey)}
                              className="inline-flex items-center gap-1 rounded border border-[#222B38] bg-[#0B0F14] px-2 py-1 text-[11px] text-[#FCA5A5] hover:border-[#EF4444]/60 hover:bg-[#261114] cursor-pointer"
                            >
                              <Trash2 className="h-3 w-3" />
                              <span>Delete</span>
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Section 2: Private P25Hosts */}
      <section className="rounded-md border border-[#222B38] bg-[#11161D]">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#222B38] px-5 py-3.5">
          <div>
            <div className="flex items-center gap-2">
              <h3 className="text-sm font-semibold text-[#EEF2F6]">
                Private P25Hosts ({p25Hosts.length})
              </h3>
              <span className="font-mono text-[11px] text-[#64748B]">{paths.P25}</span>
            </div>
            <p className="mt-0.5 text-xs text-[#94A3B8]">
              Talkgroup / Reflector ID, Hostname/IP, and Port merged into{' '}
              <span className="font-mono text-[#CBD5E1]">/var/lib/mmdvm/P25Hosts.txt</span> &amp;{' '}
              <span className="font-mono text-[#CBD5E1]">private_P25Hosts.txt</span>.
            </p>
          </div>
          <button
            type="button"
            onClick={() => openAddModal('P25')}
            className="inline-flex items-center gap-1.5 rounded-md border border-[#38BDF8]/50 bg-[#0C2438] px-3 py-1.5 text-xs font-medium text-[#7DD3FC] hover:border-[#38BDF8] hover:text-white cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>Add Private P25Host</span>
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-[#1E2734] bg-[#0D131B] text-[11px] uppercase tracking-wider text-[#64748B]">
                <th className="px-4 py-2.5 font-medium">Talkgroup / Reflector ID</th>
                <th className="px-4 py-2.5 font-medium">Hostname / IP</th>
                <th className="px-4 py-2.5 font-medium">Port</th>
                <th className="px-4 py-2.5 font-medium">Label (Optional)</th>
                <th className="px-4 py-2.5 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1A222E]">
              {p25Hosts.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-6 text-center text-xs text-[#64748B]">
                    No Private P25Host entries yet. Click &ldquo;Add Private P25Host&rdquo; to add a custom P25 reflector.
                  </td>
                </tr>
              ) : (
                p25Hosts.map((entry) => {
                  const delKey = `P25:${entry.id}`;
                  const isConfirming = confirmDeleteKey === delKey;
                  const isDeleting = deletingKey === delKey;
                  return (
                    <tr key={entry.id} className="hover:bg-[#141B25]/70">
                      <td className="px-4 py-2.5 font-mono font-semibold text-[#F59E0B] tabular-nums whitespace-nowrap">
                        * {entry.id}
                      </td>
                      <td className="px-4 py-2.5 font-mono text-[#38BDF8] whitespace-nowrap">
                        {entry.address}
                      </td>
                      <td className="px-4 py-2.5 font-mono text-[#CBD5E1] tabular-nums">
                        {entry.port}
                      </td>
                      <td className="px-4 py-2.5 text-[#CBD5E1]">
                        {entry.label || <span className="text-[#64748B]">—</span>}
                      </td>
                      <td className="px-4 py-2.5 text-right whitespace-nowrap">
                        {isConfirming ? (
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={isDeleting}
                              onClick={() => void handleDeleteEntry('P25', entry.id)}
                              className="inline-flex items-center gap-1 rounded border border-[#EF4444]/60 bg-[#261114] px-2 py-1 text-[11px] font-medium text-[#FCA5A5] hover:bg-[#3B171C] cursor-pointer"
                            >
                              {isDeleting ? <Loader2 className="h-3 w-3 animate-spin" /> : <Check className="h-3 w-3" />}
                              <span>Confirm</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteKey(null)}
                              className="rounded border border-[#222B38] bg-[#0B0F14] px-2 py-1 text-[11px] text-[#94A3B8] hover:text-[#EEF2F6] cursor-pointer"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => openEditSimple('P25', entry)}
                              className="inline-flex items-center gap-1 rounded border border-[#222B38] bg-[#0B0F14] px-2 py-1 text-[11px] text-[#CBD5E1] hover:border-[#38BDF8] hover:text-[#EEF2F6] cursor-pointer"
                            >
                              <Pencil className="h-3 w-3" />
                              <span>Edit</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteKey(delKey)}
                              className="inline-flex items-center gap-1 rounded border border-[#222B38] bg-[#0B0F14] px-2 py-1 text-[11px] text-[#FCA5A5] hover:border-[#EF4444]/60 hover:bg-[#261114] cursor-pointer"
                            >
                              <Trash2 className="h-3 w-3" />
                              <span>Delete</span>
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Section 3: Private NXDNHosts */}
      <section className="rounded-md border border-[#222B38] bg-[#11161D]">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#222B38] px-5 py-3.5">
          <div>
            <div className="flex items-center gap-2">
              <h3 className="text-sm font-semibold text-[#EEF2F6]">
                Private NXDNHosts ({nxdnHosts.length})
              </h3>
              <span className="font-mono text-[11px] text-[#64748B]">{paths.NXDN}</span>
            </div>
            <p className="mt-0.5 text-xs text-[#94A3B8]">
              Talkgroup / Reflector ID, Hostname/IP, and Port merged into{' '}
              <span className="font-mono text-[#CBD5E1]">/var/lib/mmdvm/NXDNHosts.txt</span> &amp;{' '}
              <span className="font-mono text-[#CBD5E1]">private_NXDNHosts.txt</span>.
            </p>
          </div>
          <button
            type="button"
            onClick={() => openAddModal('NXDN')}
            className="inline-flex items-center gap-1.5 rounded-md border border-[#38BDF8]/50 bg-[#0C2438] px-3 py-1.5 text-xs font-medium text-[#7DD3FC] hover:border-[#38BDF8] hover:text-white cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>Add Private NXDNHost</span>
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-[#1E2734] bg-[#0D131B] text-[11px] uppercase tracking-wider text-[#64748B]">
                <th className="px-4 py-2.5 font-medium">Talkgroup / Reflector ID</th>
                <th className="px-4 py-2.5 font-medium">Hostname / IP</th>
                <th className="px-4 py-2.5 font-medium">Port</th>
                <th className="px-4 py-2.5 font-medium">Label (Optional)</th>
                <th className="px-4 py-2.5 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1A222E]">
              {nxdnHosts.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-6 text-center text-xs text-[#64748B]">
                    No Private NXDNHost entries yet. Click &ldquo;Add Private NXDNHost&rdquo; to add a custom NXDN reflector.
                  </td>
                </tr>
              ) : (
                nxdnHosts.map((entry) => {
                  const delKey = `NXDN:${entry.id}`;
                  const isConfirming = confirmDeleteKey === delKey;
                  const isDeleting = deletingKey === delKey;
                  return (
                    <tr key={entry.id} className="hover:bg-[#141B25]/70">
                      <td className="px-4 py-2.5 font-mono font-semibold text-[#F59E0B] tabular-nums whitespace-nowrap">
                        * {entry.id}
                      </td>
                      <td className="px-4 py-2.5 font-mono text-[#38BDF8] whitespace-nowrap">
                        {entry.address}
                      </td>
                      <td className="px-4 py-2.5 font-mono text-[#CBD5E1] tabular-nums">
                        {entry.port}
                      </td>
                      <td className="px-4 py-2.5 text-[#CBD5E1]">
                        {entry.label || <span className="text-[#64748B]">—</span>}
                      </td>
                      <td className="px-4 py-2.5 text-right whitespace-nowrap">
                        {isConfirming ? (
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={isDeleting}
                              onClick={() => void handleDeleteEntry('NXDN', entry.id)}
                              className="inline-flex items-center gap-1 rounded border border-[#EF4444]/60 bg-[#261114] px-2 py-1 text-[11px] font-medium text-[#FCA5A5] hover:bg-[#3B171C] cursor-pointer"
                            >
                              {isDeleting ? <Loader2 className="h-3 w-3 animate-spin" /> : <Check className="h-3 w-3" />}
                              <span>Confirm</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteKey(null)}
                              className="rounded border border-[#222B38] bg-[#0B0F14] px-2 py-1 text-[11px] text-[#94A3B8] hover:text-[#EEF2F6] cursor-pointer"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => openEditSimple('NXDN', entry)}
                              className="inline-flex items-center gap-1 rounded border border-[#222B38] bg-[#0B0F14] px-2 py-1 text-[11px] text-[#CBD5E1] hover:border-[#38BDF8] hover:text-[#EEF2F6] cursor-pointer"
                            >
                              <Pencil className="h-3 w-3" />
                              <span>Edit</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteKey(delKey)}
                              className="inline-flex items-center gap-1 rounded border border-[#222B38] bg-[#0B0F14] px-2 py-1 text-[11px] text-[#FCA5A5] hover:border-[#EF4444]/60 hover:bg-[#261114] cursor-pointer"
                            >
                              <Trash2 className="h-3 w-3" />
                              <span>Delete</span>
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Add / Edit Modal */}
      {editor && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div className="w-full max-w-lg rounded-md border border-[#222B38] bg-[#11161D] shadow-2xl">
            <div className="flex items-center justify-between border-b border-[#222B38] px-5 py-3.5">
              <h3 className="text-sm font-semibold text-[#EEF2F6]">
                {editor.editingOriginalId ? 'Edit' : 'Add'} Private {editor.mode}Host Entry
              </h3>
              <button
                type="button"
                disabled={savingEntry}
                onClick={() => setEditor(null)}
                className="text-[#94A3B8] hover:text-[#EEF2F6] cursor-pointer"
                aria-label="Close modal"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={(e) => void handleSaveEntry(e)} className="space-y-4 p-5">
              {editorError && (
                <div
                  role="alert"
                  className="rounded border border-[#DC2626]/50 bg-[#261114] px-3 py-2 text-xs text-[#FCA5A5]"
                >
                  {editorError}
                </div>
              )}

              {editor.mode === 'YSF' ? (
                <>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label className="block text-xs text-[#94A3B8]">
                        Reflector ID (5-digit)
                      </label>
                      <input
                        type="text"
                        required
                        maxLength={5}
                        value={editor.id}
                        onChange={(e) =>
                          setEditor({ ...editor, id: e.target.value.replace(/\D/g, '').slice(0, 5) })
                        }
                        placeholder="95100"
                        className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-[#94A3B8]">
                        Active Count / Status
                      </label>
                      <input
                        type="text"
                        value={editor.count}
                        onChange={(e) => setEditor({ ...editor, count: e.target.value.slice(0, 12) })}
                        placeholder="001"
                        className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs text-[#94A3B8]">Reflector Name</label>
                    <input
                      type="text"
                      required
                      maxLength={24}
                      value={editor.name}
                      onChange={(e) => setEditor({ ...editor, name: e.target.value })}
                      placeholder="My-Private-YSF"
                      className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                    />
                  </div>

                  <div>
                    <label className="block text-xs text-[#94A3B8]">Description</label>
                    <input
                      type="text"
                      maxLength={64}
                      value={editor.description}
                      onChange={(e) => setEditor({ ...editor, description: e.target.value })}
                      placeholder="Private Club YSF Reflector"
                      className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                    />
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <div className="sm:col-span-2">
                      <label className="block text-xs text-[#94A3B8]">Hostname / IP</label>
                      <input
                        type="text"
                        required
                        value={editor.address}
                        onChange={(e) => setEditor({ ...editor, address: e.target.value })}
                        placeholder="ysf.example.net or 192.168.1.50"
                        className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-[#94A3B8]">Port</label>
                      <input
                        type="number"
                        required
                        min={1}
                        max={65535}
                        value={editor.port}
                        onChange={(e) => setEditor({ ...editor, port: e.target.value })}
                        placeholder="42000"
                        className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                      />
                    </div>
                  </div>
                </>
              ) : (
                <>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label className="block text-xs text-[#94A3B8]">
                        Talkgroup / Reflector ID
                      </label>
                      <input
                        type="text"
                        required
                        maxLength={7}
                        value={editor.id}
                        onChange={(e) =>
                          setEditor({ ...editor, id: e.target.value.replace(/\D/g, '').slice(0, 7) })
                        }
                        placeholder={editor.mode === 'P25' ? '10100' : '65100'}
                        className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-[#94A3B8]">Port</label>
                      <input
                        type="number"
                        required
                        min={1}
                        max={65535}
                        value={editor.port}
                        onChange={(e) => setEditor({ ...editor, port: e.target.value })}
                        placeholder={editor.mode === 'P25' ? '41000' : '41400'}
                        className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs text-[#94A3B8]">Hostname / IP</label>
                    <input
                      type="text"
                      required
                      value={editor.address}
                      onChange={(e) => setEditor({ ...editor, address: e.target.value })}
                      placeholder={
                        editor.mode === 'P25'
                          ? 'p25.example.net or 127.0.0.1'
                          : 'nxdn.example.net or 127.0.0.1'
                      }
                      className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                    />
                  </div>

                  <div>
                    <label className="block text-xs text-[#94A3B8]">Label / Notes (Optional)</label>
                    <input
                      type="text"
                      maxLength={48}
                      value={editor.label}
                      onChange={(e) => setEditor({ ...editor, label: e.target.value })}
                      placeholder={`My Private ${editor.mode} Reflector`}
                      className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                    />
                  </div>
                </>
              )}

              <div className="flex items-center justify-end gap-2 border-t border-[#222B38] pt-3">
                <button
                  type="button"
                  disabled={savingEntry}
                  onClick={() => setEditor(null)}
                  className="rounded-md border border-[#222B38] bg-[#0B0F14] px-3.5 py-2 text-xs font-medium text-[#CBD5E1] hover:border-[#334155] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingEntry}
                  className="inline-flex items-center gap-1.5 rounded-md bg-[#0284C7] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#0369A1] disabled:opacity-50 cursor-pointer"
                >
                  {savingEntry ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Save className="h-3.5 w-3.5" />
                  )}
                  <span>{savingEntry ? 'Saving...' : 'Save & Merge'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
