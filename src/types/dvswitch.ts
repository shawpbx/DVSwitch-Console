export type DigitalMode = 'DMR' | 'STFU' | 'YSF' | 'DSTAR' | 'P25' | 'NXDN';

export type VocoderEngine = 'md380-emu' | 'ambe3000-usb' | 'ambe3000-server';

export type DebianArch = 'amd64' | 'arm64' | 'armhf';

export type ServiceStatus = 'running' | 'stopped' | 'restarting' | 'error';

export type StreamState = 'idle' | 'rx' | 'tx' | 'transcoding';

export type StationTimezoneMode = 'auto-zip' | 'host-system';

export interface StationIdentity {
  clubName?: string;
  callsign: string;
  dmrId: string;
  nxdnId?: string;
  repeaterSuffix: string;
  ysfSuffix?: string;
  zipCode?: string;
  timezoneMode?: StationTimezoneMode;
  timezone?: string;
  location: string;
  gridSquare: string;
  latitude: number;
  longitude: number;
  rxFrequency: number;
  txFrequency: number;
  brandmeisterPassword?: string;
  brandmeisterSsid?: string;
  configured?: boolean;
}

export type ConsoleUserRole = 'admin' | 'announcement_manager';
export type ConsoleUserStatus = 'active' | 'disabled';

export interface ConsoleUserSummary {
  username: string;
  role: ConsoleUserRole;
  status: ConsoleUserStatus;
  allowedNodes: string[];
  allowAllNodes: boolean;
  allowWeatherAlerts: boolean;
  weatherAllowAllNodes: boolean;
  weatherAllowedNodes: string[];
  createdAt: string;
  updatedAt: string;
}

export interface AuthStatusResponse {
  needsSetup: boolean;
  envManaged: boolean;
  authenticated: boolean;
  username: string | null;
  role: ConsoleUserRole | null;
  allowedNodes: string[];
  allowAllNodes: boolean;
  allowWeatherAlerts?: boolean;
  weatherAllowAllNodes?: boolean;
  weatherAllowedNodes?: string[];
  stationConfigured: boolean;
  clubName?: string;
  demoMode?: boolean;
}

export interface CallsignRadioIdEntry {
  id: string;
  callsign: string;
  name: string;
  city: string;
  state: string;
  country: string;
}

export interface CallsignLookupResult {
  callsign: string;
  found: boolean;
  dmrId: string | null;
  nxdnId: string | null;
  dmrEntries: CallsignRadioIdEntry[];
  nxdnEntries: CallsignRadioIdEntry[];
  name: string;
  city: string;
  state: string;
  country: string;
  location: string;
}

export interface ZipLookupResult {
  zipCode: string;
  country: string;
  placeName: string;
  state: string;
  location: string;
  gridSquare: string;
  latitude: number;
  longitude: number;
  timezone?: string;
}

export type AnalogAudioMode =
  | 'AUDIO_USE_AGC'
  | 'AUDIO_USE_GAIN'
  | 'AUDIO_UNITY'
  | 'AUDIO_BPF';

export type AslTargetMode = 'local' | 'remote';

export interface BridgeConfig {
  id: string;
  instanceSlug?: string;
  name: string;
  enabled: boolean;
  mode: DigitalMode;
  endpointType: 'AllStar USRP' | 'Analog_Reflector' | 'Cross-Mode Bridge';
  aslTargetMode?: AslTargetMode;
  masterAddress: string;
  masterPort: number;
  masterPassword: string;
  talkgroup: string;
  talkgroupLabel: string;
  ysfCallsign?: string;
  ysfCallsignSuffix?: string;
  callsignOverride?: string;
  dmrIdOverride?: string;
  repeaterSuffixOverride?: string;
  gridSquareOverride?: string;
  locationOverride?: string;
  rxFrequency?: number; // Hz (per-instance unique amateur simplex frequency)
  txFrequency?: number; // Hz
  stfuTalkerAlias?: string; // Max 27 chars for BrandMeister STFU ODMRTP
  p25VoiceEnabled?: boolean; // P25Gateway [Voice] Enabled=1/0 (defaults to true)
  timeslot: 1 | 2;
  colorCode: number;
  tlvRxPort: number;
  tlvTxPort: number;
  usrpRxPort: number;
  usrpTxPort: number;
  usrpHost: string;
  aslNodeNumber?: string;
  linkToLink?: boolean;
  dvswitchPublicIp?: string;
  usrpAudioMode?: AnalogAudioMode;
  tlvAudioMode?: AnalogAudioMode;
  aslAudioMode?: AnalogAudioMode;
  usrpAgc?: string;
  aslAgc?: string;
  logLevel?: number;
  exportMetadata?: boolean;
  vocoderEngine: VocoderEngine;
  vocoderPort: number;
  vocoderDevice: string;
  vocoderBaud?: number;
  ambeMode: string;
  txAudioGain: number; // -12 to +12 dB (Analog_Bridge audio gain scalar)
  rxAudioGain: number; // -12 to +12 dB
  agcEnabled: boolean;
  jitterBufferMs: number;
  minTxTimeMs: number;
  crossModeGroupId?: string;
  crossModeGroupName?: string;
  crossModeHubNode?: string;
  crossModeRemoteAslNode?: string;
  crossModeLinkType?: 'asl-hub' | 'direct-usrp';
}

export interface InstallerRunState {
  status: 'idle' | 'running' | 'completed' | 'failed';
  executionMode: 'live-debian' | 'workbench-dry-run';
  startedAt: string | null;
  finishedAt: string | null;
  exitCode: number | null;
  currentStep: string;
  logs: string[];
}

export interface DeployConfigResult {
  deployedAt: string;
  mode: 'live-debian' | 'workbench';
  targetDir: string;
  writtenFiles: string[];
  restartedServices: string[];
  warnings: string[];
}

export type AslNodeLookupMethod = 'dns' | 'both' | 'file';

export interface InstallerOptions {
  architecture: DebianArch;
  installMmdvmBridge: boolean;
  installAnalogBridge: boolean;
  installMd380Emu: boolean;
  installYsfGateway: boolean;
  installP25Gateway: boolean;
  installNxdnGateway: boolean;
  installDvReflectors?: boolean;
  installP25Reflector?: boolean;
  installYsfReflector?: boolean;
  installNxdnReflector?: boolean;
  installAnalogReflector: boolean;
  installQx18b?: boolean;
  installLocalAllStarLink: boolean;
  installAsl3UpdateNodelist?: boolean;
  aslNodeLookupMethod?: AslNodeLookupMethod;
  aslIaxPort: number;
  installWebGuiService: boolean;
  webGuiPort: number;
  webGuiHttpsEnabled?: boolean;
  webGuiHttpsPort?: number;
  webGuiTlsCertPath?: string;
  webGuiTlsKeyPath?: string;
  webGuiRedirectHttpToHttps?: boolean;
  configureUfwFirewall: boolean;
  enableQemuArmhfCompat: boolean;
  backupExistingConfigs: boolean;
  vocoderDevicePath: string;
  initialInstallCompleted?: boolean;
  consoleOnlyInstall?: boolean;
}

export interface InstallerPackageStatus {
  key: string;
  optionKey: keyof InstallerOptions;
  label: string;
  pkg: string;
  unit: string;
  kind: 'apt' | 'source';
  installed: boolean;
  installedVersion: string | null;
  candidateVersion: string | null;
  updateAvailable: boolean;
  bootEnabled?: boolean;
}

export interface AudioStreamTelemetry {
  bridgeId: string;
  state: StreamState;
  rxLevelDb: number; // -60 to 0 dBFS
  txLevelDb: number; // -60 to 0 dBFS
  rxPeakDb: number;
  txPeakDb: number;
  clipping: boolean;
  vocoderLatencyMs: number;
  jitterMs: number;
  packetLossPct: number;
  berPct: number;
  bitrateKbps: number;
  sampleRateHz: number;
  activeCallsign: string | null;
  activeDmrId: string | null;
  activeOperator: string | null;
  activeTalkgroup: string;
  activeSlot: 1 | 2;
  streamDurationSec: number;
  codecPipeline: string;
  waveform: number[]; // 48 normalized samples (-1 to 1)
  updatedAt: number;
}

export interface ServiceUnit {
  unit: string;
  label: string;
  description: string;
  status: ServiceStatus;
  loadState?: string;
  subState?: string;
  pid: number | null;
  memoryMb: number;
  cpuPct: number;
  uptimeSec: number;
  ports: string[];
  configPath: string;
}

export interface HeardEntry {
  id: string;
  timestamp: string;
  bridgeId: string;
  bridgeName: string;
  mode: DigitalMode;
  callsign: string;
  dmrId: string;
  operator: string;
  talkgroup: string;
  durationSec: number;
  lossPct: number;
  berPct: number;
}

export interface LogEntry {
  id: string;
  timestamp: string;
  unit: string;
  level: 'INFO' | 'WARN' | 'ERROR';
  message: string;
}

export interface TlsStatusInfo {
  enabled: boolean;
  active: boolean;
  httpPort: number;
  httpsPort: number;
  certPath: string;
  keyPath: string;
  certExists: boolean;
  selfSigned: boolean;
  subject: string | null;
  validTo: string | null;
  sans: string[];
  redirectHttpToHttps: boolean;
  error: string | null;
}

export interface HostEnvironment {
  mode: 'live-debian' | 'workbench';
  hostname: string;
  localIp: string;
  osRelease: string;
  architecture: string;
  dvswitchInstalled: boolean;
  aslInstalled?: boolean;
  qx18bInstalled?: boolean;
  analogReflectorInstalled?: boolean;
  dvReflectorsInstalled?: boolean;
  p25ReflectorInstalled?: boolean;
  ysfReflectorInstalled?: boolean;
  nxdnReflectorInstalled?: boolean;
  configWritable: boolean;
  systemTimezone?: string;
  demoMode?: boolean;
  tls?: TlsStatusInfo;
}

export type AslRxChannelType =
  | 'usrp'
  | 'dahdi-pseudo'
  | 'simpleusb'
  | 'simpleusb-allscan'
  | 'simpleusb-cmedia'
  | 'simpleusb-hotspotradio-duplex'
  | 'simpleusb-hotspotradio-pihat'
  | 'simpleusb-rim-lite-rt97l'
  | 'usbradio';

export type SimpleUsbProfile =
  | 'shari'
  | 'allscan-uci'
  | 'cmedia'
  | 'hotspotradio-duplex'
  | 'hotspotradio-pihat'
  | 'rim-lite-rt97l';

export type SimpleUsbChipModel =
  | 'CM108'
  | 'CM108AH'
  | 'CM108B'
  | 'CM119A'
  | 'CM119B';

export type AslDuplexMode = 0 | 1 | 2 | 3 | 4;

export type EchoLinkAnnounceMode = 1 | 2 | 3;

export interface EchoLinkConfig {
  enabled: boolean;
  callsign: string;
  password: string;
  nodeNumber: string;
  astNode: string;
  sysopName: string;
  qth: string;
  email: string;
  maxStations: number;
  rtcpTimeout: number;
  confMode: boolean;
  server1: string;
  server2: string;
  server3: string;
  erxGain: number;
  etxGain: number;
  eannMode: EchoLinkAnnounceMode;
  permit: string;
  deny: string;
}

export interface SimpleUsbNodeSettings {
  devstr: string;
  soundCardLabel?: string;
  chipModel?: SimpleUsbChipModel;
  operatingMode?: 'simplex' | 'duplex';
  hdwtype: number;
  rxboost: boolean;
  carrierfrom: 'no' | 'usb' | 'usbinvert' | 'pp' | 'ppinvert' | 'vox';
  ctcssfrom: 'no' | 'usb' | 'usbinvert' | 'pp' | 'ppinvert';
  txmixa: 'no' | 'voice' | 'tone' | 'composite' | 'auxvoice';
  txmixb: 'no' | 'voice' | 'tone' | 'composite' | 'auxvoice';
  invertptt: boolean;
  duplex: boolean;
  plfilter: boolean;
  deemphasis: boolean;
  preemphasis: boolean;
  echomode?: boolean;
  rxaudiodelay: number;
  rxondelay?: number;
  txoffdelay?: number;
  rxmixerset: number;
  txmixaset: number;
  txmixbset: number;
  clipledgpio?: number;
  legacyaudioscaling?: boolean;
}

export interface AslSoundCard {
  devstr: string;
  usbId: string;
  description: string;
  rawLine: string;
  assignedNodes?: string[];
}

export type SimpleUsbTuneParamKey =
  | 'rxmixerset'
  | 'txmixaset'
  | 'txmixbset'
  | 'rxboost'
  | 'preemphasis'
  | 'deemphasis'
  | 'plfilter'
  | 'carrierfrom'
  | 'ctcssfrom'
  | 'invertptt'
  | 'echomode'
  | 'txtesttone'
  | 'duplex'
  | 'rxaudiodelay'
  | 'rxondelay'
  | 'txoffdelay'
  | 'txmixa'
  | 'txmixb';

export type SimpleUsbSignalState = 'CLEAR' | 'KEYED' | 'UNKNOWN';

export interface SimpleUsbTuneSignals {
  cosInput: SimpleUsbSignalState;
  cosComposite: SimpleUsbSignalState;
  ctcssInput: SimpleUsbSignalState;
  ptt: SimpleUsbSignalState;
}

export interface SimpleUsbTuneRxLevel {
  raw: number;
  deviationKhz: number;
  percent: number;
  zone: 'idle' | 'low' | 'nominal' | 'hot' | 'clip';
}

export interface SimpleUsbDiscoveredNode {
  node: string;
  devstr: string;
  settings: SimpleUsbNodeSettings;
  configuredInSimpleUsbConf: boolean;
}

export interface SimpleUsbDiscoveredNodesResponse {
  available: boolean;
  mode: 'live-debian' | 'workbench';
  activeDevice: string | null;
  localNodes: string[];
  nodes: SimpleUsbDiscoveredNode[];
  filteredOutStanzas: string[];
  rawOutput: string;
  message: string;
}

export interface SimpleUsbTuneStatusResponse {
  available: boolean;
  mode: 'live-debian' | 'workbench';
  asteriskRunning: boolean;
  moduleLoaded: boolean;
  devices: string[];
  localNodes?: string[];
  filteredOutStanzas?: string[];
  activeDevice: string | null;
  settings: SimpleUsbNodeSettings | null;
  signals: SimpleUsbTuneSignals;
  echoMode: boolean;
  flashActive: boolean;
  pttKeyed: boolean;
  txSafetyRemainingSec: number;
  rawOutput: string;
  message: string;
}

export interface SimpleUsbTuneMeterResponse {
  available: boolean;
  polledAt: string;
  activeDevice: string | null;
  rxLevel: SimpleUsbTuneRxLevel;
  signals: SimpleUsbTuneSignals;
  flashActive: boolean;
  pttKeyed: boolean;
  txSafetyRemainingSec: number;
  rawMeterLine?: string;
  message?: string;
}

export interface SimpleUsbTuneActionResponse {
  ok: boolean;
  action?: string;
  param?: SimpleUsbTuneParamKey;
  appliedVia?: 'susb-cli' | 'simpleusb-reload' | 'console-sync';
  activeDevice: string | null;
  settings: SimpleUsbNodeSettings | null;
  signals?: SimpleUsbTuneSignals;
  echoMode?: boolean;
  flashActive?: boolean;
  pttKeyed?: boolean;
  txSafetyRemainingSec?: number;
  syncedToConsole?: boolean;
  rawOutput: string;
  message: string;
  error?: string;
}

export interface SimpleUsbBatchUpdateStepResult {
  param: SimpleUsbTuneParamKey;
  cliFlag?: string;
  value: string | number | boolean;
  commands: string[];
  applied: boolean;
  output: string;
}

export interface SimpleUsbBatchUpdateResponse {
  ok: boolean;
  activeDevice: string | null;
  steps: SimpleUsbBatchUpdateStepResult[];
  persistedToConf: boolean;
  updatedConfKeys: string[];
  syncedToConsole: boolean;
  settings: SimpleUsbNodeSettings | null;
  echoMode: boolean;
  pttKeyed: boolean;
  txSafetyRemainingSec: number;
  rawOutput: string;
  message: string;
  error?: string;
}

export interface AllStarNodeConfig {
  id: string;
  label?: string;
  nodeNumber: string;
  nodePassword: string;
  registrationServer: string;
  enableHttpRegistration: boolean;
  rxChannel: AslRxChannelType;
  usrpTxPort?: number;
  usrpRxPort?: number;
  simpleusb?: SimpleUsbNodeSettings;
  duplex: AslDuplexMode;
  linkToLink?: boolean;
  idRecording: string;
  disableId?: boolean;
  idTimeSec: number;
  politeIdMs: number;
  hangTimeMs: number;
  txTimeoutSec: number;
  /** Disable courtesy tone after unkey (`nounkeyct = 1`) to prevent ping-pong loops on simplex/repeater links */
  noUnkeyCt?: boolean;
  /** Hold off telemetry while RX/link activity is present (`holdofftelem = 1`) */
  holdoffTelem?: boolean;
  /** Link telemetry mode (`telemdefault`: 0 = off, 1 = on, 2 = local timed only) */
  telemDefault?: 0 | 1 | 2;
  statpostEnabled: boolean;
  statpostUrl: string;
  startupMacro?: string;
  lnkActEnable?: boolean;
  lnkActTime?: number;
  lnkActMacro?: string;
  lnkActTimerWarn?: string;
  managedByBridgeId?: string;
}

export type AslScheduleConnectMode = 'connect' | 'permanent-connect' | 'monitor' | 'permanent-monitor';
export type AslScheduleAfterAction = 'enable_lat' | 'disconnect' | 'none';
export type AslConnectionActionType =
  | 'connect'
  | 'permanent-connect'
  | 'monitor'
  | 'permanent-monitor'
  | 'disconnect'
  | 'permanent-disconnect'
  | 'disconnect-all'
  | 'lat-enable'
  | 'lat-disable';

export interface AslScheduledConnection {
  id: string;
  label?: string;
  enabled: boolean;
  /** 'local' (or omitted) = local server crontab; otherwise paired remote siteId synced via Satellite manifest */
  siteId?: string;
  siteName?: string;
  /** True on a Satellite server for schedules mirrored from the Primary Console */
  pushedFromPrimary?: boolean;
  localNode: string;
  targetNode: string;
  connectMode: AslScheduleConnectMode;
  /** 0 = Sunday .. 6 = Saturday */
  daysOfWeek: number[];
  hour: number;
  minute: number;
  /** Duration in minutes before triggering afterDurationAction (e.g. 60 = 1 hour) */
  durationMinutes: number;
  afterDurationAction: AslScheduleAfterAction;
  createdAt: string;
  updatedAt: string;
}

export interface AslConnectedPeer {
  nodeNumber: string;
  ipAddress?: string;
  direction: 'IN' | 'OUT' | 'LOCAL' | 'UNKNOWN';
  mode: string;
  elapsed: string;
  isKeyed: boolean;
  linkType?: 'AllStar' | 'EchoLink' | 'USRP' | 'Private';
  rawLine?: string;
}

export interface SatelliteAslNodeStatusReport {
  nodeNumber: string;
  label?: string;
  connectedNodes: AslConnectedPeer[];
  queryError?: string;
  polledAt: string;
}

export interface PendingRemoteAslCommand {
  id: string;
  siteId: string;
  localNode: string;
  targetNode?: string;
  action: AslConnectionActionType;
  createdAt: string;
  requestedBy: string;
}

export interface AslSyncSiteSummary {
  siteId: string;
  siteName: string;
  online: boolean;
  lastSeen: string | null;
  pollIntervalSec?: number;
  nodeCount: number;
  pendingAslCommandsCount: number;
}

export interface AslNodeConnectionStatus {
  nodeNumber: string;
  label: string;
  isPrivate: boolean;
  rxChannel: AslRxChannelType;
  siteId?: string;
  siteName?: string;
  isRemoteSite?: boolean;
  siteOnline?: boolean;
  siteLastSeen?: string | null;
  reportedAt?: string | null;
  pendingCommandsCount?: number;
  bridgeId?: string;
  bridgeName?: string;
  bridgeSlug?: string;
  bridgeEnabled?: boolean;
  startupMacro?: string;
  connectedNodes: AslConnectedPeer[];
  queryError?: string;
  rawOutput?: string;
}

export interface AslConnectionsResponse {
  available: boolean;
  polledAt: string;
  nodes: AslNodeConnectionStatus[];
  syncMode?: 'primary' | 'satellite';
  remoteSites?: AslSyncSiteSummary[];
  satellitePrimaryName?: string | null;
  satelliteConnectionStatus?: 'connected' | 'disconnected' | 'error';
  message?: string;
  error?: string;
}

export interface AslLoopConflictInfo {
  loopDetected: true;
  localNode: string;
  targetNode: string;
  requestedAction: AslConnectionActionType;
  reason: 'direct_or_indirect_link' | 'shared_hub_ring_loop' | 'local_sibling_bridge_loop';
  conflictingNode: string;
  chain: string[];
  chainDisplay: string;
  summary: string;
  localTreeCount: number;
  targetTreeCount: number;
  targetQueryStatus: 'ok' | 'timeout' | 'unavailable';
}

export type Qx18bPttMode = 'hid-evdev' | 'hidraw' | 'cm108-gpio' | 'vox';

export interface Qx18bConfig {
  enabled: boolean;
  enableAtBoot: boolean;
  targetType: 'asl-usrp' | 'analog-bridge' | 'custom';
  targetNodeNumber: string;
  targetBridgeId?: string;
  usrpHost: string;
  usrpTxPort: number; // Client sends audio to this remote/local port
  usrpRxPort: number; // Client listens for audio on this port
  callsign: string;
  dmrId: string;
  alsaInputDevice: string;
  alsaOutputDevice: string;
  pyAudioInIndex: number;
  pyAudioOutIndex: number;
  sampleRate: 8000 | 16000 | 48000;
  txGain: number; // 0.1 - 3.0
  rxGain: number; // 0.1 - 3.0
  pttMode: Qx18bPttMode;
  hidDevicePath: string;
  pttKeyCode: string;
  invertPtt: boolean;
  voxThreshold: number;
  txTimeoutSec: number;
  hangTimeMs: number;
  defaultMode: DigitalMode;
  defaultTalkgroup: string;
}

export interface Qx18bAudioDevice {
  alsaId: string;
  card: number;
  device: number;
  name: string;
  direction: 'input' | 'output' | 'duplex';
  isLikelyQx18b?: boolean;
}

export interface Qx18bInputDevice {
  path: string;
  name: string;
  type: 'evdev' | 'hidraw';
  isLikelyQx18b?: boolean;
}

export interface Qx18bDevicesResponse {
  available: boolean;
  audioInputs: Qx18bAudioDevice[];
  audioOutputs: Qx18bAudioDevice[];
  inputDevices: Qx18bInputDevice[];
  message: string;
}

export interface RemoteAslNodeEntry {
  id: string;
  nodeNumber: string;
  host: string;
  port: number;
  remoteNodeNumber?: string;
  context?: string;
  password?: string;
  comment?: string;
  enabled: boolean;
}

export interface AslFavoriteNode {
  id: string;
  nodeNumber: string;
  label: string;
  description?: string;
}

export interface AslSavedCommand {
  id: string;
  label: string;
  command: string;
  description?: string;
}

export interface AllStarConfig {
  nodeNumber: string;
  nodePassword: string;
  registrationServer: string;
  enableHttpRegistration: boolean;
  iaxPort: number;
  nodeLookupMethod?: AslNodeLookupMethod;
  managerAdminSecret?: string;
  rxChannel: AslRxChannelType;
  usrpTxPort?: number;
  usrpRxPort?: number;
  duplex: AslDuplexMode;
  idRecording: string;
  disableId?: boolean;
  idTimeSec: number;
  politeIdMs: number;
  hangTimeMs: number;
  txTimeoutSec: number;
  statpostEnabled: boolean;
  statpostUrl: string;
  startupMacro?: string;
  lnkActEnable?: boolean;
  lnkActTime?: number;
  lnkActMacro?: string;
  lnkActTimerWarn?: string;
  nodes?: AllStarNodeConfig[];
  remoteNodes?: RemoteAslNodeEntry[];
  scheduledConnections?: AslScheduledConnection[];
  favoriteNodes?: AslFavoriteNode[];
  savedCommands?: AslSavedCommand[];
  echolink: EchoLinkConfig;
}

export interface AslImportCandidate {
  node: AllStarNodeConfig;
  sourceFiles: string[];
  alreadyInConsole: boolean;
  isFactoryPlaceholder: boolean;
  hasPassword: boolean;
  simpleUsbMatchedStanza?: string;
}

export interface AslImportScanResult {
  mode: 'live-debian' | 'workbench';
  filesFound: string[];
  nodes: AslImportCandidate[];
  remoteNodes: RemoteAslNodeEntry[];
  iaxPort: number | null;
  managerAdminSecretFound: boolean;
  warnings: string[];
}

export interface AslImportApplyResponse {
  ok: boolean;
  importedCount: number;
  updatedCount: number;
  importedRemoteCount: number;
  iaxPortApplied?: number | null;
  managerSecretApplied?: boolean;
  backupDir?: string | null;
  cleanedFiles?: string[];
  deployResult?: DeployConfigResult | null;
  warnings: string[];
  allstar: AllStarConfig;
}

export interface AnalogReflectorAslBridge {
  id: string;
  node: string;
  address: string;
  rxPort: string;
  txPort: string;
  rights: number;
  amiUserName: string;
  amiSecret: string;
}

export interface AnalogReflectorAbBridge {
  id: string;
  name: string;
  address: string;
  rxPort: string;
  txPort: string;
  rights: number;
}

export type AnalogReflectorMode = DigitalMode | 'ASL';

export interface AnalogReflectorConfig {
  enableAtBoot?: boolean;
  nodeName: string;
  dmrID: string;
  abAddress: string;
  usrpTxPort: string;
  usrpRxPort: string;
  mobilePort: string;
  wsPort: string;
  keyDir: string;
  siteroot: string;
  logFileName: string;
  logLevel: string;
  disallowUnknownClients: boolean;
  brokerURL: string;
  rightsMask: string;
  autoMute: boolean;
  clientDebugMode: boolean;
  clientModes: string[];
  aslBridges: AnalogReflectorAslBridge[];
  abBridges: AnalogReflectorAbBridge[];
  activeMode?: AnalogReflectorMode;
  activeTalkgroup?: string;
  activeTalkgroupLabel?: string;
  activeAslNode?: string;
}

export interface P25ReflectorConfig {
  enableAtBoot: boolean;
  daemon: boolean;
  localHostNumber: string;
  port: number;
  idLookupName: string;
  idLookupTime: number;
  displayLevel: number;
  fileLevel: number;
  filePath: string;
  fileRoot: string;
  debug: boolean;
}

export interface P25ReflectorClient {
  callsign: string;
  address: string;
  port: number | null;
  connectedSince: string | null;
  lastSeen: string | null;
  timer: string | null;
  status: 'connected' | 'active';
}

export interface P25ReflectorClientsResponse {
  checkedAt: string;
  logFile: string | null;
  mode: 'live-debian' | 'workbench';
  clients: P25ReflectorClient[];
}

export interface YsfReflectorConfig {
  enableAtBoot: boolean;
  daemon: boolean;
  name: string;
  description: string;
  port: number;
  displayLevel: number;
  fileLevel: number;
  filePath: string;
  fileRoot: string;
  debug: boolean;
  blockListFile: string;
  blockListTime: number;
}

export type ReflectorType = 'YSF' | 'P25' | 'NXDN';

export interface ReflectorInstance {
  id: string;
  slug: string;
  type: ReflectorType;
  label: string;
  enableAtBoot: boolean;
  daemon: boolean;
  port: number;
  // YSF-specific
  ysfName?: string;
  ysfDescription?: string;
  blockListFile?: string;
  blockListTime?: number;
  // P25-specific
  localHostNumber?: string;
  // NXDN-specific
  nxdnTg?: string;
  // P25 & NXDN ID lookup
  idLookupName?: string;
  idLookupTime?: number;
  // Common logging & debug
  displayLevel: number;
  fileLevel: number;
  filePath: string;
  fileRoot: string;
  debug: boolean;
}

export interface ReflectorPortConflict {
  port: number;
  protocol: 'udp' | 'tcp';
  source: 'reflector' | 'dvswitch' | 'system';
  owner: string;
  detail: string;
  reflectorId?: string;
}

export interface ReflectorPortCheckResponse {
  port: number;
  available: boolean;
  conflicts: ReflectorPortConflict[];
  suggestedPort: number;
}

export interface ReflectorPortsOverviewResponse {
  checkedAt: string;
  mode: 'live-debian' | 'workbench';
  usedPorts: ReflectorPortConflict[];
  suggestedPorts: Record<ReflectorType, number>;
}

export interface ReflectorHeardEntry {
  id: string;
  reflectorId: string;
  reflectorLabel: string;
  reflectorType: ReflectorType;
  port: number;
  callsign: string;
  gateway: string | null;
  target: string | null;
  startedAt: string;
  endedAt: string | null;
  durationSec: number | null;
  active: boolean;
}

export interface ReflectorDashboardItem {
  reflector: ReflectorInstance;
  serviceUnit: string;
  serviceStatus: ServiceStatus;
  subState?: string;
  pid?: number | null;
  binaryInstalled?: boolean;
  diagnostic?: string | null;
  logOnly?: boolean;
  uptimeSec: number;
  logFile: string | null;
  connectedClients: P25ReflectorClient[];
  activeTransmission: ReflectorHeardEntry | null;
  lastHeard: ReflectorHeardEntry[];
}

export interface ReflectorDashboardResponse {
  checkedAt: string;
  mode: 'live-debian' | 'workbench';
  dvReflectorsInstalled: boolean;
  scannedLogFiles?: string[];
  summary: {
    totalReflectors: number;
    runningReflectors: number;
    totalConnectedClients: number;
    activeTransmissions: number;
  };
  items: ReflectorDashboardItem[];
  recentHeard: ReflectorHeardEntry[];
}

export type Sa818ToneMode = 'none' | 'ctcss' | 'dcs';
export type Sa818DcsPolarity = 'N' | 'I';

export interface Sa818Config {
  port: string;
  speed: number;
  band: 'UHF' | 'VHF';
  bandwidth: 0 | 1;
  rxFrequency: string;
  offset: string;
  squelch: number;
  toneMode: Sa818ToneMode;
  rxCtcss: string;
  txCtcss: string;
  rxDcsCode: string;
  rxDcsPolarity: Sa818DcsPolarity;
  txDcsCode: string;
  txDcsPolarity: Sa818DcsPolarity;
  tail: 'open' | 'close';
  volume: number;
  filterEmphasis: boolean;
  filterHighpass: boolean;
  filterLowpass: boolean;
}

export interface Sa818RadioConfig extends Sa818Config {
  id: string;
  label: string;
  aslNodeNumber: string;
  firmwareVersion?: string | null;
  lastProgrammedAt?: string | null;
}

export type Sa818PortKind = 'usb-serial' | 'gpio-uart' | 'hardware-serial';

export interface Sa818SerialPort {
  path: string;
  label: string;
  kind?: Sa818PortKind;
  target?: string | null;
  driver?: string | null;
  consoleConflict?: boolean;
}

export interface Sa818CommandResult {
  ok: boolean;
  executedAt: string;
  mode: 'live-debian' | 'workbench';
  commands: string[];
  output: string[];
  version?: string | null;
  error?: string;
}

export interface ConsoleSnapshot {
  host: HostEnvironment;
  station: StationIdentity;
  bridges: BridgeConfig[];
  allstar: AllStarConfig;
  sa818: Sa818Config;
  sa818Radios: Sa818RadioConfig[];
  qx18b: Qx18bConfig;
  analogReflector: AnalogReflectorConfig;
  p25Reflector: P25ReflectorConfig;
  ysfReflector: YsfReflectorConfig;
  reflectors: ReflectorInstance[];
  installer: InstallerOptions;
  modules: EnabledModulesConfig;
  sslProxy: SslProxyConfig;
  landingPage: LandingPageConfig;
  demoServer?: DemoServerConfig;
  webPyuc?: WebPyucConfig;
  portReservations?: PortBrokerReservation[];
  services: ServiceUnit[];
  heard: HeardEntry[];
  logs: LogEntry[];
}

export interface PortConflict {
  port: number;
  usages: { bridgeId: string; bridgeName: string; role: string }[];
}

// ============================================================================
// Announcement Manager & Multi-Site Sync Types
// ============================================================================

export type CourtesyToneType =
  | 'none'
  | 'soft_two_tone'
  | 'repeater_beep'
  | 'nws_weather'
  | 'custom';

export type NormalizationTarget = 'broadcast' | '-3dB' | '-6dB';

export type AnnouncementPlaybackMode = 'localplay' | 'playback';

export type AnnouncementExpirationAction = 'none' | 'disable' | 'delete';

export interface DiscoveredAslNode {
  node: string;
  slug: string;
  label?: string;
  sourceFile?: string;
  manual?: boolean;
}

export interface CompositeNodeTarget {
  /** Composite key: local:<node> or <siteId>:<node> */
  key: string;
  siteId: string;
  siteName: string;
  isLocal: boolean;
  nodeNumber: string;
  slug: string;
  label: string;
  online: boolean;
  lastSeen?: string | null;
  sourceFile?: string;
}

export type AnnouncementTtsEngine = 'piper' | 'kokoro';

export interface KokoroVoiceOption {
  id: string;
  name: string;
  locale: string;
  langCode: string;
  gender: 'Female' | 'Male';
  grade?: string;
}

export interface AnnouncementAudioItem {
  id: string;
  filename: string;
  title: string;
  sourceType: 'tts' | 'upload';
  ttsEngine?: AnnouncementTtsEngine;
  text?: string;
  voiceModel?: string;
  /** Piper TTS --length_scale phoneme duration multiplier (0.50 = faster, 1.00 = default, 2.00 = slower) */
  lengthScale?: number;
  /** Kokoro-82M speaking speed multiplier (0.50 = slower, 1.00 = default, 2.00 = faster) */
  kokoroSpeed?: number;
  durationSec: number;
  sizeBytes: number;
  createdAt: string;
  updatedAt: string;
  createdBy: string;
  normalized: boolean;
  normalizationTarget: NormalizationTarget;
  /** Output volume/gain adjustment in dB (-18 to +6 dB, 0 = unity) */
  volumeDb?: number;
  courtesyTone: CourtesyToneType;
  customToneFilename?: string;
  status: 'active' | 'disabled';
  sha256: string;
  hasWav: boolean;
  hasUlaw: boolean;
}

export interface AnnouncementSchedule {
  id: string;
  audioId: string;
  audioFilename: string;
  audioTitle: string;
  targetNodes: string[];
  playbackMode: AnnouncementPlaybackMode;
  scheduleType: 'recurring' | 'onetime';
  /** 0 = Sunday .. 6 = Saturday */
  daysOfWeek: number[];
  hour: number;
  minute: number;
  /** Full cron field expressions (e.g. minute "*\/30", hour "7-21/2", dom "*", month "*") */
  cronMinute?: string;
  cronHour?: string;
  cronDayOfMonth?: string;
  cronMonth?: string;
  oneTimeAt?: string | null;
  expiresAt?: string | null;
  expirationAction: AnnouncementExpirationAction;
  status: 'active' | 'disabled' | 'expired_disabled';
  lastRunAt?: string | null;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface PiperInstalledVoice {
  modelName: string;
  language: string;
  locale: string;
  voiceName: string;
  quality: 'x_low' | 'low' | 'medium' | 'high';
  sizeBytes: number;
  onnxPath: string;
  jsonPath: string;
  installedAt: string;
}

export interface PiperCatalogVoice {
  modelName: string;
  language: string;
  locale: string;
  languageLabel: string;
  voiceName: string;
  quality: 'x_low' | 'low' | 'medium' | 'high';
  sizeMb: number;
  onnxUrl: string;
  jsonUrl: string;
  installed?: boolean;
}

export interface RemoteSiteRegistration {
  siteId: string;
  siteName: string;
  pairingToken: string;
  manualNodes: DiscoveredAslNode[];
  discoveredNodes: DiscoveredAslNode[];
  online: boolean;
  lastSeen: string | null;
  lastSyncAt: string | null;
  syncState: 'synced' | 'pending' | 'offline';
  pendingCommandsCount: number;
  pollIntervalSec?: number;
  createdAt: string;
}

export interface SatelliteSyncConfig {
  primaryUrl: string;
  pairingToken: string;
  selectedLocalNodes: string[];
  pollIntervalSec: number;
  allowSelfSignedTls?: boolean;
  lastHeartbeatAt: string | null;
  lastManifestSyncAt: string | null;
  nextPollAt?: string | null;
  connectionStatus: 'connected' | 'disconnected' | 'error';
  lastError?: string | null;
  assignedSiteId?: string | null;
  assignedSiteName?: string | null;
}

export interface SyncActivityLogEntry {
  id: string;
  timestamp: string;
  level: 'INFO' | 'WARN' | 'ERROR';
  message: string;
}

export interface AnnouncementSyncConfig {
  mode: 'primary' | 'satellite';
  primaryPublicUrl: string;
  sites: RemoteSiteRegistration[];
  satellite: SatelliteSyncConfig;
  activityLog: SyncActivityLogEntry[];
}

export interface AnnouncementPlaybackResult {
  ok: boolean;
  audioFilename: string;
  playbackMode: AnnouncementPlaybackMode;
  executedLocal: Array<{ key: string; node: string; command: string; output: string }>;
  queuedRemote: Array<{ key: string; siteId: string; siteName: string; node: string; commandId: string }>;
  errors: string[];
}

export interface AnnouncementEngineStatus {
  isLiveMode: boolean;
  piperInstalled: boolean;
  piperPath: string | null;
  piperMethod: 'binary' | 'python-module' | 'none';
  kokoroInstalled: boolean;
  kokoroPythonPath: string | null;
  kokoroModelPath: string | null;
  kokoroVoicesPath: string | null;
  kokoroDir: string;
  kokoroReady: boolean;
  kokoroRuntimeError?: string | null;
  kokoroCpuSupported?: boolean;
  kokoroCpuModel?: string | null;
  kokoroCpuFlags?: string | null;
  kokoroCpuWarning?: string | null;
  espeakInstalled: boolean;
  espeakPath: string | null;
  ffmpegInstalled: boolean;
  soxInstalled: boolean;
  announcementsDir: string;
  announcementsDirWritable: boolean;
  installedVoicesCount: number;
  readyForLiveTts: boolean;
}

export interface AnnouncementStateResponse {
  mode: 'live-debian' | 'workbench';
  announcementsDir: string;
  piperVoicesDir: string;
  nodes: CompositeNodeTarget[];
  localDiscoveredNodes: DiscoveredAslNode[];
  announcements: AnnouncementAudioItem[];
  schedules: AnnouncementSchedule[];
  customTones: string[];
  sync: AnnouncementSyncConfig;
  canManageSync: boolean;
  canUseCustomNode: boolean;
  engineStatus?: AnnouncementEngineStatus;
}

export interface SystemHealthMetrics {
  sampledAt: string;
  uptimeSec: number;
  cpu: {
    usagePct: number;
    loadAvg1m: number;
    loadAvg5m: number;
    loadAvg15m: number;
    cores: number;
    tempC: number | null;
    tempSource: string | null;
  };
  memory: {
    totalBytes: number;
    usedBytes: number;
    freeBytes: number;
    usedPct: number;
  };
  disk: {
    mountPoint: string;
    totalBytes: number;
    usedBytes: number;
    freeBytes: number;
    usedPct: number;
  };
  network: {
    interfaceName: string | null;
    rxBytesPerSec: number;
    txBytesPerSec: number;
    totalBytesPerSec: number;
    totalRxBytes: number;
    totalTxBytes: number;
  };
}

export type BackupScope =
  | 'allstarlink'
  | 'dvswitch'
  | 'piper-announcements'
  | 'dvswitch-console';

export type BackupTrigger = 'manual' | 'auto' | 'pre-restore' | 'uploaded' | 'usb' | 'gdrive';

export interface BackupCategoryCounts {
  allstarlink: number;
  dvswitch: number;
  'piper-announcements': number;
  'dvswitch-console': number;
}

export interface BackupSettings {
  autoBackupOnChange: boolean;
  maxAutoBackups: number;
  autoCopyToGoogleDrive?: boolean;
  googleDriveRemote?: string;
  googleDriveFolder?: string;
}

export interface BackupRecord {
  filename: string;
  createdAt: string;
  trigger: BackupTrigger;
  label: string;
  reason: string;
  stationCallsign: string;
  hostname: string;
  mode: 'live-debian' | 'workbench';
  sizeBytes: number;
  fileCount: number;
  scopes: BackupScope[];
  categoryCounts: BackupCategoryCounts;
  piperVoiceModels: string[];
  sha256: string;
}

export interface BackupListResponse {
  backupDir: string;
  mode: 'live-debian' | 'workbench';
  settings: BackupSettings;
  lastAutoBackupAt: string | null;
  backups: BackupRecord[];
}

export interface BackupRestoreResult {
  ok: boolean;
  filename: string;
  safetyBackupFilename: string | null;
  restoredScopes: BackupScope[];
  restoredFiles: string[];
  skippedFiles: string[];
  warnings: string[];
  reloadedServices: string[];
}

export interface UsbFat32BackupFile {
  filename: string;
  sizeBytes: number;
  modifiedAt: string;
}

export interface UsbFat32Drive {
  device: string;
  label: string;
  uuid: string;
  fsType: string;
  sizeBytes: number;
  model: string;
  vendor: string;
  mountPoint: string | null;
  mounted: boolean;
  backupFolder: string;
  existingBackups: UsbFat32BackupFile[];
}

export interface UsbScanResponse {
  scannedAt: string;
  mode: 'live-debian' | 'workbench';
  drives: UsbFat32Drive[];
  note?: string;
}

export interface GoogleDriveBackupFile {
  name: string;
  sizeBytes: number;
  modifiedTime: string;
}

export interface GoogleDriveStatusResponse {
  checkedAt: string;
  mode: 'live-debian' | 'workbench';
  rcloneInstalled: boolean;
  rcloneVersion: string | null;
  configuredRemotes: string[];
  activeRemote: string;
  folderName: string;
  connected: boolean;
  files: GoogleDriveBackupFile[];
  note?: string;
}

export interface GoogleDriveAuthSession {
  sessionId: string;
  googleAuthUrl: string;
  remoteName: string;
  folderName: string;
  expiresInSeconds: number;
}

export interface BackupRequiredComponent {
  key: string;
  label: string;
  category: BackupScope;
  installed: boolean;
  reason: string;
}

export interface BackupRequiredVoice {
  modelName: string;
  installed: boolean;
  inOfficialCatalog: boolean;
}

export interface BackupMissingServicesReport {
  filename: string;
  checkedAt: string;
  mode: 'live-debian' | 'workbench';
  requiredComponents: BackupRequiredComponent[];
  missingComponents: BackupRequiredComponent[];
  requiredVoices: BackupRequiredVoice[];
  missingVoices: BackupRequiredVoice[];
  allInstalled: boolean;
}

export interface BackupInstallMissingJob {
  status: 'idle' | 'running' | 'completed' | 'failed';
  filename: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  currentStep: string;
  totalSteps: number;
  completedSteps: number;
  installedComponents: string[];
  installedVoices: string[];
  failedItems: string[];
  logs: string[];
}

// ============================================================================
// Modular Setup (Modules 1-6), Caddy SSL (Port 443) & Public Landing Page Types
// ============================================================================

export interface EnabledModulesConfig {
  /** Module 1.a: Standard-port HTTPS (443/80 via Caddy, FQDN or IP, no port in URL) */
  webuiSsl: boolean;
  /** Module 1.b: Public Personal or Ham Radio Club landing page with operator login */
  landingPage: boolean;
  /** Module 2: AllStarLink 3 Configuration, Connections, SA818 & QX-18B */
  asl3: boolean;
  /** Module 3.a: DVSwitch Analog_Bridge, MMDVM_Bridge, Analog_Reflector & Audio Monitor */
  dvswitchAnalogBridges: boolean;
  /** Module 3.b: DVSwitch Reflectors (YSF, P25, NXDN Reflectors & Dashboard) */
  dvswitchReflectors: boolean;
  /** Module 3.c: Standalone DVSwitch USRP Client (Web pyUC) under its dedicated Service Group */
  webPyuc?: boolean;
  /** Module 4: Piper & Kokoro-82M TTS Announcement Manager */
  ttsAnnouncements: boolean;
  /** Module 5: Master & Remote Multi-Site Sync (Announcements & ASL Connections) */
  masterRemoteSync: boolean;
  /** Module 6: Local / USB / Google Drive Backup & Restore */
  backupRestore: boolean;
  /** Module 7: Remote Control (Reverse HTTPS Web Console & SSH Tunnel to Satellites) */
  remoteControl: boolean;
  /** Module 8: Weather & Hazard Alerts (Live NOAA/NWS Alerts, SayAlert & Tailmessage) */
  weatherAlerts: boolean;
  /** Module 9: Internal PBX (Local SIP Extensions via Asterisk PJSIP — No PSTN/Trunks) */
  pbx?: boolean;
  /** True once admin has acknowledged/configured module selection (or skipped full installer) */
  existingStackMode?: boolean;
}

export type SslProxyMode = 'fqdn' | 'ip';

export interface SslProxyConfig {
  enabled: boolean;
  mode: SslProxyMode;
  /** Domain name (e.g. repeater.k1abc.org) when mode='fqdn', or IPv4/IPv6 when mode='ip' */
  host: string;
  /** Optional ACME / Let's Encrypt email for certificate expiry notices */
  email: string;
  /** Redirect HTTP (port 80) -> HTTPS (port 443) */
  httpRedirect: boolean;
  /** Allow automatic installation of Caddy package on Debian when applying */
  autoInstallCaddy: boolean;
  lastAppliedAt: string | null;
  lastError: string | null;
}

export interface SslPortListener {
  port: number;
  process: string;
  address: string;
  isCaddy: boolean;
}

export interface HostModulesDetection {
  mode: 'live-debian' | 'workbench';
  asl3Installed: boolean;
  dvswitchAnalogBridgeInstalled: boolean;
  dvswitchMmdvmBridgeInstalled: boolean;
  dvswitchReflectorsInstalled: boolean;
  piperInstalled: boolean;
  kokoroInstalled: boolean;
  caddyInstalled: boolean;
  caddyServiceStatus: 'running' | 'stopped' | 'not-installed' | 'unknown';
  portConflicts: SslPortListener[];
  localIp: string;
  backendPort: number;
}

export interface SslCaddyStatusResponse {
  config: SslProxyConfig;
  detection: HostModulesDetection;
  caddyfilePreview: string;
  recommendedUrl: string;
}

export interface SslCaddyApplyResult {
  ok: boolean;
  mode: 'live-debian' | 'workbench';
  config: SslProxyConfig;
  caddyfile: string;
  recommendedUrl: string;
  message: string;
  steps: string[];
  error?: string;
}

export type DemoServerRunUser = 'www-data' | 'nobody';
export type DemoServerBindHost = '0.0.0.0' | '127.0.0.1';

export interface DemoServerConfig {
  enabled: boolean;
  port: number;
  bindHost: DemoServerBindHost;
  domain: string;
  runAsUser: DemoServerRunUser;
  openFirewallPort: boolean;
  lastAppliedAt: string | null;
  lastError: string | null;
}

export interface DemoServerStatusResponse {
  config: DemoServerConfig;
  serviceUnit: string;
  serviceInstalled: boolean;
  serviceStatus: 'running' | 'stopped' | 'error' | 'not-installed';
  subState: string;
  pid: number | null;
  uptimeSec: number;
  mode: 'live-debian' | 'workbench';
  localIp: string;
  livePort: number;
  liveHttpsPort: number;
  demoUrl: string;
  unitFilePreview: string;
  caddyBlockPreview: string;
  manualCommands: string;
}

export interface DemoServerApplyResult {
  ok: boolean;
  message: string;
  steps: string[];
  status: DemoServerStatusResponse;
  error?: string;
}

export type LandingPageMode = 'personal' | 'club';
export type PublicDefaultView = 'dashboard' | 'info';

export interface LandingInfoBlock {
  id: string;
  title: string;
  body: string;
}

export interface LandingRepeaterEntry {
  id: string;
  label: string;
  frequency: string;
  offset: string;
  tone: string;
  mode: string;
  nodeNumber: string;
  location: string;
  notes: string;
}

export interface LandingNetEntry {
  id: string;
  name: string;
  schedule: string;
  frequencyOrNode: string;
  netControl: string;
  notes: string;
}

export interface LandingLinkEntry {
  id: string;
  label: string;
  url: string;
  description: string;
}

export interface LandingPageConfig {
  enabled: boolean;
  mode: LandingPageMode;
  defaultPublicView: PublicDefaultView;
  dashboardEnabled: boolean;
  /** Optional dedicated public dashboard hostname (e.g. dash.ke6upi.com) */
  dashboardDomain: string;
  dashboardTitle: string;
  /** Editable notice/announcement strip shown on the public dashboard */
  dashboardBanner: string;
  showLiveBridges: boolean;
  showLastHeard: boolean;
  showAslConnections: boolean;
  showReflectors: boolean;
  /** Opt-in RX-only public audio monitor on the Public Dashboard (disabled by default) */
  publicAudioMonitorEnabled: boolean;
  /** Specific bridge IDs allowed for public RX listening (empty = all enabled bridges when monitor is enabled) */
  publicAudioMonitorBridgeIds: string[];
  /** Hard per-session listening timeout in minutes (default 10) */
  publicAudioMonitorTimeoutMin: number;
  /** Maximum concurrent public audio listeners across all bridges (default 5) */
  publicAudioMonitorMaxListeners: number;
  /** Require visitors to enter a Callsign or Name before starting public RX audio (default true) */
  publicAudioMonitorRequireName: boolean;
  refreshIntervalSec: number;
  siteTitle: string;
  callsign: string;
  tagline: string;
  location: string;
  gridSquare: string;
  aboutHeading: string;
  aboutText: string;
  meetingInfo: string;
  contactEmail: string;
  websiteUrl: string;
  showLiveStatus: boolean;
  infoBlocks: LandingInfoBlock[];
  repeaters: LandingRepeaterEntry[];
  nets: LandingNetEntry[];
  links: LandingLinkEntry[];
}

export interface PublicLandingLiveSummary {
  aslNodeCount: number;
  aslNodes: Array<{ nodeNumber: string; label: string }>;
  bridgeCount: number;
  bridgeModes: string[];
  reflectorCount: number;
  reflectors: Array<{ label: string; type: string; port: number }>;
}

export interface PublicLandingResponse {
  enabled: boolean;
  landing: LandingPageConfig;
  needsSetup: boolean;
  demoMode?: boolean;
  liveDemoUrl?: string | null;
  liveDemoPort?: number | null;
  liveSummary: PublicLandingLiveSummary | null;
}

export interface PublicDashboardBridge {
  id: string;
  name: string;
  mode: string;
  state: 'idle' | 'rx' | 'tx' | 'transcoding';
  activeCallsign: string | null;
  activeTalkgroup: string | null;
  activeDurationSec: number;
  rxLevelDb: number;
  txLevelDb: number;
  audioMonitorAllowed?: boolean;
}

export interface PublicDashboardHeard {
  id: string;
  timestamp: string;
  callsign: string;
  mode: string;
  target: string;
  durationSec: number;
  bridgeName: string;
}

export interface PublicDashboardAslPeer {
  nodeNumber: string;
  direction: string;
  mode: string;
  elapsed: string;
}

export interface PublicDashboardAslNode {
  nodeNumber: string;
  label: string;
  connectedCount: number;
  connectedNodes: PublicDashboardAslPeer[];
}

export interface PublicDashboardReflector {
  id: string;
  label: string;
  type: string;
  port: number;
  status: 'running' | 'stopped' | 'error';
  connectedCount: number;
  connectedClients: string[];
  activeCallsign: string | null;
  lastHeard: Array<{
    callsign: string;
    target?: string;
    timestamp: string;
    durationSec?: number;
  }>;
}

export interface PublicAudioPublicListener {
  id: string;
  name: string;
  bridgeName: string;
  startedAt: string;
}

export interface PublicDashboardAudioMonitorInfo {
  enabled: boolean;
  timeoutSec: number;
  maxListeners: number;
  activeListeners: number;
  requireListenerName: boolean;
  allowedBridgeIds: string[];
  allowedBridges?: Array<{ id: string; name: string; mode: string }>;
  listeners?: PublicAudioPublicListener[];
}

export interface PublicAudioAdminActiveListener {
  id: string;
  name: string;
  ip: string;
  bridgeId: string;
  bridgeName: string;
  startedAt: string;
  expiresAt: string;
}

export interface PublicAudioLogEntry {
  id: string;
  name: string;
  ip: string;
  bridgeId: string;
  bridgeName: string;
  connectedAt: string;
  disconnectedAt: string | null;
  durationSec: number;
  status: 'active' | 'disconnected' | 'timeout' | 'kicked' | 'blocked' | 'disabled';
}

export interface PublicAudioBlockEntry {
  id: string;
  type: 'ip' | 'callsign';
  value: string;
  reason: string;
  blockedAt: string;
  blockedBy: string;
}

export interface PublicAudioAdminResponse {
  retentionDays: number;
  activeListeners: PublicAudioAdminActiveListener[];
  logs: PublicAudioLogEntry[];
  blocked: PublicAudioBlockEntry[];
}

export interface PublicDashboardWeatherAlert {
  id: string;
  source: WeatherAlertSource;
  event: string;
  severity: WeatherAlertSeverity;
  headline: string;
  description: string;
  instruction: string;
  areaDesc: string;
  senderName: string;
  effective: string | null;
  expires: string | null;
  injected: boolean;
  magnitude?: number | null;
  depthKm?: number | null;
  distanceMiles?: number | null;
  acres?: number | null;
  percentContained?: number | null;
}

export interface PublicDashboardResponse {
  enabled: boolean;
  polledAt: string;
  mode: 'live-debian' | 'workbench';
  refreshIntervalSec: number;
  bridges: PublicDashboardBridge[];
  heard: PublicDashboardHeard[];
  aslNodes: PublicDashboardAslNode[];
  reflectors: PublicDashboardReflector[];
  publicAudioMonitor?: PublicDashboardAudioMonitorInfo;
  weatherAlerts?: PublicDashboardWeatherAlert[];
}

export type UfwProto = 'tcp' | 'udp';

export interface UfwExpectedRule {
  id: string;
  portSpec: string;
  proto: UfwProto;
  service: string;
  category: 'system' | 'webui' | 'asl3' | 'dvswitch' | 'reflectors' | 'pbx';
  reason: string;
  comment: string;
  status: 'open' | 'missing';
  matchedRuleNum: number | null;
  protected?: boolean;
}

export interface UfwActiveRule {
  num: number;
  to: string;
  action: string;
  from: string;
  comment: string;
  raw: string;
  isV6: boolean;
}

export interface UfwStatusResponse {
  mode: 'live-debian' | 'workbench';
  checkedAt: string;
  installed: boolean;
  active: boolean;
  defaultIncoming: string;
  defaultOutgoing: string;
  sshPorts: number[];
  expectedRules: UfwExpectedRule[];
  activeRules: UfwActiveRule[];
  openCount: number;
  missingCount: number;
  rawStatus: string;
  warning?: string;
}

export interface UfwActionResult {
  ok: boolean;
  message: string;
  steps: string[];
  status: UfwStatusResponse;
  error?: string;
}

// ============================================================================
// Module 7: Remote Control (Reverse HTTPS Console & SSH Tunnel) Types
// ============================================================================

export interface RemoteControlSatelliteSettings {
  allowRemoteHttps: boolean;
  allowRemoteSsh: boolean;
  sshPort: number;
}

export interface RemoteControlSiteEntry {
  siteId: string;
  siteName: string;
  /** Sync heartbeat online status from Master/Remote Sync */
  syncOnline: boolean;
  /** True when the Satellite has an active outbound reverse WebSocket tunnel to this Primary */
  tunnelConnected: boolean;
  tunnelConnectedAt: string | null;
  lastHeartbeatAt: string | null;
  remoteHostname: string | null;
  remotePlatform: string | null;
  allowRemoteHttps: boolean;
  allowRemoteSsh: boolean;
  sshPort: number;
  localConsolePort: number | null;
  activeHttpChannels: number;
  activeSshSessions: number;
  nodeCount: number;
  nodeNumbers: string[];
}

export interface RemoteControlAuditEntry {
  id: string;
  timestamp: string;
  level: 'INFO' | 'WARN' | 'ERROR';
  siteId?: string;
  siteName?: string;
  message: string;
}

export interface RemoteControlStatusResponse {
  mode: 'primary' | 'satellite';
  moduleEnabled: boolean;
  hostMode: 'live-debian' | 'workbench';
  /** Populated on Primary: all registered Satellite servers merged with live reverse tunnel status */
  sites: RemoteControlSiteEntry[];
  /** Populated on Satellite: outbound reverse tunnel connection status to Primary */
  satelliteTunnel: {
    status: 'connected' | 'connecting' | 'disconnected' | 'error' | 'disabled';
    primaryUrl: string;
    assignedSiteName: string | null;
    connectedAt: string | null;
    lastError: string | null;
    activeHttpChannels: number;
    activeSshSessions: number;
    settings: RemoteControlSatelliteSettings;
  };
  auditLog: RemoteControlAuditEntry[];
}

export interface RemoteControlHttpsSessionResponse {
  ok: boolean;
  siteId: string;
  siteName: string;
  proxyPath: string;
  launchUrl: string;
  expiresInSec: number;
}

export interface RemoteControlSshTicketResponse {
  ok: boolean;
  siteId: string;
  siteName: string;
  ticket: string;
  wsPath: string;
  expiresInSec: number;
}

export interface WebPyucServiceGroupUnitStatus {
  unit: string;
  label: string;
  shortLabel: string;
  status: ServiceStatus;
  loadState?: string;
  uptimeSec: number;
  memoryMb: number;
  pid?: number;
}

export type WebPyucMode = 'ASL' | 'DMR' | 'YSF' | 'P25' | 'NXDN' | 'DSTAR';

export interface WebPyucConfig {
  enabled: boolean;
  /** Exclusive local ASL3 USRP node assigned to Web pyUC (default '1801') */
  aslNodeNumber: string;
  /** ASL3 USRP TX port (Asterisk sends audio out here; Web pyUC listens here, default 34801) */
  usrpTxPort: number;
  /** ASL3 USRP RX port (Asterisk listens here; Web pyUC transmits here, default 32801) */
  usrpRxPort: number;
  /** Standalone operating mode (independent of Analog_Bridge cross-mode instances) */
  activeMode: WebPyucMode;
  /** Standalone active talkgroup / reflector / ASL node target */
  activeTalkgroup: string;
  activeTalkgroupLabel: string;
  /** Standalone DMR network settings for Web pyUC's isolated mmdvm_bridge.service */
  dmrMasterAddress: string;
  dmrMasterPort: number;
  dmrMasterPassword: string;
  dmrTimeslot: 1 | 2;
  dmrColorCode: number;
  /** Standalone vocoder settings for Web pyUC's isolated analog_bridge.service */
  vocoderEngine: 'md380-emu' | 'ambe3000-usb' | 'ambe-server';
  vocoderPort: number;
  /** Unique amateur frequencies (Hz) reported to BrandMeister in [Info] RXFrequency/TXFrequency */
  rxFrequency?: number;
  txFrequency?: number;
  /** Optional callsign / DMR ID override for Web pyUC */
  callsignOverride?: string;
  dmrIdOverride?: string;
  /** Standalone audio gains (dB) */
  rxAudioGain: number;
  txAudioGain: number;
}

export interface WebPyucServiceGroupStatus {
  targetUnit: string;
  aslNodeNumber: string;
  aslNodeConfigured: boolean;
  aslUsrpTxPort: number;
  aslUsrpRxPort: number;
  active: boolean;
  runningCount: number;
  totalCount: number;
  installedCount: number;
  timeoutSec: number;
  remainingSec: number | null;
  lastActivityAt: string | null;
  lastActivityReason: string | null;
  startedAt: string | null;
  lastAutoStoppedAt: string | null;
  lastStopReason: string | null;
  units: WebPyucServiceGroupUnitStatus[];
}

// ============================================================================
// Module 8: Weather & Hazard Alerts (Integrated NWS Engine)
// ============================================================================

export type WeatherAlertSeverity = 'Extreme' | 'Severe' | 'Moderate' | 'Minor' | 'Unknown';

export type WeatherAlertSource = 'nws' | 'usgs' | 'nifc';

export type WeatherAlertZoneType = 'county' | 'forecast' | 'fire';

export interface WeatherAlertZone {
  code: string; // NWS UGC code, e.g. CAC065 or CAZ048
  name: string;
  state: string;
  type: WeatherAlertZoneType;
  enabled: boolean;
}

export interface WeatherAlertItem {
  id: string;
  source?: WeatherAlertSource;
  event: string;
  severity: WeatherAlertSeverity;
  urgency: string;
  certainty: string;
  headline: string;
  description: string;
  instruction: string;
  areaDesc: string;
  affectedZones: string[];
  senderName: string;
  onset: string | null;
  effective: string | null;
  expires: string | null;
  ends: string | null;
  status: string;
  messageType: string;
  injected: boolean;
  firstSeenAt: string;
  lastAnnouncedAt: string | null;
  broadcastCount?: number;
  // USGS Earthquake & NIFC WFIGS Wildfire incident telemetry
  magnitude?: number | null;
  depthKm?: number | null;
  distanceMiles?: number | null;
  acres?: number | null;
  percentContained?: number | null;
  detailUrl?: string | null;
}

export type WeatherAlertLogKind =
  | 'poll'
  | 'sayalert'
  | 'allclear'
  | 'tailmessage'
  | 'inject'
  | 'broadcast'
  | 'forecast'
  | 'system';

export type DailyForecastTarget = 'next_day_full' | 'next_day_daytime';

export interface DailyWeatherForecastConfig {
  enabled: boolean;
  latitude: number | null;
  longitude: number | null;
  locationLabel: string;
  cachedGridId: string | null;
  cachedGridX: number | null;
  cachedGridY: number | null;
  cachedForecastUrl: string | null;
  cachedCoordsKey: string | null;
  target: DailyForecastTarget;
  /** 24-hour HH:MM local broadcast time (default "19:05") */
  time: string;
  /** Days of week: 0 = Sun .. 6 = Sat (default all 7 days) */
  daysOfWeek: number[];
  /** Optional pre-forecast soft intro chime toggle */
  courtesyToneEnabled: boolean;
  /** Soft intro chime style (distinct from severe weather NWS emergency attention tone) */
  courtesyTone: 'soft_two_tone' | 'repeater_beep' | 'none';
  /** Optional custom spoken prefix prepended before the daily forecast intro */
  prefixText: string;
}

export interface DailyForecastPeriodSummary {
  name: string;
  startTime: string;
  isDaytime: boolean;
  temperature: number | null;
  temperatureUnit: string;
  windSpeed: string;
  windDirection: string;
  shortForecast: string;
  detailedForecast: string;
}

export interface DailyForecastStatusSummary {
  lastRunAt: string | null;
  lastStatus: 'idle' | 'ok' | 'error' | 'retrying';
  lastError: string | null;
  nextScheduledAt: string | null;
  lastAudioFilename: string | null;
  lastScript: string | null;
  lastGridLabel: string | null;
  lastLocationLabel: string | null;
  lastPeriods: DailyForecastPeriodSummary[];
}

export interface WeatherAlertLogEntry {
  id: string;
  timestamp: string;
  level: 'INFO' | 'WARN' | 'ERROR';
  kind: WeatherAlertLogKind;
  message: string;
  nodes?: string[];
  event?: string;
  audioFilename?: string;
}

export interface WeatherAlertsConfig {
  enabled: boolean;
  pollIntervalSec: number;
  zones: WeatherAlertZone[];
  // USGS Earthquakes (above magnitude & within distance radius of Station Lat/Lon)
  earthquakesEnabled: boolean;
  earthquakeMinMagnitude: number;
  earthquakeMaxRadiusMiles: number;
  earthquakeLookbackHours: number;
  // NIFC WFIGS Wildfire Incidents (active fire perimeters, not NWS Red Flag warnings)
  wildfiresEnabled: boolean;
  wildfireMaxRadiusMiles: number;
  wildfireMinAcres: number;
  wildfireMaxContainmentPct: number;
  wildfireIncludePrescribed: boolean;
  targetNodes: string[];
  playbackMode: AnnouncementPlaybackMode;
  sayAlert: boolean;
  alertRepeatIntervalMin: number;
  maxBroadcastsPerAlert: number;
  sayAllClear: boolean;
  allClearText: string;
  alertPrefixText: string;
  sayCountyNames: boolean;
  sayAlertSuffix: boolean;
  alertSuffixText: string;
  /** Group multiple new alerts for the same area/zone into one combined TTS broadcast (default: true) */
  groupAlertsByArea: boolean;
  /** When true, read full alert descriptions sequentially in grouped broadcasts; when false, read concise event, severity, and expiration time */
  includeFullDescriptionsInGrouped: boolean;
  /** Optional debounce buffer in seconds (0 = immediate, default 15) to batch staggered NWS CAP updates before broadcasting */
  groupDebounceSec: number;
  tailmessageEnabled: boolean;
  tailmessageIntervalMin: number;
  tailmessageQuietHoursEnabled?: boolean;
  tailmessageQuietHoursStart?: string;
  tailmessageQuietHoursEnd?: string;
  minSeverity: WeatherAlertSeverity;
  maxAlerts: number;
  blockedEvents: string[];
  priorityEvents: string[];
  quietHoursEnabled: boolean;
  quietHoursStart: string;
  quietHoursEnd: string;
  overrideQuietHoursForExtreme: boolean;
  ttsEngine: AnnouncementTtsEngine;
  voiceModel: string;
  lengthScale: number;
  kokoroSpeed: number;
  courtesyTone: CourtesyToneType;
  normalized: boolean;
  normalizationTarget: NormalizationTarget;
  /** Output alert audio volume/gain adjustment in dB (-18 to +6 dB, 0 = unity) */
  volumeDb: number;
  exportStatusJson: boolean;
  showOnPublicDashboard: boolean;
  /** Scheduled Daily Weather Forecast (NWS gridpoint forecast broadcast) */
  dailyForecast: DailyWeatherForecastConfig;
}

export interface WeatherAlertLocalNodeOption {
  nodeNumber: string;
  label: string;
}

export interface WeatherAlertTtsVoiceOption {
  id: string;
  label: string;
  engine: AnnouncementTtsEngine;
  installed: boolean;
}

export interface WeatherAlertsStateResponse {
  config: WeatherAlertsConfig;
  activeAlerts: WeatherAlertItem[];
  sourceCounts?: {
    nws: number;
    usgs: number;
    nifc: number;
  };
  feedErrors?: {
    nws: string | null;
    usgs: string | null;
    nifc: string | null;
  };
  injectedCount: number;
  lastPollAt: string | null;
  nextPollAt: string | null;
  lastPollStatus: 'idle' | 'ok' | 'error';
  lastPollError: string | null;
  lastTailmessageAt: string | null;
  tailmessageAudioFilename: string | null;
  lastBroadcastAudioFilename: string | null;
  inQuietHours: boolean;
  inTailmessageQuietHours?: boolean;
  effectiveTimeZone?: string;
  dailyForecastStatus?: DailyForecastStatusSummary;
  hostMode: 'live-debian' | 'workbench';
  demoMode: boolean;
  stationCallsign: string;
  stationLocation: string;
  stationLatitude: number;
  stationLongitude: number;
  localNodes: WeatherAlertLocalNodeOption[];
  /** Null when caller has unrestricted local ASL3 node access; otherwise strict list of permitted local ASL3 node numbers */
  restrictedToNodes: string[] | null;
  ttsCapabilities: {
    piperReady: boolean;
    kokoroReady: boolean;
    espeakReady: boolean;
    voices: WeatherAlertTtsVoiceOption[];
  };
  logs: WeatherAlertLogEntry[];
}

// ============================================================================
// Module 9: Internal PBX (Local SIP Phone Extensions — No PSTN / No Trunks)
// ============================================================================

export type PbxTransport = 'udp' | 'tcp';

export interface PbxExtension {
  id: string;
  /** 3–5 digit internal extension number (e.g. "1001") */
  extension: string;
  /** Operator amateur radio callsign (e.g. "KE6UPI") */
  callsign: string;
  /** Operator display name (e.g. "John Smith" or "Shack Desk") */
  name: string;
  /** SIP PJSIP authentication password */
  secret: string;
  /** SIP signaling transport */
  transport: PbxTransport;
  /** Allowed audio codecs (e.g. ulaw, alaw, g722) */
  codecs: string[];
  /** Simultaneous phone/softphone registrations allowed per extension (1–5) */
  maxContacts: number;
  /** Enable/disable extension in generated Asterisk config */
  enabled: boolean;
  /** Optional device or location note */
  notes: string;
  createdAt: string;
  updatedAt: string;
}

export interface PbxConfig {
  /** Master enable for the Internal PBX dialplan & PJSIP stack */
  enabled: boolean;
  /** SIP signaling port (default 5060) */
  sipPort: number;
  /** Also expose TCP SIP signaling on sipPort in addition to UDP */
  enableTcp: boolean;
  /** Start of RTP media UDP port range (default 10000) */
  rtpStartPort: number;
  /** End of RTP media UDP port range (default 20000) */
  rtpEndPort: number;
  /** Ring timeout in seconds for internal extension calls (10–120) */
  ringTimeoutSec: number;
  /** Optional source IPv4/CIDR restriction when opening UFW rules ("any" or e.g. "192.168.1.0/24") */
  allowSourceCidr: string;
  /** Optional public IP/FQDN for PJSIP NAT signaling & media (leave empty for LAN-only) */
  externalAddress: string;
  /** Comma-separated local RFC1918 subnets for PJSIP NAT detection */
  localNet: string;
  /** Hard invariant: strictly internal PBX — PSTN & external trunks are permanently disabled */
  outboundTrunksDisabled: true;
}

export interface PbxExtensionRegistration {
  extension: string;
  status: 'registered' | 'offline' | 'unknown';
  contactUri: string | null;
  rttMs: number | null;
  userAgent: string | null;
}

export interface PbxUfwPortStatus {
  portSpec: string;
  proto: UfwProto;
  label: string;
  comment: string;
  open: boolean;
  matchedRuleNum: number | null;
  from: string;
}

export interface PbxStateResponse {
  config: PbxConfig;
  extensions: PbxExtension[];
  registrations: Record<string, PbxExtensionRegistration>;
  hostMode: 'live-debian' | 'workbench';
  demoMode: boolean;
  hostIp: string;
  asteriskRunning: boolean;
  pjsipLoaded: boolean;
  lastAppliedAt: string | null;
  lastApplyError: string | null;
  ufw: {
    installed: boolean;
    active: boolean;
    ports: PbxUfwPortStatus[];
    missingCount: number;
  };
  generatedFiles: {
    pjsipConf: string;
    extensionsConf: string;
    rtpConf: string;
  };
}

// ============================================================================
// Advanced Settings: Host Networking & WiFi Configuration
// ============================================================================

export type NetworkBackend =
  | 'networkmanager'
  | 'wpa_supplicant'
  | 'iproute2'
  | 'workbench';

export type NetworkInterfaceType = 'ethernet' | 'wifi' | 'bridge' | 'other';

export type NetworkIpMethod = 'dhcp' | 'static' | 'disabled';

export interface NetworkInterfaceInfo {
  name: string;
  type: NetworkInterfaceType;
  state: 'connected' | 'disconnected' | 'unavailable' | 'unmanaged';
  macAddress: string;
  ipv4Address: string | null;
  ipv4Prefix: number | null;
  ipv4Gateway: string | null;
  dnsServers: string[];
  ipv6Address: string | null;
  method: NetworkIpMethod;
  connectionName: string | null;
  ssid: string | null;
  signal: number | null;
  frequencyMhz: number | null;
  speedMbps: number | null;
  autoconnect: boolean;
}

export interface WifiAccessPoint {
  ssid: string;
  bssid: string;
  signal: number;
  frequencyMhz: number | null;
  channel: number | null;
  band: '2.4 GHz' | '5 GHz' | '6 GHz' | 'Unknown';
  security: string;
  inUse: boolean;
  saved: boolean;
}

export interface WifiSavedProfile {
  name: string;
  ssid: string;
  iface: string | null;
  autoconnect: boolean;
  priority: number;
  active: boolean;
  security: string;
}

export type WifiApBand = 'bg' | 'a';

export interface WifiApFallbackStatus {
  enabled: boolean;
  active: boolean;
  profileExists: boolean;
  profileName: string;
  ssid: string;
  security: 'wpa' | 'open';
  hasPassphrase: boolean;
  band: WifiApBand;
  channel: number;
  ipv4Address: string;
  ipv4Prefix: number;
  iface: string | null;
  apPriority: number;
  clientMinPriority: number;
  higherPriorityWifiCount: number;
  dnsmasqAvailable: boolean;
}

export interface NetworkStatusResponse {
  hostMode: 'live-debian' | 'workbench';
  canApply: boolean;
  backend: NetworkBackend;
  backendVersion: string | null;
  networkManagerInstalled?: boolean;
  networkManagerActive?: boolean;
  hostname: string;
  defaultGateway: string | null;
  primaryIp: string | null;
  dnsServers: string[];
  wifiSupported: boolean;
  wifiRadioEnabled: boolean;
  wifiCountry: string | null;
  wifiInterface: string | null;
  interfaces: NetworkInterfaceInfo[];
  savedWifiProfiles: WifiSavedProfile[];
  availableNetworks: WifiAccessPoint[];
  apFallback?: WifiApFallbackStatus;
  lastScannedAt: string | null;
  warning: string | null;
}

export interface NetworkActionResult {
  ok: boolean;
  message: string;
  error?: string;
  status?: NetworkStatusResponse;
}

// ============================================================================
// Caddy / Reverse Proxy & Public Websites Management
// ============================================================================

export type CaddySiteType = 'static' | 'php' | 'reverse-proxy' | 'redirect';
export type CaddyTlsMode = 'auto' | 'http';
export type CaddyRedirectCode = 301 | 302;
export type CaddyServiceStatus = 'active' | 'inactive' | 'mock';

export interface CaddyManagedSite {
  id: string;
  /** Cleaned domain tokens (e.g. ["example.com", "www.example.com"]) */
  domains: string[];
  /** Sanitized config file stem (<slug>.caddy) */
  slug: string;
  siteType: CaddySiteType;
  enabled: boolean;
  tlsMode: CaddyTlsMode;
  /** Logical web root path (e.g. /var/www/example.com) for static & php sites */
  rootPath?: string;
  /** Actual resolved directory path on disk (for File Manager opening) */
  resolvedRootPath?: string;
  /** True if the directory currently exists on disk */
  rootExists?: boolean;
  /** Enable directory listing (`file_server browse`) */
  browse?: boolean;
  /** Auto-create web root & starter index.html / index.php */
  autoCreateRoot?: boolean;
  /** PHP-FPM socket or host:port (e.g. unix//run/php/php-fpm.sock or localhost:9000) */
  phpFpmTarget?: string;
  /** Local upstream target for reverse-proxy (e.g. localhost:3000) */
  proxyTarget?: string;
  /** Destination URL for URL redirect */
  redirectUrl?: string;
  /** Redirect HTTP status code (301 permanent or 302 temporary) */
  redirectCode?: CaddyRedirectCode;
  /** Optional raw Caddyfile directives injected inside the site block */
  customDirectives?: string;
  /** Generated .caddy file contents */
  generatedConfig?: string;
  createdAt: string;
  updatedAt: string;
}

export interface CaddySitesStateResponse {
  mode: 'live' | 'mock';
  serviceStatus: CaddyServiceStatus;
  caddyVersion: string | null;
  caddyDir: string;
  wwwDir: string;
  mainCaddyfilePath: string;
  sitesAvailableDir: string;
  sitesEnabledDir: string;
  mainCaddyfileContent: string;
  sites: CaddyManagedSite[];
  warning?: string | null;
}

// ============================================================================
// Central Port Broker / Global Port Allocation Registry
// ============================================================================

export type PortProtocol = 'UDP' | 'TCP';

export type PortOwnerCategory =
  | 'bridge'
  | 'web-pyuc'
  | 'gateway'
  | 'reflector'
  | 'analog-reflector'
  | 'allstar'
  | 'pbx'
  | 'console'
  | 'plugin'
  | 'custom'
  | 'system';

export interface PortBrokerReservation {
  id: string;
  port: number;
  protocol: PortProtocol;
  ownerId: string;
  ownerName: string;
  ownerCategory: Exclude<PortOwnerCategory, 'system'>;
  role: string;
  unit?: string;
  notes?: string;
  createdAt: string;
  createdBy?: string;
}

export interface PortBrokerAllocation {
  id: string;
  port: number;
  protocol: PortProtocol;
  ownerId: string;
  ownerName: string;
  ownerCategory: PortOwnerCategory;
  role: string;
  unit?: string;
  source: 'derived' | 'reservation';
  enabled: boolean;
  reservationId?: string;
  notes?: string;
  hostBound: boolean;
  hostProcess: string | null;
  hostPid: number | null;
  hostAddress: string | null;
  conflict: boolean;
}

export interface PortBrokerConflict {
  port: number;
  protocol: PortProtocol;
  severity: 'error' | 'warning';
  reason: string;
  allocations: Array<{
    id: string;
    ownerId: string;
    ownerName: string;
    ownerCategory: PortOwnerCategory;
    role: string;
    source: 'derived' | 'reservation';
  }>;
}

export interface PortBrokerExternalSocket {
  port: number;
  protocol: PortProtocol;
  processName: string;
  pid: number | null;
  localAddress: string;
}

export interface PortBrokerPoolSummary {
  id: string;
  label: string;
  protocol: PortProtocol;
  rangeStart: number;
  rangeEnd: number;
  usedCount: number;
  nextAvailablePort: number | null;
  description: string;
}

export interface PortBrokerSnapshot {
  checkedAt: string;
  mode: 'live-debian' | 'workbench';
  summary: {
    totalAllocations: number;
    enabledAllocations: number;
    udpCount: number;
    tcpCount: number;
    conflictCount: number;
    hostBoundCount: number;
    reservationCount: number;
    externalListenerCount: number;
  };
  allocations: PortBrokerAllocation[];
  conflicts: PortBrokerConflict[];
  externalListeners: PortBrokerExternalSocket[];
  reservations: PortBrokerReservation[];
  pools: PortBrokerPoolSummary[];
}

export interface PortBrokerCheckResult {
  port: number;
  protocol: PortProtocol;
  available: boolean;
  conflicts: Array<{
    ownerId: string;
    ownerName: string;
    ownerCategory: PortOwnerCategory;
    role: string;
    source: 'derived' | 'reservation' | 'host-socket';
    detail: string;
  }>;
  hostListener: PortBrokerExternalSocket | null;
  suggestedPort: number | null;
}

export interface PortBrokerAllocateRequest {
  ownerId: string;
  ownerName: string;
  ownerCategory?: Exclude<PortOwnerCategory, 'system'>;
  role: string;
  protocol: PortProtocol;
  preferredPort?: number;
  rangeStart?: number;
  rangeEnd?: number;
  step?: number;
  unit?: string;
  notes?: string;
  persist?: boolean;
  replaceExistingForRole?: boolean;
}

export interface PortBrokerAllocateResult {
  ok: boolean;
  port: number | null;
  protocol: PortProtocol;
  autoScanned: boolean;
  reservation: PortBrokerReservation | null;
  message: string;
  error?: string;
  conflicts?: PortBrokerCheckResult['conflicts'];
}



