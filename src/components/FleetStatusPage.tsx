import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  AlertOctagon,
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronRight,
  Container,
  Copy,
  ExternalLink,
  FlaskConical,
  Network,
  Radar,
  Radio,
  RefreshCw,
  Search,
  Server,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react';
import { authFetch } from '../lib/auth';
import type {
  ConflictAlert,
  FleetSnapshot,
  ManualBeaconOverride,
  PeerHealthState,
} from '../lib/fleet/types';

interface FleetStatusPageProps {
  onNotice?: (kind: 'success' | 'error' | 'info', text: string) => void;
  standalone?: boolean;
}

type DrawerTab = 'override' | 'simulate' | 'deploy';
type PeerFilter = 'all' | 'active' | 'conflicts' | 'dockstar' | 'simulated';

const AVAILABLE_MODES = ['DMR', 'YSF', 'P25', 'NXDN', 'D-STAR', 'ASL3', 'FM', 'ECHOLINK'];

function isSafeHttpUrl(url: string | undefined): boolean {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function formatFreqMhz(mhz: number | null): string {
  if (mhz === null || !Number.isFinite(mhz)) return '—';
  return `${mhz.toFixed(4)} MHz`;
}

function formatUptime(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) return '0m';
  const days = Math.floor(sec / 86400);
  const hours = Math.floor((sec % 86400) / 3600);
  const mins = Math.floor((sec % 3600) / 60);
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${mins}m`;
  return `${Math.max(1, mins)}m`;
}

function formatPortsInput(ports: Record<string, number> | undefined): string {
  if (!ports) return '';
  return Object.entries(ports)
    .map(([k, v]) => `${k}:${v}`)
    .join(', ');
}

function parsePortsInput(raw: string): Record<string, number> {
  const out: Record<string, number> = {};
  for (const token of raw.split(/[,\n]+/)) {
    const part = token.trim();
    if (!part) continue;
    const [kRaw, vRaw] = part.split(/[:=]/).map((s) => s.trim());
    const port = Number(vRaw);
    if (kRaw && Number.isInteger(port) && port >= 1 && port <= 65535) {
      out[kRaw.replace(/[^a-zA-Z0-9._-]/g, '_')] = port;
    }
  }
  return out;
}

const SYSTEMD_SNIPPET = `[Unit]
Description=Ham Radio Node Discovery Beacon & Fleet Status Page
After=network-online.target asterisk.service mmdvmhost.service docker.service
Wants=network-online.target

[Service]
Type=simple
WorkingDirectory=/opt/radio-beacon
Environment=NODE_ENV=production
Environment=BEACON_HTTP_PORT=3099
Environment=BEACON_PORT=49888
Environment=BEACON_MULTICAST_GROUP=239.255.42.99
Environment=BEACON_USE_BROADCAST=false
ExecStart=/usr/bin/npx tsx scripts/radio-beacon-standalone.ts
Restart=on-failure
RestartSec=5
User=root

[Install]
WantedBy=multi-user.target`;

const DOCKERFILE_SNIPPET = `FROM node:22-bookworm-slim
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev
COPY . .
RUN npm run build

ENV NODE_ENV=production
ENV BEACON_HTTP_PORT=3099
ENV BEACON_PORT=49888
ENV BEACON_MULTICAST_GROUP=239.255.42.99

# Run with --network=host so UDP multicast 239.255.42.99:49888 crosses the LAN
# Mount /var/run/docker.sock:ro to auto-advertise DockStar radio containers
EXPOSE 3099/tcp 49888/udp
CMD ["npx", "tsx", "scripts/radio-beacon-standalone.ts"]`;

export function FleetStatusPage({ onNotice, standalone = false }: FleetStatusPageProps) {
  const [snapshot, setSnapshot] = useState<FleetSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [streamConnected, setStreamConnected] = useState(false);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [rescanning, setRescanning] = useState(false);

  // Filters & expanded rows
  const [searchQuery, setSearchQuery] = useState('');
  const [peerFilter, setPeerFilter] = useState<PeerFilter>('all');
  const [expandedRows, setExpandedRows] = useState<Record<string, boolean>>({});

  // Slide-over drawer
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerTab, setDrawerTab] = useState<DrawerTab>('override');
  const [savingOverride, setSavingOverride] = useState(false);
  const [simulating, setSimulating] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Override form state
  const [ovCallsign, setOvCallsign] = useState('');
  const [ovNodeId, setOvNodeId] = useState('');
  const [ovDmrId, setOvDmrId] = useState('');
  const [ovDmrSsid, setOvDmrSsid] = useState('');
  const [ovRxFreq, setOvRxFreq] = useState('');
  const [ovTxFreq, setOvTxFreq] = useState('');
  const [ovToneOrCc, setOvToneOrCc] = useState('');
  const [ovModes, setOvModes] = useState<string[]>([]);
  const [ovExtraPorts, setOvExtraPorts] = useState('');
  const [ovWebUiUrl, setOvWebUiUrl] = useState('');
  const [ovSiteNote, setOvSiteNote] = useState('');

  // Custom simulator form state
  const [simCallsign, setSimCallsign] = useState('W2TEST');
  const [simNodeId, setSimNodeId] = useState('54210');
  const [simHostname, setSimHostname] = useState('shack-pi-2');
  const [simIp, setSimIp] = useState('');
  const [simRxFreq, setSimRxFreq] = useState('438.8125');
  const [simTxFreq, setSimTxFreq] = useState('438.8125');
  const [simTone, setSimTone] = useState('CC1');
  const [simPorts, setSimPorts] = useState('iax2:4569, dmr_master:62031');
  const [simSiteNote, setSimSiteNote] = useState('Custom simulated LAN peer');

  const initializedOverrideFormRef = useRef(false);

  const requestApi = useCallback(
    (input: string, init?: RequestInit) => {
      return standalone ? fetch(input, init) : authFetch(input, init);
    },
    [standalone]
  );

  const hydrateOverrideForm = useCallback((ov: ManualBeaconOverride) => {
    setOvCallsign(ov.callsign ?? '');
    setOvNodeId(ov.nodeId ?? '');
    setOvDmrId(ov.dmrId ?? '');
    setOvDmrSsid(ov.dmrSsid ?? '');
    setOvRxFreq(ov.rxFreqMhz != null ? String(ov.rxFreqMhz) : '');
    setOvTxFreq(ov.txFreqMhz != null ? String(ov.txFreqMhz) : '');
    setOvToneOrCc(ov.toneOrCc ?? '');
    setOvModes(ov.activeModes ?? []);
    setOvExtraPorts(formatPortsInput(ov.extraPorts));
    setOvWebUiUrl(ov.webUiUrl ?? '');
    setOvSiteNote(ov.siteNote ?? '');
  }, []);

  const fetchInitialStatus = useCallback(async () => {
    try {
      const res = await requestApi('/api/fleet/status');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as FleetSnapshot;
      setSnapshot(data);
      setFetchError(null);
      if (!initializedOverrideFormRef.current) {
        hydrateOverrideForm(data.override || {});
        initializedOverrideFormRef.current = true;
      }
    } catch (err) {
      setFetchError((err as Error).message || 'Unable to reach fleet beacon API');
    } finally {
      setLoading(false);
    }
  }, [hydrateOverrideForm, requestApi]);

  // Live SSE telemetry stream using fetch ReadableStream so Bearer auth works in iframe preview
  useEffect(() => {
    void fetchInitialStatus();

    let cancelled = false;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let controller: AbortController | null = null;

    const connectStream = async () => {
      if (cancelled) return;
      controller = new AbortController();
      try {
        const res = await requestApi('/api/fleet/stream', {
          headers: { Accept: 'text/event-stream' },
          signal: controller.signal,
        });
        if (!res.ok || !res.body) {
          throw new Error(`Stream HTTP ${res.status}`);
        }
        setStreamConnected(true);
        setFetchError(null);

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';

        while (!cancelled) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });

          let sepIndex = buffer.indexOf('\n\n');
          while (sepIndex !== -1) {
            const rawEvent = buffer.slice(0, sepIndex);
            buffer = buffer.slice(sepIndex + 2);
            sepIndex = buffer.indexOf('\n\n');

            const dataLines = rawEvent
              .split('\n')
              .filter((line) => line.startsWith('data:'))
              .map((line) => line.slice(5).trim());

            if (dataLines.length > 0) {
              try {
                const parsed = JSON.parse(dataLines.join('\n')) as FleetSnapshot;
                setSnapshot(parsed);
                setLoading(false);
              } catch {
                // Ignore malformed partial frame
              }
            }
          }
        }
      } catch {
        if (!cancelled) {
          setStreamConnected(false);
        }
      }

      if (!cancelled) {
        setStreamConnected(false);
        retryTimer = setTimeout(() => {
          void connectStream();
        }, 3000);
      }
    };

    void connectStream();

    return () => {
      cancelled = true;
      controller?.abort();
      if (retryTimer) clearTimeout(retryTimer);
    };
  }, [fetchInitialStatus, requestApi]);

  const conflictNodeIds = useMemo(() => {
    const set = new Set<string>();
    if (!snapshot) return set;
    for (const c of snapshot.conflicts) {
      for (const n of c.nodes) set.add(n.instanceId);
    }
    return set;
  }, [snapshot]);

  const simulatedCount = useMemo(
    () => snapshot?.peers.filter((p) => p.simulated).length ?? 0,
    [snapshot]
  );

  const filteredPeers = useMemo(() => {
    if (!snapshot) return [];
    const q = searchQuery.trim().toLowerCase();
    return snapshot.peers.filter((peer) => {
      if (peerFilter === 'active' && peer.health !== 'active') return false;
      if (peerFilter === 'conflicts' && !conflictNodeIds.has(peer.instanceId)) return false;
      if (peerFilter === 'dockstar' && !peer.software.some((s) => /dockstar/i.test(s))) return false;
      if (peerFilter === 'simulated' && !peer.simulated) return false;

      if (!q) return true;
      const haystack = [
        peer.callsign,
        peer.nodeId,
        peer.hostname,
        peer.ipAddress,
        peer.siteNote ?? '',
        peer.software.join(' '),
        peer.activeModes.join(' '),
        Object.entries(peer.ports)
          .map(([k, v]) => `${k}:${v}`)
          .join(' '),
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [snapshot, searchQuery, peerFilter, conflictNodeIds]);

  const openDrawer = (tab: DrawerTab) => {
    if (tab === 'override' && snapshot) {
      hydrateOverrideForm(snapshot.override || {});
    }
    setDrawerTab(tab);
    setDrawerOpen(true);
  };

  const handleRescan = async () => {
    setRescanning(true);
    try {
      const res = await requestApi('/api/fleet/rescan', { method: 'POST' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      if (data.snapshot) setSnapshot(data.snapshot);
      onNotice?.('success', 'Rescanned local radio configs, Docker containers, and broadcast UDP heartbeat.');
    } catch (err) {
      onNotice?.('error', `Rescan failed: ${(err as Error).message}`);
    } finally {
      setRescanning(false);
    }
  };

  const handleSaveOverride = async () => {
    setSavingOverride(true);
    try {
      const payload: ManualBeaconOverride = {
        enabled: true,
        callsign: ovCallsign.trim() || undefined,
        nodeId: ovNodeId.trim() || undefined,
        dmrId: ovDmrId.trim() || undefined,
        dmrSsid: ovDmrSsid.trim() || undefined,
        rxFreqMhz: ovRxFreq.trim() ? Number(ovRxFreq.trim()) : null,
        txFreqMhz: ovTxFreq.trim() ? Number(ovTxFreq.trim()) : null,
        toneOrCc: ovToneOrCc.trim() || undefined,
        activeModes: ovModes,
        extraPorts: parsePortsInput(ovExtraPorts),
        webUiUrl: ovWebUiUrl.trim() || undefined,
        siteNote: ovSiteNote.trim() || undefined,
      };
      const res = await requestApi('/api/fleet/override', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      if (data.snapshot) setSnapshot(data.snapshot);
      onNotice?.('success', 'Saved node-beacon.json override and broadcast updated beacon.');
      setDrawerOpen(false);
    } catch (err) {
      onNotice?.('error', `Failed to save override: ${(err as Error).message}`);
    } finally {
      setSavingOverride(false);
    }
  };

  const handleClearOverride = async () => {
    setSavingOverride(true);
    try {
      const res = await requestApi('/api/fleet/override', { method: 'DELETE' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      if (data.snapshot) setSnapshot(data.snapshot);
      hydrateOverrideForm({});
      onNotice?.('info', 'Cleared node-beacon.json overrides; reverted to auto-scraped values.');
    } catch (err) {
      onNotice?.('error', `Failed to clear override: ${(err as Error).message}`);
    } finally {
      setSavingOverride(false);
    }
  };

  const handleSimulatePreset = async (preset: string, extra?: Record<string, unknown>) => {
    setSimulating(true);
    try {
      const res = await requestApi('/api/fleet/simulate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ preset, ...extra }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      if (data.snapshot) setSnapshot(data.snapshot);
      onNotice?.('info', `Injected simulated peer ${data.peer?.callsign ?? ''} (${preset}).`);
    } catch (err) {
      onNotice?.('error', `Simulation failed: ${(err as Error).message}`);
    } finally {
      setSimulating(false);
    }
  };

  const handleSimulateCustom = async () => {
    setSimulating(true);
    try {
      const res = await requestApi('/api/fleet/simulate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          preset: 'custom',
          callsign: simCallsign,
          nodeId: simNodeId,
          hostname: simHostname,
          ipAddress: simIp || undefined,
          rxFreqMhz: simRxFreq ? Number(simRxFreq) : null,
          txFreqMhz: simTxFreq ? Number(simTxFreq) : null,
          toneOrCc: simTone,
          ports: parsePortsInput(simPorts),
          siteNote: simSiteNote,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      if (data.snapshot) setSnapshot(data.snapshot);
      onNotice?.('info', `Added custom simulated peer ${data.peer?.callsign ?? ''}.`);
    } catch (err) {
      onNotice?.('error', `Custom simulation failed: ${(err as Error).message}`);
    } finally {
      setSimulating(false);
    }
  };

  const handleRemoveSimulated = async (instanceId?: string) => {
    try {
      const url = instanceId
        ? `/api/fleet/simulate/${encodeURIComponent(instanceId)}`
        : '/api/fleet/simulate';
      const res = await requestApi(url, { method: 'DELETE' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      if (data.snapshot) setSnapshot(data.snapshot);
      onNotice?.('info', instanceId ? 'Removed simulated peer.' : 'Cleared all simulated peers.');
    } catch (err) {
      onNotice?.('error', `Failed to remove simulated peer: ${(err as Error).message}`);
    }
  };

  const handleCopySnippet = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1800);
    } catch {
      onNotice?.('error', 'Clipboard access unavailable in this browser context.');
    }
  };

  const toggleRow = (instanceId: string) => {
    setExpandedRows((prev) => ({ ...prev, [instanceId]: !prev[instanceId] }));
  };

  const toggleOverrideMode = (mode: string) => {
    setOvModes((prev) =>
      prev.includes(mode) ? prev.filter((m) => m !== mode) : [...prev, mode]
    );
  };

  if (loading) {
    return (
      <div className="space-y-4">
        <div className="h-44 rounded-md border border-[#222B38] bg-[#11161D] animate-pulse" />
        <div className="h-72 rounded-md border border-[#222B38] bg-[#11161D] animate-pulse" />
      </div>
    );
  }

  if (fetchError && !snapshot) {
    return (
      <div className="rounded-md border border-[#DC2626]/40 bg-[#261114] p-5 text-sm text-[#FCA5A5]">
        <div className="font-semibold text-[#FEE2E2]">Fleet Discovery Beacon Unavailable</div>
        <p className="mt-1">{fetchError}</p>
        <button
          type="button"
          onClick={() => void fetchInitialStatus()}
          className="mt-3 rounded border border-[#DC2626]/60 px-3 py-1.5 text-xs font-medium text-[#FEE2E2] hover:bg-[#DC2626]/20 cursor-pointer"
        >
          Retry Connection
        </button>
      </div>
    );
  }

  if (!snapshot) return null;

  const { localNode, peers, conflicts, network } = snapshot;
  const criticalConflicts = conflicts.filter((c) => c.severity === 'critical');
  const warningConflicts = conflicts.filter((c) => c.severity === 'warning');
  const localPortEntries = Object.entries(localNode.ports);

  const renderHealthCell = (health: PeerHealthState, ageSec: number, isSelf: boolean) => {
    const dotClass =
      health === 'active'
        ? 'bg-[#22C55E]'
        : health === 'delayed'
          ? 'bg-[#F59E0B]'
          : 'bg-[#DC2626]';
    const textClass =
      health === 'active'
        ? 'text-[#86EFAC]'
        : health === 'delayed'
          ? 'text-[#FCD34D]'
          : 'text-[#FCA5A5]';
    const label = isSelf
      ? 'Local'
      : health === 'active'
        ? 'Active'
        : health === 'delayed'
          ? 'Delayed'
          : 'Stale';

    return (
      <div className="flex items-center gap-2">
        <span className={`h-2 w-2 shrink-0 rounded-full ${dotClass}`} aria-hidden="true" />
        <div className="leading-tight">
          <div className={`text-xs font-medium ${textClass}`}>{label}</div>
          <div className="font-mono text-[11px] tabular-nums text-[#64748B]">
            {isSelf ? '0s ago' : `${ageSec}s ago`}
          </div>
        </div>
      </div>
    );
  };

  const renderConflictCard = (alert: ConflictAlert) => {
    const isCritical = alert.severity === 'critical';
    return (
      <div
        key={alert.id}
        className={`rounded-md border px-4 py-3 ${
          isCritical
            ? 'border-[#DC2626]/50 bg-[#261114]'
            : 'border-[#F59E0B]/40 bg-[#1F170A]'
        }`}
      >
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="flex items-center gap-2">
            {isCritical ? (
              <AlertOctagon className="h-4 w-4 shrink-0 text-[#EF4444]" />
            ) : (
              <AlertTriangle className="h-4 w-4 shrink-0 text-[#F59E0B]" />
            )}
            <span
              className={`font-mono text-[11px] font-semibold uppercase tracking-wider ${
                isCritical ? 'text-[#FCA5A5]' : 'text-[#FCD34D]'
              }`}
            >
              {alert.severity} · {alert.title}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-3 font-mono text-[11px] tabular-nums text-[#94A3B8]">
            {alert.port ? <span>PORT {alert.port}</span> : null}
            {alert.frequencyMhz ? <span>{alert.frequencyMhz.toFixed(4)} MHz</span> : null}
            {alert.deltaKhz !== undefined ? <span>Δ {alert.deltaKhz} kHz</span> : null}
          </div>
        </div>
        <p className={`mt-1.5 text-sm font-medium ${isCritical ? 'text-[#FEE2E2]' : 'text-[#FEF3C7]'}`}>
          {alert.summary}
        </p>
        <p className="mt-1 text-xs text-[#CBD5E1]">
          <span className="font-semibold text-[#94A3B8]">Fix:</span> {alert.fixHint}
        </p>
      </div>
    );
  };

  return (
    <div className="space-y-5">
      {/* Collision Alert Banner */}
      {conflicts.length > 0 && (
        <section aria-label="Fleet collision alerts" className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#FCA5A5]">
              <AlertOctagon className="h-4 w-4 text-[#EF4444]" />
              <span>
                {criticalConflicts.length > 0
                  ? `${criticalConflicts.length} Critical Collision${criticalConflicts.length === 1 ? '' : 's'}`
                  : 'Fleet Warnings'}
                {warningConflicts.length > 0 && criticalConflicts.length > 0
                  ? ` · ${warningConflicts.length} Warning${warningConflicts.length === 1 ? '' : 's'}`
                  : ''}
              </span>
            </div>
            {simulatedCount > 0 && (
              <button
                type="button"
                onClick={() => void handleRemoveSimulated()}
                className="inline-flex items-center gap-1.5 rounded border border-[#334155] bg-[#11161D] px-2.5 py-1 text-xs font-medium text-[#CBD5E1] hover:border-[#38BDF8] hover:text-[#EEF2F6] cursor-pointer"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>Clear {simulatedCount} Simulated</span>
              </button>
            )}
          </div>
          <div className="space-y-2">{conflicts.map(renderConflictCard)}</div>
        </section>
      )}

      {/* This Local Node Hero Card */}
      <section className="rounded-md border border-[#222B38] bg-[#11161D]">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#222B38] px-5 py-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-[#38BDF8]">
                This Local Node
              </span>
              <span className="text-[#334155]">·</span>
              <span className="font-mono text-xs text-[#94A3B8]">{localNode.hostname}</span>
              <span className="text-[#334155]">·</span>
              <span className="font-mono text-xs tabular-nums text-[#CBD5E1]">
                {localNode.ipAddress}
              </span>
              {Object.keys(snapshot.override || {}).length > 0 && (
                <span className="rounded border border-[#38BDF8]/40 bg-[#0F2436] px-1.5 py-0.5 font-mono text-[10px] text-[#7DD3FC]">
                  node-beacon.json active
                </span>
              )}
            </div>

            <div className="mt-1.5 flex flex-wrap items-baseline gap-x-4 gap-y-1">
              <h2 className="font-mono text-2xl font-bold tracking-tight text-[#EEF2F6]">
                {localNode.callsign}
              </h2>
              <div className="font-mono text-sm tabular-nums text-[#94A3B8]">
                Node <span className="font-semibold text-[#EEF2F6]">{localNode.nodeId}</span>
                {localNode.dmrId ? (
                  <span className="ml-3">
                    DMR{' '}
                    <span className="text-[#EEF2F6]">
                      {localNode.dmrId}
                      {localNode.dmrSsid ? `-${localNode.dmrSsid}` : ''}
                    </span>
                  </span>
                ) : null}
              </div>
            </div>

            {localNode.siteNote && (
              <p className="mt-1 text-xs text-[#94A3B8]">{localNode.siteNote}</p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => openDrawer('simulate')}
              className="inline-flex items-center gap-1.5 rounded-md border border-[#222B38] bg-[#171F2A] px-3 py-1.5 text-xs font-medium text-[#EEF2F6] hover:border-[#38BDF8] cursor-pointer"
            >
              <FlaskConical className="h-3.5 w-3.5 text-[#38BDF8]" />
              <span>Simulate Peer</span>
            </button>
            <button
              type="button"
              onClick={() => openDrawer('override')}
              className="inline-flex items-center gap-1.5 rounded-md border border-[#222B38] bg-[#171F2A] px-3 py-1.5 text-xs font-medium text-[#EEF2F6] hover:border-[#38BDF8] cursor-pointer"
            >
              <SlidersHorizontal className="h-3.5 w-3.5 text-[#94A3B8]" />
              <span>Override</span>
            </button>
            <button
              type="button"
              onClick={() => openDrawer('deploy')}
              className="inline-flex items-center gap-1.5 rounded-md border border-[#222B38] bg-[#171F2A] px-3 py-1.5 text-xs font-medium text-[#CBD5E1] hover:border-[#38BDF8] hover:text-[#EEF2F6] cursor-pointer"
            >
              <Server className="h-3.5 w-3.5 text-[#94A3B8]" />
              <span>Deploy</span>
            </button>
            <button
              type="button"
              disabled={rescanning}
              onClick={() => void handleRescan()}
              className="inline-flex items-center gap-1.5 rounded-md border border-[#222B38] bg-[#171F2A] px-3 py-1.5 text-xs font-medium text-[#CBD5E1] hover:border-[#38BDF8] hover:text-[#EEF2F6] disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${rescanning ? 'animate-spin' : ''}`} />
              <span>Rescan</span>
            </button>
          </div>
        </div>

        {/* Local RF, Active Modes, and Multicast Transport Grid */}
        <div className="grid grid-cols-1 divide-y divide-[#222B38] md:grid-cols-3 md:divide-x md:divide-y-0">
          {/* Column 1: RF Channel */}
          <div className="px-5 py-4">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#64748B]">
              <Radio className="h-3.5 w-3.5 text-[#38BDF8]" />
              <span>RF Transceiver</span>
            </div>
            {localNode.rf.rxFreqMhz || localNode.rf.txFreqMhz ? (
              <div className="mt-2 space-y-1 font-mono text-sm tabular-nums">
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-xs text-[#64748B]">RX</span>
                  <span className="font-semibold text-[#EEF2F6]">
                    {formatFreqMhz(localNode.rf.rxFreqMhz)}
                  </span>
                </div>
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-xs text-[#64748B]">TX</span>
                  <span className="font-semibold text-[#EEF2F6]">
                    {formatFreqMhz(localNode.rf.txFreqMhz)}
                  </span>
                </div>
                <div className="flex items-baseline justify-between gap-2 pt-0.5 text-xs">
                  <span className="text-[#64748B]">Tone / CC</span>
                  <span className="text-[#38BDF8]">{localNode.rf.toneOrCc ?? 'None'}</span>
                </div>
              </div>
            ) : (
              <div className="mt-2 text-xs text-[#64748B]">
                No RF frequency scraped (hub / bridge node). Use{' '}
                <button
                  type="button"
                  onClick={() => openDrawer('override')}
                  className="text-[#38BDF8] underline cursor-pointer"
                >
                  Override
                </button>{' '}
                to advertise analog simplex/duplex RF.
              </div>
            )}
          </div>

          {/* Column 2: Active Modes & Software Stack */}
          <div className="px-5 py-4">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-[#64748B]">
              Active Modes & Software
            </div>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {localNode.activeModes.length > 0 ? (
                localNode.activeModes.map((mode) => (
                  <span
                    key={mode}
                    className="rounded border border-[#2B3749] bg-[#171F2A] px-2 py-0.5 font-mono text-xs font-semibold text-[#EEF2F6]"
                  >
                    {mode}
                  </span>
                ))
              ) : (
                <span className="text-xs text-[#64748B]">No active RF/digital modes</span>
              )}
            </div>
            <div className="mt-2.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#94A3B8]">
              <span className="text-[#64748B]">Stack:</span>
              <span className="font-mono text-[#CBD5E1]">
                {localNode.software.join(' · ') || 'Radio-Beacon'}
              </span>
            </div>
          </div>

          {/* Column 3: UDP Multicast Transport */}
          <div className="px-5 py-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#64748B]">
                <Network className="h-3.5 w-3.5 text-[#38BDF8]" />
                <span>Beacon Transport</span>
              </div>
              <span
                className={`font-mono text-[11px] ${
                  streamConnected ? 'text-[#86EFAC]' : 'text-[#FCD34D]'
                }`}
              >
                {streamConnected ? 'SSE Live' : 'Reconnecting'}
              </span>
            </div>
            <div className="mt-2 space-y-1 font-mono text-xs tabular-nums">
              <div className="flex justify-between gap-2">
                <span className="text-[#64748B]">Group / Port</span>
                <span className="text-[#EEF2F6]">
                  {network.transport === 'broadcast'
                    ? `255.255.255.255:${network.udpPort}`
                    : `${network.multicastGroup}:${network.udpPort}`}
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-[#64748B]">Packets TX / RX</span>
                <span className="text-[#CBD5E1]">
                  {network.packetsSent} / {network.packetsReceived}
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-[#64748B]">DockStar Socket</span>
                <span className="text-[#CBD5E1]">
                  {network.dockerSocketAvailable
                    ? `${network.dockerContainersDetected} container${network.dockerContainersDetected === 1 ? '' : 's'}`
                    : 'Not present'}
                </span>
              </div>
            </div>
            {network.lastError && (
              <p className="mt-1.5 truncate font-mono text-[11px] text-[#FCD34D]" title={network.lastError}>
                {network.lastError}
              </p>
            )}
          </div>
        </div>

        {/* Local Bound Ports Footer */}
        <div className="border-t border-[#222B38] bg-[#0E131A] px-5 py-3">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-[#64748B]">
              Bound Ports ({localPortEntries.length})
            </span>
            {localPortEntries.length > 0 ? (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-xs tabular-nums">
                {localPortEntries.map(([name, port]) => (
                  <span key={name} className="text-[#CBD5E1]">
                    <span className="text-[#64748B]">{name}:</span>
                    <span className="text-[#EEF2F6] font-semibold">{port}</span>
                  </span>
                ))}
              </div>
            ) : (
              <span className="font-mono text-xs text-[#64748B]">
                No local service ports detected
              </span>
            )}
          </div>
        </div>
      </section>

      {/* Discovered Network Peers Table */}
      <section className="rounded-md border border-[#222B38] bg-[#11161D]">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#222B38] px-5 py-3.5">
          <div>
            <h3 className="text-sm font-semibold text-[#EEF2F6]">
              Discovered Network Fleet
              <span className="ml-2 font-mono text-xs font-normal tabular-nums text-[#94A3B8]">
                ({peers.length} {peers.length === 1 ? 'instance' : 'instances'})
              </span>
            </h3>
            <p className="text-xs text-[#64748B]">
              Listening on UDP {network.udpPort} · Delayed &gt;20s · Stale &gt;{network.staleAfterSec}s · Expires &gt;{network.expireAfterSec}s
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#64748B]" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Filter callsign, port, IP..."
                className="w-48 rounded-md border border-[#222B38] bg-[#0B0F14] py-1.5 pl-8 pr-2.5 text-xs text-[#EEF2F6] placeholder-[#64748B] focus:border-[#38BDF8] focus:outline-none"
              />
            </div>

            <div className="inline-flex rounded-md border border-[#222B38] bg-[#0B0F14] p-0.5 text-xs">
              {(
                [
                  ['all', 'All'],
                  ['active', 'Active'],
                  ['conflicts', `Conflicts (${conflictNodeIds.size})`],
                  ['dockstar', 'DockStar'],
                  ['simulated', `Sim (${simulatedCount})`],
                ] as Array<[PeerFilter, string]>
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setPeerFilter(key)}
                  className={`rounded px-2.5 py-1 font-medium transition-colors cursor-pointer ${
                    peerFilter === key
                      ? 'bg-[#17202D] text-[#38BDF8]'
                      : 'text-[#94A3B8] hover:text-[#EEF2F6]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-[#222B38] bg-[#0E131A] text-[11px] font-semibold uppercase tracking-wider text-[#64748B]">
                <th className="py-2.5 pl-5 pr-3">Status</th>
                <th className="px-3 py-2.5">Node &amp; Host</th>
                <th className="px-3 py-2.5">Software Stack</th>
                <th className="px-3 py-2.5">RF Frequency &amp; Tone/CC</th>
                <th className="px-3 py-2.5">Modes</th>
                <th className="py-2.5 pl-3 pr-5 text-right">Bound Ports</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1C2430]">
              {filteredPeers.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-5 py-10 text-center">
                    <Radar className="mx-auto h-7 w-7 text-[#475569]" />
                    <p className="mt-2 text-sm font-medium text-[#CBD5E1]">
                      No matching peers found
                    </p>
                    <p className="mt-1 text-xs text-[#64748B]">
                      Peers running the beacon on UDP {network.udpPort} appear automatically within 10 seconds.
                    </p>
                    <button
                      type="button"
                      onClick={() => openDrawer('simulate')}
                      className="mt-3 inline-flex items-center gap-1.5 rounded-md border border-[#222B38] bg-[#171F2A] px-3 py-1.5 text-xs font-medium text-[#EEF2F6] hover:border-[#38BDF8] cursor-pointer"
                    >
                      <FlaskConical className="h-3.5 w-3.5 text-[#38BDF8]" />
                      <span>Simulate a Network Peer</span>
                    </button>
                  </td>
                </tr>
              ) : (
                filteredPeers.map((peer) => {
                  const isExpanded = Boolean(expandedRows[peer.instanceId]);
                  const hasConflict = conflictNodeIds.has(peer.instanceId);
                  const portList = Object.entries(peer.ports);
                  const safeUrl = isSafeHttpUrl(peer.webUiUrl) ? peer.webUiUrl : '';

                  return (
                    <FragmentRow
                      key={peer.instanceId}
                      peer={peer}
                      isExpanded={isExpanded}
                      hasConflict={hasConflict}
                      portList={portList}
                      safeUrl={safeUrl}
                      onToggle={() => toggleRow(peer.instanceId)}
                      onRemoveSimulated={
                        peer.simulated ? () => void handleRemoveSimulated(peer.instanceId) : undefined
                      }
                      renderHealth={() => renderHealthCell(peer.health, peer.ageSec, peer.isSelf)}
                    />
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Manual Override / Simulator / Deploy Slide-Over Drawer */}
      {drawerOpen && (
        <div className="fixed inset-0 z-50 flex justify-end bg-black/60 backdrop-blur-[2px]">
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Beacon configuration and simulator"
            className="flex h-full w-full max-w-lg flex-col border-l border-[#222B38] bg-[#0E131A]"
          >
            {/* Drawer Header */}
            <div className="flex items-center justify-between border-b border-[#222B38] px-5 py-3.5">
              <div className="flex items-center gap-2">
                <Radar className="h-4 w-4 text-[#38BDF8]" />
                <h3 className="text-sm font-semibold text-[#EEF2F6]">
                  Fleet Beacon Controls
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                aria-label="Close drawer"
                className="rounded p-1 text-[#94A3B8] hover:bg-[#171F2A] hover:text-[#EEF2F6] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Drawer Tabs */}
            <div className="grid grid-cols-3 border-b border-[#222B38] bg-[#0B0F14] text-xs font-medium">
              {(
                [
                  ['override', 'Local Override'],
                  ['simulate', 'Simulate Peer'],
                  ['deploy', 'Deploy (3099)'],
                ] as Array<[DrawerTab, string]>
              ).map(([tab, label]) => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setDrawerTab(tab)}
                  className={`border-b-2 py-2.5 text-center transition-colors cursor-pointer ${
                    drawerTab === tab
                      ? 'border-[#38BDF8] text-[#EEF2F6]'
                      : 'border-transparent text-[#94A3B8] hover:text-[#EEF2F6]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {/* Drawer Body */}
            <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
              {drawerTab === 'override' && (
                <>
                  <p className="text-xs text-[#94A3B8]">
                    Values saved here write to <span className="font-mono text-[#CBD5E1]">node-beacon.json</span> and override auto-scraped config files — ideal for analog simplex nodes, antenna notes, or custom Web UI URLs.
                  </p>

                  <div className="grid grid-cols-2 gap-3">
                    <label className="block">
                      <span className="text-[11px] font-medium text-[#94A3B8]">Callsign</span>
                      <input
                        type="text"
                        value={ovCallsign}
                        onChange={(e) => setOvCallsign(e.target.value)}
                        placeholder={localNode.callsign}
                        className="mt-1 w-full rounded border border-[#222B38] bg-[#11161D] px-2.5 py-1.5 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                      />
                    </label>
                    <label className="block">
                      <span className="text-[11px] font-medium text-[#94A3B8]">ASL / Primary Node ID</span>
                      <input
                        type="text"
                        value={ovNodeId}
                        onChange={(e) => setOvNodeId(e.target.value)}
                        placeholder={localNode.nodeId}
                        className="mt-1 w-full rounded border border-[#222B38] bg-[#11161D] px-2.5 py-1.5 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                      />
                    </label>
                    <label className="block">
                      <span className="text-[11px] font-medium text-[#94A3B8]">DMR ID (7-digit)</span>
                      <input
                        type="text"
                        value={ovDmrId}
                        onChange={(e) => setOvDmrId(e.target.value)}
                        placeholder={localNode.dmrId ?? '3100001'}
                        className="mt-1 w-full rounded border border-[#222B38] bg-[#11161D] px-2.5 py-1.5 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                      />
                    </label>
                    <label className="block">
                      <span className="text-[11px] font-medium text-[#94A3B8]">DMR SSID (2-digit)</span>
                      <input
                        type="text"
                        value={ovDmrSsid}
                        onChange={(e) => setOvDmrSsid(e.target.value)}
                        placeholder={localNode.dmrSsid ?? '01'}
                        className="mt-1 w-full rounded border border-[#222B38] bg-[#11161D] px-2.5 py-1.5 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                      />
                    </label>
                    <label className="block">
                      <span className="text-[11px] font-medium text-[#94A3B8]">RX Frequency (MHz)</span>
                      <input
                        type="text"
                        value={ovRxFreq}
                        onChange={(e) => setOvRxFreq(e.target.value)}
                        placeholder="438.8000"
                        className="mt-1 w-full rounded border border-[#222B38] bg-[#11161D] px-2.5 py-1.5 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                      />
                    </label>
                    <label className="block">
                      <span className="text-[11px] font-medium text-[#94A3B8]">TX Frequency (MHz)</span>
                      <input
                        type="text"
                        value={ovTxFreq}
                        onChange={(e) => setOvTxFreq(e.target.value)}
                        placeholder="438.8000"
                        className="mt-1 w-full rounded border border-[#222B38] bg-[#11161D] px-2.5 py-1.5 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                      />
                    </label>
                  </div>

                  <label className="block">
                    <span className="text-[11px] font-medium text-[#94A3B8]">PL Tone / DMR Color Code</span>
                    <input
                      type="text"
                      value={ovToneOrCc}
                      onChange={(e) => setOvToneOrCc(e.target.value)}
                      placeholder="PL 100.0 or CC1"
                      className="mt-1 w-full rounded border border-[#222B38] bg-[#11161D] px-2.5 py-1.5 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                    />
                  </label>

                  <div>
                    <span className="text-[11px] font-medium text-[#94A3B8]">Active Modes Override</span>
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      {AVAILABLE_MODES.map((m) => {
                        const checked = ovModes.includes(m);
                        return (
                          <button
                            key={m}
                            type="button"
                            onClick={() => toggleOverrideMode(m)}
                            className={`rounded border px-2 py-1 font-mono text-xs cursor-pointer ${
                              checked
                                ? 'border-[#38BDF8] bg-[#0F2436] text-[#7DD3FC]'
                                : 'border-[#222B38] bg-[#11161D] text-[#94A3B8] hover:text-[#EEF2F6]'
                            }`}
                          >
                            {m}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <label className="block">
                    <span className="text-[11px] font-medium text-[#94A3B8]">
                      Extra Ports (<span className="font-mono">name:port, name:port</span>)
                    </span>
                    <input
                      type="text"
                      value={ovExtraPorts}
                      onChange={(e) => setOvExtraPorts(e.target.value)}
                      placeholder="iax2:4569, echolink:5198"
                      className="mt-1 w-full rounded border border-[#222B38] bg-[#11161D] px-2.5 py-1.5 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                    />
                  </label>

                  <label className="block">
                    <span className="text-[11px] font-medium text-[#94A3B8]">Web UI URL (http:// or https://)</span>
                    <input
                      type="url"
                      value={ovWebUiUrl}
                      onChange={(e) => setOvWebUiUrl(e.target.value)}
                      placeholder={localNode.webUiUrl}
                      className="mt-1 w-full rounded border border-[#222B38] bg-[#11161D] px-2.5 py-1.5 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                    />
                  </label>

                  <label className="block">
                    <span className="text-[11px] font-medium text-[#94A3B8]">Site / Antenna Note</span>
                    <input
                      type="text"
                      value={ovSiteNote}
                      onChange={(e) => setOvSiteNote(e.target.value)}
                      placeholder="Shack attic J-pole · 5W SA818 simplex"
                      className="mt-1 w-full rounded border border-[#222B38] bg-[#11161D] px-2.5 py-1.5 text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                    />
                  </label>

                  <div className="flex items-center justify-between gap-2 pt-2 border-t border-[#222B38]">
                    <button
                      type="button"
                      disabled={savingOverride}
                      onClick={() => void handleClearOverride()}
                      className="rounded border border-[#222B38] px-3 py-1.5 text-xs font-medium text-[#94A3B8] hover:border-[#DC2626]/60 hover:text-[#FCA5A5] cursor-pointer"
                    >
                      Reset to Auto
                    </button>
                    <button
                      type="button"
                      disabled={savingOverride}
                      onClick={() => void handleSaveOverride()}
                      className="rounded bg-[#38BDF8] px-4 py-1.5 text-xs font-semibold text-[#0B0F14] hover:bg-[#7DD3FC] disabled:opacity-50 cursor-pointer"
                    >
                      {savingOverride ? 'Saving...' : 'Save node-beacon.json'}
                    </button>
                  </div>
                </>
              )}

              {drawerTab === 'simulate' && (
                <>
                  <p className="text-xs text-[#94A3B8]">
                    Inject synthetic LAN peers to test conflict detection rules and live heartbeat states without touching real radios.
                  </p>

                  <div className="space-y-2">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-[#64748B]">
                      Quick Collision Test Presets
                    </div>
                    <button
                      type="button"
                      disabled={simulating}
                      onClick={() => void handleSimulatePreset('host-port')}
                      className="flex w-full items-start justify-between gap-3 rounded border border-[#DC2626]/40 bg-[#1B1114] px-3 py-2.5 text-left hover:border-[#DC2626] cursor-pointer"
                    >
                      <div>
                        <div className="text-xs font-semibold text-[#FEE2E2]">
                          Host / Container Port Collision
                        </div>
                        <div className="text-[11px] text-[#94A3B8]">
                          Same local IP binding an identical UDP port (Critical)
                        </div>
                      </div>
                      <span className="font-mono text-[10px] uppercase text-[#FCA5A5]">Critical</span>
                    </button>

                    <button
                      type="button"
                      disabled={simulating}
                      onClick={() => void handleSimulatePreset('rf-proximity')}
                      className="flex w-full items-start justify-between gap-3 rounded border border-[#F59E0B]/40 bg-[#1B160D] px-3 py-2.5 text-left hover:border-[#F59E0B] cursor-pointer"
                    >
                      <div>
                        <div className="text-xs font-semibold text-[#FEF3C7]">
                          RF Proximity (+12.5 kHz Adjacent)
                        </div>
                        <div className="text-[11px] text-[#94A3B8]">
                          Hotspot within ±25 kHz of local RF frequency
                        </div>
                      </div>
                      <span className="font-mono text-[10px] uppercase text-[#FCD34D]">RF Alert</span>
                    </button>

                    <button
                      type="button"
                      disabled={simulating}
                      onClick={() => void handleSimulatePreset('lan-nat')}
                      className="flex w-full items-start justify-between gap-3 rounded border border-[#F59E0B]/30 bg-[#14171E] px-3 py-2.5 text-left hover:border-[#F59E0B] cursor-pointer"
                    >
                      <div>
                        <div className="text-xs font-semibold text-[#EEF2F6]">
                          LAN NAT Gateway Port Overlap
                        </div>
                        <div className="text-[11px] text-[#94A3B8]">
                          Sibling LAN host sharing external port 4569 / 62031
                        </div>
                      </div>
                      <span className="font-mono text-[10px] uppercase text-[#FCD34D]">Warning</span>
                    </button>

                    <button
                      type="button"
                      disabled={simulating}
                      onClick={() => void handleSimulatePreset('duplicate-node')}
                      className="flex w-full items-start justify-between gap-3 rounded border border-[#F59E0B]/30 bg-[#14171E] px-3 py-2.5 text-left hover:border-[#F59E0B] cursor-pointer"
                    >
                      <div>
                        <div className="text-xs font-semibold text-[#EEF2F6]">
                          Duplicate Node ID / Bridge Loop
                        </div>
                        <div className="text-[11px] text-[#94A3B8]">
                          Second instance advertising the same ASL Node ID &amp; DMR SSID
                        </div>
                      </div>
                      <span className="font-mono text-[10px] uppercase text-[#FCD34D]">Warning</span>
                    </button>

                    <button
                      type="button"
                      disabled={simulating}
                      onClick={() => void handleSimulatePreset('delayed')}
                      className="flex w-full items-start justify-between gap-3 rounded border border-[#222B38] bg-[#11161D] px-3 py-2.5 text-left hover:border-[#38BDF8] cursor-pointer"
                    >
                      <div>
                        <div className="text-xs font-semibold text-[#EEF2F6]">
                          Delayed Heartbeat Peer (&gt;20s)
                        </div>
                        <div className="text-[11px] text-[#94A3B8]">
                          Non-conflicting peer showing amber delayed heartbeat
                        </div>
                      </div>
                      <span className="font-mono text-[10px] uppercase text-[#94A3B8]">Health</span>
                    </button>
                  </div>

                  {/* Custom Simulated Peer Form */}
                  <div className="space-y-3 border-t border-[#222B38] pt-4">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-[#64748B]">
                      Custom Simulated Peer
                    </div>
                    <div className="grid grid-cols-2 gap-2.5">
                      <label className="block">
                        <span className="text-[11px] text-[#94A3B8]">Callsign</span>
                        <input
                          type="text"
                          value={simCallsign}
                          onChange={(e) => setSimCallsign(e.target.value)}
                          className="mt-1 w-full rounded border border-[#222B38] bg-[#11161D] px-2.5 py-1.5 font-mono text-xs text-[#EEF2F6]"
                        />
                      </label>
                      <label className="block">
                        <span className="text-[11px] text-[#94A3B8]">Node ID</span>
                        <input
                          type="text"
                          value={simNodeId}
                          onChange={(e) => setSimNodeId(e.target.value)}
                          className="mt-1 w-full rounded border border-[#222B38] bg-[#11161D] px-2.5 py-1.5 font-mono text-xs text-[#EEF2F6]"
                        />
                      </label>
                      <label className="block">
                        <span className="text-[11px] text-[#94A3B8]">Hostname</span>
                        <input
                          type="text"
                          value={simHostname}
                          onChange={(e) => setSimHostname(e.target.value)}
                          className="mt-1 w-full rounded border border-[#222B38] bg-[#11161D] px-2.5 py-1.5 font-mono text-xs text-[#EEF2F6]"
                        />
                      </label>
                      <label className="block">
                        <span className="text-[11px] text-[#94A3B8]">IP (blank = sibling LAN)</span>
                        <input
                          type="text"
                          value={simIp}
                          onChange={(e) => setSimIp(e.target.value)}
                          placeholder="192.168.1.57"
                          className="mt-1 w-full rounded border border-[#222B38] bg-[#11161D] px-2.5 py-1.5 font-mono text-xs text-[#EEF2F6]"
                        />
                      </label>
                      <label className="block">
                        <span className="text-[11px] text-[#94A3B8]">RX Freq (MHz)</span>
                        <input
                          type="text"
                          value={simRxFreq}
                          onChange={(e) => setSimRxFreq(e.target.value)}
                          className="mt-1 w-full rounded border border-[#222B38] bg-[#11161D] px-2.5 py-1.5 font-mono text-xs text-[#EEF2F6]"
                        />
                      </label>
                      <label className="block">
                        <span className="text-[11px] text-[#94A3B8]">TX Freq (MHz)</span>
                        <input
                          type="text"
                          value={simTxFreq}
                          onChange={(e) => setSimTxFreq(e.target.value)}
                          className="mt-1 w-full rounded border border-[#222B38] bg-[#11161D] px-2.5 py-1.5 font-mono text-xs text-[#EEF2F6]"
                        />
                      </label>
                    </div>
                    <div className="grid grid-cols-2 gap-2.5">
                      <label className="block">
                        <span className="text-[11px] text-[#94A3B8]">Tone / CC</span>
                        <input
                          type="text"
                          value={simTone}
                          onChange={(e) => setSimTone(e.target.value)}
                          className="mt-1 w-full rounded border border-[#222B38] bg-[#11161D] px-2.5 py-1.5 font-mono text-xs text-[#EEF2F6]"
                        />
                      </label>
                      <label className="block">
                        <span className="text-[11px] text-[#94A3B8]">Ports (key:port)</span>
                        <input
                          type="text"
                          value={simPorts}
                          onChange={(e) => setSimPorts(e.target.value)}
                          className="mt-1 w-full rounded border border-[#222B38] bg-[#11161D] px-2.5 py-1.5 font-mono text-xs text-[#EEF2F6]"
                        />
                      </label>
                    </div>
                    <label className="block">
                      <span className="text-[11px] text-[#94A3B8]">Note</span>
                      <input
                        type="text"
                        value={simSiteNote}
                        onChange={(e) => setSimSiteNote(e.target.value)}
                        className="mt-1 w-full rounded border border-[#222B38] bg-[#11161D] px-2.5 py-1.5 text-xs text-[#EEF2F6]"
                      />
                    </label>
                    <div className="flex items-center justify-between gap-2 pt-1">
                      {simulatedCount > 0 ? (
                        <button
                          type="button"
                          onClick={() => void handleRemoveSimulated()}
                          className="rounded border border-[#222B38] px-3 py-1.5 text-xs text-[#FCA5A5] hover:border-[#DC2626] cursor-pointer"
                        >
                          Clear All ({simulatedCount})
                        </button>
                      ) : (
                        <span />
                      )}
                      <button
                        type="button"
                        disabled={simulating}
                        onClick={() => void handleSimulateCustom()}
                        className="rounded bg-[#38BDF8] px-3.5 py-1.5 text-xs font-semibold text-[#0B0F14] hover:bg-[#7DD3FC] disabled:opacity-50 cursor-pointer"
                      >
                        Add Simulated Peer
                      </button>
                    </div>
                  </div>
                </>
              )}

              {drawerTab === 'deploy' && (
                <>
                  <p className="text-xs text-[#94A3B8]">
                    Run the beacon standalone on every Raspberry Pi, Debian node, or DockStar host on port{' '}
                    <span className="font-mono text-[#EEF2F6]">3099</span> via{' '}
                    <span className="font-mono text-[#CBD5E1]">npm run beacon</span>.
                  </p>

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="font-mono text-xs font-semibold text-[#EEF2F6]">
                        deploy/radio-beacon.service
                      </span>
                      <button
                        type="button"
                        onClick={() => void handleCopySnippet('systemd', SYSTEMD_SNIPPET)}
                        className="inline-flex items-center gap-1 rounded border border-[#222B38] px-2 py-1 text-[11px] text-[#CBD5E1] hover:border-[#38BDF8] cursor-pointer"
                      >
                        {copiedKey === 'systemd' ? (
                          <Check className="h-3 w-3 text-[#22C55E]" />
                        ) : (
                          <Copy className="h-3 w-3" />
                        )}
                        <span>{copiedKey === 'systemd' ? 'Copied' : 'Copy'}</span>
                      </button>
                    </div>
                    <pre className="overflow-x-auto rounded border border-[#222B38] bg-[#0B0F14] p-3 font-mono text-[11px] leading-relaxed text-[#CBD5E1]">
                      {SYSTEMD_SNIPPET}
                    </pre>
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="font-mono text-xs font-semibold text-[#EEF2F6]">
                        deploy/Dockerfile.beacon
                      </span>
                      <button
                        type="button"
                        onClick={() => void handleCopySnippet('docker', DOCKERFILE_SNIPPET)}
                        className="inline-flex items-center gap-1 rounded border border-[#222B38] px-2 py-1 text-[11px] text-[#CBD5E1] hover:border-[#38BDF8] cursor-pointer"
                      >
                        {copiedKey === 'docker' ? (
                          <Check className="h-3 w-3 text-[#22C55E]" />
                        ) : (
                          <Copy className="h-3 w-3" />
                        )}
                        <span>{copiedKey === 'docker' ? 'Copied' : 'Copy'}</span>
                      </button>
                    </div>
                    <pre className="overflow-x-auto rounded border border-[#222B38] bg-[#0B0F14] p-3 font-mono text-[11px] leading-relaxed text-[#CBD5E1]">
                      {DOCKERFILE_SNIPPET}
                    </pre>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

interface FragmentRowProps {
  peer: FleetSnapshot['peers'][number];
  isExpanded: boolean;
  hasConflict: boolean;
  portList: Array<[string, number | string]>;
  safeUrl: string;
  onToggle: () => void;
  onRemoveSimulated?: () => void;
  renderHealth: () => ReactNode;
}

function FragmentRow({
  peer,
  isExpanded,
  hasConflict,
  portList,
  safeUrl,
  onToggle,
  onRemoveSimulated,
  renderHealth,
}: FragmentRowProps) {
  const isDuplex =
    peer.rf.rxFreqMhz !== null &&
    peer.rf.txFreqMhz !== null &&
    Math.abs(peer.rf.rxFreqMhz - peer.rf.txFreqMhz) > 0.0001;

  return (
    <>
      <tr className="hover:bg-[#151C26]/70 transition-colors">
        <td className="whitespace-nowrap py-3 pl-5 pr-3 align-top">{renderHealth()}</td>
        <td className="px-3 py-3 align-top">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-sm font-bold text-[#EEF2F6]">{peer.callsign}</span>
            <span className="font-mono text-xs tabular-nums text-[#94A3B8]">
              #{peer.nodeId}
            </span>
            {hasConflict && (
              <span className="rounded border border-[#DC2626]/50 bg-[#261114] px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase text-[#FCA5A5]">
                Conflict
              </span>
            )}
            {peer.simulated && (
              <span className="rounded border border-[#38BDF8]/40 bg-[#0F2436] px-1.5 py-0.5 font-mono text-[10px] uppercase text-[#7DD3FC]">
                Sim
              </span>
            )}
            {peer.containerName && (
              <span className="inline-flex items-center gap-1 font-mono text-[10px] text-[#94A3B8]">
                <Container className="h-3 w-3 text-[#38BDF8]" />
                {peer.containerName}
              </span>
            )}
          </div>
          <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[11px] text-[#94A3B8]">
            {safeUrl ? (
              <a
                href={safeUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 font-mono text-[#38BDF8] hover:underline"
              >
                <span>{peer.hostname}</span>
                <ExternalLink className="h-3 w-3" />
              </a>
            ) : (
              <span className="font-mono">{peer.hostname}</span>
            )}
            <span className="text-[#475569]">·</span>
            <span className="font-mono tabular-nums text-[#CBD5E1]">{peer.ipAddress}</span>
          </div>
        </td>
        <td className="px-3 py-3 align-top">
          <div className="flex flex-wrap gap-1">
            {peer.software.map((sw) => (
              <span
                key={sw}
                className="rounded border border-[#222B38] bg-[#0E131A] px-1.5 py-0.5 font-mono text-[11px] text-[#CBD5E1]"
              >
                {sw}
              </span>
            ))}
          </div>
        </td>
        <td className="whitespace-nowrap px-3 py-3 align-top font-mono tabular-nums">
          {peer.rf.rxFreqMhz !== null ? (
            <div className="space-y-0.5">
              <div className="text-xs text-[#EEF2F6]">
                {isDuplex ? `RX ${peer.rf.rxFreqMhz.toFixed(4)}` : `${peer.rf.rxFreqMhz.toFixed(4)} MHz`}
              </div>
              {isDuplex && peer.rf.txFreqMhz !== null && (
                <div className="text-[11px] text-[#94A3B8]">
                  TX {peer.rf.txFreqMhz.toFixed(4)}
                </div>
              )}
              {peer.rf.toneOrCc && (
                <div className="text-[11px] text-[#38BDF8]">{peer.rf.toneOrCc}</div>
              )}
            </div>
          ) : (
            <span className="text-xs text-[#64748B]">No RF (IP Node)</span>
          )}
        </td>
        <td className="px-3 py-3 align-top">
          <div className="flex flex-wrap gap-1 font-mono text-[11px] text-[#CBD5E1]">
            {peer.activeModes.length > 0 ? peer.activeModes.join(' · ') : <span className="text-[#64748B]">—</span>}
          </div>
        </td>
        <td className="whitespace-nowrap py-3 pl-3 pr-5 text-right align-top">
          <button
            type="button"
            onClick={onToggle}
            aria-expanded={isExpanded}
            className="inline-flex items-center gap-1.5 rounded border border-[#222B38] bg-[#0E131A] px-2 py-1 font-mono text-[11px] tabular-nums text-[#CBD5E1] hover:border-[#38BDF8] hover:text-[#EEF2F6] cursor-pointer"
          >
            <span>
              {portList.length > 0
                ? `${portList
                    .slice(0, 2)
                    .map(([, p]) => p)
                    .join(', ')}${portList.length > 2 ? ` +${portList.length - 2}` : ''}`
                : '0 ports'}
            </span>
            {isExpanded ? (
              <ChevronDown className="h-3.5 w-3.5 text-[#94A3B8]" />
            ) : (
              <ChevronRight className="h-3.5 w-3.5 text-[#94A3B8]" />
            )}
          </button>
        </td>
      </tr>

      {isExpanded && (
        <tr className="bg-[#0C1117]">
          <td colSpan={6} className="px-5 py-3.5">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="space-y-2">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-[#64748B]">
                  Exposed &amp; Bound Ports ({portList.length})
                </div>
                {portList.length > 0 ? (
                  <div className="flex flex-wrap gap-x-4 gap-y-1 font-mono text-xs tabular-nums">
                    {portList.map(([k, v]) => (
                      <span key={k} className="text-[#CBD5E1]">
                        <span className="text-[#64748B]">{k}:</span>
                        <span className="font-semibold text-[#EEF2F6]">{v}</span>
                      </span>
                    ))}
                  </div>
                ) : (
                  <div className="font-mono text-xs text-[#64748B]">No ports advertised</div>
                )}

                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 pt-1 text-xs text-[#94A3B8]">
                  <span>
                    Uptime:{' '}
                    <span className="font-mono tabular-nums text-[#CBD5E1]">
                      {formatUptime(peer.uptimeSec)}
                    </span>
                  </span>
                  {peer.dmrId && (
                    <span>
                      DMR ID:{' '}
                      <span className="font-mono tabular-nums text-[#CBD5E1]">
                        {peer.dmrId}
                        {peer.dmrSsid ? `-${peer.dmrSsid}` : ''}
                      </span>
                    </span>
                  )}
                  <span>
                    Source: <span className="font-mono text-[#CBD5E1]">{peer.source ?? 'multicast'}</span>
                  </span>
                  {peer.siteNote && <span>Note: {peer.siteNote}</span>}
                </div>
              </div>

              <div className="flex items-center gap-2">
                {safeUrl && (
                  <a
                    href={safeUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 rounded border border-[#222B38] bg-[#11161D] px-2.5 py-1 text-xs font-medium text-[#38BDF8] hover:border-[#38BDF8]"
                  >
                    <span>Open Node Console</span>
                    <ExternalLink className="h-3 w-3" />
                  </a>
                )}
                {onRemoveSimulated && (
                  <button
                    type="button"
                    onClick={onRemoveSimulated}
                    className="inline-flex items-center gap-1 rounded border border-[#DC2626]/40 bg-[#261114] px-2.5 py-1 text-xs font-medium text-[#FCA5A5] hover:border-[#DC2626] cursor-pointer"
                  >
                    <Trash2 className="h-3 w-3" />
                    <span>Remove</span>
                  </button>
                )}
              </div>
            </div>
          </td>
        </tr>
      )}
    </>
  );
}
