import fs from 'node:fs';
import net from 'node:net';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type {
  AllStarConfig,
  BridgeConfig,
  DemoServerBindHost,
  DemoServerConfig,
  DemoServerRunUser,
  EnabledModulesConfig,
  HostModulesDetection,
  LandingInfoBlock,
  LandingLinkEntry,
  LandingNetEntry,
  LandingPageConfig,
  LandingPageMode,
  LandingRepeaterEntry,
  PublicDefaultView,
  PublicLandingLiveSummary,
  PublicLandingResponse,
  ReflectorInstance,
  SslCaddyApplyResult,
  SslPortListener,
  SslProxyConfig,
  SslProxyMode,
  StationIdentity,
} from '../types/dvswitch.ts';

const execFileAsync = promisify(execFile);

export const DEFAULT_ENABLED_MODULES: EnabledModulesConfig = {
  webuiSsl: true,
  landingPage: true,
  asl3: true,
  dvswitchAnalogBridges: true,
  dvswitchReflectors: true,
  webPyuc: true,
  ttsAnnouncements: true,
  masterRemoteSync: true,
  backupRestore: true,
  remoteControl: true,
  weatherAlerts: true,
  pbx: true,
  existingStackMode: false,
};

export const DEFAULT_SSL_PROXY_CONFIG: SslProxyConfig = {
  enabled: false,
  mode: 'fqdn',
  host: '',
  email: '',
  httpRedirect: true,
  autoInstallCaddy: true,
  lastAppliedAt: null,
  lastError: null,
};

export const DEFAULT_DEMO_SERVER_CONFIG: DemoServerConfig = {
  enabled: false,
  port: 8085,
  bindHost: '0.0.0.0',
  domain: '',
  runAsUser: 'www-data',
  openFirewallPort: false,
  lastAppliedAt: null,
  lastError: null,
};

export const DEFAULT_LANDING_PAGE_CONFIG: LandingPageConfig = {
  enabled: true,
  mode: 'club',
  defaultPublicView: 'dashboard',
  dashboardEnabled: true,
  dashboardDomain: '',
  dashboardTitle: '',
  dashboardBanner: '',
  showLiveBridges: true,
  showLastHeard: true,
  showAslConnections: true,
  showReflectors: true,
  publicAudioMonitorEnabled: true,
  publicAudioMonitorBridgeIds: [],
  publicAudioMonitorTimeoutMin: 10,
  publicAudioMonitorMaxListeners: 5,
  publicAudioMonitorRequireName: true,
  refreshIntervalSec: 5,
  siteTitle: '',
  callsign: '',
  tagline: 'Amateur Radio Repeater, AllStarLink 3 & Digital Voice Hub',
  location: '',
  gridSquare: '',
  aboutHeading: 'About This Station',
  aboutText:
    'Welcome to our amateur radio repeater and digital voice portal. Browse local VHF/UHF repeater pairs, AllStarLink nodes, and weekly net schedules below. Licensed control operators can sign in above to open the station configuration console.',
  meetingInfo: '',
  contactEmail: '',
  websiteUrl: '',
  showLiveStatus: true,
  infoBlocks: [],
  repeaters: [],
  nets: [],
  links: [],
};

const FQDN_REGEX =
  /^(?=.{1,253}$)(?!-)[a-z0-9-]{1,63}(?<!-)(\.(?!-)[a-z0-9-]{1,63}(?<!-))+$/;
const EMAIL_REGEX = /^[a-zA-Z0-9._%+-]{1,64}@[a-zA-Z0-9.-]{1,253}\.[a-zA-Z]{2,}$/;

function cleanText(raw: unknown, maxLen: number, fallback = ''): string {
  if (typeof raw !== 'string') return fallback;
  return raw.replace(/[\r\0]/g, '').trim().slice(0, maxLen);
}

function cleanMultiline(raw: unknown, maxLen: number, fallback = ''): string {
  if (typeof raw !== 'string') return fallback;
  return raw.replace(/\0/g, '').replace(/\r\n/g, '\n').trim().slice(0, maxLen);
}

function cleanEntryId(raw: unknown, prefix: string, index: number): string {
  if (typeof raw === 'string' && /^[a-zA-Z0-9_-]{2,48}$/.test(raw.trim())) {
    return raw.trim();
  }
  return `${prefix}-${index + 1}`;
}

export function sanitizeHttpUrl(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return '';
    }
    return parsed.href.slice(0, 500);
  } catch {
    return '';
  }
}

export function sanitizeEmail(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim().slice(0, 254);
  if (!trimmed) return '';
  return EMAIL_REGEX.test(trimmed) ? trimmed : '';
}

export function normalizeSslHostInput(mode: SslProxyMode, raw: unknown): string {
  if (typeof raw !== 'string') return '';
  let value = raw.trim();
  value = value.replace(/^https?:\/\//i, '');
  value = value.replace(/\/.*$/, '');
  if (mode === 'fqdn') {
    // Strip accidental :port suffix for FQDN
    value = value.replace(/:\d+$/, '').toLowerCase();
  } else {
    // Allow bracketed IPv6 like [::1] or bare IPv4/IPv6
    if (value.startsWith('[') && value.includes(']')) {
      value = value.slice(1, value.indexOf(']'));
    } else if (/^\d{1,3}(\.\d{1,3}){3}:\d+$/.test(value)) {
      value = value.replace(/:\d+$/, '');
    }
  }
  return value.trim();
}

export function validateSslHost(
  mode: SslProxyMode,
  rawHost: unknown
): { valid: boolean; host: string; error?: string } {
  const host = normalizeSslHostInput(mode, rawHost);
  if (!host) {
    return {
      valid: false,
      host: '',
      error:
        mode === 'fqdn'
          ? 'Enter a valid fully-qualified domain name (for example, repeater.k1abc.org).'
          : 'Enter a valid IPv4 or IPv6 address (for example, 192.168.1.50).',
    };
  }
  if (mode === 'fqdn') {
    if (net.isIP(host) !== 0) {
      return {
        valid: false,
        host,
        error: 'An IP address was entered while FQDN mode is selected. Switch mode to IP Address.',
      };
    }
    if (!FQDN_REGEX.test(host)) {
      return {
        valid: false,
        host,
        error:
          'Invalid FQDN. Use letters, numbers, hyphens, and at least one dot (for example, node.example.org).',
      };
    }
    return { valid: true, host };
  }
  if (net.isIP(host) === 0) {
    return {
      valid: false,
      host,
      error: 'Invalid IP address. Enter a valid IPv4 (192.168.1.50) or IPv6 address.',
    };
  }
  return { valid: true, host };
}

export function sanitizeModulesConfig(
  raw: unknown,
  fallback: EnabledModulesConfig = DEFAULT_ENABLED_MODULES
): EnabledModulesConfig {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  return {
    webuiSsl: typeof obj.webuiSsl === 'boolean' ? obj.webuiSsl : fallback.webuiSsl,
    landingPage: typeof obj.landingPage === 'boolean' ? obj.landingPage : fallback.landingPage,
    asl3: typeof obj.asl3 === 'boolean' ? obj.asl3 : fallback.asl3,
    dvswitchAnalogBridges:
      typeof obj.dvswitchAnalogBridges === 'boolean'
        ? obj.dvswitchAnalogBridges
        : fallback.dvswitchAnalogBridges,
    dvswitchReflectors:
      typeof obj.dvswitchReflectors === 'boolean'
        ? obj.dvswitchReflectors
        : fallback.dvswitchReflectors,
    webPyuc:
      typeof obj.webPyuc === 'boolean'
        ? obj.webPyuc
        : (fallback.webPyuc ?? true),
    ttsAnnouncements:
      typeof obj.ttsAnnouncements === 'boolean'
        ? obj.ttsAnnouncements
        : fallback.ttsAnnouncements,
    masterRemoteSync:
      typeof obj.masterRemoteSync === 'boolean'
        ? obj.masterRemoteSync
        : fallback.masterRemoteSync,
    backupRestore:
      typeof obj.backupRestore === 'boolean' ? obj.backupRestore : fallback.backupRestore,
    remoteControl:
      typeof obj.remoteControl === 'boolean' ? obj.remoteControl : fallback.remoteControl,
    weatherAlerts:
      typeof obj.weatherAlerts === 'boolean' ? obj.weatherAlerts : fallback.weatherAlerts,
    pbx: typeof obj.pbx === 'boolean' ? obj.pbx : (fallback.pbx ?? true),
    existingStackMode:
      typeof obj.existingStackMode === 'boolean'
        ? obj.existingStackMode
        : Boolean(fallback.existingStackMode),
  };
}

export function sanitizeSslProxyConfig(
  raw: unknown,
  fallback: SslProxyConfig = DEFAULT_SSL_PROXY_CONFIG
): SslProxyConfig {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const mode: SslProxyMode = obj.mode === 'ip' ? 'ip' : obj.mode === 'fqdn' ? 'fqdn' : fallback.mode;
  const normalizedHost =
    typeof obj.host === 'string' ? normalizeSslHostInput(mode, obj.host).slice(0, 253) : fallback.host;
  const rawEmail = typeof obj.email === 'string' ? obj.email.trim() : fallback.email;
  const email = rawEmail ? sanitizeEmail(rawEmail) : '';
  return {
    enabled: typeof obj.enabled === 'boolean' ? obj.enabled : fallback.enabled,
    mode,
    host: normalizedHost,
    email,
    httpRedirect:
      typeof obj.httpRedirect === 'boolean' ? obj.httpRedirect : fallback.httpRedirect,
    autoInstallCaddy:
      typeof obj.autoInstallCaddy === 'boolean'
        ? obj.autoInstallCaddy
        : fallback.autoInstallCaddy,
    lastAppliedAt:
      typeof obj.lastAppliedAt === 'string' ? obj.lastAppliedAt : fallback.lastAppliedAt,
    lastError: typeof obj.lastError === 'string' ? obj.lastError : fallback.lastError,
  };
}

export function sanitizeLandingPageConfig(
  raw: unknown,
  fallback: LandingPageConfig = DEFAULT_LANDING_PAGE_CONFIG
): LandingPageConfig {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const mode: LandingPageMode =
    obj.mode === 'personal' ? 'personal' : obj.mode === 'club' ? 'club' : fallback.mode;
  const defaultPublicView: PublicDefaultView =
    obj.defaultPublicView === 'info'
      ? 'info'
      : obj.defaultPublicView === 'dashboard'
      ? 'dashboard'
      : fallback.defaultPublicView;

  const rawDashDomain =
    typeof obj.dashboardDomain === 'string'
      ? normalizeSslHostInput('fqdn', obj.dashboardDomain).slice(0, 253)
      : fallback.dashboardDomain;
  const dashDomainCheck = rawDashDomain ? validateSslHost('fqdn', rawDashDomain) : null;
  const dashboardDomain = dashDomainCheck?.valid ? dashDomainCheck.host : '';

  const rawRefresh =
    typeof obj.refreshIntervalSec === 'number'
      ? Math.round(obj.refreshIntervalSec)
      : fallback.refreshIntervalSec;
  const refreshIntervalSec = Math.max(3, Math.min(30, Number.isFinite(rawRefresh) ? rawRefresh : 5));

  const infoBlocks: LandingInfoBlock[] = Array.isArray(obj.infoBlocks)
    ? obj.infoBlocks
        .filter((b): b is Record<string, unknown> => Boolean(b && typeof b === 'object'))
        .slice(0, 16)
        .map((b, idx) => ({
          id: cleanEntryId(b.id, 'info', idx),
          title: cleanText(b.title, 80),
          body: cleanMultiline(b.body, 2000),
        }))
        .filter((b) => b.title.length > 0 || b.body.length > 0)
    : fallback.infoBlocks;

  const repeaters: LandingRepeaterEntry[] = Array.isArray(obj.repeaters)
    ? obj.repeaters
        .filter((r): r is Record<string, unknown> => Boolean(r && typeof r === 'object'))
        .slice(0, 40)
        .map((r, idx) => ({
          id: cleanEntryId(r.id, 'rpt', idx),
          label: cleanText(r.label, 80),
          frequency: cleanText(r.frequency, 32),
          offset: cleanText(r.offset, 24),
          tone: cleanText(r.tone, 32),
          mode: cleanText(r.mode, 40),
          nodeNumber: cleanText(r.nodeNumber, 24),
          location: cleanText(r.location, 80),
          notes: cleanText(r.notes, 180),
        }))
    : fallback.repeaters;

  const nets: LandingNetEntry[] = Array.isArray(obj.nets)
    ? obj.nets
        .filter((n): n is Record<string, unknown> => Boolean(n && typeof n === 'object'))
        .slice(0, 30)
        .map((n, idx) => ({
          id: cleanEntryId(n.id, 'net', idx),
          name: cleanText(n.name, 80),
          schedule: cleanText(n.schedule, 80),
          frequencyOrNode: cleanText(n.frequencyOrNode, 64),
          netControl: cleanText(n.netControl, 48),
          notes: cleanText(n.notes, 180),
        }))
    : fallback.nets;

  const links: LandingLinkEntry[] = Array.isArray(obj.links)
    ? obj.links
        .filter((l): l is Record<string, unknown> => Boolean(l && typeof l === 'object'))
        .slice(0, 20)
        .map((l, idx) => ({
          id: cleanEntryId(l.id, 'lnk', idx),
          label: cleanText(l.label, 64),
          url: sanitizeHttpUrl(l.url),
          description: cleanText(l.description, 160),
        }))
        .filter((l) => l.label.length > 0 && l.url.length > 0)
    : fallback.links;

  return {
    enabled: typeof obj.enabled === 'boolean' ? obj.enabled : fallback.enabled,
    mode,
    defaultPublicView,
    dashboardEnabled:
      typeof obj.dashboardEnabled === 'boolean'
        ? obj.dashboardEnabled
        : fallback.dashboardEnabled,
    dashboardDomain,
    dashboardTitle: cleanText(obj.dashboardTitle, 100, fallback.dashboardTitle),
    dashboardBanner: cleanMultiline(obj.dashboardBanner, 400, fallback.dashboardBanner),
    showLiveBridges:
      typeof obj.showLiveBridges === 'boolean' ? obj.showLiveBridges : fallback.showLiveBridges,
    showLastHeard:
      typeof obj.showLastHeard === 'boolean' ? obj.showLastHeard : fallback.showLastHeard,
    showAslConnections:
      typeof obj.showAslConnections === 'boolean'
        ? obj.showAslConnections
        : fallback.showAslConnections,
    showReflectors:
      typeof obj.showReflectors === 'boolean' ? obj.showReflectors : fallback.showReflectors,
    publicAudioMonitorEnabled:
      typeof obj.publicAudioMonitorEnabled === 'boolean'
        ? obj.publicAudioMonitorEnabled
        : fallback.publicAudioMonitorEnabled,
    publicAudioMonitorBridgeIds: Array.isArray(obj.publicAudioMonitorBridgeIds)
      ? Array.from(
          new Set(
            obj.publicAudioMonitorBridgeIds
              .filter((id): id is string => typeof id === 'string')
              .map((id) => id.trim())
              .filter((id) => /^[a-zA-Z0-9_-]{1,64}$/.test(id))
          )
        ).slice(0, 32)
      : fallback.publicAudioMonitorBridgeIds,
    publicAudioMonitorTimeoutMin:
      typeof obj.publicAudioMonitorTimeoutMin === 'number' &&
      Number.isFinite(obj.publicAudioMonitorTimeoutMin)
        ? Math.max(1, Math.min(30, Math.round(obj.publicAudioMonitorTimeoutMin)))
        : fallback.publicAudioMonitorTimeoutMin,
    publicAudioMonitorMaxListeners:
      typeof obj.publicAudioMonitorMaxListeners === 'number' &&
      Number.isFinite(obj.publicAudioMonitorMaxListeners)
        ? Math.max(1, Math.min(25, Math.round(obj.publicAudioMonitorMaxListeners)))
        : fallback.publicAudioMonitorMaxListeners,
    publicAudioMonitorRequireName:
      typeof obj.publicAudioMonitorRequireName === 'boolean'
        ? obj.publicAudioMonitorRequireName
        : fallback.publicAudioMonitorRequireName,
    refreshIntervalSec,
    siteTitle: cleanText(obj.siteTitle, 100, fallback.siteTitle),
    callsign: cleanText(obj.callsign, 24, fallback.callsign).toUpperCase(),
    tagline: cleanText(obj.tagline, 160, fallback.tagline),
    location: cleanText(obj.location, 100, fallback.location),
    gridSquare: cleanText(obj.gridSquare, 12, fallback.gridSquare).toUpperCase(),
    aboutHeading: cleanText(obj.aboutHeading, 80, fallback.aboutHeading),
    aboutText: cleanMultiline(obj.aboutText, 2400, fallback.aboutText),
    meetingInfo: cleanText(obj.meetingInfo, 180, fallback.meetingInfo),
    contactEmail:
      typeof obj.contactEmail === 'string'
        ? obj.contactEmail.trim()
          ? sanitizeEmail(obj.contactEmail)
          : ''
        : fallback.contactEmail,
    websiteUrl:
      typeof obj.websiteUrl === 'string'
        ? obj.websiteUrl.trim()
          ? sanitizeHttpUrl(obj.websiteUrl)
          : ''
        : fallback.websiteUrl,
    showLiveStatus:
      typeof obj.showLiveStatus === 'boolean' ? obj.showLiveStatus : fallback.showLiveStatus,
    infoBlocks,
    repeaters,
    nets,
    links,
  };
}

export function formatRecommendedSslUrl(config: SslProxyConfig, localIp: string): string {
  const host = config.host.trim() || localIp || 'localhost';
  if (config.mode === 'ip' && host.includes(':') && !host.startsWith('[')) {
    return `https://[${host}]`;
  }
  return `https://${host}`;
}

export function sanitizeDemoServerConfig(
  raw: unknown,
  fallback: DemoServerConfig = DEFAULT_DEMO_SERVER_CONFIG
): { config: DemoServerConfig; error?: string } {
  const src = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const enabled = typeof src.enabled === 'boolean' ? src.enabled : fallback.enabled;

  const parsedPort =
    typeof src.port === 'number'
      ? Math.round(src.port)
      : typeof src.port === 'string' && /^\d+$/.test(src.port.trim())
      ? Number.parseInt(src.port.trim(), 10)
      : fallback.port;

  let error: string | undefined;
  let port = fallback.port;
  if (Number.isInteger(parsedPort) && parsedPort >= 1024 && parsedPort <= 65535) {
    port = parsedPort;
  } else {
    error = 'Demo Server port must be an integer between 1024 and 65535.';
  }

  const bindHost: DemoServerBindHost =
    src.bindHost === '127.0.0.1' || src.bindHost === '0.0.0.0'
      ? src.bindHost
      : fallback.bindHost;

  const runAsUser: DemoServerRunUser =
    src.runAsUser === 'www-data' || src.runAsUser === 'nobody'
      ? src.runAsUser
      : fallback.runAsUser;

  const rawDomain = typeof src.domain === 'string' ? src.domain.trim() : fallback.domain;
  let domain = '';
  if (rawDomain) {
    const check = validateSslHost('fqdn', rawDomain);
    if (!check.valid) {
      error = error ?? check.error ?? 'Enter a valid FQDN (for example, demo.k1abc.org) or leave blank.';
    } else {
      domain = check.host;
    }
  }

  const openFirewallPort =
    typeof src.openFirewallPort === 'boolean'
      ? src.openFirewallPort
      : fallback.openFirewallPort;

  return {
    config: {
      enabled,
      port,
      bindHost,
      domain,
      runAsUser,
      openFirewallPort,
      lastAppliedAt: fallback.lastAppliedAt,
      lastError: fallback.lastError,
    },
    error,
  };
}

export function formatDemoServerUrl(
  config: DemoServerConfig,
  localIp: string,
  caddyEnabled: boolean
): string {
  const domainCheck = config.domain ? validateSslHost('fqdn', config.domain) : null;
  if (domainCheck?.valid && caddyEnabled) {
    return `https://${domainCheck.host}`;
  }
  const safeIp = localIp && localIp !== '0.0.0.0' ? localIp : '127.0.0.1';
  const host = config.bindHost === '127.0.0.1' ? '127.0.0.1' : safeIp;
  return `http://${host}:${config.port}`;
}

export function generateDemoServerUnit(config: DemoServerConfig, appDir: string): string {
  const safeDir = appDir
    .replace(/[\r\n\x00-\x1f\x7f"'`$&;|<>]/g, '')
    .trim();
  const resolvedDir = safeDir.startsWith('/') ? safeDir : '/opt/dvswitch-webgui';
  const safePort =
    Number.isInteger(config.port) && config.port >= 1024 && config.port <= 65535
      ? config.port
      : 8085;
  const safeBind = config.bindHost === '127.0.0.1' ? '127.0.0.1' : '0.0.0.0';
  const safeUser: DemoServerRunUser = config.runAsUser === 'nobody' ? 'nobody' : 'www-data';

  return `[Unit]
Description=DVSwitch Console — Read-Only Live Demo Sandbox
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=${safeUser}
WorkingDirectory=${resolvedDir}
Environment=NODE_ENV=production
Environment=DEMO_MODE=true
Environment=PORT=${safePort}
Environment=HOST=${safeBind}
Environment=DVSWITCH_HTTPS_ENABLED=false
ExecStart=${resolvedDir}/node_modules/.bin/tsx ${resolvedDir}/server.ts
Restart=on-failure
RestartSec=5
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
PrivateTmp=true
CapabilityBoundingSet=

[Install]
WantedBy=multi-user.target
`;
}

export function generateDemoCaddyBlock(config: DemoServerConfig): string {
  const safePort =
    Number.isInteger(config.port) && config.port >= 1024 && config.port <= 65535
      ? config.port
      : 8085;
  const domainCheck = config.domain ? validateSslHost('fqdn', config.domain) : null;
  const targetDomain = domainCheck?.valid ? domainCheck.host : 'demo.example.org';
  return [
    '# Dedicated Read-Only Live Demo Server (automatic Let\'s Encrypt HTTPS on port 443)',
    `${targetDomain} {`,
    '  encode zstd gzip',
    `  reverse_proxy 127.0.0.1:${safePort} {`,
    '    header_up X-Forwarded-Proto {scheme}',
    '    flush_interval -1',
    '  }',
    '}',
  ].join('\n');
}

export function generateDemoManualCommands(config: DemoServerConfig): string {
  const cmds = [
    '# 1. Save the unit file above to /etc/systemd/system/dvswitch-webgui-demo.service',
    'sudo systemctl daemon-reload',
    'sudo systemctl enable --now dvswitch-webgui-demo.service',
    'sudo systemctl status dvswitch-webgui-demo.service --no-pager',
  ];
  if (config.openFirewallPort && config.bindHost === '0.0.0.0') {
    cmds.push(`sudo ufw allow ${config.port}/tcp comment "DVSwitch Live Demo"`);
  }
  return cmds.join('\n');
}

export interface DemoCaddyTarget {
  domain: string;
  port: number;
}

export function generateCaddyfile(
  config: SslProxyConfig,
  backendPort: number,
  extraDashboardFqdn?: string,
  demoTarget?: DemoCaddyTarget | null
): string {
  const safePort =
    Number.isInteger(backendPort) && backendPort >= 1 && backendPort <= 65535 ? backendPort : 3000;
  const hostCheck = validateSslHost(config.mode, config.host);
  const host = hostCheck.valid
    ? hostCheck.host
    : config.mode === 'fqdn'
    ? 'repeater.example.org'
    : '192.168.1.50';
  const safeEmail = sanitizeEmail(config.email);
  const formattedHost =
    config.mode === 'ip' && host.includes(':') ? `[${host}]` : host;

  const extraCheck = extraDashboardFqdn ? validateSslHost('fqdn', extraDashboardFqdn) : null;
  const extraDomain =
    extraCheck?.valid && extraCheck.host.toLowerCase() !== host.toLowerCase()
      ? extraCheck.host
      : '';

  const demoCheck = demoTarget?.domain ? validateSslHost('fqdn', demoTarget.domain) : null;
  const demoDomain =
    demoCheck?.valid &&
    demoCheck.host.toLowerCase() !== host.toLowerCase() &&
    demoCheck.host.toLowerCase() !== extraDomain.toLowerCase()
      ? demoCheck.host
      : '';
  const demoPort =
    demoTarget && Number.isInteger(demoTarget.port) && demoTarget.port >= 1024 && demoTarget.port <= 65535
      ? demoTarget.port
      : 8085;

  const lines: string[] = [
    '# Managed by Modular Amateur Radio Console — Module 1.a (Standard Port 443 HTTPS)',
    '# Reverse-proxies clean URLs (no port number) to the local WebUI backend.',
  ];

  const globalLines: string[] = [];
  if ((config.mode === 'fqdn' || extraDomain || demoDomain) && safeEmail) {
    globalLines.push(`  email ${safeEmail}`);
  }
  if (!config.httpRedirect) {
    globalLines.push('  auto_https disable_redirects');
  }
  if (globalLines.length > 0) {
    lines.push('{', ...globalLines, '}', '');
  }

  if (config.mode === 'fqdn') {
    lines.push(
      `${formattedHost} {`,
      '  encode zstd gzip',
      `  reverse_proxy 127.0.0.1:${safePort} {`,
      '    header_up X-Forwarded-Proto {scheme}',
      '    flush_interval -1',
      '  }',
      '}'
    );
  } else {
    lines.push(
      `https://${formattedHost} {`,
      '  tls internal',
      '  encode zstd gzip',
      `  reverse_proxy 127.0.0.1:${safePort} {`,
      '    header_up X-Forwarded-Proto {scheme}',
      '    flush_interval -1',
      '  }',
      '}'
    );
    if (config.httpRedirect) {
      lines.push(
        '',
        `http://${formattedHost} {`,
        '  redir https://{host}{uri} permanent',
        '}'
      );
    }
  }

  if (extraDomain) {
    lines.push(
      '',
      '# Dedicated Public Dashboard FQDN (automatic Let\'s Encrypt HTTPS on port 443)',
      `${extraDomain} {`,
      '  encode zstd gzip',
      `  reverse_proxy 127.0.0.1:${safePort} {`,
      '    header_up X-Forwarded-Proto {scheme}',
      '    flush_interval -1',
      '  }',
      '}'
    );
  }

  if (demoDomain) {
    lines.push(
      '',
      '# Dedicated Read-Only Live Demo Server (automatic Let\'s Encrypt HTTPS on port 443)',
      `${demoDomain} {`,
      '  encode zstd gzip',
      `  reverse_proxy 127.0.0.1:${demoPort} {`,
      '    header_up X-Forwarded-Proto {scheme}',
      '    flush_interval -1',
      '  }',
      '}'
    );
  }

  lines.push('', '# Managed Caddy / Reverse Proxy & Public Websites', 'import /etc/caddy/sites-enabled/*');

  return `${lines.join('\n')}\n`;
}

async function detectListeningPorts80And443(): Promise<SslPortListener[]> {
  try {
    const { stdout } = await execFileAsync('ss', ['-tlnp'], {
      timeout: 4000,
      maxBuffer: 512 * 1024,
    });
    const listeners: SslPortListener[] = [];
    const seen = new Set<string>();
    for (const rawLine of stdout.split('\n')) {
      const line = rawLine.trim();
      if (!line || line.startsWith('State')) continue;
      const parts = line.split(/\s+/);
      if (parts.length < 4) continue;
      const localAddr = parts[3] ?? '';
      const portMatch = localAddr.match(/:(\d+)$/);
      if (!portMatch) continue;
      const port = Number(portMatch[1]);
      if (port !== 80 && port !== 443) continue;
      const procMatch = line.match(/users:\(\("([^"]+)"/);
      const processName = procMatch ? procMatch[1] : 'unknown';
      const key = `${port}:${processName}:${localAddr}`;
      if (seen.has(key)) continue;
      seen.add(key);
      listeners.push({
        port,
        process: processName,
        address: localAddr,
        isCaddy: processName.toLowerCase() === 'caddy',
      });
    }
    return listeners;
  } catch {
    return [];
  }
}

async function queryCaddyServiceStatus(
  caddyInstalled: boolean
): Promise<'running' | 'stopped' | 'not-installed' | 'unknown'> {
  if (!caddyInstalled) return 'not-installed';
  try {
    const { stdout } = await execFileAsync('systemctl', ['is-active', 'caddy.service'], {
      timeout: 3000,
    });
    const status = stdout.trim();
    if (status === 'active') return 'running';
    return 'stopped';
  } catch (err: unknown) {
    const out =
      err && typeof err === 'object' && 'stdout' in err
        ? String((err as { stdout?: unknown }).stdout ?? '').trim()
        : '';
    if (out === 'inactive' || out === 'failed' || out === 'deactivating') {
      return 'stopped';
    }
    return 'unknown';
  }
}

export async function detectHostModules(
  isLiveMode: boolean,
  localIp: string,
  backendPort: number
): Promise<HostModulesDetection> {
  if (!isLiveMode) {
    return {
      mode: 'workbench',
      asl3Installed: false,
      dvswitchAnalogBridgeInstalled: false,
      dvswitchMmdvmBridgeInstalled: false,
      dvswitchReflectorsInstalled: false,
      piperInstalled: false,
      kokoroInstalled: false,
      caddyInstalled: false,
      caddyServiceStatus: 'not-installed',
      portConflicts: [],
      localIp,
      backendPort,
    };
  }

  const asl3Installed =
    fs.existsSync('/etc/asterisk/rpt.conf') || fs.existsSync('/usr/sbin/asterisk');
  const dvswitchAnalogBridgeInstalled = fs.existsSync('/opt/Analog_Bridge/Analog_Bridge');
  const dvswitchMmdvmBridgeInstalled = fs.existsSync('/opt/MMDVM_Bridge/MMDVM_Bridge');
  const dvswitchReflectorsInstalled =
    fs.existsSync('/usr/local/bin/YSFReflector') ||
    fs.existsSync('/opt/YSFReflector/YSFReflector') ||
    fs.existsSync('/opt/P25Reflector/P25Reflector') ||
    fs.existsSync('/opt/NXDNReflector/NXDNReflector');
  const piperInstalled =
    fs.existsSync('/usr/local/bin/piper') ||
    fs.existsSync('/usr/bin/piper') ||
    fs.existsSync('/opt/piper/piper');
  const kokoroInstalled =
    fs.existsSync('/opt/kokoro/venv/bin/python') &&
    fs.existsSync('/opt/kokoro/kokoro-v1.0.onnx');
  const caddyInstalled =
    fs.existsSync('/usr/bin/caddy') || fs.existsSync('/usr/local/bin/caddy');

  const [caddyServiceStatus, portConflicts] = await Promise.all([
    queryCaddyServiceStatus(caddyInstalled),
    detectListeningPorts80And443(),
  ]);

  return {
    mode: 'live-debian',
    asl3Installed,
    dvswitchAnalogBridgeInstalled,
    dvswitchMmdvmBridgeInstalled,
    dvswitchReflectorsInstalled,
    piperInstalled,
    kokoroInstalled,
    caddyInstalled,
    caddyServiceStatus,
    portConflicts,
    localIp,
    backendPort,
  };
}

export async function applyCaddySslConfig(
  config: SslProxyConfig,
  isLiveMode: boolean,
  localIp: string,
  backendPort: number,
  extraDashboardFqdn?: string,
  demoTarget?: DemoCaddyTarget | null
): Promise<SslCaddyApplyResult> {
  const hostValidation = validateSslHost(config.mode, config.host);
  if (!hostValidation.valid) {
    return {
      ok: false,
      mode: isLiveMode ? 'live-debian' : 'workbench',
      config,
      caddyfile: generateCaddyfile(config, backendPort, extraDashboardFqdn, demoTarget),
      recommendedUrl: formatRecommendedSslUrl(config, localIp),
      message: hostValidation.error ?? 'Invalid host configuration.',
      steps: [],
      error: hostValidation.error,
    };
  }

  const normalizedConfig: SslProxyConfig = {
    ...config,
    enabled: true,
    host: hostValidation.host,
    email: sanitizeEmail(config.email),
  };

  const caddyfile = generateCaddyfile(normalizedConfig, backendPort, extraDashboardFqdn, demoTarget);
  const recommendedUrl = formatRecommendedSslUrl(normalizedConfig, localIp);
  const steps: string[] = [];

  if (!isLiveMode) {
    steps.push('Validated SSL host and generated /etc/caddy/Caddyfile preview.');
    steps.push('Workbench mode: skipped live Debian apt/systemctl execution.');
    return {
      ok: true,
      mode: 'workbench',
      config: {
        ...normalizedConfig,
        lastAppliedAt: new Date().toISOString(),
        lastError: null,
      },
      caddyfile,
      recommendedUrl,
      message: `Saved port-443 SSL configuration (${recommendedUrl}) and generated Caddyfile preview.`,
      steps,
    };
  }

  const listeners = await detectListeningPorts80And443();
  const nonCaddyBlockers = listeners.filter((l) => !l.isCaddy);
  if (nonCaddyBlockers.length > 0) {
    const summary = nonCaddyBlockers
      .map((b) => `port ${b.port} (${b.process})`)
      .join(', ');
    const errMsg = `Port conflict detected: ${summary} is already listening. Stop or move that service off ports 80/443 before enabling Caddy SSL.`;
    return {
      ok: false,
      mode: 'live-debian',
      config: { ...normalizedConfig, lastError: errMsg },
      caddyfile,
      recommendedUrl,
      message: errMsg,
      steps,
      error: errMsg,
    };
  }

  const caddyBinary = fs.existsSync('/usr/bin/caddy')
    ? '/usr/bin/caddy'
    : fs.existsSync('/usr/local/bin/caddy')
    ? '/usr/local/bin/caddy'
    : null;

  let resolvedCaddyBin = caddyBinary;

  if (!resolvedCaddyBin) {
    if (!normalizedConfig.autoInstallCaddy) {
      const errMsg =
        'Caddy is not installed on this host. Enable "Auto-install Caddy" or run: sudo apt-get install -y caddy';
      return {
        ok: false,
        mode: 'live-debian',
        config: { ...normalizedConfig, lastError: errMsg },
        caddyfile,
        recommendedUrl,
        message: errMsg,
        steps,
        error: errMsg,
      };
    }
    try {
      steps.push('Updating apt package index...');
      await execFileAsync('apt-get', ['update'], {
        timeout: 60_000,
        env: { ...process.env, DEBIAN_FRONTEND: 'noninteractive' },
      });
      steps.push('Installing caddy from Debian repositories...');
      await execFileAsync('apt-get', ['install', '-y', 'caddy'], {
        timeout: 180_000,
        env: { ...process.env, DEBIAN_FRONTEND: 'noninteractive' },
      });
      resolvedCaddyBin = fs.existsSync('/usr/bin/caddy')
        ? '/usr/bin/caddy'
        : '/usr/local/bin/caddy';
      steps.push('Installed caddy successfully.');
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'apt-get install caddy failed';
      return {
        ok: false,
        mode: 'live-debian',
        config: { ...normalizedConfig, lastError: msg },
        caddyfile,
        recommendedUrl,
        message: `Failed to install Caddy: ${msg}`,
        steps,
        error: msg,
      };
    }
  }

  const caddyfilePath = '/etc/caddy/Caddyfile';
  let backupPath: string | null = null;
  try {
    fs.mkdirSync('/etc/caddy', { recursive: true });
    if (fs.existsSync(caddyfilePath)) {
      backupPath = `${caddyfilePath}.bak.${Date.now()}`;
      fs.copyFileSync(caddyfilePath, backupPath);
      steps.push(`Backed up existing Caddyfile to ${backupPath}.`);
    }
    fs.writeFileSync(caddyfilePath, caddyfile, { encoding: 'utf8', mode: 0o644 });
    steps.push('Wrote /etc/caddy/Caddyfile.');

    await execFileAsync(resolvedCaddyBin, ['validate', '--config', caddyfilePath], {
      timeout: 15_000,
    });
    steps.push('Validated Caddyfile syntax.');

    await execFileAsync('systemctl', ['enable', 'caddy.service'], { timeout: 15_000 });
    await execFileAsync('systemctl', ['restart', 'caddy.service'], { timeout: 20_000 });
    steps.push('Enabled and restarted caddy.service on ports 80/443.');

    if (fs.existsSync('/usr/sbin/ufw')) {
      try {
        await execFileAsync('/usr/sbin/ufw', ['allow', '80/tcp'], { timeout: 10_000 });
        await execFileAsync('/usr/sbin/ufw', ['allow', '443/tcp'], { timeout: 10_000 });
        steps.push('Allowed TCP 80 and 443 in UFW.');
      } catch {
        // Non-fatal if UFW is disabled
      }
    }

    return {
      ok: true,
      mode: 'live-debian',
      config: {
        ...normalizedConfig,
        lastAppliedAt: new Date().toISOString(),
        lastError: null,
      },
      caddyfile,
      recommendedUrl,
      message: `Caddy SSL is active on port 443. Open ${recommendedUrl} (no port required).`,
      steps,
    };
  } catch (err: unknown) {
    if (backupPath && fs.existsSync(backupPath)) {
      try {
        fs.copyFileSync(backupPath, caddyfilePath);
        steps.push('Restored previous Caddyfile after error.');
      } catch {
        // ignore restore error
      }
    }
    const msg = err instanceof Error ? err.message : 'Failed to apply Caddy configuration';
    return {
      ok: false,
      mode: 'live-debian',
      config: { ...normalizedConfig, lastError: msg },
      caddyfile,
      recommendedUrl,
      message: `Caddy configuration failed: ${msg}`,
      steps,
      error: msg,
    };
  }
}

export function buildPublicLandingPayload(params: {
  modules: EnabledModulesConfig;
  landingPage: LandingPageConfig;
  station: StationIdentity;
  allstar: AllStarConfig;
  bridges: BridgeConfig[];
  reflectors: ReflectorInstance[];
  needsSetup: boolean;
  demoMode?: boolean;
  demoServer?: DemoServerConfig;
  localIp?: string;
}): PublicLandingResponse {
  const {
    modules,
    landingPage,
    station,
    allstar,
    bridges,
    reflectors,
    needsSetup,
    demoMode,
    demoServer,
    localIp,
  } = params;
  const enabled = Boolean(modules.landingPage && landingPage.enabled);

  // Merge safe station fallbacks ONLY for public identity fields (never secrets/passwords)
  const resolvedLanding: LandingPageConfig = {
    ...landingPage,
    enabled,
    siteTitle:
      landingPage.siteTitle.trim() ||
      (station.clubName ?? '').trim() ||
      (station.callsign ?? '').trim() ||
      (landingPage.mode === 'club' ? 'Amateur Radio Club' : 'Amateur Radio Station'),
    callsign: landingPage.callsign.trim() || (station.callsign ?? '').trim().toUpperCase(),
    location: landingPage.location.trim() || (station.location ?? '').trim(),
    gridSquare: landingPage.gridSquare.trim() || (station.gridSquare ?? '').trim().toUpperCase(),
  };

  let liveSummary: PublicLandingLiveSummary | null = null;
  if (enabled && landingPage.showLiveStatus) {
    const aslNodesList = (allstar.nodes ?? [])
      .filter((n) => n.nodeNumber.trim().length > 0)
      .map((n) => ({
        nodeNumber: n.nodeNumber.trim(),
        label: (n.label ?? '').trim() || `Node ${n.nodeNumber.trim()}`,
      }));
    if (aslNodesList.length === 0 && allstar.nodeNumber.trim()) {
      aslNodesList.push({
        nodeNumber: allstar.nodeNumber.trim(),
        label: `Node ${allstar.nodeNumber.trim()}`,
      });
    }

    const enabledBridges = bridges.filter((b) => b.enabled !== false);
    const bridgeModes = Array.from(
      new Set(enabledBridges.map((b) => b.mode).filter(Boolean))
    );

    const publicReflectors = reflectors
      .filter((r) => r.label.trim().length > 0)
      .map((r) => ({
        label: r.label,
        type: r.type,
        port: r.port,
      }));

    liveSummary = {
      aslNodeCount: aslNodesList.length,
      aslNodes: aslNodesList.slice(0, 12),
      bridgeCount: enabledBridges.length,
      bridgeModes,
      reflectorCount: publicReflectors.length,
      reflectors: publicReflectors.slice(0, 12),
    };
  }

  let liveDemoUrl: string | null = null;
  let liveDemoPort: number | null = null;
  if (!demoMode && demoServer?.enabled) {
    const domainCheck = demoServer.domain ? validateSslHost('fqdn', demoServer.domain) : null;
    if (domainCheck?.valid) {
      liveDemoUrl = `https://${domainCheck.host}`;
    } else if (
      Number.isInteger(demoServer.port) &&
      demoServer.port >= 1024 &&
      demoServer.port <= 65535
    ) {
      liveDemoPort = demoServer.port;
      const safeHost =
        demoServer.bindHost === '127.0.0.1'
          ? '127.0.0.1'
          : localIp && localIp !== '0.0.0.0'
          ? localIp
          : '127.0.0.1';
      liveDemoUrl = `http://${safeHost}:${demoServer.port}`;
    }
  }

  return {
    enabled,
    landing: resolvedLanding,
    needsSetup,
    demoMode: Boolean(demoMode),
    liveDemoUrl,
    liveDemoPort,
    liveSummary,
  };
}
