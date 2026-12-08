import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Ban,
  Check,
  CheckCircle2,
  Copy,
  Edit3,
  Eye,
  EyeOff,
  FileCode2,
  KeyRound,
  Phone,
  Plus,
  RefreshCw,
  Save,
  Search,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  UploadCloud,
} from 'lucide-react';
import type {
  PbxConfig,
  PbxExtension,
  PbxStateResponse,
  PbxTransport,
} from '../types/dvswitch';
import { authFetch } from '../lib/auth';

interface PbxViewProps {
  onNotice?: (message: string) => void;
  onOpenUfwFirewall?: () => void;
}

type PbxSubTab = 'extensions' | 'firewall-settings' | 'config-files';
type ConfigPreviewFile = 'pjsipConf' | 'extensionsConf' | 'rtpConf';

function generateClientSipPassword(length = 16): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
  const buf = new Uint8Array(length);
  if (typeof window !== 'undefined' && window.crypto?.getRandomValues) {
    window.crypto.getRandomValues(buf);
  } else {
    for (let i = 0; i < length; i++) buf[i] = Math.floor(Math.random() * 256);
  }
  let out = '';
  for (let i = 0; i < length; i++) {
    out += chars[buf[i] % chars.length];
  }
  return out;
}

function suggestNextExtension(extensions: PbxExtension[]): string {
  const used = new Set(extensions.map((e) => e.extension));
  for (let n = 1001; n <= 1999; n++) {
    const s = String(n);
    if (!used.has(s)) return s;
  }
  return '2001';
}

function formatCallerIdPreview(ext: { extension: string; callsign: string; name: string }): string {
  const call = ext.callsign.trim().toUpperCase();
  const name = ext.name.trim();
  const label = call && name ? `${call} - ${name}` : call || name || `Extension ${ext.extension}`;
  return `"${label}" <${ext.extension}>`;
}

export function PbxView({ onNotice, onOpenUfwFirewall }: PbxViewProps) {
  const [state, setState] = useState<PbxStateResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [subTab, setSubTab] = useState<PbxSubTab>('extensions');
  const [busyAction, setBusyAction] = useState<string | null>(null);

  // Add / Edit extension form state
  const [editingId, setEditingId] = useState<string | null>(null);
  const [extNumber, setExtNumber] = useState('1001');
  const [extCallsign, setExtCallsign] = useState('');
  const [extName, setExtName] = useState('');
  const [extSecret, setExtSecret] = useState(() => generateClientSipPassword(16));
  const [extTransport, setExtTransport] = useState<PbxTransport>('udp');
  const [extMaxContacts, setExtMaxContacts] = useState(2);
  const [extNotes, setExtNotes] = useState('');
  const [extEnabled, setExtEnabled] = useState(true);
  const [formError, setFormError] = useState<string | null>(null);

  // Directory filters & visibility
  const [searchQuery, setSearchQuery] = useState('');
  const [revealedSecrets, setRevealedSecrets] = useState<Record<string, boolean>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // Server & Firewall settings draft
  const [draftConfig, setDraftConfig] = useState<PbxConfig | null>(null);
  const [ufwActionLog, setUfwActionLog] = useState<string[] | null>(null);
  const [applyFeedback, setApplyFeedback] = useState<{
    ok: boolean;
    message: string;
    warnings?: string[];
  } | null>(null);

  // Asterisk config preview tab
  const [previewFile, setPreviewFile] = useState<ConfigPreviewFile>('pjsipConf');

  const fetchState = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true);
    setError(null);
    try {
      const res = await authFetch('/api/pbx/state');
      const data = (await res.json().catch(() => ({}))) as PbxStateResponse & { error?: string };
      if (!res.ok) {
        throw new Error(data.error || `HTTP ${res.status}`);
      }
      setState(data);
      setDraftConfig((prev) => prev ?? data.config);
      if (!editingId) {
        setExtNumber((cur) => {
          const exists = data.extensions.some((e) => e.extension === cur);
          return exists || !cur ? suggestNextExtension(data.extensions) : cur;
        });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load Internal PBX state.');
    } finally {
      if (!quiet) setLoading(false);
    }
  }, [editingId]);

  useEffect(() => {
    void fetchState(false);
  }, [fetchState]);

  const resetExtensionForm = (extensionsList: PbxExtension[]) => {
    setEditingId(null);
    setExtNumber(suggestNextExtension(extensionsList));
    setExtCallsign('');
    setExtName('');
    setExtSecret(generateClientSipPassword(16));
    setExtTransport('udp');
    setExtMaxContacts(2);
    setExtNotes('');
    setExtEnabled(true);
    setFormError(null);
  };

  const handleStartEdit = (ext: PbxExtension) => {
    setEditingId(ext.id);
    setExtNumber(ext.extension);
    setExtCallsign(ext.callsign);
    setExtName(ext.name);
    setExtSecret(ext.secret);
    setExtTransport(ext.transport);
    setExtMaxContacts(ext.maxContacts);
    setExtNotes(ext.notes);
    setExtEnabled(ext.enabled);
    setFormError(null);
    setSubTab('extensions');
  };

  const handleSaveExtension = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const trimmedExt = extNumber.trim();
    const trimmedCall = extCallsign.trim().toUpperCase();
    const trimmedName = extName.trim();
    if (!/^\d{3,5}$/.test(trimmedExt)) {
      setFormError('Extension number must be 3 to 5 digits (e.g., 1001).');
      return;
    }
    if (!trimmedCall && !trimmedName) {
      setFormError('Enter an operator Callsign, Name, or both.');
      return;
    }

    setBusyAction('save-ext');
    try {
      const url = editingId
        ? `/api/pbx/extensions/${encodeURIComponent(editingId)}`
        : '/api/pbx/extensions';
      const method = editingId ? 'PUT' : 'POST';
      const res = await authFetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          extension: trimmedExt,
          callsign: trimmedCall,
          name: trimmedName,
          secret: extSecret.trim(),
          transport: extTransport,
          maxContacts: extMaxContacts,
          notes: extNotes.trim(),
          enabled: extEnabled,
        }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        state?: PbxStateResponse;
      };
      if (!res.ok) {
        throw new Error(body.error || `HTTP ${res.status}`);
      }
      if (body.state) {
        setState(body.state);
        resetExtensionForm(body.state.extensions);
      }
      onNotice?.(
        editingId
          ? `Updated extension ${trimmedExt}. Click "Apply to Asterisk" to push changes live.`
          : `Added extension ${trimmedExt} (${[trimmedCall, trimmedName].filter(Boolean).join(' - ')}). Click "Apply to Asterisk" to activate.`
      );
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Unable to save extension.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleToggleExtensionEnabled = async (ext: PbxExtension) => {
    setBusyAction(`toggle-${ext.id}`);
    try {
      const res = await authFetch(`/api/pbx/extensions/${encodeURIComponent(ext.id)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: !ext.enabled }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        error?: string;
        state?: PbxStateResponse;
      };
      if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`);
      if (body.state) setState(body.state);
      onNotice?.(
        `Extension ${ext.extension} ${!ext.enabled ? 'enabled' : 'disabled'}. Apply to Asterisk when ready.`
      );
    } catch (err) {
      onNotice?.(err instanceof Error ? err.message : 'Unable to update extension.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleDeleteExtension = async (ext: PbxExtension) => {
    setBusyAction(`delete-${ext.id}`);
    try {
      const res = await authFetch(`/api/pbx/extensions/${encodeURIComponent(ext.id)}`, {
        method: 'DELETE',
      });
      const body = (await res.json().catch(() => ({}))) as {
        error?: string;
        state?: PbxStateResponse;
      };
      if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`);
      if (body.state) {
        setState(body.state);
        if (editingId === ext.id) {
          resetExtensionForm(body.state.extensions);
        }
      }
      setConfirmDeleteId(null);
      onNotice?.(`Deleted extension ${ext.extension}. Apply to Asterisk to remove from PJSIP.`);
    } catch (err) {
      onNotice?.(err instanceof Error ? err.message : 'Unable to delete extension.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleSaveConfig = async () => {
    if (!draftConfig) return;
    setBusyAction('save-config');
    setError(null);
    try {
      const res = await authFetch('/api/pbx/config', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(draftConfig),
      });
      const body = (await res.json().catch(() => ({}))) as {
        error?: string;
        state?: PbxStateResponse;
      };
      if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`);
      if (body.state) {
        setState(body.state);
        setDraftConfig(body.state.config);
      }
      onNotice?.('Saved Internal PBX settings. Apply to Asterisk and open UFW ports if ports changed.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save PBX settings.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleApplyToAsterisk = async () => {
    setBusyAction('apply');
    setApplyFeedback(null);
    try {
      const res = await authFetch('/api/pbx/apply', { method: 'POST' });
      const body = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        message?: string;
        error?: string;
        warnings?: string[];
        state?: PbxStateResponse;
      };
      if (body.state) setState(body.state);
      const ok = res.ok && body.ok !== false;
      const msg = body.message || body.error || (ok ? 'Applied PBX config.' : 'Apply failed.');
      setApplyFeedback({ ok, message: msg, warnings: body.warnings });
      onNotice?.(msg);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to apply PBX config.';
      setApplyFeedback({ ok: false, message: msg });
      onNotice?.(msg);
    } finally {
      setBusyAction(null);
    }
  };

  const handleOpenUfwPorts = async () => {
    setBusyAction('ufw-open');
    setUfwActionLog(null);
    try {
      // Save config first if ports/CIDR changed in draft
      if (draftConfig && state && JSON.stringify(draftConfig) !== JSON.stringify(state.config)) {
        await authFetch('/api/pbx/config', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(draftConfig),
        });
      }
      const res = await authFetch('/api/pbx/ufw/open', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          from: draftConfig?.allowSourceCidr ?? state?.config.allowSourceCidr ?? 'any',
        }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        message?: string;
        error?: string;
        steps?: string[];
        state?: PbxStateResponse;
      };
      if (body.state) {
        setState(body.state);
        setDraftConfig(body.state.config);
      }
      if (Array.isArray(body.steps)) {
        setUfwActionLog(body.steps);
      }
      const msg = body.message || body.error || 'UFW firewall ports updated.';
      onNotice?.(msg);
    } catch (err) {
      onNotice?.(err instanceof Error ? err.message : 'Failed to open UFW ports for PBX.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleCopyText = async (id: string, text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      onNotice?.(`Copied ${label} to clipboard.`);
      window.setTimeout(() => setCopiedId((cur) => (cur === id ? null : cur)), 1800);
    } catch {
      onNotice?.('Clipboard access blocked by browser.');
    }
  };

  const extensions = state?.extensions ?? [];
  const filteredExtensions = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return extensions;
    return extensions.filter(
      (e) =>
        e.extension.includes(q) ||
        e.callsign.toLowerCase().includes(q) ||
        e.name.toLowerCase().includes(q) ||
        e.notes.toLowerCase().includes(q)
    );
  }, [extensions, searchQuery]);

  const enabledExtCount = extensions.filter((e) => e.enabled).length;
  const registeredCount = Object.values(state?.registrations ?? {}).filter(
    (r) => r.status === 'registered'
  ).length;
  const totalUfwPorts = state?.ufw.ports.length ?? 0;
  const openUfwPorts = (state?.ufw.ports ?? []).filter((p) => p.open).length;
  const hasUnsavedConfig =
    Boolean(draftConfig && state && JSON.stringify(draftConfig) !== JSON.stringify(state.config));

  if (loading && !state) {
    return (
      <div className="space-y-4">
        <div className="h-16 rounded-md border border-[#222B38] bg-[#11161D] animate-pulse" />
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="h-24 rounded-md border border-[#222B38] bg-[#11161D] animate-pulse" />
          ))}
        </div>
        <div className="h-80 rounded-md border border-[#222B38] bg-[#11161D] animate-pulse" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header Bar */}
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#222B38] pb-5">
        <div className="space-y-1">
          <div className="flex items-center gap-2.5">
            <Phone className="h-5 w-5 text-[#38BDF8]" />
            <h1 className="font-display text-xl font-semibold text-[#EEF2F6] tracking-tight">
              Internal PBX
            </h1>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs text-[#94A3B8]">
            <span>Asterisk PJSIP Local Extensions</span>
            <span aria-hidden="true">·</span>
            <span className="text-[#CBD5E1]">No Outside Line (PSTN / Trunks Blocked)</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono text-[#94A3B8]">
              {state?.hostMode === 'live-debian'
                ? state.asteriskRunning
                  ? state.pjsipLoaded
                    ? 'Asterisk PJSIP Active'
                    : 'Asterisk Running (res_pjsip not loaded)'
                  : 'Asterisk Stopped'
                : 'Workbench Preview Mode'}
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => void fetchState(false)}
            disabled={busyAction !== null}
            className="inline-flex items-center gap-1.5 rounded-md border border-[#222B38] bg-[#11161D] px-3 py-2 text-xs font-medium text-[#CBD5E1] hover:border-[#38BDF8] hover:text-[#EEF2F6] disabled:opacity-50 cursor-pointer whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>

          {state && state.ufw.missingCount > 0 && (
            <button
              type="button"
              onClick={() => void handleOpenUfwPorts()}
              disabled={busyAction !== null || state.demoMode}
              className="inline-flex items-center gap-1.5 rounded-md border border-[#D97706]/60 bg-[#261B0D] px-3.5 py-2 text-xs font-medium text-[#FCD34D] hover:border-[#F59E0B] hover:text-[#FEF3C7] disabled:opacity-50 cursor-pointer whitespace-nowrap shrink-0"
            >
              <Shield className="h-3.5 w-3.5" />
              <span>
                {busyAction === 'ufw-open'
                  ? 'Opening UFW Ports...'
                  : `Open ${state.ufw.missingCount} UFW Port${state.ufw.missingCount === 1 ? '' : 's'}`}
              </span>
            </button>
          )}

          <button
            type="button"
            onClick={() => void handleApplyToAsterisk()}
            disabled={busyAction !== null || state?.demoMode}
            className="inline-flex items-center gap-1.5 rounded-md bg-[#0284C7] px-4 py-2 text-xs font-medium text-white hover:bg-[#0369A1] disabled:opacity-50 cursor-pointer whitespace-nowrap shrink-0"
          >
            <UploadCloud className="h-3.5 w-3.5" />
            <span>{busyAction === 'apply' ? 'Applying...' : 'Apply to Asterisk'}</span>
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-md border border-[#DC2626]/50 bg-[#261114] px-4 py-3 text-xs text-[#FCA5A5] flex items-center gap-2.5">
          <AlertTriangle className="h-4 w-4 shrink-0 text-[#F87171]" />
          <span>{error}</span>
        </div>
      )}

      {applyFeedback && (
        <div
          className={`rounded-md border px-4 py-3 text-xs space-y-1 ${
            applyFeedback.ok
              ? 'border-[#16A34A]/45 bg-[#0F2217] text-[#86EFAC]'
              : 'border-[#DC2626]/50 bg-[#261114] text-[#FCA5A5]'
          }`}
        >
          <div className="flex items-center gap-2 font-medium">
            {applyFeedback.ok ? (
              <CheckCircle2 className="h-4 w-4 shrink-0 text-[#4ADE80]" />
            ) : (
              <AlertTriangle className="h-4 w-4 shrink-0 text-[#F87171]" />
            )}
            <span>{applyFeedback.message}</span>
          </div>
          {applyFeedback.warnings && applyFeedback.warnings.length > 0 && (
            <div className="pl-6 text-[11px] text-[#FCD34D]">
              {applyFeedback.warnings.join(' · ')}
            </div>
          )}
        </div>
      )}

      {/* 4-Column KPI Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-md border border-[#222B38] bg-[#11161D] p-4">
          <div className="text-xs text-[#94A3B8]">Phone Extensions</div>
          <div className="mt-1.5 font-mono text-2xl font-semibold text-[#EEF2F6] tabular-nums">
            {enabledExtCount}{' '}
            <span className="text-sm font-normal text-[#64748B]">/ {extensions.length}</span>
          </div>
          <div className="mt-1 text-xs text-[#64748B] tabular-nums">
            {state?.hostMode === 'live-debian' && state.asteriskRunning
              ? `${registeredCount} registered live`
              : 'Internal SIP directory'}
          </div>
        </div>

        <div className="rounded-md border border-[#222B38] bg-[#11161D] p-4">
          <div className="text-xs text-[#94A3B8]">SIP Registrar</div>
          <div className="mt-1.5 font-mono text-lg font-semibold text-[#EEF2F6] tabular-nums truncate">
            {state?.hostIp || '127.0.0.1'}:{state?.config.sipPort ?? 5060}
          </div>
          <div className="mt-1 text-xs text-[#64748B] font-mono tabular-nums">
            {state?.config.enableTcp ? 'UDP + TCP' : 'UDP'} · RTP {state?.config.rtpStartPort ?? 10000}–{state?.config.rtpEndPort ?? 20000}
          </div>
        </div>

        <div className="rounded-md border border-[#222B38] bg-[#11161D] p-4">
          <div className="text-xs text-[#94A3B8]">UFW Firewall Ports</div>
          <div
            className={`mt-1.5 font-mono text-2xl font-semibold tabular-nums ${
              totalUfwPorts > 0 && openUfwPorts === totalUfwPorts
                ? 'text-[#4ADE80]'
                : 'text-[#FCD34D]'
            }`}
          >
            {openUfwPorts}{' '}
            <span className="text-sm font-normal text-[#64748B]">/ {totalUfwPorts} Open</span>
          </div>
          <div className="mt-1 text-xs text-[#64748B]">
            {state?.ufw.active ? 'UFW active' : 'UFW inactive'} · Source:{' '}
            <span className="font-mono text-[#94A3B8]">
              {state?.config.allowSourceCidr || 'any'}
            </span>
          </div>
        </div>

        <div className="rounded-md border border-[#222B38] bg-[#11161D] p-4">
          <div className="text-xs text-[#94A3B8]">Outside Line / PSTN</div>
          <div className="mt-1.5 flex items-center gap-2 text-lg font-semibold text-[#EEF2F6]">
            <Ban className="h-4 w-4 text-[#F87171] shrink-0" />
            <span>Disabled</span>
          </div>
          <div className="mt-1 text-xs text-[#64748B]">
            No trunks · Extension-to-extension only
          </div>
        </div>
      </div>

      {/* Sub-Navigation Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#222B38]">
        <div role="tablist" aria-label="Internal PBX Sections" className="flex items-center gap-1">
          {[
            { id: 'extensions' as PbxSubTab, label: `Phone Extensions (${extensions.length})`, icon: Phone },
            {
              id: 'firewall-settings' as PbxSubTab,
              label:
                state && state.ufw.missingCount > 0
                  ? `UFW Ports & Settings (${state.ufw.missingCount} closed)`
                  : 'UFW Ports & Settings',
              icon: Shield,
            },
            { id: 'config-files' as PbxSubTab, label: 'Asterisk Config Preview', icon: FileCode2 },
          ].map((tab) => {
            const Icon = tab.icon;
            const active = subTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setSubTab(tab.id)}
                className={`inline-flex items-center gap-2 border-b-2 px-3.5 py-2.5 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  active
                    ? 'border-[#38BDF8] text-[#EEF2F6]'
                    : 'border-transparent text-[#94A3B8] hover:text-[#EEF2F6]'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        {state?.lastAppliedAt && (
          <span className="font-mono text-[11px] text-[#64748B] pb-2 tabular-nums">
            Last applied {new Date(state.lastAppliedAt).toLocaleString()}
          </span>
        )}
      </div>

      {/* ================================================================== */}
      {/* SUB-TAB 1: PHONE EXTENSIONS                                        */}
      {/* ================================================================== */}
      {subTab === 'extensions' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
          {/* Add / Edit Extension Panel */}
          <form
            onSubmit={handleSaveExtension}
            className="xl:col-span-4 rounded-md border border-[#222B38] bg-[#11161D] p-5 space-y-4"
          >
            <div className="flex items-center justify-between gap-2 border-b border-[#1E2734] pb-3">
              <div>
                <h2 className="text-sm font-semibold text-[#EEF2F6]">
                  {editingId ? `Edit Extension ${extNumber}` : 'Add Phone Extension'}
                </h2>
                <p className="mt-0.5 text-xs text-[#94A3B8]">
                  Assign a local extension with operator callsign and name.
                </p>
              </div>
              {editingId && (
                <button
                  type="button"
                  onClick={() => resetExtensionForm(extensions)}
                  className="text-xs text-[#94A3B8] hover:text-[#EEF2F6] cursor-pointer"
                >
                  Cancel
                </button>
              )}
            </div>

            {formError && (
              <div className="rounded border border-[#DC2626]/50 bg-[#261114] px-3 py-2 text-xs text-[#FCA5A5]">
                {formError}
              </div>
            )}

            <div className="grid grid-cols-2 gap-3">
              <label className="block space-y-1">
                <span className="text-xs font-medium text-[#CBD5E1]">Extension Number</span>
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={5}
                  value={extNumber}
                  onChange={(e) => setExtNumber(e.target.value.replace(/\D/g, '').slice(0, 5))}
                  placeholder="1001"
                  required
                  className="w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-sm text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none tabular-nums"
                />
              </label>

              <label className="block space-y-1">
                <span className="text-xs font-medium text-[#CBD5E1]">Callsign</span>
                <input
                  type="text"
                  maxLength={16}
                  value={extCallsign}
                  onChange={(e) =>
                    setExtCallsign(e.target.value.toUpperCase().replace(/[^A-Z0-9/-]/g, ''))
                  }
                  placeholder="KE6UPI"
                  className="w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-sm text-[#EEF2F6] uppercase focus:border-[#38BDF8] focus:outline-none"
                />
              </label>
            </div>

            <label className="block space-y-1">
              <span className="text-xs font-medium text-[#CBD5E1]">Operator Name</span>
              <input
                type="text"
                maxLength={48}
                value={extName}
                onChange={(e) => setExtName(e.target.value)}
                placeholder="John Smith (Shack Desk)"
                className="w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 text-sm text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
              />
            </label>

            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-[#CBD5E1]">SIP Password (Secret)</span>
                <button
                  type="button"
                  onClick={() => setExtSecret(generateClientSipPassword(16))}
                  className="inline-flex items-center gap-1 text-[11px] text-[#38BDF8] hover:text-[#7DD3FC] cursor-pointer"
                >
                  <KeyRound className="h-3 w-3" />
                  <span>Generate</span>
                </button>
              </div>
              <input
                type="text"
                maxLength={64}
                value={extSecret}
                onChange={(e) => setExtSecret(e.target.value)}
                required
                className="w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <label className="block space-y-1">
                <span className="text-xs font-medium text-[#CBD5E1]">Transport</span>
                <select
                  value={extTransport}
                  onChange={(e) => setExtTransport(e.target.value === 'tcp' ? 'tcp' : 'udp')}
                  className="w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                >
                  <option value="udp">UDP (Standard)</option>
                  <option value="tcp">TCP</option>
                </select>
              </label>

              <label className="block space-y-1">
                <span className="text-xs font-medium text-[#CBD5E1]">Max Devices</span>
                <input
                  type="number"
                  min={1}
                  max={5}
                  value={extMaxContacts}
                  onChange={(e) =>
                    setExtMaxContacts(Math.max(1, Math.min(5, Number(e.target.value) || 2)))
                  }
                  className="w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none tabular-nums"
                />
              </label>
            </div>

            <label className="block space-y-1">
              <span className="text-xs font-medium text-[#CBD5E1]">Device / Location Note (Optional)</span>
              <input
                type="text"
                maxLength={96}
                value={extNotes}
                onChange={(e) => setExtNotes(e.target.value)}
                placeholder="Yealink T46S, Linphone Mobile, EOC Desk..."
                className="w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
              />
            </label>

            <label className="flex items-center justify-between pt-1 cursor-pointer">
              <span className="text-xs text-[#CBD5E1]">Extension Enabled</span>
              <input
                type="checkbox"
                checked={extEnabled}
                onChange={(e) => setExtEnabled(e.target.checked)}
                className="h-4 w-4 accent-[#0284C7] cursor-pointer"
              />
            </label>

            <div className="border-t border-[#1E2734] pt-3 text-[11px] text-[#94A3B8] space-y-1">
              <div>
                Caller ID Preview:{' '}
                <span className="font-mono text-[#CBD5E1]">
                  {formatCallerIdPreview({
                    extension: extNumber || '1001',
                    callsign: extCallsign,
                    name: extName,
                  })}
                </span>
              </div>
              <div className="text-[#64748B]">
                Context: <span className="font-mono">dvswitch-pbx-internal</span> (internal only)
              </div>
            </div>

            <button
              type="submit"
              disabled={busyAction !== null || state?.demoMode}
              className="w-full inline-flex items-center justify-center gap-2 rounded-md bg-[#0284C7] px-4 py-2.5 text-xs font-medium text-white hover:bg-[#0369A1] disabled:opacity-50 cursor-pointer"
            >
              {editingId ? <Save className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
              <span>
                {busyAction === 'save-ext'
                  ? 'Saving...'
                  : editingId
                  ? 'Save Extension Changes'
                  : 'Add Phone Extension'}
              </span>
            </button>
          </form>

          {/* Extensions Directory Table */}
          <div className="xl:col-span-8 rounded-md border border-[#222B38] bg-[#11161D] overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#222B38] px-5 py-3.5">
              <div>
                <h2 className="text-sm font-semibold text-[#EEF2F6]">
                  Internal Extensions Directory
                </h2>
                <div className="mt-0.5 text-xs text-[#64748B]">
                  Feature codes: <span className="font-mono text-[#94A3B8]">*43</span> Echo Test ·{' '}
                  <span className="font-mono text-[#94A3B8]">*65</span> Read Extension · PSTN outbound blocked
                </div>
              </div>

              <div className="relative w-full sm:w-56">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[#64748B]" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search ext, callsign, name..."
                  className="w-full rounded-md border border-[#222B38] bg-[#0B0F14] pl-8 pr-3 py-1.5 text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                />
              </div>
            </div>

            {filteredExtensions.length === 0 ? (
              <div className="px-6 py-12 text-center space-y-2">
                <Phone className="h-7 w-7 text-[#475569] mx-auto" />
                <div className="text-sm font-medium text-[#CBD5E1]">
                  {extensions.length === 0
                    ? 'No phone extensions configured yet'
                    : 'No extensions match your search'}
                </div>
                <p className="text-xs text-[#64748B] max-w-md mx-auto">
                  {extensions.length === 0
                    ? 'Add your first operator extension on the left with a callsign, name, and extension number (e.g., 1001), then click Apply to Asterisk and open the SIP/RTP ports in UFW.'
                    : 'Try clearing your search filter to view all configured extensions.'}
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-[#222B38] bg-[#0D1218] text-[11px] font-medium text-[#94A3B8]">
                      <th className="px-4 py-2.5">Ext.</th>
                      <th className="px-4 py-2.5">Callsign &amp; Operator</th>
                      <th className="px-4 py-2.5">SIP Credentials</th>
                      <th className="px-4 py-2.5">Registration</th>
                      <th className="px-4 py-2.5 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#1E2734] text-xs">
                    {filteredExtensions.map((ext) => {
                      const reg = state?.registrations[ext.extension];
                      const revealed = Boolean(revealedSecrets[ext.id]);
                      const sipServer = `${state?.hostIp || '127.0.0.1'}:${state?.config.sipPort ?? 5060}`;
                      const setupText = `SIP Server: ${sipServer}\nUsername / Extension: ${ext.extension}\nPassword: ${ext.secret}\nCaller ID: ${formatCallerIdPreview(ext)}\nTransport: ${ext.transport.toUpperCase()}`;

                      return (
                        <tr
                          key={ext.id}
                          className={`hover:bg-[#161D27]/60 ${!ext.enabled ? 'opacity-60' : ''}`}
                        >
                          <td className="px-4 py-3 align-top">
                            <div className="font-mono text-sm font-semibold text-[#38BDF8] tabular-nums">
                              {ext.extension}
                            </div>
                            <div className="font-mono text-[11px] text-[#64748B]">
                              {ext.transport.toUpperCase()} · {ext.maxContacts}x
                            </div>
                          </td>

                          <td className="px-4 py-3 align-top">
                            <div className="font-medium text-[#EEF2F6]">
                              {ext.callsign ? (
                                <span className="font-mono text-[#EEF2F6]">{ext.callsign}</span>
                              ) : null}
                              {ext.callsign && ext.name ? (
                                <span className="mx-1.5 text-[#475569]">·</span>
                              ) : null}
                              <span>{ext.name}</span>
                            </div>
                            {ext.notes && (
                              <div className="mt-0.5 text-[11px] text-[#94A3B8]">{ext.notes}</div>
                            )}
                          </td>

                          <td className="px-4 py-3 align-top font-mono text-[11px]">
                            <div className="text-[#94A3B8] tabular-nums">{sipServer}</div>
                            <div className="mt-1 flex items-center gap-1.5">
                              <span className="text-[#CBD5E1]">
                                {revealed ? ext.secret : '••••••••••••'}
                              </span>
                              <button
                                type="button"
                                onClick={() =>
                                  setRevealedSecrets((prev) => ({
                                    ...prev,
                                    [ext.id]: !prev[ext.id],
                                  }))
                                }
                                title={revealed ? 'Hide SIP password' : 'Show SIP password'}
                                className="text-[#64748B] hover:text-[#EEF2F6] cursor-pointer p-0.5"
                              >
                                {revealed ? (
                                  <EyeOff className="h-3.5 w-3.5" />
                                ) : (
                                  <Eye className="h-3.5 w-3.5" />
                                )}
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  void handleCopyText(
                                    `cred-${ext.id}`,
                                    setupText,
                                    `SIP setup for ext ${ext.extension}`
                                  )
                                }
                                title="Copy full SIP phone configuration"
                                className="inline-flex items-center gap-1 text-[#38BDF8] hover:text-[#7DD3FC] cursor-pointer pl-1"
                              >
                                {copiedId === `cred-${ext.id}` ? (
                                  <Check className="h-3 w-3 text-[#4ADE80]" />
                                ) : (
                                  <Copy className="h-3 w-3" />
                                )}
                                <span className="font-sans text-[11px]">Copy Setup</span>
                              </button>
                            </div>
                          </td>

                          <td className="px-4 py-3 align-top">
                            {!ext.enabled ? (
                              <span className="text-[#64748B]">Disabled</span>
                            ) : reg?.status === 'registered' ? (
                              <div>
                                <div className="font-medium text-[#4ADE80]">Registered</div>
                                {reg.rttMs !== null && (
                                  <div className="font-mono text-[11px] text-[#64748B] tabular-nums">
                                    {reg.rttMs} ms
                                  </div>
                                )}
                              </div>
                            ) : state?.hostMode === 'workbench' ? (
                              <span className="text-[#94A3B8]">Workbench</span>
                            ) : (
                              <span className="text-[#94A3B8]">Offline</span>
                            )}
                          </td>

                          <td className="px-4 py-3 align-top text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => void handleToggleExtensionEnabled(ext)}
                                disabled={busyAction !== null || state?.demoMode}
                                className="rounded border border-[#222B38] bg-[#0B0F14] px-2 py-1 text-[11px] text-[#CBD5E1] hover:border-[#38BDF8] hover:text-[#EEF2F6] disabled:opacity-50 cursor-pointer"
                              >
                                {ext.enabled ? 'Disable' : 'Enable'}
                              </button>
                              <button
                                type="button"
                                onClick={() => handleStartEdit(ext)}
                                disabled={busyAction !== null}
                                title="Edit extension"
                                className="rounded border border-[#222B38] bg-[#0B0F14] p-1.5 text-[#CBD5E1] hover:border-[#38BDF8] hover:text-[#EEF2F6] cursor-pointer"
                              >
                                <Edit3 className="h-3.5 w-3.5" />
                              </button>
                              {confirmDeleteId === ext.id ? (
                                <button
                                  type="button"
                                  onClick={() => void handleDeleteExtension(ext)}
                                  disabled={busyAction !== null}
                                  className="rounded border border-[#DC2626] bg-[#261114] px-2 py-1 text-[11px] font-medium text-[#FCA5A5] hover:bg-[#DC2626]/30 cursor-pointer"
                                >
                                  Confirm
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteId(ext.id)}
                                  disabled={busyAction !== null || state?.demoMode}
                                  title="Delete extension"
                                  className="rounded border border-[#222B38] bg-[#0B0F14] p-1.5 text-[#94A3B8] hover:border-[#DC2626] hover:text-[#F87171] cursor-pointer"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ================================================================== */}
      {/* SUB-TAB 2: UFW FIREWALL PORTS & PBX SERVER SETTINGS                */}
      {/* ================================================================== */}
      {subTab === 'firewall-settings' && draftConfig && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* UFW Ports Control Panel */}
          <section className="lg:col-span-6 rounded-md border border-[#222B38] bg-[#11161D] p-5 space-y-4">
            <div className="flex items-start justify-between gap-3 border-b border-[#1E2734] pb-3.5">
              <div>
                <h2 className="text-sm font-semibold text-[#EEF2F6] flex items-center gap-2">
                  <Shield className="h-4 w-4 text-[#38BDF8]" />
                  <span>UFW Firewall Ports for Internal PBX</span>
                </h2>
                <p className="mt-1 text-xs text-[#94A3B8]">
                  Open required SIP signaling and RTP voice ports in UFW so desk phones and softphones can register.
                </p>
              </div>
              {onOpenUfwFirewall && (
                <button
                  type="button"
                  onClick={onOpenUfwFirewall}
                  className="text-xs text-[#38BDF8] hover:text-[#7DD3FC] cursor-pointer whitespace-nowrap shrink-0"
                >
                  Full UFW Manager
                </button>
              )}
            </div>

            <div className="divide-y divide-[#1E2734] rounded-md border border-[#1E2734] bg-[#0B0F14]">
              {(state?.ufw.ports ?? []).length === 0 ? (
                <div className="px-4 py-4 text-xs text-[#94A3B8]">
                  Enable the Internal PBX server to view required SIP and RTP firewall ports.
                </div>
              ) : (
                (state?.ufw.ports ?? []).map((p) => (
                  <div
                    key={`${p.portSpec}-${p.proto}`}
                    className="flex items-center justify-between gap-3 px-4 py-3 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="font-medium text-[#EEF2F6]">{p.label}</div>
                      <div className="mt-0.5 font-mono text-[11px] text-[#64748B] tabular-nums">
                        {p.portSpec}/{p.proto} · {p.comment}
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {p.open ? (
                        <span className="inline-flex items-center gap-1 font-mono text-[11px] font-medium text-[#4ADE80]">
                          <ShieldCheck className="h-3.5 w-3.5" />
                          <span>OPEN{p.matchedRuleNum ? ` (#${p.matchedRuleNum})` : ''}</span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 font-mono text-[11px] font-medium text-[#FCD34D]">
                          <ShieldAlert className="h-3.5 w-3.5" />
                          <span>MISSING</span>
                        </span>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>

            <div className="space-y-2 pt-1">
              <label className="block space-y-1">
                <span className="text-xs font-medium text-[#CBD5E1]">
                  Allowed Source IP / Subnet (UFW From Filter)
                </span>
                <input
                  type="text"
                  value={draftConfig.allowSourceCidr}
                  onChange={(e) =>
                    setDraftConfig((prev) =>
                      prev ? { ...prev, allowSourceCidr: e.target.value } : prev
                    )
                  }
                  placeholder="any or 192.168.1.0/24"
                  className="w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                />
              </label>

              <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                <span className="text-[#64748B]">Presets:</span>
                {['any', '192.168.0.0/16', '10.0.0.0/8', '172.16.0.0/12'].map((cidr) => (
                  <button
                    key={cidr}
                    type="button"
                    onClick={() =>
                      setDraftConfig((prev) =>
                        prev ? { ...prev, allowSourceCidr: cidr } : prev
                      )
                    }
                    className={`rounded border px-2 py-0.5 font-mono cursor-pointer ${
                      draftConfig.allowSourceCidr === cidr
                        ? 'border-[#38BDF8] bg-[#0C2538] text-[#7DD3FC]'
                        : 'border-[#222B38] bg-[#0B0F14] text-[#94A3B8] hover:text-[#EEF2F6]'
                    }`}
                  >
                    {cidr}
                  </button>
                ))}
              </div>
              <p className="text-[11px] text-[#64748B]">
                Restricting to your local LAN or VPN subnet is recommended for internal-only PBX extensions.
              </p>
            </div>

            <button
              type="button"
              onClick={() => void handleOpenUfwPorts()}
              disabled={busyAction !== null || state?.demoMode}
              className="w-full inline-flex items-center justify-center gap-2 rounded-md bg-[#0284C7] px-4 py-2.5 text-xs font-medium text-white hover:bg-[#0369A1] disabled:opacity-50 cursor-pointer"
            >
              <Shield className="h-3.5 w-3.5" />
              <span>
                {busyAction === 'ufw-open'
                  ? 'Opening PBX Ports in UFW...'
                  : 'Open PBX Ports in UFW'}
              </span>
            </button>

            {ufwActionLog && ufwActionLog.length > 0 && (
              <div className="rounded-md border border-[#1E2734] bg-[#0B0F14] p-3 font-mono text-[11px] text-[#94A3B8] space-y-1">
                {ufwActionLog.map((line, i) => (
                  <div key={i}>{line}</div>
                ))}
              </div>
            )}
          </section>

          {/* PBX Server & Network Settings */}
          <section className="lg:col-span-6 rounded-md border border-[#222B38] bg-[#11161D] p-5 space-y-4">
            <div className="border-b border-[#1E2734] pb-3.5">
              <h2 className="text-sm font-semibold text-[#EEF2F6]">PBX Server &amp; Network Settings</h2>
              <p className="mt-1 text-xs text-[#94A3B8]">
                Configure Asterisk PJSIP signaling, RTP audio ports, and NAT subnets.
              </p>
            </div>

            <label className="flex items-start justify-between gap-4 rounded border border-[#1E2734] bg-[#0B0F14] p-3.5 cursor-pointer">
              <div>
                <div className="text-xs font-medium text-[#EEF2F6]">Enable Internal PBX</div>
                <div className="text-[11px] text-[#94A3B8]">
                  Generates PJSIP endpoints and internal dialplan in Asterisk.
                </div>
              </div>
              <input
                type="checkbox"
                checked={draftConfig.enabled}
                onChange={(e) =>
                  setDraftConfig((prev) => (prev ? { ...prev, enabled: e.target.checked } : prev))
                }
                className="mt-0.5 h-4 w-4 accent-[#0284C7] cursor-pointer"
              />
            </label>

            <div className="grid grid-cols-2 gap-3">
              <label className="block space-y-1">
                <span className="text-xs font-medium text-[#CBD5E1]">SIP Port (Default 5060)</span>
                <input
                  type="number"
                  min={1024}
                  max={65535}
                  value={draftConfig.sipPort}
                  onChange={(e) =>
                    setDraftConfig((prev) =>
                      prev ? { ...prev, sipPort: Number(e.target.value) || 5060 } : prev
                    )
                  }
                  className="w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none tabular-nums"
                />
              </label>

              <label className="block space-y-1">
                <span className="text-xs font-medium text-[#CBD5E1]">Ring Timeout (Seconds)</span>
                <input
                  type="number"
                  min={10}
                  max={120}
                  value={draftConfig.ringTimeoutSec}
                  onChange={(e) =>
                    setDraftConfig((prev) =>
                      prev ? { ...prev, ringTimeoutSec: Number(e.target.value) || 30 } : prev
                    )
                  }
                  className="w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none tabular-nums"
                />
              </label>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <label className="block space-y-1">
                <span className="text-xs font-medium text-[#CBD5E1]">RTP Start Port (UDP)</span>
                <input
                  type="number"
                  min={1024}
                  max={65400}
                  value={draftConfig.rtpStartPort}
                  onChange={(e) =>
                    setDraftConfig((prev) =>
                      prev ? { ...prev, rtpStartPort: Number(e.target.value) || 10000 } : prev
                    )
                  }
                  className="w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none tabular-nums"
                />
              </label>

              <label className="block space-y-1">
                <span className="text-xs font-medium text-[#CBD5E1]">RTP End Port (UDP)</span>
                <input
                  type="number"
                  min={1044}
                  max={65535}
                  value={draftConfig.rtpEndPort}
                  onChange={(e) =>
                    setDraftConfig((prev) =>
                      prev ? { ...prev, rtpEndPort: Number(e.target.value) || 20000 } : prev
                    )
                  }
                  className="w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none tabular-nums"
                />
              </label>
            </div>

            <label className="flex items-center justify-between gap-3 cursor-pointer">
              <div>
                <div className="text-xs font-medium text-[#CBD5E1]">Also Enable SIP over TCP</div>
                <div className="text-[11px] text-[#64748B]">
                  Adds a TCP transport and UFW rule on port {draftConfig.sipPort}/tcp in addition to UDP.
                </div>
              </div>
              <input
                type="checkbox"
                checked={draftConfig.enableTcp}
                onChange={(e) =>
                  setDraftConfig((prev) =>
                    prev ? { ...prev, enableTcp: e.target.checked } : prev
                  )
                }
                className="h-4 w-4 accent-[#0284C7] cursor-pointer"
              />
            </label>

            <label className="block space-y-1">
              <span className="text-xs font-medium text-[#CBD5E1]">
                Local Networks (PJSIP local_net)
              </span>
              <input
                type="text"
                value={draftConfig.localNet}
                onChange={(e) =>
                  setDraftConfig((prev) => (prev ? { ...prev, localNet: e.target.value } : prev))
                }
                placeholder="192.168.0.0/16,10.0.0.0/8,172.16.0.0/12"
                className="w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
              />
            </label>

            <label className="block space-y-1">
              <span className="text-xs font-medium text-[#CBD5E1]">
                External IP / FQDN for NAT (Optional — Blank for LAN-only)
              </span>
              <input
                type="text"
                value={draftConfig.externalAddress}
                onChange={(e) =>
                  setDraftConfig((prev) =>
                    prev ? { ...prev, externalAddress: e.target.value } : prev
                  )
                }
                placeholder="Leave empty for local LAN / VPN phones"
                className="w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
              />
            </label>

            <div className="rounded-md border border-[#1E2734] bg-[#0B0F14] px-3.5 py-3 text-xs text-[#94A3B8] space-y-1">
              <div className="flex items-center gap-2 font-medium text-[#EEF2F6]">
                <Ban className="h-3.5 w-3.5 text-[#F87171]" />
                <span>Strictly Internal Policy (No PSTN / No Trunks)</span>
              </div>
              <p className="text-[11px] leading-relaxed">
                Outbound trunks, SIP providers, and PSTN dial patterns (9+, 10-digit, 11-digit, 011+) are permanently blocked in the generated dialplan. Only local extensions and internal test codes (*43, *65) are routable.
              </p>
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-1">
              {hasUnsavedConfig && (
                <span className="text-[11px] text-[#FCD34D]">Unsaved changes</span>
              )}
              <button
                type="button"
                onClick={() => void handleSaveConfig()}
                disabled={busyAction !== null || state?.demoMode}
                className="inline-flex items-center gap-1.5 rounded-md bg-[#0284C7] px-4 py-2 text-xs font-medium text-white hover:bg-[#0369A1] disabled:opacity-50 cursor-pointer"
              >
                <Save className="h-3.5 w-3.5" />
                <span>{busyAction === 'save-config' ? 'Saving...' : 'Save PBX Settings'}</span>
              </button>
            </div>
          </section>
        </div>
      )}

      {/* ================================================================== */}
      {/* SUB-TAB 3: ASTERISK CONFIG PREVIEW                                 */}
      {/* ================================================================== */}
      {subTab === 'config-files' && state && (
        <div className="rounded-md border border-[#222B38] bg-[#11161D] overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#222B38] px-4 py-3">
            <div className="flex flex-wrap items-center gap-1">
              {(
                [
                  { id: 'pjsipConf', label: '/etc/asterisk/pjsip.d/dvswitch-pbx.conf' },
                  { id: 'extensionsConf', label: '/etc/asterisk/extensions.d/dvswitch-pbx.conf' },
                  { id: 'rtpConf', label: '/etc/asterisk/rtp.conf' },
                ] as const
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setPreviewFile(f.id)}
                  className={`rounded-md px-3 py-1.5 font-mono text-xs cursor-pointer ${
                    previewFile === f.id
                      ? 'bg-[#0C2538] text-[#7DD3FC]'
                      : 'text-[#94A3B8] hover:text-[#EEF2F6]'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() =>
                void handleCopyText(
                  `cfg-${previewFile}`,
                  state.generatedFiles[previewFile],
                  previewFile
                )
              }
              className="inline-flex items-center gap-1.5 rounded border border-[#222B38] bg-[#0B0F14] px-3 py-1.5 text-xs text-[#CBD5E1] hover:border-[#38BDF8] hover:text-[#EEF2F6] cursor-pointer"
            >
              {copiedId === `cfg-${previewFile}` ? (
                <Check className="h-3.5 w-3.5 text-[#4ADE80]" />
              ) : (
                <Copy className="h-3.5 w-3.5" />
              )}
              <span>Copy File</span>
            </button>
          </div>

          <pre className="p-5 overflow-x-auto bg-[#0B0F14] font-mono text-xs text-[#CBD5E1] leading-relaxed max-h-[540px] overflow-y-auto">
            {state.generatedFiles[previewFile]}
          </pre>
        </div>
      )}
    </div>
  );
}
