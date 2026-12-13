import { useMemo, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  FileCode2,
  PhoneCall,
  Server,
  SlidersHorizontal,
} from 'lucide-react';
import type {
  AllStarConfig,
  AnalogReflectorConfig,
  BridgeConfig,
  InstallerOptions,
  Qx18bConfig,
  StationIdentity,
  WebPyucConfig,
} from '../types/dvswitch';
import {
  DEFAULT_QX18B_CONFIG,
  bridgeUsesMd380Emu,
  generateAllRemoteAslRptConf,
  generateAnalogBridgeIni,
  generateAnalogBridgeTemplateUnit,
  generateAnalogReflectorJson,
  generateAslHttpRegistrationsConf,
  generateAslRemoteNodesConf,
  generateDvswitchIni,
  generateDvswitchInstanceIni,
  generateEchoLinkConf,
  generateEchoLinkModulesSnippet,
  generateLocalAslRptConf,
  generateMd380EmuEnvFile,
  generateMd380EmuTemplateUnit,
  generateMmdvmBridgeIni,
  generateMmdvmBridgeInstanceIni,
  generateMmdvmBridgeTemplateUnit,
  generateNxdnGatewayIni,
  generateNxdnGatewayInstanceIni,
  generateNxdnGatewayTemplateUnit,
  generateP25GatewayIni,
  generateP25GatewayInstanceIni,
  generateP25GatewayTemplateUnit,
  generateQx18bPyUcIni,
  generateQx18bPythonScript,
  generateQx18bSystemdUnit,
  generateRemoteAslRptConfSnippet,
  generateSingleAslNodeRptConf,
  generateStfuTemplateUnit,
  generateWebGuiServiceUnit,
  generateYsfGatewayIni,
  generateYsfGatewayInstanceIni,
  generateYsfGatewayTemplateUnit,
  getAllStarNodes,
  getAnalogBridgeFileName,
  getAslNodeFileName,
  getBridgeInstanceDir,
  getBridgeInstanceSlug,
  getDvswitchInstanceFileName,
  getMd380EmuEnvFileName,
  getMmdvmBridgeFileName,
  getNxdnGatewayFileName,
  getP25GatewayFileName,
  getYsfGatewayFileName,
} from '../lib/generators';
import { downloadAuthenticatedFile } from '../lib/auth';

interface ConfigFilesViewProps {
  station: StationIdentity;
  bridges: BridgeConfig[];
  allstar: AllStarConfig;
  analogReflector: AnalogReflectorConfig;
  webPyuc?: WebPyucConfig;
  qx18b?: Qx18bConfig;
  installer: InstallerOptions;
  selectedBridgeId: string;
  onSelectBridge: (id: string) => void;
}

type ConfigFileId = string;

type ConfigCategory = 'dvswitch' | 'allstar' | 'systemd';

interface ConfigFileMeta {
  id: ConfigFileId;
  category: ConfigCategory;
  label: string;
  fileName: string;
  targetPath: string;
  description: string;
  perBridge?: boolean;
  downloadHref: string;
  content: string;
}

const CATEGORY_META: {
  id: ConfigCategory;
  label: string;
  icon: typeof FileCode2;
}[] = [
  { id: 'dvswitch', label: 'DVSwitch INI Files', icon: SlidersHorizontal },
  { id: 'allstar', label: 'AllStarLink 3 & EchoLink', icon: PhoneCall },
  { id: 'systemd', label: 'Systemd Service Units', icon: Server },
];

export function ConfigFilesView({
  station,
  bridges,
  allstar,
  analogReflector,
  webPyuc,
  qx18b,
  installer,
  selectedBridgeId,
  onSelectBridge,
}: ConfigFilesViewProps) {
  const effectiveQx18b = qx18b ?? DEFAULT_QX18B_CONFIG;
  const [activeFileId, setActiveFileId] = useState<ConfigFileId>('analog-bridge-ini');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const selectedBridge = useMemo(
    () => bridges.find((b) => b.id === selectedBridgeId) ?? bridges[0] ?? null,
    [bridges, selectedBridgeId]
  );

  const files = useMemo<ConfigFileMeta[]>(() => {
    const abFileName = selectedBridge ? getAnalogBridgeFileName(selectedBridge) : 'Analog_Bridge.ini';
    const mmdvmInstanceFileName = selectedBridge
      ? getMmdvmBridgeFileName(selectedBridge)
      : 'mmdvm_bridge-node.ini';
    const dvsInstanceFileName = selectedBridge
      ? getDvswitchInstanceFileName(selectedBridge)
      : 'node.ini';
    const ysfInstanceFileName =
      selectedBridge && selectedBridge.mode === 'YSF'
        ? getYsfGatewayFileName(selectedBridge)
        : null;
    const p25InstanceFileName =
      selectedBridge && selectedBridge.mode === 'P25'
        ? getP25GatewayFileName(selectedBridge)
        : null;
    const nxdnInstanceFileName =
      selectedBridge && selectedBridge.mode === 'NXDN'
        ? getNxdnGatewayFileName(selectedBridge)
        : null;
    const bridgeSlug = selectedBridge ? getBridgeInstanceSlug(selectedBridge) : 'node';
    const instanceDir = getBridgeInstanceDir(bridgeSlug);
    const bridgeQuery = selectedBridge ? `?bridgeId=${encodeURIComponent(selectedBridge.id)}` : '';

    return [
      {
        id: 'mmdvm-bridge-instance-ini',
        category: 'dvswitch',
        label: mmdvmInstanceFileName,
        fileName: mmdvmInstanceFileName,
        targetPath: `${instanceDir}/${mmdvmInstanceFileName}`,
        description: `Dedicated single-mode MMDVM_Bridge INI inside ${instanceDir}/ (logs in ${instanceDir}/logs/)`,
        perBridge: true,
        downloadHref: `/api/config/mmdvm_bridge-instance.ini${bridgeQuery}`,
        content: selectedBridge
          ? generateMmdvmBridgeInstanceIni(station, selectedBridge, bridges)
          : '; No bridge profile configured\n',
      },
      {
        id: 'dvswitch-instance-ini',
        category: 'dvswitch',
        label: dvsInstanceFileName,
        fileName: dvsInstanceFileName,
        targetPath: `${instanceDir}/${dvsInstanceFileName}`,
        description: 'Per-instance DVSwitch TLV port map & DMR/STFU exportTG (loaded via DVSWITCH env var)',
        perBridge: true,
        downloadHref: `/api/config/dvswitch-instance.ini${bridgeQuery}`,
        content: selectedBridge
          ? generateDvswitchInstanceIni(station, selectedBridge)
          : '; No bridge profile configured\n',
      },
      {
        id: 'analog-bridge-ini',
        category: 'dvswitch',
        label: abFileName,
        fileName: abFileName,
        targetPath: `${instanceDir}/${abFileName}`,
        description: `Per-instance Analog_Bridge USRP, TLV, audio gain, and vocoder settings inside ${instanceDir}/`,
        perBridge: true,
        downloadHref: `/api/config/Analog_Bridge.ini${bridgeQuery}`,
        content: selectedBridge
          ? generateAnalogBridgeIni(station, selectedBridge)
          : '; No bridge profile configured\n',
      },
      ...(selectedBridge && bridgeUsesMd380Emu(selectedBridge)
        ? [
            {
              id: 'md380-emu-instance-env',
              category: 'dvswitch' as const,
              label: getMd380EmuEnvFileName(selectedBridge),
              fileName: getMd380EmuEnvFileName(selectedBridge),
              targetPath: `${instanceDir}/${getMd380EmuEnvFileName(selectedBridge)}`,
              description: `Dedicated md380-emu UDP port (${selectedBridge.vocoderPort}) for Analog_Bridge-${bridgeSlug}`,
              perBridge: true,
              downloadHref: `/api/config/md380-emu-instance.env${bridgeQuery}`,
              content: generateMd380EmuEnvFile(selectedBridge),
            },
          ]
        : []),
      ...(selectedBridge && ysfInstanceFileName
        ? [
            {
              id: 'ysfgateway-instance-ini',
              category: 'dvswitch' as const,
              label: ysfInstanceFileName,
              fileName: ysfInstanceFileName,
              targetPath: `${instanceDir}/${ysfInstanceFileName}`,
              description: `Per-instance YSFGateway INI inside ${instanceDir}/ with Startup reflector and isolated UDP ports`,
              perBridge: true,
              downloadHref: `/api/config/ysfgateway-instance.ini${bridgeQuery}`,
              content: generateYsfGatewayInstanceIni(station, selectedBridge, bridges),
            },
          ]
        : []),
      ...(selectedBridge && p25InstanceFileName
        ? [
            {
              id: 'p25gateway-instance-ini',
              category: 'dvswitch' as const,
              label: p25InstanceFileName,
              fileName: p25InstanceFileName,
              targetPath: `${instanceDir}/${p25InstanceFileName}`,
              description: `Per-instance P25Gateway INI inside ${instanceDir}/ with Startup TG and isolated UDP ports`,
              perBridge: true,
              downloadHref: `/api/config/p25gateway-instance.ini${bridgeQuery}`,
              content: generateP25GatewayInstanceIni(station, selectedBridge, bridges),
            },
          ]
        : []),
      ...(selectedBridge && nxdnInstanceFileName
        ? [
            {
              id: 'nxdngateway-instance-ini',
              category: 'dvswitch' as const,
              label: nxdnInstanceFileName,
              fileName: nxdnInstanceFileName,
              targetPath: `${instanceDir}/${nxdnInstanceFileName}`,
              description: `Per-instance NXDNGateway INI inside ${instanceDir}/ with Startup TG and isolated UDP ports`,
              perBridge: true,
              downloadHref: `/api/config/nxdngateway-instance.ini${bridgeQuery}`,
              content: generateNxdnGatewayInstanceIni(station, selectedBridge, bridges),
            },
          ]
        : []),
      {
        id: 'mmdvm-bridge-ini',
        category: 'dvswitch',
        label: 'MMDVM_Bridge.ini',
        fileName: 'MMDVM_Bridge.ini',
        targetPath: '/opt/MMDVM_Bridge/MMDVM_Bridge.ini',
        description: 'Combined legacy MMDVM_Bridge INI across all enabled modes',
        downloadHref: '/api/config/MMDVM_Bridge.ini',
        content: generateMmdvmBridgeIni(station, bridges, webPyuc),
      },
      {
        id: 'dvswitch-ini',
        category: 'dvswitch',
        label: 'DVSwitch.ini',
        fileName: 'DVSwitch.ini',
        targetPath: '/opt/MMDVM_Bridge/DVSwitch.ini',
        description: 'Combined legacy DVSwitch TLV port mapping table',
        downloadHref: '/api/config/DVSwitch.ini',
        content: generateDvswitchIni(bridges),
      },
      {
        id: 'ysfgateway-ini',
        category: 'dvswitch',
        label: 'YSFGateway.ini',
        fileName: 'YSFGateway.ini',
        targetPath: '/opt/YSFGateway/YSFGateway.ini',
        description: 'YSF callsign/suffix, startup reflector, and remote control UDP listener',
        downloadHref: '/api/config/YSFGateway.ini',
        content: generateYsfGatewayIni(station, bridges),
      },
      {
        id: 'p25gateway-ini',
        category: 'dvswitch',
        label: 'P25Gateway.ini',
        fileName: 'P25Gateway.ini',
        targetPath: '/opt/P25Gateway/P25Gateway.ini',
        description: 'P25 callsign, startup talkgroup, public/private P25Hosts, and remote control UDP listener',
        downloadHref: '/api/config/P25Gateway.ini',
        content: generateP25GatewayIni(station, bridges),
      },
      {
        id: 'nxdngateway-ini',
        category: 'dvswitch',
        label: 'NXDNGateway.ini',
        fileName: 'NXDNGateway.ini',
        targetPath: '/opt/NXDNGateway/NXDNGateway.ini',
        description: 'NXDN callsign, startup talkgroup, public/private NXDNHosts, and remote control UDP listener',
        downloadHref: '/api/config/NXDNGateway.ini',
        content: generateNxdnGatewayIni(station, bridges),
      },
      {
        id: 'analog-reflector-json',
        category: 'dvswitch',
        label: 'Analog_Reflector.json',
        fileName: 'Analog_Reflector.json',
        targetPath: '/opt/Analog_Reflector/Analog_Reflector.json',
        description: 'Analog_Reflector WebRTC/hUC & DVSwitch Mobile hub settings and bridge tables',
        downloadHref: '/api/config/Analog_Reflector.json',
        content: generateAnalogReflectorJson(analogReflector, station),
      },
      {
        id: 'echolink-conf',
        category: 'allstar',
        label: 'echolink.conf',
        fileName: 'echolink.conf',
        targetPath: '/etc/asterisk/echolink.conf',
        description: 'EchoLink sysop credentials, directory servers, and callsign filters',
        downloadHref: '/api/config/echolink.conf',
        content: generateEchoLinkConf(station, allstar),
      },
      ...getAllStarNodes(allstar).map((aslNode, idx): ConfigFileMeta => {
        const nodeNum = aslNode.nodeNumber.trim() || String(1999 + idx);
        const fileName = getAslNodeFileName(nodeNum);
        return {
          id: `asl-node-${aslNode.id}`,
          category: 'allstar',
          label: fileName,
          fileName,
          targetPath: `/etc/asterisk/rpt.d/${fileName}`,
          description: `ASL3 node ${nodeNum}${aslNode.label?.trim() ? ` (${aslNode.label.trim()})` : ''} stanza (removed from /etc/asterisk/rpt.conf on deploy)`,
          downloadHref: `/api/config/dvswitch-asl-node.conf?nodeNumber=${encodeURIComponent(nodeNum)}`,
          content: generateSingleAslNodeRptConf(station, allstar, aslNode, bridges, idx),
        };
      }),
      {
        id: 'asl-http-reg-conf',
        category: 'allstar',
        label: 'rpt_http_registrations.conf',
        fileName: 'rpt_http_registrations.conf',
        targetPath: '/etc/asterisk/rpt_http_registrations.conf',
        description: 'ASL3 HTTP node registration credentials and IAX2 port announcement',
        downloadHref: '/api/config/rpt_http_registrations.conf',
        content: generateAslHttpRegistrationsConf(allstar),
      },
      {
        id: 'modules-echolink-conf',
        category: 'allstar',
        label: 'modules.conf (EchoLink)',
        fileName: 'modules-echolink.conf',
        targetPath: '/etc/asterisk/modules.conf',
        description: 'Asterisk module load/noload directive for chan_echolink.so',
        downloadHref: '/api/config/modules-echolink.conf',
        content: generateEchoLinkModulesSnippet(allstar),
      },
      {
        id: 'local-asl-usrp-conf',
        category: 'allstar',
        label: 'dvswitch-usrp.conf',
        fileName: 'dvswitch-usrp.conf',
        targetPath: '/etc/asterisk/rpt.d/dvswitch-usrp.conf',
        description: 'Local ASL3 USRP loopback stanzas for local-target bridges not already managed in dvswitch-asl-*.conf',
        downloadHref: '/api/config/dvswitch-usrp.conf',
        content: generateLocalAslRptConf(
          station,
          bridges,
          getAllStarNodes(allstar).map((n) => n.nodeNumber)
        ),
      },
      {
        id: 'asl-remote-nodes-conf',
        category: 'allstar',
        label: 'nodes.conf',
        fileName: 'nodes.conf',
        targetPath: '/etc/asterisk/rpt.d/nodes.conf',
        description: 'Remote / LAN AllStarLink [nodes](+) mappings for connecting to other local or private ASL servers',
        downloadHref: '/api/config/nodes.conf',
        content: generateAslRemoteNodesConf(allstar),
      },
      {
        id: 'remote-rpt-single',
        category: 'allstar',
        label: `rpt-${bridgeSlug}.conf`,
        fileName: `rpt-${bridgeSlug}.conf`,
        targetPath: '/etc/asterisk/rpt.conf (Remote Node Snippet)',
        description: 'Single-bridge USRP stanza for a remote AllStarLink server',
        perBridge: true,
        downloadHref: `/api/config/rpt.conf${bridgeQuery}`,
        content: selectedBridge
          ? generateRemoteAslRptConfSnippet(station, selectedBridge)
          : '; No bridge profile configured\n',
      },
      {
        id: 'remote-rpt-all',
        category: 'allstar',
        label: 'rpt-all-nodes.conf',
        fileName: 'rpt-all-nodes.conf',
        targetPath: '/etc/asterisk/rpt.conf (All Remote Nodes)',
        description: 'Combined remote AllStarLink USRP stanzas for every configured bridge',
        downloadHref: '/api/config/rpt-all.conf',
        content: generateAllRemoteAslRptConf(station, bridges),
      },
      {
        id: 'mmdvm-bridge-unit',
        category: 'systemd',
        label: 'mmdvm_bridge@.service',
        fileName: 'mmdvm_bridge@.service',
        targetPath: '/etc/systemd/system/mmdvm_bridge@.service',
        description: 'Systemd template unit launching mmdvm_bridge-%i.ini with isolated WorkingDirectory + DVSWITCH/DVSwitch=DVSwitch_%i.ini',
        downloadHref: '/api/config/mmdvm_bridge@.service',
        content: generateMmdvmBridgeTemplateUnit(),
      },
      {
        id: 'stfu-unit',
        category: 'systemd',
        label: 'stfu@.service',
        fileName: 'stfu@.service',
        targetPath: '/etc/systemd/system/stfu@.service',
        description: 'Systemd template unit launching STFU (BrandMeister ODMRTP) with per-instance DVSwitch_%i.ini [STFU]',
        downloadHref: '/api/config/stfu@.service',
        content: generateStfuTemplateUnit(),
      },
      {
        id: 'analog-bridge-unit',
        category: 'systemd',
        label: 'analog_bridge@.service',
        fileName: 'analog_bridge@.service',
        targetPath: '/etc/systemd/system/analog_bridge@.service',
        description: 'Systemd template unit for multi-instance Analog_Bridge profiles',
        downloadHref: '/api/config/analog_bridge@.service',
        content: generateAnalogBridgeTemplateUnit(),
      },
      {
        id: 'md380-emu-unit',
        category: 'systemd',
        label: 'md380-emu@.service',
        fileName: 'md380-emu@.service',
        targetPath: '/etc/systemd/system/md380-emu@.service',
        description: 'Systemd template unit launching a dedicated md380-emu vocoder port per Analog_Bridge instance',
        downloadHref: '/api/config/md380-emu@.service',
        content: generateMd380EmuTemplateUnit(
          '/opt/md380-emu/md380-emu',
          installer.architecture === 'armhf' ? '' : '/opt/md380-emu/qemu-arm-static'
        ),
      },
      {
        id: 'ysfgateway-unit',
        category: 'systemd',
        label: 'ysfgateway@.service',
        fileName: 'ysfgateway@.service',
        targetPath: '/etc/systemd/system/ysfgateway@.service',
        description: 'Systemd template unit launching YSFGateway-%i.ini per YSF bridge',
        downloadHref: '/api/config/ysfgateway@.service',
        content: generateYsfGatewayTemplateUnit(),
      },
      {
        id: 'p25gateway-unit',
        category: 'systemd',
        label: 'p25gateway@.service',
        fileName: 'p25gateway@.service',
        targetPath: '/etc/systemd/system/p25gateway@.service',
        description: 'Systemd template unit launching P25Gateway-%i.ini per P25 bridge',
        downloadHref: '/api/config/p25gateway@.service',
        content: generateP25GatewayTemplateUnit(),
      },
      {
        id: 'nxdngateway-unit',
        category: 'systemd',
        label: 'nxdngateway@.service',
        fileName: 'nxdngateway@.service',
        targetPath: '/etc/systemd/system/nxdngateway@.service',
        description: 'Systemd template unit launching NXDNGateway-%i.ini per NXDN bridge',
        downloadHref: '/api/config/nxdngateway@.service',
        content: generateNxdnGatewayTemplateUnit(),
      },
      {
        id: 'qx18b-pyuc-ini',
        category: 'allstar',
        label: 'pyUC.ini (QX18b)',
        fileName: 'pyUC.ini',
        targetPath: '/opt/qx18b-usrp/pyUC.ini',
        description: 'QX-18B Python USRP client configuration (ALSA audio, USB HID PTT, USRP ports)',
        downloadHref: '/api/config/pyUC.ini',
        content: generateQx18bPyUcIni(station, effectiveQx18b),
      },
      {
        id: 'qx18b-python-script',
        category: 'allstar',
        label: 'qx18b_usrp.py',
        fileName: 'qx18b_usrp.py',
        targetPath: '/opt/qx18b-usrp/qx18b_usrp.py',
        description: 'Headless Python 3 USRP client for QX-18B USB speaker-microphone',
        downloadHref: '/api/config/qx18b_usrp.py',
        content: generateQx18bPythonScript(station, effectiveQx18b),
      },
      {
        id: 'qx18b-usrp-unit',
        category: 'systemd',
        label: 'qx18b-usrp.service',
        fileName: 'qx18b-usrp.service',
        targetPath: '/etc/systemd/system/qx18b-usrp.service',
        description: 'Systemd service unit for the QX-18B Python USRP client',
        downloadHref: '/api/config/qx18b-usrp.service',
        content: generateQx18bSystemdUnit(),
      },
      {
        id: 'webgui-unit',
        category: 'systemd',
        label: 'dvswitch-webgui.service',
        fileName: 'dvswitch-webgui.service',
        targetPath: '/etc/systemd/system/dvswitch-webgui.service',
        description: 'Systemd service unit for the DVSwitch WebGUI console',
        downloadHref: '/api/config/dvswitch-webgui.service',
        content: generateWebGuiServiceUnit(installer),
      },
    ];
  }, [allstar, analogReflector, bridges, effectiveQx18b, installer, selectedBridge, station, webPyuc]);

  const activeFile = files.find((f) => f.id === activeFileId) ?? files[0];
  const lineCount = activeFile.content.split('\n').length;

  const handleCopy = async () => {
    await navigator.clipboard.writeText(activeFile.content);
    setCopiedId(activeFile.id);
    window.setTimeout(() => {
      setCopiedId((curr) => (curr === activeFile.id ? null : curr));
    }, 1800);
  };

  return (
    <div className="space-y-6">
      {/* Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-md border border-[#222B38] bg-[#11161D] px-5 py-4">
        <div>
          <h2 className="text-sm font-semibold text-[#EEF2F6]">
            Live Generated Configuration Files
          </h2>
          <p className="mt-0.5 text-xs text-[#94A3B8]">
            Inspect, copy, or download every DVSwitch INI, AllStarLink 3 / EchoLink config, and systemd unit generated from your saved settings
          </p>
        </div>

        {bridges.length > 0 && (
          <div className="flex items-center gap-2.5">
            <label
              htmlFor="config-files-bridge-select"
              className="text-xs text-[#94A3B8] whitespace-nowrap"
            >
              Bridge Instance:
            </label>
            <select
              id="config-files-bridge-select"
              value={selectedBridge?.id ?? ''}
              onChange={(e) => onSelectBridge(e.target.value)}
              className="rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-1.5 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
            >
              {bridges.map((bridge) => (
                <option key={bridge.id} value={bridge.id}>
                  {bridge.mode} · {bridge.name}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      {/* Main Split: File Directory (Left 4) + Live File Preview (Right 8) */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-start">
        {/* Left File List */}
        <aside className="lg:col-span-4 space-y-4">
          {CATEGORY_META.map((cat) => {
            const Icon = cat.icon;
            const catFiles = files.filter((f) => f.category === cat.id);
            return (
              <section
                key={cat.id}
                className="rounded-md border border-[#222B38] bg-[#11161D] overflow-hidden"
              >
                <div className="flex items-center gap-2 border-b border-[#222B38] px-4 py-2.5">
                  <Icon className="h-3.5 w-3.5 text-[#38BDF8] shrink-0" />
                  <h3 className="text-xs font-semibold text-[#EEF2F6]">{cat.label}</h3>
                  <span className="ml-auto font-mono text-[11px] text-[#64748B] tabular-nums">
                    {catFiles.length}
                  </span>
                </div>

                <div className="divide-y divide-[#1A222E]">
                  {catFiles.map((file) => {
                    const isActive = file.id === activeFile.id;
                    return (
                      <button
                        key={file.id}
                        type="button"
                        onClick={() => setActiveFileId(file.id)}
                        className={`flex w-full flex-col gap-0.5 px-4 py-2.5 text-left transition-colors cursor-pointer ${
                          isActive
                            ? 'bg-[#17202D] border-l-2 border-l-[#38BDF8]'
                            : 'hover:bg-[#141B25] border-l-2 border-l-transparent'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span
                            className={`truncate font-mono text-xs font-medium ${
                              isActive ? 'text-[#EEF2F6]' : 'text-[#CBD5E1]'
                            }`}
                          >
                            {file.label}
                          </span>
                          {file.perBridge && (
                            <span className="font-mono text-[10px] text-[#38BDF8] shrink-0">
                              per-bridge
                            </span>
                          )}
                        </div>
                        <span className="truncate font-mono text-[11px] text-[#64748B]">
                          {file.targetPath}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </section>
            );
          })}
        </aside>

        {/* Right File Viewer */}
        <div className="lg:col-span-8 space-y-4">
          <section className="rounded-md border border-[#222B38] bg-[#11161D] flex flex-col">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#222B38] px-5 py-3.5">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <FileCode2 className="h-4 w-4 text-[#38BDF8] shrink-0" />
                  <h3 className="truncate font-mono text-sm font-semibold text-[#EEF2F6]">
                    {activeFile.fileName}
                  </h3>
                  <span className="font-mono text-[11px] text-[#64748B] tabular-nums shrink-0">
                    {lineCount} lines
                  </span>
                </div>
                <div className="mt-0.5 font-mono text-[11px] text-[#94A3B8] truncate">
                  {activeFile.targetPath} · {activeFile.description}
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => void handleCopy()}
                  className="inline-flex items-center gap-1.5 rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-1.5 text-xs font-medium text-[#CBD5E1] hover:border-[#38BDF8] whitespace-nowrap cursor-pointer"
                >
                  {copiedId === activeFile.id ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-[#22C55E]" />
                      <span>Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" />
                      <span>Copy</span>
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() =>
                    void downloadAuthenticatedFile(
                      activeFile.downloadHref,
                      activeFile.fileName
                    )
                  }
                  className="inline-flex items-center gap-1.5 rounded-md border border-[#222B38] bg-[#181F29] px-3 py-1.5 text-xs font-medium text-[#EEF2F6] hover:border-[#38BDF8] whitespace-nowrap cursor-pointer"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>Download</span>
                </button>
              </div>
            </div>

            <pre className="max-h-[700px] overflow-auto bg-[#0D1219] p-5 font-mono text-[12px] leading-relaxed text-[#CBD5E1]">
              <code>{activeFile.content}</code>
            </pre>
          </section>

          {activeFile.category === 'allstar' && (
            <div className="rounded-md border border-[#222B38] bg-[#11161D] p-4 space-y-2">
              <div className="text-xs font-semibold text-[#EEF2F6]">
                Verify EchoLink &amp; ASL3 in Asterisk CLI
              </div>
              <pre className="overflow-x-auto rounded bg-[#0B0F14] p-3 font-mono text-[11px] text-[#94A3B8] leading-relaxed">
{`sudo asterisk -rx "module show like echolink"
sudo asterisk -rx "echolink dbdump" | head -n 10
sudo asterisk -rx "rpt nodes ${allstar.nodeNumber || '1999'}"`}
              </pre>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
