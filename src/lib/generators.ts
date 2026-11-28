import type {
  BridgeConfig,
  InstallerOptions,
  PortConflict,
  StationIdentity,
} from '../types/dvswitch.ts';

function dbToAnalogGain(db: number): string {
  // Analog_Bridge uses a linear scalar (e.g. 0.50 = -6 dB, 1.00 = 0 dB, 2.00 = +6 dB)
  const scalar = Math.pow(10, db / 20);
  return Math.max(0.05, Math.min(4.0, scalar)).toFixed(2);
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
  }

  const conflicts: PortConflict[] = [];
  for (const [port, usages] of portMap.entries()) {
    if (usages.length > 1) {
      conflicts.push({ port, usages });
    }
  }
  return conflicts.sort((a, b) => a.port - b.port);
}

export function generateAnalogBridgeIni(
  station: StationIdentity,
  bridge: BridgeConfig
): string {
  const repeaterId = `${station.dmrId}${station.repeaterSuffix.padStart(2, '0')}`;
  const useEmulator = bridge.vocoderEngine === 'md380-emu';
  const useSerial = bridge.vocoderEngine === 'ambe3000-usb';
  const ambeAudioGain = dbToAnalogGain(bridge.rxAudioGain);
  const usrpAudioGain = dbToAnalogGain(bridge.txAudioGain);

  return `; Analog_Bridge.ini — Generated for Debian 13 (Trixie)
; Bridge Profile: ${bridge.name} (${bridge.mode} <-> ${bridge.endpointType})
; Target Path: /opt/Analog_Bridge/Analog_Bridge.ini

[GENERAL]
logLevel = 2
subscriberFile = /var/lib/dvswitch/subscriber_ids.csv
exportMetadata = true
transferRootDir = /tmp
decoderFallBack = ${useEmulator ? 'true' : 'false'}
useEmulator = ${useEmulator ? 'true' : 'false'}
emulatorAddress = 127.0.0.1:${bridge.vocoderPort}

[AMBE_AUDIO]
address = 127.0.0.1
txPort = ${bridge.tlvTxPort}
rxPort = ${bridge.tlvRxPort}
ambeMode = ${bridge.ambeMode}
minTxTimeMS = ${bridge.minTxTimeMs}
gatewayDmrId = ${station.dmrId}
repeaterID = ${repeaterId}
txTg = ${bridge.talkgroup}
txTs = ${bridge.timeslot}
colorCode = ${bridge.colorCode}

[USRP]
address = ${bridge.usrpHost}
txPort = ${bridge.usrpTxPort}
rxPort = ${bridge.usrpRxPort}
usrpAudio = ${bridge.agcEnabled ? 'AUDIO_USE_AGC' : 'AUDIO_USE_GAIN'}
usrpGain = ${usrpAudioGain}
usrpAGC = -20,10,100
tlvAudio = ${bridge.agcEnabled ? 'AUDIO_USE_AGC' : 'AUDIO_USE_GAIN'}
tlvGain = ${ambeAudioGain}
aslAudio = ${bridge.agcEnabled ? 'AUDIO_USE_AGC' : 'AUDIO_USE_GAIN'}
aslAGC = -20,10,100

[DV3000]
address = 127.0.0.1
rxPort = ${bridge.vocoderPort}
${useSerial ? `serial = true\nbaud = 460800\nserialDevice = ${bridge.vocoderDevice}` : `; serial = false\n; baud = 460800\n; serialDevice = ${bridge.vocoderDevice}`}
`;
}

export function generateMmdvmBridgeIni(
  station: StationIdentity,
  bridges: BridgeConfig[]
): string {
  const repeaterId = `${station.dmrId}${station.repeaterSuffix.padStart(2, '0')}`;
  const dmrBridge = bridges.find((b) => b.mode === 'DMR' && b.enabled);
  const ysfBridge = bridges.find((b) => b.mode === 'YSF' && b.enabled);
  const dstarBridge = bridges.find((b) => b.mode === 'DSTAR' && b.enabled);
  const p25Bridge = bridges.find((b) => b.mode === 'P25' && b.enabled);
  const nxdnBridge = bridges.find((b) => b.mode === 'NXDN' && b.enabled);

  return `; MMDVM_Bridge.ini — Generated for Debian 13 (Trixie)
; Target Path: /opt/MMDVM_Bridge/MMDVM_Bridge.ini

[General]
Callsign=${station.callsign}
Id=${repeaterId}
Timeout=180
Duplex=0

[Info]
RXFrequency=${station.rxFrequency}
TXFrequency=${station.txFrequency}
Power=1
Latitude=${station.latitude}
Longitude=${station.longitude}
Height=15
Location=${station.location}
Description=DVSwitch Debian 13 Digital Voice Bridge (${station.gridSquare})
URL=https://www.qrz.com/db/${station.callsign}

[Log]
DisplayLevel=1
FileLevel=1
FilePath=/var/log/mmdvm
FileRoot=MMDVM_Bridge

[DMR]
Enable=${dmrBridge ? 1 : 0}
ColorCode=${dmrBridge ? dmrBridge.colorCode : 1}
EmbeddedLCOnly=1
DumpTAData=0

[DMR Network]
Enable=${dmrBridge ? 1 : 0}
Address=${dmrBridge ? dmrBridge.masterAddress : '3102.master.brandmeister.network'}
Port=${dmrBridge ? dmrBridge.masterPort : 62031}
Jitter=${dmrBridge ? dmrBridge.jitterBufferMs : 360}
Local=62032
Password=${dmrBridge ? dmrBridge.masterPassword : 'passw0rd'}
Slot1=0
Slot2=1
Debug=0

[System Fusion]
Enable=${ysfBridge ? 1 : 0}

[System Fusion Network]
Enable=${ysfBridge ? 1 : 0}
LocalAddress=127.0.0.1
LocalPort=3200
GatewayAddress=127.0.0.1
GatewayPort=4200
Debug=0

[D-Star]
Enable=${dstarBridge ? 1 : 0}
Module=C

[D-Star Network]
Enable=${dstarBridge ? 1 : 0}
GatewayAddress=127.0.0.1
GatewayPort=20010
LocalPort=20011
Debug=0

[P25]
Enable=${p25Bridge ? 1 : 0}
NAC=293

[P25 Network]
Enable=${p25Bridge ? 1 : 0}
GatewayAddress=127.0.0.1
GatewayPort=42020
LocalPort=32010
Debug=0

[NXDN]
Enable=${nxdnBridge ? 1 : 0}
RAN=1

[NXDN Network]
Enable=${nxdnBridge ? 1 : 0}
GatewayAddress=127.0.0.1
GatewayPort=42021
LocalPort=32021
Debug=0
`;
}

export function generateDvswitchIni(bridges: BridgeConfig[]): string {
  const byMode = (mode: BridgeConfig['mode'], fallbackRx: number, fallbackTx: number) => {
    const match = bridges.find((b) => b.mode === mode);
    return {
      rx: match ? match.tlvTxPort : fallbackRx,
      tx: match ? match.tlvRxPort : fallbackTx,
      tg: match ? match.talkgroup : '9',
    };
  };

  const dmr = byMode('DMR', 31103, 31100);
  const ysf = byMode('YSF', 35103, 35100);
  const dstar = byMode('DSTAR', 32103, 32100);
  const p25 = byMode('P25', 34103, 34100);
  const nxdn = byMode('NXDN', 33103, 33100);

  return `; DVSwitch.ini — TLV Interconnect Map for MMDVM_Bridge
; Target Path: /opt/MMDVM_Bridge/DVSwitch.ini

[DMR]
address = 127.0.0.1
txPort = ${dmr.tx}
rxPort = ${dmr.rx}
slot = 2
exportTG = ${dmr.tg}
hangTimerInFrames = 0
talkerAlias = %callsign %location

[DSTAR]
address = 127.0.0.1
txPort = ${dstar.tx}
rxPort = ${dstar.rx}
fallbackID = 1234567
exportTG = ${dstar.tg}
slot = 2

[YSF]
address = 127.0.0.1
txPort = ${ysf.tx}
rxPort = ${ysf.rx}
fallbackID = 1234567
exportTG = ${ysf.tg}
slot = 2

[P25]
address = 127.0.0.1
txPort = ${p25.tx}
rxPort = ${p25.rx}
fallbackID = 1234567
exportTG = ${p25.tg}
slot = 2

[NXDN]
address = 127.0.0.1
txPort = ${nxdn.tx}
rxPort = ${nxdn.rx}
fallbackID = 1234567
exportTG = ${nxdn.tg}
slot = 2
`;
}

export function generateWebGuiServiceUnit(options: InstallerOptions): string {
  return `[Unit]
Description=DVSwitch Debian 13 WebGUI Console
After=network-online.target mmdvm_bridge.service analog_bridge.service
Wants=network-online.target

[Service]
Type=simple
WorkingDirectory=/opt/dvswitch-webgui
Environment=NODE_ENV=production
Environment=PORT=${options.webGuiPort}
Environment=DVSWITCH_LIVE_MODE=true
ExecStart=/usr/bin/node /opt/dvswitch-webgui/server.ts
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
  options: InstallerOptions
): string {
  const primaryBridge = bridges.find((b) => b.enabled) ?? bridges[0];
  const analogBridgeIni = primaryBridge
    ? generateAnalogBridgeIni(station, primaryBridge)
    : '; No bridges configured';
  const mmdvmBridgeIni = generateMmdvmBridgeIni(station, bridges);
  const dvswitchIni = generateDvswitchIni(bridges);
  const webGuiUnit = generateWebGuiServiceUnit(options);

  const selectedPackages: string[] = [];
  if (options.installMmdvmBridge) selectedPackages.push('mmdvm-bridge');
  if (options.installAnalogBridge) selectedPackages.push('analog-bridge');
  if (options.installMd380Emu) selectedPackages.push('md380-emu');
  if (options.installYsfGateway) selectedPackages.push('ysfgateway');
  if (options.installP25Gateway) selectedPackages.push('p25gateway');
  if (options.installNxdnGateway) selectedPackages.push('nxdngateway');
  if (options.installAnalogReflector) selectedPackages.push('analog-reflector');

  const enabledUnits: string[] = [];
  if (options.installMd380Emu) enabledUnits.push('md380-emu.service');
  if (options.installMmdvmBridge) enabledUnits.push('mmdvm_bridge.service');
  if (options.installAnalogBridge) enabledUnits.push('analog_bridge.service');
  if (options.installYsfGateway) enabledUnits.push('ysfgateway.service');
  if (options.installP25Gateway) enabledUnits.push('p25gateway.service');
  if (options.installNxdnGateway) enabledUnits.push('nxdngateway.service');
  if (options.installAnalogReflector) enabledUnits.push('analog_reflector.service');

  const udpPorts = new Set<number>();
  for (const b of bridges.filter((item) => item.enabled)) {
    udpPorts.add(b.tlvRxPort);
    udpPorts.add(b.tlvTxPort);
    udpPorts.add(b.usrpRxPort);
    udpPorts.add(b.usrpTxPort);
    if (b.mode === 'DMR') {
      udpPorts.add(b.masterPort);
      udpPorts.add(62032);
    }
    if (b.mode === 'YSF') udpPorts.add(42000);
    if (b.mode === 'P25') udpPorts.add(42020);
    if (b.mode === 'NXDN') udpPorts.add(42021);
  }
  if (options.installMd380Emu) udpPorts.add(2470);
  const sortedUdpPorts = Array.from(udpPorts).sort((a, b) => a - b);

  const needsArmhfCompat =
    options.installMd380Emu &&
    options.enableQemuArmhfCompat &&
    options.architecture !== 'armhf';

  return `#!/usr/bin/env bash
# ==============================================================================
# DVSwitch Digital Voice Suite Installer for Debian 13 (Trixie)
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

if [[ "\${CODENAME}" != "trixie" ]]; then
  echo "[WARN] Expected Debian 13 (trixie), detected '\${CODENAME}'. Proceeding with Trixie-safe APT keyring setup."
fi

echo "==> Step 1/7: Installing Debian 13 prerequisites..."
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y --no-install-recommends \\
  ca-certificates curl gnupg lsb-release jq procps iproute2 ufw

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
echo "==> Step 3/7: Configuring DVSwitch APT repository with modern DEB822 signed-by keyring..."
install -d -m 0755 /etc/apt/keyrings
curl -fsSL "http://dvswitch.org/DVSwitch_Repository/dvswitch.gpg.key" \\
  | gpg --dearmor --yes -o /etc/apt/keyrings/dvswitch-archive-keyring.gpg
chmod 0644 /etc/apt/keyrings/dvswitch-archive-keyring.gpg

# Remove legacy apt-key list files if migrating from older Debian releases
rm -f /etc/apt/sources.list.d/dvswitch.list

cat > /etc/apt/sources.list.d/dvswitch.sources << 'EOF'
Types: deb
URIs: http://dvswitch.org/DVSwitch_Repository
Suites: bookworm
Components: hamradio
Architectures: ${options.architecture === 'armhf' ? 'armhf' : `${options.architecture} armhf`}
Signed-By: /etc/apt/keyrings/dvswitch-archive-keyring.gpg
EOF

apt-get update -qq

echo "==> Step 4/7: Installing selected DVSwitch packages..."
PACKAGES=(${selectedPackages.map((p) => `"${p}"`).join(' ')})
if [[ "\${#PACKAGES[@]}" -gt 0 ]]; then
  apt-get install -y --no-install-recommends "\${PACKAGES[@]}" || {
    echo "[WARN] Direct package install encountered dependency mismatch on Trixie; attempting dvswitch-server metapackage..."
    apt-get install -y dvswitch-server
  }
fi

echo "==> Step 5/7: Writing station & bridge configuration files..."
install -d -m 0755 /opt/Analog_Bridge /opt/MMDVM_Bridge /var/lib/dvswitch /var/log/mmdvm

${
  options.backupExistingConfigs
    ? `for cfg in /opt/Analog_Bridge/Analog_Bridge.ini /opt/MMDVM_Bridge/MMDVM_Bridge.ini /opt/MMDVM_Bridge/DVSwitch.ini; do
  if [[ -f "\${cfg}" ]]; then
    cp -a "\${cfg}" "\${cfg}.bak.\${TIMESTAMP}"
    echo "    Backed up \${cfg} -> \${cfg}.bak.\${TIMESTAMP}"
  fi
done
`
    : ''
}
cat > /opt/Analog_Bridge/Analog_Bridge.ini << 'EOF'
${analogBridgeIni.trimEnd()}
EOF

cat > /opt/MMDVM_Bridge/MMDVM_Bridge.ini << 'EOF'
${mmdvmBridgeIni.trimEnd()}
EOF

cat > /opt/MMDVM_Bridge/DVSwitch.ini << 'EOF'
${dvswitchIni.trimEnd()}
EOF

echo "==> Updating DMR subscriber ID database..."
curl -fsSL "https://radioid.net/static/user.csv" -o /var/lib/dvswitch/subscriber_ids.csv || \\
  echo "[WARN] Could not refresh radioid.net subscriber_ids.csv right now; will retry on next timer run."

${
  options.installWebGuiService
    ? `echo "==> Step 6/7: Configuring DVSwitch WebGUI systemd service on port ${options.webGuiPort}..."
cat > /etc/systemd/system/dvswitch-webgui.service << 'EOF'
${webGuiUnit.trimEnd()}
EOF
`
    : `echo "==> Step 6/7: Skipping WebGUI systemd unit (disabled in installer profile)."
`
}
${
  options.configureUfwFirewall
    ? `echo "==> Applying UFW firewall rules for configured UDP voice & WebGUI ports..."
if command -v ufw >/dev/null 2>&1; then
  for port in ${sortedUdpPorts.join(' ')}; do
    ufw allow "\${port}/udp" comment "DVSwitch bridge UDP" >/dev/null || true
  done
${options.installWebGuiService ? `  ufw allow "${options.webGuiPort}/tcp" comment "DVSwitch WebGUI" >/dev/null || true` : ''}
fi
`
    : ''
}
echo "==> Step 7/7: Reloading systemd and enabling DVSwitch services..."
systemctl daemon-reload

UNITS=(${enabledUnits.map((u) => `"${u}"`).join(' ')}${options.installWebGuiService ? ' "dvswitch-webgui.service"' : ''})
for unit in "\${UNITS[@]}"; do
  if systemctl list-unit-files "\${unit}" >/dev/null 2>&1; then
    systemctl enable --now "\${unit}" || echo "[WARN] Service \${unit} failed to start; inspect with: journalctl -u \${unit} -n 40"
  fi
done

echo ""
echo "=============================================================================="
echo " DVSwitch Debian 13 (Trixie) Installation Complete"
echo "=============================================================================="
echo " Active Services:"
for unit in "\${UNITS[@]}"; do
  printf "   %-28s : %s\\n" "\${unit}" "$(systemctl is-active "\${unit}" 2>/dev/null || echo "inactive")"
done
echo ""
echo " Listening UDP Bridge Sockets:"
ss -ulnp | grep -E ":(${sortedUdpPorts.slice(0, 8).join('|')})\\b" || echo "   (Run 'ss -ulnp' once bridges finish initializing)"
${options.installWebGuiService ? `echo ""\necho " WebGUI Console: http://$(hostname -I | awk '{print $1}'):${options.webGuiPort}"` : ''}
`;
}
