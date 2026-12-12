import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRightLeft,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Code2,
  Copy,
  ExternalLink,
  FileCode2,
  FolderOpen,
  Globe,
  Loader2,
  Lock,
  LockOpen,
  Pencil,
  Plus,
  RefreshCw,
  Server,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type {
  CaddyManagedSite,
  CaddyRedirectCode,
  CaddySitesStateResponse,
  CaddySiteType,
  CaddyTlsMode,
} from '../types/dvswitch';
import { authFetch } from '../lib/auth';

interface CaddyProxyViewProps {
  onOpenFolder?: (folderPath: string) => void;
  onNotice?: (message: string) => void;
}

interface SiteFormState {
  domainsInput: string;
  siteType: CaddySiteType;
  enabled: boolean;
  tlsMode: CaddyTlsMode;
  rootPath: string;
  rootPathTouched: boolean;
  autoCreateRoot: boolean;
  browse: boolean;
  phpFpmTarget: string;
  proxyTarget: string;
  redirectUrl: string;
  redirectCode: CaddyRedirectCode;
  customDirectives: string;
}

const SITE_TYPE_META: Record<
  CaddySiteType,
  { label: string; shortLabel: string; description: string; accent: string }
> = {
  static: {
    label: 'Static Public Website',
    shortLabel: 'Static Website',
    description: 'Serve HTML/CSS/JS files from /var/www/<domain> with file_server.',
    accent: 'text-[#38BDF8]',
  },
  php: {
    label: 'PHP Public Website',
    shortLabel: 'PHP Website',
    description: 'Serve PHP sites with php_fastcgi (PHP-FPM socket or port) + file_server.',
    accent: 'text-[#A78BFA]',
  },
  'reverse-proxy': {
    label: 'Reverse Proxy (Apps / Docker Containers)',
    shortLabel: 'Reverse Proxy',
    description: 'Proxy incoming domain traffic to a local host:port service or Docker app.',
    accent: 'text-[#34D399]',
  },
  redirect: {
    label: 'URL Redirect',
    shortLabel: 'URL Redirect',
    description: 'Redirect visitors to another URL with HTTP 301 Permanent or 302 Temporary.',
    accent: 'text-[#F59E0B]',
  },
};

function extractPrimaryDomainForSlug(rawInput: string): string {
  const first = rawInput
    .split(/[,\n]+/)
    .map((s) => s.trim().toLowerCase().replace(/^https?:\/\//i, '').replace(/\/.*$/, ''))
    .find(Boolean);
  if (!first) return '';
  return first
    .replace(/^\*\./, 'wildcard-')
    .replace(/[^a-z0-9.-]+/g, '-')
    .replace(/\.{2,}/g, '.')
    .replace(/^[-.]+|[-.]+$/g, '')
    .slice(0, 64);
}

function buildFormPreviewCaddy(form: SiteFormState): string {
  const domains = form.domainsInput
    .split(/[,\n]+/)
    .map((s) => s.trim().toLowerCase().replace(/^https?:\/\//i, '').replace(/\/.*$/, ''))
    .filter(Boolean);
  const header = (domains.length > 0 ? domains : ['example.com'])
    .map((d) => (form.tlsMode === 'http' ? `http://${d}` : d))
    .join(', ');
  const rootDir = form.rootPath.trim() || `/var/www/${extractPrimaryDomainForSlug(form.domainsInput) || 'example.com'}`;

  const lines: string[] = [`${header} {`];
  if (form.siteType === 'static') {
    lines.push('  encode zstd gzip');
    lines.push(`  root * ${rootDir}`);
    lines.push(form.browse ? '  file_server browse' : '  file_server');
  } else if (form.siteType === 'php') {
    lines.push('  encode zstd gzip');
    lines.push(`  root * ${rootDir}`);
    lines.push(`  php_fastcgi ${form.phpFpmTarget.trim() || 'unix//run/php/php-fpm.sock'}`);
    lines.push(form.browse ? '  file_server browse' : '  file_server');
  } else if (form.siteType === 'reverse-proxy') {
    lines.push('  encode zstd gzip');
    lines.push(`  reverse_proxy ${form.proxyTarget.trim() || 'localhost:3000'} {`);
    lines.push('    header_up X-Forwarded-Proto {scheme}');
    lines.push('    flush_interval -1');
    lines.push('  }');
  } else if (form.siteType === 'redirect') {
    const dest = form.redirectUrl.trim() || 'https://example.org';
    lines.push(`  redir ${dest}{uri} ${form.redirectCode === 302 ? 'temporary' : 'permanent'}`);
  }
  if (form.customDirectives.trim()) {
    lines.push('');
    lines.push('  # Custom Directives');
    for (const line of form.customDirectives.split('\n')) {
      lines.push(line.trim() ? `  ${line}` : '');
    }
  }
  lines.push('}');
  return lines.join('\n');
}

function createEmptyForm(): SiteFormState {
  return {
    domainsInput: '',
    siteType: 'reverse-proxy',
    enabled: true,
    tlsMode: 'auto',
    rootPath: '/var/www/',
    rootPathTouched: false,
    autoCreateRoot: true,
    browse: false,
    phpFpmTarget: 'unix//run/php/php-fpm.sock',
    proxyTarget: 'localhost:3000',
    redirectUrl: 'https://',
    redirectCode: 301,
    customDirectives: '',
  };
}

function createFormFromSite(site: CaddyManagedSite): SiteFormState {
  return {
    domainsInput: site.domains.join(', '),
    siteType: site.siteType,
    enabled: site.enabled,
    tlsMode: site.tlsMode,
    rootPath: site.rootPath || `/var/www/${site.slug}`,
    rootPathTouched: true,
    autoCreateRoot: Boolean(site.autoCreateRoot),
    browse: Boolean(site.browse),
    phpFpmTarget: site.phpFpmTarget || 'unix//run/php/php-fpm.sock',
    proxyTarget: site.proxyTarget || 'localhost:3000',
    redirectUrl: site.redirectUrl || 'https://',
    redirectCode: site.redirectCode === 302 ? 302 : 301,
    customDirectives: site.customDirectives || '',
  };
}

function formatDomainHref(domain: string, tlsMode: CaddyTlsMode): string {
  const clean = domain.replace(/^\*\./, '');
  return `${tlsMode === 'http' ? 'http' : 'https'}://${clean}`;
}

export function CaddyProxyView({ onOpenFolder, onNotice }: CaddyProxyViewProps) {
  const [state, setState] = useState<CaddySitesStateResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [cliError, setCliError] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // Config Preview Drawer
  const [showConfigDrawer, setShowConfigDrawer] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Add / Edit Site Modal
  const [modalOpen, setModalOpen] = useState(false);
  const [editingSite, setEditingSite] = useState<CaddyManagedSite | null>(null);
  const [form, setForm] = useState<SiteFormState>(createEmptyForm);
  const [showCustomDirectives, setShowCustomDirectives] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // Hidden ZIP upload input
  const zipInputRef = useRef<HTMLInputElement | null>(null);
  const [zipUploadSite, setZipUploadSite] = useState<CaddyManagedSite | null>(null);

  const loadState = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await authFetch('/api/caddy/sites', { cache: 'no-store' });
      const data = (await res.json().catch(() => ({}))) as Partial<CaddySitesStateResponse> & {
        error?: string;
      };
      if (!res.ok) {
        throw new Error(data.error || `HTTP ${res.status}`);
      }
      setState(data as CaddySitesStateResponse);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load Caddy sites.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadState();
  }, [loadState]);

  const handleOpenAddModal = () => {
    setEditingSite(null);
    setForm(createEmptyForm());
    setShowCustomDirectives(false);
    setFormError(null);
    setModalOpen(true);
  };

  const handleOpenEditModal = (site: CaddyManagedSite) => {
    setEditingSite(site);
    setForm(createFormFromSite(site));
    setShowCustomDirectives(Boolean(site.customDirectives?.trim()));
    setFormError(null);
    setModalOpen(true);
  };

  const handleDomainsChange = (nextVal: string) => {
    setForm((prev) => {
      if (prev.rootPathTouched) {
        return { ...prev, domainsInput: nextVal };
      }
      const slug = extractPrimaryDomainForSlug(nextVal);
      return {
        ...prev,
        domainsInput: nextVal,
        rootPath: slug ? `/var/www/${slug}` : '/var/www/',
      };
    });
  };

  const handleSaveSite = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setCliError(null);
    setBusyAction('save-site');
    try {
      const url = editingSite
        ? `/api/caddy/sites/${encodeURIComponent(editingSite.id)}`
        : '/api/caddy/sites';
      const method = editingSite ? 'PUT' : 'POST';
      const res = await authFetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          domains: form.domainsInput,
          siteType: form.siteType,
          enabled: form.enabled,
          tlsMode: form.tlsMode,
          rootPath: form.rootPath,
          autoCreateRoot: form.autoCreateRoot,
          browse: form.browse,
          phpFpmTarget: form.phpFpmTarget,
          proxyTarget: form.proxyTarget,
          redirectUrl: form.redirectUrl,
          redirectCode: form.redirectCode,
          customDirectives: form.customDirectives,
        }),
      });
      const payload = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        message?: string;
        error?: string;
        state?: CaddySitesStateResponse;
      };
      if (!res.ok) {
        const errMsg = payload.error || `Failed to save site (HTTP ${res.status}).`;
        setFormError(errMsg);
        setCliError(errMsg);
        return;
      }
      if (payload.state) setState(payload.state);
      else await loadState();
      setModalOpen(false);
      onNotice?.(payload.message || 'Caddy site saved.');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to save Caddy site.';
      setFormError(msg);
    } finally {
      setBusyAction(null);
    }
  };

  const handleToggleSite = async (site: CaddyManagedSite) => {
    setCliError(null);
    setBusyAction(`toggle:${site.id}`);
    try {
      const res = await authFetch(`/api/caddy/sites/${encodeURIComponent(site.id)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: !site.enabled }),
      });
      const payload = (await res.json().catch(() => ({}))) as {
        message?: string;
        error?: string;
        state?: CaddySitesStateResponse;
      };
      if (!res.ok) {
        const errMsg = payload.error || 'Failed to toggle site status.';
        setCliError(errMsg);
        onNotice?.(errMsg);
        return;
      }
      if (payload.state) setState(payload.state);
      else await loadState();
      onNotice?.(
        payload.message ||
          `${site.domains[0]} ${!site.enabled ? 'enabled' : 'disabled'} in Caddy.`
      );
    } catch (err) {
      setCliError(err instanceof Error ? err.message : 'Failed to update site.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleDeleteSite = async (site: CaddyManagedSite) => {
    setCliError(null);
    setBusyAction(`delete:${site.id}`);
    try {
      const res = await authFetch(`/api/caddy/sites/${encodeURIComponent(site.id)}`, {
        method: 'DELETE',
      });
      const payload = (await res.json().catch(() => ({}))) as {
        message?: string;
        error?: string;
        state?: CaddySitesStateResponse;
      };
      if (!res.ok) {
        const errMsg = payload.error || 'Failed to delete Caddy site.';
        setCliError(errMsg);
        return;
      }
      if (payload.state) setState(payload.state);
      else await loadState();
      setConfirmDeleteId(null);
      onNotice?.(payload.message || `Removed ${site.domains[0]}.`);
    } catch (err) {
      setCliError(err instanceof Error ? err.message : 'Failed to delete Caddy site.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleValidateAndReload = async () => {
    setCliError(null);
    setBusyAction('validate-reload');
    try {
      const res = await authFetch('/api/caddy/validate-reload', { method: 'POST' });
      const payload = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        message?: string;
        error?: string;
        state?: CaddySitesStateResponse;
      };
      if (payload.state) setState(payload.state);
      if (!res.ok) {
        const errMsg = payload.error || 'Caddy validation or reload failed.';
        setCliError(errMsg);
        onNotice?.('Caddy validation failed — see error details.');
        return;
      }
      onNotice?.(payload.message || 'Caddy validated and reloaded.');
    } catch (err) {
      setCliError(err instanceof Error ? err.message : 'Failed to validate/reload Caddy.');
    } finally {
      setBusyAction(null);
    }
  };

  const triggerZipUploadForSite = (site: CaddyManagedSite) => {
    setZipUploadSite(site);
    if (zipInputRef.current) {
      zipInputRef.current.value = '';
      zipInputRef.current.click();
    }
  };

  const handleZipFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    const targetSite = zipUploadSite;
    if (!file || !targetSite) return;
    if (!file.name.toLowerCase().endsWith('.zip')) {
      setCliError('Please select a .zip archive file.');
      return;
    }

    setCliError(null);
    setBusyAction(`zip:${targetSite.id}`);
    try {
      const arrayBuf = await file.arrayBuffer();
      const res = await authFetch(
        `/api/caddy/sites/${encodeURIComponent(targetSite.id)}/upload-zip`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/zip' },
          body: arrayBuf,
        }
      );
      const payload = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        extractedFiles?: number;
        message?: string;
        error?: string;
        state?: CaddySitesStateResponse;
      };
      if (!res.ok) {
        const errMsg = payload.error || `ZIP upload failed (HTTP ${res.status}).`;
        setCliError(errMsg);
        onNotice?.(errMsg);
        return;
      }
      if (payload.state) setState(payload.state);
      else await loadState();
      onNotice?.(
        payload.message ||
          `Extracted ${payload.extractedFiles ?? 0} file(s) into ${targetSite.rootPath}.`
      );
    } catch (err) {
      setCliError(err instanceof Error ? err.message : 'ZIP upload failed.');
    } finally {
      setBusyAction(null);
      setZipUploadSite(null);
    }
  };

  const handleCopyText = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 1800);
    } catch {
      onNotice?.('Copy failed — select text manually.');
    }
  };

  const enabledCount = useMemo(
    () => (state?.sites ?? []).filter((s) => s.enabled).length,
    [state]
  );

  const formLivePreview = useMemo(() => buildFormPreviewCaddy(form), [form]);

  const serviceBadge = useMemo(() => {
    if (!state) return null;
    if (state.serviceStatus === 'active') {
      return {
        label: 'Active',
        dot: 'bg-[#22C55E]',
        cls: 'border-[#22C55E]/40 bg-[#0D2318] text-[#86EFAC]',
      };
    }
    if (state.serviceStatus === 'mock') {
      return {
        label: 'Mock Mode',
        dot: 'bg-[#38BDF8]',
        cls: 'border-[#38BDF8]/40 bg-[#0F2436] text-[#7DD3FC]',
      };
    }
    return {
      label: 'Inactive',
      dot: 'bg-[#EF4444]',
      cls: 'border-[#EF4444]/40 bg-[#2A1417] text-[#FCA5A5]',
    };
  }, [state]);

  return (
    <div className="space-y-6">
      {/* Hidden ZIP picker shared across Static/PHP site cards */}
      <input
        ref={zipInputRef}
        type="file"
        accept=".zip,application/zip"
        onChange={(e) => void handleZipFileSelected(e)}
        className="hidden"
      />

      {/* Global Controls & Status Header */}
      <section className="rounded-lg border border-[#222B38] bg-[#11161D] p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2.5">
              <Globe className="h-4 w-4 text-[#38BDF8]" />
              <h2 className="text-base font-semibold text-[#EEF2F6]">
                Caddy / Reverse Proxy &amp; Public Websites
              </h2>
              {serviceBadge && (
                <span
                  className={`inline-flex items-center gap-1.5 rounded border px-2 py-0.5 font-mono text-[11px] font-medium ${serviceBadge.cls}`}
                >
                  <span className={`h-1.5 w-1.5 rounded-full ${serviceBadge.dot}`} />
                  {serviceBadge.label}
                </span>
              )}
              {state?.caddyVersion && (
                <span className="font-mono text-[11px] text-[#64748B]">
                  {state.caddyVersion}
                </span>
              )}
            </div>
            <p className="text-xs text-[#94A3B8]">
              Manage multiple incoming domains, reverse proxies, static or PHP public websites, and
              URL redirects via isolated{' '}
              <code className="font-mono text-[#CBD5E1]">sites-available/</code> &amp;{' '}
              <code className="font-mono text-[#CBD5E1]">sites-enabled/</code> configs imported into{' '}
              <code className="font-mono text-[#CBD5E1]">
                {state?.mainCaddyfilePath || '/etc/caddy/Caddyfile'}
              </code>
              .
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setShowConfigDrawer((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-md border border-[#263140] bg-[#151C25] px-3 py-2 text-xs font-medium text-[#CBD5E1] hover:border-[#38BDF8] hover:text-[#EEF2F6] transition-colors cursor-pointer"
            >
              <FileCode2 className="h-3.5 w-3.5 text-[#38BDF8]" />
              <span>{showConfigDrawer ? 'Hide Generated Config' : 'View Generated Config'}</span>
            </button>
            <button
              type="button"
              disabled={busyAction !== null || loading}
              onClick={() => void handleValidateAndReload()}
              className="inline-flex items-center gap-1.5 rounded-md border border-[#38BDF8]/40 bg-[#0F2436] px-3 py-2 text-xs font-medium text-[#7DD3FC] hover:border-[#38BDF8] hover:text-white disabled:opacity-50 transition-colors cursor-pointer"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${busyAction === 'validate-reload' ? 'animate-spin' : ''}`}
              />
              <span>
                {busyAction === 'validate-reload' ? 'Validating...' : 'Validate & Reload Caddy'}
              </span>
            </button>
            <button
              type="button"
              onClick={handleOpenAddModal}
              className="inline-flex items-center gap-1.5 rounded-md bg-[#0284C7] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#0369A1] transition-colors cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Add Site / Domain</span>
            </button>
          </div>
        </div>

        {/* Summary Metadata Strip */}
        {state && (
          <div className="mt-4 grid grid-cols-1 gap-3 border-t border-[#1E2734] pt-4 sm:grid-cols-3 text-xs">
            <div className="rounded-md border border-[#1E2734] bg-[#0B0F14] px-3.5 py-2.5">
              <div className="text-[11px] uppercase tracking-wider text-[#64748B]">
                Configured Domains
              </div>
              <div className="mt-1 font-mono text-sm font-semibold text-[#EEF2F6] tabular-nums">
                {enabledCount} active{' '}
                <span className="text-xs font-normal text-[#94A3B8]">
                  / {state.sites.length} total
                </span>
              </div>
            </div>
            <div className="rounded-md border border-[#1E2734] bg-[#0B0F14] px-3.5 py-2.5">
              <div className="text-[11px] uppercase tracking-wider text-[#64748B]">
                Caddy Config Root
              </div>
              <div className="mt-1 font-mono text-xs text-[#CBD5E1] truncate" title={state.caddyDir}>
                {state.caddyDir}
              </div>
            </div>
            <div className="rounded-md border border-[#1E2734] bg-[#0B0F14] px-3.5 py-2.5">
              <div className="text-[11px] uppercase tracking-wider text-[#64748B]">
                Public Web Root Base
              </div>
              <div className="mt-1 font-mono text-xs text-[#CBD5E1] truncate" title={state.wwwDir}>
                {state.wwwDir}
              </div>
            </div>
          </div>
        )}

        {state?.mode === 'mock' && (
          <div className="mt-3 rounded-md border border-[#38BDF8]/30 bg-[#0F2436]/50 px-3.5 py-2.5 text-xs text-[#BAE6FD] flex items-start gap-2.5">
            <Server className="h-4 w-4 text-[#38BDF8] shrink-0 mt-0.5" />
            <span>
              <strong>Preview / Mock Mode active:</strong>{' '}
              <code className="font-mono text-[#EEF2F6]">/etc/caddy</code> or{' '}
              <code className="font-mono text-[#EEF2F6]">/var/www</code> is not writable on this
              host. Site configs, starter pages, and uploaded website ZIP archives are safely stored
              inside <code className="font-mono text-[#EEF2F6]">./mock-caddy/</code> and{' '}
              <code className="font-mono text-[#EEF2F6]">./mock-www/</code>.
            </span>
          </div>
        )}
      </section>

      {/* Verbatim Caddy CLI Validation / Reload Error Banner */}
      {(cliError || error || state?.warning) && (
        <div className="rounded-lg border border-[#DC2626]/50 bg-[#261114] p-4 text-xs text-[#FCA5A5] space-y-2">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 font-semibold text-[#FEE2E2]">
              <AlertTriangle className="h-4 w-4 text-[#EF4444] shrink-0" />
              <span>Caddy Configuration / Operation Error</span>
            </div>
            {cliError && (
              <button
                type="button"
                onClick={() => setCliError(null)}
                className="text-[#FCA5A5] hover:text-white cursor-pointer"
                aria-label="Dismiss error"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>
          <pre className="whitespace-pre-wrap break-words font-mono text-[11px] bg-[#16090B] border border-[#5B212A] rounded p-3 text-[#FECACA]">
            {cliError || error || state?.warning}
          </pre>
        </div>
      )}

      {/* Collapsible Generated Config Preview Drawer */}
      {showConfigDrawer && state && (
        <section className="rounded-lg border border-[#222B38] bg-[#0B0F14] overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1E2734] bg-[#11161D] px-4 py-3">
            <div className="flex items-center gap-2 text-xs font-semibold text-[#EEF2F6]">
              <FileCode2 className="h-4 w-4 text-[#38BDF8]" />
              <span>Generated Caddy Configurations</span>
            </div>
            <button
              type="button"
              onClick={() => setShowConfigDrawer(false)}
              className="text-xs text-[#94A3B8] hover:text-[#EEF2F6] cursor-pointer"
            >
              Close
            </button>
          </div>
          <div className="p-4 space-y-4 max-h-[460px] overflow-y-auto">
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <span className="font-mono text-[11px] text-[#38BDF8]">
                  {state.mainCaddyfilePath}
                </span>
                <button
                  type="button"
                  onClick={() => void handleCopyText('main', state.mainCaddyfileContent)}
                  className="inline-flex items-center gap-1 rounded border border-[#263140] bg-[#151C25] px-2 py-0.5 text-[11px] text-[#CBD5E1] hover:border-[#38BDF8] cursor-pointer"
                >
                  {copiedKey === 'main' ? (
                    <>
                      <Check className="h-3 w-3 text-[#22C55E]" /> Copied
                    </>
                  ) : (
                    <>
                      <Copy className="h-3 w-3" /> Copy
                    </>
                  )}
                </button>
              </div>
              <pre className="rounded border border-[#1E2734] bg-[#070A0E] p-3 font-mono text-[11px] text-[#CBD5E1] overflow-x-auto whitespace-pre">
                {state.mainCaddyfileContent}
              </pre>
            </div>

            {state.sites.map((site) => (
              <div key={site.id}>
                <div className="flex items-center justify-between mb-1.5">
                  <span className="font-mono text-[11px] text-[#CBD5E1]">
                    {state.sitesAvailableDir}/{site.slug}.caddy{' '}
                    <span className={site.enabled ? 'text-[#22C55E]' : 'text-[#F59E0B]'}>
                      ({site.enabled ? 'linked in sites-enabled/' : 'disabled — not linked'})
                    </span>
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleCopyText(site.id, site.generatedConfig || '')}
                    className="inline-flex items-center gap-1 rounded border border-[#263140] bg-[#151C25] px-2 py-0.5 text-[11px] text-[#CBD5E1] hover:border-[#38BDF8] cursor-pointer"
                  >
                    {copiedKey === site.id ? (
                      <>
                        <Check className="h-3 w-3 text-[#22C55E]" /> Copied
                      </>
                    ) : (
                      <>
                        <Copy className="h-3 w-3" /> Copy
                      </>
                    )}
                  </button>
                </div>
                <pre className="rounded border border-[#1E2734] bg-[#070A0E] p-3 font-mono text-[11px] text-[#94A3B8] overflow-x-auto whitespace-pre">
                  {site.generatedConfig}
                </pre>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Configured Sites & Domains List */}
      <section className="rounded-lg border border-[#222B38] bg-[#11161D] overflow-hidden">
        <div className="flex items-center justify-between border-b border-[#222B38] bg-[#151C25] px-5 py-3.5">
          <h3 className="text-sm font-semibold text-[#EEF2F6]">
            Configured Sites &amp; Domains
          </h3>
          <button
            type="button"
            disabled={loading}
            onClick={() => void loadState()}
            className="inline-flex items-center gap-1.5 text-xs text-[#94A3B8] hover:text-[#EEF2F6] cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>

        <div className="p-5">
          {loading && !state ? (
            <div className="space-y-3">
              <div className="h-16 rounded-md border border-[#1E2734] bg-[#0B0F14] animate-pulse" />
              <div className="h-16 rounded-md border border-[#1E2734] bg-[#0B0F14] animate-pulse" />
            </div>
          ) : !state || state.sites.length === 0 ? (
            <div className="rounded-lg border border-dashed border-[#263140] bg-[#0B0F14] px-6 py-10 text-center space-y-3">
              <Globe className="mx-auto h-7 w-7 text-[#475569]" />
              <div className="text-sm font-medium text-[#EEF2F6]">
                No Caddy Sites or Reverse Proxies Configured Yet
              </div>
              <p className="mx-auto max-w-lg text-xs text-[#94A3B8]">
                Add your first domain to reverse-proxy a local app or Docker container, host a
                static HTML or PHP website under <code className="font-mono text-[#CBD5E1]">/var/www</code>,
                or configure a 301/302 URL redirect with automatic HTTPS.
              </p>
              <button
                type="button"
                onClick={handleOpenAddModal}
                className="inline-flex items-center gap-1.5 rounded-md bg-[#0284C7] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#0369A1] transition-colors cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Add Site / Domain</span>
              </button>
            </div>
          ) : (
            <div className="space-y-3">
              {state.sites.map((site) => {
                const isBusy = busyAction !== null;
                const isToggling = busyAction === `toggle:${site.id}`;
                const isDeleting = busyAction === `delete:${site.id}`;
                const isUploadingZip = busyAction === `zip:${site.id}`;
                const isWebsite = site.siteType === 'static' || site.siteType === 'php';
                const meta = SITE_TYPE_META[site.siteType];
                const targetDisplay =
                  site.siteType === 'reverse-proxy'
                    ? site.proxyTarget
                    : site.siteType === 'redirect'
                    ? `${site.redirectCode ?? 301} → ${site.redirectUrl}`
                    : site.rootPath;

                return (
                  <div
                    key={site.id}
                    className={`rounded-lg border p-4 transition-colors ${
                      site.enabled
                        ? 'border-[#222B38] bg-[#0B0F14]'
                        : 'border-[#1A222E] bg-[#0B0F14]/60'
                    }`}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-4">
                      {/* Left: Domains, Type, Target */}
                      <div className={`min-w-0 flex-1 space-y-2 ${site.enabled ? '' : 'opacity-70'}`}>
                        <div className="flex flex-wrap items-center gap-2">
                          {site.domains.map((domain) => {
                            const href = formatDomainHref(domain, site.tlsMode);
                            return (
                              <a
                                key={domain}
                                href={href}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 font-mono text-xs font-semibold text-[#EEF2F6] hover:text-[#38BDF8] transition-colors"
                              >
                                <span>{href}</span>
                                <ExternalLink className="h-3 w-3 text-[#64748B]" />
                              </a>
                            );
                          })}
                          <span className={`font-mono text-[11px] font-medium border-l border-[#222B38] pl-2 ${meta.accent}`}>
                            {meta.shortLabel}
                          </span>
                          <span className="inline-flex items-center gap-1 text-[11px] text-[#94A3B8] border-l border-[#222B38] pl-2">
                            {site.tlsMode === 'http' ? (
                              <>
                                <LockOpen className="h-3 w-3 text-[#F59E0B]" /> HTTP Only
                              </>
                            ) : (
                              <>
                                <Lock className="h-3 w-3 text-[#22C55E]" /> Auto HTTPS
                              </>
                            )}
                          </span>
                        </div>

                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[#94A3B8]">
                          <span className="inline-flex items-center gap-1.5">
                            <ArrowRightLeft className="h-3 w-3 text-[#64748B]" />
                            <span>Target:</span>
                            <code className="font-mono text-[#CBD5E1]">{targetDisplay}</code>
                          </span>
                          {site.siteType === 'php' && site.phpFpmTarget && (
                            <span>
                              PHP-FPM:{' '}
                              <code className="font-mono text-[#CBD5E1]">{site.phpFpmTarget}</code>
                            </span>
                          )}
                          {isWebsite && site.browse && (
                            <span className="font-mono text-[11px] text-[#38BDF8]">
                              Directory Browsing ON
                            </span>
                          )}
                          <span className="font-mono text-[11px] text-[#64748B]">
                            {site.slug}.caddy
                          </span>
                        </div>
                      </div>

                      {/* Right: Enable/Disable Switch + Quick Actions */}
                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <button
                          type="button"
                          role="switch"
                          aria-checked={site.enabled}
                          aria-label={`${site.enabled ? 'Disable' : 'Enable'} ${site.domains[0]}`}
                          disabled={isBusy}
                          onClick={() => void handleToggleSite(site)}
                          className="inline-flex items-center gap-2 rounded border border-[#263140] bg-[#151C25] px-2.5 py-1.5 text-[11px] font-medium text-[#CBD5E1] hover:border-[#38BDF8] disabled:opacity-50 transition-colors cursor-pointer"
                        >
                          <span
                            className={`relative inline-flex h-4 w-7 shrink-0 items-center rounded-full transition-colors ${
                              site.enabled ? 'bg-[#22C55E]' : 'bg-[#334155]'
                            }`}
                          >
                            <span
                              className={`inline-block h-3 w-3 transform rounded-full bg-white shadow-sm transition-transform ${
                                site.enabled ? 'translate-x-3.5' : 'translate-x-0.5'
                              }`}
                            />
                          </span>
                          <span className={site.enabled ? 'text-[#86EFAC]' : 'text-[#FCD34D]'}>
                            {isToggling ? 'Saving...' : site.enabled ? 'Enabled' : 'Disabled'}
                          </span>
                        </button>

                        {isWebsite && (
                          <>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => triggerZipUploadForSite(site)}
                              title={`Extract a .zip website archive directly into ${site.rootPath}`}
                              className="inline-flex items-center gap-1.5 rounded border border-[#2D3848] bg-[#1A222D] px-2.5 py-1.5 text-[11px] font-medium text-[#CBD5E1] hover:border-[#38BDF8] hover:text-[#EEF2F6] disabled:opacity-50 transition-colors cursor-pointer"
                            >
                              {isUploadingZip ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin text-[#38BDF8]" />
                              ) : (
                                <Upload className="h-3.5 w-3.5 text-[#38BDF8]" />
                              )}
                              <span>{isUploadingZip ? 'Extracting...' : 'Upload Site ZIP'}</span>
                            </button>

                            {onOpenFolder && (
                              <button
                                type="button"
                                disabled={isBusy || !site.resolvedRootPath}
                                onClick={() => {
                                  if (site.resolvedRootPath) {
                                    onOpenFolder(site.resolvedRootPath);
                                  }
                                }}
                                title={
                                  site.rootExists
                                    ? `Open ${site.resolvedRootPath} in File Manager`
                                    : 'Folder does not exist yet — edit with Auto-create or Upload Site ZIP first'
                                }
                                className="inline-flex items-center gap-1.5 rounded border border-[#2D3848] bg-[#1A222D] px-2.5 py-1.5 text-[11px] font-medium text-[#CBD5E1] hover:border-[#38BDF8] hover:text-[#EEF2F6] disabled:opacity-45 transition-colors cursor-pointer"
                              >
                                <FolderOpen className="h-3.5 w-3.5 text-[#38BDF8]" />
                                <span>Open Folder</span>
                              </button>
                            )}
                          </>
                        )}

                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleOpenEditModal(site)}
                          className="inline-flex items-center gap-1.5 rounded border border-[#2D3848] bg-[#1A222D] px-2.5 py-1.5 text-[11px] font-medium text-[#CBD5E1] hover:border-[#38BDF8] hover:text-[#EEF2F6] disabled:opacity-50 transition-colors cursor-pointer"
                        >
                          <Pencil className="h-3 w-3" />
                          <span>Edit</span>
                        </button>

                        {confirmDeleteId === site.id ? (
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleDeleteSite(site)}
                              className="inline-flex items-center gap-1 rounded border border-[#EF4444] bg-[#DC2626] px-2.5 py-1.5 text-[11px] font-medium text-white hover:bg-[#B91C1C] disabled:opacity-50 cursor-pointer"
                            >
                              <Trash2 className="h-3 w-3" />
                              <span>{isDeleting ? 'Deleting...' : 'Confirm'}</span>
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => setConfirmDeleteId(null)}
                              className="rounded border border-[#2D3848] bg-[#1A222D] px-2 py-1.5 text-[11px] text-[#CBD5E1] hover:text-white cursor-pointer"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => setConfirmDeleteId(site.id)}
                            className="inline-flex items-center gap-1 rounded border border-[#5B212A] bg-[#2A1519] px-2.5 py-1.5 text-[11px] font-medium text-[#FCA5A5] hover:bg-[#3A1C22] disabled:opacity-50 transition-colors cursor-pointer"
                          >
                            <Trash2 className="h-3 w-3" />
                            <span>Delete</span>
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </section>

      {/* Add / Edit Site Modal */}
      {modalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-label={editingSite ? 'Edit Caddy Site' : 'Add Caddy Site'}
        >
          <div className="w-full max-w-2xl rounded-xl border border-[#222B38] bg-[#11161D] shadow-2xl overflow-hidden my-auto">
            <div className="flex items-center justify-between border-b border-[#222B38] bg-[#151C25] px-5 py-4">
              <div className="flex items-center gap-2">
                <Globe className="h-4 w-4 text-[#38BDF8]" />
                <h3 className="text-sm font-semibold text-[#EEF2F6]">
                  {editingSite ? `Edit Site — ${editingSite.domains[0]}` : 'Add Site / Domain'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="rounded p-1 text-[#94A3B8] hover:text-[#EEF2F6] cursor-pointer"
                aria-label="Close modal"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={(e) => void handleSaveSite(e)} className="p-5 space-y-4 max-h-[80vh] overflow-y-auto">
              {formError && (
                <div className="rounded-md border border-[#DC2626]/50 bg-[#261114] p-3 text-xs text-[#FCA5A5]">
                  <div className="font-semibold text-[#FEE2E2] mb-1">Validation Error</div>
                  <pre className="whitespace-pre-wrap break-words font-mono text-[11px]">
                    {formError}
                  </pre>
                </div>
              )}

              {/* Domain(s) */}
              <div>
                <label className="block text-xs font-medium text-[#CBD5E1]">
                  Domain(s)
                </label>
                <input
                  type="text"
                  required
                  placeholder="site1.com, www.site1.com"
                  value={form.domainsInput}
                  onChange={(e) => handleDomainsChange(e.target.value)}
                  className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] placeholder-[#475569] focus:border-[#38BDF8] focus:outline-none"
                />
                <p className="mt-1 text-[11px] text-[#64748B]">
                  Single or comma-separated domains (any <code className="font-mono">http://</code> /{' '}
                  <code className="font-mono">https://</code> prefix is normalized automatically).
                </p>
              </div>

              {/* Site Type & TLS Mode */}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium text-[#CBD5E1]">
                    Site Type
                  </label>
                  <select
                    value={form.siteType}
                    onChange={(e) =>
                      setForm((prev) => ({
                        ...prev,
                        siteType: e.target.value as CaddySiteType,
                      }))
                    }
                    className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none cursor-pointer"
                  >
                    <option value="static">1. Static Public Website</option>
                    <option value="php">2. PHP Public Website</option>
                    <option value="reverse-proxy">3. Reverse Proxy (Apps / Docker Containers)</option>
                    <option value="redirect">4. URL Redirect</option>
                  </select>
                  <p className="mt-1 text-[11px] text-[#64748B]">
                    {SITE_TYPE_META[form.siteType].description}
                  </p>
                </div>

                <div>
                  <label className="block text-xs font-medium text-[#CBD5E1]">
                    HTTPS / TLS Mode
                  </label>
                  <select
                    value={form.tlsMode}
                    onChange={(e) =>
                      setForm((prev) => ({
                        ...prev,
                        tlsMode: e.target.value as CaddyTlsMode,
                      }))
                    }
                    className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none cursor-pointer"
                  >
                    <option value="auto">Automatic HTTPS (Standard Caddy SSL)</option>
                    <option value="http">Force HTTP-Only (Local / LAN Testing)</option>
                  </select>
                  <p className="mt-1 text-[11px] text-[#64748B]">
                    {form.tlsMode === 'auto'
                      ? 'Caddy provisions and renews Let’s Encrypt TLS certificates automatically.'
                      : 'Prepends http:// so Caddy serves plain HTTP without requesting a certificate.'}
                  </p>
                </div>
              </div>

              {/* Static or PHP Public Website Fields */}
              {(form.siteType === 'static' || form.siteType === 'php') && (
                <div className="rounded-lg border border-[#1E2734] bg-[#0B0F14] p-4 space-y-3.5">
                  <div>
                    <label className="block text-xs font-medium text-[#CBD5E1]">
                      Web Root Directory Path
                    </label>
                    <input
                      type="text"
                      required
                      placeholder="/var/www/example.com"
                      value={form.rootPath}
                      onChange={(e) =>
                        setForm((prev) => ({
                          ...prev,
                          rootPath: e.target.value,
                          rootPathTouched: true,
                        }))
                      }
                      className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#11161D] px-3 py-2 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                    />
                  </div>

                  {form.siteType === 'php' && (
                    <div>
                      <label className="block text-xs font-medium text-[#CBD5E1]">
                        PHP-FPM Socket or Host:Port
                      </label>
                      <input
                        type="text"
                        required
                        placeholder="unix//run/php/php-fpm.sock or localhost:9000"
                        value={form.phpFpmTarget}
                        onChange={(e) =>
                          setForm((prev) => ({ ...prev, phpFpmTarget: e.target.value }))
                        }
                        className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#11161D] px-3 py-2 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                      />
                      <p className="mt-1 text-[11px] text-[#64748B]">
                        Generates <code className="font-mono text-[#CBD5E1]">php_fastcgi</code> +{' '}
                        <code className="font-mono text-[#CBD5E1]">file_server</code> directives.
                      </p>
                    </div>
                  )}

                  <div className="flex flex-col gap-2.5 pt-1">
                    <label className="inline-flex items-center gap-2.5 text-xs text-[#CBD5E1] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={form.autoCreateRoot}
                        onChange={(e) =>
                          setForm((prev) => ({ ...prev, autoCreateRoot: e.target.checked }))
                        }
                        className="h-4 w-4 rounded border-[#334155] bg-[#11161D] accent-[#38BDF8]"
                      />
                      <span>
                        Auto-create folder &amp; default{' '}
                        <code className="font-mono text-[#38BDF8]">
                          {form.siteType === 'php' ? 'index.php' : 'index.html'}
                        </code>{' '}
                        (sets readable <code className="font-mono">www-data</code> /{' '}
                        <code className="font-mono">caddy</code> permissions)
                      </span>
                    </label>

                    <label className="inline-flex items-center gap-2.5 text-xs text-[#CBD5E1] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={form.browse}
                        onChange={(e) =>
                          setForm((prev) => ({ ...prev, browse: e.target.checked }))
                        }
                        className="h-4 w-4 rounded border-[#334155] bg-[#11161D] accent-[#38BDF8]"
                      />
                      <span>
                        Enable directory browsing (<code className="font-mono text-[#CBD5E1]">file_server browse</code>)
                      </span>
                    </label>
                  </div>
                </div>
              )}

              {/* Reverse Proxy Fields */}
              {form.siteType === 'reverse-proxy' && (
                <div className="rounded-lg border border-[#1E2734] bg-[#0B0F14] p-4">
                  <label className="block text-xs font-medium text-[#CBD5E1]">
                    Local Target Host &amp; Port
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="localhost:3000"
                    value={form.proxyTarget}
                    onChange={(e) =>
                      setForm((prev) => ({ ...prev, proxyTarget: e.target.value }))
                    }
                    className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#11161D] px-3 py-2 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                  />
                  <p className="mt-1 text-[11px] text-[#64748B]">
                    Examples: <code className="font-mono">localhost:3000</code>,{' '}
                    <code className="font-mono">127.0.0.1:8080</code>, or{' '}
                    <code className="font-mono">192.168.1.25:9000</code>.
                  </p>
                </div>
              )}

              {/* URL Redirect Fields */}
              {form.siteType === 'redirect' && (
                <div className="rounded-lg border border-[#1E2734] bg-[#0B0F14] p-4 grid grid-cols-1 gap-4 sm:grid-cols-3">
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-medium text-[#CBD5E1]">
                      Destination URL
                    </label>
                    <input
                      type="text"
                      required
                      placeholder="https://destination.example.org"
                      value={form.redirectUrl}
                      onChange={(e) =>
                        setForm((prev) => ({ ...prev, redirectUrl: e.target.value }))
                      }
                      className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#11161D] px-3 py-2 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#CBD5E1]">
                      Redirect Status
                    </label>
                    <select
                      value={form.redirectCode}
                      onChange={(e) =>
                        setForm((prev) => ({
                          ...prev,
                          redirectCode: Number(e.target.value) === 302 ? 302 : 301,
                        }))
                      }
                      className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#11161D] px-3 py-2 text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none cursor-pointer"
                    >
                      <option value={301}>301 Permanent</option>
                      <option value={302}>302 Temporary</option>
                    </select>
                  </div>
                </div>
              )}

              {/* Collapsible Custom Directives Box */}
              <div className="rounded-lg border border-[#1E2734] bg-[#0B0F14] overflow-hidden">
                <button
                  type="button"
                  onClick={() => setShowCustomDirectives((v) => !v)}
                  className="flex w-full items-center justify-between px-4 py-2.5 text-xs font-medium text-[#CBD5E1] hover:bg-[#151C25] cursor-pointer"
                >
                  <span className="inline-flex items-center gap-2">
                    <Code2 className="h-3.5 w-3.5 text-[#38BDF8]" />
                    <span>Custom Directives (Optional Raw Caddyfile Lines)</span>
                  </span>
                  {showCustomDirectives ? (
                    <ChevronDown className="h-3.5 w-3.5 text-[#64748B]" />
                  ) : (
                    <ChevronRight className="h-3.5 w-3.5 text-[#64748B]" />
                  )}
                </button>
                {showCustomDirectives && (
                  <div className="border-t border-[#1E2734] p-4 space-y-2">
                    <textarea
                      rows={4}
                      placeholder={`# Example:\nrequest_body {\n  max_size 50MB\n}\nheader X-Frame-Options "SAMEORIGIN"`}
                      value={form.customDirectives}
                      onChange={(e) =>
                        setForm((prev) => ({ ...prev, customDirectives: e.target.value }))
                      }
                      className="w-full rounded-md border border-[#222B38] bg-[#11161D] px-3 py-2 font-mono text-xs text-[#EEF2F6] placeholder-[#475569] focus:border-[#38BDF8] focus:outline-none"
                    />
                    <p className="text-[11px] text-[#64748B]">
                      Validated via <code className="font-mono">caddy validate</code> before
                      reloading; invalid syntax is automatically reverted.
                    </p>
                  </div>
                )}
              </div>

              {/* Live Generated Snippet Preview */}
              <div className="rounded-lg border border-[#1E2734] bg-[#070A0E] p-3">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-[#64748B] mb-1.5">
                  Site Block Preview (.caddy)
                </div>
                <pre className="font-mono text-[11px] text-[#94A3B8] overflow-x-auto whitespace-pre">
                  {formLivePreview}
                </pre>
              </div>

              {/* Modal Footer */}
              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#1E2734] pt-4">
                <label className="inline-flex items-center gap-2 text-xs text-[#CBD5E1] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={form.enabled}
                    onChange={(e) =>
                      setForm((prev) => ({ ...prev, enabled: e.target.checked }))
                    }
                    className="h-4 w-4 rounded border-[#334155] bg-[#0B0F14] accent-[#22C55E]"
                  />
                  <span>Enable site immediately in sites-enabled/</span>
                </label>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={busyAction === 'save-site'}
                    onClick={() => setModalOpen(false)}
                    className="rounded-md border border-[#263140] bg-[#151C25] px-3.5 py-2 text-xs font-medium text-[#CBD5E1] hover:text-white cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={busyAction === 'save-site'}
                    className="inline-flex items-center gap-1.5 rounded-md bg-[#0284C7] px-4 py-2 text-xs font-medium text-white hover:bg-[#0369A1] disabled:opacity-50 cursor-pointer"
                  >
                    {busyAction === 'save-site' ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <CheckCircle2 className="h-3.5 w-3.5" />
                    )}
                    <span>
                      {busyAction === 'save-site'
                        ? 'Validating & Saving...'
                        : editingSite
                        ? 'Save & Reload Caddy'
                        : 'Create & Reload Caddy'}
                    </span>
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
