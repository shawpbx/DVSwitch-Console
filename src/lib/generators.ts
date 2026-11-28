import type {
  AllStarConfig,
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

export function getAnalogBridgeFileName(bridge: BridgeConfig): string {
  return `Analog_Bridge_${getBridgeInstanceSlug(bridge)}.ini`;
}

export function getAnalogBridgeUnitName(bridge: BridgeConfig): string {
  return `analog_bridge@${getBridgeInstanceSlug(bridge)}.service`;
}

export function generateAnalogBridgeTemplateUnit(): string {
  return `[Unit]
Description=DVSwitch Analog_Bridge Multi-Instance (%i)
After=network-online.target mmdvm_bridge.service md380-emu.service
Wants=network-online.target

[Service]
Type=simple
WorkingDirectory=/opt/Analog_Bridge
ExecStart=/opt/Analog_Bridge/Analog_Bridge /opt/Analog_Bridge/Analog_Bridge_%i.ini
Restart=on-failure
RestartSec=3

[Install]
WantedBy=multi-user.target
`;
}

export function isLocalAslBridge(bridge: BridgeConfig): boolean {
  if (bridge.aslTargetMode === 'local') return true;
  if (bridge.aslTargetMode === 'remote') return false;
  const host = (bridge.usrpHost ?? '').trim().toLowerCase();
  return host === '' || host === '127.0.0.1' || host === 'localhost' || host === '::1';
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
  const defaultUsrpAudio = bridge.agcEnabled ? 'AUDIO_USE_AGC' : 'AUDIO_USE_GAIN';
  const usrpAudio =
    bridge.usrpAudioMode === 'AUDIO_BPF'
      ? 'AUDIO_UNITY'
      : bridge.usrpAudioMode ?? defaultUsrpAudio;
  const rawTlvAudio = bridge.tlvAudioMode ?? 'AUDIO_USE_GAIN';
  const tlvAudio = rawTlvAudio === 'AUDIO_USE_AGC' ? 'AUDIO_USE_GAIN' : rawTlvAudio;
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

  const dv3000Block = useSerial
    ? `address = ${vocoderDevice}\nbaud = ${vocoderBaud}\nserial = true`
    : `address = 127.0.0.1\nrxPort = ${bridge.vocoderPort}\nserial = false`;

  return `; ${fileName} — Generated for Debian 13 (Trixie)
; Bridge Profile: ${bridge.name} (${bridge.mode} <-> ${bridge.endpointType})
; USRP Target   : ${usrpAddress}${aslNodeNote}${localAsl ? ' [Local AllStarLink 3 (asterisk.service)]' : ' [Remote AllStarLink Server]'}
; Target Path   : /opt/Analog_Bridge/${fileName}
; Systemd Unit  : ${unitName}

[GENERAL]
logLevel = ${logLevel}
subscriberFile = /var/lib/dvswitch/subscriber_ids.csv
exportMetadata = ${exportMetadata ? 'true' : 'false'}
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
address = ${usrpAddress}
txPort = ${bridge.usrpTxPort}
rxPort = ${bridge.usrpRxPort}
usrpAudio = ${usrpAudio}
usrpGain = ${usrpAudioGain}
usrpAGC = ${usrpAgc}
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
duplex = 0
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
hangtime = 100
althangtime = 100
totime = 170000
idtime = 0
politeid = 30000
nounkeyct = 1
holdofftelem = 1
telemdefault = 0

${footer}
`;
}

export function generateLocalAslRptConf(
  station: StationIdentity,
  bridges: BridgeConfig[]
): string {
  const localBridges = bridges.filter((b) => b.enabled && isLocalAslBridge(b));

  if (localBridges.length === 0) {
    return `; /etc/asterisk/rpt.d/dvswitch-usrp.conf — Managed by DVSwitch Console
; No enabled Analog_Bridge instances are currently configured for Local AllStarLink 3 (127.0.0.1).
; Switch any bridge to "Local ASL3" in the Analog_Bridge.ini tab to populate local USRP stanzas here.
`;
  }

  const stanzas = localBridges.map((bridge) => {
    const node = bridge.aslNodeNumber?.trim() || '1999';
    return `; Bridge: ${bridge.name} (${bridge.mode} <-> Local ASL3 via ${getAnalogBridgeFileName(bridge)})
[${node}]
rxchannel = USRP/127.0.0.1:${bridge.usrpRxPort}:${bridge.usrpTxPort}
duplex = 0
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
hangtime = 100
althangtime = 100
totime = 170000
idtime = 0
politeid = 30000
nounkeyct = 1
holdofftelem = 1
telemdefault = 0`;
  });

  return `; ==============================================================================
; /etc/asterisk/rpt.d/dvswitch-usrp.conf — Local AllStarLink 3 (ASL3) USRP Nodes
; Generated by DVSwitch Debian 13 Console for ${station.callsign}
; Included automatically via "#tryinclude rpt.d/*.conf" in /etc/asterisk/rpt.conf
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
  const suffix = (bridge?.ysfCallsignSuffix ?? '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 3);
  const rawBase = (bridge?.ysfCallsign?.trim() || station.callsign || 'N0CALL')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
  const base = (suffix ? rawBase.slice(0, 7) : rawBase.slice(0, 10)) || 'N0CALL';
  const full = suffix ? `${base}-${suffix}` : base;
  return { base, suffix, full };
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
  const mmdvmCallsign =
    !dmrBridge && ysfBridge && (ysfBridge.ysfCallsign?.trim() || ysfBridge.ysfCallsignSuffix?.trim())
      ? getYsfCallsignParts(station, ysfBridge).full
      : station.callsign;

  return `; MMDVM_Bridge.ini — Generated for Debian 13 (Trixie)
; Target Path: /opt/MMDVM_Bridge/MMDVM_Bridge.ini

[General]
Callsign=${mmdvmCallsign}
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

export function generateYsfGatewayIni(
  station: StationIdentity,
  bridges: BridgeConfig[]
): string {
  const repeaterId = `${station.dmrId}${station.repeaterSuffix.padStart(2, '0')}`;
  const ysfBridge =
    bridges.find((b) => b.mode === 'YSF' && b.enabled) ??
    bridges.find((b) => b.mode === 'YSF');
  const { base, suffix, full } = getYsfCallsignParts(station, ysfBridge);
  const startupName = ysfBridge?.talkgroupLabel?.trim() || '';

  return `; YSFGateway.ini — Generated for Debian 13 (Trixie)
; Target Path : /opt/YSFGateway/YSFGateway.ini
; YSF Callsign: ${full}

[General]
Callsign=${base}
Suffix=${suffix || 'RPT'}
Id=${repeaterId}
RptAddress=127.0.0.1
RptPort=3200
LocalAddress=127.0.0.1
LocalPort=4200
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
Port=42000
Hosts=/var/lib/mmdvm/YSFHosts.txt
ReloadTime=60
ParrotAddress=127.0.0.1
ParrotPort=42012

[Remote Commands]
Enable=1
Port=6073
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

export function generateAslHttpRegistrationsConf(allstar: AllStarConfig): string {
  const node = allstar.nodeNumber.trim() || '1999';
  const server = allstar.registrationServer.trim() || 'register.allstarlink.org';
  const pwd = allstar.nodePassword.trim();
  const regLine =
    allstar.enableHttpRegistration && pwd
      ? `register => ${node}:${pwd}@${server}`
      : `; register => ${node}:YOUR_NODE_PASSWORD@${server}`;

  return `; /etc/asterisk/rpt_http_registrations.conf — Generated for AllStarLink 3 (ASL3)
; ASL3 uses modern HTTP node registration instead of legacy iax.conf register lines.

[General]

[registrations]
${regLine}
`;
}

export function generateAslNodeRptConf(
  station: StationIdentity,
  allstar: AllStarConfig,
  bridges: BridgeConfig[]
): string {
  const node = allstar.nodeNumber.trim() || '1999';
  const matchingUsrpBridge =
    bridges.find(
      (b) => isLocalAslBridge(b) && (b.aslNodeNumber?.trim() || '') === node
    ) ?? bridges.find((b) => isLocalAslBridge(b));

  let rxChannelLine = 'rxchannel = DAHDI/pseudo';
  if (allstar.rxChannel === 'usrp') {
    const txToBridge = matchingUsrpBridge?.usrpRxPort ?? 34001;
    const rxFromBridge = matchingUsrpBridge?.usrpTxPort ?? 32001;
    rxChannelLine = `rxchannel = USRP/127.0.0.1:${txToBridge}:${rxFromBridge}`;
  } else if (allstar.rxChannel === 'simpleusb') {
    rxChannelLine = `rxchannel = SimpleUSB/usb_${node}`;
  } else if (allstar.rxChannel === 'usbradio') {
    rxChannelLine = `rxchannel = USBRadio/usb_${node}`;
  }

  const idRec = allstar.idRecording.trim() || `|i${station.callsign}`;
  const idTimeMs = Math.max(60, allstar.idTimeSec) * 1000;
  const toTimeMs = Math.max(30, allstar.txTimeoutSec) * 1000;
  const echolinkLines = allstar.echolink.enabled
    ? `; EchoLink (chan_echolink.so) audio & telemetry settings
erxgain = ${allstar.echolink.erxGain.toFixed(1)}
etxgain = ${allstar.echolink.etxGain.toFixed(1)}
eannmode = ${allstar.echolink.eannMode}`
    : `; EchoLink disabled (enable in ASL Configuration tab to add erxgain/etxgain/eannmode)`;

  const statpostLines = allstar.statpostEnabled
    ? `statpost_url = ${allstar.statpostUrl.trim() || 'http://stats.allstarlink.org/uhandler'}`
    : `; statpost_url = http://stats.allstarlink.org/uhandler`;

  return `; ==============================================================================
; /etc/asterisk/rpt.d/dvswitch-asl-node.conf — AllStarLink 3 (ASL3) Node Config
; Station: ${station.callsign} (${station.location}) · Primary Node ${node}
; ==============================================================================

[${node}](node-main)
${rxChannelLine}
duplex = ${allstar.duplex}
idrecording = ${idRec}
idtime = ${idTimeMs}
politeid = ${allstar.politeIdMs}
hangtime = ${allstar.hangTimeMs}
totime = ${toTimeMs}
nounkeyct = 0
holdofftelem = 0
telemdefault = 1
${statpostLines}

${echolinkLines}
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

export function patchAsteriskModulesConfForEchoLink(
  existingConf: string,
  enableEchoLink: boolean
): string {
  const targetLine = enableEchoLink
    ? 'load => chan_echolink.so'
    : 'noload => chan_echolink.so';
  const lines = existingConf.split(/\r?\n/);
  let found = false;
  const out = lines.map((line) => {
    if (/^\s*;?\s*(no)?load\s*=>\s*chan_echolink\.so\b/i.test(line)) {
      found = true;
      return targetLine;
    }
    return line;
  });
  if (!found) {
    out.push('', '; Managed by DVSwitch Console (EchoLink)', targetLine);
  }
  return out.join('\n');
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

export function generateWebGuiServiceUnit(options: InstallerOptions): string {
  const afterDeps = options.installLocalAllStarLink
    ? 'network-online.target mmdvm_bridge.service asterisk.service'
    : 'network-online.target mmdvm_bridge.service analog_bridge.service';

  return `[Unit]
Description=DVSwitch Debian 13 WebGUI Console
After=${afterDeps}
Wants=network-online.target

[Service]
Type=simple
WorkingDirectory=/opt/dvswitch-webgui
Environment=NODE_ENV=production
Environment=PORT=${options.webGuiPort}
Environment=DVSWITCH_LIVE_MODE=true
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
  options: InstallerOptions
): string {
  const enabledBridges = bridges.filter((b) => b.enabled);
  const primaryBridge = enabledBridges[0] ?? bridges[0];
  const analogBridgeIni = primaryBridge
    ? generateAnalogBridgeIni(station, primaryBridge)
    : '; No bridges configured';
  const analogBridgeTemplateUnit = generateAnalogBridgeTemplateUnit();
  const mmdvmBridgeIni = generateMmdvmBridgeIni(station, bridges);
  const dvswitchIni = generateDvswitchIni(bridges);
  const localAslRptConf = generateLocalAslRptConf(station, bridges);
  const webGuiUnit = generateWebGuiServiceUnit(options);

  const installAsl3 = Boolean(options.installLocalAllStarLink);
  const installAllmon = installAsl3 && Boolean(options.installAllmon3);
  const aslIaxPort = options.aslIaxPort || 4569;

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
  if (installAsl3) enabledUnits.push('asterisk.service');
  if (installAllmon) enabledUnits.push('allmon3.service');
  if (options.installAnalogBridge) {
    if (enabledBridges.length > 0) {
      for (const b of enabledBridges) {
        enabledUnits.push(getAnalogBridgeUnitName(b));
      }
    } else {
      enabledUnits.push('analog_bridge.service');
    }
  }
  if (options.installYsfGateway) enabledUnits.push('ysfgateway.service');
  if (options.installP25Gateway) enabledUnits.push('p25gateway.service');
  if (options.installNxdnGateway) enabledUnits.push('nxdngateway.service');
  if (options.installAnalogReflector) enabledUnits.push('analog_reflector.service');

  const multiAnalogBlocks = enabledBridges
    .map((bridge) => {
      const fileName = getAnalogBridgeFileName(bridge);
      const content = generateAnalogBridgeIni(station, bridge).trimEnd();
      return `cat > /opt/Analog_Bridge/${fileName} << 'EOF'\n${content}\nEOF`;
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
PACKAGES=(${selectedPackages.map((p) => `"${p}"`).join(' ')})
if [[ "\${#PACKAGES[@]}" -gt 0 ]]; then
  apt-get install -y --no-install-recommends "\${PACKAGES[@]}" || {
    echo "[WARN] Direct package install encountered dependency mismatch on Trixie; attempting dvswitch-server metapackage..."
    apt-get install -y dvswitch-server
  }
fi
${
  installAsl3
    ? `
echo "    Installing local AllStarLink 3 service (asl3${installAllmon ? ' + allmon3' : ''})..."
apt-get install -y asl3${installAllmon ? ' allmon3' : ''}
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
cat > /opt/Analog_Bridge/Analog_Bridge.ini << 'EOF'
${analogBridgeIni.trimEnd()}
EOF

# Multi-instance Analog_Bridge profiles (supports both Local ASL3 and Remote AllStarLink targets)
${multiAnalogBlocks}

cat > /etc/systemd/system/analog_bridge@.service << 'EOF'
${analogBridgeTemplateUnit.trimEnd()}
EOF

# Disable legacy single-instance analog_bridge.service when using multi-instance template units
if [[ "${enabledBridges.length}" -gt 0 ]]; then
  systemctl disable --now analog_bridge.service 2>/dev/null || true
fi

cat > /opt/MMDVM_Bridge/MMDVM_Bridge.ini << 'EOF'
${mmdvmBridgeIni.trimEnd()}
EOF

cat > /opt/MMDVM_Bridge/DVSwitch.ini << 'EOF'
${dvswitchIni.trimEnd()}
EOF
${
  installAsl3
    ? `
# Local AllStarLink 3 (Asterisk app_rpt) USRP bridge drop-in configuration
install -d -m 0755 /etc/asterisk/rpt.d
cat > /etc/asterisk/rpt.d/dvswitch-usrp.conf << 'EOF'
${localAslRptConf.trimEnd()}
EOF

if [[ -f /etc/asterisk/rpt.conf ]] && ! grep -qE '^#tryinclude[[:space:]]+rpt\\.d/\\*\\.conf' /etc/asterisk/rpt.conf; then
  printf '\\n#tryinclude rpt.d/*.conf\\n' >> /etc/asterisk/rpt.conf
  echo "    Added #tryinclude rpt.d/*.conf to /etc/asterisk/rpt.conf"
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
    ? `echo "==> Applying UFW firewall rules for configured UDP voice, AllStarLink, & WebGUI ports..."
if command -v ufw >/dev/null 2>&1; then
  for port in ${sortedUdpPorts.join(' ')}; do
    ufw allow "\${port}/udp" comment "DVSwitch bridge UDP" >/dev/null || true
  done
${installAsl3 ? `  ufw allow "${aslIaxPort}/udp" comment "AllStarLink 3 IAX2" >/dev/null || true` : ''}${installAllmon ? `\n  ufw allow "80/tcp" comment "Allmon3 Web Dashboard" >/dev/null || true` : ''}${options.installWebGuiService ? `\n  ufw allow "${options.webGuiPort}/tcp" comment "DVSwitch WebGUI" >/dev/null || true` : ''}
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

echo ""
echo "=============================================================================="
echo " DVSwitch${installAsl3 ? ' + Local AllStarLink 3' : ''} Debian 13 (Trixie) Installation Complete"
echo "=============================================================================="
echo " Active Services:"
for unit in "\${UNITS[@]}"; do
  printf "   %-28s : %s\\n" "\${unit}" "$(systemctl is-active "\${unit}" 2>/dev/null || echo "inactive")"
done
${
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
${options.installWebGuiService ? `echo ""\necho " WebGUI Console: http://$(hostname -I | awk '{print $1}'):${options.webGuiPort}"` : ''}
`;
}
