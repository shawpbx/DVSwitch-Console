import fs from 'node:fs';
import path from 'node:path';
import type {
  AllStarNodeConfig,
  AslDuplexMode,
  AslImportCandidate,
  AslImportScanResult,
  AslRxChannelType,
  RemoteAslNodeEntry,
  SimpleUsbNodeSettings,
  SimpleUsbProfile,
} from '../types/dvswitch.ts';
import { normalizeSimpleUsbSettings } from './generators.ts';

const ASTERISK_DIR = '/etc/asterisk';
const RPT_D_DIR = '/etc/asterisk/rpt.d';
const SAFE_CONF_FILE_RE = /^[a-zA-Z0-9._-]{1,128}\.conf$/;
const NUMERIC_NODE_RE = /^\d{1,7}$/;

interface ParsedIniSection {
  name: string;
  modifiers: string[];
  isTemplate: boolean;
  isAdditive: boolean;
  entries: Array<{ key: string; value: string; rawLine: string }>;
  sourceFile: string;
}

function stripAsteriskComment(line: string): string {
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === "'" && !inDouble) {
      inSingle = !inSingle;
    } else if (ch === '"' && !inSingle) {
      inDouble = !inDouble;
    } else if (ch === ';' && !inSingle && !inDouble) {
      return line.slice(0, i);
    }
  }
  return line;
}

function parseAsteriskIni(content: string, sourceFile: string): ParsedIniSection[] {
  const sections: ParsedIniSection[] = [];
  let current: ParsedIniSection | null = null;

  for (const rawLine of content.split(/\r?\n/)) {
    const cleaned = stripAsteriskComment(rawLine).trim();
    if (!cleaned) continue;
    if (cleaned.startsWith('#')) continue;

    const headerMatch = cleaned.match(/^\[([^\]]+)\](?:\(([^)]*)\))?$/);
    if (headerMatch) {
      const name = headerMatch[1].trim();
      const rawMods = (headerMatch[2] ?? '')
        .split(',')
        .map((m) => m.trim())
        .filter(Boolean);
      const isTemplate = rawMods.includes('!');
      const isAdditive = rawMods.includes('+');
      current = {
        name,
        modifiers: rawMods.filter((m) => m !== '!' && m !== '+'),
        isTemplate,
        isAdditive,
        entries: [],
        sourceFile,
      };
      sections.push(current);
      continue;
    }

    if (!current) continue;
    const kvMatch = cleaned.match(/^([^=]+?)\s*=>?\s*(.*)$/);
    if (kvMatch) {
      const key = kvMatch[1].trim();
      const value = kvMatch[2].trim();
      if (key) {
        current.entries.push({ key, value, rawLine });
      }
    }
  }

  return sections;
}

function parseIniBool(val: string | undefined, fallback: boolean): boolean {
  if (val === undefined) return fallback;
  const v = val.trim().toLowerCase();
  if (v === '1' || v === 'yes' || v === 'true' || v === 'on') return true;
  if (v === '0' || v === 'no' || v === 'false' || v === 'off') return false;
  return fallback;
}

function parseIniInt(val: string | undefined, fallback: number, min: number, max: number): number {
  if (val === undefined) return fallback;
  const n = Number(val.trim());
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

function resolveSafeChildConf(baseDir: string, fileName: string): string | null {
  if (!SAFE_CONF_FILE_RE.test(fileName)) return null;
  const baseResolved = path.resolve(baseDir);
  const resolved = path.resolve(baseResolved, fileName);
  if (!resolved.startsWith(baseResolved + path.sep)) return null;
  return resolved;
}

interface ParsedRegistration {
  nodeNumber: string;
  password: string;
  server: string;
  httpRegistration: boolean;
  sourceFile: string;
}

function parseRegistrationLines(
  sections: ParsedIniSection[],
  httpRegistration: boolean
): Map<string, ParsedRegistration> {
  const map = new Map<string, ParsedRegistration>();
  for (const sec of sections) {
    for (const entry of sec.entries) {
      if (entry.key.toLowerCase() !== 'register') continue;
      // Format: <node>:<password>@<server>[:port][/ext]
      const m = entry.value.match(/^(\d{1,7})\s*:\s*([^@\s]+)@([^\s/]+)/);
      if (!m) continue;
      const [, nodeNumber, password, server] = m;
      map.set(nodeNumber, {
        nodeNumber,
        password: password.trim().slice(0, 64),
        server: server.trim().slice(0, 128),
        httpRegistration,
        sourceFile: sec.sourceFile,
      });
    }
  }
  return map;
}

function parseSimpleUsbStanzas(content: string): Map<string, { kv: Record<string, string>; rawHints: string }> {
  const sections = parseAsteriskIni(content, '/etc/asterisk/simpleusb.conf');
  const generalKv: Record<string, string> = {};
  const result = new Map<string, { kv: Record<string, string>; rawHints: string }>();

  for (const sec of sections) {
    if (sec.name.toLowerCase() === 'general') {
      for (const e of sec.entries) {
        generalKv[e.key.toLowerCase()] = e.value;
      }
    }
  }

  for (const sec of sections) {
    if (sec.name.toLowerCase() === 'general' || sec.isTemplate) continue;
    const key = sec.name.toLowerCase();
    const prev = result.get(key);
    const mergedKv: Record<string, string> = prev ? { ...prev.kv } : { ...generalKv };
    for (const e of sec.entries) {
      mergedKv[e.key.toLowerCase()] = e.value;
    }
    const rawHints = [prev?.rawHints ?? '', ...sec.entries.map((e) => e.rawLine)].join('\n').toLowerCase();
    result.set(key, { kv: mergedKv, rawHints });
  }

  return result;
}

function buildSimpleUsbFromKv(
  kv: Record<string, string>,
  profile: SimpleUsbProfile
): SimpleUsbNodeSettings {
  const carrierRaw = (kv.carrierfrom ?? '').toLowerCase();
  const carrierfrom: SimpleUsbNodeSettings['carrierfrom'] =
    carrierRaw === 'no' || carrierRaw === 'usb' || carrierRaw === 'usbinvert' || carrierRaw === 'vox'
      ? carrierRaw
      : 'usbinvert';

  const ctcssRaw = (kv.ctcssfrom ?? '').toLowerCase();
  const ctcssfrom: SimpleUsbNodeSettings['ctcssfrom'] =
    ctcssRaw === 'no' || ctcssRaw === 'usb' || ctcssRaw === 'usbinvert' ? ctcssRaw : 'no';

  const sanitizeTxMix = (
    raw: string | undefined,
    fallback: SimpleUsbNodeSettings['txmixa']
  ): SimpleUsbNodeSettings['txmixa'] => {
    const v = (raw ?? '').toLowerCase();
    return v === 'no' || v === 'voice' || v === 'tone' || v === 'composite' || v === 'auxvoice'
      ? v
      : fallback;
  };

  const duplexBool = parseIniBool(kv.duplex, false);
  return normalizeSimpleUsbSettings(
    {
      devstr: (kv.devstr ?? '').trim().slice(0, 64),
      hdwtype: parseIniInt(kv.hdwtype, 0, 0, 1),
      rxboost: parseIniBool(kv.rxboost, false),
      carrierfrom,
      ctcssfrom,
      txmixa: sanitizeTxMix(kv.txmixa, 'voice'),
      txmixb: sanitizeTxMix(kv.txmixb, 'no'),
      invertptt: parseIniBool(kv.invertptt, false),
      duplex: duplexBool,
      operatingMode: duplexBool ? 'duplex' : 'simplex',
      plfilter: parseIniBool(kv.plfilter, true),
      deemphasis: parseIniBool(kv.deemphasis, false),
      preemphasis: parseIniBool(kv.preemphasis, false),
      rxaudiodelay: parseIniInt(kv.rxaudiodelay, 0, 0, 26),
      rxondelay: parseIniInt(kv.rxondelay, 0, 0, 250),
      rxmixerset: parseIniInt(kv.rxmixerset, 500, 0, 999),
      txmixaset: parseIniInt(kv.txmixaset, 500, 0, 999),
      txmixbset: parseIniInt(kv.txmixbset, 500, 0, 999),
      clipledgpio: parseIniInt(kv.clipledgpio, 0, 0, 8),
      legacyaudioscaling: parseIniBool(kv.legacyaudioscaling, false),
    },
    profile
  );
}

export interface InternalAslImportScanResult extends AslImportScanResult {
  /** Kept server-side only; stripped before sending to client */
  discoveredManagerSecret?: string;
}

export function scanExistingAsl3Configs(opts: {
  existingNodes: AllStarNodeConfig[];
  existingRemoteNodes: RemoteAslNodeEntry[];
  isLiveMode: boolean;
  stationCallsign: string;
}): InternalAslImportScanResult {
  const existingNodeSet = new Set(
    opts.existingNodes.map((n) => n.nodeNumber.replace(/\D/g, '').trim()).filter(Boolean)
  );
  const existingRemoteSet = new Set(
    opts.existingRemoteNodes.map((r) => r.nodeNumber.replace(/\D/g, '').trim()).filter(Boolean)
  );

  const rptConfPath = path.join(ASTERISK_DIR, 'rpt.conf');
  const httpRegPath = path.join(ASTERISK_DIR, 'rpt_http_registrations.conf');
  const iaxPath = path.join(ASTERISK_DIR, 'iax.conf');
  const simpleUsbPath = path.join(ASTERISK_DIR, 'simpleusb.conf');
  const managerPath = path.join(ASTERISK_DIR, 'manager.conf');

  const hasLiveFiles =
    fs.existsSync(rptConfPath) ||
    fs.existsSync(RPT_D_DIR) ||
    fs.existsSync(httpRegPath) ||
    fs.existsSync(iaxPath) ||
    fs.existsSync(simpleUsbPath);

  if (!opts.isLiveMode && !hasLiveFiles) {
    // Workbench preview sample so users can preview the importer workflow
    const sampleNodes: AslImportCandidate[] = [
      {
        node: {
          id: 'asl-import-55123',
          label: 'Imported Node 55123 (SimpleUSB)',
          nodeNumber: '55123',
          nodePassword: '',
          registrationServer: 'register.allstarlink.org',
          enableHttpRegistration: true,
          rxChannel: 'simpleusb-cmedia',
          simpleusb: normalizeSimpleUsbSettings(
            {
              devstr: '1-1.2:1.0',
              carrierfrom: 'usbinvert',
              ctcssfrom: 'no',
              duplex: false,
              operatingMode: 'simplex',
              rxmixerset: 500,
              txmixaset: 450,
            },
            'cmedia'
          ),
          duplex: 1,
          idRecording: `|i${opts.stationCallsign || 'N0CALL'}/R`,
          idTimeSec: 540,
          politeIdMs: 30000,
          hangTimeMs: 100,
          txTimeoutSec: 180,
          statpostEnabled: true,
          statpostUrl: 'http://stats.allstarlink.org/uhandler',
          startupMacro: '',
        },
        sourceFiles: ['/etc/asterisk/rpt.conf', '/etc/asterisk/simpleusb.conf', '/etc/asterisk/rpt_http_registrations.conf'],
        alreadyInConsole: existingNodeSet.has('55123'),
        isFactoryPlaceholder: false,
        hasPassword: true,
        simpleUsbMatchedStanza: '55123',
      },
      {
        node: {
          id: 'asl-import-1998',
          label: 'Imported Node 1998 (Hub)',
          nodeNumber: '1998',
          nodePassword: '',
          registrationServer: 'register.allstarlink.org',
          enableHttpRegistration: false,
          rxChannel: 'dahdi-pseudo',
          duplex: 0,
          idRecording: `|i${opts.stationCallsign || 'N0CALL'}/L`,
          idTimeSec: 600,
          politeIdMs: 30000,
          hangTimeMs: 100,
          txTimeoutSec: 180,
          statpostEnabled: false,
          statpostUrl: 'http://stats.allstarlink.org/uhandler',
          startupMacro: '*355123',
        },
        sourceFiles: ['/etc/asterisk/rpt.d/hub1998.conf'],
        alreadyInConsole: existingNodeSet.has('1998'),
        isFactoryPlaceholder: false,
        hasPassword: false,
      },
    ];

    return {
      mode: 'workbench',
      filesFound: [
        '/etc/asterisk/rpt.conf (preview)',
        '/etc/asterisk/rpt.d/hub1998.conf (preview)',
        '/etc/asterisk/rpt_http_registrations.conf (preview)',
        '/etc/asterisk/iax.conf (preview)',
        '/etc/asterisk/simpleusb.conf (preview)',
      ],
      nodes: sampleNodes,
      remoteNodes: [
        {
          id: 'remote-import-1997',
          nodeNumber: '1997',
          host: '192.168.1.50',
          port: 4569,
          remoteNodeNumber: '1997',
          context: 'NONE',
          comment: 'Imported from [nodes] (preview)',
          enabled: true,
        },
      ],
      iaxPort: 4569,
      managerAdminSecretFound: true,
      warnings: [
        'Running in Workbench preview mode — showing sample ASL3 import candidates. On your live Debian 13 host, this reads real files under /etc/asterisk/.',
      ],
    };
  }

  const filesFound: string[] = [];
  const warnings: string[] = [];
  let iaxPort: number | null = null;
  let discoveredManagerSecret: string | undefined;

  // 1. Parse iax.conf
  const iaxRegs = new Map<string, ParsedRegistration>();
  if (fs.existsSync(iaxPath)) {
    try {
      const content = fs.readFileSync(iaxPath, 'utf8');
      filesFound.push(iaxPath);
      const sections = parseAsteriskIni(content, iaxPath);
      for (const sec of sections) {
        if (sec.name.toLowerCase() === 'general') {
          for (const e of sec.entries) {
            if (e.key.toLowerCase() === 'bindport') {
              const port = Number(e.value.trim());
              if (Number.isInteger(port) && port >= 1024 && port <= 65535) {
                iaxPort = port;
              }
            }
          }
        }
      }
      for (const [k, v] of parseRegistrationLines(sections, false)) {
        iaxRegs.set(k, v);
      }
    } catch (err) {
      warnings.push(`Could not read ${iaxPath}: ${(err as Error).message}`);
    }
  }

  // 2. Parse rpt_http_registrations.conf
  const httpRegs = new Map<string, ParsedRegistration>();
  if (fs.existsSync(httpRegPath)) {
    try {
      const content = fs.readFileSync(httpRegPath, 'utf8');
      filesFound.push(httpRegPath);
      const sections = parseAsteriskIni(content, httpRegPath);
      for (const [k, v] of parseRegistrationLines(sections, true)) {
        httpRegs.set(k, v);
      }
    } catch (err) {
      warnings.push(`Could not read ${httpRegPath}: ${(err as Error).message}`);
    }
  }

  // 3. Parse simpleusb.conf
  let simpleUsbMap = new Map<string, { kv: Record<string, string>; rawHints: string }>();
  if (fs.existsSync(simpleUsbPath)) {
    try {
      const content = fs.readFileSync(simpleUsbPath, 'utf8');
      filesFound.push(simpleUsbPath);
      simpleUsbMap = parseSimpleUsbStanzas(content);
    } catch (err) {
      warnings.push(`Could not read ${simpleUsbPath}: ${(err as Error).message}`);
    }
  }

  // 4. Parse manager.conf ([admin] secret)
  if (fs.existsSync(managerPath)) {
    try {
      const content = fs.readFileSync(managerPath, 'utf8');
      filesFound.push(managerPath);
      const sections = parseAsteriskIni(content, managerPath);
      for (const sec of sections) {
        if (sec.name.toLowerCase() === 'admin') {
          for (const e of sec.entries) {
            if (e.key.toLowerCase() === 'secret' && e.value.trim()) {
              discoveredManagerSecret = e.value.trim().slice(0, 64);
            }
          }
        }
      }
    } catch (err) {
      warnings.push(`Could not read ${managerPath}: ${(err as Error).message}`);
    }
  }

  // 5. Parse rpt.conf + /etc/asterisk/rpt.d/*.conf
  const allRptSections: ParsedIniSection[] = [];
  if (fs.existsSync(rptConfPath)) {
    try {
      const content = fs.readFileSync(rptConfPath, 'utf8');
      filesFound.push(rptConfPath);
      allRptSections.push(...parseAsteriskIni(content, rptConfPath));
    } catch (err) {
      warnings.push(`Could not read ${rptConfPath}: ${(err as Error).message}`);
    }
  }

  if (fs.existsSync(RPT_D_DIR)) {
    try {
      const dirEntries = fs.readdirSync(RPT_D_DIR).sort();
      for (const entry of dirEntries) {
        if (!SAFE_CONF_FILE_RE.test(entry)) continue;
        const fullPath = resolveSafeChildConf(RPT_D_DIR, entry);
        if (!fullPath) continue;
        try {
          if (!fs.statSync(fullPath).isFile()) continue;
          const content = fs.readFileSync(fullPath, 'utf8');
          filesFound.push(fullPath);
          allRptSections.push(...parseAsteriskIni(content, fullPath));
        } catch (err) {
          warnings.push(`Could not read ${fullPath}: ${(err as Error).message}`);
        }
      }
    } catch (err) {
      warnings.push(`Could not scan ${RPT_D_DIR}: ${(err as Error).message}`);
    }
  }

  // Collect template stanzas (e.g. [node-main](!)) so node stanzas inheriting them pick up defaults
  const templates = new Map<string, Record<string, string>>();
  for (const sec of allRptSections) {
    if (sec.isTemplate || sec.name.toLowerCase() === 'node-main') {
      const key = sec.name.toLowerCase();
      const merged = { ...(templates.get(key) ?? {}) };
      for (const e of sec.entries) {
        merged[e.key.toLowerCase()] = e.value;
      }
      templates.set(key, merged);
    }
  }

  // Merge numeric node stanzas across rpt.conf and rpt.d/*.conf
  const nodeAcc = new Map<
    string,
    {
      kv: Record<string, string>;
      sourceFiles: Set<string>;
      rawLines: string[];
    }
  >();

  const remoteNodesMap = new Map<string, RemoteAslNodeEntry>();

  for (const sec of allRptSections) {
    // Parse [nodes] / [nodes](+) for LAN / remote node definitions
    if (sec.name.toLowerCase() === 'nodes') {
      for (const entry of sec.entries) {
        const nodeNum = entry.key.replace(/\D/g, '').trim();
        if (!NUMERIC_NODE_RE.test(nodeNum)) continue;
        // Format: radio@<host>[:port]/<remoteNode>[,NONE]
        const m = entry.value.match(/^[^@]+@([^:/,\s]+)(?::(\d{1,5}))?(?:\/(\d{1,7}))?(?:,([^\s]+))?/);
        if (!m) continue;
        const host = m[1].trim();
        if (host === '127.0.0.1' || host.toLowerCase() === 'localhost' || host === '::1') continue;
        const port = m[2] ? parseIniInt(m[2], 4569, 1, 65535) : 4569;
        const remoteNodeNumber = m[3] || nodeNum;
        const context = (m[4] || 'NONE').trim().slice(0, 32);
        if (!existingRemoteSet.has(nodeNum)) {
          remoteNodesMap.set(nodeNum, {
            id: `remote-import-${nodeNum}`,
            nodeNumber: nodeNum,
            host,
            port,
            remoteNodeNumber,
            context,
            comment: `Imported from ${path.basename(sec.sourceFile)}`,
            enabled: true,
          });
        }
      }
      continue;
    }

    if (sec.isTemplate) continue;
    if (!NUMERIC_NODE_RE.test(sec.name)) continue;

    const nodeNum = sec.name;
    let acc = nodeAcc.get(nodeNum);
    if (!acc) {
      acc = { kv: {}, sourceFiles: new Set<string>(), rawLines: [] };
      // Apply inherited templates (e.g. [55555](node-main))
      for (const mod of sec.modifiers) {
        const tpl = templates.get(mod.toLowerCase());
        if (tpl) {
          Object.assign(acc.kv, tpl);
        }
      }
      nodeAcc.set(nodeNum, acc);
    }
    acc.sourceFiles.add(sec.sourceFile);
    for (const e of sec.entries) {
      acc.kv[e.key.toLowerCase()] = e.value;
      acc.rawLines.push(e.rawLine);
    }
  }

  const candidates: AslImportCandidate[] = [];
  const sortedNodeNums = Array.from(nodeAcc.keys()).sort((a, b) => Number(a) - Number(b));

  for (const nodeNum of sortedNodeNums) {
    const acc = nodeAcc.get(nodeNum)!;
    const kv = acc.kv;
    const rxRaw = (kv.rxchannel ?? '').trim();
    const rxLower = rxRaw.toLowerCase();

    let rxChannel: AslRxChannelType = 'dahdi-pseudo';
    let usrpTxPort: number | undefined;
    let usrpRxPort: number | undefined;
    let simpleusb: SimpleUsbNodeSettings | undefined;
    let simpleUsbMatchedStanza: string | undefined;

    if (rxLower.startsWith('usrp/')) {
      rxChannel = 'usrp';
      const usrpMatch = rxRaw.match(/^usrp\/[^:]+:(\d{2,5}):(\d{2,5})/i);
      if (usrpMatch) {
        usrpTxPort = parseIniInt(usrpMatch[1], 34001, 1024, 65535);
        usrpRxPort = parseIniInt(usrpMatch[2], 32001, 1024, 65535);
      } else {
        usrpTxPort = 34001;
        usrpRxPort = 32001;
      }
    } else if (rxLower.startsWith('simpleusb/')) {
      const stanzaRef = rxRaw.slice('simpleusb/'.length).trim().toLowerCase();
      const matched =
        simpleUsbMap.get(stanzaRef) ??
        simpleUsbMap.get(nodeNum) ??
        simpleUsbMap.get(`usb_${nodeNum}`) ??
        simpleUsbMap.get('usb');
      const hintBlob = `${stanzaRef} ${matched?.rawHints ?? ''} ${acc.rawLines.join(' ').toLowerCase()}`;
      let profile: SimpleUsbProfile = 'cmedia';
      if (
        hintBlob.includes('rim-lite') ||
        hintBlob.includes('rim_lite') ||
        hintBlob.includes('rt97l') ||
        hintBlob.includes('rt-97l')
      ) {
        rxChannel = 'simpleusb-rim-lite-rt97l';
        profile = 'rim-lite-rt97l';
      } else if (
        hintBlob.includes('hotspotradio pi hat') ||
        hintBlob.includes('hsr-pihat') ||
        hintBlob.includes('pihat') ||
        (hintBlob.includes('hotspotradio') && !hintBlob.includes('duplex'))
      ) {
        rxChannel = 'simpleusb-hotspotradio-pihat';
        profile = 'hotspotradio-pihat';
      } else if (
        hintBlob.includes('hotspotradio') ||
        hintBlob.includes('hsr-usb-duplex') ||
        hintBlob.includes('hsr duplex')
      ) {
        rxChannel = 'simpleusb-hotspotradio-duplex';
        profile = 'hotspotradio-duplex';
      } else if (hintBlob.includes('allscan') || hintBlob.includes('uci')) {
        rxChannel = 'simpleusb-allscan';
        profile = 'allscan-uci';
      } else if (hintBlob.includes('shari')) {
        rxChannel = 'simpleusb';
        profile = 'shari';
      } else {
        rxChannel = 'simpleusb-cmedia';
        profile = 'cmedia';
      }
      simpleusb = buildSimpleUsbFromKv(matched?.kv ?? {}, profile);
      if (matched) {
        simpleUsbMatchedStanza = stanzaRef || nodeNum;
        acc.sourceFiles.add(simpleUsbPath);
      }
    } else if (rxLower.startsWith('usbradio/') || rxLower.startsWith('radio/usb')) {
      rxChannel = 'usbradio';
    } else if (rxLower.startsWith('dahdi/')) {
      rxChannel = 'dahdi-pseudo';
    }

    const rawDuplex = Number(kv.duplex);
    const duplex: AslDuplexMode =
      rawDuplex === 0 || rawDuplex === 1 || rawDuplex === 2 || rawDuplex === 3 || rawDuplex === 4
        ? rawDuplex
        : rxChannel === 'usrp' || rxChannel === 'dahdi-pseudo'
        ? 0
        : 1;
    const linkToLink = kv.linktolink !== undefined ? parseIniBool(kv.linktolink, false) : false;

    const rawIdTime = Number(kv.idtime);
    const idTimeSec = Number.isFinite(rawIdTime)
      ? rawIdTime > 3600
        ? Math.max(60, Math.min(3600, Math.round(rawIdTime / 1000)))
        : Math.max(60, Math.min(3600, Math.round(rawIdTime)))
      : 540;

    const politeIdMs = parseIniInt(kv.politeid, 30000, 0, 120000);
    const hangTimeMs = parseIniInt(kv.hangtime, 100, 0, 10000);

    let txTimeoutSec = 180;
    if (kv.tx_timeout !== undefined) {
      txTimeoutSec = parseIniInt(kv.tx_timeout, 180, 15, 1800);
    } else if (kv.totime !== undefined) {
      const tot = Number(kv.totime);
      if (Number.isFinite(tot)) {
        txTimeoutSec = tot > 1800 ? Math.max(15, Math.min(1800, Math.round(tot / 1000))) : Math.max(15, Math.min(1800, Math.round(tot)));
      }
    }

    const idRecording = (kv.idrecording ?? `|i${opts.stationCallsign || 'N0CALL'}/R`).trim().slice(0, 128);
    const disableId = Boolean(kv.rxchannel) && !kv.idrecording?.trim() && !kv.idtalkover?.trim();
    const statpostUrl = (kv.statpost_url ?? 'http://stats.allstarlink.org/uhandler').trim().slice(0, 256);
    const statpostEnabled = Boolean(kv.statpost_url && kv.statpost_url.trim().length > 0);
    const startupMacro = (kv.startup_macro ?? '')
      .replace(/^\s*startup_macro\s*=\s*/i, '')
      .trim()
      .slice(0, 128);
    const lnkActEnable = kv.lnkactenable !== undefined ? parseIniBool(kv.lnkactenable, false) : false;
    const lnkActTime = kv.lnkacttime !== undefined ? parseIniInt(kv.lnkacttime, 1800, 60, 86400) : undefined;
    const lnkActMacro = (kv.lnkactmacro ?? '').trim().slice(0, 64);
    const lnkActTimerWarn = (kv.lnkacttimerwarn ?? '').trim().slice(0, 160);

    const reg = httpRegs.get(nodeNum) ?? iaxRegs.get(nodeNum);
    if (reg) {
      acc.sourceFiles.add(reg.sourceFile);
    }

    const numericVal = Number(nodeNum);
    const isPublicNode = numericVal >= 2000;
    const isFactoryPlaceholder =
      nodeNum === '1999' &&
      (/n0call/i.test(idRecording) || !kv.rxchannel) &&
      acc.sourceFiles.has(rptConfPath) &&
      acc.sourceFiles.size === 1;

    const driverTag =
      rxChannel === 'usrp'
        ? 'USRP'
        : rxChannel === 'dahdi-pseudo'
        ? 'Hub'
        : rxChannel === 'usbradio'
        ? 'USBRadio'
        : 'SimpleUSB';

    const nodeConfig: AllStarNodeConfig = {
      id: `asl-import-${nodeNum}`,
      label: `Node ${nodeNum} (${driverTag})`,
      nodeNumber: nodeNum,
      nodePassword: reg?.password ?? '',
      registrationServer: reg?.server || 'register.allstarlink.org',
      enableHttpRegistration: Boolean(reg ? reg.httpRegistration : isPublicNode),
      rxChannel,
      ...(rxChannel === 'usrp' ? { usrpTxPort, usrpRxPort } : {}),
      ...(simpleusb ? { simpleusb } : {}),
      duplex,
      ...(linkToLink ? { linkToLink: true } : {}),
      idRecording,
      disableId,
      idTimeSec,
      politeIdMs,
      hangTimeMs,
      txTimeoutSec,
      statpostEnabled,
      statpostUrl,
      startupMacro,
      lnkActEnable,
      ...(lnkActTime !== undefined ? { lnkActTime } : {}),
      ...(lnkActMacro ? { lnkActMacro } : {}),
      ...(lnkActTimerWarn ? { lnkActTimerWarn } : {}),
    };

    candidates.push({
      node: nodeConfig,
      sourceFiles: Array.from(acc.sourceFiles),
      alreadyInConsole: existingNodeSet.has(nodeNum),
      isFactoryPlaceholder,
      hasPassword: Boolean(reg?.password),
      simpleUsbMatchedStanza,
    });
  }

  return {
    mode: opts.isLiveMode ? 'live-debian' : 'workbench',
    filesFound,
    nodes: candidates,
    remoteNodes: Array.from(remoteNodesMap.values()).sort(
      (a, b) => Number(a.nodeNumber) - Number(b.nodeNumber)
    ),
    iaxPort,
    managerAdminSecretFound: Boolean(discoveredManagerSecret),
    discoveredManagerSecret,
    warnings,
  };
}

/**
 * Strip specific numeric node stanzas from an Asterisk rpt config file text,
 * returning the updated content and whether any stanzas were removed.
 */
function stripNodeStanzasFromContent(
  content: string,
  nodeNumbers: Set<string>
): { updated: string; removedCount: number; hasRemainingConfig: boolean } {
  const lines = content.split(/\r?\n/);
  const out: string[] = [];
  let skipping = false;
  let removedCount = 0;

  for (const line of lines) {
    const cleaned = stripAsteriskComment(line).trim();
    const headerMatch = cleaned.match(/^\[([^\]]+)\](?:\([^)]*\))?$/);
    if (headerMatch) {
      const stanzaName = headerMatch[1].trim();
      if (nodeNumbers.has(stanzaName)) {
        skipping = true;
        removedCount += 1;
        continue;
      }
      skipping = false;
    }
    if (!skipping) {
      out.push(line);
    }
  }

  const updated = out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  const hasRemainingConfig = out.some((l) => {
    const c = stripAsteriskComment(l).trim();
    return c.length > 0 && !c.startsWith('#');
  });

  return {
    updated: updated ? `${updated}\n` : '',
    removedCount,
    hasRemainingConfig,
  };
}

/**
 * Before deploying converted ASL3 nodes into /etc/asterisk/rpt.d/dvswitch-asl-<node>.conf,
 * create a timestamped backup of all existing Asterisk configs and strip/archive any third-party
 * /etc/asterisk/rpt.d/*.conf files defining those same node numbers to prevent duplicate stanzas.
 */
export function backupAndCleanThirdPartyRptFiles(importedNodeNumbers: string[]): {
  backupDir: string | null;
  cleanedFiles: string[];
  warnings: string[];
} {
  const cleanedFiles: string[] = [];
  const warnings: string[] = [];
  const targetSet = new Set(importedNodeNumbers.filter((n) => NUMERIC_NODE_RE.test(n)));
  if (targetSet.size === 0 || !fs.existsSync(ASTERISK_DIR)) {
    return { backupDir: null, cleanedFiles, warnings };
  }

  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const backupDir = path.join(ASTERISK_DIR, `dvswitch-import-backup-${stamp}`);

  try {
    fs.mkdirSync(backupDir, { recursive: true, mode: 0o750 });
    const coreFiles = ['rpt.conf', 'simpleusb.conf', 'rpt_http_registrations.conf', 'iax.conf', 'manager.conf'];
    for (const file of coreFiles) {
      const src = path.join(ASTERISK_DIR, file);
      if (fs.existsSync(src)) {
        fs.copyFileSync(src, path.join(backupDir, file));
      }
    }

    if (fs.existsSync(RPT_D_DIR)) {
      const rptBackupDir = path.join(backupDir, 'rpt.d');
      fs.mkdirSync(rptBackupDir, { recursive: true, mode: 0o750 });
      const entries = fs.readdirSync(RPT_D_DIR);
      for (const entry of entries) {
        if (!SAFE_CONF_FILE_RE.test(entry)) continue;
        const fullPath = resolveSafeChildConf(RPT_D_DIR, entry);
        if (!fullPath || !fs.statSync(fullPath).isFile()) continue;

        // Back up every rpt.d/*.conf before touching anything
        fs.copyFileSync(fullPath, path.join(rptBackupDir, entry));

        // Skip files already managed by DVSwitch Console
        if (
          entry.startsWith('dvswitch-asl-') ||
          entry === 'dvswitch-usrp.conf' ||
          entry === 'nodes.conf'
        ) {
          continue;
        }

        const content = fs.readFileSync(fullPath, 'utf8');
        const { updated, removedCount, hasRemainingConfig } = stripNodeStanzasFromContent(content, targetSet);
        if (removedCount > 0) {
          if (hasRemainingConfig) {
            fs.writeFileSync(fullPath, updated, 'utf8');
            cleanedFiles.push(`${fullPath} (removed ${removedCount} migrated stanza(s))`);
          } else {
            const archived = `${fullPath}.pre-dvswitch.bak`;
            fs.renameSync(fullPath, archived);
            cleanedFiles.push(`${fullPath} → archived to ${path.basename(archived)}`);
          }
        }
      }
    }
  } catch (err) {
    warnings.push(`Backup/cleanup warning: ${(err as Error).message}`);
  }

  return { backupDir, cleanedFiles, warnings };
}
