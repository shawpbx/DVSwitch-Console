import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  FileCode2,
  Menu,
  Network,
  PhoneCall,
  Radio,
  RefreshCw,
  Server,
  SlidersHorizontal,
  TerminalSquare,
  X,
} from 'lucide-react';
import type {
  AllStarConfig,
  AnalogReflectorConfig,
  AudioStreamTelemetry,
  BridgeConfig,
  ConsoleSnapshot,
  DeployConfigResult,
  HeardEntry,
  InstallerOptions,
  LogEntry,
  ServiceUnit,
  StationIdentity,
} from './types/dvswitch';
import { AudioMonitorView } from './components/AudioMonitorView';
import { BridgeConfigView } from './components/BridgeConfigView';
import { AnalogBridgeView } from './components/AnalogBridgeView';
import { AslConfigView } from './components/AslConfigView';
import { AnalogReflectorView } from './components/AnalogReflectorView';
import { InstallerView } from './components/InstallerView';
import { ServicesLogsView } from './components/ServicesLogsView';
import { ConfigFilesView } from './components/ConfigFilesView';

type WorkspaceTab =
  | 'monitor'
  | 'bridges'
  | 'analog-bridge'
  | 'asl-config'
  | 'analog-reflector'
  | 'installer'
  | 'services'
  | 'config-files';

const NAV_ITEMS: {
  id: WorkspaceTab;
  label: string;
  breadcrumb: string;
  icon: typeof Activity;
}[] = [
  {
    id: 'monitor',
    label: 'Audio Monitor',
    breadcrumb: 'Audio Stream Status',
    icon: Activity,
  },
  {
    id: 'bridges',
    label: 'Bridge Config',
    breadcrumb: 'Digital Voice Bridges',
    icon: Network,
  },
  {
    id: 'analog-bridge',
    label: 'Analog_Bridge.ini',
    breadcrumb: 'Analog_Bridge & AllStarLink (Local / Remote)',
    icon: SlidersHorizontal,
  },
  {
    id: 'asl-config',
    label: 'ASL Configuration',
    breadcrumb: 'AllStarLink 3 & EchoLink',
    icon: PhoneCall,
  },
  {
    id: 'analog-reflector',
    label: 'Analog_Reflector',
    breadcrumb: 'Analog_Reflector (WebRTC & DVSwitch Mobile)',
    icon: Radio,
  },
  {
    id: 'installer',
    label: 'Debian 13 Installer',
    breadcrumb: 'Debian 13 Trixie Installer',
    icon: TerminalSquare,
  },
  {
    id: 'services',
    label: 'Services & Logs',
    breadcrumb: 'Systemd Daemons & Journal',
    icon: Server,
  },
  {
    id: 'config-files',
    label: 'Configuration Files',
    breadcrumb: 'Live Generated Configuration Files',
    icon: FileCode2,
  },
];

export default function App() {
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('monitor');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [snapshot, setSnapshot] = useState<ConsoleSnapshot | null>(null);
  const [streams, setStreams] = useState<AudioStreamTelemetry[]>([]);
  const [selectedBridgeId, setSelectedBridgeId] = useState<string>('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [deployingConfigs, setDeployingConfigs] = useState(false);

  const showNotice = useCallback((message: string) => {
    setNotice(message);
    window.setTimeout(() => {
      setNotice((current) => (current === message ? null : current));
    }, 3200);
  }, []);

  const fetchSnapshot = useCallback(async () => {
    try {
      const res = await fetch('/api/state');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as ConsoleSnapshot;
      setSnapshot(data);
      setSelectedBridgeId((prev) =>
        prev && data.bridges.some((b) => b.id === prev) ? prev : data.bridges[0]?.id ?? ''
      );
      setError(null);
    } catch (err) {
      setError(`Unable to connect to DVSwitch backend: ${(err as Error).message}`);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchSnapshot();
  }, [fetchSnapshot]);

  // Real-time Server-Sent Events subscription for audio telemetry, Last Heard, services, and logs
  useEffect(() => {
    const es = new EventSource('/api/telemetry/stream');
    es.onmessage = (event) => {
      try {
        const payload = JSON.parse(event.data) as {
          streams: AudioStreamTelemetry[];
          heard: HeardEntry[];
          logs: LogEntry[];
          services: ServiceUnit[];
        };
        setStreams(payload.streams);
        setSnapshot((prev) =>
          prev
            ? {
                ...prev,
                heard: payload.heard,
                logs: payload.logs,
                services: payload.services,
              }
            : prev
        );
      } catch {
        // Ignore malformed frame
      }
    };

    return () => {
      es.close();
    };
  }, []);

  const handleSaveStation = async (station: StationIdentity) => {
    const res = await fetch('/api/station', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(station),
    });
    if (!res.ok) {
      showNotice('Failed to save station identity');
      return;
    }
    const updated = (await res.json()) as StationIdentity;
    setSnapshot((prev) => (prev ? { ...prev, station: updated } : prev));
    showNotice(`Saved station ${updated.callsign} (DMR ${updated.dmrId})`);
  };

  const handleAddBridge = async (bridge: Partial<BridgeConfig>) => {
    const res = await fetch('/api/bridges', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(bridge),
    });
    if (!res.ok) {
      showNotice('Failed to add bridge');
      return;
    }
    const created = (await res.json()) as BridgeConfig;
    setSnapshot((prev) =>
      prev ? { ...prev, bridges: [...prev.bridges, created] } : prev
    );
    setSelectedBridgeId(created.id);
    showNotice(`Added bridge "${created.name}"`);
  };

  const handleUpdateBridge = async (id: string, patch: Partial<BridgeConfig>) => {
    const res = await fetch(`/api/bridges/${encodeURIComponent(id)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    });
    if (!res.ok) {
      showNotice('Failed to update bridge settings');
      return;
    }
    const updated = (await res.json()) as BridgeConfig;
    setSnapshot((prev) =>
      prev
        ? {
            ...prev,
            bridges: prev.bridges.map((b) => (b.id === id ? updated : b)),
          }
        : prev
    );
    showNotice(`Updated "${updated.name}"`);
  };

  const handleDeleteBridge = async (id: string) => {
    const res = await fetch(`/api/bridges/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
    if (!res.ok) {
      showNotice('Failed to remove bridge');
      return;
    }
    setSnapshot((prev) => {
      if (!prev) return prev;
      const remaining = prev.bridges.filter((b) => b.id !== id);
      setSelectedBridgeId((curr) => (curr === id ? remaining[0]?.id ?? '' : curr));
      return { ...prev, bridges: remaining };
    });
    showNotice('Bridge profile removed');
  };

  const handleTuneBridge = async (
    id: string,
    talkgroup: string,
    talkgroupLabel?: string
  ) => {
    const res = await fetch(`/api/bridges/${encodeURIComponent(id)}/tune`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ talkgroup, talkgroupLabel }),
    });
    if (!res.ok) {
      showNotice('Unable to tune talkgroup');
      return;
    }
    const updated = (await res.json()) as BridgeConfig;
    setSnapshot((prev) =>
      prev
        ? {
            ...prev,
            bridges: prev.bridges.map((b) => (b.id === id ? updated : b)),
          }
        : prev
    );
    showNotice(`Tuned ${updated.name} to ${updated.talkgroupLabel}`);
  };

  const handleUpdateInstaller = async (patch: Partial<InstallerOptions>) => {
    const res = await fetch('/api/installer/options', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    });
    if (!res.ok) return;
    const updated = (await res.json()) as InstallerOptions;
    setSnapshot((prev) => (prev ? { ...prev, installer: updated } : prev));
  };

  const handleSaveAllStar = async (
    config: AllStarConfig
  ): Promise<{ ok: boolean; error?: string }> => {
    const res = await fetch('/api/allstar', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(config),
    });
    if (!res.ok) {
      let errMsg = 'Unable to save AllStarLink / EchoLink settings';
      try {
        const body = (await res.json()) as { error?: string };
        if (body?.error) errMsg = body.error;
      } catch {
        // Use fallback error message
      }
      showNotice(errMsg);
      return { ok: false, error: errMsg };
    }
    const updated = (await res.json()) as AllStarConfig;
    setSnapshot((prev) =>
      prev
        ? {
            ...prev,
            allstar: updated,
            installer: { ...prev.installer, aslIaxPort: updated.iaxPort },
          }
        : prev
    );
    const nodeCount = updated.nodes?.length ?? 1;
    const nodeSummary =
      nodeCount > 1
        ? `${nodeCount} ASL3 nodes`
        : `ASL3 node ${updated.nodeNumber}`;
    showNotice(
      `Saved ${nodeSummary} (EchoLink ${updated.echolink.enabled ? updated.echolink.callsign : 'disabled'})`
    );
    return { ok: true };
  };

  const handleDeployAllStar = async (
    restartAsterisk = true
  ): Promise<DeployConfigResult | null> => {
    const res = await fetch('/api/allstar/deploy', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ restartAsterisk }),
    });
    if (!res.ok) {
      showNotice('Failed to write AllStarLink / EchoLink configs');
      return null;
    }
    const result = (await res.json()) as DeployConfigResult;
    await fetchSnapshot();
    showNotice(
      result.warnings.length > 0
        ? `ASL3 deployed with warnings (${result.writtenFiles.length} file(s))`
        : `Wrote ${result.writtenFiles.length} Asterisk config(s) & restarted Asterisk`
    );
    return result;
  };

  const handleSaveAnalogReflector = async (
    config: AnalogReflectorConfig
  ): Promise<{ ok: boolean; error?: string }> => {
    const res = await fetch('/api/analog-reflector', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(config),
    });
    if (!res.ok) {
      let errMsg = 'Unable to save Analog_Reflector settings';
      try {
        const body = (await res.json()) as { error?: string };
        if (body?.error) errMsg = body.error;
      } catch {
        // Use fallback error message
      }
      showNotice(errMsg);
      return { ok: false, error: errMsg };
    }
    const updated = (await res.json()) as AnalogReflectorConfig;
    setSnapshot((prev) => (prev ? { ...prev, analogReflector: updated } : prev));
    showNotice(`Saved Analog_Reflector.json (WS ${updated.wsPort} / Mobile ${updated.mobilePort})`);
    return { ok: true };
  };

  const handleDeployAnalogReflector = async (
    restartService = true
  ): Promise<DeployConfigResult | null> => {
    const res = await fetch('/api/analog-reflector/deploy', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ restartService }),
    });
    if (!res.ok) {
      showNotice('Failed to write Analog_Reflector.json');
      return null;
    }
    const result = (await res.json()) as DeployConfigResult;
    await fetchSnapshot();
    showNotice(
      result.warnings.length > 0
        ? 'Analog_Reflector deployed with warnings'
        : 'Wrote Analog_Reflector.json & restarted Analog_Reflector'
    );
    return result;
  };

  const handleImportAnalogReflector = async (): Promise<{ ok: boolean; error?: string }> => {
    const res = await fetch('/api/analog-reflector/import', { method: 'POST' });
    if (!res.ok) {
      let errMsg = 'Unable to import Analog_Reflector.json from host';
      try {
        const body = (await res.json()) as { error?: string };
        if (body?.error) errMsg = body.error;
      } catch {
        // Use fallback error message
      }
      showNotice(errMsg);
      return { ok: false, error: errMsg };
    }
    const imported = (await res.json()) as AnalogReflectorConfig;
    setSnapshot((prev) => (prev ? { ...prev, analogReflector: imported } : prev));
    showNotice('Imported /opt/Analog_Reflector/Analog_Reflector.json from host');
    return { ok: true };
  };

  const handleServiceAction = async (
    unit: string,
    action: 'start' | 'stop' | 'restart'
  ) => {
    const res = await fetch(
      `/api/services/${encodeURIComponent(unit)}/${encodeURIComponent(action)}`,
      { method: 'POST' }
    );
    if (!res.ok) {
      showNotice(`Failed to ${action} ${unit}`);
      return;
    }
    const updated = (await res.json()) as ServiceUnit;
    setSnapshot((prev) =>
      prev
        ? {
            ...prev,
            services: prev.services.map((s) => (s.unit === unit ? updated : s)),
          }
        : prev
    );
    showNotice(`${updated.label}: ${action} complete`);
  };

  const handleDeployConfigs = async (): Promise<DeployConfigResult | null> => {
    setDeployingConfigs(true);
    try {
      const res = await fetch('/api/config/deploy', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ restartServices: true }),
      });
      if (!res.ok) {
        showNotice('Failed to save & reload configs');
        return null;
      }
      const result = (await res.json()) as DeployConfigResult;
      showNotice(
        `Saved ${result.writtenFiles.length} config files & reloaded ${result.restartedServices.length} services`
      );
      return result;
    } finally {
      setDeployingConfigs(false);
    }
  };

  const currentNav = NAV_ITEMS.find((item) => item.id === activeTab) ?? NAV_ITEMS[0];
  const activeStreamCount = streams.filter((s) => s.state !== 'idle').length;
  const runningServices =
    snapshot?.services.filter((s) => s.status === 'running').length ?? 0;

  return (
    <div className="min-h-screen bg-[#0B0F14] text-[#EEF2F6] flex">
      {/* Desktop Sidebar Navigation (252px) */}
      <aside className="hidden lg:flex lg:w-[252px] lg:shrink-0 lg:flex-col border-r border-[#222B38] bg-[#0E131A]">
        <div className="flex h-14 items-center px-5 border-b border-[#222B38]">
          <span className="font-display text-base font-bold tracking-tight text-[#EEF2F6] whitespace-nowrap">
            DVSwitch Console
          </span>
        </div>

        <nav className="flex-1 px-3 py-4 space-y-1" aria-label="Primary Workspace">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = item.id === activeTab;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`flex w-full items-center gap-3 rounded-md px-3 py-2.5 text-sm font-medium transition-colors whitespace-nowrap cursor-pointer ${
                  active
                    ? 'bg-[#17202D] text-[#EEF2F6]'
                    : 'text-[#94A3B8] hover:bg-[#131922] hover:text-[#EEF2F6]'
                }`}
              >
                <Icon
                  className={`h-4 w-4 shrink-0 ${
                    active ? 'text-[#38BDF8]' : 'text-[#64748B]'
                  }`}
                />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        {/* Quiet Host & Station Summary */}
        {snapshot && (
          <div className="border-t border-[#222B38] px-5 py-4 text-xs space-y-2">
            <div className="font-mono text-[#EEF2F6] font-semibold">
              {snapshot.station.callsign} · {snapshot.station.dmrId}
            </div>
            <div className="font-mono text-[11px] text-[#94A3B8] tabular-nums">
              {runningServices}/{snapshot.services.length} daemons ·{' '}
              {activeStreamCount > 0 ? `${activeStreamCount} active audio` : 'Audio idle'}
            </div>
            <div className="font-mono text-[11px] text-[#64748B]">
              Target: Debian 13 ({snapshot.installer.architecture})
            </div>
          </div>
        )}
      </aside>

      {/* Mobile Navigation Drawer */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-40 flex lg:hidden">
          <div
            className="fixed inset-0 bg-black/60"
            onClick={() => setMobileNavOpen(false)}
          />
          <aside className="relative z-50 flex w-64 flex-col bg-[#0E131A] border-r border-[#222B38]">
            <div className="flex h-14 items-center justify-between px-5 border-b border-[#222B38]">
              <span className="font-display text-base font-bold text-[#EEF2F6]">
                DVSwitch Console
              </span>
              <button
                type="button"
                onClick={() => setMobileNavOpen(false)}
                aria-label="Close menu"
                className="p-2 text-[#94A3B8] hover:text-[#EEF2F6]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <nav className="flex-1 px-3 py-4 space-y-1">
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                const active = item.id === activeTab;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setActiveTab(item.id);
                      setMobileNavOpen(false);
                    }}
                    className={`flex w-full items-center gap-3 rounded-md px-3 py-2.5 text-sm font-medium cursor-pointer ${
                      active
                        ? 'bg-[#17202D] text-[#EEF2F6]'
                        : 'text-[#94A3B8] hover:text-[#EEF2F6]'
                    }`}
                  >
                    <Icon className={`h-4 w-4 ${active ? 'text-[#38BDF8]' : 'text-[#64748B]'}`} />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </nav>
          </aside>
        </div>
      )}

      {/* Main Content Column */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Contextual Top Bar (Breadcrumb on left + 1 Primary Action on right) */}
        <header className="flex h-14 items-center justify-between gap-8 border-b border-[#222B38] bg-[#0B0F14] px-6 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              aria-label="Open navigation"
              className="rounded p-2 text-[#94A3B8] hover:text-[#EEF2F6] lg:hidden"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="flex items-center gap-2 text-sm truncate">
              <span className="text-[#94A3B8] whitespace-nowrap">Debian 13</span>
              <span className="text-[#475569]">/</span>
              <h1 className="font-semibold text-[#EEF2F6] truncate">
                {currentNav.breadcrumb}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            {notice && (
              <span className="hidden md:inline text-xs font-mono text-[#38BDF8] whitespace-nowrap">
                {notice}
              </span>
            )}
            <button
              type="button"
              disabled={deployingConfigs || !snapshot}
              onClick={handleDeployConfigs}
              className="inline-flex items-center gap-2 rounded-md bg-[#0284C7] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#0369A1] disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${deployingConfigs ? 'animate-spin' : ''}`} />
              <span>{deployingConfigs ? 'Saving...' : 'Save & Reload Configs'}</span>
            </button>
          </div>
        </header>

        {/* Main Viewport */}
        <main className="flex-1 overflow-y-auto px-6 py-6">
          <div className="mx-auto max-w-[1280px]">
            {loading ? (
              <div className="space-y-4">
                <div className="h-12 w-full rounded-md border border-[#222B38] bg-[#11161D] animate-pulse" />
                <div className="h-64 w-full rounded-md border border-[#222B38] bg-[#11161D] animate-pulse" />
                <div className="h-44 w-full rounded-md border border-[#222B38] bg-[#11161D] animate-pulse" />
              </div>
            ) : error || !snapshot ? (
              <div className="rounded-md border border-[#DC2626]/50 bg-[#261114] p-6 text-sm text-[#FCA5A5]">
                <div className="font-semibold text-[#FEE2E2]">Connection Error</div>
                <p className="mt-1">{error ?? 'Unable to load console state.'}</p>
                <button
                  type="button"
                  onClick={fetchSnapshot}
                  className="mt-4 rounded-md border border-[#DC2626] px-3.5 py-2 text-xs font-medium text-[#FEE2E2] hover:bg-[#DC2626]/20 cursor-pointer"
                >
                  Retry Connection
                </button>
              </div>
            ) : (
              <>
                {activeTab === 'monitor' && (
                  <AudioMonitorView
                    bridges={snapshot.bridges}
                    streams={streams}
                    heard={snapshot.heard}
                    selectedBridgeId={selectedBridgeId}
                    onSelectBridge={setSelectedBridgeId}
                    onUpdateBridge={handleUpdateBridge}
                    onTuneBridge={handleTuneBridge}
                  />
                )}

                {activeTab === 'bridges' && (
                  <BridgeConfigView
                    station={snapshot.station}
                    bridges={snapshot.bridges}
                    onSaveStation={handleSaveStation}
                    onAddBridge={handleAddBridge}
                    onUpdateBridge={handleUpdateBridge}
                    onDeleteBridge={handleDeleteBridge}
                  />
                )}

                {activeTab === 'analog-bridge' && (
                  <AnalogBridgeView
                    bridges={snapshot.bridges}
                    allstar={snapshot.allstar}
                    selectedBridgeId={selectedBridgeId}
                    localAslEnabled={snapshot.installer.installLocalAllStarLink}
                    onSelectBridge={setSelectedBridgeId}
                    onAddBridge={handleAddBridge}
                    onUpdateBridge={handleUpdateBridge}
                    onDeleteBridge={handleDeleteBridge}
                    onDeployConfigs={handleDeployConfigs}
                  />
                )}

                {activeTab === 'asl-config' && (
                  <AslConfigView
                    station={snapshot.station}
                    bridges={snapshot.bridges}
                    allstar={snapshot.allstar}
                    onSaveAllStar={handleSaveAllStar}
                    onDeployAllStar={handleDeployAllStar}
                  />
                )}

                {activeTab === 'analog-reflector' && (
                  <AnalogReflectorView
                    host={snapshot.host}
                    station={snapshot.station}
                    bridges={snapshot.bridges}
                    allstar={snapshot.allstar}
                    webGuiPort={snapshot.installer.webGuiPort}
                    config={snapshot.analogReflector}
                    onSaveConfig={handleSaveAnalogReflector}
                    onDeployConfig={handleDeployAnalogReflector}
                    onImportFromHost={handleImportAnalogReflector}
                  />
                )}

                {activeTab === 'installer' && (
                  <InstallerView
                    host={snapshot.host}
                    station={snapshot.station}
                    bridges={snapshot.bridges}
                    options={snapshot.installer}
                    onUpdateOptions={handleUpdateInstaller}
                    onDeployConfigs={handleDeployConfigs}
                  />
                )}

                {activeTab === 'services' && (
                  <ServicesLogsView
                    host={snapshot.host}
                    services={snapshot.services}
                    logs={snapshot.logs}
                    onServiceAction={handleServiceAction}
                  />
                )}

                {activeTab === 'config-files' && (
                  <ConfigFilesView
                    station={snapshot.station}
                    bridges={snapshot.bridges}
                    allstar={snapshot.allstar}
                    analogReflector={snapshot.analogReflector}
                    installer={snapshot.installer}
                    selectedBridgeId={selectedBridgeId}
                    onSelectBridge={setSelectedBridgeId}
                  />
                )}
              </>
            )}
          </div>
        </main>
      </div>
    </div>
  );
}
