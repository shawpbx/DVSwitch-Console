export type BeaconSoftware =
  | 'ASL3'
  | 'MMDVMHost'
  | 'DVSwitch'
  | 'DockStar'
  | 'Analog_Bridge'
  | 'Web pyUC'
  | 'DVReflectors';

export type BeaconMode = 'DMR' | 'YSF' | 'P25' | 'NXDN' | 'D-STAR' | 'ASL3' | 'FM' | 'EchoLink';

export type BeaconSource = 'local' | 'docker' | 'multicast' | 'simulated';

export type PeerHealthState = 'active' | 'delayed' | 'stale';

export interface BeaconRfConfig {
  rxFreqMhz: number | null;
  txFreqMhz: number | null;
  toneOrCc: string | null;
}

export interface NodeBeacon {
  instanceId: string;
  nodeId: string;
  callsign: string;
  dmrId?: string;
  dmrSsid?: string;
  hostname: string;
  ipAddress: string;
  software: string[];
  rf: BeaconRfConfig;
  activeModes: string[];
  ports: Record<string, number | string>;
  webUiUrl: string;
  siteNote?: string;
  containerName?: string;
  uptimeSec: number;
  lastSeen: number; // Unix epoch ms
  source?: BeaconSource;
  simulated?: boolean;
}

export interface ManualBeaconOverride {
  enabled?: boolean;
  callsign?: string;
  nodeId?: string;
  dmrId?: string;
  dmrSsid?: string;
  rxFreqMhz?: number | null;
  txFreqMhz?: number | null;
  toneOrCc?: string;
  activeModes?: string[];
  extraPorts?: Record<string, number>;
  webUiUrl?: string;
  siteNote?: string;
  updatedAt?: string;
}

export type ConflictSeverity = 'critical' | 'warning';

export type ConflictCategory =
  | 'host-port-collision'
  | 'lan-gateway-overlap'
  | 'rf-proximity'
  | 'duplicate-node-id';

export interface ConflictAlert {
  id: string;
  severity: ConflictSeverity;
  category: ConflictCategory;
  title: string;
  summary: string;
  fixHint: string;
  nodes: Array<{
    instanceId: string;
    callsign: string;
    nodeId: string;
    hostname: string;
    ipAddress: string;
  }>;
  port?: number;
  frequencyMhz?: number;
  deltaKhz?: number;
}

export interface BeaconNetworkStatus {
  transport: 'multicast' | 'broadcast' | 'local-only';
  multicastGroup: string;
  udpPort: number;
  bound: boolean;
  localIp: string;
  broadcastIntervalSec: number;
  staleAfterSec: number;
  expireAfterSec: number;
  packetsSent: number;
  packetsReceived: number;
  dockerSocketAvailable: boolean;
  dockerContainersDetected: number;
  scrapedSources: string[];
  lastError: string | null;
}

export interface FleetSnapshot {
  localNode: NodeBeacon;
  peers: Array<NodeBeacon & { health: PeerHealthState; ageSec: number; isSelf: boolean }>;
  conflicts: ConflictAlert[];
  override: ManualBeaconOverride;
  network: BeaconNetworkStatus;
  updatedAt: number;
}
