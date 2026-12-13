import 'dotenv/config';
import express from 'express';
import crypto from 'node:crypto';
import dgram from 'node:dgram';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import { execFile, execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import type {
  Allmon3Config,
  Allmon3MenuItem,
  Allmon3MenuSection,
  Allmon3NodeEntry,
  Allmon3SysCmd,
  Allmon3UserSummary,
  Allmon3VoterTitle,
  AllStarConfig,
  AllStarNodeConfig,
  AnalogReflectorAbBridge,
  AnalogReflectorAslBridge,
  AnalogReflectorConfig,
  AnalogReflectorMode,
  AslConnectedPeer,
  AslConnectionActionType,
  AslConnectionsResponse,
  AslFavoriteNode,
  AslLoopConflictInfo,
  AslNodeConnectionStatus,
  AslSavedCommand,
  AslScheduleAfterAction,
  AslScheduleConnectMode,
  AslScheduledConnection,
  AslSoundCard,
  AslSyncSiteSummary,
  AudioStreamTelemetry,
  AuthStatusResponse,
  BridgeConfig,
  CallsignLookupResult,
  CallsignRadioIdEntry,
  ConsoleSnapshot,
  DeployConfigResult,
  DigitalMode,
  EnabledModulesConfig,
  HeardEntry,
  HostEnvironment,
  InstallerOptions,
  InstallerPackageStatus,
  InstallerRunState,
  LandingPageConfig,
  LogEntry,
  P25ReflectorClientsResponse,
  P25ReflectorConfig,
  PublicAudioAdminResponse,
  PublicAudioBlockEntry,
  PublicAudioLogEntry,
  PublicAudioPublicListener,
  PublicDashboardAslNode,
  PublicDashboardBridge,
  PublicDashboardHeard,
  PublicDashboardReflector,
  PublicDashboardResponse,
  Qx18bAudioDevice,
  Qx18bConfig,
  DemoServerApplyResult,
  DemoServerConfig,
  DemoServerStatusResponse,
  Qx18bDevicesResponse,
  Qx18bInputDevice,
  ReflectorDashboardItem,
  ReflectorDashboardResponse,
  ReflectorHeardEntry,
  ReflectorInstance,
  ReflectorPortCheckResponse,
  ReflectorPortsOverviewResponse,
  ReflectorType,
  RemoteAslNodeEntry,
  Sa818CommandResult,
  Sa818Config,
  Sa818RadioConfig,
  Sa818SerialPort,
  SatelliteAslNodeStatusReport,
  ServiceUnit,
  SslProxyConfig,
  StationIdentity,
  StationTimezoneMode,
  TlsStatusInfo,
  WebPyucConfig,
  WebPyucMode,
  WebPyucServiceGroupStatus,
  WebPyucServiceGroupUnitStatus,
  YsfReflectorConfig,
  ZipLookupResult,
} from './src/types/dvswitch.ts';
import {
  getRuntimeFallbackTimezone,
  inferOfflineTimezoneFromLocation,
  isValidIanaTimezone,
} from './src/lib/timezone.ts';
import {
  applyCaddySslConfig,
  buildPublicLandingPayload,
  DEFAULT_DEMO_SERVER_CONFIG,
  DEFAULT_ENABLED_MODULES,
  DEFAULT_LANDING_PAGE_CONFIG,
  DEFAULT_SSL_PROXY_CONFIG,
  detectHostModules,
  formatDemoServerUrl,
  formatRecommendedSslUrl,
  generateCaddyfile,
  generateDemoCaddyBlock,
  generateDemoManualCommands,
  generateDemoServerUnit,
  sanitizeDemoServerConfig,
  sanitizeLandingPageConfig,
  sanitizeModulesConfig,
  sanitizeSslProxyConfig,
} from './src/lib/modularEngine.ts';
import {
  backupAndCleanThirdPartyRptFiles,
  scanExistingAsl3Configs,
} from './src/lib/aslImporter.ts';
import { collectSystemHealth } from './src/lib/systemHealth.ts';
import {
  addCustomUfwRule,
  deleteUfwRule,
  inspectUfwStatus,
  syncRecommendedUfwRules,
  toggleUfwEnabled,
} from './src/lib/ufwEngine.ts';
import {
  buildAslScheduleCronLines,
  LIVE_ASL_SCHED_SCRIPT_PATH,
  sanitizeAslScheduleId,
  sanitizeDaysOfWeek,
  syncAslSchedulesToCrontab,
} from './src/lib/aslScheduler.ts';
import { registerSimpleUsbTuneRoutes } from './src/lib/simpleUsbTuneEngine.ts';
import { registerFileManagerRoutes } from './src/lib/fileManagerEngine.ts';
import { registerCaddySitesRoutes } from './src/lib/caddySitesEngine.ts';
import {
  registerRemoteControlRoutes,
  type RemoteControlHandle,
} from './src/lib/remoteControlEngine.ts';
import {
  configureNetworkInterface,
  connectWifiNetwork,
  deleteWifiProfile,
  disconnectWifi,
  inspectNetworkStatus,
  scanWifiNetworks,
  setSystemHostname,
  setWifiCountry,
  setWifiRadio,
} from './src/lib/networkEngine.ts';
import {
  buildSa818CliArgs,
  dbToAnalogGain,
  DEFAULT_ALLMON3_SYSCMDS,
  DEFAULT_QX18B_CONFIG,
  DEFAULT_SA818_CONFIG,
  isQx18bManagedNode,
  findNextFreeVocoderPort,
  generateAllmon3Ini,
  generateAllmon3MenuIni,
  generateAllmon3WebIni,
  generateAllRemoteAslRptConf,
  generateAnalogBridgeIni,
  generateAnalogBridgeTemplateUnit,
  generateAnalogReflectorJson,
  generateAslHttpRegistrationsConf,
  generateAslNodeRptConf,
  generateAslRemoteNodesConf,
  generateDebian13InstallerScript,
  generateDvswitchIni,
  generateDvswitchInstanceIni,
  generateEchoLinkConf,
  generateEchoLinkModulesSnippet,
  generateLocalAslRptConf,
  generateManagerConf,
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
  generateP25ReflectorIni,
  generatePrivateP25HostsLine,
  generateQx18bPyUcIni,
  generateQx18bPythonScript,
  generateQx18bSystemdUnit,
  generateRemoteAslRptConfSnippet,
  generateSimpleUsbConf,
  generateSingleAslNodeRptConf,
  generateStfuTemplateUnit,
  generateWebGuiServiceUnit,
  generateYsfGatewayIni,
  generateYsfGatewayInstanceIni,
  generateYsfGatewayTemplateUnit,
  generateYsfReflectorIni,
  bridgeUsesMd380Emu,
  getAllStarNodes,
  getSimpleUsbProfile,
  getAnalogBridgeFileName,
  getAnalogBridgeUnitName,
  getAslNodeFileName,
  getBridgeInstanceDir,
  getBridgeInstanceLogDir,
  getBridgeInstanceSlug,
  getDvswitchInstanceFileName,
  getMd380EmuEnvFileName,
  getMd380EmuUnitName,
  getMmdvmBridgeFileName,
  getMmdvmBridgeUnitName,
  getNxdnGatewayFileName,
  getNxdnGatewayUnitName,
  getNxdnInstancePorts,
  getNxdnStartupTalkgroup,
  getP25GatewayFileName,
  getP25GatewayUnitName,
  getP25InstancePorts,
  getP25StartupTalkgroup,
  getStfuUnitName,
  getYsfCallsignParts,
  getYsfGatewayFileName,
  getYsfGatewayUnitName,
  collectBridgeGatewayPorts,
  resolveAnalogAudioModes,
  getYsfInstancePorts,
  isLocalAslBridge,
  isReservedDigitalGatewayPort,
  isSimpleUsbChannel,
  isValidBridgeFrequencyHz,
  normalizeQx18bConfig,
  normalizeSimpleUsbSettings,
  pickRandomBridgeFrequencyHz,
  resolveBridgeFrequencies,
  parseAllmon3Ini,
  parseAllmon3MenuIni,
  parseAllmon3WebIni,
  parseAnalogReflectorJson,
  parseManagerAdminSecret,
  parseP25ReflectorIni,
  parseYsfReflectorIni,
  patchAsteriskModulesConf,
  patchAsteriskModulesConfForEchoLink,
  patchIaxBindPort,
  patchManagerAdminSecret,
  patchRptConfNodeLookupMethod,
  uncommentRptConfPermanentFunctions,
  patchYsfGatewayIniCallsign,
  buildReflectorLogFileRoot,
  createDefaultReflectorInstance,
  generatePrivateNxdnHostsLine,
  generateReflectorIni,
  generateReflectorSystemdUnit,
  getReflectorBinaryName,
  getReflectorConfigDir,
  getReflectorConfigPath,
  getReflectorLogDir,
  getReflectorServiceUnit,
  REFLECTOR_DEFAULT_PORTS,
  removeLocalNodesFromRptConf,
  removeNodesFromRptConf,
  resolveBridgeStation,
  SA818_CTCSS_TONES,
  SA818_DCS_CODES,
  sanitizeAslNodeLookupMethod,
  sanitizeManagerSecret,
  sanitizeReflectorSlug,
  suggestNextPrivateAslNode,
  upsertRptConfLocalNodes,
  WEB_PYUC_ASL_NODE_NUMBER,
  WEB_PYUC_INACTIVITY_TIMEOUT_SEC,
  WEB_PYUC_MANAGED_BRIDGE_ID,
  WEB_PYUC_MANAGED_NODE_ID,
  WEB_PYUC_SERVICE_GROUP_META,
  WEB_PYUC_SERVICE_GROUP_UNITS,
  WEB_PYUC_TARGET_UNIT,
  WEB_PYUC_USRP_RX_PORT,
  WEB_PYUC_USRP_TX_PORT,
  generateWebPyucAnalogBridgeIni,
  generateWebPyucMemberDropIn,
  generateWebPyucTargetUnit,
  getWebPyucStackPorts,
  isWebPyucManagedNode,
  resolveWebPyucDmrId,
  resolveWebPyucFrequencies,
  resolveWebPyucRepeaterId,
} from './src/lib/generators.ts';
import {
  collectAllOccupiedPorts,
  findNextAvailableReflectorPort,
  validateReflectorPort,
} from './src/lib/reflectorPortValidator.ts';
import {
  getHostDirectory,
  getHostSyncStatus,
  getPrivateJsonPaths,
  loadAllPrivateHosts,
  loadPrivateSimpleHosts,
  loadPrivateYsfHosts,
  rebuildMergedHostFileForMode,
  savePrivateSimpleHosts,
  savePrivateYsfHosts,
  startPublicHostSyncScheduler,
  syncAllPublicHostFiles,
  validatePrivateSimpleEntry,
  validatePrivateYsfEntry,
  type HostDirectoryMode,
  type PrivateHostMode,
} from './src/lib/hostFiles.ts';
import {
  parseMmdvmLogDirectory,
  parseStfuLogLines,
  type LiveLogActiveStream,
} from './src/lib/mmdvmLogParser.ts';
import { parseP25ReflectorConnectedNodes } from './src/lib/p25ReflectorParser.ts';
import {
  parseReflectorActivityLogs,
  scanAllReflectorDashboardLogs,
} from './src/lib/reflectorLogParser.ts';
import {
  addUser,
  findUserByUsername,
  getUsersFilePath,
  loadUsersFile,
  validatePassword,
  validateUsername,
  verifyEnvPassword,
  verifyPassword,
  type ConsoleUserRole,
} from './src/lib/userStore.ts';
import { registerAnnouncementAndUserRoutes } from './src/lib/announcementsEngine.ts';
import {
  registerWeatherAlertsRoutes,
  type WeatherAlertsEngineHandle,
} from './src/lib/weatherAlertsEngine.ts';
import {
  registerPbxRoutes,
  type PbxEngineHandle,
} from './src/lib/pbxEngine.ts';
import { registerBackupRoutes, type BackupEngineHandle } from './src/lib/backupEngine.ts';

const execFileAsync = promisify(execFile);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const STATE_FILE = path.join(__dirname, 'dvswitch-console-state.json');
const USERS_FILE = getUsersFilePath(__dirname);
const DEPLOYED_CONFIG_DIR = path.join(__dirname, 'deployed-configs');
const MMDVM_LOG_DIR = (process.env.DVSWITCH_MMDVM_LOG_DIR ?? '/var/log/mmdvm').trim() || '/var/log/mmdvm';
const DEFAULT_PORT = process.env.NODE_ENV === 'production' ? 8081 : 3000;
const PORT = Number(process.env.PORT ?? DEFAULT_PORT);
const DEFAULT_HTTPS_PORT = 8443;
const DEFAULT_TLS_CERT_PATH = '/etc/dvswitch-webgui/ssl/cert.pem';
const DEFAULT_TLS_KEY_PATH = '/etc/dvswitch-webgui/ssl/key.pem';
const IS_DEMO_MODE =
  process.env.DEMO_MODE === 'true' || process.env.DVSWITCH_DEMO_MODE === 'true';

const tlsRuntime: {
  active: boolean;
  server: https.Server | null;
  listeningPort: number | null;
  certPath: string;
  keyPath: string;
  error: string | null;
} = {
  active: false,
  server: null,
  listeningPort: null,
  certPath: DEFAULT_TLS_CERT_PATH,
  keyPath: DEFAULT_TLS_KEY_PATH,
  error: null,
};

function sanitizeTlsFilePath(raw: unknown, fallback: string): string {
  if (typeof raw !== 'string') return fallback;
  const cleaned = raw.replace(/[\r\n\x00-\x1f\x7f"'`$&;|<>]/g, '').trim();
  if (!cleaned.startsWith('/') || cleaned.includes('..') || cleaned.length > 240) {
    return fallback;
  }
  return cleaned;
}

function collectHostSans(): string[] {
  const dnsSet = new Set<string>(['localhost']);
  const ipSet = new Set<string>(['127.0.0.1']);
  const rawHost = os.hostname().trim();
  const shortHost = rawHost.split('.')[0] ?? '';
  const dnsRegex = /^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)*$/;
  if (rawHost && dnsRegex.test(rawHost)) {
    dnsSet.add(rawHost);
  }
  if (shortHost && dnsRegex.test(shortHost)) {
    dnsSet.add(shortHost);
    dnsSet.add(`${shortHost}.local`);
  }
  const ifaces = os.networkInterfaces();
  for (const list of Object.values(ifaces)) {
    for (const addr of list ?? []) {
      if (addr.family === 'IPv4' && !addr.internal && /^\d{1,3}(?:\.\d{1,3}){3}$/.test(addr.address)) {
        ipSet.add(addr.address);
      }
    }
  }
  return [
    ...Array.from(dnsSet).map((d) => `DNS:${d}`),
    ...Array.from(ipSet).map((ip) => `IP:${ip}`),
  ];
}

function generateSelfSignedTlsCert(certPath: string, keyPath: string): void {
  fs.mkdirSync(path.dirname(certPath), { recursive: true, mode: 0o750 });
  fs.mkdirSync(path.dirname(keyPath), { recursive: true, mode: 0o750 });

  const rawHost = os.hostname().trim().split('.')[0] || 'dvswitch';
  const safeCn = rawHost.replace(/[^a-zA-Z0-9.-]/g, '').slice(0, 60) || 'dvswitch';
  const sans = collectHostSans().join(',');

  try {
    execFileSync(
      'openssl',
      [
        'req',
        '-x509',
        '-newkey',
        'ec',
        '-pkeyopt',
        'ec_paramgen_curve:prime256v1',
        '-sha256',
        '-days',
        '825',
        '-nodes',
        '-keyout',
        keyPath,
        '-out',
        certPath,
        '-subj',
        `/CN=${safeCn}`,
        '-addext',
        `subjectAltName=${sans}`,
      ],
      { stdio: 'pipe', timeout: 15000 }
    );
  } catch {
    // Fallback to RSA 2048 if EC or -addext is unsupported
    execFileSync(
      'openssl',
      [
        'req',
        '-x509',
        '-newkey',
        'rsa:2048',
        '-sha256',
        '-days',
        '825',
        '-nodes',
        '-keyout',
        keyPath,
        '-out',
        certPath,
        '-subj',
        `/CN=${safeCn}`,
      ],
      { stdio: 'pipe', timeout: 15000 }
    );
  }
  try {
    fs.chmodSync(keyPath, 0o600);
    fs.chmodSync(certPath, 0o644);
  } catch {
    // Best-effort permissions on non-POSIX environments
  }
}

function inspectTlsCertificate(certPath: string): {
  exists: boolean;
  selfSigned: boolean;
  subject: string | null;
  validTo: string | null;
  sans: string[];
} {
  if (!fs.existsSync(certPath)) {
    return { exists: false, selfSigned: false, subject: null, validTo: null, sans: [] };
  }
  try {
    const pem = fs.readFileSync(certPath, 'utf8');
    const x509 = new crypto.X509Certificate(pem);
    const sans = (x509.subjectAltName ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    return {
      exists: true,
      selfSigned: x509.subject === x509.issuer,
      subject: x509.subject || null,
      validTo: x509.validTo || null,
      sans,
    };
  } catch {
    return { exists: true, selfSigned: false, subject: null, validTo: null, sans: [] };
  }
}

const ALLOWED_SYSTEMD_UNITS = new Set([
  'mmdvm_bridge.service',
  'stfu.service',
  'analog_bridge.service',
  'md380-emu.service',
  'ysfgateway.service',
  'p25gateway.service',
  'nxdngateway.service',
  'p25reflector.service',
  'ysfreflector.service',
  'nxdnreflector.service',
  'analog_reflector.service',
  'asterisk.service',
  'allmon3.service',
  'qx18b-usrp.service',
  WEB_PYUC_TARGET_UNIT,
]);

function isSafeSlug(slug: string): boolean {
  return /^[a-z0-9_-]{1,32}$/.test(slug);
}

function resolveMd380EmuCommand(): { binaryPath: string; qemuWrapper: string } {
  const binaryPath = fs.existsSync('/opt/md380-emu/md380-emu')
    ? '/opt/md380-emu/md380-emu'
    : fs.existsSync('/usr/bin/md380-emu')
    ? '/usr/bin/md380-emu'
    : '/opt/md380-emu/md380-emu';

  // On 32-bit ARM (armhf), md380-emu executes natively without QEMU.
  // On amd64 / arm64 (Debian 13 Trixie), invoke it explicitly via qemu-arm-static so it never fails with Exec format error.
  if (process.arch === 'arm') {
    return { binaryPath, qemuWrapper: '' };
  }
  const qemuWrapper = fs.existsSync('/opt/md380-emu/qemu-arm-static')
    ? '/opt/md380-emu/qemu-arm-static'
    : fs.existsSync('/usr/bin/qemu-arm-static')
    ? '/usr/bin/qemu-arm-static'
    : fs.existsSync('/usr/bin/qemu-arm')
    ? '/usr/bin/qemu-arm'
    : '/opt/md380-emu/qemu-arm-static';
  return { binaryPath, qemuWrapper };
}

function resolveP25GatewayBinaryPath(): string {
  if (fs.existsSync('/opt/P25Gateway/P25Gateway')) return '/opt/P25Gateway/P25Gateway';
  if (fs.existsSync('/usr/local/bin/P25Gateway')) return '/usr/local/bin/P25Gateway';
  if (fs.existsSync('/usr/bin/P25Gateway')) return '/usr/bin/P25Gateway';
  return '/opt/P25Gateway/P25Gateway';
}

function resolveNxdnGatewayBinaryPath(): string {
  if (fs.existsSync('/opt/NXDNGateway/NXDNGateway')) return '/opt/NXDNGateway/NXDNGateway';
  if (fs.existsSync('/usr/local/bin/NXDNGateway')) return '/usr/local/bin/NXDNGateway';
  if (fs.existsSync('/usr/bin/NXDNGateway')) return '/usr/bin/NXDNGateway';
  return '/opt/NXDNGateway/NXDNGateway';
}

function resolveStfuBinaryPath(): string | null {
  const candidates = ['/opt/STFU/STFU', '/opt/MMDVM_Bridge/STFU', '/usr/bin/STFU', '/usr/local/bin/STFU'];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return null;
}

async function ensureStfuBinaryAvailable(unitLabel: string): Promise<string | null> {
  const existing = resolveStfuBinaryPath();
  if (existing) return existing;
  if (hostEnv.mode !== 'live-debian') return null;
  try {
    appendLog(unitLabel, 'INFO', 'STFU binary not found on disk — attempting automatic install via apt-get install -y stfu');
    await execFileAsync('apt-get', ['install', '-y', '--no-install-recommends', 'stfu'], {
      env: { ...process.env, DEBIAN_FRONTEND: 'noninteractive' },
      timeout: 60000,
    });
    const installed = resolveStfuBinaryPath();
    if (installed) {
      appendLog(unitLabel, 'INFO', `Installed STFU binary at ${installed}`);
      return installed;
    }
  } catch (err) {
    appendLog(
      unitLabel,
      'WARN',
      `STFU binary not installed (${(err as Error).message}). Install with: sudo apt-get update && sudo apt-get install -y stfu`
    );
  }
  return resolveStfuBinaryPath();
}

function findDvswitchScript(): string | null {
  const candidates = [
    '/opt/MMDVM_Bridge/dvswitch.sh',
    '/opt/Analog_Bridge/dvswitch.sh',
    '/usr/local/sbin/dvswitch.sh',
    '/usr/bin/dvswitch.sh',
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

function findAbInfoFileForBridge(bridge: BridgeConfig): string | null {
  const directCandidates = [
    `/tmp/ABInfo_${bridge.usrpRxPort}.json`,
    `/tmp/ABInfo_${bridge.usrpTxPort}.json`,
    `/tmp/ABInfo_${bridge.tlvRxPort}.json`,
  ];
  for (const candidate of directCandidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  try {
    const tmpFiles = fs
      .readdirSync('/tmp')
      .filter((f) => /^ABInfo_.*\.json$/i.test(f));
    for (const file of tmpFiles) {
      const fullPath = path.join('/tmp', file);
      try {
        const parsed = JSON.parse(fs.readFileSync(fullPath, 'utf8')) as {
          tlv?: { tx_port?: number | string; rx_port?: number | string };
          usrp?: { tx_port?: number | string; rx_port?: number | string };
        };
        const tlvRx = Number(parsed?.tlv?.rx_port);
        const tlvTx = Number(parsed?.tlv?.tx_port);
        const usrpRx = Number(parsed?.usrp?.rx_port);
        const usrpTx = Number(parsed?.usrp?.tx_port);
        if (
          tlvRx === bridge.tlvRxPort ||
          tlvTx === bridge.tlvTxPort ||
          usrpRx === bridge.usrpRxPort ||
          usrpTx === bridge.usrpTxPort
        ) {
          return fullPath;
        }
      } catch {
        // Ignore malformed or transient ABInfo file
      }
    }
  } catch {
    // Non-fatal if /tmp cannot be scanned
  }
  return null;
}

function readLiveAnalogBridgeUsrpPorts(bridge: BridgeConfig): number[] {
  const ports: number[] = [];
  const slug = getBridgeInstanceSlug(bridge);
  const abFile = getAnalogBridgeFileName(bridge);
  const candidates = [
    path.join(getBridgeInstanceDir(slug), abFile),
    `/opt/Analog_Bridge/${abFile}`,
    '/opt/Analog_Bridge/Analog_Bridge.ini',
  ];
  for (const iniPath of candidates) {
    try {
      if (!fs.existsSync(iniPath)) continue;
      const content = fs.readFileSync(iniPath, 'utf8');
      const usrpSection = content.match(/\[USRP\]([\s\S]*?)(?:\n\[|$)/i);
      if (!usrpSection) continue;
      const txMatch = usrpSection[1].match(/^\s*txPort\s*=\s*(\d+)/im);
      const rxMatch = usrpSection[1].match(/^\s*rxPort\s*=\s*(\d+)/im);
      if (txMatch) {
        const p = Number(txMatch[1]);
        if (Number.isInteger(p) && p > 0 && p <= 65535) ports.push(p);
      }
      if (rxMatch) {
        const p = Number(rxMatch[1]);
        if (Number.isInteger(p) && p > 0 && p <= 65535) ports.push(p);
      }
      // Prefer the bridge-specific INI if it yielded ports
      if (ports.length > 0) break;
    } catch {
      // Non-fatal
    }
  }
  return ports;
}

async function ensureModeHostFilesReady(mode: BridgeConfig['mode']): Promise<void> {
  if (hostEnv.mode !== 'live-debian' || !hostEnv.configWritable) return;
  try {
    fs.mkdirSync('/var/log/mmdvm', { recursive: true });
    fs.mkdirSync('/var/lib/mmdvm', { recursive: true });
    fs.mkdirSync('/var/lib/dvswitch', { recursive: true });
  } catch {
    // Non-fatal
  }

  const ensureHostFile = async (
    dirMode: 'DMR' | 'YSF' | 'P25' | 'NXDN',
    livePath: string,
    privatePath?: string
  ) => {
    try {
      const needsHostFile =
        !fs.existsSync(livePath) || fs.statSync(livePath).size < 50;
      if (needsHostFile) {
        await getHostDirectory(dirMode, false);
      }
      if (privatePath && !fs.existsSync(privatePath)) {
        fs.writeFileSync(privatePath, `# Private ${dirMode} Hosts\n`, 'utf8');
      }
    } catch (err) {
      appendLog(
        'mmdvm_bridge.service',
        'WARN',
        `Host file readiness check for ${dirMode} (${livePath}): ${(err as Error).message}`
      );
    }
  };

  if (mode === 'P25') {
    await ensureHostFile('P25', '/var/lib/mmdvm/P25Hosts.txt', '/var/lib/mmdvm/private_P25Hosts.txt');
  } else if (mode === 'YSF') {
    await ensureHostFile('YSF', '/var/lib/mmdvm/YSFHosts.txt', '/var/lib/mmdvm/private_YSFHosts.txt');
  } else if (mode === 'DMR') {
    await ensureHostFile('DMR', '/var/lib/mmdvm/DMR_Hosts.txt');
  } else if (mode === 'NXDN') {
    await ensureHostFile('NXDN', '/var/lib/mmdvm/NXDNHosts.txt', '/var/lib/mmdvm/private_NXDNHosts.txt');
  }
}

function isAllowedSystemdUnit(unit: string): boolean {
  if (ALLOWED_SYSTEMD_UNITS.has(unit)) return true;
  if (/^(?:ysf|p25|nxdn)reflector-[a-z0-9-]{1,28}\.service$/.test(unit)) return true;
  return /^(?:analog_bridge|mmdvm_bridge|stfu|ysfgateway|p25gateway|nxdngateway|md380-emu)@[a-z0-9_-]{1,32}\.service$/.test(unit);
}

function safeUnlinkInDir(baseDir: string, fileName: string): string | null {
  if (!fileName || fileName.includes('/') || fileName.includes('\\') || fileName.includes('..')) {
    return null;
  }
  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(resolvedBase, fileName);
  if (!resolvedTarget.startsWith(resolvedBase + path.sep)) {
    return null;
  }
  try {
    if (fs.existsSync(resolvedTarget)) {
      fs.unlinkSync(resolvedTarget);
      return resolvedTarget;
    }
  } catch {
    // Non-fatal if file is already gone or unreadable
  }
  return null;
}

async function stopAndRemoveSingleUnit(unit: string, isLive: boolean): Promise<boolean> {
  if (!isAllowedSystemdUnit(unit) || !isLive) return false;
  let stopped = false;
  try {
    await execFileAsync('systemctl', ['stop', unit]);
    stopped = true;
  } catch {
    // Unit may already be stopped or inactive
  }
  try {
    await execFileAsync('systemctl', ['disable', unit]);
    stopped = true;
  } catch {
    // Unit may already be disabled
  }
  const removedWant = safeUnlinkInDir('/etc/systemd/system/multi-user.target.wants', unit);
  if (removedWant) stopped = true;
  return stopped;
}

function removeBridgeLogFilesForSlug(
  slug: string,
  options?: { ysfOnly?: boolean; p25Only?: boolean; nxdnOnly?: boolean; md380Only?: boolean }
): string[] {
  const removed: string[] = [];
  if (!isSafeSlug(slug) || options?.md380Only) return removed;

  const escapedSlug = slug.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const prefixes = options?.ysfOnly
    ? ['YSFGateway']
    : options?.p25Only
    ? ['P25Gateway']
    : options?.nxdnOnly
    ? ['NXDNGateway']
    : ['MMDVM_Bridge', 'YSFGateway', 'P25Gateway', 'NXDNGateway', 'Analog_Bridge', 'DVSwitch'];
  const filePattern = new RegExp(
    `^(?:${prefixes.join('|')})[_-]${escapedSlug}(?:[-.].*)?\\.log(?:\\.\\d+)?(?:\\.gz)?$`,
    'i'
  );

  const instanceLogDir = getBridgeInstanceLogDir(slug);
  const logDirs = Array.from(
    new Set([instanceLogDir, MMDVM_LOG_DIR, '/var/log/mmdvm', '/var/log/dvswitch'])
  );
  for (const dir of logDirs) {
    try {
      if (!fs.existsSync(dir)) continue;
      for (const entry of fs.readdirSync(dir)) {
        if (!filePattern.test(entry)) continue;
        const unlinked = safeUnlinkInDir(dir, entry);
        if (unlinked) removed.push(unlinked);
      }
    } catch {
      // Non-fatal if log dir is inaccessible
    }
  }
  return removed;
}

async function disconnectAllNodesOnAslNode(nodeNumber?: string): Promise<boolean> {
  const cleanNode = String(nodeNumber ?? '').replace(/\D/g, '').slice(0, 7);
  if (!cleanNode || !/^\d{1,7}$/.test(cleanNode)) return false;
  refreshHostEnv();
  if (hostEnv.mode !== 'live-debian') return false;
  try {
    await execFileAsync('asterisk', ['-rx', `rpt cmd ${cleanNode} ilink 6 0`], { timeout: 8000 });
    appendLog('asterisk.service', 'INFO', `Disconnected all linked nodes from ASL node ${cleanNode} (ilink 6)`);
    return true;
  } catch (err) {
    appendLog(
      'asterisk.service',
      'WARN',
      `Could not disconnect linked nodes on ASL node ${cleanNode}: ${(err as Error).message}`
    );
    return false;
  }
}

async function stopAndRemoveBridgeArtifacts(
  slug: string,
  options?: {
    ysfOnly?: boolean;
    p25Only?: boolean;
    nxdnOnly?: boolean;
    md380Only?: boolean;
    stfuOnly?: boolean;
    mmdvmOnly?: boolean;
    bridge?: BridgeConfig;
  }
): Promise<{ stoppedServices: string[]; removedFiles: string[] }> {
  const stoppedServices: string[] = [];
  const removedFiles: string[] = [];
  if (!isSafeSlug(slug)) {
    return { stoppedServices, removedFiles };
  }

  refreshHostEnv();
  const isLive = hostEnv.mode === 'live-debian' && hostEnv.configWritable;
  const units = options?.ysfOnly
    ? [`ysfgateway@${slug}.service`]
    : options?.p25Only
    ? [`p25gateway@${slug}.service`]
    : options?.nxdnOnly
    ? [`nxdngateway@${slug}.service`]
    : options?.md380Only
    ? [`md380-emu@${slug}.service`]
    : options?.stfuOnly
    ? [`stfu@${slug}.service`]
    : options?.mmdvmOnly
    ? [`mmdvm_bridge@${slug}.service`]
    : [
        `analog_bridge@${slug}.service`,
        `md380-emu@${slug}.service`,
        `mmdvm_bridge@${slug}.service`,
        `stfu@${slug}.service`,
        `ysfgateway@${slug}.service`,
        `p25gateway@${slug}.service`,
        `nxdngateway@${slug}.service`,
      ];

  for (const unit of units) {
    if (isLive) {
      const didStop = await stopAndRemoveSingleUnit(unit, true);
      if (didStop) stoppedServices.push(unit);
    } else {
      stoppedServices.push(unit);
    }
  }

  const slugFolder = getBridgeInstanceDir(slug);
  if (isLive) {
    const liveTargets: [string, string][] = options?.ysfOnly
      ? [
          [slugFolder, `YSFGateway-${slug}.ini`],
          ['/opt/YSFGateway', `YSFGateway-${slug}.ini`],
        ]
      : options?.p25Only
      ? [
          [slugFolder, `P25Gateway-${slug}.ini`],
          ['/opt/P25Gateway', `P25Gateway-${slug}.ini`],
        ]
      : options?.nxdnOnly
      ? [
          [slugFolder, `NXDNGateway-${slug}.ini`],
          ['/opt/NXDNGateway', `NXDNGateway-${slug}.ini`],
        ]
      : options?.md380Only
      ? [
          [slugFolder, `md380-emu-${slug}.env`],
          ['/etc/default', `md380-emu-${slug}`],
        ]
      : options?.stfuOnly
      ? []
      : options?.mmdvmOnly
      ? [
          [slugFolder, `mmdvm_bridge-${slug}.ini`],
          ['/opt/MMDVM_Bridge', `mmdvm_bridge-${slug}.ini`],
        ]
      : [
          ['/opt/Analog_Bridge', `Analog_Bridge_${slug}.ini`],
          ['/etc/default', `md380-emu-${slug}`],
          ['/opt/MMDVM_Bridge', `mmdvm_bridge-${slug}.ini`],
          ['/opt/MMDVM_Bridge', `DVSwitch_${slug}.ini`],
          ['/opt/MMDVM_Bridge', `${slug}.ini`],
          ['/opt/YSFGateway', `YSFGateway-${slug}.ini`],
          ['/opt/P25Gateway', `P25Gateway-${slug}.ini`],
          ['/opt/NXDNGateway', `NXDNGateway-${slug}.ini`],
        ];
    for (const [dir, file] of liveTargets) {
      const removedPath = safeUnlinkInDir(dir, file);
      if (removedPath) removedFiles.push(removedPath);
    }

    // Delete on-disk per-slug logs (/opt/dvswitch/instances/<slug>/logs, /var/log/mmdvm & /var/log/dvswitch)
    if (!options?.stfuOnly && !options?.mmdvmOnly) {
      removedFiles.push(...removeBridgeLogFilesForSlug(slug, options));
    }

    // Delete dedicated /opt/dvswitch/instances/<slug> directory, legacy /opt/MMDVM_Bridge/instances/<slug>, and /tmp/ABInfo_*.json
    if (!options?.ysfOnly && !options?.p25Only && !options?.nxdnOnly && !options?.md380Only && !options?.stfuOnly && !options?.mmdvmOnly) {
      const dedicatedInstanceDir = path.resolve('/opt/dvswitch/instances', slug);
      if (dedicatedInstanceDir.startsWith('/opt/dvswitch/instances' + path.sep) && fs.existsSync(dedicatedInstanceDir)) {
        try {
          fs.rmSync(dedicatedInstanceDir, { recursive: true, force: true });
          removedFiles.push(dedicatedInstanceDir);
        } catch {
          // Non-fatal
        }
      }
      const instanceDir = path.resolve('/opt/MMDVM_Bridge/instances', slug);
      if (instanceDir.startsWith('/opt/MMDVM_Bridge/instances' + path.sep) && fs.existsSync(instanceDir)) {
        try {
          fs.rmSync(instanceDir, { recursive: true, force: true });
          removedFiles.push(instanceDir);
        } catch {
          // Non-fatal
        }
      }
      if (options?.bridge) {
        const abInfoPath = findAbInfoFileForBridge(options.bridge);
        if (abInfoPath) {
          const unlinkedAb = safeUnlinkInDir('/tmp', path.basename(abInfoPath));
          if (unlinkedAb) removedFiles.push(unlinkedAb);
        }
      }
    }

    try {
      await execFileAsync('systemctl', ['daemon-reload']);
    } catch {
      // Non-fatal
    }
    try {
      await execFileAsync('systemctl', ['reset-failed']);
    } catch {
      // Non-fatal
    }
  }

  // Also clean up any staged copies in ./deployed-configs/ and ./deployed-configs/instances/<slug>/
  const stagedFiles = options?.ysfOnly
    ? [`YSFGateway-${slug}.ini`]
    : options?.p25Only
    ? [`P25Gateway-${slug}.ini`]
    : options?.nxdnOnly
    ? [`NXDNGateway-${slug}.ini`]
    : options?.md380Only
    ? [`md380-emu-${slug}`, `md380-emu-${slug}.env`]
    : [
        `Analog_Bridge_${slug}.ini`,
        `md380-emu-${slug}`,
        `md380-emu-${slug}.env`,
        `mmdvm_bridge-${slug}.ini`,
        `DVSwitch_${slug}.ini`,
        `${slug}.ini`,
        `YSFGateway-${slug}.ini`,
        `P25Gateway-${slug}.ini`,
        `NXDNGateway-${slug}.ini`,
      ];
  for (const file of stagedFiles) {
    const removedPath = safeUnlinkInDir(DEPLOYED_CONFIG_DIR, file);
    if (removedPath) removedFiles.push(removedPath);
  }
  if (!options?.ysfOnly && !options?.p25Only && !options?.nxdnOnly && !options?.md380Only && !options?.stfuOnly && !options?.mmdvmOnly) {
    const stagedInstancesRoot = path.resolve(DEPLOYED_CONFIG_DIR, 'instances');
    const stagedSlugDir = path.resolve(stagedInstancesRoot, slug);
    if (stagedSlugDir.startsWith(stagedInstancesRoot + path.sep) && fs.existsSync(stagedSlugDir)) {
      try {
        fs.rmSync(stagedSlugDir, { recursive: true, force: true });
        removedFiles.push(stagedSlugDir);
      } catch {
        // Non-fatal
      }
    }
  }

  return { stoppedServices, removedFiles };
}

function detectLocalHostIp(): string {
  try {
    const ifaces = os.networkInterfaces();
    const candidates: string[] = [];
    for (const entries of Object.values(ifaces)) {
      if (!entries) continue;
      for (const info of entries) {
        if (info.family === 'IPv4' && !info.internal && info.address) {
          candidates.push(info.address);
        }
      }
    }
    const lanIp = candidates.find(
      (ip) =>
        ip.startsWith('192.168.') ||
        ip.startsWith('10.') ||
        /^172\.(1[6-9]|2\d|3[01])\./.test(ip)
    );
    return lanIp ?? candidates[0] ?? '127.0.0.1';
  } catch {
    return '127.0.0.1';
  }
}

function detectHostEnvironment(): HostEnvironment {
  if (IS_DEMO_MODE) {
    return {
      mode: 'workbench',
      hostname: 'demo-hub.local',
      localIp: '127.0.0.1',
      osRelease: 'Debian GNU/Linux 13 (trixie) — Live Demo Sandbox',
      architecture: 'amd64',
      dvswitchInstalled: true,
      qx18bInstalled: false,
      analogReflectorInstalled: true,
      dvReflectorsInstalled: true,
      p25ReflectorInstalled: true,
      ysfReflectorInstalled: true,
      nxdnReflectorInstalled: true,
      configWritable: false,
      demoMode: true,
    };
  }

  let osRelease = `${os.type()} ${os.release()}`;
  try {
    if (fs.existsSync('/etc/os-release')) {
      const raw = fs.readFileSync('/etc/os-release', 'utf8');
      const match = raw.match(/^PRETTY_NAME="?([^"\n]+)"?/m);
      if (match) osRelease = match[1];
    }
  } catch {
    // Fallback to os.type()/release()
  }

  const dvswitchInstalled =
    fs.existsSync('/opt/Analog_Bridge') ||
    fs.existsSync('/opt/MMDVM_Bridge') ||
    fs.existsSync('/opt/Analog_Bridge/Analog_Bridge.ini') ||
    fs.existsSync('/opt/MMDVM_Bridge/MMDVM_Bridge.ini');

  const isRootLinux =
    process.platform === 'linux' &&
    typeof process.getuid === 'function' &&
    process.getuid() === 0;

  const liveModeRequested =
    process.env.DVSWITCH_LIVE_MODE === 'true' ||
    (isRootLinux && dvswitchInstalled);

  const isLiveMode = liveModeRequested && (dvswitchInstalled || isRootLinux);
  let configWritable = false;
  if (isLiveMode) {
    const writableCandidates = ['/opt/Analog_Bridge', '/opt/MMDVM_Bridge', '/opt'];
    for (const candidate of writableCandidates) {
      try {
        if (fs.existsSync(candidate)) {
          fs.accessSync(candidate, fs.constants.W_OK);
          configWritable = true;
          break;
        }
      } catch {
        // Try next candidate
      }
    }
    if (!configWritable && isRootLinux) {
      configWritable = true;
    }
  }

  const detectBinaryOrUnit = (paths: string[]): boolean =>
    paths.some((p) => {
      try {
        return fs.existsSync(p);
      } catch {
        return false;
      }
    });

  return {
    mode: isLiveMode ? 'live-debian' : 'workbench',
    hostname: os.hostname(),
    localIp: detectLocalHostIp(),
    osRelease,
    architecture: os.arch() === 'x64' ? 'amd64' : os.arch(),
    dvswitchInstalled,
    qx18bInstalled: isLiveMode ? fs.existsSync('/opt/qx18b-usrp/qx18b_usrp.py') : false,
    analogReflectorInstalled: isLiveMode
      ? detectBinaryOrUnit([
          '/opt/Analog_Reflector/Analog_Reflector',
          '/usr/bin/Analog_Reflector',
          '/lib/systemd/system/analog_reflector.service',
          '/usr/lib/systemd/system/analog_reflector.service',
          '/etc/systemd/system/analog_reflector.service',
        ])
      : false,
    p25ReflectorInstalled: isLiveMode
      ? detectBinaryOrUnit([
          '/opt/P25Reflector/P25Reflector',
          '/usr/bin/P25Reflector',
          '/lib/systemd/system/p25reflector.service',
          '/usr/lib/systemd/system/p25reflector.service',
          '/etc/systemd/system/p25reflector.service',
        ])
      : false,
    ysfReflectorInstalled: isLiveMode
      ? detectBinaryOrUnit([
          '/usr/local/bin/YSFReflector',
          '/usr/bin/YSFReflector',
          '/opt/YSFReflector/YSFReflector',
          '/etc/systemd/system/ysfreflector.service',
          '/lib/systemd/system/ysfreflector.service',
          '/usr/lib/systemd/system/ysfreflector.service',
        ])
      : false,
    configWritable,
  };
}

interface StoredAuthRecord {
  username: string;
  passwordHash: string;
  updatedAt: string;
}

interface ActiveSession {
  username: string;
  role: ConsoleUserRole;
  allowedNodes: string[];
  allowAllNodes: boolean;
  allowWeatherAlerts: boolean;
  weatherAllowAllNodes: boolean;
  weatherAllowedNodes: string[];
  passwordHashFingerprint: string;
  authSource: 'env' | 'store' | 'demo';
  createdAt: number;
  expiresAt: number;
}

const SESSION_TTL_MS = 24 * 60 * 60 * 1000;
const DEMO_SESSION_TTL_MS = 2 * 60 * 60 * 1000;
const MAX_DEMO_SESSIONS = 200;
const LOGIN_WINDOW_MS = 5 * 60 * 1000;
const MAX_LOGIN_FAILURES = 15;
const MAX_DEMO_LOGINS_PER_WINDOW = 25;

const activeSessions = new Map<string, ActiveSession>();
const loginFailures = new Map<string, { count: number; resetAt: number }>();
const demoLoginAttempts = new Map<string, { count: number; resetAt: number }>();

function checkAndRecordDemoLoginRateLimit(clientKey: string): boolean {
  const now = Date.now();
  // Prune expired buckets to keep map bounded
  if (demoLoginAttempts.size > 500) {
    for (const [k, v] of demoLoginAttempts.entries()) {
      if (v.resetAt <= now) demoLoginAttempts.delete(k);
    }
  }
  const existing = demoLoginAttempts.get(clientKey);
  if (!existing || existing.resetAt <= now) {
    demoLoginAttempts.set(clientKey, { count: 1, resetAt: now + LOGIN_WINDOW_MS });
    return false;
  }
  if (existing.count >= MAX_DEMO_LOGINS_PER_WINDOW) {
    return true;
  }
  existing.count += 1;
  return false;
}

function hashFingerprint(raw: string): string {
  return crypto.createHash('sha256').update(raw, 'utf8').digest('hex').slice(0, 24);
}

let remoteControlHandle: RemoteControlHandle | null = null;

function revokeSessionsForUser(username: string): void {
  const needle = username.trim().toLowerCase();
  for (const [token, sess] of activeSessions.entries()) {
    if (sess.username.toLowerCase() === needle) {
      activeSessions.delete(token);
      remoteControlHandle?.revokeSessionsForAdminToken(token);
    }
  }
}

function createSession(
  username: string,
  role: ConsoleUserRole = 'admin',
  authSource: 'env' | 'store' | 'demo' = 'store',
  options?: {
    allowedNodes?: string[];
    allowAllNodes?: boolean;
    allowWeatherAlerts?: boolean;
    weatherAllowAllNodes?: boolean;
    weatherAllowedNodes?: string[];
    passwordHash?: string;
  }
): string {
  const now = Date.now();
  // Prune expired sessions
  for (const [key, sess] of activeSessions.entries()) {
    if (sess.expiresAt <= now) {
      activeSessions.delete(key);
    }
  }
  if (authSource === 'demo' && activeSessions.size >= MAX_DEMO_SESSIONS) {
    const oldestKey = activeSessions.keys().next().value;
    if (oldestKey) {
      activeSessions.delete(oldestKey);
    }
  }
  const token = crypto.randomBytes(32).toString('hex');
  activeSessions.set(token, {
    username,
    role,
    allowedNodes: role === 'admin' ? [] : [...(options?.allowedNodes ?? [])],
    allowAllNodes: role === 'admin' ? true : Boolean(options?.allowAllNodes),
    allowWeatherAlerts: role === 'admin' ? true : Boolean(options?.allowWeatherAlerts),
    weatherAllowAllNodes: role === 'admin' ? true : Boolean(options?.weatherAllowAllNodes),
    weatherAllowedNodes: role === 'admin' ? [] : [...(options?.weatherAllowedNodes ?? [])],
    passwordHashFingerprint: options?.passwordHash ? hashFingerprint(options.passwordHash) : '',
    authSource,
    createdAt: now,
    expiresAt: now + (authSource === 'demo' ? DEMO_SESSION_TTL_MS : SESSION_TTL_MS),
  });
  return token;
}

function extractBearerToken(req: express.Request): string | null {
  const header = req.headers.authorization;
  if (typeof header !== 'string') return null;
  const match = header.match(/^Bearer\s+([A-Za-z0-9._-]{32,128})$/);
  return match ? match[1] : null;
}

function getSessionFromRequest(req: express.Request): ActiveSession | null {
  const token = extractBearerToken(req);
  if (!token) return null;
  const session = activeSessions.get(token);
  if (!session) return null;
  if (session.expiresAt <= Date.now()) {
    activeSessions.delete(token);
    return null;
  }
  if (session.authSource === 'store') {
    const users = loadUsersFile(USERS_FILE);
    const user = findUserByUsername(users, session.username);
    if (!user || user.status === 'disabled') {
      activeSessions.delete(token);
      return null;
    }
    if (
      session.passwordHashFingerprint &&
      hashFingerprint(user.passwordHash) !== session.passwordHashFingerprint
    ) {
      activeSessions.delete(token);
      return null;
    }
    // Live-sync role, node, and Weather Alerts permissions if updated by an Admin
    session.role = user.role;
    session.allowedNodes = user.role === 'admin' ? [] : [...user.allowedNodes];
    session.allowAllNodes = user.role === 'admin' ? true : Boolean(user.allowAllNodes);
    session.allowWeatherAlerts = user.role === 'admin' ? true : Boolean(user.allowWeatherAlerts);
    session.weatherAllowAllNodes = user.role === 'admin' ? true : Boolean(user.weatherAllowAllNodes);
    session.weatherAllowedNodes = user.role === 'admin' ? [] : [...user.weatherAllowedNodes];
  }
  return session;
}

function isLoginRateLimited(clientKey: string): boolean {
  const now = Date.now();
  const entry = loginFailures.get(clientKey);
  if (!entry) return false;
  if (entry.resetAt <= now) {
    loginFailures.delete(clientKey);
    return false;
  }
  return entry.count >= MAX_LOGIN_FAILURES;
}

function recordLoginFailure(clientKey: string) {
  const now = Date.now();
  const entry = loginFailures.get(clientKey);
  if (!entry || entry.resetAt <= now) {
    loginFailures.set(clientKey, { count: 1, resetAt: now + LOGIN_WINDOW_MS });
  } else {
    entry.count += 1;
  }
}

function clearLoginFailures(clientKey: string) {
  loginFailures.delete(clientKey);
}

function isStationConfigured(
  station: StationIdentity,
  requireDvswitch: boolean = hostEnv.dvswitchInstalled
): boolean {
  const hasCallsign = Boolean(station.callsign?.trim());
  const hasCore = requireDvswitch
    ? Boolean(hasCallsign && station.dmrId?.trim())
    : hasCallsign;
  if (!hasCore) return false;
  if (typeof station.configured === 'boolean') {
    return station.configured;
  }
  const cleanCall = station.callsign.trim().toUpperCase();
  if (cleanCall === 'W1AW' || cleanCall === 'N0CALL') return false;
  if (!requireDvswitch) return true;
  const cleanDmr = station.dmrId.trim();
  return cleanDmr !== '3100001' && cleanDmr !== '1234567';
}

function latLonToGridSquare(lat: number, lon: number): string {
  const clampedLat = Math.max(-89.9999, Math.min(89.9999, lat));
  const clampedLon = Math.max(-179.9999, Math.min(179.9999, lon));
  const adjLon = clampedLon + 180;
  const adjLat = clampedLat + 90;

  const fieldLon = String.fromCharCode(65 + Math.floor(adjLon / 20));
  const fieldLat = String.fromCharCode(65 + Math.floor(adjLat / 10));
  const squareLon = Math.floor((adjLon % 20) / 2);
  const squareLat = Math.floor(adjLat % 10);
  const subLon = String.fromCharCode(97 + Math.floor(((adjLon % 2) / 2) * 24));
  const subLat = String.fromCharCode(97 + Math.floor((adjLat % 1) * 24));

  return `${fieldLon}${fieldLat}${squareLon}${squareLat}${subLon}${subLat}`;
}

const STRICT_IANA_TZ_RE = /^[A-Za-z0-9_+-]+(?:\/[A-Za-z0-9_+-]+){0,2}$/;

function isSafeSystemTimezone(tz: string): boolean {
  const trimmed = tz.trim();
  if (!trimmed || trimmed.length > 64 || trimmed.startsWith('-')) return false;
  if (!STRICT_IANA_TZ_RE.test(trimmed) || !isValidIanaTimezone(trimmed)) return false;
  const zoneinfoRoot = '/usr/share/zoneinfo';
  if (fs.existsSync(zoneinfoRoot)) {
    const resolved = path.resolve(zoneinfoRoot, trimmed);
    if (!resolved.startsWith(zoneinfoRoot + path.sep) || !fs.existsSync(resolved)) {
      return false;
    }
  }
  return true;
}

function resolveTimedatectlBinary(): string {
  for (const candidate of ['/usr/bin/timedatectl', '/bin/timedatectl']) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return 'timedatectl';
}

async function applyHostSystemTimezone(
  timeZone: string,
  opts: { isLiveDebian: boolean; isDemoMode: boolean }
): Promise<{
  applied: boolean;
  skipped?: boolean;
  command: string;
  usedSudo?: boolean;
  message: string;
}> {
  const safeTz = timeZone.trim();
  if (!isSafeSystemTimezone(safeTz)) {
    return {
      applied: false,
      command: 'timedatectl set-timezone',
      message: `Rejected invalid IANA timezone "${safeTz}".`,
    };
  }

  const command = `timedatectl set-timezone ${safeTz}`;
  if (!opts.isLiveDebian || opts.isDemoMode) {
    return {
      applied: false,
      skipped: true,
      command,
      message: `Workbench preview: would run "${command}" on a live Debian host.`,
    };
  }

  const bin = resolveTimedatectlBinary();
  const isRoot = typeof process.getuid === 'function' && process.getuid() === 0;

  try {
    await execFileAsync(bin, ['set-timezone', safeTz], { timeout: 10_000 });
    if (process.env.TZ) {
      process.env.TZ = safeTz;
    }
    return {
      applied: true,
      command,
      usedSudo: false,
      message: `Updated host OS timezone to ${safeTz} via ${command}.`,
    };
  } catch (primaryErr) {
    if (!isRoot) {
      try {
        await execFileAsync('sudo', ['-n', bin, 'set-timezone', safeTz], { timeout: 10_000 });
        if (process.env.TZ) {
          process.env.TZ = safeTz;
        }
        return {
          applied: true,
          command: `sudo -n ${command}`,
          usedSudo: true,
          message: `Updated host OS timezone to ${safeTz} via sudo -n ${command}.`,
        };
      } catch (sudoErr) {
        const errMsg =
          (sudoErr as { stderr?: string })?.stderr?.trim() ||
          (sudoErr as Error)?.message ||
          'timedatectl failed';
        return {
          applied: false,
          command,
          message: `Could not update host OS timezone (${command}): ${errMsg}`,
        };
      }
    }
    const errMsg =
      (primaryErr as { stderr?: string })?.stderr?.trim() ||
      (primaryErr as Error)?.message ||
      'timedatectl failed';
    return {
      applied: false,
      command,
      message: `Could not update host OS timezone (${command}): ${errMsg}`,
    };
  }
}

function detectHostSystemTimezone(): string {
  try {
    const linkTarget = fs.readlinkSync('/etc/localtime');
    const match = linkTarget.match(/zoneinfo\/([A-Za-z0-9_+\/-]+)$/);
    if (match?.[1] && isValidIanaTimezone(match[1])) {
      return match[1];
    }
  } catch {
    // ignore missing or non-symlink /etc/localtime
  }
  try {
    if (fs.existsSync('/etc/timezone')) {
      const tzFile = fs.readFileSync('/etc/timezone', 'utf8').trim();
      if (tzFile && isValidIanaTimezone(tzFile)) {
        return tzFile;
      }
    }
  } catch {
    // ignore unreadable /etc/timezone
  }
  const envTz = (process.env.TZ ?? '').trim();
  if (envTz && isValidIanaTimezone(envTz)) {
    return envTz;
  }
  return getRuntimeFallbackTimezone();
}

async function resolveTimezoneFromCoordinates(
  lat: number,
  lon: number,
  country?: string,
  state?: string
): Promise<string> {
  if (Number.isFinite(lat) && Number.isFinite(lon)) {
    try {
      const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat.toFixed(4)}&longitude=${lon.toFixed(4)}&timezone=auto&forecast_days=1`;
      const response = await fetch(url, {
        headers: { Accept: 'application/json', 'User-Agent': 'DVSwitch-Console/1.0' },
        signal: AbortSignal.timeout(3000),
      });
      if (response.ok) {
        const data = (await response.json()) as { timezone?: unknown };
        if (typeof data?.timezone === 'string' && isValidIanaTimezone(data.timezone)) {
          return data.timezone.trim();
        }
      }
    } catch {
      // Fallback cleanly to deterministic offline inference
    }
  }
  return inferOfflineTimezoneFromLocation({ lat, lon, country, state });
}

function inferCountryCodeFromPostal(zip: string): string | null {
  const trimmed = zip.trim();
  if (/^\d{5}(?:-\d{4})?$/.test(trimmed)) return 'us';
  if (/^[A-Za-z]\d[A-Za-z](?:[ -]?\d[A-Za-z]\d)?$/.test(trimmed)) return 'ca';
  if (/^[A-Za-z]{1,2}\d[A-Za-z\d]?\s*\d[A-Za-z]{2}$/.test(trimmed)) return 'gb';
  return null;
}

async function resolveTimezoneFromPostalCode(
  rawZip: string,
  fallbackLat?: number,
  fallbackLon?: number
): Promise<{ timezone: string; latitude?: number; longitude?: number } | null> {
  const trimmed = rawZip.trim();
  const country = inferCountryCodeFromPostal(trimmed);
  if (country && /^[A-Za-z0-9 -]{3,12}$/.test(trimmed)) {
    const normalizedZip =
      country === 'ca'
        ? trimmed.replace(/\s+/g, '').slice(0, 3).toUpperCase()
        : country === 'us'
          ? trimmed.slice(0, 5)
          : trimmed;
    try {
      const endpoint = `https://api.zippopotam.us/${country}/${encodeURIComponent(normalizedZip)}`;
      const response = await fetch(endpoint, {
        headers: { Accept: 'application/json', 'User-Agent': 'DVSwitch-Console/1.0' },
        signal: AbortSignal.timeout(4000),
      });
      if (response.ok) {
        const data = (await response.json()) as {
          places?: Array<{
            longitude?: string;
            latitude?: string;
            state?: string;
            'state abbreviation'?: string;
          }>;
        };
        const place = Array.isArray(data.places) ? data.places[0] : undefined;
        const lat = Number(place?.latitude);
        const lon = Number(place?.longitude);
        if (Number.isFinite(lat) && Number.isFinite(lon)) {
          const region = String(place?.['state abbreviation'] || place?.state || '').trim();
          const timezone = await resolveTimezoneFromCoordinates(lat, lon, country, region);
          return {
            timezone,
            latitude: Number(lat.toFixed(4)),
            longitude: Number(lon.toFixed(4)),
          };
        }
      }
    } catch {
      // Fall through to coordinate-based resolution
    }
  }
  if (
    typeof fallbackLat === 'number' &&
    typeof fallbackLon === 'number' &&
    Number.isFinite(fallbackLat) &&
    Number.isFinite(fallbackLon) &&
    !(fallbackLat === 0 && fallbackLon === 0)
  ) {
    const timezone = await resolveTimezoneFromCoordinates(fallbackLat, fallbackLon, country ?? undefined);
    return { timezone };
  }
  return null;
}

function createInitialState(): {
  auth: StoredAuthRecord | null;
  station: StationIdentity;
  bridges: BridgeConfig[];
  allstar: AllStarConfig;
  allmon3: Allmon3Config;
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
  demoServer: DemoServerConfig;
  webPyuc: WebPyucConfig;
  services: ServiceUnit[];
  heard: HeardEntry[];
  logs: LogEntry[];
} {
  const now = Date.now();
  const fmt = (msAgo: number) => new Date(now - msAgo).toISOString();

  return {
    auth: null,
    station: {
      callsign: '',
      dmrId: '',
      nxdnId: '',
      repeaterSuffix: '11',
      ysfSuffix: 'RPT',
      location: '',
      gridSquare: '',
      zipCode: '',
      timezoneMode: 'auto-zip',
      timezone: '',
      latitude: 41.7147,
      longitude: -72.7272,
      rxFrequency: 444550000,
      txFrequency: 444550000,
      brandmeisterPassword: '',
      brandmeisterSsid: '',
      configured: false,
    },
    bridges: [],
    allstar: {
      nodeNumber: '',
      nodePassword: '',
      registrationServer: 'register.allstarlink.org',
      enableHttpRegistration: true,
      iaxPort: 4569,
      managerAdminSecret: 'llcgi',
      rxChannel: 'usrp',
      usrpTxPort: 34001,
      usrpRxPort: 32001,
      duplex: 0,
      idRecording: '',
      idTimeSec: 540,
      politeIdMs: 30000,
      hangTimeMs: 100,
      txTimeoutSec: 180,
      statpostEnabled: true,
      statpostUrl: 'http://stats.allstarlink.org/uhandler',
      nodes: [],
      remoteNodes: [],
      scheduledConnections: [],
      echolink: {
        enabled: false,
        callsign: '',
        password: '',
        nodeNumber: '',
        astNode: '',
        sysopName: '',
        qth: '',
        email: '',
        maxStations: 20,
        rtcpTimeout: 10,
        confMode: false,
        server1: 'nasouth.echolink.org',
        server2: 'naeast.echolink.org',
        server3: 'servers.echolink.org',
        erxGain: -3,
        etxGain: 3,
        eannMode: 2,
        permit: '',
        deny: '',
      },
    },
    analogReflector: {
      enableAtBoot: false,
      nodeName: 'DVSwitch',
      dmrID: '',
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
      autoMute: true,
      clientDebugMode: false,
      clientModes: ['Intercom', 'DMR', 'STFU', 'DSTAR|D-Star', 'NXDN', 'P25', 'YSF', 'ASL|AllStar'],
      aslBridges: [],
      abBridges: [],
      activeMode: 'DMR',
      activeTalkgroup: '',
      activeTalkgroupLabel: '',
    },
    allmon3: {
      enableAtBoot: false,
      webProtocol: 'http',
      webHost: '',
      webPort: 80,
      webPath: '/allmon3/',
      headerTitle: 'AllStarLink 3 — Allmon3 Dashboard',
      footerText: 'Managed by DVSwitch Console',
      logoImg: '',
      wsBindAddr: '',
      syscmds: DEFAULT_ALLMON3_SYSCMDS.map((c) => ({ ...c })),
      voterTitles: [],
      webUseRaw: false,
      webCustomRaw: '',
      menuEnabled: true,
      menuSections: [],
      nodes: [],
    } as Allmon3Config,
    p25Reflector: {
      enableAtBoot: true,
      daemon: false,
      localHostNumber: '10100',
      port: 41000,
      idLookupName: '/var/lib/mmdvm/DMRIds.dat',
      idLookupTime: 24,
      displayLevel: 0,
      fileLevel: 1,
      filePath: '/var/log/mmdvm',
      fileRoot: 'P25Reflector',
      debug: false,
    } as P25ReflectorConfig,
    ysfReflector: {
      enableAtBoot: true,
      daemon: false,
      name: 'US-DVSWITCH',
      description: 'DVSwitch YSF',
      port: 42000,
      displayLevel: 0,
      fileLevel: 1,
      filePath: '/var/log/YSFReflector',
      fileRoot: 'YSFReflector',
      debug: false,
      blockListFile: '/etc/YSFReflector/deny.db',
      blockListTime: 5,
    } as YsfReflectorConfig,
    reflectors: [] as ReflectorInstance[],
    sa818: { ...DEFAULT_SA818_CONFIG },
    sa818Radios: [],
    qx18b: { ...DEFAULT_QX18B_CONFIG },
    installer: {
      architecture: 'amd64',
      installMmdvmBridge: true,
      installAnalogBridge: true,
      installMd380Emu: true,
      installYsfGateway: true,
      installP25Gateway: true,
      installNxdnGateway: false,
      installDvReflectors: false,
      installP25Reflector: false,
      installYsfReflector: false,
      installNxdnReflector: false,
      installAnalogReflector: false,
      installQx18b: false,
      installLocalAllStarLink: true,
      installAsl3UpdateNodelist: true,
      aslNodeLookupMethod: 'both',
      installAllmon3: false,
      aslIaxPort: 4569,
      installWebGuiService: true,
      webGuiPort: 8081,
      webGuiHttpsEnabled: true,
      webGuiHttpsPort: DEFAULT_HTTPS_PORT,
      webGuiTlsCertPath: DEFAULT_TLS_CERT_PATH,
      webGuiTlsKeyPath: DEFAULT_TLS_KEY_PATH,
      webGuiRedirectHttpToHttps: false,
      configureUfwFirewall: true,
      enableQemuArmhfCompat: true,
      backupExistingConfigs: true,
      vocoderDevicePath: '/dev/ttyUSB0',
      initialInstallCompleted: false,
    },
    modules: { ...DEFAULT_ENABLED_MODULES },
    sslProxy: { ...DEFAULT_SSL_PROXY_CONFIG },
    landingPage: {
      ...DEFAULT_LANDING_PAGE_CONFIG,
      infoBlocks: [],
      repeaters: [],
      nets: [],
      links: [],
    },
    demoServer: { ...DEFAULT_DEMO_SERVER_CONFIG },
    webPyuc: (() => {
      const initialPyucFreq = pickRandomBridgeFrequencyHz();
      return {
        enabled: true,
        aslNodeNumber: WEB_PYUC_ASL_NODE_NUMBER,
        usrpTxPort: WEB_PYUC_USRP_TX_PORT,
        usrpRxPort: WEB_PYUC_USRP_RX_PORT,
        activeMode: 'ASL',
        activeTalkgroup: WEB_PYUC_ASL_NODE_NUMBER,
        activeTalkgroupLabel: `ASL3 Node ${WEB_PYUC_ASL_NODE_NUMBER} (Web pyUC)`,
        dmrMasterAddress: '3102.master.brandmeister.network',
        dmrMasterPort: 62031,
        dmrMasterPassword: '',
        dmrTimeslot: 2,
        dmrColorCode: 1,
        vocoderEngine: 'md380-emu',
        vocoderPort: 2480,
        rxFrequency: initialPyucFreq,
        txFrequency: initialPyucFreq,
        callsignOverride: '',
        dmrIdOverride: '',
        rxAudioGain: 0,
        txAudioGain: 0,
      } as WebPyucConfig;
    })(),
    services: [
      {
        unit: 'mmdvm_bridge.service',
        label: 'MMDVM_Bridge',
        description: 'Multi-mode digital voice network bridge (DMR / YSF / P25 / D-STAR / NXDN)',
        status: 'stopped',
        pid: null,
        memoryMb: 0,
        cpuPct: 0,
        uptimeSec: 0,
        ports: ['UDP 62031', 'UDP 31100', 'UDP 31103'],
        configPath: '/opt/MMDVM_Bridge/MMDVM_Bridge.ini',
      },
      {
        unit: 'analog_bridge.service',
        label: 'Analog_Bridge',
        description: 'AMBE/IMBE TLV to 8kHz 16-bit PCM USRP audio transcoder',
        status: 'stopped',
        pid: null,
        memoryMb: 0,
        cpuPct: 0,
        uptimeSec: 0,
        ports: ['UDP 32001', 'UDP 34001'],
        configPath: '/opt/Analog_Bridge/Analog_Bridge.ini',
      },
      {
        unit: 'md380-emu.service',
        label: 'md380-emu',
        description: 'Software AMBE+2 vocoder emulator daemon (armhf / qemu-user-static)',
        status: 'stopped',
        pid: null,
        memoryMb: 0,
        cpuPct: 0,
        uptimeSec: 0,
        ports: ['UDP 2470'],
        configPath: '/opt/md380-emu/md380-emu',
      },
      {
        unit: 'ysfgateway.service',
        label: 'YSFGateway',
        description: 'Yaesu System Fusion reflector directory and room gateway',
        status: 'stopped',
        pid: null,
        memoryMb: 0,
        cpuPct: 0,
        uptimeSec: 0,
        ports: ['UDP 42000', 'UDP 4200'],
        configPath: '/opt/YSFGateway/YSFGateway.ini',
      },
      {
        unit: 'p25gateway.service',
        label: 'P25Gateway',
        description: 'APCO Project 25 reflector routing gateway',
        status: 'stopped',
        pid: null,
        memoryMb: 0,
        cpuPct: 0,
        uptimeSec: 0,
        ports: ['UDP 42020'],
        configPath: '/opt/P25Gateway/P25Gateway.ini',
      },
      {
        unit: 'nxdngateway.service',
        label: 'NXDNGateway',
        description: 'NXDN digital voice reflector gateway',
        status: 'stopped',
        pid: null,
        memoryMb: 0,
        cpuPct: 0,
        uptimeSec: 0,
        ports: ['UDP 42021'],
        configPath: '/opt/NXDNGateway/NXDNGateway.ini',
      },
      {
        unit: 'analog_reflector.service',
        label: 'Analog_Reflector',
        description: 'Multi-client WebRTC / DVSwitch Mobile audio reflector hub',
        status: 'stopped',
        pid: null,
        memoryMb: 0,
        cpuPct: 0,
        uptimeSec: 0,
        ports: ['TCP 8082', 'UDP 52000'],
        configPath: '/opt/Analog_Reflector/Analog_Reflector.json',
      },
    ],
    heard: [],
    logs: [
      {
        id: 'log-1',
        timestamp: fmt(5_000),
        unit: 'dvswitch-webgui.service',
        level: 'INFO',
        message: 'DVSwitch Console initialized. Complete Station ID and System Installer to deploy services.',
      },
    ],
  };
}

function createDemoState(
  defaults: ReturnType<typeof createInitialState>
): ReturnType<typeof createInitialState> {
  const now = Date.now();
  const fmt = (msAgo: number) => new Date(now - msAgo).toISOString();

  const demoBridges: BridgeConfig[] = [
    {
      id: 'demo-dmr-1',
      instanceSlug: 'dmr-brandmeister',
      name: 'DMR BrandMeister Bridge',
      enabled: true,
      mode: 'DMR',
      endpointType: 'AllStar USRP',
      aslTargetMode: 'local',
      masterAddress: '3104.repeater.net',
      masterPort: 62031,
      masterPassword: 'demo-redacted',
      talkgroup: '3100',
      talkgroupLabel: 'USA Nationwide (TG 3100)',
      rxFrequency: 444550000,
      txFrequency: 444550000,
      timeslot: 2,
      colorCode: 1,
      tlvRxPort: 31100,
      tlvTxPort: 31103,
      usrpRxPort: 32001,
      usrpTxPort: 34001,
      usrpHost: '127.0.0.1',
      aslNodeNumber: '1991',
      linkToLink: true,
      vocoderEngine: 'md380-emu',
      vocoderPort: 2470,
      vocoderDevice: '/dev/ttyUSB0',
      ambeMode: 'DMR',
      txAudioGain: 0,
      rxAudioGain: 0,
      agcEnabled: true,
      jitterBufferMs: 40,
      minTxTimeMs: 250,
    },
    {
      id: 'demo-ysf-1',
      instanceSlug: 'ysf-americalink',
      name: 'YSF AmericaLink Bridge',
      enabled: true,
      mode: 'YSF',
      endpointType: 'AllStar USRP',
      aslTargetMode: 'local',
      masterAddress: '127.0.0.1',
      masterPort: 42000,
      masterPassword: '',
      talkgroup: '21080',
      talkgroupLabel: 'US-AmericaLink (21080)',
      rxFrequency: 444650000,
      txFrequency: 444650000,
      timeslot: 2,
      colorCode: 1,
      tlvRxPort: 31200,
      tlvTxPort: 31203,
      usrpRxPort: 32002,
      usrpTxPort: 34002,
      usrpHost: '127.0.0.1',
      aslNodeNumber: '1992',
      linkToLink: true,
      vocoderEngine: 'md380-emu',
      vocoderPort: 2471,
      vocoderDevice: '/dev/ttyUSB0',
      ambeMode: 'YSFN',
      txAudioGain: 0,
      rxAudioGain: 0,
      agcEnabled: true,
      jitterBufferMs: 40,
      minTxTimeMs: 250,
    },
    {
      id: 'demo-p25-1',
      instanceSlug: 'p25-worldwide',
      name: 'P25 Reflector Bridge',
      enabled: true,
      mode: 'P25',
      endpointType: 'AllStar USRP',
      aslTargetMode: 'local',
      masterAddress: '127.0.0.1',
      masterPort: 42020,
      masterPassword: '',
      talkgroup: '10200',
      talkgroupLabel: 'P25 Worldwide (TG 10200)',
      rxFrequency: 444750000,
      txFrequency: 444750000,
      timeslot: 2,
      colorCode: 1,
      tlvRxPort: 31300,
      tlvTxPort: 31303,
      usrpRxPort: 32003,
      usrpTxPort: 34003,
      usrpHost: '127.0.0.1',
      aslNodeNumber: '1993',
      linkToLink: true,
      vocoderEngine: 'md380-emu',
      vocoderPort: 2472,
      vocoderDevice: '/dev/ttyUSB0',
      ambeMode: 'P25',
      txAudioGain: 0,
      rxAudioGain: 0,
      agcEnabled: true,
      jitterBufferMs: 40,
      minTxTimeMs: 250,
    },
  ];

  const demoAslNodes: AllStarNodeConfig[] = [
    {
      id: 'demo-asl-hub',
      label: 'N0DEMO Public Hub Node',
      nodeNumber: '59999',
      nodePassword: '',
      registrationServer: 'register.allstarlink.org',
      enableHttpRegistration: true,
      rxChannel: 'dahdi-pseudo',
      duplex: 0,
      linkToLink: false,
      idRecording: '|iN0DEMO',
      idTimeSec: 540,
      politeIdMs: 30000,
      hangTimeMs: 100,
      txTimeoutSec: 180,
      statpostEnabled: false,
      statpostUrl: 'http://stats.allstarlink.org/uhandler',
    },
    {
      id: 'demo-asl-1991',
      label: 'DMR USRP Private Bridge',
      nodeNumber: '1991',
      nodePassword: '',
      registrationServer: 'register.allstarlink.org',
      enableHttpRegistration: false,
      rxChannel: 'usrp',
      usrpTxPort: 34001,
      usrpRxPort: 32001,
      duplex: 0,
      linkToLink: true,
      idRecording: '',
      disableId: true,
      idTimeSec: 540,
      politeIdMs: 30000,
      hangTimeMs: 100,
      txTimeoutSec: 180,
      statpostEnabled: false,
      statpostUrl: 'http://stats.allstarlink.org/uhandler',
      managedByBridgeId: 'demo-dmr-1',
    },
    {
      id: 'demo-asl-1992',
      label: 'YSF USRP Private Bridge',
      nodeNumber: '1992',
      nodePassword: '',
      registrationServer: 'register.allstarlink.org',
      enableHttpRegistration: false,
      rxChannel: 'usrp',
      usrpTxPort: 34002,
      usrpRxPort: 32002,
      duplex: 0,
      linkToLink: true,
      idRecording: '',
      disableId: true,
      idTimeSec: 540,
      politeIdMs: 30000,
      hangTimeMs: 100,
      txTimeoutSec: 180,
      statpostEnabled: false,
      statpostUrl: 'http://stats.allstarlink.org/uhandler',
      managedByBridgeId: 'demo-ysf-1',
    },
    {
      id: 'demo-asl-1993',
      label: 'P25 USRP Private Bridge',
      nodeNumber: '1993',
      nodePassword: '',
      registrationServer: 'register.allstarlink.org',
      enableHttpRegistration: false,
      rxChannel: 'usrp',
      usrpTxPort: 34003,
      usrpRxPort: 32003,
      duplex: 0,
      linkToLink: true,
      idRecording: '',
      disableId: true,
      idTimeSec: 540,
      politeIdMs: 30000,
      hangTimeMs: 100,
      txTimeoutSec: 180,
      statpostEnabled: false,
      statpostUrl: 'http://stats.allstarlink.org/uhandler',
      managedByBridgeId: 'demo-p25-1',
    },
  ];

  const demoReflectors: ReflectorInstance[] = [
    {
      id: 'demo-ref-ysf-1',
      slug: 'ysf-demo-hub',
      type: 'YSF',
      label: 'US-N0DEMO YSF Reflector',
      enableAtBoot: true,
      daemon: true,
      port: 42000,
      ysfName: 'US-N0DEMO',
      ysfDescription: 'DVSwitch Demo Hub',
      blockListFile: '/etc/YSFReflector/deny.db',
      blockListTime: 5,
      displayLevel: 0,
      fileLevel: 1,
      filePath: '/var/log/YSFReflector',
      fileRoot: 'YSFReflector',
      debug: false,
    },
    {
      id: 'demo-ref-p25-1',
      slug: 'p25-demo-hub',
      type: 'P25',
      label: 'P25 Demo Reflector 10999',
      enableAtBoot: true,
      daemon: true,
      port: 41000,
      localHostNumber: '10999',
      idLookupName: '/var/lib/mmdvm/DMRIds.dat',
      idLookupTime: 24,
      displayLevel: 0,
      fileLevel: 1,
      filePath: '/var/log/mmdvm',
      fileRoot: 'P25Reflector',
      debug: false,
    },
  ];

  return {
    ...defaults,
    station: {
      ...defaults.station,
      clubName: 'DVSwitch Live Demo Hub',
      callsign: 'N0DEMO',
      dmrId: '3100001',
      nxdnId: '10001',
      repeaterSuffix: '11',
      ysfSuffix: 'RPT',
      location: 'Sandbox Lab, US',
      gridSquare: 'FN31pr',
      configured: true,
    },
    bridges: demoBridges,
    allstar: {
      ...defaults.allstar,
      nodeNumber: '59999',
      nodePassword: '',
      nodes: demoAslNodes,
    },
    reflectors: demoReflectors,
    analogReflector: {
      ...defaults.analogReflector,
      nodeName: 'N0DEMO',
      dmrID: '3100001',
      enableAtBoot: false,
    },
    landingPage: {
      ...defaults.landingPage,
      enabled: true,
      dashboardEnabled: true,
      showLiveStatus: true,
      publicAudioMonitorEnabled: true,
      mode: 'club',
      siteTitle: 'DVSwitch Live Demo Hub',
      tagline: 'Interactive Read-Only Sandbox — Explore AllStarLink 3, Digital Bridges & Reflectors',
      callsign: 'N0DEMO',
      location: 'Sandbox Lab, US',
      gridSquare: 'FN31pr',
      aboutHeading: 'About This Live Demo',
      aboutText:
        'This read-only sandbox demonstrates the DVSwitch & AllStarLink 3 WebGUI. Visitors can explore the Public Dashboard and sign into the Live Demo Console with one click. Connecting to live AllStarLink nodes, digital talkgroups/reflectors, RF transmission (PTT), and server changes are disabled.',
    },
    services: defaults.services.map((svc) => {
      const isWebPyucGrouped = (WEB_PYUC_SERVICE_GROUP_UNITS as readonly string[]).includes(svc.unit);
      return {
        ...svc,
        status: isWebPyucGrouped ? 'stopped' : 'running',
        uptimeSec: isWebPyucGrouped ? 0 : 14820,
      };
    }),
    heard: [
      {
        id: 'demo-heard-1',
        timestamp: fmt(95_000),
        bridgeId: 'demo-dmr-1',
        bridgeName: 'DMR BrandMeister Bridge',
        mode: 'DMR',
        callsign: 'W1AW',
        dmrId: '3109001',
        operator: 'ARRL Demo Station',
        talkgroup: 'TG 3100',
        durationSec: 14,
        berPct: 0.2,
        lossPct: 0,
      },
      {
        id: 'demo-heard-2',
        timestamp: fmt(240_000),
        bridgeId: 'demo-ysf-1',
        bridgeName: 'YSF AmericaLink Bridge',
        mode: 'YSF',
        callsign: 'K0DEMO',
        dmrId: '3109002',
        operator: 'Demo Operator',
        talkgroup: 'US-AmericaLink',
        durationSec: 22,
        berPct: 0.1,
        lossPct: 0,
      },
      {
        id: 'demo-heard-3',
        timestamp: fmt(410_000),
        bridgeId: 'demo-p25-1',
        bridgeName: 'P25 Reflector Bridge',
        mode: 'P25',
        callsign: 'N9TEST',
        dmrId: '3109003',
        operator: 'Sandbox Station',
        talkgroup: 'TG 10200',
        durationSec: 9,
        berPct: 0.0,
        lossPct: 0,
      },
    ],
    logs: [
      {
        id: 'demo-log-1',
        timestamp: fmt(2_000),
        unit: 'dvswitch-webgui.service',
        level: 'INFO',
        message:
          'Live Demo Mode (Read-Only Sandbox) active — AllStarLink linking, Digital Talkgroup/Reflector tuning, TX/PTT, and host writes are disabled.',
      },
    ],
  };
}

function loadState() {
  const defaults = createInitialState();
  if (IS_DEMO_MODE) {
    return createDemoState(defaults);
  }
  try {
    if (fs.existsSync(STATE_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
      if (parsed && parsed.station && Array.isArray(parsed.bridges)) {
        const bridges: BridgeConfig[] = parsed.bridges.map((b: BridgeConfig) => ({
          ...b,
          aslTargetMode: b.aslTargetMode ?? (isLocalAslBridge(b) ? 'local' : 'remote'),
        }));
        // Ensure each md380-emu bridge has a unique, non-colliding UDP port
        // and each bridge <slug> has a unique random amateur frequency (144-148, 222-225, 430-449 MHz)
        const seenMd380Ports = new Set<number>();
        const seenBridgeFreqs = new Set<number>();
        for (const b of bridges) {
          if (bridgeUsesMd380Emu(b)) {
            const validPort =
              Number.isInteger(b.vocoderPort) && b.vocoderPort >= 1024 && b.vocoderPort <= 65535;
            if (!validPort || seenMd380Ports.has(b.vocoderPort)) {
              let nextPort = 2470;
              while (seenMd380Ports.has(nextPort)) {
                nextPort += 1;
              }
              b.vocoderPort = nextPort;
            }
            seenMd380Ports.add(b.vocoderPort);
          }
          const validRx = isValidBridgeFrequencyHz(b.rxFrequency);
          if (!validRx || seenBridgeFreqs.has(Math.round(b.rxFrequency!))) {
            const assigned = pickRandomBridgeFrequencyHz(seenBridgeFreqs);
            b.rxFrequency = assigned;
            b.txFrequency = assigned;
          } else {
            b.rxFrequency = Math.round(b.rxFrequency!);
            b.txFrequency = isValidBridgeFrequencyHz(b.txFrequency)
              ? Math.round(b.txFrequency!)
              : b.rxFrequency;
          }
          seenBridgeFreqs.add(b.rxFrequency);
        }
        const mergedAllstar: AllStarConfig = {
          ...defaults.allstar,
          ...(parsed.allstar ?? {}),
          nodes: Array.isArray(parsed.allstar?.nodes)
            ? parsed.allstar.nodes
            : parsed.allstar?.nodeNumber?.trim()
            ? undefined
            : [],
          remoteNodes: Array.isArray(parsed.allstar?.remoteNodes)
            ? parsed.allstar.remoteNodes
            : [],
          scheduledConnections: Array.isArray(parsed.allstar?.scheduledConnections)
            ? parsed.allstar.scheduledConnections
            : [],
          favoriteNodes: Array.isArray(parsed.allstar?.favoriteNodes)
            ? (parsed.allstar.favoriteNodes as unknown[])
                .filter(
                  (f: unknown): f is AslFavoriteNode =>
                    Boolean(f) &&
                    typeof f === 'object' &&
                    typeof (f as AslFavoriteNode).nodeNumber === 'string' &&
                    /^\d{1,7}$/.test((f as AslFavoriteNode).nodeNumber.replace(/\D/g, '').trim())
                )
                .map((f: AslFavoriteNode) => ({
                  id:
                    typeof f.id === 'string' && f.id.trim()
                      ? f.id.trim().slice(0, 64)
                      : `fav-${crypto.randomBytes(4).toString('hex')}`,
                  nodeNumber: f.nodeNumber.replace(/\D/g, '').trim().slice(0, 7),
                  label:
                    typeof f.label === 'string' && f.label.trim()
                      ? f.label.replace(/[\r\n\x00-\x1f\x7f]/g, '').trim().slice(0, 80)
                      : `Node ${f.nodeNumber.replace(/\D/g, '').trim()}`,
                  description:
                    typeof f.description === 'string' && f.description.trim()
                      ? f.description.replace(/[\r\n\x00-\x1f\x7f]/g, '').trim().slice(0, 160)
                      : undefined,
                }))
                .slice(0, 200)
            : [],
          savedCommands: Array.isArray(parsed.allstar?.savedCommands)
            ? (parsed.allstar.savedCommands as unknown[])
                .filter(
                  (c: unknown): c is AslSavedCommand =>
                    Boolean(c) &&
                    typeof c === 'object' &&
                    typeof (c as AslSavedCommand).command === 'string' &&
                    (c as AslSavedCommand).command.trim().length > 0
                )
                .map((c: AslSavedCommand) => ({
                  id:
                    typeof c.id === 'string' && c.id.trim()
                      ? c.id.trim().slice(0, 64)
                      : `cmd-${crypto.randomBytes(4).toString('hex')}`,
                  label:
                    typeof c.label === 'string' && c.label.trim()
                      ? c.label.replace(/[\r\n\x00-\x1f\x7f]/g, '').trim().slice(0, 80)
                      : c.command.trim().slice(0, 48),
                  command: c.command.replace(/[\r\n\x00-\x1f\x7f]/g, '').trim().slice(0, 240),
                  description:
                    typeof c.description === 'string' && c.description.trim()
                      ? c.description.replace(/[\r\n\x00-\x1f\x7f]/g, '').trim().slice(0, 160)
                      : undefined,
                }))
                .slice(0, 200)
            : [],
          echolink: {
            ...defaults.allstar.echolink,
            ...(parsed.allstar?.echolink ?? {}),
          },
        };
        mergedAllstar.nodes = getAllStarNodes(mergedAllstar);
        let mergedAnalogReflector: AnalogReflectorConfig = {
          ...defaults.analogReflector,
          ...(parsed.analogReflector ?? {}),
          enableAtBoot:
            typeof parsed.analogReflector?.enableAtBoot === 'boolean'
              ? parsed.analogReflector.enableAtBoot
              : false,
          clientModes: Array.isArray(parsed.analogReflector?.clientModes)
            ? parsed.analogReflector.clientModes
            : defaults.analogReflector.clientModes,
          aslBridges: Array.isArray(parsed.analogReflector?.aslBridges)
            ? parsed.analogReflector.aslBridges
            : defaults.analogReflector.aslBridges,
          abBridges: Array.isArray(parsed.analogReflector?.abBridges)
            ? parsed.analogReflector.abBridges
            : defaults.analogReflector.abBridges,
        };
        if (!parsed.analogReflector && fs.existsSync('/opt/Analog_Reflector/Analog_Reflector.json')) {
          try {
            const diskJson = fs.readFileSync('/opt/Analog_Reflector/Analog_Reflector.json', 'utf8');
            const imported = parseAnalogReflectorJson(diskJson, mergedAnalogReflector);
            if (imported) mergedAnalogReflector = { ...imported, enableAtBoot: mergedAnalogReflector.enableAtBoot };
          } catch {
            // Non-fatal fallback to defaults
          }
        }
        let mergedP25Reflector: P25ReflectorConfig = {
          ...defaults.p25Reflector,
          ...(parsed.p25Reflector ?? {}),
          localHostNumber:
            typeof parsed.p25Reflector?.localHostNumber === 'string' &&
            parsed.p25Reflector.localHostNumber.replace(/[^0-9]/g, '')
              ? parsed.p25Reflector.localHostNumber.replace(/[^0-9]/g, '').slice(0, 8)
              : defaults.p25Reflector.localHostNumber,
        };
        if (!parsed.p25Reflector && fs.existsSync('/opt/P25Reflector/P25Reflector.ini')) {
          try {
            const diskIni = fs.readFileSync('/opt/P25Reflector/P25Reflector.ini', 'utf8');
            const imported = parseP25ReflectorIni(diskIni, mergedP25Reflector);
            if (imported) mergedP25Reflector = imported;
          } catch {
            // Non-fatal fallback
          }
        }
        let mergedYsfReflector: YsfReflectorConfig = {
          ...defaults.ysfReflector,
          ...(parsed.ysfReflector ?? {}),
        };
        if (!parsed.ysfReflector && fs.existsSync('/etc/YSFReflector/YSFReflector.ini')) {
          try {
            const diskIni = fs.readFileSync('/etc/YSFReflector/YSFReflector.ini', 'utf8');
            const imported = parseYsfReflectorIni(diskIni, mergedYsfReflector);
            if (imported) mergedYsfReflector = imported;
          } catch {
            // Non-fatal fallback
          }
        }
        let mergedAllmon3: Allmon3Config = {
          ...defaults.allmon3,
          ...(parsed.allmon3 ?? {}),
          syscmds: Array.isArray(parsed.allmon3?.syscmds)
            ? parsed.allmon3.syscmds
            : defaults.allmon3.syscmds,
          voterTitles: Array.isArray(parsed.allmon3?.voterTitles)
            ? parsed.allmon3.voterTitles
            : defaults.allmon3.voterTitles,
          menuSections: Array.isArray(parsed.allmon3?.menuSections)
            ? parsed.allmon3.menuSections
            : defaults.allmon3.menuSections,
          nodes: Array.isArray(parsed.allmon3?.nodes)
            ? parsed.allmon3.nodes
            : defaults.allmon3.nodes,
        };
        if (!parsed.allmon3 && fs.existsSync('/etc/allmon3/allmon3.ini')) {
          try {
            const diskIni = fs.readFileSync('/etc/allmon3/allmon3.ini', 'utf8');
            const imported = parseAllmon3Ini(diskIni, mergedAllmon3);
            if (imported) mergedAllmon3 = imported;
            if (fs.existsSync('/etc/allmon3/web.ini')) {
              const webIni = fs.readFileSync('/etc/allmon3/web.ini', 'utf8');
              mergedAllmon3 = parseAllmon3WebIni(webIni, mergedAllmon3);
            }
            if (fs.existsSync('/etc/allmon3/menu.ini')) {
              const menuIni = fs.readFileSync('/etc/allmon3/menu.ini', 'utf8');
              mergedAllmon3 = parseAllmon3MenuIni(menuIni, mergedAllmon3);
            }
          } catch {
            // Non-fatal fallback
          }
        }
        const savedManagerSecret =
          typeof parsed.allstar?.managerAdminSecret === 'string'
            ? sanitizeManagerSecret(parsed.allstar.managerAdminSecret)
            : '';
        if (savedManagerSecret) {
          mergedAllstar.managerAdminSecret = savedManagerSecret;
        } else {
          let diskManagerSecret: string | null = null;
          if (fs.existsSync('/etc/asterisk/manager.conf')) {
            try {
              diskManagerSecret = parseManagerAdminSecret(
                fs.readFileSync('/etc/asterisk/manager.conf', 'utf8')
              );
            } catch {
              // Non-fatal fallback
            }
          }
          mergedAllstar.managerAdminSecret =
            diskManagerSecret || mergedAllmon3.nodes[0]?.pass || 'llcgi';
        }
        if (
          mergedAllstar.managerAdminSecret &&
          mergedAllstar.managerAdminSecret !== 'llcgi' &&
          Array.isArray(mergedAnalogReflector.aslBridges)
        ) {
          mergedAnalogReflector = {
            ...mergedAnalogReflector,
            aslBridges: mergedAnalogReflector.aslBridges.map((entry) => {
              const isLocal = entry.address === '127.0.0.1' || entry.address === 'localhost';
              if (isLocal && (!entry.amiSecret || entry.amiSecret === 'llcgi')) {
                return { ...entry, amiSecret: mergedAllstar.managerAdminSecret! };
              }
              return entry;
            }),
          };
        }
        const mergedStationRaw: StationIdentity = {
          ...defaults.station,
          ...(parsed.station ?? {}),
          nxdnId: typeof parsed.station?.nxdnId === 'string' ? parsed.station.nxdnId : '',
          ysfSuffix:
            typeof parsed.station?.ysfSuffix === 'string'
              ? parsed.station.ysfSuffix
              : defaults.station.ysfSuffix,
          zipCode: typeof parsed.station?.zipCode === 'string' ? parsed.station.zipCode : '',
          timezoneMode:
            parsed.station?.timezoneMode === 'host-system' ? 'host-system' : 'auto-zip',
          timezone:
            typeof parsed.station?.timezone === 'string' &&
            isValidIanaTimezone(parsed.station.timezone)
              ? parsed.station.timezone.trim()
              : '',
          brandmeisterSsid:
            typeof parsed.station?.brandmeisterSsid === 'string'
              ? parsed.station.brandmeisterSsid.replace(/\D/g, '').slice(0, 9)
              : '',
          configured:
            typeof parsed.station?.configured === 'boolean'
              ? parsed.station.configured
              : undefined,
        };
        const mergedStation: StationIdentity = {
          ...mergedStationRaw,
          configured: isStationConfigured(mergedStationRaw),
        };
        const loadedAuth: StoredAuthRecord | null =
          parsed.auth &&
          typeof parsed.auth.username === 'string' &&
          typeof parsed.auth.passwordHash === 'string'
            ? {
                username: parsed.auth.username,
                passwordHash: parsed.auth.passwordHash,
                updatedAt:
                  typeof parsed.auth.updatedAt === 'string'
                    ? parsed.auth.updatedAt
                    : new Date().toISOString(),
              }
            : null;
        const mergedSa818: Sa818Config = {
          ...defaults.sa818,
          ...(parsed.sa818 && typeof parsed.sa818 === 'object' ? parsed.sa818 : {}),
        };
        const rawSa818Radios = (parsed as { sa818Radios?: unknown }).sa818Radios;
        const mergedSa818Radios: Sa818RadioConfig[] =
          Array.isArray(rawSa818Radios)
            ? rawSa818Radios
                .filter((r): r is Record<string, unknown> => Boolean(r && typeof r === 'object'))
                .map((r, idx) => ({
                  ...DEFAULT_SA818_CONFIG,
                  ...(r as Partial<Sa818Config>),
                  id:
                    typeof r.id === 'string' && /^[a-zA-Z0-9_-]{2,40}$/.test(r.id.trim())
                      ? r.id.trim()
                      : `sa818-${idx + 1}`,
                  label:
                    typeof r.label === 'string' && r.label.trim()
                      ? r.label.trim().slice(0, 48)
                      : `SA818 Radio ${idx + 1}`,
                  aslNodeNumber:
                    typeof r.aslNodeNumber === 'string'
                      ? r.aslNodeNumber.replace(/[^0-9]/g, '').slice(0, 7)
                      : '',
                  firmwareVersion: typeof r.firmwareVersion === 'string' ? r.firmwareVersion : null,
                  lastProgrammedAt:
                    typeof r.lastProgrammedAt === 'string' ? r.lastProgrammedAt : null,
                }))
            : [];
        return {
          ...defaults,
          ...parsed,
          auth: loadedAuth,
          station: mergedStation,
          bridges,
          allstar: mergedAllstar,
          allmon3: mergedAllmon3,
          sa818: mergedSa818,
          sa818Radios: mergedSa818Radios,
          qx18b: normalizeQx18bConfig(parsed.qx18b as Partial<Qx18bConfig> | undefined),
          analogReflector: mergedAnalogReflector,
          p25Reflector: mergedP25Reflector,
          ysfReflector: mergedYsfReflector,
          reflectors: Array.isArray((parsed as { reflectors?: unknown }).reflectors)
            ? ((parsed as { reflectors: ReflectorInstance[] }).reflectors).map((raw) => {
                const t: ReflectorType =
                  raw.type === 'YSF' || raw.type === 'P25' || raw.type === 'NXDN' ? raw.type : 'YSF';
                return createDefaultReflectorInstance(t, {
                  ...raw,
                  type: t,
                  slug: sanitizeReflectorSlug(raw.slug || raw.id || raw.label, t),
                  id: String(raw.id || sanitizeReflectorSlug(raw.slug || raw.label, t)),
                });
              })
            : [],
          installer: {
            ...defaults.installer,
            ...(parsed.installer ?? {}),
            installDvReflectors:
              typeof parsed.installer?.installDvReflectors === 'boolean'
                ? parsed.installer.installDvReflectors
                : Boolean(
                    parsed.installer?.installP25Reflector ||
                      parsed.installer?.installYsfReflector ||
                      parsed.installer?.installNxdnReflector
                  ),
            webGuiPort:
              parsed.installer?.webGuiPort === 10080
                ? 8081
                : (parsed.installer?.webGuiPort ?? defaults.installer.webGuiPort),
            webGuiHttpsEnabled:
              typeof parsed.installer?.webGuiHttpsEnabled === 'boolean'
                ? parsed.installer.webGuiHttpsEnabled
                : true,
            webGuiHttpsPort:
              typeof parsed.installer?.webGuiHttpsPort === 'number' &&
              Number.isInteger(parsed.installer.webGuiHttpsPort) &&
              parsed.installer.webGuiHttpsPort >= 1 &&
              parsed.installer.webGuiHttpsPort <= 65535
                ? parsed.installer.webGuiHttpsPort
                : DEFAULT_HTTPS_PORT,
            webGuiTlsCertPath: sanitizeTlsFilePath(
              parsed.installer?.webGuiTlsCertPath,
              DEFAULT_TLS_CERT_PATH
            ),
            webGuiTlsKeyPath: sanitizeTlsFilePath(
              parsed.installer?.webGuiTlsKeyPath,
              DEFAULT_TLS_KEY_PATH
            ),
            webGuiRedirectHttpToHttps: Boolean(parsed.installer?.webGuiRedirectHttpToHttps),
            installQx18b:
              typeof parsed.installer?.installQx18b === 'boolean'
                ? parsed.installer.installQx18b
                : Boolean(
                    (parsed.qx18b as Partial<Qx18bConfig> | undefined)?.enabled ||
                      fs.existsSync('/opt/qx18b-usrp/qx18b_usrp.py')
                  ),
            initialInstallCompleted:
              typeof parsed.installer?.initialInstallCompleted === 'boolean'
                ? parsed.installer.initialInstallCompleted
                : mergedStation.configured,
          },
          modules: sanitizeModulesConfig(
            (parsed as { modules?: unknown }).modules,
            defaults.modules
          ),
          sslProxy: sanitizeSslProxyConfig(
            (parsed as { sslProxy?: unknown }).sslProxy,
            defaults.sslProxy
          ),
          landingPage: sanitizeLandingPageConfig(
            (parsed as { landingPage?: unknown }).landingPage,
            defaults.landingPage
          ),
          demoServer: sanitizeDemoServerConfig(
            (parsed as { demoServer?: unknown }).demoServer,
            defaults.demoServer
          ).config,
          webPyuc: (() => {
            const loadedPyuc = sanitizeWebPyucConfig(
              (parsed as { webPyuc?: unknown }).webPyuc,
              defaults.webPyuc
            );
            const usedFreqs = new Set<number>(seenBridgeFreqs);
            if (isValidBridgeFrequencyHz(mergedStation.rxFrequency)) {
              usedFreqs.add(Math.round(mergedStation.rxFrequency));
            }
            if (isValidBridgeFrequencyHz(mergedStation.txFrequency)) {
              usedFreqs.add(Math.round(mergedStation.txFrequency));
            }
            const validRx = isValidBridgeFrequencyHz(loadedPyuc.rxFrequency);
            if (!validRx || usedFreqs.has(Math.round(loadedPyuc.rxFrequency!))) {
              const assigned = pickRandomBridgeFrequencyHz(usedFreqs);
              loadedPyuc.rxFrequency = assigned;
              loadedPyuc.txFrequency = assigned;
            } else {
              loadedPyuc.rxFrequency = Math.round(loadedPyuc.rxFrequency!);
              const validTx = isValidBridgeFrequencyHz(loadedPyuc.txFrequency);
              loadedPyuc.txFrequency =
                validTx && !usedFreqs.has(Math.round(loadedPyuc.txFrequency!))
                  ? Math.round(loadedPyuc.txFrequency!)
                  : loadedPyuc.rxFrequency;
            }
            return loadedPyuc;
          })(),
        } as ReturnType<typeof createInitialState>;
      }
    }
  } catch {
    // Fall through to defaults
  }
  if (fs.existsSync('/opt/Analog_Reflector/Analog_Reflector.json')) {
    try {
      const diskJson = fs.readFileSync('/opt/Analog_Reflector/Analog_Reflector.json', 'utf8');
      const imported = parseAnalogReflectorJson(diskJson, defaults.analogReflector);
      if (imported) defaults.analogReflector = { ...imported, enableAtBoot: defaults.analogReflector.enableAtBoot };
    } catch {
      // Non-fatal fallback
    }
  }
  if (fs.existsSync('/opt/P25Reflector/P25Reflector.ini')) {
    try {
      const diskIni = fs.readFileSync('/opt/P25Reflector/P25Reflector.ini', 'utf8');
      const imported = parseP25ReflectorIni(diskIni, defaults.p25Reflector);
      if (imported) defaults.p25Reflector = imported;
    } catch {
      // Non-fatal fallback
    }
  }
  if (fs.existsSync('/etc/YSFReflector/YSFReflector.ini')) {
    try {
      const diskIni = fs.readFileSync('/etc/YSFReflector/YSFReflector.ini', 'utf8');
      const imported = parseYsfReflectorIni(diskIni, defaults.ysfReflector);
      if (imported) defaults.ysfReflector = imported;
    } catch {
      // Non-fatal fallback
    }
  }
  if (fs.existsSync('/etc/allmon3/allmon3.ini')) {
    try {
      const diskIni = fs.readFileSync('/etc/allmon3/allmon3.ini', 'utf8');
      const imported = parseAllmon3Ini(diskIni, defaults.allmon3);
      if (imported) defaults.allmon3 = imported;
      if (fs.existsSync('/etc/allmon3/web.ini')) {
        const webIni = fs.readFileSync('/etc/allmon3/web.ini', 'utf8');
        defaults.allmon3 = parseAllmon3WebIni(webIni, defaults.allmon3);
      }
      if (fs.existsSync('/etc/allmon3/menu.ini')) {
        const menuIni = fs.readFileSync('/etc/allmon3/menu.ini', 'utf8');
        defaults.allmon3 = parseAllmon3MenuIni(menuIni, defaults.allmon3);
      }
    } catch {
      // Non-fatal fallback
    }
  }
  if (fs.existsSync('/etc/asterisk/manager.conf')) {
    try {
      const diskSecret = parseManagerAdminSecret(
        fs.readFileSync('/etc/asterisk/manager.conf', 'utf8')
      );
      if (diskSecret) {
        defaults.allstar.managerAdminSecret = diskSecret;
        if (!fs.existsSync('/etc/allmon3/allmon3.ini')) {
          defaults.allmon3.nodes = defaults.allmon3.nodes.map((n) => ({
            ...n,
            pass: diskSecret,
          }));
        }
        defaults.analogReflector.aslBridges = defaults.analogReflector.aslBridges.map((entry) => {
          const isLocal = entry.address === '127.0.0.1' || entry.address === 'localhost';
          if (isLocal && (!entry.amiSecret || entry.amiSecret === 'llcgi')) {
            return { ...entry, amiSecret: diskSecret };
          }
          return entry;
        });
      }
    } catch {
      // Non-fatal fallback
    }
  }
  if (fs.existsSync('/opt/qx18b-usrp/qx18b_usrp.py')) {
    defaults.installer.installQx18b = true;
  }
  const installModulesManifest = path.join(__dirname, 'install-modules.json');
  if (fs.existsSync(installModulesManifest)) {
    try {
      const rawManifest = JSON.parse(fs.readFileSync(installModulesManifest, 'utf8'));
      if (rawManifest && typeof rawManifest === 'object') {
        defaults.modules = sanitizeModulesConfig(rawManifest, defaults.modules);
        if (rawManifest.asl3 === false) {
          defaults.installer.installLocalAllStarLink = false;
          defaults.installer.installAsl3UpdateNodelist = false;
        }
        if (rawManifest.dvswitchAnalogBridges === false) {
          defaults.installer.installMmdvmBridge = false;
          defaults.installer.installAnalogBridge = false;
          defaults.installer.installMd380Emu = false;
          defaults.installer.installYsfGateway = false;
          defaults.installer.installP25Gateway = false;
          defaults.installer.installNxdnGateway = false;
          defaults.installer.installAnalogReflector = false;
        }
      }
    } catch {
      // Non-fatal fallback to default module selections
    }
  }
  return defaults;
}

const hostEnv = detectHostEnvironment();
function refreshHostEnv(): HostEnvironment {
  Object.assign(hostEnv, detectHostEnvironment());
  return hostEnv;
}
const state = loadState();
if (hostEnv.mode === 'live-debian' && fs.existsSync('/opt/qx18b-usrp/qx18b_usrp.py')) {
  state.installer.installQx18b = true;
}

function isDvswitchInstalled(): boolean {
  if (IS_DEMO_MODE) return true;
  if (hostEnv.mode === 'live-debian') {
    const detected =
      fs.existsSync('/opt/Analog_Bridge/Analog_Bridge') ||
      fs.existsSync('/opt/MMDVM_Bridge/MMDVM_Bridge') ||
      fs.existsSync('/opt/Analog_Bridge/Analog_Bridge.ini') ||
      fs.existsSync('/opt/MMDVM_Bridge/MMDVM_Bridge.ini') ||
      fs.existsSync('/opt/Analog_Bridge') ||
      fs.existsSync('/opt/MMDVM_Bridge');
    hostEnv.dvswitchInstalled = detected;
    return detected;
  }
  return Boolean(
    hostEnv.dvswitchInstalled ||
      state.installer.installAnalogBridge ||
      state.installer.installMmdvmBridge
  );
}

function isQx18bComponentInstalled(): boolean {
  if (hostEnv.mode === 'live-debian') {
    return fs.existsSync('/opt/qx18b-usrp/qx18b_usrp.py');
  }
  return Boolean(state.installer.installQx18b);
}

function isAnalogReflectorInstalled(): boolean {
  if (hostEnv.mode === 'live-debian') {
    return (
      fs.existsSync('/opt/Analog_Reflector/Analog_Reflector') ||
      fs.existsSync('/usr/bin/Analog_Reflector') ||
      fs.existsSync('/lib/systemd/system/analog_reflector.service') ||
      fs.existsSync('/usr/lib/systemd/system/analog_reflector.service') ||
      fs.existsSync('/etc/systemd/system/analog_reflector.service')
    );
  }
  return Boolean(state.installer.installAnalogReflector);
}

function resolveReflectorBinaryPath(type: ReflectorType): string | null {
  const binName = getReflectorBinaryName(type);
  const candidates = [
    `/usr/local/bin/${binName}`,
    `/opt/${binName}/${binName}`,
    `/usr/bin/${binName}`,
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return null;
}

function isP25ReflectorInstalled(): boolean {
  if (hostEnv.mode === 'live-debian') {
    return Boolean(resolveReflectorBinaryPath('P25'));
  }
  return Boolean(state.installer.installDvReflectors || state.installer.installP25Reflector);
}

function isYsfReflectorInstalled(): boolean {
  if (hostEnv.mode === 'live-debian') {
    return Boolean(resolveReflectorBinaryPath('YSF'));
  }
  return Boolean(state.installer.installDvReflectors || state.installer.installYsfReflector);
}

function isNxdnReflectorInstalled(): boolean {
  if (hostEnv.mode === 'live-debian') {
    return Boolean(resolveReflectorBinaryPath('NXDN'));
  }
  return Boolean(state.installer.installDvReflectors || state.installer.installNxdnReflector);
}

function isReflectorTypeInstalled(type: ReflectorType): boolean {
  if (type === 'YSF') return isYsfReflectorInstalled();
  if (type === 'P25') return isP25ReflectorInstalled();
  return isNxdnReflectorInstalled();
}

function isDvReflectorsInstalled(): boolean {
  if (hostEnv.mode === 'live-debian') {
    return isYsfReflectorInstalled() || isP25ReflectorInstalled() || isNxdnReflectorInstalled();
  }
  return Boolean(
    state.installer.installDvReflectors ||
      state.installer.installYsfReflector ||
      state.installer.installP25Reflector ||
      state.installer.installNxdnReflector
  );
}

// QX-18B links strictly to a single user-selected ASL node and never auto-adds or auto-provisions an ASL node.
function syncQx18bAslNode(): {
  syncedNode: AllStarNodeConfig | null;
  removedNodeNumber: string | null;
} {
  const existingNodes = getAllStarNodes(state.allstar).map((n) => ({ ...n }));
  const managedIdx = existingNodes.findIndex((n) => isQx18bManagedNode(n));
  const prevManaged = managedIdx >= 0 ? existingNodes[managedIdx] : null;
  const prevNodeNum = prevManaged?.nodeNumber.replace(/\D/g, '').trim() || '';

  // If QX-18B is removed and a legacy auto-created QX-18B node existed from an older version, clean it up.
  if (!isQx18bComponentInstalled() && managedIdx >= 0) {
    const nextNodes = existingNodes.filter((_, i) => i !== managedIdx);
    state.allstar = { ...state.allstar, nodes: nextNodes };
    return { syncedNode: null, removedNodeNumber: prevNodeNum || null };
  }

  // Never auto-add or auto-provision a dedicated ASL node (e.g. 1801/1802) for QX-18B.
  return { syncedNode: null, removedNodeNumber: null };
}

function sanitizeWebPyucConfig(
  raw: unknown,
  fallback?: WebPyucConfig
): WebPyucConfig {
  const base: WebPyucConfig = fallback ?? {
    enabled: true,
    aslNodeNumber: WEB_PYUC_ASL_NODE_NUMBER,
    usrpTxPort: WEB_PYUC_USRP_TX_PORT,
    usrpRxPort: WEB_PYUC_USRP_RX_PORT,
    activeMode: 'ASL',
    activeTalkgroup: WEB_PYUC_ASL_NODE_NUMBER,
    activeTalkgroupLabel: `ASL3 Node ${WEB_PYUC_ASL_NODE_NUMBER} (Web pyUC)`,
    dmrMasterAddress: '3102.master.brandmeister.network',
    dmrMasterPort: 62031,
    dmrMasterPassword: '',
    dmrTimeslot: 2,
    dmrColorCode: 1,
    vocoderEngine: 'md380-emu',
    vocoderPort: 2480,
    rxFrequency: 438_212_500,
    txFrequency: 438_212_500,
    callsignOverride: '',
    dmrIdOverride: '',
    rxAudioGain: 0,
    txAudioGain: 0,
  };
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const ALLOWED_MODES: WebPyucMode[] = ['ASL', 'DMR', 'YSF', 'P25', 'NXDN', 'DSTAR'];
  const cleanStr = (val: unknown, maxLen: number, fb: string) =>
    typeof val === 'string'
      ? val.replace(/[\r\n\x00-\x1f\x7f]/g, '').trim().slice(0, maxLen)
      : fb;
  const cleanPort = (val: unknown, fb: number) => {
    const n = Number(val);
    return Number.isInteger(n) && n >= 1024 && n <= 65535 ? n : fb;
  };
  const cleanGain = (val: unknown, fb: number) => {
    const n = Number(val);
    return Number.isFinite(n) ? Math.max(-18, Math.min(14, Math.round(n * 10) / 10)) : fb;
  };
  const rawNode = typeof obj.aslNodeNumber === 'string' ? obj.aslNodeNumber.replace(/\D/g, '').slice(0, 7) : '';
  const aslNodeNumber = rawNode.length >= 3 ? rawNode : base.aslNodeNumber;
  const rawMode = typeof obj.activeMode === 'string' ? obj.activeMode.trim().toUpperCase() : '';
  const activeMode: WebPyucMode = ALLOWED_MODES.includes(rawMode as WebPyucMode)
    ? (rawMode as WebPyucMode)
    : base.activeMode;
  const rawVocoder = typeof obj.vocoderEngine === 'string' ? obj.vocoderEngine.trim() : '';
  const vocoderEngine: WebPyucConfig['vocoderEngine'] =
    rawVocoder === 'ambe3000-usb' || rawVocoder === 'ambe-server' || rawVocoder === 'md380-emu'
      ? rawVocoder
      : base.vocoderEngine;
  const rawCc = Number(obj.dmrColorCode);
  const dmrColorCode = Number.isInteger(rawCc) && rawCc >= 1 && rawCc <= 15 ? rawCc : base.dmrColorCode;
  const dmrTimeslot: 1 | 2 = Number(obj.dmrTimeslot) === 1 ? 1 : Number(obj.dmrTimeslot) === 2 ? 2 : base.dmrTimeslot;
  const rawRxFreq = obj.rxFrequency !== undefined ? Number(obj.rxFrequency) : undefined;
  const rawTxFreq = obj.txFrequency !== undefined ? Number(obj.txFrequency) : undefined;
  const rxFrequency = isValidBridgeFrequencyHz(rawRxFreq)
    ? Math.round(rawRxFreq)
    : isValidBridgeFrequencyHz(base.rxFrequency)
      ? Math.round(base.rxFrequency)
      : 438_212_500;
  const txFrequency = isValidBridgeFrequencyHz(rawTxFreq)
    ? Math.round(rawTxFreq)
    : isValidBridgeFrequencyHz(base.txFrequency)
      ? Math.round(base.txFrequency)
      : rxFrequency;

  return {
    enabled: typeof obj.enabled === 'boolean' ? obj.enabled : base.enabled,
    aslNodeNumber,
    usrpTxPort: cleanPort(obj.usrpTxPort, base.usrpTxPort),
    usrpRxPort: cleanPort(obj.usrpRxPort, base.usrpRxPort),
    activeMode,
    activeTalkgroup: cleanStr(obj.activeTalkgroup, 64, base.activeTalkgroup) || aslNodeNumber,
    activeTalkgroupLabel: cleanStr(obj.activeTalkgroupLabel, 80, base.activeTalkgroupLabel),
    dmrMasterAddress: cleanStr(obj.dmrMasterAddress, 128, base.dmrMasterAddress) || '3102.master.brandmeister.network',
    dmrMasterPort: cleanPort(obj.dmrMasterPort, base.dmrMasterPort),
    dmrMasterPassword: cleanStr(obj.dmrMasterPassword, 128, base.dmrMasterPassword),
    dmrTimeslot,
    dmrColorCode,
    vocoderEngine,
    vocoderPort: cleanPort(obj.vocoderPort, base.vocoderPort),
    rxFrequency,
    txFrequency,
    callsignOverride: cleanStr(obj.callsignOverride, 16, base.callsignOverride ?? '').toUpperCase(),
    dmrIdOverride:
      typeof obj.dmrIdOverride === 'string'
        ? obj.dmrIdOverride.replace(/\D/g, '').slice(0, 7)
        : (base.dmrIdOverride ?? ''),
    rxAudioGain: cleanGain(obj.rxAudioGain, base.rxAudioGain),
    txAudioGain: cleanGain(obj.txAudioGain, base.txAudioGain),
  };
}

function syncWebPyucAslNode1801(): {
  node: AllStarNodeConfig;
  changed: boolean;
} {
  const pyucCfg = sanitizeWebPyucConfig(state.webPyuc);
  state.webPyuc = pyucCfg;
  const targetNodeNum = pyucCfg.aslNodeNumber || WEB_PYUC_ASL_NODE_NUMBER;
  const existingNodes = getAllStarNodes(state.allstar).map((n) => ({ ...n }));
  const byNodeIdx = existingNodes.findIndex(
    (n) =>
      n.id === WEB_PYUC_MANAGED_NODE_ID ||
      n.managedByBridgeId === WEB_PYUC_MANAGED_BRIDGE_ID ||
      (n.nodeNumber.replace(/\D/g, '').trim() === targetNodeNum &&
        n.managedByBridgeId !== 'qx18b-local-asl' &&
        !n.managedByBridgeId)
  );
  const prev = byNodeIdx >= 0 ? existingNodes[byNodeIdx] : null;
  const resolvedTxPort =
    Number.isInteger(pyucCfg.usrpTxPort) && pyucCfg.usrpTxPort >= 1024 && pyucCfg.usrpTxPort <= 65535
      ? pyucCfg.usrpTxPort
      : WEB_PYUC_USRP_TX_PORT;
  const resolvedRxPort =
    Number.isInteger(pyucCfg.usrpRxPort) && pyucCfg.usrpRxPort >= 1024 && pyucCfg.usrpRxPort <= 65535
      ? pyucCfg.usrpRxPort
      : WEB_PYUC_USRP_RX_PORT;

  const pyucNode: AllStarNodeConfig = {
    id: prev?.id || WEB_PYUC_MANAGED_NODE_ID,
    label: 'DVSwitch USRP Client (Web pyUC)',
    nodeNumber: targetNodeNum,
    nodePassword: prev?.nodePassword ?? '',
    registrationServer: prev?.registrationServer || 'register.allstarlink.org',
    enableHttpRegistration: false,
    rxChannel: 'usrp',
    usrpTxPort: resolvedTxPort,
    usrpRxPort: resolvedRxPort,
    duplex: 0,
    idRecording: prev?.idRecording || `|i${(pyucCfg.callsignOverride || state.station.callsign || 'N0CALL').toUpperCase()}`,
    disableId: prev?.disableId ?? true,
    idTimeSec: prev?.idTimeSec ?? 540,
    politeIdMs: prev?.politeIdMs ?? 30000,
    hangTimeMs: prev?.hangTimeMs ?? 100,
    txTimeoutSec: prev?.txTimeoutSec ?? 180,
    statpostEnabled: false,
    statpostUrl: prev?.statpostUrl || 'http://stats.allstarlink.org/uhandler',
    startupMacro: prev?.startupMacro ?? '',
    lnkActEnable: prev?.lnkActEnable,
    lnkActTime: prev?.lnkActTime,
    lnkActMacro: prev?.lnkActMacro,
    lnkActTimerWarn: prev?.lnkActTimerWarn,
    managedByBridgeId: WEB_PYUC_MANAGED_BRIDGE_ID,
  };

  const changed =
    !prev ||
    prev.nodeNumber !== pyucNode.nodeNumber ||
    prev.rxChannel !== pyucNode.rxChannel ||
    prev.usrpTxPort !== pyucNode.usrpTxPort ||
    prev.usrpRxPort !== pyucNode.usrpRxPort ||
    prev.managedByBridgeId !== pyucNode.managedByBridgeId;

  const nextNodes =
    byNodeIdx >= 0
      ? existingNodes.map((n, i) => (i === byNodeIdx ? pyucNode : n))
      : [...existingNodes, pyucNode];

  state.allstar = { ...state.allstar, nodes: nextNodes };

  // Keep Analog_Reflector ASL entry for Web pyUC's assigned ASL3 node without touching cross-mode bridges
  if (state.analogReflector) {
    const existingAslBridges = Array.isArray(state.analogReflector.aslBridges)
      ? state.analogReflector.aslBridges
      : [];
    const arIdx = existingAslBridges.findIndex(
      (b) =>
        b.id === 'asl-web-pyuc-1801' ||
        (b.node ?? '').replace(/\D/g, '').trim() === targetNodeNum
    );
    const prevArBridge = arIdx >= 0 ? existingAslBridges[arIdx] : null;
    const arBridgeEntry = {
      id: prevArBridge?.id || 'asl-web-pyuc-1801',
      node: targetNodeNum,
      address: '127.0.0.1',
      // Crossed USRP ports: AR listens on ASL TX port; AR transmits to ASL RX port
      rxPort: String(resolvedTxPort),
      txPort: String(resolvedRxPort),
      rights: prevArBridge?.rights ?? 3,
      amiUserName: prevArBridge?.amiUserName || state.allmon3?.nodes?.[0]?.user || 'admin',
      amiSecret: prevArBridge?.amiSecret || state.allmon3?.nodes?.[0]?.pass || '',
    };
    const nextAslBridges =
      arIdx >= 0
        ? existingAslBridges.map((b, i) => (i === arIdx ? { ...b, ...arBridgeEntry } : b))
        : [...existingAslBridges, arBridgeEntry];
    state.analogReflector = {
      ...state.analogReflector,
      aslBridges: nextAslBridges,
      activeAslNode:
        state.analogReflector.activeAslNode ||
        existingAslBridges[0]?.node ||
        targetNodeNum,
    };
  }

  return { node: pyucNode, changed };
}

syncWebPyucAslNode1801();
syncQx18bAslNode();

// Migrate any legacy single-admin record from state.json into dedicated dvswitch-users.json
loadUsersFile(USERS_FILE, state.auth);
if (state.auth && fs.existsSync(USERS_FILE)) {
  state.auth = null;
}
if (hostEnv.mode === 'live-debian') {
  // On live Debian 13 hosts, Last Heard is populated strictly from /var/log/mmdvm/ logs
  state.heard = [];
}

let liveLogActiveStreams = new Map<string, LiveLogActiveStream>();
let stfuLogHeardCache: HeardEntry[] = [];
let stfuLogActiveStreamsCache = new Map<string, LiveLogActiveStream>();
let stfuLogPollInFlight = false;

function shouldUseLiveMmdvmLogs(): boolean {
  return (
    hostEnv.mode === 'live-debian' ||
    Boolean(process.env.DVSWITCH_MMDVM_LOG_DIR) ||
    fs.existsSync(MMDVM_LOG_DIR) ||
    fs.existsSync('/var/log/dvswitch') ||
    fs.existsSync('/opt/dvswitch/instances')
  );
}

function readRecentStfuLogFiles(bridge: BridgeConfig): string {
  const slug = getBridgeInstanceSlug(bridge);
  const dirs = [
    getBridgeInstanceLogDir(bridge),
    '/var/log/dvswitch',
    '/var/log/mmdvm',
  ];
  const chunks: string[] = [];
  for (const dir of dirs) {
    try {
      if (!fs.existsSync(dir)) continue;
      const files = fs
        .readdirSync(dir)
        .filter((f) => /^STFU.*\.log$/i.test(f))
        .sort()
        .slice(-2);
      for (const fileName of files) {
        const lower = fileName.toLowerCase();
        if (dir === '/var/log/dvswitch' || dir === '/var/log/mmdvm') {
          if (lower.includes('_') && !lower.includes(slug.toLowerCase())) continue;
        }
        const fullPath = path.join(dir, fileName);
        const stat = fs.statSync(fullPath);
        const maxBytes = 128 * 1024;
        if (stat.size <= maxBytes) {
          chunks.push(fs.readFileSync(fullPath, 'utf8'));
        } else {
          const fd = fs.openSync(fullPath, 'r');
          try {
            const buf = Buffer.alloc(maxBytes);
            const read = fs.readSync(fd, buf, 0, maxBytes, stat.size - maxBytes);
            chunks.push(buf.subarray(0, read).toString('utf8'));
          } finally {
            fs.closeSync(fd);
          }
        }
      }
    } catch {
      // Non-fatal if STFU log directory is absent or unreadable
    }
  }
  return chunks.join('\n');
}

async function refreshLiveStfuLogsAsync(): Promise<void> {
  if (stfuLogPollInFlight || hostEnv.mode !== 'live-debian') return;
  const stfuBridges = state.bridges.filter((b) => b.mode === 'STFU' && b.enabled);
  if (stfuBridges.length === 0) {
    stfuLogHeardCache = [];
    stfuLogActiveStreamsCache = new Map();
    return;
  }

  stfuLogPollInFlight = true;
  try {
    const combinedHeard: HeardEntry[] = [];
    const nextActive = new Map<string, LiveLogActiveStream>();

    await Promise.all(
      stfuBridges.map(async (bridge) => {
        const unit = getStfuUnitName(bridge);
        const rawSources: string[] = [];
        for (const candidateUnit of [unit, 'stfu.service']) {
          try {
            const { stdout } = await execFileAsync(
              'journalctl',
              ['-u', candidateUnit, '-n', '150', '--no-pager', '-o', 'cat'],
              { timeout: 3000, maxBuffer: 512 * 1024 }
            );
            if (stdout) rawSources.push(stdout);
          } catch {
            // Non-fatal if journalctl is unavailable or unit has no logs yet
          }
        }
        const fileLogs = readRecentStfuLogFiles(bridge);
        if (fileLogs) rawSources.push(fileLogs);
        if (rawSources.length === 0) return;

        const parsed = parseStfuLogLines(rawSources.join('\n'), bridge, state.station);
        combinedHeard.push(...parsed.heard);
        if (parsed.activeStream) {
          nextActive.set(bridge.id, parsed.activeStream);
        }
      })
    );

    combinedHeard.sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp));
    stfuLogHeardCache = combinedHeard.slice(0, 100);
    stfuLogActiveStreamsCache = nextActive;
  } finally {
    stfuLogPollInFlight = false;
  }
}

function refreshLiveMmdvmLastHeard(): void {
  if (!shouldUseLiveMmdvmLogs()) return;
  if (hostEnv.mode === 'live-debian') {
    void refreshLiveStfuLogsAsync();
  }
  try {
    const parsed = parseMmdvmLogDirectory(MMDVM_LOG_DIR, state.bridges, state.station);
    const hasStfuData = stfuLogHeardCache.length > 0 || stfuLogActiveStreamsCache.size > 0;
    if (
      parsed.filesScanned.length > 0 ||
      hasStfuData ||
      Boolean(process.env.DVSWITCH_MMDVM_LOG_DIR)
    ) {
      const mergedHeard = [...parsed.heard, ...stfuLogHeardCache];
      mergedHeard.sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp));
      if (mergedHeard.length > 0 || hostEnv.mode === 'live-debian') {
        state.heard = mergedHeard.slice(0, 100);
      }

      const mergedActive = new Map<string, LiveLogActiveStream>(parsed.activeStreams);
      for (const [bridgeId, stream] of stfuLogActiveStreamsCache.entries()) {
        mergedActive.set(bridgeId, stream);
      }
      liveLogActiveStreams = mergedActive;
    }
  } catch {
    // Non-fatal if log directories are temporarily unreadable
  }
}

let backupEngineHandle: BackupEngineHandle | null = null;

function persistState(changeReason?: string) {
  if (IS_DEMO_MODE) return;
  try {
    fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2), 'utf8');
    backupEngineHandle?.scheduleAutoBackup(changeReason || 'Console / DVSwitch / AllStarLink settings updated');
  } catch {
    // Non-fatal in read-only sandboxes
  }
}

function appendLog(unit: string, level: LogEntry['level'], message: string) {
  state.logs.unshift({
    id: `log-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    timestamp: new Date().toISOString(),
    unit,
    level,
    message,
  });
  if (state.logs.length > 120) {
    state.logs.length = 120;
  }
}

let installerJob: InstallerRunState = {
  status: 'idle',
  executionMode:
    process.env.DVSWITCH_LIVE_MODE === 'true' && typeof process.getuid === 'function' && process.getuid() === 0
      ? 'live-debian'
      : 'workbench-dry-run',
  startedAt: null,
  finishedAt: null,
  exitCode: null,
  currentStep: 'Ready to install',
  logs: [],
};

function syncAnalogBridgeServices() {
  const existingByUnit = new Map(state.services.map((s) => [s.unit, s]));
  const hasPerInstanceMd380 = state.bridges.some((b) => bridgeUsesMd380Emu(b));
  const nonManaged = state.services.filter(
    (s) =>
      s.unit !== 'analog_bridge.service' &&
      !s.unit.startsWith('analog_bridge@') &&
      !s.unit.startsWith('md380-emu@') &&
      !(hasPerInstanceMd380 && s.unit === 'md380-emu.service') &&
      !s.unit.startsWith('mmdvm_bridge@') &&
      !s.unit.startsWith('stfu@') &&
      !s.unit.startsWith('ysfgateway@') &&
      !s.unit.startsWith('p25gateway@') &&
      !s.unit.startsWith('nxdngateway@') &&
      s.unit !== 'asterisk.service' &&
      s.unit !== 'allmon3.service' &&
      s.unit !== 'analog_reflector.service' &&
      !/^(?:ysf|p25|nxdn)reflector(?:-[a-z0-9-]+)?\.service$/.test(s.unit) &&
      s.unit !== 'qx18b-usrp.service'
  );

  const mmdvmInstanceUnits: ServiceUnit[] = state.bridges
    .filter((bridge) => bridge.mode !== 'STFU')
    .map((bridge, idx) => {
      const slug = getBridgeInstanceSlug(bridge);
      const unit = getMmdvmBridgeUnitName(bridge);
      const mmdvmFile = getMmdvmBridgeFileName(bridge);
      const dvsFile = getDvswitchInstanceFileName(bridge);
      const prev = existingByUnit.get(unit);
      const ysfPorts = getYsfInstancePorts(bridge, state.bridges);
      const p25Ports = getP25InstancePorts(bridge, state.bridges);
      const nxdnPorts = getNxdnInstancePorts(bridge, state.bridges);
      const modeNetworkPort =
        bridge.mode === 'DMR'
          ? `UDP ${bridge.masterPort || 62031}`
          : bridge.mode === 'YSF'
          ? `UDP ${ysfPorts.rptPort}/${ysfPorts.localPort}`
          : bridge.mode === 'P25'
          ? `UDP ${p25Ports.rptPort}/${p25Ports.localPort}`
          : bridge.mode === 'NXDN'
          ? `UDP ${nxdnPorts.rptPort}/${nxdnPorts.localPort}`
          : 'UDP 20010/20011';
      return {
        unit,
        label: `MMDVM_Bridge (${slug})`,
        description: `${bridge.mode} dedicated instance (${mmdvmFile} · DVSWITCH=${dvsFile})`,
        status: !bridge.enabled ? 'stopped' : prev ? prev.status : 'running',
        pid: !bridge.enabled ? null : prev ? prev.pid : 1380 + idx * 17,
        memoryMb: !bridge.enabled ? 0 : prev ? prev.memoryMb : Number((16.2 + idx * 0.9).toFixed(1)),
        cpuPct: !bridge.enabled ? 0 : prev ? prev.cpuPct : Number((0.9 + idx * 0.1).toFixed(1)),
        uptimeSec: !bridge.enabled ? 0 : prev ? prev.uptimeSec : 184310,
        ports: [`TLV ${bridge.tlvTxPort}/${bridge.tlvRxPort}`, modeNetworkPort],
        configPath: `${getBridgeInstanceDir(slug)}/${mmdvmFile}`,
      };
    });

  const stfuInstanceUnits: ServiceUnit[] = state.bridges
    .filter((bridge) => bridge.mode === 'STFU')
    .map((bridge, idx) => {
      const slug = getBridgeInstanceSlug(bridge);
      const unit = getStfuUnitName(bridge);
      const dvsFile = getDvswitchInstanceFileName(bridge);
      const prev = existingByUnit.get(unit);
      const bmHost = bridge.masterAddress?.trim() || '3102.repeater.net';
      const bmPort = bridge.masterPort || 54006;
      return {
        unit,
        label: `STFU (${slug})`,
        description: `BrandMeister ODMRTP (${dvsFile} [STFU] · ${bmHost}:${bmPort})`,
        status: !bridge.enabled ? 'stopped' : prev ? prev.status : 'running',
        pid: !bridge.enabled ? null : prev ? prev.pid : 1420 + idx * 17,
        memoryMb: !bridge.enabled ? 0 : prev ? prev.memoryMb : Number((10.4 + idx * 0.5).toFixed(1)),
        cpuPct: !bridge.enabled ? 0 : prev ? prev.cpuPct : Number((0.5 + idx * 0.1).toFixed(1)),
        uptimeSec: !bridge.enabled ? 0 : prev ? prev.uptimeSec : 184308,
        ports: [`TLV ${bridge.tlvTxPort}/${bridge.tlvRxPort}`, `UDP ${bmPort} (ODMRTP)`],
        configPath: `${getBridgeInstanceDir(slug)}/${dvsFile}`,
      };
    });

  const ysfGatewayInstanceUnits: ServiceUnit[] = state.bridges
    .filter((bridge) => bridge.mode === 'YSF')
    .map((bridge, idx) => {
      const slug = getBridgeInstanceSlug(bridge);
      const unit = getYsfGatewayUnitName(bridge);
      const ysfFile = getYsfGatewayFileName(bridge);
      const prev = existingByUnit.get(unit);
      const ysfPorts = getYsfInstancePorts(bridge, state.bridges);
      const startupTarget = bridge.talkgroupLabel?.trim() || bridge.talkgroup?.trim() || 'Manual';
      return {
        unit,
        label: `YSFGateway (${slug})`,
        description: `YSF Reflector Gateway (${ysfFile} · Startup=${startupTarget})`,
        status: !bridge.enabled ? 'stopped' : prev ? prev.status : 'running',
        pid: !bridge.enabled ? null : prev ? prev.pid : 1620 + idx * 17,
        memoryMb: !bridge.enabled ? 0 : prev ? prev.memoryMb : Number((9.4 + idx * 0.6).toFixed(1)),
        cpuPct: !bridge.enabled ? 0 : prev ? prev.cpuPct : Number((0.4 + idx * 0.1).toFixed(1)),
        uptimeSec: !bridge.enabled ? 0 : prev ? prev.uptimeSec : 184290,
        ports: [`UDP ${ysfPorts.networkPort}`, `Local ${ysfPorts.localPort}/${ysfPorts.rptPort}`, `Cmd ${ysfPorts.remotePort}`],
        configPath: `${getBridgeInstanceDir(slug)}/${ysfFile}`,
      };
    });

  const p25GatewayInstanceUnits: ServiceUnit[] = state.bridges
    .filter((bridge) => bridge.mode === 'P25')
    .map((bridge, idx) => {
      const slug = getBridgeInstanceSlug(bridge);
      const unit = getP25GatewayUnitName(bridge);
      const p25File = getP25GatewayFileName(bridge);
      const prev = existingByUnit.get(unit);
      const p25Ports = getP25InstancePorts(bridge, state.bridges);
      const startupTarget = bridge.talkgroup?.trim() || 'Manual';
      return {
        unit,
        label: `P25Gateway (${slug})`,
        description: `P25 Reflector Gateway (${p25File} · Startup=${startupTarget})`,
        status: !bridge.enabled ? 'stopped' : prev ? prev.status : 'running',
        pid: !bridge.enabled ? null : prev ? prev.pid : 1720 + idx * 17,
        memoryMb: !bridge.enabled ? 0 : prev ? prev.memoryMb : Number((8.2 + idx * 0.5).toFixed(1)),
        cpuPct: !bridge.enabled ? 0 : prev ? prev.cpuPct : Number((0.3 + idx * 0.1).toFixed(1)),
        uptimeSec: !bridge.enabled ? 0 : prev ? prev.uptimeSec : 184285,
        ports: [`UDP ${p25Ports.networkPort}`, `Local ${p25Ports.localPort}/${p25Ports.rptPort}`, `Cmd ${p25Ports.remotePort}`],
        configPath: `${getBridgeInstanceDir(slug)}/${p25File}`,
      };
    });

  const nxdnGatewayInstanceUnits: ServiceUnit[] = state.bridges
    .filter((bridge) => bridge.mode === 'NXDN')
    .map((bridge, idx) => {
      const slug = getBridgeInstanceSlug(bridge);
      const unit = getNxdnGatewayUnitName(bridge);
      const nxdnFile = getNxdnGatewayFileName(bridge);
      const prev = existingByUnit.get(unit);
      const nxdnPorts = getNxdnInstancePorts(bridge, state.bridges);
      const startupTarget = getNxdnStartupTalkgroup(bridge) || 'Manual';
      return {
        unit,
        label: `NXDNGateway (${slug})`,
        description: `NXDN Reflector Gateway (${nxdnFile} · Startup=${startupTarget})`,
        status: !bridge.enabled ? 'stopped' : prev ? prev.status : 'running',
        pid: !bridge.enabled ? null : prev ? prev.pid : 1820 + idx * 17,
        memoryMb: !bridge.enabled ? 0 : prev ? prev.memoryMb : Number((8.0 + idx * 0.5).toFixed(1)),
        cpuPct: !bridge.enabled ? 0 : prev ? prev.cpuPct : Number((0.3 + idx * 0.1).toFixed(1)),
        uptimeSec: !bridge.enabled ? 0 : prev ? prev.uptimeSec : 184280,
        ports: [`UDP ${nxdnPorts.networkPort}`, `Local ${nxdnPorts.localPort}/${nxdnPorts.rptPort}`, `Cmd ${nxdnPorts.remotePort}`],
        configPath: `${getBridgeInstanceDir(slug)}/${nxdnFile}`,
      };
    });

  const instanceUnits: ServiceUnit[] = state.bridges.map((bridge, idx) => {
    const slug = getBridgeInstanceSlug(bridge);
    const unit = getAnalogBridgeUnitName(bridge);
    const fileName = getAnalogBridgeFileName(bridge);
    const prev = existingByUnit.get(unit);
    const localAsl = isLocalAslBridge(bridge);
    const nodeLabel = bridge.aslNodeNumber ? `ASL ${bridge.aslNodeNumber}` : bridge.usrpHost;
    const targetTag = localAsl ? `Local ${nodeLabel}` : `Remote ${nodeLabel} (${bridge.usrpHost})`;
    return {
      unit,
      label: `Analog_Bridge (${slug})`,
      description: `${bridge.mode} ↔ ${targetTag} (${fileName})`,
      status: !bridge.enabled ? 'stopped' : prev ? prev.status : 'running',
      pid: !bridge.enabled ? null : prev ? prev.pid : 1480 + idx * 17,
      memoryMb: !bridge.enabled ? 0 : prev ? prev.memoryMb : Number((13.4 + idx * 0.8).toFixed(1)),
      cpuPct: !bridge.enabled ? 0 : prev ? prev.cpuPct : Number((0.7 + idx * 0.1).toFixed(1)),
      uptimeSec: !bridge.enabled ? 0 : prev ? prev.uptimeSec : 184300,
      ports: [`TLV ${bridge.tlvRxPort}/${bridge.tlvTxPort}`, `USRP ${bridge.usrpRxPort}/${bridge.usrpTxPort}`],
      configPath: `${getBridgeInstanceDir(slug)}/${fileName}`,
    };
  });

  const md380InstanceUnits: ServiceUnit[] = state.bridges
    .filter((bridge) => bridgeUsesMd380Emu(bridge))
    .map((bridge, idx) => {
      const slug = getBridgeInstanceSlug(bridge);
      const unit = getMd380EmuUnitName(bridge);
      const envFile = getMd380EmuEnvFileName(bridge);
      const prev = existingByUnit.get(unit);
      const port = Number.isInteger(bridge.vocoderPort) && bridge.vocoderPort > 0 ? bridge.vocoderPort : 2470;
      return {
        unit,
        label: `md380-emu (${slug})`,
        description: `AMBE+2 Software Vocoder for Analog_Bridge-${slug} (${envFile})`,
        status: !bridge.enabled ? 'stopped' : prev ? prev.status : 'running',
        pid: !bridge.enabled ? null : prev ? prev.pid : 1550 + idx * 17,
        memoryMb: !bridge.enabled ? 0 : prev ? prev.memoryMb : Number((7.6 + idx * 0.4).toFixed(1)),
        cpuPct: !bridge.enabled ? 0 : prev ? prev.cpuPct : Number((0.4 + idx * 0.1).toFixed(1)),
        uptimeSec: !bridge.enabled ? 0 : prev ? prev.uptimeSec : 184305,
        ports: [`UDP 127.0.0.1:${port}`],
        configPath: `${getBridgeInstanceDir(slug)}/${envFile}.env`,
      };
    });

  const aslUnits: ServiceUnit[] = [];
  const prevAsterisk = existingByUnit.get('asterisk.service');
  const localBridges = state.bridges.filter((b) => b.enabled && isLocalAslBridge(b));
  const configuredAslNodes = state.allstar ? getAllStarNodes(state.allstar) : [];
  const aslNodeList =
    configuredAslNodes.length > 0
      ? configuredAslNodes.map((n) => n.nodeNumber.trim() || '1999')
      : [state.allstar?.nodeNumber?.trim() || '1999'];
  const aslIaxPort = state.allstar?.iaxPort || state.installer.aslIaxPort || 4569;
  const echoEnabled = Boolean(state.allstar?.echolink?.enabled);
  const usrpPortTokens = new Set<string>();
  for (const n of configuredAslNodes) {
    if (n.rxChannel === 'usrp' && n.usrpTxPort && n.usrpRxPort) {
      usrpPortTokens.add(`USRP ${n.usrpTxPort}/${n.usrpRxPort}`);
    }
  }
  for (const b of localBridges) {
    usrpPortTokens.add(`127.0.0.1:${b.usrpTxPort}`);
  }
  const aslPorts = [
    `UDP ${aslIaxPort} (IAX2)`,
    ...(echoEnabled ? ['UDP 5198-5199 (EchoLink)'] : []),
    ...Array.from(usrpPortTokens).slice(0, 3),
  ];
  const aslDescParts = [
    `AllStarLink 3 app_rpt daemon (${aslNodeList.length > 1 ? 'Nodes' : 'Node'} ${aslNodeList.join(', ')})`,
  ];
  if (echoEnabled) {
    aslDescParts.push(`EchoLink ${state.allstar.echolink.callsign || 'enabled'}`);
  }
  aslUnits.push({
    unit: 'asterisk.service',
    label: 'AllStarLink (Asterisk)',
    description: aslDescParts.join(' · '),
    status: prevAsterisk ? prevAsterisk.status : 'running',
    pid: prevAsterisk ? prevAsterisk.pid : 1310,
    memoryMb: prevAsterisk ? prevAsterisk.memoryMb : 46.2,
    cpuPct: prevAsterisk ? prevAsterisk.cpuPct : 1.4,
    uptimeSec: prevAsterisk ? prevAsterisk.uptimeSec : 184340,
    ports: aslPorts,
    configPath: `/etc/asterisk/rpt.d/${getAslNodeFileName(aslNodeList[0] || '1999')}`,
  });

  if (state.installer.installLocalAllStarLink && state.installer.installAllmon3) {
    const prevAllmon = existingByUnit.get('allmon3.service');
    aslUnits.push({
      unit: 'allmon3.service',
      label: 'Allmon3 Dashboard',
      description: 'Local AllStarLink 3 node status & control web daemon',
      status: prevAllmon ? prevAllmon.status : 'running',
      pid: prevAllmon ? prevAllmon.pid : 1348,
      memoryMb: prevAllmon ? prevAllmon.memoryMb : 28.5,
      cpuPct: prevAllmon ? prevAllmon.cpuPct : 0.4,
      uptimeSec: prevAllmon ? prevAllmon.uptimeSec : 184330,
      ports: ['TCP 80 (HTTP)'],
      configPath: '/etc/allmon3/allmon3.ini',
    });
  }

  if (isQx18bComponentInstalled() && (state.qx18b?.enabled || state.qx18b?.enableAtBoot)) {
    const prevQx = existingByUnit.get('qx18b-usrp.service');
    aslUnits.push({
      unit: 'qx18b-usrp.service',
      label: 'QX18b Python USRP Client',
      description: `USB Speaker-Mic USRP Client (${state.qx18b.usrpHost}:${state.qx18b.usrpTxPort}/${state.qx18b.usrpRxPort})`,
      status: !state.qx18b.enabled ? 'stopped' : prevQx ? prevQx.status : 'stopped',
      pid: !state.qx18b.enabled ? null : prevQx ? prevQx.pid : null,
      memoryMb: !state.qx18b.enabled ? 0 : prevQx ? prevQx.memoryMb : 14.2,
      cpuPct: !state.qx18b.enabled ? 0 : prevQx ? prevQx.cpuPct : 0.4,
      uptimeSec: !state.qx18b.enabled ? 0 : prevQx ? prevQx.uptimeSec : 0,
      ports: [`USRP ${state.qx18b.usrpRxPort}/${state.qx18b.usrpTxPort}`],
      configPath: '/opt/qx18b-usrp/pyUC.ini',
    });
  }

  // Only register Analog_Reflector, P25Reflector, and YSFReflector in Systemd Daemons when installed
  const reflectorUnits: ServiceUnit[] = [];
  if (state.analogReflector && isAnalogReflectorInstalled()) {
    const prevAr = existingByUnit.get('analog_reflector.service');
    const arWs = state.analogReflector.wsPort || '8082';
    const arMobile = state.analogReflector.mobilePort || '52000';
    const arTx = state.analogReflector.usrpTxPort || '31001';
    const arRx = state.analogReflector.usrpRxPort || '31001';
    reflectorUnits.push({
      unit: 'analog_reflector.service',
      label: 'Analog_Reflector',
      description: `WebRTC hUC / DVSwitch Mobile Reflector (${
        state.analogReflector.enableAtBoot ? 'boot enabled' : 'manual start'
      } · USRP TX ${arTx} / RX ${arRx})`,
      status: prevAr ? prevAr.status : 'stopped',
      loadState: prevAr?.loadState,
      subState: prevAr?.subState,
      pid: prevAr ? prevAr.pid : null,
      memoryMb: prevAr ? prevAr.memoryMb : 0,
      cpuPct: prevAr ? prevAr.cpuPct : 0,
      uptimeSec: prevAr ? prevAr.uptimeSec : 0,
      ports: [`TCP ${arWs}`, `UDP ${arMobile}`, `USRP ${arTx}/${arRx}`],
      configPath: '/opt/Analog_Reflector/Analog_Reflector.json',
    });
  }
  if (isDvReflectorsInstalled()) {
    for (const ref of state.reflectors || []) {
      const unit = getReflectorServiceUnit(ref);
      const prevRef = existingByUnit.get(unit);
      reflectorUnits.push({
        unit,
        label: `${ref.type}Reflector · ${ref.label}`,
        description: `${ref.type} Reflector Server (nostar/DVReflectors · ${ref.slug})`,
        status: prevRef ? prevRef.status : 'stopped',
        loadState: prevRef?.loadState,
        subState: prevRef?.subState,
        pid: prevRef ? prevRef.pid : null,
        memoryMb: prevRef ? prevRef.memoryMb : 0,
        cpuPct: prevRef ? prevRef.cpuPct : 0,
        uptimeSec: prevRef ? prevRef.uptimeSec : 0,
        ports: [`UDP ${ref.port}`],
        configPath: getReflectorConfigPath(ref),
      });
    }
  }

  // Register standalone analog_bridge.service dedicated exclusively to the Web pyUC Service Group
  const prevStandaloneAb = existingByUnit.get('analog_bridge.service');
  const pyucCfgForSvc = sanitizeWebPyucConfig(state.webPyuc);
  const pyucPortsForSvc = getWebPyucStackPorts(state.bridges);
  const standaloneWebPyucAbUnit: ServiceUnit = {
    unit: 'analog_bridge.service',
    label: 'Analog_Bridge (Web pyUC)',
    description: `Standalone USRP <-> TLV transcoder for Web pyUC (ASL3 Node ${pyucCfgForSvc.aslNodeNumber} · isolated from cross-modes)`,
    status: prevStandaloneAb ? prevStandaloneAb.status : 'stopped',
    loadState: prevStandaloneAb?.loadState,
    subState: prevStandaloneAb?.subState,
    pid: prevStandaloneAb ? prevStandaloneAb.pid : null,
    memoryMb: prevStandaloneAb ? prevStandaloneAb.memoryMb : 0,
    cpuPct: prevStandaloneAb ? prevStandaloneAb.cpuPct : 0,
    uptimeSec: prevStandaloneAb ? prevStandaloneAb.uptimeSec : 0,
    ports: [
      `USRP ${pyucCfgForSvc.usrpTxPort}/${pyucCfgForSvc.usrpRxPort}`,
      `TLV ${pyucPortsForSvc.dmr.tlvRx}/${pyucPortsForSvc.dmr.tlvTx}`,
    ],
    configPath: '/opt/Analog_Bridge/Analog_Bridge.ini',
  };

  const prevStandaloneMd380 = existingByUnit.get('md380-emu@web_pyuc.service');
  const standaloneWebPyucMd380Unit: ServiceUnit = {
    unit: 'md380-emu@web_pyuc.service',
    label: 'md380-emu (Web pyUC)',
    description: `Dedicated AMBE software vocoder for Web pyUC Analog_Bridge (UDP ${pyucCfgForSvc.vocoderPort})`,
    status: prevStandaloneMd380 ? prevStandaloneMd380.status : 'stopped',
    loadState: prevStandaloneMd380?.loadState,
    subState: prevStandaloneMd380?.subState,
    pid: prevStandaloneMd380 ? prevStandaloneMd380.pid : null,
    memoryMb: prevStandaloneMd380 ? prevStandaloneMd380.memoryMb : 0,
    cpuPct: prevStandaloneMd380 ? prevStandaloneMd380.cpuPct : 0,
    uptimeSec: prevStandaloneMd380 ? prevStandaloneMd380.uptimeSec : 0,
    ports: [`UDP ${pyucCfgForSvc.vocoderPort}`],
    configPath: '/etc/default/md380-emu-web_pyuc',
  };

  // Place per-mode MMDVM_Bridge instances, Analog_Bridge & md380-emu instances, YSFGateway / P25Gateway / NXDNGateway instances, AllStarLink, Reflectors, then Web pyUC / legacy services
  const mmdvm = nonManaged.find((s) => s.unit === 'mmdvm_bridge.service');
  const rest = nonManaged.filter((s) => s.unit !== 'mmdvm_bridge.service');
  state.services = [
    ...mmdvmInstanceUnits,
    ...stfuInstanceUnits,
    ...instanceUnits,
    ...md380InstanceUnits,
    ...ysfGatewayInstanceUnits,
    ...p25GatewayInstanceUnits,
    ...nxdnGatewayInstanceUnits,
    ...aslUnits,
    ...reflectorUnits,
    standaloneWebPyucMd380Unit,
    standaloneWebPyucAbUnit,
    ...(mmdvm ? [mmdvm] : []),
    ...rest,
  ];
}

syncAnalogBridgeServices();

function getBridgeManagedUnits(bridge: BridgeConfig): string[] {
  const units: string[] = [];
  if (bridgeUsesMd380Emu(bridge)) {
    units.push(getMd380EmuUnitName(bridge));
  }
  if (bridge.mode === 'STFU') {
    units.push(getStfuUnitName(bridge), getAnalogBridgeUnitName(bridge));
    return units;
  }
  if (bridge.mode === 'YSF') {
    units.push(getYsfGatewayUnitName(bridge));
  } else if (bridge.mode === 'P25') {
    units.push(getP25GatewayUnitName(bridge));
  } else if (bridge.mode === 'NXDN') {
    units.push(getNxdnGatewayUnitName(bridge));
  }
  units.push(getMmdvmBridgeUnitName(bridge), getAnalogBridgeUnitName(bridge));
  return units;
}

function safeWriteFileInDir(
  baseDir: string,
  fileName: string,
  content: string,
  writtenFiles: string[],
  warnings: string[]
): boolean {
  if (!fileName || fileName.includes('/') || fileName.includes('\\') || fileName.includes('..')) {
    warnings.push(`Skipped invalid config filename: ${fileName}`);
    return false;
  }
  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(resolvedBase, fileName);
  if (!resolvedTarget.startsWith(resolvedBase + path.sep)) {
    warnings.push(`Blocked unsafe config path: ${fileName}`);
    return false;
  }
  try {
    fs.mkdirSync(resolvedBase, { recursive: true });
    fs.writeFileSync(resolvedTarget, content, 'utf8');
    writtenFiles.push(resolvedTarget);
    return true;
  } catch (err) {
    warnings.push(`Could not write ${resolvedTarget}: ${(err as Error).message}`);
    return false;
  }
}

function writeSystemdUnitIfChanged(
  fileName: string,
  content: string,
  writtenFiles: string[],
  warnings: string[]
): boolean {
  const targetPath = path.join('/etc/systemd/system', fileName);
  try {
    if (fs.existsSync(targetPath)) {
      const existing = fs.readFileSync(targetPath, 'utf8');
      if (existing === content) {
        return false;
      }
    }
  } catch {
    // Fall through and attempt write
  }
  return safeWriteFileInDir('/etc/systemd/system', fileName, content, writtenFiles, warnings);
}

function ensureBridgeInstanceFolder(
  baseInstancesRoot: string,
  slug: string,
  dvsFile: string,
  dvsContent: string,
  warnings?: string[]
): { instanceDir: string; logDir: string } | null {
  if (!isSafeSlug(slug)) return null;
  const resolvedRoot = path.resolve(baseInstancesRoot);
  const instanceDir = path.resolve(resolvedRoot, slug);
  if (!instanceDir.startsWith(resolvedRoot + path.sep)) return null;
  const logDir = path.join(instanceDir, 'logs');
  const linkPath = path.join(instanceDir, 'DVSwitch.ini');
  try {
    fs.mkdirSync(logDir, { recursive: true });
    try {
      fs.unlinkSync(linkPath);
    } catch {
      // Link/file may not exist yet
    }
    try {
      fs.symlinkSync(dvsFile, linkPath);
    } catch {
      fs.writeFileSync(linkPath, dvsContent, 'utf8');
    }
    return { instanceDir, logDir };
  } catch (err) {
    warnings?.push(`Could not prepare ${instanceDir}: ${(err as Error).message}`);
    return null;
  }
}

function provisionBridgeInstanceFiles(
  bridge: BridgeConfig,
  options?: { writePrimaryAnalogIni?: boolean; writeSharedConfigs?: boolean }
): { isLive: boolean; writtenFiles: string[]; warnings: string[] } {
  refreshHostEnv();
  const isLive = hostEnv.mode === 'live-debian' && hostEnv.configWritable;
  const writtenFiles: string[] = [];
  const warnings: string[] = [];
  const slug = getBridgeInstanceSlug(bridge);

  if (!isSafeSlug(slug)) {
    warnings.push(`Invalid bridge instance slug "${slug}" — skipped writing instance files`);
    return { isLive, writtenFiles, warnings };
  }

  const abFile = getAnalogBridgeFileName(bridge);
  const mmdvmFile = getMmdvmBridgeFileName(bridge);
  const dvsFile = getDvswitchInstanceFileName(bridge);
  const abContent = generateAnalogBridgeIni(state.station, bridge);
  const mmdvmContent = generateMmdvmBridgeInstanceIni(state.station, bridge, state.bridges);
  const dvsContent = generateDvswitchInstanceIni(state.station, bridge);
  const md380EnvFile = getMd380EmuEnvFileName(bridge);
  const md380EnvContent = generateMd380EmuEnvFile(bridge);
  const writeShared = options?.writeSharedConfigs !== false;

  if (isLive) {
    try {
      fs.mkdirSync('/var/log/mmdvm', { recursive: true });
      fs.mkdirSync('/var/log/dvswitch', { recursive: true });
      fs.mkdirSync('/var/lib/mmdvm', { recursive: true });
      fs.mkdirSync('/var/lib/dvswitch', { recursive: true });
    } catch {
      // Non-fatal
    }

    // Create dedicated per-slug folder: /opt/dvswitch/instances/<slug>/ and /opt/dvswitch/instances/<slug>/logs/
    const folderInfo = ensureBridgeInstanceFolder('/opt/dvswitch/instances', slug, dvsFile, dvsContent, warnings);
    const instanceDir = folderInfo?.instanceDir ?? getBridgeInstanceDir(slug);

    safeWriteFileInDir(instanceDir, abFile, abContent, writtenFiles, warnings);
    if (options?.writePrimaryAnalogIni) {
      safeWriteFileInDir('/opt/Analog_Bridge', 'Analog_Bridge.ini', abContent, writtenFiles, warnings);
    }
    // Keep any pre-existing legacy per-slug copies synchronized so older tools/fallbacks never read stale ports or UserIDs
    if (fs.existsSync(path.join('/opt/Analog_Bridge', abFile))) {
      safeWriteFileInDir('/opt/Analog_Bridge', abFile, abContent, writtenFiles, warnings);
    }
    safeWriteFileInDir(instanceDir, mmdvmFile, mmdvmContent, writtenFiles, warnings);
    safeWriteFileInDir(instanceDir, dvsFile, dvsContent, writtenFiles, warnings);
    if (fs.existsSync(path.join('/opt/MMDVM_Bridge', dvsFile))) {
      safeWriteFileInDir('/opt/MMDVM_Bridge', dvsFile, dvsContent, writtenFiles, warnings);
    }
    // Re-link DVSwitch.ini -> DVSwitch_<slug>.ini inside the dedicated instance folder
    ensureBridgeInstanceFolder('/opt/dvswitch/instances', slug, dvsFile, dvsContent, warnings);
    if (dvsFile !== `${slug}.ini`) {
      safeUnlinkInDir('/opt/MMDVM_Bridge', `${slug}.ini`);
    }
    writeSystemdUnitIfChanged(
      'analog_bridge@.service',
      generateAnalogBridgeTemplateUnit(),
      writtenFiles,
      warnings
    );
    writeSystemdUnitIfChanged(
      'mmdvm_bridge@.service',
      generateMmdvmBridgeTemplateUnit(),
      writtenFiles,
      warnings
    );
    if (bridge.mode === 'STFU') {
      writeSystemdUnitIfChanged(
        'stfu@.service',
        generateStfuTemplateUnit(resolveStfuBinaryPath() ?? '/opt/STFU/STFU'),
        writtenFiles,
        warnings
      );
    }

    if (bridgeUsesMd380Emu(bridge)) {
      const md380Cmd = resolveMd380EmuCommand();
      safeWriteFileInDir(instanceDir, `${md380EnvFile}.env`, md380EnvContent, writtenFiles, warnings);
      safeWriteFileInDir('/etc/default', md380EnvFile, md380EnvContent, writtenFiles, warnings);
      writeSystemdUnitIfChanged(
        'md380-emu@.service',
        generateMd380EmuTemplateUnit(md380Cmd.binaryPath, md380Cmd.qemuWrapper),
        writtenFiles,
        warnings
      );
    }

    if (bridge.mode === 'YSF') {
      safeWriteFileInDir(
        instanceDir,
        getYsfGatewayFileName(bridge),
        generateYsfGatewayInstanceIni(state.station, bridge, state.bridges),
        writtenFiles,
        warnings
      );
      writeSystemdUnitIfChanged(
        'ysfgateway@.service',
        generateYsfGatewayTemplateUnit(),
        writtenFiles,
        warnings
      );
      if (writeShared && fs.existsSync('/opt/YSFGateway/YSFGateway.ini')) {
        try {
          const { base, suffix } = getYsfCallsignParts(state.station, bridge);
          const currentYsfIni = fs.readFileSync('/opt/YSFGateway/YSFGateway.ini', 'utf8');
          const patchedYsfIni = patchYsfGatewayIniCallsign(currentYsfIni, base, suffix);
          if (patchedYsfIni !== currentYsfIni) {
            safeWriteFileInDir('/opt/YSFGateway', 'YSFGateway.ini', patchedYsfIni, writtenFiles, warnings);
          }
        } catch (err) {
          warnings.push(`YSFGateway.ini callsign update warning: ${(err as Error).message}`);
        }
      }
    }

    if (bridge.mode === 'P25') {
      const p25IniContent = generateP25GatewayInstanceIni(state.station, bridge, state.bridges);
      const p25FileName = getP25GatewayFileName(bridge);
      safeWriteFileInDir(
        instanceDir,
        p25FileName,
        p25IniContent,
        writtenFiles,
        warnings
      );
      safeWriteFileInDir(
        '/opt/P25Gateway',
        p25FileName,
        p25IniContent,
        writtenFiles,
        warnings
      );
      writeSystemdUnitIfChanged(
        'p25gateway@.service',
        generateP25GatewayTemplateUnit(resolveP25GatewayBinaryPath()),
        writtenFiles,
        warnings
      );
    }

    if (bridge.mode === 'NXDN') {
      const nxdnIniContent = generateNxdnGatewayInstanceIni(state.station, bridge, state.bridges);
      const nxdnFileName = getNxdnGatewayFileName(bridge);
      safeWriteFileInDir(
        instanceDir,
        nxdnFileName,
        nxdnIniContent,
        writtenFiles,
        warnings
      );
      safeWriteFileInDir(
        '/opt/NXDNGateway',
        nxdnFileName,
        nxdnIniContent,
        writtenFiles,
        warnings
      );
      writeSystemdUnitIfChanged(
        'nxdngateway@.service',
        generateNxdnGatewayTemplateUnit(resolveNxdnGatewayBinaryPath()),
        writtenFiles,
        warnings
      );
    }

    if (writeShared) {
      safeWriteFileInDir(
        '/opt/MMDVM_Bridge',
        'MMDVM_Bridge.ini',
        generateMmdvmBridgeIni(state.station, state.bridges, state.webPyuc),
        writtenFiles,
        warnings
      );
      safeWriteFileInDir(
        '/opt/MMDVM_Bridge',
        'DVSwitch.ini',
        generateDvswitchIni(state.bridges, state.station),
        writtenFiles,
        warnings
      );
      if (state.installer.installLocalAllStarLink && fs.existsSync('/etc/asterisk/rpt.d')) {
        const managedAslNums = getAllStarNodes(state.allstar).map((n) => n.nodeNumber);
        safeWriteFileInDir(
          '/etc/asterisk/rpt.d',
          'dvswitch-usrp.conf',
          generateLocalAslRptConf(state.station, state.bridges, managedAslNums),
          writtenFiles,
          warnings
        );
      }
    }
  } else {
    const stagedInstancesRoot = path.join(DEPLOYED_CONFIG_DIR, 'instances');
    const stagedFolderInfo = ensureBridgeInstanceFolder(stagedInstancesRoot, slug, dvsFile, dvsContent, warnings);
    const stagedDir = stagedFolderInfo?.instanceDir ?? path.join(stagedInstancesRoot, slug);
    safeWriteFileInDir(stagedDir, abFile, abContent, writtenFiles, warnings);
    safeWriteFileInDir(stagedDir, mmdvmFile, mmdvmContent, writtenFiles, warnings);
    safeWriteFileInDir(stagedDir, dvsFile, dvsContent, writtenFiles, warnings);
    safeWriteFileInDir(
      DEPLOYED_CONFIG_DIR,
      'analog_bridge@.service',
      generateAnalogBridgeTemplateUnit(),
      writtenFiles,
      warnings
    );
    safeWriteFileInDir(
      DEPLOYED_CONFIG_DIR,
      'mmdvm_bridge@.service',
      generateMmdvmBridgeTemplateUnit(),
      writtenFiles,
      warnings
    );
    if (bridge.mode === 'STFU') {
      safeWriteFileInDir(
        DEPLOYED_CONFIG_DIR,
        'stfu@.service',
        generateStfuTemplateUnit(resolveStfuBinaryPath() ?? '/opt/STFU/STFU'),
        writtenFiles,
        warnings
      );
    }
    if (bridgeUsesMd380Emu(bridge)) {
      const md380Cmd = resolveMd380EmuCommand();
      safeWriteFileInDir(stagedDir, `${md380EnvFile}.env`, md380EnvContent, writtenFiles, warnings);
      safeWriteFileInDir(
        DEPLOYED_CONFIG_DIR,
        'md380-emu@.service',
        generateMd380EmuTemplateUnit(md380Cmd.binaryPath, md380Cmd.qemuWrapper),
        writtenFiles,
        warnings
      );
    }
    if (bridge.mode === 'YSF') {
      safeWriteFileInDir(
        stagedDir,
        getYsfGatewayFileName(bridge),
        generateYsfGatewayInstanceIni(state.station, bridge, state.bridges),
        writtenFiles,
        warnings
      );
      safeWriteFileInDir(
        DEPLOYED_CONFIG_DIR,
        'ysfgateway@.service',
        generateYsfGatewayTemplateUnit(),
        writtenFiles,
        warnings
      );
    }
    if (bridge.mode === 'P25') {
      safeWriteFileInDir(
        stagedDir,
        getP25GatewayFileName(bridge),
        generateP25GatewayInstanceIni(state.station, bridge, state.bridges),
        writtenFiles,
        warnings
      );
      safeWriteFileInDir(
        DEPLOYED_CONFIG_DIR,
        'p25gateway@.service',
        generateP25GatewayTemplateUnit(resolveP25GatewayBinaryPath()),
        writtenFiles,
        warnings
      );
    }
    if (bridge.mode === 'NXDN') {
      safeWriteFileInDir(
        stagedDir,
        getNxdnGatewayFileName(bridge),
        generateNxdnGatewayInstanceIni(state.station, bridge, state.bridges),
        writtenFiles,
        warnings
      );
      safeWriteFileInDir(
        DEPLOYED_CONFIG_DIR,
        'nxdngateway@.service',
        generateNxdnGatewayTemplateUnit(resolveNxdnGatewayBinaryPath()),
        writtenFiles,
        warnings
      );
    }
    if (writeShared) {
      safeWriteFileInDir(
        DEPLOYED_CONFIG_DIR,
        'MMDVM_Bridge.ini',
        generateMmdvmBridgeIni(state.station, state.bridges, state.webPyuc),
        writtenFiles,
        warnings
      );
      safeWriteFileInDir(
        DEPLOYED_CONFIG_DIR,
        'DVSwitch.ini',
        generateDvswitchIni(state.bridges, state.station),
        writtenFiles,
        warnings
      );
      if (state.installer.installLocalAllStarLink) {
        const managedAslNums = getAllStarNodes(state.allstar).map((n) => n.nodeNumber);
        safeWriteFileInDir(
          DEPLOYED_CONFIG_DIR,
          'dvswitch-usrp.conf',
          generateLocalAslRptConf(state.station, state.bridges, managedAslNums),
          writtenFiles,
          warnings
        );
      }
    }
  }

  return { isLive, writtenFiles, warnings };
}

async function stopBridgeInstanceServices(bridge: BridgeConfig): Promise<string[]> {
  refreshHostEnv();
  const units = getBridgeManagedUnits(bridge);
  const stopped: string[] = [];
  const isLive = hostEnv.mode === 'live-debian' && hostEnv.configWritable;

  runtimeStreams.delete(bridge.id);
  liveTapTelemetry.delete(bridge.id);

  for (const unit of units) {
    if (isLive) {
      await stopAndRemoveSingleUnit(unit, true);
    }
    const svc = state.services.find((s) => s.unit === unit);
    if (svc) {
      svc.status = 'stopped';
      svc.pid = null;
      svc.memoryMb = 0;
      svc.cpuPct = 0;
      svc.uptimeSec = 0;
    }
    stopped.push(unit);
  }

  return stopped;
}

async function startBridgeInstanceServices(bridge: BridgeConfig): Promise<string[]> {
  refreshHostEnv();
  const units = getBridgeManagedUnits(bridge);
  const started: string[] = [];
  const isLive = hostEnv.mode === 'live-debian' && hostEnv.configWritable;

  if (isLive) {
    await ensureModeHostFilesReady(bridge.mode);
    if (bridge.mode === 'P25') {
      await ensureP25ReflectorInHostsFiles(
        getP25StartupTalkgroup(bridge),
        bridge.masterAddress,
        bridge.masterPort,
        getP25GatewayUnitName(bridge)
      );
    } else if (bridge.mode === 'NXDN') {
      await ensureNxdnReflectorInHostsFiles(
        getNxdnStartupTalkgroup(bridge),
        bridge.masterAddress,
        bridge.masterPort,
        getNxdnGatewayUnitName(bridge)
      );
    }
    if (bridge.mode === 'STFU') {
      await ensureStfuBinaryAvailable(getStfuUnitName(bridge));
    }
    try {
      await execFileAsync('systemctl', ['daemon-reload']);
    } catch {
      // Non-fatal
    }
    const legacyUnitsToDisable = ['mmdvm_bridge.service', 'analog_bridge.service'];
    if (bridgeUsesMd380Emu(bridge) && bridge.vocoderPort === 2470) {
      legacyUnitsToDisable.push('md380-emu.service');
    }
    if (bridge.mode === 'STFU') {
      legacyUnitsToDisable.push('stfu.service');
    } else if (bridge.mode === 'YSF') {
      legacyUnitsToDisable.push('ysfgateway.service');
    } else if (bridge.mode === 'P25') {
      legacyUnitsToDisable.push('p25gateway.service');
    } else if (bridge.mode === 'NXDN') {
      legacyUnitsToDisable.push('nxdngateway.service');
    }
    for (const legacyUnit of legacyUnitsToDisable) {
      try {
        await execFileAsync('systemctl', ['disable', '--now', legacyUnit]);
      } catch {
        // Legacy unit already stopped or absent
      }
    }
  }

  for (const unit of units) {
    if (isLive) {
      try {
        await execFileAsync('systemctl', ['reset-failed', unit]).catch(() => undefined);
        await execFileAsync('systemctl', ['enable', unit]);
        await execFileAsync('systemctl', ['restart', unit]);
        started.push(unit);
      } catch (err) {
        appendLog(unit, 'WARN', `Failed to start ${unit}: ${(err as Error).message}`);
      }
    } else {
      const svc = state.services.find((s) => s.unit === unit);
      if (svc) {
        svc.status = 'running';
        svc.pid = svc.pid ?? 2200 + Math.floor(Math.random() * 700);
        svc.memoryMb = svc.memoryMb || Number((11 + Math.random() * 10).toFixed(1));
        svc.cpuPct = Number((0.5 + Math.random() * 0.9).toFixed(1));
        svc.uptimeSec = 1;
      }
      started.push(unit);
    }
  }

  if (isLive) {
    await new Promise((r) => setTimeout(r, 700));
    await refreshLiveSystemdStatus();
    for (const unit of started) {
      const svc = state.services.find((s) => s.unit === unit);
      if (svc && svc.status !== 'running') {
        const diagLines = await readUnitJournalDiagnostics(unit, 6);
        for (const line of diagLines) {
          appendLog(unit, 'ERROR', line);
        }
      }
    }
  }

  return started;
}

async function stopAllDisabledInstances(): Promise<{
  stoppedInstances: string[];
  stoppedServices: string[];
}> {
  const disabledBridges = state.bridges.filter((b) => !b.enabled);
  const stoppedInstances: string[] = [];
  const stoppedServices: string[] = [];

  for (const bridge of disabledBridges) {
    const units = await stopBridgeInstanceServices(bridge);
    stoppedInstances.push(getBridgeInstanceSlug(bridge));
    stoppedServices.push(...units);
  }

  syncAnalogBridgeServices();
  return { stoppedInstances, stoppedServices };
}

function getYsfGatewayRemotePort(): number {
  const candidates = ['/opt/YSFGateway/YSFGateway.ini', '/etc/ysfgateway'];
  for (const iniPath of candidates) {
    try {
      if (!fs.existsSync(iniPath)) continue;
      const content = fs.readFileSync(iniPath, 'utf8');
      const sectionMatch = content.match(/\[Remote Commands\]([\s\S]*?)(?:\n\[|$)/i);
      if (sectionMatch) {
        const portMatch = sectionMatch[1].match(/^\s*Port\s*=\s*(\d+)/im);
        if (portMatch) {
          const parsed = Number(portMatch[1]);
          if (Number.isInteger(parsed) && parsed >= 1 && parsed <= 65535) {
            return parsed;
          }
        }
      }
    } catch {
      // Fallback to default YSFGateway Remote Commands UDP port
    }
  }
  return 6073;
}

async function buildYsfGatewayCommand(
  target: string
): Promise<{ command: string | null; fallbackTuneArg?: string }> {
  const trimmed = target.trim();
  const lower = trimmed.toLowerCase();
  if (
    !trimmed ||
    lower === 'disconnect' ||
    lower === 'unlink' ||
    trimmed === '0' ||
    trimmed === '4000' ||
    trimmed === '9999'
  ) {
    return { command: 'UnLink' };
  }

  // FCS room (e.g., FCS00101 or FCS101) — YSFGateway-20211108 expects "LinkFCS <3 or 5 digits>"
  const fcsMatch = trimmed.match(/^fcs[-_\s]*(\d{3,5})$/i);
  if (fcsMatch) {
    return { command: `LinkFCS ${fcsMatch[1]}` };
  }

  // Direct host:port — resolve against YSFHosts.txt to its 5-digit reflector ID first
  const hostPortMatch = trimmed.match(/^([^\s:]+):(\d{1,5})$/);
  if (hostPortMatch) {
    const [, host, port] = hostPortMatch;
    try {
      const dir = await getHostDirectory('YSF', false);
      const found = dir.entries.find(
        (e) => e.address.toLowerCase() === host.toLowerCase() && String(e.port) === port
      );
      if (found) {
        const id = /^\d{1,5}$/.test(found.id) ? found.id.padStart(5, '0') : found.id;
        return { command: `LinkYSF ${id}` };
      }
    } catch {
      // Fall through to dvswitch.sh fallback
    }
    return { command: null, fallbackTuneArg: trimmed };
  }

  // Numeric YSF reflector ID — zero-pad to 5 digits as stored in YSFHosts.txt (e.g., 95100, 00001)
  if (/^\d{1,5}$/.test(trimmed)) {
    return { command: `LinkYSF ${trimmed.padStart(5, '0')}` };
  }

  // Reflector name (e.g., US-IEARG, US-AmericaLink)
  return { command: `LinkYSF ${trimmed}` };
}

function sendUdpCommand(port: number, payload: string, host = '127.0.0.1'): Promise<void> {
  return new Promise((resolve, reject) => {
    const socket = dgram.createSocket('udp4');
    const buf = Buffer.from(payload, 'utf8');
    socket.send(buf, 0, buf.length, port, host, (err) => {
      socket.close();
      if (err) reject(err);
      else resolve();
    });
  });
}

async function runDvswitchTuneForBridge(
  bridge: BridgeConfig,
  cleanTg: string,
  attempt = 1
): Promise<boolean> {
  if (hostEnv.mode !== 'live-debian') return false;
  const unit = getAnalogBridgeUnitName(bridge);
  const dvswitchBin = findDvswitchScript();
  if (!dvswitchBin) {
    appendLog(
      unit,
      'WARN',
      `dvswitch.sh not found in /opt/MMDVM_Bridge, /opt/Analog_Bridge, or /usr/local/sbin — cannot send live tune "${cleanTg}"`
    );
    return false;
  }

  const abInfoPath = findAbInfoFileForBridge(bridge);
  if (!abInfoPath && attempt < 2) {
    // Analog_Bridge may still be initializing and writing /tmp/ABInfo_<port>.json; retry once
    setTimeout(() => {
      void runDvswitchTuneForBridge(bridge, cleanTg, attempt + 1);
    }, 3000);
    return false;
  }

  const slug = getBridgeInstanceSlug(bridge);
  const instanceDvsPath = path.join(getBridgeInstanceDir(slug), getDvswitchInstanceFileName(bridge));
  const env: NodeJS.ProcessEnv = { ...process.env };
  if (abInfoPath) {
    env.ABINFO = abInfoPath;
  }
  if (fs.existsSync(instanceDvsPath)) {
    env.DVSWITCH = instanceDvsPath;
  }
  try {
    const { stdout, stderr } = await execFileAsync(dvswitchBin, ['tune', cleanTg], {
      env,
      timeout: 8000,
    });
    const detail = [stdout.trim(), stderr.trim()].filter(Boolean).join(' | ');
    appendLog(
      unit,
      'INFO',
      `Executed ${path.basename(dvswitchBin)} tune ${cleanTg} (${abInfoPath ? path.basename(abInfoPath) : 'default ABInfo'})${detail ? ` — ${detail.slice(0, 180)}` : ''}`
    );
    return true;
  } catch (err) {
    const e = err as Error & { stderr?: string; stdout?: string };
    const detail = (e.stderr || e.stdout || e.message || '').trim().slice(0, 200);
    appendLog(
      unit,
      'WARN',
      `dvswitch.sh tune ${cleanTg} failed (${abInfoPath ? path.basename(abInfoPath) : 'no ABInfo'}): ${detail}`
    );
    if (attempt < 2) {
      setTimeout(() => {
        void runDvswitchTuneForBridge(bridge, cleanTg, attempt + 1);
      }, 3000);
    }
    return false;
  }
}

async function runDvswitchAudioGainForBridge(bridge: BridgeConfig): Promise<boolean> {
  if (hostEnv.mode !== 'live-debian') return false;
  const unit = getAnalogBridgeUnitName(bridge);
  const dvswitchBin = findDvswitchScript();
  if (!dvswitchBin) {
    appendLog(
      unit,
      'WARN',
      'dvswitch.sh not found — will reload Analog_Bridge service to apply audio gain changes from Analog_Bridge.ini'
    );
    return false;
  }

  const abInfoPath = findAbInfoFileForBridge(bridge);
  if (!abInfoPath) {
    appendLog(
      unit,
      'INFO',
      'No active ABInfo JSON found for this bridge — will reload Analog_Bridge service to apply audio gain changes'
    );
    return false;
  }

  const slug = getBridgeInstanceSlug(bridge);
  const instanceDvsPath = path.join(getBridgeInstanceDir(slug), getDvswitchInstanceFileName(bridge));
  const env: NodeJS.ProcessEnv = { ...process.env, ABINFO: abInfoPath };
  if (fs.existsSync(instanceDvsPath)) {
    env.DVSWITCH = instanceDvsPath;
  }

  const { usrpAudio, tlvAudio } = resolveAnalogAudioModes(bridge);
  const usrpGainScalar = dbToAnalogGain(bridge.txAudioGain);
  const tlvGainScalar = dbToAnalogGain(bridge.rxAudioGain);

  // Verify dvswitch.sh explicitly supports usrpGain / tlvGain commands; older builds silently ignore extra args
  // on usrpAudio/tlvAudio, leaving the running Analog_Bridge stuck on its old gain unless restarted.
  let scriptSupportsExplicitGain = false;
  try {
    const scriptBody = fs.readFileSync(dvswitchBin, 'utf8');
    scriptSupportsExplicitGain = /\busrpGain\b/.test(scriptBody) && /\btlvGain\b/.test(scriptBody);
  } catch {
    scriptSupportsExplicitGain = false;
  }
  if (!scriptSupportsExplicitGain && (usrpAudio === 'AUDIO_USE_GAIN' || tlvAudio === 'AUDIO_USE_GAIN')) {
    appendLog(
      unit,
      'INFO',
      `${path.basename(dvswitchBin)} does not expose explicit usrpGain/tlvGain commands — restarting ${unit} so Analog_Bridge loads usrpGain=${usrpGainScalar}, tlvGain=${tlvGainScalar} from disk`
    );
    return false;
  }

  const commands: string[][] = [['usrpAudio', usrpAudio]];
  if (usrpAudio === 'AUDIO_USE_GAIN') {
    commands.push(['usrpGain', usrpGainScalar]);
  }
  commands.push(['tlvAudio', tlvAudio]);
  if (tlvAudio === 'AUDIO_USE_GAIN') {
    commands.push(['tlvGain', tlvGainScalar]);
  }

  for (const args of commands) {
    try {
      const { stdout, stderr } = await execFileAsync(dvswitchBin, args, {
        env,
        timeout: 6000,
      });
      const combined = [stdout.trim(), stderr.trim()].filter(Boolean).join(' | ');
      if (/usage:|unknown command|not found|error:/i.test(combined)) {
        appendLog(
          unit,
          'WARN',
          `dvswitch.sh ${args.join(' ')} returned unexpected output (${combined.slice(0, 160)}) — falling back to Analog_Bridge restart`
        );
        return false;
      }
      appendLog(
        unit,
        'INFO',
        `Applied live audio gain via ${path.basename(dvswitchBin)} ${args.join(' ')} (${path.basename(abInfoPath)})`
      );
    } catch (err) {
      const e = err as Error & { stderr?: string; stdout?: string };
      const detail = (e.stderr || e.stdout || e.message || '').trim().slice(0, 180);
      appendLog(
        unit,
        'WARN',
        `dvswitch.sh ${args.join(' ')} failed (${path.basename(abInfoPath)}): ${detail} — falling back to Analog_Bridge restart`
      );
      return false;
    }
  }
  return true;
}

let usrpKerchunkSeq = (Math.floor(Date.now() / 1000) & 0xffff) + 100;

function readMmdvmInstanceLogTail(bridge: BridgeConfig, maxBytes = 16384): string {
  const slug = getBridgeInstanceSlug(bridge);
  const prefix = `MMDVM_Bridge_${slug}-`;
  const logDirs = Array.from(new Set([MMDVM_LOG_DIR, '/var/log/mmdvm']));
  for (const dir of logDirs) {
    try {
      if (!fs.existsSync(dir)) continue;
      const files = fs
        .readdirSync(dir)
        .filter((f) => f.startsWith(prefix) && f.endsWith('.log'))
        .sort()
        .reverse();
      if (files.length === 0) continue;
      const full = path.join(dir, files[0]);
      const stat = fs.statSync(full);
      const readLen = Math.min(stat.size, maxBytes);
      const fd = fs.openSync(full, 'r');
      try {
        const buf = Buffer.alloc(readLen);
        fs.readSync(fd, buf, 0, readLen, Math.max(0, stat.size - readLen));
        return buf.toString('utf8');
      } finally {
        fs.closeSync(fd);
      }
    } catch {
      // Ignore transient log read error
    }
  }
  return '';
}

function parseMmdvmLogLineTimestampMs(line: string): number | null {
  // Matches both direct log file lines ("M: 2026-12-01 21:20:05.123 ...")
  // and journalctl lines ("Dec 01 ... MMDVM_Bridge[2566]: M: 2026-12-01 21:20:05.123 ...")
  const match = line.match(/(?:^|\s)[A-Z]:\s+(\d{4}-\d{2}-\d{2})\s+(\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?)/);
  if (!match) return null;
  const parsed = Date.parse(`${match[1]}T${match[2]}Z`);
  return Number.isFinite(parsed) ? parsed : null;
}

async function getMmdvmLinesSince(bridge: BridgeConfig, sinceMs: number): Promise<string[]> {
  let raw = readMmdvmInstanceLogTail(bridge);
  if (hostEnv.mode === 'live-debian') {
    try {
      const unit = getMmdvmBridgeUnitName(bridge);
      const { stdout } = await execFileAsync(
        'journalctl',
        ['-u', unit, '-n', '50', '--no-pager'],
        { timeout: 3000 }
      );
      if (stdout) {
        raw = raw ? `${raw}\n${stdout}` : stdout;
      }
    } catch {
      // Fall back to file log tail only
    }
  }
  if (!raw) return [];
  const threshold = sinceMs - 3000;
  return raw.split(/\r?\n/).filter((line) => {
    const ts = parseMmdvmLogLineTimestampMs(line);
    return ts !== null && ts >= threshold;
  });
}

async function waitForDmrMasterLogin(
  bridge: BridgeConfig,
  maxWaitMs = 18000,
  sinceMs = Date.now() - 4000
): Promise<{ loggedIn: boolean; authFailed: boolean }> {
  if (hostEnv.mode !== 'live-debian') return { loggedIn: false, authFailed: false };
  const startedAt = Date.now();
  const mmdvmUnit = getMmdvmBridgeUnitName(bridge);

  while (Date.now() - startedAt < maxWaitMs) {
    const recentLines = await getMmdvmLinesSince(bridge, sinceMs);
    for (let i = recentLines.length - 1; i >= 0; i--) {
      const line = recentLines[i];
      if (/Logged into the master successfully/i.test(line)) {
        // Allow BrandMeister ~1.5s after RPTC ACK before sending the initial TG Group Call keyup
        await new Promise((r) => setTimeout(r, 1500));
        return { loggedIn: true, authFailed: false };
      }
      if (/Login to the master has failed/i.test(line)) {
        appendLog(
          mmdvmUnit,
          'ERROR',
          `BrandMeister master login failed (${bridge.masterAddress}) — verify your SelfCare Hotspot Security password and unique Node Suffix`
        );
        return { loggedIn: false, authFailed: true };
      }
    }
    await new Promise((r) => setTimeout(r, 750));
  }
  return { loggedIn: false, authFailed: false };
}

async function hasDmrTxCompletedSince(
  bridge: BridgeConfig,
  sinceMs: number,
  targetTg: string
): Promise<{ completed: boolean; txStuckOn: boolean }> {
  const numericTg = targetTg.replace(/\D/g, '');
  const recentLines = await getMmdvmLinesSince(bridge, sinceMs);
  let sawBeginForTg = false;
  let sawTxOff = false;
  let sawTxOn = false;
  let sawRfHeader = false;

  for (const line of recentLines) {
    if (/DMR,\s+TX state = ON/i.test(line)) {
      sawTxOn = true;
      sawTxOff = false;
    }
    if (/DMR,\s+TX state = OFF/i.test(line)) {
      sawTxOff = true;
    }
    if (
      /DMR,\s+Begin TX:/i.test(line) &&
      (!numericTg || new RegExp(`\\bdst=${numericTg}\\b`).test(line))
    ) {
      sawBeginForTg = true;
    }
    if (
      /received RF voice header/i.test(line) &&
      (!numericTg || line.includes(`TG ${numericTg}`))
    ) {
      sawRfHeader = true;
    }
  }

  const txStuckOn = sawTxOn && !sawTxOff;
  const completed = (sawBeginForTg && sawTxOff) || sawRfHeader;
  return { completed, txStuckOn };
}

async function waitForAbInfoReady(bridge: BridgeConfig, maxWaitMs = 6000): Promise<string | null> {
  const startedAt = Date.now();
  while (Date.now() - startedAt < maxWaitMs) {
    const found = findAbInfoFileForBridge(bridge);
    if (found) return found;
    await new Promise((r) => setTimeout(r, 400));
  }
  return findAbInfoFileForBridge(bridge);
}

interface ActiveUsrpTxSession {
  bridgeId: string;
  rxPort: number;
  aslRxPort: number | null;
  callsign: string;
  subscriberId: string;
  idLabel: 'DMR' | 'NXDN';
  seq: number;
  keyed: boolean;
  keyedAt: number;
  source: 'mic' | 'qx18b';
  queue: Buffer[];
  remainder: Buffer;
  socket: dgram.Socket | null;
  pacerTimer: NodeJS.Timeout | null;
  watchdogTimer: NodeJS.Timeout | null;
  hostProc: ReturnType<typeof spawn> | null;
  receivedBytes: number;
  receivedFrames: number;
  peakSample: number;
}

const activeUsrpTxSessions = new Map<string, ActiveUsrpTxSession>();

function resolveStationTxIdentity(
  station: StationIdentity,
  bridge?: BridgeConfig
): { callsign: string; idStr: string; idNum: number; idLabel: 'DMR' | 'NXDN' } {
  const resolved = resolveBridgeStation(station, bridge);
  const callsign = (resolved.callsign || 'N0CALL')
    .toUpperCase()
    .replace(/[^A-Z0-9/-]/g, '')
    .slice(0, 10) || 'N0CALL';
  const cleanDmrId = (resolved.dmrId || '').replace(/\D/g, '').slice(0, 7);
  const cleanNxdnId = (resolved.nxdnId || '').replace(/\D/g, '').slice(0, 5);
  const isNxdn = bridge?.mode === 'NXDN';
  const idStr = isNxdn ? cleanNxdnId || cleanDmrId || '12345' : cleanDmrId || '1234567';
  const idNum = Number.parseInt(idStr, 10) || 0;
  return {
    callsign,
    idStr,
    idNum,
    idLabel: isNxdn && Boolean(cleanNxdnId) ? 'NXDN' : 'DMR',
  };
}

/**
 * Builds a DVSwitch USRP_TYPE_TEXT (type 2) packet containing TLV_TAG_SET_INFO (0x08)
 * matching official DVSwitch pyUC.py sendMetadata(), so Analog_Bridge stamps our Station Identity
 * callsign and DMR/CCS7 ID (or NXDN ID for NXDN) onto outgoing digital transmissions.
 */
function buildUsrpSetInfoPacket(seq: number, srcId: number, callsign: string): Buffer {
  const cleanCall = callsign
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9/-]/g, '')
    .slice(0, 10);
  const callBytes = Buffer.from(cleanCall || 'N0CALL', 'ascii');
  // TLV value length: 3 (srcId) + 4 (rptId) + 3 (tg) + 1 (slot) + 1 (cc) + call + 1 (NUL)
  const tlvLen = 12 + callBytes.length + 1;
  const pkt = Buffer.alloc(32 + 14 + callBytes.length + 1);
  pkt.write('USRP', 0, 4, 'ascii');
  pkt.writeUInt32BE(seq >>> 0, 4);
  pkt.writeUInt32BE(0, 8);
  pkt.writeUInt32BE(0, 12); // keyup=0 for USRP_TYPE_TEXT metadata frame
  pkt.writeUInt32BE(0, 16); // talkgroup=0 (keep Analog_Bridge active txTg)
  // Little-endian type=2 (bytes 02 00 00 00), identical to pyUC.py `USRP_TYPE_TEXT << 24` in big-endian `>i`
  pkt.writeUInt32LE(2, 20);
  pkt.writeUInt32BE(0, 24);
  pkt.writeUInt32BE(0, 28);

  const safeId = Math.max(0, Math.min(0xffffff, Math.floor(srcId)));
  pkt[32] = 0x08; // TLV_TAG_SET_INFO
  pkt[33] = tlvLen & 0xff;
  pkt[34] = (safeId >>> 16) & 0xff;
  pkt[35] = (safeId >>> 8) & 0xff;
  pkt[36] = safeId & 0xff;
  // Bytes 37..45 remain 0 so Analog_Bridge preserves its configured repeaterID, txTg, txTs, and colorCode
  callBytes.copy(pkt, 46);
  pkt[46 + callBytes.length] = 0x00;
  return pkt;
}

async function sendUsrpPttKerchunk(bridge: BridgeConfig, targetTg: string): Promise<void> {
  if (hostEnv.mode !== 'live-debian') return;
  const numericTg = Number(targetTg.replace(/\D/g, ''));
  if (!Number.isInteger(numericTg) || numericTg <= 0) return;

  const rxPort = bridge.usrpRxPort;
  if (!Number.isInteger(rxPort) || rxPort <= 0 || rxPort > 65535) return;

  // Send a 1200ms (60 frames x 20ms) low-level (-60 dBFS, 400 Hz in-band) USRP voice burst + 5 unkey frames
  // to Analog_Bridge [USRP] rxPort. talkgroup=0 matches real chan_usrp so Analog_Bridge transmits on its
  // active txTg/txTs, causing MMDVM_Bridge to send a full DMR Group Call header + frames + terminator.
  const socket = dgram.createSocket('udp4');
  const sendFrame = (seq: number, keyup: number, frameIdx: number) =>
    new Promise<void>((resolve) => {
      const pkt = Buffer.alloc(352);
      pkt.write('USRP', 0, 4, 'ascii');
      pkt.writeUInt32BE(seq >>> 0, 4);
      pkt.writeUInt32BE(0, 8);
      pkt.writeUInt32BE(keyup ? 1 : 0, 12);
      pkt.writeUInt32BE(0, 16); // match chan_usrp: let Analog_Bridge apply its active txTg
      pkt.writeUInt32BE(0, 20); // USRP_TYPE_VOICE
      pkt.writeUInt32BE(0, 24);
      pkt.writeUInt32BE(0, 28);
      if (keyup) {
        // Subtle -60 dBFS 400 Hz in-band comfort tone so voice bandpass + md380-emu always encode valid AMBE frames
        const baseSample = frameIdx * 160;
        for (let s = 0; s < 160; s++) {
          const sample = Math.round(Math.sin((2 * Math.PI * 400 * (baseSample + s)) / 8000) * 32);
          pkt.writeInt16LE(sample, 32 + s * 2);
        }
      }
      socket.send(pkt, 0, pkt.length, rxPort, '127.0.0.1', () => resolve());
    });

  try {
    const txId = resolveStationTxIdentity(state.station, bridge);
    if (txId.idNum > 0) {
      usrpKerchunkSeq = (usrpKerchunkSeq + 1) >>> 0;
      const metaPkt = buildUsrpSetInfoPacket(usrpKerchunkSeq, txId.idNum, txId.callsign);
      await new Promise<void>((resolve) => {
        socket.send(metaPkt, 0, metaPkt.length, rxPort, '127.0.0.1', () => resolve());
      });
    }
    for (let i = 0; i < 60; i++) {
      usrpKerchunkSeq = (usrpKerchunkSeq + 1) >>> 0;
      await sendFrame(usrpKerchunkSeq, 1, i);
      await new Promise((r) => setTimeout(r, 20));
    }
    for (let i = 0; i < 5; i++) {
      usrpKerchunkSeq = (usrpKerchunkSeq + 1) >>> 0;
      await sendFrame(usrpKerchunkSeq, 0, 0);
      await new Promise((r) => setTimeout(r, 20));
    }
    appendLog(
      getAnalogBridgeUnitName(bridge),
      'INFO',
      `Sent 1.2s USRP PTT keyup to 127.0.0.1:${rxPort} to activate ${bridge.mode} TG ${numericTg} on master`
    );
  } catch (err) {
    appendLog(
      getAnalogBridgeUnitName(bridge),
      'WARN',
      `USRP PTT keyup for TG ${numericTg} failed: ${(err as Error).message}`
    );
  } finally {
    try {
      socket.close();
    } catch {
      // Ignore close error
    }
  }
}

async function activateDmrTalkgroupWithVerify(
  bridge: BridgeConfig,
  tg: string,
  options?: { waitForLogin?: boolean; sinceMs?: number }
): Promise<void> {
  if (hostEnv.mode !== 'live-debian') return;
  const abUnit = getAnalogBridgeUnitName(bridge);
  const mmdvmUnit = getMmdvmBridgeUnitName(bridge);
  const sinceMs = options?.sinceMs ?? Date.now() - 4000;
  const isStartup = Boolean(options?.waitForLogin);

  if (isStartup) {
    const login = await waitForDmrMasterLogin(bridge, 18000, sinceMs);
    if (login.authFailed) return;
    if (!login.loggedIn) {
      appendLog(
        mmdvmUnit,
        'WARN',
        `MMDVM_Bridge did not log BrandMeister master login within 18s (${bridge.masterAddress}) — attempting TG ${tg} activation anyway`
      );
    }
  }

  await waitForAbInfoReady(bridge, 6000);

  // IMPORTANT: MMDVM_Bridge initializes its DMR Tune srcId from [General] Id (9-digit repeater ID)
  // until Analog_Bridge sends a Begin TX carrying the valid 7-digit gatewayDmrId. Truncating a 9-digit
  // repeater ID to DMR's 24-bit src_id field produces an unregistered ID that BrandMeister silently drops.
  // Furthermore, MMDVM_Bridge enforces a 3s Call Hang / TX Hang on Slot 2.
  // Therefore:
  // - On startup (where Analog_Bridge_<slug>.ini already has txTg=<tg>), run USRP PTT keyup FIRST so
  //   Analog_Bridge transmits a valid 7-digit srcId and caches it in MMDVM_Bridge, then wait 4s past
  //   TX Hang before syncing dvswitch.sh tune.
  // - On live TG switch (without restart), send dvswitch.sh tune <tg> to update Analog_Bridge's txTg,
  //   wait 4s past MMDVM_Bridge's 3s TX/Call Hang window, then send the USRP PTT keyup with valid 7-digit srcId.
  for (let attempt = 1; attempt <= 2; attempt++) {
    if (!isStartup || attempt > 1) {
      const tuned = await runDvswitchTuneForBridge(bridge, tg, attempt);
      if (!tuned && attempt === 1) {
        await new Promise((r) => setTimeout(r, 2500));
        await runDvswitchTuneForBridge(bridge, tg, 2);
      }
      // Wait 4s so MMDVM_Bridge's 3s Call Hang / TX Hang clears completely before PTT keyup
      await new Promise((r) => setTimeout(r, 4000));
    }

    const kerchunkStart = Date.now();
    await sendUsrpPttKerchunk(bridge, tg);
    // Allow Analog_Bridge minTxTimeMS (~2.5s) + TX state = OFF to finish cleanly
    await new Promise((r) => setTimeout(r, 3200));
    const status = await hasDmrTxCompletedSince(bridge, kerchunkStart, tg);
    if (status.completed) {
      if (isStartup && attempt === 1) {
        // Wait 4s past TX Hang so follow-up dvswitch.sh tune syncs ABInfo using the cached valid 7-digit srcId
        await new Promise((r) => setTimeout(r, 4000));
        await runDvswitchTuneForBridge(bridge, tg, 1);
      }
      appendLog(
        mmdvmUnit,
        'INFO',
        `Verified completed DMR TX (Begin TX -> TX state = OFF) to TG ${tg} in MMDVM_Bridge log (BrandMeister talkgroup activated)`
      );
      return;
    }
    if (attempt === 1) {
      appendLog(
        abUnit,
        'WARN',
        status.txStuckOn
          ? `MMDVM_Bridge entered TX state = ON without TX state = OFF for TG ${tg} (md380-emu vocoder may be stalled) — retrying tune & keyup`
          : `MMDVM_Bridge did not complete DMR TX for TG ${tg} after attempt 1 — retrying tune & keyup`
      );
      await new Promise((r) => setTimeout(r, 2000));
    }
  }

  appendLog(
    abUnit,
    'WARN',
    `No completed DMR TX for TG ${tg} observed in MMDVM_Bridge log after 2 keyups — check systemctl status ${getMd380EmuUnitName(bridge)} ${abUnit} ${mmdvmUnit}`
  );
}

async function ensureP25ReflectorInHostsFiles(
  tg: string,
  masterAddress?: string,
  masterPort?: number,
  logUnit = 'p25gateway.service'
): Promise<{ found: boolean; source: string }> {
  const cleanTg = tg.replace(/\D/g, '').trim();
  if (!cleanTg || hostEnv.mode !== 'live-debian' || !hostEnv.configWritable) {
    return { found: false, source: 'skipped' };
  }

  const p25HostsPath = '/var/lib/mmdvm/P25Hosts.txt';
  const privateP25HostsPath = '/var/lib/mmdvm/private_P25Hosts.txt';
  const tgRegex = new RegExp(`^\\s*${cleanTg}\\s+(\\S+)\\s+(\\d+)`, 'm');

  const checkFile = (filePath: string): string | null => {
    try {
      if (!fs.existsSync(filePath)) return null;
      const content = fs.readFileSync(filePath, 'utf8');
      const m = content.match(tgRegex);
      return m ? `${m[1]}:${m[2]}` : null;
    } catch {
      return null;
    }
  };

  const existingPrivate = checkFile(privateP25HostsPath);
  if (existingPrivate) {
    return { found: true, source: `private_P25Hosts.txt (${existingPrivate})` };
  }
  const existingPublic = checkFile(p25HostsPath);
  if (existingPublic) {
    return { found: true, source: `P25Hosts.txt (${existingPublic})` };
  }

  // Refresh P25Hosts.txt from upstream directory in case local file is stale
  try {
    await getHostDirectory('P25', true);
  } catch {
    // Non-fatal
  }

  const refreshedPublic = checkFile(p25HostsPath);
  if (refreshedPublic) {
    appendLog(logUnit, 'INFO', `Resolved P25 reflector TG ${cleanTg} in P25Hosts.txt (${refreshedPublic})`);
    return { found: true, source: `P25Hosts.txt (${refreshedPublic})` };
  }

  // Fallback: if bridge has an explicit non-loopback host/port, register it in private_P25Hosts.txt
  const cleanHost = (masterAddress ?? '').trim().replace(/\s+/g, '');
  const validPort =
    Number.isInteger(Number(masterPort)) && Number(masterPort) > 0 && Number(masterPort) <= 65535
      ? Number(masterPort)
      : 41000;
  if (cleanHost && cleanHost !== '127.0.0.1' && cleanHost !== 'localhost') {
    try {
      fs.mkdirSync('/var/lib/mmdvm', { recursive: true });
      const prev = fs.existsSync(privateP25HostsPath)
        ? fs.readFileSync(privateP25HostsPath, 'utf8')
        : '# Private P25 Hosts\n';
      const entryLine = `${cleanTg}\t${cleanHost}\t${validPort}`;
      const next = `${prev.trimEnd()}\n${entryLine}\n`;
      fs.writeFileSync(privateP25HostsPath, next, 'utf8');
      appendLog(
        logUnit,
        'INFO',
        `Added P25 reflector TG ${cleanTg} (${cleanHost}:${validPort}) to /var/lib/mmdvm/private_P25Hosts.txt`
      );
      return { found: true, source: `private_P25Hosts.txt (${cleanHost}:${validPort})` };
    } catch (err) {
      appendLog(
        logUnit,
        'WARN',
        `Failed to add TG ${cleanTg} to private_P25Hosts.txt: ${(err as Error).message}`
      );
    }
  }

  appendLog(
    logUnit,
    'WARN',
    `P25 reflector TG ${cleanTg} was not found in /var/lib/mmdvm/P25Hosts.txt or private_P25Hosts.txt — P25Gateway cannot connect until an entry exists`
  );
  return { found: false, source: 'missing' };
}

async function sendP25GatewayLinkCommand(bridge: BridgeConfig, cleanTg: string): Promise<void> {
  if (hostEnv.mode !== 'live-debian') return;
  const p25Unit = getP25GatewayUnitName(bridge);
  const ports = getP25InstancePorts(bridge, state.bridges);
  const lower = cleanTg.trim().toLowerCase();
  const digits = cleanTg.replace(/\D/g, '').trim();
  const cmd =
    !digits || lower === 'disconnect' || lower === 'unlink' || digits === '0' || digits === '9999'
      ? 'Unlink'
      : `TalkGroup${digits}`;
  try {
    await sendUdpCommand(ports.remotePort, cmd);
    appendLog(
      p25Unit,
      'INFO',
      `Sent P25Gateway remote command "${cmd}" to 127.0.0.1:${ports.remotePort}`
    );
  } catch (err) {
    appendLog(
      p25Unit,
      'WARN',
      `Failed to send P25Gateway remote command "${cmd}" to 127.0.0.1:${ports.remotePort}: ${(err as Error).message}`
    );
  }
}

async function ensureNxdnReflectorInHostsFiles(
  tg: string,
  masterAddress?: string,
  masterPort?: number,
  logUnit = 'nxdngateway.service'
): Promise<{ found: boolean; source: string }> {
  const cleanTg = tg.replace(/\D/g, '').trim();
  if (!cleanTg || hostEnv.mode !== 'live-debian' || !hostEnv.configWritable) {
    return { found: false, source: 'skipped' };
  }

  const nxdnHostsPath = '/var/lib/mmdvm/NXDNHosts.txt';
  const privateNxdnHostsPath = '/var/lib/mmdvm/private_NXDNHosts.txt';
  const tgRegex = new RegExp(`^\\s*${cleanTg}\\s+(\\S+)\\s+(\\d+)`, 'm');

  const checkFile = (filePath: string): string | null => {
    try {
      if (!fs.existsSync(filePath)) return null;
      const content = fs.readFileSync(filePath, 'utf8');
      const m = content.match(tgRegex);
      return m ? `${m[1]}:${m[2]}` : null;
    } catch {
      return null;
    }
  };

  const existingPrivate = checkFile(privateNxdnHostsPath);
  if (existingPrivate) {
    return { found: true, source: `private_NXDNHosts.txt (${existingPrivate})` };
  }
  const existingPublic = checkFile(nxdnHostsPath);
  if (existingPublic) {
    return { found: true, source: `NXDNHosts.txt (${existingPublic})` };
  }

  try {
    await getHostDirectory('NXDN', true);
  } catch {
    // Non-fatal
  }

  const refreshedPublic = checkFile(nxdnHostsPath);
  if (refreshedPublic) {
    appendLog(logUnit, 'INFO', `Resolved NXDN reflector TG ${cleanTg} in NXDNHosts.txt (${refreshedPublic})`);
    return { found: true, source: `NXDNHosts.txt (${refreshedPublic})` };
  }

  const cleanHost = (masterAddress ?? '').trim().replace(/\s+/g, '');
  const validPort =
    Number.isInteger(Number(masterPort)) && Number(masterPort) > 0 && Number(masterPort) <= 65535
      ? Number(masterPort)
      : 41400;
  if (cleanHost && cleanHost !== '127.0.0.1' && cleanHost !== 'localhost') {
    try {
      fs.mkdirSync('/var/lib/mmdvm', { recursive: true });
      const prev = fs.existsSync(privateNxdnHostsPath)
        ? fs.readFileSync(privateNxdnHostsPath, 'utf8')
        : '# Private NXDN Hosts\n';
      const entryLine = `${cleanTg}\t${cleanHost}\t${validPort}`;
      const next = `${prev.trimEnd()}\n${entryLine}\n`;
      fs.writeFileSync(privateNxdnHostsPath, next, 'utf8');
      appendLog(
        logUnit,
        'INFO',
        `Added NXDN reflector TG ${cleanTg} (${cleanHost}:${validPort}) to /var/lib/mmdvm/private_NXDNHosts.txt`
      );
      return { found: true, source: `private_NXDNHosts.txt (${cleanHost}:${validPort})` };
    } catch (err) {
      appendLog(
        logUnit,
        'WARN',
        `Failed to add TG ${cleanTg} to private_NXDNHosts.txt: ${(err as Error).message}`
      );
    }
  }

  appendLog(
    logUnit,
    'WARN',
    `NXDN reflector TG ${cleanTg} was not found in /var/lib/mmdvm/NXDNHosts.txt or private_NXDNHosts.txt — NXDNGateway cannot connect until an entry exists`
  );
  return { found: false, source: 'missing' };
}

async function sendNxdnGatewayLinkCommand(bridge: BridgeConfig, cleanTg: string): Promise<void> {
  if (hostEnv.mode !== 'live-debian') return;
  const nxdnUnit = getNxdnGatewayUnitName(bridge);
  const ports = getNxdnInstancePorts(bridge, state.bridges);
  const lower = cleanTg.trim().toLowerCase();
  const digits = cleanTg.replace(/\D/g, '').trim();
  const cmd =
    !digits || lower === 'disconnect' || lower === 'unlink' || digits === '0' || digits === '9999'
      ? 'Unlink'
      : `TalkGroup${digits}`;
  try {
    await sendUdpCommand(ports.remotePort, cmd);
    appendLog(
      nxdnUnit,
      'INFO',
      `Sent NXDNGateway remote command "${cmd}" to 127.0.0.1:${ports.remotePort}`
    );
  } catch (err) {
    appendLog(
      nxdnUnit,
      'WARN',
      `Failed to send NXDNGateway remote command "${cmd}" to 127.0.0.1:${ports.remotePort}: ${(err as Error).message}`
    );
  }
}

function scheduleBridgeAutoTune(bridge: BridgeConfig, sinceMs = Date.now() - 4000): void {
  if (hostEnv.mode !== 'live-debian' || !bridge.enabled) return;
  const tg = bridge.talkgroup?.trim();
  if (!tg) return;

  if (bridge.mode === 'YSF') {
    setTimeout(() => {
      void tuneLiveBridgeTarget(bridge, tg);
    }, 700);
  } else if (bridge.mode === 'DMR') {
    void activateDmrTalkgroupWithVerify(bridge, tg, { waitForLogin: true, sinceMs });
  } else if (bridge.mode === 'STFU') {
    // STFU subscribes silently to StartTG in DVSwitch_<slug>.ini [STFU] on startup;
    // sync Analog_Bridge ABInfo once the daemon settles (no PTT kerchunk required).
    setTimeout(() => {
      void runDvswitchTuneForBridge(bridge, tg, 1);
    }, 2500);
  } else if (bridge.mode === 'P25') {
    // P25Gateway links via Startup=/Static= plus explicit UDP TalkGroup<id> remote command; sync Analog_Bridge txTg too
    setTimeout(() => {
      void (async () => {
        await sendP25GatewayLinkCommand(bridge, tg);
        await runDvswitchTuneForBridge(bridge, tg, 1);
      })();
    }, 1800);
  } else if (bridge.mode === 'NXDN') {
    // NXDNGateway links via Startup= plus explicit UDP TalkGroup<id> remote command; sync Analog_Bridge txTg too
    setTimeout(() => {
      void (async () => {
        await sendNxdnGatewayLinkCommand(bridge, tg);
        await runDvswitchTuneForBridge(bridge, tg, 1);
      })();
    }, 1800);
  }
}

async function tuneLiveBridgeTarget(bridge: BridgeConfig, cleanTg: string): Promise<void> {
  if (hostEnv.mode !== 'live-debian') return;

  if (bridge.mode === 'YSF') {
    // YSFGateway-20211108 (Debian 13) requires a space after LinkYSF/LinkFCS (buffer + 8U).
    // MMDVM_Bridge sends "LinkYSF95100" without a space, which truncates the leading digit ("5100").
    // Send the properly space-delimited remote command directly to YSFGateway's UDP Remote Commands port.
    const { command, fallbackTuneArg } = await buildYsfGatewayCommand(cleanTg);
    if (command) {
      const ysfInstanceIniPath = `/opt/YSFGateway/${getYsfGatewayFileName(bridge)}`;
      const remotePort = fs.existsSync(ysfInstanceIniPath)
        ? getYsfInstancePorts(bridge, state.bridges).remotePort
        : getYsfGatewayRemotePort();
      const targetUnit = fs.existsSync(ysfInstanceIniPath)
        ? getYsfGatewayUnitName(bridge)
        : 'ysfgateway.service';
      try {
        await sendUdpCommand(remotePort, command);
        appendLog(
          targetUnit,
          'INFO',
          `Sent YSFGateway remote command "${command}" to 127.0.0.1:${remotePort}`
        );
      } catch (err) {
        appendLog(
          targetUnit,
          'WARN',
          `Failed to send YSFGateway UDP command "${command}" to 127.0.0.1:${remotePort}: ${(err as Error).message}`
        );
      }
      return;
    }
    if (fallbackTuneArg) {
      await runDvswitchTuneForBridge(bridge, fallbackTuneArg, 1);
    }
    return;
  }

  if (bridge.mode === 'P25') {
    const p25Unit = getP25GatewayUnitName(bridge);
    const p25FileName = getP25GatewayFileName(bridge);
    const instanceDir = getBridgeInstanceDir(bridge);
    const p25InstanceIniPath = path.join(instanceDir, p25FileName);
    const p25LegacyIniPath = `/opt/P25Gateway/${p25FileName}`;
    await ensureModeHostFilesReady('P25');
    await ensureP25ReflectorInHostsFiles(cleanTg, bridge.masterAddress, bridge.masterPort, p25Unit);
    if (hostEnv.configWritable) {
      try {
        const p25Content = generateP25GatewayInstanceIni(state.station, bridge, state.bridges);
        fs.mkdirSync(instanceDir, { recursive: true });
        fs.mkdirSync('/opt/P25Gateway', { recursive: true });
        fs.writeFileSync(p25InstanceIniPath, p25Content, 'utf8');
        fs.writeFileSync(p25LegacyIniPath, p25Content, 'utf8');
        fs.writeFileSync(
          '/etc/systemd/system/p25gateway@.service',
          generateP25GatewayTemplateUnit(resolveP25GatewayBinaryPath()),
          'utf8'
        );
        const abContent = generateAnalogBridgeIni(state.station, bridge);
        const dvsContent = generateDvswitchInstanceIni(state.station, bridge);
        fs.writeFileSync(path.join(instanceDir, getAnalogBridgeFileName(bridge)), abContent, 'utf8');
        fs.writeFileSync(`/opt/Analog_Bridge/${getAnalogBridgeFileName(bridge)}`, abContent, 'utf8');
        fs.writeFileSync(path.join(instanceDir, getDvswitchInstanceFileName(bridge)), dvsContent, 'utf8');
        fs.writeFileSync(`/opt/MMDVM_Bridge/${getDvswitchInstanceFileName(bridge)}`, dvsContent, 'utf8');
      } catch (err) {
        appendLog(p25Unit, 'WARN', `Failed to update P25Gateway config for tune: ${(err as Error).message}`);
      }
    }

    // Restart per-instance p25gateway@<slug>.service so P25Gateway links cleanly to the new Startup/Static TG
    const targetUnit =
      fs.existsSync(p25InstanceIniPath) || fs.existsSync(p25LegacyIniPath)
        ? p25Unit
        : 'p25gateway.service';
    try {
      await execFileAsync('systemctl', ['daemon-reload']);
      if (targetUnit !== 'p25gateway.service') {
        try {
          await execFileAsync('systemctl', ['disable', '--now', 'p25gateway.service']);
        } catch {
          // Legacy unit already stopped
        }
      }
      await execFileAsync('systemctl', ['enable', '--now', targetUnit]);
      await execFileAsync('systemctl', ['restart', targetUnit]);
      appendLog(targetUnit, 'INFO', `Reloaded ${targetUnit} for P25 reflector/TG ${cleanTg} (Startup+Static)`);
    } catch (err) {
      appendLog(targetUnit, 'WARN', `Failed to reload ${targetUnit}: ${(err as Error).message}`);
    }

    // Wait briefly for P25Gateway UDP remote command socket, then send explicit TalkGroup<id> command + sync Analog_Bridge txTg
    await new Promise((resolve) => setTimeout(resolve, 1200));
    await sendP25GatewayLinkCommand(bridge, cleanTg);
    await runDvswitchTuneForBridge(bridge, cleanTg, 1);
    return;
  }

  if (bridge.mode === 'NXDN') {
    const nxdnUnit = getNxdnGatewayUnitName(bridge);
    const nxdnFileName = getNxdnGatewayFileName(bridge);
    const instanceDir = getBridgeInstanceDir(bridge);
    const nxdnInstanceIniPath = path.join(instanceDir, nxdnFileName);
    const nxdnLegacyIniPath = `/opt/NXDNGateway/${nxdnFileName}`;
    await ensureModeHostFilesReady('NXDN');
    await ensureNxdnReflectorInHostsFiles(cleanTg, bridge.masterAddress, bridge.masterPort, nxdnUnit);
    if (hostEnv.configWritable) {
      try {
        const nxdnContent = generateNxdnGatewayInstanceIni(state.station, bridge, state.bridges);
        fs.mkdirSync(instanceDir, { recursive: true });
        fs.mkdirSync('/opt/NXDNGateway', { recursive: true });
        fs.writeFileSync(nxdnInstanceIniPath, nxdnContent, 'utf8');
        fs.writeFileSync(nxdnLegacyIniPath, nxdnContent, 'utf8');
        fs.writeFileSync(
          '/etc/systemd/system/nxdngateway@.service',
          generateNxdnGatewayTemplateUnit(resolveNxdnGatewayBinaryPath()),
          'utf8'
        );
        const abContent = generateAnalogBridgeIni(state.station, bridge);
        const dvsContent = generateDvswitchInstanceIni(state.station, bridge);
        fs.writeFileSync(path.join(instanceDir, getAnalogBridgeFileName(bridge)), abContent, 'utf8');
        fs.writeFileSync(`/opt/Analog_Bridge/${getAnalogBridgeFileName(bridge)}`, abContent, 'utf8');
        fs.writeFileSync(path.join(instanceDir, getDvswitchInstanceFileName(bridge)), dvsContent, 'utf8');
        fs.writeFileSync(`/opt/MMDVM_Bridge/${getDvswitchInstanceFileName(bridge)}`, dvsContent, 'utf8');
      } catch (err) {
        appendLog(nxdnUnit, 'WARN', `Failed to update NXDNGateway config for tune: ${(err as Error).message}`);
      }
    }

    const targetUnit =
      fs.existsSync(nxdnInstanceIniPath) || fs.existsSync(nxdnLegacyIniPath)
        ? nxdnUnit
        : 'nxdngateway.service';
    try {
      await execFileAsync('systemctl', ['daemon-reload']);
      if (targetUnit !== 'nxdngateway.service') {
        try {
          await execFileAsync('systemctl', ['disable', '--now', 'nxdngateway.service']);
        } catch {
          // Legacy unit already stopped
        }
      }
      await execFileAsync('systemctl', ['enable', '--now', targetUnit]);
      await execFileAsync('systemctl', ['restart', targetUnit]);
      appendLog(targetUnit, 'INFO', `Reloaded ${targetUnit} for NXDN reflector/TG ${cleanTg} (Startup)`);
    } catch (err) {
      appendLog(targetUnit, 'WARN', `Failed to reload ${targetUnit}: ${(err as Error).message}`);
    }

    await new Promise((resolve) => setTimeout(resolve, 1200));
    await sendNxdnGatewayLinkCommand(bridge, cleanTg);
    await runDvswitchTuneForBridge(bridge, cleanTg, 1);
    return;
  }

  // DMR / D-STAR: sync txTg/DVSwitch_<slug>.ini and send live tune via dvswitch.sh with matched ABInfo
  if (hostEnv.configWritable) {
    try {
      provisionBridgeInstanceFiles(bridge, {
        writePrimaryAnalogIni: false,
        writeSharedConfigs: false,
      });
    } catch {
      // Non-fatal
    }
  }
  if (bridge.mode === 'DMR') {
    await activateDmrTalkgroupWithVerify(bridge, cleanTg, { waitForLogin: false });
  } else {
    await runDvswitchTuneForBridge(bridge, cleanTg, 1);
  }
}

async function deployAllStarConfigurations(restartAsterisk: boolean): Promise<DeployConfigResult> {
  const writtenFiles: string[] = [];
  const restartedServices: string[] = [];
  const warnings: string[] = [];
  const isRootLinux =
    process.platform === 'linux' &&
    typeof process.getuid === 'function' &&
    process.getuid() === 0 &&
    (process.env.DVSWITCH_LIVE_MODE === 'true' || hostEnv.mode === 'live-debian');
  const hasAsteriskDir = isRootLinux && fs.existsSync('/etc/asterisk');
  const targetDir = hasAsteriskDir ? '/etc/asterisk' : DEPLOYED_CONFIG_DIR;

  const aslNodes = getAllStarNodes(state.allstar);
  const perNodeFiles: { nodeNumber: string; fileName: string; content: string }[] = [];
  const seenFileNames = new Set<string>();
  for (let index = 0; index < aslNodes.length; index++) {
    const n = aslNodes[index];
    const cleanNum = n.nodeNumber.replace(/\D/g, '').slice(0, 7);
    if (!cleanNum) {
      warnings.push(`Skipped ASL3 node #${index + 1} because its node number is empty.`);
      continue;
    }
    const fileName = getAslNodeFileName(cleanNum);
    if (seenFileNames.has(fileName)) {
      warnings.push(`Skipped duplicate ASL3 node ${cleanNum} so ${fileName} would not be overwritten.`);
      continue;
    }
    seenFileNames.add(fileName);
    perNodeFiles.push({
      nodeNumber: cleanNum,
      fileName,
      content: generateSingleAslNodeRptConf(state.station, state.allstar, n, state.bridges, index),
    });
  }
  const httpRegContent = generateAslHttpRegistrationsConf(state.allstar);
  const remoteNodesContent = generateAslRemoteNodesConf(state.allstar);
  const echolinkContent = generateEchoLinkConf(state.station, state.allstar);
  const modulesSnippet = generateEchoLinkModulesSnippet(state.allstar);
  const hasSimpleUsbNode = aslNodes.some((n) => isSimpleUsbChannel(n.rxChannel));
  const simpleUsbContent = generateSimpleUsbConf(state.allstar);
  const managedNodeNumbers = perNodeFiles.map((f) => f.nodeNumber);

  const writeFileSafe = (filePath: string, content: string) => {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, content, 'utf8');
    writtenFiles.push(filePath);
  };

  try {
    if (hasAsteriskDir) {
      const rptDir = '/etc/asterisk/rpt.d';
      fs.mkdirSync(rptDir, { recursive: true });

      // Remove legacy combined file and stale per-node dvswitch-asl-*.conf files no longer in config
      const expectedFileNames = new Set(perNodeFiles.map((f) => f.fileName));
      const removedStaleNodeNumbers: string[] = [];
      try {
        for (const existing of fs.readdirSync(rptDir)) {
          const staleMatch = existing.match(/^dvswitch-asl-(\d+)\.conf$/);
          if (
            existing === 'dvswitch-asl-node.conf' ||
            (staleMatch && !expectedFileNames.has(existing))
          ) {
            if (staleMatch) {
              removedStaleNodeNumbers.push(staleMatch[1]);
            }
            fs.unlinkSync(path.join(rptDir, existing));
          }
        }
      } catch {
        // Non-fatal cleanup
      }

      // Write each ASL3 node into its own /etc/asterisk/rpt.d/dvswitch-asl-<node>.conf file
      for (const f of perNodeFiles) {
        writeFileSafe(path.join(rptDir, f.fileName), f.content);
      }

      // Write remote / LAN [nodes](+) entries to /etc/asterisk/rpt.d/nodes.conf
      writeFileSafe(path.join(rptDir, 'nodes.conf'), remoteNodesContent);

      // Keep dvswitch-usrp.conf free of duplicate stanzas for nodes already managed in dvswitch-asl-<node>.conf
      if (state.installer.installLocalAllStarLink || fs.existsSync(path.join(rptDir, 'dvswitch-usrp.conf'))) {
        writeFileSafe(
          path.join(rptDir, 'dvswitch-usrp.conf'),
          generateLocalAslRptConf(state.station, state.bridges, managedNodeNumbers)
        );
      }

      // Remove default [1999] and any managed/deleted node stanzas from /etc/asterisk/rpt.conf + ensure #tryinclude rpt.d/*.conf
      if (fs.existsSync('/etc/asterisk/rpt.conf')) {
        const currentRpt = fs.readFileSync('/etc/asterisk/rpt.conf', 'utf8');
        const backupPath = '/etc/asterisk/rpt.conf.dvswitch.bak';
        if (!fs.existsSync(backupPath)) {
          fs.writeFileSync(backupPath, currentRpt, 'utf8');
        }
        const nodesToStrip = Array.from(
          new Set(['1999', ...perNodeFiles.map((f) => f.nodeNumber), ...removedStaleNodeNumbers])
        );
        const cleanedRpt = removeNodesFromRptConf(currentRpt, nodesToStrip);
        const allLocalNodeNums = Array.from(
          new Set([
            ...perNodeFiles.map((f) => f.nodeNumber),
            ...state.bridges
              .filter((b) => b.enabled && isLocalAslBridge(b))
              .map((b) => b.aslNodeNumber?.trim() || '')
              .filter(Boolean),
          ])
        );
        const nodesToRemoveFromLocalMap = Array.from(
          new Set([
            ...removedStaleNodeNumbers,
            ...(allLocalNodeNums.includes('1999') ? [] : ['1999']),
          ])
        );
        const withLocalNodes = upsertRptConfLocalNodes(
          cleanedRpt,
          allLocalNodeNums,
          nodesToRemoveFromLocalMap,
          state.allstar.iaxPort
        );
        const lookupMethod = sanitizeAslNodeLookupMethod(
          state.allstar.nodeLookupMethod ?? state.installer.aslNodeLookupMethod,
          'dns'
        );
        const updatedRpt = uncommentRptConfPermanentFunctions(
          patchRptConfNodeLookupMethod(withLocalNodes, lookupMethod)
        );
        if (updatedRpt !== currentRpt) {
          writeFileSafe('/etc/asterisk/rpt.conf', updatedRpt);
        }
      }

      const anyHttpReg = aslNodes.some(
        (n) => n.enableHttpRegistration && n.nodePassword.trim()
      );
      if (anyHttpReg) {
        writeFileSafe('/etc/asterisk/rpt_http_registrations.conf', httpRegContent);
      }

      if (fs.existsSync('/etc/asterisk/iax.conf')) {
        const currentIax = fs.readFileSync('/etc/asterisk/iax.conf', 'utf8');
        const patchedIax = patchIaxBindPort(currentIax, state.allstar.iaxPort);
        if (patchedIax !== currentIax) {
          writeFileSafe('/etc/asterisk/iax.conf', patchedIax);
        }
      }

      const managerSecret = sanitizeManagerSecret(state.allstar.managerAdminSecret || '');
      if (managerSecret) {
        if (fs.existsSync('/etc/asterisk/manager.conf')) {
          const currentManager = fs.readFileSync('/etc/asterisk/manager.conf', 'utf8');
          const managerBackup = '/etc/asterisk/manager.conf.dvswitch.bak';
          if (!fs.existsSync(managerBackup)) {
            fs.copyFileSync('/etc/asterisk/manager.conf', managerBackup);
          }
          const patchedManager = patchManagerAdminSecret(currentManager, managerSecret);
          if (patchedManager !== currentManager) {
            writeFileSafe('/etc/asterisk/manager.conf', patchedManager);
          }
        } else {
          fs.writeFileSync('/etc/asterisk/manager.conf', generateManagerConf(managerSecret), {
            encoding: 'utf8',
            mode: 0o640,
          });
          writtenFiles.push('/etc/asterisk/manager.conf');
        }

        // Keep /etc/allmon3/allmon3.ini synchronized if already installed on host
        if (fs.existsSync('/etc/allmon3/allmon3.ini')) {
          try {
            const nextAllmonIni = generateAllmon3Ini(state.allmon3);
            const currentAllmonIni = fs.readFileSync('/etc/allmon3/allmon3.ini', 'utf8');
            if (nextAllmonIni !== currentAllmonIni) {
              writeFileSafe('/etc/allmon3/allmon3.ini', nextAllmonIni);
            }
          } catch {
            // Non-fatal sync
          }
        }
      }

      if (hasSimpleUsbNode) {
        if (fs.existsSync('/etc/asterisk/simpleusb.conf')) {
          const simpleUsbBackup = '/etc/asterisk/simpleusb.conf.dvswitch.bak';
          if (!fs.existsSync(simpleUsbBackup)) {
            fs.copyFileSync('/etc/asterisk/simpleusb.conf', simpleUsbBackup);
          }
        }
        writeFileSafe('/etc/asterisk/simpleusb.conf', simpleUsbContent);
      }

      if (state.allstar.echolink.enabled) {
        writeFileSafe('/etc/asterisk/echolink.conf', echolinkContent);
      }

      if (fs.existsSync('/etc/asterisk/modules.conf')) {
        const currentModules = fs.readFileSync('/etc/asterisk/modules.conf', 'utf8');
        const hasUsbRadioNode = aslNodes.some((n) => n.rxChannel === 'usbradio');
        const patchedModules = patchAsteriskModulesConf(currentModules, {
          echoLink: state.allstar.echolink.enabled,
          dahdi: true,
          usrp: true,
          simpleusb: true,
          usbradio: hasUsbRadioNode,
        });
        if (patchedModules !== currentModules) {
          writeFileSafe('/etc/asterisk/modules.conf', patchedModules);
        }
      }

      // Ensure Asterisk (running as -U asterisk) owns and can read all config files in /etc/asterisk
      try {
        await execFileAsync('chown', ['-R', 'asterisk:asterisk', '/etc/asterisk']);
      } catch {
        // asterisk user/group may not exist yet — non-fatal
      }

      // Open EchoLink & IAX2 ports in UFW if active
      try {
        await execFileAsync('ufw', ['allow', `${state.allstar.iaxPort}/udp`, 'comment', 'AllStarLink 3 IAX2']);
        if (state.allstar.echolink.enabled) {
          await execFileAsync('ufw', ['allow', '5198:5199/udp', 'comment', 'EchoLink RTP/RTCP']);
          await execFileAsync('ufw', ['allow', '5200/tcp', 'comment', 'EchoLink Directory']);
        }
      } catch {
        // UFW may not be installed yet — non-fatal
      }
    } else {
      const expectedFileNames = new Set(perNodeFiles.map((f) => f.fileName));
      try {
        if (fs.existsSync(DEPLOYED_CONFIG_DIR)) {
          for (const existing of fs.readdirSync(DEPLOYED_CONFIG_DIR)) {
            if (
              existing === 'dvswitch-asl-node.conf' ||
              (/^dvswitch-asl-\d+\.conf$/.test(existing) && !expectedFileNames.has(existing))
            ) {
              fs.unlinkSync(path.join(DEPLOYED_CONFIG_DIR, existing));
            }
          }
        }
      } catch {
        // Non-fatal cleanup
      }
      for (const f of perNodeFiles) {
        writeFileSafe(path.join(DEPLOYED_CONFIG_DIR, f.fileName), f.content);
      }
      writeFileSafe(path.join(DEPLOYED_CONFIG_DIR, 'nodes.conf'), remoteNodesContent);
      writeFileSafe(path.join(DEPLOYED_CONFIG_DIR, 'rpt_http_registrations.conf'), httpRegContent);
      writeFileSafe(path.join(DEPLOYED_CONFIG_DIR, 'echolink.conf'), echolinkContent);
      writeFileSafe(path.join(DEPLOYED_CONFIG_DIR, 'modules-echolink.conf'), modulesSnippet);
      const stagedManagerSecret = sanitizeManagerSecret(state.allstar.managerAdminSecret || '');
      if (stagedManagerSecret) {
        writeFileSafe(
          path.join(DEPLOYED_CONFIG_DIR, 'manager.conf'),
          generateManagerConf(stagedManagerSecret)
        );
      }
      if (hasSimpleUsbNode) {
        writeFileSafe(path.join(DEPLOYED_CONFIG_DIR, 'simpleusb.conf'), simpleUsbContent);
      }
    }
  } catch (err) {
    warnings.push(`ASL3/EchoLink config write error: ${(err as Error).message}`);
  }

  if (restartAsterisk) {
    if (hasAsteriskDir) {
      try {
        await execFileAsync('systemctl', ['restart', 'asterisk.service']);
        restartedServices.push('asterisk.service');
      } catch (err) {
        warnings.push(`Failed to restart asterisk.service: ${(err as Error).message}`);
      }
      if (writtenFiles.includes('/etc/allmon3/allmon3.ini')) {
        try {
          const { stdout: allmonState } = await execFileAsync('systemctl', [
            'is-active',
            'allmon3.service',
          ]);
          if (allmonState.trim() === 'active') {
            await execFileAsync('systemctl', ['restart', 'allmon3.service']);
            restartedServices.push('allmon3.service');
          }
        } catch {
          // allmon3.service not active or not installed — non-fatal
        }
      }
    } else {
      const svc = state.services.find((s) => s.unit === 'asterisk.service');
      if (svc) {
        svc.status = 'running';
        svc.uptimeSec = 1;
        restartedServices.push('asterisk.service');
      }
    }
  }

  appendLog(
    'asterisk.service',
    warnings.length > 0 ? 'WARN' : 'INFO',
    `Applied ASL3 node(s) ${managedNodeNumbers.join(', ')} config (EchoLink ${state.allstar.echolink.enabled ? `enabled as ${state.allstar.echolink.callsign}` : 'disabled'}) — ${writtenFiles.length} file(s) written`
  );
  persistState();

  return {
    deployedAt: new Date().toISOString(),
    mode: hasAsteriskDir ? 'live-debian' : 'workbench',
    targetDir,
    writtenFiles,
    restartedServices,
    warnings,
  };
}

async function waitForAsteriskNodesReady(
  nodeNumbers: string[],
  maxWaitMs = 15000
): Promise<boolean> {
  if (hostEnv.mode !== 'live-debian') return false;
  const targets = Array.from(
    new Set(nodeNumbers.map((n) => n.replace(/\D/g, '').trim()).filter(Boolean))
  );
  const deadline = Date.now() + maxWaitMs;
  while (Date.now() < deadline) {
    try {
      if (targets.length === 0) {
        const { stdout } = await execFileAsync('asterisk', ['-rx', 'core show uptime'], {
          timeout: 3000,
        });
        if (/system uptime/i.test(stdout)) return true;
      } else {
        let allReady = true;
        for (const num of targets) {
          const { stdout } = await execFileAsync('asterisk', ['-rx', `rpt stats ${num}`], {
            timeout: 3000,
          });
          if (!stdout.trim() || /not found|no such|invalid|unable to connect/i.test(stdout)) {
            allReady = false;
            break;
          }
        }
        if (allReady) return true;
      }
    } catch {
      // Asterisk socket not listening yet
    }
    await new Promise((resolve) => setTimeout(resolve, 600));
  }
  return false;
}

async function linkAslNodesWithRetry(
  fromNode: string,
  toNode: string,
  retries = 3,
  ilinkCode: 13 | 3 | 2 = 13
): Promise<{ linked: boolean; error?: string }> {
  if (hostEnv.mode !== 'live-debian') return { linked: false };
  const cleanFrom = fromNode.replace(/\D/g, '').trim();
  const cleanTo = toNode.replace(/\D/g, '').trim();
  if (!cleanFrom || !cleanTo || cleanFrom === cleanTo) {
    return { linked: false, error: 'Invalid source/target ASL node numbers' };
  }

  const modeLabel =
    ilinkCode === 13
      ? 'permanent transceive (*813)'
      : ilinkCode === 2
      ? 'monitor (*2)'
      : 'transceive (*3)';

  let lastErr = '';
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      await execFileAsync(
        'asterisk',
        ['-rx', `rpt cmd ${cleanFrom} ilink ${ilinkCode} ${cleanTo}`],
        { timeout: 6000 }
      );
      await new Promise((resolve) => setTimeout(resolve, 1400));

      const { stdout: lstats } = await execFileAsync(
        'asterisk',
        ['-rx', `rpt lstats ${cleanFrom}`],
        { timeout: 5000 }
      ).catch(() => ({ stdout: '' }));

      const { stdout: stats } = await execFileAsync(
        'asterisk',
        ['-rx', `rpt stats ${cleanFrom}`],
        { timeout: 5000 }
      ).catch(() => ({ stdout: '' }));

      const nodePattern = new RegExp(`(?:^|[\\s,T]|\\b)${cleanTo}(?:\\b|[\\s,])`);
      if (nodePattern.test(lstats) || nodePattern.test(stats)) {
        appendLog(
          'asterisk.service',
          'INFO',
          `Verified ASL3 ${modeLabel} link: Node ${cleanFrom} ↔ Node ${cleanTo}`
        );
        return { linked: true };
      }
      lastErr = `Node ${cleanTo} not yet visible in rpt lstats ${cleanFrom} (attempt ${attempt}/${retries})`;
    } catch (err) {
      lastErr = (err as Error).message;
    }
    if (attempt < retries) {
      await new Promise((resolve) => setTimeout(resolve, 1500));
    }
  }

  appendLog(
    'asterisk.service',
    'WARN',
    `Failed to verify ASL3 link ${cleanFrom} → ${cleanTo} after ${retries} attempts: ${lastErr}`
  );
  return { linked: false, error: lastErr };
}

function mergePermanentStartupMacro(
  existingMacro: string | undefined,
  targetNode: string
): string {
  const cleanTarget = targetNode.replace(/\D/g, '').slice(0, 7);
  const cleaned = (existingMacro ?? '')
    .replace(/[\r\n\x00-\x1f\x7f;[\]]/g, '')
    .trim();
  if (!cleanTarget) return cleaned.slice(0, 64);

  const permanentToken = `*813${cleanTarget}`;
  const tokens = cleaned ? cleaned.split(/\s+/).filter(Boolean) : [];
  const targetLinkRe = new RegExp(`^\\*(?:813|73|3|2)${cleanTarget}$`);

  let replaced = false;
  const nextTokens: string[] = [];
  for (const tok of tokens) {
    if (targetLinkRe.test(tok)) {
      if (!replaced) {
        nextTokens.push(permanentToken);
        replaced = true;
      }
    } else {
      nextTokens.push(tok);
    }
  }
  if (!replaced) {
    nextTokens.push(permanentToken);
  }
  return nextTokens.join(' ').slice(0, 64);
}

function removePermanentStartupMacroTarget(
  existingMacro: string | undefined,
  targetNode: string
): string {
  const cleanTarget = targetNode.replace(/\D/g, '').slice(0, 7);
  const cleaned = (existingMacro ?? '')
    .replace(/[\r\n\x00-\x1f\x7f;[\]]/g, '')
    .trim();
  if (!cleanTarget || !cleaned) return cleaned.slice(0, 64);

  const targetLinkRe = new RegExp(`^\\*(?:813|73|3|2)${cleanTarget}$`);
  return cleaned
    .split(/\s+/)
    .filter((tok) => Boolean(tok) && !targetLinkRe.test(tok))
    .join(' ')
    .slice(0, 64);
}

function collectCrossModePermanentLinkPairs(): Array<{
  fromNode: string;
  toNode: string;
  kind: 'spoke-to-hub' | 'hub-to-remote';
}> {
  const pairs: Array<{
    fromNode: string;
    toNode: string;
    kind: 'spoke-to-hub' | 'hub-to-remote';
  }> = [];
  const seen = new Set<string>();
  const addPair = (
    fromRaw: string | undefined,
    toRaw: string | undefined,
    kind: 'spoke-to-hub' | 'hub-to-remote'
  ) => {
    const fromNode = (fromRaw ?? '').replace(/\D/g, '').trim();
    const toNode = (toRaw ?? '').replace(/\D/g, '').trim();
    if (!fromNode || !toNode || fromNode === toNode) return;
    const key = `${fromNode}->${toNode}`;
    if (seen.has(key)) return;
    seen.add(key);
    pairs.push({ fromNode, toNode, kind });
  };

  const enabledXmodeBridges = state.bridges.filter(
    (b) =>
      b.enabled &&
      (b.crossModeGroupId || b.endpointType === 'Cross-Mode Bridge') &&
      b.crossModeLinkType !== 'direct-usrp'
  );

  for (const xb of enabledXmodeBridges) {
    const legNum = (xb.aslNodeNumber ?? '').replace(/\D/g, '').trim();
    const hubNum = (xb.crossModeHubNode ?? '').replace(/\D/g, '').trim();
    const remoteNum = (xb.crossModeRemoteAslNode ?? '').replace(/\D/g, '').trim();
    if (legNum && hubNum && legNum !== hubNum) {
      addPair(legNum, hubNum, 'spoke-to-hub');
    }
    if (hubNum && remoteNum && hubNum !== remoteNum) {
      addPair(hubNum, remoteNum, 'hub-to-remote');
    }
  }

  return pairs;
}

async function isAslNodeAlreadyLinked(fromNode: string, toNode: string): Promise<boolean> {
  if (hostEnv.mode !== 'live-debian') return false;
  const cleanFrom = fromNode.replace(/\D/g, '').trim();
  const cleanTo = toNode.replace(/\D/g, '').trim();
  if (!cleanFrom || !cleanTo) return false;
  try {
    const { stdout: lstats } = await execFileAsync(
      'asterisk',
      ['-rx', `rpt lstats ${cleanFrom}`],
      { timeout: 5000 }
    );
    const nodePattern = new RegExp(`(?:^|[\\s,T]|\\b)${cleanTo}(?:\\b|[\\s,])`);
    return nodePattern.test(lstats);
  } catch {
    return false;
  }
}

async function restoreCrossModePermanentAslLinks(
  triggerLabel: string,
  options?: { waitTimeoutMs?: number; retries?: number }
): Promise<string[]> {
  const warnings: string[] = [];
  if (hostEnv.mode !== 'live-debian') return warnings;

  const pairs = collectCrossModePermanentLinkPairs();
  if (pairs.length === 0) return warnings;

  const localNodesSet = new Set(
    getAllStarNodes(state.allstar)
      .map((n) => n.nodeNumber.replace(/\D/g, '').trim())
      .filter(Boolean)
  );
  const waitTargets = Array.from(
    new Set(
      pairs
        .flatMap((p) => [p.fromNode, localNodesSet.has(p.toNode) ? p.toNode : ''])
        .filter(Boolean)
    )
  );
  await waitForAsteriskNodesReady(waitTargets, options?.waitTimeoutMs ?? 20000);

  const retries = options?.retries ?? 4;
  for (const pair of pairs) {
    const already = await isAslNodeAlreadyLinked(pair.fromNode, pair.toNode);
    if (already) {
      appendLog(
        'asterisk.service',
        'INFO',
        `Cross-mode permanent ASL3 link already active (${triggerLabel}): Node ${pair.fromNode} ↔ Node ${pair.toNode}`
      );
      continue;
    }
    const linkRes = await linkAslNodesWithRetry(pair.fromNode, pair.toNode, retries, 13);
    if (!linkRes.linked && linkRes.error) {
      warnings.push(`XMode permanent ASL link ${pair.fromNode} → ${pair.toNode}: ${linkRes.error}`);
    }
  }
  return warnings;
}

async function reloadAsteriskForLocalAsl(options?: {
  nodeNumber?: string;
  waitNodes?: string[];
  forceRestart?: boolean;
}): Promise<void> {
  if (hostEnv.mode !== 'live-debian' || !fs.existsSync('/etc/asterisk')) return;

  const cleanNode = (options?.nodeNumber ?? '').replace(/\D/g, '').trim();
  const waitList = Array.from(
    new Set([...(options?.waitNodes ?? []), ...(cleanNode ? [cleanNode] : [])].filter(Boolean))
  );
  let needsRestart = Boolean(options?.forceRestart);

  if (!needsRestart) {
    for (const reqMod of ['chan_dahdi', 'chan_usrp', 'chan_simpleusb']) {
      try {
        const { stdout: modOut } = await execFileAsync('asterisk', ['-rx', `module show like ${reqMod}`], {
          timeout: 5000,
        });
        if (!new RegExp(`${reqMod}\\.so\\b`, 'i').test(modOut) || /\b0 modules loaded\b/i.test(modOut)) {
          needsRestart = true;
          break;
        }
      } catch {
        needsRestart = true;
        break;
      }
    }
  }

  if (!needsRestart && cleanNode) {
    try {
      const { stdout: statsOut } = await execFileAsync('asterisk', ['-rx', `rpt stats ${cleanNode}`], {
        timeout: 5000,
      });
      if (!statsOut.trim() || /not found|no such|invalid|unable/i.test(statsOut)) {
        needsRestart = true;
      }
    } catch {
      needsRestart = true;
    }
  }

  if (needsRestart) {
    try {
      await execFileAsync('systemctl', ['restart', 'asterisk.service'], { timeout: 20000 });
      const ready = await waitForAsteriskNodesReady(waitList, 15000);
      appendLog(
        'asterisk.service',
        ready ? 'INFO' : 'WARN',
        `Restarted asterisk.service so ASL3 loads chan_dahdi.so, chan_usrp.so, chan_simpleusb.so and binds updated node${cleanNode ? ` ${cleanNode}` : 's'}${ready ? ' (ready)' : ' (timed out waiting for app_rpt)'}`
      );
      return;
    } catch (err) {
      appendLog(
        'asterisk.service',
        'WARN',
        `Failed to restart asterisk.service: ${(err as Error).message}`
      );
    }
  }

  // ASL3 (Asterisk 20) uses `module reload app_rpt` (legacy `rpt reload` does not exist)
  try {
    await execFileAsync('asterisk', ['-rx', 'module reload app_rpt'], { timeout: 8000 });
    await waitForAsteriskNodesReady(waitList, 8000);
    appendLog('asterisk.service', 'INFO', 'Reloaded ASL3 app_rpt module (module reload app_rpt)');
  } catch (err) {
    appendLog(
      'asterisk.service',
      'WARN',
      `ASL3 app_rpt reload warning: ${(err as Error).message}`
    );
  }
}

function isNonEmptyFile(filePath: string): boolean {
  try {
    return fs.existsSync(filePath) && fs.statSync(filePath).size > 0;
  } catch {
    return false;
  }
}

function detectAnalogReflectorServiceUser(): string | null {
  for (const unitPath of [
    '/etc/systemd/system/analog_reflector.service',
    '/usr/lib/systemd/system/analog_reflector.service',
    '/lib/systemd/system/analog_reflector.service',
  ]) {
    try {
      if (!fs.existsSync(unitPath)) continue;
      const content = fs.readFileSync(unitPath, 'utf8');
      const m = content.match(/^\s*User\s*=\s*([a-zA-Z0-9._-]+)\s*$/m);
      if (m && m[1] && m[1] !== 'root') {
        return m[1];
      }
    } catch {
      // Try next unit path
    }
  }
  return null;
}

async function ensureAnalogReflectorSslCerts(warnings: string[], keyDir?: string): Promise<void> {
  const baseDir = '/opt/Analog_Reflector';
  const rawKeyDir = (keyDir ?? './ssl/').trim() || './ssl/';
  const resolvedSslDir = rawKeyDir.startsWith('/')
    ? path.posix.normalize(rawKeyDir)
    : path.posix.resolve(baseDir, rawKeyDir);
  // Confinement check: only write inside /opt/Analog_Reflector or /etc/ssl/dvswitch
  const sslDir =
    resolvedSslDir === baseDir || resolvedSslDir.startsWith(`${baseDir}/`)
      ? resolvedSslDir
      : '/opt/Analog_Reflector/ssl';

  const crtPath = path.join(sslDir, 'dvswitch.crt');
  const keyPath = path.join(sslDir, 'dvswitch.key');
  const caPath = path.join(sslDir, 'dvswitch-ca.crt');

  try {
    fs.mkdirSync(sslDir, { recursive: true, mode: 0o755 });
  } catch (err) {
    warnings.push(`Unable to create ${sslDir}: ${(err as Error).message}`);
    return;
  }

  // If crt + key already exist and only dvswitch-ca.crt is missing, populate dvswitch-ca.crt
  if (isNonEmptyFile(crtPath) && isNonEmptyFile(keyPath) && !isNonEmptyFile(caPath)) {
    try {
      fs.copyFileSync(crtPath, caPath);
    } catch (err) {
      warnings.push(`Unable to copy ${crtPath} to ${caPath}: ${(err as Error).message}`);
    }
  }

  if (!isNonEmptyFile(crtPath) || !isNonEmptyFile(keyPath) || !isNonEmptyFile(caPath)) {
    const mkcertsPath = path.join(sslDir, 'mkcerts.sh');
    if (fs.existsSync(mkcertsPath)) {
      try {
        await execFileAsync('bash', ['-c', 'yes "" | bash ./mkcerts.sh'], {
          cwd: sslDir,
          timeout: 20_000,
        });
      } catch {
        // Fall back to direct OpenSSL cert generation below if mkcerts.sh failed
      }
    }

    if (!isNonEmptyFile(crtPath) || !isNonEmptyFile(keyPath)) {
      const cn = (os.hostname() || 'dvswitch').replace(/[^a-zA-Z0-9._-]/g, '') || 'dvswitch';
      try {
        await execFileAsync(
          'openssl',
          [
            'req',
            '-x509',
            '-newkey',
            'rsa:2048',
            '-sha256',
            '-days',
            '825',
            '-nodes',
            '-keyout',
            keyPath,
            '-out',
            crtPath,
            '-subj',
            `/CN=${cn}`,
          ],
          { timeout: 20_000 }
        );
      } catch (err) {
        warnings.push(`Failed to generate Analog_Reflector SSL certificates: ${(err as Error).message}`);
      }
    }

    if (isNonEmptyFile(crtPath) && !isNonEmptyFile(caPath)) {
      try {
        fs.copyFileSync(crtPath, caPath);
      } catch (err) {
        warnings.push(`Failed to write ${caPath}: ${(err as Error).message}`);
      }
    }
  }

  // Ensure readable permissions and ownership matching analog_reflector.service User=
  const svcUser = detectAnalogReflectorServiceUser();
  try {
    if (fs.existsSync(crtPath)) fs.chmodSync(crtPath, 0o644);
    if (fs.existsSync(caPath)) fs.chmodSync(caPath, 0o644);
    if (fs.existsSync(keyPath)) fs.chmodSync(keyPath, svcUser ? 0o640 : 0o600);
    if (svcUser) {
      await execFileAsync('chown', ['-R', `${svcUser}:${svcUser}`, sslDir], { timeout: 5000 }).catch(
        () => {}
      );
    }
  } catch {
    // Non-fatal
  }
}

async function readAnalogReflectorDiagnostics(logFileName?: string): Promise<string[]> {
  const lines: string[] = [];
  const logPath =
    logFileName &&
    (path.posix.normalize(logFileName).startsWith('/var/log/') ||
      path.posix.normalize(logFileName).startsWith('/opt/Analog_Reflector/'))
      ? path.posix.normalize(logFileName)
      : '/var/log/dvswitch/Analog_Reflector.log';

  try {
    if (fs.existsSync(logPath)) {
      const raw = fs.readFileSync(logPath, 'utf8');
      const tail = raw
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean)
        .slice(-10);
      for (const line of tail) {
        lines.push(`[Analog_Reflector.log] ${line}`);
      }
    }
  } catch {
    // Non-fatal
  }

  try {
    const { stdout } = await execFileAsync(
      'journalctl',
      ['-u', 'analog_reflector.service', '-n', '12', '--no-pager', '--output=cat'],
      { timeout: 5000 }
    );
    const jLines = stdout
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean)
      .slice(-8);
    for (const line of jLines) {
      lines.push(`[journald] ${line}`);
    }
  } catch {
    // Non-fatal
  }

  return lines;
}

async function deployAnalogReflectorConfiguration(
  restartService: boolean
): Promise<DeployConfigResult> {
  refreshHostEnv();
  syncAnalogBridgeServices();
  const writtenFiles: string[] = [];
  const restartedServices: string[] = [];
  const warnings: string[] = [];
  const isLive =
    process.platform === 'linux' &&
    typeof process.getuid === 'function' &&
    process.getuid() === 0 &&
    (process.env.DVSWITCH_LIVE_MODE === 'true' || hostEnv.mode === 'live-debian') &&
    fs.existsSync('/opt/Analog_Reflector');

  if (
    process.platform === 'linux' &&
    typeof process.getuid === 'function' &&
    process.getuid() === 0 &&
    hostEnv.mode === 'live-debian' &&
    !fs.existsSync('/opt/Analog_Reflector')
  ) {
    warnings.push(
      '/opt/Analog_Reflector was not found on this host. Install Analog_Reflector from System Installer or Backup & Restore -> Check & Install Missing Services first.'
    );
  }

  const targetDir = isLive ? '/opt/Analog_Reflector' : DEPLOYED_CONFIG_DIR;
  const targetFile = path.join(targetDir, 'Analog_Reflector.json');

  // Auto-sync local ASL bridge AMI secret with /etc/asterisk/manager.conf [admin] secret if still placeholder
  let liveManagerSecret = sanitizeManagerSecret(state.allstar.managerAdminSecret || '');
  if (isLive && fs.existsSync('/etc/asterisk/manager.conf')) {
    try {
      const diskSecret = parseManagerAdminSecret(
        fs.readFileSync('/etc/asterisk/manager.conf', 'utf8')
      );
      if (diskSecret) {
        liveManagerSecret = diskSecret;
        state.allstar.managerAdminSecret = diskSecret;
      }
    } catch {
      // Non-fatal fallback
    }
  }
  if (liveManagerSecret && liveManagerSecret !== 'llcgi') {
    state.analogReflector = {
      ...state.analogReflector,
      aslBridges: (state.analogReflector.aslBridges ?? []).map((entry) => {
        const isLocal = entry.address === '127.0.0.1' || entry.address === 'localhost';
        if (isLocal && (!entry.amiSecret || entry.amiSecret === 'llcgi')) {
          return { ...entry, amiSecret: liveManagerSecret };
        }
        return entry;
      }),
    };
  }

  const jsonContent = generateAnalogReflectorJson(state.analogReflector, state.station);

  try {
    fs.mkdirSync(targetDir, { recursive: true });
    if (isLive) {
      try {
        const logDir = path.posix.dirname(
          state.analogReflector.logFileName?.trim() || '/var/log/dvswitch/Analog_Reflector.log'
        );
        if (logDir.startsWith('/var/log/') || logDir === '/var/log/dvswitch') {
          fs.mkdirSync(logDir, { recursive: true, mode: 0o755 });
        }
        fs.mkdirSync('/var/log/dvswitch', { recursive: true, mode: 0o755 });
      } catch {
        // Non-fatal
      }
      await ensureAnalogReflectorSslCerts(warnings, state.analogReflector.keyDir);
    }
    if (isLive && fs.existsSync(targetFile)) {
      const backupFile = `${targetFile}.dvswitch.bak`;
      if (!fs.existsSync(backupFile)) {
        fs.copyFileSync(targetFile, backupFile);
      }
    }
    fs.writeFileSync(targetFile, jsonContent, 'utf8');
    writtenFiles.push(targetFile);

    if (isLive) {
      try {
        if (state.analogReflector.wsPort) {
          await execFileAsync('ufw', [
            'allow',
            `${state.analogReflector.wsPort}/tcp`,
            'comment',
            'Analog_Reflector WebSocket/hUC',
          ]);
        }
        if (state.analogReflector.mobilePort) {
          await execFileAsync('ufw', [
            'allow',
            `${state.analogReflector.mobilePort}/udp`,
            'comment',
            'Analog_Reflector DVSwitch Mobile',
          ]);
        }
      } catch {
        // UFW may not be installed — non-fatal
      }
    }
  } catch (err) {
    warnings.push(`Analog_Reflector.json write error: ${(err as Error).message}`);
  }

  if (restartService) {
    const enableAtBoot = Boolean(state.analogReflector.enableAtBoot);
    if (isLive) {
      if (enableAtBoot) {
        try {
          await execFileAsync('systemctl', ['enable', '--now', 'analog_reflector.service']);
          await execFileAsync('systemctl', ['restart', 'analog_reflector.service']);
          // Analog_Reflector is Type=simple and takes ~1.1s to bootstrap; verify it stayed active
          await new Promise((r) => setTimeout(r, 1800));
          await refreshLiveSystemdStatus();
          const arSvc = state.services.find((s) => s.unit === 'analog_reflector.service');
          if (arSvc && arSvc.status !== 'running') {
            const diagLines = await readAnalogReflectorDiagnostics(state.analogReflector.logFileName);
            for (const line of diagLines.slice(-6)) {
              appendLog('analog_reflector.service', 'ERROR', line);
            }
            const summary =
              diagLines.find((l) => /fatal|error|eaddrinuse|enoent|eacces|failed/i.test(l)) ??
              diagLines[diagLines.length - 1] ??
              'Process exited immediately after startup (check /var/log/dvswitch/Analog_Reflector.log)';
            warnings.push(`analog_reflector.service exited after start: ${summary}`);
          } else {
            restartedServices.push('analog_reflector.service');
          }
        } catch (err) {
          warnings.push(`Failed to start analog_reflector.service: ${(err as Error).message}`);
        }
      } else {
        try {
          await execFileAsync('systemctl', ['disable', '--now', 'analog_reflector.service']);
        } catch {
          // Unit may already be stopped/disabled or not installed
        }
        try {
          await execFileAsync('systemctl', ['reset-failed', 'analog_reflector.service']);
        } catch {
          // Non-fatal
        }
        await refreshLiveSystemdStatus();
      }
    } else {
      const svc = state.services.find((s) => s.unit === 'analog_reflector.service');
      if (svc) {
        if (enableAtBoot) {
          svc.status = 'running';
          svc.uptimeSec = 1;
          restartedServices.push('analog_reflector.service');
        } else {
          svc.status = 'stopped';
          svc.pid = null;
          svc.uptimeSec = 0;
        }
      }
    }
  }

  appendLog(
    'analog_reflector.service',
    warnings.length > 0 ? 'WARN' : 'INFO',
    `Wrote Analog_Reflector.json (boot ${state.analogReflector.enableAtBoot ? 'enabled' : 'disabled'}, wsPort ${state.analogReflector.wsPort}, mobilePort ${state.analogReflector.mobilePort})`
  );
  persistState();

  return {
    deployedAt: new Date().toISOString(),
    mode: isLive ? 'live-debian' : 'workbench',
    targetDir,
    writtenFiles,
    restartedServices,
    warnings,
  };
}

async function deployP25ReflectorConfiguration(applyService: boolean): Promise<DeployConfigResult> {
  const writtenFiles: string[] = [];
  const restartedServices: string[] = [];
  const warnings: string[] = [];
  const isLive = hostEnv.mode === 'live-debian' && hostEnv.configWritable;
  const targetDir = isLive ? '/opt/P25Reflector' : path.join(DEPLOYED_CONFIG_DIR, 'P25Reflector');
  const targetFile = path.join(targetDir, 'P25Reflector.ini');

  try {
    fs.mkdirSync(targetDir, { recursive: true });
    fs.writeFileSync(targetFile, generateP25ReflectorIni(state.p25Reflector), 'utf8');
    writtenFiles.push(targetFile);

    // Sync local host number entry (<localHostNumber> 127.0.0.1 <port>) to private_P25Hosts.txt
    const privateHostsPath = isLive
      ? '/var/lib/mmdvm/private_P25Hosts.txt'
      : path.join(targetDir, 'private_P25Hosts.txt');
    const managedMarker = '# DVSwitch WebGUI Local P25Reflector';
    const hostLine = generatePrivateP25HostsLine(state.p25Reflector);
    try {
      fs.mkdirSync(path.dirname(privateHostsPath), { recursive: true });
      let existingLines: string[] = [];
      if (fs.existsSync(privateHostsPath)) {
        existingLines = fs.readFileSync(privateHostsPath, 'utf8').split(/\r?\n/);
      }
      const filtered: string[] = [];
      for (let i = 0; i < existingLines.length; i += 1) {
        if (existingLines[i].trim() === managedMarker) {
          // Skip marker and the immediately following managed host line
          if (i + 1 < existingLines.length && /\b127\.0\.0\.1\b/.test(existingLines[i + 1])) {
            i += 1;
          }
          continue;
        }
        filtered.push(existingLines[i]);
      }
      while (filtered.length > 0 && filtered[filtered.length - 1].trim() === '') {
        filtered.pop();
      }
      filtered.push(managedMarker);
      filtered.push(hostLine);
      fs.writeFileSync(privateHostsPath, `${filtered.join('\n')}\n`, 'utf8');
      writtenFiles.push(privateHostsPath);
    } catch (hostErr) {
      warnings.push(`private_P25Hosts.txt write error: ${(hostErr as Error).message}`);
    }

    if (isLive && state.p25Reflector.port) {
      try {
        await execFileAsync('ufw', [
          'allow',
          `${state.p25Reflector.port}/udp`,
          'comment',
          'P25Reflector',
        ]);
      } catch {
        // UFW may not be installed
      }
    }
  } catch (err) {
    warnings.push(`P25Reflector.ini write error: ${(err as Error).message}`);
  }

  if (applyService) {
    if (isLive) {
      if (state.p25Reflector.enableAtBoot) {
        try {
          await execFileAsync('systemctl', ['enable', '--now', 'p25reflector.service']);
          await execFileAsync('systemctl', ['restart', 'p25reflector.service']);
          restartedServices.push('p25reflector.service');
          await refreshLiveSystemdStatus();
        } catch (err) {
          warnings.push(`Failed to start p25reflector.service: ${(err as Error).message}`);
        }
      } else {
        try {
          await execFileAsync('systemctl', ['disable', '--now', 'p25reflector.service']);
        } catch {
          // Ignore if not installed
        }
        try {
          await execFileAsync('systemctl', ['reset-failed', 'p25reflector.service']);
        } catch {
          // Ignore
        }
        await refreshLiveSystemdStatus();
      }
    } else {
      const svc = state.services.find((s) => s.unit === 'p25reflector.service');
      if (svc) {
        svc.status = state.p25Reflector.enableAtBoot ? 'running' : 'stopped';
        svc.uptimeSec = state.p25Reflector.enableAtBoot ? 1 : 0;
        if (state.p25Reflector.enableAtBoot) restartedServices.push('p25reflector.service');
      }
    }
  }

  appendLog(
    'p25reflector.service',
    warnings.length > 0 ? 'WARN' : 'INFO',
    `Wrote P25Reflector.ini (UDP ${state.p25Reflector.port}, boot ${state.p25Reflector.enableAtBoot ? 'enabled' : 'disabled'})`
  );
  persistState();

  return {
    deployedAt: new Date().toISOString(),
    mode: isLive ? 'live-debian' : 'workbench',
    targetDir,
    writtenFiles,
    restartedServices,
    warnings,
  };
}

async function deployYsfReflectorConfiguration(applyService: boolean): Promise<DeployConfigResult> {
  const writtenFiles: string[] = [];
  const restartedServices: string[] = [];
  const warnings: string[] = [];
  const isLive = hostEnv.mode === 'live-debian' && hostEnv.configWritable;
  const targetDir = isLive ? '/etc/YSFReflector' : path.join(DEPLOYED_CONFIG_DIR, 'YSFReflector');
  const targetFile = path.join(targetDir, 'YSFReflector.ini');

  try {
    fs.mkdirSync(targetDir, { recursive: true });
    fs.writeFileSync(targetFile, generateYsfReflectorIni(state.ysfReflector), 'utf8');
    writtenFiles.push(targetFile);

    if (isLive) {
      const safeLogDir =
        state.ysfReflector.filePath &&
        path.posix.normalize(state.ysfReflector.filePath).startsWith('/var/log/')
          ? path.posix.normalize(state.ysfReflector.filePath)
          : '/var/log/YSFReflector';
      fs.mkdirSync(safeLogDir, { recursive: true });

      const safeBlockFile =
        state.ysfReflector.blockListFile &&
        path.posix.normalize(state.ysfReflector.blockListFile).startsWith('/etc/YSFReflector/')
          ? path.posix.normalize(state.ysfReflector.blockListFile)
          : '/etc/YSFReflector/deny.db';
      if (!fs.existsSync(safeBlockFile)) {
        fs.mkdirSync(path.dirname(safeBlockFile), { recursive: true });
        fs.writeFileSync(safeBlockFile, '', 'utf8');
      }
      if (state.ysfReflector.port) {
        try {
          await execFileAsync('ufw', [
            'allow',
            `${state.ysfReflector.port}/udp`,
            'comment',
            'YSFReflector',
          ]);
        } catch {
          // UFW may not be installed
        }
      }
    }
  } catch (err) {
    warnings.push(`YSFReflector.ini write error: ${(err as Error).message}`);
  }

  if (applyService) {
    if (isLive) {
      if (state.ysfReflector.enableAtBoot) {
        try {
          await execFileAsync('systemctl', ['enable', '--now', 'ysfreflector.service']);
          await execFileAsync('systemctl', ['restart', 'ysfreflector.service']);
          restartedServices.push('ysfreflector.service');
          await refreshLiveSystemdStatus();
        } catch (err) {
          warnings.push(`Failed to start ysfreflector.service: ${(err as Error).message}`);
        }
      } else {
        try {
          await execFileAsync('systemctl', ['disable', '--now', 'ysfreflector.service']);
        } catch {
          // Ignore if not installed
        }
        try {
          await execFileAsync('systemctl', ['reset-failed', 'ysfreflector.service']);
        } catch {
          // Ignore
        }
        await refreshLiveSystemdStatus();
      }
    } else {
      const svc = state.services.find((s) => s.unit === 'ysfreflector.service');
      if (svc) {
        svc.status = state.ysfReflector.enableAtBoot ? 'running' : 'stopped';
        svc.uptimeSec = state.ysfReflector.enableAtBoot ? 1 : 0;
        if (state.ysfReflector.enableAtBoot) restartedServices.push('ysfreflector.service');
      }
    }
  }

  appendLog(
    'ysfreflector.service',
    warnings.length > 0 ? 'WARN' : 'INFO',
    `Wrote YSFReflector.ini (${state.ysfReflector.name}, UDP ${state.ysfReflector.port}, boot ${state.ysfReflector.enableAtBoot ? 'enabled' : 'disabled'})`
  );
  persistState();

  return {
    deployedAt: new Date().toISOString(),
    mode: isLive ? 'live-debian' : 'workbench',
    targetDir,
    writtenFiles,
    restartedServices,
    warnings,
  };
}

async function deployAllmon3Configuration(applyService: boolean): Promise<DeployConfigResult> {
  const writtenFiles: string[] = [];
  const restartedServices: string[] = [];
  const warnings: string[] = [];
  const isLive = hostEnv.mode === 'live-debian' && hostEnv.configWritable;
  const targetDir = isLive ? '/etc/allmon3' : path.join(DEPLOYED_CONFIG_DIR, 'allmon3');
  const allmonIniPath = path.join(targetDir, 'allmon3.ini');
  const webIniPath = path.join(targetDir, 'web.ini');
  const menuIniPath = path.join(targetDir, 'menu.ini');

  try {
    fs.mkdirSync(targetDir, { recursive: true });
    fs.writeFileSync(allmonIniPath, generateAllmon3Ini(state.allmon3), { encoding: 'utf8', mode: 0o640 });
    writtenFiles.push(allmonIniPath);
    fs.writeFileSync(webIniPath, generateAllmon3WebIni(state.allmon3), { encoding: 'utf8', mode: 0o644 });
    writtenFiles.push(webIniPath);
    if (state.allmon3.menuEnabled !== false) {
      fs.writeFileSync(menuIniPath, generateAllmon3MenuIni(state.allmon3), {
        encoding: 'utf8',
        mode: 0o644,
      });
      writtenFiles.push(menuIniPath);
    }

    if (isLive && state.allmon3.webPort) {
      try {
        await execFileAsync('ufw', [
          'allow',
          `${state.allmon3.webPort}/tcp`,
          'comment',
          'Allmon3 Web Dashboard',
        ]);
      } catch {
        // UFW may not be installed
      }
    }
  } catch (err) {
    warnings.push(`Allmon3 config write error: ${(err as Error).message}`);
  }

  if (applyService) {
    if (isLive) {
      if (state.allmon3.enableAtBoot) {
        try {
          await execFileAsync('systemctl', ['enable', '--now', 'allmon3.service']);
          await execFileAsync('systemctl', ['restart', 'allmon3.service']);
          restartedServices.push('allmon3.service');
          await refreshLiveSystemdStatus();
        } catch (err) {
          warnings.push(`Failed to start allmon3.service: ${(err as Error).message}`);
        }
      } else {
        try {
          await execFileAsync('systemctl', ['disable', '--now', 'allmon3.service']);
        } catch {
          // Ignore if not installed
        }
        try {
          await execFileAsync('systemctl', ['reset-failed', 'allmon3.service']);
        } catch {
          // Ignore
        }
        await refreshLiveSystemdStatus();
      }
    } else {
      const svc = state.services.find((s) => s.unit === 'allmon3.service');
      if (svc) {
        svc.status = state.allmon3.enableAtBoot ? 'running' : 'stopped';
        svc.uptimeSec = state.allmon3.enableAtBoot ? 1 : 0;
        if (state.allmon3.enableAtBoot) restartedServices.push('allmon3.service');
      }
    }
  }

  appendLog(
    'allmon3.service',
    warnings.length > 0 ? 'WARN' : 'INFO',
    `Wrote allmon3.ini & web.ini (${state.allmon3.nodes.length} node(s), boot ${state.allmon3.enableAtBoot ? 'enabled' : 'disabled'})`
  );
  persistState();

  return {
    deployedAt: new Date().toISOString(),
    mode: isLive ? 'live-debian' : 'workbench',
    targetDir,
    writtenFiles,
    restartedServices,
    warnings,
  };
}

async function deployAllConfigurations(restartServices: boolean): Promise<DeployConfigResult> {
  refreshHostEnv();
  const writtenFiles: string[] = [];
  const restartedServices: string[] = [];
  const warnings: string[] = [];
  const isLive = hostEnv.mode === 'live-debian' && hostEnv.configWritable;
  const targetDir = isLive ? '/opt' : DEPLOYED_CONFIG_DIR;

  const enabledBridges = state.bridges.filter((b) => b.enabled);
  const primaryBridge = enabledBridges[0] ?? state.bridges[0];
  const mmdvmContent = generateMmdvmBridgeIni(state.station, state.bridges, state.webPyuc);
  const dvswitchContent = generateDvswitchIni(state.bridges, state.station);
  const templateUnitContent = generateAnalogBridgeTemplateUnit();
  const md380Cmd = resolveMd380EmuCommand();
  const md380TemplateUnitContent = generateMd380EmuTemplateUnit(
    md380Cmd.binaryPath,
    md380Cmd.qemuWrapper
  );
  const mmdvmTemplateUnitContent = generateMmdvmBridgeTemplateUnit();
  const stfuTemplateUnitContent = generateStfuTemplateUnit(
    resolveStfuBinaryPath() ?? '/opt/STFU/STFU'
  );
  const ysfTemplateUnitContent = generateYsfGatewayTemplateUnit();
  const p25TemplateUnitContent = generateP25GatewayTemplateUnit(resolveP25GatewayBinaryPath());
  const nxdnTemplateUnitContent = generateNxdnGatewayTemplateUnit(resolveNxdnGatewayBinaryPath());
  const managedAslNodeNumbers = getAllStarNodes(state.allstar).map((n) => n.nodeNumber);
  const localAslContent = generateLocalAslRptConf(
    state.station,
    state.bridges,
    managedAslNodeNumbers
  );
  const includeLocalAsl = Boolean(state.installer.installLocalAllStarLink);

  const writeFileSafe = (filePath: string, content: string) => {
    try {
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
      fs.writeFileSync(filePath, content, 'utf8');
      writtenFiles.push(filePath);
    } catch (err) {
      warnings.push(`Could not write ${filePath}: ${(err as Error).message}`);
    }
  };

  if (isLive) {
    writeFileSafe('/opt/MMDVM_Bridge/MMDVM_Bridge.ini', mmdvmContent);
    writeFileSafe('/opt/MMDVM_Bridge/DVSwitch.ini', dvswitchContent);
    writeSystemdUnitIfChanged('analog_bridge@.service', templateUnitContent, writtenFiles, warnings);
    writeSystemdUnitIfChanged('mmdvm_bridge@.service', mmdvmTemplateUnitContent, writtenFiles, warnings);
    if (state.bridges.some((b) => b.mode === 'STFU')) {
      writeSystemdUnitIfChanged('stfu@.service', stfuTemplateUnitContent, writtenFiles, warnings);
    }
    if (state.bridges.some((b) => bridgeUsesMd380Emu(b))) {
      writeSystemdUnitIfChanged('md380-emu@.service', md380TemplateUnitContent, writtenFiles, warnings);
    }
    if (state.bridges.some((b) => b.mode === 'YSF')) {
      writeSystemdUnitIfChanged('ysfgateway@.service', ysfTemplateUnitContent, writtenFiles, warnings);
    }
    if (state.bridges.some((b) => b.mode === 'P25')) {
      writeSystemdUnitIfChanged('p25gateway@.service', p25TemplateUnitContent, writtenFiles, warnings);
    }
    if (state.bridges.some((b) => b.mode === 'NXDN')) {
      writeSystemdUnitIfChanged('nxdngateway@.service', nxdnTemplateUnitContent, writtenFiles, warnings);
    }
    if (primaryBridge) {
      writeFileSafe(
        '/opt/Analog_Bridge/Analog_Bridge.ini',
        generateAnalogBridgeIni(state.station, primaryBridge)
      );
    }
    for (const bridge of state.bridges) {
      const prov = provisionBridgeInstanceFiles(bridge, {
        writePrimaryAnalogIni: false,
        writeSharedConfigs: false,
      });
      for (const f of prov.writtenFiles) {
        if (!writtenFiles.includes(f)) writtenFiles.push(f);
      }
      warnings.push(...prov.warnings);
    }
    const enabledYsfForIni = enabledBridges.find((b) => b.mode === 'YSF');
    if (enabledYsfForIni && fs.existsSync('/opt/YSFGateway/YSFGateway.ini')) {
      try {
        const { base, suffix } = getYsfCallsignParts(state.station, enabledYsfForIni);
        const currentYsfIni = fs.readFileSync('/opt/YSFGateway/YSFGateway.ini', 'utf8');
        const patchedYsfIni = patchYsfGatewayIniCallsign(currentYsfIni, base, suffix);
        if (patchedYsfIni !== currentYsfIni) {
          writeFileSafe('/opt/YSFGateway/YSFGateway.ini', patchedYsfIni);
        }
      } catch (ysfErr) {
        warnings.push(`YSFGateway.ini callsign update warning: ${(ysfErr as Error).message}`);
      }
    }
    if (includeLocalAsl || fs.existsSync('/etc/asterisk/rpt.d')) {
      try {
        const rptDir = '/etc/asterisk/rpt.d';
        fs.mkdirSync(rptDir, { recursive: true });
        const aslNodes = getAllStarNodes(state.allstar);
        const perNodeFiles = aslNodes.map((n, index) => {
          const nodeNum = n.nodeNumber.trim() || String(1999 + index);
          return {
            nodeNumber: nodeNum,
            fileName: getAslNodeFileName(nodeNum),
            content: generateSingleAslNodeRptConf(
              state.station,
              state.allstar,
              n,
              state.bridges,
              index
            ),
          };
        });
        const expectedNodeFiles = new Set(perNodeFiles.map((f) => f.fileName));
        const removedStaleNodeNumbers: string[] = [];
        try {
          for (const existing of fs.readdirSync(rptDir)) {
            const staleMatch = existing.match(/^dvswitch-asl-(\d+)\.conf$/);
            if (
              existing === 'dvswitch-asl-node.conf' ||
              (staleMatch && !expectedNodeFiles.has(existing))
            ) {
              if (staleMatch) {
                removedStaleNodeNumbers.push(staleMatch[1]);
              }
              fs.unlinkSync(path.join(rptDir, existing));
            }
          }
        } catch {
          // Non-fatal cleanup
        }
        for (const f of perNodeFiles) {
          writeFileSafe(path.join(rptDir, f.fileName), f.content);
        }

        writeFileSafe(path.join(rptDir, 'nodes.conf'), generateAslRemoteNodesConf(state.allstar));
        writeFileSafe(path.join(rptDir, 'dvswitch-usrp.conf'), localAslContent);

        if (fs.existsSync('/etc/asterisk/rpt.conf')) {
          const currentRpt = fs.readFileSync('/etc/asterisk/rpt.conf', 'utf8');
          const backupPath = '/etc/asterisk/rpt.conf.dvswitch.bak';
          if (!fs.existsSync(backupPath)) {
            fs.writeFileSync(backupPath, currentRpt, 'utf8');
          }
          const localNodesToStrip = Array.from(
            new Set([
              '1999',
              ...perNodeFiles.map((f) => f.nodeNumber),
              ...removedStaleNodeNumbers,
              ...enabledBridges
                .filter((b) => isLocalAslBridge(b))
                .map((b) => b.aslNodeNumber?.trim() || '')
                .filter(Boolean),
            ])
          );
          const cleanedRpt = removeNodesFromRptConf(currentRpt, localNodesToStrip);
          const allLocalNodeNums = Array.from(
            new Set([
              ...perNodeFiles.map((f) => f.nodeNumber),
              ...enabledBridges
                .filter((b) => isLocalAslBridge(b))
                .map((b) => b.aslNodeNumber?.trim() || '')
                .filter(Boolean),
            ])
          );
          const nodesToRemoveFromLocalMap = Array.from(
            new Set([
              ...removedStaleNodeNumbers,
              ...(allLocalNodeNums.includes('1999') ? [] : ['1999']),
            ])
          );
          const withLocalNodes = upsertRptConfLocalNodes(
            cleanedRpt,
            allLocalNodeNums,
            nodesToRemoveFromLocalMap,
            state.allstar.iaxPort
          );
          const lookupMethod = sanitizeAslNodeLookupMethod(
            state.allstar.nodeLookupMethod ?? state.installer.aslNodeLookupMethod,
            'dns'
          );
          const updatedRpt = uncommentRptConfPermanentFunctions(
            patchRptConfNodeLookupMethod(withLocalNodes, lookupMethod)
          );
          if (updatedRpt !== currentRpt) {
            writeFileSafe('/etc/asterisk/rpt.conf', updatedRpt);
          }
        }

        if (fs.existsSync('/etc/asterisk/modules.conf')) {
          const currentModules = fs.readFileSync('/etc/asterisk/modules.conf', 'utf8');
          const hasUsbRadioNode = aslNodes.some((n) => n.rxChannel === 'usbradio');
          const patchedModules = patchAsteriskModulesConf(currentModules, {
            echoLink: state.allstar.echolink.enabled,
            dahdi: true,
            usrp: true,
            simpleusb: true,
            usbradio: hasUsbRadioNode,
          });
          if (patchedModules !== currentModules) {
            writeFileSafe('/etc/asterisk/modules.conf', patchedModules);
          }
        }
        try {
          await execFileAsync('chown', ['-R', 'asterisk:asterisk', '/etc/asterisk']);
        } catch {
          // Non-fatal if asterisk user does not exist
        }
      } catch (aslErr) {
        warnings.push(`Local ASL3 config write warning: ${(aslErr as Error).message}`);
      }
    }
  } else {
    writeFileSafe(path.join(DEPLOYED_CONFIG_DIR, 'MMDVM_Bridge.ini'), mmdvmContent);
    writeFileSafe(path.join(DEPLOYED_CONFIG_DIR, 'DVSwitch.ini'), dvswitchContent);
    writeFileSafe(
      path.join(DEPLOYED_CONFIG_DIR, 'YSFGateway.ini'),
      generateYsfGatewayIni(state.station, state.bridges)
    );
    writeFileSafe(
      path.join(DEPLOYED_CONFIG_DIR, 'P25Gateway.ini'),
      generateP25GatewayIni(state.station, state.bridges)
    );
    writeFileSafe(
      path.join(DEPLOYED_CONFIG_DIR, 'NXDNGateway.ini'),
      generateNxdnGatewayIni(state.station, state.bridges)
    );
    writeFileSafe(path.join(DEPLOYED_CONFIG_DIR, 'analog_bridge@.service'), templateUnitContent);
    writeFileSafe(path.join(DEPLOYED_CONFIG_DIR, 'md380-emu@.service'), md380TemplateUnitContent);
    writeFileSafe(path.join(DEPLOYED_CONFIG_DIR, 'mmdvm_bridge@.service'), mmdvmTemplateUnitContent);
    writeFileSafe(path.join(DEPLOYED_CONFIG_DIR, 'stfu@.service'), stfuTemplateUnitContent);
    writeFileSafe(path.join(DEPLOYED_CONFIG_DIR, 'ysfgateway@.service'), ysfTemplateUnitContent);
    writeFileSafe(path.join(DEPLOYED_CONFIG_DIR, 'p25gateway@.service'), p25TemplateUnitContent);
    writeFileSafe(path.join(DEPLOYED_CONFIG_DIR, 'nxdngateway@.service'), nxdnTemplateUnitContent);
    writeFileSafe(
      path.join(DEPLOYED_CONFIG_DIR, 'rpt-all-nodes.conf'),
      generateAllRemoteAslRptConf(state.station, state.bridges)
    );
    if (includeLocalAsl) {
      writeFileSafe(path.join(DEPLOYED_CONFIG_DIR, 'dvswitch-usrp.conf'), localAslContent);
    }
    for (const bridge of state.bridges) {
      const abFile = getAnalogBridgeFileName(bridge);
      const mmdvmFile = getMmdvmBridgeFileName(bridge);
      const dvsFile = getDvswitchInstanceFileName(bridge);
      writeFileSafe(
        path.join(DEPLOYED_CONFIG_DIR, abFile),
        generateAnalogBridgeIni(state.station, bridge)
      );
      if (bridgeUsesMd380Emu(bridge)) {
        writeFileSafe(
          path.join(DEPLOYED_CONFIG_DIR, getMd380EmuEnvFileName(bridge)),
          generateMd380EmuEnvFile(bridge)
        );
      }
      writeFileSafe(
        path.join(DEPLOYED_CONFIG_DIR, mmdvmFile),
        generateMmdvmBridgeInstanceIni(state.station, bridge, state.bridges)
      );
      writeFileSafe(
        path.join(DEPLOYED_CONFIG_DIR, dvsFile),
        generateDvswitchInstanceIni(state.station, bridge)
      );
      if (bridge.mode === 'YSF') {
        const ysfFile = getYsfGatewayFileName(bridge);
        writeFileSafe(
          path.join(DEPLOYED_CONFIG_DIR, ysfFile),
          generateYsfGatewayInstanceIni(state.station, bridge, state.bridges)
        );
      }
      if (bridge.mode === 'P25') {
        const p25File = getP25GatewayFileName(bridge);
        writeFileSafe(
          path.join(DEPLOYED_CONFIG_DIR, p25File),
          generateP25GatewayInstanceIni(state.station, bridge, state.bridges)
        );
      }
      if (bridge.mode === 'NXDN') {
        const nxdnFile = getNxdnGatewayFileName(bridge);
        writeFileSafe(
          path.join(DEPLOYED_CONFIG_DIR, nxdnFile),
          generateNxdnGatewayInstanceIni(state.station, bridge, state.bridges)
        );
      }
    }
  }

  syncAnalogBridgeServices();

  if (restartServices) {
    const enabledMd380Bridges = enabledBridges.filter((b) => bridgeUsesMd380Emu(b));
    const enabledMmdvmBridges = enabledBridges.filter((b) => b.mode !== 'STFU');
    const enabledStfuBridges = enabledBridges.filter((b) => b.mode === 'STFU');
    const enabledYsfBridges = enabledBridges.filter((b) => b.mode === 'YSF');
    const enabledP25Bridges = enabledBridges.filter((b) => b.mode === 'P25');
    const enabledNxdnBridges = enabledBridges.filter((b) => b.mode === 'NXDN');
    const unitsToRestart = [
      ...enabledMd380Bridges.map((b) => getMd380EmuUnitName(b)),
      ...(enabledMmdvmBridges.length > 0
        ? enabledMmdvmBridges.map((b) => getMmdvmBridgeUnitName(b))
        : enabledBridges.length === 0
        ? ['mmdvm_bridge.service']
        : []),
      ...enabledStfuBridges.map((b) => getStfuUnitName(b)),
      ...enabledBridges.map((b) => getAnalogBridgeUnitName(b)),
      ...enabledYsfBridges.map((b) => getYsfGatewayUnitName(b)),
      ...enabledP25Bridges.map((b) => getP25GatewayUnitName(b)),
      ...enabledNxdnBridges.map((b) => getNxdnGatewayUnitName(b)),
      ...(includeLocalAsl || (isLive && fs.existsSync('/etc/asterisk/rpt.d'))
        ? ['asterisk.service']
        : []),
    ];

    // Always stop and disable all disabled Analog_Bridge instances
    await stopAllDisabledInstances();

    // Ensure P25 bridges never have a stray md380-emu@<slug>.service running
    if (isLive) {
      for (const p25Bridge of state.bridges.filter((b) => b.mode === 'P25')) {
        await stopAndRemoveBridgeArtifacts(getBridgeInstanceSlug(p25Bridge), { md380Only: true });
      }
    }

    if (isLive) {
      if (enabledStfuBridges.length > 0) {
        await ensureStfuBinaryAvailable(getStfuUnitName(enabledStfuBridges[0]));
      }
      try {
        await execFileAsync('systemctl', ['daemon-reload']);
      } catch (err) {
        warnings.push(`systemctl daemon-reload warning: ${(err as Error).message}`);
      }
      if (enabledMd380Bridges.length > 0) {
        // Stop legacy single-instance md380-emu.service so per-instance md380-emu@<slug>.service owns its UDP port
        try {
          await execFileAsync('systemctl', ['disable', '--now', 'md380-emu.service']);
        } catch {
          // Already stopped/disabled
        }
      }
      if (enabledStfuBridges.length > 0) {
        // Stop legacy single-instance stfu.service so per-instance stfu@<slug>.service owns its TLV ports
        try {
          await execFileAsync('systemctl', ['disable', '--now', 'stfu.service']);
        } catch {
          // Already stopped/disabled
        }
      }
      if (enabledBridges.length > 0) {
        // Stop legacy single-instance mmdvm_bridge.service / analog_bridge.service so they do not conflict on UDP ports
        try {
          await execFileAsync('systemctl', ['disable', '--now', 'mmdvm_bridge.service']);
        } catch {
          // Already stopped/disabled
        }
        try {
          await execFileAsync('systemctl', ['disable', '--now', 'analog_bridge.service']);
        } catch {
          // Already stopped/disabled
        }
      }
      if (enabledYsfBridges.length > 0) {
        // Stop legacy single-instance ysfgateway.service so per-instance ysfgateway@<slug>.service owns UDP 42000/4200
        try {
          await execFileAsync('systemctl', ['disable', '--now', 'ysfgateway.service']);
        } catch {
          // Already stopped/disabled
        }
      }
      if (enabledP25Bridges.length > 0) {
        await ensureModeHostFilesReady('P25');
        for (const p25b of enabledP25Bridges) {
          await ensureP25ReflectorInHostsFiles(
            getP25StartupTalkgroup(p25b),
            p25b.masterAddress,
            p25b.masterPort,
            getP25GatewayUnitName(p25b)
          );
        }
        // Stop legacy single-instance p25gateway.service so per-instance p25gateway@<slug>.service owns UDP 42010/42020/32010
        try {
          await execFileAsync('systemctl', ['disable', '--now', 'p25gateway.service']);
        } catch {
          // Already stopped/disabled
        }
      }
      if (enabledNxdnBridges.length > 0) {
        await ensureModeHostFilesReady('NXDN');
        for (const nxdnb of enabledNxdnBridges) {
          await ensureNxdnReflectorInHostsFiles(
            getNxdnStartupTalkgroup(nxdnb),
            nxdnb.masterAddress,
            nxdnb.masterPort,
            getNxdnGatewayUnitName(nxdnb)
          );
        }
        // Stop legacy single-instance nxdngateway.service so per-instance nxdngateway@<slug>.service owns its non-colliding UDP ports
        try {
          await execFileAsync('systemctl', ['disable', '--now', 'nxdngateway.service']);
        } catch {
          // Already stopped/disabled
        }
      }
      if (enabledYsfBridges.length > 0) {
        await ensureModeHostFilesReady('YSF');
      }
      if (enabledBridges.some((b) => b.mode === 'DMR')) {
        await ensureModeHostFilesReady('DMR');
      }
      const restartStartedAt = Date.now();
      for (const unit of unitsToRestart) {
        try {
          if (unit === 'asterisk.service') {
            // Restart asterisk.service so app_rpt registers newly added/removed nodes and loads chan_usrp.so
            await execFileAsync('systemctl', ['restart', 'asterisk.service']);
            restartedServices.push(unit);
          } else {
            await execFileAsync('systemctl', ['reset-failed', unit]).catch(() => undefined);
            await execFileAsync('systemctl', ['enable', unit]);
            await execFileAsync('systemctl', ['restart', unit]);
            restartedServices.push(unit);
          }
        } catch (err) {
          warnings.push(`Failed to reload ${unit}: ${(err as Error).message}`);
        }
      }

      // Verify and permanently link enabled Cross-Mode (asl-hub) spoke -> hub & hub -> remote ASL nodes once Asterisk finishes booting
      const xmodeLinkWarnings = await restoreCrossModePermanentAslLinks('config deploy', {
        waitTimeoutMs: 15000,
        retries: 3,
      });
      if (xmodeLinkWarnings.length > 0) {
        warnings.push(...xmodeLinkWarnings);
      }

      // Auto-link enabled YSF, DMR, and P25 bridges after services start
      for (const enabledBridge of enabledBridges) {
        scheduleBridgeAutoTune(enabledBridge, restartStartedAt);
      }
      await refreshLiveSystemdStatus();
    } else {
      for (const unit of unitsToRestart) {
        const svc = state.services.find((s) => s.unit === unit);
        if (svc) {
          svc.status = 'running';
          svc.pid = 2200 + Math.floor(Math.random() * 700);
          svc.uptimeSec = 1;
          restartedServices.push(unit);
        }
      }
    }
  }

  refreshUsrpScopeTapIfActive();

  appendLog(
    'mmdvm_bridge.service',
    warnings.length > 0 ? 'WARN' : 'INFO',
    `Deployed ${writtenFiles.length} config file(s) without reinstalling (${restartedServices.length} service(s) reloaded)`
  );
  persistState();

  return {
    deployedAt: new Date().toISOString(),
    mode: isLive ? 'live-debian' : 'workbench',
    targetDir,
    writtenFiles,
    restartedServices,
    warnings,
  };
}

// ============================================================================
// Live Audio Stream Telemetry Engine (10Hz Server-Sent Events)
// ============================================================================
interface BridgeRuntimeStream {
  state: AudioStreamTelemetry['state'];
  activeCallsign: string | null;
  activeDmrId: string | null;
  activeOperator: string | null;
  startedAt: number | null;
  endsAt: number | null;
  rxPeakDb: number;
  txPeakDb: number;
  phase: number;
  baseEnergy: number;
}

const SAMPLE_STATIONS = [
  { callsign: 'K2NVO', dmrId: '3136402', operator: 'David M.' },
  { callsign: 'N7TKR', dmrId: '3153118', operator: 'Sarah K.' },
  { callsign: 'W4JLP', dmrId: '3112089', operator: 'Gregory H.' },
  { callsign: 'VE3RHG', dmrId: '3023914', operator: 'Martin P.' },
  { callsign: 'KC9VDA', dmrId: '3118733', operator: 'Elena R.' },
  { callsign: 'W9BXT', dmrId: '3117845', operator: 'Chris L.' },
];

const runtimeStreams = new Map<string, BridgeRuntimeStream>();

function ensureRuntimeStream(bridgeId: string): BridgeRuntimeStream {
  let rt = runtimeStreams.get(bridgeId);
  if (!rt) {
    rt = {
      state: 'idle',
      activeCallsign: null,
      activeDmrId: null,
      activeOperator: null,
      startedAt: null,
      endsAt: null,
      rxPeakDb: -54,
      txPeakDb: -54,
      phase: Math.random() * Math.PI * 2,
      baseEnergy: 0.02,
    };
    runtimeStreams.set(bridgeId, rt);
  }
  return rt;
}

// Seed an immediate realistic RX transmission on the primary bridge so the operator sees live audio telemetry immediately
function startQsoOnBridge(
  bridge: BridgeConfig,
  direction: 'rx' | 'tx',
  durationMs: number,
  overrideStation?: { callsign: string; dmrId: string; operator: string }
) {
  const rt = ensureRuntimeStream(bridge.id);
  const pick =
    overrideStation ??
    SAMPLE_STATIONS[Math.floor(Math.random() * SAMPLE_STATIONS.length)];
  const now = Date.now();
  const txIdentity = resolveStationTxIdentity(state.station, bridge);
  rt.state = direction === 'tx' ? 'tx' : bridge.endpointType === 'Cross-Mode Bridge' ? 'transcoding' : 'rx';
  rt.activeCallsign = direction === 'tx' ? txIdentity.callsign : pick.callsign;
  rt.activeDmrId = direction === 'tx' ? txIdentity.idStr : pick.dmrId;
  rt.activeOperator = direction === 'tx' ? 'Local Station TX' : pick.operator;
  rt.startedAt = now;
  rt.endsAt = now + durationMs;
  rt.baseEnergy = 0.65;

  appendLog(
    direction === 'tx' ? 'analog_bridge.service' : 'mmdvm_bridge.service',
    'INFO',
    `${bridge.mode} ${direction.toUpperCase()} stream started: ${rt.activeCallsign} (${rt.activeDmrId}) on ${bridge.talkgroupLabel} (${bridge.talkgroup})`
  );
}

if (hostEnv.mode !== 'live-debian' && state.bridges[0]?.enabled) {
  startQsoOnBridge(state.bridges[0], 'rx', 12_000, SAMPLE_STATIONS[0]);
}

interface LiveTapTelemetry {
  rxLevelDb: number;
  txLevelDb: number;
  direction: 'rx' | 'tx';
  waveform: number[];
  updatedAt: number;
}

const liveTapTelemetry = new Map<string, LiveTapTelemetry>();

// Shared Linux cBPF snippet for AF_PACKET + SOCK_DGRAM: accept only IPv4 UDP (proto 17) or IPv6 UDP (next-header 17)
const PYTHON_ATTACH_UDP_BPF = `
try:
    import ctypes
    class _SockFilter(ctypes.Structure):
        _fields_ = [("code", ctypes.c_uint16), ("jt", ctypes.c_uint8), ("jf", ctypes.c_uint8), ("k", ctypes.c_uint32)]
    class _SockFprog(ctypes.Structure):
        _fields_ = [("len", ctypes.c_uint16), ("filter", ctypes.POINTER(_SockFilter))]
    _bpf_insns = [
        (0x30, 0, 0, 0),
        (0x74, 0, 0, 4),
        (0x15, 0, 2, 4),
        (0x30, 0, 0, 9),
        (0x15, 3, 4, 17),
        (0x15, 0, 3, 6),
        (0x30, 0, 0, 6),
        (0x15, 0, 1, 17),
        (0x06, 0, 0, 65535),
        (0x06, 0, 0, 0),
    ]
    _arr = (_SockFilter * len(_bpf_insns))(*(_SockFilter(*i) for i in _bpf_insns))
    _prog = _SockFprog(len(_bpf_insns), _arr)
    sock.setsockopt(socket.SOL_SOCKET, 26, bytes(_prog))
except Exception:
    pass
`;

// Passive Linux AF_PACKET USRP voice tap (SOCK_DGRAM ETH_P_ALL + kernel UDP BPF filter: zero port conflicts & minimal CPU)
const USRP_AUDIO_TAP_PYTHON = `
import socket, struct, sys

ports = {int(p) for p in sys.argv[1:] if p.isdigit()}
if not ports:
    sys.stderr.write("No valid USRP UDP ports supplied\\n")
    sys.stderr.flush()
    sys.exit(2)

# Build G.711 u-law -> 16-bit signed PCM lookup table for USRP_TYPE_VOICE_ULAW (type 6)
ULAW_TABLE = []
for _b in range(256):
    _u = (~_b) & 0xFF
    _sign = _u & 0x80
    _exp = (_u >> 4) & 0x07
    _mant = _u & 0x0F
    _sample = ((_mant << 3) + 0x84) << _exp
    _sample -= 0x84
    ULAW_TABLE.append(-_sample if _sign else _sample)

sock = socket.socket(socket.AF_PACKET, socket.SOCK_DGRAM, socket.htons(0x0003))
try:
    sock.setsockopt(socket.SOL_SOCKET, socket.SO_RCVBUF, 4 * 1024 * 1024)
except OSError:
    pass
${PYTHON_ATTACH_UDP_BPF}
sys.stderr.write("READY\\n")
sys.stderr.flush()

out = sys.stdout.buffer
logged_first = False
seen = []
seen_set = set()

while True:
    pkt, addr = sock.recvfrom(65535)
    if len(pkt) < 28:
        continue
    # On Linux loopback (lo), every packet appears twice (PACKET_OUTGOING=4 and PACKET_HOST=0); skip outgoing copy on lo
    if addr and len(addr) >= 3 and addr[0] == 'lo' and addr[2] == 4:
        continue

    ver = pkt[0] >> 4
    if ver == 4:
        ihl = (pkt[0] & 0x0F) * 4
        if ihl < 20 or len(pkt) < ihl + 8:
            continue
        if pkt[9] != 17:
            continue
        udp_off = ihl
    elif ver == 6:
        if len(pkt) < 48 or pkt[6] != 17:
            continue
        udp_off = 40
    else:
        continue

    src_port, dst_port, udp_len = struct.unpack('!HHH', pkt[udp_off:udp_off + 6])
    if dst_port not in ports and src_port not in ports:
        continue
    payload_off = udp_off + 8
    payload_end = len(pkt) if udp_len == 0 else min(len(pkt), udp_off + udp_len)
    payload_len = payload_end - payload_off
    if payload_len < 34:
        continue
    if pkt[payload_off:payload_off + 4] != b'USRP':
        continue

    seq = struct.unpack('!I', pkt[payload_off + 4:payload_off + 8])[0]
    ptype_be = struct.unpack('!I', pkt[payload_off + 20:payload_off + 24])[0]
    ptype_le = struct.unpack('<I', pkt[payload_off + 20:payload_off + 24])[0]

    if ptype_be == 0 or ptype_le == 0:
        pcm_len = min(320, ((payload_len - 32) // 2) * 2)
        if pcm_len < 2:
            continue
        pcm = pkt[payload_off + 32:payload_off + 32 + pcm_len]
    elif ptype_be == 6 or ptype_le == 6:
        if payload_len < 192:
            continue
        ulaw_bytes = pkt[payload_off + 32:payload_off + 192]
        pcm = struct.pack('<160h', *(ULAW_TABLE[b] for b in ulaw_bytes))
    else:
        continue

    key = (seq, pcm[:12])
    if key in seen_set:
        continue
    seen.append(key)
    seen_set.add(key)
    if len(seen) > 32:
        seen_set.discard(seen.pop(0))

    if not logged_first:
        logged_first = True
        iface = addr[0] if addr else 'unknown'
        sys.stderr.write(f"FIRST_PKT iface={iface} {src_port}->{dst_port} ptype={ptype_le if ptype_le in (0, 6) else ptype_be} pcm={len(pcm)}\\n")
        sys.stderr.flush()

    try:
        out.write(pcm)
        out.flush()
    except BrokenPipeError:
        break
`;

// Passive background USRP scope telemetry tap: computes RMS dB + 48-point waveform per UDP port (~12Hz) while SSE clients are connected
const USRP_SCOPE_TELEMETRY_PYTHON = `
import json, math, socket, struct, sys, time

ports = {int(p) for p in sys.argv[1:] if p.isdigit()}
if not ports:
    sys.exit(0)

ULAW_TABLE = []
for _b in range(256):
    _u = (~_b) & 0xFF
    _sign = _u & 0x80
    _exp = (_u >> 4) & 0x07
    _mant = _u & 0x0F
    _sample = ((_mant << 3) + 0x84) << _exp
    _sample -= 0x84
    ULAW_TABLE.append(-_sample if _sign else _sample)

sock = socket.socket(socket.AF_PACKET, socket.SOCK_DGRAM, socket.htons(0x0003))
try:
    sock.setsockopt(socket.SOL_SOCKET, socket.SO_RCVBUF, 2 * 1024 * 1024)
except OSError:
    pass
${PYTHON_ATTACH_UDP_BPF}
sys.stderr.write("READY\\n")
sys.stderr.flush()

last_emit = {}
logged_first = False
while True:
    pkt, addr = sock.recvfrom(65535)
    if len(pkt) < 62:
        continue
    if addr and len(addr) >= 3 and addr[0] == 'lo' and addr[2] == 4:
        continue

    ver = pkt[0] >> 4
    if ver == 4:
        ihl = (pkt[0] & 0x0F) * 4
        if ihl < 20 or len(pkt) < ihl + 40 or pkt[9] != 17:
            continue
        udp_off = ihl
    elif ver == 6:
        if len(pkt) < 80 or pkt[6] != 17:
            continue
        udp_off = 40
    else:
        continue

    src_port, dst_port, udp_len = struct.unpack('!HHH', pkt[udp_off:udp_off + 6])
    if dst_port not in ports and src_port not in ports:
        continue
    payload_off = udp_off + 8
    payload_end = len(pkt) if udp_len == 0 else min(len(pkt), udp_off + udp_len)
    payload_len = payload_end - payload_off
    if payload_len < 34 or pkt[payload_off:payload_off + 4] != b'USRP':
        continue

    now = time.monotonic()
    key_port = dst_port if dst_port in ports else src_port
    if now - last_emit.get(key_port, 0.0) < 0.075:
        continue

    ptype_be = struct.unpack('!I', pkt[payload_off + 20:payload_off + 24])[0]
    ptype_le = struct.unpack('<I', pkt[payload_off + 20:payload_off + 24])[0]
    if ptype_be == 0 or ptype_le == 0:
        n_samples = min(160, (payload_len - 32) // 2)
        if n_samples < 8:
            continue
        samples = struct.unpack_from(f'<{n_samples}h', pkt, payload_off + 32)
    elif ptype_be == 6 or ptype_le == 6:
        if payload_len < 192:
            continue
        samples = [ULAW_TABLE[b] for b in pkt[payload_off + 32:payload_off + 192]]
        n_samples = len(samples)
    else:
        continue

    sum_sq = 0.0
    for s in samples:
        nf = s / 32768.0
        sum_sq += nf * nf
    rms = math.sqrt(sum_sq / n_samples)
    db = max(-60.0, min(0.0, 20.0 * math.log10(rms))) if rms > 1e-5 else -60.0
    step = n_samples / 48.0
    wf = [round(samples[min(n_samples - 1, int(i * step))] / 32768.0, 3) for i in range(48)]
    last_emit[key_port] = now
    if not logged_first:
        logged_first = True
        iface = addr[0] if addr else 'unknown'
        sys.stderr.write(f"FIRST_PKT iface={iface} {src_port}->{dst_port}\\n")
        sys.stderr.flush()
    try:
        sys.stdout.write(json.dumps({"p": dst_port, "sp": src_port, "db": round(db, 1), "w": wf}, separators=(',', ':')) + "\\n")
        sys.stdout.flush()
    except BrokenPipeError:
        break
`;

let activeSseClientCount = 0;
let publicDashboardActiveUntil = 0;
let usrpScopeTapProc: ChildProcess | null = null;
let usrpScopeTapPortsKey = '';
let usrpScopeTapStopTimer: ReturnType<typeof setTimeout> | null = null;
let usrpScopeTapRetryTimer: ReturnType<typeof setTimeout> | null = null;
let usrpScopeTapBackoffUntil = 0;

interface CachedBridgePortEntry {
  bridgeId: string;
  rxPorts: Set<number>;
  txPorts: Set<number>;
}

interface CachedAslNodePortEntry {
  targetKey: string;
  nodeNumber: string;
  rxPort: number;
  txPort: number;
}

interface UsrpPortMapCache {
  updatedAt: number;
  allPorts: number[];
  bridges: CachedBridgePortEntry[];
  arRxPorts: Set<number>;
  arTxPorts: Set<number>;
  webPyucRxPort: number;
  webPyucTxPort: number;
  aslNodes: CachedAslNodePortEntry[];
}

let usrpPortMapCache: UsrpPortMapCache | null = null;

function invalidateUsrpPortMapCache() {
  usrpPortMapCache = null;
}

function getUsrpPortMapCache(forceRefresh = false): UsrpPortMapCache {
  const now = Date.now();
  if (!forceRefresh && usrpPortMapCache && now - usrpPortMapCache.updatedAt < 5_000) {
    return usrpPortMapCache;
  }

  const allPorts = new Set<number>();
  const addValidPort = (target: Set<number>, val: unknown) => {
    const n = Number(val);
    if (Number.isInteger(n) && n >= 1024 && n <= 65535) {
      target.add(n);
      allPorts.add(n);
    }
  };

  const bridges: CachedBridgePortEntry[] = [];
  for (const b of state.bridges) {
    const rxPorts = new Set<number>();
    const txPorts = new Set<number>();
    addValidPort(rxPorts, b.usrpRxPort);
    addValidPort(txPorts, b.usrpTxPort);
    if (hostEnv.mode === 'live-debian') {
      const diskPorts = readLiveAnalogBridgeUsrpPorts(b);
      // readLiveAnalogBridgeUsrpPorts returns [txPort, rxPort] when both exist
      for (const lp of diskPorts) {
        if (lp !== b.usrpRxPort && lp !== b.usrpTxPort) {
          addValidPort(txPorts, lp);
          addValidPort(rxPorts, lp);
        }
      }
    }
    bridges.push({ bridgeId: b.id, rxPorts, txPorts });
  }

  const arRxPorts = new Set<number>();
  const arTxPorts = new Set<number>();
  const ar = state.analogReflector;
  if (ar) {
    addValidPort(arRxPorts, ar.usrpRxPort);
    addValidPort(arTxPorts, ar.usrpTxPort);
    for (const ab of ar.abBridges ?? []) {
      addValidPort(arRxPorts, ab.rxPort);
      addValidPort(arTxPorts, ab.txPort);
    }
    for (const asl of ar.aslBridges ?? []) {
      addValidPort(arRxPorts, asl.rxPort);
      addValidPort(arTxPorts, asl.txPort);
    }
  }

  const pyucCfg = sanitizeWebPyucConfig(state.webPyuc);
  const webPyucTxPort = pyucCfg.usrpTxPort || WEB_PYUC_USRP_TX_PORT;
  const webPyucRxPort = pyucCfg.usrpRxPort || WEB_PYUC_USRP_RX_PORT;
  if (Number.isInteger(webPyucTxPort) && webPyucTxPort >= 1024 && webPyucTxPort <= 65535) {
    allPorts.add(webPyucTxPort);
  }
  if (Number.isInteger(webPyucRxPort) && webPyucRxPort >= 1024 && webPyucRxPort <= 65535) {
    allPorts.add(webPyucRxPort);
  }

  const aslNodes: CachedAslNodePortEntry[] = [];
  for (const node of getAllStarNodes(state.allstar)) {
    const cleanNum = (node.nodeNumber ?? '').replace(/\D/g, '').trim();
    if (node.rxChannel === 'usrp' && cleanNum) {
      const rxPort = Number(node.usrpRxPort || 0);
      const txPort = Number(node.usrpTxPort || 0);
      if (Number.isInteger(rxPort) && rxPort >= 1024 && rxPort <= 65535) allPorts.add(rxPort);
      if (Number.isInteger(txPort) && txPort >= 1024 && txPort <= 65535) allPorts.add(txPort);
      aslNodes.push({
        targetKey: `local-asl-usrp-${cleanNum}`,
        nodeNumber: cleanNum,
        rxPort,
        txPort,
      });
    }
  }

  usrpPortMapCache = {
    updatedAt: now,
    allPorts: Array.from(allPorts).sort((a, b) => a - b),
    bridges,
    arRxPorts,
    arTxPorts,
    webPyucRxPort,
    webPyucTxPort,
    aslNodes,
  };
  return usrpPortMapCache;
}

function isUsrpScopeDemandActive(): boolean {
  return activeSseClientCount > 0 || publicDashboardActiveUntil > Date.now();
}

function collectAllMonitoredUsrpPorts(): number[] {
  return getUsrpPortMapCache(true).allPorts;
}

function applyScopePacketTelemetry(
  dstPort: number,
  srcPort: number,
  levelDb: number,
  waveform: number[]
) {
  const now = Date.now();
  const portMap = getUsrpPortMapCache();
  const updateTarget = (key: string, direction: 'rx' | 'tx') => {
    const prev = liveTapTelemetry.get(key);
    const prevFresh = Boolean(prev && now - prev.updatedAt < 650);
    liveTapTelemetry.set(key, {
      rxLevelDb: direction === 'rx' ? levelDb : prevFresh && prev ? prev.rxLevelDb : -60,
      txLevelDb: direction === 'tx' ? levelDb : prevFresh && prev ? prev.txLevelDb : -60,
      direction,
      waveform,
      updatedAt: now,
    });
  };

  for (const b of portMap.bridges) {
    if (b.rxPorts.has(dstPort) && !b.txPorts.has(dstPort)) {
      updateTarget(b.bridgeId, 'tx');
    } else if (b.txPorts.has(dstPort) || b.txPorts.has(srcPort)) {
      updateTarget(b.bridgeId, 'rx');
    } else if (b.rxPorts.has(srcPort)) {
      updateTarget(b.bridgeId, 'tx');
    }
  }

  if (portMap.arRxPorts.size > 0 || portMap.arTxPorts.size > 0) {
    if (portMap.arRxPorts.has(dstPort)) {
      updateTarget('analog-reflector', 'rx');
    } else if (portMap.arTxPorts.has(dstPort)) {
      updateTarget('analog-reflector', 'tx');
    } else if (portMap.arRxPorts.has(srcPort)) {
      updateTarget('analog-reflector', 'tx');
    } else if (portMap.arTxPorts.has(srcPort)) {
      updateTarget('analog-reflector', 'rx');
    }
  }

  // Dedicated standalone Web pyUC telemetry mapping (isolated from cross-mode bridges)
  if (portMap.webPyucTxPort > 0 && (dstPort === portMap.webPyucTxPort || srcPort === portMap.webPyucTxPort)) {
    updateTarget('web-pyuc', 'rx');
  } else if (portMap.webPyucRxPort > 0 && (dstPort === portMap.webPyucRxPort || srcPort === portMap.webPyucRxPort)) {
    updateTarget('web-pyuc', 'tx');
  }

  for (const node of portMap.aslNodes) {
    if (node.txPort > 0 && (dstPort === node.txPort || srcPort === node.txPort)) {
      updateTarget(node.targetKey, 'rx');
    } else if (node.rxPort > 0 && (dstPort === node.rxPort || srcPort === node.rxPort)) {
      updateTarget(node.targetKey, 'tx');
    }
  }
}

function stopUsrpScopeTapNow() {
  if (usrpScopeTapStopTimer) {
    clearTimeout(usrpScopeTapStopTimer);
    usrpScopeTapStopTimer = null;
  }
  if (usrpScopeTapRetryTimer) {
    clearTimeout(usrpScopeTapRetryTimer);
    usrpScopeTapRetryTimer = null;
  }
  if (usrpScopeTapProc && !usrpScopeTapProc.killed) {
    try {
      usrpScopeTapProc.kill('SIGTERM');
    } catch {
      // Ignore
    }
  }
  usrpScopeTapProc = null;
  usrpScopeTapPortsKey = '';
}

function scheduleUsrpScopeTapRetry(delayMs: number) {
  if (usrpScopeTapRetryTimer) {
    clearTimeout(usrpScopeTapRetryTimer);
    usrpScopeTapRetryTimer = null;
  }
  if (!isUsrpScopeDemandActive()) return;
  usrpScopeTapRetryTimer = setTimeout(() => {
    usrpScopeTapRetryTimer = null;
    if (isUsrpScopeDemandActive()) {
      ensureUsrpScopeTapRunning();
    }
  }, delayMs);
}

function ensureUsrpScopeTapRunning() {
  if (usrpScopeTapStopTimer) {
    clearTimeout(usrpScopeTapStopTimer);
    usrpScopeTapStopTimer = null;
  }
  if (!isUsrpScopeDemandActive()) return;
  if (process.platform !== 'linux' || typeof process.getuid !== 'function' || process.getuid() !== 0) {
    return;
  }
  const now = Date.now();
  if (now < usrpScopeTapBackoffUntil) {
    scheduleUsrpScopeTapRetry(Math.max(1000, usrpScopeTapBackoffUntil - now + 200));
    return;
  }

  const ports = collectAllMonitoredUsrpPorts();
  if (ports.length === 0) {
    stopUsrpScopeTapNow();
    return;
  }
  const key = ports.join(',');
  if (usrpScopeTapProc && !usrpScopeTapProc.killed && usrpScopeTapPortsKey === key) {
    return;
  }

  stopUsrpScopeTapNow();
  usrpScopeTapPortsKey = key;

  try {
    const proc = spawn('python3', ['-u', '-c', USRP_SCOPE_TELEMETRY_PYTHON, ...ports.map(String)], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    usrpScopeTapProc = proc;
    let lineBuf = '';
    let stderrBuf = '';

    proc.stdout?.on('data', (chunk: Buffer) => {
      lineBuf += chunk.toString('utf8');
      let nlIdx = lineBuf.indexOf('\n');
      while (nlIdx >= 0) {
        const raw = lineBuf.slice(0, nlIdx).trim();
        lineBuf = lineBuf.slice(nlIdx + 1);
        if (raw) {
          try {
            const parsed = JSON.parse(raw) as {
              p?: number;
              sp?: number;
              db?: number;
              w?: number[];
            };
            if (
              typeof parsed.p === 'number' &&
              typeof parsed.sp === 'number' &&
              typeof parsed.db === 'number' &&
              Array.isArray(parsed.w) &&
              parsed.w.length === 48
            ) {
              applyScopePacketTelemetry(parsed.p, parsed.sp, parsed.db, parsed.w);
            }
          } catch {
            // Ignore malformed JSON telemetry line
          }
        }
        nlIdx = lineBuf.indexOf('\n');
      }
      if (lineBuf.length > 16384) {
        lineBuf = '';
      }
    });

    // Always drain stderr so the child process pipe can never block and diagnostics are captured
    proc.stderr?.on('data', (chunk: Buffer) => {
      const text = chunk.toString('utf8');
      for (const rawLine of text.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line || line === 'READY') continue;
        if (line.startsWith('FIRST_PKT ')) continue;
        stderrBuf = `${stderrBuf}${line}\n`.slice(-512);
      }
    });

    proc.on('error', (err) => {
      if (usrpScopeTapProc === proc) {
        usrpScopeTapProc = null;
        usrpScopeTapPortsKey = '';
      }
      appendLog('dvswitch-webgui.service', 'WARN', `USRP scope tap spawn error: ${err.message}`);
      usrpScopeTapBackoffUntil = Date.now() + 15_000;
      scheduleUsrpScopeTapRetry(15_200);
    });

    proc.on('close', (code) => {
      const wasCurrent = usrpScopeTapProc === proc;
      if (wasCurrent) {
        usrpScopeTapProc = null;
        usrpScopeTapPortsKey = '';
      }
      if (wasCurrent && code && code !== 0 && stderrBuf.trim()) {
        appendLog(
          'dvswitch-webgui.service',
          'WARN',
          `USRP scope tap exited (${code}): ${stderrBuf.trim().slice(0, 200)}`
        );
      }
      if (wasCurrent && isUsrpScopeDemandActive()) {
        usrpScopeTapBackoffUntil = Date.now() + 5_000;
        scheduleUsrpScopeTapRetry(5_200);
      }
    });
  } catch (err) {
    usrpScopeTapProc = null;
    usrpScopeTapPortsKey = '';
    appendLog(
      'dvswitch-webgui.service',
      'WARN',
      `USRP scope tap exception: ${(err as Error).message}`
    );
    usrpScopeTapBackoffUntil = Date.now() + 15_000;
    scheduleUsrpScopeTapRetry(15_200);
  }
}

function refreshUsrpScopeTapIfActive() {
  invalidateUsrpPortMapCache();
  if (isUsrpScopeDemandActive()) {
    ensureUsrpScopeTapRunning();
  }
}

function stopUsrpScopeTapIfIdle() {
  if (isUsrpScopeDemandActive()) return;
  if (usrpScopeTapStopTimer) clearTimeout(usrpScopeTapStopTimer);
  usrpScopeTapStopTimer = setTimeout(() => {
    if (!isUsrpScopeDemandActive()) {
      stopUsrpScopeTapNow();
    }
  }, 3000);
}

function updateLiveTapTelemetryFromPcm(
  bridgeId: string,
  pcm: Buffer,
  direction: 'rx' | 'tx' = 'rx'
) {
  const sampleCount = Math.floor(pcm.length / 2);
  if (sampleCount === 0) return;

  let sumSq = 0;
  for (let i = 0; i < sampleCount; i++) {
    const sample = pcm.readInt16LE(i * 2) / 32768;
    sumSq += sample * sample;
  }
  const rms = Math.sqrt(sumSq / sampleCount);
  const levelDb = rms > 1e-5 ? Math.max(-60, Math.min(0, 20 * Math.log10(rms))) : -60;

  const waveform: number[] = [];
  for (let i = 0; i < 48; i++) {
    const idx = Math.min(sampleCount - 1, Math.floor((i * sampleCount) / 48));
    waveform.push(Number((pcm.readInt16LE(idx * 2) / 32768).toFixed(3)));
  }

  const now = Date.now();
  const prev = liveTapTelemetry.get(bridgeId);
  const prevFresh = Boolean(prev && now - prev.updatedAt < 650);
  const roundedDb = Number(levelDb.toFixed(1));
  liveTapTelemetry.set(bridgeId, {
    rxLevelDb: direction === 'rx' ? roundedDb : prevFresh && prev ? prev.rxLevelDb : -60,
    txLevelDb: direction === 'tx' ? roundedDb : prevFresh && prev ? prev.txLevelDb : -60,
    direction,
    waveform,
    updatedAt: now,
  });
}

function codecLabelForBridge(bridge: BridgeConfig): string {
  if (bridge.mode === 'DMR') return 'AMBE+2 (2450+1150 FEC) ↔ PCM 8kHz 16-bit';
  if (bridge.mode === 'STFU') return 'AMBE+2 (BrandMeister ODMRTP) ↔ PCM 8kHz 16-bit';
  if (bridge.mode === 'YSF') return 'AMBE+2 YSFN (2450 bps) ↔ PCM 8kHz 16-bit';
  if (bridge.mode === 'P25') return 'IMBE (4400+2800 FEC) ↔ PCM 8kHz 16-bit';
  if (bridge.mode === 'DSTAR') return 'AMBE 2020 (3600 bps) ↔ PCM 8kHz 16-bit';
  return 'AMBE+2 NXDN (2400 bps) ↔ PCM 8kHz 16-bit';
}

function buildTelemetrySnapshot(): AudioStreamTelemetry[] {
  const now = Date.now();
  const defaultMmdvmRunning = state.services.find((s) => s.unit === 'mmdvm_bridge.service')?.status === 'running';
  const defaultVocoderRunning = state.services.find((s) => s.unit === 'md380-emu.service')?.status === 'running';

  const bridgeStreams: AudioStreamTelemetry[] = state.bridges.map((bridge) => {
    const rt = ensureRuntimeStream(bridge.id);
    const transportInstanceUnit =
      bridge.mode === 'STFU' ? getStfuUnitName(bridge) : getMmdvmBridgeUnitName(bridge);
    const mmdvmSvc =
      state.services.find((s) => s.unit === transportInstanceUnit) ??
      (bridge.mode === 'STFU'
        ? state.services.find((s) => s.unit === 'stfu.service')
        : state.services.find((s) => s.unit === 'mmdvm_bridge.service'));
    const mmdvmRunning = mmdvmSvc ? mmdvmSvc.status === 'running' : defaultMmdvmRunning;

    const instanceUnit = getAnalogBridgeUnitName(bridge);
    const analogSvc =
      state.services.find((s) => s.unit === instanceUnit) ??
      state.services.find((s) => s.unit === 'analog_bridge.service');
    const analogRunning = analogSvc ? analogSvc.status === 'running' : true;

    const md380InstanceUnit = getMd380EmuUnitName(bridge);
    const md380Svc =
      state.services.find((s) => s.unit === md380InstanceUnit) ??
      state.services.find((s) => s.unit === 'md380-emu.service');
    const vocoderRunning = md380Svc ? md380Svc.status === 'running' : defaultVocoderRunning;

    const bridgeOperational =
      bridge.enabled &&
      mmdvmRunning &&
      analogRunning &&
      (!bridgeUsesMd380Emu(bridge) || vocoderRunning);

    if (!bridgeOperational) {
      rt.state = 'idle';
      rt.activeCallsign = null;
      rt.activeDmrId = null;
      rt.activeOperator = null;
      rt.startedAt = null;
      rt.endsAt = null;
    } else {
      // End active stream when timer expires and log to Last Heard
      if (rt.endsAt && now >= rt.endsAt) {
        const dur = rt.startedAt ? Number(((now - rt.startedAt) / 1000).toFixed(1)) : 6.0;
        if (rt.activeCallsign && rt.activeDmrId) {
          state.heard.unshift({
            id: `qso-${now}-${Math.random().toString(36).slice(2, 5)}`,
            timestamp: new Date(now).toISOString(),
            bridgeId: bridge.id,
            bridgeName: bridge.name,
            mode: bridge.mode,
            callsign: rt.activeCallsign,
            dmrId: rt.activeDmrId,
            operator: rt.activeOperator ?? 'Operator',
            talkgroup:
              bridge.mode === 'DMR' || bridge.mode === 'STFU' || bridge.mode === 'P25'
                ? `TG ${bridge.talkgroup}`
                : bridge.talkgroupLabel,
            durationSec: dur,
            lossPct: Number((Math.random() * 0.3).toFixed(1)),
            berPct: Number((0.1 + Math.random() * 0.5).toFixed(1)),
          });
          if (state.heard.length > 40) state.heard.length = 40;

          appendLog(
            'mmdvm_bridge.service',
            'INFO',
            `${bridge.mode} end of voice transmission from ${rt.activeCallsign} (${rt.activeDmrId}) on ${bridge.talkgroup}, ${dur}s`
          );
        }
        rt.state = 'idle';
        rt.activeCallsign = null;
        rt.activeDmrId = null;
        rt.activeOperator = null;
        rt.startedAt = null;
        rt.endsAt = null;
      }

      // Periodically trigger realistic ham radio QSO traffic on idle enabled bridges in workbench mode only
      if (hostEnv.mode !== 'live-debian' && rt.state === 'idle' && Math.random() < 0.008) {
        startQsoOnBridge(bridge, 'rx', 7000 + Math.floor(Math.random() * 11000));
      }
    }

    const liveTap = liveTapTelemetry.get(bridge.id);
    const hasFreshLiveTap = Boolean(liveTap && now - liveTap.updatedAt < 850);
    const activePtt = activeUsrpTxSessions.get(bridge.id);
    const isLocalPttKeyed = Boolean(activePtt && activePtt.keyed);
    const liveLogActive = bridge.enabled ? liveLogActiveStreams.get(bridge.id) : undefined;

    rt.phase += 0.42;
    const effectiveState = isLocalPttKeyed
      ? 'tx'
      : hasFreshLiveTap && liveTap
      ? liveTap.direction
      : liveLogActive
      ? liveLogActive.direction
      : rt.state;
    const isActive = effectiveState !== 'idle';
    const isTx = effectiveState === 'tx';

    const syllabicEnvelope = isActive
      ? Math.max(
          0.12,
          0.55 +
            0.28 * Math.sin(rt.phase * 0.9) +
            0.18 * Math.sin(rt.phase * 2.3 + 1.1) +
            0.09 * Math.cos(rt.phase * 4.1)
        )
      : 0.015;

    const agcCompression = bridge.agcEnabled ? 0.45 : 1.0;
    const rxRawDb = hasFreshLiveTap && liveTap
      ? liveTap.rxLevelDb
      : isActive && !isTx
      ? -18 + syllabicEnvelope * 14 + bridge.rxAudioGain * agcCompression
      : -56 + Math.random() * 2.5;

    const txRawDb = hasFreshLiveTap && liveTap
      ? liveTap.txLevelDb
      : isActive && isTx
      ? -16 + syllabicEnvelope * 15 + bridge.txAudioGain * agcCompression
      : isActive && effectiveState === 'transcoding'
      ? -20 + syllabicEnvelope * 12 + bridge.txAudioGain * agcCompression
      : -57 + Math.random() * 2.2;

    const rxLevelDb = Number(Math.max(-60, Math.min(0, rxRawDb)).toFixed(1));
    const txLevelDb = Number(Math.max(-60, Math.min(0, txRawDb)).toFixed(1));

    rt.rxPeakDb = rxLevelDb >= rt.rxPeakDb ? rxLevelDb : Number(Math.max(rxLevelDb, rt.rxPeakDb - 0.6).toFixed(1));
    rt.txPeakDb = txLevelDb >= rt.txPeakDb ? txLevelDb : Number(Math.max(txLevelDb, rt.txPeakDb - 0.6).toFixed(1));

    const clipping = rxLevelDb > -1.2 || txLevelDb > -1.2;

    const waveform: number[] = [];
    if (hasFreshLiveTap && liveTap) {
      waveform.push(...liveTap.waveform);
    } else {
      const activeGain = isActive ? Math.pow(10, (Math.max(rxLevelDb, txLevelDb) + 18) / 30) : 0.03;
      const clampedAmp = Math.min(0.96, Math.max(0.02, activeGain * 0.48));
      for (let i = 0; i < 48; i++) {
        const t = rt.phase * 2.2 + i * 0.34;
        const sample = isActive
          ? (Math.sin(t) * 0.55 + Math.sin(t * 2.13 + 0.7) * 0.28 + Math.sin(t * 3.81) * 0.17) *
            clampedAmp *
            (0.65 + 0.35 * Math.sin(i * 0.14 + rt.phase))
          : (Math.random() - 0.5) * 0.04;
        waveform.push(Number(Math.max(-1, Math.min(1, sample)).toFixed(3)));
      }
    }

    const baseVocoderMs = bridge.vocoderEngine === 'ambe3000-usb' ? 14.2 : 21.6;
    const vocoderLatencyMs = isActive
      ? Number((baseVocoderMs + Math.sin(rt.phase * 0.5) * 1.4 + Math.random() * 0.8).toFixed(1))
      : bridgeOperational
      ? Number((baseVocoderMs * 0.6).toFixed(1))
      : 0;

    return {
      bridgeId: bridge.id,
      state: effectiveState,
      rxLevelDb,
      txLevelDb,
      rxPeakDb: rt.rxPeakDb,
      txPeakDb: rt.txPeakDb,
      clipping,
      vocoderLatencyMs,
      jitterMs: isActive ? Number((3.2 + Math.random() * 3.1).toFixed(1)) : bridgeOperational ? 0.8 : 0,
      packetLossPct: isActive ? Number((Math.random() < 0.85 ? 0 : 0.1 + Math.random() * 0.3).toFixed(2)) : 0,
      berPct: isActive ? Number((0.18 + Math.random() * 0.42).toFixed(2)) : 0,
      bitrateKbps: isActive ? (bridge.mode === 'P25' ? 7.2 : 3.6) : 0,
      sampleRateHz: 8000,
      activeCallsign: isLocalPttKeyed && activePtt
        ? activePtt.callsign
        : liveLogActive
        ? liveLogActive.callsign
        : rt.activeCallsign,
      activeDmrId: isLocalPttKeyed && activePtt
        ? activePtt.subscriberId
        : liveLogActive
        ? liveLogActive.dmrId
        : rt.activeDmrId,
      activeOperator: isLocalPttKeyed && activePtt
        ? activePtt.source === 'qx18b'
          ? 'Local Station TX (QX18B)'
          : 'Local Station TX (PC Mic)'
        : liveLogActive
        ? liveLogActive.operator
        : rt.activeOperator,
      activeTalkgroup: liveLogActive
        ? liveLogActive.talkgroup
        : bridge.mode === 'DMR' || bridge.mode === 'P25' || bridge.mode === 'NXDN'
        ? `TG ${bridge.talkgroup}`
        : bridge.talkgroupLabel,
      activeSlot: liveLogActive ? liveLogActive.slot : bridge.timeslot,
      streamDurationSec: isLocalPttKeyed && activePtt
        ? Number(Math.max(0, (now - activePtt.keyedAt) / 1000).toFixed(1))
        : liveLogActive
        ? Number(Math.max(0, (now - liveLogActive.startedAtMs) / 1000).toFixed(1))
        : rt.startedAt
        ? Number(((now - rt.startedAt) / 1000).toFixed(1))
        : 0,
      codecPipeline: codecLabelForBridge(bridge),
      waveform,
      updatedAt: now,
    };
  });

  // Always emit a dedicated Analog_Reflector telemetry stream (works in both Digital modes and ASL Standalone mode)
  const arRt = ensureRuntimeStream('analog-reflector');
  const arTap = liveTapTelemetry.get('analog-reflector');
  const hasFreshArTap = Boolean(arTap && now - arTap.updatedAt < 850);
  const arMode = (state.analogReflector?.activeMode || 'DMR').toUpperCase();
  const matchedArBridge =
    arMode !== 'ASL'
      ? state.bridges.find((b) => b.enabled && b.endpointType === 'Analog_Reflector' && b.mode === arMode) ??
        state.bridges.find((b) => b.enabled && b.mode === arMode) ??
        state.bridges.find((b) => b.mode === arMode)
      : undefined;
  const matchedArStream = matchedArBridge
    ? bridgeStreams.find((s) => s.bridgeId === matchedArBridge.id)
    : undefined;

  const activeArPtt =
    (matchedArBridge ? activeUsrpTxSessions.get(matchedArBridge.id) : undefined) ??
    Array.from(activeUsrpTxSessions.values()).find(
      (s) => s.keyed && s.bridgeId.startsWith('analog-reflector')
    );

  if (hasFreshArTap && arTap) {
    const rxDb = Number(Math.max(-60, Math.min(0, arTap.rxLevelDb)).toFixed(1));
    const txDb = Number(Math.max(-60, Math.min(0, arTap.txLevelDb)).toFixed(1));
    arRt.rxPeakDb = rxDb >= arRt.rxPeakDb ? rxDb : Number(Math.max(rxDb, arRt.rxPeakDb - 0.6).toFixed(1));
    arRt.txPeakDb = txDb >= arRt.txPeakDb ? txDb : Number(Math.max(txDb, arRt.txPeakDb - 0.6).toFixed(1));
    bridgeStreams.push({
      bridgeId: 'analog-reflector',
      state: activeArPtt?.keyed ? 'tx' : arTap.direction,
      rxLevelDb: rxDb,
      txLevelDb: txDb,
      rxPeakDb: arRt.rxPeakDb,
      txPeakDb: arRt.txPeakDb,
      clipping: rxDb > -1.2 || txDb > -1.2,
      vocoderLatencyMs: matchedArStream?.vocoderLatencyMs ?? 16.5,
      jitterMs: matchedArStream?.jitterMs ?? 2.8,
      packetLossPct: matchedArStream?.packetLossPct ?? 0,
      berPct: matchedArStream?.berPct ?? 0,
      bitrateKbps: arMode === 'ASL' ? 128 : matchedArStream?.bitrateKbps || 3.6,
      sampleRateHz: 8000,
      activeCallsign: activeArPtt?.keyed
        ? activeArPtt.callsign
        : matchedArStream?.activeCallsign ?? null,
      activeDmrId: activeArPtt?.keyed
        ? activeArPtt.subscriberId
        : matchedArStream?.activeDmrId ?? null,
      activeOperator: activeArPtt?.keyed
        ? activeArPtt.source === 'qx18b'
          ? 'Local Station TX (QX18B)'
          : 'Local Station TX (PC Mic)'
        : matchedArStream?.activeOperator ?? null,
      activeTalkgroup:
        state.analogReflector?.activeTalkgroupLabel ||
        state.analogReflector?.activeTalkgroup ||
        matchedArStream?.activeTalkgroup ||
        arMode,
      activeSlot: matchedArStream?.activeSlot ?? 2,
      streamDurationSec: activeArPtt?.keyed
        ? Number(Math.max(0, (now - activeArPtt.keyedAt) / 1000).toFixed(1))
        : matchedArStream?.streamDurationSec ?? 0,
      codecPipeline:
        arMode === 'ASL'
          ? 'AllStarLink USRP PCM 8kHz 16-bit ↔ Analog_Reflector'
          : matchedArStream?.codecPipeline ?? 'USRP PCM 8kHz 16-bit ↔ Analog_Reflector',
      waveform: arTap.waveform,
      updatedAt: now,
    });
  } else if (matchedArStream) {
    bridgeStreams.push({
      ...matchedArStream,
      bridgeId: 'analog-reflector',
    });
  } else {
    arRt.rxPeakDb = Number(Math.max(-60, arRt.rxPeakDb - 0.6).toFixed(1));
    arRt.txPeakDb = Number(Math.max(-60, arRt.txPeakDb - 0.6).toFixed(1));
    bridgeStreams.push({
      bridgeId: 'analog-reflector',
      state: activeArPtt?.keyed ? 'tx' : 'idle',
      rxLevelDb: -58,
      txLevelDb: activeArPtt?.keyed ? -18 : -58,
      rxPeakDb: arRt.rxPeakDb,
      txPeakDb: arRt.txPeakDb,
      clipping: false,
      vocoderLatencyMs: activeArPtt?.keyed ? 16.5 : 0,
      jitterMs: activeArPtt?.keyed ? 2.4 : 0.6,
      packetLossPct: 0,
      berPct: 0,
      bitrateKbps: activeArPtt?.keyed ? (arMode === 'ASL' ? 128 : 3.6) : 0,
      sampleRateHz: 8000,
      activeCallsign: activeArPtt?.keyed ? activeArPtt.callsign : null,
      activeDmrId: activeArPtt?.keyed ? activeArPtt.subscriberId : null,
      activeOperator: activeArPtt?.keyed
        ? activeArPtt.source === 'qx18b'
          ? 'Local Station TX (QX18B)'
          : 'Local Station TX (PC Mic)'
        : null,
      activeTalkgroup:
        state.analogReflector?.activeTalkgroupLabel ||
        state.analogReflector?.activeTalkgroup ||
        arMode,
      activeSlot: 2,
      streamDurationSec: activeArPtt?.keyed
        ? Number(Math.max(0, (now - activeArPtt.keyedAt) / 1000).toFixed(1))
        : 0,
      codecPipeline:
        arMode === 'ASL'
          ? 'AllStarLink USRP PCM 8kHz 16-bit ↔ Analog_Reflector'
          : 'USRP PCM 8kHz 16-bit ↔ Analog_Reflector',
      waveform: Array.from({ length: 48 }, () => Number(((Math.random() - 0.5) * 0.03).toFixed(3))),
      updatedAt: now,
    });
  }

  // Emit dedicated telemetry streams for local AllStar USRP nodes (including Web pyUC ASL3 Node 1801)
  for (const node of getAllStarNodes(state.allstar)) {
    const cleanNum = (node.nodeNumber ?? '').replace(/\D/g, '').trim();
    if (node.rxChannel !== 'usrp' || !cleanNum) continue;
    const targetKey = `local-asl-usrp-${cleanNum}`;
    const nodeRt = ensureRuntimeStream(targetKey);
    const nodeTap = liveTapTelemetry.get(targetKey);
    const hasFreshNodeTap = Boolean(nodeTap && now - nodeTap.updatedAt < 850);
    const activeNodePtt = activeUsrpTxSessions.get(targetKey);
    const isNodeTx = Boolean(activeNodePtt && activeNodePtt.keyed);

    if (hasFreshNodeTap && nodeTap) {
      const rxDb = Number(Math.max(-60, Math.min(0, nodeTap.rxLevelDb)).toFixed(1));
      const txDb = Number(Math.max(-60, Math.min(0, nodeTap.txLevelDb)).toFixed(1));
      nodeRt.rxPeakDb = rxDb >= nodeRt.rxPeakDb ? rxDb : Number(Math.max(rxDb, nodeRt.rxPeakDb - 0.6).toFixed(1));
      nodeRt.txPeakDb = txDb >= nodeRt.txPeakDb ? txDb : Number(Math.max(txDb, nodeRt.txPeakDb - 0.6).toFixed(1));
      bridgeStreams.push({
        bridgeId: targetKey,
        state: isNodeTx ? 'tx' : nodeTap.direction,
        rxLevelDb: rxDb,
        txLevelDb: txDb,
        rxPeakDb: nodeRt.rxPeakDb,
        txPeakDb: nodeRt.txPeakDb,
        clipping: rxDb > -1.2 || txDb > -1.2,
        vocoderLatencyMs: 12.0,
        jitterMs: 1.8,
        packetLossPct: 0,
        berPct: 0,
        bitrateKbps: 128,
        sampleRateHz: 8000,
        activeCallsign: isNodeTx && activeNodePtt ? activeNodePtt.callsign : null,
        activeDmrId: isNodeTx && activeNodePtt ? activeNodePtt.subscriberId : null,
        activeOperator: isNodeTx ? 'Local Station TX' : null,
        activeTalkgroup: `ASL Node ${cleanNum}`,
        activeSlot: 1,
        streamDurationSec:
          isNodeTx && activeNodePtt
            ? Number(Math.max(0, (now - activeNodePtt.keyedAt) / 1000).toFixed(1))
            : 0,
        codecPipeline: 'AllStarLink USRP PCM 8kHz 16-bit',
        waveform: nodeTap.waveform,
        updatedAt: now,
      });
    } else {
      nodeRt.rxPeakDb = Number(Math.max(-60, nodeRt.rxPeakDb - 0.6).toFixed(1));
      nodeRt.txPeakDb = Number(Math.max(-60, nodeRt.txPeakDb - 0.6).toFixed(1));
      bridgeStreams.push({
        bridgeId: targetKey,
        state: isNodeTx ? 'tx' : 'idle',
        rxLevelDb: -58,
        txLevelDb: isNodeTx ? -18 : -58,
        rxPeakDb: nodeRt.rxPeakDb,
        txPeakDb: nodeRt.txPeakDb,
        clipping: false,
        vocoderLatencyMs: isNodeTx ? 12.0 : 0,
        jitterMs: isNodeTx ? 1.8 : 0.4,
        packetLossPct: 0,
        berPct: 0,
        bitrateKbps: isNodeTx ? 128 : 0,
        sampleRateHz: 8000,
        activeCallsign: isNodeTx && activeNodePtt ? activeNodePtt.callsign : null,
        activeDmrId: isNodeTx && activeNodePtt ? activeNodePtt.subscriberId : null,
        activeOperator: isNodeTx ? 'Local Station TX' : null,
        activeTalkgroup: `ASL Node ${cleanNum}`,
        activeSlot: 1,
        streamDurationSec:
          isNodeTx && activeNodePtt
            ? Number(Math.max(0, (now - activeNodePtt.keyedAt) / 1000).toFixed(1))
            : 0,
        codecPipeline: 'AllStarLink USRP PCM 8kHz 16-bit',
        waveform: Array.from({ length: 48 }, () => Number(((Math.random() - 0.5) * 0.03).toFixed(3))),
        updatedAt: now,
      });
    }
  }

  // Emit dedicated standalone Web pyUC telemetry stream (100% decoupled from cross-mode bridges)
  {
    const pyucCfg = sanitizeWebPyucConfig(state.webPyuc);
    const pyucRt = ensureRuntimeStream('web-pyuc');
    const pyucTap =
      liveTapTelemetry.get('web-pyuc') ??
      liveTapTelemetry.get(`local-asl-usrp-${pyucCfg.aslNodeNumber}`);
    const hasFreshPyucTap = Boolean(pyucTap && now - pyucTap.updatedAt < 850);
    const activePyucPtt =
      activeUsrpTxSessions.get('web-pyuc') ??
      activeUsrpTxSessions.get(`local-asl-usrp-${pyucCfg.aslNodeNumber}`);
    const isPyucTx = Boolean(activePyucPtt && activePyucPtt.keyed);

    if (hasFreshPyucTap && pyucTap) {
      const rxDb = Number(Math.max(-60, Math.min(0, pyucTap.rxLevelDb)).toFixed(1));
      const txDb = Number(Math.max(-60, Math.min(0, pyucTap.txLevelDb)).toFixed(1));
      pyucRt.rxPeakDb = rxDb >= pyucRt.rxPeakDb ? rxDb : Number(Math.max(rxDb, pyucRt.rxPeakDb - 0.6).toFixed(1));
      pyucRt.txPeakDb = txDb >= pyucRt.txPeakDb ? txDb : Number(Math.max(txDb, pyucRt.txPeakDb - 0.6).toFixed(1));
      bridgeStreams.push({
        bridgeId: 'web-pyuc',
        state: isPyucTx ? 'tx' : pyucTap.direction,
        rxLevelDb: rxDb,
        txLevelDb: txDb,
        rxPeakDb: pyucRt.rxPeakDb,
        txPeakDb: pyucRt.txPeakDb,
        clipping: rxDb > -1.2 || txDb > -1.2,
        vocoderLatencyMs: pyucCfg.activeMode === 'ASL' ? 12.0 : 18.4,
        jitterMs: 1.9,
        packetLossPct: 0,
        berPct: 0,
        bitrateKbps: pyucCfg.activeMode === 'ASL' ? 128 : pyucCfg.activeMode === 'P25' ? 7.2 : 3.6,
        sampleRateHz: 8000,
        activeCallsign: isPyucTx && activePyucPtt ? activePyucPtt.callsign : null,
        activeDmrId: isPyucTx && activePyucPtt ? activePyucPtt.subscriberId : null,
        activeOperator: isPyucTx ? 'Web pyUC Operator TX' : null,
        activeTalkgroup: pyucCfg.activeTalkgroupLabel || pyucCfg.activeTalkgroup || `ASL Node ${pyucCfg.aslNodeNumber}`,
        activeSlot: pyucCfg.dmrTimeslot,
        streamDurationSec:
          isPyucTx && activePyucPtt
            ? Number(Math.max(0, (now - activePyucPtt.keyedAt) / 1000).toFixed(1))
            : 0,
        codecPipeline:
          pyucCfg.activeMode === 'ASL'
            ? `ASL3 Node ${pyucCfg.aslNodeNumber} USRP 8kHz PCM (Web pyUC)`
            : `${pyucCfg.activeMode} Isolated Service Group ↔ ASL3 Node ${pyucCfg.aslNodeNumber}`,
        waveform: pyucTap.waveform,
        updatedAt: now,
      });
    } else {
      pyucRt.rxPeakDb = Number(Math.max(-60, pyucRt.rxPeakDb - 0.6).toFixed(1));
      pyucRt.txPeakDb = Number(Math.max(-60, pyucRt.txPeakDb - 0.6).toFixed(1));
      bridgeStreams.push({
        bridgeId: 'web-pyuc',
        state: isPyucTx ? 'tx' : 'idle',
        rxLevelDb: -58,
        txLevelDb: isPyucTx ? -18 : -58,
        rxPeakDb: pyucRt.rxPeakDb,
        txPeakDb: pyucRt.txPeakDb,
        clipping: false,
        vocoderLatencyMs: isPyucTx ? (pyucCfg.activeMode === 'ASL' ? 12.0 : 18.4) : 0,
        jitterMs: isPyucTx ? 1.8 : 0.4,
        packetLossPct: 0,
        berPct: 0,
        bitrateKbps: isPyucTx ? (pyucCfg.activeMode === 'ASL' ? 128 : 3.6) : 0,
        sampleRateHz: 8000,
        activeCallsign: isPyucTx && activePyucPtt ? activePyucPtt.callsign : null,
        activeDmrId: isPyucTx && activePyucPtt ? activePyucPtt.subscriberId : null,
        activeOperator: isPyucTx ? 'Web pyUC Operator TX' : null,
        activeTalkgroup: pyucCfg.activeTalkgroupLabel || pyucCfg.activeTalkgroup || `ASL Node ${pyucCfg.aslNodeNumber}`,
        activeSlot: pyucCfg.dmrTimeslot,
        streamDurationSec:
          isPyucTx && activePyucPtt
            ? Number(Math.max(0, (now - activePyucPtt.keyedAt) / 1000).toFixed(1))
            : 0,
        codecPipeline:
          pyucCfg.activeMode === 'ASL'
            ? `ASL3 Node ${pyucCfg.aslNodeNumber} USRP 8kHz PCM (Web pyUC)`
            : `${pyucCfg.activeMode} Isolated Service Group ↔ ASL3 Node ${pyucCfg.aslNodeNumber}`,
        waveform: Array.from({ length: 48 }, () => Number(((Math.random() - 0.5) * 0.03).toFixed(3))),
        updatedAt: now,
      });
    }
  }

  return bridgeStreams;
}

async function refreshLiveSystemdStatus(): Promise<void> {
  refreshHostEnv();
  if (hostEnv.mode !== 'live-debian' || state.services.length === 0) return;
  try {
    const units = state.services.map((s) => s.unit);
    const { stdout } = await execFileAsync('systemctl', [
      'show',
      '--property=Id,LoadState,ActiveState,SubState,MainPID,MemoryCurrent,ActiveEnterTimestampMonotonic',
      ...units,
    ]);
    const blocks = stdout.trim().split(/\n\n+/);
    const monoNowSec = os.uptime();

    for (const block of blocks) {
      const props = new Map<string, string>();
      for (const line of block.split('\n')) {
        const idx = line.indexOf('=');
        if (idx > 0) {
          props.set(line.slice(0, idx), line.slice(idx + 1));
        }
      }
      const id = props.get('Id');
      if (!id) continue;
      const svc = state.services.find((s) => s.unit === id);
      if (!svc) continue;

      const loadState = props.get('LoadState') ?? '';
      const subState = props.get('SubState') ?? '';
      const activeState = props.get('ActiveState') ?? 'inactive';
      svc.loadState = loadState || undefined;
      svc.subState = subState || undefined;

      const pid = Number(props.get('MainPID') ?? 0);
      const validPid = Number.isFinite(pid) && pid > 0 ? pid : null;

      if (
        (activeState === 'active' && subState !== 'exited' && subState !== 'dead') ||
        activeState === 'reloading'
      ) {
        svc.status = 'running';
        svc.pid = validPid;
        const memBytes = Number(props.get('MemoryCurrent') ?? 0);
        svc.memoryMb =
          Number.isFinite(memBytes) && memBytes > 0 && memBytes < 1e14
            ? Number((memBytes / (1024 * 1024)).toFixed(1))
            : 0;
        const enterUsec = Number(props.get('ActiveEnterTimestampMonotonic') ?? 0);
        svc.uptimeSec =
          Number.isFinite(enterUsec) && enterUsec > 0
            ? Math.max(1, Math.floor(monoNowSec - enterUsec / 1_000_000))
            : 0;
      } else if (
        activeState === 'failed' ||
        (activeState === 'activating' && subState === 'auto-restart')
      ) {
        svc.status = 'error';
        svc.pid = null;
        svc.memoryMb = 0;
        svc.cpuPct = 0;
        svc.uptimeSec = 0;
      } else if (activeState === 'activating') {
        svc.status = 'restarting';
        svc.pid = validPid;
        svc.memoryMb = 0;
        svc.cpuPct = 0;
        svc.uptimeSec = 0;
      } else {
        svc.status = 'stopped';
        svc.pid = null;
        svc.memoryMb = 0;
        svc.cpuPct = 0;
        svc.uptimeSec = 0;
      }
    }
  } catch {
    // Ignore transient systemctl polling errors
  }
}

async function readUnitJournalDiagnostics(unit: string, maxLines = 6): Promise<string[]> {
  if (hostEnv.mode !== 'live-debian' || !isAllowedSystemdUnit(unit)) return [];
  try {
    const { stdout } = await execFileAsync('journalctl', [
      '-u',
      unit,
      '-n',
      String(Math.max(1, Math.min(20, maxLines))),
      '--no-pager',
      '-o',
      'cat',
    ]);
    return stdout
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
  } catch {
    return [];
  }
}

// ============================================================================
// Express App & Routes
// ============================================================================
function resolveEffectiveTlsPaths(): { certPath: string; keyPath: string; isCustomPath: boolean } {
  const envCert = sanitizeTlsFilePath(process.env.TLS_CERT_PATH, '');
  const envKey = sanitizeTlsFilePath(process.env.TLS_KEY_PATH, '');
  const cfgCert = sanitizeTlsFilePath(state.installer.webGuiTlsCertPath, DEFAULT_TLS_CERT_PATH);
  const cfgKey = sanitizeTlsFilePath(state.installer.webGuiTlsKeyPath, DEFAULT_TLS_KEY_PATH);

  const rawCert = envCert || cfgCert;
  const rawKey = envKey || cfgKey;
  const isCustomPath = rawCert !== DEFAULT_TLS_CERT_PATH || rawKey !== DEFAULT_TLS_KEY_PATH;

  if (!isCustomPath && !hostEnv.configWritable) {
    return {
      certPath: path.join(__dirname, 'ssl', 'cert.pem'),
      keyPath: path.join(__dirname, 'ssl', 'key.pem'),
      isCustomPath: false,
    };
  }
  return { certPath: rawCert, keyPath: rawKey, isCustomPath };
}

function resolveEffectiveHttpsPort(): number {
  const envPort = Number(process.env.HTTPS_PORT);
  if (Number.isInteger(envPort) && envPort >= 1 && envPort <= 65535) {
    return envPort;
  }
  const cfgPort = Number(state.installer.webGuiHttpsPort);
  if (Number.isInteger(cfgPort) && cfgPort >= 1 && cfgPort <= 65535) {
    return cfgPort;
  }
  return DEFAULT_HTTPS_PORT;
}

function isHttpsListenerRequested(): boolean {
  const envFlag = (process.env.DVSWITCH_HTTPS_ENABLED ?? '').trim().toLowerCase();
  if (envFlag === 'false' || envFlag === '0' || envFlag === 'no') return false;
  if (envFlag === 'true' || envFlag === '1' || envFlag === 'yes') return true;
  if (process.env.NODE_ENV === 'production' || hostEnv.mode === 'live-debian') {
    return state.installer.webGuiHttpsEnabled !== false;
  }
  return false;
}

function isHttpRedirectEnabled(): boolean {
  const envFlag = (process.env.DVSWITCH_REDIRECT_HTTP_TO_HTTPS ?? '').trim().toLowerCase();
  if (envFlag === 'true' || envFlag === '1') return true;
  return Boolean(state.installer.webGuiRedirectHttpToHttps);
}

function buildTlsStatus(): TlsStatusInfo {
  const { certPath, keyPath } = resolveEffectiveTlsPaths();
  const effectiveCertPath = tlsRuntime.active ? tlsRuntime.certPath : certPath;
  const effectiveKeyPath = tlsRuntime.active ? tlsRuntime.keyPath : keyPath;
  const info = inspectTlsCertificate(effectiveCertPath);
  return {
    enabled: state.installer.webGuiHttpsEnabled !== false,
    active: tlsRuntime.active,
    httpPort: PORT,
    httpsPort: tlsRuntime.listeningPort ?? resolveEffectiveHttpsPort(),
    certPath: effectiveCertPath,
    keyPath: effectiveKeyPath,
    certExists: info.exists,
    selfSigned: info.selfSigned,
    subject: info.subject,
    validTo: info.validTo,
    sans: info.sans,
    redirectHttpToHttps: isHttpRedirectEnabled(),
    error: tlsRuntime.error,
  };
}

function ensureUfwAllowsHttpsPort(httpsPort: number): void {
  if (hostEnv.mode !== 'live-debian' || !state.installer.configureUfwFirewall) return;
  execFile('ufw', ['status'], { timeout: 4000 }, (err, stdout) => {
    if (err || !/Status:\s+active/i.test(stdout ?? '')) return;
    execFile(
      'ufw',
      ['allow', `${httpsPort}/tcp`, 'comment', 'DVSwitch WebGUI HTTPS'],
      { timeout: 6000 },
      () => {
        // Best-effort UFW rule
      }
    );
  });
}

async function startOrReloadHttpsListener(
  app: express.Express,
  options: { forceRegenerate?: boolean; allowBindInDev?: boolean } = {}
): Promise<TlsStatusInfo> {
  const { certPath, keyPath, isCustomPath } = resolveEffectiveTlsPaths();
  const httpsPort = resolveEffectiveHttpsPort();
  const shouldListen = options.allowBindInDev
    ? state.installer.webGuiHttpsEnabled !== false
    : isHttpsListenerRequested();

  if (!shouldListen) {
    if (tlsRuntime.server && tlsRuntime.listeningPort !== PORT) {
      try {
        tlsRuntime.server.close();
      } catch {
        // Ignore
      }
      tlsRuntime.server = null;
      tlsRuntime.active = false;
      tlsRuntime.listeningPort = null;
    }
    tlsRuntime.error = null;
    return buildTlsStatus();
  }

  try {
    const missingPair = !fs.existsSync(certPath) || !fs.existsSync(keyPath);
    if (options.forceRegenerate || (missingPair && !isCustomPath)) {
      generateSelfSignedTlsCert(certPath, keyPath);
      appendLog(
        'dvswitch-webgui.service',
        'INFO',
        `Generated self-signed SAN TLS certificate at ${certPath}`
      );
    } else if (missingPair && isCustomPath) {
      throw new Error(`Custom TLS certificate/key not found (${certPath}, ${keyPath})`);
    }

    const key = fs.readFileSync(keyPath);
    const cert = fs.readFileSync(certPath);

    // Hot-reload certificate in-place if already listening on the same port
    if (tlsRuntime.server && tlsRuntime.active && tlsRuntime.listeningPort === httpsPort) {
      tlsRuntime.server.setSecureContext({ key, cert, minVersion: 'TLSv1.2' });
      tlsRuntime.certPath = certPath;
      tlsRuntime.keyPath = keyPath;
      tlsRuntime.error = null;
      appendLog('dvswitch-webgui.service', 'INFO', `Reloaded TLS certificate on HTTPS port ${httpsPort}`);
      return buildTlsStatus();
    }

    // Close previous HTTPS listener if changing ports (and not sharing primary HTTP port)
    if (tlsRuntime.server && tlsRuntime.listeningPort !== PORT) {
      await new Promise<void>((resolve) => {
        try {
          tlsRuntime.server?.close(() => resolve());
        } catch {
          resolve();
        }
      });
      tlsRuntime.server = null;
      tlsRuntime.active = false;
      tlsRuntime.listeningPort = null;
    }

    const server = https.createServer({ key, cert, minVersion: 'TLSv1.2' }, app);
    await new Promise<void>((resolve, reject) => {
      const onError = (err: Error) => {
        server.removeListener('listening', onListening);
        reject(err);
      };
      const onListening = () => {
        server.removeListener('error', onError);
        resolve();
      };
      server.once('error', onError);
      server.once('listening', onListening);
      server.listen(httpsPort, '0.0.0.0');
    });

    server.on('error', (err) => {
      tlsRuntime.error = err.message;
      appendLog('dvswitch-webgui.service', 'ERROR', `HTTPS listener error: ${err.message}`);
    });

    tlsRuntime.server = server;
    tlsRuntime.active = true;
    tlsRuntime.listeningPort = httpsPort;
    remoteControlHandle?.attachToServer(server);
    tlsRuntime.certPath = certPath;
    tlsRuntime.keyPath = keyPath;
    tlsRuntime.error = null;

    ensureUfwAllowsHttpsPort(httpsPort);
    console.log(`DVSwitch Debian 13 Console listening on https://0.0.0.0:${httpsPort} (${hostEnv.mode})`);
    appendLog('dvswitch-webgui.service', 'INFO', `HTTPS listener active on TCP ${httpsPort}`);
    return buildTlsStatus();
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    tlsRuntime.error = message;
    appendLog('dvswitch-webgui.service', 'ERROR', `HTTPS startup failed on TCP ${httpsPort}: ${message}`);
    return buildTlsStatus();
  }
}

async function startServer() {
  const app = express();
  // Trust local reverse-proxy headers (Caddy on 127.0.0.1 / ::1) so req.secure & req.protocol reflect port-443 HTTPS
  app.set('trust proxy', 'loopback');
  app.use('/api/announcements/upload', express.json({ limit: '24mb' }));
  app.use('/api/announcements/custom-tones', express.json({ limit: '4mb' }));
  app.use('/api/backups/upload', express.json({ limit: '40mb' }));
  const defaultJsonParser = express.json({ limit: '1mb' });
  app.use((req, res, next) => {
    if (req.path.startsWith('/remote-proxy/')) {
      next();
      return;
    }
    defaultJsonParser(req, res, next);
  });

  // Baseline security headers & optional HTTP -> HTTPS redirect
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    const forwardedProto = String(req.headers['x-forwarded-proto'] ?? '')
      .split(',')[0]
      .trim()
      .toLowerCase();
    const isHttpsRequest = req.secure || forwardedProto === 'https';

    if (isHttpsRequest) {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000');
    } else if (
      isHttpRedirectEnabled() &&
      req.path !== '/api/health'
    ) {
      const caddy443Active = Boolean(
        state.modules.webuiSsl && state.sslProxy.enabled && state.sslProxy.lastAppliedAt
      );
      if (caddy443Active) {
        const rawHost = (req.hostname || state.sslProxy.host || hostEnv.localIp || 'localhost').replace(
          /[^a-zA-Z0-9.-]/g,
          ''
        );
        const safeHost = rawHost || 'localhost';
        const safePath = req.originalUrl.startsWith('/') ? req.originalUrl : '/';
        const redirectStatus = req.method === 'GET' || req.method === 'HEAD' ? 302 : 307;
        res.redirect(redirectStatus, `https://${safeHost}${safePath}`);
        return;
      }
      if (
        tlsRuntime.active &&
        tlsRuntime.listeningPort &&
        tlsRuntime.listeningPort !== PORT
      ) {
        const rawHost = (req.hostname || hostEnv.localIp || 'localhost').replace(/[^a-zA-Z0-9.-]/g, '');
        const safeHost = rawHost || 'localhost';
        const portSuffix = tlsRuntime.listeningPort === 443 ? '' : `:${tlsRuntime.listeningPort}`;
        const safePath = req.originalUrl.startsWith('/') ? req.originalUrl : '/';
        const redirectStatus = req.method === 'GET' || req.method === 'HEAD' ? 302 : 307;
        res.redirect(redirectStatus, `https://${safeHost}${portSuffix}${safePath}`);
        return;
      }
    }
    next();
  });

  // Initial live systemd probe (on Debian 13 host) + ensure all disabled instances are stopped + parse live /var/log/mmdvm/ logs
  await refreshLiveSystemdStatus();
  await stopAllDisabledInstances();
  refreshLiveMmdvmLastHeard();

  // Periodically refresh real systemctl state (Debian 13) or increment simulated uptimes
  setInterval(() => {
    if (hostEnv.mode === 'live-debian') {
      void refreshLiveSystemdStatus();
    } else {
      for (const svc of state.services) {
        if (svc.status === 'running') {
          svc.uptimeSec += 5;
        }
      }
    }
    if (isUsrpScopeDemandActive()) {
      if (!usrpScopeTapProc || usrpScopeTapProc.killed) {
        ensureUsrpScopeTapRunning();
      }
    } else if (usrpScopeTapProc) {
      stopUsrpScopeTapIfIdle();
    }
  }, 5000);

  // Poll /var/log/mmdvm/ every 2 seconds (mtime+size cached) for live Last Heard Activity & Active Transmissions
  setInterval(() => {
    refreshLiveMmdvmLastHeard();
  }, 2000);

  // Prevent stale browser/proxy caching of API responses
  app.use('/api', (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  // --------------------------------------------------------------------------
  // Authentication Endpoints (public) + Bearer Token Protection for /api/*
  // --------------------------------------------------------------------------
  app.get('/api/auth/status', (req, res) => {
    const envPassword = (process.env.DVSWITCH_ADMIN_PASSWORD ?? '').trim();
    const envManaged = !IS_DEMO_MODE && envPassword.length > 0;
    const storedUsers = IS_DEMO_MODE ? [] : loadUsersFile(USERS_FILE);
    const needsSetup = IS_DEMO_MODE ? false : !envManaged && storedUsers.length === 0;
    const session = getSessionFromRequest(req);
    const payload: AuthStatusResponse = {
      authenticated: Boolean(session),
      needsSetup,
      envManaged,
      username: session?.username ?? null,
      role: session?.role ?? null,
      allowedNodes: session?.allowedNodes ?? [],
      allowAllNodes: session?.allowAllNodes ?? false,
      allowWeatherAlerts: session?.allowWeatherAlerts ?? false,
      weatherAllowAllNodes: session?.weatherAllowAllNodes ?? false,
      weatherAllowedNodes: session?.weatherAllowedNodes ?? [],
      stationConfigured: session ? isStationConfigured(state.station, isDvswitchInstalled()) : false,
      clubName: state.station.clubName ?? '',
      demoMode: IS_DEMO_MODE,
    };
    res.json(payload);
  });

  // Public Personal / Ham Radio Club Landing Page (unauthenticated — strictly public fields only)
  app.get('/api/public/landing', (_req, res) => {
    const envPassword = (process.env.DVSWITCH_ADMIN_PASSWORD ?? '').trim();
    const storedUsers = IS_DEMO_MODE ? [] : loadUsersFile(USERS_FILE);
    const needsSetup = IS_DEMO_MODE ? false : envPassword.length === 0 && storedUsers.length === 0;
    const payload = buildPublicLandingPayload({
      modules: state.modules,
      landingPage: state.landingPage,
      station: state.station,
      allstar: state.allstar,
      bridges: state.bridges,
      reflectors: state.reflectors,
      needsSetup,
      demoMode: IS_DEMO_MODE,
      demoServer: state.demoServer,
      localIp: hostEnv.localIp,
    });
    res.json(payload);
  });

  // Public RX-Only Audio Monitor shared fan-out hub, 5-day admin listener log, & IP/callsign blocklist
  const PUBLIC_AUDIO_ADMIN_FILE = path.join(__dirname, 'public-audio-admin.json');
  const PUBLIC_AUDIO_LOG_RETENTION_DAYS = 5;
  const PUBLIC_AUDIO_LOG_RETENTION_MS = PUBLIC_AUDIO_LOG_RETENTION_DAYS * 24 * 60 * 60 * 1000;
  const PUBLIC_AUDIO_MAX_LOG_ENTRIES = 2000;

  interface PublicAudioAdminStore {
    logs: PublicAudioLogEntry[];
    blocked: PublicAudioBlockEntry[];
  }

  const normalizeClientIp = (raw: string): string => {
    const trimmed = raw.trim();
    if (!trimmed) return 'unknown';
    if (trimmed.startsWith('::ffff:')) return trimmed.slice(7);
    return trimmed;
  };

  const extractNormalizedClientIp = (req: express.Request): string => {
    const socketIp = normalizeClientIp(req.socket.remoteAddress || req.ip || 'unknown');
    // Only trust X-Forwarded-For when traffic arrives through the local reverse proxy (Caddy/loopback)
    const isLocalProxy = socketIp === '127.0.0.1' || socketIp === '::1';
    if (isLocalProxy) {
      const xff = req.headers['x-forwarded-for'];
      const firstHop = Array.isArray(xff)
        ? xff[0]
        : typeof xff === 'string'
        ? xff.split(',')[0]
        : '';
      const candidate = normalizeClientIp(firstHop || '');
      if (candidate && candidate !== 'unknown' && /^[0-9a-fA-F:.]{3,45}$/.test(candidate)) {
        return candidate;
      }
    }
    return socketIp;
  };

  const sanitizePublicListenerName = (raw: unknown): string => {
    if (typeof raw !== 'string') return '';
    return raw
      .replace(/[\x00-\x1f\x7f]/g, '')
      .replace(/[^a-zA-Z0-9 _./-]/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 32);
  };

  const prunePublicAudioLogs = (logs: PublicAudioLogEntry[]): PublicAudioLogEntry[] => {
    const cutoff = Date.now() - PUBLIC_AUDIO_LOG_RETENTION_MS;
    return logs
      .filter((entry) => {
        const ts = Date.parse(entry.disconnectedAt || entry.connectedAt);
        return Number.isFinite(ts) && ts >= cutoff;
      })
      .slice(0, PUBLIC_AUDIO_MAX_LOG_ENTRIES);
  };

  const loadPublicAudioAdminStore = (): PublicAudioAdminStore => {
    if (IS_DEMO_MODE) {
      return { logs: [], blocked: [] };
    }
    try {
      if (fs.existsSync(PUBLIC_AUDIO_ADMIN_FILE)) {
        const raw = JSON.parse(fs.readFileSync(PUBLIC_AUDIO_ADMIN_FILE, 'utf8')) as Partial<PublicAudioAdminStore>;
        const logs = Array.isArray(raw.logs)
          ? prunePublicAudioLogs(
              raw.logs.map((entry) =>
                entry.status === 'active'
                  ? {
                      ...entry,
                      status: 'disconnected' as const,
                      disconnectedAt: entry.disconnectedAt || new Date().toISOString(),
                    }
                  : entry
              )
            )
          : [];
        const blocked = Array.isArray(raw.blocked)
          ? raw.blocked.filter(
              (b): b is PublicAudioBlockEntry =>
                Boolean(b) &&
                (b.type === 'ip' || b.type === 'callsign') &&
                typeof b.value === 'string' &&
                b.value.trim().length > 0
            )
          : [];
        return { logs, blocked };
      }
    } catch {
      // Fall back to empty store if file is unreadable
    }
    return { logs: [], blocked: [] };
  };

  const publicAudioAdminStore: PublicAudioAdminStore = loadPublicAudioAdminStore();

  const persistPublicAudioAdminStore = () => {
    if (IS_DEMO_MODE) return;
    try {
      publicAudioAdminStore.logs = prunePublicAudioLogs(publicAudioAdminStore.logs);
      fs.writeFileSync(
        PUBLIC_AUDIO_ADMIN_FILE,
        JSON.stringify(publicAudioAdminStore, null, 2),
        { encoding: 'utf8', mode: 0o600 }
      );
    } catch {
      // Non-fatal persistence error
    }
  };

  // Periodically prune logs older than 5 days
  setInterval(() => {
    const before = publicAudioAdminStore.logs.length;
    publicAudioAdminStore.logs = prunePublicAudioLogs(publicAudioAdminStore.logs);
    if (publicAudioAdminStore.logs.length !== before) {
      persistPublicAudioAdminStore();
    }
  }, 60 * 60 * 1000).unref();

  const findMatchingPublicAudioBlock = (
    clientIp: string,
    listenerName: string
  ): PublicAudioBlockEntry | null => {
    const normIp = normalizeClientIp(clientIp).toLowerCase();
    const normName = listenerName.trim().toLowerCase();
    for (const entry of publicAudioAdminStore.blocked) {
      const val = entry.value.trim().toLowerCase();
      if (!val) continue;
      if (entry.type === 'ip' && normIp === val) {
        return entry;
      }
      if (entry.type === 'callsign' && normName && normName === val) {
        return entry;
      }
    }
    return null;
  };

  type PublicAudioEndReason = 'disconnected' | 'timeout' | 'kicked' | 'blocked' | 'disabled';

  interface PublicAudioSubscriber {
    id: string;
    bridgeId: string;
    bridgeName: string;
    listenerName: string;
    clientIp: string;
    startedAtMs: number;
    startedAtIso: string;
    expiresAtIso: string;
    res: express.Response;
    timeoutSec: number;
    headersSent: boolean;
    timeoutHandle: ReturnType<typeof setTimeout> | null;
    beginStream: () => void;
    failBeforeStream: (message: string) => void;
    cleanup: (reason?: PublicAudioEndReason) => void;
  }
  interface PublicBridgeAudioChannel {
    bridgeId: string;
    child: ChildProcess;
    ready: boolean;
    readyTimer: ReturnType<typeof setTimeout>;
    stderrBuf: string;
    subscribers: Set<PublicAudioSubscriber>;
  }
  const publicAudioChannels = new Map<string, PublicBridgeAudioChannel>();
  const publicAudioListeners = new Set<PublicAudioSubscriber>();
  const MAX_PUBLIC_AUDIO_PER_IP = 2;

  const getPublicAudioMonitorPolicy = () => {
    const landing = state.landingPage;
    const enabled = Boolean(
      state.modules.landingPage &&
        landing.enabled &&
        landing.dashboardEnabled &&
        landing.publicAudioMonitorEnabled
    );
    const timeoutMin = Math.max(1, Math.min(30, Math.round(landing.publicAudioMonitorTimeoutMin || 10)));
    const timeoutSec = timeoutMin * 60;
    const maxListeners = Math.max(1, Math.min(25, Math.round(landing.publicAudioMonitorMaxListeners || 5)));
    const requireListenerName = landing.publicAudioMonitorRequireName !== false;
    const enabledBridges = state.bridges.filter((b) => b.enabled !== false);
    const configuredIds = Array.isArray(landing.publicAudioMonitorBridgeIds)
      ? landing.publicAudioMonitorBridgeIds
      : [];
    const matchedConfiguredBridges =
      configuredIds.length > 0
        ? enabledBridges.filter((b) => configuredIds.includes(b.id))
        : [];
    const effectiveBridges =
      matchedConfiguredBridges.length > 0 ? matchedConfiguredBridges : enabledBridges;
    const allowedBridges = enabled
      ? effectiveBridges.map((b) => ({
          id: b.id,
          name: b.name || b.mode,
          mode: b.mode,
        }))
      : [];
    const allowedBridgeIds = allowedBridges.map((b) => b.id);
    return {
      enabled,
      timeoutSec,
      maxListeners,
      requireListenerName,
      allowedBridgeIds,
      allowedBridges,
    };
  };

  const teardownPublicAudioChannel = (bridgeId: string) => {
    const channel = publicAudioChannels.get(bridgeId);
    if (!channel) return;
    clearTimeout(channel.readyTimer);
    publicAudioChannels.delete(bridgeId);
    if (!channel.child.killed) {
      channel.child.kill('SIGTERM');
    }
  };

  const reconcilePublicAudioListeners = () => {
    const policy = getPublicAudioMonitorPolicy();
    const allowedSet = new Set(policy.allowedBridgeIds);
    for (const sub of Array.from(publicAudioListeners)) {
      if (!policy.enabled || !allowedSet.has(sub.bridgeId)) {
        sub.cleanup('disabled');
      } else if (findMatchingPublicAudioBlock(sub.clientIp, sub.listenerName)) {
        sub.cleanup('blocked');
      }
    }
  };

  // Public Live Dashboard Telemetry (unauthenticated, 2s cached — strictly sanitized public data, zero IPs/secrets)
  let weatherAlertsEngine: WeatherAlertsEngineHandle | null = null;
  let pbxEngine: PbxEngineHandle | null = null;
  let publicDashboardCache: { expiresAt: number; payload: PublicDashboardResponse } | null = null;
  app.get('/api/public/dashboard', async (_req, res) => {
    const landing = state.landingPage;
    const isEnabled = Boolean(state.modules.landingPage && landing.enabled && landing.dashboardEnabled);
    const refreshIntervalSec = Math.max(3, Math.min(30, landing.refreshIntervalSec || 5));
    const audioPolicy = getPublicAudioMonitorPolicy();
    const publicActiveListeners: PublicAudioPublicListener[] = Array.from(publicAudioListeners).map(
      (sub) => ({
        id: sub.id,
        name: sub.listenerName,
        bridgeName: sub.bridgeName,
        startedAt: sub.startedAtIso,
      })
    );
    const publicAudioMonitorInfo = {
      enabled: audioPolicy.enabled,
      timeoutSec: audioPolicy.timeoutSec,
      maxListeners: audioPolicy.maxListeners,
      activeListeners: publicActiveListeners.length,
      requireListenerName: audioPolicy.requireListenerName,
      allowedBridgeIds: audioPolicy.allowedBridgeIds,
      allowedBridges: audioPolicy.allowedBridges,
      listeners: publicActiveListeners,
    };
    const publicWeatherAlerts = weatherAlertsEngine?.getPublicDashboardAlerts() ?? [];

    if (!isEnabled) {
      const empty: PublicDashboardResponse = {
        enabled: false,
        polledAt: new Date().toISOString(),
        mode: hostEnv.mode,
        refreshIntervalSec,
        bridges: [],
        heard: [],
        aslNodes: [],
        reflectors: [],
        publicAudioMonitor: {
          enabled: false,
          timeoutSec: audioPolicy.timeoutSec,
          maxListeners: audioPolicy.maxListeners,
          activeListeners: 0,
          requireListenerName: audioPolicy.requireListenerName,
          allowedBridgeIds: [],
          listeners: [],
        },
        weatherAlerts: [],
      };
      res.json(empty);
      return;
    }

    const now = Date.now();
    if (publicDashboardCache && publicDashboardCache.expiresAt > now) {
      res.json({
        ...publicDashboardCache.payload,
        publicAudioMonitor: publicAudioMonitorInfo,
        weatherAlerts: publicWeatherAlerts,
      });
      return;
    }

    try {
      if (landing.showLiveBridges) {
        publicDashboardActiveUntil = Date.now() + 30_000;
        ensureUsrpScopeTapRunning();
      }
      const telemetry = buildTelemetrySnapshot();
      const telemetryById = new Map(telemetry.map((t) => [t.bridgeId, t]));
      const allowedAudioSet = new Set(audioPolicy.allowedBridgeIds);

      const bridges: PublicDashboardBridge[] = landing.showLiveBridges
        ? state.bridges
            .filter((b) => b.enabled !== false)
            .map((b) => {
              const st = telemetryById.get(b.id);
              return {
                id: b.id,
                name: b.name || b.mode,
                mode: b.mode,
                state: st?.state ?? 'idle',
                activeCallsign: st?.activeCallsign ?? null,
                activeTalkgroup: st?.activeTalkgroup || b.talkgroupLabel || b.talkgroup || null,
                activeDurationSec: st?.streamDurationSec ?? 0,
                rxLevelDb: st?.rxLevelDb ?? -60,
                txLevelDb: st?.txLevelDb ?? -60,
                audioMonitorAllowed: audioPolicy.enabled && allowedAudioSet.has(b.id),
              };
            })
        : [];

      const heard: PublicDashboardHeard[] = landing.showLastHeard
        ? state.heard.slice(0, 30).map((h) => ({
            id: h.id,
            timestamp: h.timestamp,
            callsign: h.callsign,
            mode: h.mode,
            target: h.talkgroup,
            durationSec: h.durationSec,
            bridgeName: h.bridgeName,
          }))
        : [];

      let aslNodes: PublicDashboardAslNode[] = [];
      if (landing.showAslConnections) {
        const localNodes = getAllStarNodes(state.allstar);
        const nodeNums = localNodes
          .map((n) => n.nodeNumber.replace(/\D/g, '').trim())
          .filter((n) => /^\d{1,7}$/.test(n));
        if (nodeNums.length === 0 && /^\d{1,7}$/.test(state.allstar.nodeNumber.trim())) {
          nodeNums.push(state.allstar.nodeNumber.trim());
        }
        const reports = nodeNums.length > 0 ? await collectLocalAslStatusForNodes(nodeNums) : [];
        aslNodes = reports.map((rep) => ({
          nodeNumber: rep.nodeNumber,
          label: rep.label || `Node ${rep.nodeNumber}`,
          connectedCount: rep.connectedNodes.length,
          connectedNodes: rep.connectedNodes.map((peer) => ({
            nodeNumber: peer.nodeNumber,
            direction: peer.direction || '',
            mode: peer.mode || '',
            elapsed: peer.elapsed || '',
          })),
        }));
      }

      let reflectors: PublicDashboardReflector[] = [];
      if (landing.showReflectors && state.reflectors.length > 0) {
        const logScan = scanAllReflectorDashboardLogs(state.reflectors);
        reflectors = state.reflectors.map((ref) => {
          const serviceUnit = getReflectorServiceUnit(ref);
          const svc = state.services.find((s) => s.unit === serviceUnit);
          const activity = logScan.byReflectorId.get(ref.id);
          const status: 'running' | 'stopped' | 'error' =
            svc?.status === 'running'
              ? 'running'
              : svc?.status === 'error'
              ? 'error'
              : 'stopped';
          const clients = (activity?.clients ?? [])
            .map((c) => c.callsign?.trim())
            .filter((c): c is string => Boolean(c));
          return {
            id: ref.id,
            label: ref.label,
            type: ref.type,
            port: ref.port,
            status,
            connectedCount: clients.length,
            connectedClients: clients.slice(0, 32),
            activeCallsign: activity?.activeTransmission?.callsign ?? null,
            lastHeard: (activity?.lastHeard ?? []).slice(0, 10).map((lh) => ({
              callsign: lh.callsign,
              target: lh.target ?? undefined,
              timestamp: lh.startedAt,
              durationSec: lh.durationSec ?? undefined,
            })),
          };
        });
      }

      const payload: PublicDashboardResponse = {
        enabled: true,
        polledAt: new Date().toISOString(),
        mode: hostEnv.mode,
        refreshIntervalSec,
        bridges,
        heard,
        aslNodes,
        reflectors,
        publicAudioMonitor: publicAudioMonitorInfo,
        weatherAlerts: publicWeatherAlerts,
      };
      publicDashboardCache = { expiresAt: now + 2000, payload };
      res.json(payload);
    } catch {
      res.status(500).json({ error: 'Unable to poll public dashboard telemetry.' });
    }
  });

  // Public Dashboard RX-Only Audio Stream (unauthenticated, opt-in allowlisted bridges, shared tap, hard timeout & listener cap)
  app.get('/api/public/audio-stream/:bridgeId', (req, res) => {
    if (IS_DEMO_MODE) {
      res.status(403).json({
        error: 'Live RX audio streams are disabled in Live Demo Mode.',
      });
      return;
    }
    const bridgeId = String(req.params.bridgeId ?? '').trim();
    if (!/^[a-zA-Z0-9_-]{1,64}$/.test(bridgeId)) {
      res.status(400).json({ error: 'Invalid bridge identifier.' });
      return;
    }

    const policy = getPublicAudioMonitorPolicy();
    if (!policy.enabled || !policy.allowedBridgeIds.includes(bridgeId)) {
      res.status(403).json({ error: 'Public RX audio monitoring is not enabled for this bridge.' });
      return;
    }

    const bridge = state.bridges.find((b) => b.id === bridgeId && b.enabled !== false);
    if (!bridge) {
      res.status(404).json({ error: 'Bridge is unavailable.' });
      return;
    }

    if (process.platform !== 'linux') {
      res.status(503).json({
        error: 'Live RX audio monitoring is only available on the Linux Debian host.',
      });
      return;
    }

    const clientIp = extractNormalizedClientIp(req);
    const rawListenerName = sanitizePublicListenerName(req.query.listener);
    if (policy.requireListenerName && !rawListenerName) {
      res.status(400).json({
        error: 'Please enter your Callsign or Name before listening.',
      });
      return;
    }
    const listenerName = rawListenerName || 'Anonymous';

    const matchedBlock = findMatchingPublicAudioBlock(clientIp, listenerName);
    if (matchedBlock) {
      res.status(403).json({
        error: 'Access to the public audio monitor has been restricted by the station administrator.',
      });
      return;
    }

    if (publicAudioListeners.size >= policy.maxListeners) {
      res.status(429).json({
        error: `Public audio monitor listener limit reached (${policy.maxListeners} active). Please try again shortly.`,
      });
      return;
    }

    let activeFromIp = 0;
    for (const sub of publicAudioListeners) {
      if (sub.clientIp === clientIp) activeFromIp += 1;
    }
    if (activeFromIp >= MAX_PUBLIC_AUDIO_PER_IP) {
      res.status(429).json({
        error: 'Maximum concurrent public audio streams reached for this device.',
      });
      return;
    }

    const diskUsrpPorts = readLiveAnalogBridgeUsrpPorts(bridge);
    const ports = Array.from(new Set([bridge.usrpRxPort, bridge.usrpTxPort, ...diskUsrpPorts]))
      .filter((p) => Number.isInteger(p) && p > 0 && p <= 65535)
      .map(String);

    if (ports.length === 0) {
      res.status(503).json({ error: 'Bridge audio tap is not configured.' });
      return;
    }

    req.setTimeout(0);
    res.setTimeout(0);

    let channel = publicAudioChannels.get(bridge.id);
    if (!channel) {
      const child = spawn('python3', ['-u', '-c', USRP_AUDIO_TAP_PYTHON, ...ports], {
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      const markChannelReady = (ch: PublicBridgeAudioChannel) => {
        if (ch.ready) return;
        ch.ready = true;
        clearTimeout(ch.readyTimer);
        for (const sub of Array.from(ch.subscribers)) {
          sub.beginStream();
        }
      };
      const createdChannel: PublicBridgeAudioChannel = {
        bridgeId: bridge.id,
        child,
        ready: false,
        readyTimer: setTimeout(() => {
          if (!child.killed) {
            markChannelReady(createdChannel);
          }
        }, 1500),
        stderrBuf: '',
        subscribers: new Set<PublicAudioSubscriber>(),
      };
      publicAudioChannels.set(bridge.id, createdChannel);
      channel = createdChannel;

      child.stdout.on('data', (chunk: Buffer) => {
        markChannelReady(createdChannel);
        updateLiveTapTelemetryFromPcm(bridge.id, chunk);
        for (const sub of Array.from(createdChannel.subscribers)) {
          if (sub.res.writableEnded || sub.res.destroyed) {
            sub.cleanup();
            continue;
          }
          if (!sub.headersSent) {
            sub.beginStream();
          }
          // Skip frame for slow/stalled public clients to bound memory
          if (sub.res.writableLength > 65536) continue;
          try {
            sub.res.write(chunk);
          } catch {
            sub.cleanup();
          }
        }
      });

      child.stderr.on('data', (chunk: Buffer) => {
        const text = chunk.toString('utf8');
        for (const rawLine of text.split(/\r?\n/)) {
          const line = rawLine.trim();
          if (!line) continue;
          if (line === 'READY') {
            markChannelReady(createdChannel);
            continue;
          }
          if (line.startsWith('FIRST_PKT ')) continue;
          createdChannel.stderrBuf = `${createdChannel.stderrBuf}${line}\n`.slice(-600);
        }
      });

      child.on('error', (err) => {
        clearTimeout(createdChannel.readyTimer);
        appendLog(
          getAnalogBridgeUnitName(bridge),
          'WARN',
          `Public RX audio tap failed to start: ${err.message}`
        );
        for (const sub of Array.from(createdChannel.subscribers)) {
          if (!sub.headersSent) {
            sub.failBeforeStream('Live audio stream is currently unavailable on this server.');
          } else {
            sub.cleanup();
          }
        }
        teardownPublicAudioChannel(bridge.id);
      });

      child.on('close', (code) => {
        clearTimeout(createdChannel.readyTimer);
        const errText = createdChannel.stderrBuf.trim();
        if (code && code !== 0 && errText) {
          appendLog(
            getAnalogBridgeUnitName(bridge),
            'WARN',
            `Public RX audio tap exited (${code}): ${errText.slice(0, 180)}`
          );
        }
        for (const sub of Array.from(createdChannel.subscribers)) {
          if (!sub.headersSent) {
            sub.failBeforeStream('Live RX audio stream is currently unavailable on this server.');
          } else {
            sub.cleanup();
          }
        }
        if (publicAudioChannels.get(bridge.id) === createdChannel) {
          publicAudioChannels.delete(bridge.id);
        }
      });
    }

    let cleanedUp = false;
    const activeChannel = channel;
    const startedAtMs = Date.now();
    const startedAtIso = new Date(startedAtMs).toISOString();
    const expiresAtIso = new Date(startedAtMs + policy.timeoutSec * 1000).toISOString();
    const subscriberId = `${startedAtMs.toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    const bridgeDisplayName = bridge.name || bridge.mode;

    let sessionLogEntry: PublicAudioLogEntry | null = null;
    const finalizeSessionLog = (reason: PublicAudioEndReason) => {
      if (!sessionLogEntry) return;
      if (sessionLogEntry.disconnectedAt) return;
      const endedAtMs = Date.now();
      sessionLogEntry.disconnectedAt = new Date(endedAtMs).toISOString();
      sessionLogEntry.durationSec = Math.max(1, Math.round((endedAtMs - startedAtMs) / 1000));
      sessionLogEntry.status = reason;
      persistPublicAudioAdminStore();
    };

    const subscriber: PublicAudioSubscriber = {
      id: subscriberId,
      bridgeId: bridge.id,
      bridgeName: bridgeDisplayName,
      listenerName,
      clientIp,
      startedAtMs,
      startedAtIso,
      expiresAtIso,
      res,
      timeoutSec: policy.timeoutSec,
      headersSent: false,
      timeoutHandle: null,
      beginStream: () => {
        if (cleanedUp || subscriber.headersSent || res.writableEnded || res.destroyed) return;
        subscriber.headersSent = true;
        sessionLogEntry = {
          id: subscriberId,
          name: listenerName,
          ip: clientIp,
          bridgeId: bridge.id,
          bridgeName: bridgeDisplayName,
          connectedAt: startedAtIso,
          disconnectedAt: null,
          durationSec: 0,
          status: 'active',
        };
        publicAudioAdminStore.logs.unshift(sessionLogEntry);
        persistPublicAudioAdminStore();

        req.socket?.setNoDelay(true);
        res.socket?.setNoDelay(true);
        res.setHeader('Content-Type', 'application/octet-stream');
        res.setHeader('Cache-Control', 'no-cache, no-transform');
        res.setHeader('X-Accel-Buffering', 'no');
        res.setHeader('X-Audio-Format', 'pcm_s16le');
        res.setHeader('X-Audio-Sample-Rate', '8000');
        res.setHeader('X-Audio-Mode', 'public-rx-only');
        res.setHeader('X-Audio-Timeout-Sec', String(subscriber.timeoutSec));
        res.flushHeaders();
        res.write(Buffer.alloc(320));
        subscriber.timeoutHandle = setTimeout(() => {
          subscriber.cleanup('timeout');
        }, subscriber.timeoutSec * 1000);
      },
      failBeforeStream: (message: string) => {
        if (cleanedUp) return;
        cleanedUp = true;
        if (subscriber.timeoutHandle) clearTimeout(subscriber.timeoutHandle);
        publicAudioListeners.delete(subscriber);
        activeChannel.subscribers.delete(subscriber);
        finalizeSessionLog('disconnected');
        if (!subscriber.headersSent && !res.writableEnded && !res.destroyed) {
          res.status(503).json({ error: message });
        } else if (!res.writableEnded && !res.destroyed) {
          try {
            res.end();
          } catch {
            // Ignore write errors on closing stream
          }
        }
        if (activeChannel.subscribers.size === 0) {
          teardownPublicAudioChannel(bridge.id);
        }
      },
      cleanup: (reason: PublicAudioEndReason = 'disconnected') => {
        if (cleanedUp) return;
        cleanedUp = true;
        if (subscriber.timeoutHandle) clearTimeout(subscriber.timeoutHandle);
        publicAudioListeners.delete(subscriber);
        activeChannel.subscribers.delete(subscriber);
        finalizeSessionLog(reason);
        if (!res.writableEnded && !res.destroyed) {
          try {
            res.end();
          } catch {
            // Ignore write errors on closing stream
          }
        }
        if (activeChannel.subscribers.size === 0) {
          teardownPublicAudioChannel(bridge.id);
        }
      },
    };

    publicAudioListeners.add(subscriber);
    activeChannel.subscribers.add(subscriber);

    if (activeChannel.ready) {
      subscriber.beginStream();
    }

    req.on('close', () => subscriber.cleanup('disconnected'));
    res.on('close', () => subscriber.cleanup('disconnected'));
    res.on('error', () => subscriber.cleanup('disconnected'));
  });

  app.post('/api/auth/setup', (req, res) => {
    if (IS_DEMO_MODE) {
      res.status(403).json({
        error: 'Account creation is disabled in Live Demo Mode. Use the Live Demo sign-in button instead.',
      });
      return;
    }
    const envPassword = (process.env.DVSWITCH_ADMIN_PASSWORD ?? '').trim();
    const storedUsers = loadUsersFile(USERS_FILE);
    if (envPassword.length > 0 || storedUsers.length > 0) {
      res.status(409).json({
        error: 'Admin login is already configured. Please sign in instead.',
      });
      return;
    }

    const body = req.body as { username?: unknown; password?: unknown };
    const rawUser = typeof body?.username === 'string' ? body.username.trim() : 'admin';
    const username = rawUser || 'admin';
    const password = typeof body?.password === 'string' ? body.password : '';

    const userErr = validateUsername(username);
    if (userErr) {
      res.status(400).json({ error: userErr });
      return;
    }
    const passErr = validatePassword(password);
    if (passErr) {
      res.status(400).json({ error: passErr });
      return;
    }

    try {
      const created = addUser(USERS_FILE, username, password, 'admin', {
        status: 'active',
        allowAllNodes: true,
      });
      state.auth = null;
      persistState();

      const token = createSession(created.username, created.role, 'store', {
        allowedNodes: created.allowedNodes,
        allowAllNodes: created.allowAllNodes,
        allowWeatherAlerts: created.allowWeatherAlerts,
        weatherAllowAllNodes: created.weatherAllowAllNodes,
        weatherAllowedNodes: created.weatherAllowedNodes,
        passwordHash: created.passwordHash,
      });
      appendLog('mmdvm_bridge.service', 'INFO', `Initialized console admin account (${created.username})`);
      res.status(201).json({
        token,
        username: created.username,
        role: created.role,
        allowedNodes: created.allowedNodes,
        allowAllNodes: created.allowAllNodes,
        allowWeatherAlerts: created.allowWeatherAlerts,
        weatherAllowAllNodes: created.weatherAllowAllNodes,
        weatherAllowedNodes: created.weatherAllowedNodes,
        stationConfigured: isStationConfigured(state.station, isDvswitchInstalled()),
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to create admin account.' });
    }
  });

  app.post('/api/auth/login', (req, res) => {
    if (IS_DEMO_MODE) {
      res.status(403).json({
        error: 'Operator credential login is disabled in Live Demo Mode. Use the Enter Live Demo button instead.',
      });
      return;
    }
    const clientKey = req.ip || req.socket.remoteAddress || 'unknown';
    if (isLoginRateLimited(clientKey)) {
      res.status(429).json({
        error: 'Too many failed sign-in attempts. Wait a few minutes and try again.',
      });
      return;
    }

    const body = req.body as { username?: unknown; password?: unknown };
    const username = typeof body?.username === 'string' ? body.username.trim() : '';
    const password = typeof body?.password === 'string' ? body.password : '';

    if (!username || !password) {
      res.status(400).json({ error: 'Username and password are required.' });
      return;
    }

    const envPassword = (process.env.DVSWITCH_ADMIN_PASSWORD ?? '').trim();
    const envUser = (process.env.DVSWITCH_ADMIN_USER ?? '').trim() || 'admin';

    // Env-managed admin credentials take precedence for the configured env admin username
    if (envPassword.length > 0 && username.toLowerCase() === envUser.toLowerCase()) {
      if (!verifyEnvPassword(password, envPassword)) {
        recordLoginFailure(clientKey);
        res.status(401).json({ error: 'Invalid username or password.' });
        return;
      }
      clearLoginFailures(clientKey);
      const token = createSession(envUser, 'admin', 'env', {
        allowAllNodes: true,
        allowWeatherAlerts: true,
        weatherAllowAllNodes: true,
      });
      res.json({
        token,
        username: envUser,
        role: 'admin',
        allowedNodes: [],
        allowAllNodes: true,
        allowWeatherAlerts: true,
        weatherAllowAllNodes: true,
        weatherAllowedNodes: [],
        stationConfigured: isStationConfigured(state.station, isDvswitchInstalled()),
      });
      return;
    }

    const storedUsers = loadUsersFile(USERS_FILE);
    if (storedUsers.length === 0 && envPassword.length === 0) {
      res.status(409).json({
        error: 'Admin account has not been initialized yet. Create your admin account first.',
      });
      return;
    }

    const matchedUser = findUserByUsername(storedUsers, username);
    if (!matchedUser || !verifyPassword(password, matchedUser.passwordHash)) {
      recordLoginFailure(clientKey);
      res.status(401).json({ error: 'Invalid username or password.' });
      return;
    }

    if (matchedUser.status === 'disabled') {
      res.status(403).json({ error: 'This user account has been disabled by an administrator.' });
      return;
    }

    clearLoginFailures(clientKey);
    const token = createSession(matchedUser.username, matchedUser.role, 'store', {
      allowedNodes: matchedUser.allowedNodes,
      allowAllNodes: matchedUser.allowAllNodes,
      allowWeatherAlerts: matchedUser.allowWeatherAlerts,
      weatherAllowAllNodes: matchedUser.weatherAllowAllNodes,
      weatherAllowedNodes: matchedUser.weatherAllowedNodes,
      passwordHash: matchedUser.passwordHash,
    });
    res.json({
      token,
      username: matchedUser.username,
      role: matchedUser.role,
      allowedNodes: matchedUser.allowedNodes,
      allowAllNodes: matchedUser.allowAllNodes,
      allowWeatherAlerts: matchedUser.allowWeatherAlerts,
      weatherAllowAllNodes: matchedUser.weatherAllowAllNodes,
      weatherAllowedNodes: matchedUser.weatherAllowedNodes,
      stationConfigured: isStationConfigured(state.station, isDvswitchInstalled()),
    });
  });

  // One-click Demo Login (strictly gated on server-side DEMO_MODE=true)
  app.post('/api/auth/demo', (req, res) => {
    if (!IS_DEMO_MODE) {
      res.status(404).json({ error: 'Live Demo Mode is not enabled on this server.' });
      return;
    }
    const clientKey = extractNormalizedClientIp(req);
    if (checkAndRecordDemoLoginRateLimit(clientKey)) {
      res.status(429).json({
        error: 'Too many demo sessions requested from this address. Wait a few minutes and try again.',
      });
      return;
    }
    const token = createSession('demo', 'admin', 'demo', {
      allowAllNodes: true,
      allowWeatherAlerts: true,
      weatherAllowAllNodes: true,
    });
    res.json({
      token,
      username: 'demo',
      role: 'admin',
      allowedNodes: [],
      allowAllNodes: true,
      allowWeatherAlerts: true,
      weatherAllowAllNodes: true,
      weatherAllowedNodes: [],
      stationConfigured: true,
      demoMode: true,
    });
  });

  app.post('/api/auth/logout', (req, res) => {
    const token = extractBearerToken(req);
    if (token) {
      activeSessions.delete(token);
      remoteControlHandle?.revokeSessionsForAdminToken(token);
    }
    res.json({ ok: true });
  });

  // Require valid Bearer session for all remaining /api/* routes (except Pairing-Token Satellite sync routes)
  // and restrict Announcement Manager accounts strictly to /api/announcements/* & /api/auth/*.
  app.use('/api', (req, res, next) => {
    if (
      req.path === '/announcements/sync/heartbeat' ||
      req.path === '/announcements/sync/manifest' ||
      req.path.startsWith('/announcements/sync/audio/')
    ) {
      if (IS_DEMO_MODE) {
        res.status(403).json({
          error: 'Live Demo Mode: Satellite synchronization endpoints are disabled in the public sandbox.',
        });
        return;
      }
      next();
      return;
    }
    const session = getSessionFromRequest(req);
    if (!session) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    if (
      session.role === 'announcement_manager' &&
      !req.path.startsWith('/announcements/') &&
      !(req.path.startsWith('/weather-alerts/') && session.allowWeatherAlerts) &&
      !req.path.startsWith('/auth/') &&
      req.path !== '/system/health'
    ) {
      res.status(403).json({
        error:
          'Forbidden: Your account is restricted to permitted Announcement Manager' +
          (session.allowWeatherAlerts ? ' and Weather Alerts' : '') +
          ' endpoints.',
      });
      return;
    }

    // Hard server-side Live Demo Mode read-only sandbox firewall
    if (IS_DEMO_MODE) {
      const p = req.path;
      const m = req.method.toUpperCase();

      // Block host-exposing panels even on GET
      if (
        p.startsWith('/file-manager') ||
        p.startsWith('/backup') ||
        p.startsWith('/remote-control')
      ) {
        res.status(403).json({
          error: 'Live Demo Mode: File Manager, Backups, and Remote Control tunnels are disabled in the public sandbox.',
        });
        return;
      }

      // Block live UDP/USRP RX audio streams
      if (
        (p.startsWith('/bridges/') && p.endsWith('/audio-stream')) ||
        (p.startsWith('/allstar/nodes/') && p.endsWith('/audio-stream')) ||
        p === '/analog-reflector/audio-stream' ||
        p === '/usrp-client/audio-stream'
      ) {
        res.status(403).json({
          error: 'Live Demo Mode: Live RX audio streaming is disabled in the public sandbox.',
        });
        return;
      }

      // Return synthetic user list on GET /api/users without ever reading USERS_FILE
      if (m === 'GET' && p === '/users') {
        const demoTs = new Date().toISOString();
        res.json({
          users: [
            {
              username: 'demo',
              role: 'admin',
              status: 'active',
              allowedNodes: [],
              allowAllNodes: true,
              allowWeatherAlerts: true,
              weatherAllowAllNodes: true,
              weatherAllowedNodes: [],
              createdAt: demoTs,
              updatedAt: demoTs,
            },
          ],
        });
        return;
      }

      // Block ALL write/action mutations (AllStarLink connect/disconnect, digital TG/reflector tuning, TX/PTT, config/service writes)
      if (m !== 'GET' && m !== 'HEAD' && m !== 'OPTIONS') {
        let demoMessage =
          'Live Demo Mode is a read-only sandbox: configuration, service, and server changes are disabled.';
        if (p.includes('/allstar') || p.includes('/asl')) {
          demoMessage =
            'Live Demo Mode: Connecting to or controlling AllStarLink nodes is disabled in the public sandbox.';
        } else if (
          p.includes('/tx') ||
          p.includes('/ptt') ||
          p.includes('/usrp-tx') ||
          p.includes('/audio')
        ) {
          demoMessage =
            'Live Demo Mode: Live radio transmission (PTT) and audio controls are disabled in the public sandbox.';
        } else if (
          p.includes('/bridges') ||
          p.includes('/reflectors') ||
          p.includes('/analog-reflector') ||
          p.includes('/hosts') ||
          p.includes('/private-hosts')
        ) {
          demoMessage =
            'Live Demo Mode: Connecting to digital talkgroups/reflectors and modifying bridges is disabled in the public sandbox.';
        }
        res.status(403).json({ error: demoMessage, demoMode: true });
        return;
      }
    }

    next();
  });

  // Register User Management (/api/users/*) and Announcement Manager (/api/announcements/*) routes
  const demoSandboxRoot = IS_DEMO_MODE ? path.join(os.tmpdir(), 'dvswitch-demo-sandbox') : __dirname;
  const announcementEngine = registerAnnouncementAndUserRoutes(app, {
    rootDir: demoSandboxRoot,
    usersFile: IS_DEMO_MODE ? path.join(demoSandboxRoot, 'users.json') : USERS_FILE,
    isLiveMode: () => hostEnv.mode === 'live-debian',
    getLocalAllStarConfig: () => state.allstar,
    getLocalBridgeAslNodes: () =>
      state.bridges
        .filter((b) => isLocalAslBridge(b) && b.aslNodeNumber?.trim())
        .map((b) => ({ nodeNumber: b.aslNodeNumber!.trim(), label: b.name })),
    getHostLocalIp: () => hostEnv.localIp,
    getWebGuiPort: () => state.installer.webGuiPort || PORT,
    getTlsInfo: () => ({
      enabled: state.installer.webGuiHttpsEnabled !== false,
      active: tlsRuntime.active,
      httpsPort: tlsRuntime.listeningPort ?? resolveEffectiveHttpsPort(),
    }),
    getSession: (req) => getSessionFromRequest(req),
    revokeUserSessions: (username) => revokeSessionsForUser(username),
    appendConsoleLog: (unit, level, message) => appendLog(unit, level, message),
    onStoreChanged: (reason) => backupEngineHandle?.scheduleAutoBackup(reason),
    onSyncConfigChanged: () => remoteControlHandle?.reconcileTunnelClient(),
    collectLocalAslStatus: (nodeNumbers) => collectLocalAslStatusForNodes(nodeNumbers),
    executeLocalAslAction: (localNode, action, targetNode) =>
      executeLocalAslConnectionAction(localNode, action, targetNode),
    getAslSchedulesForSite: (siteId) =>
      getScheduledConnections().filter((s) => s.siteId === siteId),
    applySyncedAslSchedules: (siteId, siteName, incoming) =>
      applyPrimarySyncedAslSchedules(siteId, siteName, incoming),
  });

  // Register Module 8: SkywarnPlus-NG Weather Alerts (/api/weather-alerts/*) routes
  weatherAlertsEngine = registerWeatherAlertsRoutes(app, {
    rootDir: demoSandboxRoot,
    isLiveMode: () => hostEnv.mode === 'live-debian',
    isDemoMode: () => IS_DEMO_MODE,
    isModuleEnabled: () => state.modules.weatherAlerts !== false,
    getStationIdentity: () => state.station,
    getHostSystemTimezone: () => detectHostSystemTimezone(),
    getLocalAllStarConfig: () => state.allstar,
    getLocalBridgeAslNodes: () =>
      state.bridges
        .filter((b) => isLocalAslBridge(b) && b.aslNodeNumber?.trim())
        .map((b) => ({ nodeNumber: b.aslNodeNumber!.trim(), label: b.name })),
    getAnnouncementsDir: () => announcementEngine.getAnnouncementsDir(),
    synthesizeExternalAudio: (opts) => announcementEngine.synthesizeExternalAudio(opts),
    executeLocalAsteriskPlayback: (nodeNumber, audioFilename, playbackMode) =>
      announcementEngine.executeLocalAsteriskPlayback(nodeNumber, audioFilename, playbackMode),
    getTtsCapabilities: () => announcementEngine.getTtsCapabilities(),
    getSession: (req) => {
      const sess = getSessionFromRequest(req);
      if (!sess) return null;
      return {
        username: sess.username,
        role: sess.role,
        allowWeatherAlerts: sess.allowWeatherAlerts,
        weatherAllowAllNodes: sess.weatherAllowAllNodes,
        weatherAllowedNodes: sess.weatherAllowedNodes,
      };
    },
    appendConsoleLog: (unit, level, message) => appendLog(unit, level, message),
    onConfigChanged: (reason) => backupEngineHandle?.scheduleAutoBackup(reason),
  });

  // Register Module 7: Remote Control (Reverse HTTPS Console & SSH Tunnel) routes (disabled in Demo Mode)
  remoteControlHandle = IS_DEMO_MODE
    ? null
    : registerRemoteControlRoutes(app, {
        rootDir: __dirname,
        isLiveMode: () => hostEnv.mode === 'live-debian',
        isModuleEnabled: () => state.modules.remoteControl !== false,
        getLocalConsoleTarget: () => {
          const wantsHttpsOnly =
            process.env.NODE_ENV === 'production' &&
            isHttpsListenerRequested() &&
            resolveEffectiveHttpsPort() === PORT &&
            tlsRuntime.active;
          return {
            protocol: wantsHttpsOnly ? 'https' : 'http',
            port: PORT,
          };
        },
        getSession: (req) => {
          const sess = getSessionFromRequest(req);
          if (!sess) return null;
          return { username: sess.username, role: sess.role };
        },
        getSessionToken: (req) => extractBearerToken(req),
        isSessionActive: (token) => {
          const sess = activeSessions.get(token);
          if (!sess) return false;
          if (sess.expiresAt <= Date.now()) {
            activeSessions.delete(token);
            return false;
          }
          return sess.role === 'admin';
        },
        authenticateSatelliteToken: (token) => announcementEngine.authenticateSatelliteToken(token),
        getSyncInfo: () => announcementEngine.getRemoteControlSyncInfo(),
        appendConsoleLog: (unit, level, message) => appendLog(unit, level, message),
      });

  // Register Backup & Restore (/api/backups/*) routes (disabled in Demo Mode)
  backupEngineHandle = IS_DEMO_MODE
    ? null
    : registerBackupRoutes(app, {
        rootDir: __dirname,
        stateFile: STATE_FILE,
        usersFile: USERS_FILE,
        deployedConfigDir: DEPLOYED_CONFIG_DIR,
        isLiveMode: () => hostEnv.mode === 'live-debian',
    getStationCallsign: () => state.station.callsign,
    getSession: (req) => getSessionFromRequest(req),
    appendConsoleLog: (unit, level, message) => appendLog(unit, level, message),
    onAnnouncementsRestored: () => {
      announcementEngine.reloadFromDisk();
      weatherAlertsEngine?.reloadFromDisk();
      pbxEngine?.reloadFromDisk();
    },
    onStateRestored: async (restoredScopes) => {
      const reloadedServices: string[] = [];
      const warnings: string[] = [];
      if (restoredScopes.includes('dvswitch-console')) {
        const reloaded = loadState();
        Object.assign(state, reloaded);
        refreshHostEnv();
        syncQx18bAslNode();
        syncAnalogBridgeServices();
      }
      if (hostEnv.mode === 'live-debian') {
        if (restoredScopes.includes('dvswitch')) {
          try {
            const dep = await deployAllConfigurations(true);
            reloadedServices.push(...dep.restartedServices);
            warnings.push(...dep.warnings);
          } catch (err) {
            warnings.push(`DVSwitch reload warning: ${(err as Error).message}`);
          }
          if (state.analogReflector?.enableAtBoot || fs.existsSync('/opt/Analog_Reflector')) {
            try {
              const arDep = await deployAnalogReflectorConfiguration(true);
              reloadedServices.push(...arDep.restartedServices);
              warnings.push(...arDep.warnings);
            } catch (err) {
              warnings.push(`Analog_Reflector reload warning: ${(err as Error).message}`);
            }
          }
        }
        if (restoredScopes.includes('allstarlink')) {
          try {
            const asl = await deployAllStarConfigurations(true);
            reloadedServices.push(...asl.restartedServices);
            warnings.push(...asl.warnings);
          } catch (err) {
            warnings.push(`AllStarLink reload warning: ${(err as Error).message}`);
          }
        }
        try {
          await refreshLiveSystemdStatus();
        } catch {
          // Non-fatal
        }
      }
      return {
        reloadedServices: Array.from(new Set(reloadedServices)),
        warnings,
      };
    },
    inspectHostServices: async () => {
      const pkgStatus = await inspectManagedPackages(false);
      const installedComponentKeys = new Set(
        pkgStatus.packages.filter((p) => p.installed).map((p) => p.key)
      );
      const ttsStatus = await announcementEngine.getEngineStatus();
      return {
        installedComponentKeys,
        piperInstalled: Boolean(ttsStatus.piperInstalled || (!isLiveRoot() && ttsStatus.readyForLiveTts)),
        installedVoices: announcementEngine.getInstalledVoiceNames(),
        isVoiceInCatalog: (modelName: string) => announcementEngine.isVoiceInOfficialCatalog(modelName),
      };
    },
    installMissingComponent: async (componentKey, pushLog) => {
      if (componentKey === 'piper-tts') {
        const res = await announcementEngine.installPiperEngine(pushLog);
        return { ok: res.ok, error: res.error };
      }
      const comp = MANAGED_COMPONENT_MAP.get(componentKey);
      if (!comp) {
        return { ok: false, error: `Unknown component "${componentKey}"` };
      }
      const code = await executeSingleComponentAction(comp, 'install', pushLog);
      return code === 0 ? { ok: true } : { ok: false, error: `Installer exited with code ${code}` };
    },
    installMissingVoice: async (modelName, pushLog) => {
      return announcementEngine.installOfficialVoice(modelName, pushLog);
    },
  });

  // --------------------------------------------------------------------------
  // Station Lookup Helpers (RadioID DMR/NXDN + Zippopotam Zip -> Grid Square)
  // --------------------------------------------------------------------------
  app.get('/api/lookup/callsign/:callsign', async (req, res) => {
    const clean = String(req.params.callsign ?? '')
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '');
    if (!/^[A-Z0-9]{3,10}$/.test(clean)) {
      res.status(400).json({ error: 'Enter a valid amateur radio callsign (3–10 alphanumeric characters).' });
      return;
    }

    interface RadioIdRow {
      id?: number | string;
      callsign?: string;
      fname?: string;
      surname?: string;
      name?: string;
      city?: string;
      state?: string;
      country?: string;
    }

    const fetchRadioId = async (kind: 'dmr' | 'nxdn'): Promise<CallsignRadioIdEntry[]> => {
      const endpoint =
        kind === 'dmr'
          ? `https://radioid.net/api/dmr/user/?callsign=${encodeURIComponent(clean)}`
          : `https://radioid.net/api/nxdn/user/?callsign=${encodeURIComponent(clean)}`;
      const response = await fetch(endpoint, {
        headers: { Accept: 'application/json', 'User-Agent': 'DVSwitch-Console/1.0' },
        signal: AbortSignal.timeout(8000),
      });
      if (!response.ok) return [];
      const data = (await response.json()) as { results?: RadioIdRow[] };
      if (!Array.isArray(data?.results)) return [];
      const seen = new Set<string>();
      const entries: CallsignRadioIdEntry[] = [];
      for (const row of data.results) {
        const idStr = String(row.id ?? '').replace(/\D/g, '');
        if (!idStr || seen.has(idStr)) continue;
        seen.add(idStr);
        const fullName = [row.fname, row.surname].filter(Boolean).join(' ').trim() || row.name?.trim() || '';
        entries.push({
          id: idStr,
          callsign: String(row.callsign ?? clean).trim().toUpperCase(),
          name: fullName,
          city: String(row.city ?? '').trim(),
          state: String(row.state ?? '').trim(),
          country: String(row.country ?? '').trim(),
        });
      }
      return entries;
    };

    try {
      const [dmrRes, nxdnRes] = await Promise.allSettled([
        fetchRadioId('dmr'),
        fetchRadioId('nxdn'),
      ]);

      const dmrEntries = dmrRes.status === 'fulfilled' ? dmrRes.value : [];
      const nxdnEntries = nxdnRes.status === 'fulfilled' ? nxdnRes.value : [];
      const primary = dmrEntries[0] ?? nxdnEntries[0] ?? null;

      const locationParts = primary
        ? [primary.city, primary.state || primary.country].filter(Boolean)
        : [];

      const payload: CallsignLookupResult = {
        callsign: clean,
        found: dmrEntries.length > 0 || nxdnEntries.length > 0,
        dmrId: dmrEntries[0]?.id ?? null,
        nxdnId: nxdnEntries[0]?.id ?? null,
        dmrEntries,
        nxdnEntries,
        name: primary?.name ?? '',
        city: primary?.city ?? '',
        state: primary?.state ?? '',
        country: primary?.country ?? '',
        location: locationParts.join(', '),
      };
      res.json(payload);
    } catch {
      res.status(502).json({
        error: 'Unable to reach RadioID.net right now. You can still enter your DMR and NXDN IDs manually.',
      });
    }
  });

  app.get('/api/lookup/zipcode', async (req, res) => {
    const rawZip = typeof req.query.zip === 'string' ? req.query.zip.trim() : '';
    const rawCountry =
      typeof req.query.country === 'string' ? req.query.country.trim().toLowerCase() : 'us';

    if (!/^[A-Za-z0-9 -]{3,12}$/.test(rawZip)) {
      res.status(400).json({ error: 'Enter a valid postal / ZIP code (e.g. 06111 or 90210).' });
      return;
    }
    if (!/^[a-z]{2}$/.test(rawCountry)) {
      res.status(400).json({ error: 'Country must be a 2-letter ISO code (e.g. us, ca, gb).' });
      return;
    }

    // For Canadian postal codes, Zippopotam indexes by the 3-char FSA prefix (e.g. K1A)
    const normalizedZip =
      rawCountry === 'ca' ? rawZip.replace(/\s+/g, '').slice(0, 3).toUpperCase() : rawZip;

    try {
      const endpoint = `https://api.zippopotam.us/${rawCountry}/${encodeURIComponent(normalizedZip)}`;
      const response = await fetch(endpoint, {
        headers: { Accept: 'application/json', 'User-Agent': 'DVSwitch-Console/1.0' },
        signal: AbortSignal.timeout(8000),
      });
      if (response.status === 404) {
        res.status(404).json({ error: `No location found for postal code "${rawZip}" (${rawCountry.toUpperCase()}).` });
        return;
      }
      if (!response.ok) {
        res.status(502).json({ error: 'Postal code lookup service returned an error.' });
        return;
      }

      const data = (await response.json()) as {
        'post code'?: string;
        country?: string;
        places?: Array<{
          'place name'?: string;
          longitude?: string;
          latitude?: string;
          state?: string;
          'state abbreviation'?: string;
        }>;
      };

      const place = Array.isArray(data.places) ? data.places[0] : undefined;
      if (!place) {
        res.status(404).json({ error: `No coordinates available for postal code "${rawZip}".` });
        return;
      }

      const lat = Number(place.latitude);
      const lon = Number(place.longitude);
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
        res.status(502).json({ error: 'Postal lookup returned invalid coordinates.' });
        return;
      }

      const city = String(place['place name'] ?? '').trim();
      const region = String(place['state abbreviation'] || place.state || '').trim();
      const location = [city, region || data.country || ''].filter(Boolean).join(', ');
      const gridSquare = latLonToGridSquare(lat, lon);
      const timezone = await resolveTimezoneFromCoordinates(lat, lon, rawCountry, region);

      const payload: ZipLookupResult = {
        zipCode: rawZip,
        country: rawCountry.toUpperCase(),
        placeName: city,
        state: region,
        location,
        latitude: Number(lat.toFixed(4)),
        longitude: Number(lon.toFixed(4)),
        gridSquare,
        timezone,
      };
      res.json(payload);
    } catch {
      res.status(502).json({
        error: 'Unable to reach postal code lookup service right now. You can enter Grid Square manually.',
      });
    }
  });

  app.get('/api/state', (_req, res) => {
    const dvswitchInstalledNow = isDvswitchInstalled();
    const snapshot: ConsoleSnapshot = {
      host: {
        ...hostEnv,
        dvswitchInstalled: dvswitchInstalledNow,
        systemTimezone: detectHostSystemTimezone(),
        qx18bInstalled: isQx18bComponentInstalled(),
        analogReflectorInstalled: isAnalogReflectorInstalled(),
        dvReflectorsInstalled: isDvReflectorsInstalled(),
        p25ReflectorInstalled: isP25ReflectorInstalled(),
        ysfReflectorInstalled: isYsfReflectorInstalled(),
        nxdnReflectorInstalled: isNxdnReflectorInstalled(),
        tls: buildTlsStatus(),
      },
      station: {
        ...state.station,
        configured: isStationConfigured(state.station, dvswitchInstalledNow),
      },
      bridges: state.bridges,
      allstar: state.allstar,
      allmon3: state.allmon3,
      sa818: state.sa818,
      sa818Radios: state.sa818Radios,
      qx18b: state.qx18b,
      analogReflector: state.analogReflector,
      p25Reflector: state.p25Reflector,
      ysfReflector: state.ysfReflector,
      reflectors: state.reflectors,
      installer: state.installer,
      modules: state.modules,
      sslProxy: state.sslProxy,
      landingPage: state.landingPage,
      demoServer: state.demoServer,
      webPyuc: sanitizeWebPyucConfig(state.webPyuc),
      services: state.services,
      heard: state.heard,
      logs: state.logs,
    };
    res.json(snapshot);
  });

  // --------------------------------------------------------------------------
  // Modular Setup (Modules 1-6), Port-443 Caddy SSL (1.a) & Public Landing Page (1.b)
  // --------------------------------------------------------------------------
  const requireAdminSession = (req: express.Request, res: express.Response): boolean => {
    const session = getSessionFromRequest(req);
    if (!session || session.role !== 'admin') {
      res.status(403).json({ error: 'Administrator privileges required.' });
      return false;
    }
    return true;
  };

  // File & Folder Manager (Advanced Settings) — restricted to authenticated Admins & approved directories
  registerFileManagerRoutes(app, {
    rootDir: __dirname,
    deployedConfigDir: DEPLOYED_CONFIG_DIR,
    isLiveMode: () => hostEnv.mode === 'live-debian',
    requireAdmin: requireAdminSession,
    appendConsoleLog: (unit, level, message) => appendLog(unit, level, message),
  });

  // Caddy / Reverse Proxy & Public Websites Manager (Advanced Settings) — Admin only
  registerCaddySitesRoutes(app, {
    rootDir: __dirname,
    dataDir: __dirname,
    requireAdmin: requireAdminSession,
    appendConsoleLog: (unit, level, message) => appendLog(unit, level, message),
  });

  const getActiveDemoCaddyTarget = () =>
    state.demoServer.enabled && state.demoServer.domain
      ? { domain: state.demoServer.domain, port: state.demoServer.port }
      : null;

  app.get('/api/modules/status', async (req, res) => {
    if (!requireAdminSession(req, res)) return;
    const isLive = hostEnv.mode === 'live-debian';
    const backendPort = Number(process.env.PORT) || PORT || 3000;
    const detection = await detectHostModules(isLive, hostEnv.localIp, backendPort);
    const dashFqdn = state.landingPage.dashboardDomain || undefined;
    res.json({
      modules: state.modules,
      sslProxy: state.sslProxy,
      landingPage: state.landingPage,
      demoServer: state.demoServer,
      detection,
      caddyfilePreview: generateCaddyfile(
        state.sslProxy,
        backendPort,
        dashFqdn,
        getActiveDemoCaddyTarget()
      ),
      recommendedUrl: formatRecommendedSslUrl(state.sslProxy, hostEnv.localIp),
    });
  });

  app.put('/api/modules', (req, res) => {
    if (!requireAdminSession(req, res)) return;
    const prevWebuiSsl = state.modules.webuiSsl;
    const nextModules = sanitizeModulesConfig(req.body, state.modules);
    state.modules = nextModules;
    if (prevWebuiSsl && !nextModules.webuiSsl) {
      state.sslProxy = { ...state.sslProxy, enabled: false };
    } else if (!prevWebuiSsl && nextModules.webuiSsl && state.sslProxy.lastAppliedAt) {
      state.sslProxy = { ...state.sslProxy, enabled: true };
    }
    if (nextModules.existingStackMode) {
      state.installer.initialInstallCompleted = true;
    }
    publicDashboardCache = null;
    persistState('modules-updated');
    remoteControlHandle?.reconcileTunnelClient();
    appendLog(
      'dvswitch-webgui.service',
      'INFO',
      `Updated active modules (SSL443=${nextModules.webuiSsl}, ASL3=${nextModules.asl3}, Bridges=${nextModules.dvswitchAnalogBridges}, Reflectors=${nextModules.dvswitchReflectors}, WeatherAlerts=${nextModules.weatherAlerts}, TTS=${nextModules.ttsAnnouncements}, Sync=${nextModules.masterRemoteSync}, Backup=${nextModules.backupRestore}, RemoteControl=${nextModules.remoteControl}, PBX=${nextModules.pbx})`
    );
    res.json({ ok: true, modules: state.modules, sslProxy: state.sslProxy });
  });

  app.put('/api/landing-page', (req, res) => {
    if (!requireAdminSession(req, res)) return;
    const nextLanding = sanitizeLandingPageConfig(req.body, state.landingPage);
    state.landingPage = nextLanding;
    state.modules.landingPage = nextLanding.enabled;
    publicDashboardCache = null;
    reconcilePublicAudioListeners();
    persistState('landing-page-updated');
    appendLog(
      'dvswitch-webgui.service',
      'INFO',
      `Updated public landing page (${nextLanding.mode} mode, dashboard=${nextLanding.dashboardEnabled}, domain=${nextLanding.dashboardDomain || 'default'})`
    );
    res.json({ ok: true, landingPage: state.landingPage, modules: state.modules });
  });

  // Admin-Only Public Audio Monitor Moderation (Active Listeners with IPs, 5-Day Log, & Blocklist)
  const buildPublicAudioAdminPayload = (): PublicAudioAdminResponse => {
    publicAudioAdminStore.logs = prunePublicAudioLogs(publicAudioAdminStore.logs);
    const nowMs = Date.now();
    const activeById = new Map<string, PublicAudioSubscriber>();
    const activeListeners = Array.from(publicAudioListeners).map((sub) => {
      activeById.set(sub.id, sub);
      return {
        id: sub.id,
        name: sub.listenerName,
        ip: sub.clientIp,
        bridgeId: sub.bridgeId,
        bridgeName: sub.bridgeName,
        startedAt: sub.startedAtIso,
        expiresAt: sub.expiresAtIso,
      };
    });
    const logs = publicAudioAdminStore.logs.slice(0, 500).map((entry) => {
      const live = activeById.get(entry.id);
      if (live) {
        return {
          ...entry,
          status: 'active' as const,
          durationSec: Math.max(0, Math.round((nowMs - live.startedAtMs) / 1000)),
        };
      }
      return entry;
    });
    return {
      retentionDays: PUBLIC_AUDIO_LOG_RETENTION_DAYS,
      activeListeners,
      logs,
      blocked: publicAudioAdminStore.blocked,
    };
  };

  app.get('/api/public-audio/admin', (req, res) => {
    if (!requireAdminSession(req, res)) return;
    res.json(buildPublicAudioAdminPayload());
  });

  app.post('/api/public-audio/disconnect/:listenerId', (req, res) => {
    if (!requireAdminSession(req, res)) return;
    const listenerId = String(req.params.listenerId ?? '').trim();
    let disconnected = false;
    for (const sub of Array.from(publicAudioListeners)) {
      if (sub.id === listenerId) {
        sub.cleanup('kicked');
        disconnected = true;
        break;
      }
    }
    if (!disconnected) {
      res.status(404).json({ error: 'Listener session is no longer active.' });
      return;
    }
    res.json({ ok: true, data: buildPublicAudioAdminPayload() });
  });

  app.post('/api/public-audio/block', (req, res) => {
    if (!requireAdminSession(req, res)) return;
    const adminUsername = getSessionFromRequest(req)?.username || 'admin';
    const body = req.body as { type?: unknown; value?: unknown; reason?: unknown };
    const type = body?.type === 'ip' || body?.type === 'callsign' ? body.type : null;
    if (!type) {
      res.status(400).json({ error: 'Block type must be "ip" or "callsign".' });
      return;
    }

    let value = '';
    if (type === 'ip') {
      const normalized = normalizeClientIp(typeof body.value === 'string' ? body.value : '');
      if (!/^[0-9a-fA-F:.]{3,45}$/.test(normalized) || normalized === 'unknown') {
        res.status(400).json({ error: 'Enter a valid IPv4 or IPv6 address to block.' });
        return;
      }
      value = normalized;
    } else {
      const cleaned = sanitizePublicListenerName(body.value);
      if (!cleaned) {
        res.status(400).json({ error: 'Enter a valid Callsign or Name to block.' });
        return;
      }
      value = cleaned;
    }

    const reason =
      typeof body.reason === 'string'
        ? body.reason.replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, 120)
        : '';

    const exists = publicAudioAdminStore.blocked.some(
      (entry) => entry.type === type && entry.value.toLowerCase() === value.toLowerCase()
    );
    if (!exists) {
      publicAudioAdminStore.blocked.unshift({
        id: `blk-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        type,
        value,
        reason,
        blockedAt: new Date().toISOString(),
        blockedBy: adminUsername,
      });
    }
    persistPublicAudioAdminStore();
    reconcilePublicAudioListeners();
    appendLog(
      'dvswitch-webgui.service',
      'WARN',
      `Blocked public audio ${type} "${value}" (${adminUsername}${reason ? `: ${reason}` : ''})`
    );
    res.status(201).json({ ok: true, data: buildPublicAudioAdminPayload() });
  });

  app.delete('/api/public-audio/block/:blockId', (req, res) => {
    if (!requireAdminSession(req, res)) return;
    const adminUsername = getSessionFromRequest(req)?.username || 'admin';
    const blockId = String(req.params.blockId ?? '').trim();
    const before = publicAudioAdminStore.blocked.length;
    publicAudioAdminStore.blocked = publicAudioAdminStore.blocked.filter((b) => b.id !== blockId);
    if (publicAudioAdminStore.blocked.length === before) {
      res.status(404).json({ error: 'Block entry not found.' });
      return;
    }
    persistPublicAudioAdminStore();
    appendLog(
      'dvswitch-webgui.service',
      'INFO',
      `Removed public audio block entry ${blockId} (${adminUsername})`
    );
    res.json({ ok: true, data: buildPublicAudioAdminPayload() });
  });

  app.delete('/api/public-audio/logs', (req, res) => {
    if (!requireAdminSession(req, res)) return;
    publicAudioAdminStore.logs = publicAudioAdminStore.logs.filter((e) => e.status === 'active');
    persistPublicAudioAdminStore();
    res.json({ ok: true, data: buildPublicAudioAdminPayload() });
  });

  app.get('/api/ssl/caddy/status', async (req, res) => {
    if (!requireAdminSession(req, res)) return;
    const isLive = hostEnv.mode === 'live-debian';
    const backendPort = Number(process.env.PORT) || PORT || 3000;
    const detection = await detectHostModules(isLive, hostEnv.localIp, backendPort);
    const dashFqdn = state.landingPage.dashboardDomain || undefined;
    res.json({
      config: state.sslProxy,
      detection,
      caddyfilePreview: generateCaddyfile(
        state.sslProxy,
        backendPort,
        dashFqdn,
        getActiveDemoCaddyTarget()
      ),
      recommendedUrl: formatRecommendedSslUrl(state.sslProxy, hostEnv.localIp),
    });
  });

  app.put('/api/ssl/caddy/config', (req, res) => {
    if (!requireAdminSession(req, res)) return;
    const nextSsl = sanitizeSslProxyConfig(req.body, state.sslProxy);
    state.sslProxy = nextSsl;
    const backendPort = Number(process.env.PORT) || PORT || 3000;
    const dashFqdn = state.landingPage.dashboardDomain || undefined;
    persistState('ssl-proxy-config-saved');
    res.json({
      ok: true,
      config: state.sslProxy,
      caddyfilePreview: generateCaddyfile(
        state.sslProxy,
        backendPort,
        dashFqdn,
        getActiveDemoCaddyTarget()
      ),
      recommendedUrl: formatRecommendedSslUrl(state.sslProxy, hostEnv.localIp),
    });
  });

  app.post('/api/ssl/caddy/apply', async (req, res) => {
    if (!requireAdminSession(req, res)) return;
    const incoming = sanitizeSslProxyConfig(req.body ?? state.sslProxy, state.sslProxy);
    const isLive = hostEnv.mode === 'live-debian';
    const backendPort = Number(process.env.PORT) || PORT || 3000;
    const dashFqdn = state.landingPage.dashboardDomain || undefined;
    const demoTarget = getActiveDemoCaddyTarget();
    const result = await applyCaddySslConfig(
      incoming,
      isLive,
      hostEnv.localIp,
      backendPort,
      dashFqdn,
      demoTarget
    );
    state.sslProxy = result.config;
    if (result.ok) {
      state.modules = { ...state.modules, webuiSsl: true };
      // Disable legacy :8443 redirect so Caddy port-443 HTTPS is the sole HTTPS entry point
      state.installer = { ...state.installer, webGuiRedirectHttpToHttps: false };
    }
    persistState('ssl-proxy-applied');
    appendLog(
      'dvswitch-webgui.service',
      result.ok ? 'INFO' : 'ERROR',
      result.ok
        ? `Applied Caddy port-443 SSL (${result.config.mode}: ${result.recommendedUrl}${dashFqdn ? ` + https://${dashFqdn}` : ''}${demoTarget ? ` + https://${demoTarget.domain}` : ''})`
        : `Caddy SSL apply failed: ${result.error ?? result.message}`
    );
    res.status(result.ok ? 200 : 400).json({ ...result, modules: state.modules });
  });

  // --------------------------------------------------------------------------
  // Module 1.c: Side-by-Side Live Demo Server (dvswitch-webgui-demo.service)
  // --------------------------------------------------------------------------
  const DEMO_SERVICE_UNIT = 'dvswitch-webgui-demo.service';
  const DEMO_SERVICE_PATH = `/etc/systemd/system/${DEMO_SERVICE_UNIT}`;

  const validateDemoPortCollision = (candidatePort: number): string | null => {
    const livePort = Number(process.env.PORT) || PORT || 3000;
    const liveHttpsPort = resolveEffectiveHttpsPort();
    if (candidatePort === livePort) {
      return `Demo Server port (${candidatePort}) cannot match the live WebGUI HTTP port (${livePort}). Choose a separate port such as 8085.`;
    }
    if (candidatePort === liveHttpsPort) {
      return `Demo Server port (${candidatePort}) cannot match the live WebGUI HTTPS port (${liveHttpsPort}). Choose a separate port such as 8085.`;
    }
    if (candidatePort === 80 || candidatePort === 443) {
      return `Port ${candidatePort} is reserved for Caddy HTTPS reverse proxy. Use an unprivileged port such as 8085.`;
    }
    return null;
  };

  const inspectDemoServerStatus = async (): Promise<DemoServerStatusResponse> => {
    const isLive = hostEnv.mode === 'live-debian';
    const livePort = Number(process.env.PORT) || PORT || 3000;
    const liveHttpsPort = resolveEffectiveHttpsPort();
    const cfg = state.demoServer;
    const appDir = isLive && fs.existsSync('/opt/dvswitch-webgui/server.ts')
      ? '/opt/dvswitch-webgui'
      : __dirname;

    let serviceInstalled = false;
    let serviceStatus: DemoServerStatusResponse['serviceStatus'] = 'not-installed';
    let subState = 'not-installed';
    let pid: number | null = null;
    let uptimeSec = 0;

    if (isLive) {
      serviceInstalled = fs.existsSync(DEMO_SERVICE_PATH);
      if (serviceInstalled) {
        try {
          const { stdout } = await execFileAsync(
            'systemctl',
            [
              'show',
              DEMO_SERVICE_UNIT,
              '--no-pager',
              '--property=ActiveState,SubState,MainPID,ActiveEnterTimestampMonotonic',
            ],
            { timeout: 4000 }
          );
          const props = new Map<string, string>();
          for (const line of stdout.split('\n')) {
            const idx = line.indexOf('=');
            if (idx > 0) props.set(line.slice(0, idx).trim(), line.slice(idx + 1).trim());
          }
          const activeState = props.get('ActiveState') || 'inactive';
          subState = props.get('SubState') || activeState;
          const parsedPid = Number.parseInt(props.get('MainPID') || '0', 10);
          pid = Number.isFinite(parsedPid) && parsedPid > 0 ? parsedPid : null;
          if (activeState === 'active') {
            serviceStatus = 'running';
            const enterMono = Number.parseInt(props.get('ActiveEnterTimestampMonotonic') || '0', 10);
            if (Number.isFinite(enterMono) && enterMono > 0) {
              const bootUptimeSec = Math.floor(os.uptime());
              const enterSec = Math.floor(enterMono / 1_000_000);
              uptimeSec = Math.max(0, bootUptimeSec - enterSec);
            }
          } else if (activeState === 'failed') {
            serviceStatus = 'error';
          } else {
            serviceStatus = 'stopped';
          }
        } catch {
          serviceStatus = 'stopped';
          subState = 'unknown';
        }
      }
    } else {
      serviceInstalled = Boolean(cfg.lastAppliedAt);
      serviceStatus = cfg.enabled && cfg.lastAppliedAt ? 'running' : serviceInstalled ? 'stopped' : 'not-installed';
      subState = serviceStatus === 'running' ? 'workbench-preview' : serviceStatus;
    }

    return {
      config: cfg,
      serviceUnit: DEMO_SERVICE_UNIT,
      serviceInstalled,
      serviceStatus,
      subState,
      pid,
      uptimeSec,
      mode: isLive ? 'live-debian' : 'workbench',
      localIp: hostEnv.localIp,
      livePort,
      liveHttpsPort,
      demoUrl: formatDemoServerUrl(cfg, hostEnv.localIp, Boolean(state.sslProxy.enabled)),
      unitFilePreview: generateDemoServerUnit(cfg, appDir),
      caddyBlockPreview: generateDemoCaddyBlock(cfg),
      manualCommands: generateDemoManualCommands(cfg),
    };
  };

  app.get('/api/demo-server/status', async (req, res) => {
    if (!requireAdminSession(req, res)) return;
    const status = await inspectDemoServerStatus();
    res.json(status);
  });

  app.put('/api/demo-server/config', async (req, res) => {
    if (!requireAdminSession(req, res)) return;
    const { config, error } = sanitizeDemoServerConfig(req.body, state.demoServer);
    if (error) {
      res.status(400).json({ error });
      return;
    }
    const portErr = validateDemoPortCollision(config.port);
    if (portErr) {
      res.status(400).json({ error: portErr });
      return;
    }
    state.demoServer = config;
    persistState('demo-server-config-saved');
    const status = await inspectDemoServerStatus();
    res.json({ ok: true, status });
  });

  app.post('/api/demo-server/apply', async (req, res) => {
    if (!requireAdminSession(req, res)) return;
    const { config, error } = sanitizeDemoServerConfig(req.body ?? state.demoServer, state.demoServer);
    if (error) {
      res.status(400).json({ ok: false, error });
      return;
    }
    const portErr = validateDemoPortCollision(config.port);
    if (portErr) {
      res.status(400).json({ ok: false, error: portErr });
      return;
    }

    const isLive = hostEnv.mode === 'live-debian';
    const appDir = isLive && fs.existsSync('/opt/dvswitch-webgui/server.ts')
      ? '/opt/dvswitch-webgui'
      : __dirname;
    const unitContent = generateDemoServerUnit(config, appDir);
    const steps: string[] = [];

    if (!isLive) {
      try {
        fs.mkdirSync(DEPLOYED_CONFIG_DIR, { recursive: true });
        fs.writeFileSync(path.join(DEPLOYED_CONFIG_DIR, DEMO_SERVICE_UNIT), unitContent, 'utf8');
        steps.push(`Generated ${DEMO_SERVICE_UNIT} preview in deployed-configs/.`);
      } catch {
        steps.push(`Generated ${DEMO_SERVICE_UNIT} preview in memory.`);
      }
      steps.push(
        `Configured DEMO_MODE=true on ${config.bindHost}:${config.port} running as non-root user "${config.runAsUser}".`
      );
      if (config.domain) {
        steps.push(`Prepared Caddy reverse-proxy block for https://${config.domain} -> 127.0.0.1:${config.port}.`);
      }
      steps.push('Workbench mode: skipped live Debian systemctl/UFW execution.');
      state.demoServer = {
        ...config,
        lastAppliedAt: new Date().toISOString(),
        lastError: null,
      };
      persistState('demo-server-applied');
      const status = await inspectDemoServerStatus();
      const payload: DemoServerApplyResult = {
        ok: true,
        message: config.enabled
          ? `Saved Live Demo Server configuration (${status.demoUrl}) and generated systemd unit preview.`
          : 'Saved Live Demo Server configuration (disabled).',
        steps,
        status,
      };
      res.json(payload);
      return;
    }

    try {
      fs.writeFileSync(DEMO_SERVICE_PATH, unitContent, { encoding: 'utf8', mode: 0o644 });
      steps.push(`Wrote hardened systemd unit ${DEMO_SERVICE_PATH} (User=${config.runAsUser}, DEMO_MODE=true, PORT=${config.port}).`);

      await execFileAsync('systemctl', ['daemon-reload'], { timeout: 10000 });
      steps.push('Reloaded systemd daemon.');

      if (config.enabled) {
        await execFileAsync('systemctl', ['enable', DEMO_SERVICE_UNIT], { timeout: 10000 });
        await execFileAsync('systemctl', ['restart', DEMO_SERVICE_UNIT], { timeout: 15000 });
        steps.push(`Enabled and started ${DEMO_SERVICE_UNIT} on ${config.bindHost}:${config.port}.`);

        if (config.openFirewallPort && config.bindHost === '0.0.0.0' && fs.existsSync('/usr/sbin/ufw')) {
          try {
            await execFileAsync(
              '/usr/sbin/ufw',
              ['allow', `${config.port}/tcp`, 'comment', 'DVSwitch Live Demo'],
              { timeout: 10000 }
            );
            steps.push(`Opened UFW TCP port ${config.port} for direct Live Demo access.`);
          } catch {
            steps.push(`Warning: Could not auto-add UFW rule for TCP ${config.port}; check UFW Firewall tab.`);
          }
        }
      } else {
        await execFileAsync('systemctl', ['disable', '--now', DEMO_SERVICE_UNIT], { timeout: 15000 }).catch(() => undefined);
        steps.push(`Stopped and disabled ${DEMO_SERVICE_UNIT}.`);
      }

      state.demoServer = {
        ...config,
        lastAppliedAt: new Date().toISOString(),
        lastError: null,
      };

      // If Caddy Port-443 SSL is active, sync Caddyfile so any demo subdomain routes cleanly over HTTPS
      if (state.sslProxy.enabled && state.sslProxy.host) {
        const backendPort = Number(process.env.PORT) || PORT || 3000;
        const dashFqdn = state.landingPage.dashboardDomain || undefined;
        const caddyRes = await applyCaddySslConfig(
          state.sslProxy,
          true,
          hostEnv.localIp,
          backendPort,
          dashFqdn,
          getActiveDemoCaddyTarget()
        );
        if (caddyRes.ok) {
          steps.push(
            config.enabled && config.domain
              ? `Updated Caddy HTTPS reverse proxy for https://${config.domain} -> 127.0.0.1:${config.port}.`
              : 'Synced Caddy HTTPS reverse proxy configuration.'
          );
        } else {
          steps.push(`Warning: Caddy reverse proxy sync returned: ${caddyRes.error ?? caddyRes.message}`);
        }
      }

      persistState('demo-server-applied');
      appendLog(
        'dvswitch-webgui.service',
        'INFO',
        config.enabled
          ? `Applied Live Demo Server (${DEMO_SERVICE_UNIT} on ${config.bindHost}:${config.port}, user=${config.runAsUser}${config.domain ? `, domain=${config.domain}` : ''})`
          : `Stopped and disabled Live Demo Server (${DEMO_SERVICE_UNIT})`
      );

      const status = await inspectDemoServerStatus();
      const payload: DemoServerApplyResult = {
        ok: true,
        message: config.enabled
          ? `Live Demo Server is running at ${status.demoUrl}`
          : 'Live Demo Server stopped and disabled.',
        steps,
        status,
      };
      res.json(payload);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to apply Live Demo Server.';
      state.demoServer = { ...config, lastError: msg };
      persistState('demo-server-apply-failed');
      appendLog('dvswitch-webgui.service', 'ERROR', `Live Demo Server apply failed: ${msg}`);
      const status = await inspectDemoServerStatus();
      res.status(500).json({ ok: false, message: msg, error: msg, steps, status });
    }
  });

  app.post('/api/demo-server/service/:action', async (req, res) => {
    if (!requireAdminSession(req, res)) return;
    const action = String(req.params.action ?? '').trim().toLowerCase();
    if (action !== 'start' && action !== 'stop' && action !== 'restart' && action !== 'uninstall') {
      res.status(400).json({ ok: false, error: 'Unsupported action. Use start, stop, restart, or uninstall.' });
      return;
    }

    const isLive = hostEnv.mode === 'live-debian';
    if (!isLive) {
      if (action === 'start' || action === 'restart') {
        state.demoServer = {
          ...state.demoServer,
          enabled: true,
          lastAppliedAt: state.demoServer.lastAppliedAt || new Date().toISOString(),
          lastError: null,
        };
      } else if (action === 'stop') {
        state.demoServer = { ...state.demoServer, enabled: false, lastError: null };
      } else if (action === 'uninstall') {
        state.demoServer = { ...state.demoServer, enabled: false, lastAppliedAt: null, lastError: null };
      }
      persistState(`demo-server-${action}`);
      const status = await inspectDemoServerStatus();
      res.json({ ok: true, message: `Demo Server ${action} simulated in workbench mode.`, status });
      return;
    }

    try {
      if (action === 'uninstall') {
        await execFileAsync('systemctl', ['disable', '--now', DEMO_SERVICE_UNIT], { timeout: 15000 }).catch(() => undefined);
        if (fs.existsSync(DEMO_SERVICE_PATH)) {
          fs.unlinkSync(DEMO_SERVICE_PATH);
        }
        await execFileAsync('systemctl', ['daemon-reload'], { timeout: 10000 });
        state.demoServer = { ...state.demoServer, enabled: false, lastAppliedAt: null, lastError: null };
      } else {
        if (!fs.existsSync(DEMO_SERVICE_PATH)) {
          res.status(400).json({
            ok: false,
            error: 'Live Demo Server is not installed yet. Click "Install & Apply Live Demo Server" first.',
          });
          return;
        }
        await execFileAsync('systemctl', [action, DEMO_SERVICE_UNIT], { timeout: 15000 });
        state.demoServer = {
          ...state.demoServer,
          enabled: action !== 'stop',
          lastError: null,
        };
      }
      persistState(`demo-server-${action}`);
      appendLog('dvswitch-webgui.service', 'INFO', `Live Demo Server service action "${action}" completed.`);
      const status = await inspectDemoServerStatus();
      res.json({ ok: true, message: `Live Demo Server ${action} completed.`, status });
    } catch (err) {
      const msg = err instanceof Error ? err.message : `Failed to ${action} Live Demo Server.`;
      res.status(500).json({ ok: false, error: msg });
    }
  });

  // --------------------------------------------------------------------------
  // UFW Firewall Checker & Rule Updater (Admin Only)
  // --------------------------------------------------------------------------
  const buildUfwStateInput = () => ({
    modules: state.modules,
    sslProxy: state.sslProxy,
    installer: state.installer,
    allstar: state.allstar,
    bridges: state.bridges,
    reflectors: state.reflectors,
    analogReflector: state.analogReflector,
    pbx: pbxEngine?.getConfig() ?? null,
  });

  const canRunLiveUfw = () =>
    hostEnv.mode === 'live-debian' &&
    process.env.DVSWITCH_LIVE_MODE === 'true' &&
    typeof process.getuid === 'function' &&
    process.getuid() === 0;

  // Register Module 9: Internal PBX (/api/pbx/*) routes (Local Extensions Only — No PSTN/Trunks)
  pbxEngine = registerPbxRoutes(app, {
    rootDir: demoSandboxRoot,
    deployedConfigDir: DEPLOYED_CONFIG_DIR,
    isLiveMode: () => hostEnv.mode === 'live-debian',
    canRunLiveUfw,
    isDemoMode: () => IS_DEMO_MODE,
    isModuleEnabled: () => state.modules.pbx !== false,
    getHostLocalIp: () => hostEnv.localIp,
    buildUfwStateInput,
    requireAdminSession: (req, res) => requireAdminSession(req, res),
    appendConsoleLog: (unit, level, message) => appendLog(unit, level, message),
    onConfigChanged: (reason) => backupEngineHandle?.scheduleAutoBackup(reason),
  });

  app.get('/api/firewall/ufw/status', async (req, res) => {
    if (!requireAdminSession(req, res)) return;
    const status = await inspectUfwStatus(buildUfwStateInput(), canRunLiveUfw());
    res.json(status);
  });

  app.post('/api/firewall/ufw/sync', async (req, res) => {
    if (!requireAdminSession(req, res)) return;
    const enableUfw = Boolean(req.body?.enableUfw);
    const installIfMissing = req.body?.installIfMissing !== false;
    const result = await syncRecommendedUfwRules(buildUfwStateInput(), canRunLiveUfw(), {
      enableUfw,
      installIfMissing,
    });
    appendLog(
      'dvswitch-webgui.service',
      result.ok ? 'INFO' : 'ERROR',
      `UFW sync: ${result.message}`
    );
    res.status(result.ok ? 200 : 400).json(result);
  });

  app.post('/api/firewall/ufw/rule', async (req, res) => {
    if (!requireAdminSession(req, res)) return;
    const result = await addCustomUfwRule(buildUfwStateInput(), canRunLiveUfw(), {
      portSpec: req.body?.portSpec,
      proto: req.body?.proto,
      action: req.body?.action,
      from: req.body?.from,
      comment: req.body?.comment,
    });
    appendLog(
      'dvswitch-webgui.service',
      result.ok ? 'INFO' : 'ERROR',
      `UFW rule add: ${result.message}`
    );
    res.status(result.ok ? 200 : 400).json(result);
  });

  app.delete('/api/firewall/ufw/rule/:num', async (req, res) => {
    if (!requireAdminSession(req, res)) return;
    const num = Number(req.params.num);
    const result = await deleteUfwRule(buildUfwStateInput(), canRunLiveUfw(), num);
    appendLog(
      'dvswitch-webgui.service',
      result.ok ? 'INFO' : 'ERROR',
      `UFW rule delete: ${result.message}`
    );
    res.status(result.ok ? 200 : 400).json(result);
  });

  app.post('/api/firewall/ufw/toggle', async (req, res) => {
    if (!requireAdminSession(req, res)) return;
    const enabled = Boolean(req.body?.enabled);
    const result = await toggleUfwEnabled(buildUfwStateInput(), canRunLiveUfw(), enabled);
    appendLog(
      'dvswitch-webgui.service',
      result.ok ? 'INFO' : 'ERROR',
      `UFW toggle: ${result.message}`
    );
    res.status(result.ok ? 200 : 400).json(result);
  });

  // Advanced Settings: Host Networking & WiFi Configuration (admin-only)
  const isLiveNetworkHost = () => !IS_DEMO_MODE && hostEnv.mode === 'live-debian';
  const canRunLiveNetwork = () => !IS_DEMO_MODE && canRunLiveUfw();

  app.get('/api/network/status', async (req, res) => {
    if (!requireAdminSession(req, res)) return;
    const status = await inspectNetworkStatus(isLiveNetworkHost(), canRunLiveNetwork());
    res.json(status);
  });

  app.post('/api/network/wifi/scan', async (req, res) => {
    if (!requireAdminSession(req, res)) return;
    const result = await scanWifiNetworks(isLiveNetworkHost(), canRunLiveNetwork());
    res.status(result.ok ? 200 : 400).json(result);
  });

  app.post('/api/network/wifi/connect', async (req, res) => {
    if (!requireAdminSession(req, res)) return;
    const result = await connectWifiNetwork(isLiveNetworkHost(), canRunLiveNetwork(), {
      ssid: req.body?.ssid,
      password: req.body?.password,
      security: req.body?.security,
      hidden: req.body?.hidden,
      iface: req.body?.iface,
      autoconnect: req.body?.autoconnect,
      priority: req.body?.priority,
      ipMethod: req.body?.ipMethod,
      ipv4Address: req.body?.ipv4Address,
      ipv4Prefix: req.body?.ipv4Prefix,
      ipv4Gateway: req.body?.ipv4Gateway,
      dnsServers: req.body?.dnsServers,
    });
    if (result.ok && result.status?.primaryIp && isLiveNetworkHost()) {
      hostEnv.localIp = result.status.primaryIp;
    }
    appendLog(
      'dvswitch-webgui.service',
      result.ok ? 'INFO' : 'ERROR',
      `Network WiFi connect: ${result.message}`
    );
    res.status(result.ok ? 200 : 400).json(result);
  });

  app.post('/api/network/wifi/disconnect', async (req, res) => {
    if (!requireAdminSession(req, res)) return;
    const result = await disconnectWifi(
      isLiveNetworkHost(),
      canRunLiveNetwork(),
      req.body?.iface
    );
    appendLog(
      'dvswitch-webgui.service',
      result.ok ? 'INFO' : 'ERROR',
      `Network WiFi disconnect: ${result.message}`
    );
    res.status(result.ok ? 200 : 400).json(result);
  });

  app.post('/api/network/wifi/radio', async (req, res) => {
    if (!requireAdminSession(req, res)) return;
    const enabled = Boolean(req.body?.enabled);
    const result = await setWifiRadio(isLiveNetworkHost(), canRunLiveNetwork(), enabled);
    appendLog(
      'dvswitch-webgui.service',
      result.ok ? 'INFO' : 'ERROR',
      `Network WiFi radio: ${result.message}`
    );
    res.status(result.ok ? 200 : 400).json(result);
  });

  app.post('/api/network/wifi/country', async (req, res) => {
    if (!requireAdminSession(req, res)) return;
    const result = await setWifiCountry(
      isLiveNetworkHost(),
      canRunLiveNetwork(),
      req.body?.country
    );
    appendLog(
      'dvswitch-webgui.service',
      result.ok ? 'INFO' : 'ERROR',
      `Network WiFi country: ${result.message}`
    );
    res.status(result.ok ? 200 : 400).json(result);
  });

  app.delete('/api/network/wifi/profiles/:name', async (req, res) => {
    if (!requireAdminSession(req, res)) return;
    const result = await deleteWifiProfile(
      isLiveNetworkHost(),
      canRunLiveNetwork(),
      req.params.name
    );
    appendLog(
      'dvswitch-webgui.service',
      result.ok ? 'INFO' : 'ERROR',
      `Network WiFi profile delete: ${result.message}`
    );
    res.status(result.ok ? 200 : 400).json(result);
  });

  app.post('/api/network/interface', async (req, res) => {
    if (!requireAdminSession(req, res)) return;
    const result = await configureNetworkInterface(isLiveNetworkHost(), canRunLiveNetwork(), {
      iface: req.body?.iface,
      method: req.body?.method,
      ipv4Address: req.body?.ipv4Address,
      ipv4Prefix: req.body?.ipv4Prefix,
      ipv4Gateway: req.body?.ipv4Gateway,
      dnsServers: req.body?.dnsServers,
      autoconnect: req.body?.autoconnect,
    });
    if (result.ok && result.status?.primaryIp && isLiveNetworkHost()) {
      hostEnv.localIp = result.status.primaryIp;
    }
    appendLog(
      'dvswitch-webgui.service',
      result.ok ? 'INFO' : 'ERROR',
      `Network interface config: ${result.message}`
    );
    res.status(result.ok ? 200 : 400).json(result);
  });

  app.post('/api/network/hostname', async (req, res) => {
    if (!requireAdminSession(req, res)) return;
    const result = await setSystemHostname(
      isLiveNetworkHost(),
      canRunLiveNetwork(),
      req.body?.hostname
    );
    if (result.ok && result.status?.hostname && isLiveNetworkHost()) {
      hostEnv.hostname = result.status.hostname;
    }
    appendLog(
      'dvswitch-webgui.service',
      result.ok ? 'INFO' : 'ERROR',
      `Network hostname update: ${result.message}`
    );
    res.status(result.ok ? 200 : 400).json(result);
  });

  // HTTPS / TLS Certificate Management (authenticated)
  app.get('/api/tls/status', (_req, res) => {
    res.json(buildTlsStatus());
  });

  app.post('/api/tls/regenerate', async (_req, res) => {
    const { certPath, keyPath, isCustomPath } = resolveEffectiveTlsPaths();
    if (isCustomPath) {
      res.status(400).json({
        error:
          'Custom TLS certificate paths are configured. Reset cert/key paths to default to generate a self-signed certificate.',
      });
      return;
    }
    try {
      if (isHttpsListenerRequested()) {
        const status = await startOrReloadHttpsListener(app, { forceRegenerate: true });
        res.json(status);
      } else {
        generateSelfSignedTlsCert(certPath, keyPath);
        appendLog('dvswitch-webgui.service', 'INFO', `Regenerated self-signed SAN TLS certificate at ${certPath}`);
        res.json(buildTlsStatus());
      }
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to regenerate TLS certificate.',
      });
    }
  });

  app.get('/api/tls/certificate', (_req, res) => {
    const status = buildTlsStatus();
    if (!status.certExists || !fs.existsSync(status.certPath)) {
      res.status(404).json({ error: 'TLS certificate has not been generated yet.' });
      return;
    }
    try {
      const pem = fs.readFileSync(status.certPath, 'utf8');
      res.setHeader('Content-Type', 'application/x-pem-file; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="dvswitch-console-cert.pem"');
      res.send(pem);
    } catch {
      res.status(500).json({ error: 'Unable to read public TLS certificate.' });
    }
  });

  const verifiedAslNodesCache = new Map<string, number>();
  const ASL_VERIFY_CACHE_TTL_MS = 30 * 60 * 1000;

  function sanitizeAllStarRegistrationServer(raw?: string): { host: string; port: number | null } | null {
    const cleaned = (raw ?? 'register.allstarlink.org')
      .trim()
      .replace(/^https?:\/\//i, '')
      .replace(/\/.*$/, '');
    if (!cleaned) {
      return { host: 'register.allstarlink.org', port: null };
    }
    const parts = cleaned.split(':');
    if (parts.length > 2) return null;
    const host = parts[0].toLowerCase();
    // Strict SSRF allowlist: only official AllStarLink registration hosts
    if (host !== 'register.allstarlink.org' && !/^[a-z0-9-]+(\.[a-z0-9-]+)*\.allstarlink\.org$/.test(host)) {
      return null;
    }
    let port: number | null = null;
    if (parts.length === 2 && parts[1] !== '') {
      const parsedPort = Number(parts[1]);
      if (!Number.isInteger(parsedPort) || parsedPort < 1 || parsedPort > 65535) {
        return null;
      }
      port = parsedPort;
    }
    return { host, port };
  }

  function makeAslVerifyCacheKey(nodeNumber: string, nodePassword: string, serverHost: string): string {
    const pwdHash = crypto.createHash('sha256').update(nodePassword).digest('hex');
    return `${nodeNumber}|${serverHost}|${pwdHash}`;
  }

  async function verifyAllStarNodeRegistration(
    nodeNumber: string,
    nodePassword: string,
    registrationServer?: string,
    iaxPort = 4569
  ): Promise<{ ok: boolean; verified: boolean; message: string; server: string }> {
    const cleanNum = nodeNumber.replace(/\D/g, '').slice(0, 7);
    const numVal = Number(cleanNum);
    if (!cleanNum || !Number.isInteger(numVal) || numVal <= 0) {
      return {
        ok: false,
        verified: false,
        message: 'Node number must be a positive integer (0001–1999 for private, 2000+ for public).',
        server: 'register.allstarlink.org',
      };
    }
    if (numVal < 2000) {
      return {
        ok: true,
        verified: true,
        message: `Node ${cleanNum} is a private node (0001–1999); AllStarLink registration server verification is not required.`,
        server: 'local',
      };
    }
    const cleanPwd = nodePassword.trim();
    if (!cleanPwd) {
      return {
        ok: false,
        verified: false,
        message: `Public AllStarLink node ${cleanNum} (2000+) requires your AllStarLink portal node password for ownership verification.`,
        server: 'register.allstarlink.org',
      };
    }

    const parsedServer = sanitizeAllStarRegistrationServer(registrationServer);
    if (!parsedServer) {
      return {
        ok: false,
        verified: false,
        message: 'Registration server must be register.allstarlink.org or an official *.allstarlink.org hostname.',
        server: registrationServer ?? 'register.allstarlink.org',
      };
    }

    const serverDisplay = parsedServer.port
      ? `${parsedServer.host}:${parsedServer.port}`
      : parsedServer.host;
    const url = `https://${serverDisplay}/`;

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 10_000);
    try {
      const payload = {
        port: Number.isInteger(iaxPort) && iaxPort >= 1 && iaxPort <= 65535 ? iaxPort : 4569,
        data: {
          nodes: {
            [cleanNum]: {
              node: cleanNum,
              passwd: cleanPwd,
              remote: 0,
            },
          },
        },
      };

      const resp = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'User-Agent': 'ASL3-DVSwitch-Console/1.0',
        },
        body: JSON.stringify(payload),
        redirect: 'error',
        signal: controller.signal,
      });

      const rawText = await resp.text();
      let dataText = rawText;
      try {
        const parsed = JSON.parse(rawText) as { data?: unknown };
        if (parsed && parsed.data !== undefined) {
          if (Array.isArray(parsed.data)) {
            dataText = parsed.data.map((entry) => String(entry)).join(' ');
          } else if (typeof parsed.data === 'string') {
            dataText = parsed.data;
          } else {
            dataText = JSON.stringify(parsed.data);
          }
        }
      } catch {
        // Keep rawText fallback
      }

      if (resp.ok && /successfully\s+registered/i.test(dataText)) {
        const cacheKey = makeAslVerifyCacheKey(cleanNum, cleanPwd, serverDisplay);
        verifiedAslNodesCache.set(cacheKey, Date.now() + ASL_VERIFY_CACHE_TTL_MS);
        appendLog(
          'asterisk.service',
          'INFO',
          `Verified ownership of public AllStarLink node ${cleanNum} against ${serverDisplay}`
        );
        return {
          ok: true,
          verified: true,
          message: `Node ${cleanNum} verified with ${serverDisplay}.`,
          server: serverDisplay,
        };
      }

      const cleanReason = dataText.replace(/[\r\n]+/g, ' ').trim().slice(0, 220);
      appendLog(
        'asterisk.service',
        'WARN',
        `Public AllStarLink node ${cleanNum} failed verification against ${serverDisplay}`
      );
      return {
        ok: false,
        verified: false,
        message: cleanReason
          ? `AllStarLink registration check failed for node ${cleanNum}: ${cleanReason}`
          : `AllStarLink registration check failed for node ${cleanNum} (HTTP ${resp.status}). Verify your node number and portal node password.`,
        server: serverDisplay,
      };
    } catch (err) {
      const errMsg = (err as Error).name === 'AbortError'
        ? `Timed out contacting ${serverDisplay}`
        : `Unable to reach ${serverDisplay}: ${(err as Error).message}`;
      return {
        ok: false,
        verified: false,
        message: `Could not verify public AllStarLink node ${cleanNum}: ${errMsg}`,
        server: serverDisplay,
      };
    } finally {
      clearTimeout(timeoutId);
    }
  }

  app.post('/api/allstar/verify-node', async (req, res) => {
    const body = req.body as {
      nodeNumber?: string;
      nodePassword?: string;
      registrationServer?: string;
      iaxPort?: number;
    };
    if (!body || typeof body !== 'object') {
      res.status(400).json({ ok: false, verified: false, message: 'Invalid verification payload.' });
      return;
    }
    const cleanNum = String(body.nodeNumber ?? '').replace(/\D/g, '').slice(0, 7);
    const pwd = typeof body.nodePassword === 'string' ? body.nodePassword : '';
    const iaxPort = Number(body.iaxPort ?? state.allstar.iaxPort ?? 4569);
    const result = await verifyAllStarNodeRegistration(
      cleanNum,
      pwd,
      typeof body.registrationServer === 'string' ? body.registrationServer : 'register.allstarlink.org',
      iaxPort
    );
    res.status(result.verified ? 200 : 400).json({ ...result, nodeNumber: cleanNum });
  });

  app.put('/api/allstar', async (req, res) => {
    const patch = req.body as Partial<AllStarConfig>;
    if (!patch || typeof patch !== 'object') {
      res.status(400).json({ error: 'Invalid AllStarLink configuration payload' });
      return;
    }

    const rawIaxPort = Number(patch.iaxPort ?? state.allstar.iaxPort);
    const validIaxPort =
      Number.isInteger(rawIaxPort) && rawIaxPort >= 1 && rawIaxPort <= 65535
        ? rawIaxPort
        : state.allstar.iaxPort;

    const sanitizePort = (val: unknown, fallback: number): number => {
      const n = Number(val);
      return Number.isInteger(n) && n >= 1024 && n <= 65535 ? n : fallback;
    };

    const sanitizeDuplex = (val: unknown, fallback: AllStarNodeConfig['duplex']): AllStarNodeConfig['duplex'] => {
      const n = Number(val);
      return n === 0 || n === 1 || n === 2 || n === 3 || n === 4 ? n : fallback;
    };

    const sanitizeStartupMacro = (val: unknown, fallback = ''): string => {
      if (typeof val !== 'string') return fallback;
      return val
        .replace(/[\r\n\x00-\x1f\x7f;[\]]/g, '')
        .replace(/^\s*startup_macro\s*=\s*/i, '')
        .trim()
        .slice(0, 128);
    };

    const sanitizeRxChannel = (
      val: unknown,
      fallback: AllStarNodeConfig['rxChannel']
    ): AllStarNodeConfig['rxChannel'] =>
      val === 'usrp' ||
      val === 'dahdi-pseudo' ||
      val === 'simpleusb' ||
      val === 'simpleusb-allscan' ||
      val === 'simpleusb-cmedia' ||
      val === 'simpleusb-hotspotradio-duplex' ||
      val === 'simpleusb-hotspotradio-pihat' ||
      val === 'usbradio'
        ? val
        : fallback;

    const existingNodes = getAllStarNodes(state.allstar);
    const existingNodeNumbers = new Set(existingNodes.map((n) => n.nodeNumber.replace(/\D/g, '').trim()));
    const incomingNodes = Array.isArray(patch.nodes) ? patch.nodes.slice(0, 32) : null;

    let sanitizedNodes: AllStarNodeConfig[];
    if (incomingNodes !== null) {
      const seenIds = new Set<string>();
      const seenNodeNumbers = new Set<string>();
      const nextNodes: AllStarNodeConfig[] = [];

      for (let idx = 0; idx < incomingNodes.length; idx++) {
        const raw = incomingNodes[idx];
        const fallback = existingNodes.find((n) => n.id === raw.id) ?? existingNodes[idx];
        let cleanId =
          typeof raw.id === 'string' && raw.id.trim()
            ? raw.id.trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48)
            : `asl-node-${idx + 1}`;
        if (!cleanId || seenIds.has(cleanId)) {
          cleanId = `asl-node-${idx + 1}-${Date.now().toString(36)}`;
        }
        seenIds.add(cleanId);

        const rawNum =
          typeof raw.nodeNumber === 'string'
            ? raw.nodeNumber.replace(/\D/g, '').slice(0, 7)
            : fallback?.nodeNumber?.replace(/\D/g, '').slice(0, 7) || '';

        if (!rawNum) {
          res.status(400).json({
            error: `ASL3 node #${idx + 1} is missing a numeric node number. Enter a node number before saving.`,
          });
          return;
        }
        const numericVal = Number(rawNum);
        if (!Number.isInteger(numericVal) || numericVal <= 0) {
          res.status(400).json({
            error: `Node number ${rawNum} is invalid. Enter a numeric AllStarLink node number.`,
          });
          return;
        }
        if (seenNodeNumbers.has(rawNum)) {
          res.status(400).json({
            error: `Duplicate AllStarLink node number ${rawNum}. Each node must have a unique node number so /etc/asterisk/rpt.d/dvswitch-asl-${rawNum}.conf is not overwritten.`,
          });
          return;
        }
        seenNodeNumbers.add(rawNum);

        const isPublicNode = numericVal >= 2000;
        const cleanNodePassword =
          typeof raw.nodePassword === 'string'
            ? raw.nodePassword.trim().slice(0, 64)
            : fallback?.nodePassword || '';
        const rawRegServer =
          typeof raw.registrationServer === 'string'
            ? raw.registrationServer.trim().slice(0, 128) || 'register.allstarlink.org'
            : fallback?.registrationServer || 'register.allstarlink.org';
        const parsedServer = sanitizeAllStarRegistrationServer(rawRegServer);
        const cleanRegServer = parsedServer
          ? parsedServer.port
            ? `${parsedServer.host}:${parsedServer.port}`
            : parsedServer.host
          : 'register.allstarlink.org';

        const nextRxChannel = sanitizeRxChannel(raw.rxChannel, fallback?.rxChannel ?? 'usrp');
        const usbProfile = getSimpleUsbProfile(nextRxChannel);
        nextNodes.push({
          id: cleanId,
          label:
            typeof raw.label === 'string'
              ? raw.label.trim().slice(0, 48)
              : fallback?.label || (idx === 0 ? 'Primary Node' : `Node ${idx + 1}`),
          nodeNumber: rawNum,
          nodePassword: isPublicNode ? cleanNodePassword : '',
          registrationServer: cleanRegServer,
          enableHttpRegistration: isPublicNode && cleanNodePassword.length > 0,
          rxChannel: nextRxChannel,
          usrpTxPort: sanitizePort(raw.usrpTxPort, fallback?.usrpTxPort ?? 34001 + idx * 10),
          usrpRxPort: sanitizePort(raw.usrpRxPort, fallback?.usrpRxPort ?? 32001 + idx * 10),
          simpleusb:
            raw.simpleusb && typeof raw.simpleusb === 'object'
              ? normalizeSimpleUsbSettings(raw.simpleusb, usbProfile)
              : fallback?.simpleusb
              ? normalizeSimpleUsbSettings(fallback.simpleusb, usbProfile)
              : undefined,
          duplex: sanitizeDuplex(raw.duplex, fallback?.duplex ?? 0),
          linkToLink:
            typeof raw.linkToLink === 'boolean'
              ? raw.linkToLink
              : fallback?.linkToLink ?? false,
          idRecording:
            typeof raw.idRecording === 'string'
              ? raw.idRecording.trim().slice(0, 64)
              : fallback?.idRecording || `|i${state.station.callsign}`,
          disableId:
            typeof raw.disableId === 'boolean'
              ? raw.disableId
              : fallback?.disableId ?? false,
          idTimeSec: Math.max(60, Math.min(3600, Number(raw.idTimeSec ?? fallback?.idTimeSec ?? 540))),
          politeIdMs: Math.max(0, Math.min(120000, Number(raw.politeIdMs ?? fallback?.politeIdMs ?? 30000))),
          hangTimeMs: Math.max(0, Math.min(10000, Number(raw.hangTimeMs ?? fallback?.hangTimeMs ?? 100))),
          txTimeoutSec: Math.max(15, Math.min(1800, Number(raw.txTimeoutSec ?? fallback?.txTimeoutSec ?? 180))),
          noUnkeyCt:
            typeof raw.noUnkeyCt === 'boolean'
              ? raw.noUnkeyCt
              : fallback?.noUnkeyCt ?? false,
          holdoffTelem:
            typeof raw.holdoffTelem === 'boolean'
              ? raw.holdoffTelem
              : fallback?.holdoffTelem ?? false,
          telemDefault:
            raw.telemDefault === 0 || raw.telemDefault === 1 || raw.telemDefault === 2
              ? raw.telemDefault
              : fallback?.telemDefault === 0 || fallback?.telemDefault === 2
              ? fallback.telemDefault
              : 1,
          statpostEnabled: isPublicNode
            ? typeof raw.statpostEnabled === 'boolean'
              ? raw.statpostEnabled
              : fallback?.statpostEnabled ?? true
            : false,
          statpostUrl:
            typeof raw.statpostUrl === 'string'
              ? raw.statpostUrl.trim().slice(0, 160)
              : fallback?.statpostUrl || 'http://stats.allstarlink.org/uhandler',
          startupMacro: sanitizeStartupMacro(raw.startupMacro, fallback?.startupMacro ?? ''),
          lnkActEnable:
            typeof raw.lnkActEnable === 'boolean'
              ? raw.lnkActEnable
              : fallback?.lnkActEnable ?? false,
          lnkActTime:
            raw.lnkActTime !== undefined && Number.isFinite(Number(raw.lnkActTime))
              ? Math.max(60, Math.min(86400, Math.round(Number(raw.lnkActTime))))
              : fallback?.lnkActTime ?? 1800,
          lnkActMacro:
            typeof raw.lnkActMacro === 'string'
              ? raw.lnkActMacro.replace(/[\r\n\x00-\x1f\x7f;[\]]/g, '').trim().slice(0, 64)
              : fallback?.lnkActMacro ?? '',
          lnkActTimerWarn:
            typeof raw.lnkActTimerWarn === 'string'
              ? raw.lnkActTimerWarn.replace(/[\r\n\x00-\x1f\x7f;[\]]/g, '').trim().slice(0, 160)
              : fallback?.lnkActTimerWarn ?? '',
          managedByBridgeId: fallback?.managedByBridgeId,
        });
      }
      sanitizedNodes = nextNodes;
    } else {
      const cleanNode =
        typeof patch.nodeNumber === 'string'
          ? patch.nodeNumber.replace(/\D/g, '').slice(0, 7) || state.allstar.nodeNumber
          : state.allstar.nodeNumber;
      const numericVal = Number(cleanNode);
      if (!Number.isInteger(numericVal) || numericVal <= 0) {
        res.status(400).json({
          error: `Node number ${cleanNode || '0000'} is invalid. Enter a numeric AllStarLink node number.`,
        });
        return;
      }
      const cleanNodePassword =
        typeof patch.nodePassword === 'string'
          ? patch.nodePassword.trim().slice(0, 64)
          : state.allstar.nodePassword;
      const rawRegServer =
        typeof patch.registrationServer === 'string'
          ? patch.registrationServer.trim().slice(0, 128) || 'register.allstarlink.org'
          : state.allstar.registrationServer;
      const parsedServer = sanitizeAllStarRegistrationServer(rawRegServer);
      const cleanRegServer = parsedServer
        ? parsedServer.port
          ? `${parsedServer.host}:${parsedServer.port}`
          : parsedServer.host
        : 'register.allstarlink.org';
      const isPublicNode = numericVal >= 2000;
      const nextPrimaryRx = sanitizeRxChannel(patch.rxChannel, state.allstar.rxChannel);
      const primaryUpdated: AllStarNodeConfig = {
        ...existingNodes[0],
        nodeNumber: cleanNode,
        nodePassword: isPublicNode ? cleanNodePassword : '',
        registrationServer: cleanRegServer,
        enableHttpRegistration: isPublicNode && cleanNodePassword.length > 0,
        rxChannel: nextPrimaryRx,
        usrpTxPort: sanitizePort(patch.usrpTxPort, state.allstar.usrpTxPort ?? 34001),
        usrpRxPort: sanitizePort(patch.usrpRxPort, state.allstar.usrpRxPort ?? 32001),
        simpleusb: existingNodes[0]?.simpleusb
          ? normalizeSimpleUsbSettings(
              existingNodes[0].simpleusb,
              getSimpleUsbProfile(nextPrimaryRx)
            )
          : undefined,
        duplex: sanitizeDuplex(patch.duplex, state.allstar.duplex),
        idRecording:
          typeof patch.idRecording === 'string'
            ? patch.idRecording.trim().slice(0, 64)
            : state.allstar.idRecording,
        disableId:
          typeof patch.disableId === 'boolean'
            ? patch.disableId
            : existingNodes[0]?.disableId ?? state.allstar.disableId ?? false,
        idTimeSec: Math.max(60, Math.min(3600, Number(patch.idTimeSec ?? state.allstar.idTimeSec))),
        politeIdMs: Math.max(0, Math.min(120000, Number(patch.politeIdMs ?? state.allstar.politeIdMs))),
        hangTimeMs: Math.max(0, Math.min(10000, Number(patch.hangTimeMs ?? state.allstar.hangTimeMs))),
        txTimeoutSec: Math.max(15, Math.min(1800, Number(patch.txTimeoutSec ?? state.allstar.txTimeoutSec))),
        statpostEnabled:
          typeof patch.statpostEnabled === 'boolean'
            ? patch.statpostEnabled
            : state.allstar.statpostEnabled,
        statpostUrl:
          typeof patch.statpostUrl === 'string'
            ? patch.statpostUrl.trim().slice(0, 160)
            : state.allstar.statpostUrl,
        startupMacro: sanitizeStartupMacro(patch.startupMacro, state.allstar.startupMacro ?? ''),
        lnkActEnable:
          typeof patch.lnkActEnable === 'boolean'
            ? patch.lnkActEnable
            : existingNodes[0]?.lnkActEnable ?? state.allstar.lnkActEnable ?? false,
        lnkActTime:
          patch.lnkActTime !== undefined && Number.isFinite(Number(patch.lnkActTime))
            ? Math.max(60, Math.min(86400, Math.round(Number(patch.lnkActTime))))
            : existingNodes[0]?.lnkActTime ?? state.allstar.lnkActTime ?? 1800,
        lnkActMacro:
          typeof patch.lnkActMacro === 'string'
            ? patch.lnkActMacro.replace(/[\r\n\x00-\x1f\x7f;[\]]/g, '').trim().slice(0, 64)
            : existingNodes[0]?.lnkActMacro ?? state.allstar.lnkActMacro ?? '',
        lnkActTimerWarn:
          typeof patch.lnkActTimerWarn === 'string'
            ? patch.lnkActTimerWarn.replace(/[\r\n\x00-\x1f\x7f;[\]]/g, '').trim().slice(0, 160)
            : existingNodes[0]?.lnkActTimerWarn ?? state.allstar.lnkActTimerWarn ?? '',
      };
      sanitizedNodes = [primaryUpdated, ...existingNodes.slice(1)];
    }

    const primary = sanitizedNodes[0];
    const elPatch = patch.echolink ?? ({} as Partial<AllStarConfig['echolink']>);
    const rawEann = Number(elPatch.eannMode ?? state.allstar.echolink.eannMode);
    const validEann = rawEann === 1 || rawEann === 2 || rawEann === 3 ? rawEann : state.allstar.echolink.eannMode;

    const prevManagerSecret = sanitizeManagerSecret(state.allstar.managerAdminSecret || '');
    let nextManagerSecret = prevManagerSecret || 'llcgi';
    if (typeof patch.managerAdminSecret === 'string') {
      const cleanedSecret = sanitizeManagerSecret(patch.managerAdminSecret);
      if (!cleanedSecret) {
        res.status(400).json({
          error:
            'Asterisk manager.conf [admin] secret cannot be empty or contain invalid characters (; [ ] or newlines).',
        });
        return;
      }
      nextManagerSecret = cleanedSecret;
    }

    state.allstar = {
      ...state.allstar,
      nodeNumber: primary?.nodeNumber ?? '',
      nodePassword: primary?.nodePassword ?? '',
      registrationServer: primary?.registrationServer ?? state.allstar.registrationServer,
      enableHttpRegistration: primary?.enableHttpRegistration ?? false,
      iaxPort: validIaxPort,
      nodeLookupMethod: sanitizeAslNodeLookupMethod(
        patch.nodeLookupMethod,
        sanitizeAslNodeLookupMethod(
          state.allstar.nodeLookupMethod ?? state.installer.aslNodeLookupMethod,
          'dns'
        )
      ),
      managerAdminSecret: nextManagerSecret,
      rxChannel: primary?.rxChannel ?? state.allstar.rxChannel,
      usrpTxPort: primary?.usrpTxPort ?? state.allstar.usrpTxPort,
      usrpRxPort: primary?.usrpRxPort ?? state.allstar.usrpRxPort,
      duplex: primary?.duplex ?? state.allstar.duplex,
      idRecording: primary?.idRecording ?? '',
      disableId: Boolean(primary?.disableId),
      idTimeSec: primary?.idTimeSec ?? state.allstar.idTimeSec,
      politeIdMs: primary?.politeIdMs ?? state.allstar.politeIdMs,
      hangTimeMs: primary?.hangTimeMs ?? state.allstar.hangTimeMs,
      txTimeoutSec: primary?.txTimeoutSec ?? state.allstar.txTimeoutSec,
      statpostEnabled: primary?.statpostEnabled ?? false,
      statpostUrl: primary?.statpostUrl ?? state.allstar.statpostUrl,
      startupMacro: primary?.startupMacro ?? '',
      lnkActEnable: primary?.lnkActEnable ?? false,
      lnkActTime: primary?.lnkActTime ?? 1800,
      lnkActMacro: primary?.lnkActMacro ?? '',
      lnkActTimerWarn: primary?.lnkActTimerWarn ?? '',
      nodes: sanitizedNodes,
      remoteNodes: Array.isArray(patch.remoteNodes)
        ? patch.remoteNodes
            .slice(0, 64)
            .map((entry, idx): RemoteAslNodeEntry | null => {
              if (!entry || typeof entry !== 'object') return null;
              const nodeNumber = String(entry.nodeNumber ?? '').replace(/\D/g, '').slice(0, 7);
              const host = String(entry.host ?? '')
                .replace(/[\r\n\0;[\]@:/,\s]+/g, '')
                .trim()
                .slice(0, 128);
              if (!nodeNumber || !host) return null;
              const rawPort = Number(entry.port ?? 4569);
              const port =
                Number.isInteger(rawPort) && rawPort >= 1 && rawPort <= 65535 ? rawPort : 4569;
              const remoteNodeNumber =
                String(entry.remoteNodeNumber ?? '').replace(/\D/g, '').slice(0, 7) || undefined;
              const context =
                String(entry.context ?? '')
                  .replace(/[\r\n\0;[\]@:/,\s]+/g, '')
                  .trim()
                  .slice(0, 32) || undefined;
              const password =
                String(entry.password ?? '')
                  .replace(/[\r\n\0;[\]@:/,\s]+/g, '')
                  .trim()
                  .slice(0, 64) || undefined;
              const comment =
                String(entry.comment ?? '')
                  .replace(/[\r\n\0]+/g, ' ')
                  .trim()
                  .slice(0, 80) || undefined;
              const cleanId =
                typeof entry.id === 'string' && entry.id.trim()
                  ? entry.id.trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48)
                  : `remote-node-${idx + 1}-${Date.now().toString(36)}`;
              return {
                id: cleanId || `remote-node-${idx + 1}`,
                nodeNumber,
                host,
                port,
                remoteNodeNumber,
                context,
                password,
                comment,
                enabled: entry.enabled !== false,
              };
            })
            .filter((item): item is RemoteAslNodeEntry => item !== null)
        : state.allstar.remoteNodes ?? [],
      echolink: {
        ...state.allstar.echolink,
        enabled:
          typeof elPatch.enabled === 'boolean'
            ? elPatch.enabled
            : state.allstar.echolink.enabled,
        callsign:
          typeof elPatch.callsign === 'string'
            ? elPatch.callsign.trim().toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 12)
            : state.allstar.echolink.callsign,
        password:
          typeof elPatch.password === 'string'
            ? elPatch.password.trim().slice(0, 64)
            : state.allstar.echolink.password,
        nodeNumber:
          typeof elPatch.nodeNumber === 'string'
            ? elPatch.nodeNumber.replace(/\D/g, '').slice(0, 7)
            : state.allstar.echolink.nodeNumber,
        astNode:
          typeof elPatch.astNode === 'string'
            ? elPatch.astNode.replace(/\D/g, '').slice(0, 7) || primary?.nodeNumber || ''
            : state.allstar.echolink.astNode,
        sysopName:
          typeof elPatch.sysopName === 'string'
            ? elPatch.sysopName.trim().slice(0, 64)
            : state.allstar.echolink.sysopName,
        qth:
          typeof elPatch.qth === 'string'
            ? elPatch.qth.trim().slice(0, 64)
            : state.allstar.echolink.qth,
        email:
          typeof elPatch.email === 'string'
            ? elPatch.email.trim().slice(0, 96)
            : state.allstar.echolink.email,
        maxStations: Math.max(1, Math.min(200, Number(elPatch.maxStations ?? state.allstar.echolink.maxStations))),
        rtcpTimeout: Math.max(5, Math.min(60, Number(elPatch.rtcpTimeout ?? state.allstar.echolink.rtcpTimeout))),
        confMode:
          typeof elPatch.confMode === 'boolean'
            ? elPatch.confMode
            : state.allstar.echolink.confMode,
        server1:
          typeof elPatch.server1 === 'string'
            ? elPatch.server1.trim().slice(0, 96) || 'nasouth.echolink.org'
            : state.allstar.echolink.server1,
        server2:
          typeof elPatch.server2 === 'string'
            ? elPatch.server2.trim().slice(0, 96) || 'naeast.echolink.org'
            : state.allstar.echolink.server2,
        server3:
          typeof elPatch.server3 === 'string'
            ? elPatch.server3.trim().slice(0, 96) || 'servers.echolink.org'
            : state.allstar.echolink.server3,
        erxGain: Math.max(-12, Math.min(12, Number(elPatch.erxGain ?? state.allstar.echolink.erxGain))),
        etxGain: Math.max(-12, Math.min(12, Number(elPatch.etxGain ?? state.allstar.echolink.etxGain))),
        eannMode: validEann,
        permit:
          typeof elPatch.permit === 'string'
            ? elPatch.permit.trim().toUpperCase().slice(0, 200)
            : state.allstar.echolink.permit,
        deny:
          typeof elPatch.deny === 'string'
            ? elPatch.deny.trim().toUpperCase().slice(0, 200)
            : state.allstar.echolink.deny,
      },
    };

    // Sync local Allmon3 & Analog_Reflector AMI passwords with /etc/asterisk/manager.conf [admin] secret
    if (nextManagerSecret && Array.isArray(state.allmon3.nodes)) {
      state.allmon3.nodes = state.allmon3.nodes.map((node) => {
        const isLocalAdmin =
          node.user.trim().toLowerCase() === 'admin' &&
          (node.host.trim() === '127.0.0.1' ||
            node.host.trim().toLowerCase() === 'localhost' ||
            node.pass === prevManagerSecret);
        return isLocalAdmin ? { ...node, pass: nextManagerSecret } : node;
      });
    }
    if (nextManagerSecret && Array.isArray(state.analogReflector?.aslBridges)) {
      state.analogReflector = {
        ...state.analogReflector,
        aslBridges: state.analogReflector.aslBridges.map((entry) => {
          const isLocalAdmin =
            (entry.amiUserName.trim().toLowerCase() || 'admin') === 'admin' &&
            (entry.address.trim() === '127.0.0.1' ||
              entry.address.trim().toLowerCase() === 'localhost') &&
            (!entry.amiSecret ||
              entry.amiSecret === 'llcgi' ||
              entry.amiSecret === prevManagerSecret);
          return isLocalAdmin ? { ...entry, amiSecret: nextManagerSecret } : entry;
        }),
      };
    }

    // Immediately clean up deleted ASL node files & [nodes] entries in /etc/asterisk/rpt.conf on live Debian
    const nextNodeNumSet = new Set(
      sanitizedNodes.map((n) => n.nodeNumber.trim()).filter(Boolean)
    );
    const activeLocalBridgeNodeSet = new Set(
      state.bridges
        .filter((b) => b.enabled && isLocalAslBridge(b))
        .map((b) => b.aslNodeNumber?.trim() || '')
        .filter(Boolean)
    );
    const removedNodeNumbers = Array.from(
      new Set(
        existingNodes
          .map((n) => n.nodeNumber.trim())
          .filter((num) => Boolean(num) && !nextNodeNumSet.has(num) && !activeLocalBridgeNodeSet.has(num))
      )
    );
    if (removedNodeNumbers.length > 0 && hostEnv.mode === 'live-debian' && hostEnv.configWritable) {
      try {
        for (const removedNum of removedNodeNumbers) {
          const dropInPath = path.join('/etc/asterisk/rpt.d', getAslNodeFileName(removedNum));
          if (fs.existsSync(dropInPath)) {
            fs.unlinkSync(dropInPath);
          }
        }
        if (fs.existsSync('/etc/asterisk/rpt.conf')) {
          const currentRpt = fs.readFileSync('/etc/asterisk/rpt.conf', 'utf8');
          const withoutStanzas = removeNodesFromRptConf(currentRpt, removedNodeNumbers);
          const withoutLocalMap = removeLocalNodesFromRptConf(withoutStanzas, removedNodeNumbers);
          if (withoutLocalMap !== currentRpt) {
            fs.writeFileSync('/etc/asterisk/rpt.conf', withoutLocalMap, 'utf8');
          }
        }
      } catch (cleanupErr) {
        appendLog(
          'asterisk.service',
          'WARN',
          `Deleted ASL node cleanup warning for ${removedNodeNumbers.join(', ')}: ${(cleanupErr as Error).message}`
        );
      }
    }

    // Immediately sync per-node rpt.d drop-in files (including startup_macro =) on save so disk stays in sync with console state
    refreshHostEnv();
    try {
      const rptDropInDir =
        hostEnv.mode === 'live-debian' && hostEnv.configWritable
          ? '/etc/asterisk/rpt.d'
          : path.join(DEPLOYED_CONFIG_DIR, 'asterisk', 'rpt.d');
      fs.mkdirSync(rptDropInDir, { recursive: true });
      for (let idx = 0; idx < sanitizedNodes.length; idx++) {
        const nodeObj = sanitizedNodes[idx];
        const cleanNum = nodeObj.nodeNumber.replace(/\D/g, '').trim();
        if (!cleanNum) continue;
        const dropInFile = path.join(rptDropInDir, getAslNodeFileName(cleanNum));
        const content = generateSingleAslNodeRptConf(
          state.station,
          state.allstar,
          nodeObj,
          state.bridges,
          idx
        );
        fs.writeFileSync(dropInFile, content, 'utf8');
      }
      if (hostEnv.mode === 'live-debian' && hostEnv.configWritable && fs.existsSync('/etc/asterisk/rpt.conf')) {
        const currentRpt = fs.readFileSync('/etc/asterisk/rpt.conf', 'utf8');
        const patchedRpt = uncommentRptConfPermanentFunctions(currentRpt);
        if (patchedRpt !== currentRpt) {
          fs.writeFileSync('/etc/asterisk/rpt.conf', patchedRpt, 'utf8');
        }
      }
    } catch (syncErr) {
      appendLog(
        'asterisk.service',
        'WARN',
        `Saved ASL3 settings in state, but could not sync rpt.d drop-in file(s): ${(syncErr as Error).message}`
      );
    }

    state.installer.aslIaxPort = validIaxPort;
    syncAnalogBridgeServices();
    appendLog(
      'asterisk.service',
      'INFO',
      `Saved ASL3 configuration (${sanitizedNodes.length} node(s): ${sanitizedNodes.map((n) => n.nodeNumber).join(', ')}${removedNodeNumbers.length > 0 ? `; removed ${removedNodeNumbers.join(', ')} from rpt.conf` : ''}, IAX2 UDP ${state.allstar.iaxPort}, AMI [admin] secret updated, EchoLink ${state.allstar.echolink.enabled ? state.allstar.echolink.callsign : 'disabled'})`
    );
    state.installer = {
      ...state.installer,
      aslNodeLookupMethod: state.allstar.nodeLookupMethod ?? state.installer.aslNodeLookupMethod ?? 'dns',
    };
    persistState();
    res.json(state.allstar);
  });

  app.post('/api/allstar/deploy', async (req, res) => {
    const restartAsterisk = req.body?.restartAsterisk !== false;
    const result = await deployAllStarConfigurations(restartAsterisk);
    res.json(result);
  });

  app.get('/api/allstar/import/scan', (req, res) => {
    const session = getSessionFromRequest(req);
    if (!session || session.role !== 'admin') {
      res.status(403).json({ error: 'Administrator privileges are required to scan and import ASL3 configs.' });
      return;
    }

    const scan = scanExistingAsl3Configs({
      existingNodes: getAllStarNodes(state.allstar),
      existingRemoteNodes: Array.isArray(state.allstar.remoteNodes) ? state.allstar.remoteNodes : [],
      isLiveMode: hostEnv.mode === 'live-debian',
      stationCallsign: state.station.callsign,
    });

    // Never return plaintext registration passwords or AMI secrets in the read-only scan preview
    const safeNodes = scan.nodes.map((candidate) => ({
      ...candidate,
      node: {
        ...candidate.node,
        nodePassword: '',
      },
    }));

    res.json({
      mode: scan.mode,
      filesFound: scan.filesFound,
      nodes: safeNodes,
      remoteNodes: scan.remoteNodes,
      iaxPort: scan.iaxPort,
      managerAdminSecretFound: scan.managerAdminSecretFound,
      warnings: scan.warnings,
    });
  });

  app.post('/api/allstar/import/apply', async (req, res) => {
    const session = getSessionFromRequest(req);
    if (!session || session.role !== 'admin') {
      res.status(403).json({ error: 'Administrator privileges are required to import ASL3 configs.' });
      return;
    }

    const body = req.body as {
      selectedNodeNumbers?: unknown;
      replacePlaceholderNodes?: unknown;
      overwriteExisting?: unknown;
      importIaxPort?: unknown;
      importRemoteNodes?: unknown;
      importManagerSecret?: unknown;
      convertAndDeployNow?: unknown;
    };

    const selectedSet = new Set(
      Array.isArray(body?.selectedNodeNumbers)
        ? body.selectedNodeNumbers
            .map((v) => String(v ?? '').replace(/\D/g, '').trim())
            .filter((n) => /^\d{1,7}$/.test(n))
        : []
    );

    const replacePlaceholderNodes = body?.replacePlaceholderNodes !== false;
    const overwriteExisting = Boolean(body?.overwriteExisting);
    const importIaxPort = body?.importIaxPort !== false;
    const importRemoteNodes = body?.importRemoteNodes !== false;
    const importManagerSecret = body?.importManagerSecret !== false;
    const convertAndDeployNow = Boolean(body?.convertAndDeployNow);

    const scan = scanExistingAsl3Configs({
      existingNodes: getAllStarNodes(state.allstar),
      existingRemoteNodes: Array.isArray(state.allstar.remoteNodes) ? state.allstar.remoteNodes : [],
      isLiveMode: hostEnv.mode === 'live-debian',
      stationCallsign: state.station.callsign,
    });

    const chosenCandidates = scan.nodes.filter((c) => selectedSet.has(c.node.nodeNumber));
    const hasGlobalImports =
      (importIaxPort && scan.iaxPort !== null) ||
      (importRemoteNodes && scan.remoteNodes.length > 0) ||
      (importManagerSecret && Boolean(scan.discoveredManagerSecret));

    if (chosenCandidates.length === 0 && !hasGlobalImports) {
      res.status(400).json({ error: 'Select at least one discovered ASL3 node or global setting to import.' });
      return;
    }

    let nextNodes = [...getAllStarNodes(state.allstar)];

    // Optionally drop unconfigured placeholder nodes (0000 or default 1999 with no password/custom config)
    if (replacePlaceholderNodes && chosenCandidates.length > 0) {
      const selectedNums = new Set(chosenCandidates.map((c) => c.node.nodeNumber));
      const filtered = nextNodes.filter((n) => {
        const cleanNum = n.nodeNumber.replace(/\D/g, '').trim();
        const isZeroPlaceholder = !cleanNum || Number(cleanNum) <= 0;
        const isDefault1999Placeholder =
          cleanNum === '1999' &&
          !selectedNums.has('1999') &&
          !n.nodePassword &&
          !n.managedByBridgeId &&
          (n.id === 'asl-node-1' || n.label === 'Primary ASL Node' || n.label === 'New ASL Node');
        return !isZeroPlaceholder && !isDefault1999Placeholder;
      });
      nextNodes = filtered;
    }

    let importedCount = 0;
    let updatedCount = 0;
    const importedNodeNumbers: string[] = [];

    for (const candidate of chosenCandidates) {
      const incoming = candidate.node;
      const existingIdx = nextNodes.findIndex(
        (n) => n.nodeNumber.replace(/\D/g, '').trim() === incoming.nodeNumber
      );
      if (existingIdx !== -1) {
        if (overwriteExisting) {
          const existing = nextNodes[existingIdx];
          nextNodes[existingIdx] = {
            ...incoming,
            id: existing.id,
            nodePassword: incoming.nodePassword || existing.nodePassword,
            managedByBridgeId: existing.managedByBridgeId,
          };
          updatedCount += 1;
          importedNodeNumbers.push(incoming.nodeNumber);
        }
      } else {
        const uniqueId = `asl-node-${incoming.nodeNumber}-${Date.now().toString(36).slice(-4)}`;
        nextNodes.push({
          ...incoming,
          id: uniqueId,
        });
        importedCount += 1;
        importedNodeNumbers.push(incoming.nodeNumber);
      }
    }

    if (nextNodes.length === 0) {
      nextNodes = getAllStarNodes(state.allstar);
    }

    const primaryNode = nextNodes[0];
    const nextIaxPort = importIaxPort && scan.iaxPort ? scan.iaxPort : state.allstar.iaxPort;
    const nextManagerSecret =
      importManagerSecret && scan.discoveredManagerSecret
        ? scan.discoveredManagerSecret
        : state.allstar.managerAdminSecret;

    let nextRemoteNodes = Array.isArray(state.allstar.remoteNodes) ? [...state.allstar.remoteNodes] : [];
    let importedRemoteCount = 0;
    if (importRemoteNodes && scan.remoteNodes.length > 0) {
      const existingRemoteNums = new Set(nextRemoteNodes.map((r) => r.nodeNumber.replace(/\D/g, '').trim()));
      for (const rn of scan.remoteNodes) {
        if (!existingRemoteNums.has(rn.nodeNumber)) {
          nextRemoteNodes.push({
            ...rn,
            id: `remote-${rn.nodeNumber}-${Date.now().toString(36).slice(-4)}`,
          });
          existingRemoteNums.add(rn.nodeNumber);
          importedRemoteCount += 1;
        }
      }
    }

    state.allstar = {
      ...state.allstar,
      nodeNumber: primaryNode.nodeNumber,
      nodePassword: primaryNode.nodePassword,
      registrationServer: primaryNode.registrationServer,
      enableHttpRegistration: primaryNode.enableHttpRegistration,
      iaxPort: nextIaxPort,
      managerAdminSecret: nextManagerSecret,
      rxChannel: primaryNode.rxChannel,
      usrpTxPort: primaryNode.usrpTxPort,
      usrpRxPort: primaryNode.usrpRxPort,
      duplex: primaryNode.duplex,
      idRecording: primaryNode.idRecording,
      disableId: Boolean(primaryNode.disableId),
      idTimeSec: primaryNode.idTimeSec,
      politeIdMs: primaryNode.politeIdMs,
      hangTimeMs: primaryNode.hangTimeMs,
      txTimeoutSec: primaryNode.txTimeoutSec,
      statpostEnabled: primaryNode.statpostEnabled,
      statpostUrl: primaryNode.statpostUrl,
      startupMacro: primaryNode.startupMacro ?? '',
      nodes: nextNodes,
      remoteNodes: nextRemoteNodes,
    };

    state.installer.aslIaxPort = nextIaxPort;
    if (importedNodeNumbers.length > 0) {
      state.installer.installLocalAllStarLink = true;
    }

    const warnings: string[] = [...scan.warnings];
    let backupDir: string | null = null;
    let cleanedFiles: string[] = [];
    let deployResult: DeployConfigResult | null = null;

    persistState();

    if (convertAndDeployNow) {
      if (hostEnv.mode === 'live-debian' && hostEnv.configWritable && importedNodeNumbers.length > 0) {
        const backupRes = backupAndCleanThirdPartyRptFiles(importedNodeNumbers);
        backupDir = backupRes.backupDir;
        cleanedFiles = backupRes.cleanedFiles;
        warnings.push(...backupRes.warnings);
      }
      deployResult = await deployAllStarConfigurations(hostEnv.mode === 'live-debian');
      if (deployResult?.warnings?.length) {
        warnings.push(...deployResult.warnings);
      }
    }

    appendLog(
      'asterisk.service',
      'INFO',
      `Imported existing ASL3 config: ${importedCount} added, ${updatedCount} updated, ${importedRemoteCount} remote node(s), IAX2 UDP ${nextIaxPort}${
        backupDir ? ` (backup: ${backupDir})` : ''
      }.`
    );

    res.json({
      ok: true,
      importedCount,
      updatedCount,
      importedRemoteCount,
      iaxPortApplied: importIaxPort ? scan.iaxPort : null,
      managerSecretApplied: Boolean(importManagerSecret && scan.discoveredManagerSecret),
      backupDir,
      cleanedFiles,
      deployResult,
      warnings,
      allstar: state.allstar,
    });
  });

  registerSimpleUsbTuneRoutes(app, {
    isLiveMode: () => hostEnv.mode === 'live-debian',
    getAllStarConfig: () => state.allstar,
    getSession: (req) => getSessionFromRequest(req),
    onSyncNodeSimpleUsb: (nodeNumber, patch) => {
      const cleanNum = nodeNumber.replace(/\D/g, '').trim();
      const existingNodes = getAllStarNodes(state.allstar);
      const idx = existingNodes.findIndex((n) => n.nodeNumber.replace(/\D/g, '').trim() === cleanNum);
      if (idx < 0) return null;
      const target = existingNodes[idx];
      const profile = getSimpleUsbProfile(target.rxChannel);
      const nextSimpleUsb = normalizeSimpleUsbSettings(
        { ...(target.simpleusb ?? {}), ...patch },
        profile
      );
      const nextNodes = existingNodes.map((n, i) =>
        i === idx ? { ...n, simpleusb: nextSimpleUsb } : n
      );
      state.allstar = { ...state.allstar, nodes: nextNodes };
      persistState();
      return nextSimpleUsb;
    },
    writeSimpleUsbConf: async () => {
      try {
        if (hostEnv.mode !== 'live-debian' || !hostEnv.configWritable) {
          return { ok: false, warning: 'Host /etc/asterisk/simpleusb.conf is not writable.' };
        }
        const simpleUsbContent = generateSimpleUsbConf(state.allstar);
        fs.mkdirSync('/etc/asterisk', { recursive: true });
        fs.writeFileSync('/etc/asterisk/simpleusb.conf', simpleUsbContent, 'utf8');
        return { ok: true };
      } catch (err) {
        return { ok: false, warning: (err as Error).message };
      }
    },
    appendConsoleLog: (unit, level, message) => appendLog(unit, level, message),
  });

  app.get('/api/allstar/sound-cards', async (_req, res) => {
    const candidateBins = ['/usr/sbin/asl-find-sound', '/usr/bin/asl-find-sound', 'asl-find-sound'];
    let binPath: string | null = null;
    for (const candidate of candidateBins) {
      if (candidate.startsWith('/')) {
        if (fs.existsSync(candidate)) {
          binPath = candidate;
          break;
        }
      } else {
        binPath = candidate;
      }
    }

    if (!binPath) {
      res.json({
        available: false,
        cards: [] as AslSoundCard[],
        rawOutput: '',
        message: 'asl-find-sound is not installed on this host (install the asl3 package).',
      });
      return;
    }

    const collectAssignedNodesByDevstr = (): Map<string, Set<string>> => {
      const map = new Map<string, Set<string>>();
      const addAssignment = (rawDev: string, rawNode: string) => {
        const dev = rawDev.trim();
        const node = rawNode.trim();
        if (!dev || !node || node === '0000') return;
        let set = map.get(dev);
        if (!set) {
          set = new Set<string>();
          map.set(dev, set);
        }
        set.add(node);
      };

      // 1. Saved Console ASL3 nodes
      for (const node of getAllStarNodes(state.allstar)) {
        if (node.rxChannel?.startsWith('simpleusb') && node.simpleusb?.devstr) {
          addAssignment(node.simpleusb.devstr, node.nodeNumber);
        }
      }

      // 2. Live /etc/asterisk/simpleusb.conf stanzas on disk
      try {
        if (fs.existsSync('/etc/asterisk/simpleusb.conf')) {
          const content = fs.readFileSync('/etc/asterisk/simpleusb.conf', 'utf8');
          let currentStanza = '';
          for (const rawLine of content.split(/\r?\n/)) {
            const noComment = rawLine.replace(/;.*$/, '').trim();
            if (!noComment) continue;
            const secMatch = noComment.match(/^\[([^\]]+)\]/);
            if (secMatch) {
              currentStanza = secMatch[1].trim();
              continue;
            }
            if (!currentStanza) continue;
            const lowerStanza = currentStanza.toLowerCase();
            if (lowerStanza === 'general' || lowerStanza === 'node' || lowerStanza === 'usb') {
              continue;
            }
            const kvMatch = noComment.match(/^devstr\s*=\s*(.+)$/i);
            if (kvMatch) {
              const devVal = kvMatch[1].trim();
              const numMatch = currentStanza.match(/(\d{3,7})/);
              addAssignment(devVal, numMatch ? numMatch[1] : currentStanza);
            }
          }
        }
      } catch {
        // Non-fatal if simpleusb.conf is absent or unreadable
      }

      return map;
    };

    try {
      const { stdout, stderr } = await execFileAsync(binPath, [], { timeout: 10_000 });
      const rawOutput = `${stdout || ''}${stderr ? `\n${stderr}` : ''}`.trim();
      const cards: AslSoundCard[] = [];
      const seenDevstr = new Set<string>();
      const assignedByDevstr = collectAssignedNodesByDevstr();

      for (const rawLine of rawOutput.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line) continue;
        const match = line.match(/^([0-9a-zA-Z._:-]+)\s*-->\s*([0-9a-fA-F]{4}:[0-9a-fA-F]{4})?\s*(.*)$/);
        if (!match) continue;
        const devstr = match[1].trim();
        const usbId = (match[2] ?? '').trim();
        const description = (match[3] ?? '').trim();
        if (!devstr || seenDevstr.has(devstr)) continue;
        seenDevstr.add(devstr);
        const assignedNodes = Array.from(assignedByDevstr.get(devstr) ?? []).sort((a, b) =>
          a.localeCompare(b, undefined, { numeric: true })
        );
        cards.push({ devstr, usbId, description, rawLine: line, assignedNodes });
      }

      res.json({
        available: true,
        cards,
        rawOutput,
        message:
          cards.length > 0
            ? `Found ${cards.length} USB sound card(s) via asl-find-sound.`
            : 'asl-find-sound ran cleanly, but no USB sound cards were detected.',
      });
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code;
      if (code === 'ENOENT') {
        res.json({
          available: false,
          cards: [] as AslSoundCard[],
          rawOutput: '',
          message:
            hostEnv.mode === 'live-debian'
              ? 'asl-find-sound binary was not found. Install ASL3 (asl3 package) to scan USB sound cards.'
              : 'Workbench preview: asl-find-sound runs on your live Debian 13 ASL3 host.',
        });
        return;
      }
      const errOut =
        ((err as { stdout?: string; stderr?: string })?.stdout ?? '') +
        ((err as { stderr?: string })?.stderr ?? '');
      res.json({
        available: true,
        cards: [] as AslSoundCard[],
        rawOutput: errOut.trim(),
        message: `asl-find-sound exited with an error: ${(err as Error).message}`,
      });
    }
  });

  function resolveAsteriskBinaryPath(): string {
    const candidates = ['/usr/sbin/asterisk', '/sbin/asterisk', '/usr/bin/asterisk'];
    for (const candidate of candidates) {
      try {
        if (fs.existsSync(candidate)) return candidate;
      } catch {
        // ignore fs error
      }
    }
    return 'asterisk';
  }

  function detectAsteriskCliError(output: string): { kind: 'connect' | 'node' | 'command'; message: string } | null {
    const text = (output || '').trim();
    if (!text) return null;
    if (
      /Unable to connect to remote asterisk/i.test(text) ||
      /does \/var\/run\/asterisk\/asterisk\.ctl exist|does \/run\/asterisk\/asterisk\.ctl exist/i.test(text) ||
      /Permission denied/i.test(text)
    ) {
      return {
        kind: 'connect',
        message: text.split(/\r?\n/)[0].trim().slice(0, 180),
      };
    }
    if (/No such command/i.test(text)) {
      return {
        kind: 'command',
        message: text.split(/\r?\n/)[0].trim().slice(0, 180),
      };
    }
    if (/(?:Node\s+\d+\s+not\s+found|Unable to find node|Invalid node|No such node)/i.test(text)) {
      return {
        kind: 'node',
        message: text.split(/\r?\n/)[0].trim().slice(0, 180),
      };
    }
    return null;
  }

  async function runAsteriskRx(
    cmd: string,
    timeoutMs = 8000
  ): Promise<{
    ok: boolean;
    stdout: string;
    stderr: string;
    combined: string;
    errorKind?: 'connect' | 'node' | 'command' | 'exec';
    error?: string;
    usedSudo: boolean;
  }> {
    const astBin = resolveAsteriskBinaryPath();
    const isRoot = typeof process.getuid === 'function' && process.getuid() === 0;

    const invoke = async (useSudo: boolean) => {
      const bin = useSudo ? 'sudo' : astBin;
      const args = useSudo ? ['-n', astBin, '-rx', cmd] : ['-rx', cmd];
      const { stdout, stderr } = await execFileAsync(bin, args, {
        timeout: timeoutMs,
        maxBuffer: 256 * 1024,
      });
      const out = stdout || '';
      const err = stderr || '';
      const combined = `${out}${err ? `\n${err}` : ''}`.trim();
      return { stdout: out, stderr: err, combined };
    };

    try {
      const first = await invoke(false);
      const cliErr = detectAsteriskCliError(first.combined);
      if (!cliErr) {
        return { ok: true, ...first, usedSudo: false };
      }
      if (cliErr.kind === 'connect' && !isRoot) {
        try {
          const retry = await invoke(true);
          const retryErr = detectAsteriskCliError(retry.combined);
          if (!retryErr) {
            return { ok: true, ...retry, usedSudo: true };
          }
          return {
            ok: false,
            ...retry,
            errorKind: retryErr.kind,
            error: retryErr.message,
            usedSudo: true,
          };
        } catch (sudoErr) {
          return {
            ok: false,
            ...first,
            errorKind: 'connect',
            error: `${cliErr.message} (sudo fallback failed: ${(sudoErr as Error).message.slice(0, 120)})`,
            usedSudo: true,
          };
        }
      }
      return {
        ok: false,
        ...first,
        errorKind: cliErr.kind,
        error: cliErr.message,
        usedSudo: false,
      };
    } catch (directErr) {
      const directMsg = (directErr as Error).message || 'Asterisk command failed';
      if (!isRoot) {
        try {
          const retry = await invoke(true);
          const retryErr = detectAsteriskCliError(retry.combined);
          if (!retryErr) {
            return { ok: true, ...retry, usedSudo: true };
          }
          return {
            ok: false,
            ...retry,
            errorKind: retryErr.kind,
            error: retryErr.message,
            usedSudo: true,
          };
        } catch (sudoErr) {
          const sudoMsg = (sudoErr as Error).message || '';
          return {
            ok: false,
            stdout: '',
            stderr: sudoMsg,
            combined: sudoMsg,
            errorKind: 'exec',
            error: `${directMsg.slice(0, 120)} (sudo fallback failed: ${sudoMsg.slice(0, 120)})`,
            usedSudo: true,
          };
        }
      }
      return {
        ok: false,
        stdout: '',
        stderr: directMsg,
        combined: directMsg,
        errorKind: 'exec',
        error: directMsg.slice(0, 180),
        usedSudo: false,
      };
    }
  }

  function parseRptLstatsOutput(raw: string): AslConnectedPeer[] {
    const peers: AslConnectedPeer[] = [];
    const seen = new Set<string>();
    for (const rawLine of raw.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (
        !line ||
        /^NODE\s+/i.test(line) ||
        /^[-=]+/.test(line) ||
        /^No\s+connections/i.test(line) ||
        /^Connected\s+nodes/i.test(line) ||
        /^Unable\s+to\s+connect/i.test(line) ||
        /^No\s+such\s+command/i.test(line)
      ) {
        continue;
      }

      // Format A: `rpt stats <node>` summary line (handles both space-padded and ASL3 dot-leader format):
      // e.g. "Nodes currently connected to us..................: T55553, R1999"
      // or   "Nodes currently connected to us : <NONE>"
      const statsMatch = line.match(/Nodes\s+currently\s+connected\s+to\s+us[\s.]*:\s*(.+)$/i);
      if (statsMatch) {
        const listRaw = statsMatch[1].trim();
        if (listRaw && !/^<NONE>$|^NONE$/i.test(listRaw)) {
          for (const token of listRaw.split(/[,\s]+/)) {
            const m = token.trim().match(/^([A-Za-z]*)(\d{1,7})$/);
            if (!m) continue;
            const prefix = m[1].toUpperCase();
            const num = m[2];
            if (seen.has(num)) continue;
            seen.add(num);
            peers.push({
              nodeNumber: num,
              ipAddress: '',
              direction: 'UNKNOWN',
              mode: prefix === 'R' ? 'Monitor' : prefix === 'T' ? 'Transceive' : 'Unknown',
              elapsed: '',
              isKeyed: false,
              linkType: /^3\d{6}$/.test(num) ? 'EchoLink' : 'AllStar',
              rawLine: token.trim(),
            });
          }
        }
        continue;
      }

      // Format B: ASL3 `rpt lstats <node>` tabular rows:
      // NODE  PEER  RECONNECTS  DIRECTION  CONNECT TIME  CONNECT STATE
      // e.g. 55553  192.168.1.10  0  OUT  01:12:04  ESTABLISHED
      // or   55553  192.168.1.10  0  OUT  1 day, 02:14:05  ESTABLISHED
      // or   T55553  127.0.0.1:4569  0  IN  00:10:02  KEYED
      const cols = line.split(/\s+/);
      if (cols.length >= 2) {
        const nodeTokenMatch = cols[0].match(/^([A-Za-z]*)(\d{1,7})$/);
        if (nodeTokenMatch) {
          const nodePrefix = nodeTokenMatch[1].toUpperCase();
          const rawNodeToken = nodeTokenMatch[2];
          if (seen.has(rawNodeToken)) continue;
          seen.add(rawNodeToken);
          const second = cols[1] || '';
          const ipAddress =
            /^[\d.:a-fA-F[\]-]+$/.test(second) || /^\([a-z0-9_-]+\)$/i.test(second)
              ? second
              : '';
          const dirToken =
            cols.find((c) => /^(IN|OUT|INBOUND|OUTBOUND)$/i.test(c))?.toUpperCase() ?? '';
          const direction: AslConnectedPeer['direction'] =
            dirToken.startsWith('IN') ? 'IN' : dirToken.startsWith('OUT') ? 'OUT' : 'UNKNOWN';
          const elapsedMatch = line.match(/(?:\d+\s+days?,\s*|\d+d\s+)?\d+:\d{2}:\d{2}/i);
          const elapsed = elapsedMatch ? elapsedMatch[0].trim() : '';
          const mode: AslConnectedPeer['mode'] =
            nodePrefix === 'R'
              ? 'Monitor'
              : nodePrefix === 'T'
              ? 'Transceive'
              : /monitor|\brx\b|receive/i.test(line)
              ? 'Monitor'
              : /transceive|established|connecting|\btx\b/i.test(line)
              ? 'Transceive'
              : 'Unknown';
          const isKeyed = /\b(KEYED|YES)\b/i.test(line);
          const linkType: AslConnectedPeer['linkType'] =
            /^3\d{6}$/.test(rawNodeToken) || /echolink/i.test(second) ? 'EchoLink' : 'AllStar';
          peers.push({
            nodeNumber: rawNodeToken,
            ipAddress,
            direction,
            mode,
            elapsed,
            isKeyed,
            linkType,
            rawLine: line,
          });
          continue;
        }
      }
    }
    return peers;
  }

  function parseRptXnodeOutput(raw: string): AslConnectedPeer[] {
    const peersByNode = new Map<string, AslConnectedPeer>();
    for (const rawLine of raw.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || /^<NONE>$|^NONE$/i.test(line) || /^Unable\s+to/i.test(line)) continue;

      // Comma-separated link list line emitted by `rpt xnode <node>`, e.g. "T55553,R1999" or "T55553"
      if (/^[A-Za-z]?\d{1,7}(?:\s*,\s*[A-Za-z]?\d{1,7})*$/.test(line)) {
        for (const token of line.split(',')) {
          const m = token.trim().match(/^([A-Za-z]*)(\d{1,7})$/);
          if (!m) continue;
          const prefix = m[1].toUpperCase();
          const num = m[2];
          if (!peersByNode.has(num)) {
            peersByNode.set(num, {
              nodeNumber: num,
              ipAddress: '',
              direction: 'UNKNOWN',
              mode: prefix === 'R' ? 'Monitor' : prefix === 'T' ? 'Transceive' : 'Unknown',
              elapsed: '',
              isKeyed: false,
              linkType: /^3\d{6}$/.test(num) ? 'EchoLink' : 'AllStar',
              rawLine: token.trim(),
            });
          }
        }
        continue;
      }

      // Optional keyed-state rows emitted by `rpt xnode`, e.g. "55553|1|..." or "55553 1 ..."
      const keyedRow = line.match(/^(\d{1,7})[\s|]+([01])(?:[\s|]|$)/);
      if (keyedRow) {
        const num = keyedRow[1];
        const existing = peersByNode.get(num);
        if (existing) {
          existing.isKeyed = keyedRow[2] === '1';
        }
      }
    }
    return Array.from(peersByNode.values());
  }

  async function querySingleLocalAslNode(
    nodeNumber: string
  ): Promise<{ connectedNodes: AslConnectedPeer[]; queryError?: string; responded: boolean }> {
    if (!/^\d{1,7}$/.test(nodeNumber)) {
      return { connectedNodes: [], queryError: 'Invalid node number', responded: false };
    }

    const lstatsRes = await runAsteriskRx(`rpt lstats ${nodeNumber}`, 5000);
    if (!lstatsRes.ok) {
      if (lstatsRes.errorKind === 'node') {
        return {
          connectedNodes: [],
          queryError: lstatsRes.error || `Node ${nodeNumber} is not active in Asterisk`,
          responded: true,
        };
      }
      if (lstatsRes.errorKind === 'connect' || lstatsRes.errorKind === 'exec') {
        return {
          connectedNodes: [],
          queryError: lstatsRes.error || 'Unable to connect to Asterisk CLI',
          responded: false,
        };
      }
    } else {
      const parsedLstats = parseRptLstatsOutput(lstatsRes.stdout || '');
      if (parsedLstats.length > 0) {
        return { connectedNodes: parsedLstats, responded: true };
      }
    }

    // Fallback 1: `rpt stats <node>` (ASL3 dot-leader summary line)
    const statsRes = await runAsteriskRx(`rpt stats ${nodeNumber}`, 5000);
    if (statsRes.ok) {
      const parsedStats = parseRptLstatsOutput(statsRes.stdout || '');
      if (parsedStats.length > 0) {
        return { connectedNodes: parsedStats, responded: true };
      }
    } else if (statsRes.errorKind === 'node') {
      return {
        connectedNodes: [],
        queryError: statsRes.error || `Node ${nodeNumber} is not active in Asterisk`,
        responded: true,
      };
    }

    // Fallback 2: `rpt xnode <node>` (machine-readable ASL3 link summary used by Allmon3)
    const xnodeRes = await runAsteriskRx(`rpt xnode ${nodeNumber}`, 5000);
    if (xnodeRes.ok) {
      const parsedXnode = parseRptXnodeOutput(xnodeRes.stdout || '');
      return { connectedNodes: parsedXnode, responded: true };
    }

    if (lstatsRes.ok || statsRes.ok) {
      return { connectedNodes: [], responded: true };
    }

    return {
      connectedNodes: [],
      queryError: xnodeRes.error || statsRes.error || lstatsRes.error || 'Asterisk query failed',
      responded: false,
    };
  }

  async function collectLocalAslStatusForNodes(
    nodeNumbers: string[]
  ): Promise<SatelliteAslNodeStatusReport[]> {
    refreshHostEnv();
    const isLive = hostEnv.mode === 'live-debian';
    const configuredNodes = getAllStarNodes(state.allstar);
    const labelByNode = new Map<string, string>();
    for (const n of configuredNodes) {
      const clean = n.nodeNumber.replace(/\D/g, '').trim();
      if (clean && n.label) labelByNode.set(clean, n.label);
    }

    const uniqueNodes: string[] = [];
    const seen = new Set<string>();
    for (const raw of nodeNumbers.slice(0, 64)) {
      const clean = String(raw ?? '').replace(/\D/g, '').trim();
      if (!/^\d{1,7}$/.test(clean) || seen.has(clean)) continue;
      seen.add(clean);
      uniqueNodes.push(clean);
    }

    const polledAt = new Date().toISOString();
    return Promise.all(
      uniqueNodes.map(async (nodeNumber) => {
        if (!isLive) {
          return {
            nodeNumber,
            label: labelByNode.get(nodeNumber),
            connectedNodes: [],
            polledAt,
          };
        }
        const q = await querySingleLocalAslNode(nodeNumber);
        return {
          nodeNumber,
          label: labelByNode.get(nodeNumber),
          connectedNodes: q.connectedNodes,
          queryError: q.queryError,
          polledAt,
        };
      })
    );
  }

  // --------------------------------------------------------------------------
  // Pre-Flight Audio Loop Detection using `xnode` (plus `rpt xnode` / stats fallback)
  // --------------------------------------------------------------------------
  function getLocalServerAslNodeNumbers(): string[] {
    const nums = new Set<string>();
    for (const node of getAllStarNodes(state.allstar)) {
      const clean = node.nodeNumber.replace(/\D/g, '').trim();
      if (/^\d{1,7}$/.test(clean)) nums.add(clean);
    }
    for (const b of state.bridges) {
      if (isLocalAslBridge(b) && b.aslNodeNumber?.trim()) {
        const clean = b.aslNodeNumber.replace(/\D/g, '').trim();
        if (/^\d{1,7}$/.test(clean)) nums.add(clean);
      }
    }
    return Array.from(nums);
  }

  function parseXnodeOutputToNodeIds(raw: string, selfNode: string): string[] {
    const found = new Set<string>();
    const trimmed = raw.trim();
    if (!trimmed || /^<NONE>$|^NONE$/i.test(trimmed)) return [];

    // 1. JSON format (e.g. stats.allstarlink.org or JSON xnode wrapper)
    if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
      try {
        const parsed = JSON.parse(trimmed) as unknown;
        const collectFromJson = (val: unknown, depth = 0) => {
          if (depth > 6 || val === null || val === undefined) return;
          if (Array.isArray(val)) {
            for (const item of val) collectFromJson(item, depth + 1);
            return;
          }
          if (typeof val === 'object') {
            const obj = val as Record<string, unknown>;
            const listKeys = ['linkedNodes', 'linked_nodes', 'links', 'nodes', 'connectedNodes'];
            let matchedList = false;
            for (const key of listKeys) {
              if (key in obj) {
                matchedList = true;
                collectFromJson(obj[key], depth + 1);
              }
            }
            if (obj.stats && typeof obj.stats === 'object') {
              collectFromJson(obj.stats, depth + 1);
            }
            if (obj.data && typeof obj.data === 'object') {
              collectFromJson(obj.data, depth + 1);
            }
            if (!matchedList) {
              const idCandidate = obj.name ?? obj.node ?? obj.node_id ?? obj.nodeNumber;
              if (typeof idCandidate === 'string' || typeof idCandidate === 'number') {
                const clean = String(idCandidate).replace(/^[A-Za-z]+/, '').trim();
                if (/^\d{3,7}$/.test(clean) && clean !== selfNode) {
                  found.add(clean);
                }
              }
            }
          } else if (typeof val === 'string' || typeof val === 'number') {
            const clean = String(val).replace(/^[A-Za-z]+/, '').trim();
            if (/^\d{3,7}$/.test(clean) && clean !== selfNode) {
              found.add(clean);
            }
          }
        };
        collectFromJson(parsed);
        if (found.size > 0) return Array.from(found);
      } catch {
        // Fall through to text parsers
      }
    }

    // 2. Machine-readable `rpt xnode` output (T55553,R1999)
    const rptPeers = parseRptXnodeOutput(trimmed);
    for (const p of rptPeers) {
      if (p.nodeNumber && p.nodeNumber !== selfNode) {
        found.add(p.nodeNumber);
      }
    }

    // 3. Generic `xnode` CLI text / tree lines (avoid IPv4 addresses and HH:MM:SS timestamps)
    for (const rawLine of trimmed.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (
        !line ||
        /^Unable\s+to|^Error|^Usage|^No\s+such|^Timeout|^Not\s+found/i.test(line)
      ) {
        continue;
      }
      // Strip IPv4 addresses and HH:MM(:SS) timestamps before tokenizing
      const scrubbed = line
        .replace(/\b\d{1,3}(?:\.\d{1,3}){3}(?::\d{1,5})?\b/g, ' ')
        .replace(/\b\d{1,2}:\d{2}(?::\d{2})?\b/g, ' ');
      const tokens = scrubbed.split(/[\s,;|()[\]{}<>]+/);
      for (const tok of tokens) {
        const m = tok.match(/^[TRCMtrcm]?(\d{3,7})$/);
        if (m && m[1] !== selfNode) {
          found.add(m[1]);
        }
      }
    }

    return Array.from(found);
  }

  async function runXnodeBinary(
    nodeNumber: string,
    timeoutMs = 3000
  ): Promise<{ ok: boolean; nodes: string[]; timedOut: boolean }> {
    if (!/^\d{1,7}$/.test(nodeNumber)) {
      return { ok: false, nodes: [], timedOut: false };
    }
    try {
      const { stdout } = await execFileAsync('xnode', [nodeNumber], {
        timeout: timeoutMs,
        maxBuffer: 256 * 1024,
      });
      const nodes = parseXnodeOutputToNodeIds(stdout || '', nodeNumber);
      return { ok: true, nodes, timedOut: false };
    } catch (err) {
      const errObj = err as Error & { killed?: boolean; signal?: string; code?: string | number };
      const timedOut = Boolean(errObj.killed || errObj.signal === 'SIGTERM' || errObj.code === 'ETIMEDOUT');
      return { ok: false, nodes: [], timedOut };
    }
  }

  async function queryPublicAllStarStatsLinkedNodes(
    nodeNumber: string,
    timeoutMs = 3000
  ): Promise<{ ok: boolean; nodes: string[]; timedOut: boolean }> {
    if (!/^\d{4,7}$/.test(nodeNumber) || /^3\d{6}$/.test(nodeNumber)) {
      return { ok: false, nodes: [], timedOut: false };
    }
    const numVal = Number(nodeNumber);
    if (!Number.isInteger(numVal) || numVal < 2000) {
      return { ok: false, nodes: [], timedOut: false };
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(`https://stats.allstarlink.org/api/stats/${nodeNumber}`, {
        signal: controller.signal,
        headers: { Accept: 'application/json' },
      });
      if (!res.ok) {
        return { ok: false, nodes: [], timedOut: false };
      }
      const text = await res.text();
      const nodes = parseXnodeOutputToNodeIds(text, nodeNumber);
      return { ok: true, nodes, timedOut: false };
    } catch (err) {
      const timedOut = (err as Error)?.name === 'AbortError';
      return { ok: false, nodes: [], timedOut };
    } finally {
      clearTimeout(timer);
    }
  }

  async function queryNodeLinksWithXnode(
    nodeNumber: string,
    isLocalNode: boolean,
    timeoutMs = 3000
  ): Promise<{ nodes: string[]; status: 'ok' | 'timeout' | 'unavailable' }> {
    const merged = new Set<string>();
    let anyOk = false;
    let sawTimeout = false;

    if (isLocalNode) {
      // Query local node via both `xnode <node>` (if installed) and `asterisk -rx "rpt xnode <node>"`
      const [cliRes, rptXnodeRes] = await Promise.all([
        runXnodeBinary(nodeNumber, timeoutMs),
        runAsteriskRx(`rpt xnode ${nodeNumber}`, timeoutMs),
      ]);
      if (cliRes.ok) {
        anyOk = true;
        for (const n of cliRes.nodes) merged.add(n);
      } else if (cliRes.timedOut) {
        sawTimeout = true;
      }
      if (rptXnodeRes.ok) {
        anyOk = true;
        for (const p of parseRptXnodeOutput(rptXnodeRes.stdout || '')) {
          if (p.nodeNumber && p.nodeNumber !== nodeNumber) merged.add(p.nodeNumber);
        }
      }
      if (merged.size === 0) {
        const fallback = await querySingleLocalAslNode(nodeNumber);
        if (fallback.responded) {
          anyOk = true;
          for (const p of fallback.connectedNodes) {
            if (p.nodeNumber && p.nodeNumber !== nodeNumber) merged.add(p.nodeNumber);
          }
        }
      }
      return {
        nodes: Array.from(merged),
        status: anyOk ? 'ok' : sawTimeout ? 'timeout' : 'unavailable',
      };
    }

    // Remote target node: run `xnode <targetNode>` with 3s timeout, falling back gracefully to public ASL stats
    const cliRes = await runXnodeBinary(nodeNumber, timeoutMs);
    if (cliRes.ok) {
      for (const n of cliRes.nodes) merged.add(n);
      return { nodes: Array.from(merged), status: 'ok' };
    }
    if (cliRes.timedOut) {
      return { nodes: [], status: 'timeout' };
    }

    const statsRes = await queryPublicAllStarStatsLinkedNodes(nodeNumber, timeoutMs);
    if (statsRes.ok) {
      for (const n of statsRes.nodes) merged.add(n);
      return { nodes: Array.from(merged), status: 'ok' };
    }
    return {
      nodes: [],
      status: statsRes.timedOut ? 'timeout' : 'unavailable',
    };
  }

  async function checkPreFlightAslLoop(
    localNode: string,
    targetNode: string,
    requestedAction: AslConnectionActionType
  ): Promise<AslLoopConflictInfo | null> {
    const localNodeList = Array.from(new Set([...getLocalServerAslNodeNumbers(), localNode]));
    const localNodeSet = new Set(localNodeList);

    const localAdj = new Map<string, Set<string>>();
    const addEdge = (a: string, b: string) => {
      if (!a || !b || a === b) return;
      if (!localAdj.has(a)) localAdj.set(a, new Set());
      if (!localAdj.has(b)) localAdj.set(b, new Set());
      localAdj.get(a)!.add(b);
      localAdj.get(b)!.add(a);
    };

    // Step 1: Query all local ASL nodes + targetNode in parallel (3s timeout on remote xnode)
    const [localResults, targetResult] = await Promise.all([
      Promise.all(
        localNodeList.map(async (ln) => ({
          node: ln,
          res: await queryNodeLinksWithXnode(ln, true, 3000),
        }))
      ),
      queryNodeLinksWithXnode(targetNode, localNodeSet.has(targetNode), 3000),
    ]);

    const directExternalPeers = new Set<string>();
    for (const entry of localResults) {
      for (const peer of entry.res.nodes) {
        addEdge(entry.node, peer);
        if (!localNodeSet.has(peer) && peer !== targetNode) {
          directExternalPeers.add(peer);
        }
      }
    }

    // Step 1b: Expand 1 hop downstream from external hubs linked to local nodes (bounded to 6 hubs, 2.5s timeout)
    const externalToProbe = Array.from(directExternalPeers).slice(0, 6);
    if (externalToProbe.length > 0) {
      const downstreamResults = await Promise.all(
        externalToProbe.map(async (peer) => ({
          node: peer,
          res: await queryNodeLinksWithXnode(peer, false, 2500),
        }))
      );
      for (const ds of downstreamResults) {
        for (const grandPeer of ds.res.nodes) {
          addEdge(ds.node, grandPeer);
        }
      }
    }

    // BFS from a start node across localAdj to compute reachable set + shortest path parent map
    const bfsFrom = (start: string) => {
      const visited = new Set<string>([start]);
      const parent = new Map<string, string | null>([[start, null]]);
      const queue: string[] = [start];
      while (queue.length > 0) {
        const curr = queue.shift()!;
        const neighbors = localAdj.get(curr);
        if (!neighbors) continue;
        for (const next of neighbors) {
          if (!visited.has(next)) {
            visited.add(next);
            parent.set(next, curr);
            queue.push(next);
          }
        }
      }
      return { visited, parent };
    };

    const reconstructPath = (parent: Map<string, string | null>, end: string): string[] => {
      const pathNodes: string[] = [];
      let curr: string | null | undefined = end;
      while (curr) {
        pathNodes.push(curr);
        curr = parent.get(curr);
      }
      return pathNodes.reverse();
    };

    const formatChainDisplay = (chain: string[]): string =>
      chain
        .map((n, idx) => {
          if (idx === 0 && n === localNode) return `Local ${n}`;
          if (idx === chain.length - 1 && n === targetNode) return `Target ${n}`;
          if (localNodeSet.has(n)) return `Local ${n}`;
          return n;
        })
        .join(' ↔ ');

    const { visited: localReachable, parent: localParent } = bfsFrom(localNode);
    const targetPeers = new Set(targetResult.nodes.filter((n) => n !== targetNode));

    // Check 1: targetNode is already present anywhere in localTree (direct or indirect link)
    if (localReachable.has(targetNode)) {
      const chain = reconstructPath(localParent, targetNode);
      const isDirect = chain.length === 2;
      const conflictingNode = isDirect ? targetNode : chain[1];
      const chainDisplay = formatChainDisplay(chain);
      const isSiblingLocalBridge =
        chain.length >= 3 && chain.slice(1, -1).some((mid) => localNodeSet.has(mid));
      return {
        loopDetected: true,
        localNode,
        targetNode,
        requestedAction,
        reason: isSiblingLocalBridge ? 'local_sibling_bridge_loop' : 'direct_or_indirect_link',
        conflictingNode,
        chain,
        chainDisplay,
        summary: isDirect
          ? `Node ${localNode} is already directly linked to Target Node ${targetNode}.`
          : isSiblingLocalBridge
          ? `Another local node on this server is already bridged to Local ${localNode} and linked to Target ${targetNode}. Connecting directly will create an audio loop.`
          : `Target Node ${targetNode} is already reachable through your active local link tree (${chainDisplay}). Connecting directly will create a closed audio loop.`,
        localTreeCount: Math.max(0, localReachable.size - 1),
        targetTreeCount: targetPeers.size,
        targetQueryStatus: targetResult.status,
      };
    }

    // Check 2: Any node in targetTree already appears in localTree (shared hub / ring loop)
    for (const sharedHub of targetPeers) {
      if (sharedHub !== localNode && sharedHub !== targetNode && localReachable.has(sharedHub)) {
        const prefixPath = reconstructPath(localParent, sharedHub);
        const chain = [...prefixPath, targetNode];
        const chainDisplay = formatChainDisplay(chain);
        const isSiblingLocalBridge =
          prefixPath.length >= 2 && prefixPath.slice(1).some((mid) => localNodeSet.has(mid));
        return {
          loopDetected: true,
          localNode,
          targetNode,
          requestedAction,
          reason: isSiblingLocalBridge ? 'local_sibling_bridge_loop' : 'shared_hub_ring_loop',
          conflictingNode: sharedHub,
          chain,
          chainDisplay,
          summary: `Both Local Node ${localNode} and Target Node ${targetNode} are already connected through Node ${sharedHub}. Linking them in transceive mode will create a ring audio loop.`,
          localTreeCount: Math.max(0, localReachable.size - 1),
          targetTreeCount: targetPeers.size,
          targetQueryStatus: targetResult.status,
        };
      }
    }

    // Check 3: Another local node on this server is linked to targetNode (or shares a hub with targetNode)
    // while bridged to localNode
    for (const otherLocal of localNodeList) {
      if (otherLocal === localNode || !localReachable.has(otherLocal)) continue;
      if (targetPeers.has(otherLocal)) {
        const prefixPath = reconstructPath(localParent, otherLocal);
        const chain = [...prefixPath, targetNode];
        const chainDisplay = formatChainDisplay(chain);
        return {
          loopDetected: true,
          localNode,
          targetNode,
          requestedAction,
          reason: 'local_sibling_bridge_loop',
          conflictingNode: otherLocal,
          chain,
          chainDisplay,
          summary: `Local Node ${otherLocal} is already bridged to Local Node ${localNode} and connected to Target Node ${targetNode}. Connecting will create an audio loop.`,
          localTreeCount: Math.max(0, localReachable.size - 1),
          targetTreeCount: targetPeers.size,
          targetQueryStatus: targetResult.status,
        };
      }
    }

    return null;
  }

  async function executeLocalAslConnectionAction(
    rawLocalNode: string,
    action: AslConnectionActionType,
    rawTargetNode?: string,
    options?: { force?: boolean }
  ): Promise<{
    ok: boolean;
    status?: number;
    command?: string;
    output?: string;
    message?: string;
    error?: string;
    loopConflict?: AslLoopConflictInfo;
  }> {
    const localNode = String(rawLocalNode ?? '').replace(/\D/g, '').slice(0, 7);
    const targetNode = String(rawTargetNode ?? '').replace(/\D/g, '').slice(0, 7);

    if (!/^\d{1,7}$/.test(localNode)) {
      return { ok: false, status: 400, error: 'Valid numeric local ASL node number is required.' };
    }

    // Use direct app_rpt CLI `rpt cmd <node> ilink <op> <target>` so link controls work on ALL ASL2/ASL3 nodes
    // regardless of custom [functions] DTMF mappings (and avoids stock ASL3 *813 colliding with *81 Say Time).
    const actionSpecMap: Record<
      AslConnectionActionType,
      { needsTarget: boolean; label: string; buildCmd: () => string }
    > = {
      connect: {
        needsTarget: true,
        label: 'Connect (ilink 3)',
        buildCmd: () => `rpt cmd ${localNode} ilink 3 ${targetNode}`,
      },
      'permanent-connect': {
        needsTarget: true,
        label: 'Permanent Transceive (ilink 13)',
        buildCmd: () => `rpt cmd ${localNode} ilink 13 ${targetNode}`,
      },
      monitor: {
        needsTarget: true,
        label: 'Monitor (ilink 2)',
        buildCmd: () => `rpt cmd ${localNode} ilink 2 ${targetNode}`,
      },
      'permanent-monitor': {
        needsTarget: true,
        label: 'Permanent Monitor (ilink 12)',
        buildCmd: () => `rpt cmd ${localNode} ilink 12 ${targetNode}`,
      },
      disconnect: {
        needsTarget: true,
        label: 'Disconnect (ilink 1)',
        buildCmd: () => `rpt cmd ${localNode} ilink 1 ${targetNode}`,
      },
      'permanent-disconnect': {
        needsTarget: true,
        label: 'Permanent Disconnect (ilink 11)',
        buildCmd: () => `rpt cmd ${localNode} ilink 11 ${targetNode}`,
      },
      'disconnect-all': {
        needsTarget: false,
        label: 'Disconnect All (ilink 6)',
        buildCmd: () => `rpt cmd ${localNode} ilink 6 0`,
      },
      'lat-enable': {
        needsTarget: false,
        label: 'Link Activity Timer Enable (cop 45)',
        buildCmd: () => `rpt cmd ${localNode} cop 45 0`,
      },
      'lat-disable': {
        needsTarget: false,
        label: 'Link Activity Timer Disable (cop 46)',
        buildCmd: () => `rpt cmd ${localNode} cop 46 0`,
      },
    };

    const spec = action ? actionSpecMap[action] : undefined;
    if (!spec) {
      return { ok: false, status: 400, error: 'Invalid ASL connection action.' };
    }
    if (spec.needsTarget && !/^\d{1,7}$/.test(targetNode)) {
      return { ok: false, status: 400, error: 'Valid numeric target ASL node number is required.' };
    }
    if (spec.needsTarget && localNode === targetNode) {
      return { ok: false, status: 400, error: 'Local node and target node cannot be the same.' };
    }

    const rptArg = spec.buildCmd();

    refreshHostEnv();
    if (hostEnv.mode !== 'live-debian') {
      appendLog('asterisk.service', 'INFO', `[Workbench] Would run: asterisk -rx "${rptArg}"`);
      return {
        ok: true,
        command: rptArg,
        message: `Workbench preview: would execute "${rptArg}" on live Debian 13 host.`,
      };
    }

    // Pre-flight xnode loop detection on Transceive connect actions unless explicitly overridden with force=true
    const isTransceiveConnect = action === 'connect' || action === 'permanent-connect';
    if (isTransceiveConnect && !options?.force) {
      try {
        const conflict = await checkPreFlightAslLoop(localNode, targetNode, action);
        if (conflict) {
          appendLog(
            'asterisk.service',
            'WARN',
            `Pre-flight xnode loop check blocked ${spec.label} (${localNode} → ${targetNode}): ${conflict.chainDisplay}`
          );
          return {
            ok: false,
            status: 409,
            loopConflict: conflict,
            error: `Audio loop detected: ${conflict.chainDisplay}`,
          };
        }
      } catch (err) {
        // Non-fatal fallback: never block valid connects if pre-flight inspection encounters an unexpected error
        appendLog(
          'asterisk.service',
          'WARN',
          `Pre-flight loop check skipped due to query error (${localNode} → ${targetNode}): ${(err as Error).message}`
        );
      }
    } else if (isTransceiveConnect && options?.force) {
      appendLog(
        'asterisk.service',
        'WARN',
        `Operator forced ${spec.label} (${localNode} → ${targetNode}) bypassing pre-flight loop detection.`
      );
    }

    const executedCommands: string[] = [rptArg];
    const execRes = await runAsteriskRx(rptArg, 8000);
    if (!execRes.ok) {
      appendLog(
        'asterisk.service',
        'ERROR',
        `ASL ${spec.label} failed on node ${localNode}${spec.needsTarget ? ` → ${targetNode}` : ''}: ${execRes.error || 'Unknown error'}`
      );
      return {
        ok: false,
        status: execRes.errorKind === 'node' ? 404 : 500,
        command: rptArg,
        output: execRes.combined,
        error: `Asterisk command failed: ${execRes.error || 'Unable to execute rpt cmd'}`,
      };
    }

    let combinedOut = execRes.combined;

    // For individual disconnect, verify whether a permanent link (ilink 13 / ilink 12) is still active;
    // if so, also issue permanent disconnect (ilink 11) so single-node disconnect always succeeds.
    if (action === 'disconnect') {
      await new Promise((resolve) => setTimeout(resolve, 250));
      try {
        const statusAfter = await querySingleLocalAslNode(localNode);
        const stillLinked = statusAfter.connectedNodes.some((p) => p.nodeNumber === targetNode);
        if (stillLinked) {
          const permDiscArg = `rpt cmd ${localNode} ilink 11 ${targetNode}`;
          executedCommands.push(permDiscArg);
          const permRes = await runAsteriskRx(permDiscArg, 8000);
          if (permRes.combined) {
            combinedOut = [combinedOut, permRes.combined].filter(Boolean).join('\n');
          }
        }
      } catch {
        // Non-fatal fallback check
      }
    }

    appendLog(
      'asterisk.service',
      'INFO',
      `ASL ${spec.label} on node ${localNode}${spec.needsTarget ? ` → ${targetNode}` : ''} (${executedCommands.join(' ; ')})`
    );
    return {
      ok: true,
      command: executedCommands.join(' && '),
      output: combinedOut,
      message: `${spec.label} sent to ASL node ${localNode}${spec.needsTarget ? ` (target ${targetNode})` : ''}.`,
    };
  }

  app.get('/api/allstar/connections', async (_req, res) => {
    refreshHostEnv();
    const isLive = hostEnv.mode === 'live-debian';
    const configuredNodes = getAllStarNodes(state.allstar);
    const bridgeByNode = new Map<string, BridgeConfig>();
    for (const b of state.bridges) {
      if (isLocalAslBridge(b) && b.aslNodeNumber?.trim()) {
        bridgeByNode.set(b.aslNodeNumber.trim(), b);
      }
    }

    const syncOverview = announcementEngine.getSyncOverviewForAsl();
    const localSiteLabel = syncOverview.mode === 'satellite' ? 'Local Satellite' : 'Primary (Local)';

    const nodeMap = new Map<string, AslNodeConnectionStatus>();
    for (const node of configuredNodes) {
      const cleanNum = node.nodeNumber.replace(/\D/g, '').trim();
      if (!cleanNum) continue;
      const numVal = Number(cleanNum);
      const linkedBridge = bridgeByNode.get(cleanNum);
      const isQxNode = isQx18bManagedNode(node);
      nodeMap.set(cleanNum, {
        nodeNumber: cleanNum,
        label:
          node.label ||
          (isQxNode
            ? 'QX-18B USB Speaker-Mic'
            : linkedBridge
            ? linkedBridge.name
            : `Node ${cleanNum}`),
        isPrivate: Number.isInteger(numVal) && numVal > 0 && numVal < 2000,
        rxChannel: node.rxChannel,
        siteId: 'local',
        siteName: localSiteLabel,
        isRemoteSite: false,
        siteOnline: true,
        bridgeId: linkedBridge?.id ?? node.managedByBridgeId,
        bridgeName: linkedBridge?.name ?? (isQxNode ? 'QX-18B USB Speaker-Mic' : undefined),
        bridgeSlug: linkedBridge ? getBridgeInstanceSlug(linkedBridge) : undefined,
        bridgeEnabled: linkedBridge?.enabled ?? (isQxNode ? state.qx18b.enabled : undefined),
        startupMacro: node.startupMacro,
        connectedNodes: [],
      });
    }
    // Also include any local bridge ASL nodes that might not be in state.allstar.nodes yet
    for (const [nodeNum, bridge] of bridgeByNode.entries()) {
      if (!nodeMap.has(nodeNum)) {
        const numVal = Number(nodeNum);
        nodeMap.set(nodeNum, {
          nodeNumber: nodeNum,
          label: bridge.name,
          isPrivate: Number.isInteger(numVal) && numVal > 0 && numVal < 2000,
          rxChannel: 'usrp',
          siteId: 'local',
          siteName: localSiteLabel,
          isRemoteSite: false,
          siteOnline: true,
          bridgeId: bridge.id,
          bridgeName: bridge.name,
          bridgeSlug: getBridgeInstanceSlug(bridge),
          bridgeEnabled: bridge.enabled,
          connectedNodes: [],
        });
      }
    }

    const localNodes = Array.from(nodeMap.values());
    let asteriskAvailable = false;

    if (isLive && localNodes.length > 0) {
      await Promise.all(
        localNodes.map(async (entry) => {
          const q = await querySingleLocalAslNode(entry.nodeNumber);
          if (q.responded) asteriskAvailable = true;
          entry.connectedNodes = q.connectedNodes;
          if (q.queryError) entry.queryError = q.queryError;
        })
      );
    }

    // Include all registered remote Satellite sites & their latest reported ASL link status
    // (mirrors Announcements Multi-Site Sync so every registered remote site/node is always visible)
    const remoteNodes: AslNodeConnectionStatus[] = [];
    const remoteSites: AslSyncSiteSummary[] = [];

    for (const site of syncOverview.sites) {
      const statusByNode = new Map<string, SatelliteAslNodeStatusReport>();
      for (const rep of Array.isArray(site.aslStatus) ? site.aslStatus : []) {
        const cleanRepNum = String(rep?.nodeNumber ?? '').replace(/\D/g, '').trim();
        if (cleanRepNum) statusByNode.set(cleanRepNum, { ...rep, nodeNumber: cleanRepNum });
      }

      const mergedSiteNodes = new Map<string, { label: string }>();
      // Merge discoveredNodes first, then manualNodes (manual labels/overrides take precedence, matching Announcements)
      for (const n of [...(site.discoveredNodes ?? []), ...(site.manualNodes ?? [])]) {
        const clean = String(n?.node ?? '').replace(/\D/g, '').trim();
        if (!clean) continue;
        const prev = mergedSiteNodes.get(clean);
        mergedSiteNodes.set(clean, {
          label: n.label || n.slug || prev?.label || `Node ${clean}`,
        });
      }
      for (const [repNum, rep] of statusByNode.entries()) {
        if (!mergedSiteNodes.has(repNum)) {
          mergedSiteNodes.set(repNum, {
            label: rep.label || `Node ${repNum}`,
          });
        } else if (rep.label) {
          mergedSiteNodes.set(repNum, { label: rep.label });
        }
      }

      const sortedNums = Array.from(mergedSiteNodes.keys()).sort((a, b) => Number(a) - Number(b));
      for (const nodeNum of sortedNums) {
        const meta = mergedSiteNodes.get(nodeNum)!;
        const rep = statusByNode.get(nodeNum);
        const numVal = Number(nodeNum);
        remoteNodes.push({
          nodeNumber: nodeNum,
          label: meta.label,
          isPrivate: Number.isInteger(numVal) && numVal > 0 && numVal < 2000,
          rxChannel: 'usrp',
          siteId: site.siteId,
          siteName: site.siteName,
          isRemoteSite: true,
          siteOnline: site.online,
          siteLastSeen: site.lastSeen,
          reportedAt: rep?.polledAt ?? site.reportedAt,
          pendingCommandsCount: site.pendingAslCommandsCount,
          connectedNodes: rep?.connectedNodes ?? [],
          queryError: rep?.queryError,
        });
      }

      remoteSites.push({
        siteId: site.siteId,
        siteName: site.siteName,
        online: site.online,
        lastSeen: site.lastSeen,
        pollIntervalSec: site.pollIntervalSec,
        nodeCount: sortedNums.length,
        pendingAslCommandsCount: site.pendingAslCommandsCount,
      });
    }

    const allNodes = [...localNodes, ...remoteNodes];
    const payload: AslConnectionsResponse = {
      available: (isLive && asteriskAvailable) || remoteSites.some((s) => s.online),
      polledAt: new Date().toISOString(),
      nodes: allNodes,
      syncMode: syncOverview.mode,
      remoteSites,
      satellitePrimaryName: syncOverview.satelliteAssignedSiteName,
      satelliteConnectionStatus: syncOverview.satelliteConnectionStatus,
      message: isLive
        ? asteriskAvailable
          ? `Queried ${localNodes.length} local ASL node(s)${remoteNodes.length > 0 ? ` + ${remoteNodes.length} remote site node(s)` : ''}.`
          : localNodes.length === 0 && remoteSites.length > 0
          ? `Showing ${remoteSites.length} remote Satellite site(s) (${remoteNodes.length} node(s)).`
          : 'Asterisk did not respond to rpt lstats. Verify asterisk.service is running.'
        : 'Workbench preview: live ASL connections populate from Asterisk app_rpt on your Debian 13 host.',
    };
    res.json(payload);
  });

  app.post('/api/allstar/connections/action', async (req, res) => {
    if (!requireAdminSession(req, res)) return;
    const body = req.body as {
      siteId?: string;
      localNode?: string;
      targetNode?: string;
      action?: AslConnectionActionType;
      force?: boolean;
    };
    const siteId = typeof body?.siteId === 'string' ? body.siteId.trim() : '';
    const localNode = String(body?.localNode ?? '').replace(/\D/g, '').slice(0, 7);
    const targetNode = String(body?.targetNode ?? '').replace(/\D/g, '').slice(0, 7);
    const action = body?.action;
    const force = Boolean(body?.force);

    if (!action) {
      res.status(400).json({ error: 'Invalid ASL connection action.' });
      return;
    }

    // Remote Satellite site command: queue for next Satellite heartbeat poll
    if (siteId && siteId !== 'local') {
      const session = getSessionFromRequest(req);
      const queued = announcementEngine.queueRemoteAslCommand({
        siteId,
        localNode,
        targetNode: targetNode || undefined,
        action,
        requestedBy: session?.username || 'admin',
      });
      if (!queued.ok) {
        res.status(queued.status).json({ ok: false, error: queued.error });
        return;
      }
      const pollHint = queued.siteOnline
        ? `will execute on next poll (~${queued.pollIntervalSec || 10}s)`
        : 'site is currently offline — command will run when it reconnects';
      res.json({
        ok: true,
        queued: true,
        siteId,
        siteName: queued.siteName,
        commandId: queued.command.id,
        message: `Queued "${action}" for ${queued.siteName} Node ${localNode}${
          queued.command.targetNode ? ` → ${queued.command.targetNode}` : ''
        } (${pollHint}).`,
      });
      return;
    }

    const result = await executeLocalAslConnectionAction(localNode, action, targetNode, { force });
    if (!result.ok) {
      if (result.loopConflict) {
        res.status(409).json({
          ok: false,
          ...result.loopConflict,
          error: result.error,
        });
        return;
      }
      res.status(result.status ?? 500).json({ ok: false, error: result.error });
      return;
    }
    res.json(result);
  });

  // Alias endpoint for direct ASL connect with pre-flight xnode loop detection
  app.post('/api/asl/connect', async (req, res) => {
    if (!requireAdminSession(req, res)) return;
    const body = req.body as {
      localNode?: string;
      targetNode?: string;
      permanent?: boolean;
      monitorOnly?: boolean;
      force?: boolean;
    };
    const localNode = String(body?.localNode ?? '').replace(/\D/g, '').slice(0, 7);
    const targetNode = String(body?.targetNode ?? '').replace(/\D/g, '').slice(0, 7);
    const action: AslConnectionActionType = body?.monitorOnly
      ? body?.permanent
        ? 'permanent-monitor'
        : 'monitor'
      : body?.permanent
      ? 'permanent-connect'
      : 'connect';
    const result = await executeLocalAslConnectionAction(localNode, action, targetNode, {
      force: Boolean(body?.force),
    });
    if (!result.ok) {
      if (result.loopConflict) {
        res.status(409).json({
          ok: false,
          ...result.loopConflict,
          error: result.error,
        });
        return;
      }
      res.status(result.status ?? 500).json({ ok: false, error: result.error });
      return;
    }
    res.json(result);
  });

  // Update & deploy per-node Link Activity Timer (lnkactenable, lnkacttime, lnkactmacro, lnkacttimerwarn) in rpt.conf
  app.put('/api/allstar/nodes/:nodeNumber/link-activity-timer', async (req, res) => {
    const cleanNode = String(req.params.nodeNumber ?? '').replace(/\D/g, '').slice(0, 7);
    if (!/^\d{1,7}$/.test(cleanNode)) {
      res.status(400).json({ error: 'Valid numeric ASL node number is required.' });
      return;
    }

    const body = req.body as {
      lnkActEnable?: boolean;
      lnkActTime?: number;
      lnkActMacro?: string;
      lnkActTimerWarn?: string;
    };

    const nodes = getAllStarNodes(state.allstar);
    const idx = nodes.findIndex((n) => n.nodeNumber.replace(/\D/g, '') === cleanNode);
    if (idx === -1) {
      res.status(404).json({ error: `ASL node ${cleanNode} is not configured in the console.` });
      return;
    }

    const lnkActEnable = Boolean(body?.lnkActEnable);
    const rawTime = Number(body?.lnkActTime ?? nodes[idx].lnkActTime ?? 1800);
    const lnkActTime = Number.isFinite(rawTime) ? Math.max(60, Math.min(86400, Math.round(rawTime))) : 1800;
    const lnkActMacro = String(body?.lnkActMacro ?? '')
      .replace(/[\r\n\x00-\x1f\x7f;[\]]/g, '')
      .trim()
      .slice(0, 64);
    const lnkActTimerWarn = String(body?.lnkActTimerWarn ?? '')
      .replace(/[\r\n\x00-\x1f\x7f;[\]]/g, '')
      .trim()
      .slice(0, 160);

    const updatedNode: AllStarNodeConfig = {
      ...nodes[idx],
      lnkActEnable,
      lnkActTime,
      lnkActMacro,
      lnkActTimerWarn,
    };
    const nextNodes = nodes.map((n, i) => (i === idx ? updatedNode : n));
    state.allstar = {
      ...state.allstar,
      nodes: nextNodes,
      ...(idx === 0
        ? {
            lnkActEnable,
            lnkActTime,
            lnkActMacro,
            lnkActTimerWarn,
          }
        : {}),
    };
    persistState();

    // Write the updated per-node rpt.d config and reload app_rpt cleanly
    refreshHostEnv();
    const isLive = hostEnv.mode === 'live-debian';
    const fileName = getAslNodeFileName(cleanNode);
    const content = generateSingleAslNodeRptConf(state.station, state.allstar, updatedNode, state.bridges, idx);
    const targetPath = isLive
      ? `/etc/asterisk/rpt.d/${fileName}`
      : path.join(DEPLOYED_CONFIG_DIR, 'asterisk', 'rpt.d', fileName);

    let reloaded = false;
    let warning: string | undefined;
    try {
      fs.mkdirSync(path.dirname(targetPath), { recursive: true });
      fs.writeFileSync(targetPath, content, 'utf8');
      if (isLive) {
        try {
          try {
            await execFileAsync('asterisk', ['-rx', 'module reload app_rpt'], { timeout: 8000 });
          } catch {
            await execFileAsync('sudo', ['-n', 'asterisk', '-rx', 'module reload app_rpt'], { timeout: 8000 });
          }
          reloaded = true;
        } catch (err) {
          warning = `Saved ${targetPath}, but "sudo asterisk -rx \\"module reload app_rpt\\"" failed: ${(err as Error).message}`;
        }
      }
    } catch (err) {
      warning = `Saved to console state, but could not write ${targetPath}: ${(err as Error).message}`;
    }

    appendLog(
      'asterisk.service',
      warning ? 'WARN' : 'INFO',
      `Updated Link Activity Timer for ASL node ${cleanNode} (lnkactenable=${lnkActEnable ? 1 : 0}, lnkacttime=${lnkActTime}s, lnkactmacro=${lnkActMacro || 'none'}, lnkacttimerwarn=${lnkActTimerWarn || 'none'})${reloaded ? ' and reloaded app_rpt' : ''}`
    );

    res.json({
      ok: true,
      node: updatedNode,
      allstar: state.allstar,
      filePath: targetPath,
      reloaded,
      warning,
      message: isLive
        ? reloaded
          ? `Link Activity Timer saved to ${targetPath} and reloaded in Asterisk (module reload app_rpt).`
          : warning || `Saved Link Activity Timer to ${targetPath}.`
        : `Workbench preview: saved Link Activity Timer for node ${cleanNode} to ${targetPath}.`,
    });
  });

  // --------------------------------------------------------------------------
  // ASL Connections List (Saved Favorite Nodes) CRUD
  // --------------------------------------------------------------------------
  const validateFavoriteNodeInput = (
    body: unknown
  ): { ok: true; nodeNumber: string; label: string; description?: string } | { ok: false; error: string } => {
    const raw = (body && typeof body === 'object' ? body : {}) as {
      nodeNumber?: unknown;
      label?: unknown;
      description?: unknown;
    };
    const nodeNumber =
      typeof raw.nodeNumber === 'string' || typeof raw.nodeNumber === 'number'
        ? String(raw.nodeNumber).replace(/\D/g, '').trim().slice(0, 7)
        : '';
    if (!/^\d{1,7}$/.test(nodeNumber)) {
      return { ok: false, error: 'Node number must contain 1 to 7 digits (e.g. 2060 or 54123).' };
    }
    const label =
      typeof raw.label === 'string'
        ? raw.label.replace(/[\r\n\x00-\x1f\x7f]/g, '').trim().slice(0, 80)
        : '';
    if (!label) {
      return { ok: false, error: 'Please provide a label or name for this favorite node.' };
    }
    const description =
      typeof raw.description === 'string'
        ? raw.description.replace(/[\r\n\x00-\x1f\x7f]/g, '').trim().slice(0, 160)
        : '';
    return {
      ok: true,
      nodeNumber,
      label,
      ...(description ? { description } : {}),
    };
  };

  app.get('/api/allstar/favorites', (_req, res) => {
    res.json({
      favorites: Array.isArray(state.allstar.favoriteNodes) ? state.allstar.favoriteNodes : [],
    });
  });

  app.post('/api/allstar/favorites', (req, res) => {
    if (!requireAdminSession(req, res)) return;
    const parsed = validateFavoriteNodeInput(req.body);
    if (!parsed.ok) {
      res.status(400).json({ error: parsed.error });
      return;
    }
    const existing = Array.isArray(state.allstar.favoriteNodes) ? state.allstar.favoriteNodes : [];
    if (existing.length >= 200) {
      res.status(400).json({ error: 'Maximum of 200 favorite nodes reached.' });
      return;
    }
    if (existing.some((item) => item.nodeNumber === parsed.nodeNumber)) {
      res.status(409).json({ error: `Node ${parsed.nodeNumber} is already in your ASL Connections List.` });
      return;
    }
    const favorite: AslFavoriteNode = {
      id: `fav-${crypto.randomBytes(6).toString('hex')}`,
      nodeNumber: parsed.nodeNumber,
      label: parsed.label,
      ...(parsed.description ? { description: parsed.description } : {}),
    };
    const nextFavorites = [...existing, favorite];
    state.allstar = {
      ...state.allstar,
      favoriteNodes: nextFavorites,
    };
    persistState();
    res.status(201).json({
      ok: true,
      favorite,
      favorites: nextFavorites,
      allstar: state.allstar,
    });
  });

  app.put('/api/allstar/favorites/:id', (req, res) => {
    if (!requireAdminSession(req, res)) return;
    const id = String(req.params.id ?? '').trim();
    const existing = Array.isArray(state.allstar.favoriteNodes) ? state.allstar.favoriteNodes : [];
    const idx = existing.findIndex((item) => item.id === id);
    if (idx === -1) {
      res.status(404).json({ error: 'Favorite node not found.' });
      return;
    }
    const parsed = validateFavoriteNodeInput(req.body);
    if (!parsed.ok) {
      res.status(400).json({ error: parsed.error });
      return;
    }
    if (existing.some((item, i) => i !== idx && item.nodeNumber === parsed.nodeNumber)) {
      res.status(409).json({ error: `Node ${parsed.nodeNumber} is already in your ASL Connections List.` });
      return;
    }
    const updated: AslFavoriteNode = {
      id: existing[idx].id,
      nodeNumber: parsed.nodeNumber,
      label: parsed.label,
      ...(parsed.description ? { description: parsed.description } : {}),
    };
    const nextFavorites = existing.map((item, i) => (i === idx ? updated : item));
    state.allstar = {
      ...state.allstar,
      favoriteNodes: nextFavorites,
    };
    persistState();
    res.json({
      ok: true,
      favorite: updated,
      favorites: nextFavorites,
      allstar: state.allstar,
    });
  });

  app.delete('/api/allstar/favorites/:id', (req, res) => {
    if (!requireAdminSession(req, res)) return;
    const id = String(req.params.id ?? '').trim();
    const existing = Array.isArray(state.allstar.favoriteNodes) ? state.allstar.favoriteNodes : [];
    const nextFavorites = existing.filter((item) => item.id !== id);
    if (nextFavorites.length === existing.length) {
      res.status(404).json({ error: 'Favorite node not found.' });
      return;
    }
    state.allstar = {
      ...state.allstar,
      favoriteNodes: nextFavorites,
    };
    persistState();
    res.json({
      ok: true,
      favorites: nextFavorites,
      allstar: state.allstar,
    });
  });

  // --------------------------------------------------------------------------
  // Asterisk Command List (Saved CLI Commands) CRUD & Safe Execution
  // --------------------------------------------------------------------------
  const validateAsteriskCliCommand = (
    rawCommand: unknown
  ): { ok: true; command: string } | { ok: false; error: string } => {
    if (typeof rawCommand !== 'string') {
      return { ok: false, error: 'Command must be a non-empty string.' };
    }
    if (/[\x00-\x1f\x7f]/.test(rawCommand)) {
      return { ok: false, error: 'Command cannot contain newlines or control characters.' };
    }
    const trimmed = rawCommand.trim();
    if (!trimmed) {
      return { ok: false, error: 'Command cannot be empty.' };
    }
    if (trimmed.length > 240) {
      return { ok: false, error: 'Command must be 240 characters or fewer.' };
    }
    // Block Asterisk CLI OS-shell escape commands (`!cmd`) and multi-statement shell tricks
    if (trimmed.startsWith('!')) {
      return {
        ok: false,
        error: 'Asterisk shell-escape commands starting with "!" are not permitted.',
      };
    }
    return { ok: true, command: trimmed };
  };

  const validateSavedCommandInput = (
    body: unknown
  ): { ok: true; label: string; command: string; description?: string } | { ok: false; error: string } => {
    const raw = (body && typeof body === 'object' ? body : {}) as {
      label?: unknown;
      command?: unknown;
      description?: unknown;
    };
    const label =
      typeof raw.label === 'string'
        ? raw.label.replace(/[\r\n\x00-\x1f\x7f]/g, '').trim().slice(0, 80)
        : '';
    if (!label) {
      return { ok: false, error: 'Please provide a label for this Asterisk command.' };
    }
    const cmdCheck = validateAsteriskCliCommand(raw.command);
    if (!cmdCheck.ok) {
      return cmdCheck;
    }
    const description =
      typeof raw.description === 'string'
        ? raw.description.replace(/[\r\n\x00-\x1f\x7f]/g, '').trim().slice(0, 160)
        : '';
    return {
      ok: true,
      label,
      command: cmdCheck.command,
      ...(description ? { description } : {}),
    };
  };

  app.get('/api/allstar/commands', (_req, res) => {
    res.json({
      commands: Array.isArray(state.allstar.savedCommands) ? state.allstar.savedCommands : [],
    });
  });

  app.post('/api/allstar/commands', (req, res) => {
    if (!requireAdminSession(req, res)) return;
    const parsed = validateSavedCommandInput(req.body);
    if (!parsed.ok) {
      res.status(400).json({ error: parsed.error });
      return;
    }
    const existing = Array.isArray(state.allstar.savedCommands) ? state.allstar.savedCommands : [];
    if (existing.length >= 200) {
      res.status(400).json({ error: 'Maximum of 200 saved commands reached.' });
      return;
    }
    const item: AslSavedCommand = {
      id: `cmd-${crypto.randomBytes(6).toString('hex')}`,
      label: parsed.label,
      command: parsed.command,
      ...(parsed.description ? { description: parsed.description } : {}),
    };
    const nextCommands = [...existing, item];
    state.allstar = {
      ...state.allstar,
      savedCommands: nextCommands,
    };
    persistState();
    res.status(201).json({
      ok: true,
      item,
      commands: nextCommands,
      allstar: state.allstar,
    });
  });

  app.put('/api/allstar/commands/:id', (req, res) => {
    if (!requireAdminSession(req, res)) return;
    const id = String(req.params.id ?? '').trim();
    const existing = Array.isArray(state.allstar.savedCommands) ? state.allstar.savedCommands : [];
    const idx = existing.findIndex((c) => c.id === id);
    if (idx === -1) {
      res.status(404).json({ error: 'Saved command not found.' });
      return;
    }
    const parsed = validateSavedCommandInput(req.body);
    if (!parsed.ok) {
      res.status(400).json({ error: parsed.error });
      return;
    }
    const updated: AslSavedCommand = {
      id: existing[idx].id,
      label: parsed.label,
      command: parsed.command,
      ...(parsed.description ? { description: parsed.description } : {}),
    };
    const nextCommands = existing.map((c, i) => (i === idx ? updated : c));
    state.allstar = {
      ...state.allstar,
      savedCommands: nextCommands,
    };
    persistState();
    res.json({
      ok: true,
      item: updated,
      commands: nextCommands,
      allstar: state.allstar,
    });
  });

  app.delete('/api/allstar/commands/:id', (req, res) => {
    if (!requireAdminSession(req, res)) return;
    const id = String(req.params.id ?? '').trim();
    const existing = Array.isArray(state.allstar.savedCommands) ? state.allstar.savedCommands : [];
    const nextCommands = existing.filter((c) => c.id !== id);
    if (nextCommands.length === existing.length) {
      res.status(404).json({ error: 'Saved command not found.' });
      return;
    }
    state.allstar = {
      ...state.allstar,
      savedCommands: nextCommands,
    };
    persistState();
    res.json({
      ok: true,
      commands: nextCommands,
      allstar: state.allstar,
    });
  });

  app.post('/api/allstar/asterisk-cli', async (req, res) => {
    if (!requireAdminSession(req, res)) return;
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
      command?: unknown;
    };
    const cmdCheck = validateAsteriskCliCommand(body.command);
    if (!cmdCheck.ok) {
      res.status(400).json({ ok: false, error: cmdCheck.error });
      return;
    }
    const command = cmdCheck.command;
    const executedAt = new Date().toISOString();

    refreshHostEnv();
    const isLive = hostEnv.mode === 'live-debian';
    if (!isLive) {
      appendLog('asterisk.service', 'INFO', `[Workbench] asterisk -rx "${command}"`);
      res.json({
        ok: true,
        mode: 'workbench',
        command,
        output: `[Workbench preview] Would run:\nasterisk -rx "${command}"\n\nOn a live Debian AllStarLink 3 host, this executes directly against asterisk.service and returns live CLI output.`,
        executedAt,
      });
      return;
    }

    const asteriskBin = resolveAsteriskBinaryPath();
    try {
      let stdout = '';
      let stderr = '';
      try {
        const result = await execFileAsync(asteriskBin, ['-rx', command], {
          timeout: 12_000,
          maxBuffer: 512 * 1024,
        });
        stdout = result.stdout ?? '';
        stderr = result.stderr ?? '';
      } catch (directErr) {
        // Retry via non-interactive sudo if asterisk socket requires elevated privileges
        try {
          const sudoResult = await execFileAsync('sudo', ['-n', asteriskBin, '-rx', command], {
            timeout: 12_000,
            maxBuffer: 512 * 1024,
          });
          stdout = sudoResult.stdout ?? '';
          stderr = sudoResult.stderr ?? '';
        } catch (sudoErr) {
          const errObj = sudoErr as Error & { stdout?: string; stderr?: string };
          const directObj = directErr as Error & { stdout?: string; stderr?: string };
          const combinedErr = [
            errObj.stderr?.trim() || directObj.stderr?.trim(),
            errObj.stdout?.trim() || directObj.stdout?.trim(),
            errObj.message || directObj.message,
          ]
            .filter(Boolean)
            .join('\n');
          appendLog(
            'asterisk.service',
            'WARN',
            `Asterisk CLI command failed ("${command}"): ${combinedErr.slice(0, 240)}`
          );
          res.status(500).json({
            ok: false,
            mode: 'live-debian',
            command,
            output: combinedErr,
            error: `Asterisk CLI execution failed: ${errObj.message || directObj.message}`,
            executedAt,
          });
          return;
        }
      }

      const combinedOutput = [stdout.trimEnd(), stderr.trimEnd()].filter(Boolean).join('\n');
      appendLog('asterisk.service', 'INFO', `Executed Asterisk CLI: asterisk -rx "${command}"`);
      res.json({
        ok: true,
        mode: 'live-debian',
        command,
        output: combinedOutput || '(Command completed with no console output)',
        executedAt,
      });
    } catch (err) {
      const msg = (err as Error).message || 'Failed to execute Asterisk CLI command';
      appendLog('asterisk.service', 'WARN', `Asterisk CLI error ("${command}"): ${msg}`);
      res.status(500).json({
        ok: false,
        mode: 'live-debian',
        command,
        output: '',
        error: msg,
        executedAt,
      });
    }
  });

  // --------------------------------------------------------------------------
  // Audit & Repair Cross-Mode Bridging Topology (Hub Duplex, linktolink, USRP Ports, *813 Links)
  // --------------------------------------------------------------------------
  app.post('/api/allstar/repair-crossmode-bridging', async (req, res) => {
    if (!requireAdminSession(req, res)) return;
    refreshHostEnv();
    const isLive = hostEnv.mode === 'live-debian';

    const nodes = getAllStarNodes(state.allstar).map((n) => ({ ...n }));
    const repairs: string[] = [];
    const warnings: string[] = [];
    const affectedBridgeIds = new Set<string>();
    const portChangedBridgeIds = new Set<string>();

    const localBridges = state.bridges.filter(
      (b) => b.enabled && isLocalAslBridge(b) && b.endpointType !== 'Analog_Reflector'
    );

    // 1. Identify hub nodes targeted by cross-mode groups, startup_macro links, or DAHDI/pseudo hubs
    const hubNodeNumbers = new Set<string>();
    for (const b of localBridges) {
      const hub = (b.crossModeHubNode ?? '').replace(/\D/g, '').trim();
      if (hub) hubNodeNumbers.add(hub);
    }
    for (const n of nodes) {
      const macro = (n.startupMacro ?? '').trim();
      const m = macro.match(/\*(?:813|73|3|2)(\d{3,7})/);
      if (m?.[1]) hubNodeNumbers.add(m[1]);
    }
    if (localBridges.length > 0) {
      for (const n of nodes) {
        const num = n.nodeNumber.replace(/\D/g, '').trim();
        if (n.rxChannel === 'dahdi-pseudo' && num) {
          hubNodeNumbers.add(num);
        }
      }
    }

    // 2. Repair hub nodes so incoming key-up & audio from any spoke (e.g. P25) passes to all other spokes (YSF, NXDN, etc.)
    for (const node of nodes) {
      const num = node.nodeNumber.replace(/\D/g, '').trim();
      if (!num || !hubNodeNumbers.has(num)) continue;
      if (node.rxChannel === 'dahdi-pseudo' && node.duplex === 0 && !node.linkToLink) {
        node.duplex = 2;
        repairs.push(
          `Promoted DAHDI/pseudo hub node ${num} from duplex = 0 to duplex = 2 (full-duplex silent hub) so key-up & audio bridge cleanly across all linked digital nodes.`
        );
      } else if (node.rxChannel === 'usrp' && !node.linkToLink) {
        node.linkToLink = true;
        repairs.push(`Enabled linktolink = yes on USRP hub node ${num}.`);
      }
    }

    // 3. Build active reserved/used port set (TLV + gateway ports) and audit every local USRP bridge & paired ASL node
    const fixedPorts = new Set<number>();
    for (const b of state.bridges) {
      if (Number.isFinite(b.tlvRxPort) && b.tlvRxPort > 0) fixedPorts.add(b.tlvRxPort);
      if (Number.isFinite(b.tlvTxPort) && b.tlvTxPort > 0) fixedPorts.add(b.tlvTxPort);
    }
    for (const gwPort of collectBridgeGatewayPorts(state.bridges)) {
      fixedPorts.add(gwPort);
    }
    const claimedUsrpPorts = new Set<number>();

    const allocSafeUsrpPair = (): { tx: number; rx: number } => {
      let tx = 32001;
      const isBlocked = (p: number) =>
        fixedPorts.has(p) || claimedUsrpPorts.has(p) || isReservedDigitalGatewayPort(p);
      while (isBlocked(tx) || isBlocked(tx + 2000)) {
        tx += 10;
        if (tx > 39000) break;
      }
      if (isBlocked(tx) || isBlocked(tx + 2000)) {
        tx = 32101;
        while (isBlocked(tx) || isBlocked(tx + 2000)) {
          tx += 1;
        }
      }
      const rx = tx + 2000;
      claimedUsrpPorts.add(tx);
      claimedUsrpPorts.add(rx);
      return { tx, rx };
    };

    const linkTargetsToVerify: Array<{ spoke: string; hub: string }> = [];

    for (const bridge of localBridges) {
      const nodeNum = (bridge.aslNodeNumber ?? '').replace(/\D/g, '').trim();
      const pairedNode = nodeNum
        ? nodes.find((n) => n.nodeNumber.replace(/\D/g, '').trim() === nodeNum)
        : undefined;

      // Ensure linkToLink = true on both bridge and paired USRP ASL node
      if (!bridge.linkToLink) {
        bridge.linkToLink = true;
        affectedBridgeIds.add(bridge.id);
        repairs.push(`Enabled linktolink = yes on ${bridge.mode} bridge "${bridge.name}" (node ${nodeNum || 'unassigned'}).`);
      }

      // Check USRP port collisions against gateway ports, TLV ports, reserved gateway ranges, or other bridges
      const txInvalid =
        !Number.isFinite(bridge.usrpTxPort) ||
        bridge.usrpTxPort <= 0 ||
        bridge.usrpTxPort === bridge.usrpRxPort ||
        fixedPorts.has(bridge.usrpTxPort) ||
        claimedUsrpPorts.has(bridge.usrpTxPort) ||
        isReservedDigitalGatewayPort(bridge.usrpTxPort);
      const rxInvalid =
        !Number.isFinite(bridge.usrpRxPort) ||
        bridge.usrpRxPort <= 0 ||
        fixedPorts.has(bridge.usrpRxPort) ||
        claimedUsrpPorts.has(bridge.usrpRxPort) ||
        isReservedDigitalGatewayPort(bridge.usrpRxPort);

      if (txInvalid || rxInvalid) {
        const oldTx = bridge.usrpTxPort;
        const oldRx = bridge.usrpRxPort;
        const nextPair = allocSafeUsrpPair();
        bridge.usrpTxPort = nextPair.tx;
        bridge.usrpRxPort = nextPair.rx;
        affectedBridgeIds.add(bridge.id);
        portChangedBridgeIds.add(bridge.id);
        repairs.push(
          `Reassigned colliding USRP ports on ${bridge.mode} bridge "${bridge.name}" from ${oldTx}/${oldRx} to ${nextPair.tx}/${nextPair.rx} (avoiding P25/NXDN/YSF gateway port collisions).`
        );
      } else {
        claimedUsrpPorts.add(bridge.usrpTxPort);
        claimedUsrpPorts.add(bridge.usrpRxPort);
      }

      if (pairedNode) {
        if (pairedNode.rxChannel !== 'usrp') {
          pairedNode.rxChannel = 'usrp';
          repairs.push(`Set ASL node ${nodeNum} channel driver to USRP to match ${bridge.mode} bridge "${bridge.name}".`);
        }
        if (pairedNode.duplex !== 0) {
          pairedNode.duplex = 0;
          repairs.push(`Set private USRP node ${nodeNum} duplex = 0.`);
        }
        if (!pairedNode.linkToLink) {
          pairedNode.linkToLink = true;
          repairs.push(`Enabled linktolink = yes on private USRP node ${nodeNum} (${bridge.mode}).`);
        }
        // Verify crossed USRP ports (ASL txPort === Analog_Bridge rxPort, ASL rxPort === Analog_Bridge txPort)
        if (
          pairedNode.usrpTxPort !== bridge.usrpRxPort ||
          pairedNode.usrpRxPort !== bridge.usrpTxPort
        ) {
          const prevTx = pairedNode.usrpTxPort;
          const prevRx = pairedNode.usrpRxPort;
          pairedNode.usrpTxPort = bridge.usrpRxPort;
          pairedNode.usrpRxPort = bridge.usrpTxPort;
          portChangedBridgeIds.add(bridge.id);
          repairs.push(
            `Aligned crossed USRP ports on ASL node ${nodeNum} (${prevTx ?? 'unset'}/${prevRx ?? 'unset'} → TX ${bridge.usrpRxPort} / RX ${bridge.usrpTxPort}) to match "${bridge.name}".`
          );
        }
        // Upgrade non-permanent *2<hub> or *3<hub> startup macro to bidirectional permanent transceive *813<hub>
        const macro = (pairedNode.startupMacro ?? '').trim();
        const nonPermMatch = macro.match(/^\*(2|3)(\d{3,7})$/);
        if (nonPermMatch?.[2]) {
          const prevPrefix = nonPermMatch[1] === '2' ? 'monitor-only *2' : 'non-permanent *3';
          pairedNode.startupMacro = `*813${nonPermMatch[2]}`;
          repairs.push(
            `Upgraded ASL node ${nodeNum} startup_macro from ${prevPrefix}${nonPermMatch[2]} to permanent transceive *813${nonPermMatch[2]} so it reconnects across reboots.`
          );
        }

        // Determine hub target for live permanent link verification
        const updatedMacro = (pairedNode.startupMacro ?? '').trim();
        const linkMatch = updatedMacro.match(/\*(?:813|73|3)(\d{3,7})/);
        const targetHub =
          (bridge.crossModeHubNode ?? '').replace(/\D/g, '').trim() ||
          linkMatch?.[1] ||
          (hubNodeNumbers.size === 1 ? Array.from(hubNodeNumbers)[0] : '');
        if (targetHub && targetHub !== nodeNum) {
          const mergedSpokeMacro = mergePermanentStartupMacro(pairedNode.startupMacro, targetHub);
          if (mergedSpokeMacro !== (pairedNode.startupMacro ?? '').trim()) {
            pairedNode.startupMacro = mergedSpokeMacro;
            repairs.push(
              `Ensured permanent startup_macro = ${mergedSpokeMacro} on ${bridge.mode} node ${nodeNum} for permanent transceive linking to hub ${targetHub}.`
            );
          }
          linkTargetsToVerify.push({ spoke: nodeNum, hub: targetHub });
        }

        // Ensure remote public ASL3 cross-mode targets are also stored permanently on the hub/gateway node
        const remoteAsl = (bridge.crossModeRemoteAslNode ?? '').replace(/\D/g, '').trim();
        if (targetHub && remoteAsl && targetHub !== remoteAsl) {
          const hubNodeObj = nodes.find((n) => n.nodeNumber.replace(/\D/g, '').trim() === targetHub);
          if (hubNodeObj) {
            const mergedHubMacro = mergePermanentStartupMacro(hubNodeObj.startupMacro, remoteAsl);
            if (mergedHubMacro !== (hubNodeObj.startupMacro ?? '').trim()) {
              hubNodeObj.startupMacro = mergedHubMacro;
              repairs.push(
                `Added permanent startup_macro = ${mergedHubMacro} on ASL hub node ${targetHub} to auto-reconnect remote node ${remoteAsl} after reboot.`
              );
            }
          }
          if (!linkTargetsToVerify.some((p) => p.spoke === targetHub && p.hub === remoteAsl)) {
            linkTargetsToVerify.push({ spoke: targetHub, hub: remoteAsl });
          }
        }
      }
    }

    // 4. Ensure any remaining local USRP nodes have linktolink = yes
    for (const node of nodes) {
      if (node.rxChannel === 'usrp' && node.duplex === 0 && !node.linkToLink) {
        node.linkToLink = true;
        repairs.push(`Enabled linktolink = yes on local USRP node ${node.nodeNumber}.`);
      }
    }

    state.allstar = {
      ...state.allstar,
      nodes,
    };
    persistState();

    // 5. Re-provision modified bridges and deploy updated ASL3 rpt.d configs
    for (const b of state.bridges) {
      if (affectedBridgeIds.has(b.id) || portChangedBridgeIds.has(b.id)) {
        const prov = provisionBridgeInstanceFiles(b, {
          writePrimaryAnalogIni: false,
          writeSharedConfigs: false,
        });
        warnings.push(...prov.warnings);
      }
    }

    try {
      const deployResult = await deployAllStarConfigurations(false);
      if (deployResult.warnings?.length) {
        warnings.push(...deployResult.warnings);
      }
    } catch (err) {
      warnings.push(`ASL3 config deployment warning: ${(err as Error).message}`);
    }

    // 6. On live Debian hosts, restart port-changed bridge daemons, reload/restart Asterisk, and verify *813 links
    const linkedPairs: Array<{ spoke: string; hub: string; linked: boolean; error?: string }> = [];
    if (isLive) {
      for (const b of state.bridges) {
        if (portChangedBridgeIds.has(b.id) && b.enabled) {
          try {
            await startBridgeInstanceServices(b);
          } catch (err) {
            warnings.push(`Failed to restart ${b.name}: ${(err as Error).message}`);
          }
        }
      }

      const waitNodes = Array.from(
        new Set([
          ...Array.from(hubNodeNumbers),
          ...linkTargetsToVerify.map((p) => p.spoke),
        ])
      );
      try {
        await reloadAsteriskForLocalAsl({
          nodeNumber: waitNodes[0],
          waitNodes,
          forceRestart: portChangedBridgeIds.size > 0,
        });
      } catch (err) {
        warnings.push(`Asterisk reload warning: ${(err as Error).message}`);
      }

      for (const pair of linkTargetsToVerify) {
        const resLink = await linkAslNodesWithRetry(pair.spoke, pair.hub, 3, 13);
        linkedPairs.push({
          spoke: pair.spoke,
          hub: pair.hub,
          linked: resLink.linked,
          error: resLink.error,
        });
        if (!resLink.linked && resLink.error) {
          warnings.push(`Link ${pair.spoke} ↔ ${pair.hub} verification warning: ${resLink.error}`);
        }
      }
    }

    appendLog(
      'asterisk.service',
      warnings.length > 0 ? 'WARN' : 'INFO',
      `Cross-mode bridging audit complete: ${repairs.length} repair(s) applied${
        linkedPairs.length > 0
          ? `, ${linkedPairs.filter((p) => p.linked).length}/${linkedPairs.length} *813 links verified`
          : ''
      }`
    );

    res.json({
      ok: true,
      repairs,
      warnings,
      linkedPairs,
      allstar: state.allstar,
      bridges: state.bridges,
      message:
        repairs.length > 0
          ? `Applied ${repairs.length} bridging fix(es) and reloaded Asterisk (module reload app_rpt).`
          : 'Cross-mode topology verified — hub duplex, linktolink = yes, USRP port crossing, and *813 links are all healthy.',
    });
  });

  // --------------------------------------------------------------------------
  // Scheduled ASL Node Connections (Crontab + Link Activity Timer Handoff)
  // --------------------------------------------------------------------------
  function getScheduledConnections(): AslScheduledConnection[] {
    return Array.isArray(state.allstar.scheduledConnections) ? state.allstar.scheduledConnections : [];
  }

  function isLocalAslSchedule(sched: AslScheduledConnection): boolean {
    return !sched.siteId || sched.siteId === 'local';
  }

  function getAslScheduleWorkbenchDir(): string {
    return path.join(DEPLOYED_CONFIG_DIR, 'asl-schedules');
  }

  async function syncSchedulesNow() {
    refreshHostEnv();
    // Only install schedules targeting THIS host into local crontab; remote site schedules sync via Satellite manifest
    const localOnlySchedules = getScheduledConnections().filter(isLocalAslSchedule);
    return syncAslSchedulesToCrontab({
      schedules: localOnlySchedules,
      isLiveMode: hostEnv.mode === 'live-debian',
      workbenchDir: getAslScheduleWorkbenchDir(),
      onLog: (level, msg) => appendLog('asterisk.service', level, msg),
    });
  }

  async function applyPrimarySyncedAslSchedules(
    _siteId: string,
    siteName: string,
    incoming: AslScheduledConnection[]
  ): Promise<{ changed: boolean; count: number }> {
    const sanitizedIncoming: AslScheduledConnection[] = [];
    const seenIds = new Set<string>();
    const nowIso = new Date().toISOString();

    for (const raw of (Array.isArray(incoming) ? incoming : []).slice(0, 200)) {
      if (!raw || typeof raw !== 'object') continue;
      const localNode = String(raw.localNode ?? '').replace(/\D/g, '').slice(0, 7);
      const targetNode = String(raw.targetNode ?? '').replace(/\D/g, '').slice(0, 7);
      if (!/^\d{1,7}$/.test(localNode) || !/^\d{1,7}$/.test(targetNode) || localNode === targetNode) {
        continue;
      }
      const id = sanitizeAslScheduleId(String(raw.id ?? ''));
      if (!id || seenIds.has(id)) continue;
      seenIds.add(id);

      const connectMode: AslScheduleConnectMode =
        raw.connectMode === 'permanent-connect' ||
        raw.connectMode === 'monitor' ||
        raw.connectMode === 'permanent-monitor'
          ? raw.connectMode
          : 'connect';
      const afterDurationAction: AslScheduleAfterAction =
        raw.afterDurationAction === 'disconnect' || raw.afterDurationAction === 'none'
          ? raw.afterDurationAction
          : 'enable_lat';

      sanitizedIncoming.push({
        id,
        label:
          typeof raw.label === 'string'
            ? raw.label.replace(/[\r\n\x00-\x1f\x7f]/g, ' ').trim().slice(0, 80) || undefined
            : undefined,
        enabled: raw.enabled !== false,
        siteId: 'local',
        siteName: siteName ? String(siteName).slice(0, 64) : undefined,
        pushedFromPrimary: true,
        localNode,
        targetNode,
        connectMode,
        daysOfWeek: sanitizeDaysOfWeek(raw.daysOfWeek),
        hour: Math.max(0, Math.min(23, Math.floor(Number(raw.hour ?? 20)))),
        minute: Math.max(0, Math.min(59, Math.floor(Number(raw.minute ?? 0)))),
        durationMinutes: Math.max(0, Math.min(1440, Math.floor(Number(raw.durationMinutes ?? 60)))),
        afterDurationAction,
        createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : nowIso,
        updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : nowIso,
      });
    }

    const current = getScheduledConnections();
    const prevPrimary = current.filter((s) => s.pushedFromPrimary);
    const localOwned = current.filter((s) => !s.pushedFromPrimary);

    const sigOf = (list: AslScheduledConnection[]) =>
      JSON.stringify(
        list.map((s) => ({
          id: s.id,
          label: s.label ?? '',
          enabled: s.enabled,
          localNode: s.localNode,
          targetNode: s.targetNode,
          connectMode: s.connectMode,
          daysOfWeek: s.daysOfWeek,
          hour: s.hour,
          minute: s.minute,
          durationMinutes: s.durationMinutes,
          afterDurationAction: s.afterDurationAction,
        }))
      );

    if (sigOf(prevPrimary) === sigOf(sanitizedIncoming)) {
      return { changed: false, count: sanitizedIncoming.length };
    }

    state.allstar = {
      ...state.allstar,
      scheduledConnections: [...localOwned, ...sanitizedIncoming],
    };
    persistState();
    await syncSchedulesNow();
    return { changed: true, count: sanitizedIncoming.length };
  }

  app.get('/api/allstar/schedules', (_req, res) => {
    refreshHostEnv();
    const isLive = hostEnv.mode === 'live-debian';
    const schedules = getScheduledConnections();
    const localOnly = schedules.filter(isLocalAslSchedule);
    const scriptPath = isLive
      ? LIVE_ASL_SCHED_SCRIPT_PATH
      : path.join(getAslScheduleWorkbenchDir(), 'asl_scheduled_link.sh');
    const crontabPreview = localOnly.flatMap((s) => buildAslScheduleCronLines(s, scriptPath));
    res.json({
      mode: hostEnv.mode,
      scriptPath,
      schedules,
      crontabPreview,
    });
  });

  app.post('/api/allstar/schedules', async (req, res) => {
    const body = req.body as Partial<AslScheduledConnection>;
    const rawSiteId = typeof body?.siteId === 'string' ? body.siteId.trim() : '';
    const isRemote = Boolean(rawSiteId && rawSiteId !== 'local');
    let resolvedSiteName: string | undefined;
    if (isRemote) {
      const overview = announcementEngine.getSyncOverviewForAsl();
      const matchedSite = overview.sites.find((s) => s.siteId === rawSiteId);
      if (!matchedSite) {
        res.status(404).json({ error: `Remote site "${rawSiteId}" is not registered.` });
        return;
      }
      resolvedSiteName = matchedSite.siteName;
    }

    const localNode = String(body?.localNode ?? '').replace(/\D/g, '').slice(0, 7);
    const targetNode = String(body?.targetNode ?? '').replace(/\D/g, '').slice(0, 7);
    if (!/^\d{1,7}$/.test(localNode) || !/^\d{1,7}$/.test(targetNode)) {
      res.status(400).json({ error: 'Valid numeric local and target ASL node numbers are required.' });
      return;
    }
    if (localNode === targetNode) {
      res.status(400).json({ error: 'Local node and target node cannot be the same.' });
      return;
    }

    const connectMode: AslScheduleConnectMode =
      body?.connectMode === 'permanent-connect' ||
      body?.connectMode === 'monitor' ||
      body?.connectMode === 'permanent-monitor'
        ? body.connectMode
        : 'connect';
    const afterDurationAction: AslScheduleAfterAction =
      body?.afterDurationAction === 'disconnect' || body?.afterDurationAction === 'none'
        ? body.afterDurationAction
        : 'enable_lat';
    const daysOfWeek = sanitizeDaysOfWeek(body?.daysOfWeek);
    const hour = Math.max(0, Math.min(23, Math.floor(Number(body?.hour ?? 20))));
    const minute = Math.max(0, Math.min(59, Math.floor(Number(body?.minute ?? 0))));
    const durationMinutes = Math.max(0, Math.min(1440, Math.floor(Number(body?.durationMinutes ?? 60))));
    const label = String(body?.label ?? '')
      .replace(/[\r\n\x00-\x1f\x7f]/g, ' ')
      .trim()
      .slice(0, 80);

    const nowIso = new Date().toISOString();
    const entry: AslScheduledConnection = {
      id: sanitizeAslScheduleId(`asl_${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}`),
      label: label || undefined,
      enabled: body?.enabled !== false,
      siteId: isRemote ? rawSiteId : 'local',
      siteName: isRemote ? resolvedSiteName : undefined,
      localNode,
      targetNode,
      connectMode,
      daysOfWeek,
      hour,
      minute,
      durationMinutes,
      afterDurationAction,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    const nextList = [...getScheduledConnections(), entry];
    state.allstar = { ...state.allstar, scheduledConnections: nextList };
    persistState();

    if (isRemote) {
      announcementEngine.markSitePendingAslSync(rawSiteId);
      const localOnly = nextList.filter(isLocalAslSchedule);
      const scriptPath =
        hostEnv.mode === 'live-debian'
          ? LIVE_ASL_SCHED_SCRIPT_PATH
          : path.join(getAslScheduleWorkbenchDir(), 'asl_scheduled_link.sh');
      res.status(201).json({
        ok: true,
        schedule: entry,
        schedules: nextList,
        scriptPath,
        crontabPreview: localOnly.flatMap((s) => buildAslScheduleCronLines(s, scriptPath)),
        syncedToHostCrontab: false,
        message: `Scheduled connection saved for remote site "${resolvedSiteName}" — will install into its crontab on next poll.`,
      });
      return;
    }

    const syncResult = await syncSchedulesNow();
    res.status(201).json({
      ok: true,
      schedule: entry,
      schedules: nextList,
      scriptPath: syncResult.scriptPath,
      crontabPreview: syncResult.cronLines,
      syncedToHostCrontab: syncResult.syncedToHostCrontab,
      warning: syncResult.warning,
      message: syncResult.syncedToHostCrontab
        ? `Scheduled connection added and installed in system crontab (${syncResult.cronLines.length} total entry line(s)).`
        : syncResult.warning || `Scheduled connection saved (${hostEnv.mode}).`,
    });
  });

  app.put('/api/allstar/schedules/:id', async (req, res) => {
    const id = sanitizeAslScheduleId(req.params.id);
    const current = getScheduledConnections();
    const idx = current.findIndex((item) => item.id === id);
    if (idx === -1) {
      res.status(404).json({ error: 'Scheduled connection not found.' });
      return;
    }

    const prev = current[idx];
    const body = req.body as Partial<AslScheduledConnection>;
    const localNode =
      body?.localNode !== undefined
        ? String(body.localNode).replace(/\D/g, '').slice(0, 7)
        : prev.localNode;
    const targetNode =
      body?.targetNode !== undefined
        ? String(body.targetNode).replace(/\D/g, '').slice(0, 7)
        : prev.targetNode;

    if (!/^\d{1,7}$/.test(localNode) || !/^\d{1,7}$/.test(targetNode) || localNode === targetNode) {
      res.status(400).json({ error: 'Valid distinct local and target ASL node numbers are required.' });
      return;
    }

    const updated: AslScheduledConnection = {
      ...prev,
      label:
        body?.label !== undefined
          ? String(body.label).replace(/[\r\n\x00-\x1f\x7f]/g, ' ').trim().slice(0, 80) || undefined
          : prev.label,
      enabled: typeof body?.enabled === 'boolean' ? body.enabled : prev.enabled,
      localNode,
      targetNode,
      connectMode:
        body?.connectMode === 'connect' ||
        body?.connectMode === 'permanent-connect' ||
        body?.connectMode === 'monitor' ||
        body?.connectMode === 'permanent-monitor'
          ? body.connectMode
          : prev.connectMode,
      daysOfWeek: body?.daysOfWeek !== undefined ? sanitizeDaysOfWeek(body.daysOfWeek) : prev.daysOfWeek,
      hour:
        body?.hour !== undefined
          ? Math.max(0, Math.min(23, Math.floor(Number(body.hour))))
          : prev.hour,
      minute:
        body?.minute !== undefined
          ? Math.max(0, Math.min(59, Math.floor(Number(body.minute))))
          : prev.minute,
      durationMinutes:
        body?.durationMinutes !== undefined
          ? Math.max(0, Math.min(1440, Math.floor(Number(body.durationMinutes))))
          : prev.durationMinutes,
      afterDurationAction:
        body?.afterDurationAction === 'enable_lat' ||
        body?.afterDurationAction === 'disconnect' ||
        body?.afterDurationAction === 'none'
          ? body.afterDurationAction
          : prev.afterDurationAction,
      updatedAt: new Date().toISOString(),
    };

    const nextList = current.map((item, i) => (i === idx ? updated : item));
    state.allstar = { ...state.allstar, scheduledConnections: nextList };
    persistState();

    if (!isLocalAslSchedule(updated) && updated.siteId) {
      announcementEngine.markSitePendingAslSync(updated.siteId);
      const localOnly = nextList.filter(isLocalAslSchedule);
      const scriptPath =
        hostEnv.mode === 'live-debian'
          ? LIVE_ASL_SCHED_SCRIPT_PATH
          : path.join(getAslScheduleWorkbenchDir(), 'asl_scheduled_link.sh');
      res.json({
        ok: true,
        schedule: updated,
        schedules: nextList,
        scriptPath,
        crontabPreview: localOnly.flatMap((s) => buildAslScheduleCronLines(s, scriptPath)),
        syncedToHostCrontab: false,
        message: `Scheduled connection updated for "${updated.siteName || updated.siteId}" — will sync on next poll.`,
      });
      return;
    }

    const syncResult = await syncSchedulesNow();
    const toggledEnabled = prev.enabled !== updated.enabled;
    const statusMsg = syncResult.syncedToHostCrontab
      ? toggledEnabled
        ? updated.enabled
          ? 'Scheduled connection enabled and active in system crontab.'
          : 'Scheduled connection paused (commented out in system crontab).'
        : 'Scheduled connection updated and synced to crontab.'
      : syncResult.warning ||
        (toggledEnabled
          ? updated.enabled
            ? 'Scheduled connection enabled.'
            : 'Scheduled connection paused.'
          : 'Scheduled connection updated.');
    res.json({
      ok: true,
      schedule: updated,
      schedules: nextList,
      scriptPath: syncResult.scriptPath,
      crontabPreview: syncResult.cronLines,
      syncedToHostCrontab: syncResult.syncedToHostCrontab,
      warning: syncResult.warning,
      message: statusMsg,
    });
  });

  app.delete('/api/allstar/schedules/:id', async (req, res) => {
    const id = sanitizeAslScheduleId(req.params.id);
    const current = getScheduledConnections();
    const removed = current.find((item) => item.id === id);
    if (!removed) {
      res.status(404).json({ error: 'Scheduled connection not found.' });
      return;
    }
    const nextList = current.filter((item) => item.id !== id);

    state.allstar = { ...state.allstar, scheduledConnections: nextList };
    persistState();

    if (!isLocalAslSchedule(removed) && removed.siteId) {
      announcementEngine.markSitePendingAslSync(removed.siteId);
      const localOnly = nextList.filter(isLocalAslSchedule);
      const scriptPath =
        hostEnv.mode === 'live-debian'
          ? LIVE_ASL_SCHED_SCRIPT_PATH
          : path.join(getAslScheduleWorkbenchDir(), 'asl_scheduled_link.sh');
      res.json({
        ok: true,
        schedules: nextList,
        scriptPath,
        crontabPreview: localOnly.flatMap((s) => buildAslScheduleCronLines(s, scriptPath)),
        syncedToHostCrontab: false,
        message: `Scheduled connection deleted for "${removed.siteName || removed.siteId}" — will be removed from its crontab on next poll.`,
      });
      return;
    }

    const syncResult = await syncSchedulesNow();
    res.json({
      ok: true,
      schedules: nextList,
      scriptPath: syncResult.scriptPath,
      crontabPreview: syncResult.cronLines,
      syncedToHostCrontab: syncResult.syncedToHostCrontab,
      warning: syncResult.warning,
      message: syncResult.syncedToHostCrontab
        ? 'Scheduled connection deleted and removed from system crontab.'
        : syncResult.warning || 'Scheduled connection deleted.',
    });
  });

  app.post('/api/allstar/schedules/:id/run', async (req, res) => {
    const id = sanitizeAslScheduleId(req.params.id);
    const sched = getScheduledConnections().find((item) => item.id === id);
    if (!sched) {
      res.status(404).json({ error: 'Scheduled connection not found.' });
      return;
    }

    const phase = req.body?.phase === 'finish' ? 'finish' : 'connect';

    // Remote site schedule: queue the equivalent ASL command(s) for that Satellite
    if (!isLocalAslSchedule(sched) && sched.siteId) {
      const session = getSessionFromRequest(req);
      const requestedBy = session?.username || 'admin';
      const actionsToQueue: Array<{ action: AslConnectionActionType; targetNode?: string }> = [];

      if (phase === 'connect') {
        if (sched.durationMinutes > 0 && sched.afterDurationAction === 'enable_lat') {
          actionsToQueue.push({ action: 'lat-disable' });
        }
        actionsToQueue.push({ action: sched.connectMode, targetNode: sched.targetNode });
        if (sched.durationMinutes === 0 && sched.afterDurationAction === 'enable_lat') {
          actionsToQueue.push({ action: 'lat-enable' });
        }
      } else {
        if (sched.afterDurationAction === 'enable_lat') {
          actionsToQueue.push({ action: 'lat-enable' });
        } else if (sched.afterDurationAction === 'disconnect') {
          actionsToQueue.push({ action: 'disconnect', targetNode: sched.targetNode });
        }
      }

      if (actionsToQueue.length === 0) {
        res.json({
          ok: true,
          message: `No post-duration action configured for "${sched.siteName || sched.siteId}" Node ${sched.localNode}.`,
        });
        return;
      }

      let lastSiteName = sched.siteName || sched.siteId;
      let siteOnline = false;
      let pollIntervalSec = 10;
      for (const item of actionsToQueue) {
        const queued = announcementEngine.queueRemoteAslCommand({
          siteId: sched.siteId,
          localNode: sched.localNode,
          targetNode: item.targetNode,
          action: item.action,
          requestedBy,
        });
        if (!queued.ok) {
          res.status(queued.status).json({ ok: false, error: queued.error });
          return;
        }
        lastSiteName = queued.siteName;
        siteOnline = queued.siteOnline;
        pollIntervalSec = queued.pollIntervalSec || 10;
      }

      res.json({
        ok: true,
        queued: true,
        message: `Queued scheduled "${phase}" action for ${lastSiteName} Node ${sched.localNode} → ${sched.targetNode} (${
          siteOnline ? `runs on next poll ~${pollIntervalSec}s` : 'site offline — queued until reconnect'
        }).`,
      });
      return;
    }

    const syncResult = await syncSchedulesNow();

    refreshHostEnv();
    if (hostEnv.mode !== 'live-debian') {
      const cmdDesc = `${syncResult.scriptPath} ${phase} ${sched.id} ${sched.localNode} ${sched.targetNode} ${sched.connectMode} ${sched.afterDurationAction}`;
      appendLog('asterisk.service', 'INFO', `[Workbench] Would run scheduled action: ${cmdDesc}`);
      res.json({
        ok: true,
        message: `Workbench preview: would run "${phase}" for Node ${sched.localNode} → ${sched.targetNode}.`,
      });
      return;
    }

    try {
      const { stdout, stderr } = await execFileAsync(
        syncResult.scriptPath,
        [phase, sched.id, sched.localNode, sched.targetNode, sched.connectMode, sched.afterDurationAction],
        { timeout: 15_000 }
      );
      res.json({
        ok: true,
        output: `${stdout || ''}${stderr ? `\n${stderr}` : ''}`.trim(),
        message:
          phase === 'finish'
            ? sched.afterDurationAction === 'enable_lat'
              ? `Activated Link Activity Timer (cop 45) on Node ${sched.localNode}.`
              : `Executed post-duration action (${sched.afterDurationAction}) for Node ${sched.localNode} → ${sched.targetNode}.`
            : `Executed scheduled connect on Node ${sched.localNode} → ${sched.targetNode}.`,
      });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: `Scheduled runner failed: ${(err as Error).message}`,
      });
    }
  });

  // Asterisk Loaded Modules Diagnostic Endpoint (asterisk -rx "module show like rpt")
  app.get('/api/asterisk/modules', async (_req, res) => {
    refreshHostEnv();
    const command = 'asterisk -rx "module show like rpt"';
    const checkedAt = new Date().toISOString();
    const requiredModules = ['chan_dahdi.so', 'chan_usrp.so', 'chan_simpleusb.so', 'app_rpt.so'];

    let modulesConfRaw = '';
    try {
      if (fs.existsSync('/etc/asterisk/modules.conf')) {
        modulesConfRaw = fs.readFileSync('/etc/asterisk/modules.conf', 'utf8');
      }
    } catch {
      modulesConfRaw = '';
    }

    const isConfiguredLoad = (mod: string): boolean => {
      if (!modulesConfRaw) return false;
      const base = mod.replace(/\.so$/i, '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      return new RegExp(`^\\s*load\\s*=>?\\s*${base}(?:\\.so)?\\b`, 'im').test(modulesConfRaw);
    };

    if (hostEnv.mode !== 'live-debian') {
      res.json({
        ok: true,
        available: false,
        mode: hostEnv.mode,
        command,
        checkedAt,
        output:
          'Workbench preview mode — deploy to your Debian 13 ASL3 host to run live `asterisk -rx "module show like rpt"` diagnostics.\nCore modules configured via /etc/asterisk/modules.conf: load => chan_dahdi.so, load => chan_usrp.so, load => chan_simpleusb.so',
        coreModules: requiredModules.map((mod) => ({
          module: mod,
          loaded: false,
          configuredInModulesConf: mod === 'app_rpt.so' ? true : isConfiguredLoad(mod),
        })),
      });
      return;
    }

    try {
      const { stdout, stderr } = await execFileAsync(
        'asterisk',
        ['-rx', 'module show like rpt'],
        { timeout: 6000 }
      );
      const output = `${stdout || ''}${stderr ? `\n${stderr}` : ''}`.trim();

      const coreModules = await Promise.all(
        requiredModules.map(async (mod) => {
          const base = mod.replace(/\.so$/i, '');
          let loaded = false;
          try {
            const { stdout: mOut } = await execFileAsync(
              'asterisk',
              ['-rx', `module show like ${base}`],
              { timeout: 4000 }
            );
            loaded =
              new RegExp(`${base}\\.so\\b`, 'i').test(mOut) &&
              !/\b0 modules loaded\b/i.test(mOut);
          } catch {
            loaded = false;
          }
          return {
            module: mod,
            loaded,
            configuredInModulesConf: mod === 'app_rpt.so' ? true : isConfiguredLoad(mod),
          };
        })
      );

      res.json({
        ok: true,
        available: true,
        mode: hostEnv.mode,
        command,
        checkedAt,
        output: output || '(no output returned)',
        coreModules,
      });
    } catch (err) {
      res.status(500).json({
        ok: false,
        available: false,
        mode: hostEnv.mode,
        command,
        checkedAt,
        error: `Failed to execute ${command}: ${(err as Error).message}`,
        coreModules: requiredModules.map((mod) => ({
          module: mod,
          loaded: false,
          configuredInModulesConf: mod === 'app_rpt.so' ? true : isConfiguredLoad(mod),
        })),
      });
    }
  });

  app.get('/api/qx18b/devices', async (_req, res) => {
    refreshHostEnv();
    const audioInputs: Qx18bAudioDevice[] = [];
    const audioOutputs: Qx18bAudioDevice[] = [];
    const inputDevices: Qx18bInputDevice[] = [];

    if (hostEnv.mode !== 'live-debian') {
      const preview: Qx18bDevicesResponse = {
        available: false,
        audioInputs: [],
        audioOutputs: [],
        inputDevices: [],
        message:
          'Workbench preview: connect your QX-18B USB speaker-mic to your Debian 13 host and click Scan USB Devices to detect its ALSA audio and USB HID PTT paths.',
      };
      res.json(preview);
      return;
    }

    const QX18B_AUDIO_RE =
      /uacdemo|jieli|7273:8378|c-?media|cm108|cm119|usb[-\s]*audio|qx-?18|kt\s*usb|pnp\s*sound|speaker/i;
    const QX18B_HID_RE =
      /uacdemo|jieli|7273:8378|c-?media|cm108|cm119|usb.*audio|pnp.*sound|qx-?18|kt/i;

    const readTrimmed = (filePath: string): string => {
      try {
        return fs.readFileSync(filePath, 'utf8').trim();
      } catch {
        return '';
      }
    };

    const addAudioDevice = (list: Qx18bAudioDevice[], item: Qx18bAudioDevice) => {
      if (!list.some((d) => d.card === item.card && d.device === item.device)) {
        list.push(item);
      }
    };

    // 1) Primary ALSA discovery directly from Linux kernel /proc/asound (no alsa-utils required)
    const cardInfo = new Map<number, { id: string; label: string; detail: string; usbId: string }>();
    try {
      const cardsText = readTrimmed('/proc/asound/cards');
      let lastCard: number | null = null;
      for (const line of cardsText.split(/\r?\n/)) {
        const m = line.match(/^\s*(\d+)\s+\[([^\]]+)\]:\s*(.+)$/);
        if (m) {
          const card = Number(m[1]);
          const id = m[2].trim();
          const label = m[3].trim();
          const usbId = readTrimmed(`/proc/asound/card${card}/usbid`);
          cardInfo.set(card, { id, label, detail: '', usbId });
          lastCard = card;
        } else if (lastCard !== null && line.trim()) {
          const info = cardInfo.get(lastCard);
          if (info && !info.detail) {
            info.detail = line.trim();
          }
        }
      }

      const pcmText = readTrimmed('/proc/asound/pcm');
      for (const line of pcmText.split(/\r?\n/)) {
        const m = line.match(/^(\d+)-(\d+):\s*([^:]+?)\s*:\s*([^:]+?)\s*:\s*(.+)$/);
        if (!m) continue;
        const card = Number(m[1]);
        const device = Number(m[2]);
        const pcmId = m[3].trim();
        const pcmName = m[4].trim();
        const caps = m[5].toLowerCase();
        const info = cardInfo.get(card);
        const cardId = info?.id || `card${card}`;
        const cardLabel = info?.label || pcmId;
        const usbTag = info?.usbId ? `, USB ${info.usbId}` : '';
        const displayName = `${cardLabel} — ${pcmName} (${cardId}${usbTag})`;
        const matchBlob = `${cardId} ${cardLabel} ${info?.detail || ''} ${pcmId} ${pcmName} ${info?.usbId || ''}`;
        const isLikelyQx18b = QX18B_AUDIO_RE.test(matchBlob);

        if (caps.includes('capture')) {
          addAudioDevice(audioInputs, {
            alsaId: `plughw:${card},${device}`,
            card,
            device,
            name: displayName,
            direction: 'input',
            isLikelyQx18b,
          });
        }
        if (caps.includes('playback')) {
          addAudioDevice(audioOutputs, {
            alsaId: `plughw:${card},${device}`,
            card,
            device,
            name: displayName,
            direction: 'output',
            isLikelyQx18b,
          });
        }
      }
    } catch {
      // Non-fatal
    }

    // 2) Supplement/merge with arecord -l / aplay -l (forced C locale)
    const parseAlsaCards = (stdout: string, direction: 'input' | 'output'): Qx18bAudioDevice[] => {
      const list: Qx18bAudioDevice[] = [];
      for (const line of stdout.split(/\r?\n/)) {
        const m = line.match(/^card\s+(\d+):\s+([^\s[]+)\s+\[([^\]]+)\],\s+device\s+(\d+):\s+(.+)$/i);
        if (!m) continue;
        const card = Number(m[1]);
        const cardId = m[2];
        const cardName = m[3];
        const device = Number(m[4]);
        const desc = m[5].trim();
        const usbId = cardInfo.get(card)?.usbId || '';
        const usbTag = usbId ? `, USB ${usbId}` : '';
        list.push({
          alsaId: `plughw:${card},${device}`,
          card,
          device,
          name: `${cardName} — ${desc} (${cardId}${usbTag})`,
          direction,
          isLikelyQx18b: QX18B_AUDIO_RE.test(`${cardName} ${desc} ${cardId} ${usbId}`),
        });
      }
      return list;
    };

    try {
      const cmdEnv = { ...process.env, LC_ALL: 'C', LANG: 'C' };
      const [rec, play] = await Promise.all([
        execFileAsync('arecord', ['-l'], { timeout: 5000, env: cmdEnv }).catch(() => ({ stdout: '' })),
        execFileAsync('aplay', ['-l'], { timeout: 5000, env: cmdEnv }).catch(() => ({ stdout: '' })),
      ]);
      for (const d of parseAlsaCards(rec.stdout || '', 'input')) {
        addAudioDevice(audioInputs, d);
      }
      for (const d of parseAlsaCards(play.stdout || '', 'output')) {
        addAudioDevice(audioOutputs, d);
      }
    } catch {
      // Non-fatal
    }

    // 3) Fallback via /sys/class/sound if /proc/asound and alsa-utils yielded nothing
    if (audioInputs.length === 0 && audioOutputs.length === 0) {
      try {
        if (fs.existsSync('/sys/class/sound')) {
          for (const entry of fs.readdirSync('/sys/class/sound')) {
            const m = entry.match(/^pcmC(\d+)D(\d+)([cp])$/);
            if (!m) continue;
            const card = Number(m[1]);
            const device = Number(m[2]);
            const dir: 'input' | 'output' = m[3] === 'c' ? 'input' : 'output';
            const cardId = readTrimmed(`/sys/class/sound/card${card}/id`) || `card${card}`;
            const product = readTrimmed(`/sys/class/sound/card${card}/device/product`);
            const name = product ? `${product} (${cardId})` : `${cardId} PCM ${device}`;
            const item: Qx18bAudioDevice = {
              alsaId: `plughw:${card},${device}`,
              card,
              device,
              name,
              direction: dir,
              isLikelyQx18b: QX18B_AUDIO_RE.test(`${cardId} ${product}`),
            };
            addAudioDevice(dir === 'input' ? audioInputs : audioOutputs, item);
          }
        }
      } catch {
        // Non-fatal
      }
    }

    // 4) USB HID input devices (/dev/input/by-id and /dev/hidraw*)
    try {
      if (fs.existsSync('/dev/input/by-id')) {
        for (const entry of fs.readdirSync('/dev/input/by-id').sort()) {
          if (!/event/i.test(entry)) continue;
          const fullPath = `/dev/input/by-id/${entry}`;
          const isMouse = /event-mouse$/i.test(entry);
          const isLikely = !isMouse && QX18B_HID_RE.test(entry);
          inputDevices.push({
            path: fullPath,
            name: entry,
            type: 'evdev',
            isLikelyQx18b: isLikely,
          });
        }
      }
      if (fs.existsSync('/dev')) {
        for (const entry of fs.readdirSync('/dev').sort()) {
          if (!/^hidraw\d+$/.test(entry)) continue;
          const uevent = readTrimmed(`/sys/class/hidraw/${entry}/device/uevent`);
          const hidName = uevent.match(/^HID_NAME=(.+)$/m)?.[1]?.trim() || '';
          const hidId = uevent.match(/^HID_ID=(.+)$/m)?.[1]?.trim() || '';
          const vidPidMatch = hidId.match(/^[0-9A-Fa-f]+:0*([0-9A-Fa-f]{4}):0*([0-9A-Fa-f]{4})$/);
          const vidPid = vidPidMatch ? `${vidPidMatch[1].toLowerCase()}:${vidPidMatch[2].toLowerCase()}` : '';
          const displayName = hidName
            ? `${entry} — ${hidName}${vidPid ? ` (${vidPid})` : ''}`
            : entry;
          inputDevices.push({
            path: `/dev/${entry}`,
            name: displayName,
            type: 'hidraw',
            isLikelyQx18b: QX18B_HID_RE.test(`${hidName} ${vidPid}`),
          });
        }
      }
      // Sort likely QX-18B devices first, preferring -event-kbd over other interfaces
      inputDevices.sort((a, b) => {
        const score = (d: Qx18bInputDevice) => {
          let s = 0;
          if (d.isLikelyQx18b) s += 100;
          if (d.type === 'evdev') s += 20;
          if (/event-kbd$/i.test(d.path)) s += 10;
          return s;
        };
        return score(b) - score(a);
      });
    } catch {
      // Non-fatal
    }

    // 5) Helpful diagnostic when USB mic is plugged in but no ALSA audio cards appear
    let diagnosticSuffix = '';
    if (audioInputs.length === 0 && audioOutputs.length === 0) {
      try {
        if (fs.existsSync('/sys/bus/usb/devices')) {
          for (const entry of fs.readdirSync('/sys/bus/usb/devices').slice(0, 64)) {
            if (entry.includes(':')) continue;
            const base = `/sys/bus/usb/devices/${entry}`;
            const vid = readTrimmed(`${base}/idVendor`).toLowerCase();
            const pid = readTrimmed(`${base}/idProduct`).toLowerCase();
            if (!vid || !pid) continue;
            const prod = readTrimmed(`${base}/product`);
            const mfr = readTrimmed(`${base}/manufacturer`);
            const serial = readTrimmed(`${base}/serial`);
            const blob = `${vid}:${pid} ${prod} ${mfr} ${serial}`;
            if (QX18B_AUDIO_RE.test(blob)) {
              diagnosticSuffix = ` Found USB device ${vid}:${pid} (${prod || mfr || 'USB Audio'}${serial ? ` / ${serial}` : ''}), but no ALSA sound card is bound — run "sudo modprobe snd-usb-audio" and check "cat /proc/asound/cards" (or pass /dev/snd through if running in a VM/container).`;
              break;
            }
          }
        }
      } catch {
        // Non-fatal
      }
    }

    const payload: Qx18bDevicesResponse = {
      available: true,
      audioInputs,
      audioOutputs,
      inputDevices,
      message: `Detected ${audioInputs.length} audio capture device(s), ${audioOutputs.length} playback device(s), and ${inputDevices.length} USB HID input device(s).${diagnosticSuffix}`,
    };
    res.json(payload);
  });

  app.post('/api/qx18b/detect-ptt', async (req, res) => {
    refreshHostEnv();
    if (hostEnv.mode !== 'live-debian') {
      res.json({
        ok: false,
        mode: 'workbench',
        error:
          'Host evdev capture is available on a live Debian/Raspberry Pi host. Use "Detect in Browser" to test a QX18B plugged into this computer.',
      });
      return;
    }

    const rawPath = typeof req.body?.devicePath === 'string' ? req.body.devicePath.trim() : '';
    const safePath =
      rawPath && /^\/dev\/input\/(event\d+|by-id\/[a-zA-Z0-9._:-]{1,128})$/.test(rawPath) && !rawPath.includes('..')
        ? rawPath
        : '';

    const pyProbe = [
      'import glob, json, os, select, struct, sys, time',
      'EV_KEY = 1',
      'EV_STRUCT = struct.Struct("llHHi")',
      'EV_SIZE = EV_STRUCT.size',
      'KEY_NAMES = {',
      '    1:"KEY_ESC",2:"KEY_1",3:"KEY_2",4:"KEY_3",5:"KEY_4",6:"KEY_5",7:"KEY_6",8:"KEY_7",9:"KEY_8",10:"KEY_9",11:"KEY_0",',
      '    14:"KEY_BACKSPACE",15:"KEY_TAB",16:"KEY_Q",17:"KEY_W",18:"KEY_E",19:"KEY_R",20:"KEY_T",21:"KEY_Y",22:"KEY_U",23:"KEY_I",24:"KEY_O",25:"KEY_P",',
      '    28:"KEY_ENTER",29:"KEY_LEFTCTRL",30:"KEY_A",31:"KEY_S",32:"KEY_D",33:"KEY_F",34:"KEY_G",35:"KEY_H",36:"KEY_J",37:"KEY_K",38:"KEY_L",',
      '    42:"KEY_LEFTSHIFT",44:"KEY_Z",45:"KEY_X",46:"KEY_C",47:"KEY_V",48:"KEY_B",49:"KEY_N",50:"KEY_M",',
      '    54:"KEY_RIGHTSHIFT",56:"KEY_LEFTALT",57:"KEY_SPACE",58:"KEY_CAPSLOCK",',
      '    59:"KEY_F1",60:"KEY_F2",61:"KEY_F3",62:"KEY_F4",63:"KEY_F5",64:"KEY_F6",65:"KEY_F7",66:"KEY_F8",67:"KEY_F9",68:"KEY_F10",',
      '    70:"KEY_SCROLLLOCK",87:"KEY_F11",88:"KEY_F12",96:"KEY_KPENTER",97:"KEY_RIGHTCTRL",100:"KEY_RIGHTALT",',
      '    102:"KEY_HOME",103:"KEY_UP",104:"KEY_PAGEUP",105:"KEY_LEFT",106:"KEY_RIGHT",107:"KEY_END",108:"KEY_DOWN",109:"KEY_PAGEDOWN",',
      '    110:"KEY_INSERT",111:"KEY_DELETE",113:"KEY_MUTE",114:"KEY_VOLUMEDOWN",115:"KEY_VOLUMEUP",119:"KEY_PAUSE",',
      '    163:"KEY_NEXTSONG",164:"KEY_PLAYPAUSE",165:"KEY_PREVIOUSSONG",166:"KEY_STOPCD",',
      '    183:"KEY_F13",184:"KEY_F14",185:"KEY_F15",186:"KEY_F16",187:"KEY_F17",188:"KEY_F18",',
      '    189:"KEY_F19",190:"KEY_F20",191:"KEY_F21",192:"KEY_F22",193:"KEY_F23",194:"KEY_F24",',
      '    248:"KEY_MICMUTE",256:"BTN_0",257:"BTN_1",258:"BTN_2",272:"BTN_LEFT",273:"BTN_RIGHT",274:"BTN_MIDDLE",',
      '    288:"BTN_TRIGGER",289:"BTN_THUMB",290:"BTN_THUMB2",304:"BTN_SOUTH",305:"BTN_EAST",',
      '}',
      'try:',
      '    import evdev as _evdev',
      'except Exception:',
      '    _evdev = None',
      'def key_name_for(code):',
      '    if _evdev is not None:',
      '        raw = _evdev.ecodes.KEY.get(code) or _evdev.ecodes.BTN.get(code)',
      '        if raw:',
      '            return raw[0] if isinstance(raw, (list, tuple)) else str(raw)',
      '    return KEY_NAMES.get(code, f"KEY_{code}")',
      'def read_dev_name(rp):',
      '    base = os.path.basename(rp)',
      '    try:',
      '        with open(f"/sys/class/input/{base}/device/name", "r", encoding="utf-8", errors="ignore") as f:',
      '            return f.read().strip() or base',
      '    except OSError:',
      '        return base',
      'by_id_map = {}',
      'if os.path.isdir("/dev/input/by-id"):',
      '    for entry in sorted(os.listdir("/dev/input/by-id")):',
      '        full = os.path.join("/dev/input/by-id", entry)',
      '        try:',
      '            rp = os.path.realpath(full)',
      '            if rp.startswith("/dev/input/event") and rp not in by_id_map:',
      '                by_id_map[rp] = full',
      '        except OSError:',
      '            pass',
      'target = sys.argv[1] if len(sys.argv) > 1 else ""',
      'candidates = []',
      'if target:',
      '    candidates.append(target)',
      'candidates.extend(sorted(glob.glob("/dev/input/event*"))[:32])',
      'seen_rp = set()',
      'fds = {}',
      'perm_errors = 0',
      'for p in candidates:',
      '    try:',
      '        rp = os.path.realpath(p)',
      '        if not rp.startswith("/dev/input/event") or rp in seen_rp:',
      '            continue',
      '        seen_rp.add(rp)',
      '        fd = os.open(rp, os.O_RDONLY | os.O_NONBLOCK)',
      '        fds[fd] = (by_id_map.get(rp, rp), read_dev_name(rp))',
      '    except PermissionError:',
      '        perm_errors += 1',
      '    except OSError:',
      '        pass',
      'if not fds:',
      '    if perm_errors > 0:',
      '        msg = "Permission denied reading /dev/input/event*. Add the service user to the input group (sudo usermod -aG input $USER) or run as root."',
      '    else:',
      '        msg = "No readable /dev/input/event* HID devices found. Verify the QX18B mic is plugged into this host."',
      '    print(json.dumps({"ok": False, "error": msg}))',
      '    sys.exit(0)',
      'found = None',
      'try:',
      '    deadline = time.monotonic() + 6.0',
      '    while time.monotonic() < deadline and not found:',
      '        rem = max(0.05, deadline - time.monotonic())',
      '        r, _, _ = select.select(list(fds.keys()), [], [], min(0.25, rem))',
      '        for fd in r:',
      '            try:',
      '                buf = os.read(fd, 4096)',
      '            except OSError:',
      '                continue',
      '            usable = len(buf) - (len(buf) % EV_SIZE)',
      '            for off in range(0, usable, EV_SIZE):',
      '                _s, _us, ev_type, ev_code, ev_val = EV_STRUCT.unpack_from(buf, off)',
      '                if ev_type == EV_KEY and ev_val == 1:',
      '                    dev_path, dev_name = fds[fd]',
      '                    found = {"ok": True, "keyCode": key_name_for(ev_code), "numericCode": int(ev_code), "devicePath": dev_path, "deviceName": dev_name}',
      '                    break',
      '            if found:',
      '                break',
      'finally:',
      '    for fd in list(fds.keys()):',
      '        try:',
      '            os.close(fd)',
      '        except OSError:',
      '            pass',
      'if found:',
      '    print(json.dumps(found))',
      'else:',
      '    print(json.dumps({"ok": False, "timeout": True, "error": "No key press detected within 6 seconds. Press PTT while listening, or check /dev/hidraw* if your mic uses raw HID."}))',
    ].join('\n');

    try {
      const { stdout } = await execFileAsync('python3', ['-c', pyProbe, safePath], {
        timeout: 9000,
        maxBuffer: 128 * 1024,
      });
      const line = stdout.trim().split(/\r?\n/).pop() || '{}';
      const parsed = JSON.parse(line) as {
        ok?: boolean;
        keyCode?: string;
        numericCode?: number;
        devicePath?: string;
        deviceName?: string;
        timeout?: boolean;
        error?: string;
      };
      res.json({ mode: 'live-debian', ...parsed });
    } catch (err) {
      res.status(500).json({
        ok: false,
        mode: 'live-debian',
        error: `Host PTT capture failed: ${(err as Error).message}`,
      });
    }
  });

  app.put('/api/qx18b', (req, res) => {
    const body = req.body as Partial<Qx18bConfig>;
    if (!body || typeof body !== 'object') {
      res.status(400).json({ error: 'Invalid QX18b configuration payload.' });
      return;
    }
    const nextConfig = normalizeQx18bConfig(
      { ...state.qx18b, ...body, targetType: 'asl-usrp', targetBridgeId: '' },
      state.station
    );
    const configuredNodes = getAllStarNodes(state.allstar);
    if (nextConfig.targetNodeNumber) {
      const matchedNode = configuredNodes.find(
        (n) => n.nodeNumber.replace(/\D/g, '').trim() === nextConfig.targetNodeNumber
      );
      if (!matchedNode) {
        res.status(400).json({
          error: `ASL Node ${nextConfig.targetNodeNumber} is not configured. Select a single existing ASL node under ASL Configuration.`,
        });
        return;
      }
    } else if (nextConfig.enabled) {
      res.status(400).json({
        error: 'Select a single ASL node before enabling the QX-18B USB Speaker-Mic client.',
      });
      return;
    }

    state.qx18b = nextConfig;
    syncAnalogBridgeServices();
    appendLog(
      'qx18b-usrp.service',
      'INFO',
      `Saved QX18b Python USRP Client config (${state.qx18b.targetNodeNumber ? `ASL Node ${state.qx18b.targetNodeNumber}` : 'No ASL node selected'}, ${state.qx18b.usrpHost}:${state.qx18b.usrpTxPort}/${state.qx18b.usrpRxPort}, PTT=${state.qx18b.pttMode})`
    );
    persistState();
    res.json({ ...state.qx18b, allstar: state.allstar });
  });

  app.post('/api/qx18b/deploy', async (req, res) => {
    const restartService = req.body?.restartService !== false;
    if (state.qx18b.enabled && !state.qx18b.targetNodeNumber) {
      res.status(400).json({
        error: 'Select a single ASL node before deploying the QX-18B USRP client.',
      });
      return;
    }
    refreshHostEnv();
    const isLive = hostEnv.mode === 'live-debian' && hostEnv.configWritable;
    const writtenFiles: string[] = [];
    const warnings: string[] = [];
    const restartedServices: string[] = [];

    const pyUcIni = generateQx18bPyUcIni(state.station, state.qx18b);
    const pyScript = generateQx18bPythonScript(state.station, state.qx18b);
    const unitContent = generateQx18bSystemdUnit();

    if (isLive) {
      safeWriteFileInDir('/opt/qx18b-usrp', 'pyUC.ini', pyUcIni, writtenFiles, warnings);
      const wroteScript = safeWriteFileInDir(
        '/opt/qx18b-usrp',
        'qx18b_usrp.py',
        pyScript,
        writtenFiles,
        warnings
      );
      if (wroteScript) {
        try {
          fs.chmodSync('/opt/qx18b-usrp/qx18b_usrp.py', 0o755);
        } catch {
          // Non-fatal
        }
      }
      safeWriteFileInDir(
        '/etc/systemd/system',
        'qx18b-usrp.service',
        unitContent,
        writtenFiles,
        warnings
      );

      try {
        await execFileAsync('systemctl', ['daemon-reload']);
      } catch (err) {
        warnings.push(`systemctl daemon-reload warning: ${(err as Error).message}`);
      }

      if (state.qx18b.enabled) {
        try {
          await execFileAsync('systemctl', [
            state.qx18b.enableAtBoot ? 'enable' : 'disable',
            'qx18b-usrp.service',
          ]);
        } catch {
          // Non-fatal
        }
        if (restartService) {
          try {
            await execFileAsync('systemctl', ['restart', 'qx18b-usrp.service'], { timeout: 15000 });
            restartedServices.push('qx18b-usrp.service');
          } catch (err) {
            warnings.push(`Could not start qx18b-usrp.service: ${(err as Error).message}`);
          }
        }
      } else {
        try {
          await execFileAsync('systemctl', ['stop', 'qx18b-usrp.service']);
          await execFileAsync('systemctl', ['disable', 'qx18b-usrp.service']);
        } catch {
          // Non-fatal
        }
      }
    } else {
      safeWriteFileInDir(DEPLOYED_CONFIG_DIR, 'pyUC.ini', pyUcIni, writtenFiles, warnings);
      safeWriteFileInDir(DEPLOYED_CONFIG_DIR, 'qx18b_usrp.py', pyScript, writtenFiles, warnings);
      safeWriteFileInDir(DEPLOYED_CONFIG_DIR, 'qx18b-usrp.service', unitContent, writtenFiles, warnings);
    }

    syncAnalogBridgeServices();
    appendLog(
      'qx18b-usrp.service',
      warnings.length > 0 ? 'WARN' : 'INFO',
      `Deployed QX18b Python USRP Client${state.qx18b.targetNodeNumber ? ` (ASL Node ${state.qx18b.targetNodeNumber})` : ''} (${writtenFiles.length} file(s))${restartedServices.length > 0 ? ` · restarted ${restartedServices.join(', ')}` : ''}`
    );
    persistState();

    const result: DeployConfigResult = {
      deployedAt: new Date().toISOString(),
      mode: hostEnv.mode,
      targetDir: isLive ? '/opt/qx18b-usrp' : DEPLOYED_CONFIG_DIR,
      writtenFiles,
      restartedServices,
      warnings,
    };
    res.json(result);
  });

  app.put('/api/analog-reflector', (req, res) => {
    const body = req.body as Partial<AnalogReflectorConfig>;
    if (!body || typeof body !== 'object') {
      res.status(400).json({ error: 'Invalid Analog_Reflector configuration payload' });
      return;
    }

    const cleanPortStr = (val: unknown, fallback: string): string => {
      const digits = String(val ?? '').replace(/\D/g, '').slice(0, 5);
      const num = Number(digits);
      return digits && Number.isInteger(num) && num >= 1 && num <= 65535 ? String(num) : fallback;
    };

    const sanitizeAslBridges = (
      rawList: unknown,
      fallback: AnalogReflectorAslBridge[]
    ): AnalogReflectorAslBridge[] => {
      if (!Array.isArray(rawList)) return fallback;
      return rawList.slice(0, 32).map((item, idx) => {
        const rec = (item && typeof item === 'object' ? item : {}) as Partial<AnalogReflectorAslBridge>;
        const cleanId =
          typeof rec.id === 'string' && rec.id.trim()
            ? rec.id.trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48)
            : `ar-asl-${idx + 1}`;
        return {
          id: cleanId || `ar-asl-${idx + 1}`,
          node: String(rec.node ?? '').replace(/\D/g, '').slice(0, 7),
          address: typeof rec.address === 'string' ? rec.address.trim().slice(0, 128) || '127.0.0.1' : '127.0.0.1',
          rxPort: cleanPortStr(rec.rxPort, '34001'),
          txPort: cleanPortStr(rec.txPort, '32001'),
          rights: Math.max(0, Math.min(15, Number.isFinite(Number(rec.rights)) ? Number(rec.rights) : 3)),
          amiUserName: typeof rec.amiUserName === 'string' ? rec.amiUserName.trim().slice(0, 64) : 'admin',
          amiSecret: typeof rec.amiSecret === 'string' ? rec.amiSecret.slice(0, 128) : '',
        };
      });
    };

    const sanitizeAbBridges = (
      rawList: unknown,
      fallback: AnalogReflectorAbBridge[]
    ): AnalogReflectorAbBridge[] => {
      if (!Array.isArray(rawList)) return fallback;
      return rawList.slice(0, 32).map((item, idx) => {
        const rec = (item && typeof item === 'object' ? item : {}) as Partial<AnalogReflectorAbBridge>;
        const cleanId =
          typeof rec.id === 'string' && rec.id.trim()
            ? rec.id.trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48)
            : `ar-ab-${idx + 1}`;
        return {
          id: cleanId || `ar-ab-${idx + 1}`,
          name: typeof rec.name === 'string' ? rec.name.trim().slice(0, 32) || `Mode ${idx + 1}` : `Mode ${idx + 1}`,
          address: typeof rec.address === 'string' ? rec.address.trim().slice(0, 128) || '127.0.0.1' : '127.0.0.1',
          rxPort: cleanPortStr(rec.rxPort, '51100'),
          txPort: cleanPortStr(rec.txPort, '51103'),
          rights: Math.max(0, Math.min(15, Number.isFinite(Number(rec.rights)) ? Number(rec.rights) : 1)),
        };
      });
    };

    const cur = state.analogReflector;
    const cleanClientModes = Array.isArray(body.clientModes)
      ? body.clientModes
          .map((m) => String(m ?? '').trim().slice(0, 32))
          .filter(Boolean)
          .slice(0, 24)
      : cur.clientModes;

    state.analogReflector = {
      enableAtBoot:
        typeof body.enableAtBoot === 'boolean' ? body.enableAtBoot : Boolean(cur.enableAtBoot),
      nodeName:
        typeof body.nodeName === 'string' ? body.nodeName.trim().slice(0, 64) || cur.nodeName : cur.nodeName,
      dmrID:
        typeof body.dmrID === 'string'
          ? body.dmrID.replace(/\D/g, '').slice(0, 9) || cur.dmrID
          : cur.dmrID,
      abAddress:
        typeof body.abAddress === 'string' ? body.abAddress.trim().slice(0, 128) || '127.0.0.1' : cur.abAddress,
      usrpTxPort: cleanPortStr(body.usrpTxPort, cur.usrpTxPort),
      usrpRxPort: cleanPortStr(body.usrpRxPort, cur.usrpRxPort),
      mobilePort: cleanPortStr(body.mobilePort, cur.mobilePort),
      wsPort: cleanPortStr(body.wsPort, cur.wsPort),
      keyDir: typeof body.keyDir === 'string' ? body.keyDir.trim().slice(0, 128) || './ssl/' : cur.keyDir,
      siteroot: typeof body.siteroot === 'string' ? body.siteroot.trim().slice(0, 128) || './arRoot' : cur.siteroot,
      logFileName:
        typeof body.logFileName === 'string'
          ? body.logFileName.trim().slice(0, 200) || '/var/log/dvswitch/Analog_Reflector.log'
          : cur.logFileName,
      logLevel:
        typeof body.logLevel === 'string'
          ? body.logLevel.replace(/\D/g, '').slice(0, 1) || cur.logLevel
          : cur.logLevel,
      disallowUnknownClients:
        typeof body.disallowUnknownClients === 'boolean'
          ? body.disallowUnknownClients
          : cur.disallowUnknownClients,
      brokerURL:
        typeof body.brokerURL === 'string'
          ? body.brokerURL.trim().slice(0, 160) || 'mqtt://localhost:1883'
          : cur.brokerURL,
      rightsMask:
        typeof body.rightsMask === 'string'
          ? body.rightsMask.replace(/\D/g, '').slice(0, 3) || cur.rightsMask
          : cur.rightsMask,
      autoMute: typeof body.autoMute === 'boolean' ? body.autoMute : cur.autoMute,
      clientDebugMode:
        typeof body.clientDebugMode === 'boolean' ? body.clientDebugMode : cur.clientDebugMode,
      clientModes: cleanClientModes.length > 0 ? cleanClientModes : cur.clientModes,
      aslBridges: sanitizeAslBridges(body.aslBridges, cur.aslBridges),
      abBridges: sanitizeAbBridges(body.abBridges, cur.abBridges),
      activeMode: cur.activeMode ?? 'DMR',
      activeTalkgroup: cur.activeTalkgroup ?? '91',
      activeTalkgroupLabel: cur.activeTalkgroupLabel ?? 'Worldwide',
      activeAslNode: cur.activeAslNode,
    };

    syncAnalogBridgeServices();
    appendLog(
      'analog_reflector.service',
      'INFO',
      `Saved Analog_Reflector configuration (boot ${state.analogReflector.enableAtBoot ? 'enabled' : 'disabled'}, wsPort ${state.analogReflector.wsPort}, mobilePort ${state.analogReflector.mobilePort})`
    );
    persistState();
    res.json(state.analogReflector);
  });

  app.post('/api/analog-reflector/deploy', async (req, res) => {
    const restartService = req.body?.restartService !== false;
    const result = await deployAnalogReflectorConfiguration(restartService);
    res.json(result);
  });

  app.post('/api/analog-reflector/import', (_req, res) => {
    const hostFile = '/opt/Analog_Reflector/Analog_Reflector.json';
    if (!fs.existsSync(hostFile)) {
      res.status(404).json({ error: `${hostFile} was not found on this host.` });
      return;
    }
    try {
      const raw = fs.readFileSync(hostFile, 'utf8');
      const parsed = parseAnalogReflectorJson(raw, state.analogReflector);
      if (!parsed) {
        res.status(400).json({ error: `${hostFile} could not be parsed as valid JSON.` });
        return;
      }
      state.analogReflector = {
        ...parsed,
        enableAtBoot: Boolean(state.analogReflector.enableAtBoot),
        activeMode: state.analogReflector.activeMode ?? 'DMR',
        activeTalkgroup: state.analogReflector.activeTalkgroup ?? '91',
        activeTalkgroupLabel: state.analogReflector.activeTalkgroupLabel ?? 'Worldwide',
        activeAslNode: state.analogReflector.activeAslNode,
      };
      syncAnalogBridgeServices();
      persistState();
      appendLog('analog_reflector.service', 'INFO', `Imported ${hostFile} into console configuration`);
      res.json(state.analogReflector);
    } catch (err) {
      res.status(500).json({ error: `Failed to read ${hostFile}: ${(err as Error).message}` });
    }
  });

  // Live Analog_Reflector Mode & Talkgroup Tune Endpoint (supports Digital Modes & Standalone ASL)
  app.post('/api/analog-reflector/tune', async (req, res) => {
    const ALLOWED_DIGITAL_MODES: DigitalMode[] = ['DMR', 'STFU', 'YSF', 'P25', 'NXDN', 'DSTAR'];
    const ALLOWED_MODES: AnalogReflectorMode[] = [...ALLOWED_DIGITAL_MODES, 'ASL'];
    const body = req.body as {
      mode?: string;
      talkgroup?: string;
      talkgroupLabel?: string;
      aslNode?: string;
    };

    const requestedModeRaw = typeof body?.mode === 'string' ? body.mode.trim().toUpperCase() : '';
    const requestedMode: AnalogReflectorMode = ALLOWED_MODES.includes(requestedModeRaw as AnalogReflectorMode)
      ? (requestedModeRaw as AnalogReflectorMode)
      : state.analogReflector.activeMode ?? 'DMR';

    const cleanLabel =
      typeof body?.talkgroupLabel === 'string' && body.talkgroupLabel.trim()
        ? body.talkgroupLabel.replace(/[\r\n\x00-\x1f\x7f]/g, '').trim().slice(0, 80)
        : '';

    // Standalone AllStarLink mode (No Digital Mode required) — allow ANY unused USRP-configured node
    if (requestedMode === 'ASL') {
      const configuredNodes = getAllStarNodes(state.allstar);
      const usedBridgeAslNodes = new Set(
        state.bridges
          .filter((b) => isLocalAslBridge(b))
          .map((b) => (b.aslNodeNumber ?? '').replace(/\D/g, '').trim())
          .filter(Boolean)
      );
      const usrpNodes = configuredNodes.filter((n) => {
        const clean = n.nodeNumber.replace(/\D/g, '').trim();
        return clean !== '' && n.rxChannel === 'usrp';
      });
      const unusedUsrpNodes = usrpNodes.filter(
        (n) => !usedBridgeAslNodes.has(n.nodeNumber.replace(/\D/g, '').trim())
      );
      const requestedAslNode = String(body?.aslNode ?? body?.talkgroup ?? '')
        .replace(/\D/g, '')
        .slice(0, 7);
      const matchedNode =
        unusedUsrpNodes.find((n) => n.nodeNumber.replace(/\D/g, '') === requestedAslNode) ??
        usrpNodes.find((n) => n.nodeNumber.replace(/\D/g, '') === requestedAslNode) ??
        unusedUsrpNodes[0] ??
        null;
      const chosenAslNode =
        matchedNode?.nodeNumber.replace(/\D/g, '') ||
        requestedAslNode ||
        '';
      const aslLabel =
        cleanLabel ||
        (chosenAslNode
          ? `ASL Node ${chosenAslNode}${matchedNode?.label ? ` (${matchedNode.label})` : ''}`
          : 'AllStarLink Standalone');

      state.analogReflector = {
        ...state.analogReflector,
        activeMode: 'ASL',
        activeAslNode: chosenAslNode,
        activeTalkgroup: chosenAslNode || state.analogReflector.activeTalkgroup || '',
        activeTalkgroupLabel: aslLabel,
      };

      appendLog(
        'analog_reflector.service',
        'INFO',
        `Analog_Reflector switched to AllStarLink Standalone mode (${aslLabel})`
      );
      persistState();
      res.json({
        ok: true,
        analogReflector: state.analogReflector,
        tunedBridgeId: null,
        mode: hostEnv.mode,
        message: chosenAslNode
          ? `Switched Analog_Reflector to AllStarLink Standalone · Node ${chosenAslNode}`
          : 'Switched Analog_Reflector to AllStarLink Standalone mode',
      });
      return;
    }

    const cleanTg = String(body?.talkgroup ?? '')
      .replace(/[^a-zA-Z0-9._:@/*#-]/g, '')
      .trim()
      .slice(0, 64);

    const prevMode = state.analogReflector.activeMode ?? 'DMR';
    const nextTg = cleanTg || state.analogReflector.activeTalkgroup || '91';
    const nextLabel =
      cleanLabel ||
      (cleanTg
        ? requestedMode === 'DMR' || requestedMode === 'STFU'
          ? `TG ${cleanTg}`
          : cleanTg
        : state.analogReflector.activeTalkgroupLabel || nextTg);

    state.analogReflector = {
      ...state.analogReflector,
      activeMode: requestedMode,
      activeTalkgroup: nextTg,
      activeTalkgroupLabel: nextLabel,
    };

    // Match an enabled Analog_Bridge for the target mode (if one exists)
    const matchedBridge =
      state.bridges.find((b) => b.enabled && b.mode === requestedMode) ??
      state.bridges.find((b) => b.mode === requestedMode) ??
      null;

    const actions: string[] = [];

    if (matchedBridge && cleanTg) {
      matchedBridge.talkgroup = cleanTg;
      matchedBridge.talkgroupLabel = nextLabel;

      if (matchedBridge.mode === 'YSF' && hostEnv.mode === 'live-debian' && hostEnv.configWritable) {
        try {
          fs.mkdirSync('/opt/YSFGateway', { recursive: true });
          fs.writeFileSync(
            `/opt/YSFGateway/${getYsfGatewayFileName(matchedBridge)}`,
            generateYsfGatewayInstanceIni(state.station, matchedBridge, state.bridges),
            'utf8'
          );
        } catch {
          // Non-fatal
        }
      }
      await tuneLiveBridgeTarget(matchedBridge, cleanTg);
      actions.push(`tuned ${matchedBridge.name}`);
    }

    // Also run dvswitch.sh mode / tune on live Debian ONLY for Analog_Reflector's own Analog_Bridge target
    // (never overwrite a dedicated per-instance bridge's TLV ports via global /opt/MMDVM_Bridge/DVSwitch.ini)
    if (hostEnv.mode === 'live-debian') {
      const dvswitchBin = findDvswitchScript();
      if (dvswitchBin) {
        const abPort = Number(state.analogReflector.usrpRxPort || state.analogReflector.usrpTxPort || 31001);
        const ownArAbInfo =
          Number.isInteger(abPort) && fs.existsSync(`/tmp/ABInfo_${abPort}.json`)
            ? `/tmp/ABInfo_${abPort}.json`
            : null;
        const matchedAbInfo = matchedBridge ? findAbInfoFileForBridge(matchedBridge) : null;
        const targetOwnReflectorAb = Boolean(ownArAbInfo && ownArAbInfo !== matchedAbInfo);

        if (targetOwnReflectorAb && ownArAbInfo) {
          const env = { ...process.env, ABINFO: ownArAbInfo };
          const dvModeArg = requestedMode === 'DSTAR' ? 'DSTAR' : requestedMode;

          if (requestedModeRaw && (requestedMode !== prevMode || !matchedBridge)) {
            try {
              await execFileAsync(dvswitchBin, ['mode', dvModeArg], { env, timeout: 8000 });
              actions.push(`dvswitch.sh mode ${dvModeArg}`);
            } catch (err) {
              appendLog(
                'analog_reflector.service',
                'WARN',
                `dvswitch.sh mode ${dvModeArg} failed: ${(err as Error).message}`
              );
            }
          }

          if (cleanTg && !matchedBridge) {
            try {
              await execFileAsync(dvswitchBin, ['tune', cleanTg], { env, timeout: 8000 });
              actions.push(`dvswitch.sh tune ${cleanTg}`);
            } catch (err) {
              appendLog(
                'analog_reflector.service',
                'WARN',
                `dvswitch.sh tune ${cleanTg} failed: ${(err as Error).message}`
              );
            }
          }
        }
      }
    }

    appendLog(
      'analog_reflector.service',
      'INFO',
      `Analog_Reflector tuned to ${requestedMode} · ${nextLabel} (${nextTg})${actions.length > 0 ? ` [${actions.join(', ')}]` : ''}`
    );
    persistState();
    res.json({
      ok: true,
      analogReflector: state.analogReflector,
      tunedBridgeId: matchedBridge?.id ?? null,
      mode: hostEnv.mode,
      message: `Tuned Analog_Reflector to ${requestedMode} · ${nextLabel} (${nextTg})`,
    });
  });

  // P25Reflector Configuration Endpoints
  app.put('/api/p25-reflector', (req, res) => {
    const body = req.body as Partial<P25ReflectorConfig>;
    if (!body || typeof body !== 'object') {
      res.status(400).json({ error: 'Invalid P25Reflector configuration payload' });
      return;
    }
    const cur = state.p25Reflector;
    const clampInt = (val: unknown, fb: number, min: number, max: number) => {
      const n = Number(val);
      return Number.isFinite(n) ? Math.max(min, Math.min(max, Math.round(n))) : fb;
    };
    const cleanStr = (val: unknown, fb: string, maxLen: number) =>
      typeof val === 'string'
        ? val.replace(/[\r\n]+/g, ' ').trim().slice(0, maxLen) || fb
        : fb;

    const cleanSafePath = (val: unknown, fb: string, allowedPrefixes: string[]) => {
      if (typeof val !== 'string') return fb;
      const cleaned = val.replace(/[\r\n]+/g, '').trim().slice(0, 200);
      if (!cleaned || cleaned.includes('..') || cleaned.includes('\0')) return fb;
      const norm = path.posix.normalize(cleaned);
      return allowedPrefixes.some((p) => norm === p || norm.startsWith(`${p}/`)) ? norm : fb;
    };

    const cleanLocalHostNumber =
      typeof body.localHostNumber === 'string'
        ? body.localHostNumber.replace(/[^0-9]/g, '').slice(0, 8) || cur.localHostNumber || '10100'
        : cur.localHostNumber || '10100';

    state.p25Reflector = {
      enableAtBoot: typeof body.enableAtBoot === 'boolean' ? body.enableAtBoot : cur.enableAtBoot,
      daemon: typeof body.daemon === 'boolean' ? body.daemon : cur.daemon,
      localHostNumber: cleanLocalHostNumber,
      port: clampInt(body.port, cur.port, 1, 65535),
      idLookupName: cleanSafePath(body.idLookupName, cur.idLookupName, ['/var/lib/mmdvm', '/opt/P25Reflector', '/etc']),
      idLookupTime: clampInt(body.idLookupTime, cur.idLookupTime, 1, 168),
      displayLevel: clampInt(body.displayLevel, cur.displayLevel, 0, 6),
      fileLevel: clampInt(body.fileLevel, cur.fileLevel, 0, 6),
      filePath: cleanSafePath(body.filePath, cur.filePath, ['/var/log']),
      fileRoot: cleanStr(body.fileRoot, cur.fileRoot, 64).replace(/[^a-zA-Z0-9._-]/g, '') || 'P25Reflector',
      debug: typeof body.debug === 'boolean' ? body.debug : cur.debug,
    };

    syncAnalogBridgeServices();
    appendLog(
      'p25reflector.service',
      'INFO',
      `Saved P25Reflector configuration (Host ${state.p25Reflector.localHostNumber} · 127.0.0.1:${state.p25Reflector.port})`
    );
    persistState();
    res.json(state.p25Reflector);
  });

  app.post('/api/p25-reflector/deploy', async (req, res) => {
    const applyService = req.body?.restartService !== false;
    const result = await deployP25ReflectorConfiguration(applyService);
    res.json(result);
  });

  app.post('/api/p25-reflector/import', (_req, res) => {
    const hostFile = '/opt/P25Reflector/P25Reflector.ini';
    if (!fs.existsSync(hostFile)) {
      res.status(404).json({ error: `${hostFile} was not found on this host.` });
      return;
    }
    try {
      const raw = fs.readFileSync(hostFile, 'utf8');
      const parsed = parseP25ReflectorIni(raw, state.p25Reflector);
      if (!parsed) {
        res.status(400).json({ error: `${hostFile} could not be parsed.` });
        return;
      }
      state.p25Reflector = parsed;
      syncAnalogBridgeServices();
      persistState();
      appendLog('p25reflector.service', 'INFO', `Imported ${hostFile} into console configuration`);
      res.json(state.p25Reflector);
    } catch (err) {
      res.status(500).json({ error: `Failed to read ${hostFile}: ${(err as Error).message}` });
    }
  });

  app.get('/api/p25-reflector/clients', (_req, res) => {
    const parsed = parseP25ReflectorConnectedNodes(
      state.p25Reflector.filePath,
      state.p25Reflector.fileRoot
    );
    const payload: P25ReflectorClientsResponse = {
      checkedAt: new Date().toISOString(),
      logFile: parsed.logFile,
      mode: hostEnv.mode,
      clients: parsed.clients,
    };
    res.json(payload);
  });

  // YSFReflector Configuration Endpoints
  app.put('/api/ysf-reflector', (req, res) => {
    const body = req.body as Partial<YsfReflectorConfig>;
    if (!body || typeof body !== 'object') {
      res.status(400).json({ error: 'Invalid YSFReflector configuration payload' });
      return;
    }
    const cur = state.ysfReflector;
    const clampInt = (val: unknown, fb: number, min: number, max: number) => {
      const n = Number(val);
      return Number.isFinite(n) ? Math.max(min, Math.min(max, Math.round(n))) : fb;
    };
    const cleanStr = (val: unknown, fb: string, maxLen: number) =>
      typeof val === 'string'
        ? val.replace(/[\r\n]+/g, ' ').trim().slice(0, maxLen) || fb
        : fb;

    const cleanSafePath = (val: unknown, fb: string, allowedPrefixes: string[]) => {
      if (typeof val !== 'string') return fb;
      const cleaned = val.replace(/[\r\n]+/g, '').trim().slice(0, 200);
      if (!cleaned || cleaned.includes('..') || cleaned.includes('\0')) return fb;
      const norm = path.posix.normalize(cleaned);
      return allowedPrefixes.some((p) => norm === p || norm.startsWith(`${p}/`)) ? norm : fb;
    };

    state.ysfReflector = {
      enableAtBoot: typeof body.enableAtBoot === 'boolean' ? body.enableAtBoot : cur.enableAtBoot,
      daemon: typeof body.daemon === 'boolean' ? body.daemon : cur.daemon,
      name: cleanStr(body.name, cur.name, 16),
      description: cleanStr(body.description, cur.description, 14),
      port: clampInt(body.port, cur.port, 1, 65535),
      displayLevel: clampInt(body.displayLevel, cur.displayLevel, 0, 6),
      fileLevel: clampInt(body.fileLevel, cur.fileLevel, 0, 6),
      filePath: cleanSafePath(body.filePath, cur.filePath, ['/var/log']),
      fileRoot: cleanStr(body.fileRoot, cur.fileRoot, 64).replace(/[^a-zA-Z0-9._-]/g, '') || 'YSFReflector',
      debug: typeof body.debug === 'boolean' ? body.debug : cur.debug,
      blockListFile: cleanSafePath(body.blockListFile, cur.blockListFile, ['/etc/YSFReflector']),
      blockListTime: clampInt(body.blockListTime, cur.blockListTime, 1, 1440),
    };

    syncAnalogBridgeServices();
    appendLog('ysfreflector.service', 'INFO', `Saved YSFReflector configuration (${state.ysfReflector.name}, UDP ${state.ysfReflector.port})`);
    persistState();
    res.json(state.ysfReflector);
  });

  app.post('/api/ysf-reflector/deploy', async (req, res) => {
    const applyService = req.body?.restartService !== false;
    const result = await deployYsfReflectorConfiguration(applyService);
    res.json(result);
  });

  app.post('/api/ysf-reflector/import', (_req, res) => {
    const hostFile = '/etc/YSFReflector/YSFReflector.ini';
    if (!fs.existsSync(hostFile)) {
      res.status(404).json({ error: `${hostFile} was not found on this host.` });
      return;
    }
    try {
      const raw = fs.readFileSync(hostFile, 'utf8');
      const parsed = parseYsfReflectorIni(raw, state.ysfReflector);
      if (!parsed) {
        res.status(400).json({ error: `${hostFile} could not be parsed.` });
        return;
      }
      state.ysfReflector = parsed;
      syncAnalogBridgeServices();
      persistState();
      appendLog('ysfreflector.service', 'INFO', `Imported ${hostFile} into console configuration`);
      res.json(state.ysfReflector);
    } catch (err) {
      res.status(500).json({ error: `Failed to read ${hostFile}: ${(err as Error).message}` });
    }
  });

  // ---------------------------------------------------------------------------
  // Multi-Reflector Management (YSF / P25 / NXDN via nostar/DVReflectors)
  // ---------------------------------------------------------------------------
  const isPrimaryReflector = (ref: Pick<ReflectorInstance, 'slug' | 'type'>) =>
    ref.slug === `${ref.type.toLowerCase()}-primary`;

  const syncLegacyReflectorMirrors = () => {
    const primaryYsf =
      state.reflectors.find((r) => r.type === 'YSF' && isPrimaryReflector(r)) ??
      state.reflectors.find((r) => r.type === 'YSF');
    if (primaryYsf) {
      state.ysfReflector = {
        ...state.ysfReflector,
        enableAtBoot: primaryYsf.enableAtBoot,
        daemon: primaryYsf.daemon,
        name: primaryYsf.ysfName ?? state.ysfReflector.name,
        description: primaryYsf.ysfDescription ?? state.ysfReflector.description,
        displayLevel: primaryYsf.displayLevel,
        fileLevel: primaryYsf.fileLevel,
        filePath: primaryYsf.filePath,
        fileRoot: primaryYsf.fileRoot,
        port: primaryYsf.port,
        debug: primaryYsf.debug,
        blockListFile: primaryYsf.blockListFile ?? state.ysfReflector.blockListFile,
        blockListTime: primaryYsf.blockListTime ?? state.ysfReflector.blockListTime,
      };
    }

    const primaryP25 =
      state.reflectors.find((r) => r.type === 'P25' && isPrimaryReflector(r)) ??
      state.reflectors.find((r) => r.type === 'P25');
    if (primaryP25) {
      state.p25Reflector = {
        ...state.p25Reflector,
        enableAtBoot: primaryP25.enableAtBoot,
        daemon: primaryP25.daemon,
        localHostNumber: primaryP25.localHostNumber ?? state.p25Reflector.localHostNumber,
        idLookupName: primaryP25.idLookupName ?? state.p25Reflector.idLookupName,
        idLookupTime: primaryP25.idLookupTime ?? state.p25Reflector.idLookupTime,
        displayLevel: primaryP25.displayLevel,
        fileLevel: primaryP25.fileLevel,
        filePath: primaryP25.filePath,
        fileRoot: primaryP25.fileRoot,
        port: primaryP25.port,
        debug: primaryP25.debug,
      };
    }
  };

  const resolveConfinedPath = (candidate: unknown, allowedRoots: string[], fallback: string): string => {
    const raw = typeof candidate === 'string' ? candidate.trim().replace(/[\r\n\0]/g, '') : '';
    if (!raw || !raw.startsWith('/')) return fallback;
    const normalized = path.posix.normalize(raw);
    for (const root of allowedRoots) {
      const cleanRoot = path.posix.normalize(root).replace(/\/+$/, '');
      if (normalized === cleanRoot || normalized.startsWith(`${cleanRoot}/`)) {
        return normalized;
      }
    }
    return fallback;
  };

  const writeManagedPrivateReflectorHosts = (
    type: 'P25' | 'NXDN',
    isLive: boolean
  ): { filePath?: string; warning?: string } => {
    const fileName = type === 'P25' ? 'private_P25Hosts.txt' : 'private_NXDNHosts.txt';
    const hostsDir = isLive ? '/var/lib/mmdvm' : path.join(DEPLOYED_CONFIG_DIR, 'mmdvm');
    const hostsPath = path.join(hostsDir, fileName);
    const startMarker = `# --- DVSwitch WebGUI Managed ${type} Reflectors ---`;
    const endMarker = `# --- End DVSwitch WebGUI Managed ${type} Reflectors ---`;
    const legacyMarker = '# Managed by DVSwitch WebGUI (Local P25Reflector)';

    try {
      fs.mkdirSync(hostsDir, { recursive: true });
      let existingLines: string[] = [];
      if (fs.existsSync(hostsPath)) {
        existingLines = fs.readFileSync(hostsPath, 'utf8').split(/\r?\n/);
      }

      const preserved: string[] = [];
      let insideManagedBlock = false;
      for (let i = 0; i < existingLines.length; i += 1) {
        const trimmed = existingLines[i].trim();
        if (trimmed === startMarker) {
          insideManagedBlock = true;
          continue;
        }
        if (trimmed === endMarker) {
          insideManagedBlock = false;
          continue;
        }
        if (insideManagedBlock) continue;
        if (type === 'P25' && trimmed === legacyMarker) {
          if (i + 1 < existingLines.length && /\b127\.0\.0\.1\b/.test(existingLines[i + 1])) {
            i += 1;
          }
          continue;
        }
        preserved.push(existingLines[i]);
      }

      while (preserved.length > 0 && preserved[preserved.length - 1].trim() === '') {
        preserved.pop();
      }

      const matchingReflectors = state.reflectors.filter((r) => r.type === type);
      if (matchingReflectors.length > 0) {
        preserved.push(startMarker);
        for (const ref of matchingReflectors) {
          if (type === 'P25') {
            const tg = (ref.localHostNumber ?? '10100').replace(/\D/g, '') || '10100';
            preserved.push(`${tg}\t127.0.0.1\t${ref.port}`);
          } else {
            preserved.push(generatePrivateNxdnHostsLine(ref));
          }
        }
        preserved.push(endMarker);
      }

      fs.writeFileSync(hostsPath, `${preserved.join('\n')}\n`, 'utf8');
      return { filePath: hostsPath };
    } catch (err) {
      return { warning: `${fileName} write error: ${(err as Error).message}` };
    }
  };

  const sanitizeUfwComment = (label: string, fallback: string): string => {
    const cleaned = String(label || '')
      .replace(/[\r\n\0'"`\\]/g, ' ')
      .replace(/[^A-Za-z0-9 _./()-]/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 64);
    return cleaned || fallback;
  };

  async function openReflectorUfwPort(ref: ReflectorInstance): Promise<void> {
    const isLive = hostEnv.mode === 'live-debian' && hostEnv.configWritable;
    const port = Math.round(Number(ref.port));
    if (!isLive || !Number.isInteger(port) || port < 1024 || port > 65535) {
      return;
    }
    const fallbackComment = `${getReflectorBinaryName(ref.type)}-${ref.slug}`;
    const comment = sanitizeUfwComment(ref.label, fallbackComment);
    try {
      await execFileAsync('ufw', ['allow', `${port}/udp`, 'comment', comment]);
      appendLog(
        getReflectorServiceUnit(ref),
        'INFO',
        `Opened UFW rule: allow ${port}/udp comment "${comment}"`
      );
    } catch {
      // UFW may not be installed or active on host
    }
  }

  async function deployReflectorInstance(
    ref: ReflectorInstance,
    applyService: boolean
  ): Promise<DeployConfigResult> {
    const writtenFiles: string[] = [];
    const restartedServices: string[] = [];
    const warnings: string[] = [];
    const isLive = hostEnv.mode === 'live-debian' && hostEnv.configWritable;
    const binaryName = getReflectorBinaryName(ref.type);
    const serviceUnit = getReflectorServiceUnit(ref);

    if (!isAllowedSystemdUnit(serviceUnit)) {
      return {
        deployedAt: new Date().toISOString(),
        mode: isLive ? 'live-debian' : 'workbench',
        targetDir: getReflectorConfigDir(ref.type),
        writtenFiles,
        restartedServices,
        warnings: [`Refused to deploy invalid reflector service unit "${serviceUnit}".`],
      };
    }

    const portCheck = await validateReflectorPort({
      port: ref.port,
      type: ref.type,
      state,
      isLiveMode: hostEnv.mode === 'live-debian',
      excludeReflectorId: ref.id,
    });
    if (!portCheck.available) {
      return {
        deployedAt: new Date().toISOString(),
        mode: isLive ? 'live-debian' : 'workbench',
        targetDir: getReflectorConfigDir(ref.type),
        writtenFiles,
        restartedServices,
        warnings: [
          `Blocked deployment of ${ref.label}: UDP port ${ref.port} has ${portCheck.conflicts.length} conflict(s): ${portCheck.conflicts.map((c) => `${c.owner} (${c.detail})`).join('; ')}`,
        ],
      };
    }

    const liveConfigDir = getReflectorConfigDir(ref.type);
    const liveConfigPath = getReflectorConfigPath(ref);
    const targetDir = isLive ? liveConfigDir : path.join(DEPLOYED_CONFIG_DIR, binaryName);
    const targetFile = isLive
      ? liveConfigPath
      : path.join(targetDir, path.posix.basename(liveConfigPath));

    try {
      const resolvedTargetDir = path.resolve(targetDir);
      const resolvedTargetFile = path.resolve(targetFile);
      if (
        resolvedTargetFile !== resolvedTargetDir &&
        !resolvedTargetFile.startsWith(`${resolvedTargetDir}${path.sep}`)
      ) {
        throw new Error(`Refused to write outside ${resolvedTargetDir}`);
      }

      fs.mkdirSync(resolvedTargetDir, { recursive: true });
      fs.writeFileSync(resolvedTargetFile, generateReflectorIni(ref), 'utf8');
      writtenFiles.push(resolvedTargetFile);

      if (ref.type === 'P25' || ref.type === 'NXDN') {
        const hostWrite = writeManagedPrivateReflectorHosts(ref.type, isLive);
        if (hostWrite.filePath) writtenFiles.push(hostWrite.filePath);
        if (hostWrite.warning) warnings.push(hostWrite.warning);
      }

      if (isLive) {
        const safeLogDir = resolveConfinedPath(
          ref.filePath,
          ['/var/log'],
          getReflectorLogDir(ref.type)
        );
        fs.mkdirSync(safeLogDir, { recursive: true });

        if (ref.type === 'YSF') {
          const safeBlockFile = resolveConfinedPath(
            ref.blockListFile,
            ['/etc/YSFReflector'],
            '/etc/YSFReflector/deny.db'
          );
          if (!fs.existsSync(safeBlockFile)) {
            fs.mkdirSync(path.dirname(safeBlockFile), { recursive: true });
            fs.writeFileSync(safeBlockFile, '', 'utf8');
          }
        }

        const resolvedBin = resolveReflectorBinaryPath(ref.type);
        if (!resolvedBin) {
          warnings.push(
            `${binaryName} binary was not found in /usr/local/bin, /opt/${binaryName}, or /usr/bin. Install DVReflectors Suite from Systems Installer.`
          );
        }

        const systemdDir = path.resolve('/etc/systemd/system');
        const unitFilePath = path.resolve(systemdDir, serviceUnit);
        if (!unitFilePath.startsWith(`${systemdDir}${path.sep}`)) {
          throw new Error(`Refused to write systemd unit outside ${systemdDir}`);
        }
        fs.writeFileSync(
          unitFilePath,
          generateReflectorSystemdUnit(ref, resolvedBin || undefined),
          'utf8'
        );
        writtenFiles.push(unitFilePath);

        try {
          await execFileAsync('systemctl', ['daemon-reload']);
        } catch (reloadErr) {
          warnings.push(`systemctl daemon-reload warning: ${(reloadErr as Error).message}`);
        }

        await openReflectorUfwPort(ref);
      }
    } catch (err) {
      warnings.push(`${binaryName} configuration write error: ${(err as Error).message}`);
    }

    if (applyService) {
      if (isLive) {
        if (ref.enableAtBoot) {
          const resolvedBin = resolveReflectorBinaryPath(ref.type);
          if (!resolvedBin) {
            warnings.push(
              `Skipped starting ${serviceUnit}: ${binaryName} binary is not installed yet.`
            );
          } else {
            try {
              await execFileAsync('systemctl', ['enable', '--now', serviceUnit]);
              await execFileAsync('systemctl', ['restart', serviceUnit]);
              await new Promise((r) => setTimeout(r, 900));
              await refreshLiveSystemdStatus();
              const updatedSvc = state.services.find((s) => s.unit === serviceUnit);
              if (updatedSvc && updatedSvc.status !== 'running') {
                const diag = await readUnitJournalDiagnostics(serviceUnit, 5);
                const reason =
                  diag.find((l) => /error|fail|cannot|unable|status=|denied|missing/i.test(l)) ??
                  diag[diag.length - 1] ??
                  `unit is ${updatedSvc.subState || updatedSvc.status}`;
                warnings.push(`${serviceUnit} did not stay running: ${reason}`);
              } else {
                restartedServices.push(serviceUnit);
              }
            } catch (err) {
              warnings.push(`Failed to start ${serviceUnit}: ${(err as Error).message}`);
            }
          }
        } else {
          try {
            await execFileAsync('systemctl', ['disable', '--now', serviceUnit]);
          } catch {
            // Ignore if unit wasn't enabled
          }
          try {
            await execFileAsync('systemctl', ['reset-failed', serviceUnit]);
          } catch {
            // Ignore
          }
          await refreshLiveSystemdStatus();
        }
      } else {
        const svc = state.services.find((s) => s.unit === serviceUnit);
        if (svc) {
          svc.status = ref.enableAtBoot ? 'running' : 'stopped';
          svc.uptimeSec = ref.enableAtBoot ? 1 : 0;
          if (ref.enableAtBoot) restartedServices.push(serviceUnit);
        }
      }
    }

    appendLog(
      serviceUnit,
      warnings.length > 0 ? 'WARN' : 'INFO',
      `Deployed ${ref.type} reflector "${ref.label}" (${serviceUnit}, UDP ${ref.port}, boot ${ref.enableAtBoot ? 'enabled' : 'disabled'})`
    );
    persistState();

    return {
      deployedAt: new Date().toISOString(),
      mode: isLive ? 'live-debian' : 'workbench',
      targetDir,
      writtenFiles,
      restartedServices,
      warnings,
    };
  }

  app.get('/api/reflectors', (_req, res) => {
    res.json({
      reflectors: state.reflectors,
      dvReflectorsInstalled: isDvReflectorsInstalled(),
    });
  });

  app.get('/api/reflectors/dashboard', async (_req, res) => {
    try {
      if (hostEnv.mode === 'live-debian') {
        await refreshLiveSystemdStatus();
      }
      const logScan = scanAllReflectorDashboardLogs(state.reflectors);

      const configuredItems: ReflectorDashboardItem[] = await Promise.all(
        state.reflectors.map(async (ref) => {
          const serviceUnit = getReflectorServiceUnit(ref);
          const svc = state.services.find((s) => s.unit === serviceUnit);
          const binaryInstalled = isReflectorTypeInstalled(ref.type);
          const activity = logScan.byReflectorId.get(ref.id) ?? {
            logFile: null,
            clients: [],
            activeTransmission: null,
            lastHeard: [],
          };
          const serviceStatus = svc?.status ?? 'stopped';
          let diagnostic: string | null = null;
          if (hostEnv.mode === 'live-debian') {
            if (!binaryInstalled) {
              diagnostic = `${getReflectorBinaryName(ref.type)} binary not installed — install DVReflectors Suite from Systems Installer.`;
            } else if (serviceStatus === 'error') {
              const diagLines = await readUnitJournalDiagnostics(serviceUnit, 5);
              diagnostic =
                diagLines.find((l) => /error|fail|cannot|unable|status=|denied|missing|exited/i.test(l)) ??
                diagLines[diagLines.length - 1] ??
                (svc?.subState ? `systemd state: ${svc.subState}` : 'Service failed to start');
            }
          }
          return {
            reflector: ref,
            serviceUnit,
            serviceStatus,
            subState: svc?.subState,
            pid: svc?.pid ?? null,
            binaryInstalled,
            diagnostic,
            uptimeSec: svc?.uptimeSec ?? 0,
            logFile: activity.logFile,
            connectedClients: activity.clients,
            activeTransmission: activity.activeTransmission,
            lastHeard: activity.lastHeard,
          };
        })
      );

      const discoveredLogItems: ReflectorDashboardItem[] = logScan.unmatchedSources.map((src) => {
        const syntheticId = `log-${src.type.toLowerCase()}-${src.logRoot
          .toLowerCase()
          .replace(/[^a-z0-9-]+/g, '-')}`;
        const syntheticRef: ReflectorInstance = createDefaultReflectorInstance(src.type, {
          id: syntheticId,
          slug: syntheticId,
          label: src.label,
          port: 0,
          filePath: src.dir,
          fileRoot: src.logRoot,
        });
        return {
          reflector: syntheticRef,
          serviceUnit: `${src.logRoot}.log`,
          serviceStatus:
            src.activity.activeTransmission || src.activity.clients.length > 0
              ? 'running'
              : 'stopped',
          binaryInstalled: isReflectorTypeInstalled(src.type),
          diagnostic: null,
          logOnly: true,
          uptimeSec: 0,
          logFile: src.activity.logFile,
          connectedClients: src.activity.clients,
          activeTransmission: src.activity.activeTransmission,
          lastHeard: src.activity.lastHeard,
        };
      });

      const items: ReflectorDashboardItem[] = [...configuredItems, ...discoveredLogItems];

      const recentHeard: ReflectorHeardEntry[] = items
        .flatMap((item) => item.lastHeard)
        .sort((a, b) => {
          if (a.active !== b.active) return a.active ? -1 : 1;
          return Date.parse(b.startedAt) - Date.parse(a.startedAt);
        })
        .slice(0, 50);

      const payload: ReflectorDashboardResponse = {
        checkedAt: new Date().toISOString(),
        mode: hostEnv.mode,
        dvReflectorsInstalled: isDvReflectorsInstalled(),
        scannedLogFiles: logScan.scannedLogFiles,
        summary: {
          totalReflectors: configuredItems.length,
          runningReflectors: configuredItems.filter((i) => i.serviceStatus === 'running').length,
          totalConnectedClients: items.reduce((sum, i) => sum + i.connectedClients.length, 0),
          activeTransmissions: items.filter((i) => Boolean(i.activeTransmission)).length,
        },
        items,
        recentHeard,
      };
      res.json(payload);
    } catch (err) {
      res.status(500).json({
        error: `Failed to build reflectors dashboard: ${(err as Error).message}`,
      });
    }
  });

  app.get('/api/reflectors/ports', async (_req, res) => {
    try {
      const usedPorts = await collectAllOccupiedPorts(state, hostEnv.mode === 'live-debian');
      const payload: ReflectorPortsOverviewResponse = {
        checkedAt: new Date().toISOString(),
        mode: hostEnv.mode,
        usedPorts,
        suggestedPorts: {
          YSF: findNextAvailableReflectorPort('YSF', usedPorts),
          P25: findNextAvailableReflectorPort('P25', usedPorts),
          NXDN: findNextAvailableReflectorPort('NXDN', usedPorts),
        },
      };
      res.json(payload);
    } catch (err) {
      res.status(500).json({ error: `Failed to inspect reflector ports: ${(err as Error).message}` });
    }
  });

  app.post('/api/reflectors/check-port', async (req, res) => {
    const rawPort = Number(req.body?.port);
    const excludeReflectorId =
      typeof req.body?.excludeReflectorId === 'string' && req.body.excludeReflectorId.trim()
        ? req.body.excludeReflectorId.trim()
        : undefined;
    const requestedType = req.body?.type;
    const preferredType: ReflectorType =
      requestedType === 'YSF' || requestedType === 'P25' || requestedType === 'NXDN'
        ? requestedType
        : 'YSF';

    const existing = excludeReflectorId
      ? state.reflectors.find((r) => r.id === excludeReflectorId)
      : undefined;

    try {
      const result = await validateReflectorPort({
        port: rawPort,
        type: existing?.type ?? preferredType,
        state,
        isLiveMode: hostEnv.mode === 'live-debian',
        excludeReflectorId,
      });
      const payload: ReflectorPortCheckResponse = {
        port: Number.isFinite(rawPort) ? Math.round(rawPort) : 0,
        ...result,
      };
      res.json(payload);
    } catch (err) {
      res.status(500).json({ error: `Port check failed: ${(err as Error).message}` });
    }
  });

  app.post('/api/reflectors', async (req, res) => {
    const body = req.body as Partial<ReflectorInstance>;
    if (!body || typeof body !== 'object') {
      res.status(400).json({ error: 'Invalid reflector payload' });
      return;
    }

    const type: ReflectorType | null =
      body.type === 'YSF' || body.type === 'P25' || body.type === 'NXDN' ? body.type : null;
    if (!type) {
      res.status(400).json({ error: 'Reflector type must be YSF, P25, or NXDN' });
      return;
    }

    const cleanSingleLine = (val: unknown, fb: string, maxLen: number) =>
      typeof val === 'string'
        ? val.replace(/[\r\n\0]/g, '').trim().slice(0, maxLen) || fb
        : fb;
    const clampInt = (val: unknown, fb: number, min: number, max: number) => {
      const n = Number(val);
      return Number.isFinite(n) ? Math.max(min, Math.min(max, Math.round(n))) : fb;
    };

    const occupied = await collectAllOccupiedPorts(state, hostEnv.mode === 'live-debian');
    const requestedPort =
      body.port !== undefined && body.port !== null && String(body.port).trim() !== ''
        ? Number(body.port)
        : findNextAvailableReflectorPort(type, occupied);

    const portCheck = await validateReflectorPort({
      port: requestedPort,
      type,
      state,
      isLiveMode: hostEnv.mode === 'live-debian',
    });
    if (!portCheck.available) {
      res.status(409).json({
        error: `UDP port ${requestedPort} is unavailable: ${portCheck.conflicts.map((c) => `${c.owner} (${c.detail})`).join('; ')}`,
        portCheck: { port: Number.isFinite(requestedPort) ? Math.round(requestedPort) : 0, ...portCheck },
      });
      return;
    }

    const baseLabel = cleanSingleLine(
      body.label,
      `${type} Reflector ${state.reflectors.filter((r) => r.type === type).length + 1}`,
      48
    );
    const primarySlug = `${type.toLowerCase()}-primary`;
    const hasPrimaryOfType = state.reflectors.some((r) => r.type === type && r.slug === primarySlug);
    const rawSlug =
      typeof body.slug === 'string' && body.slug.trim()
        ? sanitizeReflectorSlug(body.slug, type)
        : !hasPrimaryOfType
        ? primarySlug
        : sanitizeReflectorSlug(baseLabel, type);

    const existingSlugs = new Set(
      state.reflectors.filter((r) => r.type === type).map((r) => r.slug)
    );
    let uniqueSlug = rawSlug;
    let suffix = 2;
    while (existingSlugs.has(uniqueSlug)) {
      uniqueSlug = sanitizeReflectorSlug(`${rawSlug.slice(0, 22)}-${suffix}`, type);
      suffix += 1;
    }

    const defaults = createDefaultReflectorInstance(type, {
      id: uniqueSlug === primarySlug ? primarySlug : `${type.toLowerCase()}-${uniqueSlug}`,
      slug: uniqueSlug,
      label: baseLabel,
      port: requestedPort,
    });

    const created: ReflectorInstance = {
      ...defaults,
      enableAtBoot: typeof body.enableAtBoot === 'boolean' ? body.enableAtBoot : defaults.enableAtBoot,
      daemon: typeof body.daemon === 'boolean' ? body.daemon : defaults.daemon,
      debug: typeof body.debug === 'boolean' ? body.debug : defaults.debug,
      displayLevel: clampInt(body.displayLevel, defaults.displayLevel, 0, 2),
      fileLevel: clampInt(body.fileLevel, defaults.fileLevel, 0, 2),
      filePath: resolveConfinedPath(body.filePath, ['/var/log'], defaults.filePath),
      fileRoot:
        cleanSingleLine(
          body.fileRoot,
          buildReflectorLogFileRoot(type, baseLabel),
          48
        ).replace(/[^A-Za-z0-9_.-]/g, '') || buildReflectorLogFileRoot(type, baseLabel),
      ...(type === 'YSF'
        ? {
            ysfName: cleanSingleLine(body.ysfName, defaults.ysfName ?? baseLabel.slice(0, 16), 16),
            ysfDescription: cleanSingleLine(
              body.ysfDescription,
              defaults.ysfDescription ?? 'YSF Reflector',
              14
            ),
            blockListFile: resolveConfinedPath(
              body.blockListFile,
              ['/etc/YSFReflector'],
              defaults.blockListFile ?? '/etc/YSFReflector/deny.db'
            ),
            blockListTime: clampInt(body.blockListTime, defaults.blockListTime ?? 5, 1, 1440),
          }
        : {}),
      ...(type === 'P25'
        ? {
            localHostNumber:
              cleanSingleLine(body.localHostNumber, defaults.localHostNumber ?? '10100', 8).replace(
                /\D/g,
                ''
              ) || '10100',
            idLookupName: resolveConfinedPath(
              body.idLookupName,
              ['/var/lib/mmdvm', '/etc/P25Reflector'],
              defaults.idLookupName ?? '/var/lib/mmdvm/DMRIds.dat'
            ),
            idLookupTime: clampInt(body.idLookupTime, defaults.idLookupTime ?? 24, 1, 168),
          }
        : {}),
      ...(type === 'NXDN'
        ? {
            nxdnTg: (() => {
              const raw = cleanSingleLine(body.nxdnTg, defaults.nxdnTg ?? '65000', 5).replace(/\D/g, '');
              if (raw === '') return defaults.nxdnTg ?? '65000';
              return String(Math.min(65535, Number(raw)));
            })(),
            idLookupName: resolveConfinedPath(
              body.idLookupName,
              ['/var/lib/mmdvm', '/etc/NXDNReflector'],
              defaults.idLookupName ?? '/var/lib/mmdvm/NXDN.csv'
            ),
            idLookupTime: clampInt(body.idLookupTime, defaults.idLookupTime ?? 24, 1, 168),
          }
        : {}),
    };

    state.reflectors.push(created);
    syncLegacyReflectorMirrors();
    syncAnalogBridgeServices();
    await deployReflectorInstance(created, false);
    appendLog(
      getReflectorServiceUnit(created),
      'INFO',
      `Created ${created.type} reflector "${created.label}" on UDP ${created.port}${created.type === 'NXDN' ? ` (TG=${created.nxdnTg})` : ''}`
    );
    persistState();
    res.status(201).json(created);
  });

  app.put('/api/reflectors/:id', async (req, res) => {
    const id = req.params.id;
    const idx = state.reflectors.findIndex((r) => r.id === id);
    if (idx === -1) {
      res.status(404).json({ error: 'Reflector not found' });
      return;
    }

    const body = req.body as Partial<ReflectorInstance>;
    if (!body || typeof body !== 'object') {
      res.status(400).json({ error: 'Invalid reflector update payload' });
      return;
    }

    const cur = state.reflectors[idx];
    const cleanSingleLine = (val: unknown, fb: string, maxLen: number) =>
      typeof val === 'string'
        ? val.replace(/[\r\n\0]/g, '').trim().slice(0, maxLen) || fb
        : fb;
    const clampInt = (val: unknown, fb: number, min: number, max: number) => {
      const n = Number(val);
      return Number.isFinite(n) ? Math.max(min, Math.min(max, Math.round(n))) : fb;
    };

    const nextPort = body.port !== undefined ? Number(body.port) : cur.port;
    const portCheck = await validateReflectorPort({
      port: nextPort,
      type: cur.type,
      state,
      isLiveMode: hostEnv.mode === 'live-debian',
      excludeReflectorId: cur.id,
    });
    if (!portCheck.available) {
      res.status(409).json({
        error: `UDP port ${nextPort} is unavailable: ${portCheck.conflicts.map((c) => `${c.owner} (${c.detail})`).join('; ')}`,
        portCheck: { port: Number.isFinite(nextPort) ? Math.round(nextPort) : 0, ...portCheck },
      });
      return;
    }

    const nextLabel = cleanSingleLine(body.label, cur.label, 48);
    const binName = getReflectorBinaryName(cur.type);
    const prevAutoRoots = new Set([
      binName,
      `${binName}-${cur.slug}`,
      buildReflectorLogFileRoot(cur.type, cur.label),
    ]);
    const requestedFileRoot =
      typeof body.fileRoot === 'string'
        ? body.fileRoot.replace(/[\r\n\0]/g, '').trim().slice(0, 48).replace(/[^A-Za-z0-9_.-]/g, '')
        : '';
    const nextFileRoot =
      nextLabel !== cur.label && (!requestedFileRoot || prevAutoRoots.has(requestedFileRoot))
        ? buildReflectorLogFileRoot(cur.type, nextLabel)
        : requestedFileRoot || cur.fileRoot;

    const updated: ReflectorInstance = {
      ...cur,
      label: nextLabel,
      port: Math.round(nextPort),
      enableAtBoot: typeof body.enableAtBoot === 'boolean' ? body.enableAtBoot : cur.enableAtBoot,
      daemon: typeof body.daemon === 'boolean' ? body.daemon : cur.daemon,
      debug: typeof body.debug === 'boolean' ? body.debug : cur.debug,
      displayLevel: clampInt(body.displayLevel, cur.displayLevel, 0, 2),
      fileLevel: clampInt(body.fileLevel, cur.fileLevel, 0, 2),
      filePath: resolveConfinedPath(body.filePath, ['/var/log'], cur.filePath),
      fileRoot: nextFileRoot,
      ...(cur.type === 'YSF'
        ? {
            ysfName: cleanSingleLine(body.ysfName, cur.ysfName ?? 'YSF Reflector', 16),
            ysfDescription: cleanSingleLine(
              body.ysfDescription,
              cur.ysfDescription ?? 'YSF Reflector',
              14
            ),
            blockListFile: resolveConfinedPath(
              body.blockListFile,
              ['/etc/YSFReflector'],
              cur.blockListFile ?? '/etc/YSFReflector/deny.db'
            ),
            blockListTime: clampInt(body.blockListTime, cur.blockListTime ?? 5, 1, 1440),
          }
        : {}),
      ...(cur.type === 'P25'
        ? {
            localHostNumber:
              cleanSingleLine(body.localHostNumber, cur.localHostNumber ?? '10100', 8).replace(
                /\D/g,
                ''
              ) ||
              cur.localHostNumber ||
              '10100',
            idLookupName: resolveConfinedPath(
              body.idLookupName,
              ['/var/lib/mmdvm', '/etc/P25Reflector'],
              cur.idLookupName ?? '/var/lib/mmdvm/DMRIds.dat'
            ),
            idLookupTime: clampInt(body.idLookupTime, cur.idLookupTime ?? 24, 1, 168),
          }
        : {}),
      ...(cur.type === 'NXDN'
        ? {
            nxdnTg: (() => {
              const fallback = cur.nxdnTg ?? '65000';
              if (body.nxdnTg === undefined) return fallback;
              const raw = String(body.nxdnTg).replace(/\D/g, '').slice(0, 5);
              if (raw === '') return fallback;
              return String(Math.min(65535, Number(raw)));
            })(),
            idLookupName: resolveConfinedPath(
              body.idLookupName,
              ['/var/lib/mmdvm', '/etc/NXDNReflector'],
              cur.idLookupName ?? '/var/lib/mmdvm/NXDN.csv'
            ),
            idLookupTime: clampInt(body.idLookupTime, cur.idLookupTime ?? 24, 1, 168),
          }
        : {}),
    };

    state.reflectors[idx] = updated;
    syncLegacyReflectorMirrors();
    syncAnalogBridgeServices();
    await deployReflectorInstance(updated, false);
    appendLog(
      getReflectorServiceUnit(updated),
      'INFO',
      `Saved ${updated.type} reflector "${updated.label}" (UDP ${updated.port}${updated.type === 'NXDN' ? `, TG=${updated.nxdnTg}` : ''}) and updated ${getReflectorConfigPath(updated)}`
    );
    persistState();
    res.json(updated);
  });

  app.post('/api/reflectors/:id/deploy', async (req, res) => {
    const ref = state.reflectors.find((r) => r.id === req.params.id);
    if (!ref) {
      res.status(404).json({ error: 'Reflector not found' });
      return;
    }

    const portCheck = await validateReflectorPort({
      port: ref.port,
      type: ref.type,
      state,
      isLiveMode: hostEnv.mode === 'live-debian',
      excludeReflectorId: ref.id,
    });
    if (!portCheck.available) {
      res.status(409).json({
        error: `Cannot deploy: UDP port ${ref.port} conflicts with ${portCheck.conflicts.map((c) => `${c.owner} (${c.detail})`).join('; ')}`,
        portCheck: { port: ref.port, ...portCheck },
      });
      return;
    }

    const applyService = req.body?.restartService !== false;
    const result = await deployReflectorInstance(ref, applyService);
    res.json(result);
  });

  app.delete('/api/reflectors/:id', async (req, res) => {
    const idx = state.reflectors.findIndex((r) => r.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: 'Reflector not found' });
      return;
    }

    const target = state.reflectors[idx];
    const serviceUnit = getReflectorServiceUnit(target);
    const isLive = hostEnv.mode === 'live-debian' && hostEnv.configWritable;

    if (isLive && isAllowedSystemdUnit(serviceUnit)) {
      try {
        await execFileAsync('systemctl', ['disable', '--now', serviceUnit]);
      } catch {
        // Service may not be active or installed
      }
      try {
        await execFileAsync('systemctl', ['reset-failed', serviceUnit]);
      } catch {
        // Non-fatal
      }

      const systemdDir = path.resolve('/etc/systemd/system');
      const unitPath = path.resolve(systemdDir, serviceUnit);
      if (unitPath.startsWith(`${systemdDir}${path.sep}`) && fs.existsSync(unitPath)) {
        try {
          fs.unlinkSync(unitPath);
        } catch {
          // Non-fatal
        }
      }

      if (!isPrimaryReflector(target)) {
        const cfgDir = path.resolve(getReflectorConfigDir(target.type));
        const cfgPath = path.resolve(getReflectorConfigPath(target));
        if (cfgPath.startsWith(`${cfgDir}${path.sep}`) && fs.existsSync(cfgPath)) {
          try {
            fs.unlinkSync(cfgPath);
          } catch {
            // Non-fatal
          }
        }
      }

      try {
        await execFileAsync('systemctl', ['daemon-reload']);
      } catch {
        // Non-fatal
      }
    }

    state.reflectors.splice(idx, 1);

    if (target.type === 'P25' || target.type === 'NXDN') {
      writeManagedPrivateReflectorHosts(target.type, isLive);
    }

    syncLegacyReflectorMirrors();
    syncAnalogBridgeServices();
    if (isLive) {
      await refreshLiveSystemdStatus();
    }
    appendLog(
      serviceUnit,
      'WARN',
      `Deleted ${target.type} reflector "${target.label}" (UDP ${target.port})`
    );
    persistState();
    res.json({ deletedId: target.id, reflectors: state.reflectors });
  });

  app.get('/api/reflectors/:id/clients', (req, res) => {
    const ref = state.reflectors.find((r) => r.id === req.params.id);
    if (!ref) {
      res.status(404).json({ error: 'Reflector not found' });
      return;
    }
    const parsed = parseP25ReflectorConnectedNodes(ref.filePath, ref.fileRoot);
    const payload: P25ReflectorClientsResponse = {
      checkedAt: new Date().toISOString(),
      logFile: parsed.logFile,
      mode: hostEnv.mode,
      clients: parsed.clients,
    };
    res.json(payload);
  });

  // Allmon3 Configuration Endpoints
  app.put('/api/allmon3', (req, res) => {
    const body = req.body as Partial<Allmon3Config>;
    if (!body || typeof body !== 'object') {
      res.status(400).json({ error: 'Invalid Allmon3 configuration payload' });
      return;
    }
    const cur = state.allmon3;
    const clampInt = (val: unknown, fb: number, min: number, max: number) => {
      const n = Number(val);
      return Number.isFinite(n) ? Math.max(min, Math.min(max, Math.round(n))) : fb;
    };
    const clampNum = (val: unknown, fb: number, min: number, max: number) => {
      const n = Number(val);
      return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : fb;
    };
    const cleanStr = (val: unknown, fb: string, maxLen: number) =>
      typeof val === 'string'
        ? val.replace(/[\r\n]+/g, ' ').trim().slice(0, maxLen)
        : fb;

    const cleanWebHost =
      typeof body.webHost === 'string'
        ? body.webHost.replace(/[^a-zA-Z0-9.-]/g, '').slice(0, 128)
        : cur.webHost;

    const rawPath =
      typeof body.webPath === 'string'
        ? body.webPath.replace(/[\r\n\s]+/g, '').replace(/\.\./g, '').slice(0, 128)
        : cur.webPath;
    const cleanWebPath = rawPath ? (rawPath.startsWith('/') ? rawPath : `/${rawPath}`) : '/allmon3/';

    let sanitizedNodes: Allmon3NodeEntry[] = cur.nodes;
    if (Array.isArray(body.nodes)) {
      sanitizedNodes = body.nodes.slice(0, 32).map((n, index) => ({
        id: cleanStr(n?.id, `allmon-node-${index + 1}`, 48) || `allmon-node-${index + 1}`,
        nodeNumber: cleanStr(n?.nodeNumber, '', 12).replace(/[^0-9]/g, ''),
        host: cleanStr(n?.host, '127.0.0.1', 128).replace(/[^a-zA-Z0-9.-]/g, '') || '127.0.0.1',
        port: clampInt(n?.port, 5038, 1, 65535),
        user: cleanStr(n?.user, 'admin', 64) || 'admin',
        pass: cleanStr(n?.pass, 'llcgi', 128) || 'llcgi',
        pollInterval: clampNum(n?.pollInterval, 1, 0.25, 60),
        retryInterval: clampInt(n?.retryInterval, 15, 1, 300),
        multinodes: cleanStr(n?.multinodes, '', 128).replace(/[^0-9,\s]/g, ''),
        voters: cleanStr(n?.voters, '', 128).replace(/[^0-9,\s]/g, ''),
        overrideLabel: cleanStr(n?.overrideLabel, '', 120),
      }));
    }

    let sanitizedSyscmds: Allmon3SysCmd[] = cur.syscmds ?? [];
    if (Array.isArray(body.syscmds)) {
      sanitizedSyscmds = body.syscmds
        .slice(0, 32)
        .map((cmd, idx) => ({
          id: cleanStr(cmd?.id, `syscmd-${idx + 1}`, 48) || `syscmd-${idx + 1}`,
          label: cleanStr(cmd?.label, '', 80).replace(/[=[\]]/g, ''),
          command: cleanStr(cmd?.command, '', 160),
        }))
        .filter((cmd) => cmd.label || cmd.command);
    }

    let sanitizedVoters: Allmon3VoterTitle[] = cur.voterTitles ?? [];
    if (Array.isArray(body.voterTitles)) {
      sanitizedVoters = body.voterTitles
        .slice(0, 32)
        .map((vt, idx) => ({
          id: cleanStr(vt?.id, `voter-${idx + 1}`, 48) || `voter-${idx + 1}`,
          nodeNumber: cleanStr(vt?.nodeNumber, '', 12).replace(/[^0-9]/g, ''),
          title: cleanStr(vt?.title, '', 120),
        }))
        .filter((vt) => vt.nodeNumber || vt.title);
    }

    let sanitizedMenuSections: Allmon3MenuSection[] = cur.menuSections ?? [];
    if (Array.isArray(body.menuSections)) {
      sanitizedMenuSections = body.menuSections.slice(0, 32).map((sec, sIdx) => {
        const rawItems = Array.isArray(sec?.items) ? sec.items.slice(0, 40) : [];
        const items: Allmon3MenuItem[] = rawItems.map((it, iIdx) => ({
          id: cleanStr(it?.id, `menu-item-${sIdx + 1}-${iIdx + 1}`, 48) || `menu-item-${sIdx + 1}-${iIdx + 1}`,
          label: cleanStr(it?.label, '', 80).replace(/[=[\]]/g, ''),
          target: cleanStr(it?.target, '', 240),
        }));
        return {
          id: cleanStr(sec?.id, `menu-sec-${sIdx + 1}`, 48) || `menu-sec-${sIdx + 1}`,
          name: cleanStr(sec?.name, `Section-${sIdx + 1}`, 64).replace(/[[\]]/g, '') || `Section-${sIdx + 1}`,
          type: sec?.type === 'single' ? 'single' : 'menu',
          heading: cleanStr(sec?.heading, '', 120),
          items,
        };
      });
    }

    const cleanWebCustomRaw =
      typeof body.webCustomRaw === 'string'
        ? body.webCustomRaw.replace(/\x00/g, '').slice(0, 16384)
        : cur.webCustomRaw ?? '';

    state.allmon3 = {
      enableAtBoot: typeof body.enableAtBoot === 'boolean' ? body.enableAtBoot : cur.enableAtBoot,
      webProtocol: body.webProtocol === 'https' ? 'https' : 'http',
      webHost: cleanWebHost,
      webPort: clampInt(body.webPort, cur.webPort, 1, 65535),
      webPath: cleanWebPath,
      headerTitle: cleanStr(body.headerTitle, cur.headerTitle, 120) || 'AllStarLink 3 — Allmon3 Dashboard',
      footerText: cleanStr(body.footerText, cur.footerText, 160),
      logoImg: typeof body.logoImg === 'string' ? cleanStr(body.logoImg, '', 240) : cur.logoImg ?? '',
      wsBindAddr:
        typeof body.wsBindAddr === 'string'
          ? body.wsBindAddr.replace(/[^a-zA-Z0-9.:-]/g, '').slice(0, 64)
          : cur.wsBindAddr ?? '',
      syscmds: sanitizedSyscmds,
      voterTitles: sanitizedVoters,
      webUseRaw: typeof body.webUseRaw === 'boolean' ? body.webUseRaw : cur.webUseRaw ?? false,
      webCustomRaw: cleanWebCustomRaw,
      menuEnabled: typeof body.menuEnabled === 'boolean' ? body.menuEnabled : cur.menuEnabled ?? true,
      menuSections: sanitizedMenuSections,
      nodes: sanitizedNodes,
    };

    syncAnalogBridgeServices();
    appendLog(
      'allmon3.service',
      'INFO',
      `Saved Allmon3 configuration (${state.allmon3.nodes.length} node(s), ${(state.allmon3.menuSections ?? []).length} menu section(s))`
    );
    persistState();
    res.json(state.allmon3);
  });

  app.post('/api/allmon3/deploy', async (req, res) => {
    const applyService = req.body?.restartService !== false;
    const result = await deployAllmon3Configuration(applyService);
    res.json(result);
  });

  app.post('/api/allmon3/import', (_req, res) => {
    const hostFile = '/etc/allmon3/allmon3.ini';
    if (!fs.existsSync(hostFile)) {
      res.status(404).json({ error: `${hostFile} was not found on this host.` });
      return;
    }
    try {
      const raw = fs.readFileSync(hostFile, 'utf8');
      let parsed = parseAllmon3Ini(raw, state.allmon3);
      if (!parsed) {
        res.status(400).json({ error: `${hostFile} could not be parsed.` });
        return;
      }
      if (fs.existsSync('/etc/allmon3/web.ini')) {
        const webRaw = fs.readFileSync('/etc/allmon3/web.ini', 'utf8');
        parsed = parseAllmon3WebIni(webRaw, parsed);
      }
      if (fs.existsSync('/etc/allmon3/menu.ini')) {
        const menuRaw = fs.readFileSync('/etc/allmon3/menu.ini', 'utf8');
        parsed = parseAllmon3MenuIni(menuRaw, parsed);
      }
      state.allmon3 = parsed;
      syncAnalogBridgeServices();
      persistState();
      appendLog('allmon3.service', 'INFO', `Imported Allmon3 config files from /etc/allmon3`);
      res.json(state.allmon3);
    } catch (err) {
      res.status(500).json({ error: `Failed to read ${hostFile}: ${(err as Error).message}` });
    }
  });

  // Allmon3 Web Users (/etc/allmon3/users) Management Helpers & Endpoints
  const ALLMON3_USER_REGEX = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,31}$/;

  const findAllmon3PasswdBinary = (): string | null => {
    for (const candidate of [
      '/usr/bin/allmon3-passwd',
      '/usr/sbin/allmon3-passwd',
      '/usr/local/bin/allmon3-passwd',
    ]) {
      if (fs.existsSync(candidate)) return candidate;
    }
    return null;
  };

  const getAllmon3UsersFilePath = (): string => {
    const isLive = hostEnv.mode === 'live-debian' && hostEnv.configWritable;
    return isLive ? '/etc/allmon3/users' : path.join(DEPLOYED_CONFIG_DIR, 'allmon3', 'users');
  };

  const detectHashScheme = (hashVal: string): string => {
    if (hashVal.startsWith('$argon2')) return 'argon2';
    if (hashVal.startsWith('$2a$') || hashVal.startsWith('$2b$') || hashVal.startsWith('$2y$')) return 'bcrypt';
    if (hashVal.startsWith('$scrypt$')) return 'scrypt';
    if (hashVal.startsWith('$6$')) return 'sha512';
    if (hashVal.startsWith('$apr1$') || hashVal.startsWith('$1$')) return 'md5';
    return 'hashed';
  };

  const readAllmon3UsersList = (usersPath: string): Allmon3UserSummary[] => {
    if (!fs.existsSync(usersPath)) return [];
    const raw = fs.readFileSync(usersPath, 'utf8');
    const seen = new Set<string>();
    const users: Allmon3UserSummary[] = [];
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith(';')) continue;
      const colonIdx = trimmed.indexOf(':');
      if (colonIdx <= 0) continue;
      const username = trimmed.slice(0, colonIdx).trim();
      const hashVal = trimmed.slice(colonIdx + 1).trim();
      if (!username || seen.has(username)) continue;
      seen.add(username);
      users.push({ username, hashScheme: detectHashScheme(hashVal) });
    }
    return users;
  };

  const upsertAllmon3UsersFileEntry = (usersPath: string, username: string, hash: string) => {
    fs.mkdirSync(path.dirname(usersPath), { recursive: true });
    const existingLines = fs.existsSync(usersPath)
      ? fs.readFileSync(usersPath, 'utf8').split(/\r?\n/)
      : [];
    let replaced = false;
    const out: string[] = [];
    for (const line of existingLines) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      if (!trimmed.startsWith('#') && !trimmed.startsWith(';')) {
        const colonIdx = trimmed.indexOf(':');
        if (colonIdx > 0 && trimmed.slice(0, colonIdx).trim() === username) {
          if (!replaced) {
            out.push(`${username}:${hash}`);
            replaced = true;
          }
          continue;
        }
      }
      out.push(line);
    }
    if (!replaced) {
      out.push(`${username}:${hash}`);
    }
    fs.writeFileSync(usersPath, `${out.join('\n')}\n`, { encoding: 'utf8', mode: 0o640 });
  };

  const removeAllmon3UsersFileEntry = (usersPath: string, username: string): boolean => {
    if (!fs.existsSync(usersPath)) return false;
    const existingLines = fs.readFileSync(usersPath, 'utf8').split(/\r?\n/);
    let removed = false;
    const out: string[] = [];
    for (const line of existingLines) {
      const trimmed = line.trim();
      if (trimmed && !trimmed.startsWith('#') && !trimmed.startsWith(';')) {
        const colonIdx = trimmed.indexOf(':');
        if (colonIdx > 0 && trimmed.slice(0, colonIdx).trim() === username) {
          removed = true;
          continue;
        }
      }
      if (trimmed) out.push(line);
    }
    if (removed) {
      fs.writeFileSync(usersPath, out.length > 0 ? `${out.join('\n')}\n` : '', {
        encoding: 'utf8',
        mode: 0o640,
      });
    }
    return removed;
  };

  const runSpawnWithStdin = (
    bin: string,
    args: string[],
    stdinPayload: string,
    timeoutMs = 8000
  ): Promise<{ code: number | null; stdout: string; stderr: string }> =>
    new Promise((resolve) => {
      const child = spawn(bin, args, {
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      let stdout = '';
      let stderr = '';
      let settled = false;
      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          try {
            child.kill('SIGKILL');
          } catch {
            // ignore
          }
          resolve({ code: -1, stdout, stderr: 'Process timed out' });
        }
      }, timeoutMs);
      child.stdout?.on('data', (chunk: Buffer) => {
        stdout += chunk.toString('utf8');
      });
      child.stderr?.on('data', (chunk: Buffer) => {
        stderr += chunk.toString('utf8');
      });
      child.on('error', (err) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          resolve({ code: -1, stdout, stderr: err.message });
        }
      });
      child.on('close', (code) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          resolve({ code, stdout, stderr });
        }
      });
      try {
        child.stdin?.write(stdinPayload);
        child.stdin?.end();
      } catch {
        // ignore broken pipe
      }
    });

  const reloadAllmon3ServiceQuiet = async (): Promise<boolean> => {
    if (hostEnv.mode !== 'live-debian' || !hostEnv.configWritable) return false;
    try {
      await execFileAsync('systemctl', ['reload', 'allmon3.service']);
      return true;
    } catch {
      try {
        const { stdout } = await execFileAsync('systemctl', ['is-active', 'allmon3.service']);
        if (stdout.trim() === 'active') {
          await execFileAsync('systemctl', ['restart', 'allmon3.service']);
          return true;
        }
      } catch {
        // allmon3.service may not be installed or running yet
      }
      return false;
    }
  };

  app.get('/api/allmon3/users', (_req, res) => {
    const usersPath = getAllmon3UsersFilePath();
    try {
      const users = readAllmon3UsersList(usersPath);
      res.json({
        users,
        usersFilePath: usersPath,
        mode: hostEnv.mode,
        hasAllmon3Passwd: Boolean(findAllmon3PasswdBinary()),
        hasDefaultAllmon3User: users.some((u) => u.username === 'allmon3'),
      });
    } catch (err) {
      res.status(500).json({ error: `Unable to read ${usersPath}: ${(err as Error).message}` });
    }
  });

  app.post('/api/allmon3/users', async (req, res) => {
    const rawUser = typeof req.body?.username === 'string' ? req.body.username.trim() : '';
    const rawPass = typeof req.body?.password === 'string' ? req.body.password : '';

    if (!ALLMON3_USER_REGEX.test(rawUser)) {
      res.status(400).json({
        error:
          'Username must be 1–32 characters using only letters, numbers, dots, underscores, or hyphens (starting with a letter or number).',
      });
      return;
    }
    if (rawPass.length < 4 || rawPass.length > 128 || /[\r\n\0]/.test(rawPass)) {
      res.status(400).json({
        error: 'Password must be 4–128 characters and cannot contain newlines.',
      });
      return;
    }

    const isLive = hostEnv.mode === 'live-debian' && hostEnv.configWritable;
    const usersPath = getAllmon3UsersFilePath();
    let method = 'workbench-scrypt';

    try {
      if (isLive) {
        let updatedViaCli = false;
        const passwdBin = findAllmon3PasswdBinary();
        if (passwdBin) {
          const cliRes = await runSpawnWithStdin(passwdBin, [rawUser], `${rawPass}\n${rawPass}\n`);
          if (cliRes.code === 0) {
            const currentUsers = readAllmon3UsersList(usersPath);
            if (currentUsers.some((u) => u.username === rawUser)) {
              updatedViaCli = true;
              method = 'allmon3-passwd';
            }
          }
        }

        if (!updatedViaCli) {
          // Fallback on live ASL3 host: generate Allmon3-compatible Argon2 hash via python3 stdin (never argv)
          const pyRes = await runSpawnWithStdin(
            'python3',
            [
              '-c',
              'import sys; from argon2 import PasswordHasher; print(PasswordHasher().hash(sys.stdin.read()))',
            ],
            rawPass
          );
          const hash = pyRes.stdout.trim();
          if (pyRes.code !== 0 || !hash.startsWith('$argon2')) {
            res.status(500).json({
              error:
                'Unable to hash Allmon3 password on host. Install allmon3 (or python3-argon2) and ensure allmon3-passwd is available.',
            });
            return;
          }
          upsertAllmon3UsersFileEntry(usersPath, rawUser, hash);
          method = 'python3-argon2';
        }

        await reloadAllmon3ServiceQuiet();
      } else {
        const salt = crypto.randomBytes(16).toString('hex');
        const derived = crypto.scryptSync(rawPass, salt, 32).toString('hex');
        upsertAllmon3UsersFileEntry(usersPath, rawUser, `$scrypt$${salt}$${derived}`);
      }

      const users = readAllmon3UsersList(usersPath);
      appendLog('allmon3.service', 'INFO', `Updated Allmon3 web user "${rawUser}" in ${usersPath}`);
      res.json({
        ok: true,
        username: rawUser,
        method,
        users,
        usersFilePath: usersPath,
        hasDefaultAllmon3User: users.some((u) => u.username === 'allmon3'),
      });
    } catch (err) {
      res.status(500).json({
        error: `Failed to update Allmon3 user "${rawUser}": ${(err as Error).message}`,
      });
    }
  });

  app.delete('/api/allmon3/users/:username', async (req, res) => {
    const rawUser = typeof req.params.username === 'string' ? req.params.username.trim() : '';
    if (!ALLMON3_USER_REGEX.test(rawUser)) {
      res.status(400).json({ error: 'Invalid Allmon3 username.' });
      return;
    }

    const isLive = hostEnv.mode === 'live-debian' && hostEnv.configWritable;
    const usersPath = getAllmon3UsersFilePath();

    try {
      if (isLive) {
        const passwdBin = findAllmon3PasswdBinary();
        if (passwdBin) {
          try {
            await execFileAsync(passwdBin, ['--delete', rawUser]);
          } catch {
            // Fall through to file cleanup if needed
          }
        }
      }
      removeAllmon3UsersFileEntry(usersPath, rawUser);
      if (isLive) {
        await reloadAllmon3ServiceQuiet();
      }

      const users = readAllmon3UsersList(usersPath);
      appendLog('allmon3.service', 'INFO', `Removed Allmon3 web user "${rawUser}" from ${usersPath}`);
      res.json({
        ok: true,
        username: rawUser,
        users,
        usersFilePath: usersPath,
        hasDefaultAllmon3User: users.some((u) => u.username === 'allmon3'),
      });
    } catch (err) {
      res.status(500).json({
        error: `Failed to delete Allmon3 user "${rawUser}": ${(err as Error).message}`,
      });
    }
  });

  // SA818 Radio Programmer Helpers & Endpoints
  const SA818_DEVICE_REGEX = /^\/dev\/(ttyUSB\d+|ttyACM\d+|ttyAMA\d+|ttyS\d+|serial\d+)$/;
  const SA818_ALLOWED_BAUDS = new Set([9600, 19200, 38400, 57600, 115200]);
  const SA818_CTCSS_SET = new Set(SA818_CTCSS_TONES);
  const SA818_DCS_SET = new Set(SA818_DCS_CODES);

  const findSa818Binary = (): string | null => {
    for (const candidate of ['/usr/bin/sa818', '/usr/local/bin/sa818', '/usr/sbin/sa818']) {
      if (fs.existsSync(candidate)) return candidate;
    }
    return null;
  };

  const validateSa818Config = (
    input: Partial<Sa818Config>,
    fallback: Sa818Config
  ): { ok: true; config: Sa818Config } | { ok: false; error: string } => {
    const port = typeof input.port === 'string' ? input.port.trim() : fallback.port;
    if (!SA818_DEVICE_REGEX.test(port)) {
      return {
        ok: false,
        error: 'Invalid serial port. Allowed devices: /dev/ttyUSB*, /dev/ttyACM*, /dev/ttyAMA*, /dev/ttyS*, /dev/serial*.',
      };
    }

    const speed = Number(input.speed ?? fallback.speed);
    if (!SA818_ALLOWED_BAUDS.has(speed)) {
      return { ok: false, error: 'Unsupported baud rate (use 9600, 19200, 38400, 57600, or 115200).' };
    }

    const band: 'UHF' | 'VHF' = input.band === 'VHF' ? 'VHF' : input.band === 'UHF' ? 'UHF' : fallback.band;
    const bandwidth: 0 | 1 = Number(input.bandwidth ?? fallback.bandwidth) === 1 ? 1 : 0;

    const rxNum = Number(input.rxFrequency ?? fallback.rxFrequency);
    const offsetNum = Number(input.offset ?? fallback.offset);
    if (!Number.isFinite(rxNum) || !Number.isFinite(offsetNum)) {
      return { ok: false, error: 'RX frequency and TX offset must be valid numbers in MHz.' };
    }
    const [minMhz, maxMhz] = band === 'VHF' ? [134, 174] : [400, 480];
    if (rxNum < minMhz || rxNum > maxMhz) {
      return { ok: false, error: `RX frequency must be between ${minMhz} and ${maxMhz} MHz for ${band}.` };
    }
    const txNum = rxNum + offsetNum;
    if (txNum < minMhz || txNum > maxMhz) {
      return {
        ok: false,
        error: `Computed TX frequency (${txNum.toFixed(4)} MHz) is outside the ${band} range (${minMhz}–${maxMhz} MHz).`,
      };
    }

    const squelch = Math.round(Number(input.squelch ?? fallback.squelch));
    if (!Number.isInteger(squelch) || squelch < 0 || squelch > 8) {
      return { ok: false, error: 'Squelch must be an integer between 0 and 8.' };
    }

    const volume = Math.round(Number(input.volume ?? fallback.volume));
    if (!Number.isInteger(volume) || volume < 1 || volume > 8) {
      return { ok: false, error: 'Volume must be an integer between 1 and 8.' };
    }

    const toneMode =
      input.toneMode === 'none' || input.toneMode === 'ctcss' || input.toneMode === 'dcs'
        ? input.toneMode
        : fallback.toneMode;

    const rxCtcss =
      typeof input.rxCtcss === 'string' && SA818_CTCSS_SET.has(input.rxCtcss)
        ? input.rxCtcss
        : fallback.rxCtcss;
    const txCtcss =
      typeof input.txCtcss === 'string' && SA818_CTCSS_SET.has(input.txCtcss)
        ? input.txCtcss
        : fallback.txCtcss;

    const rxDcsCode =
      typeof input.rxDcsCode === 'string' && SA818_DCS_SET.has(input.rxDcsCode)
        ? input.rxDcsCode
        : fallback.rxDcsCode;
    const txDcsCode =
      typeof input.txDcsCode === 'string' && SA818_DCS_SET.has(input.txDcsCode)
        ? input.txDcsCode
        : fallback.txDcsCode;
    const rxDcsPolarity = input.rxDcsPolarity === 'I' ? 'I' : 'N';
    const txDcsPolarity = input.txDcsPolarity === 'I' ? 'I' : 'N';

    const tail = input.tail === 'open' ? 'open' : 'close';

    return {
      ok: true,
      config: {
        port,
        speed,
        band,
        bandwidth,
        rxFrequency: rxNum.toFixed(4),
        offset: offsetNum.toFixed(4),
        squelch,
        toneMode,
        rxCtcss,
        txCtcss,
        rxDcsCode,
        rxDcsPolarity,
        txDcsCode,
        txDcsPolarity,
        tail,
        volume,
        filterEmphasis:
          typeof input.filterEmphasis === 'boolean' ? input.filterEmphasis : fallback.filterEmphasis,
        filterHighpass:
          typeof input.filterHighpass === 'boolean' ? input.filterHighpass : fallback.filterHighpass,
        filterLowpass:
          typeof input.filterLowpass === 'boolean' ? input.filterLowpass : fallback.filterLowpass,
      },
    };
  };

  const detectRaspberryPiModel = (): string | null => {
    for (const modelPath of ['/proc/device-tree/model', '/sys/firmware/devicetree/base/model']) {
      try {
        if (fs.existsSync(modelPath)) {
          const raw = fs.readFileSync(modelPath, 'utf8').replace(/\0/g, '').trim();
          if (raw) return raw;
        }
      } catch {
        // Non-fatal
      }
    }
    return null;
  };

  const getKernelConsoleSerialDevices = (): Set<string> => {
    const claimed = new Set<string>();
    try {
      if (fs.existsSync('/proc/cmdline')) {
        const cmdline = fs.readFileSync('/proc/cmdline', 'utf8');
        const matches = cmdline.matchAll(/\bconsole=([a-zA-Z0-9_-]+)(?:,[^\s]+)?/g);
        for (const match of matches) {
          const dev = match[1]?.trim();
          if (dev && /^(serial\d+|ttyAMA\d+|ttyS\d+|ttyUSB\d+|ttyACM\d+)$/.test(dev)) {
            claimed.add(dev);
          }
        }
      }
    } catch {
      // Non-fatal
    }
    return claimed;
  };

  const readSysfsTtyDriver = (ttyName: string): string | null => {
    try {
      const driverLink = `/sys/class/tty/${ttyName}/device/driver`;
      if (fs.existsSync(driverLink)) {
        return path.basename(fs.realpathSync(driverLink));
      }
    } catch {
      // Non-fatal
    }
    return null;
  };

  const isHardwareBackedTtyS = (ttyName: string): boolean => {
    try {
      const sysDir = `/sys/class/tty/${ttyName}`;
      if (!fs.existsSync(sysDir)) return true;
      const typePath = `${sysDir}/type`;
      if (fs.existsSync(typePath)) {
        const rawType = fs.readFileSync(typePath, 'utf8').trim();
        // Linux 8250 driver reports type "0" (PORT_UNKNOWN) for unbacked placeholder ttyS* nodes
        if (rawType === '0') return false;
      }
      return fs.existsSync(`${sysDir}/device`);
    } catch {
      return false;
    }
  };

  app.get('/api/sa818/ports', (_req, res) => {
    const ports: Sa818SerialPort[] = [];
    const seenPaths = new Set<string>();
    const byIdLabels = new Map<string, string>();
    const piModel = detectRaspberryPiModel();
    const isRaspberryPi = Boolean(piModel && /raspberry\s*pi/i.test(piModel));
    const consoleDevs = getKernelConsoleSerialDevices();

    try {
      if (fs.existsSync('/dev/serial/by-id')) {
        for (const entry of fs.readdirSync('/dev/serial/by-id')) {
          try {
            const resolved = fs.realpathSync(path.join('/dev/serial/by-id', entry));
            if (SA818_DEVICE_REGEX.test(resolved)) {
              const cleanedId = entry
                .replace(/^usb-/, '')
                .replace(/-if\d+(?:-port\d+)?$/, '')
                .replace(/_/g, ' ');
              byIdLabels.set(resolved, `${resolved} — USB (${cleanedId})`);
            }
          } catch {
            // Skip unreadable symlink
          }
        }
      }
    } catch {
      // /dev/serial/by-id may not exist
    }

    // Resolve Raspberry Pi primary/secondary GPIO serial symlinks (/dev/serial0, /dev/serial1)
    const serialSymlinkTargets = new Map<string, string>();
    const reverseSymlinkMap = new Map<string, string>();
    for (const alias of ['serial0', 'serial1']) {
      const aliasPath = `/dev/${alias}`;
      try {
        if (fs.existsSync(aliasPath)) {
          const target = fs.realpathSync(aliasPath);
          serialSymlinkTargets.set(aliasPath, target);
          if (!reverseSymlinkMap.has(target)) {
            reverseSymlinkMap.set(target, aliasPath);
          }
        }
      } catch {
        // Ignore broken symlink
      }
    }

    const isConsoleClaimed = (devPath: string, targetPath?: string | null): boolean => {
      const base = path.basename(devPath);
      if (consoleDevs.has(base)) return true;
      if (targetPath && consoleDevs.has(path.basename(targetPath))) return true;
      const alias = reverseSymlinkMap.get(devPath);
      if (alias && consoleDevs.has(path.basename(alias))) return true;
      return false;
    };

    const devNames = new Set<string>();
    try {
      if (fs.existsSync('/dev')) {
        for (const name of fs.readdirSync('/dev')) {
          devNames.add(name);
        }
      }
    } catch {
      // Non-fatal
    }
    // Explicitly check canonical Raspberry Pi GPIO UART paths in case symlinks/nodes are present
    for (const candidate of ['serial0', 'serial1', 'ttyAMA0', 'ttyAMA1', 'ttyAMA2', 'ttyAMA3', 'ttyAMA4', 'ttyAMA10', 'ttyS0']) {
      try {
        if (fs.existsSync(`/dev/${candidate}`)) {
          devNames.add(candidate);
        }
      } catch {
        // Non-fatal
      }
    }

    const sortedNames = Array.from(devNames).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));

    for (const name of sortedNames) {
      const fullPath = `/dev/${name}`;
      if (seenPaths.has(fullPath)) continue;

      // 1. USB-to-Serial adapters (/dev/ttyUSB*, /dev/ttyACM*)
      if (/^(ttyUSB\d+|ttyACM\d+)$/.test(name)) {
        seenPaths.add(fullPath);
        const driver = readSysfsTtyDriver(name);
        ports.push({
          path: fullPath,
          label:
            byIdLabels.get(fullPath) ??
            `${fullPath} — USB Serial Adapter${driver ? ` (${driver})` : ''}`,
          kind: 'usb-serial',
          driver,
          consoleConflict: isConsoleClaimed(fullPath),
        });
        continue;
      }

      // 2. Raspberry Pi GPIO UART symlinks (/dev/serial0, /dev/serial1, ...)
      if (/^serial\d+$/.test(name)) {
        seenPaths.add(fullPath);
        let target = serialSymlinkTargets.get(fullPath) ?? null;
        if (!target) {
          try {
            target = fs.realpathSync(fullPath);
          } catch {
            target = null;
          }
        }
        const targetSuffix = target && target !== fullPath ? ` → ${target}` : '';
        const conflict = isConsoleClaimed(fullPath, target);
        const role =
          name === 'serial0'
            ? 'Raspberry Pi GPIO UART (Pins 8/10)'
            : name === 'serial1'
            ? 'Raspberry Pi Aux/BT UART'
            : 'Raspberry Pi Serial Alias';
        ports.push({
          path: fullPath,
          label: `${fullPath} — ${role}${targetSuffix}${conflict ? ' [Console Active]' : ''}`,
          kind: 'gpio-uart',
          target,
          driver: target ? readSysfsTtyDriver(path.basename(target)) : null,
          consoleConflict: conflict,
        });
        continue;
      }

      // 3. ARM / Raspberry Pi PL011 / RP1 Hardware UARTs (/dev/ttyAMA*)
      if (/^ttyAMA\d+$/.test(name)) {
        seenPaths.add(fullPath);
        const driver = readSysfsTtyDriver(name);
        const alias = reverseSymlinkMap.get(fullPath) ?? null;
        const conflict = isConsoleClaimed(fullPath);
        const isPi5Debug = isRaspberryPi && name === 'ttyAMA10';
        const role = isPi5Debug
          ? 'Raspberry Pi 5 Debug UART'
          : isRaspberryPi || driver?.includes('pl011') || driver?.includes('amba')
          ? `Raspberry Pi GPIO UART (${driver ?? 'PL011'}${alias ? ` · ${alias}` : ''})`
          : `Hardware UART (${driver ?? 'AMBA PL011'})`;
        ports.push({
          path: fullPath,
          label: `${fullPath} — ${role}${conflict ? ' [Console Active]' : ''}`,
          kind: isRaspberryPi || driver?.includes('pl011') || driver?.includes('amba') ? 'gpio-uart' : 'hardware-serial',
          target: alias,
          driver,
          consoleConflict: conflict,
        });
        continue;
      }

      // 4. Onboard 8250 / Raspberry Pi Mini-UART (/dev/ttyS0..ttyS3 or serial* target)
      if (/^ttyS\d+$/.test(name)) {
        const alias = reverseSymlinkMap.get(fullPath) ?? null;
        const isStandardMiniUart = isRaspberryPi && name === 'ttyS0';
        const isLowPort = /^ttyS[0-3]$/.test(name);
        if (!isStandardMiniUart && !alias && !(isLowPort && isHardwareBackedTtyS(name))) {
          continue;
        }
        seenPaths.add(fullPath);
        const driver = readSysfsTtyDriver(name);
        const conflict = isConsoleClaimed(fullPath);
        const isPiMiniUart = isRaspberryPi || Boolean(alias);
        const role = isPiMiniUart
          ? `Raspberry Pi GPIO Mini-UART (${alias ? `Pins 8/10 · ${alias}` : 'GPIO UART'})`
          : `Onboard Hardware UART${driver ? ` (${driver})` : ''}`;
        ports.push({
          path: fullPath,
          label: `${fullPath} — ${role}${conflict ? ' [Console Active]' : ''}`,
          kind: isPiMiniUart ? 'gpio-uart' : 'hardware-serial',
          target: alias,
          driver,
          consoleConflict: conflict,
        });
      }
    }

    // Sort clearly: USB-to-Serial adapters first, then primary Pi GPIO UART (/dev/serial0, /dev/ttyAMA0, /dev/ttyS0), then remaining hardware UARTs
    const portPriority = (p: Sa818SerialPort): number => {
      if (p.path.startsWith('/dev/ttyUSB')) return 10;
      if (p.path.startsWith('/dev/ttyACM')) return 15;
      if (p.path === '/dev/serial0') return 20;
      if (p.path === '/dev/ttyAMA0') return 25;
      if (p.path === '/dev/ttyS0') return 30;
      if (p.path.startsWith('/dev/ttyAMA')) return 35;
      if (p.path.startsWith('/dev/serial')) return 40;
      return 50;
    };
    ports.sort((a, b) => {
      const diff = portPriority(a) - portPriority(b);
      if (diff !== 0) return diff;
      return a.path.localeCompare(b.path, undefined, { numeric: true });
    });

    const usbSerialCount = ports.filter((p) => p.kind === 'usb-serial').length;
    const gpioUartCount = ports.filter((p) => p.kind === 'gpio-uart' || p.kind === 'hardware-serial').length;
    const consoleConflictPorts = ports.filter((p) => p.consoleConflict).map((p) => p.path);

    const sa818Bin = findSa818Binary();
    res.json({
      available: Boolean(sa818Bin),
      ports,
      isRaspberryPi,
      piModel,
      usbSerialCount,
      gpioUartCount,
      consoleConflictPorts,
      message:
        ports.length === 0
          ? isRaspberryPi
            ? 'No USB or Raspberry Pi GPIO UART devices detected. Enable the Pi hardware UART via raspi-config (or enable_uart=1 / dtparam=uart0=on on Pi 5) and reboot.'
            : 'No matching serial devices detected under /dev (USB: /dev/ttyUSB*, /dev/ttyACM*; Pi GPIO UART: /dev/serial0, /dev/ttyAMA*, /dev/ttyS0).'
          : undefined,
    });
  });

  const patchRaspiConfigTxt = (
    raw: string,
    isPi5: boolean
  ): { next: string; changes: string[] } => {
    const changes: string[] = [];
    const lines = raw.replace(/\r\n/g, '\n').split('\n');

    const ensureSetting = (key: string, value: string, description: string) => {
      const targetLine = `${key}=${value}`;
      const activeRegex = new RegExp(`^\\s*${key}\\s*=\\s*([^#\\s]+)`, 'i');
      const commentedRegex = new RegExp(`^\\s*#\\s*${key}\\s*=`, 'i');

      let foundActiveIndex = -1;
      let foundCommentedIndex = -1;
      for (let i = 0; i < lines.length; i += 1) {
        if (activeRegex.test(lines[i])) {
          foundActiveIndex = i;
        } else if (commentedRegex.test(lines[i]) && foundCommentedIndex === -1) {
          foundCommentedIndex = i;
        }
      }

      if (foundActiveIndex !== -1) {
        const match = lines[foundActiveIndex].match(activeRegex);
        if (match && match[1].toLowerCase() === value.toLowerCase()) {
          changes.push(`${targetLine} already enabled in config.txt`);
        } else {
          lines[foundActiveIndex] = targetLine;
          changes.push(`Updated ${description} (${targetLine})`);
        }
      } else if (foundCommentedIndex !== -1) {
        lines[foundCommentedIndex] = targetLine;
        changes.push(`Enabled ${description} (${targetLine})`);
      } else {
        while (lines.length > 0 && lines[lines.length - 1] === '') {
          lines.pop();
        }
        lines.push('', '# SA818 Raspberry Pi GPIO UART', targetLine);
        changes.push(`Added ${description} (${targetLine})`);
      }
    };

    ensureSetting('enable_uart', '1', 'hardware UART');
    if (isPi5) {
      ensureSetting('dtparam=uart0', 'on', 'Raspberry Pi 5 GPIO UART0');
    }

    const next = `${lines.join('\n').replace(/\n*$/, '')}\n`;
    return { next, changes };
  };

  const patchRaspiCmdlineTxt = (
    raw: string
  ): { next: string; removedTokens: string[] } => {
    const singleLine = raw.replace(/\r?\n/g, ' ').trim();
    const tokens = singleLine ? singleLine.split(/\s+/) : [];
    const removedTokens: string[] = [];
    const keptTokens: string[] = [];
    for (const token of tokens) {
      if (/^console=(serial\d+|ttyAMA\d+|ttyS\d+)(,.*)?$/i.test(token)) {
        removedTokens.push(token);
      } else {
        keptTokens.push(token);
      }
    }
    return {
      next: `${keptTokens.join(' ')}\n`,
      removedTokens,
    };
  };

  app.post('/api/sa818/raspi-uart-setup', async (req, res) => {
    if (!requireAdminSession(req, res)) return;

    const shouldReboot = req.body?.reboot !== false;
    const piModel = detectRaspberryPiModel();
    const isRaspberryPi = Boolean(piModel && /raspberry\s*pi/i.test(piModel));
    const isPi5 = Boolean(piModel && /raspberry\s*pi\s*5/i.test(piModel));

    const configPath = fs.existsSync('/boot/firmware/config.txt')
      ? '/boot/firmware/config.txt'
      : fs.existsSync('/boot/config.txt')
      ? '/boot/config.txt'
      : null;
    const cmdlinePath = fs.existsSync('/boot/firmware/cmdline.txt')
      ? '/boot/firmware/cmdline.txt'
      : fs.existsSync('/boot/cmdline.txt')
      ? '/boot/cmdline.txt'
      : null;

    if (!isLiveRoot() || !configPath) {
      const previewChanges = [
        'Enable hardware UART: add/set enable_uart=1 in /boot/firmware/config.txt (and dtparam=uart0=on on Raspberry Pi 5)',
        'Disable Linux serial console: remove console=serial0/ttyAMA0/ttyS0 from /boot/firmware/cmdline.txt',
        'Disable serial login getty services: serial-getty@ttyAMA0, serial-getty@ttyS0, serial-getty@serial0',
        'Reboot the Raspberry Pi so /dev/serial0, /dev/ttyAMA0, or /dev/ttyS0 is dedicated to the SA818 module',
      ];
      res.json({
        ok: true,
        mode: isLiveRoot() ? 'non-raspi-host' : 'workbench',
        isRaspberryPi,
        piModel,
        rebootScheduled: false,
        configPath,
        cmdlinePath,
        changes: previewChanges,
        message: isLiveRoot()
          ? 'Raspberry Pi boot configuration (/boot/firmware/config.txt or /boot/config.txt) was not found on this host. No system files were modified and no reboot was triggered.'
          : 'Workbench preview: on a live Raspberry Pi host, this action updates config.txt & cmdline.txt, disables serial-getty, and reboots the Pi.',
      });
      return;
    }

    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const changes: string[] = [];

    try {
      // 1. Update Raspberry Pi boot config.txt
      const rawConfig = fs.readFileSync(configPath, 'utf8');
      const patchedConfig = patchRaspiConfigTxt(rawConfig, isPi5);
      if (patchedConfig.next !== rawConfig) {
        fs.writeFileSync(`${configPath}.sa818-bak-${stamp}`, rawConfig, 'utf8');
        fs.writeFileSync(configPath, patchedConfig.next, 'utf8');
      }
      changes.push(...patchedConfig.changes.map((c) => `${configPath}: ${c}`));

      // 2. Remove serial console bindings from cmdline.txt
      if (cmdlinePath) {
        const rawCmdline = fs.readFileSync(cmdlinePath, 'utf8');
        const patchedCmdline = patchRaspiCmdlineTxt(rawCmdline);
        if (patchedCmdline.removedTokens.length > 0 && patchedCmdline.next !== rawCmdline) {
          fs.writeFileSync(`${cmdlinePath}.sa818-bak-${stamp}`, rawCmdline, 'utf8');
          fs.writeFileSync(cmdlinePath, patchedCmdline.next, 'utf8');
          changes.push(
            `${cmdlinePath}: Removed serial console argument(s): ${patchedCmdline.removedTokens.join(', ')}`
          );
        } else {
          changes.push(`${cmdlinePath}: Serial console already disabled`);
        }
      }

      // 3. Disable serial-getty services so login shell does not claim the UART
      const disabledUnits: string[] = [];
      for (const unit of [
        'serial-getty@ttyAMA0.service',
        'serial-getty@ttyS0.service',
        'serial-getty@serial0.service',
      ]) {
        try {
          await execFileAsync('systemctl', ['disable', '--now', unit], { timeout: 10_000 });
          disabledUnits.push(unit);
        } catch {
          // Unit may not be installed or enabled; non-fatal
        }
      }
      if (disabledUnits.length > 0) {
        changes.push(`Disabled serial login service(s): ${disabledUnits.join(', ')}`);
      }

      appendLog(
        'asterisk.service',
        'INFO',
        `Configured Raspberry Pi GPIO UART for SA818 (${changes.join('; ')})${shouldReboot ? ' — reboot scheduled' : ''}`
      );

      if (shouldReboot) {
        setTimeout(() => {
          void execFileAsync('systemctl', ['reboot']).catch(() => {
            void execFileAsync('reboot', []).catch(() => {
              // Best-effort fallback
            });
          });
        }, 2500);
      }

      res.json({
        ok: true,
        mode: 'live-debian',
        isRaspberryPi,
        piModel,
        rebootScheduled: shouldReboot,
        configPath,
        cmdlinePath,
        changes,
        message: shouldReboot
          ? 'Raspberry Pi GPIO UART configured for SA818. System rebooting now — reconnect in 30–60 seconds and click Scan Serial Ports.'
          : 'Raspberry Pi GPIO UART configured for SA818. Please reboot the Raspberry Pi to apply changes.',
      });
    } catch (err) {
      appendLog(
        'asterisk.service',
        'ERROR',
        `Failed to configure Raspberry Pi UART for SA818: ${(err as Error).message}`
      );
      res.status(500).json({
        ok: false,
        error: `Failed to configure Raspberry Pi UART: ${(err as Error).message}`,
      });
    }
  });

  const stripSa818BaseConfig = (cfg: Sa818Config): Sa818Config => ({
    port: cfg.port,
    speed: cfg.speed,
    band: cfg.band,
    bandwidth: cfg.bandwidth,
    rxFrequency: cfg.rxFrequency,
    offset: cfg.offset,
    squelch: cfg.squelch,
    toneMode: cfg.toneMode,
    rxCtcss: cfg.rxCtcss,
    txCtcss: cfg.txCtcss,
    rxDcsCode: cfg.rxDcsCode,
    rxDcsPolarity: cfg.rxDcsPolarity,
    txDcsCode: cfg.txDcsCode,
    txDcsPolarity: cfg.txDcsPolarity,
    tail: cfg.tail,
    volume: cfg.volume,
    filterEmphasis: cfg.filterEmphasis,
    filterHighpass: cfg.filterHighpass,
    filterLowpass: cfg.filterLowpass,
  });

  const validateSa818RadioMeta = (
    input: Partial<Sa818RadioConfig>,
    fallback: { label: string; aslNodeNumber: string }
  ): { ok: true; label: string; aslNodeNumber: string } | { ok: false; error: string } => {
    const rawLabel = typeof input.label === 'string' ? input.label : fallback.label;
    const label = rawLabel.replace(/[^\x20-\x7E]/g, '').trim().slice(0, 48);
    if (!label) {
      return { ok: false, error: 'Radio label is required (1–48 characters).' };
    }
    const rawNode =
      typeof input.aslNodeNumber === 'string'
        ? input.aslNodeNumber.trim()
        : fallback.aslNodeNumber;
    if (rawNode && !/^\d{1,7}$/.test(rawNode)) {
      return {
        ok: false,
        error: 'Associated ASL Node must be numeric (1–7 digits) or left blank.',
      };
    }
    return { ok: true, label, aslNodeNumber: rawNode };
  };

  app.get('/api/sa818/radios', (_req, res) => {
    res.json({ radios: state.sa818Radios });
  });

  app.post('/api/sa818/radios', (req, res) => {
    const body = req.body as Partial<Sa818RadioConfig>;
    if (!body || typeof body !== 'object') {
      res.status(400).json({ error: 'Invalid SA818 radio payload.' });
      return;
    }
    const validated = validateSa818Config(body, DEFAULT_SA818_CONFIG);
    if (!validated.ok) {
      res.status(400).json({ error: validated.error });
      return;
    }
    const meta = validateSa818RadioMeta(body, {
      label: `SA818 Radio ${state.sa818Radios.length + 1}`,
      aslNodeNumber: '',
    });
    if (!meta.ok) {
      res.status(400).json({ error: meta.error });
      return;
    }

    const newRadio: Sa818RadioConfig = {
      ...validated.config,
      id: `sa818-${crypto.randomBytes(4).toString('hex')}`,
      label: meta.label,
      aslNodeNumber: meta.aslNodeNumber,
      firmwareVersion: null,
      lastProgrammedAt: null,
    };
    state.sa818Radios = [...state.sa818Radios, newRadio];
    if (state.sa818Radios.length === 1) {
      state.sa818 = stripSa818BaseConfig(newRadio);
    }
    persistState();
    appendLog(
      'asterisk.service',
      'INFO',
      `Added SA818 radio "${newRadio.label}" (${newRadio.port}, RX ${newRadio.rxFrequency} MHz${
        newRadio.aslNodeNumber ? `, ASL Node ${newRadio.aslNodeNumber}` : ''
      })`
    );
    res.status(201).json({ radio: newRadio, radios: state.sa818Radios });
  });

  app.put('/api/sa818/radios/:id', (req, res) => {
    const id = String(req.params.id ?? '').trim();
    const idx = state.sa818Radios.findIndex((r) => r.id === id);
    if (idx === -1) {
      res.status(404).json({ error: 'SA818 radio not found.' });
      return;
    }
    const body = req.body as Partial<Sa818RadioConfig>;
    if (!body || typeof body !== 'object') {
      res.status(400).json({ error: 'Invalid SA818 radio payload.' });
      return;
    }
    const existing = state.sa818Radios[idx];
    const validated = validateSa818Config(body, existing);
    if (!validated.ok) {
      res.status(400).json({ error: validated.error });
      return;
    }
    const meta = validateSa818RadioMeta(body, existing);
    if (!meta.ok) {
      res.status(400).json({ error: meta.error });
      return;
    }

    const updated: Sa818RadioConfig = {
      ...validated.config,
      id: existing.id,
      label: meta.label,
      aslNodeNumber: meta.aslNodeNumber,
      firmwareVersion: existing.firmwareVersion ?? null,
      lastProgrammedAt: existing.lastProgrammedAt ?? null,
    };
    state.sa818Radios = state.sa818Radios.map((r, i) => (i === idx ? updated : r));
    if (idx === 0) {
      state.sa818 = stripSa818BaseConfig(updated);
    }
    persistState();
    appendLog(
      'asterisk.service',
      'INFO',
      `Updated SA818 radio "${updated.label}" (${updated.port}, RX ${updated.rxFrequency} MHz${
        updated.aslNodeNumber ? `, ASL Node ${updated.aslNodeNumber}` : ''
      })`
    );
    res.json({ radio: updated, radios: state.sa818Radios });
  });

  app.delete('/api/sa818/radios/:id', (req, res) => {
    const id = String(req.params.id ?? '').trim();
    const existing = state.sa818Radios.find((r) => r.id === id);
    if (!existing) {
      res.status(404).json({ error: 'SA818 radio not found.' });
      return;
    }
    state.sa818Radios = state.sa818Radios.filter((r) => r.id !== id);
    state.sa818 = state.sa818Radios[0]
      ? stripSa818BaseConfig(state.sa818Radios[0])
      : { ...DEFAULT_SA818_CONFIG };
    persistState();
    appendLog(
      'asterisk.service',
      'INFO',
      `Deleted SA818 radio "${existing.label}" (${existing.port})`
    );
    res.json({ ok: true, radios: state.sa818Radios });
  });

  app.put('/api/sa818', (req, res) => {
    const body = req.body as Partial<Sa818Config>;
    if (!body || typeof body !== 'object') {
      res.status(400).json({ error: 'Invalid SA818 configuration payload.' });
      return;
    }
    const validated = validateSa818Config(body, state.sa818);
    if (!validated.ok) {
      res.status(400).json({ error: validated.error });
      return;
    }
    state.sa818 = validated.config;
    if (state.sa818Radios.length > 0) {
      state.sa818Radios[0] = {
        ...state.sa818Radios[0],
        ...validated.config,
      };
    } else {
      state.sa818Radios = [
        {
          ...validated.config,
          id: 'sa818-1',
          label: 'SHARI SA818 Radio 1',
          aslNodeNumber: '',
          firmwareVersion: null,
          lastProgrammedAt: null,
        },
      ];
    }
    persistState();
    appendLog(
      'asterisk.service',
      'INFO',
      `Saved SA818 profile (${state.sa818.port}, RX ${state.sa818.rxFrequency} MHz, offset ${state.sa818.offset} MHz)`
    );
    res.json(state.sa818);
  });

  app.post('/api/sa818/version', async (req, res) => {
    const radioId = typeof req.body?.radioId === 'string' ? req.body.radioId.trim() : '';
    const port = typeof req.body?.port === 'string' ? req.body.port.trim() : state.sa818.port;
    const speed = Number(req.body?.speed ?? state.sa818.speed);
    if (!SA818_DEVICE_REGEX.test(port)) {
      res.status(400).json({ error: 'Invalid serial port device path.' });
      return;
    }
    if (!SA818_ALLOWED_BAUDS.has(speed)) {
      res.status(400).json({ error: 'Invalid serial baud rate.' });
      return;
    }

    const sa818Bin = findSa818Binary();
    const args = ['--port', port, '--speed', String(speed), 'version'];
    const cmdDisplay = `sa818 ${args.join(' ')}`;

    if (!sa818Bin) {
      const result: Sa818CommandResult & { radios: Sa818RadioConfig[] } = {
        ok: false,
        executedAt: new Date().toISOString(),
        mode: hostEnv.mode,
        commands: [cmdDisplay],
        output: [`$ ${cmdDisplay}`],
        version: null,
        radios: state.sa818Radios,
        error:
          hostEnv.mode === 'live-debian'
            ? 'sa818 CLI binary not found. Install the sa818 / asl3 package on Debian 13.'
            : 'Workbench preview: sa818 hardware commands run on your live Debian 13 host.',
      };
      res.status(hostEnv.mode === 'live-debian' ? 500 : 200).json(result);
      return;
    }

    try {
      const { stdout, stderr } = await execFileAsync(sa818Bin, args, { timeout: 15_000 });
      const lines = [`$ ${cmdDisplay}`];
      const combined = `${stdout || ''}\n${stderr || ''}`.trim();
      if (combined) {
        lines.push(...combined.split(/\r?\n/).map((l) => l.trim()).filter(Boolean));
      }
      const versionLine =
        lines.find((l) => !l.startsWith('$ ') && /sa818|version|v\d/i.test(l)) ??
        lines.find((l) => !l.startsWith('$ ')) ??
        null;
      if (radioId && versionLine) {
        const idx = state.sa818Radios.findIndex((r) => r.id === radioId);
        if (idx !== -1) {
          state.sa818Radios[idx] = { ...state.sa818Radios[idx], firmwareVersion: versionLine };
          persistState();
        }
      }
      const result: Sa818CommandResult & { radios: Sa818RadioConfig[] } = {
        ok: true,
        executedAt: new Date().toISOString(),
        mode: hostEnv.mode,
        commands: [cmdDisplay],
        output: lines,
        version: versionLine,
        radios: state.sa818Radios,
      };
      res.json(result);
    } catch (err) {
      const errOut = `${(err as { stdout?: string })?.stdout ?? ''}\n${(err as { stderr?: string })?.stderr ?? ''}`.trim();
      const lines = [`$ ${cmdDisplay}`];
      if (errOut) {
        lines.push(...errOut.split(/\r?\n/).map((l) => l.trim()).filter(Boolean));
      }
      const consoleDevs = getKernelConsoleSerialDevices();
      const basePort = path.basename(port);
      let resolvedBase = basePort;
      try {
        resolvedBase = path.basename(fs.realpathSync(port));
      } catch {
        // Ignore
      }
      const hasConsoleConflict = consoleDevs.has(basePort) || consoleDevs.has(resolvedBase);
      if (hasConsoleConflict) {
        lines.push(
          `[HINT] Linux serial console is currently bound to ${port}. Disable the serial login shell via raspi-config (Interface Options -> Serial Port) while keeping hardware serial enabled, then reboot.`
        );
      }
      const result: Sa818CommandResult & { radios: Sa818RadioConfig[] } = {
        ok: false,
        executedAt: new Date().toISOString(),
        mode: hostEnv.mode,
        commands: [cmdDisplay],
        output: lines,
        version: null,
        radios: state.sa818Radios,
        error: hasConsoleConflict
          ? `${(err as Error).message} (Linux serial console is active on ${port})`
          : (err as Error).message,
      };
      res.status(500).json(result);
    }
  });

  app.post('/api/sa818/program', async (req, res) => {
    const body = req.body as Partial<Sa818RadioConfig> & { radioId?: string };
    if (!body || typeof body !== 'object') {
      res.status(400).json({ error: 'Invalid SA818 configuration payload.' });
      return;
    }
    const targetId =
      typeof body.id === 'string' && body.id.trim()
        ? body.id.trim()
        : typeof body.radioId === 'string' && body.radioId.trim()
        ? body.radioId.trim()
        : '';
    const matchedIdx = targetId ? state.sa818Radios.findIndex((r) => r.id === targetId) : -1;
    const fallbackConfig = matchedIdx !== -1 ? state.sa818Radios[matchedIdx] : state.sa818;

    const validated = validateSa818Config(body, fallbackConfig);
    if (!validated.ok) {
      res.status(400).json({ error: validated.error });
      return;
    }

    let updatedRadio: Sa818RadioConfig | undefined;
    if (matchedIdx !== -1) {
      const existing = state.sa818Radios[matchedIdx];
      const meta = validateSa818RadioMeta(body, existing);
      if (!meta.ok) {
        res.status(400).json({ error: meta.error });
        return;
      }
      updatedRadio = {
        ...validated.config,
        id: existing.id,
        label: meta.label,
        aslNodeNumber: meta.aslNodeNumber,
        firmwareVersion: existing.firmwareVersion ?? null,
        lastProgrammedAt: existing.lastProgrammedAt ?? null,
      };
      state.sa818Radios[matchedIdx] = updatedRadio;
      if (matchedIdx === 0) {
        state.sa818 = validated.config;
      }
    } else {
      state.sa818 = validated.config;
      if (state.sa818Radios.length > 0 && !targetId) {
        state.sa818Radios[0] = { ...state.sa818Radios[0], ...validated.config };
        updatedRadio = state.sa818Radios[0];
      }
    }
    persistState();

    const plan = buildSa818CliArgs(validated.config);
    const sa818Bin = findSa818Binary();

    if (!sa818Bin) {
      const result: Sa818CommandResult & {
        config: Sa818Config;
        radio?: Sa818RadioConfig;
        radios: Sa818RadioConfig[];
      } = {
        ok: false,
        executedAt: new Date().toISOString(),
        mode: hostEnv.mode,
        commands: plan.previewCommands,
        output: plan.previewCommands.map((c) => `$ ${c}`),
        error:
          hostEnv.mode === 'live-debian'
            ? 'sa818 CLI binary not found. Install sa818 (or asl3) on Debian 13, then click Program SA818 Radio again.'
            : 'Workbench preview: settings were saved. Run on your live Debian 13 host with an attached SA818/SHARI module to write to hardware.',
        config: validated.config,
        radio: updatedRadio,
        radios: state.sa818Radios,
      };
      res.status(hostEnv.mode === 'live-debian' ? 500 : 200).json(result);
      return;
    }

    const steps = [
      { label: 'radio', args: plan.radioArgs, display: plan.previewCommands[0] },
      { label: 'volume', args: plan.volumeArgs, display: plan.previewCommands[1] },
      { label: 'filters', args: plan.filtersArgs, display: plan.previewCommands[2] },
    ];
    const outputLines: string[] = [];

    for (const step of steps) {
      outputLines.push(`$ ${step.display}`);
      try {
        const { stdout, stderr } = await execFileAsync(sa818Bin, step.args, { timeout: 15_000 });
        const combined = `${stdout || ''}\n${stderr || ''}`.trim();
        if (combined) {
          outputLines.push(...combined.split(/\r?\n/).map((l) => l.trim()).filter(Boolean));
        } else {
          outputLines.push(`[OK] sa818 ${step.label} applied.`);
        }
      } catch (err) {
        const errOut = `${(err as { stdout?: string })?.stdout ?? ''}\n${(err as { stderr?: string })?.stderr ?? ''}`.trim();
        if (errOut) {
          outputLines.push(...errOut.split(/\r?\n/).map((l) => l.trim()).filter(Boolean));
        }
        appendLog(
          'asterisk.service',
          'ERROR',
          `SA818 ${step.label} programming failed on ${validated.config.port}: ${(err as Error).message}`
        );
        const result: Sa818CommandResult & {
          config: Sa818Config;
          radio?: Sa818RadioConfig;
          radios: Sa818RadioConfig[];
        } = {
          ok: false,
          executedAt: new Date().toISOString(),
          mode: hostEnv.mode,
          commands: plan.previewCommands,
          output: outputLines,
          error: `SA818 ${step.label} step failed: ${(err as Error).message}`,
          config: validated.config,
          radio: updatedRadio,
          radios: state.sa818Radios,
        };
        res.status(500).json(result);
        return;
      }
    }

    const programmedAt = new Date().toISOString();
    if (matchedIdx !== -1 && updatedRadio) {
      updatedRadio = { ...updatedRadio, lastProgrammedAt: programmedAt };
      state.sa818Radios[matchedIdx] = updatedRadio;
      persistState();
    }

    appendLog(
      'asterisk.service',
      'INFO',
      `Programmed SA818${updatedRadio ? ` "${updatedRadio.label}"` : ''} on ${validated.config.port}: RX ${validated.config.rxFrequency} MHz, offset ${validated.config.offset} MHz, vol ${validated.config.volume}`
    );
    const result: Sa818CommandResult & {
      config: Sa818Config;
      radio?: Sa818RadioConfig;
      radios: Sa818RadioConfig[];
    } = {
      ok: true,
      executedAt: programmedAt,
      mode: hostEnv.mode,
      commands: plan.previewCommands,
      output: outputLines,
      config: validated.config,
      radio: updatedRadio,
      radios: state.sa818Radios,
    };
    res.json(result);
  });

  app.put('/api/station', async (req, res) => {
    if (!requireAdminSession(req, res)) return;
    const body = req.body as Partial<StationIdentity>;
    if (!body || typeof body !== 'object') {
      res.status(400).json({ error: 'Invalid station payload' });
      return;
    }

    const prev = { ...state.station };
    const dvswitchRequired = isDvswitchInstalled();
    const nextCallsign =
      typeof body.callsign === 'string'
        ? body.callsign.trim().toUpperCase().replace(/[^A-Z0-9/-]/g, '').slice(0, 12)
        : state.station.callsign;
    const nextDmrId =
      typeof body.dmrId === 'string'
        ? body.dmrId.replace(/\D/g, '').slice(0, 9)
        : state.station.dmrId;
    const nextNxdnId =
      typeof body.nxdnId === 'string'
        ? body.nxdnId.replace(/\D/g, '').slice(0, 7)
        : state.station.nxdnId ?? '';
    const nextRepeaterSuffix =
      typeof body.repeaterSuffix === 'string'
        ? body.repeaterSuffix.replace(/\D/g, '').slice(0, 2)
        : state.station.repeaterSuffix;
    const nextYsfSuffix =
      typeof body.ysfSuffix === 'string'
        ? body.ysfSuffix.trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 3)
        : state.station.ysfSuffix ?? (dvswitchRequired ? 'RPT' : '');
    const nextBrandmeisterSsid =
      typeof body.brandmeisterSsid === 'string'
        ? body.brandmeisterSsid.replace(/\D/g, '').slice(0, 9)
        : state.station.brandmeisterSsid ?? '';

    if (!nextCallsign) {
      res.status(400).json({ error: 'Station Callsign is required.' });
      return;
    }
    if (dvswitchRequired) {
      const missing: string[] = [];
      if (!nextDmrId) missing.push('DMR / CCS7 ID');
      if (!nextNxdnId) missing.push('NXDN ID');
      if (!nextRepeaterSuffix) missing.push('Node Suffix');
      if (!nextYsfSuffix) missing.push('YSF Suffix');
      if (missing.length > 0) {
        res.status(400).json({
          error: `${missing.join(', ')} ${missing.length === 1 ? 'is' : 'are'} required when DVSwitch is installed.`,
        });
        return;
      }
    }

    const nextZipCode =
      typeof body.zipCode === 'string'
        ? body.zipCode.trim().slice(0, 16)
        : state.station.zipCode ?? '';
    const nextTimezoneMode: StationTimezoneMode =
      body.timezoneMode === 'host-system'
        ? 'host-system'
        : body.timezoneMode === 'auto-zip'
          ? 'auto-zip'
          : state.station.timezoneMode === 'host-system'
            ? 'host-system'
            : 'auto-zip';

    const requestedTimezone =
      typeof body.timezone === 'string' && body.timezone.trim()
        ? isValidIanaTimezone(body.timezone.trim())
          ? body.timezone.trim()
          : ''
        : undefined;

    let resolvedTimezone =
      requestedTimezone !== undefined
        ? requestedTimezone
        : typeof state.station.timezone === 'string' && isValidIanaTimezone(state.station.timezone)
          ? state.station.timezone.trim()
          : '';

    const nextLat =
      typeof body.latitude === 'number' && Number.isFinite(body.latitude)
        ? body.latitude
        : state.station.latitude;
    const nextLon =
      typeof body.longitude === 'number' && Number.isFinite(body.longitude)
        ? body.longitude
        : state.station.longitude;

    // Automatically detect IANA timezone from ZIP / Postal Code (or coordinates) when in auto-zip mode
    if (nextTimezoneMode === 'auto-zip') {
      const zipChanged = nextZipCode !== (prev.zipCode ?? '').trim();
      const coordsChanged =
        Math.abs(nextLat - prev.latitude) > 0.01 || Math.abs(nextLon - prev.longitude) > 0.01;
      const explicitNewTz =
        requestedTimezone !== undefined &&
        requestedTimezone !== '' &&
        requestedTimezone !== (prev.timezone ?? '').trim();

      if (!explicitNewTz && (zipChanged || !resolvedTimezone || coordsChanged)) {
        if (nextZipCode) {
          const detected = await resolveTimezoneFromPostalCode(nextZipCode, nextLat, nextLon);
          if (detected?.timezone) {
            resolvedTimezone = detected.timezone;
          }
        } else if (
          Number.isFinite(nextLat) &&
          Number.isFinite(nextLon) &&
          !(nextLat === 0 && nextLon === 0)
        ) {
          resolvedTimezone = await resolveTimezoneFromCoordinates(nextLat, nextLon);
        }
      }
    }

    const next: StationIdentity = {
      ...state.station,
      clubName:
        typeof body.clubName === 'string'
          ? body.clubName.replace(/[\r\n\t\0]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 48)
          : state.station.clubName ?? '',
      callsign: nextCallsign,
      dmrId: nextDmrId,
      nxdnId: nextNxdnId,
      repeaterSuffix: nextRepeaterSuffix,
      ysfSuffix: nextYsfSuffix,
      location: typeof body.location === 'string' ? body.location.trim().slice(0, 64) : state.station.location,
      gridSquare: typeof body.gridSquare === 'string' ? body.gridSquare.trim().slice(0, 10) : state.station.gridSquare,
      zipCode: nextZipCode,
      timezoneMode: nextTimezoneMode,
      timezone: resolvedTimezone,
      latitude: nextLat,
      longitude: nextLon,
      rxFrequency:
        typeof body.rxFrequency === 'number' && Number.isFinite(body.rxFrequency)
          ? body.rxFrequency
          : state.station.rxFrequency,
      txFrequency:
        typeof body.txFrequency === 'number' && Number.isFinite(body.txFrequency)
          ? body.txFrequency
          : state.station.txFrequency,
      brandmeisterPassword:
        typeof body.brandmeisterPassword === 'string'
          ? body.brandmeisterPassword.replace(/[\r\n\0]+/g, '').trim().slice(0, 64)
          : state.station.brandmeisterPassword ?? '',
      brandmeisterSsid: nextBrandmeisterSsid,
      configured: true,
    };

    state.station = next;

    // Cascade BrandMeister password to DMR bridges still using the placeholder or previous Station ID password
    const nextBmPwd = (next.brandmeisterPassword ?? '').trim();
    const prevBmPwd = (prev.brandmeisterPassword ?? '').trim();
    if (nextBmPwd !== prevBmPwd) {
      state.bridges = state.bridges.map((b) => {
        if (b.mode !== 'DMR') return b;
        const currPwd = (b.masterPassword ?? '').trim();
        if (!currPwd || currPwd === 'passw0rd' || (prevBmPwd && currPwd === prevBmPwd)) {
          return { ...b, masterPassword: nextBmPwd || 'passw0rd' };
        }
        return b;
      });
    }

    // Cascade Station ID defaults to any module fields that still hold previous defaults or placeholders
    if (next.callsign && next.callsign !== prev.callsign) {
      const oldIdRecs = new Set(['', '|iW1AW/R', '|iN0CALL/R', `|i${prev.callsign}/R`, `|i${prev.callsign}`]);
      const nextIdRec = `|i${next.callsign}/R`;
      if (Array.isArray(state.allstar.nodes)) {
        state.allstar.nodes = state.allstar.nodes.map((node) =>
          oldIdRecs.has((node.idRecording ?? '').trim())
            ? { ...node, idRecording: nextIdRec }
            : node
        );
      }
      if (oldIdRecs.has((state.allstar.idRecording ?? '').trim())) {
        state.allstar.idRecording = nextIdRec;
      }

      const oldEchoCalls = new Set(['', 'W1AW-L', 'N0CALL-L', `${prev.callsign}-L`, prev.callsign]);
      if (oldEchoCalls.has((state.allstar.echolink.callsign ?? '').trim().toUpperCase())) {
        state.allstar.echolink.callsign = `${next.callsign}-L`;
      }
      const oldSysops = new Set(['', 'Station Operator', `${prev.callsign} Sysop`, prev.callsign]);
      if (oldSysops.has((state.allstar.echolink.sysopName ?? '').trim())) {
        state.allstar.echolink.sysopName = `${next.callsign} Sysop`;
      }

      const oldArNames = new Set(['', 'DVSwitch', 'W1AW', prev.callsign]);
      if (oldArNames.has((state.analogReflector.nodeName ?? '').trim())) {
        state.analogReflector.nodeName = next.callsign;
      }
    }

    if (next.location && next.location !== prev.location) {
      const oldQths = new Set(['', 'Newington, CT', prev.location]);
      if (oldQths.has((state.allstar.echolink.qth ?? '').trim())) {
        state.allstar.echolink.qth = next.location;
      }
    }

    if (next.dmrId && next.dmrId !== prev.dmrId) {
      const oldArIds = new Set(['', '1234567', '3100001', prev.dmrId]);
      if (oldArIds.has((state.analogReflector.dmrID ?? '').trim())) {
        state.analogReflector.dmrID = next.dmrId;
      }
    }

    let hostTzSyncHeader: string | null = null;
    if (next.timezoneMode === 'auto-zip' && next.timezone) {
      const currentHostTz = detectHostSystemTimezone();
      if (next.timezone !== currentHostTz) {
        const tzSync = await applyHostSystemTimezone(next.timezone, {
          isLiveDebian: hostEnv.mode === 'live-debian',
          isDemoMode: IS_DEMO_MODE,
        });
        if (tzSync.applied) {
          appendLog('mmdvm_bridge.service', 'INFO', tzSync.message);
          hostTzSyncHeader = `Host OS timezone set to ${next.timezone}`;
        } else if (!tzSync.skipped) {
          appendLog('mmdvm_bridge.service', 'WARN', tzSync.message);
          hostTzSyncHeader = `Saved timezone ${next.timezone} (host timedatectl failed — check logs)`;
        }
      }
    }

    appendLog(
      'mmdvm_bridge.service',
      'INFO',
      `Updated station identity: ${state.station.callsign}${state.station.dmrId ? ` (DMR ${state.station.dmrId}${state.station.repeaterSuffix}${state.station.nxdnId ? `, NXDN ${state.station.nxdnId}` : ''}${state.station.ysfSuffix ? `, YSF -${state.station.ysfSuffix}` : ''}${state.station.brandmeisterSsid ? `, Web pyUC BM SSID ${state.station.brandmeisterSsid}` : ''}${nextBmPwd ? ', BrandMeister password set' : ''})` : ''}`
    );
    persistState();
    if (hostTzSyncHeader) {
      res.setHeader('X-DVSwitch-Timezone-Sync', hostTzSyncHeader.replace(/[\r\n]+/g, ' '));
    }
    res.json(state.station);
  });

  app.post('/api/bridges', async (req, res) => {
    const input = req.body as Partial<BridgeConfig> & {
      aslNodeSetup?: {
        nodeNumber?: string;
        useTemporaryNode?: boolean;
        connectToAslNode?: string;
        connectMode?: 'permanent' | 'transceive' | 'monitor';
        startupMacro?: string;
        iaxPort?: number;
        linkToLink?: boolean;
      };
    };
    const id = `bridge-${Date.now()}`;
    const targetMode =
      input.aslTargetMode === 'local' || input.aslTargetMode === 'remote'
        ? input.aslTargetMode
        : input.usrpHost && input.usrpHost !== '127.0.0.1' && input.usrpHost !== 'localhost'
        ? 'remote'
        : 'local';
    const usrpHost = targetMode === 'local' ? '127.0.0.1' : input.usrpHost || '192.168.1.50';

    const existingNodes = getAllStarNodes(state.allstar);
    let createdPrivateAslNode: AllStarNodeConfig | null = null;
    let syncedExistingAslNode = false;
    let iaxPortUpdated = false;
    let resolvedAslNodeNumber = (input.aslNodeNumber ?? '').replace(/\D/g, '').slice(0, 7);
    let resolvedUsrpTxPort = Number(input.usrpTxPort ?? 32001);
    let resolvedUsrpRxPort = Number(input.usrpRxPort ?? 34001);
    if (targetMode === 'local' && resolvedUsrpTxPort === resolvedUsrpRxPort) {
      resolvedUsrpRxPort = resolvedUsrpTxPort + 2000 <= 65535 ? resolvedUsrpTxPort + 2000 : resolvedUsrpTxPort + 1;
    }

    // Optional target ASL node to connect to on startup + live after Asterisk reloads
    const connectToAslNode = (input.aslNodeSetup?.connectToAslNode ?? '')
      .replace(/\D/g, '')
      .slice(0, 7);
    const connectMode: 'permanent' | 'transceive' | 'monitor' =
      input.aslNodeSetup?.connectMode === 'transceive' ||
      input.aslNodeSetup?.connectMode === 'monitor'
        ? input.aslNodeSetup.connectMode
        : 'permanent';
    const connectDtmfPrefix =
      connectMode === 'monitor' ? '*2' : connectMode === 'transceive' ? '*3' : '*813';
    const connectIlinkCode: 13 | 3 | 2 =
      connectMode === 'monitor' ? 2 : connectMode === 'transceive' ? 3 : 13;
    const rawStartupMacro =
      typeof input.aslNodeSetup?.startupMacro === 'string'
        ? input.aslNodeSetup.startupMacro.replace(/[\r\n\x00-\x1f\x7f;[\]]/g, '').trim().slice(0, 64)
        : '';
    const explicitLinkToLink = input.linkToLink ?? input.aslNodeSetup?.linkToLink;
    const enableLinkToLink =
      explicitLinkToLink !== undefined ? Boolean(explicitLinkToLink) : targetMode === 'local';

    // If connecting this local bridge to an existing local ASL hub node, ensure the hub can bridge key-up & audio bidirectionally
    if (targetMode === 'local' && connectToAslNode) {
      const targetHubNode = existingNodes.find(
        (n) => n.nodeNumber.replace(/\D/g, '').trim() === connectToAslNode
      );
      if (targetHubNode) {
        if (targetHubNode.rxChannel === 'dahdi-pseudo' && targetHubNode.duplex === 0 && !targetHubNode.linkToLink) {
          targetHubNode.duplex = 2;
          syncedExistingAslNode = true;
        } else if (targetHubNode.rxChannel === 'usrp' && !targetHubNode.linkToLink) {
          targetHubNode.linkToLink = true;
          syncedExistingAslNode = true;
        }
      }
    }

    // Optional IAX2 port configuration during Analog_Bridge creation
    if (input.aslNodeSetup?.iaxPort !== undefined) {
      const requestedIax = Number(input.aslNodeSetup.iaxPort);
      if (Number.isInteger(requestedIax) && requestedIax >= 1024 && requestedIax <= 65535) {
        if (requestedIax !== state.allstar.iaxPort) {
          state.allstar.iaxPort = requestedIax;
          state.installer.aslIaxPort = requestedIax;
          iaxPortUpdated = true;
        }
      }
    }

    const isAnalogReflectorBridge = input.endpointType === 'Analog_Reflector';
    const cleanInputName =
      typeof input.name === 'string'
        ? input.name.replace(/[\r\n\x00-\x1f\x7f]/g, '').trim().slice(0, 64)
        : '';

    if (targetMode === 'local' && !isAnalogReflectorBridge) {
      const setupNodeRaw = (input.aslNodeSetup?.nodeNumber ?? '').replace(/\D/g, '').slice(0, 7);
      const useTempNode = Boolean(input.aslNodeSetup?.useTemporaryNode);
      const bridgeUsedNodeNumbers = new Set<string>();
      for (const b of state.bridges) {
        const clean = (b.aslNodeNumber ?? '').replace(/\D/g, '').trim();
        if (clean) bridgeUsedNodeNumbers.add(clean);
      }
      const qxManagedNode = existingNodes.find((n) => isQx18bManagedNode(n));
      const qxNodeNum = qxManagedNode?.nodeNumber.replace(/\D/g, '').trim() || '';
      if (qxNodeNum) {
        bridgeUsedNodeNumbers.add(qxNodeNum);
      }
      const remoteNodeNumbers = new Set<string>();
      for (const r of state.allstar.remoteNodes ?? []) {
        const clean = r.nodeNumber.replace(/\D/g, '').trim();
        if (clean) remoteNodeNumbers.add(clean);
      }

      const resolveStartupMacroForNode = (localNodeNum: string): string => {
        if (connectToAslNode && connectToAslNode !== localNodeNum) {
          return `${connectDtmfPrefix}${connectToAslNode}`;
        }
        return rawStartupMacro;
      };

      const requestedLocalNode =
        setupNodeRaw ||
        (useTempNode
          ? existingNodes.find((n) => {
              const clean = n.nodeNumber.replace(/\D/g, '').trim();
              const val = Number(clean);
              return (
                clean !== '' &&
                Number.isInteger(val) &&
                val >= 1001 &&
                val <= 1999 &&
                !bridgeUsedNodeNumbers.has(clean)
              );
            })?.nodeNumber.replace(/\D/g, '').trim() ||
            suggestNextPrivateAslNode(state.allstar, state.bridges, 1001, 1999)
          : '');

      if (requestedLocalNode) {
        const numVal = Number(requestedLocalNode);
        if (!Number.isInteger(numVal) || numVal < 1001 || numVal > 1999) {
          res.status(400).json({
            error: `Temporary/private USRP ASL node number must be between 1001 and 1999 (including 1999).`,
          });
          return;
        }
        if (bridgeUsedNodeNumbers.has(requestedLocalNode) || remoteNodeNumbers.has(requestedLocalNode)) {
          const suggested = suggestNextPrivateAslNode(state.allstar, state.bridges, 1001, 1999);
          const isQxConflict = qxNodeNum !== '' && requestedLocalNode === qxNodeNum;
          res.status(400).json({
            error: isQxConflict
              ? `ASL node ${requestedLocalNode} is reserved for the QX-18B USB Speaker-Mic. Use node ${suggested} for this Analog_Bridge and select ${requestedLocalNode} under "Connect to Target ASL Node" instead.`
              : `ASL node ${requestedLocalNode} is already assigned to another bridge or remote node. Try available node ${suggested}.`,
          });
          return;
        }

        const existingLocalMatch = existingNodes.find(
          (n) => n.nodeNumber.replace(/\D/g, '').trim() === requestedLocalNode
        );
        resolvedAslNodeNumber = requestedLocalNode;
        const cleanStartupMacro = resolveStartupMacroForNode(requestedLocalNode);

        if (existingLocalMatch) {
          // Reuse existing unassigned temporary/private ASL node (e.g. default node 1999)
          existingLocalMatch.rxChannel = 'usrp';
          existingLocalMatch.usrpTxPort = resolvedUsrpRxPort;
          existingLocalMatch.usrpRxPort = resolvedUsrpTxPort;
          existingLocalMatch.enableHttpRegistration = false;
          existingLocalMatch.statpostEnabled = false;
          existingLocalMatch.linkToLink = enableLinkToLink;
          if (cleanStartupMacro) {
            existingLocalMatch.startupMacro = cleanStartupMacro;
          }
          if (cleanInputName && (!existingLocalMatch.label || existingLocalMatch.label === 'Primary Node' || existingLocalMatch.label === 'New ASL Node')) {
            existingLocalMatch.label = `${cleanInputName.slice(0, 36)} (USRP)`;
          }
          syncedExistingAslNode = true;
        } else {
          // Create a new dedicated private/temporary USRP ASL node (1001-1999)
          const cleanLabel = cleanInputName
            ? `${cleanInputName.slice(0, 36)} (USRP)`
            : `Analog_Bridge Node ${requestedLocalNode}`;

          createdPrivateAslNode = {
            id: `asl-node-${requestedLocalNode}-${Date.now().toString(36)}`,
            label: cleanLabel,
            nodeNumber: requestedLocalNode,
            nodePassword: '',
            registrationServer: 'register.allstarlink.org',
            enableHttpRegistration: false,
            rxChannel: 'usrp',
            usrpTxPort: resolvedUsrpRxPort,
            usrpRxPort: resolvedUsrpTxPort,
            duplex: 0,
            linkToLink: enableLinkToLink,
            idRecording: `|i${(state.station.callsign || 'N0CALL').toUpperCase()}`,
            idTimeSec: 540,
            politeIdMs: 30000,
            hangTimeMs: 100,
            txTimeoutSec: 180,
            statpostEnabled: false,
            statpostUrl: 'http://stats.allstarlink.org/uhandler',
            startupMacro: cleanStartupMacro,
            managedByBridgeId: id,
          };
        }
      } else {
        const configuredLocalNodes = existingNodes.filter((n) => {
          const clean = n.nodeNumber.replace(/\D/g, '').trim();
          return clean !== '' && Number(clean) > 0;
        });
        const freeLocalNodes = configuredLocalNodes.filter(
          (n) => !bridgeUsedNodeNumbers.has(n.nodeNumber.replace(/\D/g, '').trim())
        );

        if (freeLocalNodes.length > 0) {
          const requestedFree = resolvedAslNodeNumber
            ? freeLocalNodes.find(
                (n) => n.nodeNumber.replace(/\D/g, '').trim() === resolvedAslNodeNumber
              )
            : undefined;
          const chosenNode =
            requestedFree ??
            freeLocalNodes.find((n) => n.rxChannel === 'usrp') ??
            freeLocalNodes[0];
          resolvedAslNodeNumber = chosenNode.nodeNumber.replace(/\D/g, '').trim();
          const cleanStartupMacro = resolveStartupMacroForNode(resolvedAslNodeNumber);
          if (cleanStartupMacro && chosenNode.startupMacro !== cleanStartupMacro) {
            chosenNode.startupMacro = cleanStartupMacro;
            syncedExistingAslNode = true;
          }
          if (Boolean(chosenNode.linkToLink) !== enableLinkToLink) {
            chosenNode.linkToLink = enableLinkToLink;
            syncedExistingAslNode = true;
          }
          if (chosenNode.rxChannel === 'usrp') {
            if (input.usrpTxPort !== undefined || input.usrpRxPort !== undefined) {
              if (
                chosenNode.usrpTxPort !== resolvedUsrpRxPort ||
                chosenNode.usrpRxPort !== resolvedUsrpTxPort
              ) {
                chosenNode.usrpTxPort = resolvedUsrpRxPort;
                chosenNode.usrpRxPort = resolvedUsrpTxPort;
                syncedExistingAslNode = true;
              }
            } else {
              const nodeUsrpRx = chosenNode.usrpRxPort;
              const nodeUsrpTx = chosenNode.usrpTxPort;
              if (
                typeof nodeUsrpRx === 'number' &&
                typeof nodeUsrpTx === 'number' &&
                nodeUsrpRx > 0 &&
                nodeUsrpTx > 0 &&
                nodeUsrpRx !== nodeUsrpTx
              ) {
                resolvedUsrpTxPort = nodeUsrpRx;
                resolvedUsrpRxPort = nodeUsrpTx;
              }
            }
          }
        } else {
          // Auto-provision an available private USRP node in 1001-1999
          const suggested = suggestNextPrivateAslNode(state.allstar, state.bridges, 1001, 1999);
          resolvedAslNodeNumber = suggested;
          const cleanStartupMacro = resolveStartupMacroForNode(suggested);
          createdPrivateAslNode = {
            id: `asl-node-${suggested}-${Date.now().toString(36)}`,
            label: `${cleanInputName ? cleanInputName.slice(0, 36) : 'Analog_Bridge'} (USRP)`,
            nodeNumber: suggested,
            nodePassword: '',
            registrationServer: 'register.allstarlink.org',
            enableHttpRegistration: false,
            rxChannel: 'usrp',
            usrpTxPort: resolvedUsrpRxPort,
            usrpRxPort: resolvedUsrpTxPort,
            duplex: 0,
            linkToLink: enableLinkToLink,
            idRecording: `|i${(state.station.callsign || 'N0CALL').toUpperCase()}`,
            idTimeSec: 540,
            politeIdMs: 30000,
            hangTimeMs: 100,
            txTimeoutSec: 180,
            statpostEnabled: false,
            statpostUrl: 'http://stats.allstarlink.org/uhandler',
            startupMacro: cleanStartupMacro,
            managedByBridgeId: id,
          };
        }
      }
    } else if (!isAnalogReflectorBridge && !resolvedAslNodeNumber) {
      resolvedAslNodeNumber = '1999';
    }

    const mode = input.mode ?? 'DMR';
    const defaultMasterPassword =
      mode === 'DMR' || mode === 'STFU'
        ? (typeof input.masterPassword === 'string' && input.masterPassword.trim()
            ? input.masterPassword.trim()
            : state.station.brandmeisterPassword?.trim() || 'passw0rd')
        : input.masterPassword ?? '';

    const resolvedVocoderEngine = input.vocoderEngine ?? 'md380-emu';
    const needsMd380Emu = mode !== 'P25' && resolvedVocoderEngine === 'md380-emu';
    const requestedVocoderPort = Number(input.vocoderPort);
    const usedMd380Ports = new Set(
      state.bridges
        .filter((b) => bridgeUsesMd380Emu(b))
        .map((b) => b.vocoderPort)
    );
    const resolvedVocoderPort =
      needsMd380Emu
        ? Number.isInteger(requestedVocoderPort) &&
          requestedVocoderPort >= 1024 &&
          requestedVocoderPort <= 65535 &&
          !usedMd380Ports.has(requestedVocoderPort)
          ? requestedVocoderPort
          : findNextFreeVocoderPort(state.bridges)
        : Number.isInteger(requestedVocoderPort) &&
          requestedVocoderPort >= 1 &&
          requestedVocoderPort <= 65535
        ? requestedVocoderPort
        : 2460;

    const rawRequestedSlug =
      typeof input.instanceSlug === 'string' && input.instanceSlug.trim()
        ? input.instanceSlug
            .trim()
            .toLowerCase()
            .replace(/[^a-z0-9_-]+/g, '_')
            .replace(/^_+|_+$/g, '')
            .slice(0, 32)
        : `${mode.toLowerCase()}_${resolvedAslNodeNumber || 'node'}`
            .toLowerCase()
            .replace(/[^a-z0-9_-]+/g, '_')
            .slice(0, 32);
    const existingSlugs = new Set(state.bridges.map((b) => getBridgeInstanceSlug(b)));
    let uniqueSlug = rawRequestedSlug || mode.toLowerCase();
    let slugSuffix = 2;
    while (existingSlugs.has(uniqueSlug)) {
      uniqueSlug = `${(rawRequestedSlug || mode.toLowerCase()).slice(0, 28)}_${slugSuffix}`;
      slugSuffix += 1;
    }

    const usedBridgeFreqs = new Set<number>(
      state.bridges
        .map((b) => (isValidBridgeFrequencyHz(b.rxFrequency) ? Math.round(b.rxFrequency) : 0))
        .filter((f) => f > 0)
    );
    const pyucFreqs = resolveWebPyucFrequencies(state.webPyuc, state.bridges, state.station);
    usedBridgeFreqs.add(pyucFreqs.rxFrequency);
    usedBridgeFreqs.add(pyucFreqs.txFrequency);
    const assignedFreq =
      isValidBridgeFrequencyHz(input.rxFrequency) && !usedBridgeFreqs.has(Math.round(input.rxFrequency))
        ? Math.round(input.rxFrequency)
        : pickRandomBridgeFrequencyHz(usedBridgeFreqs);
    const assignedTxFreq = isValidBridgeFrequencyHz(input.txFrequency)
      ? Math.round(input.txFrequency)
      : assignedFreq;

    const newBridge: BridgeConfig = {
      id,
      instanceSlug: uniqueSlug,
      name: cleanInputName || `${mode} Bridge ${resolvedAslNodeNumber || uniqueSlug}`,
      enabled: input.enabled ?? true,
      mode,
      endpointType: input.endpointType ?? 'AllStar USRP',
      aslTargetMode: targetMode,
      masterAddress:
        input.masterAddress ??
        (mode === 'STFU'
          ? '3102.repeater.net'
          : mode === 'DMR'
          ? '3102.master.brandmeister.network'
          : '127.0.0.1'),
      masterPort: Number(input.masterPort ?? (mode === 'STFU' ? 54006 : 62031)),
      masterPassword: defaultMasterPassword,
      talkgroup: String(input.talkgroup ?? (mode === 'STFU' ? '91' : '3100')),
      talkgroupLabel: input.talkgroupLabel ?? (mode === 'STFU' ? 'Worldwide' : 'Talkgroup 3100'),
      ysfCallsign:
        typeof input.ysfCallsign === 'string'
          ? input.ysfCallsign.trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10) || undefined
          : undefined,
      ysfCallsignSuffix:
        typeof input.ysfCallsignSuffix === 'string'
          ? input.ysfCallsignSuffix.trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 3) || undefined
          : undefined,
      callsignOverride:
        typeof input.callsignOverride === 'string'
          ? input.callsignOverride.trim().toUpperCase().slice(0, 12) || undefined
          : undefined,
      dmrIdOverride:
        typeof input.dmrIdOverride === 'string'
          ? input.dmrIdOverride.replace(/\D/g, '').slice(0, 9) || undefined
          : undefined,
      repeaterSuffixOverride:
        typeof input.repeaterSuffixOverride === 'string'
          ? input.repeaterSuffixOverride.replace(/\D/g, '').slice(0, 2) || undefined
          : undefined,
      gridSquareOverride:
        typeof input.gridSquareOverride === 'string'
          ? input.gridSquareOverride.trim().slice(0, 10) || undefined
          : undefined,
      locationOverride:
        typeof input.locationOverride === 'string'
          ? input.locationOverride.trim().slice(0, 64) || undefined
          : undefined,
      rxFrequency: assignedFreq,
      txFrequency: assignedTxFreq,
      stfuTalkerAlias:
        typeof input.stfuTalkerAlias === 'string'
          ? input.stfuTalkerAlias.replace(/[\r\n]/g, '').trim().slice(0, 27) || undefined
          : undefined,
      p25VoiceEnabled: mode === 'P25' ? input.p25VoiceEnabled !== false : undefined,
      timeslot: mode === 'DMR' || mode === 'STFU' ? 2 : input.timeslot === 1 ? 1 : 2,
      colorCode: mode === 'DMR' || mode === 'STFU' ? 1 : Number(input.colorCode ?? 1),
      tlvRxPort: Number(input.tlvRxPort ?? 36100),
      tlvTxPort: Number(input.tlvTxPort ?? 36103),
      usrpRxPort: resolvedUsrpRxPort,
      usrpTxPort: resolvedUsrpTxPort,
      usrpHost,
      aslNodeNumber: resolvedAslNodeNumber,
      linkToLink: enableLinkToLink,
      dvswitchPublicIp: input.dvswitchPublicIp ?? '',
      usrpAudioMode: input.usrpAudioMode ?? 'AUDIO_USE_GAIN',
      tlvAudioMode: input.tlvAudioMode ?? 'AUDIO_USE_GAIN',
      usrpAgc: input.usrpAgc ?? '-20,10,100',
      logLevel: Number(input.logLevel ?? 2),
      exportMetadata: input.exportMetadata ?? true,
      vocoderEngine: resolvedVocoderEngine,
      vocoderPort: resolvedVocoderPort,
      vocoderDevice: input.vocoderDevice ?? '/dev/ttyUSB0',
      vocoderBaud: Number(input.vocoderBaud ?? 460800),
      ambeMode: input.ambeMode ?? (mode === 'YSF' ? 'YSFN' : mode),
      txAudioGain: Number(input.txAudioGain ?? 0),
      rxAudioGain: Number(input.rxAudioGain ?? 0),
      agcEnabled: input.agcEnabled ?? ((input.usrpAudioMode ?? 'AUDIO_USE_GAIN') === 'AUDIO_USE_AGC'),
      jitterBufferMs: Number(input.jitterBufferMs ?? 360),
      minTxTimeMs: Number(input.minTxTimeMs ?? 2500),
    };

    if (createdPrivateAslNode) {
      const nextNodes = [...existingNodes, createdPrivateAslNode];
      state.allstar = {
        ...state.allstar,
        nodes: nextNodes,
      };
      appendLog(
        'asterisk.service',
        'INFO',
        `Auto-created private USRP ASL node ${createdPrivateAslNode.nodeNumber} for Analog_Bridge-${uniqueSlug} (registration & statpost disabled${createdPrivateAslNode.startupMacro ? `, startup_macro=${createdPrivateAslNode.startupMacro}` : ''})`
      );
    } else if (syncedExistingAslNode) {
      state.allstar = {
        ...state.allstar,
        nodes: existingNodes,
      };
    }

    state.bridges.push(newBridge);
    syncAnalogBridgeServices();

    const provision = provisionBridgeInstanceFiles(newBridge, {
      writePrimaryAnalogIni: state.bridges.length === 1,
      writeSharedConfigs: true,
    });

    const shouldDeployAslOnCreate =
      Boolean(createdPrivateAslNode || syncedExistingAslNode || iaxPortUpdated) ||
      isLocalAslBridge(newBridge);
    if (shouldDeployAslOnCreate) {
      try {
        await deployAllStarConfigurations(false);
        if (provision.isLive && iaxPortUpdated) {
          await execFileAsync('asterisk', ['-rx', 'iax2 reload']).catch(() => undefined);
        }
      } catch (err) {
        provision.warnings.push(`ASL3 deployment warning: ${(err as Error).message}`);
      }
    }

    for (const warn of provision.warnings) {
      appendLog(getMmdvmBridgeUnitName(newBridge), 'WARN', warn);
    }

    let startedUnits: string[] = [];
    if (newBridge.enabled) {
      const startTs = Date.now();
      startedUnits = await startBridgeInstanceServices(newBridge);
      if (provision.isLive && isLocalAslBridge(newBridge)) {
        await reloadAsteriskForLocalAsl({
          nodeNumber: newBridge.aslNodeNumber,
          forceRestart: Boolean(createdPrivateAslNode || syncedExistingAslNode || iaxPortUpdated),
        });
        if (connectToAslNode && newBridge.aslNodeNumber && connectToAslNode !== newBridge.aslNodeNumber) {
          const linkRes = await linkAslNodesWithRetry(
            newBridge.aslNodeNumber,
            connectToAslNode,
            3,
            connectIlinkCode
          );
          if (!linkRes.linked && linkRes.error) {
            provision.warnings.push(
              `ASL node ${newBridge.aslNodeNumber} → ${connectToAslNode} link queued via startup_macro (${linkRes.error})`
            );
          }
        }
      }
      if (provision.isLive) {
        scheduleBridgeAutoTune(newBridge, startTs);
      }
    }

    if (isAnalogReflectorBridge && state.analogReflector) {
      // Cross Analog_Reflector USRP ports with this dedicated Analog_Bridge so audio passes immediately
      const modeName = newBridge.mode === 'DSTAR' ? 'D-Star' : newBridge.mode;
      const existingAb = state.analogReflector.abBridges ?? [];
      const crossedEntry = {
        id: `ar-ab-${newBridge.id}`,
        name: modeName,
        address: '127.0.0.1',
        rxPort: String(newBridge.usrpTxPort),
        txPort: String(newBridge.usrpRxPort),
        rights: 1,
      };
      const matchIdx = existingAb.findIndex(
        (ab) => ab.name.replace(/[^a-zA-Z0-9]/g, '').toUpperCase() === newBridge.mode
      );
      const nextAb =
        matchIdx >= 0
          ? existingAb.map((ab, idx) => (idx === matchIdx ? crossedEntry : ab))
          : [...existingAb, crossedEntry];
      state.analogReflector = {
        ...state.analogReflector,
        usrpTxPort: String(newBridge.usrpRxPort),
        usrpRxPort: String(newBridge.usrpTxPort),
        abBridges: nextAb,
      };
      if (provision.isLive && fs.existsSync('/opt/Analog_Reflector')) {
        try {
          await deployAnalogReflectorConfiguration(Boolean(state.analogReflector.enableAtBoot));
        } catch (err) {
          provision.warnings.push(`Analog_Reflector sync warning: ${(err as Error).message}`);
        }
      }
    }

    syncAnalogBridgeServices();
    refreshUsrpScopeTapIfActive();

    appendLog(
      getAnalogBridgeUnitName(newBridge),
      provision.warnings.length > 0 ? 'WARN' : 'INFO',
      `Added bridge "${newBridge.name}" in ${getBridgeInstanceDir(uniqueSlug)}/ — wrote ${provision.writtenFiles.length} file(s)${
        createdPrivateAslNode
          ? ` + private ASL node ${createdPrivateAslNode.nodeNumber}`
          : syncedExistingAslNode
          ? ` + paired ASL node ${newBridge.aslNodeNumber}`
          : isAnalogReflectorBridge
          ? ` + crossed Analog_Reflector USRP TX ${newBridge.usrpRxPort}/RX ${newBridge.usrpTxPort}`
          : ''
      }${connectToAslNode ? ` → target ASL ${connectToAslNode} (${connectDtmfPrefix}${connectToAslNode})` : ''}${
        startedUnits.length > 0 ? ` · started ${startedUnits.join(', ')}` : ''
      }`
    );
    persistState();
    res.setHeader('X-DVSwitch-Written-Files', String(provision.writtenFiles.length));
    if (provision.warnings.length > 0) {
      res.setHeader('X-DVSwitch-Warnings', provision.warnings.join(' | ').slice(0, 512));
    }
    res.status(201).json(newBridge);
  });

  // Create & Link a Multi-Mode Cross-Mode Digital Bridge (2 to 6 digital modes bridged together)
  app.post('/api/bridges/cross-mode', async (req, res) => {
    if (!requireAdminSession(req, res)) return;
    const ALLOWED_MODES: DigitalMode[] = ['DMR', 'STFU', 'YSF', 'P25', 'NXDN', 'DSTAR'];
    const body = req.body as {
      groupName?: string;
      linkType?: 'asl-hub' | 'direct-usrp';
      linkAslNode?: string;
      linkPublicAslNode?: string;
      outboundPublicAslNode?: string;
      linkToLink?: boolean;
      legs?: Array<{
        mode?: string;
        talkgroup?: string;
        talkgroupLabel?: string;
        masterAddress?: string;
        masterPort?: number;
        masterPassword?: string;
        p25VoiceEnabled?: boolean;
      }>;
    };

    const rawLegs = Array.isArray(body?.legs) ? body.legs : [];
    const seenModes = new Set<DigitalMode>();
    const validLegs = rawLegs.filter((leg) => {
      const m = String(leg?.mode ?? '').trim().toUpperCase() as DigitalMode;
      if (!ALLOWED_MODES.includes(m) || seenModes.has(m)) return false;
      seenModes.add(m);
      return true;
    });

    const targetAslNode = String(body?.linkAslNode ?? body?.linkPublicAslNode ?? '')
      .replace(/\D/g, '')
      .slice(0, 7);

    if (validLegs.length === 0 || (validLegs.length < 2 && !targetAslNode)) {
      res.status(400).json({
        error: targetAslNode
          ? 'Select at least 1 digital mode to bridge with AllStarLink.'
          : 'Select at least 2 distinct digital modes (or 1 digital mode + an AllStarLink node) to bridge together.',
      });
      return;
    }
    const linkType: 'asl-hub' | 'direct-usrp' =
      !targetAslNode && body?.linkType === 'direct-usrp' && validLegs.length === 2
        ? 'direct-usrp'
        : 'asl-hub';
    const crossLinkToLink =
      linkType === 'asl-hub'
        ? typeof body?.linkToLink === 'boolean'
          ? body.linkToLink
          : true
        : false;
    const localAslNodeList = getAllStarNodes(state.allstar)
      .map((n) => n.nodeNumber.replace(/\D/g, '').trim())
      .filter(Boolean);
    const existingLocalAslNumbers = new Set(localAslNodeList);
    const localPublicAslNodes = localAslNodeList.filter((num) => Number(num) >= 2000);
    const targetIsLocalAslNode = Boolean(targetAslNode && existingLocalAslNumbers.has(targetAslNode));
    const requestedOutboundPublic = String(body?.outboundPublicAslNode ?? '')
      .replace(/\D/g, '')
      .slice(0, 7);
    const outboundPublicGatewayNode =
      !targetIsLocalAslNode && targetAslNode
        ? requestedOutboundPublic && existingLocalAslNumbers.has(requestedOutboundPublic)
          ? requestedOutboundPublic
          : Number(targetAslNode) >= 2000 && localPublicAslNodes.length > 0
          ? localPublicAslNodes[0]
          : ''
        : '';
    const groupId = `xmode-${Date.now().toString(36)}`;
    const modeListLabel = [
      ...validLegs.map((l) => String(l.mode).toUpperCase()),
      ...(targetAslNode ? [`ASL ${targetAslNode}`] : []),
    ].join(' ↔ ');
    const groupName =
      typeof body?.groupName === 'string' && body.groupName.trim()
        ? body.groupName.replace(/[\r\n\x00-\x1f\x7f]/g, '').trim().slice(0, 48)
        : `Cross-Mode ${modeListLabel}`;

    const modePortDefaults: Record<
      DigitalMode,
      { tlvBase: number; masterPort: number; tg: string; label: string; master: string }
    > = {
      DMR: {
        tlvBase: 31100,
        masterPort: 62031,
        tg: '3100',
        label: 'USA Nationwide',
        master: '3102.master.brandmeister.network',
      },
      STFU: {
        tlvBase: 36100,
        masterPort: 54006,
        tg: '91',
        label: 'Worldwide',
        master: '3102.repeater.net',
      },
      YSF: {
        tlvBase: 35100,
        masterPort: 42000,
        tg: '21080',
        label: 'US-AmericaLink',
        master: '127.0.0.1',
      },
      P25: {
        tlvBase: 34100,
        masterPort: 42020,
        tg: '10200',
        label: 'P25 Worldwide',
        master: '127.0.0.1',
      },
      NXDN: {
        tlvBase: 33100,
        masterPort: 42021,
        tg: '65000',
        label: 'NXDN Worldwide',
        master: '127.0.0.1',
      },
      DSTAR: {
        tlvBase: 32100,
        masterPort: 20010,
        tg: 'REF001C',
        label: 'REF001 C',
        master: '127.0.0.1',
      },
    };

    const usedTlvPorts = new Set<number>();
    const usedUsrpPorts = new Set<number>();
    const usedBridgeFreqs = new Set<number>();
    const existingSlugs = new Set<string>();
    for (const b of state.bridges) {
      usedTlvPorts.add(b.tlvRxPort);
      usedTlvPorts.add(b.tlvTxPort);
      usedUsrpPorts.add(b.usrpRxPort);
      usedUsrpPorts.add(b.usrpTxPort);
      existingSlugs.add(getBridgeInstanceSlug(b));
      if (isValidBridgeFrequencyHz(b.rxFrequency)) {
        usedBridgeFreqs.add(Math.round(b.rxFrequency));
      }
    }
    const existingPyucFreqs = resolveWebPyucFrequencies(state.webPyuc, state.bridges, state.station);
    usedBridgeFreqs.add(existingPyucFreqs.rxFrequency);
    usedBridgeFreqs.add(existingPyucFreqs.txFrequency);
    for (const gwPort of collectBridgeGatewayPorts(state.bridges)) {
      usedUsrpPorts.add(gwPort);
    }
    for (const n of getAllStarNodes(state.allstar)) {
      if (n.rxChannel === 'usrp') {
        if (n.usrpRxPort) usedUsrpPorts.add(n.usrpRxPort);
        if (n.usrpTxPort) usedUsrpPorts.add(n.usrpTxPort);
      }
    }

    const allocFreeTlvPair = (base: number): { tlvRxPort: number; tlvTxPort: number } => {
      let cand = base;
      while (usedTlvPorts.has(cand) || usedTlvPorts.has(cand + 3)) {
        cand += 10;
      }
      usedTlvPorts.add(cand);
      usedTlvPorts.add(cand + 3);
      return { tlvRxPort: cand, tlvTxPort: cand + 3 };
    };

    const allocFreeUsrpPair = (): { usrpTxPort: number; usrpRxPort: number } => {
      const isBlocked = (p: number) =>
        usedUsrpPorts.has(p) || usedTlvPorts.has(p) || isReservedDigitalGatewayPort(p);
      let tx = 32001;
      while (isBlocked(tx) || isBlocked(tx + 2000)) {
        tx += 10;
        if (tx > 39000) break;
      }
      if (isBlocked(tx) || isBlocked(tx + 2000)) {
        tx = 32101;
        while (isBlocked(tx) || isBlocked(tx + 2000)) {
          tx += 1;
        }
      }
      const rx = tx + 2000;
      usedUsrpPorts.add(tx);
      usedUsrpPorts.add(rx);
      return { usrpTxPort: tx, usrpRxPort: rx };
    };

    const createdBridges: BridgeConfig[] = [];
    const createdNodes: AllStarNodeConfig[] = [];
    const warnings: string[] = [];
    const startedUnits: string[] = [];

    const directPair = linkType === 'direct-usrp' ? allocFreeUsrpPair() : null;
    let hubNodeNumber = '';

    for (let i = 0; i < validLegs.length; i++) {
      const leg = validLegs[i];
      const mode = String(leg.mode).trim().toUpperCase() as DigitalMode;
      const defaults = modePortDefaults[mode];
      const bridgeId = `bridge-${Date.now()}-${i}`;
      const { tlvRxPort, tlvTxPort } = allocFreeTlvPair(defaults.tlvBase);

      let aslNodeNumber = '';
      let usrpTxPort = 32001;
      let usrpRxPort = 34001;
      let startupMacro = '';

      if (linkType === 'direct-usrp' && directPair) {
        usrpTxPort = i === 0 ? directPair.usrpTxPort : directPair.usrpRxPort;
        usrpRxPort = i === 0 ? directPair.usrpRxPort : directPair.usrpTxPort;
      } else {
        const nextPrivateNode = suggestNextPrivateAslNode(state.allstar, state.bridges, 1001, 1899);
        aslNodeNumber = nextPrivateNode;
        if (targetIsLocalAslNode && targetAslNode) {
          // Local (public or private) ASL node acts directly as the conference hub for all digital legs
          hubNodeNumber = targetAslNode;
          startupMacro = `*813${targetAslNode}`;
        } else if (outboundPublicGatewayNode) {
          // Route digital legs through a registered local public ASL node, which connects out to the remote public ASL node
          hubNodeNumber = outboundPublicGatewayNode;
          startupMacro = `*813${outboundPublicGatewayNode}`;
        } else if (i === 0) {
          hubNodeNumber = nextPrivateNode;
          if (targetAslNode) {
            startupMacro = `*813${targetAslNode}`;
          }
        } else {
          startupMacro = `*813${hubNodeNumber}`;
        }
        const pair = allocFreeUsrpPair();
        usrpTxPort = pair.usrpTxPort;
        usrpRxPort = pair.usrpRxPort;
      }

      const rawSlug = `xmode_${mode.toLowerCase()}_${aslNodeNumber || i + 1}`
        .toLowerCase()
        .replace(/[^a-z0-9_-]+/g, '_')
        .slice(0, 32);
      let uniqueSlug = rawSlug;
      let suffix = 2;
      while (existingSlugs.has(uniqueSlug)) {
        uniqueSlug = `${rawSlug.slice(0, 28)}_${suffix}`;
        suffix += 1;
      }
      existingSlugs.add(uniqueSlug);

      const assignedFreq = pickRandomBridgeFrequencyHz(usedBridgeFreqs);
      usedBridgeFreqs.add(assignedFreq);
      const vocoderPort = mode === 'P25' ? 2460 : findNextFreeVocoderPort(state.bridges);

      const cleanTg =
        typeof leg.talkgroup === 'string' && leg.talkgroup.trim()
          ? leg.talkgroup.replace(/[^a-zA-Z0-9._:@/*#-]/g, '').trim().slice(0, 64)
          : defaults.tg;
      const cleanTgLabel =
        typeof leg.talkgroupLabel === 'string' && leg.talkgroupLabel.trim()
          ? leg.talkgroupLabel.replace(/[\r\n\x00-\x1f\x7f]/g, '').trim().slice(0, 64)
          : cleanTg || defaults.label;
      const masterAddress =
        typeof leg.masterAddress === 'string' && leg.masterAddress.trim()
          ? leg.masterAddress.trim().slice(0, 128)
          : defaults.master;
      const masterPort =
        Number.isInteger(Number(leg.masterPort)) && Number(leg.masterPort) > 0
          ? Number(leg.masterPort)
          : defaults.masterPort;
      const masterPassword =
        typeof leg.masterPassword === 'string' && leg.masterPassword.trim()
          ? leg.masterPassword.trim()
          : mode === 'DMR' || mode === 'STFU'
          ? state.station.brandmeisterPassword?.trim() || 'passw0rd'
          : 'passw0rd';

      const newBridge: BridgeConfig = {
        id: bridgeId,
        instanceSlug: uniqueSlug,
        name: `${groupName} · ${mode}`.slice(0, 64),
        enabled: true,
        mode,
        endpointType: 'Cross-Mode Bridge',
        aslTargetMode: linkType === 'direct-usrp' ? 'remote' : 'local',
        masterAddress,
        masterPort,
        masterPassword,
        talkgroup: cleanTg,
        talkgroupLabel: cleanTgLabel,
        rxFrequency: assignedFreq,
        txFrequency: assignedFreq,
        p25VoiceEnabled: mode === 'P25' ? leg.p25VoiceEnabled !== false : undefined,
        timeslot: 2,
        colorCode: 1,
        tlvRxPort,
        tlvTxPort,
        usrpRxPort,
        usrpTxPort,
        usrpHost: '127.0.0.1',
        aslNodeNumber,
        linkToLink: crossLinkToLink,
        dvswitchPublicIp: '',
        usrpAudioMode: 'AUDIO_USE_GAIN',
        tlvAudioMode: 'AUDIO_USE_GAIN',
        usrpAgc: '-20,10,100',
        logLevel: mode === 'STFU' ? 3 : 2,
        exportMetadata: true,
        vocoderEngine: 'md380-emu',
        vocoderPort,
        vocoderDevice: '/dev/ttyUSB0',
        vocoderBaud: 460800,
        ambeMode: mode === 'YSF' ? 'YSFN' : mode,
        txAudioGain: 0,
        rxAudioGain: 0,
        agcEnabled: false,
        jitterBufferMs: 360,
        minTxTimeMs: 2500,
        crossModeGroupId: groupId,
        crossModeGroupName: groupName,
        crossModeHubNode: hubNodeNumber || undefined,
        crossModeRemoteAslNode:
          targetAslNode && !targetIsLocalAslNode ? targetAslNode : undefined,
        crossModeLinkType: linkType,
      };

      if (linkType === 'asl-hub' && aslNodeNumber) {
        const newNode: AllStarNodeConfig = {
          id: `asl-node-${aslNodeNumber}-${Date.now().toString(36)}-${i}`,
          label: `${groupName} · ${mode} (USRP)`.slice(0, 44),
          nodeNumber: aslNodeNumber,
          nodePassword: '',
          registrationServer: 'register.allstarlink.org',
          enableHttpRegistration: false,
          rxChannel: 'usrp',
          usrpTxPort: usrpRxPort,
          usrpRxPort: usrpTxPort,
          duplex: 0,
          linkToLink: crossLinkToLink,
          idRecording: `|i${(state.station.callsign || 'N0CALL').toUpperCase()}`,
          idTimeSec: 540,
          politeIdMs: 30000,
          hangTimeMs: 100,
          txTimeoutSec: 180,
          statpostEnabled: false,
          statpostUrl: 'http://stats.allstarlink.org/uhandler',
          startupMacro,
          managedByBridgeId: bridgeId,
        };
        const currentNodes = getAllStarNodes(state.allstar);
        state.allstar = {
          ...state.allstar,
          nodes: [...currentNodes, newNode],
        };
        createdNodes.push(newNode);
      }

      state.bridges.push(newBridge);
      createdBridges.push(newBridge);
    }

    syncAnalogBridgeServices();

    let isLive = false;
    for (let i = 0; i < createdBridges.length; i++) {
      const b = createdBridges[i];
      const prov = provisionBridgeInstanceFiles(b, {
        writePrimaryAnalogIni: state.bridges.length === createdBridges.length && i === 0,
        writeSharedConfigs: i === createdBridges.length - 1,
      });
      if (prov.isLive) isLive = true;
      warnings.push(...prov.warnings);
    }

    let hubUpdated = false;
    if (linkType === 'asl-hub' && hubNodeNumber) {
      // 1) Ensure existing local hub node uses duplex = 2 (or linktolink = yes if USRP)
      //    so incoming key-up & audio from P25/YSF/NXDN/DMR legs pass cleanly across all linked spokes.
      // 2) When bridging to a remote ASL3 node through this hub/gateway node, persist permanent
      //    transceive `startup_macro = *813<remote>` so the ASL3 link reconnects automatically after reboot.
      const remotePermanentTarget =
        targetAslNode && !targetIsLocalAslNode && targetAslNode !== hubNodeNumber
          ? targetAslNode
          : '';
      const allNodes = getAllStarNodes(state.allstar);
      const updatedNodes: AllStarNodeConfig[] = allNodes.map((n) => {
        if (n.nodeNumber.replace(/\D/g, '').trim() !== hubNodeNumber) return n;
        let nextNode = n;
        if (n.rxChannel === 'dahdi-pseudo' && n.duplex === 0 && !n.linkToLink) {
          hubUpdated = true;
          nextNode = { ...nextNode, duplex: 2 as const };
        }
        if (n.rxChannel === 'usrp' && !n.linkToLink) {
          hubUpdated = true;
          nextNode = { ...nextNode, linkToLink: true };
        }
        if (remotePermanentTarget) {
          const mergedMacro = mergePermanentStartupMacro(
            nextNode.startupMacro,
            remotePermanentTarget
          );
          if (mergedMacro !== (nextNode.startupMacro ?? '').trim()) {
            hubUpdated = true;
            nextNode = { ...nextNode, startupMacro: mergedMacro };
          }
        }
        return nextNode;
      });
      if (hubUpdated) {
        const primaryNext = updatedNodes[0];
        state.allstar = {
          ...state.allstar,
          nodes: updatedNodes,
          ...(primaryNext &&
          primaryNext.nodeNumber.replace(/\D/g, '').trim() === hubNodeNumber
            ? {
                duplex: primaryNext.duplex,
                startupMacro: primaryNext.startupMacro ?? '',
              }
            : {}),
        };
      }
    }

    if (linkType === 'asl-hub' && (createdNodes.length > 0 || hubUpdated)) {
      try {
        await deployAllStarConfigurations(false);
      } catch (err) {
        warnings.push(`ASL3 deployment warning: ${(err as Error).message}`);
      }
    }

    for (const b of createdBridges) {
      const startTs = Date.now();
      const units = await startBridgeInstanceServices(b);
      startedUnits.push(...units);
      if (isLive) {
        scheduleBridgeAutoTune(b, startTs);
      }
    }

    const spokeNodes = createdNodes
      .map((n) => n.nodeNumber)
      .filter((num) => num && num !== hubNodeNumber);

    appendLog(
      'analog_bridge.service',
      'INFO',
      `Created multi-mode cross-bridge "${groupName}" (${modeListLabel}, ${
        linkType === 'direct-usrp'
          ? `Direct USRP ${directPair?.usrpTxPort}/${directPair?.usrpRxPort}`
          : `ASL3 Permanent Hub Node ${hubNodeNumber} (*813)${
              targetAslNode && !targetIsLocalAslNode
                ? ` → Remote Public ASL ${targetAslNode} (*813 permanent)`
                : ''
            }`
      })`
    );
    persistState();

    // Run Asterisk restart + *813 permanent transceive linking (ilink 13) asynchronously so the HTTP response never hangs
    if (isLive && linkType === 'asl-hub' && hubNodeNumber) {
      const bgHub = hubNodeNumber;
      const bgSpokes = [...spokeNodes];
      const bgRemoteTarget = targetAslNode && !targetIsLocalAslNode ? targetAslNode : '';
      void (async () => {
        try {
          await reloadAsteriskForLocalAsl({
            nodeNumber: bgHub,
            waitNodes: [bgHub, ...bgSpokes],
            forceRestart: true,
          });
          for (const spoke of bgSpokes) {
            await linkAslNodesWithRetry(spoke, bgHub, 5, 13);
          }
          if (bgRemoteTarget) {
            await linkAslNodesWithRetry(bgHub, bgRemoteTarget, 5, 13);
          }
        } catch (err) {
          appendLog(
            'asterisk.service',
            'WARN',
            `Cross-mode ASL3 post-create permanent linking warning (${groupName}): ${(err as Error).message}`
          );
        }
      })();
    }

    res.status(201).json({
      ok: true,
      groupId,
      groupName,
      linkType,
      hubNodeNumber: hubNodeNumber || null,
      linkedAslNode: targetAslNode || null,
      outboundPublicAslNode: outboundPublicGatewayNode || null,
      bridges: createdBridges,
      createdNodes,
      startedUnits,
      warnings,
      message: `Created cross-mode bridge "${groupName}" linking ${modeListLabel}${
        outboundPublicGatewayNode && targetAslNode && !targetIsLocalAslNode
          ? ` via local public node ${outboundPublicGatewayNode}`
          : ''
      }.`,
    });
  });

  app.put('/api/bridges/:id', async (req, res) => {
    const idx = state.bridges.findIndex((b) => b.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: 'Bridge not found' });
      return;
    }

    const existing = state.bridges[idx];
    const oldSlug = getBridgeInstanceSlug(existing);
    const patch = req.body as Partial<BridgeConfig>;
    const resolvedTargetMode =
      patch.aslTargetMode === 'local' || patch.aslTargetMode === 'remote'
        ? patch.aslTargetMode
        : existing.aslTargetMode ?? (isLocalAslBridge(existing) ? 'local' : 'remote');
    const resolvedUsrpHost =
      resolvedTargetMode === 'local'
        ? '127.0.0.1'
        : patch.usrpHost !== undefined
        ? patch.usrpHost
        : existing.usrpHost;

    const sanitizedName =
      typeof patch.name === 'string'
        ? patch.name.replace(/[\r\n\x00-\x1f\x7f]/g, '').trim().slice(0, 64)
        : existing.name;

    const updated: BridgeConfig = {
      ...existing,
      ...patch,
      id: existing.id,
      name: sanitizedName || existing.name || `Analog_Bridge-${oldSlug}`,
      aslTargetMode: resolvedTargetMode,
      usrpHost: resolvedUsrpHost,
      linkToLink:
        typeof patch.linkToLink === 'boolean' ? patch.linkToLink : existing.linkToLink,
      instanceSlug:
        patch.instanceSlug !== undefined
          ? patch.instanceSlug.trim().toLowerCase().replace(/[^a-z0-9_-]+/g, '_').slice(0, 32) || undefined
          : existing.instanceSlug,
      ysfCallsign:
        patch.ysfCallsign !== undefined
          ? patch.ysfCallsign.trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10) || undefined
          : existing.ysfCallsign,
      ysfCallsignSuffix:
        patch.ysfCallsignSuffix !== undefined
          ? patch.ysfCallsignSuffix.trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 3) || undefined
          : existing.ysfCallsignSuffix,
      callsignOverride:
        patch.callsignOverride !== undefined
          ? patch.callsignOverride.trim().toUpperCase().slice(0, 12) || undefined
          : existing.callsignOverride,
      dmrIdOverride:
        patch.dmrIdOverride !== undefined
          ? patch.dmrIdOverride.replace(/\D/g, '').slice(0, 9) || undefined
          : existing.dmrIdOverride,
      repeaterSuffixOverride:
        patch.repeaterSuffixOverride !== undefined
          ? patch.repeaterSuffixOverride.replace(/\D/g, '').slice(0, 2) || undefined
          : existing.repeaterSuffixOverride,
      gridSquareOverride:
        patch.gridSquareOverride !== undefined
          ? patch.gridSquareOverride.trim().slice(0, 10) || undefined
          : existing.gridSquareOverride,
      locationOverride:
        patch.locationOverride !== undefined
          ? patch.locationOverride.trim().slice(0, 64) || undefined
          : existing.locationOverride,
      rxFrequency:
        patch.rxFrequency !== undefined && isValidBridgeFrequencyHz(Number(patch.rxFrequency))
          ? Math.round(Number(patch.rxFrequency))
          : existing.rxFrequency ?? resolveBridgeFrequencies(existing, state.station).rxFrequency,
      txFrequency:
        patch.txFrequency !== undefined && isValidBridgeFrequencyHz(Number(patch.txFrequency))
          ? Math.round(Number(patch.txFrequency))
          : patch.rxFrequency !== undefined && isValidBridgeFrequencyHz(Number(patch.rxFrequency))
          ? Math.round(Number(patch.rxFrequency))
          : existing.txFrequency ?? existing.rxFrequency ?? resolveBridgeFrequencies(existing, state.station).txFrequency,
      stfuTalkerAlias:
        patch.stfuTalkerAlias !== undefined
          ? patch.stfuTalkerAlias.replace(/[\r\n]/g, '').trim().slice(0, 27) || undefined
          : existing.stfuTalkerAlias,
      p25VoiceEnabled:
        typeof patch.p25VoiceEnabled === 'boolean'
          ? patch.p25VoiceEnabled
          : existing.p25VoiceEnabled,
      txAudioGain: (() => {
        const raw = Number(patch.txAudioGain ?? existing.txAudioGain ?? 0);
        return Number.isFinite(raw) ? Math.max(-18, Math.min(14, raw)) : 0;
      })(),
      rxAudioGain: (() => {
        const raw = Number(patch.rxAudioGain ?? existing.rxAudioGain ?? 0);
        return Number.isFinite(raw) ? Math.max(-18, Math.min(14, raw)) : 0;
      })(),
      ...((patch.mode ?? existing.mode) === 'DMR' || (patch.mode ?? existing.mode) === 'STFU'
        ? { timeslot: 2 as const, colorCode: 1 }
        : {}),
    };

    // Ensure Analog_Bridge audio modes actually apply usrpGain / tlvGain when adjusted
    const txGainChanged =
      patch.txAudioGain !== undefined &&
      Number(patch.txAudioGain) !== Number(existing.txAudioGain ?? 0);
    const rxGainChanged =
      patch.rxAudioGain !== undefined &&
      Number(patch.rxAudioGain) !== Number(existing.rxAudioGain ?? 0);

    if (patch.usrpAudioMode !== undefined) {
      updated.agcEnabled = patch.usrpAudioMode === 'AUDIO_USE_AGC';
    } else if (patch.agcEnabled !== undefined) {
      updated.usrpAudioMode = patch.agcEnabled ? 'AUDIO_USE_AGC' : 'AUDIO_USE_GAIN';
    } else if (txGainChanged || patch.txAudioGain !== undefined) {
      // usrpGain is ignored unless usrpAudio = AUDIO_USE_GAIN
      updated.usrpAudioMode = 'AUDIO_USE_GAIN';
      updated.agcEnabled = false;
    }

    if (patch.tlvAudioMode === undefined && (rxGainChanged || patch.rxAudioGain !== undefined)) {
      // tlvGain is ignored unless tlvAudio = AUDIO_USE_GAIN
      updated.tlvAudioMode = 'AUDIO_USE_GAIN';
    }

    const newSlug = getBridgeInstanceSlug(updated);
    if (
      bridgeUsesMd380Emu(updated) &&
      (!Number.isInteger(updated.vocoderPort) || updated.vocoderPort < 1024 || updated.vocoderPort > 65535)
    ) {
      updated.vocoderPort = findNextFreeVocoderPort(state.bridges, existing.id);
    }
    if (isLocalAslBridge(updated) && updated.usrpTxPort === updated.usrpRxPort) {
      const nextRx = updated.usrpTxPort + 2000 <= 65535 ? updated.usrpTxPort + 2000 : updated.usrpTxPort + 1;
      appendLog(
        getAnalogBridgeUnitName(updated),
        'WARN',
        `Local loopback USRP txPort and rxPort cannot be identical (${updated.usrpTxPort}); adjusted rxPort to ${nextRx} to prevent self-loopback and allow ASL3 RX audio`
      );
      updated.usrpRxPort = nextRx;
    }

    state.bridges[idx] = updated;

    // Keep paired local ASL3 USRP node crossed ports synchronized (Bridge TX -> ASL RX, Bridge RX -> ASL TX)
    let aslNodePortsSynced = false;
    if (isLocalAslBridge(updated)) {
      const cleanNodeNum = (updated.aslNodeNumber ?? '').replace(/\D/g, '').trim();
      if (cleanNodeNum) {
        const aslNodes = getAllStarNodes(state.allstar);
        const nodeIdx = aslNodes.findIndex(
          (n) => n.nodeNumber.replace(/\D/g, '').trim() === cleanNodeNum && n.rxChannel === 'usrp'
        );
        if (nodeIdx !== -1) {
          const targetNode = aslNodes[nodeIdx];
          const portsDiffer =
            targetNode.usrpTxPort !== updated.usrpRxPort ||
            targetNode.usrpRxPort !== updated.usrpTxPort;
          const linkToLinkDiffers =
            patch.linkToLink !== undefined &&
            Boolean(targetNode.linkToLink) !== Boolean(updated.linkToLink);
          if (portsDiffer || linkToLinkDiffers) {
            const nextNodes = [...aslNodes];
            nextNodes[nodeIdx] = {
              ...targetNode,
              usrpTxPort: updated.usrpRxPort,
              usrpRxPort: updated.usrpTxPort,
              ...(patch.linkToLink !== undefined
                ? { linkToLink: Boolean(updated.linkToLink) }
                : {}),
            };
            state.allstar = {
              ...state.allstar,
              nodes: nextNodes,
            };
            aslNodePortsSynced = true;
            appendLog(
              'asterisk.service',
              'INFO',
              `Synced local ASL3 USRP node ${cleanNodeNum} (${portsDiffer ? `TX:${updated.usrpRxPort}/RX:${updated.usrpTxPort}` : 'ports unchanged'}${linkToLinkDiffers ? `${portsDiffer ? ', ' : ''}linktolink=${updated.linkToLink ? 'yes' : 'no'}` : ''}) for Analog_Bridge-${newSlug}`
            );
          }
        }
      }
    }

    syncAnalogBridgeServices();

    // Clean up stale per-slug services/files if slug changed or mode/vocoder switched away
    if (oldSlug !== newSlug) {
      await stopAndRemoveBridgeArtifacts(oldSlug);
    } else {
      if (existing.mode === 'STFU' && updated.mode !== 'STFU') {
        await stopAndRemoveBridgeArtifacts(oldSlug, { stfuOnly: true });
      }
      if (existing.mode !== 'STFU' && updated.mode === 'STFU') {
        await stopAndRemoveBridgeArtifacts(oldSlug, { mmdvmOnly: true });
      }
      if (existing.mode === 'YSF' && updated.mode !== 'YSF') {
        await stopAndRemoveBridgeArtifacts(oldSlug, { ysfOnly: true });
      }
      if (existing.mode === 'P25' && updated.mode !== 'P25') {
        await stopAndRemoveBridgeArtifacts(oldSlug, { p25Only: true });
      }
      if (existing.mode === 'NXDN' && updated.mode !== 'NXDN') {
        await stopAndRemoveBridgeArtifacts(oldSlug, { nxdnOnly: true });
      }
      if (
        updated.mode === 'P25' ||
        (bridgeUsesMd380Emu(existing) && !bridgeUsesMd380Emu(updated))
      ) {
        await stopAndRemoveBridgeArtifacts(oldSlug, { md380Only: true });
      }
    }

    // Write all per-instance and shared configs (live Debian or workbench staging)
    const provision = provisionBridgeInstanceFiles(updated, {
      writePrimaryAnalogIni: idx === 0,
      writeSharedConfigs: true,
    });

    const aslConfigNeedsReload =
      aslNodePortsSynced ||
      existing.usrpTxPort !== updated.usrpTxPort ||
      existing.usrpRxPort !== updated.usrpRxPort ||
      existing.aslNodeNumber !== updated.aslNodeNumber ||
      existing.aslTargetMode !== updated.aslTargetMode ||
      Boolean(existing.linkToLink) !== Boolean(updated.linkToLink);

    const nonAudioServiceConfigChanged =
      !existing.enabled ||
      aslNodePortsSynced ||
      oldSlug !== newSlug ||
      existing.mode !== updated.mode ||
      existing.ambeMode !== updated.ambeMode ||
      existing.vocoderEngine !== updated.vocoderEngine ||
      existing.vocoderPort !== updated.vocoderPort ||
      existing.tlvRxPort !== updated.tlvRxPort ||
      existing.tlvTxPort !== updated.tlvTxPort ||
      existing.usrpRxPort !== updated.usrpRxPort ||
      existing.usrpTxPort !== updated.usrpTxPort ||
      existing.usrpHost !== updated.usrpHost ||
      existing.aslTargetMode !== updated.aslTargetMode ||
      existing.talkgroup !== updated.talkgroup ||
      existing.timeslot !== updated.timeslot ||
      existing.colorCode !== updated.colorCode ||
      existing.masterAddress !== updated.masterAddress ||
      existing.masterPort !== updated.masterPort ||
      existing.masterPassword !== updated.masterPassword ||
      existing.jitterBufferMs !== updated.jitterBufferMs ||
      existing.repeaterSuffixOverride !== updated.repeaterSuffixOverride ||
      existing.dmrIdOverride !== updated.dmrIdOverride ||
      existing.callsignOverride !== updated.callsignOverride ||
      existing.rxFrequency !== updated.rxFrequency ||
      existing.txFrequency !== updated.txFrequency ||
      existing.stfuTalkerAlias !== updated.stfuTalkerAlias ||
      (existing.p25VoiceEnabled !== false) !== (updated.p25VoiceEnabled !== false) ||
      existing.usrpAgc !== updated.usrpAgc ||
      existing.minTxTimeMs !== updated.minTxTimeMs ||
      existing.logLevel !== updated.logLevel ||
      existing.exportMetadata !== updated.exportMetadata;

    const audioGainConfigChanged =
      existing.txAudioGain !== updated.txAudioGain ||
      existing.rxAudioGain !== updated.rxAudioGain ||
      existing.usrpAudioMode !== updated.usrpAudioMode ||
      existing.tlvAudioMode !== updated.tlvAudioMode ||
      existing.agcEnabled !== updated.agcEnabled;

    const audioGainOnlyChange =
      updated.enabled &&
      existing.enabled &&
      !aslConfigNeedsReload &&
      !nonAudioServiceConfigChanged &&
      audioGainConfigChanged;

    const displayNameOnlyChange =
      updated.enabled &&
      existing.enabled &&
      !aslConfigNeedsReload &&
      !nonAudioServiceConfigChanged &&
      !audioGainConfigChanged &&
      updated.name !== existing.name;

    if (displayNameOnlyChange) {
      // Keep paired managed private ASL node label in sync on display-name rename (zero-downtime)
      const aslNodes = getAllStarNodes(state.allstar);
      const managedIdx = aslNodes.findIndex((n) => n.managedByBridgeId === existing.id);
      if (managedIdx !== -1) {
        const nextNodes = [...aslNodes];
        nextNodes[managedIdx] = {
          ...nextNodes[managedIdx],
          label: `${updated.name.slice(0, 36)} (USRP)`,
        };
        state.allstar = {
          ...state.allstar,
          nodes: nextNodes,
        };
      }
      appendLog(
        getAnalogBridgeUnitName(updated),
        'INFO',
        `Renamed Analog_Bridge-${newSlug} display name to "${updated.name}" (no service restart required)`
      );
      persistState();
      res.json(updated);
      return;
    }

    if (!audioGainOnlyChange && (aslNodePortsSynced || isLocalAslBridge(updated))) {
      try {
        await deployAllStarConfigurations(false);
        if (provision.isLive) {
          await reloadAsteriskForLocalAsl({
            nodeNumber: updated.aslNodeNumber,
            forceRestart: aslConfigNeedsReload || !existing.enabled,
          });
        }
      } catch (err) {
        provision.warnings.push(`ASL3 USRP sync warning: ${(err as Error).message}`);
      }
    }

    for (const warn of provision.warnings) {
      appendLog(getAnalogBridgeUnitName(updated), 'WARN', warn);
    }

    // Stop all services when an instance is disabled; apply live gain via dvswitch.sh or reload services
    const serviceConfigChanged =
      nonAudioServiceConfigChanged ||
      audioGainConfigChanged;

    if (!updated.enabled) {
      if (isLocalAslBridge(updated) && updated.aslNodeNumber?.trim()) {
        await disconnectAllNodesOnAslNode(updated.aslNodeNumber.trim());
      }
      const stoppedUnits = await stopBridgeInstanceServices(updated);
      appendLog(
        getAnalogBridgeUnitName(updated),
        'WARN',
        `Disabled Analog_Bridge-${newSlug}, disconnected linked ASL nodes on ${updated.aslNodeNumber || 'node'}, and stopped services: ${stoppedUnits.join(', ')}`
      );
    } else if (audioGainOnlyChange) {
      const abUnit = getAnalogBridgeUnitName(updated);
      const { usrpAudio, tlvAudio } = resolveAnalogAudioModes(updated);
      const usrpGainScalar = dbToAnalogGain(updated.txAudioGain);
      const tlvGainScalar = dbToAnalogGain(updated.rxAudioGain);
      if (provision.isLive) {
        const appliedLive = await runDvswitchAudioGainForBridge(updated);
        if (!appliedLive) {
          try {
            await execFileAsync('systemctl', ['reset-failed', abUnit]).catch(() => {});
            await execFileAsync('systemctl', ['enable', abUnit]).catch(() => {});
            await execFileAsync('systemctl', ['restart', abUnit]);
            appendLog(
              abUnit,
              'INFO',
              `Restarted ${abUnit} to apply usrpAudio=${usrpAudio} (usrpGain=${usrpGainScalar}) and tlvAudio=${tlvAudio} (tlvGain=${tlvGainScalar})`
            );
          } catch (err) {
            appendLog(abUnit, 'WARN', `Failed to restart ${abUnit}: ${(err as Error).message}`);
          }
        }
      } else {
        appendLog(
          abUnit,
          'INFO',
          `[Workbench] Updated Analog_Bridge-${newSlug} audio gains: usrpAudio=${usrpAudio} (usrpGain=${usrpGainScalar}), tlvAudio=${tlvAudio} (tlvGain=${tlvGainScalar})`
        );
      }
    } else if (serviceConfigChanged) {
      const restartTs = Date.now();
      const startedUnits = await startBridgeInstanceServices(updated);
      appendLog(
        getAnalogBridgeUnitName(updated),
        'INFO',
        `${!existing.enabled ? 'Enabled' : 'Reloaded'} Analog_Bridge-${newSlug} services: ${startedUnits.join(', ')}`
      );
      if (provision.isLive) {
        scheduleBridgeAutoTune(updated, restartTs);
        if (
          !existing.enabled &&
          (updated.crossModeGroupId || updated.endpointType === 'Cross-Mode Bridge') &&
          updated.crossModeLinkType !== 'direct-usrp'
        ) {
          void restoreCrossModePermanentAslLinks(`re-enabled ${updated.name}`, {
            waitTimeoutMs: 15000,
            retries: 4,
          });
        }
      }
    }

    syncAnalogBridgeServices();

    appendLog(
      getAnalogBridgeUnitName(updated),
      provision.warnings.length > 0 ? 'WARN' : 'INFO',
      `Saved ${getMmdvmBridgeFileName(updated)}, ${getDvswitchInstanceFileName(updated)}, ${getAnalogBridgeFileName(updated)}${
        bridgeUsesMd380Emu(updated) ? `, ${getMd380EmuEnvFileName(updated)}` : ''
      }${
        updated.mode === 'YSF'
          ? `, and ${getYsfGatewayFileName(updated)}`
          : updated.mode === 'P25'
          ? `, and ${getP25GatewayFileName(updated)}`
          : updated.mode === 'NXDN'
          ? `, and ${getNxdnGatewayFileName(updated)}`
          : ''
      } (${resolvedTargetMode === 'local' ? 'Local ASL3' : `Remote ${updated.usrpHost}`} USRP ${updated.usrpTxPort}/${updated.usrpRxPort})`
    );
    persistState();
    res.setHeader('X-DVSwitch-Written-Files', String(provision.writtenFiles.length));
    if (provision.warnings.length > 0) {
      res.setHeader('X-DVSwitch-Warnings', provision.warnings.join(' | ').slice(0, 512));
    }
    res.json(updated);
  });

  app.post('/api/bridges/stop-disabled', async (_req, res) => {
    const result = await stopAllDisabledInstances();
    if (result.stoppedInstances.length > 0) {
      appendLog(
        'mmdvm_bridge.service',
        'WARN',
        `Stopped ${result.stoppedInstances.length} disabled instance(s): ${result.stoppedInstances.join(', ')} (${result.stoppedServices.join(', ')})`
      );
    }
    persistState();
    res.json(result);
  });

  app.delete('/api/bridges/:id', async (req, res) => {
    const idx = state.bridges.findIndex((b) => b.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: 'Bridge not found' });
      return;
    }
    const [removed] = state.bridges.splice(idx, 1);
    const removedSlug = getBridgeInstanceSlug(removed);
    const removedNode = isLocalAslBridge(removed) ? removed.aslNodeNumber?.replace(/\D/g, '').trim() || '' : '';
    runtimeStreams.delete(removed.id);
    liveTapTelemetry.delete(removed.id);
    liveLogActiveStreams.delete(removed.id);

    // Disconnect all linked nodes on this bridge's ASL node before stopping/deleting
    if (removedNode) {
      await disconnectAllNodesOnAslNode(removedNode);
    }

    const { stoppedServices, removedFiles } = await stopAndRemoveBridgeArtifacts(removedSlug, {
      bridge: removed,
    });

    // Automatically remove the associated private / bridge-managed ASL node from ASL Configuration
    const stillUsedByAnotherBridge =
      Boolean(removedNode) &&
      state.bridges.some(
        (b) => isLocalAslBridge(b) && (b.aslNodeNumber?.replace(/\D/g, '').trim() || '') === removedNode
      );
    let removedAslNodeNumber: string | null = null;
    if (removedNode && !stillUsedByAnotherBridge) {
      const currentNodes = getAllStarNodes(state.allstar);
      const removedNumVal = Number(removedNode);
      const isPrivateRemoved = Number.isInteger(removedNumVal) && removedNumVal > 0 && removedNumVal < 2000;
      const filteredNodes = currentNodes.filter((n) => {
        const clean = n.nodeNumber.replace(/\D/g, '').trim();
        if (clean !== removedNode) return true;
        return !(isPrivateRemoved || n.managedByBridgeId === removed.id);
      });
      if (filteredNodes.length !== currentNodes.length) {
        removedAslNodeNumber = removedNode;
        const primaryNext = filteredNodes[0];
        state.allstar = {
          ...state.allstar,
          nodes: filteredNodes,
          ...(primaryNext
            ? {
                nodeNumber: primaryNext.nodeNumber,
                nodePassword: primaryNext.nodePassword,
                registrationServer: primaryNext.registrationServer,
                enableHttpRegistration: primaryNext.enableHttpRegistration,
                rxChannel: primaryNext.rxChannel,
                usrpTxPort: primaryNext.usrpTxPort,
                usrpRxPort: primaryNext.usrpRxPort,
                duplex: primaryNext.duplex,
                idRecording: primaryNext.idRecording,
                disableId: Boolean(primaryNext.disableId),
                idTimeSec: primaryNext.idTimeSec,
                politeIdMs: primaryNext.politeIdMs,
                hangTimeMs: primaryNext.hangTimeMs,
                txTimeoutSec: primaryNext.txTimeoutSec,
                statpostEnabled: primaryNext.statpostEnabled,
                statpostUrl: primaryNext.statpostUrl,
                startupMacro: primaryNext.startupMacro ?? '',
              }
            : {}),
        };
      }
    }

    // If the deleted bridge was the last leg using a cross-mode permanent remote ASL3 link,
    // remove the *813<remote> entry from the local hub node's startupMacro and release the permanent link.
    let updatedHubNodeForCleanup: AllStarNodeConfig | null = null;
    const removedHubNum = (removed.crossModeHubNode ?? '').replace(/\D/g, '').trim();
    const removedRemoteNum = (removed.crossModeRemoteAslNode ?? '').replace(/\D/g, '').trim();
    if (removedHubNum && removedRemoteNum && removedHubNum !== removedRemoteNum) {
      const stillNeedsRemoteLink = state.bridges.some(
        (b) =>
          (b.crossModeHubNode ?? '').replace(/\D/g, '').trim() === removedHubNum &&
          (b.crossModeRemoteAslNode ?? '').replace(/\D/g, '').trim() === removedRemoteNum
      );
      if (!stillNeedsRemoteLink) {
        const curNodes = getAllStarNodes(state.allstar);
        let changed = false;
        const nextNodes = curNodes.map((n) => {
          if (n.nodeNumber.replace(/\D/g, '').trim() !== removedHubNum) return n;
          const cleanedMacro = removePermanentStartupMacroTarget(n.startupMacro, removedRemoteNum);
          if (cleanedMacro !== (n.startupMacro ?? '').trim()) {
            changed = true;
            const updatedNode = { ...n, startupMacro: cleanedMacro };
            updatedHubNodeForCleanup = updatedNode;
            return updatedNode;
          }
          return n;
        });
        if (changed) {
          const primaryAfter = nextNodes[0];
          state.allstar = {
            ...state.allstar,
            nodes: nextNodes,
            ...(primaryAfter ? { startupMacro: primaryAfter.startupMacro ?? '' } : {}),
          };
        }
        if (hostEnv.mode === 'live-debian') {
          await execFileAsync(
            'asterisk',
            ['-rx', `rpt cmd ${removedHubNum} ilink 11 ${removedRemoteNum}`],
            { timeout: 6000 }
          ).catch(() => undefined);
        }
      }
    }

    // Purge in-memory WebGUI logs and Last Heard entries belonging to the deleted Analog_Bridge <slug>
    const deletedUnits = new Set([
      `analog_bridge@${removedSlug}.service`,
      `mmdvm_bridge@${removedSlug}.service`,
      `stfu@${removedSlug}.service`,
      `md380-emu@${removedSlug}.service`,
      `ysfgateway@${removedSlug}.service`,
      `p25gateway@${removedSlug}.service`,
      `nxdngateway@${removedSlug}.service`,
    ]);
    const slugMarkerRe = new RegExp(
      `(?:Analog_Bridge|MMDVM_Bridge|STFU|DVSwitch|YSFGateway|P25Gateway|NXDNGateway|md380-emu)[_-]${removedSlug.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`,
      'i'
    );
    state.logs = state.logs.filter(
      (entry) => !deletedUnits.has(entry.unit) && !slugMarkerRe.test(entry.message)
    );
    state.heard = state.heard.filter((entry) => entry.bridgeId !== removed.id);

    // Refresh shared config files & remove associated ASL node drop-in on live Debian
    if (hostEnv.mode === 'live-debian' && hostEnv.configWritable) {
      try {
        fs.writeFileSync(
          '/opt/MMDVM_Bridge/MMDVM_Bridge.ini',
          generateMmdvmBridgeIni(state.station, state.bridges, state.webPyuc),
          'utf8'
        );
        fs.writeFileSync(
          '/opt/MMDVM_Bridge/DVSwitch.ini',
          generateDvswitchIni(state.bridges, state.station),
          'utf8'
        );
        if (fs.existsSync('/etc/asterisk/rpt.d')) {
          const allAslNodes = getAllStarNodes(state.allstar);
          const managedAslNums = allAslNodes.map((n) => n.nodeNumber.trim());
          fs.writeFileSync(
            '/etc/asterisk/rpt.d/dvswitch-usrp.conf',
            generateLocalAslRptConf(state.station, state.bridges, managedAslNums),
            'utf8'
          );
          if (updatedHubNodeForCleanup) {
            const hubIdx = allAslNodes.findIndex(
              (n) => n.nodeNumber.replace(/\D/g, '').trim() === removedHubNum
            );
            if (hubIdx >= 0) {
              fs.writeFileSync(
                path.join('/etc/asterisk/rpt.d', getAslNodeFileName(removedHubNum)),
                generateSingleAslNodeRptConf(
                  state.station,
                  state.allstar,
                  allAslNodes[hubIdx],
                  state.bridges,
                  hubIdx
                ),
                'utf8'
              );
            }
          }
          if (removedAslNodeNumber) {
            const unlinkedAsl = safeUnlinkInDir('/etc/asterisk/rpt.d', getAslNodeFileName(removedAslNodeNumber));
            if (unlinkedAsl) removedFiles.push(unlinkedAsl);
            fs.writeFileSync(
              '/etc/asterisk/rpt_http_registrations.conf',
              generateAslHttpRegistrationsConf(state.allstar),
              'utf8'
            );
          }
          const stillUsedElsewhere =
            !removedNode ||
            managedAslNums.includes(removedNode) ||
            state.bridges.some(
              (b) => b.enabled && isLocalAslBridge(b) && (b.aslNodeNumber?.trim() || '') === removedNode
            );
          if (removedNode && !stillUsedElsewhere && fs.existsSync('/etc/asterisk/rpt.conf')) {
            const currentRpt = fs.readFileSync('/etc/asterisk/rpt.conf', 'utf8');
            const withoutStanzas = removeNodesFromRptConf(currentRpt, [removedNode]);
            const updatedRpt = removeLocalNodesFromRptConf(withoutStanzas, [removedNode]);
            if (updatedRpt !== currentRpt) {
              fs.writeFileSync('/etc/asterisk/rpt.conf', updatedRpt, 'utf8');
            }
          }
          await reloadAsteriskForLocalAsl({
            forceRestart: Boolean(removedAslNodeNumber || removedNode),
          });
        }
      } catch (err) {
        appendLog('mmdvm_bridge.service', 'WARN', `Shared config cleanup warning: ${(err as Error).message}`);
      }
    }

    syncAnalogBridgeServices();
    refreshLiveMmdvmLastHeard();
    persistState();
    res.json({
      deleted: removed.id,
      slug: removedSlug,
      removedAslNodeNumber,
      stoppedServices,
      removedFiles,
    });
  });

  app.post('/api/bridges/:id/tune', async (req, res) => {
    const bridge = state.bridges.find((b) => b.id === req.params.id);
    if (!bridge) {
      res.status(404).json({ error: 'Bridge not found' });
      return;
    }
    const { talkgroup, talkgroupLabel } = req.body as { talkgroup?: string; talkgroupLabel?: string };
    const cleanTg = String(talkgroup ?? '').trim().slice(0, 64);
    if (!cleanTg) {
      res.status(400).json({ error: 'Talkgroup or reflector target required' });
      return;
    }

    bridge.talkgroup = cleanTg;
    bridge.talkgroupLabel =
      (talkgroupLabel && talkgroupLabel.trim()) ||
      (bridge.mode === 'DMR' || bridge.mode === 'STFU' ? `TG ${cleanTg}` : cleanTg);

    // Keep YSFGateway-<slug>.ini / P25Gateway-<slug>.ini Startup= synced with the tuned reflector on live Debian
    if (bridge.mode === 'YSF' && hostEnv.mode === 'live-debian' && hostEnv.configWritable) {
      try {
        fs.mkdirSync('/opt/YSFGateway', { recursive: true });
        fs.writeFileSync(
          `/opt/YSFGateway/${getYsfGatewayFileName(bridge)}`,
          generateYsfGatewayInstanceIni(state.station, bridge, state.bridges),
          'utf8'
        );
      } catch {
        // Non-fatal
      }
    }

    // On Debian 13: sends UDP LinkYSF for YSF, updates/reloads P25Gateway/NXDNGateway for P25/NXDN, or runs dvswitch.sh tune
    await tuneLiveBridgeTarget(bridge, cleanTg);

    appendLog('mmdvm_bridge.service', 'INFO', `Tuned "${bridge.name}" to ${bridge.talkgroupLabel} (${bridge.talkgroup})`);
    persistState();
    res.json(bridge);
  });

  // Live 8kHz 16-bit signed little-endian PCM stream tapped passively from Analog_Bridge USRP UDP packets
  app.get('/api/bridges/:id/audio-stream', (req, res) => {
    const bridge = state.bridges.find((b) => b.id === req.params.id);
    if (!bridge) {
      res.status(404).json({ error: 'Bridge not found' });
      return;
    }

    if (process.platform !== 'linux') {
      res.status(503).json({
        error:
          'Live USRP audio monitoring requires running on your Linux Debian 13 host (dvswitch-webgui.service).',
      });
      return;
    }

    const diskUsrpPorts = readLiveAnalogBridgeUsrpPorts(bridge);
    const ports = Array.from(new Set([bridge.usrpRxPort, bridge.usrpTxPort, ...diskUsrpPorts]))
      .filter((p) => Number.isInteger(p) && p > 0 && p <= 65535)
      .map(String);

    if (ports.length === 0) {
      res.status(400).json({ error: 'Bridge has no valid USRP UDP ports configured' });
      return;
    }

    req.setTimeout(0);
    res.setTimeout(0);

    const child = spawn('python3', ['-u', '-c', USRP_AUDIO_TAP_PYTHON, ...ports], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let headersSent = false;
    let settled = false;
    let stderrBuf = '';

    const beginStream = () => {
      if (headersSent || res.writableEnded) return;
      headersSent = true;
      settled = true;
      req.socket?.setNoDelay(true);
      res.socket?.setNoDelay(true);
      res.setHeader('Content-Type', 'application/octet-stream');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('X-Accel-Buffering', 'no');
      res.setHeader('X-Audio-Format', 'pcm_s16le');
      res.setHeader('X-Audio-Sample-Rate', '8000');
      res.setHeader('X-Audio-Source', 'live-usrp-tap');
      res.setHeader('X-Audio-Ports', ports.join(','));
      res.flushHeaders();
      // Send a single 20ms silent sync frame so browser/proxy streaming fetch resolves immediately
      res.write(Buffer.alloc(320));
    };

    const failBeforeStream = (message: string) => {
      if (settled || res.writableEnded) return;
      settled = true;
      if (!headersSent) {
        res.status(503).json({ error: message });
      } else {
        res.end();
      }
    };

    const readyTimer = setTimeout(() => {
      if (!settled && !child.killed) {
        beginStream();
      }
    }, 1500);

    child.stdout.on('data', (chunk: Buffer) => {
      if (!headersSent) {
        clearTimeout(readyTimer);
        beginStream();
      }
      updateLiveTapTelemetryFromPcm(bridge.id, chunk);
      if (!res.writableEnded) {
        res.write(chunk);
      }
    });

    child.stderr.on('data', (chunk: Buffer) => {
      const text = chunk.toString('utf8');
      for (const rawLine of text.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line) continue;
        if (line === 'READY') {
          if (!headersSent) {
            clearTimeout(readyTimer);
            beginStream();
          }
          continue;
        }
        if (line.startsWith('FIRST_PKT ')) {
          appendLog(
            getAnalogBridgeUnitName(bridge),
            'INFO',
            `Audio Monitor captured USRP voice stream (${line.slice(10)})`
          );
          continue;
        }
        stderrBuf += `${line}\n`;
      }
    });

    child.on('error', (err) => {
      clearTimeout(readyTimer);
      const msg =
        (err as NodeJS.ErrnoException).code === 'ENOENT'
          ? 'python3 is not installed on the host. Run: sudo apt-get install -y python3'
          : `USRP audio tap failed to start: ${err.message}`;
      appendLog(getAnalogBridgeUnitName(bridge), 'WARN', msg);
      failBeforeStream(msg);
    });

    child.on('close', (code) => {
      clearTimeout(readyTimer);
      const errText = stderrBuf.trim();
      if (code && code !== 0 && errText) {
        appendLog(
          getAnalogBridgeUnitName(bridge),
          'WARN',
          `USRP audio tap exited (${code}): ${errText.slice(0, 220)}`
        );
      }
      if (!headersSent) {
        const isPermError = /PermissionError|Operation not permitted/i.test(errText);
        failBeforeStream(
          isPermError
            ? 'Live USRP audio monitoring requires root (CAP_NET_RAW) on Debian 13 (dvswitch-webgui.service).'
            : errText
            ? `USRP audio tap exited (${code ?? 1}): ${errText.slice(0, 180)}`
            : `USRP audio tap exited unexpectedly (code ${code ?? 1}).`
        );
      } else if (!res.writableEnded) {
        res.end();
      }
    });

    req.on('close', () => {
      clearTimeout(readyTimer);
      if (!child.killed) {
        child.kill('SIGTERM');
      }
    });
  });

  // --------------------------------------------------------------------------
  // Live Audio Monitor PTT Transmit (Workstation Mic via Spacebar / QX18B via F2)
  // Paces 8kHz 16-bit s16le PCM frames into 352-byte USRP UDP packets (20ms/frame)
  // targeted to Analog_Bridge [USRP] rxPort with dead-man watchdog & 180s TX timeout.
  // --------------------------------------------------------------------------
  const USRP_FRAME_PCM_BYTES = 320; // 160 samples * 2 bytes = 20ms @ 8kHz
  const MAX_USRP_TX_QUEUE_FRAMES = 20; // Cap latency at ~400ms
  const MAX_USRP_TX_DURATION_MS = 180_000;

  const buildUsrpVoicePacket = (seq: number, keyup: boolean, pcm320?: Buffer): Buffer => {
    const pkt = Buffer.alloc(352);
    pkt.write('USRP', 0, 4, 'ascii');
    pkt.writeUInt32BE(seq >>> 0, 4);
    pkt.writeUInt32BE(0, 8);
    pkt.writeUInt32BE(keyup ? 1 : 0, 12);
    pkt.writeUInt32BE(0, 16); // talkgroup=0 matches chan_usrp so Analog_Bridge applies active txTg
    pkt.writeUInt32BE(0, 20); // USRP_TYPE_VOICE
    pkt.writeUInt32BE(0, 24);
    pkt.writeUInt32BE(0, 28);
    if (keyup && pcm320 && pcm320.length > 0) {
      pcm320.copy(pkt, 32, 0, Math.min(USRP_FRAME_PCM_BYTES, pcm320.length));
    }
    return pkt;
  };

  const stopUsrpTxSession = (bridgeId: string, reason?: string) => {
    const sess = activeUsrpTxSessions.get(bridgeId);
    if (!sess) return;
    if (sess.pacerTimer) {
      clearInterval(sess.pacerTimer);
      sess.pacerTimer = null;
    }
    if (sess.watchdogTimer) {
      clearTimeout(sess.watchdogTimer);
      sess.watchdogTimer = null;
    }
    if (sess.hostProc && !sess.hostProc.killed) {
      try {
        sess.hostProc.kill('SIGTERM');
      } catch {
        // Non-fatal
      }
      sess.hostProc = null;
    }
    const wasKeyed = sess.keyed;
    sess.keyed = false;
    sess.queue = [];
    sess.remainder = Buffer.alloc(0);

    const sock = sess.socket;
    sess.socket = null;
    activeUsrpTxSessions.delete(bridgeId);

    if (wasKeyed && sock && Number.isInteger(sess.rxPort) && sess.rxPort > 0 && sess.rxPort <= 65535) {
      // Emit 5 unkey EOT USRP packets (20ms apart) so both Analog_Bridge and local ASL3 chan_usrp cleanly unkey
      let count = 0;
      const sendUnkey = () => {
        if (count >= 5) {
          try {
            sock.close();
          } catch {
            // Ignore
          }
          return;
        }
        sess.seq = (sess.seq + 1) >>> 0;
        const pkt = buildUsrpVoicePacket(sess.seq, false);
        sock.send(pkt, 0, pkt.length, sess.rxPort, '127.0.0.1', () => {});
        if (sess.aslRxPort) {
          sock.send(pkt, 0, pkt.length, sess.aslRxPort, '127.0.0.1', () => {});
        }
        count += 1;
        setTimeout(sendUnkey, 20);
      };
      sendUnkey();
    } else if (sock) {
      try {
        sock.close();
      } catch {
        // Ignore
      }
    }

    const bridge = state.bridges.find((b) => b.id === bridgeId);
    if (wasKeyed && bridge) {
      const peakDb =
        sess.peakSample > 0
          ? `${(20 * Math.log10(sess.peakSample / 32768)).toFixed(1)} dBFS`
          : 'silent (no PCM audio received)';
      appendLog(
        getAnalogBridgeUnitName(bridge),
        sess.receivedBytes === 0 || sess.peakSample === 0 ? 'WARN' : 'INFO',
        `Audio Monitor PTT released (${sess.source === 'qx18b' ? 'QX18B F2' : 'Workstation Mic Spacebar'}) · ${sess.receivedFrames} frames (${sess.receivedBytes} B, peak ${peakDb})${reason ? ` · ${reason}` : ''}`
      );
    }
  };

  const getOrCreateUsrpTxSession = (
    bridge: BridgeConfig,
    source: 'mic' | 'qx18b'
  ): ActiveUsrpTxSession => {
    const aslRxPort =
      isLocalAslBridge(bridge) &&
      Number.isInteger(bridge.usrpTxPort) &&
      bridge.usrpTxPort > 0 &&
      bridge.usrpTxPort <= 65535 &&
      bridge.usrpTxPort !== bridge.usrpRxPort
        ? bridge.usrpTxPort
        : null;

    let sess = activeUsrpTxSessions.get(bridge.id);
    if (sess && sess.rxPort === bridge.usrpRxPort && sess.aslRxPort === aslRxPort) {
      sess.source = source;
      return sess;
    }
    if (sess) {
      stopUsrpTxSession(bridge.id, 'port changed');
    }

    const txIdentity = resolveStationTxIdentity(state.station, bridge);
    const sock = dgram.createSocket('udp4');
    sess = {
      bridgeId: bridge.id,
      rxPort: bridge.usrpRxPort,
      aslRxPort,
      callsign: txIdentity.callsign,
      subscriberId: txIdentity.idStr,
      idLabel: txIdentity.idLabel,
      seq: (usrpKerchunkSeq + 1) >>> 0,
      keyed: true,
      keyedAt: Date.now(),
      source,
      queue: [],
      remainder: Buffer.alloc(0),
      socket: sock,
      pacerTimer: null,
      watchdogTimer: null,
      hostProc: null,
      receivedBytes: 0,
      receivedFrames: 0,
      peakSample: 0,
    };

    // Send DVSwitch USRP_TYPE_TEXT (TLV_TAG_SET_INFO) before voice frames so Analog_Bridge stamps
    // our Station Identity callsign + DMR/CCS7 ID (or NXDN ID for NXDN) instead of stale/fallback IDs.
    if (
      hostEnv.mode === 'live-debian' &&
      !bridge.id.startsWith('analog-reflector-asl-') &&
      !bridge.id.startsWith('local-asl-usrp-') &&
      txIdentity.idNum > 0
    ) {
      sess.seq = (sess.seq + 1) >>> 0;
      usrpKerchunkSeq = sess.seq;
      const metaPkt = buildUsrpSetInfoPacket(sess.seq, txIdentity.idNum, txIdentity.callsign);
      sock.send(metaPkt, 0, metaPkt.length, sess.rxPort, '127.0.0.1', () => {});
    }

    sess.pacerTimer = setInterval(() => {
      if (!sess || !sess.keyed || !sess.socket) return;
      if (Date.now() - sess.keyedAt >= MAX_USRP_TX_DURATION_MS) {
        stopUsrpTxSession(bridge.id, '180s TX timeout reached');
        return;
      }
      const frame = sess.queue.shift() ?? Buffer.alloc(USRP_FRAME_PCM_BYTES);
      sess.seq = (sess.seq + 1) >>> 0;
      usrpKerchunkSeq = sess.seq;
      const pkt = buildUsrpVoicePacket(sess.seq, true, frame);
      if (hostEnv.mode === 'live-debian') {
        sess.socket.send(pkt, 0, pkt.length, sess.rxPort, '127.0.0.1', () => {});
        if (sess.aslRxPort) {
          sess.socket.send(pkt, 0, pkt.length, sess.aslRxPort, '127.0.0.1', () => {});
        }
      }
      updateLiveTapTelemetryFromPcm(bridge.id, frame, 'tx');
      if (
        bridge.id.startsWith('analog-reflector-') ||
        bridge.endpointType === 'Analog_Reflector'
      ) {
        updateLiveTapTelemetryFromPcm('analog-reflector', frame, 'tx');
      }
    }, 20);

    activeUsrpTxSessions.set(bridge.id, sess);
    appendLog(
      getAnalogBridgeUnitName(bridge),
      'INFO',
      `Audio Monitor PTT keyed as ${txIdentity.callsign} (${txIdentity.idLabel} ${txIdentity.idStr}) (${source === 'qx18b' ? 'QX18B F2' : 'Workstation Mic Spacebar'}) → 127.0.0.1:${bridge.usrpRxPort}${aslRxPort ? ` & ASL3 127.0.0.1:${aslRxPort}` : ''}`
    );
    return sess;
  };

  const enqueuePcmToUsrpTxSession = (sess: ActiveUsrpTxSession, pcm: Buffer) => {
    if (!pcm || pcm.length === 0) return;
    sess.receivedBytes += pcm.length;
    const samplePairs = Math.floor(pcm.length / 2);
    for (let i = 0; i < samplePairs; i++) {
      const absVal = Math.abs(pcm.readInt16LE(i * 2));
      if (absVal > sess.peakSample) sess.peakSample = absVal;
    }
    const combined = sess.remainder.length > 0 ? Buffer.concat([sess.remainder, pcm]) : pcm;
    let offset = 0;
    while (offset + USRP_FRAME_PCM_BYTES <= combined.length) {
      const frame = Buffer.from(combined.subarray(offset, offset + USRP_FRAME_PCM_BYTES));
      sess.queue.push(frame);
      sess.receivedFrames += 1;
      if (sess.queue.length > MAX_USRP_TX_QUEUE_FRAMES) {
        sess.queue.shift();
      }
      offset += USRP_FRAME_PCM_BYTES;
    }
    sess.remainder =
      offset < combined.length ? Buffer.from(combined.subarray(offset)) : Buffer.alloc(0);
  };

  const armUsrpTxWatchdog = (sess: ActiveUsrpTxSession, timeoutMs = 1500) => {
    if (sess.watchdogTimer) clearTimeout(sess.watchdogTimer);
    sess.watchdogTimer = setTimeout(() => {
      stopUsrpTxSession(sess.bridgeId, 'idle watchdog');
    }, timeoutMs);
  };

  app.post(
    '/api/bridges/:id/usrp-tx',
    express.raw({ type: () => true, limit: '256kb' }),
    (req, res) => {
      const bridge = state.bridges.find((b) => b.id === req.params.id);
      if (!bridge) {
        res.status(404).json({ error: 'Bridge not found' });
        return;
      }
      if (!bridge.enabled) {
        stopUsrpTxSession(bridge.id);
        res.status(409).json({ error: 'Bridge is disabled. Enable it before transmitting.' });
        return;
      }
      if (!Number.isInteger(bridge.usrpRxPort) || bridge.usrpRxPort <= 0 || bridge.usrpRxPort > 65535) {
        res.status(400).json({ error: 'Bridge has no valid USRP RX port configured.' });
        return;
      }

      const pttHeader = String(req.headers['x-usrp-ptt'] ?? '1').trim();
      const sourceHeader =
        String(req.headers['x-usrp-source'] ?? 'mic').trim().toLowerCase() === 'qx18b'
          ? 'qx18b'
          : 'mic';

      if (pttHeader === '0' || pttHeader === 'false') {
        stopUsrpTxSession(bridge.id);
        res.json({ ok: true, keyed: false });
        return;
      }

      const sess = getOrCreateUsrpTxSession(bridge, sourceHeader);
      const rawBuf = Buffer.isBuffer(req.body)
        ? req.body
        : req.body instanceof Uint8Array
        ? Buffer.from(req.body)
        : Buffer.alloc(0);
      if (rawBuf.length > 0) {
        enqueuePcmToUsrpTxSession(sess, rawBuf);
      }
      armUsrpTxWatchdog(sess, 1500);
      touchWebPyucActivity(`Active USRP TX (${bridge.name})`);
      res.json({
        ok: true,
        keyed: true,
        queuedFrames: sess.queue.length,
        receivedBytes: sess.receivedBytes,
        peakSample: sess.peakSample,
        mode: hostEnv.mode,
      });
    }
  );

  // Direct USRP RX audio stream & PTT transmit for standalone/unused local AllStarLink USRP nodes (Web pyUC)
  const resolveLocalAslUsrpNode = (rawNodeNumber: string) => {
    const cleanNode = String(rawNodeNumber ?? '').replace(/\D/g, '').slice(0, 7);
    if (!cleanNode) return null;
    const node =
      getAllStarNodes(state.allstar).find(
        (n) => n.nodeNumber.replace(/\D/g, '') === cleanNode
      ) ?? null;
    if (!node) return null;

    let aslListenPort = Number(node.usrpRxPort || 0);
    let aslEmitPort = Number(node.usrpTxPort || 0);

    // Fallback: inspect live Asterisk rpt.conf / rpt.d/*.conf if ports are not set in state yet
    if (
      node.rxChannel === 'usrp' &&
      (!Number.isInteger(aslListenPort) || aslListenPort <= 0 || !Number.isInteger(aslEmitPort) || aslEmitPort <= 0)
    ) {
      const rptFiles = ['/etc/asterisk/rpt.conf'];
      try {
        if (fs.existsSync('/etc/asterisk/rpt.d')) {
          for (const f of fs.readdirSync('/etc/asterisk/rpt.d')) {
            if (f.endsWith('.conf')) rptFiles.push(path.join('/etc/asterisk/rpt.d', f));
          }
        }
      } catch {
        // Non-fatal
      }
      for (const filePath of rptFiles) {
        try {
          if (!fs.existsSync(filePath)) continue;
          const content = fs.readFileSync(filePath, 'utf8');
          const stanzaMatch = content.match(
            new RegExp(`\\[${cleanNode}\\](?:\\([^\\]]*\\))?([\\s\\S]*?)(?=\\n\\[|$)`)
          );
          if (!stanzaMatch) continue;
          const rxChMatch = stanzaMatch[1].match(
            /^\s*rxchannel\s*=\s*USRP\/[^:\s]+:(\d+):(\d+)/im
          );
          if (rxChMatch) {
            // In Asterisk chan_usrp: rxchannel = USRP/<host>:<txPort>:<rxPort>
            if (!aslEmitPort) aslEmitPort = Number(rxChMatch[1]);
            if (!aslListenPort) aslListenPort = Number(rxChMatch[2]);
            break;
          }
        } catch {
          // Non-fatal
        }
      }
    }

    const hasValidUsrp =
      node.rxChannel === 'usrp' &&
      Number.isInteger(aslListenPort) &&
      aslListenPort > 0 &&
      aslListenPort <= 65535;

    const syntheticBridge: BridgeConfig = {
      id: `local-asl-usrp-${cleanNode}`,
      name: node.label?.trim() ? `ASL ${cleanNode} (${node.label.trim()})` : `AllStarLink Node ${cleanNode}`,
      instanceSlug: `local_asl_${cleanNode}`,
      mode: 'DMR',
      enabled: true,
      endpointType: 'AllStar USRP',
      // Use 'remote' so getOrCreateUsrpTxSession sends TX packets strictly to 127.0.0.1:aslListenPort
      aslTargetMode: 'remote',
      aslNodeNumber: cleanNode,
      usrpHost: '127.0.0.1',
      usrpTxPort: Number.isInteger(aslEmitPort) && aslEmitPort > 0 ? aslEmitPort : aslListenPort,
      usrpRxPort: aslListenPort,
      tlvTxPort: 31100,
      tlvRxPort: 31103,
      masterAddress: '127.0.0.1',
      masterPort: 4569,
      masterPassword: '',
      talkgroup: cleanNode,
      talkgroupLabel: node.label?.trim() || `ASL Node ${cleanNode}`,
      timeslot: 2,
      colorCode: 1,
      ambeMode: 'DMR',
      vocoderEngine: 'md380-emu',
      vocoderDevice: '/dev/ttyUSB0',
      vocoderPort: 2470,
      usrpAudioMode: 'AUDIO_USE_AGC',
      tlvAudioMode: 'AUDIO_UNITY',
      rxAudioGain: 0,
      txAudioGain: 0,
      agcEnabled: true,
      jitterBufferMs: 60,
      minTxTimeMs: 2500,
    };

    const tapPorts = Array.from(new Set([aslEmitPort, aslListenPort]))
      .filter((p) => Number.isInteger(p) && p > 0 && p <= 65535)
      .map(String);

    return { cleanNode, node, hasValidUsrp, aslListenPort, aslEmitPort, syntheticBridge, tapPorts };
  };

  app.get('/api/allstar/nodes/:nodeNumber/audio-stream', (req, res) => {
    const resolved = resolveLocalAslUsrpNode(req.params.nodeNumber);
    if (!resolved) {
      res.status(404).json({ error: 'Local AllStarLink node not found.' });
      return;
    }
    if (!resolved.hasValidUsrp || resolved.tapPorts.length === 0) {
      res.status(400).json({
        error: `Node ${resolved.cleanNode} uses "${resolved.node.rxChannel}" instead of USRP. Configure rxchannel = USRP on this node to stream browser audio.`,
      });
      return;
    }
    if (process.platform !== 'linux') {
      res.status(503).json({
        error:
          'Live USRP audio monitoring requires running on your Linux Debian 13 host (dvswitch-webgui.service).',
      });
      return;
    }

    req.setTimeout(0);
    res.setTimeout(0);

    const child = spawn('python3', ['-u', '-c', USRP_AUDIO_TAP_PYTHON, ...resolved.tapPorts], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let headersSent = false;
    let settled = false;
    let stderrBuf = '';

    const beginStream = () => {
      if (headersSent || res.writableEnded) return;
      headersSent = true;
      settled = true;
      req.socket?.setNoDelay(true);
      res.socket?.setNoDelay(true);
      res.setHeader('Content-Type', 'application/octet-stream');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('X-Accel-Buffering', 'no');
      res.setHeader('X-Audio-Format', 'pcm_s16le');
      res.setHeader('X-Audio-Sample-Rate', '8000');
      res.setHeader('X-Audio-Source', 'live-usrp-tap');
      res.setHeader('X-Audio-Ports', resolved.tapPorts.join(','));
      res.flushHeaders();
      res.write(Buffer.alloc(320));
    };

    const failBeforeStream = (message: string) => {
      if (settled || res.writableEnded) return;
      settled = true;
      if (!headersSent) {
        res.status(503).json({ error: message });
      } else {
        res.end();
      }
    };

    const readyTimer = setTimeout(() => {
      if (!settled && !child.killed) beginStream();
    }, 1500);

    let lastRxActivityTouchMs = 0;
    child.stdout.on('data', (chunk: Buffer) => {
      if (!headersSent) {
        clearTimeout(readyTimer);
        beginStream();
      }
      // Detect non-silent RX audio energy to keep Web pyUC inactivity timer alive during live QSOs
      const nowMs = Date.now();
      if (nowMs - lastRxActivityTouchMs >= 3000 && chunk.length >= 32) {
        let maxAbs = 0;
        for (let i = 0; i + 1 < Math.min(chunk.length, 640); i += 16) {
          const sample = Math.abs(chunk.readInt16LE(i));
          if (sample > maxAbs) maxAbs = sample;
        }
        if (maxAbs >= 180) {
          lastRxActivityTouchMs = nowMs;
          touchWebPyucActivity(`Active RX audio on ASL Node ${resolved.cleanNode}`);
        }
      }
      if (!res.writableEnded) {
        res.write(chunk);
      }
    });

    child.stderr.on('data', (chunk: Buffer) => {
      const text = chunk.toString('utf8');
      for (const rawLine of text.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line) continue;
        if (line === 'READY') {
          if (!headersSent) {
            clearTimeout(readyTimer);
            beginStream();
          }
          continue;
        }
        if (line.startsWith('FIRST_PKT ')) {
          appendLog(
            'asterisk.service',
            'INFO',
            `Web pyUC captured USRP voice stream on ASL Node ${resolved.cleanNode} (${line.slice(10)})`
          );
          continue;
        }
        stderrBuf += `${line}\n`;
      }
    });

    child.on('error', (err) => {
      clearTimeout(readyTimer);
      const msg =
        (err as NodeJS.ErrnoException).code === 'ENOENT'
          ? 'python3 is not installed on the host. Run: sudo apt-get install -y python3'
          : `USRP audio tap failed to start: ${err.message}`;
      appendLog('asterisk.service', 'WARN', msg);
      failBeforeStream(msg);
    });

    child.on('close', (code) => {
      clearTimeout(readyTimer);
      const errText = stderrBuf.trim();
      if (!headersSent) {
        const isPermError = /PermissionError|Operation not permitted/i.test(errText);
        failBeforeStream(
          isPermError
            ? 'Live USRP audio monitoring requires root (CAP_NET_RAW) on Debian 13 (dvswitch-webgui.service).'
            : errText
            ? `USRP audio tap exited (${code ?? 1}): ${errText.slice(0, 180)}`
            : `USRP audio tap exited unexpectedly (code ${code ?? 1}).`
        );
      } else if (!res.writableEnded) {
        res.end();
      }
    });

    req.on('close', () => {
      clearTimeout(readyTimer);
      if (!child.killed) {
        child.kill('SIGTERM');
      }
    });
  });

  app.post(
    '/api/allstar/nodes/:nodeNumber/usrp-tx',
    express.raw({ type: () => true, limit: '256kb' }),
    (req, res) => {
      const resolved = resolveLocalAslUsrpNode(req.params.nodeNumber);
      if (!resolved) {
        res.status(404).json({ error: 'Local AllStarLink node not found.' });
        return;
      }
      if (!resolved.hasValidUsrp) {
        res.status(400).json({
          error: `Node ${resolved.cleanNode} uses "${resolved.node.rxChannel}" instead of USRP. Configure rxchannel = USRP on this node for browser PTT transmit.`,
        });
        return;
      }

      const pttHeader = String(req.headers['x-usrp-ptt'] ?? '1').trim();
      const sourceHeader =
        String(req.headers['x-usrp-source'] ?? 'mic').trim().toLowerCase() === 'qx18b'
          ? 'qx18b'
          : 'mic';

      if (pttHeader === '0' || pttHeader === 'false') {
        stopUsrpTxSession(resolved.syntheticBridge.id);
        res.json({ ok: true, keyed: false });
        return;
      }

      const sess = getOrCreateUsrpTxSession(resolved.syntheticBridge, sourceHeader);
      const rawBuf = Buffer.isBuffer(req.body)
        ? req.body
        : req.body instanceof Uint8Array
        ? Buffer.from(req.body)
        : Buffer.alloc(0);
      if (rawBuf.length > 0) {
        enqueuePcmToUsrpTxSession(sess, rawBuf);
      }
      armUsrpTxWatchdog(sess, 1500);
      touchWebPyucActivity(`Active USRP TX on ASL Node ${resolved.cleanNode}`);
      res.json({
        ok: true,
        keyed: true,
        nodeNumber: resolved.cleanNode,
        queuedFrames: sess.queue.length,
        receivedBytes: sess.receivedBytes,
        peakSample: sess.peakSample,
        mode: hostEnv.mode,
      });
    }
  );

  // ============================================================================
  // Dedicated Service Group & 10-Minute Inactivity Watchdog for Web pyUC
  // (100% Decoupled from Analog_Bridge Cross-Mode @<slug> Instances)
  // ============================================================================
  const WEB_PYUC_START_ORDER = [
    'md380-emu@web_pyuc.service',
    'ysfgateway.service',
    'p25gateway.service',
    'nxdngateway.service',
    'mmdvm_bridge.service',
    'analog_bridge.service',
    'analog_reflector.service',
  ] as const;

  const WEB_PYUC_STOP_ORDER = [
    'analog_reflector.service',
    'analog_bridge.service',
    'mmdvm_bridge.service',
    'ysfgateway.service',
    'p25gateway.service',
    'nxdngateway.service',
    'md380-emu@web_pyuc.service',
  ] as const;

  const webPyucGroupState: {
    active: boolean;
    managedByWatchdog: boolean;
    startedAtMs: number | null;
    lastActivityAtMs: number | null;
    lastActivityReason: string | null;
    lastAutoStoppedAt: string | null;
    lastStopReason: string | null;
    transitioning: boolean;
  } = {
    active: false,
    managedByWatchdog: false,
    startedAtMs: null,
    lastActivityAtMs: null,
    lastActivityReason: null,
    lastAutoStoppedAt: null,
    lastStopReason: null,
    transitioning: false,
  };

  let webPyucStatusLastRefreshMs = 0;
  let webPyucStatusInFlight: Promise<void> | null = null;

  // Fast targeted systemctl status check for ONLY the 7 Web pyUC units (2.5s TTL + singleflight dedupe)
  async function refreshWebPyucSystemdUnits(force = false): Promise<void> {
    if (hostEnv.mode !== 'live-debian') return;
    const now = Date.now();
    if (!force && now - webPyucStatusLastRefreshMs < 2500) return;
    if (webPyucStatusInFlight) {
      await webPyucStatusInFlight;
      return;
    }
    webPyucStatusInFlight = (async () => {
      try {
        const { stdout } = await execFileAsync(
          'systemctl',
          [
            'show',
            '--property=Id,LoadState,ActiveState,SubState,MainPID,MemoryCurrent,ActiveEnterTimestampMonotonic',
            ...WEB_PYUC_SERVICE_GROUP_UNITS,
          ],
          { timeout: 4000 }
        );
        const blocks = stdout.trim().split(/\n\n+/);
        const monoNowSec = os.uptime();
        for (const block of blocks) {
          const props = new Map<string, string>();
          for (const line of block.split('\n')) {
            const idx = line.indexOf('=');
            if (idx > 0) props.set(line.slice(0, idx), line.slice(idx + 1));
          }
          const id = props.get('Id');
          if (!id) continue;
          const svc = state.services.find((s) => s.unit === id);
          if (!svc) continue;
          const loadState = props.get('LoadState') ?? '';
          const subState = props.get('SubState') ?? '';
          const activeState = props.get('ActiveState') ?? 'inactive';
          svc.loadState = loadState || undefined;
          svc.subState = subState || undefined;
          const pid = Number(props.get('MainPID') ?? 0);
          const validPid = Number.isFinite(pid) && pid > 0 ? pid : null;
          if (
            (activeState === 'active' && subState !== 'exited' && subState !== 'dead') ||
            activeState === 'reloading'
          ) {
            svc.status = 'running';
            svc.pid = validPid;
            const memBytes = Number(props.get('MemoryCurrent') ?? 0);
            svc.memoryMb =
              Number.isFinite(memBytes) && memBytes > 0 && memBytes < 1e14
                ? Number((memBytes / (1024 * 1024)).toFixed(1))
                : 0;
            const enterUsec = Number(props.get('ActiveEnterTimestampMonotonic') ?? 0);
            svc.uptimeSec =
              Number.isFinite(enterUsec) && enterUsec > 0
                ? Math.max(1, Math.floor(monoNowSec - enterUsec / 1_000_000))
                : 0;
          } else if (
            activeState === 'failed' ||
            (activeState === 'activating' && subState === 'auto-restart')
          ) {
            svc.status = 'error';
            svc.pid = null;
            svc.memoryMb = 0;
            svc.cpuPct = 0;
            svc.uptimeSec = 0;
          } else if (activeState === 'activating') {
            svc.status = 'restarting';
            svc.pid = validPid;
            svc.memoryMb = 0;
            svc.cpuPct = 0;
            svc.uptimeSec = 0;
          } else {
            svc.status = 'stopped';
            svc.pid = null;
            svc.memoryMb = 0;
            svc.cpuPct = 0;
            svc.uptimeSec = 0;
          }
        }
        webPyucStatusLastRefreshMs = Date.now();
      } catch {
        // Ignore transient systemctl errors
      } finally {
        webPyucStatusInFlight = null;
      }
    })();
    await webPyucStatusInFlight;
  }

  function findWebPyucAbInfoFile(
    pyucCfg: WebPyucConfig,
    pyucPorts: ReturnType<typeof getWebPyucStackPorts>
  ): string | null {
    // Analog_Bridge.ini uses: [USRP] txPort = aslRxPort (32801), rxPort = aslTxPort (34801)
    const abUsrpTxPort = pyucCfg.usrpRxPort || WEB_PYUC_USRP_RX_PORT;
    const abUsrpRxPort = pyucCfg.usrpTxPort || WEB_PYUC_USRP_TX_PORT;
    const modeKey =
      pyucCfg.activeMode === 'YSF'
        ? 'ysf'
        : pyucCfg.activeMode === 'P25'
        ? 'p25'
        : pyucCfg.activeMode === 'NXDN'
        ? 'nxdn'
        : pyucCfg.activeMode === 'DSTAR'
        ? 'dstar'
        : 'dmr';
    const allWebTlvPorts = new Set<number>([
      pyucPorts[modeKey].tlvRx,
      pyucPorts[modeKey].tlvTx,
      pyucPorts.dmr.tlvRx,
      pyucPorts.dmr.tlvTx,
      pyucPorts.ysf.tlvRx,
      pyucPorts.ysf.tlvTx,
      pyucPorts.p25.tlvRx,
      pyucPorts.p25.tlvTx,
      pyucPorts.nxdn.tlvRx,
      pyucPorts.nxdn.tlvTx,
      pyucPorts.dstar.tlvRx,
      pyucPorts.dstar.tlvTx,
    ]);
    const directCandidates = [
      `/tmp/ABInfo_${abUsrpTxPort}.json`,
      `/tmp/ABInfo_${abUsrpRxPort}.json`,
      `/tmp/ABInfo_${pyucPorts[modeKey].tlvTx}.json`,
      `/tmp/ABInfo_${pyucPorts[modeKey].tlvRx}.json`,
      `/tmp/ABInfo_${pyucPorts.dmr.tlvTx}.json`,
      `/tmp/ABInfo_${pyucPorts.dmr.tlvRx}.json`,
    ];
    for (const candidate of directCandidates) {
      if (fs.existsSync(candidate)) return candidate;
    }
    try {
      const tmpFiles = fs.readdirSync('/tmp').filter((f) => /^ABInfo_.*\.json$/i.test(f));
      for (const file of tmpFiles) {
        const fullPath = path.join('/tmp', file);
        try {
          const parsed = JSON.parse(fs.readFileSync(fullPath, 'utf8')) as {
            tlv?: { tx_port?: number | string; rx_port?: number | string };
            usrp?: { tx_port?: number | string; rx_port?: number | string };
          };
          const usrpTx = Number(parsed?.usrp?.tx_port);
          const usrpRx = Number(parsed?.usrp?.rx_port);
          const tlvTx = Number(parsed?.tlv?.tx_port);
          const tlvRx = Number(parsed?.tlv?.rx_port);
          if (
            usrpTx === abUsrpTxPort ||
            usrpRx === abUsrpRxPort ||
            allWebTlvPorts.has(tlvTx) ||
            allWebTlvPorts.has(tlvRx)
          ) {
            return fullPath;
          }
        } catch {
          // Ignore malformed ABInfo JSON
        }
      }
    } catch {
      // Non-fatal
    }
    return null;
  }

  function getWebPyucMemberUnitsSnapshot(): WebPyucServiceGroupUnitStatus[] {
    return WEB_PYUC_SERVICE_GROUP_UNITS.map((unit) => {
      const svc = state.services.find((s) => s.unit === unit);
      const meta = WEB_PYUC_SERVICE_GROUP_META[unit];
      return {
        unit,
        label: meta.label,
        shortLabel: meta.shortLabel,
        status: svc ? svc.status : 'stopped',
        loadState: svc?.loadState,
        uptimeSec: svc?.uptimeSec ?? 0,
        memoryMb: svc?.memoryMb ?? 0,
        pid: svc?.pid ?? undefined,
      };
    });
  }

  function touchWebPyucActivity(reason: string): void {
    if (IS_DEMO_MODE) return;
    if (!webPyucGroupState.managedByWatchdog || !webPyucGroupState.active) return;
    const now = Date.now();
    webPyucGroupState.lastActivityAtMs = now;
    webPyucGroupState.lastActivityReason = reason.slice(0, 120);
  }

  function buildWebPyucSyntheticTarget(): {
    config: WebPyucConfig;
    syntheticBridge: BridgeConfig;
    tapPorts: string[];
  } {
    const pyucCfg = sanitizeWebPyucConfig(state.webPyuc);
    const pyucNode = getAllStarNodes(state.allstar).find((n) =>
      isWebPyucManagedNode(n, pyucCfg.aslNodeNumber)
    );
    const aslTxPort = Number(pyucNode?.usrpTxPort || pyucCfg.usrpTxPort || WEB_PYUC_USRP_TX_PORT);
    const aslRxPort = Number(pyucNode?.usrpRxPort || pyucCfg.usrpRxPort || WEB_PYUC_USRP_RX_PORT);
    const pyucPorts = getWebPyucStackPorts(state.bridges);
    const isAslMode = pyucCfg.activeMode === 'ASL';
    const resolvedDigitalMode = pyucCfg.activeMode === 'ASL' ? 'DMR' : pyucCfg.activeMode;
    const resolvedDmrId = resolveWebPyucDmrId(state.station, pyucCfg);
    const resolvedRepeaterId = resolveWebPyucRepeaterId(state.station, pyucCfg);
    const resolvedRepeaterSuffix = resolvedRepeaterId.slice(-2);
    const resolvedFreqs = resolveWebPyucFrequencies(pyucCfg, state.bridges, state.station);

    const syntheticBridge: BridgeConfig = {
      id: 'web-pyuc',
      name: `Web pyUC (ASL3 Node ${pyucCfg.aslNodeNumber})`,
      instanceSlug: 'web_pyuc',
      mode: resolvedDigitalMode,
      enabled: true,
      endpointType: 'AllStar USRP',
      // In ASL mode, send browser TX solely to Asterisk's listen port (aslRxPort=32801).
      // In digital modes, Analog_Bridge listens on aslTxPort (34801) and transmits to Asterisk on aslRxPort (32801),
      // so usrpRxPort=aslTxPort (Analog_Bridge RX) and usrpTxPort=aslRxPort (Analog_Bridge TX / Asterisk RX).
      aslTargetMode: isAslMode ? 'remote' : 'local',
      aslNodeNumber: pyucCfg.aslNodeNumber,
      usrpHost: '127.0.0.1',
      usrpTxPort: isAslMode ? aslTxPort : aslRxPort,
      usrpRxPort: isAslMode ? aslRxPort : aslTxPort,
      tlvTxPort: pyucPorts.dmr.tlvRx,
      tlvRxPort: pyucPorts.dmr.tlvTx,
      masterAddress: pyucCfg.dmrMasterAddress,
      masterPort: pyucCfg.dmrMasterPort,
      masterPassword: pyucCfg.dmrMasterPassword,
      talkgroup: pyucCfg.activeTalkgroup,
      talkgroupLabel: pyucCfg.activeTalkgroupLabel,
      timeslot: pyucCfg.dmrTimeslot,
      colorCode: pyucCfg.dmrColorCode,
      ambeMode: resolvedDigitalMode,
      vocoderEngine: pyucCfg.vocoderEngine === 'ambe-server' ? 'ambe3000-server' : pyucCfg.vocoderEngine,
      vocoderDevice: '/dev/ttyUSB0',
      vocoderPort: pyucCfg.vocoderPort,
      rxFrequency: resolvedFreqs.rxFrequency,
      txFrequency: resolvedFreqs.txFrequency,
      usrpAudioMode: 'AUDIO_USE_AGC',
      tlvAudioMode: 'AUDIO_UNITY',
      rxAudioGain: pyucCfg.rxAudioGain,
      txAudioGain: pyucCfg.txAudioGain,
      agcEnabled: true,
      jitterBufferMs: 60,
      minTxTimeMs: 2500,
      callsignOverride: pyucCfg.callsignOverride || undefined,
      dmrIdOverride: resolvedDmrId,
      repeaterSuffixOverride: resolvedRepeaterSuffix,
    };

    const tapPorts = Array.from(new Set([aslTxPort, aslRxPort]))
      .filter((p) => Number.isInteger(p) && p >= 1024 && p <= 65535)
      .map(String);

    return { config: pyucCfg, syntheticBridge, tapPorts };
  }

  function getWebPyucServiceGroupStatus(): WebPyucServiceGroupStatus {
    const units = getWebPyucMemberUnitsSnapshot();
    const installedUnits = units.filter((u) => u.loadState !== 'not-found');
    const runningCount = installedUnits.filter((u) => u.status === 'running').length;
    const isRunning = webPyucGroupState.active || runningCount > 0;

    if (runningCount === 0 && webPyucGroupState.active && !webPyucGroupState.transitioning) {
      webPyucGroupState.active = false;
      webPyucGroupState.managedByWatchdog = false;
      webPyucGroupState.startedAtMs = null;
      webPyucGroupState.lastActivityAtMs = null;
    }

    const remainingSec =
      webPyucGroupState.managedByWatchdog &&
      webPyucGroupState.active &&
      webPyucGroupState.lastActivityAtMs !== null
        ? Math.max(
            0,
            Math.ceil(
              (webPyucGroupState.lastActivityAtMs + WEB_PYUC_INACTIVITY_TIMEOUT_SEC * 1000 - Date.now()) /
                1000
            )
          )
        : null;

    const pyucCfg = sanitizeWebPyucConfig(state.webPyuc);
    const pyucNode = getAllStarNodes(state.allstar).find((n) =>
      isWebPyucManagedNode(n, pyucCfg.aslNodeNumber)
    );

    return {
      targetUnit: WEB_PYUC_TARGET_UNIT,
      aslNodeNumber: pyucNode?.nodeNumber.replace(/\D/g, '') || pyucCfg.aslNodeNumber || WEB_PYUC_ASL_NODE_NUMBER,
      aslNodeConfigured: Boolean(pyucNode && pyucNode.rxChannel === 'usrp'),
      aslUsrpTxPort: Number(pyucNode?.usrpTxPort || pyucCfg.usrpTxPort || WEB_PYUC_USRP_TX_PORT),
      aslUsrpRxPort: Number(pyucNode?.usrpRxPort || pyucCfg.usrpRxPort || WEB_PYUC_USRP_RX_PORT),
      active: isRunning,
      runningCount,
      totalCount: WEB_PYUC_SERVICE_GROUP_UNITS.length,
      installedCount: installedUnits.length,
      timeoutSec: WEB_PYUC_INACTIVITY_TIMEOUT_SEC,
      remainingSec,
      lastActivityAt: webPyucGroupState.lastActivityAtMs
        ? new Date(webPyucGroupState.lastActivityAtMs).toISOString()
        : null,
      lastActivityReason: webPyucGroupState.lastActivityReason,
      startedAt: webPyucGroupState.startedAtMs
        ? new Date(webPyucGroupState.startedAtMs).toISOString()
        : null,
      lastAutoStoppedAt: webPyucGroupState.lastAutoStoppedAt,
      lastStopReason: webPyucGroupState.lastStopReason,
      units,
    };
  }

  function writeFileIfChangedInDir(
    dir: string,
    fileName: string,
    content: string,
    writtenFiles: string[],
    warnings: string[]
  ): boolean {
    const fullPath = path.join(dir, fileName);
    try {
      if (fs.existsSync(fullPath) && fs.readFileSync(fullPath, 'utf8') === content) {
        return false;
      }
    } catch {
      // Proceed to write
    }
    return safeWriteFileInDir(dir, fileName, content, writtenFiles, warnings);
  }

  async function provisionWebPyucServiceGroupFiles(): Promise<{
    writtenFiles: string[];
    warnings: string[];
  }> {
    const writtenFiles: string[] = [];
    const warnings: string[] = [];
    const { node: pyucNode } = syncWebPyucAslNode1801();
    const pyucCfg = sanitizeWebPyucConfig(state.webPyuc);
    const targetContent = generateWebPyucTargetUnit(pyucCfg);

    if (hostEnv.mode === 'live-debian') {
      let systemdChanged = false;
      if (writeSystemdUnitIfChanged(WEB_PYUC_TARGET_UNIT, targetContent, writtenFiles, warnings)) {
        systemdChanged = true;
      }
      // Provision dedicated md380-emu@web_pyuc.service template & env file for Web pyUC's vocoderPort (default 2480)
      if (pyucCfg.vocoderEngine === 'md380-emu') {
        const md380Cmd = resolveMd380EmuCommand();
        if (
          writeSystemdUnitIfChanged(
            'md380-emu@.service',
            generateMd380EmuTemplateUnit(md380Cmd.binaryPath, md380Cmd.qemuWrapper),
            writtenFiles,
            warnings
          )
        ) {
          systemdChanged = true;
        }
        const md380EnvContent = `# /etc/default/md380-emu-web_pyuc\n# Dedicated md380-emu vocoder port for Web pyUC Analog_Bridge\nMD380_EMU_PORT=${pyucCfg.vocoderPort || 2480}\n`;
        writeFileIfChangedInDir(
          '/etc/default',
          'md380-emu-web_pyuc',
          md380EnvContent,
          writtenFiles,
          warnings
        );
      }

      for (const unit of WEB_PYUC_SERVICE_GROUP_UNITS) {
        const dropInDir = `/etc/systemd/system/${unit}.d`;
        if (
          writeFileIfChangedInDir(
            dropInDir,
            '10-dvswitch-web-pyuc.conf',
            generateWebPyucMemberDropIn(unit),
            writtenFiles,
            warnings
          )
        ) {
          systemdChanged = true;
        }
      }

      // Deploy exclusive ASL3 node rpt stanza so Asterisk routes USRP audio for Web pyUC
      const rptNodePath = `/etc/asterisk/rpt.d/rpt_${pyucNode.nodeNumber}.conf`;
      if (!fs.existsSync(rptNodePath)) {
        try {
          const aslDeploy = await deployAllStarConfigurations(false);
          for (const f of aslDeploy.writtenFiles) {
            if (!writtenFiles.includes(f)) writtenFiles.push(f);
          }
          for (const w of aslDeploy.warnings) {
            if (!warnings.includes(w)) warnings.push(w);
          }
        } catch (err) {
          warnings.push(`ASL3 node ${pyucNode.nodeNumber} deploy warning: ${(err as Error).message}`);
        }
      }

      // Write standalone, isolated INI configs strictly for the Web pyUC Service Group
      if (fs.existsSync('/opt/Analog_Bridge')) {
        writeFileIfChangedInDir(
          '/opt/Analog_Bridge',
          'Analog_Bridge.ini',
          generateWebPyucAnalogBridgeIni(state.station, pyucCfg, state.bridges),
          writtenFiles,
          warnings
        );
      }
      if (fs.existsSync('/opt/MMDVM_Bridge')) {
        writeFileIfChangedInDir(
          '/opt/MMDVM_Bridge',
          'MMDVM_Bridge.ini',
          generateMmdvmBridgeIni(state.station, state.bridges, pyucCfg),
          writtenFiles,
          warnings
        );
        writeFileIfChangedInDir(
          '/opt/MMDVM_Bridge',
          'DVSwitch.ini',
          generateDvswitchIni(state.bridges, state.station, pyucCfg),
          writtenFiles,
          warnings
        );
      }
      if (fs.existsSync('/opt/YSFGateway')) {
        writeFileIfChangedInDir(
          '/opt/YSFGateway',
          'YSFGateway.ini',
          generateYsfGatewayIni(state.station, state.bridges),
          writtenFiles,
          warnings
        );
      }
      if (fs.existsSync('/opt/P25Gateway')) {
        writeFileIfChangedInDir(
          '/opt/P25Gateway',
          'P25Gateway.ini',
          generateP25GatewayIni(state.station, state.bridges),
          writtenFiles,
          warnings
        );
      }
      if (fs.existsSync('/opt/NXDNGateway')) {
        writeFileIfChangedInDir(
          '/opt/NXDNGateway',
          'NXDNGateway.ini',
          generateNxdnGatewayIni(state.station, state.bridges),
          writtenFiles,
          warnings
        );
      }

      if (fs.existsSync('/opt/Analog_Reflector') && !fs.existsSync('/opt/Analog_Reflector/Analog_Reflector.json')) {
        try {
          await deployAnalogReflectorConfiguration(false);
        } catch (err) {
          warnings.push(`Analog_Reflector config sync warning: ${(err as Error).message}`);
        }
      }

      // Only reload systemd and batch-disable boot symlinks when systemd unit/drop-in files actually changed
      if (systemdChanged) {
        try {
          await execFileAsync('systemctl', ['daemon-reload'], { timeout: 10_000 });
        } catch (err) {
          warnings.push(`systemctl daemon-reload warning: ${(err as Error).message}`);
        }
        const unitsToKeepDisabled = WEB_PYUC_SERVICE_GROUP_UNITS.filter(
          (unit) => !(unit === 'analog_reflector.service' && state.analogReflector?.enableAtBoot)
        );
        if (unitsToKeepDisabled.length > 0) {
          await execFileAsync('systemctl', ['disable', ...unitsToKeepDisabled], { timeout: 10_000 }).catch(
            () => undefined
          );
        }
      }
    } else {
      try {
        fs.mkdirSync(DEPLOYED_CONFIG_DIR, { recursive: true });
        const stagedPath = path.join(DEPLOYED_CONFIG_DIR, WEB_PYUC_TARGET_UNIT);
        fs.writeFileSync(stagedPath, targetContent, 'utf8');
        writtenFiles.push(stagedPath);
        const stagedAbPath = path.join(DEPLOYED_CONFIG_DIR, 'WebPyuc_Analog_Bridge.ini');
        fs.writeFileSync(
          stagedAbPath,
          generateWebPyucAnalogBridgeIni(state.station, pyucCfg, state.bridges),
          'utf8'
        );
        writtenFiles.push(stagedAbPath);
      } catch {
        // Non-fatal in read-only sandbox
      }
    }

    invalidateUsrpPortMapCache();
    return { writtenFiles, warnings };
  }

  async function startWebPyucServiceGroup(requestedBy = 'Web pyUC'): Promise<{
    status: WebPyucServiceGroupStatus;
    startedUnits: string[];
    skippedUnits: string[];
    warnings: string[];
  }> {
    webPyucGroupState.transitioning = true;
    const startedUnits: string[] = [];
    const skippedUnits: string[] = [];
    const warnings: string[] = [];
    try {
      const prov = await provisionWebPyucServiceGroupFiles();
      warnings.push(...prov.warnings);

      syncAnalogBridgeServices();
      const pyucCfg = sanitizeWebPyucConfig(state.webPyuc);

      if (hostEnv.mode === 'live-debian') {
        await refreshWebPyucSystemdUnits(true);

        const startUnitFast = async (unit: string) => {
          if (unit === 'md380-emu@web_pyuc.service' && pyucCfg.vocoderEngine !== 'md380-emu') {
            skippedUnits.push(unit);
            return;
          }
          const svc = state.services.find((s) => s.unit === unit);
          if (svc?.loadState === 'not-found') {
            skippedUnits.push(unit);
            return;
          }
          try {
            if (svc?.status === 'error') {
              await execFileAsync('systemctl', ['reset-failed', unit], { timeout: 5_000 }).catch(
                () => undefined
              );
            }
            // Restart if its config was just updated while already running, otherwise start
            const action =
              svc?.status === 'running' && prov.writtenFiles.length > 0 ? 'restart' : 'start';
            await execFileAsync('systemctl', [action, unit], { timeout: 10_000 });
            startedUnits.push(unit);
          } catch (err) {
            warnings.push(`${unit}: ${(err as Error).message}`);
          }
        };

        // Stage 1: Vocoder + independent protocol gateways in parallel
        await Promise.all([
          startUnitFast('md380-emu@web_pyuc.service'),
          startUnitFast('ysfgateway.service'),
          startUnitFast('p25gateway.service'),
          startUnitFast('nxdngateway.service'),
        ]);

        // Stage 2: MMDVM_Bridge, Analog_Bridge, and Analog_Reflector in parallel
        await Promise.all([
          startUnitFast('mmdvm_bridge.service'),
          startUnitFast('analog_bridge.service'),
          startUnitFast('analog_reflector.service'),
        ]);

        await execFileAsync('systemctl', ['start', WEB_PYUC_TARGET_UNIT], { timeout: 6_000 }).catch(
          () => undefined
        );
        await new Promise((r) => setTimeout(r, 250));
        await refreshWebPyucSystemdUnits(true);
      } else {
        for (const unit of WEB_PYUC_START_ORDER) {
          let svc = state.services.find((s) => s.unit === unit);
          if (!svc) {
            const meta = WEB_PYUC_SERVICE_GROUP_META[unit];
            svc = {
              unit,
              label: meta.label,
              description: meta.description,
              status: 'running',
              pid: 4100 + Math.floor(Math.random() * 800),
              memoryMb: 18,
              cpuPct: 0.4,
              uptimeSec: 1,
              ports: [],
              configPath: `/etc/systemd/system/${WEB_PYUC_TARGET_UNIT}`,
            };
            state.services.push(svc);
          } else {
            svc.status = 'running';
            svc.pid = svc.pid ?? 4100 + Math.floor(Math.random() * 800);
            svc.memoryMb = svc.memoryMb || 18;
            svc.cpuPct = svc.cpuPct || 0.4;
            svc.uptimeSec = Math.max(1, svc.uptimeSec || 1);
          }
          startedUnits.push(unit);
        }
      }

      const now = Date.now();
      webPyucGroupState.active = true;
      webPyucGroupState.managedByWatchdog = true;
      webPyucGroupState.startedAtMs = now;
      webPyucGroupState.lastActivityAtMs = now;
      webPyucGroupState.lastActivityReason = `Started by ${requestedBy}`;
      webPyucGroupState.lastStopReason = null;
      refreshUsrpScopeTapIfActive();

      appendLog(
        'analog_reflector.service',
        'INFO',
        `Started Web pyUC service group (${WEB_PYUC_TARGET_UNIT} · ASL3 Node ${pyucCfg.aslNodeNumber}): ${startedUnits.join(', ') || 'none'} (10m auto-stop armed)`
      );
      return {
        status: getWebPyucServiceGroupStatus(),
        startedUnits,
        skippedUnits,
        warnings,
      };
    } finally {
      webPyucGroupState.transitioning = false;
    }
  }

  async function stopWebPyucServiceGroup(
    reason = 'Stopped by operator',
    isAutoStop = false
  ): Promise<{
    status: WebPyucServiceGroupStatus;
    stoppedUnits: string[];
    warnings: string[];
  }> {
    webPyucGroupState.transitioning = true;
    const stoppedUnits: string[] = [];
    const warnings: string[] = [];
    try {
      stopUsrpTxSession('web-pyuc');
      if (hostEnv.mode === 'live-debian') {
        // Batched stop in a single systemctl invocation for instant shutdown
        try {
          await execFileAsync(
            'systemctl',
            ['stop', WEB_PYUC_TARGET_UNIT, ...WEB_PYUC_STOP_ORDER],
            { timeout: 10_000 }
          );
          stoppedUnits.push(...WEB_PYUC_STOP_ORDER);
        } catch {
          // Fallback individually if any unit was not loaded
          await Promise.all(
            WEB_PYUC_STOP_ORDER.map(async (unit) => {
              try {
                await execFileAsync('systemctl', ['stop', unit], { timeout: 6_000 });
                stoppedUnits.push(unit);
              } catch (err) {
                const msg = (err as Error).message || '';
                if (!/not loaded|not found/i.test(msg)) {
                  warnings.push(`${unit}: ${msg}`);
                }
              }
            })
          );
        }
        await refreshWebPyucSystemdUnits(true);
      } else {
        for (const unit of WEB_PYUC_STOP_ORDER) {
          const svc = state.services.find((s) => s.unit === unit);
          if (svc) {
            svc.status = 'stopped';
            svc.pid = null;
            svc.memoryMb = 0;
            svc.cpuPct = 0;
            svc.uptimeSec = 0;
            stoppedUnits.push(unit);
          }
        }
      }

      webPyucGroupState.active = false;
      webPyucGroupState.managedByWatchdog = false;
      webPyucGroupState.startedAtMs = null;
      webPyucGroupState.lastActivityAtMs = null;
      webPyucGroupState.lastActivityReason = null;
      webPyucGroupState.lastStopReason = reason;
      if (isAutoStop) {
        webPyucGroupState.lastAutoStoppedAt = new Date().toISOString();
      }
      refreshUsrpScopeTapIfActive();

      appendLog(
        'analog_reflector.service',
        'INFO',
        `Stopped Web pyUC service group (${WEB_PYUC_TARGET_UNIT}): ${reason}`
      );
      return {
        status: getWebPyucServiceGroupStatus(),
        stoppedUnits,
        warnings,
      };
    } finally {
      webPyucGroupState.transitioning = false;
    }
  }

  // Server-authoritative 10-minute inactivity watchdog — scoped strictly to Web pyUC activity
  if (!IS_DEMO_MODE) {
    setInterval(() => {
      if (webPyucGroupState.transitioning) return;
      if (!webPyucGroupState.managedByWatchdog || !webPyucGroupState.active) return;

      const now = Date.now();
      const pyucCfg = sanitizeWebPyucConfig(state.webPyuc);
      const nodeKey = `local-asl-usrp-${pyucCfg.aslNodeNumber}`;

      if (activeUsrpTxSessions.has('web-pyuc') || activeUsrpTxSessions.has(nodeKey)) {
        touchWebPyucActivity('Active Web pyUC USRP TX transmission');
        return;
      }
      const pyucTap = liveTapTelemetry.get('web-pyuc') ?? liveTapTelemetry.get(nodeKey);
      if (pyucTap && now - pyucTap.updatedAt < 10_000 && pyucTap.rxLevelDb > -50) {
        touchWebPyucActivity('Active Web pyUC USRP RX audio');
        return;
      }

      if (webPyucGroupState.lastActivityAtMs === null) {
        webPyucGroupState.lastActivityAtMs = now;
        return;
      }

      if (now - webPyucGroupState.lastActivityAtMs >= WEB_PYUC_INACTIVITY_TIMEOUT_SEC * 1000) {
        void stopWebPyucServiceGroup(
          'Auto-stopped after 10 minutes of inactivity (no Web pyUC TX/RX traffic or operator activity)',
          true
        );
      }
    }, 5_000);
  }

  app.get('/api/usrp-client/service-group', async (_req, res) => {
    if (hostEnv.mode === 'live-debian') {
      await refreshWebPyucSystemdUnits(false);
    }
    res.json(getWebPyucServiceGroupStatus());
  });

  app.post('/api/usrp-client/service-group/start', async (req, res) => {
    const session = getSessionFromRequest(req);
    const result = await startWebPyucServiceGroup(session?.username || 'Web pyUC');
    res.json({ ok: true, ...result });
  });

  app.post('/api/usrp-client/service-group/stop', async (req, res) => {
    const session = getSessionFromRequest(req);
    const result = await stopWebPyucServiceGroup(
      `Stopped manually by ${session?.username || 'operator'}`,
      false
    );
    res.json({ ok: true, ...result });
  });

  app.post('/api/usrp-client/service-group/activity', (req, res) => {
    const rawReason =
      typeof req.body?.reason === 'string'
        ? req.body.reason.replace(/[\r\n\x00-\x1f\x7f]/g, ' ').trim().slice(0, 80)
        : 'Web pyUC operator activity';
    touchWebPyucActivity(rawReason || 'Web pyUC operator activity');
    res.json(getWebPyucServiceGroupStatus());
  });

  app.post('/api/usrp-client/service-group/provision-node', async (_req, res) => {
    const prov = await provisionWebPyucServiceGroupFiles();
    const pyucCfg = sanitizeWebPyucConfig(state.webPyuc);
    persistState(`Configured ASL3 Node ${pyucCfg.aslNodeNumber} for Web pyUC service group`);
    res.json({
      ok: true,
      writtenFiles: prov.writtenFiles,
      warnings: prov.warnings,
      status: getWebPyucServiceGroupStatus(),
    });
  });

  // Standalone Web pyUC Configuration (100% decoupled from Analog_Bridge Cross-Modes)
  app.get('/api/usrp-client/config', (_req, res) => {
    const pyucCfg = sanitizeWebPyucConfig(state.webPyuc);
    res.json({
      webPyuc: pyucCfg,
      serviceGroup: getWebPyucServiceGroupStatus(),
      isolatedPorts: getWebPyucStackPorts(state.bridges),
    });
  });

  app.put('/api/usrp-client/config', async (req, res) => {
    if (!requireAdminSession(req, res)) return;
    const prev = sanitizeWebPyucConfig(state.webPyuc);
    const next = sanitizeWebPyucConfig({ ...prev, ...(req.body && typeof req.body === 'object' ? req.body : {}) }, prev);

    // Prevent Web pyUC from colliding with any cross-mode Analog_Bridge instance USRP port or ASL node
    for (const bridge of state.bridges) {
      const bridgeNode = (bridge.aslNodeNumber ?? '').replace(/\D/g, '').trim();
      if (isLocalAslBridge(bridge) && bridgeNode && bridgeNode === next.aslNodeNumber) {
        res.status(400).json({
          error: `ASL3 Node ${next.aslNodeNumber} is assigned to cross-mode bridge "${bridge.name}". Assign a dedicated ASL3 node (e.g., 1801) to Web pyUC to keep it decoupled from Analog_Bridge cross-modes.`,
        });
        return;
      }
      if (
        next.usrpTxPort === bridge.usrpTxPort ||
        next.usrpTxPort === bridge.usrpRxPort ||
        next.usrpRxPort === bridge.usrpTxPort ||
        next.usrpRxPort === bridge.usrpRxPort
      ) {
        res.status(400).json({
          error: `USRP ports ${next.usrpTxPort}/${next.usrpRxPort} conflict with cross-mode bridge "${bridge.name}" (${bridge.usrpTxPort}/${bridge.usrpRxPort}). Use isolated USRP ports for Web pyUC.`,
        });
        return;
      }
    }

    if (next.usrpTxPort === next.usrpRxPort) {
      res.status(400).json({ error: 'Web pyUC USRP TX port and USRP RX port must be distinct.' });
      return;
    }

    const reqBody = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    if (reqBody.rxFrequency !== undefined && !isValidBridgeFrequencyHz(Number(reqBody.rxFrequency))) {
      res.status(400).json({
        error: 'Web pyUC BrandMeister RX Frequency must be a valid amateur frequency in Hz (144–148, 222–225, or 430–449 MHz).',
      });
      return;
    }
    if (reqBody.txFrequency !== undefined && !isValidBridgeFrequencyHz(Number(reqBody.txFrequency))) {
      res.status(400).json({
        error: 'Web pyUC BrandMeister TX Frequency must be a valid amateur frequency in Hz (144–148, 222–225, or 430–449 MHz).',
      });
      return;
    }

    for (const bridge of state.bridges) {
      const bf = resolveBridgeFrequencies(bridge, state.station);
      if (
        next.rxFrequency === bf.rxFrequency ||
        next.rxFrequency === bf.txFrequency ||
        next.txFrequency === bf.rxFrequency ||
        next.txFrequency === bf.txFrequency
      ) {
        res.status(400).json({
          error: `Web pyUC BrandMeister frequency ${(next.rxFrequency! / 1_000_000).toFixed(4)} MHz conflicts with cross-mode bridge "${bridge.name}". Choose or randomize a unique frequency.`,
        });
        return;
      }
    }

    state.webPyuc = next;
    syncWebPyucAslNode1801();
    syncAnalogBridgeServices();
    invalidateUsrpPortMapCache();
    refreshUsrpScopeTapIfActive();

    const prov = await provisionWebPyucServiceGroupFiles();
    // If service group is currently active on live Debian, restart core units to pick up new settings
    if (hostEnv.mode === 'live-debian' && webPyucGroupState.active) {
      await startWebPyucServiceGroup('Web pyUC Settings Update');
    }
    persistState(`Updated standalone Web pyUC settings (ASL3 Node ${next.aslNodeNumber})`);
    appendLog(
      'analog_reflector.service',
      'INFO',
      `Updated Web pyUC standalone config: ASL3 Node ${next.aslNodeNumber} (USRP TX ${next.usrpTxPort} / RX ${next.usrpRxPort}) · Mode ${next.activeMode}`
    );

    res.json({
      ok: true,
      webPyuc: state.webPyuc,
      serviceGroup: getWebPyucServiceGroupStatus(),
      isolatedPorts: getWebPyucStackPorts(state.bridges),
      writtenFiles: prov.writtenFiles,
      warnings: prov.warnings,
    });
  });

  // Standalone Web pyUC Mode & Talkgroup Tune (NEVER modifies or tunes cross-mode state.bridges)
  app.post('/api/usrp-client/tune', async (req, res) => {
    const ALLOWED_MODES: WebPyucMode[] = ['ASL', 'DMR', 'YSF', 'P25', 'NXDN', 'DSTAR'];
    const body = req.body as {
      mode?: string;
      talkgroup?: string;
      talkgroupLabel?: string;
      modeOnly?: boolean;
    };
    const prev = sanitizeWebPyucConfig(state.webPyuc);
    const reqModeRaw = typeof body?.mode === 'string' ? body.mode.trim().toUpperCase() : '';
    const nextMode: WebPyucMode = ALLOWED_MODES.includes(reqModeRaw as WebPyucMode)
      ? (reqModeRaw as WebPyucMode)
      : prev.activeMode;
    const isExplicitTune = typeof body?.talkgroup === 'string' && body.talkgroup.trim().length > 0;

    const cleanTg =
      typeof body?.talkgroup === 'string'
        ? body.talkgroup.replace(/[^a-zA-Z0-9._:@/*#-]/g, '').trim().slice(0, 64)
        : '';
    const cleanLabel =
      typeof body?.talkgroupLabel === 'string'
        ? body.talkgroupLabel.replace(/[\r\n\x00-\x1f\x7f]/g, '').trim().slice(0, 80)
        : '';

    const nextTg =
      nextMode === 'ASL'
        ? prev.aslNodeNumber
        : cleanTg || (nextMode !== prev.activeMode ? (nextMode === 'DMR' ? '91' : nextMode === 'P25' ? '10200' : nextMode === 'NXDN' ? '65000' : nextMode === 'DSTAR' ? 'REF030C' : '21493') : prev.activeTalkgroup);
    const nextLabel =
      cleanLabel ||
      (nextMode === 'ASL'
        ? `ASL3 Node ${prev.aslNodeNumber} (Web pyUC)`
        : nextMode === 'DMR' || nextMode === 'P25' || nextMode === 'NXDN'
        ? `TG ${nextTg}`
        : nextTg);

    state.webPyuc = {
      ...prev,
      activeMode: nextMode,
      activeTalkgroup: nextTg,
      activeTalkgroupLabel: nextLabel,
    };

    const actions: string[] = [];
    const warnings: string[] = [];

    if (nextMode !== 'ASL' && hostEnv.mode === 'live-debian') {
      const pyucPorts = getWebPyucStackPorts(state.bridges);
      await refreshWebPyucSystemdUnits(false);
      const abSvc = state.services.find((s) => s.unit === 'analog_bridge.service');
      const mmdvmSvc = state.services.find((s) => s.unit === 'mmdvm_bridge.service');
      const md380Svc = state.services.find((s) => s.unit === 'md380-emu@web_pyuc.service');
      const needsMd380 = state.webPyuc.vocoderEngine === 'md380-emu';
      const coreStackRunning =
        abSvc?.status === 'running' &&
        mmdvmSvc?.status === 'running' &&
        (!needsMd380 || md380Svc?.status === 'running');

      // Warn clearly if DMR is tuned without a BrandMeister hotspot password configured anywhere
      if (nextMode === 'DMR') {
        const hasDmrPw = Boolean(
          state.webPyuc.dmrMasterPassword?.trim() ||
            state.station.brandmeisterPassword?.trim() ||
            state.bridges.some((b) => b.mode === 'DMR' && b.masterPassword?.trim())
        );
        if (!hasDmrPw) {
          warnings.push(
            'No BrandMeister Hotspot Password is set. Open Module Settings to enter your DMR Hotspot Password so MMDVM_Bridge can log into BrandMeister.'
          );
        }
      }

      // Auto-start the isolated Web pyUC Service Group when the operator explicitly tunes a digital talkgroup while stopped
      let justStartedStack = false;
      if (!coreStackRunning && (isExplicitTune || !body?.modeOnly)) {
        const started = await startWebPyucServiceGroup(`Web pyUC Tune (${nextMode} ${nextTg})`);
        justStartedStack = true;
        actions.push(`auto-started service group (${started.startedUnits.length} units)`);
        if (started.warnings.length > 0) {
          warnings.push(...started.warnings);
        }
      }

      const dvswitchBin = findDvswitchScript();
      let pyucAbInfo = findWebPyucAbInfoFile(state.webPyuc, pyucPorts);
      // If stack just started, wait briefly (up to 2.5s) for Analog_Bridge to write /tmp/ABInfo_*.json
      if (!pyucAbInfo && justStartedStack) {
        for (let i = 0; i < 10; i++) {
          await new Promise((r) => setTimeout(r, 250));
          pyucAbInfo = findWebPyucAbInfoFile(state.webPyuc, pyucPorts);
          if (pyucAbInfo) break;
        }
      }

      let dvswitchTuned = false;
      if (dvswitchBin && pyucAbInfo) {
        const env: NodeJS.ProcessEnv = {
          ...process.env,
          ABINFO: pyucAbInfo,
          DVSWITCH: '/opt/MMDVM_Bridge/DVSwitch.ini',
        };
        const dvModeArg = nextMode === 'DSTAR' ? 'DSTAR' : nextMode;
        try {
          let currentAbMode = '';
          try {
            const parsedAb = JSON.parse(fs.readFileSync(pyucAbInfo, 'utf8')) as {
              tlv?: { ambe_mode?: string };
            };
            currentAbMode = String(parsedAb?.tlv?.ambe_mode || '').toUpperCase();
          } catch {
            // Ignore parse error
          }
          const needsModeSwitch =
            nextMode !== prev.activeMode ||
            (currentAbMode !== '' && !currentAbMode.startsWith(dvModeArg));
          if (needsModeSwitch) {
            await execFileAsync(dvswitchBin, ['mode', dvModeArg], { env, timeout: 4000 });
            actions.push(`dvswitch.sh mode ${dvModeArg}`);
          }
        } catch (err) {
          const msg = `dvswitch.sh mode ${dvModeArg} failed: ${(err as Error).message}`;
          warnings.push(msg);
          appendLog('analog_bridge.service', 'WARN', `Web pyUC ${msg}`);
        }

        if (nextMode === 'YSF' && nextTg) {
          const { command, fallbackTuneArg } = await buildYsfGatewayCommand(nextTg);
          if (command) {
            try {
              await sendUdpCommand(pyucPorts.ysf.remotePort, command);
              actions.push(`YSFGateway ${command}`);
              dvswitchTuned = true;
            } catch (err) {
              warnings.push(`YSFGateway UDP command failed: ${(err as Error).message}`);
            }
          } else if (fallbackTuneArg) {
            try {
              await execFileAsync(dvswitchBin, ['tune', fallbackTuneArg], { env, timeout: 4000 });
              actions.push(`dvswitch.sh tune ${fallbackTuneArg}`);
              dvswitchTuned = true;
            } catch (err) {
              warnings.push(`dvswitch.sh tune ${fallbackTuneArg} failed: ${(err as Error).message}`);
            }
          }
        } else if (nextTg) {
          try {
            await execFileAsync(dvswitchBin, ['tune', nextTg], { env, timeout: 4000 });
            actions.push(`dvswitch.sh tune ${nextTg}`);
            dvswitchTuned = true;
          } catch (err) {
            const msg = `dvswitch.sh tune ${nextTg} failed: ${(err as Error).message}`;
            warnings.push(msg);
            appendLog('analog_bridge.service', 'WARN', `Web pyUC ${msg}`);
          }
        }
      } else if (fs.existsSync('/opt/Analog_Bridge')) {
        // Fallback: persist updated standalone Analog_Bridge.ini and restart analog_bridge.service so txTg takes effect
        const written: string[] = [];
        const warns: string[] = [];
        safeWriteFileInDir(
          '/opt/Analog_Bridge',
          'Analog_Bridge.ini',
          generateWebPyucAnalogBridgeIni(state.station, state.webPyuc, state.bridges),
          written,
          warns
        );
        if (written.length > 0) actions.push('updated standalone Analog_Bridge.ini');
        if (coreStackRunning || justStartedStack) {
          try {
            await execFileAsync('systemctl', ['restart', 'analog_bridge.service'], { timeout: 8000 });
            actions.push('restarted analog_bridge.service');
            dvswitchTuned = true;
          } catch (err) {
            warnings.push(`Could not restart analog_bridge.service: ${(err as Error).message}`);
          }
        }
      }

      // For DMR: send a brief 1.2s USRP PTT keyup in the background so BrandMeister activates the dynamic TG
      // immediately with the valid 7-digit DMR ID (without blocking the HTTP tune response).
      if (nextMode === 'DMR' && nextTg && /^\d+$/.test(nextTg) && (dvswitchTuned || justStartedStack)) {
        const { syntheticBridge } = buildWebPyucSyntheticTarget();
        const delayMs = justStartedStack ? 2000 : 350;
        setTimeout(() => {
          void sendUsrpPttKerchunk(syntheticBridge, nextTg);
        }, delayMs);
        actions.push(`queued DMR TG ${nextTg} BrandMeister activation pulse`);
      }
    }

    touchWebPyucActivity(`Tuned Web pyUC to ${nextMode} · ${nextLabel}`);
    persistState(`Web pyUC tuned to ${nextMode} ${nextLabel}`);
    appendLog(
      'analog_reflector.service',
      warnings.length > 0 ? 'WARN' : 'INFO',
      `Web pyUC standalone tuned to ${nextMode} (${nextLabel}) on ASL3 Node ${state.webPyuc.aslNodeNumber}${actions.length ? ` [${actions.join(', ')}]` : ''}${warnings.length ? ` · warnings: ${warnings.join('; ')}` : ''}`
    );

    res.json({
      ok: true,
      webPyuc: state.webPyuc,
      serviceGroup: getWebPyucServiceGroupStatus(),
      actions,
      warnings,
      message:
        nextMode === 'ASL'
          ? `Web pyUC set to AllStarLink mode (ASL3 Node ${state.webPyuc.aslNodeNumber})`
          : `Web pyUC tuned to ${nextMode} · ${nextLabel}`,
    });
  });

  // Standalone Web pyUC Live 8kHz s16le PCM USRP Audio Stream (taps ONLY Web pyUC's isolated ASL3 USRP ports)
  app.get('/api/usrp-client/audio-stream', (req, res) => {
    if (process.platform !== 'linux') {
      res.status(503).json({
        error:
          'Live USRP audio monitoring requires running on your Linux Debian 13 host (dvswitch-webgui.service).',
      });
      return;
    }

    const { config: pyucCfg, tapPorts } = buildWebPyucSyntheticTarget();
    if (tapPorts.length === 0) {
      res.status(400).json({ error: 'Web pyUC has no valid isolated USRP UDP ports configured.' });
      return;
    }

    req.setTimeout(0);
    res.setTimeout(0);

    const child = spawn('python3', ['-u', '-c', USRP_AUDIO_TAP_PYTHON, ...tapPorts], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let headersSent = false;
    let settled = false;
    let stderrBuf = '';

    const beginStream = () => {
      if (headersSent || res.writableEnded) return;
      headersSent = true;
      settled = true;
      req.socket?.setNoDelay(true);
      res.socket?.setNoDelay(true);
      res.setHeader('Content-Type', 'application/octet-stream');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('X-Accel-Buffering', 'no');
      res.setHeader('X-Audio-Format', 'pcm_s16le');
      res.setHeader('X-Audio-Sample-Rate', '8000');
      res.setHeader('X-Audio-Source', 'web-pyuc-usrp-tap');
      res.setHeader('X-Audio-Ports', tapPorts.join(','));
      res.flushHeaders();
      res.write(Buffer.alloc(320));
    };

    const failBeforeStream = (message: string) => {
      if (settled || res.writableEnded) return;
      settled = true;
      if (!headersSent) {
        res.status(503).json({ error: message });
      } else {
        res.end();
      }
    };

    const readyTimer = setTimeout(() => {
      if (!settled && !child.killed) {
        beginStream();
      }
    }, 300);

    child.stdout.on('data', (chunk: Buffer) => {
      if (!headersSent) {
        clearTimeout(readyTimer);
        beginStream();
      }
      updateLiveTapTelemetryFromPcm('web-pyuc', chunk, 'rx');
      updateLiveTapTelemetryFromPcm(`local-asl-usrp-${pyucCfg.aslNodeNumber}`, chunk, 'rx');
      if (!res.writableEnded) {
        res.write(chunk);
      }
    });

    child.stderr.on('data', (chunk: Buffer) => {
      stderrBuf += chunk.toString('utf8');
      if (stderrBuf.includes('READY') && !headersSent) {
        clearTimeout(readyTimer);
        beginStream();
      }
    });

    child.on('error', (err) => {
      clearTimeout(readyTimer);
      failBeforeStream(`Web pyUC USRP audio tap failed to start: ${err.message}`);
    });

    child.on('exit', (code) => {
      clearTimeout(readyTimer);
      if (!headersSent) {
        const permDenied = /PermissionError|Operation not permitted/i.test(stderrBuf);
        failBeforeStream(
          permDenied
            ? 'Live USRP audio monitoring requires root (CAP_NET_RAW) on Debian 13 (dvswitch-webgui.service).'
            : `Web pyUC USRP audio tap exited (code ${code ?? 'unknown'}): ${stderrBuf.trim().slice(0, 180) || 'no details'}`
        );
      } else if (!res.writableEnded) {
        res.end();
      }
    });

    req.on('close', () => {
      clearTimeout(readyTimer);
      if (!child.killed) {
        child.kill('SIGTERM');
      }
    });
  });

  // Standalone Web pyUC USRP PTT Transmit (targets ONLY Web pyUC's assigned ASL3 node — NEVER cross-mode bridges)
  app.post(
    '/api/usrp-client/usrp-tx',
    express.raw({ type: () => true, limit: '256kb' }),
    (req, res) => {
      const { config: pyucCfg, syntheticBridge } = buildWebPyucSyntheticTarget();
      if (!Number.isInteger(syntheticBridge.usrpRxPort) || syntheticBridge.usrpRxPort < 1024 || syntheticBridge.usrpRxPort > 65535) {
        res.status(400).json({ error: 'Web pyUC has no valid isolated USRP RX port configured for TX.' });
        return;
      }

      const pttHeader = String(req.headers['x-usrp-ptt'] ?? '1').trim();
      const sourceHeader =
        String(req.headers['x-usrp-source'] ?? 'mic').trim().toLowerCase() === 'qx18b'
          ? 'qx18b'
          : 'mic';

      if (pttHeader === '0' || pttHeader === 'false') {
        stopUsrpTxSession('web-pyuc');
        res.json({ ok: true, keyed: false, aslNodeNumber: pyucCfg.aslNodeNumber });
        return;
      }

      const sess = getOrCreateUsrpTxSession(syntheticBridge, sourceHeader);
      const rawBuf = Buffer.isBuffer(req.body)
        ? req.body
        : req.body instanceof Uint8Array
        ? Buffer.from(req.body)
        : Buffer.alloc(0);
      if (rawBuf.length > 0) {
        enqueuePcmToUsrpTxSession(sess, rawBuf);
      }
      armUsrpTxWatchdog(sess, 1500);
      touchWebPyucActivity(`Active Web pyUC USRP TX on ASL3 Node ${pyucCfg.aslNodeNumber}`);
      res.json({
        ok: true,
        keyed: true,
        aslNodeNumber: pyucCfg.aslNodeNumber,
        usrpRxPort: syntheticBridge.usrpRxPort,
        queuedFrames: sess.queue.length,
        receivedBytes: sess.receivedBytes,
        peakSample: sess.peakSample,
        mode: hostEnv.mode,
      });
    }
  );

  app.post('/api/bridges/:id/usrp-tx/host-qx18b', (req, res) => {
    const bridge = state.bridges.find((b) => b.id === req.params.id);
    if (!bridge) {
      res.status(404).json({ error: 'Bridge not found' });
      return;
    }
    const action = String(req.body?.action ?? '').trim().toLowerCase();
    if (action !== 'start' && action !== 'stop') {
      res.status(400).json({ error: 'Action must be "start" or "stop".' });
      return;
    }

    if (action === 'stop') {
      stopUsrpTxSession(bridge.id);
      res.json({ ok: true, keyed: false });
      return;
    }

    if (!bridge.enabled) {
      res.status(409).json({ error: 'Bridge is disabled. Enable it before transmitting.' });
      return;
    }
    if (!Number.isInteger(bridge.usrpRxPort) || bridge.usrpRxPort <= 0 || bridge.usrpRxPort > 65535) {
      res.status(400).json({ error: 'Bridge has no valid USRP RX port configured.' });
      return;
    }

    const alsaDev = (state.qx18b?.alsaInputDevice || 'default').trim();
    if (!/^[a-zA-Z0-9_:,.-]{1,64}$/.test(alsaDev)) {
      res.status(400).json({ error: 'Invalid QX18B ALSA input device configured.' });
      return;
    }

    refreshHostEnv();
    const sess = getOrCreateUsrpTxSession(bridge, 'qx18b');
    armUsrpTxWatchdog(sess, MAX_USRP_TX_DURATION_MS + 1000);

    if (hostEnv.mode === 'live-debian') {
      if (!sess.hostProc || sess.hostProc.killed) {
        const proc = spawn(
          'arecord',
          ['-D', alsaDev, '-f', 'S16_LE', '-r', '8000', '-c', '1', '-t', 'raw', '-q'],
          { stdio: ['ignore', 'pipe', 'pipe'] }
        );
        sess.hostProc = proc;
        proc.stdout?.on('data', (chunk: Buffer) => {
          enqueuePcmToUsrpTxSession(sess, chunk);
        });
        proc.on('error', (err) => {
          appendLog(
            getAnalogBridgeUnitName(bridge),
            'WARN',
            `Host QX18B ALSA capture error (${alsaDev}): ${err.message}`
          );
          stopUsrpTxSession(bridge.id, 'arecord error');
        });
        proc.on('close', () => {
          if (sess.hostProc === proc) {
            sess.hostProc = null;
          }
        });
      }
    }

    res.json({
      ok: true,
      keyed: true,
      source: 'host-qx18b',
      alsaDevice: alsaDev,
      mode: hostEnv.mode,
    });
  });

  // Helper to resolve the active USRP target descriptor for Analog_Reflector RX/TX audio
  const resolveAnalogReflectorAudioTarget = (): { targetBridge: BridgeConfig; tapPorts: string[] } => {
    const ar = state.analogReflector;
    const rawMode: AnalogReflectorMode = ar.activeMode ?? 'DMR';

    // Standalone AllStarLink mode (No Digital Mode) — route directly to ASL chan_usrp ports
    if (rawMode === 'ASL') {
      const configuredNodes = getAllStarNodes(state.allstar);
      const selectedAslNum = (ar.activeAslNode || '').replace(/\D/g, '');
      const selectedAslNode =
        configuredNodes.find((n) => n.nodeNumber.replace(/\D/g, '') === selectedAslNum) ?? null;
      const matchedArAslBridge =
        (ar.aslBridges ?? []).find(
          (ab) => ab.node.replace(/\D/g, '') === selectedAslNum && selectedAslNum !== ''
        ) ??
        (ar.aslBridges ?? [])[0] ??
        null;
      const anyLocalUsrpNode =
        configuredNodes.find((n) => n.rxChannel === 'usrp') ?? null;

      // Priority:
      // 1. Selected ASL node itself if rxChannel === 'usrp'
      // 2. Analog_Reflector aslBridges entry (txPort = port AR transmits TO = ASL listen; rxPort = port AR listens ON = ASL emit)
      // 3. Any configured local USRP ASL node
      // 4. Analog_Reflector fallback USRP ports (32001 / 34001)
      let aslListenPort = 0;
      let aslEmitPort = 0;
      if (selectedAslNode?.rxChannel === 'usrp') {
        aslListenPort = Number(selectedAslNode.usrpRxPort || 0);
        aslEmitPort = Number(selectedAslNode.usrpTxPort || 0);
      } else if (matchedArAslBridge) {
        aslListenPort = Number(matchedArAslBridge.txPort || 0);
        aslEmitPort = Number(matchedArAslBridge.rxPort || 0);
      } else if (anyLocalUsrpNode) {
        aslListenPort = Number(anyLocalUsrpNode.usrpRxPort || 0);
        aslEmitPort = Number(anyLocalUsrpNode.usrpTxPort || 0);
      }
      if (!Number.isInteger(aslListenPort) || aslListenPort <= 0 || aslListenPort > 65535) {
        aslListenPort = Number(ar.usrpTxPort || 32001);
      }
      if (!Number.isInteger(aslEmitPort) || aslEmitPort <= 0 || aslEmitPort > 65535) {
        aslEmitPort = Number(ar.usrpRxPort || 34001);
      }

      const syntheticAslBridge: BridgeConfig = {
        id: `analog-reflector-asl-${selectedAslNum || 'default'}`,
        name: selectedAslNum ? `AllStarLink Node ${selectedAslNum}` : 'AllStarLink Standalone',
        instanceSlug: `analog_reflector_asl_${selectedAslNum || 'default'}`,
        mode: 'DMR',
        enabled: true,
        endpointType: 'AllStar USRP',
        // Use 'remote' so getOrCreateUsrpTxSession sends TX packets solely to 127.0.0.1:aslListenPort
        aslTargetMode: 'remote',
        aslNodeNumber: selectedAslNum,
        usrpHost: '127.0.0.1',
        usrpTxPort: aslEmitPort,
        usrpRxPort: aslListenPort,
        tlvTxPort: 31100,
        tlvRxPort: 31103,
        masterAddress: '127.0.0.1',
        masterPort: 4569,
        masterPassword: '',
        talkgroup: selectedAslNum,
        talkgroupLabel: ar.activeTalkgroupLabel || `ASL Node ${selectedAslNum}`,
        timeslot: 2,
        colorCode: 1,
        ambeMode: 'DMR',
        vocoderEngine: 'md380-emu',
        vocoderDevice: '/dev/ttyUSB0',
        vocoderPort: 2470,
        usrpAudioMode: 'AUDIO_USE_AGC',
        tlvAudioMode: 'AUDIO_UNITY',
        rxAudioGain: 0,
        txAudioGain: 0,
        agcEnabled: true,
        jitterBufferMs: 60,
        minTxTimeMs: 2500,
      };

      const tapPorts = Array.from(new Set([aslEmitPort, aslListenPort]))
        .filter((p) => Number.isInteger(p) && p > 0 && p <= 65535)
        .map(String);

      return { targetBridge: syntheticAslBridge, tapPorts };
    }

    const activeMode: DigitalMode = rawMode;
    const matchedBridge =
      state.bridges.find((b) => b.enabled && b.mode === activeMode) ??
      state.bridges.find((b) => b.mode === activeMode) ??
      null;

    const matchedAb = (ar.abBridges ?? []).find((ab) => {
      const normalized = ab.name.replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
      return normalized === activeMode || (activeMode === 'DSTAR' && normalized === 'DSTAR');
    });

    const usrpRxPort =
      matchedBridge?.usrpRxPort ||
      Number(matchedAb?.rxPort || ar.usrpRxPort || 31001);
    const usrpTxPort =
      matchedBridge?.usrpTxPort ||
      Number(matchedAb?.txPort || ar.usrpTxPort || 31001);

    const syntheticBridge: BridgeConfig = matchedBridge ?? {
      id: 'analog-reflector-virtual',
      name: ar.nodeName || 'Analog_Reflector',
      instanceSlug: 'analog_reflector',
      mode: activeMode,
      enabled: true,
      endpointType: 'Analog_Reflector',
      aslTargetMode: 'local',
      aslNodeNumber: '',
      usrpHost: '127.0.0.1',
      usrpTxPort,
      usrpRxPort,
      tlvTxPort: 31100,
      tlvRxPort: 31103,
      masterAddress: '127.0.0.1',
      masterPort: 62031,
      masterPassword: '',
      talkgroup: ar.activeTalkgroup || '91',
      talkgroupLabel: ar.activeTalkgroupLabel || 'Worldwide',
      timeslot: 2,
      colorCode: 1,
      ambeMode: activeMode,
      vocoderEngine: 'md380-emu',
      vocoderDevice: '/dev/ttyUSB0',
      vocoderPort: 2470,
      usrpAudioMode: 'AUDIO_USE_AGC',
      tlvAudioMode: 'AUDIO_UNITY',
      rxAudioGain: 0,
      txAudioGain: 0,
      agcEnabled: true,
      jitterBufferMs: 60,
      minTxTimeMs: 2500,
    };

    const rawPorts = [
      Number(ar.usrpRxPort),
      Number(ar.usrpTxPort),
      Number(matchedAb?.rxPort),
      Number(matchedAb?.txPort),
      ...(matchedBridge ? [matchedBridge.usrpRxPort, matchedBridge.usrpTxPort, ...readLiveAnalogBridgeUsrpPorts(matchedBridge)] : []),
    ];
    const tapPorts = Array.from(new Set(rawPorts))
      .filter((p) => Number.isInteger(p) && p > 0 && p <= 65535)
      .map(String);

    return { targetBridge: syntheticBridge, tapPorts };
  };

  // Live 8kHz s16le PCM USRP audio tap for Analog_Reflector
  app.get('/api/analog-reflector/audio-stream', (req, res) => {
    if (process.platform !== 'linux') {
      res.status(503).json({
        error:
          'Live USRP audio monitoring requires running on your Linux Debian 13 host (dvswitch-webgui.service).',
      });
      return;
    }

    const { targetBridge, tapPorts } = resolveAnalogReflectorAudioTarget();
    if (tapPorts.length === 0) {
      res.status(400).json({ error: 'Analog_Reflector has no valid USRP UDP ports configured.' });
      return;
    }

    req.setTimeout(0);
    res.setTimeout(0);

    const child = spawn('python3', ['-u', '-c', USRP_AUDIO_TAP_PYTHON, ...tapPorts], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let headersSent = false;
    let settled = false;
    let stderrBuf = '';

    const beginStream = () => {
      if (headersSent || res.writableEnded) return;
      headersSent = true;
      settled = true;
      req.socket?.setNoDelay(true);
      res.socket?.setNoDelay(true);
      res.setHeader('Content-Type', 'application/octet-stream');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('X-Accel-Buffering', 'no');
      res.setHeader('X-Audio-Format', 'pcm_s16le');
      res.setHeader('X-Audio-Sample-Rate', '8000');
      res.setHeader('X-Audio-Source', 'analog-reflector-usrp-tap');
      res.setHeader('X-Audio-Ports', tapPorts.join(','));
      res.flushHeaders();
      res.write(Buffer.alloc(320));
    };

    const failBeforeStream = (message: string) => {
      if (settled || res.writableEnded) return;
      settled = true;
      if (!headersSent) {
        res.status(503).json({ error: message });
      } else {
        res.end();
      }
    };

    const readyTimer = setTimeout(() => {
      if (!settled && !child.killed) {
        beginStream();
      }
    }, 300);

    child.stdout.on('data', (chunk: Buffer) => {
      if (!headersSent) {
        clearTimeout(readyTimer);
        beginStream();
      }
      updateLiveTapTelemetryFromPcm('analog-reflector', chunk, 'rx');
      if (
        targetBridge &&
        !targetBridge.id.startsWith('analog-reflector-') &&
        targetBridge.id !== 'analog-reflector-virtual'
      ) {
        updateLiveTapTelemetryFromPcm(targetBridge.id, chunk, 'rx');
      }
      if (!res.writableEnded) {
        res.write(chunk);
      }
    });

    child.stderr.on('data', (chunk: Buffer) => {
      stderrBuf += chunk.toString('utf8');
      if (stderrBuf.includes('READY') && !headersSent) {
        clearTimeout(readyTimer);
        beginStream();
      }
    });

    child.on('error', (err) => {
      clearTimeout(readyTimer);
      failBeforeStream(`Audio tap failed to start: ${err.message}`);
    });

    child.on('exit', (code) => {
      clearTimeout(readyTimer);
      if (!headersSent) {
        const permDenied = /PermissionError|Operation not permitted/i.test(stderrBuf);
        failBeforeStream(
          permDenied
            ? 'Live USRP audio monitoring requires root (CAP_NET_RAW) on Debian 13 (dvswitch-webgui.service).'
            : `Audio tap exited (code ${code ?? 'unknown'}): ${stderrBuf.trim().slice(0, 180) || 'no details'}`
        );
      } else if (!res.writableEnded) {
        res.end();
      }
    });

    req.on('close', () => {
      clearTimeout(readyTimer);
      if (!child.killed) {
        child.kill('SIGTERM');
      }
    });
  });

  // Live USRP PTT transmit for Analog_Reflector (Browser Mic via Spacebar or USB QX18B via F2)
  app.post(
    '/api/analog-reflector/usrp-tx',
    express.raw({ type: () => true, limit: '256kb' }),
    (req, res) => {
      const { targetBridge } = resolveAnalogReflectorAudioTarget();
      if (!Number.isInteger(targetBridge.usrpRxPort) || targetBridge.usrpRxPort <= 0 || targetBridge.usrpRxPort > 65535) {
        res.status(400).json({ error: 'Analog_Reflector has no valid USRP RX port configured.' });
        return;
      }

      const pttHeader = String(req.headers['x-usrp-ptt'] ?? '1').trim();
      const sourceHeader =
        String(req.headers['x-usrp-source'] ?? 'mic').trim().toLowerCase() === 'qx18b'
          ? 'qx18b'
          : 'mic';

      if (pttHeader === '0' || pttHeader === 'false') {
        stopUsrpTxSession(targetBridge.id);
        res.json({ ok: true, keyed: false });
        return;
      }

      const sess = getOrCreateUsrpTxSession(targetBridge, sourceHeader);
      const rawBuf = Buffer.isBuffer(req.body)
        ? req.body
        : req.body instanceof Uint8Array
        ? Buffer.from(req.body)
        : Buffer.alloc(0);
      if (rawBuf.length > 0) {
        enqueuePcmToUsrpTxSession(sess, rawBuf);
      }
      armUsrpTxWatchdog(sess, 1500);
      res.json({
        ok: true,
        keyed: true,
        queuedFrames: sess.queue.length,
        receivedBytes: sess.receivedBytes,
        peakSample: sess.peakSample,
        mode: hostEnv.mode,
      });
    }
  );

  // Live Host ALSA QX18B transmit for Analog_Reflector
  app.post('/api/analog-reflector/usrp-tx/host-qx18b', (req, res) => {
    const { targetBridge } = resolveAnalogReflectorAudioTarget();
    const action = String(req.body?.action ?? '').trim().toLowerCase();
    if (action !== 'start' && action !== 'stop') {
      res.status(400).json({ error: 'Action must be "start" or "stop".' });
      return;
    }

    if (action === 'stop') {
      stopUsrpTxSession(targetBridge.id);
      res.json({ ok: true, keyed: false });
      return;
    }

    if (!Number.isInteger(targetBridge.usrpRxPort) || targetBridge.usrpRxPort <= 0 || targetBridge.usrpRxPort > 65535) {
      res.status(400).json({ error: 'Analog_Reflector has no valid USRP RX port configured.' });
      return;
    }

    const alsaDev = (state.qx18b?.alsaInputDevice || 'default').trim();
    if (!/^[a-zA-Z0-9_:,.-]{1,64}$/.test(alsaDev)) {
      res.status(400).json({ error: 'Invalid QX18B ALSA input device configured.' });
      return;
    }

    refreshHostEnv();
    const sess = getOrCreateUsrpTxSession(targetBridge, 'qx18b');
    armUsrpTxWatchdog(sess, MAX_USRP_TX_DURATION_MS + 1000);

    if (hostEnv.mode === 'live-debian') {
      if (!sess.hostProc || sess.hostProc.killed) {
        const proc = spawn(
          'arecord',
          ['-D', alsaDev, '-f', 'S16_LE', '-r', '8000', '-c', '1', '-t', 'raw', '-q'],
          { stdio: ['ignore', 'pipe', 'pipe'] }
        );
        sess.hostProc = proc;
        proc.stdout?.on('data', (chunk: Buffer) => {
          enqueuePcmToUsrpTxSession(sess, chunk);
        });
        proc.on('error', (err) => {
          appendLog(
            'analog_reflector.service',
            'WARN',
            `Host QX18B ALSA capture error (${alsaDev}): ${err.message}`
          );
          stopUsrpTxSession(targetBridge.id, 'arecord error');
        });
        proc.on('close', () => {
          if (sess.hostProc === proc) {
            sess.hostProc = null;
          }
        });
      }
    }

    res.json({
      ok: true,
      keyed: true,
      source: 'host-qx18b',
      alsaDevice: alsaDev,
      mode: hostEnv.mode,
    });
  });

  app.post('/api/bridges/:id/test-tx', (req, res) => {
    const bridge = state.bridges.find((b) => b.id === req.params.id);
    if (!bridge) {
      res.status(404).json({ error: 'Bridge not found' });
      return;
    }
    if (!bridge.enabled) {
      res.status(409).json({ error: 'Bridge is disabled. Enable it before testing audio.' });
      return;
    }
    const direction = req.body?.direction === 'rx' ? 'rx' : 'tx';
    const durationMs = Math.max(2500, Math.min(15000, Number(req.body?.durationMs ?? 5500)));
    startQsoOnBridge(bridge, direction, durationMs);
    res.json({ ok: true, bridgeId: bridge.id, direction, durationMs });
  });

  app.post('/api/services/provision-all', async (_req, res) => {
    refreshHostEnv();
    syncAnalogBridgeServices();
    const dep = await deployAllConfigurations(true);
    const warnings = [...dep.warnings];
    const restarted = [...dep.restartedServices];
    let writtenCount = dep.writtenFiles.length;

    if (
      state.analogReflector &&
      (state.analogReflector.enableAtBoot || fs.existsSync('/opt/Analog_Reflector'))
    ) {
      try {
        const arDep = await deployAnalogReflectorConfiguration(true);
        writtenCount += arDep.writtenFiles.length;
        restarted.push(...arDep.restartedServices);
        warnings.push(...arDep.warnings);
      } catch (err) {
        warnings.push(`Analog_Reflector provision warning: ${(err as Error).message}`);
      }
    }

    syncAnalogBridgeServices();
    await refreshLiveSystemdStatus();
    refreshUsrpScopeTapIfActive();
    persistState();
    res.json({
      ok: true,
      writtenCount,
      restartedServices: Array.from(new Set(restarted)),
      warnings,
      services: state.services,
    });
  });

  let pendingHostPowerAction: 'reboot' | 'shutdown' | null = null;

  app.post('/api/system/power', (req, res) => {
    const rawAction = typeof req.body?.action === 'string' ? req.body.action.trim() : '';
    const confirmed = req.body?.confirm === true;

    if (rawAction !== 'reboot' && rawAction !== 'shutdown') {
      res.status(400).json({ error: 'Invalid power action. Must be "reboot" or "shutdown".' });
      return;
    }
    if (!confirmed) {
      res.status(400).json({ error: 'Explicit confirmation is required to reboot or shut down the host.' });
      return;
    }
    if (pendingHostPowerAction) {
      res.status(409).json({
        error: `A host ${pendingHostPowerAction} is already in progress.`,
      });
      return;
    }

    const action: 'reboot' | 'shutdown' = rawAction;
    const isLiveRootHost =
      process.platform === 'linux' &&
      process.env.DVSWITCH_LIVE_MODE === 'true' &&
      typeof process.getuid === 'function' &&
      process.getuid() === 0;

    const actionVerb = action === 'reboot' ? 'reboot' : 'shutdown';
    appendLog(
      'dvswitch-webgui.service',
      'WARN',
      isLiveRootHost
        ? `Host system ${actionVerb} requested by administrator via Services & Logs`
        : `Workbench simulation: host system ${actionVerb} requested (requires live Debian root mode)`
    );
    persistState();

    if (!isLiveRootHost) {
      res.json({
        ok: true,
        action,
        simulated: true,
        message: `Workbench preview: simulated host ${actionVerb}. Deploy to Debian 13 with DVSWITCH_LIVE_MODE=true as root to ${actionVerb} the machine.`,
      });
      return;
    }

    pendingHostPowerAction = action;
    res.status(202).json({
      ok: true,
      action,
      simulated: false,
      message:
        action === 'reboot'
          ? 'System reboot initiated. Wait 30–60 seconds and refresh this page once the host comes back online.'
          : 'System shutdown initiated. All DVSwitch services and the host OS are powering off safely.',
    });

    // Trigger systemd power command shortly after HTTP response flushes (no shell interpolation)
    setTimeout(() => {
      const systemctlArg = action === 'reboot' ? 'reboot' : 'poweroff';
      const fallbackBin = action === 'reboot' ? '/sbin/reboot' : '/sbin/poweroff';
      execFile('systemctl', [systemctlArg], { timeout: 15_000 }, (err) => {
        if (!err) return;
        execFile(fallbackBin, [], { timeout: 15_000 }, (fallbackErr) => {
          if (fallbackErr) {
            pendingHostPowerAction = null;
            appendLog(
              'dvswitch-webgui.service',
              'ERROR',
              `Host ${actionVerb} command failed: ${fallbackErr.message}`
            );
            persistState();
          }
        });
      });
    }, 1200);
  });

  app.post('/api/services/:unit/:action', async (req, res) => {
    const { unit, action } = req.params;
    if (!isAllowedSystemdUnit(unit)) {
      res.status(400).json({ error: 'Unknown systemd service unit' });
      return;
    }
    if (!['start', 'stop', 'restart'].includes(action)) {
      res.status(400).json({ error: 'Invalid service action' });
      return;
    }

    refreshHostEnv();
    syncAnalogBridgeServices();

    const service = state.services.find((s) => s.unit === unit);
    if (!service) {
      res.status(404).json({ error: 'Service not registered' });
      return;
    }

    if (hostEnv.mode === 'live-debian') {
      const matchedReflector = state.reflectors.find(
        (r) => getReflectorServiceUnit(r) === unit
      );
      // Auto-provision missing template units and instance configs before starting/restarting
      let matchedBridgeForUnit: BridgeConfig | undefined;
      if (action === 'start' || action === 'restart') {
        const tmplMatch = unit.match(
          /^(analog_bridge|mmdvm_bridge|md380-emu|stfu|ysfgateway|p25gateway|nxdngateway)@([a-z0-9_-]+)\.service$/
        );
        if (tmplMatch) {
          const slug = tmplMatch[2];
          const matchedBridge = state.bridges.find((b) => getBridgeInstanceSlug(b) === slug);
          matchedBridgeForUnit = matchedBridge;
          if (matchedBridge) {
            provisionBridgeInstanceFiles(matchedBridge, { writeSharedConfigs: false });
            try {
              await execFileAsync('systemctl', ['daemon-reload']);
            } catch {
              // Non-fatal
            }
            await execFileAsync('systemctl', ['reset-failed', unit]).catch(() => undefined);
            if (matchedBridge.enabled) {
              await execFileAsync('systemctl', ['enable', unit]).catch(() => undefined);
            }
          }
        } else if (unit === 'analog_reflector.service' && fs.existsSync('/opt/Analog_Reflector')) {
          await deployAnalogReflectorConfiguration(false);
        } else if (unit === 'mmdvm_bridge.service' && fs.existsSync('/opt/MMDVM_Bridge')) {
          const w: string[] = [];
          const f: string[] = [];
          safeWriteFileInDir('/opt/MMDVM_Bridge', 'MMDVM_Bridge.ini', generateMmdvmBridgeIni(state.station, state.bridges, state.webPyuc), f, w);
          safeWriteFileInDir('/opt/MMDVM_Bridge', 'DVSwitch.ini', generateDvswitchIni(state.bridges, state.station), f, w);
        } else if (unit === 'ysfgateway.service' && fs.existsSync('/opt/YSFGateway')) {
          const w: string[] = [];
          const f: string[] = [];
          safeWriteFileInDir('/opt/YSFGateway', 'YSFGateway.ini', generateYsfGatewayIni(state.station, state.bridges), f, w);
        } else if (unit === 'p25gateway.service' && fs.existsSync('/opt/P25Gateway')) {
          const w: string[] = [];
          const f: string[] = [];
          safeWriteFileInDir('/opt/P25Gateway', 'P25Gateway.ini', generateP25GatewayIni(state.station, state.bridges), f, w);
        } else if (unit === 'nxdngateway.service' && fs.existsSync('/opt/NXDNGateway')) {
          const w: string[] = [];
          const f: string[] = [];
          safeWriteFileInDir('/opt/NXDNGateway', 'NXDNGateway.ini', generateNxdnGatewayIni(state.station, state.bridges), f, w);
        } else if (matchedReflector) {
          const resolvedBin = resolveReflectorBinaryPath(matchedReflector.type);
          if (!resolvedBin) {
            const binName = getReflectorBinaryName(matchedReflector.type);
            const msg = `${binName} binary is not installed on this server. Run the DVReflectors Suite installer from Systems Installer first.`;
            appendLog(unit, 'ERROR', msg);
            res.status(400).json({ error: msg, service });
            return;
          }
          await deployReflectorInstance(matchedReflector, false);
        }
      }
      try {
        await execFileAsync('systemctl', [action, unit]);
      } catch (err) {
        appendLog(unit, 'ERROR', `systemctl ${action} ${unit} failed: ${(err as Error).message}`);
        res.status(500).json({ error: `Failed to ${action} ${unit}: ${(err as Error).message}` });
        return;
      }
      if (
        (unit === 'analog_reflector.service' || matchedReflector || matchedBridgeForUnit) &&
        (action === 'start' || action === 'restart')
      ) {
        await new Promise((r) =>
          setTimeout(r, unit === 'analog_reflector.service' ? 1800 : matchedReflector ? 1200 : 800)
        );
      }
      await refreshLiveSystemdStatus();
      if (action === 'start' || action === 'restart') {
        refreshUsrpScopeTapIfActive();
      }
      if (
        unit === 'analog_reflector.service' &&
        (action === 'start' || action === 'restart') &&
        service.status !== 'running'
      ) {
        const diagLines = await readAnalogReflectorDiagnostics(state.analogReflector.logFileName);
        for (const line of diagLines.slice(-6)) {
          appendLog(unit, 'ERROR', line);
        }
        const summary =
          diagLines.find((l) => /fatal|error|eaddrinuse|enoent|eacces|failed/i.test(l)) ??
          diagLines[diagLines.length - 1] ??
          'exited shortly after launch (check /var/log/dvswitch/Analog_Reflector.log)';
        persistState();
        res.status(500).json({
          error: `analog_reflector.service failed after ${action}: ${summary}`,
          service,
        });
        return;
      }
      if (
        (matchedReflector || matchedBridgeForUnit) &&
        (action === 'start' || action === 'restart') &&
        service.status !== 'running'
      ) {
        const diagLines = await readUnitJournalDiagnostics(unit, 10);
        for (const line of diagLines.slice(-6)) {
          appendLog(unit, 'ERROR', line);
        }
        const summary =
          diagLines.find((l) => /error|fail|cannot|unable|status=|denied|missing|exited/i.test(l)) ??
          diagLines[diagLines.length - 1] ??
          `exited shortly after launch (state: ${service.subState || service.status})`;
        persistState();
        res.status(500).json({
          error: `${unit} failed after ${action}: ${summary}`,
          service,
        });
        return;
      }
      appendLog(
        unit,
        action === 'stop' ? 'WARN' : 'INFO',
        `Service ${unit}: systemctl ${action} succeeded${service.pid ? ` (PID ${service.pid})` : ''}`
      );
      persistState();
      res.json(service);
      return;
    }

    if (action === 'stop') {
      service.status = 'stopped';
      service.pid = null;
      service.cpuPct = 0;
      service.memoryMb = 0;
      service.uptimeSec = 0;
      appendLog(unit, 'WARN', `Service ${unit} stopped by operator`);
    } else if (action === 'start') {
      service.status = 'running';
      service.pid = service.pid ?? 2100 + Math.floor(Math.random() * 800);
      service.memoryMb = service.memoryMb || Number((9 + Math.random() * 18).toFixed(1));
      service.cpuPct = Number((0.4 + Math.random() * 1.4).toFixed(1));
      service.uptimeSec = 1;
      appendLog(unit, 'INFO', `Service ${unit} started (PID ${service.pid})`);
    } else {
      service.status = 'running';
      service.pid = 2100 + Math.floor(Math.random() * 800);
      service.memoryMb = Number((10 + Math.random() * 16).toFixed(1));
      service.cpuPct = Number((0.5 + Math.random() * 1.5).toFixed(1));
      service.uptimeSec = 1;
      appendLog(unit, 'INFO', `Service ${unit} reloaded & restarted (PID ${service.pid})`);
    }

    persistState();
    res.json(service);
  });

  app.put('/api/installer/options', async (req, res) => {
    const patch = req.body as Partial<InstallerOptions>;
    const rawPort = Number(patch.webGuiPort);
    const validPort =
      patch.webGuiPort !== undefined && Number.isInteger(rawPort) && rawPort >= 1 && rawPort <= 65535
        ? rawPort
        : state.installer.webGuiPort;

    const rawHttpsPort = Number(patch.webGuiHttpsPort);
    const validHttpsPort =
      patch.webGuiHttpsPort !== undefined &&
      Number.isInteger(rawHttpsPort) &&
      rawHttpsPort >= 1 &&
      rawHttpsPort <= 65535
        ? rawHttpsPort
        : state.installer.webGuiHttpsPort ?? DEFAULT_HTTPS_PORT;

    const rawIaxPort = Number(patch.aslIaxPort);
    const validIaxPort =
      patch.aslIaxPort !== undefined && Number.isInteger(rawIaxPort) && rawIaxPort >= 1 && rawIaxPort <= 65535
        ? rawIaxPort
        : state.installer.aslIaxPort ?? 4569;

    const nextCertPath =
      patch.webGuiTlsCertPath !== undefined
        ? sanitizeTlsFilePath(patch.webGuiTlsCertPath, DEFAULT_TLS_CERT_PATH)
        : state.installer.webGuiTlsCertPath ?? DEFAULT_TLS_CERT_PATH;
    const nextKeyPath =
      patch.webGuiTlsKeyPath !== undefined
        ? sanitizeTlsFilePath(patch.webGuiTlsKeyPath, DEFAULT_TLS_KEY_PATH)
        : state.installer.webGuiTlsKeyPath ?? DEFAULT_TLS_KEY_PATH;

    const tlsSettingsChanged =
      patch.webGuiHttpsEnabled !== undefined ||
      patch.webGuiHttpsPort !== undefined ||
      patch.webGuiTlsCertPath !== undefined ||
      patch.webGuiTlsKeyPath !== undefined;

    const nextLookupMethod =
      patch.aslNodeLookupMethod !== undefined
        ? sanitizeAslNodeLookupMethod(patch.aslNodeLookupMethod, 'dns')
        : sanitizeAslNodeLookupMethod(
            state.installer.aslNodeLookupMethod ?? state.allstar.nodeLookupMethod,
            'dns'
          );

    const wasAnalogReflectorSelected = Boolean(state.installer.installAnalogReflector);
    state.installer = {
      ...state.installer,
      ...patch,
      webGuiPort: validPort,
      webGuiHttpsEnabled:
        typeof patch.webGuiHttpsEnabled === 'boolean'
          ? patch.webGuiHttpsEnabled
          : state.installer.webGuiHttpsEnabled !== false,
      webGuiHttpsPort: validHttpsPort,
      webGuiTlsCertPath: nextCertPath,
      webGuiTlsKeyPath: nextKeyPath,
      webGuiRedirectHttpToHttps:
        typeof patch.webGuiRedirectHttpToHttps === 'boolean'
          ? patch.webGuiRedirectHttpToHttps
          : Boolean(state.installer.webGuiRedirectHttpToHttps),
      aslIaxPort: validIaxPort,
      installQx18b:
        typeof patch.installQx18b === 'boolean'
          ? patch.installQx18b
          : Boolean(state.installer.installQx18b),
      installAsl3UpdateNodelist:
        typeof patch.installAsl3UpdateNodelist === 'boolean'
          ? patch.installAsl3UpdateNodelist
          : Boolean(state.installer.installAsl3UpdateNodelist),
      ...(typeof patch.installDvReflectors === 'boolean'
        ? {
            installDvReflectors: patch.installDvReflectors,
            installYsfReflector: patch.installDvReflectors,
            installP25Reflector: patch.installDvReflectors,
            installNxdnReflector: patch.installDvReflectors,
          }
        : {}),
      aslNodeLookupMethod: nextLookupMethod,
      initialInstallCompleted: state.installer.initialInstallCompleted,
    };
    if (patch.installAnalogReflector === true && !wasAnalogReflectorSelected) {
      state.analogReflector = {
        ...state.analogReflector,
        enableAtBoot: true,
      };
    }
    state.allstar = {
      ...state.allstar,
      nodeLookupMethod: nextLookupMethod,
      ...(patch.aslIaxPort !== undefined ? { iaxPort: validIaxPort } : {}),
    };
    syncQx18bAslNode();
    syncAnalogBridgeServices();
    persistState();

    // If node_lookup_method changed on a live Debian host with rpt.conf present, apply it immediately
    if (
      patch.aslNodeLookupMethod !== undefined &&
      hostEnv.mode === 'live-debian' &&
      fs.existsSync('/etc/asterisk/rpt.conf')
    ) {
      try {
        const currentRpt = fs.readFileSync('/etc/asterisk/rpt.conf', 'utf8');
        const patchedRpt = uncommentRptConfPermanentFunctions(
          patchRptConfNodeLookupMethod(currentRpt, nextLookupMethod)
        );
        if (patchedRpt !== currentRpt) {
          fs.writeFileSync('/etc/asterisk/rpt.conf', patchedRpt, 'utf8');
          appendLog(
            'asterisk.service',
            'INFO',
            `Updated [general] node_lookup_method = ${nextLookupMethod} in /etc/asterisk/rpt.conf`
          );
        }
      } catch {
        // Non-fatal if rpt.conf is read-only
      }
    }

    // Live-apply HTTPS listener changes when running in production / Debian host
    if (tlsSettingsChanged && (process.env.NODE_ENV === 'production' || hostEnv.mode === 'live-debian')) {
      if (resolveEffectiveHttpsPort() !== PORT) {
        await startOrReloadHttpsListener(app);
      }
    }

    res.json(state.installer);
  });

  app.get('/api/installer/script', (_req, res) => {
    const script = generateDebian13InstallerScript(
      state.station,
      state.bridges,
      state.installer,
      Boolean(state.analogReflector.enableAtBoot),
      state.analogReflector
    );
    res.setHeader('Content-Type', 'text/x-shellscript; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="install-dvswitch-debian13.sh"');
    res.send(script);
  });

  // Strict allowlist of individually manageable services/packages
  interface ManagedComponentDef {
    key: string;
    optionKey: keyof InstallerOptions;
    label: string;
    pkg: string;
    unit: string;
    kind: 'apt' | 'source';
  }

  const MANAGED_COMPONENTS: ManagedComponentDef[] = [
    { key: 'mmdvm-bridge', optionKey: 'installMmdvmBridge', label: 'MMDVM_Bridge', pkg: 'mmdvm-bridge', unit: 'mmdvm_bridge.service', kind: 'apt' },
    { key: 'analog-bridge', optionKey: 'installAnalogBridge', label: 'Analog_Bridge', pkg: 'analog-bridge', unit: 'analog_bridge.service', kind: 'apt' },
    { key: 'md380-emu', optionKey: 'installMd380Emu', label: 'md380-emu Vocoder', pkg: 'md380-emu', unit: 'md380-emu.service', kind: 'apt' },
    { key: 'ysfgateway', optionKey: 'installYsfGateway', label: 'YSFGateway', pkg: 'ysfgateway', unit: 'ysfgateway.service', kind: 'apt' },
    { key: 'p25gateway', optionKey: 'installP25Gateway', label: 'P25Gateway', pkg: 'p25gateway', unit: 'p25gateway.service', kind: 'apt' },
    { key: 'nxdngateway', optionKey: 'installNxdnGateway', label: 'NXDNGateway', pkg: 'nxdngateway', unit: 'nxdngateway.service', kind: 'apt' },
    { key: 'dvreflectors', optionKey: 'installDvReflectors', label: 'DVReflectors Suite (YSF / P25 / NXDN)', pkg: 'DVReflectors', unit: 'ysfreflector.service', kind: 'source' },
    { key: 'analog-reflector', optionKey: 'installAnalogReflector', label: 'Analog_Reflector', pkg: 'analog-reflector', unit: 'analog_reflector.service', kind: 'apt' },
    { key: 'qx18b-usrp', optionKey: 'installQx18b', label: 'QX-18B USB Speaker-Mic (Python USRP)', pkg: 'qx18b-usrp', unit: 'qx18b-usrp.service', kind: 'source' },
    { key: 'asl3', optionKey: 'installLocalAllStarLink', label: 'AllStarLink 3 (Asterisk)', pkg: 'asl3', unit: 'asterisk.service', kind: 'apt' },
    { key: 'asl3-update-nodelist', optionKey: 'installAsl3UpdateNodelist', label: 'ASL3 Update Nodelist', pkg: 'asl3-update-nodelist', unit: 'asl3-update-nodelist.timer', kind: 'apt' },
  ];

  const MANAGED_COMPONENT_MAP = new Map(MANAGED_COMPONENTS.map((c) => [c.key, c]));

  const isLiveRoot = () =>
    process.env.DVSWITCH_LIVE_MODE === 'true' &&
    typeof process.getuid === 'function' &&
    process.getuid() === 0;

  async function inspectManagedPackages(refreshIndex: boolean): Promise<{
    checkedAt: string;
    mode: 'live-debian' | 'workbench';
    packages: InstallerPackageStatus[];
  }> {
    const live = hostEnv.mode === 'live-debian';
    if (live && refreshIndex && isLiveRoot()) {
      try {
        await execFileAsync('apt-get', ['update', '-qq'], { timeout: 60_000 });
      } catch {
        // Continue checking even if apt update had a transient mirror error
      }
    }

    const packages: InstallerPackageStatus[] = [];

    for (const comp of MANAGED_COMPONENTS) {
      if (!live) {
        const installed =
          comp.key === 'dvreflectors'
            ? Boolean(
                state.installer.installDvReflectors ||
                  state.installer.installYsfReflector ||
                  state.installer.installP25Reflector ||
                  state.installer.installNxdnReflector
              )
            : Boolean(state.installer[comp.optionKey]);
        const bootEnabled =
          comp.key === 'analog-reflector'
            ? Boolean(state.analogReflector.enableAtBoot)
            : comp.key === 'dvreflectors'
            ? state.reflectors.some((r) => r.enableAtBoot)
            : comp.key === 'qx18b-usrp'
            ? Boolean(installed && state.qx18b.enableAtBoot)
            : installed;
        const simVersion =
          comp.key === 'qx18b-usrp'
            ? 'pyUSRP-1.0'
            : comp.key === 'dvreflectors'
            ? 'nostar/DVReflectors (YSF/P25/NXDN)'
            : comp.kind === 'source'
            ? 'git-main'
            : '1.6.4-deb13';
        packages.push({
          key: comp.key,
          optionKey: comp.optionKey,
          label: comp.label,
          pkg: comp.pkg,
          unit: comp.unit,
          kind: comp.kind,
          installed,
          installedVersion: installed ? simVersion : null,
          candidateVersion: simVersion,
          updateAvailable: false,
          bootEnabled,
        });
        continue;
      }

      let bootEnabled = false;
      try {
        const { stdout } = await execFileAsync('systemctl', ['is-enabled', comp.unit], { timeout: 5000 });
        bootEnabled = stdout.trim() === 'enabled';
      } catch {
        bootEnabled = false;
      }

      if (comp.key === 'qx18b-usrp') {
        const scriptExists = fs.existsSync('/opt/qx18b-usrp/qx18b_usrp.py');
        packages.push({
          key: comp.key,
          optionKey: comp.optionKey,
          label: comp.label,
          pkg: comp.pkg,
          unit: comp.unit,
          kind: comp.kind,
          installed: scriptExists,
          installedVersion: scriptExists ? 'pyUSRP-1.0' : null,
          candidateVersion: 'pyUSRP-1.0',
          updateAvailable: false,
          bootEnabled,
        });
        continue;
      }

      if (comp.key === 'dvreflectors' || comp.kind === 'source') {
        const ysfBin = fs.existsSync('/usr/local/bin/YSFReflector');
        const p25Bin =
          fs.existsSync('/usr/local/bin/P25Reflector') || fs.existsSync('/opt/P25Reflector/P25Reflector');
        const nxdnBin = fs.existsSync('/usr/local/bin/NXDNReflector');
        const installedBins = [ysfBin ? 'YSF' : null, p25Bin ? 'P25' : null, nxdnBin ? 'NXDN' : null].filter(
          (x): x is string => Boolean(x)
        );
        const anyInstalled = installedBins.length > 0;
        const allSourceBinsInstalled =
          ysfBin && fs.existsSync('/usr/local/bin/P25Reflector') && nxdnBin;
        const srcDir = '/usr/local/src/DVReflectors';
        let localShaStr: string | null = null;
        let candidateVersion: string | null = null;
        let updateAvailable = false;

        if (!bootEnabled && anyInstalled) {
          for (const unit of ['ysfreflector.service', 'p25reflector.service', 'nxdnreflector.service']) {
            try {
              const { stdout } = await execFileAsync('systemctl', ['is-enabled', unit], { timeout: 3000 });
              if (stdout.trim() === 'enabled') {
                bootEnabled = true;
                break;
              }
            } catch {
              // Ignore
            }
          }
        }

        if (fs.existsSync(path.join(srcDir, '.git'))) {
          try {
            const { stdout: localSha } = await execFileAsync(
              'git',
              ['-C', srcDir, 'rev-parse', '--short', 'HEAD'],
              { timeout: 8000 }
            );
            if (localSha.trim()) localShaStr = localSha.trim();
            if (refreshIndex) {
              await execFileAsync('git', ['-C', srcDir, 'fetch', '--quiet', 'origin'], { timeout: 25_000 });
            }
            for (const ref of ['origin/HEAD', 'origin/main', 'origin/master']) {
              try {
                const { stdout: remoteSha } = await execFileAsync(
                  'git',
                  ['-C', srcDir, 'rev-parse', '--short', ref],
                  { timeout: 8000 }
                );
                if (remoteSha.trim()) {
                  candidateVersion = remoteSha.trim();
                  updateAvailable = Boolean(
                    anyInstalled && localShaStr && candidateVersion !== localShaStr
                  );
                  break;
                }
              } catch {
                // Try next remote ref
              }
            }
          } catch {
            // Non-fatal git inspection failure
          }
        }

        // If only a subset of the 3 DVReflectors binaries is installed, surface an update so one click builds all 3
        if (anyInstalled && !allSourceBinsInstalled) {
          updateAvailable = true;
          candidateVersion = candidateVersion
            ? `${candidateVersion} (YSF/P25/NXDN)`
            : 'YSF/P25/NXDN';
        }

        const installedVersion = anyInstalled
          ? `${localShaStr ?? 'installed'} (${installedBins.join('/')})`
          : null;

        packages.push({
          key: comp.key,
          optionKey: comp.optionKey,
          label: comp.label,
          pkg: comp.pkg,
          unit: comp.unit,
          kind: comp.kind,
          installed: anyInstalled,
          installedVersion,
          candidateVersion,
          updateAvailable,
          bootEnabled,
        });
        continue;
      }

      let installed = false;
      let installedVersion: string | null = null;
      let candidateVersion: string | null = null;

      try {
        const { stdout } = await execFileAsync(
          'dpkg-query',
          ['-W', '-f=${Status}\\t${Version}\\n', comp.pkg],
          { timeout: 5000 }
        );
        const [statusStr, verStr] = stdout.trim().split('\t');
        if (statusStr && statusStr.includes('install ok installed')) {
          installed = true;
          installedVersion = verStr?.trim() || null;
        }
      } catch {
        installed = false;
      }

      try {
        const { stdout } = await execFileAsync('apt-cache', ['policy', comp.pkg], { timeout: 5000 });
        const candMatch = stdout.match(/^\s*Candidate:\s*(.+)$/m);
        if (candMatch && candMatch[1].trim() !== '(none)') {
          candidateVersion = candMatch[1].trim();
        }
      } catch {
        // Ignore apt-cache lookup failure
      }

      const updateAvailable = Boolean(
        installed &&
          installedVersion &&
          candidateVersion &&
          candidateVersion !== installedVersion
      );

      packages.push({
        key: comp.key,
        optionKey: comp.optionKey,
        label: comp.label,
        pkg: comp.pkg,
        unit: comp.unit,
        kind: comp.kind,
        installed,
        installedVersion,
        candidateVersion,
        updateAvailable,
        bootEnabled,
      });
    }

    return {
      checkedAt: new Date().toISOString(),
      mode: live ? 'live-debian' : 'workbench',
      packages,
    };
  }

  function runLoggedCommand(
    cmd: string,
    args: string[],
    pushLog: (line: string) => void,
    cwd?: string
  ): Promise<number> {
    return new Promise((resolve) => {
      pushLog(`$ ${cmd} ${args.join(' ')}`);
      const child = spawn(cmd, args, {
        cwd,
        env: { ...process.env, DEBIAN_FRONTEND: 'noninteractive' },
      });
      child.stdout.on('data', (chunk: Buffer) => {
        for (const line of chunk.toString('utf8').split('\n')) {
          if (line.trim()) pushLog(line);
        }
      });
      child.stderr.on('data', (chunk: Buffer) => {
        for (const line of chunk.toString('utf8').split('\n')) {
          if (line.trim()) pushLog(`[stderr] ${line}`);
        }
      });
      child.on('error', (err) => {
        pushLog(`[ERROR] ${err.message}`);
        resolve(1);
      });
      child.on('close', (code) => {
        resolve(code ?? 1);
      });
    });
  }

  async function executeSingleComponentAction(
    comp: ManagedComponentDef,
    action: 'install' | 'remove' | 'upgrade',
    pushLog: (line: string) => void
  ): Promise<number> {
    const setInstallerFlag = (flagKey: keyof InstallerOptions, value: boolean) => {
      (state.installer as unknown as Record<string, unknown>)[flagKey] = value;
    };

    const canRunLive = isLiveRoot();
    if (!canRunLive) {
      pushLog(`[workbench] Simulated ${action} for ${comp.label} (${comp.pkg}) — only this component touched.`);
      if (action === 'install') {
        setInstallerFlag(comp.optionKey, true);
        if (comp.key === 'dvreflectors') {
          state.installer.installDvReflectors = true;
          state.installer.installYsfReflector = true;
          state.installer.installP25Reflector = true;
          state.installer.installNxdnReflector = true;
        }
      } else if (action === 'remove') {
        setInstallerFlag(comp.optionKey, false);
        if (comp.key === 'dvreflectors') {
          state.installer.installDvReflectors = false;
          state.installer.installYsfReflector = false;
          state.installer.installP25Reflector = false;
          state.installer.installNxdnReflector = false;
        }
        if (comp.key === 'qx18b-usrp') {
          state.qx18b.enabled = false;
        }
      }
      if (comp.key === 'qx18b-usrp') {
        syncQx18bAslNode();
      }
      syncAnalogBridgeServices();
      persistState();
      return 0;
    }

    if (comp.key === 'qx18b-usrp') {
      if (action === 'remove') {
        pushLog('Stopping and disabling qx18b-usrp.service...');
        await runLoggedCommand('systemctl', ['disable', '--now', 'qx18b-usrp.service'], pushLog);
        await runLoggedCommand('systemctl', ['reset-failed', 'qx18b-usrp.service'], pushLog);
        if (fs.existsSync('/etc/systemd/system/qx18b-usrp.service')) {
          fs.unlinkSync('/etc/systemd/system/qx18b-usrp.service');
          pushLog('Removed /etc/systemd/system/qx18b-usrp.service');
        }
        if (fs.existsSync('/opt/qx18b-usrp')) {
          fs.rmSync('/opt/qx18b-usrp', { recursive: true, force: true });
          pushLog('Removed /opt/qx18b-usrp');
        }
        await runLoggedCommand('systemctl', ['daemon-reload'], pushLog);
        state.installer.installQx18b = false;
        state.qx18b.enabled = false;
        hostEnv.qx18bInstalled = false;
        const { removedNodeNumber } = syncQx18bAslNode();
        if (removedNodeNumber && fs.existsSync('/etc/asterisk/rpt.d')) {
          const stillUsed = getAllStarNodes(state.allstar).some(
            (n) => n.nodeNumber.replace(/\D/g, '').trim() === removedNodeNumber
          );
          if (!stillUsed) {
            const stalePath = path.join('/etc/asterisk/rpt.d', getAslNodeFileName(removedNodeNumber));
            if (stalePath.startsWith('/etc/asterisk/rpt.d/') && fs.existsSync(stalePath)) {
              try {
                fs.unlinkSync(stalePath);
                pushLog(`Removed dedicated QX-18B ASL node config ${stalePath}`);
              } catch {
                // Non-fatal
              }
            }
          }
          try {
            await deployAllStarConfigurations(false);
          } catch {
            // Non-fatal
          }
        }
        syncAnalogBridgeServices();
        await refreshLiveSystemdStatus();
        persistState();
        return 0;
      }

      // Install or update optional QX-18B USB Speaker-Mic Python USRP Client
      let code = await runLoggedCommand('apt-get', ['update', '-qq'], pushLog);
      if (code !== 0) return code;
      code = await runLoggedCommand(
        'apt-get',
        ['install', '-y', '--no-install-recommends', 'python3-pyaudio', 'alsa-utils'],
        pushLog
      );
      if (code !== 0) return code;

      fs.mkdirSync('/opt/qx18b-usrp', { recursive: true, mode: 0o755 });
      const pyUcIniPath = '/opt/qx18b-usrp/pyUC.ini';
      if (action === 'install' || !fs.existsSync(pyUcIniPath)) {
        fs.writeFileSync(pyUcIniPath, generateQx18bPyUcIni(state.station, state.qx18b), 'utf8');
        pushLog(`Wrote ${pyUcIniPath}`);
      }
      const pyScriptPath = '/opt/qx18b-usrp/qx18b_usrp.py';
      fs.writeFileSync(pyScriptPath, generateQx18bPythonScript(state.station, state.qx18b), 'utf8');
      fs.chmodSync(pyScriptPath, 0o755);
      pushLog(`Wrote ${pyScriptPath}`);

      const unitPath = '/etc/systemd/system/qx18b-usrp.service';
      fs.writeFileSync(unitPath, generateQx18bSystemdUnit(), 'utf8');
      pushLog(`Wrote ${unitPath}`);
      await runLoggedCommand('systemctl', ['daemon-reload'], pushLog);

      state.installer.installQx18b = true;
      hostEnv.qx18bInstalled = true;
      pushLog('Installed QX-18B USB Speaker-Mic (Python USRP). Open ASL Configuration → QX18b (USRP) to select a single ASL node and deploy.');
      syncAnalogBridgeServices();
      await refreshLiveSystemdStatus();
      persistState();
      return 0;
    }

    if (comp.key === 'dvreflectors' || comp.kind === 'source') {
      const srcDir = '/usr/local/src/DVReflectors';
      const repoUrl = 'https://github.com/nostar/DVReflectors.git';
      const reflectorSuites: Array<{ subdir: string; binary: string; configDir: string; logDir: string }> = [
        { subdir: 'YSFReflector', binary: 'YSFReflector', configDir: '/etc/YSFReflector', logDir: '/var/log/YSFReflector' },
        { subdir: 'P25Reflector', binary: 'P25Reflector', configDir: '/etc/P25Reflector', logDir: '/var/log/P25Reflector' },
        { subdir: 'NXDNReflector', binary: 'NXDNReflector', configDir: '/etc/NXDNReflector', logDir: '/var/log/NXDNReflector' },
      ];

      if (action === 'remove') {
        const unitsToStop = new Set<string>([
          'ysfreflector.service',
          'p25reflector.service',
          'nxdnreflector.service',
          ...state.reflectors.map((r) => getReflectorServiceUnit(r)),
        ]);
        const systemdDir = path.resolve('/etc/systemd/system');
        for (const unit of unitsToStop) {
          if (!isAllowedSystemdUnit(unit)) continue;
          pushLog(`Stopping and disabling ${unit}...`);
          await runLoggedCommand('systemctl', ['disable', '--now', unit], pushLog);
          await runLoggedCommand('systemctl', ['reset-failed', unit], pushLog);
          const unitPath = path.resolve(systemdDir, unit);
          if (unitPath.startsWith(`${systemdDir}${path.sep}`) && fs.existsSync(unitPath)) {
            fs.unlinkSync(unitPath);
            pushLog(`Removed ${unitPath}`);
          }
        }
        for (const bin of [
          '/usr/local/bin/YSFReflector',
          '/usr/local/bin/P25Reflector',
          '/usr/local/bin/NXDNReflector',
        ]) {
          if (fs.existsSync(bin)) {
            fs.unlinkSync(bin);
            pushLog(`Removed ${bin}`);
          }
        }
        await runLoggedCommand('systemctl', ['daemon-reload'], pushLog);
        state.installer.installDvReflectors = false;
        state.installer.installYsfReflector = false;
        state.installer.installP25Reflector = false;
        state.installer.installNxdnReflector = false;
        refreshHostEnv();
        syncAnalogBridgeServices();
        await refreshLiveSystemdStatus();
        persistState();
        return 0;
      }

      // Install or upgrade YSFReflector, P25Reflector, and NXDNReflector from nostar/DVReflectors
      let code = await runLoggedCommand('apt-get', ['update', '-qq'], pushLog);
      if (code !== 0) return code;
      code = await runLoggedCommand('apt-get', ['install', '-y', 'git', 'build-essential'], pushLog);
      if (code !== 0) return code;

      fs.mkdirSync('/usr/local/src', { recursive: true });
      fs.mkdirSync('/usr/local/bin', { recursive: true });
      if (fs.existsSync(path.join(srcDir, '.git'))) {
        code = await runLoggedCommand('git', ['-C', srcDir, 'pull', '--ff-only'], pushLog);
        if (code !== 0) {
          pushLog('Fast-forward pull failed; resetting to clean upstream clone...');
          fs.rmSync(srcDir, { recursive: true, force: true });
          code = await runLoggedCommand('git', ['clone', '--depth', '1', repoUrl, srcDir], pushLog);
        }
      } else {
        if (fs.existsSync(srcDir)) {
          fs.rmSync(srcDir, { recursive: true, force: true });
        }
        code = await runLoggedCommand('git', ['clone', '--depth', '1', repoUrl, srcDir], pushLog);
      }
      if (code !== 0) return code;

      const jobs = String(Math.max(1, os.cpus().length));
      for (const suite of reflectorSuites) {
        const buildDir = path.join(srcDir, suite.subdir);
        if (!fs.existsSync(path.join(buildDir, 'Makefile'))) {
          pushLog(`[ERROR] Makefile not found in ${buildDir}`);
          return 2;
        }
        pushLog(`==> Building ${suite.binary} from ${buildDir}...`);
        await runLoggedCommand('make', ['-C', buildDir, 'clean'], pushLog);
        code = await runLoggedCommand('make', ['-C', buildDir, `-j${jobs}`], pushLog);
        if (code !== 0) return code;

        const builtBinary = path.join(buildDir, suite.binary);
        if (!fs.existsSync(builtBinary)) {
          pushLog(`[ERROR] Compiled binary ${builtBinary} was not produced`);
          return 2;
        }
        const installTarget = path.join('/usr/local/bin', suite.binary);
        const tempTarget = `${installTarget}.new`;
        fs.copyFileSync(builtBinary, tempTarget);
        fs.chmodSync(tempTarget, 0o755);
        fs.renameSync(tempTarget, installTarget);
        fs.mkdirSync(suite.configDir, { recursive: true });
        fs.mkdirSync(suite.logDir, { recursive: true });
        pushLog(`Installed ${installTarget}`);
      }

      fs.mkdirSync('/var/lib/mmdvm', { recursive: true });
      const bundledLookups: Array<{ src: string; dst: string }> = [
        { src: path.join(srcDir, 'NXDNReflector', 'NXDN.csv'), dst: '/var/lib/mmdvm/NXDN.csv' },
        { src: path.join(srcDir, 'P25Reflector', 'DMRIds.dat'), dst: '/var/lib/mmdvm/DMRIds.dat' },
      ];
      for (const lookup of bundledLookups) {
        if (!fs.existsSync(lookup.dst) && fs.existsSync(lookup.src)) {
          fs.copyFileSync(lookup.src, lookup.dst);
          pushLog(`Installed lookup file ${lookup.dst}`);
        }
      }
      for (const ref of state.reflectors) {
        const dep = await deployReflectorInstance(ref, true);
        for (const wf of dep.writtenFiles) {
          pushLog(`Wrote ${wf}`);
        }
        for (const w of dep.warnings) {
          pushLog(`[WARN] ${w}`);
        }
      }

      state.installer.installDvReflectors = true;
      state.installer.installYsfReflector = true;
      state.installer.installP25Reflector = true;
      state.installer.installNxdnReflector = true;
      refreshHostEnv();
      syncAnalogBridgeServices();
      await refreshLiveSystemdStatus();
      persistState();
      return 0;
    }

    // APT-managed single component
    if (action === 'remove') {
      pushLog(`Stopping and disabling ${comp.unit} before removing ${comp.pkg}...`);
      await runLoggedCommand('systemctl', ['disable', '--now', comp.unit], pushLog);
      await runLoggedCommand('systemctl', ['reset-failed', comp.unit], pushLog);
      let code: number;
      if (comp.key === 'asl3') {
        // asl3 is a metapackage; purge asl3 + its core asterisk subpackages so a future reinstall
        // cleanly restores all /etc/asterisk/*.conf conffiles instead of leaving orphaned/missing configs.
        const aslCandidates = [
          'asl3',
          'asl3-asterisk',
          'asl3-asterisk-config',
          'asl3-asterisk-modules',
          'asl3-menu',
        ];
        const installedAslPkgs: string[] = [];
        for (const pkgName of aslCandidates) {
          try {
            const { stdout } = await execFileAsync('dpkg-query', ['-W', '-f=${Status}', pkgName], {
              timeout: 5000,
            });
            if (stdout.includes('installed') || stdout.includes('config-files')) {
              installedAslPkgs.push(pkgName);
            }
          } catch {
            // Package not installed
          }
        }
        const pkgsToPurge = installedAslPkgs.length > 0 ? installedAslPkgs : ['asl3'];
        code = await runLoggedCommand('apt-get', ['purge', '-y', ...pkgsToPurge], pushLog);
        if (code === 0) {
          await runLoggedCommand('apt-get', ['autoremove', '-y'], pushLog);
        }
      } else {
        code = await runLoggedCommand('apt-get', ['remove', '-y', comp.pkg], pushLog);
      }
      if (code === 0) {
        setInstallerFlag(comp.optionKey, false);
        syncAnalogBridgeServices();
        await refreshLiveSystemdStatus();
        persistState();
      }
      return code;
    }

    let code = await runLoggedCommand('apt-get', ['update', '-qq'], pushLog);
    if (code !== 0) return code;

    if (comp.key === 'asl3' && action === 'install') {
      // Ensure AllStarLink APT repo is registered if asl3 is not yet in the APT cache
      const hasAslInCache = await runLoggedCommand('apt-cache', ['show', 'asl3'], () => {});
      if (hasAslInCache !== 0) {
        pushLog('AllStarLink 3 APT repository not detected; installing asl-apt-repos package...');
        const tmpDeb = '/tmp/asl-apt-repos.deb';
        let dlCode = await runLoggedCommand(
          'curl',
          ['-fsSL', 'https://repo.allstarlink.org/public/asl-apt-repos.deb13_all.deb', '-o', tmpDeb],
          pushLog
        );
        if (dlCode !== 0) {
          dlCode = await runLoggedCommand(
            'curl',
            ['-fsSL', 'https://repo.allstarlink.org/public/asl-apt-repos.deb12_all.deb', '-o', tmpDeb],
            pushLog
          );
        }
        if (dlCode === 0) {
          await runLoggedCommand('dpkg', ['-i', tmpDeb], pushLog);
          try {
            fs.unlinkSync(tmpDeb);
          } catch {
            // Non-fatal
          }
          await runLoggedCommand('apt-get', ['update', '--allow-releaseinfo-change', '-qq'], pushLog);
        }
      }

      // Use --force-confmiss so dpkg ALWAYS restores missing /etc/asterisk/*.conf files
      // (asterisk.conf, rpt.conf, extensions.conf, iax.conf, etc.) after a prior removal.
      code = await runLoggedCommand(
        'apt-get',
        [
          'install',
          '-y',
          '-o',
          'Dpkg::Options::=--force-confmiss',
          '-o',
          'Dpkg::Options::=--force-confold',
          'asl3',
        ],
        pushLog
      );
      if (code !== 0) return code;

      // If /etc/asterisk/modules.conf was truncated/overwritten (missing autoload), move it aside so
      // dpkg --force-confmiss restores the full factory ASL3 modules.conf.
      if (fs.existsSync('/etc/asterisk/modules.conf')) {
        try {
          const modContent = fs.readFileSync('/etc/asterisk/modules.conf', 'utf8');
          if (!/^\s*autoload\s*=/im.test(modContent)) {
            fs.renameSync('/etc/asterisk/modules.conf', '/etc/asterisk/modules.conf.broken.bak');
            pushLog('Backed up truncated /etc/asterisk/modules.conf so factory modules.conf can be restored.');
          }
        } catch {
          // Non-fatal
        }
      }

      // If any core /etc/asterisk master config files are still missing (e.g. asl3-asterisk-config
      // remained installed across a prior metapackage-only removal), force-reinstall the config packages.
      const coreAsteriskConfigs = [
        '/etc/asterisk/asterisk.conf',
        '/etc/asterisk/modules.conf',
        '/etc/asterisk/rpt.conf',
        '/etc/asterisk/extensions.conf',
        '/etc/asterisk/iax.conf',
      ];
      if (coreAsteriskConfigs.some((cfg) => !fs.existsSync(cfg))) {
        pushLog(
          'Missing core /etc/asterisk/*.conf files detected; reinstalling ASL3 Asterisk config packages with --force-confmiss...'
        );
        const reinstallTargets: string[] = [];
        for (const subPkg of ['asl3-asterisk-config', 'asl3-asterisk', 'asl3-asterisk-modules']) {
          const checkCode = await runLoggedCommand('apt-cache', ['show', subPkg], () => {});
          if (checkCode === 0) reinstallTargets.push(subPkg);
        }
        if (reinstallTargets.length > 0) {
          code = await runLoggedCommand(
            'apt-get',
            [
              'install',
              '-y',
              '--reinstall',
              '-o',
              'Dpkg::Options::=--force-confmiss',
              '-o',
              'Dpkg::Options::=--force-confold',
              ...reinstallTargets,
            ],
            pushLog
          );
          if (code !== 0) return code;
        }
      }
      await runLoggedCommand('chown', ['-R', 'asterisk:asterisk', '/etc/asterisk'], pushLog);
    } else if (comp.key === 'asl3-update-nodelist' && action === 'install') {
      // Ensure AllStarLink APT repo is registered if asl3-update-nodelist is not yet in the APT cache
      const hasPkgInCache = await runLoggedCommand('apt-cache', ['show', 'asl3-update-nodelist'], () => {});
      if (hasPkgInCache !== 0) {
        pushLog('AllStarLink 3 APT repository not detected; installing asl-apt-repos package...');
        const tmpDeb = '/tmp/asl-apt-repos.deb';
        let dlCode = await runLoggedCommand(
          'curl',
          ['-fsSL', 'https://repo.allstarlink.org/public/asl-apt-repos.deb13_all.deb', '-o', tmpDeb],
          pushLog
        );
        if (dlCode !== 0) {
          dlCode = await runLoggedCommand(
            'curl',
            ['-fsSL', 'https://repo.allstarlink.org/public/asl-apt-repos.deb12_all.deb', '-o', tmpDeb],
            pushLog
          );
        }
        if (dlCode === 0) {
          await runLoggedCommand('dpkg', ['-i', tmpDeb], pushLog);
          try {
            fs.unlinkSync(tmpDeb);
          } catch {
            // Non-fatal
          }
          await runLoggedCommand('apt-get', ['update', '--allow-releaseinfo-change', '-qq'], pushLog);
        }
      }
      code = await runLoggedCommand('apt-get', ['install', '-y', 'asl3-update-nodelist'], pushLog);
      if (code !== 0) return code;
    } else {
      // On a brand-new Raspberry Pi / Debian 13 host, auto-configure the DVSwitch APT repository if missing
      if (action === 'install') {
        const hasPkgInCache = await runLoggedCommand('apt-cache', ['show', comp.pkg], () => {});
        if (hasPkgInCache !== 0) {
          pushLog(`DVSwitch package "${comp.pkg}" not yet in APT cache — configuring DVSwitch Debian 13 repository...`);
          await runLoggedCommand(
            'apt-get',
            ['install', '-y', '--no-install-recommends', 'ca-certificates', 'curl', 'gnupg'],
            pushLog
          );
          const dpkgArchRes = await execFileAsync('dpkg', ['--print-architecture'], { timeout: 5000 }).catch(
            () => ({ stdout: 'amd64' })
          );
          const hostArch = String(dpkgArchRes.stdout || 'amd64').trim();
          if (comp.pkg === 'md380-emu' && hostArch !== 'armhf') {
            pushLog(`Enabling armhf + qemu-user-static compatibility for md380-emu on ${hostArch}...`);
            await runLoggedCommand('dpkg', ['--add-architecture', 'armhf'], pushLog);
            await runLoggedCommand('apt-get', ['update', '-qq'], pushLog);
            await runLoggedCommand(
              'apt-get',
              ['install', '-y', '--no-install-recommends', 'qemu-user-static', 'binfmt-support'],
              pushLog
            );
          }
          fs.mkdirSync('/usr/share/keyrings', { recursive: true, mode: 0o755 });
          const keyFile = '/usr/share/keyrings/dvswitch-keyring.gpg';
          const dlKey = await runLoggedCommand(
            'curl',
            ['-fsSL', 'http://dvswitch.org/DVSwitch_Repository/dvswitch-keyring.gpg', '-o', keyFile],
            pushLog
          );
          if (dlKey !== 0 || !fs.existsSync(keyFile) || fs.statSync(keyFile).size < 1000) {
            pushLog('[ERROR] Failed to download DVSwitch APT keyring from dvswitch.org.');
            return 1;
          }
          fs.chmodSync(keyFile, 0o644);
          const gpgCheck = await execFileAsync('gpg', ['--show-keys', keyFile], { timeout: 8000 }).catch(
            () => ({ stdout: '' })
          );
          if (!String(gpgCheck.stdout || '').includes('72147EC1E788D4C3')) {
            pushLog('[ERROR] DVSwitch GPG keyring fingerprint verification failed (expected 72147EC1E788D4C3).');
            return 1;
          }
          const archList = hostArch === 'armhf' ? 'armhf' : `${hostArch} armhf`;
          const sourcesContent = [
            'Types: deb',
            'URIs: http://dvswitch.org/DVSwitch_Repository',
            'Suites: bookworm',
            'Components: hamradio',
            `Architectures: ${archList}`,
            'Signed-By: /usr/share/keyrings/dvswitch-keyring.gpg',
            '',
          ].join('\n');
          fs.writeFileSync('/etc/apt/sources.list.d/dvswitch.sources', sourcesContent, { mode: 0o644 });
          pushLog(`Configured /etc/apt/sources.list.d/dvswitch.sources (${archList}).`);
          await runLoggedCommand('apt-get', ['update', '--allow-releaseinfo-change', '-qq'], pushLog);
        }
      }

      const aptArgs =
        action === 'upgrade'
          ? ['install', '--only-upgrade', '-y', comp.pkg]
          : ['install', '-y', '--no-install-recommends', comp.pkg];
      code = await runLoggedCommand('apt-get', aptArgs, pushLog);
      if (code !== 0 && action === 'install' && comp.key === 'analog-reflector') {
        pushLog(`Retrying apt-get install -y ${comp.pkg} with recommended dependencies...`);
        code = await runLoggedCommand('apt-get', ['install', '-y', comp.pkg], pushLog);
      }
      if (code !== 0) return code;
    }

    if (action === 'install') {
      setInstallerFlag(comp.optionKey, true);
    }

    // Apply single-service config & boot state without touching any other service
    if (comp.key === 'analog-reflector') {
      if (action === 'install') {
        state.analogReflector.enableAtBoot = true;
      }
      const arResult = await deployAnalogReflectorConfiguration(true);
      for (const w of arResult.warnings) {
        pushLog(`[WARN] ${w}`);
      }
      if (arResult.restartedServices.includes('analog_reflector.service')) {
        pushLog('Enabled and started analog_reflector.service.');
      }
    } else if (comp.key === 'allmon3') {
      await deployAllmon3Configuration(true);
    } else if (comp.key === 'asl3' && action === 'install') {
      await runLoggedCommand('systemctl', ['enable', 'asterisk.service'], pushLog);
      await deployAllStarConfigurations(true);
    } else if (action === 'install') {
      const multiInstanceKeys = new Set([
        'analog-bridge',
        'mmdvm-bridge',
        'md380-emu',
        'ysfgateway',
        'p25gateway',
      ]);
      if (multiInstanceKeys.has(comp.key) && state.bridges.some((b) => b.enabled)) {
        // Avoid legacy single-instance daemon hijacking UDP ports; provision & start configured @<slug> instances instead
        pushLog(`Disabling legacy single-instance ${comp.unit} and provisioning configured multi-instance units...`);
        await runLoggedCommand('systemctl', ['disable', '--now', comp.unit], pushLog).catch(() => 0);
        await deployAllConfigurations(true);
      } else {
        await runLoggedCommand('systemctl', ['enable', '--now', comp.unit], pushLog);
      }
    } else if (action === 'upgrade') {
      try {
        const { stdout } = await execFileAsync('systemctl', ['is-active', comp.unit]);
        if (stdout.trim() === 'active') {
          await runLoggedCommand('systemctl', ['restart', comp.unit], pushLog);
        }
      } catch {
        // Leave stopped service stopped during upgrade
      }
    }

    refreshHostEnv();
    syncAnalogBridgeServices();
    await refreshLiveSystemdStatus();
    refreshUsrpScopeTapIfActive();
    persistState();
    return 0;
  }

  app.get('/api/installer/packages', async (_req, res) => {
    const result = await inspectManagedPackages(false);
    res.json(result);
  });

  app.post('/api/installer/check-updates', async (_req, res) => {
    const result = await inspectManagedPackages(true);
    const outdatedCount = result.packages.filter((p) => p.updateAvailable).length;
    appendLog(
      'mmdvm_bridge.service',
      'INFO',
      `Checked package updates: ${outdatedCount} update(s) available across ${result.packages.filter((p) => p.installed).length} installed component(s)`
    );
    res.json(result);
  });

  app.post('/api/installer/component', (req, res) => {
    if (installerJob.status === 'running') {
      res.status(409).json({ error: 'Another package or installer task is already running', job: installerJob });
      return;
    }

    const key = typeof req.body?.key === 'string' ? req.body.key.trim() : '';
    const action = req.body?.action;
    const comp = MANAGED_COMPONENT_MAP.get(key);
    if (!comp) {
      res.status(400).json({ error: 'Unknown or unsupported component key' });
      return;
    }
    if (action !== 'install' && action !== 'remove' && action !== 'upgrade') {
      res.status(400).json({ error: 'Action must be install, remove, or upgrade' });
      return;
    }

    const executionMode: InstallerRunState['executionMode'] = isLiveRoot()
      ? 'live-debian'
      : 'workbench-dry-run';
    const actionLabel = action === 'install' ? 'Installing' : action === 'remove' ? 'Removing' : 'Updating';

    installerJob = {
      status: 'running',
      executionMode,
      startedAt: new Date().toISOString(),
      finishedAt: null,
      exitCode: null,
      currentStep: `${actionLabel} ${comp.label} only...`,
      logs: [`[${new Date().toISOString()}] ${actionLabel} ${comp.label} (${comp.pkg}) — single-service update`],
    };

    const pushLog = (line: string) => {
      const clean = line.replace(/\r/g, '').trimEnd();
      if (!clean) return;
      installerJob.logs.push(clean);
      if (installerJob.logs.length > 400) installerJob.logs.shift();
    };

    void executeSingleComponentAction(comp, action, pushLog)
      .catch((err) => {
        pushLog(`[ERROR] ${(err as Error).message}`);
        return 1;
      })
      .then((code) => {
        installerJob.exitCode = code;
        installerJob.finishedAt = new Date().toISOString();
        installerJob.status = code === 0 ? 'completed' : 'failed';
        installerJob.currentStep =
          code === 0
            ? `${comp.label} ${action} completed`
            : `${comp.label} ${action} failed (exit ${code})`;
        appendLog(
          comp.unit,
          code === 0 ? 'INFO' : 'ERROR',
          `Single-service ${action} for ${comp.label} (${comp.pkg}) exited with code ${code}`
        );
      });

    res.status(202).json(installerJob);
  });

  // Strict allowlist of one-click bundled installer suites
  const INSTALLER_BUNDLES: Record<
    string,
    { label: string; keys: string[]; unit: string }
  > = {
    'dvswitch-suite': {
      label: 'DVSwitch Suite',
      keys: [
        'md380-emu',
        'mmdvm-bridge',
        'analog-bridge',
        'ysfgateway',
        'p25gateway',
        'nxdngateway',
        'analog-reflector',
      ],
      unit: 'mmdvm_bridge.service',
    },
    'asl3-suite': {
      label: 'AllStarLink 3 Suite',
      keys: ['asl3', 'asl3-update-nodelist'],
      unit: 'asterisk.service',
    },
  };

  app.post('/api/installer/bundle', (req, res) => {
    if (!requireAdminSession(req, res)) return;
    if (installerJob.status === 'running') {
      res.status(409).json({ error: 'Another package or installer task is already running', job: installerJob });
      return;
    }

    const bundleKey = typeof req.body?.bundle === 'string' ? req.body.bundle.trim() : '';
    const action = req.body?.action;
    const bundle = INSTALLER_BUNDLES[bundleKey];
    if (!bundle) {
      res.status(400).json({ error: 'Unknown or unsupported installer suite' });
      return;
    }
    if (action !== 'install' && action !== 'remove' && action !== 'upgrade') {
      res.status(400).json({ error: 'Action must be install, remove, or upgrade' });
      return;
    }

    // Apply ASL3 preferences (node_lookup_method & IAX2 port) before installing ASL3 Suite
    if (bundleKey === 'asl3-suite') {
      if (req.body?.aslNodeLookupMethod !== undefined) {
        const nextMethod = sanitizeAslNodeLookupMethod(req.body.aslNodeLookupMethod, 'both');
        state.installer.aslNodeLookupMethod = nextMethod;
        state.allstar.nodeLookupMethod = nextMethod;
      }
      if (req.body?.aslIaxPort !== undefined) {
        const rawIax = Number(req.body.aslIaxPort);
        if (Number.isInteger(rawIax) && rawIax >= 1 && rawIax <= 65535) {
          state.installer.aslIaxPort = rawIax;
          state.allstar.iaxPort = rawIax;
        }
      }
      if (action === 'install') {
        state.installer.installLocalAllStarLink = true;
        state.installer.installAsl3UpdateNodelist = true;
      }
      persistState();
    } else if (bundleKey === 'dvswitch-suite' && action === 'install') {
      state.installer.installMmdvmBridge = true;
      state.installer.installAnalogBridge = true;
      state.installer.installMd380Emu = true;
      state.installer.installYsfGateway = true;
      state.installer.installP25Gateway = true;
      state.installer.installNxdnGateway = true;
      state.installer.installAnalogReflector = true;
      state.analogReflector.enableAtBoot = true;
      persistState();
    }

    const executionMode: InstallerRunState['executionMode'] = isLiveRoot()
      ? 'live-debian'
      : 'workbench-dry-run';
    const actionLabel = action === 'install' ? 'Installing' : action === 'remove' ? 'Removing' : 'Updating';
    const orderedKeys = action === 'remove' ? [...bundle.keys].reverse() : [...bundle.keys];

    installerJob = {
      status: 'running',
      executionMode,
      startedAt: new Date().toISOString(),
      finishedAt: null,
      exitCode: null,
      currentStep: `${actionLabel} ${bundle.label} (${orderedKeys.length} packages)...`,
      logs: [
        `[${new Date().toISOString()}] ${actionLabel} ${bundle.label}: ${orderedKeys.join(', ')}`,
        ...(bundleKey === 'asl3-suite' && action === 'install'
          ? [
              `[config] ASL3 node_lookup_method = ${state.allstar.nodeLookupMethod} · IAX2 UDP port = ${state.allstar.iaxPort}`,
            ]
          : []),
      ],
    };

    const pushLog = (line: string) => {
      const clean = line.replace(/\r/g, '').trimEnd();
      if (!clean) return;
      installerJob.logs.push(clean);
      if (installerJob.logs.length > 400) installerJob.logs.shift();
    };

    void (async () => {
      let exitCode = 0;
      for (let i = 0; i < orderedKeys.length; i += 1) {
        const compKey = orderedKeys[i];
        const comp = MANAGED_COMPONENT_MAP.get(compKey);
        if (!comp) continue;
        installerJob.currentStep = `[${i + 1}/${orderedKeys.length}] ${actionLabel} ${comp.label}...`;
        pushLog(`--- [${i + 1}/${orderedKeys.length}] ${actionLabel} ${comp.label} (${comp.pkg}) ---`);
        const code = await executeSingleComponentAction(comp, action, pushLog);
        if (code !== 0) {
          exitCode = code;
          pushLog(`[ERROR] ${comp.label} ${action} exited with code ${code}`);
          break;
        }
      }

      // Ensure ASL3 rpt.conf node_lookup_method and iax.conf bindport are deployed after suite install
      if (exitCode === 0 && bundleKey === 'asl3-suite' && action === 'install' && isLiveRoot()) {
        try {
          if (fs.existsSync('/etc/asterisk/rpt.conf')) {
            const currentRpt = fs.readFileSync('/etc/asterisk/rpt.conf', 'utf8');
            const lookupMethod = state.allstar.nodeLookupMethod ?? 'both';
            const patchedRpt = uncommentRptConfPermanentFunctions(
              patchRptConfNodeLookupMethod(currentRpt, lookupMethod)
            );
            if (patchedRpt !== currentRpt) {
              fs.writeFileSync('/etc/asterisk/rpt.conf', patchedRpt, 'utf8');
              pushLog(`Applied [general] node_lookup_method = ${lookupMethod} and uncommented 811/812/813/815 ilink functions in /etc/asterisk/rpt.conf`);
            }
          }
          await deployAllStarConfigurations(true);
          pushLog(`Applied AllStarLink 3 configuration (IAX2 UDP ${state.allstar.iaxPort}).`);
        } catch (err) {
          pushLog(`[WARN] Post-install ASL3 config warning: ${(err as Error).message}`);
        }
      }

      return exitCode;
    })()
      .catch((err) => {
        pushLog(`[ERROR] ${(err as Error).message}`);
        return 1;
      })
      .then((code) => {
        if (code === 0 && action === 'install') {
          if (bundleKey === 'asl3-suite' && !state.modules.asl3) {
            state.modules.asl3 = true;
            persistState('installer-asl3-enabled');
          } else if (bundleKey === 'dvswitch-suite') {
            state.modules.dvswitchAnalogBridges = true;
            state.modules.dvswitchReflectors = true;
            persistState('installer-dvswitch-enabled');
          }
        }
        installerJob.exitCode = code;
        installerJob.finishedAt = new Date().toISOString();
        installerJob.status = code === 0 ? 'completed' : 'failed';
        installerJob.currentStep =
          code === 0
            ? `${bundle.label} ${action} completed`
            : `${bundle.label} ${action} failed (exit ${code})`;
        appendLog(
          bundle.unit,
          code === 0 ? 'INFO' : 'ERROR',
          `One-click ${action} for ${bundle.label} exited with code ${code}`
        );
      });

    res.status(202).json(installerJob);
  });

  const INSTALLER_FEATURE_MODULES: Record<
    string,
    {
      label: string;
      moduleKeys: Array<keyof EnabledModulesConfig>;
      aptPackages?: string[];
    }
  > = {
    'weather-alerts': {
      label: 'Weather Alerts',
      moduleKeys: ['weatherAlerts'],
      aptPackages: ['sox', 'ffmpeg'],
    },
    announcements: {
      label: 'Announcements',
      moduleKeys: ['ttsAnnouncements'],
      aptPackages: ['sox', 'ffmpeg'],
    },
    sync: {
      label: 'Sync',
      moduleKeys: ['masterRemoteSync'],
    },
    'backups-remote': {
      label: 'Backups & Remote Control',
      moduleKeys: ['backupRestore', 'remoteControl'],
    },
    pbx: {
      label: 'Internal PBX (Local SIP Extensions — No PSTN)',
      moduleKeys: ['pbx'],
    },
  };

  app.post('/api/installer/feature-module', async (req, res) => {
    if (!requireAdminSession(req, res)) return;
    const moduleId = typeof req.body?.moduleId === 'string' ? req.body.moduleId.trim() : '';
    const action = req.body?.action;
    const spec = INSTALLER_FEATURE_MODULES[moduleId];
    if (!spec) {
      res.status(400).json({ error: 'Unknown feature module identifier' });
      return;
    }
    if (action !== 'install' && action !== 'remove') {
      res.status(400).json({ error: 'Action must be install or remove' });
      return;
    }

    const enable = action === 'install';
    const notes: string[] = [];

    if (enable && spec.aptPackages && spec.aptPackages.length > 0 && isLiveRoot()) {
      const missingPkgs: string[] = [];
      for (const pkg of spec.aptPackages) {
        try {
          await execFileAsync('dpkg', ['-s', pkg]);
        } catch {
          missingPkgs.push(pkg);
        }
      }
      if (missingPkgs.length > 0) {
        try {
          await execFileAsync('apt-get', ['update', '-qq'], {
            env: { ...process.env, DEBIAN_FRONTEND: 'noninteractive' },
          });
          await execFileAsync(
            'apt-get',
            ['install', '-y', '--no-install-recommends', ...missingPkgs],
            { env: { ...process.env, DEBIAN_FRONTEND: 'noninteractive' } }
          );
          notes.push(`Installed prerequisite packages: ${missingPkgs.join(', ')}`);
        } catch (err) {
          notes.push(
            `Audio utility prerequisite warning (${missingPkgs.join(', ')}): ${(err as Error).message}`
          );
        }
      }
    }

    const patch: Partial<EnabledModulesConfig> = {};
    for (const key of spec.moduleKeys) {
      patch[key] = enable;
    }
    state.modules = sanitizeModulesConfig(patch, state.modules);
    publicDashboardCache = null;
    persistState(`installer-module-${moduleId}-${action}`);
    remoteControlHandle?.reconcileTunnelClient();
    appendLog(
      'dvswitch-webgui.service',
      'INFO',
      `Systems Installer ${enable ? 'installed & enabled' : 'disabled'} module: ${spec.label}`
    );

    res.json({
      ok: true,
      moduleId,
      action,
      label: spec.label,
      modules: state.modules,
      notes,
    });
  });

  app.post('/api/installer/upgrade-all', async (_req, res) => {
    if (installerJob.status === 'running') {
      res.status(409).json({ error: 'Another package or installer task is already running', job: installerJob });
      return;
    }

    const status = await inspectManagedPackages(true);
    const outdated = status.packages.filter((p) => p.installed && p.updateAvailable);
    const executionMode: InstallerRunState['executionMode'] = isLiveRoot()
      ? 'live-debian'
      : 'workbench-dry-run';

    if (outdated.length === 0) {
      installerJob = {
        status: 'completed',
        executionMode,
        startedAt: new Date().toISOString(),
        finishedAt: new Date().toISOString(),
        exitCode: 0,
        currentStep: 'All installed packages are already up to date',
        logs: [`[${new Date().toISOString()}] Checked ${status.packages.filter((p) => p.installed).length} installed component(s): no updates available.`],
      };
      res.json(installerJob);
      return;
    }

    installerJob = {
      status: 'running',
      executionMode,
      startedAt: new Date().toISOString(),
      finishedAt: null,
      exitCode: null,
      currentStep: `Updating ${outdated.length} outdated package(s)...`,
      logs: [`[${new Date().toISOString()}] Upgrading ${outdated.map((p) => p.label).join(', ')}`],
    };

    const pushLog = (line: string) => {
      const clean = line.replace(/\r/g, '').trimEnd();
      if (!clean) return;
      installerJob.logs.push(clean);
      if (installerJob.logs.length > 400) installerJob.logs.shift();
    };

    void (async () => {
      let lastCode = 0;
      for (const item of outdated) {
        const comp = MANAGED_COMPONENT_MAP.get(item.key);
        if (!comp) continue;
        installerJob.currentStep = `Updating ${comp.label}...`;
        const code = await executeSingleComponentAction(comp, 'upgrade', pushLog);
        if (code !== 0) lastCode = code;
      }
      installerJob.exitCode = lastCode;
      installerJob.finishedAt = new Date().toISOString();
      installerJob.status = lastCode === 0 ? 'completed' : 'failed';
      installerJob.currentStep =
        lastCode === 0 ? 'All available package updates applied' : `Completed with errors (exit ${lastCode})`;
    })();

    res.status(202).json(installerJob);
  });

  // Run DVSwitch Debian 13 installation directly from the WebUI
  app.get('/api/installer/run/status', (_req, res) => {
    res.json(installerJob);
  });

  app.post('/api/installer/run', (req, res) => {
    if (installerJob.status === 'running') {
      res.status(409).json({ error: 'Installation is already running', job: installerJob });
      return;
    }

    const canRunLive =
      process.env.DVSWITCH_LIVE_MODE === 'true' &&
      typeof process.getuid === 'function' &&
      process.getuid() === 0;

    const script = generateDebian13InstallerScript(
      state.station,
      state.bridges,
      state.installer,
      Boolean(state.analogReflector.enableAtBoot),
      state.analogReflector
    );
    const executionMode: InstallerRunState['executionMode'] = canRunLive
      ? 'live-debian'
      : 'workbench-dry-run';

    installerJob = {
      status: 'running',
      executionMode,
      startedAt: new Date().toISOString(),
      finishedAt: null,
      exitCode: null,
      currentStep: 'Initializing installer...',
      logs: [
        `[${new Date().toISOString()}] Starting DVSwitch Debian 13 installer (${executionMode})`,
      ],
    };

    const pushInstallLog = (line: string) => {
      const clean = line.replace(/\r/g, '').trimEnd();
      if (!clean) return;
      installerJob.logs.push(clean);
      if (installerJob.logs.length > 400) {
        installerJob.logs.shift();
      }
      const stepMatch = clean.match(/==>\s*(Step\s+\d+\/\d+:.+)/);
      if (stepMatch) {
        installerJob.currentStep = stepMatch[1];
      }
    };

    if (canRunLive) {
      const tmpScript = '/tmp/install-dvswitch-debian13.sh';
      try {
        fs.writeFileSync(tmpScript, script, { mode: 0o755 });
      } catch (err) {
        installerJob.status = 'failed';
        installerJob.exitCode = 1;
        installerJob.finishedAt = new Date().toISOString();
        pushInstallLog(`[ERROR] Unable to write ${tmpScript}: ${(err as Error).message}`);
        res.status(500).json(installerJob);
        return;
      }

      appendLog('mmdvm_bridge.service', 'INFO', 'Started live Debian 13 DVSwitch installation from WebUI');
      const child = spawn('bash', [tmpScript], { env: { ...process.env, DEBIAN_FRONTEND: 'noninteractive' } });

      child.stdout.on('data', (chunk: Buffer) => {
        for (const line of chunk.toString('utf8').split('\n')) {
          pushInstallLog(line);
        }
      });
      child.stderr.on('data', (chunk: Buffer) => {
        for (const line of chunk.toString('utf8').split('\n')) {
          pushInstallLog(`[stderr] ${line}`);
        }
      });
      child.on('close', (code) => {
        installerJob.exitCode = code ?? 1;
        installerJob.finishedAt = new Date().toISOString();
        installerJob.status = code === 0 ? 'completed' : 'failed';
        installerJob.currentStep =
          code === 0 ? 'Installation complete' : `Failed with exit code ${code ?? 1}`;
        refreshHostEnv();
        if (code === 0) {
          hostEnv.dvswitchInstalled = true;
          hostEnv.mode = 'live-debian';
          hostEnv.configWritable = true;
          state.installer.initialInstallCompleted = true;
          syncQx18bAslNode();
          syncAnalogBridgeServices();
          void refreshLiveSystemdStatus();
          persistState();
          appendLog('mmdvm_bridge.service', 'INFO', 'Debian 13 DVSwitch installation completed successfully');
        } else {
          syncAnalogBridgeServices();
          void refreshLiveSystemdStatus();
          appendLog('mmdvm_bridge.service', 'ERROR', `Debian 13 DVSwitch installer exited with code ${code ?? 1}`);
        }
      });

      res.status(202).json(installerJob);
      return;
    }

    // Workbench / Preview dry-run execution: writes real generated script + all multi-instance INI configs locally
    const enabledBridges = state.bridges.filter((b) => b.enabled);
    const installAsl3 = Boolean(state.installer.installLocalAllStarLink);
    const installAsl3UpdateNodelist = Boolean(installAsl3 && state.installer.installAsl3UpdateNodelist);
    const aslLookupMethod = sanitizeAslNodeLookupMethod(state.installer.aslNodeLookupMethod, 'dns');
    const installAllmon = false;
    const aslIaxPort = state.installer.aslIaxPort || 4569;

    const dryRunSteps: { step: string; lines: string[] }[] = [
      {
        step: 'Step 1/7: Checking Debian 13 prerequisites',
        lines: [
          `==> Detecting host environment (${hostEnv.osRelease} / ${state.installer.architecture})`,
          '    Note: Running in Workbench Dry-Run mode (set DVSWITCH_LIVE_MODE=true as root on Debian 13 to execute apt-get & systemctl live).',
          '==> Step 1/7: Verified prerequisite packages: ca-certificates curl gnupg lsb-release jq iproute2 ufw',
        ],
      },
      {
        step: 'Step 2/7: Verifying multiarch / md380-emu layer',
        lines: [
          `==> Step 2/7: ${state.installer.enableQemuArmhfCompat ? `Configured armhf + qemu-user-static compatibility for ${state.installer.architecture}` : 'Native architecture check passed'}`,
        ],
      },
      {
        step: `Step 3/7: Preparing DEB822 DVSwitch${installAsl3 ? ' & AllStarLink 3' : ''} repositories`,
        lines: [
          '==> Step 3/7: Prepared /usr/share/keyrings/dvswitch-keyring.gpg and /etc/apt/sources.list.d/dvswitch.sources',
          ...(installAsl3
            ? ['    Queued official AllStarLink 3 repo package (asl-apt-repos.deb13_all.deb)']
            : []),
        ],
      },
      {
        step: `Step 4/7: Staging DVSwitch${installAsl3 ? ' & AllStarLink 3' : ''} packages`,
        lines: [
          `==> Step 4/7: Packages queued: mmdvm-bridge, analog-bridge${state.installer.installMd380Emu ? ', md380-emu' : ''}${state.installer.installYsfGateway ? ', ysfgateway' : ''}${state.installer.installP25Gateway ? ', p25gateway' : ''}${state.installer.installNxdnGateway ? ', nxdngateway' : ''}${state.installer.installDvReflectors || state.installer.installP25Reflector || state.installer.installYsfReflector || state.installer.installNxdnReflector ? ', DVReflectors (YSFReflector + P25Reflector + NXDNReflector via nostar/DVReflectors)' : ''}${state.installer.installQx18b ? ', qx18b-usrp (python3-pyaudio + alsa-utils)' : ''}${installAsl3 ? `, asl3${installAsl3UpdateNodelist ? ', asl3-update-nodelist' : ''}${installAllmon ? ', allmon3' : ''}` : ''}`,
        ],
      },
      {
        step: `Step 5/7: Writing Analog_Bridge, MMDVM_Bridge${installAsl3 ? ', & Local ASL3' : ''} configs`,
        lines: [
          '==> Step 5/7: Writing configuration bundle to ./deployed-configs/',
          ...enabledBridges.map(
            (b) =>
              `    Wrote ${getMmdvmBridgeFileName(b)}, ${getDvswitchInstanceFileName(b)}, and ${getAnalogBridgeFileName(b)} -> ${isLocalAslBridge(b) ? 'Local ASL3' : `Remote ${b.usrpHost}`} Node ${b.aslNodeNumber ?? '1999'} (${b.usrpTxPort}/${b.usrpRxPort})`
          ),
          `    Wrote MMDVM_Bridge.ini, DVSwitch.ini, mmdvm_bridge@.service, analog_bridge@.service${installAsl3 ? `, dvswitch-usrp.conf, and /etc/asterisk/rpt.conf [general] node_lookup_method = ${aslLookupMethod}` : ''}`,
        ],
      },
      {
        step: 'Step 6/7: Preparing WebGUI systemd unit & UFW rules',
        lines: [
          `==> Step 6/7: Configured dvswitch-webgui.service on TCP port ${state.installer.webGuiPort}${installAsl3 ? `, ASL3 IAX2 UDP ${aslIaxPort}` : ''}, and UFW UDP bridge rules`,
        ],
      },
      {
        step: 'Step 7/7: Enabling multi-instance systemd units',
        lines: [
          '==> Step 7/7: Enabled units:',
          ...(installAsl3 ? ['    asterisk.service : active'] : []),
          ...(installAllmon ? ['    allmon3.service : active'] : []),
          ...enabledBridges.map((b) => `    ${getMmdvmBridgeUnitName(b)} : active`),
          ...enabledBridges.map((b) => `    ${getAnalogBridgeUnitName(b)} : active`),
          '==============================================================================',
          ' Dry-Run Complete — All configs & install-dvswitch-debian13.sh staged in ./deployed-configs/',
          '==============================================================================',
        ],
      },
    ];

    void deployAllConfigurations(false).then(() => {
      try {
        fs.mkdirSync(DEPLOYED_CONFIG_DIR, { recursive: true });
        fs.writeFileSync(path.join(DEPLOYED_CONFIG_DIR, 'install-dvswitch-debian13.sh'), script, { mode: 0o755 });
      } catch {
        // Non-fatal
      }
    });

    dryRunSteps.forEach((entry, idx) => {
      setTimeout(() => {
        installerJob.currentStep = entry.step;
        for (const line of entry.lines) {
          pushInstallLog(line);
        }
        if (idx === dryRunSteps.length - 1) {
          installerJob.status = 'completed';
          installerJob.exitCode = 0;
          installerJob.finishedAt = new Date().toISOString();
          installerJob.currentStep = 'Installation staging complete';
          state.installer.initialInstallCompleted = true;
          persistState();
          appendLog('mmdvm_bridge.service', 'INFO', `WebUI installer finished (${enabledBridges.length} Analog_Bridge instances staged)`);
        }
      }, (idx + 1) * 420);
    });

    res.status(202).json(installerJob);
  });

  // Save & Deploy all INI configs and reload services WITHOUT reinstalling DVSwitch
  app.post('/api/config/deploy', async (req, res) => {
    const restartServices = req.body?.restartServices !== false;
    const result = await deployAllConfigurations(restartServices);
    res.json(result);
  });

  app.get('/api/config/:file', (req, res) => {
    const primary = state.bridges.find((b) => b.enabled) ?? state.bridges[0];
    const requestedBridgeId = typeof req.query.bridgeId === 'string' ? req.query.bridgeId : undefined;
    const targetBridge =
      (requestedBridgeId ? state.bridges.find((b) => b.id === requestedBridgeId) : primary) ?? primary;

    switch (req.params.file) {
      case 'Analog_Bridge.ini': {
        if (!targetBridge) {
          res.status(404).send('; No bridge configured\n');
          return;
        }
        const fileName = getAnalogBridgeFileName(targetBridge);
        res.setHeader('Content-Type', 'text/plain; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
        res.send(generateAnalogBridgeIni(state.station, targetBridge));
        return;
      }
      case 'analog_bridge@.service': {
        res.setHeader('Content-Type', 'text/plain; charset=utf-8');
        res.setHeader('Content-Disposition', 'attachment; filename="analog_bridge@.service"');
        res.send(generateAnalogBridgeTemplateUnit());
        return;
      }
      case 'md380-emu@.service': {
        const md380Cmd = resolveMd380EmuCommand();
        res.setHeader('Content-Type', 'text/plain; charset=utf-8');
        res.setHeader('Content-Disposition', 'attachment; filename="md380-emu@.service"');
        res.send(generateMd380EmuTemplateUnit(md380Cmd.binaryPath, md380Cmd.qemuWrapper));
        return;
      }
      case 'md380-emu-instance.env': {
        if (!targetBridge || !bridgeUsesMd380Emu(targetBridge)) {
          res.status(404).send('# No md380-emu service is configured for this bridge\n');
          return;
        }
        const envFile = getMd380EmuEnvFileName(targetBridge);
        res.setHeader('Content-Type', 'text/plain; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="${envFile}"`);
        res.send(generateMd380EmuEnvFile(targetBridge));
        return;
      }
      case 'mmdvm_bridge@.service': {
        res.setHeader('Content-Type', 'text/plain; charset=utf-8');
        res.setHeader('Content-Disposition', 'attachment; filename="mmdvm_bridge@.service"');
        res.send(generateMmdvmBridgeTemplateUnit());
        return;
      }
      case 'stfu@.service': {
        res.setHeader('Content-Type', 'text/plain; charset=utf-8');
        res.setHeader('Content-Disposition', 'attachment; filename="stfu@.service"');
        res.send(generateStfuTemplateUnit(resolveStfuBinaryPath() ?? '/opt/STFU/STFU'));
        return;
      }
      case 'ysfgateway@.service': {
        res.setHeader('Content-Type', 'text/plain; charset=utf-8');
        res.setHeader('Content-Disposition', 'attachment; filename="ysfgateway@.service"');
        res.send(generateYsfGatewayTemplateUnit());
        return;
      }
      case 'ysfgateway-instance.ini': {
        if (!targetBridge) {
          res.status(404).send('; No bridge configured\n');
          return;
        }
        const fileName = getYsfGatewayFileName(targetBridge);
        res.setHeader('Content-Type', 'text/plain; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
        res.send(generateYsfGatewayInstanceIni(state.station, targetBridge, state.bridges));
        return;
      }
      case 'p25gateway@.service': {
        res.setHeader('Content-Type', 'text/plain; charset=utf-8');
        res.setHeader('Content-Disposition', 'attachment; filename="p25gateway@.service"');
        res.send(generateP25GatewayTemplateUnit(resolveP25GatewayBinaryPath()));
        return;
      }
      case 'p25gateway-instance.ini': {
        if (!targetBridge) {
          res.status(404).send('; No bridge configured\n');
          return;
        }
        const fileName = getP25GatewayFileName(targetBridge);
        res.setHeader('Content-Type', 'text/plain; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
        res.send(generateP25GatewayInstanceIni(state.station, targetBridge, state.bridges));
        return;
      }
      case 'nxdngateway@.service': {
        res.setHeader('Content-Type', 'text/plain; charset=utf-8');
        res.setHeader('Content-Disposition', 'attachment; filename="nxdngateway@.service"');
        res.send(generateNxdnGatewayTemplateUnit(resolveNxdnGatewayBinaryPath()));
        return;
      }
      case 'nxdngateway-instance.ini': {
        if (!targetBridge) {
          res.status(404).send('; No bridge configured\n');
          return;
        }
        const fileName = getNxdnGatewayFileName(targetBridge);
        res.setHeader('Content-Type', 'text/plain; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
        res.send(generateNxdnGatewayInstanceIni(state.station, targetBridge, state.bridges));
        return;
      }
      case 'mmdvm_bridge-instance.ini': {
        if (!targetBridge) {
          res.status(404).send('; No bridge configured\n');
          return;
        }
        const fileName = getMmdvmBridgeFileName(targetBridge);
        res.setHeader('Content-Type', 'text/plain; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
        res.send(generateMmdvmBridgeInstanceIni(state.station, targetBridge, state.bridges));
        return;
      }
      case 'dvswitch-instance.ini': {
        if (!targetBridge) {
          res.status(404).send('; No bridge configured\n');
          return;
        }
        const fileName = getDvswitchInstanceFileName(targetBridge);
        res.setHeader('Content-Type', 'text/plain; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
        res.send(generateDvswitchInstanceIni(state.station, targetBridge));
        return;
      }
      case 'MMDVM_Bridge.ini': {
        res.setHeader('Content-Type', 'text/plain; charset=utf-8');
        res.setHeader('Content-Disposition', 'attachment; filename="MMDVM_Bridge.ini"');
        res.send(generateMmdvmBridgeIni(state.station, state.bridges, state.webPyuc));
        return;
      }
      case 'DVSwitch.ini': {
        res.setHeader('Content-Type', 'text/plain; charset=utf-8');
        res.setHeader('Content-Disposition', 'attachment; filename="DVSwitch.ini"');
        res.send(generateDvswitchIni(state.bridges));
        return;
      }
      case 'YSFGateway.ini': {
        res.setHeader('Content-Type', 'text/plain; charset=utf-8');
        res.setHeader('Content-Disposition', 'attachment; filename="YSFGateway.ini"');
        res.send(generateYsfGatewayIni(state.station, state.bridges));
        return;
      }
      case 'P25Gateway.ini': {
        res.setHeader('Content-Type', 'text/plain; charset=utf-8');
        res.setHeader('Content-Disposition', 'attachment; filename="P25Gateway.ini"');
        res.send(generateP25GatewayIni(state.station, state.bridges));
        return;
      }
      case 'NXDNGateway.ini': {
        res.setHeader('Content-Type', 'text/plain; charset=utf-8');
        res.setHeader('Content-Disposition', 'attachment; filename="NXDNGateway.ini"');
        res.send(generateNxdnGatewayIni(state.station, state.bridges));
        return;
      }
      case 'dvswitch-webgui.service': {
        res.setHeader('Content-Type', 'text/plain; charset=utf-8');
        res.setHeader('Content-Disposition', 'attachment; filename="dvswitch-webgui.service"');
        res.send(generateWebGuiServiceUnit(state.installer));
        return;
      }
      case 'Analog_Reflector.json': {
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Content-Disposition', 'attachment; filename="Analog_Reflector.json"');
        res.send(generateAnalogReflectorJson(state.analogReflector, state.station));
        return;
      }
      case 'rpt.conf': {
        if (!targetBridge) {
          res.status(404).send('; No bridge configured\n');
          return;
        }
        res.setHeader('Content-Type', 'text/plain; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="rpt-${getBridgeInstanceSlug(targetBridge)}.conf"`);
        res.send(generateRemoteAslRptConfSnippet(state.station, targetBridge));
        return;
      }
      case 'rpt-all.conf': {
        res.setHeader('Content-Type', 'text/plain; charset=utf-8');
        res.setHeader('Content-Disposition', 'attachment; filename="rpt-all-nodes.conf"');
        res.send(generateAllRemoteAslRptConf(state.station, state.bridges));
        return;
      }
      case 'dvswitch-usrp.conf': {
        res.setHeader('Content-Type', 'text/plain; charset=utf-8');
        res.setHeader('Content-Disposition', 'attachment; filename="dvswitch-usrp.conf"');
        const managedAslNums = getAllStarNodes(state.allstar).map((n) => n.nodeNumber);
        res.send(generateLocalAslRptConf(state.station, state.bridges, managedAslNums));
        return;
      }
      case 'nodes.conf': {
        res.setHeader('Content-Type', 'text/plain; charset=utf-8');
        res.setHeader('Content-Disposition', 'attachment; filename="nodes.conf"');
        res.send(generateAslRemoteNodesConf(state.allstar));
        return;
      }
      case 'dvswitch-asl-node.conf': {
        const reqNodeNum = typeof req.query.nodeNumber === 'string' ? req.query.nodeNumber.replace(/\D/g, '') : '';
        const allNodes = getAllStarNodes(state.allstar);
        const matchedIndex = reqNodeNum
          ? allNodes.findIndex((n) => n.nodeNumber.trim() === reqNodeNum)
          : -1;
        if (matchedIndex >= 0) {
          const matchedNode = allNodes[matchedIndex];
          const fileName = getAslNodeFileName(matchedNode.nodeNumber);
          res.setHeader('Content-Type', 'text/plain; charset=utf-8');
          res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
          res.send(generateSingleAslNodeRptConf(state.station, state.allstar, matchedNode, state.bridges, matchedIndex));
          return;
        }
        const primaryFile = getAslNodeFileName(allNodes[0]?.nodeNumber || '1999');
        res.setHeader('Content-Type', 'text/plain; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="${primaryFile}"`);
        res.send(generateAslNodeRptConf(state.station, state.allstar, state.bridges));
        return;
      }
      case 'rpt_http_registrations.conf': {
        res.setHeader('Content-Type', 'text/plain; charset=utf-8');
        res.setHeader('Content-Disposition', 'attachment; filename="rpt_http_registrations.conf"');
        res.send(generateAslHttpRegistrationsConf(state.allstar));
        return;
      }
      case 'echolink.conf': {
        res.setHeader('Content-Type', 'text/plain; charset=utf-8');
        res.setHeader('Content-Disposition', 'attachment; filename="echolink.conf"');
        res.send(generateEchoLinkConf(state.station, state.allstar));
        return;
      }
      case 'modules-echolink.conf': {
        res.setHeader('Content-Type', 'text/plain; charset=utf-8');
        res.setHeader('Content-Disposition', 'attachment; filename="modules-echolink.conf"');
        res.send(generateEchoLinkModulesSnippet(state.allstar));
        return;
      }
      case 'pyUC.ini': {
        res.setHeader('Content-Type', 'text/plain; charset=utf-8');
        res.setHeader('Content-Disposition', 'attachment; filename="pyUC.ini"');
        res.send(generateQx18bPyUcIni(state.station, state.qx18b));
        return;
      }
      case 'qx18b_usrp.py': {
        res.setHeader('Content-Type', 'text/plain; charset=utf-8');
        res.setHeader('Content-Disposition', 'attachment; filename="qx18b_usrp.py"');
        res.send(generateQx18bPythonScript(state.station, state.qx18b));
        return;
      }
      case 'qx18b-usrp.service': {
        res.setHeader('Content-Type', 'text/plain; charset=utf-8');
        res.setHeader('Content-Disposition', 'attachment; filename="qx18b-usrp.service"');
        res.send(generateQx18bSystemdUnit());
        return;
      }
      default:
        res.status(404).json({ error: 'Unknown config file' });
    }
  });

  const VALID_HOST_MODES = new Set<HostDirectoryMode>(['DMR', 'YSF', 'P25', 'NXDN']);
  const VALID_PRIVATE_HOST_MODES = new Set<PrivateHostMode>(['YSF', 'P25', 'NXDN']);

  app.get('/api/hosts/sync-status', (_req, res) => {
    res.json(getHostSyncStatus());
  });

  app.post('/api/hosts/sync-all', async (req, res) => {
    if (!requireAdminSession(req, res)) return;
    const syncStatus = await syncAllPublicHostFiles('manual');
    const results = syncStatus.results;
    const liveCount = results.filter((r) => r.writtenToHost).length;
    const totalPrivate = results.reduce((sum, r) => sum + (r.privateCount || 0), 0);
    appendLog(
      'mmdvm_bridge.service',
      'INFO',
      `Updated host files (${liveCount > 0 ? 'synced to /var/lib/mmdvm/' : 'cached'}, merged ${totalPrivate} private entr${totalPrivate === 1 ? 'y' : 'ies'}): ${results.map((r) => `${r.fileName}(${r.count})`).join(', ')}`
    );
    res.json({ results, syncStatus });
  });

  // --------------------------------------------------------------------------
  // Private Host Lists CRUD (YSFHosts, P25Hosts, NXDNHosts)
  // --------------------------------------------------------------------------
  app.get('/api/private-hosts', (req, res) => {
    if (!requireAdminSession(req, res)) return;
    const store = loadAllPrivateHosts();
    res.json({
      ...store,
      paths: getPrivateJsonPaths(),
      syncStatus: getHostSyncStatus(),
    });
  });

  app.post('/api/private-hosts/:mode', (req, res) => {
    if (!requireAdminSession(req, res)) return;
    const mode = String(req.params.mode ?? '').toUpperCase() as PrivateHostMode;
    if (!VALID_PRIVATE_HOST_MODES.has(mode)) {
      res.status(400).json({ error: 'Unsupported private host mode (use YSF, P25, or NXDN).' });
      return;
    }
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;

    if (mode === 'YSF') {
      const validated = validatePrivateYsfEntry(body);
      if (!validated.ok) {
        res.status(400).json({ error: validated.error });
        return;
      }
      const existing = loadPrivateYsfHosts();
      if (existing.some((e) => e.id === validated.entry.id)) {
        res.status(409).json({
          error: `Private YSFHost ID ${validated.entry.id} already exists. Edit the existing entry instead.`,
        });
        return;
      }
      const next = savePrivateYsfHosts([...existing, validated.entry]);
      const merged = rebuildMergedHostFileForMode('YSF');
      appendLog(
        'ysfgateway.service',
        'INFO',
        `Added Private YSFHost ${validated.entry.id} (${validated.entry.name} · ${validated.entry.address}:${validated.entry.port}) and merged YSFHosts.txt (${merged.totalCount} total)`
      );
      res.status(201).json({ ok: true, entry: validated.entry, entries: next, merged });
      return;
    }

    const validated = validatePrivateSimpleEntry(mode, body);
    if (!validated.ok) {
      res.status(400).json({ error: validated.error });
      return;
    }
    const existing = loadPrivateSimpleHosts(mode);
    if (existing.some((e) => e.id === validated.entry.id)) {
      res.status(409).json({
        error: `Private ${mode}Host ID ${validated.entry.id} already exists. Edit the existing entry instead.`,
      });
      return;
    }
    const next = savePrivateSimpleHosts(mode, [...existing, validated.entry]);
    const merged = rebuildMergedHostFileForMode(mode);
    appendLog(
      mode === 'P25' ? 'p25gateway.service' : 'nxdngateway.service',
      'INFO',
      `Added Private ${mode}Host ${validated.entry.id} (${validated.entry.address}:${validated.entry.port}) and merged ${mode}Hosts.txt (${merged.totalCount} total)`
    );
    res.status(201).json({ ok: true, entry: validated.entry, entries: next, merged });
  });

  app.put('/api/private-hosts/:mode/:id', (req, res) => {
    if (!requireAdminSession(req, res)) return;
    const mode = String(req.params.mode ?? '').toUpperCase() as PrivateHostMode;
    if (!VALID_PRIVATE_HOST_MODES.has(mode)) {
      res.status(400).json({ error: 'Unsupported private host mode (use YSF, P25, or NXDN).' });
      return;
    }
    const originalId = String(req.params.id ?? '').replace(/\D/g, '').trim();
    if (!originalId) {
      res.status(400).json({ error: 'Invalid host ID.' });
      return;
    }
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;

    if (mode === 'YSF') {
      const normalizedOrigId = originalId.padStart(5, '0');
      const validated = validatePrivateYsfEntry(body);
      if (!validated.ok) {
        res.status(400).json({ error: validated.error });
        return;
      }
      const existing = loadPrivateYsfHosts();
      const idx = existing.findIndex((e) => e.id === normalizedOrigId || e.id === originalId);
      if (idx < 0) {
        res.status(404).json({ error: `Private YSFHost ${originalId} not found.` });
        return;
      }
      if (
        validated.entry.id !== existing[idx].id &&
        existing.some((e) => e.id === validated.entry.id)
      ) {
        res.status(409).json({
          error: `Private YSFHost ID ${validated.entry.id} already exists.`,
        });
        return;
      }
      const updatedList = existing.map((e, i) => (i === idx ? validated.entry : e));
      const next = savePrivateYsfHosts(updatedList);
      const merged = rebuildMergedHostFileForMode('YSF');
      appendLog(
        'ysfgateway.service',
        'INFO',
        `Updated Private YSFHost ${validated.entry.id} (${validated.entry.name} · ${validated.entry.address}:${validated.entry.port}) and merged YSFHosts.txt`
      );
      res.json({ ok: true, entry: validated.entry, entries: next, merged });
      return;
    }

    const validated = validatePrivateSimpleEntry(mode, body);
    if (!validated.ok) {
      res.status(400).json({ error: validated.error });
      return;
    }
    const existing = loadPrivateSimpleHosts(mode);
    const idx = existing.findIndex((e) => e.id === originalId);
    if (idx < 0) {
      res.status(404).json({ error: `Private ${mode}Host ${originalId} not found.` });
      return;
    }
    if (
      validated.entry.id !== existing[idx].id &&
      existing.some((e) => e.id === validated.entry.id)
    ) {
      res.status(409).json({
        error: `Private ${mode}Host ID ${validated.entry.id} already exists.`,
      });
      return;
    }
    const updatedList = existing.map((e, i) => (i === idx ? validated.entry : e));
    const next = savePrivateSimpleHosts(mode, updatedList);
    const merged = rebuildMergedHostFileForMode(mode);
    appendLog(
      mode === 'P25' ? 'p25gateway.service' : 'nxdngateway.service',
      'INFO',
      `Updated Private ${mode}Host ${validated.entry.id} (${validated.entry.address}:${validated.entry.port}) and merged ${mode}Hosts.txt`
    );
    res.json({ ok: true, entry: validated.entry, entries: next, merged });
  });

  app.delete('/api/private-hosts/:mode/:id', (req, res) => {
    if (!requireAdminSession(req, res)) return;
    const mode = String(req.params.mode ?? '').toUpperCase() as PrivateHostMode;
    if (!VALID_PRIVATE_HOST_MODES.has(mode)) {
      res.status(400).json({ error: 'Unsupported private host mode (use YSF, P25, or NXDN).' });
      return;
    }
    const targetId = String(req.params.id ?? '').replace(/\D/g, '').trim();
    if (!targetId) {
      res.status(400).json({ error: 'Invalid host ID.' });
      return;
    }

    if (mode === 'YSF') {
      const padded = targetId.padStart(5, '0');
      const existing = loadPrivateYsfHosts();
      const filtered = existing.filter((e) => e.id !== padded && e.id !== targetId);
      if (filtered.length === existing.length) {
        res.status(404).json({ error: `Private YSFHost ${targetId} not found.` });
        return;
      }
      const next = savePrivateYsfHosts(filtered);
      const merged = rebuildMergedHostFileForMode('YSF');
      appendLog('ysfgateway.service', 'INFO', `Deleted Private YSFHost ${padded} and re-merged YSFHosts.txt`);
      res.json({ ok: true, entries: next, merged });
      return;
    }

    const existing = loadPrivateSimpleHosts(mode);
    const filtered = existing.filter((e) => e.id !== targetId);
    if (filtered.length === existing.length) {
      res.status(404).json({ error: `Private ${mode}Host ${targetId} not found.` });
      return;
    }
    const next = savePrivateSimpleHosts(mode, filtered);
    const merged = rebuildMergedHostFileForMode(mode);
    appendLog(
      mode === 'P25' ? 'p25gateway.service' : 'nxdngateway.service',
      'INFO',
      `Deleted Private ${mode}Host ${targetId} and re-merged ${mode}Hosts.txt`
    );
    res.json({ ok: true, entries: next, merged });
  });

  app.get('/api/hosts/:mode', async (req, res) => {
    const mode = req.params.mode.toUpperCase() as HostDirectoryMode;
    if (!VALID_HOST_MODES.has(mode)) {
      res.status(400).json({ error: 'Unsupported host directory mode (use DMR, YSF, P25, or NXDN)' });
      return;
    }
    const refresh = req.query.refresh === '1' || req.query.refresh === 'true';
    const dir = await getHostDirectory(mode, refresh);
    if (refresh) {
      appendLog(
        'mmdvm_bridge.service',
        'INFO',
        `Downloaded ${dir.fileName} (${dir.count} entries incl. ${dir.privateCount} private from ${dir.source})`
      );
    }
    res.json({
      mode: dir.mode,
      fileName: dir.fileName,
      source: dir.source,
      updatedAt: dir.updatedAt,
      count: dir.entries.length,
      privateCount: dir.privateCount,
      entries: dir.entries,
    });
  });

  app.get('/api/hosts/:mode/download', async (req, res) => {
    const mode = req.params.mode.toUpperCase() as HostDirectoryMode;
    if (!VALID_HOST_MODES.has(mode)) {
      res.status(400).json({ error: 'Unsupported host directory mode' });
      return;
    }
    const dir = await getHostDirectory(mode, false);
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${dir.fileName}"`);
    res.send(dir.rawText);
  });

  // --------------------------------------------------------------------------
  // GitHub Repository Update Checker & Updater (shawpbx/DVSwitch-Console)
  // --------------------------------------------------------------------------
  const GITHUB_REPO_OWNER = 'shawpbx';
  const GITHUB_REPO_NAME = 'DVSwitch-Console';
  const GITHUB_REPO_URL = `https://github.com/${GITHUB_REPO_OWNER}/${GITHUB_REPO_NAME}`;
  const GITHUB_REPO_GIT_URL = `${GITHUB_REPO_URL}.git`;
  const GITHUB_API_BASE = `https://api.github.com/repos/${GITHUB_REPO_OWNER}/${GITHUB_REPO_NAME}`;
  let githubUpdateRunning = false;

  const isSafeGitBranch = (branch: string): boolean =>
    /^[a-zA-Z0-9._/-]{1,64}$/.test(branch) &&
    !branch.includes('..') &&
    !branch.startsWith('-') &&
    !branch.startsWith('/') &&
    !branch.endsWith('/');

  const gitArgs = (...args: string[]): string[] => [
    '-c',
    `safe.directory=${__dirname}`,
    '-C',
    __dirname,
    ...args,
  ];

  const getUpdaterExecEnv = (forBuild = false): NodeJS.ProcessEnv => {
    const basePath =
      process.env.PATH || '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin';
    const pathParts = basePath.split(':').filter(Boolean);
    for (const dir of ['/usr/local/bin', '/usr/bin', '/bin']) {
      if (!pathParts.includes(dir)) pathParts.unshift(dir);
    }
    return {
      ...process.env,
      PATH: pathParts.join(':'),
      GIT_TERMINAL_PROMPT: '0',
      ...(forBuild ? { NODE_ENV: 'development', npm_config_production: 'false' } : {}),
    };
  };

  const isInstallDirWritable = (): boolean => {
    try {
      fs.accessSync(__dirname, fs.constants.W_OK);
      return true;
    } catch {
      return false;
    }
  };

  const isIgnoredDirtyPath = (filePath: string): boolean => {
    const normalized = filePath.replace(/^"+|"+$/g, '').trim();
    return (
      normalized === 'package-lock.json' ||
      normalized === 'bun.lock' ||
      normalized === 'dvswitch-console-state.json' ||
      normalized === 'dvswitch-users.json' ||
      normalized.startsWith('dist/') ||
      normalized.startsWith('deployed-configs/') ||
      normalized.startsWith('host-cache/')
    );
  };

  const fetchGitHubJson = async (apiPath: string): Promise<unknown> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10_000);
    try {
      const response = await fetch(`${GITHUB_API_BASE}${apiPath}`, {
        method: 'GET',
        redirect: 'error',
        signal: controller.signal,
        headers: {
          Accept: 'application/vnd.github+json',
          'User-Agent': 'DVSwitch-Console-Updater',
          'X-GitHub-Api-Version': '2022-11-28',
        },
      });
      if (!response.ok) {
        const rateLimitRemaining = response.headers.get('x-ratelimit-remaining');
        if (response.status === 403 && rateLimitRemaining === '0') {
          throw new Error('GitHub API rate limit reached. Try again later.');
        }
        throw new Error(`GitHub API returned HTTP ${response.status}`);
      }
      return await response.json();
    } finally {
      clearTimeout(timer);
    }
  };

  const getLocalGitInfo = async () => {
    const info = {
      gitAvailable: false,
      isGitRepo: false,
      branch: null as string | null,
      commit: null as string | null,
      commitDate: null as string | null,
      commitMessage: null as string | null,
      dirty: false,
      dirtyFiles: [] as string[],
    };
    const env = getUpdaterExecEnv(false);
    try {
      await execFileAsync('git', ['--version'], { timeout: 4000, env });
      info.gitAvailable = true;
    } catch {
      return info;
    }

    try {
      const { stdout: inside } = await execFileAsync(
        'git',
        gitArgs('rev-parse', '--is-inside-work-tree'),
        { timeout: 5000, env }
      );
      if (inside.trim() !== 'true') return info;
      info.isGitRepo = true;

      const [headRes, branchRes, logRes, statusRes] = await Promise.all([
        execFileAsync('git', gitArgs('rev-parse', 'HEAD'), { timeout: 5000, env }).catch(() => ({
          stdout: '',
        })),
        execFileAsync('git', gitArgs('rev-parse', '--abbrev-ref', 'HEAD'), {
          timeout: 5000,
          env,
        }).catch(() => ({ stdout: '' })),
        execFileAsync('git', gitArgs('log', '-1', '--format=%cI%n%s'), {
          timeout: 5000,
          env,
        }).catch(() => ({ stdout: '' })),
        execFileAsync('git', gitArgs('status', '--porcelain', '--untracked-files=no'), {
          timeout: 5000,
          env,
        }).catch(() => ({ stdout: '' })),
      ]);

      const sha = headRes.stdout.trim();
      if (/^[a-f0-9]{40}$/i.test(sha)) {
        info.commit = sha;
      }
      const rawBranch = branchRes.stdout.trim();
      if (rawBranch && rawBranch !== 'HEAD' && isSafeGitBranch(rawBranch)) {
        info.branch = rawBranch;
      }
      const logLines = logRes.stdout.trim().split('\n');
      info.commitDate = logLines[0]?.trim() || null;
      info.commitMessage = logLines.slice(1).join(' ').trim() || null;

      const modifiedTracked = statusRes.stdout
        .split(/\r?\n/)
        .map((line) => line.slice(3).trim())
        .filter((filePath) => filePath.length > 0 && !isIgnoredDirtyPath(filePath));
      info.dirtyFiles = modifiedTracked;
      info.dirty = modifiedTracked.length > 0;
    } catch {
      // Not a git checkout
    }
    return info;
  };

  const fetchRemoteCommitViaGitLsRemote = async (
    branch: string
  ): Promise<{ sha: string; branch: string } | null> => {
    try {
      const { stdout } = await execFileAsync(
        'git',
        ['ls-remote', '--heads', GITHUB_REPO_GIT_URL, branch],
        { timeout: 15_000, env: getUpdaterExecEnv(false) }
      );
      const firstLine = stdout.trim().split(/\r?\n/)[0] ?? '';
      const sha = firstLine.split(/\s+/)[0]?.trim() ?? '';
      if (/^[a-f0-9]{40}$/i.test(sha)) {
        return { sha, branch };
      }
      const { stdout: headOut } = await execFileAsync(
        'git',
        ['ls-remote', GITHUB_REPO_GIT_URL, 'HEAD'],
        { timeout: 15_000, env: getUpdaterExecEnv(false) }
      );
      const headSha = (headOut.trim().split(/\r?\n/)[0] ?? '').split(/\s+/)[0]?.trim() ?? '';
      if (/^[a-f0-9]{40}$/i.test(headSha)) {
        return { sha: headSha, branch: 'main' };
      }
    } catch {
      // Fallback unavailable
    }
    return null;
  };

  app.get('/api/system/health', (_req, res) => {
    try {
      res.json(collectSystemHealth());
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to collect system health metrics',
      });
    }
  });

  app.get('/api/system/github-update', async (_req, res) => {
    refreshHostEnv();
    const checkedAt = new Date().toISOString();
    const local = await getLocalGitInfo();

    let defaultBranch = 'main';
    let targetBranch = local.branch || 'main';
    let remoteCommit: string | null = null;
    let remoteCommitDate: string | null = null;
    let remoteCommitMessage: string | null = null;
    let remoteCommitAuthor: string | null = null;
    let remoteCommitUrl = GITHUB_REPO_URL;
    let behindBy = 0;
    let aheadBy = 0;
    let compareStatus: 'identical' | 'behind' | 'ahead' | 'diverged' | 'unknown' = 'unknown';
    let recentCommits: Array<{
      sha: string;
      message: string;
      date: string | null;
      author: string;
      url: string;
    }> = [];

    try {
      try {
        const repoData = (await fetchGitHubJson('')) as { default_branch?: unknown };
        if (
          typeof repoData?.default_branch === 'string' &&
          isSafeGitBranch(repoData.default_branch)
        ) {
          defaultBranch = repoData.default_branch;
        }
        if (!local.branch) {
          targetBranch = defaultBranch;
        }

        let commitsData: Array<{
          sha?: string;
          html_url?: string;
          commit?: {
            message?: string;
            committer?: { date?: string; name?: string };
            author?: { date?: string; name?: string };
          };
        }>;
        try {
          commitsData = (await fetchGitHubJson(
            `/commits?sha=${encodeURIComponent(targetBranch)}&per_page=10`
          )) as typeof commitsData;
        } catch {
          targetBranch = defaultBranch;
          commitsData = (await fetchGitHubJson(
            `/commits?sha=${encodeURIComponent(targetBranch)}&per_page=10`
          )) as typeof commitsData;
        }

        const latest = Array.isArray(commitsData) ? commitsData[0] : undefined;
        remoteCommit = typeof latest?.sha === 'string' ? latest.sha : null;
        remoteCommitDate =
          latest?.commit?.committer?.date ?? latest?.commit?.author?.date ?? null;
        remoteCommitMessage =
          typeof latest?.commit?.message === 'string'
            ? latest.commit.message.split('\n')[0].trim()
            : null;
        remoteCommitAuthor =
          latest?.commit?.author?.name ?? latest?.commit?.committer?.name ?? null;
        remoteCommitUrl =
          typeof latest?.html_url === 'string' && latest.html_url.startsWith(`${GITHUB_REPO_URL}/`)
            ? latest.html_url
            : GITHUB_REPO_URL;

        recentCommits = (Array.isArray(commitsData) ? commitsData : []).slice(0, 6).map((c) => ({
          sha: typeof c.sha === 'string' ? c.sha.slice(0, 7) : '',
          message:
            typeof c.commit?.message === 'string' ? c.commit.message.split('\n')[0].trim() : '',
          date: c.commit?.committer?.date ?? c.commit?.author?.date ?? null,
          author: c.commit?.author?.name ?? c.commit?.committer?.name ?? '',
          url:
            typeof c.html_url === 'string' && c.html_url.startsWith(`${GITHUB_REPO_URL}/`)
              ? c.html_url
              : GITHUB_REPO_URL,
        }));

        if (local.commit && remoteCommit) {
          if (local.commit.toLowerCase() === remoteCommit.toLowerCase()) {
            compareStatus = 'identical';
          } else {
            try {
              const compareData = (await fetchGitHubJson(
                `/compare/${encodeURIComponent(local.commit)}...${encodeURIComponent(remoteCommit)}`
              )) as {
                status?: string;
                ahead_by?: number;
                behind_by?: number;
                commits?: typeof commitsData;
              };
              const remoteAhead =
                typeof compareData?.ahead_by === 'number' ? compareData.ahead_by : 0;
              const localAhead =
                typeof compareData?.behind_by === 'number' ? compareData.behind_by : 0;
              behindBy = remoteAhead;
              aheadBy = localAhead;
              if (remoteAhead > 0 && localAhead === 0) {
                compareStatus = 'behind';
              } else if (remoteAhead === 0 && localAhead > 0) {
                compareStatus = 'ahead';
              } else if (remoteAhead > 0 && localAhead > 0) {
                compareStatus = 'diverged';
              } else {
                compareStatus = 'identical';
              }
              if (Array.isArray(compareData?.commits) && compareData.commits.length > 0) {
                recentCommits = compareData.commits
                  .slice(-8)
                  .reverse()
                  .map((c) => ({
                    sha: typeof c.sha === 'string' ? c.sha.slice(0, 7) : '',
                    message:
                      typeof c.commit?.message === 'string'
                        ? c.commit.message.split('\n')[0].trim()
                        : '',
                    date: c.commit?.committer?.date ?? c.commit?.author?.date ?? null,
                    author: c.commit?.author?.name ?? c.commit?.committer?.name ?? '',
                    url:
                      typeof c.html_url === 'string' &&
                      c.html_url.startsWith(`${GITHUB_REPO_URL}/`)
                        ? c.html_url
                        : GITHUB_REPO_URL,
                  }));
              }
            } catch {
              compareStatus = 'unknown';
            }
          }
        }
      } catch (apiErr) {
        // Fallback to git ls-remote when GitHub REST API is rate-limited or unreachable
        const lsRemote = local.gitAvailable
          ? await fetchRemoteCommitViaGitLsRemote(targetBranch)
          : null;
        if (!lsRemote) {
          throw apiErr;
        }
        remoteCommit = lsRemote.sha;
        targetBranch = lsRemote.branch;
        remoteCommitUrl = `${GITHUB_REPO_URL}/commit/${remoteCommit}`;
        remoteCommitMessage = 'Detected via git ls-remote (GitHub API rate limit fallback)';
        if (local.commit && local.commit.toLowerCase() === remoteCommit.toLowerCase()) {
          compareStatus = 'identical';
        } else if (local.commit) {
          compareStatus = 'behind';
        }
      }

      const updateAvailable =
        compareStatus === 'behind' ||
        compareStatus === 'diverged' ||
        (Boolean(remoteCommit) &&
          (!local.commit || local.commit.toLowerCase() !== remoteCommit!.toLowerCase()) &&
          compareStatus !== 'ahead');

      const dirWritable = isInstallDirWritable();
      const isLiveLinux = hostEnv.mode === 'live-debian';
      const canApplyInWebUi =
        isLiveLinux && dirWritable && local.gitAvailable && !githubUpdateRunning;

      let applyBlockedReason: string | null = null;
      if (githubUpdateRunning) {
        applyBlockedReason = 'An update is already in progress.';
      } else if (!isLiveLinux) {
        applyBlockedReason =
          'One-click apply is available on your live Debian 13 host (dvswitch-webgui.service).';
      } else if (!dirWritable) {
        applyBlockedReason = `Installation directory (${__dirname}) is not writable by the console service user.`;
      } else if (!local.gitAvailable) {
        applyBlockedReason = 'git is not installed on this host. Run: sudo apt-get install -y git';
      }

      appendLog(
        'mmdvm_bridge.service',
        'INFO',
        `Checked GitHub (${GITHUB_REPO_OWNER}/${GITHUB_REPO_NAME}@${targetBranch}): ${
          updateAvailable
            ? `update available (${remoteCommit?.slice(0, 7) ?? 'latest'}${
                behindBy > 0 ? `, ${behindBy} commit(s) behind` : ''
              })`
            : `up to date (${local.commit?.slice(0, 7) ?? remoteCommit?.slice(0, 7) ?? 'latest'})`
        }`
      );

      res.json({
        repoUrl: GITHUB_REPO_URL,
        repoSlug: `${GITHUB_REPO_OWNER}/${GITHUB_REPO_NAME}`,
        branch: targetBranch,
        checkedAt,
        isGitRepo: local.isGitRepo,
        localCommit: local.commit,
        localShortCommit: local.commit ? local.commit.slice(0, 7) : null,
        localCommitDate: local.commitDate,
        localCommitMessage: local.commitMessage,
        localDirty: local.dirty,
        remoteCommit,
        remoteShortCommit: remoteCommit ? remoteCommit.slice(0, 7) : null,
        remoteCommitDate,
        remoteCommitMessage,
        remoteCommitAuthor,
        remoteCommitUrl,
        updateAvailable,
        behindBy,
        aheadBy,
        compareStatus,
        recentCommits,
        canApplyInWebUi,
        applyBlockedReason,
        manualUpdateCommand: `cd ${__dirname} && git -c safe.directory=${__dirname} pull --ff-only origin ${targetBranch} && NODE_ENV=development npm install --include=dev && NODE_ENV=development npm run build && sudo systemctl restart dvswitch-webgui.service`,
      });
    } catch (err) {
      res.status(502).json({
        error: `Unable to check ${GITHUB_REPO_OWNER}/${GITHUB_REPO_NAME} on GitHub: ${
          err instanceof Error ? err.message : 'Network error'
        }`,
        repoUrl: GITHUB_REPO_URL,
        checkedAt,
      });
    }
  });

  app.post('/api/system/github-update/apply', async (_req, res) => {
    refreshHostEnv();
    if (githubUpdateRunning) {
      res.status(409).json({ error: 'A GitHub update is already running.' });
      return;
    }
    if (hostEnv.mode !== 'live-debian') {
      res.status(400).json({
        error: 'Live GitHub self-update is only supported on live Debian 13 hosts.',
      });
      return;
    }
    if (!isInstallDirWritable()) {
      res.status(400).json({
        error: `Installation directory (${__dirname}) is not writable by the console service.`,
      });
      return;
    }

    const local = await getLocalGitInfo();
    if (!local.gitAvailable) {
      res.status(400).json({
        error: 'git is not installed on this host. Run: sudo apt-get install -y git',
      });
      return;
    }

    const branch = local.branch && isSafeGitBranch(local.branch) ? local.branch : 'main';
    const previousCommit = local.commit;
    githubUpdateRunning = true;
    const outputLines: string[] = [];
    const gitEnv = getUpdaterExecEnv(false);
    const buildEnv = getUpdaterExecEnv(true);

    const runStep = async (
      cmd: string,
      args: string[],
      options: { cwd?: string; timeout: number; env: NodeJS.ProcessEnv; label: string }
    ) => {
      outputLines.push(`$ ${options.label}`);
      try {
        const resOut = await execFileAsync(cmd, args, {
          cwd: options.cwd,
          timeout: options.timeout,
          env: options.env,
          maxBuffer: 10 * 1024 * 1024,
        });
        if (resOut.stdout?.trim()) outputLines.push(resOut.stdout.trim());
        if (resOut.stderr?.trim()) outputLines.push(resOut.stderr.trim());
        return resOut;
      } catch (err) {
        const execErr = err as { stdout?: string; stderr?: string; message?: string };
        if (execErr.stdout?.trim()) outputLines.push(execErr.stdout.trim());
        if (execErr.stderr?.trim()) outputLines.push(execErr.stderr.trim());
        throw err;
      }
    };

    try {
      let targetCommit = '';
      let packageChanged = true;

      if (!local.isGitRepo) {
        // Bootstrap git tracking in-place while preserving untracked runtime state files
        await runStep('git', gitArgs('init', '-b', branch), {
          timeout: 15_000,
          env: gitEnv,
          label: `git init -b ${branch}`,
        });
        await execFileAsync(
          'git',
          gitArgs('remote', 'add', 'origin', GITHUB_REPO_GIT_URL),
          { timeout: 10_000, env: gitEnv }
        ).catch(async () => {
          await execFileAsync(
            'git',
            gitArgs('remote', 'set-url', 'origin', GITHUB_REPO_GIT_URL),
            { timeout: 10_000, env: gitEnv }
          );
        });
        await runStep('git', gitArgs('fetch', '--depth', '1', GITHUB_REPO_GIT_URL, branch), {
          timeout: 60_000,
          env: gitEnv,
          label: `git fetch --depth 1 origin ${branch}`,
        });
        const { stdout: targetHeadOut } = await execFileAsync(
          'git',
          gitArgs('rev-parse', 'FETCH_HEAD'),
          { timeout: 5000, env: gitEnv }
        );
        targetCommit = targetHeadOut.trim();
        await runStep('git', gitArgs('reset', '--mixed', 'FETCH_HEAD'), {
          timeout: 30_000,
          env: gitEnv,
          label: 'git reset --mixed FETCH_HEAD',
        });
        await runStep('git', gitArgs('checkout', '--', '.'), {
          timeout: 30_000,
          env: gitEnv,
          label: 'git checkout -- . (updating tracked source files)',
        });
      } else {
        // Clear any npm lockfile churn before fetching/merging
        await execFileAsync('git', gitArgs('checkout', '--', 'package-lock.json'), {
          timeout: 10_000,
          env: gitEnv,
        }).catch(() => {});

        if (local.dirty && local.dirtyFiles.length > 0) {
          await runStep(
            'git',
            gitArgs('stash', 'push', '-m', `dvswitch-auto-update-${Date.now()}`),
            {
              timeout: 15_000,
              env: gitEnv,
              label: `git stash push (${local.dirtyFiles.length} local modified file(s))`,
            }
          );
        }

        await runStep('git', gitArgs('fetch', '--prune', GITHUB_REPO_GIT_URL, branch), {
          timeout: 60_000,
          env: gitEnv,
          label: `git fetch --prune origin ${branch}`,
        });

        const { stdout: targetHeadOut } = await execFileAsync(
          'git',
          gitArgs('rev-parse', 'FETCH_HEAD'),
          { timeout: 5000, env: gitEnv }
        );
        targetCommit = targetHeadOut.trim();

        if (previousCommit && previousCommit.toLowerCase() === targetCommit.toLowerCase()) {
          res.json({
            ok: true,
            updated: false,
            previousCommit,
            newCommit: targetCommit,
            restartedService: false,
            message: 'Already on the latest GitHub commit.',
            output: outputLines.join('\n'),
          });
          return;
        }

        packageChanged = !fs.existsSync(path.join(__dirname, 'node_modules', '.bin', 'vite'));
        if (!packageChanged && previousCommit) {
          try {
            const { stdout: diffNames } = await execFileAsync(
              'git',
              gitArgs('diff', '--name-only', previousCommit, 'FETCH_HEAD'),
              { timeout: 5000, env: gitEnv }
            );
            const changedFiles = diffNames.split('\n').map((s) => s.trim());
            packageChanged =
              changedFiles.includes('package.json') || changedFiles.includes('package-lock.json');
          } catch {
            packageChanged = true;
          }
        }

        if (!local.branch) {
          await runStep('git', gitArgs('checkout', '-B', branch, 'FETCH_HEAD'), {
            timeout: 30_000,
            env: gitEnv,
            label: `git checkout -B ${branch} FETCH_HEAD`,
          });
        } else {
          try {
            await runStep('git', gitArgs('merge', '--ff-only', 'FETCH_HEAD'), {
              timeout: 30_000,
              env: gitEnv,
              label: 'git merge --ff-only FETCH_HEAD',
            });
          } catch {
            // Preserve local branch tip before syncing diverged history cleanly
            const backupBranch = `backup-before-update-${Date.now()}`;
            await execFileAsync('git', gitArgs('branch', backupBranch, 'HEAD'), {
              timeout: 10_000,
              env: gitEnv,
            }).catch(() => {});
            outputLines.push(
              `Fast-forward merge declined; saved previous HEAD to branch "${backupBranch}" and syncing to GitHub ${branch}.`
            );
            await runStep('git', gitArgs('reset', '--hard', 'FETCH_HEAD'), {
              timeout: 30_000,
              env: gitEnv,
              label: 'git reset --hard FETCH_HEAD',
            });
          }
        }
      }

      if (packageChanged) {
        await runStep('npm', ['install', '--include=dev', '--no-audit', '--no-fund'], {
          cwd: __dirname,
          timeout: 240_000,
          env: buildEnv,
          label: 'npm install --include=dev --no-audit --no-fund',
        });
      }

      await runStep('npm', ['run', 'build'], {
        cwd: __dirname,
        timeout: 240_000,
        env: buildEnv,
        label: 'npm run build',
      });

      let hasSystemdService = false;
      try {
        const { stdout: activeState } = await execFileAsync(
          'systemctl',
          ['is-active', 'dvswitch-webgui.service'],
          { timeout: 5000, env: gitEnv }
        );
        hasSystemdService = activeState.trim() === 'active' || activeState.trim() === 'activating';
      } catch {
        hasSystemdService = fs.existsSync('/etc/systemd/system/dvswitch-webgui.service');
      }

      appendLog(
        'mmdvm_bridge.service',
        'INFO',
        `Updated DVSwitch-Console from GitHub (${previousCommit?.slice(0, 7) ?? 'unknown'} → ${targetCommit.slice(0, 7)})${
          hasSystemdService ? '; restarting dvswitch-webgui.service' : ''
        }`
      );
      persistState();

      res.json({
        ok: true,
        updated: true,
        previousCommit,
        newCommit: targetCommit,
        restartedService: hasSystemdService,
        message: hasSystemdService
          ? `Updated to ${targetCommit.slice(0, 7)} and rebuilt. Restarting dvswitch-webgui.service...`
          : `Updated to ${targetCommit.slice(0, 7)} and rebuilt. Restart the Node server to load the new backend.`,
        output: outputLines.join('\n').slice(-6000),
      });

      if (hasSystemdService) {
        setTimeout(() => {
          void execFileAsync('systemctl', ['restart', 'dvswitch-webgui.service'], {
            env: gitEnv,
          }).catch(() => {
            // Non-fatal if running outside systemd
          });
        }, 1200);
      }
    } catch (err) {
      const execErr = err as { stderr?: string; message?: string };
      const detail =
        execErr.stderr?.trim().split(/\r?\n/).slice(-3).join(' | ') ||
        execErr.message ||
        'GitHub update failed';
      appendLog('mmdvm_bridge.service', 'ERROR', `GitHub update failed: ${detail}`);
      res.status(500).json({
        error: `GitHub update failed: ${detail}`,
        output: outputLines.join('\n').slice(-6000),
      });
    } finally {
      githubUpdateRunning = false;
    }
  });

  // Server-Sent Events (SSE) for real-time audio stream telemetry, Last Heard, services, and logs
  app.get('/api/telemetry/stream', (req, res) => {
    req.setTimeout(0);
    res.setTimeout(0);
    req.socket?.setNoDelay(true);
    res.socket?.setNoDelay(true);
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();
    try {
      res.write(': connected\n\n');
    } catch {
      return;
    }

    activeSseClientCount += 1;
    ensureUsrpScopeTapRunning();

    let closed = false;
    let tickCount = 0;

    const cleanup = () => {
      if (closed) return;
      closed = true;
      clearInterval(timer);
      activeSseClientCount = Math.max(0, activeSseClientCount - 1);
      stopUsrpScopeTapIfIdle();
    };

    const push = () => {
      if (closed || res.writableEnded || res.destroyed) {
        cleanup();
        return;
      }
      tickCount += 1;
      // Periodically verify the background USRP scope tap is running if it exited or ports changed
      if (tickCount % 40 === 0 && (!usrpScopeTapProc || usrpScopeTapProc.killed)) {
        ensureUsrpScopeTapRunning();
      }
      if (res.writableLength > 131072) {
        return;
      }
      try {
        const payload = {
          streams: buildTelemetrySnapshot(),
          heard: state.heard.slice(0, 50),
          logs: state.logs.slice(0, 40),
          services: state.services,
        };
        res.write(`data: ${JSON.stringify(payload)}\n\n`);
      } catch {
        cleanup();
      }
    };

    const timer = setInterval(push, 120);
    push();

    req.on('close', cleanup);
    res.on('close', cleanup);
    res.on('error', cleanup);
  });

  // Ensure unmatched /api/* requests always return JSON 404 instead of SPA index.html
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found' });
  });

  // Dev Vite middleware vs Production static dist serving
  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(
      express.static(distDir, {
        setHeaders: (res, filePath) => {
          if (filePath.endsWith('index.html')) {
            res.setHeader('Cache-Control', 'no-cache');
          }
        },
      })
    );
    app.get('*', (_req, res) => {
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const bindHost = process.env.HOST === '127.0.0.1' ? '127.0.0.1' : '0.0.0.0';
  const wantsHttps = isHttpsListenerRequested();
  const effectiveHttpsPort = resolveEffectiveHttpsPort();

  if (isProd && wantsHttps && effectiveHttpsPort === PORT) {
    // HTTPS-only mode on the primary port
    const tlsStatus = await startOrReloadHttpsListener(app);
    if (!tlsStatus.active) {
      // Fallback to HTTP so the operator is never locked out if custom certs fail
      const fallbackServer = http.createServer(app);
      remoteControlHandle?.attachToServer(fallbackServer);
      fallbackServer.listen(PORT, bindHost, () => {
        console.log(`DVSwitch Debian 13 Console fallback listening on http://${bindHost}:${PORT} (${hostEnv.mode})`);
      });
    }
  } else {
    const httpServer = http.createServer(app);
    remoteControlHandle?.attachToServer(httpServer);
    httpServer.listen(PORT, bindHost, () => {
      console.log(`DVSwitch Debian 13 Console listening on http://${bindHost}:${PORT} (${hostEnv.mode})`);
    });

    if (wantsHttps && effectiveHttpsPort !== PORT) {
      await startOrReloadHttpsListener(app);
    }
  }

  // Ensure core Asterisk ASL3 channel/timing modules are always enabled in /etc/asterisk/modules.conf on live Debian
  if (hostEnv.mode === 'live-debian' && fs.existsSync('/etc/asterisk/modules.conf')) {
    try {
      const currentModules = fs.readFileSync('/etc/asterisk/modules.conf', 'utf8');
      const aslNodes = getAllStarNodes(state.allstar);
      const patchedModules = patchAsteriskModulesConf(currentModules, {
        echoLink: state.allstar.echolink.enabled,
        dahdi: true,
        usrp: true,
        simpleusb: true,
        usbradio: aslNodes.some((n) => n.rxChannel === 'usbradio'),
      });
      if (patchedModules !== currentModules) {
        fs.writeFileSync('/etc/asterisk/modules.conf', patchedModules, 'utf8');
        appendLog(
          'asterisk.service',
          'INFO',
          'Enabled core ASL3 modules (load => chan_dahdi.so, chan_usrp.so, chan_simpleusb.so) in /etc/asterisk/modules.conf'
        );
      }
    } catch {
      // Non-fatal if /etc/asterisk/modules.conf is read-only
    }
  }

  // Keep ASL scheduled connection wrapper script & crontab synced on startup in live mode
  if (
    hostEnv.mode === 'live-debian' &&
    Array.isArray(state.allstar.scheduledConnections) &&
    state.allstar.scheduledConnections.length > 0
  ) {
    void syncAslSchedulesToCrontab({
      schedules: state.allstar.scheduledConnections,
      isLiveMode: true,
      workbenchDir: path.join(DEPLOYED_CONFIG_DIR, 'asl-schedules'),
      onLog: (level, msg) => appendLog('asterisk.service', level, msg),
    });
  }

  // On live Debian boot/reboot, verify & restore all enabled Cross-Mode permanent ASL3 (*813 / ilink 13) links
  // so nodes reliably reconnect even if Asterisk's startup_macro fired before network/DNS/IAX2 registration was ready.
  if (hostEnv.mode === 'live-debian' && !IS_DEMO_MODE) {
    const bootCrossModePairs = collectCrossModePermanentLinkPairs();
    if (bootCrossModePairs.length > 0) {
      setTimeout(() => {
        void restoreCrossModePermanentAslLinks('server boot', {
          waitTimeoutMs: 30000,
          retries: 5,
        }).then((bootWarnings) => {
          for (const w of bootWarnings) {
            appendLog('asterisk.service', 'WARN', `Boot permanent link warning: ${w}`);
          }
        });
      }, 6000);
    }
  }

  // Start automated 12-hour public host file sync (disabled in Demo Mode)
  if (!IS_DEMO_MODE) {
    startPublicHostSyncScheduler((status) => {
      const liveCount = status.results.filter((r) => r.writtenToHost).length;
      const totalPrivate = status.results.reduce((sum, r) => sum + (r.privateCount || 0), 0);
      appendLog(
        'mmdvm_bridge.service',
        'INFO',
        `Automated 12h host sync (${status.lastTrigger ?? 'scheduled'}, ${liveCount > 0 ? 'synced to /var/lib/mmdvm/' : 'cached'}, merged ${totalPrivate} private): ${status.results.map((r) => `${r.fileName}(${r.count})`).join(', ')}`
      );
    });
  } else {
    console.log('DVSwitch Console running in DEMO_MODE=true (Read-Only Sandbox — all RF/network/host mutations blocked)');
  }
}

startServer();
