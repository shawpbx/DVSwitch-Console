import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  Edit3,
  Globe,
  Plus,
  RefreshCw,
  RotateCw,
  Server,
  ShieldCheck,
  Trash2,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import type {
  AnnouncementStateResponse,
  RemoteSiteRegistration,
} from '../types/dvswitch';
import { authFetch } from '../lib/auth';

interface NodeSyncPanelProps {
  onNotice?: (message: string) => void;
  onSyncChanged?: () => void;
}

export function NodeSyncPanel({ onNotice, onSyncChanged }: NodeSyncPanelProps) {
  const [stateData, setStateData] = useState<AnnouncementStateResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Primary Hub state
  const [primaryUrlDraft, setPrimaryUrlDraft] = useState('');
  const [newSiteName, setNewSiteName] = useState('');
  const [newSiteManualNodesText, setNewSiteManualNodesText] = useState('');
  const [addingSite, setAddingSite] = useState(false);
  const [editingSite, setEditingSite] = useState<RemoteSiteRegistration | null>(null);
  const [editSiteName, setEditSiteName] = useState('');
  const [editSiteNodesText, setEditSiteNodesText] = useState('');
  const [copiedSiteId, setCopiedSiteId] = useState<string | null>(null);

  // Satellite Pull state
  const [satPrimaryUrl, setSatPrimaryUrl] = useState('');
  const [satPairingToken, setSatPairingToken] = useState('');
  const [satSelectedLocalNodes, setSatSelectedLocalNodes] = useState<string[]>([]);
  const [satPollInterval, setSatPollInterval] = useState(10);
  const [satAllowSelfSigned, setSatAllowSelfSigned] = useState(true);
  const [testingSatSync, setTestingSatSync] = useState(false);
  const satFormInitRef = useRef(false);

  const loadSyncState = useCallback(async (silent = false, syncSatForm = false) => {
    if (!silent) {
      setRefreshing(true);
      setError(null);
    }
    try {
      const res = await authFetch('/api/announcements/state', { cache: 'no-store' });
      const body = (await res.json().catch(() => ({}))) as AnnouncementStateResponse & {
        error?: string;
      };
      if (!res.ok) {
        throw new Error(body.error || `HTTP ${res.status}`);
      }
      setStateData(body);
      setPrimaryUrlDraft((prev) => prev || body.sync.primaryPublicUrl || '');
      if (!satFormInitRef.current || syncSatForm) {
        satFormInitRef.current = true;
        setSatPrimaryUrl(body.sync.satellite.primaryUrl || '');
        setSatPairingToken(body.sync.satellite.pairingToken || '');
        setSatPollInterval(body.sync.satellite.pollIntervalSec || 10);
        setSatAllowSelfSigned(body.sync.satellite.allowSelfSignedTls !== false);
        setSatSelectedLocalNodes(
          body.sync.satellite.selectedLocalNodes.length > 0
            ? body.sync.satellite.selectedLocalNodes
            : body.localDiscoveredNodes.map((n) => n.node)
        );
      }
      setError(null);
    } catch (err) {
      if (!silent) {
        setError((err as Error).message || 'Unable to load Node Sync configuration.');
      }
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void loadSyncState(false, true);
    const timer = window.setInterval(() => {
      void loadSyncState(true, false);
    }, 10000);
    return () => window.clearInterval(timer);
  }, [loadSyncState]);

  const parseManualNodesText = (raw: string) => {
    return raw
      .split(/[\n,]+/)
      .map((entry) => entry.trim())
      .filter(Boolean)
      .map((entry) => {
        const [nodePart, slugPart] = entry.split(/[:/|\s]+/);
        const node = (nodePart ?? '').replace(/\D/g, '');
        const slug = (slugPart ?? `node_${node}`).replace(/[^a-zA-Z0-9_-]/g, '_');
        return { node, slug };
      })
      .filter((x) => x.node.length > 0);
  };

  const handleSwitchSyncMode = async (mode: 'primary' | 'satellite') => {
    const res = await authFetch('/api/announcements/sync/config', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode, primaryPublicUrl: primaryUrlDraft.trim() || undefined }),
    });
    if (res.ok) {
      onNotice?.(
        `Switched Console Sync to ${mode === 'primary' ? 'Primary (Hub)' : 'Satellite (Pull)'} mode.`
      );
      await loadSyncState(true, true);
      onSyncChanged?.();
    } else {
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      onNotice?.(data.error || 'Unable to switch sync mode.');
    }
  };

  const handleSavePrimaryUrl = async () => {
    const res = await authFetch('/api/announcements/sync/config', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ primaryPublicUrl: primaryUrlDraft.trim() }),
    });
    const data = (await res.json().catch(() => ({}))) as {
      sync?: { primaryPublicUrl?: string };
      error?: string;
    };
    if (!res.ok) {
      onNotice?.(data.error || 'Invalid Primary URL.');
      return;
    }
    if (data.sync?.primaryPublicUrl) {
      setPrimaryUrlDraft(data.sync.primaryPublicUrl);
    }
    onNotice?.('Saved Primary Console URL for Satellite pairing.');
    await loadSyncState(true);
    onSyncChanged?.();
  };

  const handleAddSite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newSiteName.trim()) {
      onNotice?.('Enter a friendly Site Name (e.g. "Elsinore Peak").');
      return;
    }
    setAddingSite(true);
    try {
      const manualNodes = parseManualNodesText(newSiteManualNodesText);
      const res = await authFetch('/api/announcements/sync/sites', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ siteName: newSiteName.trim(), manualNodes }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        site?: RemoteSiteRegistration;
        error?: string;
      };
      if (!res.ok || !data.site) {
        onNotice?.(data.error || 'Unable to register remote site.');
        return;
      }
      setNewSiteName('');
      setNewSiteManualNodesText('');
      onNotice?.(
        `Registered site "${data.site.siteName}" (${data.site.siteId}) with fresh Pairing Token.`
      );
      await loadSyncState(true);
      onSyncChanged?.();
    } finally {
      setAddingSite(false);
    }
  };

  const handleSaveEditedSite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingSite) return;
    const manualNodes = parseManualNodesText(editSiteNodesText);
    const res = await authFetch(
      `/api/announcements/sync/sites/${encodeURIComponent(editingSite.siteId)}`,
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ siteName: editSiteName.trim(), manualNodes }),
      }
    );
    if (res.ok) {
      setEditingSite(null);
      onNotice?.(`Updated site "${editSiteName.trim()}".`);
      await loadSyncState(true);
      onSyncChanged?.();
    } else {
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      onNotice?.(data.error || 'Unable to update remote site.');
    }
  };

  const handleRotateSiteToken = async (site: RemoteSiteRegistration) => {
    const res = await authFetch(
      `/api/announcements/sync/sites/${encodeURIComponent(site.siteId)}/rotate-token`,
      { method: 'POST' }
    );
    if (res.ok) {
      onNotice?.(`Rotated Pairing Token for "${site.siteName}".`);
      await loadSyncState(true);
      onSyncChanged?.();
    } else {
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      onNotice?.(data.error || 'Unable to rotate Pairing Token.');
    }
  };

  const handleDeleteSite = async (site: RemoteSiteRegistration) => {
    const res = await authFetch(
      `/api/announcements/sync/sites/${encodeURIComponent(site.siteId)}`,
      { method: 'DELETE' }
    );
    if (res.ok) {
      onNotice?.(`Removed remote site "${site.siteName}".`);
      await loadSyncState(true);
      onSyncChanged?.();
    } else {
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      onNotice?.(data.error || 'Unable to remove remote site.');
    }
  };

  const copyPairingToken = async (site: RemoteSiteRegistration) => {
    try {
      await navigator.clipboard.writeText(site.pairingToken);
      setCopiedSiteId(`${site.siteId}:token`);
      onNotice?.(`Copied Pairing Token for "${site.siteName}".`);
      window.setTimeout(() => setCopiedSiteId(null), 2000);
    } catch {
      onNotice?.('Copy failed — select and copy manually.');
    }
  };

  const copyPairingBundle = async (site: RemoteSiteRegistration) => {
    const primaryUrl = stateData?.sync.primaryPublicUrl || window.location.origin;
    const text = `Primary URL: ${primaryUrl}\nSite ID: ${site.siteId}\nPairing Token: ${site.pairingToken}`;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedSiteId(`${site.siteId}:bundle`);
      onNotice?.(`Copied Primary URL & Pairing Token bundle for "${site.siteName}".`);
      window.setTimeout(() => setCopiedSiteId(null), 2000);
    } catch {
      onNotice?.('Copy failed — select and copy manually.');
    }
  };

  const handleSatelliteTokenChange = (raw: string) => {
    const urlMatch = raw.match(/Primary\s*URL\s*:\s*(https?:\/\/[^\s]+)/i);
    const tokenMatch =
      raw.match(/\bdvs_pair_[a-zA-Z0-9_-]{8,96}\b/) ||
      raw.match(/Pairing\s*Token\s*:\s*([^\s]+)/i);

    if (urlMatch?.[1] && !satPrimaryUrl.trim()) {
      setSatPrimaryUrl(urlMatch[1].trim());
    }

    if (tokenMatch) {
      const extracted = (tokenMatch[1] ?? tokenMatch[0]).trim();
      setSatPairingToken(extracted);
      if (raw.trim() !== extracted) {
        onNotice?.(
          urlMatch?.[1]
            ? 'Extracted Pairing Token and Primary URL from pasted bundle.'
            : 'Extracted Pairing Token from pasted text.'
        );
      }
      return;
    }

    setSatPairingToken(raw.replace(/^Bearer\s+/i, ''));
  };

  const handleTestAndSaveSatellite = async (e: React.FormEvent) => {
    e.preventDefault();
    setTestingSatSync(true);
    try {
      const res = await authFetch('/api/announcements/sync/test-connection', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          primaryUrl: satPrimaryUrl.trim(),
          pairingToken: satPairingToken.trim(),
          selectedLocalNodes: satSelectedLocalNodes,
          pollIntervalSec: satPollInterval,
          allowSelfSignedTls: satAllowSelfSigned,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) {
        onNotice?.(data.error || 'Satellite connection test failed.');
      } else {
        onNotice?.('Satellite connected to Primary Console and synced successfully.');
      }
      await loadSyncState(true, true);
      onSyncChanged?.();
    } finally {
      setTestingSatSync(false);
    }
  };

  if (loading && !stateData) {
    return (
      <div className="space-y-4">
        <div className="h-20 rounded-md border border-[#222B38] bg-[#11161D] animate-pulse" />
        <div className="h-56 rounded-md border border-[#222B38] bg-[#11161D] animate-pulse" />
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Header Bar */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 rounded-md border border-[#222B38] bg-[#11161D] p-5">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="font-display text-base font-semibold text-[#EEF2F6]">
              Node Sync — Primary Hub &amp; Satellite Pairing
            </h2>
            {stateData && (
              <span className="rounded border border-[#222B38] bg-[#0B0F14] px-2 py-0.5 font-mono text-[10px] text-[#38BDF8]">
                {stateData.sync.mode === 'satellite' ? 'Satellite (Pull) Mode' : 'Primary (Hub) Mode'}
              </span>
            )}
          </div>
          <p className="text-xs text-[#94A3B8] max-w-2xl">
            Pair Primary (Hub) and remote Satellite servers using Pairing Tokens to sync announcements, schedules, ASL node rosters, and outbound reverse HTTPS/SSH tunnels.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadSyncState(false, false)}
          disabled={refreshing}
          className="inline-flex items-center gap-1.5 self-start md:self-center rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 text-xs font-medium text-[#CBD5E1] hover:border-[#38BDF8] hover:text-[#EEF2F6] disabled:opacity-50 whitespace-nowrap cursor-pointer"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
          <span>Refresh</span>
        </button>
      </div>

      {error && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-md border border-[#DC2626]/50 bg-[#261114] px-4 py-3 text-xs text-[#FCA5A5]"
        >
          <AlertTriangle className="h-4 w-4 shrink-0 text-[#F87171] mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {stateData && !stateData.canManageSync ? (
        <div className="space-y-4">
          <div className="rounded-md border border-[#222B38] bg-[#11161D] p-4 flex items-center gap-3 text-xs text-[#94A3B8]">
            <ShieldCheck className="h-4 w-4 shrink-0 text-[#38BDF8]" />
            <span>
              Read-only multi-site sync status for your assigned sites and nodes. Only Admin accounts can modify pairing tokens, site registrations, or Primary/Satellite sync modes.
            </span>
          </div>

          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {stateData.sync.sites.length === 0 ? (
              <div className="rounded-md border border-[#222B38] bg-[#11161D] p-5 text-xs text-[#94A3B8]">
                No remote Satellite sites are assigned to your account.
              </div>
            ) : (
              stateData.sync.sites.map((site) => (
                <div
                  key={site.siteId}
                  className="rounded-md border border-[#222B38] bg-[#11161D] p-4 space-y-2.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <div className="text-xs font-semibold text-[#EEF2F6]">{site.siteName}</div>
                      <div className="font-mono text-[10px] text-[#64748B]">{site.siteId}</div>
                    </div>
                    <span
                      className={`inline-flex items-center gap-1 rounded px-2 py-0.5 font-mono text-[10px] ${
                        site.online
                          ? 'bg-[#0D2118] text-[#86EFAC]'
                          : 'bg-[#2A1418] text-[#FCA5A5]'
                      }`}
                    >
                      {site.online ? <Wifi className="h-3 w-3" /> : <WifiOff className="h-3 w-3" />}
                      {site.online ? 'Online' : 'Offline'}
                    </span>
                  </div>
                  <div className="text-[11px] text-[#94A3B8]">
                    Last Seen:{' '}
                    <span className="font-mono text-[#CBD5E1]">
                      {site.lastSeen ? new Date(site.lastSeen).toLocaleString() : 'Never'}
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {[...site.discoveredNodes, ...site.manualNodes].map((n) => (
                      <span
                        key={`${site.siteId}-${n.node}`}
                        className="rounded border border-[#222B38] bg-[#0B0F14] px-2 py-0.5 font-mono text-[10px] text-[#CBD5E1]"
                      >
                        {n.node} ({n.slug})
                      </span>
                    ))}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      ) : stateData ? (
        <>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <button
              type="button"
              onClick={() => void handleSwitchSyncMode('primary')}
              className={`flex items-center gap-3 rounded-md border p-4 text-left cursor-pointer ${
                stateData.sync.mode === 'primary'
                  ? 'border-[#38BDF8] bg-[#0F2436] text-[#EEF2F6]'
                  : 'border-[#222B38] bg-[#11161D] text-[#94A3B8]'
              }`}
            >
              <Server className="h-5 w-5 shrink-0 text-[#38BDF8]" />
              <div>
                <div className="text-xs font-semibold">Primary (Hub) Mode</div>
                <div className="text-[11px] text-[#94A3B8]">
                  Register firewalled Satellite sites, issue Pairing Tokens, and manage multi-site broadcasts &amp; reverse tunnels
                </div>
              </div>
            </button>

            <button
              type="button"
              onClick={() => void handleSwitchSyncMode('satellite')}
              className={`flex items-center gap-3 rounded-md border p-4 text-left cursor-pointer ${
                stateData.sync.mode === 'satellite'
                  ? 'border-[#38BDF8] bg-[#0F2436] text-[#EEF2F6]'
                  : 'border-[#222B38] bg-[#11161D] text-[#94A3B8]'
              }`}
            >
              <Globe className="h-5 w-5 shrink-0 text-[#38BDF8]" />
              <div>
                <div className="text-xs font-semibold">Satellite (Pull) Mode</div>
                <div className="text-[11px] text-[#94A3B8]">
                  For servers behind NAT/firewalls — polls Primary over outbound HTTPS (no port forwarding)
                </div>
              </div>
            </button>
          </div>

          {stateData.sync.mode === 'primary' ? (
            <div className="space-y-5">
              {/* Primary Public URL + Register New Site */}
              <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
                <div className="rounded-md border border-[#222B38] bg-[#11161D] p-5 space-y-3">
                  <div className="text-xs font-semibold text-[#EEF2F6]">
                    Primary Console Reachable URL (for Satellite Pairing)
                  </div>
                  <p className="text-[11px] text-[#94A3B8]">
                    Defaults to this console&apos;s HTTPS endpoint (port 8443) and is included in one-click Pairing Bundles for remote Satellites.
                  </p>
                  <div className="flex gap-2">
                    <input
                      type="url"
                      value={primaryUrlDraft}
                      onChange={(e) => setPrimaryUrlDraft(e.target.value)}
                      placeholder="https://192.168.1.251:8443"
                      className="min-w-0 flex-1 rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6]"
                    />
                    <button
                      type="button"
                      onClick={() => void handleSavePrimaryUrl()}
                      className="rounded-md bg-[#0284C7] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#0369A1] cursor-pointer"
                    >
                      Save URL
                    </button>
                  </div>
                </div>

                <form
                  onSubmit={(e) => void handleAddSite(e)}
                  className="rounded-md border border-[#222B38] bg-[#11161D] p-5 space-y-3"
                >
                  <div className="text-xs font-semibold text-[#EEF2F6]">
                    Register New Remote Satellite Site
                  </div>
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                    <div>
                      <label className="block text-[11px] text-[#94A3B8]">Friendly Site Name</label>
                      <input
                        type="text"
                        value={newSiteName}
                        onChange={(e) => setNewSiteName(e.target.value)}
                        placeholder="e.g. Santiago Peak"
                        className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-1.5 text-xs text-[#EEF2F6]"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-[#94A3B8]">
                        Optional Nodes (node:slug, comma-separated)
                      </label>
                      <input
                        type="text"
                        value={newSiteManualNodesText}
                        onChange={(e) => setNewSiteManualNodesText(e.target.value)}
                        placeholder="1999:dmr_bridge, 1001:p25_link"
                        className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-1.5 font-mono text-xs text-[#EEF2F6]"
                      />
                    </div>
                  </div>
                  <div className="flex justify-end">
                    <button
                      type="submit"
                      disabled={addingSite}
                      className="inline-flex items-center gap-1.5 rounded-md bg-[#0284C7] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#0369A1] disabled:opacity-50 cursor-pointer"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      <span>{addingSite ? 'Registering…' : 'Register Site & Generate Token'}</span>
                    </button>
                  </div>
                </form>
              </div>

              {/* Registered Satellite Sites Live Status Table */}
              <div className="overflow-hidden rounded-md border border-[#222B38] bg-[#11161D]">
                <div className="border-b border-[#222B38] bg-[#0E131A] px-4 py-3 text-xs font-semibold text-[#EEF2F6]">
                  Registered Remote Satellite Sites ({stateData.sync.sites.length})
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-[#1E2734] text-[#94A3B8]">
                        <th className="px-4 py-2.5 font-medium">Site Name &amp; ID</th>
                        <th className="px-4 py-2.5 font-medium">Status / Last Seen</th>
                        <th className="px-4 py-2.5 font-medium">Discovered &amp; Manual Nodes</th>
                        <th className="px-4 py-2.5 font-medium">Pairing Token</th>
                        <th className="px-4 py-2.5 text-right font-medium">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#1E2734]">
                      {stateData.sync.sites.length === 0 ? (
                        <tr>
                          <td colSpan={5} className="px-4 py-6 text-center text-[#94A3B8]">
                            No remote Satellite sites registered yet.
                          </td>
                        </tr>
                      ) : (
                        stateData.sync.sites.map((site) => {
                          const allSiteNodes = [...site.discoveredNodes, ...site.manualNodes];
                          return (
                            <tr key={site.siteId} className="hover:bg-[#151C26]">
                              <td className="px-4 py-3">
                                <div className="font-semibold text-[#EEF2F6]">{site.siteName}</div>
                                <div className="font-mono text-[10px] text-[#64748B]">{site.siteId}</div>
                              </td>
                              <td className="px-4 py-3 whitespace-nowrap">
                                <div className="flex items-center gap-1.5">
                                  <span
                                    className={`h-2 w-2 rounded-full ${
                                      site.online ? 'bg-[#22C55E]' : 'bg-[#EF4444]'
                                    }`}
                                  />
                                  <span className={site.online ? 'text-[#86EFAC]' : 'text-[#FCA5A5]'}>
                                    {site.online ? 'Online' : 'Offline'} ({site.syncState})
                                  </span>
                                </div>
                                <div className="mt-0.5 font-mono text-[10px] text-[#64748B]">
                                  {site.lastSeen
                                    ? new Date(site.lastSeen).toLocaleString()
                                    : 'Awaiting heartbeat'}
                                </div>
                              </td>
                              <td className="px-4 py-3">
                                {allSiteNodes.length === 0 ? (
                                  <span className="text-[11px] text-[#64748B]">
                                    Auto-populates on first heartbeat
                                  </span>
                                ) : (
                                  <div className="flex flex-wrap gap-1">
                                    {allSiteNodes.map((n, idx) => (
                                      <span
                                        key={`${site.siteId}-${n.node}-${idx}`}
                                        className="rounded border border-[#222B38] bg-[#0B0F14] px-2 py-0.5 font-mono text-[10px] text-[#CBD5E1]"
                                      >
                                        {n.node} ({n.slug})
                                      </span>
                                    ))}
                                  </div>
                                )}
                              </td>
                              <td className="px-4 py-3">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <code className="rounded bg-[#0B0F14] px-2 py-0.5 font-mono text-[10px] text-[#38BDF8]">
                                    {site.pairingToken.slice(0, 14)}…
                                  </code>
                                  <button
                                    type="button"
                                    onClick={() => void copyPairingToken(site)}
                                    title="Copy only the Pairing Token (dvs_pair_...)"
                                    className="inline-flex items-center gap-1 rounded border border-[#222B38] bg-[#0B0F14] px-2 py-0.5 text-[10px] text-[#CBD5E1] hover:border-[#38BDF8] cursor-pointer"
                                  >
                                    {copiedSiteId === `${site.siteId}:token` ? (
                                      <Check className="h-3 w-3 text-[#22C55E]" />
                                    ) : (
                                      <Copy className="h-3 w-3" />
                                    )}
                                    <span>
                                      {copiedSiteId === `${site.siteId}:token` ? 'Copied' : 'Copy Token'}
                                    </span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => void copyPairingBundle(site)}
                                    title="Copy Primary URL, Site ID, and Pairing Token"
                                    className="inline-flex items-center gap-1 rounded border border-[#222B38] bg-[#0B0F14] px-2 py-0.5 text-[10px] text-[#94A3B8] hover:border-[#38BDF8] hover:text-[#CBD5E1] cursor-pointer"
                                  >
                                    {copiedSiteId === `${site.siteId}:bundle` ? (
                                      <Check className="h-3 w-3 text-[#22C55E]" />
                                    ) : (
                                      <Copy className="h-3 w-3" />
                                    )}
                                    <span>
                                      {copiedSiteId === `${site.siteId}:bundle` ? 'Copied' : 'Bundle'}
                                    </span>
                                  </button>
                                </div>
                              </td>
                              <td className="px-4 py-3 text-right whitespace-nowrap">
                                <div className="inline-flex items-center gap-1">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setEditingSite(site);
                                      setEditSiteName(site.siteName);
                                      setEditSiteNodesText(
                                        site.manualNodes.map((n) => `${n.node}:${n.slug}`).join(', ')
                                      );
                                    }}
                                    title="Edit Site & Manual Nodes"
                                    className="rounded border border-[#222B38] bg-[#0B0F14] p-1 text-[#CBD5E1] hover:border-[#38BDF8] cursor-pointer"
                                  >
                                    <Edit3 className="h-3.5 w-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => void handleRotateSiteToken(site)}
                                    title="Rotate Pairing Token"
                                    className="rounded border border-[#222B38] bg-[#0B0F14] p-1 text-[#CBD5E1] hover:border-[#F59E0B] cursor-pointer"
                                  >
                                    <RotateCw className="h-3.5 w-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => void handleDeleteSite(site)}
                                    title="Delete Site"
                                    className="rounded border border-[#222B38] bg-[#0B0F14] p-1 text-[#94A3B8] hover:border-[#EF4444] hover:text-[#FCA5A5] cursor-pointer"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </button>
                                </div>
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          ) : (
            /* Satellite (Pull) Mode Configuration Form */
            <form
              onSubmit={(e) => void handleTestAndSaveSatellite(e)}
              className="rounded-md border border-[#222B38] bg-[#11161D] p-5 space-y-4"
            >
              <div className="text-xs font-semibold text-[#EEF2F6]">
                Satellite Pull Configuration (Outbound HTTPS — No Router Port Forwarding)
              </div>

              <div className="grid grid-cols-1 gap-3.5 md:grid-cols-3">
                <div>
                  <label className="block text-xs text-[#94A3B8]">Primary Console URL</label>
                  <input
                    type="url"
                    required
                    value={satPrimaryUrl}
                    onChange={(e) => setSatPrimaryUrl(e.target.value)}
                    placeholder="https://192.168.1.251:8443"
                    className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6]"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[#94A3B8]">Pairing Token</label>
                  <input
                    type="text"
                    required
                    value={satPairingToken}
                    onChange={(e) => handleSatelliteTokenChange(e.target.value)}
                    placeholder="dvs_pair_..."
                    className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6]"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[#94A3B8]">Poll Interval (Seconds)</label>
                  <input
                    type="number"
                    min={5}
                    max={300}
                    value={satPollInterval}
                    onChange={(e) => setSatPollInterval(Math.max(5, Number(e.target.value) || 10))}
                    className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6]"
                  />
                </div>
              </div>

              <label className="flex items-start gap-2.5 rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={satAllowSelfSigned}
                  onChange={(e) => setSatAllowSelfSigned(e.target.checked)}
                  className="mt-0.5 h-3.5 w-3.5 accent-[#38BDF8]"
                />
                <span className="text-[11px] leading-relaxed text-[#CBD5E1]">
                  <span className="font-semibold text-[#EEF2F6]">
                    Allow self-signed HTTPS certificate (for DVSwitch Console :8443)
                  </span>
                  <span className="block text-[#94A3B8]">
                    Keep enabled when syncing to a Primary console using its built-in self-signed TLS certificate. Uncheck if using a public CA certificate (e.g. Let&apos;s Encrypt).
                  </span>
                </span>
              </label>

              <div>
                <div className="text-xs text-[#94A3B8]">
                  Local ASL Nodes to Report &amp; Sync (Auto-discovered from /etc/asterisk/rpt.d/*.conf)
                </div>
                <div className="mt-1.5 flex flex-wrap gap-2">
                  {stateData.localDiscoveredNodes.map((n) => {
                    const checked = satSelectedLocalNodes.includes(n.node);
                    return (
                      <button
                        key={n.node}
                        type="button"
                        onClick={() =>
                          setSatSelectedLocalNodes((prev) =>
                            prev.includes(n.node)
                              ? prev.filter((x) => x !== n.node)
                              : [...prev, n.node]
                          )
                        }
                        className={`rounded border px-3 py-1.5 font-mono text-xs cursor-pointer ${
                          checked
                            ? 'border-[#38BDF8] bg-[#0F2436] text-[#EEF2F6]'
                            : 'border-[#222B38] bg-[#0B0F14] text-[#94A3B8]'
                        }`}
                      >
                        {n.node} ({n.slug})
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#1E2734] pt-3">
                <div className="font-mono text-[11px] text-[#94A3B8]">
                  Status:{' '}
                  <span
                    className={
                      stateData.sync.satellite.connectionStatus === 'connected'
                        ? 'text-[#22C55E]'
                        : stateData.sync.satellite.connectionStatus === 'error'
                        ? 'text-[#EF4444]'
                        : 'text-[#94A3B8]'
                    }
                  >
                    {stateData.sync.satellite.connectionStatus.toUpperCase()}
                  </span>
                  {stateData.sync.satellite.assignedSiteName && (
                    <> · Paired as {stateData.sync.satellite.assignedSiteName}</>
                  )}
                  {stateData.sync.satellite.lastManifestSyncAt && (
                    <>
                      {' '}
                      · Last Sync{' '}
                      {new Date(stateData.sync.satellite.lastManifestSyncAt).toLocaleTimeString()}
                    </>
                  )}
                  {stateData.sync.satellite.nextPollAt && (
                    <>
                      {' '}
                      · Next Poll {new Date(stateData.sync.satellite.nextPollAt).toLocaleTimeString()}
                    </>
                  )}
                  {stateData.sync.satellite.lastError && (
                    <span className="ml-2 text-[#FCA5A5]">
                      ({stateData.sync.satellite.lastError})
                    </span>
                  )}
                </div>
                <button
                  type="submit"
                  disabled={testingSatSync}
                  className="inline-flex items-center gap-1.5 rounded-md bg-[#0284C7] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0369A1] disabled:opacity-50 cursor-pointer"
                >
                  <Wifi className="h-3.5 w-3.5" />
                  <span>{testingSatSync ? 'Testing & Syncing…' : 'Test & Save Connection'}</span>
                </button>
              </div>
            </form>
          )}

          {/* Live Sync Activity Log */}
          <div className="rounded-md border border-[#222B38] bg-[#11161D] overflow-hidden">
            <div className="border-b border-[#222B38] bg-[#0E131A] px-4 py-2.5 text-xs font-semibold text-[#EEF2F6]">
              Live Sync Activity Log
            </div>
            <div className="max-h-56 overflow-y-auto divide-y divide-[#1A222E] font-mono text-[11px]">
              {stateData.sync.activityLog.length === 0 ? (
                <div className="px-4 py-4 text-[#64748B]">No sync events recorded yet.</div>
              ) : (
                stateData.sync.activityLog.map((entry) => (
                  <div key={entry.id} className="flex items-start gap-2.5 px-4 py-2">
                    <span className="text-[#64748B] shrink-0">
                      {new Date(entry.timestamp).toLocaleTimeString()}
                    </span>
                    <span
                      className={`shrink-0 ${
                        entry.level === 'ERROR'
                          ? 'text-[#EF4444]'
                          : entry.level === 'WARN'
                          ? 'text-[#F59E0B]'
                          : 'text-[#38BDF8]'
                      }`}
                    >
                      [{entry.level}]
                    </span>
                    <span className="text-[#CBD5E1]">{entry.message}</span>
                  </div>
                ))
              )}
            </div>
          </div>
        </>
      ) : null}

      {/* Edit Remote Site Modal */}
      {editingSite && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={(e) => void handleSaveEditedSite(e)}
            className="w-full max-w-md rounded-lg border border-[#2A3544] bg-[#11161D] p-5 space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-[#222B38] pb-3">
              <span className="text-sm font-semibold text-[#EEF2F6]">
                Edit Site — {editingSite.siteId}
              </span>
              <button
                type="button"
                onClick={() => setEditingSite(null)}
                className="text-[#94A3B8] hover:text-[#EEF2F6] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div>
              <label className="block text-xs text-[#94A3B8]">Friendly Site Name</label>
              <input
                type="text"
                value={editSiteName}
                onChange={(e) => setEditSiteName(e.target.value)}
                required
                className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 text-xs text-[#EEF2F6]"
              />
            </div>
            <div>
              <label className="block text-xs text-[#94A3B8]">
                Manual Nodes (node:slug, comma-separated)
              </label>
              <input
                type="text"
                value={editSiteNodesText}
                onChange={(e) => setEditSiteNodesText(e.target.value)}
                placeholder="1999:dmr_bridge, 1001:p25_link"
                className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6]"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditingSite(null)}
                className="rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-1.5 text-xs text-[#CBD5E1] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-md bg-[#0284C7] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#0369A1] cursor-pointer"
              >
                Save Site
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
