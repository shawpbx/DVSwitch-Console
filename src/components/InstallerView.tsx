import { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  Terminal,
  ShieldCheck,
  Cpu,
  Play,
  RefreshCw,
  Server,
} from 'lucide-react';
import type {
  BridgeConfig,
  DebianArch,
  DeployConfigResult,
  HostEnvironment,
  InstallerOptions,
  InstallerRunState,
  StationIdentity,
} from '../types/dvswitch';
import {
  generateDebian13InstallerScript,
  isLocalAslBridge,
} from '../lib/generators';
import { authFetch, downloadAuthenticatedFile } from '../lib/auth';

interface InstallerViewProps {
  host: HostEnvironment;
  station: StationIdentity;
  bridges: BridgeConfig[];
  options: InstallerOptions;
  onUpdateOptions: (patch: Partial<InstallerOptions>) => Promise<void>;
  onDeployConfigs: () => Promise<DeployConfigResult | null>;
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

export function InstallerView({
  host,
  station,
  bridges,
  options,
  onUpdateOptions,
  onDeployConfigs,
}: InstallerViewProps) {
  const [copiedScript, setCopiedScript] = useState(false);
  const [copiedCmd, setCopiedCmd] = useState(false);
  const [portInput, setPortInput] = useState(String(options.webGuiPort));
  const [isEditingPort, setIsEditingPort] = useState(false);
  const [iaxPortInput, setIaxPortInput] = useState(String(options.aslIaxPort ?? 4569));
  const [isEditingIaxPort, setIsEditingIaxPort] = useState(false);

  const [installJob, setInstallJob] = useState<InstallerRunState | null>(null);
  const [startingInstall, setStartingInstall] = useState(false);
  const [deployingOnly, setDeployingOnly] = useState(false);
  const [deployResult, setDeployResult] = useState<DeployConfigResult | null>(null);

  useEffect(() => {
    if (!isEditingPort) {
      setPortInput(String(options.webGuiPort));
    }
  }, [options.webGuiPort, isEditingPort]);

  useEffect(() => {
    if (!isEditingIaxPort) {
      setIaxPortInput(String(options.aslIaxPort ?? 4569));
    }
  }, [options.aslIaxPort, isEditingIaxPort]);

  // Fetch initial installer job state and poll while running
  useEffect(() => {
    let active = true;
    const fetchJob = async () => {
      try {
        const res = await authFetch('/api/installer/run/status');
        if (!res.ok || !active) return;
        const data = (await res.json()) as InstallerRunState;
        setInstallJob(data);
      } catch {
        // Ignore transient errors
      }
    };

    fetchJob();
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
  }, []);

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

  const effectiveOptions = useMemo(
    () => ({
      ...options,
      webGuiPort: hasValidPort ? parsedPort : options.webGuiPort,
      aslIaxPort: hasValidIaxPort ? parsedIaxPort : options.aslIaxPort ?? 4569,
    }),
    [options, hasValidPort, parsedPort, hasValidIaxPort, parsedIaxPort]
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
      onUpdateOptions({ webGuiPort: clamped });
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
      onUpdateOptions({ aslIaxPort: clamped });
    }
  };

  const generatedScript = useMemo(
    () => generateDebian13InstallerScript(station, bridges, effectiveOptions),
    [station, bridges, effectiveOptions]
  );

  const scriptLineCount = useMemo(() => generatedScript.split('\n').length, [generatedScript]);

  const deployCommand = `chmod +x install-dvswitch-debian13.sh && sudo ./install-dvswitch-debian13.sh`;

  const handleCopyScript = async () => {
    await navigator.clipboard.writeText(generatedScript);
    setCopiedScript(true);
    setTimeout(() => setCopiedScript(false), 1800);
  };

  const handleCopyCmd = async () => {
    await navigator.clipboard.writeText(deployCommand);
    setCopiedCmd(true);
    setTimeout(() => setCopiedCmd(false), 1800);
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

  const handleSaveConfigsOnly = async () => {
    setDeployingOnly(true);
    try {
      const result = await onDeployConfigs();
      if (result) setDeployResult(result);
    } finally {
      setDeployingOnly(false);
    }
  };

  const components: {
    key: keyof InstallerOptions;
    label: string;
    description: string;
    pkg: string;
  }[] = [
    {
      key: 'installMmdvmBridge',
      label: 'MMDVM_Bridge',
      description: 'Core digital voice protocol router for DMR, YSF, P25, D-STAR, and NXDN',
      pkg: 'mmdvm-bridge',
    },
    {
      key: 'installAnalogBridge',
      label: 'Analog_Bridge (Multi-Instance)',
      description: 'Installs Analog_Bridge + analog_bridge@.service template for all configured bridges',
      pkg: 'analog-bridge',
    },
    {
      key: 'installMd380Emu',
      label: 'md380-emu Software Vocoder',
      description: 'AMBE+2 software vocoder daemon on UDP 2470 (no USB dongle required)',
      pkg: 'md380-emu',
    },
    {
      key: 'installYsfGateway',
      label: 'YSFGateway',
      description: 'Yaesu System Fusion room directory and reflector gateway',
      pkg: 'ysfgateway',
    },
    {
      key: 'installP25Gateway',
      label: 'P25Gateway',
      description: 'APCO Project 25 reflector gateway daemon',
      pkg: 'p25gateway',
    },
    {
      key: 'installNxdnGateway',
      label: 'NXDNGateway',
      description: 'NXDN digital voice talkgroup reflector gateway',
      pkg: 'nxdngateway',
    },
    {
      key: 'installP25Reflector',
      label: 'P25Reflector (DVSwitch)',
      description: 'Host your own APCO P25 reflector server (/opt/P25Reflector, UDP 41000)',
      pkg: 'p25reflector',
    },
    {
      key: 'installYsfReflector',
      label: 'YSFReflector (g4klx/YSFClients)',
      description: 'Compile & install C4FM YSFReflector from github.com/g4klx/YSFClients (/etc/YSFReflector, UDP 42000)',
      pkg: 'YSFClients',
    },
    {
      key: 'installAnalogReflector',
      label: 'Analog_Reflector',
      description: 'Multi-user WebRTC and DVSwitch Mobile audio hub',
      pkg: 'analog-reflector',
    },
  ];

  const isRunning = installJob?.status === 'running';
  const enabledBridges = bridges.filter((b) => b.enabled);
  const enabledBridgeCount = enabledBridges.length;
  const localAslBridgeCount = enabledBridges.filter((b) => isLocalAslBridge(b)).length;
  const remoteAslBridgeCount = enabledBridgeCount - localAslBridgeCount;

  return (
    <div className="space-y-6">
      {/* Direct WebUI Install & Zero-Reinstall Config Deploy Panel */}
      <section className="rounded-md border border-[#222B38] bg-[#11161D] p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="max-w-2xl">
            <h2 className="text-base font-semibold text-[#EEF2F6]">
              Systems Installer &amp; Config Deployment (Debian 13)
            </h2>
            <p className="mt-1.5 text-sm leading-relaxed text-[#94A3B8]">
              Install DVSwitch directly from this WebUI on Debian 13, or save and reload all{' '}
              <span className="font-mono text-xs text-[#CBD5E1]">{enabledBridgeCount} Analog_Bridge</span>{' '}
              instances and <span className="font-mono text-xs text-[#CBD5E1]">MMDVM_Bridge.ini</span>{' '}
              changes without reinstalling packages.
            </p>
            <div className="mt-2 font-mono text-xs text-[#94A3B8]">
              Host: {host.hostname} · {host.osRelease} ·{' '}
              <span className={host.mode === 'live-debian' ? 'text-[#22C55E]' : 'text-[#38BDF8]'}>
                {host.mode === 'live-debian'
                  ? 'Live Debian Root Execution Ready'
                  : 'Workbench Staging Mode (runs live when started with sudo DVSWITCH_LIVE_MODE=true)'}
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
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
                  ? 'Installing DVSwitch...'
                  : host.mode === 'live-debian'
                  ? 'Install DVSwitch Now'
                  : 'Run WebUI Installer'}
              </span>
            </button>
          </div>
        </div>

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

        {/* Manual CLI command + standalone script downloads */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-[#1E2734] bg-[#0B0F14] px-4 py-2.5">
          <div className="flex items-center gap-2.5 min-w-0">
            <Terminal className="h-4 w-4 shrink-0 text-[#38BDF8]" />
            <code className="truncate font-mono text-xs text-[#EEF2F6]">{deployCommand}</code>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleCopyCmd}
              className="inline-flex items-center gap-1.5 rounded border border-[#222B38] bg-[#11161D] px-2.5 py-1 text-[11px] font-medium text-[#CBD5E1] hover:border-[#38BDF8] whitespace-nowrap shrink-0 cursor-pointer"
            >
              {copiedCmd ? (
                <>
                  <Check className="h-3 w-3 text-[#22C55E]" />
                  <span>Copied</span>
                </>
              ) : (
                <>
                  <Copy className="h-3 w-3" />
                  <span>Copy Command</span>
                </>
              )}
            </button>
            <button
              type="button"
              onClick={() =>
                void downloadAuthenticatedFile(
                  '/api/config/dvswitch-webgui.service',
                  'dvswitch-webgui.service'
                )
              }
              className="inline-flex items-center gap-1.5 rounded border border-[#222B38] bg-[#11161D] px-2.5 py-1 text-[11px] font-medium text-[#CBD5E1] hover:border-[#38BDF8] whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="h-3 w-3" />
              <span>WebGUI Unit</span>
            </button>
            <button
              type="button"
              onClick={() =>
                void downloadAuthenticatedFile(
                  '/api/installer/script',
                  'install-dvswitch-debian13.sh'
                )
              }
              className="inline-flex items-center gap-1.5 rounded border border-[#222B38] bg-[#11161D] px-2.5 py-1 text-[11px] font-medium text-[#CBD5E1] hover:border-[#38BDF8] whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="h-3 w-3" />
              <span>Download .sh</span>
            </button>
          </div>
        </div>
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
                    onClick={() => onUpdateOptions({ architecture: arch.value })}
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

          {/* Package Matrix */}
          <section className="rounded-md border border-[#222B38] bg-[#11161D] p-5">
            <h3 className="mb-3 text-sm font-semibold text-[#EEF2F6]">DVSwitch Components</h3>
            <div className="divide-y divide-[#1A222E]">
              {components.map((comp) => {
                const checked = Boolean(options[comp.key]);
                return (
                  <label
                    key={comp.key}
                    className="flex items-start gap-3 py-2.5 cursor-pointer first:pt-0 last:pb-0"
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={(e) => onUpdateOptions({ [comp.key]: e.target.checked })}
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
                );
              })}
            </div>
          </section>

          {/* Local AllStarLink 3 (ASL3) Service */}
          <section className="rounded-md border border-[#222B38] bg-[#11161D] p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Server className="h-4 w-4 text-[#22C55E]" />
                <h3 className="text-sm font-semibold text-[#EEF2F6]">
                  AllStarLink 3 (Local Service)
                </h3>
              </div>
              <span className="font-mono text-[11px] text-[#94A3B8] tabular-nums">
                {localAslBridgeCount} local · {remoteAslBridgeCount} remote
              </span>
            </div>

            <label className="flex items-start gap-3 cursor-pointer">
              <input
                type="checkbox"
                checked={Boolean(options.installLocalAllStarLink)}
                onChange={(e) =>
                  onUpdateOptions({ installLocalAllStarLink: e.target.checked })
                }
                className="mt-0.5 h-4 w-4 accent-[#0284C7]"
              />
              <div className="min-w-0 flex-1 text-xs">
                <div className="flex items-baseline justify-between gap-2">
                  <span className="font-medium text-[#EEF2F6]">
                    Install Local AllStarLink 3 (asterisk.service)
                  </span>
                  <span className="font-mono text-[11px] text-[#64748B]">asl3</span>
                </div>
                <p className="mt-0.5 text-[#94A3B8]">
                  Adds the official ASL3 Debian 13 repository, installs Asterisk + app_rpt locally, and deploys /etc/asterisk/rpt.d/dvswitch-usrp.conf. Remote AllStarLink servers remain selectable per Analog_Bridge instance.
                </p>
              </div>
            </label>

            {options.installLocalAllStarLink && (
              <div className="space-y-3 border-t border-[#1E2734] pt-3 pl-7">
                <label className="flex items-start gap-3 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(options.installAllmon3)}
                    onChange={(e) =>
                      onUpdateOptions({ installAllmon3: e.target.checked })
                    }
                    className="mt-0.5 h-4 w-4 accent-[#0284C7]"
                  />
                  <div className="min-w-0 flex-1 text-xs">
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="font-medium text-[#EEF2F6]">
                        Install Allmon3 Web Dashboard
                      </span>
                      <span className="font-mono text-[11px] text-[#64748B]">allmon3</span>
                    </div>
                    <p className="mt-0.5 text-[#94A3B8]">
                      Optional ASL3 node monitor & link control web UI (allmon3.service)
                    </p>
                  </div>
                </label>

                <div>
                  <label htmlFor="asl-iax-port" className="block text-xs text-[#94A3B8]">
                    AllStarLink IAX2 UDP Port (1–65535)
                  </label>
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
                    className="mt-1 w-32 rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-1.5 font-mono text-xs text-[#EEF2F6] tabular-nums focus:border-[#38BDF8] focus:outline-none"
                  />
                </div>
              </div>
            )}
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
                onChange={(e) => onUpdateOptions({ enableQemuArmhfCompat: e.target.checked })}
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
                onChange={(e) => onUpdateOptions({ configureUfwFirewall: e.target.checked })}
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
                onChange={(e) => onUpdateOptions({ backupExistingConfigs: e.target.checked })}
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
                  onChange={(e) => onUpdateOptions({ installWebGuiService: e.target.checked })}
                  className="mt-0.5 h-4 w-4 accent-[#0284C7]"
                />
                <div className="text-xs">
                  <div className="font-medium text-[#EEF2F6]">Install WebGUI Systemd Service</div>
                  <div className="text-[#94A3B8]">Creates dvswitch-webgui.service with live Debian config control</div>
                </div>
              </label>

              {options.installWebGuiService && (
                <div className="pl-7">
                  <label htmlFor="webgui-port" className="block text-xs text-[#94A3B8]">
                    WebGUI Listen Port (TCP 1–65535)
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
              )}
            </div>
          </section>
        </div>

        {/* Right: Generated Script Viewer */}
        <section className="lg:col-span-7 rounded-md border border-[#222B38] bg-[#11161D] flex flex-col">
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
        </section>
      </div>
    </div>
  );
}
