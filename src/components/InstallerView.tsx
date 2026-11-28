import { useMemo, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  Terminal,
  ShieldCheck,
  Cpu,
} from 'lucide-react';
import type {
  BridgeConfig,
  DebianArch,
  InstallerOptions,
  StationIdentity,
} from '../types/dvswitch';
import { generateDebian13InstallerScript } from '../lib/generators';

interface InstallerViewProps {
  station: StationIdentity;
  bridges: BridgeConfig[];
  options: InstallerOptions;
  onUpdateOptions: (patch: Partial<InstallerOptions>) => Promise<void>;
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
  station,
  bridges,
  options,
  onUpdateOptions,
}: InstallerViewProps) {
  const [copiedScript, setCopiedScript] = useState(false);
  const [copiedCmd, setCopiedCmd] = useState(false);

  const generatedScript = useMemo(
    () => generateDebian13InstallerScript(station, bridges, options),
    [station, bridges, options]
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
      label: 'Analog_Bridge',
      description: 'TLV vocoder to 8kHz PCM USRP audio transcoder for AllStar and Reflector links',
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
      key: 'installAnalogReflector',
      label: 'Analog_Reflector',
      description: 'Multi-user WebRTC and DVSwitch Mobile audio hub',
      pkg: 'analog-reflector',
    },
  ];

  return (
    <div className="space-y-6">
      {/* Debian 13 (Trixie) Engineering Summary Banner */}
      <section className="rounded-md border border-[#222B38] bg-[#11161D] p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="max-w-2xl">
            <h2 className="text-base font-semibold text-[#EEF2F6]">
              Debian 13 (Trixie) Automated DVSwitch Installer
            </h2>
            <p className="mt-1.5 text-sm leading-relaxed text-[#94A3B8]">
              Generates a self-contained, idempotent Bash installer tailored for Debian 13. Uses modern DEB822
              <span className="mx-1 font-mono text-xs text-[#CBD5E1]">/etc/apt/sources.list.d/dvswitch.sources</span>
              with a signed keyring instead of deprecated <span className="font-mono text-xs text-[#CBD5E1]">apt-key</span>,
              configures multiarch compatibility for <span className="font-mono text-xs text-[#CBD5E1]">md380-emu</span>,
              and embeds your exact bridge INI configurations.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <a
              href="/api/config/dvswitch-webgui.service"
              download="dvswitch-webgui.service"
              className="inline-flex items-center gap-2 rounded-md border border-[#222B38] bg-[#181F29] px-3.5 py-2 text-xs font-medium text-[#CBD5E1] hover:border-[#38BDF8] whitespace-nowrap shrink-0"
            >
              <Download className="h-3.5 w-3.5" />
              <span>WebGUI Unit</span>
            </a>
            <a
              href="/api/installer/script"
              download="install-dvswitch-debian13.sh"
              className="inline-flex items-center gap-2 rounded-md bg-[#0284C7] px-4 py-2 text-xs font-medium text-white hover:bg-[#0369A1] whitespace-nowrap shrink-0"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Download install-dvswitch-debian13.sh</span>
            </a>
          </div>
        </div>

        {/* Execution command box */}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-md border border-[#1E2734] bg-[#0B0F14] px-4 py-2.5">
          <div className="flex items-center gap-2.5 min-w-0">
            <Terminal className="h-4 w-4 shrink-0 text-[#38BDF8]" />
            <code className="truncate font-mono text-xs text-[#EEF2F6]">{deployCommand}</code>
          </div>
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
                  <label className="block text-xs text-[#94A3B8]">WebGUI Listen Port (TCP)</label>
                  <input
                    type="number"
                    min={1024}
                    max={65535}
                    value={options.webGuiPort}
                    onChange={(e) => onUpdateOptions({ webGuiPort: Number(e.target.value) })}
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
              <a
                href="/api/installer/script"
                download="install-dvswitch-debian13.sh"
                className="inline-flex items-center gap-1.5 rounded bg-[#0284C7] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#0369A1]"
              >
                <Download className="h-3.5 w-3.5" />
                <span>Download .sh</span>
              </a>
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
