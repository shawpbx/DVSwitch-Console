import type express from 'express';
import expressPkg from 'express';
import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import zlib from 'node:zlib';
import type {
  CaddyManagedSite,
  CaddyRedirectCode,
  CaddyServiceStatus,
  CaddySitesStateResponse,
  CaddySiteType,
  CaddyTlsMode,
} from '../types/dvswitch.ts';

const execFileAsync = promisify(execFile);

export interface CaddySitesEngineOptions {
  rootDir: string;
  dataDir: string;
  requireAdmin: (req: express.Request, res: express.Response) => boolean;
  appendConsoleLog?: (unit: string, level: 'INFO' | 'WARN' | 'ERROR', message: string) => void;
}

interface CaddyRuntimePaths {
  mode: 'live' | 'mock';
  caddyDir: string;
  wwwDir: string;
  mainCaddyfilePath: string;
  sitesAvailableDir: string;
  sitesEnabledDir: string;
}

const MAX_ZIP_UPLOAD_BYTES = 32 * 1024 * 1024; // 32 MiB compressed upload cap
const MAX_ZIP_ENTRIES = 1500;
const MAX_ZIP_SINGLE_FILE_BYTES = 20 * 1024 * 1024; // 20 MiB per file
const MAX_ZIP_TOTAL_UNCOMPRESSED_BYTES = 50 * 1024 * 1024; // 50 MiB total extracted

const DOMAIN_TOKEN_RE = /^(?:\*\.)?(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*|\[[0-9a-f:]+\])(?::\d{1,5})?$/i;
const PROXY_TARGET_RE = /^(?:https?:\/\/)?(?:[a-z0-9.-]+|\[[0-9a-f:]+\])(?::\d{1,5})(?:\/[a-z0-9._~:/?#[\]@!$&'()*+,;=-]*)?$/i;
const PHP_FPM_UNIX_RE = /^unix\/\/[a-zA-Z0-9._/@-]+$/;
const PHP_FPM_TCP_RE = /^(?:[a-z0-9.-]+|\[[0-9a-f:]+\]):\d{1,5}$/i;

function resolveCaddyRuntimePaths(rootDir: string): CaddyRuntimePaths {
  const liveCaddyExists = fs.existsSync('/etc/caddy');
  const liveWwwExists = fs.existsSync('/var/www');
  let liveWritable = false;

  if (liveCaddyExists && liveWwwExists) {
    try {
      fs.accessSync('/etc/caddy', fs.constants.W_OK);
      fs.accessSync('/var/www', fs.constants.W_OK);
      liveWritable = true;
    } catch {
      liveWritable = false;
    }
  }

  if (liveCaddyExists && liveWwwExists && liveWritable) {
    return {
      mode: 'live',
      caddyDir: '/etc/caddy',
      wwwDir: '/var/www',
      mainCaddyfilePath: '/etc/caddy/Caddyfile',
      sitesAvailableDir: '/etc/caddy/sites-available',
      sitesEnabledDir: '/etc/caddy/sites-enabled',
    };
  }

  const mockCaddyDir = path.resolve(rootDir, 'mock-caddy');
  const mockWwwDir = path.resolve(rootDir, 'mock-www');
  return {
    mode: 'mock',
    caddyDir: mockCaddyDir,
    wwwDir: mockWwwDir,
    mainCaddyfilePath: path.join(mockCaddyDir, 'Caddyfile'),
    sitesAvailableDir: path.join(mockCaddyDir, 'sites-available'),
    sitesEnabledDir: path.join(mockCaddyDir, 'sites-enabled'),
  };
}

export function normalizeDomainList(rawInput: unknown): {
  valid: boolean;
  domains: string[];
  error?: string;
} {
  const tokens: string[] = [];
  const rawList = Array.isArray(rawInput)
    ? rawInput.map((v) => String(v ?? ''))
    : typeof rawInput === 'string'
    ? rawInput.split(/[,\n]+/)
    : [];

  const seen = new Set<string>();
  for (const item of rawList) {
    let token = item.trim().toLowerCase();
    if (!token) continue;
    // Strip http:// or https:// scheme and trailing path/slashes
    token = token.replace(/^https?:\/\//i, '').replace(/\/.*$/, '').trim();
    if (!token) continue;
    if (token.length > 253 || /[\s{}#;"'`\\]/.test(token) || !DOMAIN_TOKEN_RE.test(token)) {
      return {
        valid: false,
        domains: [],
        error: `Invalid domain "${item.trim()}". Use hostnames like example.com or www.example.com.`,
      };
    }
    const portMatch = token.match(/:(\d+)$/);
    if (portMatch) {
      const p = Number(portMatch[1]);
      if (!Number.isInteger(p) || p < 1 || p > 65535) {
        return {
          valid: false,
          domains: [],
          error: `Invalid port in domain "${token}".`,
        };
      }
    }
    if (!seen.has(token)) {
      seen.add(token);
      tokens.push(token);
    }
  }

  if (tokens.length === 0) {
    return { valid: false, domains: [], error: 'Enter at least one valid domain name.' };
  }
  if (tokens.length > 20) {
    return { valid: false, domains: [], error: 'Maximum of 20 domains per site block.' };
  }
  return { valid: true, domains: tokens };
}

export function deriveSiteSlug(primaryDomain: string, existingSlugs?: Set<string>, ownSlug?: string): string {
  const base = primaryDomain
    .toLowerCase()
    .replace(/^\*\./, 'wildcard-')
    .replace(/[^a-z0-9.-]+/g, '-')
    .replace(/\.{2,}/g, '.')
    .replace(/^[-.]+|[-.]+$/g, '')
    .slice(0, 80) || 'site';

  if (!existingSlugs || !existingSlugs.has(base) || base === ownSlug) {
    return base;
  }
  for (let i = 2; i <= 99; i += 1) {
    const candidate = `${base}-${i}`;
    if (!existingSlugs.has(candidate) || candidate === ownSlug) {
      return candidate;
    }
  }
  return `${base}-${Date.now().toString(36).slice(-4)}`;
}

function isStrictlyInsideDir(candidate: string, baseDir: string): boolean {
  const resolvedCandidate = path.resolve(candidate);
  const resolvedBase = path.resolve(baseDir);
  const prefix = resolvedBase.endsWith(path.sep) ? resolvedBase : resolvedBase + path.sep;
  return resolvedCandidate.startsWith(prefix);
}

export function resolveSafeWebRoot(
  rawRootPath: unknown,
  primaryDomain: string,
  paths: CaddyRuntimePaths
): { valid: boolean; logicalRoot: string; diskRoot: string; error?: string } {
  const fallbackSlug = deriveSiteSlug(primaryDomain);
  const raw = typeof rawRootPath === 'string' && rawRootPath.trim()
    ? rawRootPath.trim()
    : `/var/www/${fallbackSlug}`;

  if (raw.includes('\0') || /[\r\n{}#;"'`]/.test(raw)) {
    return { valid: false, logicalRoot: '', diskRoot: '', error: 'Web root path contains invalid characters.' };
  }

  const normalizedPosix = raw.replace(/\\/g, '/').replace(/\/+$/, '');
  const mockBase = path.resolve(paths.wwwDir);

  if (paths.mode === 'live') {
    const resolved = path.resolve(normalizedPosix);
    if (!isStrictlyInsideDir(resolved, '/var/www')) {
      return {
        valid: false,
        logicalRoot: '',
        diskRoot: '',
        error: 'Web root path must be a subdirectory inside /var/www/ (e.g. /var/www/example.com).',
      };
    }
    return { valid: true, logicalRoot: resolved, diskRoot: resolved };
  }

  // Mock / Dev mode: accept /var/www/<subpath>, ./mock-www/<subpath>, or <mockBase>/<subpath>
  let relativeSub = '';
  if (normalizedPosix.startsWith('/var/www/')) {
    relativeSub = normalizedPosix.slice('/var/www/'.length);
  } else if (normalizedPosix.startsWith('./mock-www/')) {
    relativeSub = normalizedPosix.slice('./mock-www/'.length);
  } else if (normalizedPosix.startsWith('mock-www/')) {
    relativeSub = normalizedPosix.slice('mock-www/'.length);
  } else if (isStrictlyInsideDir(normalizedPosix, mockBase)) {
    relativeSub = path.relative(mockBase, path.resolve(normalizedPosix));
  } else {
    return {
      valid: false,
      logicalRoot: '',
      diskRoot: '',
      error: 'Web root path must reside inside /var/www/<site> (mapped to ./mock-www/<site> in preview mode).',
    };
  }

  const cleanRel = relativeSub.replace(/^\/+/, '');
  if (!cleanRel || cleanRel.split('/').some((seg) => !seg || seg === '.' || seg === '..')) {
    return {
      valid: false,
      logicalRoot: '',
      diskRoot: '',
      error: 'Web root path must be a valid subdirectory inside /var/www/ without traversal segments.',
    };
  }

  const diskRoot = path.resolve(mockBase, cleanRel);
  if (!isStrictlyInsideDir(diskRoot, mockBase)) {
    return {
      valid: false,
      logicalRoot: '',
      diskRoot: '',
      error: 'Web root path escapes the allowed web directory.',
    };
  }

  return {
    valid: true,
    logicalRoot: `/var/www/${cleanRel}`,
    diskRoot,
  };
}

function validateCustomDirectives(raw: unknown): { valid: boolean; value: string; error?: string } {
  if (raw === undefined || raw === null) return { valid: true, value: '' };
  const text = String(raw).replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  if (text.includes('\0')) {
    return { valid: false, value: '', error: 'Custom directives cannot contain null bytes.' };
  }
  if (text.length > 8000) {
    return { valid: false, value: '', error: 'Custom directives exceed 8,000 character limit.' };
  }
  // Verify balanced braces so custom directives cannot break out of the site block
  let depth = 0;
  for (const ch of text) {
    if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth < 0) {
        return {
          valid: false,
          value: '',
          error: 'Unmatched closing brace "}" in custom Caddyfile directives.',
        };
      }
    }
  }
  if (depth !== 0) {
    return {
      valid: false,
      value: '',
      error: 'Unbalanced braces "{" / "}" in custom Caddyfile directives.',
    };
  }
  return { valid: true, value: text.trim() };
}

export function generateSiteCaddyBlock(site: CaddyManagedSite, diskRootOverride?: string): string {
  const siteLabels = site.domains.map((domain) =>
    site.tlsMode === 'http' ? `http://${domain}` : domain
  );
  const header = siteLabels.join(', ');
  const rootDir = diskRootOverride || site.resolvedRootPath || site.rootPath || `/var/www/${site.slug}`;

  const lines: string[] = [
    `# Managed by DVSwitch Console — Caddy / Reverse Proxy (${site.siteType})`,
    `# Site ID: ${site.id} | Updated: ${site.updatedAt}`,
    `${header} {`,
  ];

  if (site.siteType === 'static') {
    lines.push('  encode zstd gzip');
    lines.push(`  root * ${rootDir}`);
    lines.push(site.browse ? '  file_server browse' : '  file_server');
  } else if (site.siteType === 'php') {
    const phpTarget = site.phpFpmTarget?.trim() || 'unix//run/php/php-fpm.sock';
    lines.push('  encode zstd gzip');
    lines.push(`  root * ${rootDir}`);
    lines.push(`  php_fastcgi ${phpTarget}`);
    lines.push(site.browse ? '  file_server browse' : '  file_server');
  } else if (site.siteType === 'reverse-proxy') {
    const target = site.proxyTarget?.trim() || 'localhost:3000';
    lines.push('  encode zstd gzip');
    lines.push(`  reverse_proxy ${target} {`);
    lines.push('    header_up X-Forwarded-Proto {scheme}');
    lines.push('    flush_interval -1');
    lines.push('  }');
  } else if (site.siteType === 'redirect') {
    const dest = site.redirectUrl?.trim() || 'https://example.com';
    const code = site.redirectCode === 302 ? 'temporary' : 'permanent';
    lines.push(`  redir ${dest}{uri} ${code}`);
  }

  if (site.customDirectives && site.customDirectives.trim()) {
    lines.push('');
    lines.push('  # Custom Directives');
    for (const rawLine of site.customDirectives.split('\n')) {
      lines.push(rawLine.trim() ? `  ${rawLine}` : '');
    }
  }

  lines.push('}');
  return `${lines.join('\n')}\n`;
}

function buildStarterIndexHtml(domains: string[]): string {
  const primary = domains[0] || 'Public Website';
  const safeTitle = primary.replace(/[<>&"']/g, '');
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${safeTitle}</title>
  <style>
    :root { color-scheme: dark; }
    body {
      margin: 0;
      min-height: 100vh;
      display: grid;
      place-items: center;
      font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif;
      background: #0b0f14;
      color: #eef2f6;
      padding: 24px;
    }
    main {
      max-width: 560px;
      width: 100%;
      background: #11161d;
      border: 1px solid #222b38;
      border-radius: 12px;
      padding: 32px;
      box-sizing: border-box;
    }
    .tag {
      display: inline-block;
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 12px;
      color: #38bdf8;
      margin-bottom: 12px;
    }
    h1 { margin: 0 0 12px; font-size: 24px; }
    p { margin: 0; color: #94a3b8; line-height: 1.6; font-size: 15px; }
  </style>
</head>
<body>
  <main>
    <div class="tag">CADDY PUBLIC WEBSITE READY</div>
    <h1>${safeTitle}</h1>
    <p>This site has been provisioned and is actively served by Caddy. Upload a website ZIP archive or replace <code>index.html</code> in this site's web root directory to publish your site.</p>
  </main>
</body>
</html>
`;
}

function buildStarterIndexPhp(domains: string[]): string {
  const primary = domains[0] || 'PHP Public Website';
  const safeTitle = primary.replace(/[<>&"'\\$]/g, '');
  return `<?php
declare(strict_types=1);
$siteHost = htmlspecialchars($_SERVER['HTTP_HOST'] ?? '${safeTitle}', ENT_QUOTES, 'UTF-8');
$phpVer = htmlspecialchars(PHP_VERSION, ENT_QUOTES, 'UTF-8');
?>
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title><?= $siteHost ?></title>
  <style>
    :root { color-scheme: dark; }
    body {
      margin: 0;
      min-height: 100vh;
      display: grid;
      place-items: center;
      font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif;
      background: #0b0f14;
      color: #eef2f6;
      padding: 24px;
    }
    main {
      max-width: 560px;
      width: 100%;
      background: #11161d;
      border: 1px solid #222b38;
      border-radius: 12px;
      padding: 32px;
      box-sizing: border-box;
    }
    .tag {
      display: inline-block;
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 12px;
      color: #38bdf8;
      margin-bottom: 12px;
    }
    h1 { margin: 0 0 12px; font-size: 24px; }
    p { margin: 0 0 10px; color: #94a3b8; line-height: 1.6; font-size: 15px; }
    code { color: #cbd5e1; }
  </style>
</head>
<body>
  <main>
    <div class="tag">CADDY + PHP-FPM READY · PHP <?= $phpVer ?></div>
    <h1><?= $siteHost ?></h1>
    <p>This PHP website is provisioned and ready. Upload a website ZIP archive or edit <code>index.php</code> in this site's web root directory.</p>
  </main>
</body>
</html>
`;
}

async function applyWebRootPermissions(diskRoot: string, mode: 'live' | 'mock'): Promise<void> {
  if (mode !== 'live') return;
  if (!isStrictlyInsideDir(diskRoot, '/var/www')) return;
  try {
    await execFileAsync('chmod', ['-R', 'a+rX', diskRoot], { timeout: 10000 });
  } catch {
    // non-fatal
  }

  // Prefer www-data:www-data, fallback to caddy:caddy if available
  const candidates = ['www-data', 'caddy'];
  for (const user of candidates) {
    try {
      await execFileAsync('id', ['-u', user], { timeout: 3000 });
      try {
        await execFileAsync('chown', ['-R', `${user}:${user}`, diskRoot], { timeout: 10000 });
      } catch {
        await execFileAsync('sudo', ['-n', 'chown', '-R', `${user}:${user}`, diskRoot], {
          timeout: 10000,
        }).catch(() => {});
      }
      break;
    } catch {
      // User does not exist, try next
    }
  }
}

function ensureCaddyDirectoryStructure(paths: CaddyRuntimePaths): {
  mainCaddyfileContent: string;
} {
  fs.mkdirSync(paths.caddyDir, { recursive: true, mode: 0o755 });
  fs.mkdirSync(paths.sitesAvailableDir, { recursive: true, mode: 0o755 });
  fs.mkdirSync(paths.sitesEnabledDir, { recursive: true, mode: 0o755 });
  fs.mkdirSync(paths.wwwDir, { recursive: true, mode: 0o755 });

  const importDirective =
    paths.mode === 'live'
      ? 'import /etc/caddy/sites-enabled/*'
      : `import ${paths.sitesEnabledDir}/*`;

  let current = '';
  if (fs.existsSync(paths.mainCaddyfilePath)) {
    current = fs.readFileSync(paths.mainCaddyfilePath, 'utf8');
  }

  const importRegex = new RegExp(
    `^\\s*import\\s+${importDirective.slice('import '.length).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*$`,
    'm'
  );

  if (!current.trim()) {
    const initial = [
      '# Main Caddyfile (managed sites are imported safely from sites-enabled/)',
      '',
      importDirective,
      '',
    ].join('\n');
    fs.writeFileSync(paths.mainCaddyfilePath, initial, 'utf8');
    return { mainCaddyfileContent: initial };
  }

  if (!importRegex.test(current)) {
    const separator = current.endsWith('\n') ? '\n' : '\n\n';
    const next = `${current}${separator}# Managed Caddy / Reverse Proxy & Public Websites\n${importDirective}\n`;
    fs.writeFileSync(paths.mainCaddyfilePath, next, 'utf8');
    return { mainCaddyfileContent: next };
  }

  return { mainCaddyfileContent: current };
}

function getSafeSiteFilePaths(paths: CaddyRuntimePaths, slug: string): {
  availablePath: string;
  enabledPath: string;
} {
  const cleanSlug = slug.replace(/[^a-z0-9._-]/gi, '').slice(0, 100);
  if (!cleanSlug || cleanSlug.includes('..')) {
    throw new Error('Invalid site slug.');
  }
  const fileName = `${cleanSlug}.caddy`;
  const availablePath = path.resolve(paths.sitesAvailableDir, fileName);
  const enabledPath = path.resolve(paths.sitesEnabledDir, fileName);
  if (
    !isStrictlyInsideDir(availablePath, paths.sitesAvailableDir) ||
    !isStrictlyInsideDir(enabledPath, paths.sitesEnabledDir)
  ) {
    throw new Error('Site configuration path escaped allowed directory.');
  }
  return { availablePath, enabledPath };
}

interface SnapshotEntry {
  filePath: string;
  existed: boolean;
  isSymlink: boolean;
  symlinkTarget?: string;
  content?: Buffer;
}

function captureFileSnapshot(filePath: string): SnapshotEntry {
  try {
    const lst = fs.lstatSync(filePath);
    if (lst.isSymbolicLink()) {
      return {
        filePath,
        existed: true,
        isSymlink: true,
        symlinkTarget: fs.readlinkSync(filePath),
      };
    }
    return {
      filePath,
      existed: true,
      isSymlink: false,
      content: fs.readFileSync(filePath),
    };
  } catch {
    return { filePath, existed: false, isSymlink: false };
  }
}

function restoreFileSnapshots(snapshots: SnapshotEntry[]): void {
  for (const snap of snapshots) {
    try {
      fs.rmSync(snap.filePath, { force: true });
    } catch {
      // ignore
    }
    if (!snap.existed) continue;
    try {
      if (snap.isSymlink && snap.symlinkTarget) {
        fs.symlinkSync(snap.symlinkTarget, snap.filePath);
      } else if (snap.content !== undefined) {
        fs.writeFileSync(snap.filePath, snap.content);
      }
    } catch {
      // best effort rollback
    }
  }
}

function writeSiteFiles(paths: CaddyRuntimePaths, site: CaddyManagedSite, diskRoot?: string): void {
  const { availablePath, enabledPath } = getSafeSiteFilePaths(paths, site.slug);
  const content = generateSiteCaddyBlock(site, diskRoot);
  fs.writeFileSync(availablePath, content, 'utf8');

  try {
    fs.rmSync(enabledPath, { force: true });
  } catch {
    // ignore
  }

  if (site.enabled) {
    try {
      fs.symlinkSync(availablePath, enabledPath);
    } catch {
      fs.copyFileSync(availablePath, enabledPath);
    }
  }
}

function removeSiteFiles(paths: CaddyRuntimePaths, slug: string): void {
  const { availablePath, enabledPath } = getSafeSiteFilePaths(paths, slug);
  try {
    fs.rmSync(enabledPath, { force: true });
  } catch {
    // ignore
  }
  try {
    fs.rmSync(availablePath, { force: true });
  } catch {
    // ignore
  }
}

async function detectCaddyServiceStatus(paths: CaddyRuntimePaths): Promise<{
  serviceStatus: CaddyServiceStatus;
  caddyVersion: string | null;
}> {
  let caddyVersion: string | null = null;
  try {
    const { stdout } = await execFileAsync('caddy', ['version'], { timeout: 3000 });
    caddyVersion = stdout.trim().split('\n')[0] || null;
  } catch {
    caddyVersion = null;
  }

  if (paths.mode === 'mock') {
    return { serviceStatus: 'mock', caddyVersion };
  }

  try {
    const { stdout } = await execFileAsync('systemctl', ['is-active', 'caddy'], { timeout: 4000 });
    return {
      serviceStatus: stdout.trim() === 'active' ? 'active' : 'inactive',
      caddyVersion,
    };
  } catch {
    return { serviceStatus: 'inactive', caddyVersion };
  }
}

async function validateAndReloadCaddy(paths: CaddyRuntimePaths): Promise<{
  ok: boolean;
  validated: boolean;
  reloaded: boolean;
  output?: string;
  error?: string;
}> {
  if (paths.mode === 'mock') {
    // Verify all enabled .caddy files parse cleanly for balanced braces in mock mode
    const enabledFiles = fs.existsSync(paths.sitesEnabledDir)
      ? fs.readdirSync(paths.sitesEnabledDir).filter((f) => f.endsWith('.caddy'))
      : [];
    for (const f of enabledFiles) {
      const fullPath = path.resolve(paths.sitesEnabledDir, f);
      const text = fs.readFileSync(fullPath, 'utf8');
      let depth = 0;
      for (const ch of text) {
        if (ch === '{') depth += 1;
        else if (ch === '}') depth -= 1;
        if (depth < 0) {
          return {
            ok: false,
            validated: false,
            reloaded: false,
            error: `Mock validation failed in ${f}: unexpected closing brace "}"`,
          };
        }
      }
      if (depth !== 0) {
        return {
          ok: false,
          validated: false,
          reloaded: false,
          error: `Mock validation failed in ${f}: unclosed brace "{"`,
        };
      }
    }
    return {
      ok: true,
      validated: true,
      reloaded: false,
      output: `Mock Mode: validated ${enabledFiles.length} enabled site configuration(s) in ${paths.caddyDir}.`,
    };
  }

  // Live mode: always run `caddy validate --config /etc/caddy/Caddyfile`
  try {
    await execFileAsync(
      'caddy',
      ['validate', '--config', paths.mainCaddyfilePath, '--adapter', 'caddyfile'],
      { timeout: 15000, maxBuffer: 1024 * 1024 }
    );
  } catch (err) {
    const e = err as { stderr?: string; stdout?: string; message?: string };
    const cliError = [e.stderr, e.stdout, e.message]
      .filter((part): part is string => typeof part === 'string' && part.trim().length > 0)
      .join('\n')
      .trim();
    return {
      ok: false,
      validated: false,
      reloaded: false,
      error: cliError || 'caddy validate failed.',
    };
  }

  // Reload Caddy gracefully so active SSL connections are not dropped
  try {
    const isRoot = typeof process.getuid === 'function' && process.getuid() === 0;
    if (isRoot) {
      await execFileAsync('systemctl', ['reload', 'caddy'], { timeout: 15000 });
    } else {
      await execFileAsync('sudo', ['-n', 'systemctl', 'reload', 'caddy'], { timeout: 15000 });
    }
    return {
      ok: true,
      validated: true,
      reloaded: true,
      output: 'Caddy configuration validated and reloaded gracefully.',
    };
  } catch (err) {
    // If Caddy was stopped, reload can fail; try start or return clear error
    const e = err as { stderr?: string; stdout?: string; message?: string };
    const cliError = [e.stderr, e.stdout, e.message]
      .filter((part): part is string => typeof part === 'string' && part.trim().length > 0)
      .join('\n')
      .trim();
    return {
      ok: false,
      validated: true,
      reloaded: false,
      error: `Configuration is valid, but reloading Caddy failed: ${cliError || 'unknown error'}`,
    };
  }
}

/**
 * Pure Node.js safe ZIP archive extractor (STORE + DEFLATE) with strict Zip Slip,
 * symlink, entry-count, and zip-bomb size protections.
 */
function extractZipSafely(zipBuffer: Buffer, targetDir: string): {
  extractedFiles: number;
  extractedDirs: number;
  totalBytes: number;
} {
  if (zipBuffer.length < 22) {
    throw new Error('Uploaded file is not a valid ZIP archive (file too small).');
  }
  const resolvedTarget = path.resolve(targetDir);
  fs.mkdirSync(resolvedTarget, { recursive: true, mode: 0o755 });

  // Locate End of Central Directory (EOCD) signature 0x06054b50 from the end
  const minOffset = Math.max(0, zipBuffer.length - 65557);
  let eocdOffset = -1;
  for (let i = zipBuffer.length - 22; i >= minOffset; i -= 1) {
    if (zipBuffer.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) {
    throw new Error('Invalid ZIP archive: End of Central Directory record not found.');
  }

  const totalEntries = zipBuffer.readUInt16LE(eocdOffset + 10);
  const centralDirSize = zipBuffer.readUInt32LE(eocdOffset + 12);
  const centralDirOffset = zipBuffer.readUInt32LE(eocdOffset + 16);

  if (totalEntries === 0) {
    throw new Error('ZIP archive is empty.');
  }
  if (totalEntries > MAX_ZIP_ENTRIES) {
    throw new Error(`ZIP archive contains too many entries (${totalEntries} > ${MAX_ZIP_ENTRIES}).`);
  }
  if (centralDirOffset + centralDirSize > zipBuffer.length) {
    throw new Error('Corrupted ZIP archive: central directory exceeds buffer bounds.');
  }

  interface ParsedEntry {
    relPath: string;
    isDir: boolean;
    method: number;
    compressedSize: number;
    uncompressedSize: number;
    localHeaderOffset: number;
  }

  const parsedEntries: ParsedEntry[] = [];
  let cursor = centralDirOffset;
  let totalUncompressed = 0;

  for (let i = 0; i < totalEntries; i += 1) {
    if (cursor + 46 > zipBuffer.length || zipBuffer.readUInt32LE(cursor) !== 0x02014b50) {
      throw new Error('Corrupted ZIP archive: invalid central directory header.');
    }
    const flags = zipBuffer.readUInt16LE(cursor + 8);
    const method = zipBuffer.readUInt16LE(cursor + 10);
    const compressedSize = zipBuffer.readUInt32LE(cursor + 20);
    const uncompressedSize = zipBuffer.readUInt32LE(cursor + 24);
    const nameLen = zipBuffer.readUInt16LE(cursor + 28);
    const extraLen = zipBuffer.readUInt16LE(cursor + 30);
    const commentLen = zipBuffer.readUInt16LE(cursor + 32);
    const externalAttr = zipBuffer.readUInt32LE(cursor + 38);
    const localHeaderOffset = zipBuffer.readUInt32LE(cursor + 42);

    if (flags & 0x1) {
      throw new Error('Encrypted/password-protected ZIP archives are not supported.');
    }

    const nameBuf = zipBuffer.subarray(cursor + 46, cursor + 46 + nameLen);
    const rawName = nameBuf.toString('utf8');
    cursor += 46 + nameLen + extraLen + commentLen;

    // Skip macOS resource fork metadata
    if (rawName.startsWith('__MACOSX/') || rawName === '__MACOSX') {
      continue;
    }

    // Reject symlinks (UNIX file type 0o120000 in upper 16 bits of external attributes)
    const unixMode = (externalAttr >>> 16) & 0o170000;
    if (unixMode === 0o120000) {
      throw new Error(`Refused to extract symbolic link entry "${rawName}" for security.`);
    }

    const normalizedName = rawName.replace(/\\/g, '/');
    if (
      !normalizedName ||
      normalizedName.includes('\0') ||
      normalizedName.startsWith('/') ||
      /^[a-zA-Z]:/.test(normalizedName)
    ) {
      throw new Error(`Invalid or unsafe path in ZIP archive: "${rawName}".`);
    }

    const isDir = normalizedName.endsWith('/');
    const trimmed = normalizedName.replace(/\/+$/, '');
    if (!trimmed) continue;

    const segments = trimmed.split('/');
    if (segments.some((seg) => !seg || seg === '.' || seg === '..')) {
      throw new Error(`Unsafe path traversal segment detected in ZIP archive: "${rawName}".`);
    }

    if (!isDir) {
      if (method !== 0 && method !== 8) {
        throw new Error(`Unsupported ZIP compression method (${method}) for "${rawName}".`);
      }
      if (uncompressedSize > MAX_ZIP_SINGLE_FILE_BYTES) {
        throw new Error(
          `File "${rawName}" exceeds maximum single-file limit (${Math.round(MAX_ZIP_SINGLE_FILE_BYTES / (1024 * 1024))} MB).`
        );
      }
      totalUncompressed += uncompressedSize;
      if (totalUncompressed > MAX_ZIP_TOTAL_UNCOMPRESSED_BYTES) {
        throw new Error(
          `ZIP archive uncompressed size exceeds limit (${Math.round(MAX_ZIP_TOTAL_UNCOMPRESSED_BYTES / (1024 * 1024))} MB).`
        );
      }
    }

    parsedEntries.push({
      relPath: trimmed,
      isDir,
      method,
      compressedSize,
      uncompressedSize,
      localHeaderOffset,
    });
  }

  let extractedFiles = 0;
  let extractedDirs = 0;
  let actualTotalBytes = 0;

  for (const entry of parsedEntries) {
    const destPath = path.resolve(resolvedTarget, entry.relPath);
    if (!isStrictlyInsideDir(destPath, resolvedTarget)) {
      throw new Error(`Blocked path traversal attempt while extracting "${entry.relPath}".`);
    }

    if (entry.isDir) {
      fs.mkdirSync(destPath, { recursive: true, mode: 0o755 });
      extractedDirs += 1;
      continue;
    }

    const lh = entry.localHeaderOffset;
    if (lh + 30 > zipBuffer.length || zipBuffer.readUInt32LE(lh) !== 0x04034b50) {
      throw new Error(`Corrupted local file header for "${entry.relPath}".`);
    }
    const lhNameLen = zipBuffer.readUInt16LE(lh + 26);
    const lhExtraLen = zipBuffer.readUInt16LE(lh + 28);
    const dataStart = lh + 30 + lhNameLen + lhExtraLen;
    const dataEnd = dataStart + entry.compressedSize;
    if (dataEnd > zipBuffer.length) {
      throw new Error(`Truncated compressed data for "${entry.relPath}".`);
    }

    const compressedData = zipBuffer.subarray(dataStart, dataEnd);
    const fileData =
      entry.method === 0
        ? compressedData
        : zlib.inflateRawSync(compressedData, { maxOutputLength: MAX_ZIP_SINGLE_FILE_BYTES });

    actualTotalBytes += fileData.length;
    if (actualTotalBytes > MAX_ZIP_TOTAL_UNCOMPRESSED_BYTES) {
      throw new Error('ZIP archive exceeded safe uncompressed extraction limit.');
    }

    const parentDir = path.dirname(destPath);
    fs.mkdirSync(parentDir, { recursive: true, mode: 0o755 });
    const realTargetRoot = fs.realpathSync(resolvedTarget);
    const realParent = fs.realpathSync(parentDir);
    if (realParent !== realTargetRoot && !isStrictlyInsideDir(realParent, realTargetRoot)) {
      throw new Error(`Blocked symlink escape while extracting "${entry.relPath}".`);
    }
    try {
      if (fs.lstatSync(destPath).isSymbolicLink()) {
        throw new Error(`Refused to overwrite symbolic link at "${entry.relPath}".`);
      }
    } catch (statErr) {
      if ((statErr as NodeJS.ErrnoException).code !== 'ENOENT') {
        throw statErr;
      }
    }
    fs.writeFileSync(destPath, fileData, { mode: 0o644 });
    extractedFiles += 1;
  }

  return { extractedFiles, extractedDirs, totalBytes: actualTotalBytes };
}

export function registerCaddySitesRoutes(
  app: express.Express,
  options: CaddySitesEngineOptions
): void {
  const storePath = path.join(options.dataDir, 'caddy-sites.json');

  const loadSites = (): CaddyManagedSite[] => {
    try {
      if (!fs.existsSync(storePath)) return [];
      const raw = JSON.parse(fs.readFileSync(storePath, 'utf8')) as unknown;
      if (!Array.isArray(raw)) return [];
      return raw.filter((item): item is CaddyManagedSite => Boolean(item && typeof item === 'object' && typeof (item as CaddyManagedSite).id === 'string'));
    } catch {
      return [];
    }
  };

  const saveSites = (sites: CaddyManagedSite[]): void => {
    fs.mkdirSync(options.dataDir, { recursive: true });
    fs.writeFileSync(storePath, JSON.stringify(sites, null, 2), 'utf8');
  };

  const hydrateSiteForResponse = (
    site: CaddyManagedSite,
    paths: CaddyRuntimePaths
  ): CaddyManagedSite => {
    let resolvedRootPath: string | undefined;
    let rootExists: boolean | undefined;
    if (site.siteType === 'static' || site.siteType === 'php') {
      const check = resolveSafeWebRoot(site.rootPath, site.domains[0] ?? site.slug, paths);
      if (check.valid) {
        resolvedRootPath = check.diskRoot;
        rootExists = fs.existsSync(check.diskRoot);
      }
    }
    return {
      ...site,
      resolvedRootPath,
      rootExists,
      generatedConfig: generateSiteCaddyBlock(site, resolvedRootPath),
    };
  };

  const buildStateResponse = async (warning?: string | null): Promise<CaddySitesStateResponse> => {
    const paths = resolveCaddyRuntimePaths(options.rootDir);
    const { mainCaddyfileContent } = ensureCaddyDirectoryStructure(paths);
    const { serviceStatus, caddyVersion } = await detectCaddyServiceStatus(paths);
    const sites = loadSites().map((site) => hydrateSiteForResponse(site, paths));
    return {
      mode: paths.mode,
      serviceStatus,
      caddyVersion,
      caddyDir: paths.caddyDir,
      wwwDir: paths.wwwDir,
      mainCaddyfilePath: paths.mainCaddyfilePath,
      sitesAvailableDir: paths.sitesAvailableDir,
      sitesEnabledDir: paths.sitesEnabledDir,
      mainCaddyfileContent,
      sites,
      warning: warning ?? null,
    };
  };

  const validateAndParseSitePayload = (
    body: Record<string, unknown>,
    paths: CaddyRuntimePaths,
    existingSites: CaddyManagedSite[],
    editingSite?: CaddyManagedSite
  ): { ok: true; site: CaddyManagedSite; diskRoot?: string } | { ok: false; error: string } => {
    const domainResult = normalizeDomainList(body.domains ?? body.domain);
    if (!domainResult.valid) {
      return { ok: false, error: domainResult.error || 'Invalid domain(s).' };
    }

    // Prevent duplicate domain conflict across different site blocks
    const conflictingSite = existingSites.find(
      (s) =>
        s.id !== editingSite?.id &&
        s.domains.some((d) => domainResult.domains.includes(d.toLowerCase()))
    );
    if (conflictingSite) {
      const dup = conflictingSite.domains.find((d) =>
        domainResult.domains.includes(d.toLowerCase())
      );
      return {
        ok: false,
        error: `Domain "${dup}" is already configured in another Caddy site entry.`,
      };
    }

    const siteType = body.siteType as CaddySiteType;
    if (
      siteType !== 'static' &&
      siteType !== 'php' &&
      siteType !== 'reverse-proxy' &&
      siteType !== 'redirect'
    ) {
      return { ok: false, error: 'Invalid site type.' };
    }

    const tlsMode: CaddyTlsMode = body.tlsMode === 'http' ? 'http' : 'auto';
    const enabled =
      typeof body.enabled === 'boolean' ? body.enabled : editingSite ? editingSite.enabled : true;

    const customCheck = validateCustomDirectives(body.customDirectives);
    if (!customCheck.valid) {
      return { ok: false, error: customCheck.error || 'Invalid custom directives.' };
    }

    const existingSlugs = new Set(existingSites.map((s) => s.slug));
    const slug = deriveSiteSlug(domainResult.domains[0], existingSlugs, editingSite?.slug);
    const nowIso = new Date().toISOString();

    let rootPath: string | undefined;
    let diskRoot: string | undefined;
    let browse = false;
    let autoCreateRoot = false;
    let phpFpmTarget: string | undefined;
    let proxyTarget: string | undefined;
    let redirectUrl: string | undefined;
    let redirectCode: CaddyRedirectCode | undefined;

    if (siteType === 'static' || siteType === 'php') {
      const rootCheck = resolveSafeWebRoot(body.rootPath, domainResult.domains[0], paths);
      if (!rootCheck.valid) {
        return { ok: false, error: rootCheck.error || 'Invalid web root directory.' };
      }
      rootPath = rootCheck.logicalRoot;
      diskRoot = rootCheck.diskRoot;
      browse = Boolean(body.browse);
      autoCreateRoot = Boolean(body.autoCreateRoot);

      if (siteType === 'php') {
        const rawPhp =
          typeof body.phpFpmTarget === 'string' && body.phpFpmTarget.trim()
            ? body.phpFpmTarget.trim()
            : 'unix//run/php/php-fpm.sock';
        if (
          rawPhp.length > 200 ||
          rawPhp.includes('..') ||
          (!PHP_FPM_UNIX_RE.test(rawPhp) && !PHP_FPM_TCP_RE.test(rawPhp))
        ) {
          return {
            ok: false,
            error:
              'Invalid PHP-FPM target. Use a socket like unix//run/php/php-fpm.sock or host:port like localhost:9000.',
          };
        }
        phpFpmTarget = rawPhp;
      }
    } else if (siteType === 'reverse-proxy') {
      const rawProxy = typeof body.proxyTarget === 'string' ? body.proxyTarget.trim() : '';
      if (!rawProxy || rawProxy.length > 255 || !PROXY_TARGET_RE.test(rawProxy)) {
        return {
          ok: false,
          error: 'Invalid reverse proxy target. Use host:port (e.g. localhost:3000 or 127.0.0.1:8080).',
        };
      }
      proxyTarget = rawProxy;
    } else if (siteType === 'redirect') {
      const rawRedirect = typeof body.redirectUrl === 'string' ? body.redirectUrl.trim() : '';
      if (
        !rawRedirect ||
        rawRedirect.length > 1000 ||
        /[\s{}#;"'`]/.test(rawRedirect) ||
        !/^(?:https?:\/\/|\/)/i.test(rawRedirect)
      ) {
        return {
          ok: false,
          error: 'Invalid redirect URL. Must start with https://, http://, or /.',
        };
      }
      redirectUrl = rawRedirect;
      redirectCode = Number(body.redirectCode) === 302 ? 302 : 301;
    }

    const site: CaddyManagedSite = {
      id: editingSite?.id ?? `caddy-${crypto.randomBytes(6).toString('hex')}`,
      domains: domainResult.domains,
      slug,
      siteType,
      enabled,
      tlsMode,
      rootPath,
      browse: siteType === 'static' || siteType === 'php' ? browse : undefined,
      autoCreateRoot: siteType === 'static' || siteType === 'php' ? autoCreateRoot : undefined,
      phpFpmTarget,
      proxyTarget,
      redirectUrl,
      redirectCode,
      customDirectives: customCheck.value || undefined,
      createdAt: editingSite?.createdAt ?? nowIso,
      updatedAt: nowIso,
    };

    return { ok: true, site, diskRoot };
  };

  const provisionWebRootIfRequested = async (
    site: CaddyManagedSite,
    diskRoot: string | undefined,
    paths: CaddyRuntimePaths
  ): Promise<boolean> => {
    if (!diskRoot || !site.autoCreateRoot) return false;
    if (site.siteType !== 'static' && site.siteType !== 'php') return false;

    fs.mkdirSync(diskRoot, { recursive: true, mode: 0o755 });
    const starterName = site.siteType === 'php' ? 'index.php' : 'index.html';
    const starterPath = path.join(diskRoot, starterName);
    let createdStarter = false;
    if (!fs.existsSync(starterPath)) {
      const content =
        site.siteType === 'php'
          ? buildStarterIndexPhp(site.domains)
          : buildStarterIndexHtml(site.domains);
      fs.writeFileSync(starterPath, content, { encoding: 'utf8', mode: 0o644 });
      createdStarter = true;
    }
    await applyWebRootPermissions(diskRoot, paths.mode);
    return createdStarter;
  };

  // GET /api/caddy/sites — list sites, Caddy status, and generated config previews
  app.get('/api/caddy/sites', async (req, res) => {
    if (!options.requireAdmin(req, res)) return;
    try {
      const payload = await buildStateResponse();
      res.json(payload);
    } catch (err) {
      res.status(500).json({ error: (err as Error).message || 'Failed to load Caddy sites.' });
    }
  });

  // POST /api/caddy/sites — create a new site, provision root if requested, validate & reload Caddy
  app.post('/api/caddy/sites', async (req, res) => {
    if (!options.requireAdmin(req, res)) return;
    const paths = resolveCaddyRuntimePaths(options.rootDir);
    ensureCaddyDirectoryStructure(paths);

    const existingSites = loadSites();
    const parsed = validateAndParseSitePayload(
      (req.body ?? {}) as Record<string, unknown>,
      paths,
      existingSites
    );
    if (!parsed.ok) {
      res.status(400).json({ error: parsed.error });
      return;
    }

    const { site, diskRoot } = parsed;
    const { availablePath, enabledPath } = getSafeSiteFilePaths(paths, site.slug);
    const snapshots = [
      captureFileSnapshot(availablePath),
      captureFileSnapshot(enabledPath),
    ];

    try {
      await provisionWebRootIfRequested(site, diskRoot, paths);
      writeSiteFiles(paths, site, diskRoot);

      const reloadResult = await validateAndReloadCaddy(paths);
      if (!reloadResult.ok && !reloadResult.validated) {
        restoreFileSnapshots(snapshots);
        res.status(400).json({
          error: reloadResult.error || 'Caddy configuration validation failed — changes reverted.',
        });
        return;
      }

      const nextSites = [...existingSites, site];
      saveSites(nextSites);
      options.appendConsoleLog?.(
        'caddy.service',
        'INFO',
        `Added Caddy site "${site.domains.join(', ')}" (${site.siteType}${site.enabled ? ', enabled' : ', disabled'}).`
      );

      const statePayload = await buildStateResponse(reloadResult.ok ? null : reloadResult.error);
      res.status(201).json({
        ok: true,
        site: hydrateSiteForResponse(site, paths),
        message: reloadResult.ok
          ? reloadResult.reloaded
            ? `Saved ${site.domains[0]} and reloaded Caddy gracefully.`
            : `Saved ${site.domains[0]} (${paths.mode === 'mock' ? 'Mock Mode' : 'validated'}).`
          : `Saved ${site.domains[0]} (config valid, reload warning: ${reloadResult.error})`,
        state: statePayload,
      });
    } catch (err) {
      restoreFileSnapshots(snapshots);
      res.status(500).json({ error: (err as Error).message || 'Failed to save Caddy site.' });
    }
  });

  // PUT /api/caddy/sites/:id — update site configuration or toggle enabled status
  app.put('/api/caddy/sites/:id', async (req, res) => {
    if (!options.requireAdmin(req, res)) return;
    const paths = resolveCaddyRuntimePaths(options.rootDir);
    ensureCaddyDirectoryStructure(paths);

    const existingSites = loadSites();
    const idx = existingSites.findIndex((s) => s.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: 'Caddy site not found.' });
      return;
    }
    const prev = existingSites[idx];
    const body = (req.body ?? {}) as Record<string, unknown>;

    // Allow lightweight toggle-only patch { enabled: boolean }
    const mergedBody: Record<string, unknown> = {
      domains: body.domains ?? body.domain ?? prev.domains,
      siteType: body.siteType ?? prev.siteType,
      enabled: typeof body.enabled === 'boolean' ? body.enabled : prev.enabled,
      tlsMode: body.tlsMode ?? prev.tlsMode,
      rootPath: body.rootPath !== undefined ? body.rootPath : prev.rootPath,
      browse: body.browse !== undefined ? body.browse : prev.browse,
      autoCreateRoot:
        body.autoCreateRoot !== undefined ? body.autoCreateRoot : prev.autoCreateRoot,
      phpFpmTarget: body.phpFpmTarget !== undefined ? body.phpFpmTarget : prev.phpFpmTarget,
      proxyTarget: body.proxyTarget !== undefined ? body.proxyTarget : prev.proxyTarget,
      redirectUrl: body.redirectUrl !== undefined ? body.redirectUrl : prev.redirectUrl,
      redirectCode: body.redirectCode !== undefined ? body.redirectCode : prev.redirectCode,
      customDirectives:
        body.customDirectives !== undefined ? body.customDirectives : prev.customDirectives,
    };

    const parsed = validateAndParseSitePayload(mergedBody, paths, existingSites, prev);
    if (!parsed.ok) {
      res.status(400).json({ error: parsed.error });
      return;
    }

    const { site, diskRoot } = parsed;
    const oldPaths = getSafeSiteFilePaths(paths, prev.slug);
    const newPaths = getSafeSiteFilePaths(paths, site.slug);
    const snapshots = [
      captureFileSnapshot(oldPaths.availablePath),
      captureFileSnapshot(oldPaths.enabledPath),
    ];
    if (prev.slug !== site.slug) {
      snapshots.push(
        captureFileSnapshot(newPaths.availablePath),
        captureFileSnapshot(newPaths.enabledPath)
      );
    }

    try {
      await provisionWebRootIfRequested(site, diskRoot, paths);
      if (prev.slug !== site.slug) {
        removeSiteFiles(paths, prev.slug);
      }
      writeSiteFiles(paths, site, diskRoot);

      const reloadResult = await validateAndReloadCaddy(paths);
      if (!reloadResult.ok && !reloadResult.validated) {
        restoreFileSnapshots(snapshots);
        res.status(400).json({
          error: reloadResult.error || 'Caddy configuration validation failed — changes reverted.',
        });
        return;
      }

      const nextSites = existingSites.map((s, i) => (i === idx ? site : s));
      saveSites(nextSites);
      options.appendConsoleLog?.(
        'caddy.service',
        'INFO',
        `Updated Caddy site "${site.domains.join(', ')}" (${site.enabled ? 'enabled' : 'disabled'}).`
      );

      const statePayload = await buildStateResponse(reloadResult.ok ? null : reloadResult.error);
      res.json({
        ok: true,
        site: hydrateSiteForResponse(site, paths),
        message: reloadResult.ok
          ? reloadResult.reloaded
            ? `Updated ${site.domains[0]} and reloaded Caddy gracefully.`
            : `Updated ${site.domains[0]} (${paths.mode === 'mock' ? 'Mock Mode' : 'validated'}).`
          : `Updated ${site.domains[0]} (config valid, reload warning: ${reloadResult.error})`,
        state: statePayload,
      });
    } catch (err) {
      restoreFileSnapshots(snapshots);
      res.status(500).json({ error: (err as Error).message || 'Failed to update Caddy site.' });
    }
  });

  // DELETE /api/caddy/sites/:id — remove site from sites-enabled & sites-available, validate & reload
  app.delete('/api/caddy/sites/:id', async (req, res) => {
    if (!options.requireAdmin(req, res)) return;
    const paths = resolveCaddyRuntimePaths(options.rootDir);
    ensureCaddyDirectoryStructure(paths);

    const existingSites = loadSites();
    const target = existingSites.find((s) => s.id === req.params.id);
    if (!target) {
      res.status(404).json({ error: 'Caddy site not found.' });
      return;
    }

    const sitePaths = getSafeSiteFilePaths(paths, target.slug);
    const snapshots = [
      captureFileSnapshot(sitePaths.availablePath),
      captureFileSnapshot(sitePaths.enabledPath),
    ];

    try {
      removeSiteFiles(paths, target.slug);
      const reloadResult = await validateAndReloadCaddy(paths);
      if (!reloadResult.ok && !reloadResult.validated) {
        restoreFileSnapshots(snapshots);
        res.status(400).json({
          error: reloadResult.error || 'Caddy validation failed after removal — reverted.',
        });
        return;
      }

      const nextSites = existingSites.filter((s) => s.id !== target.id);
      saveSites(nextSites);
      options.appendConsoleLog?.(
        'caddy.service',
        'INFO',
        `Removed Caddy site "${target.domains.join(', ')}".`
      );

      const statePayload = await buildStateResponse(reloadResult.ok ? null : reloadResult.error);
      res.json({
        ok: true,
        message: `Removed ${target.domains[0]} from Caddy configuration.`,
        state: statePayload,
      });
    } catch (err) {
      restoreFileSnapshots(snapshots);
      res.status(500).json({ error: (err as Error).message || 'Failed to delete Caddy site.' });
    }
  });

  // POST /api/caddy/validate-reload — validate /etc/caddy/Caddyfile and reload Caddy gracefully
  app.post('/api/caddy/validate-reload', async (req, res) => {
    if (!options.requireAdmin(req, res)) return;
    const paths = resolveCaddyRuntimePaths(options.rootDir);
    ensureCaddyDirectoryStructure(paths);

    const result = await validateAndReloadCaddy(paths);
    const statePayload = await buildStateResponse(result.ok ? null : result.error);
    if (!result.ok) {
      res.status(400).json({
        ok: false,
        error: result.error || 'Caddy validation/reload failed.',
        state: statePayload,
      });
      return;
    }

    options.appendConsoleLog?.('caddy.service', 'INFO', result.output || 'Caddy validated & reloaded.');
    res.json({
      ok: true,
      message: result.output || 'Caddy validated and reloaded.',
      state: statePayload,
    });
  });

  // POST /api/caddy/sites/:id/upload-zip — extract a .zip archive safely into the site's web root
  app.post(
    '/api/caddy/sites/:id/upload-zip',
    (req, res, next) => {
      if (!options.requireAdmin(req, res)) return;
      next();
    },
    expressPkg.raw({ type: () => true, limit: `${Math.round(MAX_ZIP_UPLOAD_BYTES / (1024 * 1024))}mb` }),
    async (req, res) => {
      const paths = resolveCaddyRuntimePaths(options.rootDir);
      ensureCaddyDirectoryStructure(paths);

      const existingSites = loadSites();
      const site = existingSites.find((s) => s.id === req.params.id);
      if (!site) {
        res.status(404).json({ error: 'Caddy site not found.' });
        return;
      }
      if (site.siteType !== 'static' && site.siteType !== 'php') {
        res.status(400).json({ error: 'ZIP uploads are only supported for Static and PHP websites.' });
        return;
      }

      const rootCheck = resolveSafeWebRoot(site.rootPath, site.domains[0] ?? site.slug, paths);
      if (!rootCheck.valid) {
        res.status(400).json({ error: rootCheck.error || 'Invalid site web root.' });
        return;
      }

      const bodyBuf = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      if (bodyBuf.length === 0) {
        res.status(400).json({ error: 'Uploaded ZIP archive is empty.' });
        return;
      }

      try {
        const stats = extractZipSafely(bodyBuf, rootCheck.diskRoot);
        await applyWebRootPermissions(rootCheck.diskRoot, paths.mode);
        options.appendConsoleLog?.(
          'caddy.service',
          'INFO',
          `Extracted ${stats.extractedFiles} file(s) from ZIP archive into ${rootCheck.diskRoot} for ${site.domains[0]}.`
        );
        const statePayload = await buildStateResponse();
        res.json({
          ok: true,
          ...stats,
          targetDir: rootCheck.diskRoot,
          message: `Extracted ${stats.extractedFiles} file(s) into ${rootCheck.logicalRoot}.`,
          state: statePayload,
        });
      } catch (err) {
        res.status(400).json({
          error: (err as Error).message || 'Failed to extract uploaded ZIP archive.',
        });
      }
    }
  );
}
