import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Archive,
  Ban,
  Check,
  Clock,
  CloudLightning,
  Copy,
  Eye,
  FileText,
  Globe,
  Headphones,
  Layers,
  Lock,
  Megaphone,
  Network,
  Phone,
  Play,
  Plus,
  Radio,
  RefreshCw,
  RotateCw,
  Save,
  Server,
  ShieldCheck,
  Square,
  Terminal,
  Trash2,
  Users,
  UserX,
  Waves,
} from 'lucide-react';
import type {
  BridgeConfig,
  DemoServerApplyResult,
  DemoServerConfig,
  DemoServerStatusResponse,
  EnabledModulesConfig,
  HostModulesDetection,
  LandingInfoBlock,
  LandingLinkEntry,
  LandingNetEntry,
  LandingPageConfig,
  LandingRepeaterEntry,
  PublicAudioAdminResponse,
  SslCaddyApplyResult,
  SslProxyConfig,
  StationIdentity,
} from '../types/dvswitch';
import { authFetch } from '../lib/auth';

type ModulesSubTab = 'modules' | 'ssl' | 'landing' | 'demo';

interface ModulesPortalViewProps {
  modules: EnabledModulesConfig;
  sslProxy: SslProxyConfig;
  landingPage: LandingPageConfig;
  station: StationIdentity;
  bridges?: BridgeConfig[];
  initialSubTab?: ModulesSubTab;
  standaloneLandingOnly?: boolean;
  onModulesSaved: (modules: EnabledModulesConfig) => void;
  onSslSaved: (sslProxy: SslProxyConfig) => void;
  onLandingSaved: (landingPage: LandingPageConfig, modules: EnabledModulesConfig) => void;
  onDemoServerChanged?: (demoServer: DemoServerConfig) => void;
  onPreviewPublicPage: () => void;
  onNotice?: (message: string) => void;
}

interface ModulesStatusResponse {
  modules: EnabledModulesConfig;
  sslProxy: SslProxyConfig;
  landingPage: LandingPageConfig;
  detection: HostModulesDetection;
  caddyfilePreview: string;
  recommendedUrl: string;
}

function makeId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

export function ModulesPortalView({
  modules,
  sslProxy,
  landingPage,
  station,
  bridges = [],
  initialSubTab = 'modules',
  standaloneLandingOnly = false,
  onModulesSaved,
  onSslSaved,
  onLandingSaved,
  onDemoServerChanged,
  onPreviewPublicPage,
  onNotice,
}: ModulesPortalViewProps) {
  const [subTab, setSubTab] = useState<ModulesSubTab>(
    standaloneLandingOnly ? 'landing' : initialSubTab
  );

  useEffect(() => {
    setSubTab(standaloneLandingOnly ? 'landing' : initialSubTab);
  }, [initialSubTab, standaloneLandingOnly]);

  // Module Picker state
  const [draftModules, setDraftModules] = useState<EnabledModulesConfig>(modules);
  const [savingModules, setSavingModules] = useState(false);

  // Host detection & Caddy SSL state
  const [detection, setDetection] = useState<HostModulesDetection | null>(null);
  const [loadingStatus, setLoadingStatus] = useState(false);
  const [draftSsl, setDraftSsl] = useState<SslProxyConfig>(sslProxy);
  const [caddyfilePreview, setCaddyfilePreview] = useState('');
  const [recommendedUrl, setRecommendedUrl] = useState('');
  const [savingSsl, setSavingSsl] = useState(false);
  const [applyingSsl, setApplyingSsl] = useState(false);
  const [sslApplyResult, setSslApplyResult] = useState<SslCaddyApplyResult | null>(null);
  const [copiedCaddyfile, setCopiedCaddyfile] = useState(false);

  // Landing Page state
  const [draftLanding, setDraftLanding] = useState<LandingPageConfig>(landingPage);
  const [savingLanding, setSavingLanding] = useState(false);

  // Admin Public Audio Monitor Moderation (Active Listeners with IPs, 5-day log, Blocklist)
  const [publicAudioAdmin, setPublicAudioAdmin] = useState<PublicAudioAdminResponse | null>(null);
  const [loadingPublicAudioAdmin, setLoadingPublicAudioAdmin] = useState(false);
  const [blockType, setBlockType] = useState<'ip' | 'callsign'>('ip');
  const [blockValue, setBlockValue] = useState('');
  const [blockReason, setBlockReason] = useState('');
  const [blockSubmitting, setBlockSubmitting] = useState(false);
  const [publicAudioAdminError, setPublicAudioAdminError] = useState<string | null>(null);

  // Side-by-Side Live Demo Server (Module 1.c) state
  const [demoStatus, setDemoStatus] = useState<DemoServerStatusResponse | null>(null);
  const [draftDemo, setDraftDemo] = useState<DemoServerConfig>({
    enabled: false,
    port: 8085,
    bindHost: '0.0.0.0',
    domain: '',
    runAsUser: 'www-data',
    openFirewallPort: false,
    lastAppliedAt: null,
    lastError: null,
  });
  const [loadingDemoStatus, setLoadingDemoStatus] = useState(false);
  const [savingDemo, setSavingDemo] = useState(false);
  const [applyingDemo, setApplyingDemo] = useState(false);
  const [demoServiceBusy, setDemoServiceBusy] = useState<string | null>(null);
  const [demoApplyResult, setDemoApplyResult] = useState<DemoServerApplyResult | null>(null);
  const [copiedDemoKey, setCopiedDemoKey] = useState<'url' | 'unit' | 'caddy' | 'cmds' | null>(null);

  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  const lastModulesJsonRef = useRef<string>(JSON.stringify(modules));
  const lastSslJsonRef = useRef<string>(JSON.stringify(sslProxy));
  const lastLandingJsonRef = useRef<string>(JSON.stringify(landingPage));

  useEffect(() => {
    const serialized = JSON.stringify(modules);
    if (serialized !== lastModulesJsonRef.current) {
      lastModulesJsonRef.current = serialized;
      setDraftModules(modules);
    }
  }, [modules]);

  useEffect(() => {
    const serialized = JSON.stringify(sslProxy);
    if (serialized !== lastSslJsonRef.current) {
      lastSslJsonRef.current = serialized;
      setDraftSsl(sslProxy);
    }
  }, [sslProxy]);

  useEffect(() => {
    const serialized = JSON.stringify(landingPage);
    if (serialized !== lastLandingJsonRef.current) {
      lastLandingJsonRef.current = serialized;
      setDraftLanding(landingPage);
    }
  }, [landingPage]);

  const fetchPublicAudioAdmin = useCallback(async (quiet = false) => {
    if (!quiet) setLoadingPublicAudioAdmin(true);
    try {
      const res = await authFetch('/api/public-audio/admin');
      if (!res.ok) return;
      const data = (await res.json()) as PublicAudioAdminResponse;
      setPublicAudioAdmin(data);
    } catch {
      // Non-fatal
    } finally {
      if (!quiet) setLoadingPublicAudioAdmin(false);
    }
  }, []);

  useEffect(() => {
    if (subTab !== 'landing') return;
    void fetchPublicAudioAdmin(false);
    const timer = window.setInterval(() => {
      void fetchPublicAudioAdmin(true);
    }, 10000);
    return () => window.clearInterval(timer);
  }, [subTab, fetchPublicAudioAdmin]);

  const handleKickPublicListener = async (listenerId: string, name: string) => {
    setPublicAudioAdminError(null);
    try {
      const res = await authFetch(`/api/public-audio/disconnect/${encodeURIComponent(listenerId)}`, {
        method: 'POST',
      });
      const body = (await res.json().catch(() => ({}))) as {
        error?: string;
        data?: PublicAudioAdminResponse;
      };
      if (!res.ok) {
        setPublicAudioAdminError(body.error ?? 'Failed to disconnect listener.');
        return;
      }
      if (body.data) setPublicAudioAdmin(body.data);
      onNotice?.(`Disconnected public listener "${name}"`);
    } catch (err) {
      setPublicAudioAdminError((err as Error).message || 'Failed to disconnect listener.');
    }
  };

  const handleBlockPublicListener = async (
    type: 'ip' | 'callsign',
    value: string,
    reason = ''
  ) => {
    const trimmed = value.trim();
    if (!trimmed) {
      setPublicAudioAdminError(`Enter ${type === 'ip' ? 'an IP address' : 'a Callsign or Name'} to block.`);
      return;
    }
    setBlockSubmitting(true);
    setPublicAudioAdminError(null);
    try {
      const res = await authFetch('/api/public-audio/block', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type, value: trimmed, reason: reason.trim() }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        error?: string;
        data?: PublicAudioAdminResponse;
      };
      if (!res.ok) {
        setPublicAudioAdminError(body.error ?? 'Failed to add block rule.');
        return;
      }
      if (body.data) setPublicAudioAdmin(body.data);
      setBlockValue('');
      setBlockReason('');
      onNotice?.(`Blocked public audio ${type}: ${trimmed}`);
    } catch (err) {
      setPublicAudioAdminError((err as Error).message || 'Failed to add block rule.');
    } finally {
      setBlockSubmitting(false);
    }
  };

  const handleUnblockPublicListener = async (blockId: string, value: string) => {
    setPublicAudioAdminError(null);
    try {
      const res = await authFetch(`/api/public-audio/block/${encodeURIComponent(blockId)}`, {
        method: 'DELETE',
      });
      const body = (await res.json().catch(() => ({}))) as {
        error?: string;
        data?: PublicAudioAdminResponse;
      };
      if (!res.ok) {
        setPublicAudioAdminError(body.error ?? 'Failed to remove block rule.');
        return;
      }
      if (body.data) setPublicAudioAdmin(body.data);
      onNotice?.(`Unblocked "${value}"`);
    } catch (err) {
      setPublicAudioAdminError((err as Error).message || 'Failed to remove block rule.');
    }
  };

  const handleClearPublicAudioLogs = async () => {
    setPublicAudioAdminError(null);
    try {
      const res = await authFetch('/api/public-audio/logs', { method: 'DELETE' });
      const body = (await res.json().catch(() => ({}))) as {
        error?: string;
        data?: PublicAudioAdminResponse;
      };
      if (!res.ok) {
        setPublicAudioAdminError(body.error ?? 'Failed to clear listener history.');
        return;
      }
      if (body.data) setPublicAudioAdmin(body.data);
      onNotice?.('Cleared completed public audio listener logs');
    } catch (err) {
      setPublicAudioAdminError((err as Error).message || 'Failed to clear listener history.');
    }
  };

  const fetchDemoStatus = useCallback(async (syncDraft = false) => {
    setLoadingDemoStatus(true);
    try {
      const res = await authFetch('/api/demo-server/status');
      if (!res.ok) return;
      const data = (await res.json()) as DemoServerStatusResponse;
      setDemoStatus(data);
      if (syncDraft) {
        setDraftDemo(data.config);
      }
    } catch {
      // Non-fatal
    } finally {
      setLoadingDemoStatus(false);
    }
  }, []);

  const fetchStatus = useCallback(async () => {
    setLoadingStatus(true);
    setErrorBanner(null);
    try {
      const res = await authFetch('/api/modules/status');
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error ?? `HTTP ${res.status}`);
      }
      const data = (await res.json()) as ModulesStatusResponse;
      setDetection(data.detection);
      setCaddyfilePreview(data.caddyfilePreview);
      setRecommendedUrl(data.recommendedUrl);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Unable to probe host module status.');
    } finally {
      setLoadingStatus(false);
    }
  }, []);

  useEffect(() => {
    void fetchStatus();
    void fetchDemoStatus(true);
  }, [fetchStatus, fetchDemoStatus]);

  const handleSaveDemoDraft = async () => {
    setSavingDemo(true);
    setErrorBanner(null);
    try {
      const res = await authFetch('/api/demo-server/config', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(draftDemo),
      });
      const body = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        status?: DemoServerStatusResponse;
        error?: string;
      };
      if (!res.ok || !body.status) {
        throw new Error(body.error ?? `HTTP ${res.status}`);
      }
      setDemoStatus(body.status);
      setDraftDemo(body.status.config);
      onDemoServerChanged?.(body.status.config);
      onNotice?.('Live Demo Server settings saved.');
      void fetchStatus();
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to save Live Demo Server settings.');
    } finally {
      setSavingDemo(false);
    }
  };

  const handleApplyDemoServer = async (overrideEnabled?: boolean) => {
    const payload: DemoServerConfig =
      typeof overrideEnabled === 'boolean'
        ? { ...draftDemo, enabled: overrideEnabled }
        : draftDemo;
    setApplyingDemo(true);
    setErrorBanner(null);
    setDemoApplyResult(null);
    try {
      const res = await authFetch('/api/demo-server/apply', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const body = (await res.json().catch(() => ({}))) as DemoServerApplyResult;
      if (body.status) {
        setDemoStatus(body.status);
        setDraftDemo(body.status.config);
        onDemoServerChanged?.(body.status.config);
      }
      setDemoApplyResult(body);
      if (!res.ok || !body.ok) {
        setErrorBanner(body.error ?? body.message ?? 'Failed to apply Live Demo Server.');
      } else {
        onNotice?.(body.message);
        void fetchStatus();
      }
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to apply Live Demo Server.');
    } finally {
      setApplyingDemo(false);
    }
  };

  const handleDemoServiceAction = async (action: 'start' | 'stop' | 'restart' | 'uninstall') => {
    setDemoServiceBusy(action);
    setErrorBanner(null);
    try {
      const res = await authFetch(`/api/demo-server/service/${action}`, {
        method: 'POST',
      });
      const body = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        message?: string;
        status?: DemoServerStatusResponse;
        error?: string;
      };
      if (!res.ok || !body.ok) {
        throw new Error(body.error ?? `HTTP ${res.status}`);
      }
      if (body.status) {
        setDemoStatus(body.status);
        setDraftDemo(body.status.config);
        onDemoServerChanged?.(body.status.config);
      }
      onNotice?.(body.message ?? `Demo Server ${action} completed.`);
      void fetchStatus();
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : `Failed to ${action} Live Demo Server.`);
    } finally {
      setDemoServiceBusy(null);
    }
  };

  const handleCopyDemoText = async (
    key: 'url' | 'unit' | 'caddy' | 'cmds',
    value: string
  ) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedDemoKey(key);
      window.setTimeout(() => setCopiedDemoKey(null), 1800);
    } catch {
      // Clipboard unavailable in restricted context
    }
  };

  const activeModuleCount = useMemo(() => {
    return [
      draftModules.webuiSsl,
      draftModules.landingPage,
      draftModules.asl3,
      draftModules.dvswitchAnalogBridges,
      draftModules.dvswitchReflectors,
      draftModules.webPyuc !== false,
      draftModules.ttsAnnouncements,
      draftModules.masterRemoteSync,
      draftModules.backupRestore,
      draftModules.remoteControl,
      draftModules.weatherAlerts !== false,
      draftModules.pbx !== false,
    ].filter(Boolean).length;
  }, [draftModules]);

  const handleSaveModules = async () => {
    setSavingModules(true);
    setErrorBanner(null);
    try {
      const res = await authFetch('/api/modules', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(draftModules),
      });
      const body = (await res.json().catch(() => ({}))) as {
        modules?: EnabledModulesConfig;
        error?: string;
      };
      if (!res.ok || !body.modules) {
        throw new Error(body.error ?? `HTTP ${res.status}`);
      }
      onModulesSaved(body.modules);
      onNotice?.('Active modules updated.');
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to save module selection.');
    } finally {
      setSavingModules(false);
    }
  };

  const handleSaveSslDraft = async () => {
    setSavingSsl(true);
    setErrorBanner(null);
    try {
      const res = await authFetch('/api/ssl/caddy/config', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(draftSsl),
      });
      const body = (await res.json().catch(() => ({}))) as {
        config?: SslProxyConfig;
        caddyfilePreview?: string;
        recommendedUrl?: string;
        error?: string;
      };
      if (!res.ok || !body.config) {
        throw new Error(body.error ?? `HTTP ${res.status}`);
      }
      setDraftSsl(body.config);
      if (body.caddyfilePreview) setCaddyfilePreview(body.caddyfilePreview);
      if (body.recommendedUrl) setRecommendedUrl(body.recommendedUrl);
      onSslSaved(body.config);
      onNotice?.('SSL proxy draft saved.');
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to save SSL configuration.');
    } finally {
      setSavingSsl(false);
    }
  };

  const handleApplySsl = async () => {
    setApplyingSsl(true);
    setErrorBanner(null);
    setSslApplyResult(null);
    try {
      const res = await authFetch('/api/ssl/caddy/apply', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(draftSsl),
      });
      const body = (await res.json().catch(() => ({}))) as SslCaddyApplyResult & {
        modules?: EnabledModulesConfig;
      };
      setSslApplyResult(body);
      if (body.config) {
        lastSslJsonRef.current = JSON.stringify(body.config);
        setDraftSsl(body.config);
        onSslSaved(body.config);
      }
      if (body.modules) {
        lastModulesJsonRef.current = JSON.stringify(body.modules);
        setDraftModules(body.modules);
        onModulesSaved(body.modules);
      }
      if (body.caddyfile) setCaddyfilePreview(body.caddyfile);
      if (body.recommendedUrl) setRecommendedUrl(body.recommendedUrl);
      if (!res.ok || !body.ok) {
        setErrorBanner(body.error ?? body.message ?? 'Failed to apply Caddy SSL configuration.');
      } else {
        onNotice?.(body.message);
        void fetchStatus();
      }
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to apply Caddy SSL.');
    } finally {
      setApplyingSsl(false);
    }
  };

  const handleCopyCaddyfile = async () => {
    try {
      await navigator.clipboard.writeText(caddyfilePreview);
      setCopiedCaddyfile(true);
      window.setTimeout(() => setCopiedCaddyfile(false), 1800);
    } catch {
      // Clipboard unavailable in restricted context
    }
  };

  const handleSaveLanding = async () => {
    setSavingLanding(true);
    setErrorBanner(null);
    try {
      const res = await authFetch('/api/landing-page', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(draftLanding),
      });
      const body = (await res.json().catch(() => ({}))) as {
        landingPage?: LandingPageConfig;
        modules?: EnabledModulesConfig;
        error?: string;
      };
      if (!res.ok || !body.landingPage || !body.modules) {
        throw new Error(body.error ?? `HTTP ${res.status}`);
      }
      setDraftLanding(body.landingPage);
      setDraftModules(body.modules);
      onLandingSaved(body.landingPage, body.modules);
      onNotice?.('Public dashboard & page info saved.');
      void fetchStatus();
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to save public dashboard settings.');
    } finally {
      setSavingLanding(false);
    }
  };

  const addRepeaterRow = () => {
    const next: LandingRepeaterEntry = {
      id: makeId('rpt'),
      label: '',
      frequency: '',
      offset: '',
      tone: '',
      mode: 'FM / ASL',
      nodeNumber: '',
      location: station.location || '',
      notes: '',
    };
    setDraftLanding((prev) => ({ ...prev, repeaters: [...prev.repeaters, next] }));
  };

  const updateRepeaterRow = (id: string, patch: Partial<LandingRepeaterEntry>) => {
    setDraftLanding((prev) => ({
      ...prev,
      repeaters: prev.repeaters.map((r) => (r.id === id ? { ...r, ...patch } : r)),
    }));
  };

  const removeRepeaterRow = (id: string) => {
    setDraftLanding((prev) => ({
      ...prev,
      repeaters: prev.repeaters.filter((r) => r.id !== id),
    }));
  };

  const addNetRow = () => {
    const next: LandingNetEntry = {
      id: makeId('net'),
      name: '',
      schedule: '',
      frequencyOrNode: '',
      netControl: '',
      notes: '',
    };
    setDraftLanding((prev) => ({ ...prev, nets: [...prev.nets, next] }));
  };

  const updateNetRow = (id: string, patch: Partial<LandingNetEntry>) => {
    setDraftLanding((prev) => ({
      ...prev,
      nets: prev.nets.map((n) => (n.id === id ? { ...n, ...patch } : n)),
    }));
  };

  const removeNetRow = (id: string) => {
    setDraftLanding((prev) => ({
      ...prev,
      nets: prev.nets.filter((n) => n.id !== id),
    }));
  };

  const addLinkRow = () => {
    const next: LandingLinkEntry = {
      id: makeId('lnk'),
      label: '',
      url: 'https://',
      description: '',
    };
    setDraftLanding((prev) => ({ ...prev, links: [...prev.links, next] }));
  };

  const updateLinkRow = (id: string, patch: Partial<LandingLinkEntry>) => {
    setDraftLanding((prev) => ({
      ...prev,
      links: prev.links.map((l) => (l.id === id ? { ...l, ...patch } : l)),
    }));
  };

  const removeLinkRow = (id: string) => {
    setDraftLanding((prev) => ({
      ...prev,
      links: prev.links.filter((l) => l.id !== id),
    }));
  };

  const addInfoBlock = () => {
    const next: LandingInfoBlock = {
      id: makeId('info'),
      title: '',
      body: '',
    };
    setDraftLanding((prev) => ({
      ...prev,
      infoBlocks: [...(prev.infoBlocks ?? []), next],
    }));
  };

  const updateInfoBlock = (id: string, patch: Partial<LandingInfoBlock>) => {
    setDraftLanding((prev) => ({
      ...prev,
      infoBlocks: (prev.infoBlocks ?? []).map((block) =>
        block.id === id ? { ...block, ...patch } : block
      ),
    }));
  };

  const removeInfoBlock = (id: string) => {
    setDraftLanding((prev) => ({
      ...prev,
      infoBlocks: (prev.infoBlocks ?? []).filter((block) => block.id !== id),
    }));
  };

  const applyPreset = (preset: 'all' | 'asl3-only' | 'dvswitch-only' | 'tts-sync') => {
    if (preset === 'all') {
      setDraftModules({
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
        existingStackMode: draftModules.existingStackMode,
      });
    } else if (preset === 'asl3-only') {
      setDraftModules({
        webuiSsl: true,
        landingPage: true,
        asl3: true,
        dvswitchAnalogBridges: false,
        dvswitchReflectors: false,
        webPyuc: true,
        ttsAnnouncements: true,
        masterRemoteSync: true,
        backupRestore: true,
        remoteControl: true,
        weatherAlerts: true,
        pbx: true,
        existingStackMode: true,
      });
    } else if (preset === 'dvswitch-only') {
      setDraftModules({
        webuiSsl: true,
        landingPage: true,
        asl3: false,
        dvswitchAnalogBridges: true,
        dvswitchReflectors: true,
        webPyuc: true,
        ttsAnnouncements: false,
        masterRemoteSync: false,
        backupRestore: true,
        remoteControl: false,
        weatherAlerts: false,
        pbx: false,
        existingStackMode: true,
      });
    } else {
      setDraftModules({
        webuiSsl: true,
        landingPage: false,
        asl3: false,
        dvswitchAnalogBridges: false,
        dvswitchReflectors: false,
        webPyuc: false,
        ttsAnnouncements: true,
        masterRemoteSync: true,
        backupRestore: true,
        remoteControl: true,
        weatherAlerts: true,
        pbx: false,
        existingStackMode: true,
      });
    }
  };

  const nonCaddyPortConflicts = (detection?.portConflicts ?? []).filter((p) => !p.isCaddy);

  return (
    <div className="space-y-6">
      {/* Sub-tab Strip (hidden when opened via the dedicated Landing Page tab) */}
      {!standaloneLandingOnly && (
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#222B38]">
          <div role="tablist" aria-label="Modular Portal Sections" className="flex flex-wrap items-center gap-1">
            <button
              type="button"
              role="tab"
              aria-selected={subTab === 'modules'}
              onClick={() => setSubTab('modules')}
              className={`inline-flex items-center gap-2 border-b-2 px-4 py-2.5 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer -mb-px ${
                subTab === 'modules'
                  ? 'border-[#38BDF8] bg-[#11161D] text-[#EEF2F6]'
                  : 'border-transparent text-[#94A3B8] hover:border-[#334155] hover:text-[#EEF2F6]'
              }`}
            >
              <Layers className={`h-3.5 w-3.5 ${subTab === 'modules' ? 'text-[#38BDF8]' : 'text-[#64748B]'}`} />
              <span>Active Modules (1–7)</span>
            </button>

            {draftModules.webuiSsl && (
              <button
                type="button"
                role="tab"
                aria-selected={subTab === 'ssl'}
                onClick={() => setSubTab('ssl')}
                className={`inline-flex items-center gap-2 border-b-2 px-4 py-2.5 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer -mb-px ${
                  subTab === 'ssl'
                    ? 'border-[#38BDF8] bg-[#11161D] text-[#EEF2F6]'
                    : 'border-transparent text-[#94A3B8] hover:border-[#334155] hover:text-[#EEF2F6]'
                }`}
              >
                <Lock className={`h-3.5 w-3.5 ${subTab === 'ssl' ? 'text-[#38BDF8]' : 'text-[#64748B]'}`} />
                <span>1.a SSL (Port 443 · No Port)</span>
              </button>
            )}

            <button
              type="button"
              role="tab"
              aria-selected={subTab === 'landing'}
              onClick={() => setSubTab('landing')}
              className={`inline-flex items-center gap-2 border-b-2 px-4 py-2.5 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer -mb-px ${
                subTab === 'landing'
                  ? 'border-[#38BDF8] bg-[#11161D] text-[#EEF2F6]'
                  : 'border-transparent text-[#94A3B8] hover:border-[#334155] hover:text-[#EEF2F6]'
              }`}
            >
              <Globe className={`h-3.5 w-3.5 ${subTab === 'landing' ? 'text-[#38BDF8]' : 'text-[#64748B]'}`} />
              <span>1.b Public Dashboard &amp; Page Info</span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={subTab === 'demo'}
              onClick={() => {
                setSubTab('demo');
                void fetchDemoStatus(false);
              }}
              className={`inline-flex items-center gap-2 border-b-2 px-4 py-2.5 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer -mb-px ${
                subTab === 'demo'
                  ? 'border-[#F59E0B] bg-[#11161D] text-[#EEF2F6]'
                  : 'border-transparent text-[#94A3B8] hover:border-[#334155] hover:text-[#EEF2F6]'
              }`}
            >
              <Play className={`h-3.5 w-3.5 ${subTab === 'demo' ? 'text-[#F59E0B]' : 'text-[#64748B]'}`} />
              <span>1.c Live Demo Server</span>
              {demoStatus?.serviceStatus === 'running' && (
                <span
                  aria-label="Running"
                  className="h-1.5 w-1.5 rounded-full bg-[#10B981]"
                />
              )}
            </button>
          </div>

          <button
            type="button"
            onClick={() => {
              void fetchStatus();
              void fetchDemoStatus(false);
            }}
            disabled={loadingStatus || loadingDemoStatus}
            className="mb-1.5 inline-flex items-center gap-1.5 rounded-md border border-[#222B38] bg-[#11161D] px-3 py-1.5 text-xs text-[#CBD5E1] hover:border-[#38BDF8] hover:text-[#EEF2F6] disabled:opacity-50 cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loadingStatus || loadingDemoStatus ? 'animate-spin' : ''}`} />
            <span>Re-scan Host</span>
          </button>
        </div>
      )}

      {errorBanner && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-md border border-[#DC2626]/50 bg-[#261114] px-4 py-3 text-xs text-[#FCA5A5]"
        >
          <AlertTriangle className="h-4 w-4 shrink-0 text-[#F87171] mt-0.5" />
          <span>{errorBanner}</span>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 1: MODULE PICKER (MODULES 1 - 6)                                  */}
      {/* ===================================================================== */}
      {subTab === 'modules' && (
        <div className="space-y-6">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 rounded-md border border-[#222B38] bg-[#11161D] p-5">
            <div className="space-y-1">
              <h2 className="font-display text-base font-semibold text-[#EEF2F6]">
                Modular Feature Selection
              </h2>
              <p className="text-xs text-[#94A3B8] max-w-2xl">
                Designed for systems that already have AllStarLink 3 and/or DVSwitch installed. Enable only the modules you need — disabled modules are hidden cleanly from navigation without deleting your saved configs.
              </p>
              <div className="pt-1 font-mono text-[11px] text-[#64748B] tabular-nums">
                {activeModuleCount} of 9 optional capabilities enabled · Host mode:{' '}
                <span className="text-[#CBD5E1]">
                  {detection?.mode === 'live-debian' ? 'Live Debian Linux' : 'Workbench Preview'}
                </span>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => applyPreset('all')}
                className="rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-1.5 text-xs text-[#CBD5E1] hover:border-[#38BDF8] hover:text-[#EEF2F6] cursor-pointer"
              >
                Enable All
              </button>
              <button
                type="button"
                onClick={() => applyPreset('asl3-only')}
                className="rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-1.5 text-xs text-[#CBD5E1] hover:border-[#38BDF8] hover:text-[#EEF2F6] cursor-pointer"
              >
                ASL3 + TTS
              </button>
              <button
                type="button"
                onClick={() => applyPreset('dvswitch-only')}
                className="rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-1.5 text-xs text-[#CBD5E1] hover:border-[#38BDF8] hover:text-[#EEF2F6] cursor-pointer"
              >
                DVSwitch Only
              </button>
              <button
                type="button"
                onClick={() => void handleSaveModules()}
                disabled={savingModules}
                className="inline-flex items-center gap-2 rounded-md bg-[#0284C7] px-4 py-2 text-xs font-medium text-white hover:bg-[#0369A1] disabled:opacity-50 cursor-pointer"
              >
                <Save className="h-3.5 w-3.5" />
                <span>{savingModules ? 'Saving...' : 'Save Active Modules'}</span>
              </button>
            </div>
          </div>

          {/* Module 1: WebUI Core + 1.a + 1.b */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <section className="rounded-md border border-[#222B38] bg-[#11161D] p-5 space-y-4">
              <div className="flex items-start justify-between gap-3 border-b border-[#1E2734] pb-3">
                <div className="flex items-center gap-2.5">
                  <Globe className="h-4 w-4 text-[#38BDF8]" />
                  <div>
                    <h3 className="text-sm font-semibold text-[#EEF2F6]">1. WebUI Core</h3>
                    <p className="text-xs text-[#94A3B8]">
                      Always active — authentication, user roles, and modular console shell.
                    </p>
                  </div>
                </div>
                <span className="font-mono text-[11px] text-[#38BDF8]">Core</span>
              </div>

              <div className="space-y-3">
                <label className="flex items-start justify-between gap-4 rounded border border-[#1E2734] bg-[#0B0F14] p-3.5 cursor-pointer hover:border-[#334155]">
                  <div className="space-y-1">
                    <div className="text-xs font-medium text-[#EEF2F6]">
                      1.a SSL (No Port — Port 443 via Caddy)
                    </div>
                    <p className="text-[11px] text-[#94A3B8]">
                      Serve the console on standard HTTPS port 443 using an FQDN (Let&apos;s Encrypt) or IP Address (self-signed).
                    </p>
                    {detection && (
                      <div className="font-mono text-[11px] text-[#64748B]">
                        Host Caddy:{' '}
                        <span className={detection.caddyInstalled ? 'text-[#22C55E]' : 'text-[#94A3B8]'}>
                          {detection.caddyInstalled ? `Installed (${detection.caddyServiceStatus})` : 'Not installed'}
                        </span>
                      </div>
                    )}
                  </div>
                  <input
                    type="checkbox"
                    checked={draftModules.webuiSsl}
                    onChange={(e) =>
                      setDraftModules((prev) => ({ ...prev, webuiSsl: e.target.checked }))
                    }
                    className="mt-1 h-4 w-4 accent-[#0284C7] cursor-pointer"
                  />
                </label>

                <label className="flex items-start justify-between gap-4 rounded border border-[#1E2734] bg-[#0B0F14] p-3.5 cursor-pointer hover:border-[#334155]">
                  <div className="space-y-1">
                    <div className="text-xs font-medium text-[#EEF2F6]">
                      1.b Public Landing Page (Personal or Ham Radio Club)
                    </div>
                    <p className="text-[11px] text-[#94A3B8]">
                      Public repeater directory, net schedule, and station overview at <code className="font-mono text-[#CBD5E1]">/</code> with an Operator Sign In button.
                    </p>
                  </div>
                  <input
                    type="checkbox"
                    checked={draftModules.landingPage}
                    onChange={(e) =>
                      setDraftModules((prev) => ({ ...prev, landingPage: e.target.checked }))
                    }
                    className="mt-1 h-4 w-4 accent-[#0284C7] cursor-pointer"
                  />
                </label>
              </div>
            </section>

            {/* Module 2: ASL3 Configuration */}
            <section className="rounded-md border border-[#222B38] bg-[#11161D] p-5 space-y-4">
              <div className="flex items-start justify-between gap-3 border-b border-[#1E2734] pb-3">
                <div className="flex items-center gap-2.5">
                  <Radio className="h-4 w-4 text-[#38BDF8]" />
                  <div>
                    <h3 className="text-sm font-semibold text-[#EEF2F6]">2. ASL3 Configuration</h3>
                    <p className="text-xs text-[#94A3B8]">
                      AllStarLink 3 node configs, live connections, SimpleUSB Tune, EchoLink, SA818 &amp; QX-18B.
                    </p>
                  </div>
                </div>
                <input
                  type="checkbox"
                  aria-label="Enable ASL3 Configuration module"
                  checked={draftModules.asl3}
                  onChange={(e) =>
                    setDraftModules((prev) => ({ ...prev, asl3: e.target.checked }))
                  }
                  className="mt-1 h-4 w-4 accent-[#0284C7] cursor-pointer"
                />
              </div>

              <div className="space-y-2 text-xs text-[#94A3B8]">
                <p>
                  Works directly with your existing <code className="font-mono text-[#CBD5E1]">/etc/asterisk</code> installation — includes safe scanner/importer for existing ASL3 nodes.
                </p>
                {detection && (
                  <div className="font-mono text-[11px] text-[#64748B]">
                    Host detection:{' '}
                    <span className={detection.asl3Installed ? 'text-[#22C55E]' : 'text-[#94A3B8]'}>
                      {detection.asl3Installed
                        ? 'Asterisk / ASL3 detected on host'
                        : detection.mode === 'live-debian'
                        ? 'Asterisk not detected on host'
                        : 'Workbench mode (live scan runs on Debian)'}
                    </span>
                  </div>
                )}
              </div>
            </section>

            {/* Module 3: DVSwitch Configuration (3.a + 3.b) */}
            <section className="rounded-md border border-[#222B38] bg-[#11161D] p-5 space-y-4">
              <div className="flex items-start justify-between gap-3 border-b border-[#1E2734] pb-3">
                <div className="flex items-center gap-2.5">
                  <Waves className="h-4 w-4 text-[#38BDF8]" />
                  <div>
                    <h3 className="text-sm font-semibold text-[#EEF2F6]">
                      3. DVSwitch Configuration
                    </h3>
                    <p className="text-xs text-[#94A3B8]">
                      Independently enable Analog_Bridges and/or DV Reflectors.
                    </p>
                  </div>
                </div>
              </div>

              <div className="space-y-3">
                <label className="flex items-start justify-between gap-4 rounded border border-[#1E2734] bg-[#0B0F14] p-3.5 cursor-pointer hover:border-[#334155]">
                  <div className="space-y-1">
                    <div className="text-xs font-medium text-[#EEF2F6]">
                      3.a Build Analog_Bridges
                    </div>
                    <p className="text-[11px] text-[#94A3B8]">
                      Manage multi-instance <code className="font-mono text-[#CBD5E1]">Analog_Bridge</code>, <code className="font-mono text-[#CBD5E1]">MMDVM_Bridge</code>, <code className="font-mono text-[#CBD5E1]">Analog_Reflector</code>, and Audio Monitor.
                    </p>
                    {detection && (
                      <div className="font-mono text-[11px] text-[#64748B]">
                        Host binaries:{' '}
                        <span
                          className={
                            detection.dvswitchAnalogBridgeInstalled || detection.dvswitchMmdvmBridgeInstalled
                              ? 'text-[#22C55E]'
                              : 'text-[#94A3B8]'
                          }
                        >
                          {detection.dvswitchAnalogBridgeInstalled ? 'Analog_Bridge' : 'No Analog_Bridge'} ·{' '}
                          {detection.dvswitchMmdvmBridgeInstalled ? 'MMDVM_Bridge' : 'No MMDVM_Bridge'}
                        </span>
                      </div>
                    )}
                  </div>
                  <input
                    type="checkbox"
                    checked={draftModules.dvswitchAnalogBridges}
                    onChange={(e) =>
                      setDraftModules((prev) => ({
                        ...prev,
                        dvswitchAnalogBridges: e.target.checked,
                      }))
                    }
                    className="mt-1 h-4 w-4 accent-[#0284C7] cursor-pointer"
                  />
                </label>

                <label className="flex items-start justify-between gap-4 rounded border border-[#1E2734] bg-[#0B0F14] p-3.5 cursor-pointer hover:border-[#334155]">
                  <div className="space-y-1">
                    <div className="text-xs font-medium text-[#EEF2F6]">
                      3.b Configure Reflectors
                    </div>
                    <p className="text-[11px] text-[#94A3B8]">
                      Manage <code className="font-mono text-[#CBD5E1]">YSFReflector</code>, <code className="font-mono text-[#CBD5E1]">P25Reflector</code>, <code className="font-mono text-[#CBD5E1]">NXDNReflector</code>, and the live Reflectors Dashboard.
                    </p>
                    {detection && (
                      <div className="font-mono text-[11px] text-[#64748B]">
                        Host reflectors:{' '}
                        <span
                          className={
                            detection.dvswitchReflectorsInstalled ? 'text-[#22C55E]' : 'text-[#94A3B8]'
                          }
                        >
                          {detection.dvswitchReflectorsInstalled ? 'Detected on host' : 'Not detected'}
                        </span>
                      </div>
                    )}
                  </div>
                  <input
                    type="checkbox"
                    checked={draftModules.dvswitchReflectors}
                    onChange={(e) =>
                      setDraftModules((prev) => ({
                        ...prev,
                        dvswitchReflectors: e.target.checked,
                      }))
                    }
                    className="mt-1 h-4 w-4 accent-[#0284C7] cursor-pointer"
                  />
                </label>

                <label className="flex items-start justify-between gap-4 rounded border border-[#1E2734] bg-[#0B0F14] p-3.5 cursor-pointer hover:border-[#334155]">
                  <div className="space-y-1">
                    <div className="text-xs font-medium text-[#EEF2F6]">
                      3.c DVSwitch USRP Client (Web pyUC) — Standalone Service Group
                    </div>
                    <p className="text-[11px] text-[#94A3B8]">
                      Dedicated on-demand browser USRP transceiver under <code className="font-mono text-[#CBD5E1]">dvswitch-web-pyuc.target</code> with its own isolated services and assigned ASL3 node, completely decoupled from Analog_Bridge cross-modes.
                    </p>
                  </div>
                  <input
                    type="checkbox"
                    checked={draftModules.webPyuc !== false}
                    onChange={(e) =>
                      setDraftModules((prev) => ({
                        ...prev,
                        webPyuc: e.target.checked,
                      }))
                    }
                    className="mt-1 h-4 w-4 accent-[#0284C7] cursor-pointer"
                  />
                </label>
              </div>
            </section>

            {/* Modules 4, 5, 6, 7 */}
            <section className="rounded-md border border-[#222B38] bg-[#11161D] p-5 space-y-3">
              <div className="border-b border-[#1E2734] pb-3">
                <h3 className="text-sm font-semibold text-[#EEF2F6]">
                  4–7. Announcements, Sync, Backups &amp; Remote Control
                </h3>
                <p className="text-xs text-[#94A3B8]">
                  Optional operational modules that plug into your existing ASL3 &amp; DVSwitch stack.
                </p>
              </div>

              <label className="flex items-start justify-between gap-4 rounded border border-[#1E2734] bg-[#0B0F14] p-3.5 cursor-pointer hover:border-[#334155]">
                <div className="space-y-1">
                  <div className="flex items-center gap-2 text-xs font-medium text-[#EEF2F6]">
                    <Megaphone className="h-3.5 w-3.5 text-[#38BDF8]" />
                    <span>4. Piper &amp; Kokoro-82M TTS</span>
                  </div>
                  <p className="text-[11px] text-[#94A3B8]">
                    Generate ASL3 announcements using Piper TTS or Kokoro-82M neural voices, manage schedules, and broadcast on demand.
                  </p>
                  {detection && (
                    <div className="font-mono text-[11px] text-[#64748B]">
                      Engines:{' '}
                      <span className={detection.piperInstalled ? 'text-[#22C55E]' : 'text-[#94A3B8]'}>
                        Piper {detection.piperInstalled ? 'installed' : 'not installed'}
                      </span>{' '}
                      ·{' '}
                      <span className={detection.kokoroInstalled ? 'text-[#22C55E]' : 'text-[#94A3B8]'}>
                        Kokoro-82M {detection.kokoroInstalled ? 'installed' : 'not installed'}
                      </span>
                    </div>
                  )}
                </div>
                <input
                  type="checkbox"
                  checked={draftModules.ttsAnnouncements}
                  onChange={(e) =>
                    setDraftModules((prev) => ({ ...prev, ttsAnnouncements: e.target.checked }))
                  }
                  className="mt-1 h-4 w-4 accent-[#0284C7] cursor-pointer"
                />
              </label>

              <label className="flex items-start justify-between gap-4 rounded border border-[#1E2734] bg-[#0B0F14] p-3.5 cursor-pointer hover:border-[#334155]">
                <div className="space-y-1">
                  <div className="flex items-center gap-2 text-xs font-medium text-[#EEF2F6]">
                    <Network className="h-3.5 w-3.5 text-[#38BDF8]" />
                    <span>5. Master &amp; Remote Sync</span>
                  </div>
                  <p className="text-[11px] text-[#94A3B8]">
                    Pair Master (Primary) and Remote (Satellite) servers to sync announcements, schedules, and remote ASL node links.
                  </p>
                </div>
                <input
                  type="checkbox"
                  checked={draftModules.masterRemoteSync}
                  onChange={(e) =>
                    setDraftModules((prev) => ({ ...prev, masterRemoteSync: e.target.checked }))
                  }
                  className="mt-1 h-4 w-4 accent-[#0284C7] cursor-pointer"
                />
              </label>

              <label className="flex items-start justify-between gap-4 rounded border border-[#1E2734] bg-[#0B0F14] p-3.5 cursor-pointer hover:border-[#334155]">
                <div className="space-y-1">
                  <div className="flex items-center gap-2 text-xs font-medium text-[#EEF2F6]">
                    <Archive className="h-3.5 w-3.5 text-[#38BDF8]" />
                    <span>6. Backup &amp; Restore</span>
                  </div>
                  <p className="text-[11px] text-[#94A3B8]">
                    Create and restore versioned archives to local disk, USB FAT32 drives, or Google Drive.
                  </p>
                </div>
                <input
                  type="checkbox"
                  checked={draftModules.backupRestore}
                  onChange={(e) =>
                    setDraftModules((prev) => ({ ...prev, backupRestore: e.target.checked }))
                  }
                  className="mt-1 h-4 w-4 accent-[#0284C7] cursor-pointer"
                />
              </label>

              <label className="flex items-start justify-between gap-4 rounded border border-[#1E2734] bg-[#0B0F14] p-3.5 cursor-pointer hover:border-[#334155]">
                <div className="space-y-1">
                  <div className="flex items-center gap-2 text-xs font-medium text-[#EEF2F6]">
                    <Terminal className="h-3.5 w-3.5 text-[#38BDF8]" />
                    <span>7. Remote Control (Reverse HTTPS &amp; SSH)</span>
                  </div>
                  <p className="text-[11px] text-[#94A3B8]">
                    Adds the Remote Control tab to access paired Satellite Web Consoles over reverse HTTPS and open interactive SSH prompts through outbound tunnels.
                  </p>
                </div>
                <input
                  type="checkbox"
                  checked={draftModules.remoteControl}
                  onChange={(e) =>
                    setDraftModules((prev) => ({ ...prev, remoteControl: e.target.checked }))
                  }
                  className="mt-1 h-4 w-4 accent-[#0284C7] cursor-pointer"
                />
              </label>

              <label className="flex items-start justify-between gap-4 rounded border border-[#1E2734] bg-[#0B0F14] p-3.5 cursor-pointer hover:border-[#334155]">
                <div className="space-y-1">
                  <div className="flex items-center gap-2 text-xs font-medium text-[#EEF2F6]">
                    <CloudLightning className="h-3.5 w-3.5 text-[#38BDF8]" />
                    <span>8. Weather Alerts (SkywarnPlus-NG)</span>
                  </div>
                  <p className="text-[11px] text-[#94A3B8]">
                    Monitor live NOAA/NWS county and forecast zones, broadcast automatic SayAlert and All-Clear TTS announcements on ASL3 nodes, rotate tailmessages, and inject test alerts.
                  </p>
                </div>
                <input
                  type="checkbox"
                  checked={draftModules.weatherAlerts !== false}
                  onChange={(e) =>
                    setDraftModules((prev) => ({ ...prev, weatherAlerts: e.target.checked }))
                  }
                  className="mt-1 h-4 w-4 accent-[#0284C7] cursor-pointer"
                />
              </label>

              <label className="flex items-start justify-between gap-4 rounded border border-[#1E2734] bg-[#0B0F14] p-3.5 cursor-pointer hover:border-[#334155]">
                <div className="space-y-1">
                  <div className="flex items-center gap-2 text-xs font-medium text-[#EEF2F6]">
                    <Phone className="h-3.5 w-3.5 text-[#38BDF8]" />
                    <span>9. Internal PBX (Local SIP Extensions — No PSTN)</span>
                  </div>
                  <p className="text-[11px] text-[#94A3B8]">
                    Manage internal Asterisk PJSIP phone extensions with operator callsigns and names, open SIP/RTP ports in UFW, and block all outside PSTN trunks.
                  </p>
                </div>
                <input
                  type="checkbox"
                  checked={draftModules.pbx !== false}
                  onChange={(e) =>
                    setDraftModules((prev) => ({ ...prev, pbx: e.target.checked }))
                  }
                  className="mt-1 h-4 w-4 accent-[#0284C7] cursor-pointer"
                />
              </label>
            </section>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 2: 1.a SSL (PORT 443 — NO PORT VIA CADDY)                         */}
      {/* ===================================================================== */}
      {subTab === 'ssl' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-7 space-y-5 rounded-md border border-[#222B38] bg-[#11161D] p-5">
            <div className="border-b border-[#1E2734] pb-3.5">
              <div className="flex items-center gap-2 text-sm font-semibold text-[#EEF2F6]">
                <ShieldCheck className="h-4 w-4 text-[#38BDF8]" />
                <span>1.a Standard-Port HTTPS (Port 443 — No Port in URL)</span>
              </div>
              <p className="mt-1 text-xs text-[#94A3B8]">
                Uses Caddy as a lightweight reverse proxy on ports 443 &amp; 80 forwarding to the local console backend (
                <code className="font-mono text-[#CBD5E1]">127.0.0.1:{detection?.backendPort ?? 3000}</code>).
              </p>
            </div>

            {/* Mode Toggle: FQDN vs IP Address */}
            <div className="space-y-2">
              <label className="block text-xs font-medium text-[#CBD5E1]">
                SSL Certificate Mode
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => setDraftSsl((prev) => ({ ...prev, mode: 'fqdn' }))}
                  className={`rounded-md border p-3.5 text-left transition-colors cursor-pointer ${
                    draftSsl.mode === 'fqdn'
                      ? 'border-[#38BDF8] bg-[#17202D]'
                      : 'border-[#222B38] bg-[#0B0F14] hover:border-[#334155]'
                  }`}
                >
                  <div className="text-xs font-semibold text-[#EEF2F6]">
                    FQDN (Automatic Let&apos;s Encrypt)
                  </div>
                  <p className="mt-1 text-[11px] text-[#94A3B8]">
                    Trusted browser SSL certificate automatically issued and renewed for your domain (requires DNS pointing to this server and ports 80/443 reachable).
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() =>
                    setDraftSsl((prev) => ({
                      ...prev,
                      mode: 'ip',
                      host: prev.host || detection?.localIp || '',
                    }))
                  }
                  className={`rounded-md border p-3.5 text-left transition-colors cursor-pointer ${
                    draftSsl.mode === 'ip'
                      ? 'border-[#38BDF8] bg-[#17202D]'
                      : 'border-[#222B38] bg-[#0B0F14] hover:border-[#334155]'
                  }`}
                >
                  <div className="text-xs font-semibold text-[#EEF2F6]">
                    IP Address (Local / Internal HTTPS)
                  </div>
                  <p className="mt-1 text-[11px] text-[#94A3B8]">
                    Uses Caddy&apos;s internal CA certificate on port 443 so you can open <code className="font-mono text-[#CBD5E1]">https://&lt;IP&gt;</code> with no port number on LAN/VPN.
                  </p>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label htmlFor="ssl-host" className="block text-xs text-[#94A3B8]">
                  {draftSsl.mode === 'fqdn' ? 'Domain Name (FQDN)' : 'Server IP Address'}
                </label>
                <input
                  id="ssl-host"
                  type="text"
                  value={draftSsl.host}
                  onChange={(e) => setDraftSsl((prev) => ({ ...prev, host: e.target.value }))}
                  placeholder={
                    draftSsl.mode === 'fqdn'
                      ? 'repeater.k1abc.org'
                      : detection?.localIp || '192.168.1.50'
                  }
                  className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                />
              </div>

              <div>
                <label htmlFor="ssl-email" className="block text-xs text-[#94A3B8]">
                  ACME Notice Email {draftSsl.mode === 'ip' ? '(Optional / FQDN only)' : '(Recommended)'}
                </label>
                <input
                  id="ssl-email"
                  type="email"
                  disabled={draftSsl.mode === 'ip'}
                  value={draftSsl.email}
                  onChange={(e) => setDraftSsl((prev) => ({ ...prev, email: e.target.value }))}
                  placeholder="sysop@k1abc.org"
                  className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] disabled:opacity-45 focus:border-[#38BDF8] focus:outline-none"
                />
              </div>
            </div>

            <div className="space-y-2.5 pt-1">
              <label className="flex items-center gap-2.5 text-xs text-[#CBD5E1] cursor-pointer">
                <input
                  type="checkbox"
                  checked={draftSsl.httpRedirect}
                  onChange={(e) =>
                    setDraftSsl((prev) => ({ ...prev, httpRedirect: e.target.checked }))
                  }
                  className="h-4 w-4 accent-[#0284C7] cursor-pointer"
                />
                <span>Redirect HTTP (port 80) automatically to HTTPS (port 443)</span>
              </label>
              <label className="flex items-center gap-2.5 text-xs text-[#CBD5E1] cursor-pointer">
                <input
                  type="checkbox"
                  checked={draftSsl.autoInstallCaddy}
                  onChange={(e) =>
                    setDraftSsl((prev) => ({ ...prev, autoInstallCaddy: e.target.checked }))
                  }
                  className="h-4 w-4 accent-[#0284C7] cursor-pointer"
                />
                <span>Install <code className="font-mono text-[#EEF2F6]">caddy</code> via apt automatically if not already present on Debian</span>
              </label>
            </div>

            {nonCaddyPortConflicts.length > 0 && (
              <div className="rounded-md border border-[#D97706]/50 bg-[#261B0E] p-3.5 text-xs text-[#FCD34D] space-y-1.5">
                <div className="flex items-center gap-2 font-semibold">
                  <AlertTriangle className="h-4 w-4 shrink-0" />
                  <span>Port 80 / 443 Conflict Detected</span>
                </div>
                <p className="text-[#FDE68A]">
                  Another service is currently listening on standard web ports. Stop or move it (for example, Apache2 / Allmon3) before enabling Caddy:
                </p>
                <ul className="font-mono text-[11px] space-y-0.5 text-[#FEF3C7]">
                  {nonCaddyPortConflicts.map((c, idx) => (
                    <li key={`${c.port}-${idx}`}>
                      Port {c.port} · {c.process} ({c.address})
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-3 pt-2 border-t border-[#1E2734]">
              <button
                type="button"
                onClick={() => void handleSaveSslDraft()}
                disabled={savingSsl || applyingSsl}
                className="inline-flex items-center gap-2 rounded-md border border-[#222B38] bg-[#0B0F14] px-3.5 py-2 text-xs font-medium text-[#CBD5E1] hover:border-[#38BDF8] hover:text-[#EEF2F6] disabled:opacity-50 cursor-pointer"
              >
                <Save className="h-3.5 w-3.5" />
                <span>{savingSsl ? 'Saving...' : 'Save Draft & Update Preview'}</span>
              </button>

              <button
                type="button"
                onClick={() => void handleApplySsl()}
                disabled={applyingSsl || savingSsl}
                className="inline-flex items-center gap-2 rounded-md bg-[#0284C7] px-4 py-2 text-xs font-medium text-white hover:bg-[#0369A1] disabled:opacity-50 cursor-pointer"
              >
                <Lock className="h-3.5 w-3.5" />
                <span>
                  {applyingSsl
                    ? 'Applying Caddy SSL...'
                    : 'Install & Apply Caddy SSL (Port 443)'}
                </span>
              </button>
            </div>

            {sslApplyResult && (
              <div
                className={`rounded-md border p-3.5 text-xs space-y-2 ${
                  sslApplyResult.ok
                    ? 'border-[#16A34A]/40 bg-[#0F2417] text-[#BBF7D0]'
                    : 'border-[#DC2626]/40 bg-[#261114] text-[#FCA5A5]'
                }`}
              >
                <div className="font-semibold">{sslApplyResult.message}</div>
                {sslApplyResult.steps.length > 0 && (
                  <ul className="space-y-0.5 font-mono text-[11px] opacity-90">
                    {sslApplyResult.steps.map((step, idx) => (
                      <li key={idx}>• {step}</li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>

          {/* Right column: Status & Caddyfile Preview */}
          <div className="lg:col-span-5 space-y-5">
            <div className="rounded-md border border-[#222B38] bg-[#11161D] p-5 space-y-3">
              <div className="flex items-center gap-2 text-xs font-semibold text-[#EEF2F6]">
                <Server className="h-4 w-4 text-[#38BDF8]" />
                <span>Host HTTPS Summary</span>
              </div>
              <dl className="space-y-2 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-[#94A3B8]">Target URL (No Port)</dt>
                  <dd className="font-mono text-[#38BDF8] truncate">
                    {recommendedUrl || 'https://...'}
                  </dd>
                </div>
                {landingPage.dashboardDomain && (
                  <div className="flex items-center justify-between gap-2">
                    <dt className="text-[#94A3B8]">Public Dashboard FQDN</dt>
                    <dd className="font-mono text-[#22C55E] truncate">
                      https://{landingPage.dashboardDomain}
                    </dd>
                  </div>
                )}
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-[#94A3B8]">Caddy Service</dt>
                  <dd className="font-mono text-[#CBD5E1]">
                    {detection?.caddyServiceStatus ?? 'checking...'}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-[#94A3B8]">Local Backend Target</dt>
                  <dd className="font-mono text-[#CBD5E1] tabular-nums">
                    127.0.0.1:{detection?.backendPort ?? 3000}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-[#94A3B8]">Last Applied</dt>
                  <dd className="font-mono text-[#94A3B8]">
                    {draftSsl.lastAppliedAt
                      ? new Date(draftSsl.lastAppliedAt).toLocaleString()
                      : 'Not applied yet'}
                  </dd>
                </div>
              </dl>
            </div>

            <div className="rounded-md border border-[#222B38] bg-[#11161D] p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-xs text-[#CBD5E1]">/etc/caddy/Caddyfile</span>
                <button
                  type="button"
                  onClick={() => void handleCopyCaddyfile()}
                  className="inline-flex items-center gap-1.5 rounded border border-[#222B38] bg-[#0B0F14] px-2.5 py-1 text-[11px] text-[#CBD5E1] hover:border-[#38BDF8] cursor-pointer"
                >
                  {copiedCaddyfile ? (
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
              <pre className="overflow-x-auto rounded border border-[#1E2734] bg-[#0B0F14] p-3.5 font-mono text-[11px] leading-relaxed text-[#CBD5E1]">
                {caddyfilePreview || '# Save draft to preview generated Caddyfile'}
              </pre>
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 3: 1.b PUBLIC LANDING PAGE (PERSONAL OR HAM RADIO CLUB)           */}
      {/* ===================================================================== */}
      {subTab === 'landing' && (
        <div className="space-y-6">
          {/* Top Action Bar */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 rounded-md border border-[#222B38] bg-[#11161D] p-5">
            <div className="space-y-1">
              <h2 className="font-display text-base font-semibold text-[#EEF2F6]">
                Public Dashboard &amp; Editable Page Info
              </h2>
              <p className="text-xs text-[#94A3B8]">
                Configure a public read-only live dashboard (for example <code className="font-mono text-[#CBD5E1]">dash.ke6upi.com</code>) and edit all station info, notice banners, repeaters, nets, and custom info sections.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              <button
                type="button"
                onClick={onPreviewPublicPage}
                className="inline-flex items-center gap-2 rounded-md border border-[#222B38] bg-[#0B0F14] px-3.5 py-2 text-xs font-medium text-[#CBD5E1] hover:border-[#38BDF8] hover:text-[#EEF2F6] cursor-pointer"
              >
                <Eye className="h-3.5 w-3.5 text-[#38BDF8]" />
                <span>Preview Public Dashboard</span>
              </button>
              <button
                type="button"
                onClick={() => void handleSaveLanding()}
                disabled={savingLanding}
                className="inline-flex items-center gap-2 rounded-md bg-[#0284C7] px-4 py-2 text-xs font-medium text-white hover:bg-[#0369A1] disabled:opacity-50 cursor-pointer"
              >
                <Save className="h-3.5 w-3.5" />
                <span>{savingLanding ? 'Saving...' : 'Save Public Dashboard & Info'}</span>
              </button>
            </div>
          </div>

          {/* Public Live Dashboard Settings (e.g. dash.ke6upi.com) */}
          <div className="rounded-md border border-[#222B38] bg-[#11161D] p-5 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#1E2734] pb-4">
              <div className="space-y-1">
                <div className="flex items-center gap-2 text-sm font-semibold text-[#EEF2F6]">
                  <Activity className="h-4 w-4 text-[#38BDF8]" />
                  <span>Public Live Dashboard</span>
                </div>
                <p className="text-xs text-[#94A3B8]">
                  Unauthenticated, read-only live status page for visitors. Never exposes passwords, admin controls, or private IPs.
                </p>
              </div>

              <div className="inline-flex rounded-md border border-[#222B38] bg-[#0B0F14] p-0.5">
                <button
                  type="button"
                  onClick={() =>
                    setDraftLanding((prev) => ({ ...prev, defaultPublicView: 'dashboard' }))
                  }
                  className={`inline-flex items-center gap-1.5 rounded px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                    draftLanding.defaultPublicView === 'dashboard'
                      ? 'bg-[#17202D] text-[#38BDF8]'
                      : 'text-[#94A3B8] hover:text-[#EEF2F6]'
                  }`}
                >
                  <Activity className="h-3.5 w-3.5" />
                  <span>Default: Live Dashboard</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setDraftLanding((prev) => ({ ...prev, defaultPublicView: 'info' }))
                  }
                  className={`inline-flex items-center gap-1.5 rounded px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                    draftLanding.defaultPublicView === 'info'
                      ? 'bg-[#17202D] text-[#38BDF8]'
                      : 'text-[#94A3B8] hover:text-[#EEF2F6]'
                  }`}
                >
                  <Globe className="h-3.5 w-3.5" />
                  <span>Default: Station Info</span>
                </button>
              </div>
            </div>

            <label className="flex items-center gap-2.5 text-xs font-medium text-[#EEF2F6] cursor-pointer">
              <input
                type="checkbox"
                checked={draftLanding.dashboardEnabled}
                onChange={(e) =>
                  setDraftLanding((prev) => ({ ...prev, dashboardEnabled: e.target.checked }))
                }
                className="h-4 w-4 accent-[#0284C7] cursor-pointer"
              />
              <span>Enable Live Public Dashboard view (auto-refreshing bridges, ASL3 links, reflectors &amp; last heard)</span>
            </label>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div>
                <label htmlFor="pub-dash-domain" className="block text-xs text-[#94A3B8]">
                  Public Dashboard Domain (FQDN)
                </label>
                <input
                  id="pub-dash-domain"
                  type="text"
                  value={draftLanding.dashboardDomain}
                  onChange={(e) =>
                    setDraftLanding((prev) => ({
                      ...prev,
                      dashboardDomain: e.target.value.trim().toLowerCase(),
                    }))
                  }
                  placeholder="dash.ke6upi.com"
                  className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                />
                <p className="mt-1 text-[11px] text-[#64748B]">
                  Visitors on this hostname open the Live Dashboard automatically. Also adds a port-443 Let&apos;s Encrypt block in 1.a SSL.
                </p>
              </div>

              <div>
                <label htmlFor="pub-dash-title" className="block text-xs text-[#94A3B8]">
                  Dashboard Title
                </label>
                <input
                  id="pub-dash-title"
                  type="text"
                  value={draftLanding.dashboardTitle}
                  onChange={(e) =>
                    setDraftLanding((prev) => ({ ...prev, dashboardTitle: e.target.value }))
                  }
                  placeholder={
                    station.callsign ? `${station.callsign} Live Dashboard` : 'KE6UPI Live Dashboard'
                  }
                  className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                />
              </div>

              <div>
                <label htmlFor="pub-dash-refresh" className="block text-xs text-[#94A3B8]">
                  Auto-Refresh Interval
                </label>
                <select
                  id="pub-dash-refresh"
                  value={draftLanding.refreshIntervalSec}
                  onChange={(e) =>
                    setDraftLanding((prev) => ({
                      ...prev,
                      refreshIntervalSec: Number(e.target.value) || 5,
                    }))
                  }
                  className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                >
                  <option value={3}>Every 3 seconds</option>
                  <option value={5}>Every 5 seconds (Recommended)</option>
                  <option value={10}>Every 10 seconds</option>
                  <option value={15}>Every 15 seconds</option>
                </select>
              </div>

              <div className="md:col-span-3">
                <label htmlFor="pub-dash-banner" className="block text-xs text-[#94A3B8]">
                  Editable Notice / Announcement Banner (shown at top of Live Dashboard)
                </label>
                <textarea
                  id="pub-dash-banner"
                  rows={2}
                  value={draftLanding.dashboardBanner}
                  onChange={(e) =>
                    setDraftLanding((prev) => ({ ...prev, dashboardBanner: e.target.value }))
                  }
                  placeholder="Optional bulletin: e.g. Weekly net Sundays at 19:30 local on ASL 55553. Maintenance window Tuesday 02:00 UTC."
                  className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 text-xs text-[#EEF2F6] leading-relaxed focus:border-[#38BDF8] focus:outline-none"
                />
              </div>
            </div>

            <div className="border-t border-[#1E2734] pt-4 space-y-2.5">
              <div className="text-xs font-medium text-[#CBD5E1]">
                Live Telemetry Panels Shown on Public Dashboard
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <label className="flex items-center gap-2.5 rounded border border-[#1E2734] bg-[#0B0F14] px-3 py-2 text-xs text-[#CBD5E1] cursor-pointer hover:border-[#334155]">
                  <input
                    type="checkbox"
                    checked={draftLanding.showLiveBridges}
                    onChange={(e) =>
                      setDraftLanding((prev) => ({ ...prev, showLiveBridges: e.target.checked }))
                    }
                    className="h-4 w-4 accent-[#0284C7] cursor-pointer"
                  />
                  <span>Live Digital Voice Bridges (TX/RX &amp; audio levels)</span>
                </label>
                <label className="flex items-center gap-2.5 rounded border border-[#1E2734] bg-[#0B0F14] px-3 py-2 text-xs text-[#CBD5E1] cursor-pointer hover:border-[#334155]">
                  <input
                    type="checkbox"
                    checked={draftLanding.showAslConnections}
                    onChange={(e) =>
                      setDraftLanding((prev) => ({
                        ...prev,
                        showAslConnections: e.target.checked,
                      }))
                    }
                    className="h-4 w-4 accent-[#0284C7] cursor-pointer"
                  />
                  <span>AllStarLink 3 Connected Nodes</span>
                </label>
                <label className="flex items-center gap-2.5 rounded border border-[#1E2734] bg-[#0B0F14] px-3 py-2 text-xs text-[#CBD5E1] cursor-pointer hover:border-[#334155]">
                  <input
                    type="checkbox"
                    checked={draftLanding.showReflectors}
                    onChange={(e) =>
                      setDraftLanding((prev) => ({ ...prev, showReflectors: e.target.checked }))
                    }
                    className="h-4 w-4 accent-[#0284C7] cursor-pointer"
                  />
                  <span>Hosted Reflectors (YSF / P25 / NXDN)</span>
                </label>
                <label className="flex items-center gap-2.5 rounded border border-[#1E2734] bg-[#0B0F14] px-3 py-2 text-xs text-[#CBD5E1] cursor-pointer hover:border-[#334155]">
                  <input
                    type="checkbox"
                    checked={draftLanding.showLastHeard}
                    onChange={(e) =>
                      setDraftLanding((prev) => ({ ...prev, showLastHeard: e.target.checked }))
                    }
                    className="h-4 w-4 accent-[#0284C7] cursor-pointer"
                  />
                  <span>Last Heard Activity Log</span>
                </label>
              </div>
            </div>

            {/* Public RX-Only Audio Monitor Settings */}
            <div className="border-t border-[#1E2734] pt-4 space-y-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Headphones className="h-4 w-4 text-[#38BDF8]" />
                  <div className="text-xs font-semibold text-[#EEF2F6]">
                    Public Live Audio Monitor (RX-Only)
                  </div>
                </div>
                <span className="font-mono text-[11px] text-[#64748B]">
                  Shared passive USRP tap · No TX / No tuning
                </span>
              </div>

              <label className="flex items-center gap-2.5 text-xs font-medium text-[#EEF2F6] cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(draftLanding.publicAudioMonitorEnabled)}
                  onChange={(e) =>
                    setDraftLanding((prev) => ({
                      ...prev,
                      publicAudioMonitorEnabled: e.target.checked,
                    }))
                  }
                  className="h-4 w-4 accent-[#0284C7] cursor-pointer"
                />
                <span>
                  Enable RX-only live audio listening on the Public Dashboard (off by default)
                </span>
              </label>

              {draftLanding.publicAudioMonitorEnabled && (
                <div className="rounded-md border border-[#1E2734] bg-[#0B0F14] p-4 space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label htmlFor="pub-audio-timeout" className="block text-xs text-[#94A3B8]">
                        Session Auto-Disconnect Timer
                      </label>
                      <select
                        id="pub-audio-timeout"
                        value={draftLanding.publicAudioMonitorTimeoutMin || 10}
                        onChange={(e) =>
                          setDraftLanding((prev) => ({
                            ...prev,
                            publicAudioMonitorTimeoutMin: Number(e.target.value) || 10,
                          }))
                        }
                        className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#11161D] px-3 py-2 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                      >
                        <option value={5}>5 minutes</option>
                        <option value={10}>10 minutes (Recommended)</option>
                        <option value={15}>15 minutes</option>
                        <option value={30}>30 minutes</option>
                      </select>
                      <p className="mt-1 text-[11px] text-[#64748B]">
                        Enforced on both the visitor&apos;s browser and server stream cutoff.
                      </p>
                    </div>

                    <div>
                      <label htmlFor="pub-audio-max" className="block text-xs text-[#94A3B8]">
                        Max Concurrent Public Listeners
                      </label>
                      <input
                        id="pub-audio-max"
                        type="number"
                        min={1}
                        max={25}
                        value={draftLanding.publicAudioMonitorMaxListeners || 5}
                        onChange={(e) => {
                          const parsed = Number.parseInt(e.target.value, 10);
                          setDraftLanding((prev) => ({
                            ...prev,
                            publicAudioMonitorMaxListeners: Number.isFinite(parsed)
                              ? Math.max(1, Math.min(25, parsed))
                              : 5,
                          }));
                        }}
                        className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#11161D] px-3 py-2 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                      />
                      <p className="mt-1 text-[11px] text-[#64748B]">
                        ~128 kbps per listener (1–25 max, max 2 streams per visitor IP).
                      </p>
                    </div>
                  </div>

                  <label className="flex items-center gap-2.5 text-xs text-[#CBD5E1] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={draftLanding.publicAudioMonitorRequireName !== false}
                      onChange={(e) =>
                        setDraftLanding((prev) => ({
                          ...prev,
                          publicAudioMonitorRequireName: e.target.checked,
                        }))
                      }
                      className="h-3.5 w-3.5 accent-[#0284C7] cursor-pointer"
                    />
                    <span>
                      Require visitors to enter a Callsign or Name before listening (names shown publicly; IP addresses logged admin-only)
                    </span>
                  </label>

                  {bridges.filter((b) => b.enabled !== false).length > 0 && (
                    <div className="space-y-2 border-t border-[#1E2734] pt-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs text-[#CBD5E1]">
                          Allowed Bridges for Public Listening
                        </span>
                        <span className="font-mono text-[11px] text-[#64748B]">
                          {(draftLanding.publicAudioMonitorBridgeIds ?? []).length === 0
                            ? 'All enabled bridges allowed'
                            : `${draftLanding.publicAudioMonitorBridgeIds.length} selected`}
                        </span>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        {bridges
                          .filter((b) => b.enabled !== false)
                          .map((bridge) => {
                            const selectedIds = draftLanding.publicAudioMonitorBridgeIds ?? [];
                            const isChecked = selectedIds.includes(bridge.id);
                            return (
                              <label
                                key={bridge.id}
                                className="flex items-center justify-between gap-2 rounded border border-[#222B38] bg-[#11161D] px-3 py-2 text-xs text-[#CBD5E1] cursor-pointer hover:border-[#334155]"
                              >
                                <span className="flex items-center gap-2 min-w-0">
                                  <input
                                    type="checkbox"
                                    checked={isChecked}
                                    onChange={(e) => {
                                      setDraftLanding((prev) => {
                                        const current = prev.publicAudioMonitorBridgeIds ?? [];
                                        const next = e.target.checked
                                          ? Array.from(new Set([...current, bridge.id]))
                                          : current.filter((id) => id !== bridge.id);
                                        return { ...prev, publicAudioMonitorBridgeIds: next };
                                      });
                                    }}
                                    className="h-3.5 w-3.5 accent-[#0284C7] cursor-pointer"
                                  />
                                  <span className="truncate font-medium text-[#EEF2F6]">
                                    {bridge.name || bridge.mode}
                                  </span>
                                </span>
                                <span className="font-mono text-[10px] text-[#64748B] shrink-0">
                                  {bridge.mode}
                                </span>
                              </label>
                            );
                          })}
                      </div>
                      <p className="text-[11px] text-[#64748B]">
                        Leave all unchecked to allow listening on every enabled bridge, or check specific bridges to keep private bridges off the public audio stream.
                      </p>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Admin-Only Public Audio Listeners, 5-Day Activity Log & Blocklist */}
          <div className="rounded-md border border-[#222B38] bg-[#11161D] p-5 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#1E2734] pb-3.5">
              <div>
                <div className="flex items-center gap-2">
                  <ShieldCheck className="h-4 w-4 text-[#38BDF8]" />
                  <h3 className="text-sm font-semibold text-[#EEF2F6]">
                    Public Audio Listeners, 5-Day Log &amp; Blocklist (Admin Only)
                  </h3>
                </div>
                <p className="mt-1 text-xs text-[#94A3B8]">
                  Visitor IP addresses are logged strictly for administrators and retained automatically for 5 days. Public dashboard visitors only see Callsigns/Names.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void fetchPublicAudioAdmin(false)}
                  disabled={loadingPublicAudioAdmin}
                  className="inline-flex items-center gap-1.5 rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-1.5 text-xs text-[#CBD5E1] hover:border-[#38BDF8] hover:text-[#EEF2F6] disabled:opacity-50 cursor-pointer"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${loadingPublicAudioAdmin ? 'animate-spin' : ''}`} />
                  <span>Refresh</span>
                </button>
              </div>
            </div>

            {publicAudioAdminError && (
              <div
                role="alert"
                className="rounded-md border border-[#EF4444]/40 bg-[#261216] px-3.5 py-2 text-xs text-[#FCA5A5]"
              >
                {publicAudioAdminError}
              </div>
            )}

            {/* Active Public Listeners (with IP & Kick/Block actions) */}
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-xs font-semibold text-[#EEF2F6]">
                  Active Listeners ({publicAudioAdmin?.activeListeners.length ?? 0})
                </span>
                <span className="font-mono text-[11px] text-[#64748B]">
                  Live RX connections
                </span>
              </div>

              {(publicAudioAdmin?.activeListeners ?? []).length === 0 ? (
                <div className="rounded-md border border-[#1E2734] bg-[#0B0F14] px-4 py-3 text-xs text-[#64748B]">
                  No visitors are currently listening on the Public Dashboard audio monitor.
                </div>
              ) : (
                <div className="overflow-x-auto rounded-md border border-[#1E2734] bg-[#0B0F14]">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-[#1E2734] font-mono text-[11px] text-[#64748B]">
                      <tr>
                        <th className="px-3 py-2">Callsign / Name</th>
                        <th className="px-3 py-2">IP Address</th>
                        <th className="px-3 py-2">Bridge</th>
                        <th className="px-3 py-2">Connected</th>
                        <th className="px-3 py-2 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#1E2734] font-mono">
                      {(publicAudioAdmin?.activeListeners ?? []).map((listener) => (
                        <tr key={listener.id} className="text-[#CBD5E1]">
                          <td className="px-3 py-2 font-semibold text-[#EEF2F6]">
                            {listener.name}
                          </td>
                          <td className="px-3 py-2 text-[#38BDF8] tabular-nums">
                            {listener.ip}
                          </td>
                          <td className="px-3 py-2">{listener.bridgeName}</td>
                          <td className="px-3 py-2 text-[#94A3B8] tabular-nums">
                            {new Date(listener.startedAt).toLocaleTimeString([], {
                              hour: '2-digit',
                              minute: '2-digit',
                              second: '2-digit',
                            })}
                          </td>
                          <td className="px-3 py-2 text-right whitespace-nowrap space-x-1.5">
                            <button
                              type="button"
                              onClick={() => void handleKickPublicListener(listener.id, listener.name)}
                              className="inline-flex items-center gap-1 rounded border border-[#334155] bg-[#11161D] px-2 py-1 text-[11px] text-[#CBD5E1] hover:border-[#F59E0B] hover:text-[#FCD34D] cursor-pointer"
                            >
                              <UserX className="h-3 w-3" />
                              <span>Disconnect</span>
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                void handleBlockPublicListener(
                                  'ip',
                                  listener.ip,
                                  `Blocked from active session (${listener.name})`
                                )
                              }
                              className="inline-flex items-center gap-1 rounded border border-[#EF4444]/40 bg-[#261216] px-2 py-1 text-[11px] text-[#FCA5A5] hover:border-[#EF4444] cursor-pointer"
                            >
                              <Ban className="h-3 w-3" />
                              <span>Block IP</span>
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {/* Blocklist Manager */}
            <div className="space-y-3 border-t border-[#1E2734] pt-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-mono text-xs font-semibold text-[#EEF2F6]">
                  Blocked Users ({publicAudioAdmin?.blocked.length ?? 0})
                </span>
                <span className="font-mono text-[11px] text-[#64748B]">
                  Blocks immediately disconnect active streams &amp; reject future connections
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
                <select
                  aria-label="Block rule type"
                  value={blockType}
                  onChange={(e) => setBlockType(e.target.value === 'callsign' ? 'callsign' : 'ip')}
                  className="sm:col-span-3 rounded-md border border-[#222B38] bg-[#0B0F14] px-2.5 py-2 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                >
                  <option value="ip">Block IP Address</option>
                  <option value="callsign">Block Callsign / Name</option>
                </select>
                <input
                  type="text"
                  value={blockValue}
                  onChange={(e) => setBlockValue(e.target.value)}
                  placeholder={blockType === 'ip' ? 'e.g. 203.0.113.42' : 'e.g. N0CALL'}
                  className="sm:col-span-4 rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] placeholder:text-[#64748B] focus:border-[#38BDF8] focus:outline-none"
                />
                <input
                  type="text"
                  value={blockReason}
                  onChange={(e) => setBlockReason(e.target.value)}
                  placeholder="Optional reason"
                  className="sm:col-span-3 rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 text-xs text-[#EEF2F6] placeholder:text-[#64748B] focus:border-[#38BDF8] focus:outline-none"
                />
                <button
                  type="button"
                  disabled={blockSubmitting || !blockValue.trim()}
                  onClick={() => void handleBlockPublicListener(blockType, blockValue, blockReason)}
                  className="sm:col-span-2 inline-flex items-center justify-center gap-1.5 rounded-md border border-[#EF4444]/50 bg-[#261216] px-3 py-2 text-xs font-semibold text-[#FCA5A5] hover:border-[#EF4444] hover:bg-[#33161C] disabled:opacity-50 cursor-pointer"
                >
                  <Ban className="h-3.5 w-3.5" />
                  <span>Block</span>
                </button>
              </div>

              {(publicAudioAdmin?.blocked ?? []).length > 0 && (
                <div className="divide-y divide-[#1E2734] rounded-md border border-[#1E2734] bg-[#0B0F14]">
                  {(publicAudioAdmin?.blocked ?? []).map((entry) => (
                    <div
                      key={entry.id}
                      className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs"
                    >
                      <div className="flex flex-wrap items-center gap-2 font-mono">
                        <span className="rounded border border-[#EF4444]/40 bg-[#261216] px-1.5 py-0.5 text-[10px] uppercase text-[#FCA5A5]">
                          {entry.type}
                        </span>
                        <span className="font-semibold text-[#EEF2F6]">{entry.value}</span>
                        {entry.reason && (
                          <span className="font-sans text-[#94A3B8]">— {entry.reason}</span>
                        )}
                        <span className="text-[10px] text-[#64748B]">
                          ({new Date(entry.blockedAt).toLocaleDateString()})
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleUnblockPublicListener(entry.id, entry.value)}
                        className="inline-flex items-center gap-1 rounded border border-[#222B38] bg-[#11161D] px-2.5 py-1 text-[11px] text-[#CBD5E1] hover:border-[#22C55E] hover:text-[#4ADE80] cursor-pointer"
                      >
                        <Trash2 className="h-3 w-3" />
                        <span>Unblock</span>
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* 5-Day Listener History Log */}
            <div className="space-y-2.5 border-t border-[#1E2734] pt-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Clock className="h-3.5 w-3.5 text-[#38BDF8]" />
                  <span className="font-mono text-xs font-semibold text-[#EEF2F6]">
                    5-Day Listener Log ({publicAudioAdmin?.logs.length ?? 0} sessions)
                  </span>
                </div>
                {(publicAudioAdmin?.logs ?? []).length > 0 && (
                  <button
                    type="button"
                    onClick={() => void handleClearPublicAudioLogs()}
                    className="inline-flex items-center gap-1 rounded border border-[#222B38] bg-[#0B0F14] px-2.5 py-1 text-[11px] text-[#94A3B8] hover:border-[#EF4444]/50 hover:text-[#FCA5A5] cursor-pointer"
                  >
                    <Trash2 className="h-3 w-3" />
                    <span>Clear History</span>
                  </button>
                )}
              </div>

              {(publicAudioAdmin?.logs ?? []).length === 0 ? (
                <div className="rounded-md border border-[#1E2734] bg-[#0B0F14] px-4 py-3 text-xs text-[#64748B]">
                  No public audio listener sessions logged in the past 5 days.
                </div>
              ) : (
                <div className="max-h-72 overflow-y-auto overflow-x-auto rounded-md border border-[#1E2734] bg-[#0B0F14]">
                  <table className="w-full text-left text-xs">
                    <thead className="sticky top-0 bg-[#0E131B] border-b border-[#1E2734] font-mono text-[11px] text-[#64748B]">
                      <tr>
                        <th className="px-3 py-2">Date / Time</th>
                        <th className="px-3 py-2">Callsign / Name</th>
                        <th className="px-3 py-2">IP Address</th>
                        <th className="px-3 py-2">Bridge</th>
                        <th className="px-3 py-2">Duration</th>
                        <th className="px-3 py-2">Status</th>
                        <th className="px-3 py-2 text-right">Moderate</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#1E2734] font-mono">
                      {(publicAudioAdmin?.logs ?? []).map((entry) => {
                        const mins = Math.floor(entry.durationSec / 60);
                        const secs = entry.durationSec % 60;
                        const durText = mins > 0 ? `${mins}m ${secs}s` : `${secs}s`;
                        const statusColor =
                          entry.status === 'active'
                            ? 'text-[#4ADE80]'
                            : entry.status === 'blocked' || entry.status === 'kicked'
                            ? 'text-[#FCA5A5]'
                            : entry.status === 'timeout'
                            ? 'text-[#FCD34D]'
                            : 'text-[#94A3B8]';
                        return (
                          <tr key={entry.id} className="text-[#CBD5E1]">
                            <td className="px-3 py-2 text-[#94A3B8] whitespace-nowrap tabular-nums">
                              {new Date(entry.connectedAt).toLocaleString([], {
                                month: 'short',
                                day: 'numeric',
                                hour: '2-digit',
                                minute: '2-digit',
                              })}
                            </td>
                            <td className="px-3 py-2 font-semibold text-[#EEF2F6]">
                              {entry.name}
                            </td>
                            <td className="px-3 py-2 text-[#38BDF8] tabular-nums">
                              {entry.ip}
                            </td>
                            <td className="px-3 py-2">{entry.bridgeName}</td>
                            <td className="px-3 py-2 tabular-nums text-[#94A3B8]">{durText}</td>
                            <td className={`px-3 py-2 uppercase text-[10px] ${statusColor}`}>
                              {entry.status}
                            </td>
                            <td className="px-3 py-2 text-right whitespace-nowrap space-x-1">
                              <button
                                type="button"
                                onClick={() =>
                                  void handleBlockPublicListener(
                                    'ip',
                                    entry.ip,
                                    `Blocked from 5-day log (${entry.name})`
                                  )
                                }
                                title={`Block IP ${entry.ip}`}
                                className="rounded border border-[#222B38] bg-[#11161D] px-2 py-0.5 text-[10px] text-[#FCA5A5] hover:border-[#EF4444] cursor-pointer"
                              >
                                Block IP
                              </button>
                              {entry.name && entry.name !== 'Anonymous' && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    void handleBlockPublicListener(
                                      'callsign',
                                      entry.name,
                                      `Blocked from 5-day log (${entry.ip})`
                                    )
                                  }
                                  title={`Block Callsign/Name ${entry.name}`}
                                  className="rounded border border-[#222B38] bg-[#11161D] px-2 py-0.5 text-[10px] text-[#CBD5E1] hover:border-[#F59E0B] hover:text-[#FCD34D] cursor-pointer"
                                >
                                  Block Name
                                </button>
                              )}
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

          {/* Enable + Personal vs Club Mode + Identity */}
          <div className="rounded-md border border-[#222B38] bg-[#11161D] p-5 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#1E2734] pb-4">
              <label className="flex items-center gap-2.5 text-xs font-medium text-[#EEF2F6] cursor-pointer">
                <input
                  type="checkbox"
                  checked={draftLanding.enabled}
                  onChange={(e) =>
                    setDraftLanding((prev) => ({ ...prev, enabled: e.target.checked }))
                  }
                  className="h-4 w-4 accent-[#0284C7] cursor-pointer"
                />
                <span>Enable public portal at root URL (visitors see Dashboard / Page Info before Sign In)</span>
              </label>

              <div className="inline-flex rounded-md border border-[#222B38] bg-[#0B0F14] p-0.5">
                <button
                  type="button"
                  onClick={() => setDraftLanding((prev) => ({ ...prev, mode: 'club' }))}
                  className={`inline-flex items-center gap-1.5 rounded px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                    draftLanding.mode === 'club'
                      ? 'bg-[#17202D] text-[#38BDF8]'
                      : 'text-[#94A3B8] hover:text-[#EEF2F6]'
                  }`}
                >
                  <Users className="h-3.5 w-3.5" />
                  <span>Ham Radio Club</span>
                </button>
                <button
                  type="button"
                  onClick={() => setDraftLanding((prev) => ({ ...prev, mode: 'personal' }))}
                  className={`inline-flex items-center gap-1.5 rounded px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                    draftLanding.mode === 'personal'
                      ? 'bg-[#17202D] text-[#38BDF8]'
                      : 'text-[#94A3B8] hover:text-[#EEF2F6]'
                  }`}
                >
                  <Radio className="h-3.5 w-3.5" />
                  <span>Personal Station</span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="md:col-span-2">
                <label className="block text-xs text-[#94A3B8]">
                  {draftLanding.mode === 'club' ? 'Club Name / Page Title' : 'Station Title'}
                </label>
                <input
                  type="text"
                  value={draftLanding.siteTitle}
                  onChange={(e) =>
                    setDraftLanding((prev) => ({ ...prev, siteTitle: e.target.value }))
                  }
                  placeholder={
                    draftLanding.mode === 'club'
                      ? station.clubName || 'Summit Valley Amateur Radio Club'
                      : station.callsign
                      ? `${station.callsign} Amateur Radio Station`
                      : 'W1AW Personal Station'
                  }
                  className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs text-[#94A3B8]">Primary Callsign</label>
                <input
                  type="text"
                  value={draftLanding.callsign}
                  onChange={(e) =>
                    setDraftLanding((prev) => ({
                      ...prev,
                      callsign: e.target.value.toUpperCase(),
                    }))
                  }
                  placeholder={station.callsign || 'W1AW'}
                  className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] uppercase focus:border-[#38BDF8] focus:outline-none"
                />
              </div>

              <div className="md:col-span-3">
                <label className="block text-xs text-[#94A3B8]">Hero Tagline</label>
                <input
                  type="text"
                  value={draftLanding.tagline}
                  onChange={(e) =>
                    setDraftLanding((prev) => ({ ...prev, tagline: e.target.value }))
                  }
                  placeholder="VHF/UHF Repeaters, AllStarLink 3 & Digital Voice Linking"
                  className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs text-[#94A3B8]">City / Region</label>
                <input
                  type="text"
                  value={draftLanding.location}
                  onChange={(e) =>
                    setDraftLanding((prev) => ({ ...prev, location: e.target.value }))
                  }
                  placeholder={station.location || 'Denver, CO'}
                  className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs text-[#94A3B8]">Maidenhead Grid Square</label>
                <input
                  type="text"
                  value={draftLanding.gridSquare}
                  onChange={(e) =>
                    setDraftLanding((prev) => ({
                      ...prev,
                      gridSquare: e.target.value.toUpperCase(),
                    }))
                  }
                  placeholder={station.gridSquare || 'DM79'}
                  className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] uppercase focus:border-[#38BDF8] focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs text-[#94A3B8]">
                  {draftLanding.mode === 'club' ? 'Club Meeting Info' : 'Operating Hours / Notes'}
                </label>
                <input
                  type="text"
                  value={draftLanding.meetingInfo}
                  onChange={(e) =>
                    setDraftLanding((prev) => ({ ...prev, meetingInfo: e.target.value }))
                  }
                  placeholder={
                    draftLanding.mode === 'club'
                      ? '2nd Thursday at 19:00 Local'
                      : 'Open to all licensed amateurs'
                  }
                  className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs text-[#94A3B8]">Public Contact Email</label>
                <input
                  type="email"
                  value={draftLanding.contactEmail}
                  onChange={(e) =>
                    setDraftLanding((prev) => ({ ...prev, contactEmail: e.target.value }))
                  }
                  placeholder="info@club.org"
                  className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                />
              </div>

              <div className="md:col-span-2">
                <label className="block text-xs text-[#94A3B8]">
                  External Website URL (https://)
                </label>
                <input
                  type="url"
                  value={draftLanding.websiteUrl}
                  onChange={(e) =>
                    setDraftLanding((prev) => ({ ...prev, websiteUrl: e.target.value }))
                  }
                  placeholder="https://example.org"
                  className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                />
              </div>

              <div className="md:col-span-3">
                <label className="block text-xs text-[#94A3B8]">About Section Heading</label>
                <input
                  type="text"
                  value={draftLanding.aboutHeading}
                  onChange={(e) =>
                    setDraftLanding((prev) => ({ ...prev, aboutHeading: e.target.value }))
                  }
                  placeholder={draftLanding.mode === 'club' ? 'About the Club' : 'About This Station'}
                  className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                />
              </div>

              <div className="md:col-span-3">
                <label className="block text-xs text-[#94A3B8]">About Copy</label>
                <textarea
                  rows={4}
                  value={draftLanding.aboutText}
                  onChange={(e) =>
                    setDraftLanding((prev) => ({ ...prev, aboutText: e.target.value }))
                  }
                  className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 text-xs text-[#EEF2F6] leading-relaxed focus:border-[#38BDF8] focus:outline-none"
                />
              </div>
            </div>

            <label className="flex items-center gap-2.5 text-xs text-[#CBD5E1] cursor-pointer pt-1">
              <input
                type="checkbox"
                checked={draftLanding.showLiveStatus}
                onChange={(e) =>
                  setDraftLanding((prev) => ({ ...prev, showLiveStatus: e.target.checked }))
                }
                className="h-4 w-4 accent-[#0284C7] cursor-pointer"
              />
              <span>
                Display safe public summary of configured ASL3 nodes, bridged digital modes, and reflectors (never exposes passwords, tokens, or private IPs)
              </span>
            </label>
          </div>

          {/* Custom Editable Page Info Sections */}
          <div className="rounded-md border border-[#222B38] bg-[#11161D] p-5 space-y-4">
            <div className="flex items-center justify-between gap-3">
              <div className="space-y-0.5">
                <div className="flex items-center gap-2 text-sm font-semibold text-[#EEF2F6]">
                  <FileText className="h-4 w-4 text-[#38BDF8]" />
                  <span>Editable Page Info Sections</span>
                </div>
                <p className="text-xs text-[#94A3B8]">
                  Add custom text sections (DTMF commands, linking instructions, DMR talkgroups, club rules, or site specs). Displayed on both the Live Dashboard and Station Info page.
                </p>
              </div>
              <button
                type="button"
                onClick={addInfoBlock}
                className="inline-flex items-center gap-1.5 rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-1.5 text-xs text-[#CBD5E1] hover:border-[#38BDF8] hover:text-[#EEF2F6] shrink-0 cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5 text-[#38BDF8]" />
                <span>Add Info Section</span>
              </button>
            </div>

            {(draftLanding.infoBlocks ?? []).length === 0 ? (
              <p className="text-xs text-[#64748B]">
                No custom info sections yet. Click &ldquo;Add Info Section&rdquo; to publish editable station notes, DTMF codes, or operating guidelines.
              </p>
            ) : (
              <div className="space-y-3">
                {(draftLanding.infoBlocks ?? []).map((block) => (
                  <div
                    key={block.id}
                    className="rounded border border-[#1E2734] bg-[#0B0F14] p-3.5 space-y-2.5"
                  >
                    <div className="flex items-center gap-2.5">
                      <input
                        type="text"
                        value={block.title}
                        onChange={(e) => updateInfoBlock(block.id, { title: e.target.value })}
                        placeholder="Section Heading (e.g., DTMF Commands or Linking Guide)"
                        className="flex-1 rounded border border-[#222B38] bg-[#11161D] px-3 py-1.5 text-xs font-medium text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => removeInfoBlock(block.id)}
                        aria-label="Remove info section"
                        className="inline-flex items-center justify-center rounded border border-[#222B38] bg-[#11161D] px-2.5 py-1.5 text-xs text-[#94A3B8] hover:border-[#DC2626] hover:text-[#FCA5A5] cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                    <textarea
                      rows={4}
                      value={block.body}
                      onChange={(e) => updateInfoBlock(block.id, { body: e.target.value })}
                      placeholder="Write your public station info here. Line breaks are preserved."
                      className="w-full rounded border border-[#222B38] bg-[#11161D] px-3 py-2 text-xs text-[#EEF2F6] leading-relaxed focus:border-[#38BDF8] focus:outline-none"
                    />
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Repeater Directory Editor */}
          <div className="rounded-md border border-[#222B38] bg-[#11161D] p-5 space-y-4">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold text-[#EEF2F6]">Repeater &amp; Node Directory</h3>
                <p className="text-xs text-[#94A3B8]">
                  Published in the public frequency table on your landing page.
                </p>
              </div>
              <button
                type="button"
                onClick={addRepeaterRow}
                className="inline-flex items-center gap-1.5 rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-1.5 text-xs text-[#CBD5E1] hover:border-[#38BDF8] hover:text-[#EEF2F6] cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5 text-[#38BDF8]" />
                <span>Add Repeater</span>
              </button>
            </div>

            {draftLanding.repeaters.length === 0 ? (
              <p className="text-xs text-[#64748B]">
                No repeaters added yet. Click &ldquo;Add Repeater&rdquo; to publish VHF/UHF frequencies and ASL node numbers.
              </p>
            ) : (
              <div className="space-y-3">
                {draftLanding.repeaters.map((rpt) => (
                  <div
                    key={rpt.id}
                    className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-8 gap-2.5 rounded border border-[#1E2734] bg-[#0B0F14] p-3"
                  >
                    <input
                      type="text"
                      value={rpt.label}
                      onChange={(e) => updateRepeaterRow(rpt.id, { label: e.target.value })}
                      placeholder="Label (2m Main)"
                      className="rounded border border-[#222B38] bg-[#11161D] px-2.5 py-1.5 text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                    />
                    <input
                      type="text"
                      value={rpt.frequency}
                      onChange={(e) => updateRepeaterRow(rpt.id, { frequency: e.target.value })}
                      placeholder="146.940 MHz"
                      className="rounded border border-[#222B38] bg-[#11161D] px-2.5 py-1.5 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                    />
                    <input
                      type="text"
                      value={rpt.offset}
                      onChange={(e) => updateRepeaterRow(rpt.id, { offset: e.target.value })}
                      placeholder="-0.600"
                      className="rounded border border-[#222B38] bg-[#11161D] px-2.5 py-1.5 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                    />
                    <input
                      type="text"
                      value={rpt.tone}
                      onChange={(e) => updateRepeaterRow(rpt.id, { tone: e.target.value })}
                      placeholder="100.0 Hz"
                      className="rounded border border-[#222B38] bg-[#11161D] px-2.5 py-1.5 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                    />
                    <input
                      type="text"
                      value={rpt.mode}
                      onChange={(e) => updateRepeaterRow(rpt.id, { mode: e.target.value })}
                      placeholder="FM / YSF"
                      className="rounded border border-[#222B38] bg-[#11161D] px-2.5 py-1.5 text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                    />
                    <input
                      type="text"
                      value={rpt.nodeNumber}
                      onChange={(e) => updateRepeaterRow(rpt.id, { nodeNumber: e.target.value })}
                      placeholder="ASL Node #"
                      className="rounded border border-[#222B38] bg-[#11161D] px-2.5 py-1.5 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                    />
                    <input
                      type="text"
                      value={rpt.location}
                      onChange={(e) => updateRepeaterRow(rpt.id, { location: e.target.value })}
                      placeholder="Site / Notes"
                      className="rounded border border-[#222B38] bg-[#11161D] px-2.5 py-1.5 text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => removeRepeaterRow(rpt.id)}
                      aria-label="Remove repeater"
                      className="inline-flex items-center justify-center rounded border border-[#222B38] bg-[#11161D] px-2.5 py-1.5 text-xs text-[#94A3B8] hover:border-[#DC2626] hover:text-[#FCA5A5] cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Weekly Nets Editor */}
          <div className="rounded-md border border-[#222B38] bg-[#11161D] p-5 space-y-4">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold text-[#EEF2F6]">Net Schedule</h3>
                <p className="text-xs text-[#94A3B8]">
                  Regular weekly nets, ARES/SKYWARN check-ins, or technical nets.
                </p>
              </div>
              <button
                type="button"
                onClick={addNetRow}
                className="inline-flex items-center gap-1.5 rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-1.5 text-xs text-[#CBD5E1] hover:border-[#38BDF8] hover:text-[#EEF2F6] cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5 text-[#38BDF8]" />
                <span>Add Net</span>
              </button>
            </div>

            {draftLanding.nets.length === 0 ? (
              <p className="text-xs text-[#64748B]">
                No nets listed yet. Click &ldquo;Add Net&rdquo; to publish your on-air net schedule.
              </p>
            ) : (
              <div className="space-y-3">
                {draftLanding.nets.map((netItem) => (
                  <div
                    key={netItem.id}
                    className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5 rounded border border-[#1E2734] bg-[#0B0F14] p-3"
                  >
                    <input
                      type="text"
                      value={netItem.name}
                      onChange={(e) => updateNetRow(netItem.id, { name: e.target.value })}
                      placeholder="Net Name"
                      className="rounded border border-[#222B38] bg-[#11161D] px-2.5 py-1.5 text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                    />
                    <input
                      type="text"
                      value={netItem.schedule}
                      onChange={(e) => updateNetRow(netItem.id, { schedule: e.target.value })}
                      placeholder="Tuesdays · 19:30 Local"
                      className="rounded border border-[#222B38] bg-[#11161D] px-2.5 py-1.5 text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                    />
                    <input
                      type="text"
                      value={netItem.frequencyOrNode}
                      onChange={(e) =>
                        updateNetRow(netItem.id, { frequencyOrNode: e.target.value })
                      }
                      placeholder="146.940 / ASL 55553"
                      className="rounded border border-[#222B38] bg-[#11161D] px-2.5 py-1.5 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                    />
                    <input
                      type="text"
                      value={netItem.netControl}
                      onChange={(e) => updateNetRow(netItem.id, { netControl: e.target.value })}
                      placeholder="Net Control (Callsign)"
                      className="rounded border border-[#222B38] bg-[#11161D] px-2.5 py-1.5 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                    />
                    <input
                      type="text"
                      value={netItem.notes}
                      onChange={(e) => updateNetRow(netItem.id, { notes: e.target.value })}
                      placeholder="Notes"
                      className="rounded border border-[#222B38] bg-[#11161D] px-2.5 py-1.5 text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => removeNetRow(netItem.id)}
                      aria-label="Remove net"
                      className="inline-flex items-center justify-center rounded border border-[#222B38] bg-[#11161D] px-2.5 py-1.5 text-xs text-[#94A3B8] hover:border-[#DC2626] hover:text-[#FCA5A5] cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* External Links Editor */}
          <div className="rounded-md border border-[#222B38] bg-[#11161D] p-5 space-y-4">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold text-[#EEF2F6]">Station / Club Links</h3>
                <p className="text-xs text-[#94A3B8]">
                  Helpful links such as QRZ page, RepeaterBook, AllStarLink stats, or club calendar.
                </p>
              </div>
              <button
                type="button"
                onClick={addLinkRow}
                className="inline-flex items-center gap-1.5 rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-1.5 text-xs text-[#CBD5E1] hover:border-[#38BDF8] hover:text-[#EEF2F6] cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5 text-[#38BDF8]" />
                <span>Add Link</span>
              </button>
            </div>

            {draftLanding.links.length === 0 ? (
              <p className="text-xs text-[#64748B]">
                No external links added yet. Only <code className="font-mono">http://</code> and <code className="font-mono">https://</code> links are accepted.
              </p>
            ) : (
              <div className="space-y-3">
                {draftLanding.links.map((item) => (
                  <div
                    key={item.id}
                    className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 rounded border border-[#1E2734] bg-[#0B0F14] p-3"
                  >
                    <input
                      type="text"
                      value={item.label}
                      onChange={(e) => updateLinkRow(item.id, { label: e.target.value })}
                      placeholder="Link Title"
                      className="rounded border border-[#222B38] bg-[#11161D] px-2.5 py-1.5 text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                    />
                    <input
                      type="url"
                      value={item.url}
                      onChange={(e) => updateLinkRow(item.id, { url: e.target.value })}
                      placeholder="https://www.qrz.com/db/W1AW"
                      className="rounded border border-[#222B38] bg-[#11161D] px-2.5 py-1.5 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                    />
                    <input
                      type="text"
                      value={item.description}
                      onChange={(e) => updateLinkRow(item.id, { description: e.target.value })}
                      placeholder="Short description"
                      className="rounded border border-[#222B38] bg-[#11161D] px-2.5 py-1.5 text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => removeLinkRow(item.id)}
                      aria-label="Remove link"
                      className="inline-flex items-center justify-center rounded border border-[#222B38] bg-[#11161D] px-2.5 py-1.5 text-xs text-[#94A3B8] hover:border-[#DC2626] hover:text-[#FCA5A5] cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* SUB-TAB 4: 1.c Side-by-Side Live Demo Server                          */}
      {/* ===================================================================== */}
      {subTab === 'demo' && !standaloneLandingOnly && (
        <div className="space-y-6">
          {/* Status & Service Controls */}
          <div className="rounded-md border border-[#222B38] bg-[#11161D] p-5 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <div className="flex items-center gap-2.5">
                  <Play className="h-4 w-4 text-[#F59E0B]" />
                  <h2 className="text-sm font-semibold text-[#EEF2F6]">
                    Side-by-Side Live Demo Server
                  </h2>
                  <span
                    className={`rounded border px-2 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider ${
                      demoStatus?.serviceStatus === 'running'
                        ? 'border-[#10B981]/40 bg-[#10B981]/10 text-[#6EE7B7]'
                        : demoStatus?.serviceStatus === 'error'
                        ? 'border-[#DC2626]/40 bg-[#DC2626]/10 text-[#FCA5A5]'
                        : 'border-[#334155] bg-[#0B0F14] text-[#94A3B8]'
                    }`}
                  >
                    {demoStatus?.serviceStatus === 'running'
                      ? 'Running'
                      : demoStatus?.serviceStatus === 'error'
                      ? 'Error'
                      : demoStatus?.serviceStatus === 'stopped'
                      ? 'Stopped'
                      : 'Not Installed'}
                  </span>
                </div>
                <p className="mt-1 text-xs text-[#94A3B8]">
                  Run an isolated, read-only Live Demo sandbox (<span className="font-mono text-[#CBD5E1]">dvswitch-webgui-demo.service</span>)
                  alongside your live production console on a separate port or subdomain—without touching
                  your live AllStarLink nodes, digital bridges, users, or configs.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {demoStatus?.serviceInstalled && demoStatus.serviceStatus !== 'running' && (
                  <button
                    type="button"
                    disabled={demoServiceBusy !== null || applyingDemo}
                    onClick={() => void handleDemoServiceAction('start')}
                    className="inline-flex items-center gap-1.5 rounded-md border border-[#10B981]/40 bg-[#10B981]/10 px-3 py-1.5 text-xs font-medium text-[#6EE7B7] hover:bg-[#10B981]/20 disabled:opacity-50 cursor-pointer"
                  >
                    <Play className="h-3.5 w-3.5" />
                    <span>{demoServiceBusy === 'start' ? 'Starting...' : 'Start'}</span>
                  </button>
                )}
                {demoStatus?.serviceStatus === 'running' && (
                  <>
                    <button
                      type="button"
                      disabled={demoServiceBusy !== null || applyingDemo}
                      onClick={() => void handleDemoServiceAction('restart')}
                      className="inline-flex items-center gap-1.5 rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-1.5 text-xs font-medium text-[#CBD5E1] hover:border-[#38BDF8] hover:text-[#EEF2F6] disabled:opacity-50 cursor-pointer"
                    >
                      <RotateCw className={`h-3.5 w-3.5 ${demoServiceBusy === 'restart' ? 'animate-spin' : ''}`} />
                      <span>Restart</span>
                    </button>
                    <button
                      type="button"
                      disabled={demoServiceBusy !== null || applyingDemo}
                      onClick={() => void handleDemoServiceAction('stop')}
                      className="inline-flex items-center gap-1.5 rounded-md border border-[#F59E0B]/40 bg-[#F59E0B]/10 px-3 py-1.5 text-xs font-medium text-[#FCD34D] hover:bg-[#F59E0B]/20 disabled:opacity-50 cursor-pointer"
                    >
                      <Square className="h-3.5 w-3.5" />
                      <span>{demoServiceBusy === 'stop' ? 'Stopping...' : 'Stop'}</span>
                    </button>
                  </>
                )}
                {demoStatus?.serviceInstalled && (
                  <button
                    type="button"
                    disabled={demoServiceBusy !== null || applyingDemo}
                    onClick={() => void handleDemoServiceAction('uninstall')}
                    className="inline-flex items-center gap-1.5 rounded-md border border-[#DC2626]/40 bg-[#261114] px-3 py-1.5 text-xs font-medium text-[#FCA5A5] hover:bg-[#DC2626]/20 disabled:opacity-50 cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    <span>{demoServiceBusy === 'uninstall' ? 'Removing...' : 'Uninstall'}</span>
                  </button>
                )}
              </div>
            </div>

            {/* Side-by-Side Port & URL Strip */}
            <div className="grid gap-3 md:grid-cols-3">
              <div className="rounded-md border border-[#1E2734] bg-[#0B0F14] px-3.5 py-3">
                <div className="text-[11px] text-[#64748B]">Live Production Console</div>
                <div className="mt-1 font-mono text-xs text-[#EEF2F6]">
                  HTTP :{demoStatus?.livePort ?? detection?.backendPort ?? 8081} · HTTPS :
                  {demoStatus?.liveHttpsPort ?? 8443}
                </div>
                <div className="mt-0.5 text-[11px] text-[#94A3B8]">
                  Runs independently from the demo sandbox
                </div>
              </div>

              <div className="rounded-md border border-[#1E2734] bg-[#0B0F14] px-3.5 py-3">
                <div className="text-[11px] text-[#64748B]">Demo Service Process</div>
                <div className="mt-1 font-mono text-xs text-[#EEF2F6]">
                  {demoStatus?.serviceUnit ?? 'dvswitch-webgui-demo.service'}
                </div>
                <div className="mt-0.5 font-mono text-[11px] text-[#94A3B8]">
                  {demoStatus?.pid
                    ? `PID ${demoStatus.pid} · User ${demoStatus.config.runAsUser}`
                    : `User ${draftDemo.runAsUser} · ${demoStatus?.subState ?? 'not-installed'}`}
                </div>
              </div>

              <div className="rounded-md border border-[#1E2734] bg-[#0B0F14] px-3.5 py-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] text-[#64748B]">Live Demo URL</span>
                  {demoStatus?.demoUrl && (
                    <button
                      type="button"
                      onClick={() => void handleCopyDemoText('url', demoStatus.demoUrl)}
                      className="inline-flex items-center gap-1 text-[11px] text-[#38BDF8] hover:text-[#7DD3FC] cursor-pointer"
                    >
                      {copiedDemoKey === 'url' ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                      <span>{copiedDemoKey === 'url' ? 'Copied' : 'Copy'}</span>
                    </button>
                  )}
                </div>
                <div className="mt-1 font-mono text-xs text-[#FCD34D] truncate">
                  {demoStatus?.demoUrl ?? `http://${detection?.localIp ?? '127.0.0.1'}:${draftDemo.port}`}
                </div>
                <div className="mt-0.5 text-[11px] text-[#94A3B8]">
                  {draftDemo.domain
                    ? 'Routed over port 443 when Caddy SSL (1.a) is active'
                    : 'Direct port access (set a subdomain below for port 443 HTTPS)'}
                </div>
              </div>
            </div>
          </div>

          {/* Configuration Form */}
          <div className="rounded-md border border-[#222B38] bg-[#11161D] p-5 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#1E2734] pb-4">
              <div>
                <h3 className="text-sm font-semibold text-[#EEF2F6]">
                  Live Demo Server Configuration
                </h3>
                <p className="mt-0.5 text-xs text-[#94A3B8]">
                  Choose an unused port, OS isolation user, and optional HTTPS subdomain for your
                  public read-only demo instance.
                </p>
              </div>
              <label className="inline-flex items-center gap-2.5 text-xs font-medium text-[#EEF2F6] cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={draftDemo.enabled}
                  onChange={(e) =>
                    setDraftDemo((prev) => ({ ...prev, enabled: e.target.checked }))
                  }
                  className="h-4 w-4 accent-[#F59E0B] cursor-pointer"
                />
                <span>Enable Side-by-Side Live Demo Server</span>
              </label>
            </div>

            <div className="grid gap-4 md:grid-cols-2">
              <div>
                <label htmlFor="demo-port" className="block text-xs font-medium text-[#CBD5E1]">
                  Demo Server TCP Port
                </label>
                <input
                  id="demo-port"
                  type="number"
                  min={1024}
                  max={65535}
                  value={draftDemo.port}
                  onChange={(e) => {
                    const next = Number.parseInt(e.target.value, 10);
                    setDraftDemo((prev) => ({
                      ...prev,
                      port: Number.isFinite(next) ? next : 8085,
                    }));
                  }}
                  className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                />
                <p className="mt-1 text-[11px] text-[#64748B]">
                  Must differ from live WebGUI ports ({demoStatus?.livePort ?? 8081} /{' '}
                  {demoStatus?.liveHttpsPort ?? 8443}). Recommended: <span className="font-mono">8085</span>.
                </p>
              </div>

              <div>
                <label htmlFor="demo-bind" className="block text-xs font-medium text-[#CBD5E1]">
                  Network Bind Address
                </label>
                <select
                  id="demo-bind"
                  value={draftDemo.bindHost}
                  onChange={(e) =>
                    setDraftDemo((prev) => ({
                      ...prev,
                      bindHost: e.target.value === '127.0.0.1' ? '127.0.0.1' : '0.0.0.0',
                      openFirewallPort:
                        e.target.value === '127.0.0.1' ? false : prev.openFirewallPort,
                    }))
                  }
                  className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                >
                  <option value="0.0.0.0">0.0.0.0 — Direct LAN / Port Access</option>
                  <option value="127.0.0.1">127.0.0.1 — Localhost Only (Behind Caddy SSL 443)</option>
                </select>
                <p className="mt-1 text-[11px] text-[#64748B]">
                  Use <span className="font-mono">127.0.0.1</span> when publishing via a Caddy HTTPS
                  subdomain below.
                </p>
              </div>

              <div>
                <label htmlFor="demo-domain" className="block text-xs font-medium text-[#CBD5E1]">
                  Dedicated Demo Subdomain (Optional · Port 443 HTTPS)
                </label>
                <input
                  id="demo-domain"
                  type="text"
                  value={draftDemo.domain}
                  onChange={(e) =>
                    setDraftDemo((prev) => ({ ...prev, domain: e.target.value }))
                  }
                  placeholder="demo.k1abc.org"
                  className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                />
                <p className="mt-1 text-[11px] text-[#64748B]">
                  Point an A/AAAA DNS record to this server. When Caddy Port-443 SSL (tab 1.a) is
                  enabled, this subdomain automatically gets Let&apos;s Encrypt HTTPS.
                </p>
              </div>

              <div>
                <label htmlFor="demo-user" className="block text-xs font-medium text-[#CBD5E1]">
                  OS Isolation User (Non-Root)
                </label>
                <select
                  id="demo-user"
                  value={draftDemo.runAsUser}
                  onChange={(e) =>
                    setDraftDemo((prev) => ({
                      ...prev,
                      runAsUser: e.target.value === 'nobody' ? 'nobody' : 'www-data',
                    }))
                  }
                  className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                >
                  <option value="www-data">www-data (Recommended Debian service user)</option>
                  <option value="nobody">nobody (Minimal unprivileged account)</option>
                </select>
                <p className="mt-1 text-[11px] text-[#64748B]">
                  Enforces <span className="font-mono">ProtectSystem=strict</span>,{' '}
                  <span className="font-mono">NoNewPrivileges=true</span>, and zero Linux capabilities.
                </p>
              </div>
            </div>

            {draftDemo.bindHost === '0.0.0.0' && (
              <label className="flex items-start gap-2.5 rounded-md border border-[#1E2734] bg-[#0B0F14] px-3.5 py-3 text-xs text-[#CBD5E1] cursor-pointer">
                <input
                  type="checkbox"
                  checked={draftDemo.openFirewallPort}
                  onChange={(e) =>
                    setDraftDemo((prev) => ({ ...prev, openFirewallPort: e.target.checked }))
                  }
                  className="mt-0.5 h-4 w-4 accent-[#38BDF8] cursor-pointer"
                />
                <span>
                  <span className="font-medium text-[#EEF2F6]">
                    Open UFW TCP port {draftDemo.port} automatically
                  </span>
                  <span className="block text-[11px] text-[#94A3B8] mt-0.5">
                    Only needed if visitors connect directly to <span className="font-mono">:{draftDemo.port}</span>{' '}
                    without Caddy port-443 reverse proxy.
                  </span>
                </span>
              </label>
            )}

            {/* Action Buttons */}
            <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[#1E2734]">
              <div className="text-[11px] text-[#94A3B8]">
                {demoStatus?.config.lastAppliedAt
                  ? `Last applied: ${new Date(demoStatus.config.lastAppliedAt).toLocaleString()}`
                  : 'Not yet installed on this host.'}
              </div>
              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  disabled={savingDemo || applyingDemo}
                  onClick={() => void handleSaveDemoDraft()}
                  className="inline-flex items-center gap-1.5 rounded-md border border-[#222B38] bg-[#0B0F14] px-3.5 py-2 text-xs font-medium text-[#CBD5E1] hover:border-[#38BDF8] hover:text-[#EEF2F6] disabled:opacity-50 cursor-pointer"
                >
                  <Save className="h-3.5 w-3.5" />
                  <span>{savingDemo ? 'Saving...' : 'Save Draft'}</span>
                </button>
                <button
                  type="button"
                  disabled={applyingDemo || savingDemo}
                  onClick={() => void handleApplyDemoServer(true)}
                  className="inline-flex items-center gap-1.5 rounded-md bg-[#D97706] px-4 py-2 text-xs font-semibold text-white hover:bg-[#B45309] disabled:opacity-50 transition-colors cursor-pointer"
                >
                  <Play className="h-3.5 w-3.5" />
                  <span>
                    {applyingDemo
                      ? 'Applying Live Demo Server...'
                      : 'Install & Start Live Demo Server'}
                  </span>
                </button>
              </div>
            </div>

            {demoApplyResult && (
              <div
                className={`rounded-md border px-4 py-3 text-xs space-y-1.5 ${
                  demoApplyResult.ok
                    ? 'border-[#10B981]/40 bg-[#0D1F18] text-[#A7F3D0]'
                    : 'border-[#DC2626]/40 bg-[#261114] text-[#FCA5A5]'
                }`}
              >
                <div className="font-semibold">{demoApplyResult.message}</div>
                {demoApplyResult.steps.length > 0 && (
                  <ul className="list-disc pl-4 space-y-0.5 font-mono text-[11px] opacity-90">
                    {demoApplyResult.steps.map((step, idx) => (
                      <li key={idx}>{step}</li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>

          {/* Sandbox Security Summary */}
          <div className="rounded-md border border-[#F59E0B]/30 bg-[#11161D] p-5 space-y-3">
            <div className="flex items-center gap-2 text-xs font-semibold text-[#FCD34D]">
              <ShieldCheck className="h-4 w-4 text-[#F59E0B]" />
              <span>What Visitors Can &amp; Cannot Do in Live Demo Mode</span>
            </div>
            <div className="grid gap-4 md:grid-cols-2 text-xs">
              <div className="rounded-md border border-[#1E2734] bg-[#0B0F14] p-3.5 space-y-1.5">
                <div className="font-medium text-[#6EE7B7]">Allowed (Interactive Read-Only)</div>
                <ul className="list-disc pl-4 space-y-1 text-[#94A3B8]">
                  <li>Browse the Public Dashboard &amp; Station Info page</li>
                  <li>One-click entry into the Demo Console (no credentials needed)</li>
                  <li>Inspect sample N0DEMO bridges, ASL3 nodes, reflectors, &amp; menus</li>
                </ul>
              </div>
              <div className="rounded-md border border-[#1E2734] bg-[#0B0F14] p-3.5 space-y-1.5">
                <div className="font-medium text-[#FCA5A5]">Hard-Blocked on the Server</div>
                <ul className="list-disc pl-4 space-y-1 text-[#94A3B8]">
                  <li>AllStarLink node linking, macros, schedules, and Asterisk commands</li>
                  <li>Digital Talkgroup / Reflector tuning (DMR, YSF, P25, NXDN, D-STAR)</li>
                  <li>Live TX/PTT, RX audio streams, File Manager, Backups, &amp; Remote Control</li>
                  <li>Reading or modifying your live state, users, or listener log files</li>
                </ul>
              </div>
            </div>
          </div>

          {/* Generated Systemd Unit & Caddyfile Previews */}
          <div className="grid gap-5 lg:grid-cols-2">
            <div className="rounded-md border border-[#222B38] bg-[#11161D] p-4 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-semibold text-[#EEF2F6]">
                  <Terminal className="h-3.5 w-3.5 text-[#38BDF8]" />
                  <span>/etc/systemd/system/dvswitch-webgui-demo.service</span>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    void handleCopyDemoText('unit', demoStatus?.unitFilePreview ?? '')
                  }
                  className="inline-flex items-center gap-1 rounded border border-[#222B38] bg-[#0B0F14] px-2 py-1 text-[11px] text-[#CBD5E1] hover:border-[#38BDF8] cursor-pointer"
                >
                  {copiedDemoKey === 'unit' ? <Check className="h-3 w-3 text-[#10B981]" /> : <Copy className="h-3 w-3" />}
                  <span>{copiedDemoKey === 'unit' ? 'Copied' : 'Copy'}</span>
                </button>
              </div>
              <pre className="overflow-x-auto rounded border border-[#1E2734] bg-[#0B0F14] p-3 font-mono text-[11px] leading-relaxed text-[#CBD5E1]">
                {demoStatus?.unitFilePreview ?? '# Loading systemd unit preview...'}
              </pre>
            </div>

            <div className="space-y-5">
              <div className="rounded-md border border-[#222B38] bg-[#11161D] p-4 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-semibold text-[#EEF2F6]">
                    <Lock className="h-3.5 w-3.5 text-[#38BDF8]" />
                    <span>Caddy Reverse Proxy Block (Port 443 HTTPS)</span>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      void handleCopyDemoText('caddy', demoStatus?.caddyBlockPreview ?? '')
                    }
                    className="inline-flex items-center gap-1 rounded border border-[#222B38] bg-[#0B0F14] px-2 py-1 text-[11px] text-[#CBD5E1] hover:border-[#38BDF8] cursor-pointer"
                  >
                    {copiedDemoKey === 'caddy' ? <Check className="h-3 w-3 text-[#10B981]" /> : <Copy className="h-3 w-3" />}
                    <span>{copiedDemoKey === 'caddy' ? 'Copied' : 'Copy'}</span>
                  </button>
                </div>
                <pre className="overflow-x-auto rounded border border-[#1E2734] bg-[#0B0F14] p-3 font-mono text-[11px] leading-relaxed text-[#CBD5E1]">
                  {demoStatus?.caddyBlockPreview ?? '# Configure a Demo Subdomain above to generate a Caddy block.'}
                </pre>
              </div>

              <div className="rounded-md border border-[#222B38] bg-[#11161D] p-4 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-semibold text-[#EEF2F6]">
                    <FileText className="h-3.5 w-3.5 text-[#38BDF8]" />
                    <span>Manual Debian 13 CLI Commands</span>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      void handleCopyDemoText('cmds', demoStatus?.manualCommands ?? '')
                    }
                    className="inline-flex items-center gap-1 rounded border border-[#222B38] bg-[#0B0F14] px-2 py-1 text-[11px] text-[#CBD5E1] hover:border-[#38BDF8] cursor-pointer"
                  >
                    {copiedDemoKey === 'cmds' ? <Check className="h-3 w-3 text-[#10B981]" /> : <Copy className="h-3 w-3" />}
                    <span>{copiedDemoKey === 'cmds' ? 'Copied' : 'Copy'}</span>
                  </button>
                </div>
                <pre className="overflow-x-auto rounded border border-[#1E2734] bg-[#0B0F14] p-3 font-mono text-[11px] leading-relaxed text-[#CBD5E1]">
                  {demoStatus?.manualCommands ?? ''}
                </pre>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
