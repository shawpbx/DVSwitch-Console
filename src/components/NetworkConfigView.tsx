import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Cable,
  CheckCircle2,
  Download,
  Eye,
  EyeOff,
  Globe,
  Lock,
  LockOpen,
  Network,
  Power,
  Radio,
  RefreshCw,
  Save,
  Search,
  Settings2,
  Trash2,
  Wifi,
  WifiOff,
} from 'lucide-react';
import type {
  NetworkActionResult,
  NetworkInterfaceInfo,
  NetworkIpMethod,
  NetworkStatusResponse,
  WifiAccessPoint,
  WifiApBand,
} from '../types/dvswitch';
import { authFetch } from '../lib/auth';

interface NetworkConfigViewProps {
  onNotice?: (message: string) => void;
  onRefreshSnapshot?: () => void | Promise<void>;
}

const COMMON_WIFI_COUNTRIES = [
  { code: 'US', label: 'US — United States' },
  { code: 'CA', label: 'CA — Canada' },
  { code: 'GB', label: 'GB — United Kingdom' },
  { code: 'AU', label: 'AU — Australia' },
  { code: 'NZ', label: 'NZ — New Zealand' },
  { code: 'DE', label: 'DE — Germany' },
  { code: 'FR', label: 'FR — France' },
  { code: 'ES', label: 'ES — Spain' },
  { code: 'IT', label: 'IT — Italy' },
  { code: 'NL', label: 'NL — Netherlands' },
  { code: 'SE', label: 'SE — Sweden' },
  { code: 'JP', label: 'JP — Japan' },
  { code: 'MX', label: 'MX — Mexico' },
  { code: 'BR', label: 'BR — Brazil' },
];

function prefixToSubnetMask(prefix: number): string {
  if (!Number.isInteger(prefix) || prefix < 0 || prefix > 32) return '';
  const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
  return [
    (mask >>> 24) & 255,
    (mask >>> 16) & 255,
    (mask >>> 8) & 255,
    mask & 255,
  ].join('.');
}

function SignalBars({ signal }: { signal: number }) {
  const level = signal >= 75 ? 4 : signal >= 55 ? 3 : signal >= 35 ? 2 : 1;
  const activeColor =
    signal >= 65
      ? 'bg-[#22C55E]'
      : signal >= 40
      ? 'bg-[#F59E0B]'
      : 'bg-[#EF4444]';

  return (
    <span
      className="inline-flex items-end gap-[2px] h-3.5"
      aria-label={`Signal ${signal}%`}
      title={`Signal ${signal}%`}
    >
      {[1, 2, 3, 4].map((bar) => (
        <span
          key={bar}
          className={`w-[3px] rounded-[1px] ${
            bar <= level ? activeColor : 'bg-[#263140]'
          }`}
          style={{ height: `${bar * 3 + 2}px` }}
        />
      ))}
    </span>
  );
}

interface InterfaceDraft {
  method: NetworkIpMethod;
  ipv4Address: string;
  ipv4Prefix: string;
  ipv4Gateway: string;
  dnsServers: string;
  autoconnect: boolean;
}

export function NetworkConfigView({
  onNotice,
  onRefreshSnapshot,
}: NetworkConfigViewProps) {
  const [status, setStatus] = useState<NetworkStatusResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);

  // Hostname & WiFi country inline inputs
  const [hostnameInput, setHostnameInput] = useState('');
  const [countryInput, setCountryInput] = useState('US');

  // WiFi Connect Form state
  const [wifiSsid, setWifiSsid] = useState('');
  const [wifiPassword, setWifiPassword] = useState('');
  const [showWifiPassword, setShowWifiPassword] = useState(false);
  const [wifiSecurity, setWifiSecurity] = useState<'wpa' | 'open'>('wpa');
  const [wifiHidden, setWifiHidden] = useState(false);
  const [wifiAutoconnect, setWifiAutoconnect] = useState(true);
  const [wifiPriority, setWifiPriority] = useState('10');
  const [wifiIpMethod, setWifiIpMethod] = useState<'dhcp' | 'static'>('dhcp');
  const [wifiStaticIp, setWifiStaticIp] = useState('');
  const [wifiStaticPrefix, setWifiStaticPrefix] = useState('24');
  const [wifiStaticGateway, setWifiStaticGateway] = useState('');
  const [wifiStaticDns, setWifiStaticDns] = useState('1.1.1.1, 8.8.8.8');

  // Saved profile forget confirmation
  const [confirmForgetProfile, setConfirmForgetProfile] = useState<string | null>(null);

  // Interface IPv4 editor state
  const [editingIface, setEditingIface] = useState<string | null>(null);
  const [ifaceDraft, setIfaceDraft] = useState<InterfaceDraft>({
    method: 'dhcp',
    ipv4Address: '',
    ipv4Prefix: '24',
    ipv4Gateway: '',
    dnsServers: '1.1.1.1, 8.8.8.8',
    autoconnect: true,
  });

  // Automatic AP Fallback (NetworkManager priority profile) form state
  const [apSsid, setApSsid] = useState('DVSwitch-Console');
  const [apSecurity, setApSecurity] = useState<'wpa' | 'open'>('open');
  const [apPassphrase, setApPassphrase] = useState('');
  const [showApPassphrase, setShowApPassphrase] = useState(false);
  const [apBand, setApBand] = useState<WifiApBand>('bg');
  const [apChannel, setApChannel] = useState('6');
  const [apIpv4, setApIpv4] = useState('10.42.0.1');
  const [apPrefix, setApPrefix] = useState('24');
  const [apHydrated, setApHydrated] = useState(false);

  const hydrateApForm = useCallback((next: NetworkStatusResponse, force = false) => {
    const ap = next.apFallback;
    if (!ap) return;
    if (!force && apHydrated) return;
    setApSsid(ap.ssid);
    setApSecurity(ap.security);
    setApBand(ap.band);
    setApChannel(String(ap.channel));
    setApIpv4(ap.ipv4Address);
    setApPrefix(String(ap.ipv4Prefix));
    setApHydrated(true);
  }, [apHydrated]);

  const applyStatusUpdate = useCallback((next: NetworkStatusResponse) => {
    setStatus(next);
    setHostnameInput((prev) => prev || next.hostname);
    if (next.wifiCountry) {
      setCountryInput(next.wifiCountry);
    }
    hydrateApForm(next, false);
  }, [hydrateApForm]);

  const fetchStatus = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await authFetch('/api/network/status');
      const data = (await res.json().catch(() => ({}))) as NetworkStatusResponse & {
        error?: string;
      };
      if (!res.ok) {
        throw new Error(data.error ?? `HTTP ${res.status}`);
      }
      setStatus(data);
      setHostnameInput(data.hostname);
      if (data.wifiCountry) {
        setCountryInput(data.wifiCountry);
      }
      if (data.apFallback) {
        setApSsid(data.apFallback.ssid);
        setApSecurity(data.apFallback.security);
        setApBand(data.apFallback.band);
        setApChannel(String(data.apFallback.channel));
        setApIpv4(data.apFallback.ipv4Address);
        setApPrefix(String(data.apFallback.ipv4Prefix));
        setApHydrated(true);
      }
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to load host network status.'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchStatus();
  }, [fetchStatus]);

  const busy = busyAction !== null;
  const wifiIface = status?.interfaces.find((i) => i.type === 'wifi') ?? null;

  const handleScanWifi = async () => {
    setBusyAction('wifi-scan');
    setError(null);
    try {
      const res = await authFetch('/api/network/wifi/scan', { method: 'POST' });
      const data = (await res.json().catch(() => ({}))) as NetworkActionResult;
      if (data.status) applyStatusUpdate(data.status);
      if (!res.ok || !data.ok) {
        setError(data.error ?? data.message ?? 'WiFi scan failed.');
      } else {
        onNotice?.(data.message);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'WiFi scan failed.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleToggleWifiRadio = async () => {
    if (!status) return;
    const nextEnabled = !status.wifiRadioEnabled;
    setBusyAction('wifi-radio');
    setError(null);
    try {
      const res = await authFetch('/api/network/wifi/radio', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: nextEnabled }),
      });
      const data = (await res.json().catch(() => ({}))) as NetworkActionResult;
      if (data.status) applyStatusUpdate(data.status);
      if (!res.ok || !data.ok) {
        setError(data.error ?? data.message ?? 'Failed to toggle WiFi radio.');
      } else {
        onNotice?.(data.message);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to toggle WiFi radio.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleSelectAccessPoint = (ap: WifiAccessPoint) => {
    setWifiSsid(ap.ssid);
    setWifiHidden(false);
    setWifiSecurity(ap.security.toLowerCase() === 'open' ? 'open' : 'wpa');
    setWifiPassword('');
    setError(null);
  };

  const handleConnectWifi = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!wifiSsid.trim()) {
      setError('Enter or select a WiFi SSID to connect.');
      return;
    }
    setBusyAction('wifi-connect');
    setError(null);
    try {
      const res = await authFetch('/api/network/wifi/connect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ssid: wifiSsid.trim(),
          password: wifiSecurity === 'open' ? '' : wifiPassword,
          security: wifiSecurity,
          hidden: wifiHidden,
          iface: wifiIface?.name,
          autoconnect: wifiAutoconnect,
          priority: Number.parseInt(wifiPriority, 10) || 0,
          ipMethod: wifiIpMethod,
          ipv4Address: wifiIpMethod === 'static' ? wifiStaticIp.trim() : undefined,
          ipv4Prefix:
            wifiIpMethod === 'static'
              ? Number.parseInt(wifiStaticPrefix, 10) || 24
              : undefined,
          ipv4Gateway: wifiIpMethod === 'static' ? wifiStaticGateway.trim() : undefined,
          dnsServers: wifiIpMethod === 'static' ? wifiStaticDns.trim() : undefined,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as NetworkActionResult;
      if (data.status) applyStatusUpdate(data.status);
      if (!res.ok || !data.ok) {
        setError(data.error ?? data.message ?? 'Failed to connect to WiFi network.');
      } else {
        setWifiPassword('');
        onNotice?.(data.message);
        void onRefreshSnapshot?.();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to connect to WiFi network.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleQuickConnectProfile = async (ssid: string) => {
    setBusyAction(`profile-connect:${ssid}`);
    setError(null);
    try {
      const res = await authFetch('/api/network/wifi/connect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ssid,
          security: 'wpa',
          iface: wifiIface?.name,
          ipMethod: 'dhcp',
        }),
      });
      const data = (await res.json().catch(() => ({}))) as NetworkActionResult;
      if (data.status) applyStatusUpdate(data.status);
      if (!res.ok || !data.ok) {
        setError(data.error ?? data.message ?? `Failed to connect to "${ssid}".`);
      } else {
        onNotice?.(data.message);
        void onRefreshSnapshot?.();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : `Failed to connect to "${ssid}".`);
    } finally {
      setBusyAction(null);
    }
  };

  const handleInstallNetworkManager = async () => {
    setBusyAction('install-nm');
    setError(null);
    try {
      const res = await authFetch('/api/network/network-manager/install', {
        method: 'POST',
      });
      const data = (await res.json().catch(() => ({}))) as NetworkActionResult;
      if (data.status) applyStatusUpdate(data.status);
      if (!res.ok || !data.ok) {
        setError(data.error ?? data.message ?? 'Failed to install or enable NetworkManager.');
      } else {
        onNotice?.(data.message);
        void onRefreshSnapshot?.();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to install or enable NetworkManager.');
    } finally {
      setBusyAction(null);
    }
  };

  const submitApFallbackConfig = async (nextEnabled: boolean, actionTag: string) => {
    setBusyAction(actionTag);
    setError(null);
    try {
      const res = await authFetch('/api/network/ap-fallback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          enabled: nextEnabled,
          ssid: apSsid.trim() || undefined,
          security: apSecurity,
          passphrase: apSecurity === 'wpa' ? apPassphrase : '',
          band: apBand,
          channel: Number.parseInt(apChannel, 10) || (apBand === 'a' ? 36 : 6),
          ipv4Address: apIpv4.trim() || '10.42.0.1',
          ipv4Prefix: Number.parseInt(apPrefix, 10) || 24,
          iface: wifiIface?.name,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as NetworkActionResult;
      if (data.status) applyStatusUpdate(data.status);
      if (!res.ok || !data.ok) {
        setError(data.error ?? data.message ?? 'Failed to update Access Point fallback settings.');
      } else {
        setApPassphrase('');
        onNotice?.(data.message);
        void onRefreshSnapshot?.();
      }
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Failed to update Access Point fallback settings.'
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleToggleApFallbackSwitch = async () => {
    const currentlyEnabled = Boolean(status?.apFallback?.enabled);
    const nextEnabled = !currentlyEnabled;
    if (
      nextEnabled &&
      apSecurity === 'wpa' &&
      !status?.apFallback?.hasPassphrase &&
      apPassphrase.length < 8
    ) {
      setError(
        'Enter an 8–63 character WPA2 passphrase for the fallback Access Point (or switch Security to Open), then toggle the switch or click Save.'
      );
      return;
    }
    await submitApFallbackConfig(nextEnabled, 'ap-fallback-toggle');
  };

  const handleSaveApFallback = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetEnabled = status?.apFallback?.profileExists
      ? Boolean(status.apFallback.enabled)
      : true;
    await submitApFallbackConfig(targetEnabled, 'ap-fallback-save');
  };

  const handleToggleApActive = async (active: boolean) => {
    setBusyAction('ap-fallback-active');
    setError(null);
    try {
      const res = await authFetch('/api/network/ap-fallback/toggle-active', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ active }),
      });
      const data = (await res.json().catch(() => ({}))) as NetworkActionResult;
      if (data.status) applyStatusUpdate(data.status);
      if (!res.ok || !data.ok) {
        setError(
          data.error ??
            data.message ??
            (active ? 'Failed to start Access Point.' : 'Failed to stop Access Point.')
        );
      } else {
        onNotice?.(data.message);
        void onRefreshSnapshot?.();
      }
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Failed to toggle Access Point broadcasting state.'
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleDisconnectWifi = async () => {
    setBusyAction('wifi-disconnect');
    setError(null);
    try {
      const res = await authFetch('/api/network/wifi/disconnect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ iface: wifiIface?.name }),
      });
      const data = (await res.json().catch(() => ({}))) as NetworkActionResult;
      if (data.status) applyStatusUpdate(data.status);
      if (!res.ok || !data.ok) {
        setError(data.error ?? data.message ?? 'Failed to disconnect WiFi.');
      } else {
        onNotice?.(data.message);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to disconnect WiFi.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleForgetProfile = async (profileName: string) => {
    setBusyAction(`forget:${profileName}`);
    setError(null);
    try {
      const res = await authFetch(
        `/api/network/wifi/profiles/${encodeURIComponent(profileName)}`,
        { method: 'DELETE' }
      );
      const data = (await res.json().catch(() => ({}))) as NetworkActionResult;
      if (data.status) applyStatusUpdate(data.status);
      setConfirmForgetProfile(null);
      if (!res.ok || !data.ok) {
        setError(data.error ?? data.message ?? 'Failed to forget WiFi profile.');
      } else {
        onNotice?.(data.message);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to forget WiFi profile.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleSaveHostname = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!hostnameInput.trim()) return;
    setBusyAction('hostname');
    setError(null);
    try {
      const res = await authFetch('/api/network/hostname', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ hostname: hostnameInput.trim() }),
      });
      const data = (await res.json().catch(() => ({}))) as NetworkActionResult;
      if (data.status) {
        setStatus(data.status);
        setHostnameInput(data.status.hostname);
      }
      if (!res.ok || !data.ok) {
        setError(data.error ?? data.message ?? 'Failed to update hostname.');
      } else {
        onNotice?.(data.message);
        void onRefreshSnapshot?.();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update hostname.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleSaveWifiCountry = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyAction('country');
    setError(null);
    try {
      const res = await authFetch('/api/network/wifi/country', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ country: countryInput.trim().toUpperCase() }),
      });
      const data = (await res.json().catch(() => ({}))) as NetworkActionResult;
      if (data.status) applyStatusUpdate(data.status);
      if (!res.ok || !data.ok) {
        setError(data.error ?? data.message ?? 'Failed to update WiFi country.');
      } else {
        onNotice?.(data.message);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update WiFi country.');
    } finally {
      setBusyAction(null);
    }
  };

  const openInterfaceEditor = (iface: NetworkInterfaceInfo) => {
    if (editingIface === iface.name) {
      setEditingIface(null);
      return;
    }
    setEditingIface(iface.name);
    setIfaceDraft({
      method: iface.method === 'static' ? 'static' : 'dhcp',
      ipv4Address: iface.ipv4Address ?? '',
      ipv4Prefix: String(iface.ipv4Prefix ?? 24),
      ipv4Gateway: iface.ipv4Gateway ?? status?.defaultGateway ?? '',
      dnsServers:
        iface.dnsServers.length > 0
          ? iface.dnsServers.join(', ')
          : status?.dnsServers.join(', ') || '1.1.1.1, 8.8.8.8',
      autoconnect: iface.autoconnect,
    });
    setError(null);
  };

  const handleSaveInterface = async (e: React.FormEvent, ifaceName: string) => {
    e.preventDefault();
    setBusyAction(`iface:${ifaceName}`);
    setError(null);
    try {
      const res = await authFetch('/api/network/interface', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          iface: ifaceName,
          method: ifaceDraft.method,
          ipv4Address:
            ifaceDraft.method === 'static' ? ifaceDraft.ipv4Address.trim() : undefined,
          ipv4Prefix:
            ifaceDraft.method === 'static'
              ? Number.parseInt(ifaceDraft.ipv4Prefix, 10) || 24
              : undefined,
          ipv4Gateway:
            ifaceDraft.method === 'static' ? ifaceDraft.ipv4Gateway.trim() : undefined,
          dnsServers:
            ifaceDraft.method === 'static' ? ifaceDraft.dnsServers.trim() : undefined,
          autoconnect: ifaceDraft.autoconnect,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as NetworkActionResult;
      if (data.status) applyStatusUpdate(data.status);
      if (!res.ok || !data.ok) {
        setError(data.error ?? data.message ?? `Failed to configure ${ifaceName}.`);
      } else {
        setEditingIface(null);
        onNotice?.(data.message);
        void onRefreshSnapshot?.();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : `Failed to configure ${ifaceName}.`);
    } finally {
      setBusyAction(null);
    }
  };

  const isSelectedSsidSaved = Boolean(
    wifiSsid.trim() &&
      status?.savedWifiProfiles.some(
        (p) => p.ssid.toLowerCase() === wifiSsid.trim().toLowerCase()
      )
  );

  return (
    <div className="space-y-6">
      {/* Header & Summary Card */}
      <section className="rounded-md border border-[#222B38] bg-[#11161D] p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1 max-w-2xl">
            <div className="flex items-center gap-2">
              <Wifi className="h-5 w-5 text-[#38BDF8]" />
              <h2 className="text-base font-semibold text-[#EEF2F6]">
                Networking &amp; WiFi Configuration
              </h2>
            </div>
            <p className="text-xs leading-relaxed text-[#94A3B8]">
              Manage Ethernet and WiFi interfaces, scan and join wireless networks (including hidden SSIDs), configure static IPv4 or DHCP addressing, and set the host&apos;s hostname and WiFi regulatory country via NetworkManager.
            </p>
            {status && (
              <div className="pt-1 flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-xs tabular-nums">
                <span className="text-[#94A3B8]">
                  Backend:{' '}
                  <span className="text-[#EEF2F6]">
                    {status.backend === 'networkmanager'
                      ? 'NetworkManager'
                      : status.backend === 'workbench'
                      ? 'Preview Workbench'
                      : status.backend}
                  </span>
                </span>
                <span className="text-[#94A3B8]">
                  Primary IP:{' '}
                  <span className="text-[#38BDF8]">{status.primaryIp ?? '—'}</span>
                </span>
                <span className="text-[#94A3B8]">
                  Gateway:{' '}
                  <span className="text-[#EEF2F6]">{status.defaultGateway ?? '—'}</span>
                </span>
                <span className="text-[#94A3B8]">
                  DNS:{' '}
                  <span className="text-[#EEF2F6]">
                    {status.dnsServers.length > 0 ? status.dnsServers.join(', ') : '—'}
                  </span>
                </span>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {status?.wifiSupported && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleToggleWifiRadio()}
                className={`inline-flex items-center gap-2 rounded border px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer disabled:opacity-50 ${
                  status.wifiRadioEnabled
                    ? 'border-[#22C55E]/40 bg-[#22C55E]/10 text-[#22C55E] hover:bg-[#22C55E]/20'
                    : 'border-[#334155] bg-[#161E29] text-[#94A3B8] hover:text-[#EEF2F6]'
                }`}
              >
                {status.wifiRadioEnabled ? (
                  <Wifi className="h-3.5 w-3.5" />
                ) : (
                  <WifiOff className="h-3.5 w-3.5" />
                )}
                <span>WiFi Radio: {status.wifiRadioEnabled ? 'ON' : 'OFF'}</span>
              </button>
            )}
            <button
              type="button"
              disabled={loading || busy}
              onClick={() => void fetchStatus()}
              className="inline-flex items-center gap-1.5 rounded border border-[#222B38] bg-[#161E29] px-3 py-1.5 text-xs font-medium text-[#CBD5E1] hover:border-[#38BDF8]/50 hover:text-[#EEF2F6] transition-colors cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>
          </div>
        </div>

        {status?.warning && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded border border-[#F59E0B]/30 bg-[#F59E0B]/10 px-3.5 py-2.5 text-xs text-[#FCD34D]">
            <div className="flex items-start gap-2.5 min-w-0 flex-1">
              <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-[#F59E0B]" />
              <span className="leading-relaxed">{status.warning}</span>
            </div>
            {status.hostMode === 'live-debian' && status.backend !== 'networkmanager' && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleInstallNetworkManager()}
                className="inline-flex shrink-0 items-center gap-1.5 rounded border border-[#F59E0B]/50 bg-[#1B160D] px-3 py-1.5 text-xs font-medium text-[#FEF3C7] hover:border-[#F59E0B] hover:bg-[#F59E0B]/20 transition-colors cursor-pointer disabled:opacity-50"
              >
                {busyAction === 'install-nm' ? (
                  <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Download className="h-3.5 w-3.5" />
                )}
                <span>
                  {busyAction === 'install-nm'
                    ? status.networkManagerInstalled
                      ? 'Enabling NetworkManager...'
                      : 'Installing NetworkManager...'
                    : status.networkManagerInstalled
                    ? 'Enable & Start NetworkManager'
                    : 'Install & Enable NetworkManager'}
                </span>
              </button>
            )}
          </div>
        )}

        {error && (
          <div className="flex items-start gap-2.5 rounded border border-[#EF4444]/40 bg-[#EF4444]/10 px-3.5 py-2.5 text-xs text-[#FCA5A5]">
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-[#EF4444]" />
            <span className="leading-relaxed">{error}</span>
          </div>
        )}

        {/* Hostname & WiFi Regulatory Country inline bar */}
        <div className="grid grid-cols-1 gap-4 border-t border-[#222B38] pt-4 md:grid-cols-2">
          <form onSubmit={(e) => void handleSaveHostname(e)} className="space-y-1.5">
            <label
              htmlFor="net-hostname-input"
              className="block text-xs font-medium text-[#CBD5E1]"
            >
              System Hostname
            </label>
            <div className="flex items-center gap-2">
              <input
                id="net-hostname-input"
                type="text"
                value={hostnameInput}
                onChange={(e) => setHostnameInput(e.target.value)}
                placeholder="allstar-node"
                maxLength={63}
                className="flex-1 rounded border border-[#222B38] bg-[#0B0F14] px-3 py-1.5 font-mono text-xs text-[#EEF2F6] placeholder-[#475569] focus:border-[#38BDF8] focus:outline-none"
              />
              <button
                type="submit"
                disabled={busy || !hostnameInput.trim() || hostnameInput.trim() === status?.hostname}
                className="inline-flex items-center gap-1.5 rounded border border-[#222B38] bg-[#161E29] px-3 py-1.5 text-xs font-medium text-[#EEF2F6] hover:border-[#38BDF8]/50 transition-colors cursor-pointer disabled:opacity-40"
              >
                <Save className="h-3.5 w-3.5" />
                <span>{busyAction === 'hostname' ? 'Saving...' : 'Update'}</span>
              </button>
            </div>
          </form>

          <form onSubmit={(e) => void handleSaveWifiCountry(e)} className="space-y-1.5">
            <label
              htmlFor="net-wifi-country-select"
              className="block text-xs font-medium text-[#CBD5E1]"
            >
              WiFi Regulatory Country (5 GHz Channels &amp; TX Power)
            </label>
            <div className="flex items-center gap-2">
              <select
                id="net-wifi-country-select"
                value={countryInput}
                onChange={(e) => setCountryInput(e.target.value)}
                className="flex-1 rounded border border-[#222B38] bg-[#0B0F14] px-3 py-1.5 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
              >
                {COMMON_WIFI_COUNTRIES.map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.label}
                  </option>
                ))}
                {!COMMON_WIFI_COUNTRIES.some((c) => c.code === countryInput) &&
                  countryInput && (
                    <option value={countryInput}>{countryInput}</option>
                  )}
              </select>
              <button
                type="submit"
                disabled={busy || !countryInput}
                className="inline-flex items-center gap-1.5 rounded border border-[#222B38] bg-[#161E29] px-3 py-1.5 text-xs font-medium text-[#EEF2F6] hover:border-[#38BDF8]/50 transition-colors cursor-pointer disabled:opacity-40"
              >
                <Globe className="h-3.5 w-3.5" />
                <span>{busyAction === 'country' ? 'Setting...' : 'Set Country'}</span>
              </button>
            </div>
          </form>
        </div>
      </section>

      {/* WiFi Scanner, Connection Form & Saved Profiles */}
      <section className="rounded-md border border-[#222B38] bg-[#11161D] p-5 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <Radio className="h-4 w-4 text-[#38BDF8]" />
              <h3 className="text-sm font-semibold text-[#EEF2F6]">
                WiFi Wireless Networking
              </h3>
              {wifiIface && (
                <span className="font-mono text-[11px] text-[#64748B]">
                  ({wifiIface.name})
                </span>
              )}
            </div>
            <p className="mt-0.5 text-xs text-[#94A3B8]">
              Scan nearby access points, connect to WPA2/WPA3 or open networks, or add a hidden SSID.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {wifiIface?.state === 'connected' && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleDisconnectWifi()}
                className="inline-flex items-center gap-1.5 rounded border border-[#EF4444]/40 bg-[#EF4444]/10 px-3 py-1.5 text-xs font-medium text-[#FCA5A5] hover:bg-[#EF4444]/20 transition-colors cursor-pointer disabled:opacity-50"
              >
                <Power className="h-3.5 w-3.5" />
                <span>
                  {busyAction === 'wifi-disconnect' ? 'Disconnecting...' : 'Disconnect WiFi'}
                </span>
              </button>
            )}
            <button
              type="button"
              disabled={busy || !status?.wifiSupported || !status?.wifiRadioEnabled}
              onClick={() => void handleScanWifi()}
              className="inline-flex items-center gap-1.5 rounded border border-[#38BDF8]/40 bg-[#38BDF8]/10 px-3 py-1.5 text-xs font-medium text-[#38BDF8] hover:bg-[#38BDF8]/20 transition-colors cursor-pointer disabled:opacity-40"
            >
              <Search
                className={`h-3.5 w-3.5 ${busyAction === 'wifi-scan' ? 'animate-spin' : ''}`}
              />
              <span>{busyAction === 'wifi-scan' ? 'Scanning...' : 'Scan WiFi'}</span>
            </button>
          </div>
        </div>

        {/* Active WiFi Link Strip */}
        {wifiIface?.state === 'connected' && wifiIface.ssid && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded border border-[#22C55E]/30 bg-[#22C55E]/10 px-4 py-3">
            <div className="flex items-center gap-3">
              <CheckCircle2 className="h-4 w-4 text-[#22C55E] shrink-0" />
              <div>
                <div className="flex items-center gap-2 text-xs font-semibold text-[#EEF2F6]">
                  <span>Connected to {wifiIface.ssid}</span>
                  {wifiIface.signal !== null && (
                    <span className="inline-flex items-center gap-1.5 font-mono text-[11px] text-[#86EFAC] tabular-nums">
                      <SignalBars signal={wifiIface.signal} />
                      {wifiIface.signal}%
                    </span>
                  )}
                </div>
                <div className="mt-0.5 font-mono text-[11px] text-[#94A3B8] tabular-nums">
                  {wifiIface.name} · IP {wifiIface.ipv4Address ?? '—'}
                  {wifiIface.ipv4Prefix ? `/${wifiIface.ipv4Prefix}` : ''} · Gateway{' '}
                  {wifiIface.ipv4Gateway ?? '—'} · Mode{' '}
                  {wifiIface.method.toUpperCase()}
                </div>
              </div>
            </div>
          </div>
        )}

        {!status?.wifiSupported ? (
          <div className="rounded border border-[#222B38] bg-[#0B0F14] px-4 py-6 text-center text-xs text-[#94A3B8]">
            No wireless network adapter (e.g. <span className="font-mono">wlan0</span>) was detected on this host.
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
            {/* Left: Available WiFi Networks List */}
            <div className="lg:col-span-7 space-y-2.5">
              <div className="flex items-center justify-between">
                <h4 className="text-xs font-semibold uppercase tracking-wider text-[#94A3B8]">
                  Nearby Networks ({status.availableNetworks.length})
                </h4>
                {status.lastScannedAt && (
                  <span className="font-mono text-[11px] text-[#64748B]">
                    Scanned {new Date(status.lastScannedAt).toLocaleTimeString()}
                  </span>
                )}
              </div>

              {!status.wifiRadioEnabled ? (
                <div className="rounded border border-[#222B38] bg-[#0B0F14] px-4 py-8 text-center text-xs text-[#94A3B8]">
                  WiFi radio is currently turned off. Turn it on above to scan and connect.
                </div>
              ) : status.availableNetworks.length === 0 ? (
                <div className="rounded border border-[#222B38] bg-[#0B0F14] px-4 py-8 text-center text-xs text-[#94A3B8]">
                  No WiFi networks found yet. Click <span className="text-[#EEF2F6]">Scan WiFi</span> or enter a hidden SSID on the right.
                </div>
              ) : (
                <div className="divide-y divide-[#1C2430] overflow-hidden rounded border border-[#222B38] bg-[#0B0F14]">
                  {status.availableNetworks.map((ap) => {
                    const isSelected = wifiSsid === ap.ssid;
                    const isOpen = ap.security.toLowerCase() === 'open';
                    return (
                      <div
                        key={`${ap.ssid}-${ap.bssid}`}
                        className={`flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5 transition-colors ${
                          isSelected ? 'bg-[#162231]' : 'hover:bg-[#111822]'
                        }`}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <SignalBars signal={ap.signal} />
                            <span className="truncate font-mono text-xs font-semibold text-[#EEF2F6]">
                              {ap.ssid}
                            </span>
                            {ap.inUse && (
                              <span className="font-mono text-[10px] font-semibold uppercase text-[#22C55E]">
                                Active
                              </span>
                            )}
                            {ap.saved && !ap.inUse && (
                              <span className="font-mono text-[10px] uppercase text-[#38BDF8]">
                                Saved
                              </span>
                            )}
                          </div>
                          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 font-mono text-[11px] text-[#64748B] tabular-nums">
                            <span>{ap.signal}%</span>
                            <span>{ap.band}</span>
                            {ap.channel && <span>Ch {ap.channel}</span>}
                            <span className="inline-flex items-center gap-1">
                              {isOpen ? (
                                <LockOpen className="h-3 w-3 text-[#F59E0B]" />
                              ) : (
                                <Lock className="h-3 w-3 text-[#94A3B8]" />
                              )}
                              {ap.security}
                            </span>
                          </div>
                        </div>

                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleSelectAccessPoint(ap)}
                          className={`rounded border px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer disabled:opacity-40 ${
                            isSelected
                              ? 'border-[#38BDF8] bg-[#38BDF8]/15 text-[#38BDF8]'
                              : 'border-[#222B38] bg-[#161E29] text-[#CBD5E1] hover:border-[#38BDF8]/50 hover:text-[#EEF2F6]'
                          }`}
                        >
                          {ap.inUse ? 'Configure' : isSelected ? 'Selected' : 'Select'}
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Right: Connect to WiFi / Hidden SSID Form */}
            <form
              onSubmit={(e) => void handleConnectWifi(e)}
              className="lg:col-span-5 rounded border border-[#222B38] bg-[#0B0F14] p-4 space-y-3.5"
            >
              <div className="flex items-center justify-between">
                <h4 className="text-xs font-semibold uppercase tracking-wider text-[#CBD5E1]">
                  Connect to WiFi Network
                </h4>
                <label className="inline-flex items-center gap-1.5 text-[11px] text-[#94A3B8] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={wifiHidden}
                    onChange={(e) => setWifiHidden(e.target.checked)}
                    className="rounded border-[#334155] bg-[#11161D] accent-[#38BDF8]"
                  />
                  <span>Hidden SSID</span>
                </label>
              </div>

              <div className="space-y-1">
                <label
                  htmlFor="wifi-ssid-input"
                  className="block text-xs text-[#94A3B8]"
                >
                  Network Name (SSID)
                </label>
                <input
                  id="wifi-ssid-input"
                  type="text"
                  value={wifiSsid}
                  onChange={(e) => setWifiSsid(e.target.value)}
                  placeholder="Select from list or type SSID"
                  maxLength={32}
                  required
                  className="w-full rounded border border-[#222B38] bg-[#11161D] px-3 py-1.5 font-mono text-xs text-[#EEF2F6] placeholder-[#475569] focus:border-[#38BDF8] focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label
                    htmlFor="wifi-sec-select"
                    className="block text-xs text-[#94A3B8]"
                  >
                    Security
                  </label>
                  <select
                    id="wifi-sec-select"
                    value={wifiSecurity}
                    onChange={(e) =>
                      setWifiSecurity(e.target.value === 'open' ? 'open' : 'wpa')
                    }
                    className="w-full rounded border border-[#222B38] bg-[#11161D] px-2.5 py-1.5 text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                  >
                    <option value="wpa">WPA / WPA2 / WPA3</option>
                    <option value="open">Open (No Password)</option>
                  </select>
                </div>

                <div className="space-y-1">
                  <label
                    htmlFor="wifi-prio-input"
                    className="block text-xs text-[#94A3B8]"
                  >
                    Auto-Connect Priority
                  </label>
                  <input
                    id="wifi-prio-input"
                    type="number"
                    min={-100}
                    max={100}
                    value={wifiPriority}
                    onChange={(e) => setWifiPriority(e.target.value)}
                    className="w-full rounded border border-[#222B38] bg-[#11161D] px-2.5 py-1.5 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                  />
                </div>
              </div>

              {wifiSecurity === 'wpa' && (
                <div className="space-y-1">
                  <label
                    htmlFor="wifi-pass-input"
                    className="block text-xs text-[#94A3B8]"
                  >
                    Passphrase{' '}
                    {isSelectedSsidSaved && (
                      <span className="text-[#64748B]">
                        (leave blank to reuse saved password)
                      </span>
                    )}
                  </label>
                  <div className="relative">
                    <input
                      id="wifi-pass-input"
                      type={showWifiPassword ? 'text' : 'password'}
                      value={wifiPassword}
                      onChange={(e) => setWifiPassword(e.target.value)}
                      placeholder={
                        isSelectedSsidSaved
                          ? 'Saved password on host'
                          : '8–63 character WiFi passphrase'
                      }
                      autoComplete="new-password"
                      className="w-full rounded border border-[#222B38] bg-[#11161D] py-1.5 pl-3 pr-9 font-mono text-xs text-[#EEF2F6] placeholder-[#475569] focus:border-[#38BDF8] focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setShowWifiPassword((prev) => !prev)}
                      aria-label={showWifiPassword ? 'Hide passphrase' : 'Show passphrase'}
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-[#64748B] hover:text-[#CBD5E1] cursor-pointer"
                    >
                      {showWifiPassword ? (
                        <EyeOff className="h-3.5 w-3.5" />
                      ) : (
                        <Eye className="h-3.5 w-3.5" />
                      )}
                    </button>
                  </div>
                </div>
              )}

              <div className="grid grid-cols-2 gap-3 pt-1">
                <div className="space-y-1">
                  <label
                    htmlFor="wifi-ip-method"
                    className="block text-xs text-[#94A3B8]"
                  >
                    IPv4 Addressing
                  </label>
                  <select
                    id="wifi-ip-method"
                    value={wifiIpMethod}
                    onChange={(e) =>
                      setWifiIpMethod(e.target.value === 'static' ? 'static' : 'dhcp')
                    }
                    className="w-full rounded border border-[#222B38] bg-[#11161D] px-2.5 py-1.5 text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                  >
                    <option value="dhcp">DHCP (Automatic)</option>
                    <option value="static">Static IPv4</option>
                  </select>
                </div>

                <div className="flex items-end pb-1.5">
                  <label className="inline-flex items-center gap-2 text-xs text-[#CBD5E1] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={wifiAutoconnect}
                      onChange={(e) => setWifiAutoconnect(e.target.checked)}
                      className="rounded border-[#334155] bg-[#11161D] accent-[#38BDF8]"
                    />
                    <span>Connect at boot</span>
                  </label>
                </div>
              </div>

              {wifiIpMethod === 'static' && (
                <div className="space-y-2.5 rounded border border-[#222B38] bg-[#11161D] p-3">
                  <div className="grid grid-cols-3 gap-2">
                    <div className="col-span-2 space-y-1">
                      <label className="block text-[11px] text-[#94A3B8]">
                        IPv4 Address
                      </label>
                      <input
                        type="text"
                        value={wifiStaticIp}
                        onChange={(e) => setWifiStaticIp(e.target.value)}
                        placeholder="192.168.1.50"
                        required
                        className="w-full rounded border border-[#222B38] bg-[#0B0F14] px-2.5 py-1.5 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="block text-[11px] text-[#94A3B8]">Prefix</label>
                      <input
                        type="number"
                        min={1}
                        max={32}
                        value={wifiStaticPrefix}
                        onChange={(e) => setWifiStaticPrefix(e.target.value)}
                        required
                        className="w-full rounded border border-[#222B38] bg-[#0B0F14] px-2.5 py-1.5 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div className="space-y-1">
                      <label className="block text-[11px] text-[#94A3B8]">
                        Default Gateway
                      </label>
                      <input
                        type="text"
                        value={wifiStaticGateway}
                        onChange={(e) => setWifiStaticGateway(e.target.value)}
                        placeholder="192.168.1.1"
                        className="w-full rounded border border-[#222B38] bg-[#0B0F14] px-2.5 py-1.5 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="block text-[11px] text-[#94A3B8]">
                        DNS Servers
                      </label>
                      <input
                        type="text"
                        value={wifiStaticDns}
                        onChange={(e) => setWifiStaticDns(e.target.value)}
                        placeholder="1.1.1.1, 8.8.8.8"
                        className="w-full rounded border border-[#222B38] bg-[#0B0F14] px-2.5 py-1.5 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                      />
                    </div>
                  </div>
                </div>
              )}

              <button
                type="submit"
                disabled={busy || !wifiSsid.trim()}
                className="w-full inline-flex items-center justify-center gap-2 rounded bg-[#0284C7] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0369A1] transition-colors cursor-pointer disabled:opacity-40"
              >
                <Wifi className="h-3.5 w-3.5" />
                <span>
                  {busyAction === 'wifi-connect'
                    ? 'Connecting...'
                    : 'Connect & Save WiFi'}
                </span>
              </button>
            </form>
          </div>
        )}

        {/* Saved WiFi Profiles */}
        {status && status.savedWifiProfiles.length > 0 && (
          <div className="space-y-2 border-t border-[#222B38] pt-4">
            <h4 className="text-xs font-semibold uppercase tracking-wider text-[#94A3B8]">
              Saved WiFi Profiles ({status.savedWifiProfiles.length})
            </h4>
            <div className="overflow-x-auto rounded border border-[#222B38] bg-[#0B0F14]">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[#222B38] text-[11px] uppercase tracking-wider text-[#64748B]">
                  <tr>
                    <th className="px-3.5 py-2 font-medium">SSID / Profile</th>
                    <th className="px-3.5 py-2 font-medium">Status</th>
                    <th className="px-3.5 py-2 font-medium">Security</th>
                    <th className="px-3.5 py-2 font-medium">Auto-Connect</th>
                    <th className="px-3.5 py-2 font-medium">Priority</th>
                    <th className="px-3.5 py-2 text-right font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1C2430] font-mono text-xs">
                  {status.savedWifiProfiles.map((prof) => (
                    <tr key={prof.name} className="hover:bg-[#111822]">
                      <td className="px-3.5 py-2.5 text-[#EEF2F6]">
                        <div>{prof.ssid}</div>
                        {prof.name !== prof.ssid && (
                          <div className="text-[10px] text-[#64748B]">{prof.name}</div>
                        )}
                      </td>
                      <td className="px-3.5 py-2.5">
                        <span
                          className={
                            prof.active ? 'text-[#22C55E]' : 'text-[#64748B]'
                          }
                        >
                          {prof.active ? 'Connected' : 'Saved'}
                        </span>
                      </td>
                      <td className="px-3.5 py-2.5 text-[#94A3B8]">{prof.security}</td>
                      <td className="px-3.5 py-2.5 text-[#94A3B8]">
                        {prof.autoconnect ? 'Yes' : 'No'}
                      </td>
                      <td className="px-3.5 py-2.5 text-[#94A3B8] tabular-nums">
                        {prof.priority}
                      </td>
                      <td className="px-3.5 py-2.5 text-right">
                        <div className="inline-flex items-center gap-2 font-sans">
                          {!prof.active && (
                            <button
                              type="button"
                              disabled={busy || !status.wifiRadioEnabled}
                              onClick={() => void handleQuickConnectProfile(prof.ssid)}
                              className="rounded border border-[#222B38] bg-[#161E29] px-2.5 py-1 text-xs font-medium text-[#CBD5E1] hover:border-[#38BDF8]/50 hover:text-[#EEF2F6] cursor-pointer disabled:opacity-40"
                            >
                              {busyAction === `profile-connect:${prof.ssid}`
                                ? 'Connecting...'
                                : 'Connect'}
                            </button>
                          )}
                          {confirmForgetProfile === prof.name ? (
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => void handleForgetProfile(prof.name)}
                                className="rounded border border-[#EF4444]/50 bg-[#EF4444]/15 px-2 py-1 text-xs font-medium text-[#FCA5A5] hover:bg-[#EF4444]/25 cursor-pointer"
                              >
                                Confirm
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmForgetProfile(null)}
                                className="rounded border border-[#222B38] px-2 py-1 text-xs text-[#94A3B8] hover:text-[#EEF2F6] cursor-pointer"
                              >
                                Cancel
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => setConfirmForgetProfile(prof.name)}
                              title={`Forget ${prof.ssid}`}
                              className="inline-flex items-center gap-1 rounded border border-[#222B38] bg-[#161E29] px-2 py-1 text-xs text-[#94A3B8] hover:border-[#EF4444]/50 hover:text-[#FCA5A5] cursor-pointer disabled:opacity-40"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                              <span>Forget</span>
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </section>

      {/* Automatic Access Point Fallback (NetworkManager Priority Profiles) */}
      {status?.wifiSupported && (
        <section className="rounded-md border border-[#222B38] bg-[#11161D] p-5 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="space-y-1 max-w-2xl">
              <div className="flex flex-wrap items-center gap-2.5">
                <Radio className="h-4 w-4 text-[#38BDF8]" />
                <h3 className="text-sm font-semibold text-[#EEF2F6]">
                  Automatic Access Point Fallback (Hotspot Mode)
                </h3>
                {status.apFallback?.active ? (
                  <span className="font-mono text-[11px] font-semibold text-[#F59E0B]">
                    Broadcasting ({status.apFallback.ipv4Address}/{status.apFallback.ipv4Prefix})
                  </span>
                ) : status.apFallback?.enabled ? (
                  <span className="font-mono text-[11px] font-semibold text-[#22C55E]">
                    Armed · Priority {status.apFallback.apPriority}
                  </span>
                ) : (
                  <span className="font-mono text-[11px] text-[#64748B]">Disabled</span>
                )}
              </div>
              <p className="text-xs leading-relaxed text-[#94A3B8]">
                Enabled by default as an open 2.4 GHz setup hotspot (<span className="font-mono text-[#CBD5E1]">DVSwitch-Console</span>) so you can connect via WiFi for initial configuration whenever no saved WiFi network is available. NetworkManager (<span className="font-mono text-[#CBD5E1]">nmcli</span>) keeps saved WiFi profiles at priority &ge;{status.apFallback?.clientMinPriority ?? 10} while the fallback AP runs at priority {status.apFallback?.apPriority ?? -100}.
              </p>
              {status.apFallback && (
                <div className="pt-1 flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-[11px] tabular-nums text-[#94A3B8]">
                  <span>
                    Profile:{' '}
                    <span className="text-[#CBD5E1]">{status.apFallback.profileName}</span>
                  </span>
                  <span>
                    Priority Order:{' '}
                    <span className="text-[#EEF2F6]">
                      {status.apFallback.higherPriorityWifiCount} WiFi (&ge;{status.apFallback.clientMinPriority}) &rarr; AP ({status.apFallback.apPriority})
                    </span>
                  </span>
                  <span>
                    First-Setup Portal:{' '}
                    <span className="text-[#38BDF8]">
                      http://{status.apFallback.ipv4Address}:8081
                    </span>
                  </span>
                </div>
              )}
            </div>

            {/* Primary Auto-AP Fallback Switch */}
            <div className="flex items-center gap-3">
              <span className="text-xs font-medium text-[#CBD5E1]">
                {status.apFallback?.enabled ? 'Auto-AP ON' : 'Auto-AP OFF'}
              </span>
              <button
                type="button"
                role="switch"
                aria-checked={Boolean(status.apFallback?.enabled)}
                aria-label="Automatically switch to Access Point when no WiFi connection is available"
                disabled={busy || (status.hostMode === 'live-debian' && status.backend !== 'networkmanager')}
                onClick={() => void handleToggleApFallbackSwitch()}
                className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors cursor-pointer disabled:opacity-40 ${
                  status.apFallback?.enabled
                    ? 'border-[#38BDF8] bg-[#0284C7]'
                    : 'border-[#334155] bg-[#0B0F14]'
                }`}
              >
                <span
                  className={`inline-block h-4 w-4 transform rounded-full bg-[#EEF2F6] transition-transform ${
                    status.apFallback?.enabled ? 'translate-x-5' : 'translate-x-1'
                  }`}
                />
              </button>
            </div>
          </div>

          {status.hostMode === 'live-debian' && status.apFallback && !status.apFallback.dnsmasqAvailable && (
            <div className="flex items-start gap-2.5 rounded border border-[#F59E0B]/30 bg-[#F59E0B]/10 px-3.5 py-2 text-xs text-[#FCD34D]">
              <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-[#F59E0B]" />
              <span>
                <span className="font-mono">dnsmasq-base</span> was not detected. NetworkManager&apos;s{' '}
                <span className="font-mono">ipv4.method=shared</span> needs{' '}
                <span className="font-mono">dnsmasq-base</span> (<span className="font-mono">sudo apt install -y dnsmasq-base</span>) to hand out DHCP addresses to phones/laptops connected to the fallback AP.
              </span>
            </div>
          )}

          <form
            onSubmit={(e) => void handleSaveApFallback(e)}
            className="grid grid-cols-1 gap-3 border-t border-[#222B38] pt-4 sm:grid-cols-2 lg:grid-cols-4"
          >
            <label className="space-y-1">
              <span className="block text-[11px] font-medium text-[#CBD5E1]">
                Hotspot SSID
              </span>
              <input
                type="text"
                value={apSsid}
                onChange={(e) => setApSsid(e.target.value)}
                placeholder="DVSwitch-Console"
                maxLength={32}
                className="w-full rounded border border-[#222B38] bg-[#0B0F14] px-2.5 py-1.5 font-mono text-xs text-[#EEF2F6] placeholder-[#475569] focus:border-[#38BDF8] focus:outline-none"
              />
            </label>

            <label className="space-y-1">
              <span className="block text-[11px] font-medium text-[#CBD5E1]">
                Security
              </span>
              <select
                value={apSecurity}
                onChange={(e) => setApSecurity(e.target.value === 'open' ? 'open' : 'wpa')}
                className="w-full rounded border border-[#222B38] bg-[#0B0F14] px-2.5 py-1.5 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
              >
                <option value="open">Open (No Password — First Setup)</option>
                <option value="wpa">WPA2-PSK (RSN / AES)</option>
              </select>
            </label>

            <div className="space-y-1 sm:col-span-2">
              <label
                htmlFor="ap-fallback-psk"
                className="block text-[11px] font-medium text-[#CBD5E1]"
              >
                WPA2 Passphrase (Optional — Open by Default)
              </label>
              <div className="relative">
                <input
                  id="ap-fallback-psk"
                  type={showApPassphrase ? 'text' : 'password'}
                  disabled={apSecurity === 'open'}
                  value={apPassphrase}
                  onChange={(e) => setApPassphrase(e.target.value)}
                  placeholder={
                    apSecurity === 'open'
                      ? 'Open (No Password — ready for first-time WiFi setup)'
                      : status.apFallback?.hasPassphrase
                      ? '•••••••• (saved — leave blank to keep)'
                      : 'Enter WPA2 hotspot passphrase (8–63 chars)'
                  }
                  className="w-full rounded border border-[#222B38] bg-[#0B0F14] py-1.5 pl-2.5 pr-8 font-mono text-xs text-[#EEF2F6] placeholder-[#475569] focus:border-[#38BDF8] focus:outline-none disabled:opacity-40"
                />
                {apSecurity === 'wpa' && (
                  <button
                    type="button"
                    onClick={() => setShowApPassphrase((v) => !v)}
                    aria-label={showApPassphrase ? 'Hide AP passphrase' : 'Show AP passphrase'}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-[#64748B] hover:text-[#CBD5E1] cursor-pointer"
                  >
                    {showApPassphrase ? (
                      <EyeOff className="h-3.5 w-3.5" />
                    ) : (
                      <Eye className="h-3.5 w-3.5" />
                    )}
                  </button>
                )}
              </div>
            </div>

            <label className="space-y-1">
              <span className="block text-[11px] font-medium text-[#CBD5E1]">
                WiFi Band
              </span>
              <select
                value={apBand}
                onChange={(e) => {
                  const nextBand: WifiApBand = e.target.value === 'a' ? 'a' : 'bg';
                  setApBand(nextBand);
                  setApChannel(nextBand === 'a' ? '36' : '6');
                }}
                className="w-full rounded border border-[#222B38] bg-[#0B0F14] px-2.5 py-1.5 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
              >
                <option value="bg">2.4 GHz (bg — Best Compatibility)</option>
                <option value="a">5 GHz (a)</option>
              </select>
            </label>

            <label className="space-y-1">
              <span className="block text-[11px] font-medium text-[#CBD5E1]">
                Channel
              </span>
              <select
                value={apChannel}
                onChange={(e) => setApChannel(e.target.value)}
                className="w-full rounded border border-[#222B38] bg-[#0B0F14] px-2.5 py-1.5 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
              >
                {apBand === 'bg'
                  ? [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map((ch) => (
                      <option key={ch} value={String(ch)}>
                        Channel {ch}
                      </option>
                    ))
                  : [36, 40, 44, 48, 149, 153, 157, 161, 165].map((ch) => (
                      <option key={ch} value={String(ch)}>
                        Channel {ch}
                      </option>
                    ))}
              </select>
            </label>

            <label className="space-y-1">
              <span className="block text-[11px] font-medium text-[#CBD5E1]">
                Hotspot Gateway IP
              </span>
              <input
                type="text"
                value={apIpv4}
                onChange={(e) => setApIpv4(e.target.value)}
                placeholder="10.42.0.1"
                className="w-full rounded border border-[#222B38] bg-[#0B0F14] px-2.5 py-1.5 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
              />
            </label>

            <label className="space-y-1">
              <span className="block text-[11px] font-medium text-[#CBD5E1]">
                Subnet Prefix (CIDR)
              </span>
              <input
                type="number"
                min={16}
                max={30}
                value={apPrefix}
                onChange={(e) => setApPrefix(e.target.value)}
                className="w-full rounded border border-[#222B38] bg-[#0B0F14] px-2.5 py-1.5 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
              />
            </label>

            <div className="sm:col-span-2 lg:col-span-4 flex flex-wrap items-center justify-between gap-2 pt-1">
              <div className="flex flex-wrap items-center gap-2">
                {status.apFallback?.profileExists && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleToggleApActive(!status.apFallback?.active)}
                    className={`inline-flex items-center gap-1.5 rounded border px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer disabled:opacity-40 ${
                      status.apFallback.active
                        ? 'border-[#22C55E]/40 bg-[#22C55E]/10 text-[#86EFAC] hover:bg-[#22C55E]/20'
                        : 'border-[#F59E0B]/40 bg-[#F59E0B]/10 text-[#FCD34D] hover:bg-[#F59E0B]/20'
                    }`}
                  >
                    <Power className="h-3.5 w-3.5" />
                    <span>
                      {busyAction === 'ap-fallback-active'
                        ? status.apFallback.active
                          ? 'Stopping AP...'
                          : 'Starting AP...'
                        : status.apFallback.active
                        ? 'Stop AP & Reconnect WiFi'
                        : 'Test / Start AP Now'}
                    </span>
                  </button>
                )}
              </div>

              <button
                type="submit"
                disabled={
                  busy ||
                  !apSsid.trim() ||
                  (status.hostMode === 'live-debian' && status.backend !== 'networkmanager')
                }
                className="inline-flex items-center gap-1.5 rounded bg-[#0284C7] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#0369A1] transition-colors cursor-pointer disabled:opacity-40"
              >
                <Save className="h-3.5 w-3.5" />
                <span>
                  {busyAction === 'ap-fallback-save'
                    ? 'Saving AP Profile...'
                    : status.apFallback?.profileExists
                    ? 'Save AP Settings'
                    : 'Create & Enable AP Fallback'}
                </span>
              </button>
            </div>
          </form>
        </section>
      )}

      {/* Network Interfaces (Ethernet & WiFi IPv4 Settings) */}
      <section className="rounded-md border border-[#222B38] bg-[#11161D] p-5 space-y-4">
        <div>
          <div className="flex items-center gap-2">
            <Network className="h-4 w-4 text-[#38BDF8]" />
            <h3 className="text-sm font-semibold text-[#EEF2F6]">
              Network Interfaces (Ethernet &amp; WiFi IPv4)
            </h3>
          </div>
          <p className="mt-0.5 text-xs text-[#94A3B8]">
            Configure automatic DHCP or static IPv4 addressing, gateway, and DNS resolvers per network interface.
          </p>
        </div>

        {loading && !status ? (
          <div className="rounded border border-[#222B38] bg-[#0B0F14] px-4 py-8 text-center text-xs text-[#94A3B8]">
            Loading host network interfaces...
          </div>
        ) : !status || status.interfaces.length === 0 ? (
          <div className="rounded border border-[#222B38] bg-[#0B0F14] px-4 py-8 text-center text-xs text-[#94A3B8]">
            No manageable network interfaces detected.
          </div>
        ) : (
          <div className="space-y-3">
            {status.interfaces.map((iface) => {
              const isEditing = editingIface === iface.name;
              const isConnected = iface.state === 'connected';
              const prefixNum = Number.parseInt(ifaceDraft.ipv4Prefix, 10);
              const subnetPreview = prefixToSubnetMask(prefixNum);

              return (
                <div
                  key={iface.name}
                  className="rounded border border-[#222B38] bg-[#0B0F14] p-4 space-y-3"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        {iface.type === 'wifi' ? (
                          <Wifi className="h-4 w-4 text-[#38BDF8]" />
                        ) : (
                          <Cable className="h-4 w-4 text-[#94A3B8]" />
                        )}
                        <span className="font-mono text-sm font-semibold text-[#EEF2F6]">
                          {iface.name}
                        </span>
                        <span className="font-mono text-[11px] uppercase text-[#64748B]">
                          {iface.type}
                        </span>
                        <span
                          className={`font-mono text-[11px] font-medium ${
                            isConnected
                              ? 'text-[#22C55E]'
                              : iface.state === 'disconnected'
                              ? 'text-[#F59E0B]'
                              : 'text-[#64748B]'
                          }`}
                        >
                          · {iface.state}
                        </span>
                        {iface.speedMbps && (
                          <span className="font-mono text-[11px] text-[#64748B] tabular-nums">
                            · {iface.speedMbps} Mbps
                          </span>
                        )}
                        {iface.ssid && (
                          <span className="font-mono text-[11px] text-[#38BDF8]">
                            · SSID: {iface.ssid}
                          </span>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-xs text-[#94A3B8] tabular-nums">
                        <span>
                          IPv4:{' '}
                          <span className="text-[#EEF2F6]">
                            {iface.ipv4Address
                              ? `${iface.ipv4Address}/${iface.ipv4Prefix ?? 24}`
                              : '—'}
                          </span>
                        </span>
                        <span>
                          Mode:{' '}
                          <span className="text-[#EEF2F6]">
                            {iface.method.toUpperCase()}
                          </span>
                        </span>
                        <span>
                          Gateway:{' '}
                          <span className="text-[#EEF2F6]">
                            {iface.ipv4Gateway ?? '—'}
                          </span>
                        </span>
                        <span>
                          MAC:{' '}
                          <span className="text-[#94A3B8]">
                            {iface.macAddress || '—'}
                          </span>
                        </span>
                      </div>

                      {(iface.dnsServers.length > 0 || iface.ipv6Address) && (
                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-[11px] text-[#64748B] tabular-nums">
                          {iface.dnsServers.length > 0 && (
                            <span>DNS: {iface.dnsServers.join(', ')}</span>
                          )}
                          {iface.ipv6Address && <span>IPv6: {iface.ipv6Address}</span>}
                          {iface.connectionName && (
                            <span>Profile: {iface.connectionName}</span>
                          )}
                        </div>
                      )}
                    </div>

                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => openInterfaceEditor(iface)}
                      className={`inline-flex items-center gap-1.5 rounded border px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer disabled:opacity-40 ${
                        isEditing
                          ? 'border-[#38BDF8] bg-[#38BDF8]/15 text-[#38BDF8]'
                          : 'border-[#222B38] bg-[#161E29] text-[#CBD5E1] hover:border-[#38BDF8]/50 hover:text-[#EEF2F6]'
                      }`}
                    >
                      <Settings2 className="h-3.5 w-3.5" />
                      <span>{isEditing ? 'Close' : 'Configure IPv4'}</span>
                    </button>
                  </div>

                  {isEditing && (
                    <form
                      onSubmit={(e) => void handleSaveInterface(e, iface.name)}
                      className="border-t border-[#1C2430] pt-3.5 space-y-3"
                    >
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                        <div className="space-y-1">
                          <label className="block text-xs text-[#94A3B8]">
                            IPv4 Assignment
                          </label>
                          <select
                            value={ifaceDraft.method}
                            onChange={(e) =>
                              setIfaceDraft((prev) => ({
                                ...prev,
                                method:
                                  e.target.value === 'static' ? 'static' : 'dhcp',
                              }))
                            }
                            className="w-full rounded border border-[#222B38] bg-[#11161D] px-2.5 py-1.5 text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                          >
                            <option value="dhcp">DHCP (Automatic)</option>
                            <option value="static">Static IPv4</option>
                          </select>
                        </div>

                        {ifaceDraft.method === 'static' && (
                          <>
                            <div className="space-y-1">
                              <label className="block text-xs text-[#94A3B8]">
                                Static IPv4 Address
                              </label>
                              <input
                                type="text"
                                value={ifaceDraft.ipv4Address}
                                onChange={(e) =>
                                  setIfaceDraft((prev) => ({
                                    ...prev,
                                    ipv4Address: e.target.value,
                                  }))
                                }
                                placeholder="192.168.1.50"
                                required
                                className="w-full rounded border border-[#222B38] bg-[#11161D] px-2.5 py-1.5 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                              />
                            </div>

                            <div className="space-y-1">
                              <label className="block text-xs text-[#94A3B8]">
                                Prefix Length{' '}
                                {subnetPreview && (
                                  <span className="font-mono text-[10px] text-[#64748B]">
                                    ({subnetPreview})
                                  </span>
                                )}
                              </label>
                              <input
                                type="number"
                                min={1}
                                max={32}
                                value={ifaceDraft.ipv4Prefix}
                                onChange={(e) =>
                                  setIfaceDraft((prev) => ({
                                    ...prev,
                                    ipv4Prefix: e.target.value,
                                  }))
                                }
                                required
                                className="w-full rounded border border-[#222B38] bg-[#11161D] px-2.5 py-1.5 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                              />
                            </div>

                            <div className="space-y-1">
                              <label className="block text-xs text-[#94A3B8]">
                                Default Gateway
                              </label>
                              <input
                                type="text"
                                value={ifaceDraft.ipv4Gateway}
                                onChange={(e) =>
                                  setIfaceDraft((prev) => ({
                                    ...prev,
                                    ipv4Gateway: e.target.value,
                                  }))
                                }
                                placeholder="192.168.1.1"
                                className="w-full rounded border border-[#222B38] bg-[#11161D] px-2.5 py-1.5 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                              />
                            </div>
                          </>
                        )}
                      </div>

                      {ifaceDraft.method === 'static' && (
                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                          <div className="space-y-1">
                            <label className="block text-xs text-[#94A3B8]">
                              DNS Servers (comma or space separated)
                            </label>
                            <input
                              type="text"
                              value={ifaceDraft.dnsServers}
                              onChange={(e) =>
                                setIfaceDraft((prev) => ({
                                  ...prev,
                                  dnsServers: e.target.value,
                                }))
                              }
                              placeholder="1.1.1.1, 8.8.8.8"
                              className="w-full rounded border border-[#222B38] bg-[#11161D] px-2.5 py-1.5 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                            />
                          </div>
                        </div>
                      )}

                      <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                        <label className="inline-flex items-center gap-2 text-xs text-[#CBD5E1] cursor-pointer">
                          <input
                            type="checkbox"
                            checked={ifaceDraft.autoconnect}
                            onChange={(e) =>
                              setIfaceDraft((prev) => ({
                                ...prev,
                                autoconnect: e.target.checked,
                              }))
                            }
                            className="rounded border-[#334155] bg-[#11161D] accent-[#38BDF8]"
                          />
                          <span>Bring up {iface.name} automatically at boot</span>
                        </label>

                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setEditingIface(null)}
                            className="rounded border border-[#222B38] px-3 py-1.5 text-xs text-[#94A3B8] hover:text-[#EEF2F6] cursor-pointer"
                          >
                            Cancel
                          </button>
                          <button
                            type="submit"
                            disabled={busy}
                            className="inline-flex items-center gap-1.5 rounded bg-[#0284C7] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#0369A1] transition-colors cursor-pointer disabled:opacity-40"
                          >
                            <Save className="h-3.5 w-3.5" />
                            <span>
                              {busyAction === `iface:${iface.name}`
                                ? 'Applying...'
                                : `Apply to ${iface.name}`}
                            </span>
                          </button>
                        </div>
                      </div>

                      {ifaceDraft.method === 'static' && isConnected && (
                        <div className="flex items-start gap-2 rounded border border-[#F59E0B]/30 bg-[#F59E0B]/10 px-3 py-2 text-[11px] text-[#FCD34D]">
                          <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5 text-[#F59E0B]" />
                          <span>
                            Changing the IPv4 address of an active management interface will immediately move this WebGUI to the new address. Double-check your subnet and gateway before applying.
                          </span>
                        </div>
                      )}
                    </form>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
