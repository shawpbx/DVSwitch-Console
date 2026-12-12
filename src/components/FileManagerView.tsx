import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  ArrowUp,
  ChevronRight,
  Download,
  File,
  FileCode2,
  FileText,
  Folder,
  FolderArchive,
  FolderOpen,
  HardDrive,
  Link2,
  Loader2,
  Lock,
  RefreshCw,
  Search,
  ShieldCheck,
} from 'lucide-react';
import { authFetch } from '../lib/auth';

interface ApprovedRootInfo {
  id: string;
  label: string;
  description: string;
  path: string;
  exists: boolean;
  readable: boolean;
}

interface FileBrowserBreadcrumb {
  label: string;
  path: string;
}

interface FileBrowserEntry {
  name: string;
  path: string;
  type: 'directory' | 'file';
  isSymlink: boolean;
  size: number | null;
  modifiedAt: string;
  permissions: string;
  restricted: boolean;
  restrictedReason?: string;
}

interface FileListResponse {
  root: ApprovedRootInfo;
  currentPath: string;
  parentPath: string | null;
  breadcrumbs: FileBrowserBreadcrumb[];
  entries: FileBrowserEntry[];
  totalCount: number;
  truncated: boolean;
}

interface FileManagerViewProps {
  initialPath?: string | null;
  onNotice?: (message: string) => void;
}

function formatBytes(bytes: number | null): string {
  if (bytes === null || !Number.isFinite(bytes)) return '—';
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let val = bytes / 1024;
  let unitIdx = 0;
  while (val >= 1024 && unitIdx < units.length - 1) {
    val /= 1024;
    unitIdx += 1;
  }
  return `${val >= 100 ? val.toFixed(0) : val >= 10 ? val.toFixed(1) : val.toFixed(2)} ${units[unitIdx]}`;
}

function formatTimestamp(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime()) || date.getTime() === 0) return '—';
  return date.toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function getFileIcon(name: string) {
  const lower = name.toLowerCase();
  if (
    lower.endsWith('.ini') ||
    lower.endsWith('.conf') ||
    lower.endsWith('.json') ||
    lower.endsWith('.yaml') ||
    lower.endsWith('.yml') ||
    lower.endsWith('.service') ||
    lower.endsWith('.sh') ||
    lower.endsWith('.py') ||
    lower.endsWith('.ts')
  ) {
    return FileCode2;
  }
  if (lower.endsWith('.log') || lower.endsWith('.txt') || lower.endsWith('.md') || lower.endsWith('.dat')) {
    return FileText;
  }
  if (lower.endsWith('.zip') || lower.endsWith('.gz') || lower.endsWith('.tar') || lower.endsWith('.tgz')) {
    return Archive;
  }
  return File;
}

function extractFilenameFromHeader(disposition: string | null, fallback: string): string {
  if (!disposition) return fallback;
  const match = disposition.match(/filename="([^"]+)"/i);
  if (match && match[1]) return match[1];
  return fallback;
}

export function FileManagerView({ initialPath, onNotice }: FileManagerViewProps) {
  const [roots, setRoots] = useState<ApprovedRootInfo[]>([]);
  const [isLiveMode, setIsLiveMode] = useState(false);
  const [listing, setListing] = useState<FileListResponse | null>(null);
  const [currentPath, setCurrentPath] = useState<string>('');
  const [loadingRoots, setLoadingRoots] = useState(true);
  const [loadingDir, setLoadingDir] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [downloadingKey, setDownloadingKey] = useState<string | null>(null);

  const loadDirectory = useCallback(async (targetPath: string) => {
    setLoadingDir(true);
    setError(null);
    try {
      const res = await authFetch(`/api/files/list?path=${encodeURIComponent(targetPath)}`);
      const data = (await res.json().catch(() => ({}))) as Partial<FileListResponse> & {
        error?: string;
      };
      if (!res.ok) {
        throw new Error(data.error ?? `HTTP ${res.status}`);
      }
      setListing(data as FileListResponse);
      setCurrentPath(data.currentPath ?? targetPath);
      setSearchQuery('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to list directory contents.');
    } finally {
      setLoadingDir(false);
    }
  }, []);

  const loadRoots = useCallback(async () => {
    setLoadingRoots(true);
    setError(null);
    try {
      const res = await authFetch('/api/files/roots');
      const data = (await res.json().catch(() => ({}))) as {
        roots?: ApprovedRootInfo[];
        defaultPath?: string;
        isLiveMode?: boolean;
        error?: string;
      };
      if (!res.ok) {
        throw new Error(data.error ?? `HTTP ${res.status}`);
      }
      const fetchedRoots = data.roots ?? [];
      setRoots(fetchedRoots);
      setIsLiveMode(Boolean(data.isLiveMode));
      const targetPath = initialPath?.trim() || '';
      if (targetPath) {
        await loadDirectory(targetPath);
      } else {
        const initialRoot =
          fetchedRoots.find((r) => r.path === data.defaultPath && r.exists && r.readable) ??
          fetchedRoots.find((r) => r.exists && r.readable);
        if (initialRoot) {
          await loadDirectory(initialRoot.path);
        } else {
          setListing(null);
          setCurrentPath('');
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load approved server directories.');
    } finally {
      setLoadingRoots(false);
    }
  }, [initialPath, loadDirectory]);

  useEffect(() => {
    void loadRoots();
  }, [loadRoots]);

  const triggerDownload = async (
    url: string,
    fallbackName: string,
    busyKey: string,
    successLabel: string
  ) => {
    setDownloadingKey(busyKey);
    setError(null);
    try {
      const res = await authFetch(url);
      if (!res.ok) {
        const errPayload = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(errPayload.error ?? `Download failed (HTTP ${res.status})`);
      }
      const blob = await res.blob();
      const fileName = extractFilenameFromHeader(
        res.headers.get('Content-Disposition'),
        fallbackName
      );
      const objectUrl = URL.createObjectURL(blob);
      try {
        const anchor = document.createElement('a');
        anchor.href = objectUrl;
        anchor.download = fileName;
        document.body.appendChild(anchor);
        anchor.click();
        anchor.remove();
      } finally {
        window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1500);
      }
      onNotice?.(`Downloaded ${successLabel} (${fileName})`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Download failed.');
    } finally {
      setDownloadingKey(null);
    }
  };

  const handleDownloadFile = (entry: FileBrowserEntry) => {
    const url = `/api/files/download?path=${encodeURIComponent(entry.path)}`;
    void triggerDownload(url, entry.name, `file:${entry.path}`, entry.name);
  };

  const handleDownloadFolder = (folderPath: string, folderLabel: string, format: 'zip' | 'tar.gz') => {
    const cleanStem = folderLabel.replace(/[^A-Za-z0-9._-]+/g, '_') || 'folder';
    const fallbackName = `${cleanStem}.${format}`;
    const url = `/api/files/download-folder?path=${encodeURIComponent(folderPath)}&format=${encodeURIComponent(format)}`;
    void triggerDownload(url, fallbackName, `folder:${format}:${folderPath}`, folderLabel);
  };

  const filteredEntries = useMemo(() => {
    const entries = listing?.entries ?? [];
    const q = searchQuery.trim().toLowerCase();
    if (!q) return entries;
    return entries.filter((item) => item.name.toLowerCase().includes(q));
  }, [listing?.entries, searchQuery]);

  const folderStats = useMemo(() => {
    let dirCount = 0;
    let fileCount = 0;
    let totalBytes = 0;
    for (const entry of filteredEntries) {
      if (entry.type === 'directory') {
        dirCount += 1;
      } else {
        fileCount += 1;
        if (typeof entry.size === 'number') totalBytes += entry.size;
      }
    }
    return { dirCount, fileCount, totalBytes };
  }, [filteredEntries]);

  const activeFolderLabel = useMemo(() => {
    if (!listing) return 'folder';
    const lastCrumb = listing.breadcrumbs[listing.breadcrumbs.length - 1];
    return lastCrumb?.label || listing.root.id || 'folder';
  }, [listing]);

  return (
    <div className="space-y-5">
      {/* Header Banner */}
      <div className="flex flex-col gap-3 rounded-lg border border-[#222B38] bg-[#11161D] p-5 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1">
          <div className="flex items-center gap-2.5">
            <FolderOpen className="h-5 w-5 text-[#38BDF8]" />
            <h2 className="text-base font-semibold tracking-tight text-[#EEF2F6]">
              Server File &amp; Folder Manager
            </h2>
            <span className="rounded border border-[#222B38] bg-[#0B0E14] px-2 py-0.5 font-mono text-[10px] uppercase tracking-wider text-[#94A3B8]">
              {isLiveMode ? 'Live Host' : 'Workbench'}
            </span>
          </div>
          <p className="text-xs text-[#94A3B8]">
            Browse approved DVSwitch, AllStarLink, and system log directories. Download single files or package entire folders as <span className="font-mono text-[#CBD5E1]">.zip</span> or streaming <span className="font-mono text-[#CBD5E1]">.tar.gz</span> archives.
          </p>
        </div>

        <div className="flex items-center gap-2 text-xs text-[#94A3B8]">
          <ShieldCheck className="h-4 w-4 shrink-0 text-[#22C55E]" />
          <span>Admin Bearer Auth · Confined Roots</span>
        </div>
      </div>

      {/* Approved Roots Bar */}
      <div className="rounded-lg border border-[#222B38] bg-[#11161D] p-4">
        <div className="mb-3 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-medium uppercase tracking-wider text-[#94A3B8]">
            <HardDrive className="h-3.5 w-3.5 text-[#38BDF8]" />
            <span>Approved Server Locations</span>
          </div>
          <button
            type="button"
            onClick={() => void loadRoots()}
            disabled={loadingRoots || loadingDir}
            className="inline-flex items-center gap-1.5 rounded border border-[#222B38] bg-[#0B0E14] px-2.5 py-1 text-xs text-[#CBD5E1] transition-colors hover:border-[#334155] hover:text-[#EEF2F6] disabled:opacity-50 cursor-pointer"
          >
            <RefreshCw className={`h-3 w-3 ${loadingRoots ? 'animate-spin' : ''}`} />
            <span>Rescan Roots</span>
          </button>
        </div>

        {loadingRoots ? (
          <div className="flex items-center gap-2 py-3 text-xs text-[#94A3B8]">
            <Loader2 className="h-4 w-4 animate-spin text-[#38BDF8]" />
            <span>Checking approved server directories...</span>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {roots.map((root) => {
              const isSelected = listing?.root.id === root.id;
              const disabled = !root.exists || !root.readable;
              return (
                <button
                  key={root.id}
                  type="button"
                  disabled={disabled}
                  onClick={() => void loadDirectory(root.path)}
                  className={`flex flex-col items-start gap-1 rounded-md border px-3.5 py-2.5 text-left transition-colors ${
                    disabled
                      ? 'border-[#1C2430] bg-[#0B0E14]/50 text-[#475569] cursor-not-allowed opacity-60'
                      : isSelected
                      ? 'border-[#38BDF8] bg-[#0F1B29] text-[#EEF2F6] cursor-pointer'
                      : 'border-[#222B38] bg-[#0B0E14] text-[#CBD5E1] hover:border-[#334155] hover:text-[#EEF2F6] cursor-pointer'
                  }`}
                >
                  <div className="flex w-full items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 font-mono text-xs font-semibold">
                      <Folder
                        className={`h-3.5 w-3.5 shrink-0 ${
                          disabled
                            ? 'text-[#475569]'
                            : isSelected
                            ? 'text-[#38BDF8]'
                            : 'text-[#64748B]'
                        }`}
                      />
                      <span>{root.label}</span>
                    </span>
                    <span
                      className={`font-mono text-[10px] ${
                        disabled
                          ? 'text-[#64748B]'
                          : isSelected
                          ? 'text-[#38BDF8]'
                          : 'text-[#22C55E]'
                      }`}
                    >
                      {!root.exists ? 'Not present' : !root.readable ? 'No access' : 'Ready'}
                    </span>
                  </div>
                  <span className="line-clamp-1 text-[11px] text-[#64748B]">
                    {root.description}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Error Notice */}
      {error && (
        <div className="flex items-start gap-2.5 rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-xs text-amber-200">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
          <div className="flex-1">{error}</div>
        </div>
      )}

      {/* Main Directory Browser Card */}
      <div className="overflow-hidden rounded-lg border border-[#222B38] bg-[#11161D]">
        {/* Toolbar: Breadcrumbs + Folder Download + Search */}
        <div className="flex flex-col gap-3 border-b border-[#222B38] bg-[#0D1219] px-4 py-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            {/* Breadcrumb trail */}
            <div className="flex min-w-0 flex-wrap items-center gap-1">
              <button
                type="button"
                disabled={!listing?.parentPath || loadingDir}
                onClick={() => {
                  if (listing?.parentPath) void loadDirectory(listing.parentPath);
                }}
                title="Up one folder"
                className="inline-flex items-center gap-1 rounded border border-[#222B38] bg-[#11161D] px-2 py-1 text-xs text-[#CBD5E1] transition-colors hover:border-[#334155] hover:text-[#EEF2F6] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
              >
                <ArrowUp className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Up</span>
              </button>

              <button
                type="button"
                disabled={!currentPath || loadingDir}
                onClick={() => {
                  if (currentPath) void loadDirectory(currentPath);
                }}
                title="Refresh folder"
                className="inline-flex items-center rounded border border-[#222B38] bg-[#11161D] p-1.5 text-[#CBD5E1] transition-colors hover:border-[#334155] hover:text-[#EEF2F6] disabled:opacity-40 cursor-pointer"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loadingDir ? 'animate-spin' : ''}`} />
              </button>

              <nav
                aria-label="Folder Breadcrumbs"
                className="ml-1 flex flex-wrap items-center gap-1 font-mono text-xs"
              >
                {listing ? (
                  listing.breadcrumbs.map((crumb, idx) => {
                    const isLast = idx === listing.breadcrumbs.length - 1;
                    return (
                      <div key={crumb.path} className="flex items-center gap-1">
                        {idx > 0 && <ChevronRight className="h-3.5 w-3.5 text-[#475569]" />}
                        <button
                          type="button"
                          disabled={isLast || loadingDir}
                          onClick={() => void loadDirectory(crumb.path)}
                          className={`rounded px-1.5 py-0.5 transition-colors ${
                            isLast
                              ? 'bg-[#17212E] font-semibold text-[#38BDF8] cursor-default'
                              : 'text-[#CBD5E1] hover:bg-[#17212E] hover:text-[#EEF2F6] cursor-pointer'
                          }`}
                        >
                          {crumb.label}
                        </button>
                      </div>
                    );
                  })
                ) : (
                  <span className="text-[#64748B]">Select an approved directory above</span>
                )}
              </nav>
            </div>

            {/* Download current folder buttons */}
            {listing && (
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={downloadingKey !== null}
                  onClick={() =>
                    handleDownloadFolder(listing.currentPath, activeFolderLabel, 'zip')
                  }
                  className="inline-flex items-center gap-1.5 rounded border border-[#38BDF8]/40 bg-[#38BDF8]/10 px-3 py-1.5 text-xs font-medium text-[#38BDF8] transition-colors hover:bg-[#38BDF8]/20 disabled:opacity-50 cursor-pointer"
                >
                  {downloadingKey === `folder:zip:${listing.currentPath}` ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <FolderArchive className="h-3.5 w-3.5" />
                  )}
                  <span>Download Folder (.zip)</span>
                </button>

                <button
                  type="button"
                  disabled={downloadingKey !== null}
                  onClick={() =>
                    handleDownloadFolder(listing.currentPath, activeFolderLabel, 'tar.gz')
                  }
                  className="inline-flex items-center gap-1.5 rounded border border-[#222B38] bg-[#11161D] px-3 py-1.5 text-xs font-medium text-[#CBD5E1] transition-colors hover:border-[#334155] hover:text-[#EEF2F6] disabled:opacity-50 cursor-pointer"
                >
                  {downloadingKey === `folder:tar.gz:${listing.currentPath}` ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Archive className="h-3.5 w-3.5" />
                  )}
                  <span>Download Folder (.tar.gz)</span>
                </button>
              </div>
            )}
          </div>

          {/* Filter & Path bar */}
          {listing && (
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <div className="truncate font-mono text-[11px] text-[#64748B]">
                Path: <span className="text-[#94A3B8]">{listing.currentPath}</span>
              </div>
              <div className="relative w-full sm:w-64">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#64748B]" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Filter current folder..."
                  className="w-full rounded border border-[#222B38] bg-[#0B0E14] py-1 pl-8 pr-3 text-xs text-[#EEF2F6] placeholder-[#64748B] focus:border-[#38BDF8] focus:outline-none"
                />
              </div>
            </div>
          )}
        </div>

        {/* File Table */}
        <div className="overflow-x-auto">
          {loadingDir ? (
            <div className="flex items-center justify-center gap-2 py-12 text-xs text-[#94A3B8]">
              <Loader2 className="h-4 w-4 animate-spin text-[#38BDF8]" />
              <span>Loading directory listing...</span>
            </div>
          ) : !listing ? (
            <div className="py-12 text-center text-xs text-[#64748B]">
              No readable directory selected. Choose an approved server location above.
            </div>
          ) : filteredEntries.length === 0 ? (
            <div className="py-12 text-center text-xs text-[#64748B]">
              {searchQuery
                ? `No files or folders match "${searchQuery}".`
                : 'This directory is empty.'}
            </div>
          ) : (
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-[#222B38] bg-[#0B0E14]/70 text-[11px] font-medium uppercase tracking-wider text-[#64748B]">
                  <th className="px-4 py-2.5">Name</th>
                  <th className="px-3 py-2.5 text-right whitespace-nowrap">Size</th>
                  <th className="hidden px-3 py-2.5 font-mono md:table-cell whitespace-nowrap">Mode</th>
                  <th className="hidden px-3 py-2.5 sm:table-cell whitespace-nowrap">Last Modified</th>
                  <th className="px-4 py-2.5 text-right whitespace-nowrap">Download</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1C2430]">
                {filteredEntries.map((entry) => {
                  const Icon =
                    entry.type === 'directory' ? Folder : getFileIcon(entry.name);
                  const isFileBusy = downloadingKey === `file:${entry.path}`;
                  const isZipBusy = downloadingKey === `folder:zip:${entry.path}`;
                  const isTarBusy = downloadingKey === `folder:tar.gz:${entry.path}`;

                  return (
                    <tr
                      key={entry.path}
                      className="transition-colors hover:bg-[#161D27]"
                    >
                      <td className="px-4 py-2.5">
                        <div className="flex items-center gap-2.5">
                          {entry.type === 'directory' && !entry.restricted ? (
                            <button
                              type="button"
                              onClick={() => void loadDirectory(entry.path)}
                              className="group flex min-w-0 items-center gap-2 text-left font-medium text-[#EEF2F6] hover:text-[#38BDF8] cursor-pointer"
                            >
                              <Icon className="h-4 w-4 shrink-0 text-[#38BDF8]" />
                              <span className="truncate font-mono">{entry.name}/</span>
                              {entry.isSymlink && (
                                <Link2 className="h-3 w-3 shrink-0 text-[#64748B]" />
                              )}
                            </button>
                          ) : (
                            <div className="flex min-w-0 items-center gap-2">
                              <Icon
                                className={`h-4 w-4 shrink-0 ${
                                  entry.restricted
                                    ? 'text-[#64748B]'
                                    : entry.type === 'directory'
                                    ? 'text-[#38BDF8]'
                                    : 'text-[#94A3B8]'
                                }`}
                              />
                              <span
                                className={`truncate font-mono ${
                                  entry.restricted ? 'text-[#64748B]' : 'text-[#CBD5E1]'
                                }`}
                              >
                                {entry.name}
                                {entry.type === 'directory' ? '/' : ''}
                              </span>
                              {entry.isSymlink && (
                                <Link2 className="h-3 w-3 shrink-0 text-[#64748B]" />
                              )}
                              {entry.restricted && (
                                <span
                                  title={entry.restrictedReason || 'Protected file'}
                                  className="inline-flex items-center gap-1 rounded border border-[#222B38] bg-[#0B0E14] px-1.5 py-0.5 text-[10px] text-[#94A3B8]"
                                >
                                  <Lock className="h-2.5 w-2.5 text-amber-400" />
                                  <span>Protected</span>
                                </span>
                              )}
                            </div>
                          )}
                        </div>
                      </td>

                      <td className="px-3 py-2.5 text-right font-mono text-[#94A3B8] whitespace-nowrap">
                        {entry.type === 'directory' ? '—' : formatBytes(entry.size)}
                      </td>

                      <td className="hidden px-3 py-2.5 font-mono text-[11px] text-[#64748B] md:table-cell whitespace-nowrap">
                        {entry.permissions}
                      </td>

                      <td className="hidden px-3 py-2.5 font-mono text-[11px] text-[#94A3B8] sm:table-cell whitespace-nowrap">
                        {formatTimestamp(entry.modifiedAt)}
                      </td>

                      <td className="px-4 py-2 text-right whitespace-nowrap">
                        {entry.restricted ? (
                          <span
                            title={entry.restrictedReason || 'Restricted'}
                            className="inline-flex items-center gap-1 text-[11px] text-[#475569]"
                          >
                            <Lock className="h-3 w-3" />
                            <span>Blocked</span>
                          </span>
                        ) : entry.type === 'directory' ? (
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={downloadingKey !== null}
                              onClick={() =>
                                handleDownloadFolder(entry.path, entry.name, 'zip')
                              }
                              title={`Download ${entry.name} as .zip`}
                              className="inline-flex items-center gap-1 rounded border border-[#222B38] bg-[#0B0E14] px-2 py-1 font-mono text-[11px] text-[#CBD5E1] transition-colors hover:border-[#38BDF8]/50 hover:text-[#38BDF8] disabled:opacity-50 cursor-pointer"
                            >
                              {isZipBusy ? (
                                <Loader2 className="h-3 w-3 animate-spin" />
                              ) : (
                                <FolderArchive className="h-3 w-3" />
                              )}
                              <span>.zip</span>
                            </button>
                            <button
                              type="button"
                              disabled={downloadingKey !== null}
                              onClick={() =>
                                handleDownloadFolder(entry.path, entry.name, 'tar.gz')
                              }
                              title={`Stream ${entry.name} as .tar.gz`}
                              className="inline-flex items-center gap-1 rounded border border-[#222B38] bg-[#0B0E14] px-2 py-1 font-mono text-[11px] text-[#94A3B8] transition-colors hover:border-[#334155] hover:text-[#EEF2F6] disabled:opacity-50 cursor-pointer"
                            >
                              {isTarBusy ? (
                                <Loader2 className="h-3 w-3 animate-spin" />
                              ) : (
                                <Archive className="h-3 w-3" />
                              )}
                              <span>.tar.gz</span>
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            disabled={downloadingKey !== null}
                            onClick={() => handleDownloadFile(entry)}
                            className="inline-flex items-center gap-1.5 rounded border border-[#222B38] bg-[#0B0E14] px-2.5 py-1 text-[11px] font-medium text-[#CBD5E1] transition-colors hover:border-[#38BDF8]/50 hover:text-[#38BDF8] disabled:opacity-50 cursor-pointer"
                          >
                            {isFileBusy ? (
                              <Loader2 className="h-3 w-3 animate-spin" />
                            ) : (
                              <Download className="h-3 w-3" />
                            )}
                            <span>Download</span>
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>

        {/* Footer Summary */}
        {listing && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#222B38] bg-[#0B0E14]/60 px-4 py-2.5 text-[11px] text-[#64748B]">
            <div className="flex items-center gap-3 font-mono">
              <span>{folderStats.dirCount} folder{folderStats.dirCount === 1 ? '' : 's'}</span>
              <span>·</span>
              <span>{folderStats.fileCount} file{folderStats.fileCount === 1 ? '' : 's'}</span>
              <span>·</span>
              <span>{formatBytes(folderStats.totalBytes)}</span>
              {listing.truncated && (
                <span className="text-amber-400">
                  (showing first {listing.entries.length} of {listing.totalCount})
                </span>
              )}
            </div>
            <span>
              Sensitive private keys &amp; credential files are automatically excluded from downloads.
            </span>
          </div>
        )}
      </div>
    </div>
  );
}
