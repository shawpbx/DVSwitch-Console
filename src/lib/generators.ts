import type {
  Allmon3Config,
  Allmon3MenuItem,
  Allmon3MenuSection,
  Allmon3NodeEntry,
  Allmon3SysCmd,
  Allmon3VoterTitle,
  AllStarConfig,
  AllStarNodeConfig,
  AnalogReflectorAbBridge,
  AnalogReflectorAslBridge,
  AnalogReflectorConfig,
  AslNodeLookupMethod,
  AslRxChannelType,
  BridgeConfig,
  InstallerOptions,
  P25ReflectorConfig,
  PortConflict,
  Qx18bConfig,
  ReflectorInstance,
  ReflectorType,
  RemoteAslNodeEntry,
  Sa818Config,
  SimpleUsbChipModel,
  SimpleUsbNodeSettings,
  SimpleUsbProfile,
  StationIdentity,
  WebPyucConfig,
  YsfReflectorConfig,
} from '../types/dvswitch.ts';

export function dbToAnalogGain(db: number): string {
  // Analog_Bridge uses a linear scalar (e.g. 0.50 = -6 dB, 1.00 = 0 dB, 2.00 = +6 dB)
  const clamped = Number.isFinite(db) ? Math.max(-18, Math.min(14, db)) : 0;
  const scalar = Math.pow(10, clamped / 20);
  return Math.max(0.05, Math.min(5.0, scalar)).toFixed(2);
}

export function resolveAnalogAudioModes(bridge: BridgeConfig): {
  usrpAudio: 'AUDIO_UNITY' | 'AUDIO_USE_GAIN' | 'AUDIO_USE_AGC';
  tlvAudio: 'AUDIO_UNITY' | 'AUDIO_USE_GAIN';
} {
  const defaultUsrpAudio: 'AUDIO_USE_AGC' | 'AUDIO_USE_GAIN' =
    bridge.agcEnabled && (bridge.txAudioGain ?? 0) === 0 ? 'AUDIO_USE_AGC' : 'AUDIO_USE_GAIN';
  const usrpAudio: 'AUDIO_UNITY' | 'AUDIO_USE_GAIN' | 'AUDIO_USE_AGC' =
    bridge.usrpAudioMode === 'AUDIO_USE_GAIN' ||
    bridge.usrpAudioMode === 'AUDIO_USE_AGC' ||
    bridge.usrpAudioMode === 'AUDIO_UNITY'
      ? bridge.usrpAudioMode
      : bridge.usrpAudioMode === 'AUDIO_BPF'
      ? 'AUDIO_UNITY'
      : defaultUsrpAudio;

  const tlvAudio: 'AUDIO_UNITY' | 'AUDIO_USE_GAIN' =
    bridge.tlvAudioMode === 'AUDIO_USE_GAIN'
      ? 'AUDIO_USE_GAIN'
      : bridge.tlvAudioMode === 'AUDIO_UNITY' || bridge.tlvAudioMode === 'AUDIO_BPF'
      ? 'AUDIO_UNITY'
      : 'AUDIO_USE_GAIN';

  return { usrpAudio, tlvAudio };
}

export function isReservedDigitalGatewayPort(port: number): boolean {
  if (!Number.isFinite(port)) return false;
  return (
    (port >= 3200 && port <= 3299) ||
    (port >= 4200 && port <= 4299) ||
    (port >= 6073 && port <= 6199) ||
    (port >= 32010 && port <= 32099) ||
    (port >= 42000 && port <= 42099)
  );
}

export function collectBridgeGatewayPorts(bridges: BridgeConfig[]): Set<number> {
  const ports = new Set<number>();
  for (const bridge of bridges) {
    if (bridge.mode === 'YSF') {
      const p = getYsfInstancePorts(bridge, bridges);
      ports.add(p.rptPort);
      ports.add(p.localPort);
      ports.add(p.networkPort);
      ports.add(p.remotePort);
    } else if (bridge.mode === 'P25') {
      const p = getP25InstancePorts(bridge, bridges);
      ports.add(p.rptPort);
      ports.add(p.localPort);
      ports.add(p.networkPort);
      ports.add(p.remotePort);
    } else if (bridge.mode === 'NXDN') {
      const p = getNxdnInstancePorts(bridge, bridges);
      ports.add(p.rptPort);
      ports.add(p.localPort);
      ports.add(p.networkPort);
      ports.add(p.remotePort);
    } else if (bridge.mode === 'DMR') {
      ports.add(getDmrLocalPort(bridge, bridges));
    }
  }
  return ports;
}

export function detectPortConflicts(bridges: BridgeConfig[]): PortConflict[] {
  const portMap = new Map<number, { bridgeId: string; bridgeName: string; role: string }[]>();

  const register = (port: number, bridge: BridgeConfig, role: string) => {
    if (!Number.isFinite(port) || port <= 0) return;
    const list = portMap.get(port) ?? [];
    list.push({ bridgeId: bridge.id, bridgeName: bridge.name, role });
    portMap.set(port, list);
  };

  for (const bridge of bridges) {
    if (!bridge.enabled) continue;
    register(bridge.tlvRxPort, bridge, 'TLV RX');
    register(bridge.tlvTxPort, bridge, 'TLV TX');
    register(bridge.usrpRxPort, bridge, 'USRP RX');
    register(bridge.usrpTxPort, bridge, 'USRP TX');
    if (bridgeUsesMd380Emu(bridge)) {
      register(bridge.vocoderPort, bridge, 'md380-emu UDP');
    }
    if (bridge.mode === 'YSF') {
      const p = getYsfInstancePorts(bridge, bridges);
      register(p.rptPort, bridge, 'YSFGateway RptPort');
      register(p.localPort, bridge, 'YSFGateway LocalPort');
      register(p.networkPort, bridge, 'YSFGateway NetworkPort');
      register(p.remotePort, bridge, 'YSFGateway RemotePort');
    } else if (bridge.mode === 'P25') {
      const p = getP25InstancePorts(bridge, bridges);
      register(p.rptPort, bridge, 'P25Gateway RptPort');
      register(p.localPort, bridge, 'P25Gateway LocalPort');
      register(p.networkPort, bridge, 'P25Gateway NetworkPort');
      register(p.remotePort, bridge, 'P25Gateway RemotePort');
    } else if (bridge.mode === 'NXDN') {
      const p = getNxdnInstancePorts(bridge, bridges);
      register(p.rptPort, bridge, 'NXDNGateway RptPort');
      register(p.localPort, bridge, 'NXDNGateway LocalPort');
      register(p.networkPort, bridge, 'NXDNGateway NetworkPort');
      register(p.remotePort, bridge, 'NXDNGateway RemotePort');
    }
  }

  const conflicts: PortConflict[] = [];
  for (const [port, usages] of portMap.entries()) {
    if (usages.length > 1) {
      conflicts.push({ port, usages });
    }
  }
  return conflicts.sort((a, b) => a.port - b.port);
}

export function getBridgeInstanceSlug(bridge: BridgeConfig): string {
  const raw =
    bridge.instanceSlug?.trim() ||
    `${bridge.mode.toLowerCase()}_${bridge.aslNodeNumber?.trim() || bridge.id.replace(/^bridge-/, '')}`;
  const cleaned = raw
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 32);
  return cleaned || bridge.mode.toLowerCase();
}

export function getBridgeDisplayName(bridge: BridgeConfig): string {
  const custom = bridge.name?.replace(/[\r\n\x00-\x1f\x7f]/g, '').trim();
  return custom || `Analog_Bridge-${getBridgeInstanceSlug(bridge)}`;
}

export function getBridgeInstanceDir(bridgeOrSlug: BridgeConfig | string): string {
  const slug = typeof bridgeOrSlug === 'string' ? bridgeOrSlug : getBridgeInstanceSlug(bridgeOrSlug);
  return `/opt/dvswitch/instances/${slug}`;
}

export function getBridgeInstanceLogDir(bridgeOrSlug: BridgeConfig | string): string {
  return `${getBridgeInstanceDir(bridgeOrSlug)}/logs`;
}

export function getAnalogBridgeFileName(bridge: BridgeConfig): string {
  return `Analog_Bridge_${getBridgeInstanceSlug(bridge)}.ini`;
}

export function getAnalogBridgeUnitName(bridge: BridgeConfig): string {
  return `analog_bridge@${getBridgeInstanceSlug(bridge)}.service`;
}

export function getMmdvmBridgeFileName(bridge: BridgeConfig): string {
  return `mmdvm_bridge-${getBridgeInstanceSlug(bridge)}.ini`;
}

export function getDvswitchInstanceFileName(bridge: BridgeConfig): string {
  return `DVSwitch_${getBridgeInstanceSlug(bridge)}.ini`;
}

export function getMmdvmBridgeUnitName(bridge: BridgeConfig): string {
  return `mmdvm_bridge@${getBridgeInstanceSlug(bridge)}.service`;
}

export function getStfuUnitName(bridge: BridgeConfig): string {
  return `stfu@${getBridgeInstanceSlug(bridge)}.service`;
}

export function getYsfGatewayFileName(bridge: BridgeConfig): string {
  return `YSFGateway-${getBridgeInstanceSlug(bridge)}.ini`;
}

export function getYsfGatewayUnitName(bridge: BridgeConfig): string {
  return `ysfgateway@${getBridgeInstanceSlug(bridge)}.service`;
}

export function getYsfInstancePorts(
  bridge: BridgeConfig,
  allBridges?: BridgeConfig[]
): { rptPort: number; localPort: number; networkPort: number; remotePort: number } {
  const ysfList = (allBridges ?? []).filter((b) => b.mode === 'YSF');
  const idx = Math.max(0, ysfList.findIndex((b) => b.id === bridge.id));
  const offset = idx * 10;
  return {
    rptPort: 3200 + offset,
    localPort: 4200 + offset,
    networkPort: 42001 + offset,
    remotePort: 6073 + offset,
  };
}

export function generateYsfGatewayTemplateUnit(): string {
  return `[Unit]
Description=DVSwitch YSFGateway Multi-Instance (%i)
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
WorkingDirectory=/opt/YSFGateway
ExecStartPre=/bin/mkdir -p /opt/dvswitch/instances/%i/logs
ExecStart=/bin/sh -c 'CFG="/opt/dvswitch/instances/%i/YSFGateway-%i.ini"; [ -f "$CFG" ] || CFG="/opt/YSFGateway/YSFGateway-%i.ini"; exec /opt/YSFGateway/YSFGateway "$CFG"'
Restart=on-failure
RestartSec=3

[Install]
WantedBy=multi-user.target
`;
}

export function getP25GatewayFileName(bridge: BridgeConfig): string {
  return `P25Gateway-${getBridgeInstanceSlug(bridge)}.ini`;
}

export function getP25GatewayUnitName(bridge: BridgeConfig): string {
  return `p25gateway@${getBridgeInstanceSlug(bridge)}.service`;
}

export function getP25InstancePorts(
  bridge: BridgeConfig,
  allBridges?: BridgeConfig[]
): { rptPort: number; localPort: number; networkPort: number; remotePort: number } {
  const p25List = (allBridges ?? []).filter((b) => b.mode === 'P25');
  const idx = Math.max(0, p25List.findIndex((b) => b.id === bridge.id));
  const offset = idx * 10;
  return {
    rptPort: 32010 + offset,
    localPort: 42020 + offset,
    networkPort: 42010 + offset,
    remotePort: 6074 + offset,
  };
}

export function getNxdnGatewayFileName(bridge: BridgeConfig): string {
  return `NXDNGateway-${getBridgeInstanceSlug(bridge)}.ini`;
}

export function getNxdnGatewayUnitName(bridge: BridgeConfig): string {
  return `nxdngateway@${getBridgeInstanceSlug(bridge)}.service`;
}

export function getNxdnInstancePorts(
  bridge: BridgeConfig,
  allBridges?: BridgeConfig[]
): { rptPort: number; localPort: number; networkPort: number; remotePort: number } {
  const nxdnList = (allBridges ?? []).filter((b) => b.mode === 'NXDN');
  const idx = Math.max(0, nxdnList.findIndex((b) => b.id === bridge.id));
  const offset = idx * 10;
  return {
    rptPort: 32021 + offset,
    localPort: 42021 + offset,
    networkPort: 42025 + offset,
    remotePort: 6075 + offset,
  };
}

export function getDmrLocalPort(
  bridge: BridgeConfig,
  allBridges?: BridgeConfig[]
): number {
  const dmrList = (allBridges ?? []).filter((b) => b.mode === 'DMR');
  const idx = Math.max(0, dmrList.findIndex((b) => b.id === bridge.id));
  return 62032 + idx * 2;
}

export interface WebPyucStackPorts {
  dmr: { tlvTx: number; tlvRx: number; localPort: number };
  dstar: { tlvTx: number; tlvRx: number; gatewayPort: number; localPort: number };
  nxdn: {
    tlvTx: number;
    tlvRx: number;
    rptPort: number;
    localPort: number;
    networkPort: number;
    remotePort: number;
  };
  p25: {
    tlvTx: number;
    tlvRx: number;
    rptPort: number;
    localPort: number;
    networkPort: number;
    remotePort: number;
  };
  ysf: {
    tlvTx: number;
    tlvRx: number;
    rptPort: number;
    localPort: number;
    networkPort: number;
    remotePort: number;
  };
  stfu: { tlvTx: number; tlvRx: number };
}

/**
 * Computes collision-free UDP ports for the standalone DVSwitch USRP Client (Web pyUC)
 * Service Group (analog_bridge.service, mmdvm_bridge.service, ysfgateway.service,
 * p25gateway.service, nxdngateway.service) using its own dedicated high-port block so
 * starting or tuning Web pyUC NEVER shares ports or collides (EADDRINUSE / err 98)
 * with any cross-mode Analog_Bridge / MMDVM_Bridge @<slug> instances.
 */
export function getWebPyucStackPorts(bridges: BridgeConfig[]): WebPyucStackPorts {
  const used = new Set<number>();
  for (const b of bridges) {
    if (b.tlvRxPort) used.add(b.tlvRxPort);
    if (b.tlvTxPort) used.add(b.tlvTxPort);
    if (b.usrpRxPort) used.add(b.usrpRxPort);
    if (b.usrpTxPort) used.add(b.usrpTxPort);
    if (b.vocoderPort) used.add(b.vocoderPort);
    if (b.mode === 'DMR') {
      used.add(getDmrLocalPort(b, bridges));
    } else if (b.mode === 'YSF') {
      const p = getYsfInstancePorts(b, bridges);
      used.add(p.rptPort);
      used.add(p.localPort);
      used.add(p.networkPort);
      used.add(p.remotePort);
    } else if (b.mode === 'P25') {
      const p = getP25InstancePorts(b, bridges);
      used.add(p.rptPort);
      used.add(p.localPort);
      used.add(p.networkPort);
      used.add(p.remotePort);
    } else if (b.mode === 'NXDN') {
      const p = getNxdnInstancePorts(b, bridges);
      used.add(p.rptPort);
      used.add(p.localPort);
      used.add(p.networkPort);
      used.add(p.remotePort);
    }
  }

  const reserve = (preferred: number, step = 1): number => {
    let port = preferred;
    while (used.has(port) && port < 65000) {
      port += step;
    }
    used.add(port);
    return port;
  };

  return {
    dmr: {
      tlvTx: reserve(38100),
      tlvRx: reserve(38103),
      localPort: reserve(62132, 2),
    },
    dstar: {
      tlvTx: reserve(38200),
      tlvRx: reserve(38203),
      gatewayPort: reserve(20810),
      localPort: reserve(20811),
    },
    nxdn: {
      tlvTx: reserve(38300),
      tlvRx: reserve(38303),
      rptPort: reserve(32821),
      localPort: reserve(42821),
      networkPort: reserve(42825),
      remotePort: reserve(6175),
    },
    p25: {
      tlvTx: reserve(38400),
      tlvRx: reserve(38403),
      rptPort: reserve(32810),
      localPort: reserve(42820),
      networkPort: reserve(42810),
      remotePort: reserve(6174),
    },
    ysf: {
      tlvTx: reserve(38500),
      tlvRx: reserve(38503),
      rptPort: reserve(3820),
      localPort: reserve(4820),
      networkPort: reserve(42801),
      remotePort: reserve(6173),
    },
    stfu: {
      tlvTx: reserve(38600),
      tlvRx: reserve(38603),
    },
  };
}

const BRIDGE_FREQ_BANDS_HZ: ReadonlyArray<{ minHz: number; maxHz: number; stepHz: number }> = [
  { minHz: 144_500_000, maxHz: 147_975_000, stepHz: 12_500 }, // 2m (144–148 MHz)
  { minHz: 222_250_000, maxHz: 224_975_000, stepHz: 12_500 }, // 1.25m (222–225 MHz)
  { minHz: 430_025_000, maxHz: 448_975_000, stepHz: 12_500 }, // 70cm (430–449 MHz)
];

const RESERVED_BRIDGE_FREQS_HZ = new Set<number>([
  146_520_000, // 2m national simplex calling
  146_525_000,
  444_550_000, // legacy default station frequency
  446_000_000, // 70cm national simplex calling
]);

export function isValidBridgeFrequencyHz(freq: unknown): freq is number {
  if (typeof freq !== 'number' || !Number.isFinite(freq)) return false;
  const hz = Math.round(freq);
  return (
    (hz >= 144_000_000 && hz <= 148_000_000) ||
    (hz >= 222_000_000 && hz <= 225_000_000) ||
    (hz >= 430_000_000 && hz <= 449_000_000)
  );
}

export function pickRandomBridgeFrequencyHz(usedFrequenciesHz?: Set<number>): number {
  for (let attempt = 0; attempt < 64; attempt++) {
    const band = BRIDGE_FREQ_BANDS_HZ[Math.floor(Math.random() * BRIDGE_FREQ_BANDS_HZ.length)];
    const steps = Math.floor((band.maxHz - band.minHz) / band.stepHz);
    const freq = band.minHz + Math.floor(Math.random() * (steps + 1)) * band.stepHz;
    if (RESERVED_BRIDGE_FREQS_HZ.has(freq)) continue;
    if (usedFrequenciesHz && usedFrequenciesHz.has(freq)) continue;
    return freq;
  }
  return 434_125_000;
}

export function deriveDeterministicBridgeFrequencyHz(slug: string): number {
  let hash = 2166136261;
  for (let i = 0; i < slug.length; i++) {
    hash ^= slug.charCodeAt(i);
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  const band = BRIDGE_FREQ_BANDS_HZ[hash % BRIDGE_FREQ_BANDS_HZ.length];
  const steps = Math.floor((band.maxHz - band.minHz) / band.stepHz);
  let freq = band.minHz + ((hash >>> 3) % (steps + 1)) * band.stepHz;
  if (RESERVED_BRIDGE_FREQS_HZ.has(freq)) {
    freq += band.stepHz;
  }
  return freq;
}

export function resolveBridgeFrequencies(
  bridge: BridgeConfig,
  _station?: StationIdentity
): { rxFrequency: number; txFrequency: number } {
  const slug = getBridgeInstanceSlug(bridge);
  const rx = isValidBridgeFrequencyHz(bridge.rxFrequency)
    ? Math.round(bridge.rxFrequency)
    : deriveDeterministicBridgeFrequencyHz(slug);
  const tx = isValidBridgeFrequencyHz(bridge.txFrequency)
    ? Math.round(bridge.txFrequency)
    : rx;
  return { rxFrequency: rx, txFrequency: tx };
}

export function resolveWebPyucFrequencies(
  webPyuc?: Partial<WebPyucConfig>,
  bridges: BridgeConfig[] = [],
  station?: StationIdentity
): { rxFrequency: number; txFrequency: number } {
  const used = new Set<number>(RESERVED_BRIDGE_FREQS_HZ);
  if (station) {
    if (isValidBridgeFrequencyHz(station.rxFrequency)) used.add(Math.round(station.rxFrequency));
    if (isValidBridgeFrequencyHz(station.txFrequency)) used.add(Math.round(station.txFrequency));
  }
  for (const bridge of bridges) {
    const bf = resolveBridgeFrequencies(bridge, station);
    used.add(bf.rxFrequency);
    used.add(bf.txFrequency);
  }

  const candidateRx = isValidBridgeFrequencyHz(webPyuc?.rxFrequency)
    ? Math.round(webPyuc!.rxFrequency)
    : 0;
  const candidateTx = isValidBridgeFrequencyHz(webPyuc?.txFrequency)
    ? Math.round(webPyuc!.txFrequency)
    : 0;

  if (candidateRx && !used.has(candidateRx)) {
    const tx = candidateTx && !used.has(candidateTx) ? candidateTx : candidateRx;
    return { rxFrequency: candidateRx, txFrequency: tx };
  }

  // Deterministically derive a unique non-colliding frequency for Web pyUC
  const band = BRIDGE_FREQ_BANDS_HZ[2]; // 70cm (430.025–448.975 MHz)
  let fallback = deriveDeterministicBridgeFrequencyHz('web_pyuc_bm');
  if (used.has(fallback)) {
    fallback = band.minHz;
    while (used.has(fallback) && fallback <= band.maxHz) {
      fallback += band.stepHz;
    }
  }
  return { rxFrequency: fallback, txFrequency: fallback };
}

export function generateP25GatewayTemplateUnit(
  binaryPath = '/opt/P25Gateway/P25Gateway'
): string {
  const safeBin =
    binaryPath === '/usr/local/bin/P25Gateway' || binaryPath === '/usr/bin/P25Gateway'
      ? binaryPath
      : '/opt/P25Gateway/P25Gateway';
  return `[Unit]
Description=DVSwitch P25Gateway Multi-Instance (%i)
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
WorkingDirectory=/opt/P25Gateway
ExecStartPre=/bin/mkdir -p /opt/P25Gateway /opt/dvswitch/instances/%i/logs
ExecStart=/bin/sh -c 'CFG="/opt/dvswitch/instances/%i/P25Gateway-%i.ini"; [ -f "$CFG" ] || CFG="/opt/P25Gateway/P25Gateway-%i.ini"; exec "${safeBin}" "$CFG"'
Restart=on-failure
RestartSec=3

[Install]
WantedBy=multi-user.target
`;
}

export function generateNxdnGatewayTemplateUnit(
  binaryPath = '/opt/NXDNGateway/NXDNGateway'
): string {
  const safeBin =
    binaryPath === '/usr/local/bin/NXDNGateway' || binaryPath === '/usr/bin/NXDNGateway'
      ? binaryPath
      : '/opt/NXDNGateway/NXDNGateway';
  return `[Unit]
Description=DVSwitch NXDNGateway Multi-Instance (%i)
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
WorkingDirectory=/opt/NXDNGateway
ExecStartPre=/bin/mkdir -p /opt/NXDNGateway /opt/dvswitch/instances/%i/logs
ExecStart=/bin/sh -c 'CFG="/opt/dvswitch/instances/%i/NXDNGateway-%i.ini"; [ -f "$CFG" ] || CFG="/opt/NXDNGateway/NXDNGateway-%i.ini"; exec "${safeBin}" "$CFG"'
Restart=on-failure
RestartSec=3

[Install]
WantedBy=multi-user.target
`;
}

export function generateMmdvmBridgeTemplateUnit(): string {
  return `[Unit]
Description=DVSwitch MMDVM_Bridge Multi-Instance (%i)
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
ExecStartPre=/bin/mkdir -p /opt/dvswitch/instances/%i/logs
ExecStart=/bin/sh -c 'DIR="/opt/dvswitch/instances/%i"; CFG="$DIR/mmdvm_bridge-%i.ini"; DVS="$DIR/DVSwitch_%i.ini"; if [ ! -f "$CFG" ]; then CFG="/opt/MMDVM_Bridge/mmdvm_bridge-%i.ini"; DVS="/opt/MMDVM_Bridge/DVSwitch_%i.ini"; DIR="/opt/MMDVM_Bridge/instances/%i"; mkdir -p "$DIR"; fi; cd "$DIR" || exit 1; export DVSWITCH="$DVS" DVSwitch="$DVS"; exec /opt/MMDVM_Bridge/MMDVM_Bridge "$CFG"'
Restart=on-failure
RestartSec=3

[Install]
WantedBy=multi-user.target
`;
}

export function generateStfuTemplateUnit(binaryPath = '/opt/STFU/STFU'): string {
  const safeBin =
    binaryPath === '/opt/MMDVM_Bridge/STFU' ||
    binaryPath === '/usr/bin/STFU' ||
    binaryPath === '/usr/local/bin/STFU'
      ? binaryPath
      : '/opt/STFU/STFU';
  return `[Unit]
Description=DVSwitch STFU BrandMeister ODMRTP Multi-Instance (%i)
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
Environment=STFU_LOG=/opt/dvswitch/instances/%i/logs
ExecStartPre=/bin/mkdir -p /opt/dvswitch/instances/%i/logs /var/log/dvswitch
ExecStart=/bin/sh -c 'BIN="${safeBin}"; if [ ! -x "$BIN" ]; then BIN=$(command -v STFU || ls /opt/STFU/STFU /opt/MMDVM_Bridge/STFU /usr/bin/STFU /usr/local/bin/STFU 2>/dev/null | head -n 1); fi; DIR="/opt/dvswitch/instances/%i"; CFG="$DIR/DVSwitch_%i.ini"; if [ ! -f "$CFG" ]; then CFG="/opt/MMDVM_Bridge/DVSwitch_%i.ini"; DIR="/opt/STFU"; [ -d "$DIR" ] || DIR="/opt/MMDVM_Bridge"; fi; cd "$DIR" || exit 1; export DVSWITCH="$CFG" DVSwitch="$CFG"; exec "$BIN" "$CFG"'
ExecReload=/bin/kill -2 $MAINPID
KillMode=process
Restart=on-failure
RestartSec=3
RestartPreventExitStatus=254

[Install]
WantedBy=multi-user.target
`;
}

export function bridgeUsesMd380Emu(
  bridge: Pick<BridgeConfig, 'mode' | 'vocoderEngine'> | null | undefined
): boolean {
  return Boolean(bridge && bridge.mode !== 'P25' && bridge.vocoderEngine === 'md380-emu');
}

export function getMd380EmuUnitName(bridge: BridgeConfig): string {
  return `md380-emu@${getBridgeInstanceSlug(bridge)}.service`;
}

export function getMd380EmuEnvFileName(bridge: BridgeConfig): string {
  return `md380-emu-${getBridgeInstanceSlug(bridge)}`;
}

export function findNextFreeVocoderPort(
  bridges: BridgeConfig[],
  excludeBridgeId?: string,
  startPort = 2470
): number {
  const used = new Set<number>();
  for (const b of bridges) {
    if (excludeBridgeId && b.id === excludeBridgeId) continue;
    if ((bridgeUsesMd380Emu(b) || b.vocoderEngine === 'ambe3000-server') && b.vocoderPort > 0) {
      used.add(b.vocoderPort);
    }
    if (b.tlvRxPort > 0) used.add(b.tlvRxPort);
    if (b.tlvTxPort > 0) used.add(b.tlvTxPort);
    if (b.usrpRxPort > 0) used.add(b.usrpRxPort);
    if (b.usrpTxPort > 0) used.add(b.usrpTxPort);
  }
  let candidate = startPort;
  while (used.has(candidate) && candidate < 65535) {
    candidate += 1;
  }
  return candidate;
}

export function generateMd380EmuEnvFile(bridge: BridgeConfig): string {
  const slug = getBridgeInstanceSlug(bridge);
  const port =
    Number.isInteger(bridge.vocoderPort) && bridge.vocoderPort >= 1024 && bridge.vocoderPort <= 65535
      ? bridge.vocoderPort
      : 2470;
  return `# /etc/default/${getMd380EmuEnvFileName(bridge)}
# Dedicated md380-emu vocoder port for Analog_Bridge-${slug} (${bridge.name})
MD380_EMU_PORT=${port}
`;
}

export function generateMd380EmuTemplateUnit(
  binaryPath = '/opt/md380-emu/md380-emu',
  qemuWrapper = '/opt/md380-emu/qemu-arm-static'
): string {
  const preferredBin =
    binaryPath === '/usr/bin/md380-emu' ? '/usr/bin/md380-emu' : '/opt/md380-emu/md380-emu';
  const preferredQemu =
    qemuWrapper === '/opt/md380-emu/qemu-arm-static' ||
    qemuWrapper === '/usr/bin/qemu-arm-static' ||
    qemuWrapper === '/usr/bin/qemu-arm'
      ? qemuWrapper
      : '';

  const startScript = [
    `BIN="${preferredBin}"`,
    '[ -x "$BIN" ] || BIN="/opt/md380-emu/md380-emu"',
    '[ -x "$BIN" ] || BIN="/usr/bin/md380-emu"',
    'if [ ! -x "$BIN" ]; then echo "md380-emu binary not found" >&2; exit 127; fi',
    'ARCH="$(dpkg --print-architecture 2>/dev/null || uname -m)"',
    'if [ "$ARCH" = "armhf" ] || [ "$ARCH" = "armv7l" ]; then exec "$BIN" -S "${MD380_EMU_PORT}"; fi',
    `QEMU="${preferredQemu}"`,
    '[ -n "$QEMU" ] && [ -x "$QEMU" ] || QEMU="/usr/bin/qemu-arm-static"',
    '[ -x "$QEMU" ] || QEMU="/opt/md380-emu/qemu-arm-static"',
    '[ -x "$QEMU" ] || QEMU="/usr/bin/qemu-arm"',
    'if [ -x "$QEMU" ]; then exec "$QEMU" "$BIN" -S "${MD380_EMU_PORT}"; fi',
    'exec "$BIN" -S "${MD380_EMU_PORT}"',
  ].join('; ');

  return `[Unit]
Description=DVSwitch md380-emu Software Vocoder Multi-Instance (%i)
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
WorkingDirectory=-/opt/md380-emu
Environment=MD380_EMU_PORT=2470
EnvironmentFile=-/etc/default/md380-emu-%i
EnvironmentFile=-/opt/dvswitch/instances/%i/md380-emu-%i.env
ExecStart=/bin/sh -c '${startScript}'
Restart=on-failure
RestartSec=3

[Install]
WantedBy=multi-user.target
`;
}

export function generateAnalogBridgeTemplateUnit(): string {
  return `[Unit]
Description=DVSwitch Analog_Bridge Multi-Instance (%i)
After=network-online.target mmdvm_bridge.service mmdvm_bridge@%i.service stfu.service stfu@%i.service md380-emu.service md380-emu@%i.service
Wants=network-online.target

[Service]
Type=simple
WorkingDirectory=-/opt/Analog_Bridge
Environment=AB_LOG_DIR=/opt/dvswitch/instances/%i/logs
ExecStartPre=/bin/mkdir -p /opt/dvswitch/instances/%i/logs /var/log/dvswitch /var/lib/dvswitch
ExecStart=/bin/sh -c 'CFG="/opt/dvswitch/instances/%i/Analog_Bridge_%i.ini"; [ -f "$CFG" ] || CFG="/opt/Analog_Bridge/Analog_Bridge_%i.ini"; if [ ! -f "$CFG" ]; then echo "ERROR: Missing Analog_Bridge config: $CFG" >&2; exit 1; fi; BIN=""; for cand in /opt/Analog_Bridge/Analog_Bridge /usr/bin/Analog_Bridge /usr/local/bin/Analog_Bridge; do if [ -x "$cand" ]; then BIN="$cand"; break; fi; done; if [ -z "$BIN" ]; then BIN="$(command -v Analog_Bridge || true)"; fi; if [ -z "$BIN" ] || [ ! -x "$BIN" ]; then echo "ERROR: Analog_Bridge binary not found in /opt/Analog_Bridge or PATH" >&2; exit 127; fi; exec "$BIN" "$CFG"'
Restart=on-failure
RestartSec=3

[Install]
WantedBy=multi-user.target
`;
}

export function isLocalAslBridge(bridge: BridgeConfig): boolean {
  if (bridge.endpointType === 'Analog_Reflector') return false;
  if (bridge.aslTargetMode === 'local') return true;
  if (bridge.aslTargetMode === 'remote') return false;
  const host = (bridge.usrpHost ?? '').trim().toLowerCase();
  return host === '' || host === '127.0.0.1' || host === 'localhost' || host === '::1';
}

export function resolveBridgeStation(
  station: StationIdentity,
  bridge?: BridgeConfig
): {
  callsign: string;
  dmrId: string;
  nxdnId: string;
  repeaterSuffix: string;
  ysfSuffix: string;
  repeaterId: string;
  gridSquare: string;
  location: string;
} {
  const callsign = (bridge?.callsignOverride?.trim() || station.callsign || 'N0CALL').toUpperCase();
  const rawDmrId =
    bridge?.dmrIdOverride?.replace(/\D/g, '') ||
    station.dmrId?.replace(/\D/g, '') ||
    '1234567';
  const dmrId = rawDmrId.length > 7 ? rawDmrId.slice(0, 7) : rawDmrId;
  const embeddedSuffix = rawDmrId.length >= 9 ? rawDmrId.slice(7, 9) : '';
  const nxdnId = (station.nxdnId ?? '').replace(/\D/g, '').slice(0, 7);
  const rawSuffix =
    bridge?.repeaterSuffixOverride?.replace(/\D/g, '') ||
    embeddedSuffix ||
    station.repeaterSuffix?.replace(/\D/g, '') ||
    '01';
  const repeaterSuffix = rawSuffix.padStart(2, '0').slice(0, 2);
  const ysfSuffix = (bridge?.ysfCallsignSuffix?.trim() || station.ysfSuffix?.trim() || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 3);
  const repeaterId = `${dmrId}${repeaterSuffix}`;
  const gridSquare = bridge?.gridSquareOverride?.trim() || station.gridSquare || '';
  const location = bridge?.locationOverride?.trim() || station.location || '';
  return { callsign, dmrId, nxdnId, repeaterSuffix, ysfSuffix, repeaterId, gridSquare, location };
}

export function generateAnalogBridgeIni(
  station: StationIdentity,
  bridge: BridgeConfig
): string {
  const resolved = resolveBridgeStation(station, bridge);
  const useEmulator = bridgeUsesMd380Emu(bridge);
  const useSerial = bridge.vocoderEngine === 'ambe3000-usb';
  const ambeAudioGain = dbToAnalogGain(bridge.rxAudioGain);
  const usrpAudioGain = dbToAnalogGain(bridge.txAudioGain);
  const { usrpAudio, tlvAudio } = resolveAnalogAudioModes(bridge);
  const usrpAgc = bridge.usrpAgc?.trim() || '-20,10,100';
  const logLevel = bridge.logLevel ?? 2;
  const exportMetadata = bridge.exportMetadata ?? true;
  const vocoderBaud = bridge.vocoderBaud ?? 460800;
  const vocoderDevice = bridge.vocoderDevice?.trim() || '/dev/ttyUSB0';
  const localAsl = isLocalAslBridge(bridge);
  const usrpAddress = localAsl ? '127.0.0.1' : bridge.usrpHost?.trim() || '127.0.0.1';
  const aslNodeNote = bridge.aslNodeNumber ? ` (ASL Node ${bridge.aslNodeNumber})` : '';
  const fileName = getAnalogBridgeFileName(bridge);
  const unitName = getAnalogBridgeUnitName(bridge);

  const dv3000Port = useEmulator || bridge.mode === 'P25' ? 2460 : bridge.vocoderPort;
  const dv3000Block = useSerial
    ? `address = ${vocoderDevice}\nbaud = ${vocoderBaud}\nserial = true`
    : `address = 127.0.0.1\nrxPort = ${dv3000Port}\nserial = false`;

  return `; ${fileName} — Generated for Debian 13 (Trixie)
; Bridge Profile: ${bridge.name} (${bridge.mode} <-> ${bridge.endpointType})
; USRP Target   : ${usrpAddress}${aslNodeNote}${localAsl ? ' [Local AllStarLink 3 (asterisk.service)]' : ' [Remote AllStarLink Server]'}
; Instance Dir  : ${getBridgeInstanceDir(bridge)}
; Target Path   : ${getBridgeInstanceDir(bridge)}/${fileName}
; Log Directory : ${getBridgeInstanceLogDir(bridge)}
; Systemd Unit  : ${unitName}

[GENERAL]
logLevel = ${logLevel}
subscriberFile = /var/lib/dvswitch/subscriber_ids.csv
exportMetadata = ${exportMetadata ? 'true' : 'false'}
transferRootDir = /tmp
decoderFallBack = ${useEmulator || bridge.mode === 'P25' ? 'true' : 'false'}
useEmulator = ${useEmulator ? 'true' : 'false'}
${useEmulator ? `emulatorAddress = 127.0.0.1:${bridge.vocoderPort}` : `; emulatorAddress = 127.0.0.1:${bridge.vocoderPort} (unused: ${bridge.mode === 'P25' ? 'P25 uses built-in IMBE vocoder' : bridge.vocoderEngine})`}

[AMBE_AUDIO]
address = 127.0.0.1
txPort = ${bridge.tlvTxPort}
rxPort = ${bridge.tlvRxPort}
ambeMode = ${
    bridge.mode === 'STFU'
      ? 'STFU'
      : bridge.mode === 'YSF' && !/^YSF[NW]$/i.test(bridge.ambeMode)
      ? 'YSFN'
      : bridge.ambeMode
  }
minTxTimeMS = ${bridge.minTxTimeMs}
gatewayDmrId = ${resolved.dmrId}
repeaterID = ${resolved.repeaterId}
txTg = ${bridge.mode === 'YSF' ? '9' : bridge.talkgroup}
txTs = ${bridge.timeslot}
colorCode = ${bridge.colorCode}

[USRP]
address = ${usrpAddress}
txPort = ${bridge.usrpTxPort}
rxPort = ${bridge.usrpRxPort}
usrpAudio = ${usrpAudio}
usrpGain = ${usrpAudioGain}
${usrpAudio === 'AUDIO_USE_AGC' ? `usrpAGC = ${usrpAgc}` : `; usrpAGC = ${usrpAgc}`}
tlvAudio = ${tlvAudio}
tlvGain = ${ambeAudioGain}

[DV3000]
${dv3000Block}
`;
}

export function generateRemoteAslRptConfSnippet(
  station: StationIdentity,
  bridge: BridgeConfig
): string {
  const node = bridge.aslNodeNumber?.trim() || '1999';
  const localAsl = isLocalAslBridge(bridge);
  const dvswitchIp = localAsl
    ? '127.0.0.1'
    : bridge.dvswitchPublicIp?.trim() || '<DEBIAN13_DVSWITCH_IP>';
  const remoteAslIp = bridge.usrpHost?.trim() || '127.0.0.1';

  const header = localAsl
    ? `; ==============================================================================
; Local AllStarLink 3 (ASL3) Node Stanza (/etc/asterisk/rpt.d/dvswitch-usrp.conf)
; Paired with Debian 13 Analog_Bridge profile: ${bridge.name} (${bridge.mode})
; ==============================================================================
; Local loopback USRP port crossing (both services on this Debian 13 host):
;   Analog_Bridge [USRP] txPort (${bridge.usrpTxPort}) -> Local ASL3 listens on 127.0.0.1:${bridge.usrpTxPort}
;   Analog_Bridge [USRP] rxPort (${bridge.usrpRxPort}) <- Local ASL3 transmits to 127.0.0.1:${bridge.usrpRxPort}`
    : `; ==============================================================================
; Remote AllStarLink Server Configuration Snippet (/etc/asterisk/rpt.conf)
; Paired with Debian 13 Analog_Bridge profile: ${bridge.name} (${bridge.mode})
; ==============================================================================
; IMPORTANT: USRP ports are crossed between Analog_Bridge and AllStarLink:
;   Analog_Bridge.ini [USRP] txPort (${bridge.usrpTxPort}) -> Remote ASL listens on ${bridge.usrpTxPort}
;   Analog_Bridge.ini [USRP] rxPort (${bridge.usrpRxPort}) <- Remote ASL transmits to ${bridge.usrpRxPort}`;

  const footer = localAsl
    ? `; ------------------------------------------------------------------------------
; Local Loopback Note
; ------------------------------------------------------------------------------
; USRP audio stays on 127.0.0.1 between Analog_Bridge and local asterisk.service.
; No external USRP firewall ports are required for this node.`
    : `; ------------------------------------------------------------------------------
; Firewall Rules Required for Remote USRP Audio
; ------------------------------------------------------------------------------
; 1) On the Remote AllStarLink Server (${remoteAslIp}):
;    sudo ufw allow from ${dvswitchIp} to any port ${bridge.usrpTxPort} proto udp comment "USRP RX from DVSwitch"
;
; 2) On this Debian 13 DVSwitch Server (${dvswitchIp}):
;    sudo ufw allow from ${remoteAslIp} to any port ${bridge.usrpRxPort} proto udp comment "USRP RX from Remote ASL ${node}"`;

  return `${header}

[${node}]
rxchannel = USRP/${dvswitchIp}:${bridge.usrpRxPort}:${bridge.usrpTxPort}
duplex = 0${bridge.linkToLink ? '\nlinktolink = yes' : ''}
erxgain = -3
etxgain = 3
controlstates = controlstates
scheduler = scheduler
morse = morse
macro = macro
functions = functions
phone_functions = functions
link_functions = functions
telemetry = telemetry
wait_times = wait-times
context = radio
callerid = "${station.callsign} DVSwitch" <${node}>
idrecording = |i${station.callsign}
accountcode = RADIO
hangtime = 0
althangtime = 0
totime = 170000
idtime = 0
politeid = 30000
nounkeyct = 1
holdofftelem = 1
telemdefault = 0
telemdynamic = 0
unlinkedct =

${footer}
`;
}

export function generateLocalAslRptConf(
  station: StationIdentity,
  bridges: BridgeConfig[],
  excludeNodeNumbers?: string[]
): string {
  const excluded = new Set(
    (excludeNodeNumbers ?? []).map((n) => n.replace(/\D/g, '')).filter(Boolean)
  );
  const localBridges = bridges.filter((b) => {
    if (!b.enabled || !isLocalAslBridge(b)) return false;
    const nodeNum = (b.aslNodeNumber?.trim() || '1999').replace(/\D/g, '');
    return !excluded.has(nodeNum);
  });

  if (localBridges.length === 0) {
    return `; /etc/asterisk/rpt.d/dvswitch-usrp.conf — Managed by DVSwitch Console
; All local AllStarLink 3 nodes are managed via dedicated /etc/asterisk/rpt.d/dvswitch-asl-<node>.conf files
; (or no additional local-target Analog_Bridge USRP nodes are configured).
`;
  }

  const stanzas = localBridges.map((bridge) => {
    const node = bridge.aslNodeNumber?.trim() || '1999';
    return `; Bridge: ${bridge.name} (${bridge.mode} <-> Local ASL3 via ${getAnalogBridgeFileName(bridge)})
[${node}]
rxchannel = USRP/127.0.0.1:${bridge.usrpRxPort}:${bridge.usrpTxPort}
duplex = 0${bridge.linkToLink ? '\nlinktolink = yes' : ''}
erxgain = -3
etxgain = 3
controlstates = controlstates
scheduler = scheduler
morse = morse
macro = macro
functions = functions
phone_functions = functions
link_functions = functions
telemetry = telemetry
wait_times = wait-times
context = radio
callerid = "${station.callsign} ${bridge.mode}" <${node}>
idrecording = |i${station.callsign}
accountcode = RADIO
hangtime = 0
althangtime = 0
totime = 170000
idtime = 0
politeid = 30000
nounkeyct = 1
holdofftelem = 1
telemdefault = 0
telemdynamic = 0
unlinkedct =`;
  });

  return `; ==============================================================================
; /etc/asterisk/rpt.d/dvswitch-usrp.conf — Local AllStarLink 3 (ASL3) USRP Nodes
; Generated by DVSwitch Debian 13 Console for ${station.callsign}
; Included automatically via "#tryinclude rpt.d/*.conf" in /etc/asterisk/rpt.conf
; Local [nodes] entries (<node> = radio@127.0.0.1/<node>,NONE) are managed in /etc/asterisk/rpt.conf
; ==============================================================================

${stanzas.join('\n\n')}
`;
}

export function generateAllRemoteAslRptConf(
  station: StationIdentity,
  bridges: BridgeConfig[]
): string {
  const enabled = bridges.filter((b) => b.enabled);
  if (enabled.length === 0) {
    return '; No enabled Analog_Bridge instances configured.\n';
  }
  return enabled
    .map((bridge) => generateRemoteAslRptConfSnippet(station, bridge).trimEnd())
    .join('\n\n\n') + '\n';
}

export function getYsfCallsignParts(
  station: StationIdentity,
  bridge?: BridgeConfig
): { base: string; suffix: string; full: string } {
  const rawSuffix =
    bridge?.ysfCallsignSuffix !== undefined
      ? bridge.ysfCallsignSuffix
      : station.ysfSuffix ?? '';
  const suffix = rawSuffix
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 3);
  const rawBase = (
    bridge?.ysfCallsign?.trim() ||
    bridge?.callsignOverride?.trim() ||
    station.callsign ||
    'N0CALL'
  )
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
  const base = (suffix ? rawBase.slice(0, 7) : rawBase.slice(0, 10)) || 'N0CALL';
  const full = suffix ? `${base}-${suffix}` : base;
  return { base, suffix, full };
}

export function resolveWebPyucDmrId(
  station: StationIdentity,
  webPyuc?: Partial<WebPyucConfig>
): string {
  const override = (webPyuc?.dmrIdOverride ?? '').replace(/\D/g, '').slice(0, 7);
  if (override) return override;
  const stationDmr = (station.dmrId ?? '').replace(/\D/g, '').slice(0, 7);
  if (stationDmr) return stationDmr;
  const bmSsid = (station.brandmeisterSsid ?? '').replace(/\D/g, '');
  if (bmSsid.length >= 7) return bmSsid.slice(0, 7);
  return '3100000';
}

export function resolveWebPyucRepeaterId(
  station: StationIdentity,
  webPyuc?: Partial<WebPyucConfig>
): string {
  const baseDmrId = resolveWebPyucDmrId(station, webPyuc);
  const bmSsid = (station.brandmeisterSsid ?? '').replace(/\D/g, '');
  if (bmSsid.length >= 8) {
    return bmSsid.slice(0, 9);
  }
  if (bmSsid.length >= 1 && bmSsid.length <= 2) {
    return `${baseDmrId}${bmSsid.padStart(2, '0')}`;
  }
  const fallbackSuffix = (station.repeaterSuffix || '01')
    .replace(/\D/g, '')
    .padStart(2, '0')
    .slice(0, 2);
  return `${baseDmrId}${fallbackSuffix}`;
}

export function generateMmdvmBridgeIni(
  station: StationIdentity,
  bridges: BridgeConfig[],
  webPyuc?: WebPyucConfig
): string {
  const repeaterId = resolveWebPyucRepeaterId(station, webPyuc);
  const mmdvmCallsign = sanitizeIniValue(webPyuc?.callsignOverride?.trim() || station.callsign || 'N0CALL').toUpperCase();
  const pyucPorts = getWebPyucStackPorts(bridges);

  const fallbackDmrBridge =
    bridges.find((b) => b.mode === 'DMR' && b.enabled && b.masterPassword?.trim()) ??
    bridges.find((b) => b.mode === 'DMR' && b.masterPassword?.trim()) ??
    bridges.find((b) => b.mode === 'DMR');

  const dmrAddress = sanitizeIniValue(
    webPyuc?.dmrMasterAddress?.trim() ||
      fallbackDmrBridge?.masterAddress?.trim() ||
      '3102.master.brandmeister.network'
  );
  const dmrPort =
    Number.isInteger(webPyuc?.dmrMasterPort) && (webPyuc?.dmrMasterPort ?? 0) > 0
      ? Number(webPyuc!.dmrMasterPort)
      : fallbackDmrBridge?.masterPort || 62031;
  const dmrPassword = sanitizeIniValue(
    webPyuc?.dmrMasterPassword?.trim() ||
      station.brandmeisterPassword?.trim() ||
      fallbackDmrBridge?.masterPassword?.trim() ||
      'passw0rd'
  );
  const dmrColorCode =
    Number.isInteger(webPyuc?.dmrColorCode) &&
    Number(webPyuc?.dmrColorCode) >= 1 &&
    Number(webPyuc?.dmrColorCode) <= 15
      ? Number(webPyuc!.dmrColorCode)
      : 1;
  const dmrTimeslot = webPyuc?.dmrTimeslot === 1 ? 1 : 2;
  const pyucFreqs = resolveWebPyucFrequencies(webPyuc, bridges, station);
  const enableDmr = 1;
  const enableYsf = 1;
  const enableP25 = 1;
  const enableNxdn = 1;
  const enableDstar = webPyuc?.activeMode === 'DSTAR' ? 1 : 0;

  return `; MMDVM_Bridge.ini — Generated for Debian 13 (Trixie) — Standalone Web pyUC Service Group
; Target Path: /opt/MMDVM_Bridge/MMDVM_Bridge.ini
; Dedicated isolated stack decoupled from Analog_Bridge cross-mode @<slug> instances.

[General]
Callsign=${mmdvmCallsign}
Id=${repeaterId}
Timeout=180
Duplex=0

[Info]
RXFrequency=${pyucFreqs.rxFrequency}
TXFrequency=${pyucFreqs.txFrequency}
Power=1
Latitude=${station.latitude}
Longitude=${station.longitude}
Height=15
Location=${sanitizeIniValue(station.location)}
Description=DVSwitch Web pyUC Standalone Service Group (${sanitizeIniValue(station.gridSquare)})
URL=https://www.qrz.com/db/${mmdvmCallsign}

[Log]
DisplayLevel=1
FileLevel=1
FilePath=/var/log/mmdvm
FileRoot=MMDVM_Bridge

[DMR Id Lookup]
File=/var/lib/mmdvm/DMRIds.dat
Time=24

[NXDN Id Lookup]
File=/var/lib/mmdvm/NXDN.csv
Time=24

[DMR]
Enable=${enableDmr}
ColorCode=${dmrColorCode}
EmbeddedLCOnly=0
DumpTAData=1
CallHang=10
ModeHang=3

[DMR Network]
Enable=${enableDmr}
Type=Direct
Address=${dmrAddress}
Port=${dmrPort}
Jitter=360
Local=${pyucPorts.dmr.localPort}
Password=${dmrPassword}
Slot1=${dmrTimeslot === 1 ? 1 : 0}
Slot2=${dmrTimeslot === 1 ? 0 : 1}
ModeHang=3
Debug=0

[System Fusion]
Enable=${enableYsf}

[System Fusion Network]
Enable=${enableYsf}
LocalAddress=127.0.0.1
LocalPort=${pyucPorts.ysf.rptPort}
GatewayAddress=127.0.0.1
GatewayPort=${pyucPorts.ysf.localPort}
Debug=0

[D-Star]
Enable=${enableDstar}
Module=C

[D-Star Network]
Enable=${enableDstar}
GatewayAddress=127.0.0.1
GatewayPort=${pyucPorts.dstar.gatewayPort}
LocalPort=${pyucPorts.dstar.localPort}
Debug=0

[P25]
Enable=${enableP25}
NAC=293

[P25 Network]
Enable=${enableP25}
GatewayAddress=127.0.0.1
GatewayPort=${pyucPorts.p25.localPort}
LocalAddress=127.0.0.1
LocalPort=${pyucPorts.p25.rptPort}
Debug=0

[NXDN]
Enable=${enableNxdn}
RAN=1

[NXDN Network]
Enable=${enableNxdn}
GatewayAddress=127.0.0.1
GatewayPort=${pyucPorts.nxdn.localPort}
LocalPort=${pyucPorts.nxdn.rptPort}
Debug=0
`;
}

export function generateMmdvmBridgeInstanceIni(
  station: StationIdentity,
  bridge: BridgeConfig,
  allBridges?: BridgeConfig[]
): string {
  const slug = getBridgeInstanceSlug(bridge);
  const fileName = getMmdvmBridgeFileName(bridge);
  const dvswitchFile = getDvswitchInstanceFileName(bridge);
  const unitName = getMmdvmBridgeUnitName(bridge);
  const resolved = resolveBridgeStation(station, bridge);
  const freqs = resolveBridgeFrequencies(bridge, station);
  const ysfPorts = getYsfInstancePorts(bridge, allBridges);
  const p25Ports = getP25InstancePorts(bridge, allBridges);
  const nxdnPorts = getNxdnInstancePorts(bridge, allBridges);
  const dmrLocalPort = getDmrLocalPort(bridge, allBridges);

  const isDmr = bridge.mode === 'DMR';
  const isYsf = bridge.mode === 'YSF';
  const isDstar = bridge.mode === 'DSTAR';
  const isP25 = bridge.mode === 'P25';
  const isNxdn = bridge.mode === 'NXDN';

  const instanceCallsign =
    isYsf && (bridge.ysfCallsign?.trim() || bridge.ysfCallsignSuffix?.trim())
      ? getYsfCallsignParts(station, bridge).full
      : resolved.callsign;

  return `; ${fileName} — Dedicated Per-Mode MMDVM_Bridge Instance for Debian 13 (Trixie)
; Bridge Profile : ${bridge.name} (${bridge.mode} <-> ${bridge.endpointType})
; Target Path    : /opt/MMDVM_Bridge/${fileName}
; Paired DVSwitch: /opt/MMDVM_Bridge/${dvswitchFile} (DVSWITCH)
; Paired Analog  : /opt/Analog_Bridge/${getAnalogBridgeFileName(bridge)}${
    isYsf
      ? `\n; Paired Gateway : /opt/YSFGateway/${getYsfGatewayFileName(bridge)} (${getYsfGatewayUnitName(bridge)})`
      : isP25
      ? `\n; Paired Gateway : /opt/P25Gateway/${getP25GatewayFileName(bridge)} (${getP25GatewayUnitName(bridge)})`
      : isNxdn
      ? `\n; Paired Gateway : /opt/NXDNGateway/${getNxdnGatewayFileName(bridge)} (${getNxdnGatewayUnitName(bridge)})`
      : ''
  }
; Systemd Unit   : ${unitName}

[General]
Callsign=${instanceCallsign}
Id=${resolved.repeaterId}
Timeout=180
Duplex=0

[Info]
RXFrequency=${freqs.rxFrequency}
TXFrequency=${freqs.txFrequency}
Power=1
Latitude=${station.latitude}
Longitude=${station.longitude}
Height=15
Location=${resolved.location}
Description=DVSwitch ${bridge.mode} Bridge Instance (${slug}${resolved.gridSquare ? ` · ${resolved.gridSquare}` : ''})
URL=https://www.qrz.com/db/${resolved.callsign}

[Log]
DisplayLevel=1
FileLevel=1
FilePath=${getBridgeInstanceLogDir(bridge)}
FileRoot=MMDVM_Bridge_${slug}

[DMR Id Lookup]
File=/var/lib/mmdvm/DMRIds.dat
Time=24

[NXDN Id Lookup]
File=/var/lib/mmdvm/NXDN.csv
Time=24

[DMR]
Enable=${isDmr ? 1 : 0}
ColorCode=${isDmr ? bridge.colorCode || 1 : 1}
EmbeddedLCOnly=0
DumpTAData=1
CallHang=10
ModeHang=3

[DMR Network]
Enable=${isDmr ? 1 : 0}
Type=Direct
Address=${isDmr ? bridge.masterAddress : '3102.master.brandmeister.network'}
Port=${isDmr ? bridge.masterPort : 62031}
Jitter=${bridge.jitterBufferMs || 360}
Local=${isDmr ? dmrLocalPort : 62032}
Password=${isDmr ? resolveDmrNetworkPassword(station, bridge) : resolveDmrNetworkPassword(station)}
Slot1=${isDmr && bridge.timeslot === 1 ? 1 : 0}
Slot2=${isDmr && bridge.timeslot === 1 ? 0 : 1}
ModeHang=3
Debug=0

[System Fusion]
Enable=${isYsf ? 1 : 0}

[System Fusion Network]
Enable=${isYsf ? 1 : 0}
LocalAddress=127.0.0.1
LocalPort=${isYsf ? ysfPorts.rptPort : 3200}
GatewayAddress=127.0.0.1
GatewayPort=${isYsf ? ysfPorts.localPort : 4200}
Debug=0

[D-Star]
Enable=${isDstar ? 1 : 0}
Module=C

[D-Star Network]
Enable=${isDstar ? 1 : 0}
GatewayAddress=127.0.0.1
GatewayPort=20010
LocalPort=20011
Debug=0

[P25]
Enable=${isP25 ? 1 : 0}
NAC=293

[P25 Network]
Enable=${isP25 ? 1 : 0}
GatewayAddress=127.0.0.1
GatewayPort=${isP25 ? p25Ports.localPort : 42020}
LocalAddress=127.0.0.1
LocalPort=${isP25 ? p25Ports.rptPort : 32010}
Debug=0

[NXDN]
Enable=${isNxdn ? 1 : 0}
RAN=1

[NXDN Network]
Enable=${isNxdn ? 1 : 0}
LocalAddress=127.0.0.1
LocalPort=${isNxdn ? nxdnPorts.rptPort : 32021}
GatewayAddress=127.0.0.1
GatewayPort=${isNxdn ? nxdnPorts.localPort : 42021}
Debug=0
`;
}

export function generateDvswitchInstanceIni(
  station: StationIdentity,
  bridge: BridgeConfig
): string {
  const fileName = getDvswitchInstanceFileName(bridge);
  const mmdvmFile = getMmdvmBridgeFileName(bridge);
  const abFile = getAnalogBridgeFileName(bridge);
  const resolved = resolveBridgeStation(station, bridge);
  const fallbackId = resolved.dmrId;

  // Only the active mode binds UDP TLV ports; zeroing inactive modes prevents cross-instance port collisions
  // between concurrent mmdvm_bridge@<slug> services (e.g. DMR + YSF + P25 running simultaneously).
  const sectionPorts = (mode: BridgeConfig['mode']) => {
    if (bridge.mode === mode) {
      return {
        tx: bridge.tlvRxPort,
        rx: bridge.tlvTxPort,
        tg:
          mode === 'DMR'
            ? '0'
            : mode === 'YSF'
            ? '9'
            : bridge.talkgroup?.trim() || '9',
      };
    }
    return { tx: 0, rx: 0, tg: '0' };
  };

  const dmr = sectionPorts('DMR');
  const dstar = sectionPorts('DSTAR');
  const ysf = sectionPorts('YSF');
  const p25 = sectionPorts('P25');
  const nxdn = sectionPorts('NXDN');
  const isStfu = bridge.mode === 'STFU';
  const stfuTxPort = isStfu ? bridge.tlvRxPort : 0;
  const stfuRxPort = isStfu ? bridge.tlvTxPort : 0;
  const stfuBmAddress =
    bridge.masterAddress?.trim() && bridge.masterAddress.trim() !== '127.0.0.1'
      ? sanitizeIniValue(bridge.masterAddress)
      : '3102.repeater.net';
  const stfuBmPort =
    Number.isInteger(bridge.masterPort) && bridge.masterPort > 0 && bridge.masterPort <= 65535
      ? bridge.masterPort
      : 54006;
  const stfuPassword = resolveDmrNetworkPassword(station, bridge);
  const rawAlias =
    bridge.stfuTalkerAlias?.trim() ||
    `${resolved.callsign}${resolved.location ? ` ${resolved.location}` : ''}`;
  const stfuTalkerAlias = sanitizeIniValue(rawAlias).slice(0, 27) || resolved.callsign;
  const stfuStartTg = bridge.talkgroup?.trim().replace(/\D/g, '') || '91';
  const stfuLogLevel =
    Number.isInteger(bridge.logLevel) && Number(bridge.logLevel) >= 0 && Number(bridge.logLevel) <= 5
      ? Number(bridge.logLevel)
      : 3;

  return `; ${fileName} — Per-Instance DVSwitch TLV Map (DVSWITCH / instances/<slug>/DVSwitch.ini)
; Bridge Profile : ${bridge.name} (${bridge.mode})
; Target Path    : /opt/MMDVM_Bridge/${fileName}
; Used By        : ${isStfu ? `${getStfuUnitName(bridge)} (BrandMeister STFU ODMRTP)` : `/opt/MMDVM_Bridge/${mmdvmFile} (${getMmdvmBridgeUnitName(bridge)})`}
; Crossed To     : /opt/Analog_Bridge/${abFile} (AB rxPort=${bridge.tlvRxPort}, txPort=${bridge.tlvTxPort})
; Active Section : [${bridge.mode}] (txPort=${bridge.tlvRxPort} -> AB rxPort, rxPort=${bridge.tlvTxPort} <- AB txPort)
; Inactive modes use txPort/rxPort = 0 so concurrent instances never collide on UDP ports.

[DMR]
address = 127.0.0.1
txPort = ${dmr.tx}
rxPort = ${dmr.rx}
slot = ${bridge.timeslot === 1 ? 1 : 2}
fallbackID = ${fallbackId}
exportTG = ${dmr.tg}
hangTimerInFrames = 0
talkerAlias = %callsign %location

[DSTAR]
address = 127.0.0.1
txPort = ${dstar.tx}
rxPort = ${dstar.rx}
fallbackID = ${fallbackId}
exportTG = ${dstar.tg}
slot = 2

[YSF]
address = 127.0.0.1
txPort = ${ysf.tx}
rxPort = ${ysf.rx}
fallbackID = ${fallbackId}
exportTG = ${ysf.tg}
hangTimerInFrames = 0
slot = 2

[P25]
address = 127.0.0.1
txPort = ${p25.tx}
rxPort = ${p25.rx}
fallbackID = ${fallbackId}
exportTG = ${p25.tg}
slot = 2

[NXDN]
address = 127.0.0.1
txPort = ${nxdn.tx}
rxPort = ${nxdn.rx}
fallbackID = ${fallbackId}
${resolved.nxdnId ? `NXDNFallbackID = ${resolved.nxdnId}\n` : ''}exportTG = ${nxdn.tg}
slot = 2

[STFU]
; BrandMeister Open DMR Terminal Protocol (ODMRTP) — Strict 7-digit UserID (no ESSID), silent TG subscription
BMAddress = ${stfuBmAddress}
BMPort = ${stfuBmPort}
BMPassword = ${stfuPassword}
Address = 127.0.0.1
txPort = ${stfuTxPort}
rxPort = ${stfuRxPort}
UserID = ${fallbackId.slice(0, 7)}
TalkerAlias = ${stfuTalkerAlias}
StartTG = ${stfuStartTg}
LogLevel = ${stfuLogLevel}
`;
}

export function generateDvswitchIni(
  bridges: BridgeConfig[],
  station?: StationIdentity,
  webPyuc?: WebPyucConfig
): string {
  const pyucPorts = getWebPyucStackPorts(bridges);
  const dmr = { rx: pyucPorts.dmr.tlvRx, tx: pyucPorts.dmr.tlvTx, tg: webPyuc?.activeMode === 'DMR' && webPyuc.activeTalkgroup ? sanitizeIniValue(webPyuc.activeTalkgroup) : '91' };
  const ysf = { rx: pyucPorts.ysf.tlvRx, tx: pyucPorts.ysf.tlvTx, tg: '9' };
  const dstar = { rx: pyucPorts.dstar.tlvRx, tx: pyucPorts.dstar.tlvTx, tg: '9' };
  const p25 = { rx: pyucPorts.p25.tlvRx, tx: pyucPorts.p25.tlvTx, tg: webPyuc?.activeMode === 'P25' && webPyuc.activeTalkgroup ? sanitizeIniValue(webPyuc.activeTalkgroup) : '10200' };
  const nxdn = { rx: pyucPorts.nxdn.tlvRx, tx: pyucPorts.nxdn.tlvTx, tg: webPyuc?.activeMode === 'NXDN' && webPyuc.activeTalkgroup ? sanitizeIniValue(webPyuc.activeTalkgroup) : '65000' };
  const stfu = { rx: pyucPorts.stfu.tlvRx, tx: pyucPorts.stfu.tlvTx, tg: '91' };

  const fallbackDmrBridge =
    bridges.find((b) => b.mode === 'DMR' && b.enabled && b.masterPassword?.trim()) ??
    bridges.find((b) => b.mode === 'DMR' && b.masterPassword?.trim()) ??
    bridges.find((b) => b.mode === 'DMR');
  const stfuBmAddress = sanitizeIniValue(
    webPyuc?.dmrMasterAddress?.trim() ||
      fallbackDmrBridge?.masterAddress?.trim() ||
      '3102.repeater.net'
  );
  const stfuBmPort = 54006;
  const stfuPassword = sanitizeIniValue(
    webPyuc?.dmrMasterPassword?.trim() ||
      station?.brandmeisterPassword?.trim() ||
      fallbackDmrBridge?.masterPassword?.trim() ||
      'passw0rd'
  );
  const stfuUserId =
    webPyuc?.dmrIdOverride?.replace(/\D/g, '').slice(0, 7) ||
    station?.dmrId?.replace(/\D/g, '').slice(0, 7) ||
    '1234567';
  const callsign = sanitizeIniValue(
    webPyuc?.callsignOverride?.trim() || station?.callsign || 'N0CALL'
  ).toUpperCase();
  const stfuAlias = sanitizeIniValue(`${callsign} ${station?.location || ''}`).slice(0, 27);
  const stfuStartTg = dmr.tg.replace(/\D/g, '') || '91';

  return `; DVSwitch.ini — Standalone Web pyUC TLV Interconnect Map (Isolated from Cross-Mode Bridges)
; Target Path: /opt/MMDVM_Bridge/DVSwitch.ini

[DMR]
address = 127.0.0.1
txPort = ${dmr.tx}
rxPort = ${dmr.rx}
slot = ${webPyuc?.dmrTimeslot === 1 ? 1 : 2}
fallbackID = ${stfuUserId}
exportTG = 0
hangTimerInFrames = 0
talkerAlias = %callsign %location

[DSTAR]
address = 127.0.0.1
txPort = ${dstar.tx}
rxPort = ${dstar.rx}
fallbackID = ${stfuUserId}
exportTG = ${dstar.tg}
slot = 2

[YSF]
address = 127.0.0.1
txPort = ${ysf.tx}
rxPort = ${ysf.rx}
fallbackID = ${stfuUserId}
exportTG = 9
hangTimerInFrames = 0
slot = 2

[P25]
address = 127.0.0.1
txPort = ${p25.tx}
rxPort = ${p25.rx}
fallbackID = ${stfuUserId}
exportTG = ${p25.tg}
slot = 2

[NXDN]
address = 127.0.0.1
txPort = ${nxdn.tx}
rxPort = ${nxdn.rx}
fallbackID = ${stfuUserId}
${station?.nxdnId?.replace(/\D/g, '') ? `NXDNFallbackID = ${station.nxdnId.replace(/\D/g, '').slice(0, 5)}\n` : ''}exportTG = ${nxdn.tg}
slot = 2

[STFU]
BMAddress = ${stfuBmAddress}
BMPort = ${stfuBmPort}
BMPassword = ${stfuPassword}
Address = 127.0.0.1
txPort = ${stfu.tx}
rxPort = ${stfu.rx}
UserID = ${stfuUserId.slice(0, 7)}
TalkerAlias = ${stfuAlias}
StartTG = ${stfuStartTg}
LogLevel = 3
`;
}

function sanitizeIniValue(raw: string | undefined): string {
  return (raw ?? '').replace(/[\r\n\0]+/g, ' ').trim();
}

export function resolveDmrNetworkPassword(
  station: StationIdentity,
  bridge?: BridgeConfig
): string {
  const bridgePwd = sanitizeIniValue(bridge?.masterPassword);
  const stationPwd = sanitizeIniValue(station.brandmeisterPassword);
  if (bridgePwd && bridgePwd !== 'passw0rd') {
    return bridgePwd;
  }
  return stationPwd || bridgePwd || 'passw0rd';
}

export function getYsfStartupReflector(bridge?: BridgeConfig): string {
  if (!bridge) return '';
  const label = sanitizeIniValue(bridge.talkgroupLabel);
  const tg = sanitizeIniValue(bridge.talkgroup);
  return label || tg;
}

export function getP25StartupTalkgroup(bridge?: BridgeConfig): string {
  if (!bridge) return '';
  const raw = sanitizeIniValue(bridge.talkgroup);
  const lower = raw.toLowerCase();
  if (!raw || lower === 'disconnect' || lower === 'unlink' || raw === '0' || raw === '9999') {
    return '';
  }
  const digits = raw.replace(/\D/g, '');
  return digits;
}

export function generateP25GatewayInstanceIni(
  station: StationIdentity,
  bridge: BridgeConfig,
  allBridges?: BridgeConfig[]
): string {
  const slug = getBridgeInstanceSlug(bridge);
  const fileName = getP25GatewayFileName(bridge);
  const unitName = getP25GatewayUnitName(bridge);
  const resolved = resolveBridgeStation(station, bridge);
  const ports = getP25InstancePorts(bridge, allBridges);
  const startupTg = getP25StartupTalkgroup(bridge);
  const tgLabel = sanitizeIniValue(bridge.talkgroupLabel);
  const voiceEnabled = bridge.p25VoiceEnabled !== false;

  return `; ${fileName} — Dedicated Per-Instance P25Gateway for Debian 13 (Trixie)
; Bridge Profile : ${bridge.name} (P25 -> ASL Node ${bridge.aslNodeNumber?.trim() || '1999'})
; Target Path    : /opt/P25Gateway/${fileName}
; Paired MMDVM   : /opt/MMDVM_Bridge/${getMmdvmBridgeFileName(bridge)} (${getMmdvmBridgeUnitName(bridge)})
; Paired Analog  : /opt/Analog_Bridge/${getAnalogBridgeFileName(bridge)} (${getAnalogBridgeUnitName(bridge)})
; Systemd Unit   : ${unitName}

[General]
Callsign=${resolved.callsign}
RptAddress=127.0.0.1
RptPort=${ports.rptPort}
LocalAddress=127.0.0.1
LocalPort=${ports.localPort}
Daemon=0

[Id Lookup]
Name=/var/lib/mmdvm/DMRIds.dat
Time=24

[Voice]
Enabled=${voiceEnabled ? 1 : 0}
Language=en_GB
Directory=/opt/P25Gateway/Audio

[Log]
DisplayLevel=1
FileLevel=1
FilePath=${getBridgeInstanceLogDir(bridge)}
FileRoot=P25Gateway_${slug}

[Network]
Port=${ports.networkPort}
HostsFile1=/var/lib/mmdvm/P25Hosts.txt
HostsFile2=/var/lib/mmdvm/private_P25Hosts.txt
ReloadTime=60
ParrotAddress=127.0.0.1
ParrotPort=42011
${tgLabel ? `; Reflector: ${tgLabel}\n` : ''}${startupTg ? `Startup=${startupTg}\nStatic=${startupTg}\nRevert=1` : '# Startup=10200\n# Static=10200\nRevert=0'}
InactivityTimeout=0
Debug=0

[Remote Commands]
Enable=1
Port=${ports.remotePort}
`;
}

export function generateP25GatewayIni(
  station: StationIdentity,
  bridges: BridgeConfig[]
): string {
  const p25Bridge =
    bridges.find((b) => b.mode === 'P25' && b.enabled) ??
    bridges.find((b) => b.mode === 'P25');
  const resolved = resolveBridgeStation(station, p25Bridge);
  const startupTg = getP25StartupTalkgroup(p25Bridge);
  const pyucPorts = getWebPyucStackPorts(bridges);
  const voiceEnabled = p25Bridge?.p25VoiceEnabled !== false;

  return `; P25Gateway.ini — Generated for Debian 13 (Trixie) — Web pyUC Service Group
; Target Path : /opt/P25Gateway/P25Gateway.ini

[General]
Callsign=${resolved.callsign}
RptAddress=127.0.0.1
RptPort=${pyucPorts.p25.rptPort}
LocalAddress=127.0.0.1
LocalPort=${pyucPorts.p25.localPort}
Daemon=0

[Id Lookup]
Name=/var/lib/mmdvm/DMRIds.dat
Time=24

[Voice]
Enabled=${voiceEnabled ? 1 : 0}
Language=en_GB
Directory=/opt/P25Gateway/Audio

[Log]
DisplayLevel=1
FileLevel=1
FilePath=/var/log/mmdvm
FileRoot=P25Gateway

[Network]
Port=${pyucPorts.p25.networkPort}
HostsFile1=/var/lib/mmdvm/P25Hosts.txt
HostsFile2=/var/lib/mmdvm/private_P25Hosts.txt
ReloadTime=60
ParrotAddress=127.0.0.1
ParrotPort=42011
${startupTg ? `Startup=${startupTg}\nStatic=${startupTg}` : '# Startup=10200\n# Static=10200'}
InactivityTimeout=0
Debug=0

[Remote Commands]
Enable=1
Port=${pyucPorts.p25.remotePort}
`;
}

export function getNxdnStartupTalkgroup(bridge?: BridgeConfig): string {
  if (!bridge) return '';
  const raw = sanitizeIniValue(bridge.talkgroup);
  const lower = raw.toLowerCase();
  if (!raw || lower === 'disconnect' || lower === 'unlink' || raw === '0' || raw === '9999') {
    return '';
  }
  const digits = raw.replace(/\D/g, '');
  return digits;
}

export function generateNxdnGatewayInstanceIni(
  station: StationIdentity,
  bridge: BridgeConfig,
  allBridges?: BridgeConfig[]
): string {
  const slug = getBridgeInstanceSlug(bridge);
  const fileName = getNxdnGatewayFileName(bridge);
  const unitName = getNxdnGatewayUnitName(bridge);
  const resolved = resolveBridgeStation(station, bridge);
  const ports = getNxdnInstancePorts(bridge, allBridges);
  const startupTg = getNxdnStartupTalkgroup(bridge);
  const tgLabel = sanitizeIniValue(bridge.talkgroupLabel);

  return `; ${fileName} — Dedicated Per-Instance NXDNGateway for Debian 13 (Trixie)
; Bridge Profile : ${bridge.name} (NXDN -> ASL Node ${bridge.aslNodeNumber?.trim() || '1999'})
; Target Path    : /opt/NXDNGateway/${fileName}
; Paired MMDVM   : /opt/MMDVM_Bridge/${getMmdvmBridgeFileName(bridge)} (${getMmdvmBridgeUnitName(bridge)})
; Paired Analog  : /opt/Analog_Bridge/${getAnalogBridgeFileName(bridge)} (${getAnalogBridgeUnitName(bridge)})
; Systemd Unit   : ${unitName}

[General]
Callsign=${resolved.callsign}
Suffix=ND
RptAddress=127.0.0.1
RptPort=${ports.rptPort}
LocalAddress=127.0.0.1
LocalPort=${ports.localPort}
Daemon=0

[Id Lookup]
Name=/var/lib/mmdvm/NXDN.csv
Time=24

[Voice]
Enabled=1
Language=en_GB
Directory=/opt/NXDNGateway/Audio

[Log]
DisplayLevel=1
FileLevel=1
FilePath=${getBridgeInstanceLogDir(bridge)}
FileRoot=NXDNGateway_${slug}

[Network]
Port=${ports.networkPort}
HostsFile1=/var/lib/mmdvm/NXDNHosts.txt
HostsFile2=/var/lib/mmdvm/private_NXDNHosts.txt
ReloadTime=60
ParrotAddress=127.0.0.1
ParrotPort=42022
${tgLabel ? `; Reflector: ${tgLabel}\n` : ''}${startupTg ? `Startup=${startupTg}\nInactivityTimeout=0\nRevert=1` : '# Startup=65000\nInactivityTimeout=0\nRevert=0'}
Debug=0

[Remote Commands]
Enable=1
Port=${ports.remotePort}
`;
}

export function generateNxdnGatewayIni(
  station: StationIdentity,
  bridges: BridgeConfig[]
): string {
  const nxdnBridge =
    bridges.find((b) => b.mode === 'NXDN' && b.enabled) ??
    bridges.find((b) => b.mode === 'NXDN');
  const resolved = resolveBridgeStation(station, nxdnBridge);
  const startupTg = getNxdnStartupTalkgroup(nxdnBridge);
  const pyucPorts = getWebPyucStackPorts(bridges);

  return `; NXDNGateway.ini — Generated for Debian 13 (Trixie) — Web pyUC Service Group
; Target Path : /opt/NXDNGateway/NXDNGateway.ini

[General]
Callsign=${resolved.callsign}
Suffix=ND
RptAddress=127.0.0.1
RptPort=${pyucPorts.nxdn.rptPort}
LocalAddress=127.0.0.1
LocalPort=${pyucPorts.nxdn.localPort}
Daemon=0

[Id Lookup]
Name=/var/lib/mmdvm/NXDN.csv
Time=24

[Voice]
Enabled=1
Language=en_GB
Directory=/opt/NXDNGateway/Audio

[Log]
DisplayLevel=1
FileLevel=1
FilePath=/var/log/mmdvm
FileRoot=NXDNGateway

[Network]
Port=${pyucPorts.nxdn.networkPort}
HostsFile1=/var/lib/mmdvm/NXDNHosts.txt
HostsFile2=/var/lib/mmdvm/private_NXDNHosts.txt
ReloadTime=60
ParrotAddress=127.0.0.1
ParrotPort=42022
${startupTg ? `Startup=${startupTg}\nInactivityTimeout=0\nRevert=1` : '# Startup=65000\nInactivityTimeout=0\nRevert=0'}
Debug=0

[Remote Commands]
Enable=1
Port=${pyucPorts.nxdn.remotePort}
`;
}

export function generateYsfGatewayInstanceIni(
  station: StationIdentity,
  bridge: BridgeConfig,
  allBridges?: BridgeConfig[]
): string {
  const slug = getBridgeInstanceSlug(bridge);
  const fileName = getYsfGatewayFileName(bridge);
  const unitName = getYsfGatewayUnitName(bridge);
  const resolved = resolveBridgeStation(station, bridge);
  const { base, suffix, full } = getYsfCallsignParts(station, bridge);
  const ports = getYsfInstancePorts(bridge, allBridges);
  const startupReflector = getYsfStartupReflector(bridge);
  const reflectorId = sanitizeIniValue(bridge.talkgroup);

  return `; ${fileName} — Dedicated Per-Instance YSFGateway for Debian 13 (Trixie)
; Bridge Profile : ${bridge.name} (YSF -> ASL Node ${bridge.aslNodeNumber?.trim() || '1999'})
; Target Path    : /opt/YSFGateway/${fileName}
; Paired MMDVM   : /opt/MMDVM_Bridge/${getMmdvmBridgeFileName(bridge)} (${getMmdvmBridgeUnitName(bridge)})
; Paired Analog  : /opt/Analog_Bridge/${getAnalogBridgeFileName(bridge)} (${getAnalogBridgeUnitName(bridge)})
; Systemd Unit   : ${unitName}
; YSF Callsign   : ${full}

[General]
Callsign=${base}
Suffix=${suffix || 'RPT'}
Id=${resolved.repeaterId}
RptAddress=127.0.0.1
RptPort=${ports.rptPort}
LocalAddress=127.0.0.1
LocalPort=${ports.localPort}
WiresXCommandPassthrough=0
Debug=0
Daemon=0

[Info]
RXFrequency=${resolveBridgeFrequencies(bridge, station).rxFrequency}
TXFrequency=${resolveBridgeFrequencies(bridge, station).txFrequency}
Power=1
Latitude=${station.latitude}
Longitude=${station.longitude}
Height=15
Name=${resolved.location}
Description=DVSwitch YSF Bridge (${slug} · ${full})

[Log]
DisplayLevel=1
FileLevel=1
FilePath=${getBridgeInstanceLogDir(bridge)}
FileRoot=YSFGateway_${slug}

[Network]
${reflectorId ? `; Reflector ID: ${reflectorId}\n` : ''}${startupReflector ? `Startup=${startupReflector}` : '# Startup=US-AmericaLink'}
InactivityTimeout=0
Revert=0
Debug=0

[YSF Network]
Enable=1
Port=${ports.networkPort}
Hosts=/var/lib/mmdvm/YSFHosts.txt
ReloadTime=60
ParrotAddress=127.0.0.1
ParrotPort=42012

[Remote Commands]
Enable=1
Port=${ports.remotePort}
`;
}

export function generateYsfGatewayIni(
  station: StationIdentity,
  bridges: BridgeConfig[]
): string {
  const repeaterId = `${station.dmrId}${station.repeaterSuffix.padStart(2, '0')}`;
  const ysfBridge =
    bridges.find((b) => b.mode === 'YSF' && b.enabled) ??
    bridges.find((b) => b.mode === 'YSF');
  const { base, suffix, full } = getYsfCallsignParts(station, ysfBridge);
  const startupName = getYsfStartupReflector(ysfBridge);
  const pyucPorts = getWebPyucStackPorts(bridges);

  return `; YSFGateway.ini — Generated for Debian 13 (Trixie) — Web pyUC Service Group
; Target Path : /opt/YSFGateway/YSFGateway.ini
; YSF Callsign: ${full}

[General]
Callsign=${base}
Suffix=${suffix || 'RPT'}
Id=${repeaterId}
RptAddress=127.0.0.1
RptPort=${pyucPorts.ysf.rptPort}
LocalAddress=127.0.0.1
LocalPort=${pyucPorts.ysf.localPort}
WiresXCommandPassthrough=0
Debug=0
Daemon=0

[Info]
RXFrequency=${station.rxFrequency}
TXFrequency=${station.txFrequency}
Power=1
Latitude=${station.latitude}
Longitude=${station.longitude}
Height=15
Name=${station.location}
Description=DVSwitch Debian 13 YSF Bridge (${full})

[Log]
DisplayLevel=1
FileLevel=1
FilePath=/var/log/mmdvm
FileRoot=YSFGateway

[Network]
${startupName ? `Startup=${startupName}` : '# Startup=US-AmericaLink'}
InactivityTimeout=0
Revert=0
Debug=0

[YSF Network]
Enable=1
Port=${pyucPorts.ysf.networkPort}
Hosts=/var/lib/mmdvm/YSFHosts.txt
ReloadTime=60
ParrotAddress=127.0.0.1
ParrotPort=42012

[Remote Commands]
Enable=1
Port=${pyucPorts.ysf.remotePort}
`;
}

export function patchYsfGatewayIniCallsign(
  existingIni: string,
  callsign: string,
  suffix: string
): string {
  const lines = existingIni.split(/\r?\n/);
  let inGeneral = false;
  let seenGeneral = false;
  let replacedCallsign = false;
  let replacedSuffix = false;
  const output: string[] = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const sectionMatch = line.match(/^\s*\[([^\]]+)\]\s*$/);
    if (sectionMatch) {
      if (inGeneral) {
        if (!replacedCallsign) output.push(`Callsign=${callsign}`);
        if (suffix && !replacedSuffix) output.push(`Suffix=${suffix}`);
      }
      inGeneral = sectionMatch[1].trim().toLowerCase() === 'general';
      if (inGeneral) seenGeneral = true;
      output.push(line);
      continue;
    }

    if (inGeneral && /^\s*Callsign\s*=/i.test(line)) {
      output.push(`Callsign=${callsign}`);
      replacedCallsign = true;
      continue;
    }

    if (inGeneral && /^\s*Suffix\s*=/i.test(line)) {
      if (suffix) {
        output.push(`Suffix=${suffix}`);
      } else {
        output.push(`# ${line.replace(/^#\s*/, '')}`);
      }
      replacedSuffix = true;
      continue;
    }

    output.push(line);
  }

  if (inGeneral) {
    if (!replacedCallsign) output.push(`Callsign=${callsign}`);
    if (suffix && !replacedSuffix) output.push(`Suffix=${suffix}`);
  } else if (!seenGeneral) {
    output.unshift('[General]', `Callsign=${callsign}`, ...(suffix ? [`Suffix=${suffix}`] : []), '');
  }

  return output.join('\n');
}

export function getAllStarNodes(allstar: AllStarConfig): AllStarNodeConfig[] {
  if (Array.isArray(allstar.nodes)) {
    if (allstar.nodes.length === 0) return [];
    const seenIds = new Set<string>();
    return allstar.nodes.map((node, idx) => {
      let id = (node.id ?? '').trim() || `asl-node-${idx + 1}`;
      if (seenIds.has(id)) {
        id = `${id}-${idx + 1}`;
      }
      seenIds.add(id);
      return id === node.id ? node : { ...node, id };
    });
  }
  const legacyNodeNum = (allstar.nodeNumber ?? '').replace(/\D/g, '').trim();
  if (!legacyNodeNum) {
    return [];
  }
  return [
    {
      id: 'asl-node-1',
      label: 'Primary Node',
      nodeNumber: legacyNodeNum,
      nodePassword: allstar.nodePassword || '',
      registrationServer: allstar.registrationServer || 'register.allstarlink.org',
      enableHttpRegistration: allstar.enableHttpRegistration,
      rxChannel: allstar.rxChannel || 'usrp',
      usrpTxPort: allstar.usrpTxPort ?? 34001,
      usrpRxPort: allstar.usrpRxPort ?? 32001,
      duplex: allstar.duplex ?? 0,
      idRecording: allstar.idRecording || '',
      disableId: Boolean(allstar.disableId),
      idTimeSec: allstar.idTimeSec ?? 540,
      politeIdMs: allstar.politeIdMs ?? 30000,
      hangTimeMs: allstar.hangTimeMs ?? 100,
      txTimeoutSec: allstar.txTimeoutSec ?? 180,
      statpostEnabled: allstar.statpostEnabled ?? true,
      statpostUrl: allstar.statpostUrl || 'http://stats.allstarlink.org/uhandler',
      startupMacro: allstar.startupMacro ?? '',
      lnkActEnable: allstar.lnkActEnable ?? false,
      lnkActTime: allstar.lnkActTime ?? 1800,
      lnkActMacro: allstar.lnkActMacro ?? '',
      lnkActTimerWarn: allstar.lnkActTimerWarn ?? '',
    },
  ];
}

export function getUsedUsrpPorts(
  bridges: BridgeConfig[],
  allstarNodes: AllStarNodeConfig[],
  excludeNodeId?: string
): Set<number> {
  const used = new Set<number>();
  for (const b of bridges) {
    if (Number.isFinite(b.tlvRxPort) && b.tlvRxPort > 0) used.add(b.tlvRxPort);
    if (Number.isFinite(b.tlvTxPort) && b.tlvTxPort > 0) used.add(b.tlvTxPort);
    if (Number.isFinite(b.usrpRxPort) && b.usrpRxPort > 0) used.add(b.usrpRxPort);
    if (Number.isFinite(b.usrpTxPort) && b.usrpTxPort > 0) used.add(b.usrpTxPort);
  }
  for (const gwPort of collectBridgeGatewayPorts(bridges)) {
    used.add(gwPort);
  }
  for (const node of allstarNodes) {
    if (excludeNodeId && node.id === excludeNodeId) continue;
    if (node.rxChannel !== 'usrp') continue;
    if (typeof node.usrpTxPort === 'number' && Number.isFinite(node.usrpTxPort) && node.usrpTxPort > 0) {
      used.add(node.usrpTxPort);
    }
    if (typeof node.usrpRxPort === 'number' && Number.isFinite(node.usrpRxPort) && node.usrpRxPort > 0) {
      used.add(node.usrpRxPort);
    }
  }
  return used;
}

export function suggestNextFreeUsrpPorts(
  bridges: BridgeConfig[],
  allstarNodes: AllStarNodeConfig[],
  excludeNodeId?: string
): { usrpTxPort: number; usrpRxPort: number } {
  const used = getUsedUsrpPorts(bridges, allstarNodes, excludeNodeId);
  const isBlocked = (p: number) => used.has(p) || isReservedDigitalGatewayPort(p);
  let tx = 34001;
  let rx = 32001;
  let attempts = 0;
  while ((isBlocked(tx) || isBlocked(rx) || tx === rx) && attempts < 500) {
    tx += 10;
    rx += 10;
    attempts++;
  }
  if (isBlocked(tx) || isBlocked(rx) || tx === rx) {
    tx = 34101;
    rx = 32101;
    while (isBlocked(tx) || isBlocked(rx) || tx === rx) {
      tx += 1;
      rx += 1;
    }
  }
  return { usrpTxPort: tx, usrpRxPort: rx };
}

export interface AslUsrpConflict {
  nodeId: string;
  nodeNumber: string;
  port: number;
  reason: string;
}

export function detectAslUsrpPortConflicts(
  bridges: BridgeConfig[],
  allstarNodes: AllStarNodeConfig[]
): AslUsrpConflict[] {
  const conflicts: AslUsrpConflict[] = [];
  const usrpNodes = allstarNodes.filter((n) => n.rxChannel === 'usrp');

  // Check self-collision (TX === RX on same node) and node-to-node collisions
  const portOwners = new Map<number, { nodeId: string; nodeNumber: string; role: string }[]>();
  for (const node of usrpNodes) {
    const label = node.nodeNumber.trim() || node.id;
    const tx = node.usrpTxPort ?? 34001;
    const rx = node.usrpRxPort ?? 32001;
    if (tx === rx) {
      conflicts.push({
        nodeId: node.id,
        nodeNumber: label,
        port: tx,
        reason: `Node ${label} uses the same port (${tx}) for both USRP TX and RX`,
      });
    }
    const txList = portOwners.get(tx) ?? [];
    txList.push({ nodeId: node.id, nodeNumber: label, role: 'USRP TX' });
    portOwners.set(tx, txList);

    const rxList = portOwners.get(rx) ?? [];
    rxList.push({ nodeId: node.id, nodeNumber: label, role: 'USRP RX' });
    portOwners.set(rx, rxList);
  }

  for (const [port, owners] of portOwners.entries()) {
    const uniqueNodeIds = new Set(owners.map((o) => o.nodeId));
    if (uniqueNodeIds.size > 1) {
      const desc = owners.map((o) => `Node ${o.nodeNumber} (${o.role})`).join(' & ');
      for (const owner of owners) {
        conflicts.push({
          nodeId: owner.nodeId,
          nodeNumber: owner.nodeNumber,
          port,
          reason: `Port ${port} is shared across multiple ASL3 nodes: ${desc}`,
        });
      }
    }
  }

  // Check collisions against bridges configured for a DIFFERENT ASL node or TLV ports
  for (const node of usrpNodes) {
    const nodeNum = node.nodeNumber.trim();
    const tx = node.usrpTxPort ?? 34001;
    const rx = node.usrpRxPort ?? 32001;
    for (const bridge of bridges) {
      const bridgeNode = bridge.aslNodeNumber?.trim() || '';
      const sameLocalBridge = isLocalAslBridge(bridge) && bridgeNode !== '' && bridgeNode === nodeNum;
      for (const [port, role] of [
        [tx, 'USRP TX'],
        [rx, 'USRP RX'],
      ] as const) {
        if (port === bridge.tlvRxPort || port === bridge.tlvTxPort) {
          conflicts.push({
            nodeId: node.id,
            nodeNumber: nodeNum || node.id,
            port,
            reason: `Node ${nodeNum || node.id} ${role} (${port}) collides with ${bridge.name} TLV port`,
          });
        } else if (
          !sameLocalBridge &&
          (port === bridge.usrpRxPort || port === bridge.usrpTxPort)
        ) {
          conflicts.push({
            nodeId: node.id,
            nodeNumber: nodeNum || node.id,
            port,
            reason: `Node ${nodeNum || node.id} ${role} (${port}) is already used by bridge "${bridge.name}"${bridgeNode ? ` (ASL ${bridgeNode})` : ''}`,
          });
        }
      }
      if (bridge.enabled) {
        const gwPorts: Array<[number, string]> =
          bridge.mode === 'YSF'
            ? (() => {
                const p = getYsfInstancePorts(bridge, bridges);
                return [
                  [p.rptPort, 'YSFGateway RptPort'],
                  [p.localPort, 'YSFGateway LocalPort'],
                  [p.networkPort, 'YSFGateway NetworkPort'],
                ];
              })()
            : bridge.mode === 'P25'
            ? (() => {
                const p = getP25InstancePorts(bridge, bridges);
                return [
                  [p.rptPort, 'P25Gateway RptPort'],
                  [p.localPort, 'P25Gateway LocalPort'],
                  [p.networkPort, 'P25Gateway NetworkPort'],
                ];
              })()
            : bridge.mode === 'NXDN'
            ? (() => {
                const p = getNxdnInstancePorts(bridge, bridges);
                return [
                  [p.rptPort, 'NXDNGateway RptPort'],
                  [p.localPort, 'NXDNGateway LocalPort'],
                  [p.networkPort, 'NXDNGateway NetworkPort'],
                ];
              })()
            : [];
        for (const [gwPort, gwRole] of gwPorts) {
          if (tx === gwPort || rx === gwPort) {
            conflicts.push({
              nodeId: node.id,
              nodeNumber: nodeNum || node.id,
              port: gwPort,
              reason: `Node ${nodeNum || node.id} USRP port ${gwPort} collides with ${bridge.name} ${gwRole}`,
            });
          }
        }
      }
    }
  }

  return conflicts;
}

export function suggestNextPrivateAslNode(
  allstar: AllStarConfig,
  bridges: BridgeConfig[],
  minNode = 1001,
  maxNode = 1999
): string {
  const used = new Set<number>();
  for (const n of getAllStarNodes(allstar)) {
    const num = Number(n.nodeNumber.replace(/\D/g, ''));
    if (Number.isInteger(num) && num > 0) used.add(num);
  }
  for (const b of bridges) {
    const num = Number((b.aslNodeNumber ?? '').replace(/\D/g, ''));
    if (Number.isInteger(num) && num > 0) used.add(num);
  }
  for (const r of allstar.remoteNodes ?? []) {
    const num = Number((r.nodeNumber ?? '').replace(/\D/g, ''));
    if (Number.isInteger(num) && num > 0) used.add(num);
  }
  for (let candidate = minNode; candidate <= maxNode; candidate += 1) {
    if (!used.has(candidate)) {
      return String(candidate);
    }
  }
  return String(minNode);
}

export function generateAslHttpRegistrationsConf(allstar: AllStarConfig): string {
  const nodes = getAllStarNodes(allstar);
  const regLines = nodes.map((n) => {
    const node = n.nodeNumber.trim() || '1999';
    const numeric = Number(node.replace(/\D/g, ''));
    const isPrivate = Number.isInteger(numeric) && numeric > 0 && numeric < 2000;
    const server = n.registrationServer.trim() || 'register.allstarlink.org';
    const pwd = n.nodePassword.trim();
    const labelComment = n.label?.trim() ? ` ; ${n.label.trim()}` : '';
    if (isPrivate) {
      return `; register => ${node} disabled (private node < 2000 — never registered with ASL servers)${labelComment}`;
    }
    return n.enableHttpRegistration && pwd
      ? `register => ${node}:${pwd}@${server}${labelComment}`
      : `; register => ${node}:YOUR_NODE_PASSWORD@${server}${labelComment}`;
  });

  return `; /etc/asterisk/rpt_http_registrations.conf — Generated for AllStarLink 3 (ASL3)
; ASL3 uses modern HTTP node registration instead of legacy iax.conf register lines.
; Private nodes (1001-1899 / <2000) automatically suppress ASL registration server reporting.
; Configured Nodes: ${nodes.map((n) => n.nodeNumber.trim() || '1999').join(', ')}

[General]

[registrations]
${regLines.join('\n')}
`;
}

export function getAslNodeFileName(nodeNumber: string): string {
  const clean = nodeNumber.replace(/\D/g, '').slice(0, 7) || '1999';
  return `dvswitch-asl-${clean}.conf`;
}

export function generateSingleAslNodeRptConf(
  station: StationIdentity,
  allstar: AllStarConfig,
  n: AllStarNodeConfig,
  bridges: BridgeConfig[],
  index = 0
): string {
  const nodes = getAllStarNodes(allstar);
  const primaryNodeNum = nodes[0]?.nodeNumber.trim() || '1999';
  const echoTargetNode = allstar.echolink.astNode.trim() || primaryNodeNum;
  const node = n.nodeNumber.trim() || String(1999 + index);
  const fileName = getAslNodeFileName(node);

  const matchingUsrpBridge = bridges.find(
    (b) => isLocalAslBridge(b) && (b.aslNodeNumber?.trim() || '') === node
  );

  let rxChannelLine = 'rxchannel = DAHDI/pseudo';
  let simpleUsbComment = '';
  if (n.rxChannel === 'usrp') {
    const txToBridge = n.usrpTxPort ?? matchingUsrpBridge?.usrpRxPort ?? 34001 + index * 10;
    const rxFromBridge = n.usrpRxPort ?? matchingUsrpBridge?.usrpTxPort ?? 32001 + index * 10;
    rxChannelLine = `rxchannel = USRP/127.0.0.1:${txToBridge}:${rxFromBridge}`;
  } else if (isSimpleUsbChannel(n.rxChannel)) {
    rxChannelLine = `rxchannel = SimpleUSB/${node}`;
    const isAllScan = n.rxChannel === 'simpleusb-allscan';
    const isCmedia = n.rxChannel === 'simpleusb-cmedia';
    const isHotSpotRadioDuplex = n.rxChannel === 'simpleusb-hotspotradio-duplex';
    const isHotSpotRadioPiHat = n.rxChannel === 'simpleusb-hotspotradio-pihat';
    const usb = normalizeSimpleUsbSettings(n.simpleusb, getSimpleUsbProfile(n.rxChannel));
    const chipNote = usb.chipModel ? ` [${usb.chipModel}]` : '';
    const opMode = usb.operatingMode === 'duplex' || usb.duplex ? 'Duplex' : 'Simplex';
    const profileLabel = isHotSpotRadioDuplex
      ? `SimpleUSB (HotSpotRadio USB Duplex Repeater${chipNote} · ${opMode})`
      : isHotSpotRadioPiHat
      ? `SimpleUSB (HotSpotRadio Pi Hat${chipNote} · ${opMode})`
      : isAllScan
      ? `SimpleUSB (AllScan UCI${chipNote} · ${opMode})`
      : isCmedia
      ? `SimpleUSB (C-Media${chipNote || ' CM108/CM119'} · ${opMode})`
      : `SimpleUSB (SHARI${chipNote} · ${opMode})`;
    if (usb.devstr) {
      const cardDesc = usb.soundCardLabel ? ` (${usb.soundCardLabel})` : '';
      simpleUsbComment = `; ${profileLabel} sound card in /etc/asterisk/simpleusb.conf: devstr = ${usb.devstr}${cardDesc}\n`;
    } else {
      simpleUsbComment = `; ${profileLabel} stanza [${node}] defined in /etc/asterisk/simpleusb.conf\n`;
    }
  } else if (n.rxChannel === 'usbradio') {
    rxChannelLine = `rxchannel = USBRadio/usb_${node}`;
  }

  const numericNode = Number(node.replace(/\D/g, ''));
  const isPrivateNode = Number.isInteger(numericNode) && numericNode > 0 && numericNode < 2000;
  const idRec = n.idRecording.trim() || `|i${station.callsign}`;
  const idTimeMs = Math.max(60, n.idTimeSec) * 1000;
  const toTimeMs = Math.max(30, n.txTimeoutSec) * 1000;
  const statpostLines =
    !isPrivateNode && n.statpostEnabled
      ? `statpost_url = ${n.statpostUrl.trim() || 'http://stats.allstarlink.org/uhandler'}`
      : `; statpost_url disabled${isPrivateNode ? ' (private node — status updates suppressed)' : ''}`;

  const cleanStartupMacro = (n.startupMacro ?? '')
    .replace(/[\r\n\x00-\x1f\x7f;[\]]/g, '')
    .replace(/^\s*startup_macro\s*=\s*/i, '')
    .trim()
    .slice(0, 128);
  const startupMacroLine = cleanStartupMacro
    ? `startup_macro = ${cleanStartupMacro}`
    : `; startup_macro = *31998`;

  const cleanLnkActMacro = (n.lnkActMacro ?? '')
    .replace(/[\r\n\x00-\x1f\x7f;[\]]/g, '')
    .trim()
    .slice(0, 64);
  const cleanLnkActTimerWarn = (n.lnkActTimerWarn ?? '')
    .replace(/[\r\n\x00-\x1f\x7f;[\]]/g, '')
    .trim()
    .slice(0, 160);
  const lnkActEnabled = Boolean(n.lnkActEnable);
  const hasCustomLat =
    lnkActEnabled ||
    Boolean(cleanLnkActMacro) ||
    Boolean(cleanLnkActTimerWarn) ||
    (typeof n.lnkActTime === 'number' && Number.isFinite(n.lnkActTime) && n.lnkActTime > 0);
  const effectiveLnkActTime =
    typeof n.lnkActTime === 'number' && Number.isFinite(n.lnkActTime) && n.lnkActTime >= 60
      ? Math.min(86400, Math.round(n.lnkActTime))
      : 1800;

  const linkActivityTimerLines = hasCustomLat
    ? [
        '; Link Activity Timer (LAT) — can also be toggled live via cop 45 (enable) / cop 46 (disable)',
        `lnkactenable = ${lnkActEnabled ? 1 : 0}`,
        `lnkacttime = ${effectiveLnkActTime}`,
        cleanLnkActMacro ? `lnkactmacro = ${cleanLnkActMacro}` : `; lnkactmacro = *52`,
        cleanLnkActTimerWarn
          ? `lnkacttimerwarn = ${cleanLnkActTimerWarn}`
          : `; lnkacttimerwarn = 30seconds`,
      ].join('\n')
    : [
        '; Link Activity Timer (LAT)',
        'lnkactenable = 0',
        `; lnkacttime = 1800`,
        `; lnkactmacro = *52`,
        `; lnkacttimerwarn = 30seconds`,
      ].join('\n');

  const isEchoNode = node === echoTargetNode;
  const echolinkLines = isEchoNode
    ? allstar.echolink.enabled
      ? `\n; EchoLink (chan_echolink.so) audio & telemetry settings\nerxgain = ${allstar.echolink.erxGain.toFixed(1)}\netxgain = ${allstar.echolink.etxGain.toFixed(1)}\neannmode = ${allstar.echolink.eannMode}`
      : `\n; EchoLink disabled (enable in ASL Configuration tab to add erxgain/etxgain/eannmode)`
    : '';

  const labelSuffix = n.label?.trim() ? ` — ${n.label.trim()}` : '';

  const isUsrpNode = n.rxChannel === 'usrp';
  const isPseudoHub = n.rxChannel === 'dahdi-pseudo';
  const isReferencedAsHub =
    isPseudoHub &&
    (bridges.some((b) => b.enabled && (b.crossModeHubNode?.trim() || '') === node) ||
      nodes.some((other) => {
        if (other.id === n.id) return false;
        const macro = (other.startupMacro ?? '').trim();
        return new RegExp(`\\*(?:813|73|3|2)${node}(?:\\D|$)`).test(macro);
      }) ||
      bridges.some((b) => b.enabled && isLocalAslBridge(b)));
  const idDisabled = Boolean(n.disableId);
  const autoPromotedPseudoHub = isPseudoHub && n.duplex === 0 && !n.linkToLink && isReferencedAsHub;
  const effectiveDuplex = isUsrpNode ? 0 : autoPromotedPseudoHub ? 2 : n.duplex;
  const effectiveLinkToLink = Boolean(n.linkToLink ?? matchingUsrpBridge?.linkToLink);
  const isSilentPseudoHub = isPseudoHub && (effectiveDuplex === 2 || isReferencedAsHub);
  const effectiveIdTimeMs = isUsrpNode || idDisabled ? 0 : idTimeMs;
  const effectiveHangTimeMs = isUsrpNode || isSilentPseudoHub ? 0 : n.hangTimeMs;
  const idLines = idDisabled
    ? `; idrecording = ${idRec}      ; Commented out to disable periodic CW ID\n; idtalkover = ${idRec}       ; Commented out to disable CW ID during active traffic`
    : `idrecording = ${idRec}\nidtalkover = ${idRec}`;
  const resolvedNoUnkeyCt = Boolean(n.noUnkeyCt);
  const resolvedHoldoffTelem = Boolean(n.holdoffTelem);
  const resolvedTelemDefault: 0 | 1 | 2 =
    n.telemDefault === 0 || n.telemDefault === 2 ? n.telemDefault : 1;
  const usrpSilentLines =
    isUsrpNode || isSilentPseudoHub
      ? `althangtime = 0\nnounkeyct = 1\nholdofftelem = 1\ntelemdefault = 0\ntelemdynamic = 0\nunlinkedct =`
      : `nounkeyct = ${resolvedNoUnkeyCt ? 1 : 0}\nholdofftelem = ${resolvedHoldoffTelem ? 1 : 0}\ntelemdefault = ${resolvedTelemDefault}`;
  const hubDuplexComment = autoPromotedPseudoHub
    ? '; Full-duplex DAHDI/pseudo hub (auto-promoted from duplex = 0 so linked digital nodes pass key-up & audio bidirectionally)\n'
    : '';

  return `; ==============================================================================
; /etc/asterisk/rpt.d/${fileName} — AllStarLink 3 (ASL3) Node ${node}${labelSuffix}
; Station: ${station.callsign} (${station.location})
; Included automatically via "#tryinclude rpt.d/*.conf" in /etc/asterisk/rpt.conf
; (Default [${node}] stanza is removed from /etc/asterisk/rpt.conf on deploy)
; ==============================================================================

[${node}](node-main)
${simpleUsbComment}${rxChannelLine}
${hubDuplexComment}duplex = ${effectiveDuplex}${effectiveLinkToLink ? '\nlinktolink = yes' : ''}
${idLines}
idtime = ${effectiveIdTimeMs}
politeid = ${n.politeIdMs}
hangtime = ${effectiveHangTimeMs}
totime = ${toTimeMs}
${usrpSilentLines}
${startupMacroLine}
${linkActivityTimerLines}
${statpostLines}${echolinkLines}

; Local node mapping managed in /etc/asterisk/rpt.conf under [nodes]:
; ${node} = radio@127.0.0.1/${node},NONE
`;
}

export function upsertRptConfLocalNodes(
  existingRptConf: string,
  localNodeNumbers: string[],
  removeNodeNumbers: string[] = [],
  iaxPort = 4569
): string {
  const cleanNodes = Array.from(
    new Set(localNodeNumbers.map((n) => n.replace(/\D/g, '').slice(0, 7)).filter(Boolean))
  );
  const targetSet = new Set(cleanNodes);
  const removeSet = new Set(
    removeNodeNumbers
      .map((n) => n.replace(/\D/g, '').slice(0, 7))
      .filter((n) => Boolean(n) && !targetSet.has(n))
  );
  if (cleanNodes.length === 0 && removeSet.size === 0) return existingRptConf;

  const validIaxPort =
    Number.isInteger(iaxPort) && iaxPort >= 1024 && iaxPort <= 65535 ? iaxPort : 4569;
  const hostSpec = validIaxPort === 4569 ? '127.0.0.1' : `127.0.0.1:${validIaxPort}`;
  const formatLocalNodeLine = (num: string) => `${num} = radio@${hostSpec}/${num},NONE`;

  const handled = new Set<string>();
  const lines = existingRptConf.split(/\r?\n/);
  const out: string[] = [];
  let inNodesSection = false;
  let seenNodesSection = false;

  const flushRemaining = () => {
    for (const num of cleanNodes) {
      if (!handled.has(num)) {
        out.push(formatLocalNodeLine(num));
        handled.add(num);
      }
    }
  };

  for (const line of lines) {
    const sectionMatch = line.match(/^\s*\[([^\]]+)\]/);
    if (sectionMatch) {
      if (inNodesSection) {
        flushRemaining();
      }
      const secName = sectionMatch[1].trim().toLowerCase();
      inNodesSection = secName === 'nodes';
      if (inNodesSection) seenNodesSection = true;
      out.push(line);
      continue;
    }
    if (inNodesSection && /^\s*#(?:try)?include\b/i.test(line)) {
      flushRemaining();
      inNodesSection = false;
      out.push(line);
      continue;
    }
    if (inNodesSection) {
      const nodeMatch = line.match(/^\s*;?\s*(\d{1,7})\s*=\s*(.*)$/);
      if (nodeMatch) {
        const num = nodeMatch[1];
        const rhs = nodeMatch[2] ?? '';
        if (removeSet.has(num) && /radio@(?:127\.0\.0\.1|localhost)(?::\d+)?\//i.test(rhs)) {
          continue;
        }
        if (targetSet.has(num)) {
          if (!handled.has(num)) {
            out.push(formatLocalNodeLine(num));
            handled.add(num);
          }
          continue;
        }
      }
    }
    out.push(line);
  }

  if (inNodesSection) {
    flushRemaining();
  }

  if (!seenNodesSection && cleanNodes.length > 0) {
    const includeIdx = out.findIndex((l) => /^\s*#tryinclude\s+rpt\.d\/\*\.conf/i.test(l));
    const block = [
      '',
      '[nodes]',
      ...cleanNodes.map((num) => formatLocalNodeLine(num)),
      '',
    ];
    if (includeIdx >= 0) {
      out.splice(includeIdx, 0, ...block);
    } else {
      out.push(...block);
    }
  }

  return `${out.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd()}\n`;
}

export function removeLocalNodesFromRptConf(
  existingRptConf: string,
  removedNodeNumbers: string[]
): string {
  return upsertRptConfLocalNodes(existingRptConf, [], removedNodeNumbers);
}

export function removeNodesFromRptConf(
  existingRptConf: string,
  nodeNumbers: string[]
): string {
  const targets = new Set(
    nodeNumbers.map((n) => n.replace(/\D/g, '')).filter(Boolean)
  );
  if (targets.size === 0) return existingRptConf;

  const lines = existingRptConf.split('\n');
  const out: string[] = [];
  let skipping = false;

  for (const line of lines) {
    const sectionMatch = line.match(/^\s*\[([^\]]+)\]/);
    if (sectionMatch) {
      const sectionName = sectionMatch[1].trim();
      if (targets.has(sectionName)) {
        skipping = true;
        continue;
      }
      skipping = false;
    } else if (/^\s*#(?:try)?include\b/i.test(line)) {
      skipping = false;
    }

    if (!skipping) {
      out.push(line);
    }
  }

  // Collapse 3+ consecutive blank lines caused by stanza removal
  let cleaned = out.join('\n').replace(/\n{3,}/g, '\n\n');
  if (!/^#tryinclude\s+rpt\.d\/\*\.conf/m.test(cleaned)) {
    cleaned = `${cleaned.trimEnd()}\n\n#tryinclude rpt.d/*.conf\n`;
  }
  return cleaned;
}

export function sanitizeAslNodeLookupMethod(
  raw: unknown,
  fallback: AslNodeLookupMethod = 'dns'
): AslNodeLookupMethod {
  if (raw === 'dns' || raw === 'both' || raw === 'file') return raw;
  return fallback;
}

export function patchRptConfNodeLookupMethod(
  existingRptConf: string,
  method: AslNodeLookupMethod
): string {
  const safeMethod = sanitizeAslNodeLookupMethod(method, 'dns');
  const lines = existingRptConf.split(/\r?\n/);
  const out: string[] = [];
  let inGeneral = false;
  let seenGeneral = false;
  let replacedInGeneral = false;

  for (const line of lines) {
    const sectionMatch = line.match(/^\s*\[([^\]]+)\]/);
    if (sectionMatch) {
      if (inGeneral && !replacedInGeneral) {
        out.push(`node_lookup_method = ${safeMethod}`);
        replacedInGeneral = true;
      }
      const secName = sectionMatch[1].trim().toLowerCase();
      inGeneral = secName === 'general';
      if (inGeneral) seenGeneral = true;
      out.push(line);
      continue;
    }

    if (inGeneral && /^\s*;?\s*node_lookup_method\s*=/i.test(line)) {
      if (!replacedInGeneral) {
        out.push(`node_lookup_method = ${safeMethod}`);
        replacedInGeneral = true;
      }
      continue;
    }

    out.push(line);
  }

  if (inGeneral && !replacedInGeneral) {
    out.push(`node_lookup_method = ${safeMethod}`);
    replacedInGeneral = true;
  }

  if (!seenGeneral) {
    return `[general]\nnode_lookup_method = ${safeMethod}\n\n${out.join('\n').replace(/^\n+/, '')}`;
  }

  return `${out.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd()}\n`;
}

const RPT_CONF_PERMANENT_FUNCTIONS: ReadonlyArray<{
  code: string;
  ilinkNum: string;
  canonical: string;
}> = [
  {
    code: '811',
    ilinkNum: '11',
    canonical: '811 = ilink,11                    ; Disconnect a previously permanently connected link',
  },
  {
    code: '812',
    ilinkNum: '12',
    canonical: '812 = ilink,12                    ; Permanently connect specified link -- monitor only',
  },
  {
    code: '813',
    ilinkNum: '13',
    canonical: '813 = ilink,13                    ; Permanently connect specified link -- transceive',
  },
  {
    code: '815',
    ilinkNum: '15',
    canonical: '815 = ilink,15                    ; Full system status (all nodes)',
  },
];

export function uncommentRptConfPermanentFunctions(existingRptConf: string): string {
  const lines = existingRptConf.split(/\r?\n/);
  const out: string[] = [];
  let inFunctions = false;
  let isPrimaryFunctions = false;
  let seenCodes = new Set<string>();
  let changed = false;

  const flushMissingPrimary = () => {
    if (!inFunctions || !isPrimaryFunctions) return;
    for (const entry of RPT_CONF_PERMANENT_FUNCTIONS) {
      if (!seenCodes.has(entry.code)) {
        out.push(entry.canonical);
        seenCodes.add(entry.code);
        changed = true;
      }
    }
  };

  for (const line of lines) {
    const sectionMatch = line.match(/^\s*\[([^\]]+)\]/);
    if (sectionMatch) {
      flushMissingPrimary();
      const rawHeader = sectionMatch[0].trim().toLowerCase();
      const secName = sectionMatch[1].trim().toLowerCase();
      inFunctions = secName === 'functions' || secName.startsWith('functions');
      isPrimaryFunctions = secName === 'functions' || /^\[functions\]\s*\(!\)$/i.test(rawHeader);
      seenCodes = new Set<string>();
      out.push(line);
      continue;
    }

    if (/^\s*#(?:try)?include\b/i.test(line)) {
      flushMissingPrimary();
      inFunctions = false;
      isPrimaryFunctions = false;
      out.push(line);
      continue;
    }

    if (inFunctions) {
      let handled = false;
      for (const entry of RPT_CONF_PERMANENT_FUNCTIONS) {
        const commentedRe = new RegExp(
          `^\\s*;\\s*(${entry.code}\\s*=\\s*ilink\\s*,\\s*${entry.ilinkNum}\\b.*)$`,
          'i'
        );
        const activeRe = new RegExp(
          `^\\s*${entry.code}\\s*=\\s*ilink\\s*,\\s*${entry.ilinkNum}\\b`,
          'i'
        );
        const commentedMatch = line.match(commentedRe);
        if (commentedMatch) {
          out.push(commentedMatch[1]);
          seenCodes.add(entry.code);
          changed = true;
          handled = true;
          break;
        }
        if (activeRe.test(line)) {
          seenCodes.add(entry.code);
          out.push(line);
          handled = true;
          break;
        }
      }
      if (handled) continue;
    }

    out.push(line);
  }

  flushMissingPrimary();
  if (!changed) return existingRptConf;
  return `${out.join('\n').trimEnd()}\n`;
}

export function generateAslNodeRptConf(
  station: StationIdentity,
  allstar: AllStarConfig,
  bridges: BridgeConfig[]
): string {
  const nodes = getAllStarNodes(allstar);
  return nodes
    .map((n, index) => generateSingleAslNodeRptConf(station, allstar, n, bridges, index).trimEnd())
    .join('\n\n')
    .concat('\n');
}

export function generateAslRemoteNodesConf(allstar: AllStarConfig): string {
  const remoteEntries: RemoteAslNodeEntry[] = Array.isArray(allstar.remoteNodes)
    ? allstar.remoteNodes
    : [];
  const cleanPart = (val: string | undefined, maxLen: number) =>
    (val ?? '').replace(/[\r\n\0;[\]@:/,\s]+/g, '').trim().slice(0, maxLen);
  const cleanComment = (val: string | undefined) =>
    (val ?? '').replace(/[\r\n\0]+/g, ' ').trim().slice(0, 80);

  const activeLines: string[] = [];
  const disabledLines: string[] = [];

  for (const entry of remoteEntries) {
    const nodeNum = (entry.nodeNumber ?? '').replace(/\D/g, '').slice(0, 7);
    const host = (entry.host ?? '')
      .replace(/[\r\n\0;[\]@:/,\s]+/g, '')
      .trim()
      .slice(0, 128);
    if (!nodeNum || !host) continue;
    const port =
      Number.isInteger(entry.port) && entry.port >= 1 && entry.port <= 65535
        ? entry.port
        : 4569;
    const remoteNode =
      (entry.remoteNodeNumber ?? '').replace(/\D/g, '').slice(0, 7) || nodeNum;
    const ctx = cleanPart(entry.context, 32) || 'radio';
    const pwd = cleanPart(entry.password, 64);
    const auth = pwd ? `${ctx}:${pwd}` : ctx;
    const comment = cleanComment(entry.comment);
    const line = `${nodeNum} = ${auth}@${host}:${port}/${remoteNode},NONE${
      comment ? ` ; ${comment}` : ''
    }`;
    if (entry.enabled === false) {
      disabledLines.push(`; ${line}`);
    } else {
      activeLines.push(line);
    }
  }

  const bodyLines = [...activeLines, ...disabledLines];
  if (bodyLines.length === 0) {
    return `; ==============================================================================
; /etc/asterisk/rpt.d/nodes.conf — Remote / LAN AllStarLink [nodes] Entries
; Included automatically via "#tryinclude rpt.d/*.conf" in /etc/asterisk/rpt.conf
; Uses Asterisk [nodes](+) syntax to append remote/LAN ASL servers to [nodes].
; ==============================================================================
; No remote [nodes] entries configured yet.
; Example:
; [nodes](+)
; 1995 = radio@192.168.1.50:4569/1995,NONE ; Local LAN ASL3 Server
`;
  }

  return `; ==============================================================================
; /etc/asterisk/rpt.d/nodes.conf — Remote / LAN AllStarLink [nodes] Entries
; Included automatically via "#tryinclude rpt.d/*.conf" in /etc/asterisk/rpt.conf
; Uses Asterisk [nodes](+) syntax to append remote/LAN ASL servers to [nodes].
; ==============================================================================

[nodes](+)
${bodyLines.join('\n')}
`;
}

export function generateEchoLinkConf(
  station: StationIdentity,
  allstar: AllStarConfig
): string {
  const el = allstar.echolink;
  const call = (el.callsign.trim() || `${station.callsign}-L`).toUpperCase();
  const astNode = el.astNode.trim() || allstar.nodeNumber.trim() || '1999';
  const elNode = el.nodeNumber.trim() || '123456';
  const freqMhz = (station.rxFrequency / 1_000_000).toFixed(4);
  const permitLine = el.permit.trim() ? `permit = ${el.permit.trim()}` : `; permit = W1AW,K1ABC`;
  const denyLine = el.deny.trim() ? `deny = ${el.deny.trim()}` : `; deny = `;

  return `; ==============================================================================
; /etc/asterisk/echolink.conf — EchoLink Channel Driver (chan_echolink.so)
; Bridged to Local AllStarLink 3 Node ${astNode} (${el.enabled ? 'ENABLED' : 'DISABLED'})
; Required Firewall Ports: UDP 5198, UDP 5199, TCP 5200
; ==============================================================================

[el0]
confmode = ${el.confMode ? 'yes' : 'no'}
call = ${call}
pwd = ${el.password || 'YOUR_ECHOLINK_PASSWORD'}
name = ${el.sysopName.trim() || station.callsign}
qth = ${el.qth.trim() || station.location}
email = ${el.email.trim() || 'sysop@example.com'}
maxstns = ${Math.max(1, Math.min(200, el.maxStations || 20))}
rtcptimeout = ${Math.max(5, Math.min(60, el.rtcpTimeout || 10))}
node = ${elNode}
recfile = /tmp/recorded.gsm
astnode = ${astNode}
context = radio-secure
server1 = ${el.server1.trim() || 'nasouth.echolink.org'}
server2 = ${el.server2.trim() || 'naeast.echolink.org'}
server3 = ${el.server3.trim() || 'servers.echolink.org'}
freq = ${freqMhz}
tone = 0.0
lat = ${station.latitude}
lon = ${station.longitude}
power = 1
height = 1
gain = 0
dir = 0
${denyLine}
${permitLine}
`;
}

export function generateEchoLinkModulesSnippet(allstar: AllStarConfig): string {
  const directive = allstar.echolink.enabled
    ? 'load => chan_echolink.so'
    : 'noload => chan_echolink.so';
  return `; /etc/asterisk/modules.conf — EchoLink Channel Driver Directive
; Automatically patched in-place on your Debian 13 host without altering other modules.

[modules]
${directive} ; EchoLink Channel Driver (${allstar.echolink.enabled ? 'Enabled' : 'Disabled'})
`;
}

export interface AsteriskModuleLoadOptions {
  echoLink?: boolean;
  usrp?: boolean;
  simpleusb?: boolean;
  usbradio?: boolean;
  dahdi?: boolean;
}

export function patchAsteriskModulesConf(
  existingConf: string,
  opts: AsteriskModuleLoadOptions = {}
): string {
  const directives: Array<{ module: string; action: 'load' | 'noload' }> = [];
  if (typeof opts.echoLink === 'boolean') {
    directives.push({
      module: 'chan_echolink.so',
      action: opts.echoLink ? 'load' : 'noload',
    });
  }
  // Core ASL3 channel & timing drivers must always be explicitly enabled (load =>)
  // so app_rpt conference audio mixing, USRP bridges, and SimpleUSB work reliably at boot.
  if (opts.dahdi !== false) {
    directives.push({ module: 'chan_dahdi.so', action: 'load' });
  }
  if (opts.usrp !== false) {
    directives.push({ module: 'chan_usrp.so', action: 'load' });
  }
  if (opts.simpleusb !== false || opts.usbradio) {
    directives.push({ module: 'res_usbradio.so', action: 'load' });
  }
  if (opts.simpleusb !== false) {
    directives.push({ module: 'chan_simpleusb.so', action: 'load' });
  }
  if (opts.usbradio) {
    directives.push({ module: 'chan_usbradio.so', action: 'load' });
  }
  if (directives.length === 0) return existingConf;

  let lines = existingConf.split(/\r?\n/);

  for (const { module, action } of directives) {
    const baseName = module.replace(/\.so$/i, '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const pattern = new RegExp(`^\\s*;?\\s*(?:no)?load\\s*=>?\\s*${baseName}(?:\\.so)?\\b`, 'i');
    const targetLine = `${action} => ${module}`;
    let replaced = false;
    const nextLines: string[] = [];

    for (const line of lines) {
      if (pattern.test(line)) {
        if (!replaced) {
          nextLines.push(targetLine);
          replaced = true;
        }
        continue;
      }
      nextLines.push(line);
    }

    if (!replaced) {
      // Insert right before the end of [modules] section (or append if no [modules] header)
      const modulesIdx = nextLines.findIndex((l) => /^\s*\[modules\]\s*$/i.test(l));
      if (modulesIdx >= 0) {
        let insertAt = nextLines.length;
        for (let i = modulesIdx + 1; i < nextLines.length; i++) {
          if (/^\s*\[[^\]]+\]/.test(nextLines[i])) {
            insertAt = i;
            break;
          }
        }
        nextLines.splice(insertAt, 0, targetLine);
      } else {
        nextLines.push('', '[modules]', targetLine);
      }
    }

    lines = nextLines;
  }

  return lines.join('\n');
}

export function patchAsteriskModulesConfForEchoLink(
  existingConf: string,
  enableEchoLink: boolean
): string {
  return patchAsteriskModulesConf(existingConf, { echoLink: enableEchoLink });
}

export function patchIaxBindPort(existingConf: string, iaxPort: number): string {
  const lines = existingConf.split(/\r?\n/);
  let inGeneral = false;
  let replaced = false;
  const out: string[] = [];

  for (const line of lines) {
    const sectionMatch = line.match(/^\s*\[([^\]]+)\]\s*$/);
    if (sectionMatch) {
      if (inGeneral && !replaced) {
        out.push(`bindport = ${iaxPort}`);
        replaced = true;
      }
      inGeneral = sectionMatch[1].trim().toLowerCase() === 'general';
      out.push(line);
      continue;
    }
    if (inGeneral && /^\s*;?\s*bindport\s*=/i.test(line)) {
      out.push(`bindport = ${iaxPort}`);
      replaced = true;
      continue;
    }
    out.push(line);
  }
  if (inGeneral && !replaced) {
    out.push(`bindport = ${iaxPort}`);
  }
  return out.join('\n');
}

export function sanitizeManagerSecret(raw: string): string {
  return raw
    .replace(/[\r\n\x00-\x1f\x7f;[\]]/g, '')
    .trim()
    .slice(0, 64);
}

export function parseManagerAdminSecret(existingConf: string): string | null {
  const lines = existingConf.split(/\r?\n/);
  let inAdmin = false;
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith(';') || trimmed.startsWith('#')) continue;
    const sectionMatch = trimmed.match(/^\[([^\]]+)\]$/);
    if (sectionMatch) {
      inAdmin = sectionMatch[1].trim().toLowerCase() === 'admin';
      continue;
    }
    if (inAdmin) {
      const m = trimmed.match(/^secret\s*=\s*(.*)$/i);
      if (m) {
        const val = m[1].split(';')[0].trim();
        const cleaned = sanitizeManagerSecret(val);
        return cleaned || null;
      }
    }
  }
  return null;
}

export function patchManagerAdminSecret(existingConf: string, rawSecret: string): string {
  const secret = sanitizeManagerSecret(rawSecret);

  const lines = existingConf.split(/\r?\n/);
  let inGeneral = false;
  let inAdmin = false;
  let seenAdmin = false;
  let replaced = false;
  const out: string[] = [];

  for (const line of lines) {
    const sectionMatch = line.match(/^\s*\[([^\]]+)\]\s*(?:;.*)?$/);
    if (sectionMatch) {
      if (inAdmin && !replaced && secret) {
        out.push(`secret = ${secret}`);
        replaced = true;
      }
      const sectionName = sectionMatch[1].trim().toLowerCase();
      inGeneral = sectionName === 'general';
      inAdmin = sectionName === 'admin';
      if (inAdmin) seenAdmin = true;
      out.push(line);
      continue;
    }
    // Comment out active bindaddr = 127.0.0.1 inside [general]
    if (inGeneral) {
      const bindMatch = line.match(/^(\s*)(bindaddr\s*=\s*127\.0\.0\.1\b.*)$/i);
      if (bindMatch) {
        out.push(`${bindMatch[1]};${bindMatch[2]}`);
        continue;
      }
    }
    if (inAdmin && secret && /^\s*;?\s*secret\s*=/i.test(line)) {
      if (!replaced) {
        out.push(`secret = ${secret}`);
        replaced = true;
      }
      continue;
    }
    out.push(line);
  }

  if (inAdmin && !replaced && secret) {
    out.push(`secret = ${secret}`);
    replaced = true;
  }

  if (!seenAdmin && secret) {
    out.push(
      '',
      '; Managed by DVSwitch Console (AllStarLink 3 AMI)',
      '[admin]',
      `secret = ${secret}`,
      'read = all,system,call,log,verbose,command,agent,user,config',
      'write = all,system,call,log,verbose,command,agent,user,config',
      'deny = 0.0.0.0/0.0.0.0',
      'permit = 127.0.0.1/255.255.255.0'
    );
  }

  return out.join('\n');
}

export function generateManagerConf(rawSecret: string): string {
  const secret = sanitizeManagerSecret(rawSecret) || 'llcgi';
  return [
    '; /etc/asterisk/manager.conf — AllStarLink 3 (ASL3) Asterisk Manager Interface (AMI)',
    '; Managed by DVSwitch Console',
    '',
    '[general]',
    'displaysystemname = yes',
    'enabled = yes',
    'port = 5038',
    ';bindaddr = 127.0.0.1',
    '',
    '[admin]',
    `secret = ${secret}`,
    'read = all,system,call,log,verbose,command,agent,user,config',
    'write = all,system,call,log,verbose,command,agent,user,config',
    'deny = 0.0.0.0/0.0.0.0',
    'permit = 127.0.0.1/255.255.255.0',
    '',
  ].join('\n');
}

export function generateWebGuiServiceUnit(options: InstallerOptions): string {
  const afterDeps = options.installLocalAllStarLink
    ? 'network-online.target mmdvm_bridge.service asterisk.service'
    : 'network-online.target mmdvm_bridge.service analog_bridge.service';
  const httpsEnabled = options.webGuiHttpsEnabled !== false;
  const httpsPort =
    typeof options.webGuiHttpsPort === 'number' &&
    Number.isInteger(options.webGuiHttpsPort) &&
    options.webGuiHttpsPort >= 1 &&
    options.webGuiHttpsPort <= 65535
      ? options.webGuiHttpsPort
      : 8443;
  const sanitizePath = (raw: string | undefined, fallback: string) => {
    const clean = (raw ?? '').replace(/[\r\n\x00-\x1f\x7f"'`$&;|<>]/g, '').trim();
    return clean.startsWith('/') ? clean : fallback;
  };
  const certPath = sanitizePath(options.webGuiTlsCertPath, '/etc/dvswitch-webgui/ssl/cert.pem');
  const keyPath = sanitizePath(options.webGuiTlsKeyPath, '/etc/dvswitch-webgui/ssl/key.pem');

  const envLines = [
    'Environment=NODE_ENV=production',
    `Environment=PORT=${options.webGuiPort}`,
    'Environment=DVSWITCH_LIVE_MODE=true',
    `Environment=DVSWITCH_HTTPS_ENABLED=${httpsEnabled ? 'true' : 'false'}`,
    ...(httpsEnabled
      ? [
          `Environment=HTTPS_PORT=${httpsPort}`,
          `Environment=TLS_CERT_PATH=${certPath}`,
          `Environment=TLS_KEY_PATH=${keyPath}`,
          ...(options.webGuiRedirectHttpToHttps
            ? ['Environment=DVSWITCH_REDIRECT_HTTP_TO_HTTPS=true']
            : []),
        ]
      : []),
  ];

  return `[Unit]
Description=DVSwitch Debian 13 WebGUI Console
After=${afterDeps}
Wants=network-online.target

[Service]
Type=simple
WorkingDirectory=/opt/dvswitch-webgui
${envLines.join('\n')}
ExecStart=/opt/dvswitch-webgui/node_modules/.bin/tsx /opt/dvswitch-webgui/server.ts
Restart=on-failure
RestartSec=3
User=root

[Install]
WantedBy=multi-user.target
`;
}

export function generateDebian13InstallerScript(
  station: StationIdentity,
  bridges: BridgeConfig[],
  options: InstallerOptions,
  analogReflectorEnableAtBoot = false,
  analogReflectorConfig?: AnalogReflectorConfig
): string {
  const enabledBridges = bridges.filter((b) => b.enabled);
  const primaryBridge = enabledBridges[0] ?? bridges[0];
  const analogBridgeIni = primaryBridge
    ? generateAnalogBridgeIni(station, primaryBridge)
    : null;
  const analogBridgeTemplateUnit = generateAnalogBridgeTemplateUnit();
  const mmdvmBridgeTemplateUnit = generateMmdvmBridgeTemplateUnit();
  const stfuTemplateUnit = generateStfuTemplateUnit();
  const ysfGatewayTemplateUnit = generateYsfGatewayTemplateUnit();
  const p25GatewayTemplateUnit = generateP25GatewayTemplateUnit();
  const nxdnGatewayTemplateUnit = generateNxdnGatewayTemplateUnit();
  const mmdvmBridgeIni = generateMmdvmBridgeIni(station, bridges);
  const dvswitchIni = generateDvswitchIni(bridges, station);
  const localAslRptConf = generateLocalAslRptConf(station, bridges);
  const webGuiUnit = generateWebGuiServiceUnit(options);
  const effectiveAnalogReflectorConfig: AnalogReflectorConfig = analogReflectorConfig ?? {
    enableAtBoot: analogReflectorEnableAtBoot,
    nodeName: station.callsign || 'DVSwitch',
    dmrID: station.dmrId || '1234567',
    abAddress: '127.0.0.1',
    usrpTxPort: '31001',
    usrpRxPort: '31001',
    mobilePort: '52000',
    wsPort: '8082',
    keyDir: './ssl/',
    siteroot: './arRoot',
    logFileName: '/var/log/dvswitch/Analog_Reflector.log',
    logLevel: '2',
    disallowUnknownClients: false,
    brokerURL: 'mqtt://localhost:1883',
    rightsMask: '4',
    autoMute: false,
    clientDebugMode: false,
    clientModes: ['Intercom', 'DMR', 'STFU', 'DSTAR|D-Star', 'NXDN', 'P25', 'YSF', 'ASL|AllStar'],
    aslBridges: [],
    abBridges: [],
  };
  const analogReflectorJson = generateAnalogReflectorJson(effectiveAnalogReflectorConfig, station);
  const arWsPort = Number(String(effectiveAnalogReflectorConfig.wsPort || '8082').replace(/\D/g, '')) || 8082;
  const arMobilePort = Number(String(effectiveAnalogReflectorConfig.mobilePort || '52000').replace(/\D/g, '')) || 52000;

  const installAsl3 = Boolean(options.installLocalAllStarLink);
  const installAsl3UpdateNodelist = Boolean(installAsl3 && options.installAsl3UpdateNodelist);
  const aslNodeLookupMethod = sanitizeAslNodeLookupMethod(options.aslNodeLookupMethod, 'dns');
  const installAllmon = false;
  const installDvReflectors = Boolean(
    options.installDvReflectors ||
      options.installP25Reflector ||
      options.installYsfReflector ||
      options.installNxdnReflector
  );
  const installAnalogReflector = Boolean(options.installAnalogReflector);
  const installQx18b = Boolean(options.installQx18b);
  const aslIaxPort = options.aslIaxPort || 4569;
  const webGuiHttpsEnabled = options.webGuiHttpsEnabled !== false;
  const webGuiHttpsPort =
    typeof options.webGuiHttpsPort === 'number' &&
    Number.isInteger(options.webGuiHttpsPort) &&
    options.webGuiHttpsPort >= 1 &&
    options.webGuiHttpsPort <= 65535
      ? options.webGuiHttpsPort
      : 8443;
  const sanitizeShellPath = (raw: string | undefined, fallback: string) => {
    const clean = (raw ?? '').replace(/[\r\n\x00-\x1f\x7f"'`$&;|<>]/g, '').trim();
    return clean.startsWith('/') ? clean : fallback;
  };
  const webGuiTlsCertPath = sanitizeShellPath(
    options.webGuiTlsCertPath,
    '/etc/dvswitch-webgui/ssl/cert.pem'
  );
  const webGuiTlsKeyPath = sanitizeShellPath(
    options.webGuiTlsKeyPath,
    '/etc/dvswitch-webgui/ssl/key.pem'
  );

  // Core DVSwitch packages (separating optional reflectors so a dvswitch-server fallback never drops them)
  const corePackages: string[] = [];
  if (options.installMmdvmBridge) corePackages.push('mmdvm-bridge');
  if (options.installAnalogBridge) corePackages.push('analog-bridge');
  if (options.installMd380Emu) corePackages.push('md380-emu');
  if (options.installYsfGateway) corePackages.push('ysfgateway');
  if (options.installP25Gateway) corePackages.push('p25gateway');
  if (options.installNxdnGateway) corePackages.push('nxdngateway');

  const enabledStfuBridges = enabledBridges.filter((b) => b.mode === 'STFU');
  const enabledMmdvmBridges = enabledBridges.filter((b) => b.mode !== 'STFU');
  const enabledYsfBridges = enabledBridges.filter((b) => b.mode === 'YSF');
  const enabledP25Bridges = enabledBridges.filter((b) => b.mode === 'P25');
  const enabledNxdnBridges = enabledBridges.filter((b) => b.mode === 'NXDN');
  const enabledMd380Bridges = enabledBridges.filter((b) => bridgeUsesMd380Emu(b));

  const enabledUnits: string[] = [];
  if (options.installMd380Emu) {
    if (enabledMd380Bridges.length > 0) {
      for (const b of enabledMd380Bridges) {
        enabledUnits.push(getMd380EmuUnitName(b));
      }
    } else if (enabledBridges.length === 0) {
      enabledUnits.push('md380-emu.service');
    }
  }
  if (options.installMmdvmBridge) {
    if (enabledMmdvmBridges.length > 0) {
      for (const b of enabledMmdvmBridges) {
        enabledUnits.push(getMmdvmBridgeUnitName(b));
      }
    } else if (enabledBridges.length === 0) {
      enabledUnits.push('mmdvm_bridge.service');
    }
  }
  for (const b of enabledStfuBridges) {
    enabledUnits.push(getStfuUnitName(b));
  }
  if (installAsl3) enabledUnits.push('asterisk.service');
  if (installAllmon) enabledUnits.push('allmon3.service');
  if (options.installAnalogBridge && enabledBridges.length > 0) {
    for (const b of enabledBridges) {
      enabledUnits.push(getAnalogBridgeUnitName(b));
    }
  }
  if (options.installYsfGateway) {
    if (enabledYsfBridges.length > 0) {
      for (const b of enabledYsfBridges) {
        enabledUnits.push(getYsfGatewayUnitName(b));
      }
    } else {
      enabledUnits.push('ysfgateway.service');
    }
  }
  if (options.installP25Gateway) {
    if (enabledP25Bridges.length > 0) {
      for (const b of enabledP25Bridges) {
        enabledUnits.push(getP25GatewayUnitName(b));
      }
    } else {
      enabledUnits.push('p25gateway.service');
    }
  }
  if (options.installNxdnGateway) {
    if (enabledNxdnBridges.length > 0) {
      for (const b of enabledNxdnBridges) {
        enabledUnits.push(getNxdnGatewayUnitName(b));
      }
    } else {
      enabledUnits.push('nxdngateway.service');
    }
  }
  if (installDvReflectors) {
    enabledUnits.push('ysfreflector.service', 'p25reflector.service', 'nxdnreflector.service');
  }
  if (installAnalogReflector && analogReflectorEnableAtBoot) {
    enabledUnits.push('analog_reflector.service');
  }

  const multiAnalogBlocks = enabledBridges
    .map((bridge) => {
      const fileName = getAnalogBridgeFileName(bridge);
      const content = generateAnalogBridgeIni(station, bridge).trimEnd();
      return `cat > /opt/Analog_Bridge/${fileName} << 'EOF'\n${content}\nEOF`;
    })
    .join('\n\n');

  const multiMmdvmBlocks = enabledBridges
    .map((bridge) => {
      const slug = getBridgeInstanceSlug(bridge);
      const mmdvmFile = getMmdvmBridgeFileName(bridge);
      const dvsFile = getDvswitchInstanceFileName(bridge);
      const mmdvmContent = generateMmdvmBridgeInstanceIni(station, bridge, bridges).trimEnd();
      const dvsContent = generateDvswitchInstanceIni(station, bridge).trimEnd();
      return `cat > /opt/MMDVM_Bridge/${mmdvmFile} << 'EOF'\n${mmdvmContent}\nEOF\n\ncat > /opt/MMDVM_Bridge/${dvsFile} << 'EOF'\n${dvsContent}\nEOF\ninstall -d -m 0755 /opt/MMDVM_Bridge/instances/${slug}\nln -sf /opt/MMDVM_Bridge/${dvsFile} /opt/MMDVM_Bridge/instances/${slug}/DVSwitch.ini`;
    })
    .join('\n\n');

  const multiGatewayBlocks = [
    ...enabledYsfBridges.map((bridge) => {
      const ysfFile = getYsfGatewayFileName(bridge);
      const ysfContent = generateYsfGatewayInstanceIni(station, bridge, bridges).trimEnd();
      return `install -d -m 0755 /opt/YSFGateway\ncat > /opt/YSFGateway/${ysfFile} << 'EOF'\n${ysfContent}\nEOF`;
    }),
    ...enabledP25Bridges.map((bridge) => {
      const p25File = getP25GatewayFileName(bridge);
      const p25Content = generateP25GatewayInstanceIni(station, bridge, bridges).trimEnd();
      return `install -d -m 0755 /opt/P25Gateway\ncat > /opt/P25Gateway/${p25File} << 'EOF'\n${p25Content}\nEOF`;
    }),
    ...enabledNxdnBridges.map((bridge) => {
      const nxdnFile = getNxdnGatewayFileName(bridge);
      const nxdnContent = generateNxdnGatewayInstanceIni(station, bridge, bridges).trimEnd();
      return `install -d -m 0755 /opt/NXDNGateway\ncat > /opt/NXDNGateway/${nxdnFile} << 'EOF'\n${nxdnContent}\nEOF`;
    }),
  ].join('\n\n');

  const multiMd380Blocks = enabledMd380Bridges
    .map((bridge) => {
      const envFile = getMd380EmuEnvFileName(bridge);
      const envContent = generateMd380EmuEnvFile(bridge).trimEnd();
      return `cat > /etc/default/${envFile} << 'EOF'\n${envContent}\nEOF`;
    })
    .join('\n\n');

  const udpPorts = new Set<number>();
  for (const b of enabledBridges) {
    udpPorts.add(b.tlvRxPort);
    udpPorts.add(b.tlvTxPort);
    // Expose USRP ports through UFW for remote AllStarLink bridges (local ASL3 stays on 127.0.0.1)
    if (!isLocalAslBridge(b)) {
      udpPorts.add(b.usrpRxPort);
      udpPorts.add(b.usrpTxPort);
    }
    if (b.mode === 'DMR') {
      udpPorts.add(b.masterPort);
      udpPorts.add(62032);
    }
    if (b.mode === 'STFU') {
      udpPorts.add(b.masterPort || 54006);
    }
    if (b.mode === 'YSF') udpPorts.add(getYsfInstancePorts(b, bridges).networkPort);
    if (b.mode === 'P25') udpPorts.add(getP25InstancePorts(b, bridges).networkPort);
    if (b.mode === 'NXDN') udpPorts.add(getNxdnInstancePorts(b, bridges).networkPort);
  }
  if (options.installMd380Emu) udpPorts.add(2470);
  if (installDvReflectors) {
    udpPorts.add(41000);
    udpPorts.add(41400);
    udpPorts.add(42000);
  }
  const sortedUdpPorts = Array.from(udpPorts).sort((a, b) => a - b);

  const needsArmhfCompat =
    options.installMd380Emu &&
    options.enableQemuArmhfCompat &&
    options.architecture !== 'armhf';

  return `#!/usr/bin/env bash
# ==============================================================================
# DVSwitch${installAsl3 ? ' + Local AllStarLink 3 (ASL3)' : ''} Installer for Debian 13 (Trixie)
# Station: ${station.callsign} (DMR ID ${station.dmrId}${station.repeaterSuffix})
# Target Architecture: ${options.architecture}
# ==============================================================================
set -euo pipefail

if [[ "\${EUID}" -ne 0 ]]; then
  echo "[ERROR] Please run this installer as root (sudo bash $0)" >&2
  exit 1
fi

TIMESTAMP="$(date +%Y%m%d-%H%M%S)"
ARCH="$(dpkg --print-architecture)"
CODENAME="$(. /etc/os-release && echo "\${VERSION_CODENAME:-unknown}")"

echo "==> Detecting host environment..."
echo "    OS Codename : \${CODENAME}"
echo "    Architecture: \${ARCH}"
echo "    Station     : ${station.callsign} / DMR ${station.dmrId}${station.repeaterSuffix}"
echo "    Local ASL3  : ${installAsl3 ? `Enabled (asterisk.service, IAX2 UDP ${aslIaxPort}${installAllmon ? ', Allmon3' : ''})` : 'Disabled (Remote AllStarLink mode only)'}"

if [[ "\${CODENAME}" != "trixie" ]]; then
  echo "[WARN] Expected Debian 13 (trixie), detected '\${CODENAME}'. Proceeding with Trixie-safe APT keyring setup."
fi

echo "==> Step 1/7: Installing Debian 13 prerequisites..."
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y --no-install-recommends \\
  ca-certificates curl gnupg lsb-release jq procps iproute2 ufw openssl python3${installDvReflectors ? ' git build-essential' : ''}

${
  needsArmhfCompat
    ? `echo "==> Step 2/7: Enabling armhf / qemu-user-static compatibility for md380-emu on \${ARCH}..."
dpkg --add-architecture armhf
apt-get update -qq
apt-get install -y --no-install-recommends qemu-user-static binfmt-support libc6:armhf || \\
  echo "[WARN] Optional armhf libc package skipped; verifying qemu-arm-static availability."
`
    : `echo "==> Step 2/7: Native architecture compatibility check complete (no emulation layer required)."
`
}
echo "==> Step 3/7: Configuring DVSwitch${installAsl3 ? ' & AllStarLink 3 (ASL3)' : ''} APT repositories..."
install -d -m 0755 /usr/share/keyrings
KEY_FILE="/usr/share/keyrings/dvswitch-keyring.gpg"
EXPECTED_KEY_ID="72147EC1E788D4C3"

curl -fsSL "http://dvswitch.org/DVSwitch_Repository/dvswitch-keyring.gpg" -o "\${KEY_FILE}"
chmod 0644 "\${KEY_FILE}"

if [[ "$(stat -c%s "\${KEY_FILE}")" -lt 1000 ]]; then
  echo "[ERROR] Downloaded DVSwitch keyring is too small; verify connectivity to dvswitch.org." >&2
  exit 1
fi
if ! gpg --show-keys "\${KEY_FILE}" 2>/dev/null | grep -q "\${EXPECTED_KEY_ID}"; then
  echo "[ERROR] DVSwitch GPG keyring verification failed (expected \${EXPECTED_KEY_ID})." >&2
  exit 1
fi
echo "    Verified DVSwitch GPG keyring (\${EXPECTED_KEY_ID})."

# Remove legacy list files and any stale repo metadata cache
rm -f /etc/apt/sources.list.d/dvswitch.list /etc/apt/keyrings/dvswitch-archive-keyring.gpg /var/lib/apt/lists/dvswitch.org*

cat > /etc/apt/sources.list.d/dvswitch.sources << 'EOF'
Types: deb
URIs: http://dvswitch.org/DVSwitch_Repository
Suites: bookworm
Components: hamradio
Architectures: ${options.architecture === 'armhf' ? 'armhf' : `${options.architecture} armhf`}
Signed-By: /usr/share/keyrings/dvswitch-keyring.gpg
EOF
${
  installAsl3
    ? `
echo "    Adding official AllStarLink 3 (ASL3) Debian repository..."
ASL_REPO_DEB="/tmp/asl-apt-repos.deb"
if curl -fsSL "https://repo.allstarlink.org/public/asl-apt-repos.deb13_all.deb" -o "\${ASL_REPO_DEB}"; then
  echo "    Downloaded Debian 13 (Trixie) ASL3 repo package."
else
  echo "[WARN] Debian 13 ASL3 repo package unavailable; falling back to Debian 12 ASL3 repo package."
  curl -fsSL "https://repo.allstarlink.org/public/asl-apt-repos.deb12_all.deb" -o "\${ASL_REPO_DEB}"
fi
dpkg -i "\${ASL_REPO_DEB}"
rm -f "\${ASL_REPO_DEB}"
`
    : ''
}
apt-get update --allow-releaseinfo-change -qq

echo "==> Step 4/7: Installing selected DVSwitch${installAsl3 ? ' & AllStarLink 3' : ''} packages..."
CORE_PACKAGES=(${corePackages.map((p) => `"${p}"`).join(' ')})
if [[ "\${#CORE_PACKAGES[@]}" -gt 0 ]]; then
  apt-get install -y --no-install-recommends "\${CORE_PACKAGES[@]}" || {
    echo "[WARN] Direct package install encountered dependency mismatch on Trixie; attempting dvswitch-server metapackage..."
    apt-get install -y dvswitch-server
  }
fi
# Install BrandMeister STFU (Open DMR Terminal Protocol) client if available in repository
apt-get install -y --no-install-recommends stfu 2>/dev/null || echo "[INFO] Optional 'stfu' package not yet installed (can be installed later via: apt-get install -y stfu)"
${
  installAnalogReflector
    ? `echo "    Installing optional Analog_Reflector package (analog-reflector)..."
apt-get install -y --no-install-recommends analog-reflector || apt-get install -y analog-reflector
if [[ ! -x /opt/Analog_Reflector/Analog_Reflector && ! -x /usr/bin/Analog_Reflector ]] && ! systemctl list-unit-files analog_reflector.service >/dev/null 2>&1; then
  echo "[ERROR] analog-reflector package did not install /opt/Analog_Reflector/Analog_Reflector or analog_reflector.service." >&2
  exit 1
fi
install -d -m 0755 /opt/Analog_Reflector /opt/Analog_Reflector/ssl /var/log/dvswitch
if [[ ! -s /opt/Analog_Reflector/ssl/dvswitch.crt || ! -s /opt/Analog_Reflector/ssl/dvswitch.key || ! -s /opt/Analog_Reflector/ssl/dvswitch-ca.crt ]]; then
  echo "    Generating SSL certificates for Analog_Reflector (/opt/Analog_Reflector/ssl)..."
  if [[ -x /opt/Analog_Reflector/ssl/mkcerts.sh ]]; then
    (cd /opt/Analog_Reflector/ssl && yes "" | bash ./mkcerts.sh >/dev/null 2>&1) || true
  fi
  if [[ ! -s /opt/Analog_Reflector/ssl/dvswitch.crt || ! -s /opt/Analog_Reflector/ssl/dvswitch.key ]]; then
    AR_HOST="$(hostname -s 2>/dev/null || hostname || echo dvswitch)"
    openssl req -x509 -newkey rsa:2048 -sha256 -days 825 -nodes \\
      -keyout /opt/Analog_Reflector/ssl/dvswitch.key \\
      -out /opt/Analog_Reflector/ssl/dvswitch.crt \\
      -subj "/CN=\${AR_HOST}" >/dev/null 2>&1 || true
  fi
  if [[ -s /opt/Analog_Reflector/ssl/dvswitch.crt && ! -s /opt/Analog_Reflector/ssl/dvswitch-ca.crt ]]; then
    cp -f /opt/Analog_Reflector/ssl/dvswitch.crt /opt/Analog_Reflector/ssl/dvswitch-ca.crt
  fi
  chmod 0644 /opt/Analog_Reflector/ssl/dvswitch.crt /opt/Analog_Reflector/ssl/dvswitch-ca.crt 2>/dev/null || true
  chmod 0600 /opt/Analog_Reflector/ssl/dvswitch.key 2>/dev/null || true
fi
`
    : ''
}
${
  installAsl3
    ? `
echo "    Installing local AllStarLink 3 service (asl3${installAsl3UpdateNodelist ? ' + asl3-update-nodelist' : ''}${installAllmon ? ' + allmon3' : ''})..."
apt-get install -y -o Dpkg::Options::="--force-confmiss" -o Dpkg::Options::="--force-confold" asl3${installAsl3UpdateNodelist ? ' asl3-update-nodelist' : ''}${installAllmon ? ' allmon3' : ''}
if [[ ! -f /etc/asterisk/asterisk.conf || ! -f /etc/asterisk/rpt.conf || ! -f /etc/asterisk/extensions.conf ]]; then
  echo "    Restoring missing /etc/asterisk/*.conf files via asl3-asterisk-config..."
  apt-get install -y --reinstall -o Dpkg::Options::="--force-confmiss" -o Dpkg::Options::="--force-confold" asl3-asterisk-config asl3-asterisk asl3-asterisk-modules
fi
${
  installAsl3UpdateNodelist
    ? `systemctl enable --now asl3-update-nodelist.timer 2>/dev/null || true
`
    : ''
}`
    : ''
}${
  installDvReflectors
    ? `
echo "    Building & installing DVReflectors Suite (YSFReflector, P25Reflector, NXDNReflector) from https://github.com/nostar/DVReflectors..."
getent group mmdvm >/dev/null || groupadd --system mmdvm
id -u mmdvm >/dev/null 2>&1 || useradd --system -g mmdvm -s /sbin/nologin -M mmdvm

install -d -m 0755 /usr/local/src /usr/local/bin /etc/YSFReflector /etc/P25Reflector /etc/NXDNReflector /var/log/YSFReflector /var/log/P25Reflector /var/log/NXDNReflector /var/log/mmdvm
if [[ -d /usr/local/src/DVReflectors/.git ]]; then
  git -C /usr/local/src/DVReflectors pull --ff-only
else
  rm -rf /usr/local/src/DVReflectors
  git clone --depth 1 https://github.com/nostar/DVReflectors.git /usr/local/src/DVReflectors
fi
for REFL_NAME in YSFReflector P25Reflector NXDNReflector; do
  if [[ -f "/usr/local/src/DVReflectors/\${REFL_NAME}/Makefile" ]]; then
    echo "    Compiling \${REFL_NAME}..."
    make -C "/usr/local/src/DVReflectors/\${REFL_NAME}" clean
    make -C "/usr/local/src/DVReflectors/\${REFL_NAME}" -j"$(nproc)"
    install -m 0755 "/usr/local/src/DVReflectors/\${REFL_NAME}/\${REFL_NAME}" "/usr/local/bin/\${REFL_NAME}"
    if [[ ! -f "/etc/\${REFL_NAME}/\${REFL_NAME}.ini" && -f "/usr/local/src/DVReflectors/\${REFL_NAME}/\${REFL_NAME}.ini" ]]; then
      install -m 0644 "/usr/local/src/DVReflectors/\${REFL_NAME}/\${REFL_NAME}.ini" "/etc/\${REFL_NAME}/\${REFL_NAME}.ini"
      sed -i 's/^Daemon=.*/Daemon=0/' "/etc/\${REFL_NAME}/\${REFL_NAME}.ini"
      sed -i "s|^FilePath=.*|FilePath=/var/log/\${REFL_NAME}|" "/etc/\${REFL_NAME}/\${REFL_NAME}.ini"
      sed -i "s/^FileRoot=.*/FileRoot=\${REFL_NAME}/" "/etc/\${REFL_NAME}/\${REFL_NAME}.ini"
    fi
  fi
done
if [[ -f /etc/YSFReflector/YSFReflector.ini ]]; then
  sed -i "s/^Name=.*/Name=${station.callsign.replace(/[^A-Z0-9_-]/gi, '').slice(0, 16) || 'YSFReflector'}/" /etc/YSFReflector/YSFReflector.ini
fi
touch /etc/YSFReflector/deny.db
chown -R mmdvm:mmdvm /var/log/YSFReflector /var/log/P25Reflector /var/log/NXDNReflector

cat > /etc/systemd/system/ysfreflector.service << 'EOF'
[Unit]
Description=YSFReflector C4FM Reflector Service (nostar/DVReflectors)
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=mmdvm
Group=mmdvm
WorkingDirectory=/usr/local/bin
ExecStart=/usr/local/bin/YSFReflector /etc/YSFReflector/YSFReflector.ini
ExecStop=/bin/kill -s QUIT $MAINPID
Restart=on-failure
RestartSec=5

[Install]
WantedBy=multi-user.target
EOF

cat > /etc/systemd/system/p25reflector.service << 'EOF'
[Unit]
Description=P25Reflector APCO P25 Reflector Service (nostar/DVReflectors)
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=mmdvm
Group=mmdvm
WorkingDirectory=/usr/local/bin
ExecStart=/usr/local/bin/P25Reflector /etc/P25Reflector/P25Reflector.ini
ExecStop=/bin/kill -s QUIT $MAINPID
Restart=on-failure
RestartSec=5

[Install]
WantedBy=multi-user.target
EOF

cat > /etc/systemd/system/nxdnreflector.service << 'EOF'
[Unit]
Description=NXDNReflector NXDN Reflector Service (nostar/DVReflectors)
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=mmdvm
Group=mmdvm
WorkingDirectory=/usr/local/bin
ExecStart=/usr/local/bin/NXDNReflector /etc/NXDNReflector/NXDNReflector.ini
ExecStop=/bin/kill -s QUIT $MAINPID
Restart=on-failure
RestartSec=5

[Install]
WantedBy=multi-user.target
EOF
`
    : ''
}${
  installQx18b
    ? `
echo "    Installing optional QX-18B USB Speaker-Mic (Python USRP Client)..."
apt-get install -y --no-install-recommends python3-pyaudio alsa-utils
install -d -m 0755 /opt/qx18b-usrp
if [[ ! -f /opt/qx18b-usrp/pyUC.ini ]]; then
cat > /opt/qx18b-usrp/pyUC.ini << 'EOF'
${generateQx18bPyUcIni(station, DEFAULT_QX18B_CONFIG).trimEnd()}
EOF
fi
cat > /opt/qx18b-usrp/qx18b_usrp.py << 'EOF'
${generateQx18bPythonScript(station, DEFAULT_QX18B_CONFIG).trimEnd()}
EOF
chmod 0755 /opt/qx18b-usrp/qx18b_usrp.py
cat > /etc/systemd/system/qx18b-usrp.service << 'EOF'
${generateQx18bSystemdUnit().trimEnd()}
EOF
`
    : ''
}
echo "==> Step 5/7: Writing station, bridge${installAsl3 ? ', & local AllStarLink 3' : ''} configuration files..."
install -d -m 0755 /opt/Analog_Bridge /opt/MMDVM_Bridge /var/lib/dvswitch /var/log/mmdvm

${
  options.backupExistingConfigs
    ? `for cfg in /opt/Analog_Bridge/Analog_Bridge.ini /opt/MMDVM_Bridge/MMDVM_Bridge.ini /opt/MMDVM_Bridge/DVSwitch.ini${installAsl3 ? ' /etc/asterisk/rpt.d/dvswitch-usrp.conf' : ''}; do
  if [[ -f "\${cfg}" ]]; then
    cp -a "\${cfg}" "\${cfg}.bak.\${TIMESTAMP}"
    echo "    Backed up \${cfg} -> \${cfg}.bak.\${TIMESTAMP}"
  fi
done
`
    : ''
}
${
  analogBridgeIni
    ? `cat > /opt/Analog_Bridge/Analog_Bridge.ini << 'EOF'
${analogBridgeIni.trimEnd()}
EOF
`
    : `# No Analog_Bridge profiles configured yet — preserving default /opt/Analog_Bridge/Analog_Bridge.ini
`
}${
  installAnalogReflector
    ? `
install -d -m 0755 /opt/Analog_Reflector /var/log/dvswitch
cat > /opt/Analog_Reflector/Analog_Reflector.json << 'EOF'
${analogReflectorJson.trimEnd()}
EOF
`
    : ''
}
# Multi-instance Analog_Bridge profiles (supports both Local ASL3 and Remote AllStarLink targets)
${multiAnalogBlocks}

cat > /etc/systemd/system/analog_bridge@.service << 'EOF'
${analogBridgeTemplateUnit.trimEnd()}
EOF

cat > /etc/systemd/system/mmdvm_bridge@.service << 'EOF'
${mmdvmBridgeTemplateUnit.trimEnd()}
EOF

cat > /etc/systemd/system/stfu@.service << 'EOF'
${stfuTemplateUnit.trimEnd()}
EOF

cat > /etc/systemd/system/ysfgateway@.service << 'EOF'
${ysfGatewayTemplateUnit.trimEnd()}
EOF

cat > /etc/systemd/system/p25gateway@.service << 'EOF'
${p25GatewayTemplateUnit.trimEnd()}
EOF

cat > /etc/systemd/system/nxdngateway@.service << 'EOF'
${nxdnGatewayTemplateUnit.trimEnd()}
EOF

MD380_BIN="/opt/md380-emu/md380-emu"
if [[ ! -x "\${MD380_BIN}" && -x /usr/bin/md380-emu ]]; then
  MD380_BIN="/usr/bin/md380-emu"
fi
MD380_QEMU=""
HOST_MACH="$(uname -m)"
if [[ "\${HOST_MACH}" != arm* ]]; then
  if [[ -x /opt/md380-emu/qemu-arm-static ]]; then
    MD380_QEMU="/opt/md380-emu/qemu-arm-static "
  elif [[ -x /usr/bin/qemu-arm-static ]]; then
    MD380_QEMU="/usr/bin/qemu-arm-static "
  elif [[ -x /usr/bin/qemu-arm ]]; then
    MD380_QEMU="/usr/bin/qemu-arm "
  fi
fi
cat > /etc/systemd/system/md380-emu@.service << EOF
[Unit]
Description=DVSwitch md380-emu Software Vocoder Multi-Instance (%i)
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
WorkingDirectory=/opt/md380-emu
Environment=MD380_EMU_PORT=2470
EnvironmentFile=-/etc/default/md380-emu-%i
ExecStart=\${MD380_QEMU}\${MD380_BIN} -S \\\${MD380_EMU_PORT}
Restart=on-failure
RestartSec=3

[Install]
WantedBy=multi-user.target
EOF

${multiMd380Blocks ? `# Per-instance md380-emu UDP port files\n${multiMd380Blocks}\n\n` : ''}${multiGatewayBlocks ? `# Per-instance YSFGateway, P25Gateway & NXDNGateway configs\n${multiGatewayBlocks}\n` : ''}# Disable legacy single-instance analog_bridge.service (managed per-profile via analog_bridge@<slug>.service)
systemctl disable --now analog_bridge.service 2>/dev/null || true
systemctl reset-failed analog_bridge.service 2>/dev/null || true
if [[ "${enabledBridges.length}" -gt 0 ]]; then
  systemctl disable --now mmdvm_bridge.service 2>/dev/null || true
fi
if [[ "${enabledMd380Bridges.length}" -gt 0 ]]; then
  systemctl disable --now md380-emu.service 2>/dev/null || true
fi
if [[ "${enabledYsfBridges.length}" -gt 0 ]]; then
  systemctl disable --now ysfgateway.service 2>/dev/null || true
fi
if [[ "${enabledP25Bridges.length}" -gt 0 ]]; then
  systemctl disable --now p25gateway.service 2>/dev/null || true
fi
if [[ "${enabledNxdnBridges.length}" -gt 0 ]]; then
  systemctl disable --now nxdngateway.service 2>/dev/null || true
fi
if [[ "${enabledStfuBridges.length}" -gt 0 ]]; then
  systemctl disable --now stfu.service 2>/dev/null || true
fi

cat > /opt/MMDVM_Bridge/MMDVM_Bridge.ini << 'EOF'
${mmdvmBridgeIni.trimEnd()}
EOF

cat > /opt/MMDVM_Bridge/DVSwitch.ini << 'EOF'
${dvswitchIni.trimEnd()}
EOF

# Dedicated per-mode MMDVM_Bridge (mmdvm_bridge-<slug>.ini + <slug>.ini) profiles
${multiMmdvmBlocks}
${
  installAsl3
    ? `
# Local AllStarLink 3 (Asterisk app_rpt) USRP bridge drop-in configuration
install -d -m 0755 /etc/asterisk/rpt.d
cat > /etc/asterisk/rpt.d/dvswitch-usrp.conf << 'EOF'
${localAslRptConf.trimEnd()}
EOF

if [[ -f /etc/asterisk/rpt.conf ]]; then
  cp -n /etc/asterisk/rpt.conf /etc/asterisk/rpt.conf.dvswitch.bak || true
  NODE_LOOKUP_METHOD="\${NODE_LOOKUP_METHOD:-${aslNodeLookupMethod}}"
  if [[ -t 0 && -z "\${DEBIAN_FRONTEND_NONINTERACTIVE:-}" ]]; then
    read -r -p "Select node_lookup_method for /etc/asterisk/rpt.conf [general] (dns/both/file) [\${NODE_LOOKUP_METHOD}]: " _lookup_choice || true
    _lookup_choice="$(printf '%s' "\${_lookup_choice:-}" | tr '[:upper:]' '[:lower:]' | tr -d '[:space:]')"
    case "\${_lookup_choice}" in
      dns|both|file) NODE_LOOKUP_METHOD="\${_lookup_choice}" ;;
    esac
  fi
  export NODE_LOOKUP_METHOD
  python3 - << 'PYEOF'
import os, pathlib, re
p = pathlib.Path('/etc/asterisk/rpt.conf')
method = os.environ.get('NODE_LOOKUP_METHOD', '${aslNodeLookupMethod}').strip().lower()
if method not in ('dns', 'both', 'file'):
    method = '${aslNodeLookupMethod}'
lines = p.read_text().splitlines()
out, skipping = [], False
in_general, seen_general, replaced_lookup = False, False, False
in_functions, is_primary_functions = False, False
seen_perm_funcs = set()
perm_funcs = [
    ('811', '11', '811 = ilink,11                    ; Disconnect a previously permanently connected link'),
    ('812', '12', '812 = ilink,12                    ; Permanently connect specified link -- monitor only'),
    ('813', '13', '813 = ilink,13                    ; Permanently connect specified link -- transceive'),
    ('815', '15', '815 = ilink,15                    ; Full system status (all nodes)'),
]
def flush_perm_funcs():
    if in_functions and is_primary_functions:
        for code, _num, canonical in perm_funcs:
            if code not in seen_perm_funcs:
                out.append(canonical)
                seen_perm_funcs.add(code)
for line in lines:
    m = re.match(r'^\\s*\\[([^\\]]+)\\]', line)
    if m:
        if in_general and not replaced_lookup:
            out.append(f'node_lookup_method = {method}')
            replaced_lookup = True
        flush_perm_funcs()
        sec = m.group(1).strip()
        in_general = (sec.lower() == 'general')
        if in_general:
            seen_general = True
        in_functions = sec.lower().startswith('functions')
        is_primary_functions = (sec.lower() == 'functions')
        seen_perm_funcs = set()
        skipping = (sec == '1999')
        if skipping:
            continue
    elif re.match(r'^\\s*#(?:try)?include\\b', line, re.I):
        if in_general and not replaced_lookup:
            out.append(f'node_lookup_method = {method}')
            replaced_lookup = True
        flush_perm_funcs()
        in_general = False
        in_functions = False
        is_primary_functions = False
        skipping = False
    if skipping:
        continue
    if in_general and re.match(r'^\\s*;?\\s*node_lookup_method\\s*=', line, re.I):
        if not replaced_lookup:
            out.append(f'node_lookup_method = {method}')
            replaced_lookup = True
        continue
    if in_functions:
        matched_perm = False
        for code, num, _canonical in perm_funcs:
            cm = re.match(rf'^\\s*;\\s*({code}\\s*=\\s*ilink\\s*,\\s*{num}\\b.*)$', line, re.I)
            if cm:
                out.append(cm.group(1))
                seen_perm_funcs.add(code)
                matched_perm = True
                break
            if re.match(rf'^\\s*{code}\\s*=\\s*ilink\\s*,\\s*{num}\\b', line, re.I):
                seen_perm_funcs.add(code)
                out.append(line)
                matched_perm = True
                break
        if matched_perm:
            continue
    out.append(line)
if in_general and not replaced_lookup:
    out.append(f'node_lookup_method = {method}')
flush_perm_funcs()
text = '\\n'.join(out)
if not seen_general:
    text = f'[general]\\nnode_lookup_method = {method}\\n\\n' + text.lstrip('\\n')
text = re.sub(r'\\n{3,}', '\\n\\n', text)
if not re.search(r'^#tryinclude\\s+rpt\\.d/\\*\\.conf', text, re.M):
    text = text.rstrip() + '\\n\\n#tryinclude rpt.d/*.conf\\n'
p.write_text(text)
PYEOF
  echo "    Cleaned default [1999] stanza, set [general] node_lookup_method = \${NODE_LOOKUP_METHOD}, uncommented 811/812/813/815 ilink functions, and ensured #tryinclude rpt.d/*.conf in /etc/asterisk/rpt.conf"
fi

if [[ -f /etc/asterisk/modules.conf ]]; then
  for mod in chan_dahdi.so chan_usrp.so res_usbradio.so chan_simpleusb.so; do
    mod_base="\${mod%.so}"
    if grep -qE "^\\s*;?\\s*(no)?load\\s*=>?\\s*\${mod_base}(\\.so)?\\b" /etc/asterisk/modules.conf; then
      sed -i -E "s/^\\s*;?\\s*(no)?load\\s*=>?\\s*\${mod_base}(\\.so)?.*/load => \${mod}/" /etc/asterisk/modules.conf
    else
      printf '\\nload => %s\\n' "\${mod}" >> /etc/asterisk/modules.conf
    fi
  done
  echo "    Enabled chan_dahdi.so, chan_usrp.so, and chan_simpleusb.so (load =>) in /etc/asterisk/modules.conf"
fi
`
    : ''
}
echo "==> Updating DMR subscriber ID database and YSF/P25/NXDN/BrandMeister host files..."
install -d -m 0755 /var/lib/mmdvm
curl -fsSL "https://radioid.net/static/user.csv" -o /var/lib/dvswitch/subscriber_ids.csv || \\
  echo "[WARN] Could not refresh radioid.net subscriber_ids.csv right now; will retry on next timer run."
curl -fsSL "https://www.pistar.uk/downloads/DMR_Hosts.txt" -o /var/lib/mmdvm/DMR_Hosts.txt || true
curl -fsSL "https://www.pistar.uk/downloads/YSF_Hosts.txt" -o /var/lib/mmdvm/YSFHosts.txt || true
curl -fsSL "https://www.pistar.uk/downloads/P25_Hosts.txt" -o /var/lib/mmdvm/P25Hosts.txt || true
curl -fsSL "https://www.pistar.uk/downloads/NXDN_Hosts.txt" -o /var/lib/mmdvm/NXDNHosts.txt || true

${
  options.installWebGuiService
    ? `echo "==> Step 6/7: Configuring DVSwitch WebGUI systemd service on HTTP ${options.webGuiPort}${webGuiHttpsEnabled ? ` & HTTPS ${webGuiHttpsPort}` : ''}..."
${
  webGuiHttpsEnabled
    ? `if [[ ! -f "${webGuiTlsCertPath}" || ! -f "${webGuiTlsKeyPath}" ]]; then
  echo "    Generating self-signed SAN TLS certificate for HTTPS audio/microphone access..."
  install -d -m 0750 "$(dirname "${webGuiTlsCertPath}")" "$(dirname "${webGuiTlsKeyPath}")"
  HOST_SHORT="$(hostname -s 2>/dev/null || hostname || echo dvswitch)"
  SAN_LIST="DNS:\${HOST_SHORT},DNS:\${HOST_SHORT}.local,DNS:localhost,IP:127.0.0.1"
  for ip in $(hostname -I 2>/dev/null); do
    if [[ "\${ip}" =~ ^[0-9]+\\.[0-9]+\\.[0-9]+\\.[0-9]+$ ]]; then
      SAN_LIST="\${SAN_LIST},IP:\${ip}"
    fi
  done
  openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -sha256 -days 825 -nodes \\
    -keyout "${webGuiTlsKeyPath}" -out "${webGuiTlsCertPath}" \\
    -subj "/CN=\${HOST_SHORT}" -addext "subjectAltName=\${SAN_LIST}" 2>/dev/null || \\
  openssl req -x509 -newkey rsa:2048 -sha256 -days 825 -nodes \\
    -keyout "${webGuiTlsKeyPath}" -out "${webGuiTlsCertPath}" \\
    -subj "/CN=\${HOST_SHORT}"
  chmod 0600 "${webGuiTlsKeyPath}"
  chmod 0644 "${webGuiTlsCertPath}"
fi
`
    : ''
}cat > /etc/systemd/system/dvswitch-webgui.service << 'EOF'
${webGuiUnit.trimEnd()}
EOF
`
    : `echo "==> Step 6/7: Skipping WebGUI systemd unit (disabled in installer profile)."
`
}
${
  options.configureUfwFirewall
    ? `echo "==> Applying UFW firewall rules for configured UDP voice, AllStarLink, & WebGUI ports..."
if command -v ufw >/dev/null 2>&1; then
  for port in ${sortedUdpPorts.join(' ')}; do
    ufw allow "\${port}/udp" comment "DVSwitch bridge UDP" >/dev/null || true
  done
${installAsl3 ? `  ufw allow "${aslIaxPort}/udp" comment "AllStarLink 3 IAX2" >/dev/null || true` : ''}${installAnalogReflector ? `\n  ufw allow "${arWsPort}/tcp" comment "Analog_Reflector WebSocket/hUC" >/dev/null || true\n  ufw allow "${arMobilePort}/udp" comment "Analog_Reflector DVSwitch Mobile" >/dev/null || true` : ''}${installAllmon ? `\n  ufw allow "80/tcp" comment "Allmon3 Web Dashboard" >/dev/null || true` : ''}${options.installWebGuiService ? `\n  ufw allow "${options.webGuiPort}/tcp" comment "DVSwitch WebGUI HTTP" >/dev/null || true` : ''}${options.installWebGuiService && webGuiHttpsEnabled && webGuiHttpsPort !== options.webGuiPort ? `\n  ufw allow "${webGuiHttpsPort}/tcp" comment "DVSwitch WebGUI HTTPS" >/dev/null || true` : ''}
fi
`
    : ''
}
echo "==> Step 7/7: Reloading systemd and enabling DVSwitch${installAsl3 ? ' & AllStarLink 3' : ''} services..."
systemctl daemon-reload

UNITS=(${enabledUnits.map((u) => `"${u}"`).join(' ')}${options.installWebGuiService ? ' "dvswitch-webgui.service"' : ''})
for unit in "\${UNITS[@]}"; do
  if systemctl list-unit-files "\${unit}" >/dev/null 2>&1; then
    systemctl enable --now "\${unit}" || echo "[WARN] Service \${unit} failed to start; inspect with: journalctl -u \${unit} -n 40"
  fi
done
${
  !analogReflectorEnableAtBoot
    ? `
# Analog_Reflector is configured disabled at boot
if systemctl list-unit-files analog_reflector.service >/dev/null 2>&1; then
  systemctl disable --now analog_reflector.service 2>/dev/null || true
  systemctl reset-failed analog_reflector.service 2>/dev/null || true
fi
`
    : ''
}

${
  installAnalogReflector && analogReflectorEnableAtBoot
    ? `sleep 2
if [[ "$(systemctl is-active analog_reflector.service 2>/dev/null || true)" != "active" ]]; then
  echo "[WARN] analog_reflector.service did not stay active; recent log output:"
  tail -n 12 /var/log/dvswitch/Analog_Reflector.log 2>/dev/null || journalctl -u analog_reflector.service -n 12 --no-pager || true
fi
`
    : ''
}
echo ""
echo "=============================================================================="
echo " DVSwitch${installAsl3 ? ' + Local AllStarLink 3' : ''} Debian 13 (Trixie) Installation Complete"
echo "=============================================================================="
echo " Active Services:"
for unit in "\${UNITS[@]}"; do
  UNIT_STATE="$(systemctl is-active "\${unit}" 2>/dev/null || true)"
  printf "   %-28s : %s\\n" "\${unit}" "\${UNIT_STATE:-inactive}"
done
${
  options.installAnalogBridge && enabledBridges.length === 0
    ? `printf "   %-28s : %s\\n" "analog_bridge.service" "standby (add a bridge in WebGUI to start analog_bridge@<profile>)"
`
    : ''
}${
  installAnalogReflector && !analogReflectorEnableAtBoot
    ? `AR_STATE="$(systemctl is-active analog_reflector.service 2>/dev/null || true)"
printf "   %-28s : %s\\n" "analog_reflector.service" "\${AR_STATE:-inactive} (disabled at boot — enable in Analog_Reflector tab)"
`
    : ''
}${
  installAsl3
    ? `echo ""
echo " Local AllStarLink 3 Configuration:"
echo "   Node USRP Drop-in : /etc/asterisk/rpt.d/dvswitch-usrp.conf"
echo "   IAX2 UDP Port     : ${aslIaxPort}"
echo "   First-time setup  : Run 'sudo asl-menu' to enter your AllStarLink node registration & IAX credentials."
`
    : ''
}echo ""
echo " Listening UDP Bridge Sockets:"
ss -ulnp | grep -E ":(${[...sortedUdpPorts, ...(installAsl3 ? [aslIaxPort] : [])].slice(0, 10).join('|')})\\b" || echo "   (Run 'ss -ulnp' once bridges finish initializing)"
${
  options.installWebGuiService
    ? `echo ""\n${
        webGuiHttpsEnabled
          ? `echo " WebGUI Console (HTTPS — Required for Mic/PTT): https://$(hostname -I | awk '{print $1}'):${webGuiHttpsPort}"\n`
          : ''
      }${
        !webGuiHttpsEnabled || webGuiHttpsPort !== options.webGuiPort
          ? `echo " WebGUI Console (HTTP)                        : http://$(hostname -I | awk '{print $1}'):${options.webGuiPort}"`
          : ''
      }`
    : ''
}
`;
}

export function generateAnalogReflectorJson(
  config: AnalogReflectorConfig,
  station?: StationIdentity
): string {
  const payload = {
    nodeName: config.nodeName.trim() || station?.callsign || 'DVSwitch',
    dmrID: config.dmrID.replace(/\D/g, '') || station?.dmrId || '1234567',
    abAddress: config.abAddress.trim() || '127.0.0.1',
    usrpTxPort: String(config.usrpTxPort || '31001').replace(/\D/g, '') || '31001',
    usrpRxPort: String(config.usrpRxPort || '31001').replace(/\D/g, '') || '31001',
    mobilePort: String(config.mobilePort || '52000').replace(/\D/g, '') || '52000',
    wsPort: String(config.wsPort || '8082').replace(/\D/g, '') || '8082',
    keyDir: config.keyDir.trim() || './ssl/',
    siteroot: config.siteroot.trim() || './arRoot',
    logFileName: config.logFileName.trim() || '/var/log/dvswitch/Analog_Reflector.log',
    logLevel: String(config.logLevel ?? '2').replace(/\D/g, '') || '2',
    disallowUnknownClients: Boolean(config.disallowUnknownClients),
    brokerURL: config.brokerURL.trim() || 'mqtt://localhost:1883',
    rightsMask: String(config.rightsMask ?? '4').replace(/\D/g, '') || '4',
    autoMute: Boolean(config.autoMute),
    clientDebugMode: Boolean(config.clientDebugMode),
    clientModes:
      Array.isArray(config.clientModes) && config.clientModes.length > 0
        ? config.clientModes.map((m) => m.trim()).filter(Boolean)
        : ['Intercom', 'DMR', 'STFU', 'DSTAR|D-Star', 'NXDN', 'P25', 'YSF', 'ASL|AllStar'],
    bridges: {
      asl: (config.aslBridges ?? []).map((entry) => ({
        node: String(entry.node ?? '').replace(/\D/g, ''),
        address: entry.address.trim() || '127.0.0.1',
        rxPort: String(entry.rxPort ?? '').replace(/\D/g, '') || '34001',
        txPort: String(entry.txPort ?? '').replace(/\D/g, '') || '32001',
        rights: Number.isFinite(Number(entry.rights)) ? Number(entry.rights) : 3,
        amiUserName: entry.amiUserName.trim() || 'admin',
        amiSecret: entry.amiSecret ?? '',
      })),
      ab: (config.abBridges ?? []).map((entry) => ({
        name: entry.name.trim() || 'DMR',
        address: entry.address.trim() || '127.0.0.1',
        rxPort: String(entry.rxPort ?? '').replace(/\D/g, '') || '51100',
        txPort: String(entry.txPort ?? '').replace(/\D/g, '') || '51103',
        rights: Number.isFinite(Number(entry.rights)) ? Number(entry.rights) : 1,
      })),
    },
  };

  return `${JSON.stringify(payload, null, 2)}\n`;
}

export function parseAnalogReflectorJson(
  rawText: string,
  fallback: AnalogReflectorConfig
): AnalogReflectorConfig | null {
  try {
    const parsed = JSON.parse(rawText) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object') return null;

    const bridgesObj =
      parsed.bridges && typeof parsed.bridges === 'object'
        ? (parsed.bridges as Record<string, unknown>)
        : {};
    const rawAsl = Array.isArray(bridgesObj.asl) ? bridgesObj.asl : null;
    const rawAb = Array.isArray(bridgesObj.ab) ? bridgesObj.ab : null;

    const aslBridges: AnalogReflectorAslBridge[] = rawAsl
      ? rawAsl.map((item, idx) => {
          const rec = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
          return {
            id: `ar-asl-${idx + 1}`,
            node: String(rec.node ?? '').replace(/\D/g, '').slice(0, 7),
            address: String(rec.address ?? '127.0.0.1').trim() || '127.0.0.1',
            rxPort: String(rec.rxPort ?? '34001').replace(/\D/g, '').slice(0, 5) || '34001',
            txPort: String(rec.txPort ?? '32001').replace(/\D/g, '').slice(0, 5) || '32001',
            rights: Number.isFinite(Number(rec.rights)) ? Number(rec.rights) : 3,
            amiUserName: String(rec.amiUserName ?? 'admin').trim(),
            amiSecret: String(rec.amiSecret ?? ''),
          };
        })
      : fallback.aslBridges;

    const abBridges: AnalogReflectorAbBridge[] = rawAb
      ? rawAb.map((item, idx) => {
          const rec = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
          return {
            id: `ar-ab-${idx + 1}`,
            name: String(rec.name ?? `Mode ${idx + 1}`).trim(),
            address: String(rec.address ?? '127.0.0.1').trim() || '127.0.0.1',
            rxPort: String(rec.rxPort ?? '51100').replace(/\D/g, '').slice(0, 5) || '51100',
            txPort: String(rec.txPort ?? '51103').replace(/\D/g, '').slice(0, 5) || '51103',
            rights: Number.isFinite(Number(rec.rights)) ? Number(rec.rights) : 1,
          };
        })
      : fallback.abBridges;

    return {
      nodeName: typeof parsed.nodeName === 'string' ? parsed.nodeName.trim() : fallback.nodeName,
      dmrID: parsed.dmrID !== undefined ? String(parsed.dmrID).replace(/\D/g, '') : fallback.dmrID,
      abAddress: typeof parsed.abAddress === 'string' ? parsed.abAddress.trim() : fallback.abAddress,
      usrpTxPort:
        parsed.usrpTxPort !== undefined
          ? String(parsed.usrpTxPort).replace(/\D/g, '')
          : fallback.usrpTxPort,
      usrpRxPort:
        parsed.usrpRxPort !== undefined
          ? String(parsed.usrpRxPort).replace(/\D/g, '')
          : fallback.usrpRxPort,
      mobilePort:
        parsed.mobilePort !== undefined
          ? String(parsed.mobilePort).replace(/\D/g, '')
          : fallback.mobilePort,
      wsPort:
        parsed.wsPort !== undefined ? String(parsed.wsPort).replace(/\D/g, '') : fallback.wsPort,
      keyDir: typeof parsed.keyDir === 'string' ? parsed.keyDir.trim() : fallback.keyDir,
      siteroot: typeof parsed.siteroot === 'string' ? parsed.siteroot.trim() : fallback.siteroot,
      logFileName:
        typeof parsed.logFileName === 'string' ? parsed.logFileName.trim() : fallback.logFileName,
      logLevel:
        parsed.logLevel !== undefined ? String(parsed.logLevel).replace(/\D/g, '') : fallback.logLevel,
      disallowUnknownClients:
        typeof parsed.disallowUnknownClients === 'boolean'
          ? parsed.disallowUnknownClients
          : fallback.disallowUnknownClients,
      brokerURL: typeof parsed.brokerURL === 'string' ? parsed.brokerURL.trim() : fallback.brokerURL,
      rightsMask:
        parsed.rightsMask !== undefined
          ? String(parsed.rightsMask).replace(/\D/g, '')
          : fallback.rightsMask,
      autoMute: typeof parsed.autoMute === 'boolean' ? parsed.autoMute : fallback.autoMute,
      clientDebugMode:
        typeof parsed.clientDebugMode === 'boolean'
          ? parsed.clientDebugMode
          : fallback.clientDebugMode,
      clientModes: Array.isArray(parsed.clientModes)
        ? parsed.clientModes.map((m) => String(m).trim()).filter(Boolean)
        : fallback.clientModes,
      aslBridges,
      abBridges,
    };
  } catch {
    return null;
  }
}

function sanitizeIniLine(value: string, fallback = ''): string {
  const cleaned = String(value ?? '').replace(/[\r\n]+/g, ' ').trim();
  return cleaned || fallback;
}

function parseIniSections(raw: string): Record<string, Record<string, string>> {
  const sections: Record<string, Record<string, string>> = {};
  let current = 'General';
  sections[current] = {};
  for (const rawLine of raw.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#') || line.startsWith(';')) continue;
    const secMatch = line.match(/^\[([^\]]+)\]$/);
    if (secMatch) {
      current = secMatch[1].trim();
      if (!sections[current]) sections[current] = {};
      continue;
    }
    const eqIdx = line.indexOf('=');
    if (eqIdx > 0) {
      const key = line.slice(0, eqIdx).trim();
      const val = line.slice(eqIdx + 1).trim();
      sections[current][key] = val;
    }
  }
  return sections;
}

export function generateP25ReflectorIni(config: P25ReflectorConfig): string {
  const port = Math.max(1, Math.min(65535, Math.round(Number(config.port) || 41000)));
  const idLookupTime = Math.max(1, Math.min(168, Math.round(Number(config.idLookupTime) || 24)));
  const displayLevel = Math.max(0, Math.min(6, Math.round(Number(config.displayLevel) || 0)));
  const fileLevel = Math.max(0, Math.min(6, Math.round(Number(config.fileLevel) || 1)));
  const idLookupName = sanitizeIniLine(config.idLookupName, '/var/lib/mmdvm/DMRIds.dat');
  const filePath = sanitizeIniLine(config.filePath, '/var/log/mmdvm');
  const fileRoot = sanitizeIniLine(config.fileRoot, 'P25Reflector');

  return `# /opt/P25Reflector/P25Reflector.ini
# Generated by DVSwitch WebGUI

[General]
Daemon=${config.daemon ? 1 : 0}

[Id Lookup]
Name=${idLookupName}
Time=${idLookupTime}

[Log]
# Logging levels, 0=No logging, 1=Debug, 2=Message, 3=Info, 4=Warning, 5=Error, 6=Fatal
DisplayLevel=${displayLevel}
FileLevel=${fileLevel}
FilePath=${filePath}
FileRoot=${fileRoot}

[Network]
Port=${port}
Debug=${config.debug ? 1 : 0}
`;
}

export function parseP25ReflectorIni(
  raw: string,
  fallback: P25ReflectorConfig
): P25ReflectorConfig | null {
  try {
    const sections = parseIniSections(raw);
    const general = sections['General'] ?? {};
    const lookup = sections['Id Lookup'] ?? {};
    const log = sections['Log'] ?? {};
    const network = sections['Network'] ?? {};

    const parseIntOr = (val: string | undefined, fb: number, min: number, max: number) => {
      if (val === undefined) return fb;
      const n = Number(val);
      return Number.isFinite(n) ? Math.max(min, Math.min(max, Math.round(n))) : fb;
    };

    return {
      enableAtBoot: fallback.enableAtBoot,
      daemon: general.Daemon !== undefined ? general.Daemon === '1' : fallback.daemon,
      localHostNumber: fallback.localHostNumber || '10100',
      port: parseIntOr(network.Port, fallback.port, 1, 65535),
      idLookupName: sanitizeIniLine(lookup.Name ?? '', fallback.idLookupName),
      idLookupTime: parseIntOr(lookup.Time, fallback.idLookupTime, 1, 168),
      displayLevel: parseIntOr(log.DisplayLevel, fallback.displayLevel, 0, 6),
      fileLevel: parseIntOr(log.FileLevel, fallback.fileLevel, 0, 6),
      filePath: sanitizeIniLine(log.FilePath ?? '', fallback.filePath),
      fileRoot: sanitizeIniLine(log.FileRoot ?? '', fallback.fileRoot),
      debug: network.Debug !== undefined ? network.Debug === '1' : fallback.debug,
    };
  } catch {
    return null;
  }
}

export function getLocalP25HostNumber(config?: P25ReflectorConfig | null): string {
  const digits = (config?.localHostNumber ?? '').replace(/[^0-9]/g, '').slice(0, 8);
  return digits || '10100';
}

export function generatePrivateP25HostsLine(config: P25ReflectorConfig): string {
  const hostNum = getLocalP25HostNumber(config);
  const port = Math.max(1, Math.min(65535, Math.round(Number(config.port) || 41000)));
  return `${hostNum}\t127.0.0.1\t${port}`;
}

export function generateYsfReflectorIni(config: YsfReflectorConfig): string {
  const port = Math.max(1, Math.min(65535, Math.round(Number(config.port) || 42000)));
  const displayLevel = Math.max(0, Math.min(6, Math.round(Number(config.displayLevel) || 0)));
  const fileLevel = Math.max(0, Math.min(6, Math.round(Number(config.fileLevel) || 1)));
  const blockListTime = Math.max(1, Math.min(1440, Math.round(Number(config.blockListTime) || 5)));
  const name = sanitizeIniLine(config.name, 'YSF-REFLECTOR').slice(0, 16);
  const description = sanitizeIniLine(config.description, 'DVSwitch YSF').slice(0, 14);
  const filePath = sanitizeIniLine(config.filePath, '/var/log/YSFReflector');
  const fileRoot = sanitizeIniLine(config.fileRoot, 'YSFReflector');
  const blockListFile = sanitizeIniLine(config.blockListFile, '/etc/YSFReflector/deny.db');

  return `# /etc/YSFReflector/YSFReflector.ini
# Generated by DVSwitch WebGUI (nostar/DVReflectors)

[General]
Daemon=${config.daemon ? 1 : 0}

[Info]
# Maximum length of Name is 16 characters
Name=${name}
# Maximum length of Description is 14 characters
Description=${description}

[Log]
# Logging levels, 0=No logging, 1=Debug, 2=Message, 3=Info, 4=Warning, 5=Error, 6=Fatal
DisplayLevel=${displayLevel}
FileLevel=${fileLevel}
FilePath=${filePath}
FileRoot=${fileRoot}

[Network]
Port=${port}
Debug=${config.debug ? 1 : 0}

[Block List]
File=${blockListFile}
Time=${blockListTime}
`;
}

export function parseYsfReflectorIni(
  raw: string,
  fallback: YsfReflectorConfig
): YsfReflectorConfig | null {
  try {
    const sections = parseIniSections(raw);
    const general = sections['General'] ?? {};
    const info = sections['Info'] ?? {};
    const log = sections['Log'] ?? {};
    const network = sections['Network'] ?? {};
    const blockList = sections['Block List'] ?? {};

    const parseIntOr = (val: string | undefined, fb: number, min: number, max: number) => {
      if (val === undefined) return fb;
      const n = Number(val);
      return Number.isFinite(n) ? Math.max(min, Math.min(max, Math.round(n))) : fb;
    };

    return {
      enableAtBoot: fallback.enableAtBoot,
      daemon: general.Daemon !== undefined ? general.Daemon === '1' : fallback.daemon,
      name: sanitizeIniLine(info.Name ?? '', fallback.name).slice(0, 16),
      description: sanitizeIniLine(info.Description ?? '', fallback.description).slice(0, 14),
      port: parseIntOr(network.Port, fallback.port, 1, 65535),
      displayLevel: parseIntOr(log.DisplayLevel, fallback.displayLevel, 0, 6),
      fileLevel: parseIntOr(log.FileLevel, fallback.fileLevel, 0, 6),
      filePath: sanitizeIniLine(log.FilePath ?? '', fallback.filePath),
      fileRoot: sanitizeIniLine(log.FileRoot ?? '', fallback.fileRoot),
      debug: network.Debug !== undefined ? network.Debug === '1' : fallback.debug,
      blockListFile: sanitizeIniLine(blockList.File ?? '', fallback.blockListFile),
      blockListTime: parseIntOr(blockList.Time, fallback.blockListTime, 1, 1440),
    };
  } catch {
    return null;
  }
}

// ============================================================================
// Unified Multi-Reflector (nostar/DVReflectors: YSF, P25, NXDN) Generators
// ============================================================================

export const REFLECTOR_DEFAULT_PORTS: Record<ReflectorType, number> = {
  YSF: 42000,
  P25: 41000,
  NXDN: 41400,
};

export function getReflectorBinaryName(
  type: ReflectorType
): 'YSFReflector' | 'P25Reflector' | 'NXDNReflector' {
  if (type === 'YSF') return 'YSFReflector';
  if (type === 'P25') return 'P25Reflector';
  return 'NXDNReflector';
}

export function sanitizeReflectorSlug(raw: string, type: ReflectorType): string {
  const cleaned = String(raw || '')
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/-{2,}/g, '-')
    .slice(0, 28);
  return cleaned || `${type.toLowerCase()}-reflector`;
}

export function getReflectorServiceUnit(
  ref: Pick<ReflectorInstance, 'slug' | 'type'>
): string {
  const safeSlug = sanitizeReflectorSlug(ref.slug, ref.type);
  if (ref.type === 'YSF' && safeSlug === 'ysf-primary') return 'ysfreflector.service';
  if (ref.type === 'P25' && safeSlug === 'p25-primary') return 'p25reflector.service';
  if (ref.type === 'NXDN' && safeSlug === 'nxdn-primary') return 'nxdnreflector.service';
  const prefix = `${ref.type.toLowerCase()}reflector`;
  const suffix = safeSlug.startsWith(`${ref.type.toLowerCase()}-`)
    ? safeSlug.slice(ref.type.length + 1)
    : safeSlug;
  return `${prefix}-${suffix || 'main'}.service`;
}

export function getReflectorConfigDir(type: ReflectorType): string {
  return `/etc/${getReflectorBinaryName(type)}`;
}

export function getReflectorConfigPath(
  ref: Pick<ReflectorInstance, 'slug' | 'type'>
): string {
  const bin = getReflectorBinaryName(ref.type);
  const safeSlug = sanitizeReflectorSlug(ref.slug, ref.type);
  if (
    (ref.type === 'YSF' && safeSlug === 'ysf-primary') ||
    (ref.type === 'P25' && safeSlug === 'p25-primary') ||
    (ref.type === 'NXDN' && safeSlug === 'nxdn-primary')
  ) {
    return `/etc/${bin}/${bin}.ini`;
  }
  return `/etc/${bin}/${safeSlug}.ini`;
}

export function getReflectorLogDir(type: ReflectorType): string {
  return `/var/log/${getReflectorBinaryName(type)}`;
}

export function buildReflectorLogFileRoot(
  type: ReflectorType,
  label?: string
): string {
  const bin = getReflectorBinaryName(type);
  const compact = String(label || '')
    .replace(/\s+/g, '')
    .replace(/[^A-Za-z0-9_-]/g, '')
    .slice(0, 32);
  if (!compact || compact.toLowerCase() === bin.toLowerCase()) {
    return bin;
  }
  return `${bin}-${compact}`.slice(0, 48);
}

export function generateNxdnReflectorIni(ref: ReflectorInstance): string {
  const port = Math.max(1, Math.min(65535, Math.round(Number(ref.port) || 41400)));
  const rawTg = String(ref.nxdnTg ?? '65000').replace(/[^0-9]/g, '').slice(0, 5);
  const parsedTg = rawTg === '' ? 65000 : Math.min(65535, Number(rawTg));
  const tg = String(Number.isFinite(parsedTg) ? parsedTg : 65000);
  const idLookupTime = Math.max(1, Math.min(168, Math.round(Number(ref.idLookupTime) || 24)));
  const displayLevel = Math.max(0, Math.min(6, Math.round(Number(ref.displayLevel) || 0)));
  const fileLevel = Math.max(0, Math.min(6, Math.round(Number(ref.fileLevel) || 1)));
  const idLookupName = sanitizeIniLine(ref.idLookupName || '/var/lib/mmdvm/NXDN.csv', '/var/lib/mmdvm/NXDN.csv');
  const filePath = sanitizeIniLine(ref.filePath || '/var/log/NXDNReflector', '/var/log/NXDNReflector');
  const fileRoot = sanitizeIniLine(ref.fileRoot || 'NXDNReflector', 'NXDNReflector');
  const cfgPath = getReflectorConfigPath(ref);

  return `# ${cfgPath}
# Generated by DVSwitch WebGUI (nostar/DVReflectors)

[General]
Daemon=${ref.daemon ? 1 : 0}
TG=${tg}

[Id Lookup]
Name=${idLookupName}
Time=${idLookupTime}

[Log]
# Logging levels, 0=No logging, 1=Debug, 2=Message, 3=Info, 4=Warning, 5=Error, 6=Fatal
DisplayLevel=${displayLevel}
FileLevel=${fileLevel}
FilePath=${filePath}
FileRoot=${fileRoot}
FileRotate=1

[Network]
Port=${port}
Debug=${ref.debug ? 1 : 0}
`;
}

export function generateReflectorIni(ref: ReflectorInstance): string {
  if (ref.type === 'YSF') {
    const ini = generateYsfReflectorIni({
      enableAtBoot: ref.enableAtBoot,
      daemon: ref.daemon,
      name: ref.ysfName || ref.label || 'YSF-REFLECTOR',
      description: ref.ysfDescription || 'DVSwitch YSF',
      port: ref.port,
      displayLevel: ref.displayLevel,
      fileLevel: ref.fileLevel,
      filePath: ref.filePath || '/var/log/YSFReflector',
      fileRoot: ref.fileRoot || 'YSFReflector',
      debug: ref.debug,
      blockListFile: ref.blockListFile || `/etc/YSFReflector/${sanitizeReflectorSlug(ref.slug, 'YSF')}-deny.db`,
      blockListTime: ref.blockListTime ?? 5,
    });
    return ini.replace('# /etc/YSFReflector/YSFReflector.ini', `# ${getReflectorConfigPath(ref)}`);
  }
  if (ref.type === 'P25') {
    const ini = generateP25ReflectorIni({
      enableAtBoot: ref.enableAtBoot,
      daemon: ref.daemon,
      localHostNumber: ref.localHostNumber || '10100',
      port: ref.port,
      idLookupName: ref.idLookupName || '/var/lib/mmdvm/DMRIds.dat',
      idLookupTime: ref.idLookupTime ?? 24,
      displayLevel: ref.displayLevel,
      fileLevel: ref.fileLevel,
      filePath: ref.filePath || '/var/log/P25Reflector',
      fileRoot: ref.fileRoot || 'P25Reflector',
      debug: ref.debug,
    });
    return ini.replace('# /opt/P25Reflector/P25Reflector.ini', `# ${getReflectorConfigPath(ref)}`);
  }
  return generateNxdnReflectorIni(ref);
}

export function generatePrivateNxdnHostsLine(ref: ReflectorInstance): string {
  const rawTg = String(ref.nxdnTg ?? '65000').replace(/[^0-9]/g, '').slice(0, 5);
  const parsedTg = rawTg === '' ? 65000 : Math.min(65535, Number(rawTg));
  const tg = String(Number.isFinite(parsedTg) ? parsedTg : 65000);
  const port = Math.max(1, Math.min(65535, Math.round(Number(ref.port) || 41400)));
  return `${tg}\t127.0.0.1\t${port}`;
}

export function generateReflectorSystemdUnit(
  ref: ReflectorInstance,
  binaryPathOverride?: string
): string {
  const binName = getReflectorBinaryName(ref.type);
  const binPath = binaryPathOverride || `/usr/local/bin/${binName}`;
  const cfgPath = getReflectorConfigPath(ref);
  const safeDesc = sanitizeIniLine(`${binName} — ${ref.label} (nostar/DVReflectors)`, `${binName} (nostar/DVReflectors)`);
  const serviceTypeLine = ref.daemon
    ? 'Type=forking\nGuessMainPID=yes'
    : 'Type=simple';
  return `[Unit]
Description=${safeDesc}
After=network-online.target
Wants=network-online.target

[Service]
${serviceTypeLine}
ExecStart=${binPath} ${cfgPath}
ExecStop=/bin/kill -s QUIT $MAINPID
Restart=on-failure
RestartSec=5

[Install]
WantedBy=multi-user.target
`;
}

export function createDefaultReflectorInstance(
  type: ReflectorType,
  overrides: Partial<ReflectorInstance> = {}
): ReflectorInstance {
  const bin = getReflectorBinaryName(type);
  const baseSlug = overrides.slug
    ? sanitizeReflectorSlug(overrides.slug, type)
    : `${type.toLowerCase()}-primary`;
  const isPrimary = baseSlug === `${type.toLowerCase()}-primary`;
  const defaultFileRoot = (resolvedLabel: string) =>
    overrides.label && !/\(Primary\)$/i.test(resolvedLabel.trim())
      ? buildReflectorLogFileRoot(type, resolvedLabel)
      : isPrimary
      ? bin
      : buildReflectorLogFileRoot(type, resolvedLabel);
  if (type === 'YSF') {
    const label = overrides.label || (isPrimary ? 'YSFReflector (Primary)' : `YSF ${baseSlug}`);
    return {
      id: overrides.id || baseSlug,
      slug: baseSlug,
      type: 'YSF',
      label,
      enableAtBoot: overrides.enableAtBoot ?? false,
      daemon: overrides.daemon ?? false,
      port: overrides.port ?? REFLECTOR_DEFAULT_PORTS.YSF,
      ysfName: overrides.ysfName ?? 'US-DVSWITCH',
      ysfDescription: overrides.ysfDescription ?? 'DVSwitch YSF',
      blockListFile:
        overrides.blockListFile ??
        (isPrimary ? '/etc/YSFReflector/deny.db' : `/etc/YSFReflector/${baseSlug}-deny.db`),
      blockListTime: overrides.blockListTime ?? 5,
      displayLevel: overrides.displayLevel ?? 1,
      fileLevel: overrides.fileLevel ?? 1,
      filePath: overrides.filePath ?? `/var/log/${bin}`,
      fileRoot: overrides.fileRoot ?? defaultFileRoot(label),
      debug: overrides.debug ?? false,
    };
  }
  if (type === 'P25') {
    const label = overrides.label || (isPrimary ? 'P25Reflector (Primary)' : `P25 ${baseSlug}`);
    return {
      id: overrides.id || baseSlug,
      slug: baseSlug,
      type: 'P25',
      label,
      enableAtBoot: overrides.enableAtBoot ?? false,
      daemon: overrides.daemon ?? false,
      port: overrides.port ?? REFLECTOR_DEFAULT_PORTS.P25,
      localHostNumber: overrides.localHostNumber ?? '10100',
      idLookupName: overrides.idLookupName ?? '/var/lib/mmdvm/DMRIds.dat',
      idLookupTime: overrides.idLookupTime ?? 24,
      displayLevel: overrides.displayLevel ?? 0,
      fileLevel: overrides.fileLevel ?? 1,
      filePath: overrides.filePath ?? `/var/log/${bin}`,
      fileRoot: overrides.fileRoot ?? defaultFileRoot(label),
      debug: overrides.debug ?? false,
    };
  }
  const label = overrides.label || (isPrimary ? 'NXDNReflector (Primary)' : `NXDN ${baseSlug}`);
  return {
    id: overrides.id || baseSlug,
    slug: baseSlug,
    type: 'NXDN',
    label,
    enableAtBoot: overrides.enableAtBoot ?? false,
    daemon: overrides.daemon ?? false,
    port: overrides.port ?? REFLECTOR_DEFAULT_PORTS.NXDN,
    nxdnTg: overrides.nxdnTg ?? '65000',
    idLookupName: overrides.idLookupName ?? '/var/lib/mmdvm/NXDN.csv',
    idLookupTime: overrides.idLookupTime ?? 24,
    displayLevel: overrides.displayLevel ?? 0,
    fileLevel: overrides.fileLevel ?? 1,
    filePath: overrides.filePath ?? `/var/log/${bin}`,
    fileRoot: overrides.fileRoot ?? defaultFileRoot(label),
    debug: overrides.debug ?? false,
  };
}

export function buildAllmon3Url(
  config?: Partial<Allmon3Config> | null,
  hostLocalIp?: string,
  fallbackHostname?: string
): string {
  const protocol: 'http' | 'https' = config?.webProtocol === 'https' ? 'https' : 'http';
  const rawHost =
    (config?.webHost ?? '').trim() ||
    (hostLocalIp && hostLocalIp !== '127.0.0.1' ? hostLocalIp.trim() : '') ||
    (fallbackHostname ?? '').trim() ||
    hostLocalIp?.trim() ||
    '127.0.0.1';
  const safeHost = rawHost.replace(/[^a-zA-Z0-9.-]/g, '') || '127.0.0.1';
  const defaultPort = protocol === 'https' ? 443 : 80;
  const parsedPort = Number(config?.webPort);
  const port =
    Number.isInteger(parsedPort) && parsedPort >= 1 && parsedPort <= 65535
      ? parsedPort
      : defaultPort;
  const portSuffix = port === defaultPort ? '' : `:${port}`;
  const rawPath = (config?.webPath ?? '/allmon3/').replace(/[\r\n\s]+/g, '').trim() || '/allmon3/';
  const safePath = rawPath.startsWith('/') ? rawPath : `/${rawPath}`;
  return `${protocol}://${safeHost}${portSuffix}${safePath}`;
}

export function generateAllmon3Ini(config: Allmon3Config): string {
  const lines: string[] = [
    '; /etc/allmon3/allmon3.ini',
    '; Generated by DVSwitch WebGUI',
    '; Restart allmon3.service after changes: sudo systemctl restart allmon3',
    '',
  ];

  const nodes = config.nodes.length > 0 ? config.nodes : [];
  for (const node of nodes) {
    const nodeNum = sanitizeIniLine(node.nodeNumber, '').replace(/[^0-9]/g, '');
    if (!nodeNum) continue;
    const host = sanitizeIniLine(node.host, '127.0.0.1').replace(/[^a-zA-Z0-9.-]/g, '') || '127.0.0.1';
    const port = Math.max(1, Math.min(65535, Math.round(Number(node.port) || 5038)));
    const user = sanitizeIniLine(node.user, 'admin');
    const pass = sanitizeIniLine(node.pass, 'llcgi');
    const poll = Number.isFinite(Number(node.pollInterval))
      ? Math.max(0.25, Math.min(60, Number(node.pollInterval)))
      : 1;
    const retry = Math.max(1, Math.min(300, Math.round(Number(node.retryInterval) || 15)));
    const multinodes = sanitizeIniLine(node.multinodes, '').replace(/[^0-9,\s]/g, '').trim();
    const voters = sanitizeIniLine(node.voters, '').replace(/[^0-9,\s]/g, '').trim();

    lines.push(`[${nodeNum}]`);
    lines.push(`host = ${host}`);
    lines.push(`port = ${port}`);
    lines.push(`user = ${user}`);
    lines.push(`pass = ${pass}`);
    lines.push(`pollinterval = ${poll}`);
    lines.push(`retryinterval = ${retry}`);
    if (multinodes) lines.push(`multinodes = ${multinodes}`);
    if (voters) lines.push(`voters = ${voters}`);
    lines.push('');
  }

  return `${lines.join('\n').trimEnd()}\n`;
}

export const DEFAULT_ALLMON3_SYSCMDS: Allmon3SysCmd[] = [
  { id: 'syscmd-time', label: 'Say Time (*81)', command: 'rpt fun @ *81' },
  { id: 'syscmd-status', label: 'Node Status (*70)', command: 'rpt fun @ *70' },
  { id: 'syscmd-disc', label: 'Disconnect All (*76)', command: 'rpt fun @ *76' },
];

function sanitizeIniKey(raw: string, fallback = ''): string {
  return (raw || fallback)
    .replace(/[\r\n\x00-\x1f\x7f=[\]]/g, '')
    .trim()
    .slice(0, 80);
}

function sanitizeIniSectionName(raw: string, fallback = 'Section'): string {
  const cleaned = (raw || '')
    .replace(/[\r\n\x00-\x1f\x7f[\]]/g, '')
    .trim()
    .slice(0, 64);
  return cleaned || fallback;
}

export function generateAllmon3WebIniStructured(config: Allmon3Config): string {
  const headerTitle = sanitizeIniLine(config.headerTitle, 'AllStarLink 3 — Allmon3 Dashboard');
  const footerText = sanitizeIniLine(config.footerText, 'Managed by DVSwitch Console');
  const logoImg = sanitizeIniLine(config.logoImg ?? '', '');
  const wsBindAddr = sanitizeIniLine(config.wsBindAddr ?? '', '').replace(/[^a-zA-Z0-9.:-]/g, '');

  const lines: string[] = [
    '; /etc/allmon3/web.ini',
    '; Generated by DVSwitch WebGUI',
    '',
    '[web]',
    `CONFIG_HEADER_TITLE = ${headerTitle}`,
    `CONFIG_FOOTER = ${footerText}`,
  ];
  if (logoImg) lines.push(`CONFIG_LOGO_IMG = ${logoImg}`);
  if (wsBindAddr) lines.push(`WS_BIND_ADDR = ${wsBindAddr}`);
  lines.push('');

  const syscmds = (config.syscmds ?? [])
    .map((cmd) => ({
      label: sanitizeIniKey(cmd.label),
      command: sanitizeIniLine(cmd.command, ''),
    }))
    .filter((cmd) => cmd.label && cmd.command);

  if (syscmds.length > 0) {
    lines.push('[syscmds]');
    for (const cmd of syscmds) {
      lines.push(`${cmd.label} = ${cmd.command}`);
    }
    lines.push('');
  }

  const overrides = config.nodes
    .map((n) => ({
      nodeNumber: sanitizeIniLine(n.nodeNumber, '').replace(/[^0-9]/g, ''),
      label: sanitizeIniLine(n.overrideLabel, ''),
    }))
    .filter((o) => o.nodeNumber && o.label);

  if (overrides.length > 0) {
    lines.push('[node-overrides]');
    for (const o of overrides) {
      lines.push(`${o.nodeNumber} = ${o.label}`);
    }
    lines.push('');
  }

  const voterTitles = (config.voterTitles ?? [])
    .map((vt) => ({
      nodeNumber: sanitizeIniLine(vt.nodeNumber, '').replace(/[^0-9]/g, ''),
      title: sanitizeIniLine(vt.title, ''),
    }))
    .filter((vt) => vt.nodeNumber && vt.title);

  lines.push(';; This section must exist even if it\'s empty');
  lines.push('[voter-titles]');
  if (voterTitles.length > 0) {
    for (const vt of voterTitles) {
      lines.push(`${vt.nodeNumber} = ${vt.title}`);
    }
  } else {
    lines.push(';1999 = Voter #1999');
  }
  lines.push('');

  return `${lines.join('\n').trimEnd()}\n`;
}

export function generateAllmon3WebIni(config: Allmon3Config): string {
  if (config.webUseRaw && typeof config.webCustomRaw === 'string' && config.webCustomRaw.trim()) {
    const cleaned = config.webCustomRaw.replace(/\x00/g, '').replace(/\r\n/g, '\n');
    return `${cleaned.trimEnd()}\n`;
  }
  return generateAllmon3WebIniStructured(config);
}

export function buildAutoAllmon3MenuSections(
  nodes: Allmon3NodeEntry[],
  station?: StationIdentity,
  webGuiUrl?: string
): Allmon3MenuSection[] {
  const validNodes = nodes
    .map((n) => ({
      nodeNumber: n.nodeNumber.replace(/[^0-9]/g, '').trim(),
      label: n.overrideLabel.trim(),
    }))
    .filter((n) => n.nodeNumber);

  const sections: Allmon3MenuSection[] = [];

  if (validNodes.length === 1) {
    const single = validNodes[0];
    sections.push({
      id: `menu-single-${single.nodeNumber}`,
      name: single.nodeNumber,
      type: 'single',
      heading: '',
      items: [
        {
          id: `menu-item-${single.nodeNumber}`,
          label: single.nodeNumber,
          target: single.nodeNumber,
        },
      ],
    });
  } else if (validNodes.length > 1) {
    const groupTitle = station?.callsign?.trim()
      ? `${station.callsign.trim().toUpperCase()} Nodes`
      : 'Local Nodes';
    sections.push({
      id: 'menu-local-nodes',
      name: 'Local-Nodes',
      type: 'menu',
      heading: groupTitle,
      items: validNodes.map((n, idx) => ({
        id: `menu-node-item-${idx + 1}`,
        label: n.nodeNumber,
        target: n.label || `ASL3 Node ${n.nodeNumber}`,
      })),
    });
  }

  const linkItems: Allmon3MenuItem[] = [
    {
      id: 'menu-link-asl',
      label: 'AllStarLink Portal',
      target: 'https://www.allstarlink.org',
    },
    {
      id: 'menu-link-stats',
      label: 'AllStarLink Stats',
      target: 'https://stats.allstarlink.org',
    },
  ];
  if (webGuiUrl && /^https?:\/\//i.test(webGuiUrl)) {
    linkItems.unshift({
      id: 'menu-link-dvswitch',
      label: 'DVSwitch Console',
      target: webGuiUrl,
    });
  }

  sections.push({
    id: 'menu-links',
    name: 'Links',
    type: 'menu',
    heading: 'Useful Links',
    items: linkItems,
  });

  return sections;
}

export function generateAllmon3MenuIni(config: Allmon3Config): string {
  const lines: string[] = [
    '; /etc/allmon3/menu.ini',
    '; Generated by DVSwitch WebGUI',
    '; Controls navigation menu sections and links in the Allmon3 dashboard.',
    '; Restart allmon3.service after changes: sudo systemctl restart allmon3',
    '',
  ];

  const sections = config.menuSections ?? [];
  if (sections.length === 0) {
    lines.push('; No custom menu sections configured. Allmon3 will list nodes from allmon3.ini.');
    return `${lines.join('\n')}\n`;
  }

  for (let i = 0; i < sections.length; i++) {
    const sec = sections[i];
    const sectionName = sanitizeIniSectionName(sec.name, `Menu-${i + 1}`);
    const type: 'single' | 'menu' = sec.type === 'single' ? 'single' : 'menu';
    const heading = sanitizeIniLine(sec.heading, '');

    lines.push(`[${sectionName}]`);
    lines.push(`type = ${type}`);
    if (type === 'menu' && heading) {
      lines.push(`heading = ${heading}`);
    }
    for (const item of sec.items ?? []) {
      const k = sanitizeIniKey(item.label);
      const v = sanitizeIniLine(item.target, '');
      if (k && v) {
        lines.push(`${k} = ${v}`);
      }
    }
    lines.push('');
  }

  return `${lines.join('\n').trimEnd()}\n`;
}

export function parseAllmon3MenuIni(raw: string, current: Allmon3Config): Allmon3Config {
  try {
    const sections = parseIniSections(raw);
    const parsedSections: Allmon3MenuSection[] = [];
    let sIdx = 1;
    for (const [sectionName, kv] of Object.entries(sections)) {
      if (Object.keys(kv).length === 0) continue;
      const cleanName = sanitizeIniSectionName(sectionName, `Menu-${sIdx}`);
      const rawType = (kv.type ?? kv.Type ?? '').trim().toLowerCase();
      const type: 'single' | 'menu' = rawType === 'single' ? 'single' : 'menu';
      const heading = sanitizeIniLine(kv.heading ?? kv.Heading ?? '', '');
      const items: Allmon3MenuItem[] = [];
      let iIdx = 1;
      for (const [k, v] of Object.entries(kv)) {
        const lower = k.trim().toLowerCase();
        if (lower === 'type' || lower === 'heading') continue;
        const cleanKey = sanitizeIniKey(k);
        const cleanVal = sanitizeIniLine(v, '');
        if (cleanKey && cleanVal) {
          items.push({
            id: `menu-item-${sIdx}-${iIdx++}`,
            label: cleanKey,
            target: cleanVal,
          });
        }
      }
      parsedSections.push({
        id: `menu-sec-${sIdx++}`,
        name: cleanName,
        type,
        heading,
        items,
      });
    }
    return {
      ...current,
      menuEnabled: parsedSections.length > 0 ? true : current.menuEnabled,
      menuSections: parsedSections.length > 0 ? parsedSections : current.menuSections,
    };
  } catch {
    return current;
  }
}

export function parseAllmon3Ini(
  raw: string,
  fallback: Allmon3Config
): Allmon3Config | null {
  try {
    const sections = parseIniSections(raw);
    const parsedNodes: Allmon3NodeEntry[] = [];
    let idx = 1;
    for (const [sectionName, kv] of Object.entries(sections)) {
      const cleanNodeNum = sectionName.replace(/[^0-9]/g, '');
      if (!cleanNodeNum) continue;
      const existing = fallback.nodes.find((n) => n.nodeNumber === cleanNodeNum);
      const parsedPort = Number(kv.port ?? kv.Port);
      const parsedPoll = Number(kv.pollinterval ?? kv.pollInterval);
      const parsedRetry = Number(kv.retryinterval ?? kv.retryInterval);
      parsedNodes.push({
        id: existing?.id ?? `allmon-node-${idx++}`,
        nodeNumber: cleanNodeNum,
        host: sanitizeIniLine(kv.host ?? kv.Host ?? '', existing?.host ?? '127.0.0.1'),
        port:
          Number.isFinite(parsedPort) && parsedPort >= 1 && parsedPort <= 65535
            ? Math.round(parsedPort)
            : existing?.port ?? 5038,
        user: sanitizeIniLine(kv.user ?? kv.User ?? '', existing?.user ?? 'admin'),
        pass: sanitizeIniLine(kv.pass ?? kv.Pass ?? '', existing?.pass ?? 'llcgi'),
        pollInterval:
          Number.isFinite(parsedPoll) && parsedPoll >= 0.25 && parsedPoll <= 60
            ? parsedPoll
            : existing?.pollInterval ?? 1,
        retryInterval:
          Number.isFinite(parsedRetry) && parsedRetry >= 1 && parsedRetry <= 300
            ? Math.round(parsedRetry)
            : existing?.retryInterval ?? 15,
        multinodes: sanitizeIniLine(kv.multinodes ?? '', existing?.multinodes ?? ''),
        voters: sanitizeIniLine(kv.voters ?? '', existing?.voters ?? ''),
        overrideLabel: existing?.overrideLabel ?? '',
      });
    }
    return {
      ...fallback,
      nodes: parsedNodes.length > 0 ? parsedNodes : fallback.nodes,
    };
  } catch {
    return null;
  }
}

export function parseAllmon3WebIni(raw: string, current: Allmon3Config): Allmon3Config {
  try {
    const sections = parseIniSections(raw);
    const web = sections['web'] ?? {};
    const overrides = sections['node-overrides'] ?? {};
    const rawSyscmds = sections['syscmds'] ?? {};
    const rawVoters = sections['voter-titles'] ?? {};

    const parsedSyscmds: Allmon3SysCmd[] = Object.entries(rawSyscmds)
      .map(([label, command], idx) => ({
        id: `syscmd-imp-${idx + 1}`,
        label: sanitizeIniKey(label),
        command: sanitizeIniLine(command, ''),
      }))
      .filter((c) => c.label && c.command);

    const parsedVoters: Allmon3VoterTitle[] = Object.entries(rawVoters)
      .map(([nodeNumber, title], idx) => ({
        id: `voter-imp-${idx + 1}`,
        nodeNumber: nodeNumber.replace(/[^0-9]/g, ''),
        title: sanitizeIniLine(title, ''),
      }))
      .filter((v) => v.nodeNumber && v.title);

    return {
      ...current,
      headerTitle: sanitizeIniLine(web.CONFIG_HEADER_TITLE ?? '', current.headerTitle),
      footerText: sanitizeIniLine(web.CONFIG_FOOTER ?? '', current.footerText),
      logoImg: web.CONFIG_LOGO_IMG !== undefined ? sanitizeIniLine(web.CONFIG_LOGO_IMG, '') : current.logoImg,
      wsBindAddr:
        web.WS_BIND_ADDR !== undefined
          ? sanitizeIniLine(web.WS_BIND_ADDR, '').replace(/[^a-zA-Z0-9.:-]/g, '')
          : current.wsBindAddr,
      syscmds: parsedSyscmds.length > 0 ? parsedSyscmds : current.syscmds,
      voterTitles: parsedVoters.length > 0 ? parsedVoters : current.voterTitles,
      webCustomRaw: raw,
      nodes: current.nodes.map((node) => ({
        ...node,
        overrideLabel:
          overrides[node.nodeNumber] !== undefined
            ? sanitizeIniLine(overrides[node.nodeNumber], node.overrideLabel)
            : node.overrideLabel,
      })),
    };
  } catch {
    return current;
  }
}

export function isSimpleUsbChannel(rxChannel: AslRxChannelType): boolean {
  return (
    rxChannel === 'simpleusb' ||
    rxChannel === 'simpleusb-allscan' ||
    rxChannel === 'simpleusb-cmedia' ||
    rxChannel === 'simpleusb-hotspotradio-duplex' ||
    rxChannel === 'simpleusb-hotspotradio-pihat'
  );
}

export function getSimpleUsbProfile(rxChannel?: AslRxChannelType | null): SimpleUsbProfile {
  if (rxChannel === 'simpleusb-hotspotradio-duplex') return 'hotspotradio-duplex';
  if (rxChannel === 'simpleusb-hotspotradio-pihat') return 'hotspotradio-pihat';
  if (rxChannel === 'simpleusb-allscan') return 'allscan-uci';
  if (rxChannel === 'simpleusb-cmedia') return 'cmedia';
  return 'shari';
}

export const SIMPLEUSB_CHIP_PRESETS: Record<
  SimpleUsbChipModel,
  {
    label: string;
    usbIds: string;
    notes: string;
    hdwtype: number;
    carrierfrom: SimpleUsbNodeSettings['carrierfrom'];
    invertptt: boolean;
    rxmixerset: number;
    txmixaset: number;
  }
> = {
  CM108: {
    label: 'C-Media CM108',
    usbIds: '0d8c:000c',
    notes: 'Classic USB audio fob / URIx / DRA-series interface (GPIO3 PTT, COS on Vol Down)',
    hdwtype: 0,
    carrierfrom: 'usbinvert',
    invertptt: false,
    rxmixerset: 500,
    txmixaset: 500,
  },
  CM108AH: {
    label: 'C-Media CM108AH',
    usbIds: '0d8c:013c',
    notes: 'Modern CM108AH USB interface (SHARI PiHat/PiZero, RIM-Lite, RA-series)',
    hdwtype: 0,
    carrierfrom: 'usbinvert',
    invertptt: false,
    rxmixerset: 500,
    txmixaset: 500,
  },
  CM108B: {
    label: 'C-Media CM108B',
    usbIds: '0d8c:0012 / 0d8c:013c',
    notes: 'Updated CM108B single-chip USB audio fob (simplex & duplex radio interfaces)',
    hdwtype: 0,
    carrierfrom: 'usbinvert',
    invertptt: false,
    rxmixerset: 500,
    txmixaset: 500,
  },
  CM119A: {
    label: 'C-Media CM119A',
    usbIds: '0d8c:013a',
    notes: 'CM119A interface (DMK URIxB, Masters Communications RA-35/40/42, AllScan UCI)',
    hdwtype: 0,
    carrierfrom: 'usbinvert',
    invertptt: false,
    rxmixerset: 500,
    txmixaset: 500,
  },
  CM119B: {
    label: 'C-Media CM119B',
    usbIds: '0d8c:0014 / 0d8c:013a',
    notes: 'CM119B full-featured USB radio interface (high dynamic range, simplex/duplex repeaters)',
    hdwtype: 0,
    carrierfrom: 'usbinvert',
    invertptt: false,
    rxmixerset: 500,
    txmixaset: 500,
  },
};

export const DEFAULT_SHARI_SIMPLEUSB: SimpleUsbNodeSettings = {
  devstr: '',
  soundCardLabel: '',
  chipModel: 'CM108AH',
  operatingMode: 'simplex',
  hdwtype: 0,
  rxboost: false,
  carrierfrom: 'usbinvert',
  ctcssfrom: 'no',
  txmixa: 'voice',
  txmixb: 'no',
  invertptt: false,
  duplex: false,
  plfilter: true,
  deemphasis: false,
  preemphasis: false,
  rxondelay: 0,
  txoffdelay: 0,
  rxaudiodelay: 0,
  rxmixerset: 500,
  txmixaset: 500,
  txmixbset: 500,
  clipledgpio: 0,
  legacyaudioscaling: false,
};

export const DEFAULT_ALLSCAN_UCI_SIMPLEUSB: SimpleUsbNodeSettings = {
  devstr: '',
  soundCardLabel: '',
  chipModel: 'CM119A',
  operatingMode: 'simplex',
  hdwtype: 0,
  rxboost: false,
  carrierfrom: 'usbinvert',
  ctcssfrom: 'no',
  txmixa: 'voice',
  txmixb: 'no',
  invertptt: false,
  duplex: false,
  plfilter: false,
  deemphasis: false,
  preemphasis: false,
  rxondelay: 0,
  txoffdelay: 0,
  rxaudiodelay: 0,
  rxmixerset: 500,
  txmixaset: 500,
  txmixbset: 500,
  clipledgpio: 1,
  legacyaudioscaling: false,
};

export const DEFAULT_CMEDIA_SIMPLEUSB: SimpleUsbNodeSettings = {
  devstr: '',
  soundCardLabel: '',
  chipModel: 'CM108B',
  operatingMode: 'simplex',
  hdwtype: 0,
  rxboost: false,
  carrierfrom: 'usbinvert',
  ctcssfrom: 'no',
  txmixa: 'voice',
  txmixb: 'no',
  invertptt: false,
  duplex: false,
  plfilter: true,
  deemphasis: false,
  preemphasis: false,
  rxondelay: 0,
  txoffdelay: 0,
  rxaudiodelay: 0,
  rxmixerset: 500,
  txmixaset: 500,
  txmixbset: 500,
  clipledgpio: 0,
  legacyaudioscaling: false,
};

export const DEFAULT_HOTSPOTRADIO_DUPLEX_SIMPLEUSB: SimpleUsbNodeSettings = {
  devstr: '',
  soundCardLabel: '',
  chipModel: 'CM119B',
  operatingMode: 'duplex',
  hdwtype: 0,
  rxboost: false,
  carrierfrom: 'usbinvert',
  ctcssfrom: 'no',
  txmixa: 'voice',
  txmixb: 'no',
  invertptt: false,
  duplex: true,
  plfilter: true,
  deemphasis: false,
  preemphasis: false,
  rxondelay: 0,
  txoffdelay: 0,
  rxaudiodelay: 0,
  rxmixerset: 500,
  txmixaset: 500,
  txmixbset: 500,
  clipledgpio: 0,
  legacyaudioscaling: false,
};

export const DEFAULT_HOTSPOTRADIO_PIHAT_SIMPLEUSB: SimpleUsbNodeSettings = {
  devstr: '',
  soundCardLabel: '',
  chipModel: 'CM119B',
  operatingMode: 'simplex',
  hdwtype: 0,
  rxboost: false,
  carrierfrom: 'usbinvert',
  ctcssfrom: 'no',
  txmixa: 'voice',
  txmixb: 'no',
  invertptt: false,
  duplex: false,
  plfilter: true,
  deemphasis: false,
  preemphasis: false,
  rxondelay: 0,
  txoffdelay: 0,
  rxaudiodelay: 0,
  rxmixerset: 500,
  txmixaset: 500,
  txmixbset: 500,
  clipledgpio: 0,
  legacyaudioscaling: false,
};

export function normalizeSimpleUsbSettings(
  input?: Partial<SimpleUsbNodeSettings> | null,
  profile: SimpleUsbProfile = 'shari'
): SimpleUsbNodeSettings {
  const defaults =
    profile === 'hotspotradio-duplex'
      ? DEFAULT_HOTSPOTRADIO_DUPLEX_SIMPLEUSB
      : profile === 'hotspotradio-pihat'
      ? DEFAULT_HOTSPOTRADIO_PIHAT_SIMPLEUSB
      : profile === 'allscan-uci'
      ? DEFAULT_ALLSCAN_UCI_SIMPLEUSB
      : profile === 'cmedia'
      ? DEFAULT_CMEDIA_SIMPLEUSB
      : DEFAULT_SHARI_SIMPLEUSB;
  const validCarrier = new Set(['no', 'usb', 'usbinvert', 'pp', 'ppinvert', 'vox']);
  const validCtcss = new Set(['no', 'usb', 'usbinvert', 'pp', 'ppinvert']);
  const validTxMix = new Set(['no', 'voice', 'tone', 'composite', 'auxvoice']);
  const validChips = new Set<SimpleUsbChipModel>(['CM108', 'CM108AH', 'CM108B', 'CM119A', 'CM119B']);

  const devstr =
    typeof input?.devstr === 'string'
      ? input.devstr.trim().replace(/[^a-zA-Z0-9._:-]/g, '').slice(0, 64)
      : '';
  const soundCardLabel =
    typeof input?.soundCardLabel === 'string'
      ? input.soundCardLabel.replace(/[\r\n]+/g, ' ').trim().slice(0, 120)
      : '';
  const chipModel: SimpleUsbChipModel =
    typeof input?.chipModel === 'string' && validChips.has(input.chipModel as SimpleUsbChipModel)
      ? (input.chipModel as SimpleUsbChipModel)
      : defaults.chipModel ?? 'CM108AH';

  const clampInt = (val: unknown, fb: number, min: number, max: number) => {
    const n = Number(val);
    return Number.isFinite(n) ? Math.max(min, Math.min(max, Math.round(n))) : fb;
  };

  const resolvedDuplex =
    input?.operatingMode === 'duplex'
      ? true
      : input?.operatingMode === 'simplex'
      ? false
      : typeof input?.duplex === 'boolean'
      ? input.duplex
      : defaults.duplex;
  const resolvedOperatingMode: 'simplex' | 'duplex' = resolvedDuplex ? 'duplex' : 'simplex';

  return {
    devstr,
    soundCardLabel,
    chipModel,
    operatingMode: resolvedOperatingMode,
    hdwtype: clampInt(input?.hdwtype, defaults.hdwtype, 0, 1),
    rxboost: typeof input?.rxboost === 'boolean' ? input.rxboost : defaults.rxboost,
    carrierfrom:
      typeof input?.carrierfrom === 'string' && validCarrier.has(input.carrierfrom)
        ? (input.carrierfrom as SimpleUsbNodeSettings['carrierfrom'])
        : defaults.carrierfrom,
    ctcssfrom:
      typeof input?.ctcssfrom === 'string' && validCtcss.has(input.ctcssfrom)
        ? (input.ctcssfrom as SimpleUsbNodeSettings['ctcssfrom'])
        : defaults.ctcssfrom,
    txmixa:
      typeof input?.txmixa === 'string' && validTxMix.has(input.txmixa)
        ? (input.txmixa as SimpleUsbNodeSettings['txmixa'])
        : defaults.txmixa,
    txmixb:
      typeof input?.txmixb === 'string' && validTxMix.has(input.txmixb)
        ? (input.txmixb as SimpleUsbNodeSettings['txmixb'])
        : defaults.txmixb,
    invertptt:
      typeof input?.invertptt === 'boolean' ? input.invertptt : defaults.invertptt,
    duplex: resolvedDuplex,
    plfilter:
      typeof input?.plfilter === 'boolean' ? input.plfilter : defaults.plfilter,
    deemphasis:
      typeof input?.deemphasis === 'boolean'
        ? input.deemphasis
        : defaults.deemphasis,
    preemphasis:
      typeof input?.preemphasis === 'boolean'
        ? input.preemphasis
        : defaults.preemphasis,
    echomode: typeof input?.echomode === 'boolean' ? input.echomode : false,
    rxondelay: clampInt(input?.rxondelay, defaults.rxondelay ?? 0, 0, 250),
    txoffdelay: clampInt(input?.txoffdelay, defaults.txoffdelay ?? 0, 0, 250),
    rxaudiodelay: clampInt(input?.rxaudiodelay, defaults.rxaudiodelay, 0, 24),
    rxmixerset: clampInt(input?.rxmixerset, defaults.rxmixerset, 0, 999),
    txmixaset: clampInt(input?.txmixaset, defaults.txmixaset, 0, 999),
    txmixbset: clampInt(input?.txmixbset, defaults.txmixbset, 0, 999),
    clipledgpio: clampInt(input?.clipledgpio, defaults.clipledgpio ?? 0, 0, 8),
    legacyaudioscaling:
      typeof input?.legacyaudioscaling === 'boolean'
        ? input.legacyaudioscaling
        : defaults.legacyaudioscaling ?? false,
  };
}

export function generateSimpleUsbConf(allstar: AllStarConfig): string {
  const simpleUsbNodes = getAllStarNodes(allstar).filter((n) => isSimpleUsbChannel(n.rxChannel));
  const lines: string[] = [
    '; ==============================================================================',
    '; /etc/asterisk/simpleusb.conf — AllStarLink 3 (ASL3) SimpleUSB',
    '; Supports C-Media CM108 / CM108AH / CM108B / CM119A / CM119B (Simplex & Duplex)',
    '; Generated by DVSwitch WebGUI',
    '; ==============================================================================',
    '',
    '[general]',
    '',
    '[node-main](!)',
    '; Default SimpleUSB (C-Media CM108/CM119) parameters',
    'hdwtype = 0',
    'rxboost = no',
    'carrierfrom = usbinvert',
    'ctcssfrom = no',
    'txmixa = voice',
    'txmixb = no',
    'invertptt = 0',
    'duplex = 0',
    'plfilter = yes',
    'deemphasis = no',
    'preemphasis = no',
    'rxondelay = 0',
    'txoffdelay = 0',
    'rxaudiodelay = 0',
    'rxmixerset = 500',
    'txmixaset = 500',
    'txmixbset = 500',
    '',
  ];

  if (simpleUsbNodes.length === 0) {
    lines.push('; No ASL3 nodes currently use SimpleUSB (CM108/CM119, SHARI, AllScan UCI, or HotSpotRadio).');
    return `${lines.join('\n')}\n`;
  }

  for (const node of simpleUsbNodes) {
    const cleanNum = node.nodeNumber.replace(/\D/g, '').slice(0, 7) || '1999';
    const isAllScan = node.rxChannel === 'simpleusb-allscan';
    const isCmedia = node.rxChannel === 'simpleusb-cmedia';
    const isHotSpotRadioDuplex = node.rxChannel === 'simpleusb-hotspotradio-duplex';
    const isHotSpotRadioPiHat = node.rxChannel === 'simpleusb-hotspotradio-pihat';
    const usb = normalizeSimpleUsbSettings(node.simpleusb, getSimpleUsbProfile(node.rxChannel));
    const modeLabel = usb.duplex ? 'Duplex' : 'Simplex';
    const chipLabel =
      usb.chipModel || (isHotSpotRadioDuplex || isHotSpotRadioPiHat ? 'CM119B' : 'CM108AH');
    lines.push(`[${cleanNum}](node-main)`);
    lines.push(
      isHotSpotRadioDuplex
        ? `; Hardware Profile: HotSpotRadio USB Duplex Repeater (${chipLabel} · ${modeLabel})`
        : isHotSpotRadioPiHat
        ? `; Hardware Profile: HotSpotRadio Pi Hat (${chipLabel} · ${modeLabel})`
        : isAllScan
        ? `; Hardware Profile: AllScan UCI Node (${chipLabel} · ${modeLabel})`
        : isCmedia
        ? `; Hardware Profile: C-Media ${chipLabel} USB Radio Interface (${modeLabel})`
        : `; Hardware Profile: SHARI Node (${chipLabel} · ${modeLabel})`
    );
    if (usb.soundCardLabel) {
      lines.push(`; Selected USB Sound Card: ${usb.soundCardLabel}`);
    }
    if (usb.devstr) {
      lines.push(`devstr = ${usb.devstr}`);
    } else {
      lines.push('; devstr = (run asl-find-sound and select a USB sound card)');
    }
    lines.push(`hdwtype = ${usb.hdwtype}`);
    lines.push(
      `rxboost = ${
        isAllScan || isCmedia || isHotSpotRadioDuplex || isHotSpotRadioPiHat
          ? usb.rxboost
            ? 'yes'
            : 'no'
          : usb.rxboost
          ? 1
          : 0
      }`
    );
    lines.push(`carrierfrom = ${usb.carrierfrom}`);
    lines.push(
      isAllScan
        ? `ctcssfrom = ${usb.ctcssfrom}           ; Important! ASL won't see COS if this is yes`
        : `ctcssfrom = ${usb.ctcssfrom}`
    );
    lines.push(`txmixa = ${usb.txmixa}`);
    lines.push(`txmixb = ${usb.txmixb}`);
    lines.push(`invertptt = ${usb.invertptt ? 1 : 0}`);
    lines.push(`duplex = ${usb.duplex ? 1 : 0}`);
    lines.push(
      isAllScan
        ? `plfilter = ${usb.plfilter ? 'yes' : 'no'}            ; 'no' for increased bass / 'yes' to reduce low frequency noise`
        : `plfilter = ${usb.plfilter ? 'yes' : 'no'}`
    );
    lines.push(`deemphasis = ${usb.deemphasis ? 'yes' : 'no'}`);
    lines.push(`preemphasis = ${usb.preemphasis ? 'yes' : 'no'}`);
    lines.push(`rxondelay = ${usb.rxondelay ?? 0}`);
    lines.push(`txoffdelay = ${usb.txoffdelay ?? 0}`);
    lines.push(`rxaudiodelay = ${usb.rxaudiodelay}`);
    lines.push(`rxmixerset = ${usb.rxmixerset}`);
    lines.push(`txmixaset = ${usb.txmixaset}`);
    lines.push(`txmixbset = ${usb.txmixbset}`);
    if (isAllScan || (usb.clipledgpio ?? 0) > 0) {
      lines.push(
        isAllScan
          ? `clipledgpio = ${usb.clipledgpio ?? 1}          ; Supports ADC Clip LED`
          : `clipledgpio = ${usb.clipledgpio ?? 1}`
      );
      lines.push(`legacyaudioscaling = ${usb.legacyaudioscaling ? 'yes' : 'no'}`);
    }
    lines.push('');
  }

  return `${lines.join('\n').trimEnd()}\n`;
}

export const SA818_CTCSS_TONES: string[] = [
  '67.0', '71.9', '74.4', '77.0', '79.7', '82.5', '85.4', '88.5', '91.5', '94.8',
  '97.4', '100.0', '103.5', '107.2', '110.9', '114.8', '118.8', '123.0', '127.3', '131.8',
  '136.5', '141.3', '146.2', '151.4', '156.7', '162.2', '167.9', '173.8', '179.9', '186.2',
  '192.8', '203.5', '210.7', '218.1', '225.7', '233.6', '241.8', '250.3',
];

export const SA818_DCS_CODES: string[] = [
  '023', '025', '026', '031', '032', '036', '043', '047', '051', '053', '054', '065', '071',
  '072', '073', '074', '114', '115', '116', '125', '131', '132', '134', '143', '152', '155',
  '156', '162', '165', '172', '174', '205', '223', '226', '243', '244', '245', '251', '261',
  '263', '265', '271', '306', '311', '315', '331', '343', '346', '351', '364', '365', '371',
  '411', '412', '413', '423', '431', '432', '445', '464', '465', '466', '503', '506', '516',
  '532', '546', '565', '606', '612', '624', '627', '631', '632', '654', '662', '664', '703',
  '712', '723', '731', '732', '734', '743', '754',
];

export const DEFAULT_SA818_CONFIG: Sa818Config = {
  port: '/dev/ttyUSB0',
  speed: 9600,
  band: 'UHF',
  bandwidth: 0,
  rxFrequency: '446.1000',
  offset: '0.0000',
  squelch: 4,
  toneMode: 'ctcss',
  rxCtcss: '100.0',
  txCtcss: '100.0',
  rxDcsCode: '023',
  rxDcsPolarity: 'N',
  txDcsCode: '023',
  txDcsPolarity: 'N',
  tail: 'close',
  volume: 4,
  filterEmphasis: false,
  filterHighpass: false,
  filterLowpass: false,
};

export interface Sa818CliPlan {
  radioArgs: string[];
  volumeArgs: string[];
  filtersArgs: string[];
  versionArgs: string[];
  previewCommands: string[];
}

export function buildSa818CliArgs(config: Sa818Config): Sa818CliPlan {
  const baseArgs = ['--port', config.port, '--speed', String(config.speed)];
  const freqNum = Number(config.rxFrequency);
  const offsetNum = Number(config.offset);
  const freqStr = Number.isFinite(freqNum) ? freqNum.toFixed(4) : '446.1000';
  const offsetStr = Number.isFinite(offsetNum) ? offsetNum.toFixed(4) : '0.0000';

  const radioArgs = [
    ...baseArgs,
    'radio',
    '--frequency',
    freqStr,
    '--offset',
    offsetStr,
    '--bw',
    String(config.bandwidth === 1 ? 1 : 0),
    '--squelch',
    String(Math.max(0, Math.min(8, Math.round(config.squelch)))),
  ];

  if (config.toneMode === 'ctcss') {
    const tonePair =
      config.txCtcss === config.rxCtcss
        ? config.txCtcss
        : `${config.txCtcss},${config.rxCtcss}`;
    radioArgs.push('--ctcss', tonePair);
  } else if (config.toneMode === 'dcs') {
    const txDcs = `${config.txDcsCode}${config.txDcsPolarity}`;
    const rxDcs = `${config.rxDcsCode}${config.rxDcsPolarity}`;
    const dcsPair = txDcs === rxDcs ? txDcs : `${txDcs},${rxDcs}`;
    radioArgs.push('--dcs', dcsPair);
  }

  radioArgs.push('--tail', config.tail === 'open' ? 'open' : 'close');

  const volumeArgs = [
    ...baseArgs,
    'volume',
    '--level',
    String(Math.max(1, Math.min(8, Math.round(config.volume)))),
  ];

  const filtersArgs = [
    ...baseArgs,
    'filters',
    '--emphasis',
    config.filterEmphasis ? 'enable' : 'disable',
    '--highpass',
    config.filterHighpass ? 'enable' : 'disable',
    '--lowpass',
    config.filterLowpass ? 'enable' : 'disable',
  ];

  const versionArgs = [...baseArgs, 'version'];

  return {
    radioArgs,
    volumeArgs,
    filtersArgs,
    versionArgs,
    previewCommands: [
      `sa818 ${radioArgs.join(' ')}`,
      `sa818 ${volumeArgs.join(' ')}`,
      `sa818 ${filtersArgs.join(' ')}`,
    ],
  };
}

// ============================================================================
// QX18b (Python USRP Client / pyUC) Configuration & Runtime Generators
// ============================================================================

export const DEFAULT_QX18B_ASL_NODE = '1802';
export const QX18B_MANAGED_NODE_ID = 'asl-node-qx18b';
export const QX18B_MANAGED_BRIDGE_ID = 'qx18b-usrp';

export function isQx18bManagedNode(
  node: Pick<AllStarNodeConfig, 'id' | 'managedByBridgeId'> | null | undefined
): boolean {
  if (!node) return false;
  return node.id === QX18B_MANAGED_NODE_ID || node.managedByBridgeId === QX18B_MANAGED_BRIDGE_ID;
}

export const DEFAULT_QX18B_CONFIG: Qx18bConfig = {
  enabled: false,
  enableAtBoot: false,
  targetType: 'asl-usrp',
  targetNodeNumber: '',
  targetBridgeId: '',
  usrpHost: '127.0.0.1',
  usrpTxPort: 34802,
  usrpRxPort: 32802,
  callsign: 'N0CALL',
  dmrId: '1234567',
  alsaInputDevice: 'default',
  alsaOutputDevice: 'default',
  pyAudioInIndex: 0,
  pyAudioOutIndex: 0,
  sampleRate: 8000,
  txGain: 1.0,
  rxGain: 1.0,
  pttMode: 'hid-evdev',
  hidDevicePath: '/dev/input/by-id/usb-QX18B-event-kbd',
  pttKeyCode: 'KEY_F2',
  invertPtt: false,
  voxThreshold: 1200,
  txTimeoutSec: 180,
  hangTimeMs: 250,
  defaultMode: 'STFU',
  defaultTalkgroup: '91',
};

export function normalizeQx18bConfig(
  input?: Partial<Qx18bConfig> | null,
  station?: StationIdentity
): Qx18bConfig {
  const safePort = (val: unknown, fb: number) => {
    const n = Number(val);
    return Number.isInteger(n) && n >= 1024 && n <= 65535 ? n : fb;
  };
  const safeHost =
    typeof input?.usrpHost === 'string' &&
    /^[a-zA-Z0-9.-]{1,128}$/.test(input.usrpHost.trim())
      ? input.usrpHost.trim()
      : DEFAULT_QX18B_CONFIG.usrpHost;
  const safeAlsa = (val: unknown, fb: string) =>
    typeof val === 'string' && /^[a-zA-Z0-9:,._=-]{1,96}$/.test(val.trim())
      ? val.trim()
      : fb;
  const safeHidPath =
    typeof input?.hidDevicePath === 'string' &&
    /^\/dev\/(input|hidraw)[a-zA-Z0-9._:/-]{0,128}$/.test(input.hidDevicePath.trim())
      ? input.hidDevicePath.trim()
      : DEFAULT_QX18B_CONFIG.hidDevicePath;
  const safeKeyCode =
    typeof input?.pttKeyCode === 'string' && /^[A-Z0-9_]{2,32}$/.test(input.pttKeyCode.trim().toUpperCase())
      ? input.pttKeyCode.trim().toUpperCase()
      : DEFAULT_QX18B_CONFIG.pttKeyCode;
  const pttMode =
    input?.pttMode === 'hid-evdev' ||
    input?.pttMode === 'hidraw' ||
    input?.pttMode === 'cm108-gpio' ||
    input?.pttMode === 'vox'
      ? input.pttMode
      : DEFAULT_QX18B_CONFIG.pttMode;
  const targetType =
    input?.targetType === 'asl-usrp' ||
    input?.targetType === 'analog-bridge' ||
    input?.targetType === 'custom'
      ? input.targetType
      : DEFAULT_QX18B_CONFIG.targetType;
  const sampleRate =
    input?.sampleRate === 8000 || input?.sampleRate === 16000 || input?.sampleRate === 48000
      ? input.sampleRate
      : DEFAULT_QX18B_CONFIG.sampleRate;
  const defaultMode =
    input?.defaultMode === 'DMR' ||
    input?.defaultMode === 'STFU' ||
    input?.defaultMode === 'YSF' ||
    input?.defaultMode === 'DSTAR' ||
    input?.defaultMode === 'P25' ||
    input?.defaultMode === 'NXDN'
      ? input.defaultMode
      : DEFAULT_QX18B_CONFIG.defaultMode;

  return {
    enabled: Boolean(input?.enabled),
    enableAtBoot: Boolean(input?.enableAtBoot),
    targetType,
    targetNodeNumber:
      typeof input?.targetNodeNumber === 'string'
        ? input.targetNodeNumber.replace(/\D/g, '').slice(0, 7)
        : '',
    targetBridgeId:
      typeof input?.targetBridgeId === 'string'
        ? input.targetBridgeId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64)
        : '',
    usrpHost: safeHost,
    usrpTxPort: safePort(input?.usrpTxPort, DEFAULT_QX18B_CONFIG.usrpTxPort),
    usrpRxPort: safePort(input?.usrpRxPort, DEFAULT_QX18B_CONFIG.usrpRxPort),
    callsign: (
      (typeof input?.callsign === 'string' ? input.callsign.trim() : '') ||
      station?.callsign ||
      DEFAULT_QX18B_CONFIG.callsign
    )
      .toUpperCase()
      .replace(/[^A-Z0-9/-]/g, '')
      .slice(0, 12),
    dmrId: (
      (typeof input?.dmrId === 'string' ? input.dmrId.replace(/\D/g, '') : '') ||
      station?.dmrId ||
      DEFAULT_QX18B_CONFIG.dmrId
    ).slice(0, 9),
    alsaInputDevice: safeAlsa(input?.alsaInputDevice, DEFAULT_QX18B_CONFIG.alsaInputDevice),
    alsaOutputDevice: safeAlsa(input?.alsaOutputDevice, DEFAULT_QX18B_CONFIG.alsaOutputDevice),
    pyAudioInIndex: Number.isInteger(Number(input?.pyAudioInIndex))
      ? Math.max(-1, Math.min(64, Number(input?.pyAudioInIndex)))
      : DEFAULT_QX18B_CONFIG.pyAudioInIndex,
    pyAudioOutIndex: Number.isInteger(Number(input?.pyAudioOutIndex))
      ? Math.max(-1, Math.min(64, Number(input?.pyAudioOutIndex)))
      : DEFAULT_QX18B_CONFIG.pyAudioOutIndex,
    sampleRate,
    txGain: Math.max(0.1, Math.min(3.0, Number(input?.txGain ?? DEFAULT_QX18B_CONFIG.txGain) || 1.0)),
    rxGain: Math.max(0.1, Math.min(3.0, Number(input?.rxGain ?? DEFAULT_QX18B_CONFIG.rxGain) || 1.0)),
    pttMode,
    hidDevicePath: safeHidPath,
    pttKeyCode: safeKeyCode,
    invertPtt: Boolean(input?.invertPtt),
    voxThreshold: Math.max(100, Math.min(16000, Math.round(Number(input?.voxThreshold ?? 1200) || 1200))),
    txTimeoutSec: Math.max(15, Math.min(600, Math.round(Number(input?.txTimeoutSec ?? 180) || 180))),
    hangTimeMs: Math.max(0, Math.min(2000, Math.round(Number(input?.hangTimeMs ?? 250) || 250))),
    defaultMode,
    defaultTalkgroup:
      typeof input?.defaultTalkgroup === 'string'
        ? input.defaultTalkgroup.replace(/[\r\n]/g, '').trim().slice(0, 32) || '91'
        : '91',
  };
}

export function generateQx18bPyUcIni(
  station: StationIdentity,
  rawConfig: Qx18bConfig
): string {
  const cfg = normalizeQx18bConfig(rawConfig, station);
  const callsign = cfg.callsign || station.callsign || 'N0CALL';
  const dmrId = cfg.dmrId || station.dmrId || '1234567';
  const repeaterId = `${dmrId.slice(0, 7)}${(station.repeaterSuffix || '01').padStart(2, '0').slice(0, 2)}`;

  return `; ==============================================================================
; /opt/qx18b-usrp/pyUC.ini — QX18b Python USRP Client (pyUC / USRP_Client)
; Generated by DVSwitch Console for ${callsign} (DMR ID ${dmrId})
; Compatible with both /opt/qx18b-usrp/qx18b_usrp.py and DVSwitch/USRP_Client (pyUC.py)
; ==============================================================================

[DEFAULTS]
myCall = ${callsign}
subscriberID = ${dmrId}
repeaterID = ${repeaterId}
ipAddress = ${cfg.usrpHost}
usrpTxPort = ${cfg.usrpTxPort}
usrpRxPort = ${cfg.usrpRxPort}
slot = 2
defaultServer = ${cfg.defaultMode === 'STFU' ? 'DMR' : cfg.defaultMode}
in_index = ${cfg.pyAudioInIndex}
out_index = ${cfg.pyAudioOutIndex}
alsaInputDevice = ${cfg.alsaInputDevice}
alsaOutputDevice = ${cfg.alsaOutputDevice}
sampleRate = ${cfg.sampleRate}
txGain = ${cfg.txGain.toFixed(2)}
rxGain = ${cfg.rxGain.toFixed(2)}
loopback = 0
dongleMode = 0
aslMode = ${cfg.targetType === 'asl-usrp' ? 1 : 0}
voxEnable = ${cfg.pttMode === 'vox' ? 1 : 0}
voxThreshold = ${cfg.voxThreshold}
voxDelay = ${cfg.hangTimeMs}

[QX18B]
pttMode = ${cfg.pttMode}
hidDevicePath = ${cfg.hidDevicePath}
pttKeyCode = ${cfg.pttKeyCode}
invertPtt = ${cfg.invertPtt ? 1 : 0}
txTimeoutSec = ${cfg.txTimeoutSec}
hangTimeMs = ${cfg.hangTimeMs}
targetNode = ${cfg.targetNodeNumber}

[DMR]
Disconnect = 4000
Parrot = 9990
Worldwide = 91
USA Nationwide = 3100
Default = ${cfg.defaultTalkgroup}

[YSF]
Disconnect = unlink
Parrot = register.ysfreflector.de:42020
AmericaLink = ysf.americalink.org:42000

[P25]
Disconnect = 9999
Parrot = 10
Worldwide = 10200

[ASL]
DisconnectAll = *76
Status = *70
ConnectNode = ${cfg.targetNodeNumber ? `*3${cfg.targetNodeNumber}` : ''}
`;
}

export function generateQx18bPythonScript(
  station: StationIdentity,
  rawConfig: Qx18bConfig
): string {
  const cfg = normalizeQx18bConfig(rawConfig, station);
  return `#!/usr/bin/env python3
"""
QX18b Python USRP Client (/opt/qx18b-usrp/qx18b_usrp.py)
Generated by DVSwitch Console for ${cfg.callsign} (DMR ${cfg.dmrId})

Streams 8kHz 16-bit PCM USRP audio frames (32-byte USRP header + 320-byte PCM)
between a QX-18B USB Speaker-Microphone (ALSA/PyAudio + USB HID PTT) and an
AllStarLink 3 chan_usrp node or DVSwitch Analog_Bridge instance.

Dependencies (Debian 13):
  sudo apt-get install -y python3-pyaudio python3-evdev python3-alsaaudio
"""

import configparser
import logging
import os
import signal
import socket
import struct
import sys
import threading
import time

try:
    import audioop  # Python <= 3.12
except ImportError:
    audioop = None  # Python 3.13+ fallback implemented below

USRP_MAGIC = b"USRP"
USRP_HEADER_FMT = ">4siiiiiii"
USRP_HEADER_LEN = 32
USRP_TYPE_VOICE = 0
USRP_RATE = 8000
USRP_FRAME_SAMPLES = 160  # 20ms @ 8kHz
USRP_FRAME_BYTES = USRP_FRAME_SAMPLES * 2  # 320 bytes s16le

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [QX18b-USRP] %(levelname)s: %(message)s",
)
log = logging.getLogger("qx18b_usrp")


def scale_pcm16(pcm: bytes, gain: float) -> bytes:
    if abs(gain - 1.0) < 0.01:
        return pcm
    if audioop is not None:
        return audioop.mul(pcm, 2, gain)
    samples = struct.unpack(f"<{len(pcm) // 2}h", pcm)
    scaled = [max(-32768, min(32767, int(s * gain))) for s in samples]
    return struct.pack(f"<{len(scaled)}h", *scaled)


def pcm16_rms(pcm: bytes) -> float:
    if not pcm:
        return 0.0
    if audioop is not None:
        return float(audioop.rms(pcm, 2))
    samples = struct.unpack(f"<{len(pcm) // 2}h", pcm)
    if not samples:
        return 0.0
    return (sum(s * s for s in samples) / len(samples)) ** 0.5


def downsample_to_8k(pcm: bytes, src_rate: int) -> bytes:
    if src_rate == USRP_RATE:
        return pcm
    factor = max(1, src_rate // USRP_RATE)
    samples = struct.unpack(f"<{len(pcm) // 2}h", pcm)
    out = samples[::factor]
    return struct.pack(f"<{len(out)}h", *out)


def upsample_from_8k(pcm: bytes, dst_rate: int) -> bytes:
    if dst_rate == USRP_RATE:
        return pcm
    factor = max(1, dst_rate // USRP_RATE)
    samples = struct.unpack(f"<{len(pcm) // 2}h", pcm)
    out = []
    for s in samples:
        out.extend([s] * factor)
    return struct.pack(f"<{len(out)}h", *out)


class Qx18bUsrpClient:
    def __init__(self, ini_path: str):
        parser = configparser.ConfigParser()
        parser.read(ini_path)
        d = parser["DEFAULTS"]
        q = parser["QX18B"]

        self.callsign = d.get("myCall", "${cfg.callsign}").strip().upper()
        self.subscriber_id = d.getint("subscriberID", ${Number.parseInt(cfg.dmrId.replace(/\D/g, ''), 10) || 0})
        self.usrp_host = d.get("ipAddress", "${cfg.usrpHost}")
        self.tx_port = d.getint("usrpTxPort", ${cfg.usrpTxPort})
        self.rx_port = d.getint("usrpRxPort", ${cfg.usrpRxPort})
        self.in_index = d.getint("in_index", ${cfg.pyAudioInIndex})
        self.out_index = d.getint("out_index", ${cfg.pyAudioOutIndex})
        self.sample_rate = d.getint("sampleRate", ${cfg.sampleRate})
        self.tx_gain = d.getfloat("txGain", ${cfg.txGain.toFixed(2)})
        self.rx_gain = d.getfloat("rxGain", ${cfg.rxGain.toFixed(2)})

        self.ptt_mode = q.get("pttMode", "${cfg.pttMode}")
        self.hid_path = q.get("hidDevicePath", "${cfg.hidDevicePath}")
        self.ptt_key_code = q.get("pttKeyCode", "${cfg.pttKeyCode}")
        self.invert_ptt = q.getint("invertPtt", ${cfg.invertPtt ? 1 : 0}) == 1
        self.vox_threshold = d.getint("voxThreshold", ${cfg.voxThreshold})
        self.tx_timeout = q.getint("txTimeoutSec", ${cfg.txTimeoutSec})
        self.hang_ms = q.getint("hangTimeMs", ${cfg.hangTimeMs})

        self.stop_event = threading.Event()
        self.ptt_lock = threading.Lock()
        self.ptt_active = False
        self.ptt_started_at = 0.0
        self.last_vox_at = 0.0
        self.tx_seq = 0

        self.sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        self.sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        self.sock.bind(("0.0.0.0", self.rx_port))
        self.sock.settimeout(0.25)

    def set_ptt(self, active: bool):
        with self.ptt_lock:
            if active and not self.ptt_active:
                self.ptt_started_at = time.monotonic()
                log.info("PTT ON (%s -> %s:%d)", self.callsign, self.usrp_host, self.tx_port)
            elif not active and self.ptt_active:
                log.info("PTT OFF")
            self.ptt_active = active

    def get_ptt(self) -> bool:
        with self.ptt_lock:
            if self.ptt_active and (time.monotonic() - self.ptt_started_at) > self.tx_timeout:
                log.warning("TX timeout (%ds) reached — forcing PTT OFF", self.tx_timeout)
                self.ptt_active = False
            return self.ptt_active

    def _resolve_key_code(self, key_name: str):
        builtin = {
            "KEY_ESC": 1, "KEY_1": 2, "KEY_2": 3, "KEY_3": 4, "KEY_4": 5,
            "KEY_5": 6, "KEY_6": 7, "KEY_7": 8, "KEY_8": 9, "KEY_9": 10, "KEY_0": 11,
            "KEY_BACKSPACE": 14, "KEY_TAB": 15, "KEY_ENTER": 28, "KEY_LEFTCTRL": 29,
            "KEY_LEFTSHIFT": 42, "KEY_RIGHTSHIFT": 54, "KEY_LEFTALT": 56, "KEY_SPACE": 57,
            "KEY_F1": 59, "KEY_F2": 60, "KEY_F3": 61, "KEY_F4": 62, "KEY_F5": 63,
            "KEY_F6": 64, "KEY_F7": 65, "KEY_F8": 66, "KEY_F9": 67, "KEY_F10": 68,
            "KEY_SCROLLLOCK": 70, "KEY_F11": 87, "KEY_F12": 88, "KEY_KPENTER": 96,
            "KEY_RIGHTCTRL": 97, "KEY_RIGHTALT": 100, "KEY_MUTE": 113,
            "KEY_VOLUMEDOWN": 114, "KEY_VOLUMEUP": 115, "KEY_PAUSE": 119,
            "KEY_F13": 183, "KEY_F14": 184, "KEY_F15": 185, "KEY_F16": 186,
            "KEY_F17": 187, "KEY_F18": 188, "KEY_F19": 189, "KEY_F20": 190,
            "KEY_F21": 191, "KEY_F22": 192, "KEY_F23": 193, "KEY_F24": 194,
            "KEY_MICMUTE": 248, "BTN_0": 256, "BTN_1": 257, "BTN_2": 258,
            "BTN_TRIGGER": 288, "BTN_THUMB": 289, "BTN_THUMB2": 290,
        }
        try:
            import evdev
            code = getattr(evdev.ecodes, key_name, None)
            if code is not None:
                return int(code)
        except ImportError:
            pass
        if key_name in builtin:
            return builtin[key_name]
        if key_name.startswith("KEY_") and key_name[4:].isdigit():
            return int(key_name[4:])
        return None

    def _ptt_evdev_loop(self):
        import select

        ev_struct = struct.Struct("llHHi")
        ev_size = ev_struct.size
        ev_key = 1
        target_code = self._resolve_key_code(self.ptt_key_code)

        while not self.stop_event.is_set():
            if not os.path.exists(self.hid_path):
                log.warning("Waiting for QX18b HID device: %s", self.hid_path)
                time.sleep(2.0)
                continue
            fd = None
            try:
                fd = os.open(self.hid_path, os.O_RDONLY | os.O_NONBLOCK)
                log.info(
                    "Listening for QX18b PTT (%s, code=%s) on %s (native Linux evdev)",
                    self.ptt_key_code,
                    target_code,
                    self.hid_path,
                )
                while not self.stop_event.is_set():
                    ready, _, _ = select.select([fd], [], [], 0.25)
                    if not ready:
                        continue
                    buf = os.read(fd, 4096)
                    if not buf:
                        raise OSError("HID device closed")
                    usable = len(buf) - (len(buf) % ev_size)
                    for off in range(0, usable, ev_size):
                        _s, _us, ev_type, ev_code, ev_val = ev_struct.unpack_from(buf, off)
                        if ev_type == ev_key and (target_code is None or ev_code == target_code):
                            pressed = ev_val in (1, 2)
                            self.set_ptt((not pressed) if self.invert_ptt else pressed)
            except Exception as exc:
                log.warning("HID PTT reader reset: %s", exc)
                self.set_ptt(False)
                time.sleep(2.0)
            finally:
                if fd is not None:
                    try:
                        os.close(fd)
                    except OSError:
                        pass

    def _rx_loop(self, out_stream):
        log.info("USRP RX listening on UDP 0.0.0.0:%d", self.rx_port)
        while not self.stop_event.is_set():
            try:
                data, _addr = self.sock.recvfrom(1024)
            except socket.timeout:
                continue
            except OSError:
                break
            if len(data) < USRP_HEADER_LEN or data[:4] != USRP_MAGIC:
                continue
            _magic, _seq, _mem, _key, _talk, pkt_type, _mpx, _res = struct.unpack(
                USRP_HEADER_FMT, data[:USRP_HEADER_LEN]
            )
            if pkt_type != USRP_TYPE_VOICE:
                continue
            pcm = data[USRP_HEADER_LEN:]
            if len(pcm) >= USRP_FRAME_BYTES and out_stream is not None:
                pcm_8k = scale_pcm16(pcm[:USRP_FRAME_BYTES], self.rx_gain)
                out_stream.write(upsample_from_8k(pcm_8k, self.sample_rate))

    def _tx_loop(self, in_stream):
        log.info("USRP TX targeting %s:%d (mode=%s, rate=%dHz)", self.usrp_host, self.tx_port, self.ptt_mode, self.sample_rate)
        chunk_frames = int(self.sample_rate * 0.02)
        was_keyed = False
        while not self.stop_event.is_set():
            if in_stream is None:
                time.sleep(0.05)
                continue
            raw_pcm = in_stream.read(chunk_frames, exception_on_overflow=False)
            pcm_8k = scale_pcm16(downsample_to_8k(raw_pcm, self.sample_rate), self.tx_gain)
            if self.ptt_mode == "vox":
                if pcm16_rms(pcm_8k) >= self.vox_threshold:
                    self.last_vox_at = time.monotonic()
                    self.set_ptt(True)
                elif self.get_ptt() and (time.monotonic() - self.last_vox_at) * 1000.0 > self.hang_ms:
                    self.set_ptt(False)
            keyed = self.get_ptt()
            if keyed:
                if not was_keyed and self.subscriber_id > 0:
                    call_bytes = self.callsign.encode("ascii", errors="ignore")[:10] + b"\\x00"
                    tlv_len = 3 + 4 + 3 + 1 + 1 + len(call_bytes)
                    tlv_payload = struct.pack(
                        "BBBBBBBBBBBBBB",
                        0x08,
                        tlv_len,
                        (self.subscriber_id >> 16) & 0xFF,
                        (self.subscriber_id >> 8) & 0xFF,
                        self.subscriber_id & 0xFF,
                        0, 0, 0, 0,
                        0, 0, 0,
                        0, 0,
                    ) + call_bytes
                    meta_hdr = struct.pack(USRP_HEADER_FMT, USRP_MAGIC, self.tx_seq, 0, 0, 0, 2 << 24, 0, 0)
                    self.sock.sendto(meta_hdr + tlv_payload, (self.usrp_host, self.tx_port))
                    self.tx_seq += 1
                hdr = struct.pack(USRP_HEADER_FMT, USRP_MAGIC, self.tx_seq, 0, 1, 0, USRP_TYPE_VOICE, 0, 0)
                self.sock.sendto(hdr + pcm_8k[:USRP_FRAME_BYTES].ljust(USRP_FRAME_BYTES, b"\\x00"), (self.usrp_host, self.tx_port))
                self.tx_seq += 1
                was_keyed = True
            elif was_keyed:
                # Send unkeyed tail packet cleanly
                hdr = struct.pack(USRP_HEADER_FMT, USRP_MAGIC, self.tx_seq, 0, 0, 0, USRP_TYPE_VOICE, 0, 0)
                self.sock.sendto(hdr + (b"\\x00" * USRP_FRAME_BYTES), (self.usrp_host, self.tx_port))
                self.tx_seq += 1
                was_keyed = False

    def run(self):
        import pyaudio

        pa = pyaudio.PyAudio()
        chunk_frames = int(self.sample_rate * 0.02)
        in_stream = (
            pa.open(
                format=pyaudio.paInt16,
                channels=1,
                rate=self.sample_rate,
                input=True,
                input_device_index=None if self.in_index < 0 else self.in_index,
                frames_per_buffer=chunk_frames,
            )
            if self.in_index >= 0
            else None
        )
        out_stream = (
            pa.open(
                format=pyaudio.paInt16,
                channels=1,
                rate=self.sample_rate,
                output=True,
                output_device_index=None if self.out_index < 0 else self.out_index,
                frames_per_buffer=chunk_frames,
            )
            if self.out_index >= 0
            else None
        )

        threads = [
            threading.Thread(target=self._rx_loop, args=(out_stream,), daemon=True),
            threading.Thread(target=self._tx_loop, args=(in_stream,), daemon=True),
        ]
        if self.ptt_mode == "hid-evdev":
            threads.append(threading.Thread(target=self._ptt_evdev_loop, daemon=True))

        for t in threads:
            t.start()

        try:
            while not self.stop_event.is_set():
                time.sleep(0.25)
        finally:
            self.stop_event.set()
            try:
                self.sock.close()
            except Exception:
                pass
            if in_stream is not None:
                in_stream.stop_stream()
                in_stream.close()
            if out_stream is not None:
                out_stream.stop_stream()
                out_stream.close()
            pa.terminate()


def main():
    ini_path = sys.argv[1] if len(sys.argv) > 1 else "/opt/qx18b-usrp/pyUC.ini"
    client = Qx18bUsrpClient(ini_path)

    def _handle_sig(_signum, _frame):
        log.info("Stopping QX18b Python USRP Client...")
        client.stop_event.set()

    signal.signal(signal.SIGTERM, _handle_sig)
    signal.signal(signal.SIGINT, _handle_sig)
    client.run()


if __name__ == "__main__":
    main()
`;
}

export function generateQx18bSystemdUnit(): string {
  return `[Unit]
Description=QX18b Python USRP Client (pyUC / USB Audio + HID PTT)
After=network-online.target sound.target asterisk.service
Wants=network-online.target

[Service]
Type=simple
WorkingDirectory=/opt/qx18b-usrp
ExecStart=/usr/bin/python3 /opt/qx18b-usrp/qx18b_usrp.py /opt/qx18b-usrp/pyUC.ini
Restart=on-failure
RestartSec=3

[Install]
WantedBy=multi-user.target
`;
}

// ============================================================================
// Dedicated Service Group for DVSwitch USRP Client (Web pyUC) + ASL3 Node 1801
// ============================================================================

export const WEB_PYUC_TARGET_UNIT = 'dvswitch-web-pyuc.target';
export const WEB_PYUC_ASL_NODE_NUMBER = '1801';
export const WEB_PYUC_USRP_TX_PORT = 34801;
export const WEB_PYUC_USRP_RX_PORT = 32801;
export const WEB_PYUC_MANAGED_NODE_ID = 'asl-node-web-pyuc-1801';
export const WEB_PYUC_MANAGED_BRIDGE_ID = 'web-pyuc-service-group';
export const WEB_PYUC_INACTIVITY_TIMEOUT_SEC = 600; // 10 minutes

export const WEB_PYUC_SERVICE_GROUP_UNITS = [
  'md380-emu@web_pyuc.service',
  'analog_reflector.service',
  'analog_bridge.service',
  'mmdvm_bridge.service',
  'ysfgateway.service',
  'p25gateway.service',
  'nxdngateway.service',
] as const;

export const WEB_PYUC_SERVICE_GROUP_META: Record<
  (typeof WEB_PYUC_SERVICE_GROUP_UNITS)[number],
  { label: string; shortLabel: string; description: string }
> = {
  'md380-emu@web_pyuc.service': {
    label: 'md380-emu (Web pyUC)',
    shortLabel: 'EMU',
    description: 'Dedicated AMBE software vocoder for Web pyUC Analog_Bridge (UDP 2480)',
  },
  'analog_reflector.service': {
    label: 'Analog_Reflector',
    shortLabel: 'AR',
    description: 'Web pyUC / HTML5 USRP client reflector frontend',
  },
  'analog_bridge.service': {
    label: 'Analog_Bridge (Web pyUC)',
    shortLabel: 'AB',
    description: 'Standalone USRP <-> TLV audio transcoder dedicated to Web pyUC',
  },
  'mmdvm_bridge.service': {
    label: 'MMDVM_Bridge',
    shortLabel: 'MMDVM',
    description: 'Standalone multi-mode digital voice bridge for Web pyUC',
  },
  'ysfgateway.service': {
    label: 'YSFGateway',
    shortLabel: 'YSF',
    description: 'Yaesu System Fusion reflector gateway for Web pyUC',
  },
  'p25gateway.service': {
    label: 'P25Gateway',
    shortLabel: 'P25',
    description: 'APCO Project 25 reflector gateway for Web pyUC',
  },
  'nxdngateway.service': {
    label: 'NXDNGateway',
    shortLabel: 'NXDN',
    description: 'NXDN reflector gateway for Web pyUC',
  },
};

export function isWebPyucManagedNode(
  node: Pick<AllStarNodeConfig, 'id' | 'managedByBridgeId' | 'nodeNumber'> | null | undefined,
  configuredNodeNumber?: string
): boolean {
  if (!node) return false;
  const cleanNode = (node.nodeNumber ?? '').replace(/\D/g, '').trim();
  const targetNum = (configuredNodeNumber ?? WEB_PYUC_ASL_NODE_NUMBER).replace(/\D/g, '').trim();
  return (
    node.id === WEB_PYUC_MANAGED_NODE_ID ||
    node.managedByBridgeId === WEB_PYUC_MANAGED_BRIDGE_ID ||
    (cleanNode !== '' && (cleanNode === targetNum || cleanNode === WEB_PYUC_ASL_NODE_NUMBER))
  );
}

export function generateWebPyucAnalogBridgeIni(
  station: StationIdentity,
  webPyuc: WebPyucConfig,
  bridges: BridgeConfig[]
): string {
  const pyucPorts = getWebPyucStackPorts(bridges);
  const modeKey =
    webPyuc.activeMode === 'YSF'
      ? 'ysf'
      : webPyuc.activeMode === 'P25'
      ? 'p25'
      : webPyuc.activeMode === 'NXDN'
      ? 'nxdn'
      : webPyuc.activeMode === 'DSTAR'
      ? 'dstar'
      : 'dmr';
  // Crossed TLV ports: MMDVM_Bridge txPort -> Analog_Bridge rxPort, MMDVM_Bridge rxPort -> Analog_Bridge txPort
  const tlvTxPort = pyucPorts[modeKey].tlvRx;
  const tlvRxPort = pyucPorts[modeKey].tlvTx;
  // Crossed USRP ports with assigned ASL3 node: ASL txPort -> AB rxPort, ASL rxPort -> AB txPort
  const usrpTxPort = webPyuc.usrpRxPort || WEB_PYUC_USRP_RX_PORT;
  const usrpRxPort = webPyuc.usrpTxPort || WEB_PYUC_USRP_TX_PORT;
  const aslNode = (webPyuc.aslNodeNumber || WEB_PYUC_ASL_NODE_NUMBER).replace(/\D/g, '') || WEB_PYUC_ASL_NODE_NUMBER;
  const dmrId = resolveWebPyucDmrId(station, webPyuc);
  const repeaterId = resolveWebPyucRepeaterId(station, webPyuc);
  const ambeMode =
    webPyuc.activeMode === 'YSF'
      ? 'YSFN'
      : webPyuc.activeMode === 'P25'
      ? 'P25'
      : webPyuc.activeMode === 'NXDN'
      ? 'NXDN'
      : webPyuc.activeMode === 'DSTAR'
      ? 'DSTAR'
      : 'DMR';
  const txTg =
    webPyuc.activeMode === 'YSF'
      ? '9'
      : webPyuc.activeMode === 'ASL'
      ? '91'
      : sanitizeIniValue(webPyuc.activeTalkgroup || '91').replace(/\D/g, '') || '91';
  const useEmulator = webPyuc.vocoderEngine === 'md380-emu';
  const useSerial = webPyuc.vocoderEngine === 'ambe3000-usb';
  const vocoderPort =
    Number.isInteger(webPyuc.vocoderPort) && webPyuc.vocoderPort >= 1024 && webPyuc.vocoderPort <= 65535
      ? webPyuc.vocoderPort
      : 2480;
  const dv3000Block = useSerial
    ? `address = /dev/ttyUSB0\nbaud = 460800\nserial = true`
    : `address = 127.0.0.1\nrxPort = ${useEmulator ? 2460 : vocoderPort}\nserial = false`;

  return `; Analog_Bridge.ini — Standalone DVSwitch USRP Client (Web pyUC) Service Group
; Target Path : /opt/Analog_Bridge/Analog_Bridge.ini
; Systemd Unit: analog_bridge.service (PartOf=${WEB_PYUC_TARGET_UNIT})
; Assigned ASL: Local ASL3 Node ${aslNode} (ASL USRP TX ${usrpRxPort} / RX ${usrpTxPort})
; Completely isolated from cross-mode analog_bridge@<slug> instances.

[GENERAL]
logLevel = 2
subscriberFile = /var/lib/dvswitch/subscriber_ids.csv
exportMetadata = true
transferRootDir = /tmp
decoderFallBack = true
useEmulator = ${useEmulator ? 'true' : 'false'}
emulatorAddress = 127.0.0.1:${vocoderPort}

[AMBE_AUDIO]
address = 127.0.0.1
txPort = ${tlvTxPort}
rxPort = ${tlvRxPort}
ambeMode = ${ambeMode}
minTxTimeMS = 2500
gatewayDmrId = ${dmrId}
repeaterID = ${repeaterId}
txTg = ${txTg}
txTs = ${webPyuc.dmrTimeslot === 1 ? 1 : 2}
colorCode = ${webPyuc.dmrColorCode || 1}

[USRP]
address = 127.0.0.1
txPort = ${usrpTxPort}
rxPort = ${usrpRxPort}
usrpAudio = AUDIO_USE_AGC
usrpGain = ${dbToAnalogGain(webPyuc.txAudioGain ?? 0)}
usrpAGC = -20,10,100
tlvAudio = AUDIO_UNITY
tlvGain = ${dbToAnalogGain(webPyuc.rxAudioGain ?? 0)}

[DV3000]
${dv3000Block}
`;
}

export function generateWebPyucTargetUnit(webPyuc?: Partial<WebPyucConfig>): string {
  const aslNode = (webPyuc?.aslNodeNumber || WEB_PYUC_ASL_NODE_NUMBER).replace(/\D/g, '') || WEB_PYUC_ASL_NODE_NUMBER;
  const txPort = webPyuc?.usrpTxPort || WEB_PYUC_USRP_TX_PORT;
  const rxPort = webPyuc?.usrpRxPort || WEB_PYUC_USRP_RX_PORT;
  return `# /etc/systemd/system/${WEB_PYUC_TARGET_UNIT}
# Dedicated on-demand systemd service group for DVSwitch USRP Client (Web pyUC)
# Exclusive ASL3 USRP Audio Node: ${aslNode} (USRP TX ${txPort} / RX ${rxPort})
# Completely decoupled from Analog_Bridge cross-mode (@<slug>) instances.
# Intentionally NOT enabled at boot; started on demand from Web pyUC and auto-stopped after 10 min of inactivity.

[Unit]
Description=DVSwitch USRP Client (Web pyUC) Dedicated Service Group (ASL3 Node ${aslNode})
After=network-online.target asterisk.service
Wants=md380-emu@web_pyuc.service mmdvm_bridge.service analog_bridge.service ysfgateway.service p25gateway.service nxdngateway.service analog_reflector.service
StopWhenUnneeded=no

[Install]
# Managed on demand by DVSwitch Console — leave disabled at boot
`;
}

export function generateWebPyucMemberDropIn(unit: string): string {
  return `# /etc/systemd/system/${unit}.d/10-dvswitch-web-pyuc.conf
# Binds ${unit} into the on-demand DVSwitch USRP Client (Web pyUC) service group
[Unit]
PartOf=${WEB_PYUC_TARGET_UNIT}
`;
}






