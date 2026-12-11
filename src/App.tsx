import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  Archive,
  BadgeCheck,
  BookMarked,
  ChevronRight,
  CloudLightning,
  ExternalLink,
  Eye,
  FileCode2,
  FolderOpen,
  GitBranch,
  Globe,
  Layers,
  LayoutDashboard,
  Link2,
  LogOut,
  Megaphone,
  Menu,
  Mic,
  Network,
  Phone,
  PhoneCall,
  Plus,
  Radio,
  RefreshCw,
  Server,
  Settings,
  Shield,
  SlidersHorizontal,
  Terminal,
  TerminalSquare,
  Users,
  Wifi,
  X,
} from 'lucide-react';
import type {
  AllStarConfig,
  AnalogReflectorConfig,
  AudioStreamTelemetry,
  AuthStatusResponse,
  BridgeConfig,
  ConsoleSnapshot,
  ConsoleUserRole,
  DemoServerConfig,
  DeployConfigResult,
  EnabledModulesConfig,
  HeardEntry,
  InstallerOptions,
  LandingPageConfig,
  LogEntry,
  PublicLandingResponse,
  Qx18bConfig,
  ReflectorInstance,
  ReflectorPortCheckResponse,
  Sa818RadioConfig,
  ServiceUnit,
  SslProxyConfig,
  StationIdentity,
} from './types/dvswitch';
import { AudioMonitorView } from './components/AudioMonitorView';
import { AnalogBridgeView, type AddBridgePayload } from './components/AnalogBridgeView';
import { AslConfigView, type AslConfigSection } from './components/AslConfigView';
import { AslConnectionsView } from './components/AslConnectionsView';
import { Sa818View } from './components/Sa818View';
import { Qx18bView } from './components/Qx18bView';
import { AnalogReflectorView } from './components/AnalogReflectorView';
import { AnalogReflectorMonitorView } from './components/AnalogReflectorMonitorView';
import { ReflectorsView, type CreateReflectorPayload } from './components/ReflectorsView';
import { ReflectorsDashboardView } from './components/ReflectorsDashboardView';
import { InstallerView } from './components/InstallerView';
import { ServicesLogsView } from './components/ServicesLogsView';
import { StationIdView } from './components/StationIdView';
import { formatConsoleTitle } from './lib/consoleTitle';
import { ConfigFilesView } from './components/ConfigFilesView';
import { LoginView } from './components/LoginView';
import { PublicLandingView } from './components/PublicLandingView';
import { ModulesPortalView } from './components/ModulesPortalView';
import { AnnouncementsView } from './components/AnnouncementsView';
import { UsersRolesView } from './components/UsersRolesView';
import { BackupRestoreView } from './components/BackupRestoreView';
import { UfwFirewallView } from './components/UfwFirewallView';
import { NetworkConfigView } from './components/NetworkConfigView';
import { RemoteControlView, type RemoteControlSubTab } from './components/RemoteControlView';
import { FileManagerView } from './components/FileManagerView';
import { PrivateHostsView } from './components/PrivateHostsView';
import { SystemHealthBar } from './components/SystemHealthBar';
import { HeaderClock } from './components/HeaderClock';
import { UsrpClientView } from './components/UsrpClientView';
import { WeatherAlertsView } from './components/WeatherAlertsView';
import { PbxView } from './components/PbxView';
import {
  DEFAULT_QX18B_CONFIG,
  getBridgeDisplayName,
  getBridgeInstanceSlug,
  getReflectorServiceUnit,
} from './lib/generators';
import {
  authFetch,
  clearAuthToken,
  getAuthToken,
  subscribeAuthExpired,
} from './lib/auth';

type PrimaryTab =
  | 'usrp-client'
  | 'monitor'
  | 'analog-reflector'
  | 'analog-bridge'
  | 'reflectors'
  | 'asl-config'
  | 'asl-connections'
  | 'pbx'
  | 'announcements'
  | 'weather-alerts'
  | 'remote-control'
  | 'landing-page';

type AslConfigSubTab = AslConfigSection | 'sa818' | 'qx18b';

type AdvancedSubTab =
  | 'modules'
  | 'station-id'
  | 'users'
  | 'backup-restore'
  | 'analog-reflector'
  | 'services'
  | 'network'
  | 'ufw-firewall'
  | 'config-files'
  | 'private-hosts'
  | 'file-manager'
  | 'installer';

type WorkspaceTab = PrimaryTab | 'advanced';

const PRIMARY_NAV_ITEMS: {
  id: PrimaryTab;
  label: string;
  breadcrumb: string;
  icon: typeof Activity;
}[] = [
  {
    id: 'usrp-client',
    label: 'USRP Client (pyUC)',
    breadcrumb: 'DVSwitch USRP Client (Web pyUC)',
    icon: Mic,
  },
  {
    id: 'monitor',
    label: 'Audio Monitor',
    breadcrumb: 'Audio Stream Status',
    icon: Activity,
  },
  {
    id: 'analog-bridge',
    label: 'Analog_Bridge',
    breadcrumb: 'Analog_Bridge & AllStarLink (Local / Remote)',
    icon: SlidersHorizontal,
  },
  {
    id: 'analog-reflector',
    label: 'Analog_Reflector',
    breadcrumb: 'Analog_Reflector Audio Monitor & Tune',
    icon: Radio,
  },
  {
    id: 'reflectors',
    label: 'Reflectors',
    breadcrumb: 'DVReflectors (YSF / P25 / NXDN)',
    icon: Server,
  },
  {
    id: 'asl-config',
    label: 'ASL Configuration',
    breadcrumb: 'AllStarLink 3 Configuration',
    icon: PhoneCall,
  },
  {
    id: 'asl-connections',
    label: 'ASL Connections',
    breadcrumb: 'AllStarLink Active Node Connections',
    icon: Link2,
  },
  {
    id: 'pbx',
    label: 'PBX',
    breadcrumb: 'Internal PBX (Phone Extensions — No PSTN)',
    icon: Phone,
  },
  {
    id: 'announcements',
    label: 'Announcements',
    breadcrumb: 'Announcement Manager (AllStarLink 3)',
    icon: Megaphone,
  },
  {
    id: 'weather-alerts',
    label: 'Weather Alerts',
    breadcrumb: 'Weather Alerts (SkywarnPlus-NG)',
    icon: CloudLightning,
  },
  {
    id: 'remote-control',
    label: 'Remote Control',
    breadcrumb: 'Remote Control & Node Sync',
    icon: Terminal,
  },
  {
    id: 'landing-page',
    label: 'Public Dashboard',
    breadcrumb: 'Public Dashboard & Editable Page Info',
    icon: Globe,
  },
];

const ASL_CONFIG_SUB_TABS: {
  id: AslConfigSubTab;
  label: string;
  breadcrumb: string;
  icon: typeof Activity;
  nestedUnder?: AslConfigSubTab;
}[] = [
  {
    id: 'nodes',
    label: 'Node Configuration',
    breadcrumb: 'Node Configuration',
    icon: PhoneCall,
  },
  {
    id: 'echolink',
    label: 'EchoLink',
    breadcrumb: 'EchoLink Integration (chan_echolink.so)',
    icon: Globe,
  },
  {
    id: 'remote-lan',
    label: 'Remote/LAN',
    breadcrumb: 'Remote / LAN [nodes] (nodes.conf)',
    icon: Network,
  },
  {
    id: 'sa818',
    label: 'SA818',
    breadcrumb: 'SA818 Radio Programmer',
    icon: Radio,
  },
  {
    id: 'qx18b',
    label: 'QX18b (USRP)',
    breadcrumb: 'QX-18B USB Speaker-Mic (Python USRP Client)',
    icon: Mic,
  },
];

const ADVANCED_SUB_TABS: {
  id: AdvancedSubTab;
  label: string;
  breadcrumb: string;
  icon: typeof Activity;
}[] = [
  {
    id: 'modules',
    label: 'Modules & Portal',
    breadcrumb: 'Modules (1–7), Port-443 SSL & Public Dashboard',
    icon: Layers,
  },
  {
    id: 'station-id',
    label: 'Station ID',
    breadcrumb: 'Station Identity & Defaults',
    icon: BadgeCheck,
  },
  {
    id: 'users',
    label: 'Users & Roles',
    breadcrumb: 'User Management & Role-Based Access Control',
    icon: Users,
  },
  {
    id: 'backup-restore',
    label: 'Backup & Restore',
    breadcrumb: 'Backup & Restore (Local Disk, FAT32 USB & Google Drive)',
    icon: Archive,
  },
  {
    id: 'analog-reflector',
    label: 'Analog_Reflector',
    breadcrumb: 'Analog_Reflector (WebRTC & DVSwitch Mobile)',
    icon: Radio,
  },
  {
    id: 'services',
    label: 'Services & Logs',
    breadcrumb: 'Systemd Daemons & Journal',
    icon: Server,
  },
  {
    id: 'network',
    label: 'Networking & WiFi',
    breadcrumb: 'Host Networking, Static IP & WiFi Configuration',
    icon: Wifi,
  },
  {
    id: 'ufw-firewall',
    label: 'UFW Firewall',
    breadcrumb: 'UFW Firewall Checker & Rule Updater',
    icon: Shield,
  },
  {
    id: 'config-files',
    label: 'Configuration Files',
    breadcrumb: 'Live Generated Configuration Files',
    icon: FileCode2,
  },
  {
    id: 'private-hosts',
    label: 'Private Hosts',
    breadcrumb: 'Private YSFHosts, P25Hosts & NXDNHosts (12h Auto-Sync)',
    icon: BookMarked,
  },
  {
    id: 'file-manager',
    label: 'File Manager',
    breadcrumb: 'Server File & Folder Manager',
    icon: FolderOpen,
  },
  {
    id: 'installer',
    label: 'Systems Installer',
    breadcrumb: 'Systems Installer (Debian 13)',
    icon: TerminalSquare,
  },
];

export default function App() {
  const [authStatus, setAuthStatus] = useState<AuthStatusResponse | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [authError, setAuthError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('usrp-client');
  const [monitorViewMode, setMonitorViewMode] = useState<'all' | 'single'>('all');
  const [aslConfigSubTab, setAslConfigSubTab] = useState<AslConfigSubTab>('nodes');
  const [advancedSubTab, setAdvancedSubTab] = useState<AdvancedSubTab>('station-id');
  const [remoteControlSubTab, setRemoteControlSubTab] = useState<RemoteControlSubTab>('remote');
  const [expandedNavSections, setExpandedNavSections] = useState<Partial<Record<PrimaryTab, boolean>>>({
    monitor: true,
  });
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [snapshot, setSnapshot] = useState<ConsoleSnapshot | null>(null);
  const [streams, setStreams] = useState<AudioStreamTelemetry[]>([]);
  const [selectedBridgeId, setSelectedBridgeId] = useState<string>('');
  const [selectedReflectorId, setSelectedReflectorId] = useState<string>('');
  const [reflectorsSubView, setReflectorsSubView] = useState<'dashboard' | 'detail'>('dashboard');
  const [createReflectorTrigger, setCreateReflectorTrigger] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [deployingConfigs, setDeployingConfigs] = useState(false);
  const [addAslNodeTrigger, setAddAslNodeTrigger] = useState(0);
  const [githubCheckTrigger, setGithubCheckTrigger] = useState(0);
  const [publicLanding, setPublicLanding] = useState<PublicLandingResponse | null>(null);
  const [showLoginView, setShowLoginView] = useState(false);
  const [previewPublicLanding, setPreviewPublicLanding] = useState(false);
  const [isHeaderScrolled, setIsHeaderScrolled] = useState(false);

  useEffect(() => {
    const onScroll = () => {
      setIsHeaderScrolled(window.scrollY > 4);
    };
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  // Analog_Reflector lifecycle: disabled by default, persists across tabs with 10-min inactivity auto-disconnect
  const ANALOG_REFLECTOR_INACTIVITY_SEC = 10 * 60;
  const [analogReflectorEnabled, setAnalogReflectorEnabled] = useState(false);
  const [analogReflectorToggling, setAnalogReflectorToggling] = useState(false);
  const [arInactivityRemainingSec, setArInactivityRemainingSec] = useState<number | null>(null);
  const [browserTabHidden, setBrowserTabHidden] = useState<boolean>(() =>
    typeof document !== 'undefined' ? document.hidden : false
  );
  const arInactivityDeadlineRef = useRef<number | null>(null);
  const arStartupCheckedRef = useRef(false);

  const formatCountdownMmSs = (totalSec: number): string => {
    const clamped = Math.max(0, Math.floor(totalSec));
    const mins = Math.floor(clamped / 60);
    const secs = clamped % 60;
    return `${mins}:${secs.toString().padStart(2, '0')}`;
  };

  const fetchPublicLanding = useCallback(async () => {
    try {
      const res = await fetch('/api/public/landing', {
        headers: { Accept: 'application/json' },
        cache: 'no-store',
      });
      if (!res.ok) return;
      const contentType = res.headers.get('content-type') ?? '';
      if (!contentType.includes('application/json')) return;
      const data = (await res.json()) as PublicLandingResponse;
      setPublicLanding(data);
    } catch {
      // Non-fatal fallback to login view
    }
  }, []);

  const showNotice = useCallback((message: string) => {
    setNotice(message);
    window.setTimeout(() => {
      setNotice((current) => (current === message ? null : current));
    }, 3200);
  }, []);

  const checkAuthStatus = useCallback(async () => {
    setAuthLoading(true);
    const maxAttempts = 3;
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      try {
        const token = getAuthToken();
        const headers = new Headers({ Accept: 'application/json' });
        if (token) {
          headers.set('Authorization', `Bearer ${token}`);
        }
        const res = await fetch('/api/auth/status', {
          headers,
          cache: 'no-store',
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const contentType = res.headers.get('content-type') ?? '';
        if (!contentType.includes('application/json')) {
          throw new Error(
            'The DVSwitch backend returned HTML instead of JSON for /api/auth/status. Restart the backend service (sudo systemctl restart dvswitch-webgui) or reload the page.'
          );
        }
        const data = (await res.json()) as AuthStatusResponse;
        setAuthStatus(data);
        setAuthError(null);
        setAuthLoading(false);
        return;
      } catch (err) {
        if (attempt < maxAttempts) {
          await new Promise((resolve) => window.setTimeout(resolve, attempt * 800));
          continue;
        }
        setAuthError(`Unable to connect to DVSwitch backend: ${(err as Error).message}`);
        setAuthLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    void checkAuthStatus();
    void fetchPublicLanding();
  }, [checkAuthStatus, fetchPublicLanding]);

  useEffect(() => {
    return subscribeAuthExpired(() => {
      setSnapshot(null);
      setStreams([]);
      setAuthStatus((prev) =>
        prev
          ? {
              ...prev,
              authenticated: false,
              username: null,
              role: null,
              allowedNodes: [],
              allowAllNodes: false,
            }
          : {
              authenticated: false,
              needsSetup: false,
              envManaged: false,
              username: null,
              role: null,
              allowedNodes: [],
              allowAllNodes: false,
              stationConfigured: false,
            }
      );
    });
  }, []);

  const userRole: ConsoleUserRole | null = authStatus?.authenticated
    ? authStatus.role ?? 'admin'
    : null;
  const isAnnouncementManager = userRole === 'announcement_manager';
  const canAccessWeatherAlerts =
    !isAnnouncementManager || Boolean(authStatus?.allowWeatherAlerts);
  const isAdmin = userRole === 'admin';

  useEffect(() => {
    if (authStatus?.authenticated && isAnnouncementManager) {
      setActiveTab((prev) =>
        prev === 'weather-alerts' && authStatus.allowWeatherAlerts
          ? 'weather-alerts'
          : 'announcements'
      );
    }
  }, [authStatus?.authenticated, authStatus?.allowWeatherAlerts, isAnnouncementManager]);

  const fetchSnapshot = useCallback(async () => {
    setLoading(true);
    try {
      const res = await authFetch('/api/state', {
        headers: { Accept: 'application/json' },
        cache: 'no-store',
      });
      if (res.status === 401 || res.status === 403) return;
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const contentType = res.headers.get('content-type') ?? '';
      if (!contentType.includes('application/json')) {
        throw new Error(
          'Backend returned HTML instead of JSON for /api/state. Restart the DVSwitch backend service and retry.'
        );
      }
      const data = (await res.json()) as ConsoleSnapshot;
      setSnapshot(data);
      setSelectedBridgeId((prev) =>
        prev && data.bridges.some((b) => b.id === prev) ? prev : data.bridges[0]?.id ?? ''
      );
      const nextReflectors = Array.isArray(data.reflectors) ? data.reflectors : [];
      setSelectedReflectorId((prev) =>
        prev && nextReflectors.some((r) => r.id === prev) ? prev : nextReflectors[0]?.id ?? ''
      );
      setError(null);
    } catch (err) {
      setError(`Unable to connect to DVSwitch backend: ${(err as Error).message}`);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!authStatus?.authenticated) {
      setSnapshot(null);
      setStreams([]);
      return;
    }
    if (!isAdmin) {
      setSnapshot(null);
      setStreams([]);
      setLoading(false);
      setError(null);
      return;
    }
    void fetchSnapshot();
  }, [authStatus?.authenticated, isAdmin, fetchSnapshot]);

  // Authenticated Server-Sent Events stream for real-time audio telemetry, Last Heard, services, and logs
  useEffect(() => {
    if (!authStatus?.authenticated || !isAdmin) return;

    let cancelled = false;
    let retryTimer: number | null = null;
    let activeController: AbortController | null = null;

    const connect = async () => {
      if (cancelled) return;
      activeController = new AbortController();
      try {
        const res = await authFetch('/api/telemetry/stream', {
          headers: { Accept: 'text/event-stream' },
          signal: activeController.signal,
        });
        if (!res.ok || !res.body) {
          if (res.status === 401) return;
          throw new Error(`HTTP ${res.status}`);
        }

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';

        while (!cancelled) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });

          let separatorIndex = buffer.indexOf('\n\n');
          while (separatorIndex !== -1) {
            const rawFrame = buffer.slice(0, separatorIndex);
            buffer = buffer.slice(separatorIndex + 2);
            separatorIndex = buffer.indexOf('\n\n');

            const dataLine = rawFrame
              .split('\n')
              .find((line) => line.startsWith('data:'));
            if (!dataLine) continue;
            const jsonStr = dataLine.slice(5).trim();
            if (!jsonStr) continue;
            try {
              const payload = JSON.parse(jsonStr) as {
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
          }
        }
      } catch {
        // Reconnect below if not cancelled
      }

      if (!cancelled && getAuthToken()) {
        retryTimer = window.setTimeout(() => {
          void connect();
        }, 2500);
      }
    };

    void connect();

    return () => {
      cancelled = true;
      if (retryTimer !== null) {
        window.clearTimeout(retryTimer);
      }
      activeController?.abort();
    };
  }, [authStatus?.authenticated, isAdmin]);

  const handleAuthenticated = (result: {
    username: string;
    role: ConsoleUserRole;
    allowedNodes: string[];
    allowAllNodes: boolean;
    allowWeatherAlerts?: boolean;
    weatherAllowAllNodes?: boolean;
    weatherAllowedNodes?: string[];
    stationConfigured: boolean;
    demoMode?: boolean;
  }) => {
    setAuthStatus((prev) => ({
      authenticated: true,
      needsSetup: false,
      envManaged: prev?.envManaged ?? false,
      username: result.username,
      role: result.role,
      allowedNodes: result.allowedNodes,
      allowAllNodes: result.allowAllNodes,
      allowWeatherAlerts: result.role === 'admin' ? true : Boolean(result.allowWeatherAlerts),
      weatherAllowAllNodes: result.role === 'admin' ? true : Boolean(result.weatherAllowAllNodes),
      weatherAllowedNodes: result.role === 'admin' ? [] : (result.weatherAllowedNodes ?? []),
      stationConfigured: result.stationConfigured,
      clubName: prev?.clubName ?? '',
      demoMode: result.demoMode ?? prev?.demoMode ?? false,
    }));
    if (result.role === 'announcement_manager') {
      setActiveTab('announcements');
    } else {
      setActiveTab('monitor');
    }
  };

  const handleLogout = async () => {
    if (analogReflectorEnabled) {
      setAnalogReflectorEnabled(false);
      setArInactivityRemainingSec(null);
      arInactivityDeadlineRef.current = null;
      try {
        await authFetch('/api/services/analog_reflector.service/stop', { method: 'POST' });
      } catch {
        // Ignore service stop errors during sign out
      }
    }
    try {
      await authFetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // Ignore network errors on sign out
    }
    arStartupCheckedRef.current = false;
    clearAuthToken();
    setSnapshot(null);
    setStreams([]);
    setMobileNavOpen(false);
    setPreviewPublicLanding(false);
    setShowLoginView(false);
    void fetchPublicLanding();
    setAuthStatus((prev) =>
      prev
        ? {
            ...prev,
            authenticated: false,
            username: null,
            role: null,
            allowedNodes: [],
            allowAllNodes: false,
          }
        : {
            authenticated: false,
            needsSetup: false,
            envManaged: false,
            username: null,
            role: null,
            allowedNodes: [],
            allowAllNodes: false,
            stationConfigured: false,
          }
    );
  };

  const handleSaveStation = async (station: StationIdentity) => {
    const res = await authFetch('/api/station', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(station),
    });
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      showNotice(body.error ?? 'Failed to save station identity');
      return;
    }
    const tzSyncNotice = res.headers.get('X-DVSwitch-Timezone-Sync');
    const updated = (await res.json()) as StationIdentity;
    setSnapshot((prev) => (prev ? { ...prev, station: updated } : prev));
    setAuthStatus((prev) =>
      prev ? { ...prev, stationConfigured: true, clubName: updated.clubName ?? '' } : prev
    );
    await fetchSnapshot();
    void fetchPublicLanding();
    showNotice(
      tzSyncNotice
        ? `Saved station ${updated.callsign} · ${tzSyncNotice}`
        : `Saved station ${updated.callsign} (DMR ${updated.dmrId})`
    );
  };

  const handleAddBridge = async (bridge: AddBridgePayload) => {
    const res = await authFetch('/api/bridges', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(bridge),
    });
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      const errMsg = body.error ?? 'Failed to add bridge';
      showNotice(errMsg);
      throw new Error(errMsg);
    }
    const warnings = res.headers.get('X-DVSwitch-Warnings');
    const created = (await res.json()) as BridgeConfig;
    setSnapshot((prev) =>
      prev ? { ...prev, bridges: [...prev.bridges, created] } : prev
    );
    setSelectedBridgeId(created.id);
    setMonitorViewMode('single');
    setActiveTab('monitor');
    await fetchSnapshot();
    const displayName = getBridgeDisplayName(created);
    showNotice(
      warnings
        ? `Added ${displayName} (warnings: ${warnings})`
        : `Added ${displayName} — opened Audio Monitor`
    );
  };

  const handleUpdateBridge = async (id: string, patch: Partial<BridgeConfig>) => {
    const res = await authFetch(`/api/bridges/${encodeURIComponent(id)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    });
    if (!res.ok) {
      showNotice('Failed to update bridge settings');
      return;
    }
    const warnings = res.headers.get('X-DVSwitch-Warnings');
    const updated = (await res.json()) as BridgeConfig;
    setSnapshot((prev) =>
      prev
        ? {
            ...prev,
            bridges: prev.bridges.map((b) => (b.id === id ? updated : b)),
          }
        : prev
    );
    await fetchSnapshot();
    const displayName = getBridgeDisplayName(updated);
    const patchKeys = Object.keys(patch);
    if (warnings) {
      showNotice(`Updated ${displayName} (warnings: ${warnings})`);
    } else if (patchKeys.length === 1 && patchKeys[0] === 'name') {
      showNotice(`Renamed instance to "${displayName}"`);
    } else if (patch.enabled === false) {
      showNotice(`Disabled & stopped ${displayName}`);
    } else if (patch.enabled === true) {
      showNotice(`Enabled & started ${displayName}`);
    } else {
      showNotice(`Updated ${displayName}`);
    }
  };

  const handleStopDisabledInstances = async () => {
    const res = await authFetch('/api/bridges/stop-disabled', {
      method: 'POST',
    });
    if (!res.ok) {
      showNotice('Failed to stop disabled instances');
      return;
    }
    const payload = (await res.json().catch(() => ({}))) as {
      stoppedInstances?: string[];
      stoppedServices?: string[];
    };
    await fetchSnapshot();
    const count = payload.stoppedInstances?.length ?? 0;
    showNotice(
      count > 0
        ? `Stopped ${count} disabled instance(s) (${payload.stoppedServices?.length ?? 0} services)`
        : 'All disabled instances are already stopped'
    );
  };

  const handleDeleteBridge = async (id: string) => {
    const res = await authFetch(`/api/bridges/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
    if (!res.ok) {
      showNotice('Failed to remove bridge');
      return;
    }
    const payload = (await res.json().catch(() => ({}))) as {
      slug?: string;
      stoppedServices?: string[];
      removedAslNode?: string | null;
    };
    setSnapshot((prev) => {
      if (!prev) return prev;
      const remaining = prev.bridges.filter((b) => b.id !== id);
      setSelectedBridgeId((curr) => (curr === id ? remaining[0]?.id ?? '' : curr));
      return { ...prev, bridges: remaining };
    });
    await fetchSnapshot();
    const label = payload.slug ? `Analog_Bridge-${payload.slug}` : 'Bridge profile';
    const svcCount = payload.stoppedServices?.length ?? 0;
    const removedNodeNote = payload.removedAslNode
      ? ` & removed private ASL node ${payload.removedAslNode}`
      : '';
    showNotice(
      svcCount > 0
        ? `Deleted ${label}, stopped ${svcCount} service(s)${removedNodeNote}`
        : `Deleted ${label}${removedNodeNote}`
    );
  };

  const handleUpdateInstaller = async (patch: Partial<InstallerOptions>) => {
    const res = await authFetch('/api/installer/options', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    });
    if (!res.ok) return;
    const updated = (await res.json()) as InstallerOptions;
    setSnapshot((prev) => (prev ? { ...prev, installer: updated } : prev));
    if (
      patch.installQx18b !== undefined ||
      patch.installAnalogReflector !== undefined ||
      patch.installP25Reflector !== undefined ||
      patch.installYsfReflector !== undefined
    ) {
      await fetchSnapshot();
    }
  };

  const handleSaveAllStar = async (
    config: AllStarConfig
  ): Promise<{ ok: boolean; error?: string }> => {
    const res = await authFetch('/api/allstar', {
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
    setSnapshot((prev) => {
      if (!prev) return prev;
      const prevSecret = prev.allstar.managerAdminSecret ?? 'llcgi';
      const nextSecret = updated.managerAdminSecret ?? prevSecret;
      const syncedAllmonNodes =
        nextSecret && Array.isArray(prev.allmon3.nodes)
          ? prev.allmon3.nodes.map((node) => {
              const isLocalAdmin =
                node.user.trim().toLowerCase() === 'admin' &&
                (node.host.trim() === '127.0.0.1' ||
                  node.host.trim().toLowerCase() === 'localhost' ||
                  node.pass === prevSecret);
              return isLocalAdmin ? { ...node, pass: nextSecret } : node;
            })
          : prev.allmon3.nodes;
      return {
        ...prev,
        allstar: updated,
        allmon3: { ...prev.allmon3, nodes: syncedAllmonNodes },
        installer: { ...prev.installer, aslIaxPort: updated.iaxPort },
      };
    });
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
    const res = await authFetch('/api/allstar/deploy', {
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
    const res = await authFetch('/api/analog-reflector', {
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
    const res = await authFetch('/api/analog-reflector/deploy', {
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
    const res = await authFetch('/api/analog-reflector/import', { method: 'POST' });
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

  const handleCreateReflector = async (
    payload: CreateReflectorPayload
  ): Promise<{
    ok: boolean;
    reflector?: ReflectorInstance;
    error?: string;
    portCheck?: ReflectorPortCheckResponse;
  }> => {
    const res = await authFetch('/api/reflectors', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      let errMsg = 'Unable to create reflector';
      let portCheck: ReflectorPortCheckResponse | undefined;
      try {
        const body = (await res.json()) as { error?: string; portCheck?: ReflectorPortCheckResponse };
        if (body?.error) errMsg = body.error;
        if (body?.portCheck) portCheck = body.portCheck;
      } catch {
        // Fallback
      }
      showNotice(errMsg);
      return { ok: false, error: errMsg, portCheck };
    }
    const created = (await res.json()) as ReflectorInstance;
    await fetchSnapshot();
    setSelectedReflectorId(created.id);
    showNotice(`Created ${created.type} reflector "${created.label}" (UDP ${created.port})`);
    return { ok: true, reflector: created };
  };

  const handleUpdateReflector = async (
    id: string,
    payload: Partial<ReflectorInstance>
  ): Promise<{
    ok: boolean;
    reflector?: ReflectorInstance;
    error?: string;
    portCheck?: ReflectorPortCheckResponse;
  }> => {
    const res = await authFetch(`/api/reflectors/${encodeURIComponent(id)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      let errMsg = 'Unable to save reflector configuration';
      let portCheck: ReflectorPortCheckResponse | undefined;
      try {
        const body = (await res.json()) as { error?: string; portCheck?: ReflectorPortCheckResponse };
        if (body?.error) errMsg = body.error;
        if (body?.portCheck) portCheck = body.portCheck;
      } catch {
        // Fallback
      }
      showNotice(errMsg);
      return { ok: false, error: errMsg, portCheck };
    }
    const updated = (await res.json()) as ReflectorInstance;
    setSnapshot((prev) =>
      prev
        ? {
            ...prev,
            reflectors: prev.reflectors.map((r) => (r.id === updated.id ? updated : r)),
          }
        : prev
    );
    showNotice(`Saved ${updated.type} reflector "${updated.label}" (UDP ${updated.port})`);
    return { ok: true, reflector: updated };
  };

  const handleDeleteReflector = async (id: string): Promise<{ ok: boolean; error?: string }> => {
    const res = await authFetch(`/api/reflectors/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
    if (!res.ok) {
      let errMsg = 'Unable to delete reflector';
      try {
        const body = (await res.json()) as { error?: string };
        if (body?.error) errMsg = body.error;
      } catch {
        // Fallback
      }
      showNotice(errMsg);
      return { ok: false, error: errMsg };
    }
    await fetchSnapshot();
    showNotice('Reflector removed');
    return { ok: true };
  };

  const handleDeployReflector = async (
    id: string,
    restartService = true
  ): Promise<{ ok: boolean; result?: DeployConfigResult; error?: string }> => {
    const res = await authFetch(`/api/reflectors/${encodeURIComponent(id)}/deploy`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ restartService }),
    });
    if (!res.ok) {
      let errMsg = 'Failed to deploy reflector configuration';
      try {
        const body = (await res.json()) as { error?: string };
        if (body?.error) errMsg = body.error;
      } catch {
        // Fallback
      }
      showNotice(errMsg);
      return { ok: false, error: errMsg };
    }
    const result = (await res.json()) as DeployConfigResult;
    await fetchSnapshot();
    showNotice(
      result.warnings.length > 0
        ? 'Reflector applied with warnings'
        : 'Wrote reflector INI & applied service state'
    );
    return { ok: true, result };
  };

  const handleAddSa818Radio = async (
    payload: Omit<Sa818RadioConfig, 'id'>
  ): Promise<{ ok: boolean; radio?: Sa818RadioConfig; error?: string }> => {
    const res = await authFetch('/api/sa818/radios', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const body = (await res.json().catch(() => ({}))) as {
      radio?: Sa818RadioConfig;
      radios?: Sa818RadioConfig[];
      error?: string;
    };
    if (!res.ok || !body.radio) {
      const errMsg = body.error ?? 'Unable to add SA818 radio';
      showNotice(errMsg);
      return { ok: false, error: errMsg };
    }
    setSnapshot((prev) =>
      prev
        ? {
            ...prev,
            sa818Radios: body.radios ?? [...prev.sa818Radios, body.radio!],
            sa818: body.radios?.[0] ? { ...prev.sa818, ...body.radios[0] } : prev.sa818,
          }
        : prev
    );
    showNotice(`Added SA818 radio "${body.radio.label}" (${body.radio.rxFrequency} MHz)`);
    return { ok: true, radio: body.radio };
  };

  const handleUpdateSa818Radio = async (
    id: string,
    payload: Partial<Sa818RadioConfig>
  ): Promise<{ ok: boolean; radio?: Sa818RadioConfig; error?: string }> => {
    const res = await authFetch(`/api/sa818/radios/${encodeURIComponent(id)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const body = (await res.json().catch(() => ({}))) as {
      radio?: Sa818RadioConfig;
      radios?: Sa818RadioConfig[];
      error?: string;
    };
    if (!res.ok || !body.radio) {
      const errMsg = body.error ?? 'Unable to save SA818 radio settings';
      showNotice(errMsg);
      return { ok: false, error: errMsg };
    }
    setSnapshot((prev) =>
      prev
        ? {
            ...prev,
            sa818Radios:
              body.radios ?? prev.sa818Radios.map((r) => (r.id === id ? body.radio! : r)),
            sa818: body.radios?.[0] ? { ...prev.sa818, ...body.radios[0] } : prev.sa818,
          }
        : prev
    );
    showNotice(`Saved SA818 radio "${body.radio.label}" (${body.radio.rxFrequency} MHz)`);
    return { ok: true, radio: body.radio };
  };

  const handleDeleteSa818Radio = async (
    id: string
  ): Promise<{ ok: boolean; error?: string }> => {
    const res = await authFetch(`/api/sa818/radios/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
    const body = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      radios?: Sa818RadioConfig[];
      error?: string;
    };
    if (!res.ok || !body.ok) {
      const errMsg = body.error ?? 'Unable to delete SA818 radio';
      showNotice(errMsg);
      return { ok: false, error: errMsg };
    }
    setSnapshot((prev) =>
      prev
        ? {
            ...prev,
            sa818Radios: body.radios ?? prev.sa818Radios.filter((r) => r.id !== id),
            sa818: body.radios?.[0] ? { ...prev.sa818, ...body.radios[0] } : prev.sa818,
          }
        : prev
    );
    showNotice('Deleted SA818 radio profile');
    return { ok: true };
  };

  const handleSyncSa818Radios = useCallback((radios: Sa818RadioConfig[]) => {
    setSnapshot((prev) =>
      prev
        ? {
            ...prev,
            sa818Radios: radios,
            sa818: radios[0] ? { ...prev.sa818, ...radios[0] } : prev.sa818,
          }
        : prev
    );
  }, []);

  const handleSaveQx18b = async (config: Qx18bConfig) => {
    const res = await authFetch('/api/qx18b', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(config),
    });
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      showNotice(body.error ?? 'Failed to save QX18b configuration');
      return;
    }
    const updated = (await res.json()) as Qx18bConfig & { allstar?: AllStarConfig };
    const { allstar: updatedAllstar, ...qxConfig } = updated;
    setSnapshot((prev) =>
      prev
        ? {
            ...prev,
            qx18b: qxConfig,
            ...(updatedAllstar ? { allstar: updatedAllstar } : {}),
          }
        : prev
    );
    showNotice(
      `Saved QX-18B config (ASL Node ${qxConfig.targetNodeNumber} · ${qxConfig.usrpHost}:${qxConfig.usrpTxPort}/${qxConfig.usrpRxPort})`
    );
  };

  const handleDeployQx18b = async (): Promise<DeployConfigResult | null> => {
    const res = await authFetch('/api/qx18b/deploy', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ restartService: true }),
    });
    if (!res.ok) {
      showNotice('Failed to deploy QX18b USRP client files');
      return null;
    }
    const result = (await res.json()) as DeployConfigResult;
    await fetchSnapshot();
    showNotice(
      result.warnings.length > 0
        ? 'QX18b deployed with warnings'
        : 'Deployed /opt/qx18b-usrp/ & qx18b-usrp.service'
    );
    return result;
  };

  const runServiceAction = useCallback(async (
    unit: string,
    action: 'start' | 'stop' | 'restart',
    options?: { silent?: boolean }
  ): Promise<boolean> => {
    const res = await authFetch(
      `/api/services/${encodeURIComponent(unit)}/${encodeURIComponent(action)}`,
      { method: 'POST' }
    );
    if (!res.ok) {
      let errMsg = `Failed to ${action} ${unit}`;
      try {
        const body = (await res.json()) as { error?: string };
        if (body?.error) errMsg = body.error;
      } catch {
        // Use fallback message
      }
      if (!options?.silent) {
        showNotice(errMsg);
      }
      await fetchSnapshot();
      return false;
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
    if (unit === 'analog_reflector.service' && action === 'stop') {
      setAnalogReflectorEnabled(false);
      setArInactivityRemainingSec(null);
      arInactivityDeadlineRef.current = null;
    }
    if (!options?.silent) {
      showNotice(`${updated.label}: ${action} complete`);
    }
    return true;
  }, [fetchSnapshot, showNotice]);

  const handleServiceAction = useCallback(async (
    unit: string,
    action: 'start' | 'stop' | 'restart'
  ): Promise<void> => {
    await runServiceAction(unit, action);
  }, [runServiceAction]);

  // Track browser tab visibility so hiding/unfocusing the browser tab also counts toward 10-min inactivity
  useEffect(() => {
    const handleVisibilityChange = () => {
      setBrowserTabHidden(document.hidden);
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, []);

  // Ensure Analog_Reflector starts disabled/stopped on initial load unless configured for boot or actively managed by Web pyUC
  useEffect(() => {
    if (!snapshot || arStartupCheckedRef.current) return;
    arStartupCheckedRef.current = true;
    const arService = snapshot.services.find((s) => s.unit === 'analog_reflector.service');
    if (arService && arService.status === 'running' && !snapshot.analogReflector.enableAtBoot) {
      void (async () => {
        try {
          const res = await authFetch('/api/usrp-client/service-group', { cache: 'no-store' });
          if (res.ok) {
            const group = (await res.json()) as { active?: boolean; remainingSec?: number | null };
            // Never kill analog_reflector.service while a Web pyUC session is actively running
            if (group.active && group.remainingSec !== null) {
              return;
            }
          }
        } catch {
          // Proceed with stop check below if status probe fails
        }
        await runServiceAction('analog_reflector.service', 'stop', { silent: true });
      })();
    }
  }, [snapshot, runServiceAction]);

  const handleToggleAnalogReflector = useCallback(async (nextEnabled: boolean) => {
    setAnalogReflectorToggling(true);
    try {
      if (nextEnabled) {
        const ok = await runServiceAction('analog_reflector.service', 'start', { silent: true });
        if (ok) {
          arInactivityDeadlineRef.current = null;
          setArInactivityRemainingSec(null);
          setAnalogReflectorEnabled(true);
          showNotice('Analog_Reflector enabled — stays active in background up to 10 min when switching tabs.');
        } else {
          showNotice('Failed to start analog_reflector.service');
        }
      } else {
        setAnalogReflectorEnabled(false);
        arInactivityDeadlineRef.current = null;
        setArInactivityRemainingSec(null);
        await runServiceAction('analog_reflector.service', 'stop', { silent: true });
        showNotice('Analog_Reflector disabled and disconnected.');
      }
    } finally {
      setAnalogReflectorToggling(false);
    }
  }, [runServiceAction, showNotice]);

  const resetAnalogReflectorInactivityTimer = useCallback(() => {
    if (!analogReflectorEnabled) return;
    if (activeTab === 'analog-reflector' && !browserTabHidden) {
      arInactivityDeadlineRef.current = null;
      setArInactivityRemainingSec(null);
    } else {
      arInactivityDeadlineRef.current = Date.now() + ANALOG_REFLECTOR_INACTIVITY_SEC * 1000;
      setArInactivityRemainingSec(ANALOG_REFLECTOR_INACTIVITY_SEC);
    }
  }, [ANALOG_REFLECTOR_INACTIVITY_SEC, activeTab, analogReflectorEnabled, browserTabHidden]);

  // 10-minute inactivity countdown when Analog_Reflector is enabled and user is outside/unfocused from its tab
  useEffect(() => {
    if (!analogReflectorEnabled) {
      arInactivityDeadlineRef.current = null;
      setArInactivityRemainingSec(null);
      return;
    }

    const isActivelyViewingAr = activeTab === 'analog-reflector' && !browserTabHidden;
    if (isActivelyViewingAr) {
      arInactivityDeadlineRef.current = null;
      setArInactivityRemainingSec(null);
      return;
    }

    if (arInactivityDeadlineRef.current === null) {
      arInactivityDeadlineRef.current = Date.now() + ANALOG_REFLECTOR_INACTIVITY_SEC * 1000;
    }

    const tick = () => {
      const deadline = arInactivityDeadlineRef.current;
      if (deadline === null) return;
      const remaining = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
      if (remaining <= 0) {
        arInactivityDeadlineRef.current = null;
        setArInactivityRemainingSec(null);
        setAnalogReflectorEnabled(false);
        void runServiceAction('analog_reflector.service', 'stop', { silent: true });
        showNotice('Analog_Reflector auto-disconnected after 10 minutes of inactivity.');
      } else {
        setArInactivityRemainingSec(remaining);
      }
    };

    tick();
    const intervalId = window.setInterval(tick, 1000);
    return () => {
      window.clearInterval(intervalId);
    };
  }, [
    ANALOG_REFLECTOR_INACTIVITY_SEC,
    activeTab,
    analogReflectorEnabled,
    browserTabHidden,
    runServiceAction,
    showNotice,
  ]);

  const handleDeployConfigs = async (): Promise<DeployConfigResult | null> => {
    setDeployingConfigs(true);
    try {
      const res = await authFetch('/api/config/deploy', {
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

  const isQx18bInstalled = Boolean(snapshot?.host.qx18bInstalled);
  const isAnalogReflectorInstalled = Boolean(snapshot?.host.analogReflectorInstalled);
  const isDvReflectorsInstalled = Boolean(
    snapshot?.host.dvReflectorsInstalled ||
      snapshot?.host.ysfReflectorInstalled ||
      snapshot?.host.p25ReflectorInstalled ||
      snapshot?.host.nxdnReflectorInstalled
  );

  const activeModules: EnabledModulesConfig = snapshot?.modules ?? {
    webuiSsl: true,
    landingPage: true,
    asl3: true,
    dvswitchAnalogBridges: true,
    dvswitchReflectors: true,
    webPyuc: true,
    ttsAnnouncements: true,
    masterRemoteSync: true,
    backupRestore: true,
    remoteControl: true,
    weatherAlerts: true,
    pbx: true,
    existingStackMode: false,
  };

  const visibleAslConfigSubTabs = ASL_CONFIG_SUB_TABS.filter(
    (item) => item.id !== 'qx18b' || isQx18bInstalled
  );

  const isPrimaryTabVisibleByModule = (tabId: PrimaryTab): boolean => {
    if (tabId === 'usrp-client') {
      return activeModules.webPyuc !== false;
    }
    if (
      tabId === 'monitor' ||
      tabId === 'analog-reflector' ||
      tabId === 'analog-bridge'
    ) {
      return activeModules.dvswitchAnalogBridges;
    }
    if (tabId === 'reflectors') {
      return activeModules.dvswitchReflectors;
    }
    if (tabId === 'asl-config' || tabId === 'asl-connections') {
      return activeModules.asl3;
    }
    if (tabId === 'pbx') {
      return activeModules.pbx !== false;
    }
    if (tabId === 'announcements') {
      return activeModules.ttsAnnouncements;
    }
    if (tabId === 'weather-alerts') {
      return activeModules.weatherAlerts !== false;
    }
    if (tabId === 'remote-control') {
      return activeModules.remoteControl !== false || activeModules.masterRemoteSync;
    }
    if (tabId === 'landing-page') {
      return activeModules.landingPage;
    }
    return true;
  };

  const visibleAdvancedSubTabs = ADVANCED_SUB_TABS.filter((sub) => {
    if (sub.id === 'backup-restore') return activeModules.backupRestore;
    if (sub.id === 'analog-reflector') return activeModules.dvswitchAnalogBridges;
    return true;
  });

  const isPrimaryTabDisabled = (tabId: PrimaryTab): boolean =>
    tabId === 'analog-reflector' && !isAnalogReflectorInstalled;

  const isAdvancedSubTabDisabled = (subId: AdvancedSubTab): boolean => {
    if (subId === 'analog-reflector') return !isAnalogReflectorInstalled;
    return false;
  };

  const visiblePrimaryNavItems = (
    isAnnouncementManager
      ? PRIMARY_NAV_ITEMS.filter(
          (item) =>
            item.id === 'announcements' ||
            (item.id === 'weather-alerts' && canAccessWeatherAlerts)
        )
      : PRIMARY_NAV_ITEMS.filter((item) => isPrimaryTabVisibleByModule(item.id))
  ).map((item) =>
    item.id === 'remote-control' &&
    activeModules.remoteControl === false &&
    activeModules.masterRemoteSync
      ? {
          ...item,
          label: 'Node Sync',
          breadcrumb: 'Node Sync (Primary / Satellite)',
        }
      : item
  );

  const currentPrimaryNav =
    visiblePrimaryNavItems.find((item) => item.id === activeTab) ??
    PRIMARY_NAV_ITEMS.find((item) => item.id === activeTab) ??
    PRIMARY_NAV_ITEMS[0];
  const currentAslSub =
    visibleAslConfigSubTabs.find((item) => item.id === aslConfigSubTab) ??
    visibleAslConfigSubTabs[0];
  const currentAdvancedSub =
    visibleAdvancedSubTabs.find((item) => item.id === advancedSubTab) ??
    visibleAdvancedSubTabs[0] ??
    ADVANCED_SUB_TABS[0];
  const configuredReflectors = snapshot?.reflectors ?? [];
  const activeReflector =
    configuredReflectors.find((r) => r.id === selectedReflectorId) ??
    configuredReflectors[0] ??
    null;
  const activeStreamCount = streams.filter((s) => s.state !== 'idle').length;
  const runningServices =
    snapshot?.services.filter((s) => s.status === 'running').length ?? 0;
  const consoleTitle = formatConsoleTitle(
    snapshot?.station.clubName ?? authStatus?.clubName
  );

  useEffect(() => {
    document.title = consoleTitle;
  }, [consoleTitle]);

  useEffect(() => {
    if (aslConfigSubTab === 'qx18b' && !isQx18bInstalled) {
      setAslConfigSubTab('nodes');
    }
  }, [aslConfigSubTab, isQx18bInstalled]);

  const hasNestedNavItems = (tabId: PrimaryTab): boolean => {
    if (tabId === 'monitor' || tabId === 'analog-bridge') {
      return Boolean(snapshot && snapshot.bridges.length > 0);
    }
    if (tabId === 'reflectors') {
      return Boolean(snapshot);
    }
    if (tabId === 'asl-config') {
      return visibleAslConfigSubTabs.length > 0;
    }
    return false;
  };

  const toggleNavSection = (tabId: PrimaryTab) => {
    setExpandedNavSections((prev) => ({
      ...prev,
      [tabId]: !prev[tabId],
    }));
  };

  const handlePrimaryNavClick = (tabId: PrimaryTab, closeMobileDrawer = false) => {
    const hasChildren = hasNestedNavItems(tabId);
    if (tabId === activeTab) {
      if (hasChildren) {
        toggleNavSection(tabId);
      } else if (closeMobileDrawer) {
        setMobileNavOpen(false);
      }
      if (tabId === 'monitor' && monitorViewMode === 'single') {
        setMonitorViewMode('all');
      }
      if (tabId === 'reflectors' && reflectorsSubView === 'detail') {
        setReflectorsSubView('dashboard');
      }
      return;
    }

    setActiveTab(tabId);
    if (tabId === 'monitor') {
      setMonitorViewMode('all');
    }
    if (tabId === 'reflectors') {
      setReflectorsSubView('dashboard');
    }
    if (hasChildren) {
      setExpandedNavSections({ [tabId]: true });
    } else if (closeMobileDrawer) {
      setMobileNavOpen(false);
    }
  };

  useEffect(() => {
    if (activeTab === 'advanced') return;
    if (
      activeTab === 'monitor' ||
      activeTab === 'analog-bridge' ||
      activeTab === 'reflectors' ||
      activeTab === 'asl-config'
    ) {
      setExpandedNavSections((prev) =>
        prev[activeTab] ? prev : { [activeTab]: true }
      );
    }
  }, [activeTab]);

  useEffect(() => {
    if (!snapshot || isAnnouncementManager) return;
    if (activeTab !== 'advanced') {
      const stillVisible = visiblePrimaryNavItems.some(
        (item) => item.id === activeTab && !isPrimaryTabDisabled(item.id)
      );
      if (!stillVisible) {
        const firstEnabled = visiblePrimaryNavItems.find(
          (item) => !isPrimaryTabDisabled(item.id)
        );
        if (firstEnabled) {
          setActiveTab(firstEnabled.id);
        } else {
          setActiveTab('advanced');
          setAdvancedSubTab('modules');
        }
      }
    } else {
      const stillVisibleSub = visibleAdvancedSubTabs.some(
        (sub) => sub.id === advancedSubTab && !isAdvancedSubTabDisabled(sub.id)
      );
      if (!stillVisibleSub) {
        setAdvancedSubTab('modules');
      }
    }
  }, [
    snapshot,
    isAnnouncementManager,
    activeTab,
    advancedSubTab,
    isAnalogReflectorInstalled,
    activeModules.asl3,
    activeModules.dvswitchAnalogBridges,
    activeModules.dvswitchReflectors,
    activeModules.webPyuc,
    activeModules.ttsAnnouncements,
    activeModules.masterRemoteSync,
    activeModules.backupRestore,
    activeModules.remoteControl,
    activeModules.weatherAlerts,
    activeModules.pbx,
    activeModules.landingPage,
  ]);

  if (authLoading) {
    return (
      <div className="min-h-screen bg-[#0B0F14] text-[#EEF2F6] flex items-center justify-center px-6">
        <div className="w-full max-w-md space-y-3">
          <div className="h-10 rounded-md border border-[#222B38] bg-[#11161D] animate-pulse" />
          <div className="h-44 rounded-md border border-[#222B38] bg-[#11161D] animate-pulse" />
        </div>
      </div>
    );
  }

  if (authError || !authStatus) {
    return (
      <div className="min-h-screen bg-[#0B0F14] text-[#EEF2F6] flex items-center justify-center px-6">
        <div className="w-full max-w-md rounded-md border border-[#DC2626]/50 bg-[#261114] p-6 text-sm text-[#FCA5A5]">
          <div className="font-semibold text-[#FEE2E2]">Connection Error</div>
          <p className="mt-1">{authError ?? 'Unable to verify authentication status.'}</p>
          <button
            type="button"
            onClick={() => void checkAuthStatus()}
            className="mt-4 rounded-md border border-[#DC2626] px-3.5 py-2 text-xs font-medium text-[#FEE2E2] hover:bg-[#DC2626]/20 cursor-pointer"
          >
            Retry Connection
          </button>
        </div>
      </div>
    );
  }

  if (!authStatus.authenticated) {
    if (publicLanding?.enabled && !showLoginView) {
      return (
        <PublicLandingView
          data={publicLanding}
          onOpenLogin={() => setShowLoginView(true)}
        />
      );
    }
    return (
      <LoginView
        needsSetup={authStatus.needsSetup}
        envManaged={authStatus.envManaged}
        demoMode={Boolean(authStatus.demoMode)}
        consoleTitle={consoleTitle}
        landingTitle={publicLanding?.landing.siteTitle}
        onBackToLanding={publicLanding?.enabled ? () => setShowLoginView(false) : undefined}
        onAuthenticated={(result) => {
          setShowLoginView(false);
          handleAuthenticated(result);
        }}
      />
    );
  }

  if (isAdmin && previewPublicLanding && publicLanding) {
    return (
      <PublicLandingView
        data={publicLanding}
        isPreviewMode
        onOpenLogin={() => setPreviewPublicLanding(false)}
        onReturnToConsole={() => setPreviewPublicLanding(false)}
      />
    );
  }

  // Mandatory Initial Setup: Station ID setup gate when Station ID has not been configured yet (Admin only)
  if (isAdmin && snapshot && !snapshot.station.configured) {
    return (
      <div className="min-h-screen bg-[#0B0F14] text-[#EEF2F6] flex flex-col">
        <header
          className={`sticky top-0 z-50 flex h-14 items-center justify-between gap-4 border-b px-6 shrink-0 backdrop-blur-md transition-[background-color,border-color,box-shadow] duration-200 ${
            isHeaderScrolled
              ? 'border-[#2B3749] bg-[#0E131A]/85 shadow-[0_6px_20px_-4px_rgba(0,0,0,0.55)]'
              : 'border-[#222B38] bg-[#0E131A]/95 shadow-none'
          }`}
        >
          <div className="flex items-center gap-2 text-sm min-w-0">
            <span className="font-display font-bold text-[#EEF2F6] whitespace-nowrap">
              {consoleTitle}
            </span>
            <span className="text-[#475569]">/</span>
            <span className="font-medium text-[#38BDF8] truncate">
              Initial Setup: Station ID
            </span>
          </div>
          <div className="flex items-center gap-3 shrink-0">
            <HeaderClock
              station={snapshot.station}
              hostSystemTimezone={snapshot.host.systemTimezone}
            />
            {authStatus.username && (
              <span className="hidden sm:inline font-mono text-xs text-[#94A3B8]">
                {authStatus.username}
              </span>
            )}
            <button
              type="button"
              onClick={() => void handleLogout()}
              className="inline-flex items-center gap-1.5 rounded-md border border-[#222B38] bg-[#11161D] px-3 py-1.5 text-xs font-medium text-[#CBD5E1] hover:border-[#38BDF8] hover:text-[#EEF2F6] cursor-pointer"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span>Sign Out</span>
            </button>
          </div>
        </header>
        <main className="flex-1 overflow-y-auto px-6 py-8">
          <div className="mx-auto max-w-[1040px]">
            <StationIdView
              station={snapshot.station}
              hostSystemTimezone={snapshot.host.systemTimezone}
              onSaveStation={handleSaveStation}
              onboardingMode
            />
          </div>
        </main>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#0B0F14] text-[#EEF2F6] flex">
      {/* Desktop Sidebar Navigation (252px) */}
      <aside className="hidden lg:flex lg:w-[252px] lg:shrink-0 lg:flex-col border-r border-[#222B38] bg-[#0E131A]">
        <div className="flex h-14 items-center px-5 border-b border-[#222B38]">
          <span
            title={consoleTitle}
            className="font-display text-base font-bold tracking-tight text-[#EEF2F6] truncate"
          >
            {consoleTitle}
          </span>
        </div>

        <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-1" aria-label="Primary Workspace">
          {visiblePrimaryNavItems.map((item) => {
            const Icon = item.icon;
            const active = item.id === activeTab;
            const disabled = isPrimaryTabDisabled(item.id);
            const hasChildren = !disabled && hasNestedNavItems(item.id);
            const isExpanded = hasChildren && Boolean(expandedNavSections[item.id]);
            return (
              <div key={item.id}>
                <div
                  className={`flex w-full items-center rounded-md transition-colors ${
                    disabled
                      ? 'text-[#475569] opacity-50'
                      : active
                      ? 'bg-[#17202D] text-[#EEF2F6]'
                      : 'text-[#94A3B8] hover:bg-[#131922] hover:text-[#EEF2F6]'
                  }`}
                >
                  <button
                    type="button"
                    disabled={disabled}
                    aria-expanded={hasChildren ? isExpanded : undefined}
                    title={
                      disabled
                        ? `${item.label} is not installed. Install it from Systems Installer.`
                        : undefined
                    }
                    onClick={() => {
                      if (disabled) return;
                      handlePrimaryNavClick(item.id, false);
                    }}
                    className={`flex flex-1 min-w-0 items-center justify-between gap-2 py-2.5 pl-3 text-sm font-medium whitespace-nowrap ${
                      hasChildren ? 'pr-1' : 'pr-3'
                    } ${disabled ? 'cursor-not-allowed' : 'cursor-pointer'}`}
                  >
                    <span className="flex items-center gap-3 min-w-0">
                      <Icon
                        className={`h-4 w-4 shrink-0 ${
                          disabled
                            ? 'text-[#475569]'
                            : active
                            ? 'text-[#38BDF8]'
                            : 'text-[#64748B]'
                        }`}
                      />
                      <span className="truncate">{item.label}</span>
                    </span>
                    {disabled ? (
                      <span className="font-mono text-[10px] text-[#64748B] shrink-0">
                        Not installed
                      </span>
                    ) : item.id === 'analog-reflector' && analogReflectorEnabled ? (
                      arInactivityRemainingSec !== null ? (
                        <span
                          title={`Active in background · Auto-disconnects in ${formatCountdownMmSs(arInactivityRemainingSec)}`}
                          className="inline-flex items-center gap-1 rounded border border-[#F59E0B]/40 bg-[#1F170A] px-1.5 py-0.5 font-mono text-[10px] text-[#FCD34D] tabular-nums shrink-0"
                        >
                          <span className="h-1.5 w-1.5 rounded-full bg-[#F59E0B] animate-pulse" />
                          {formatCountdownMmSs(arInactivityRemainingSec)}
                        </span>
                      ) : (
                        <span
                          title="Analog_Reflector Enabled"
                          className="inline-flex items-center gap-1 rounded border border-[#22C55E]/40 bg-[#0D2116] px-1.5 py-0.5 font-mono text-[10px] text-[#4ADE80] shrink-0"
                        >
                          <span className="h-1.5 w-1.5 rounded-full bg-[#22C55E]" />
                          ON
                        </span>
                      )
                    ) : null}
                  </button>
                  {hasChildren && (
                    <button
                      type="button"
                      aria-label={`${isExpanded ? 'Collapse' : 'Expand'} ${item.label} submenu`}
                      aria-expanded={isExpanded}
                      onClick={(e) => {
                        e.stopPropagation();
                        toggleNavSection(item.id);
                      }}
                      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-[#64748B] hover:text-[#EEF2F6] transition-colors cursor-pointer mr-1"
                    >
                      <ChevronRight
                        className={`h-3.5 w-3.5 transition-transform duration-200 motion-reduce:transition-none ${
                          isExpanded ? 'rotate-90 text-[#38BDF8]' : 'rotate-0'
                        }`}
                      />
                    </button>
                  )}
                </div>

                {item.id === 'monitor' && snapshot && snapshot.bridges.length > 0 && (
                  <div
                    aria-hidden={!isExpanded}
                    className={`grid transition-[grid-template-rows,opacity] duration-200 ease-out motion-reduce:transition-none ${
                      isExpanded ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0 pointer-events-none'
                    }`}
                  >
                    <div className="overflow-hidden">
                      <div className="mt-1 ml-4 border-l border-[#222B38] pl-2.5 space-y-0.5 pb-0.5">
                        {snapshot.bridges.map((bridge) => {
                          const slug = getBridgeInstanceSlug(bridge);
                          const st = streams.find((s) => s.bridgeId === bridge.id);
                          const isMonitorActive =
                            activeTab === 'monitor' &&
                            monitorViewMode === 'single' &&
                            selectedBridgeId === bridge.id;
                          const dotColor =
                            st?.state === 'tx'
                              ? 'bg-[#F59E0B]'
                              : st?.state === 'rx'
                              ? 'bg-[#22C55E]'
                              : st?.state === 'transcoding'
                              ? 'bg-[#38BDF8]'
                              : bridge.enabled
                              ? 'bg-[#475569]'
                              : 'bg-[#334155]';
                          const displayName = getBridgeDisplayName(bridge);
                          return (
                            <button
                              key={bridge.id}
                              type="button"
                              tabIndex={isExpanded ? 0 : -1}
                              title={`Audio Monitor · ${displayName} (Analog_Bridge-${slug})`}
                              onClick={() => {
                                setSelectedBridgeId(bridge.id);
                                setMonitorViewMode('single');
                                setActiveTab('monitor');
                              }}
                              className={`flex w-full items-center justify-between gap-2 rounded px-2.5 py-1.5 text-left text-xs transition-colors cursor-pointer ${
                                isMonitorActive
                                  ? 'bg-[#17202D] text-[#38BDF8] font-medium'
                                  : 'text-[#94A3B8] hover:bg-[#131922] hover:text-[#EEF2F6]'
                              }`}
                            >
                              <span className="truncate">{displayName}</span>
                              <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${dotColor}`} />
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                )}

                {item.id === 'analog-bridge' && snapshot && snapshot.bridges.length > 0 && (
                  <div
                    aria-hidden={!isExpanded}
                    className={`grid transition-[grid-template-rows,opacity] duration-200 ease-out motion-reduce:transition-none ${
                      isExpanded ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0 pointer-events-none'
                    }`}
                  >
                    <div className="overflow-hidden">
                      <div className="mt-1 ml-4 border-l border-[#222B38] pl-2.5 space-y-0.5 pb-0.5">
                        {snapshot.bridges.map((bridge) => {
                          const slug = getBridgeInstanceSlug(bridge);
                          const displayName = getBridgeDisplayName(bridge);
                          const isBridgeActive =
                            activeTab === 'analog-bridge' && selectedBridgeId === bridge.id;
                          return (
                            <button
                              key={bridge.id}
                              type="button"
                              tabIndex={isExpanded ? 0 : -1}
                              title={`${displayName} (Analog_Bridge-${slug})`}
                              onClick={() => {
                                setSelectedBridgeId(bridge.id);
                                setActiveTab('analog-bridge');
                              }}
                              className={`flex w-full items-center justify-between gap-2 rounded px-2.5 py-1.5 text-left text-xs transition-colors cursor-pointer ${
                                isBridgeActive
                                  ? 'bg-[#17202D] text-[#38BDF8] font-medium'
                                  : 'text-[#94A3B8] hover:bg-[#131922] hover:text-[#EEF2F6]'
                              }`}
                            >
                              <span className="truncate">{displayName}</span>
                              <span
                                className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                                  bridge.enabled ? 'bg-[#22C55E]' : 'bg-[#475569]'
                                }`}
                              />
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                )}

                {item.id === 'reflectors' && snapshot && (
                  <div
                    aria-hidden={!isExpanded}
                    className={`grid transition-[grid-template-rows,opacity] duration-200 ease-out motion-reduce:transition-none ${
                      isExpanded ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0 pointer-events-none'
                    }`}
                  >
                    <div className="overflow-hidden">
                      <div className="mt-1 ml-4 border-l border-[#222B38] pl-2.5 space-y-0.5 pb-0.5">
                        <button
                          type="button"
                          tabIndex={isExpanded ? 0 : -1}
                          title="Reflectors Dashboard — Live status, linked nodes & last heard"
                          onClick={() => {
                            setReflectorsSubView('dashboard');
                            setActiveTab('reflectors');
                          }}
                          className={`flex w-full items-center gap-2 rounded px-2.5 py-1.5 text-left text-xs transition-colors cursor-pointer ${
                            activeTab === 'reflectors' && reflectorsSubView === 'dashboard'
                              ? 'bg-[#17202D] text-[#38BDF8] font-medium'
                              : 'text-[#94A3B8] hover:bg-[#131922] hover:text-[#EEF2F6]'
                          }`}
                        >
                          <LayoutDashboard className="h-3.5 w-3.5 shrink-0" />
                          <span className="truncate">Dashboard</span>
                        </button>
                        {configuredReflectors.map((ref) => {
                          const unitName = getReflectorServiceUnit(ref);
                          const svc = snapshot.services.find((s) => s.unit === unitName);
                          const isRefActive =
                            activeTab === 'reflectors' &&
                            reflectorsSubView === 'detail' &&
                            activeReflector?.id === ref.id;
                          const dotClass =
                            svc?.status === 'running'
                              ? 'bg-[#22C55E]'
                              : svc?.status === 'error'
                              ? 'bg-[#EF4444]'
                              : 'bg-[#475569]';
                          return (
                            <button
                              key={ref.id}
                              type="button"
                              tabIndex={isExpanded ? 0 : -1}
                              title={`${ref.label} (${ref.type} · UDP ${ref.port})`}
                              onClick={() => {
                                setSelectedReflectorId(ref.id);
                                setReflectorsSubView('detail');
                                setActiveTab('reflectors');
                              }}
                              className={`flex w-full items-center justify-between gap-2 rounded px-2.5 py-1.5 text-left text-xs transition-colors cursor-pointer ${
                                isRefActive
                                  ? 'bg-[#17202D] text-[#38BDF8] font-medium'
                                  : 'text-[#94A3B8] hover:bg-[#131922] hover:text-[#EEF2F6]'
                              }`}
                            >
                              <div className="min-w-0 flex-1">
                                <div className="truncate">{ref.label}</div>
                                <div className="font-mono text-[10px] text-[#64748B] tabular-nums">
                                  {ref.type} · {ref.port}
                                </div>
                              </div>
                              <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${dotClass}`} />
                            </button>
                          );
                        })}
                        <button
                          type="button"
                          tabIndex={isExpanded ? 0 : -1}
                          onClick={() => {
                            setReflectorsSubView('detail');
                            setActiveTab('reflectors');
                            setCreateReflectorTrigger((n) => n + 1);
                          }}
                          className="flex w-full items-center gap-1.5 rounded px-2.5 py-1.5 text-left text-[11px] font-medium text-[#38BDF8]/90 hover:bg-[#131922] hover:text-[#38BDF8] transition-colors cursor-pointer"
                        >
                          <Plus className="h-3 w-3 shrink-0" />
                          <span className="truncate">Add Reflector</span>
                        </button>
                      </div>
                    </div>
                  </div>
                )}

                {item.id === 'asl-config' && (
                  <div
                    aria-hidden={!isExpanded}
                    className={`grid transition-[grid-template-rows,opacity] duration-200 ease-out motion-reduce:transition-none ${
                      isExpanded ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0 pointer-events-none'
                    }`}
                  >
                    <div className="overflow-hidden">
                      <div className="mt-1 ml-4 border-l border-[#222B38] pl-2.5 space-y-0.5 pb-0.5">
                        {visibleAslConfigSubTabs
                          .filter((sub) => !sub.nestedUnder)
                          .map((sub) => {
                            const SubIcon = sub.icon;
                            const children = visibleAslConfigSubTabs.filter(
                              (c) => c.nestedUnder === sub.id
                            );
                            const isSubActive =
                              activeTab === 'asl-config' && aslConfigSubTab === sub.id;
                            return (
                              <div key={sub.id} className="space-y-0.5">
                                <button
                                  type="button"
                                  tabIndex={isExpanded ? 0 : -1}
                                  onClick={() => {
                                    setActiveTab('asl-config');
                                    setAslConfigSubTab(sub.id);
                                  }}
                                  className={`flex w-full items-center gap-2 rounded px-2.5 py-1.5 text-left text-xs transition-colors cursor-pointer ${
                                    isSubActive
                                      ? 'bg-[#17202D] text-[#38BDF8] font-medium'
                                      : 'text-[#94A3B8] hover:bg-[#131922] hover:text-[#EEF2F6]'
                                  }`}
                                >
                                  <SubIcon className="h-3.5 w-3.5 shrink-0" />
                                  <span className="truncate">{sub.label}</span>
                                </button>
                                {children.length > 0 && (
                                  <div className="ml-3.5 border-l border-[#222B38] pl-2.5 space-y-0.5">
                                    {children.map((child) => {
                                      const ChildIcon = child.icon;
                                      const isChildActive =
                                        activeTab === 'asl-config' && aslConfigSubTab === child.id;
                                      return (
                                        <button
                                          key={child.id}
                                          type="button"
                                          tabIndex={isExpanded ? 0 : -1}
                                          onClick={() => {
                                            setActiveTab('asl-config');
                                            setAslConfigSubTab(child.id);
                                          }}
                                          className={`flex w-full items-center gap-2 rounded px-2 py-1 text-left text-[11px] transition-colors cursor-pointer ${
                                            isChildActive
                                              ? 'bg-[#17202D] text-[#38BDF8] font-medium'
                                              : 'text-[#94A3B8] hover:bg-[#131922] hover:text-[#EEF2F6]'
                                          }`}
                                        >
                                          <ChildIcon className="h-3 w-3 shrink-0" />
                                          <span className="truncate">{child.label}</span>
                                        </button>
                                      );
                                    })}
                                  </div>
                                )}
                              </div>
                            );
                          })}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </nav>

        {/* Lower Left Panel: Admin-only Modules, Users & Roles, Backup & Restore, GitHub Updates & Advanced Settings */}
        {isAdmin && (
          <div className="border-t border-[#222B38] px-3 py-3 space-y-1">
            <button
              type="button"
              onClick={() => {
                setActiveTab('advanced');
                setAdvancedSubTab('modules');
              }}
              className={`flex w-full items-center gap-3 rounded-md px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                activeTab === 'advanced' && advancedSubTab === 'modules'
                  ? 'bg-[#17202D] text-[#EEF2F6]'
                  : 'text-[#94A3B8] hover:bg-[#131922] hover:text-[#EEF2F6]'
              }`}
            >
              <Layers
                className={`h-4 w-4 shrink-0 ${
                  activeTab === 'advanced' && advancedSubTab === 'modules'
                    ? 'text-[#38BDF8]'
                    : 'text-[#64748B]'
                }`}
              />
              <span>Modules &amp; Portal</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setActiveTab('advanced');
                setAdvancedSubTab('users');
              }}
              className={`flex w-full items-center gap-3 rounded-md px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                activeTab === 'advanced' && advancedSubTab === 'users'
                  ? 'bg-[#17202D] text-[#EEF2F6]'
                  : 'text-[#94A3B8] hover:bg-[#131922] hover:text-[#EEF2F6]'
              }`}
            >
              <Users
                className={`h-4 w-4 shrink-0 ${
                  activeTab === 'advanced' && advancedSubTab === 'users'
                    ? 'text-[#38BDF8]'
                    : 'text-[#64748B]'
                }`}
              />
              <span>Users &amp; Roles</span>
            </button>
            {activeModules.backupRestore && (
              <button
                type="button"
                onClick={() => {
                  setActiveTab('advanced');
                  setAdvancedSubTab('backup-restore');
                }}
                className={`flex w-full items-center gap-3 rounded-md px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                  activeTab === 'advanced' && advancedSubTab === 'backup-restore'
                    ? 'bg-[#17202D] text-[#EEF2F6]'
                    : 'text-[#94A3B8] hover:bg-[#131922] hover:text-[#EEF2F6]'
                }`}
              >
                <Archive
                  className={`h-4 w-4 shrink-0 ${
                    activeTab === 'advanced' && advancedSubTab === 'backup-restore'
                      ? 'text-[#38BDF8]'
                      : 'text-[#64748B]'
                  }`}
                />
                <span>Backup &amp; Restore</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setActiveTab('advanced');
                setAdvancedSubTab('services');
                setGithubCheckTrigger((n) => n + 1);
              }}
              title="Check https://github.com/shawpbx/DVSwitch-Console for updates"
              className="flex w-full items-center gap-3 rounded-md px-3 py-2 text-xs font-medium text-[#94A3B8] transition-colors hover:bg-[#131922] hover:text-[#EEF2F6] whitespace-nowrap cursor-pointer"
            >
              <GitBranch className="h-4 w-4 shrink-0 text-[#38BDF8]" />
              <span>GitHub Updates</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setActiveTab('advanced');
                if (
                  advancedSubTab === 'modules' ||
                  advancedSubTab === 'users' ||
                  advancedSubTab === 'backup-restore'
                ) {
                  setAdvancedSubTab('station-id');
                }
              }}
              className={`flex w-full items-center gap-3 rounded-md px-3 py-2.5 text-sm font-medium transition-colors whitespace-nowrap cursor-pointer ${
                activeTab === 'advanced' &&
                advancedSubTab !== 'modules' &&
                advancedSubTab !== 'users' &&
                advancedSubTab !== 'backup-restore'
                  ? 'bg-[#17202D] text-[#EEF2F6]'
                  : 'text-[#94A3B8] hover:bg-[#131922] hover:text-[#EEF2F6]'
              }`}
            >
              <Settings
                className={`h-4 w-4 shrink-0 ${
                  activeTab === 'advanced' &&
                  advancedSubTab !== 'modules' &&
                  advancedSubTab !== 'users' &&
                  advancedSubTab !== 'backup-restore'
                    ? 'text-[#38BDF8]'
                    : 'text-[#64748B]'
                }`}
              />
              <span>Advanced Settings</span>
            </button>
          </div>
        )}

        {/* Quiet Host & Station Summary + Sign Out */}
        {isAdmin && snapshot ? (
          <div className="border-t border-[#222B38] px-5 py-4 text-xs space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="font-mono text-[#EEF2F6] font-semibold truncate">
                {snapshot.station.callsign} · {snapshot.station.dmrId}
              </div>
              <button
                type="button"
                onClick={() => void handleLogout()}
                title="Sign out"
                className="inline-flex items-center gap-1 rounded border border-[#222B38] bg-[#11161D] px-2 py-1 font-mono text-[11px] text-[#94A3B8] hover:border-[#38BDF8] hover:text-[#EEF2F6] shrink-0 cursor-pointer"
              >
                <LogOut className="h-3 w-3" />
                <span>Sign Out</span>
              </button>
            </div>
            <div className="font-mono text-[11px] text-[#94A3B8] tabular-nums">
              {runningServices}/{snapshot.services.length} daemons ·{' '}
              {activeStreamCount > 0 ? `${activeStreamCount} active audio` : 'Audio idle'}
            </div>
            <div className="font-mono text-[11px] text-[#64748B]">
              Target: Debian 13 ({snapshot.installer.architecture})
            </div>
          </div>
        ) : (
          <div className="border-t border-[#222B38] px-5 py-4 text-xs space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="font-mono text-[#EEF2F6] font-semibold truncate">
                {authStatus.username || 'Operator'}
              </div>
              <button
                type="button"
                onClick={() => void handleLogout()}
                title="Sign out"
                className="inline-flex items-center gap-1 rounded border border-[#222B38] bg-[#11161D] px-2 py-1 font-mono text-[11px] text-[#94A3B8] hover:border-[#38BDF8] hover:text-[#EEF2F6] shrink-0 cursor-pointer"
              >
                <LogOut className="h-3 w-3" />
                <span>Sign Out</span>
              </button>
            </div>
            <div className="font-mono text-[11px] text-[#38BDF8]">
              Role: {isAnnouncementManager ? 'Announcement Manager' : 'Admin'}
            </div>
            {isAnnouncementManager && (
              <div className="space-y-0.5 font-mono text-[11px] text-[#64748B]">
                <div>
                  Scope:{' '}
                  {authStatus.allowAllNodes
                    ? 'All Allowed Nodes'
                    : `${authStatus.allowedNodes.length} assigned node${authStatus.allowedNodes.length === 1 ? '' : 's'}`}
                </div>
                {authStatus.allowWeatherAlerts && (
                  <div className="text-[#38BDF8]">
                    WX Alerts:{' '}
                    {authStatus.weatherAllowAllNodes
                      ? 'All Local ASL3'
                      : `${(authStatus.weatherAllowedNodes ?? []).length} ASL3 node${
                          (authStatus.weatherAllowedNodes ?? []).length === 1 ? '' : 's'
                        }`}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </aside>

      {/* Mobile Navigation Drawer */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-[60] flex lg:hidden">
          <div
            className="fixed inset-0 bg-black/60"
            onClick={() => setMobileNavOpen(false)}
          />
          <aside className="relative z-50 flex w-64 flex-col bg-[#0E131A] border-r border-[#222B38]">
            <div className="flex h-14 items-center justify-between px-5 border-b border-[#222B38]">
              <span
                title={consoleTitle}
                className="font-display text-base font-bold text-[#EEF2F6] truncate"
              >
                {consoleTitle}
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
            <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-1">
              {visiblePrimaryNavItems.map((item) => {
                const Icon = item.icon;
                const active = item.id === activeTab;
                const disabled = isPrimaryTabDisabled(item.id);
                const hasChildren = !disabled && hasNestedNavItems(item.id);
                const isExpanded = hasChildren && Boolean(expandedNavSections[item.id]);
                return (
                  <div key={item.id}>
                    <div
                      className={`flex w-full items-center rounded-md transition-colors ${
                        disabled
                          ? 'text-[#475569] opacity-50'
                          : active
                          ? 'bg-[#17202D] text-[#EEF2F6]'
                          : 'text-[#94A3B8] hover:text-[#EEF2F6]'
                      }`}
                    >
                      <button
                        type="button"
                        disabled={disabled}
                        aria-expanded={hasChildren ? isExpanded : undefined}
                        title={
                          disabled
                            ? `${item.label} is not installed. Install it from Systems Installer.`
                            : undefined
                        }
                        onClick={() => {
                          if (disabled) return;
                          handlePrimaryNavClick(item.id, true);
                        }}
                        className={`flex flex-1 min-w-0 items-center justify-between gap-2 py-2.5 pl-3 text-sm font-medium whitespace-nowrap ${
                          hasChildren ? 'pr-1' : 'pr-3'
                        } ${disabled ? 'cursor-not-allowed' : 'cursor-pointer'}`}
                      >
                        <span className="flex items-center gap-3 min-w-0">
                          <Icon
                            className={`h-4 w-4 shrink-0 ${
                              disabled
                                ? 'text-[#475569]'
                                : active
                                ? 'text-[#38BDF8]'
                                : 'text-[#64748B]'
                            }`}
                          />
                          <span className="truncate">{item.label}</span>
                        </span>
                        {disabled ? (
                          <span className="font-mono text-[10px] text-[#64748B] shrink-0">
                            Not installed
                          </span>
                        ) : item.id === 'analog-reflector' && analogReflectorEnabled ? (
                          arInactivityRemainingSec !== null ? (
                            <span
                              title={`Active in background · Auto-disconnects in ${formatCountdownMmSs(arInactivityRemainingSec)}`}
                              className="inline-flex items-center gap-1 rounded border border-[#F59E0B]/40 bg-[#1F170A] px-1.5 py-0.5 font-mono text-[10px] text-[#FCD34D] tabular-nums shrink-0"
                            >
                              <span className="h-1.5 w-1.5 rounded-full bg-[#F59E0B] animate-pulse" />
                              {formatCountdownMmSs(arInactivityRemainingSec)}
                            </span>
                          ) : (
                            <span
                              title="Analog_Reflector Enabled"
                              className="inline-flex items-center gap-1 rounded border border-[#22C55E]/40 bg-[#0D2116] px-1.5 py-0.5 font-mono text-[10px] text-[#4ADE80] shrink-0"
                            >
                              <span className="h-1.5 w-1.5 rounded-full bg-[#22C55E]" />
                              ON
                            </span>
                          )
                        ) : null}
                      </button>
                      {hasChildren && (
                        <button
                          type="button"
                          aria-label={`${isExpanded ? 'Collapse' : 'Expand'} ${item.label} submenu`}
                          aria-expanded={isExpanded}
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleNavSection(item.id);
                          }}
                          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-[#64748B] hover:text-[#EEF2F6] transition-colors cursor-pointer mr-1"
                        >
                          <ChevronRight
                            className={`h-3.5 w-3.5 transition-transform duration-200 motion-reduce:transition-none ${
                              isExpanded ? 'rotate-90 text-[#38BDF8]' : 'rotate-0'
                            }`}
                          />
                        </button>
                      )}
                    </div>

                    {item.id === 'monitor' && snapshot && snapshot.bridges.length > 0 && (
                      <div
                        aria-hidden={!isExpanded}
                        className={`grid transition-[grid-template-rows,opacity] duration-200 ease-out motion-reduce:transition-none ${
                          isExpanded ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0 pointer-events-none'
                        }`}
                      >
                        <div className="overflow-hidden">
                          <div className="mt-1 ml-4 border-l border-[#222B38] pl-2.5 space-y-0.5 pb-0.5">
                            {snapshot.bridges.map((bridge) => {
                              const slug = getBridgeInstanceSlug(bridge);
                              const st = streams.find((s) => s.bridgeId === bridge.id);
                              const isMonitorActive =
                                activeTab === 'monitor' &&
                                monitorViewMode === 'single' &&
                                selectedBridgeId === bridge.id;
                              const dotColor =
                                st?.state === 'tx'
                                  ? 'bg-[#F59E0B]'
                                  : st?.state === 'rx'
                                  ? 'bg-[#22C55E]'
                                  : st?.state === 'transcoding'
                                  ? 'bg-[#38BDF8]'
                                  : bridge.enabled
                                  ? 'bg-[#475569]'
                                  : 'bg-[#334155]';
                              const displayName = getBridgeDisplayName(bridge);
                              return (
                                <button
                                  key={bridge.id}
                                  type="button"
                                  tabIndex={isExpanded ? 0 : -1}
                                  title={`Audio Monitor · ${displayName} (Analog_Bridge-${slug})`}
                                  onClick={() => {
                                    setSelectedBridgeId(bridge.id);
                                    setMonitorViewMode('single');
                                    setActiveTab('monitor');
                                    setMobileNavOpen(false);
                                  }}
                                  className={`flex w-full items-center justify-between gap-2 rounded px-2.5 py-1.5 text-left text-xs cursor-pointer ${
                                    isMonitorActive
                                      ? 'bg-[#17202D] text-[#38BDF8] font-medium'
                                      : 'text-[#94A3B8] hover:text-[#EEF2F6]'
                                  }`}
                                >
                                  <span className="truncate">{displayName}</span>
                                  <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${dotColor}`} />
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      </div>
                    )}

                    {item.id === 'analog-bridge' && snapshot && snapshot.bridges.length > 0 && (
                      <div
                        aria-hidden={!isExpanded}
                        className={`grid transition-[grid-template-rows,opacity] duration-200 ease-out motion-reduce:transition-none ${
                          isExpanded ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0 pointer-events-none'
                        }`}
                      >
                        <div className="overflow-hidden">
                          <div className="mt-1 ml-4 border-l border-[#222B38] pl-2.5 space-y-0.5 pb-0.5">
                            {snapshot.bridges.map((bridge) => {
                              const slug = getBridgeInstanceSlug(bridge);
                              const displayName = getBridgeDisplayName(bridge);
                              const isBridgeActive =
                                activeTab === 'analog-bridge' && selectedBridgeId === bridge.id;
                              return (
                                <button
                                  key={bridge.id}
                                  type="button"
                                  tabIndex={isExpanded ? 0 : -1}
                                  title={`${displayName} (Analog_Bridge-${slug})`}
                                  onClick={() => {
                                    setSelectedBridgeId(bridge.id);
                                    setActiveTab('analog-bridge');
                                    setMobileNavOpen(false);
                                  }}
                                  className={`flex w-full items-center justify-between gap-2 rounded px-2.5 py-1.5 text-left text-xs cursor-pointer ${
                                    isBridgeActive
                                      ? 'bg-[#17202D] text-[#38BDF8] font-medium'
                                      : 'text-[#94A3B8] hover:text-[#EEF2F6]'
                                  }`}
                                >
                                  <span className="truncate">{displayName}</span>
                                  <span
                                    className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                                      bridge.enabled ? 'bg-[#22C55E]' : 'bg-[#475569]'
                                    }`}
                                  />
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      </div>
                    )}

                    {item.id === 'reflectors' && snapshot && (
                      <div
                        aria-hidden={!isExpanded}
                        className={`grid transition-[grid-template-rows,opacity] duration-200 ease-out motion-reduce:transition-none ${
                          isExpanded ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0 pointer-events-none'
                        }`}
                      >
                        <div className="overflow-hidden">
                          <div className="mt-1 ml-4 border-l border-[#222B38] pl-2.5 space-y-0.5 pb-0.5">
                            <button
                              type="button"
                              tabIndex={isExpanded ? 0 : -1}
                              title="Reflectors Dashboard — Live status, linked nodes & last heard"
                              onClick={() => {
                                setReflectorsSubView('dashboard');
                                setActiveTab('reflectors');
                                setMobileNavOpen(false);
                              }}
                              className={`flex w-full items-center gap-2 rounded px-2.5 py-1.5 text-left text-xs cursor-pointer ${
                                activeTab === 'reflectors' && reflectorsSubView === 'dashboard'
                                  ? 'bg-[#17202D] text-[#38BDF8] font-medium'
                                  : 'text-[#94A3B8] hover:text-[#EEF2F6]'
                              }`}
                            >
                              <LayoutDashboard className="h-3.5 w-3.5 shrink-0" />
                              <span className="truncate">Dashboard</span>
                            </button>
                            {configuredReflectors.map((ref) => {
                              const unitName = getReflectorServiceUnit(ref);
                              const svc = snapshot.services.find((s) => s.unit === unitName);
                              const isRefActive =
                                activeTab === 'reflectors' &&
                                reflectorsSubView === 'detail' &&
                                activeReflector?.id === ref.id;
                              const dotClass =
                                svc?.status === 'running'
                                  ? 'bg-[#22C55E]'
                                  : svc?.status === 'error'
                                  ? 'bg-[#EF4444]'
                                  : 'bg-[#475569]';
                              return (
                                <button
                                  key={ref.id}
                                  type="button"
                                  tabIndex={isExpanded ? 0 : -1}
                                  title={`${ref.label} (${ref.type} · UDP ${ref.port})`}
                                  onClick={() => {
                                    setSelectedReflectorId(ref.id);
                                    setReflectorsSubView('detail');
                                    setActiveTab('reflectors');
                                    setMobileNavOpen(false);
                                  }}
                                  className={`flex w-full items-center justify-between gap-2 rounded px-2.5 py-1.5 text-left text-xs cursor-pointer ${
                                    isRefActive
                                      ? 'bg-[#17202D] text-[#38BDF8] font-medium'
                                      : 'text-[#94A3B8] hover:text-[#EEF2F6]'
                                  }`}
                                >
                                  <div className="min-w-0 flex-1">
                                    <div className="truncate">{ref.label}</div>
                                    <div className="font-mono text-[10px] text-[#64748B] tabular-nums">
                                      {ref.type} · {ref.port}
                                    </div>
                                  </div>
                                  <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${dotClass}`} />
                                </button>
                              );
                            })}
                            <button
                              type="button"
                              tabIndex={isExpanded ? 0 : -1}
                              onClick={() => {
                                setReflectorsSubView('detail');
                                setActiveTab('reflectors');
                                setCreateReflectorTrigger((n) => n + 1);
                                setMobileNavOpen(false);
                              }}
                              className="flex w-full items-center gap-1.5 rounded px-2.5 py-1.5 text-left text-[11px] font-medium text-[#38BDF8]/90 hover:text-[#38BDF8] cursor-pointer"
                            >
                              <Plus className="h-3 w-3 shrink-0" />
                              <span className="truncate">Add Reflector</span>
                            </button>
                          </div>
                        </div>
                      </div>
                    )}

                    {item.id === 'asl-config' && (
                      <div
                        aria-hidden={!isExpanded}
                        className={`grid transition-[grid-template-rows,opacity] duration-200 ease-out motion-reduce:transition-none ${
                          isExpanded ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0 pointer-events-none'
                        }`}
                      >
                        <div className="overflow-hidden">
                          <div className="mt-1 ml-4 border-l border-[#222B38] pl-2.5 space-y-0.5 pb-0.5">
                            {visibleAslConfigSubTabs
                              .filter((sub) => !sub.nestedUnder)
                              .map((sub) => {
                                const SubIcon = sub.icon;
                                const children = visibleAslConfigSubTabs.filter(
                                  (c) => c.nestedUnder === sub.id
                                );
                                const isSubActive =
                                  activeTab === 'asl-config' && aslConfigSubTab === sub.id;
                                return (
                                  <div key={sub.id} className="space-y-0.5">
                                    <button
                                      type="button"
                                      tabIndex={isExpanded ? 0 : -1}
                                      onClick={() => {
                                        setActiveTab('asl-config');
                                        setAslConfigSubTab(sub.id);
                                        setMobileNavOpen(false);
                                      }}
                                      className={`flex w-full items-center gap-2 rounded px-2.5 py-1.5 text-left text-xs cursor-pointer ${
                                        isSubActive
                                          ? 'bg-[#17202D] text-[#38BDF8] font-medium'
                                          : 'text-[#94A3B8] hover:text-[#EEF2F6]'
                                      }`}
                                    >
                                      <SubIcon className="h-3.5 w-3.5 shrink-0" />
                                      <span className="truncate">{sub.label}</span>
                                    </button>
                                    {children.length > 0 && (
                                      <div className="ml-3.5 border-l border-[#222B38] pl-2.5 space-y-0.5">
                                        {children.map((child) => {
                                          const ChildIcon = child.icon;
                                          const isChildActive =
                                            activeTab === 'asl-config' && aslConfigSubTab === child.id;
                                          return (
                                            <button
                                              key={child.id}
                                              type="button"
                                              tabIndex={isExpanded ? 0 : -1}
                                              onClick={() => {
                                                setActiveTab('asl-config');
                                                setAslConfigSubTab(child.id);
                                                setMobileNavOpen(false);
                                              }}
                                              className={`flex w-full items-center gap-2 rounded px-2 py-1 text-left text-[11px] cursor-pointer ${
                                                isChildActive
                                                  ? 'bg-[#17202D] text-[#38BDF8] font-medium'
                                                  : 'text-[#94A3B8] hover:text-[#EEF2F6]'
                                              }`}
                                            >
                                              <ChildIcon className="h-3 w-3 shrink-0" />
                                              <span className="truncate">{child.label}</span>
                                            </button>
                                          );
                                        })}
                                      </div>
                                    )}
                                  </div>
                                );
                              })}
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </nav>
            <div className="border-t border-[#222B38] px-3 py-3 space-y-1">
              {isAdmin && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setActiveTab('advanced');
                      setAdvancedSubTab('modules');
                      setMobileNavOpen(false);
                    }}
                    className={`flex w-full items-center gap-3 rounded-md px-3 py-2 text-xs font-medium cursor-pointer ${
                      activeTab === 'advanced' && advancedSubTab === 'modules'
                        ? 'bg-[#17202D] text-[#EEF2F6]'
                        : 'text-[#94A3B8] hover:bg-[#131922] hover:text-[#EEF2F6]'
                    }`}
                  >
                    <Layers className="h-4 w-4 text-[#64748B]" />
                    <span>Modules &amp; Portal</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setActiveTab('advanced');
                      setAdvancedSubTab('users');
                      setMobileNavOpen(false);
                    }}
                    className={`flex w-full items-center gap-3 rounded-md px-3 py-2 text-xs font-medium cursor-pointer ${
                      activeTab === 'advanced' && advancedSubTab === 'users'
                        ? 'bg-[#17202D] text-[#EEF2F6]'
                        : 'text-[#94A3B8] hover:bg-[#131922] hover:text-[#EEF2F6]'
                    }`}
                  >
                    <Users className="h-4 w-4 text-[#64748B]" />
                    <span>Users &amp; Roles</span>
                  </button>
                  {activeModules.backupRestore && (
                    <button
                      type="button"
                      onClick={() => {
                        setActiveTab('advanced');
                        setAdvancedSubTab('backup-restore');
                        setMobileNavOpen(false);
                      }}
                      className={`flex w-full items-center gap-3 rounded-md px-3 py-2 text-xs font-medium cursor-pointer ${
                        activeTab === 'advanced' && advancedSubTab === 'backup-restore'
                          ? 'bg-[#17202D] text-[#EEF2F6]'
                          : 'text-[#94A3B8] hover:bg-[#131922] hover:text-[#EEF2F6]'
                      }`}
                    >
                      <Archive className="h-4 w-4 text-[#64748B]" />
                      <span>Backup &amp; Restore</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setActiveTab('advanced');
                      setAdvancedSubTab('services');
                      setGithubCheckTrigger((n) => n + 1);
                      setMobileNavOpen(false);
                    }}
                    className="flex w-full items-center gap-3 rounded-md px-3 py-2 text-xs font-medium text-[#94A3B8] hover:bg-[#131922] hover:text-[#EEF2F6] cursor-pointer"
                  >
                    <GitBranch className="h-4 w-4 text-[#38BDF8]" />
                    <span>GitHub Updates</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setActiveTab('advanced');
                      if (
                        advancedSubTab === 'modules' ||
                        advancedSubTab === 'users' ||
                        advancedSubTab === 'backup-restore'
                      ) {
                        setAdvancedSubTab('station-id');
                      }
                      setMobileNavOpen(false);
                    }}
                    className={`flex w-full items-center gap-3 rounded-md px-3 py-2.5 text-sm font-medium cursor-pointer ${
                      activeTab === 'advanced' &&
                      advancedSubTab !== 'modules' &&
                      advancedSubTab !== 'users' &&
                      advancedSubTab !== 'backup-restore'
                        ? 'bg-[#17202D] text-[#EEF2F6]'
                        : 'text-[#94A3B8] hover:text-[#EEF2F6]'
                    }`}
                  >
                    <Settings
                      className={`h-4 w-4 ${
                        activeTab === 'advanced' &&
                        advancedSubTab !== 'modules' &&
                        advancedSubTab !== 'users' &&
                        advancedSubTab !== 'backup-restore'
                          ? 'text-[#38BDF8]'
                          : 'text-[#64748B]'
                      }`}
                    />
                    <span>Advanced Settings</span>
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={() => void handleLogout()}
                className="flex w-full items-center gap-3 rounded-md px-3 py-2 text-xs font-medium text-[#94A3B8] hover:bg-[#131922] hover:text-[#EEF2F6] cursor-pointer"
              >
                <LogOut className="h-4 w-4 text-[#64748B]" />
                <span>Sign Out</span>
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* Main Content Column */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Floating Sticky Top Header (Breadcrumb on left + Clock, Status & Primary Action on right) */}
        <header
          className={`sticky top-0 z-50 flex h-14 shrink-0 items-center justify-between gap-8 border-b px-6 backdrop-blur-md transition-[background-color,border-color,box-shadow] duration-200 ${
            isHeaderScrolled
              ? 'border-[#2B3749] bg-[#0B0F14]/85 shadow-[0_6px_20px_-4px_rgba(0,0,0,0.55)]'
              : 'border-[#222B38] bg-[#0B0F14]/95 shadow-none'
          }`}
        >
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
                <span className="font-mono font-semibold text-[#94A3B8] whitespace-nowrap">
                  {isAnnouncementManager
                    ? authStatus.username || 'Announcement Manager'
                    : snapshot?.station.callsign || 'Station'}
                </span>
                <span className="text-[#475569]">/</span>
                {isAdmin && activeTab === 'advanced' ? (
                  <>
                    <span className="text-[#94A3B8] whitespace-nowrap">Advanced Settings</span>
                    <span className="text-[#475569]">/</span>
                    <h1 className="font-semibold text-[#EEF2F6] truncate">
                      {currentAdvancedSub.breadcrumb}
                    </h1>
                  </>
                ) : isAdmin && activeTab === 'asl-config' ? (
                  <>
                    <span className="text-[#94A3B8] whitespace-nowrap">ASL Configuration</span>
                    <span className="text-[#475569]">/</span>
                    <h1 className="font-semibold text-[#EEF2F6] truncate">
                      {currentAslSub.breadcrumb}
                    </h1>
                  </>
                ) : isAdmin && activeTab === 'reflectors' ? (
                  <>
                    <span className="text-[#94A3B8] whitespace-nowrap">Reflectors</span>
                    {reflectorsSubView === 'dashboard' ? (
                      <>
                        <span className="text-[#475569]">/</span>
                        <h1 className="font-semibold text-[#EEF2F6] truncate">Dashboard</h1>
                      </>
                    ) : (
                      activeReflector && (
                        <>
                          <span className="text-[#475569]">/</span>
                          <h1 className="font-semibold text-[#EEF2F6] truncate">
                            {activeReflector.label} ({activeReflector.type} · UDP {activeReflector.port})
                          </h1>
                        </>
                      )
                    )}
                  </>
                ) : (
                  <h1 className="font-semibold text-[#EEF2F6] truncate">
                    {isAnnouncementManager
                      ? 'Announcement Manager (AllStarLink 3)'
                      : currentPrimaryNav.breadcrumb}
                  </h1>
                )}
              </div>
            </div>

            <div className="flex items-center gap-3 shrink-0">
              {notice && (
                <span className="hidden md:inline text-xs font-mono text-[#38BDF8] whitespace-nowrap">
                  {notice}
                </span>
              )}
              <HeaderClock
                station={snapshot?.station}
                hostSystemTimezone={snapshot?.host.systemTimezone}
                onClick={
                  isAdmin
                    ? () => {
                        setActiveTab('advanced');
                        setAdvancedSubTab('station-id');
                      }
                    : undefined
                }
              />
              {isAdmin &&
                !(authStatus.demoMode || snapshot?.host.demoMode) &&
                snapshot?.demoServer?.enabled &&
                (() => {
                  const cfg = snapshot.demoServer;
                  let demoHref: string | null = null;
                  if (cfg.domain && /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(cfg.domain.trim())) {
                    demoHref = `https://${cfg.domain.trim().toLowerCase()}`;
                  } else if (
                    Number.isInteger(cfg.port) &&
                    cfg.port >= 1024 &&
                    cfg.port <= 65535
                  ) {
                    const host =
                      cfg.bindHost === '127.0.0.1'
                        ? '127.0.0.1'
                        : typeof window !== 'undefined' && window.location.hostname
                        ? window.location.hostname
                        : snapshot.host.localIp || '127.0.0.1';
                    demoHref = `http://${host}:${cfg.port}`;
                  }
                  if (!demoHref) return null;
                  return (
                    <a
                      href={demoHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      title={`Open Live Demo Server (${demoHref})`}
                      className="hidden sm:inline-flex items-center gap-1.5 rounded-md border border-[#F59E0B]/40 bg-[#1F170A] px-3 py-2 text-xs font-medium text-[#FCD34D] hover:border-[#F59E0B] hover:bg-[#2A1F0D] whitespace-nowrap shrink-0 transition-colors"
                    >
                      <ExternalLink className="h-3.5 w-3.5 text-[#F59E0B]" />
                      <span>Live Demo</span>
                    </a>
                  );
                })()}
              {isAdmin && activeModules.landingPage && snapshot?.landingPage.enabled && (
                <button
                  type="button"
                  onClick={() => {
                    void fetchPublicLanding().then(() => setPreviewPublicLanding(true));
                  }}
                  title="Preview your public live dashboard and editable station info page"
                  className="hidden sm:inline-flex items-center gap-1.5 rounded-md border border-[#222B38] bg-[#11161D] px-3 py-2 text-xs font-medium text-[#CBD5E1] hover:border-[#38BDF8] hover:text-[#EEF2F6] whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Eye className="h-3.5 w-3.5 text-[#38BDF8]" />
                  <span>Public Dashboard</span>
                </button>
              )}
              {isAdmin && (authStatus.demoMode || snapshot?.host.demoMode) ? (
                <div className="inline-flex items-center gap-2 rounded-md border border-[#F59E0B]/40 bg-[#1F170A] px-3 py-1.5 text-xs font-medium text-[#FCD34D] whitespace-nowrap shrink-0">
                  <Shield className="h-3.5 w-3.5 text-[#F59E0B]" />
                  <span>Read-Only Demo</span>
                </div>
              ) : isAdmin ? (
                <button
                  type="button"
                  disabled={deployingConfigs || !snapshot}
                  onClick={handleDeployConfigs}
                  className="inline-flex items-center gap-2 rounded-md bg-[#0284C7] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#0369A1] disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${deployingConfigs ? 'animate-spin' : ''}`} />
                  <span>{deployingConfigs ? 'Saving...' : 'Save & Reload Configs'}</span>
                </button>
              ) : null}
              {isAnnouncementManager && (
                <button
                  type="button"
                  onClick={() => void handleLogout()}
                  className="inline-flex items-center gap-1.5 rounded-md border border-[#222B38] bg-[#11161D] px-3 py-1.5 text-xs font-medium text-[#CBD5E1] hover:border-[#38BDF8] hover:text-[#EEF2F6] cursor-pointer"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  <span>Sign Out</span>
                </button>
              )}
            </div>
        </header>

        {/* Demo Banner & Live System Health Bar */}
        <div className="shrink-0 border-b border-[#222B38] bg-[#0B0F14]">
          {(authStatus.demoMode || snapshot?.host.demoMode) && (
            <div className="flex items-center justify-between gap-3 border-b border-[#F59E0B]/30 bg-[#1F170A] px-6 py-2 text-xs text-[#FCD34D]">
              <div className="flex items-center gap-2 min-w-0">
                <Shield className="h-3.5 w-3.5 shrink-0 text-[#F59E0B]" />
                <span className="truncate">
                  <strong>Live Demo Mode (Read-Only Sandbox):</strong> AllStarLink node connections,
                  Digital Talkgroup/Reflector tuning, live TX/PTT, File Manager, Backups, and server
                  changes are disabled.
                </span>
              </div>
            </div>
          )}
          <SystemHealthBar />
        </div>

        {/* Main Viewport */}
        <main className="flex-1 overflow-y-auto px-6 py-6">
          <div className="mx-auto max-w-[1280px]">
            {activeTab === 'weather-alerts' && canAccessWeatherAlerts ? (
              <WeatherAlertsView onNotice={showNotice} />
            ) : isAnnouncementManager || activeTab === 'announcements' ? (
              <AnnouncementsView
                username={authStatus.username}
                role={userRole ?? 'announcement_manager'}
                ttsEnabled={isAnnouncementManager ? true : activeModules.ttsAnnouncements}
                syncEnabled={isAnnouncementManager ? true : activeModules.masterRemoteSync}
                onOpenNodeSync={
                  !isAnnouncementManager && activeModules.masterRemoteSync
                    ? () => {
                        setRemoteControlSubTab('sync');
                        setActiveTab('remote-control');
                      }
                    : undefined
                }
                onNotice={showNotice}
              />
            ) : loading ? (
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
                {activeTab === 'weather-alerts' && (
                  <WeatherAlertsView onNotice={showNotice} />
                )}

                {activeTab === 'pbx' && (
                  <PbxView
                    onNotice={showNotice}
                    onOpenUfwFirewall={() => {
                      setActiveTab('advanced');
                      setAdvancedSubTab('ufw-firewall');
                    }}
                  />
                )}

                {activeTab === 'usrp-client' && (
                  <UsrpClientView
                    station={snapshot.station}
                    allstar={snapshot.allstar}
                    webPyuc={snapshot.webPyuc}
                    streams={streams}
                    heard={snapshot.heard}
                    isLiveHost={snapshot.host.mode === 'live-debian'}
                    tls={snapshot.host.tls}
                    onWebPyucUpdated={(updated) => {
                      setSnapshot((prev) =>
                        prev ? { ...prev, webPyuc: updated } : prev
                      );
                    }}
                    onNotice={showNotice}
                    onOpenHttpsSettings={() => {
                      setActiveTab('advanced');
                      setAdvancedSubTab('installer');
                    }}
                    onOpenServices={() => {
                      setActiveTab('advanced');
                      setAdvancedSubTab('services');
                    }}
                    onOpenAslConfig={() => {
                      setActiveTab('asl-config');
                    }}
                    onRefreshSnapshot={fetchSnapshot}
                  />
                )}

                {activeTab === 'monitor' && (
                  <AudioMonitorView
                    bridges={snapshot.bridges}
                    streams={streams}
                    heard={snapshot.heard}
                    qx18b={snapshot.qx18b ?? DEFAULT_QX18B_CONFIG}
                    isLiveHost={snapshot.host.mode === 'live-debian'}
                    tls={snapshot.host.tls}
                    selectedBridgeId={selectedBridgeId}
                    viewMode={monitorViewMode}
                    onSelectBridge={setSelectedBridgeId}
                    onChangeViewMode={setMonitorViewMode}
                    onUpdateBridge={handleUpdateBridge}
                    onOpenHttpsSettings={() => {
                      setActiveTab('advanced');
                      setAdvancedSubTab('installer');
                    }}
                  />
                )}

                {(activeTab === 'analog-reflector' || analogReflectorEnabled) && (
                  <div className={activeTab === 'analog-reflector' ? 'block' : 'hidden'}>
                    <AnalogReflectorMonitorView
                      config={snapshot.analogReflector}
                      station={snapshot.station}
                      allstar={snapshot.allstar}
                      bridges={snapshot.bridges}
                      streams={streams}
                      heard={snapshot.heard}
                      qx18b={snapshot.qx18b ?? DEFAULT_QX18B_CONFIG}
                      isLiveHost={snapshot.host.mode === 'live-debian'}
                      tls={snapshot.host.tls}
                      enabled={analogReflectorEnabled}
                      togglingEnabled={analogReflectorToggling}
                      isTabVisible={activeTab === 'analog-reflector'}
                      inactivityRemainingSec={arInactivityRemainingSec}
                      onToggleEnabled={handleToggleAnalogReflector}
                      onUserActivity={resetAnalogReflectorInactivityTimer}
                      onUpdateBridge={handleUpdateBridge}
                      onTuned={(updated, message) => {
                        setSnapshot((prev) =>
                          prev ? { ...prev, analogReflector: updated } : prev
                        );
                        showNotice(message);
                        void fetchSnapshot();
                      }}
                      onOpenAslConfig={() => {
                        setActiveTab('asl-config');
                      }}
                      onOpenHttpsSettings={() => {
                        setActiveTab('advanced');
                        setAdvancedSubTab('installer');
                      }}
                      onOpenReflectorConfig={() => {
                        setActiveTab('advanced');
                        setAdvancedSubTab('analog-reflector');
                      }}
                    />
                  </div>
                )}

                {activeTab === 'analog-bridge' && (
                  <AnalogBridgeView
                    station={snapshot.station}
                    bridges={snapshot.bridges}
                    allstar={snapshot.allstar}
                    selectedBridgeId={selectedBridgeId}
                    localAslEnabled={snapshot.installer.installLocalAllStarLink}
                    analogReflectorInstalled={isAnalogReflectorInstalled}
                    onSelectBridge={setSelectedBridgeId}
                    onAddBridge={handleAddBridge}
                    onUpdateBridge={handleUpdateBridge}
                    onDeleteBridge={handleDeleteBridge}
                    onStopDisabledInstances={handleStopDisabledInstances}
                    onDeployConfigs={handleDeployConfigs}
                    onCrossModeCreated={(firstBridgeId, message) => {
                      if (firstBridgeId) {
                        setSelectedBridgeId(firstBridgeId);
                      }
                      void fetchSnapshot();
                      showNotice(message);
                    }}
                    onNavigateToAddAslNode={() => {
                      setActiveTab('asl-config');
                      setAslConfigSubTab('nodes');
                      setAddAslNodeTrigger((n) => n + 1);
                    }}
                  />
                )}

                {activeTab === 'reflectors' &&
                  (reflectorsSubView === 'dashboard' ? (
                    <ReflectorsDashboardView
                      host={snapshot.host}
                      reflectors={configuredReflectors}
                      services={snapshot.services}
                      dvReflectorsInstalled={isDvReflectorsInstalled}
                      onSelectReflector={(id) => {
                        setSelectedReflectorId(id);
                        setReflectorsSubView('detail');
                      }}
                      onCreateNewReflector={() => {
                        setReflectorsSubView('detail');
                        setCreateReflectorTrigger((n) => n + 1);
                      }}
                      onServiceAction={handleServiceAction}
                      onOpenInstaller={() => {
                        setActiveTab('advanced');
                        setAdvancedSubTab('installer');
                      }}
                    />
                  ) : (
                    <ReflectorsView
                      host={snapshot.host}
                      reflectors={configuredReflectors}
                      services={snapshot.services}
                      selectedReflectorId={selectedReflectorId}
                      dvReflectorsInstalled={isDvReflectorsInstalled}
                      openCreateTrigger={createReflectorTrigger}
                      onSelectReflector={setSelectedReflectorId}
                      onCreateReflector={handleCreateReflector}
                      onUpdateReflector={handleUpdateReflector}
                      onDeleteReflector={handleDeleteReflector}
                      onDeployReflector={handleDeployReflector}
                      onServiceAction={handleServiceAction}
                      onOpenInstaller={() => {
                        setActiveTab('advanced');
                        setAdvancedSubTab('installer');
                      }}
                    />
                  ))}

                {activeTab === 'asl-config' && (
                  <div className="space-y-6">
                    {/* ASL Configuration Sub-Tab Strip */}
                    <div
                      role="tablist"
                      aria-label="ASL Configuration Sections"
                      className="flex flex-wrap items-center gap-1 border-b border-[#222B38]"
                    >
                      {visibleAslConfigSubTabs
                        .filter((sub) => !sub.nestedUnder)
                        .map((sub) => {
                          const Icon = sub.icon;
                          const isActive = sub.id === aslConfigSubTab;
                          return (
                            <button
                              key={sub.id}
                              type="button"
                              role="tab"
                              aria-selected={isActive}
                              onClick={() => setAslConfigSubTab(sub.id)}
                              className={`inline-flex items-center gap-2 border-b-2 px-4 py-2.5 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer -mb-px ${
                                isActive
                                  ? 'border-[#38BDF8] bg-[#11161D] text-[#EEF2F6]'
                                  : 'border-transparent text-[#94A3B8] hover:border-[#334155] hover:text-[#EEF2F6]'
                              }`}
                            >
                              <Icon
                                className={`h-3.5 w-3.5 shrink-0 ${
                                  isActive ? 'text-[#38BDF8]' : 'text-[#64748B]'
                                }`}
                              />
                              <span>{sub.label}</span>
                            </button>
                          );
                        })}
                    </div>

                    {(aslConfigSubTab === 'nodes' ||
                      aslConfigSubTab === 'echolink' ||
                      aslConfigSubTab === 'remote-lan') && (
                      <AslConfigView
                        station={snapshot.station}
                        bridges={snapshot.bridges}
                        allstar={snapshot.allstar}
                        activeSection={aslConfigSubTab}
                        autoAddNodeTrigger={addAslNodeTrigger}
                        onSaveAllStar={handleSaveAllStar}
                        onDeployAllStar={handleDeployAllStar}
                        onImportComplete={() => void fetchSnapshot()}
                      />
                    )}

                    {aslConfigSubTab === 'sa818' && (
                      <Sa818View
                        host={snapshot.host}
                        allstar={snapshot.allstar}
                        radios={snapshot.sa818Radios ?? []}
                        onAddRadio={handleAddSa818Radio}
                        onUpdateRadio={handleUpdateSa818Radio}
                        onDeleteRadio={handleDeleteSa818Radio}
                        onSyncRadios={handleSyncSa818Radios}
                      />
                    )}

                    {aslConfigSubTab === 'qx18b' && isQx18bInstalled && (
                      <Qx18bView
                        station={snapshot.station}
                        allstar={snapshot.allstar}
                        bridges={snapshot.bridges}
                        qx18b={snapshot.qx18b ?? DEFAULT_QX18B_CONFIG}
                        services={snapshot.services}
                        isLiveHost={snapshot.host.mode === 'live-debian'}
                        onSave={handleSaveQx18b}
                        onDeploy={handleDeployQx18b}
                        onServiceAction={handleServiceAction}
                      />
                    )}
                  </div>
                )}

                {activeTab === 'asl-connections' && (
                  <AslConnectionsView
                    allstar={snapshot.allstar}
                    bridges={snapshot.bridges}
                    isLiveHost={snapshot.host.mode === 'live-debian'}
                    syncEnabled={activeModules.masterRemoteSync}
                    onAllStarUpdated={(nextAllstar) =>
                      setSnapshot((prev) => (prev ? { ...prev, allstar: nextAllstar } : prev))
                    }
                    onNotify={(msg) => showNotice(msg)}
                  />
                )}

                {activeTab === 'remote-control' && (
                  <RemoteControlView
                    remoteControlEnabled={activeModules.remoteControl !== false}
                    syncEnabled={activeModules.masterRemoteSync}
                    initialSubTab={remoteControlSubTab}
                    onSubTabChange={setRemoteControlSubTab}
                    onNotice={showNotice}
                  />
                )}

                {activeTab === 'landing-page' && (
                  <ModulesPortalView
                    modules={activeModules}
                    sslProxy={snapshot.sslProxy}
                    landingPage={snapshot.landingPage}
                    station={snapshot.station}
                    bridges={snapshot.bridges}
                    initialSubTab="landing"
                    standaloneLandingOnly
                    onModulesSaved={(nextModules: EnabledModulesConfig) => {
                      setSnapshot((prev) =>
                        prev ? { ...prev, modules: nextModules } : prev
                      );
                      void fetchPublicLanding();
                    }}
                    onSslSaved={(nextSsl: SslProxyConfig) => {
                      setSnapshot((prev) =>
                        prev ? { ...prev, sslProxy: nextSsl } : prev
                      );
                    }}
                    onLandingSaved={(
                      nextLanding: LandingPageConfig,
                      nextModules: EnabledModulesConfig
                    ) => {
                      setSnapshot((prev) =>
                        prev
                          ? { ...prev, landingPage: nextLanding, modules: nextModules }
                          : prev
                      );
                      void fetchPublicLanding();
                    }}
                    onPreviewPublicPage={() => {
                      void fetchPublicLanding().then(() => setPreviewPublicLanding(true));
                    }}
                    onNotice={showNotice}
                  />
                )}

                {activeTab === 'advanced' && (
                  <div className="space-y-6">
                    {/* Advanced Settings Sub-Tab Strip */}
                    <div
                      role="tablist"
                      aria-label="Advanced Settings Sections"
                      className="flex flex-wrap items-center gap-1 border-b border-[#222B38]"
                    >
                      {visibleAdvancedSubTabs.map((sub) => {
                        const Icon = sub.icon;
                        const isActive = sub.id === advancedSubTab;
                        const disabled = isAdvancedSubTabDisabled(sub.id);
                        return (
                          <button
                            key={sub.id}
                            type="button"
                            role="tab"
                            aria-selected={isActive}
                            disabled={disabled}
                            title={
                              disabled
                                ? `${sub.label} is not installed. Install it from Systems Installer.`
                                : undefined
                            }
                            onClick={() => {
                              if (!disabled) setAdvancedSubTab(sub.id);
                            }}
                            className={`inline-flex items-center gap-2 border-b-2 px-4 py-2.5 text-xs font-medium transition-colors whitespace-nowrap -mb-px ${
                              disabled
                                ? 'border-transparent text-[#475569] opacity-50 cursor-not-allowed'
                                : isActive
                                ? 'border-[#38BDF8] bg-[#11161D] text-[#EEF2F6] cursor-pointer'
                                : 'border-transparent text-[#94A3B8] hover:border-[#334155] hover:text-[#EEF2F6] cursor-pointer'
                            }`}
                          >
                            <Icon
                              className={`h-3.5 w-3.5 shrink-0 ${
                                disabled
                                  ? 'text-[#475569]'
                                  : isActive
                                  ? 'text-[#38BDF8]'
                                  : 'text-[#64748B]'
                              }`}
                            />
                            <span>{sub.label}</span>
                            {disabled && (
                              <span className="font-mono text-[10px] text-[#64748B]">
                                (Not installed)
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>

                    {advancedSubTab === 'modules' && (
                      <ModulesPortalView
                        modules={activeModules}
                        sslProxy={snapshot.sslProxy}
                        landingPage={snapshot.landingPage}
                        station={snapshot.station}
                        bridges={snapshot.bridges}
                        onModulesSaved={(nextModules: EnabledModulesConfig) => {
                          setSnapshot((prev) =>
                            prev ? { ...prev, modules: nextModules } : prev
                          );
                          void fetchPublicLanding();
                        }}
                        onSslSaved={(nextSsl: SslProxyConfig) => {
                          setSnapshot((prev) =>
                            prev ? { ...prev, sslProxy: nextSsl } : prev
                          );
                        }}
                        onLandingSaved={(
                          nextLanding: LandingPageConfig,
                          nextModules: EnabledModulesConfig
                        ) => {
                          setSnapshot((prev) =>
                            prev
                              ? { ...prev, landingPage: nextLanding, modules: nextModules }
                              : prev
                          );
                          void fetchPublicLanding();
                        }}
                        onDemoServerChanged={(nextDemo: DemoServerConfig) => {
                          setSnapshot((prev) =>
                            prev ? { ...prev, demoServer: nextDemo } : prev
                          );
                          void fetchPublicLanding();
                        }}
                        onPreviewPublicPage={() => {
                          void fetchPublicLanding().then(() => setPreviewPublicLanding(true));
                        }}
                        onNotice={showNotice}
                      />
                    )}

                    {advancedSubTab === 'station-id' && (
                      <StationIdView
                        station={snapshot.station}
                        hostSystemTimezone={snapshot.host.systemTimezone}
                        onSaveStation={handleSaveStation}
                      />
                    )}

                    {advancedSubTab === 'users' && (
                      <UsersRolesView
                        currentUsername={authStatus.username}
                        onNotice={showNotice}
                      />
                    )}

                    {advancedSubTab === 'backup-restore' && activeModules.backupRestore && (
                      <BackupRestoreView
                        host={snapshot.host}
                        onRefreshSnapshot={fetchSnapshot}
                        onNotice={showNotice}
                      />
                    )}

                    {advancedSubTab === 'analog-reflector' && (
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

                    {advancedSubTab === 'services' && (
                      <ServicesLogsView
                        host={snapshot.host}
                        services={snapshot.services}
                        bridges={snapshot.bridges}
                        webPyuc={snapshot.webPyuc}
                        logs={snapshot.logs}
                        githubCheckTrigger={githubCheckTrigger}
                        onServiceAction={handleServiceAction}
                        onRefreshSnapshot={fetchSnapshot}
                        onNotice={showNotice}
                      />
                    )}

                    {advancedSubTab === 'network' && (
                      <NetworkConfigView
                        onNotice={showNotice}
                        onRefreshSnapshot={fetchSnapshot}
                      />
                    )}

                    {advancedSubTab === 'ufw-firewall' && (
                      <UfwFirewallView onNotice={showNotice} />
                    )}

                    {advancedSubTab === 'config-files' && (
                      <ConfigFilesView
                        station={snapshot.station}
                        bridges={snapshot.bridges}
                        allstar={snapshot.allstar}
                        analogReflector={snapshot.analogReflector}
                        qx18b={snapshot.qx18b ?? DEFAULT_QX18B_CONFIG}
                        installer={snapshot.installer}
                        selectedBridgeId={selectedBridgeId}
                        onSelectBridge={setSelectedBridgeId}
                      />
                    )}

                    {advancedSubTab === 'private-hosts' && (
                      <PrivateHostsView onNotice={showNotice} />
                    )}

                    {advancedSubTab === 'file-manager' && (
                      <FileManagerView onNotice={showNotice} />
                    )}

                    {advancedSubTab === 'installer' && (
                      <InstallerView
                        host={snapshot.host}
                        station={snapshot.station}
                        bridges={snapshot.bridges}
                        options={snapshot.installer}
                        analogReflectorEnableAtBoot={Boolean(snapshot.analogReflector.enableAtBoot)}
                        analogReflector={snapshot.analogReflector}
                        onUpdateOptions={handleUpdateInstaller}
                        onDeployConfigs={handleDeployConfigs}
                        onRefreshSnapshot={fetchSnapshot}
                      />
                    )}
                  </div>
                )}
              </>
            )}
          </div>
        </main>
      </div>
    </div>
  );
}
