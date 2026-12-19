import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  ArrowUpCircle,
  Blocks,
  Check,
  CheckCircle2,
  Copy,
  Cpu,
  Download,
  ExternalLink,
  Lock,
  Play,
  Plus,
  RefreshCw,
  Server,
  ShieldCheck,
  Terminal,
  Trash2,
} from 'lucide-react';
import type {
  AnalogReflectorConfig,
  AslNodeLookupMethod,
  BridgeConfig,
  DebianArch,
  DeployConfigResult,
  EnabledModulesConfig,
  HostEnvironment,
  InstallerOptions,
  InstallerPackageStatus,
  InstallerRunState,
  StationIdentity,
  TlsStatusInfo,
} from '../types/dvswitch';
import {
  generateDebian13InstallerScript,
  isLocalAslBridge,
} from '../lib/generators';
import { authFetch, downloadAuthenticatedFile } from '../lib/auth';
import {
  GitHubUpdateBanner,
  GitHubUpdateButton,
  useGitHubUpdate,
} from './GitHubUpdateControl';

interface InstallerViewProps {
  host: HostEnvironment;
  station: StationIdentity;
  bridges: BridgeConfig[];
  options: InstallerOptions;
  modules?: EnabledModulesConfig;
  analogReflectorEnableAtBoot: boolean;
  analogReflector?: AnalogReflectorConfig;
  onUpdateOptions: (patch: Partial<InstallerOptions>) => Promise<void>;
  onDeployConfigs: () => Promise<DeployConfigResult | null>;
  onRefreshSnapshot: () => Promise<void>;
  onboardingMode?: boolean;
  onCompleteOnboarding?: () => void;
}

const ARCH_OPTIONS: { value: DebianArch; label: string; detail: string }[] = [
  {
    value: 'amd64',
    label: 'x86_64 (amd64)',
    detail: 'PC, NUC, Proxmox VM, VPS · Adds armhf + qemu-user-static for md380-emu',
  },
  {
    value: 'arm64',
    label: 'ARM64 (aarch64)',
    detail: 'Raspberry Pi 4/5, Debian 13 ARM64 · Enables armhf multiarch for md380-emu',
  },
  {
    value: 'armhf',
    label: 'ARM 32-bit (armhf)',
    detail: 'Legacy Raspberry Pi 3 / SBC · Native md380-emu execution',
  },
];

interface ComponentRowDef {
  componentKey: string;
  optionKey: keyof InstallerOptions;
  label: string;
  description: string;
  pkg: string;
}

const DVSWITCH_SUITE_COMPONENTS: ComponentRowDef[] = [
  {
    componentKey: 'mmdvm-bridge',
    optionKey: 'installMmdvmBridge',
    label: 'MMDVM_Bridge',
    description: 'Core digital voice protocol router for DMR, YSF, P25, D-STAR, and NXDN',
    pkg: 'mmdvm-bridge',
  },
  {
    componentKey: 'analog-bridge',
    optionKey: 'installAnalogBridge',
    label: 'Analog_Bridge',
    description: 'Audio transcoding bridge + analog_bridge@.service template for all configured bridges',
    pkg: 'analog-bridge',
  },
  {
    componentKey: 'md380-emu',
    optionKey: 'installMd380Emu',
    label: 'md380-emu',
    description: 'AMBE+2 software vocoder daemon on UDP 2470 (no USB dongle required)',
    pkg: 'md380-emu',
  },
  {
    componentKey: 'ysfgateway',
    optionKey: 'installYsfGateway',
    label: 'YSFGateway',
    description: 'Yaesu System Fusion room directory and reflector gateway',
    pkg: 'ysfgateway',
  },
  {
    componentKey: 'p25gateway',
    optionKey: 'installP25Gateway',
    label: 'P25Gateway',
    description: 'APCO Project 25 reflector gateway daemon',
    pkg: 'p25gateway',
  },
  {
    componentKey: 'nxdngateway',
    optionKey: 'installNxdnGateway',
    label: 'NXDNGateway',
    description: 'NXDN digital voice talkgroup reflector gateway',
    pkg: 'nxdngateway',
  },
  {
    componentKey: 'analog-reflector',
    optionKey: 'installAnalogReflector',
    label: 'Analog_Reflector',
    description: 'Multi-user WebRTC (hUC) and DVSwitch Mobile audio hub with automatic SSL & service setup',
    pkg: 'analog-reflector',
  },
];

const OPTIONAL_ADDON_COMPONENTS: ComponentRowDef[] = [
  {
    componentKey: 'dvreflectors',
    optionKey: 'installDvReflectors',
    label: 'DVReflectors Suite (YSF / P25 / NXDN)',
    description:
      'Compile, install & update YSFReflector, P25Reflector, and NXDNReflector together from github.com/nostar/DVReflectors (/usr/local/bin)',
    pkg: 'nostar/DVReflectors',
  },
  {
    componentKey: 'qx18b-usrp',
    optionKey: 'installQx18b',
    label: 'QX-18B USB Speaker-Mic (Python USRP)',
    description:
      'Optional USB speaker-mic USRP client (python3-pyaudio and alsa-utils) linked to a single dedicated ASL node. Installing adds the QX18b (USRP) tab under ASL Configuration.',
    pkg: 'qx18b-usrp',
  },
];

interface ConsoleFeatureModuleDef {
  id: 'weather-alerts' | 'announcements' | 'sync' | 'backups-remote' | 'pbx';
  label: string;
  description: string;
  detailBadge: string;
  isEnabled: (m?: EnabledModulesConfig) => boolean;
  requiresAsl3?: boolean;
}

const CONSOLE_FEATURE_MODULES: ConsoleFeatureModuleDef[] = [
  {
    id: 'weather-alerts',
    label: 'Weather Alerts',
    description:
      'Automated NWS CAP weather & hazard polling with grouped TTS voice broadcasts and tailmessages.',
    detailBadge: 'sox / ffmpeg + CAP engine',
    isEnabled: (m) => m?.weatherAlerts !== false,
  },
  {
    id: 'announcements',
    label: 'Announcements',
    description:
      'Scheduled and on-demand TTS audio announcements for AllStarLink nodes and DVSwitch bridges.',
    detailBadge: 'sox / ffmpeg + TTS scheduler',
    isEnabled: (m) => m?.ttsAnnouncements !== false,
  },
  {
    id: 'sync',
    label: 'Sync',
    description:
      'Master/Remote multi-node configuration synchronization across linked DVSwitch Console hosts.',
    detailBadge: 'master-remote sync',
    isEnabled: (m) => m?.masterRemoteSync !== false,
  },
  {
    id: 'backups-remote',
    label: 'Backups & Remote Control',
    description:
      'Automated configuration backup snapshots, one-click restore, and outbound remote control tunnel.',
    detailBadge: 'backup + remote tunnel',
    isEnabled: (m) => m?.backupRestore !== false || m?.remoteControl !== false,
  },
  {
    id: 'pbx',
    label: 'Internal PBX (Local SIP Extensions — No PSTN)',
    description:
      'Local Asterisk PJSIP extensions for ham shack IP phones and softphones with direct node dialing.',
    detailBadge: 'local PJSIP (no PSTN)',
    isEnabled: (m) => m?.pbx !== false,
    requiresAsl3: true,
  },
];

export function InstallerView({
  host,
  station,
  bridges,
  options,
  modules,
  analogReflectorEnableAtBoot,
  analogReflector,
  onUpdateOptions,
  onDeployConfigs,
  onRefreshSnapshot,
  onboardingMode = false,
  onCompleteOnboarding,
}: InstallerViewProps) {
  const [copiedScript, setCopiedScript] = useState(false);
  const [portInput, setPortInput] = useState(String(options.webGuiPort));
  const [isEditingPort, setIsEditingPort] = useState(false);
  const [httpsPortInput, setHttpsPortInput] = useState(String(options.webGuiHttpsPort ?? 8443));
  const [isEditingHttpsPort, setIsEditingHttpsPort] = useState(false);
  const [tlsCertPathInput, setTlsCertPathInput] = useState(
    options.webGuiTlsCertPath ?? '/etc/dvswitch-webgui/ssl/cert.pem'
  );
  const [tlsKeyPathInput, setTlsKeyPathInput] = useState(
    options.webGuiTlsKeyPath ?? '/etc/dvswitch-webgui/ssl/key.pem'
  );
  const [showCustomCertPaths, setShowCustomCertPaths] = useState(false);
  const [tlsStatus, setTlsStatus] = useState<TlsStatusInfo | null>(host.tls ?? null);
  const [regeneratingCert, setRegeneratingCert] = useState(false);
  const [tlsMessage, setTlsMessage] = useState<string | null>(null);
  const [iaxPortInput, setIaxPortInput] = useState(String(options.aslIaxPort ?? 4569));
  const [isEditingIaxPort, setIsEditingIaxPort] = useState(false);

  const [installJob, setInstallJob] = useState<InstallerRunState | null>(null);
  const [startingInstall, setStartingInstall] = useState(false);
  const [deployingOnly, setDeployingOnly] = useState(false);
  const [deployResult, setDeployResult] = useState<DeployConfigResult | null>(null);

  const [packages, setPackages] = useState<InstallerPackageStatus[]>([]);
  const [lastCheckedAt, setLastCheckedAt] = useState<string | null>(null);
  const [checkingUpdates, setCheckingUpdates] = useState(false);
  const [activeComponentKey, setActiveComponentKey] = useState<string | null>(null);
  const [activeFeatureModuleId, setActiveFeatureModuleId] = useState<string | null>(null);
  const [featureModuleNotice, setFeatureModuleNotice] = useState<{
    tone: 'success' | 'error';
    text: string;
  } | null>(null);
  const [upgradingAll, setUpgradingAll] = useState(false);
  const githubUpdate = useGitHubUpdate();

  // Right-hand artifact viewer tabs: Bash installer, Raspberry Pi Imager JSON, or Cloud-Init user-data
  const [artifactTab, setArtifactTab] = useState<'script' | 'rpi-json' | 'cloud-init'>('script');
  const [rpiImageUrl, setRpiImageUrl] = useState(
    'https://github.com/shawpbx/DVSwitch-Console/releases/latest/download/dvswitch-console-debian13-arm64.img.xz'
  );
  const [rpiReleaseDate, setRpiReleaseDate] = useState('2026-12-19');
  const [rpiInitFormat, setRpiInitFormat] = useState<'cloudinit-rpi' | 'systemd'>('cloudinit-rpi');
  const [rpiExtractSize, setRpiExtractSize] = useState('4294967296');
  const [rpiExtractSha256, setRpiExtractSha256] = useState(
    'REPLACE_WITH_UNCOMPRESSED_IMG_SHA256_USING_UPDATE_IMAGER_JSON_SH'
  );
  const [rpiDownloadSize, setRpiDownloadSize] = useState('1073741824');
  const [rpiDownloadSha256, setRpiDownloadSha256] = useState(
    'REPLACE_WITH_COMPRESSED_IMG_XZ_SHA256_USING_UPDATE_IMAGER_JSON_SH'
  );
  const [copiedArtifact, setCopiedArtifact] = useState<string | null>(null);

  const generatedRpiImagerJson = useMemo(() => {
    const port = Number(options.webGuiPort) || 8081;
    const extractBytes = Number.parseInt(rpiExtractSize, 10);
    const downloadBytes = Number.parseInt(rpiDownloadSize, 10);
    const safeUrl = /^https?:\/\//i.test(rpiImageUrl.trim())
      ? rpiImageUrl.trim()
      : 'https://github.com/shawpbx/DVSwitch-Console/releases/latest/download/dvswitch-console-debian13-arm64.img.xz';
    const manifest = {
      imager: {
        latest_version: '2.0.0',
        url: 'https://www.raspberrypi.com/software/',
      },
      os_list: [
        {
          name: 'DVSwitch Debian 13 Console (Full Suite — 64-bit Lite)',
          description: `Pre-configured Raspberry Pi OS Lite 64-bit (Debian 13 Trixie) with AllStarLink 3 (ASL3), DVSwitch Server Suite, NetworkManager + open 2.4 GHz Auto-AP setup hotspot ("DVSwitch-Console"), and DVSwitch Console WebUI on port ${port}.`,
          url: safeUrl,
          icon: 'https://raw.githubusercontent.com/shawpbx/DVSwitch-Console/main/public/favicon.svg',
          release_date: rpiReleaseDate.trim() || '2026-12-19',
          extract_size: Number.isFinite(extractBytes) && extractBytes > 0 ? extractBytes : 4294967296,
          extract_sha256: rpiExtractSha256.trim() || 'REPLACE_WITH_UNCOMPRESSED_IMG_SHA256',
          image_download_size:
            Number.isFinite(downloadBytes) && downloadBytes > 0 ? downloadBytes : 1073741824,
          image_download_sha256:
            rpiDownloadSha256.trim() || 'REPLACE_WITH_COMPRESSED_IMG_XZ_SHA256',
          init_format: rpiInitFormat,
          architecture: 'arm64',
          devices: ['pi5-64bit', 'pi4-64bit', 'pi3-64bit'],
          capabilities: ['i2c', 'spi'],
          website: 'https://github.com/shawpbx/DVSwitch-Console',
        },
      ],
    };
    return JSON.stringify(manifest, null, 2);
  }, [
    options.webGuiPort,
    rpiDownloadSha256,
    rpiDownloadSize,
    rpiExtractSha256,
    rpiExtractSize,
    rpiImageUrl,
    rpiInitFormat,
    rpiReleaseDate,
  ]);

  const generatedCloudInitYaml = useMemo(() => {
    const port = Number(options.webGuiPort) || 8081;
    const flags: string[] = ['--non-interactive', '--port', String(port)];
    if (!options.installLocalAllStarLink) flags.push('--skip-asl3');
    if (!options.installMmdvmBridge && !options.installAnalogBridge) flags.push('--skip-dvswitch');
    if (options.installAnalogReflector) flags.push('--with-analog-reflector');
    if (!options.configureUfwFirewall) flags.push('--skip-ufw');
    const flagStr = flags.join(' ');
    return `#cloud-config
# DVSwitch Debian 13 Console — Raspberry Pi OS (Trixie) First-Boot Provisioning
# Merge into bootfs/user-data after flashing Raspberry Pi OS Lite (64-bit)
# Auto-AP Fallback: ON | SSID: DVSwitch-Console | 2.4 GHz | Open (No Password) | http://10.42.0.1:${port}

package_update: true
package_upgrade: false

packages:
  - curl
  - ca-certificates
  - network-manager
  - dnsmasq-base

runcmd:
  - [ systemctl, enable, --now, NetworkManager ]
  - |
    if command -v nmcli >/dev/null 2>&1; then
      WIFI_IFACE="$(nmcli -t -f DEVICE,TYPE device status 2>/dev/null | awk -F: '$2=="wifi" && $1!="" {print $1; exit}' || true)"
      if [ -n "$WIFI_IFACE" ]; then
        nmcli -t -f AUTOCONNECT-PRIORITY,TYPE,NAME connection show 2>/dev/null | while IFS=: read -r con_prio con_type con_name; do
          if [ "$con_type" = "802-11-wireless" ] && [ "$con_name" != "dvswitch-fallback-ap" ]; then
            if [ -z "$con_prio" ] || [ "$con_prio" -lt 10 ] 2>/dev/null; then
              nmcli connection modify id "$con_name" connection.autoconnect-priority 10 >/dev/null 2>&1 || true
            fi
          fi
        done
        if ! nmcli -t -f NAME connection show 2>/dev/null | grep -Fxq "dvswitch-fallback-ap"; then
          nmcli connection add type wifi ifname "$WIFI_IFACE" con-name dvswitch-fallback-ap autoconnect yes ssid DVSwitch-Console >/dev/null 2>&1 && \\
          nmcli connection modify id dvswitch-fallback-ap \\
            connection.autoconnect yes \\
            connection.autoconnect-priority -100 \\
            connection.autoconnect-retries 0 \\
            802-11-wireless.mode ap \\
            802-11-wireless.band bg \\
            802-11-wireless.channel 6 \\
            ipv4.method shared \\
            ipv4.addresses 10.42.0.1/24 \\
            ipv6.method disabled >/dev/null 2>&1 || true
          nmcli radio wifi on >/dev/null 2>&1 || true
        fi
      fi
    fi
  - |
    if [ ! -f /var/lib/dvswitch-firstboot.done ]; then
      exec > /var/log/dvswitch-firstboot.log 2>&1
      echo "[$(date -Is)] Starting DVSwitch Console first-boot provisioning..."
      curl -fsSL https://raw.githubusercontent.com/shawpbx/DVSwitch-Console/main/install.sh -o /tmp/dvswitch-install.sh
      bash /tmp/dvswitch-install.sh ${flagStr}
      rm -f /tmp/dvswitch-install.sh
      touch /var/lib/dvswitch-firstboot.done
      echo "[$(date -Is)] DVSwitch Console first-boot provisioning complete."
    fi
`;
  }, [
    options.configureUfwFirewall,
    options.installAnalogBridge,
    options.installAnalogReflector,
    options.installLocalAllStarLink,
    options.installMmdvmBridge,
    options.webGuiPort,
  ]);

  const handleCopyText = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedArtifact(key);
      setTimeout(() => setCopiedArtifact((prev) => (prev === key ? null : prev)), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleDownloadBlob = (filename: string, content: string, mime: string) => {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const fetchPackages = useCallback(async () => {
    try {
      const res = await authFetch('/api/installer/packages');
      if (!res.ok) return;
      const data = (await res.json()) as {
        checkedAt: string;
        packages: InstallerPackageStatus[];
      };
      setPackages(data.packages);
      setLastCheckedAt(data.checkedAt);
    } catch {
      // Non-fatal
    }
  }, []);

  useEffect(() => {
    void fetchPackages();
  }, [fetchPackages, options]);

  useEffect(() => {
    if (!isEditingPort) {
      setPortInput(String(options.webGuiPort));
    }
  }, [options.webGuiPort, isEditingPort]);

  useEffect(() => {
    if (!isEditingHttpsPort) {
      setHttpsPortInput(String(options.webGuiHttpsPort ?? 8443));
    }
  }, [options.webGuiHttpsPort, isEditingHttpsPort]);

  useEffect(() => {
    setTlsCertPathInput(options.webGuiTlsCertPath ?? '/etc/dvswitch-webgui/ssl/cert.pem');
    setTlsKeyPathInput(options.webGuiTlsKeyPath ?? '/etc/dvswitch-webgui/ssl/key.pem');
  }, [options.webGuiTlsCertPath, options.webGuiTlsKeyPath]);

  useEffect(() => {
    if (host.tls) {
      setTlsStatus(host.tls);
    }
  }, [host.tls]);

  useEffect(() => {
    if (!isEditingIaxPort) {
      setIaxPortInput(String(options.aslIaxPort ?? 4569));
    }
  }, [options.aslIaxPort, isEditingIaxPort]);

  // Fetch initial installer job state and poll while running
  useEffect(() => {
    let active = true;
    let wasRunning = false;
    const fetchJob = async () => {
      try {
        const res = await authFetch('/api/installer/run/status');
        if (!res.ok || !active) return;
        const data = (await res.json()) as InstallerRunState;
        setInstallJob(data);
        if (wasRunning && data.status !== 'running') {
          setActiveComponentKey(null);
          setUpgradingAll(false);
          void fetchPackages();
          void onRefreshSnapshot();
        }
        wasRunning = data.status === 'running';
      } catch {
        // Ignore transient errors
      }
    };

    void fetchJob();
    const interval = window.setInterval(() => {
      setInstallJob((curr) => {
        if (curr?.status === 'running') {
          void fetchJob();
        }
        return curr;
      });
    }, 600);

    return () => {
      active = false;
      window.clearInterval(interval);
    };
  }, [fetchPackages, onRefreshSnapshot]);

  const parsedPort = Number(portInput);
  const hasValidPort =
    portInput.length > 0 &&
    Number.isInteger(parsedPort) &&
    parsedPort >= 1 &&
    parsedPort <= 65535;

  const parsedIaxPort = Number(iaxPortInput);
  const hasValidIaxPort =
    iaxPortInput.length > 0 &&
    Number.isInteger(parsedIaxPort) &&
    parsedIaxPort >= 1 &&
    parsedIaxPort <= 65535;

  const parsedHttpsPort = Number(httpsPortInput);
  const hasValidHttpsPort =
    httpsPortInput.length > 0 &&
    Number.isInteger(parsedHttpsPort) &&
    parsedHttpsPort >= 1 &&
    parsedHttpsPort <= 65535;

  const effectiveOptions = useMemo(
    () => ({
      ...options,
      webGuiPort: hasValidPort ? parsedPort : options.webGuiPort,
      webGuiHttpsPort: hasValidHttpsPort ? parsedHttpsPort : options.webGuiHttpsPort ?? 8443,
      aslIaxPort: hasValidIaxPort ? parsedIaxPort : options.aslIaxPort ?? 4569,
    }),
    [
      options,
      hasValidPort,
      parsedPort,
      hasValidHttpsPort,
      parsedHttpsPort,
      hasValidIaxPort,
      parsedIaxPort,
    ]
  );

  const handlePortChange = (raw: string) => {
    const digitsOnly = raw.replace(/\D/g, '').slice(0, 5);
    setPortInput(digitsOnly);
  };

  const commitPort = () => {
    setIsEditingPort(false);
    const parsed = Number(portInput);
    if (portInput.length === 0 || !Number.isInteger(parsed)) {
      setPortInput(String(options.webGuiPort));
      return;
    }
    const clamped = Math.max(1, Math.min(65535, parsed));
    setPortInput(String(clamped));
    if (clamped !== options.webGuiPort) {
      void onUpdateOptions({ webGuiPort: clamped });
    }
  };

  const handleHttpsPortChange = (raw: string) => {
    const digitsOnly = raw.replace(/\D/g, '').slice(0, 5);
    setHttpsPortInput(digitsOnly);
  };

  const commitHttpsPort = () => {
    setIsEditingHttpsPort(false);
    const parsed = Number(httpsPortInput);
    const fallback = options.webGuiHttpsPort ?? 8443;
    if (httpsPortInput.length === 0 || !Number.isInteger(parsed)) {
      setHttpsPortInput(String(fallback));
      return;
    }
    const clamped = Math.max(1, Math.min(65535, parsed));
    setHttpsPortInput(String(clamped));
    if (clamped !== fallback) {
      void onUpdateOptions({ webGuiHttpsPort: clamped });
    }
  };

  const handleRegenerateTlsCert = async () => {
    setRegeneratingCert(true);
    setTlsMessage(null);
    try {
      const res = await authFetch('/api/tls/regenerate', { method: 'POST' });
      const data = (await res.json()) as TlsStatusInfo & { error?: string };
      if (!res.ok) {
        setTlsMessage(data.error || 'Failed to regenerate TLS certificate.');
        return;
      }
      setTlsStatus(data);
      setTlsMessage(
        data.active
          ? `Regenerated SAN TLS certificate and hot-reloaded HTTPS on TCP ${data.httpsPort}.`
          : `Generated self-signed SAN TLS certificate at ${data.certPath}.`
      );
      await onRefreshSnapshot();
    } catch (err) {
      setTlsMessage((err as Error).message || 'Failed to regenerate TLS certificate.');
    } finally {
      setRegeneratingCert(false);
    }
  };

  const handleIaxPortChange = (raw: string) => {
    const digitsOnly = raw.replace(/\D/g, '').slice(0, 5);
    setIaxPortInput(digitsOnly);
  };

  const commitIaxPort = () => {
    setIsEditingIaxPort(false);
    const parsed = Number(iaxPortInput);
    const fallback = options.aslIaxPort ?? 4569;
    if (iaxPortInput.length === 0 || !Number.isInteger(parsed)) {
      setIaxPortInput(String(fallback));
      return;
    }
    const clamped = Math.max(1, Math.min(65535, parsed));
    setIaxPortInput(String(clamped));
    if (clamped !== fallback) {
      void onUpdateOptions({ aslIaxPort: clamped });
    }
  };

  const generatedScript = useMemo(
    () =>
      generateDebian13InstallerScript(
        station,
        bridges,
        effectiveOptions,
        analogReflectorEnableAtBoot,
        analogReflector
      ),
    [station, bridges, effectiveOptions, analogReflectorEnableAtBoot, analogReflector]
  );

  const scriptLineCount = useMemo(() => generatedScript.split('\n').length, [generatedScript]);

  const handleCopyScript = async () => {
    await navigator.clipboard.writeText(generatedScript);
    setCopiedScript(true);
    setTimeout(() => setCopiedScript(false), 1800);
  };

  const handleBundleAction = async (
    bundleKey: 'dvswitch-suite' | 'asl3-suite',
    action: 'install' | 'remove' | 'upgrade'
  ) => {
    setActiveComponentKey(bundleKey);
    try {
      const bodyPayload: Record<string, unknown> = {
        bundle: bundleKey,
        action,
      };
      if (bundleKey === 'asl3-suite') {
        const chosenPort = hasValidIaxPort ? parsedIaxPort : options.aslIaxPort ?? 4569;
        bodyPayload.aslNodeLookupMethod = options.aslNodeLookupMethod ?? 'both';
        bodyPayload.aslIaxPort = chosenPort;
        if (chosenPort !== (options.aslIaxPort ?? 4569)) {
          await onUpdateOptions({ aslIaxPort: chosenPort });
        }
      }
      const res = await authFetch('/api/installer/bundle', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(bodyPayload),
      });
      const data = (await res.json()) as InstallerRunState | { job?: InstallerRunState };
      if ('status' in data) {
        setInstallJob(data);
        if (data.status !== 'running') {
          setActiveComponentKey(null);
          await fetchPackages();
          await onRefreshSnapshot();
        }
      } else if (data.job) {
        setInstallJob(data.job);
      }
    } catch {
      setActiveComponentKey(null);
    }
  };

  const handleRunInstallerFromWebUi = async () => {
    setStartingInstall(true);
    try {
      const res = await authFetch('/api/installer/run', { method: 'POST' });
      const data = (await res.json()) as InstallerRunState | { job?: InstallerRunState };
      if ('status' in data) {
        setInstallJob(data);
      } else if (data.job) {
        setInstallJob(data.job);
      }
    } finally {
      setStartingInstall(false);
    }
  };

  const handleCheckUpdates = async () => {
    setCheckingUpdates(true);
    try {
      const res = await authFetch('/api/installer/check-updates', { method: 'POST' });
      if (!res.ok) return;
      const data = (await res.json()) as {
        checkedAt: string;
        packages: InstallerPackageStatus[];
      };
      setPackages(data.packages);
      setLastCheckedAt(data.checkedAt);
    } finally {
      setCheckingUpdates(false);
    }
  };

  const handleComponentAction = async (
    componentKey: string,
    action: 'install' | 'remove' | 'upgrade'
  ) => {
    setActiveComponentKey(componentKey);
    try {
      const res = await authFetch('/api/installer/component', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key: componentKey, action }),
      });
      const data = (await res.json()) as InstallerRunState | { job?: InstallerRunState };
      if ('status' in data) {
        setInstallJob(data);
        if (data.status !== 'running') {
          setActiveComponentKey(null);
          await fetchPackages();
          await onRefreshSnapshot();
        }
      } else if (data.job) {
        setInstallJob(data.job);
      }
    } catch {
      setActiveComponentKey(null);
    }
  };

  const handleFeatureModuleAction = async (
    moduleId: ConsoleFeatureModuleDef['id'],
    action: 'install' | 'remove'
  ) => {
    setActiveFeatureModuleId(moduleId);
    setFeatureModuleNotice(null);
    try {
      const res = await authFetch('/api/installer/feature-module', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ moduleId, action }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        label?: string;
        notes?: string[];
        error?: string;
      };
      if (!res.ok) {
        setFeatureModuleNotice({
          tone: 'error',
          text: data.error || `Failed to ${action} module`,
        });
        return;
      }
      await onRefreshSnapshot();
      const extraNote =
        Array.isArray(data.notes) && data.notes.length > 0 ? ` · ${data.notes.join(' ')}` : '';
      setFeatureModuleNotice({
        tone: 'success',
        text: `${data.label ?? moduleId} ${action === 'install' ? 'installed and enabled' : 'removed from active modules'}${extraNote}`,
      });
    } catch (err) {
      setFeatureModuleNotice({
        tone: 'error',
        text: (err as Error).message || 'Network error while updating module',
      });
    } finally {
      setActiveFeatureModuleId(null);
    }
  };

  const handleUpgradeAll = async () => {
    setUpgradingAll(true);
    try {
      const res = await authFetch('/api/installer/upgrade-all', { method: 'POST' });
      const data = (await res.json()) as InstallerRunState | { job?: InstallerRunState };
      if ('status' in data) {
        setInstallJob(data);
        if (data.status !== 'running') {
          setUpgradingAll(false);
          await fetchPackages();
          await onRefreshSnapshot();
        }
      } else if (data.job) {
        setInstallJob(data.job);
      }
    } catch {
      setUpgradingAll(false);
    }
  };

  const handleSaveConfigsOnly = async () => {
    setDeployingOnly(true);
    try {
      const result = await onDeployConfigs();
      if (result) setDeployResult(result);
    } finally {
      setDeployingOnly(false);
    }
  };

  const packageByKey = useMemo(
    () => new Map(packages.map((p) => [p.key, p])),
    [packages]
  );

  const outdatedCount = useMemo(
    () => packages.filter((p) => p.installed && p.updateAvailable).length,
    [packages]
  );

  const installedCount = useMemo(
    () => packages.filter((p) => p.installed).length,
    [packages]
  );

  const isRunning = installJob?.status === 'running';
  const enabledBridges = bridges.filter((b) => b.enabled);
  const enabledBridgeCount = enabledBridges.length;
  const localAslBridgeCount = enabledBridges.filter((b) => isLocalAslBridge(b)).length;
  const remoteAslBridgeCount = enabledBridgeCount - localAslBridgeCount;

  const renderSingleServiceActions = (componentKey: string, isCheckedInScript: boolean) => {
    const pkgInfo = packageByKey.get(componentKey);
    const isInstalled = pkgInfo ? pkgInfo.installed : isCheckedInScript;
    const hasUpdate = Boolean(pkgInfo?.updateAvailable);
    const busyThis = activeComponentKey === componentKey && isRunning;

    return (
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
        <div className="font-mono text-[11px] text-[#94A3B8]">
          {isInstalled ? (
            <span className="text-[#22C55E]">
              Installed{pkgInfo?.installedVersion ? ` · ${pkgInfo.installedVersion}` : ''}
            </span>
          ) : (
            <span className="text-[#64748B]">Not installed</span>
          )}
          {hasUpdate && pkgInfo?.candidateVersion && (
            <span className="ml-2 text-[#F59E0B]">
              Update: {pkgInfo.candidateVersion}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          {isInstalled ? (
            <>
              {hasUpdate && (
                <button
                  type="button"
                  disabled={isRunning}
                  onClick={(e) => {
                    e.preventDefault();
                    void handleComponentAction(componentKey, 'upgrade');
                  }}
                  className="inline-flex items-center gap-1 rounded border border-[#F59E0B]/60 bg-[#231A0B] px-2 py-1 text-[11px] font-medium text-[#FCD34D] hover:border-[#F59E0B] disabled:opacity-40 cursor-pointer"
                >
                  <ArrowUpCircle className="h-3 w-3" />
                  <span>{busyThis ? 'Updating...' : 'Update'}</span>
                </button>
              )}
              <button
                type="button"
                disabled={isRunning}
                onClick={(e) => {
                  e.preventDefault();
                  void handleComponentAction(componentKey, 'remove');
                }}
                className="inline-flex items-center gap-1 rounded border border-[#222B38] bg-[#0B0F14] px-2 py-1 text-[11px] font-medium text-[#FCA5A5] hover:border-[#EF4444] disabled:opacity-40 cursor-pointer"
              >
                <Trash2 className="h-3 w-3" />
                <span>{busyThis ? 'Working...' : 'Remove'}</span>
              </button>
            </>
          ) : (
            <button
              type="button"
              disabled={isRunning}
              onClick={(e) => {
                e.preventDefault();
                void handleComponentAction(componentKey, 'install');
              }}
              className="inline-flex items-center gap-1 rounded border border-[#0284C7]/60 bg-[#0C2438] px-2.5 py-1 text-[11px] font-medium text-[#38BDF8] hover:border-[#38BDF8] disabled:opacity-40 cursor-pointer"
            >
              <Plus className="h-3 w-3" />
              <span>{busyThis ? 'Installing...' : 'Install Only'}</span>
            </button>
          )}
        </div>
      </div>
    );
  };

  const onboardingComplete =
    Boolean(options.initialInstallCompleted) || installJob?.status === 'completed';

  return (
    <div className="space-y-6">
      {onboardingMode && (
        <div
          className={`rounded-md border px-5 py-4 flex flex-wrap items-center justify-between gap-4 ${
            onboardingComplete
              ? 'border-[#22C55E]/40 bg-[#0D2116]'
              : 'border-[#38BDF8]/40 bg-[#0F1B26]'
          }`}
        >
          <div className="flex items-start gap-3 max-w-2xl">
            {onboardingComplete ? (
              <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-[#22C55E]" />
            ) : (
              <Terminal className="mt-0.5 h-5 w-5 shrink-0 text-[#38BDF8]" />
            )}
            <div>
              <h2 className="text-sm font-semibold text-[#EEF2F6]">
                {onboardingComplete
                  ? 'Step 2 of 2 Complete — System Installation Finished'
                  : 'Step 2 of 2 — Pick Modules & Run Full Installer'}
              </h2>
              <p className="mt-1 text-xs text-[#CBD5E1]">
                {onboardingComplete
                  ? 'Your selected DVSwitch & AllStarLink packages have been installed. Click Continue to enter the DVSwitch Console and add your first Analog_Bridge instance.'
                  : 'Select the DVSwitch and AllStarLink modules you want installed below, verify the WebGUI listen port (default 8081), then click "Run Full Installer" to finish first-time setup.'}
              </p>
            </div>
          </div>

          {onboardingComplete && onCompleteOnboarding ? (
            <button
              type="button"
              onClick={onCompleteOnboarding}
              className="inline-flex items-center gap-2 rounded-md bg-[#16A34A] px-4 py-2 text-xs font-semibold text-white hover:bg-[#15803D] whitespace-nowrap shrink-0 cursor-pointer"
            >
              <span>Continue to DVSwitch Console</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          ) : (
            <button
              type="button"
              disabled={startingInstall || isRunning}
              onClick={handleRunInstallerFromWebUi}
              className="inline-flex items-center gap-2 rounded-md bg-[#0284C7] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0369A1] disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Play className="h-3.5 w-3.5" />
              <span>{isRunning ? 'Installing Modules...' : 'Run Full Installer'}</span>
            </button>
          )}
        </div>
      )}

      {/* Direct WebUI Install, Package Update Checker & Zero-Reinstall Config Deploy Panel */}
      <section className="rounded-md border border-[#222B38] bg-[#11161D] p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="max-w-2xl">
            <h2 className="text-base font-semibold text-[#EEF2F6]">
              Systems Installer &amp; Single-Service Package Manager (Debian 13)
            </h2>
            <p className="mt-1.5 text-sm leading-relaxed text-[#94A3B8]">
              Install, remove, or update individual services below without touching other daemons, check for APT &amp; source updates, or run the full Debian 13 installer for all{' '}
              <span className="font-mono text-xs text-[#CBD5E1]">{enabledBridgeCount} Analog_Bridge</span>{' '}
              instances.
            </p>
            <div className="mt-2 font-mono text-xs text-[#94A3B8]">
              Host: {host.hostname} · {host.osRelease} ·{' '}
              <span className={host.mode === 'live-debian' ? 'text-[#22C55E]' : 'text-[#38BDF8]'}>
                {host.mode === 'live-debian'
                  ? 'Live Debian Root Execution Ready'
                  : 'Workbench Staging Mode (runs live when started with sudo DVSWITCH_LIVE_MODE=true)'}
              </span>
            </div>
            <div className="mt-1 font-mono text-[11px] text-[#64748B]">
              {installedCount} installed ·{' '}
              <span className={outdatedCount > 0 ? 'text-[#F59E0B]' : 'text-[#22C55E]'}>
                {outdatedCount > 0
                  ? `${outdatedCount} package update(s) available`
                  : 'All installed packages up to date'}
              </span>
              {lastCheckedAt && ` · Checked ${new Date(lastCheckedAt).toLocaleTimeString()}`}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <GitHubUpdateButton
              checking={githubUpdate.checking}
              applying={githubUpdate.applying}
              updateAvailable={githubUpdate.status?.updateAvailable}
              canApply={githubUpdate.status?.canApplyInWebUi}
              behindBy={githubUpdate.status?.behindBy}
              disabled={isRunning}
              onClick={() => void githubUpdate.checkForUpdates()}
              onApply={() => void githubUpdate.applyUpdate()}
            />

            <button
              type="button"
              disabled={checkingUpdates || isRunning}
              onClick={() => void handleCheckUpdates()}
              className="inline-flex items-center gap-2 rounded-md border border-[#222B38] bg-[#0B0F14] px-3.5 py-2 text-xs font-medium text-[#CBD5E1] hover:border-[#38BDF8] disabled:opacity-40 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${checkingUpdates ? 'animate-spin text-[#38BDF8]' : ''}`} />
              <span>{checkingUpdates ? 'Checking...' : 'Check APT Updates'}</span>
            </button>

            {outdatedCount > 0 && (
              <button
                type="button"
                disabled={upgradingAll || isRunning}
                onClick={() => void handleUpgradeAll()}
                className="inline-flex items-center gap-2 rounded-md border border-[#F59E0B]/60 bg-[#231A0B] px-3.5 py-2 text-xs font-medium text-[#FCD34D] hover:border-[#F59E0B] disabled:opacity-40 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <ArrowUpCircle className="h-3.5 w-3.5" />
                <span>{upgradingAll ? 'Updating...' : `Update All (${outdatedCount})`}</span>
              </button>
            )}

            <button
              type="button"
              disabled={deployingOnly || isRunning}
              onClick={handleSaveConfigsOnly}
              className="inline-flex items-center gap-2 rounded-md border border-[#222B38] bg-[#181F29] px-3.5 py-2 text-xs font-medium text-[#EEF2F6] hover:border-[#38BDF8] disabled:opacity-40 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${deployingOnly ? 'animate-spin text-[#38BDF8]' : ''}`} />
              <span>{deployingOnly ? 'Applying...' : 'Save & Reload Configs Only'}</span>
            </button>

            <button
              type="button"
              disabled={startingInstall || isRunning}
              onClick={handleRunInstallerFromWebUi}
              className="inline-flex items-center gap-2 rounded-md bg-[#0284C7] px-4 py-2 text-xs font-medium text-white hover:bg-[#0369A1] disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Play className="h-3.5 w-3.5" />
              <span>
                {isRunning
                  ? 'Running Task...'
                  : 'Run Full Installer'}
              </span>
            </button>
          </div>
        </div>

        {/* GitHub Console Update Report */}
        <GitHubUpdateBanner
          status={githubUpdate.status}
          applyResult={githubUpdate.applyResult}
          error={githubUpdate.error}
          errorOutput={githubUpdate.errorOutput}
          applying={githubUpdate.applying}
          checking={githubUpdate.checking}
          reloadingAfterRestart={githubUpdate.reloadingAfterRestart}
          onApply={() => void githubUpdate.applyUpdate()}
          onRecheck={() => void githubUpdate.checkForUpdates()}
          onDismiss={githubUpdate.dismiss}
        />

        {/* Save-without-reinstall report */}
        {deployResult && (
          <div className="rounded-md border border-[#16A34A]/40 bg-[#0D2118] px-4 py-3 text-xs text-[#BBF7D0]">
            <div className="font-semibold text-[#DCFCE7]">
              Saved {deployResult.writtenFiles.length} config files without reinstalling DVSwitch
            </div>
            <div className="mt-1 font-mono text-[11px] text-[#86EFAC]">
              Target: {deployResult.targetDir} · Reloaded services: {deployResult.restartedServices.join(', ') || 'None'}
            </div>
          </div>
        )}

        {/* Live WebUI Installer Console Output */}
        {installJob && installJob.logs.length > 0 && (
          <div className="rounded-md border border-[#1E2734] bg-[#0B0F14]">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1E2734] px-4 py-2 font-mono text-xs">
              <div className="flex items-center gap-2">
                <Terminal className="h-3.5 w-3.5 text-[#38BDF8]" />
                <span className="text-[#EEF2F6]">{installJob.currentStep}</span>
              </div>
              <span
                className={
                  installJob.status === 'completed'
                    ? 'text-[#22C55E]'
                    : installJob.status === 'failed'
                    ? 'text-[#EF4444]'
                    : 'text-[#F59E0B]'
                }
              >
                {installJob.status === 'running'
                  ? 'RUNNING'
                  : installJob.status === 'completed'
                  ? 'COMPLETED (exit 0)'
                  : `FAILED (exit ${installJob.exitCode ?? 1})`}
              </span>
            </div>
            <pre className="max-h-56 overflow-auto p-3.5 font-mono text-[11.5px] leading-relaxed text-[#CBD5E1]">
              {installJob.logs.join('\n')}
            </pre>
          </div>
        )}
      </section>

      {/* Configurator + Script Inspector Split */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-start">
        {/* Left: Options Matrix */}
        <div className="lg:col-span-5 space-y-5">
          {/* Architecture Selection */}
          <section className="rounded-md border border-[#222B38] bg-[#11161D] p-5">
            <div className="mb-3 flex items-center gap-2">
              <Cpu className="h-4 w-4 text-[#94A3B8]" />
              <h3 className="text-sm font-semibold text-[#EEF2F6]">Target Architecture</h3>
            </div>
            <div className="space-y-2">
              {ARCH_OPTIONS.map((arch) => {
                const active = options.architecture === arch.value;
                return (
                  <button
                    key={arch.value}
                    type="button"
                    onClick={() => void onUpdateOptions({ architecture: arch.value })}
                    className={`w-full rounded-md border p-3 text-left transition-colors cursor-pointer ${
                      active
                        ? 'border-[#38BDF8] bg-[#0C2438]/60'
                        : 'border-[#222B38] bg-[#0B0F14] hover:border-[#334155]'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-mono text-xs font-semibold text-[#EEF2F6]">
                        {arch.label}
                      </span>
                      <span className="font-mono text-[11px] text-[#38BDF8]">
                        {active ? 'Selected' : ''}
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-[#94A3B8]">{arch.detail}</p>
                  </button>
                );
              })}
            </div>
          </section>

          {/* Group 1: DVSwitch Core Suite — One-Click Install */}
          {(() => {
            const suiteStatuses = DVSWITCH_SUITE_COMPONENTS.map((comp) => {
              const pkgInfo = packageByKey.get(comp.componentKey);
              const isInstalled = pkgInfo ? pkgInfo.installed : Boolean(options[comp.optionKey]);
              return { comp, pkgInfo, isInstalled };
            });
            const suiteInstalledCount = suiteStatuses.filter((s) => s.isInstalled).length;
            const suiteAllInstalled = suiteInstalledCount === DVSWITCH_SUITE_COMPONENTS.length;
            const suiteHasUpdates = suiteStatuses.some(
              (s) => s.isInstalled && Boolean(s.pkgInfo?.updateAvailable)
            );
            const suiteBusy = activeComponentKey === 'dvswitch-suite' && isRunning;

            return (
              <section className="rounded-md border border-[#222B38] bg-[#11161D] p-5 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#1E2734] pb-3.5">
                  <div className="space-y-1">
                    <h3 className="text-sm font-semibold text-[#EEF2F6]">
                      DVSwitch Suite (One-Click Install)
                    </h3>
                    <p className="text-xs text-[#94A3B8]">
                      Installs MMDVM_Bridge, Analog_Bridge, md380-emu, YSFGateway, P25Gateway, NXDNGateway, and Analog_Reflector together.
                    </p>
                    <div className="font-mono text-[11px] tabular-nums">
                      <span
                        className={
                          suiteAllInstalled
                            ? 'text-[#22C55E]'
                            : suiteInstalledCount > 0
                            ? 'text-[#38BDF8]'
                            : 'text-[#64748B]'
                        }
                      >
                        {suiteInstalledCount} / {DVSWITCH_SUITE_COMPONENTS.length} installed
                      </span>
                      {suiteHasUpdates && (
                        <span className="ml-2 text-[#F59E0B]">· Update(s) available</span>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {!suiteAllInstalled && (
                      <button
                        type="button"
                        disabled={isRunning}
                        onClick={() => void handleBundleAction('dvswitch-suite', 'install')}
                        className="inline-flex items-center gap-1.5 rounded-md bg-[#0284C7] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#0369A1] disabled:opacity-40 cursor-pointer"
                      >
                        <Play className="h-3.5 w-3.5" />
                        <span>
                          {suiteBusy
                            ? 'Installing Suite...'
                            : suiteInstalledCount > 0
                            ? 'Install Missing DVSwitch'
                            : 'Install DVSwitch Suite'}
                        </span>
                      </button>
                    )}
                    {suiteHasUpdates && (
                      <button
                        type="button"
                        disabled={isRunning}
                        onClick={() => void handleBundleAction('dvswitch-suite', 'upgrade')}
                        className="inline-flex items-center gap-1.5 rounded-md border border-[#F59E0B]/60 bg-[#231A0B] px-3 py-2 text-xs font-medium text-[#FCD34D] hover:border-[#F59E0B] disabled:opacity-40 cursor-pointer"
                      >
                        <ArrowUpCircle className="h-3.5 w-3.5" />
                        <span>{suiteBusy ? 'Updating...' : 'Update Suite'}</span>
                      </button>
                    )}
                    {suiteInstalledCount > 0 && (
                      <button
                        type="button"
                        disabled={isRunning}
                        onClick={() => void handleBundleAction('dvswitch-suite', 'remove')}
                        className="inline-flex items-center gap-1.5 rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 text-xs font-medium text-[#FCA5A5] hover:border-[#EF4444] disabled:opacity-40 cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        <span>{suiteBusy ? 'Working...' : 'Remove Suite'}</span>
                      </button>
                    )}
                  </div>
                </div>

                <div className="divide-y divide-[#1A222E]">
                  {suiteStatuses.map(({ comp, pkgInfo, isInstalled }) => (
                    <div
                      key={comp.componentKey}
                      className="flex items-start justify-between gap-3 py-2.5 first:pt-0 last:pb-0"
                    >
                      <div className="min-w-0">
                        <div className="flex items-baseline gap-2">
                          <span className="text-xs font-medium text-[#EEF2F6]">{comp.label}</span>
                          <span className="font-mono text-[10.5px] text-[#64748B]">{comp.pkg}</span>
                        </div>
                        <p className="mt-0.5 text-[11px] text-[#94A3B8]">{comp.description}</p>
                      </div>
                      <div className="shrink-0 text-right font-mono text-[11px] tabular-nums">
                        {isInstalled ? (
                          <div className="text-[#22C55E]">
                            Installed
                            {pkgInfo?.installedVersion ? (
                              <div className="text-[10px] text-[#64748B]">
                                {pkgInfo.installedVersion}
                              </div>
                            ) : null}
                          </div>
                        ) : (
                          <span className="text-[#64748B]">Not installed</span>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            );
          })()}

          {/* Group 2: AllStarLink 3 Suite — One-Click Install with node_lookup_method & IAX2 Port */}
          {(() => {
            const asl3Pkg = packageByKey.get('asl3');
            const nodelistPkg = packageByKey.get('asl3-update-nodelist');
            const asl3Installed = asl3Pkg
              ? asl3Pkg.installed
              : Boolean(options.installLocalAllStarLink);
            const nodelistInstalled = nodelistPkg
              ? nodelistPkg.installed
              : Boolean(options.installAsl3UpdateNodelist);
            const aslInstalledCount = (asl3Installed ? 1 : 0) + (nodelistInstalled ? 1 : 0);
            const aslAllInstalled = aslInstalledCount === 2;
            const aslHasUpdates =
              (asl3Installed && Boolean(asl3Pkg?.updateAvailable)) ||
              (nodelistInstalled && Boolean(nodelistPkg?.updateAvailable));
            const aslBusy = activeComponentKey === 'asl3-suite' && isRunning;

            return (
              <section className="rounded-md border border-[#222B38] bg-[#11161D] p-5 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#1E2734] pb-3.5">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <Server className="h-4 w-4 text-[#22C55E]" />
                      <h3 className="text-sm font-semibold text-[#EEF2F6]">
                        AllStarLink 3 Suite (One-Click Install)
                      </h3>
                    </div>
                    <p className="text-xs text-[#94A3B8]">
                      Installs Local AllStarLink 3 (<span className="font-mono text-[#CBD5E1]">asl3</span>) and Node List Installer (<span className="font-mono text-[#CBD5E1]">asl3-update-nodelist</span>) together with your preferred lookup method and IAX2 port.
                    </p>
                    <div className="font-mono text-[11px] tabular-nums">
                      <span
                        className={
                          aslAllInstalled
                            ? 'text-[#22C55E]'
                            : aslInstalledCount > 0
                            ? 'text-[#38BDF8]'
                            : 'text-[#64748B]'
                        }
                      >
                        {aslInstalledCount} / 2 installed
                      </span>
                      <span className="ml-2 text-[#64748B]">
                        · {localAslBridgeCount} local · {remoteAslBridgeCount} remote
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {!aslAllInstalled && (
                      <button
                        type="button"
                        disabled={isRunning}
                        onClick={() => void handleBundleAction('asl3-suite', 'install')}
                        className="inline-flex items-center gap-1.5 rounded-md bg-[#0284C7] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#0369A1] disabled:opacity-40 cursor-pointer"
                      >
                        <Play className="h-3.5 w-3.5" />
                        <span>
                          {aslBusy ? 'Installing ASL3...' : 'Install AllStarLink 3 Suite'}
                        </span>
                      </button>
                    )}
                    {aslHasUpdates && (
                      <button
                        type="button"
                        disabled={isRunning}
                        onClick={() => void handleBundleAction('asl3-suite', 'upgrade')}
                        className="inline-flex items-center gap-1.5 rounded-md border border-[#F59E0B]/60 bg-[#231A0B] px-3 py-2 text-xs font-medium text-[#FCD34D] hover:border-[#F59E0B] disabled:opacity-40 cursor-pointer"
                      >
                        <ArrowUpCircle className="h-3.5 w-3.5" />
                        <span>{aslBusy ? 'Updating...' : 'Update Suite'}</span>
                      </button>
                    )}
                    {aslInstalledCount > 0 && (
                      <button
                        type="button"
                        disabled={isRunning}
                        onClick={() => void handleBundleAction('asl3-suite', 'remove')}
                        className="inline-flex items-center gap-1.5 rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 text-xs font-medium text-[#FCA5A5] hover:border-[#EF4444] disabled:opacity-40 cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        <span>{aslBusy ? 'Working...' : 'Remove Suite'}</span>
                      </button>
                    )}
                  </div>
                </div>

                {/* Included packages status */}
                <div className="divide-y divide-[#1A222E]">
                  <div className="flex items-start justify-between gap-3 pb-2.5">
                    <div className="min-w-0">
                      <div className="flex items-baseline gap-2">
                        <span className="text-xs font-medium text-[#EEF2F6]">
                          Local AllStarLink 3 (asterisk.service)
                        </span>
                        <span className="font-mono text-[10.5px] text-[#64748B]">asl3</span>
                      </div>
                      <p className="mt-0.5 text-[11px] text-[#94A3B8]">
                        Adds the official ASL3 Debian 13 repository, installs Asterisk + app_rpt, and deploys /etc/asterisk/rpt.d/dvswitch-usrp.conf.
                      </p>
                    </div>
                    <div className="shrink-0 text-right font-mono text-[11px] tabular-nums">
                      {asl3Installed ? (
                        <div className="text-[#22C55E]">
                          Installed
                          {asl3Pkg?.installedVersion ? (
                            <div className="text-[10px] text-[#64748B]">
                              {asl3Pkg.installedVersion}
                            </div>
                          ) : null}
                        </div>
                      ) : (
                        <span className="text-[#64748B]">Not installed</span>
                      )}
                    </div>
                  </div>

                  <div className="flex items-start justify-between gap-3 pt-2.5">
                    <div className="min-w-0">
                      <div className="flex items-baseline gap-2">
                        <span className="text-xs font-medium text-[#EEF2F6]">
                          ASL3 Node List Installer
                        </span>
                        <span className="font-mono text-[10.5px] text-[#64748B]">
                          asl3-update-nodelist
                        </span>
                      </div>
                      <p className="mt-0.5 text-[11px] text-[#94A3B8]">
                        Maintains <span className="font-mono text-[#CBD5E1]">/var/lib/asterisk/rpt_extnodes</span> for local file / hybrid node lookups and node descriptions.
                      </p>
                    </div>
                    <div className="shrink-0 text-right font-mono text-[11px] tabular-nums">
                      {nodelistInstalled ? (
                        <div className="text-[#22C55E]">
                          Installed
                          {nodelistPkg?.installedVersion ? (
                            <div className="text-[10px] text-[#64748B]">
                              {nodelistPkg.installedVersion}
                            </div>
                          ) : null}
                        </div>
                      ) : (
                        <span className="text-[#64748B]">Not installed</span>
                      )}
                    </div>
                  </div>
                </div>

                {/* Preferred node_lookup_method + IAX2 Port (always accessible) */}
                <div className="rounded-md border border-[#1E2734] bg-[#0B0F14]/80 p-3.5 space-y-3.5">
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <label className="text-xs font-medium text-[#EEF2F6]">
                        Preferred <span className="font-mono text-[#38BDF8]">node_lookup_method</span>{' '}
                        (<span className="font-mono text-[#CBD5E1]">rpt.conf [general]</span>)
                      </label>
                      <span className="font-mono text-[11px] text-[#38BDF8]">
                        node_lookup_method = {options.aslNodeLookupMethod ?? 'both'}
                      </span>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      {(
                        [
                          {
                            value: 'both' as AslNodeLookupMethod,
                            title: 'both',
                            subtitle: 'DNS primary + local rpt_extnodes fallback',
                          },
                          {
                            value: 'dns' as AslNodeLookupMethod,
                            title: 'dns',
                            subtitle: 'Live AllStarLink DNS lookup only (ASL3 default)',
                          },
                          {
                            value: 'file' as AslNodeLookupMethod,
                            title: 'file',
                            subtitle: 'Local rpt_extnodes file lookup only',
                          },
                        ]
                      ).map((item) => {
                        const active = (options.aslNodeLookupMethod ?? 'both') === item.value;
                        return (
                          <button
                            key={item.value}
                            type="button"
                            onClick={() =>
                              void onUpdateOptions({ aslNodeLookupMethod: item.value })
                            }
                            className={`text-left rounded-md border px-3 py-2 transition-colors cursor-pointer ${
                              active
                                ? 'border-[#38BDF8] bg-[#0C2438]/70 text-[#EEF2F6]'
                                : 'border-[#222B38] bg-[#11161D] text-[#94A3B8] hover:border-[#334155] hover:text-[#EEF2F6]'
                            }`}
                          >
                            <div className="font-mono text-xs font-semibold text-[#EEF2F6]">
                              {item.title}
                            </div>
                            <div className="mt-0.5 text-[11px] text-[#94A3B8] leading-snug">
                              {item.subtitle}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="border-t border-[#1E2734] pt-3 flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <label htmlFor="asl-iax-port" className="block text-xs font-medium text-[#EEF2F6]">
                        AllStarLink IAX2 UDP Port
                      </label>
                      <p className="text-[11px] text-[#94A3B8]">
                        Configured in <span className="font-mono text-[#CBD5E1]">/etc/asterisk/iax.conf</span> (default 4569, range 1–65535).
                      </p>
                    </div>
                    <input
                      id="asl-iax-port"
                      type="text"
                      inputMode="numeric"
                      value={iaxPortInput}
                      onFocus={() => setIsEditingIaxPort(true)}
                      onChange={(e) => handleIaxPortChange(e.target.value)}
                      onBlur={commitIaxPort}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.currentTarget.blur();
                        }
                      }}
                      placeholder="4569"
                      className="w-28 rounded-md border border-[#222B38] bg-[#11161D] px-3 py-1.5 font-mono text-xs text-[#EEF2F6] tabular-nums focus:border-[#38BDF8] focus:outline-none"
                    />
                  </div>
                </div>
              </section>
            );
          })()}

          {/* Group 3: Console Feature Modules (Install Modules Skipped During Setup) */}
          {(() => {
            const asl3Pkg = packageByKey.get('asl3');
            const asl3Ready = asl3Pkg
              ? asl3Pkg.installed
              : Boolean(options.installLocalAllStarLink);
            const installedFeatureCount = CONSOLE_FEATURE_MODULES.filter((m) =>
              m.isEnabled(modules)
            ).length;

            return (
              <section className="rounded-md border border-[#222B38] bg-[#11161D] p-5 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-2 border-b border-[#1E2734] pb-3">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <Blocks className="h-4 w-4 text-[#38BDF8]" />
                      <h3 className="text-sm font-semibold text-[#EEF2F6]">
                        Console Feature Modules
                      </h3>
                    </div>
                    <p className="text-xs text-[#94A3B8]">
                      Install or remove modules that were skipped during initial <span className="font-mono text-[#CBD5E1]">install.sh</span> setup.
                    </p>
                  </div>
                  <span
                    className={`font-mono text-[11px] tabular-nums ${
                      installedFeatureCount === CONSOLE_FEATURE_MODULES.length
                        ? 'text-[#22C55E]'
                        : 'text-[#38BDF8]'
                    }`}
                  >
                    {installedFeatureCount} / {CONSOLE_FEATURE_MODULES.length} installed
                  </span>
                </div>

                {featureModuleNotice && (
                  <div
                    className={`rounded-md border px-3 py-2 text-xs ${
                      featureModuleNotice.tone === 'success'
                        ? 'border-[#16A34A]/40 bg-[#0D2118] text-[#BBF7D0]'
                        : 'border-[#DC2626]/40 bg-[#261114] text-[#FCA5A5]'
                    }`}
                  >
                    {featureModuleNotice.text}
                  </div>
                )}

                <div className="divide-y divide-[#1A222E]">
                  {CONSOLE_FEATURE_MODULES.map((mod) => {
                    const enabled = mod.isEnabled(modules);
                    const busy = activeFeatureModuleId === mod.id;
                    return (
                      <div
                        key={mod.id}
                        className="flex flex-wrap items-start justify-between gap-3 py-3 first:pt-0 last:pb-0"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-baseline gap-2">
                            <span className="text-xs font-medium text-[#EEF2F6]">{mod.label}</span>
                            <span className="font-mono text-[10.5px] text-[#64748B]">
                              {mod.detailBadge}
                            </span>
                          </div>
                          <p className="mt-0.5 text-[11px] text-[#94A3B8]">{mod.description}</p>
                          {mod.requiresAsl3 && !asl3Ready && (
                            <p className="mt-1 text-[11px] text-[#F59E0B]">
                              Requires local AllStarLink 3 / Asterisk — install AllStarLink 3 Suite above for local SIP extensions.
                            </p>
                          )}
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <span
                            className={`font-mono text-[11px] ${
                              enabled ? 'text-[#22C55E]' : 'text-[#64748B]'
                            }`}
                          >
                            {enabled ? 'Installed' : 'Skipped'}
                          </span>
                          {enabled ? (
                            <button
                              type="button"
                              disabled={busy || isRunning}
                              onClick={() => void handleFeatureModuleAction(mod.id, 'remove')}
                              className="inline-flex items-center gap-1 rounded-md border border-[#222B38] bg-[#0B0F14] px-2.5 py-1.5 text-[11px] font-medium text-[#FCA5A5] hover:border-[#EF4444] disabled:opacity-40 cursor-pointer"
                            >
                              <Trash2 className="h-3 w-3" />
                              <span>{busy ? 'Working...' : 'Remove'}</span>
                            </button>
                          ) : (
                            <button
                              type="button"
                              disabled={busy || isRunning}
                              onClick={() => void handleFeatureModuleAction(mod.id, 'install')}
                              className="inline-flex items-center gap-1 rounded-md bg-[#0284C7] px-2.5 py-1.5 text-[11px] font-medium text-white hover:bg-[#0369A1] disabled:opacity-40 cursor-pointer"
                            >
                              <Plus className="h-3 w-3" />
                              <span>{busy ? 'Installing...' : 'Install Module'}</span>
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            );
          })()}

          {/* Optional Add-On Services (DVReflectors & QX-18B) */}
          <section className="rounded-md border border-[#222B38] bg-[#11161D] p-5">
            <div className="mb-3 flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-[#EEF2F6]">Optional Add-On Services</h3>
              <span className="font-mono text-[11px] text-[#64748B]">Install individually</span>
            </div>
            <div className="divide-y divide-[#1A222E]">
              {OPTIONAL_ADDON_COMPONENTS.map((comp) => {
                const checked = Boolean(options[comp.optionKey]);
                return (
                  <div key={comp.componentKey} className="py-3 first:pt-0 last:pb-0">
                    <label className="flex items-start gap-3 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) => void onUpdateOptions({ [comp.optionKey]: e.target.checked })}
                        className="mt-0.5 h-4 w-4 accent-[#0284C7]"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-baseline justify-between gap-2">
                          <span className="text-xs font-medium text-[#EEF2F6]">{comp.label}</span>
                          <span className="font-mono text-[11px] text-[#64748B]">{comp.pkg}</span>
                        </div>
                        <p className="mt-0.5 text-xs text-[#94A3B8]">{comp.description}</p>
                      </div>
                    </label>
                    <div className="pl-7">
                      {renderSingleServiceActions(comp.componentKey, checked)}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          {/* Hardening & Systemd Options */}
          <section className="rounded-md border border-[#222B38] bg-[#11161D] p-5 space-y-3">
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-[#94A3B8]" />
              <h3 className="text-sm font-semibold text-[#EEF2F6]">Debian 13 System Options</h3>
            </div>

            <label className="flex items-start gap-3 cursor-pointer">
              <input
                type="checkbox"
                checked={options.enableQemuArmhfCompat}
                onChange={(e) => void onUpdateOptions({ enableQemuArmhfCompat: e.target.checked })}
                className="mt-0.5 h-4 w-4 accent-[#0284C7]"
              />
              <div className="text-xs">
                <div className="font-medium text-[#EEF2F6]">Enable armhf + qemu-user-static Layer</div>
                <div className="text-[#94A3B8]">Required for md380-emu on 64-bit amd64/arm64 Debian 13</div>
              </div>
            </label>

            <label className="flex items-start gap-3 cursor-pointer">
              <input
                type="checkbox"
                checked={options.configureUfwFirewall}
                onChange={(e) => void onUpdateOptions({ configureUfwFirewall: e.target.checked })}
                className="mt-0.5 h-4 w-4 accent-[#0284C7]"
              />
              <div className="text-xs">
                <div className="font-medium text-[#EEF2F6]">Apply UFW Firewall Port Rules</div>
                <div className="text-[#94A3B8]">Allows only configured TLV, USRP, Master UDP, and WebGUI ports</div>
              </div>
            </label>

            <label className="flex items-start gap-3 cursor-pointer">
              <input
                type="checkbox"
                checked={options.backupExistingConfigs}
                onChange={(e) => void onUpdateOptions({ backupExistingConfigs: e.target.checked })}
                className="mt-0.5 h-4 w-4 accent-[#0284C7]"
              />
              <div className="text-xs">
                <div className="font-medium text-[#EEF2F6]">Timestamp Backup of Existing INI Files</div>
                <div className="text-[#94A3B8]">Preserves existing /opt/Analog_Bridge and MMDVM_Bridge configs</div>
              </div>
            </label>

            <div className="border-t border-[#1E2734] pt-3 space-y-2.5">
              <label className="flex items-start gap-3 cursor-pointer">
                <input
                  type="checkbox"
                  checked={options.installWebGuiService}
                  onChange={(e) => void onUpdateOptions({ installWebGuiService: e.target.checked })}
                  className="mt-0.5 h-4 w-4 accent-[#0284C7]"
                />
                <div className="text-xs">
                  <div className="font-medium text-[#EEF2F6]">Install WebGUI Systemd Service</div>
                  <div className="text-[#94A3B8]">Creates dvswitch-webgui.service with live Debian config control</div>
                </div>
              </label>

              {options.installWebGuiService && (
                <div className="pl-7 space-y-3">
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label htmlFor="webgui-port" className="block text-xs text-[#94A3B8]">
                        HTTP Listen Port (TCP)
                      </label>
                      <input
                        id="webgui-port"
                        type="text"
                        inputMode="numeric"
                        value={portInput}
                        onFocus={() => setIsEditingPort(true)}
                        onChange={(e) => handlePortChange(e.target.value)}
                        onBlur={commitPort}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.currentTarget.blur();
                          }
                        }}
                        placeholder="8081"
                        className="mt-1 w-32 rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-1.5 font-mono text-xs text-[#EEF2F6] tabular-nums focus:border-[#38BDF8] focus:outline-none"
                      />
                    </div>

                    {options.webGuiHttpsEnabled !== false && (
                      <div>
                        <label htmlFor="webgui-https-port" className="block text-xs text-[#94A3B8]">
                          HTTPS Listen Port (TCP)
                        </label>
                        <input
                          id="webgui-https-port"
                          type="text"
                          inputMode="numeric"
                          value={httpsPortInput}
                          onFocus={() => setIsEditingHttpsPort(true)}
                          onChange={(e) => handleHttpsPortChange(e.target.value)}
                          onBlur={commitHttpsPort}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.currentTarget.blur();
                            }
                          }}
                          placeholder="8443"
                          className="mt-1 w-32 rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-1.5 font-mono text-xs text-[#EEF2F6] tabular-nums focus:border-[#38BDF8] focus:outline-none"
                        />
                      </div>
                    )}
                  </div>

                  {/* HTTPS / TLS Toggle & Certificate Controls */}
                  <div className="rounded-md border border-[#1E2734] bg-[#0B0F14] p-3 space-y-2.5">
                    <label className="flex items-start gap-2.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={options.webGuiHttpsEnabled !== false}
                        onChange={(e) =>
                          void onUpdateOptions({ webGuiHttpsEnabled: e.target.checked })
                        }
                        className="mt-0.5 h-3.5 w-3.5 accent-[#0284C7]"
                      />
                      <div className="text-xs">
                        <div className="flex items-center gap-1.5 font-medium text-[#EEF2F6]">
                          <Lock className="h-3.5 w-3.5 text-[#22C55E]" />
                          <span>Enable HTTPS / TLS (Required for Browser Mic &amp; QX18B PTT)</span>
                        </div>
                        <div className="mt-0.5 text-[11px] text-[#94A3B8]">
                          Auto-generates a SAN TLS certificate covering this server&apos;s hostname and LAN IPv4 addresses so browsers allow microphone access.
                        </div>
                      </div>
                    </label>

                    {options.webGuiHttpsEnabled !== false && (
                      <>
                        <label className="flex items-center gap-2.5 pl-6 text-xs text-[#CBD5E1] cursor-pointer">
                          <input
                            type="checkbox"
                            checked={Boolean(options.webGuiRedirectHttpToHttps)}
                            onChange={(e) =>
                              void onUpdateOptions({ webGuiRedirectHttpToHttps: e.target.checked })
                            }
                            className="h-3.5 w-3.5 accent-[#0284C7]"
                          />
                          <span>Auto-redirect HTTP ({effectiveOptions.webGuiPort}) → HTTPS ({effectiveOptions.webGuiHttpsPort})</span>
                        </label>

                        {/* Live Certificate Status */}
                        <div className="border-t border-[#1E2734] pt-2.5 space-y-2 text-[11px]">
                          <div className="flex flex-wrap items-center justify-between gap-2 font-mono">
                            <span className={tlsStatus?.active ? 'text-[#22C55E]' : 'text-[#94A3B8]'}>
                              {tlsStatus?.active
                                ? `HTTPS Active · TCP ${tlsStatus.httpsPort}`
                                : `HTTPS Ready · TCP ${effectiveOptions.webGuiHttpsPort} (starts in production)`}
                            </span>
                            {tlsStatus?.validTo && (
                              <span className="text-[#64748B]">
                                Valid until {new Date(tlsStatus.validTo).toLocaleDateString()}
                              </span>
                            )}
                          </div>

                          {tlsStatus?.sans && tlsStatus.sans.length > 0 && (
                            <div className="font-mono text-[10.5px] text-[#64748B] truncate" title={tlsStatus.sans.join(', ')}>
                              SANs: {tlsStatus.sans.join(', ')}
                            </div>
                          )}

                          {tlsStatus?.error && (
                            <div className="rounded border border-[#DC2626]/40 bg-[#261114] px-2.5 py-1.5 text-[#FCA5A5]">
                              {tlsStatus.error}
                            </div>
                          )}

                          {tlsMessage && (
                            <div className="rounded border border-[#22C55E]/30 bg-[#0D2118] px-2.5 py-1.5 text-[#BBF7D0]">
                              {tlsMessage}
                            </div>
                          )}

                          <div className="flex flex-wrap items-center gap-2 pt-0.5">
                            {tlsStatus?.active && typeof window !== 'undefined' && (
                              <a
                                href={`https://${window.location.hostname}${tlsStatus.httpsPort === 443 ? '' : `:${tlsStatus.httpsPort}`}${window.location.pathname}`}
                                className="inline-flex items-center gap-1 rounded border border-[#22C55E]/50 bg-[#0D2116] px-2.5 py-1 text-[11px] font-medium text-[#86EFAC] hover:border-[#22C55E]"
                              >
                                <Lock className="h-3 w-3" />
                                <span>Open HTTPS Console</span>
                                <ExternalLink className="h-2.5 w-2.5" />
                              </a>
                            )}
                            <button
                              type="button"
                              disabled={regeneratingCert}
                              onClick={() => void handleRegenerateTlsCert()}
                              className="inline-flex items-center gap-1 rounded border border-[#222B38] bg-[#11161D] px-2.5 py-1 text-[11px] font-medium text-[#CBD5E1] hover:border-[#38BDF8] disabled:opacity-40 cursor-pointer"
                            >
                              <RefreshCw className={`h-3 w-3 ${regeneratingCert ? 'animate-spin text-[#38BDF8]' : ''}`} />
                              <span>{regeneratingCert ? 'Generating...' : 'Regenerate Self-Signed Cert'}</span>
                            </button>
                            {tlsStatus?.certExists && (
                              <button
                                type="button"
                                onClick={() =>
                                  void downloadAuthenticatedFile(
                                    '/api/tls/certificate',
                                    'dvswitch-console-cert.pem'
                                  )
                                }
                                className="inline-flex items-center gap-1 rounded border border-[#222B38] bg-[#11161D] px-2.5 py-1 text-[11px] font-medium text-[#CBD5E1] hover:border-[#38BDF8] cursor-pointer"
                              >
                                <Download className="h-3 w-3" />
                                <span>Download Cert (.pem)</span>
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => setShowCustomCertPaths((v) => !v)}
                              className="text-[11px] text-[#38BDF8] hover:underline cursor-pointer"
                            >
                              {showCustomCertPaths ? 'Hide Custom Cert Paths' : 'Custom / Let’s Encrypt Paths'}
                            </button>
                          </div>

                          {showCustomCertPaths && (
                            <div className="space-y-2 border-t border-[#1E2734] pt-2.5">
                              <div>
                                <label className="block text-[11px] text-[#94A3B8]">
                                  TLS Certificate Path (fullchain.pem / cert.pem)
                                </label>
                                <input
                                  type="text"
                                  value={tlsCertPathInput}
                                  onChange={(e) => setTlsCertPathInput(e.target.value)}
                                  onBlur={() => {
                                    if (tlsCertPathInput.trim() && tlsCertPathInput.trim() !== options.webGuiTlsCertPath) {
                                      void onUpdateOptions({ webGuiTlsCertPath: tlsCertPathInput.trim() });
                                    }
                                  }}
                                  placeholder="/etc/dvswitch-webgui/ssl/cert.pem"
                                  className="mt-1 w-full rounded border border-[#222B38] bg-[#11161D] px-2.5 py-1.5 font-mono text-[11px] text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                                />
                              </div>
                              <div>
                                <label className="block text-[11px] text-[#94A3B8]">
                                  TLS Private Key Path (privkey.pem / key.pem)
                                </label>
                                <input
                                  type="text"
                                  value={tlsKeyPathInput}
                                  onChange={(e) => setTlsKeyPathInput(e.target.value)}
                                  onBlur={() => {
                                    if (tlsKeyPathInput.trim() && tlsKeyPathInput.trim() !== options.webGuiTlsKeyPath) {
                                      void onUpdateOptions({ webGuiTlsKeyPath: tlsKeyPathInput.trim() });
                                    }
                                  }}
                                  placeholder="/etc/dvswitch-webgui/ssl/key.pem"
                                  className="mt-1 w-full rounded border border-[#222B38] bg-[#11161D] px-2.5 py-1.5 font-mono text-[11px] text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                                />
                              </div>
                            </div>
                          )}
                        </div>
                      </>
                    )}
                  </div>
                </div>
              )}
            </div>
          </section>
        </div>

        {/* Right: Generated Script & Raspberry Pi Imager Manifest Viewer */}
        <section className="lg:col-span-7 rounded-md border border-[#222B38] bg-[#11161D] flex flex-col">
          {/* Artifact Tabs */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#222B38] bg-[#0E131A] px-3 pt-2">
            <div className="flex items-center gap-1 text-xs font-medium">
              <button
                type="button"
                onClick={() => setArtifactTab('script')}
                className={`border-b-2 px-3 py-2 font-mono transition-colors cursor-pointer ${
                  artifactTab === 'script'
                    ? 'border-[#38BDF8] text-[#EEF2F6]'
                    : 'border-transparent text-[#94A3B8] hover:text-[#EEF2F6]'
                }`}
              >
                install-dvswitch-debian13.sh
              </button>
              <button
                type="button"
                onClick={() => setArtifactTab('rpi-json')}
                className={`border-b-2 px-3 py-2 font-mono transition-colors cursor-pointer ${
                  artifactTab === 'rpi-json'
                    ? 'border-[#38BDF8] text-[#EEF2F6]'
                    : 'border-transparent text-[#94A3B8] hover:text-[#EEF2F6]'
                }`}
              >
                dvswitch-os-list.json (RPi Imager)
              </button>
              <button
                type="button"
                onClick={() => setArtifactTab('cloud-init')}
                className={`border-b-2 px-3 py-2 font-mono transition-colors cursor-pointer ${
                  artifactTab === 'cloud-init'
                    ? 'border-[#38BDF8] text-[#EEF2F6]'
                    : 'border-transparent text-[#94A3B8] hover:text-[#EEF2F6]'
                }`}
              >
                user-data (First Boot)
              </button>
            </div>
          </div>

          {artifactTab === 'script' && (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#222B38] px-4 py-3">
                <div className="font-mono text-xs text-[#CBD5E1] tabular-nums">
                  install-dvswitch-debian13.sh · {scriptLineCount} lines · bash
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleCopyScript}
                    className="inline-flex items-center gap-1.5 rounded border border-[#222B38] bg-[#0B0F14] px-3 py-1.5 text-xs font-medium text-[#CBD5E1] hover:border-[#38BDF8] cursor-pointer"
                  >
                    {copiedScript ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-[#22C55E]" />
                        <span>Copied Script</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" />
                        <span>Copy Script</span>
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      void downloadAuthenticatedFile(
                        '/api/installer/script',
                        'install-dvswitch-debian13.sh'
                      )
                    }
                    className="inline-flex items-center gap-1.5 rounded bg-[#0284C7] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#0369A1] cursor-pointer"
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>Download .sh</span>
                  </button>
                </div>
              </div>

              <pre className="max-h-[760px] overflow-auto bg-[#0D1219] p-4 font-mono text-[11.5px] leading-relaxed text-[#CBD5E1]">
                <code>{generatedScript}</code>
              </pre>
            </>
          )}

          {artifactTab === 'rpi-json' && (
            <>
              <div className="space-y-3 border-b border-[#222B38] px-4 py-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs text-[#94A3B8]">
                    Raspberry Pi Imager Schema v4 custom OS list (<span className="font-mono text-[#CBD5E1]">deploy/rpi-imager/dvswitch-os-list.json</span> · served at <span className="font-mono text-[#38BDF8]">/rpi-imager.json</span>).
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void handleCopyText('rpi-json', generatedRpiImagerJson)}
                      className="inline-flex items-center gap-1.5 rounded border border-[#222B38] bg-[#0B0F14] px-3 py-1.5 text-xs font-medium text-[#CBD5E1] hover:border-[#38BDF8] cursor-pointer"
                    >
                      {copiedArtifact === 'rpi-json' ? (
                        <>
                          <Check className="h-3.5 w-3.5 text-[#22C55E]" />
                          <span>Copied JSON</span>
                        </>
                      ) : (
                        <>
                          <Copy className="h-3.5 w-3.5" />
                          <span>Copy JSON</span>
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        handleDownloadBlob(
                          'dvswitch-os-list.json',
                          generatedRpiImagerJson + '\n',
                          'application/json'
                        )
                      }
                      className="inline-flex items-center gap-1.5 rounded bg-[#0284C7] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#0369A1] cursor-pointer"
                    >
                      <Download className="h-3.5 w-3.5" />
                      <span>Download .json</span>
                    </button>
                  </div>
                </div>

                {/* Launch CLI Command */}
                <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-[11px] text-[#CBD5E1]">
                  <span className="truncate">
                    rpi-imager --repo https://raw.githubusercontent.com/shawpbx/DVSwitch-Console/main/deploy/rpi-imager/dvswitch-os-list.json
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      void handleCopyText(
                        'rpi-cmd',
                        'rpi-imager --repo https://raw.githubusercontent.com/shawpbx/DVSwitch-Console/main/deploy/rpi-imager/dvswitch-os-list.json'
                      )
                    }
                    className="inline-flex shrink-0 items-center gap-1 rounded border border-[#222B38] bg-[#11161D] px-2 py-1 text-[11px] text-[#38BDF8] hover:border-[#38BDF8] cursor-pointer"
                  >
                    {copiedArtifact === 'rpi-cmd' ? (
                      <Check className="h-3 w-3 text-[#22C55E]" />
                    ) : (
                      <Copy className="h-3 w-3" />
                    )}
                    <span>{copiedArtifact === 'rpi-cmd' ? 'Copied' : 'Copy CLI'}</span>
                  </button>
                </div>

                {/* Image Metadata Customizer */}
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  <label className="sm:col-span-2 space-y-1">
                    <span className="block text-[11px] text-[#94A3B8]">
                      Hosted `.img.xz` Release URL
                    </span>
                    <input
                      type="url"
                      value={rpiImageUrl}
                      onChange={(e) => setRpiImageUrl(e.target.value)}
                      className="w-full rounded border border-[#222B38] bg-[#0B0F14] px-2.5 py-1.5 font-mono text-[11px] text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="block text-[11px] text-[#94A3B8]">Init Format</span>
                    <select
                      value={rpiInitFormat}
                      onChange={(e) =>
                        setRpiInitFormat(e.target.value === 'systemd' ? 'systemd' : 'cloudinit-rpi')
                      }
                      className="w-full rounded border border-[#222B38] bg-[#0B0F14] px-2.5 py-1.5 font-mono text-[11px] text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                    >
                      <option value="cloudinit-rpi">cloudinit-rpi (Debian 13 Trixie)</option>
                      <option value="systemd">systemd (Debian 12 Bookworm)</option>
                    </select>
                  </label>
                  <label className="space-y-1">
                    <span className="block text-[11px] text-[#94A3B8]">Release Date</span>
                    <input
                      type="text"
                      value={rpiReleaseDate}
                      onChange={(e) => setRpiReleaseDate(e.target.value)}
                      placeholder="2026-12-19"
                      className="w-full rounded border border-[#222B38] bg-[#0B0F14] px-2.5 py-1.5 font-mono text-[11px] text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="block text-[11px] text-[#94A3B8]">
                      Uncompressed Size (bytes)
                    </span>
                    <input
                      type="text"
                      value={rpiExtractSize}
                      onChange={(e) => setRpiExtractSize(e.target.value)}
                      className="w-full rounded border border-[#222B38] bg-[#0B0F14] px-2.5 py-1.5 font-mono text-[11px] text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="block text-[11px] text-[#94A3B8]">
                      Compressed Download Size (bytes)
                    </span>
                    <input
                      type="text"
                      value={rpiDownloadSize}
                      onChange={(e) => setRpiDownloadSize(e.target.value)}
                      className="w-full rounded border border-[#222B38] bg-[#0B0F14] px-2.5 py-1.5 font-mono text-[11px] text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="block text-[11px] text-[#94A3B8]">
                      Uncompressed `.img` SHA-256
                    </span>
                    <input
                      type="text"
                      value={rpiExtractSha256}
                      onChange={(e) => setRpiExtractSha256(e.target.value)}
                      className="w-full rounded border border-[#222B38] bg-[#0B0F14] px-2.5 py-1.5 font-mono text-[11px] text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="block text-[11px] text-[#94A3B8]">
                      Compressed `.img.xz` SHA-256
                    </span>
                    <input
                      type="text"
                      value={rpiDownloadSha256}
                      onChange={(e) => setRpiDownloadSha256(e.target.value)}
                      className="w-full rounded border border-[#222B38] bg-[#0B0F14] px-2.5 py-1.5 font-mono text-[11px] text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                    />
                  </label>
                </div>
                <p className="text-[11px] text-[#64748B]">
                  Tip: Run <span className="font-mono text-[#94A3B8]">bash deploy/rpi-imager/update-imager-json.sh --image ./dvswitch.img.xz --url https://...</span> after building your release image to auto-fill exact byte sizes and SHA-256 checksums.
                </p>
              </div>

              <pre className="max-h-[540px] overflow-auto bg-[#0D1219] p-4 font-mono text-[11.5px] leading-relaxed text-[#CBD5E1]">
                <code>{generatedRpiImagerJson}</code>
              </pre>
            </>
          )}

          {artifactTab === 'cloud-init' && (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#222B38] px-4 py-3">
                <div className="text-xs text-[#94A3B8]">
                  Drop into <span className="font-mono text-[#CBD5E1]">bootfs/user-data</span> on stock Raspberry Pi OS Lite (64-bit Trixie) to auto-install DVSwitch on first boot.
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleCopyText('cloud-init', generatedCloudInitYaml)}
                    className="inline-flex items-center gap-1.5 rounded border border-[#222B38] bg-[#0B0F14] px-3 py-1.5 text-xs font-medium text-[#CBD5E1] hover:border-[#38BDF8] cursor-pointer"
                  >
                    {copiedArtifact === 'cloud-init' ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-[#22C55E]" />
                        <span>Copied YAML</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" />
                        <span>Copy YAML</span>
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      handleDownloadBlob('user-data', generatedCloudInitYaml, 'text/yaml')
                    }
                    className="inline-flex items-center gap-1.5 rounded bg-[#0284C7] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#0369A1] cursor-pointer"
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>Download user-data</span>
                  </button>
                </div>
              </div>

              <pre className="max-h-[720px] overflow-auto bg-[#0D1219] p-4 font-mono text-[11.5px] leading-relaxed text-[#CBD5E1]">
                <code>{generatedCloudInitYaml}</code>
              </pre>
            </>
          )}
        </section>
      </div>
    </div>
  );
}
