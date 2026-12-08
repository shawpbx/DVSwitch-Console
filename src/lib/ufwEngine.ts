import fs from 'node:fs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type {
  AllStarConfig,
  AnalogReflectorConfig,
  BridgeConfig,
  EnabledModulesConfig,
  InstallerOptions,
  PbxConfig,
  ReflectorInstance,
  SslProxyConfig,
  UfwActionResult,
  UfwActiveRule,
  UfwExpectedRule,
  UfwProto,
  UfwStatusResponse,
} from '../types/dvswitch';
import { isLocalAslBridge } from './generators';

const execFileAsync = promisify(execFile);

export interface UfwStateInput {
  modules: EnabledModulesConfig;
  sslProxy: SslProxyConfig;
  installer: InstallerOptions;
  allstar: AllStarConfig;
  bridges: BridgeConfig[];
  reflectors: ReflectorInstance[];
  analogReflector: AnalogReflectorConfig;
  pbx?: PbxConfig | null;
}

const PORT_SPEC_REGEX = /^(\d{1,5})(?::(\d{1,5}))?$/;
const IPV4_CIDR_REGEX =
  /^(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)(?:\/(?:3[0-2]|[12]?\d))?$/;

export function validateUfwPortSpec(raw: unknown): string | null {
  if (typeof raw !== 'string' && typeof raw !== 'number') return null;
  const trimmed = String(raw).trim();
  const match = trimmed.match(PORT_SPEC_REGEX);
  if (!match) return null;
  const start = Number(match[1]);
  if (!Number.isInteger(start) || start < 1 || start > 65535) return null;
  if (match[2] !== undefined) {
    const end = Number(match[2]);
    if (!Number.isInteger(end) || end < 1 || end > 65535 || end <= start) return null;
    return `${start}:${end}`;
  }
  return String(start);
}

export function validateUfwProto(raw: unknown): UfwProto | null {
  if (raw === 'tcp' || raw === 'udp') return raw;
  return null;
}

export function validateUfwFrom(raw: unknown): string | null {
  if (raw === undefined || raw === null) return 'any';
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.toLowerCase() === 'any' || trimmed.toLowerCase() === 'anywhere') {
    return 'any';
  }
  if (!IPV4_CIDR_REGEX.test(trimmed)) return null;
  return trimmed;
}

export function sanitizeUfwComment(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/[^A-Za-z0-9 _.:/-]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60);
}

export function detectHostSshPorts(isLive: boolean): number[] {
  const ports = new Set<number>();
  if (isLive) {
    const configPaths: string[] = ['/etc/ssh/sshd_config'];
    try {
      if (fs.existsSync('/etc/ssh/sshd_config.d')) {
        for (const entry of fs.readdirSync('/etc/ssh/sshd_config.d')) {
          if (entry.endsWith('.conf')) {
            configPaths.push(`/etc/ssh/sshd_config.d/${entry}`);
          }
        }
      }
    } catch {
      // Non-fatal
    }
    for (const cfgPath of configPaths) {
      try {
        if (!fs.existsSync(cfgPath)) continue;
        const text = fs.readFileSync(cfgPath, 'utf8');
        for (const line of text.split(/\r?\n/)) {
          const m = line.match(/^\s*Port\s+(\d{1,5})\b/i);
          if (m) {
            const p = Number(m[1]);
            if (Number.isInteger(p) && p >= 1 && p <= 65535) {
              ports.add(p);
            }
          }
        }
      } catch {
        // Non-fatal
      }
    }
  }
  if (ports.size === 0) {
    ports.add(22);
  }
  return Array.from(ports).sort((a, b) => a - b);
}

function findUfwBinary(): string | null {
  for (const candidate of ['/usr/sbin/ufw', '/sbin/ufw', '/usr/bin/ufw']) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

export function parseUfwNumberedOutput(stdout: string): UfwActiveRule[] {
  const rules: UfwActiveRule[] = [];
  for (const rawLine of stdout.split(/\r?\n/)) {
    const match = rawLine.match(/^\[\s*(\d+)\]\s+(.+)$/);
    if (!match) continue;
    const num = Number(match[1]);
    let rest = match[2].trim();
    let comment = '';
    const commentIdx = rest.indexOf('#');
    if (commentIdx >= 0) {
      comment = rest.slice(commentIdx + 1).trim();
      rest = rest.slice(0, commentIdx).trim();
    }
    const cols = rest.split(/\s{2,}/).map((c) => c.trim()).filter(Boolean);
    const to = cols[0] ?? rest;
    const action = cols[1] ?? '';
    const from = cols[2] ?? 'Anywhere';
    const isV6 = to.includes('(v6)') || from.includes('(v6)');
    rules.push({
      num,
      to,
      action,
      from,
      comment,
      raw: rawLine.trim(),
      isV6,
    });
  }
  return rules;
}

function parseUfwVerboseMeta(stdout: string): {
  active: boolean;
  defaultIncoming: string;
  defaultOutgoing: string;
} {
  const statusMatch = stdout.match(/^Status:\s*(\S+)/im);
  const active = statusMatch ? statusMatch[1].toLowerCase() === 'active' : false;
  let defaultIncoming = 'deny (incoming)';
  let defaultOutgoing = 'allow (outgoing)';
  const defMatch = stdout.match(/^Default:\s*(.+)$/im);
  if (defMatch) {
    const parts = defMatch[1].split(',').map((p) => p.trim());
    const inc = parts.find((p) => p.toLowerCase().includes('incoming'));
    const out = parts.find((p) => p.toLowerCase().includes('outgoing'));
    if (inc) defaultIncoming = inc;
    if (out) defaultOutgoing = out;
  }
  return { active, defaultIncoming, defaultOutgoing };
}

function normalizeRuleToSpec(toField: string): {
  portSpec: string;
  proto: UfwProto | 'any';
} | null {
  const cleaned = toField.replace(/\(v6\)/gi, '').trim().toLowerCase();
  // Named UFW app / service profiles
  if (cleaned === 'openssh' || cleaned === 'ssh') {
    return { portSpec: '22', proto: 'tcp' };
  }
  if (cleaned === 'http' || cleaned === 'www') {
    return { portSpec: '80', proto: 'tcp' };
  }
  if (cleaned === 'https') {
    return { portSpec: '443', proto: 'tcp' };
  }
  if (cleaned === 'www full' || cleaned === 'caddy') {
    return { portSpec: '80', proto: 'tcp' };
  }
  const m = cleaned.match(/^(\d{1,5}(?::\d{1,5})?)(?:\/(tcp|udp))?$/);
  if (!m) return null;
  return {
    portSpec: m[1],
    proto: (m[2] as UfwProto | undefined) ?? 'any',
  };
}

function portSpecCovers(existingSpec: string, targetSpec: string): boolean {
  if (existingSpec === targetSpec) return true;
  const parseRange = (s: string): [number, number] | null => {
    const parts = s.split(':').map(Number);
    if (parts.length === 1 && Number.isInteger(parts[0])) return [parts[0], parts[0]];
    if (parts.length === 2 && Number.isInteger(parts[0]) && Number.isInteger(parts[1])) {
      return [parts[0], parts[1]];
    }
    return null;
  };
  const ex = parseRange(existingSpec);
  const tg = parseRange(targetSpec);
  if (!ex || !tg) return false;
  return ex[0] <= tg[0] && ex[1] >= tg[1];
}

function findMatchingAllowRule(
  activeRules: UfwActiveRule[],
  portSpec: string,
  proto: UfwProto
): UfwActiveRule | null {
  for (const rule of activeRules) {
    if (rule.isV6) continue;
    if (!/\b(ALLOW|LIMIT)\b/i.test(rule.action)) continue;
    if (/\bOUT\b/i.test(rule.action)) continue;
    const norm = normalizeRuleToSpec(rule.to);
    if (!norm) continue;
    if (norm.proto !== 'any' && norm.proto !== proto) continue;
    if (portSpecCovers(norm.portSpec, portSpec)) {
      return rule;
    }
  }
  return null;
}

export function computeExpectedUfwRules(
  input: UfwStateInput,
  sshPorts: number[],
  activeRules: UfwActiveRule[]
): UfwExpectedRule[] {
  const drafts: Array<Omit<UfwExpectedRule, 'id' | 'status' | 'matchedRuleNum'>> = [];
  const seen = new Set<string>();

  const pushRule = (rule: Omit<UfwExpectedRule, 'id' | 'status' | 'matchedRuleNum'>) => {
    const key = `${rule.portSpec}/${rule.proto}`;
    if (seen.has(key)) return;
    seen.add(key);
    drafts.push(rule);
  };

  // 1. Always protect SSH first so UFW never locks out the operator
  for (const sshPort of sshPorts) {
    pushRule({
      portSpec: String(sshPort),
      proto: 'tcp',
      service: 'SSH Remote Access',
      category: 'system',
      reason: 'Required to prevent SSH lockout when UFW is enabled',
      comment: 'SSH',
      protected: true,
    });
  }

  // 2. Module 1.a Caddy Port-443 HTTPS (No Port) + Public Dashboard Domain
  if (input.modules.webuiSsl || input.sslProxy.enabled) {
    pushRule({
      portSpec: '80',
      proto: 'tcp',
      service: 'Caddy HTTP / ACME',
      category: 'webui',
      reason: 'HTTP-to-HTTPS redirect and Let’s Encrypt certificate renewal',
      comment: 'Caddy HTTP Redirect',
    });
    pushRule({
      portSpec: '443',
      proto: 'tcp',
      service: 'Caddy HTTPS (Port 443)',
      category: 'webui',
      reason: 'Standard HTTPS access to Console & Public Dashboard (no port in URL)',
      comment: 'Caddy HTTPS Console',
    });
  }

  // 3. Local WebGUI Backend HTTP / HTTPS Ports
  const webGuiPort = Number(input.installer.webGuiPort) || 8081;
  if (webGuiPort >= 1 && webGuiPort <= 65535 && webGuiPort !== 80 && webGuiPort !== 443) {
    pushRule({
      portSpec: String(webGuiPort),
      proto: 'tcp',
      service: 'DVSwitch WebGUI HTTP',
      category: 'webui',
      reason: 'Direct HTTP access to the DVSwitch WebGUI console',
      comment: 'DVSwitch WebGUI HTTP',
    });
  }
  const webGuiHttpsPort = Number(input.installer.webGuiHttpsPort) || 8443;
  if (
    input.installer.webGuiHttpsEnabled !== false &&
    webGuiHttpsPort >= 1 &&
    webGuiHttpsPort <= 65535 &&
    webGuiHttpsPort !== webGuiPort &&
    webGuiHttpsPort !== 443
  ) {
    pushRule({
      portSpec: String(webGuiHttpsPort),
      proto: 'tcp',
      service: 'DVSwitch WebGUI HTTPS',
      category: 'webui',
      reason: 'Direct HTTPS access (required for browser mic & PTT without Caddy)',
      comment: 'DVSwitch WebGUI HTTPS',
    });
  }

  // 4. AllStarLink 3 (IAX2 + EchoLink)
  if (input.modules.asl3 || input.installer.installLocalAllStarLink) {
    const iaxPort = Number(input.allstar.iaxPort || input.installer.aslIaxPort) || 4569;
    if (iaxPort >= 1 && iaxPort <= 65535) {
      pushRule({
        portSpec: String(iaxPort),
        proto: 'udp',
        service: 'AllStarLink 3 IAX2',
        category: 'asl3',
        reason: 'Inbound/outbound AllStarLink 3 node linking (iax.conf bindport)',
        comment: 'AllStarLink 3 IAX2',
      });
    }
    if (input.allstar.echolink?.enabled) {
      pushRule({
        portSpec: '5198:5199',
        proto: 'udp',
        service: 'EchoLink RTP/RTCP',
        category: 'asl3',
        reason: 'EchoLink audio & control streams (chan_echolink.so)',
        comment: 'EchoLink RTP/RTCP',
      });
      pushRule({
        portSpec: '5200',
        proto: 'tcp',
        service: 'EchoLink Directory',
        category: 'asl3',
        reason: 'EchoLink station directory connection',
        comment: 'EchoLink Directory',
      });
    }
  }

  // 5. Enabled DVSwitch Bridges (External Remote ASL USRP ports + Digital Master UDP)
  if (input.modules.dvswitchAnalogBridges) {
    for (const bridge of input.bridges) {
      if (!bridge.enabled) continue;
      if (!isLocalAslBridge(bridge)) {
        if (bridge.usrpRxPort >= 1 && bridge.usrpRxPort <= 65535) {
          pushRule({
            portSpec: String(bridge.usrpRxPort),
            proto: 'udp',
            service: `Remote ASL USRP RX (${bridge.name})`,
            category: 'dvswitch',
            reason: `USRP audio from remote AllStarLink host ${bridge.usrpHost || ''}`.trim(),
            comment: sanitizeUfwComment(`USRP RX ${bridge.name}`) || 'DVSwitch USRP RX',
          });
        }
        if (bridge.usrpTxPort >= 1 && bridge.usrpTxPort <= 65535) {
          pushRule({
            portSpec: String(bridge.usrpTxPort),
            proto: 'udp',
            service: `Remote ASL USRP TX (${bridge.name})`,
            category: 'dvswitch',
            reason: `USRP audio to remote AllStarLink host ${bridge.usrpHost || ''}`.trim(),
            comment: sanitizeUfwComment(`USRP TX ${bridge.name}`) || 'DVSwitch USRP TX',
          });
        }
      }
    }
  }

  // 6. Hosted DVReflectors (YSF / P25 / NXDN)
  if (input.modules.dvswitchReflectors) {
    for (const ref of input.reflectors) {
      if (!ref.port || ref.port < 1 || ref.port > 65535) continue;
      pushRule({
        portSpec: String(ref.port),
        proto: 'udp',
        service: `${ref.type}Reflector (${ref.label || ref.slug})`,
        category: 'reflectors',
        reason: `Inbound client hotspots & bridges connecting to ${ref.type}Reflector`,
        comment: sanitizeUfwComment(`${ref.type}Reflector ${ref.label || ref.slug}`),
      });
    }
  }

  // 7. Analog_Reflector (WebRTC / hUC + DVSwitch Mobile)
  if (input.installer.installAnalogReflector || input.analogReflector.enableAtBoot) {
    const wsPort = Number(input.analogReflector.wsPort) || 8082;
    const mobilePort = Number(input.analogReflector.mobilePort) || 52999;
    if (wsPort >= 1 && wsPort <= 65535) {
      pushRule({
        portSpec: String(wsPort),
        proto: 'tcp',
        service: 'Analog_Reflector WebRTC / hUC',
        category: 'dvswitch',
        reason: 'Browser hUC HTML client and WebSocket audio port',
        comment: 'Analog_Reflector hUC',
      });
    }
    if (mobilePort >= 1 && mobilePort <= 65535) {
      pushRule({
        portSpec: String(mobilePort),
        proto: 'udp',
        service: 'Analog_Reflector Mobile',
        category: 'dvswitch',
        reason: 'DVSwitch Mobile Android/iOS client UDP port',
        comment: 'Analog_Reflector Mobile',
      });
    }
  }

  // 8. Internal PBX (Asterisk PJSIP — Local Extensions Only, No PSTN/Trunks)
  if (input.modules.pbx !== false && input.pbx?.enabled) {
    const sipPort = Number(input.pbx.sipPort) || 5060;
    const rtpStart = Number(input.pbx.rtpStartPort) || 10000;
    const rtpEnd = Number(input.pbx.rtpEndPort) || 20000;
    if (sipPort >= 1024 && sipPort <= 65535) {
      pushRule({
        portSpec: String(sipPort),
        proto: 'udp',
        service: 'Internal PBX SIP (UDP)',
        category: 'pbx',
        reason: 'SIP extension registration and internal call signaling (no PSTN trunks)',
        comment: 'DVSwitch PBX SIP UDP',
      });
      if (input.pbx.enableTcp) {
        pushRule({
          portSpec: String(sipPort),
          proto: 'tcp',
          service: 'Internal PBX SIP (TCP)',
          category: 'pbx',
          reason: 'TCP SIP signaling for local IP phones and softphones',
          comment: 'DVSwitch PBX SIP TCP',
        });
      }
    }
    if (rtpStart >= 1024 && rtpEnd <= 65535 && rtpEnd > rtpStart) {
      pushRule({
        portSpec: `${rtpStart}:${rtpEnd}`,
        proto: 'udp',
        service: 'Internal PBX RTP Media',
        category: 'pbx',
        reason: 'Voice audio streams between internal SIP phone extensions',
        comment: 'DVSwitch PBX RTP Media',
      });
    }
  }

  return drafts.map((d) => {
    const matched = findMatchingAllowRule(activeRules, d.portSpec, d.proto);
    return {
      ...d,
      id: `${d.portSpec}-${d.proto}`,
      status: matched ? 'open' : 'missing',
      matchedRuleNum: matched?.num ?? null,
    };
  });
}

// Workbench in-memory simulation state (used only when not running as root on live Debian)
interface WorkbenchUfwState {
  installed: boolean;
  active: boolean;
  defaultIncoming: string;
  defaultOutgoing: string;
  rules: Array<{
    to: string;
    action: string;
    from: string;
    comment: string;
  }>;
}

const workbenchUfw: WorkbenchUfwState = {
  installed: true,
  active: true,
  defaultIncoming: 'deny (incoming)',
  defaultOutgoing: 'allow (outgoing)',
  rules: [
    { to: '22/tcp', action: 'ALLOW IN', from: 'Anywhere', comment: 'SSH' },
    { to: '8081/tcp', action: 'ALLOW IN', from: 'Anywhere', comment: 'DVSwitch WebGUI HTTP' },
  ],
};

function buildWorkbenchActiveRules(): UfwActiveRule[] {
  return workbenchUfw.rules.map((r, idx) => ({
    num: idx + 1,
    to: r.to,
    action: r.action,
    from: r.from,
    comment: r.comment,
    raw: `[${String(idx + 1).padStart(2, ' ')}] ${r.to.padEnd(20)} ${r.action.padEnd(11)} ${r.from}${r.comment ? ` # ${r.comment}` : ''}`,
    isV6: false,
  }));
}

function buildWorkbenchRawStatus(): string {
  const lines = [
    `Status: ${workbenchUfw.active ? 'active' : 'inactive'}`,
    `Default: ${workbenchUfw.defaultIncoming}, ${workbenchUfw.defaultOutgoing}, disabled (routed)`,
    '',
    'To                         Action      From',
    '--                         ------      ----',
    ...workbenchUfw.rules.map(
      (r) =>
        `${r.to.padEnd(27)}${r.action.padEnd(12)}${r.from}${r.comment ? ` # ${r.comment}` : ''}`
    ),
  ];
  return lines.join('\n');
}

export async function inspectUfwStatus(
  input: UfwStateInput,
  isLiveRoot: boolean
): Promise<UfwStatusResponse> {
  const checkedAt = new Date().toISOString();
  const sshPorts = detectHostSshPorts(isLiveRoot);

  if (!isLiveRoot) {
    const activeRules = buildWorkbenchActiveRules();
    const expectedRules = computeExpectedUfwRules(input, sshPorts, activeRules);
    const openCount = expectedRules.filter((r) => r.status === 'open').length;
    return {
      mode: 'workbench',
      checkedAt,
      installed: workbenchUfw.installed,
      active: workbenchUfw.active,
      defaultIncoming: workbenchUfw.defaultIncoming,
      defaultOutgoing: workbenchUfw.defaultOutgoing,
      sshPorts,
      expectedRules,
      activeRules,
      openCount,
      missingCount: expectedRules.length - openCount,
      rawStatus: buildWorkbenchRawStatus(),
    };
  }

  const ufwBin = findUfwBinary();
  if (!ufwBin) {
    const expectedRules = computeExpectedUfwRules(input, sshPorts, []);
    return {
      mode: 'live-debian',
      checkedAt,
      installed: false,
      active: false,
      defaultIncoming: 'unknown',
      defaultOutgoing: 'unknown',
      sshPorts,
      expectedRules,
      activeRules: [],
      openCount: 0,
      missingCount: expectedRules.length,
      rawStatus: 'ufw is not installed on this host.',
      warning: 'UFW is not installed yet. Click "Update Firewall Rules" to install ufw and apply rules safely.',
    };
  }

  let verboseOut = '';
  let numberedOut = '';
  let warning: string | undefined;

  try {
    const [vRes, nRes] = await Promise.all([
      execFileAsync(ufwBin, ['status', 'verbose'], { timeout: 8000 }),
      execFileAsync(ufwBin, ['status', 'numbered'], { timeout: 8000 }),
    ]);
    verboseOut = String(vRes.stdout || '');
    numberedOut = String(nRes.stdout || '');
  } catch (err) {
    warning = `Unable to query UFW status: ${err instanceof Error ? err.message : String(err)}`;
  }

  const meta = parseUfwVerboseMeta(verboseOut);
  const activeRules = parseUfwNumberedOutput(numberedOut);
  const expectedRules = computeExpectedUfwRules(input, sshPorts, activeRules);
  const openCount = expectedRules.filter((r) => r.status === 'open').length;

  return {
    mode: 'live-debian',
    checkedAt,
    installed: true,
    active: meta.active,
    defaultIncoming: meta.defaultIncoming,
    defaultOutgoing: meta.defaultOutgoing,
    sshPorts,
    expectedRules,
    activeRules,
    openCount,
    missingCount: expectedRules.length - openCount,
    rawStatus: verboseOut.trim() || numberedOut.trim(),
    warning,
  };
}

export async function syncRecommendedUfwRules(
  input: UfwStateInput,
  isLiveRoot: boolean,
  options: { enableUfw?: boolean; installIfMissing?: boolean }
): Promise<UfwActionResult> {
  const steps: string[] = [];
  const sshPorts = detectHostSshPorts(isLiveRoot);

  if (!isLiveRoot) {
    workbenchUfw.installed = true;
    const before = await inspectUfwStatus(input, false);
    const missing = before.expectedRules.filter((r) => r.status === 'missing');
    for (const rule of missing) {
      const to = `${rule.portSpec}/${rule.proto}`;
      workbenchUfw.rules.push({
        to,
        action: 'ALLOW IN',
        from: 'Anywhere',
        comment: rule.comment,
      });
      steps.push(`[workbench] ufw allow ${to} comment "${rule.comment}"`);
    }
    if (options.enableUfw && !workbenchUfw.active) {
      workbenchUfw.active = true;
      steps.push('[workbench] ufw --force enable (SSH protected)');
    }
    const status = await inspectUfwStatus(input, false);
    return {
      ok: true,
      message:
        missing.length > 0
          ? `Applied ${missing.length} missing firewall rule(s) in workbench preview.`
          : 'All recommended firewall rules are already present.',
      steps,
      status,
    };
  }

  let ufwBin = findUfwBinary();
  if (!ufwBin) {
    if (!options.installIfMissing) {
      const status = await inspectUfwStatus(input, true);
      return {
        ok: false,
        message: 'UFW is not installed on this host.',
        error: 'UFW package not found.',
        steps,
        status,
      };
    }
    try {
      steps.push('Installing ufw via apt-get...');
      await execFileAsync('apt-get', ['update', '-qq'], { timeout: 60_000 });
      await execFileAsync('apt-get', ['install', '-y', '--no-install-recommends', 'ufw'], {
        timeout: 120_000,
      });
      ufwBin = findUfwBinary();
      if (!ufwBin) throw new Error('ufw binary still missing after apt-get install');
      steps.push('Installed ufw successfully.');
    } catch (err) {
      const status = await inspectUfwStatus(input, true);
      return {
        ok: false,
        message: 'Failed to install ufw package.',
        error: err instanceof Error ? err.message : String(err),
        steps,
        status,
      };
    }
  }

  // Always guarantee SSH rules FIRST before touching anything else or enabling UFW
  for (const sshPort of sshPorts) {
    try {
      await execFileAsync(ufwBin, ['allow', `${sshPort}/tcp`, 'comment', 'SSH'], {
        timeout: 10_000,
      });
      steps.push(`Ensured SSH protection: ufw allow ${sshPort}/tcp comment "SSH"`);
    } catch (err) {
      const status = await inspectUfwStatus(input, true);
      return {
        ok: false,
        message: `Aborted firewall sync because SSH rule (${sshPort}/tcp) could not be applied.`,
        error: err instanceof Error ? err.message : String(err),
        steps,
        status,
      };
    }
  }

  const current = await inspectUfwStatus(input, true);
  const missing = current.expectedRules.filter((r) => r.status === 'missing');
  let appliedCount = 0;

  for (const rule of missing) {
    const args = ['allow', `${rule.portSpec}/${rule.proto}`];
    const cleanComment = sanitizeUfwComment(rule.comment);
    if (cleanComment) {
      args.push('comment', cleanComment);
    }
    try {
      await execFileAsync(ufwBin, args, { timeout: 10_000 });
      appliedCount += 1;
      steps.push(`ufw ${args.join(' ')}`);
    } catch (err) {
      steps.push(
        `[WARN] Failed ufw ${args.join(' ')}: ${err instanceof Error ? err.message : String(err)}`
      );
    }
  }

  if (options.enableUfw && !current.active) {
    try {
      await execFileAsync(ufwBin, ['default', 'deny', 'incoming'], { timeout: 10_000 });
      await execFileAsync(ufwBin, ['default', 'allow', 'outgoing'], { timeout: 10_000 });
      await execFileAsync(ufwBin, ['--force', 'enable'], { timeout: 15_000 });
      steps.push('Enabled UFW (default deny incoming, allow outgoing, SSH allowed).');
    } catch (err) {
      const status = await inspectUfwStatus(input, true);
      return {
        ok: false,
        message: 'Applied rules, but failed to enable UFW.',
        error: err instanceof Error ? err.message : String(err),
        steps,
        status,
      };
    }
  }

  const status = await inspectUfwStatus(input, true);
  return {
    ok: true,
    message:
      appliedCount > 0
        ? `Updated UFW with ${appliedCount} firewall rule(s).`
        : options.enableUfw && !current.active
        ? 'UFW enabled with all recommended rules intact.'
        : 'All recommended firewall rules are already open.',
    steps,
    status,
  };
}

export async function addCustomUfwRule(
  input: UfwStateInput,
  isLiveRoot: boolean,
  ruleInput: {
    portSpec: unknown;
    proto: unknown;
    action?: unknown;
    from?: unknown;
    comment?: unknown;
  }
): Promise<UfwActionResult> {
  const portSpec = validateUfwPortSpec(ruleInput.portSpec);
  const proto = validateUfwProto(ruleInput.proto);
  const action = ruleInput.action === 'deny' ? 'deny' : 'allow';
  const from = validateUfwFrom(ruleInput.from);
  const comment = sanitizeUfwComment(ruleInput.comment);

  if (!portSpec || !proto || !from) {
    const status = await inspectUfwStatus(input, isLiveRoot);
    return {
      ok: false,
      message: 'Invalid firewall rule parameters.',
      error: !portSpec
        ? 'Port must be a number (1–65535) or range (start:end).'
        : !proto
        ? 'Protocol must be tcp or udp.'
        : 'Source must be "any" or a valid IPv4 address/CIDR (e.g. 192.168.1.0/24).',
      steps: [],
      status,
    };
  }

  const args =
    from === 'any'
      ? [action, `${portSpec}/${proto}`]
      : [action, 'from', from, 'to', 'any', 'port', portSpec, 'proto', proto];
  if (comment) {
    args.push('comment', comment);
  }

  if (!isLiveRoot) {
    workbenchUfw.rules.push({
      to: `${portSpec}/${proto}`,
      action: action === 'deny' ? 'DENY IN' : 'ALLOW IN',
      from: from === 'any' ? 'Anywhere' : from,
      comment,
    });
    const status = await inspectUfwStatus(input, false);
    return {
      ok: true,
      message: `Added rule ${action.toUpperCase()} ${portSpec}/${proto} (workbench preview).`,
      steps: [`[workbench] ufw ${args.join(' ')}`],
      status,
    };
  }

  const ufwBin = findUfwBinary();
  if (!ufwBin) {
    const status = await inspectUfwStatus(input, true);
    return {
      ok: false,
      message: 'UFW is not installed on this host.',
      error: 'Install UFW first using "Update Firewall Rules".',
      steps: [],
      status,
    };
  }

  try {
    await execFileAsync(ufwBin, args, { timeout: 10_000 });
    const status = await inspectUfwStatus(input, true);
    return {
      ok: true,
      message: `Added UFW rule: ${action} ${portSpec}/${proto}${from !== 'any' ? ` from ${from}` : ''}.`,
      steps: [`ufw ${args.join(' ')}`],
      status,
    };
  } catch (err) {
    const status = await inspectUfwStatus(input, true);
    return {
      ok: false,
      message: 'Failed to add UFW rule.',
      error: err instanceof Error ? err.message : String(err),
      steps: [],
      status,
    };
  }
}

export async function deleteUfwRule(
  input: UfwStateInput,
  isLiveRoot: boolean,
  ruleNum: number
): Promise<UfwActionResult> {
  if (!Number.isInteger(ruleNum) || ruleNum < 1 || ruleNum > 9999) {
    const status = await inspectUfwStatus(input, isLiveRoot);
    return {
      ok: false,
      message: 'Invalid UFW rule number.',
      error: 'Rule number must be a positive integer.',
      steps: [],
      status,
    };
  }

  const current = await inspectUfwStatus(input, isLiveRoot);
  const target = current.activeRules.find((r) => r.num === ruleNum);
  if (!target) {
    return {
      ok: false,
      message: `UFW rule #${ruleNum} was not found.`,
      error: 'Refresh UFW status and try again.',
      steps: [],
      status: current,
    };
  }

  // Anti-lockout guard: refuse deleting an SSH allow rule if it's the only one covering that SSH port
  const norm = normalizeRuleToSpec(target.to);
  if (
    current.active &&
    norm &&
    (norm.proto === 'tcp' || norm.proto === 'any') &&
    /\b(ALLOW|LIMIT)\b/i.test(target.action) &&
    !target.isV6
  ) {
    for (const sshPort of current.sshPorts) {
      if (portSpecCovers(norm.portSpec, String(sshPort))) {
        const otherSshRules = current.activeRules.filter((r) => {
          if (r.num === ruleNum || r.isV6) return false;
          if (!/\b(ALLOW|LIMIT)\b/i.test(r.action)) return false;
          const n = normalizeRuleToSpec(r.to);
          return Boolean(
            n && (n.proto === 'tcp' || n.proto === 'any') && portSpecCovers(n.portSpec, String(sshPort))
          );
        });
        if (otherSshRules.length === 0) {
          return {
            ok: false,
            message: `Blocked deleting rule #${ruleNum} (${target.to}) to prevent SSH lockout on port ${sshPort}/tcp.`,
            error: 'SSH protection guard active.',
            steps: [],
            status: current,
          };
        }
      }
    }
  }

  if (!isLiveRoot) {
    workbenchUfw.rules.splice(ruleNum - 1, 1);
    const status = await inspectUfwStatus(input, false);
    return {
      ok: true,
      message: `Deleted rule #${ruleNum} (${target.to}) in workbench preview.`,
      steps: [`[workbench] ufw --force delete ${ruleNum}`],
      status,
    };
  }

  const ufwBin = findUfwBinary();
  if (!ufwBin) {
    return {
      ok: false,
      message: 'UFW is not installed on this host.',
      error: 'ufw binary not found.',
      steps: [],
      status: current,
    };
  }

  try {
    await execFileAsync(ufwBin, ['--force', 'delete', String(ruleNum)], { timeout: 10_000 });
    const status = await inspectUfwStatus(input, true);
    return {
      ok: true,
      message: `Deleted UFW rule #${ruleNum} (${target.to}).`,
      steps: [`ufw --force delete ${ruleNum}`],
      status,
    };
  } catch (err) {
    const status = await inspectUfwStatus(input, true);
    return {
      ok: false,
      message: `Failed to delete UFW rule #${ruleNum}.`,
      error: err instanceof Error ? err.message : String(err),
      steps: [],
      status,
    };
  }
}

export async function toggleUfwEnabled(
  input: UfwStateInput,
  isLiveRoot: boolean,
  enable: boolean
): Promise<UfwActionResult> {
  const steps: string[] = [];
  const sshPorts = detectHostSshPorts(isLiveRoot);

  if (!isLiveRoot) {
    workbenchUfw.active = enable;
    const status = await inspectUfwStatus(input, false);
    return {
      ok: true,
      message: enable ? 'UFW enabled (workbench preview).' : 'UFW disabled (workbench preview).',
      steps: [`[workbench] ufw ${enable ? '--force enable' : 'disable'}`],
      status,
    };
  }

  const ufwBin = findUfwBinary();
  if (!ufwBin) {
    const status = await inspectUfwStatus(input, true);
    return {
      ok: false,
      message: 'UFW is not installed on this host.',
      error: 'Click "Update Firewall Rules" to install UFW first.',
      steps,
      status,
    };
  }

  try {
    if (enable) {
      for (const sshPort of sshPorts) {
        await execFileAsync(ufwBin, ['allow', `${sshPort}/tcp`, 'comment', 'SSH'], {
          timeout: 10_000,
        });
        steps.push(`Ensured SSH rule: ufw allow ${sshPort}/tcp comment "SSH"`);
      }
      await execFileAsync(ufwBin, ['default', 'deny', 'incoming'], { timeout: 10_000 });
      await execFileAsync(ufwBin, ['default', 'allow', 'outgoing'], { timeout: 10_000 });
      await execFileAsync(ufwBin, ['--force', 'enable'], { timeout: 15_000 });
      steps.push('ufw --force enable');
    } else {
      await execFileAsync(ufwBin, ['disable'], { timeout: 10_000 });
      steps.push('ufw disable');
    }
    const status = await inspectUfwStatus(input, true);
    return {
      ok: true,
      message: enable ? 'UFW firewall enabled (SSH protected).' : 'UFW firewall disabled.',
      steps,
      status,
    };
  } catch (err) {
    const status = await inspectUfwStatus(input, true);
    return {
      ok: false,
      message: `Failed to ${enable ? 'enable' : 'disable'} UFW.`,
      error: err instanceof Error ? err.message : String(err),
      steps,
      status,
    };
  }
}
